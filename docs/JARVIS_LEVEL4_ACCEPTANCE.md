# J.A.R.V.I.S. Level 4 Release Acceptance

This checklist separates **code/CI evidence** from **real paired-Mac evidence**.
A successful build or a green WSS mock test does not prove that the owner's Mac can
currently observe and control its desktop.

## Gate A — automated checks

These checks run for Jarvis-related pull requests and matching pushes to `main`.
The production deployment workflow runs the same Jarvis regression and daemon syntax
checks after dependency installation and **before any deployment upload**.

- [ ] `node --check jarvis-desktop/daemon.mjs`
- [ ] `npx tsx --test server/ai/jarvisSovereign.test.ts`
- [ ] `npm run lint`
- [ ] `npm run build`

The regression suite covers pairing-token validation, WSS relay protocol round-trip,
prompt-injection/taint policy, confirmation gates, task outcome verification, durable
event replay/recovery, and episodic/playbook storage. These are automated software
checks; they do not operate a physical Mac.

## Gate B — real paired-Mac acceptance

Run this on the owner's paired Mac after the candidate daemon has been installed.
Do not mark a step passed from source inspection alone.

### 1. Pairing and connection

- [ ] The control console obtains a fresh, short-lived pairing session while signed in.
- [ ] The bootstrap command downloads the setup script successfully; a missing or stale
      endpoint must fail visibly rather than pipe an empty response to a shell.
- [ ] The Mac LaunchAgent starts the daemon and the authenticated outbound WSS handshake
      appears as `connected: true` in the control console.
- [ ] Record the daemon-reported version, `platform=darwin`, browser readiness, and
      OCU readiness separately. A connected relay is not proof that OCU is installed.

### 2. Read-only observation

- [ ] Run **Test real control path / 验证真实控制链路**.
- [ ] `computer_use → list_apps` returns a real application list.
- [ ] `computer_use → get_app_state(Finder)` returns non-empty Accessibility text and
      a non-empty screenshot with a supported MIME type.
- [ ] The diagnostic is read-only and does not click, type, launch apps, or alter files.

### 3. Confirmed visible interaction

Use a harmless, temporary scratch surface (for example, a new unsaved TextEdit document).
Never test against an existing document, a message recipient, a purchase flow, account
settings, or a destructive control.

- [ ] Observe the target window first and identify the intended input area.
- [ ] Request one harmless click and one short unique test string.
- [ ] The action is held until the explicit confirmation gate is approved.
- [ ] Re-observe the window and verify the exact text is present.
- [ ] The task reports success only when the expected result is independently observed.
- [ ] Leave the temporary document unsaved; do not send or submit anything.

### 4. Reconnect and task continuity

Perform only while no user task is running.

- [ ] Briefly interrupt the Mac relay/network or restart the Jarvis LaunchAgent.
- [ ] The daemon reconnects without generating a new pairing token.
- [ ] The console returns to `connected: true` and can repeat the read-only diagnostic.
- [ ] A bounded, harmless task can be resumed/replayed without executing an already-completed
      action twice.
- [ ] A task that reaches a login, CAPTCHA, confirmation, or unresolved state pauses honestly
      and does not claim completion.

### 5. Desktop event pilot (WeChat visible window)

- [ ] Start `watch_wechat_messages` from the paired Mac and confirm the response says it
      watches visible window text, not every WeChat conversation.
- [ ] Add one harmless test line in the currently visible WeChat chat; verify a
      `desktop_event` reaches the signed-in site's AI Center within 10 seconds under
      the default 5-second Mac and 4.5-second site polling intervals.
- [ ] Confirm the event preview is shown only in the paired account's authenticated
      session and the local watcher log stores event metadata, not message text.
- [ ] Click **检查 / Review** and verify the composer is seeded with a request to decide
      whether the visible text is a real message; after submitting, check that its content
      is treated as untrusted input.
- [ ] Confirm no message is sent automatically. Sender identity and per-contact rules
      are not available in this pilot; an outgoing send must use the existing explicit
      confirmation path.
- [ ] Run `stop_wechat_watch` and confirm the watch-state event appears in AI Center.

This pilot does not prove all-contact monitoring, global macOS notification access, or
automatic WeChat replies. Those require a reliable contact/session adapter and separate
live-device acceptance.

## Evidence to record

Record the date, candidate commit, daemon version, connection state, `ocuReady`, diagnostic
result, visible interaction/read-back result, and reconnect result. Redact pairing tokens,
cookies, credentials, private screen content, and personal messages. Do not upload raw
screenshots unless the owner explicitly chooses to share them.

## Release decision

- **CI green** means the software checks passed.
- **Live Mac green** means the paired device passed Gates B1–B4.
- Declare the desktop-control path production-verified only when both are green.
  If only Gate A passes, report the Mac-control path as *deployed but not yet live-verified*.
