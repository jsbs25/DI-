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
  WebAudioLipSyncAnalyzer,
  type LiveLipSyncFrame,
} from '../components/ai/webAudioLipSyncAnalyzer.ts';

export type SpeechModule = 'language' | 'library' | 'floating' | 'general' | 'aihub';
export type LibraryVoiceGender = 'auto' | 'female' | 'male';
export type SpeechEmotion =
  | 'heartfelt'
  | 'warm_tutor'
  | 'storyteller'
  | 'lively'
  | 'gentle'
  | 'encouraging'
  | 'empathetic';

const LIBRARY_VOICE_GENDER_KEY = 'one_library_voice_gender_v1';
const LIBRARY_TTS_RATE_KEY = 'one_library_tts_rate_v1';
const LIBRARY_VOICE_GENDER_EVENT = 'one-library-voice-gender-changed';

export function getLibraryVoiceGender(): LibraryVoiceGender {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(LIBRARY_VOICE_GENDER_KEY);
    if (raw === 'female' || raw === 'male' || raw === 'auto') return raw;
  } catch {}
  return 'auto';
}

export function setLibraryVoiceGender(gender: LibraryVoiceGender): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LIBRARY_VOICE_GENDER_KEY, gender);
    window.dispatchEvent(new CustomEvent<LibraryVoiceGender>(LIBRARY_VOICE_GENDER_EVENT, { detail: gender }));
  } catch {}
}

export function subscribeLibraryVoiceGender(cb: (gender: LibraryVoiceGender) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (ev: Event) => {
    const custom = ev as CustomEvent<LibraryVoiceGender>;
    const next = custom?.detail;
    if (next === 'auto' || next === 'female' || next === 'male') {
      cb(next);
    } else {
      cb(getLibraryVoiceGender());
    }
  };
  window.addEventListener(LIBRARY_VOICE_GENDER_EVENT, handler);
  return () => window.removeEventListener(LIBRARY_VOICE_GENDER_EVENT, handler);
}

export function getLibraryTtsRate(): number {
  if (typeof window === 'undefined') return 1.0;
  try {
    const raw = Number(window.localStorage.getItem(LIBRARY_TTS_RATE_KEY));
    if (Number.isFinite(raw) && raw >= 0.7 && raw <= 1.6) return raw;
  } catch {}
  return 1.0;
}

export function setLibraryTtsRate(rate: number): void {
  if (typeof window === 'undefined') return;
  try {
    const clamped = Math.max(0.7, Math.min(1.6, Number(rate) || 1.0));
    window.localStorage.setItem(LIBRARY_TTS_RATE_KEY, String(clamped));
  } catch {}
}

export interface ExpressiveSpeakOptions {
  text: string;
  lang?: 'zh' | 'en' | 'ar' | string;
  module?: SpeechModule;
  emotion?: SpeechEmotion;
  voiceGender?: LibraryVoiceGender;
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
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}

type StreamAudioFrame =
  | { kind: 'pcm'; data: string }
  | { kind: 'mp3'; data: string; mimeType: string };

const MAX_AUDIO_CACHE = 72;
const audioUrlCache = new Map<string, string>();
const inFlightTtsFetches = new Map<string, Promise<string | null>>();
let activeAudioEl: HTMLAudioElement | null = null;
let activeAudioLipSync: WebAudioLipSyncAnalyzer | null = null;
let activePcmPlayer: ExpressivePcmStreamPlayer | null = null;
let sharedPcmContext: AudioContext | null = null;
const PCM_PREFETCH_CACHE_LIMIT = 32;
const pcmPrefetchCache = new Map<string, StreamAudioFrame[]>();
const pcmPrefetchInFlight = new Map<string, Promise<StreamAudioFrame[] | null>>();
let activeAbortController: AbortController | null = null;
let activePlaySeq = 0;
// 逐音口型（用户定版 2026-11-28）：记录正在读的文字与进度，头像按进度逐字对口型
let activeSpeechText = '';

/**
 * Plays the existing ONE 24kHz PCM TTS stream directly through Web Audio.
 * Chunks are scheduled as they arrive; we never wait for a complete WAV/Base64 blob.
 */
class ExpressivePcmStreamPlayer {
  readonly context: AudioContext;
  readonly lipSync: WebAudioLipSyncAnalyzer;
  readonly completion: Promise<boolean>;
  private readonly gain: GainNode;
  private readonly compressor: DynamicsCompressorNode;
  private readonly playbackRate: number;
  private readonly sources = new Set<AudioBufferSourceNode>();
  private readonly pendingDecodes = new Set<Promise<void>>();
  private nextStartTime = 0;
  private streamFinished = false;
  private completed = false;
  private stopped = false;
  private started = false;
  private resolveCompletion!: (played: boolean) => void;
  receivedChunks = 0;

  constructor(playbackRate: number, private readonly onStart: () => void) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) throw new Error('Web Audio is not supported in this browser.');
    if (!sharedPcmContext || sharedPcmContext.state === 'closed') {
      try {
        sharedPcmContext = new Ctx({ sampleRate: 24000, latencyHint: 'interactive' });
      } catch {
        sharedPcmContext = new Ctx();
      }
    }
    const context = sharedPcmContext;
    this.context = context;
    this.playbackRate = Math.max(0.65, Math.min(1.5, playbackRate || 1));
    this.gain = context.createGain();
    this.gain.gain.setValueAtTime(0.01, context.currentTime);
    this.gain.gain.linearRampToValueAtTime(0.9, context.currentTime + 0.018);
    this.compressor = context.createDynamicsCompressor();
    this.compressor.threshold.value = -18;
    this.compressor.knee.value = 12;
    this.compressor.ratio.value = 6;
    this.compressor.attack.value = 0.004;
    this.compressor.release.value = 0.12;
    this.lipSync = new WebAudioLipSyncAnalyzer(context, 512);
    this.gain.connect(this.compressor);
    this.compressor.connect(this.lipSync.analyser);
    this.lipSync.analyser.connect(context.destination);
    this.nextStartTime = context.currentTime;
    this.completion = new Promise<boolean>((resolve) => {
      this.resolveCompletion = resolve;
    });
  }

  /** Must be called synchronously from the original play click to unlock iOS Safari. */
  resumeFromUserGesture(): void {
    if (this.context.state === 'suspended') {
      void this.context.resume().catch(() => {});
    }
  }

  isPlaying(): boolean {
    return !this.stopped && this.context.state === 'running' && (this.sources.size > 0 || this.pendingDecodes.size > 0);
  }

  private scheduleBuffer(buffer: AudioBuffer): boolean {
    if (this.stopped || this.completed || !buffer || buffer.length === 0) return false;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = this.playbackRate;
    source.connect(this.gain);

    const startAt = Math.max(this.context.currentTime + 0.006, this.nextStartTime);
    this.nextStartTime = startAt + buffer.duration / this.playbackRate;
    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
      try { source.disconnect(); } catch {}
      this.resolveIfDrained();
    };
    try {
      source.start(startAt);
    } catch {
      this.sources.delete(source);
      try { source.disconnect(); } catch {}
      return false;
    }
    this.receivedChunks += 1;
    if (!this.started) {
      this.started = true;
      this.onStart();
    }
    return true;
  }

  enqueue(base64Pcm24k: string): boolean {
    if (this.stopped || this.completed || !base64Pcm24k) return false;
    try {
      const binary = atob(base64Pcm24k);
      const usableBytes = binary.length - (binary.length % 2);
      if (usableBytes < 2) return false;
      const bytes = new Uint8Array(usableBytes);
      for (let i = 0; i < usableBytes; i++) bytes[i] = binary.charCodeAt(i);
      const view = new DataView(bytes.buffer);
      const samples = new Float32Array(usableBytes / 2);
      for (let i = 0; i < samples.length; i++) {
        samples[i] = view.getInt16(i * 2, true) / 32768;
      }
      if (!samples.length) return false;

      const buffer = this.context.createBuffer(1, samples.length, 24000);
      buffer.copyToChannel(samples as unknown as Float32Array<ArrayBuffer>, 0);
      return this.scheduleBuffer(buffer);
    } catch {
      return false;
    }
  }

  enqueueEncodedAudio(base64Audio: string): void {
    if (this.stopped || this.completed || !base64Audio) return;
    const task = (async () => {
      try {
        const binary = atob(base64Audio);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        const decoded = await this.context.decodeAudioData(bytes.buffer.slice(0));
        if (this.stopped || this.completed) return;
        this.scheduleBuffer(decoded);
      } catch {
        // Ignore decode failure on a single corrupted frame
      }
    })();
    this.pendingDecodes.add(task);
    void task.finally(() => {
      this.pendingDecodes.delete(task);
      this.resolveIfDrained();
    });
  }

  enqueueFrame(frame: StreamAudioFrame): void {
    if (frame.kind === 'mp3') {
      this.enqueueEncodedAudio(frame.data);
    } else {
      this.enqueue(frame.data);
    }
  }

  async waitForPendingDecodes(): Promise<void> {
    if (this.pendingDecodes.size === 0) return;
    await Promise.allSettled(Array.from(this.pendingDecodes));
  }

  finish(): void {
    this.streamFinished = true;
    this.resolveIfDrained();
  }

  stop(): void {
    if (this.completed) return;
    this.stopped = true;
    this.streamFinished = true;
    for (const source of this.sources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {}
    }
    this.sources.clear();
    this.resolveCompletionOnce(false);
  }

  dispose(): void {
    if (!this.completed) this.stop();
    this.lipSync.reset();
    try { this.gain.disconnect(); } catch {}
    try { this.compressor.disconnect(); } catch {}
    try { this.lipSync.analyser.disconnect(); } catch {}
    // Keep the unlocked AudioContext warm between consecutive book sentences.
    // This is important on iOS Safari, which may refuse to resume a newly-created
    // context after the original reader play tap has passed.
  }

  private resolveIfDrained(): void {
    if (this.streamFinished && this.pendingDecodes.size === 0 && this.sources.size === 0) {
      this.resolveCompletionOnce(this.receivedChunks > 0 && !this.stopped);
    }
  }

  private resolveCompletionOnce(played: boolean): void {
    if (this.completed) return;
    this.completed = true;
    this.resolveCompletion(played);
  }
}

function releasePcmPlayer(player: ExpressivePcmStreamPlayer): void {
  if (activePcmPlayer === player) activePcmPlayer = null;
  if (activeAudioLipSync === player.lipSync) activeAudioLipSync = null;
  player.dispose();
}

type PcmStreamAttempt = 'played' | 'unavailable' | 'failed' | 'aborted';

async function playExpressivePcmStream(params: {
  cleanText: string;
  resolvedLang: string;
  mod: SpeechModule;
  emotion: SpeechEmotion;
  voiceGender?: LibraryVoiceGender;
  voiceName?: string;
  locale?: string;
  rate: number;
  signal: AbortSignal;
  seq: number;
  onStart?: () => void;
}): Promise<PcmStreamAttempt> {
  let player: ExpressivePcmStreamPlayer | null = null;
  const receivedFrames: StreamAudioFrame[] = [];
  const cacheKey = expressiveSpeechCacheKey(params);
  try {
    player = new ExpressivePcmStreamPlayer(params.rate, () => {
      if (params.seq === activePlaySeq && !params.signal.aborted) params.onStart?.();
    });
    activePcmPlayer = player;
    activeAudioLipSync = player.lipSync;
    activeSpeechText = params.cleanText;
    // Called before fetch/await so a tap on iOS Safari unlocks the audio context.
    player.resumeFromUserGesture();

    const response = await fetch('/api/ai/tts/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
      credentials: 'include',
      signal: params.signal,
      body: JSON.stringify({
        text: params.cleanText,
        lang: params.resolvedLang,
        module: params.mod,
        emotion: params.emotion,
        voiceGender: params.voiceGender,
        voiceName: params.voiceName,
        locale: params.locale || undefined,
      }),
    });

    if (!response.ok || !response.body) {
      const status: PcmStreamAttempt = response.status === 404 || response.status === 405
        ? 'unavailable'
        : 'failed';
      releasePcmPlayer(player);
      return status;
    }

    const result = await readExpressivePcmStream(response, (frame) => {
      receivedFrames.push(frame);
      player?.enqueueFrame(frame);
    });

    if (params.signal.aborted || params.seq !== activePlaySeq) {
      player.stop();
      return 'aborted';
    }

    await player.waitForPendingDecodes();
    if (params.signal.aborted || params.seq !== activePlaySeq) {
      player.stop();
      return 'aborted';
    }

    if (player.receivedChunks === 0 && result.serverReportedError) {
      player.stop();
      return 'failed';
    }

    if (player.receivedChunks > 0 && receivedFrames.length > 0) {
      cacheExpressivePcmPrefetch(cacheKey, receivedFrames);
    }
    player.finish();
    const played = await player.completion;
    if (params.seq !== activePlaySeq || params.signal.aborted) return 'aborted';
    return played ? 'played' : 'failed';
  } catch (err: any) {
    if (params.signal.aborted || params.seq !== activePlaySeq || err?.name === 'AbortError') {
      player?.stop();
      return 'aborted';
    }
    if (player && receivedFrames.length > 0) {
      await player.waitForPendingDecodes();
      if (player.receivedChunks > 0) {
        cacheExpressivePcmPrefetch(cacheKey, receivedFrames);
        player.finish();
        const played = await player.completion;
        return played ? 'played' : 'failed';
      }
    }
    return 'unavailable';
  } finally {
    if (player) {
      releasePcmPlayer(player);
    }
  }
}

/** Real-time Web Audio API lip-sync frame sampled directly from expressiveSpeech audio output */
export function getExpressiveSpeechLipSyncFrame(): LiveLipSyncFrame {
  const audio = activeAudioEl;
  const playing = Boolean((audio && !audio.paused && !audio.ended) || activePcmPlayer?.isPlaying());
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
  if (activePcmPlayer?.isPlaying()) return { text: activeSpeechText, progress: -0.01 };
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

function expressiveSpeechCacheKey(params: {
  cleanText: string;
  resolvedLang: string;
  mod: SpeechModule;
  emotion: SpeechEmotion;
  voiceGender?: LibraryVoiceGender;
  voiceName?: string;
  locale?: string;
}): string {
  return `${params.mod}:${params.emotion}:${params.voiceGender || 'auto'}:${params.voiceName || 'default'}:${params.locale || params.resolvedLang}:${params.cleanText}`;
}

async function readExpressivePcmStream(
  response: Response,
  onFrame: (frame: StreamAudioFrame) => void,
): Promise<{ chunksReceived: number; serverReportedError: boolean }> {
  if (!response.body) return { chunksReceived: 0, serverReportedError: false };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let chunksReceived = 0;
  let serverReportedError = false;

  const consumeLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const frame = JSON.parse(trimmed);
      if (frame?.type === 'audio_mp3' && typeof frame.data === 'string' && frame.data.length > 16) {
        onFrame({ kind: 'mp3', data: frame.data, mimeType: typeof frame.mimeType === 'string' ? frame.mimeType : 'audio/mpeg' });
        chunksReceived += 1;
      } else if (frame?.type === 'audio' && typeof frame.data === 'string') {
        onFrame({ kind: 'pcm', data: frame.data });
        chunksReceived += 1;
      } else if (frame?.type === 'error') {
        serverReportedError = true;
      }
    } catch {
      // Ignore malformed frames while preserving subsequent complete NDJSON frames.
    }
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      let newline = pending.indexOf('\n');
      while (newline >= 0) {
        consumeLine(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
        newline = pending.indexOf('\n');
      }
    }
    pending += decoder.decode();
    if (pending.trim()) consumeLine(pending);
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  return { chunksReceived, serverReportedError };
}

async function requestExpressivePcmPrefetch(params: {
  cleanText: string;
  resolvedLang: string;
  mod: SpeechModule;
  emotion: SpeechEmotion;
  voiceGender?: LibraryVoiceGender;
  voiceName?: string;
  locale?: string;
}): Promise<StreamAudioFrame[] | null> {
  const frames: StreamAudioFrame[] = [];
  try {
    const response = await fetch('/api/ai/tts/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
      credentials: 'include',
      body: JSON.stringify({
        text: params.cleanText,
        lang: params.resolvedLang,
        module: params.mod,
        emotion: params.emotion,
        voiceGender: params.voiceGender,
        voiceName: params.voiceName,
        locale: params.locale || undefined,
      }),
    });
    if (!response.ok || !response.body) return null;
    const result = await readExpressivePcmStream(response, (frame) => frames.push(frame));
    return result.chunksReceived > 0 ? frames : null;
  } catch {
    return frames.length > 0 ? frames : null;
  }
}

function cacheExpressivePcmPrefetch(key: string, frames: StreamAudioFrame[]): void {
  if (pcmPrefetchCache.has(key)) pcmPrefetchCache.delete(key);
  while (pcmPrefetchCache.size >= PCM_PREFETCH_CACHE_LIMIT) {
    const oldest = pcmPrefetchCache.keys().next().value;
    if (!oldest) break;
    pcmPrefetchCache.delete(oldest);
  }
  pcmPrefetchCache.set(key, frames);
}

function getCachedExpressivePcm(key: string): StreamAudioFrame[] | undefined {
  const frames = pcmPrefetchCache.get(key);
  if (!frames) return undefined;
  pcmPrefetchCache.delete(key);
  pcmPrefetchCache.set(key, frames);
  return frames;
}

async function playCachedExpressivePcm(params: {
  chunks: StreamAudioFrame[];
  rate: number;
  cleanText: string;
  seq: number;
  onStart?: () => void;
}): Promise<boolean> {
  let player: ExpressivePcmStreamPlayer | null = null;
  try {
    player = new ExpressivePcmStreamPlayer(params.rate, () => {
      if (params.seq === activePlaySeq) params.onStart?.();
    });
    activePcmPlayer = player;
    activeAudioLipSync = player.lipSync;
    activeSpeechText = params.cleanText;
    player.resumeFromUserGesture();
    for (const frame of params.chunks) {
      if (params.seq !== activePlaySeq) {
        player.stop();
        return false;
      }
      player.enqueueFrame(frame);
    }
    await player.waitForPendingDecodes();
    if (params.seq !== activePlaySeq) {
      player.stop();
      return false;
    }
    player.finish();
    return await player.completion;
  } catch {
    return false;
  } finally {
    if (player) releasePcmPlayer(player);
  }
}

async function fetchExpressiveTtsAudioUrl(params: {
  cleanText: string;
  resolvedLang: string;
  mod: SpeechModule;
  emotion: SpeechEmotion;
  voiceGender?: LibraryVoiceGender;
  voiceName?: string;
  locale?: string;
  signal?: AbortSignal;
  segments?: Array<{ id: string; text: string }>;
  onTimings?: ExpressiveSpeakOptions['onTimings'];
}): Promise<string | null> {
  const cacheKey = expressiveSpeechCacheKey(params);
  const cached = audioUrlCache.get(cacheKey);
  if (cached) return cached;

  const existingInFlight = inFlightTtsFetches.get(cacheKey);
  if (existingInFlight) return existingInFlight;

  const task = (async (): Promise<string | null> => {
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
          voiceGender: params.voiceGender,
          voiceName: params.voiceName,
          locale: params.locale || undefined,
          segments: params.segments && params.segments.length > 0 ? params.segments : undefined,
        }),
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data?.success || typeof data?.audioBase64 !== 'string' || data.audioBase64.length <= 64) {
        return null;
      }
      if (params.onTimings && Array.isArray(data.timings)) {
        try { params.onTimings(data.timings); } catch {}
      }
      const audioUrl = base64ToWavUrl(data.audioBase64, data.mimeType || 'audio/wav');
      cacheAudioUrl(cacheKey, audioUrl);
      return audioUrl;
    } catch (err: any) {
      if (err?.name === 'AbortError' || params.signal?.aborted) return null;
      return null;
    }
  })().finally(() => {
    inFlightTtsFetches.delete(cacheKey);
  });

  inFlightTtsFetches.set(cacheKey, task);
  return task;
}

export function hasCachedExpressiveSpeech(
  opts: Pick<ExpressiveSpeakOptions, 'text' | 'lang' | 'module' | 'emotion' | 'voiceGender' | 'voiceName' | 'locale'>
): boolean {
  const cleanText = String(opts.text || '').trim().slice(0, 600);
  if (!cleanText) return false;
  const resolvedLang = normalizeLang(opts.lang, cleanText);
  const mod: SpeechModule = opts.module || 'library';
  const emotion: SpeechEmotion =
    opts.emotion || (mod === 'language' ? 'warm_tutor' : mod === 'library' ? 'storyteller' : 'heartfelt');
  const voiceGender: LibraryVoiceGender =
    opts.voiceGender || (mod === 'library' ? getLibraryVoiceGender() : 'auto');
  const key = expressiveSpeechCacheKey({
    cleanText,
    resolvedLang,
    mod,
    emotion,
    voiceGender,
    voiceName: opts.voiceName,
    locale: opts.locale,
  });
  return pcmPrefetchCache.has(key) || audioUrlCache.has(key);
}

export async function prefetchExpressiveSpeech(
  opts: Pick<ExpressiveSpeakOptions, 'text' | 'lang' | 'module' | 'emotion' | 'voiceGender' | 'voiceName' | 'locale'>
): Promise<void> {
  const cleanText = String(opts.text || '').trim().slice(0, 600);
  if (!cleanText) return;
  const resolvedLang = normalizeLang(opts.lang, cleanText);
  const mod: SpeechModule = opts.module || 'library';
  const emotion: SpeechEmotion =
    opts.emotion || (mod === 'language' ? 'warm_tutor' : mod === 'library' ? 'storyteller' : 'heartfelt');
  const voiceGender: LibraryVoiceGender =
    opts.voiceGender || (mod === 'library' ? getLibraryVoiceGender() : 'auto');
  const params = {
    cleanText,
    resolvedLang,
    mod,
    emotion,
    voiceGender,
    voiceName: opts.voiceName,
    locale: opts.locale,
  };

  if (mod === 'library') {
    const key = expressiveSpeechCacheKey(params);
    if (pcmPrefetchCache.has(key) || audioUrlCache.has(key)) return;
    let pending = pcmPrefetchInFlight.get(key);
    if (!pending) {
      pending = (async () => {
        const frames = await requestExpressivePcmPrefetch(params);
        if (frames?.length) {
          cacheExpressivePcmPrefetch(key, frames);
          return frames;
        }
        await fetchExpressiveTtsAudioUrl(params);
        return null;
      })().finally(() => {
        pcmPrefetchInFlight.delete(key);
      });
      pcmPrefetchInFlight.set(key, pending);
    }
    await pending;
    return;
  }

  await fetchExpressiveTtsAudioUrl(params);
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

function fallbackBrowserSpeak(opts: ExpressiveSpeakOptions, _resolvedLang: string, seq: number) {
  // 用户定版（2026-11-27）：全站只用谷歌声音，浏览器机械合成音兜底已移除。
  // 谷歌声音取不到时直接结束（触发 onError/onEnd 让界面状态正常收尾），不播机械音。
  if (seq !== activePlaySeq) return;
  opts.onError?.();
  opts.onEnd?.();
}

export function primeExpressiveAudio(): void {
  if (typeof window === 'undefined') return;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    if (!sharedPcmContext || sharedPcmContext.state === 'closed') {
      try {
        sharedPcmContext = new Ctx({ sampleRate: 24000, latencyHint: 'interactive' });
      } catch {
        sharedPcmContext = new Ctx();
      }
    }
    if (sharedPcmContext.state === 'suspended') {
      void sharedPcmContext.resume().catch(() => {});
    }
  } catch {}
}

export function stripFigureTokensForSpeech(text: string): string {
  return String(text || '')
    .replace(/\[\[ONE_FIG:[\s\S]*?\]\]/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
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
  if (activePcmPlayer) {
    const player = activePcmPlayer;
    activePcmPlayer = null;
    player.stop();
    player.dispose();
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
  const voiceGender: LibraryVoiceGender =
    opts.voiceGender || (mod === 'library' ? getLibraryVoiceGender() : 'auto');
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
    let streamAttempt: PcmStreamAttempt | null = null;
    if (mod === 'library') {
      const streamParams = {
        cleanText,
        resolvedLang,
        mod,
        emotion,
        voiceGender,
        voiceName: opts.voiceName,
        locale: locale || undefined,
      };
      const cacheKey = expressiveSpeechCacheKey(streamParams);
      if (!pcmPrefetchCache.has(cacheKey) && pcmPrefetchInFlight.has(cacheKey)) {
        await pcmPrefetchInFlight.get(cacheKey);
      }
      if (seq !== activePlaySeq) return false;

      const prewarmed = getCachedExpressivePcm(cacheKey);
      if (prewarmed?.length) {
        const played = await playCachedExpressivePcm({
          chunks: prewarmed,
          rate,
          cleanText,
          seq,
          onStart: opts.onStart,
        });
        if (seq !== activePlaySeq) return false;
        if (played) {
          opts.onEnd?.();
          return true;
        }
      } else {
        const cachedUrl = audioUrlCache.get(cacheKey);
        if (cachedUrl) {
          const cachedOk = await playUrl(cachedUrl);
          if (cachedOk) return true;
        } else {
          streamAttempt = await playExpressivePcmStream({
            ...streamParams,
            rate,
            signal: controller.signal,
            seq,
            onStart: opts.onStart,
          });
          if (seq !== activePlaySeq || streamAttempt === 'aborted') return false;
          if (streamAttempt === 'played') {
            opts.onEnd?.();
            return true;
          }
        }
      }
    }

    const shouldUseUnary = mod !== 'library' || streamAttempt === 'unavailable' || streamAttempt === 'failed';
    if (shouldUseUnary) {
      const audioUrl = await fetchExpressiveTtsAudioUrl({
        cleanText,
        resolvedLang,
        mod,
        emotion,
        voiceGender,
        voiceName: opts.voiceName,
        locale: locale || undefined,
        signal: controller.signal,
        segments: opts.segments,
        onTimings: opts.onTimings,
      });
      if (seq !== activePlaySeq) return false;
      if (audioUrl) {
        const ok = await playUrl(audioUrl);
        if (ok) return true;
      }
    }

    const getUrl = `/api/ai/tts?text=${encodeURIComponent(cleanText.slice(0, 220))}&lang=${encodeURIComponent(resolvedLang)}&voiceGender=${encodeURIComponent(voiceGender)}`;
    const okGet = await playUrl(getUrl);
    if (okGet) return true;
  } catch (err: any) {
    if (err?.name === 'AbortError' || seq !== activePlaySeq) return false;
  } finally {
    if (activeAbortController === controller) activeAbortController = null;
  }

  if (seq !== activePlaySeq) return false;
  fallbackBrowserSpeak(opts, resolvedLang, seq);
  return false;
}
