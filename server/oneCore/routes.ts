/**
 * ONE CORE — Authenticated Express Control Routes (`/api/one-core/*`)
 *
 * Governance & Security Rules:
 * - Both `001` and `002` (plus admin/boss) share full ONE CORE engine governance (`isOneCoreGovernor`),
 *   while strictly keeping 001/002 private memories, personal chats, and user data isolated.
 * - Normal users receive `403` on engine management routes and NEVER see API keys or other users' data.
 * - Guests receive `401` on all protected routes.
 * - All mutating routes verify origin (`verifyMutationOrigin`) and validate inputs strictly.
 * - Raw API keys are NEVER returned in any response.
 */

import type express from 'express';
import {
  ONE_CORE_DOMAIN_LABELS,
  ONE_CORE_DOMAINS,
  isOneCoreGovernor,
  type OneCoreAdapterType,
  type OneCoreDomain,
  type OneCoreGovernorUser,
  type OneCoreTier,
} from './types.ts';
import { classifyMasterTask, getOneCoreRuntime, type OneCoreRuntime } from './masterEngine.ts';
import { validateProviderBaseUrl } from './gate.ts';

export interface OneCoreRouteDeps {
  getSessionUser: (req: express.Request) => OneCoreGovernorUser | null | undefined;
  verifyMutationOrigin: (req: express.Request, res: express.Response) => boolean;
  runtime?: OneCoreRuntime;
}

const VALID_ADAPTERS = new Set<OneCoreAdapterType>([
  'gemini',
  'openai_compatible',
  'one_ai_router',
  'ai_gateway',
  'local_ollama',
  'local_llamacpp',
  'one_bridge',
]);

export function registerOneCoreRoutes(app: express.Express, deps: OneCoreRouteDeps): void {
  const core = deps.runtime || getOneCoreRuntime();

  const requireAuth = (req: express.Request, res: express.Response): OneCoreGovernorUser | null => {
    const user = deps.getSessionUser(req);
    if (!user || !user.id) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return null;
    }
    return user;
  };

  const requireGovernor = (req: express.Request, res: express.Response): OneCoreGovernorUser | null => {
    const user = requireAuth(req, res);
    if (!user) return null;
    if (!isOneCoreGovernor(user)) {
      res.status(403).json({ ok: false, error: 'Forbidden: ONE CORE governance requires 001, 002, or admin authority.' });
      return null;
    }
    return user;
  };

  const actorLabel = (u: OneCoreGovernorUser): string => {
    const mn = String(u.memberNumber || u.earthId || '').trim();
    return mn ? `member:${mn}` : `user:${u.id}`;
  };

  // 1. Authenticated user's OWN quota summary (strictly scoped to caller's userId)
  app.get('/api/one-core/my-quota', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({
      ok: true,
      userId: user.id,
      quotas: core.store.getUserQuotaSummary(user.id),
    });
  });

  // 2. Full Engine Overview (001 / 002 / admin only — zero raw keys, zero user prompts)
  app.get('/api/one-core/overview', (req, res) => {
    const user = requireGovernor(req, res);
    if (!user) return;
    core.pool.syncDiscoveredModels();
    const tiers = core.pool.getTierSummary();
    const leaderboards = core.pool.getDomainLeaderboards();
    const champions = core.pool.getDomainChampions();
    const activePolicy = core.evolution.getActivePolicy();
    const policies = core.evolution.listPolicies(15);
    const recentTraces = core.store.listRequestTraces({ limit: 35 }).map((t) => ({
      ...t,
      // Scrub callerUserId to anonymized prefix in fleet view so personal identity isn't casually exposed
      callerUserId: t.callerUserId.slice(0, 6) + '…',
    }));
    const recentErrors = core.store.listRequestTraces({ onlyErrors: true, limit: 20 }).map((t) => ({
      ...t,
      callerUserId: t.callerUserId.slice(0, 6) + '…',
    }));
    const councilRuns = core.store.listCouncilRuns(20).map((c) => ({
      ...c,
      callerUserId: c.callerUserId.slice(0, 6) + '…',
    }));
    const benchmarks = core.store.listBenchmarkReports(undefined, 15);
    const todayUsage = core.store.getAggregateTodayUsage();
    const openWeightDistillation = core.evolution.getOpenWeightDistillationStatus();

    res.json({
      ok: true,
      status: tiers.enabledCount > 0 ? 'operational' : 'degraded_no_models',
      domains: ONE_CORE_DOMAINS,
      domainLabels: ONE_CORE_DOMAIN_LABELS,
      summary: {
        totalModels: tiers.total,
        enabledModels: tiers.enabledCount,
        tierACount: tiers.tierA.length,
        tierBCount: tiers.tierB.length,
        tierCCount: tiers.tierC.length,
        todayCalls: todayUsage.callsToday,
        todayTokens: todayUsage.tokensToday,
        activeUsersToday: todayUsage.activeUsersToday,
        activePolicyVersion: activePolicy.version,
      },
      models: core.pool.listModels(),
      champions,
      leaderboards,
      activePolicy,
      policies,
      guardrails: core.evolution.getImmutableGuardrails(),
      recentTraces,
      recentErrors,
      councilRuns,
      benchmarks,
      openWeightDistillation,
      scheduler: core.scheduler.getStatus(),
    });
  });

  // 3. List Models & Version History
  app.get('/api/one-core/models', (req, res) => {
    const user = requireGovernor(req, res);
    if (!user) return;
    res.json({
      ok: true,
      models: core.pool.listModels(),
      history: core.store.listModelHistory(undefined, 60),
    });
  });

  // 4. Register / Update Model (strict SSRF guard, enters Tier B probation)
  app.post('/api/one-core/models', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireGovernor(req, res);
    if (!user) return;
    const body = req.body || {};
    const displayName = String(body.displayName || '').trim();
    const provider = String(body.provider || '').trim();
    const adapterType = String(body.adapterType || '').trim() as OneCoreAdapterType;
    const upstreamModel = String(body.upstreamModel || '').trim();

    if (!displayName || !provider || !upstreamModel || !VALID_ADAPTERS.has(adapterType)) {
      return res.status(400).json({
        ok: false,
        error: 'displayName, provider, upstreamModel, and a valid adapterType are required.',
      });
    }

    const baseUrl = body.baseUrl ? String(body.baseUrl).trim() : undefined;
    const urlCheck = validateProviderBaseUrl(adapterType, baseUrl);
    if (!urlCheck.ok) {
      return res.status(400).json({ ok: false, error: urlCheck.error });
    }

    try {
      const model = core.pool.registerModel(
        {
          id: body.id ? String(body.id).trim() : undefined,
          displayName,
          provider,
          adapterType,
          upstreamModel,
          baseUrl,
          apiKey: body.apiKey ? String(body.apiKey).trim() : undefined,
          isFree: body.isFree !== false,
          isOpenWeight: Boolean(body.isOpenWeight),
          isLocal: Boolean(body.isLocal || adapterType === 'local_ollama' || adapterType === 'local_llamacpp'),
          contextWindow: Number(body.contextWindow) || 32768,
          supportsStreaming: body.supportsStreaming !== false,
          supportsTools: Boolean(body.supportsTools),
          allowedRoles: Array.isArray(body.allowedRoles) ? body.allowedRoles : ['all'],
        },
        actorLabel(user),
      );
      return res.json({ ok: true, model });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || 'Failed to register model.' });
    }
  });

  // 5. Re-sync Discovered Local/Free Models
  app.post('/api/one-core/models/sync', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireGovernor(req, res);
    if (!user) return;
    const models = core.pool.syncDiscoveredModels();
    res.json({ ok: true, models });
  });

  // 6. Change Tier (A / B / C Isolate)
  app.patch('/api/one-core/models/:id/tier', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireGovernor(req, res);
    if (!user) return;
    const modelId = String(req.params.id || '').trim();
    const tier = String(req.body?.tier || '').toUpperCase() as OneCoreTier;
    const reason = String(req.body?.reason || 'Manual governor tier update').trim().slice(0, 260);
    if (tier !== 'A' && tier !== 'B' && tier !== 'C') {
      return res.status(400).json({ ok: false, error: 'tier must be A, B, or C.' });
    }
    try {
      const model = core.pool.setModelTier(modelId, tier, reason, actorLabel(user));
      return res.json({ ok: true, model });
    } catch (err: any) {
      return res.status(404).json({ ok: false, error: err?.message || 'Model not found.' });
    }
  });

  // 7. Enable / Disable Model
  app.patch('/api/one-core/models/:id/enabled', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireGovernor(req, res);
    if (!user) return;
    const modelId = String(req.params.id || '').trim();
    const enabled = Boolean(req.body?.enabled);
    const reason = String(req.body?.reason || (enabled ? 'Enabled by governor' : 'Disabled by governor')).slice(0, 260);
    try {
      const model = core.pool.setModelEnabled(modelId, enabled, reason, actorLabel(user));
      return res.json({ ok: true, model });
    } catch (err: any) {
      return res.status(404).json({ ok: false, error: err?.message || 'Model not found.' });
    }
  });

  // 8. Benchmark Suite Metadata & Real Execution
  app.get('/api/one-core/benchmarks/suite', (req, res) => {
    const user = requireGovernor(req, res);
    if (!user) return;
    res.json({ ok: true, cases: core.benchmark.getSuiteMetadata() });
  });

  app.get('/api/one-core/benchmarks', (req, res) => {
    const user = requireGovernor(req, res);
    if (!user) return;
    const modelId = req.query.modelId ? String(req.query.modelId).trim() : undefined;
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    res.json({ ok: true, reports: core.store.listBenchmarkReports(modelId, limit) });
  });

  app.post('/api/one-core/benchmarks/run', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireGovernor(req, res);
    if (!user) return;
    const modelId = String(req.body?.modelId || '').trim();
    if (!modelId) {
      return res.status(400).json({ ok: false, error: 'modelId is required.' });
    }
    try {
      const caseIds = Array.isArray(req.body?.caseIds) ? req.body.caseIds.map(String) : undefined;
      const report = await core.benchmark.evaluateModel({
        modelId,
        triggeredBy: actorLabel(user),
        caseIds,
        applyRecommendedTier: req.body?.applyRecommendedTier !== false,
      });
      return res.json({ ok: true, report });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || 'Benchmark execution failed.' });
    }
  });

  // 9. Autonomous Evolution Trigger & 1-Click Rollback
  app.post('/api/one-core/evolution/run', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireGovernor(req, res);
    if (!user) return;
    const result = core.evolution.runAutonomousCycle({ force: true, actor: actorLabel(user) });
    res.json({ ok: true, result });
  });

  app.post('/api/one-core/evolution/rollback', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireGovernor(req, res);
    if (!user) return;
    const version = Number(req.body?.version);
    if (!Number.isInteger(version) || version < 1) {
      return res.status(400).json({ ok: false, error: 'Valid policy version integer is required.' });
    }
    try {
      const policy = core.evolution.rollbackToVersion(version);
      return res.json({ ok: true, policy });
    } catch (err: any) {
      return res.status(404).json({ ok: false, error: err?.message || 'Policy version not found.' });
    }
  });

  // 10. Dry-Run Route Simulation (zero external tokens spent)
  app.post('/api/one-core/simulate-route', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireGovernor(req, res);
    if (!user) return;
    const prompt = String(req.body?.prompt || '').trim();
    if (!prompt) return res.status(400).json({ ok: false, error: 'prompt is required.' });
    const domainHint = req.body?.domainHint ? (String(req.body.domainHint) as OneCoreDomain) : undefined;
    const cls = classifyMasterTask({ prompt, domainHint });
    const ranked = core.master.rankCandidates({
      domain: cls.domain,
      complexity: cls.complexity,
      estimatedTokens: cls.estimatedTokens,
      callerRole: 'governor',
      preferLocal: Boolean(req.body?.preferLocal),
    });
    res.json({
      ok: true,
      classification: cls,
      councilDefaultActive: cls.domain === 'coding' || cls.domain === 'research' || cls.domain === 'reasoning',
      rankedCandidates: ranked.map((r, i) => ({
        rank: i + 1,
        modelId: r.model.id,
        displayName: r.model.displayName,
        provider: r.model.provider,
        tier: r.model.tier,
        score: r.score,
        reason: r.reason,
      })),
    });
  });

  // 11. Request Traces & Council Audit Logs
  app.get('/api/one-core/traces', (req, res) => {
    const user = requireGovernor(req, res);
    if (!user) return;
    const onlyErrors = req.query.errors === '1' || req.query.errors === 'true';
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
    res.json({
      ok: true,
      traces: core.store.listRequestTraces({ onlyErrors, limit }).map((t) => ({
        ...t,
        callerUserId: t.callerUserId.slice(0, 6) + '…',
      })),
    });
  });

  app.get('/api/one-core/council', (req, res) => {
    const user = requireGovernor(req, res);
    if (!user) return;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
    res.json({
      ok: true,
      runs: core.store.listCouncilRuns(limit).map((c) => ({
        ...c,
        callerUserId: c.callerUserId.slice(0, 6) + '…',
      })),
    });
  });

  // 12. Background Quota-Aware Scheduler Status & Pause/Resume Toggle (001 / 002)
  app.get('/api/one-core/scheduler', (req, res) => {
    const user = requireGovernor(req, res);
    if (!user) return;
    res.json({ ok: true, scheduler: core.scheduler.getStatus() });
  });

  app.post('/api/one-core/scheduler/toggle', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireGovernor(req, res);
    if (!user) return;
    const enabled = Boolean(req.body?.enabled);
    const scheduler = enabled ? core.scheduler.start() : core.scheduler.stop();
    res.json({ ok: true, scheduler });
  });

  // 13. Open-Weight LoRA / QLoRA Scrubbed Dataset Export (001 / 002)
  app.post('/api/one-core/lora/export', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireGovernor(req, res);
    if (!user) return;
    try {
      const bundle = core.loraExporter.exportBundle();
      res.json({ ok: true, ...bundle });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Open-weight LoRA export failed.' });
    }
  });
}
