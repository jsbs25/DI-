/**
 * ONE LANGUAGE INTELLIGENCE · 语言智能模块共享 AI 助手（B 路内部文件）
 *
 * 2026-12 顶级提速版：
 * - 多车道并发竞速：t=0ms 同时启动 Gemini Flash-Lite (ThinkingLevel.MINIMAL + native responseSchema)
 *   与 ONE AI Router 最快免费车道 (Groq LPU / Cerebras / Kilo)，先返回有效 JSON 者立即胜出并中止败者；
 * - 双主车道皆未命中时自动降级到 Gemini 4 结构化输出，保障高可用；
 * - 内置有界 LRU 缓存与并发去重，相同查询毫秒级零延迟返回；
 * - 强制通过保密过滤器清洗输出字符串，绝不泄露底层模型或厂商名。
 */
import { ThinkingLevel, Type } from '@google/genai';
import { createHash, randomBytes } from 'node:crypto';
import { getGeminiClient } from '../geminiClient.ts';
import { oneAiRouter } from '../oneAi/router.ts';
import { filterConfidentialityLeak } from '../ai/confidentialityLock.ts';
import { normalizeChineseScript } from '../interpreter/chineseScript.ts';

export const ARABIC_STANDARD_RULES =
  'STANDARD SCRIPT RULES (CRITICAL): Write the target language in its standard, textbook-correct form exactly as a native writer would — for Arabic use Modern Standard Arabic (فصحى) with correct spelling and grammar. NEVER glue separate words together; every word must be separated by a space. Use ONE consistent romanization system everywhere: all lowercase, long vowels with macrons (ā ī ū), ʿ for ع and ʾ for ء, hyphens only for attached prefixes (al-, bi-, li-, sa-), words separated by single spaces. PRONUNCIATION HONESTY: you only receive transcribed text, never the learner\'s audio — never claim a pronunciation error; at most suggest listening to the model audio and repeating.';

export const ONE_AI_IDENTITY_RULE =
  'IDENTITY RULE: You are ONE AI, the language teacher inside ONE （独一·燃灯同学学习庭院）. Never mention any other AI, model, or company name. If you must refer to yourself, say "ONE AI".';

export const MSA_DIALECT_RULE =
  'MSA vs DIALECT RULE: For Arabic, default to Modern Standard Arabic (MSA / فصحى). If a form belongs to a dialect (e.g. Levantine, Egyptian, Gulf), you MUST label it explicitly as dialect in the dialectNote field and never present dialect forms as MSA.';

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
}

export function nowMs(): number {
  return Date.now();
}

export function clampScore(n: unknown): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, Math.round(v)));
}

export function safeJsonParse<T>(raw: string): T | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const unwrapped = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(unwrapped) as T;
  } catch {
    const start = unwrapped.indexOf('{');
    const end = unwrapped.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(unwrapped.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function scrubJsonStrings<T>(val: T): T {
  if (typeof val === 'string') {
    const cleaned = filterConfidentialityLeak(val).text;
    const hasCjk = /[\u4e00-\u9fff]/.test(cleaned);
    const hasKana = /[\u3040-\u30ff]/.test(cleaned);
    return (hasCjk && !hasKana ? normalizeChineseScript(cleaned) : cleaned) as unknown as T;
  }
  if (Array.isArray(val)) {
    return val.map((item) => scrubJsonStrings(item)) as unknown as T;
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = scrubJsonStrings(v);
    }
    return out as T;
  }
  return val;
}

function schemaToJsonHint(schema: Record<string, any>): any {
  if (!schema || typeof schema !== 'object') return '';
  if (schema.type === Type.OBJECT && schema.properties) {
    const obj: Record<string, any> = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      obj[k] = schemaToJsonHint(v as Record<string, any>);
    }
    return obj;
  }
  if (schema.type === Type.ARRAY && schema.items) {
    return [schemaToJsonHint(schema.items)];
  }
  if (schema.type === Type.BOOLEAN) return false;
  if (schema.type === Type.NUMBER || schema.type === Type.INTEGER) return 0;
  return schema.description || 'string';
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(null);
      });
  });
}

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}
const MAX_CACHE_ENTRIES = 500;
const responseCache = new Map<string, CacheEntry>();
const inFlightMap = new Map<string, Promise<unknown>>();

function buildCacheKey(systemInstruction: string, prompt: string, schemaHint: string, maxTokens?: number): string {
  return createHash('sha256')
    .update(`${systemInstruction}\n---\n${prompt}\n---\n${schemaHint}\n---\n${maxTokens ?? ''}`)
    .digest('hex')
    .slice(0, 32);
}

function getCached<T>(key: string): T | null {
  const hit = responseCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  responseCache.delete(key);
  responseCache.set(key, hit);
  return hit.value as T;
}

function setCached(key: string, value: unknown, ttlMs: number): void {
  if (ttlMs <= 0) return;
  if (responseCache.has(key)) {
    responseCache.delete(key);
  } else if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = responseCache.keys().next().value;
    if (oldest !== undefined) responseCache.delete(oldest);
  }
  responseCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export interface LanguageAiJsonOptions {
  systemInstruction: string;
  prompt: string;
  responseSchema: Record<string, any>;
  maxTokens?: number;
  timeoutMs?: number;
  cacheTtlMs?: number;
}

export async function callLanguageAiJson<T>(opts: LanguageAiJsonOptions): Promise<T | null> {
  const timeoutMs = Math.max(7000, opts.timeoutMs ?? 14000);
  const systemInstruction = `${opts.systemInstruction}\n${ONE_AI_IDENTITY_RULE}\n${ARABIC_STANDARD_RULES}\n${MSA_DIALECT_RULE}\nCHINESE SCRIPT RULE: Whenever writing Chinese explanations, feedback, or notes, strictly use Simplified Chinese (简体中文) only; never use Traditional Chinese.`;
  const jsonShapeHint = JSON.stringify(schemaToJsonHint(opts.responseSchema));
  const cacheKey = buildCacheKey(systemInstruction, opts.prompt, jsonShapeHint, opts.maxTokens);

  const isExplainLike =
    opts.cacheTtlMs !== undefined
      ? opts.cacheTtlMs > 0
      : /explain|suggestion|建议|讲解|解析|语法|例句|词义/i.test(opts.systemInstruction + opts.prompt) &&
        !/generate.*quiz|出题|随机|new exercise/i.test(opts.systemInstruction + opts.prompt);
  const effectiveTtlMs = opts.cacheTtlMs ?? (isExplainLike ? 10 * 60_000 : 0);

  if (effectiveTtlMs > 0) {
    const cached = getCached<T>(cacheKey);
    if (cached) return cached;
  }

  const existingFlight = inFlightMap.get(cacheKey);
  if (existingFlight) {
    return (await existingFlight) as T | null;
  }

  const run = (async (): Promise<T | null> => {
    const ai = getGeminiClient();
    const raceTimeoutMs = Math.min(timeoutMs, 11_000);

    const callGeminiModel = async (
      model: string,
      signal: AbortSignal,
      minimalThinking: boolean
    ): Promise<T | null> => {
      if (!ai || signal.aborted) return null;
      const runOnce = async (withThinking: boolean): Promise<T | null> => {
        const config: Record<string, any> = {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: opts.responseSchema,
          abortSignal: signal,
        };
        if (withThinking) {
          config.thinkingConfig = {
            thinkingLevel: minimalThinking ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
          };
        }
        if (opts.maxTokens) config.maxOutputTokens = opts.maxTokens;
        const result = await ai.models.generateContent({
          model,
          contents: opts.prompt,
          config,
        });
        return safeJsonParse<T>(result.text || '');
      };

      try {
        return await runOnce(true);
      } catch (err: any) {
        if (signal.aborted) return null;
        const msg = String(err?.message || err || '');
        if (/400|INVALID_ARGUMENT|thinking/i.test(msg)) {
          try {
            return await runOnce(false);
          } catch {
            return null;
          }
        }
        return null;
      }
    };

    const callFastRouter = async (excludeGemini: boolean): Promise<T | null> => {
      try {
        const r = await oneAiRouter.executeUnifiedTurn({
          requestId: `lang_intel_${Date.now()}_${randomBytes(2).toString('hex')}`,
          userId: null,
          subjectKey: 'language_intel',
          userTier: 'free',
          prompt: opts.prompt,
          messages: [
            {
              role: 'system',
              content: `${systemInstruction}\nReturn ONLY one valid compact JSON object with NO markdown fences and NO extra commentary, matching this exact schema shape:\n${jsonShapeHint}`,
            },
            { role: 'user', content: opts.prompt },
          ],
          mode: 'language-tutor',
          requiresStructuredOutput: false,
          excludeProviders: excludeGemini ? ['gemini'] : undefined,
          preferFastest: true,
          maxTokens: opts.maxTokens ?? 1600,
          stream: false,
        });
        if (r.success && r.content) {
          return safeJsonParse<T>(r.content);
        }
        return null;
      } catch {
        return null;
      }
    };

    const geminiController = new AbortController();
    const raceWinner = await new Promise<T | null>((resolve) => {
      let settled = false;
      let pending = 0;

      const finish = (val: T | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        geminiController.abort();
        resolve(val);
      };

      const hardTimer = setTimeout(() => finish(null), raceTimeoutMs);

      const launch = (task: Promise<T | null>) => {
        pending += 1;
        void task
          .then((res) => {
            if (settled) return;
            if (res && typeof res === 'object') {
              finish(res);
              return;
            }
            pending -= 1;
            if (pending <= 0) finish(null);
          })
          .catch(() => {
            if (settled) return;
            pending -= 1;
            if (pending <= 0) finish(null);
          });
      };

      if (ai) {
        launch(callGeminiModel('gemini-3.5-flash-lite', geminiController.signal, true));
      }
      launch(callFastRouter(Boolean(ai)));

      if (pending === 0) finish(null);
    });

    if (raceWinner) {
      const cleaned = scrubJsonStrings(raceWinner);
      if (effectiveTtlMs > 0) setCached(cacheKey, cleaned, effectiveTtlMs);
      return cleaned;
    }

    if (ai) {
      const fallbackCtrl = new AbortController();
      const fallbackTimer = setTimeout(() => fallbackCtrl.abort(), Math.max(8000, timeoutMs - 2000));
      try {
        const fb = await callGeminiModel('gemini-4-hydrogen', fallbackCtrl.signal, false);
        if (fb) {
          const cleaned = scrubJsonStrings(fb);
          if (effectiveTtlMs > 0) setCached(cacheKey, cleaned, effectiveTtlMs);
          return cleaned;
        }
      } finally {
        clearTimeout(fallbackTimer);
      }
    }

    const lastResort = await withTimeout(callFastRouter(false), 9000);
    if (lastResort) {
      const cleaned = scrubJsonStrings(lastResort);
      if (effectiveTtlMs > 0) setCached(cacheKey, cleaned, effectiveTtlMs);
      return cleaned;
    }
    return null;
  })();

  inFlightMap.set(cacheKey, run);
  try {
    return await run;
  } finally {
    inFlightMap.delete(cacheKey);
  }
}

export type AiFail = { ok: false; reason: string; messageZh: string };

export function aiUnavailable(): AiFail {
  return {
    ok: false,
    reason: 'ai_unavailable',
    messageZh: '学习导师这会儿有点忙，这次没生成出来，你再点一次试试。',
  };
}

export function invalidInput(messageZh: string): AiFail {
  return { ok: false, reason: 'invalid_input', messageZh };
}
