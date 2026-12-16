# ONE Intelligence Engine 2.0 — Foundation Roadmap

**Status:** Phase 1 foundation in progress  
**Reference base:** `main` at `b33b1126cc01cfd24e01f0e44e97be251adf616c`  
**Scope:** AI Center / agent runtime only. No merge or production deployment is authorized by this document.

## Non-negotiable invariants

- Preserve all current AI Center, voice, browser, tool, memory, workspace, and task features. Improvements are additive; no feature may be removed, disabled, greyed out, or silently downgraded.
- Preserve account-scoped data, especially 001/002 separation. Every memory, task, trace, browser session, and workspace operation must resolve to the authenticated owner.
- Do not introduce paid model calls, mandatory registration, new API keys, or secret exposure. Keep the existing paid-call lock and per-tool confirmation policy.
- Keep the existing model adapters and AgentExecutor. Do not replace the working engine with an unrelated framework.
- No deployment, production restart, merge, destructive data migration, or change to production deployment workflows without separate approval.
- A capability is not considered complete because a module, UI control, feature flag, or route exists. It must have an end-to-end execution test and an observable result.

## Current architecture (code-level)

1. **Interaction:** `AIHub.tsx` coordinates text chat, streaming, modes, workspace, browser, memory, and task views.
2. **Context:** `contextOrchestrator.ts` builds history, intent, user memory, user profile, knowledge context, learning context, and persona state.
3. **Model routing:** `oneAi/router.ts` scores configured endpoints using privacy, capabilities, quota, health, latency, and task policy; `providers.ts` adapts Gemini/OpenAI-compatible streams.
4. **Agent loop:** `agentExecutor.ts` performs repeated reasoning → tool calls → tool results → next decision, with task IDs, retry/recovery, pause/resume, budget, confirmation, tracing, and verification.
5. **Tools:** `toolRegistry.ts` is the catalogue and permission metadata source; `toolExecutor.ts` hosts server handlers; client actions are dispatched through the client channel.
6. **Background runtime:** `agentRuntime/` provides queue, leases, worker, scheduler, notifications, and task state.
7. **Specialized orchestration:** `agentOrchestrator/` provides role-based parallel subtasks over the same AgentExecutor. Roles are currently prompt/tool-scope specializations, not seven independent model processes.
8. **Browser:** existing browser-session tools and VPS browser routes coexist with a newer Computer Use perception loop. These are distinct execution paths and must not be conflated.
9. **Memory:** legacy `aiMemoryStore` (sessions, facts, semantic scoring, mem0 sync/async lookup) is the primary chat-context path. `persistentMemory.ts` is a separate SQLite fact/event store with local embeddings and user-scoped CRUD/search routes; its existence alone does not prove chat-context integration.
10. **MCP:** `mcp/index.ts` maps ToolRegistry descriptors to JSON-RPC; `mcp/routes.ts` is the HTTP boundary. Server tools and client-only actions must be distinguished.

## Findings to close

### F1 — MCP validation was able to look like execution

Before this change, the HTTP route did not pass an `executeTool` callback. The MCP handler could return `ok: true, validated: true` without running a tool. The route now supplies the existing server tool executor; a missing executor is an explicit JSON-RPC error; client-only actions are excluded from the server MCP catalogue and cannot be called as if server-executable.

### F2 — Computer Use action loop (implemented in this branch; requires full CI)

`agentBrowser/actionLoop.ts` now delegates planning and tool selection to the existing AgentExecutor, restricts the task to the user's scoped `browser_session`, reuses the persisted confirmation token/state machine for high-risk actions, executes real Playwright/VPS browser actions, sanitizes accessibility output, and performs a fresh post-action readback plus screenshot. It refuses form filling when credential fields are present or inspection is unavailable. The in-memory UI run presentation remains bounded and is not yet independently resumable after a server restart; the underlying AgentExecutor task/checkpoint store remains durable. The new tests cover the action/approval/readback path, but the final CI run is still required before this is called release-ready.

### F3 — Memory is split across two stores (read path partially integrated in this branch)

The ordinary chat-context path still uses `aiMemoryStore` as its primary source. This branch adds a bounded, supplemental read path from the persistent facts store for authenticated users in the primary chat and voice context; voice uses lexical-only recall to protect latency, while hub chat may use the local vector embedding with a strict timeout. Guest/anonymous identities are excluded, old-memory duplicates are filtered, and the extra records are marked as user data rather than instructions. The write/update/delete paths are not yet synchronized between stores: legacy `recall_or_save_memory` still writes to `aiMemoryStore`, while persistent-fact CRUD uses its own endpoints. A canonical idempotent sync contract and deletion propagation remain open; do not run bulk migration until that contract is designed and tested.

### F4 — The evaluation suite is fragmented

There are focused scripts/tests for tool filtering, orchestration, runtime, semantic memory, persona, Computer Use, MCP, and the AI Center. These should become one explicit AI-engine regression gate without pretending that UI screenshots or unit tests alone prove end-to-end execution.

### F5 — Privacy and confirmation need cross-path invariants

Any explicitly selected privacy mode (`strict_zdr`, `no_training`, or `standard`) must never be silently rewritten by automatic fallback; only inferred privacy modes may use the documented fallback policy. High-risk and external side effects must use one confirmation contract across text, voice, MCP, browser, and background workers. A dispatched client action is not verified completion; results need a real receipt or state read-back.

## Delivery order

### Phase 1 — Baseline and reliability gate
- Inventory the existing tests and run them against the unchanged baseline.
- Add an AI-engine regression command that invokes the existing relevant tests instead of creating duplicate test logic.
- Record baseline outcomes, failures, duration, and whether any live/provider test was skipped.
- Require TypeScript, production build, focused security tests, and the AI regression gate before a PR can be considered merge-ready.

### Phase 2 — Close the three confirmed functional gaps
1. MCP real execution, explicit no-op prevention, and rejection of client-self-attested confirmation (implemented in this branch; tests added).
2. Computer Use real action/confirmation/readback loop using the existing AgentExecutor and browser tools (implemented in this branch; tests added; final CI pending).
3. Memory integration remains open: make the current chat context and persistent facts coherent without blocking live voice; retain provenance, confidence, expiry, correction, deletion, and strict user scoping.

### Phase 3 — Unified runtime contracts
- One task envelope, user ownership, trace ID, cancellation signal, checkpoint, confirmation token, and evidence format across chat/voice/browser/background/MCP.
- Resume only safe/idempotent steps; never replay an external side effect just because a worker restarted.
- Add visible task status and durable audit events without logging prompts, secrets, or private response content unnecessarily.

### Phase 4 — Specialist orchestration
- Keep current seven roles and tool allowlists.
- Add structured handoff contracts, scoped context, explicit dependency graphs, independent verification, bounded parallelism, deadline/cost limits, and partial-failure reporting.
- Do not add agents merely to increase their count.

### Phase 5 — Memory governance
- Unified identity and retrieval interface; explicit user correction and forgetting; conflict resolution and freshness; source and confidence on every stored fact.
- Test 001/002 and anonymous-session isolation with adversarial queries.

### Phase 6 — Continuous evaluation and operations
- Track task success, correct tool selection, parameter validity, grounded completion claims, confirmation violations, recovery rate, p50/p95 latency, and paid-call count.
- Compare each change with a pinned baseline. No release if a critical safety metric regresses or a feature path disappears.
- Feature flags are rollback controls, not substitutes for tests.

## Baseline test inventory (existing sources)

- `server/oneAi/router.privacy.test.ts`
- `server/mcp/mcpAndRuntime.test.ts`
- `server/ai/resultVerifier.test.ts`
- `server/agentBrowser/computerUse.test.ts`
- `server/agentMemory/persistentMemory.test.ts`
- `scripts/verify-ai-center-2.ts`
- `scripts/verify-tool-registry.ts`
- `scripts/verify-tool-executor.ts`
- `scripts/test_oai_e2e.ts`
- `scripts/test_oai_orchestrator.ts`
- `scripts/test_oai_runtime.ts`
- `scripts/test_oai_runtime_push.ts`
- `scripts/test_oai_sentinel.ts`
- `scripts/test_oai_sentinel_wiring.ts`
- `scripts/test_oai_tool_filter.ts`
- `scripts/test_semantic_memory.ts`
- `scripts/test-persona-state.ts`
- `scripts/test-guest-memory-isolation.ts`

This inventory is a starting point, not a claim that all scripts have been executed on this branch. Any test requiring live credentials, remote browser/container services, or network access must report an explicit skipped/blocked reason rather than being marked passed.

## Validation commands

```bash
npm ci
npm run lint
npm run build
npm run test:ai-engine
node --import tsx --test server/mcp/mcpAndRuntime.test.ts
node --import tsx --test server/ai/resultVerifier.test.ts server/agentBrowser/computerUse.test.ts server/agentMemory/persistentMemory.test.ts
npx tsx scripts/verify-tool-registry.ts
npx tsx scripts/verify-tool-executor.ts
npx tsx scripts/test_oai_tool_filter.ts
npx tsx scripts/test_oai_orchestrator.ts
npx tsx scripts/test_oai_runtime.ts
npx tsx scripts/test_semantic_memory.ts
```

Do not assume a command is valid solely because it appears here; verify the script exists in the target commit and report the actual exit code. No baseline score is entered until the full selected gate is run.
