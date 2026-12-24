# ONE Jarvis — Open Computer Use adapter

## Purpose

This adds an **optional local macOS execution provider** to the existing Jarvis desktop relay. The existing native Mac helper remains the default and fallback. The cloud planner can request the new `computer_use` action, but the local daemon will only invoke a fixed allowlist of Open Computer Use tools.

The adapter is deliberately opt-in: it does not download, install, or update third-party binaries automatically.

## Local setup (Mac)

Install the upstream MIT-licensed runtime:

```bash
npm install -g @opensymph/open-computer-use
ocu doctor
```

In macOS Privacy & Security, grant the required Accessibility and Screen Recording permissions to the application/terminal context that launches the runtime. Re-run `ocu doctor` and confirm both permissions are available.

If Jarvis is launched as a background service with a restricted PATH, set `JARVIS_COMPUTER_USE_BIN` to the absolute path of the installed `ocu` executable in that service's environment. Do not put credentials in this variable.

## Action contract

The relay action is:

```json
{
  "action": "computer_use",
  "toolName": "get_app_state",
  "toolArgs": { "app": "Finder" }
}
```

Supported native tool names:

- Read/observe: `list_apps`, `list_windows`, `get_window`, `get_window_state`, `get_app_state`
- Window/app: `launch_app`, `activate_window`
- UI interaction: `click`, `perform_secondary_action`, `scroll`, `drag`, `type_text`, `press_key`, `set_value`

The daemon calls the executable with an argument array (no shell), validates the tool name against the allowlist, limits serialized arguments, and returns the native result to Jarvis. Text accessibility output is bounded, screenshot bytes are kept out of duplicate raw-result fields, and the original screenshot MIME type (for example, `image/png`) is preserved when forwarding the frame to Gemini Live. The local command timeout is shorter than the server relay response window. The planner must observe before acting and verify state after actions.

## Safety boundary

- Read-only observation is classified as read.
- App launch/window activation and non-destructive navigation keys are classified as safe UI actions.
- Generic click, secondary-action, scroll, drag, text/value writes, and non-navigation key presses require explicit confirmation because their effects depend on the current UI context.
- Unknown native tool names fail closed at the daemon allowlist and are treated as critical by the server policy.
- The adapter exposes no dedicated send/delete/purchase/install/shell/account-management tools.
- The Mac daemon's `mac_click` and `mac_scroll` actions prefer its compiled Swift/CoreGraphics helper, which uses `CGWarpMouseCursorPosition` and `CGEvent` to move and operate the actual macOS system pointer. OCU input remains a fallback when the native helper is unavailable. A successful CI run does not replace a live visual check on the paired Mac.

## One-click read-only relay diagnostic

The Mac Console includes **Test real control path / 验证真实控制链路** when the Mac relay reports online. The button runs two read-only calls through the authenticated production-shaped path:

1. `computer_use → list_apps`
2. `computer_use → get_app_state({ app: "Finder" })`

It then checks that the server received both the Accessibility text and a supported image payload (`image/png`, `image/jpeg`, or `image/webp`) and renders the screenshot using its actual MIME type. It does not click, type, launch apps, or modify files. A pass proves the authenticated browser-to-server-to-WebSocket-to-daemon-to-OCU observation path, but does not by itself prove pointer interaction.

## Validation status

- The local CLI has been confirmed to return a valid JSON MCP envelope for `list_apps`, and macOS Accessibility and Screen Recording permissions were granted by the user.
- The user confirmed Finder `get_app_state` returns `isError: false`, a 3,051-character Accessibility text result, and a PNG image payload.
- Existing local checks on the earlier adapter commit passed: 10/10 Mac pairing/security regressions, TypeScript, production build, and 22 ONE CORE assertions. GitHub Actions also passed on that earlier commit.
- This branch now adds the one-click authenticated relay diagnostic and tests the OCU read/confirmation policy. CI for the latest commit and a live run against the paired Mac are still pending.
- No merge or production deployment has been performed.


## Apple Screen Sharing

The Mac Console exposes an **Apple Screen Sharing** quick action. It launches the built-in macOS Screen Sharing app through the existing authenticated `open_app` action. This opens Apple's VNC client; it does not silently enable inbound Screen Sharing, change macOS Sharing settings, or grant remote access. The existing ONE screen snapshot/OCU observation remains the in-console live-view path. Enabling inbound sharing or connecting to another Mac remains a user-controlled macOS action.
