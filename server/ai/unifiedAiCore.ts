import { ThinkingLevel } from '@google/genai';
import { getGeminiApiKey, getGeminiClient } from '../geminiClient.ts';
import { oneAiRouter } from '../oneAi/router.ts';
import { aiGateway } from '../aiGateway.ts';
import type { AIConversationMessage } from '../aiConversation.ts';
import {
  getBossAiModulesConfig,
  recordBossModuleAiEvent,
  resolveModuleFromMode,
} from '../oneAi/moduleAiConfig.ts';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';
import { getOneCoreRuntime } from '../oneCore/masterEngine.ts';

export interface UnifiedAiRequest {
  prompt: string;
  systemInstruction?: string;
  history?: AIConversationMessage[];
  imageBase64?: string;
  imageMimeType?: string;
  attachments?: Array<{ imageUrl: string; mimeType?: string }>;
  maxTokens?: number;
  temperature?: number;
  /** 'fast' optimizes for low latency; 'deep' allocates deeper reasoning; 'autonomous' uses ThinkingLevel.HIGH for code & architecture */
  speed?: 'fast' | 'deep' | 'autonomous';
  responseMimeType?: 'application/json' | 'text/plain';
  mode?: string;
  subjectKey?: string;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
}

export interface UnifiedAiResponse {
  success: boolean;
  content: string;
  tokens: number;
  modelLabel: string;
  errorMessage?: string;
}

export const UNIFIED_FAST_MODEL = 'gemini-helium';
export const UNIFIED_PRIMARY_MODEL = 'gemini-4-hydrogen';
export const UNIFIED_LITE_MODEL = 'gemini-3.5-flash-lite';
const UNIFIED_FALLBACK_MODELS = [UNIFIED_FAST_MODEL, UNIFIED_PRIMARY_MODEL, UNIFIED_LITE_MODEL] as const;

// In-memory per-model cooldowns so 429 RESOURCE_EXHAUSTED (daily or per-minute) or 404 NOT_FOUND models
// are skipped gracefully instead of spamming upstream errors on every turn.
interface GeminiCooldownEntry {
  until: number;
  reason: 'daily_quota' | 'rpm_quota' | 'not_found' | 'transient';
}
const modelCooldownUntil = new Map<string, GeminiCooldownEntry>();

export function isGeminiModelInCooldown(model: string): boolean {
  const entry = modelCooldownUntil.get(model);
  if (!entry) return false;
  if (Date.now() >= entry.until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

export function isGeminiModelDailyExhausted(model: string): boolean {
  const entry = modelCooldownUntil.get(model);
  if (!entry) return false;
  if (Date.now() >= entry.until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return entry.reason === 'daily_quota' || entry.reason === 'not_found';
}

export function recordGeminiModelFailure(
  model: string,
  err: any
): { isQuotaError: boolean; isDailyQuota: boolean; isNotFound: boolean; isTransient: boolean; cooldownSec: number } {
  const msg = String(err?.message || err || '');
  const status = Number(err?.status || err?.code || 0);
  const isQuotaError =
    status === 429 ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('"code":429') ||
    msg.toLowerCase().includes('quota exceeded');
  const isNotFound =
    status === 404 ||
    msg.includes('NOT_FOUND') ||
    msg.includes('"code":404') ||
    msg.includes('is no longer available');
  const isTransient =
    status === 503 ||
    status === 504 ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('Gemini timeout');

  const retryMatch = msg.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  const parsedSec = retryMatch ? Math.ceil(Number(retryMatch[1])) : 0;
  const isDailyQuota =
    isQuotaError &&
    (msg.includes('PerDay') ||
      msg.toLowerCase().includes('per day') ||
      msg.includes('Please retry in ') && /\d+h\d+m/i.test(msg) ||
      parsedSec > 600);

  let cooldownMs = 0;
  if (isDailyQuota) {
    // Respect daily quota exhaustion so we NEVER hammer an exhausted 20/day free-tier model every 30s
    cooldownMs = Math.min(6 * 60 * 60 * 1000, Math.max(30 * 60 * 1000, (parsedSec || 3600) * 1000));
    modelCooldownUntil.set(model, { until: Date.now() + cooldownMs, reason: 'daily_quota' });
  } else if (isQuotaError) {
    cooldownMs = Math.min(3 * 60 * 1000, Math.max(30 * 1000, (parsedSec || 45) * 1000));
    modelCooldownUntil.set(model, { until: Date.now() + cooldownMs, reason: 'rpm_quota' });
  } else if (isNotFound) {
    cooldownMs = 12 * 60 * 60 * 1000;
    modelCooldownUntil.set(model, { until: Date.now() + cooldownMs, reason: 'not_found' });
  } else if (isTransient) {
    // 超时类故障把该模型多晾一会儿（20s→90s）：首字挂死的模型 20s 后就被重试会周期性复现尖峰
    cooldownMs = 90 * 1000;
    modelCooldownUntil.set(model, { until: Date.now() + cooldownMs, reason: 'transient' });
  }

  return { isQuotaError, isDailyQuota, isNotFound, isTransient, cooldownSec: Math.round(cooldownMs / 1000) };
}

export function hasUnifiedLiveEngine(): boolean {
  return Boolean(getGeminiApiKey()) || oneAiRouter.hasAnyUsableEngine() || aiGateway.hasLiveEngine();
}

function parseDataUrl(url: string): { mimeType: string; data: string } | null {
  const m = url.match(/^data:([^;]+);base64,(.+)$/i);
  if (!m) return null;
  return { mimeType: m[1].trim() || 'image/jpeg', data: m[2].trim() };
}

function buildGeminiContents(req: UnifiedAiRequest): Array<{ role: 'user' | 'model'; parts: any[] }> {
  const contents: Array<{ role: 'user' | 'model'; parts: any[] }> = [];
  if (Array.isArray(req.history)) {
    // 上下文瘦身（2026-12-02 速度轮）：快档聊天只带最近 6 轮、单条截断 800 字，
    // 减少免费端点预填耗时（实测小回复 tokens 曾达 3940/4607）；深度/自主/OCR 保持 12 轮原样。
    const isFastTurn = req.speed === 'fast' && req.mode !== 'library-ocr';
    const historyWindow = isFastTurn ? req.history.slice(-6) : req.history.slice(-12);
    for (const h of historyWindow) {
      if (!h?.content?.trim()) continue;
      const text = h.content.trim();
      contents.push({
        role: h.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: isFastTurn && text.length > 800 ? `${text.slice(0, 800)}…` : text }],
      });
    }
  }

  const userParts: any[] = [{ text: req.prompt }];
  if (req.imageBase64) {
    const parsedImg = parseDataUrl(req.imageBase64);
    const cleanImg = (parsedImg ? parsedImg.data : req.imageBase64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '')).trim();
    if (cleanImg.length > 64) {
      userParts.push({
        inlineData: {
          mimeType: req.imageMimeType || parsedImg?.mimeType || 'image/jpeg',
          data: cleanImg,
        },
      });
    }
  }
  if (Array.isArray(req.attachments)) {
    for (const att of req.attachments.slice(0, 3)) {
      const parsed = parseDataUrl(att.imageUrl);
      if (parsed) {
        userParts.push({
          inlineData: {
            mimeType: att.mimeType || parsed.mimeType,
            data: parsed.data,
          },
        });
      }
    }
  }
  contents.push({ role: 'user', parts: userParts });
  return contents;
}

const UNIVERSAL_HUMAN_WARMTH_DIRECTIVE =
  '表达与准确度底色（必须融入每一次自然回复）：先直接给清晰结论，再按需补充关键依据或可执行步骤；语气温润真诚、像一位专业且贴心的真人顾问面对面交谈，严禁“作为AI”“当然可以，我很乐意为您服务”“综上所述”等任何机器客套话或冗余铺垫；严格忠于事实，不确定时坦诚说明，绝不编造出处、数据或结论；中文回复统一使用规范简体中文。';

function shouldApplyHumanWarmthDirective(req: UnifiedAiRequest): boolean {
  if (req.responseMimeType === 'application/json') return false;
  const m = String(req.mode || '').toLowerCase();
  if (m === 'library-ocr' || m === 'code' || m === 'crawler' || m === 'json') return false;
  if (req.speed === 'autonomous') return false;
  const sys = String(req.systemInstruction || '');
  if (/\bjson\b|ocr|strict json|仅返回严格\s*json/i.test(sys)) return false;
  return true;
}

function buildModelConfig(
  model: string,
  req: UnifiedAiRequest,
  maxOutputTokens: number,
  abortSignal?: AbortSignal
): Record<string, any> {
  const isGemini4 = model.startsWith('gemini-4-');
  const isHelium = model === 'gemini-helium';
  const config: Record<string, any> = {};
  const warmthSuffix = shouldApplyHumanWarmthDirective(req)
    ? `\n\n${UNIVERSAL_HUMAN_WARMTH_DIRECTIVE}`
    : '';
  if (req.systemInstruction || warmthSuffix) {
    config.systemInstruction = `${req.systemInstruction || ''}${warmthSuffix}`.trim();
  }
  if (abortSignal) {
    config.abortSignal = abortSignal;
  }

  if (req.responseMimeType === 'application/json') {
    config.responseMimeType = 'application/json';
  }

  if (isHelium) {
    config.thinkingConfig = {
      thinkingLevel:
        req.speed === 'autonomous'
          ? ThinkingLevel.HIGH
          : req.speed === 'deep'
            ? ThinkingLevel.MEDIUM
            : ThinkingLevel.MINIMAL,
    };
  } else if (isGemini4) {
    // Gemini 4 includes thinking tokens inside maxOutputTokens; omit maxOutputTokens & sampling params
    config.thinkingConfig = {
      thinkingLevel:
        req.speed === 'autonomous'
          ? ThinkingLevel.HIGH
          : req.speed === 'deep'
            ? ThinkingLevel.MEDIUM
            : ThinkingLevel.LOW,
    };
  } else {
    // gemini-3.1-flash-lite supports ThinkingLevel.MINIMAL for ultra-fast responses
    config.maxOutputTokens = Math.min(8192, Math.max(256, maxOutputTokens));
    config.thinkingConfig = {
      thinkingLevel:
        req.speed === 'autonomous'
          ? ThinkingLevel.MEDIUM
          : req.speed === 'deep'
            ? ThinkingLevel.LOW
            : ThinkingLevel.MINIMAL,
    };
    if (typeof req.temperature === 'number') {
      config.temperature = req.temperature;
    }
  }

  return config;
}

/**
 * EARTH ONE Unified AI Core.
 * Powers Home Spirit, World Library Reader, Search, Browser, and General Chat
 * with one consistent identity, valid Gemini 3.1/4 model configs, and quota-aware failover.
 */
export async function runUnifiedAiTurn(req: UnifiedAiRequest): Promise<UnifiedAiResponse> {
  const gemini = getGeminiClient();
  const hasVisualInput = Boolean(
    req.imageBase64 || (Array.isArray(req.attachments) && req.attachments.length > 0)
  );
  const maxOutputTokens =
    req.maxTokens ?? (req.speed === 'autonomous' ? 8192 : req.speed === 'deep' ? 6144 : 4096);
  const isFastOcr = req.mode === 'library-ocr';
  const modeLower = String(req.mode || '').toLowerCase();

  // Silent background ONE CORE routing for specialist coding / research / reasoning / translation turns
  // (non-visual, non-OCR, non-JSON) — gives users automatic ONE GATE failover + ONE COUNCIL cross-review
  // while keeping 100% fallback safety to all existing Gemini/oneAiRouter/aiGateway lanes below.
  if (
    !hasVisualInput &&
    !isFastOcr &&
    req.responseMimeType !== 'application/json' &&
    (modeLower === 'code' || modeLower === 'research' || modeLower === 'reasoning' || modeLower === 'translate')
  ) {
    try {
      const core = getOneCoreRuntime();
      if (core.pool.getTierSummary().enabledCount > 0) {
        const coreRes = await core.master.executeTask({
          callerUserId: String(req.subjectKey || 'anonymous'),
          prompt: req.prompt,
          systemInstruction: req.systemInstruction,
          history: (req.history || []).map((h) => ({
            role: h.role === 'assistant' ? 'assistant' : 'user',
            content: h.content,
          })),
          mode: modeLower,
          maxTokens: maxOutputTokens,
          stream: Boolean(req.onDelta),
          signal: req.signal,
          onDelta: req.onDelta,
        });
        if (coreRes.ok && coreRes.content.trim()) {
          return {
            success: true,
            content: coreRes.content,
            tokens: coreRes.tokensIn + coreRes.tokensOut,
            modelLabel: 'ONE AI',
          };
        }
      }
    } catch {
      // Seamless fallback to existing unifiedAiCore pipeline below
    }
  }
  const isDeepOrAuto = req.speed === 'deep' || req.speed === 'autonomous';
  // OCR timeouts (2026-11-30): dense scanned pages (e.g. Arabic fiqh at
  // ~1500 output tokens) legitimately exceed the old 10s idle / 24s hard
  // caps on free vision models, pinning retryable pages as permanent
  // failures. 15s idle still catches true hangs; 45s hard bounds one page.
  // fast 档收紧（2026-12-01 聊天无回复修复）：免费端点首字尖峰时单模型空等 15s 才切换，
  // 两模型串行最坏 30s+ 才出字，叠加代理整段缓冲后前端误判超时无限重试。
  // fast 档 8s 无字即切换、18s 硬顶，两模型最坏 ~36s 内必有结果或诚实兜底。
  // 2026-12-02 再收紧：生产实测谷歌两模型串行各等满 8s 才出字（首字 16.6s），
  // 快档空闲 8s→5s、硬顶 18s→14s——谷歌仍优先，超时更快切兜底，不再串行空等。
  const isFastLibraryText =
    !hasVisualInput && !isFastOcr && req.speed !== 'deep' && req.speed !== 'autonomous' && String(req.mode || '').startsWith('library');
  const idleTimeoutMs = isFastOcr
    ? 15_000
    : hasVisualInput
      ? 32_000
      : req.speed === 'autonomous'
        ? 70_000
        : req.speed === 'deep'
          ? 36_000
          : isFastLibraryText
            ? 3_500
            : 5_000;
  const hardTimeoutMs = isFastOcr
    ? 45_000
    : hasVisualInput
      ? 70_000
      : req.speed === 'autonomous'
        ? 135_000
        : req.speed === 'deep'
          ? 60_000
          : 14_000;
  let sawQuotaExhausted = false;

  const startedAt = Date.now();
  const bossModuleId = resolveModuleFromMode(req.mode);
  const bossCfg = getBossAiModulesConfig();
  // AI 中心定版（2026-12-02 Boss 下令「每句话都要有谷歌的」）：语音/伙伴（floating）
  // 不再允许 Boss 配置把轮次改道到路由优先，谷歌 Gemini 直连永远先行；
  // 书库/语言中心保持原 Boss 配置口径不变。
  const forceRouterFirst =
    (bossModuleId === 'library' && (bossCfg.library.provider === 'one-ai-router' || bossCfg.library.primaryModel === 'one-ai-router')) ||
    (bossModuleId === 'language' && (bossCfg.language.provider === 'one-ai-router' || bossCfg.language.primaryModel === 'one-ai-router'));

  // 最快优先（2026-12-03 Boss 改口「换成最快的」，取代普通聊天轮的谷歌优先口径）：
  // AI 中心普通聊天轮（快档、无图、非 OCR、非书库/语言模块）首选最快车道
  // （Groq 配了钥匙时打头，谷歌 flash-lite 对冲/兜底）；没配 Groq 钥匙自动
  // 谷歌打头，不报错。工具轮走 reasoningEngine（仍谷歌优先），不在此列。
  // env ONE_AI_FASTEST_FIRST_CHAT=0 回滚为谷歌优先。
  const fastestFirstTurn =
    isOneAiSwitchOn('ONE_AI_FASTEST_FIRST_CHAT') &&
    req.speed === 'fast' &&
    !hasVisualInput &&
    !isFastOcr &&
    bossModuleId !== 'library' &&
    bossModuleId !== 'language' &&
    !String(req.mode || '').startsWith('library');

  if (gemini && !forceRouterFirst) {
    const contents = buildGeminiContents(req);
    const isAutonomousTask = req.speed === 'autonomous';
    const isLiteFirstTask =
      !isAutonomousTask ||
      req.mode === 'library-ocr' ||
      req.mode === 'library-fast' ||
      req.speed === 'fast' ||
      req.speed === 'deep';

    // Upgraded flagship routing: gemini-helium (ThinkingLevel.MINIMAL on fast turns, MEDIUM/HIGH on deep)
    // leads for maximum speed + intelligence, with gemini-4-hydrogen & flash-lite as resilient failovers.
    const defaultOrder = isLiteFirstTask
      ? [UNIFIED_FAST_MODEL, UNIFIED_PRIMARY_MODEL, UNIFIED_LITE_MODEL]
      : [UNIFIED_PRIMARY_MODEL, UNIFIED_FAST_MODEL, UNIFIED_LITE_MODEL];

    const configuredPrimary = isLiteFirstTask
      ? UNIFIED_FAST_MODEL
      : bossModuleId === 'library'
        ? bossCfg.library.deepModel
        : bossModuleId === 'language'
          ? bossCfg.language.primaryModel
          : bossModuleId === 'floating'
            ? bossCfg.floating.textModel
            : undefined;
    const configuredFallback = isLiteFirstTask
      ? UNIFIED_PRIMARY_MODEL
      : bossModuleId === 'library'
        ? bossCfg.library.fallbackModel
        : bossModuleId === 'language'
          ? bossCfg.language.fallbackModel
          : bossModuleId === 'floating'
            ? bossCfg.floating.fallbackModel
            : undefined;

    const sanitizeActiveGeminiModel = (m?: string | null): string | null => {
      if (!m || m === 'one-ai-router' || m === 'gemini-3-flash-preview') return null;
      return m;
    };

    const preferredOrder = Array.from(
      new Set(
        [
          sanitizeActiveGeminiModel(configuredPrimary),
          sanitizeActiveGeminiModel(configuredFallback),
          ...defaultOrder,
        ].filter(Boolean) as string[]
      )
    );

    const preferredAvailable = preferredOrder.filter((m) => !isGeminiModelInCooldown(m));
    const fallbackAvailable = UNIFIED_FALLBACK_MODELS.filter(
      (m) => !preferredOrder.includes(m) && !isGeminiModelInCooldown(m)
    );
    const modelsToTry =
      preferredAvailable.length > 0
        ? [...preferredAvailable, ...fallbackAvailable]
        : preferredOrder.filter((m) => !isGeminiModelDailyExhausted(m));

    if (modelsToTry.length === 0) {
      sawQuotaExhausted = true;
    }

    // 单模型尝试（串行与对冲共用，2026-12-02 对冲改造抽出）：
    // emitDelta 由调用方决定是否转发给用户（对冲未裁决前不转发）；
    // onFirstDelta 在首个非空 piece 到达时回调一次（对冲裁决用）；
    // hedgeRef.intentional=true 表示被对冲裁决主动取消，不记模型失败/不进冷却。
    const attemptGeminiModel = async (
      model: string,
      emitDelta: (piece: string) => void,
      onFirstDelta?: () => void,
      hedgeRef?: { intentional: boolean; controller?: AbortController }
    ): Promise<{ fullText: string; totalTokens: number }> => {
      if (req.signal?.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const attemptController = new AbortController();
      if (hedgeRef) hedgeRef.controller = attemptController;
      const onParentAbort = () => attemptController.abort();
      if (req.signal) {
        req.signal.addEventListener('abort', onParentAbort, { once: true });
      }
      let timedOutReason = '';
      let idleHandle: ReturnType<typeof setTimeout> | null = null;
      const resetIdleTimer = () => {
        if (idleHandle) clearTimeout(idleHandle);
        idleHandle = setTimeout(() => {
          timedOutReason = `Gemini timeout (${idleTimeoutMs}ms idle)`;
          attemptController.abort();
        }, idleTimeoutMs);
      };
      resetIdleTimer();
      const hardHandle = setTimeout(() => {
        timedOutReason = `Gemini timeout (${hardTimeoutMs}ms total)`;
        attemptController.abort();
      }, hardTimeoutMs);

      try {
        const config = buildModelConfig(model, req, maxOutputTokens, attemptController.signal);

        // Stream internally for both streaming and non-streaming requests so active
        // Vision OCR / translation generations refresh liveness instead of aborting mid-output.
        const stream = await gemini.models.generateContentStream({
          model,
          contents,
          config,
        });
        let fullText = '';
        let totalTokens = 0;
        let firstDeltaFired = false;
        for await (const chunk of stream) {
          if (req.signal?.aborted) break;
          if (attemptController.signal.aborted) {
            throw new Error(timedOutReason || `Gemini timeout (${idleTimeoutMs}ms)`);
          }
          resetIdleTimer();
          const usageTotal = (chunk as any)?.usageMetadata?.totalTokenCount;
          if (typeof usageTotal === 'number' && usageTotal > totalTokens) {
            totalTokens = usageTotal;
          }
          const piece = chunk.text || '';
          if (piece) {
            fullText += piece;
            if (!firstDeltaFired) {
              firstDeltaFired = true;
              onFirstDelta?.();
            }
            emitDelta(piece);
          }
        }
        if (fullText.trim()) {
          return { fullText, totalTokens };
        }
        throw new Error('Gemini returned empty content');
      } catch (err: any) {
        if (req.signal?.aborted) {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        // 对冲裁决主动取消：不是模型故障，不记失败、不进冷却
        if (hedgeRef?.intentional) {
          const hedgeErr = new Error('HedgeAborted');
          hedgeErr.name = 'HedgeAborted';
          throw hedgeErr;
        }
        const effectiveErr = attemptController.signal.aborted
          ? new Error(timedOutReason || `Gemini timeout (${idleTimeoutMs}ms)`)
          : err;
        const { isQuotaError, isDailyQuota, cooldownSec } = recordGeminiModelFailure(model, effectiveErr);
        if (isQuotaError) sawQuotaExhausted = true;
        if (isQuotaError) {
          console.info(
            `[UnifiedAI:${model}] ${isDailyQuota ? 'daily' : 'rpm'} quota reached; cooling down ${cooldownSec}s and failing over.`
          );
        }
        throw effectiveErr;
      } finally {
        if (idleHandle) clearTimeout(idleHandle);
        clearTimeout(hardHandle);
        if (req.signal) {
          req.signal.removeEventListener('abort', onParentAbort);
        }
      }
    };

    // 对冲 B 路（2026-12-03 分工：Groq 进 AI 中心快档对冲）：谷歌首选 1.2s 没出首字时，
    // B 路走多服务商池并指定 Groq 优先（超低延迟抢首字）；Groq 没配钥匙/开关关时
    // 回退原谷歌第二模型对冲，行为不变。取消语义与 attemptGeminiModel 对齐：
    // hedgeRef.intentional=true 表示被裁决主动取消，不记失败。
    const attemptRouterLane = async (
      emitDelta: (piece: string) => void,
      onFirstDelta?: () => void,
      hedgeRef?: { intentional: boolean; controller?: AbortController },
      preferProviderId: string = 'groq'
    ): Promise<{ fullText: string; totalTokens: number }> => {
      const laneController = new AbortController();
      if (hedgeRef) hedgeRef.controller = laneController;
      const onParentAbort = () => laneController.abort();
      if (req.signal) {
        if (req.signal.aborted) laneController.abort();
        else req.signal.addEventListener('abort', onParentAbort, { once: true });
      }
      const laneTimer = setTimeout(() => laneController.abort(), 14_000);
      let sawFirst = false;
      try {
        // 车道载荷瘦身（2026-12-03 Groq 429 根治）：旧口径带最近 10 条未截断历史 +
        // maxTokens 全量（快档 4096），登录态长历史一轮可达数千 token，Groq 免费档
        // 12K TPM/100K TPD 很快耗尽 → 429 连续失败进冷却（Boss 后台实测连续失败 6、
        // 冷却 222s）。与 Gemini 快道同口径：最近 6 条、单条截 800 字；输出上限 2048。
        const messages = [
          ...(req.systemInstruction ? [{ role: 'system' as const, content: req.systemInstruction }] : []),
          ...(req.history || [])
            .slice(-6)
            .filter((h) => h?.content)
            .map((h) => {
              const text = String(h.content);
              return { role: h.role, content: text.length > 800 ? `${text.slice(0, 800)}…` : text };
            }),
          { role: 'user' as const, content: req.prompt },
        ];
        const routed = await oneAiRouter.executeUnifiedTurn({
          requestId: `hedge_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          userId: null,
          subjectKey: req.subjectKey || 'system:unified-hedge',
          userTier: 'free',
          prompt: req.prompt,
          messages,
          mode: req.mode || 'general',
          // 路由车道明确要指定服务商抢首字（默认 Groq），不叠加谷歌优先；
          // 最快优先序兜底（Groq 不可用时按速度序落到谷歌/Cerebras）
          preferGeminiFirst: false,
          preferFastest: true,
          preferProviderId,
          maxTokens: Math.min(maxOutputTokens, 2048),
          temperature: req.temperature,
          stream: true,
          signal: laneController.signal,
          onDelta: (piece: string) => {
            if (!sawFirst && piece) {
              sawFirst = true;
              onFirstDelta?.();
            }
            emitDelta(piece);
          },
        });
        if (hedgeRef?.intentional) {
          const hedgeErr = new Error('HedgeAborted');
          hedgeErr.name = 'HedgeAborted';
          throw hedgeErr;
        }
        if (!routed.success || !routed.content.trim()) {
          throw new Error(routed.errorCategory || 'router lane empty');
        }
        return { fullText: routed.content, totalTokens: routed.totalTokens };
      } finally {
        clearTimeout(laneTimer);
        if (req.signal) req.signal.removeEventListener('abort', onParentAbort);
      }
    };

    const toSuccess = (model: string, r: { fullText: string; totalTokens: number }): UnifiedAiResponse => {
      if (bossModuleId) {
        recordBossModuleAiEvent(bossModuleId, {
          provider: 'Gemini',
          model,
          latencyMs: Date.now() - startedAt,
          status: model === modelsToTry[0] ? 'ok' : 'fallback',
        });
      }
      return {
        success: true,
        content: r.fullText.trim(),
        tokens:
          r.totalTokens ||
          Math.max(1, Math.ceil((req.prompt.length + r.fullText.length) / 2.8)),
        modelLabel: model,
      };
    };

    // 并行对冲（2026-12-02 Boss 下令「要做到你这样」：发出去几乎马上开始出字）：
    // 快档聊天轮次，首选模型 1.2s 内没出首字就并行启动第二模型，谁先出首字谁赢，
    // 输的一路立刻取消（不记失败）。串行各等 5s 空闲超时的最坏路径（实测首字 16.6s）
    // 被压到「对冲延迟 + 快的一路首字」。代价：慢轮次会多烧一份免费配额；
    // 任一模型进冷却时 modelsToTry 自动缩短，对冲自然退回单路。
    // 只对流式聊天轮开启（onDelta 存在、非书库/OCR/带图/深度/自主），工具轮与
    // 书库双车道竞速（runLibraryAiRace）不受影响。
    // 最快优先（2026-12-03）：普通聊天轮且 Groq 已配钥匙可用时，Groq 车道打头
    // （A 路立即发），谷歌首选模型变对冲 B 路（1.2s 没出首字并行启）；没配钥匙
    // 自动回退原谷歌打头对冲，行为不变。
    const groqUsable = oneAiRouter.hasUsableProvider('groq');
    const groqFirstHedge = fastestFirstTurn && groqUsable;
    const hedgeEligible =
      req.speed === 'fast' &&
      typeof req.onDelta === 'function' &&
      !hasVisualInput &&
      !isFastOcr &&
      !String(req.mode || '').startsWith('library') &&
      (modelsToTry.length >= 2 || (groqFirstHedge && modelsToTry.length >= 1));

    if (hedgeEligible) {
      const HEDGE_DELAY_MS = 850;
      const [modelA, modelB] = modelsToTry;
      // Groq 已配钥匙可用时 B 路走 Groq 抢首字（2026-12-03 分工）；否则保持谷歌第二模型。
      // 最快优先时两路对调：A 路=Groq 立即发，B 路=谷歌首选模型对冲。
      const useGroqLane = groqUsable;
      const laneALabel = groqFirstHedge ? 'ONE AI' : modelA;
      const laneBLabel = groqFirstHedge ? modelA : useGroqLane ? 'ONE AI' : modelB;
      const refA: { intentional: boolean; controller?: AbortController } = { intentional: false };
      const refB: { intentional: boolean; controller?: AbortController } = { intentional: false };
      let winner: 'A' | 'B' | null = null;
      let laneAFailed = false;
      let laneBStarted = false;
      let resolveLaneBStart: (() => void) | null = null;
      const laneBStartSignal = new Promise<void>((r) => {
        resolveLaneBStart = r;
      });
      const hedgeTimer = setTimeout(() => resolveLaneBStart?.(), HEDGE_DELAY_MS);

      const makeEmit = (lane: 'A' | 'B') => (piece: string) => {
        if (winner === lane) req.onDelta?.(piece);
      };
      const makeFirst = (lane: 'A' | 'B') => () => {
        if (winner) return;
        winner = lane;
        clearTimeout(hedgeTimer);
        // 输的一路立刻取消（意图性取消，不记失败）
        const loserRef = lane === 'A' ? refB : refA;
        loserRef.intentional = true;
        loserRef.controller?.abort();
        console.info(
          `[UnifiedAI:hedge] winner=${lane === 'A' ? laneALabel : laneBLabel} firstDeltaMs=${Date.now() - startedAt} laneBStarted=${laneBStarted}`
        );
      };

      const laneAPromise = (
        groqFirstHedge
          ? attemptRouterLane(makeEmit('A'), makeFirst('A'), refA)
          : attemptGeminiModel(modelA, makeEmit('A'), makeFirst('A'), refA)
      ).catch((err: any) => {
        laneAFailed = true;
        resolveLaneBStart?.(); // A 提前失败：B 立刻顶上，不等对冲延迟
        throw err;
      });
      // 防止未被 await 时的 unhandled rejection（结果在下方统一收）
      laneAPromise.catch(() => {});
      const laneBPromise = (async () => {
        await laneBStartSignal;
        if (winner === 'A') {
          const hedgeErr = new Error('HedgeAborted');
          hedgeErr.name = 'HedgeAborted';
          throw hedgeErr;
        }
        laneBStarted = true;
        return groqFirstHedge
          ? attemptGeminiModel(modelA, makeEmit('B'), makeFirst('B'), refB)
          : useGroqLane
            ? attemptRouterLane(makeEmit('B'), makeFirst('B'), refB)
            : attemptGeminiModel(modelB, makeEmit('B'), makeFirst('B'), refB);
      })();
      laneBPromise.catch(() => {});

      const settled = await Promise.allSettled([laneAPromise, laneBPromise]);
      clearTimeout(hedgeTimer);
      if (req.signal?.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const winSettled = winner === 'A' ? settled[0] : winner === 'B' ? settled[1] : null;
      if (winSettled && winSettled.status === 'fulfilled') {
        return toSuccess(winner === 'A' ? laneALabel : laneBLabel, winSettled.value);
      }
      // 赢家已出字但中途失败：已转发的部分文字无法收回，串行重跑会重复出字。
      // 此时若任一路有完整成功结果就用它；否则落到剩余模型串行 + 既有兜底链。
      if (settled[0].status === 'fulfilled') return toSuccess(laneALabel, settled[0].value);
      if (settled[1].status === 'fulfilled') return toSuccess(laneBLabel, settled[1].value);
      void laneAFailed;
      // 两路都失败：继续串行试剩余模型（谷歌打头时 [2..]，Groq 打头时谷歌只用了
      // 首选模型作 B 路，剩余从 [1..] 起）
      for (const model of modelsToTry.slice(groqFirstHedge ? 1 : 2)) {
        try {
          const r = await attemptGeminiModel(model, (piece) => req.onDelta?.(piece));
          return toSuccess(model, r);
        } catch (err: any) {
          if (err?.name === 'AbortError') throw err;
        }
      }
    } else {
      // 最快优先（2026-12-03）：非对冲的普通聊天轮，Groq 可用时先走 Groq 车道，
      // 失败再落回谷歌串行（没配钥匙 groqUsable=false，行为与改动前一致）。
      if (fastestFirstTurn && groqUsable) {
        try {
          const r = await attemptRouterLane((piece) => req.onDelta?.(piece));
          return toSuccess('ONE AI', r);
        } catch (err: any) {
          if (err?.name === 'AbortError') throw err;
        }
      }
      for (const model of modelsToTry) {
        try {
          const r = await attemptGeminiModel(model, (piece) => req.onDelta?.(piece));
          return toSuccess(model, r);
        } catch (err: any) {
          if (err?.name === 'AbortError') throw err;
          const isLast = model === modelsToTry[modelsToTry.length - 1];
          if (isLast) {
            console.warn(
              `[UnifiedAI:${model}] failover (error):`,
              String(err?.message || err).slice(0, 220)
            );
          }
        }
      }
    }
  }

  // Fallback 2: OneAI Router (multi-provider registry, capped at 14s to prevent stalls)
  if (oneAiRouter.hasAnyUsableEngine()) {
    const routerController = new AbortController();
    const onParentAbortRouter = () => routerController.abort();
    if (req.signal) {
      if (req.signal.aborted) {
        routerController.abort();
      } else {
        req.signal.addEventListener('abort', onParentAbortRouter, { once: true });
      }
    }
    // OCR vision turns need longer than the generic 14s anti-stall cap.
    // 2026-12-03：普通带图轮次同样放宽到 40s，看图模型首字本就比纯文字慢，
    // 14s 掐断会让带图兜底永远跑不完。
    const routerTimer = setTimeout(
      () => routerController.abort(),
      isFastOcr || hasVisualInput ? 40_000 : 14_000
    );
    try {
      // Forward the image as a vision part (2026-11-30): without this the
      // router classified OCR turns as text-only, picked a text model, and
      // its "no image provided" reply was cached as page text.
      // 2026-12-03 补漏：AI 中心发图走的是 attachments（不是 imageBase64），
      // 此前兜底只转发 imageBase64，带图轮次落到路由兜底时图片被整段丢弃，
      // 路由按纯文字选了文本模型，模型回「请把图片上传给我」（用户实测）。
      // 现在 attachments 一并转发，路由才能按 hasImages 只选支持看图的端点。
      const visionParts: Array<{ type: 'image_url'; imageUrl: string }> = [];
      if (req.imageBase64) {
        visionParts.push({ type: 'image_url', imageUrl: req.imageBase64 });
      }
      if (Array.isArray(req.attachments)) {
        for (const att of req.attachments.slice(0, 3)) {
          if (att?.imageUrl && typeof att.imageUrl === 'string') {
            visionParts.push({ type: 'image_url', imageUrl: att.imageUrl });
          }
        }
      }
      const userContent: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; imageUrl: string }> =
        visionParts.length > 0 ? [{ type: 'text', text: req.prompt }, ...visionParts] : req.prompt;
      // 与对冲车道同口径瘦身（2026-12-03 Groq 429 根治）：快档轮只带最近 6 条、
      // 单条截 800 字；深度/自主/OCR 轮保持原样（最近 10 条不截断）。
      const isFastRouterTurn = req.speed === 'fast' && !isFastOcr;
      const messages = [
        ...(req.systemInstruction ? [{ role: 'system' as const, content: req.systemInstruction }] : []),
        ...(req.history || [])
          .slice(isFastRouterTurn ? -6 : -10)
          .filter((h) => h?.content)
          .map((h) => {
            const text = String(h.content);
            return { role: h.role, content: isFastRouterTurn && text.length > 800 ? `${text.slice(0, 800)}…` : text };
          }),
        { role: 'user' as const, content: userContent },
      ];
      const isLibraryTurn = req.mode === 'library-fast' || req.mode === 'library-reading';
      const routed = await oneAiRouter.executeUnifiedTurn({
        requestId: `uai_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        userId: null,
        subjectKey: req.subjectKey || 'system:unified',
        userTier: 'free',
        prompt: req.prompt,
        messages,
        mode: req.mode || 'general',
        // AI 中心轮次（非书库/语言）路由兜底同样谷歌优先（2026-12-02 定版）
        // 服务商分工（2026-12-03）：谷歌额度已证耗尽时 Cerebras 接棒（不再叠加谷歌优先，
        // 谷歌端点在池里只会再烧一次失败时间）；深度/自主难题轮 OpenRouter 强免费优先。
        // 最快优先（2026-12-03 Boss 改口）：普通聊天轮兜底改按速度序选路
        // （Groq > 谷歌 > Cerebras > Kilo > OpenRouter > NVIDIA），不再谷歌优先。
        preferGeminiFirst:
          bossModuleId !== 'library' && bossModuleId !== 'language' && !sawQuotaExhausted && !fastestFirstTurn,
        preferFastest: fastestFirstTurn,
        preferProviderId: sawQuotaExhausted
          ? 'cerebras'
          : req.speed === 'deep' || req.speed === 'autonomous'
            ? 'openrouter'
            : undefined,
        // 书库轮次（2026-12-01 查词三轮）：路由兜底多为免费推理模型，小 maxTokens
        // 会把预算全烧在思考上正文为空（沙箱实测 500 token → 0 字）。关推理 +
        // 给足下限，查词/阅读 AI 兜底才真有内容。
        maxTokens: isLibraryTurn ? Math.max(maxOutputTokens, 1600) : maxOutputTokens,
        reasoningEffort: isLibraryTurn ? 'none' : undefined,
        temperature: req.temperature,
        stream: Boolean(req.onDelta),
        signal: routerController.signal,
        onDelta: req.onDelta,
      });
      if (routed.success && routed.content.trim()) {
        return {
          success: true,
          content: routed.content.trim(),
          tokens: routed.totalTokens,
          modelLabel: 'ONE AI',
        };
      }
    } catch (err: any) {
      if (req.signal?.aborted) throw err;
      console.warn('[UnifiedAI:oneAiRouter] failover:', routerController.signal.aborted ? 'router timeout (14s)' : (err?.message || err));
    } finally {
      clearTimeout(routerTimer);
      if (req.signal) {
        req.signal.removeEventListener('abort', onParentAbortRouter);
      }
    }
  }

  // Fallback 3: Direct AI Gateway (DeepSeek / Ollama) — text-only, so never
  // use it for image turns (it would answer without seeing the image).
  if (aiGateway.hasLiveEngine() && !hasVisualInput) {
    const gw = await aiGateway.generateContent(
      'one-ai',
      req.prompt,
      req.systemInstruction,
      req.onDelta,
      req.history,
      maxOutputTokens,
      { signal: req.signal, temperature: req.temperature, mode: req.mode }
    );
    if (gw.success && gw.content.trim()) {
      return {
        success: true,
        content: gw.content.trim(),
        tokens: gw.tokens || Math.ceil(gw.content.length / 2.8),
        modelLabel: 'ONE AI',
      };
    }
  }

  return {
    success: false,
    content: '',
    tokens: 0,
    modelLabel: 'ONE AI',
    // 2026-12-01 Boss 定版：用户侧永不出现额度墙，一律自然说法
    errorMessage: sawQuotaExhausted
      ? 'ONE AI 这会儿有点忙，你再说一遍，我马上接着。'
      : 'ONE AI 这会儿没接上，你再说一遍试试。',
  };
}

/**
 * Kilo 免密钥免费车道（散文版，2026-12-01 阅读助手修复）：与查词一阶段速查
 * （dictionaryService.fetchSlimViaKilo）同口径——只调 :free 模型、关推理、
 * 两模型并行竞速，付费调用恒为 0。失败一律返回 null，绝不把上游错误原文
 * 带出本函数（身份锁/保密锁：模型名与配置错误不许露给用户）。
 */
async function fetchProseViaKilo(
  systemInstruction: string | undefined,
  prompt: string,
  maxTokens: number,
  signal: AbortSignal,
): Promise<string | null> {
  const models = ['nvidia/nemotron-3.5-super-vl:free', 'baidu/ernie-5.5-flash-preview:free'];
  const lane = async (model: string): Promise<string | null> => {
    try {
      const res = await fetch('https://api.kilo.ai/api/gateway/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          temperature: 0.3,
          reasoning: { effort: 'none' },
          include_reasoning: false,
          messages: [
            ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (!res.ok) return null;
      const json: any = await res.json().catch(() => null);
      const text = String(json?.choices?.[0]?.message?.content || '').trim();
      return text || null;
    } catch {
      return null;
    }
  };
  const lanes = models.map((m) => lane(m));
  return Promise.race([
    lanes[0].then((r) => r ?? lanes[1]),
    lanes[1].then((r) => r ?? lanes[0]),
  ]);
}

/**
 * NVIDIA 大模型车道（2026-12-03 分工：书库/长文重活）：走多服务商池指定 NVIDIA
 * 优先（550B 大模型），关推理 + 正文下限与书库兜底同口径。NVIDIA 没配钥匙/开关关
 * 时直接返回 null 不占位；失败一律 null，不带出上游错误原文。
 */
async function fetchProseViaNvidia(
  systemInstruction: string | undefined,
  prompt: string,
  maxTokens: number,
  signal: AbortSignal,
): Promise<string | null> {
  if (!oneAiRouter.hasUsableProvider('nvidia')) return null;
  try {
    const routed = await oneAiRouter.executeUnifiedTurn({
      requestId: `libnv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      userId: null,
      subjectKey: 'system:library-race',
      userTier: 'free',
      prompt,
      messages: [
        ...(systemInstruction ? [{ role: 'system' as const, content: systemInstruction }] : []),
        { role: 'user' as const, content: prompt },
      ],
      mode: 'library-reading',
      preferGeminiFirst: false,
      preferProviderId: 'nvidia',
      maxTokens: Math.max(maxTokens, 1600),
      reasoningEffort: 'none',
      temperature: 0.3,
      stream: false,
      signal,
    });
    const text = routed.success ? routed.content.trim() : '';
    return text || null;
  } catch {
    return null;
  }
}

/**
 * Groq 车道（2026-12-03 最快优先）：书库竞速只加不减——Groq 配了钥匙才参赛，
 * 走多服务商池指定 Groq 优先（LPU 超低延迟），关推理 + 正文下限与 NVIDIA
 * 车道同口径；没配钥匙/开关关直接 null 不占位，失败一律 null。
 */
async function fetchProseViaGroq(
  systemInstruction: string | undefined,
  prompt: string,
  maxTokens: number,
  signal: AbortSignal,
): Promise<string | null> {
  if (!oneAiRouter.hasUsableProvider('groq')) return null;
  try {
    const routed = await oneAiRouter.executeUnifiedTurn({
      requestId: `libgq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      userId: null,
      subjectKey: 'system:library-race',
      userTier: 'free',
      prompt,
      messages: [
        ...(systemInstruction ? [{ role: 'system' as const, content: systemInstruction }] : []),
        { role: 'user' as const, content: prompt },
      ],
      mode: 'library-reading',
      preferGeminiFirst: false,
      preferFastest: true,
      preferProviderId: 'groq',
      maxTokens: Math.max(maxTokens, 1600),
      reasoningEffort: 'none',
      temperature: 0.3,
      stream: false,
      signal,
    });
    const text = routed.success ? routed.content.trim() : '';
    return text || null;
  } catch {
    return null;
  }
}

/**
 * Cerebras 超快推理车道：配了钥匙即参与书库竞速，关推理直出正文。
 */
async function fetchProseViaCerebras(
  systemInstruction: string | undefined,
  prompt: string,
  maxTokens: number,
  signal: AbortSignal,
): Promise<string | null> {
  if (!oneAiRouter.hasUsableProvider('cerebras')) return null;
  try {
    const routed = await oneAiRouter.executeUnifiedTurn({
      requestId: `libcb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      userId: null,
      subjectKey: 'system:library-race',
      userTier: 'free',
      prompt,
      messages: [
        ...(systemInstruction ? [{ role: 'system' as const, content: systemInstruction }] : []),
        { role: 'user' as const, content: prompt },
      ],
      mode: 'library-reading',
      preferGeminiFirst: false,
      preferFastest: true,
      preferProviderId: 'cerebras',
      maxTokens: Math.max(maxTokens, 1600),
      reasoningEffort: 'none',
      temperature: 0.3,
      stream: false,
      signal,
    });
    const text = routed.success ? routed.content.trim() : '';
    return text || null;
  } catch {
    return null;
  }
}

/**
 * 书库阅读 AI 五车道并发竞速（Gemini ∥ Groq LPU ∥ Cerebras ∥ Kilo free ∥ NVIDIA），
 * 先拿到非空正文者胜出并立即中止败者；带图（OCR）轮次只走 Gemini 车道。
 */
export async function runLibraryAiRace(req: UnifiedAiRequest): Promise<UnifiedAiResponse> {
  const hasVisualInput = Boolean(
    req.imageBase64 || (Array.isArray(req.attachments) && req.attachments.length > 0)
  );
  if (hasVisualInput) {
    return runUnifiedAiTurn(req);
  }
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (req.signal) {
    if (req.signal.aborted) controller.abort();
    else req.signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const geminiLane = runUnifiedAiTurn({ ...req, signal: controller.signal })
    .then((r) => (r.success && r.content.trim() ? r : null))
    .catch(() => null);
  const kiloLane = fetchProseViaKilo(
    req.systemInstruction,
    req.prompt,
    req.maxTokens ?? 2048,
    controller.signal,
  )
    .then((text) =>
      text
        ? ({
            success: true,
            content: text,
            tokens: Math.max(1, Math.ceil(text.length / 2.8)),
            modelLabel: 'ONE AI',
          } as UnifiedAiResponse)
        : null,
    )
    .catch(() => null);
  const nvidiaLane = fetchProseViaNvidia(
    req.systemInstruction,
    req.prompt,
    req.maxTokens ?? 2048,
    controller.signal,
  )
    .then((text) =>
      text
        ? ({
            success: true,
            content: text,
            tokens: Math.max(1, Math.ceil(text.length / 2.8)),
            modelLabel: 'ONE AI',
          } as UnifiedAiResponse)
        : null,
    )
    .catch(() => null);
  const groqLane = fetchProseViaGroq(
    req.systemInstruction,
    req.prompt,
    req.maxTokens ?? 2048,
    controller.signal,
  )
    .then((text) =>
      text
        ? ({
            success: true,
            content: text,
            tokens: Math.max(1, Math.ceil(text.length / 2.8)),
            modelLabel: 'ONE AI',
          } as UnifiedAiResponse)
        : null,
    )
    .catch(() => null);
  const cerebrasLane = fetchProseViaCerebras(
    req.systemInstruction,
    req.prompt,
    req.maxTokens ?? 2048,
    controller.signal,
  )
    .then((text) =>
      text
        ? ({
            success: true,
            content: text,
            tokens: Math.max(1, Math.ceil(text.length / 2.8)),
            modelLabel: 'ONE AI',
          } as UnifiedAiResponse)
        : null,
    )
    .catch(() => null);
  try {
    const winner = await new Promise<UnifiedAiResponse | null>((resolve) => {
      let remaining = 5;
      for (const lane of [geminiLane, groqLane, cerebrasLane, kiloLane, nvidiaLane]) {
        void lane.then((r) => {
          if (r && r.content.trim()) resolve(r);
          else if (--remaining === 0) resolve(null);
        });
      }
    });
    if (winner && winner.content.trim()) {
      return winner;
    }
    return {
      success: false,
      content: '',
      tokens: 0,
      modelLabel: 'ONE AI',
      errorMessage: 'ONE AI 阅读助手这会儿没出来，你再点一次试试。',
    };
  } finally {
    controller.abort();
    if (req.signal) req.signal.removeEventListener('abort', onParentAbort);
  }
}

/**
 * 书库顶级首字延迟（TTFT）流式对冲竞速：
 * - t=0ms 启动最快的流式车道（Groq LPU 或 Gemini Flash-Lite MINIMAL）；
 * - t=320ms 若尚未吐出首字，自动并行对冲第二车道（Gemini / Cerebras）；
 * - t=950ms 若仍未出字，对冲第三车道（Kilo 免费流式）；
 * - 任一车道吐出第一个非空 token 立即锁定胜者、中止其余车道并持续真流式回调 onDelta；
 * - 若所有流式车道均失败，自动无感降级到 5 车道 runLibraryAiRace。
 */
export async function runLibraryAiStreamRace(
  req: UnifiedAiRequest,
  onDelta: (piece: string) => void,
): Promise<UnifiedAiResponse> {
  const hasVisualInput = Boolean(
    req.imageBase64 || (Array.isArray(req.attachments) && req.attachments.length > 0),
  );
  if (hasVisualInput) {
    const res = await runUnifiedAiTurn({ ...req, onDelta });
    return res;
  }

  const maxOutputTokens = req.maxTokens ?? 2048;
  const warmthSuffix = shouldApplyHumanWarmthDirective(req)
    ? `\n\n${UNIVERSAL_HUMAN_WARMTH_DIRECTIVE}`
    : '';
  const systemPrompt = `${req.systemInstruction || ''}${warmthSuffix}`.trim();
  const routerMessages = [
    ...(systemPrompt ? [{ role: 'system' as const, content: systemPrompt }] : []),
    ...(Array.isArray(req.history)
      ? req.history
          .filter((h) => h && typeof h.content === 'string' && h.content.trim())
          .slice(-6)
          .map((h) => ({
            role: (h.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
            content: h.content.slice(0, 1200),
          }))
      : []),
    { role: 'user' as const, content: req.prompt },
  ];

  type StreamLane = {
    id: string;
    run: (signal: AbortSignal, emit: (chunk: string) => void) => Promise<boolean>;
  };

  const lanes: StreamLane[] = [];

  if (oneAiRouter.hasUsableProvider('groq')) {
    lanes.push({
      id: 'groq',
      run: async (signal, emit) => {
        try {
          let emitted = false;
          const routed = await oneAiRouter.executeUnifiedTurn({
            requestId: `libst_gq_${Date.now().toString(36)}`,
            userId: null,
            subjectKey: 'system:library-stream',
            userTier: 'free',
            prompt: req.prompt,
            messages: routerMessages,
            mode: 'library-reading',
            preferGeminiFirst: false,
            preferFastest: true,
            preferProviderId: 'groq',
            maxTokens: Math.max(maxOutputTokens, 1400),
            reasoningEffort: 'none',
            temperature: req.temperature ?? 0.3,
            stream: true,
            signal,
            onDelta: (piece) => {
              if (piece) {
                emitted = true;
                emit(piece);
              }
            },
          });
          if (!emitted && routed.success && routed.content.trim()) {
            emit(routed.content);
            emitted = true;
          }
          return emitted;
        } catch {
          return false;
        }
      },
    });
  }

  const gemini = getGeminiClient();
  if (gemini) {
    lanes.push({
      id: 'gemini',
      run: async (signal, emit) => {
        try {
          const contents = buildGeminiContents(req);
          const config = buildModelConfig('gemini-3.5-flash-lite', req, maxOutputTokens, signal);
          const stream = await gemini.models.generateContentStream({
            model: 'gemini-3.5-flash-lite',
            contents,
            config,
          });
          let emitted = false;
          for await (const chunk of stream) {
            if (signal.aborted) break;
            const piece = chunk.text || '';
            if (piece) {
              emitted = true;
              emit(piece);
            }
          }
          return emitted;
        } catch {
          return false;
        }
      },
    });
  }

  if (oneAiRouter.hasUsableProvider('cerebras')) {
    lanes.push({
      id: 'cerebras',
      run: async (signal, emit) => {
        try {
          let emitted = false;
          const routed = await oneAiRouter.executeUnifiedTurn({
            requestId: `libst_cb_${Date.now().toString(36)}`,
            userId: null,
            subjectKey: 'system:library-stream',
            userTier: 'free',
            prompt: req.prompt,
            messages: routerMessages,
            mode: 'library-reading',
            preferGeminiFirst: false,
            preferFastest: true,
            preferProviderId: 'cerebras',
            maxTokens: Math.max(maxOutputTokens, 1400),
            reasoningEffort: 'none',
            temperature: req.temperature ?? 0.3,
            stream: true,
            signal,
            onDelta: (piece) => {
              if (piece) {
                emitted = true;
                emit(piece);
              }
            },
          });
          if (!emitted && routed.success && routed.content.trim()) {
            emit(routed.content);
            emitted = true;
          }
          return emitted;
        } catch {
          return false;
        }
      },
    });
  }

  lanes.push({
    id: 'kilo',
    run: async (signal, emit) => {
      try {
        const res = await fetch('https://api.kilo.ai/api/gateway/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.any([signal, AbortSignal.timeout(18_000)]),
          body: JSON.stringify({
            model: 'nvidia/nemotron-3.5-super-vl:free',
            max_tokens: maxOutputTokens,
            temperature: req.temperature ?? 0.3,
            reasoning: { effort: 'none' },
            include_reasoning: false,
            stream: true,
            messages: routerMessages,
          }),
        });
        if (!res.ok || !res.body) return false;
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buf = '';
        let emitted = false;
        while (true) {
          if (signal.aborted) break;
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const parsed: any = JSON.parse(payload);
              const piece = String(parsed?.choices?.[0]?.delta?.content || '');
              if (piece) {
                emitted = true;
                emit(piece);
              }
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }
        return emitted;
      } catch {
        return false;
      }
    },
  });

  if (lanes.length === 0) {
    return runLibraryAiRace(req);
  }

  const laneControllers = lanes.map(() => new AbortController());
  const timers: Array<ReturnType<typeof setTimeout>> = [];
  let winnerIndex = -1;
  let accumulated = '';
  let finished = false;
  let activeCount = 0;
  let launchedCount = 0;

  const abortOthers = (keepIdx: number) => {
    for (let i = 0; i < laneControllers.length; i++) {
      if (i !== keepIdx) laneControllers[i].abort();
    }
    for (const t of timers) clearTimeout(t);
    timers.length = 0;
  };

  const onParentAbort = () => {
    for (const c of laneControllers) c.abort();
    for (const t of timers) clearTimeout(t);
  };
  if (req.signal) {
    if (req.signal.aborted) onParentAbort();
    else req.signal.addEventListener('abort', onParentAbort, { once: true });
  }

  const streamSucceeded = await new Promise<boolean>((resolve) => {
    const done = (ok: boolean) => {
      if (finished) return;
      finished = true;
      for (const t of timers) clearTimeout(t);
      resolve(ok);
    };

    const launchLane = (idx: number) => {
      if (finished || winnerIndex !== -1 || idx >= lanes.length || req.signal?.aborted) return;
      launchedCount += 1;
      activeCount += 1;
      const lane = lanes[idx];
      const ctrl = laneControllers[idx];
      void lane
        .run(ctrl.signal, (chunk) => {
          if (finished || !chunk) return;
          if (winnerIndex === -1) {
            winnerIndex = idx;
            abortOthers(idx);
          }
          if (winnerIndex !== idx) return;
          accumulated += chunk;
          onDelta(chunk);
        })
        .then((ok) => {
          activeCount -= 1;
          if (winnerIndex === idx) {
            done(accumulated.trim().length > 0);
            return;
          }
          if (!ok && winnerIndex === -1) {
            if (launchedCount < lanes.length) {
              launchLane(launchedCount);
            } else if (activeCount <= 0) {
              done(false);
            }
          }
        })
        .catch(() => {
          activeCount -= 1;
          if (winnerIndex === idx) {
            done(accumulated.trim().length > 0);
            return;
          }
          if (winnerIndex === -1) {
            if (launchedCount < lanes.length) {
              launchLane(launchedCount);
            } else if (activeCount <= 0) {
              done(false);
            }
          }
        });
    };

    // t=0ms 立即启动第一车道；320ms / 950ms 还没吐字就自动对冲后续车道
    launchLane(0);
    if (lanes.length > 1) {
      timers.push(setTimeout(() => launchLane(1), 320));
    }
    if (lanes.length > 2) {
      timers.push(setTimeout(() => launchLane(2), 950));
    }
    timers.push(
      setTimeout(() => {
        if (winnerIndex === -1) {
          for (const c of laneControllers) c.abort();
          done(false);
        }
      }, 15_000),
    );
  });

  if (req.signal) req.signal.removeEventListener('abort', onParentAbort);

  if (streamSucceeded && accumulated.trim()) {
    return {
      success: true,
      content: accumulated.trim(),
      tokens: Math.max(1, Math.ceil(accumulated.length / 2.8)),
      modelLabel: 'ONE AI',
    };
  }

  if (req.signal?.aborted) {
    return {
      success: false,
      content: '',
      tokens: 0,
      modelLabel: 'ONE AI',
      errorMessage: '已停止生成。',
    };
  }

  // 所有流式车道均未出字时，自动退回到 5 车道非流式竞速兜底
  const fallback = await runLibraryAiRace(req);
  if (fallback.success && fallback.content.trim()) {
    onDelta(fallback.content.trim());
  }
  return fallback;
}

/**
 * Extracts a JSON object from an LLM response (handling markdown fences or surrounding text).
 */
export function extractJsonObjectFromText<T = Record<string, any>>(raw: string): T | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  const candidates: string[] = [trimmed];
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch && fencedMatch[1]) {
    candidates.unshift(fencedMatch[1].trim());
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand);
      if (parsed && typeof parsed === 'object') {
        return parsed as T;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

/**
 * High-reasoning structured turn designed specifically for autonomous self-development,
 * codebase diagnosis, multi-file patch synthesis, and compiler-guided repair.
 */
export async function runStructuredEngineeringTurn<T = Record<string, any>>(opts: {
  prompt: string;
  systemInstruction: string;
  history?: AIConversationMessage[];
  subjectKey?: string;
  signal?: AbortSignal;
}): Promise<{
  success: boolean;
  parsed?: T;
  rawText: string;
  tokens: number;
  providerUsed: string;
  errorMessage?: string;
}> {
  const gemini = getGeminiClient();
  if (gemini && (!isGeminiModelInCooldown(UNIFIED_PRIMARY_MODEL) || !isGeminiModelInCooldown(UNIFIED_LITE_MODEL))) {
    const res = await runUnifiedAiTurn({
      prompt: opts.prompt,
      systemInstruction: opts.systemInstruction,
      history: opts.history,
      speed: 'autonomous',
      responseMimeType: 'application/json',
      maxTokens: 6144,
      mode: 'code',
      subjectKey: opts.subjectKey || 'system:self-dev',
      signal: opts.signal,
    });
    if (res.success && res.content.trim()) {
      const parsed = extractJsonObjectFromText<T>(res.content);
      if (parsed) {
        return {
          success: true,
          parsed,
          rawText: res.content,
          tokens: res.tokens,
          providerUsed: res.modelLabel || UNIFIED_PRIMARY_MODEL,
        };
      }
    }
  }

  // Fallback via ONE AI Router (Task Type D: Coding & Architecture) with strict ZDR preference
  if (oneAiRouter.hasAnyUsableEngine()) {
    const messages = [
      { role: 'system' as const, content: opts.systemInstruction },
      ...(opts.history || []).slice(-10).filter((h) => h?.content).map((h) => ({ role: h.role, content: h.content })),
      { role: 'user' as const, content: opts.prompt },
    ];
    const routed = await oneAiRouter.executeUnifiedTurn({
      requestId: `sdev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      userId: null,
      subjectKey: opts.subjectKey || 'admin:self-dev',
      userTier: 'admin',
      prompt: opts.prompt,
      messages,
      mode: 'code',
      requiresStructuredOutput: true,
      maxTokens: 4096,
      stream: false,
      signal: opts.signal,
    });
    if (routed.success && routed.content.trim()) {
      const parsed = extractJsonObjectFromText<T>(routed.content);
      if (parsed) {
        return {
          success: true,
          parsed,
          rawText: routed.content,
          tokens: routed.totalTokens,
          providerUsed: routed.selectedEndpointId || 'one-ai-router',
        };
      }
    }
  }

  // Fallback via Direct Gateway (DeepSeek-R1 / DeepSeek-V3 / Local Ollama)
  if (aiGateway.hasLiveEngine()) {
    const gw = await aiGateway.generateContent(
      'deepseek-r1-open',
      opts.prompt,
      opts.systemInstruction,
      undefined,
      opts.history,
      4096,
      { signal: opts.signal, mode: 'code' }
    );
    if (gw.success && gw.content.trim()) {
      const parsed = extractJsonObjectFromText<T>(gw.content);
      if (parsed) {
        return {
          success: true,
          parsed,
          rawText: gw.content,
          tokens: gw.tokens || 0,
          providerUsed: 'ai-gateway',
        };
      }
      return {
        success: false,
        rawText: gw.content,
        tokens: gw.tokens || 0,
        providerUsed: 'ai-gateway',
        errorMessage: '模型已返回输出，但未能解析为结构化 JSON 工程指令。',
      };
    }
    return {
      success: false,
      rawText: '',
      tokens: 0,
      providerUsed: 'none',
      errorMessage: gw.errorMessage || '工程模型调用失败。',
    };
  }

  return {
    success: false,
    rawText: '',
    tokens: 0,
    providerUsed: 'none',
    // 审查第 6 批②：全兜底文案只用 ONE AI 自家口径，不出现任何模型/厂商名、不提计费 Key
    errorMessage: 'ONE AI 这会儿有点忙，你再说一遍，我马上接着。',
  };
}

