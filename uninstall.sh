#!/usr/bin/env bash
set -euo pipefail

APP_SHARE="${XDG_DATA_HOME:-$HOME/.local/share}/tokengoblin"
BIN_DIR="$HOME/.local/bin"
EXT_UUID="tokengoblin@local"
EXT_DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/${EXT_UUID}"
SYSTEMD_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
DESKTOP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICON_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps"

echo "Uninstalling TokenGoblin..."

if command -v gnome-extensions >/dev/null 2>&1; then
  gnome-extensions disable "$EXT_UUID" >/dev/null 2>&1 || true
fi

if command -v systemctl >/dev/null 2>&1; then
  systemctl --user disable --now tokengoblin.service >/dev/null 2>&1 || true
fi

rm -rf "$EXT_DEST"
rm -rf "$APP_SHARE/app"
rm -f "$BIN_DIR/tokengoblin"
rm -f "$SYSTEMD_DIR/tokengoblin.service"
rm -f "$DESKTOP_DIR/tokengoblin.desktop"
rm -f "$ICON_DIR/tokengoblin.svg"

if command -v systemctl >/dev/null 2>&1; then
  systemctl --user daemon-reload >/dev/null 2>&1 || true
fi

echo "✓ TokenGoblin removed."
echo "  Note: Your local usage history ($APP_SHARE/usage.db) and config (~/.config/tokengoblin) were kept."
echo "  Delete them manually if you want a full wipe."
