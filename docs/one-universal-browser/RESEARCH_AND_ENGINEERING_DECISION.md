# One Universal Browser — Research and Engineering Decision

**Branch:** `feature/one-universal-browser`  
**Status:** architecture decision; implementation is in progress, not production-ready.

## Product requirement

One's browser must behave like a general-purpose browser, not a website directory, search-result viewer, article extractor, or set of special integrations. A user enters a search query or URL, opens the actual destination, and continues navigating inside One.

## What the source audit established

- Electron desktop already creates isolated `WebContentsView` instances backed by Chromium. This is the strongest existing implementation and should be preserved.
- The ordinary website/PWA path does not receive that Electron bridge. It currently uses `/api/browser/proxy` inside an iframe.
- The proxy is a sophisticated compatibility layer (resource rewriting, cookie jar, navigation bridge, URL safety), but it is still not a browser engine. It cannot reproduce every origin, service worker, storage, WebSocket, permission, media, DRM, CAPTCHA, or anti-bot behavior.
- The existing VPS Playwright browser is an AI automation worker. Its warm service reuses one page for discrete tasks, then deliberately navigates it to `about:blank`. The agent exposes screenshot, rendered HTML snapshot, and action APIs; it does not expose a persistent user-controlled browser session or a continuous interactive display.
- The current VPS browser container is explicitly capped at 768 MB and one CPU on a 1 GB host. The agent serializes browser work and keeps a single warm slot, switching users by stopping the previous slot. This is not a suitable foundation for pretending to provide unlimited concurrent cloud-browser sessions.

## Research findings

### 1. Native browser surfaces are the right answer when One runs as an installed app or desktop app

- Electron `WebContentsView` already gives One a real Chromium browsing surface on desktop.
- Apple's `WKWebView` supports interactive HTML/CSS/JavaScript, navigation delegates, back/forward, and in-app browsing. A Capacitor-native implementation can host a native WKWebView overlay inside the installed iOS app.
- A WKWebView embedded in the native iOS app does **not** become available to the ordinary website/PWA running in Safari. The web/PWA case remains a separate engineering problem.

### 2. A normal webpage cannot turn arbitrary cross-origin websites into Chrome tabs

An iframe is subject to the target site's framing policy and browser origin isolation. A reverse proxy can improve compatibility for some pages but cannot become a faithful universal browser merely by stripping response headers or rewriting HTML. Doing so also creates serious security risks.

### 3. For the web/PWA case, the technically honest path is an interactive remote browser

A remote Chromium instance must own the real page, cookies, JavaScript runtime, navigation, and media context. One then embeds a secure interactive remote-display client in its own viewport. This is materially different from returning a screenshot after each AI action.

Two open-source display stacks were researched:

- **noVNC + x11vnc + Xvfb:** noVNC is an HTML5 VNC client that supports mobile browsers, touch gestures, scaling, keyboard/mouse input, and WebSocket transport. It is comparatively straightforward, but VNC image updates are less efficient for smooth full-motion content.
- **Selkies:** supports embedding a Linux desktop/application in a web interface, with WebSockets and optional WebRTC transport, and documents low-latency video streaming. It is a stronger streaming candidate, but its resource profile and deployment requirements must be benchmarked against One's small VPS before adoption.

### 4. Remote browser sessions need a different lifecycle from AI browser tasks

The user-facing browser must not call the current `/browser/act` endpoint for every click. It needs explicit session lifecycle APIs:

- create session
- attach / resume session
- navigate
- resize viewport
- pointer / touch / keyboard input
- browser back / forward / reload
- open / close tab
- receive title, URL, loading and permission state
- close session
- recover after disconnect

Each session must be owned by an authenticated user and isolated from other users' cookies, storage, downloads, and browser processes. The AI automation worker remains a separate tool and must never take over a user's live tab.

### 5. Evaluate SealSkin as a complete self-hosted remote-browser control plane

A further research pass found **SealSkin**, an open-source browser-isolation and remote-application platform built on Selkies. It already provides:
- per-session container isolation and a session proxy;
- launch-by-URL API (`POST /api/launch/url`);
- one-time session URLs and session-scoped HttpOnly cookies;
- a browser-based streaming client with keyboard, pointer, audio and file-transfer support;
- Docker/Kubernetes session placement and per-user resource quotas.

This is substantially closer to One's remote-browser requirement than building the whole streaming control plane from scratch.

Important integration constraints and newly verified embedding path:
- SealSkin's standard web/mobile clients normally open the streamed session as a separate tab; its mobile apps deliberately open sessions in Safari/system browser rather than inside their own WebView.
- Its server explicitly supports embedded sessions: appending `&embedded=true` to the one-time session URL sets the session cookie to `SameSite=None`. Its Caddy template also explicitly has a `frame-ancestors` allow-list for trusted shells. This means an embedded One viewer is technically plausible, not merely speculative.
- The upstream frame allow-list currently does not include One's production origin. A narrow, maintained server-side Caddy override or small fork is required to allow only the One origin. Never relax frame protections for arbitrary destination websites.
- The session API requires a handshake or application key, and launch routes are authenticated. One must not place an admin/root key in browser JavaScript.
- The best integration shape is a server-side One adapter that owns a SealSkin application key, maps each One user to an isolated browser home/session, launches via `POST /companion/api/launch/url`, and returns only the short-lived session URL to the authenticated browser client. The viewer iframe uses `embedded=true`; the One origin is added to the trusted viewer CSP allow-list only.
- A dedicated browser hostname, trusted TLS, session ownership checks, and WebSocket/WebRTC connectivity must be verified end-to-end before production use.
- The server requires Docker/Podman and resources for both its control plane and each browser session. The current One browser VPS is explicitly a 1 GB host with a 768 MB browser-container cap; it must not be assumed to support a desktop-streaming workload. Benchmark on an isolated test host first.

**Decision:** prototype SealSkin + Selkies before writing a bespoke WebRTC/VNC control plane. If the session viewer cannot be embedded safely or its resource cost is too high, fall back to a custom Selkies integration with the same One session contract. Keep the existing AI Playwright worker separate.

## Architecture decision

### Desktop

Keep the existing Electron `WebContentsView` implementation. Improve its common navigation contract and test it as the reference browser implementation.

### Installed mobile app

Implement a native browser surface in the Capacitor shell (WKWebView on iOS, Android WebView on Android) and expose only a narrow, typed bridge to the React UI. Do not expose Node or privileged native APIs to page JavaScript.

### Website / PWA

Build a separate authenticated remote-browser display service. Benchmark noVNC and Selkies against the existing VPS before selecting the production transport. The current 1 GB / 768 MB browser-container limit means a concurrency and memory-capacity design is mandatory; do not silently create unbounded browser containers.

Keep the existing proxy as a temporary compatibility fallback only, clearly labelled as limited rendering. Keep Reader mode as a distinct reading tool, never misrepresent it as the original website.

## Security requirements

- Authenticate session creation and every control/display channel.
- Bind each session to its owner; prevent cross-user attachment.
- Never expose raw CDP, VNC, or browser-control ports to the public internet.
- Use short-lived, single-purpose display tickets and origin-checked WebSocket upgrades.
- Apply SSRF protections to all top-level and popup navigations, redirects, and browser subresources where feasible; add network-level egress restrictions because application-level DNS checks alone cannot eliminate DNS rebinding races.
- Keep browser process sandboxing, filesystem isolation, download limits, and resource limits.
- Do not bypass CAPTCHA, DRM, paywalls, login requirements, or website access controls.
- Require user confirmation for sensitive actions initiated by AI.

## Implementation sequence

1. Preserve and regression-test the Electron Chromium implementation.
2. Remove the obsolete PWA raw-HTML `srcDoc` path; use the existing controlled proxy only as a temporary fallback.
3. Add a dedicated remote-browser session contract and tests independent from AI task APIs.
4. Prototype noVNC and Selkies on a disposable test environment; measure memory, CPU, latency, video/audio, touch, and reconnect behavior.
5. Choose the transport based on measured results, then implement authenticated session lifecycle and WebSocket/WebRTC relay.
6. Integrate the remote display into the existing One browser viewport.
7. Add mobile native WKWebView/Android WebView bridges for installed apps.
8. Connect translation and AI to the actual active page/session, not a separate fetch-only context.
9. Run website compatibility tests and full regression tests.
10. Deploy only after explicit production approval and a verified rollback path.

## Acceptance criteria

A website is considered successfully supported only when the user can load the real destination, interact with its original UI, follow links, use browser history, and keep the session inside One. A screenshot, extracted article, or search result is not a successful browser session.

Test ordinary sites, JS-heavy apps, login flows, image/video/audio, popups, redirects, downloads, file uploads, permissions, touch, keyboard, resize, multi-tab, reconnect, and resource pressure. Record full-browser success separately from proxy fallback and Reader fallback.

## Official references

- Apple WKWebView: https://developer.apple.com/documentation/webkit/wkwebview
- Apple Web Views guidance: https://developer.apple.com/design/human-interface-guidelines/web-views
- Apple BrowserEngineKit: https://developer.apple.com/documentation/browserenginekit
- Playwright BrowserContext isolation: https://playwright.dev/docs/browser-contexts
- Playwright BrowserContext API: https://playwright.dev/docs/api/class-browsercontext
- Chrome DevTools Protocol: https://chromedevtools.github.io/devtools-protocol/
- noVNC: https://github.com/novnc/noVNC
- noVNC embedding: https://novnc.com/noVNC/docs/EMBEDDING.html
- Selkies documentation: https://docs.selkies.io/
- Selkies architecture: https://docs.selkies.io/latest/design/
