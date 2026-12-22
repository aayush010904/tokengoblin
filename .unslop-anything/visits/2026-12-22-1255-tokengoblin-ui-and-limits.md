Dr. Unslopovich's diagnosis (after treatment)
Verdict: Removed the neon presets, glass blur, glowing dots, and fake token caps; both the GNOME popover and web dashboard now lead with real limits in flat Adwaita style.
Stack: GNOME Shell 45–51 ESM extension (St / GTK4 / Libadwaita) + Python stdlib localhost daemon + vanilla HTML/CSS/JS web dashboard.
Reviewed: GNOME extension popover (`extension.js`, `stylesheet.css`, `prefs.js`), web dashboard (`index.html`, `app.js`), and limits backend (`limits.py`, `config.py`, `db.py`, `collector.py`, `server.py`). Code-only review (no running browser/GNOME Shell compositor screenshot captured in this sandbox).
Score: ~21/24 Discharged  Task path 4 · Truth 4 · Native fit ~3 · States ~3 · Access ~3 · Specificity 4
Performance: Not profiled. Static improvements applied: non-blocking background refresh for `agy usage --json` (never blocks `/api/summary`), tail-only scanning for Codex rollout JSONL logs, removed `backdrop-filter` blur layers, replaced `transition: all` and animated `width` with named properties and `transform: scaleX(...)`.

Changes by screen
- Backend limits (`daemon/tokengoblin/limits.py`, `config.py`, `db.py`, `collector.py`, `server.py`, `__main__.py`):
  - Replaced hardcoded dummy rolling caps (`claude_5h`: 250K, `gemini_daily`: 500K, `codex_3h`: 150K) with real sources:
    - Antigravity (Gemini + Claude/GPT 5h & weekly) via official `agy usage --json` (fallback `agy -p "/usage" --output-format json`), cached asynchronously (60s TTL).
    - OpenAI Codex (5h & weekly) read-only from newest `payload.rate_limits` snapshot in `~/.codex/sessions/**/*.jsonl` (respecting `CODEX_HOME`), resetting expired windows.
  - Added `GET /api/limits` and `force_limits=True` on `POST /api/scan`.
  - Updated `tokengoblin doctor` to print live limit provider status.
- GNOME Shell extension (`extension.js`, `stylesheet.css`, `prefs.js`, `gschema.xml`):
  - Native Adwaita / Quick Settings boxed-list design, default GNOME Blue (`#3584e4`), symbolic refresh icon (`view-refresh-symbolic`), zero neon glow.
  - Live limits moved to the top section with remaining %, used %, and reset countdown; honest unavailable rows when `agy` or Codex logs are absent.
  - Added keyboard focus styles (`:focus`), `accessible_name` on icon buttons, and full GNOME 47+ accent palette.
  - Removed marketing buzzwords from `prefs.js` copy.
- Web dashboard (`index.html`, `app.js`):
  - Replaced floating neon header + preset switcher bar with sticky Libadwaita HeaderBar and flat Light/Dark/System neutral surfaces.
  - Limits and budgets moved above usage summary; loading state uses `—` instead of hardcoded `0%`/`$0.00`.
  - Added `:focus-visible` outlines, `prefers-reduced-motion: reduce`, `aria-pressed` on segmented buttons, `role="progressbar"` on bars, keyboard-focusable timeline bars, Escape-to-close Preferences drawer with focus return, explicit `<label for="...">` bindings, and honest offline recovery banner.

Removed wiring (intentional, agreed with user)
- `onerror this.src` on logo `<img>` (`index.html`) — header now renders `/logo.svg` directly.
- `daemon-dot` (`index.html`) — replaced with text-labeled `#daemon-pill` chip.
- `style-pills` and `top-accents` (`index.html`) — moved into Preferences drawer to keep the main dashboard calm and focused on limits and usage.

Waived
- `status-dot` in `gnome-extension/tokengoblin@local/stylesheet.css`: kept solely on the panel status indicator and active agent rows, always paired with text state and accessible name.

Self-check
1. Cover the logo: Leads with real Antigravity/Codex 5h & weekly limits, token mix, cache savings, and local watchers — unmistakably TokenGoblin.
2. Neighbor test: Uses Adwaita boxed-list groups with real remaining-quota + reset rows directly above API-equivalent value and cache hit metrics, not generic SaaS KPI cards.
3. Containers: Dropped nested bento tiles inside hero cards, removed the preset switcher strip, consolidated 4 separate KPI cards into 1 hairline-divided strip, collapsed connection snippets into `<details>`.
4. Colors: Neutral Adwaita surfaces everywhere; GNOME Blue (`#3584e4`) for accent, semantic yellow/red only at threshold warnings, token series colors only in charts.
5. Dots: Panel dot reflects real daemon/limit state alongside text label (`Offline` / normal); active row dots carry `accessible_name: 'Active'`.
6. Task: Refresh, range switch, limits, and Preferences are all top-level, keyboard-reachable with visible focus rings.
7. Detector: 0 hits after inline waiver comment on `.tg-status-dot`. `record.js --check` accounts for all 4 intentional removals above.
8. Fresh look: Sub-agent screenshot review not run because live GNOME Shell / browser screenshots are unavailable inside this sandbox.
9. Not checked: Live rendering in GNOME Shell compositor (45–51), live `agy usage --json` output on host (not on sandbox PATH), 375/768/1280/1920 browser screenshots, and runtime performance profiling. Also 2 HTTP integration tests hit sandbox loopback proxy HTTP 400 (pre-existing before edits).

Task path 2 -> 4
Truth 1 -> 4
Native fit ~2 -> ~3
States ~2 -> ~3
Access ~1 -> ~3
Specificity 2 -> 4
