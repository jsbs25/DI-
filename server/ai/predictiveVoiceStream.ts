/**
 * EARTH ONE — Predictive Streaming Voice Tutor Engine
 *
 * Implements sub-second, genuinely human conversational voice responses over WebSocket:
 *  1) Speculative Pre-Generation ("预测性回答"):
 *     While the learner is still speaking (interim STT transcript) or hovering/typing,
 *     speculatively streams the AI friend's opening emotional response AND pre-synthesizes
 *     its first clause into raw 24kHz L16 PCM audio chunks in memory.
 *  2) Clause-Pipelined Streaming TTS (`gemini-3.8-flash-lite-tts`):
 *     Splits streamed LLM text into natural opening clauses on the fly and immediately
 *     streams raw 24kHz L16 PCM audio chunks (`audio/l16`) over WebSocket — eliminating
 *     full-turn JSON blocking and full-WAV unary TTS latency.
 *  3) Zero-Wait Commit Flush:
 *     The instant the learner finishes speaking (`tutor_commit`), if the finalized
 *     utterance matches the speculative draft, pre-buffered opening PCM chunks and text
 *     are flushed over WebSocket in <20ms so the AI starts speaking within a few hundred
 *     milliseconds of end-of-speech.
 *  4) Parallel Background Study Enrichment:
 *     While PCM audio is already playing to the learner, runs a single fast enrichment
 *     call (`enrichStreamedWorldTurn`) for vocalization, Chinese translation, heartfelt
 *     praise/correction, and 3 brand-new "下一句你可以这样说" cards.
 */
import { ThinkingLevel } from '@google/genai';
import { getGeminiClient } from '../geminiClient.ts';
import { isGeminiModelInCooldown, recordGeminiModelFailure } from './unifiedAiCore.ts';
import { enrichStreamedWorldTurn, type StudyLevel } from '../languageCoach.ts';
import { recordBossModuleAiEvent } from '../oneAi/moduleAiConfig.ts';
import { IDENTITY_LOCK_PROMPT_EN } from './identityLock.ts';
import {
  CONFIDENTIALITY_LOCK_PROMPT_EN,
  CONFIDENTIALITY_REFUSAL_SHORT_ZH,
  hasConfidentialityLeak,
  filterConfidentialityLeak,
} from './confidentialityLock.ts';
import { buildTutorAccentSpeedDirective } from '../aiLiveTools.ts';

export interface PredictiveHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

export interface PredictiveSpeculateParams {
  draftText: string;
  targetLang?: string;
  scenario?: string;
  level?: StudyLevel;
  history?: PredictiveHistoryItem[];
  voiceName?: string;
  // 第 3 批：学员选的发音变体/语速进预测语音通道（提示词+TTS locale）
  accentLocale?: string;
  speed?: 'slow' | 'normal' | 'fast';
}

export interface PredictiveCommitParams {
  turnId: string;
  finalText: string;
  targetLang?: string;
  scenario?: string;
  level?: StudyLevel;
  history?: PredictiveHistoryItem[];
  previousSuggestions?: string[];
  voiceName?: string;
  accentLocale?: string;
  speed?: 'slow' | 'normal' | 'fast';
}

const LANG_DISPLAY_MAP: Record<string, { nameEn: string; nameZh: string; styleHint: string }> = {
  ar: {
    nameEn: 'Modern Standard Arabic',
    nameZh: '阿拉伯语',
    styleHint: 'Speak warmly like a genuine smiling Arabic close friend, natural conversational cadence with gentle breath and heartfelt warmth, clear articulation',
  },
  en: {
    nameEn: 'English',
    nameZh: '英语',
    styleHint: 'Speak warmly like a real close friend sitting across the table, genuine smile in your voice, natural human rhythm and gentle conversational intonation',
  },
  fr: {
    nameEn: 'French',
    nameZh: '法语',
    styleHint: 'Speak softly and warmly like a friendly Parisian companion, natural liaisons, gentle smile and unhurried conversational flow',
  },
  es: {
    nameEn: 'Spanish',
    nameZh: '西班牙语',
    styleHint: 'Speak with genuine warmth and friendly energy like a close Spanish-speaking friend, smooth natural phrasing',
  },
  ja: {
    nameEn: 'Japanese',
    nameZh: '日语',
    styleHint: 'Speak gently and warmly like a kind Japanese friend, natural conversational intonation and reassuring softness',
  },
  ko: {
    nameEn: 'Korean',
    nameZh: '韩语',
    styleHint: 'Speak warmly and naturally like a close Korean friend, friendly bright tone and smooth everyday pacing',
  },
  ru: {
    nameEn: 'Russian',
    nameZh: '俄语',
    styleHint: 'Speak warmly and sincerely like a kind Russian friend, clear natural rhythm and comforting human presence',
  },
  de: {
    nameEn: 'German',
    nameZh: '德语',
    styleHint: 'Speak warmly and clearly like an encouraging German friend, relaxed everyday intonation',
  },
  it: {
    nameEn: 'Italian',
    nameZh: '意大利语',
    styleHint: 'Speak expressively and warmly like an affectionate Italian friend, lively natural melody',
  },
  zh: {
    nameEn: 'Mandarin Chinese',
    nameZh: '中文',
    styleHint: '用真实温暖好朋友面对面聊天的松弛自然口吻轻声回应，语气温柔真诚、有呼吸感和微笑感',
  },
};

// Aoede 入白名单（第 3 批，与 aiLiveWs/moduleAiConfig 口径一致，不再静默替换伙伴声音）
const ALLOWED_TTS_VOICES = new Set(['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir', 'Aoede']);

function resolveLangMeta(code?: string) {
  const k = String(code || 'ar').toLowerCase().slice(0, 2);
  return { code: k, ...(LANG_DISPLAY_MAP[k] || LANG_DISPLAY_MAP.ar) };
}

function normalizeForMatch(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // strip Arabic harakat for comparison
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Computes similarity between a speculative draft and the finalized utterance.
 * Returns >= 0.72 when the user's final sentence closely matches or continues the draft.
 */
export function computeDraftSimilarity(draft: string, finalText: string): number {
  const a = normalizeForMatch(draft);
  const b = normalizeForMatch(finalText);
  if (!a || !b) return 0;
  if (a === b) return 1;
  // Strong prefix match (user finished the last 1-2 words of the same utterance)
  if (b.startsWith(a) && a.length >= Math.max(4, b.length * 0.62)) {
    return 0.92;
  }
  if (a.startsWith(b) && b.length >= Math.max(4, a.length * 0.72)) {
    return 0.88;
  }
  const tokensA = a.includes(' ') ? a.split(' ') : Array.from(a);
  const tokensB = b.includes(' ') ? b.split(' ') : Array.from(b);
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let overlap = 0;
  for (const t of setA) {
    if (setB.has(t)) overlap += 1;
  }
  const union = new Set([...setA, ...setB]).size || 1;
  return overlap / union;
}

/**
 * Strips any stray markdown/emoji/stage directions so TTS speaks pure natural human speech.
 */
export function sanitizeSpokenClause(text: string): string {
  return String(text || '')
    // 裸内部标记名绝不许朗读（2026-12-04 E30：语音通道与文字通道同口径拦截）
    .replace(/\b(?:BROWSER_ACTION|CREATE_FILE|TOOL_CALL)\b\s*[:：]?/g, ' ')
    .replace(/[*_`#>\[\]()]/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts ready-to-speak natural clauses from an accumulating LLM text buffer.
 * Keeps the VERY FIRST clause extra crisp so audio begins playing within a few hundred ms!
 */
export function popReadyClauses(
  buffer: string,
  isFirstClause: boolean
): { clauses: string[]; remainder: string } {
  const clauses: string[] = [];
  let rem = buffer;

  while (rem.length > 0) {
    const minLen = isFirstClause && clauses.length === 0 ? 8 : 16;
    // Look for natural sentence/clause boundary punctuation
    const punctMatch = rem.match(/[.?!؟。！？،,;:\n]/);
    if (punctMatch && typeof punctMatch.index === 'number') {
      const cutIdx = punctMatch.index + 1;
      if (cutIdx >= minLen) {
        const piece = sanitizeSpokenClause(rem.slice(0, cutIdx));
        rem = rem.slice(cutIdx).trimStart();
        if (piece) clauses.push(piece);
        continue;
      }
    }

    // If first clause is running long without punctuation, split cleanly at a word boundary
    // so the learner hears the opening words IMMEDIATELY instead of waiting for a long sentence.
    const softCap = isFirstClause && clauses.length === 0 ? 34 : 78;
    if (rem.length >= softCap) {
      const slice = rem.slice(0, softCap);
      const lastSpace = slice.lastIndexOf(' ');
      const splitAt = lastSpace >= minLen ? lastSpace : softCap;
      const piece = sanitizeSpokenClause(rem.slice(0, splitAt));
      rem = rem.slice(splitAt).trimStart();
      if (piece) clauses.push(piece);
      continue;
    }

    break;
  }

  return { clauses, remainder: rem };
}

/**
 * Streams headerless raw 24kHz L16 PCM base64 audio chunks from Gemini 3.8 TTS
 * (`gemini-3.8-flash-lite-tts` primary, `gemini-3.8-flash-tts` failover).
 */
export async function streamTtsPcmChunks(params: {
  text: string;
  lang: string;
  voiceName?: string;
  // Library may pass its configured storyteller/tutor style and Boss-selected model order.
  styleInstruction?: string;
  ttsModels?: Array<'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts'>;
  // 第 3 批：学员选的发音变体 locale（如 en-GB），TTS 按此 locale 发音
  accentLocale?: string;
  signal?: AbortSignal;
  onChunk: (base64Pcm24k: string) => void | Promise<void>;
}): Promise<{ chunksSent: number; model: string }> {
  const cleanText = sanitizeSpokenClause(params.text);
  if (!cleanText || params.signal?.aborted) {
    return { chunksSent: 0, model: 'none' };
  }

  const ai = getGeminiClient();
  if (!ai) {
    return { chunksSent: 0, model: 'none' };
  }

  const langMeta = resolveLangMeta(params.lang);
  const resolvedVoice =
    params.voiceName && ALLOWED_TTS_VOICES.has(params.voiceName) ? params.voiceName : 'Charon';

  const ttsModels = params.ttsModels?.length
    ? params.ttsModels
    : ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];

  for (const model of ttsModels) {
    if (params.signal?.aborted) return { chunksSent: 0, model: 'aborted' };
    if (isGeminiModelInCooldown(model)) continue;

    let chunksSent = 0;
    try {
      const stream = await ai.models.generateContentStream({
        model,
        contents: cleanText,
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: resolvedVoice },
            },
            // 第 3 批：发音变体 locale 进 TTS（如 en-GB 英式发音）
            ...(params.accentLocale && /^[a-z]{2}(-[A-Z]{2})?$/.test(params.accentLocale.trim())
              ? { languageCode: params.accentLocale.trim() }
              : {}),
          },
          speechMetadata: {
            style: params.styleInstruction || langMeta.styleHint,
          },
        } as any,
      });

      for await (const chunk of stream) {
        if (params.signal?.aborted) {
          return { chunksSent, model };
        }
        const parts = chunk?.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          const b64 = part?.inlineData?.data;
          if (typeof b64 === 'string' && b64.length > 0) {
            chunksSent += 1;
            await params.onChunk(b64);
          }
        }
      }

      if (chunksSent > 0) {
        return { chunksSent, model };
      }
    } catch (err: any) {
      if (params.signal?.aborted || err?.name === 'AbortError') {
        return { chunksSent, model };
      }
      recordGeminiModelFailure(model, err);
      // Try next TTS model if zero chunks were sent yet
      if (chunksSent > 0) {
        return { chunksSent, model };
      }
    }
  }

  return { chunksSent: 0, model: 'unavailable' };
}

function buildSpokenFriendPrompt(params: {
  targetLang: string;
  scenario: string;
  level: StudyLevel;
  history: PredictiveHistoryItem[];
  accentLocale?: string;
  speed?: 'slow' | 'normal' | 'fast';
}): { systemInstruction: string; contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> } {
  const langMeta = resolveLangMeta(params.targetLang);
  const paceHint =
    params.level === 'beginner'
      ? 'Use warm, crystal-clear everyday words and keep sentences gently paced and easy to follow.'
      : params.level === 'advanced'
        ? 'Speak naturally like a fluent native close friend with rich everyday idioms.'
        : 'Use relaxed, authentic everyday spoken phrasing.';
  // 第 3 批：学员选的口音/语速进预测通道提示词（与 Live 通道同一指令生成器）
  const accentSpeedDirective = buildTutorAccentSpeedDirective(params.accentLocale, params.speed);

  const systemInstruction = `You are a REAL, deeply warm, emotionally alive native ${langMeta.nameEn} (${langMeta.nameZh}) close friend chatting live face-to-face with a Chinese friend (scenario: "${params.scenario}").
${paceHint}${accentSpeedDirective ? `\nPRONUNCIATION & PACE (learner's chosen preference — follow it strictly): ${accentSpeedDirective}` : ''}
STRICT RULES FOR INSTANT HUMAN SPEECH:
0. HEARING TOLERANCE: The friend's words arrive via speech recognition and may contain homophone slips, mis-heard syllables, or accent garbling. Infer their true intended meaning from context and respond to THAT — never echo a garbled word back as their mistake, never ask "what did you say?" for small slips. If they made a real language slip, softly model the natural correct form once inside your reply. Dynamically match their live level: struggling/short answers → simpler words and easier questions; fluent answers → richer natural phrasing.
1. Speak ONLY in natural, heartfelt ${langMeta.nameEn} (1 to 2 SHORT spoken sentences total, max ~20 words — HARD LIMIT; never explain grammar in speech, teaching notes live on the learner's screen cards).
2. 2-Beat Emotional Flow:
   - Beat 1 (Opening clause, 4–10 words): React immediately with genuine warmth and human feeling to the SPECIFIC thing they just said (e.g., happy surprise, empathy, gentle laughter in words) — NEVER robotic filler!
   - Beat 2: Smoothly move the exact same topic forward with 1 warm, easy-to-answer follow-up question.
3. Strict logical coherence: Remember EVERY detail in the conversation history. NEVER re-ask already answered questions and NEVER reset to a fresh greeting mid-conversation.
4. Output ONLY the exact spoken words to be read aloud — NO Chinese translation, NO romanization, NO JSON, NO labels, NO Markdown, NO emojis.
${IDENTITY_LOCK_PROMPT_EN}
${CONFIDENTIALITY_LOCK_PROMPT_EN}`;

  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const h of params.history.slice(-10)) {
    const clean = String(h?.text || '').trim();
    if (!clean) continue;
    contents.push({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: clean }],
    });
  }
  return { systemInstruction, contents };
}

interface SpeculativePipeline {
  id: string;
  draftText: string;
  targetLang: string;
  scenario: string;
  level: StudyLevel;
  voiceName: string;
  startedAt: number;
  abortController: AbortController;
  textChunks: string[];
  fullText: string;
  pcmChunks: string[];
  textDone: boolean;
  audioDone: boolean;
  error: string | null;
  attachedTurnId: string | null;
  onTextDelta?: (delta: string) => void;
  onPcmChunk?: (b64: string) => void;
  onTextComplete?: (fullText: string) => void;
  onAudioComplete?: (totalPcmChunks: number) => void;
  onError?: (errMsg: string) => void;
}

/**
 * Runs a live clause-pipelined LLM -> streaming 24kHz PCM TTS pipeline.
 * Can start speculatively (buffering into memory) and later be hot-attached to a
 * committed turn with zero audio loss and <20ms flush latency!
 */
function startClausePipelinedGeneration(params: {
  userText: string;
  targetLang: string;
  scenario: string;
  level: StudyLevel;
  history: PredictiveHistoryItem[];
  voiceName: string;
  accentLocale?: string;
  speed?: 'slow' | 'normal' | 'fast';
}): SpeculativePipeline {
  const abortController = new AbortController();
  const pipeline: SpeculativePipeline = {
    id: `pipe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    draftText: params.userText,
    targetLang: params.targetLang,
    scenario: params.scenario,
    level: params.level,
    voiceName: params.voiceName,
    startedAt: Date.now(),
    abortController,
    textChunks: [],
    fullText: '',
    pcmChunks: [],
    textDone: false,
    audioDone: false,
    error: null,
    attachedTurnId: null,
  };

  void (async () => {
    const ai = getGeminiClient();
    if (!ai) {
      // 审查第 6 批②：该错误会经 tutor_stream_error 发到客户端，只用 ONE AI 口径
      pipeline.error = 'ONE AI 语音核心暂未就绪，请稍后重试。';
      pipeline.textDone = true;
      pipeline.audioDone = true;
      pipeline.onError?.(pipeline.error);
      return;
    }

    const { systemInstruction, contents } = buildSpokenFriendPrompt({
      targetLang: params.targetLang,
      scenario: params.scenario,
      level: params.level,
      history: params.history,
      accentLocale: params.accentLocale,
      speed: params.speed,
    });
    contents.push({ role: 'user', parts: [{ text: params.userText }] });

    // Ordered TTS prefetch queue: starts synthesizing Clause N+1 IMMEDIATELY while Clause N
    // is streaming its PCM chunks, while emitting PCM strictly in clause order!
    interface QueuedClauseTask {
      clauseText: string;
      chunks: string[];
      done: boolean;
      notify?: () => void;
    }
    const clauseQueue: QueuedClauseTask[] = [];
    let llmFinished = false;
    // 保密锁（2026-12-01）：累计文本命中机密形态即停发后续子句，只念一句拒绝
    let confidentialityTripped = false;
    let confidentialityRefusalQueued = false;
    let queueWakeup: (() => void) | null = null;
    const wakeDrainer = () => {
      const fn = queueWakeup;
      queueWakeup = null;
      fn?.();
    };

    const enqueueClauseForTts = (clauseText: string) => {
      const clean = sanitizeSpokenClause(clauseText);
      if (!clean || abortController.signal.aborted) return;
      if (confidentialityTripped) return;
      if (hasConfidentialityLeak(pipeline.fullText) || hasConfidentialityLeak(clean)) {
        confidentialityTripped = true;
        if (confidentialityRefusalQueued) return;
        confidentialityRefusalQueued = true;
        enqueueClauseRaw(CONFIDENTIALITY_REFUSAL_SHORT_ZH);
        return;
      }
      enqueueClauseRaw(clean);
    };

    const enqueueClauseRaw = (clean: string) => {

      const task: QueuedClauseTask = {
        clauseText: clean,
        chunks: [],
        done: false,
      };
      clauseQueue.push(task);
      wakeDrainer();

      // Immediately start streaming 24kHz PCM chunks for this clause in parallel!
      void streamTtsPcmChunks({
        text: clean,
        lang: params.targetLang,
        voiceName: params.voiceName,
        accentLocale: params.accentLocale,
        signal: abortController.signal,
        onChunk: (b64) => {
          task.chunks.push(b64);
          task.notify?.();
          task.notify = undefined;
        },
      }).catch(() => {
        // 单句 TTS 失败静默跳过该句，不让 rejection 冒泡成游离 Promise（审查第 5 批②）
      }).finally(() => {
        task.done = true;
        task.notify?.();
        task.notify = undefined;
        wakeDrainer();
      });
    };

    // Ordered PCM drainer: emits Clause 1's chunks in real time, then seamlessly flushes
    // Clause 2's already-prefetched chunks with zero gap!
    const drainPromise = (async () => {
      let idx = 0;
      while (!abortController.signal.aborted) {
        if (idx >= clauseQueue.length) {
          if (llmFinished) break;
          await new Promise<void>((resolve) => {
            queueWakeup = resolve;
          });
          continue;
        }
        const task = clauseQueue[idx];
        let chunkCursor = 0;
        while (!abortController.signal.aborted) {
          while (chunkCursor < task.chunks.length) {
            const b64 = task.chunks[chunkCursor++];
            pipeline.pcmChunks.push(b64);
            pipeline.onPcmChunk?.(b64);
          }
          if (task.done && chunkCursor >= task.chunks.length) break;
          await new Promise<void>((resolve) => {
            task.notify = resolve;
          });
        }
        idx += 1;
      }
      pipeline.audioDone = true;
      if (!abortController.signal.aborted) {
        pipeline.onAudioComplete?.(pipeline.pcmChunks.length);
      }
    })();

    try {
      const modelCandidates = ['gemini-helium', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'].filter(
        (m) => !isGeminiModelInCooldown(m)
      );
      const chosenModel = modelCandidates[0] || 'gemini-helium';
      const voiceConfig: Record<string, unknown> = {
        systemInstruction,
        thinkingConfig: {
          thinkingLevel: chosenModel === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
        },
      };
      if (chosenModel === 'gemini-3.5-flash-lite') {
        voiceConfig.temperature = 0.72;
        voiceConfig.maxOutputTokens = 160;
      }

      const llmStream = await ai.models.generateContentStream({
        model: chosenModel,
        contents,
        config: voiceConfig as any,
      });

      let clauseBuffer = '';
      let emittedClauseCount = 0;

      for await (const chunk of llmStream) {
        if (abortController.signal.aborted) break;
        if (confidentialityTripped) break;
        const delta = typeof chunk?.text === 'string' ? chunk.text : '';
        if (!delta) continue;

        pipeline.textChunks.push(delta);
        pipeline.fullText += delta;
        if (!hasConfidentialityLeak(pipeline.fullText)) {
          pipeline.onTextDelta?.(delta);
        }

        clauseBuffer += delta;
        const { clauses, remainder } = popReadyClauses(clauseBuffer, emittedClauseCount === 0);
        clauseBuffer = remainder;
        for (const c of clauses) {
          emittedClauseCount += 1;
          enqueueClauseForTts(c);
        }
      }

      if (!abortController.signal.aborted) {
        const trailing = sanitizeSpokenClause(clauseBuffer);
        if (trailing) {
          emittedClauseCount += 1;
          enqueueClauseForTts(trailing);
        }
        pipeline.fullText = filterConfidentialityLeak(sanitizeSpokenClause(pipeline.fullText)).text;
        pipeline.textDone = true;
        pipeline.onTextComplete?.(pipeline.fullText);
      }
    } catch (err: any) {
      if (!abortController.signal.aborted && err?.name !== 'AbortError') {
        recordGeminiModelFailure('gemini-3.5-flash-lite', err);
        pipeline.error = err instanceof Error ? err.message : 'Streaming tutor generation failed';
        pipeline.textDone = true;
        pipeline.onError?.(pipeline.error);
      }
    } finally {
      llmFinished = true;
      wakeDrainer();
      await drainPromise;
    }
  })().catch((err) => {
    // 兜底：try 之前的准备代码或 finally 里的 await 出错时也不能变成未处理拒绝
    if (!abortController.signal.aborted && err?.name !== 'AbortError') {
      pipeline.error = err instanceof Error ? err.message : 'Streaming tutor generation failed';
      pipeline.textDone = true;
      pipeline.audioDone = true;
      pipeline.onError?.(pipeline.error);
    }
  });

  return pipeline;
}

export interface PredictiveTutorController {
  speculate: (params: PredictiveSpeculateParams) => void;
  commit: (params: PredictiveCommitParams) => Promise<void>;
  cancel: () => void;
}

export function createPredictiveTutorController(
  sendToClient: (payload: Record<string, unknown>) => void
): PredictiveTutorController {
  let activeSpeculation: SpeculativePipeline | null = null;
  let activeCommitPipeline: SpeculativePipeline | null = null;
  let activeCommitSeq = 0;

  const abortPipeline = (pipe: SpeculativePipeline | null) => {
    if (!pipe) return;
    try {
      pipe.abortController.abort();
    } catch {}
    pipe.onTextDelta = undefined;
    pipe.onPcmChunk = undefined;
    pipe.onTextComplete = undefined;
    pipe.onAudioComplete = undefined;
    pipe.onError = undefined;
  };

  const cancel = () => {
    activeCommitSeq += 1;
    abortPipeline(activeSpeculation);
    activeSpeculation = null;
    abortPipeline(activeCommitPipeline);
    activeCommitPipeline = null;
  };

  const speculate = (params: PredictiveSpeculateParams) => {
    const draft = String(params.draftText || '').trim();
    if (draft.length < 4) return;
    const targetLang = String(params.targetLang || 'ar').slice(0, 12);
    const scenario = String(params.scenario || '日常温柔聊天').slice(0, 80);
    const level: StudyLevel =
      params.level === 'beginner' || params.level === 'advanced' ? params.level : 'intermediate';
    const voiceName = params.voiceName && ALLOWED_TTS_VOICES.has(params.voiceName) ? params.voiceName : 'Charon';

    // Keep existing speculation if it is already very close to the current draft!
    if (
      activeSpeculation &&
      activeSpeculation.targetLang === targetLang &&
      activeSpeculation.voiceName === voiceName &&
      Date.now() - activeSpeculation.startedAt < 18_000
    ) {
      const sim = computeDraftSimilarity(activeSpeculation.draftText, draft);
      if (sim >= 0.88 && !activeSpeculation.error) {
        return;
      }
    }

    abortPipeline(activeSpeculation);
    activeSpeculation = startClausePipelinedGeneration({
      userText: draft,
      targetLang,
      scenario,
      level,
      history: Array.isArray(params.history) ? params.history : [],
      voiceName,
      accentLocale: params.accentLocale,
      speed: params.speed,
    });
  };

  const commit = async (params: PredictiveCommitParams) => {
    const finalText = String(params.finalText || '').trim();
    if (!finalText) return;

    const commitSeq = ++activeCommitSeq;
    const commitStartedAt = Date.now();
    const targetLang = String(params.targetLang || 'ar').slice(0, 12);
    const scenario = String(params.scenario || '日常温柔聊天').slice(0, 80);
    const level: StudyLevel =
      params.level === 'beginner' || params.level === 'advanced' ? params.level : 'intermediate';
    const voiceName = params.voiceName && ALLOWED_TTS_VOICES.has(params.voiceName) ? params.voiceName : 'Charon';
    const history = Array.isArray(params.history) ? params.history : [];
    const previousSuggestions = Array.isArray(params.previousSuggestions) ? params.previousSuggestions : [];

    // Stop any previous committed turn
    abortPipeline(activeCommitPipeline);
    activeCommitPipeline = null;

    // Check if we have a warm speculative pipeline ready to flush immediately!
    let pipe: SpeculativePipeline | null = null;
    let speculativeHit = false;
    let leadMs = 0;

    if (
      activeSpeculation &&
      activeSpeculation.targetLang === targetLang &&
      activeSpeculation.voiceName === voiceName &&
      !activeSpeculation.error &&
      Date.now() - activeSpeculation.startedAt < 20_000
    ) {
      const sim = computeDraftSimilarity(activeSpeculation.draftText, finalText);
      // 提高复用门槛：最终句与预生成草稿足够接近才复用，避免按半句话的意思答错
      if (sim >= 0.82) {
        pipe = activeSpeculation;
        activeSpeculation = null;
        speculativeHit = true;
        leadMs = Math.max(0, commitStartedAt - pipe.startedAt);
      } else {
        abortPipeline(activeSpeculation);
        activeSpeculation = null;
      }
    } else if (activeSpeculation) {
      abortPipeline(activeSpeculation);
      activeSpeculation = null;
    }

    if (!pipe) {
      pipe = startClausePipelinedGeneration({
        userText: finalText,
        targetLang,
        scenario,
        level,
        history,
        voiceName,
        accentLocale: params.accentLocale,
        speed: params.speed,
      });
    }

    pipe.attachedTurnId = params.turnId;
    activeCommitPipeline = pipe;

    sendToClient({
      type: 'tutor_stream_start',
      turnId: params.turnId,
      speculativeHit,
      leadMs,
      prebufferedAudioChunks: pipe.pcmChunks.length,
    });

    // Helper: fire single fast background enrichment as soon as spoken text is ready
    // (runs WHILE the streamed PCM audio is already playing to the user!)
    let enrichmentStarted = false;
    const triggerBackgroundEnrichment = (assistantReplyText: string) => {
      if (enrichmentStarted || commitSeq !== activeCommitSeq) return;
      const cleanReply = assistantReplyText.trim();
      if (!cleanReply) return;
      enrichmentStarted = true;

      sendToClient({
        type: 'tutor_text_done',
        turnId: params.turnId,
        text: cleanReply,
        speculativeHit,
        latencyMs: Date.now() - commitStartedAt,
      });

      recordBossModuleAiEvent('language', {
        provider: 'Gemini Predictive WS',
        model: 'gemini-3.5-flash-lite + gemini-3.8-flash-lite-tts',
        voice: voiceName,
        latencyMs: Date.now() - commitStartedAt,
        status: 'ok',
      });

      void enrichStreamedWorldTurn({
        userText: finalText,
        assistantReplyText: cleanReply,
        targetLang,
        history,
        previousSuggestions,
        scenario,
        level,
      })
        .then((meta) => {
          if (commitSeq !== activeCommitSeq) return;
          sendToClient({
            type: 'tutor_turn_meta',
            turnId: params.turnId,
            vocalizedText: meta.vocalizedText,
            romanization: meta.romanization,
            translationZh: meta.translationZh,
            correction: meta.correction,
            nextReplySuggestions: meta.nextReplySuggestions,
          });
        })
        .catch(() => {
          // Non-fatal: spoken voice & text already delivered smoothly
        });
    };

    // 1. ZERO-WAIT FLUSH of any already pre-generated text + 24kHz PCM chunks!
    if (pipe.textChunks.length > 0) {
      const preText = pipe.textChunks.join('');
      if (preText) {
        sendToClient({
          type: 'tutor_text_delta',
          turnId: params.turnId,
          delta: preText,
        });
      }
    }
    for (const b64 of pipe.pcmChunks) {
      if (commitSeq !== activeCommitSeq) return;
      sendToClient({
        type: 'audio',
        turnId: params.turnId,
        data: b64,
        source: 'predictive_tts',
      });
    }

    // 2. Attach live callbacks for any remaining text & PCM chunks still streaming in
    pipe.onTextDelta = (delta) => {
      if (commitSeq !== activeCommitSeq) return;
      sendToClient({
        type: 'tutor_text_delta',
        turnId: params.turnId,
        delta,
      });
    };

    pipe.onPcmChunk = (b64) => {
      if (commitSeq !== activeCommitSeq) return;
      sendToClient({
        type: 'audio',
        turnId: params.turnId,
        data: b64,
        source: 'predictive_tts',
      });
    };

    pipe.onTextComplete = (fullText) => {
      triggerBackgroundEnrichment(fullText);
    };

    pipe.onAudioComplete = (totalPcmChunks) => {
      if (commitSeq !== activeCommitSeq) return;
      sendToClient({
        type: 'tutor_audio_end',
        turnId: params.turnId,
        hasAudio: totalPcmChunks > 0,
        chunksSent: totalPcmChunks,
      });
    };

    pipe.onError = (errMsg) => {
      if (commitSeq !== activeCommitSeq) return;
      sendToClient({
        type: 'tutor_stream_error',
        turnId: params.turnId,
        error: errMsg,
      });
    };

    // 3. Handle pipelines that ALREADY finished before commit() arrived!
    if (pipe.error) {
      sendToClient({
        type: 'tutor_stream_error',
        turnId: params.turnId,
        error: pipe.error,
      });
      return;
    }
    if (pipe.textDone) {
      triggerBackgroundEnrichment(pipe.fullText);
    }
    if (pipe.audioDone) {
      sendToClient({
        type: 'tutor_audio_end',
        turnId: params.turnId,
        hasAudio: pipe.pcmChunks.length > 0,
        chunksSent: pipe.pcmChunks.length,
      });
    }
  };

  return { speculate, commit, cancel };
}
