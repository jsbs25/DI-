/**
 * Global singleton HTMLAudioElement engine.
 * IMPORTANT: Must not create multiple independent audio elements/instances.
 */
export type AudioEngineEvents = {
  time: (current: number, duration: number) => void;
  duration: (duration: number) => void;
  ended: () => void;
  error: (message: string) => void;
  play: () => void;
  pause: () => void;
  loaded: () => void;
};

type Handler<K extends keyof AudioEngineEvents> = AudioEngineEvents[K];

// ~0.1s of silence, used only to unlock the element inside a user gesture.
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';

class GlobalAudioEngine {
  private audio: HTMLAudioElement | null = null;
  private listeners = new Map<keyof AudioEngineEvents, Set<Function>>();
  private bound = false;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private attachedTo: HTMLAudioElement | null = null;
  private currentSrc?: string;
  private unlocked = false;
  private unlocking = false;
  private loading = false;
  private lastPlayErrorName: string | null = null;

  get element(): HTMLAudioElement | null {
    if (typeof document === 'undefined') return null;
    if (this.audio) return this.audio;
    const el = document.createElement('audio');
    el.preload = 'auto';
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    el.setAttribute('x-webkit-airplay', 'allow');
    // Do not force crossOrigin: some valid audio hosts omit CORS headers and would fail to load/play.
    // Visual analyser is best-effort when CORS allows it.
    // keep it out of layout but in DOM for consistent behavior
    el.style.position = 'fixed';
    el.style.width = '1px';
    el.style.height = '1px';
    el.style.opacity = '0';
    el.style.pointerEvents = 'none';
    el.style.left = '-9999px';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    this.audio = el;
    this.bind(el);
    return el;
  }

  private bind(el: HTMLAudioElement) {
    if (this.bound) return;
    this.bound = true;
    el.addEventListener('timeupdate', () => this.emit('time', el.currentTime || 0, Number.isFinite(el.duration) ? el.duration : 0));
    el.addEventListener('durationchange', () => this.emit('duration', Number.isFinite(el.duration) ? el.duration : 0));
    el.addEventListener('loadedmetadata', () => {
      this.loading = false;
      this.emit('loaded');
      this.emit('duration', Number.isFinite(el.duration) ? el.duration : 0);
    });
    el.addEventListener('canplay', () => {
      this.loading = false;
    });
    el.addEventListener('playing', () => {
      this.loading = false;
      this.unlocked = true;
      this.emit('play');
    });
    el.addEventListener('ended', () => this.emit('ended'));
    el.addEventListener('pause', () => {
      // Ignore synthetic pause events fired while swapping src / el.load() or silent gesture unlock
      if (this.loading || this.unlocking) return;
      this.emit('pause');
    });
    el.addEventListener('play', () => {
      if (this.unlocking) return;
      this.unlocked = true;
      this.emit('play');
    });
    el.addEventListener('error', () => {
      this.loading = false;
      if (this.unlocking || !this.currentSrc || !el.getAttribute('src')) return;
      const mediaErr = el.error;
      const codeMap: Record<number, string> = {
        1: '音频加载已中止',
        2: '网络异常导致音频流中断，请切换其它曲目或稍后重试',
        3: '音频解码失败或格式不受支持',
        4: '当前音频来源不可访问或受域限制',
      };
      const msg = mediaErr ? (codeMap[mediaErr.code] || `音频加载失败 (${mediaErr.code})`) : '音频播放失败';
      this.emit('error', msg);
    });
  }

  on<K extends keyof AudioEngineEvents>(event: K, handler: Handler<K>) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(handler as Function);
    return () => this.off(event, handler);
  }

  off<K extends keyof AudioEngineEvents>(event: K, handler: Handler<K>) {
    this.listeners.get(event)?.delete(handler as Function);
  }

  private emit<K extends keyof AudioEngineEvents>(event: K, ...args: Parameters<AudioEngineEvents[K]>) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of Array.from(set)) {
      try { (fn as any)(...args); } catch {}
    }
  }

  async load(src?: string) {
    const el = this.element;
    if (!el) return;
    if (!src) {
      this.loading = true;
      this.currentSrc = undefined;
      el.removeAttribute('src');
      try { el.load(); } catch {}
      this.loading = false;
      return;
    }
    if (this.currentSrc === src && el.getAttribute('src') === src) return;
    this.loading = true;
    this.unlocking = false;
    this.currentSrc = src;
    el.src = src;
    try { el.load(); } catch {}
    // Keep loading guard briefly across the synchronous pause event dispatched by el.load()
    setTimeout(() => {
      if (this.currentSrc === src) this.loading = false;
    }, 120);
  }

  async play() {
    const el = this.element;
    if (!el || !this.currentSrc || !el.getAttribute('src')) return false;
    this.lastPlayErrorName = null;
    try {
      await el.play();
      this.unlocked = true;
      this.loading = false;
      return true;
    } catch (err: any) {
      const name = String(err?.name || '');
      this.lastPlayErrorName = name || 'PlayError';
      // AbortError happens when a rapid track switch supersedes this play() promise — not a real failure
      if (name === 'AbortError') return true;
      return false;
    }
  }

  getLastPlayErrorName() {
    return this.lastPlayErrorName;
  }

  pause() {
    try { this.element?.pause(); } catch {}
  }

  seek(sec: number) {
    const el = this.element;
    if (!el || !Number.isFinite(sec)) return;
    try { el.currentTime = Math.max(0, sec); } catch {}
  }

  setVolume(volume: number, muted: boolean) {
    const el = this.element;
    if (!el) return;
    try {
      el.volume = Math.min(1, Math.max(0, volume));
      el.muted = !!muted;
    } catch {}
  }

  getAnalyser(): AnalyserNode | null {
    if (typeof window === 'undefined') return null;
    const el = this.element;
    if (!el) return null;
    if (this.analyser) return this.analyser;
    try {
      if (this.attachedTo && this.attachedTo !== el) {
        // cannot safely reattach a different media element to an existing source in most browsers
        return this.analyser;
      }
      const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return null;
      const ctx: AudioContext = this.audioCtx || new AudioCtx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      const source = ctx.createMediaElementSource(el);
      source.connect(analyser);
      analyser.connect(ctx.destination);
      this.audioCtx = ctx;
      this.analyser = analyser;
      this.sourceNode = source;
      this.attachedTo = el;
      return analyser;
    } catch {
      return this.analyser;
    }
  }

  async resumeContext() {
    try {
      if (this.audioCtx && this.audioCtx.state === 'suspended') await this.audioCtx.resume();
    } catch {}
  }

  unlockPlayback() {
    try {
      const el = this.element;
      // iOS Safari: an audio element that has never played inside a user
      // gesture rejects later async play() calls (NotAllowedError). Play a
      // tiny silent clip ONCE right now (inside a user gesture) to unlock this
      // element for the rest of the session — NEVER overwrite an active track!
      if (el && !this.unlocked && !this.unlocking && !this.currentSrc && !el.getAttribute('src')) {
        this.unlocking = true;
        el.src = SILENT_WAV_DATA_URI;
        const p = el.play();
        const restore = (succeeded: boolean) => {
          this.unlocking = false;
          if (succeeded) this.unlocked = true;
          // CRITICAL: If a real track was loaded while silent WAV was unlocking, do NOT pause or wipe el.src!
          if (this.currentSrc) return;
          try {
            el.pause();
            el.removeAttribute('src');
            el.load();
          } catch {}
        };
        if (p && typeof p.then === 'function') {
          p.then(() => restore(true)).catch(() => restore(false));
        } else {
          restore(true);
        }
      }
      // Create the AudioContext inside the gesture too, so resume() later works.
      if (!this.audioCtx && typeof window !== 'undefined') {
        try {
          const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
          if (AudioCtx) this.audioCtx = new AudioCtx();
        } catch {}
      }
      void this.resumeContext();
    } catch {}
  }

  getCurrentSrc() { return this.currentSrc; }
  getElement() { return this.audio; }
}

let singleton: GlobalAudioEngine | null = null;

export function getGlobalAudioEngine(): GlobalAudioEngine {
  if (!singleton) singleton = new GlobalAudioEngine();
  return singleton;
}
