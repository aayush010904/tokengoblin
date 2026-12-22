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
    "budgets": {
        "daily_usd": 5.0,
        "monthly_usd": 100.0,
        "warn_pct": 80,
        "critical_pct": 100,
        "spike_tokens_per_min": 10000,
        "alerts_enabled": True,
    },
    "quotas": [
        {
            "id": "claude_5h",
            "label": "Claude 5h Window",
            "agents": ["claude-code", "vscode-claude"],
            "window_hours": 5,
            "token_limit": 250000,
            "enabled": True,
        },
        {
            "id": "gemini_daily",
            "label": "Gemini / Antigravity Daily",
            "agents": ["gemini-cli", "antigravity", "antigravity-cli", "antigravity-insiders", "antigravity-acp", "vscode-gemini"],
            "window_hours": 24,
            "token_limit": 500000,
            "enabled": True,
        },
        {
            "id": "codex_3h",
            "label": "Codex / ChatGPT 3h Window",
            "agents": ["codex-cli", "vscode-copilot"],
            "window_hours": 3,
            "token_limit": 150000,
            "enabled": True,
        },
    ],
    "ui": {
        "theme": "auto",  # auto | dark | light
        "style_preset": "adwaita-glass",  # adwaita-glass | goblin-neon | nordic-slate | minimal-mono
        "accent": "goblin",  # goblin | blue | cyan | amber | orchid | coral
        "density": "comfortable",  # comfortable | compact
        "font_scale": "normal",  # sm | normal | lg
        "card_radius": "rounded",  # sharp | rounded | pill
        "enable_glow": True,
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

    # Strict loopback enforcement
    if cfg.get("host") not in ("127.0.0.1", "localhost", "::1"):
        cfg["host"] = DEFAULT_HOST
    return cfg


def save_config(cfg: dict[str, Any]) -> dict[str, Any]:
    merged = _deep_merge(DEFAULT_CONFIG, cfg)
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
