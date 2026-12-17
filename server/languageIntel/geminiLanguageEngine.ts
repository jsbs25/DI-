import { GoogleGenAI } from '@google/genai';
import { aiGateway } from '../aiGateway.ts';

export type FlagshipLang = 'ar' | 'en' | 'zh' | 'es' | 'fr' | 'ja';

export const LANG_LABEL: Record<FlagshipLang, string> = {
  ar: 'Modern Standard Arabic (with full vowel diacritics / Tashkeel)',
  en: 'English',
  zh: 'Mandarin Chinese (with tone contours)',
  es: 'Spanish',
  fr: 'French',
  ja: 'Japanese',
};

const HTTP_OPTIONS = {
  headers: {
    'User-Agent': 'aistudio-build',
  },
};

export function getUsableGeminiKey(): string {
  const k = String(process.env.GEMINI_API_KEY || '').trim();
  if (k.length < 12) return '';
  if (/^(x+|test|demo|none|null|undefined|my_|your_|placeholder|changeme|example)/i.test(k)) return '';
  return k;
}

let cachedKey = '';
let cachedAi: GoogleGenAI | null = null;
let cachedAudioAi: GoogleGenAI | null = null;

function ensureClients(): { ai: GoogleGenAI; audioAi: GoogleGenAI } | null {
  const key = getUsableGeminiKey();
  if (!key) return null;
  if (cachedAi && cachedAudioAi && cachedKey === key) {
    return { ai: cachedAi, audioAi: cachedAudioAi };
  }
  const isVertex = key.startsWith('AQ.');
  cachedKey = key;
  cachedAi = new GoogleGenAI(
    isVertex
      ? { vertexai: true, apiKey: key, httpOptions: HTTP_OPTIONS }
      : { apiKey: key, httpOptions: HTTP_OPTIONS }
  );
  cachedAudioAi = new GoogleGenAI(
    isVertex
      ? { vertexai: true, apiKey: key, apiVersion: 'v1beta', httpOptions: HTTP_OPTIONS }
      : { apiKey: key, apiVersion: 'v1beta', httpOptions: HTTP_OPTIONS }
  );
  return { ai: cachedAi, audioAi: cachedAudioAi };
}

function parseJsonObjectLoose<T>(raw: string | undefined): T | null {
  if (!raw) return null;
  const cleaned = raw.replace(/```(?:json)?/gi, '').trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function runStructuredJsonInteraction<T>(params: {
  prompt: string;
  systemInstruction: string;
  schema: Record<string, unknown>;
  thinkingLevel?: 'low' | 'medium' | 'high';
  audioBase64?: string;
  audioMimeType?: string;
}): Promise<{ data: T | null; provider: 'gemini' | 'fallback'; error?: string }> {
  const clients = ensureClients();
  if (clients) {
    try {
      const input =
        params.audioBase64 && params.audioMimeType
          ? [
              {
                type: 'audio' as const,
                data: params.audioBase64.replace(/^data:audio\/[a-zA-Z0-9.+-]+;base64,/, '').trim(),
                mime_type: params.audioMimeType.split(';')[0].trim() || 'audio/wav',
              },
              {
                type: 'text' as const,
                text: params.prompt,
              },
            ]
          : params.prompt;

      const interaction = await clients.ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input,
        system_instruction: params.systemInstruction,
        generation_config: params.thinkingLevel ? { thinking_level: params.thinkingLevel } : undefined,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: params.schema,
        },
        store: false,
      });

      const parsed = parseJsonObjectLoose<T>(interaction.output_text);
      if (parsed) {
        return { data: parsed, provider: 'gemini' };
      }
    } catch (err: any) {
      console.info('[FlagshipEngine] Gemini interaction error:', err?.message || err);
    }
  }

  if (!params.audioBase64) {
    try {
      const res = await aiGateway.generateContent(
        aiGateway.getChatModelId(),
        params.prompt,
        `${params.systemInstruction}\nReturn valid JSON only matching the requested structure.`,
        undefined,
        [],
        { fastMode: true, strictNoKnowledgeFallback: true }
      );
      if (res.success && res.content) {
        const parsed = parseJsonObjectLoose<T>(res.content);
        if (parsed) return { data: parsed, provider: 'fallback' };
      }
    } catch {
      // Fall through cleanly
    }
  }

  return { data: null, provider: 'fallback', error: 'AI service temporarily unavailable' };
}

export async function transcribeAudioStrict(
  audioBase64: string,
  audioMimeType: string,
  lang: FlagshipLang
): Promise<string> {
  const clients = ensureClients();
  if (!clients || !audioBase64) return '';
  const cleanB64 = audioBase64.replace(/^data:audio\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
  if (!cleanB64) return '';
  const baseMime = audioMimeType.split(';')[0].trim() || 'audio/wav';

  try {
    const interaction = await clients.audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          data: cleanB64,
          mime_type: baseMime,
        },
        {
          type: 'text',
          text: `Transcribe verbatim any ${LANG_LABEL[lang]} speech in this audio. If there is only silence, ambient noise, or unintelligible sound, output literally "[SILENCE]". Do not guess missing words.`,
        },
      ],
      store: false,
    });
    const txt = (interaction.output_text || '').trim();
    if (/^\[silence\]$/i.test(txt)) return '';
    return txt;
  } catch (err: any) {
    console.info('[FlagshipEngine] Transcribe error:', err?.message || err);
    return '';
  }
}

const ttsCache = new Map<string, string>();

const VOICE_FOR_LANG: Record<FlagshipLang, string> = {
  ar: 'Charon',
  en: 'Kore',
  zh: 'Zephyr',
  es: 'Puck',
  fr: 'Charon',
  ja: 'Puck',
};

const LOCALE_FOR_LANG: Record<FlagshipLang, string> = {
  ar: 'ar-SA',
  en: 'en-US',
  zh: 'cmn-CN',
  es: 'es-ES',
  fr: 'fr-FR',
  ja: 'ja-JP',
};

export async function synthesizeNativeWav(params: {
  text: string;
  lang: FlagshipLang;
  voiceName?: string;
  style?: string;
}): Promise<{ base64: string; mimeType: string } | null> {
  const cleanText = params.text.trim().slice(0, 500);
  if (!cleanText) return null;
  const voice = params.voiceName && ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'].includes(params.voiceName)
    ? params.voiceName
    : VOICE_FOR_LANG[params.lang] || 'Kore';
  const cacheKey = `${params.lang}:${voice}:${cleanText}`;
  const cached = ttsCache.get(cacheKey);
  if (cached) {
    return { base64: cached, mimeType: 'audio/wav' };
  }

  const clients = ensureClients();
  if (!clients) return null;

  try {
    const interaction = await clients.audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: cleanText,
          annotations: [
            {
              type: 'speech_metadata',
              style:
                params.style ||
                `Clear, articulate native ${LANG_LABEL[params.lang]} language studio exemplar`,
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: LOCALE_FOR_LANG[params.lang] || 'en-US',
            voice,
          },
        ],
      },
      store: false,
    });

    const data = interaction.output_audio?.data;
    if (data) {
      if (ttsCache.size >= 80) {
        const firstKey = ttsCache.keys().next().value;
        if (firstKey) ttsCache.delete(firstKey);
      }
      ttsCache.set(cacheKey, data);
      return { base64: data, mimeType: 'audio/wav' };
    }
  } catch (err: any) {
    console.info('[FlagshipEngine] TTS error:', err?.message || err);
  }
  return null;
}

export async function synthesizeDualPodcastWav(params: {
  dialogue: Array<{ speaker: 'Host' | 'Guest'; text: string }>;
  lang: FlagshipLang;
}): Promise<{ base64: string; mimeType: string } | null> {
  const clients = ensureClients();
  if (!clients || !params.dialogue.length) return null;

  try {
    const blocks = params.dialogue.slice(0, 10).map((turn) => ({
      type: 'text' as const,
      text: `${turn.speaker}: ${turn.text}`,
      annotations: [
        {
          type: 'speech_metadata' as const,
          speaker: turn.speaker,
          style:
            turn.speaker === 'Host'
              ? `Warm, articulate ${LANG_LABEL[params.lang]} studio host`
              : `Curious, natural ${LANG_LABEL[params.lang]} co-host`,
        },
      ],
    }));

    const interaction = await clients.audioAi.interactions.create({
      model: 'gemini-3.8-flash-tts',
      input: blocks,
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: {
          speakers: [
            { speaker: 'Host', voice: 'Puck' },
            { speaker: 'Guest', voice: 'Kore' },
          ],
        },
      },
      store: false,
    });

    const data = interaction.output_audio?.data;
    if (data) {
      return { base64: data, mimeType: 'audio/wav' };
    }
  } catch (err: any) {
    console.info('[FlagshipEngine] Dual podcast TTS error:', err?.message || err);
  }
  return null;
}

export interface WordTimingCue {
  index: number;
  word: string;
  startMs: number;
  endMs: number;
  stressed: boolean;
  syllables: number;
}

export interface WavAcousticAnalysis {
  durationMs: number;
  sampleRate: number;
  pitchContourHz: number[];
  rmsContour: number[];
  avgF0Hz: number;
  minF0Hz: number;
  maxF0Hz: number;
  cues: WordTimingCue[];
}

function estimateWordSyllables(word: string): number {
  const w = word.trim();
  if (!w) return 1;
  if (/[\u0600-\u06FF]/.test(w)) {
    const harakat = (w.match(/[\u064E\u064F\u0650\u0627\u0648\u064A]/g) || []).length;
    return Math.max(1, Math.min(8, Math.ceil(harakat * 0.75) || Math.ceil(w.length / 2.2)));
  }
  if (/[\u4E00-\u9FFF\u3040-\u30FF]/.test(w)) {
    return Math.max(1, w.replace(/[，。！？、\s]/g, '').length);
  }
  const matches = w.toLowerCase().match(/[aeiouy]+/g);
  return Math.max(1, matches ? matches.length : Math.ceil(w.length / 3));
}

function parseWavPcm16(wavBuffer: Buffer): { samples: Float32Array; sampleRate: number } | null {
  if (wavBuffer.length < 44) return null;
  if (wavBuffer.toString('ascii', 0, 4) !== 'RIFF' || wavBuffer.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }

  let offset = 12;
  let sampleRate = 24000;
  let channels = 1;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= wavBuffer.length) {
    const chunkId = wavBuffer.toString('ascii', offset, offset + 4);
    const chunkSize = wavBuffer.readUInt32LE(offset + 4);
    if (chunkId === 'fmt ' && offset + 24 <= wavBuffer.length) {
      channels = wavBuffer.readUInt16LE(offset + 10);
      sampleRate = wavBuffer.readUInt32LE(offset + 12);
      bitsPerSample = wavBuffer.readUInt16LE(offset + 22);
    } else if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(chunkSize, wavBuffer.length - dataOffset);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || dataSize <= 0 || bitsPerSample !== 16) return null;
  const totalSamples = Math.floor(dataSize / (2 * channels));
  const samples = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      sum += wavBuffer.readInt16LE(dataOffset + (i * channels + c) * 2) / 32768;
    }
    samples[i] = sum / channels;
  }
  return { samples, sampleRate };
}

function yinPitchFrame(frame: Float32Array, sampleRate: number): number {
  const half = Math.floor(frame.length / 2);
  const minLag = Math.max(2, Math.floor(sampleRate / 420));
  const maxLag = Math.min(half - 1, Math.floor(sampleRate / 70));
  if (maxLag <= minLag) return 0;

  let rms = 0;
  for (let i = 0; i < frame.length; i++) rms += frame[i] * frame[i];
  rms = Math.sqrt(rms / frame.length);
  if (rms < 0.012) return 0;

  const diff = new Float32Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    let s = 0;
    for (let i = 0; i < half; i++) {
      const d = frame[i] - frame[i + tau];
      s += d * d;
    }
    diff[tau] = s;
  }

  const cmndf = new Float32Array(maxLag + 1);
  cmndf[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    running += diff[tau];
    cmndf[tau] = running > 0 ? (diff[tau] * tau) / running : 1;
  }

  let bestTau = -1;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmndf[tau] < 0.16) {
      while (tau + 1 <= maxLag && cmndf[tau + 1] < cmndf[tau]) tau++;
      bestTau = tau;
      break;
    }
  }
  if (bestTau <= 0) return 0;
  const hz = sampleRate / bestTau;
  return hz >= 70 && hz <= 420 ? Math.round(hz * 10) / 10 : 0;
}

export function analyzeWavAndAlignCues(
  wavBuffer: Buffer | null,
  text: string,
  targetPoints = 64
): WavAcousticAnalysis {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const syllablesArr = words.map(estimateWordSyllables);
  const totalSyllables = syllablesArr.reduce((a, b) => a + b, 0) || 1;

  if (!wavBuffer) {
    const durationMs = Math.max(1200, totalSyllables * 240);
    const cues: WordTimingCue[] = [];
    let cursor = 80;
    const span = durationMs - 160;
    words.forEach((word, idx) => {
      const wMs = Math.round((syllablesArr[idx] / totalSyllables) * span);
      cues.push({
        index: idx,
        word,
        startMs: cursor,
        endMs: cursor + wMs,
        stressed: syllablesArr[idx] >= 2 || idx === 0,
        syllables: syllablesArr[idx],
      });
      cursor += wMs;
    });
    return {
      durationMs,
      sampleRate: 24000,
      pitchContourHz: [],
      rmsContour: [],
      avgF0Hz: 0,
      minF0Hz: 0,
      maxF0Hz: 0,
      cues,
    };
  }

  const parsed = parseWavPcm16(wavBuffer);
  if (!parsed || parsed.samples.length === 0) {
    return analyzeWavAndAlignCues(null, text, targetPoints);
  }

  const { samples, sampleRate } = parsed;
  const durationMs = Math.round((samples.length / sampleRate) * 1000);
  const winLen = Math.min(samples.length, Math.max(512, Math.floor(sampleRate * 0.04)));

  const pitchContourHz: number[] = [];
  const rmsContour: number[] = [];
  for (let p = 0; p < targetPoints; p++) {
    const center = Math.floor(((p + 0.5) / targetPoints) * samples.length);
    const start = Math.max(0, Math.min(samples.length - winLen, center - Math.floor(winLen / 2)));
    const slice = samples.subarray(start, start + winLen);
    let r = 0;
    for (let i = 0; i < slice.length; i++) r += slice[i] * slice[i];
    rmsContour.push(Math.round(Math.sqrt(r / slice.length) * 1000) / 1000);
    pitchContourHz.push(yinPitchFrame(slice, sampleRate));
  }

  const voiced = pitchContourHz.filter((h) => h > 0);
  const avgF0Hz = voiced.length ? Math.round(voiced.reduce((a, b) => a + b, 0) / voiced.length) : 0;
  const minF0Hz = voiced.length ? Math.round(Math.min(...voiced)) : 0;
  const maxF0Hz = voiced.length ? Math.round(Math.max(...voiced)) : 0;

  let firstActiveIdx = rmsContour.findIndex((r) => r > 0.015);
  let lastActiveIdx = rmsContour.length - 1;
  while (lastActiveIdx > 0 && rmsContour[lastActiveIdx] <= 0.015) lastActiveIdx--;
  if (firstActiveIdx < 0) firstActiveIdx = 0;
  if (lastActiveIdx <= firstActiveIdx) lastActiveIdx = rmsContour.length - 1;

  const speechStartMs = Math.round((firstActiveIdx / targetPoints) * durationMs);
  const speechEndMs = Math.round(((lastActiveIdx + 1) / targetPoints) * durationMs);
  const activeSpanMs = Math.max(400, speechEndMs - speechStartMs);

  const cues: WordTimingCue[] = [];
  let cursor = speechStartMs;
  words.forEach((word, idx) => {
    const wMs = Math.max(120, Math.round((syllablesArr[idx] / totalSyllables) * activeSpanMs));
    cues.push({
      index: idx,
      word,
      startMs: cursor,
      endMs: Math.min(durationMs, cursor + wMs),
      stressed: syllablesArr[idx] >= 2 || word.length >= 6,
      syllables: syllablesArr[idx],
    });
    cursor += wMs;
  });

  return {
    durationMs,
    sampleRate,
    pitchContourHz,
    rmsContour,
    avgF0Hz,
    minF0Hz,
    maxF0Hz,
    cues,
  };
}
