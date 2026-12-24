# One Live Interpreter — Roadmap

Last reviewed: 2026-12-21. Baseline: `6ffb1809606ed334e75ebd06682f4e387c71c5bf`.

## P0 — Correct conversation assembly
- [x] Preserve late ASR revisions by stable segment ID across already-created semantic paragraphs (PR #572 merged as `29cff0eb45ca668dec185cb23621f2e9c6b50f58`).
- [ ] Run merged revision regression against current main and retain the test in required CI.
- [ ] Add out-of-order translation-event regression, not only ASR finalization.
- [ ] Verify speaker, language direction, timestamp, and bookmark ownership remain unchanged on revision.

## P1 — Prove true incremental translation
- [ ] Record continuous audio chunks and server event timestamps for a fixed Mandarin↔MSA/Jordanian-Arabic corpus.
- [ ] Measure first visible translation latency, update interval during speech, stable-prefix latency, revision rate, final adequacy, and dropped/duplicated text.
- [ ] Compare streaming mode with a silence/end-of-utterance baseline using identical recordings.
- [ ] Add English↔Arabic and Chinese↔English after the priority pair is stable.
- [ ] Test translated audio deltas, queue underruns, playback interruption, and end-of-session flush.

## P2 — Browser and device matrix
- [ ] iOS Safari browser and installed PWA.
- [ ] Android Chrome browser and installed PWA.
- [ ] Desktop Chrome and Safari.
- [ ] Record OS/browser versions, microphone route, sample rate, actual chunk cadence, permission state, background/lock behavior, and playback latency.
- [ ] Verify server-side streaming without any SpeechRecognition implementation.

## P3 — Production release evidence
- [ ] Required CI green on the exact PR head.
- [ ] Multilingual acceptance artifacts attached to the PR.
- [ ] No paid usage/capacity increase without approval.
- [ ] Protected deployment workflow completes upload, restart, and health check.
- [ ] Verify deployed interpreter revision through a dedicated runtime revision signal before claiming activation.

## Current known state
- PR #572 is merged; its regression covers a delayed final ASR segment updating its original paragraph after a newer speaker paragraph exists.
- Main deployment run #741 completed TypeScript, production build, SFTP upload, Node restart, and website health check successfully.
- The deployment job skipped the explicit "Validate deployment secrets configured" step, but the protected SFTP and panel restart steps succeeded. No backend interpreter revision endpoint was verified.
- No reproducible real-device MSA/Jordanian Arabic benchmark artifact was found in this run. Do not infer language quality or latency.
