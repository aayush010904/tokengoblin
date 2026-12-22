<p align="center">
  <img src="assets/tokengoblin-logo.jpg" alt="TokenGoblin Logo" width="128" style="border-radius: 26px;" />
</p>

<h1 align="center">TokenGoblin</h1>

<p align="center">
  <strong>Watching your AI agents eat your context window.</strong><br/>
  A native GNOME Shell top-bar extension &amp; local analytics dashboard for every AI coding agent.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/GNOME%20Shell-45%20--%2051-4a86cf?style=flat-square&logo=gnome&logoColor=white" alt="GNOME Shell 45-51" />
  <img src="https://img.shields.io/badge/Blur%20My%20Shell-Compatible-2ec27e?style=flat-square" alt="Blur My Shell Compatible" />
  <img src="https://img.shields.io/badge/Python-3.10%2B%20(Stdlib%20Only)-3776ab?style=flat-square&logo=python&logoColor=white" alt="Python Stdlib Only" />
  <img src="https://img.shields.io/badge/Privacy-100%25%20Local%20Metadata%20Only-10b981?style=flat-square" alt="100% Local" />
  <img src="https://img.shields.io/badge/License-MIT-e5a50a?style=flat-square" alt="MIT License" />
</p>

---

## Table of Contents

- [Overview](#overview)
- [Features & UI Style Presets](#features--ui-style-presets)
- [Supported Coding Agents](#supported-coding-agents)
- [GNOME & Extension Compatibility](#gnome--extension-compatibility)
- [Requirements](#requirements)
- [Installation](#installation)
- [Configuration & Customization](#configuration--customization)
- [Connecting Any Other Coding Agent](#connecting-any-other-coding-agent)
- [CLI Reference](#cli-reference)
- [Architecture & Privacy](#architecture--privacy)
- [Troubleshooting](#troubleshooting)
- [Uninstallation](#uninstallation)
- [Development & Testing](#development--testing)
- [License](#license)

---

## Overview

**TokenGoblin** (`tokengoblin@local`) sits natively in your GNOME top bar and gives you real-time visibility into token consumption, prompt-cache savings, burn rate, API-equivalent cost, and rolling subscription quotas across **Google Antigravity**, **Claude Code**, **Gemini CLI**, **OpenAI Codex CLI**, **VS Code & forks**, **OpenCode**, **Aider**, **Goose**, and **any future coding agent**.

It uses a clean **hybrid architecture**:
1. **Native GNOME Shell ESM Extension (`tokengoblin@local`)** — Renders a customizable top-bar pill and high-contrast dropdown card using non-blocking `Soup 3.0` requests (zero compositor lag).
2. **Zero-Dependency Background Daemon (`tokengoblind`)** — Pure Python 3 standard library (`sqlite3`, `http.server`, `threading`), managed by `systemd --user`, bound strictly to `127.0.0.1:18432`.
3. **Full Local Web Dashboard (`http://127.0.0.1:18432`)** — Rich interactive stacked timelines, Token Mix donut ring, 12-week activity heatmap, per-agent / per-model / per-project tables, and CSV/JSON exports with zero external CDN requests.

---

## Features & UI Style Presets

### 4 Selectable UI Style Presets (Both GNOME Card & Web Dashboard)
| Preset | Look & Feel |
| --- | --- |
| **Adwaita Glass** *(default)* | Luminous GNOME frosted glass with subtle gradient hero card — built for **Blur My Shell** |
| **Goblin Neon** | Cyber-emerald & electric-cyan dark HUD with crisp glowing card borders |
| **Nordic Slate** | Calm indigo-slate Nord palette with frost-blue highlights |
| **Minimal Mono** | Razor-sharp high-contrast monochrome with a single accent stripe |

### 3 GNOME Popover Card Layouts
- **Modern Bento** *(default)* — 2-column stat tiles, stacked token split bar + colored chips, per-agent share bars, and budget/quota progress bars.
- **Compact Strip** — Ultra-low-height summary card ideal for 13–14" laptops.
- **Detailed Cockpit** — Shows per-agent cache hit %, reasoning chips, and all rolling quota windows.

### Full Analytics & Alerts
- **Token Breakdown:** Fresh Input, Output, Cache Read, Cache Write, and Reasoning / Thinking tokens, plus live **Prompt Cache Savings % & value**.
- **Hybrid Billing Mode:** Tracks direct API spend alongside Subscription Plan *"API-equivalent value"* and rolling quota windows (Claude 5h, Antigravity/Gemini Daily, Codex 3h).
- **Multi-Currency:** Live **USD (`$`)**, **INR (`₹`)**, and **EUR (`€`)** switcher with editable FX rates.
- **Native GNOME Notifications:** Alerts via `Main.notify` at configurable daily budget thresholds (80% / 100%), rolling quota pressure, and runaway burn-rate spikes.

---

## Supported Coding Agents

| Agent / Tool | Discovery Method | Local Source / Path |
| --- | --- | --- |
| **Google Antigravity** (App, IDE, Insiders, `agy` CLI, ACP) | Read-only SQLite WAL + Protobuf decoder | `~/.gemini/antigravity*/conversations/*.db` & `brain/**/transcript*.jsonl` |
| **Claude Code** | Incremental JSONL tail | `~/.claude/projects/**/*.jsonl` |
| **Gemini CLI** | Chat JSON & JSONL logs | `~/.gemini/tmp/*/chats/*.json` & `~/.gemini/**/*.jsonl` |
| **OpenAI Codex CLI** | Incremental JSONL tail | `~/.codex/sessions/**/*.jsonl` |
| **VS Code & Forks** (Cline, Roo Code, Kilo, Continue, Copilot, Claude/Gemini ext) | `globalStorage`, `.continue`, & extension host logs | `~/.config/{Code,Code - Insiders,VSCodium,Cursor,Windsurf}/...` |
| **OpenCode / Aider / Goose** | Message JSON & JSONL logs | `~/.local/share/opencode`, `~/.aider.analytics.jsonl`, `~/.local/share/goose` |
| **Any OTel-capable Agent** | Built-in OTLP/HTTP receiver | `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:18432` |
| **Any Custom / Future Agent** | Drop-in `.json` or `.py` plugin | `~/.config/tokengoblin/adapters/` |
| **Any Closed-Source Agent** | Opt-in local reverse proxy *(off by default)* | `tokengoblin proxy on` (`127.0.0.1:18433`) |

---

## GNOME & Extension Compatibility

| Component / Extension | Status | Notes |
| --- | --- | --- |
| **GNOME Shell 45 – 51** | Supported | Native ESM, `Clutter.Orientation.VERTICAL` (GNOME 51 ready), synchronous `disable()` |
| **Wayland & X11** | Supported | Native panel indicator — no AppIndicator / StatusNotifierItem extension required |
| **Blur My Shell** | Fully Compatible | Transparent `.panel-button`, symbolic `-symbolic.svg` icons, `PopupMenuSection` mounting, and selectable `Blur My Shell Native / Frosted / Solid` card surfaces |
| **Tiling Shell / Dash to Panel / Open Bar / Just Perfection** | Compatible | Uses standard `Main.panel.addToStatusArea` with configurable Left/Center/Right panel box & index |

---

## Requirements

- **GNOME Shell** `45`, `46`, `47`, `48`, `49`, `50`, or `51`
- **Python 3.10+** (standard library only — **zero `pip` packages**, zero PEP 668 issues on Arch/Fedora)
- `glib-compile-schemas` (`glib2`, preinstalled on GNOME desktops)
- `libsoup3` (preinstalled with GNOME Shell 45+)

---

## Installation

### From Git (Arch Linux, Fedora, Ubuntu, Debian)

```bash
git clone https://github.com/aayush010904/tokengoblin.git
cd tokengoblin
./install.sh
```

No `sudo` and no `pip` required. `install.sh` installs:
- Daemon & CLI (`~/.local/bin/tokengoblin`, `~/.local/share/tokengoblin/app`)
- GNOME Shell extension (`~/.local/share/gnome-shell/extensions/tokengoblin@local`) and compiles its GSettings schema
- `systemd --user` service (`~/.config/systemd/user/tokengoblin.service`)
- Desktop launcher & icon (`~/.local/share/applications/tokengoblin.desktop`)

### First-Time Activation on Wayland (GNOME 45–51)
Because Wayland does not hot-discover newly added extensions mid-session:
1. After `./install.sh`, **log out and log back in once**.
2. Enable **TokenGoblin** in **Extension Manager** or via CLI:
   ```bash
   gnome-extensions enable tokengoblin@local
   ```
3. Verify your agents are detected:
   ```bash
   tokengoblin doctor
   ```

### Updating
```bash
cd tokengoblin
git pull
./install.sh
```
Then log out and back in once to reload updated GNOME Shell extension files.

---

## Configuration & Customization

### GNOME Extension Preferences (GTK4 / Libadwaita)
Open via **Extension Manager** (gear icon), clicking **Customize** in the TokenGoblin card, or running:
```bash
gnome-extensions prefs tokengoblin@local
```
- **Style & Themes:** UI Style Preset (`Adwaita Glass`, `Goblin Neon`, `Nordic Slate`, `Minimal Mono`), Card Layout (`Modern Bento`, `Compact Strip`, `Detailed Cockpit`), 6 Accent Palettes, Text Contrast (`Crisp White`, `High Contrast`, `Crisp Dark`), Font Scale (`Small` to `Extra Large`), Blur My Shell Surface Mode, Popover Width (`320–540px`).
- **Top Bar & Sections:** Panel Area (`Left / Center / Right`) + Order Index, 7 Top-Bar Pill Formats, 4 Symbolic Icons, Panel Pill Style (`Native Transparent`, `Frosted Glass`, `Accent Tinted`), individual card section toggles, and native desktop alert toggles.
- **Daemon:** Localhost port (`18432`) and refresh interval (`1–60s`).

### Full Web Dashboard Customization
Click **Open Full Dashboard** (or run `tokengoblin open`) to switch UI presets, Dark/Light/Auto theme, accents, corner radius, ambient glow, currency (`USD / INR / EUR`), daily/monthly budgets, spike guard thresholds, and custom model pricing overrides.

---

## Connecting Any Other Coding Agent

1. **OpenTelemetry (Zero-code):**
   ```bash
   export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:18432
   ```
2. **Drop-In Adapter Plugin (Hot-reloaded, zero compile):**
   Copy [`examples/custom-adapter-example.json`](examples/custom-adapter-example.json) or [`examples/custom_adapter_example.py`](examples/custom_adapter_example.py) into `~/.config/tokengoblin/adapters/`.
3. **Opt-In Local Reverse Proxy (Captures any closed-source tool):**
   ```bash
   tokengoblin proxy on
   # Export the printed ANTHROPIC_BASE_URL / OPENAI_BASE_URL / GEMINI_API_BASE_URL in your shell
   ```
4. **CLI or JSON Webhook:**
   ```bash
   tokengoblin log --agent my-agent --model gpt-5 --input 1500 --output 400
   ```

---

## CLI Reference

```bash
tokengoblin doctor                 # Inspect detected Antigravity/IDE/CLI paths & run a test scan
tokengoblin status                 # Show daemon health, today's totals, and proxy state
tokengoblin summary --range 7d     # Print terminal breakdown (today | 5h | 24h | 7d | 30d | all)
tokengoblin open                   # Open http://127.0.0.1:18432 in your default browser
tokengoblin adapters               # List built-in watchers and loaded user plugins
tokengoblin proxy on|off|env       # Manage opt-in localhost reverse proxy
tokengoblin export --range 30d --format csv > usage.csv
```

---

## Architecture & Privacy

- **100% Local-Only:** `tokengoblind` binds strictly to `127.0.0.1` (`localhost`). Zero telemetry, zero cloud sync, zero outbound requests (except upstream forwarding when you explicitly turn on the opt-in proxy).
- **Metadata-Only SQLite:** `~/.local/share/tokengoblin/usage.db` stores only numeric token counts, model/agent names, workspace paths, session IDs, and timestamps. **Prompt text, assistant replies, source code, and API keys are never stored.**
- **Non-Contention Antigravity Access:** Antigravity SQLite ledgers are opened strictly read-only (`?mode=ro` + `PRAGMA query_only = ON`) so active coding sessions are never locked.

---

## Troubleshooting

- **No coding agents shown / Antigravity not appearing:**
  Run `tokengoblin doctor` to see every detected directory, database count, and scan result. Restart the daemon with `systemctl --user restart tokengoblin.service`.
- **Extension fails to load or shows an error in Extension Manager:**
  ```bash
  gnome-extensions info tokengoblin@local
  journalctl /usr/bin/gnome-shell -n 50 --no-pager | grep -i tokengoblin
  ```
- **Extension says Daemon Offline:**
  ```bash
  systemctl --user status tokengoblin.service
  journalctl --user -u tokengoblin.service -n 30 --no-pager
  ```

---

## Uninstallation

```bash
./uninstall.sh
```
This disables and removes the GNOME extension, `systemd --user` service, CLI, and desktop entry while preserving your usage database (`~/.local/share/tokengoblin/usage.db`) and config (`~/.config/tokengoblin`) unless you delete them manually.

---

## Development & Testing

```bash
# Run full Python unit & integration tests (watchers, Antigravity protobuf, OTLP, proxy, API)
python3 -m unittest discover -s tests -v

# Validate GNOME GSettings schema strictly
glib-compile-schemas --strict --dry-run gnome-extension/tokengoblin@local/schemas

# Validate ESM syntax of extension.js & prefs.js
node --experimental-vm-modules -e "const fs=require('fs'), vm=require('vm'); for (const f of ['gnome-extension/tokengoblin@local/extension.js','gnome-extension/tokengoblin@local/prefs.js']) { new vm.SourceTextModule(fs.readFileSync(f,'utf8'), {identifier:f}); console.log('OK:', f); }"
```

---

## License

Licensed under the [MIT License](LICENSE).
