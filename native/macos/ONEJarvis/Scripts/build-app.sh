#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_OUT="${1:-$ROOT_DIR/build/ONE JARVIS.app}"
SIGN_ID="${ONE_JARVIS_SIGN_IDENTITY:--}"
MOD_DIR="$ROOT_DIR/build/modules"

mkdir -p "$MOD_DIR"
rm -rf "$APP_OUT"
mkdir -p "$APP_OUT/Contents/MacOS" "$APP_OUT/Contents/Resources"

CORE_SOURCES=()
while IFS= read -r f; do CORE_SOURCES+=("$f"); done < <(find "$ROOT_DIR/Sources/ONEJarvisCore" -name "*.swift" | sort)

APP_SOURCES=()
while IFS= read -r f; do APP_SOURCES+=("$f"); done < <(find "$ROOT_DIR/Sources/ONEJarvisApp" -name "*.swift" | sort)

FRAMEWORKS=(
  -framework SwiftUI
  -framework AppKit
  -framework ApplicationServices
  -framework ScreenCaptureKit
  -framework CoreGraphics
  -framework CoreMedia
  -framework CoreVideo
  -framework CoreImage
  -framework ImageIO
  -framework UniformTypeIdentifiers
  -framework AVFoundation
  -framework Speech
  -framework Network
  -framework UserNotifications
  -framework Carbon
  -framework CryptoKit
  -framework PDFKit
  -framework Vision
)

echo "▸ Compiling modular ONEJarvisCore library (${#CORE_SOURCES[@]} Swift files)..."
/usr/bin/swiftc -O \
  -parse-as-library \
  -target arm64-apple-macosx14.0 \
  -module-name ONEJarvisCore \
  -emit-module \
  -emit-module-path "$MOD_DIR/ONEJarvisCore.swiftmodule" \
  -emit-library \
  -o "$MOD_DIR/libONEJarvisCore.dylib" \
  -Xlinker -install_name -Xlinker "@executable_path/../Frameworks/libONEJarvisCore.dylib" \
  "${FRAMEWORKS[@]}" \
  "${CORE_SOURCES[@]}"

echo "▸ Compiling ONEJarvisApp executable (${#APP_SOURCES[@]} Swift files) linked against ONEJarvisCore..."
mkdir -p "$APP_OUT/Contents/Frameworks"
cp "$MOD_DIR/libONEJarvisCore.dylib" "$APP_OUT/Contents/Frameworks/libONEJarvisCore.dylib"

/usr/bin/swiftc -O \
  -parse-as-library \
  -target arm64-apple-macosx14.0 \
  -I "$MOD_DIR" \
  -L "$MOD_DIR" \
  -lONEJarvisCore \
  "${FRAMEWORKS[@]}" \
  "${APP_SOURCES[@]}" \
  -o "$APP_OUT/Contents/MacOS/ONEJarvis"

chmod +x "$APP_OUT/Contents/MacOS/ONEJarvis"
cp "$ROOT_DIR/Config/Info.plist" "$APP_OUT/Contents/Info.plist"

if [ -f "$ROOT_DIR/Resources/AppIcon.icns" ]; then
  cp "$ROOT_DIR/Resources/AppIcon.icns" "$APP_OUT/Contents/Resources/AppIcon.icns"
fi

echo "▸ Code signing ONE JARVIS.app with entitlements ($SIGN_ID)..."
codesign --force --sign "$SIGN_ID" "$APP_OUT/Contents/Frameworks/libONEJarvisCore.dylib"
codesign --force --deep --entitlements "$ROOT_DIR/Config/ONEJarvis.entitlements" --sign "$SIGN_ID" "$APP_OUT"
codesign --verify --deep --strict "$APP_OUT"

echo "✓ Built & strictly verified modular native macOS app: $APP_OUT"
