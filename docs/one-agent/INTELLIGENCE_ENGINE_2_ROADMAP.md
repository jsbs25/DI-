# ONE Intelligence Engine 2.0 — Foundation Roadmap

**Status:** Phases 1–6 implementation is being assembled in the dependent Draft PR chain; release acceptance remains gated on latest-head CI and external-test disclosures.  
**Reference base:** `main` at `31ce040fc0a6cdbe397a489019da2ad9df54edeb`  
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

### F3 — Memory is split across two stores (unified fact contract implemented in the dependent draft chain)

The Phase 2 `MemoryService` now routes chat-context recall and explicit remember/forget/recall, agent memory tools, and memory-admin CRUD through one authenticated owner-scoped fact interface when `ONE_AI_MEMORY_SERVICE_V2` is enabled. Legacy sessions/messages and rolling conversation history remain in their original database; only fact rows are migrated. The fact ledger carries source, confidence, importance, category, canonical key, creation/update time, optional expiry, active/superseded/deleted state, and correction lineage. Legacy migration is idempotent; deletion/expiry suppresses recall. Phase 3 adds a rollback bridge: the legacy recall index is restored only from a still-active, unexpired canonical successor, with corrected content copied back; deleted or expired facts are never resurrected. The V2 and verified-playbook switches remain disabled by default until full-chain CI and rollout acceptance. This is not a destructive bulk migration: users migrate lazily on their own authenticated memory operations.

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

### Phase 3 — Unified runtime contracts (implemented; exact-head acceptance checks pending)
- AgentExecutor creates an owner-scoped unified task envelope and mirrors safe progress checkpoints; task result, trace ID, verification summary, and stop state are recorded. Existing legacy task IDs and the existing executor remain authoritative for actual execution.
- Chat, standalone authenticated voice-tool calls, visible browser, detached/background workers, orchestrator parent/child, and MCP entries are tagged by channel and linked to the same user-scoped ledger. AgentExecutor-owned tool calls reuse the parent task rather than creating nested voice tasks.
- MCP calls use idempotency (HTTP `Idempotency-Key`, explicit request key, or JSON-RPC request ID); duplicate requests do not re-run a tool. Client-supplied `confirmed: true` is ignored. A confirmation-required MCP action receives a server-issued 15-minute one-time token in the owner-scoped confirmation store; the dedicated `POST /api/runtime/unified-tasks/:id/confirm` endpoint atomically claims the token, rechecks Sentinel permissions and executes the action once. Cancellation, expiry, replay, and cross-user access are blocked. The generic state-only resume endpoint still rejects waiting-confirm MCP jobs.
- Checkpoints contain bounded task metadata, phase, cursor, tool name/status and short notes—not prompt text, tool arguments, secrets, or private reply content. Sensitive action arguments are held only in the short-lived existing pending-confirmation store until one-time approval or expiry.
- Resume is delegated to the existing AgentExecutor/worker state machines; the unified ledger does not itself replay tool side effects. A restart cannot replay an MCP external action merely by resuming a status flag.

### Phase 4 — Specialist orchestration (existing seven roles retained; stricter completion gate implemented)
- Keep all seven roles and their existing tool allowlists. The planner, dependency graph, per-role context and bounded parallel executor remain in place.
- A subtask is no longer marked complete merely because it returned `success: true` and non-empty text. It must be terminal-completed with a completed stop reason; tool-bearing subtasks must also pass result verification for every executed step.
- Parent and child task IDs are written into the unified runtime ledger. Partial/timeout outcomes remain partial or paused and retain checkpoints; a failed child does not erase successful siblings.
- Independent model adjudication remains optional/unconfigured; deterministic result verification is not represented as a separate model judge.

### Phase 5 — Memory governance (fact service and unit coverage implemented)
- Source, confidence, importance, expiry, correction, superseding, and deletion are part of the MemoryService contract. Owner checks are enforced on reads and writes; anonymous/guest persistence is rejected.
- Correction updates the canonical successor and re-points the legacy alias so repeated corrections survive a feature-flag rollback. Rollback only restores an active, unexpired current successor; deleted/expired facts stay suppressed.
- Existing persistent-memory and MemoryService tests cover guest rejection, account isolation, old-schema additive migration, migration idempotence, correction, deletion, provenance and expiry. The complete 001/002 adversarial suite still remains a release check in the security workflow, not a manual claim based on unit coverage alone.

### Phase 6 — Continuous evaluation and operations (expanded offline gate implemented)
- The grader now reports task completion, tool-selection accuracy, schema-valid retry recovery, verified tool events, grounded completion, confirmation-gate violations, duplicate effects, p50/p95 latency, cost, and paid-call count.
- The PR gate compares against the pinned 25-case cassette baseline, requires 100% security/tool-selection/schema/grounded-completion rates, blocks duplicate effects and nonzero paid calls, and applies latency/step regression thresholds where the baseline is large enough to be statistically meaningful.
- The baseline itself remains unchanged; new metrics are reported and enforced as absolute critical gates until a reviewed richer baseline is committed. The eval output separately records `judgeStatus`; current independent judge is `not_configured`. The Live Sandbox adapter fails closed unless read-usage metering is present, and no real remote sandbox run is claimed.
- Feature switches remain rollback controls. V2 rollback restores eligible legacy facts; the release still needs the exact-head CI result and production smoke check.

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

This inventory is a starting point. The latest recorded checks are per-commit GitHub Actions runs; do not combine results from different SHAs. Tests requiring live credentials, remote browser/container services, or network access must report an explicit skipped/blocked reason rather than being marked passed. The cassette evaluation is deterministic and adapter-injected; it does not prove that a production external model or remote sandbox was invoked.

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
