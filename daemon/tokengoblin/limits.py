"""Real subscription limit providers for TokenGoblin.

Uses documented, sanctioned sources only — zero hardcoded fake caps:
  1. Google Antigravity (`agy usage --json`, fallback `agy -p "/usage" --output-format json`)
     -> Live Gemini & Claude/GPT 5-hour and weekly quota buckets.
  2. OpenAI Codex (`~/.codex/sessions/**/*.jsonl`, shared by the VS Code Codex extension & CLI)
     -> Latest `payload.rate_limits` primary/secondary windows (5-hour & weekly).
"""

from __future__ import annotations

import datetime as dt
import json
import os
import shutil
import subprocess
import threading
import time
from pathlib import Path
from typing import Any

# Unused 100% pools in `agy usage --json` may report the Unix epoch baseline.
_EPOCH_SENTINEL_TS = 31_536_000.0  # 1971-01-01T00:00:00Z


def _parse_iso_utc(raw: str | None) -> float | None:
    if not raw or not isinstance(raw, str):
        return None
    text = raw.strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = dt.datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=dt.timezone.utc)
    ts = parsed.timestamp()
    if ts <= _EPOCH_SENTINEL_TS:
        return None
    return ts


def _format_window_short(window: str | None, window_minutes: int | None = None) -> str:
    if window:
        w = window.strip().lower()
        if w in ("5h", "5-hour", "5hr", "five_hour"):
            return "5h"
        if w in ("weekly", "week", "7d"):
            return "Weekly"
        if w in ("daily", "day", "24h"):
            return "Daily"
        if w in ("3h", "3hr"):
            return "3h"
        return window.strip()
    if window_minutes and window_minutes > 0:
        if window_minutes >= 10080 and window_minutes % 10080 == 0:
            weeks = window_minutes // 10080
            return "Weekly" if weeks == 1 else f"{weeks}w"
        if window_minutes >= 1440 and window_minutes % 1440 == 0:
            days = window_minutes // 1440
            return "Daily" if days == 1 else f"{days}d"
        if window_minutes >= 60 and window_minutes % 60 == 0:
            return f"{window_minutes // 60}h"
        return f"{window_minutes}m"
    return "Window"


def _window_total_seconds(win_label: str, window_minutes: int | None = None) -> int | None:
    if window_minutes and window_minutes > 0:
        return int(window_minutes * 60)
    lbl = (win_label or "").strip().lower()
    if lbl == "5h":
        return 5 * 3600
    if lbl == "3h":
        return 3 * 3600
    if lbl == "daily":
        return 86400
    if lbl == "weekly":
        return 7 * 86400
    return None


def _compute_pace(used_pct: float, resets_in_sec: int, win_label: str, inactive: bool, expired: bool, window_minutes: int | None = None) -> str:
    if inactive or expired:
        return ""
    if used_pct >= 100.0:
        return "limit reached"
    if used_pct >= 80.0:
        return "near limit"
    total_sec = _window_total_seconds(win_label, window_minutes)
    if not total_sec or resets_in_sec <= 0 or resets_in_sec > total_sec:
        return ""
    elapsed_pct = ((total_sec - resets_in_sec) / total_sec) * 100.0
    if used_pct > elapsed_pct + 20.0:
        return "fast burn"
    return "pace ok"


def is_antigravity_installed(configured_path: str = "", home: Path | None = None) -> bool:
    """Returns True only if Antigravity CLI (`agy`) or its local app/data directories exist."""
    if find_agy_binary(configured_path, home=home):
        return True
    h = home or Path.home()
    return any(
        p.exists()
        for p in (
            h / ".gemini" / "antigravity",
            h / ".config" / "Antigravity",
            h / ".config" / "Antigravity - Insiders",
        )
    )


def is_codex_installed(home: Path | None = None) -> bool:
    """Returns True only if OpenAI Codex CLI or its local config/session directory exists."""
    if shutil.which("codex"):
        return True
    env_home = os.environ.get("CODEX_HOME")
    if env_home and Path(env_home).expanduser().exists():
        return True
    h = home or Path.home()
    return (h / ".codex").exists()


def _shorten_agy_group(name: str) -> str:
    low = (name or "").lower()
    if "gemini" in low:
        return "Gemini"
    if "claude" in low and "gpt" in low:
        return "Claude & GPT"
    if "claude" in low:
        return "Claude"
    if "gpt" in low:
        return "GPT"
    return (name or "Antigravity").strip()


def find_agy_binary(configured_path: str = "", home: Path | None = None) -> str | None:
    """Finds the `agy` CLI executable without guessing outside standard user paths."""
    if configured_path:
        p = Path(configured_path).expanduser()
        if p.is_file() and os.access(p, os.X_OK):
            return str(p)
        resolved = shutil.which(configured_path)
        if resolved:
            return resolved
        return None

    which_agy = shutil.which("agy")
    if which_agy:
        return which_agy

    h = home or Path.home()
    candidates = (
        h / ".local" / "bin" / "agy",
        h / ".config" / "Antigravity" / "bin" / "agy",
        h / ".gemini" / "antigravity" / "bin" / "agy",
        Path("/usr/local/bin/agy"),
    )
    for cand in candidates:
        if cand.is_file() and os.access(cand, os.X_OK):
            return str(cand)
    return None


def parse_agy_usage_json(payload: dict[str, Any], now: float | None = None) -> list[dict[str, Any]]:
    """Parses the JSON envelope emitted by `agy usage --json` or `agy -p \"/usage\" --output-format json`."""
    ts_now = now if now is not None else time.time()
    cmd = payload.get("command") if isinstance(payload.get("command"), dict) else {}
    data = cmd.get("data") if isinstance(cmd.get("data"), dict) else (
        payload.get("data") if isinstance(payload.get("data"), dict) else payload
    )
    groups = data.get("groups") if isinstance(data, dict) else None
    if not isinstance(groups, list):
        return []

    buckets: list[dict[str, Any]] = []
    for grp in groups:
        if not isinstance(grp, dict):
            continue
        group_name = str(grp.get("name") or "Antigravity").strip()
        short_group = _shorten_agy_group(group_name)
        raw_buckets = grp.get("buckets")
        if not isinstance(raw_buckets, list):
            continue
        for b in raw_buckets:
            if not isinstance(b, dict):
                continue
            rem_raw = b.get("remaining_fraction")
            if rem_raw is None:
                continue
            try:
                rem = max(0.0, min(1.0, float(rem_raw)))
            except (TypeError, ValueError):
                continue

            win_raw = str(b.get("window") or "")
            win_label = _format_window_short(win_raw)
            reset_ts = _parse_iso_utc(b.get("reset_time"))
            if reset_ts is not None and reset_ts > ts_now:
                resets_in_sec = int(reset_ts - ts_now)
                expired = False
            elif reset_ts is not None and reset_ts <= ts_now:
                resets_in_sec = 0
                expired = True
            else:
                resets_in_sec = 0
                expired = False

            remaining_pct = 100.0 if expired else round(rem * 100.0, 1)
            used_pct = 0.0 if expired else round((1.0 - rem) * 100.0, 1)
            inactive = reset_ts is None and used_pct <= 0.0
            bucket_id = str(b.get("id") or f"{short_group.lower().replace(' ', '_')}_{win_label.lower()}")
            buckets.append({
                "id": f"agy:{bucket_id}",
                "provider": "antigravity",
                "source": "agy",
                "group": short_group,
                "group_full": group_name,
                "label": f"{short_group} ({win_label})",
                "window": win_label.lower(),
                "window_label": win_label,
                "used_pct": used_pct,
                "remaining_pct": remaining_pct,
                "reset_at": reset_ts,
                "resets_in_sec": resets_in_sec,
                "inactive": inactive,
                "expired": expired,
                "pace": _compute_pace(used_pct, resets_in_sec, win_label, inactive, expired),
                "description": str(b.get("description") or "").strip(),
            })
    return buckets


def _clean_cli_error(stderr: str, stdout: str, returncode: int) -> str:
    combined = (stderr or stdout or "").strip()
    low = combined.lower()
    if "api key" in low or "gemini_api_key" in low:
        return "API-key mode does not report subscription quotas."
    if "sign in" in low or "login" in low or "unauthenticated" in low or "auth" in low:
        return "Sign in to agy CLI to read Antigravity limits."
    first_line = combined.splitlines()[0].strip() if combined else ""
    if first_line:
        return first_line[:140]
    return f"agy exited with status {returncode}."


def fetch_antigravity_limits(
    agy_path: str = "",
    timeout_sec: float = 12.0,
    now: float | None = None,
    home: Path | None = None,
) -> dict[str, Any]:
    """Queries the official Antigravity CLI for real Gemini and Claude/GPT quota buckets."""
    ts_now = now if now is not None else time.time()
    binary = find_agy_binary(agy_path, home=home)
    if not binary:
        msg = (
            f"Configured agy binary not found: {agy_path}"
            if agy_path
            else "Install agy CLI and sign in to read live Gemini and Claude limits."
        )
        return {
            "status": "unavailable",
            "source": "agy",
            "binary": None,
            "fetched_at": ts_now,
            "error": msg,
            "buckets": [],
        }

    commands = (
        [binary, "usage", "--json"],
        [binary, "-p", "/usage", "--output-format", "json"],
    )
    last_error = "Unable to read limits from agy."

    for cmd in commands:
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=timeout_sec,
                check=False,
            )
        except subprocess.TimeoutExpired:
            last_error = "agy usage command timed out."
            break
        except OSError as exc:
            last_error = f"Failed to run agy: {exc}"
            break

        if proc.returncode != 0:
            last_error = _clean_cli_error(proc.stderr, proc.stdout, proc.returncode)
            continue

        raw_text = (proc.stdout or "").strip()
        if not raw_text:
            last_error = "agy returned empty output."
            continue

        try:
            payload = json.loads(raw_text)
        except json.JSONDecodeError:
            last_error = "agy did not return valid JSON."
            continue

        if not isinstance(payload, dict):
            last_error = "Unexpected response format from agy."
            continue

        buckets = parse_agy_usage_json(payload, now=ts_now)
        if buckets:
            return {
                "status": "ok",
                "source": "agy",
                "binary": binary,
                "fetched_at": ts_now,
                "error": None,
                "buckets": buckets,
            }

        status_str = str(payload.get("status") or "").upper()
        if status_str and status_str != "SUCCESS":
            last_error = f"agy reported status: {status_str}."
        else:
            last_error = "No quota buckets returned by agy (check sign-in or plan)."

    return {
        "status": "error",
        "source": "agy",
        "binary": binary,
        "fetched_at": ts_now,
        "error": last_error,
        "buckets": [],
    }


def _read_tail_lines(path: Path, max_bytes: int = 512 * 1024) -> list[str]:
    try:
        size = path.stat().st_size
        with path.open("rb") as fh:
            if size > max_bytes:
                fh.seek(size - max_bytes)
            chunk = fh.read()
    except OSError:
        return []
    text = chunk.decode("utf-8", errors="ignore")
    lines = text.splitlines()
    if size > max_bytes and lines:
        lines = lines[1:]  # Drop potentially truncated leading line
    return lines


def _extract_codex_rate_limits_from_file(path: Path) -> tuple[float, dict[str, Any]] | None:
    """Returns (snapshot_ts, rate_limits_dict) for the newest snapshot inside one rollout JSONL."""
    lines = _read_tail_lines(path)
    if not lines:
        return None
    fallback_ts = 0.0
    try:
        fallback_ts = float(path.stat().st_mtime)
    except OSError:
        pass

    for line in reversed(lines):
        if "rate_limits" not in line or not line.startswith("{"):
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(obj, dict):
            continue
        payload = obj.get("payload") if isinstance(obj.get("payload"), dict) else obj
        rl = payload.get("rate_limits") if isinstance(payload.get("rate_limits"), dict) else None
        if rl is None and isinstance(obj.get("rate_limits"), dict):
            rl = obj["rate_limits"]
        if not isinstance(rl, dict):
            continue
        if not (isinstance(rl.get("primary"), dict) or isinstance(rl.get("secondary"), dict)):
            continue
        raw_ts = obj.get("timestamp") or payload.get("timestamp")
        snap_ts = fallback_ts
        if isinstance(raw_ts, (int, float)):
            snap_ts = float(raw_ts)
        elif isinstance(raw_ts, str):
            parsed = _parse_iso_utc(raw_ts)
            if parsed is not None:
                snap_ts = parsed
        return snap_ts, rl
    return None


def fetch_codex_limits(home: Path | None = None, now: float | None = None) -> dict[str, Any]:
    """Reads the latest Codex rate_limits snapshot from local rollout JSONL logs."""
    ts_now = now if now is not None else time.time()
    h = home or Path.home()
    roots: list[Path] = []
    env_home = os.environ.get("CODEX_HOME")
    if env_home:
        roots.append(Path(env_home).expanduser() / "sessions")
    roots.append(h / ".codex" / "sessions")

    candidates: list[Path] = []
    for root in roots:
        if root.exists():
            candidates.extend(root.rglob("*.jsonl"))

    if not candidates:
        return {
            "status": "unavailable",
            "source": "codex-rollout",
            "plan_type": None,
            "fetched_at": ts_now,
            "error": "No local Codex sessions found (~/.codex/sessions).",
            "buckets": [],
        }

    candidates.sort(key=lambda p: p.stat().st_mtime if p.exists() else 0.0, reverse=True)
    best: tuple[float, dict[str, Any]] | None = None
    for path in candidates[:25]:
        found = _extract_codex_rate_limits_from_file(path)
        if found is None:
            continue
        if best is None or found[0] > best[0]:
            best = found
        # Since files are sorted newest-first, stop once we have a snapshot from the most recent file.
        if best is not None and path.stat().st_mtime <= best[0]:
            break

    if best is None:
        return {
            "status": "unavailable",
            "source": "codex-rollout",
            "plan_type": None,
            "fetched_at": ts_now,
            "error": "No Codex rate_limits snapshot recorded yet.",
            "buckets": [],
        }

    snap_ts, rl = best
    plan_type = str(rl.get("plan_type") or "").strip() or None
    buckets: list[dict[str, Any]] = []

    for slot in ("primary", "secondary"):
        win_obj = rl.get(slot)
        if not isinstance(win_obj, dict):
            continue
        used_raw = win_obj.get("used_percent")
        if used_raw is None:
            continue
        try:
            used_pct = max(0.0, min(999.0, float(used_raw)))
        except (TypeError, ValueError):
            continue

        win_min = None
        if win_obj.get("window_minutes") is not None:
            try:
                win_min = int(win_obj["window_minutes"])
            except (TypeError, ValueError):
                win_min = None

        reset_ts = None
        if win_obj.get("resets_at") is not None:
            try:
                rval = float(win_obj["resets_at"])
                if rval > _EPOCH_SENTINEL_TS:
                    reset_ts = rval
            except (TypeError, ValueError):
                reset_ts = _parse_iso_utc(win_obj.get("resets_at"))

        expired = bool(reset_ts is not None and reset_ts <= ts_now)
        resets_in_sec = 0 if (reset_ts is None or expired) else int(reset_ts - ts_now)
        final_used = 0.0 if expired else round(used_pct, 1)
        final_rem = 100.0 if expired else round(max(0.0, 100.0 - final_used), 1)
        win_label = _format_window_short(None, win_min)
        buckets.append({
            "id": f"codex:{slot}",
            "provider": "codex",
            "source": "codex-rollout",
            "group": "Codex",
            "group_full": f"OpenAI Codex ({plan_type})" if plan_type else "OpenAI Codex",
            "label": f"Codex ({win_label})",
            "window": win_label.lower(),
            "window_label": win_label,
            "used_pct": final_used,
            "remaining_pct": final_rem,
            "reset_at": reset_ts,
            "resets_in_sec": resets_in_sec,
            "inactive": False,
            "expired": expired,
            "pace": _compute_pace(final_used, resets_in_sec, win_label, False, expired, window_minutes=win_min),
            "plan_type": plan_type,
            "snapshot_at": snap_ts,
            "description": f"From local Codex rollout snapshot ({plan_type})" if plan_type else "From local Codex rollout snapshot",
        })

    return {
        "status": "ok" if buckets else "unavailable",
        "source": "codex-rollout",
        "plan_type": plan_type,
        "snapshot_at": snap_ts,
        "fetched_at": ts_now,
        "error": None if buckets else "No Codex rate_limits windows found.",
        "buckets": buckets,
    }


class LimitsService:
    """Thread-safe cached aggregator for real Antigravity and Codex limits."""

    def __init__(self, home: Path | None = None) -> None:
        self.home = home
        self._lock = threading.RLock()
        self._agy_cache: dict[str, Any] | None = None
        self._agy_fetched_at: float = 0.0
        self._agy_refreshing: bool = False
        self._codex_cache: dict[str, Any] | None = None
        self._codex_fetched_at: float = 0.0

    def _refresh_agy_bg(self, agy_path: str) -> None:
        """Runs `agy usage --json` without holding self._lock so API reads stay instant."""
        with self._lock:
            if self._agy_refreshing:
                return
            self._agy_refreshing = True

        def _worker() -> None:
            try:
                fresh = fetch_antigravity_limits(agy_path=agy_path, now=time.time(), home=self.home)
                with self._lock:
                    if fresh["status"] != "ok" and self._agy_cache and self._agy_cache.get("status") == "ok":
                        self._agy_cache = {
                            **self._agy_cache,
                            "stale": True,
                            "last_error": fresh.get("error"),
                        }
                    else:
                        self._agy_cache = fresh
                    self._agy_fetched_at = time.time()
            finally:
                with self._lock:
                    self._agy_refreshing = False

        threading.Thread(target=_worker, name="tokengoblin-agy-limits", daemon=True).start()

    def _kick_agy_refresh(self, agy_path: str) -> None:
        self._refresh_agy_bg(agy_path)

    def _refresh_agy_unlocked(self, agy_path: str, ts_now: float) -> dict[str, Any]:
        """Runs `agy` subprocess outside self._lock and updates cache atomically."""
        with self._lock:
            if self._agy_refreshing:
                return dict(self._agy_cache) if self._agy_cache else {
                    "status": "loading",
                    "source": "agy",
                    "fetched_at": ts_now,
                    "error": None,
                    "buckets": [],
                }
            self._agy_refreshing = True
        try:
            fresh = fetch_antigravity_limits(agy_path=agy_path, now=ts_now, home=self.home)
            with self._lock:
                if fresh["status"] != "ok" and self._agy_cache and self._agy_cache.get("status") == "ok":
                    res = {
                        **self._agy_cache,
                        "stale": True,
                        "last_error": fresh.get("error"),
                    }
                else:
                    res = fresh
                    self._agy_cache = fresh
                self._agy_fetched_at = time.time()
                return dict(res)
        finally:
            with self._lock:
                self._agy_refreshing = False

    def trigger_refresh_async(self, cfg: dict[str, Any]) -> bool:
        """Starts a non-blocking refresh of installed live limit sources; returns True if kicked."""
        lcfg = cfg.get("limits", {}) if isinstance(cfg.get("limits"), dict) else {}
        agy_enabled = bool(lcfg.get("agy_enabled", True))
        agy_path = str(lcfg.get("agy_path") or "").strip()
        codex_enabled = bool(lcfg.get("codex_enabled", True))
        kicked = False
        if agy_enabled and is_antigravity_installed(agy_path, home=self.home):
            self._refresh_agy_bg(agy_path)
            kicked = True
        if codex_enabled and is_codex_installed(home=self.home):
            codex_res = fetch_codex_limits(home=self.home, now=time.time())
            codex_res["installed"] = True
            with self._lock:
                self._codex_cache = codex_res
                self._codex_fetched_at = time.time()
            kicked = True
        return kicked

    def get_snapshot(
        self,
        cfg: dict[str, Any],
        force: bool = False,
        now: float | None = None,
        non_blocking: bool = False,
    ) -> dict[str, Any]:
        ts_now = now if now is not None else time.time()
        lcfg = cfg.get("limits", {}) if isinstance(cfg.get("limits"), dict) else {}
        agy_enabled = bool(lcfg.get("agy_enabled", True))
        agy_path = str(lcfg.get("agy_path") or "").strip()
        agy_ttl = max(15.0, float(lcfg.get("agy_refresh_sec", 60)))
        codex_enabled = bool(lcfg.get("codex_enabled", True))
        codex_ttl = 10.0

        agy_installed = is_antigravity_installed(agy_path, home=self.home)
        codex_installed = is_codex_installed(home=self.home)
        providers: dict[str, dict[str, Any]] = {}
        all_buckets: list[dict[str, Any]] = []

        need_sync_agy = False
        need_codex = False
        with self._lock:
            if agy_installed:
                if not agy_enabled:
                    agy_res: dict[str, Any] = {
                        "status": "disabled",
                        "installed": True,
                        "source": "agy",
                        "fetched_at": ts_now,
                        "error": None,
                        "buckets": [],
                    }
                elif not force and non_blocking:
                    is_stale = self._agy_cache is None or (ts_now - self._agy_fetched_at) >= agy_ttl
                    if is_stale:
                        self._kick_agy_refresh(agy_path)
                    agy_res = dict(self._agy_cache) if self._agy_cache else {
                        "status": "loading",
                        "source": "agy",
                        "fetched_at": ts_now,
                        "error": None,
                        "buckets": [],
                    }
                    agy_res["installed"] = True
                    agy_res["refreshing"] = bool(self._agy_refreshing)
                elif force or self._agy_cache is None or (ts_now - self._agy_fetched_at) >= agy_ttl:
                    need_sync_agy = True
                    agy_res = dict(self._agy_cache) if self._agy_cache else {
                        "status": "loading",
                        "source": "agy",
                        "fetched_at": ts_now,
                        "error": None,
                        "buckets": [],
                    }
                    agy_res["installed"] = True
                else:
                    agy_res = dict(self._agy_cache)
                    agy_res["installed"] = True
                    agy_res["refreshing"] = bool(self._agy_refreshing)
            else:
                agy_res = {}

            if codex_installed:
                if not codex_enabled:
                    codex_res: dict[str, Any] = {
                        "status": "disabled",
                        "installed": True,
                        "source": "codex-rollout",
                        "fetched_at": ts_now,
                        "error": None,
                        "buckets": [],
                    }
                elif force or self._codex_cache is None or (ts_now - self._codex_fetched_at) >= codex_ttl:
                    need_codex = True
                    codex_res = dict(self._codex_cache) if self._codex_cache else {
                        "status": "loading",
                        "source": "codex-rollout",
                        "fetched_at": ts_now,
                        "error": None,
                        "buckets": [],
                    }
                    codex_res["installed"] = True
                else:
                    codex_res = dict(self._codex_cache)
                    codex_res["installed"] = True
            else:
                codex_res = {}

        # Run slow external CLI / disk reads strictly OUTSIDE self._lock
        if need_sync_agy:
            agy_res = self._refresh_agy_unlocked(agy_path, ts_now)
            agy_res["installed"] = True
        if need_codex:
            fresh_codex = dict(fetch_codex_limits(home=self.home, now=ts_now))
            fresh_codex["installed"] = True
            with self._lock:
                self._codex_cache = fresh_codex
                self._codex_fetched_at = ts_now
            codex_res = fresh_codex

        if agy_installed:
            providers["antigravity"] = agy_res
            if agy_res.get("buckets"):
                all_buckets.extend(agy_res["buckets"])
        if codex_installed:
            providers["codex"] = codex_res
            if codex_res.get("buckets"):
                all_buckets.extend(codex_res["buckets"])

        return {
            "updated_at": ts_now,
            "installed_providers": list(providers.keys()),
            "providers": providers,
            "buckets": all_buckets,
        }
