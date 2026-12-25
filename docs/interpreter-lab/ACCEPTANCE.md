# Acceptance Standard

## Test tiers
1. Deterministic event/unit tests: identity, reordering, partial/final, speaker boundaries, language/direction, timestamps and bookmarks.
2. Synthetic audio: protocol/timing only; label synthetic.
3. Consented/licensed real audio: language quality and latency.
4. Real devices: browser capture, network, playback and lifecycle.

## Required language matrix
- Mandarin ↔ Arabic: MSA and Jordanian/Levantine separately.
- English ↔ Arabic.
- Mandarin ↔ English.

## Required metrics
First source hypothesis latency; first visible target translation latency; stable-prefix commit latency; interim update cadence while speech is active; revision count and edit distance/flicker; final WER/CER and blinded bilingual adequacy; missing/duplicate/out-of-order segments; translated-audio first-play latency and underruns. Report p50/p95 per direction, dialect, browser/device and network profile.

## Device matrix
iOS Safari/PWA, Android Chrome/PWA, desktop Chrome and Safari. Run with native SpeechRecognition disabled. Record OS/browser versions, sample rate, chunk size, permission state, network and audio route.

## Gates
- Interpreter regression tests, TypeScript and production build green.
- No normal full-silence gating.
- No dropped or duplicate final segments in deterministic replay.
- Preregister real-audio adequacy/latency thresholds before measuring.
- Device tests reproducible.
- No unapproved paid API/GPU/cost increase.
- Deployment upload and restart complete; backend interpreter revision independently verified.
