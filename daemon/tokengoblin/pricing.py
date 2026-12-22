"""Model pricing catalog, cache-savings calculation, and currency formatting."""

from __future__ import annotations

from typing import Any

# Rates are USD per 1,000,000 tokens.
# Users can override or add any model via config["pricing_overrides"].
DEFAULT_MODEL_PRICING: dict[str, dict[str, float]] = {
    # Anthropic Claude family
    "claude-opus-4-6": {"input": 15.0, "output": 75.0, "cache_read": 1.5, "cache_write": 18.75, "reasoning": 75.0},
    "claude-sonnet-4-6": {"input": 3.0, "output": 15.0, "cache_read": 0.30, "cache_write": 3.75, "reasoning": 15.0},
    "claude-opus-4": {"input": 15.0, "output": 75.0, "cache_read": 1.5, "cache_write": 18.75, "reasoning": 75.0},
    "claude-sonnet-4": {"input": 3.0, "output": 15.0, "cache_read": 0.30, "cache_write": 3.75, "reasoning": 15.0},
    "claude-haiku-4": {"input": 0.80, "output": 4.0, "cache_read": 0.08, "cache_write": 1.0, "reasoning": 4.0},
    "claude-3-7-sonnet": {"input": 3.0, "output": 15.0, "cache_read": 0.30, "cache_write": 3.75, "reasoning": 15.0},
    "claude-3-5-sonnet": {"input": 3.0, "output": 15.0, "cache_read": 0.30, "cache_write": 3.75, "reasoning": 15.0},
    "claude-3-5-haiku": {"input": 0.80, "output": 4.0, "cache_read": 0.08, "cache_write": 1.0, "reasoning": 4.0},
    # Google Gemini & Antigravity frontier models
    "gemini-4": {"input": 2.50, "output": 15.0, "cache_read": 0.25, "cache_write": 2.50, "reasoning": 15.0},
    "gemini-3.8-flash": {"input": 0.30, "output": 2.50, "cache_read": 0.03, "cache_write": 0.30, "reasoning": 2.50},
    "gemini-3.7-flash": {"input": 0.30, "output": 2.50, "cache_read": 0.03, "cache_write": 0.30, "reasoning": 2.50},
    "gemini-3.5-flash": {"input": 0.25, "output": 2.00, "cache_read": 0.025, "cache_write": 0.25, "reasoning": 2.00},
    "gemini-3.1-pro": {"input": 2.0, "output": 12.0, "cache_read": 0.20, "cache_write": 2.0, "reasoning": 12.0},
    "gemini-3-pro": {"input": 2.0, "output": 12.0, "cache_read": 0.20, "cache_write": 2.0, "reasoning": 12.0},
    "gemini-3-flash": {"input": 0.30, "output": 2.50, "cache_read": 0.03, "cache_write": 0.30, "reasoning": 2.50},
    "gemini-2.5-pro": {"input": 1.25, "output": 10.0, "cache_read": 0.3125, "cache_write": 1.25, "reasoning": 10.0},
    "gemini-2.5-flash": {"input": 0.15, "output": 0.60, "cache_read": 0.0375, "cache_write": 0.15, "reasoning": 3.50},
    "gemini-2.0-flash": {"input": 0.10, "output": 0.40, "cache_read": 0.025, "cache_write": 0.10, "reasoning": 0.40},
    # OpenAI GPT / o-series / Codex
    "gpt-5-codex": {"input": 1.50, "output": 10.0, "cache_read": 0.15, "cache_write": 1.50, "reasoning": 10.0},
    "gpt-5": {"input": 1.25, "output": 10.0, "cache_read": 0.125, "cache_write": 1.25, "reasoning": 10.0},
    "gpt-4.1-mini": {"input": 0.40, "output": 1.60, "cache_read": 0.10, "cache_write": 0.40, "reasoning": 1.60},
    "gpt-4.1": {"input": 2.0, "output": 8.0, "cache_read": 0.50, "cache_write": 2.0, "reasoning": 8.0},
    "gpt-4o-mini": {"input": 0.15, "output": 0.60, "cache_read": 0.075, "cache_write": 0.15, "reasoning": 0.60},
    "gpt-4o": {"input": 2.50, "output": 10.0, "cache_read": 1.25, "cache_write": 2.50, "reasoning": 10.0},
    "o4-mini": {"input": 1.10, "output": 4.40, "cache_read": 0.275, "cache_write": 1.10, "reasoning": 4.40},
    "o3": {"input": 2.0, "output": 8.0, "cache_read": 0.50, "cache_write": 2.0, "reasoning": 8.0},
    # Open-weight & other providers
    "deepseek-reasoner": {"input": 0.55, "output": 2.19, "cache_read": 0.14, "cache_write": 0.55, "reasoning": 2.19},
    "deepseek-chat": {"input": 0.27, "output": 1.10, "cache_read": 0.07, "cache_write": 0.27, "reasoning": 1.10},
    "qwen": {"input": 0.40, "output": 1.20, "cache_read": 0.10, "cache_write": 0.40, "reasoning": 1.20},
    "llama": {"input": 0.20, "output": 0.60, "cache_read": 0.05, "cache_write": 0.20, "reasoning": 0.60},
    "mistral": {"input": 0.50, "output": 1.50, "cache_read": 0.12, "cache_write": 0.50, "reasoning": 1.50},
}

FALLBACK_RATES: dict[str, float] = {
    "input": 1.50,
    "output": 6.00,
    "cache_read": 0.25,
    "cache_write": 1.85,
    "reasoning": 6.00,
}


def normalize_model_name(model: str) -> str:
    name = (model or "unknown").strip().lower()
    # Strip provider prefixes like "anthropic/", "openai/", "google/", "models/"
    for prefix in ("anthropic/", "openai/", "google/", "openrouter/", "vertex/", "models/"):
        if name.startswith(prefix):
            name = name[len(prefix):]
    # Strip Antigravity/Claude thinking-effort suffixes like "-high", "-medium", "-low", " (high)"
    for suffix in (" (high)", " (medium)", " (low)", "-high", "-medium", "-low", "-thinking"):
        if name.endswith(suffix):
            name = name[:-len(suffix)]
    return name.strip()


def lookup_rates(model: str, overrides: dict[str, dict[str, float]] | None = None) -> dict[str, float]:
    norm = normalize_model_name(model)
    merged: dict[str, dict[str, float]] = dict(DEFAULT_MODEL_PRICING)
    if overrides:
        for k, v in overrides.items():
            if isinstance(v, dict):
                merged[normalize_model_name(k)] = {
                    **FALLBACK_RATES,
                    **{rk: float(rv) for rk, rv in v.items() if rk in FALLBACK_RATES},
                }

    if norm in merged:
        return merged[norm]

    # Longest prefix/substring match (handles dated suffixes like claude-sonnet-4-6-20260501 or gpt-5.3-codex)
    norm_alt = norm.replace("_", "-").replace(".", "-")
    best_key = ""
    best_rates = None
    for key, rates in merged.items():
        key_alt = key.replace("_", "-").replace(".", "-")
        if (norm.startswith(key) or key in norm or norm_alt.startswith(key_alt) or key_alt in norm_alt) and len(key) > len(best_key):
            best_key = key
            best_rates = rates

    if best_rates is not None:
        return best_rates

    # Family heuristics
    if "opus" in norm:
        return merged["claude-opus-4"]
    if "sonnet" in norm:
        return merged["claude-sonnet-4"]
    if "haiku" in norm:
        return merged["claude-haiku-4"]
    if "flash" in norm and "gemini" in norm:
        return merged["gemini-2.5-flash"]
    if "pro" in norm and "gemini" in norm:
        return merged["gemini-2.5-pro"]
    if "codex" in norm:
        return merged["gpt-5-codex"]
    return FALLBACK_RATES


def compute_cost_and_savings(
    model: str,
    input_tokens: int = 0,
    output_tokens: int = 0,
    cache_read_tokens: int = 0,
    cache_write_tokens: int = 0,
    reasoning_tokens: int = 0,
    overrides: dict[str, dict[str, float]] | None = None,
) -> tuple[float, float]:
    """Returns (cost_usd, cache_saved_usd)."""
    rates = lookup_rates(model, overrides)
    cost = (
        max(0, input_tokens) * rates["input"]
        + max(0, output_tokens) * rates["output"]
        + max(0, cache_read_tokens) * rates["cache_read"]
        + max(0, cache_write_tokens) * rates["cache_write"]
        + max(0, reasoning_tokens) * rates["reasoning"]
    ) / 1_000_000.0

    saved_per_m = max(0.0, rates["input"] - rates["cache_read"])
    cache_saved = (max(0, cache_read_tokens) * saved_per_m) / 1_000_000.0
    return round(cost, 6), round(cache_saved, 6)


def get_full_pricing_table(overrides: dict[str, dict[str, float]] | None = None) -> dict[str, dict[str, float]]:
    table = {k: dict(v) for k, v in DEFAULT_MODEL_PRICING.items()}
    if overrides:
        for k, v in overrides.items():
            if isinstance(v, dict):
                table[normalize_model_name(k)] = {
                    **FALLBACK_RATES,
                    **{rk: float(rv) for rk, rv in v.items() if rk in FALLBACK_RATES},
                }
    return table


def format_currency(usd: float, cfg: dict[str, Any]) -> dict[str, Any]:
    code = cfg.get("currency", "USD")
    rates = cfg.get("currency_rates", {})
    symbols = cfg.get("currency_symbols", {})
    rate = float(rates.get(code, 1.0))
    sym = str(symbols.get(code, "$"))
    val = usd * rate
    formatted = f"{sym}{val:,.0f}" if val >= 1000 else f"{sym}{val:.2f}"
    return {"code": code, "symbol": sym, "rate": rate, "value": round(val, 4), "formatted": formatted}
