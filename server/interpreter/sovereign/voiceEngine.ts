/**
 * ONE 独一智声引擎 — Sovereign Dual-Speed Multilingual Voice & Self-Learning Context Engine
 *
 * 100% Free-Tier & User-Owned Architecture (zero forced paid APIs):
 *  - Live/Audio ASR: Gemini 3.5 Transcribe (`gemini-3.5-transcribe`) + Gemini 4 Live (`gemini-4-live`)
 *  - Fast Speculative Captions: Free dual-lane Google Translate race + Gemini 4 Hydrogen (MINIMAL thinking)
 *  - Semantic Speech-Ready Polishing & Context Evolution: Gemini 4 Hydrogen + user's own `aiGateway`
 *    (DeepSeek-V3 / DeepSeek-R1 / Ollama / Custom)
 *  - Natural Simultaneous Speech: Gemini 3.8 Flash-Lite TTS (`gemini-3.8-flash-lite-tts`)
 */
import { ThinkingLevel, Type } from '@google/genai';
import { getGeminiBetaClient, getGeminiClient } from '../../geminiClient.ts';
import { aiGateway } from '../../aiGateway.ts';
import {
  getLanguageSpec,
  INTERPRETER_LANGUAGES,
  normalizeLangCode,
} from '../languages.ts';
import {
  synthesizeInterpreterSpeech,
  translateTextUniversal,
  type InterpreterGlossaryEntry,
  type InterpreterTone,
} from '../translationEngine.ts';
import { normalizeChineseScript } from '../chineseScript.ts';

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout after ${ms}ms`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

export interface SovereignEngineSnapshot {
  geminiReady: boolean;
  ownModels: Array<{ id: string; name: string; provider: string }>;
  freeRaceReady: boolean;
  globalLanguagesCount: number;
  activeStrategy: 'dual_speed_fusion';
}

export interface SovereignTranscribeTranslateInput {
  audioBase64: string;
  mimeType: string;
  sourceLanguage?: string; // 'auto' for global auto-detection
  targetLanguage: string;
  mode?: 'realtime' | 'classroom' | 'meeting' | 'call';
  tone?: InterpreterTone;
  contextSummary?: string;
  glossary?: InterpreterGlossaryEntry[];
  speakAudio?: boolean;
  voiceName?: string;
}

export interface SovereignTranscribeTranslateResult {
  ok: boolean;
  transcript: string;
  translatedText: string;
  detectedSourceLanguage: string;
  detectedSourceName: string;
  targetLanguage: string;
  speakerHint?: 'teacher' | 'student' | 'host' | 'participant' | 'speaker';
  audioBase64?: string;
  audioMimeType?: string;
  provider: string;
  latencyMs: number;
  error?: string;
}

export interface DualSpeedTranslateInput {
  text: string;
  sourceLanguage?: string;
  targetLanguage: string;
  lane: 'fast_caption' | 'semantic_speech';
  mode?: 'realtime' | 'classroom' | 'meeting' | 'call';
  tone?: InterpreterTone;
  contextSummary?: string;
  glossary?: InterpreterGlossaryEntry[];
  previousTurns?: Array<{ speaker?: string; source: string; translated: string }>;
  speakAudio?: boolean;
  voiceName?: string;
}

export interface DualSpeedTranslateResult {
  ok: boolean;
  cleanedSource: string;
  translatedText: string;
  detectedSourceLanguage: string;
  clauseComplete: boolean;
  audioBase64?: string;
  audioMimeType?: string;
  provider: string;
  latencyMs: number;
  error?: string;
}

export interface EvolvedContextMemory {
  topicTitle: string;
  rollingSummary: string;
  outlinePoints: Array<{ timeLabel: string; heading: string; detail: string; isExamFocus?: boolean }>;
  relations?: Array<{ fromHeading: string; toHeading: string; relation: string }>;
  structuredNotes?: { documentTitle: string; executiveSummary: string; sections: Array<{ timeLabel: string; heading: string; thesis: string; details: string[] }>; definitions: Array<{ term: string; definition: string }>; keywords: string[] };
  discoveredTerms: Array<{ source: string; target: string; note?: string }>;
  detectedLanguages: string[];
  provider: string;
}

/**
 * Inspects all currently available zero-cost and user-owned engines.
 */
export function getSovereignVoiceEngineSnapshot(): SovereignEngineSnapshot {
  const geminiReady = Boolean(getGeminiClient());
  let ownModels: Array<{ id: string; name: string; provider: string }> = [];
  try {
    ownModels = aiGateway
      .getModels()
      .filter((m) => m && ((m as any).status === 'active' || (m as any).enabled) && m.id !== 'gemini-free')
      .map((m) => ({
        id: String(m.id),
        name: String(m.name || m.id),
        provider: String(m.provider || 'custom'),
      }));
  } catch {
    ownModels = [];
  }
  return {
    geminiReady,
    ownModels,
    freeRaceReady: true,
    globalLanguagesCount: INTERPRETER_LANGUAGES.length,
    activeStrategy: 'dual_speed_fusion',
  };
}

/**
 * Fast script-level global language hint (covers CJK, Japanese Kana, Korean Hangul,
 * Arabic/Persian/Urdu, Cyrillic/Russian, Devanagari, Thai, Hebrew, Greek, Latin).
 */
export function detectScriptLanguageHint(text: string): string {
  const s = String(text || '').trim();
  if (!s) return 'auto';
  if (/[\u3040-\u30FF]/.test(s)) return 'ja';
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(s)) return 'ko';
  if (/[\u4E00-\u9FFF]/.test(s)) return 'zh';
  if (/[\u0600-\u06FF\u0750-\u077F]/.test(s)) return 'ar';
  if (/[\u0400-\u04FF]/.test(s)) return 'ru';
  if (/[\u0900-\u097F]/.test(s)) return 'hi';
  if (/[\u0E00-\u0E7F]/.test(s)) return 'th';
  if (/[\u0590-\u05FF]/.test(s)) return 'he';
  if (/[\u0370-\u03FF]/.test(s)) return 'el';
  if (/[àâçéèêëîïôûùüÿœæ]/i.test(s)) return 'fr';
  if (/[ñáéíóúü¿¡]/i.test(s)) return 'es';
  if (/[äöüß]/i.test(s)) return 'de';
  if (/[ãõçê]/i.test(s)) return 'pt';
  if (/[a-zA-Z]{2,}/.test(s)) return 'en';
  return 'auto';
}

function isClauseReadyForVoice(text: string): boolean {
  const s = String(text || '').trim();
  if (!s) return false;
  if (/[。！？.!?؟；;]$/.test(s)) return true;
  if (s.length >= 26 && /[，,、：:—\-]/.test(s.slice(-6))) return true;
  if (s.length >= 48) return true;
  return false;
}

function extractFirstJsonObject(raw: string): Record<string, any> | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {}
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {}
  }
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(s.slice(first, last + 1));
    } catch {}
  }
  return null;
}

/**
 * Helper: Calls user's own configured `aiGateway` (DeepSeek-V3 / R1 / Ollama / Custom)
 * as a sovereign fallback or parallel quality engine with zero extra paid API walls.
 */
export async function invokeUserOwnAiJson(
  systemPrompt: string,
  userPrompt: string,
  maxTokens = 2000,
): Promise<{ parsed: Record<string, any> | null; raw: string; provider: string }> {
  const models = aiGateway
    .getModels()
    .filter((m) => m && ((m as any).status === 'active' || (m as any).enabled) && m.id !== 'gemini-free');
  if (models.length === 0) {
    return { parsed: null, raw: '', provider: 'none' };
  }
  // Prefer fast chat models (DeepSeek-V3 / Custom) over heavy reasoning models for low latency
  const sorted = [...models].sort((a, b) => {
    const aR1 = /r1|reason/i.test(a.id + ' ' + a.name) ? 1 : 0;
    const bR1 = /r1|reason/i.test(b.id + ' ' + b.name) ? 1 : 0;
    return aR1 - bR1;
  });

  for (const model of sorted.slice(0, 2)) {
    try {
      const res = await withTimeout(
        aiGateway.generateContent(
          model.id,
          userPrompt,
          systemPrompt,
          undefined,
          undefined,
          maxTokens,
          { temperature: 0.2 },
        ),
        14_000,
      );
      if (res.success && res.content) {
        const parsed = extractFirstJsonObject(res.content);
        if (parsed) {
          return { parsed, raw: res.content, provider: `Own:${model.name || model.id}` };
        }
      }
    } catch {
      // try next configured model
    }
  }
  return { parsed: null, raw: '', provider: 'none' };
}

/**
 * High-accuracy server-side audio transcription + global auto-language detection + translation.
 * Uses free-tier `gemini-3.5-transcribe` (or `gemini-4-hydrogen` audio fallback) to handle
 * difficult accents, far-field classroom audio, Japanese/Korean/Arabic/Russian/European speech.
 */
export async function transcribeAndTranslateAudioSovereign(
  input: SovereignTranscribeTranslateInput,
): Promise<SovereignTranscribeTranslateResult> {
  const started = Date.now();
  const target = normalizeLangCode(input.targetLanguage || 'zh');
  const sourceHint = input.sourceLanguage && input.sourceLanguage !== 'auto'
    ? normalizeLangCode(input.sourceLanguage)
    : 'auto';
  const cleanB64 = String(input.audioBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  const mimeType = String(input.mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';

  if (!cleanB64 || cleanB64.length < 64) {
    return {
      ok: false,
      transcript: '',
      translatedText: '',
      detectedSourceLanguage: sourceHint,
      detectedSourceName: getLanguageSpec(sourceHint)?.nameZh || sourceHint,
      targetLanguage: target,
      provider: 'none',
      latencyMs: Date.now() - started,
      error: '音频内容过短，请重新说话。',
    };
  }

  let transcript = '';
  let detectedLang = sourceHint;
  let asrProvider = 'none';

  const betaClient = getGeminiBetaClient();
  const stdClient = getGeminiClient();

  // Step 1: Ultra-accurate Multilingual Transcription via `gemini-3.5-transcribe` -> `gemini-4-hydrogen`
  if (betaClient || stdClient) {
    const glossaryPrompt = (input.glossary || [])
      .slice(0, 16)
      .map((g) => `${g.source} (${g.target})`)
      .join(', ');
    const asrInstruction = [
      'Transcribe the spoken audio verbatim with maximum acoustic accuracy.',
      'Automatically detect ANY global language spoken (Chinese, English, Japanese, Korean, French, Spanish, Russian, Arabic, German, etc.).',
      sourceHint !== 'auto' ? `Expected primary language hint: ${sourceHint}.` : 'Do NOT force English if another language is spoken.',
      glossaryPrompt ? `Domain terms that may appear: ${glossaryPrompt}.` : '',
      input.contextSummary ? `Session topic context: ${input.contextSummary.slice(0, 300)}.` : '',
      'If the audio is only silence or noise with no intelligible speech, return empty transcript.',
      'Return ONLY JSON: {"detectedLanguage":"<iso-639-1>","transcript":"<clean verbatim speech>","speakerHint":"teacher|student|host|participant|speaker"}',
    ]
      .filter(Boolean)
      .join(' ');

    const attempts: Array<{ client: any; model: string }> = [];
    if (betaClient) attempts.push({ client: betaClient, model: 'gemini-3.5-transcribe' });
    if (stdClient) {
      attempts.push({ client: stdClient, model: 'gemini-helium' });
      attempts.push({ client: stdClient, model: 'gemini-3.5-flash-lite' });
      attempts.push({ client: stdClient, model: 'gemini-4-hydrogen' });
    }

    for (const attempt of attempts) {
      try {
        const resp = await withTimeout(
          attempt.client.models.generateContent({
            model: attempt.model,
            contents: [
              {
                role: 'user',
                parts: [
                  { inlineData: { data: cleanB64, mimeType } },
                  { text: asrInstruction },
                ],
              },
            ],
            config:
              attempt.model === 'gemini-3.5-transcribe'
                ? { responseMimeType: 'application/json' }
                : {
                    thinkingConfig: {
                      thinkingLevel: attempt.model === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
                    },
                    responseMimeType: 'application/json',
                  },
          }),
          14_000,
        );
        const rawText = String((resp as any)?.text || '').trim();
        const parsed = extractFirstJsonObject(rawText);
        if (parsed && typeof parsed.transcript === 'string') {
          transcript = parsed.transcript.trim();
          detectedLang = normalizeLangCode(parsed.detectedLanguage || detectScriptLanguageHint(transcript) || sourceHint);
          asrProvider = attempt.model;
          if (transcript) {
            break;
          }
        } else if (rawText && !rawText.startsWith('{')) {
          transcript = rawText.replace(/^["']|["']$/g, '').trim();
          detectedLang = detectScriptLanguageHint(transcript);
          asrProvider = attempt.model;
          if (transcript) break;
        }
      } catch {
        // seamlessly try next free-tier ASR model
      }
    }
  }

  if (!transcript) {
    return {
      ok: false,
      transcript: '',
      translatedText: '',
      detectedSourceLanguage: detectedLang,
      detectedSourceName: getLanguageSpec(detectedLang)?.nameZh || detectedLang,
      targetLanguage: target,
      provider: asrProvider,
      latencyMs: Date.now() - started,
      error: '未识别到清晰语音，请靠近麦克风重试。',
    };
  }

  // Step 2: Dual-Speed Semantic Translation (polished for natural speech)
  const tr = await translateDualSpeed({
    text: transcript,
    sourceLanguage: detectedLang,
    targetLanguage: target,
    lane: 'semantic_speech',
    mode: input.mode,
    tone: input.tone,
    contextSummary: input.contextSummary,
    glossary: input.glossary,
    speakAudio: input.speakAudio,
    voiceName: input.voiceName,
  });

  const finalLang = normalizeLangCode(tr.detectedSourceLanguage || detectedLang);
  const langSpec = getLanguageSpec(finalLang);

  return {
    ok: tr.ok,
    transcript: tr.cleanedSource || transcript,
    translatedText: tr.translatedText || transcript,
    detectedSourceLanguage: finalLang,
    detectedSourceName: langSpec ? `${langSpec.nameZh} (${langSpec.nameNative})` : finalLang.toUpperCase(),
    targetLanguage: target,
    audioBase64: tr.audioBase64,
    audioMimeType: tr.audioMimeType,
    provider: `${asrProvider} → ${tr.provider}`,
    latencyMs: Date.now() - started,
    error: tr.error,
  };
}

/**
 * Dual-Speed Fusion Translator:
 *  - `fast_caption`: Sub-second speculative captioning for LocalAgreement-2 anti-flicker display.
 *  - `semantic_speech`: Context-aware clause reordering, ASR error correction, glossary enforcement,
 *    and optional simultaneous neural TTS synthesis.
 */
export async function translateDualSpeed(
  input: DualSpeedTranslateInput,
): Promise<DualSpeedTranslateResult> {
  const started = Date.now();
  const rawText = String(input.text || '').trim().slice(0, 4000);
  const target = normalizeLangCode(input.targetLanguage || 'zh');
  const hintedSource =
    input.sourceLanguage && input.sourceLanguage !== 'auto'
      ? normalizeLangCode(input.sourceLanguage)
      : detectScriptLanguageHint(rawText);

  if (!rawText) {
    return {
      ok: false,
      cleanedSource: '',
      translatedText: '',
      detectedSourceLanguage: hintedSource,
      clauseComplete: false,
      provider: 'none',
      latencyMs: 0,
      error: 'Empty text',
    };
  }

  const targetSpec = getLanguageSpec(target);
  const targetName = targetSpec ? `${targetSpec.nameEn} (${targetSpec.nameNative})` : target;

  // Fast caption lane: prioritize raw speed (free race + Gemini minimal)
  if (input.lane === 'fast_caption') {
    const res = await translateTextUniversal({
      text: rawText,
      sourceLanguage: hintedSource,
      targetLanguage: target,
      contextHint: input.contextSummary?.slice(0, 400),
      tone: input.tone,
      glossary: input.glossary,
      skipAiClean: true,
    });
    const outText =
      target === 'zh'
        ? normalizeChineseScript(res.translatedText, 'zh')
        : res.translatedText;
    return {
      ok: res.ok,
      cleanedSource: rawText,
      translatedText: outText,
      detectedSourceLanguage: normalizeLangCode(res.detectedSourceLanguage || hintedSource),
      clauseComplete: isClauseReadyForVoice(rawText),
      provider: res.provider,
      latencyMs: Date.now() - started,
      error: res.error,
    };
  }

  // Semantic speech lane: context-aware disfluency cleanup + natural simultaneous interpretation
  const glossaryLines = (input.glossary || [])
    .slice(0, 24)
    .map((g) => `"${g.source}" => "${g.target}"`)
    .join('; ');
  const recentContext = (input.previousTurns || [])
    .slice(-4)
    .map((t) => `${t.speaker || 'Speaker'}: ${t.source} -> ${t.translated}`)
    .join('\n');

  const modeRoleHint =
    input.mode === 'classroom'
      ? 'Context: University lecture / classroom. Preserve academic precision, professor formulas, and clear didactic phrasing.'
      : input.mode === 'meeting'
        ? 'Context: Executive / international meeting. Preserve crisp business logic, numbers, decisions, and speaker intent.'
        : input.mode === 'call'
          ? 'Context: Live two-way voice call. Keep spoken rhythm natural, concise, warm, and immediately clear when read aloud.'
          : 'Context: Real-time simultaneous interpretation. Sound like a top UN/conference human interpreter.';

  const sysPrompt = [
    `You are ONE Sovereign Voice Interpreter, an elite world-class simultaneous interpreter translating into ${targetName}.`,
    modeRoleHint,
    '1) Silently repair ASR homophone glitches, filler stutters (um/uh/那个/يعني), and broken speech punctuation in `cleanedSource`.',
    '2) Deliver idiomatic, natural spoken-ready `translatedText` that sounds effortless when spoken aloud — reorder clauses cleanly instead of robotic word-for-word translation.',
    '3) Auto-detect the exact spoken source language across ALL global languages (ISO-639-1 code).',
    '4) If the target language is Chinese, use clean Simplified Chinese with natural Chinese punctuation.',
    glossaryLines ? `5) Strictly obey this terminology glossary: ${glossaryLines}.` : '',
    'Return ONLY JSON: {"detectedSourceLanguage":"<iso>","cleanedSource":"<repaired source>","translatedText":"<natural interpretation>","clauseComplete":true}',
  ]
    .filter(Boolean)
    .join(' ');

  const userPrompt = [
    input.contextSummary ? `[Topic Context]\n${input.contextSummary.slice(0, 600)}` : '',
    recentContext ? `[Recent Dialogue]\n${recentContext}` : '',
    `[Current Spoken Utterance]\n${rawText}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  let cleanedSource = rawText;
  let translatedText = '';
  let detectedSourceLanguage = hintedSource;
  let clauseComplete = isClauseReadyForVoice(rawText);
  let provider = 'none';

  // Primary free-tier engine: Gemini 3.5 Flash-Lite -> Gemini Helium -> Gemini 4 Hydrogen
  const ai = getGeminiClient();
  if (ai) {
    for (const modelName of ['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-4-hydrogen'] as const) {
      for (let retry = 0; retry < 2; retry++) {
        try {
          const resp = await withTimeout(
            ai.models.generateContent({
              model: modelName,
              contents: userPrompt,
              config: {
                systemInstruction: sysPrompt,
                ...(modelName === 'gemini-helium'
                  ? {}
                  : {
                      thinkingConfig: {
                        thinkingLevel: modelName === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
                      },
                    }),
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    detectedSourceLanguage: { type: Type.STRING },
                    cleanedSource: { type: Type.STRING },
                    translatedText: { type: Type.STRING },
                    clauseComplete: { type: Type.BOOLEAN },
                  },
                  required: ['detectedSourceLanguage', 'cleanedSource', 'translatedText'],
                },
              },
            }),
            9_000,
          );
          const parsed = extractFirstJsonObject(String(resp.text || ''));
          if (parsed?.translatedText) {
            cleanedSource = String(parsed.cleanedSource || rawText).trim();
            translatedText = String(parsed.translatedText).trim();
            detectedSourceLanguage = normalizeLangCode(parsed.detectedSourceLanguage || hintedSource);
            clauseComplete = typeof parsed.clauseComplete === 'boolean' ? parsed.clauseComplete : clauseComplete;
            provider = `ONE Sovereign · ${modelName}`;
            break;
          }
        } catch (err: any) {
          const isTransient = err?.status === 503 || /503|UNAVAILABLE/i.test(String(err?.message || ''));
          if (isTransient && retry === 0) {
            await new Promise((r) => setTimeout(r, 600));
            continue;
          }
          break;
        }
      }
      if (translatedText) break;
    }
  }

  // Secondary sovereign engine: user's own aiGateway (DeepSeek-V3 / R1 / Custom)
  if (!translatedText) {
    const own = await invokeUserOwnAiJson(sysPrompt, userPrompt, 1000);
    if (own.parsed?.translatedText) {
      cleanedSource = String(own.parsed.cleanedSource || rawText).trim();
      translatedText = String(own.parsed.translatedText).trim();
      detectedSourceLanguage = normalizeLangCode(own.parsed.detectedSourceLanguage || hintedSource);
      provider = `ONE Sovereign · ${own.provider}`;
    }
  }

  // Tertiary zero-key fallback: translateTextUniversal (free dual-lane Google race)
  if (!translatedText) {
    const fallback = await translateTextUniversal({
      text: rawText,
      sourceLanguage: hintedSource,
      targetLanguage: target,
      contextHint: input.contextSummary,
      tone: input.tone,
      glossary: input.glossary,
      skipAiClean: false,
    });
    if (fallback.ok && fallback.translatedText) {
      translatedText = fallback.translatedText;
      detectedSourceLanguage = normalizeLangCode(fallback.detectedSourceLanguage || hintedSource);
      provider = `ONE Sovereign · ${fallback.provider}`;
    } else {
      return {
        ok: false,
        cleanedSource,
        translatedText: '',
        detectedSourceLanguage,
        clauseComplete,
        provider: 'none',
        latencyMs: Date.now() - started,
        error: fallback.error || '翻译引擎暂时不可用，请稍后重试。',
      };
    }
  }

  if (target === 'zh') {
    translatedText = normalizeChineseScript(translatedText, 'zh');
  }

  // Optional simultaneous natural speech synthesis (free-tier Gemini 3.8 Flash-Lite TTS)
  let audioBase64: string | undefined;
  let audioMimeType: string | undefined;
  if (input.speakAudio && translatedText) {
    try {
      const tts = await synthesizeInterpreterSpeech({
        text: translatedText,
        targetLanguage: target,
        voiceName: input.voiceName,
      });
      if (tts.ok && tts.base64Audio) {
        audioBase64 = tts.base64Audio;
        audioMimeType = tts.mimeType;
      }
    } catch {
      // client seamlessly falls back to browser neural Web Speech API
    }
  }

  return {
    ok: true,
    cleanedSource,
    translatedText,
    detectedSourceLanguage,
    clauseComplete,
    audioBase64,
    audioMimeType,
    provider,
    latencyMs: Date.now() - started,
  };
}

/**
 * Self-Learning Live Context Memory Evolution:
 * Runs periodically during Classroom / Meeting sessions to extract:
 *  - Live growing knowledge outline (with Teacher Exam Focus highlights)
 *  - Newly discovered domain glossary terms (fed back into subsequent turns!)
 *  - Rolling topic summary
 */
export async function evolveLiveContextMemory(opts: {
  mode: 'classroom' | 'meeting' | 'realtime' | 'call';
  topicHint?: string;
  targetLanguage?: string;
  segments: Array<{
    speakerLabel?: string;
    sourceText: string;
    translatedText: string;
    startMs?: number;
    sourceLanguage?: string;
  }>;
  existingGlossary?: InterpreterGlossaryEntry[];
}): Promise<EvolvedContextMemory> {
  const targetLang = normalizeLangCode(opts.targetLanguage || 'zh');
  const langName = getLanguageSpec(targetLang)?.nameZh || '简体中文';
  const detectedSet = new Set<string>();
  for (const seg of opts.segments) {
    const code = normalizeLangCode(seg.sourceLanguage || detectScriptLanguageHint(seg.sourceText));
    if (code && code !== 'auto') detectedSet.add(code);
  }

  const transcriptBlock = opts.segments
    .slice(-40)
    .map((s) => {
      const totalSec = Math.floor(Math.max(0, s.startMs || 0) / 1000);
      const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
      const ss = String(totalSec % 60).padStart(2, '0');
      return `[${mm}:${ss}] ${s.speakerLabel || '发言人'}: ${s.sourceText}\n  => ${s.translatedText}`;
    })
    .join('\n');

  if (!transcriptBlock.trim()) {
    return {
      topicTitle: opts.topicHint || (opts.mode === 'classroom' ? '课堂实时脉络' : '会议实时纪要'),
      rollingSummary: '',
      outlinePoints: [],
      discoveredTerms: [],
      detectedLanguages: Array.from(detectedSet),
      provider: 'empty',
    };
  }

  const sysPrompt = [
    `You are the Live Context Evolution Engine for ONE Sovereign Interpreter (${opts.mode} mode).`,
    `Output language for summaries & outline headings: ${langName}.`,
    'Analyze the live transcript so far and extract:',
    '1) `topicTitle`: crisp 6-16 char title capturing the actual subject.',
    '2) `rollingSummary`: concise 2-3 sentence synthesis of what has been covered so far (NO chat-bubble repetition).',
    '3) `outlinePoints`: 3 to 6 structured thematic bullets with `timeLabel`, `heading`, `detail`, and `isExamFocus` (true if teacher emphasized / core decision).',
    '4) `discoveredTerms`: up to 8 high-value specialized terms/acronyms/proper nouns (`source`, `target`, `note`) to improve subsequent recognition and translation accuracy.',
    '5) `relations`: up to 8 evidence-grounded relations between the outline headings. Use relation labels such as 因为/因此/导致/定义为/属于/对比/例证/前提. Never invent an edge when the transcript gives no support.',
    '6) `structuredNotes`: write a concise edited study document. Remove filler words, stutters and immediate repetitions while preserving every substantive claim; do not add facts. Include a title, a 1-3 sentence executive summary, up to 6 sections with timeLabel/heading/thesis/details, up to 6 definitions only when explicitly defined in the transcript, and up to 12 keywords.',
    'Return ONLY valid JSON: {"topicTitle":"...","rollingSummary":"...","outlinePoints":[{"timeLabel":"01:20","heading":"...","detail":"...","isExamFocus":true}],"relations":[{"fromHeading":"...","toHeading":"...","relation":"导致"}],"structuredNotes":{"documentTitle":"...","executiveSummary":"...","sections":[{"timeLabel":"01:20","heading":"...","thesis":"...","details":["..."]}],"definitions":[{"term":"...","definition":"..."}],"keywords":["..."]},"discoveredTerms":[{"source":"...","target":"...","note":"..."}]}',
  ].join(' ');

  const userPrompt = [
    opts.topicHint ? `User Topic Hint: ${opts.topicHint}` : '',
    opts.existingGlossary?.length
      ? `Already known terms: ${opts.existingGlossary.map((g) => g.source).join(', ')}`
      : '',
    `Live Transcript:\n${transcriptBlock.slice(0, 12000)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const ai = getGeminiClient();
  if (ai) {
    for (const modelName of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const) {
      for (let retry = 0; retry < 2; retry++) {
        try {
          const resp = await withTimeout(
            ai.models.generateContent({
              model: modelName,
              contents: userPrompt,
              config: {
                systemInstruction: sysPrompt,
                thinkingConfig: {
                  thinkingLevel: modelName === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
                },
                responseMimeType: 'application/json',
              },
            }),
            12_000,
          );
          const parsed = extractFirstJsonObject(String(resp.text || ''));
          if (parsed) {
            return {
              topicTitle: String(parsed.topicTitle || opts.topicHint || '实时知识脉络').trim(),
              rollingSummary: String(parsed.rollingSummary || '').trim(),
              outlinePoints: Array.isArray(parsed.outlinePoints)
                ? parsed.outlinePoints.slice(0, 8).map((p: any) => ({
                    timeLabel: String(p?.timeLabel || '00:00'),
                    heading: String(p?.heading || '').trim(),
                    detail: String(p?.detail || '').trim(),
                    isExamFocus: Boolean(p?.isExamFocus),
                  })).filter((p: any) => p.heading)
                : [],
              relations: Array.isArray(parsed.relations)
                ? parsed.relations.slice(0, 8).map((r: any) => ({
                    fromHeading: String(r?.fromHeading || '').trim(),
                    toHeading: String(r?.toHeading || '').trim(),
                    relation: String(r?.relation || '').trim().slice(0, 40),
                  })).filter((r: any) => r.fromHeading && r.toHeading && r.relation)
                : [],
              structuredNotes: parsed.structuredNotes && typeof parsed.structuredNotes === 'object' ? {
                documentTitle: String(parsed.structuredNotes.documentTitle || parsed.topicTitle || '实时课堂笔记').trim().slice(0, 160),
                executiveSummary: String(parsed.structuredNotes.executiveSummary || parsed.rollingSummary || '').trim().slice(0, 1800),
                sections: Array.isArray(parsed.structuredNotes.sections)
                  ? parsed.structuredNotes.sections.slice(0, 6).map((section: any) => ({
                      timeLabel: String(section?.timeLabel || '00:00').slice(0, 16),
                      heading: String(section?.heading || '').trim().slice(0, 160),
                      thesis: String(section?.thesis || '').trim().slice(0, 1000),
                      details: Array.isArray(section?.details) ? section.details.map((item: any) => String(item || '').trim().slice(0, 400)).filter(Boolean).slice(0, 5) : [],
                    })).filter((section: any) => section.heading)
                  : [],
                definitions: Array.isArray(parsed.structuredNotes.definitions)
                  ? parsed.structuredNotes.definitions.slice(0, 6).map((item: any) => ({
                      term: String(item?.term || '').trim().slice(0, 100),
                      definition: String(item?.definition || '').trim().slice(0, 500),
                    })).filter((item: any) => item.term && item.definition)
                  : [],
                keywords: Array.isArray(parsed.structuredNotes.keywords)
                  ? parsed.structuredNotes.keywords.map((item: any) => String(item || '').trim().slice(0, 80)).filter(Boolean).slice(0, 12)
                  : [],
              } : undefined,
              discoveredTerms: Array.isArray(parsed.discoveredTerms)
                ? parsed.discoveredTerms.slice(0, 10).map((t: any) => ({
                    source: String(t?.source || '').trim(),
                    target: String(t?.target || '').trim(),
                    note: String(t?.note || '').trim() || undefined,
                  })).filter((t: any) => t.source && t.target)
                : [],
              detectedLanguages: Array.from(detectedSet),
              provider: `ONE Sovereign · ${modelName}`,
            };
          }
          break;
        } catch (err: any) {
          const isTransient = err?.status === 503 || /503|UNAVAILABLE/i.test(String(err?.message || ''));
          if (isTransient && retry === 0) {
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }
          break;
        }
      }
    }
  }

  const own = await invokeUserOwnAiJson(sysPrompt, userPrompt, 1600);
  if (own.parsed) {
    const p = own.parsed;
    return {
      topicTitle: String(p.topicTitle || opts.topicHint || '实时知识脉络').trim(),
      rollingSummary: String(p.rollingSummary || '').trim(),
      outlinePoints: Array.isArray(p.outlinePoints)
        ? p.outlinePoints.slice(0, 8).map((x: any) => ({
            timeLabel: String(x?.timeLabel || '00:00'),
            heading: String(x?.heading || '').trim(),
            detail: String(x?.detail || '').trim(),
            isExamFocus: Boolean(x?.isExamFocus),
          })).filter((x: any) => x.heading)
        : [],
      relations: Array.isArray(p.relations)
        ? p.relations.slice(0, 8).map((r: any) => ({
            fromHeading: String(r?.fromHeading || '').trim(),
            toHeading: String(r?.toHeading || '').trim(),
            relation: String(r?.relation || '').trim().slice(0, 40),
          })).filter((r: any) => r.fromHeading && r.toHeading && r.relation)
        : [],
              structuredNotes: p.structuredNotes && typeof p.structuredNotes === 'object' ? {
                documentTitle: String(p.structuredNotes.documentTitle || p.topicTitle || '实时课堂笔记').trim().slice(0, 160),
                executiveSummary: String(p.structuredNotes.executiveSummary || p.rollingSummary || '').trim().slice(0, 1800),
                sections: Array.isArray(p.structuredNotes.sections)
                  ? p.structuredNotes.sections.slice(0, 6).map((section: any) => ({
                      timeLabel: String(section?.timeLabel || '00:00').slice(0, 16),
                      heading: String(section?.heading || '').trim().slice(0, 160),
                      thesis: String(section?.thesis || '').trim().slice(0, 1000),
                      details: Array.isArray(section?.details) ? section.details.map((item: any) => String(item || '').trim().slice(0, 400)).filter(Boolean).slice(0, 5) : [],
                    })).filter((section: any) => section.heading)
                  : [],
                definitions: Array.isArray(p.structuredNotes.definitions)
                  ? p.structuredNotes.definitions.slice(0, 6).map((item: any) => ({
                      term: String(item?.term || '').trim().slice(0, 100),
                      definition: String(item?.definition || '').trim().slice(0, 500),
                    })).filter((item: any) => item.term && item.definition)
                  : [],
                keywords: Array.isArray(p.structuredNotes.keywords)
                  ? p.structuredNotes.keywords.map((item: any) => String(item || '').trim().slice(0, 80)).filter(Boolean).slice(0, 12)
                  : [],
              } : undefined,
      discoveredTerms: Array.isArray(p.discoveredTerms)
        ? p.discoveredTerms.slice(0, 10).map((t: any) => ({
            source: String(t?.source || '').trim(),
            target: String(t?.target || '').trim(),
            note: String(t?.note || '').trim() || undefined,
          })).filter((t: any) => t.source && t.target)
        : [],
      detectedLanguages: Array.from(detectedSet),
      provider: own.provider,
    };
  }

  // Deterministic lightweight outline fallback
  const fallbackPoints = opts.segments.slice(-5).map((s) => {
    const sec = Math.floor(Math.max(0, s.startMs || 0) / 1000);
    return {
      timeLabel: `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`,
      heading: (s.translatedText || s.sourceText).slice(0, 26),
      detail: s.translatedText || s.sourceText,
      isExamFocus: false,
    };
  });
  return {
    topicTitle: opts.topicHint || (opts.mode === 'classroom' ? '课堂实时脉络' : '会议实时纪要'),
    rollingSummary: opts.segments.slice(-3).map((s) => s.translatedText || s.sourceText).join(' '),
    outlinePoints: fallbackPoints,
    relations: [],
    structuredNotes: {
      documentTitle: opts.topicHint || (opts.mode === 'classroom' ? '实时课堂笔记' : '实时结构化纪要'),
      executiveSummary: opts.segments.slice(-3).map((segment) => segment.translatedText || segment.sourceText).join(' ').slice(0, 900),
      sections: fallbackPoints.slice(-4).map((point) => ({
        timeLabel: point.timeLabel,
        heading: point.heading,
        thesis: point.detail,
        details: [],
      })),
      definitions: [],
      keywords: [],
    },
    discoveredTerms: [],
    detectedLanguages: Array.from(detectedSet),
    provider: 'local-heuristic',
  };
}

/**
 * Live "Ask this Class / Meeting" Q&A Copilot grounded strictly in session transcript.
 */
export async function askSessionCopilot(opts: {
  question: string;
  mode: string;
  targetLanguage?: string;
  segments: Array<{ speakerLabel?: string; sourceText: string; translatedText: string; startMs?: number }>;
}): Promise<{ ok: boolean; answer: string; provider: string }> {
  const q = String(opts.question || '').trim().slice(0, 1200);
  if (!q) return { ok: false, answer: '请输入您想针对本场内容提问的问题。', provider: 'none' };

  const targetLang = normalizeLangCode(opts.targetLanguage || 'zh');
  const langName = getLanguageSpec(targetLang)?.nameZh || '简体中文';
  const contextLines = opts.segments
    .slice(-80)
    .map((s) => {
      const sec = Math.floor(Math.max(0, s.startMs || 0) / 1000);
      const ts = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
      return `[${ts}] ${s.speakerLabel || '发言人'}: ${s.sourceText} | ${s.translatedText}`;
    })
    .join('\n');

  const sysPrompt = `You are the live classroom & meeting study assistant for ONE Sovereign Interpreter. Answer strictly based on the provided transcript in ${langName}. Cite exact timestamps like [04:12] whenever referencing what the teacher/speaker said. Be concise, clear, and well-structured.`;
  const userPrompt = `Transcript:\n${contextLines.slice(0, 16000) || '(No transcript yet)'}\n\nUser Question:\n${q}`;

  const ai = getGeminiClient();
  if (ai) {
    for (const modelName of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const) {
      for (let retry = 0; retry < 2; retry++) {
        try {
          const resp = await withTimeout(
            ai.models.generateContent({
              model: modelName,
              contents: userPrompt,
              config: {
                systemInstruction: sysPrompt,
                thinkingConfig: {
                  thinkingLevel: modelName === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
                },
              },
            }),
            14_000,
          );
          const text = String(resp.text || '').trim();
          if (text) return { ok: true, answer: text, provider: `ONE Sovereign · ${modelName}` };
          break;
        } catch (err: any) {
          const isTransient = err?.status === 503 || /503|UNAVAILABLE/i.test(String(err?.message || ''));
          if (isTransient && retry === 0) {
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }
          break;
        }
      }
    }
  }

  const models = aiGateway
    .getModels()
    .filter((m) => m && ((m as any).status === 'active' || (m as any).enabled) && m.id !== 'gemini-free');
  for (const m of models.slice(0, 2)) {
    try {
      const res = await withTimeout(
        aiGateway.generateContent(
          m.id,
          userPrompt,
          sysPrompt,
          undefined,
          undefined,
          1200,
          { temperature: 0.3 },
        ),
        14_000,
      );
      if (res.success && res.content?.trim()) {
        return { ok: true, answer: res.content.trim(), provider: `Own:${m.name || m.id}` };
      }
    } catch {}
  }

  return {
    ok: false,
    answer: '当前暂无可用的 AI 问答通道，请稍后再试。',
    provider: 'none',
  };
}
