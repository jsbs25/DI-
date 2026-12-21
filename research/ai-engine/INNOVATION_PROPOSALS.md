# ONE Sovereign Intelligence · Innovation Proposals

> **Core Thesis**: Transform EARTH ONE from a multi-model assistant into a **sovereign, event-sourced, self-verifying Autonomous Intelligence Operating Kernel** that remains 100% vendor-independent, zero-forced-cost, and cryptographically/policy bounded.

---

## Proposal 1: Event-Sourced Sovereign Kernel (Replacing Nested LLM Chains)
- **Innovation**: Every task executes on a persistent, monotonic **15-Event State Machine** (`TaskCreated` → `GoalUnderstood` → `PlanGenerated` → `AgentAssigned` → `ToolRequested` → `PermissionGranted` → `ToolExecuted` → `EvidenceCollected` → `ResultVerified` → `MemoryUpdated` → `SkillProposed` → `SkillValidated` → `TaskCompleted` / `TaskFailed` / `RecoveryStarted`).
- **Payoff**: Crash-safe cross-session recovery, deterministic idempotency keys, full causal provenance, and instant replay/auditability without burning LLM tokens on orchestration plumbing.

## Proposal 2: Capability-Scoped Dynamic Agent Society with Anti-Chatter Evidence Blackboard
- **Innovation**: Preserves all 7 existing `agentOrchestrator` roles while enabling dynamic instantiation of specialized capability units (`Research`, `Architect`, `Developer`, `Data`, `Analyst`, `Security`, `Quality`, `Execution`, `Verification`). Agents never engage in open-ended conversational ping-pong; instead they submit **typed Evidence Packets** (`claim`, `source`, `confidence`, `artifacts`) to a shared Task Blackboard with deterministic conflict resolution.
- **Payoff**: Measurable per-agent contribution, bounded resource scheduling, zero circular agent chatter.

## Proposal 3: 6-Plane Epistemic Unified Memory Service
- **Innovation**: Unifies `ai_memory.db` and `persistent_memory_facts` under one `MemoryService` across 6 cognitive planes (`working`, `episodic`, `semantic`, `procedural`, `project`, `user_preference`), tagging every record with **epistemic provenance** (`fact`, `inference`, `preference`, `model_generated`) and **privacy boundary** (`private_owner`, `couple_isolated`, `project_shared`).
- **Payoff**: Prevents hallucination feedback loops (`model_generated` cannot silently overwrite user `fact`), supports ACT-R decay + consolidation, and mathematically enforces 001/002 and user privacy boundaries.

## Proposal 4: Closed-Loop Sandboxed Skill Intelligence Foundry
- **Innovation**: When a task detects a missing capability, ONE synthesizes a versioned **Candidate Skill** (schema, permission manifest, risk level, pure sandboxed handler) and runs it through a mandatory 4-gate gauntlet:
  1. Static AST/pattern security scan (blocks `eval`, `child_process`, filesystem escape, network exfil, secret access).
  2. Permission scope least-privilege audit.
  3. Isolated functional & edge-case test execution.
  4. Latency/resource benchmark.
  Only after passing all 4 gates does the skill enter `pending_approval`; production activation strictly requires explicit human approval and supports 1-click version rollback.

## Proposal 5: Pre-Execution Causal World Model with Reality Reconciliation
- **Innovation**: Before executing high-impact actions (code modifications, file mutations, deployments, complex multi-step DAGs), `WorldModelEngine` simulates state transitions, blast radius, rollbackability, and epistemic uncertainty (`0.0–1.0`). After real execution completes, `reconcileActualOutcome()` compares predicted vs observed state to calibrate future risk estimates.
- **Payoff**: Prevents destructive surprises while strictly enforcing `isPrediction: true` so simulated outcomes are never confused with verified facts.

## Proposal 6: Strict Non-Self-Judge 12-Metric ONE Intelligence Benchmark + Evolution Lab
- **Innovation**: Combines a fixed regression benchmark and a hidden holdout suite measuring 12 OS-level metrics (task success, long-horizon completion, plan quality, tool accuracy, error recovery, memory retrieval, skill reuse, multi-agent efficiency, cost, latency, security violations, verifiability). Enforces `judgeModelId !== generatorModelId`. `ONE Evolution Lab` mines failed event trajectories to automatically generate regression tests and candidate improvement proposals (never modifying production code or security policies without approval).
