# ONE Agent OS · Capability Stage & Upgrade Roadmap

**Assessment baseline:** repository main at 075af6379c6b79ace3d5e1a32745791d411a39e6 (2026-12-23 UTC), with the first Jarvis/Sovereign lifecycle integration proposed in PR #613.

## Executive assessment

ONE is currently at **Stage 3 — Modular Autonomous Agent**, with several Stage 4 components already implemented. It is not yet a unified personal Agent OS.

The distinction is architectural, not model-related:

- Jarvis has a real desktop execution path, durable computer-use tasks, action authorization, task contracts, receipts, and a local episodic/playbook store.
- Sovereign Core has a persisted event bus, goal planner, dynamic agent registry, six-plane memory service, skill lifecycle, governance, world model, research, and evaluation/evolution modules.
- These are still separate execution/control paths. Sovereign Core's computer broker does not replace Jarvis's real Mac relay; some of its current actions are read-only or approval-record paths.
- Jarvis's memory and Sovereign MemoryService are not yet one authoritative memory API.
- A passing isolated test suite does not prove the paired Mac or production runtime is healthy.

PR #613 begins the next step by mirroring durable Jarvis lifecycle facts into Sovereign Core. This is an integration foundation, not the completion of Stage 4.

## Capability maturity scale

| Stage | Definition | Exit condition |
|---|---|---|
| 0 · Conversational assistant | Answers questions and retains the current turn | Useful responses, no dependable action |
| 1 · Tool-using assistant | Calls bounded tools when prompted | Tool results are grounded and errors visible |
| 2 · Task automation | Runs predefined multi-step workflows | Reliable bounded workflows with explicit permissions |
| **3 · Modular autonomous agent** | Plans and executes multi-step work, observes a computer, persists some task state, recovers some failures, and stores reusable experience | Multiple subsystems work, but orchestration and memory are still fragmented |
| **4 · Unified Agent OS** | One durable task identity and control plane coordinates planning, skills, real tool adapters, memory, approvals, recovery, and independent verification | Real end-to-end tasks pass long-horizon, restart, tenant-isolation, and no-false-success acceptance tests |
| 5 · Continuous adaptive agent | Safely monitors goals/events, researches capability gaps, proposes and tests improvements, and compounds verified experience over time | Measured improvement across repeated real tasks, with human approval for risky changes |

## Stage 3 evidence already present

| Capability | Current implementation | Assessment |
|---|---|---|
| Real computer execution | Jarvis desktop relay + macOS daemon + OCU/native pointer paths | Implemented; paired-Mac acceptance is separate |
| Multi-step task lifecycle | jarvisComputerUseEngine.ts + durable task ledger | Implemented |
| Task contracts and result verification | jarvisTaskContract.ts | Implemented; objective-specific probes still need broader coverage |
| Action safety | Jarvis policy gate, taint tracking, explicit confirmation | Implemented in the Jarvis path |
| Recovery and replay | Jarvis sequenced events/checkpoints; Sovereign persisted event bus | Present in two systems, not yet one |
| Long-term memory | Jarvis episodic/playbooks + Sovereign six-plane MemoryService | Both exist, not yet unified |
| Planning | Jarvis multimodal next-step planner + Sovereign cognitive DAG planner | Both exist, no single planner currently controls the real desktop executor |
| Skill evolution | Sovereign sandbox, tests, approval and rollback | Implemented as a subsystem; real task feedback loop is incomplete |
| Evaluation | Sovereign 12-metric evaluation design and isolated acceptance suite | Not yet a calibrated, end-to-end real-world benchmark |

## Stage 4 target architecture

ONE must have one task/control plane while preserving specialized execution adapters.

1. **One task identity and event spine.** A task created by voice, chat, browser, background schedule, or computer use must be visible in one durable lifecycle with stable identity, idempotency, checkpoints, approval state, and replay.
2. **One cognitive planner.** The planner extracts objective, constraints, acceptance criteria, risk, capability requirements, and budgets; emits a dependency graph; and replans from observations and failures. It must not report a plan as executed.
3. **Real capability adapters.** macOS, browser, workspace, filesystem, MCP, communications, and research are adapters behind one registry and policy boundary. The adapters execute real operations and return structured receipts.
4. **One governance boundary.** Every side effect is checked before execution. Destructive, external, financial, account, repository-write, and production actions require the correct authority and explicit approval. Untrusted screen/web/document content can never override policy.
5. **One memory API.** Working, episodic, semantic, procedural, project, and preference memory use provenance, owner scope, retention, confidence, conflict resolution, and recall controls. Existing databases must be bridged non-destructively before any migration.
6. **One evidence-based verifier.** Each task contract defines observable postconditions. The verifier inspects real state or deterministic receipts. A model's own statement is not proof.
7. **One operational benchmark.** Measure long-horizon completion, verified completion, recovery, duplicate side effects, memory retrieval, skill reuse, latency, resource cost, and security violations on fixed and hidden cases.

## Living Agent anatomy

The heart-and-body architecture, organ ownership, status contract, and full lifecycle are specified in [ONE Agent Body Architecture](./ONE_AGENT_BODY_ARCHITECTURE.md). The central Agent Heart is now a first-class runtime component; planned organs must remain visibly `not_integrated` until their real health and execution contracts exist.

## Upgrade sequence

### Phase 1 — Unified lifecycle spine (current PR #613)

- Keep Jarvis as the real Mac execution authority.
- Mirror task creation, goal contract, action receipts, approval waits, recovery, and final verdicts into Sovereign's persisted event journal.
- Use owner-scoped task identity and event idempotency.
- Only completed_verified plus verified=true may become Sovereign TaskCompleted.
- Validate event replay, approval pause/resume, recovery, and no-false-success behavior.

**Exit gate:** PR CI green; no regressions in existing Jarvis checks; event bridge failure cannot interrupt the legacy executor. Live Mac behavior remains unclaimed until paired-device acceptance.

### Phase 2 — One planner controls real work

- Use Sovereign CognitivePlanner as the goal/constraint/acceptance planner for supported Jarvis task types.
- Preserve Jarvis screen observation and native action execution behind adapters.
- Introduce a typed plan-to-action contract; do not route to placeholder/read-only actions and call them implementation.
- Add plan checkpoints, observation feedback, bounded retries, dependency-aware re-planning, deadlines, and cancellation.
- Keep deterministic intent shortcuts only when their preconditions and postconditions are explicit.

**Exit gate:** multi-step tasks across at least three real app/browser workflows complete from one plan; injected transient failures replan; every completed step has a receipt; no duplicate side effects on replay.

### Phase 3 — Unified capability registry and execution gateway

- Register existing tools/adapters instead of rewriting them.
- Declare each capability's input/output schema, side effects, risk, required permissions, timeout, idempotency, and verifier.
- Route all Jarvis, browser, workspace, MCP, and background actions through the same policy/approval/audit boundary.
- Keep platform-specific drivers such as the native Mac daemon intact.

**Exit gate:** policy tests cover every adapter and risk class; unknown capabilities fail closed; the same task can switch adapters without changing its goal contract.

### Phase 4 — Unified memory and skill learning

- Add a non-destructive bridge from verified Jarvis episodes/playbooks into Sovereign MemoryService.
- Preserve fact/preference/inference/model-generated provenance and per-owner access controls.
- Enforce couple 00001/00002 isolation at every read, write, retrieval, consolidation, export, and test path.
- Promote a playbook only after repeated verified outcomes, sandbox checks, scope review, human approval, versioning, and rollback.

**Exit gate:** relevant memories improve a repeat task; stale/conflicting facts are handled; cross-tenant tests remain at zero leakage.

### Phase 5 — Independent verification and operations benchmark

- Expand objective postcondition probes for app launch, file creation, browser navigation, imports, and permitted communication workflows.
- Test clean boot, process restart, network loss, pairing refresh, mid-task approval, and replay of completed actions.
- Maintain fixed regression cases plus hidden holdouts.
- Report verified-completion rate separately from attempted-task success and model/text quality.

**Exit gate:** no false-success regressions; bounded long-horizon recovery; zero unauthorized side effects in the security suite; reproducible benchmark reports.

### Phase 6 — Continuous adaptive operation

- Add event-driven monitoring and user-approved scheduled goals.
- Research unknown capabilities, run isolated experiments, and propose reusable skills.
- Convert failed trajectories into regression proposals and test them before rollout.
- Allow automatic low-risk local adaptation only within explicit quotas and permissions. Keep code changes, skill publication, account actions, external sending, and production deployment behind human approval.

**Exit gate:** measured improvement over a stable baseline across repeated tasks; safe rollback is proven; no silent privilege expansion.

## Non-negotiable engineering invariants

- **Model-agnostic:** models are replaceable reasoning components. Task state, planning, tool contracts, memory, policy, recovery, and verification belong to ONE.
- **No false completion:** completed means observed postconditions passed, not that a model or tool said “done.”
- **No destructive migration:** preserve existing features, databases, environment files, user data, reader engine, and deployment behavior.
- **No couple-data leakage:** keep 00001 and 00002 private scopes isolated; never place private memories into shared learning or training pools.
- **No unapproved high-risk action:** sending, deleting, purchasing, publishing, repository writes, and production changes require explicit authorization.
- **Free-first operation:** retain the existing free-first routing and zero-paid default; do not make the Agent OS depend on a paid model endpoint.
- **No production claim from CI alone:** code/CI, paired-device acceptance, and production health are three separate gates.

## Current release status

- Current stage: **Stage 3 — Modular Autonomous Agent (with Stage 4 foundations).**
- Target of this upgrade: **Stage 4 — Unified Agent OS.**
- Active implementation slice: **Phase 1 — Unified lifecycle spine, PR #613.**
- Main branch and production remain unchanged until review, automated validation, and explicit release approval.
