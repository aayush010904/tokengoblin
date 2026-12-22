"""CLI entry point for TokenGoblin (`tokengoblin` and `tokengoblind`)."""

from __future__ import annotations

import argparse
import json
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from typing import Any

from . import APP_NAME, TAGLINE, __version__
from .adapters.base import make_dedup_key, resolve_project_name
from .collector import Collector
from .config import get_adapters_dir, load_config, update_config
from .db import TokenDB
from .pricing import format_currency
from .proxy import LocalReverseProxy
from .server import TokenGoblinServer


def _api_request(method: str, path: str, body: dict[str, Any] | None = None, timeout: float = 2.0) -> dict[str, Any] | None:
    cfg = load_config()
    url = f"http://127.0.0.1:{cfg['port']}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, OSError, json.JSONDecodeError):
        return None


def _fmt_tok(n: int) -> str:
    if n >= 1_000_000:
        return f"{n / 1_000_000:.2f}M"
    if n >= 1_000:
        return f"{n / 1_000:.1f}K"
    return str(n)


def cmd_daemon(args: argparse.Namespace) -> int:
    cfg = load_config()
    if args.port:
        cfg["port"] = args.port
    db = TokenDB()
    collector = Collector(db)
    proxy = LocalReverseProxy(db)
    server = TokenGoblinServer(db, collector, proxy)

    if cfg.get("proxy_enabled"):
        proxy.start(int(cfg.get("proxy_port", 18433)))

    host, port = server.bind("127.0.0.1", int(cfg["port"]))
    collector.start()

    def _handle_sig(signum: int, _frame: Any) -> None:
        collector.stop()
        proxy.stop()
        server.shutdown()
        db.close()
        sys.exit(0)

    signal.signal(signal.SIGINT, _handle_sig)
    signal.signal(signal.SIGTERM, _handle_sig)

    print(f"⚡ {APP_NAME} v{__version__} listening on http://{host}:{port} (strictly local)")
    if proxy.running:
        print(f"   Opt-in reverse proxy active on http://127.0.0.1:{proxy.port}")
    try:
        server.serve_forever()
    finally:
        collector.stop()
        proxy.stop()
        db.close()
    return 0


def cmd_status(_args: argparse.Namespace) -> int:
    health = _api_request("GET", "/api/health")
    cfg = load_config()
    if health and health.get("ok"):
        summary = _api_request("GET", "/api/summary?range=today") or {}
        tot = summary.get("totals", {})
        cur = summary.get("currency", {}).get("formatted", "$0.00")
        print(f"{APP_NAME} v{health['version']} — RUNNING on http://127.0.0.1:{cfg['port']}")
        print(f"  Today: {_fmt_tok(int(tot.get('total_tokens', 0)))} tokens · {cur} · Cache hit {tot.get('cache_hit_pct', 0)}%")
        print(f"  Watchers detected: {health.get('watchers_detected', 0)}")
        print(f"  Reverse proxy: {'ON (:' + str(health.get('proxy_port')) + ')' if health.get('proxy_running') else 'OFF (opt-in)'}")
        return 0
    print(f"{APP_NAME} daemon is OFFLINE (expected on http://127.0.0.1:{cfg['port']})")
    print("  Start it with: systemctl --user start tokengoblin.service  OR  tokengoblin daemon")
    return 1


def cmd_summary(args: argparse.Namespace) -> int:
    cfg = load_config()
    data = _api_request("GET", f"/api/summary?range={args.range}")
    if not data:
        db = TokenDB()
        data = db.get_summary(args.range, cfg)
        db.close()
    tot = data["totals"]
    cur = format_currency(tot["cost_usd"], cfg)["formatted"]
    print(f"⚡ {APP_NAME} ({args.range}) — {_fmt_tok(tot['total_tokens'])} tokens · {cur} · Cache {tot['cache_hit_pct']}%")
    print(f"   In: {_fmt_tok(tot['input_tokens'])} | Out: {_fmt_tok(tot['output_tokens'])} | Cache R: {_fmt_tok(tot['cache_read_tokens'])} | Cache W: {_fmt_tok(tot['cache_write_tokens'])} | Think: {_fmt_tok(tot['reasoning_tokens'])}")
    if data["by_agent"]:
        print("   Agents:")
        for a in data["by_agent"][:8]:
            acost = format_currency(a["cost_usd"], cfg)["formatted"]
            print(f"     • {a['name']:<22} {_fmt_tok(a['total_tokens']):>8}   {acost:>8}")
    return 0


def cmd_log(args: argparse.Namespace) -> int:
    payload = {
        "agent": args.agent,
        "source": "cli",
        "model": args.model,
        "billing_type": args.billing,
        "project": resolve_project_name(args.project or os.getcwd()),
        "session_id": args.session or f"cli-{int(time.time())}",
        "input_tokens": args.input,
        "output_tokens": args.output,
        "cache_read_tokens": args.cache_read,
        "cache_write_tokens": args.cache_write,
        "reasoning_tokens": args.reasoning,
        "cost_usd": args.cost,
    }
    resp = _api_request("POST", "/api/ingest", payload)
    if resp and resp.get("ok"):
        print(f"Logged {args.input + args.output + args.cache_read + args.cache_write + args.reasoning} tokens for {args.agent} ({args.model}).")
        return 0
    # Offline fallback: write directly to local SQLite
    cfg = load_config()
    db = TokenDB()
    payload["ts"] = time.time()
    payload["dedup_key"] = make_dedup_key("cli", payload, time.time_ns())
    db.insert_events([payload], pricing_overrides=cfg.get("pricing_overrides"))
    db.close()
    print(f"Logged directly to SQLite (daemon offline) for {args.agent} ({args.model}).")
    return 0


def cmd_proxy(args: argparse.Namespace) -> int:
    cfg = load_config()
    port = args.port or int(cfg.get("proxy_port", 18433))
    if args.action == "on":
        resp = _api_request("POST", "/api/proxy", {"enabled": True, "port": port})
        update_config({"proxy_enabled": True, "proxy_port": port})
        exports = (resp or {}).get("env_exports") or [
            f"export ANTHROPIC_BASE_URL=http://127.0.0.1:{port}/anthropic",
            f"export OPENAI_BASE_URL=http://127.0.0.1:{port}/openai/v1",
            f"export GEMINI_API_BASE_URL=http://127.0.0.1:{port}/gemini",
            f"export OPENROUTER_BASE_URL=http://127.0.0.1:{port}/openrouter/api/v1",
        ]
        print(f"Opt-in reverse proxy ENABLED on 127.0.0.1:{port}. Export in your shell:")
        for line in exports:
            print(f"  {line}")
        return 0
    if args.action == "off":
        _api_request("POST", "/api/proxy", {"enabled": False})
        update_config({"proxy_enabled": False})
        print("Opt-in reverse proxy DISABLED.")
        return 0
    if args.action == "env":
        print(f"export ANTHROPIC_BASE_URL=http://127.0.0.1:{port}/anthropic")
        print(f"export OPENAI_BASE_URL=http://127.0.0.1:{port}/openai/v1")
        print(f"export GEMINI_API_BASE_URL=http://127.0.0.1:{port}/gemini")
        print(f"export OPENROUTER_BASE_URL=http://127.0.0.1:{port}/openrouter/api/v1")
        return 0
    health = _api_request("GET", "/api/health")
    running = bool(health and health.get("proxy_running"))
    print(f"Proxy status: {'RUNNING on 127.0.0.1:' + str(port) if running else 'OFF (opt-in)'}")
    return 0


def cmd_adapters(_args: argparse.Namespace) -> int:
    db = TokenDB()
    c = Collector(db)
    print(f"Built-in watchers & custom plugins ({get_adapters_dir()}):")
    for st in c.watcher_statuses():
        flag = "DETECTED" if st["detected"] else "idle"
        print(f"  • {st['name']:<48} [{flag}]")
        if st.get("plugins"):
            print(f"      plugins: {', '.join(st['plugins'])}")
    db.close()
    return 0


def cmd_export(args: argparse.Namespace) -> int:
    db = TokenDB()
    sys.stdout.write(db.export_events(args.range, args.format))
    db.close()
    return 0


def cmd_open(_args: argparse.Namespace) -> int:
    cfg = load_config()
    url = f"http://127.0.0.1:{cfg['port']}"
    subprocess.Popen(["xdg-open", url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print(f"Opening {url}")
    return 0


def cmd_doctor(_args: argparse.Namespace) -> int:
    cfg = load_config()
    db = TokenDB()
    c = Collector(db)
    print(f"⚡ {APP_NAME} v{__version__} Doctor Diagnostics")
    print(f"  Config: {cfg['host']}:{cfg['port']} | Currency: {cfg['currency']} | Style: {cfg.get('ui', {}).get('style_preset', 'adwaita')}")
    health = _api_request("GET", "/api/health")
    print(f"  Daemon: {'RUNNING' if (health and health.get('ok')) else 'OFFLINE'}")
    limits = c.get_limits(cfg, force=True)
    print("  Live limits:")
    for prov_name, prov in (limits.get("providers") or {}).items():
        st_lbl = str(prov.get("status", "unknown")).upper()
        detail = prov.get("error") or f"{len(prov.get('buckets', []))} bucket(s)"
        print(f"    • {prov_name:<16} [{st_lbl}]  {detail}")
    print("  Watchers:")
    for st in c.watcher_statuses():
        state = "DETECTED" if st["detected"] else "not found"
        paths = ", ".join(st.get("paths", [])[:2]) or "-"
        print(f"    • {st['name']:<46} [{state}]  {paths}")
    added = c.scan_once()
    all_sum = db.get_summary("all", cfg)
    today_sum = db.get_summary("today", cfg)
    print(f"  Manual scan inserted: {added} new event(s)")
    print(f"  Today total:  {_fmt_tok(today_sum['totals']['total_tokens'])} tokens ({len(today_sum['by_agent'])} agent(s))")
    print(f"  All-time:     {_fmt_tok(all_sum['totals']['total_tokens'])} tokens across {all_sum['totals']['event_count']} call(s)")
    if all_sum["by_agent"]:
        print("  Detected agents (all-time):")
        for a in all_sum["by_agent"]:
            print(f"    - {a['name']:<22} {_fmt_tok(a['total_tokens']):>9} tok   {a['requests']} calls")
    db.close()
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="tokengoblin", description=f"{APP_NAME} — {TAGLINE}")
    parser.add_argument("--version", action="version", version=f"{APP_NAME} {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)

    p_daemon = sub.add_parser("daemon", help="Run the TokenGoblin background daemon")
    p_daemon.add_argument("--port", type=int, default=None)
    p_daemon.set_defaults(func=cmd_daemon)

    p_status = sub.add_parser("status", help="Check daemon health and today's totals")
    p_status.set_defaults(func=cmd_status)

    p_doc = sub.add_parser("doctor", help="Diagnose detected Antigravity/IDE/CLI paths and run a test scan")
    p_doc.set_defaults(func=cmd_doctor)

    p_sum = sub.add_parser("summary", help="Show token & cost breakdown")
    p_sum.add_argument("--range", default="today", choices=["today", "5h", "24h", "7d", "30d", "month", "all"])
    p_sum.set_defaults(func=cmd_summary)

    p_log = sub.add_parser("log", help="Manually log a token event from any custom agent or hook")
    p_log.add_argument("--agent", required=True)
    p_log.add_argument("--model", required=True)
    p_log.add_argument("--input", type=int, default=0)
    p_log.add_argument("--output", type=int, default=0)
    p_log.add_argument("--cache-read", type=int, default=0)
    p_log.add_argument("--cache-write", type=int, default=0)
    p_log.add_argument("--reasoning", type=int, default=0)
    p_log.add_argument("--project", default="")
    p_log.add_argument("--session", default="")
    p_log.add_argument("--billing", default="api", choices=["api", "subscription", "unknown"])
    p_log.add_argument("--cost", type=float, default=None)
    p_log.set_defaults(func=cmd_log)

    p_proxy = sub.add_parser("proxy", help="Manage opt-in localhost reverse proxy")
    p_proxy.add_argument("action", choices=["on", "off", "status", "env"])
    p_proxy.add_argument("--port", type=int, default=None)
    p_proxy.set_defaults(func=cmd_proxy)

    p_adp = sub.add_parser("adapters", help="List detected watchers and drop-in adapter plugins")
    p_adp.set_defaults(func=cmd_adapters)

    p_exp = sub.add_parser("export", help="Export metadata-only usage as CSV or JSON")
    p_exp.add_argument("--range", default="30d")
    p_exp.add_argument("--format", default="csv", choices=["csv", "json"])
    p_exp.set_defaults(func=cmd_export)

    p_open = sub.add_parser("open", help="Open the Adwaita web dashboard in your browser")
    p_open.set_defaults(func=cmd_open)

    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
