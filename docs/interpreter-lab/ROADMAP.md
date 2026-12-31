# Roadmap

Last verified: 2026-12-25. Main: 46c8bcd784b02640801e34caf956b4c7d914e396.

## P0 — governance and release integrity
- [x] Establish lab directory on a dedicated branch.
- [ ] Merge documentation only after PR checks pass.
- [ ] Rebase/recreate PR #611 against current main; main still has last-paragraph-only segment lookup.
- [ ] Resolve production dependency preparation failure in issue #616 without force flags or workflow edits.

## P1 — streaming integrity
- [ ] Test late revisions across speaker turns, out-of-order timestamps, partial→final transitions, duplicate IDs and bookmark metadata.
- [ ] Add deterministic event-stream replay with capture and server event timestamps.
- [ ] Measure update cadence while speech is active; silence endpointing is a finalization hint, not the normal translation trigger.

## P2 — real bilingual evaluation
- [ ] Obtain consented/licensed audio and reference translations: Mandarin↔MSA, Mandarin↔Jordanian/Levantine, English↔Arabic, Mandarin↔English.
- [ ] Keep audio outside Git unless redistribution is explicit; commit manifest metadata and checksums only.
- [ ] Report first source hypothesis, first target translation, stable-prefix latency, revision magnitude/count, final WER/CER, human adequacy, dropped/duplicate segments and translated-audio playback metrics.

## P3 — device matrix
- [ ] iOS Safari/PWA; Android Chrome/PWA; desktop Chrome and Safari.
- [ ] Run with browser SpeechRecognition disabled and verify server-side streaming fallback.

## Release gate
No release until lint, production build, interpreter regression, multilingual acceptance and device gates pass; deployment upload and restart complete; backend interpreter revision independently verified.
