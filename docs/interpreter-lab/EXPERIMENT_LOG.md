# Experiment Log

## 2027-01-01 — E-002: refresh interpreter governance against current main

### Repository snapshot
- Current main: `83cc7f507f1cce795c8b9ff03aa78a499077bf8c` (2026-12-31 12:15:11Z).
- `docs/interpreter-lab/` is absent from current main (GitHub Contents API returned 404); the earlier documentation PR #617 is still a draft and is based on an obsolete main SHA.
- Open interpreter PRs include #626 (semantic late-revision fix, based on main SHA `6c28b5b...`) and #627 (segment-owner index, stacked on #626's branch). Neither is proven merged into current main by this snapshot. #625/#619 and #622 are additional overlapping open candidates; consolidate before merging.
- Interpreter CI run #52796188420 passed for commit `2d1ec8bc...` on 2026-12-30. This is not validation of current main SHA or PR #627.
- Existing eval directory contains `benchmarkSuite.ts`, `latest-synthetic-benchmark.json`, `realAudioHarness.ts` and `runBenchmark.ts`. Synthetic results must remain distinct from real-audio quality.
- Production run #52962805662 for main SHA `83cc7f5...` failed. TypeScript and production frontend build passed; SFTP deploy step passed; panel restart step was marked success but the health check failed. Backend interpreter revision is unverified. Do not infer restart success from the step conclusion.
- PR #617 documentation branch contains the prior charter/roadmap/research/acceptance/log, but its snapshot is dated 2026-12-25 and its base is stale. This PR refreshes those records on current main.

### Hypothesis
A current-main evidence ledger with explicit separation of synthetic, real-audio and device evidence will prevent stale PR checks or synthetic latency from being treated as release acceptance.

### Work
- Recreated five governance documents on a branch based on current main.
- Refreshed model research using official Qwen streaming ASR and live-translation documentation, plus Whisper/SimulStreaming/StreamSpeech and W3C capture/audio specifications.
- Recorded current PR topology, CI evidence and production uncertainty.
- No application code, deployment workflow, secrets, .env, user data, databases, uploads, backups or panel credentials changed. No paid API or GPU enabled.

### Validation / limitations
- Documentation-only change; TypeScript and production build are not relevant to this change and were not run locally.
- No new multilingual benchmark was executed. Existing synthetic artifacts do not establish ASR or translation quality.
- No real MSA/Jordanian audio or real-device results were available in this run.
- Production revision remains unverified because the latest deployment health check failed.

### Next experiment
Rebase the #626 semantic fix and #627 index onto current main, consolidate overlapping PRs, then compare linear and indexed revision lookup at 1k/4k/8k segments on the same runner. Separately run consented MSA and Jordanian/Levantine audio with native browser SpeechRecognition disabled and report capture-to-first-source/first-target p50/p95.
