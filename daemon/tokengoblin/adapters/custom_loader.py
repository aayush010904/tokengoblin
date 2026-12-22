"""Dynamic drop-in adapter plugin loader (~/.config/tokengoblin/adapters/*.py and *.json).

Allows supporting ANY future coding agent without editing TokenGoblin core:
- Declarative JSON adapter: specify `agent`, `glob`, and `fields` mapping dot-paths into JSONL records.
- Python plugin adapter: define `scan(db, home)` returning list[dict] events, or `parse_line(line, path)`.
"""

from __future__ import annotations

import glob as globmod
import importlib.util
import json
from pathlib import Path
from typing import Any

from ..config import get_adapters_dir
from ..db import TokenDB
from .base import BaseWatcher, iter_new_lines, make_dedup_key, parse_timestamp, resolve_project_name


def _get_dot(obj: dict[str, Any], dotted: str | None) -> Any:
    if not dotted:
        return None
    cur: Any = obj
    for part in dotted.split("."):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return None
    return cur


class CustomPluginWatcher(BaseWatcher):
    id = "custom_plugins"
    name = "Drop-In Custom Adapters"

    def __init__(self) -> None:
        self._py_cache: dict[str, tuple[float, Any]] = {}
        self.loaded_plugins: list[dict[str, Any]] = []

    def _dir(self) -> Path:
        return get_adapters_dir()

    def status(self, home: Path | None = None) -> dict[str, Any]:
        d = self._dir()
        files = sorted(list(d.glob("*.json")) + list(d.glob("*.py"))) if d.exists() else []
        return {
            "id": self.id,
            "name": self.name,
            "detected": bool(files),
            "paths": [str(d)],
            "plugins": [f.name for f in files],
        }

    def _run_json_adapter(self, spec_path: Path, db: TokenDB, home: Path) -> list[dict[str, Any]]:
        try:
            spec = json.loads(spec_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []
        if not isinstance(spec, dict) or not spec.get("glob"):
            return []

        agent_name = str(spec.get("agent") or spec_path.stem)
        pattern = str(spec["glob"]).replace("~", str(home))
        fields = spec.get("fields") if isinstance(spec.get("fields"), dict) else {}
        billing_type = str(spec.get("billing_type") or "api")
        events: list[dict[str, Any]] = []

        for matched in globmod.glob(pattern, recursive=True):
            path = Path(matched)
            if not path.is_file():
                continue
            fallback_ts = path.stat().st_mtime
            for offset, line in iter_new_lines(db, path):
                if not line or not line.startswith("{"):
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if not isinstance(obj, dict):
                    continue
                inp = int(_get_dot(obj, fields.get("input_tokens", "input_tokens")) or 0)
                out = int(_get_dot(obj, fields.get("output_tokens", "output_tokens")) or 0)
                cr = int(_get_dot(obj, fields.get("cache_read_tokens", "cache_read_tokens")) or 0)
                cw = int(_get_dot(obj, fields.get("cache_write_tokens", "cache_write_tokens")) or 0)
                reas = int(_get_dot(obj, fields.get("reasoning_tokens", "reasoning_tokens")) or 0)
                if (inp + out + cr + cw + reas) <= 0:
                    continue

                model = str(_get_dot(obj, fields.get("model", "model")) or spec.get("default_model") or "unknown")
                ts = parse_timestamp(_get_dot(obj, fields.get("timestamp", "timestamp")), fallback=fallback_ts)
                project = resolve_project_name(_get_dot(obj, fields.get("project", "cwd")) or "")
                session_id = str(_get_dot(obj, fields.get("session_id", "session_id")) or path.stem)
                events.append({
                    "dedup_key": make_dedup_key("plugin-json", agent_name, path.name, offset, inp, out, cr, cw, reas),
                    "ts": ts,
                    "agent": agent_name,
                    "source": "plugin",
                    "billing_type": billing_type,
                    "model": model,
                    "project": project,
                    "session_id": session_id,
                    "input_tokens": inp,
                    "output_tokens": out,
                    "cache_read_tokens": cr,
                    "cache_write_tokens": cw,
                    "reasoning_tokens": reas,
                })
        return events

    def _load_py_module(self, path: Path) -> Any | None:
        try:
            mtime = path.stat().st_mtime
        except OSError:
            return None
        cached = self._py_cache.get(str(path))
        if cached and abs(cached[0] - mtime) < 1e-6:
            return cached[1]
        try:
            mod_name = f"tokengoblin_user_adapter_{path.stem}"
            spec = importlib.util.spec_from_file_location(mod_name, str(path))
            if not spec or not spec.loader:
                return None
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            self._py_cache[str(path)] = (mtime, mod)
            return mod
        except Exception:
            return None

    def scan(self, db: TokenDB, home: Path | None = None) -> list[dict[str, Any]]:
        h = home or Path.home()
        d = self._dir()
        if not d.exists():
            return []

        events: list[dict[str, Any]] = []
        loaded: list[dict[str, Any]] = []

        for spec_path in sorted(d.glob("*.json")):
            loaded.append({"file": spec_path.name, "type": "json"})
            events.extend(self._run_json_adapter(spec_path, db, h))

        for py_path in sorted(d.glob("*.py")):
            if py_path.name.startswith("_"):
                continue
            mod = self._load_py_module(py_path)
            if mod is None:
                continue
            loaded.append({"file": py_path.name, "type": "python"})
            scan_fn = getattr(mod, "scan", None)
            if callable(scan_fn):
                try:
                    res = scan_fn(db, h)
                    if isinstance(res, list):
                        for ev in res:
                            if isinstance(ev, dict):
                                ev.setdefault("source", "plugin")
                                ev.setdefault("agent", py_path.stem)
                                ev.setdefault("dedup_key", make_dedup_key("plugin-py", py_path.stem, ev))
                                events.append(ev)
                except Exception:
                    continue

        self.loaded_plugins = loaded
        return events
