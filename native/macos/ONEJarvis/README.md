# ONE JARVIS — Native macOS Application

**ONE JARVIS** is a standalone, genuine Apple-native macOS desktop application built with **Swift 6, SwiftUI, AppKit, ScreenCaptureKit, ApplicationServices (Accessibility), CoreGraphics, AVFoundation, Speech, Network, and UserNotifications** — with **zero WebKit / Electron wrappers**.

## 1. Modular Architecture (`native/macos/ONEJarvis`)

- **App Layer (`Sources/ONEJarvisApp/`)**: `ONEJarvisApp`, `AppLifecycle`, `MainWindow`
- **Agent Intelligence (`Sources/ONEJarvisCore/Agent/`)**: `AgentRuntime`, `IntentEngine`, `TaskPlanner`, `TaskExecutionEngine`, `VerificationEngine`
- **Real Mac Control (`Sources/ONEJarvisCore/Control/`)**: `ComputerControlService`, `ScreenObservationService`, `AccessibilityService`, `BrowserControlService`, `KeyboardControlService`, `MouseControlService`, `ApplicationDiscoveryService`, `WindowManagementService`
- **Voice, Persistence, Networking & Safety**: `VoiceInteractionService`, `MemoryService`, `SkillRegistry`, `TaskPersistence`, `ConnectionManager`, `PermissionManager`, `DiagnosticLogger`
- **Xcode Project & SwiftPM**: `ONEJarvis.xcodeproj`, `Package.swift`, `Config/Info.plist`, `Config/ONEJarvis.entitlements`

## 2. Build, Sign & Package Locally

```bash
cd native/macos/ONEJarvis
chmod +x Scripts/build-app.sh Scripts/build-dmg.sh

# Run Swift unit & integration tests
swift test

# Build & sign native ONE JARVIS.app
./Scripts/build-app.sh "./build/ONE JARVIS.app"

# Package installable DMG
./Scripts/build-dmg.sh "./build/ONE JARVIS.app" "./build/ONE-JARVIS-macOS.dmg"
```

> **Signing Configuration**: By default `build-app.sh` signs locally with ad-hoc (`-`) and `Config/ONEJarvis.entitlements`. For Developer ID distribution and notarization, set `ONE_JARVIS_SIGN_IDENTITY="Developer ID Application: <Your Team>"` and notarize via `xcrun notarytool`.

## 3. Installation Instructions

1. Double-click `ONE-JARVIS-macOS.dmg`.
2. Drag **ONE JARVIS.app** into **Applications**.
3. Launch **ONE JARVIS** from `/Applications` or Spotlight.
4. Open the **Permissions** sidebar tab inside ONE JARVIS to authorize:
   - **Accessibility** (UI inspection & authorized mouse/keyboard actions)
   - **Screen Recording** (ScreenCaptureKit live visual observation & verification)
   - **Automation** (Apple Events coordination with Safari/Chrome/Finder/Notes)
   - **Microphone & Speech Recognition** (native streaming voice commands)

## 4. Background Execution & Update Strategy

- **Lifecycle Reality**: macOS permits continuous background task orchestration while ONE JARVIS is running (even with the main window closed via the Menu Bar item), and automatically persists unfinished tasks to `~/.one-jarvis/native-tasks/tasks.json` so they restore cleanly as `Paused` after an application restart. macOS does not guarantee unrestricted execution after full app termination.
- **Update Strategy**: Recommended distribution via signed + notarized DMG / Sparkle 2 appcast feed pointing to GitHub Releases or ONE release endpoints, preserving `~/.one-jarvis/` user data across upgrades.
- **Diagnostic Logging**: Sanitized logs write to Apple Unified Logging (`com.earthone.onejarvis.macos`) and `~/.one-jarvis/logs/one-jarvis-native.log` (permissions `0600`) with automatic redaction of Bearer tokens, API keys, passwords, and private keys.
