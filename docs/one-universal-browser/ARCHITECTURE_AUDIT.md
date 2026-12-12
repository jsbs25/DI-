# One Universal Browser — Architecture Audit

**Branch:** `feature/one-universal-browser`  
**Audit scope:** repository source inspection only. No production server, secrets, environment variables, or deployment workflows were changed.

## Executive finding

One already contains several browser-related subsystems, but they do not currently form one user-facing universal browser.

The current web/PWA experience is primarily an HTML reverse-proxy preview. The existing Playwright pool is an AI automation tool, not a live user browser surface. The remote VPS headless service returns snapshots/screenshots, not a persistent interactive browser session.

This distinction explains why adding more search providers cannot solve the main problem.

## Existing components

- `src/components/browser/WebBrowser.tsx`: tabs, address bar, search, navigation state, history, and page viewport.
- `src/components/browser/BrowserFrame.tsx`: browser chrome and tab strip only; it is not a rendering engine.
- `server/browserProxy.ts`: server-side HTML/resource proxy with URL rewriting, session cookie jar, compatibility retries, and error handling.
- `server/agentBrowser/playwright.ts`: pooled Playwright sessions and AI-oriented actions (goto/click/fill/scroll/extract/screenshot, etc.).
- `server/agentBrowser/headless.ts`: VPS remote screenshot/HTML snapshot integration.
- `server/webFetcher.ts`: bounded HTTP fetch, extraction, and search-provider functions.
- `server/urlSafety.ts`: shared public URL validation and redirect-by-redirect fetch protections.

## Root causes and architectural gaps

### 1. PWA browsing is not native Chromium

When `window.earthOneBrowser` is unavailable (normal web/PWA mode), the page is displayed in an iframe. That iframe is served by the server-side proxy; it is not an embedded Chromium instance owned by One.

This can render many ordinary sites, but it cannot guarantee compatibility with all modern web applications.

### 2. Raw HTML srcDoc was being preferred over the controlled proxy

The client first requested `/api/browser/raw-html` and inserted the returned upstream HTML into `iframe srcDoc`. This path bypasses the proxy's comprehensive URL/resource rewriting and cookie/session handling. The iframe also has a sandboxed opaque origin, which can break storage, cross-origin requests, and modern application behavior.

**Change made in this branch:** PWA live browsing no longer prefers raw HTML srcDoc. It now proceeds directly to the existing controlled `/api/browser/proxy` renderer, which is better equipped to rewrite resources and preserve the proxy session model. The raw HTML endpoint remains available for explicit extraction/preview workflows.

### 3. Playwright is not yet a user-facing remote browser

The existing Playwright pool is invoked as discrete AI actions. Its request lifecycle is task-oriented, and resource blocking is enabled unless a screenshot action is present. It also launches with audio muted. It has no user-facing continuous browser video stream or coordinate-input channel.

Therefore, wiring the AI Playwright endpoint directly into the normal browser UI would be incorrect and would produce a degraded experience (missing images/media, no continuous visual interaction, and task/session contention).

### 4. Remote headless browser returns snapshots, not a live interactive session

The current remote VPS interface exposes screenshot and rendered-HTML snapshot operations. A screenshot is useful for AI inspection and diagnostics, but it is not equivalent to a persistent browser surface with synchronized pointer, keyboard, navigation, media, and session state.

### 5. Search and navigation are separate from actual rendering

Search results are normalized and opened by the frontend, but the result URL ultimately enters one of the rendering paths above. The search layer is not the main architectural blocker; the rendering path is.

## Correct target architecture

1. **Native app mode:** use the platform's actual web view (WKWebView on iOS, Android WebView on Android, Chromium/WebContentsView on desktop) for direct website navigation where available.
2. **Web/PWA mode:** provide a dedicated, authenticated remote Chromium browser session, with per-user isolation and a real interactive surface. Prefer WebRTC for low-latency visual streaming and a separately authenticated input/control channel.
3. **Reader fallback:** use the existing bounded fetch/extraction pipeline only as a clearly labelled fallback, never as a substitute presented as the original site.
4. **One navigation controller:** search results, address-bar URLs, in-page links, redirects, back/forward, and tabs must share one navigation/session contract.
5. **AI and translation:** read from the active browser session/DOM and remain optional overlays/services; they must not create separate browsing contexts.

## Security requirements

- Reuse and extend `server/urlSafety.ts` protections; validate every top-level navigation, redirect, and browser request.
- Block private, loopback, link-local, metadata, and reserved destinations, including DNS rebinding cases.
- Authenticate every remote browser session and input channel.
- Isolate contexts, cookies, storage, downloads, and files per user.
- Never expose raw CDP endpoints to the browser client.
- Do not strip security headers as a blanket mechanism to defeat website restrictions.
- Do not bypass CAPTCHA, DRM, authentication, paywalls, or site access controls.

## Verification status

- Source-level audit completed for the components listed above.
- PWA renderer change committed on this feature branch.
- Build, typecheck, browser compatibility tests, live VPS connectivity, and production behavior have **not** been executed from this repository-only environment.
- No production deployment or restart has been performed.

## Next implementation milestone

Build the remote browser session as a separate user-facing service instead of reusing the AI task endpoint. Define explicit APIs for create/navigate/input/resize/snapshot/close, add authenticated session ownership and bounded concurrency, then connect the browser viewport to a low-latency WebRTC stream. Keep the existing proxy as a compatibility fallback until real-browser session tests pass.
