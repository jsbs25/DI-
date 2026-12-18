# Experiment log

## 2026-12-13 — PCM16 uplink packetization profile (refreshed on current main)

**Hypothesis:** aggregate existing 20 ms V2 PCM16 capture frames into provider-sized packets to reduce WebSocket message overhead without sacrificing onset latency, samples, channel isolation, or tail audio.

**Current provider guidance reviewed 2026-12-13:**
- Gemini 4 Live Translate: 16 kHz mono PCM16 input; recommends 100 ms chunks. https://docs.cloud.google.com/gemini/platform/models/gemini/4-live-translate
- OpenAI Realtime Translation: WebSocket input 24 kHz mono PCM16; current API reference says its engine consumes 200 ms frames and buffers shorter appends. This endpoint is paid ($0.034/min on the model page) and remains a research comparator only. https://developers.openai.com/api/reference/cli/resources/realtime and https://developers.openai.com/api/docs/models/gpt-realtime-translate

**Reproducible transport profile:** deterministic arithmetic for 16 kHz mono PCM16, 20 ms capture frames (640 bytes each).

| Target | Frames/packet | Packets/s | Payload/packet | Max added wait | Mean added wait |
|---:|---:|---:|---:|---:|---:|
| 20 ms | 1 | 50.0 | 640 B | 0 ms | 0 ms |
| 40 ms | 2 | 25.0 | 1,280 B | 20 ms | 10 ms |
| 60 ms | 3 | 16.7 | 1,920 B | 40 ms | 20 ms |
| 100 ms | 5 | 10.0 | 3,200 B | 80 ms | 40 ms |

At 100 ms, message count falls 80% versus 20 ms. This is calculated transport behavior only; it does **not** establish lower provider latency, better translation, or better user experience.

**Regression contract:** exact PCM payload bytes must survive aggregation; channel and flags cannot mix; sequence gaps and wraparound must be handled; stop/reconnect must flush a partial tail; malformed or odd-byte PCM16 frames must be rejected.

**Decision:** keep the production path unchanged at 20 ms. The batcher is an isolated benchmark helper, not wired into the live bridge. Do not promote a new default until same-audio A/B tests show first translated text/audio latency and language quality for Chinese↔Arabic (MSA + Jordanian/Levantine), English↔Arabic, and Chinese↔English, across iOS Safari/PWA, Android Chrome/PWA, and desktop.

**Missing evidence:** no provider A/B was run because no consented local audio fixture and no real-device/browser farm are available in this run. No real-time model call was made. Browser-native SpeechRecognition is not involved in the server-side path.

**Next experiment:** run identical consented 30–90 s recordings at 20/40/60/100 ms against the current Gemini route; capture p50/p90/p95 first-source, first-target-text, first-target-audio, revision cadence, stable-prefix latency, CER/WER, bilingual adequacy, packet loss, and reconnect recovery. Use separate result rows for iOS Safari/PWA, Android Chrome/PWA, and desktop browsers.

## 2026-12-14 — First-visible live translation latency and preview fidelity

**Finding:** the legacy Gemini Live path already starts an abortable streaming speculative translation from interim ASR updates. That first-preview request did not carry the rolling conversation context, user tone, or glossary, while later context refinement did. The UI also did not surface a single per-utterance metric for the first target text actually shown when the speculative path won the race.

**Change on an isolated feature branch:**
- Pass recent conversation context, tone, and glossary into the earliest speculative translation request.
- Tighten the live-preview instruction to preserve the spoken meaning and avoid adding greetings, subjects, details, or invented sentence endings.
- Emit `first_visible_translated_text_ms` once per utterance from the first audible audio frame to the first target text delivered to the UI, whether it comes from the speculative stream or native live translation.
- Keep provider-native translation timing separate; do not overwrite the first user-visible text metric with a later audio/provider event.
- Add a browser-monotonic client metric from local speech-activity detection through receipt of the first translated-text event; the client metric supersedes the server-only bridge metric in the compact UI diagnostic row.
- Preserve the current Gemini Live route, 20 ms capture framing, transcript reconciliation, and legacy fallback behavior.

**Measurement boundary:** `first_visible_translated_text_ms` is server-observed: first audible audio frame received by the interpreter bridge → first translated-text WebSocket event emitted. `client_first_visible_translated_text_ms` is browser-observed with a local monotonic clock: speech-activity detection → first translated-text event received. The client metric includes capture/VAD, network transit, server work, and downlink, but excludes React paint and audio playback.

**Validation status:** deterministic timing tests are added. Production build, lint, CI, and real-device Chinese↔Arabic voice measurements remain pending; no latency or accuracy improvement is claimed until those checks complete. The local ASR new pipeline is not enabled by this change.



## 2026-12-18 — Deterministic stale-partial expiry boundary

**Hypothesis:** transcript reconciliation currently calls Date.now() internally when a new segment arrives. This makes the 1,500 ms stale-partial cleanup difficult to test reproducibly and can make boundary regressions timing-sensitive. Injecting an optional clock into the pure reconciliation function will make the threshold deterministic without changing runtime behavior.

**Change:** applyPartialUpdate(state, partial, defaultSourceLang, nowMs = Date.now()) now uses the same supplied clock for stale-partial expiry and lastUpdatedMs. Existing callers remain source-compatible and retain wall-clock behavior.

**Regression cases:** exact boundary (1,499 ms must not expire; 1,500 ms must expire), stable prefix preservation, and explicit timestamp propagation.

**Measurement:** deterministic policy boundary is 1,500 ms; no speech latency, ASR accuracy, translation quality, browser performance, or provider behavior is inferred from this unit test.

**Validation status:** PR CI will run interpreter tests, multilingual V2 benchmark, TypeScript check, and production build. No local runner is available in this GitHub-only execution; report CI results only after Actions completes.

**Decision:** keep production behavior unchanged; do not promote any timing threshold change. Next experiment: replay a fixed consented Chinese↔Arabic audio fixture through the same provider while measuring first visible target text and stale preview churn on iOS Safari/PWA, Android Chrome/PWA, and desktop browsers.
