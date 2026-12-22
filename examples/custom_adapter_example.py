"""Example drop-in Python adapter for TokenGoblin.

Copy this file to ~/.config/tokengoblin/adapters/my_agent.py and it will be
hot-loaded automatically with zero restart or compilation.
"""

from pathlib import Path


def scan(db, home: Path):
    """Return a list of token event dicts (metadata only — never prompt text)."""
    log_file = home / ".my-custom-agent" / "usage.log"
    if not log_file.exists():
        return []
    # Return empty list in template; parse your custom log format here.
    return []
