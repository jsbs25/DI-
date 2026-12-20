/**
 * Unified Expressive Human Speech Engine for EARTH ONE.
 * Routes all Language Center, Library Reader, and Companion speech through the
 * Gemini 3.8 Expressive TTS backend (`POST /api/ai/tts`) so every module speaks
 * with genuine human warmth, breath, and literary emotion.
 * Includes chunking & background prefetch for seamless gapless book narration.
 */

import { getTutorSpeechPrefs } from '../components/learning/tutorPrefs.ts';
import {
  attachLipSyncToMediaElement,
  CLOSED_LIP_SYNC_FRAME,
  type LiveLipSyncFrame,
  type WebAudioLipSyncAnalyzer,
} from '../components/ai/webAudioLipSyncAnalyzer.ts';

export type SpeechModule = 'language' | 'library' | 'floating' | 'general';
export type SpeechEmotion =
  | 'heartfelt'
  | 'warm_tutor'
  | 'storyteller'
  | 'lively'
  | 'gentle'
  | 'encouraging'
  | 'empathetic';

export type SpeechEngineUsed = 'gemini' | 'piper' | 'proxy' | 'browser';

export interface ExpressiveSpeakOptions {
  text: string;
  lang?: 'zh' | 'en' | 'ar' | string;
  module?: SpeechModule;
  emotion?: SpeechEmotion;
  voiceName?: string;
  rate?: number;
  /** 发音变体 locale（如 en-GB 英式、en-US 美式）；语言中心未传时自动读陪练偏好 */
  locale?: string;
  /** 朗读高亮跟随（Round 2B）：文本分段，服务端返回每段估算时间区间 */
  segments?: Array<{ id: string; text: string }>;
  /** 服务端返回的时间区间（estimated:true 估算值，非精确时间戳） */
  onTimings?: (timings: Array<{ segmentId: string; startSec: number; endSec: number; estimated: boolean }>) => void;
  /** 播放进度回调（currentTime/duration 秒），供高亮跟随按 currentTime 定位当前段 */
  onPlaybackProgress?: (currentTimeSec: number, durationSec: number) => void;
  /** 仅在前序在线引擎全部失败时，是否允许启用设备离线语音保底 */
  allowBrowserFallback?: boolean;
  /** 实际生效的语音引擎层级回调（供阅读器温和标注降级） */
  onEngineUsed?: (engine: SpeechEngineUsed) => void;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}

const MAX_AUDIO_CACHE = 72;
const audioUrlCache = new Map<string, string>();
const inFlightTtsFetches = new Map<string, Promise<string | null>>();
let activeAudioEl: HTMLAudioElement | null = null;
let activeAudioLipSync: WebAudioLipSyncAnalyzer | null = null;
let activeAbortController: AbortController | null = null;
let activePlaySeq = 0;
// 逐音口型（用户定版 2026-11-28）：记录正在读的文字与进度，头像按进度逐字对口型
let activeSpeechText = '';

/** Real-time Web Audio API lip-sync frame sampled directly from expressiveSpeech audio output */
export function getExpressiveSpeechLipSyncFrame(): LiveLipSyncFrame {
  const audio = activeAudioEl;
  const playing = Boolean(audio && !audio.paused && !audio.ended);
  if (activeAudioLipSync && playing) {
    return activeAudioLipSync.sample(true);
  }
  return CLOSED_LIP_SYNC_FRAME;
}

/**
 * 当前 expressive 朗读的文字与进度；没在播返回 null。
 * 进度按经验值剔除 TTS 音频头尾静音（还没出声时为负、播完后 ≥1，
 * 口型层据此闭嘴），避免口型从一开始就超前于声音。
 */
export function getExpressiveSpeechPlayback(): { text: string; progress: number } | null {
  const audio = activeAudioEl;
  if (!audio || audio.paused || audio.ended) return null;
  const d = audio.duration;
  if (!d || !Number.isFinite(d) || d <= 0) return { text: activeSpeechText, progress: -0.01 };
  const span = Math.max(0.05, d - 0.15);
  return { text: activeSpeechText, progress: (audio.currentTime - 0.1) / span };
}

function normalizeLang(lang?: string, text?: string): string {
  const l = String(lang || '').toLowerCase();
  if (l.startsWith('ar')) return 'ar';
  if (l.startsWith('en')) return 'en';
  if (l.startsWith('zh') || l.startsWith('cmn')) return 'zh';
  if (l.startsWith('fr')) return 'fr';
  if (l.startsWith('es')) return 'es';
  if (l.startsWith('ja') || l.startsWith('jp')) return 'ja';
  if (l.startsWith('ko') || l.startsWith('kr')) return 'ko';
  if (l.startsWith('ru')) return 'ru';
  if (l.startsWith('de')) return 'de';
  if (l.startsWith('it')) return 'it';
  const sample = String(text || '');
  if (/[\u0600-\u06FF]/.test(sample)) return 'ar';
  if (/[\u3040-\u30FF]/.test(sample)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(sample)) return 'ko';
  if (/[\u0400-\u04FF]/.test(sample)) return 'ru';
  if (/[\u4E00-\u9FFF]/.test(sample)) return 'zh';
  return 'en';
}

function base64ToWavUrl(base64: string, mimeType = 'audio/wav'): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

function cacheAudioUrl(key: string, url: string) {
  if (audioUrlCache.size >= MAX_AUDIO_CACHE) {
    const oldestKey = audioUrlCache.keys().next().value;
    if (oldestKey) {
      const oldUrl = audioUrlCache.get(oldestKey);
      if (oldUrl && oldUrl.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(oldUrl);
        } catch {}
      }
      audioUrlCache.delete(oldestKey);
    }
  }
  audioUrlCache.set(key, url);
}

/**
 * Splits longer book passages into natural sentence-boundary segments (<= maxChunkLen)
 * so human audiobook narration breathes naturally and transitions gaplessly.
 */
export function splitTextForExpressiveSpeech(raw: string, maxChunkLen = 420): string[] {
  const cleaned = String(raw || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^[>#*\-\d.]+\s+/gm, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  if (!cleaned) return [];

  const sentences = cleaned
    .split(/(?<=[。！？.!?\n；;])/u)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = '';

  const pushCurrent = () => {
    const trimmed = current.trim();
    if (trimmed) chunks.push(trimmed);
    current = '';
  };

  for (const sent of sentences) {
    if (sent.length > maxChunkLen) {
      pushCurrent();
      // Split long clause cleanly on commas/spaces
      const subParts = sent.split(/(?<=[，,、：:])/u).map((p) => p.trim()).filter(Boolean);
      let subBuf = '';
      for (const part of subParts) {
        if ((subBuf + part).length > maxChunkLen && subBuf) {
          chunks.push(subBuf.trim());
          subBuf = part;
        } else {
          subBuf = subBuf ? `${subBuf}${part}` : part;
        }
      }
      if (subBuf.trim()) {
        for (let i = 0; i < subBuf.length; i += maxChunkLen) {
          chunks.push(subBuf.slice(i, i + maxChunkLen).trim());
        }
      }
      continue;
    }

    const sep = current ? (/[\u4e00-\u9fff\u3000-\u303f]$/.test(current) ? '' : ' ') : '';
    if (current && current.length + sep.length + sent.length > maxChunkLen) {
      pushCurrent();
      current = sent;
    } else {
      current = current ? `${current}${sep}${sent}` : sent;
    }
  }
  pushCurrent();
  return chunks.filter(Boolean);
}

const audioEngineCache = new Map<string, SpeechEngineUsed>();

async function fetchExpressiveTtsAudioUrl(params: {
  cleanText: string;
  resolvedLang: string;
  mod: SpeechModule;
  emotion: SpeechEmotion;
  voiceName?: string;
  locale?: string;
  signal?: AbortSignal;
  segments?: Array<{ id: string; text: string }>;
  onTimings?: ExpressiveSpeakOptions['onTimings'];
  onEngineUsed?: ExpressiveSpeakOptions['onEngineUsed'];
}): Promise<string | null> {
  const cacheKey = `${params.mod}:${params.emotion}:${params.voiceName || 'default'}:${params.locale || params.resolvedLang}:${params.cleanText}`;
  const cached = audioUrlCache.get(cacheKey);
  if (cached) {
    params.onEngineUsed?.(audioEngineCache.get(cacheKey) || 'gemini');
    return cached;
  }

  const existingInFlight = inFlightTtsFetches.get(cacheKey);
  if (existingInFlight) return existingInFlight;

  const task = (async (): Promise<string | null> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (params.signal?.aborted) return null;
      try {
        const res = await fetch('/api/ai/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: params.signal,
          body: JSON.stringify({
            text: params.cleanText,
            lang: params.resolvedLang,
            module: params.mod,
            emotion: params.emotion,
            voiceName: params.voiceName,
            locale: params.locale || undefined,
            segments: params.segments && params.segments.length > 0 ? params.segments : undefined,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.success && typeof data?.audioBase64 === 'string' && data.audioBase64.length > 64) {
            if (params.onTimings && Array.isArray(data.timings)) {
              try { params.onTimings(data.timings); } catch {}
            }
            const used: SpeechEngineUsed =
              data.engineUsed === 'piper' || data.model === 'piper-tts' ? 'piper' : 'gemini';
            audioEngineCache.set(cacheKey, used);
            if (audioEngineCache.size > MAX_AUDIO_CACHE) {
              const firstKey = audioEngineCache.keys().next().value;
              if (firstKey) audioEngineCache.delete(firstKey);
            }
            params.onEngineUsed?.(used);
            const wavUrl = base64ToWavUrl(data.audioBase64, data.mimeType || 'audio/wav');
            cacheAudioUrl(cacheKey, wavUrl);
            return wavUrl;
          }
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || params.signal?.aborted) return null;
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 180));
      }
    }
    return null;
  })().finally(() => {
    inFlightTtsFetches.delete(cacheKey);
  });

  inFlightTtsFetches.set(cacheKey, task);
  return task;
}

export async function prefetchExpressiveSpeech(
  opts: Pick<ExpressiveSpeakOptions, 'text' | 'lang' | 'module' | 'emotion' | 'voiceName' | 'locale'>
): Promise<void> {
  const cleanText = String(opts.text || '').trim().slice(0, 600);
  if (!cleanText) return;
  const resolvedLang = normalizeLang(opts.lang, cleanText);
  const mod: SpeechModule = opts.module || 'library';
  const emotion: SpeechEmotion =
    opts.emotion || (mod === 'language' ? 'warm_tutor' : mod === 'library' ? 'storyteller' : 'heartfelt');
  let locale = typeof opts.locale === 'string' && opts.locale ? opts.locale : '';
  if (mod === 'language' && !locale) {
    try {
      locale = getTutorSpeechPrefs(resolvedLang).locale;
    } catch {}
  }
  await fetchExpressiveTtsAudioUrl({
    cleanText,
    resolvedLang,
    mod,
    emotion,
    voiceName: opts.voiceName,
    locale: locale || undefined,
  });
}

const WORLD_BCP_MAP: Record<string, string> = {
  ar: 'ar-SA',
  en: 'en-US',
  zh: 'zh-CN',
  fr: 'fr-FR',
  es: 'es-ES',
  ja: 'ja-JP',
  ko: 'ko-KR',
  ru: 'ru-RU',
  de: 'de-DE',
  it: 'it-IT',
};

function fallbackBrowserSpeak(opts: ExpressiveSpeakOptions, resolvedLang: string, seq: number, rate: number) {
  if (seq !== activePlaySeq) return;
  if (
    opts.allowBrowserFallback &&
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  ) {
    try {
      const utter = new SpeechSynthesisUtterance(String(opts.text || '').trim().slice(0, 600));
      utter.lang = opts.locale || WORLD_BCP_MAP[resolvedLang] || 'en-US';
      utter.rate = Math.max(0.65, Math.min(2.0, rate));
      utter.onstart = () => {
        if (seq === activePlaySeq) {
          opts.onEngineUsed?.('browser');
          opts.onStart?.();
        }
      };
      utter.onend = () => {
        if (seq === activePlaySeq) opts.onEnd?.();
      };
      utter.onerror = () => {
        if (seq === activePlaySeq) {
          opts.onError?.();
          opts.onEnd?.();
        }
      };
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utter);
      return;
    } catch {
      // Fall through to clean end
    }
  }
  opts.onError?.();
  opts.onEnd?.();
}

export function stopExpressiveSpeech(): void {
  activePlaySeq += 1;
  activeSpeechText = '';
  if (activeAbortController) {
    try {
      activeAbortController.abort();
    } catch {}
    activeAbortController = null;
  }
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.currentTime = 0;
      activeAudioEl.onended = null;
      activeAudioEl.onerror = null;
      activeAudioEl.src = '';
    } catch {}
    activeAudioEl = null;
  }
  if (activeAudioLipSync) {
    activeAudioLipSync.reset();
    activeAudioLipSync = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
}

export async function speakExpressively(opts: ExpressiveSpeakOptions): Promise<boolean> {
  const cleanText = String(opts.text || '').trim().slice(0, 600);
  if (!cleanText) {
    opts.onEnd?.();
    return false;
  }

  stopExpressiveSpeech();
  const seq = activePlaySeq;
  const resolvedLang = normalizeLang(opts.lang, cleanText);
  const mod: SpeechModule = opts.module || 'language';
  const emotion: SpeechEmotion =
    opts.emotion || (mod === 'language' ? 'warm_tutor' : mod === 'library' ? 'storyteller' : 'heartfelt');
  // 语言中心：未显式传口音/语速时，自动沿用陪练偏好（英式/美式等变体 + 慢/正常/快），
  // 保证朗读、跟读、词典发音与实时对话同一套发音与语速
  let locale = typeof opts.locale === 'string' && opts.locale ? opts.locale : '';
  let rate = typeof opts.rate === 'number' ? Math.max(0.65, Math.min(1.5, opts.rate)) : 1.0;
  if (mod === 'language' && (!locale || typeof opts.rate !== 'number')) {
    try {
      const prefs = getTutorSpeechPrefs(resolvedLang);
      if (!locale) locale = prefs.locale;
      if (typeof opts.rate !== 'number') rate = prefs.rate;
    } catch {}
  }

  const playUrl = (url: string): Promise<boolean> =>
    new Promise((resolve) => {
      if (seq !== activePlaySeq) {
        resolve(false);
        return;
      }
      const audio = new Audio(url);
      audio.playbackRate = rate;
      activeAudioEl = audio;
      activeAudioLipSync = attachLipSyncToMediaElement(audio);
      activeSpeechText = cleanText;
      let started = false;
      audio.onplay = () => {
        if (seq === activePlaySeq && !started) {
          started = true;
          opts.onStart?.();
        }
      };
      // 朗读高亮跟随：把 currentTime/duration 透传给调用方定位当前段
      if (opts.onPlaybackProgress) {
        audio.ontimeupdate = () => {
          if (seq === activePlaySeq) opts.onPlaybackProgress?.(audio.currentTime, audio.duration || 0);
        };
        audio.onloadedmetadata = () => {
          if (seq === activePlaySeq) opts.onPlaybackProgress?.(audio.currentTime, audio.duration || 0);
        };
      }
      audio.onended = () => {
        if (activeAudioEl === audio) {
          activeAudioEl = null;
          activeAudioLipSync?.reset();
          activeAudioLipSync = null;
        }
        if (seq === activePlaySeq) opts.onEnd?.();
        resolve(true);
      };
      audio.onerror = () => {
        if (activeAudioEl === audio) {
          activeAudioEl = null;
          activeAudioLipSync?.reset();
          activeAudioLipSync = null;
        }
        resolve(false);
      };
      audio.play().catch(() => {
        if (activeAudioEl === audio) {
          activeAudioEl = null;
          activeAudioLipSync?.reset();
          activeAudioLipSync = null;
        }
        resolve(false);
      });
    });

  const controller = new AbortController();
  activeAbortController = controller;

  try {
    const wavUrl = await fetchExpressiveTtsAudioUrl({
      cleanText,
      resolvedLang,
      mod,
      emotion,
      voiceName: opts.voiceName,
      locale: locale || undefined,
      signal: controller.signal,
      segments: opts.segments,
      onTimings: opts.onTimings,
      onEngineUsed: opts.onEngineUsed,
    });
    if (seq !== activePlaySeq) return false;
    if (wavUrl) {
      const ok = await playUrl(wavUrl);
      if (ok) return true;
    }

    // L3: 三语神经代理兜底（现已支持 ar / en / zh）
    if (resolvedLang === 'zh' || resolvedLang === 'en' || resolvedLang === 'ar') {
      const getUrl = `/api/ai/tts?text=${encodeURIComponent(cleanText.slice(0, 200))}&lang=${resolvedLang}`;
      const okGet = await playUrl(getUrl);
      if (okGet) {
        opts.onEngineUsed?.('proxy');
        return true;
      }
    }
  } catch (err: any) {
    if (err?.name === 'AbortError' || seq !== activePlaySeq) return false;
  } finally {
    if (activeAbortController === controller) activeAbortController = null;
  }

  if (seq !== activePlaySeq) return false;
  fallbackBrowserSpeak(opts, resolvedLang, seq, rate);
  return false;
}
