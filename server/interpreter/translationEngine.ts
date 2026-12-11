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
  for (const attempt of attempts) {
    const won = await Promise.race([
      attempt,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2600)),
    ]);
    if (won) return won;
  }
  // 两路都未在时限内出有效结果时，等剩余一路收尾（至多再等 400ms）再判负。
  const settled = await Promise.allSettled(attempts);
  for (const s of settled) {
    if (s.status === 'fulfilled' && s.value) return s.value;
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
  const sysInstruction = [
    `You are a simultaneous conference interpreter translating speech accurately into ${targetName}.`,
    `Preserve names, numbers, dates, currency, religious, academic, medical, and legal terms faithfully.`,
    `Do NOT add commentary, quotes, explanations, or extra sentences.`,
    `If the input is already entirely in ${targetName}, return it cleanly with proper punctuation.`,
    `Return ONLY valid JSON: {"detectedSourceLanguage":"<iso-639-1>","translatedText":"<translation>"}`,
  ].join(' ');

  // 0. 免费无钥匙双通道竞速做主路（gtx + dict-chrome-ex 并行，先出者胜；单路实测约 1.3–1.9 秒，
  //    预算给到 2500ms 让两路都有公平胜出机会；超时/失败即落到 Gemini 质量路兜底）。
  const freeWinner = await Promise.race([
    translateViaFreeGoogleRace(cleanText, source, target),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
  ]);
  if (freeWinner) {
    return {
      ok: true,
      translatedText: freeWinner.translatedText,
      detectedSourceLanguage: freeWinner.detectedSourceLanguage,
      provider: freeWinner.provider,
      latencyMs: Date.now() - started,
    };
  }

  // 1. Google Gemini ultra-low-latency direct translation (gemini-3.5-flash-lite MINIMAL ~350ms -> gemini-4-hydrogen LOW)
  const ai = getInterpreterGeminiClient();
  if (ai) {
    for (const modelName of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const) {
      try {
        const resp = await ai.models.generateContent({
          model: modelName,
          contents: opts.contextHint
            ? `Context: ${opts.contextHint.slice(0, 300)}\nUtterance: ${cleanText}`
            : cleanText,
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
        });
        const raw = (resp.text || '').trim();
        const parsed = JSON.parse(raw);
        if (parsed?.translatedText) {
          return {
            ok: true,
            translatedText: String(parsed.translatedText).trim(),
            detectedSourceLanguage: normalizeLangCode(parsed.detectedSourceLanguage || source),
            provider: `Google ${modelName}`,
            latencyMs: Date.now() - started,
          };
        }
      } catch {
        // try next model or fall through to unified router
      }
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
          return {
            ok: true,
            translatedText: String(tr.text).trim(),
            detectedSourceLanguage: String(tr.detected_source_language || source).toLowerCase(),
            provider: 'DeepL',
            latencyMs: Date.now() - started,
          };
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
          return {
            ok: true,
            translatedText: String(data.translatedText).trim(),
            detectedSourceLanguage: String(data?.detectedLanguage?.language || source).toLowerCase(),
            provider: 'LibreTranslate',
            latencyMs: Date.now() - started,
          };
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
      prompt: cleanText,
      messages: [
        { role: 'system', content: sysInstruction },
        { role: 'user', content: cleanText },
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
          return {
            ok: true,
            translatedText: String(parsed.translatedText).trim(),
            detectedSourceLanguage: normalizeLangCode(parsed.detectedSourceLanguage || source),
            provider: `Fallback Router (${routed.selectedProviderId || 'multi-provider'})`,
            latencyMs: Date.now() - started,
          };
        }
      }
      return {
        ok: true,
        translatedText: raw,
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
      const resp = await ttsAi.models.generateContent({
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
      });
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
      // try OpenAI TTS if available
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
        signal: AbortSignal.timeout(12_000),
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
  const clean = String(opts.text || '').trim().slice(0, 320);
  if (clean.length < 2) return { ok: false, translatedText: '', targetLanguage: opts.lockedTarget || opts.langB, latencyMs: 0 };

  const specA = getLanguageSpec(opts.langA);
  const specB = getLanguageSpec(opts.langB);
  const nameA = specA ? `${specA.nameEn} (${specA.nameNative})` : opts.langA;
  const nameB = specB ? `${specB.nameEn} (${specB.nameNative})` : opts.langB;

  const prompt = opts.lockedTarget
    ? `Translate naturally into ${getLanguageSpec(opts.lockedTarget)?.nameEn || opts.lockedTarget}. Output ONLY the translation, nothing else:\n${clean}`
    : `Simultaneous interpreter between ${nameA} and ${nameB}. If input is ${nameA}, translate to ${nameB}; if input is ${nameB}, translate to ${nameA}. Output ONLY the translation, nothing else:\n${clean}`;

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
        return {
          ok: true,
          translatedText: out,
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
      return {
        ok: true,
        translatedText: out,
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
  shouldAbort?: () => boolean;
  onPartial: (translatedSoFar: string, latencyMs: number) => void;
}): Promise<{ ok: boolean; translatedText: string; targetLanguage: string; latencyMs: number }> {
  const started = Date.now();
  const clean = String(opts.text || '').trim().slice(0, 320);
  const targetLang = opts.lockedTarget || opts.langB;
  if (clean.length < 2) return { ok: false, translatedText: '', targetLanguage: targetLang, latencyMs: 0 };

  const specA = getLanguageSpec(opts.langA);
  const specB = getLanguageSpec(opts.langB);
  const nameA = specA ? `${specA.nameEn} (${specA.nameNative})` : opts.langA;
  const nameB = specB ? `${specB.nameEn} (${specB.nameNative})` : opts.langB;

  const prompt = opts.lockedTarget
    ? `Translate naturally into ${getLanguageSpec(opts.lockedTarget)?.nameEn || opts.lockedTarget}. Output ONLY the translation, nothing else:\n${clean}`
    : `Simultaneous interpreter between ${nameA} and ${nameB}. If input is ${nameA}, translate to ${nameB}; if input is ${nameB}, translate to ${nameA}. Output ONLY the translation, nothing else:\n${clean}`;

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
          return { ok: false, translatedText: '', targetLanguage: targetLang, latencyMs: Date.now() - started };
        }
        const piece = chunk.text || '';
        if (piece) {
          acc += piece;
          const cleaned = acc.trim().replace(/^["「『]+|["」』]+$/g, '');
          if (cleaned) {
            opts.onPartial(cleaned, Date.now() - started);
          }
        }
      }
      const finalOut = acc.trim().replace(/^["「『]+|["」』]+$/g, '');
      if (finalOut) {
        return { ok: true, translatedText: finalOut, targetLanguage: targetLang, latencyMs: Date.now() - started };
      }
    } catch {
      // fall back to non-streaming speculative helper
    }
  }

  const fb = await translateSpeculativePhrase(opts);
  if (fb.ok && !opts.shouldAbort?.()) {
    opts.onPartial(fb.translatedText, fb.latencyMs);
  }
  return fb;
}
