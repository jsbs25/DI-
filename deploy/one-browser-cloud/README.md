# One Universal Browser — remote Chromium service

This stack is the remote-browser data plane for One's ordinary web/PWA client.

It uses:
- SealSkin for authenticated per-session container lifecycle and session routing.
- Selkies for interactive browser streaming, keyboard/pointer input, audio, and touch.
- Chromium/Firefox application containers for the actual websites.
- Caddy for HTTPS and a narrowly scoped frame policy that allows only the One viewer to embed the trusted SealSkin session page.

The destination website itself is **not** proxied into One's origin. It runs inside the remote browser container and is streamed to One as an interactive browser surface. Its own CSP, X-Frame-Options, cookies, JavaScript origin, and browser storage remain inside Chromium.

## Important: not a production deployment yet

Do not run this stack on the production VPS until the resource benchmark and security review pass.

The existing One browser VPS is a small 1 GB host with an existing browser-agent workload. A streamed desktop browser is heavier than the current headless AI worker. The compose stack caps the node at one active session as a conservative starting point; this does not prove that one session will fit. Benchmark RAM, CPU, video/audio latency, and crash recovery first. If it does not fit, use a dedicated host with more memory rather than weakening isolation or killing the existing agent.

SealSkin mounts the Docker socket so it can create isolated browser containers. Docker socket access is effectively host-root access. Run it on a dedicated browser host, not beside unrelated sensitive workloads.

## DNS and TLS

1. Create an A/AAAA record for `ONE_BROWSER_HOST` pointing to the dedicated browser host.
2. Create a wildcard A/AAAA record for `*.<ONE_BROWSER_HOST>` pointing to the same host. SealSkin's application-key launches are native sessions and use a separate origin per session when session isolation is enabled.
3. Obtain a trusted wildcard TLS certificate whose SANs cover both `ONE_BROWSER_HOST` and `*.<ONE_BROWSER_HOST>`. Place the certificate and private key at `./certs/fullchain.pem` and `./certs/privkey.pem`; the container paths are set in `.env`.
4. Allow inbound TCP 80 and 443 to the Caddy container.
5. Set `ONE_APP_ORIGIN` to the exact One website origin (scheme + hostname + optional port, no trailing slash). The browser host must be under the same registrable domain as One (for example, `www.example.com` and `browser.example.com`) so the embedded session's same-site cookies and WebSocket policy work reliably.
6. Keep `SEALSKIN_SESSION_ISOLATION=true`. Each remote session then runs on `<session-id>.<ONE_BROWSER_HOST>`, isolated from One and from every other browser session.

## Start the stack

1. Copy `.env.example` to `.env` and fill in the real host and One origin.
2. Review the Caddyfile and the Docker socket security implications.
3. Run `docker compose config` and inspect the rendered configuration.
4. Start only on a disposable test host: `docker compose up -d`.
5. Confirm the SealSkin health/API endpoint is reachable through Caddy and that its certificate is trusted.
6. Install the Chromium application from SealSkin's app catalog. The One adapter explicitly prefers Chromium/Chrome and uses Firefox only as a fallback.
7. Assign the supplied `One Browser` application template to that browser app. It caps each session at 1.5 GB RAM and two CPUs, reserves up to 2 GB shared memory for Chromium, targets 30 fps / 4 Mbps, removes the Selkies sidebar so the browser viewport stays clean, and stops sessions after 2 hours idle or 12 hours total. These are starting values; benchmark before raising them. Plan for at least 4 GB host RAM and 2 vCPU for one concurrent session. The existing 1 GB browser VPS is not a safe target for this streamed desktop workload.
8. Create a dedicated non-admin SealSkin service user for One and enable persistent storage for that user. In SealSkin server settings, enable application keys, allow the `other` companion client (the One server identifies itself with `X-SealSkin-App: other`), set `application_key_dormant_hours=-1` and `application_key_follow_sign_in=false` so background sessions do not unexpectedly stop authenticating, and choose a finite key lifetime with rotation. Set the service user's session limit to one, grant access only to the browser application, and create a dedicated application key named `One Browser Server`. Do not use the root/admin key in One.
9. Restrict the service account to the browser application and one concurrent session initially.
10. Put the application key only in the One server environment:
   - `ONE_SEALSKIN_URL=https://<ONE_BROWSER_HOST>`
   - `ONE_SEALSKIN_SESSION_DOMAIN=<ONE_BROWSER_HOST>`
   - `ONE_SEALSKIN_SESSION_ISOLATION=true`
   - `ONE_SEALSKIN_APP_KEY=<dedicated application key>`
   - `ONE_SEALSKIN_BROWSER_APP_ID=<installed browser app id>` (optional; the adapter can discover a browser app)
11. Never put the SealSkin key in Vite variables, browser JavaScript, or client-visible configuration.

## Embedded session security

The One adapter calls SealSkin's authenticated `/companion/api/launch/url` endpoint and receives a one-time session URL. It opens the URL on the session's own origin (`<session-id>.<ONE_BROWSER_HOST>`) and appends `embedded=true`, which makes the session cookie suitable for an embedded viewer.

The wildcard Caddy site serves both the base host and per-session subdomains. It changes the frame policy **only** for the UUID session viewer and its static assets. The session API path keeps SealSkin's original restrictive CSP. The viewer may be framed only by itself and the exact `ONE_APP_ORIGIN`. The arbitrary websites displayed inside remote Chromium are pixels and do not receive any frame-policy override.

The One server maps each One account to a deterministic, opaque SealSkin home name. The service key stays server-side; every One API route checks the authenticated One account before returning a session URL or stopping a session. The frontend receives only that user's one-time session URL and must not log or persist it.

## Validation checklist before connecting production One

- [ ] `docker compose config` passes.
- [ ] Caddy obtains a trusted certificate.
- [ ] SealSkin app-key companion API works from the One server.
- [ ] Chromium app launches with an initial URL.
- [ ] `?embedded=true` sets the session cookie and the session reconnects after reload.
- [ ] Caddy frame policy permits the One origin and rejects an unrelated origin.
- [ ] Session API responses retain their restrictive CSP.
- [ ] WebSocket/WebRTC stream works through Caddy on mobile Safari and desktop browsers.
- [ ] Pointer, touch, keyboard, scroll, clipboard, audio and video are verified.
- [ ] One user cannot obtain or stop another user's session.
- [ ] One active session stays within the host memory/CPU budget under real multi-site browsing.
- [ ] Session shutdown, reconnect, browser crash, and host restart recover cleanly.
- [ ] The existing AI Playwright worker remains separate and is not taken over by the user browser.

## Rollback

This service is separate from the existing One AI browser worker and HTML compatibility proxy. To roll it back, disable the SealSkin environment variables in the One server and leave the existing compatibility path in place. Do not delete user homes or browser session storage as part of a code rollback.

## Session network egress protection

SealSkin's session containers run on the server's Docker network. For a public internet browser, do not let arbitrary pages reach the host, Docker API, private LANs, link-local cloud metadata, or other containers.

The supplied host firewall script blocks private/reserved IPv4 destinations for containers in `172.30.0.0/24` and blocks that bridge from reaching host `INPUT` services (including the Docker host gateway and host public IP). It allows only the fixed Caddy (`.2`) and SealSkin (`.3`) control-plane containers to reach private destinations through the forwarding chain. Session containers retain access to public IPv4 internet destinations. IPv6 is intentionally not enabled on the Docker bridge in this stack.

Install it on the dedicated browser host after Docker is installed:

```bash
sudo install -m 0755 host-egress-firewall.sh /usr/local/sbin/one-browser-egress
sudo install -m 0644 one-browser-egress.service /etc/systemd/system/one-browser-egress.service
sudo systemctl daemon-reload
sudo systemctl enable --now one-browser-egress
sudo iptables -nL DOCKER-USER
sudo iptables -nL ONE_BROWSER_EGRESS
```

The script is idempotent and fails closed if Docker's `DOCKER-USER` chain is unavailable. Keep the network subnet and the static Caddy/SealSkin IPs aligned with `docker-compose.yml`. Verify that browser sessions can reach public websites but cannot reach the host gateway, RFC1918 networks, other containers, or `169.254.169.254` before production use. This is host-level firewall configuration and must be tested on a disposable host first.
