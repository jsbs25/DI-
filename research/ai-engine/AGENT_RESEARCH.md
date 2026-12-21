# ONE Sovereign Intelligence · Multi-Agent & Dynamic Society Research

> **Mandate**: Preserve all 7 existing `agentOrchestrator` roles (`master`, `researcher`, `browser`, `developer`, `tester`, `security`, `ops`) while upgrading to a capability-driven **Dynamic Agent Society** with zero wasteful agent chatter and measurable per-agent contribution.

---

## 1. Research Synthesis

- **Fixed Roles vs Capability-Scoped Execution Units**: Static role personas (e.g., early CrewAI / AutoGen) break down on hybrid tasks (e.g., data pipeline audit + security patch + benchmark verification). Modern supervisor-worker graphs (**LangGraph**, **LLMCompiler**) treat agents as **ephemeral, capability-declared execution units** instantiated with minimal tool grants and explicit completion criteria.
- **Anti-Chatter Invariant**: Empirical studies of AutoGen multi-agent dialogues show 35–60% of tokens are wasted on polite acknowledgments ("Great point, I agree!"). ONE enforces **Structured Evidence Exchange**: agents communicate exclusively via typed `EvidencePacket` records (`agentId`, `taskId`, `stepId`, `claim`, `evidenceType`, `artifacts`, `confidence`, `verified`) posted to the shared Task Blackboard.
- **Conflict Resolution Protocol**: When two agents produce conflicting claims (e.g., `DeveloperAgent` claims pass while `VerificationAgent` or `SecurityAgent` flags a defect), the Society resolves conflicts deterministically by:
  1. Deterministic tool/test evidence beats unverified assertions.
  2. `SecurityAgent` veto has highest priority on policy/safety violations.
  3. `VerificationAgent` (running on an independent model or deterministic check) arbitrates factual/functional disputes.

---

## 2. Bridging the 7 Legacy Roles + 9 Dynamic Agent Archetypes

| Legacy 7 Roles (`server/agentOrchestrator/roles.ts`) | Dynamic Archetypes in `DynamicAgentSociety` | Capability Scopes | Least-Privilege Tier |
|---|---|---|---|
| `master` | Supervisor / Coordinator | `planning`, `delegation`, `synthesis` | `read` |
| `researcher` | `ResearchAgent`, `AnalystAgent` | `web_search`, `paper_analysis`, `evidence_synthesis` | `read` |
| `browser` | `ExecutionAgent` (Web/UI) | `browser_read`, `browser_interact` (gated) | `dev` |
| `developer` | `ArchitectAgent`, `DeveloperAgent` | `repo_analysis`, `architecture`, `workspace_code` | `dev` |
| `tester` | `QualityAgent`, `VerificationAgent` | `test_execution`, `independent_verification`, `benchmarking` | `read` / `dev` |
| `security` | `SecurityAgent` | `static_scan`, `policy_audit`, `injection_check`, `veto` | `read` |
| `ops` | `DataAgent`, `ExecutionAgent` (Ops) | `telemetry`, `data_transform`, `ops_readonly` (deploy strictly Boss-gated) | `read` / `dev` |

---

## 3. Lifecycle & Resource Scheduler Controls

Every dynamic agent moves through an explicit finite lifecycle: `registered` → `assigned` → `running` → `evidence_submitted` → `terminated` (or `failed` / `revoked`).
- Hard concurrency cap per task (`maxConcurrentAgents`, default 4) and hard wall-clock/step budget prevent runaway fan-out.
- Contribution Score is computed from verified evidence packets accepted into the final task report — agents with zero measurable output are flagged for Evolution Lab pruning.
