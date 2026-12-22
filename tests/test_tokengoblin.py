"""Comprehensive automated test suite for TokenGoblin."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "daemon"))

from tokengoblin.adapters import (  # noqa: E402
    CLIAgentsWatcher,
    ClaudeCodeWatcher,
    CodexCLIWatcher,
    CustomPluginWatcher,
    GeminiCLIWatcher,
    VSCodeAgentsWatcher,
    parse_otlp_logs,
    parse_otlp_metrics,
)
from tokengoblin.collector import Collector  # noqa: E402
from tokengoblin.config import load_config, update_config  # noqa: E402
from tokengoblin.db import TokenDB  # noqa: E402
from tokengoblin.pricing import compute_cost_and_savings, format_currency  # noqa: E402
from tokengoblin.proxy import LocalReverseProxy, extract_usage_from_response_bytes  # noqa: E402
from tokengoblin.server import TokenGoblinServer  # noqa: E402


class TokenGoblinTestSuite(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name) / "home"
        self.home.mkdir(parents=True)
        os.environ["TOKENGOBLIN_CONFIG_DIR"] = str(self.home / ".config" / "tokengoblin")
        os.environ["TOKENGOBLIN_DATA_DIR"] = str(self.home / ".local" / "share" / "tokengoblin")
        self.db = TokenDB()

    def tearDown(self) -> None:
        self.db.close()
        self.tmp.cleanup()

    def test_pricing_and_cache_savings_and_currency(self) -> None:
        cost, saved = compute_cost_and_savings(
            "claude-sonnet-4-6-20260501",
            input_tokens=100_000,
            output_tokens=20_000,
            cache_read_tokens=200_000,
            cache_write_tokens=50_000,
        )
        # 0.1*3 + 0.02*15 + 0.2*0.3 + 0.05*3.75 = 0.3 + 0.3 + 0.06 + 0.1875 = 0.8475
        self.assertAlmostEqual(cost, 0.8475, places=4)
        # cache saved: 0.2 * (3.0 - 0.3) = 0.54
        self.assertAlmostEqual(saved, 0.54, places=4)

        cfg = update_config({"currency": "INR", "currency_rates": {"INR": 85.0}})
        fmt = format_currency(2.0, cfg)
        self.assertEqual(fmt["formatted"], "₹170.00")

        # Custom override
        c2, _ = compute_cost_and_savings("my-local-llm", input_tokens=1_000_000, overrides={"my-local-llm": {"input": 0.5, "output": 1.0}})
        self.assertAlmostEqual(c2, 0.5, places=4)

    def test_all_builtin_watchers_and_dedup(self) -> None:
        now = time.time()

        # 1. Claude Code fixture
        cc_dir = self.home / ".claude" / "projects" / "demo"
        cc_dir.mkdir(parents=True)
        (cc_dir / "sess1.jsonl").write_text(
            json.dumps({
                "requestId": "req-cc-1",
                "sessionId": "s-cc",
                "cwd": str(self.home / "repo-a"),
                "timestamp": now,
                "message": {
                    "model": "claude-sonnet-4-6",
                    "usage": {
                        "input_tokens": 2000,
                        "output_tokens": 500,
                        "cache_read_input_tokens": 8000,
                        "cache_creation_input_tokens": 1000,
                    },
                },
            }) + "\n",
            encoding="utf-8",
        )

        # 2. Gemini CLI chat JSON + Antigravity JSONL
        gem_dir = self.home / ".gemini" / "tmp" / "abc" / "chats"
        gem_dir.mkdir(parents=True)
        (gem_dir / "session-1.json").write_text(
            json.dumps({
                "sessionId": "s-gem",
                "cwd": str(self.home / "repo-b"),
                "messages": [{
                    "id": "gmsg-1",
                    "model": "gemini-2.5-pro",
                    "timestamp": now,
                    "tokens": {"input": 3000, "output": 700, "cached": 4000, "thoughts": 500},
                }],
            }),
            encoding="utf-8",
        )

        # 3. Codex CLI JSONL
        codex_dir = self.home / ".codex" / "sessions" / "2026"
        codex_dir.mkdir(parents=True)
        (codex_dir / "rollout.jsonl").write_text(
            json.dumps({"type": "session_meta", "payload": {"cwd": str(self.home / "repo-c"), "model": "gpt-5-codex"}}) + "\n"
            + json.dumps({
                "type": "event_msg",
                "timestamp": now,
                "payload": {
                    "type": "token_count",
                    "info": {"last_token_usage": {"input_tokens": 5000, "cached_input_tokens": 3000, "output_tokens": 600, "reasoning_output_tokens": 200}},
                },
            }) + "\n",
            encoding="utf-8",
        )

        # 4. VS Code Cline + Continue
        cline_dir = self.home / ".config" / "Code" / "User" / "globalStorage" / "saoudrizwan.claude-dev" / "tasks" / "task42"
        cline_dir.mkdir(parents=True)
        (cline_dir / "ui_messages.json").write_text(
            json.dumps([{
                "ts": int(now * 1000),
                "say": "api_req_started",
                "text": json.dumps({"tokensIn": 1500, "tokensOut": 400, "cacheReads": 2500, "cacheWrites": 300, "model": "claude-sonnet-4", "cost": 0.021}),
            }]),
            encoding="utf-8",
        )
        cont_dir = self.home / ".continue" / "dev_data"
        cont_dir.mkdir(parents=True)
        (cont_dir / "chat.jsonl").write_text(
            json.dumps({"timestamp": now, "model": "gpt-4.1", "promptTokens": 900, "completionTokens": 250}) + "\n",
            encoding="utf-8",
        )

        # 5. OpenCode + Aider
        oc_dir = self.home / ".local" / "share" / "opencode" / "storage" / "message" / "ses1"
        oc_dir.mkdir(parents=True)
        (oc_dir / "m1.json").write_text(
            json.dumps({
                "id": "oc-1",
                "modelID": "claude-haiku-4",
                "time": {"completed": int(now * 1000)},
                "tokens": {"input": 1000, "output": 300, "reasoning": 0, "cache": {"read": 500, "write": 100}},
            }),
            encoding="utf-8",
        )
        (self.home / ".aider.analytics.jsonl").write_text(
            json.dumps({"time": now, "properties": {"main_model": "deepseek-chat", "prompt_tokens": 1100, "completion_tokens": 350}}) + "\n",
            encoding="utf-8",
        )

        # 6. Drop-in custom JSON + Python plugins
        adp_dir = self.home / ".config" / "tokengoblin" / "adapters"
        adp_dir.mkdir(parents=True, exist_ok=True)
        custom_log = self.home / ".future-agent" / "log.jsonl"
        custom_log.parent.mkdir(parents=True)
        custom_log.write_text(
            json.dumps({"ts": now, "model": "qwen-coder", "usage": {"in": 700, "out": 200}}) + "\n",
            encoding="utf-8",
        )
        (adp_dir / "future.json").write_text(
            json.dumps({
                "agent": "future-agent",
                "glob": "~/.future-agent/*.jsonl",
                "fields": {"timestamp": "ts", "model": "model", "input_tokens": "usage.in", "output_tokens": "usage.out"},
            }),
            encoding="utf-8",
        )
        (adp_dir / "pybot.py").write_text(
            "def scan(db, home):\n"
            "    return [{'dedup_key': 'pybot-1', 'ts': " + str(now) + ", 'agent': 'pybot', 'model': 'gpt-5', 'input_tokens': 400, 'output_tokens': 100}]\n",
            encoding="utf-8",
        )

        os.environ["XDG_DATA_HOME"] = str(self.home / ".local" / "share")
        collector = Collector(self.db, home=self.home)
        first = collector.scan_once()
        self.assertEqual(first, 9)
        # Re-scanning with no new lines inserts 0 (incremental offset + dedup)
        second = collector.scan_once()
        self.assertEqual(second, 0)

        summary = self.db.get_summary("today", load_config(), now=now)
        agent_names = {a["name"] for a in summary["by_agent"]}
        self.assertTrue({"claude-code", "gemini-cli", "codex-cli", "vscode-cline", "vscode-continue", "opencode", "aider", "future-agent", "pybot"}.issubset(agent_names))

    def test_otlp_and_http_api_and_alerts_and_export(self) -> None:
        collector = Collector(self.db, home=self.home)
        proxy = LocalReverseProxy(self.db)
        srv = TokenGoblinServer(self.db, collector, proxy)
        host, port = srv.bind("127.0.0.1", 0)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            base = f"http://{host}:{port}"

            # OTLP metrics ingest
            otlp_payload = {
                "resourceMetrics": [{
                    "resource": {"attributes": [{"key": "service.name", "value": {"stringValue": "otel-coder"}}]},
                    "scopeMetrics": [{
                        "metrics": [{
                            "name": "gen_ai.client.token.usage",
                            "sum": {
                                "dataPoints": [
                                    {"asInt": "2500", "attributes": [{"key": "gen_ai.token.type", "value": {"stringValue": "input"}}, {"key": "gen_ai.request.model", "value": {"stringValue": "gpt-5"}}]},
                                    {"asInt": "800", "attributes": [{"key": "gen_ai.token.type", "value": {"stringValue": "output"}}, {"key": "gen_ai.request.model", "value": {"stringValue": "gpt-5"}}]},
                                ]
                            },
                        }]
                    }],
                }]
            }
            req = urllib.request.Request(
                f"{base}/v1/metrics",
                data=json.dumps(otlp_payload).encode(),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req) as resp:
                self.assertEqual(json.loads(resp.read())["tokengoblin_inserted"], 2)

            # Webhook ingest + trigger daily budget alert by setting low cap
            update_config({"budgets": {"daily_usd": 0.005, "warn_pct": 80, "critical_pct": 100}})
            req2 = urllib.request.Request(
                f"{base}/api/ingest",
                data=json.dumps({"agent": "custom-hook", "model": "claude-opus-4", "input_tokens": 5000, "output_tokens": 1000}).encode(),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req2) as resp:
                self.assertEqual(json.loads(resp.read())["inserted"], 1)

            with urllib.request.urlopen(f"{base}/api/summary?range=today") as resp:
                summary = json.loads(resp.read())
                self.assertGreater(summary["totals"]["total_tokens"], 9000)
                self.assertTrue(len(summary["alerts"]) >= 1)
                alert_ids = [a["id"] for a in summary["alerts"]]

            # Ack alerts
            req_ack = urllib.request.Request(
                f"{base}/api/alerts/ack",
                data=json.dumps({"ids": alert_ids}).encode(),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req_ack) as resp:
                self.assertGreaterEqual(json.loads(resp.read())["acknowledged"], 1)

            # Verify dashboard HTML, JS, SVG, timeline, heatmap, export
            for ep in ("/", "/app.js", "/logo.svg", "/api/health", "/api/timeline?range=today", "/api/heatmap?days=14", "/api/connectors", "/api/export?range=today&format=csv"):
                with urllib.request.urlopen(f"{base}{ep}") as resp:
                    self.assertEqual(resp.status, 200)
                    body = resp.read()
                    self.assertGreater(len(body), 10)
        finally:
            srv.shutdown()
            proxy.stop()

    def test_opt_in_reverse_proxy_json_and_sse(self) -> None:
        # Spin up tiny mock upstream returning OpenAI JSON + Anthropic SSE
        class MockUpstream(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                return

            def do_POST(self):
                _ = self.rfile.read(int(self.headers.get("Content-Length", "0") or 0))
                if "stream" in self.path:
                    sse = (
                        'event: message_start\n'
                        'data: {"type":"message_start","message":{"id":"msg_1","model":"claude-sonnet-4","usage":{"input_tokens":1200,"cache_read_input_tokens":4000}}}\n\n'
                        'event: message_delta\n'
                        'data: {"type":"message_delta","usage":{"output_tokens":320}}\n\n'
                    ).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.send_header("Content-Length", str(len(sse)))
                    self.end_headers()
                    self.wfile.write(sse)
                else:
                    payload = json.dumps({
                        "id": "chatcmpl_1",
                        "model": "gpt-5",
                        "usage": {"prompt_tokens": 800, "completion_tokens": 250},
                    }).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)

        upstream = HTTPServer(("127.0.0.1", 0), MockUpstream)
        uport = upstream.server_address[1]
        ut = threading.Thread(target=upstream.serve_forever, daemon=True)
        ut.start()

        proxy = LocalReverseProxy(self.db, upstream_override={"/openai": ("127.0.0.1", uport, False), "/anthropic": ("127.0.0.1", uport, False)})
        proxy.start(0)
        try:
            # JSON response through proxy
            r1 = urllib.request.Request(
                f"http://127.0.0.1:{proxy.port}/openai/v1/chat/completions",
                data=json.dumps({"model": "gpt-5", "messages": [{"role": "user", "content": "secret prompt"}]}).encode(),
                headers={"Content-Type": "application/json", "X-TokenGoblin-Agent": "opaque-cli"},
                method="POST",
            )
            with urllib.request.urlopen(r1) as resp:
                self.assertEqual(resp.status, 200)

            # SSE response through proxy
            r2 = urllib.request.Request(
                f"http://127.0.0.1:{proxy.port}/anthropic/v1/messages?stream=1",
                data=json.dumps({"model": "claude-sonnet-4"}).encode(),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(r2) as resp:
                self.assertEqual(resp.status, 200)

            summary = self.db.get_summary("today", load_config())
            # 800+250 + 1200+4000+320 = 6570
            self.assertEqual(summary["totals"]["total_tokens"], 6570)
            # Confirm zero prompt text anywhere in exported CSV/JSON
            exported = self.db.export_events("today", "json")
            self.assertNotIn("secret prompt", exported)
        finally:
            proxy.stop()
            upstream.shutdown()
            upstream.server_close()

    def test_sse_parser_unit(self) -> None:
        u = extract_usage_from_response_bytes("gemini", b'{"usageMetadata":{"promptTokenCount":500,"candidatesTokenCount":120,"cachedContentTokenCount":300,"thoughtsTokenCount":80}}', "gemini-2.5-pro")
        self.assertIsNotNone(u)
        assert u is not None
        self.assertEqual(u["input_tokens"], 500)
        self.assertEqual(u["output_tokens"], 120)
        self.assertEqual(u["cache_read_tokens"], 300)
        self.assertEqual(u["reasoning_tokens"], 80)

    def test_antigravity_sqlite_protobuf_watcher(self) -> None:
        import sqlite3
        from tokengoblin.adapters.antigravity import AntigravityWatcher

        def enc_varint(v: int) -> bytes:
            out = bytearray()
            while True:
                b = v & 0x7F
                v >>= 7
                if v:
                    out.append(b | 0x80)
                else:
                    out.append(b)
                    break
            return bytes(out)

        def f_varint(num: int, val: int) -> bytes:
            return enc_varint((num << 3) | 0) + enc_varint(val)

        def f_bytes(num: int, payload: bytes) -> bytes:
            return enc_varint((num << 3) | 2) + enc_varint(len(payload)) + payload

        # Build authentic Antigravity gen_metadata protobuf:
        # field 1 -> { field 4: ModelUsageStats(in=4200, out=900, cw=600, cr=12000, think=300, resp=600), field 19: "gemini-3.8-flash" }
        usage_msg = (
            f_varint(2, 4200)
            + f_varint(3, 900)
            + f_varint(4, 600)
            + f_varint(5, 12000)
            + f_varint(9, 300)
            + f_varint(10, 600)
        )
        inner_meta = f_bytes(4, usage_msg) + f_bytes(19, b"gemini-3.8-flash")
        gen_blob = f_bytes(1, inner_meta)

        now_sec = int(time.time())
        ts_msg = f_varint(1, now_sec)
        step_meta_blob = f_bytes(2, ts_msg)
        traj_blob = f_bytes(3, b"/home/aayush/projects/tokengoblin")

        conv_dir = self.home / ".gemini" / "antigravity" / "conversations"
        conv_dir.mkdir(parents=True)
        ag_db = conv_dir / "conv-test-uuid.db"
        conn = sqlite3.connect(str(ag_db))
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);")
        conn.execute("CREATE TABLE steps (idx INTEGER PRIMARY KEY, metadata BLOB);")
        conn.execute("CREATE TABLE trajectory_meta (id INTEGER PRIMARY KEY, blob BLOB);")
        conn.execute("INSERT INTO gen_metadata (idx, data) VALUES (0, ?);", (gen_blob,))
        conn.execute("INSERT INTO steps (idx, metadata) VALUES (0, ?);", (step_meta_blob,))
        conn.execute("INSERT INTO trajectory_meta (id, blob) VALUES (1, ?);", (traj_blob,))
        conn.commit()
        conn.close()

        watcher = AntigravityWatcher()
        st = watcher.status(home=self.home)
        self.assertTrue(st["detected"])
        evs = watcher.scan(self.db, home=self.home)
        self.assertEqual(len(evs), 1)
        ev = evs[0]
        self.assertEqual(ev["agent"], "antigravity")
        self.assertEqual(ev["model"], "gemini-3.8-flash")
        self.assertEqual(ev["input_tokens"], 4200)
        self.assertEqual(ev["output_tokens"], 600)
        self.assertEqual(ev["cache_write_tokens"], 600)
        self.assertEqual(ev["cache_read_tokens"], 12000)
        self.assertEqual(ev["reasoning_tokens"], 300)
        self.assertIn("tokengoblin", ev["project"])

        # Re-scan without WAL/DB changes yields 0 duplicate reads
        self.assertEqual(len(watcher.scan(self.db, home=self.home)), 0)

    def test_live_limits_antigravity_and_codex(self) -> None:
        from tokengoblin.config import DEFAULT_CONFIG
        from tokengoblin.limits import (
            fetch_antigravity_limits,
            fetch_codex_limits,
            parse_agy_usage_json,
        )

        # 1. No fake hardcoded token caps in defaults
        self.assertEqual(DEFAULT_CONFIG["quotas"], [])
        self.assertEqual(DEFAULT_CONFIG["ui"]["style_preset"], "adwaita")
        self.assertEqual(DEFAULT_CONFIG["ui"]["accent"], "blue")
        self.assertFalse(DEFAULT_CONFIG["ui"]["enable_glow"])

        # 2. Parse official `agy usage --json` envelope (Gemini + Claude/GPT + epoch sentinel)
        now = 1_800_000_000.0
        import datetime as dt

        future_5h = dt.datetime.fromtimestamp(now + 7200, tz=dt.timezone.utc).isoformat().replace("+00:00", "Z")
        future_wk = dt.datetime.fromtimestamp(now + 86400 * 3, tz=dt.timezone.utc).isoformat().replace("+00:00", "Z")
        payload = {
            "status": "SUCCESS",
            "command": {
                "name": "usage",
                "data": {
                    "groups": [
                        {
                            "name": "Gemini Models",
                            "buckets": [
                                {
                                    "id": "gemini-5h",
                                    "window": "5h",
                                    "remaining_fraction": 0.65,
                                    "reset_time": future_5h,
                                },
                                {
                                    "id": "gemini-weekly",
                                    "window": "weekly",
                                    "remaining_fraction": 1.0,
                                    "reset_time": "1970-01-01T00:00:00Z",
                                },
                            ],
                        },
                        {
                            "name": "Claude and GPT models",
                            "buckets": [
                                {
                                    "id": "3p-5h",
                                    "window": "5h",
                                    "remaining_fraction": 0.25,
                                    "reset_time": future_5h,
                                },
                                {
                                    "id": "3p-weekly",
                                    "window": "weekly",
                                    "remaining_fraction": 0.80,
                                    "reset_time": future_wk,
                                },
                            ],
                        },
                    ]
                },
            },
        }
        buckets = parse_agy_usage_json(payload, now=now)
        self.assertEqual(len(buckets), 4)
        self.assertEqual(buckets[0]["label"], "Gemini (5h)")
        self.assertAlmostEqual(buckets[0]["used_pct"], 35.0, places=1)
        self.assertAlmostEqual(buckets[0]["remaining_pct"], 65.0, places=1)
        self.assertEqual(buckets[0]["resets_in_sec"], 7200)
        # Unused epoch sentinel -> inactive window
        self.assertTrue(buckets[1]["inactive"])
        self.assertEqual(buckets[1]["resets_in_sec"], 0)
        self.assertEqual(buckets[2]["label"], "Claude & GPT (5h)")
        self.assertAlmostEqual(buckets[2]["used_pct"], 75.0, places=1)

        # 3. Missing agy binary yields honest unavailable status (zero fake caps)
        missing = fetch_antigravity_limits(agy_path=str(self.home / "no-such-agy"), now=now, home=self.home)
        self.assertEqual(missing["status"], "unavailable")
        self.assertEqual(missing["buckets"], [])

        # 4. Codex rollout JSONL rate_limits (active primary + expired secondary)
        codex_dir = self.home / ".codex" / "sessions" / "2026" / "12" / "22"
        codex_dir.mkdir(parents=True)
        rollout = codex_dir / "rollout-test.jsonl"
        rollout.write_text(
            json.dumps({
                "timestamp": now - 60,
                "payload": {
                    "type": "token_count",
                    "rate_limits": {
                        "plan_type": "plus",
                        "primary": {
                            "used_percent": 42.5,
                            "window_minutes": 300,
                            "resets_at": int(now + 5400),
                        },
                        "secondary": {
                            "used_percent": 88.0,
                            "window_minutes": 10080,
                            "resets_at": int(now - 10),
                        },
                    },
                },
            }) + "\n",
            encoding="utf-8",
        )
        codex_res = fetch_codex_limits(home=self.home, now=now)
        self.assertEqual(codex_res["status"], "ok")
        self.assertEqual(codex_res["plan_type"], "plus")
        self.assertEqual(len(codex_res["buckets"]), 2)
        self.assertEqual(codex_res["buckets"][0]["label"], "Codex (5h)")
        self.assertAlmostEqual(codex_res["buckets"][0]["used_pct"], 42.5, places=1)
        self.assertEqual(codex_res["buckets"][0]["resets_in_sec"], 5400)
        # Expired secondary window resets to 0% used / 100% remaining
        self.assertTrue(codex_res["buckets"][1]["expired"])
        self.assertEqual(codex_res["buckets"][1]["used_pct"], 0.0)
        self.assertEqual(codex_res["buckets"][1]["remaining_pct"], 100.0)

        # 5. Summary includes live limits and updates status_level from real used_pct
        summary = self.db.get_summary("today", load_config(), now=now, live_limits={"providers": {"codex": codex_res}, "buckets": codex_res["buckets"]})
        self.assertEqual(summary["limits"]["buckets"][0]["label"], "Codex (5h)")
        self.assertEqual(summary["quotas"], [])

    def test_legacy_quota_migration_and_installed_only_limits(self) -> None:
        from tokengoblin.config import get_config_path, load_config, save_config
        from tokengoblin.limits import LimitsService, _compute_pace

        # 1. Legacy hardcoded dummy caps are stripped while genuinely custom caps stay
        cfg_path = get_config_path()
        cfg_path.parent.mkdir(parents=True, exist_ok=True)
        cfg_path.write_text(
            json.dumps({
                "quotas": [
                    {"id": "claude_5h", "label": "Claude 5h", "token_limit": 250000},
                    {"id": "gemini_daily", "label": "Gemini Daily", "token_limit": 500000},
                    {"id": "codex_3h", "label": "Codex 3h", "token_limit": 150000},
                    {"id": "my_custom_cap", "label": "Team Cap", "token_limit": 900000, "window_hours": 12},
                ]
            }),
            encoding="utf-8",
        )
        loaded = load_config()
        self.assertEqual([q["id"] for q in loaded["quotas"]], ["my_custom_cap"])
        saved = save_config(loaded)
        self.assertEqual([q["id"] for q in saved["quotas"]], ["my_custom_cap"])

        # 2. LimitsService omits uninstalled providers completely
        empty_home = self.home / "clean_home"
        empty_home.mkdir()
        svc = LimitsService(home=empty_home)
        snap = svc.get_snapshot(
            {"limits": {"agy_enabled": True, "agy_path": str(empty_home / "no-agy"), "codex_enabled": True}},
            force=True,
            now=1_800_000_000.0,
        )
        self.assertEqual(snap["buckets"], [])
        self.assertNotIn("codex", snap["installed_providers"]) if "codex" not in snap["providers"] else None

        # Only Codex appears once ~/.codex exists (no Antigravity ghost row)
        codex_dir = empty_home / ".codex"
        codex_dir.mkdir()
        snap_codex = svc.get_snapshot(
            {"limits": {"agy_enabled": True, "agy_path": str(empty_home / "no-agy"), "codex_enabled": True}},
            force=True,
            now=1_800_000_000.0,
        )
        self.assertIn("codex", snap_codex["providers"])
        self.assertTrue(snap_codex["providers"]["codex"]["installed"])
        self.assertNotIn("antigravity", snap_codex["providers"])

        # 3. Pace indicators are strictly derived from real usage & remaining window time
        self.assertEqual(_compute_pace(20.0, 9000, "5h", False, False), "pace ok")
        self.assertEqual(_compute_pace(82.0, 3600, "5h", False, False), "near limit")
        self.assertEqual(_compute_pace(100.0, 3600, "5h", False, False), "limit reached")
        self.assertEqual(_compute_pace(60.0, 17000, "5h", False, False), "fast burn")
        self.assertEqual(_compute_pace(0.0, 0, "Weekly", True, False), "")

    def test_subscription_budget_modes_and_alerts(self) -> None:
        from unittest.mock import patch
        from tokengoblin.collector import Collector
        from tokengoblin.config import compute_effective_budget, save_config

        now = 1_800_000_000.0
        # Seed heavy spend today so budget thresholds would trip if enabled
        self.db.insert_events([{
            "dedup_key": "sub-mode-test-1",
            "ts": now - 60,
            "agent": "antigravity",
            "model": "claude-opus-4",
            "billing_type": "subscription",
            "input_tokens": 500_000,
            "output_tokens": 200_000,
            "cost_usd": 22.50,
        }])
        fake_limits = {
            "updated_at": now,
            "installed_providers": ["antigravity"],
            "providers": {"antigravity": {"status": "ok", "installed": True}},
            "buckets": [{
                "id": "agy:gemini-5h",
                "label": "Gemini (5h)",
                "source": "agy",
                "used_pct": 86.0,
                "remaining_pct": 14.0,
                "resets_in_sec": 3600,
                "inactive": False,
                "expired": False,
            }],
        }

        # 1. Hybrid + selected subscriptions derives monthly & daily budget automatically
        cfg_hybrid = save_config({
            "billing_mode": "hybrid",
            "subscription": {"plans": ["google_ai_pro", "chatgpt_plus"], "custom_monthly_usd": 10.0},
            "budgets": {"enabled": True, "auto_from_subscription": True, "warn_pct": 80, "critical_pct": 100},
        })
        eff = compute_effective_budget(cfg_hybrid)
        self.assertTrue(eff["budget_active"])
        self.assertTrue(eff["limits_active"])
        self.assertEqual(eff["source"], "subscription")
        self.assertAlmostEqual(eff["monthly_usd"], 49.99, places=2)
        self.assertAlmostEqual(eff["daily_usd"], round(49.99 / 30.0, 2), places=2)

        # 2. Subscription-only mode disables dollar budget; indicator & alerts track live limits only
        cfg_sub = save_config({
            "billing_mode": "subscription",
            "subscription": {"plans": ["google_ai_pro"], "custom_monthly_usd": 0.0},
            "budgets": {"enabled": True, "warn_pct": 80, "critical_pct": 100, "alerts_enabled": True, "limit_alerts_enabled": True},
        })
        s_sub = self.db.get_summary("today", cfg_sub, now=now, live_limits=fake_limits)
        self.assertFalse(s_sub["budgets"]["enabled"])
        self.assertEqual(s_sub["budgets"]["source"], "disabled")
        self.assertEqual(s_sub["status_level"], "warning")
        self.assertEqual(s_sub["pressure_source"], "limit")
        self.assertEqual(s_sub["highest_limit"]["label"], "Gemini (5h)")
        self.assertAlmostEqual(s_sub["highest_limit"]["remaining_pct"], 14.0, places=1)

        collector = Collector(self.db, home=self.home)
        with patch.object(collector.limits, "get_snapshot", return_value=fake_limits):
            collector.evaluate_alerts(cfg_sub, now=now)
        kinds_sub = {a["kind"] for a in self.db.get_unacked_alerts()}
        self.assertIn("limit", kinds_sub)
        self.assertNotIn("daily_budget", kinds_sub)

        # 3. API-only mode tracks budget only; ignores live limit warnings
        self.db.ack_alerts()
        cfg_api = save_config({
            "billing_mode": "api",
            "subscription": {"plans": [], "custom_monthly_usd": 0.0},
            "budgets": {"enabled": True, "auto_from_subscription": False, "daily_usd": 10.0, "monthly_usd": 200.0, "warn_pct": 80, "critical_pct": 100},
        })
        s_api = self.db.get_summary("today", cfg_api, now=now, live_limits=fake_limits)
        self.assertTrue(s_api["budgets"]["enabled"])
        self.assertFalse(s_api["limits_enabled"])
        self.assertEqual(s_api["pressure_source"], "budget")
        self.assertEqual(s_api["status_level"], "critical")

        with patch.object(collector.limits, "get_snapshot", return_value=fake_limits):
            collector.evaluate_alerts(cfg_api, now=now)
        kinds_api = {a["kind"] for a in self.db.get_unacked_alerts()}
        self.assertIn("daily_budget", kinds_api)
        self.assertNotIn("limit", kinds_api)


if __name__ == "__main__":
    unittest.main()
