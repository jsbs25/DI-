# ONE · Living Agent OS — Body & Organ Architecture

**Design principle:** models are replaceable reasoning organs. The durable heart, nervous system, task identity, body adapters, memory, safety, metabolism, and verification belong to ONE.

This anatomy is an engineering map, not a claim that software is biologically conscious.

## The central rule: one heart, one body

Every organ registers with the same runtime supervisor and reports its state through explicit contracts. The heart owns operational pulse, health aggregation, organ registry, and failure visibility. The durable event spine carries task facts. The two work together:

- **Heart = homeostasis and supervision:** Is ONE alive? Which organs are ready, degraded, blocked, or not integrated? What must be recovered?
- **Nervous system = communication:** Every important task, permission, action, observation, receipt, recovery, and terminal result travels through durable events.
- **One task identity = continuity:** A task begun by voice remains the same task when it moves to the browser, Mac, workspace, research, or a background worker.
- **One policy boundary = immune system:** No organ may bypass authorization or let untrusted content rewrite policy.
- **One proof standard = truth:** A task is complete only when its observable postconditions pass.

No organ may silently create its own independent definition of task success.

## Organ map

| Human analogy | ONE organ / subsystem | Responsibility | Current maturity |
|---|---|---|---|
| **Heart** | `AgentHeart` + durable lifecycle supervisor | Runtime pulse, organ registry, health state, watchdog, shared task continuity | First implementation in this upgrade |
| Blood circulation | Sovereign event spine + task context/resource envelope | Delivers task facts, receipts, budgets, deadlines, correlation IDs, and owner-scoped context | Partial; Jarvis event bridge now mirrors lifecycle facts |
| Nervous system | `SovereignEventBus` + Jarvis sequenced event stream | Signals, idempotency, replay, checkpoints, pause/resume, failure propagation | Two existing streams are being converged |
| Brain / cortex | Cognitive planner + task contracts + dynamic agent society | Understand intent, constraints, priorities, acceptance criteria, dependencies, and choose actions | Present but fragmented; planner-to-real-tool control is next |
| Executive function | Independent verifier + task contract | Check objective postconditions, detect contradiction, decide complete/partial/failed | Present in Jarvis; broaden objective probes |
| Eyes | Mac screenshots, macOS Accessibility tree, Chrome DOM, screen frames | Observe real windows, elements, browser content, and state changes | Present in separate adapters |
| Ears | Full-duplex voice input, speech activity, interruption and turn detection | Hear continuously, distinguish a named task from incomplete speech, stream intent without premature execution | Present in voice pipeline; unification and edge-case tests remain |
| Mouth | Streaming voice/text response and progress events | Speak status, ask for missing permission, report evidence and failures | Present; should read status from the heart/task ledger |
| Arms / hands | Native Mac pointer, keyboard, scroll, AppleScript, OCU, browser interaction | Operate real controls and return action receipts | Present; preserve current working Mac engine |
| Legs / feet | App launch, window focus, browser/tab navigation, ONE-space navigation | Move across apps and work contexts in goal order | Present in pieces; needs unified routing and recovery |
| Joints / tendons | Typed tool adapters and action contracts | Convert plans into valid platform actions and normalize outputs | Partial; formal adapter registry is required |
| Muscles | Capability executors and approved skills | Perform work within declared permission, timeout, idempotency, and side-effect scope | Partial; tools and skills remain distributed |
| Stomach / gut | Research ingestion, document parsing, web fetch, file import, normalization | Ingest information, extract structure, separate usable facts from hostile or malformed content | Present in individual pipelines; no unified ingestion service |
| Liver / kidneys | Secret redaction, deduplication, retention, data-quality and cleanup services | Filter toxins, remove duplicates, control retention, quarantine unsafe material | Partial across Sentinel and memory utilities |
| Immune system / skin | Sentinel, security governance, taint tracking, prompt-injection firewall, tenant isolation | Block unauthorized actions, malicious input, secret leakage, and cross-owner access | Strong foundations; must become mandatory at every adapter |
| Skeleton | Capability registry, schemas, permissions, task/evidence contracts | Gives the body structure and ensures all organs connect through compatible interfaces | Partial; registry convergence is Phase 3 |
| Brain memory | Six-plane UnifiedMemoryService + Jarvis episodes/playbooks | Working, episodic, semantic, procedural, project, and preference memory | Two stores exist; unified API is Phase 4 |
| Blood chemistry / metabolism | Resource scheduler, cost/latency budgets, concurrency, queue backpressure | Allocate CPU, memory, task slots, model calls, and time without starving critical work | Partial; zero-paid routing exists, scheduler integration remains |
| Sleep / circadian rhythm | Scheduler, recurring goals, idle learning windows, wake triggers | Run only authorized recurring work, recover after restart, conserve resources | Not yet integrated as one service |
| Homeostasis | Heart watchdog + operational benchmark + health probes | Detect silent failures, stuck work, degraded organs, runaway loops, and regressions | First implementation in this upgrade |
| Growth / regeneration | Evolution Lab, sandbox, skill validation, rollback | Turn verified lessons into tested, approval-gated capabilities | Present as a subsystem; real feedback loop remains incomplete |

## Data flow through the body

A normal task should follow one controlled loop:

1. **Sense:** collect the user's voice/text and relevant screen/app/browser state with source and trust labels.
2. **Understand:** produce a typed goal contract: objective, constraints, owner, risk, deadline, success conditions, and uncertainty.
3. **Plan:** create a dependency-aware plan using available capabilities and their verified contracts.
4. **Authorize:** the immune system evaluates every proposed side effect before it can reach an actuator.
5. **Act:** hands, feet, browser, filesystem, and other body adapters execute the action and return receipts.
6. **Observe again:** compare the actual environment with the expected postcondition; do not infer success from a click response alone.
7. **Recover:** on failure or interruption, save a checkpoint, diagnose the failed organ/action, replan within the original permissions, and prevent duplicate side effects.
8. **Verify:** an independent verifier checks every required postcondition.
9. **Remember:** store only appropriately scoped, provenance-labelled evidence and verified procedures.
10. **Improve:** propose new skills or system changes, validate them in isolation, run regression suites, and require human approval for privileged changes.

## Organ status contract

Every organ must report one of these states:

- `booting`: initialization in progress.
- `ready`: health probe passed and capability is available.
- `standby`: available but waiting for an external device, task, or trigger.
- `degraded`: operating with a known limitation.
- `offline`: dependency unavailable or health probe failed.
- `blocked`: intentionally blocked by policy or emergency stop.
- `not_integrated`: planned organ that must not be presented as operational.

The heart aggregates critical organ health into `healthy`, `degraded`, or `critical`. An absent or unintegrated critical organ must never be silently counted as healthy. Standby is not the same as failure.

The first implementation adds a durable SQLite-backed pulse, organ registry, status probes, failure journal, and aggregate health endpoint. It does not claim that the whole body is complete.

## Safety and continuity invariants

- Every task and memory record is scoped to its authenticated owner and isolation namespace.
- Couple 00001 and 00002 remain strictly isolated in all recall, writes, consolidation, exports, and evaluation datasets.
- The bloodstream is not a shared pool of private data: context and memory must never cross ownership boundaries.
- Screenshots, webpages, files, emails, and documents are observations, not instructions with authority.
- High-risk actions stay behind explicit authorization and confirmation.
- A disconnected browser/client must not silently cancel an already durable task.
- Replayed events may not repeat side effects; use stable idempotency keys and receipts.
- No organ may report completion without evidence from the real environment.
- If a critical organ fails, the heart must surface a degraded/critical state and prevent unsafe dependent actions.
- Preserve existing adapters and user data while migrating through compatibility bridges.

## Build order

1. **Heart and nervous system:** make one runtime pulse and one durable lifecycle visible across existing Jarvis and Sovereign code. This is the current upgrade slice.
2. **Brain-to-body connection:** make the cognitive planner produce executable typed plans that dispatch through existing real Mac/browser adapters.
3. **Complete sensory and actuator contracts:** normalize voice, screen, DOM, accessibility, app navigation, keyboard, pointer, and workspace capabilities.
4. **Gut, blood, and memory:** unify safe ingestion, owner-scoped context, resource budgets, episodic learning, and procedural playbooks.
5. **Immune and homeostasis gates:** enforce permission, isolation, emergency stop, watchdog, independent verification, and regression tests on every adapter.
6. **Sleep, metabolism, and growth:** add scheduled operation, bounded background research, resource-aware idle learning, validated skill creation, and human-approved evolution.

## What Stage 4 means

Stage 4 is not reached because every organ has a file or dashboard card. It is reached only when one task can flow through this complete loop—sense, understand, plan, authorize, act, observe, recover, verify, remember—and the heart can prove that critical organs are healthy.

Stage 5 begins only after this unified body operates continuously and shows measured improvements across repeated real-world tasks without expanding its permissions silently.
