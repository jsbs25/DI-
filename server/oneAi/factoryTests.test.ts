import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import {
  clearUnifiedHealthForTests,
  computeBackoffWithJitterMs,
  isCircuitOpen,
  isSafeToReplayAttempt,
  parseRetryAfterMs,
  redactSecretsInText,
  reportExternalNodeHealth,
} from './faultTolerance.ts';
import {
  buildModelPoolEntry,
  deriveCapabilityTags,
  isFallbackCompatible,
  validatePromotionTransition,
} from './modelPool.ts';
import { OneCreditsLedger } from './creditsLedger.ts';
import { buildRoutingDecisionRecord } from './explainableRouter.ts';
import { buildPipelineTrace, MAX_CONCURRENT_EXPERTS, shouldEnableCrossCheck } from './capabilityEngine.ts';
import { runOfflineFactoryEval } from './factoryEvalLoop.ts';
import { OneAiFactoryStore } from './factoryStore.ts';
import type { CanonicalModelRecord, ModelEndpointRecord, ProviderRecord, RoutingPolicyRecord } from './types.ts';

function makeFixtures() {
  const now = new Date().toISOString();
  const provider: ProviderRecord = {
    id: 'groq',
    name: 'Groq',
    adapterType: 'groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKeyMask: 'gsk_***',
    hasApiKey: true,
    billingMode: 'free_only',
    allowPaidOverflow: false,
    dailyUsdCap: 0,
    monthlyUsdCap: 0,
    currentDaySpendUsd: 0,
    currentMonthSpendUsd: 0,
    zdrEnabledAccount: true,
    status: 'active',
    notes: '',
    updatedAt: now,
  };
  const canonical: CanonicalModelRecord = {
    canonicalId: 'qwen3-coder-free',
    family: 'qwen',
    displayName: 'Qwen3 Coder Free',
    modelVersion: '3',
    category: 'code',
    contextLength: 131072,
    maxOutputTokens: 8192,
    supportsStreaming: true,
    supportsImages: false,
    supportsAudio: false,
    supportsVideo: false,
    supportsTools: true,
    supportsStructuredOutput: true,
    supportsCode: true,
    supportedLanguages: ['zh', 'en', 'ar'],
    licenseType: 'apache-2.0',
    commercialAllowed: true,
    officialDocUrl: '',
    createdAt: now,
    updatedAt: now,
  };
  const endpoint: ModelEndpointRecord = {
    endpointId: 'ep-qwen-coder',
    canonicalId: canonical.canonicalId,
    providerId: provider.id,
    upstreamModelId: 'qwen/qwen3-coder:free',
    apiType: 'openai_chat',
    isFreeTier: true,
    freeQuotaNote: 'Free tier',
    freeQuotaUpdatedAt: now,
    inputPricePer1m: 0,
    outputPricePer1m: 0,
    mayTrainOnPrompts: false,
    dataRetentionPolicy: 'zdr',
    regionRouting: 'global',
    approvalStatus: 'approved',
    approvedBy: 'admin',
    approvedAt: now,
    healthStatus: 'healthy',
    cooldownUntil: 0,
    consecutiveFailures: 0,
    avgTtftMs: 420,
    avgTps: 110,
    qualityScore: 84,
    toolReliabilityScore: 88,
    lastTestedAt: now,
    lastErrorCategory: null,
    lastErrorMessage: null,
    discoverySource: 'test',
    enabled: true,
    updatedAt: now,
  };
  const policy: RoutingPolicyRecord = {
    taskType: 'D',
    labelZh: '编程',
    labelEn: 'Coding',
    weightQuality: 0.45,
    weightCost: 0.2,
    weightLatency: 0.15,
    weightHealth: 0.2,
    defaultPrivacyMode: 'strict_zdr',
    maxFirstByteTimeoutMs: 4500,
    allowPaidEndpoints: false,
    minContextLength: 8192,
    requiresVision: false,
    requiresTools: true,
    requiresStructuredOutput: false,
    preferredFamilies: ['qwen'],
    updatedAt: now,
  };
  return { provider, canonical, endpoint, policy };
}

test('faultTolerance: backoff with jitter, Retry-After, circuit breaker, secret redaction, side-effect guard', () => {
  clearUnifiedHealthForTests();
  const ms = computeBackoffWithJitterMs({ attempt: 2, baseMs: 500, maxMs: 10000, randomValue: 0.5 });
  assert.equal(ms, 2000);
  const capped = computeBackoffWithJitterMs({ attempt: 1, baseMs: 500, maxMs: 10000, retryAfterMs: 4500, randomValue: 0.5 });
  assert.equal(capped, 4500);
  assert.equal(parseRetryAfterMs('12'), 12000);

  const snap = reportExternalNodeHealth({
    id: 'node-429',
    providerId: 'openrouter',
    source: 'openrouter_free',
    ok: false,
    httpStatus: 429,
    errorMessage: 'HTTP 429 Bearer sk-1234567890abcdef',
  });
  assert.equal(snap.circuitState, 'open');
  assert.equal(snap.lastErrorCategory, 'rate_limited');
  assert.ok(!String(snap.lastErrorMessage).includes('sk-1234567890abcdef'));
  assert.ok(redactSecretsInText('api_key=secret123456').includes('[REDACTED]'));
  assert.equal(isCircuitOpen('node-429'), true);

  reportExternalNodeHealth({ id: 'node-429', source: 'openrouter_free', ok: true, latencyMs: 310 });
  assert.equal(isCircuitOpen('node-429'), false);

  const unsafeReplay = isSafeToReplayAttempt({
    emittedFirstByte: false,
    hasMutatingToolExecuted: true,
    idempotencyProtected: false,
    errorCategory: 'rate_limited',
  });
  assert.equal(unsafeReplay.safe, false);
  assert.equal(unsafeReplay.reason, 'mutating_side_effect_without_idempotency');

  const safeReplay = isSafeToReplayAttempt({
    emittedFirstByte: false,
    hasMutatingToolExecuted: false,
    idempotencyProtected: true,
    errorCategory: 'rate_limited',
  });
  assert.equal(safeReplay.safe, true);
});

test('modelPool: overlapping tags, evidence-gated promotion lifecycle, fallback compatibility', () => {
  const { canonical, endpoint } = makeFixtures();
  const tags = deriveCapabilityTags(canonical, endpoint);
  assert.ok(tags.includes('coding'));
  assert.ok(tags.includes('chinese'));
  assert.ok(tags.includes('arabic_multilingual'));
  assert.ok(tags.includes('long_context'));
  assert.ok(tags.includes('fast'));

  // Untested candidate CANNOT jump directly to stable
  const jumpCheck = validatePromotionTransition('candidate', 'stable', { ...endpoint, lastTestedAt: null });
  assert.equal(jumpCheck.ok, false);

  // Basic tested without specialized eval CANNOT promote to specialized_tested
  const noEval = validatePromotionTransition('basic_tested', 'specialized_tested', endpoint, {
    hasBasicEval: true,
    hasSpecializedEval: false,
    latestOverallScore: null,
    latestCodingScore: null,
    latestReasoningScore: null,
    latestMultilingualScore: null,
    lastEvalAt: null,
  });
  assert.equal(noEval.ok, false);

  // With verified specialized eval >= 75, canary -> stable succeeds
  const okStable = validatePromotionTransition('canary', 'stable', endpoint, {
    hasBasicEval: true,
    hasSpecializedEval: true,
    latestOverallScore: 86,
    latestCodingScore: 88,
    latestReasoningScore: 80,
    latestMultilingualScore: 82,
    lastEvalAt: new Date().toISOString(),
  });
  assert.equal(okStable.ok, true);

  const entry = buildModelPoolEntry(canonical, endpoint);
  assert.ok(entry.capabilityTags.includes('coding'));

  // Compatibility guard blocks vision-missing fallback for vision tasks
  const incompat = isFallbackCompatible(canonical, { requiresVision: true, requiresTools: true });
  assert.equal(incompat.compatible, false);
  assert.ok(incompat.notes.includes('missing_vision'));
});

test('creditsLedger: atomic charge, idempotency dedup, refund reversal, cached tokens, user isolation', () => {
  const db = new DatabaseSync(':memory:');
  const ledger = new OneCreditsLedger(db);

  const first = ledger.chargeCreditsAtomic({
    userId: 'user-a',
    requestId: 'req-1',
    idempotencyKey: 'idem-req-1',
    inputTokens: 2000,
    outputTokens: 1000,
    cachedTokens: 1000, // 1000 billable in (1.0) + 1000 cached (0.25) + 1000 out (2.5) = 3.75
    toolCalls: 1, // +0.5 => 4.25
    isFreeTier: true,
    taskType: 'D',
    providerId: 'groq',
    endpointId: 'ep-qwen-coder',
  });
  assert.equal(first.ok, true);
  assert.equal(first.duplicate, false);
  assert.equal(first.tx?.creditsDelta, -4.25);
  assert.equal(first.account?.balanceCredits, 995.75);

  // Duplicate retry MUST NOT double-charge
  const retry = ledger.chargeCreditsAtomic({
    userId: 'user-a',
    requestId: 'req-1',
    idempotencyKey: 'idem-req-1',
    inputTokens: 2000,
    outputTokens: 1000,
    cachedTokens: 1000,
    toolCalls: 1,
    isFreeTier: true,
  });
  assert.equal(retry.ok, true);
  assert.equal(retry.duplicate, true);
  assert.equal(retry.account?.balanceCredits, 995.75);

  // Refund restores balance atomically and is idempotent
  const ref1 = ledger.refundCreditsAtomic({ refTxId: first.tx!.txId, note: 'upstream_failed' });
  assert.equal(ref1.ok, true);
  assert.equal(ref1.account?.balanceCredits, 1000);
  const ref2 = ledger.refundCreditsAtomic({ refTxId: first.tx!.txId, note: 'duplicate_refund' });
  assert.equal(ref2.ok, true);
  assert.equal(ref2.duplicate, true);
  assert.equal(ref2.account?.balanceCredits, 1000);

  // Negative balance rejection
  const over = ledger.chargeCreditsAtomic({
    userId: 'user-a',
    requestId: 'req-over',
    inputTokens: 0,
    outputTokens: 0,
    explicitCredits: 5000,
  });
  assert.equal(over.ok, false);
  assert.equal(over.error, 'insufficient_internal_credits');

  // Strict user isolation
  const userB = ledger.getAccount('user-b');
  assert.equal(userB.balanceCredits, 1000);
  assert.equal(ledger.listTransactions({ userId: 'user-b' }).length, 0);

  // Policy update versioning
  const p2 = ledger.updatePolicy({
    policyVersion: 'v2.0.0',
    inputPer1kTokens: 2,
    outputPer1kTokens: 4,
    cachedPer1kTokens: 0.5,
    toolCallFlatCredits: 1,
    freeTierMultiplier: 1,
    defaultGrantCredits: 500,
    allowNegativeBalance: false,
    updatedBy: 'admin-1',
  });
  assert.equal(p2.policyVersion, 'v2.0.0');
  db.close();
});

test('explainableRouter & capabilityEngine: 11-factor breakdown, concurrency cap <= 3, objective cross-check', () => {
  const { provider, canonical, endpoint, policy } = makeFixtures();
  const nonToolModel: CanonicalModelRecord = { ...canonical, canonicalId: 'text-only', supportsTools: false };
  const nonToolEp: ModelEndpointRecord = { ...endpoint, endpointId: 'ep-no-tool' };

  const decision = buildRoutingDecisionRecord({
    requestId: 'req-explain-1',
    taskType: 'D',
    privacyMode: 'strict_zdr',
    policy,
    candidates: [
      { endpoint, canonical, provider, score: 91.5 },
      { endpoint: nonToolEp, canonical: nonToolModel, provider, score: 70.0 },
    ],
    selectedEndpointId: endpoint.endpointId,
    estimatedInputTokens: 1200,
    hasImages: false,
    requiresTools: true,
    requiresStructuredOutput: false,
    failoverCount: 0,
    totalMs: 420,
  });
  assert.equal(decision.selectedEndpointId, endpoint.endpointId);
  assert.deepEqual(decision.fallbackEndpointIds, []); // non-tool endpoint excluded from compatible fallbacks
  assert.equal(decision.candidates[0].factors.taskCapabilityFit, 100);
  assert.equal(decision.candidates[1].compatible, false);

  const trace = buildPipelineTrace({
    requestId: 'req-explain-1',
    taskType: 'D',
    mode: 'agent',
    concurrencyUsed: 9, // must clamp to 3
    selectedEndpointId: endpoint.endpointId,
    fallbackCount: 0,
    overallStatus: 'success',
    stages: [{ stage: 'intake', status: 'completed', durationMs: 3, detail: 'ok' }],
  });
  assert.equal(trace.concurrencyUsed, MAX_CONCURRENT_EXPERTS);
  assert.equal(trace.stages.length, 8);

  assert.equal(shouldEnableCrossCheck({ taskType: 'D', requiresTools: true, hasObjectiveEvidence: false }).enabled, false);
  assert.equal(shouldEnableCrossCheck({ taskType: 'D', requiresTools: true, hasObjectiveEvidence: true }).enabled, true);
});

test('factoryEvalLoop & factoryStore: zero paid calls offline cassette suite + persistence', () => {
  const report = runOfflineFactoryEval({ liveEvalEnabled: false });
  assert.equal(report.mode, 'mock-cassette');
  assert.equal(report.pipeline.paidCalls, 0);
  assert.equal(report.baseline.paidCalls, 0);
  assert.equal(report.liveEvalStatus, 'disabled_by_policy');
  assert.ok(report.pipeline.successRate > report.baseline.successRate);
  assert.ok(report.categories.some((c) => c.category === 'arabic_zh_ar' && c.pipelineScore === 1));
  assert.ok(report.categories.some((c) => c.category === 'coding' && c.pipelineScore === 1));
  assert.ok(report.categories.some((c) => c.category === 'reasoning' && c.pipelineScore === 1));

  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE model_endpoints (endpoint_id TEXT PRIMARY KEY, updated_at TEXT);
    CREATE TABLE ai_usage_ledger (
      request_id TEXT PRIMARY KEY, task_type TEXT, selected_endpoint_id TEXT,
      failover_count INTEGER, total_ms INTEGER, status TEXT, error_category TEXT, created_at TEXT
    );
  `);
  const store = new OneAiFactoryStore(db);
  store.recordOfflineEvalRun(report);
  assert.equal(store.listOfflineEvalRuns(5).length, 1);

  const controls = store.updateControls({ maxConcurrentExperts: 99, strictCapabilityFallback: true }, 'admin-1');
  assert.equal(controls.maxConcurrentExperts, 3); // clamped to safe cap
  assert.equal(store.getControls().updatedBy, 'admin-1');

  db.prepare(
    'INSERT INTO ai_usage_ledger (request_id, task_type, selected_endpoint_id, failover_count, total_ms, status, error_category, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run('r1', 'D', 'ep-1', 1, 800, 'degraded', null, new Date().toISOString());
  const summary = store.getLatencyAndFailoverSummary(24);
  assert.equal(summary.sampleCount, 1);
  assert.equal(summary.failoverRate, 1);
  assert.equal(summary.p50Ms, 800);
  db.close();
});
