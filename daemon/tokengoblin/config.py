"""Configuration management for TokenGoblin (XDG-compliant, pure stdlib)."""

from __future__ import annotations

import copy
import json
import os
from pathlib import Path
from typing import Any

from . import DEFAULT_HOST, DEFAULT_PORT, DEFAULT_PROXY_PORT


def get_config_dir() -> Path:
    env_dir = os.environ.get("TOKENGOBLIN_CONFIG_DIR")
    if env_dir:
        return Path(env_dir).expanduser()
    xdg = os.environ.get("XDG_CONFIG_HOME")
    base = Path(xdg).expanduser() if xdg else Path.home() / ".config"
    return base / "tokengoblin"


def get_data_dir() -> Path:
    env_dir = os.environ.get("TOKENGOBLIN_DATA_DIR")
    if env_dir:
        return Path(env_dir).expanduser()
    xdg = os.environ.get("XDG_DATA_HOME")
    base = Path(xdg).expanduser() if xdg else Path.home() / ".local" / "share"
    return base / "tokengoblin"


def get_adapters_dir() -> Path:
    return get_config_dir() / "adapters"


def get_db_path() -> Path:
    return get_data_dir() / "usage.db"


def get_config_path() -> Path:
    return get_config_dir() / "config.json"


# Common subscription plans (USD / month) used when deriving budgets from selected plans.
SUBSCRIPTION_PLANS: dict[str, dict[str, Any]] = {
    "google_ai_pro": {"label": "Google AI Pro", "monthly_usd": 19.99, "provider": "antigravity"},
    "google_ai_ultra": {"label": "Google AI Ultra", "monthly_usd": 249.99, "provider": "antigravity"},
    "claude_pro": {"label": "Claude Pro", "monthly_usd": 20.0, "provider": "claude"},
    "claude_max_5x": {"label": "Claude Max (5x)", "monthly_usd": 100.0, "provider": "claude"},
    "claude_max_20x": {"label": "Claude Max (20x)", "monthly_usd": 200.0, "provider": "claude"},
    "chatgpt_plus": {"label": "ChatGPT Plus", "monthly_usd": 20.0, "provider": "codex"},
    "chatgpt_pro": {"label": "ChatGPT Pro", "monthly_usd": 200.0, "provider": "codex"},
}


DEFAULT_CONFIG: dict[str, Any] = {
    "host": DEFAULT_HOST,
    "port": DEFAULT_PORT,
    "proxy_enabled": False,
    "proxy_port": DEFAULT_PROXY_PORT,
    "scan_interval_sec": 3.0,
    "currency": "USD",
    "currency_rates": {
        "USD": 1.0,
        "INR": 84.5,
        "EUR": 0.92,
    },
    "currency_symbols": {
        "USD": "$",
        "INR": "₹",
        "EUR": "€",
    },
    "billing_mode": "hybrid",  # hybrid | api | subscription
    "subscription": {
        "plans": [],  # list of plan IDs from SUBSCRIPTION_PLANS
        "custom_monthly_usd": 0.0,
    },
    "budgets": {
        "enabled": True,
        "auto_from_subscription": True,
        "daily_usd": 5.0,
        "monthly_usd": 100.0,
        "warn_pct": 80,
        "critical_pct": 100,
        "spike_tokens_per_min": 10000,
        "alerts_enabled": True,
        "limit_alerts_enabled": True,
    },
    # Live subscription limits from official sources (zero fake hardcoded caps)
    "limits": {
        "agy_enabled": True,
        "agy_path": "",
        "agy_refresh_sec": 60,
        "codex_enabled": True,
    },
    # Optional user-defined rolling token caps (empty by default; only shown if added)
    "quotas": [],
    "ui": {
        "theme": "auto",  # auto | dark | light
        "style_preset": "adwaita",  # adwaita | frosted | slate | mono
        "accent": "blue",  # blue | teal | green | yellow | orange | red | pink | purple | slate
        "density": "comfortable",  # comfortable | compact
        "font_scale": "normal",  # sm | normal | lg
        "card_radius": "rounded",  # sharp | rounded | pill
        "enable_glow": False,
        "show_heatmap": True,
        "show_quotas": True,
        "show_sessions": True,
        "default_range": "today",
    },
    "watchers": {
        "antigravity": True,
        "claude_code": True,
        "gemini_cli": True,
        "codex_cli": True,
        "vscode_agents": True,
        "cli_agents": True,
        "custom_plugins": True,
    },
    "pricing_overrides": {},
}


LEGACY_DUMMY_QUOTA_IDS = frozenset({"claude_5h", "gemini_daily", "codex_3h"})


def compute_effective_budget(cfg: dict[str, Any]) -> dict[str, Any]:
    """Resolves active billing mode, subscription total, and effective daily/monthly caps."""
    mode = str(cfg.get("billing_mode") or "hybrid").lower()
    if mode not in ("hybrid", "api", "subscription"):
        mode = "hybrid"

    sub_cfg = cfg.get("subscription") if isinstance(cfg.get("subscription"), dict) else {}
    raw_plans = sub_cfg.get("plans")
    plan_ids = [str(p) for p in raw_plans if str(p) in SUBSCRIPTION_PLANS] if isinstance(raw_plans, list) else []
    custom_sub = max(0.0, float(sub_cfg.get("custom_monthly_usd") or 0.0))

    plan_labels = [SUBSCRIPTION_PLANS[pid]["label"] for pid in plan_ids]
    sub_monthly = sum(float(SUBSCRIPTION_PLANS[pid]["monthly_usd"]) for pid in plan_ids) + custom_sub
    if custom_sub > 0:
        plan_labels.append(f"Custom (${custom_sub:.2f}/mo)")

    bcfg = cfg.get("budgets") if isinstance(cfg.get("budgets"), dict) else {}
    budget_flag = bool(bcfg.get("enabled", True))
    auto_from_sub = bool(bcfg.get("auto_from_subscription", True))
    budget_active = budget_flag and mode != "subscription"
    limits_active = mode != "api"

    if auto_from_sub and sub_monthly > 0:
        monthly_usd = round(sub_monthly, 2)
        daily_usd = round(max(0.01, sub_monthly / 30.0), 2)
        source = "subscription"
    else:
        monthly_usd = round(max(0.01, float(bcfg.get("monthly_usd", 100.0))), 2)
        daily_usd = round(max(0.01, float(bcfg.get("daily_usd", 5.0))), 2)
        source = "custom"

    if not budget_active:
        source = "disabled"

    return {
        "billing_mode": mode,
        "budget_active": budget_active,
        "limits_active": limits_active,
        "auto_from_subscription": auto_from_sub,
        "subscription_plans": plan_ids,
        "subscription_labels": plan_labels,
        "subscription_monthly_usd": round(sub_monthly, 2),
        "custom_monthly_usd": round(custom_sub, 2),
        "monthly_usd": monthly_usd,
        "daily_usd": daily_usd,
        "source": source,
    }


def _strip_legacy_quotas(quotas: Any) -> list[dict[str, Any]]:
    if not isinstance(quotas, list):
        return []
    return [
        q for q in quotas
        if isinstance(q, dict) and str(q.get("id") or "") not in LEGACY_DUMMY_QUOTA_IDS
    ]


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    result = copy.deepcopy(base)
    for key, val in override.items():
        if isinstance(val, dict) and isinstance(result.get(key), dict):
            result[key] = _deep_merge(result[key], val)
        else:
            result[key] = copy.deepcopy(val)
    return result


def load_config() -> dict[str, Any]:
    cfg_path = get_config_path()
    cfg = copy.deepcopy(DEFAULT_CONFIG)
    if cfg_path.exists():
        try:
            user_data = json.loads(cfg_path.read_text(encoding="utf-8"))
            if isinstance(user_data, dict):
                cfg = _deep_merge(cfg, user_data)
        except (OSError, json.JSONDecodeError):
            pass

    # Enforce env overrides if explicitly set
    if os.environ.get("TOKENGOBLIN_PORT"):
        try:
            cfg["port"] = int(os.environ["TOKENGOBLIN_PORT"])
        except ValueError:
            pass
    if os.environ.get("TOKENGOBLIN_PROXY_PORT"):
        try:
            cfg["proxy_port"] = int(os.environ["TOKENGOBLIN_PROXY_PORT"])
        except ValueError:
            pass

    # Enforce installed/real-limit defaults by stripping old hardcoded dummy quota caps
    cfg["quotas"] = _strip_legacy_quotas(cfg.get("quotas"))

    # Strict loopback enforcement
    if cfg.get("host") not in ("127.0.0.1", "localhost", "::1"):
        cfg["host"] = DEFAULT_HOST
    return cfg


def save_config(cfg: dict[str, Any]) -> dict[str, Any]:
    merged = _deep_merge(DEFAULT_CONFIG, cfg)
    merged["quotas"] = _strip_legacy_quotas(merged.get("quotas"))
    if merged.get("host") not in ("127.0.0.1", "localhost", "::1"):
        merged["host"] = DEFAULT_HOST
    cfg_dir = get_config_dir()
    cfg_dir.mkdir(parents=True, exist_ok=True)
    get_adapters_dir().mkdir(parents=True, exist_ok=True)
    tmp_path = get_config_path().with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(merged, indent=2, sort_keys=False) + "\n", encoding="utf-8")
    tmp_path.replace(get_config_path())
    return merged


def update_config(patch: dict[str, Any]) -> dict[str, Any]:
    current = load_config()
    updated = _deep_merge(current, patch)
    return save_config(updated)
