"""Passive watcher for Google Antigravity (Desktop App, IDE, Insiders, CLI `agy`, & ACP).

Reads local Antigravity conversation SQLite ledgers strictly read-only
(`?mode=ro`, `PRAGMA query_only = ON`) without ever locking active sessions:
  - ~/.gemini/antigravity/conversations/*.db
  - ~/.gemini/antigravity-insiders/conversations/*.db
  - ~/.gemini/antigravity-cli/conversations/*.db
  - ~/.gemini/jetski/conversations/*.db
  - ~/.t3/userdata/providers/antigravity/*/antigravity-acp/conversations/*.db
Plus JSONL transcript fallbacks under ~/.gemini/antigravity*/brain/*/.system_generated/logs/.

Decodes protobuf wire fields from `gen_metadata.data` (field 1 -> 4 ModelUsageStats,
field 1 -> 19/21/22 model ID) and timestamps from `steps.metadata` using pure Python stdlib.
Never stores prompts, message text, or credentials.
"""

from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path
from typing import Any

from ..db import TokenDB
from .base import BaseWatcher, iter_new_lines, make_dedup_key, parse_timestamp, resolve_project_name

MODEL_STRING_RE = re.compile(
    r"\b((?:gemini|claude|gpt|o[134]|deepseek|qwen|llama)[a-zA-Z0-9._-]{2,60})\b",
    re.IGNORECASE,
)


# ---------------------------------------------------------------------------
# Pure-stdlib Protobuf Wire Decoder (zero external dependencies)
# ---------------------------------------------------------------------------
def _read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    val = 0
    shift = 0
    n = len(buf)
    while pos < n and shift < 70:
        b = buf[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            return val, pos
        shift += 7
    raise ValueError("Truncated varint")


def decode_protobuf_fields(buf: bytes) -> dict[int, list[tuple[int, Any]]]:
    """Parses one protobuf message layer into {field_num: [(wire_type, value), ...]}."""
    fields: dict[int, list[tuple[int, Any]]] = {}
    pos = 0
    n = len(buf)
    while pos < n:
        try:
            tag, pos = _read_varint(buf, pos)
        except ValueError:
            break
        field_num = tag >> 3
        wire_type = tag & 0x07
        if field_num <= 0:
            break

        if wire_type == 0:  # varint
            try:
                val, pos = _read_varint(buf, pos)
            except ValueError:
                break
        elif wire_type == 1:  # 64-bit fixed
            if pos + 8 > n:
                break
            val = buf[pos:pos + 8]
            pos += 8
        elif wire_type == 2:  # length-delimited (bytes / string / submessage)
            try:
                length, pos = _read_varint(buf, pos)
            except ValueError:
                break
            if length < 0 or pos + length > n:
                break
            val = buf[pos:pos + length]
            pos += length
        elif wire_type == 5:  # 32-bit fixed
            if pos + 4 > n:
                break
            val = buf[pos:pos + 4]
            pos += 4
        else:
            break

        fields.setdefault(field_num, []).append((wire_type, val))
    return fields


def _first_varint(fields: dict[int, list[tuple[int, Any]]], num: int) -> int:
    for wt, val in fields.get(num, ()):
        if wt == 0 and isinstance(val, int):
            return val
    return 0


def _first_bytes(fields: dict[int, list[tuple[int, Any]]], num: int) -> bytes | None:
    for wt, val in fields.get(num, ()):
        if wt == 2 and isinstance(val, (bytes, bytearray)):
            return bytes(val)
    return None


def _first_str(fields: dict[int, list[tuple[int, Any]]], num: int) -> str:
    raw = _first_bytes(fields, num)
    if not raw:
        return ""
    try:
        return raw.decode("utf-8").strip()
    except UnicodeDecodeError:
        return ""


def _parse_model_usage_stats(raw: bytes) -> dict[str, int] | None:
    """Decodes Antigravity ModelUsageStats protobuf message:
      field 2: input_tokens
      field 3: output_tokens (often equals thinking + response)
      field 4: cache_write_tokens
      field 5: cache_read_tokens
      field 9: thinking_output_tokens
      field 10: response_output_tokens
    """
    f = decode_protobuf_fields(raw)
    if not f:
        return None
    inp = _first_varint(f, 2)
    out_total = _first_varint(f, 3)
    cw = _first_varint(f, 4)
    cr = _first_varint(f, 5)
    thinking = _first_varint(f, 9)
    response = _first_varint(f, 10)

    # Sanity cap against corrupted/non-usage submessages (> 50M single call)
    if max(inp, out_total, cw, cr, thinking, response) > 50_000_000:
        return None

    if response > 0:
        out = response
    elif out_total >= thinking > 0:
        out = out_total - thinking
    else:
        out = out_total

    if (inp + out + cw + cr + thinking) <= 0:
        return None
    return {
        "input_tokens": inp,
        "output_tokens": out,
        "cache_write_tokens": cw,
        "cache_read_tokens": cr,
        "reasoning_tokens": thinking,
    }


def decode_gen_metadata_blob(blob: bytes) -> tuple[str, dict[str, int] | None]:
    """Decodes an Antigravity `gen_metadata.data` protobuf blob -> (model, usage_dict)."""
    top = decode_protobuf_fields(blob)
    # Primary layout: field 1 holds chat_model_metadata
    sub1 = _first_bytes(top, 1)
    inner = decode_protobuf_fields(sub1) if sub1 else top

    model = ""
    for fnum in (19, 21, 22, 18, 2):
        cand = _first_str(inner, fnum)
        if cand and len(cand) <= 80 and any(c.isalpha() for c in cand):
            model = cand
            break

    usage = None
    # Primary path: field 1 -> field 4 (ModelUsageStats)
    stats_raw = _first_bytes(inner, 4)
    if stats_raw:
        usage = _parse_model_usage_stats(stats_raw)

    # Fallback: check top-level field 4 or field 9 if layout differs slightly
    if usage is None:
        for alt_num in (4, 9, 5, 6):
            alt_raw = _first_bytes(top, alt_num)
            if alt_raw:
                usage = _parse_model_usage_stats(alt_raw)
                if usage:
                    break

    # Fallback model string scan inside blob ASCII runs if field number shifted
    if not model and blob:
        text_probe = blob.decode("utf-8", errors="ignore")
        m = MODEL_STRING_RE.search(text_probe)
        if m:
            model = m.group(1)

    return (model or "antigravity-model"), usage


def _extract_timestamp_from_blob(blob: bytes) -> float | None:
    """Finds a plausible google.protobuf.Timestamp (seconds ~ 2024–2030) in a steps.metadata blob."""
    if not blob:
        return None
    top = decode_protobuf_fields(blob)
    for entries in top.values():
        for wt, val in entries:
            if wt == 0 and 1_700_000_000 <= val <= 1_950_000_000:
                return float(val)
            if wt == 2 and isinstance(val, (bytes, bytearray)) and 2 <= len(val) <= 24:
                sub = decode_protobuf_fields(bytes(val))
                sec = _first_varint(sub, 1)
                if 1_700_000_000 <= sec <= 1_950_000_000:
                    return float(sec)
    return None


def _extract_cwd_from_blob(blob: bytes) -> str:
    """Best-effort extraction of workspace path (/home/... or /Users/...) from trajectory_meta."""
    if not blob:
        return ""
    text = blob.decode("utf-8", errors="ignore")
    m = re.search(r"(/home/[a-zA-Z0-9._/-]{2,140}|/Users/[a-zA-Z0-9._/-]{2,140})", text)
    if m:
        return resolve_project_name(m.group(1))
    return ""


class AntigravityWatcher(BaseWatcher):
    id = "antigravity"
    name = "Google Antigravity (App / IDE / CLI)"

    def _conversation_dirs(self, home: Path) -> list[tuple[str, Path]]:
        candidates = [
            ("antigravity", home / ".gemini" / "antigravity" / "conversations"),
            ("antigravity-insiders", home / ".gemini" / "antigravity-insiders" / "conversations"),
            ("antigravity-cli", home / ".gemini" / "antigravity-cli" / "conversations"),
            ("antigravity", home / ".gemini" / "jetski" / "conversations"),
        ]
        t3_root = home / ".t3" / "userdata" / "providers" / "antigravity"
        if t3_root.exists():
            for conv in t3_root.glob("*/antigravity-acp/conversations"):
                candidates.append(("antigravity-acp", conv))
        return [(agent, p) for agent, p in candidates if p.exists()]

    def _brain_dirs(self, home: Path) -> list[tuple[str, Path]]:
        candidates = [
            ("antigravity", home / ".gemini" / "antigravity" / "brain"),
            ("antigravity-insiders", home / ".gemini" / "antigravity-insiders" / "brain"),
            ("antigravity-cli", home / ".gemini" / "antigravity-cli" / "brain"),
            ("antigravity", home / ".gemini" / "jetski" / "brain"),
        ]
        return [(agent, p) for agent, p in candidates if p.exists()]

    def status(self, home: Path | None = None) -> dict[str, Any]:
        h = home or Path.home()
        found: list[str] = []
        for _, p in self._conversation_dirs(h):
            found.append(str(p))
        for _, p in self._brain_dirs(h):
            if str(p) not in found:
                found.append(str(p))
        for extra in (h / ".config" / "Antigravity", h / ".gemini" / "antigravity", h / ".gemini" / "antigravity-cli"):
            if extra.exists() and str(extra) not in found:
                found.append(str(extra))
        return {"id": self.id, "name": self.name, "detected": bool(found), "paths": found}

    def _db_revision(self, db_path: Path) -> tuple[int, float, int]:
        """Combines .db + .db-wal stat so live WAL writes immediately trigger rescanning."""
        st = db_path.stat()
        mtime = float(st.st_mtime)
        size = int(st.st_size)
        wal = db_path.with_name(db_path.name + "-wal")
        if wal.exists():
            try:
                wst = wal.stat()
                mtime = max(mtime, float(wst.st_mtime))
                size += int(wst.st_size)
            except OSError:
                pass
        return int(getattr(st, "st_ino", 0)), mtime, size

    def _scan_conversation_db(self, db: TokenDB, agent_name: str, db_path: Path) -> list[dict[str, Any]]:
        try:
            inode, mtime, rev_size = self._db_revision(db_path)
        except OSError:
            return []

        key_path = f"agdb:{db_path}"
        prev_ino, prev_mtime, prev_size = db.get_file_offset(key_path)
        if prev_ino == inode and prev_size == rev_size and abs(prev_mtime - mtime) < 1e-6:
            return []

        events: list[dict[str, Any]] = []
        conv_id = db_path.stem
        conn: sqlite3.Connection | None = None
        try:
            # Strict read-only mode so we NEVER lock or interfere with running Antigravity
            uri = f"file:{db_path}?mode=ro"
            conn = sqlite3.connect(uri, uri=True, timeout=0.5)
            conn.execute("PRAGMA query_only = ON;")

            tables = {
                row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
            }

            # Best-effort project path from trajectory_meta
            project = ""
            if "trajectory_meta" in tables:
                try:
                    cols = [r[1] for r in conn.execute("PRAGMA table_info(trajectory_meta)").fetchall()]
                    blob_col = next((c for c in cols if c in ("data", "blob", "metadata", "payload")), None)
                    if blob_col:
                        row = conn.execute(f"SELECT {blob_col} FROM trajectory_meta LIMIT 1").fetchone()
                        if row and isinstance(row[0], (bytes, bytearray)):
                            project = _extract_cwd_from_blob(bytes(row[0]))
                except sqlite3.Error:
                    pass

            # Collect step timestamps from steps table if available
            step_timestamps: list[float] = []
            if "steps" in tables:
                try:
                    cols = [r[1] for r in conn.execute("PRAGMA table_info(steps)").fetchall()]
                    if "metadata" in cols:
                        for (mblob,) in conn.execute("SELECT metadata FROM steps WHERE metadata IS NOT NULL ORDER BY idx ASC").fetchall():
                            if isinstance(mblob, (bytes, bytearray)):
                                ts_val = _extract_timestamp_from_blob(bytes(mblob))
                                if ts_val:
                                    step_timestamps.append(ts_val)
                except sqlite3.Error:
                    pass

            base_ts = step_timestamps[0] if step_timestamps else mtime
            last_ts = step_timestamps[-1] if step_timestamps else mtime

            # Read gen_metadata rows (1 row per model invocation)
            if "gen_metadata" in tables:
                cols = [r[1] for r in conn.execute("PRAGMA table_info(gen_metadata)").fetchall()]
                data_col = "data" if "data" in cols else next((c for c in cols if c in ("blob", "payload", "metadata")), None)
                idx_col = "idx" if "idx" in cols else "rowid"
                if data_col:
                    rows = conn.execute(f"SELECT {idx_col}, {data_col} FROM gen_metadata ORDER BY {idx_col} ASC").fetchall()
                    total_rows = max(1, len(rows))
                    for pos_i, (row_idx, blob) in enumerate(rows):
                        if not isinstance(blob, (bytes, bytearray)):
                            continue
                        model, usage = decode_gen_metadata_blob(bytes(blob))
                        if not usage:
                            continue
                        # Interpolate call timestamp cleanly between first and last step timestamp
                        if step_timestamps:
                            frac = pos_i / max(1, total_rows - 1) if total_rows > 1 else 1.0
                            call_ts = base_ts + frac * max(0.0, last_ts - base_ts)
                        else:
                            call_ts = mtime

                        events.append({
                            "dedup_key": make_dedup_key(
                                "antigravity-db",
                                conv_id,
                                row_idx,
                                usage["input_tokens"],
                                usage["output_tokens"],
                                usage["cache_read_tokens"],
                                usage["cache_write_tokens"],
                                usage["reasoning_tokens"],
                            ),
                            "ts": call_ts,
                            "agent": agent_name,
                            "source": "watcher",
                            "billing_type": "subscription",
                            "model": model,
                            "project": project,
                            "session_id": conv_id,
                            **usage,
                        })
        except sqlite3.Error:
            # DB may be mid-checkpoint; retry on next poll without advancing offset
            return []
        finally:
            if conn is not None:
                try:
                    conn.close()
                except sqlite3.Error:
                    pass

        try:
            inode, mtime, rev_size = self._db_revision(db_path)
        except OSError:
            pass
        db.set_file_offset(key_path, inode, mtime, rev_size)
        return events

    def _scan_brain_transcripts(self, db: TokenDB, agent_name: str, brain_root: Path, seen_sessions: set[str]) -> list[dict[str, Any]]:
        """Fallback for Antigravity JSONL transcripts that carry inline token usage."""
        events: list[dict[str, Any]] = []
        for pattern in ("**/.system_generated/logs/transcript_full.jsonl", "**/transcript.jsonl"):
            for path in brain_root.glob(pattern):
                # Find conversation UUID from parent folders
                conv_id = path.parent.parent.parent.name if ".system_generated" in path.parts else path.parent.name
                if conv_id in seen_sessions:
                    # Already accounted with exact model + cache split via conversations/<id>.db
                    continue
                fallback_ts = path.stat().st_mtime if path.exists() else 0.0
                for offset, line in iter_new_lines(db, path):
                    if not line or not line.startswith("{"):
                        continue
                    low = line.lower()
                    if "token" not in low and "usage" not in low:
                        continue
                    try:
                        obj = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(obj, dict):
                        continue
                    usage = obj.get("usage") or obj.get("usageMetadata") or obj.get("tokens") or obj
                    if not isinstance(usage, dict):
                        continue
                    inp = int(usage.get("input_tokens", 0) or usage.get("promptTokenCount", 0) or usage.get("input", 0) or 0)
                    out = int(usage.get("output_tokens", 0) or usage.get("candidatesTokenCount", 0) or usage.get("output", 0) or 0)
                    cr = int(usage.get("cache_read_tokens", 0) or usage.get("cachedContentTokenCount", 0) or usage.get("cached", 0) or 0)
                    cw = int(usage.get("cache_write_tokens", 0) or 0)
                    reas = int(usage.get("thinking_output_tokens", 0) or usage.get("reasoning_tokens", 0) or usage.get("thoughtsTokenCount", 0) or 0)
                    if (inp + out + cr + cw + reas) <= 0:
                        continue
                    ts = parse_timestamp(obj.get("created_at") or obj.get("timestamp"), fallback=fallback_ts)
                    model = str(obj.get("model") or "gemini-3.8-flash")
                    events.append({
                        "dedup_key": make_dedup_key("antigravity-jsonl", conv_id, offset, inp, out, cr, reas),
                        "ts": ts,
                        "agent": agent_name,
                        "source": "watcher",
                        "billing_type": "subscription",
                        "model": model,
                        "project": resolve_project_name(obj.get("cwd") or obj.get("workspace") or ""),
                        "session_id": conv_id,
                        "input_tokens": inp,
                        "output_tokens": out,
                        "cache_read_tokens": cr,
                        "cache_write_tokens": cw,
                        "reasoning_tokens": reas,
                    })
        return events

    def scan(self, db: TokenDB, home: Path | None = None) -> list[dict[str, Any]]:
        h = home or Path.home()
        events: list[dict[str, Any]] = []
        seen_sessions: set[str] = set()

        for agent_name, conv_dir in self._conversation_dirs(h):
            for db_path in sorted(conv_dir.glob("*.db")):
                if db_path.name == "conversation_summaries.db":
                    continue
                evs = self._scan_conversation_db(db, agent_name, db_path)
                if evs:
                    seen_sessions.add(db_path.stem)
                    events.extend(evs)

        for agent_name, brain_dir in self._brain_dirs(h):
            events.extend(self._scan_brain_transcripts(db, agent_name, brain_dir, seen_sessions))

        return events
