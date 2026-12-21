# ONE Sovereign Intelligence · Global Intelligence Architecture Research

> **Status**: Phase 1 Research Deliverable (Evidence-Grounded)  
> **Repository Audited**: `jsbs25/DI-` (EARTH ONE · 独一)  
> **Scope**: Synthesis of cognitive architectures, agent paradigms, autonomous research & execution, memory systems, skill evolution, model inference/routing, and safety/verification engineering.

---

## 1. Cognitive Architectures (A)

| Architecture / Theory | Seminal Source | Core Mechanism | Engineering Lesson for ONE Sovereign Core |
|---|---|---|---|
| **SOAR** | Laird, Newell, Rosenbloom (1987); Laird (2012), *The Soar Cognitive Architecture* (BSD-3-Clause open source) | Problem-space search, working/procedural/episodic/semantic memory separation, impasse-driven subgoaling, chunking (compiling deliberative solutions into fast procedural rules) | When ONE hits a capability gap or step failure ("impasse"), automatically spawn a subgoal (research or skill proposal) and compile verified solutions into reusable Procedural Memory / Skills. |
| **ACT-R** | Anderson et al. (2004), *An Integrated Theory of the Mind* (LGPL-2.1) | Declarative chunks with base-level activation decay ($B_i = \ln \sum t_j^{-d}$) + spreading activation; symbolic production rules gated by utility learning | Directly informs ONE's `MemoryService` decay curve and utility-weighted retrieval rather than naive chronological slicing. |
| **LIDA** | Franklin et al. (2014), *LIDA: A Systems-level Architecture for Cognition, Emotion, and Learning* | Cognitive cycle: Perception → Workspace → Broadcast (Global Workspace) → Action Selection → Learning | Maps cleanly onto ONE's Event-Driven Bus where salient evidence/events are broadcast across subscribed engines without tangled nested LLM calls. |
| **Global Workspace Theory (GWT)** | Baars (1988); Dehaene et al. (2017) | Specialized unconscious modules compete to post high-salience representations to a shared Global Workspace | Justifies ONE's shared Task Blackboard + typed Event Bus rather than unconstrained agent-to-agent chat loops. |
| **Hierarchical & Causal Reasoning / World Models** | Ha & Schmidhuber (2018) *World Models*; LeCun (2022) *JEPA / Autonomous Machine Intelligence*; Pearl (2009) *Causality* | Latent/explicit transition dynamics $s_{t+1} = f(s_t, a_t) + \epsilon$ enabling counterfactual rollouts before physical/system side effects | ONE must maintain an explicit pre-execution `WorldModel` simulator for code edits, filesystem mutations, deployments, and multi-step workflows, strictly separating `prediction` from `observed_fact`. |

---

## 2. Agent Architectures (B)

- **ReAct** (Yao et al., ICLR 2023): Interleaves reasoning traces with grounded environment actions; vulnerable to horizon drift without an explicit outer plan.
- **Plan-and-Execute / ReWOO / LLMCompiler** (Wang et al., 2023; Kim et al., ICML 2024): Separates upfront DAG planning from parallel independent tool execution, reducing latency and token burn by 2–3×.
- **Reflexion & Critic-Guided Self-Refinement** (Shinn et al., NeurIPS 2023): Stores verbal failure reflections in episodic memory to improve subsequent trials without weight updates; requires **independent verifier** to avoid confirmation bias (Huang et al., ICLR 2024, *Large Language Models Cannot Self-Correct Reasoning Yet*).
- **Supervisor-Worker & Hierarchical Multi-Agent Systems**:
  - **LangGraph** (MIT License): Durable stateful graph execution with checkpointing, interrupts for human-in-the-loop approval, and time-travel replay.
  - **AutoGen / AG2** (CC-BY-4.0 / Apache-2.0): Multi-agent orchestration; lesson learned: unconstrained group chat leads to token explosion and circular chatter → ONE enforces **structured evidence exchange** and **anti-chatter budgets**.
  - **CrewAI** (MIT) & **OpenAI Agents SDK** (MIT): Role/capability-based handoffs and guardrails.

---

## 3. Autonomous Research, Browser & Software Engineering Execution (C)

- **Deep Research Agents**: Multi-hop query decomposition → parallel retrieval → RRF reranking → gap detection → secondary hop → citation-grounded synthesis (validated in STORM, Shao et al., NAACL 2024, MIT License).
- **Software Engineering Agents**:
  - **SWE-agent** (Yang et al., NeurIPS 2024, MIT License) & **OpenHands / OpenDevin** (MIT License): Demonstrate that structured Agent-Computer Interfaces (ACI), isolated execution sandboxes, and deterministic test execution outperform raw shell loops.
  - **Aider** (Apache-2.0): Repo-map indexing + surgical diff editing + automatic lint/test verification.
- **Computer Use & Browser Agents**:
  - **Playwright Accessibility Tree + DOM/Vision Hybrid Perception** (already partially present in `server/agentBrowser/playwright.ts` and `perception.ts`), paired with strict domain allowlists and action confirmation gates.
- **Long-Horizon Task Execution**: Requires durable event-sourced state machines (inspired by **Temporal.io**, MIT License) with idempotency keys, heartbeats, cancellation tokens, and crash-safe resumption.

---

## 4. Memory Systems (D)

- **CoALA Framework** (Sumers et al., TMLR 2024, *Cognitive Architectures for Language Agents*): Formalizes four memory types — Working, Episodic, Semantic, Procedural — plus explicit read/write/consolidation operations.
- **MemGPT / Letta** (Packer et al., 2023, Apache-2.0): Virtual context management paging between limited working context and durable external storage.
- **Mem0** (Apache-2.0, already optionally integrated via `server/ai/mem0Client.ts`): Fact extraction + deduplication + conflict updates.
- **HippoRAG** (Gutiérrez et al., NeurIPS 2024, MIT) & **GraphRAG** (Microsoft, MIT): Multi-hop associative retrieval combining lexical/vector scores with structured relations.
- **Key Requirement for ONE**: Strict epistemic tagging (`fact`, `inference`, `preference`, `model_generated`) and strict tenant/couple (`00001`/`00002`) isolation boundaries.

---

## 5. Skill Intelligence Systems (E)

- **Voyager** (Wang et al., 2023, MIT License): Automatic curriculum + iterative code synthesis + self-verification + growing **Skill Library** indexed by description embeddings.
- **LATM (Large Language Models as Tool Makers)** (Cai et al., ICLR 2024): Strong model synthesizes and tests a reusable tool; lightweight model invokes it at near-zero cost.
- **Model Context Protocol (MCP)** (Anthropic, MIT License — already implemented in `server/mcp/index.ts`): Standardized JSON-RPC 2.0 tool discovery, input schema validation, and read/destructive/idempotent annotations.
- **Production Safety Gap**: Voyager/LATM assume single-user sandboxes; ONE MUST add static security scanning, least-privilege declaration checks, functional + latency tests, explicit human approval, versioned registry, and instant rollback before any candidate skill enters production.

---

## 6. Model Routing, Local Inference & Distillation (F)

- **RouteLLM** (Ong et al., 2024, Apache-2.0) & **FrugalGPT** (Chen et al., 2023): Dynamic query-complexity routing between fast/cheap models and strong models yields 50–80% cost reduction at equal or higher quality.
- **Mixture-of-Agents (MoA)** (Wang et al., 2024, Apache-2.0): Cross-model proposer + distinct aggregator/verifier outperforms any single constituent model.
- **Local & Distributed Inference**: `llama.cpp` (MIT), `Ollama` (MIT), `vLLM` (Apache-2.0), GGUF quantization (Q4_K_M / Q8_0) for zero-cost private execution.
- **Preference & SFT Distillation**: QLoRA (Dettmers et al., NeurIPS 2023, MIT), DPO (Rafailov et al., NeurIPS 2023) — already scaffolded in `server/ai/tokenRefinery.ts` and `scripts/one_core_qlora_train.py`, requiring strict privacy filtering so private user records never enter training datasets.

---

## 7. Security, Governance & Independent Verification (G)

- **OWASP Top 10 for LLM Applications (2025)**: Indirect Prompt Injection (`LLM01`), Sensitive Information Disclosure (`LLM02`), Excessive Agency (`LLM06`).
- **Dual-LLM / CaMeL Pattern** (Willison 2023; Debenedetti et al., 2025 *Defeating Prompt Injections by Design*): Separate untrusted data processing from privileged control flow; enforce capability-based permissions at the tool executor boundary, never relying solely on prompt instructions.
- **Independent Verification Invariant**: Per Huang et al. (ICLR 2024) and SWE-bench best practices, **the generator model must never act as the sole evaluator**; deterministic checks (schemas, tests, exit codes, URL/citation audits) take precedence, backed by a distinct reviewer model.
