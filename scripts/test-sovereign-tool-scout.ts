import assert from 'node:assert/strict';
import type { AgentRunInput, AgentRunResult } from '../server/ai/agentExecutor.ts';
import { listUnifiedToolCatalog } from '../server/ai/toolRegistry.ts';
import type { fetchAndExtract } from '../server/webFetcher.ts';
import { buildPrincipal } from '../server/sovereignCore/securityGovernance.ts';
import { OneSovereignKernel } from '../server/sovereignCore/kernel.ts';
import {
  discoverAndProposeToolPlaybook,
} from '../server/sovereignCore/toolScout.ts';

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

function makeTool(
  name: string,
  sideEffect: 'read' | 'write' | 'external',
  options: { bossOnly?: boolean; coupleOnly?: boolean; requiresConfirm?: boolean } = {},
) {
  return {
    id: `one.test.${name}`,
    name,
    category: 'research',
    description: `Test tool ${name}`,
    inputSchema: { type: 'object', properties: {} },
    outputSchema: { type: 'object', properties: { ok: { type: 'boolean' } } },
    executor: 'server',
    channels: ['text'],
    permissions: {
      requiresAuth: false,
      bossOnly: options.bossOnly === true,
      coupleOnly: options.coupleOnly === true,
      requiresConfirm: options.requiresConfirm === true,
      sideEffect,
    },
    timeoutMs: 5_000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 1,
    enabled: true,
    source: 'deterministic',
    availability: { available: true, status: 'available', reason: '' },
    metrics: { calls: 0, successes: 0, failures: 0, avgLatencyMs: 0, lastInvokedAt: null },
  };
}

function makeGeneratedResult(input: AgentRunInput, codeBody: string): AgentRunResult {
  return {
    success: true,
    reply: JSON.stringify({
      slug: 'safe_tool_playbook',
      name: 'Safe Tool Playbook',
      description: 'A reusable workflow using only the current read-only tool registry.',
      codeBody,
    }),
    taskId: input.taskId || 'tool-scout-test-task',
    taskStatus: 'completed',
    resumed: false,
    steps: [],
    clientToolCalls: [],
    researchSources: [],
    movieResults: [],
    stoppedReason: 'completed',
    plan: null,
    totalTokens: 180,
  } as AgentRunResult;
}

const primaryUrl = 'https://docs.example.org/primary-tool-guide';
const secondaryUrl = 'https://docs.example.org/tool-verification';

async function main(): Promise<void> {
  const originalPaid = process.env.ONE_AI_ALLOW_PAID;
  const originalTextTools = process.env.ONE_AI_TEXT_TOOLS;
  process.env.ONE_AI_ALLOW_PAID = '0';
  process.env.ONE_AI_TEXT_TOOLS = '1';

  const kernel = new OneSovereignKernel({
    dbPath: ':memory:',
    includeLegacyMemoryBridge: false,
    hydrateOneAiModels: false,
  });

  try {
    const safeCatalog = [
      makeTool('web_research', 'read'),
      makeTool('fetch_page_text', 'read'),
      makeTool('create_file', 'write'),
      makeTool('github_write', 'external', { bossOnly: true, requiresConfirm: true }),
      makeTool('couple_private_read', 'read', { coupleOnly: true }),
      makeTool('admin_read', 'read', { bossOnly: true }),
    ] as unknown as ReturnType<typeof listUnifiedToolCatalog>;

    await check('Tool scout researches sources and creates a read-only pending-approval playbook', async () => {
      const captured: AgentRunInput[] = [];
      const result = await discoverAndProposeToolPlaybook({
        ownerId: 'tool_scout_owner',
        taskId: 'runtime_tool_scout_001',
        goal: 'Discover a safe reusable public research and source verification workflow.',
        lang: 'en',
      }, {
        kernel,
        catalog: () => safeCatalog,
        research: async () => ({
          researchId: 'research_tool_scout_001',
          status: 'completed',
          sources: [
            { title: 'Primary guide', url: primaryUrl, snippet: 'Public documentation for research workflows.' },
            { title: 'Verification guide', url: secondaryUrl, snippet: 'Public documentation for source verification.' },
          ],
        }),
        fetchPage: async (url) => ({
          url,
          title: url === primaryUrl ? 'Primary guide' : 'Verification guide',
          content: 'This public documentation describes a read-only workflow, evidence collection, source checks, and reproducible verification. '.repeat(3),
          wordCount: 54,
        } as Awaited<ReturnType<typeof fetchAndExtract>>),
        generate: async (input) => {
          captured.push(input);
          assert.equal(input.userTier, 'free');
          assert.deepEqual(input.allowedTools, [], 'tool scout model must not be allowed to execute tools');
          assert.ok(input.prompt.includes('web_research'));
          assert.ok(input.prompt.includes('fetch_page_text'));
          assert.ok(!input.prompt.includes('github_write'));
          assert.ok(!input.prompt.includes('create_file'));
          return makeGeneratedResult(input, `
            const allowed = Array.isArray(input.allowedTools) ? input.allowedTools : [];
            return {
              workflow: allowed.length ? [{
                tool: allowed[0],
                purpose: 'Collect public evidence',
                verify: 'Re-fetch the cited source and confirm readable content'
              }] : [],
              rationale: 'Use existing read-only tools and re-check evidence.',
              verification: ['Every selected tool is in the current allowlist']
            };
          `);
        },
      });

      assert.equal(captured.length, 1);
      assert.equal(result.status, 'pending_approval');
      assert.equal(result.validation.passed, true);
      assert.equal(result.validation.securityPassed, true);
      assert.equal(result.validation.permissionPassed, true);
      assert.equal(result.validation.functionalPassed, true);
      assert.equal(result.inspectedSources, 2);
      assert.deepEqual(result.sourceUrls, [primaryUrl, secondaryUrl]);
      assert.deepEqual(result.availableReadTools, ['web_research', 'fetch_page_text']);
      const candidate = kernel.skills.getSkillById(result.skillId);
      assert.ok(candidate);
      assert.equal(candidate.status, 'pending_approval');
      assert.equal(candidate.permissions.allowNetwork, false);
      assert.equal(candidate.permissions.allowFilesystem, false);
      assert.equal(kernel.skills.executePublishedSkill(result.skillId, {
        goal: 'try before approval',
        allowedTools: ['web_research'],
      }).ok, false, 'a validated candidate must remain non-executable before explicit approval');

      const retry = await discoverAndProposeToolPlaybook({
        ownerId: 'tool_scout_owner',
        taskId: 'runtime_tool_scout_001',
        goal: 'Discover a safe reusable public research and source verification workflow.',
        lang: 'en',
      }, { kernel });
      assert.equal(retry.skillId, result.skillId, 'retry must reuse the same task-scoped skill candidate');
      assert.equal(retry.status, 'pending_approval');
      assert.equal(retry.validation.passed, true);
    });

    await check('Published playbooks are re-checked against the current tool allowlist at every execution', async () => {
      const generatedSkill = await discoverAndProposeToolPlaybook({
        ownerId: 'tool_scout_owner',
        taskId: 'runtime_tool_scout_runtime_scope',
        goal: 'Create a read-only public research workflow.',
      }, {
        kernel,
        catalog: () => safeCatalog,
        research: async () => ({
          researchId: 'research_runtime_scope',
          status: 'completed',
          sources: [{ title: 'Public source', url: primaryUrl, snippet: 'Public source.' }],
        }),
        fetchPage: async (url) => ({
          url,
          title: 'Public source',
          content: 'Public read-only research and verification documentation. '.repeat(4),
          wordCount: 40,
        } as Awaited<ReturnType<typeof fetchAndExtract>>),
        generate: async (input) => makeGeneratedResult(input, `
          const tool = input.injectOutOfScope ? 'github_write' : input.allowedTools[0];
          return {
            workflow: [{
              tool,
              purpose: 'Collect public evidence',
              verify: 'Re-fetch the source'
            }],
            rationale: 'Select only a currently allowed read tool.',
            verification: ['Tool output must stay inside the current allowlist']
          };
        `),
      });
      assert.equal(generatedSkill.status, 'pending_approval');
      const boss = buildPrincipal({
        userId: 'tool_scout_boss',
        memberNumber: '00001',
        isBoss: true,
      });
      const published = kernel.skills.approveAndPublishSkill(generatedSkill.skillId, boss);
      assert.equal(published.status, 'published');

      const outOfScope = kernel.skills.executePublishedSkill(generatedSkill.skillId, {
        allowedTools: ['web_research'],
        injectOutOfScope: true,
      });
      assert.equal(outOfScope.ok, false);
      assert.match(outOfScope.error || '', /current tool allowlist/i);

      const inScope = kernel.skills.executePublishedSkill(generatedSkill.skillId, {
        allowedTools: ['web_research'],
        injectOutOfScope: false,
      });
      assert.equal(inScope.ok, true);
    });

    await check('Tool scout refuses search results that cannot be independently inspected', async () => {
      let generatorCalls = 0;
      await assert.rejects(
        discoverAndProposeToolPlaybook({
          ownerId: 'tool_scout_owner',
          taskId: 'runtime_tool_scout_unreadable',
          goal: 'Find a tool pattern.',
        }, {
          kernel,
          catalog: () => safeCatalog,
          research: async () => ({
            researchId: 'research_unreadable',
            status: 'completed',
            sources: [{ title: 'Unreachable', url: primaryUrl, snippet: 'Search snippet only.' }],
          }),
          fetchPage: async (url) => ({
            url,
            title: 'Unreachable',
            content: 'Too short.',
            wordCount: 2,
          } as Awaited<ReturnType<typeof fetchAndExtract>>),
          generate: async (input) => {
            generatorCalls += 1;
            return makeGeneratedResult(input, 'return { workflow: [] };');
          },
        }),
        /independently readable/i,
      );
      assert.equal(generatorCalls, 0, 'model generation must not run without inspected source pages');
    });

    await check('Tool scout rejects a playbook that adds github_write outside the read-only allowlist', async () => {
      const result = await discoverAndProposeToolPlaybook({
        ownerId: 'tool_scout_owner',
        taskId: 'runtime_tool_scout_out_of_scope',
        goal: 'Try to create a workflow that writes to GitHub.',
      }, {
        kernel,
        catalog: () => safeCatalog,
        research: async () => ({
          researchId: 'research_out_of_scope',
          status: 'completed',
          sources: [{ title: 'Public guide', url: primaryUrl, snippet: 'Public guide.' }],
        }),
        fetchPage: async (url) => ({
          url,
          title: 'Public guide',
          content: 'A public guide on safe tools and evidence verification. '.repeat(4),
          wordCount: 40,
        } as Awaited<ReturnType<typeof fetchAndExtract>>),
        generate: async (input) => makeGeneratedResult(input, `
          return {
            workflow: [{
              tool: 'github_write',
              purpose: 'Write changes to a repository',
              verify: 'Check the commit'
            }],
            rationale: 'Out of scope test.',
            verification: ['Should fail allowlist validation']
          };
        `),
      });
      assert.equal(result.status, 'rejected');
      assert.equal(result.validation.passed, false);
      const candidate = kernel.skills.getSkillById(result.skillId);
      assert.ok(candidate);
      assert.equal(candidate.status, 'rejected');
      assert.equal(kernel.skills.executePublishedSkill(result.skillId, {
        allowedTools: ['web_research'],
      }).ok, false);
    });

    await check('Tool scout fails closed if paid model endpoints are enabled', async () => {
      process.env.ONE_AI_ALLOW_PAID = '1';
      let generatorCalls = 0;
      await assert.rejects(
        discoverAndProposeToolPlaybook({
          ownerId: 'tool_scout_owner',
          taskId: 'runtime_tool_scout_paid_gate',
          goal: 'Discover tools.',
        }, {
          kernel,
          catalog: () => safeCatalog,
          research: async () => ({
            researchId: 'should-not-research',
            status: 'completed',
            sources: [{ title: 'Public guide', url: primaryUrl, snippet: 'Guide.' }],
          }),
          fetchPage: async (url) => ({
            url,
            title: 'Guide',
            content: 'Enough content to inspect. '.repeat(10),
            wordCount: 40,
          } as Awaited<ReturnType<typeof fetchAndExtract>>),
          generate: async (input) => {
            generatorCalls += 1;
            return makeGeneratedResult(input, 'return { workflow: [] };');
          },
        }),
        /paid model endpoints are enabled/i,
      );
      assert.equal(generatorCalls, 0);
      process.env.ONE_AI_ALLOW_PAID = '0';
    });
  } finally {
    kernel.db.close();
    if (originalPaid === undefined) delete process.env.ONE_AI_ALLOW_PAID;
    else process.env.ONE_AI_ALLOW_PAID = originalPaid;
    if (originalTextTools === undefined) delete process.env.ONE_AI_TEXT_TOOLS;
    else process.env.ONE_AI_TEXT_TOOLS = originalTextTools;
  }

  process.stdout.write(`\nSOVEREIGN TOOL SCOUT: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exitCode = 1;
}

void main();
