"""Localhost HTTP API, OTLP receiver, and Adwaita web dashboard server for TokenGoblin."""

from __future__ import annotations

import json
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from . import APP_NAME, TAGLINE, __version__
from .adapters.base import make_dedup_key, resolve_project_name
from .adapters.otlp import parse_otlp_logs, parse_otlp_metrics
from .collector import Collector
from .config import SUBSCRIPTION_PLANS, compute_effective_budget, get_adapters_dir, load_config, update_config
from .db import TokenDB
from .pricing import get_full_pricing_table
from .proxy import LocalReverseProxy

WEB_DIR = Path(__file__).resolve().parent / "web"
ASSETS_DIR = Path(__file__).resolve().parents[2] / "assets"


class TokenGoblinServer:
    """Strictly loopback-bound HTTP server serving API + OTLP + Dashboard UI."""

    def __init__(self, db: TokenDB, collector: Collector, proxy: LocalReverseProxy) -> None:
        self.db = db
        self.collector = collector
        self.proxy = proxy
        self.started_at = time.time()
        self._httpd: ThreadingHTTPServer | None = None

    def _build_handler(self):
        srv = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:
                return

            def _send_bytes(self, code: int, body: bytes, ctype: str, extra_headers: dict[str, str] | None = None) -> None:
                self.send_response(code)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                if extra_headers:
                    for k, v in extra_headers.items():
                        self.send_header(k, v)
                self.end_headers()
                self.wfile.write(body)

            def _send_json(self, code: int, obj: Any) -> None:
                raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
                self._send_bytes(code, raw, "application/json; charset=utf-8")

            def _read_json(self) -> dict[str, Any]:
                length = int(self.headers.get("Content-Length", "0") or 0)
                if length <= 0 or length > 8 * 1024 * 1024:
                    return {}
                raw = self.rfile.read(length)
                try:
                    parsed = json.loads(raw.decode("utf-8", errors="ignore"))
                    return parsed if isinstance(parsed, dict) else {}
                except json.JSONDecodeError:
                    return {}

            def do_GET(self) -> None:
                parsed = urllib.parse.urlparse(self.path)
                path = parsed.path
                qs = urllib.parse.parse_qs(parsed.query)

                if path in ("/", "/index.html"):
                    html = (WEB_DIR / "index.html").read_bytes()
                    self._send_bytes(200, html, "text/html; charset=utf-8")
                    return
                if path == "/app.js":
                    js = (WEB_DIR / "app.js").read_bytes()
                    self._send_bytes(200, js, "application/javascript; charset=utf-8")
                    return
                if path == "/logo.svg" and (ASSETS_DIR / "tokengoblin.svg").exists():
                    self._send_bytes(200, (ASSETS_DIR / "tokengoblin.svg").read_bytes(), "image/svg+xml")
                    return
                if path == "/logo.jpg" and (ASSETS_DIR / "tokengoblin-logo.jpg").exists():
                    self._send_bytes(200, (ASSETS_DIR / "tokengoblin-logo.jpg").read_bytes(), "image/jpeg")
                    return

                cfg = load_config()
                if path == "/api/health":
                    self._send_json(200, {
                        "ok": True,
                        "app": APP_NAME,
                        "tagline": TAGLINE,
                        "version": __version__,
                        "uptime_sec": round(time.time() - srv.started_at, 1),
                        "last_scan_ts": srv.collector.last_scan_ts,
                        "proxy_running": srv.proxy.running,
                        "proxy_port": srv.proxy.port or cfg.get("proxy_port", 18433),
                        "watchers_detected": sum(1 for w in srv.collector.watcher_statuses() if w["detected"]),
                    })
                    return

                if path == "/api/summary":
                    rng = (qs.get("range") or ["today"])[0]
                    live_limits = srv.collector.get_limits(cfg, non_blocking=True)
                    data = srv.db.get_summary(rng, cfg, live_limits=live_limits)
                    data["app"] = APP_NAME
                    data["version"] = __version__
                    data["proxy_running"] = srv.proxy.running
                    self._send_json(200, data)
                    return

                if path == "/api/limits":
                    force = (qs.get("refresh") or ["0"])[0] in ("1", "true", "yes")
                    self._send_json(200, srv.collector.get_limits(cfg, force=force, non_blocking=not force))
                    return

                if path == "/api/timeline":
                    rng = (qs.get("range") or ["today"])[0]
                    date_str = (qs.get("date") or [None])[0]
                    self._send_json(200, {
                        "range": rng,
                        "date": date_str,
                        "buckets": srv.db.get_timeline(rng, date_str=date_str),
                    })
                    return

                if path == "/api/heatmap":
                    days = min(365, max(7, int((qs.get("days") or ["84"])[0])))
                    self._send_json(200, {"days": days, "cells": srv.db.get_heatmap(days)})
                    return

                if path == "/api/config":
                    self._send_json(200, cfg)
                    return

                if path == "/api/plans":
                    self._send_json(200, {
                        "plans": SUBSCRIPTION_PLANS,
                        "effective": compute_effective_budget(cfg),
                    })
                    return

                if path == "/api/pricing":
                    self._send_json(200, get_full_pricing_table(cfg.get("pricing_overrides")))
                    return

                if path == "/api/connectors":
                    port = cfg.get("port", 18432)
                    self._send_json(200, {
                        "watchers": srv.collector.watcher_statuses(),
                        "otlp": {
                            "endpoint": f"http://127.0.0.1:{port}",
                            "metrics_url": f"http://127.0.0.1:{port}/v1/metrics",
                            "logs_url": f"http://127.0.0.1:{port}/v1/logs",
                            "env_export": f"export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:{port}",
                        },
                        "webhook": {
                            "url": f"http://127.0.0.1:{port}/api/ingest",
                        },
                        "plugins_dir": str(get_adapters_dir()),
                        "proxy": {
                            "enabled": srv.proxy.running,
                            "port": srv.proxy.port or cfg.get("proxy_port", 18433),
                            "env_exports": srv.proxy.env_exports(),
                        },
                    })
                    return

                if path == "/api/export":
                    rng = (qs.get("range") or ["30d"])[0]
                    fmt = (qs.get("format") or ["csv"])[0].lower()
                    if fmt not in ("csv", "json"):
                        fmt = "csv"
                    payload = srv.db.export_events(rng, fmt).encode("utf-8")
                    ctype = "application/json; charset=utf-8" if fmt == "json" else "text/csv; charset=utf-8"
                    self._send_bytes(
                        200,
                        payload,
                        ctype,
                        {"Content-Disposition": f'attachment; filename="tokengoblin-{rng}.{fmt}"'},
                    )
                    return

                self._send_json(404, {"error": "Not found"})

            def do_POST(self) -> None:
                parsed = urllib.parse.urlparse(self.path)
                path = parsed.path
                body = self._read_json()
                cfg = load_config()

                if path == "/api/config":
                    updated = update_config(body)
                    if "proxy_enabled" in body:
                        if updated.get("proxy_enabled"):
                            srv.proxy.start(int(updated.get("proxy_port", 18433)))
                        else:
                            srv.proxy.stop()
                    self._send_json(200, updated)
                    return

                if path == "/api/proxy":
                    want = bool(body.get("enabled", False))
                    pport = int(body.get("port") or cfg.get("proxy_port", 18433))
                    if want:
                        srv.proxy.start(pport)
                    else:
                        srv.proxy.stop()
                    update_config({"proxy_enabled": srv.proxy.running, "proxy_port": pport})
                    self._send_json(200, {
                        "enabled": srv.proxy.running,
                        "port": srv.proxy.port or pport,
                        "env_exports": srv.proxy.env_exports(),
                    })
                    return

                if path == "/api/scan":
                    added = srv.collector.scan_once(force_limits=True, async_limits=True)
                    self._send_json(200, {"ok": True, "inserted": added, "limits_refreshing": True})
                    return

                if path == "/api/alerts/ack":
                    ids = body.get("ids") if isinstance(body.get("ids"), list) else None
                    acked = srv.db.ack_alerts([int(i) for i in ids] if ids else None)
                    self._send_json(200, {"ok": True, "acknowledged": acked})
                    return

                if path == "/api/ingest":
                    raw_events = body.get("events") if isinstance(body.get("events"), list) else [body]
                    normalized = []
                    now = time.time()
                    for idx, item in enumerate(raw_events):
                        if not isinstance(item, dict):
                            continue
                        agent = str(item.get("agent") or "custom-agent")
                        model = str(item.get("model") or "unknown")
                        inp = int(item.get("input_tokens", 0) or 0)
                        out = int(item.get("output_tokens", 0) or 0)
                        cr = int(item.get("cache_read_tokens", 0) or 0)
                        cw = int(item.get("cache_write_tokens", 0) or 0)
                        reas = int(item.get("reasoning_tokens", 0) or 0)
                        if (inp + out + cr + cw + reas) <= 0:
                            continue
                        ts = float(item.get("ts") or now)
                        dk = item.get("dedup_key") or make_dedup_key("ingest", agent, model, ts, inp, out, cr, cw, reas, idx, time.time_ns())
                        normalized.append({
                            "dedup_key": dk,
                            "ts": ts,
                            "agent": agent,
                            "source": str(item.get("source") or "webhook"),
                            "billing_type": str(item.get("billing_type") or "api"),
                            "model": model,
                            "project": resolve_project_name(str(item.get("project") or "")),
                            "session_id": str(item.get("session_id") or "ingest"),
                            "input_tokens": inp,
                            "output_tokens": out,
                            "cache_read_tokens": cr,
                            "cache_write_tokens": cw,
                            "reasoning_tokens": reas,
                            "cost_usd": item.get("cost_usd"),
                            "latency_ms": int(item.get("latency_ms", 0) or 0),
                        })
                    inserted = srv.db.insert_events(normalized, pricing_overrides=cfg.get("pricing_overrides"))
                    srv.collector.evaluate_alerts(cfg)
                    self._send_json(200, {"ok": True, "inserted": inserted})
                    return

                if path == "/v1/metrics":
                    events = parse_otlp_metrics(body)
                    inserted = srv.db.insert_events(events, pricing_overrides=cfg.get("pricing_overrides"))
                    srv.collector.evaluate_alerts(cfg)
                    self._send_json(200, {"partialSuccess": {}, "tokengoblin_inserted": inserted})
                    return

                if path == "/v1/logs":
                    events = parse_otlp_logs(body)
                    inserted = srv.db.insert_events(events, pricing_overrides=cfg.get("pricing_overrides"))
                    srv.collector.evaluate_alerts(cfg)
                    self._send_json(200, {"partialSuccess": {}, "tokengoblin_inserted": inserted})
                    return

                self._send_json(404, {"error": "Not found"})

        return Handler

    def bind(self, host: str = "127.0.0.1", port: int = 18432) -> tuple[str, int]:
        if host not in ("127.0.0.1", "localhost", "::1"):
            host = "127.0.0.1"
        self._httpd = ThreadingHTTPServer((host, port), self._build_handler())
        addr = self._httpd.server_address
        return str(addr[0]), int(addr[1])

    def serve_forever(self) -> None:
        if self._httpd is None:
            cfg = load_config()
            self.bind(str(cfg.get("host", "127.0.0.1")), int(cfg.get("port", 18432)))
        assert self._httpd is not None
        self._httpd.serve_forever()

    def shutdown(self) -> None:
        if self._httpd is not None:
            self._httpd.shutdown()
            self._httpd.server_close()
            self._httpd = None
