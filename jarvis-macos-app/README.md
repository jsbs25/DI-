# EARTH ONE · J.A.R.V.I.S. Native macOS App (Open Source)

纯 Swift / SwiftUI 打造的 **EARTH ONE** 原生 macOS 桌面客户端，内置完整网站 + **J.A.R.V.I.S.** 苹果原生 **`ScreenCaptureKit`（`SCStream`）** 实时桌面视频流眼睛 + `AXUIElement` / `CGEvent` 键鼠操控。

A lightweight, pure Swift / SwiftUI native macOS desktop app wrapping the **EARTH ONE** web platform alongside **J.A.R.V.I.S.** live computer-use powered by Apple's native **ScreenCaptureKit (`SCStream`)** and **Accessibility (`AXUIElement`)** APIs.

## Core Capabilities
- **Full Embedded EARTH ONE Desktop App**: Native `WKWebView` with persistent cookies/logins, auto-granted microphone/camera permissions for voice sessions, JS dialogs, and native toolbar (`Back / Forward / Reload / Home / Open in Browser`).
- **Apple ScreenCaptureKit Live Eyes (`SCStream`)**: Continuous GPU-backed real-time desktop video stream that excludes its own window automatically so the model sees your screen clearly with the real cursor.
- **Native macOS Control (`CGEvent` + `AXUIElement`)**: Smooth cursor movement, click/double-click/right-click, drag, scroll, hotkeys, clipboard-safe typing, app launch/raise, and UI accessibility tree inspection.
- **Dual Window Mode + Menu Bar Extra**: Full main website window + compact floating Skydive-style HUD (`Control + Space` toggle or menu bar eye icon).
- **Automated CI Releases**: GitHub Actions (`.github/workflows/build-macos-app.yml`) builds and uploads both `.zip` and `.dmg` macOS installers on every push to `main`.

## Requirements
- macOS 14.0+ (Apple Silicon or Intel)
- Xcode Command Line Tools (`swiftc`) to build from source

## Build Locally (1 Command)
```bash
./build.sh
./build-dmg.sh
```

To install locally:
```bash
rm -rf /Applications/Jarvis.app
cp -R ~/.one-jarvis/Jarvis.app /Applications/Jarvis.app
open /Applications/Jarvis.app
```

## Permissions Note (macOS TCC)
Grant **Screen Recording** and **Accessibility** permissions once in **System Settings → Privacy & Security**.
If you recompile locally with ad-hoc signing (`codesign --sign -`), macOS binds permissions to the binary CDHash; reset stale entries with:
```bash
tccutil reset ScreenCapture com.earthone.jarvis.app
tccutil reset Accessibility com.earthone.jarvis.app
```

## Supported Computer-Use Actions
`observe_computer`, `screen_snapshot`, `screen_capture`, `check_app`, `open_app`, `open_url`, `browser_open`, `browser_scroll`, `browser_press_key`, `mac_move`, `mac_click`, `mac_drag`, `mac_scroll`, `mac_type`, `mac_hotkey`, `ax_tree`, `batch_actions`, `wait`

## License
MIT
