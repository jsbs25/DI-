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
import { getGeminiApiKey as getUnifiedGeminiApiKey } from '../geminiClient.ts';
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
import { normalizeChineseScript, toSimplifiedChinese } from './chineseScript.ts';
import { detectSpokenLanguage, resolveBidirectionalRoute } from './languageDetector.ts';
import { synthesizeGentleSpeechAudio } from '../ai/neuralGentleTts.ts';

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
let cachedInterpreterGeminiKey = '';

function getGeminiApiKey(): string {
  return String(getUnifiedGeminiApiKey() || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
}

function syncCachedGeminiKey(key: string): void {
  if (key !== cachedInterpreterGeminiKey) {
    cachedInterpreterGeminiKey = key;
    sharedGeminiClient = null;
    sharedLiveGeminiClient = null;
    sharedTtsGeminiClient = null;
  }
}

export function getInterpreterGeminiClient(): GoogleGenAI | null {
  const key = getGeminiApiKey();
  if (!isUsableSecret(key)) return null;
  syncCachedGeminiKey(key);
  if (!sharedGeminiClient) {
    const isVertex = key.startsWith('AQ.');
    sharedGeminiClient = new GoogleGenAI(
      isVertex
        ? { vertexai: true, apiKey: key, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } }
        : { apiKey: key, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } },
    );
  }
  return sharedGeminiClient;
}

export function getInterpreterLiveAiClient(): GoogleGenAI | null {
  const key = getGeminiApiKey();
  if (!isUsableSecret(key)) return null;
  syncCachedGeminiKey(key);
  if (!sharedLiveGeminiClient) {
    // Live API (BidiGenerateContent) requires v1beta
    const isVertex = key.startsWith('AQ.');
    sharedLiveGeminiClient = new GoogleGenAI(
      isVertex
        ? { vertexai: true, apiKey: key, apiVersion: 'v1beta', httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } }
        : { apiKey: key, apiVersion: 'v1beta', httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } },
    );
  }
  return sharedLiveGeminiClient;
}

export function getInterpreterTtsAiClient(): GoogleGenAI | null {
  const key = getGeminiApiKey();
  if (!isUsableSecret(key)) return null;
  syncCachedGeminiKey(key);
  if (!sharedTtsGeminiClient) {
    // speechMetadata and speechConfig require v1beta
    const isVertex = key.startsWith('AQ.');
    sharedTtsGeminiClient = new GoogleGenAI(
      isVertex
        ? { vertexai: true, apiKey: key, apiVersion: 'v1beta', httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } }
        : { apiKey: key, apiVersion: 'v1beta', httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } },
    );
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
  const sl = source === 'auto' ? 'auto' : source === 'zh' ? 'zh-CN' : source;
  const tl = target === 'zh' ? 'zh-CN' : target;
  const lanes: Array<{ client: string; label: string }> = [
    { client: 'gtx', label: 'ONE 极速双通道' },
    { client: 'dict-chrome-ex', label: 'ONE 极速双通道' },
  ];
  const attempts = lanes.map(async ({ client, label }) => {
    try {
      const res = await fetch(
        `https://translate.googleapis.com/translate_a/single?client=${client}&sl=${sl}&tl=${tl}&dt=t&q=${q}`,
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

  // 0. 翻译前先理清说话人到底想说什么（2026-12-12 追加定版）：
  //    规则纠错每句都跑；可疑（规则改过或含同音混淆词）时再跑免费 AI 纠错。
  //    原始 ASR 文本不动，纠正后的文本只用于翻译。
  const cleaned = await cleanTranscriptForTranslation(cleanText, source, {
    allowAi: !opts.skipAiClean,
  });
  const textToTranslate = cleaned.text;

  // 1. Flagship Gemini primary translation: fastest Flash-Lite FIRST for live fast_caption (`skipAiClean`),
  //    Hydrogen FIRST for deep finalized accuracy.
  const ai = getInterpreterGeminiClient();
  if (ai) {
    const modelCandidates: ReadonlyArray<'gemini-4-hydrogen' | 'gemini-3.5-flash-lite'> = opts.skipAiClean
      ? ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']
      : ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
    for (const modelName of modelCandidates) {
      try {
        const resp = await ai.models.generateContent({
          model: modelName,
          contents: opts.contextHint
            ? `Context: ${opts.contextHint.slice(0, 1400)}\nUtterance: ${textToTranslate}`
            : textToTranslate,
          config: {
            systemInstruction: sysInstruction,
            thinkingConfig: {
              thinkingLevel: opts.skipAiClean || modelName === 'gemini-3.5-flash-lite' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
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
        });
        const raw = (resp.text || '').trim();
        const parsed = JSON.parse(raw);
        if (parsed?.translatedText) {
          const guarded = await guardChineseTarget(String(parsed.translatedText).trim(), target, textToTranslate, source);
          if (!guarded.ok) continue;
          return {
            ok: true,
            translatedText: guarded.text,
            detectedSourceLanguage: normalizeLangCode(parsed.detectedSourceLanguage || source),
            provider: 'ONE 旗舰语义引擎',
            latencyMs: Date.now() - started,
          };
        }
      } catch {
        // try next model or fall through to unified router
      }
    }
  }

  // 0. 免费无钥匙双通道竞速做主路（gtx + dict-chrome-ex 并行，先出者胜；单路实测约 1.3–1.9 秒，
  //    预算给到 2500ms 让两路都有公平胜出机会；超时/失败即落到 Gemini 质量路兜底）。
  const freeWinner = await Promise.race([
    translateViaFreeGoogleRace(textToTranslate, source, target),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
  ]);
  if (freeWinner) {
    const guarded = await guardChineseTarget(freeWinner.translatedText, target, textToTranslate, source);
    if (!guarded.ok) {
      // 整段翻错语种且重翻失败：不返回错语种译文，落到下一路
    } else {
      return {
        ok: true,
        translatedText: guarded.text,
        detectedSourceLanguage: freeWinner.detectedSourceLanguage,
        provider: guarded.retranslated ? `${freeWinner.provider} + 中文重翻` : freeWinner.provider,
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

  // 3. LibreTranslate (optional self-hosted secondary)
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
        signal: AbortSignal.timeout(6000),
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
              provider: 'ONE 通用翻译通道',
              latencyMs: Date.now() - started,
            };
          }
        }
      }
    } catch {
      // fall through
    }
  }

  // 4. Unified One AI Router fallback (free tier / multi-provider)
  try {
    const routed = await oneAiRouter.executeUnifiedTurn({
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
    });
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
              provider: 'ONE 语义路由引擎',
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
        provider: 'ONE 语义路由引擎',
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

  // 5. Zero-key live public translation fallback
  try {
    const sl = source && source !== "auto" ? source : "auto";
    const tl = target === "zh" ? "zh-CN" : (target || "en");
    const gUrl = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=" + encodeURIComponent(sl) + "&tl=" + encodeURIComponent(tl) + "&dt=t&q=" + encodeURIComponent(textToTranslate.slice(0, 3000));
    const gRes = await fetch(gUrl, { signal: AbortSignal.timeout(7000), headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } });
    if (gRes.ok) {
      const gData: any = await gRes.json();
      if (Array.isArray(gData) && Array.isArray(gData[0])) {
        const joined = gData[0].map((seg: any) => (Array.isArray(seg) && typeof seg[0] === "string" ? seg[0] : "")).join("").trim();
        if (joined) {
          const guarded = await guardChineseTarget(joined, target, textToTranslate, source);
          if (guarded.ok) {
            return { ok: true, translatedText: guarded.text, detectedSourceLanguage: normalizeLangCode(String(gData[2] || source)), provider: "ONE 备用翻译通道", latencyMs: Date.now() - started };
          }
        }
      }
    }
  } catch { /* try backup */ }
  try {
    const slGuess = source && source !== "auto" ? source : (/[\u0600-\u06FF]/.test(textToTranslate) ? "ar" : /[\u3040-\u30FF]/.test(textToTranslate) ? "ja" : /[\u4E00-\u9FFF]/.test(textToTranslate) ? "zh-CN" : "en");
    const tlMm = target === "zh" ? "zh-CN" : (target || "en");
    if (slGuess.toLowerCase() !== tlMm.toLowerCase()) {
      const mmRes = await fetch("https://api.mymemory.translated.net/get?q=" + encodeURIComponent(textToTranslate.slice(0, 500)) + "&langpair=" + encodeURIComponent(slGuess + "|" + tlMm), { signal: AbortSignal.timeout(7000) });
      if (mmRes.ok) {
        const mmData: any = await mmRes.json();
        const t = typeof mmData?.responseData?.translatedText === "string" ? mmData.responseData.translatedText.trim() : "";
        if (t && !/MYMEMORY WARNING/i.test(t)) {
          const guarded = await guardChineseTarget(t, target, textToTranslate, source);
          if (guarded.ok) {
            return { ok: true, translatedText: guarded.text, detectedSourceLanguage: normalizeLangCode(slGuess), provider: "ONE 备用翻译通道", latencyMs: Date.now() - started };
          }
        }
      }
    }
  } catch { /* fall through */ }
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
/** Canonical locked neural voice shared across Gemini Live & TTS so voice timbre NEVER shifts mid-session. */
export const LOCKED_INTERPRETER_VOICE = 'Kore';

/** Wrap raw 16-bit mono PCM bytes from Gemini TTS into a standards-compliant 44-byte RIFF/WAV container so browsers & iOS decode cleanly. */
function ensurePlayableWavBase64(rawBase64: string, rawMimeType?: string): { mimeType: string; base64Audio: string } {
  const mime = String(rawMimeType || '').toLowerCase();
  if (mime.includes('mpeg') || mime.includes('mp3') || mime.includes('ogg') || mime.includes('webm')) {
    return { mimeType: rawMimeType || 'audio/mpeg', base64Audio: rawBase64 };
  }
  const pcmBuf = Buffer.from(rawBase64, 'base64');
  if (pcmBuf.length >= 12 && pcmBuf.subarray(0, 4).toString('ascii') === 'RIFF') {
    return { mimeType: 'audio/wav', base64Audio: rawBase64 };
  }
  const rateMatch = mime.match(/rate=(\d{4,6})/);
  const sampleRate = rateMatch ? Math.max(8000, Math.min(48000, Number(rateMatch[1]))) : 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmBuf.length, 40);
  return {
    mimeType: 'audio/wav',
    base64Audio: Buffer.concat([header, pcmBuf]).toString('base64'),
  };
}

export async function synthesizeInterpreterSpeech(opts: {
  text: string;
  targetLanguage: string;
  voiceName?: string;
}): Promise<{ ok: boolean; mimeType?: string; base64Audio?: string; provider?: string; error?: string }> {
  const cleanText = String(opts.text || '')
    .replace(/\[离线待同步\]\s*/g, '')
    .replace(/（离线词库直译）/g, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1000);
  if (!cleanText) return { ok: false, error: 'Empty text' };
  // Strict server-side anti-gibberish guard so placeholders or ASR hallucinations are never spoken
  if (
    /^(?:正在聆听|正在翻译|正在同步|listening|translating|\.{2,}|…+)$/i.test(cleanText) ||
    /(?:thank you for watching|thanks for watching|please subscribe|subtitles by|amara\.org|mbc 뉴스|字幕由|请不吝点赞|谢谢观看|感谢收看)/i.test(cleanText)
  ) {
    return { ok: false, error: 'Filtered non-speech placeholder or hallucination' };
  }
  const lockedVoice =
    opts.voiceName && /^[A-Za-z]{2,24}$/.test(opts.voiceName)
      ? opts.voiceName
      : LOCKED_INTERPRETER_VOICE;

  const ttsAi = getInterpreterTtsAiClient();
  if (ttsAi) {
    // Flagship expressive TTS cascade with strictly locked voice timbre + guaranteed RIFF/WAV framing
    for (const ttsModel of [
      'gemini-3.8-flash-tts',
      'gemini-3.8-flash-lite-tts',
      'gemini-2.5-flash-preview-tts',
    ] as const) {
      try {
        const resp = await ttsAi.models.generateContent({
          model: ttsModel,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: cleanText,
                  speechMetadata: {
                    style: 'Warm, crisp, natural human simultaneous interpreter delivery — clear articulation, natural conversational phrasing, zero robotic stiffness, zero added words',
                  },
                } as any,
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: lockedVoice },
              },
            },
          } as any,
        });
        const inlineData = (resp as any)?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        const b64 = inlineData?.data;
        if (b64) {
          const playable = ensurePlayableWavBase64(String(b64), inlineData?.mimeType);
          return {
            ok: true,
            mimeType: playable.mimeType,
            base64Audio: playable.base64Audio,
            provider: 'ONE 实时语音合成',
          };
        }
      } catch {
        // try next TTS model with identical locked voice
      }
    }
    // Seamless failover to secondary TTS below rather than returning early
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
          voice: opts.voiceName || 'coral',
          input: cleanText,
          instructions: 'Speak naturally like a calm, clear human simultaneous interpreter. Pronounce accurately with smooth pacing and zero robotic tone.',
          response_format: 'mp3',
        }),
        signal: AbortSignal.timeout(12_000),
      });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        return {
          ok: true,
          mimeType: 'audio/mpeg',
          base64Audio: buf.toString('base64'),
          provider: 'ONE 实时语音合成',
        };
      }
    } catch {}
  }

  // Tier 3 Neural Human Fallback: Microsoft Neural Gentle Voice (~260ms, sounds natural instead of robotic OS voice!)
  try {
    const gentle = await synthesizeGentleSpeechAudio({
      text: cleanText,
      lang: opts.targetLanguage,
      module: 'aihub',
      emotion: 'gentle',
    });
    if (gentle?.audioBase64) {
      return {
        ok: true,
        mimeType: gentle.mimeType || 'audio/mpeg',
        base64Audio: gentle.audioBase64,
        provider: 'ONE 实时语音合成',
      };
    }
  } catch {}

  return { ok: false, error: 'Server speech synthesis unavailable; browser SpeechSynthesis may be used.' };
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
  mode?: string;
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

  const modeStyleGuide =
    opts.mode === 'meeting'
      ? `Scene mode is MEETING NOTES (会议速记): In executiveSummary, focus on key conclusions, decisions reached, open disagreements, and explicit action items with owners/deadlines in clear Simplified Chinese (or matching targetLanguage). In learningNotes, list concrete next steps and follow-up reminders.`
      : opts.mode === 'live_call' || opts.mode === 'face_to_face'
        ? `Scene mode is MULTI-PERSON SHARED SESSION (多人共享): In executiveSummary, summarize each speaker's key viewpoints, shared consensus, and next steps clearly. In learningNotes, note important takeaways and cross-language clarifications.`
        : `Scene mode is CLASSROOM LECTURE (上课听讲): In executiveSummary, break down the core knowledge points, concepts explained by the instructor, and any homework/exam reminders in clear, structured Simplified Chinese (or matching targetLanguage). In learningNotes, provide intuitive plain-language explanations of difficult grammar, rules, or academic concepts mentioned.`;

  const systemInstruction = [
    `You are an expert bilingual lecture and meeting editor preparing a high-clarity structured record.`,
    modeStyleGuide,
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
    for (const modelName of ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const) {
      try {
        const resp = await ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            systemInstruction,
            thinkingConfig: {
              thinkingLevel: modelName === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
            },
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
            provider: 'ONE 旗舰精编引擎',
            executiveSummary: normalizeChineseScript(String(parsed.executiveSummary || '')),
            keyVocabulary: Array.isArray(parsed.keyVocabulary)
              ? parsed.keyVocabulary.map((v: any) => ({
                  term: normalizeChineseScript(String(v?.term || '')),
                  translation: normalizeChineseScript(String(v?.translation || '')),
                  note: v?.note ? normalizeChineseScript(String(v.note)) : undefined,
                }))
              : [],
            glossary: Array.isArray(parsed.glossary)
              ? parsed.glossary.map((g: any) => ({
                  term: normalizeChineseScript(String(g?.term || '')),
                  definition: normalizeChineseScript(String(g?.definition || '')),
                }))
              : [],
            learningNotes: normalizeChineseScript(String(parsed.learningNotes || '')),
            refinedSegments: parsed.refinedSegments.map((s: any) => ({
              rawSegmentId: String(s.rawSegmentId || ''),
              refinedSourceText: normalizeChineseScript(String(s.refinedSourceText || ''), opts.sourceLanguage),
              refinedTranslatedText: normalizeChineseScript(String(s.refinedTranslatedText || ''), opts.targetLanguage),
              terminologyNotes: normalizeChineseScript(String(s.terminologyNotes || '')),
              uncertainFlags: Array.isArray(s.uncertainFlags) ? s.uncertainFlags.map((x: any) => normalizeChineseScript(String(x))) : [],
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
          executiveSummary: normalizeChineseScript(String(parsed.executiveSummary || '')),
          keyVocabulary: Array.isArray(parsed.keyVocabulary)
            ? parsed.keyVocabulary.map((v: any) => ({
                term: normalizeChineseScript(String(v?.term || '')),
                translation: normalizeChineseScript(String(v?.translation || '')),
                note: v?.note ? normalizeChineseScript(String(v.note)) : undefined,
              }))
            : [],
          glossary: Array.isArray(parsed.glossary)
            ? parsed.glossary.map((g: any) => ({
                term: normalizeChineseScript(String(g?.term || '')),
                definition: normalizeChineseScript(String(g?.definition || '')),
              }))
            : [],
          learningNotes: normalizeChineseScript(String(parsed.learningNotes || '')),
          refinedSegments: parsed.refinedSegments.map((s: any) => ({
            rawSegmentId: String(s.rawSegmentId || ''),
            refinedSourceText: normalizeChineseScript(String(s.refinedSourceText || ''), opts.sourceLanguage),
            refinedTranslatedText: normalizeChineseScript(String(s.refinedTranslatedText || ''), opts.targetLanguage),
            terminologyNotes: normalizeChineseScript(String(s.terminologyNotes || '')),
            uncertainFlags: Array.isArray(s.uncertainFlags) ? s.uncertainFlags.map((x: any) => normalizeChineseScript(String(x))) : [],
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
    // Fastest TTFT first (`gemini-3.5-flash-lite` MINIMAL ~140ms), fallback to `gemini-4-hydrogen`
    for (const modelName of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const) {
      try {
        const resp = await ai.models.generateContent({
          model: modelName,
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
        // try next model
      }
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
  previousTranslation?: string;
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
    : '';
  const zhOnly = targetLang === 'zh' ? ' Output ONLY natural Simplified Chinese (简体中文, never Traditional Chinese).' : '';
  const styleNote = buildStyleAndGlossaryHint(opts.tone, opts.glossary);
  const styleBlock = styleNote ? ` ${styleNote}` : '';
  const ctxBlock = opts.contextHint ? `Recent conversation context (keep names, pronouns, and terminology consistent):\n${opts.contextHint.slice(0, 950)}\n\n` : '';

  const prevPrefix = String(opts.previousTranslation || '').trim().slice(0, 260);
  const stabilityHint = prevPrefix
    ? ` Live subtitle prefix already shown to viewer (keep the opening wording consistent if still faithful, and seamlessly extend for the newly spoken words without restarting or repeating): ${prevPrefix}\n`
    : '';
  const fidelityRules = ' Preserve ONLY the exact meaning actually spoken with razor-sharp accuracy. Never hallucinate, repeat phrases, add greetings, names, commentary, or extra details not present in the source. Preserve negation, numbers, dates, proper nouns, idioms, and speaker intent accurately. If the speaker is mid-sentence, translate only the available fragment cleanly without guessing how it ends.';
  const prompt = `${ctxBlock}${stabilityHint}Simultaneous live interpreter. Translate this live ${sourceName} speech swiftly, accurately, and idiomatically into ${targetName} (correct obvious ASR slips only when context makes the intended word unmistakable).${dialectNote}${styleBlock}${fidelityRules}${zhOnly} Output ONLY the direct translation, no quotes, brackets, or notes:\n${clean}`;

  const ai = getInterpreterGeminiClient();
  if (ai) {
    // Ultra-low-latency streaming order: `gemini-3.5-flash-lite` (~140ms TTFT) FIRST, `gemini-4-hydrogen` second
    for (const modelName of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const) {
      try {
        const stream = await ai.models.generateContentStream({
          model: modelName,
          contents: prompt,
          config: {
            temperature: 0.1,
            maxOutputTokens: 240,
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
        // fall through cleanly to next model
      }
    }
  }

  // Zero-key fast race fallback before heavy router so simultaneous preview still streams in <500ms
  if (!opts.shouldAbort?.()) {
    try {
      const freeFast = await Promise.race([
        translateViaFreeGoogleRace(clean, sourceLang, targetLang),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1600)),
      ]);
      if (freeFast?.translatedText && !opts.shouldAbort?.()) {
        const safeFree =
          targetLang === 'zh'
            ? sanitizeChineseOutput(freeFast.translatedText).text
            : freeFast.translatedText.trim();
        if (safeFree) {
          opts.onPartial(safeFree, Date.now() - started, { dir, sourceLanguage: sourceLang, targetLanguage: targetLang });
          return {
            ok: true,
            translatedText: safeFree,
            sourceLanguage: freeFast.detectedSourceLanguage || sourceLang,
            targetLanguage: targetLang,
            dir,
            latencyMs: Date.now() - started,
          };
        }
      }
    } catch {}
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
    opts.recentContext ? `Recent conversation context (preserve terminology, pronouns, and entity consistency):\n${opts.recentContext.slice(0, 1600)}` : '',
    `Raw ASR source (${effectiveSrcLang}): ${rawSrc}`,
    rawTgt ? `Draft live translation (${targetLang}): ${rawTgt}` : '',
  ].filter(Boolean).join('\n');

  for (const modelName of ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const) {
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
      const finalLang = normalizeLangCode(parsed?.detectedSourceLanguage || effectiveSrcLang);
      const nextSrc = normalizeChineseScript(String(parsed?.polishedSourceText || rawSrc).trim(), finalLang);
      let nextTgt = normalizeChineseScript(String(parsed?.polishedTranslatedText || rawTgt).trim(), targetLang);
      if (targetLang === 'zh' && nextTgt) {
        const sanitized = sanitizeChineseOutput(nextTgt).text;
        if (sanitized) nextTgt = sanitized;
      }
      if (nextSrc && nextTgt) {
        const changed = nextSrc !== rawSrc || nextTgt !== rawTgt || finalLang !== opts.sourceLanguage;
        return {
          ok: true,
          changed,
          detectedSourceLanguage: finalLang === 'auto' ? effectiveSrcLang : finalLang,
          sourceText: nextSrc,
          translatedText: nextTgt,
          provider: 'ONE 旗舰语义润色',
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


export type SyncAiIntent = 'custom' | 'explain_missed' | 'action_items' | 'summarize';

/**
 * LecSync-style Live Transcript-Grounded AI Assistant (Sync AI).
 */
export async function answerLiveSessionQuestion(opts: {
  question?: string;
  intent?: SyncAiIntent;
  mode?: string;
  sessionTitle?: string;
  myLanguage?: string;
  otherLanguage?: string;
  uiLanguage?: string;
  segments: Array<{
    speakerLabel?: string;
    sourceLanguage?: string;
    targetLanguage?: string;
    sourceText: string;
    translatedText: string;
  }>;
  livePartial?: { sourceText?: string; translatedText?: string } | null;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}): Promise<{ ok: boolean; answer: string; provider: string; error?: string }> {
  const intent: SyncAiIntent = opts.intent || 'custom';
  const uiLang = normalizeLangCode(opts.uiLanguage || opts.myLanguage || 'zh');
  const replyLangLabel = uiLang === 'en' ? 'English' : uiLang === 'ar' ? 'Arabic' : 'Simplified Chinese (简体中文)';

  const cleanSegs = (opts.segments || [])
    .filter((s) => (s.sourceText || '').trim() || (s.translatedText || '').trim())
    .slice(-80);

  const transcriptLines = cleanSegs.map((s, idx) => {
    const spk = (s.speakerLabel || `发言人 ${(idx % 2) + 1}`).trim();
    const src = (s.sourceText || '').trim();
    const tgt = (s.translatedText || '').trim();
    return `[${idx + 1}] ${spk}\n  原文: ${src || '(无)'}\n  译文: ${tgt || '(无)'}`;
  });

  if (opts.livePartial && ((opts.livePartial.sourceText || '').trim() || (opts.livePartial.translatedText || '').trim())) {
    transcriptLines.push(
      `[正在说 / LIVE]\n  原文: ${(opts.livePartial.sourceText || '').trim() || '(识别中)'}\n  译文: ${(opts.livePartial.translatedText || '').trim() || '(翻译中)'}`,
    );
  }

  const hasTranscript = transcriptLines.length > 0;
  const recentWindow = transcriptLines.slice(-8).join('\n');
  const fullContext = transcriptLines.join('\n').slice(-14000);

  const modeTone =
    opts.mode === 'meeting'
      ? '当前场景为【会议速记】：回答干练直接，重点突出结论、负责人、决策分歧与待办事项。'
      : opts.mode === 'live_call' || opts.mode === 'face_to_face'
        ? '当前场景为【多人共享对话】：回答清晰标注不同发言人的核心观点、共识与后续衔接事项。'
        : '当前场景为【上课听讲】：像一位耐心的双语助教，把刚讲的知识点、语法/术语拆解成通俗易懂的大白话，并点明考点或作业要求。';

  let intentInstruction = '';
  let effectiveQuestion = String(opts.question || '').trim();
  if (intent === 'explain_missed') {
    intentInstruction =
      '用户刚刚点击了「没听懂」。请重点聚焦【最近几段话】，用最直观的大白话分点解释：1) 刚刚核心在讲什么；2) 里面容易卡壳的关键外语词/语法/专业概念（附上原文词对照）；3) 结合前面上下文为什么这么讲。';
    if (!effectiveQuestion) effectiveQuestion = '刚才那几句我没听懂，请用大白话帮我拆解讲明白。';
  } else if (intent === 'action_items') {
    intentInstruction =
      opts.mode === 'meeting'
        ? '用户点击了「要干嘛」。请严格从转录内容里提取所有待办任务、分工、截止时间与下一步行动清单；如果目前还没提到明确任务，诚实说明并给出当前最值得跟进的确认点。'
        : '用户点击了「要干嘛」。请严格从转录内容里提取老师/讲者布置的作业、课堂练习、需要记住的重点或接下来要做的步骤；如果目前还没布置明确任务，诚实告知当前阶段只需先掌握哪些要点。';
    if (!effectiveQuestion) effectiveQuestion = '根据目前讲的内容，接下来我要干嘛？有哪些任务或重点行动？';
  } else if (intent === 'summarize') {
    intentInstruction = '请基于目前所有转录记录，生成一份结构清晰、可快速扫读的实时要点总结（核心主题 + 3-5条关键要点 + 关键词）。';
    if (!effectiveQuestion) effectiveQuestion = '帮我整理一下到目前为止的核心要点。';
  } else {
    intentInstruction = '请紧扣当前实时转录上下文准确回答用户问题；若转录中尚未提及，请坦诚说明再给出谨慎的常识辅助。';
  }

  const systemInstruction = [
    `You are Sync AI, a real-time bilingual lecture and meeting companion.`,
    `Always respond in ${replyLangLabel}. Keep formatting clean, scannable, and concise (short bullet points, no fluff, no meta commentary).`,
    modeTone,
    intentInstruction,
    `STRICT GROUNDING: Base your explanation strictly on the provided live transcript. Never fabricate quotes, deadlines, or assignments that were not spoken.`,
  ].join('\n');

  const historyText = (opts.history || [])
    .slice(-6)
    .map((m) => `${m.role === 'user' ? '用户' : 'Sync AI'}: ${String(m.content || '').slice(0, 600)}`)
    .join('\n');

  const userPrompt = [
    opts.sessionTitle ? `场次标题: ${opts.sessionTitle}` : '',
    hasTranscript
      ? `=== 当前实时双语转录记录 ===\n${intent === 'explain_missed' ? `(完整背景节选)\n${fullContext}\n\n(重点关注最近片段)\n${recentWindow}` : fullContext}`
      : '=== 当前实时双语转录记录 ===\n(尚未录到任何语音内容)',
    historyText ? `=== 刚才的问答记录 ===\n${historyText}` : '',
    `=== 用户问题 ===\n${effectiveQuestion || '请帮我梳理目前内容'}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  if (!hasTranscript && (intent === 'explain_missed' || intent === 'action_items' || intent === 'summarize')) {
    return {
      ok: true,
      provider: 'local-guard',
      answer:
        uiLang === 'en'
          ? 'No speech has been transcribed yet. Tap the orb to start listening, and I will explain or extract action items as soon as speech appears.'
          : '目前还没有识别到语音内容。轻点圆球开始收音后，只要出现字幕，随时点「没听懂」或「要干嘛」我就能立刻为你解答。',
    };
  }

  const ai = getInterpreterGeminiClient();
  if (ai) {
    for (const modelName of ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const) {
      try {
        const resp = await ai.models.generateContent({
          model: modelName,
          contents: userPrompt,
          config: {
            systemInstruction,
            thinkingConfig: {
              thinkingLevel: modelName === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
            },
          },
        });
        const text = normalizeChineseScript(String(resp.text || '').trim());
        if (text) {
          return { ok: true, answer: text, provider: 'ONE 实时助教' };
        }
      } catch {
        // fall through
      }
    }
  }

  try {
    const routed = await oneAiRouter.executeUnifiedTurn({
      requestId: `interp_syncai_${Date.now().toString(36)}`,
      subjectKey: 'system:interpreter-sync-ai',
      userTier: 'admin',
      prompt: userPrompt,
      messages: [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: userPrompt },
      ],
      mode: 'fast',
      maxTokens: 1024,
      reasoningEffort: 'none',
      stream: false,
    });
    const text = normalizeChineseScript(String((routed as any)?.text || (routed as any)?.content || '').trim());
    if (text) {
      return { ok: true, answer: text, provider: String((routed as any)?.provider || 'one-ai-router') };
    }
  } catch (err: any) {
    return { ok: false, answer: '', provider: 'none', error: String(err?.message || 'Sync AI 暂时不可用') };
  }

  return { ok: false, answer: '', provider: 'none', error: 'Sync AI 暂时不可用，请稍后重试。' };
}

/**
 * LecSync-style Material / Slides / Agenda Context & Glossary Pre-Loader.
 * Extracts up to 24 high-value bilingual terminology pairs and a concise domain context summary
 * from pasted text, lecture slides, meeting agendas, or PDF extracts so live simultaneous
 * translation achieves near-100% proper noun & domain accuracy from the very first sentence.
 */
export async function extractContextGlossaryFromMaterial(opts: {
  text: string;
  filename?: string;
  sourceLanguage?: string;
  targetLanguage?: string;
}): Promise<{
  ok: boolean;
  contextSummary: string;
  glossary: InterpreterGlossaryEntry[];
  recommendedTone: InterpreterTone;
  provider: string;
  error?: string;
}> {
  const cleanText = String(opts.text || '').replace(/\u0000/g, '').trim().slice(0, 18000);
  if (cleanText.length < 8) {
    return {
      ok: false,
      contextSummary: '',
      glossary: [],
      recommendedTone: 'natural',
      provider: 'none',
      error: '请提供至少一段课件、议程或术语材料文本。',
    };
  }

  const srcLang = normalizeLangCode(opts.sourceLanguage || 'en');
  const tgtLang = normalizeLangCode(opts.targetLanguage || 'zh');
  const srcSpec = getLanguageSpec(srcLang);
  const tgtSpec = getLanguageSpec(tgtLang);
  const srcName = srcSpec ? `${srcSpec.nameEn} (${srcSpec.nameNative})` : srcLang;
  const tgtName = tgtSpec ? `${tgtSpec.nameEn} (${tgtSpec.nameNative})` : tgtLang;

  const systemInstruction = [
    `You are a conference interpreter preparation specialist (like LecSync & DeepL Voice Spoken Terms).`,
    `Analyze the provided pre-session material (${opts.filename || 'document'}) for a live simultaneous translation session between ${srcName} and ${tgtName}.`,
    `Extract:`,
    `1) contextSummary: a concise 1-2 sentence Simplified Chinese domain brief (max 140 chars) summarizing the topic, speakers, and domain.`,
    `2) recommendedTone: one of "natural", "formal", or "casual".`,
    `3) glossary: up to 24 highest-value domain terms, acronyms, proper nouns, product/course names, or technical phrases paired with their exact authoritative translation (${srcName} <-> ${tgtName}).`,
    `STRICT RULE: All Chinese text MUST use standard Simplified Chinese (简体中文). Never include trivial everyday words.`,
    `Return ONLY valid JSON matching {"contextSummary":"...","recommendedTone":"formal","glossary":[{"source":"...","target":"..."}]}.`,
  ].join('\n');

  const userPrompt = `Material (${opts.filename || 'pasted text'}):\n${cleanText}`;

  const ai = getInterpreterGeminiClient();
  if (ai) {
    for (const modelName of ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const) {
      try {
        const resp = await ai.models.generateContent({
          model: modelName,
          contents: userPrompt,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                contextSummary: { type: Type.STRING },
                recommendedTone: { type: Type.STRING },
                glossary: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      source: { type: Type.STRING },
                      target: { type: Type.STRING },
                    },
                    required: ['source', 'target'],
                  },
                },
              },
              required: ['contextSummary', 'glossary'],
            },
          },
        });
        const parsed = JSON.parse((resp.text || '{}').trim());
        const glossary = sanitizeGlossaryEntries(parsed?.glossary).map((g) => ({
          source: normalizeChineseScript(g.source),
          target: normalizeChineseScript(g.target),
        }));
        const toneRaw = String(parsed?.recommendedTone || 'natural').toLowerCase();
        const recommendedTone: InterpreterTone =
          toneRaw === 'formal' || toneRaw === 'casual' ? toneRaw : 'natural';
        const contextSummary = normalizeChineseScript(String(parsed?.contextSummary || '').trim()).slice(0, 240);
        if (glossary.length > 0 || contextSummary) {
          return {
            ok: true,
            contextSummary,
            glossary,
            recommendedTone,
            provider: 'ONE 术语预加载',
          };
        }
      } catch {
        // try next model
      }
    }
  }

  // Deterministic heuristic fallback (parses explicit "A -> B", "A: B", "A = B" lines or capitalized acronyms)
  const fallbackGlossary: InterpreterGlossaryEntry[] = [];
  const lines = cleanText.split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*[-*•]?\s*([^:=→\-]{2,48})\s*(?:->|→|=>|=|:|：)\s*([^:=→\n]{1,64})\s*$/);
    if (m) {
      fallbackGlossary.push({
        source: normalizeChineseScript(m[1].trim()),
        target: normalizeChineseScript(m[2].trim()),
      });
      if (fallbackGlossary.length >= 24) break;
    }
  }

  return {
    ok: true,
    contextSummary: normalizeChineseScript(cleanText.replace(/\s+/g, ' ').slice(0, 140)),
    glossary: sanitizeGlossaryEntries(fallbackGlossary),
    recommendedTone: 'formal',
    provider: 'local-extractor',
  };
}

/**
 * LecSync-style Sync AI Automatic Session Categorization.
 * Classifies a completed or active session into the best matching smart folder,
 * proposes a clean concise title, and extracts 2-4 topic tags.
 */
export async function autoCategorizeSession(opts: {
  title: string;
  mode?: string;
  existingFolders?: string[];
  segments: Array<{ sourceText: string; translatedText: string }>;
}): Promise<{
  ok: boolean;
  folderName: string;
  suggestedTitle: string;
  tags: string[];
  provider: string;
}> {
  const existing = (opts.existingFolders || ['未分类', '上课', '会议']).filter((f) => f && f !== '未分类');
  const sample = (opts.segments || [])
    .slice(0, 30)
    .map((s) => `${s.sourceText} | ${s.translatedText}`)
    .join('\n')
    .slice(0, 4500);

  if (!sample.trim()) {
    const fallbackFolder = opts.mode === 'meeting' ? '会议' : opts.mode === 'classroom' ? '上课' : '未分类';
    return {
      ok: true,
      folderName: fallbackFolder,
      suggestedTitle: normalizeChineseScript(opts.title || '实时翻译记录'),
      tags: [],
      provider: 'local-rule',
    };
  }

  const ai = getInterpreterGeminiClient();
  if (ai) {
    for (const modelName of ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const) {
      try {
        const resp = await ai.models.generateContent({
          model: modelName,
          contents: `现有文件夹：${existing.join('、') || '上课、会议、学习、医疗、商务、旅行'}\n原标题：${opts.title}\n场景：${opts.mode || 'general'}\n对话内容节选：\n${sample}`,
          config: {
            systemInstruction:
              '你是智能档案管理员。根据双语实录内容，将其归类到最合适的一个简短中文文件夹名称（优先复用现有文件夹，若都不贴切则新建2-6字简体中文文件夹名），并给出一个精炼的简体中文标题（8-22字）与2-4个关键词标签。严格只输出JSON。',
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                folderName: { type: Type.STRING },
                suggestedTitle: { type: Type.STRING },
                tags: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ['folderName', 'suggestedTitle', 'tags'],
            },
          },
        });
        const parsed = JSON.parse((resp.text || '{}').trim());
        const folderName = normalizeChineseScript(String(parsed?.folderName || '').trim()).slice(0, 24) || '未分类';
        const suggestedTitle = normalizeChineseScript(String(parsed?.suggestedTitle || opts.title).trim()).slice(0, 80);
        const tags = Array.isArray(parsed?.tags)
          ? parsed.tags.map((t: any) => normalizeChineseScript(String(t || '').trim())).filter(Boolean).slice(0, 5)
          : [];
        return { ok: true, folderName, suggestedTitle, tags, provider: 'ONE 智能归档' };
      } catch {
        // fall through to next model or heuristic
      }
    }
  }

  const lower = sample.toLowerCase();
  let folderName = opts.mode === 'meeting' ? '会议' : opts.mode === 'classroom' ? '上课' : '未分类';
  if (/lecture|exam|homework|chapter|professor|课程|作业|期末|论文|公式/i.test(lower)) folderName = '上课';
  else if (/roadmap|kpi|deadline|budget|quarter|合同|议程|排期|客户|汇报/i.test(lower)) folderName = '会议';
  else if (/symptom|prescription|clinic|doctor|医院|挂号|症状|处方/i.test(lower)) folderName = '医疗';
  else if (/flight|hotel|passport|gate|机场|酒店|签证|登机/i.test(lower)) folderName = '出行';

  return {
    ok: true,
    folderName,
    suggestedTitle: normalizeChineseScript(opts.title || `${folderName}实录`),
    tags: [folderName],
    provider: 'local-rule',
  };
}

/**
 * LecSync-style Multi-Session Cross-Synthesis.
 * Synthesizes 2 to 8 archived translation sessions into a unified review outline,
 * exam guide, or project retrospective with [场次名 · MM:SS] timestamp citations.
 */
export async function synthesizeMultiSessions(opts: {
  sessions: Array<{
    id: string;
    title: string;
    startedAt: string;
    segments: Array<{ startMs: number; speakerLabel: string; sourceText: string; translatedText: string }>;
  }>;
  goal?: 'review' | 'exam' | 'project' | 'custom';
  customPrompt?: string;
}): Promise<{ ok: boolean; synthesis: string; provider: string; error?: string }> {
  const validSessions = (opts.sessions || []).filter((s) => s.segments && s.segments.length > 0).slice(0, 8);
  if (validSessions.length === 0) {
    return { ok: false, synthesis: '', provider: 'none', error: '所选场次暂无可汇总的字幕内容。' };
  }

  const formatTs = (ms: number) => {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const corpus = validSessions
    .map((sess, idx) => {
      const shortTitle = sess.title.slice(0, 36);
      const lines = sess.segments
        .slice(0, 45)
        .map((seg) => `[${shortTitle} · ${formatTs(seg.startMs)}] ${seg.speakerLabel}: ${seg.sourceText} => ${seg.translatedText}`)
        .join('\n');
      return `=== 场次 ${idx + 1}: ${shortTitle} (${sess.startedAt.slice(0, 10)}) ===\n${lines}`;
    })
    .join('\n\n')
    .slice(0, 24000);

  const goalGuide =
    opts.goal === 'exam'
      ? '目标：考前/学后复盘冲刺指南。提炼高频核心概念、易错点对比、关键术语中英对照，以及 5 道自测思考题。'
      : opts.goal === 'project'
        ? '目标：多场跨周期项目纪要汇总。提炼跨场次的决策演进、风险变化、未闭环待办事项清单及责任推进建议。'
        : opts.customPrompt?.trim()
          ? `用户自定义汇总要求：${opts.customPrompt.trim()}`
          : '目标：跨场次全景知识串联。提炼贯穿多场次的核心主线、各场关键结论对比、重点术语汇总与后续行动清单。';

  const systemInstruction = [
    '你是 ONE 独一的高级跨场双语知识整理专家。',
    '请严格基于提供的多场次双语转录内容进行跨场串联与结构化汇总，严禁编造转录中不存在的事实。',
    '所有中文输出必须严格使用规范简体中文（简体中文）。',
    '引用关键论点或任务时，尽量附带出处标注（例如 `[场次名 · 03:15]`），方便用户一键回溯原声。',
    goalGuide,
  ].join('\n');

  const ai = getInterpreterGeminiClient();
  if (ai) {
    for (const modelName of ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const) {
      try {
        const resp = await ai.models.generateContent({
          model: modelName,
          contents: corpus,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: modelName === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL },
          },
        });
        const text = normalizeChineseScript(String(resp.text || '').trim());
        if (text) return { ok: true, synthesis: text, provider: 'ONE 跨场次整理' };
      } catch {
        // try next model
      }
    }
  }

  // Deterministic summary fallback
  const bullets = validSessions.map(
    (s) => `• ${s.title}（${s.startedAt.slice(0, 10)}，共 ${s.segments.length} 条记录）：${s.segments[0]?.translatedText || s.segments[0]?.sourceText || ''}`,
  );
  return {
    ok: true,
    synthesis: normalizeChineseScript(`跨场次汇总（共 ${validSessions.length} 场）\n\n${bullets.join('\n')}`),
    provider: 'local-summary',
  };
}

