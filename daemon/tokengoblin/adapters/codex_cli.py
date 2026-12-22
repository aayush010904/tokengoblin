"""Passive watcher for OpenAI Codex CLI session transcripts (~/.codex/sessions/**/*.jsonl)."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from ..db import TokenDB
from .base import BaseWatcher, iter_new_lines, make_dedup_key, parse_timestamp, resolve_project_name


class CodexCLIWatcher(BaseWatcher):
    id = "codex_cli"
    name = "OpenAI Codex CLI"

    def _roots(self, home: Path) -> list[Path]:
        env_home = os.environ.get("CODEX_HOME")
        roots = [home / ".codex" / "sessions"]
        if env_home:
            roots.insert(0, Path(env_home).expanduser() / "sessions")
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
                fallback_ts = path.stat().st_mtime if path.exists() else 0.0
                session_model = "gpt-5-codex"
                session_project = ""
                for offset, line in iter_new_lines(db, path):
                    if not line:
                        continue
                    try:
                        obj = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(obj, dict):
                        continue

                    payload = obj.get("payload") if isinstance(obj.get("payload"), dict) else obj
                    if obj.get("type") == "session_meta" and isinstance(payload, dict):
                        session_project = resolve_project_name(payload.get("cwd") or "")
                        if payload.get("model"):
                            session_model = str(payload["model"])
                        continue
                    if obj.get("type") == "turn_context" and isinstance(payload, dict):
                        if payload.get("model"):
                            session_model = str(payload["model"])
                        if payload.get("cwd"):
                            session_project = resolve_project_name(payload["cwd"])
                        continue

                    # Codex emits event_msg -> payload.type == "token_count" with info.last_token_usage
                    usage = None
                    if payload.get("type") == "token_count" and isinstance(payload.get("info"), dict):
                        usage = payload["info"].get("last_token_usage") or payload["info"].get("total_token_usage")
                    elif isinstance(payload.get("usage"), dict):
                        usage = payload["usage"]
                    elif isinstance(obj.get("usage"), dict):
                        usage = obj["usage"]

                    if not isinstance(usage, dict):
                        continue

                    inp = int(usage.get("input_tokens", 0) or usage.get("prompt_tokens", 0) or 0)
                    out = int(usage.get("output_tokens", 0) or usage.get("completion_tokens", 0) or 0)
                    cr = int(usage.get("cached_input_tokens", 0) or usage.get("cache_read_input_tokens", 0) or 0)
                    reas = int(usage.get("reasoning_output_tokens", 0) or usage.get("reasoning_tokens", 0) or 0)
                    # Nested OpenAI details format
                    if isinstance(usage.get("input_tokens_details"), dict):
                        cr = max(cr, int(usage["input_tokens_details"].get("cached_tokens", 0) or 0))
                    if isinstance(usage.get("output_tokens_details"), dict):
                        reas = max(reas, int(usage["output_tokens_details"].get("reasoning_tokens", 0) or 0))

                    if (inp + out + cr + reas) <= 0:
                        continue

                    model = str(payload.get("model") or obj.get("model") or session_model)
                    ts = parse_timestamp(obj.get("timestamp") or payload.get("timestamp"), fallback=fallback_ts)
                    events.append({
                        "dedup_key": make_dedup_key("codex-cli", path.name, offset, inp, out, cr, reas),
                        "ts": ts,
                        "agent": "codex-cli",
                        "source": "watcher",
                        "billing_type": "subscription" if not os.environ.get("OPENAI_API_KEY") else "api",
                        "model": model,
                        "project": session_project,
                        "session_id": path.stem,
                        "input_tokens": max(0, inp - cr) if cr and inp >= cr else inp,
                        "output_tokens": out,
                        "cache_read_tokens": cr,
                        "cache_write_tokens": 0,
                        "reasoning_tokens": reas,
                    })
        return events
