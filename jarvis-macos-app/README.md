# EARTH ONE · J.A.R.V.I.S. Native macOS App (Open Source)

A lightweight, pure Swift / SwiftUI native macOS desktop app wrapping the **EARTH ONE** web platform alongside **J.A.R.V.I.S.** live computer-use powered by Apple's native **ScreenCaptureKit (`SCStream`)** and **Accessibility (`AXUIElement`)** APIs.

## Features
- **Full Embedded EARTH ONE App**: Native `WKWebView` with persistent logins, microphone/camera capture support, and native navigation toolbar.
- **Apple ScreenCaptureKit Live Eyes**: Continuous GPU-backed real-time desktop stream (`SCStream`) that automatically excludes its own window so the model sees your screen clearly with the real cursor.
- **Native macOS Control**: Smooth `CGEvent` mouse move/click/drag/scroll, keyboard hotkeys/typing, and `AXUIElement` UI-tree inspection.
- **Floating HUD & Menu Bar Control**: Run commands directly or keep it docked in the macOS menu bar.
- **Supported Actions**: `observe_computer`, `screen_snapshot`, `screen_capture`, `open_app`, `open_url`, `browser_open`, `browser_scroll`, `browser_press_key`, `mac_move`, `mac_click`, `mac_drag`, `mac_scroll`, `mac_type`, `mac_hotkey`, `ax_tree`, `batch_actions`, `wait`.

## Requirements
- macOS 14.0+ (Apple Silicon or Intel)
- Xcode Command Line Tools (`swiftc`)

## Build & Run
```bash
./build.sh
rm -rf /Applications/Jarvis.app
cp -R ~/.one-jarvis/Jarvis.app /Applications/Jarvis.app
open /Applications/Jarvis.app
```

On first launch, grant **Screen Recording** and **Accessibility** permissions in **System Settings → Privacy & Security**.

## License
MIT
