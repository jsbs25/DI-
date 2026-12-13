# One Live Interpreter Lab

**Mission:** make One a best-in-class simultaneous interpreter. A speaker must see and hear useful translation while they are still speaking. Waiting for a completed sentence is a fallback failure, not the product experience.

This is an engineering program, not a promise that One already beats Apple Translate or Google Translate. Claims are earned through reproducible, language-specific tests and real-device evaluation.

## Product principles

1. **Translate while listening.** Audio capture, recognition, translation, text display, and translated audio playback run as overlapping streams.
2. **Show provisional meaning early, then refine it.** Keep one live preview for the active utterance; revise it as more context arrives; commit only stable output to history.
3. **Never fragment meaning just to look fast.** A low-latency policy must balance early output with enough context to avoid broken syntax, wrong names, and misleading partial clauses.
4. **Do not depend on browser-native speech recognition.** Safari and other browsers must use the same server-side streaming path; native browser recognition is optional only.
5. **Measure honestly.** Latency begins at the first audible input frame, not the last microphone packet. Report p50/p90/p95 and language-pair results, not a single flattering number.
6. **Protect the product.** Preserve existing translation features, user data, secrets, environment files, uploads, databases, and deployment controls. Do not enable a new paid provider or incur new usage costs without an explicit cost review.

## Current implementation in One

The production code lives in `server/interpreter/` and `src/services/interpreter/`.

- Primary live route: Google Gemini 4 Live Translate, using persistent bidirectional audio sessions and synchronized input/output transcripts.
- Audio framing: sequenced PCM16 transport, with the server decoding the frame header before passing PCM to the provider.
- Interim UI: one provisional segment is updated while the speaker continues; authoritative live output supersedes the speculative preview.
- Fallback route: live transcription plus streaming provisional translation; finalized output remains the persisted transcript.
- Browser recognition: an optional accelerator only; server-side streaming ASR is the cross-browser path.
- Latency metrics: first source text, first translated text, and first translated audio are measured from the first detected audible frame in the utterance.

Recent merged implementation:
- [PR #414 — restore interim translation previews in the default V2 frame mode](https://github.com/jsbs25/DI-/pull/414)
- [PR #415 — stream fallback translation and measure utterance latency](https://github.com/jsbs25/DI-/pull/415)
- [Production deployment workflow](https://github.com/jsbs25/DI-/actions/runs/49020219387)

The latest deployment copied 1,632 files using the protected SFTP workflow and the production health endpoint returned `HEALTH OK`. The deploy log explicitly says the Enzonic panel API restart was skipped because `PANEL_URL`, `PANEL_API_KEY`, and `PANEL_SERVER_ID` were empty. Therefore, the deployment is uploaded and the site health check passed, but the new server process loading the latest backend code must still be verified independently. Do not report a health endpoint response as proof that a specific interpreter backend revision is active.

## Research and benchmark index

- [Research register](./RESEARCH_REGISTER.md): official APIs, papers, and open-source implementations worth evaluating.
- [Acceptance standard](./ACCEPTANCE_STANDARD.md): latency, streaming, accuracy, and reliability gates.
- [Roadmap](./ROADMAP.md): ordered engineering experiments and release gates.
- [Experiment log](./EXPERIMENT_LOG.md): dated hypotheses, reproducible measurements, decisions, and limitations.

## Definition of success

One is not declared best-in-class because a model vendor claims low latency, because a benchmark passes, or because a preview appears quickly. It must demonstrate:

- continuous incremental translation before the speaker finishes;
- high semantic accuracy on Chinese ↔ Arabic, including Modern Standard Arabic and common Levantine speech, plus other priority language pairs;
- stable phrase grouping and punctuation without chopped or duplicated output;
- clear first-token, end-to-end, and speech playback latency under real network conditions;
- robust performance on iOS Safari, Android browsers, desktop browsers, and installed PWA builds;
- graceful recovery from provider timeouts, packet loss, reconnects, and browser audio interruptions;
- repeatable benchmark results against public references and current versions of Apple Translate and Google Translate.
