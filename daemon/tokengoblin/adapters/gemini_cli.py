"""Passive watcher for Gemini CLI & Antigravity local session/telemetry files (~/.gemini)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from ..db import TokenDB
from .base import BaseWatcher, iter_new_lines, make_dedup_key, parse_timestamp, resolve_project_name


class GeminiCLIWatcher(BaseWatcher):
    id = "gemini_cli"
    name = "Gemini CLI / Antigravity"

    def _root(self, home: Path) -> Path:
        return home / ".gemini"

    def status(self, home: Path | None = None) -> dict[str, Any]:
        h = home or Path.home()
        root = self._root(h)
        return {"id": self.id, "name": self.name, "detected": root.exists(), "paths": [str(root)] if root.exists() else []}

    def _extract_usage_from_obj(self, obj: dict[str, Any], default_agent: str, path: Path, idx: Any, fallback_ts: float) -> dict[str, Any] | None:
        # Supports Gemini CLI chat JSON, usageMetadata, tokens dict, and Antigravity telemetry JSONL
        usage = (
            obj.get("usageMetadata")
            or obj.get("usage_metadata")
            or obj.get("tokens")
            or obj.get("usage")
        )
        if not isinstance(usage, dict):
            return None

        inp = int(usage.get("input", 0) or usage.get("promptTokenCount", 0) or usage.get("input_tokens", 0) or 0)
        out = int(usage.get("output", 0) or usage.get("candidatesTokenCount", 0) or usage.get("output_tokens", 0) or 0)
        cr = int(usage.get("cached", 0) or usage.get("cachedContentTokenCount", 0) or usage.get("cache_read_tokens", 0) or 0)
        cw = int(usage.get("cache_write_tokens", 0) or 0)
        reas = int(usage.get("thoughts", 0) or usage.get("thoughtsTokenCount", 0) or usage.get("reasoning_tokens", 0) or 0)
        if (inp + out + cr + cw + reas) <= 0:
            return None

        model = str(obj.get("model") or obj.get("modelVersion") or "gemini-2.5-pro")
        ts = parse_timestamp(obj.get("timestamp") or obj.get("ts"), fallback=fallback_ts)
        session_id = str(obj.get("sessionId") or obj.get("session_id") or path.stem)
        project = resolve_project_name(obj.get("cwd") or obj.get("projectPath") or "")
        agent = str(obj.get("agent") or default_agent)
        msg_id = obj.get("id") or f"{path}:{idx}"

        return {
            "dedup_key": make_dedup_key(agent, msg_id, inp, out, cr, reas),
            "ts": ts,
            "agent": agent,
            "source": "watcher",
            "billing_type": "subscription",
            "model": model,
            "project": project,
            "session_id": session_id,
            "input_tokens": inp,
            "output_tokens": out,
            "cache_read_tokens": cr,
            "cache_write_tokens": cw,
            "reasoning_tokens": reas,
        }

    def scan(self, db: TokenDB, home: Path | None = None) -> list[dict[str, Any]]:
        h = home or Path.home()
        root = self._root(h)
        if not root.exists():
            return []

        events: list[dict[str, Any]] = []

        # 1) JSONL logs / sessions (Gemini CLI & Antigravity telemetry logs)
        for path in list(root.glob("**/*.jsonl")) + list(root.glob("**/telemetry*.log")):
            if "node_modules" in path.parts or "brain" in path.parts and path.name.startswith("transcript_full"):
                continue
            fallback_ts = path.stat().st_mtime if path.exists() else 0.0
            default_agent = "antigravity" if ("antigravity" in str(path).lower() or "jetski" in str(path).lower()) else "gemini-cli"
            for offset, line in iter_new_lines(db, path):
                if not line or not line.startswith("{"):
                    continue
                if "token" not in line.lower() and "usage" not in line.lower():
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if not isinstance(obj, dict):
                    continue
                ev = self._extract_usage_from_obj(obj, default_agent, path, offset, fallback_ts)
                if ev:
                    events.append(ev)

        # 2) Gemini CLI structured chat session JSON files (~/.gemini/tmp/<hash>/chats/session-*.json)
        for path in root.glob("tmp/*/chats/*.json"):
            try:
                st = path.stat()
            except OSError:
                continue
            prev_ino, prev_mtime, prev_off = db.get_file_offset(str(path))
            if prev_ino == int(st.st_ino) and abs(prev_mtime - st.st_mtime) < 1e-6 and prev_off == int(st.st_size):
                continue
            try:
                data = json.loads(path.read_text(encoding="utf-8", errors="ignore"))
            except (OSError, json.JSONDecodeError):
                continue
            messages = data.get("messages") if isinstance(data, dict) else None
            if isinstance(messages, list):
                project = resolve_project_name(data.get("cwd") or data.get("projectRoot") or "")
                session_id = str(data.get("sessionId") or path.stem)
                for idx, m in enumerate(messages):
                    if not isinstance(m, dict):
                        continue
                    ev = self._extract_usage_from_obj(m, "gemini-cli", path, idx, st.st_mtime)
                    if ev:
                        if not ev["project"] and project:
                            ev["project"] = project
                        ev["session_id"] = session_id
                        events.append(ev)
            db.set_file_offset(str(path), int(st.st_ino), float(st.st_mtime), int(st.st_size))

        return events
