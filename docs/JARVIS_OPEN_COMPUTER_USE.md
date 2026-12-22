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

The daemon calls the executable with an argument array (no shell), validates the tool name against the allowlist, limits serialized arguments, and returns the native result to Jarvis. The planner must observe before acting and verify state after actions.

## Safety boundary

- Read-only observation is classified as read.
- Click/scroll/drag and non-destructive navigation keys are classified as safe UI actions.
- Text/value writes are classified as reversible writes and remain blocked by the current Muse desktop route until an explicit confirmation flow is connected.
- Destructive keyboard shortcuts are escalated to high risk.
- Sending, deleting, purchasing, installing, shell execution, and account/security changes are not part of this adapter's allowlist.
- The upstream runtime's global input fallback is not enabled by this adapter. Its visible cursor is a software cursor overlay; this is not a claim that the physical system pointer is moved.

## Current validation status

This change is source-integrated only. It has **not** been installed or run on the user's Mac, and no real Accessibility/Screen Recording permission handshake has been performed. Before merge, run the ONE TypeScript check, production build and regression suite, then test the local runtime on the target Mac:

1. `ocu doctor`
2. Observe Finder with `get_app_state`.
3. Click a harmless UI element and re-observe.
4. Verify a non-destructive key action and its result.
5. Verify text entry only after the explicit confirmation flow is connected.

The upstream QwenLM standalone CU snapshot is not selected as the runtime dependency because its own README records an unresolved macOS native SIGSEGV investigation in the 0.28 development snapshot.
