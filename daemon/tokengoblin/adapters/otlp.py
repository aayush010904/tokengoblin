"""OpenTelemetry OTLP/HTTP JSON receiver for universal coding agent compatibility.

Works with any agent supporting OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:18432
(including Claude Code, Gemini CLI, Codex CLI, and custom GenAI OTel instruments).
"""

from __future__ import annotations

import time
from typing import Any

from .base import make_dedup_key, parse_timestamp, resolve_project_name


def _attr_map(attrs: list[dict[str, Any]] | None) -> dict[str, Any]:
    out: dict[str, Any] = {}
    if not isinstance(attrs, list):
        return out
    for item in attrs:
        if not isinstance(item, dict):
            continue
        k = item.get("key")
        v = item.get("value")
        if not k or not isinstance(v, dict):
            continue
        for vtype in ("stringValue", "intValue", "doubleValue", "boolValue"):
            if vtype in v:
                out[str(k)] = v[vtype]
                break
    return out


def _as_int(val: Any) -> int:
    try:
        return int(float(val))
    except (TypeError, ValueError):
        return 0


def parse_otlp_metrics(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Extracts token usage events from an OTLP/HTTP JSON ExportMetricsServiceRequest."""
    events: list[dict[str, Any]] = []
    now = time.time()

    for rm in payload.get("resourceMetrics", []) or []:
        res_attrs = _attr_map((rm.get("resource") or {}).get("attributes"))
        default_agent = str(res_attrs.get("service.name") or res_attrs.get("gen_ai.system") or "otlp-agent")

        for sm in rm.get("scopeMetrics", []) or []:
            for metric in sm.get("metrics", []) or []:
                mname = str(metric.get("name") or "").lower()
                if "token" not in mname:
                    continue

                data_points = []
                for field in ("sum", "gauge", "histogram"):
                    container = metric.get(field)
                    if isinstance(container, dict) and isinstance(container.get("dataPoints"), list):
                        data_points.extend(container["dataPoints"])

                for idx, dp in enumerate(data_points):
                    attrs = {**res_attrs, **_attr_map(dp.get("attributes"))}
                    val = _as_int(dp.get("asInt") if "asInt" in dp else dp.get("asDouble", dp.get("sum", 0)))
                    if val <= 0:
                        continue

                    tok_type = str(
                        attrs.get("type")
                        or attrs.get("gen_ai.token.type")
                        or attrs.get("token.type")
                        or ("output" if "output" in mname else "input")
                    ).lower()
                    model = str(attrs.get("model") or attrs.get("gen_ai.request.model") or attrs.get("gen_ai.response.model") or "unknown")
                    agent = str(attrs.get("agent") or attrs.get("service.name") or default_agent)
                    session_id = str(attrs.get("session.id") or attrs.get("session_id") or "")
                    project = resolve_project_name(str(attrs.get("project") or attrs.get("cwd") or ""))
                    ts = parse_timestamp(dp.get("timeUnixNano") or dp.get("startTimeUnixNano"), fallback=now)

                    ev = {
                        "dedup_key": make_dedup_key("otlp-metric", agent, model, mname, tok_type, ts, val, idx),
                        "ts": ts,
                        "agent": agent,
                        "source": "otlp",
                        "billing_type": "unknown",
                        "model": model,
                        "project": project,
                        "session_id": session_id,
                        "input_tokens": 0,
                        "output_tokens": 0,
                        "cache_read_tokens": 0,
                        "cache_write_tokens": 0,
                        "reasoning_tokens": 0,
                    }
                    if "cache_read" in tok_type or "cached" in tok_type:
                        ev["cache_read_tokens"] = val
                    elif "cache_creat" in tok_type or "cache_write" in tok_type:
                        ev["cache_write_tokens"] = val
                    elif "reason" in tok_type or "thought" in tok_type:
                        ev["reasoning_tokens"] = val
                    elif "out" in tok_type or "completion" in tok_type:
                        ev["output_tokens"] = val
                    else:
                        ev["input_tokens"] = val
                    events.append(ev)
    return events


def parse_otlp_logs(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Extracts token usage events from an OTLP/HTTP JSON ExportLogsServiceRequest."""
    events: list[dict[str, Any]] = []
    now = time.time()

    for rl in payload.get("resourceLogs", []) or []:
        res_attrs = _attr_map((rl.get("resource") or {}).get("attributes"))
        default_agent = str(res_attrs.get("service.name") or "otlp-agent")

        for sl in rl.get("scopeLogs", []) or []:
            for idx, rec in enumerate(sl.get("logRecords", []) or []):
                attrs = {**res_attrs, **_attr_map(rec.get("attributes"))}
                inp = _as_int(attrs.get("input_tokens") or attrs.get("gen_ai.usage.input_tokens") or attrs.get("prompt_tokens"))
                out = _as_int(attrs.get("output_tokens") or attrs.get("gen_ai.usage.output_tokens") or attrs.get("completion_tokens"))
                cr = _as_int(attrs.get("cache_read_tokens") or attrs.get("cache_read_input_tokens") or attrs.get("cached_tokens"))
                cw = _as_int(attrs.get("cache_creation_tokens") or attrs.get("cache_write_tokens"))
                reas = _as_int(attrs.get("reasoning_tokens") or attrs.get("thoughts_tokens"))
                if (inp + out + cr + cw + reas) <= 0:
                    continue

                ts = parse_timestamp(rec.get("timeUnixNano") or rec.get("observedTimeUnixNano"), fallback=now)
                agent = str(attrs.get("agent") or attrs.get("service.name") or default_agent)
                model = str(attrs.get("model") or attrs.get("gen_ai.request.model") or "unknown")
                session_id = str(attrs.get("session.id") or attrs.get("session_id") or "")
                project = resolve_project_name(str(attrs.get("project") or attrs.get("cwd") or ""))
                cost = attrs.get("cost_usd")
                events.append({
                    "dedup_key": make_dedup_key("otlp-log", agent, model, ts, inp, out, cr, cw, reas, idx),
                    "ts": ts,
                    "agent": agent,
                    "source": "otlp",
                    "billing_type": "unknown",
                    "model": model,
                    "project": project,
                    "session_id": session_id,
                    "input_tokens": inp,
                    "output_tokens": out,
                    "cache_read_tokens": cr,
                    "cache_write_tokens": cw,
                    "reasoning_tokens": reas,
                    "cost_usd": float(cost) if cost is not None else None,
                })
    return events
