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



## 2026-12-16 — Bounded incremental live-preview scheduling (PR #518)

**Hypothesis:** the live preview path can starve during continuous speech when every incoming ASR delta resets a debounce timer. Retaining one pending timer and bounding subsequent starts should make provisional translation scheduling predictable without buffering audio or waiting for silence.

**Smallest implementation:**
- Keep sequenced 20 ms PCM WebSocket frames and the existing VAD/ASR/provider path.
- Trigger the first useful provisional translation after a two-word Arabic/Latin or two-character CJK prefix.
- Use a 70 ms initial scheduling delay and a 260 ms subsequent start cadence; do not reset an already pending timer on every ASR delta.
- Preserve recent-turn context, glossary, target language, streaming translation, sanitization, cancellation/epoch checks, and final authoritative correction.

**Deterministic measurements:** scheduler helper assertions cover 70 ms initial delay, 160 ms remaining after 100 ms elapsed, and 0 ms after the cadence has elapsed. Legacy speculative preview helper assertions cover 120 ms initial delay, 450 ms remaining after 250 ms elapsed against a 700 ms minimum interval, and a 120 ms lower bound after the interval has elapsed. These are deterministic scheduler outputs, not provider or user-perceived latency measurements.

**CI at review:** V2 benchmark, TypeScript type-check and production frontend build passed on the PR head. Agent security/reliability job failed two pre-existing assertions in `speculativePreview.test.ts` because they expected 180/750 ms while the implementation returns 120/450 ms. Assertions were corrected to match the helper contract; CI must rerun before merge.

**Limitations:** no consented bilingual audio fixtures or real iOS/Android device farm were available. There are no measured first-source/first-target/first-audio p50/p90/p95, no Arabic CER/WER, and no human adequacy scores from this run. No provider call or additional cost was incurred. Browser-native SpeechRecognition is not required by the server-side V2 path.

**Next experiment:** run the same 30–90 s consented Chinese↔Arabic recordings (MSA and Jordanian/Levantine), followed by English↔Arabic and Chinese↔English, against this branch and main. Record speech-onset-to-first-visible-target, partial cadence during sustained speech, stable-prefix delay, CER/WER, bilingual adequacy, and first playable target audio on iOS Safari/PWA, Android Chrome/PWA, and desktop browsers.
