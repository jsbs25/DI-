# ONE Sovereign Intelligence · Architecture Comparison

> **Objective**: Benchmark existing EARTH ONE (`jsbs25/DI-`) AI subsystems against leading global open-source architectures and define the non-destructive convergence path to **ONE Sovereign Core**.

---

## 1. Existing Repository Subsystems Audited (Phase 0 Baseline)

| Subsystem in `jsbs25/DI-` | Location | Current Capabilities | Structural Limitations | Disposition in ONE Sovereign Core |
|---|---|---|---|---|
| **AI Center Hub Engine** | `server/ai/hubOrchestrator.ts`, `hubContext.ts`, `hubTools.ts`, `hubVerifier.ts`, `tokenRefinery.ts` | 6 modes, ReAct tool calls, streaming thinking, RRF deep research, verification gate, ELO refinery | Request-scoped streaming; lacks cross-session durable DAG tasks & World Model simulation | **Retained & Integrated** as real-time interactive surface |
| **OneAI Multi-Model Router** | `server/oneAi/router.ts`, `db.ts`, `providers.ts` | Free-first multi-provider pool (Gemini, Groq, Cerebras, OpenRouter, NVIDIA, DeepSeek, Qwen, Workers AI, Kilo), ZDR filter, budget locks | Not unified with `oneCore/pool.ts` or `aiGateway.ts`; lacks license & safety metadata per model | **Retained & Wrapped** by unified `ModelIntelligenceRouter` |
| **OneCore Governance & Council** | `server/oneCore/masterEngine.ts`, `council.ts`, `pool.ts`, `benchmark.ts` | Domain leaderboard, dual-model cross-review, LoRA export | Isolated from `agentOrchestrator` and `unifiedTaskStore` | **Retained & Bridged** into `ModelIntelligenceRouter` & `SelfEvaluationEngine` |
| **7-Role Agent Orchestrator** | `server/agentOrchestrator/orchestrator.ts`, `roles.ts`, `db.ts` | 7 static roles (`master`, `researcher`, `browser`, `developer`, `tester`, `security`, `ops`), parallel layer execution | Static role list only; no dynamic specialist synthesis, no capability registry, no formal conflict resolution | **Preserved 100%** & upgraded via `DynamicAgentSociety` |
| **Unified Task Runtime** | `server/agentRuntime/unifiedTaskStore.ts`, `taskQueue.ts`, `worker.ts`, `scheduler.ts` | SQLite task state machine, checkpoints, idempotency keys | No canonical 15-event append-only Event Bus; no unified cross-module event replay | **Preserved** & extended by `SovereignEventBus` |
| **Dual Memory Systems** | `server/ai/memoryStore.ts` + `server/agentMemory/persistentMemory.ts` + `server/ai/mem0Client.ts` | FTS5/lexical + local `@huggingface/transformers` vectors + optional Mem0 | Fragmented across 4 DBs; lacks 6 cognitive memory planes, epistemic tags, consolidation, decay, and unified conflict resolution | **Preserved as Compatible Sources** under `UnifiedMemoryService` |
| **One Sentinel Security** | `server/agentSecurity/sentinel.ts`, `permissions.ts`, `audit.ts` | 5-tier RBAC (`read..prod_data`), emergency stop, prompt-injection sanitizer, audit log | Not enforced uniformly across skills, world model, evolution lab, and couple `001`/`002` boundaries | **Preserved & Upgraded** into `SecurityGovernanceEngine` |
| **MCP + OSIRIS + Computer Use** | `server/mcp/index.ts`, `server/agentBrowser/`, `server/agentWorkspace/`, `server/ai/osirisTools*.ts` | 60+ tools, Playwright browser, remote/local workspace containers, MCP JSON-RPC 2.0 | No pre-execution World Model risk check or unified least-privilege execution broker | **Preserved** & mediated by `ComputerIntelligence` |
| **SovereignAI Legacy Module** | `server/sovereignAi/` | Independent Gemini Interactions + skill proposal table | Separate SQLite DB (`sovereign_ai.db`) disconnected from Sentinel, OneAI Router, and 7-role orchestrator | **Preserved intact** (non-destructive); superseded for OS kernel by `server/sovereignCore/` |

---

## 2. Comparison with Global Leading Agent Operating Systems

| Dimension | LangGraph (MIT) | OpenHands (MIT) | AutoGen / AG2 (Apache-2.0) | Letta / MemGPT (Apache-2.0) | **ONE Sovereign Core (Target)** |
|---|---|---|---|---|---|
| **Execution Backbone** | Cyclic state graph + checkpoints | Event stream + Docker sandbox | Conversational message passing | Single-agent paged memory loop | **Append-only SQLite Event Bus (15 typed events) + DAG State Machine + Idempotent Replay** |
| **Multi-Agent Coordination** | Static graph nodes | Delegate subagents | Free-form group chat (high chatter) | Limited multi-agent | **Preserves 7 roles + Dynamic Capability-Scoped Agent Society + Structured Evidence Exchange (Anti-Chatter)** |
| **Memory Architecture** | External checkpointer + store | Session history + condenser | External vector add-ons | Core + Recall + Archival | **6-Plane Unified Memory (Working/Episodic/Semantic/Procedural/Project/Preference) + Epistemic Tags + Privacy Isolation** |
| **Pre-Action Simulation** | None built-in | None built-in | None built-in | None built-in | **Explicit World Model Simulator + Prediction-vs-Reality Calibration** |
| **Skill Self-Evolution** | Manual tool registration | Manual microagents | Manual tool functions | Manual tool attach | **Closed-loop Skill Intelligence: Gap → Candidate → Isolated Sandbox + Security/Func/Perf Test → Human Approval → Versioned Rollback** |
| **Model Independence** | LangChain adapters | LiteLLM | OpenAI-centric adapters | Multi-provider | **Zero-cost-first Unified Model Registry + Complexity Tiering + Distinct-Model Independent Verifier** |
| **Governance & Isolation** | Interrupt hooks | Container isolation | Basic code exec guard | Basic user scope | **5-Tier Sentinel RBAC + Couple 001/002 Boundary + Human Approval Gate + Immutable Audit + Emergency Stop** |

---

## 3. Architectural Convergence Decision

Instead of rewriting or deleting any existing module (violating Engineering Principles #2–#5), ONE Sovereign Intelligence adopts a **Strangler-Facade Kernel Pattern (`server/sovereignCore/`)**:
- All 12 kernel engines expose clean, versioned TypeScript interfaces with dedicated SQLite WAL tables (`server_data/one_sovereign_core.db`).
- Existing subsystems (`oneAiRouter`, `agentOrchestrator/roles`, `memoryStore`, `persistentMemory`, `agentSecurity/sentinel`, `mcp`, `hubTools`) are **bridged non-destructively** as compatible adapters/sources.
- Rollback is instantaneous: disabling or unmounting `/api/sovereign-core` leaves 100% of legacy endpoints and user data untouched.
