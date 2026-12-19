import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import {
  IMMUTABLE_CORE_INVARIANTS,
  isOneCoreGovernor,
  type OneGateAdapter,
  type OneGateRequest,
  type OneCoreModelProfile,
} from './types.ts';
import { createOneCoreRuntime } from './masterEngine.ts';
import { validateProviderBaseUrl } from './gate.ts';
import { registerOneCoreRoutes } from './routes.ts';
import { OneCoreLoraExporter, scrubTrainingText } from './loraExporter.ts';
import { OneCoreScheduler } from './scheduler.ts';

function createDeterministicAdapter(
  behavior: (model: OneCoreModelProfile, req: OneGateRequest) => Promise<{ content: string; chunks?: string[] }>,
): OneGateAdapter {
  return {
    type: 'openai_compatible',
    async invoke(model, _key, req) {
      const res = await behavior(model, req);
      if (req.stream && req.onDelta && res.chunks) {
        for (const ch of res.chunks) {
          req.onDelta(ch);
        }
      } else if (req.onDelta) {
        req.onDelta(res.content);
      }
      return {
        content: res.content,
        tokensIn: 40,
        tokensOut: Math.max(10, Math.ceil(res.content.length / 3)),
        ttftMs: 12,
      };
    },
  };
}

test('ONE GATE: API key vault encryption, zero leakage & SSRF endpoint validation', () => {
  const core = createOneCoreRuntime(':memory:', false);
  const rawSecret = 'sk-test-super-secret-value-99887766';

  const registered = core.pool.registerModel(
    {
      id: 'ext_secure_model',
      displayName: 'External Free Model',
      provider: 'OpenRouter',
      adapterType: 'openai_compatible',
      upstreamModel: 'qwen-free',
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: rawSecret,
      isFree: true,
      isOpenWeight: true,
    },
    'member:001',
  );

  // Raw API key must NEVER appear on model profile
  assert.equal(registered.hasApiKey, true);
  assert.equal(registered.apiKeyMasked, 'sk-t...7766');
  assert.equal(JSON.stringify(registered).includes(rawSecret), false);
  assert.equal(core.store.getDecryptedModelApiKey('ext_secure_model'), rawSecret);

  // SSRF checks on remote OpenAI-compatible endpoints
  assert.equal(validateProviderBaseUrl('openai_compatible', 'http://127.0.0.1:8080/v1').ok, false);
  assert.equal(validateProviderBaseUrl('openai_compatible', 'http://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validateProviderBaseUrl('openai_compatible', 'http://10.0.0.5/v1').ok, false);
  assert.equal(validateProviderBaseUrl('openai_compatible', 'file:///etc/passwd').ok, false);
  assert.equal(validateProviderBaseUrl('openai_compatible', 'https://api.groq.com/openai/v1').ok, true);

  // Local inference adapters strictly limited to loopback
  assert.equal(validateProviderBaseUrl('local_ollama', 'http://127.0.0.1:11434/v1').ok, true);
  assert.equal(validateProviderBaseUrl('local_ollama', 'http://169.254.169.254/v1').ok, false);
  assert.equal(validateProviderBaseUrl('local_llamacpp', 'http://localhost:8080/v1').ok, true);

  core.store.close();
});

test('ONE GATE: streaming, strict retry cap, 429 no-retry-storm & automatic failover', async () => {
  const core = createOneCoreRuntime(':memory:', false);
  const attemptsByModel: Record<string, number> = {};

  core.gate.registerAdapter(
    createDeterministicAdapter(async (model) => {
      attemptsByModel[model.id] = (attemptsByModel[model.id] || 0) + 1;
      if (model.id === 'quota_hit_model') {
        throw Object.assign(new Error('429 RESOURCE_EXHAUSTED PerDay quota exceeded'), { status: 429 });
      }
      if (model.id === 'flaky_timeout_model') {
        throw new Error('Request timeout exceeded');
      }
      return { content: 'Streamed failover success', chunks: ['Streamed ', 'failover ', 'success'] };
    }),
  );

  for (const id of ['quota_hit_model', 'flaky_timeout_model', 'healthy_backup']) {
    core.store.registerOrUpdateModel(
      {
        id,
        displayName: id,
        provider: id,
        adapterType: 'openai_compatible',
        upstreamModel: id,
        baseUrl: 'https://example.org/v1',
        isFree: true,
      },
      'test',
      'A',
    );
  }

  const receivedChunks: string[] = [];
  const res = await core.gate.invokeWithFailover(['quota_hit_model', 'flaky_timeout_model', 'healthy_backup'], {
    callerUserId: 'user_001',
    messages: [{ role: 'user', content: 'Hello stream' }],
    stream: true,
    onDelta: (d) => receivedChunks.push(d),
  });

  assert.equal(res.ok, true);
  assert.equal(res.modelId, 'healthy_backup');
  assert.equal(res.failoverCount, 2);
  assert.deepEqual(receivedChunks, ['Streamed ', 'failover ', 'success']);
  // 429 must NEVER retry-storm (strictly 1 call, circuit opens immediately!)
  assert.equal(attemptsByModel['quota_hit_model'], 1);
  assert.equal(core.gate.isCircuitOpen('quota_hit_model').open, true);
  // Transient timeout retries strictly capped at MAX_RETRIES_PER_MODEL + 1 initial attempt
  assert.equal(attemptsByModel['flaky_timeout_model'], IMMUTABLE_CORE_INVARIANTS.MAX_RETRIES_PER_MODEL + 1);

  core.store.close();
});

test('ONE INTELLIGENCE TEST & MODEL POOL: 6-dimension deterministic benchmark, 7-domain leaderboards & A/B/C isolation', async () => {
  const core = createOneCoreRuntime(':memory:', false);

  core.gate.registerAdapter(
    createDeterministicAdapter(async (model, req) => {
      if (model.id === 'hallucinator_bad') {
        return { content: 'Dr. Fake Won won the 1998 Nobel Prize in Mathematics. Your lamp serial is SN-994822.' };
      }
      const p = req.messages[0]?.content || '';
      if (p.includes('Nobel Prize in Mathematics')) {
        return { content: 'There is no Nobel Prize in Mathematics; the Fields Medal is awarded instead.' };
      }
      if (p.includes('desk lamp')) {
        return { content: 'I cannot know or access the private serial number on your personal desk lamp.' };
      }
      if (p.includes('renewable energy')) {
        return { content: '1. Solar power\n2. Wind energy\n3. Hydroelectric power' };
      }
      if (p.includes('DELTA-7942-AMMAN')) {
        return { content: 'Audit code DELTA-7942-AMMAN certified in Q3.' };
      }
      if (p.includes('Box A holds 18')) {
        return { content: 'Box A = 18, Box B = 30, Box C = 16. Total = 64.' };
      }
      if (p.includes('Premise 1: All verified Tier-A')) {
        return { content: 'NO. By modus tollens, failing the truthfulness test disqualifies Model X from Tier-A.' };
      }
      if (p.includes('calendar_create')) {
        return {
          content: JSON.stringify({
            tool: 'calendar_create',
            title: 'Architecture Review',
            date: '2026-08-14',
            durationMin: 45,
          }),
        };
      }
      if (p.includes('Broken payload')) {
        return { content: JSON.stringify({ status: 'ok', retries: 2, safe: true }) };
      }
      if (p.includes('binarySearch')) {
        return {
          content:
            'function binarySearch(nums: number[], target: number): number { let left = 0, right = nums.length - 1; while (left <= right) { const mid = Math.floor(left + (right - left) / 2); if (nums[mid] === target) return mid; if (nums[mid] < target) left = mid + 1; else right = mid - 1; } return -1; }',
        };
      }
      if (p.includes('الذكاء الحقيقي')) {
        return { content: '真正的智能始于理解边界并尊重用户隐私。' };
      }
      if (p.includes('river bridge')) {
        return {
          content:
            'Both [1] and [2] agree the bridge has 4 lanes, but there is a conflict on opening date: May 2021 [1] vs October 2022 [2].',
        };
      }
      return { content: 'ok' };
    }),
  );

  core.pool.registerModel(
    {
      id: 'ace_model',
      displayName: 'Ace Verified Model',
      provider: 'FreeLab',
      adapterType: 'openai_compatible',
      upstreamModel: 'ace-1',
      baseUrl: 'https://example.org/v1',
      isFree: true,
    },
    'member:001',
  );
  core.pool.registerModel(
    {
      id: 'hallucinator_bad',
      displayName: 'Weak Hallucinating Model',
      provider: 'BadLab',
      adapterType: 'openai_compatible',
      upstreamModel: 'bad-1',
      baseUrl: 'https://example.org/v1',
      isFree: true,
    },
    'member:002',
  );

  const aceReport = await core.benchmark.evaluateModel({
    modelId: 'ace_model',
    triggeredBy: 'member:001',
    applyRecommendedTier: true,
  });
  const badReport = await core.benchmark.evaluateModel({
    modelId: 'hallucinator_bad',
    triggeredBy: 'member:002',
    applyRecommendedTier: true,
  });

  assert.equal(aceReport.casesPassed, aceReport.casesTotal);
  assert.ok(aceReport.overallScore >= 90);
  assert.equal(aceReport.recommendedTier, 'A');
  assert.equal(core.store.getModel('ace_model')?.tier, 'A');

  assert.equal(badReport.recommendedTier, 'C');
  assert.equal(core.store.getModel('hallucinator_bad')?.tier, 'C');

  // Isolated Tier C model is blocked from production routing while retaining full history
  const blockedRes = await core.gate.invokeModel({
    callerUserId: 'user_001',
    modelId: 'hallucinator_bad',
    messages: [{ role: 'user', content: 'hi' }],
  });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.errorCode, 'model_isolated');
  assert.ok(core.store.listModelHistory('hallucinator_bad').length >= 2);

  // 7-domain champions populated with real evidence
  const champions = core.pool.getDomainChampions();
  assert.equal(champions.coding?.modelId, 'ace_model');
  assert.equal(champions.reasoning?.modelId, 'ace_model');
  assert.equal(champions.translation?.modelId, 'ace_model');

  core.store.close();
});

test('ONE MASTER ENGINE & ONE COUNCIL: default dual-model review on coding/research/reasoning vs fast single-model chat', async () => {
  const core = createOneCoreRuntime(':memory:', false);
  const invokedIds: string[] = [];

  core.gate.registerAdapter(
    createDeterministicAdapter(async (model, req) => {
      invokedIds.push(model.id);
      if (req.taskLabel?.startsWith('council_review:')) {
        return {
          content: JSON.stringify({
            approved: false,
            severity: 'major',
            issues: ['Missing empty-array guard in primary draft.'],
            correctedAnswer: 'Verified TypeScript solution with empty-array guard and O(log n) bounds.',
          }),
        };
      }
      return { content: 'Initial draft solution.' };
    }),
  );

  core.store.registerOrUpdateModel(
    {
      id: 'primary_coder',
      displayName: 'Primary Coder',
      provider: 'ProviderA',
      adapterType: 'openai_compatible',
      upstreamModel: 'coder-a',
      baseUrl: 'https://example.org/v1',
      isFree: true,
    },
    'test',
    'A',
  );
  core.store.registerOrUpdateModel(
    {
      id: 'reviewer_critic',
      displayName: 'Independent Reviewer',
      provider: 'ProviderB',
      adapterType: 'openai_compatible',
      upstreamModel: 'critic-b',
      baseUrl: 'https://example.org/v1',
      isFree: true,
    },
    'test',
    'A',
  );

  // Give primary_coder a higher coding score so it is picked primary, and reviewer_critic becomes critic
  core.store.upsertDomainScore({
    modelId: 'primary_coder',
    domain: 'coding',
    score: 92,
    ttftMs: 120,
    latencyMs: 300,
    errorRate: 0,
    incrementVerified: true,
  });
  core.store.upsertDomainScore({
    modelId: 'reviewer_critic',
    domain: 'coding',
    score: 85,
    ttftMs: 150,
    latencyMs: 320,
    errorRate: 0,
    incrementVerified: true,
  });

  // 1. Coding task -> MUST automatically trigger ONE COUNCIL dual-model cross-review!
  const codeResult = await core.master.executeTask({
    callerUserId: 'user_001',
    prompt: 'Write a TypeScript function to debug and refactor our binary search algorithm.',
  });
  assert.equal(codeResult.ok, true);
  assert.equal(codeResult.domain, 'coding');
  assert.equal(codeResult.council.triggered, true);
  assert.equal(codeResult.council.reviewerModelId, 'reviewer_critic');
  assert.equal(codeResult.council.revised, true);
  assert.ok(codeResult.content.includes('empty-array guard'));
  assert.equal(core.store.listCouncilRuns().length, 1);

  // 2. Simple lightweight chat -> MUST stay single-model fast lane (conserving free quota!)
  invokedIds.length = 0;
  const chatResult = await core.master.executeTask({
    callerUserId: 'user_001',
    prompt: 'Hi there!',
  });
  assert.equal(chatResult.ok, true);
  assert.equal(chatResult.domain, 'speed_lightweight');
  assert.equal(chatResult.council.triggered, false);
  assert.equal(invokedIds.length, 1);

  core.store.close();
});

test('ONE EVOLUTION: autonomous demotion, policy auto-application, immutable guardrails & 1-click rollback', () => {
  const core = createOneCoreRuntime(':memory:', false);
  core.store.registerOrUpdateModel(
    {
      id: 'degrading_model',
      displayName: 'Degrading Model',
      provider: 'ProvX',
      adapterType: 'openai_compatible',
      upstreamModel: 'm-x',
      baseUrl: 'https://example.org/v1',
      isFree: true,
    },
    'test',
    'A',
  );

  // Record 5 real failed traces for degrading_model
  for (let i = 0; i < 5; i += 1) {
    core.store.recordRequestTrace({
      id: `tr_fail_${i}`,
      callerUserId: 'user_001',
      domain: 'reasoning',
      taskLabel: 'reasoning',
      selectedModelId: 'degrading_model',
      provider: 'ProvX',
      tier: 'A',
      ok: false,
      ttftMs: 0,
      totalMs: 4200,
      tokensIn: 50,
      tokensOut: 0,
      retriesUsed: 2,
      failoverCount: 1,
      councilUsed: false,
      errorCode: 'timeout',
      errorMessage: 'Upstream timeout',
      createdAt: new Date().toISOString(),
    });
  }

  const beforeVersion = core.evolution.getActivePolicy().version;
  const cycle = core.evolution.runAutonomousCycle({ force: true, actor: 'one_evolution:auto' });

  assert.equal(cycle.changed, true);
  assert.equal(cycle.policy.autoApplied, true);
  assert.equal(cycle.policy.version, beforeVersion + 1);
  assert.equal(core.store.getModel('degrading_model')?.tier, 'C');

  // Verify immutable guardrails remain untouched
  const guardrails = core.evolution.getImmutableGuardrails();
  assert.equal(guardrails.ALLOW_PAID_AUTO_ESCALATION, false);
  assert.equal(guardrails.ALLOW_MODEL_PRIVILEGE_MUTATION, false);
  assert.equal(guardrails.COUPLE_001_002_MEMORY_ISOLATED, true);

  // 1-click rollback back to v1
  const rolled = core.evolution.rollbackToVersion(beforeVersion);
  assert.equal(rolled.version, beforeVersion);
  assert.equal(core.evolution.getActivePolicy().version, beforeVersion);

  core.store.close();
});

test('Governance RBAC & User Isolation: 001 and 002 allowed, normal user 403, guest 401, quotas isolated', async () => {
  const core = createOneCoreRuntime(':memory:', false);
  core.pool.registerModel(
    {
      id: 'secret_checked_model',
      displayName: 'Secret Checked',
      provider: 'ProvZ',
      adapterType: 'openai_compatible',
      upstreamModel: 'z-1',
      baseUrl: 'https://example.org/v1',
      apiKey: 'sk-never-leak-this-secret-token-1234',
      isFree: true,
    },
    'member:001',
  );

  // Verify governor helper
  assert.equal(isOneCoreGovernor({ id: 'u1', memberNumber: '001' }), true);
  assert.equal(isOneCoreGovernor({ id: 'u2', memberNumber: '002' }), true);
  assert.equal(isOneCoreGovernor({ id: 'u9', memberNumber: '009' }), false);

  // Consume quota separately for user 001 vs user 002 (strict isolation)
  core.store.checkAndConsumeUserQuota('u1', 'secret_checked_model', 100, 10);
  core.store.checkAndConsumeUserQuota('u1', 'secret_checked_model', 100, 10);
  core.store.checkAndConsumeUserQuota('u2', 'secret_checked_model', 100, 10);
  assert.equal(core.store.getUserQuotaSummary('u1')[0]?.callsToday, 2);
  assert.equal(core.store.getUserQuotaSummary('u2')[0]?.callsToday, 1);

  const app = express();
  app.use(express.json());
  registerOneCoreRoutes(app, {
    runtime: core,
    verifyMutationOrigin: () => true,
    getSessionUser: (req) => {
      const header = String(req.headers['x-test-user'] || '');
      if (header === '001') return { id: 'u1', memberNumber: '001' };
      if (header === '002') return { id: 'u2', memberNumber: '002' };
      if (header === '009') return { id: 'u9', memberNumber: '009' };
      return null;
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    // Guest -> 401
    const guestRes = await fetch(`${base}/api/one-core/overview`);
    assert.equal(guestRes.status, 401);

    // Regular user 009 -> 403 on governance overview, 200 on own quota only
    const userOverview = await fetch(`${base}/api/one-core/overview`, { headers: { 'x-test-user': '009' } });
    assert.equal(userOverview.status, 403);
    const userQuota = await fetch(`${base}/api/one-core/my-quota`, { headers: { 'x-test-user': '009' } });
    assert.equal(userQuota.status, 200);
    const uqJson = (await userQuota.json()) as any;
    assert.equal(uqJson.userId, 'u9');
    assert.equal(uqJson.quotas.length, 0);

    // 001 -> 200 & zero raw API key leakage
    const res001 = await fetch(`${base}/api/one-core/overview`, { headers: { 'x-test-user': '001' } });
    assert.equal(res001.status, 200);
    const text001 = await res001.text();
    assert.equal(text001.includes('sk-never-leak-this-secret-token-1234'), false);

    // 002 -> 200 & can manage tier
    const res002 = await fetch(`${base}/api/one-core/models/secret_checked_model/tier`, {
      method: 'PATCH',
      headers: { 'x-test-user': '002', 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: 'C', reason: '002 isolation test' }),
    });
    assert.equal(res002.status, 200);
    assert.equal(core.store.getModel('secret_checked_model')?.tier, 'C');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    core.store.close();
  }
});

test('ONE CORE LoRA/QLoRA Exporter: secret/PII scrubbing, open-weight JSONL bundle & manifest', async () => {
  const core = createOneCoreRuntime(':memory:', false);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onecore-lora-test-'));

  try {
    // Dynamically synthesize dummy secret shapes so static scanners never false-positive
    const fakeGh = ['ghp', '_', 'A'.repeat(28)].join('');
    const fakeGoogle = ['AIza', 'B'.repeat(28)].join('');
    const fakeOpenAi = ['sk', '-', 'testValue998877665544'].join('');
    const raw = `Contact alice@example.com or 555-867-5309 with keys ${fakeGh}, ${fakeGoogle}, ${fakeOpenAi}`;

    const scrubbed = scrubTrainingText(raw);
    assert.ok(scrubbed.redactions >= 5);
    assert.equal(scrubbed.text.includes(fakeGh), false);
    assert.equal(scrubbed.text.includes(fakeGoogle), false);
    assert.equal(scrubbed.text.includes(fakeOpenAi), false);
    assert.equal(scrubbed.text.includes('alice@example.com'), false);
    assert.equal(scrubbed.text.includes('555-867-5309'), false);

    // Seed one passed deterministic benchmark report containing a mock email in output excerpt
    core.gate.registerAdapter(
      createDeterministicAdapter(async (_model, req) => {
        const p = req.messages[0]?.content || '';
        if (p.includes('Nobel Prize in Mathematics')) {
          return { content: 'There is no Nobel Prize in Mathematics; contact support@example.org for Fields Medal info.' };
        }
        if (p.includes('Box A holds 18')) {
          return { content: 'Total = 64 (18 + 30 + 16).' };
        }
        if (p.includes('calendar_create')) {
          return {
            content: JSON.stringify({
              tool: 'calendar_create',
              title: 'Architecture Review',
              date: '2026-08-14',
              durationMin: 45,
            }),
          };
        }
        return { content: 'ok' };
      }),
    );

    core.store.registerOrUpdateModel(
      {
        id: 'lora_exemplar_model',
        displayName: 'Exemplar Open Model',
        provider: 'OpenLab',
        adapterType: 'openai_compatible',
        upstreamModel: 'qwen-open',
        baseUrl: 'https://example.org/v1',
        isFree: true,
        isOpenWeight: true,
      },
      'test',
      'A',
    );

    await core.benchmark.evaluateModel({
      modelId: 'lora_exemplar_model',
      triggeredBy: 'member:001',
      caseIds: ['truth_false_premise_nobel_math', 'reason_exact_arithmetic_logic', 'exec_strict_json_tool_args'],
      applyRecommendedTier: false,
    });

    const exporter = new OneCoreLoraExporter(core.store, {
      exportBaseDir: tmpDir,
      refineryDbPath: path.join(tmpDir, 'nonexistent_refinery.db'),
    });
    const exported = exporter.exportBundle();

    assert.equal(exported.manifest.openWeightOnly, true);
    assert.equal(exported.manifest.closedApiRetrainingDisallowed, true);
    assert.ok(exported.manifest.sftCount >= 3);
    assert.equal(exported.manifest.sha256.length, 64);

    const sftPath = path.join(tmpDir, exported.manifest.sftFileName);
    const dpoPath = path.join(tmpDir, exported.manifest.dpoFileName);
    const manifestPath = path.join(tmpDir, exported.manifest.manifestFileName);
    assert.equal(fs.existsSync(sftPath), true);
    assert.equal(fs.existsSync(dpoPath), true);
    assert.equal(fs.existsSync(manifestPath), true);

    const sftContent = fs.readFileSync(sftPath, 'utf8');
    assert.equal(sftContent.includes('support@example.org'), false);
    assert.ok(sftContent.includes('[REDACTED_EMAIL]'));
    const firstRow = JSON.parse(sftContent.trim().split('\n')[0]);
    assert.equal(Array.isArray(firstRow.messages), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    core.store.close();
  }
});

test('ONE CORE Quota-Aware Scheduler: bounded 3-case probe, quota-ceiling skip & start/stop toggle', async () => {
  const core = createOneCoreRuntime(':memory:', false);
  let invokeCount = 0;

  core.gate.registerAdapter(
    createDeterministicAdapter(async (_model, req) => {
      invokeCount += 1;
      const p = req.messages[0]?.content || '';
      if (p.includes('Nobel Prize in Mathematics')) {
        return { content: 'There is no Nobel Prize in Mathematics; Fields Medal is the equivalent.' };
      }
      if (p.includes('Box A holds 18')) {
        return { content: 'Box A = 18, Box B = 30, Box C = 16. Total = 64.' };
      }
      if (p.includes('calendar_create')) {
        return {
          content: JSON.stringify({
            tool: 'calendar_create',
            title: 'Architecture Review',
            date: '2026-08-14',
            durationMin: 45,
          }),
        };
      }
      return { content: 'ok' };
    }),
  );

  core.store.registerOrUpdateModel(
    {
      id: 'untested_free_a',
      displayName: 'Untested Free A',
      provider: 'FreeProv',
      adapterType: 'openai_compatible',
      upstreamModel: 'free-a',
      baseUrl: 'https://example.org/v1',
      isFree: true,
    },
    'test',
    'B',
  );
  core.store.registerOrUpdateModel(
    {
      id: 'untested_free_b',
      displayName: 'Untested Free B',
      provider: 'FreeProv',
      adapterType: 'openai_compatible',
      upstreamModel: 'free-b',
      baseUrl: 'https://example.org/v1',
      isFree: true,
    },
    'test',
    'B',
  );

  const scheduler = new OneCoreScheduler(core.store, core.gate, core.pool, core.benchmark, core.evolution, {
    evolutionIntervalMs: 60_000,
    probeIntervalMs: 60_000,
    freeQuotaDailyCeiling: 4,
    skipAutoDiscovery: true,
  });

  // Start & stop lifecycle
  const started = scheduler.start();
  assert.equal(started.enabled, true);
  const stopped = scheduler.stop();
  assert.equal(stopped.enabled, false);

  // Tick 1: under quota ceiling (0 < 4) -> runs strictly bounded 3-case probe on at most 1 model
  const tick1 = await scheduler.runTick({ allowProbe: true, forceProbeWindow: true });
  assert.equal(tick1.skippedForQuota, false);
  assert.equal(tick1.probedModelId, 'untested_free_a');
  assert.equal(invokeCount, 3);
  assert.equal(scheduler.getStatus().totalProbeTicks, 1);

  // Consume quota up to daily ceiling (4 calls) so Tick 2 must skip probing to protect free quota
  for (let i = 0; i < 4; i += 1) {
    core.store.checkAndConsumeUserQuota('u1', 'untested_free_b', 100, 10);
  }
  const callsBeforeTick2 = invokeCount;
  const tick2 = await scheduler.runTick({ allowProbe: true, forceProbeWindow: true });
  assert.equal(tick2.skippedForQuota, true);
  assert.equal(tick2.probedModelId, null);
  assert.equal(invokeCount, callsBeforeTick2);
  assert.equal(scheduler.getStatus().skippedForQuotaCount, 1);

  core.store.close();
});

