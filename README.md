<p align="center">
  <img src="assets/tokengoblin-logo.jpg" alt="TokenGoblin logo" width="112" />
</p>

<h1 align="center">TokenGoblin</h1>

<p align="center">
  A GNOME Shell top-bar extension and local dashboard for AI coding agent tokens, cache savings, live subscription limits, and API budgets.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/GNOME%20Shell-45%20--%2051-3584e4?style=flat-square&logo=gnome&logoColor=white" alt="GNOME Shell 45-51" />
  <img src="https://img.shields.io/badge/Python-3.10%2B%20stdlib-3776ab?style=flat-square&logo=python&logoColor=white" alt="Python 3.10+ stdlib" />
  <img src="https://img.shields.io/badge/Local%20Only-127.0.0.1-2ec27e?style=flat-square" alt="Local only" />
  <img src="https://img.shields.io/badge/License-MIT-e5a50a?style=flat-square" alt="MIT license" />
</p>

<p align="center">
  <img src="assets/screenshots/overview.png" alt="TokenGoblin feature overview showing the web dashboard, dark and light GNOME popovers, and official agent logos" width="100%" />
</p>

## Screenshots

*Rendered with sample preview data.*

<p align="center">
  <img src="assets/screenshots/dashboard-dark.png" alt="TokenGoblin web dashboard in dark mode" width="100%" />
</p>

<table>
  <tr>
    <td width="50%" valign="top" align="center">
      <img src="assets/screenshots/popover-preview.png" alt="TokenGoblin GNOME popover in dark and light themes" width="100%" /><br/>
      <sub>GNOME Shell popover (dark &amp; light) with live limits and agent logos</sub>
    </td>
    <td width="50%" valign="top" align="center">
      <img src="assets/screenshots/calculator.png" alt="TokenGoblin cost calculator and preferences" width="100%" /><br/>
      <sub>Cost calculator &amp; preferences drawer</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="assets/screenshots/topbar-icons-type.png" alt="TokenGoblin top-bar pill modes, agent and model logos, typography, and quota meters" width="100%" /><br/>
  <sub>Top-bar pill formats, agent &amp; model logos, and quota meters</sub>
</p>

## What it does

TokenGoblin (`tokengoblin@local`) runs as a small Python daemon bound to `127.0.0.1:18432`, paired with a native GNOME Shell panel indicator and a browser dashboard served locally.

- **Installed-only live limits:** Reads 5-hour and weekly quotas from `agy usage --json` (Google Antigravity) and local Codex rollout logs (`~/.codex/sessions/**/*.jsonl`). Only agents installed on your machine appear in the limits list, with reset timers and pace cues (`pace ok`, `fast burn`, `near limit`).
- **Top-bar pill modes:** Pick `Compact` (tokens plus inline active-limit icon & percentage), `5h & Weekly Limits (Icons)`, `Tokens`, `Cost`, `Burn Rate`, `Highest Limit %`, `Active Agent`, or `Icon Only`. Follows your GNOME system panel font automatically.
- **Native agent & model icons:** Displays recognizable logos for Antigravity, Claude, Gemini, OpenAI/Codex, Cursor, VS Code, GitHub Copilot, Cline, OpenCode, and OpenTelemetry across the panel, popover, and dashboard.
- **Subscriptions, APIs, or both:** Choose `Both (Subscriptions + API)`, `Subscription only` (disables dollar budgets and keeps the indicator and desktop alerts focused on live limits), or `API pay-as-you-go` in Preferences. Selecting plans such as Google AI Pro, Claude Pro/Max, or ChatGPT Plus/Pro calculates your monthly and daily budgets automatically when enabled.
- **Non-blocking refresh:** External CLI quota lookups run outside the cache lock on a background thread, so `/api/summary` stays responsive and the extension never flashes offline during a refresh.
- **Token and cache tracking:** Splits usage into input, output, cache read, cache write, and reasoning tokens, and reports cache hit rate and estimated savings in USD, INR, or EUR.
- **Local cost calculator:** Estimate per-call, daily, and monthly costs plus cache savings from the local pricing table (including custom overrides).

## Supported agents

| Agent | How it reads usage | Local source |
| --- | --- | --- |
| Google Antigravity (App, IDE, `agy` CLI) | Read-only SQLite WAL + protobuf decoder; `agy usage --json` for limits | `~/.gemini/antigravity*/conversations/*.db`, `brain/**/transcript*.jsonl` |
| Claude Code | Incremental JSONL tail | `~/.claude/projects/**/*.jsonl` |
| Gemini CLI | JSON and JSONL logs | `~/.gemini/tmp/*/chats/*.json`, `~/.gemini/**/*.jsonl` |
| OpenAI Codex CLI / VS Code | Incremental JSONL tail; `payload.rate_limits` for limits | `~/.codex/sessions/**/*.jsonl` |
| VS Code and forks (Cline, Roo, Continue, Copilot) | Extension storage and logs | `~/.config/{Code,Code - Insiders,VSCodium,Cursor,Windsurf}/...` |
| OpenCode, Aider, Goose | JSON and JSONL logs | `~/.local/share/opencode`, `~/.aider.analytics.jsonl`, `~/.local/share/goose` |
| OTel-capable agents | Local OTLP/HTTP receiver | `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:18432` |
| Custom plugins | Drop-in `.json` or `.py` adapter | `~/.config/tokengoblin/adapters/` |
| Closed-source tools | Opt-in local reverse proxy (off by default) | `tokengoblin proxy on` (`127.0.0.1:18433`) |

## Compatibility

- GNOME Shell 45 through 51 on Wayland and X11.
- Python 3.10+ using the standard library only (no `pip` packages).
- `glib-compile-schemas` (`glib2`) and `libsoup3`, both normally preinstalled with GNOME.
- Works with Blur My Shell, Dash to Panel, Open Bar, Tiling Shell, and Just Perfection.

## Install

```bash
git clone https://github.com/aayush010904/tokengoblin.git
cd tokengoblin
./install.sh
```

No `sudo` or `pip` needed. `install.sh` copies:
- The daemon and CLI to `~/.local/share/tokengoblin/app` and `~/.local/bin/tokengoblin`
- The GNOME extension to `~/.local/share/gnome-shell/extensions/tokengoblin@local` and compiles its GSettings schema
- The user service to `~/.config/systemd/user/tokengoblin.service`
- The desktop entry and icon to `~/.local/share/applications/` and `~/.local/share/icons/hicolor/scalable/apps/`

On Wayland, log out and back in once after the first install, then enable the extension:

```bash
gnome-extensions enable tokengoblin@local
tokengoblin doctor
```

To update later:

```bash
git pull
./install.sh
```

## Preferences

Open GNOME extension settings via Extension Manager, the card's **Preferences** button, or:

```bash
gnome-extensions prefs tokengoblin@local
```

Settings are split into four pages:
- **Style & Themes:** Adwaita, Frosted, Slate, or Mono surface; compact, standard, or detailed popover layout; GNOME 47+ accent colors; text contrast and size; popover width.
- **Top Bar & Sections:** Panel placement (`left`, `center`, `right`), order index, display format (including `5h & Weekly Limits (Icons)`), symbolic icon, pill background, section toggles, and desktop notifications.
- **Plan & Budget:** Tracking mode (`Both`, `Subscription only`, `API only`), active subscription plan switches plus optional custom monthly amount, budget enable/auto-derive switches, manual daily/monthly caps, warning/critical thresholds, and limit alert toggle. Syncs directly with `tokengoblind` and the web dashboard.
- **Daemon:** Localhost port (`18432`) and poll interval (`1-60s`).

## Web dashboard

Run `tokengoblin open` or click **Open Dashboard** in the popover to open `http://127.0.0.1:18432`. It includes live limit gauges, a 4-cell summary strip, a stacked timeline chart, a token mix donut, a filterable Agents / Models / Projects table, an 84-day activity heatmap, a cost calculator, CSV/JSON export, and the same mode/subscription/budget Preferences drawer.

## Connecting other agents

OpenTelemetry:

```bash
export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:18432
```

Drop-in adapters: copy [`examples/custom-adapter-example.json`](examples/custom-adapter-example.json) or [`examples/custom_adapter_example.py`](examples/custom_adapter_example.py) into `~/.config/tokengoblin/adapters/`.

Opt-in reverse proxy:

```bash
tokengoblin proxy on
```

Manual logging:

```bash
tokengoblin log --agent my-agent --model gpt-5 --input 1500 --output 400
```

## CLI reference

```bash
tokengoblin doctor                 # Inspect detected paths, live limit sources, and run a scan
tokengoblin status                 # Show daemon health and today's totals
tokengoblin summary --range 7d     # Print breakdown (today | 5h | 24h | 7d | 30d | all)
tokengoblin open                   # Open http://127.0.0.1:18432 in the browser
tokengoblin adapters               # List watchers and custom plugins
tokengoblin proxy on|off|env       # Manage opt-in localhost reverse proxy
tokengoblin export --range 30d --format csv > usage.csv
```

## Privacy

- `tokengoblind` binds only to `127.0.0.1` and sends no telemetry. Outbound network calls happen only if you explicitly enable `tokengoblin proxy on`.
- `~/.local/share/tokengoblin/usage.db` stores numeric token counts, model and agent names, project paths, session IDs, and timestamps. Prompts, replies, source code, and API keys are never stored.
- Antigravity SQLite databases are opened read-only (`?mode=ro` and `PRAGMA query_only = ON`).

## Troubleshooting

Check daemon status and logs:

```bash
systemctl --user status tokengoblin.service
journalctl --user -u tokengoblin.service -n 30 --no-pager
```

Check GNOME Shell extension errors:

```bash
gnome-extensions info tokengoblin@local
journalctl /usr/bin/gnome-shell -n 50 --no-pager | grep -i tokengoblin
```

Run `tokengoblin doctor` if no agents or limits show up.

## Uninstall

```bash
./uninstall.sh
```

Removes the extension, user service, CLI, and desktop entry. Your SQLite database (`~/.local/share/tokengoblin/usage.db`) and config (`~/.config/tokengoblin`) stay intact unless you remove them yourself.

## Development

```bash
python3 -m unittest discover -s tests -v
glib-compile-schemas --strict --dry-run gnome-extension/tokengoblin@local/schemas
node --check daemon/tokengoblin/web/app.js
node --input-type=module --check < gnome-extension/tokengoblin@local/extension.js
node --input-type=module --check < gnome-extension/tokengoblin@local/prefs.js
```

## Contributing

Bug reports, new agent adapters, UI tweaks, and docs improvements are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, test commands, and adapter guidelines.

## License

[MIT](LICENSE)
