# ONE Sovereign Intelligence · Unified Memory System Research

> **Mandate**: Audit existing dual memory systems (`server/ai/memoryStore.ts` + `server/agentMemory/persistentMemory.ts`), preserve them non-destructively as compatible sources, and establish a unified 6-plane `MemoryService` with epistemic provenance, consolidation, decay, deduplication, conflict resolution, versioning, and strict privacy boundaries.

---

## 1. Scientific Foundations

| Concept | Literature / Project | Design Adopted in ONE `MemoryService` |
|---|---|---|
| **Cognitive Memory Taxonomy** | Sumers et al. (TMLR 2024), *CoALA* | 6 explicit planes: `working`, `episodic`, `semantic`, `procedural`, `project`, `user_preference`. |
| **Activation & Decay** | Anderson et al. (2004), *ACT-R* | Exponential + access-reinforced decay score: $S(t) = \text{importance} \cdot e^{-\lambda \Delta t} + \alpha \ln(1 + \text{recallCount})$; `user_preference` and pinned `project` facts decay 5× slower than `working` items. |
| **Virtual Context Paging** | Packer et al. (2023), *MemGPT / Letta* (Apache-2.0) | Bounded `working` memory per task/session that automatically flushes high-salience insights into `episodic` or `semantic` planes during consolidation. |
| **Conflict & Provenance** | Mem0 (Apache-2.0) + Zettelkasten / HippoRAG (MIT) | Every memory carries `epistemicKind` (`fact` \| `inference` \| `preference` \| `model_generated`), `provenance`, `version`, and `supersedesId`. |

---

## 2. Audit of Existing Dual Memory Stores in `jsbs25/DI-`

1. **Store A — `server/ai/memoryStore.ts` (`server_data/ai_memory.db`)**:
   - Strengths: WAL SQLite, Jaccard bigram dedup, anti-pollution guard (`isTransientOrPollutingSummary`), guest blocking when `ONE_AI_SEMANTIC_MEMORY` is on, optional `mem0` bridge.
   - Gaps: Mixes preferences/projects/facts in one flat table; lacks `procedural` and `working` planes; no epistemic separation between verified facts and model guesses; no version chain.
2. **Store B — `server/agentMemory/persistentMemory.ts` (`agent_runtime.db`)**:
   - Strengths: Local `@huggingface/transformers` embedding vector support with single-flight CPU limiter (`maxConcurrent = 1`), explicit episodic event table, strict guest exclusion (`isEligiblePersistentUserId`).
   - Gaps: Disconnected from `AIHub` and `agentOrchestrator`; no decay, consolidation, or conflict resolution against Store A.

---

## 3. Epistemic & Privacy Boundary Rules

1. **Epistemic Hierarchy**: `fact` (user-confirmed / tool-verified) > `preference` (user-stated) > `inference` (derived) > `model_generated` (draft/summary). A lower-trust `model_generated` entry **can never overwrite or supersede** a verified `fact` or `preference`!
2. **Strict Tenant & Couple (`00001`/`00002`) Privacy Isolation**:
   - Every memory record enforces `ownerId` and `privacyScope` (`private_owner` | `couple_isolated` | `project_shared`).
   - Queries strictly filter `owner_id = ?` (and reject cross-owner reads even between couple accounts `00001` and `00002` unless explicitly marked shared).
   - `exportForTraining` / `consolidationToShared` **hard-blocks** any record with `privacyScope !== 'project_shared'` or `allowTraining !== true` — unauthorized private data NEVER enters shared memory or training corpora.
