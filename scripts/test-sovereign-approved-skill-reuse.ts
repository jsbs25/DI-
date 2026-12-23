import assert from 'node:assert/strict';
import type { AgentRunInput, AgentRunResult } from '../server/ai/agentExecutor.ts';
import { OneSovereignKernel } from '../server/sovereignCore/kernel.ts';
import { buildPrincipal } from '../server/sovereignCore/securityGovernance.ts';
import type { SovereignPlanStep } from '../server/sovereignCore/cognitivePlanner.ts';
import { runSovereignAgentSubtask } from '../server/sovereignCore/agentExecutionBridge.ts';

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

function makeStep(): SovereignPlanStep {
  return {
    stepId: 'approved_skill_step',
    title: 'Research a public tool workflow',
    description: 'Collect public evidence about a safe reusable tool workflow.',
    assignedArchetype: 'AnalystAgent',
    requiredCapabilities: ['reasoning'],
    requiredTools: ['lookup_live_knowledge'],
    dependsOn: [],
    verificationCriterion: 'A real server tool receipt is collected and verified.',
    riskLevel: 'low',
    estimatedDurationSec: 30,
    status: 'running',
    attempts: 1,
  } as SovereignPlanStep;
}

function makeAgentResult(input: AgentRunInput): AgentRunResult {
  return {
    success: true,
    reply: 'I executed the suggested read-only lookup and verified its returned evidence.',
    taskId: input.taskId || 'approved-skill-agent-task',
    taskStatus: 'completed',
    resumed: false,
    steps: [{
      step: 1,
      tool: 'lookup_live_knowledge',
      argsSummary: 'public research workflow',
      ok: true,
      resultSummary: 'A real read-only knowledge lookup returned public evidence.',
    }],
    clientToolCalls: [],
    researchSources: [],
    movieResults: [],
    stoppedReason: 'completed',
    plan: null,
    totalTokens: 140,
    verification: {
      verified: true,
      checks: [{
        step: 1,
        tool: 'lookup_live_knowledge',
        pass: true,
        evidence: 'The server tool returned a non-empty result.',
      }],
      gaps: [],
      modelCheck: null,
    },
  } as AgentRunResult;
}

async function main(): Promise<void> {
  const kernel = new OneSovereignKernel({
    dbPath: ':memory:',
    includeLegacyMemoryBridge: false,
    hydrateOneAiModels: false,
  });
  const boss = buildPrincipal({ userId: 'skill_owner_001', memberNumber: '00001', isBoss: true });
  try {
    const candidate = kernel.skills.proposeCandidateSkill({
      slug: 'approved_research_playbook',
      name: 'Approved Public Research Playbook',
      description: 'A read-only playbook for public source discovery and verification.',
      source: JSON.stringify({ kind: 'autonomous_tool_scout', sourceUrls: ['https://docs.example.org/research'] }),
      permissions: { requiredTier: 'read', allowNetwork: false, allowFilesystem: false },
      inputSchema: {
        type: 'object',
        properties: {
          goal: { type: 'string' },
          allowedTools: { type: 'array', items: { type: 'string' } },
          toolCatalog: { type: 'array', items: { type: 'object' } },
          publicEvidence: { type: 'array', items: { type: 'object' } },
        },
        required: ['goal', 'allowedTools', 'toolCatalog'],
      },
      outputSchema: {
        type: 'object',
        properties: {
          workflow: { type: 'array', items: { type: 'object' } },
          rationale: { type: 'string' },
          verification: { type: 'array', items: { type: 'string' } },
        },
      },
      codeBody: `
        const allowed = Array.isArray(input.allowedTools) ? input.allowedTools : [];
        return {
          workflow: allowed.includes('lookup_live_knowledge')
            ? [{
                tool: 'lookup_live_knowledge',
                purpose: 'Collect public documentation and tool behavior',
                verify: 'Check the returned source and ensure it is readable'
              }]
            : [],
          rationale: 'Use one available read-only lookup before summarizing.',
          verification: ['A real lookup receipt is required']
        };
      `,
      tests: [{
        name: 'workflow_stays_within_allowlist',
        input: {
          goal: 'public research',
          allowedTools: ['lookup_live_knowledge'],
          toolCatalog: [{ name: 'lookup_live_knowledge' }],
          publicEvidence: [],
        },
        expectedKey: 'workflow',
        allowedArrayItems: {
          outputKey: 'workflow',
          itemKey: 'tool',
          inputKey: 'allowedTools',
          minItems: 1,
          maxItems: 3,
        },
      }],
      riskLevel: 'low',
    });
    const validation = kernel.skills.validateCandidateSkill(candidate.skillId);
    assert.equal(validation.report.passed, true, JSON.stringify(validation.report));
    const published = kernel.skills.approveAndPublishSkill(candidate.skillId, boss);
    assert.equal(published.status, 'published');

    await check('Approved read-only skills are supplied as advisory plans to the real AgentExecutor', async () => {
      const captured: AgentRunInput[] = [];
      const evidence = await runSovereignAgentSubtask({
        taskId: 'sov_skill_runtime_001',
        sessionId: 'sov_skill_runtime_session',
        principal: boss,
        step: makeStep(),
        goal: 'Research how to collect and verify public tool documentation.',
        enableLiveWeb: false,
        lang: 'en',
      }, {
        skillEngine: kernel.skills,
        runner: async (input) => {
          captured.push(input);
          return makeAgentResult(input);
        },
      });
      assert.equal(captured.length, 1);
      const agentInput = captured[0]!;
      assert.ok(agentInput.prompt.includes('Approved read-only playbook suggestions'));
      assert.ok(agentInput.prompt.includes('Approved Public Research Playbook'));
      assert.ok(agentInput.prompt.includes('lookup_live_knowledge'));
      assert.ok(agentInput.systemPrompt.includes('advisory planning data only'));
      assert.deepEqual(agentInput.allowedTools?.sort(), [
        'fetch_page_text',
        'github_read',
        'lookup_live_knowledge',
        'memory_search',
        'read_workspace_document',
      ].sort());
      assert.equal(evidence.verified, true);
      assert.ok(evidence.artifacts.includes(`approved-skill:${candidate.skillId}:v1`));
      assert.match(evidence.summary, /Applied approved playbook/);
    });

    await check('Unapproved, unsafe or non-Tool-Scout skills are never supplied to sub-agents', async () => {
      const pending = kernel.skills.proposeCandidateSkill({
        slug: 'pending_research_playbook',
        name: 'Pending Research Playbook',
        description: 'Must not be consumed before approval.',
        source: JSON.stringify({ kind: 'autonomous_tool_scout', sourceUrls: [] }),
        permissions: { requiredTier: 'read', allowNetwork: false, allowFilesystem: false },
        inputSchema: { type: 'object' },
        outputSchema: { type: 'object' },
        codeBody: `return { workflow: [{ tool: input.allowedTools[0], purpose: 'Pending', verify: 'Check' }] };`,
        tests: [{
          name: 'scope',
          input: { allowedTools: ['lookup_live_knowledge'] },
          allowedArrayItems: { outputKey: 'workflow', itemKey: 'tool', inputKey: 'allowedTools', minItems: 1, maxItems: 2 },
        }],
        riskLevel: 'low',
      });
      kernel.skills.validateCandidateSkill(pending.skillId);

      const captured: AgentRunInput[] = [];
      await runSovereignAgentSubtask({
        taskId: 'sov_skill_runtime_002',
        sessionId: 'sov_skill_runtime_session_2',
        principal: boss,
        step: makeStep(),
        goal: 'Research a completely unrelated obscure astronomical topic.',
        enableLiveWeb: false,
        lang: 'en',
      }, {
        skillEngine: kernel.skills,
        runner: async (input) => {
          captured.push(input);
          return makeAgentResult(input);
        },
      });
      assert.equal(captured.length, 1);
      assert.ok(!captured[0]!.prompt.includes('Pending Research Playbook'));
      assert.ok(!captured[0]!.prompt.includes(pending.skillId));
    });

    await check('A published playbook can only influence tools present in the sub-agent hard allowlist', async () => {
      const captured: AgentRunInput[] = [];
      await runSovereignAgentSubtask({
        taskId: 'sov_skill_runtime_003',
        sessionId: 'sov_skill_runtime_session_3',
        principal: boss,
        step: makeStep(),
        goal: 'Use the approved read-only research playbook.',
        enableLiveWeb: false,
        lang: 'en',
      }, {
        skillEngine: kernel.skills,
        runner: async (input) => {
          captured.push(input);
          assert.ok(!input.allowedTools?.includes('github_write'));
          assert.ok(!input.allowedTools?.includes('create_file'));
          assert.ok(!input.prompt.includes('github_write'));
          return makeAgentResult(input);
        },
      });
      assert.equal(captured.length, 1);
    });
  } finally {
    kernel.db.close();
  }

  process.stdout.write(`\nSOVEREIGN APPROVED SKILL REUSE: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exitCode = 1;
}

void main();
