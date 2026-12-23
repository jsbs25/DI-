# ONE Device Agent

## Product goal

ONE Device Agent is the installable companion that makes a user's own devices callable by ONE. The website remains the command center; every installed companion is a separately paired device node with its own capabilities, permissions, online state and execution receipts.

The architecture is model-independent. A model proposes intent and a plan, but it does not grant permissions, execute arbitrary shell text, or declare an action successful. The Device Agent enforces the local capability contract and returns evidence. ONE's verifier decides whether the overall goal is complete.

## Existing foundation

The repository already contains several partial device surfaces:

- `jarvis-desktop/daemon.mjs`: the real macOS daemon, including screen observation, browser control, app launch and native desktop actions.
- `server/ai/jarvisDesktopRelay.ts`: the existing outbound WSS relay and same-origin website endpoints for the paired Mac.
- `src/services/jarvis/localDesktopBridge.ts`: the website client for that relay.
- `src/services/jarvis/mobileDeviceBridge.ts`: limited mobile URL-scheme and browser handoffs.
- `android/` and Capacitor: an Android wrapper for ONE.
- `electron/`: an Electron desktop shell source tree.

These pieces are not yet one device fleet. The current Mac relay uses a single live connection per derived bridge channel, so it is not a durable registry for multiple independently named devices. This project must preserve the real Mac daemon and migrate it as an adapter, not replace it with a weaker browser-only implementation.

## Target architecture

```text
ONE website / Jarvis / Sovereign Core
               |
       Device Control Gateway
   identity · pairing · policy · tasks
               |
     Device Registry + Event Journal
               |
        outbound WSS transport
       /        |         \\
   macOS     Android    Windows/Linux
   Node        Node        Node
       \\        |         /
       capability adapters
               |
       OS permissions + receipts
```

Each device has a stable random `deviceId`, an account owner assigned by the server during pairing, a platform/class, a version and a capability manifest. The agent never chooses or self-asserts the account owner. The server must support several online and offline device records for the same account.

The shared TypeScript contract is in `packages/one-device-agent/src/protocol.ts`; the guarded dispatcher is in `packages/one-device-agent/src/dispatcher.ts`.

## Security and execution invariants

1. Pairing uses a short-lived, single-use code or QR challenge. Persist only a verifier/hash on the server. Never put a durable device bearer token in a URL, query string, browser history or logs.
2. Each device receives a distinct credential stored in the platform secure store (macOS Keychain, Windows Credential Manager/DPAPI, Linux Secret Service where available, Android Keystore, iOS Keychain).
3. Connections are outbound TLS WebSockets. The agent does not expose an unauthenticated inbound port to the Internet.
4. Website commands identify a registered capability, not arbitrary shell text or JavaScript. Platform adapters validate arguments again locally.
5. Local OS permission state is authoritative. A website toggle cannot grant macOS Accessibility/Screen Recording, Android Accessibility/notification access, or any other OS permission.
6. High-risk actions require a short-lived, server-signed approval scoped to the exact device, task, command and capability. Critical actions are blocked by the generic dispatcher and require a separate, narrowly designed workflow.
7. Every command has an expiry and idempotency key. The device returns a bounded receipt. Production agents must use an encrypted durable receipt store so restart/replay cannot duplicate side effects.
8. `completed_verified` is emitted only after a separate post-action verifier confirms evidence. An action method returning `ok: true` is not proof of success.
9. Screen captures, message contents, file contents and other private data are not written to routine logs. Data access is scoped to the requesting owner and task.
10. Devices can be paused, disconnected and revoked independently. Revoking one device must not revoke or expose another device's data.

The generic dispatcher blocks denied permissions, expired commands, unapproved high-risk commands and generic critical actions. The macOS preview uses an AES-256-GCM encrypted local receipt cache keyed from the credential stored in macOS Keychain. The in-memory receipt store remains for tests/development only. The gateway deliberately downgrades remote agent "verified" claims until server-side independent verification exists.

## Platform reality

| Platform | Installable surface | Safe capability scope |
| --- | --- | --- |
| macOS | Menu-bar app / signed helper built around the existing daemon | With explicit Accessibility and Screen Recording grants: screen observation, mouse/keyboard, app/browser actions, scoped files and notifications. |
| Windows | Dedicated desktop companion | Browser automation, app/window control and scoped files through Windows-specific adapters and user-granted permissions. |
| Linux | Desktop companion | Browser and supported desktop automation, limited by desktop environment and session permissions. |
| Android | Native APK companion, alongside the existing ONE app | App intents, selected files/media, notifications and optional Accessibility actions after explicit enablement. Background execution follows Android lifecycle and battery policies. |
| iPhone / iPad | Native companion/PWA with Shortcuts and App Intents | App-scoped actions, approved Shortcuts, URL schemes and share-sheet flows. iOS/iPadOS does not allow a third-party app unrestricted system-wide mouse/keyboard control. |

"Fully callable" means Jarvis can discover and invoke every capability that the installed platform exposes and the owner grants—not that an app can bypass the operating system's security model.

## Delivery stages

### Stage 1 — shared contract (implemented in this branch)

- Cross-platform identity, capability, command, approval and receipt types.
- Local dispatcher with expiry, permission, idempotency and independent-verification gates.
- Contract tests, including high-risk approval failure and duplicate command replay.

### Stage 2 — multi-device gateway (initial slice implemented in this branch)

- Authenticated one-time pairing challenge creation with five-minute expiry.
- Per-device credential hashes, capability manifests, heartbeat and revocation records in the existing AI SQLite database.
- Owner-scoped listing/revocation and command dispatch API.
- Separate outbound WSS endpoint /ws/one-device-agent; existing /ws/jarvis-desktop is unchanged.
- Safe-action fallback is connected to Jarvis's durable computer-use engine: the legacy Mac relay remains first priority; only when it is offline can Jarvis route a supported action to a matching, online device owned by the task user.
- The fallback selects only a declared capability ID (for the Mac preview, mac.<action>), applies owner scoping, risk and permission checks, and returns the device receipt to the existing task ledger.
- Tests cover single-use pairing, expiry, owner separation and revocation.
- High/critical commands are blocked until a separate per-command approval flow is implemented.

### Stage 3 — macOS preview adapter (implemented, not yet deployed)

- Additive Node.js companion that reuses the existing real Mac daemon through loopback HTTP.
- Keeps device credentials in macOS Keychain and receipts in an encrypted local cache.
- Creates a per-user LaunchAgent and reconnects to ONE over outbound WSS.
- Preview allowlist: app check, app launch, ordinary web navigation/search, diagnostics and file-name search. It does not expose unrestricted mouse/keyboard, shell, AppleScript, messaging or browser mutation through this new gateway.
- An unsigned preview ZIP/installer is built by GitHub Actions. It is not a signed/notarized public release and is not yet installable against production until this branch is reviewed, merged and deployed.
- The existing JARVIS Mac daemon remains untouched; the new companion does not grant Accessibility or Screen Recording automatically.

### Stage 4 — mobile and other desktop adapters

**Android preview adapter is now implemented in this branch:**
- Capacitor native plugin starts/stops and reports the status of a native foreground service.
- The service pairs over outbound WSS, keeps its per-device credential encrypted by Android Keystore and stores encrypted idempotency receipts.
- Initial capabilities: exact installed-app lookup, app launch request, HTTP/HTTPS browser navigation, web search and basic device information.
- It does not provide screen capture, global touch/keyboard control, Accessibility automation or notification reading in this preview.
- Background execution remains subject to Android foreground-service, battery and OS lifecycle rules; it is not an unlimited always-on system controller.
- A debug APK was successfully built and uploaded as a GitHub Actions artifact. No physical Android phone/tablet pairing E2E has been performed yet.

**Remaining platform work:**
- Windows/Linux: dedicated signed desktop companions and native automation adapters using user-granted permissions.
- iOS/iPadOS: App Intents, Shortcuts, share-sheet and app-scoped actions. iOS/iPadOS does not expose unrestricted third-party system-wide mouse/keyboard control.

### Stage 5 — releases and device control panel

- Versioned GitHub Releases: macOS `.dmg`, Windows installer, Linux `.AppImage` or package, Android `.apk`; iOS distribution requires Apple signing and distribution configuration.
- ONE device page for pairing QR/code, capability inspection, permission health, last seen, task history, pause and revoke.
- Upgrade signatures, rollback, health checks and compatibility tests before release promotion.

## Current status

This branch contains the shared contract, the first authenticated multi-device gateway slice, a Jarvis safe-action fallback, the device management page, a macOS companion preview and an Android native companion preview APK. The macOS ZIP and Android APK were generated by GitHub Actions and their archive contents were checked. The Android build includes the native plugin/service classes in DEX. These are preview/debug packages, not signed/notarized public production releases.

The pairing page and server gateway are not live on the production website until this branch is reviewed, merged and deployed. No physical Mac or Android device pairing/command E2E has been completed from this development session. Windows/Linux companions have not yet been built. iOS/iPadOS remains limited to App Intents, Shortcuts, share-sheet and app-scoped integrations. Every platform must publish only capabilities it really implements and the owner has granted.
