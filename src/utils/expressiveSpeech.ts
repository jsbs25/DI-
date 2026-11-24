/**
 * Unified Expressive Human Speech Engine for EARTH ONE.
 * Routes all Language Center, Library Reader, and Companion speech through the
 * Gemini 3.8 Expressive TTS backend (`POST /api/ai/tts`) so every module speaks
 * with the same genuine human warmth and emotion as the Floating Live AI.
 * Falls back gracefully to GET /api/ai/tts or browser speechSynthesis only if offline.
 */

export type SpeechModule = 'language' | 'library' | 'floating' | 'general';
export type SpeechEmotion =
  | 'heartfelt'
  | 'warm_tutor'
  | 'storyteller'
  | 'lively'
  | 'gentle'
  | 'encouraging'
  | 'empathetic';

export interface ExpressiveSpeakOptions {
  text: string;
  lang?: 'zh' | 'en' | 'ar' | string;
  module?: SpeechModule;
  emotion?: SpeechEmotion;
  voiceName?: string;
  rate?: number;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}

const MAX_AUDIO_CACHE = 48;
const audioUrlCache = new Map<string, string>();
let activeAudioEl: HTMLAudioElement | null = null;
let activeAbortController: AbortController | null = null;
let activePlaySeq = 0;

function normalizeLang(lang?: string, text?: string): 'zh' | 'en' | 'ar' {
  const l = String(lang || '').toLowerCase();
  if (l.startsWith('ar')) return 'ar';
  if (l.startsWith('en')) return 'en';
  if (l.startsWith('zh') || l.startsWith('cmn')) return 'zh';
  const sample = String(text || '');
  if (/[\u0600-\u06FF]/.test(sample)) return 'ar';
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
      if (oldUrl) {
        try {
          URL.revokeObjectURL(oldUrl);
        } catch {}
      }
      audioUrlCache.delete(oldestKey);
    }
  }
  audioUrlCache.set(key, url);
}

function fallbackBrowserSpeak(opts: ExpressiveSpeakOptions, resolvedLang: 'zh' | 'en' | 'ar', seq: number) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    opts.onEnd?.();
    return;
  }
  if (seq !== activePlaySeq) return;
  try {
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(opts.text);
    const targetBcp = resolvedLang === 'ar' ? 'ar-SA' : resolvedLang === 'en' ? 'en-US' : 'zh-CN';
    utt.lang = targetBcp;
    utt.rate = typeof opts.rate === 'number' ? Math.max(0.65, Math.min(1.4, opts.rate)) : resolvedLang === 'ar' ? 0.9 : 0.96;
    const voices = window.speechSynthesis.getVoices();
    const prefix = targetBcp.slice(0, 2);
    const preferred =
      voices.find((v) => v.lang.toLowerCase().startsWith(prefix) && /natural|neural|google|samantha|mei|ting|maged/i.test(v.name)) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
    if (preferred) utt.voice = preferred;
    utt.onstart = () => {
      if (seq === activePlaySeq) opts.onStart?.();
    };
    utt.onend = () => {
      if (seq === activePlaySeq) opts.onEnd?.();
    };
    utt.onerror = () => {
      if (seq === activePlaySeq) {
        opts.onError?.();
        opts.onEnd?.();
      }
    };
    window.speechSynthesis.speak(utt);
  } catch {
    opts.onError?.();
    opts.onEnd?.();
  }
}

export function stopExpressiveSpeech(): void {
  activePlaySeq += 1;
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
  const rate = typeof opts.rate === 'number' ? Math.max(0.65, Math.min(1.5, opts.rate)) : 1.0;

  const cacheKey = `${mod}:${emotion}:${opts.voiceName || 'default'}:${resolvedLang}:${cleanText}`;

  const playUrl = (url: string): Promise<boolean> =>
    new Promise((resolve) => {
      if (seq !== activePlaySeq) {
        resolve(false);
        return;
      }
      const audio = new Audio(url);
      audio.playbackRate = rate;
      activeAudioEl = audio;
      let started = false;
      audio.onplay = () => {
        if (seq === activePlaySeq && !started) {
          started = true;
          opts.onStart?.();
        }
      };
      audio.onended = () => {
        if (activeAudioEl === audio) activeAudioEl = null;
        if (seq === activePlaySeq) opts.onEnd?.();
        resolve(true);
      };
      audio.onerror = () => {
        if (activeAudioEl === audio) activeAudioEl = null;
        resolve(false);
      };
      audio.play().catch(() => {
        if (activeAudioEl === audio) activeAudioEl = null;
        resolve(false);
      });
    });

  const cachedUrl = audioUrlCache.get(cacheKey);
  if (cachedUrl) {
    const ok = await playUrl(cachedUrl);
    if (ok) return true;
  }

  const controller = new AbortController();
  activeAbortController = controller;

  try {
    const res = await fetch('/api/ai/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      signal: controller.signal,
      body: JSON.stringify({
        text: cleanText,
        lang: resolvedLang,
        module: mod,
        emotion,
        voiceName: opts.voiceName,
      }),
    });

    if (seq !== activePlaySeq) return false;

    if (res.ok) {
      const data = await res.json();
      if (data?.success && typeof data?.audioBase64 === 'string' && data.audioBase64.length > 64) {
        const wavUrl = base64ToWavUrl(data.audioBase64, data.mimeType || 'audio/wav');
        cacheAudioUrl(cacheKey, wavUrl);
        const ok = await playUrl(wavUrl);
        if (ok) return true;
      }
    }
  } catch (err: any) {
    if (err?.name === 'AbortError' || seq !== activePlaySeq) return false;
  } finally {
    if (activeAbortController === controller) activeAbortController = null;
  }

  if (seq !== activePlaySeq) return false;
  fallbackBrowserSpeak(opts, resolvedLang, seq);
  return false;
}
