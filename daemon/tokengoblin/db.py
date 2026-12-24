"""Metadata-only SQLite storage and analytics queries for TokenGoblin.

Privacy guarantee: This database NEVER stores prompt text, assistant messages,
file contents, or API keys — only numeric token counts, model/agent names,
project paths, session IDs, and timestamps.
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

from .config import compute_effective_budget, get_db_path
from .pricing import compute_cost_and_savings, format_currency

SCHEMA_SQL = """
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
PRAGMA busy_timeout=5000;

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dedup_key TEXT UNIQUE NOT NULL,
    ts REAL NOT NULL,
    agent TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'watcher',
    billing_type TEXT NOT NULL DEFAULT 'unknown',
    model TEXT NOT NULL DEFAULT 'unknown',
    project TEXT NOT NULL DEFAULT '',
    session_id TEXT NOT NULL DEFAULT '',
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    cache_write_tokens INTEGER NOT NULL DEFAULT 0,
    reasoning_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0.0,
    cache_saved_usd REAL NOT NULL DEFAULT 0.0,
    latency_ms INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
CREATE INDEX IF NOT EXISTS idx_events_agent_ts ON events(agent, ts);
CREATE INDEX IF NOT EXISTS idx_events_model_ts ON events(model, ts);
CREATE INDEX IF NOT EXISTS idx_events_project_ts ON events(project, ts);
CREATE INDEX IF NOT EXISTS idx_events_session_ts ON events(session_id, ts);

CREATE TABLE IF NOT EXISTS file_offsets (
    path TEXT PRIMARY KEY,
    inode INTEGER NOT NULL DEFAULT 0,
    mtime REAL NOT NULL DEFAULT 0.0,
    offset INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL NOT NULL,
    level TEXT NOT NULL,
    kind TEXT NOT NULL,
    dedup_bucket TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    acknowledged INTEGER NOT NULL DEFAULT 0
);
"""


def _start_of_today(now: float) -> float:
    local_dt = dt.datetime.fromtimestamp(now)
    midnight = local_dt.replace(hour=0, minute=0, second=0, microsecond=0)
    return midnight.timestamp()


def _start_of_month(now: float) -> float:
    local_dt = dt.datetime.fromtimestamp(now)
    first = local_dt.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    return first.timestamp()


def range_to_since(range_key: str, now: float | None = None) -> float:
    now = now if now is not None else time.time()
    key = (range_key or "today").lower()
    if key == "today":
        return _start_of_today(now)
    if key == "5h":
        return now - 5 * 3600
    if key == "24h":
        return now - 24 * 3600
    if key == "7d":
        return now - 7 * 86400
    if key == "30d":
        return now - 30 * 86400
    if key == "month":
        return _start_of_month(now)
    if key == "all":
        return 0.0
    return _start_of_today(now)


class TokenDB:
    """Thread-safe SQLite store for TokenGoblin."""

    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = db_path or get_db_path()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.executescript(SCHEMA_SQL)
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    # --- File Offset Tracking ---
    def get_file_offset(self, path: str) -> tuple[int, float, int]:
        with self._lock:
            row = self._conn.execute(
                "SELECT inode, mtime, offset FROM file_offsets WHERE path = ?",
                (path,),
            ).fetchone()
            if not row:
                return 0, 0.0, 0
            return int(row["inode"]), float(row["mtime"]), int(row["offset"])

    def set_file_offset(self, path: str, inode: int, mtime: float, offset: int) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO file_offsets (path, inode, mtime, offset)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(path) DO UPDATE SET
                    inode = excluded.inode,
                    mtime = excluded.mtime,
                    offset = excluded.offset
                """,
                (path, inode, mtime, offset),
            )
            self._conn.commit()

    # --- Event Ingestion ---
    def insert_events(self, events: list[dict[str, Any]], pricing_overrides: dict[str, Any] | None = None) -> int:
        if not events:
            return 0
        inserted = 0
        with self._lock:
            cur = self._conn.cursor()
            for ev in events:
                inp = max(0, int(ev.get("input_tokens", 0) or 0))
                out = max(0, int(ev.get("output_tokens", 0) or 0))
                cr = max(0, int(ev.get("cache_read_tokens", 0) or 0))
                cw = max(0, int(ev.get("cache_write_tokens", 0) or 0))
                reas = max(0, int(ev.get("reasoning_tokens", 0) or 0))
                if (inp + out + cr + cw + reas) <= 0:
                    continue

                model = str(ev.get("model") or "unknown").strip()[:120]
                cost_usd = ev.get("cost_usd")
                cache_saved = ev.get("cache_saved_usd")
                calc_cost, calc_saved = compute_cost_and_savings(
                    model, inp, out, cr, cw, reas, overrides=pricing_overrides
                )
                if cost_usd is None:
                    cost_usd = calc_cost
                if cache_saved is None:
                    cache_saved = calc_saved

                dedup_key = str(ev["dedup_key"])[:256]
                ts = float(ev.get("ts") or time.time())
                agent = str(ev.get("agent") or "unknown").strip()[:80]
                source = str(ev.get("source") or "watcher").strip()[:40]
                billing_type = str(ev.get("billing_type") or "unknown").strip()[:24]
                project = str(ev.get("project") or "").strip()[:240]
                session_id = str(ev.get("session_id") or "").strip()[:120]
                latency_ms = max(0, int(ev.get("latency_ms", 0) or 0))

                cur.execute(
                    """
                    INSERT OR IGNORE INTO events (
                        dedup_key, ts, agent, source, billing_type, model, project, session_id,
                        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
                        reasoning_tokens, cost_usd, cache_saved_usd, latency_ms
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        dedup_key, ts, agent, source, billing_type, model, project, session_id,
                        inp, out, cr, cw, reas, float(cost_usd), float(cache_saved), latency_ms,
                    ),
                )
                if cur.rowcount > 0:
                    inserted += 1
            self._conn.commit()
        return inserted

    # --- Alerts ---
    def record_alert(self, level: str, kind: str, dedup_bucket: str, title: str, body: str, now: float | None = None) -> bool:
        ts = now if now is not None else time.time()
        with self._lock:
            cur = self._conn.execute(
                """
                INSERT OR IGNORE INTO alerts (ts, level, kind, dedup_bucket, title, body, acknowledged)
                VALUES (?, ?, ?, ?, ?, ?, 0)
                """,
                (ts, level, kind, dedup_bucket, title, body),
            )
            self._conn.commit()
            return cur.rowcount > 0

    def get_unacked_alerts(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT id, ts, level, kind, title, body FROM alerts WHERE acknowledged = 0 ORDER BY ts DESC LIMIT 10"
            ).fetchall()
            return [dict(r) for r in rows]

    def ack_alerts(self, alert_ids: list[int] | None = None) -> int:
        with self._lock:
            if alert_ids:
                placeholders = ",".join("?" for _ in alert_ids)
                cur = self._conn.execute(
                    f"UPDATE alerts SET acknowledged = 1 WHERE id IN ({placeholders})",
                    alert_ids,
                )
            else:
                cur = self._conn.execute("UPDATE alerts SET acknowledged = 1 WHERE acknowledged = 0")
            self._conn.commit()
            return cur.rowcount

    # --- Aggregations ---
    def _totals_since(self, since: float) -> dict[str, Any]:
        with self._lock:
            row = self._conn.execute(
                """
                SELECT
                    COUNT(*) AS event_count,
                    COALESCE(SUM(input_tokens), 0) AS input_tokens,
                    COALESCE(SUM(output_tokens), 0) AS output_tokens,
                    COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
                    COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
                    COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
                    COALESCE(SUM(cost_usd), 0.0) AS cost_usd,
                    COALESCE(SUM(cache_saved_usd), 0.0) AS cache_saved_usd,
                    COALESCE(SUM(CASE WHEN billing_type = 'api' THEN cost_usd ELSE 0.0 END), 0.0) AS direct_api_usd,
                    COALESCE(SUM(CASE WHEN billing_type != 'api' THEN cost_usd ELSE 0.0 END), 0.0) AS plan_equiv_usd
                FROM events
                WHERE ts >= ?
                """,
                (since,),
            ).fetchone()
        d = dict(row)
        d["total_tokens"] = (
            d["input_tokens"]
            + d["output_tokens"]
            + d["cache_read_tokens"]
            + d["cache_write_tokens"]
            + d["reasoning_tokens"]
        )
        prompt_total = d["input_tokens"] + d["cache_read_tokens"]
        d["cache_hit_pct"] = round((d["cache_read_tokens"] / prompt_total) * 100.0, 1) if prompt_total > 0 else 0.0
        d["cost_usd"] = round(float(d["cost_usd"]), 4)
        d["cache_saved_usd"] = round(float(d["cache_saved_usd"]), 4)
        d["direct_api_usd"] = round(float(d["direct_api_usd"]), 4)
        d["plan_equiv_usd"] = round(float(d["plan_equiv_usd"]), 4)
        return d

    def _group_by(self, column: str, since: float, active_cutoff: float, limit: int = 25) -> list[dict[str, Any]]:
        if column not in ("agent", "model", "project"):
            raise ValueError(f"Unsupported group column: {column}")
        with self._lock:
            rows = self._conn.execute(
                f"""
                SELECT
                    {column} AS name,
                    COUNT(*) AS requests,
                    MAX(ts) AS last_ts,
                    COALESCE(SUM(input_tokens), 0) AS input_tokens,
                    COALESCE(SUM(output_tokens), 0) AS output_tokens,
                    COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
                    COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
                    COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
                    COALESCE(SUM(cost_usd), 0.0) AS cost_usd,
                    COALESCE(SUM(cache_saved_usd), 0.0) AS cache_saved_usd
                FROM events
                WHERE ts >= ?
                GROUP BY {column}
                ORDER BY (SUM(input_tokens) + SUM(output_tokens) + SUM(cache_read_tokens) + SUM(cache_write_tokens) + SUM(reasoning_tokens)) DESC
                LIMIT ?
                """,
                (since, limit),
            ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            if column == "project" and not d["name"]:
                d["name"] = "(no project)"
            tot = (
                d["input_tokens"]
                + d["output_tokens"]
                + d["cache_read_tokens"]
                + d["cache_write_tokens"]
                + d["reasoning_tokens"]
            )
            prompt_tot = d["input_tokens"] + d["cache_read_tokens"]
            d["total_tokens"] = tot
            d["cache_hit_pct"] = round((d["cache_read_tokens"] / prompt_tot) * 100.0, 1) if prompt_tot > 0 else 0.0
            d["cost_usd"] = round(float(d["cost_usd"]), 4)
            d["cache_saved_usd"] = round(float(d["cache_saved_usd"]), 4)
            d["active"] = bool(d["last_ts"] and d["last_ts"] >= active_cutoff)
            out.append(d)
        return out

    def get_active_sessions(self, now: float | None = None, window_sec: int = 900) -> list[dict[str, Any]]:
        now = now if now is not None else time.time()
        cutoff = now - window_sec
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT
                    agent,
                    model,
                    project,
                    session_id,
                    MAX(ts) AS last_ts,
                    MIN(ts) AS first_ts,
                    SUM(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens + reasoning_tokens) AS total_tokens,
                    SUM(cost_usd) AS cost_usd,
                    COUNT(*) AS turns
                FROM events
                WHERE ts >= ?
                GROUP BY agent, session_id
                ORDER BY last_ts DESC
                LIMIT 10
                """,
                (cutoff,),
            ).fetchall()
        sessions = []
        for r in rows:
            d = dict(r)
            dur_min = max(1.0, (now - max(d["first_ts"], cutoff)) / 60.0)
            d["tokens_per_min"] = round(d["total_tokens"] / dur_min, 1)
            d["cost_usd"] = round(float(d["cost_usd"]), 4)
            d["project"] = d["project"] or "(workspace)"
            sessions.append(d)
        return sessions

    def get_burn_rate(self, now: float | None = None, window_min: int = 5) -> dict[str, Any]:
        now = now if now is not None else time.time()
        since = now - window_min * 60
        with self._lock:
            row = self._conn.execute(
                """
                SELECT
                    COALESCE(SUM(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens + reasoning_tokens), 0) AS tokens,
                    COALESCE(SUM(cost_usd), 0.0) AS cost_usd
                FROM events
                WHERE ts >= ?
                """,
                (since,),
            ).fetchone()
        toks = int(row["tokens"])
        cost = float(row["cost_usd"])
        tok_per_min = round(toks / float(window_min), 1)
        usd_per_hr = round((cost / float(window_min)) * 60.0, 3)
        return {"tokens_per_min": tok_per_min, "usd_per_hour": usd_per_hr, "window_min": window_min}

    def get_quota_status(self, cfg: dict[str, Any], now: float | None = None) -> list[dict[str, Any]]:
        now = now if now is not None else time.time()
        results = []
        for q in cfg.get("quotas", []):
            if not q.get("enabled", True):
                continue
            win_sec = max(60, int(float(q.get("window_hours", 5)) * 3600))
            since = now - win_sec
            agents = [str(a) for a in q.get("agents", []) if a]
            with self._lock:
                if agents:
                    placeholders = ",".join("?" for _ in agents)
                    row = self._conn.execute(
                        f"""
                        SELECT
                            COALESCE(SUM(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens + reasoning_tokens), 0) AS tokens,
                            MIN(ts) AS oldest_ts
                        FROM events
                        WHERE ts >= ? AND agent IN ({placeholders})
                        """,
                        [since, *agents],
                    ).fetchone()
                else:
                    row = self._conn.execute(
                        """
                        SELECT
                            COALESCE(SUM(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens + reasoning_tokens), 0) AS tokens,
                            MIN(ts) AS oldest_ts
                        FROM events
                        WHERE ts >= ?
                        """,
                        (since,),
                    ).fetchone()
            used = int(row["tokens"])
            limit = max(1, int(q.get("token_limit", 250000)))
            pct = round(min(999.0, (used / limit) * 100.0), 1)
            oldest_ts = row["oldest_ts"]
            resets_in_sec = int(max(0, (oldest_ts + win_sec) - now)) if oldest_ts else win_sec
            results.append({
                "id": q.get("id", "quota"),
                "label": q.get("label", "Rolling Window"),
                "agents": agents,
                "window_hours": q.get("window_hours", 5),
                "used_tokens": used,
                "token_limit": limit,
                "pct": pct,
                "resets_in_sec": resets_in_sec,
            })
        return results

    def get_summary(
        self,
        range_key: str,
        cfg: dict[str, Any],
        now: float | None = None,
        live_limits: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        now = now if now is not None else time.time()
        since = range_to_since(range_key, now)
        totals = self._totals_since(since)
        today_totals = self._totals_since(_start_of_today(now))
        month_totals = self._totals_since(_start_of_month(now))
        burn = self.get_burn_rate(now)
        active_cutoff = now - 600
        sessions = self.get_active_sessions(now)
        quotas = self.get_quota_status(cfg, now)
        limits = live_limits or {"updated_at": now, "providers": {}, "buckets": []}

        budgets_cfg = cfg.get("budgets", {})
        eff = compute_effective_budget(cfg)
        daily_cap = eff["daily_usd"]
        monthly_cap = eff["monthly_usd"]
        daily_pct = round((today_totals["cost_usd"] / daily_cap) * 100.0, 1) if eff["budget_active"] else 0.0
        monthly_pct = round((month_totals["cost_usd"] / monthly_cap) * 100.0, 1) if eff["budget_active"] else 0.0

        active_buckets = limits.get("buckets", []) if eff["limits_active"] else []
        max_quota_pct = max((q["pct"] for q in quotas), default=0.0) if eff["limits_active"] else 0.0
        top_bucket = max(active_buckets, key=lambda b: float(b.get("used_pct", 0.0)), default=None)
        max_limit_pct = float(top_bucket.get("used_pct", 0.0)) if top_bucket else 0.0

        candidates: list[tuple[float, str]] = []
        if eff["budget_active"]:
            candidates.append((daily_pct, "budget"))
        if eff["limits_active"]:
            if top_bucket is not None:
                candidates.append((max_limit_pct, "limit"))
            if quotas:
                candidates.append((max_quota_pct, "quota"))

        pressure, pressure_source = max(candidates, key=lambda x: x[0], default=(0.0, "none"))
        warn_pct = float(budgets_cfg.get("warn_pct", 80))
        crit_pct = float(budgets_cfg.get("critical_pct", 100))
        status_level = "critical" if pressure >= crit_pct else ("warning" if pressure >= warn_pct else "normal")

        return {
            "range": range_key,
            "generated_at": now,
            "billing_mode": eff["billing_mode"],
            "subscription": {
                "plans": eff["subscription_plans"],
                "labels": eff["subscription_labels"],
                "monthly_usd": eff["subscription_monthly_usd"],
                "custom_monthly_usd": eff["custom_monthly_usd"],
            },
            "currency": format_currency(totals["cost_usd"], cfg),
            "status_level": status_level,
            "pressure_pct": round(pressure, 1),
            "pressure_source": pressure_source,
            "highest_limit": {
                "label": top_bucket.get("label"),
                "used_pct": round(max_limit_pct, 1),
                "remaining_pct": round(float(top_bucket.get("remaining_pct", max(0.0, 100.0 - max_limit_pct))), 1),
                "resets_in_sec": int(top_bucket.get("resets_in_sec", 0) or 0),
            } if top_bucket else None,
            "totals": totals,
            "today": today_totals,
            "month": month_totals,
            "burn_rate": burn,
            "budgets": {
                "enabled": eff["budget_active"],
                "configured_enabled": bool(budgets_cfg.get("enabled", True)),
                "auto_from_subscription": eff["auto_from_subscription"],
                "source": eff["source"],
                "daily_usd": daily_cap,
                "daily_spent_usd": today_totals["cost_usd"],
                "daily_pct": daily_pct,
                "monthly_usd": monthly_cap,
                "monthly_spent_usd": month_totals["cost_usd"],
                "monthly_pct": monthly_pct,
                "warn_pct": warn_pct,
                "critical_pct": crit_pct,
            },
            "limits_enabled": eff["limits_active"],
            "limits": limits,
            "quotas": quotas,
            "by_agent": self._group_by("agent", since, active_cutoff),
            "by_model": self._group_by("model", since, active_cutoff),
            "by_project": self._group_by("project", since, active_cutoff),
            "active_sessions": sessions,
            "alerts": self.get_unacked_alerts(),
        }

    def get_timeline(
        self,
        range_key: str = "today",
        now: float | None = None,
        date_str: str | None = None,
    ) -> list[dict[str, Any]]:
        now = now if now is not None else time.time()
        local_now = dt.datetime.fromtimestamp(now)

        if date_str:
            try:
                target_day = dt.date.fromisoformat(date_str.strip())
            except ValueError:
                target_day = None
            if target_day is not None:
                start_dt = dt.datetime.combine(target_day, dt.time.min)
                end_dt = start_dt + dt.timedelta(days=1)
                start_ts = start_dt.timestamp()
                end_ts = end_dt.timestamp()
                with self._lock:
                    rows = self._conn.execute(
                        """
                        SELECT ts, input_tokens, output_tokens, cache_read_tokens,
                               cache_write_tokens, reasoning_tokens, cost_usd
                        FROM events
                        WHERE ts >= ? AND ts < ?
                        ORDER BY ts ASC
                        """,
                        (start_ts, end_ts),
                    ).fetchall()
                buckets: dict[str, dict[str, Any]] = {}
                max_hour = (local_now.hour + 1) if target_day == local_now.date() else 24
                max_hour = max(6, min(24, max_hour))
                for h in range(max_hour):
                    bdt = start_dt + dt.timedelta(hours=h)
                    bkey = bdt.strftime("%Y-%m-%d %H")
                    buckets[bkey] = {
                        "label": bdt.strftime("%H:00"),
                        "input_tokens": 0,
                        "output_tokens": 0,
                        "cache_read_tokens": 0,
                        "cache_write_tokens": 0,
                        "reasoning_tokens": 0,
                        "cost_usd": 0.0,
                    }
                for r in rows:
                    bkey = dt.datetime.fromtimestamp(float(r["ts"])).strftime("%Y-%m-%d %H")
                    if bkey not in buckets:
                        buckets[bkey] = {
                            "label": dt.datetime.fromtimestamp(float(r["ts"])).strftime("%H:00"),
                            "input_tokens": 0,
                            "output_tokens": 0,
                            "cache_read_tokens": 0,
                            "cache_write_tokens": 0,
                            "reasoning_tokens": 0,
                            "cost_usd": 0.0,
                        }
                    b = buckets[bkey]
                    b["input_tokens"] += int(r["input_tokens"])
                    b["output_tokens"] += int(r["output_tokens"])
                    b["cache_read_tokens"] += int(r["cache_read_tokens"])
                    b["cache_write_tokens"] += int(r["cache_write_tokens"])
                    b["reasoning_tokens"] += int(r["reasoning_tokens"])
                    b["cost_usd"] = round(b["cost_usd"] + float(r["cost_usd"]), 4)
                return list(buckets.values())

        key = (range_key or "today").lower()
        since = range_to_since(key, now)

        with self._lock:
            rows = self._conn.execute(
                """
                SELECT ts, input_tokens, output_tokens, cache_read_tokens,
                       cache_write_tokens, reasoning_tokens, cost_usd
                FROM events
                WHERE ts >= ?
                ORDER BY ts ASC
                """,
                (since,),
            ).fetchall()

        buckets = {}

        if key in ("today", "24h", "5h"):
            hours = 5 if key == "5h" else (local_now.hour + 1 if key == "today" else 24)
            hours = max(hours, 6)
            base_dt = local_now.replace(minute=0, second=0, microsecond=0) - dt.timedelta(hours=hours - 1)
            for i in range(hours):
                bdt = base_dt + dt.timedelta(hours=i)
                bkey = bdt.strftime("%Y-%m-%d %H")
                buckets[bkey] = {
                    "label": bdt.strftime("%H:00"),
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "cache_read_tokens": 0,
                    "cache_write_tokens": 0,
                    "reasoning_tokens": 0,
                    "cost_usd": 0.0,
                }
            key_fn = lambda t: dt.datetime.fromtimestamp(t).strftime("%Y-%m-%d %H")
        elif key in ("7d", "30d"):
            days = 7 if key == "7d" else 30
            base_day = local_now.date() - dt.timedelta(days=days - 1)
            for i in range(days):
                d = base_day + dt.timedelta(days=i)
                bkey = d.isoformat()
                lbl = d.strftime("%a") if days == 7 else d.strftime("%d %b")
                buckets[bkey] = {
                    "label": lbl,
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "cache_read_tokens": 0,
                    "cache_write_tokens": 0,
                    "reasoning_tokens": 0,
                    "cost_usd": 0.0,
                }
            key_fn = lambda t: dt.datetime.fromtimestamp(t).date().isoformat()
        else:
            key_fn = lambda t: dt.datetime.fromtimestamp(t).strftime("%Y-%m")

        for r in rows:
            bkey = key_fn(float(r["ts"]))
            if bkey not in buckets:
                buckets[bkey] = {
                    "label": bkey,
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "cache_read_tokens": 0,
                    "cache_write_tokens": 0,
                    "reasoning_tokens": 0,
                    "cost_usd": 0.0,
                }
            b = buckets[bkey]
            b["input_tokens"] += int(r["input_tokens"])
            b["output_tokens"] += int(r["output_tokens"])
            b["cache_read_tokens"] += int(r["cache_read_tokens"])
            b["cache_write_tokens"] += int(r["cache_write_tokens"])
            b["reasoning_tokens"] += int(r["reasoning_tokens"])
            b["cost_usd"] = round(b["cost_usd"] + float(r["cost_usd"]), 4)

        return list(buckets.values())

    def get_heatmap(self, days: int = 84, now: float | None = None) -> list[dict[str, Any]]:
        now = now if now is not None else time.time()
        local_today = dt.datetime.fromtimestamp(now).date()
        start_day = local_today - dt.timedelta(days=days - 1)
        since = dt.datetime.combine(start_day, dt.time.min).timestamp()

        with self._lock:
            rows = self._conn.execute(
                """
                SELECT ts,
                       (input_tokens + output_tokens + cache_read_tokens + cache_write_tokens + reasoning_tokens) AS tokens,
                       cost_usd
                FROM events
                WHERE ts >= ?
                """,
                (since,),
            ).fetchall()

        per_day: dict[str, dict[str, Any]] = {}
        for i in range(days):
            d = (start_day + dt.timedelta(days=i)).isoformat()
            per_day[d] = {"date": d, "tokens": 0, "cost_usd": 0.0, "level": 0}

        for r in rows:
            d = dt.datetime.fromtimestamp(float(r["ts"])).date().isoformat()
            if d in per_day:
                per_day[d]["tokens"] += int(r["tokens"])
                per_day[d]["cost_usd"] = round(per_day[d]["cost_usd"] + float(r["cost_usd"]), 4)

        max_tok = max((v["tokens"] for v in per_day.values()), default=0)
        for v in per_day.values():
            if v["tokens"] <= 0 or max_tok <= 0:
                v["level"] = 0
            else:
                ratio = v["tokens"] / max_tok
                v["level"] = 1 if ratio < 0.25 else (2 if ratio < 0.55 else (3 if ratio < 0.80 else 4))
        return list(per_day.values())

    def export_events(self, range_key: str = "30d", fmt: str = "csv", now: float | None = None) -> str:
        since = range_to_since(range_key, now)
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT ts, agent, source, billing_type, model, project, session_id,
                       input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
                       reasoning_tokens, cost_usd, cache_saved_usd, latency_ms
                FROM events
                WHERE ts >= ?
                ORDER BY ts DESC
                """,
                (since,),
            ).fetchall()
        records = [dict(r) for r in rows]
        if fmt == "json":
            return json.dumps(records, indent=2)
        buf = io.StringIO()
        fields = [
            "iso_time", "agent", "source", "billing_type", "model", "project", "session_id",
            "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens",
            "reasoning_tokens", "cost_usd", "cache_saved_usd", "latency_ms",
        ]
        writer = csv.DictWriter(buf, fieldnames=fields)
        writer.writeheader()
        for rec in records:
            ts = rec.pop("ts")
            rec["iso_time"] = dt.datetime.fromtimestamp(ts, tz=dt.timezone.utc).isoformat()
            writer.writerow(rec)
        return buf.getvalue()
