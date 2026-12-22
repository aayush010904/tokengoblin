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
from .limits import LimitsService
from .pricing import format_currency


class Collector:
    """Periodically scans all enabled watchers and evaluates budget/spike alerts."""

    def __init__(self, db: TokenDB, home: Path | None = None) -> None:
        self.db = db
        self.home = home
        self.limits = LimitsService(home=home)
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

    def scan_once(self, force_limits: bool = False, async_limits: bool = False) -> int:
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
        if force_limits:
            if async_limits:
                self.limits.trigger_refresh_async(cfg)
            else:
                self.limits.get_snapshot(cfg, force=True, now=self.last_scan_ts)
        self.evaluate_alerts(cfg)
        return total_inserted

    def get_limits(
        self,
        cfg: dict[str, Any] | None = None,
        force: bool = False,
        now: float | None = None,
        non_blocking: bool = False,
    ) -> dict[str, Any]:
        return self.limits.get_snapshot(cfg or load_config(), force=force, now=now, non_blocking=non_blocking)

    def evaluate_alerts(self, cfg: dict[str, Any], now: float | None = None) -> None:
        budgets = cfg.get("budgets", {})
        if not budgets.get("alerts_enabled", True):
            return
        now = now if now is not None else time.time()
        live_limits = self.limits.get_snapshot(cfg, force=False, now=now, non_blocking=True)
        summary = self.db.get_summary("today", cfg, now=now, live_limits=live_limits)
        eff_budgets = summary["budgets"]
        limits_active = bool(summary.get("limits_enabled", True))
        limit_alerts_enabled = bool(budgets.get("limit_alerts_enabled", True))
        today_str = dt.datetime.fromtimestamp(now).date().isoformat()
        warn_pct = float(budgets.get("warn_pct", 80))
        crit_pct = float(budgets.get("critical_pct", 100))

        # Dollar budget alerts fire only when budget tracking is active (disabled in subscription-only mode or manually off)
        if eff_budgets.get("enabled", True):
            daily_pct = eff_budgets["daily_pct"]
            spent_fmt = format_currency(eff_budgets["daily_spent_usd"], cfg)["formatted"]
            cap_fmt = format_currency(eff_budgets["daily_usd"], cfg)["formatted"]
            src_note = " (from subscription)" if eff_budgets.get("source") == "subscription" else ""

            if daily_pct >= crit_pct:
                self.db.record_alert(
                    "critical",
                    "daily_budget",
                    f"daily_crit:{today_str}",
                    f"TokenGoblin: Daily budget reached ({daily_pct:.0f}%)",
                    f"Spent {spent_fmt} of your {cap_fmt} daily cap{src_note}.",
                    now=now,
                )
            elif daily_pct >= warn_pct:
                self.db.record_alert(
                    "warning",
                    "daily_budget",
                    f"daily_warn:{today_str}",
                    f"TokenGoblin: Daily budget warning ({daily_pct:.0f}%)",
                    f"Spent {spent_fmt} of your {cap_fmt} daily cap{src_note}.",
                    now=now,
                )

        # Real live subscription limit warnings (Antigravity / Codex) — works even when dollar budget is disabled
        hour_bucket = dt.datetime.fromtimestamp(now).strftime("%Y-%m-%d-%H")
        if limits_active and limit_alerts_enabled:
            for b in live_limits.get("buckets", []):
                if b.get("inactive") or b.get("expired"):
                    continue
                used = float(b.get("used_pct", 0.0))
                if used >= warn_pct:
                    lvl = "critical" if used >= crit_pct else "warning"
                    rem = float(b.get("remaining_pct", max(0.0, 100.0 - used)))
                    reset_sec = int(b.get("resets_in_sec", 0) or 0)
                    if reset_sec >= 86400:
                        reset_txt = f" · resets in {reset_sec // 86400}d {(reset_sec % 86400) // 3600}h"
                    elif reset_sec >= 3600:
                        reset_txt = f" · resets in {reset_sec // 3600}h {(reset_sec % 3600) // 60}m"
                    elif reset_sec > 0:
                        reset_txt = f" · resets in {max(1, reset_sec // 60)}m"
                    else:
                        reset_txt = ""
                    self.db.record_alert(
                        lvl,
                        "limit",
                        f"limit:{b['id']}:{lvl}:{hour_bucket}",
                        f"TokenGoblin: {b['label']} at {used:.0f}% used",
                        f"{rem:.0f}% left{reset_txt} ({b.get('source', 'live')}).",
                        now=now,
                    )

            # Optional user-defined rolling token cap warnings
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
