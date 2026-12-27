#!/usr/bin/env bash
set -euo pipefail

APP_SRC="${1:-$HOME/.one-jarvis/Jarvis.app}"
DMG_OUT="${2:-$HOME/.one-jarvis/EARTH-ONE-JARVIS-macOS.dmg}"
STAGE_DIR="$(mktemp -d /tmp/earthone_dmg.XXXXXX)"

trap 'rm -rf "$STAGE_DIR"' EXIT

cp -R "$APP_SRC" "$STAGE_DIR/"
ln -s /Applications "$STAGE_DIR/Applications"

rm -f "$DMG_OUT"
hdiutil create -volname "EARTH ONE · J.A.R.V.I.S." -srcfolder "$STAGE_DIR" -ov -format UDZO "$DMG_OUT"
echo "✓ Built DMG installer at: $DMG_OUT"

if [ -n "${NOTARY_PROFILE:-}" ]; then
  echo "▶ Submitting DMG for Apple notarization (profile: $NOTARY_PROFILE)..."
  xcrun notarytool submit "$DMG_OUT" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG_OUT"
  echo "✓ Notarized and stapled: $DMG_OUT"
fi
