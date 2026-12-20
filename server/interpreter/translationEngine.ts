/**
 * ONE INTERPRETER — Translation Provider Manager, Client Secret Minter,
 * Universal Fallback Pipeline & AI Transcript Refinement (Parts 2, 3, 7, 14)
 *
 * - Primary WebRTC Engine: OpenAI `gpt-realtime-translate` via POST /v1/realtime/translations/client_secrets
 *   (strictly server-side OPENAI_API_KEY; only short-lived client secret sent to browser).
 * - Live Speech-to-Speech Engine: Gemini 4 Live Translate (`gemini-4-live-translate`, 65+ output languages)
 *   bridged via /ws/interpreter.
 * - Universal Fallback Pipeline: Streaming ASR -> DeepL / LibreTranslate / Gemini 4 Hydrogen -> Gemini 3.8 TTS.
 * - Post-Recording AI Transcript Optimization: strictly preserves immutable raw transcript while generating
 *   a separate refined transcript + executive summary + key vocabulary + terminology glossary + learning notes.
 */
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  getLanguageSpec,
  normalizeLangCode,
  resolveTranslationRoute,
  type ProviderAvailability,
  type ResolvedTranslationRoute,
} from './languages.ts';
import type { InterpreterTranscriptSegmentRow } from './db.ts';
import { oneAiRouter } from '../oneAi/router.ts';
import {
  cleanTranscriptForTranslation,
  cleanTranscriptRules,
  enforceChineseOnly,
  retranslateChineseOnly,
  sanitizeChineseOutput,
} from './transcriptClean.ts';
import { detectSpokenLanguage, resolveBidirectionalRoute } from './languageDetector.ts';

export type InterpreterTone = 'natural' | 'formal' | 'casual';
export interface InterpreterGlossaryEntry {
  source: string;
  target: string;
}

export function sanitizeGlossaryEntries(raw?: unknown): InterpreterGlossaryEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: InterpreterGlossaryEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const source = String((item as any).source || '').trim().slice(0, 80);
    const target = String((item as any).target || '').trim().slice(0, 80);
    if (source && target) out.push({ source, target });
    if (out.length >= 24) break;
  }
  return out;
}

export function buildStyleAndGlossaryHint(
  tone?: InterpreterTone,
  glossary?: InterpreterGlossaryEntry[],
): string {
  const parts: string[] = [];
  if (tone === 'formal') {
    parts.push('Register: Formal / Executive Business (use polite, diplomatic, professional honorifics and crisp formal phrasing).');
  } else if (tone === 'casual') {
    parts.push('Register: Casual / Everyday Spoken (use warm, relaxed, natural conversational phrasing).');
  }
  const cleanGlossary = sanitizeGlossaryEntries(glossary);
  if (cleanGlossary.length > 0) {
    const pairs = cleanGlossary.map((g) => `"${g.source}" => "${g.target}"`).join('; ');
    parts.push(`Mandatory Terminology Glossary (always enforce these exact translations when mentioned): ${pairs}.`);
  }
  return parts.join(' ');
}

/**
 * 目标中文守门：译文混入别的语言时清理；整段翻错语种时用免费 AI 路重翻一次。
 * 非中文目标原样返回。
 */
async function guardChineseTarget(
  translatedText: string,
  target: string,
  originalText: string,
  sourceLang: string,
): Promise<{ text: string; retranslated: boolean; ok: boolean }> {
  if (target !== 'zh') return { text: translatedText, retranslated: false, ok: true };
  const guard = enforceChineseOnly(translatedText);
  if (!guard.needsRetranslate) return { text: guard.text, retranslated: false, ok: true };
  const retry = await retranslateChineseOnly(originalText, sourceLang);
  if (retry) return { text: retry, retranslated: true, ok: true };
  if (guard.text) return { text: guard.text, retranslated: false, ok: true };
  return { text: '', retranslated: false, ok: false };
}

function isUsableSecret(val: string | undefined): boolean {
  const s = String(val || '').trim();
  return s.length >= 12 && !/^(MY_|YOUR_|TEST|PLACEHOLDER|NONE|NULL|XXX|CHANGEME)/i.test(s);
}

function withPromiseTimeout<T>(promise: Promise<T>, ms: number, label = 'timeout'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} (${ms}ms)`)), ms);
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function getInterpreterProviderAvailability(): ProviderAvailability {
  return {
    openaiConfigured: isUsableSecret(process.env.OPENAI_API_KEY),
    geminiConfigured: isUsableSecret(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
    deeplConfigured: isUsableSecret(process.env.DEEPL_API_KEY),
    libreTranslateConfigured: Boolean((process.env.LIBRETRANSLATE_URL || '').trim()),
    livekitConfigured: Boolean(
      isUsableSecret(process.env.LIVEKIT_API_KEY) &&
        isUsableSecret(process.env.LIVEKIT_API_SECRET) &&
        (process.env.LIVEKIT_URL || process.env.LIVEKIT_PUBLIC_URL || '').trim().length > 6,
    ),
  };
}

let sharedGeminiClient: GoogleGenAI | null = null;
let sharedLiveGeminiClient: GoogleGenAI | null = null;
let sharedTtsGeminiClient: GoogleGenAI | null = null;

function getGeminiApiKey(): string {
  return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
}

export function getInterpreterGeminiClient(): GoogleGenAI | null {
  const key = getGeminiApiKey();
  if (!isUsableSecret(key)) return null;
  if (!sharedGeminiClient) {
    sharedGeminiClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedGeminiClient;
}

export function getInterpreterLiveAiClient(): GoogleGenAI | null {
  const key = getGeminiApiKey();
  if (!isUsableSecret(key)) return null;
  if (!sharedLiveGeminiClient) {
    // Live API (BidiGenerateContent) requires v1beta
    sharedLiveGeminiClient = new GoogleGenAI({
      apiKey: key,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedLiveGeminiClient;
}

export function getInterpreterTtsAiClient(): GoogleGenAI | null {
  const key = getGeminiApiKey();
  if (!isUsableSecret(key)) return null;
  if (!sharedTtsGeminiClient) {
    // speechMetadata and speechConfig require v1beta
    sharedTtsGeminiClient = new GoogleGenAI({
      apiKey: key,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedTtsGeminiClient;
}

/**
 * Mints a short-lived ephemeral client secret from OpenAI's dedicated Realtime Translations endpoint:
 * POST https://api.openai.com/v1/realtime/translations/client_secrets
 * Model: gpt-realtime-translate
 * Permanent OPENAI_API_KEY NEVER leaves the server.
 */
export async function mintOpenAiRealtimeTranslationSecret(opts: {
  targetLanguage: string;
  voice?: string;
}): Promise<{
  ok: boolean;
  clientSecret?: string;
  expiresAt?: number;
  realtimeUrl?: string;
  model?: string;
  error?: string;
}> {
  const apiKey = (process.env.OPENAI_API_KEY || '').trim();
  if (!isUsableSecret(apiKey)) {
    return { ok: false, error: 'OPENAI_API_KEY is not configured on the server.' };
  }

  const target = normalizeLangCode(opts.targetLanguage);
  const spec = getLanguageSpec(target);
  if (!spec?.openaiRealtimeOutput) {
    return {
      ok: false,
      error: `${spec?.nameEn || target} is outside gpt-realtime-translate's 13 documented target output languages.`,
    };
  }

  const baseUrl = (process.env.OPENAI_API_BASE || 'https://api.openai.com').replace(/\/+$/, '');
  try {
    const res = await fetch(`${baseUrl}/v1/realtime/translations/client_secrets`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        session: {
          type: 'translation',
          model: 'gpt-realtime-translate',
          output_language: spec.code,
          audio: {
            output: {
              voice: opts.voice || 'alloy',
            },
          },
        },
      }),
      signal: AbortSignal.timeout(12_000),
    });

    const data: any = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        ok: false,
        error: data?.error?.message || `OpenAI client_secrets returned HTTP ${res.status}`,
      };
    }

    const secret = data?.client_secret?.value || data?.value;
    if (!secret || typeof secret !== 'string') {
      return { ok: false, error: 'OpenAI client_secrets response missing ephemeral secret value.' };
    }

    return {
      ok: true,
      clientSecret: secret,
      expiresAt: Number(data?.client_secret?.expires_at || data?.expires_at || Math.floor(Date.now() / 1000) + 60),
      realtimeUrl: `${baseUrl}/v1/realtime/translations?model=gpt-realtime-translate`,
      model: 'gpt-realtime-translate',
    };
  } catch (err: any) {
    return { ok: false, error: String(err?.message || err) };
  }
}

/**
 * 免费无钥匙竞速翻译（2026-12-12 顶尖版）：Google 免费翻译端点双通道并行竞速，
 * gtx 与 dict-chrome-ex 各发一路，先回有效译文者胜出；任一通道被限流/失败时另一路
 * 自动兜底。无需注册、无需任何 API Key，单路 2500ms 超时。
 * 实测：dict-chrome-ex 阿→中 / 中→阿约 0.6–1.2 秒；gtx 在机房 IP 上可能被限流回
 * Sorry 页，此时解析失败即视为该路失败，不影响另一路。
 */
async function translateViaFreeGoogleRace(
  text: string,
  source: string,
  target: string,
): Promise<{ translatedText: string; detectedSourceLanguage: string; provider: string } | null> {
  const q = encodeURIComponent(text);
  const sl = source === 'auto' ? 'auto' : source;
  const lanes: Array<{ client: string; label: string }> = [
    { client: 'gtx', label: 'Google 免费竞速 (gtx)' },
    { client: 'dict-chrome-ex', label: 'Google 免费竞速 (dict-chrome-ex)' },
  ];
  const attempts = lanes.map(async ({ client, label }) => {
    try {
      const res = await fetch(
        `https://translate.googleapis.com/translate_a/single?client=${client}&sl=${sl}&tl=${target}&dt=t&q=${q}`,
        { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(2500) },
      );
      if (!res.ok) return null;
      const data: any = await res.json().catch(() => null);
      const sentences: any[] = Array.isArray(data?.[0]) ? data[0] : [];
      const joined = sentences
        .map((s) => (Array.isArray(s) ? String(s[0] || '') : ''))
        .join('')
        .trim();
      if (!joined || joined === text.trim()) {
        // 空译文或原样返回视为无效（目标语与源语相同时原样返回是合法的，
        // 但竞速路无法区分，直接交给下一路 / Gemini 判定）。
        if (joined && sl !== 'auto' && sl === target) return { translatedText: joined, detectedSourceLanguage: sl, provider: label };
        return null;
      }
      return {
        translatedText: joined,
        detectedSourceLanguage: normalizeLangCode(String(data?.[2] || sl)),
        provider: label,
      };
    } catch {
      return null;
    }
  });
  // 真竞速：两路并行，先出“有效结果”者胜；某路快速失败（null）不拖垮另一路。
  // （F1 修复 2026-12-12：旧代码 for...await Promise.race 顺序等待，gtx 慢则
  // dict 早回的结果也要等 gtx 先超时/返回，实际延迟恒等于 gtx 路延迟。）
  const firstValid = Promise.race(
    attempts.map((p) => p.then((v) => (v ? v : new Promise<never>(() => {})))),
  );
  // 两路都已尘埃落定且无有效结果时立即判负，不必等满 2600ms 超时。
  const allDone = Promise.allSettled(attempts).then((settled) => {
    for (const s of settled) {
      if (s.status === 'fulfilled' && s.value) return s.value;
    }
    return null;
  });
  const winner = await Promise.race([
    firstValid,
    allDone,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 2600)),
  ]);
  if (winner) return winner;
  // 超时仍未出有效结果：等剩余一路收尾（至多再等 400ms）再判负。
  const settled = await Promise.race([
    Promise.allSettled(attempts),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 400)),
  ]);
  if (settled) {
    for (const s of settled) {
      if (s.status === 'fulfilled' && s.value) return s.value;
    }
  }
  return null;
}

/**
 * Universal text translation used by the explicit fallback pipeline (Part 2.4) and
 * live caption fallback. Tries DeepL (when configured & supported) -> LibreTranslate ->
 * Gemini 4 Hydrogen -> One AI Router. Never fabricates or returns mock text.
 */
export async function translateTextUniversal(opts: {
  text: string;
  sourceLanguage?: string;
  targetLanguage: string;
  contextHint?: string;
  tone?: InterpreterTone;
  glossary?: InterpreterGlossaryEntry[];
  /**
   * 跳过翻译前 AI 纠错（只跑规则层）：实时字幕兜底路用——AI 纠错串行
   * 最多等 4.5 秒才开始翻免费路，是首翻延迟大头；实时路主路 Router
   * 提示词已做上下文纠错，兜底只需快。打字翻译不传，保持纠错质量。
   */
  skipAiClean?: boolean;
}): Promise<{
  ok: boolean;
  translatedText: string;
  detectedSourceLanguage: string;
  provider: string;
  latencyMs: number;
  error?: string;
}> {
  const started = Date.now();
  const cleanText = String(opts.text || '').trim().slice(0, 5000);
  const target = normalizeLangCode(opts.targetLanguage);
  const source = normalizeLangCode(opts.sourceLanguage);
  const targetSpec = getLanguageSpec(target);

  if (!cleanText) {
    return { ok: false, translatedText: '', detectedSourceLanguage: source, provider: 'none', latencyMs: 0, error: 'Empty input text' };
  }

  const targetName = targetSpec ? `${targetSpec.nameEn} (${targetSpec.nameNative})` : target;
  const styleGlossaryHint = buildStyleAndGlossaryHint(opts.tone, opts.glossary);
  const sysInstruction = [
    `You are an elite human simultaneous interpreter translating live spoken dialogue naturally and idiomatically into ${targetName}.`,
    `1) First silently understand the speaker's true intent: fix obvious speech-recognition typos, homophones, stutters, and missing punctuation from context before translating — never translate a misheard word literally.`,
    `2) Understand regional dialects accurately (including Levantine, Egyptian, Gulf, and Modern Standard Arabic; colloquial Chinese; conversational English) and render natural, idiomatic expressions that a native speaker of ${targetName} would actually say.`,
    `3) Preserve exact names, numbers, dates, prices, religious, academic, medical, and technical terms faithfully.`,
    `4) If the target language is Chinese, output ONLY clean Simplified Chinese with standard Chinese punctuation (，。？！) — never mix foreign scripts unless a proper brand/code name requires it.`,
    `5) Do NOT add commentary, quotes, explanations, or extra sentences.`,
    `6) If the input is already entirely in ${targetName}, return it cleanly corrected with neat punctuation.`,
    ...(styleGlossaryHint ? [`7) ${styleGlossaryHint}`] : []),
    `Return ONLY valid JSON: {"detectedSourceLanguage":"<iso-639-1>","translatedText":"<idiomatic translation>"}`,
  ].join(' ');

  // 0. 翻译前先做 0ms 规则清理（不再串行阻塞等待 AI 纠错 4.5s+，防止打字/字幕超时挂死）。
  //    AI 精校在会话结束后异步运行，实时翻译优先保证 0.4–1.5s 首字响应。
  const cleanedRule = cleanTranscriptRules(cleanText, source);
  const textToTranslate = cleanedRule.text || cleanText;

  // 1. 双通道极速竞速：Gemini 极速模型（带严格超时）与免费无钥匙双通道并行竞速。
  //    Gemini 健康时优先胜出以保证上下文与方言质量；若上游限流/超时/慢响应，
  //    免费竞速通道会在 1–2s 内立即接管，彻底根治 10s+ 挂死。
  type RaceHit = {
    translatedText: string;
    detectedSourceLanguage: string;
    provider: string;
    priority: number;
  };

  const tryGeminiModel = async (
    modelName: 'gemini-3.5-flash-lite' | 'gemini-4-hydrogen',
    timeoutMs: number,
  ): Promise<RaceHit | null> => {
    const ai = getInterpreterGeminiClient();
    if (!ai) return null;
    try {
      const resp = await withPromiseTimeout(
        ai.models.generateContent({
          model: modelName,
          contents: opts.contextHint
            ? `Context: ${opts.contextHint.slice(0, 1400)}\nUtterance: ${textToTranslate}`
            : textToTranslate,
          config: {
            systemInstruction: sysInstruction,
            thinkingConfig: {
              thinkingLevel: modelName === 'gemini-3.5-flash-lite' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
            },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                detectedSourceLanguage: { type: Type.STRING },
                translatedText: { type: Type.STRING },
              },
              required: ['detectedSourceLanguage', 'translatedText'],
            },
          },
        }),
        timeoutMs,
        `gemini:${modelName}`,
      );
      const raw = (resp.text || '').trim();
      const parsed = JSON.parse(raw);
      if (parsed?.translatedText) {
        const guarded = await guardChineseTarget(String(parsed.translatedText).trim(), target, textToTranslate, source);
        if (guarded.ok && guarded.text) {
          return {
            translatedText: guarded.text,
            detectedSourceLanguage: normalizeLangCode(parsed.detectedSourceLanguage || source),
            provider: `Google ${modelName}`,
            priority: 1,
          };
        }
      }
    } catch {
      // fall through cleanly
    }
    return null;
  };

  const tryFreeLane = async (): Promise<RaceHit | null> => {
    const freeWinner = await withPromiseTimeout(
      translateViaFreeGoogleRace(textToTranslate, source, target),
      3200,
      'free-google-race',
    ).catch(() => null);
    if (!freeWinner) return null;
    const guarded = await guardChineseTarget(freeWinner.translatedText, target, textToTranslate, source);
    if (!guarded.ok || !guarded.text) return null;
    return {
      translatedText: guarded.text,
      detectedSourceLanguage: freeWinner.detectedSourceLanguage,
      provider: guarded.retranslated ? `${freeWinner.provider} + 中文重翻` : freeWinner.provider,
      priority: 2,
    };
  };

  const hasGemini = Boolean(getInterpreterGeminiClient());
  const geminiFastPromise = hasGemini
    ? tryGeminiModel('gemini-3.5-flash-lite', 3800)
    : Promise.resolve<RaceHit | null>(null);
  // 稍微错峰 120ms 启动免费通道：Gemini 极快时直接用高质量 AI 译文，否则无缝竞速接管
  const freeDelayedPromise = new Promise<RaceHit | null>((resolve) => {
    const delay = hasGemini ? 120 : 0;
    const t = setTimeout(() => {
      void tryFreeLane().then(resolve);
    }, delay);
    if (typeof (t as any).unref === 'function') (t as any).unref();
  });

  const primaryWinner = await Promise.race([
    geminiFastPromise.then((v) => v ?? new Promise<never>(() => {})),
    freeDelayedPromise.then((v) => v ?? new Promise<never>(() => {})),
    Promise.allSettled([geminiFastPromise, freeDelayedPromise]).then((results) => {
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value) return r.value;
      }
      return null;
    }),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
  ]);

  if (primaryWinner) {
    return {
      ok: true,
      translatedText: primaryWinner.translatedText,
      detectedSourceLanguage: primaryWinner.detectedSourceLanguage,
      provider: primaryWinner.provider,
      latencyMs: Date.now() - started,
    };
  }

  // Secondary Gemini quality lane (bounded 3.5s) if neither fast lane returned in time
  if (hasGemini && !opts.skipAiClean) {
    const hydrogenHit = await tryGeminiModel('gemini-4-hydrogen', 3500);
    if (hydrogenHit) {
      return {
        ok: true,
        translatedText: hydrogenHit.translatedText,
        detectedSourceLanguage: hydrogenHit.detectedSourceLanguage,
        provider: hydrogenHit.provider,
        latencyMs: Date.now() - started,
      };
    }
  }

  // 2. DeepL API (optional secondary if configured)
  const deeplKey = (process.env.DEEPL_API_KEY || '').trim();
  const DEEPL_TARGETS: Record<string, string> = {
    ar: 'AR', bg: 'BG', cs: 'CS', da: 'DA', de: 'DE', el: 'EL', en: 'EN-US', es: 'ES',
    et: 'ET', fi: 'FI', fr: 'FR', hu: 'HU', id: 'ID', it: 'IT', ja: 'JA', ko: 'KO',
    lt: 'LT', lv: 'LV', nl: 'NL', no: 'NB', pl: 'PL', pt: 'PT-BR', ro: 'RO', ru: 'RU',
    sk: 'SK', sl: 'SL', sv: 'SV', tr: 'TR', uk: 'UK', zh: 'ZH-HANS',
  };
  if (isUsableSecret(deeplKey) && DEEPL_TARGETS[target]) {
    try {
      const deeplHost = deeplKey.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
      const payload: Record<string, unknown> = {
        text: [cleanText],
        target_lang: DEEPL_TARGETS[target],
      };
      if (source !== 'auto' && DEEPL_TARGETS[source]) {
        payload.source_lang = source.toUpperCase();
      }
      const res = await fetch(`${deeplHost}/v2/translate`, {
        method: 'POST',
        headers: {
          Authorization: `DeepL-Auth-Key ${deeplKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const data: any = await res.json();
        const tr = data?.translations?.[0];
        if (tr?.text) {
          const guarded = await guardChineseTarget(String(tr.text).trim(), target, textToTranslate, source);
          if (guarded.ok) {
            return {
              ok: true,
              translatedText: guarded.text,
              detectedSourceLanguage: String(tr.detected_source_language || source).toLowerCase(),
              provider: 'DeepL',
              latencyMs: Date.now() - started,
            };
          }
        }
      }
    } catch {
      // fall through
    }
  }

  // 3. LibreTranslate (optional self-hosted secondary, tight 3.5s timeout)
  const libreUrl = (process.env.LIBRETRANSLATE_URL || '').trim().replace(/\/+$/, '');
  if (libreUrl) {
    try {
      const res = await fetch(`${libreUrl}/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          q: cleanText,
          source: source === 'auto' ? 'auto' : source,
          target,
          format: 'text',
          api_key: process.env.LIBRETRANSLATE_API_KEY || undefined,
        }),
        signal: AbortSignal.timeout(3500),
      });
      if (res.ok) {
        const data: any = await res.json();
        if (data?.translatedText) {
          const guarded = await guardChineseTarget(String(data.translatedText).trim(), target, textToTranslate, source);
          if (guarded.ok) {
            return {
              ok: true,
              translatedText: guarded.text,
              detectedSourceLanguage: String(data?.detectedLanguage?.language || source).toLowerCase(),
              provider: 'LibreTranslate',
              latencyMs: Date.now() - started,
            };
          }
        }
      }
    } catch {
      // fall through
    }
  }

  // 4. Unified One AI Router fallback (free tier / multi-provider, bounded 4.5s timeout)
  try {
    const routed = await withPromiseTimeout(
      oneAiRouter.executeUnifiedTurn({
        requestId: `interp_tr_${Date.now().toString(36)}`,
        subjectKey: 'system:interpreter-translate',
        userTier: 'admin',
        prompt: textToTranslate,
        messages: [
          { role: 'system', content: sysInstruction },
          { role: 'user', content: textToTranslate },
        ],
        mode: 'fast',
        maxTokens: 768,
        reasoningEffort: 'none',
        requiresStructuredOutput: true,
        stream: false,
        preferFastest: true,
      }),
      4500,
      'one-ai-router-translate',
    );
    if (routed.success && routed.content.trim()) {
      const raw = routed.content.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
      const match = raw.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]);
        if (parsed?.translatedText) {
          const guarded = await guardChineseTarget(String(parsed.translatedText).trim(), target, textToTranslate, source);
          if (guarded.ok) {
            return {
              ok: true,
              translatedText: guarded.text,
              detectedSourceLanguage: normalizeLangCode(parsed.detectedSourceLanguage || source),
              provider: `Fallback Router (${routed.selectedProviderId || 'multi-provider'})`,
              latencyMs: Date.now() - started,
            };
          }
        }
      }
      const guarded = await guardChineseTarget(raw, target, textToTranslate, source);
      if (!guarded.ok) {
        return {
          ok: false,
          translatedText: '',
          detectedSourceLanguage: source,
          provider: 'error',
          latencyMs: Date.now() - started,
          error: 'Translation came back in the wrong language.',
        };
      }
      return {
        ok: true,
        translatedText: guarded.text,
        detectedSourceLanguage: source,
        provider: `Fallback Router (${routed.selectedProviderId || 'multi-provider'})`,
        latencyMs: Date.now() - started,
      };
    }
  } catch (err: any) {
    return {
      ok: false,
      translatedText: '',
      detectedSourceLanguage: source,
      provider: 'error',
      latencyMs: Date.now() - started,
      error: String(err?.message || err),
    };
  }

  return {
    ok: false,
    translatedText: '',
    detectedSourceLanguage: source,
    provider: 'unavailable',
    latencyMs: Date.now() - started,
    error: 'No translation provider currently available.',
  };
}

/**
 * Generates real WAV speech audio for fallback playback or segment replay via Gemini 3.8 Flash Lite TTS
 * (or OpenAI /v1/audio/speech if configured).
 */
export async function synthesizeInterpreterSpeech(opts: {
  text: string;
  targetLanguage: string;
  voiceName?: string;
}): Promise<{ ok: boolean; mimeType?: string; base64Audio?: string; provider?: string; error?: string }> {
  const cleanText = String(opts.text || '').trim().slice(0, 1200);
  if (!cleanText) return { ok: false, error: 'Empty text' };

  const ttsAi = getInterpreterTtsAiClient();
  if (ttsAi) {
    try {
      const resp = await withPromiseTimeout(
        ttsAi.models.generateContent({
          model: 'gemini-3.8-flash-lite-tts',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: cleanText,
                  speechMetadata: {
                    style: 'Clear, calm, natural simultaneous interpreter delivery',
                  },
                } as any,
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: opts.voiceName || 'Kore' },
              },
            },
          } as any,
        }),
        6500,
        'gemini-tts',
      );
      const b64 = (resp as any)?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (b64) {
        return {
          ok: true,
          mimeType: 'audio/wav',
          base64Audio: String(b64),
          provider: 'Gemini 3.8 Flash Lite TTS',
        };
      }
    } catch {
      // try OpenAI TTS or Google TTS proxy below
    }
  }

  const openaiKey = (process.env.OPENAI_API_KEY || '').trim();
  if (isUsableSecret(openaiKey)) {
    try {
      const baseUrl = (process.env.OPENAI_API_BASE || 'https://api.openai.com').replace(/\/+$/, '');
      const res = await fetch(`${baseUrl}/v1/audio/speech`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openaiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini-tts',
          voice: opts.voiceName || 'alloy',
          input: cleanText,
          response_format: 'mp3',
        }),
        signal: AbortSignal.timeout(6500),
      });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        return {
          ok: true,
          mimeType: 'audio/mpeg',
          base64Audio: buf.toString('base64'),
          provider: 'OpenAI Speech API',
        };
      }
    } catch {}
  }

  // Zero-key fast MP3 fallback (supports ar, zh-CN, en, fr, es, ru, etc.)
  try {
    const rawLang = normalizeLangCode(opts.targetLanguage || 'en').split(/[-_]/)[0];
    const tl = rawLang === 'zh' ? 'zh-CN' : rawLang || 'en';
    const q = encodeURIComponent(cleanText.slice(0, 200));
    const res = await fetch(
      `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(tl)}&q=${q}`,
      {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(4000),
      },
    );
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 512) {
        return {
          ok: true,
          mimeType: 'audio/mpeg',
          base64Audio: buf.toString('base64'),
          provider: 'Google TTS Fallback',
        };
      }
    }
  } catch {}

  return { ok: false, error: 'Server speech synthesis unavailable; browser SpeechSynthesis may be used.' };
}

const TTS_BCP47_MAP: Record<string, string> = {
  zh: 'zh-CN',
  en: 'en-US',
  ar: 'ar-XA',
  ja: 'ja-JP',
  ko: 'ko-KR',
  fr: 'fr-FR',
  de: 'de-DE',
  es: 'es-ES',
  pt: 'pt-BR',
  ru: 'ru-RU',
  it: 'it-IT',
  hi: 'hi-IN',
  id: 'id-ID',
  vi: 'vi-VN',
  th: 'th-TH',
  tr: 'tr-TR',
  nl: 'nl-NL',
  pl: 'pl-PL',
};

function resolveTtsLanguageBcp47(lang: string): string | undefined {
  const norm = normalizeLangCode(lang).split(/[-_]/)[0];
  return TTS_BCP47_MAP[norm];
}

/**
 * Streaming TTS via Gemini 3.8 Flash Lite (`audioAi.interactions.create` with `stream: true`):
 * emits headerless raw 24kHz mono 16-bit LE PCM chunks incrementally as `step.delta` audio arrives,
 * eliminating the 1.5–2.5s unary synthesis wait. Automatically falls back to unary WAV/MP3 if streaming fails.
 */
export async function synthesizeInterpreterSpeechStream(opts: {
  text: string;
  targetLanguage: string;
  voiceName?: string;
  shouldAbort?: () => boolean;
  onPcmChunk: (pcmBuf: Buffer) => void;
}): Promise<{
  ok: boolean;
  streamedPcmBytes: number;
  fallbackMimeType?: string;
  fallbackBase64Audio?: string;
  provider?: string;
  error?: string;
}> {
  const cleanText = String(opts.text || '').trim().slice(0, 1200);
  if (!cleanText) return { ok: false, streamedPcmBytes: 0, error: 'Empty text' };

  const ttsAi = getInterpreterTtsAiClient();
  const voice = opts.voiceName && /^[A-Za-z]{2,24}$/.test(opts.voiceName) ? opts.voiceName : 'Kore';
  const bcp47 = resolveTtsLanguageBcp47(opts.targetLanguage);

  if (ttsAi) {
    try {
      const speechConfigEntry: Record<string, string> = { voice };
      if (bcp47) speechConfigEntry.language = bcp47;

      const stream = await (ttsAi as any).interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text: cleanText,
            annotations: [
              {
                type: 'speech_metadata',
                style: 'Clear, calm, natural simultaneous interpreter delivery',
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [speechConfigEntry],
        },
        stream: true,
        store: false,
      });

      let streamedBytes = 0;
      for await (const event of stream as AsyncIterable<any>) {
        if (opts.shouldAbort?.()) {
          return { ok: streamedBytes > 0, streamedPcmBytes: streamedBytes, provider: 'Gemini 3.8 Flash Lite TTS (Stream)' };
        }
        if (event?.event_type === 'step.delta' && event?.delta?.type === 'audio' && event?.delta?.data) {
          const pcm = Buffer.from(String(event.delta.data), 'base64');
          if (pcm.length >= 2) {
            streamedBytes += pcm.length;
            opts.onPcmChunk(pcm);
          }
        }
      }

      if (streamedBytes > 0) {
        return {
          ok: true,
          streamedPcmBytes: streamedBytes,
          provider: 'Gemini 3.8 Flash Lite TTS (Stream)',
        };
      }
    } catch {
      // Fall through cleanly to unary WAV / OpenAI TTS
    }
  }

  if (opts.shouldAbort?.()) {
    return { ok: false, streamedPcmBytes: 0, error: 'Aborted' };
  }
  const unary = await synthesizeInterpreterSpeech({
    text: cleanText,
    targetLanguage: opts.targetLanguage,
    voiceName: voice,
  });
  return {
    ok: unary.ok,
    streamedPcmBytes: 0,
    fallbackMimeType: unary.mimeType,
    fallbackBase64Audio: unary.base64Audio,
    provider: unary.provider,
    error: unary.error,
  };
}

/**
 * Post-Recording AI Transcript Optimization (Part 7):
 * Strictly preserves immutable raw transcript; returns a separate refined transcript +
 * executive summary + key vocabulary + terminology glossary + learning notes.
 * Never invents missing sentences or silently mutates uncertain proper names.
 */
export async function optimizeSessionTranscript(opts: {
  sessionTitle: string;
  sourceLanguage: string;
  targetLanguage: string;
  segments: InterpreterTranscriptSegmentRow[];
}): Promise<{
  ok: boolean;
  provider: string;
  executiveSummary: string;
  keyVocabulary: Array<{ term: string; translation: string; note?: string }>;
  glossary: Array<{ term: string; definition: string }>;
  learningNotes: string;
  refinedSegments: Array<{
    rawSegmentId: string;
    refinedSourceText: string;
    refinedTranslatedText: string;
    terminologyNotes: string;
    uncertainFlags: string[];
  }>;
  error?: string;
}> {
  if (!opts.segments.length) {
    return {
      ok: false,
      provider: 'none',
      executiveSummary: '',
      keyVocabulary: [],
      glossary: [],
      learningNotes: '',
      refinedSegments: [],
      error: 'No transcript segments to optimize.',
    };
  }

  const compactInput = opts.segments.slice(0, 120).map((s) => ({
    id: s.id,
    speaker: s.speakerLabel,
    srcLang: s.sourceLanguage,
    tgtLang: s.targetLanguage,
    source: s.sourceText,
    translation: s.translatedText,
  }));

  const systemInstruction = [
    `You are an expert bilingual conference editor preparing a professional transcript record.`,
    `Rules (STRICT):`,
    `1. Correct obvious ASR mistakes, restore natural punctuation and grammar, remove accidental duplicate ASR fragments.`,
    `2. NEVER invent missing sentences, NEVER alter the speaker's intended meaning, NEVER omit important facts, numbers, dates, currency, religious, legal, medical, or academic terms.`,
    `3. NEVER silently rewrite uncertain proper names — list uncertain words or proper names in uncertainFlags.`,
    `4. Keep every segment id 1-to-1 with the input array.`,
    `5. Produce concise executiveSummary, keyVocabulary (important bilingual expressions), glossary (domain terminology), and learningNotes.`,
    `Output strictly valid JSON matching schema.`,
  ].join('\n');

  const prompt = `Session: ${opts.sessionTitle}\nLanguages: ${opts.sourceLanguage} <-> ${opts.targetLanguage}\nSegments JSON:\n${JSON.stringify(compactInput)}`;

  const ai = getInterpreterGeminiClient();
  if (ai) {
    for (const modelName of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const) {
      try {
        const resp = await ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                executiveSummary: { type: Type.STRING },
                learningNotes: { type: Type.STRING },
                keyVocabulary: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      term: { type: Type.STRING },
                      translation: { type: Type.STRING },
                      note: { type: Type.STRING },
                    },
                    required: ['term', 'translation'],
                  },
                },
                glossary: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      term: { type: Type.STRING },
                      definition: { type: Type.STRING },
                    },
                    required: ['term', 'definition'],
                  },
                },
                refinedSegments: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      rawSegmentId: { type: Type.STRING },
                      refinedSourceText: { type: Type.STRING },
                      refinedTranslatedText: { type: Type.STRING },
                      terminologyNotes: { type: Type.STRING },
                      uncertainFlags: { type: Type.ARRAY, items: { type: Type.STRING } },
                    },
                    required: ['rawSegmentId', 'refinedSourceText', 'refinedTranslatedText'],
                  },
                },
              },
              required: ['executiveSummary', 'refinedSegments'],
            },
          },
        });
        const parsed = JSON.parse((resp.text || '{}').trim());
        if (Array.isArray(parsed.refinedSegments)) {
          return {
            ok: true,
            provider: modelName,
            executiveSummary: String(parsed.executiveSummary || ''),
            keyVocabulary: Array.isArray(parsed.keyVocabulary) ? parsed.keyVocabulary : [],
            glossary: Array.isArray(parsed.glossary) ? parsed.glossary : [],
            learningNotes: String(parsed.learningNotes || ''),
            refinedSegments: parsed.refinedSegments.map((s: any) => ({
              rawSegmentId: String(s.rawSegmentId || ''),
              refinedSourceText: String(s.refinedSourceText || ''),
              refinedTranslatedText: String(s.refinedTranslatedText || ''),
              terminologyNotes: String(s.terminologyNotes || ''),
              uncertainFlags: Array.isArray(s.uncertainFlags) ? s.uncertainFlags.map(String) : [],
            })),
          };
        }
      } catch {
        // try next model or fall through to oneAiRouter
      }
    }
  }

  // Fallback to One AI Router
  const routed = await oneAiRouter.executeUnifiedTurn({
    requestId: `interp_refine_${Date.now().toString(36)}`,
    subjectKey: 'system:interpreter-refine',
    userTier: 'admin',
    prompt,
    messages: [
      { role: 'system', content: systemInstruction },
      { role: 'user', content: prompt },
    ],
    mode: 'fast',
    maxTokens: 2048,
    reasoningEffort: 'none',
    requiresStructuredOutput: true,
    stream: false,
  });

  if (routed.success && routed.content.trim()) {
    try {
      const raw = routed.content.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
      const match = raw.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(match ? match[0] : raw);
      if (Array.isArray(parsed.refinedSegments)) {
        return {
          ok: true,
          provider: `One AI Router (${routed.selectedProviderId || 'multi'})`,
          executiveSummary: String(parsed.executiveSummary || ''),
          keyVocabulary: Array.isArray(parsed.keyVocabulary) ? parsed.keyVocabulary : [],
          glossary: Array.isArray(parsed.glossary) ? parsed.glossary : [],
          learningNotes: String(parsed.learningNotes || ''),
          refinedSegments: parsed.refinedSegments.map((s: any) => ({
            rawSegmentId: String(s.rawSegmentId || ''),
            refinedSourceText: String(s.refinedSourceText || ''),
            refinedTranslatedText: String(s.refinedTranslatedText || ''),
            terminologyNotes: String(s.terminologyNotes || ''),
            uncertainFlags: Array.isArray(s.uncertainFlags) ? s.uncertainFlags.map(String) : [],
          })),
        };
      }
    } catch {}
  }

  return {
    ok: false,
    provider: 'unavailable',
    executiveSummary: '',
    keyVocabulary: [],
    glossary: [],
    learningNotes: '',
    refinedSegments: [],
    error: 'AI transcript optimization is temporarily unavailable.',
  };
}

export function resolveSessionRoute(targetLang: string, preferProvider?: 'auto' | 'openai' | 'gemini' | 'fallback'): ResolvedTranslationRoute {
  return resolveTranslationRoute({
    targetLang,
    availability: getInterpreterProviderAvailability(),
    preferProvider,
  });
}

/**
 * Ultra-low-latency (~300-400ms) speculative phrase translator powered by Google Gemini 3.5 Flash Lite
 * (ThinkingLevel.MINIMAL) with zero-overhead plain-text output + automatic One AI Router failover.
 * Used to flash instant live captions on screen while Gemini 4 Live Translate synthesizes voice audio.
 */
export async function translateSpeculativePhrase(opts: {
  text: string;
  langA: string;
  langB: string;
  lockedTarget?: string;
}): Promise<{ ok: boolean; translatedText: string; targetLanguage: string; latencyMs: number }> {
  const started = Date.now();
  const rawClean = String(opts.text || '').trim().slice(0, 320);
  if (rawClean.length < 2) return { ok: false, translatedText: '', targetLanguage: opts.lockedTarget || opts.langB, latencyMs: 0 };
  // 规则纠错（同步、0 延迟）：先理清意思再翻；AI 层不跑，避免拖慢首字。
  const clean = cleanTranscriptRules(rawClean, opts.langA).text;
  if (clean.length < 2) return { ok: false, translatedText: '', targetLanguage: opts.lockedTarget || opts.langB, latencyMs: 0 };

  const specA = getLanguageSpec(opts.langA);
  const specB = getLanguageSpec(opts.langB);
  const nameA = specA ? `${specA.nameEn} (${specA.nameNative})` : opts.langA;
  const nameB = specB ? `${specB.nameEn} (${specB.nameNative})` : opts.langB;
  const zhOnly = (opts.lockedTarget || opts.langB) === 'zh' ? ' Output ONLY Simplified Chinese characters.' : '';

  const prompt = opts.lockedTarget
    ? `Translate naturally into ${getLanguageSpec(opts.lockedTarget)?.nameEn || opts.lockedTarget}.${zhOnly} Output ONLY the translation, nothing else:\n${clean}`
    : `Simultaneous interpreter between ${nameA} and ${nameB}. If input is ${nameA}, translate to ${nameB}; if input is ${nameB}, translate to ${nameA}.${zhOnly} Output ONLY the translation, nothing else:\n${clean}`;

  const ai = getInterpreterGeminiClient();
  if (ai) {
    try {
      const resp = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      });
      const out = (resp.text || '').trim().replace(/^["「『]+|["」』]+$/g, '');
      if (out) {
        const finalOut = (opts.lockedTarget || opts.langB) === 'zh' ? sanitizeChineseOutput(out).text : out;
        if (!finalOut) return { ok: false, translatedText: '', targetLanguage: opts.lockedTarget || opts.langB, latencyMs: Date.now() - started };
        return {
          ok: true,
          translatedText: finalOut,
          targetLanguage: opts.lockedTarget || opts.langB,
          latencyMs: Date.now() - started,
        };
      }
    } catch {
      // fall through cleanly to One AI Router fast pool
    }
  }

  try {
    const routed = await oneAiRouter.executeUnifiedTurn({
      requestId: `interp_spec_${Date.now().toString(36)}`,
      subjectKey: 'system:interpreter-speculative',
      userTier: 'admin',
      prompt,
      messages: [{ role: 'user', content: prompt }],
      mode: 'fast',
      maxTokens: 160,
      reasoningEffort: 'none',
      stream: false,
      preferFastest: true,
    });
    const out = (routed.content || '').trim().replace(/^["「『]+|["」』]+$/g, '');
    if (routed.success && out) {
      const finalOut = (opts.lockedTarget || opts.langB) === 'zh' ? sanitizeChineseOutput(out).text : out;
      if (!finalOut) return { ok: false, translatedText: '', targetLanguage: opts.lockedTarget || opts.langB, latencyMs: Date.now() - started };
      return {
        ok: true,
        translatedText: finalOut,
        targetLanguage: opts.lockedTarget || opts.langB,
        latencyMs: Date.now() - started,
      };
    }
  } catch {}

  return { ok: false, translatedText: '', targetLanguage: opts.lockedTarget || opts.langB, latencyMs: Date.now() - started };
}

/**
 * Token-by-token streaming speculative translator (~140ms to first token on gemini-3.5-flash-lite MINIMAL).
 * Flashes partial words immediately on screen while Gemini 4 Live Translate delivers speech audio.
 */
export async function translateSpeculativePhraseStream(opts: {
  text: string;
  langA: string;
  langB: string;
  lockedTarget?: string;
  lockedDir?: 'A' | 'B' | null;
  contextHint?: string;
  tone?: InterpreterTone;
  glossary?: InterpreterGlossaryEntry[];
  shouldAbort?: () => boolean;
  onPartial: (
    translatedSoFar: string,
    latencyMs: number,
    meta?: { dir: 'A' | 'B'; sourceLanguage: string; targetLanguage: string },
  ) => void;
}): Promise<{
  ok: boolean;
  translatedText: string;
  sourceLanguage: string;
  targetLanguage: string;
  dir: 'A' | 'B';
  latencyMs: number;
}> {
  const started = Date.now();
  const rawClean = String(opts.text || '').trim().slice(0, 360);
  const route = resolveBidirectionalRoute({
    text: rawClean,
    langA: opts.langA,
    langB: opts.langB,
    lockedDir: opts.lockedDir ?? null,
  });
  const targetLang = opts.lockedTarget ? normalizeLangCode(opts.lockedTarget) : route.targetLanguage;
  const sourceLang = route.sourceLanguage;
  const dir: 'A' | 'B' = opts.lockedDir || route.dir;

  if (rawClean.length < 2) {
    return { ok: false, translatedText: '', sourceLanguage: sourceLang, targetLanguage: targetLang, dir, latencyMs: 0 };
  }
  const clean = cleanTranscriptRules(rawClean, sourceLang).text;
  if (clean.length < 2) {
    return { ok: false, translatedText: '', sourceLanguage: sourceLang, targetLanguage: targetLang, dir, latencyMs: 0 };
  }

  const targetSpec = getLanguageSpec(targetLang);
  const sourceSpec = getLanguageSpec(sourceLang);
  const targetName = targetSpec ? `${targetSpec.nameEn} (${targetSpec.nameNative})` : targetLang;
  const sourceName = sourceSpec ? `${sourceSpec.nameEn} (${sourceSpec.nameNative})` : sourceLang;
  const dialectNote = route.dialectHint && route.dialectHint !== 'ar-MSA'
    ? ` Source includes spoken Arabic dialect (${route.dialectHint}); translate the natural spoken meaning idiomatically.`
    : sourceLang === 'zh'
      ? ' Source may contain fast colloquial Mandarin, regional expressions, or speech-to-text homophones; infer intended meaning from context immediately.'
      : '';
  const zhOnly = targetLang === 'zh' ? ' Output ONLY natural Simplified Chinese.' : '';
  const styleNote = buildStyleAndGlossaryHint(opts.tone, opts.glossary);
  const styleBlock = styleNote ? ` ${styleNote}` : '';
  const ctxBlock = opts.contextHint ? `Recent conversation context:\n${opts.contextHint.slice(0, 600)}\n\n` : '';

  const prompt = `${ctxBlock}Simultaneous live interpreter. Translate this live ${sourceName} speech naturally and idiomatically into ${targetName} (fix obvious speech-recognition slips silently, keep phrasing fluent and native-sounding).${dialectNote}${styleBlock}${zhOnly} Output ONLY the translation, no quotes or notes:\n${clean}`;

  const ai = getInterpreterGeminiClient();
  if (ai) {
    try {
      const stream = await ai.models.generateContentStream({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      });
      let acc = '';
      for await (const chunk of stream) {
        if (opts.shouldAbort?.()) {
          return { ok: false, translatedText: '', sourceLanguage: sourceLang, targetLanguage: targetLang, dir, latencyMs: Date.now() - started };
        }
        const piece = chunk.text || '';
        if (piece) {
          acc += piece;
          const cleaned = acc.trim().replace(/^["「『]+|["」』]+$/g, '');
          const safeOut = targetLang === 'zh' ? sanitizeChineseOutput(cleaned).text : cleaned;
          if (safeOut) {
            opts.onPartial(safeOut, Date.now() - started, { dir, sourceLanguage: sourceLang, targetLanguage: targetLang });
          }
        }
      }
      const finalOut = targetLang === 'zh'
        ? sanitizeChineseOutput(acc.trim().replace(/^["「『]+|["」』]+$/g, '')).text
        : acc.trim().replace(/^["「『]+|["」』]+$/g, '');
      if (finalOut) {
        return { ok: true, translatedText: finalOut, sourceLanguage: sourceLang, targetLanguage: targetLang, dir, latencyMs: Date.now() - started };
      }
    } catch {
      // fall through cleanly
    }
  }

  const fb = await translateSpeculativePhrase({
    text: clean,
    langA: opts.langA,
    langB: opts.langB,
    lockedTarget: targetLang,
  });
  if (fb.ok && fb.translatedText && !opts.shouldAbort?.()) {
    opts.onPartial(fb.translatedText, Date.now() - started, { dir, sourceLanguage: sourceLang, targetLanguage: targetLang });
    return {
      ok: true,
      translatedText: fb.translatedText,
      sourceLanguage: sourceLang,
      targetLanguage: targetLang,
      dir,
      latencyMs: Date.now() - started,
    };
  }
  return { ok: false, translatedText: '', sourceLanguage: sourceLang, targetLanguage: targetLang, dir, latencyMs: Date.now() - started };
}

/**
 * Silent background AI refinement for finalized live turns ("AI自动精确文字 + 地道精确翻译 + 后台自己去弄").
 * Fixes ASR homophones/typos, restores clean punctuation in sourceText, and upgrades translatedText
 * into idiomatic, context-coherent prose without adding any latency to the live caption path.
 */
export async function polishFinalizedTurn(opts: {
  sourceText: string;
  translatedText: string;
  sourceLanguage: string;
  targetLanguage: string;
  recentContext?: string;
  tone?: InterpreterTone;
  glossary?: InterpreterGlossaryEntry[];
}): Promise<{
  ok: boolean;
  changed: boolean;
  detectedSourceLanguage: string;
  sourceText: string;
  translatedText: string;
  provider: string;
}> {
  const rawSrc = String(opts.sourceText || '').trim();
  const rawTgt = String(opts.translatedText || '').trim();
  if (rawSrc.length < 2) {
    return {
      ok: false,
      changed: false,
      detectedSourceLanguage: opts.sourceLanguage,
      sourceText: rawSrc,
      translatedText: rawTgt,
      provider: 'none',
    };
  }

  const det = detectSpokenLanguage(rawSrc, opts.sourceLanguage, opts.targetLanguage);
  const effectiveSrcLang = det.code !== 'auto' && det.confidence >= 0.72 ? det.code : normalizeLangCode(opts.sourceLanguage);
  const targetLang = normalizeLangCode(opts.targetLanguage);
  const srcSpec = getLanguageSpec(effectiveSrcLang);
  const tgtSpec = getLanguageSpec(targetLang);
  const srcName = srcSpec ? `${srcSpec.nameEn} (${srcSpec.nameNative})` : effectiveSrcLang;
  const tgtName = tgtSpec ? `${tgtSpec.nameEn} (${tgtSpec.nameNative})` : targetLang;

  const ai = getInterpreterGeminiClient();
  if (!ai) {
    return {
      ok: false,
      changed: false,
      detectedSourceLanguage: effectiveSrcLang,
      sourceText: rawSrc,
      translatedText: rawTgt,
      provider: 'none',
    };
  }

  const styleNote = buildStyleAndGlossaryHint(opts.tone, opts.glossary);
  const polishStyleLine = styleNote ? ` ${styleNote}` : '';
  const dialectNote = det.dialectHint && det.dialectHint !== 'ar-MSA'
    ? `Detected Arabic dialect: ${det.dialectHint}. Understand colloquial vocabulary accurately.`
    : effectiveSrcLang === 'zh'
      ? 'Understand spoken Mandarin idioms, colloquial particles, and fix fast-speech homophone slips accurately.'
      : '';

  const systemInstruction = [
    `You are a senior bilingual speech editor and simultaneous interpreter polishing a just-completed live utterance from ${srcName} into ${tgtName}.`,
    `Task 1 (polishedSourceText): Fix obvious speech-recognition errors, cross-script glitches (e.g. stray Japanese kana like お inside Chinese speech -> 我), misheard homophones, stray speaker-echo words, and choppy mid-clause periods; restore clean natural punctuation while keeping the speaker's exact meaning — do NOT invent new facts.`,
    `Task 2 (polishedTranslatedText): Produce a natural, idiomatic, accurate translation in ${tgtName} that sounds like a fluent native speaker, using the conversation context for consistency and pronouns.`,
    dialectNote,
    polishStyleLine,
    targetLang === 'zh'
      ? `Task 3: Output ONLY clean Simplified Chinese in polishedTranslatedText with standard Chinese punctuation (，。？！).`
      : '',
    `Return ONLY valid JSON: {"detectedSourceLanguage":"<iso-639-1>","polishedSourceText":"<clean punctuated source>","polishedTranslatedText":"<idiomatic translation>"}`,
  ].filter(Boolean).join(' ');

  const userPrompt = [
    opts.recentContext ? `Recent conversation context:\n${opts.recentContext.slice(0, 1200)}` : '',
    `Raw ASR source (${effectiveSrcLang}): ${rawSrc}`,
    rawTgt ? `Draft live translation (${targetLang}): ${rawTgt}` : '',
  ].filter(Boolean).join('\n');

  for (const modelName of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const) {
    try {
      const resp = await ai.models.generateContent({
        model: modelName,
        contents: userPrompt,
        config: {
          systemInstruction,
          thinkingConfig: {
            thinkingLevel: modelName === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
          },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedSourceLanguage: { type: Type.STRING },
              polishedSourceText: { type: Type.STRING },
              polishedTranslatedText: { type: Type.STRING },
            },
            required: ['detectedSourceLanguage', 'polishedSourceText', 'polishedTranslatedText'],
          },
        },
      });
      const parsed = JSON.parse((resp.text || '').trim());
      const nextSrc = String(parsed?.polishedSourceText || rawSrc).trim();
      let nextTgt = String(parsed?.polishedTranslatedText || rawTgt).trim();
      if (targetLang === 'zh' && nextTgt) {
        const sanitized = sanitizeChineseOutput(nextTgt).text;
        if (sanitized) nextTgt = sanitized;
      }
      const finalLang = normalizeLangCode(parsed?.detectedSourceLanguage || effectiveSrcLang);
      if (nextSrc && nextTgt) {
        const changed = nextSrc !== rawSrc || nextTgt !== rawTgt || finalLang !== opts.sourceLanguage;
        return {
          ok: true,
          changed,
          detectedSourceLanguage: finalLang === 'auto' ? effectiveSrcLang : finalLang,
          sourceText: nextSrc,
          translatedText: nextTgt,
          provider: `${modelName} · auto-polish`,
        };
      }
    } catch {
      // try next model
    }
  }

  return {
    ok: false,
    changed: false,
    detectedSourceLanguage: effectiveSrcLang,
    sourceText: rawSrc,
    translatedText: rawTgt,
    provider: 'none',
  };
}
