import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AgentRunInput, AgentRunResult } from '../server/ai/agentExecutor.ts';
import type { VoiceToolContext } from '../server/ai/toolExecutor.ts';
import type { SovereignPlanStep } from '../server/sovereignCore/cognitivePlanner.ts';
import {
  createNoOverwriteWorkspaceFileHandler,
  createOwnerRepositoryReadHandler,
  runSovereignAgentSubtask,
} from '../server/sovereignCore/agentExecutionBridge.ts';
import type { SovereignPrincipal } from '../server/sovereignCore/types.ts';
import type { fetchAndExtract } from '../server/webFetcher.ts';

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    passed += 1;
    process.stdout.write(`  PASS ${name}\n`);
  } catch (error) {
    failed += 1;
    process.stdout.write(`  FAIL ${name}: ${error instanceof Error ? error.message : String(error)}\n`);
  }
}

function makeStep(assignedArchetype: string, stepId = 'step_agent'): SovereignPlanStep {
  return {
    stepId,
    title: 'Run a governed sub-goal',
    description: 'Use only the task-scoped approved tools.',
    assignedArchetype,
    requiredCapabilities: ['reasoning'],
    requiredTools: [],
    dependsOn: [],
    verificationCriterion: 'At least one real tool receipt passes deterministic verification.',
    riskLevel: 'low',
    estimatedDurationSec: 30,
    status: 'running',
    attempts: 1,
  } as SovereignPlanStep;
}

const principal: SovereignPrincipal = {
  userId: 'user_sovereign_test',
  memberNumber: '00001',
  isBoss: true,
  tier: 'prod_data',
  isolationNamespace: 'couple_00001_private',
};

function makeResult(taskId: string, options: Partial<AgentRunResult> = {}): AgentRunResult {
  return {
    success: true,
    reply: 'The requested sub-goal was completed using the approved tool scope.',
    taskId,
    taskStatus: 'completed',
    resumed: false,
    steps: [{
      step: 1,
      tool: 'lookup_live_knowledge',
      argsSummary: 'query',
      ok: true,
      resultSummary: 'A real deterministic knowledge lookup completed.',
    }],
    clientToolCalls: [],
    researchSources: [],
    movieResults: [],
    stoppedReason: 'completed',
    plan: null,
    totalTokens: 120,
    verification: {
      verified: true,
      checks: [{
        step: 1,
        tool: 'lookup_live_knowledge',
        pass: true,
        evidence: 'Tool returned a non-empty deterministic result.',
      }],
      gaps: [],
      modelCheck: null,
    },
    ...options,
  } as AgentRunResult;
}

async function main(): Promise<void> {
  const originalPaid = process.env.ONE_AI_ALLOW_PAID;
  const originalTextTools = process.env.ONE_AI_TEXT_TOOLS;
  process.env.ONE_AI_ALLOW_PAID = '0';
  process.env.ONE_AI_TEXT_TOOLS = '1';

  try {
    await check('Analyst subtask delegates to the existing free AgentExecutor', async () => {
      const captured: AgentRunInput[] = [];
      const result = await runSovereignAgentSubtask({
        taskId: 'sov_task_a',
        sessionId: 'session_a',
        principal,
        step: makeStep('AnalystAgent'),
        goal: 'Analyze this request using available evidence.',
      }, {
        runner: async (input) => {
          captured.push(input);
          return makeResult(input.taskId || 'test-agent-task');
        },
      });
      assert.equal(captured.length, 1);
      const agentInput = captured[0]!;
      assert.equal(agentInput.userTier, 'free');
      assert.equal(agentInput.authUserId, principal.userId);
      assert.equal(agentInput.memberNumber, '00001');
      assert.ok(agentInput.allowedTools?.includes('lookup_live_knowledge'));
      assert.ok(!agentInput.allowedTools?.includes('github_write'));
      assert.ok(!agentInput.allowedTools?.includes('vps_run_command'));
      assert.equal(result.verified, true);
      assert.equal(result.evidenceType, 'agent_output');
      assert.ok(result.artifacts.some((artifact) => artifact.startsWith('agent-tool:')));
    });

    await check('Research subtask independently fetches returned source URLs', async () => {
      let fetchCount = 0;
      const sourceUrl = 'https://research.example.org/primary-source';
      const result = await runSovereignAgentSubtask({
        taskId: 'sov_task_research',
        sessionId: 'session_research',
        principal,
        step: makeStep('ResearchAgent'),
        goal: 'Research this topic from current sources.',
        enableLiveWeb: true,
      }, {
        runner: async (input) => makeResult(input.taskId || 'test-agent-task', {
          steps: [{
            step: 1,
            tool: 'web_research',
            argsSummary: 'query',
            ok: true,
            resultSummary: 'Search returned one source.',
          }],
          researchSources: [{ title: 'Primary source', url: sourceUrl }],
        }),
        fetchPage: async (url) => {
          fetchCount += 1;
          return {
            url,
            title: 'Primary source',
            content: 'Verified source content. '.repeat(12),
            wordCount: 36,
          } as Awaited<ReturnType<typeof fetchAndExtract>>;
        },
      });
      assert.equal(fetchCount, 1);
      assert.equal(result.evidenceType, 'source_citation');
      assert.ok(result.artifacts.includes(sourceUrl));
    });

    await check('Developer subtask creates only a new owner-scoped workspace artifact', async () => {
      const captured: AgentRunInput[] = [];
      const result = await runSovereignAgentSubtask({
        taskId: 'sov_task_dev',
        sessionId: 'session_dev',
        principal,
        step: makeStep('DeveloperAgent'),
        goal: 'Create a new starter module as a private workspace artifact.',
      }, {
        runner: async (input) => {
          captured.push(input);
          return makeResult(input.taskId || 'test-agent-task', {
            steps: [{
              step: 1,
              tool: 'create_file',
              argsSummary: 'new file',
              ok: true,
              resultSummary: 'Created a new private workspace file.',
            }],
            createdFile: {
              name: 'JARVIS-new-module.md',
              downloadUrl: '/api/ai/files/JARVIS-new-module.md',
            },
          });
        },
        executeCreateFile: async (_args, ctx) => {
          assert.equal(ctx.exclusiveFileCreate, true);
          return { ok: true };
        },
      });
      assert.ok(captured);
      assert.equal(captured.length, 1);
      const agentInput = captured[0]!;
      assert.ok(agentInput.allowedTools?.includes('create_file'));
      assert.ok(!agentInput.allowedTools?.includes('github_write'));
      assert.ok(!agentInput.allowedTools?.includes('workspace_files'));
      assert.ok(!agentInput.allowedTools?.includes('device_action'));
      assert.equal(result.evidenceType, 'tool_output');
      assert.ok(result.artifacts.some((artifact) => artifact.includes('/api/ai/files/')));
    });

    await check('Delegated GitHub reads cannot access unrelated private repositories', async () => {
      let executionCount = 0;
      const handler = createOwnerRepositoryReadHandler(
        async (args) => {
          executionCount += 1;
          return { ok: true, repo: args.repo };
        },
        'jsbs25/DI-',
      );
      const ctx = {
        authUserId: principal.userId,
        urlProfileKey: '',
      } as unknown as VoiceToolContext;
      const blocked = await handler({ repo: 'another-owner/private-repo', action: 'file', path: 'secrets.md' }, ctx);
      assert.equal(blocked.ok, false);
      assert.equal(executionCount, 0);
      const allowed = await handler({ repo: 'jsbs25/DI-', action: 'repo' }, ctx);
      assert.equal(allowed.ok, true);
      assert.equal(executionCount, 1);
    });

    await check('Private workspace file handler delegates only through atomic exclusive-create mode', async () => {
      let executionCount = 0;
      const handler = createNoOverwriteWorkspaceFileHandler(
        async (_args, ctx) => {
          executionCount += 1;
          assert.equal(ctx.exclusiveFileCreate, true);
          return { ok: false, error: 'same filename exists with different content' };
        },
      );
      const ctx = {
        authUserId: principal.userId,
        urlProfileKey: '',
      } as unknown as VoiceToolContext;
      const result = await handler({ name: 'existing.md', content: 'replacement' }, ctx);
      assert.equal(result.ok, false);
      assert.equal(executionCount, 1, 'atomic writer must make the final exists-vs-identical decision');
    });

    await check('Private workspace file handler rejects path traversal and hidden environment files', async () => {
      let executionCount = 0;
      const handler = createNoOverwriteWorkspaceFileHandler(
        async () => {
          executionCount += 1;
          return { ok: true };
        },
      );
      const ctx = {
        authUserId: principal.userId,
        urlProfileKey: '',
      } as unknown as VoiceToolContext;
      for (const name of ['../outside.md', '.env', 'folder\\secret.ts']) {
        const result = await handler({ name, content: 'nope' }, ctx);
        assert.equal(result.ok, false, `expected ${name} to be rejected`);
      }
      assert.equal(executionCount, 0);
    });

    await check('Paid endpoint policy fails closed before AgentExecutor is called', async () => {
      process.env.ONE_AI_ALLOW_PAID = '1';
      let called = false;
      await assert.rejects(
        runSovereignAgentSubtask({
          taskId: 'sov_task_paid_gate',
          sessionId: 'session_paid_gate',
          principal,
          step: makeStep('AnalystAgent'),
          goal: 'Never use paid endpoints.',
        }, {
          runner: async (input) => {
            called = true;
            return makeResult(input.taskId || 'test-agent-task');
          },
        }),
        /paid model endpoints are enabled/i,
      );
      assert.equal(called, false);
      process.env.ONE_AI_ALLOW_PAID = '0';
    });

    await check('AgentExecutor confirmation requests never become completed evidence', async () => {
      await assert.rejects(
        runSovereignAgentSubtask({
          taskId: 'sov_task_confirm',
          sessionId: 'session_confirm',
          principal,
          step: makeStep('AnalystAgent'),
          goal: 'A task that would require an external action.',
        }, {
          runner: async (input) => makeResult(input.taskId || 'test-agent-task', {
            taskStatus: 'paused',
            stoppedReason: 'confirm_required',
            confirmRequest: {
              tool: 'github_write',
              summary: 'Write repository changes',
              confirmToken: 'test-confirm-token',
            },
          }),
        }),
        /human-confirmation gate/i,
      );
    });

    await check('Restricted tool allowlist is enforced before external-action confirmation', () => {
      const source = fs.readFileSync(new URL('../server/ai/agentExecutor.ts', import.meta.url), 'utf8');
      const allowedGuard = source.indexOf('if (Array.isArray(input.allowedTools) && !input.allowedTools.includes(call.name))');
      const idempotencyGate = source.indexOf('// 里程碑③ 幂等：副作用步已执行过');
      const confirmationGate = source.indexOf('const needsConfirm = requiresAgentToolConfirmation(def, call.args)');
      assert.ok(
        allowedGuard >= 0 &&
        idempotencyGate > allowedGuard &&
        confirmationGate > idempotencyGate,
        'tool allowlist must run before both idempotency reuse and confirmation handling',
      );
    });
  } finally {
    if (originalPaid === undefined) delete process.env.ONE_AI_ALLOW_PAID;
    else process.env.ONE_AI_ALLOW_PAID = originalPaid;
    if (originalTextTools === undefined) delete process.env.ONE_AI_TEXT_TOOLS;
    else process.env.ONE_AI_TEXT_TOOLS = originalTextTools;
  }

  process.stdout.write(`\nSOVEREIGN AGENT BRIDGE: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exitCode = 1;
}

void main();
