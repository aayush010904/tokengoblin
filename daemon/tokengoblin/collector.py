"""Background polling collector & budget/quota/spike alert evaluator."""

from __future__ import annotations

import datetime as dt
import threading
import time
from pathlib import Path
from typing import Any

from .adapters import (
    AntigravityWatcher,
    CLIAgentsWatcher,
    ClaudeCodeWatcher,
    CodexCLIWatcher,
    CustomPluginWatcher,
    GeminiCLIWatcher,
    VSCodeAgentsWatcher,
)
from .config import load_config
from .db import TokenDB
from .pricing import format_currency


class Collector:
    """Periodically scans all enabled watchers and evaluates budget/spike alerts."""

    def __init__(self, db: TokenDB, home: Path | None = None) -> None:
        self.db = db
        self.home = home
        self.watchers = [
            AntigravityWatcher(),
            ClaudeCodeWatcher(),
            GeminiCLIWatcher(),
            CodexCLIWatcher(),
            VSCodeAgentsWatcher(),
            CLIAgentsWatcher(),
            CustomPluginWatcher(),
        ]
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self.last_scan_ts: float = 0.0
        self.last_inserted: int = 0

    def scan_once(self) -> int:
        cfg = load_config()
        watcher_flags = cfg.get("watchers", {})
        pricing_overrides = cfg.get("pricing_overrides")
        total_inserted = 0

        for watcher in self.watchers:
            if not watcher_flags.get(watcher.id, True):
                continue
            try:
                events = watcher.scan(self.db, home=self.home)
                if events:
                    total_inserted += self.db.insert_events(events, pricing_overrides=pricing_overrides)
            except Exception:
                # Never let a malformed third-party log crash the collector loop
                continue

        self.last_scan_ts = time.time()
        self.last_inserted = total_inserted
        self.evaluate_alerts(cfg)
        return total_inserted

    def evaluate_alerts(self, cfg: dict[str, Any], now: float | None = None) -> None:
        budgets = cfg.get("budgets", {})
        if not budgets.get("alerts_enabled", True):
            return
        now = now if now is not None else time.time()
        summary = self.db.get_summary("today", cfg, now=now)
        today_str = dt.datetime.fromtimestamp(now).date().isoformat()
        warn_pct = float(budgets.get("warn_pct", 80))
        crit_pct = float(budgets.get("critical_pct", 100))

        daily_pct = summary["budgets"]["daily_pct"]
        spent_fmt = format_currency(summary["budgets"]["daily_spent_usd"], cfg)["formatted"]
        cap_fmt = format_currency(summary["budgets"]["daily_usd"], cfg)["formatted"]

        if daily_pct >= crit_pct:
            self.db.record_alert(
                "critical",
                "daily_budget",
                f"daily_crit:{today_str}",
                f"TokenGoblin: Daily budget reached ({daily_pct:.0f}%)",
                f"Spent {spent_fmt} of your {cap_fmt} daily cap.",
                now=now,
            )
        elif daily_pct >= warn_pct:
            self.db.record_alert(
                "warning",
                "daily_budget",
                f"daily_warn:{today_str}",
                f"TokenGoblin: Daily budget warning ({daily_pct:.0f}%)",
                f"Spent {spent_fmt} of your {cap_fmt} daily cap.",
                now=now,
            )

        # Rolling subscription quota warnings
        hour_bucket = dt.datetime.fromtimestamp(now).strftime("%Y-%m-%d-%H")
        for q in summary["quotas"]:
            if q["pct"] >= warn_pct:
                lvl = "critical" if q["pct"] >= crit_pct else "warning"
                self.db.record_alert(
                    lvl,
                    "quota",
                    f"quota:{q['id']}:{lvl}:{hour_bucket}",
                    f"TokenGoblin: {q['label']} at {q['pct']:.0f}%",
                    f"{q['used_tokens']:,} / {q['token_limit']:,} tokens in rolling {q['window_hours']}h window.",
                    now=now,
                )

        # Burn-rate spike guard
        spike_limit = float(budgets.get("spike_tokens_per_min", 10000))
        tpm = float(summary["burn_rate"]["tokens_per_min"])
        if spike_limit > 0 and tpm >= spike_limit:
            bucket_10m = int(now // 600)
            top_agent = summary["active_sessions"][0]["agent"] if summary["active_sessions"] else "an agent"
            self.db.record_alert(
                "warning",
                "spike",
                f"spike:{bucket_10m}",
                f"TokenGoblin: Burn-rate spike ({tpm:,.0f} tok/min)",
                f"High token velocity detected in {top_agent} (threshold: {spike_limit:,.0f}/min).",
                now=now,
            )

    def watcher_statuses(self) -> list[dict[str, Any]]:
        cfg = load_config()
        flags = cfg.get("watchers", {})
        out = []
        for w in self.watchers:
            st = w.status(home=self.home)
            st["enabled"] = bool(flags.get(w.id, True))
            out.append(st)
        return out

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop_event.clear()

        def _loop() -> None:
            while not self._stop_event.is_set():
                self.scan_once()
                interval = max(1.0, float(load_config().get("scan_interval_sec", 3.0)))
                self._stop_event.wait(interval)

        self._thread = threading.Thread(target=_loop, name="tokengoblin-collector", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread:
            self._thread.join(timeout=3.0)
            self._thread = None
