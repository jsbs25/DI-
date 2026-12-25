#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_SRC="${1:-$ROOT_DIR/build/ONE JARVIS.app}"
DMG_OUT="${2:-$ROOT_DIR/build/ONE-JARVIS-macOS.dmg}"

if [ ! -d "$APP_SRC" ]; then
  "$ROOT_DIR/Scripts/build-app.sh" "$APP_SRC"
fi

STAGE_DIR="$(mktemp -d /tmp/one_jarvis_dmg.XXXXXX)"
trap 'rm -rf "$STAGE_DIR"' EXIT

cp -R "$APP_SRC" "$STAGE_DIR/ONE JARVIS.app"
ln -s /Applications "$STAGE_DIR/Applications"

mkdir -p "$(dirname "$DMG_OUT")"
rm -f "$DMG_OUT"
hdiutil create -volname "ONE JARVIS" -srcfolder "$STAGE_DIR" -ov -format UDZO "$DMG_OUT"

echo "✓ Packaged installable DMG: $DMG_OUT"
