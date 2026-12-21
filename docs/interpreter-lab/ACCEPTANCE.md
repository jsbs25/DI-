# One Live Interpreter — Acceptance Standard

## A. Functional correctness
- [ ] Continuous audio is forwarded while the speaker is talking; no silence-only normal path.
- [ ] Interim source text and provisional target translation can update before utterance end.
- [ ] Stable prefixes do not regress; provisional suffixes can be revised in place.
- [ ] Late partial/final events update the matching stable segment ID regardless of later paragraphs.
- [ ] No duplicated, lost, reordered, or cross-speaker text.
- [ ] Finalization flushes outstanding translation and audio before session close.
- [ ] Server streaming works with browser SpeechRecognition absent or disabled.

## B. Required language corpus
Run identical recordings in both directions:
1. Mandarin Chinese ↔ MSA Arabic.
2. Mandarin Chinese ↔ Jordanian/Levantine Arabic.
3. English ↔ Arabic.
4. Chinese ↔ English.

Each fixture must include speaker turns, overlap/noise where consented, short and long utterances, numbers/names, revisions, and natural pauses. Keep source audio provenance and consent documented.

## C. Required measurements
Report per direction and per device, with sample count and p50/p95:
- first source hypothesis latency from audio capture timestamp;
- first visible target translation latency;
- target update interval while speech continues;
- stable-prefix commit latency;
- revision count and revision magnitude;
- dropped/duplicated segment rate;
- final source WER/CER and translation adequacy judged by bilingual raters;
- translated audio first-play latency, underruns, and completion loss;
- CPU/memory/network usage and cost per audio minute.

No numeric release threshold is claimed until a reproducible baseline corpus and current product SLO are committed. Never substitute synthetic fixtures for real speech metrics.

## D. Device matrix
- iOS Safari and installed PWA, recording exact iOS/Safari version and audio route.
- Android Chrome and installed PWA, recording Android/Chrome version and audio route.
- Desktop Chrome and Safari.
- Run with native SpeechRecognition disabled to prove server-side independence.
- Include permission denial, device unplug/replug, Bluetooth route switch, background/resume, network interruption, and long-session cases.

## E. Evidence and release gates
- Attach raw machine-readable benchmark output and fixture manifest to the PR.
- Separate deterministic fixture results from real speech/device results.
- All required TypeScript, production build, relevant regression, security and multilingual checks must pass on the exact PR head.
- Document known failures and cost review. No new paid API or GPU without explicit approval.
- Protected deployment must upload and restart successfully; website health is not proof of interpreter revision. Verify a runtime revision endpoint or label backend revision unverified.
- No merge/deploy when any mandatory gate is failing, skipped without an approved exception, or unmeasured.
