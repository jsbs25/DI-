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

export const UNIFIED_PRIMARY_MODEL = 'gemini-4-hydrogen';
export const UNIFIED_LITE_MODEL = 'gemini-3.1-flash-lite';
const UNIFIED_FALLBACK_MODELS = [UNIFIED_PRIMARY_MODEL, UNIFIED_LITE_MODEL] as const;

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
    for (const h of req.history.slice(-12)) {
      if (!h?.content?.trim()) continue;
      contents.push({
        role: h.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: h.content.trim() }],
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
  '表达底色（必须融入每一次自然回复）：请始终像一位真实、鲜活、有血有肉、充满真情实感的知心朋友或良师那样说话——语气温润真诚、有呼吸感与自然的情绪共鸣，像面对面轻声交谈一样直率贴心；严禁使用“作为AI”“当然可以，我很乐意为您服务”“综上所述”等任何机器客套话或冷冰冰的公文腔，绝不堆砌机械格式，用真正打动人心的自然人话快速回应。';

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

  if (isGemini4) {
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
  const idleTimeoutMs = isFastOcr
    ? 15_000
    : hasVisualInput
      ? 32_000
      : req.speed === 'autonomous'
        ? 70_000
        : req.speed === 'deep'
          ? 36_000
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

  if (gemini && !forceRouterFirst) {
    const contents = buildGeminiContents(req);
    const isAutonomousTask = req.speed === 'autonomous';
    const isLiteFirstTask =
      !isAutonomousTask ||
      req.mode === 'library-ocr' ||
      req.mode === 'library-fast' ||
      req.speed === 'fast' ||
      req.speed === 'deep';

    // Route interactive, library, translation, search, language, and floating turns to
    // ultra-fast, high-quota gemini-3.1-flash-lite FIRST (ThinkingLevel.MINIMAL / LOW),
    // reserving low-free-tier-quota gemini-4-hydrogen for explicit autonomous tasks or fallback.
    const defaultOrder = isLiteFirstTask
      ? [UNIFIED_LITE_MODEL, UNIFIED_PRIMARY_MODEL]
      : [UNIFIED_PRIMARY_MODEL, UNIFIED_LITE_MODEL];

    const configuredPrimary = isLiteFirstTask
      ? UNIFIED_LITE_MODEL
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

    for (const model of modelsToTry) {
      if (req.signal?.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const attemptController = new AbortController();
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
            req.onDelta?.(piece);
          }
        }
        if (fullText.trim()) {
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
            content: fullText.trim(),
            tokens:
              totalTokens ||
              Math.max(1, Math.ceil((req.prompt.length + fullText.length) / 2.8)),
            modelLabel: model,
          };
        }
      } catch (err: any) {
        if (req.signal?.aborted) {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        const effectiveErr = attemptController.signal.aborted
          ? new Error(timedOutReason || `Gemini timeout (${idleTimeoutMs}ms)`)
          : err;
        const { isQuotaError, isDailyQuota, cooldownSec } = recordGeminiModelFailure(model, effectiveErr);
        if (isQuotaError) sawQuotaExhausted = true;
        const isLast = model === modelsToTry[modelsToTry.length - 1];
        if (isQuotaError) {
          console.info(
            `[UnifiedAI:${model}] ${isDailyQuota ? 'daily' : 'rpm'} quota reached; cooling down ${cooldownSec}s and failing over.`
          );
        } else if (isLast) {
          console.warn(
            `[UnifiedAI:${model}] failover (error):`,
            String(effectiveErr?.message || effectiveErr).slice(0, 220)
          );
        }
      } finally {
        if (idleHandle) clearTimeout(idleHandle);
        clearTimeout(hardHandle);
        if (req.signal) {
          req.signal.removeEventListener('abort', onParentAbort);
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
    const routerTimer = setTimeout(() => routerController.abort(), isFastOcr ? 40_000 : 14_000);
    try {
      // Forward the image as a vision part (2026-11-30): without this the
      // router classified OCR turns as text-only, picked a text model, and
      // its "no image provided" reply was cached as page text.
      const userContent: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; imageUrl: string }> =
        req.imageBase64
          ? [
              { type: 'text', text: req.prompt },
              { type: 'image_url', imageUrl: req.imageBase64 },
            ]
          : req.prompt;
      const messages = [
        ...(req.systemInstruction ? [{ role: 'system' as const, content: req.systemInstruction }] : []),
        ...(req.history || []).slice(-10).filter((h) => h?.content).map((h) => ({ role: h.role, content: h.content })),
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
        preferGeminiFirst: bossModuleId !== 'library' && bossModuleId !== 'language',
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
 * 书库阅读 AI 双车道竞速（2026-12-01 阅读助手修复，与查词 #337 定版同链路）：
 * Gemini 车道（runUnifiedAiTurn）∥ Kilo 免费车道，先拿到非空正文者赢。
 * 此前阅读助手走 oneAiRouter→aiGateway(DeepSeek) 旧链：路由无可用节点时
 * 落到未配密钥的 DeepSeek 网关，并把「DeepSeek 尚未配置服务端密钥」原文
 * 显示给用户。本函数不再依赖 DeepSeek/Ollama 路径；带图（OCR）轮次只走
 * Gemini 车道。失败时 errorMessage 恒为 ONE AI 口径友好提示。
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
  try {
    const winner = await Promise.race([
      geminiLane.then((r) => r ?? kiloLane),
      kiloLane.then((r) => r ?? geminiLane),
    ]);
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

