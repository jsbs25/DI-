/**
 * ONE INTERPRETER — Real-Time Speech Synthesis & Headphone Playback Queue
 *
 * Guarantees reliable, non-overlapping, low-latency voice output across all operating tiers:
 *  Tier 1: Live streaming PCM24k from WebSocket (tracked via `markStreamAudioReceived` so we never double-speak)
 *  Tier 2: Neural TTS API (`/api/interpreter/tts`) routed through Web Audio API with optional StereoPannerNode
 *          for Earbud Left/Right Split (Channel A -> Left ear, Channel B -> Right ear) and `setSinkId` device routing
 *  Tier 3: Instant offline OS Web Speech Synthesis (`window.speechSynthesis`) with best-voice ranking
 *          for zero-network / offline interpretation
 */

export interface TtsQueueItem {
  segmentId: string;
  text: string;
  language: string;
  channel: 'A' | 'B';
  rate: number;
  volume: number;
  preferOffline?: boolean;
  earbudStereoSplit?: boolean;
  outputDeviceId?: string;
}

export interface RealtimeTtsQueueOptions {
  fetchNeuralTts?: (text: string, language: string) => Promise<{ audioBase64: string; mimeType?: string } | null>;
  playNeuralViaEngine?: (
    audioBase64: string,
    mimeType: string,
    segmentId: string,
    channel: 'A' | 'B',
  ) => Promise<void>;
  onSpeakingChange?: (speaking: boolean, channel?: 'A' | 'B') => void;
}

const BCP47_MAP: Record<string, string> = {
  zh: 'zh-CN',
  'zh-tw': 'zh-TW',
  en: 'en-US',
  ar: 'ar-SA',
  ja: 'ja-JP',
  ko: 'ko-KR',
  fr: 'fr-FR',
  es: 'es-ES',
  de: 'de-DE',
  ru: 'ru-RU',
  pt: 'pt-BR',
  it: 'it-IT',
  tr: 'tr-TR',
};

export function resolveBcp47VoiceLang(code: string): string {
  const norm = String(code || '').trim().toLowerCase();
  if (!norm || norm === 'auto') return 'zh-CN';
  if (BCP47_MAP[norm]) return BCP47_MAP[norm];
  const base = norm.split(/[-_]/)[0];
  return BCP47_MAP[base] || norm;
}

/**
 * Selects the highest-quality available OS voice for a target language
 * (prefers Enhanced / Premium / Neural / Natural voices over legacy robotic voices).
 */
export function pickBestBrowserVoice(language: string): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const targetBcp = resolveBcp47VoiceLang(language).toLowerCase();
  const base = targetBcp.split('-')[0];

  const matching = voices.filter((v) => {
    const vl = (v.lang || '').toLowerCase();
    return vl === targetBcp || vl.startsWith(`${base}-`) || vl === base;
  });
  if (matching.length === 0) return null;

  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    let score = 0;
    const name = `${v.name} ${v.voiceURI}`.toLowerCase();
    if (v.lang.toLowerCase() === targetBcp) score += 20;
    if (/natural|neural|premium|enhanced|siri|tingting|meijia|samantha|maged|tarik|majed|laila|online/i.test(name)) {
      score += 35;
    }
    if (v.localService) score += 10; // works reliably offline!
    if (/compact|espeak/i.test(name)) score -= 15;
    return score;
  };

  matching.sort((a, b) => scoreVoice(b) - scoreVoice(a));
  return matching[0] || null;
}

export class RealtimeTtsQueue {
  private readonly opts: RealtimeTtsQueueOptions;
  private readonly queue: TtsQueueItem[] = [];
  private readonly streamAudioSeenIds = new Set<string>();
  private readonly spokenIds = new Set<string>();
  private processing = false;
  private disposed = false;
  private currentAudio: HTMLAudioElement | null = null;
  private generation = 0;

  constructor(opts: RealtimeTtsQueueOptions = {}) {
    this.opts = opts;
  }

  /**
   * Marks that a segment already received live streaming neural PCM audio over WebSocket,
   * preventing duplicate synthesis when the segment finalizes.
   */
  public markStreamAudioReceived(segmentId?: string) {
    if (!segmentId) return;
    this.streamAudioSeenIds.add(segmentId);
    if (this.streamAudioSeenIds.size > 400) {
      const first = this.streamAudioSeenIds.values().next().value;
      if (first) this.streamAudioSeenIds.delete(first);
    }
  }

  public hasStreamAudio(segmentId?: string): boolean {
    if (!segmentId) return false;
    return this.streamAudioSeenIds.has(segmentId);
  }

  /**
   * Enqueues a finalized translated utterance for synthesis if it has not already been spoken.
   */
  public enqueue(item: TtsQueueItem, forceReplay = false) {
    if (this.disposed) return;
    const text = String(item.text || '').trim();
    if (!text) return;

    if (!forceReplay) {
      if (this.streamAudioSeenIds.has(item.segmentId) || this.spokenIds.has(item.segmentId)) {
        return;
      }
      if (this.queue.some((q) => q.segmentId === item.segmentId)) {
        return;
      }
    }

    // Keep queue bounded so continuous speech never falls minutes behind
    while (this.queue.length >= 4) {
      this.queue.shift();
    }

    this.queue.push({ ...item, text });
    if (!this.processing) {
      void this.drain();
    }
  }

  public cancelAll() {
    this.generation += 1;
    this.queue.length = 0;
    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio.src = '';
      } catch {}
      this.currentAudio = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    this.processing = false;
    this.opts.onSpeakingChange?.(false);
  }

  public dispose() {
    this.disposed = true;
    this.cancelAll();
  }

  private async drain() {
    if (this.processing || this.disposed) return;
    this.processing = true;
    const gen = this.generation;

    try {
      while (!this.disposed && gen === this.generation && this.queue.length > 0) {
        const item = this.queue.shift()!;
        this.spokenIds.add(item.segmentId);
        if (this.spokenIds.size > 400) {
          const first = this.spokenIds.values().next().value;
          if (first) this.spokenIds.delete(first);
        }

        this.opts.onSpeakingChange?.(true, item.channel);

        let playedNeural = false;
        const canTryOnline =
          !item.preferOffline &&
          typeof this.opts.fetchNeuralTts === 'function' &&
          (typeof navigator === 'undefined' || navigator.onLine !== false);

        if (canTryOnline && this.opts.fetchNeuralTts) {
          try {
            const neural = await this.opts.fetchNeuralTts(item.text, item.language);
            if (gen !== this.generation || this.disposed) break;
            if (neural?.audioBase64) {
              if (this.opts.playNeuralViaEngine) {
                await this.opts.playNeuralViaEngine(
                  neural.audioBase64,
                  neural.mimeType || 'audio/wav',
                  item.segmentId,
                  item.channel,
                );
                playedNeural = true;
              } else {
                await this.playBase64AudioElement(
                  neural.audioBase64,
                  neural.mimeType || 'audio/wav',
                  item.rate,
                  item.volume,
                  item.outputDeviceId,
                );
                playedNeural = true;
              }
            }
          } catch {
            playedNeural = false;
          }
        }

        if (!playedNeural && gen === this.generation && !this.disposed) {
          await this.speakWithBrowserSynthesis(item);
        }
      }
    } finally {
      if (gen === this.generation) {
        this.processing = false;
        this.opts.onSpeakingChange?.(false);
      }
    }
  }

  private playBase64AudioElement(
    b64: string,
    mimeType: string,
    rate: number,
    volume: number,
    outputDeviceId?: string,
  ): Promise<void> {
    return new Promise((resolve) => {
      if (typeof Audio === 'undefined') {
        resolve();
        return;
      }
      const audio = new Audio(`data:${mimeType};base64,${b64}`);
      this.currentAudio = audio;
      audio.playbackRate = Math.min(1.5, Math.max(0.75, rate || 1));
      audio.volume = Math.min(1, Math.max(0, volume ?? 1));
      if (outputDeviceId && typeof (audio as any).setSinkId === 'function') {
        void (audio as any).setSinkId(outputDeviceId).catch(() => {});
      }
      const finish = () => {
        if (this.currentAudio === audio) this.currentAudio = null;
        resolve();
      };
      audio.onended = finish;
      audio.onerror = finish;
      audio.play().catch(finish);
    });
  }

  private speakWithBrowserSynthesis(item: TtsQueueItem): Promise<void> {
    return new Promise((resolve) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        resolve();
        return;
      }
      try {
        const utt = new SpeechSynthesisUtterance(item.text);
        utt.lang = resolveBcp47VoiceLang(item.language);
        const bestVoice = pickBestBrowserVoice(item.language);
        if (bestVoice) utt.voice = bestVoice;
        utt.rate = Math.min(1.5, Math.max(0.75, item.rate || 1));
        utt.volume = Math.min(1, Math.max(0, item.volume ?? 1));

        // Safety timeout in case a mobile browser never fires onend
        const estimatedMs = Math.max(4500, Math.min(25000, item.text.length * 240));
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, estimatedMs);
        utt.onend = done;
        utt.onerror = done;

        window.speechSynthesis.speak(utt);
      } catch {
        resolve();
      }
    });
  }
}
