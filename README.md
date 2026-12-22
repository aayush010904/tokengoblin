# ⚡ TokenGoblin

**Watching your AI agents eat your context window.**

A native **GNOME 45–50 (49+ ready)** top-bar token, cost, cache, and quota dashboard built for **Arch Linux / Fedora / Ubuntu** laptops — with full **Blur My Shell** compatibility, zero `pip` dependencies (pure Python 3 stdlib), strict metadata-only local privacy, and universal compatibility across every coding agent.

---

## Highlights
- **Native GNOME Shell Top-Bar Extension (`tokengoblin@local`)** — Works natively on Wayland & X11 with zero AppIndicator dependency.
- **100% Blur My Shell & Multi-Extension Friendly** — Uses transparent native `.panel-button` integration, monochrome `-symbolic.svg` icons, configurable Left/Center/Right panel placement + index, and selectable **Blur My Shell Native / Frosted / Solid** popover surfaces so panel & menu blur shine right through.
- **Full Customization** — Native GTK4/Libadwaita Preferences (`gnome-extensions prefs tokengoblin@local`) + Dashboard Customization drawer: 7 top-bar pill formats, 4 icon styles, 5 accent palettes, dark/light/auto Adwaita theme, comfortable/compact density, toggleable popover sections, USD/INR/EUR currency, budgets, rolling subscription quota windows, and custom model pricing overrides.
- **Multi-Agent + Future-Proof**
  - **Built-in zero-config passive watchers:** Claude Code, Gemini CLI & Antigravity, OpenAI Codex CLI, VS Code & forks (`Code`, `Code - Insiders`, `VSCodium`, `Cursor`, `Windsurf` — Cline, Roo Code, Continue, Copilot, Claude/Gemini ext), OpenCode, Aider, and Goose.
  - **Universal OTLP/HTTP receiver:** `export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:18432`
  - **Drop-in hot-reloaded plugins:** Drop a `.json` or `.py` file in `~/.config/tokengoblin/adapters/` (see `examples/`).
  - **Opt-in local reverse proxy (off by default):** `tokengoblin proxy on` captures exact tokens from any closed-source tool via `ANTHROPIC_BASE_URL` / `OPENAI_BASE_URL` / `GEMINI_API_BASE_URL`.
  - **CLI & JSON webhook:** `tokengoblin log ...` or `POST http://127.0.0.1:18432/api/ingest`.
- **Strict Local Privacy:** Bound strictly to `127.0.0.1`. SQLite stores **only numeric token metadata** — never prompts, chat text, or code.

---

## Quick Setup on Your GNOME Laptop (Arch / Fedora / Ubuntu)

```bash
# 1. Clone the repository
git clone https://github.com/aayush010904/tokengoblin.git
cd tokengoblin

# 2. Run the one-command installer (no sudo, no pip required!)
./install.sh
```

### Wayland First-Time Activation (GNOME 49+)
Because Wayland does not allow live-reloading newly discovered GNOME Shell extensions mid-session:
1. After running `./install.sh`, **log out and log back in once** (or restart your GNOME session).
2. Enable the extension:
   ```bash
   gnome-extensions enable tokengoblin@local
   ```
3. Open Preferences anytime to tune Blur My Shell styling, pill layout, and alerts:
   ```bash
   gnome-extensions prefs tokengoblin@local
   ```

> **Arch Linux note:** `python3`, `glib2` (`glib-compile-schemas`), and `libsoup3` are already part of a standard GNOME desktop.
> **Blur My Shell tip:** Keep **Panel Pill Background = Native Transparent** and **Popover Card Surface = Blur My Shell Native** (both default) for seamless glass blur.

---

## CLI Commands

```bash
tokengoblin status                  # Check daemon health & today's usage
tokengoblin summary --range 7d      # Terminal token/cost breakdown
tokengoblin open                    # Open full Adwaita web dashboard (http://127.0.0.1:18432)
tokengoblin adapters                # Show detected agents & custom plugins
tokengoblin proxy on                # Enable opt-in localhost reverse proxy & print env exports
tokengoblin proxy off               # Disable reverse proxy
tokengoblin log --agent my-bot --model gpt-5 --input 1200 --output 350
tokengoblin export --range 30d --format csv > usage.csv
```

## Uninstall

```bash
./uninstall.sh
```
