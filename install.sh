#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_SHARE="${XDG_DATA_HOME:-$HOME/.local/share}/tokengoblin"
BIN_DIR="$HOME/.local/bin"
EXT_UUID="tokengoblin@local"
EXT_DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/${EXT_UUID}"
SYSTEMD_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
DESKTOP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICON_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps"
ADAPTERS_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/tokengoblin/adapters"

echo "⚡ Installing TokenGoblin..."

# 1. Verify Python 3 (stdlib-only — zero pip packages required!)
if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 is required." >&2
  exit 1
fi

# 2. Install Python daemon + web UI + assets
mkdir -p "$APP_SHARE/app" "$BIN_DIR" "$ADAPTERS_DIR" "$DESKTOP_DIR" "$ICON_DIR"
rm -rf "$APP_SHARE/app/daemon" "$APP_SHARE/app/assets"
cp -r "$SCRIPT_DIR/daemon" "$APP_SHARE/app/daemon"
cp -r "$SCRIPT_DIR/assets" "$APP_SHARE/app/assets"

cat > "$BIN_DIR/tokengoblin" <<EOF
#!/usr/bin/env bash
export PYTHONPATH="${APP_SHARE}/app/daemon\${PYTHONPATH:+:\$PYTHONPATH}"
exec python3 -m tokengoblin "\$@"
EOF
chmod +x "$BIN_DIR/tokengoblin"

# Install icon & desktop launcher
cp "$SCRIPT_DIR/assets/tokengoblin.svg" "$ICON_DIR/tokengoblin.svg"
cp "$SCRIPT_DIR/desktop/tokengoblin.desktop" "$DESKTOP_DIR/tokengoblin.desktop"

# 3. Install GNOME Shell Extension (GNOME 45–50 ESM, Blur My Shell compatible)
mkdir -p "$EXT_DEST"
cp -r "$SCRIPT_DIR/gnome-extension/${EXT_UUID}/." "$EXT_DEST/"

if command -v glib-compile-schemas >/dev/null 2>&1; then
  glib-compile-schemas "$EXT_DEST/schemas"
  echo "  ✓ Compiled GSettings schema"
else
  echo "  ! Warning: glib-compile-schemas not found. Install glib2 and run:"
  echo "    glib-compile-schemas \"$EXT_DEST/schemas\""
fi

# 4. Install & enable systemd --user daemon
mkdir -p "$SYSTEMD_DIR"
cp "$SCRIPT_DIR/systemd/tokengoblin.service" "$SYSTEMD_DIR/tokengoblin.service"

if command -v systemctl >/dev/null 2>&1 && systemctl --user status >/dev/null 2>&1; then
  systemctl --user daemon-reload
  systemctl --user enable --now tokengoblin.service
  systemctl --user restart tokengoblin.service
  echo "  ✓ Started/restarted tokengoblin.service (systemd --user)"
else
  echo "  ! systemd --user session not active right now. Start manually later with:"
  echo "    systemctl --user enable --now tokengoblin.service"
fi

# 5. Try enabling GNOME Shell extension if running inside a GNOME session
if command -v gnome-extensions >/dev/null 2>&1; then
  if gnome-extensions enable "$EXT_UUID" >/dev/null 2>&1; then
    echo "  ✓ Enabled GNOME extension ($EXT_UUID)"
  else
    echo "  • Extension installed to $EXT_DEST"
    echo "    On Wayland, log out & log back in once, then run:"
    echo "    gnome-extensions enable $EXT_UUID"
  fi
fi

echo ""
echo "🎉 TokenGoblin is installed!"
echo "   Dashboard:  http://127.0.0.1:18432  (or run: tokengoblin open)"
echo "   CLI check:  tokengoblin status"
echo "   Prefs UI:   gnome-extensions prefs $EXT_UUID"
echo "   Plugins:    $ADAPTERS_DIR"
if [[ ":$PATH:" != *":$BIN_DIR:"* ]]; then
  echo ""
  echo "   Tip: Add ~/.local/bin to your PATH if 'tokengoblin' is not found:"
  echo "   export PATH=\"\$HOME/.local/bin:\$PATH\""
fi
