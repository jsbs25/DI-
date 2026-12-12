# Engineering roadmap

The work is ordered by user-visible quality and risk. A candidate does not enter production merely because its paper or demo looks impressive.

## Phase 0 — Establish ground truth
- Confirm the current primary provider route, translation configuration, language codes, PCM format, and session lifecycle against official vendor documentation.
- Verify the deployed backend revision, not only the website health endpoint.
- Record baseline p50/p90/p95 latency, ASR quality, translation quality, and resource use for Chinese ↔ Arabic.
- Add a provider/model/version field and a reproducible test-set version to each benchmark result.
- Add a real-device smoke checklist for iOS Safari/PWA, Android Chrome/PWA, and desktop browsers.

## Phase 1 — True incremental simultaneous translation
- Compare uplink chunk aggregation at 20, 40, 60, and 100 ms. Keep capture frames small if useful, but evaluate the provider's recommended network chunk size.
- Replace naive repeated whole-sentence preview calls with a bounded incremental policy: stable prefix, mutable suffix, and explicit final commit.
- Evaluate AlignAtt/LocalAgreement/read-write policies from SimulStreaming and SeamlessStreaming.
- Ensure provisional translation appears while the source speaker is still talking.
- Preserve long-range sentence context without forcing the speaker to pause.

## Phase 2 — Chinese and Arabic accuracy
- Build a parallel, human-verified test suite for Chinese ↔ Arabic, including MSA and Levantine speech.
- Evaluate ASR and translation separately to identify whether an error originates in recognition, language identification, or translation.
- Test terminology hints for names, place names, religious vocabulary, university terms, dates, money, and code-switching.
- Test accent-aware language identification without forcing incorrect source-language hints in AUTO/bidirectional mode.
- Score naturalness and meaning preservation with bilingual human review.

## Phase 3 — Independent streaming ASR and fallback
- Benchmark WhisperLiveKit with SimulStreaming/AlignAtt, Qwen3-ASR causal streaming, and suitable sherpa-onnx models.
- Verify Arabic and Chinese model coverage, model weights licenses, runtime dependencies, and CPU/GPU requirements.
- Test fallback provider failures, backpressure, stale result cancellation, audio queue overflow, and session resume.
- Do not promote a candidate until it improves quality, cost, or availability under the same benchmark conditions.

## Phase 4 — Audio capture and playback
- Compare browser microphone processing settings per platform; do not apply aggressive noise reduction that removes Arabic fricatives or Chinese consonants.
- Test echo cancellation, voice isolation, clipping, automatic gain control, resampling, and 16 kHz PCM integrity.
- Improve playback scheduling to reduce lag while retaining natural phrase boundaries and speaker identity.
- Make translated audio start promptly without interrupting the source speaker or accumulating minutes of queued audio.

## Phase 5 — Production resilience and observability
- Add safe, non-content telemetry for connection setup, first source text, first translated text, first translated audio, reconnects, and dropped frames.
- Never log raw speech or full transcripts by default.
- Add synthetic tests for 20 ms, 100 ms, delayed, duplicated, and out-of-order frames.
- Add interpreter-path health checks that report provider, model, and active backend revision without exposing secrets.
- Keep production deployment manual/controlled unless the protected data safeguards and restart mechanism are verified.

## Work loop for every research iteration

1. Inspect the current repository, open issues/PRs, CI, and deployment state.
2. Search fresh official documentation, papers, release notes, GitHub repositories, and model cards.
3. Select one measurable hypothesis; explain why it matters and what could break.
4. Build a reproducible local or isolated benchmark before modifying production code.
5. Implement the smallest safe change on a branch.
6. Add regression tests, run type-check/build/evaluation, and fix any failures.
7. Open a focused PR with results, limitations, and cost/license assessment.
8. Merge only when all required checks are green; deploy through the protected workflow.
9. Verify both site health and the specific interpreter path.
10. Update the research register, benchmark history, and next experiment.

**Never claim world-leading quality without external, current, language-specific, real-device measurements.**

## Phase 1 experiment: uplink packet aggregation
- Current capture emits 20 ms PCM16 frames. Google's Gemini 4 Live Translate guide recommends 100 ms chunks as a throughput/latency balance.
- A deterministic transport-only benchmark now compares 20/40/60/100 ms: 50/25/16.7/10 messages per second; at 100 ms, the batcher adds at most 80 ms and averages 40 ms of buffering.
- Keep production at 20 ms until a same-audio, same-provider A/B experiment measures first translated text/audio latency, translation quality, partial stability, reconnects, and packet loss for each setting.
- The new batcher is isolated under `server/interpreter/evaluation/` and is not connected to the live microphone path.
