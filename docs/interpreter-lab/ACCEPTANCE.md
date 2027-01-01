# Acceptance Standard

## Test tiers
1. Deterministic event tests: identity, ordering, partial/final transitions, speaker boundaries, duplicate IDs, language/direction, timestamps and bookmarks.
2. Synthetic fixtures: protocol, event cadence and timing only; always label synthetic.
3. Consented/licensed real audio: ASR quality, translation adequacy and end-to-end latency.
4. Real devices: capture, permissions, network changes, playback, lifecycle and browser differences.

## Required language matrix
- Mandarin ↔ Arabic: MSA and Jordanian/Levantine reported separately.
- English ↔ Arabic.
- Mandarin ↔ English.

## Required metrics
First source hypothesis; first visible target translation; stable-prefix commit; interim update cadence while speech remains active; revision count and edit distance/flicker; final WER/CER; blinded bilingual adequacy; missing, duplicate and out-of-order segments; translated-audio first-play latency and underruns. Report p50 and p95 per direction, dialect, browser/device and network profile. Preregister thresholds before real-audio scoring.

## Device matrix
iOS Safari/PWA, Android Chrome/PWA, desktop Chrome and Safari. Run with browser-native SpeechRecognition disabled. Record OS/browser version, sample rate, chunk size, permission state, network and audio route.

## Release gates
- Interpreter regressions, TypeScript and production build green on the exact proposed commit.
- No normal full-silence gating; interim target output occurs during active speech.
- No dropped or duplicate final segments in deterministic replay.
- Real-audio thresholds preregistered and met for every required language direction/variety.
- Device matrix reproducible and server fallback verified.
- No unapproved paid API/GPU/cost increase.
- Protected deployment upload and restart complete; backend interpreter revision independently verified.
