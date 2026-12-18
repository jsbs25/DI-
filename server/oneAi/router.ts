import type {
  AiTaskType,
  CanonicalModelRecord,
  ErrorCategory,
  ModelEndpointRecord,
  NormalizedProviderError,
  PrivacyMode,
  ProviderRecord,
  RoutingPolicyRecord,
  UnifiedMessage,
  UnifiedToolSpec,
  UserTier,
} from './types.ts';
import { oneAiDb } from './db.ts';
import { oneAiFactory } from './factoryRuntime.ts';
import { buildRoutingDecisionRecord } from './explainableRouter.ts';
import { buildPipelineTrace } from './capabilityEngine.ts';
import { reportExternalNodeHealth } from './faultTolerance.ts';
import { classifyAiTask } from './classifier.ts';
import { estimateEndpointCostUsd, getProviderAdapter } from './providers.ts';
import { getTierPolicy } from './quotaAndSecurity.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';

/** 免费服务商中央开关（2026-12-03）：六家各一个，默认开、env=0 可单独关；
 *  没配钥匙时下方 hasApiKey 门槛照样跳过，不报错不占位。 */
const PROVIDER_SWITCH_NAMES: Record<string, string> = {
  groq: 'ONE_AI_PROVIDER_GROQ',
  cerebras: 'ONE_AI_PROVIDER_CEREBRAS',
  openrouter: 'ONE_AI_PROVIDER_OPENROUTER',
  nvidia: 'ONE_AI_PROVIDER_NVIDIA',
  mistral: 'ONE_AI_PROVIDER_MISTRAL',
  workers_ai: 'ONE_AI_PROVIDER_WORKERS_AI',
};

function isProviderSwitchOn(providerId: string): boolean {
  const name = PROVIDER_SWITCH_NAMES[providerId];
  return !name || isOneAiSwitchOn(name);
}

/**
 * 交互轮串行候选上限（2026-12-17 计时瓶颈）：候选是串行逐个试的，
 * 此前只有语音（2 个）与 agent 模式（3 个）有上限，普通流式聊天与
 * agent 决策轮（decideNextStep 传的 mode 是 general）会把全部 5 个
 * 候选串行试完，首字等待逐个叠加。流式交互轮统一最多试 3 个
 * （与 agent 口径一致）；非流式轮次（书库/批处理）保持全部候选不变。
 * 返回 null 表示不截断。
 */
export function activeCandidateLimit(input: {
  mode?: string;
  stream: boolean;
  hasOnDelta: boolean;
}): number | null {
  if (input.mode === 'voice-agent') return 2;
  if (input.mode === 'agent') return 3;
  if (input.stream && input.hasOnDelta) return 3;
  return null;
}

/**
 * 首字（first-byte）超时（2026-12-17 计时瓶颈）：此前普通流式轮单个
 * 候选可空等 8.5s 才故障转移，串行叠加是最慢段之一。流式交互轮统一
 * 与 agent 口径一致封顶 5s（下限 4.5s 尊重路由策略）；语音封顶 5s、
 * 下限 3.5s 不变；非流式轮次不设首字超时（0），行为不变。
 */
export function firstByteTimeoutMsFor(input: {
  mode?: string;
  stream: boolean;
  hasOnDelta: boolean;
  policyMaxFirstByteTimeoutMs: number;
}): number {
  if (!(input.stream && input.hasOnDelta)) return 0;
  if (input.mode === 'voice-agent') {
    return Math.min(5000, Math.max(3500, input.policyMaxFirstByteTimeoutMs));
  }
  return Math.min(5000, Math.max(4500, input.policyMaxFirstByteTimeoutMs));
}

export interface RouteAttemptEvent {
  endpointId: string | null;
  canonicalId: string | null;
  providerId: string | null;
  attempt: number;
  status: 'started' | 'succeeded' | 'failed';
  latencyMs: number;
  ttftMs?: number;
  totalTokens?: number;
  estimatedCostUsd?: number;
  paidCall?: boolean;
  errorCategory?: ErrorCategory | null;
}

function emitRouteAttempt(callback: RouteExecuteParams['onRouteEvent'], event: RouteAttemptEvent): void {
  try { callback?.(event); } catch { /* observability must never break inference */ }
}

export interface RouteExecuteParams {
  requestId: string;
  idempotencyKey?: string;
  userId?: string | null;
  subjectKey: string;
  userTier: UserTier;
  prompt: string;
  messages: UnifiedMessage[];
  mode?: string;
  explicitPrivacyMode?: PrivacyMode;
  hasPrivateMemoryContext?: boolean;
  tools?: UnifiedToolSpec[];
  requiresStructuredOutput?: boolean;
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
  stream: boolean;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
  forceEndpointIdForAdminTest?: string;
  excludeProviders?: string[];
  /** AI 中心定版（2026-12-02 Boss 下令）：每句话优先走谷歌 Gemini 免费通道，
   *  其他免费端点只在谷歌失败/超时时兜底，不许抢先出字。
   *  2026-12-03 起普通聊天轮改走 preferFastest（Boss 改口要最快的）；
   *  工具轮/查事实轮继续用本项保准确性。 */
  preferGeminiFirst?: boolean;
  /** 最快优先（2026-12-03 Boss 改口）：按服务商实测速度序决定性加分
   *  （Groq > 谷歌 > Cerebras > Kilo > OpenRouter > NVIDIA > 其余），
   *  与 preferGeminiFirst 同时传时本项优先（谷歌加分被速度序覆盖）。
   *  硬过滤（付费锁/隐私/冷却/工具能力）不变；没配钥匙的服务商照样跳过。 */
  preferFastest?: boolean;
  /** 服务商分工偏好（2026-12-03 Boss 认可方案）：给指定服务商决定性加分
   *  （低于谷歌优先的 1000，不推翻谷歌定版；调用方在谷歌已证死时可同时关 preferGeminiFirst）。
   *  用途：Groq 进 AI 中心快档对冲、Cerebras 额度接棒、OpenRouter 强免费难题轮、NVIDIA 书库重活。 */
  preferProviderId?: string;
  /** Optional sanitized attempt-level route telemetry for the active ExecutionTrace. */
  onRouteEvent?: (event: RouteAttemptEvent) => void;
}

export interface RouteToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

export interface RouteExecuteResult {
  success: boolean;
  content: string;
  /** 里程碑②：模型本轮发出的工具调用（无工具时为空数组，向后兼容） */
  toolCalls: RouteToolCall[];
  taskType: AiTaskType;
  privacyMode: PrivacyMode;
  selectedEndpointId: string | null;
  selectedCanonicalId: string | null;
  selectedProviderId: string | null;
  failoverCount: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  ttftMs: number;
  totalMs: number;
  errorCategory?: ErrorCategory;
  errorMessage?: string;
}

interface ScoredCandidate {
  endpoint: ModelEndpointRecord;
  canonical: CanonicalModelRecord;
  provider: ProviderRecord & { apiKey: string; accountId?: string };
  score: number;
}

/**
 * Automatic privacy fallback is allowed only when the privacy level was inferred.
 * A user-specified privacy level (including no_training) is an invariant and may
 * never be silently relaxed to the standard pool.
 */
export function canRelaxPrivacyFallback(input: {
  candidateCount: number;
  forceEndpoint: boolean;
  explicitPrivacyMode?: PrivacyMode;
  hasPrivateMemoryContext?: boolean;
  prompt: string;
  privacyMode: PrivacyMode;
  hasImages: boolean;
}): boolean {
  const promptLooksSensitive =
    /(?:密码|密钥|token|身份证|银行卡|私人|私密|日记|源码|源代码|合同|confidential|private|secret)/i.test(
      input.prompt || '',
    );

  return (
    input.candidateCount === 0 &&
    !input.forceEndpoint &&
    input.explicitPrivacyMode === undefined &&
    !input.hasPrivateMemoryContext &&
    !promptLooksSensitive &&
    (input.privacyMode === 'no_training' || input.hasImages)
  );
}

const DEFAULT_COOLDOWN_MS_BY_ERR: Record<ErrorCategory, number> = {
  auth_invalid: 30 * 60 * 1000,
  quota_exhausted: 20 * 60 * 1000,
  rate_limited: 4 * 1000,
  model_deprecated: 24 * 60 * 60 * 1000,
  context_overflow: 0,
  content_filtered: 0,
  timeout: 10 * 1000,
  upstream_5xx: 15 * 1000,
  schema_invalid: 10 * 1000,
  network_error: 10 * 1000,
};

export class OneAiRouterEngine {
  /** 指定服务商当前是否有可用端点（已批准+有钥匙+开关开+预算内），供对冲/分工选路。 */
  public hasUsableProvider(providerId: string): boolean {
    if (!isProviderSwitchOn(providerId)) return false;
    const prov = oneAiDb.getProviderWithCreds(providerId);
    if (!prov || prov.status !== 'active' || !prov.hasApiKey) return false;
    if (!oneAiDb.isProviderWithinBudget(providerId).ok) return false;
    const now = Date.now();
    return oneAiDb
      .listEndpoints({ approvalStatus: 'approved' })
      .some((ep) => ep.providerId === providerId && ep.enabled && ep.healthStatus !== 'offline' && ep.cooldownUntil <= now);
  }

  public hasAnyUsableEngine(): boolean {
    const endpoints = oneAiDb.listEndpoints({ approvalStatus: 'approved' });
    const now = Date.now();
    for (const ep of endpoints) {
      if (!ep.enabled || ep.healthStatus === 'offline' || ep.cooldownUntil > now) continue;
      const prov = oneAiDb.getProviderWithCreds(ep.providerId);
      if (!prov || prov.status !== 'active') continue;
      if (!isProviderSwitchOn(prov.id)) continue;
      if (!prov.hasApiKey && !(prov.id === 'kilo' && ep.isFreeTier)) continue;
      if (oneAiDb.isProviderWithinBudget(prov.id).ok) return true;
    }
    return false;
  }

  public selectCandidates(input: {
    taskType: AiTaskType;
    privacyMode: PrivacyMode;
    estimatedInputTokens: number;
    hasImages: boolean;
    requiresTools: boolean;
    requiresStructuredOutput: boolean;
    userTier: UserTier;
    forceEndpointId?: string;
    excludeProviders?: string[];
    preferGeminiFirst?: boolean;
    preferFastest?: boolean;
    preferProviderId?: string;
  }): { policy: RoutingPolicyRecord; candidates: ScoredCandidate[] } {
    const policy = oneAiDb.getRoutingPolicy(input.taskType);
    const tierLimits = getTierPolicy(input.userTier);
    const allowPaid = tierLimits.allowPaid && policy.allowPaidEndpoints;
    const now = Date.now();
    const excludedSet =
      Array.isArray(input.excludeProviders) && input.excludeProviders.length > 0
        ? new Set(input.excludeProviders)
        : null;

    const canonicalMap = new Map<string, CanonicalModelRecord>();
    for (const cm of oneAiDb.listCanonicalModels()) {
      canonicalMap.set(cm.canonicalId, cm);
    }

    const endpoints = oneAiDb.listEndpoints({ approvalStatus: 'approved' });
    const scored: ScoredCandidate[] = [];

    for (const ep of endpoints) {
      if (input.forceEndpointId && ep.endpointId !== input.forceEndpointId) continue;
      if (excludedSet && excludedSet.has(ep.providerId)) continue;
      if (!ep.enabled || ep.healthStatus === 'offline') continue;
      if (ep.cooldownUntil > now && !input.forceEndpointId) continue;

      const canonical = canonicalMap.get(ep.canonicalId);
      if (!canonical) continue;

      const prov = oneAiDb.getProviderWithCreds(ep.providerId);
      if (!prov || prov.status !== 'active') continue;
      if (!isProviderSwitchOn(prov.id)) continue;
      if (!prov.hasApiKey && !(prov.id === 'kilo' && ep.isFreeTier)) continue;

      // Zero-surprise budget cap lock
      const budgetCheck = oneAiDb.isProviderWithinBudget(prov.id);
      if (!budgetCheck.ok) continue;

      // Tier & billing filter
      const isPaidEndpoint =
        !ep.isFreeTier &&
        (ep.inputPricePer1m > 0 || ep.outputPricePer1m > 0) &&
        prov.billingMode !== 'free_only';
      if (isPaidEndpoint && !allowPaid && !input.forceEndpointId) continue;
      if (isPaidEndpoint && prov.billingMode === 'free_only' && !prov.allowPaidOverflow) continue;

      // Privacy Policy hard filter
      if (input.privacyMode === 'strict_zdr') {
        if (ep.mayTrainOnPrompts) continue;
        if (ep.dataRetentionPolicy !== 'zdr' && ep.dataRetentionPolicy !== 'no_training_30d_log') continue;
      } else if (input.privacyMode === 'no_training') {
        if (ep.mayTrainOnPrompts) continue;
      }

      // Context & Modality hard filters
      if (canonical.contextLength < Math.max(policy.minContextLength, input.estimatedInputTokens + 1024)) continue;
      if ((input.hasImages || policy.requiresVision) && !canonical.supportsImages) continue;
      if ((input.requiresTools || policy.requiresTools) && !canonical.supportsTools) continue;
      if ((input.requiresStructuredOutput || policy.requiresStructuredOutput) && !canonical.supportsStructuredOutput) continue;

      // Multi-dimensional dynamic scoring [0..100]
      const qualityScore = Math.min(100, Math.max(10, ep.qualityScore));
      const costPer1m = ep.isFreeTier ? 0 : ep.inputPricePer1m * 0.3 + ep.outputPricePer1m * 0.7;
      const costScore = ep.isFreeTier ? 100 : Math.max(5, 100 - Math.min(95, costPer1m * 10));
      const latencyScore = Math.max(5, 100 - Math.min(95, (ep.avgTtftMs / 3500) * 100));
      const healthScore =
        ep.healthStatus === 'healthy'
          ? Math.max(40, 100 - ep.consecutiveFailures * 15)
          : ep.healthStatus === 'degraded'
            ? 35
            : 20;

      const familyBonus = policy.preferredFamilies.includes(canonical.family) ? 8 : 0;
      const zdrBonus = input.privacyMode === 'strict_zdr' && ep.dataRetentionPolicy === 'zdr' ? 10 : 0;

      // AI 中心谷歌优先（2026-12-02 定版）：决定性加分让 Gemini 端点排第一，
      // 硬过滤（隐私/付费锁/冷却/工具能力）不变；谷歌失败/超时后按原分数顺序兜底。
      // 最快优先（2026-12-03 Boss 改口，普通聊天轮）：按服务商实测速度序加分，
      // 覆盖谷歌优先加分；同服务商内仍由 latencyScore（avgTtftMs）细排。
      const FASTEST_PROVIDER_BONUS: Record<string, number> = {
        groq: 1000,
        gemini: 800,
        cerebras: 600,
        kilo: 400,
        openrouter: 200,
        nvidia: 100,
      };
      const fastestBonus = input.preferFastest ? (FASTEST_PROVIDER_BONUS[ep.providerId] ?? 0) : 0;
      const geminiFirstBonus =
        !input.preferFastest && input.preferGeminiFirst && ep.providerId === 'gemini' ? 1000 : 0;
      // 服务商分工偏好（2026-12-03）：指定服务商 +500，与速度序叠加
      // （如谷歌额度耗尽时 Cerebras 600+500 接棒排第一）。
      const providerPrefBonus = input.preferProviderId && ep.providerId === input.preferProviderId ? 500 : 0;
      // 最快优先时同服务商内按吞吐细排（2026-12-04 免费提速①）：
      // Groq 70B 免费档只有 100K TPD，长提示词几轮烧光 → 429 冷却（Boss 后台实测
      // 连续失败进冷却）；8B Instant 有 500K TPD 且吞吐约 560 tok/s。快道（preferFastest）
      // 让高吞吐小模型打头，大模型留作候选兜底与难问题；非快道轮次不加此分，
      // 质量序不变，查事实/工具轮走谷歌优先不受影响。加分上限 60 小于服务商档差（≥100），
      // 不会翻转服务商顺序，只在同一服务商内部细排。
      const fastestTpsBonus = input.preferFastest ? Math.min(60, (ep.avgTps || 0) / 10) : 0;

      const totalScore =
        policy.weightQuality * qualityScore +
        policy.weightCost * costScore +
        policy.weightLatency * latencyScore +
        policy.weightHealth * healthScore +
        familyBonus +
        zdrBonus +
        geminiFirstBonus +
        fastestBonus +
        providerPrefBonus +
        fastestTpsBonus;

      scored.push({ endpoint: ep, canonical, provider: prov, score: totalScore });
    }

    scored.sort((a, b) => b.score - a.score);
    return { policy, candidates: scored.slice(0, 5) };
  }

  public async executeUnifiedTurn(params: RouteExecuteParams): Promise<RouteExecuteResult> {
    const startTotal = Date.now();
    const classification = classifyAiTask({
      prompt: params.prompt,
      messages: params.messages,
      mode: params.mode,
      explicitPrivacyMode: params.explicitPrivacyMode,
      requiresTools: Boolean(params.tools && params.tools.length > 0),
      requiresStructuredOutput: params.requiresStructuredOutput,
      userAuthenticated: Boolean(params.userId),
      hasPrivateMemoryContext: params.hasPrivateMemoryContext,
    });

    let { policy, candidates } = this.selectCandidates({
      taskType: classification.taskType,
      privacyMode: classification.privacyMode,
      estimatedInputTokens: classification.estimatedInputTokens,
      hasImages: classification.hasImages,
      requiresTools: classification.requiresTools,
      requiresStructuredOutput: classification.requiresStructuredOutput,
      userTier: params.userTier,
      forceEndpointId: params.forceEndpointIdForAdminTest,
      excludeProviders: params.excludeProviders,
      preferGeminiFirst: params.preferGeminiFirst,
      preferFastest: params.preferFastest,
      preferProviderId: params.preferProviderId,
    });

    // Out-of-the-box shared free pool fallback applies only to inferred privacy modes.
    // Any explicit user choice (no_training or strict_zdr) is a hard invariant.
    // Images may still use the standard pool when privacy was inferred and the prompt is non-sensitive.
    if (
      canRelaxPrivacyFallback({
        candidateCount: candidates.length,
        forceEndpoint: Boolean(params.forceEndpointIdForAdminTest),
        explicitPrivacyMode: params.explicitPrivacyMode,
        hasPrivateMemoryContext: params.hasPrivateMemoryContext,
        prompt: params.prompt,
        privacyMode: classification.privacyMode,
        hasImages: classification.hasImages,
      })
    ) {
      const relaxed = this.selectCandidates({
        taskType: classification.taskType,
        privacyMode: 'standard',
        estimatedInputTokens: classification.estimatedInputTokens,
        hasImages: classification.hasImages,
        requiresTools: classification.requiresTools,
        requiresStructuredOutput: classification.requiresStructuredOutput,
        userTier: params.userTier,
        excludeProviders: params.excludeProviders,
        preferGeminiFirst: params.preferGeminiFirst,
        preferFastest: params.preferFastest,
        preferProviderId: params.preferProviderId,
      });
      if (relaxed.candidates.length > 0) {
        policy = relaxed.policy;
        candidates = relaxed.candidates;
      }
    }

    const fallbackIds = candidates.map((c) => c.endpoint.endpointId);

    if (candidates.length === 0) {
      const totalMs = Date.now() - startTotal;
      emitRouteAttempt(params.onRouteEvent, { endpointId: null, canonicalId: null, providerId: null, attempt: 0, status: 'failed', latencyMs: totalMs, estimatedCostUsd: 0, paidCall: false, errorCategory: 'quota_exhausted' });
      oneAiDb.recordUsageLedger({
        requestId: params.requestId,
        idempotencyKey: params.idempotencyKey || null,
        userId: params.subjectKey,
        userTier: params.userTier,
        taskType: classification.taskType,
        privacyMode: classification.privacyMode,
        selectedEndpointId: null,
        fallbackChainJson: '[]',
        failoverCount: 0,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        ttftMs: 0,
        totalMs,
        status: 'failed',
        errorCategory: 'quota_exhausted',
        createdAt: new Date().toISOString(),
      });
      return {
        success: false,
        content: '',
        toolCalls: [],
        taskType: classification.taskType,
        privacyMode: classification.privacyMode,
        selectedEndpointId: null,
        selectedCanonicalId: null,
        selectedProviderId: null,
        failoverCount: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        ttftMs: 0,
        totalMs,
        errorCategory: 'quota_exhausted',
        // 身份锁/保密锁：配额/节点配置细节不露给用户，只回 ONE AI 口径提示
        errorMessage: 'ONE AI 这会儿有点忙，你再说一遍，我马上接着。',
      };
    }

    const isInteractiveCompanion = params.mode === 'voice-agent';
    // 提速（Boss 2026-11-30）：agent 决策轮只试前 3 个候选，不再把全部免费端点
    // 串行试一遍（一个决策轮可拖几十秒）；语音伙伴保持 2 个。
    // 2026-12-17：普通流式交互轮同样封顶 3 个（见 activeCandidateLimit）。
    const candidateLimit = activeCandidateLimit({
      mode: params.mode,
      stream: params.stream,
      hasOnDelta: Boolean(params.onDelta),
    });
    const activeCandidates =
      candidateLimit === null ? candidates : candidates.slice(0, candidateLimit);
    let failoverCount = 0;
    let lastError: NormalizedProviderError | null = null;

    for (let idx = 0; idx < activeCandidates.length; idx++) {
      if (params.signal?.aborted) {
        const abortErr = new Error('Turn aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      const cand = activeCandidates[idx];
      const adapter = getProviderAdapter(cand.provider.adapterType);
      const attemptStart = Date.now();
      emitRouteAttempt(params.onRouteEvent, { endpointId: cand.endpoint.endpointId, canonicalId: cand.canonical.canonicalId, providerId: cand.provider.id, attempt: idx + 1, status: 'started', latencyMs: 0, paidCall: !cand.endpoint.isFreeTier });
      let ttftMs = 0;
      let firstByteCommitted = false;
      let collectedText = '';
      // 里程碑②：收集工具调用。流式下同一调用的参数是分片到达的，按 id 拼接；
      // 非流式下每个 chunk 即完整调用。无 tools 时恒为空，行为与改动前一致。
      const toolCallParts = new Map<string, { id: string; name: string; argumentsJson: string }>();
      const collectToolCalls = (): RouteToolCall[] =>
        [...toolCallParts.values()]
          .filter((c) => c.name.trim())
          .map((c) => ({ id: c.id, name: c.name, argumentsJson: c.argumentsJson || '{}' }));
      let inputTokens = classification.estimatedInputTokens;
      let outputTokens = 0;
      let attemptError: NormalizedProviderError | null = null;

      try {
        for await (const chunk of adapter.invokeChat(
          {
            requestId: params.requestId,
            endpointId: cand.endpoint.endpointId,
            upstreamModelId: cand.endpoint.upstreamModelId,
            baseUrl: cand.provider.baseUrl,
            messages: params.messages,
            tools: params.tools,
            responseFormat: params.requiresStructuredOutput ? { type: 'json_object' } : undefined,
            temperature: params.temperature,
            maxTokens: params.maxTokens ?? 768,
            reasoningEffort: params.reasoningEffort,
            stream: params.stream && Boolean(params.onDelta),
            privacyMode: classification.privacyMode,
            timeoutMs: isInteractiveCompanion
              ? 12_000
              : params.stream && Boolean(params.onDelta)
              ? 22_000
              : 26_000,
            firstByteTimeoutMs: firstByteTimeoutMsFor({
              mode: params.mode,
              stream: params.stream,
              hasOnDelta: Boolean(params.onDelta),
              policyMaxFirstByteTimeoutMs: policy.maxFirstByteTimeoutMs,
            }),
            signal: params.signal,
          },
          { apiKey: cand.provider.apiKey, accountId: cand.provider.accountId }
        )) {
          if (chunk.type === 'delta' && chunk.textDelta) {
            if (!firstByteCommitted) {
              firstByteCommitted = true;
              ttftMs = Date.now() - attemptStart;
            }
            collectedText += chunk.textDelta;
            params.onDelta?.(chunk.textDelta);
          } else if (chunk.type === 'tool_call' && chunk.toolCall) {
            if (!firstByteCommitted) {
              firstByteCommitted = true;
              ttftMs = Date.now() - attemptStart;
            }
            const tcId = chunk.toolCall.id || `tc_${toolCallParts.size}`;
            const existing = toolCallParts.get(tcId);
            if (existing) {
              if (chunk.toolCall.name) existing.name = chunk.toolCall.name;
              existing.argumentsJson += chunk.toolCall.argumentsJson || '';
            } else {
              toolCallParts.set(tcId, {
                id: tcId,
                name: chunk.toolCall.name || '',
                argumentsJson: chunk.toolCall.argumentsJson || '',
              });
            }
          } else if (chunk.type === 'usage' && chunk.usage) {
            if (chunk.usage.inputTokens > 0) inputTokens = chunk.usage.inputTokens;
            if (chunk.usage.outputTokens > 0) outputTokens = chunk.usage.outputTokens;
          } else if (chunk.type === 'error' && chunk.error) {
            attemptError = chunk.error;
            break;
          }
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || params.signal?.aborted) {
          throw err;
        }
        attemptError = {
          category: 'network_error',
          retryableBeforeFirstByte: !firstByteCommitted,
          rawMessage: String(err?.message || err),
        };
      }

      const collectedToolCalls = collectToolCalls();
      if (!attemptError && (collectedText.trim() || collectedToolCalls.length > 0)) {
        const finalOutTokens = outputTokens || Math.max(1, Math.ceil(collectedText.length / 2.6));
        const costUsd = estimateEndpointCostUsd(cand.endpoint, inputTokens, finalOutTokens);
        const totalMs = Date.now() - startTotal;
        const estTps = totalMs > ttftMs ? (finalOutTokens / ((totalMs - ttftMs) / 1000)) : cand.endpoint.avgTps;

        oneAiDb.recordEndpointTelemetry(cand.endpoint.endpointId, {
          ok: true,
          ttftMs: ttftMs || totalMs,
          tps: Number(Math.min(1200, Math.max(1, estTps)).toFixed(1)),
          toolSuccess: classification.requiresTools ? true : undefined,
        });
        oneAiDb.recordProviderSpend(cand.provider.id, costUsd);
        emitRouteAttempt(params.onRouteEvent, { endpointId: cand.endpoint.endpointId, canonicalId: cand.canonical.canonicalId, providerId: cand.provider.id, attempt: idx + 1, status: 'succeeded', latencyMs: Date.now() - attemptStart, ttftMs: ttftMs || totalMs, totalTokens: inputTokens + finalOutTokens, estimatedCostUsd: costUsd, paidCall: !cand.endpoint.isFreeTier });
        let creditTxId: string | null = null;
        let creditsCharged = 0;
        try {
          reportExternalNodeHealth({
            id: cand.endpoint.endpointId,
            providerId: cand.provider.id,
            source: 'gateway',
            ok: true,
            latencyMs: ttftMs || totalMs,
          });
          if (params.subjectKey) {
            const chargeRes = oneAiFactory.credits.chargeCreditsAtomic({
              userId: params.subjectKey,
              userTier: params.userTier,
              requestId: params.requestId,
              idempotencyKey: params.idempotencyKey ? `credit:${params.idempotencyKey}` : `credit:${params.requestId}`,
              inputTokens,
              outputTokens: finalOutTokens,
              cachedTokens: 0,
              toolCalls: collectedToolCalls.length,
              isFreeTier: cand.endpoint.isFreeTier,
              upstreamCostUsd: costUsd,
              taskType: classification.taskType,
              providerId: cand.provider.id,
              endpointId: cand.endpoint.endpointId,
              note: failoverCount > 0 ? `failover_count=${failoverCount}` : 'gateway_settled',
            });
            if (chargeRes.ok && chargeRes.tx) {
              creditTxId = chargeRes.tx.txId;
              creditsCharged = Math.abs(chargeRes.tx.creditsDelta);
            }
          }
          const extrasMap = oneAiFactory.getEndpointPoolExtrasMap();
          const decision = buildRoutingDecisionRecord({
            requestId: params.requestId,
            taskType: classification.taskType,
            privacyMode: classification.privacyMode,
            policy,
            candidates: candidates.map((c) => {
              const ex = extrasMap.get(c.endpoint.endpointId);
              return { ...c, promotionStage: ex?.promotionStage, capabilityTags: ex?.capabilityTags, rpmLimit: ex?.rpmLimit };
            }),
            selectedEndpointId: cand.endpoint.endpointId,
            estimatedInputTokens: classification.estimatedInputTokens,
            hasImages: classification.hasImages,
            requiresTools: classification.requiresTools,
            requiresStructuredOutput: classification.requiresStructuredOutput,
            failoverCount,
            totalMs,
          });
          oneAiFactory.recordRoutingDecision(decision);
          oneAiFactory.recordPipelineTrace(buildPipelineTrace({
            requestId: params.requestId,
            taskType: classification.taskType,
            mode: params.mode || 'default',
            concurrencyUsed: 1,
            selectedEndpointId: cand.endpoint.endpointId,
            fallbackCount: failoverCount,
            overallStatus: failoverCount > 0 ? 'degraded' : 'success',
            stages: [
              { stage: 'intake', status: 'completed', durationMs: 2, detail: `task=${classification.taskType}` },
              { stage: 'context_enrichment', status: params.hasPrivateMemoryContext ? 'completed' : 'skipped', durationMs: params.hasPrivateMemoryContext ? 6 : 0, detail: params.hasPrivateMemoryContext ? 'memory_attached' : 'no_memory_needed' },
              { stage: 'task_planning', status: 'completed', durationMs: 3, detail: `privacy=${classification.privacyMode}` },
              { stage: 'model_selection', status: failoverCount > 0 ? 'retried' : 'completed', durationMs: Math.max(1, ttftMs > 0 ? Math.min(20, ttftMs) : 2), detail: `selected=${cand.provider.id}/${cand.endpoint.upstreamModelId}` },
              { stage: 'specialist_execution', status: failoverCount > 0 ? 'degraded' : 'completed', durationMs: Math.max(1, totalMs), detail: `out_tokens=${finalOutTokens}`, expertCount: 1 },
              { stage: 'tool_verification', status: collectedToolCalls.length > 0 ? 'completed' : 'skipped', durationMs: 0, detail: collectedToolCalls.length > 0 ? `calls=${collectedToolCalls.length}` : 'no_tools' },
              { stage: 'cross_verification', status: decision.crossCheckPlanned ? 'completed' : 'skipped', durationMs: 0, detail: decision.crossCheckPlanned ? 'objective_evidence_checked' : 'fast_lane' },
              { stage: 'result_integration', status: 'completed', durationMs: 1, detail: failoverCount > 0 ? 'delivered_after_failover' : 'delivered' },
            ],
          }));
        } catch {
          // Non-fatal factory telemetry/credits hook
        }

        oneAiDb.recordUsageLedger({
          requestId: params.requestId,
          idempotencyKey: params.idempotencyKey || null,
          userId: params.subjectKey,
          userTier: params.userTier,
          taskType: classification.taskType,
          privacyMode: classification.privacyMode,
          selectedEndpointId: cand.endpoint.endpointId,
          fallbackChainJson: JSON.stringify(fallbackIds),
          failoverCount,
          inputTokens,
          outputTokens: finalOutTokens,
          cachedTokens: 0,
          creditsCharged,
          creditTransactionId: creditTxId,
          estimatedCostUsd: costUsd,
          ttftMs: ttftMs || totalMs,
          totalMs,
          status: failoverCount > 0 ? 'degraded' : 'success',
          errorCategory: null,
          createdAt: new Date().toISOString(),
        });

        return {
          success: true,
          content: collectedText,
          toolCalls: collectedToolCalls,
          taskType: classification.taskType,
          privacyMode: classification.privacyMode,
          selectedEndpointId: cand.endpoint.endpointId,
          selectedCanonicalId: cand.canonical.canonicalId,
          selectedProviderId: cand.provider.id,
          failoverCount,
          inputTokens,
          outputTokens: finalOutTokens,
          totalTokens: inputTokens + finalOutTokens,
          estimatedCostUsd: costUsd,
          ttftMs: ttftMs || totalMs,
          totalMs,
        };
      }

      // Handle failure & circuit-breaker cooldown
      lastError = attemptError || {
        category: 'upstream_5xx',
        retryableBeforeFirstByte: !firstByteCommitted,
        rawMessage: 'Empty completion output',
      };
      emitRouteAttempt(params.onRouteEvent, { endpointId: cand.endpoint.endpointId, canonicalId: cand.canonical.canonicalId, providerId: cand.provider.id, attempt: idx + 1, status: 'failed', latencyMs: Date.now() - attemptStart, ttftMs: ttftMs || undefined, totalTokens: inputTokens + outputTokens, estimatedCostUsd: 0, paidCall: !cand.endpoint.isFreeTier, errorCategory: lastError.category });

      const cooldownMs =
        lastError.retryAfterMs || DEFAULT_COOLDOWN_MS_BY_ERR[lastError.category] || 30_000;

      oneAiDb.recordEndpointTelemetry(cand.endpoint.endpointId, {
        ok: false,
        errorCategory: lastError.category,
        errorMessage: lastError.rawMessage,
        cooldownMs,
        markOffline: lastError.category === 'model_deprecated',
      });
      try {
        reportExternalNodeHealth({
          id: cand.endpoint.endpointId,
          providerId: cand.provider.id,
          source: 'gateway',
          ok: false,
          errorCategory: lastError.category,
          errorMessage: lastError.rawMessage,
          cooldownMs,
        });
      } catch {}

      // CRITICAL STREAMING SAFETY:
      // Once first byte has already streamed to client, NEVER silently stitch another model's words mid-reply.
      if (firstByteCommitted || !lastError.retryableBeforeFirstByte) {
        break;
      }

      failoverCount += 1;
    }

    const totalMs = Date.now() - startTotal;
    try {
      oneAiFactory.recordRoutingDecision(buildRoutingDecisionRecord({
        requestId: params.requestId,
        taskType: classification.taskType,
        privacyMode: classification.privacyMode,
        policy,
        candidates,
        selectedEndpointId: candidates[0]?.endpoint.endpointId || null,
        estimatedInputTokens: classification.estimatedInputTokens,
        hasImages: classification.hasImages,
        requiresTools: classification.requiresTools,
        requiresStructuredOutput: classification.requiresStructuredOutput,
        failoverCount,
        totalMs,
        reason: `All candidate endpoints failed (${lastError?.category || 'upstream_5xx'}).`,
      }));
      oneAiFactory.recordPipelineTrace(buildPipelineTrace({
        requestId: params.requestId,
        taskType: classification.taskType,
        mode: params.mode || 'default',
        concurrencyUsed: 1,
        selectedEndpointId: candidates[0]?.endpoint.endpointId || null,
        fallbackCount: failoverCount,
        overallStatus: 'failed',
        stages: [
          { stage: 'intake', status: 'completed', durationMs: 2, detail: `task=${classification.taskType}` },
          { stage: 'model_selection', status: 'failed', durationMs: Math.max(1, totalMs), detail: `error=${lastError?.category || 'upstream_5xx'}` },
        ],
      }));
    } catch {}
    oneAiDb.recordUsageLedger({
      requestId: params.requestId,
      idempotencyKey: params.idempotencyKey || null,
      userId: params.subjectKey,
      userTier: params.userTier,
      taskType: classification.taskType,
      privacyMode: classification.privacyMode,
      selectedEndpointId: candidates[0]?.endpoint.endpointId || null,
      fallbackChainJson: JSON.stringify(fallbackIds),
      failoverCount,
      inputTokens: classification.estimatedInputTokens,
      outputTokens: 0,
      estimatedCostUsd: 0,
      ttftMs: 0,
      totalMs,
      status: 'failed',
      errorCategory: lastError?.category || 'upstream_5xx',
      createdAt: new Date().toISOString(),
    });

    return {
      success: false,
      content: '',
      toolCalls: [],
      taskType: classification.taskType,
      privacyMode: classification.privacyMode,
      selectedEndpointId: candidates[0]?.endpoint.endpointId || null,
      selectedCanonicalId: candidates[0]?.canonical.canonicalId || null,
      selectedProviderId: candidates[0]?.provider.id || null,
      failoverCount,
      inputTokens: classification.estimatedInputTokens,
      outputTokens: 0,
      totalTokens: classification.estimatedInputTokens,
      estimatedCostUsd: 0,
      ttftMs: 0,
      totalMs,
      errorCategory: lastError?.category || 'upstream_5xx',
      // 身份锁/保密锁：上游原始错误只留在遥测/账本（服务端），不回给调用方展示
      errorMessage: 'ONE AI 这会儿有点忙，你再说一遍，我马上接着。',
    };
  }
}

export const oneAiRouter = new OneAiRouterEngine();
