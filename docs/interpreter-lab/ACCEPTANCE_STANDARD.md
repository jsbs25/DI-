# Acceptance standard

This document defines what “translate while speaking” means in observable, testable terms. Numbers below are engineering targets, not measured claims. Establish a baseline first; adjust targets only with recorded evidence.

## Core interaction contract

A live session must not wait for end-of-utterance to begin translation.

1. As soon as meaningful speech is detected, the UI may show a provisional source transcript.
2. As soon as enough semantic context exists, a provisional target translation begins streaming while the speaker is still talking.
3. New source context updates the same live segment. It must not create a new bubble for every token or audio packet.
4. The system may revise provisional wording while preserving meaning.
5. Once stable, the translation is committed exactly once to the transcript history.
6. A late or stale provider response must never overwrite a newer preview, a finalized segment, or another channel.
7. Audio playback may begin before the utterance ends where the provider supports safe streaming, but it must not speak over the source or create unbounded playback lag.

## Required language suites

Highest priority:
- Simplified Chinese → Arabic
- Arabic → Simplified Chinese

Next priority:
- English → Arabic
- Arabic → English
- Chinese ↔ English

Arabic evaluation must include Modern Standard Arabic and common Levantine/Jordanian conversational speech. Include fast speech, fillers, connected speech, names, numbers, and mixed English/Arabic terminology. Chinese evaluation must include natural conversational Mandarin, fast speech, proper nouns, numbers, and regional pronunciation variation.

## Metrics

Record timestamps on a monotonic clock and associate every measurement with a session, direction, device, audio configuration, network profile, provider, model version, and test-set version.

| Metric | Definition |
|---|---|
| Time to first source text | First audible input frame → first useful source transcript |
| Time to first translated text | First audible input frame → first useful target-language text |
| First-visible latency event | Emit `first_visible_translated_text_ms` once per utterance, from first audible input to the first target text actually delivered to the UI; count native provider text and speculative preview, whichever appears first. |
| Client capture-to-receive latency | Emit `client_first_visible_translated_text_ms` once per server segment, measured with the same browser monotonic clock from local speech-activity detection to receipt of the first non-empty translated-text event. Includes capture/VAD, uplink, server processing, and downlink; excludes React paint and audio playback. |
| Time to first translated audio | First audible input frame → first playable target audio |
| Partial update cadence | Time between visible provisional target updates while speech continues |
| Stable-prefix latency | Time from a spoken word/phrase to the point its translation is no longer revised |
| End-of-utterance completion | Speaker stops → authoritative final segment committed |
| ASR accuracy | CER for Chinese; normalized WER/CER for Arabic and other languages |
| Translation adequacy | Human-rated meaning preservation, omissions, additions, terminology, grammar, and naturalness |
| Simultaneous lag | Average Lagging / Average Proportion / Differentiable Average Lagging where the benchmark setup supports them |
| Reliability | Reconnect success, packet loss tolerance, duplicate/missing segment rate, crash rate, and recovery time |
| Uplink packetization | Capture frame size, provider packet size, packets/s, payload bytes, max/mean buffering delay, and dropped/reordered frames |

Report p50, p90, and p95. Keep user-visible first-text latency separate from provider request/token-generation latency; a speculative preview counts only when it is actually delivered to the UI. The current server-side event measures bridge ingress (first audible frame received by the server) to the translated-text WebSocket emit; it does not include device capture-to-server transit or browser paint time. Do not use the most recent 20 ms microphone packet as the start time for latency.

## Initial engineering targets

Use these as goals for experiments, not as public product claims:

- First useful translated text: p50 ≤ 1.0 s and p95 ≤ 2.0 s from first audible speech.
- After the first translated text, visible revisions should arrive continuously during sustained speech; target a useful update at least every 500 ms without flooding the UI or translation provider.
- The first translated text must appear before the source utterance has finished in a sustained-speech test.
- No duplicate final transcript segments; no speculative text written into permanent history.
- No lost initial syllable during WebSocket connection, reconnect, or provider setup.
- Maintain accuracy within 2 absolute percentage points of the best full-utterance baseline on the same test set while reducing lag.
- The live experience must work without browser-native SpeechRecognition.

If these targets are missed, report the actual numbers and the failure mode; do not hide a failure by switching providers silently.

## Benchmark matrix

For every language direction, cover:
- Quiet room, moderate background conversation, street/café noise, wind, and speaker echo.
- Slow, normal, and fast speech.
- Short phrases, sustained 30–90 second speech, long pauses within a sentence, and speaker interruptions.
- Wi-Fi, mobile network, moderate jitter, and packet loss.
- iOS Safari/PWA, Android Chrome/PWA, desktop Chrome, and desktop Safari.
- One speaker, alternating speakers, overlapping speakers, and bidirectional conversation.

Use licensed public speech corpora and explicitly consented recordings. Do not add the user's private recordings to a public dataset or persist raw microphone audio by default.

## Release gates

A change is eligible for production only after:
- TypeScript checks and production build pass.
- Unit and integration regression tests pass.
- The multilingual streaming benchmark passes without an unexplained accuracy regression.
- Stale-preview, reconnection, session-epoch, and transcript-persistence tests pass.
- The deployment preserves protected user data and secrets.
- A health check verifies the app; an interpreter-specific smoke test verifies the new backend path is actually serving.


Packetization measurements must distinguish transport arithmetic from provider-observed performance. For each profile, replay the exact same PCM recording and record provider/model version, source direction, first source/target text/audio timestamps, p50/p95, partial revision cadence, final transcript quality, and dropped frames. Never use a calculated batching delay as a substitute for measured translation latency.


## Bounded incremental preview regression contract (added 2026-12-16)

- A meaningful Arabic/Latin prefix requires at least two whitespace-delimited words; a CJK prefix requires at least two CJK characters. A one-word fragment must not trigger speculative translation.
- The V2 live-refinement scheduler uses a 70 ms initial delay and 260 ms bounded cadence. Repeated ASR deltas must not reset an already pending timer, and the first preview must not wait for end-of-utterance or full silence.
- The independent legacy speculative-preview scheduler uses a 120 ms debounce floor and a 700 ms minimum interval. Tests must assert the implementation contract: initial 120 ms; after 250 ms, 450 ms remain; after the interval elapsed, the 120 ms floor remains.
- These are deterministic scheduling assertions only. They do not satisfy the end-to-end latency targets without provider-observed and browser-monotonic measurements on real audio and devices.
