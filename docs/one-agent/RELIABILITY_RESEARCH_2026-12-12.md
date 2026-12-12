# One AI reliability research — 2026-12-12

## Purpose

Study mature agent runtimes and open-source implementations, then adopt the engineering principles that fit One without replacing its existing provider routing, tools, memory, browser, workspace, or authorization model.

This is an engineering review, not a framework migration proposal.

## Sources reviewed

- [OpenAI Agents SDK](https://developers.openai.com/api/docs/guides/agents/sdk) — code-first agent runtime, tool loop, handoffs, guardrails, resumable run state, sandbox agents, tracing, and evaluation.
- [OpenAI Agents: Integrations and observability](https://developers.openai.com/api/docs/guides/agents/integrations-observability) — structured traces for model calls, tool calls, handoffs, guardrails, and custom spans.
- [Anthropic: Building effective agents](https://www.anthropic.com/research/building-effective-agents) — distinguish deterministic workflows from agents; keep tool interfaces clear; use environmental ground truth; add evaluator-optimizer loops where evaluation criteria are explicit.
- [Anthropic: How tool use works](https://platform.claude.com/docs/en/agents-and-tools/tool-use/how-tool-use-works) — tool calls are structured requests; the application executes them and returns results; free-form parsing should not replace structured tool contracts.
- [Anthropic: Parallel tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/parallel-tool-use) — parallelize independent read-only calls; keep side-effecting or order-dependent work sequential; return a result for each requested call.
- [OpenHands architecture](https://github.com/All-Hands-AI/OpenHands/blob/main/docs/architecture.md) — separate the user-facing canvas from the Agent Server and runtime services; front ends render/dispatch, while backend services own execution and sandboxing.
- [OpenHands runtime architecture](https://docs.openhands.dev/openhands/usage/architecture/runtime) — an event/observation loop connects the agent with isolated execution environments.
- [Browser Use](https://github.com/browser-use/browser-use) — persistent browser sessions with a real browser/CDP execution layer; session and tool outputs are returned to the agent as observations.

## Patterns that fit One

### 1. Distinguish dispatch, execution, acknowledgement, and verification

A tool request being accepted or dispatched is not proof that a device action completed. A successful tool response is not always proof that the user's full goal was achieved.

One already records tool lifecycle events and verification checks. The first reliability correction therefore makes an unacknowledged client-side dispatch fail deterministic verification instead of being marked verified.

### 2. Treat tool schemas as executable contracts

Every tool should declare its purpose, inputs, side-effect class, authentication/confirmation requirements, timeout, retry policy, and the evidence needed to verify success. Avoid relying on model prose to infer whether an operation completed.

### 3. Use parallelism only for independent reads

One already batches safe read-only calls. Keep writes, external actions, browser interactions with shared page state, and dependent operations sequential unless an explicit dependency-aware execution plan proves they can be parallelized safely.

### 4. Keep UI and execution responsibilities separate

The AI Center should display authoritative backend task state and execution traces. It should not infer that a task has completed merely because a request was sent or a UI animation ended.

### 5. Make reliability measurable

Add deterministic contract tests to CI, then progressively add end-to-end suites for real browser execution, container selection, task recovery, memory isolation, model tool selection, and final goal verification. Do not treat a passing build as proof of live runtime availability.

## First implementation in this change

- resultVerifier.ts rejects dispatched: true before any tool-specific verifier runs; a separate acknowledgement/read-back result is required before the action can be verified.
- Browser-opening tools retain their stricter page-visible verification message.
- resultVerifier.test.ts covers dispatch versus acknowledgement, successful server-side acknowledgement, real browser evidence, and failed calls.
- The agent security workflow runs this deterministic verifier contract suite on every push and pull request.

## Follow-up engineering sequence

1. Add tool-contract coverage checks: every mutating/external tool must have an explicit acknowledgement or verification policy.
2. Add run-state transition tests for pause, resume, waiting-confirmation, cancellation, and duplicate submission.
3. Add deterministic routing tests for natural-language prompts and tool-subset recovery.
4. Add integration checks for browser/container backend selection and runtime readiness.
5. Add end-to-end goal acceptance tests that compare requested outcomes with recorded evidence, not model-written claims.

## Scope and compatibility

This change does not add a paid provider, change provider priority, remove any tool, alter production secrets, change persistent user data, or automatically merge/deploy. The change is limited to verification semantics, tests, CI coverage, and this research record.
