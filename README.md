<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.svg" />
    <img alt="TokenGoblin — Local AI coding agent token and limit monitor for GNOME Shell" src="docs/assets/banner-dark.svg" width="100%" />
  </picture>
</p>

<p align="center">
  <strong>See how much AI quota you have left, how many tokens your coding agents are using, and how much prompt caching saves — all on your own machine.</strong>
</p>

<p align="center">
  <a href="#what-it-does">What It Does</a> ·
  <a href="#preview">Preview</a> ·
  <a href="#60-second-quick-start">Quick Start</a> ·
  <a href="#how-it-works-under-the-hood">Architecture</a> ·
  <a href="#reference--deep-dives">Reference</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/GNOME%20Shell-45%20--%2051-4b7ec2?style=flat-square&labelColor=181a1e&logo=gnome&logoColor=white" alt="GNOME Shell 45-51" />
  <img src="https://img.shields.io/badge/Python-3.10%2B%20stdlib-3a8d99?style=flat-square&labelColor=181a1e&logo=python&logoColor=white" alt="Python 3.10+ stdlib" />
  <img src="https://img.shields.io/badge/Local%20Only-127.0.0.1-34d399?style=flat-square&labelColor=181a1e" alt="Local only 127.0.0.1" />
  <img src="https://img.shields.io/badge/License-MIT-c99538?style=flat-square&labelColor=181a1e" alt="MIT license" />
</p>

---

## Preview

<p align="center">
  <img src="assets/screenshots/overview.png" alt="TokenGoblin overview showing the local web dashboard, GNOME Shell popovers, and agent icons" width="100%" />
</p>

<details>
<summary>More screenshots — dashboard, GNOME popover, top-bar pills, and cost calculator</summary>
<br/>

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
      <sub>Local cost calculator &amp; preferences drawer</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="assets/screenshots/topbar-icons-type.png" alt="TokenGoblin top-bar pill modes, agent and model logos, and quota meters" width="100%" /><br/>
  <sub>Top-bar pill formats, agent &amp; model logos, and quota meters</sub>
</p>

</details>

---

## What It Does

AI coding tools spread usage across separate apps, CLI logs, and subscription windows. TokenGoblin pulls them together locally so you never get surprised by a rate limit or runaway API bill.

- **Know when limits are running low:** Live 5-hour and weekly quota bars change color dynamically based on percentage remaining (green → amber → orange → red), with reset countdowns and burn-pace cues.
- **Keep your GNOME top bar clean:** Pick a compact pill, live 5h/weekly limit icons, token count, cost, burn rate, or minimal icon. Theme follows GNOME **System**, **Dark**, or **Light** automatically and stays legible over Blur My Shell.
- **Inspect any day in one click:** Open the local web dashboard to browse a 12-week activity heatmap — click any day or use the `‹` / `›` arrows on the bar graph to inspect that day's hourly token breakdown.
- **Track subscriptions, API spend, or both:** Run in `Both`, `Subscription only` (limits without dollar caps), or `API pay-as-you-go` mode. View cache hit rates, savings in USD/INR/EUR, and estimate costs offline with the built-in calculator.
- **Zero cloud accounts or telemetry:** Everything runs strictly on `127.0.0.1:18432`. Only numeric counts, timestamps, and model/agent names are stored — never prompts, replies, source code, or API keys.

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'primaryColor': '#1f2228', 'primaryTextColor': '#f2f3f5', 'primaryBorderColor': '#3a8d99', 'lineColor': '#34d399', 'secondaryColor': '#181a1e', 'tertiaryColor': '#111214'}}}%%
flowchart LR
  A["Your AI Coding Tools<br/>(Antigravity, Claude, Codex, Gemini, VS Code)"] --> B["TokenGoblin Local Collector<br/>(Reads local logs on your machine)"]
  B --> C["GNOME Top Bar &amp; Popover<br/>(Live quota bars &amp; alerts)"]
  B --> D["Local Web Dashboard<br/>(Hourly charts, heatmap &amp; calculator)"]
```

---

## 60-Second Quick Start

**Prerequisites:** GNOME Shell 45–51, Python 3.10+ (standard library only — no `pip` packages), `glib-compile-schemas` (`glib2`), and `libsoup3`.

```bash
git clone https://github.com/aayush010904/tokengoblin.git
cd tokengoblin
./install.sh
```

`install.sh` requires no `sudo` and installs the daemon (`~/.local/share/tokengoblin/app`), CLI (`~/.local/bin/tokengoblin`), systemd user service, and GNOME Shell extension (`tokengoblin@local`).

> [!NOTE]
> On **Wayland**, log out and back in once after the first install so GNOME Shell loads the new extension, then enable it:

```bash
gnome-extensions enable tokengoblin@local
tokengoblin doctor
```

Open the local dashboard anytime with `tokengoblin open` (or click **Open Dashboard** in the popover) at `http://127.0.0.1:18432`.

To update later:

```bash
git pull && ./install.sh
```

---

## How It Works Under the Hood

`tokengoblind` is a lightweight Python daemon bound strictly to `127.0.0.1:18432`. It tails local agent logs incrementally, polls installed subscription limit sources on a background thread (so `/api/summary` never blocks), and writes deduplicated usage events into SQLite WAL. Both the GNOME Shell extension (`Soup 3.0`) and the vanilla JS dashboard talk to the same local HTTP API.

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'primaryColor': '#1f2228', 'primaryTextColor': '#f2f3f5', 'primaryBorderColor': '#4b7ec2', 'lineColor': '#3a8d99', 'secondaryColor': '#181a1e', 'tertiaryColor': '#111214'}}}%%
flowchart TB
  subgraph Sources["Local Sources"]
    W["File &amp; SQLite Watchers<br/>(Antigravity, Claude, Codex, Gemini, VS Code, etc.)"]
    L["Live Limit Probes<br/>(agy usage --json, Codex rollout logs)"]
    O["OTLP/HTTP &amp; Plugins<br/>(/v1/metrics, /v1/logs, adapters/)"]
    P["Opt-in Reverse Proxy<br/>(127.0.0.1:18433, off by default)"]
  end

  subgraph Daemon["tokengoblind (127.0.0.1:18432)"]
    COL["Collector &amp; Alert Engine"]
    DB["SQLite WAL<br/>(~/.local/share/tokengoblin/usage.db)"]
    API["HTTP API &amp; Static Server"]
  end

  subgraph Clients["Local Clients"]
    EXT["GNOME Shell Extension<br/>(extension.js + prefs.js)"]
    WEB["Web Dashboard<br/>(index.html + app.js)"]
    CLI["tokengoblin CLI"]
  end

  W --> COL
  L --> COL
  O --> API
  P --> COL
  COL --> DB
  API <--> DB
  API --> EXT
  API --> WEB
  API --> CLI
```

### Repository Layout

```text
tokengoblin/
├── daemon/tokengoblin/          # Python stdlib daemon, CLI, SQLite store, and HTTP server
│   ├── adapters/                # Built-in watchers (Antigravity, Claude, Codex, Gemini, VS Code, OTLP)
│   ├── web/                     # Local web dashboard (index.html, app.js)
│   ├── collector.py             # Background scanner & alert evaluation
│   ├── db.py                    # SQLite WAL aggregations, per-date timeline, 84-day heatmap
│   ├── limits.py                # Live 5h/weekly subscription quota probes
│   ├── pricing.py               # Local model pricing & cache-savings calculator
│   ├── proxy.py                 # Opt-in local reverse proxy
│   └── server.py                # Loopback HTTP API & OTLP receiver
├── gnome-extension/tokengoblin@local/
│   ├── extension.js             # Panel pill, live popover, system color-scheme watcher
│   ├── prefs.js                 # Libadwaita Preferences (Appearance, Top Bar, Plan & Budget, Daemon)
│   ├── stylesheet.css           # Dark/light styles & dynamic quota bar palette
│   ├── icons/                   # Bare SVG agent & panel icons
│   └── schemas/                 # GSettings XML schema
├── examples/                    # Sample custom JSON and Python adapter plugins
├── systemd/                     # User service unit (tokengoblin.service)
├── tests/                       # Unit & integration test suite
├── install.sh / uninstall.sh    # User-space installer & uninstaller
└── docs/assets/                 # Adaptive light/dark SVG banners
```

---

## Reference & Deep Dives

<details>
<summary><strong>Supported AI agents &amp; local data sources</strong></summary>
<br/>

| Agent | How TokenGoblin reads usage | Local source |
| --- | --- | --- |
| Google Antigravity (App, IDE, `agy` CLI) | Read-only SQLite WAL + protobuf decoder; `agy usage --json` for limits | `~/.gemini/antigravity*/conversations/*.db`, `brain/**/transcript*.jsonl` |
| Claude Code | Incremental JSONL tail | `~/.claude/projects/**/*.jsonl` |
| Gemini CLI | JSON and JSONL logs | `~/.gemini/tmp/*/chats/*.json`, `~/.gemini/**/*.jsonl` |
| OpenAI Codex CLI / VS Code | Incremental JSONL tail; `payload.rate_limits` for limits | `~/.codex/sessions/**/*.jsonl` |
| VS Code &amp; forks (Cline, Roo, Continue, Copilot) | Extension storage and logs | `~/.config/{Code,Code - Insiders,VSCodium,Cursor,Windsurf}/...` |
| OpenCode, Aider, Goose | JSON and JSONL logs | `~/.local/share/opencode`, `~/.aider.analytics.jsonl`, `~/.local/share/goose` |
| OTel-capable agents | Local OTLP/HTTP receiver | `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:18432` |
| Custom plugins | Drop-in `.json` or `.py` adapter | `~/.config/tokengoblin/adapters/` |
| Closed-source tools | Opt-in local reverse proxy (off by default) | `tokengoblin proxy on` (`127.0.0.1:18433`) |

</details>

<details>
<summary><strong>Preferences &amp; GNOME theming</strong></summary>
<br/>

Open preferences from the popover's **Preferences** button, Extension Manager, or `gnome-extensions prefs tokengoblin@local`:

- **Appearance:** Theme (**System**, **Dark**, or **Light** — follows `org.gnome.desktop.interface color-scheme` automatically in System mode), layout density (`Standard`, `Compact`, `Detailed`), font scale, popover width, and compact padding.
- **Top Bar &amp; Sections:** Panel area (`left`, `center`, `right`), order index, pill display format (`Compact`, `5h & Weekly Limits`, `Tokens`, `Cost`, `Burn Rate`, `Highest Limit %`, `Active Agent`, `Icon Only`), symbolic icon, pill background, popover section toggles, and desktop notifications.
- **Plan &amp; Budget:** Tracking mode (`Both`, `Subscription only`, `API pay-as-you-go`), active subscription plan toggles + optional custom monthly plan, dollar budget auto-derivation or manual daily/monthly caps, warning/critical thresholds, and live limit alerts. Syncs directly with `tokengoblind` and the web dashboard.
- **Daemon:** Localhost port (`18432`) and refresh interval (`1–60s`).

Compatible with Blur My Shell, Dash to Panel, Open Bar, Tiling Shell, and Just Perfection.

</details>

<details>
<summary><strong>CLI commands &amp; HTTP API endpoints</strong></summary>
<br/>

**CLI**

```bash
tokengoblin doctor                 # Inspect detected paths, live limit sources, and run a scan
tokengoblin status                 # Show daemon health and today's totals
tokengoblin summary --range 7d     # Print breakdown (today | 5h | 24h | 7d | 30d | all)
tokengoblin open                   # Open http://127.0.0.1:18432 in the browser
tokengoblin adapters               # List watchers and custom plugins
tokengoblin proxy on|off|env       # Manage opt-in localhost reverse proxy
tokengoblin log --agent my-agent --model gpt-5 --input 1500 --output 400
tokengoblin export --range 30d --format csv > usage.csv
```

**Local HTTP API (`http://127.0.0.1:18432`)**

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/health` | `GET` | Daemon uptime, version, detected watchers, proxy status |
| `/api/summary?range=today` | `GET` | Totals, burn rate, budgets, live limits, by-agent/model/project |
| `/api/timeline?range=today` | `GET` | Stacked timeline buckets (`?date=YYYY-MM-DD` for any specific day's hourly breakdown) |
| `/api/heatmap?days=84` | `GET` | Daily activity cells for the clickable 12-week heatmap |
| `/api/limits?refresh=1` | `GET` | Live subscription limit buckets |
| `/api/config` | `GET` / `POST` | Read or patch `config.json` (mode, plans, budgets, theme) |
| `/api/scan` | `POST` | Trigger immediate watcher scan and async limit refresh |
| `/api/ingest`, `/v1/metrics`, `/v1/logs` | `POST` | Direct JSON ingestion and OpenTelemetry OTLP/HTTP endpoints |
| `/api/export?range=30d&format=csv` | `GET` | Download raw usage history as CSV or JSON |

</details>

<details>
<summary><strong>Connecting custom agents (OTLP, plugins, proxy)</strong></summary>
<br/>

- **OpenTelemetry:**
  ```bash
  export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:18432
  ```
- **Drop-in adapters:** Copy [`examples/custom-adapter-example.json`](examples/custom-adapter-example.json) or [`examples/custom_adapter_example.py`](examples/custom_adapter_example.py) into `~/.config/tokengoblin/adapters/`.
- **Opt-in reverse proxy:** Run `tokengoblin proxy on` to start the localhost proxy on `127.0.0.1:18433` and print matching base-URL environment variables.

</details>

<details>
<summary><strong>Privacy, development, troubleshooting &amp; uninstall</strong></summary>
<br/>

**Privacy**
- `tokengoblind` binds only to `127.0.0.1` and sends zero telemetry. Outbound network calls happen only if you explicitly enable `tokengoblin proxy on`.
- `~/.local/share/tokengoblin/usage.db` stores only numeric token counts, model/agent names, project paths, session IDs, and timestamps. Antigravity SQLite databases are opened read-only (`?mode=ro` and `PRAGMA query_only = ON`).

**Development &amp; verification**

```bash
python3 -m unittest discover -s tests -v
glib-compile-schemas --strict --dry-run gnome-extension/tokengoblin@local/schemas
node --check daemon/tokengoblin/web/app.js
node --input-type=module --check < gnome-extension/tokengoblin@local/extension.js
node --input-type=module --check < gnome-extension/tokengoblin@local/prefs.js
```

**Troubleshooting**

```bash
systemctl --user status tokengoblin.service
journalctl --user -u tokengoblin.service -n 30 --no-pager
gnome-extensions info tokengoblin@local
journalctl /usr/bin/gnome-shell -n 50 --no-pager | grep -i tokengoblin
```

**Uninstall**

```bash
./uninstall.sh
```

Removes the extension, user service, CLI, and desktop entry while keeping `~/.local/share/tokengoblin/usage.db` and `~/.config/tokengoblin` intact unless you remove them manually.

</details>

---

## Contributing & License

Bug reports, new agent adapters, UI improvements, and docs fixes are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

Released under the [MIT License](LICENSE).
