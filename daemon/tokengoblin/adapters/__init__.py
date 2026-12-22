"""Built-in and extensible adapters for TokenGoblin."""

from .antigravity import AntigravityWatcher
from .claude_code import ClaudeCodeWatcher
from .codex_cli import CodexCLIWatcher
from .gemini_cli import GeminiCLIWatcher
from .vscode_agents import VSCodeAgentsWatcher
from .cli_agents import CLIAgentsWatcher
from .custom_loader import CustomPluginWatcher
from .otlp import parse_otlp_logs, parse_otlp_metrics

__all__ = [
    "AntigravityWatcher",
    "ClaudeCodeWatcher",
    "CodexCLIWatcher",
    "GeminiCLIWatcher",
    "VSCodeAgentsWatcher",
    "CLIAgentsWatcher",
    "CustomPluginWatcher",
    "parse_otlp_logs",
    "parse_otlp_metrics",
]
