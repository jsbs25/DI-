# ONE Device Agent — macOS first adapter

## Requirements

- macOS
- Node.js 24 or newer
- The existing ONE/JARVIS Mac daemon installed and reachable at `127.0.0.1:18791`
- A logged-in ONE account that can open `/one-device-agent.html` and create a one-time pairing code

## Install

1. Download and extract the macOS package.
2. Open `install.command` (right-click → Open if macOS Gatekeeper asks).
3. Open ONE's device page, create a pairing code, and paste it into the installer.
4. The installer stores the new device credential in macOS Keychain and creates a per-user LaunchAgent.

The installer does not overwrite `~/.one-jarvis/daemon.mjs`, the existing bridge token, its receipt journal, Chrome profile, or any other user data. It is an additive adapter. It checks the existing daemon before pairing.

## First adapter capabilities

The first allowlist is intentionally limited to app presence checks, app launch, ordinary web navigation/search, bounded system diagnostics and file-name search. Screen observation is declared limited until macOS permission detection is integrated. Browser mutation, mouse/keyboard input, shell, AppleScript and message sending are not exposed as executable commands by this first adapter; high-risk or critical capabilities remain gated.

The companion uses encrypted local receipts. The encryption key is derived from the device credential stored in Keychain. Routine logs do not include the credential, screen contents, browser contents or file paths.

## Uninstall

The current preview has no automatic destructive uninstaller. To stop the background agent, run:

```bash
launchctl bootout "gui/$(id -u)/com.earthone.one-device-agent"
```

This stops the companion only; it does not uninstall or alter the existing JARVIS Mac daemon.
