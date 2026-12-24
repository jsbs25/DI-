# One Live Interpreter — Experiment Log

## 2026-12-21 — Late ASR finalization reconciliation

- **Hypothesis:** When an older partial segment is finalized after a newer speaker paragraph has appeared, the final event must replace the original run rather than append duplicate content.
- **Implementation:** PR [#572](https://github.com/jsbs25/DI-/pull/572), merged as `29cff0eb45ca668dec185cb23621f2e9c6b50f58`.
- **Change:** Semantic stitcher searches all assembled paragraphs by stable segment ID, replaces source/translation runs in place, and recomputes live state and bookmark metadata.
- **Regression:** Fixture creates an older Arabic→Chinese partial, a newer speaker paragraph, then the old segment's final event. Assertions require exactly two paragraphs, old segment identity and timestamp ownership preserved, final text updated, and newer speaker unchanged.
- **Evidence:** Merge commit patch contains the deterministic regression. This is fixture-only evidence, not real audio or dialect quality.
- **CI/deploy:** Main deployment workflow run [#741](https://github.com/jsbs25/DI-/actions/runs/50825033254) succeeded. TypeScript, production build, SFTP deployment, Node restart, and website health check all succeeded. Backend interpreter revision was not independently verified.
- **Limitations:** No real MSA/Jordanian-Levantine recording, device matrix, or measured translation latency attached.

## 2026-12-21 — Governance documentation restoration

- The requested `docs/interpreter-lab/` directory and its charter/roadmap/research/experiment/acceptance files were absent from the inspected default branch (GitHub Contents API returned 404 for each requested path).
- This PR restores a concise, evidence-labeled program record based on the verified current main commit, merged PR #572, deployment run #741, and linked primary sources.
- No application code, deployment workflow, secrets, user data, databases, or production files changed.
- Validation: documentation link/path review only; application TypeScript/build tests are not applicable to Markdown-only changes. PR CI remains authoritative for repository policy checks.
