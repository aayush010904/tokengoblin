"""Passive watcher for OpenCode, Aider, and Goose CLI coding agents."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from ..db import TokenDB
from .base import BaseWatcher, iter_new_lines, make_dedup_key, parse_timestamp, resolve_project_name


class CLIAgentsWatcher(BaseWatcher):
    id = "cli_agents"
    name = "OpenCode / Aider / Goose"

    def _opencode_dir(self, home: Path) -> Path:
        xdg = os.environ.get("XDG_DATA_HOME")
        base = Path(xdg).expanduser() if xdg else home / ".local" / "share"
        return base / "opencode" / "storage" / "message"

    def _goose_dir(self, home: Path) -> Path:
        xdg = os.environ.get("XDG_DATA_HOME")
        base = Path(xdg).expanduser() if xdg else home / ".local" / "share"
        return base / "goose" / "sessions"

    def _aider_log(self, home: Path) -> Path:
        return home / ".aider.analytics.jsonl"

    def status(self, home: Path | None = None) -> dict[str, Any]:
        h = home or Path.home()
        found = [str(p) for p in (self._opencode_dir(h), self._goose_dir(h), self._aider_log(h)) if p.exists()]
        return {"id": self.id, "name": self.name, "detected": bool(found), "paths": found}

    def scan(self, db: TokenDB, home: Path | None = None) -> list[dict[str, Any]]:
        h = home or Path.home()
        events: list[dict[str, Any]] = []

        # 1) OpenCode message JSON files
        oc_dir = self._opencode_dir(h)
        if oc_dir.exists():
            for path in oc_dir.rglob("*.json"):
                try:
                    st = path.stat()
                except OSError:
                    continue
                prev_ino, prev_mtime, prev_off = db.get_file_offset(str(path))
                if prev_ino == int(st.st_ino) and abs(prev_mtime - st.st_mtime) < 1e-6 and prev_off == int(st.st_size):
                    continue
                try:
                    obj = json.loads(path.read_text(encoding="utf-8", errors="ignore"))
                except (OSError, json.JSONDecodeError):
                    continue
                tokens = obj.get("tokens") if isinstance(obj, dict) else None
                if isinstance(tokens, dict):
                    inp = int(tokens.get("input", 0) or 0)
                    out = int(tokens.get("output", 0) or 0)
                    reas = int(tokens.get("reasoning", 0) or 0)
                    cache = tokens.get("cache") if isinstance(tokens.get("cache"), dict) else {}
                    cr = int(cache.get("read", 0) or 0)
                    cw = int(cache.get("write", 0) or 0)
                    if (inp + out + reas + cr + cw) > 0:
                        ts_obj = obj.get("time") if isinstance(obj.get("time"), dict) else {}
                        ts = parse_timestamp(ts_obj.get("completed") or ts_obj.get("created"), fallback=st.st_mtime)
                        events.append({
                            "dedup_key": make_dedup_key("opencode", obj.get("id") or path.stem, inp, out, cr, cw),
                            "ts": ts,
                            "agent": "opencode",
                            "source": "watcher",
                            "billing_type": "api",
                            "model": str(obj.get("modelID") or obj.get("model") or "unknown"),
                            "project": resolve_project_name(obj.get("path", {}).get("cwd") if isinstance(obj.get("path"), dict) else ""),
                            "session_id": str(obj.get("sessionID") or path.parent.name),
                            "input_tokens": inp,
                            "output_tokens": out,
                            "cache_read_tokens": cr,
                            "cache_write_tokens": cw,
                            "reasoning_tokens": reas,
                            "cost_usd": obj.get("cost"),
                        })
                db.set_file_offset(str(path), int(st.st_ino), float(st.st_mtime), int(st.st_size))

        # 2) Aider analytics JSONL
        aider_log = self._aider_log(h)
        if aider_log.exists():
            fallback_ts = aider_log.stat().st_mtime
            for offset, line in iter_new_lines(db, aider_log):
                if not line or not line.startswith("{"):
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue
                props = obj.get("properties") if isinstance(obj.get("properties"), dict) else obj
                inp = int(props.get("prompt_tokens", 0) or props.get("sent_tokens", 0) or 0)
                out = int(props.get("completion_tokens", 0) or props.get("received_tokens", 0) or 0)
                if (inp + out) <= 0:
                    continue
                events.append({
                    "dedup_key": make_dedup_key("aider", offset, inp, out, obj.get("time")),
                    "ts": parse_timestamp(obj.get("time"), fallback=fallback_ts),
                    "agent": "aider",
                    "source": "watcher",
                    "billing_type": "api",
                    "model": str(props.get("main_model") or props.get("model") or "unknown"),
                    "project": resolve_project_name(props.get("repo") or ""),
                    "session_id": str(props.get("session_id") or "aider"),
                    "input_tokens": inp,
                    "output_tokens": out,
                    "cache_read_tokens": int(props.get("cache_read_tokens", 0) or 0),
                    "cache_write_tokens": int(props.get("cache_creation_tokens", 0) or 0),
                    "reasoning_tokens": 0,
                    "cost_usd": props.get("cost"),
                })

        # 3) Goose JSONL sessions
        goose_dir = self._goose_dir(h)
        if goose_dir.exists():
            for path in goose_dir.rglob("*.jsonl"):
                fallback_ts = path.stat().st_mtime if path.exists() else 0.0
                for offset, line in iter_new_lines(db, path):
                    if not line or not line.startswith("{"):
                        continue
                    try:
                        obj = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    usage = obj.get("usage") if isinstance(obj.get("usage"), dict) else None
                    if not usage:
                        continue
                    inp = int(usage.get("input_tokens", 0) or usage.get("prompt_tokens", 0) or 0)
                    out = int(usage.get("output_tokens", 0) or usage.get("completion_tokens", 0) or 0)
                    if (inp + out) <= 0:
                        continue
                    events.append({
                        "dedup_key": make_dedup_key("goose", path.name, offset, inp, out),
                        "ts": parse_timestamp(obj.get("timestamp"), fallback=fallback_ts),
                        "agent": "goose",
                        "source": "watcher",
                        "billing_type": "api",
                        "model": str(obj.get("model") or "unknown"),
                        "project": resolve_project_name(obj.get("working_dir") or ""),
                        "session_id": path.stem,
                        "input_tokens": inp,
                        "output_tokens": out,
                        "cache_read_tokens": int(usage.get("cache_read_tokens", 0) or 0),
                        "cache_write_tokens": int(usage.get("cache_write_tokens", 0) or 0),
                        "reasoning_tokens": int(usage.get("reasoning_tokens", 0) or 0),
                    })
        return events
