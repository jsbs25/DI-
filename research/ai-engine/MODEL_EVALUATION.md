# ONE Sovereign Intelligence · Model Evaluation & Adaptive Routing Research

> **Mandate**: Zero vendor lock-in, zero mandatory paid walls, complexity-tiered routing (lightweight for simple, strong for complex, independent distinct model for verification), strict cost budgets, and full license/modality/local-run transparency.

---

## 1. Multi-Provider Model Landscape Audited in `jsbs25/DI-`

| Model Family / Profile | Provider / Local Runtime | Context | Modalities | License | Local Capable | Recommended Sovereign Role |
|---|---|---|---|---|---|---|
| `gemini-helium` / `gemini-4-hydrogen` | Google Gemini (Free Tier) | 1M | Text, Vision, Audio, Video, Tools | Proprietary (API) | No | Complex Reasoning, Deep Research, Code Architecture |
| `gemini-3.5-flash-lite` | Google Gemini (Free Tier) | 1M | Text, Vision, Tools | Proprietary (API) | No | Fast Triage, Query Expansion, Simple Chat |
| `llama-3.3-70b-versatile` / `llama-3.1-8b-instant` | Groq / Cerebras / Workers AI | 128K | Text, Tools | Llama 3.3 Community License | Yes (GGUF/Ollama) | Sub-300ms Fast Lane, Independent Verifier |
| `qwen-3-32b` / `qwen3` | Cerebras / DashScope / Ollama | 128K | Text, Code, Tools | Apache-2.0 | Yes (Ollama/vLLM) | Multilingual ZH/EN/AR, Independent Reviewer |
| `deepseek-v3` / `deepseek-r1` | DeepSeek / OpenRouter / Ollama | 64K–128K | Text, Reasoning, Code | MIT License | Yes (Distilled GGUF) | Deep Reasoning, Math/Code Proposer or Critic |
| Local `ollama` / `llama.cpp` | User Host (`127.0.0.1:11434`) | 8K–128K | Text, Code | MIT / Apache-2.0 | **Yes (100% Offline)** | Strict ZDR Private Tasks, Offline Zero-Cost Fallback |

---

## 2. Routing Theory & Anti-Self-Judge Rule

1. **Complexity-Tiered Routing** (informed by *RouteLLM*, Ong et al. 2024, Apache-2.0, and *FrugalGPT*, Chen et al. 2023):
   - **Tier 1 (`simple` / `triage`)**: Lightweight high-TPS free/local models (`latency` weight 0.45, `cost` weight 0.30). Never wastes frontier/expensive quota on greetings, lookups, or formatting.
   - **Tier 2 (`standard` / `tools`)**: Balanced tool-reliable models (`quality` 0.40, `toolReliability` 0.25, `latency` 0.20, `health` 0.15).
   - **Tier 3 (`complex` / `deep_reasoning` / `architecture`)**: Strongest available reasoning/coding models (`quality` 0.55, `context` check, `health` 0.25).
2. **Independent Verifier Invariant** (informed by Huang et al., ICLR 2024):
   - `selectVerifierModel(generatorModelId)` strictly excludes `generatorModelId` and prefers a **distinct provider & model family** (e.g., Gemini generates → Qwen/Llama/DeepSeek critiques, or vice versa).
   - Deterministic validators (schema, syntax, exit codes, citation range checks) always run before LLM critique.
3. **Failover & Budget Caps**:
   - Circuit breaker tracks per-model consecutive failures + cooldown windows (`rate_limited`, `quota_exhausted`, `timeout`, `upstream_5xx`).
   - Hard `maxCostUsd` budget cap (default `$0.00` for free-only tier) prevents surprise billing.

---

## 3. Unified Model Registry Schema Implemented in Phase 7

Every model registered in `server/sovereignCore/modelRouter.ts` tracks:
- `id`, `provider`, `upstreamModelId`, `family`, `tier` (`lightweight` | `balanced` | `strong` | `local`)
- `capabilities` (`reasoning`, `coding`, `research`, `tools`, `structuredOutput`, `multilingual`)
- `contextLength`, `modalities` (`text`, `image`, `audio`, `video`)
- `avgLatencyMs`, `qualityScore`, `availability` (`healthy` | `degraded` | `cooldown` | `offline`)
- `costPer1mTokensUsd`, `resourceProfile` (`low` | `medium` | `high`)
- `license`, `localCapable`, `safetyConstraints` (`zdr`, `noTraining`, `maxRiskLevel`)
