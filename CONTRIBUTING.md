# Contributing to TokenGoblin

Contributions are welcome, from bug fixes and new agent adapters to UI tweaks and docs.

## Local setup

Clone the repo and run the installer once to symlink or copy the daemon, extension, and systemd user service:

```bash
git clone https://github.com/aayush010904/tokengoblin.git
cd tokengoblin
./install.sh
tokengoblin doctor
```

On Wayland, log out and back in after the first install so GNOME Shell loads the extension. After editing files, re-run `./install.sh` to copy your changes into `~/.local/`.

## Checks before opening a PR

Run the test suite and syntax checks from the repo root:

```bash
python3 -m unittest discover -s tests -v
glib-compile-schemas --strict --dry-run gnome-extension/tokengoblin@local/schemas
node --check daemon/tokengoblin/web/app.js
node --input-type=module --check < gnome-extension/tokengoblin@local/extension.js
node --input-type=module --check < gnome-extension/tokengoblin@local/prefs.js
```

If you change anything inside `gnome-extension/tokengoblin@local/`, test it against your GNOME Shell session and check `journalctl /usr/bin/gnome-shell -n 50 --no-pager | grep -i tokengoblin` for errors.

## Project guidelines

- **Python standard library only.** Keep `daemon/` on Python 3.10+ stdlib with no third-party `pip` dependencies.
- **Local and read-only by default.** Bind services to `127.0.0.1` only. Open external agent databases in read-only mode (`?mode=ro` and `PRAGMA query_only = ON`).
- **Never store sensitive content.** TokenGoblin logs numeric token counts, model and agent names, project paths, session IDs, and timestamps. Do not store prompts, replies, source code, or API keys.
- **GNOME Shell compatibility.** Keep extension changes compatible with GNOME Shell 45 through 51 on Wayland and X11.
- **Do not crash the collector.** Watcher errors should fail gracefully inside `Collector.scan_once()` so a malformed third-party log never stops polling for other agents.
- **Commit messages.** Use Conventional Commits (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`).

## Adding a new agent adapter

You have two options:

1. **Drop-in plugin (no repo changes needed):** Copy `examples/custom-adapter-example.json` or `examples/custom_adapter_example.py` into `~/.config/tokengoblin/adapters/`.
2. **Built-in watcher:**
   - Add a new module under `daemon/tokengoblin/adapters/` subclassing `BaseWatcher` from `daemon/tokengoblin/adapters/base.py`.
   - Reuse the helpers in `base.py` (`iter_new_lines`, `make_dedup_key`, `parse_timestamp`, `resolve_project_name`) so scanning stays incremental and deduplicated.
   - Export the watcher from `daemon/tokengoblin/adapters/__init__.py` and register it in `Collector.__init__` in `daemon/tokengoblin/collector.py`.
   - Add unit tests in `tests/test_tokengoblin.py` using temporary fixtures (no real user logs).
   - Add a row for the agent to the **Supported agents** table in `README.md`.

## Adding a live limit source

Live 5-hour and weekly quota lookups live in `daemon/tokengoblin/limits.py`. External CLI calls must run outside the cache lock so `/api/summary` stays non-blocking.

## Reporting bugs

Open a GitHub issue with:

- GNOME Shell version and session type (Wayland or X11)
- Python version
- Output of `tokengoblin doctor`
- Relevant lines from `journalctl --user -u tokengoblin.service -n 30 --no-pager` or `journalctl /usr/bin/gnome-shell -n 50 --no-pager | grep -i tokengoblin`

Redact any personal paths or usernames before posting.

## Pull requests

1. Create a branch from `main`.
2. Keep changes focused on one fix or feature.
3. Add or update tests when changing daemon, adapter, or pricing behavior.
4. Run the checks listed above and mention what you tested in the PR description.
5. By contributing, you agree that your contributions will be licensed under the [MIT License](LICENSE).
