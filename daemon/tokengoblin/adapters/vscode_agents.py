"""Passive watcher for VS Code & fork coding extensions (Cline, Roo Code, Continue, Copilot, Claude, Gemini)."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from ..db import TokenDB
from .base import BaseWatcher, iter_new_lines, make_dedup_key, parse_timestamp, resolve_project_name

VSCODE_CONFIG_ROOTS = (
    ".config/Code/User/globalStorage",
    ".config/Code - Insiders/User/globalStorage",
    ".config/VSCodium/User/globalStorage",
    ".config/Cursor/User/globalStorage",
    ".config/Windsurf/User/globalStorage",
)

CLINE_EXT_IDS = (
    ("saoudrizwan.claude-dev", "vscode-cline"),
    ("rooveterinaryinc.roo-cline", "vscode-roo"),
    ("kilocode.kilo-code", "vscode-kilo"),
)

COPILOT_USAGE_RE = re.compile(
    r"(?:prompt_tokens|input_tokens|promptTokens)[\":=\s]+(\d+).*?(?:completion_tokens|output_tokens|completionTokens)[\":=\s]+(\d+)",
    re.IGNORECASE,
)


class VSCodeAgentsWatcher(BaseWatcher):
    id = "vscode_agents"
    name = "VS Code & Forks (Cline / Roo / Continue / Copilot)"

    def _storage_roots(self, home: Path) -> list[Path]:
        return [home / rel for rel in VSCODE_CONFIG_ROOTS if (home / rel).exists()]

    def status(self, home: Path | None = None) -> dict[str, Any]:
        h = home or Path.home()
        roots = self._storage_roots(h)
        cont = h / ".continue" / "dev_data"
        if cont.exists():
            roots.append(cont)
        return {"id": self.id, "name": self.name, "detected": bool(roots), "paths": [str(r) for r in roots]}

    def _scan_cline_like(self, db: TokenDB, ext_dir: Path, agent_name: str, events: list[dict[str, Any]]) -> None:
        tasks_dir = ext_dir / "tasks"
        if not tasks_dir.exists():
            return
        for ui_file in tasks_dir.glob("*/ui_messages.json"):
            try:
                st = ui_file.stat()
            except OSError:
                continue
            prev_ino, prev_mtime, prev_off = db.get_file_offset(str(ui_file))
            if prev_ino == int(st.st_ino) and abs(prev_mtime - st.st_mtime) < 1e-6 and prev_off == int(st.st_size):
                continue
            try:
                msgs = json.loads(ui_file.read_text(encoding="utf-8", errors="ignore"))
            except (OSError, json.JSONDecodeError):
                continue
            task_id = ui_file.parent.name
            if isinstance(msgs, list):
                for idx, m in enumerate(msgs):
                    if not isinstance(m, dict) or m.get("say") != "api_req_started":
                        continue
                    text = m.get("text")
                    if not isinstance(text, str) or not text.startswith("{"):
                        continue
                    try:
                        info = json.loads(text)
                    except json.JSONDecodeError:
                        continue
                    inp = int(info.get("tokensIn", 0) or 0)
                    out = int(info.get("tokensOut", 0) or 0)
                    cr = int(info.get("cacheReads", 0) or 0)
                    cw = int(info.get("cacheWrites", 0) or 0)
                    if (inp + out + cr + cw) <= 0:
                        continue
                    ts = parse_timestamp(m.get("ts"), fallback=st.st_mtime)
                    model = str(info.get("model") or info.get("apiProtocol") or "claude-sonnet-4")
                    events.append({
                        "dedup_key": make_dedup_key(agent_name, task_id, idx, inp, out, cr, cw),
                        "ts": ts,
                        "agent": agent_name,
                        "source": "watcher",
                        "billing_type": "api",
                        "model": model,
                        "project": resolve_project_name(info.get("cwd") or ""),
                        "session_id": task_id,
                        "input_tokens": inp,
                        "output_tokens": out,
                        "cache_read_tokens": cr,
                        "cache_write_tokens": cw,
                        "reasoning_tokens": 0,
                        "cost_usd": info.get("cost"),
                    })
            db.set_file_offset(str(ui_file), int(st.st_ino), float(st.st_mtime), int(st.st_size))

    def _scan_continue(self, db: TokenDB, home: Path, events: list[dict[str, Any]]) -> None:
        dev_data = home / ".continue" / "dev_data"
        if not dev_data.exists():
            return
        for path in dev_data.rglob("*.jsonl"):
            fallback_ts = path.stat().st_mtime if path.exists() else 0.0
            for offset, line in iter_new_lines(db, path):
                if not line or not line.startswith("{"):
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue
                usage = obj.get("usage") if isinstance(obj.get("usage"), dict) else obj
                inp = int(usage.get("promptTokens", 0) or usage.get("prompt_tokens", 0) or usage.get("input_tokens", 0) or 0)
                out = int(usage.get("completionTokens", 0) or usage.get("completion_tokens", 0) or usage.get("output_tokens", 0) or 0)
                if (inp + out) <= 0:
                    continue
                model = str(obj.get("model") or obj.get("modelTitle") or "unknown")
                ts = parse_timestamp(obj.get("timestamp"), fallback=fallback_ts)
                events.append({
                    "dedup_key": make_dedup_key("vscode-continue", path.name, offset, inp, out),
                    "ts": ts,
                    "agent": "vscode-continue",
                    "source": "watcher",
                    "billing_type": "api",
                    "model": model,
                    "project": resolve_project_name(obj.get("workspaceDir") or ""),
                    "session_id": path.stem,
                    "input_tokens": inp,
                    "output_tokens": out,
                    "cache_read_tokens": int(usage.get("cache_read_tokens", 0) or 0),
                    "cache_write_tokens": 0,
                    "reasoning_tokens": 0,
                })

    def _scan_vscode_logs(self, db: TokenDB, home: Path, events: list[dict[str, Any]]) -> None:
        # Scans VS Code extension host logs for Copilot Chat / Gemini Code Assist / Claude VS Code usage lines
        for cfg_name in ("Code", "Code - Insiders", "VSCodium", "Cursor", "Windsurf"):
            logs_root = home / ".config" / cfg_name / "logs"
            if not logs_root.exists():
                continue
            # Only inspect the 3 most recent session log directories to keep scanning instant
            sessions = sorted((p for p in logs_root.iterdir() if p.is_dir()), key=lambda p: p.stat().st_mtime, reverse=True)[:3]
            for sess in sessions:
                for log_file in sess.rglob("*.log"):
                    lname = log_file.name.lower()
                    if not any(k in lname for k in ("copilot", "claude", "gemini", "cline")):
                        continue
                    agent = (
                        "vscode-copilot" if "copilot" in lname
                        else ("vscode-claude" if "claude" in lname
                              else ("vscode-gemini" if "gemini" in lname else "vscode-agent"))
                    )
                    fallback_ts = log_file.stat().st_mtime if log_file.exists() else 0.0
                    for offset, line in iter_new_lines(db, log_file):
                        m = COPILOT_USAGE_RE.search(line)
                        if not m:
                            continue
                        inp, out = int(m.group(1)), int(m.group(2))
                        if (inp + out) <= 0:
                            continue
                        events.append({
                            "dedup_key": make_dedup_key(agent, log_file.name, offset, inp, out),
                            "ts": fallback_ts,
                            "agent": agent,
                            "source": "watcher",
                            "billing_type": "subscription",
                            "model": "gpt-4o" if "copilot" in agent else "unknown",
                            "project": "",
                            "session_id": sess.name,
                            "input_tokens": inp,
                            "output_tokens": out,
                            "cache_read_tokens": 0,
                            "cache_write_tokens": 0,
                            "reasoning_tokens": 0,
                        })

    def scan(self, db: TokenDB, home: Path | None = None) -> list[dict[str, Any]]:
        h = home or Path.home()
        events: list[dict[str, Any]] = []
        for root in self._storage_roots(h):
            for ext_id, agent_name in CLINE_EXT_IDS:
                ext_dir = root / ext_id
                if ext_dir.exists():
                    self._scan_cline_like(db, ext_dir, agent_name, events)
        self._scan_continue(db, h, events)
        self._scan_vscode_logs(db, h, events)
        return events
