"""Passive watcher for Claude Code JSONL transcripts (~/.claude/projects/**/*.jsonl)."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from ..db import TokenDB
from .base import BaseWatcher, iter_new_lines, make_dedup_key, parse_timestamp, resolve_project_name


class ClaudeCodeWatcher(BaseWatcher):
    id = "claude_code"
    name = "Claude Code"

    def _roots(self, home: Path) -> list[Path]:
        env_dir = os.environ.get("CLAUDE_CONFIG_DIR")
        roots = [home / ".claude" / "projects"]
        if env_dir:
            roots.insert(0, Path(env_dir).expanduser() / "projects")
        return [r for r in roots if r.exists()]

    def status(self, home: Path | None = None) -> dict[str, Any]:
        h = home or Path.home()
        roots = self._roots(h)
        return {"id": self.id, "name": self.name, "detected": bool(roots), "paths": [str(r) for r in roots]}

    def scan(self, db: TokenDB, home: Path | None = None) -> list[dict[str, Any]]:
        h = home or Path.home()
        events: list[dict[str, Any]] = []
        for root in self._roots(h):
            for path in root.rglob("*.jsonl"):
                fallback_ts = path.stat().st_mtime if path.exists() else None
                for offset, line in iter_new_lines(db, path):
                    if not line or '"usage"' not in line:
                        continue
                    try:
                        obj = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    msg = obj.get("message") if isinstance(obj.get("message"), dict) else obj
                    usage = msg.get("usage") if isinstance(msg, dict) else None
                    if not isinstance(usage, dict):
                        continue

                    inp = int(usage.get("input_tokens", 0) or 0)
                    out = int(usage.get("output_tokens", 0) or 0)
                    cr = int(usage.get("cache_read_input_tokens", 0) or 0)
                    cw = int(usage.get("cache_creation_input_tokens", 0) or 0)
                    reas = int(usage.get("thinking_tokens", 0) or usage.get("reasoning_tokens", 0) or 0)
                    if (inp + out + cr + cw + reas) <= 0:
                        continue

                    model = str(msg.get("model") or obj.get("model") or "claude-sonnet-4")
                    req_id = obj.get("requestId") or msg.get("id") or obj.get("uuid") or f"{path}:{offset}"
                    session_id = str(obj.get("sessionId") or path.stem)
                    project = resolve_project_name(obj.get("cwd") or "")
                    ts = parse_timestamp(obj.get("timestamp"), fallback=fallback_ts)

                    events.append({
                        "dedup_key": make_dedup_key("claude-code", req_id, inp, out, cr, cw),
                        "ts": ts,
                        "agent": "claude-code",
                        "source": "watcher",
                        "billing_type": "subscription" if not os.environ.get("ANTHROPIC_API_KEY") else "api",
                        "model": model,
                        "project": project,
                        "session_id": session_id,
                        "input_tokens": inp,
                        "output_tokens": out,
                        "cache_read_tokens": cr,
                        "cache_write_tokens": cw,
                        "reasoning_tokens": reas,
                        "cost_usd": obj.get("costUSD"),
                    })
        return events
