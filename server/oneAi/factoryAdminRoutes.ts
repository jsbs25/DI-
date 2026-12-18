import express from 'express';
import { oneAiDb } from './db.ts';
import { buildLiveModelPool, oneAiFactory } from './factoryRuntime.ts';
import { validatePromotionTransition } from './modelPool.ts';
import { listUnifiedHealthSnapshots } from './faultTolerance.ts';
import { runOfflineFactoryEval } from './factoryEvalLoop.ts';
import { buildRoutingDecisionRecord } from './explainableRouter.ts';
import { classifyAiTask } from './classifier.ts';
import { oneAiRouter } from './router.ts';
import {
  ALL_CAPABILITY_TAGS,
  PROMOTION_STAGE_ORDER,
  type ModelCapabilityTag,
  type PromotionStage,
} from './factoryTypes.ts';
import type { User } from '../../src/types/index.ts';

function getAdminId(req: express.Request): string {
  const admin = (req as any).__oneAiAdmin as User | undefined;
  return admin?.id || 'unknown-admin';
}

export function createFactoryAdminRouter() {
  const router = express.Router();

  // 1. Factory Overview KPIs (real SQLite + gateway health snapshots; zero mock telemetry)
  router.get('/overview', (_req, res) => {
    const pool = buildLiveModelPool();
    const providers = oneAiDb.listProviders();
    const latency = oneAiFactory.getLatencyAndFailoverSummary(24);
    const controls = oneAiFactory.getControls();
    const credits = oneAiFactory.credits.getAdminOverview();
    const healthNodes = listUnifiedHealthSnapshots();
    const latestEvals = oneAiFactory.listOfflineEvalRuns(1);

    const healthyModels = pool.filter((m) => m.enabled && m.healthStatus === 'healthy').length;
    const freeModels = pool.filter((m) => m.isFreeTier).length;
    const reviewDueModels = pool.filter((m) => m.promotionStage === 'review_due').length;
    const activeProviders = providers.filter((p) => p.status === 'active' && p.hasApiKey).length;
    const openCircuits = healthNodes.filter((n) => n.circuitState === 'open').length;

    res.json({
      success: true,
      kpis: {
        totalModels: pool.length,
        healthyModels,
        freeModels,
        reviewDueModels,
        activeProviders,
        totalProviders: providers.length,
        openCircuits,
        sampleCount24h: latency.sampleCount,
        successRate24h: latency.successRate,
        failoverRate24h: latency.failoverRate,
        p50Ms: latency.p50Ms,
        p95Ms: latency.p95Ms,
        maxConcurrentExperts: controls.maxConcurrentExperts,
        maintenanceMode: controls.maintenanceMode,
      },
      recentFailures: latency.recentFailures,
      healthNodes: healthNodes.slice(0, 40),
      creditsTotals: credits.totals,
      latestOfflineEval: latestEvals[0] || null,
      controls,
    });
  });

  // 2. Dynamic Model Pool (overlapping capability tags + promotion lifecycle + quota metadata)
  router.get('/model-pool', (req, res) => {
    const tagFilter = String(req.query.tag || '').trim() as ModelCapabilityTag;
    const stageFilter = String(req.query.stage || '').trim() as PromotionStage;
    const freeOnly = String(req.query.freeOnly || '') === '1';

    let pool = buildLiveModelPool();
    if (tagFilter && ALL_CAPABILITY_TAGS.includes(tagFilter)) {
      pool = pool.filter((m) => m.capabilityTags.includes(tagFilter));
    }
    if (stageFilter && PROMOTION_STAGE_ORDER.includes(stageFilter)) {
      pool = pool.filter((m) => m.promotionStage === stageFilter);
    }
    if (freeOnly) {
      pool = pool.filter((m) => m.isFreeTier);
    }
    res.json({
      success: true,
      total: pool.length,
      models: pool,
    });
  });

  // Audited promotion lifecycle transition
  router.post('/model-pool/:endpointId/promote', (req, res) => {
    const endpointId = String(req.params.endpointId || '').trim();
    const targetStage = String(req.body?.targetStage || '').trim() as PromotionStage;
    if (!endpointId || !PROMOTION_STAGE_ORDER.includes(targetStage)) {
      return res.status(400).json({ success: false, error: 'Invalid endpointId or targetStage.' });
    }
    const pool = buildLiveModelPool();
    const entry = pool.find((m) => m.endpointId === endpointId);
    const endpoint = oneAiDb.getEndpoint(endpointId);
    if (!entry || !endpoint) {
      return res.status(404).json({ success: false, error: 'Model endpoint not found.' });
    }
    const evals = oneAiDb.listEvaluations(200).filter((e) => e.endpointId === endpointId);
    const latest = evals[0];
    const check = validatePromotionTransition(entry.promotionStage, targetStage, endpoint, latest ? {
      hasBasicEval: latest.totalCases > 0,
      hasSpecializedEval: latest.totalCases >= 4,
      latestOverallScore: latest.overallScore,
      latestCodingScore: latest.codingScore,
      latestReasoningScore: latest.reasoningScore,
      latestMultilingualScore: latest.multilingualScore,
      lastEvalAt: latest.runAt,
    } : undefined);
    if (!check.ok) {
      return res.status(409).json({ success: false, error: check.reason || 'Promotion blocked by evidence gate.' });
    }
    oneAiFactory.setEndpointPromotionStage(endpointId, targetStage);
    oneAiDb.recordAdminAudit(getAdminId(req), 'factory_model_promote', endpointId, {
      fromStage: entry.promotionStage,
      toStage: targetStage,
    });
    res.json({ success: true, endpointId, fromStage: entry.promotionStage, toStage: targetStage });
  });

  router.patch('/model-pool/:endpointId/rate-meta', (req, res) => {
    const endpointId = String(req.params.endpointId || '').trim();
    const endpoint = oneAiDb.getEndpoint(endpointId);
    if (!endpoint) return res.status(404).json({ success: false, error: 'Model endpoint not found.' });
    const parseOpt = (v: unknown): number | null => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
    };
    const meta = {
      rpmLimit: parseOpt(req.body?.rpmLimit),
      tpmLimit: parseOpt(req.body?.tpmLimit),
      rpdLimit: parseOpt(req.body?.rpdLimit),
      quotaSource: String(req.body?.quotaSource || '').trim().slice(0, 120) || null,
    };
    oneAiFactory.setEndpointRateMetadata(endpointId, meta);
    oneAiDb.recordAdminAudit(getAdminId(req), 'factory_rate_meta_update', endpointId, meta);
    res.json({ success: true, endpointId, meta });
  });

  // 3. Explainable Routing Console
  router.get('/routing-decisions', (req, res) => {
    const limit = Math.max(1, Math.min(100, Number(req.query.limit || 30)));
    res.json({
      success: true,
      decisions: oneAiFactory.listRoutingDecisions(limit),
    });
  });

  router.post('/simulate-route', (req, res) => {
    const prompt = String(req.body?.prompt || '').trim();
    if (!prompt) return res.status(400).json({ success: false, error: 'Prompt is required.' });
    const classification = classifyAiTask({
      prompt,
      messages: [{ role: 'user', content: prompt }],
      mode: req.body?.mode,
      requiresTools: Boolean(req.body?.requiresTools),
      requiresStructuredOutput: Boolean(req.body?.requiresStructuredOutput),
      userAuthenticated: true,
    });
    const { policy, candidates } = oneAiRouter.selectCandidates({
      taskType: classification.taskType,
      privacyMode: classification.privacyMode,
      estimatedInputTokens: classification.estimatedInputTokens,
      hasImages: classification.hasImages,
      requiresTools: classification.requiresTools,
      requiresStructuredOutput: classification.requiresStructuredOutput,
      userTier: 'admin',
    });
    const extras = oneAiFactory.getEndpointPoolExtrasMap();
    const decision = buildRoutingDecisionRecord({
      requestId: `sim_${Date.now()}`,
      taskType: classification.taskType,
      privacyMode: classification.privacyMode,
      policy,
      candidates: candidates.map((c) => {
        const ex = extras.get(c.endpoint.endpointId);
        return { ...c, promotionStage: ex?.promotionStage, capabilityTags: ex?.capabilityTags, rpmLimit: ex?.rpmLimit };
      }),
      selectedEndpointId: candidates[0]?.endpoint.endpointId || null,
      estimatedInputTokens: classification.estimatedInputTokens,
      hasImages: classification.hasImages,
      requiresTools: classification.requiresTools,
      requiresStructuredOutput: classification.requiresStructuredOutput,
      failoverCount: 0,
      totalMs: 0,
    });
    res.json({ success: true, classification, decision });
  });

  // 4. ONE Credits Center (STRICTLY ADMIN-ONLY; never exposed in user-facing endpoints)
  router.get('/credits/overview', (_req, res) => {
    res.json({ success: true, ...oneAiFactory.credits.getAdminOverview() });
  });

  router.get('/credits/transactions', (req, res) => {
    const userId = String(req.query.userId || '').trim() || undefined;
    const limit = Math.max(1, Math.min(200, Number(req.query.limit || 50)));
    res.json({
      success: true,
      transactions: oneAiFactory.credits.listTransactions({ userId, limit }),
    });
  });

  router.post('/credits/adjust', (req, res) => {
    const userId = String(req.body?.userId || '').trim();
    const txType = req.body?.txType === 'grant' ? 'grant' : 'adjust';
    const creditsDelta = Number(req.body?.creditsDelta);
    const note = String(req.body?.note || '').trim().slice(0, 200);
    if (!userId || !Number.isFinite(creditsDelta) || creditsDelta === 0) {
      return res.status(400).json({ success: false, error: 'Valid userId and non-zero creditsDelta required.' });
    }
    const result = oneAiFactory.credits.adjustCreditsAtomic({
      userId,
      txType,
      creditsDelta,
      note: note || `admin_${txType}`,
      idempotencyKey: req.body?.idempotencyKey ? String(req.body.idempotencyKey).slice(0, 100) : undefined,
    });
    if (!result.ok) return res.status(409).json({ success: false, error: result.error });
    oneAiDb.recordAdminAudit(getAdminId(req), `factory_credits_${txType}`, userId, {
      creditsDelta,
      note,
      txId: result.tx?.txId,
    });
    res.json({ success: true, ...result });
  });

  router.post('/credits/refund', (req, res) => {
    const refTxId = String(req.body?.refTxId || '').trim();
    const note = String(req.body?.note || '').trim().slice(0, 200);
    if (!refTxId) return res.status(400).json({ success: false, error: 'refTxId is required.' });
    const result = oneAiFactory.credits.refundCreditsAtomic({ refTxId, note });
    if (!result.ok) return res.status(409).json({ success: false, error: result.error });
    oneAiDb.recordAdminAudit(getAdminId(req), 'factory_credits_refund', refTxId, { note, refundTxId: result.tx?.txId });
    res.json({ success: true, ...result });
  });

  router.patch('/credits/policy', (req, res) => {
    try {
      const updated = oneAiFactory.credits.updatePolicy({
        policyVersion: String(req.body?.policyVersion || '').trim(),
        inputPer1kTokens: Number(req.body?.inputPer1kTokens),
        outputPer1kTokens: Number(req.body?.outputPer1kTokens),
        cachedPer1kTokens: Number(req.body?.cachedPer1kTokens),
        toolCallFlatCredits: Number(req.body?.toolCallFlatCredits),
        freeTierMultiplier: Number(req.body?.freeTierMultiplier),
        defaultGrantCredits: Number(req.body?.defaultGrantCredits),
        allowNegativeBalance: Boolean(req.body?.allowNegativeBalance),
        updatedBy: getAdminId(req),
      });
      oneAiDb.recordAdminAudit(getAdminId(req), 'factory_credits_policy_update', updated.policyVersion, updated as unknown as Record<string, unknown>);
      res.json({ success: true, policy: updated });
    } catch (err: any) {
      res.status(400).json({ success: false, error: String(err?.message || 'Invalid credit policy.') });
    }
  });

  // 5. Capability Pipeline Traces (8 observable stages)
  router.get('/traces', (req, res) => {
    const limit = Math.max(1, Math.min(100, Number(req.query.limit || 30)));
    res.json({
      success: true,
      traces: oneAiFactory.listPipelineTraces(limit),
    });
  });

  // 6. Offline Mock Cassette Evaluation Loop
  router.get('/evals', (_req, res) => {
    res.json({
      success: true,
      runs: oneAiFactory.listOfflineEvalRuns(15),
    });
  });

  router.post('/evals/run-offline', (req, res) => {
    const controls = oneAiFactory.getControls();
    const report = runOfflineFactoryEval({ liveEvalEnabled: controls.liveEvalEnabled });
    oneAiFactory.recordOfflineEvalRun(report);
    oneAiDb.recordAdminAudit(getAdminId(req), 'factory_offline_eval_run', report.runId, {
      suiteVersion: report.suiteVersion,
      pipelinePassed: report.pipeline.passedCases,
      totalCases: report.pipeline.totalCases,
      paidCalls: report.pipeline.paidCalls,
    });
    res.json({ success: true, report });
  });

  // 7. System Control Center (confirmation-gated + audited)
  router.get('/controls', (_req, res) => {
    res.json({ success: true, controls: oneAiFactory.getControls() });
  });

  router.patch('/controls', (req, res) => {
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ success: false, error: 'Explicit confirmation required for control updates.' });
    }
    const patch: Record<string, unknown> = {};
    if (typeof req.body.maintenanceMode === 'boolean') patch.maintenanceMode = req.body.maintenanceMode;
    if (typeof req.body.liveEvalEnabled === 'boolean') patch.liveEvalEnabled = req.body.liveEvalEnabled;
    if (typeof req.body.strictCapabilityFallback === 'boolean') patch.strictCapabilityFallback = req.body.strictCapabilityFallback;
    if (typeof req.body.allowPaidOverflowGlobal === 'boolean') patch.allowPaidOverflowGlobal = req.body.allowPaidOverflowGlobal;
    if (req.body.maxConcurrentExperts !== undefined) {
      const n = Number(req.body.maxConcurrentExperts);
      if (Number.isFinite(n)) patch.maxConcurrentExperts = Math.max(1, Math.min(3, Math.floor(n)));
    }
    if (req.body.liveEvalDailyCap !== undefined) {
      const n = Number(req.body.liveEvalDailyCap);
      if (Number.isFinite(n)) patch.liveEvalDailyCap = Math.max(0, Math.min(200, Math.floor(n)));
    }
    const updated = oneAiFactory.updateControls(patch as any, getAdminId(req));
    oneAiDb.recordAdminAudit(getAdminId(req), 'factory_controls_update', 'global', patch);
    res.json({ success: true, controls: updated });
  });

  return router;
}
