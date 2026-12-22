"""Shared helpers for passive log watchers (incremental offsets, git project names, dedup)."""

from __future__ import annotations

import datetime as dt
import hashlib
import os
import time
from pathlib import Path
from typing import Any, Iterator

from ..db import TokenDB


def make_dedup_key(*parts: Any) -> str:
    raw = "|".join(str(p) for p in parts)
    return hashlib.sha256(raw.encode("utf-8", errors="ignore")).hexdigest()[:40]


def parse_timestamp(val: Any, fallback: float | None = None) -> float:
    if isinstance(val, (int, float)):
        v = float(val)
        # Convert ms / ns epochs cleanly
        if v > 1e15:
            return v / 1e9
        if v > 1e12:
            return v / 1e3
        if v > 1e8:
            return v
    if isinstance(val, str) and val.strip():
        s = val.strip()
        try:
            if s.endswith("Z"):
                s = s[:-1] + "+00:00"
            return dt.datetime.fromisoformat(s).timestamp()
        except ValueError:
            try:
                return parse_timestamp(float(s), fallback)
            except ValueError:
                pass
    return fallback if fallback is not None else time.time()


def resolve_project_name(raw_path: str | None) -> str:
    """Normalizes a workspace/cwd path to its git repo root or friendly ~/... label."""
    if not raw_path:
        return ""
    text = str(raw_path).strip()
    if not text:
        return ""
    try:
        p = Path(text).expanduser()
        cur = p if p.is_dir() else p.parent
        # Walk up up to 6 levels looking for .git
        for _ in range(6):
            if (cur / ".git").exists():
                p = cur
                break
            if cur.parent == cur:
                break
            cur = cur.parent
        home = str(Path.home())
        s = str(p)
        if s.startswith(home):
            return "~" + s[len(home):]
        return s
    except OSError:
        return text[:180]


def iter_new_lines(db: TokenDB, file_path: Path, max_bytes: int = 4 * 1024 * 1024) -> Iterator[tuple[int, str]]:
    """Incrementally yields (byte_offset, line) for newly appended lines of a file."""
    try:
        st = file_path.stat()
    except OSError:
        return

    path_str = str(file_path)
    prev_inode, prev_mtime, prev_offset = db.get_file_offset(path_str)
    inode = int(getattr(st, "st_ino", 0))
    mtime = float(st.st_mtime)
    size = int(st.st_size)

    # Unchanged file -> fast skip
    if prev_inode == inode and prev_offset == size and abs(prev_mtime - mtime) < 1e-6:
        return

    # Truncated or rotated file -> start from 0
    offset = 0 if (prev_inode != inode or size < prev_offset) else prev_offset
    if offset >= size:
        db.set_file_offset(path_str, inode, mtime, size)
        return

    read_limit = min(size, offset + max_bytes)
    new_offset = offset
    try:
        with file_path.open("rb") as f:
            f.seek(offset)
            while new_offset < read_limit:
                line_start = f.tell()
                raw = f.readline()
                if not raw:
                    break
                # Wait for complete newline unless we're at EOF on an older file
                if not raw.endswith(b"\n") and (time.time() - mtime) < 2.0:
                    break
                new_offset = f.tell()
                yield line_start, raw.decode("utf-8", errors="ignore").strip()
    except OSError:
        return

    db.set_file_offset(path_str, inode, mtime, new_offset)


class BaseWatcher:
    """Base interface for all TokenGoblin passive log watchers."""

    id: str = "base"
    name: str = "Base Watcher"

    def scan(self, db: TokenDB, home: Path | None = None) -> list[dict[str, Any]]:
        raise NotImplementedError

    def status(self, home: Path | None = None) -> dict[str, Any]:
        return {"id": self.id, "name": self.name, "detected": False, "paths": []}
