#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
ONE_JARVIS_DIR="$REPO_ROOT/native/macos/ONEJarvis"
APP_OUT="${1:-$HOME/.one-jarvis/Jarvis.app}"
MOD_DIR="/tmp/earthone_onejarvis_core_mod_$$"

rm -rf "$APP_OUT" "$MOD_DIR"
mkdir -p "$APP_OUT/Contents/MacOS" "$APP_OUT/Contents/Resources" "$APP_OUT/Contents/Frameworks" "$MOD_DIR"

if [ -f "$SCRIPT_DIR/Resources/AppIcon.icns" ]; then cp "$SCRIPT_DIR/Resources/AppIcon.icns" "$APP_OUT/Contents/Resources/AppIcon.icns"; fi
if [ -f "$SCRIPT_DIR/Resources/logo.svg" ]; then cp "$SCRIPT_DIR/Resources/logo.svg" "$APP_OUT/Contents/Resources/logo.svg"; fi
if [ -f "$SCRIPT_DIR/Resources/horse_halftone_atlas.bin" ]; then cp "$SCRIPT_DIR/Resources/horse_halftone_atlas.bin" "$APP_OUT/Contents/Resources/horse_halftone_atlas.bin"; fi
if [ -f "$SCRIPT_DIR/Resources/horse_cinema.mp4" ]; then cp "$SCRIPT_DIR/Resources/horse_cinema.mp4" "$APP_OUT/Contents/Resources/horse_cinema.mp4"; fi
if [ -f "$SCRIPT_DIR/Resources/white_horse_photo.jpg" ]; then cp "$SCRIPT_DIR/Resources/white_horse_photo.jpg" "$APP_OUT/Contents/Resources/white_horse_photo.jpg"; fi
if [ -f "$SCRIPT_DIR/Resources/offline_core_lexicon.json" ]; then cp "$SCRIPT_DIR/Resources/offline_core_lexicon.json" "$APP_OUT/Contents/Resources/offline_core_lexicon.json"; fi

cat << 'PLIST' > "$APP_OUT/Contents/Info.plist"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>Jarvis</string>
  <key>CFBundleIdentifier</key>
  <string>com.earthone.jarvis.app</string>
  <key>CFBundleName</key>
  <string>EARTH ONE</string>
  <key>CFBundleDisplayName</key>
  <string>EARTH ONE</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>94.0.0</string>
  <key>CFBundleVersion</key>
  <string>9400</string>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSUserNotificationAlertStyle</key>
  <string>alert</string>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key>
      <string>com.earthone.jarvis.deeplink</string>
      <key>CFBundleURLSchemes</key>
      <array>
        <string>earthone</string>
        <string>earthone-jarvis</string>
      </array>
    </dict>
  </array>
  <key>NSScreenCaptureUsageDescription</key>
  <string>J.A.R.V.I.S. 需要使用苹果原生 ScreenCaptureKit 实时观看屏幕以协助您操作电脑。</string>
  <key>NSAccessibilityUsageDescription</key>
  <string>J.A.R.V.I.S. 需要辅助功能权限来读取窗口控件并帮您操控鼠标和键盘。</string>
  <key>NSMicrophoneUsageDescription</key>
  <string>EARTH ONE 需要麦克风权限用于实时语音伴读与对话。</string>
  <key>NSSpeechRecognitionUsageDescription</key>
  <string>EARTH ONE 需要苹果原生语音识别权限，支持图书馆免动手语音提问与 Siri 联动。</string>
  <key>NSCameraUsageDescription</key>
  <string>EARTH ONE 需要摄像头权限用于可选的实时视觉互动。</string>
  <key>NSAppleEventsUsageDescription</key>
  <string>J.A.R.V.I.S. 需要 Apple Events 自动化权限，以便在您授权后安全地切换和控制目标 macOS 应用。</string>
</dict>
</plist>
PLIST

echo "▶ Compiling ONEJarvisCore (Phase 1-3 Autonomous Engine)..."
CORE_SOURCES=()
while IFS= read -r f; do
  CORE_SOURCES+=("$f")
done < <(find "$ONE_JARVIS_DIR/Sources/ONEJarvisCore" -name '*.swift' | sort)

/usr/bin/swiftc -O \
  -target arm64-apple-macosx14.0 \
  -emit-library -emit-module \
  -module-name ONEJarvisCore \
  -emit-module-path "$MOD_DIR/ONEJarvisCore.swiftmodule" \
  -Xlinker -install_name -Xlinker "@executable_path/../Frameworks/libONEJarvisCore.dylib" \
  -framework AppKit \
  -framework ScreenCaptureKit \
  -framework ApplicationServices \
  -framework CoreGraphics \
  -framework CoreVideo \
  -framework CoreMedia \
  -framework CoreImage \
  -framework AVFoundation \
  -framework CoreAudio \
  -framework AudioToolbox \
  -framework Speech \
  -framework Network \
  -framework UserNotifications \
  -framework CryptoKit \
  -framework Vision \
  -framework PDFKit \
  "${CORE_SOURCES[@]}" \
  -o "$APP_OUT/Contents/Frameworks/libONEJarvisCore.dylib"

echo "▶ Compiling EARTH ONE v94.0.0 Hyper-Nexus Pinnacle × ONE Native Intelligence Engine App..."
/usr/bin/swiftc -O \
  -target arm64-apple-macosx14.0 \
  -parse-as-library \
  -I "$MOD_DIR" \
  -L "$APP_OUT/Contents/Frameworks" \
  -lONEJarvisCore \
  -Xlinker -rpath -Xlinker "@executable_path/../Frameworks" \
  -framework SwiftUI \
  -framework AppKit \
  -framework AVFoundation \
  -framework Speech \
  -framework AppIntents \
  -framework PDFKit \
  -framework Vision \
  -framework NaturalLanguage \
  -framework IOKit \
  -framework SceneKit \
  -Xlinker -weak_framework -Xlinker ImagePlayground \
  -framework Security \
  -framework ScreenCaptureKit \
  -framework CoreMedia \
  -framework CoreVideo \
  -framework CoreImage \
  -framework ImageIO \
  -framework UniformTypeIdentifiers \
  -framework ApplicationServices \
  -framework Carbon \
  -framework CryptoKit \
  -framework Network \
  -framework UserNotifications \
  "$SCRIPT_DIR/MacControl.swift" \
  "$SCRIPT_DIR/ScreenEyes.swift" \
  "$SCRIPT_DIR/EarthOneKeychainStore.swift" \
  "$SCRIPT_DIR/EarthOneNativeModels.swift" \
  "$SCRIPT_DIR/EarthOneOllamaClient.swift" \
  "$SCRIPT_DIR/EarthOneDirectFreeAIRouter.swift" \
  "$SCRIPT_DIR/EarthOneSovereignVault.swift" \
  "$SCRIPT_DIR/EarthOneSovereignFrontierEngine.swift" \
  "$SCRIPT_DIR/EarthOneRollsRoyceBrain.swift" \
  "$SCRIPT_DIR/EarthOneHyperNexusEngine.swift" \
  "$SCRIPT_DIR/EarthOneSpotlightAndClipboard.swift" \
  "$SCRIPT_DIR/EarthOneHumanVoice.swift" \
  "$SCRIPT_DIR/JarvisMusicEngine.swift" \
  "$SCRIPT_DIR/EarthOneSiriIntents.swift" \
  "$SCRIPT_DIR/JarvisAlwaysOnWakeEngine.swift" \
  "$SCRIPT_DIR/EarthOneLibraryModule.swift" \
  "$SCRIPT_DIR/EarthOneLibraryEngines.swift" \
  "$SCRIPT_DIR/EarthOneLibraryOCRAndProse.swift" \
  "$SCRIPT_DIR/EarthOneLibraryRoyalReading.swift" \
  "$SCRIPT_DIR/EarthOneLibraryPinnacleEngine.swift" \
  "$SCRIPT_DIR/EarthOneLibraryTrilingualEssence.swift" \
  "$SCRIPT_DIR/EarthOneLibraryWholeBookAndPDF.swift" \
  "$SCRIPT_DIR/EarthOneWorkbenchAndSkills.swift" \
  "$SCRIPT_DIR/EarthOnePhotorealisticStudio.swift" \
  "$SCRIPT_DIR/EarthOneAIHubRichPanels.swift" \
  "$SCRIPT_DIR/EarthOneAIHubModule.swift" \
  "$SCRIPT_DIR/EarthOneInterpreterExtras.swift" \
  "$SCRIPT_DIR/EarthOneInterpreterModule.swift" \
  "$SCRIPT_DIR/EarthOneLanguageExtras.swift" \
  "$SCRIPT_DIR/EarthOneLanguageCenterModule.swift" \
  "$SCRIPT_DIR/EarthOneLanguageHubPanels.swift" \
  "$SCRIPT_DIR/EarthOneLiveVoiceTutor.swift" \
  "$SCRIPT_DIR/JarvisIndependentBrain.swift" \
  "$SCRIPT_DIR/JarvisControlEngine.swift" \
  "$SCRIPT_DIR/JarvisRuntimeAndMemory.swift" \
  "$SCRIPT_DIR/JarvisSkydiveArchitecture.swift" \
  "$SCRIPT_DIR/JarvisNexusModule.swift" \
  "$SCRIPT_DIR/JarvisDualVoiceAndIsland.swift" \
  "$SCRIPT_DIR/EarthOneCinemaBackdrop.swift" \
  "$SCRIPT_DIR/EarthOneNativeUI.swift" \
  "$SCRIPT_DIR/JarvisUnifiedRuntime.swift" \
  "$SCRIPT_DIR/RelayAndApp.swift" \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker "$APP_OUT/Contents/Info.plist" \
  -o "$APP_OUT/Contents/MacOS/Jarvis"

SIGN_ID="${CODESIGN_IDENTITY:-}"
if [ -z "$SIGN_ID" ]; then
  SIGN_ID="$(security find-identity -v -p codesigning 2>/dev/null | grep -E "Developer ID Application|Apple Development" | head -n 1 | sed -E 's/.*"([^"]+)".*/\1/' || true)"
fi
SIGN_FLAGS=(--force)
if [ -n "$SIGN_ID" ]; then
  echo "▶ Signing bundle with certificate: $SIGN_ID"
  if [[ "$SIGN_ID" == Developer\ ID\ Application* ]]; then
    SIGN_FLAGS+=(--options runtime --timestamp)
  fi
else
  SIGN_ID="-"
  echo "⚠ No Developer ID / Apple Development cert found; falling back to ad-hoc sign (TCC permissions reset across rebuilds). Set CODESIGN_IDENTITY to preserve TCC grants."
fi
codesign "${SIGN_FLAGS[@]}" --sign "$SIGN_ID" "$APP_OUT/Contents/Frameworks/libONEJarvisCore.dylib"
codesign "${SIGN_FLAGS[@]}" --entitlements "$SCRIPT_DIR/Entitlements.plist" --sign "$SIGN_ID" "$APP_OUT"
rm -rf "$MOD_DIR"
echo "✓ Built unified native macOS app (EARTH ONE v94.0.0 Hyper-Nexus Pinnacle × macOS 27 Zero-Miss Click Engine) at: $APP_OUT"
