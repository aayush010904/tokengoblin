"""Opt-in local reverse proxy (127.0.0.1:18433) for capturing exact token usage
from any closed-source or custom coding agent.

Disabled by default. Never stores prompt bodies or API keys — only parses numeric
usage fields from upstream JSON or SSE responses.
"""

from __future__ import annotations

import http.client
import json
import ssl
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from .adapters.base import make_dedup_key
from .config import load_config
from .db import TokenDB

UPSTREAMS: dict[str, tuple[str, int, bool]] = {
    "/anthropic": ("api.anthropic.com", 443, True),
    "/openai": ("api.openai.com", 443, True),
    "/gemini": ("generativelanguage.googleapis.com", 443, True),
    "/openrouter": ("openrouter.ai", 443, True),
}

HOP_BY_HOP = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailers", "transfer-encoding", "upgrade", "host", "accept-encoding",
}


def extract_usage_from_response_bytes(provider: str, body: bytes, fallback_model: str = "unknown") -> dict[str, Any] | None:
    """Extracts token counts & model from either plain JSON or SSE streaming payloads."""
    text = body.decode("utf-8", errors="ignore")
    inp = out = cr = cw = reas = 0
    model = fallback_model
    req_id = ""

    def _consume_obj(obj: dict[str, Any]) -> None:
        nonlocal inp, out, cr, cw, reas, model, req_id
        if obj.get("model"):
            model = str(obj["model"])
        if obj.get("id") and not req_id:
            req_id = str(obj["id"])
        # Anthropic SSE message_start nests message.usage
        if isinstance(obj.get("message"), dict):
            _consume_obj(obj["message"])
        usage = obj.get("usage") or obj.get("usageMetadata")
        if isinstance(usage, dict):
            inp = max(inp, int(usage.get("input_tokens", 0) or usage.get("prompt_tokens", 0) or usage.get("promptTokenCount", 0) or 0))
            out = max(out, int(usage.get("output_tokens", 0) or usage.get("completion_tokens", 0) or usage.get("candidatesTokenCount", 0) or 0))
            cr = max(cr, int(usage.get("cache_read_input_tokens", 0) or usage.get("cachedContentTokenCount", 0) or 0))
            cw = max(cw, int(usage.get("cache_creation_input_tokens", 0) or 0))
            reas = max(reas, int(usage.get("thoughtsTokenCount", 0) or usage.get("reasoning_tokens", 0) or 0))
            if isinstance(usage.get("prompt_tokens_details"), dict):
                cr = max(cr, int(usage["prompt_tokens_details"].get("cached_tokens", 0) or 0))
            if isinstance(usage.get("completion_tokens_details"), dict):
                reas = max(reas, int(usage["completion_tokens_details"].get("reasoning_tokens", 0) or 0))

    stripped = text.strip()
    if stripped.startswith("{"):
        try:
            _consume_obj(json.loads(stripped))
        except json.JSONDecodeError:
            pass
    else:
        for line in text.splitlines():
            line = line.strip()
            if line.startswith("data:"):
                chunk = line[5:].strip()
                if chunk and chunk != "[DONE]" and chunk.startswith("{"):
                    try:
                        _consume_obj(json.loads(chunk))
                    except json.JSONDecodeError:
                        continue

    if (inp + out + cr + cw + reas) <= 0:
        return None
    return {
        "req_id": req_id,
        "model": model,
        "input_tokens": inp,
        "output_tokens": out,
        "cache_read_tokens": cr,
        "cache_write_tokens": cw,
        "reasoning_tokens": reas,
    }


class LocalReverseProxy:
    """Manageable opt-in localhost reverse proxy bound strictly to 127.0.0.1."""

    def __init__(self, db: TokenDB, upstream_override: dict[str, tuple[str, int, bool]] | None = None) -> None:
        self.db = db
        self.upstreams = dict(UPSTREAMS)
        if upstream_override:
            self.upstreams.update(upstream_override)
        self._server: ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None
        self._port: int = 0
        self._lock = threading.Lock()

    @property
    def running(self) -> bool:
        return self._server is not None

    @property
    def port(self) -> int:
        return self._port

    def start(self, port: int) -> bool:
        with self._lock:
            if self._server is not None:
                return True
            proxy_ref = self

            class ProxyHandler(BaseHTTPRequestHandler):
                protocol_version = "HTTP/1.1"

                def log_message(self, format: str, *args: Any) -> None:
                    return

                def _forward(self) -> None:
                    t0 = time.monotonic()
                    matched_prefix = None
                    for prefix in proxy_ref.upstreams:
                        if self.path == prefix or self.path.startswith(prefix + "/"):
                            matched_prefix = prefix
                            break
                    if not matched_prefix:
                        self.send_response(404)
                        self.end_headers()
                        self.wfile.write(b'{"error":"Use /anthropic, /openai, /gemini, or /openrouter prefix"}')
                        return

                    host, uport, use_tls = proxy_ref.upstreams[matched_prefix]
                    target_path = self.path[len(matched_prefix):] or "/"
                    length = int(self.headers.get("Content-Length", "0") or 0)
                    req_body = self.rfile.read(length) if length > 0 else b""

                    # Extract only model name from request metadata (never store prompt)
                    req_model = "unknown"
                    if req_body and req_body.lstrip().startswith(b"{"):
                        try:
                            req_model = str(json.loads(req_body).get("model") or "unknown")
                        except Exception:
                            pass
                    if req_model == "unknown" and matched_prefix == "/gemini":
                        # Gemini path often embeds /models/<model>:generateContent
                        parsed_p = urllib.parse.urlparse(target_path).path
                        if "/models/" in parsed_p:
                            req_model = parsed_p.split("/models/", 1)[1].split(":", 1)[0]

                    fwd_headers = {
                        k: v for k, v in self.headers.items()
                        if k.lower() not in HOP_BY_HOP
                    }
                    fwd_headers["Host"] = host
                    fwd_headers["Accept-Encoding"] = "identity"
                    agent_hdr = self.headers.get("X-TokenGoblin-Agent") or f"proxy-{matched_prefix.lstrip('/')}"

                    conn: http.client.HTTPConnection | None = None
                    try:
                        if use_tls:
                            conn = http.client.HTTPSConnection(host, uport, timeout=120, context=ssl.create_default_context())
                        else:
                            conn = http.client.HTTPConnection(host, uport, timeout=120)
                        conn.request(self.command, target_path, body=req_body, headers=fwd_headers)
                        resp = conn.getresponse()

                        self.send_response(resp.status)
                        for hk, hv in resp.getheaders():
                            if hk.lower() not in HOP_BY_HOP and hk.lower() != "content-length":
                                self.send_header(hk, hv)
                        raw_chunks = []
                        while True:
                            chunk = resp.read(16384)
                            if not chunk:
                                break
                            raw_chunks.append(chunk)
                        full_body = b"".join(raw_chunks)
                        latency_ms = int((time.monotonic() - t0) * 1000)
                        usage = extract_usage_from_response_bytes(matched_prefix.lstrip("/"), full_body, req_model)
                        if usage:
                            cfg = load_config()
                            proxy_ref.db.insert_events(
                                [{
                                    "dedup_key": make_dedup_key("proxy", matched_prefix, usage["req_id"] or time.time_ns(), usage["input_tokens"], usage["output_tokens"]),
                                    "ts": time.time(),
                                    "agent": agent_hdr,
                                    "source": "proxy",
                                    "billing_type": "api",
                                    "model": usage["model"],
                                    "project": self.headers.get("X-TokenGoblin-Project", ""),
                                    "session_id": self.headers.get("X-TokenGoblin-Session", "proxy"),
                                    "input_tokens": usage["input_tokens"],
                                    "output_tokens": usage["output_tokens"],
                                    "cache_read_tokens": usage["cache_read_tokens"],
                                    "cache_write_tokens": usage["cache_write_tokens"],
                                    "reasoning_tokens": usage["reasoning_tokens"],
                                    "latency_ms": latency_ms,
                                }],
                                pricing_overrides=cfg.get("pricing_overrides"),
                            )

                        self.send_header("Content-Length", str(len(full_body)))
                        self.end_headers()
                        self.wfile.write(full_body)
                    except Exception as exc:
                        self.send_response(502)
                        self.end_headers()
                        self.wfile.write(json.dumps({"error": f"Upstream error: {exc}"}).encode("utf-8"))
                    finally:
                        if conn:
                            conn.close()

                def do_POST(self) -> None:
                    self._forward()

                def do_GET(self) -> None:
                    self._forward()

            self._server = ThreadingHTTPServer(("127.0.0.1", port), ProxyHandler)
            self._port = int(self._server.server_address[1])
            self._thread = threading.Thread(target=self._server.serve_forever, name="tokengoblin-proxy", daemon=True)
            self._thread.start()
            return True

    def stop(self) -> None:
        with self._lock:
            if self._server is not None:
                self._server.shutdown()
                self._server.server_close()
                self._server = None
                self._port = 0
                self._thread = None

    def env_exports(self) -> list[str]:
        p = self._port or load_config().get("proxy_port", 18433)
        return [
            f"export ANTHROPIC_BASE_URL=http://127.0.0.1:{p}/anthropic",
            f"export OPENAI_BASE_URL=http://127.0.0.1:{p}/openai/v1",
            f"export GEMINI_API_BASE_URL=http://127.0.0.1:{p}/gemini",
            f"export OPENROUTER_BASE_URL=http://127.0.0.1:{p}/openrouter/api/v1",
        ]
