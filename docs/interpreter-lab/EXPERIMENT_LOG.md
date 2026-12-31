# Experiment Log

## 2026-12-25 — E-001: restore governance and revalidate late-revision fix

### Repository snapshot
- Main SHA: 46c8bcd784b02640801e34caf956b4c7d914e396.
- PR #611 remains open; head eb0c9df297d3ac4944789efa31ec7bf33e11e76a; its recorded base is 7962d07eeafc3dea590b82d0bf1bf462ff1c009b.
- PR #611 head checks: semantic stitching/TypeScript/production build passed; library regression/production build passed on 2026-12-23. These predate current main and are not fresh validation against current main.
- Current main semanticStitch.ts still checks only last paragraph segmentIds; the late-revision fix is not in current main.
- docs/interpreter-lab/ was absent on current main (Contents API 404).
- Latest production workflow #51785523155 for main SHA 46c8bcd failed. Production interpreter revision is unverified.
- Open issues #616 (production dependency preparation) and #615 (real MSA/Jordanian Arabic audio benchmark).

### Hypothesis
Restoring an evidence ledger prevents deterministic code checks from being misreported as real bilingual/device acceptance and exposes stale PR validation.

### Work and results
Created this lab documentation on a dedicated branch. No application code, workflow, secrets, user data, databases, uploads or deployment settings changed. Main still has last-paragraph-only lookup. PR #611 has 2/2 successful checks at its old head/base; no fresh rebase validation. Real audio/device metrics unavailable; none claimed. Deployment failed: https://github.com/jsbs25/DI-/actions/runs/51785523155.

### Next experiment
Rebase/recreate the late-revision change on current main, rerun interpreter tests, TypeScript and build. Reproduce issue #616 with the exact production install commands and lockfile in isolated CI. Then run consented MSA/Jordanian Arabic fixtures with capture-to-event timestamps and report p50/p95.
