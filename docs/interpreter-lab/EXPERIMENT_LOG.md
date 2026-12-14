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


## 2026-12-14 — conversation-first Live Intelligence surface

**Hypothesis:** replacing the separate active-caption panel plus completed subtitle list with a single chat stream will remove duplicate visual context and make the translation feel like a two-person conversation without changing audio or model behavior.

**Implementation:** render each `SubtitleLine.id` once as one bilingual bubble, with source and target together, a compact speaker/language header, provisional state inside the same bubble, and stable left/right lanes by first-seen speaker identity. Keep pause/resume, copy/export, transcript history, and face-to-face mode. Added deterministic speaker-lane tests and a CI test step.

**Measured result:** deterministic unit assertions cover stable lane identity for repeated partial/final updates, first-seen ordering, and missing speaker IDs. The expected visible row count is exactly the number of timeline line IDs; the old split active-preview plus completed-list duplication is removed. No speech latency or translation-quality improvement is claimed because this is a presentation-only experiment.

**Safety:** no provider, model, audio transport, microphone permission, browser-native SpeechRecognition dependency, credentials, secrets, user data, or deployment workflow changed. No paid calls or production deployment.

**Limitations:** no physical iOS/Android devices or consented multilingual audio fixtures were available; visual behavior still requires real-device validation. Speaker-side assignment is a UI convention based on first-seen speaker identity, not diarization truth.

**Next experiment:** replay the same Chinese↔Arabic MSA/Jordanian-Arabic fixtures and English↔Arabic / Chinese↔English fixtures on desktop, iOS Safari/PWA, and Android Chrome/PWA. Measure one rendered bubble per segment ID, active-preview revision count, first-source/target text latency, stable-prefix latency, and scroll-follow behavior.
