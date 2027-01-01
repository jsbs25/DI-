# Roadmap

Last verified: 2027-01-01. Main: `83cc7f507f1cce795c8b9ff03aa78a499077bf8c`.

## P0 — evidence and release integrity
- [x] Restore the charter, acceptance criteria, research register and experiment ledger on a review branch.
- [ ] Merge this documentation only after review/checks.
- [ ] Rebase the semantic-revision fix and long-session index work onto current main; PR #626/#627 are not yet verified as mainline changes.
- [ ] Resolve the production restart/health-check failure without changing deployment workflow or credentials in an interpreter PR.

## P1 — streaming event integrity
- [ ] Validate late revisions across speakers, out-of-order timestamps, partial→final transitions, duplicate IDs and bookmark metadata on current main.
- [ ] Compare linear owner lookup and indexed lookup at 1k/4k/8k segments on identical hardware; publish raw timings and environment.
- [ ] Add deterministic replay with capture, ASR and translation event timestamps.
- [ ] Measure interim target cadence during active speech; endpointing is a finalization hint, not the first-translation gate.

## P2 — real multilingual evaluation
- [ ] Obtain consented/licensed audio and reference translations for Mandarin↔MSA, Mandarin↔Jordanian/Levantine, English↔Arabic and Mandarin↔English.
- [ ] Keep audio outside Git unless redistribution is explicitly licensed; commit manifest metadata and checksums only.
- [ ] Report p50/p95 first-source, first-target and stable-prefix latency, revision/flicker, WER/CER, bilingual adequacy, segment integrity and translated-audio playback.

## P3 — browser/device evaluation
- [ ] iOS Safari/PWA, Android Chrome/PWA, desktop Chrome and Safari.
- [ ] Disable native SpeechRecognition and verify server-side continuous streaming, reconnect and playback.

## Release gate
No interpreter release until deterministic tests, TypeScript, production build, multilingual real-audio and device gates pass; protected deployment upload and restart complete; and the live backend revision is independently verified.
