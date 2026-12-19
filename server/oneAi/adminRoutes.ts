import express from 'express';
import type { User } from '../../src/types/index.ts';
import type { AiTaskType, ApprovalStatus } from './types.ts';
import { oneAiDb } from './db.ts';
import { validateExternalAiBaseUrl } from './crypto.ts';
import { getInternalEvalToken, isOneAiAdmin, requireAdminMiddleware } from './quotaAndSecurity.ts';
import { autoActivateReadyEndpoints, probeAndVerifyEndpoint, runGlobalModelDiscovery } from './discovery.ts';
import { runObjectiveBenchmark } from './evaluator.ts';
import {
  listEvalSuiteMeta,
  runEvalSuite,
  type EvalChatFn,
  type EvalSuiteResult,
} from './evalSuite.ts';
import { oneAiRouter } from './router.ts';
import { buildOneCoreSnapshot } from './coreControlPlane.ts';
import { createSelfDevRouter } from './selfDevRoutes.ts';
import { distillFromEvalResult, isTeacherDistillEnabled } from '../ai/teacherDistill.ts';
import { aiMemoryStore } from '../ai/memoryStore.ts';
import { isSemanticMemoryEnabled } from '../ai/semanticMemory.ts';
import { getPersonaStateStore, isPersonaStateEnabled } from '../ai/personaState.ts';

export function createOneAiAdminRouter(resolveSessionUser: (req: express.Request) => User | undefined) {
  const router = express.Router();

  // Lightweight access check for frontend navbar/hub button visibility (never exposes secrets)
  router.get('/access', (req, res) => {
    const user = resolveSessionUser(req);
    res.json({
      success: true,
      authenticated: Boolean(user),
      isAdmin: isOneAiAdmin(user),
    });
  });

  // Strict RBAC + CSRF origin gate for every operational route below
  router.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      const authHeader = String(req.headers.authorization || '').trim();
      const hasBearer = authHeader.startsWith('Bearer ') && authHeader.length > 12;
      const hasCustomHeader = Boolean(String(req.headers['x-requested-with'] || '').trim());
      const origin = String(req.headers.origin || '').trim();
      if (!hasBearer && !hasCustomHeader && origin) {
        let allowed = false;
        try {
          const originHost = new URL(origin).host.toLowerCase();
          const expectedHost = String(
            (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || ''
          ).toLowerCase();
          allowed = Boolean(expectedHost && originHost === expectedHost);
        } catch {}
        if (!allowed) {
          return res.status(403).json({ success: false, error: 'Invalid request origin.' });
        }
      }
    }
    const admin = requireAdminMiddleware(resolveSessionUser, req, res);
    if (!admin) return;
    (req as any).__oneAiAdmin = admin;
    next();
  });

  // ONE CORE snapshot is read-only: it exposes measured capability and routing readiness, never provider secrets.
  router.get('/core/snapshot', (_req, res) => {
    res.json({ success: true, snapshot: buildOneCoreSnapshot() });
  });

  router.get('/overview', (_req, res) => {
    const metrics = oneAiDb.getOverviewMetrics();
    const providers = oneAiDb.listProviders();
    const policies = oneAiDb.listRoutingPolicies();
    const discoveryRuns = oneAiDb.listDiscoveryRuns(10);
    const recentLedger = oneAiDb.listRecentLedger(25);
    res.json({
      success: true,
      metrics,
      providers,
      policies,
      discoveryRuns,
      recentLedger,
    });
  });

  router.get('/providers', (_req, res) => {
    res.json({ success: true, providers: oneAiDb.listProviders() });
  });

  router.get('/providers-guide', (_req, res) => {
    const providers = oneAiDb.listProviders();
    const metaMap: Record<
      string,
      { envVars: string[]; signupUrl: string; freeTier: string; privacy: string; anonymousReady?: boolean }
    > = {
      kilo: {
        envVars: ['KILO_API_KEY (可选)'],
        signupUrl: 'https://kilo.ai/',
        freeTier: '共享免费池无需密钥即可试跑 (kilo-auto/free, baidu/ernie-5.5-flash-preview:free)',
        privacy: '共享免费池标记 may_train；高隐私任务默认隔离，仅在无私有 Key 时保底',
        anonymousReady: true,
      },
      gemini: {
        envVars: ['GEMINI_API_KEY'],
        signupUrl: 'https://aistudio.google.com/apikey',
        freeTier: 'AI Studio Free Tier + 实时语音 Live API / 多模态引擎',
        privacy: 'Paid Tier 零训练保留；Free Tier 遵循 Google API 条款',
      },
      groq: {
        envVars: ['GROQ_API_KEY'],
        signupUrl: 'https://console.groq.com/keys',
        freeTier: 'Developer Free Tier (~30 RPM / 1K RPD，超低延迟)',
        privacy: '支持 ZDR 零数据保留',
      },
      cerebras: {
        envVars: ['CEREBRAS_API_KEY'],
        signupUrl: 'https://cloud.cerebras.ai/',
        freeTier: '免费极速推理 Tier',
        privacy: '默认 ZDR（零数据保留）',
      },
      openrouter: {
        envVars: ['OPENROUTER_API_KEY'],
        signupUrl: 'https://openrouter.ai/keys',
        freeTier: ':free 聚合通道 (Llama 3.3 / Qwen / DeepSeek 等)',
        privacy: '支持 provider.zdr = true 硬过滤',
      },
      deepseek: {
        envVars: ['DEEPSEEK_API_KEY'],
        signupUrl: 'https://platform.deepseek.com/api_keys',
        freeTier: '新用户赠送额度 + 极低成本按量（已设每日/月预算锁）',
        privacy: '官方直连 API',
      },
      qwen: {
        envVars: ['DASHSCOPE_API_KEY', 'QWEN_API_KEY'],
        signupUrl: 'https://bailian.console.aliyun.com/',
        freeTier: '阿里云百炼新用户免费 Token 额度',
        privacy: '企业 API 不用于训练',
      },
      zhipu: {
        envVars: ['ZHIPU_API_KEY'],
        signupUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
        freeTier: 'glm-4-flash 官方长期免费（受 QPS 限制）',
        privacy: '官方标准隐私策略',
      },
      workers_ai: {
        envVars: ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
        signupUrl: 'https://dash.cloudflare.com/',
        freeTier: '每日 10,000 Neurons 免费额度',
        privacy: '不用输入输出训练模型 (ZDR)',
      },
      nvidia: {
        envVars: ['NVIDIA_API_KEY'],
        signupUrl: 'https://build.nvidia.com/',
        freeTier: '免费档约 40 RPM（Llama 3.3 70B 等）',
        privacy: '官方标准隐私策略',
      },
      mistral: {
        envVars: ['MISTRAL_API_KEY'],
        signupUrl: 'https://console.mistral.ai/',
        freeTier: 'La Plateforme 免费档（Mistral Small 等）',
        privacy: '官方标准隐私策略',
      },
      huggingface: {
        envVars: ['HF_TOKEN', 'HUGGINGFACE_API_KEY'],
        signupUrl: 'https://huggingface.co/settings/tokens',
        freeTier: '开源推理免费月度额度',
        privacy: '依赖具体托管方',
      },
    };

    const guide = providers.map((p) => {
      const m = metaMap[p.id] || {
        envVars: [],
        signupUrl: '',
        freeTier: p.notes,
        privacy: p.zdrEnabledAccount ? 'ZDR' : 'Standard',
      };
      const readiness = p.hasApiKey
        ? 'configured_byok'
        : m.anonymousReady
          ? 'active_shared_free'
          : 'missing_key';
      return {
        id: p.id,
        name: p.name,
        billingMode: p.billingMode,
        status: p.status,
        hasApiKey: p.hasApiKey,
        apiKeyMask: p.apiKeyMask,
        readiness,
        freeTierSummary: m.freeTier,
        zdrNote: m.privacy,
        envVarNames: m.envVars,
        ...m,
      };
    });

    res.json({ success: true, guides: guide, guide });
  });

  router.post('/providers', async (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const {
      id,
      name,
      adapterType,
      baseUrl,
      apiKey,
      billingMode,
      allowPaidOverflow,
      dailyUsdCap,
      monthlyUsdCap,
      zdrEnabledAccount,
      status,
      notes,
      accountId,
    } = req.body || {};

    const cleanId = String(id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!cleanId) return res.status(400).json({ success: false, error: 'Provider ID is required' });

    if (baseUrl) {
      const check = validateExternalAiBaseUrl(String(baseUrl));
      if (!check.ok) return res.status(400).json({ success: false, error: check.error });
    }

    oneAiDb.upsertProviderConfig({
      id: cleanId,
      name: name ? String(name).trim() : undefined,
      adapterType,
      baseUrl: baseUrl ? String(baseUrl).trim() : undefined,
      apiKey: typeof apiKey === 'string' && apiKey.trim() !== '' ? apiKey.trim() : undefined,
      billingMode,
      allowPaidOverflow: typeof allowPaidOverflow === 'boolean' ? allowPaidOverflow : undefined,
      dailyUsdCap: dailyUsdCap !== undefined ? Number(dailyUsdCap) : undefined,
      monthlyUsdCap: monthlyUsdCap !== undefined ? Number(monthlyUsdCap) : undefined,
      zdrEnabledAccount: typeof zdrEnabledAccount === 'boolean' ? zdrEnabledAccount : undefined,
      status,
      notes: notes !== undefined ? String(notes) : undefined,
      accountId: accountId !== undefined ? String(accountId) : undefined,
    });

    oneAiDb.recordAdminAudit(admin.id, 'upsert_provider', cleanId, {
      updatedKey: Boolean(apiKey),
      billingMode,
      dailyUsdCap,
      monthlyUsdCap,
      status,
    });

    let activationSummary = null;
    if ((typeof apiKey === 'string' && apiKey.trim() !== '') || cleanId === 'kilo') {
      activationSummary = await autoActivateReadyEndpoints(cleanId, admin.id).catch(() => null);
    }

    res.json({ success: true, providers: oneAiDb.listProviders(), activation: activationSummary });
  });

  router.post('/auto-activate', async (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const providerId = req.body?.providerId ? String(req.body.providerId).trim().toLowerCase() : undefined;
    try {
      const summary = await autoActivateReadyEndpoints(providerId, admin.id);
      oneAiDb.recordAdminAudit(admin.id, 'auto_activate_endpoints', providerId || 'all_ready', {
        probed: summary.probed,
        activated: summary.activated,
        failed: summary.failed,
      });
      res.json({ success: true, ...summary });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Auto-activation failed' });
    }
  });

  router.get('/catalog', (req, res) => {
    const statusFilter = req.query.status ? (String(req.query.status) as ApprovalStatus) : undefined;
    const canonicalModels = oneAiDb.listCanonicalModels();
    const endpoints = oneAiDb.listEndpoints(statusFilter ? { approvalStatus: statusFilter } : undefined);
    const evaluations = oneAiDb.listEvaluations(60);
    res.json({
      success: true,
      canonicalModels,
      endpoints,
      evaluations,
    });
  });

  router.post('/catalog/discover', async (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    try {
      const summary = await runGlobalModelDiscovery();
      oneAiDb.recordAdminAudit(admin.id, 'run_discovery', 'global_catalog', {
        totalFetched: summary.totalFetched,
        totalNew: summary.totalNew,
      });
      res.json({ success: true, ...summary });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Discovery failed' });
    }
  });

  router.post('/endpoints/:id/probe', async (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const result = await probeAndVerifyEndpoint(req.params.id, admin.id);
    oneAiDb.recordAdminAudit(admin.id, 'probe_endpoint', req.params.id, {
      ok: result.ok,
      ttftMs: result.ttftMs,
      error: result.error,
    });
    res.json({ success: result.ok, ...result });
  });

  router.post('/endpoints/:id/evaluate', async (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    try {
      const evaluation = await runObjectiveBenchmark(req.params.id);
      oneAiDb.recordAdminAudit(admin.id, 'evaluate_endpoint', req.params.id, {
        overallScore: evaluation.overallScore,
        passedCases: evaluation.passedCases,
      });
      res.json({ success: true, evaluation });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || 'Evaluation failed' });
    }
  });

  router.post('/endpoints/:id/approval', (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const { status, enabled } = req.body || {};
    const valid: ApprovalStatus[] = ['discovered', 'verified', 'evaluated', 'approved', 'rejected', 'retired'];
    if (!valid.includes(status)) {
      return res.status(400).json({ success: false, error: 'Invalid approval status' });
    }
    const existing = oneAiDb.getEndpoint(req.params.id);
    if (!existing) return res.status(404).json({ success: false, error: 'Endpoint not found' });

    oneAiDb.updateEndpointApproval(
      req.params.id,
      status,
      admin.id,
      typeof enabled === 'boolean' ? enabled : status === 'approved'
    );
    oneAiDb.recordAdminAudit(admin.id, `endpoint_${status}`, req.params.id, { enabled });
    res.json({ success: true, endpoint: oneAiDb.getEndpoint(req.params.id) });
  });

  router.post('/endpoints/:id/reset-health', (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const existing = oneAiDb.getEndpoint(req.params.id);
    if (!existing) return res.status(404).json({ success: false, error: 'Endpoint not found' });
    oneAiDb.recordEndpointTelemetry(req.params.id, { ok: true });
    oneAiDb.recordAdminAudit(admin.id, 'reset_endpoint_health', req.params.id, {});
    res.json({ success: true, endpoint: oneAiDb.getEndpoint(req.params.id) });
  });

  router.post('/endpoints/:id/merge-canonical', (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const targetCanonicalId = String(req.body?.canonicalId || '').trim();
    if (!targetCanonicalId) return res.status(400).json({ success: false, error: 'canonicalId is required' });
    oneAiDb.reassignEndpointCanonical(req.params.id, targetCanonicalId);
    oneAiDb.recordAdminAudit(admin.id, 'merge_canonical', req.params.id, { targetCanonicalId });
    res.json({ success: true, endpoint: oneAiDb.getEndpoint(req.params.id) });
  });

  router.get('/policies', (_req, res) => {
    res.json({ success: true, policies: oneAiDb.listRoutingPolicies() });
  });

  router.patch('/policies/:taskType', (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const taskType = String(req.params.taskType || '').toUpperCase() as AiTaskType;
    oneAiDb.updateRoutingPolicy(taskType, req.body || {});
    oneAiDb.recordAdminAudit(admin.id, 'update_policy', taskType, req.body || {});
    res.json({ success: true, policy: oneAiDb.getRoutingPolicy(taskType) });
  });

  router.post('/simulate-route', async (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const { prompt = 'Hello', mode = 'general', forceEndpointId } = req.body || {};
    const result = await oneAiRouter.executeUnifiedTurn({
      requestId: `sim_${Date.now()}`,
      userId: admin.id,
      subjectKey: `admin:${admin.id}`,
      userTier: 'admin',
      prompt: String(prompt),
      messages: [{ role: 'user', content: String(prompt) }],
      mode: String(mode),
      stream: false,
      forceEndpointIdForAdminTest: forceEndpointId ? String(forceEndpointId) : undefined,
    });
    oneAiDb.recordAdminAudit(admin.id, 'simulate_route', result.selectedEndpointId || 'none', {
      success: result.success,
      taskType: result.taskType,
      failoverCount: result.failoverCount,
    });
    res.json({ success: result.success, simulation: result });
  });

  router.get('/audit', (_req, res) => {
    res.json({
      success: true,
      ledger: oneAiDb.listRecentLedger(80),
      adminAudit: oneAiDb.listAdminAuditLogs(60),
    });
  });

  // ---- 系统评测套件（前置步：评测基线） ----
  // 经 loopback 走真实 /api/ai/chat 管线对"系统"跑，不改现有链路；结果存 ai_model_evaluations。
  let evalSuiteRunning = false;

  const buildLoopbackChatFn = (): EvalChatFn => {
    const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
    return async ({ prompt, sessionId, profileKey }) => {
      const started = Date.now();
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/ai/chat`, {
          method: 'POST',
          // 内部评测令牌：让评测不被算作访客配额（2026-11-28 全零事故修复）
          headers: { 'Content-Type': 'application/json', 'x-one-internal-eval': getInternalEvalToken() },
          body: JSON.stringify({ prompt, sessionId, profileKey, stream: false }),
          signal: AbortSignal.timeout(95_000),
        });
        const data: any = await res.json().catch(() => ({}));
        const text = String(data?.reply || data?.message?.content || '');
        return {
          text,
          latencyMs: Date.now() - started,
          httpStatus: res.status,
          error: res.ok ? undefined : String(data?.error || `HTTP ${res.status}`),
        };
      } catch (err: any) {
        return { text: '', latencyMs: Date.now() - started, error: err?.message || String(err) };
      }
    };
  };

  const summarizeSystemRun = (rec: { id: string; suiteVersion: string; systemVersion?: string; overallScore: number; avgTtftMs: number; passedCases: number; totalCases: number; runAt: string; reportJson: string }) => {
    let categoryScores: any = null;
    let toolSuccessRate: number | null = null;
    let memoryHitRate: number | null = null;
    try {
      const parsed = JSON.parse(rec.reportJson);
      categoryScores = parsed.categoryScores || null;
      toolSuccessRate = typeof parsed.toolSuccessRate === 'number' ? parsed.toolSuccessRate : null;
      memoryHitRate = typeof parsed.memoryHitRate === 'number' ? parsed.memoryHitRate : null;
    } catch {}
    return {
      id: rec.id,
      suiteVersion: rec.suiteVersion,
      systemVersion: rec.systemVersion || '',
      overallScore: rec.overallScore,
      avgLatencyMs: rec.avgTtftMs,
      passedCases: rec.passedCases,
      totalCases: rec.totalCases,
      runAt: rec.runAt,
      categoryScores,
      toolSuccessRate,
      memoryHitRate,
    };
  };

  router.get('/eval-suite', (_req, res) => {
    const runs = oneAiDb.listSystemEvaluations(20).map(summarizeSystemRun);
    res.json({ success: true, meta: listEvalSuiteMeta(), runs, running: evalSuiteRunning });
  });

  router.get('/eval-suite/runs/:id', (req, res) => {
    const rec = oneAiDb.listSystemEvaluations(50).find((r) => r.id === req.params.id);
    if (!rec) return res.status(404).json({ success: false, error: '评测记录不存在' });
    let detail: any = null;
    try {
      detail = JSON.parse(rec.reportJson);
    } catch {}
    res.json({ success: true, run: summarizeSystemRun(rec), detail });
  });

  router.post('/eval-suite/run', async (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    if (evalSuiteRunning) {
      return res.status(409).json({ success: false, error: '评测正在运行中，请等本轮跑完。' });
    }
    evalSuiteRunning = true;
    const runStartedAt = new Date().toISOString();
    try {
      const systemVersion = req.body?.systemVersion ? String(req.body.systemVersion).slice(0, 64) : '';
      const chatFn = buildLoopbackChatFn();
      // 预检：管线本身不通时直接报错，不跑 42 题记一轮垃圾分（2026-11-28 全零事故修复）
      const probe = await chatFn({
        prompt: '你好',
        sessionId: `eval_probe_${Date.now().toString(36)}`,
        profileKey: 'eval-probe',
      });
      if (probe.error || !probe.text.trim()) {
        return res.status(502).json({
          success: false,
          error: `评测管线预检失败，本轮未开始：${probe.error || '模型无回复'}。请稍后再点跑评测，或先检查免费模型额度。`,
        });
      }
      const result: EvalSuiteResult = await runEvalSuite(chatFn, {
        systemVersion,
        delayMs: 1500,
      });
      const record = oneAiDb.recordSystemEvaluation(result);
      // 错误率过半说明管线中途塌了：只留记录供排查，不回写质量分、不沉淀，避免污染端点评分
      const errorCases = result.results.filter((r) => r.status === 'error').length;
      const errorRate = result.runCases ? errorCases / result.runCases : 1;
      const pipelineCollapsed = errorRate > 0.5;
      // 里程碑⑤ 质量分回写：系统总分混入本轮实际用过的端点 quality_score（模型级回写路径不变）
      const qualityUpdated = pipelineCollapsed
        ? 0
        : oneAiDb.writebackSystemEvalQuality(runStartedAt, result.overallScore);
      // 里程碑⑤ 知识沉淀：评测满分题入选（开关关时 distillFromEvalResult 直接返回 0）
      const distilled = pipelineCollapsed ? 0 : distillFromEvalResult(result);
      // 跑后核对账本：本轮窗口内付费调用必须为 0
      const paidCalls = oneAiDb
        .listRecentLedger(300)
        .filter((e) => e.createdAt >= runStartedAt && e.estimatedCostUsd > 0).length;
      oneAiDb.recordAdminAudit(admin.id, 'run_eval_suite', record.id, {
        overallScore: result.overallScore,
        passedCases: result.passedCases,
        runCases: result.runCases,
        paidCalls,
        qualityUpdated,
        distilled,
        errorRate,
        pipelineCollapsed,
      });
      res.json({
        success: true,
        run: summarizeSystemRun(record),
        paidCalls,
        qualityUpdated,
        distilled,
        errorRate,
        pipelineCollapsed,
        results: result.results,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || '评测运行失败' });
    } finally {
      evalSuiteRunning = false;
    }
  });

  // ---- 里程碑⑤ 知识沉淀条目（Boss 可查可删，带来源与分数；开关关时仍可管理已有条目） ----
  router.get('/knowledge-entries', (req, res) => {
    const statusRaw = String(req.query.status || 'active');
    const status = statusRaw === 'retired' || statusRaw === 'all' ? statusRaw : 'active';
    const query = typeof req.query.q === 'string' ? req.query.q.slice(0, 120) : undefined;
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 100));
    const entries = oneAiDb.listKnowledgeEntries({ status: status as any, query, limit });
    res.json({
      success: true,
      teacherDistillEnabled: isTeacherDistillEnabled(),
      entries,
      total: entries.length,
    });
  });

  router.delete('/knowledge-entries/:id', (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const existing = oneAiDb.getKnowledgeEntry(req.params.id);
    if (!existing) return res.status(404).json({ success: false, error: '知识条目不存在' });
    const deleted = oneAiDb.deleteKnowledgeEntry(req.params.id);
    oneAiDb.recordAdminAudit(admin.id, 'delete_knowledge_entry', req.params.id, {
      topic: existing.topic,
      source: existing.source,
      score: existing.score,
    });
    res.json({ success: deleted, deletedId: req.params.id });
  });

  router.post('/knowledge-entries/:id/retire', (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const existing = oneAiDb.getKnowledgeEntry(req.params.id);
    if (!existing) return res.status(404).json({ success: false, error: '知识条目不存在' });
    const retired = oneAiDb.retireKnowledgeEntry(req.params.id);
    oneAiDb.recordAdminAudit(admin.id, 'retire_knowledge_entry', req.params.id, {
      topic: existing.topic,
      source: existing.source,
      score: existing.score,
    });
    res.json({ success: retired, entry: oneAiDb.getKnowledgeEntry(req.params.id) });
  });

  // ---- 语义记忆（第二阶段）用户画像（Boss 可查可删可重蒸馏；开关关时仍可管理已有画像） ----
  router.get('/user-profiles', (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId.trim().slice(0, 96) : '';
    if (userId) {
      const profile = aiMemoryStore.getUserProfile(userId);
      return res.json({ success: true, semanticMemoryEnabled: isSemanticMemoryEnabled(), profile });
    }
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 100));
    const profiles = aiMemoryStore.listUserProfiles(limit);
    res.json({ success: true, semanticMemoryEnabled: isSemanticMemoryEnabled(), profiles, total: profiles.length });
  });

  router.post('/user-profiles/:userId/rebuild', (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const profile = aiMemoryStore.distillUserProfile(req.params.userId);
    oneAiDb.recordAdminAudit(admin.id, 'rebuild_user_profile', req.params.userId, {
      built: Boolean(profile),
      sourceMemoryCount: profile?.sourceMemoryCount || 0,
    });
    res.json({ success: true, profile });
  });

  router.delete('/user-profiles/:userId', (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const deleted = aiMemoryStore.deleteUserProfile(req.params.userId);
    oneAiDb.recordAdminAudit(admin.id, 'delete_user_profile', req.params.userId, { deleted });
    res.json({ success: deleted, deletedUserId: req.params.userId });
  });

  // ---- 人格状态机（第二阶段）伙伴情绪状态（Boss 可查可重置；开关关时仍可管理已有状态） ----
  router.get('/persona-states', (req, res) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId.trim().slice(0, 96) : '';
    const personaId = typeof req.query.personaId === 'string' ? req.query.personaId.trim().slice(0, 32) : '';
    const store = getPersonaStateStore();
    if (userId && personaId) {
      const state = store.getState(userId, personaId);
      return res.json({ success: true, personaStateEnabled: isPersonaStateEnabled(), state });
    }
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 100));
    const states = store.listStates(limit, userId || undefined);
    res.json({ success: true, personaStateEnabled: isPersonaStateEnabled(), states, total: states.length });
  });

  router.post('/persona-states/:userId/:personaId/reset', (req, res) => {
    const admin: User = (req as any).__oneAiAdmin;
    const reset = getPersonaStateStore().resetState(req.params.userId, req.params.personaId);
    oneAiDb.recordAdminAudit(admin.id, 'reset_persona_state', `${req.params.userId}/${req.params.personaId}`, { reset });
    res.json({ success: reset, resetUserId: req.params.userId, resetPersonaId: req.params.personaId });
  });

  router.use('/self-dev', createSelfDevRouter());

  return router;
}
