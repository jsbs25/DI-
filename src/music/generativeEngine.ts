/**
 * ONE 随机生成音乐引擎（原生 WebAudio，无第三方依赖）
 *
 * 原理：种子随机数 → 随机调性/和弦进行/速度 → 五声音阶随机游走旋律 +
 * 和弦垫 + 根音贝斯 + 轻节奏，用 lookahead 调度无限生成，每次都不一样。
 *
 * iOS / PWA 适配：
 * - AudioContext 懒创建，只在用户手势（点击播放）里 resume；
 * - 页面隐藏/锁屏时 suspend，回到前台自动 resume；
 * - 设置 Media Session 元数据与播放/暂停控制。
 */

export type GenerativeStyleId = 'calm' | 'focus' | 'sleep' | 'energy';

export interface GenerativeStyleMeta {
  id: GenerativeStyleId;
  zh: string;
  en: string;
  descZh: string;
  descEn: string;
}

export const GENERATIVE_STYLES: GenerativeStyleMeta[] = [
  { id: 'calm', zh: '舒缓', en: 'Calm', descZh: '慢速大调五声 · 柔和', descEn: 'Slow major pentatonic' },
  { id: 'focus', zh: '专注', en: 'Focus', descZh: '中速小调五声 · 稳定脉冲', descEn: 'Steady minor pentatonic' },
  { id: 'sleep', zh: '睡眠', en: 'Sleep', descZh: '极慢低音区 · 稀疏长音', descEn: 'Very slow & sparse' },
  { id: 'energy', zh: '活力', en: 'Energy', descZh: '明快节奏 · 明亮音色', descEn: 'Bright & rhythmic' },
];

interface StyleConfig {
  bpmMin: number;
  bpmMax: number;
  /** 五声音阶半音偏移 */
  scale: number[];
  minorKey: boolean;
  /** 主音 MIDI 范围（旋律中心） */
  rootMin: number;
  rootMax: number;
  melodyWave: OscillatorType;
  padWave: OscillatorType;
  /** 每个八分音符槽位出音概率 */
  density: number;
  /** 旋律最长音符（八分音符数） */
  maxNoteLen: number;
  /** 每和弦持续小节数 */
  barsPerChord: number;
  padGain: number;
  bassGain: number;
  melodyGain: number;
  hat: boolean;
  kick: boolean;
  filterFreq: number;
  reverbWet: number;
  delayWet: number;
}

const STYLE_CONFIGS: Record<GenerativeStyleId, StyleConfig> = {
  calm: {
    bpmMin: 62, bpmMax: 72,
    scale: [0, 2, 4, 7, 9], minorKey: false,
    rootMin: 57, rootMax: 62,
    melodyWave: 'triangle', padWave: 'sine',
    density: 0.42, maxNoteLen: 4, barsPerChord: 1,
    padGain: 0.16, bassGain: 0.2, melodyGain: 0.22,
    hat: false, kick: false,
    filterFreq: 2400, reverbWet: 0.32, delayWet: 0.16,
  },
  focus: {
    bpmMin: 76, bpmMax: 88,
    scale: [0, 3, 5, 7, 10], minorKey: true,
    rootMin: 55, rootMax: 60,
    melodyWave: 'triangle', padWave: 'triangle',
    density: 0.55, maxNoteLen: 3, barsPerChord: 1,
    padGain: 0.13, bassGain: 0.22, melodyGain: 0.2,
    hat: true, kick: false,
    filterFreq: 2800, reverbWet: 0.22, delayWet: 0.12,
  },
  sleep: {
    bpmMin: 48, bpmMax: 58,
    scale: [0, 2, 4, 7, 9], minorKey: false,
    rootMin: 50, rootMax: 55,
    melodyWave: 'sine', padWave: 'sine',
    density: 0.24, maxNoteLen: 6, barsPerChord: 2,
    padGain: 0.18, bassGain: 0.14, melodyGain: 0.16,
    hat: false, kick: false,
    filterFreq: 1600, reverbWet: 0.42, delayWet: 0.1,
  },
  energy: {
    bpmMin: 104, bpmMax: 120,
    scale: [0, 2, 4, 7, 9], minorKey: false,
    rootMin: 59, rootMax: 64,
    melodyWave: 'sawtooth', padWave: 'triangle',
    density: 0.68, maxNoteLen: 2, barsPerChord: 1,
    padGain: 0.11, bassGain: 0.26, melodyGain: 0.16,
    hat: true, kick: true,
    filterFreq: 3600, reverbWet: 0.18, delayWet: 0.14,
  },
};

/** 和弦进行模板：[根音半音偏移, 是否小三和弦]，以调主音为 0 */
const MAJOR_PROGRESSIONS: Array<Array<[number, boolean]>> = [
  [[0, false], [7, false], [9, true], [5, false]],   // I V vi IV
  [[0, false], [9, true], [5, false], [7, false]],   // I vi IV V
  [[9, true], [5, false], [0, false], [7, false]],   // vi IV I V
  [[0, false], [5, false], [9, true], [7, false]],   // I IV vi V
  [[5, false], [7, false], [0, false], [9, true]],   // IV V I vi
  [[0, false], [4, true], [5, false], [7, false]],   // I iii IV V
];

const MINOR_PROGRESSIONS: Array<Array<[number, boolean]>> = [
  [[0, true], [8, false], [3, false], [10, false]],  // i VI III VII
  [[0, true], [5, true], [8, false], [7, false]],    // i iv VI V
  [[0, true], [10, false], [8, false], [5, true]],   // i VII VI iv
  [[8, false], [3, false], [0, true], [7, false]],   // VI III i V
];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

interface GeneratedPiece {
  style: GenerativeStyleId;
  seed: number;
  bpm: number;
  rootMidi: number;
  progression: Array<[number, boolean]>;
  /** 旋律音高梯子（MIDI），两组八度五声音阶 */
  ladder: number[];
}

function generatePiece(style: GenerativeStyleId, seed: number): GeneratedPiece {
  const cfg = STYLE_CONFIGS[style];
  const rand = mulberry32(seed);
  const bpm = Math.round(cfg.bpmMin + rand() * (cfg.bpmMax - cfg.bpmMin));
  const rootMidi = Math.round(cfg.rootMin + rand() * (cfg.rootMax - cfg.rootMin));
  const templates = cfg.minorKey ? MINOR_PROGRESSIONS : MAJOR_PROGRESSIONS;
  const progression = templates[Math.floor(rand() * templates.length)];
  const ladder: number[] = [];
  for (let oct = -1; oct <= 1; oct++) {
    for (const s of cfg.scale) ladder.push(rootMidi + oct * 12 + s);
  }
  ladder.push(rootMidi + 24);
  return { style, seed, bpm, rootMidi, progression, ladder };
}

export type GenerativeEngineState = 'stopped' | 'playing' | 'paused';

export class GenerativeMusicEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private melodyBus: GainNode | null = null;
  private padBus: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private timer: ReturnType<typeof setInterval> | null = null;
  private piece: GeneratedPiece | null = null;
  private nextBarTime = 0;
  private barIndex = 0;
  private melodyPos = 7; // ladder 中段起步
  private volume = 0.8;
  private wasPlayingBeforeHide = false;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;

  state: GenerativeEngineState = 'stopped';
  onStateChange: ((s: GenerativeEngineState) => void) | null = null;

  private setState(s: GenerativeEngineState) {
    this.state = s;
    this.onStateChange?.(s);
  }

  private ensureContext(): AudioContext {
    if (this.ctx) return this.ctx;
    const AC: typeof AudioContext =
      window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new AC();
    this.ctx = ctx;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 24;
    comp.ratio.value = 6;
    comp.attack.value = 0.01;
    comp.release.value = 0.24;
    comp.connect(ctx.destination);

    this.master = ctx.createGain();
    this.master.gain.value = Math.pow(this.volume, 1.6) * 0.9;
    this.master.connect(comp);

    // 混响（生成式脉冲响应）
    const convolver = ctx.createConvolver();
    convolver.buffer = this.makeImpulse(ctx, 1.9, 2.6);
    const reverbGain = ctx.createGain();
    reverbGain.gain.value = 0.3;
    convolver.connect(reverbGain);
    reverbGain.connect(this.master);

    // 延时（附点八分，速度同步在 start 时设置）
    this.delayNode = ctx.createDelay(2);
    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = 2200;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.34;
    const delayGain = ctx.createGain();
    delayGain.gain.value = 0.14;
    this.delayNode.connect(delayFilter);
    delayFilter.connect(feedback);
    feedback.connect(this.delayNode);
    delayFilter.connect(delayGain);
    delayGain.connect(this.master);

    // 旋律总线（低通 + 干声/延时/混响发送）
    const melodyFilter = ctx.createBiquadFilter();
    melodyFilter.type = 'lowpass';
    melodyFilter.frequency.value = 2600;
    this.melodyBus = ctx.createGain();
    this.melodyBus.gain.value = 1;
    this.melodyBus.connect(melodyFilter);
    melodyFilter.connect(this.master);
    melodyFilter.connect(this.delayNode);
    melodyFilter.connect(convolver);

    // 垫音总线
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 1400;
    this.padBus = ctx.createGain();
    this.padBus.gain.value = 1;
    this.padBus.connect(padFilter);
    padFilter.connect(this.master);
    padFilter.connect(convolver);

    // 噪声缓冲（踩镲用）
    const len = Math.floor(ctx.sampleRate * 0.5);
    this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    ctx.onstatechange = () => {
      // iOS 锁屏/来电会把 context 打到 interrupted；回到前台且本在播放则恢复
      if (ctx.state === 'interrupted' && this.state === 'playing') {
        this.wasPlayingBeforeHide = true;
      }
      if (ctx.state === 'running' && this.wasPlayingBeforeHide && this.state === 'playing') {
        this.wasPlayingBeforeHide = false;
        this.nextBarTime = Math.max(this.nextBarTime, ctx.currentTime + 0.08);
      }
    };

    document.addEventListener('visibilitychange', this.handleVisibility);
    return ctx;
  }

  private handleVisibility = () => {
    if (!this.ctx) return;
    if (document.hidden) {
      if (this.state === 'playing') {
        this.wasPlayingBeforeHide = true;
        void this.ctx.suspend().catch(() => undefined);
      }
    } else if (this.wasPlayingBeforeHide && this.state === 'playing') {
      this.wasPlayingBeforeHide = false;
      void this.ctx.resume().catch(() => undefined);
      this.nextBarTime = Math.max(this.nextBarTime, this.ctx.currentTime + 0.08);
    }
  };

  private makeImpulse(ctx: AudioContext, durationSec: number, decay: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * durationSec);
    const buffer = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return buffer;
  }

  /** 在用户手势中调用：开始播放（style + seed 决定这一首） */
  async start(style: GenerativeStyleId, seed: number): Promise<void> {
    const ctx = this.ensureContext();
    if (this.suspendTimer) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
    this.piece = generatePiece(style, seed);
    this.barIndex = 0;
    this.melodyPos = Math.floor(this.piece.ladder.length / 2);
    if (this.delayNode) {
      const spb = 60 / this.piece.bpm;
      this.delayNode.delayTime.value = spb * 0.75; // 附点八分
    }
    try {
      await ctx.resume();
    } catch {
      /* iOS 偶发拒绝，下一次手势再恢复 */
    }
    this.nextBarTime = ctx.currentTime + 0.08;
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(this.schedule, 110);
    this.schedule();
    this.setState('playing');
    this.updateMediaSession(style);
  }

  /** 换一首：新种子重新生成 */
  async next(style: GenerativeStyleId): Promise<number> {
    const seed = Math.floor(Math.random() * 0xffffffff);
    await this.start(style, seed);
    return seed;
  }

  pause(): void {
    if (this.state !== 'playing') return;
    this.stopScheduling();
    this.setState('paused');
    this.updateMediaSessionPlayback('paused');
    if (this.ctx) {
      this.suspendTimer = setTimeout(() => {
        if (this.state === 'paused') void this.ctx?.suspend().catch(() => undefined);
      }, 250);
    }
  }

  async resume(): Promise<void> {
    if (!this.piece || !this.ctx) return;
    if (this.suspendTimer) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
    try {
      await this.ctx.resume();
    } catch {
      /* ignore */
    }
    this.nextBarTime = this.ctx.currentTime + 0.08;
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(this.schedule, 110);
    this.schedule();
    this.setState('playing');
    this.updateMediaSessionPlayback('playing');
  }

  stop(): void {
    this.stopScheduling();
    this.setState('stopped');
    this.updateMediaSessionPlayback('none');
    if (this.ctx && this.ctx.state === 'running') {
      this.suspendTimer = setTimeout(() => {
        if (this.state === 'stopped') void this.ctx?.suspend().catch(() => undefined);
      }, 250);
    }
  }

  private stopScheduling(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    // 已排程的音符最多再响 ~0.35s，靠主增益快速淡出避免咔哒
    if (this.ctx && this.master) {
      const now = this.ctx.currentTime;
      const target = Math.pow(this.volume, 1.6) * 0.9;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setValueAtTime(this.master.gain.value, now);
      this.master.gain.linearRampToValueAtTime(0.0001, now + 0.18);
      this.master.gain.setValueAtTime(target, now + 0.3);
    }
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(Math.pow(this.volume, 1.6) * 0.9, this.ctx.currentTime, 0.03);
    }
  }

  dispose(): void {
    this.stop();
    document.removeEventListener('visibilitychange', this.handleVisibility);
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }

  // ---------- Media Session ----------
  private updateMediaSession(style: GenerativeStyleId): void {
    try {
      const ms = (navigator as any).mediaSession;
      if (!ms) return;
      const meta = GENERATIVE_STYLES.find((s) => s.id === style);
      ms.metadata = new MediaMetadata({
        title: `随机生成音乐 · ${meta?.zh || ''}`,
        artist: 'ONE Music',
        album: 'ONE 独一',
      });
      ms.setActionHandler('play', () => void this.resume());
      ms.setActionHandler('pause', () => this.pause());
      ms.setActionHandler('stop', () => this.stop());
      ms.playbackState = 'playing';
    } catch {
      /* 不支持则忽略 */
    }
  }

  private updateMediaSessionPlayback(state: 'playing' | 'paused' | 'none'): void {
    try {
      const ms = (navigator as any).mediaSession;
      if (ms) ms.playbackState = state;
    } catch {
      /* ignore */
    }
  }

  // ---------- 调度与发声 ----------
  private schedule = () => {
    if (!this.ctx || !this.piece || this.state !== 'playing') return;
    const ahead = 0.35;
    while (this.nextBarTime < this.ctx.currentTime + ahead) {
      this.scheduleBar(this.nextBarTime, this.barIndex);
      const spb = 60 / this.piece.bpm;
      this.nextBarTime += spb * 4; // 4/4 一小节
      this.barIndex += 1;
    }
  };

  private scheduleBar(barStart: number, barIndex: number): void {
    if (!this.ctx || !this.piece) return;
    const ctx = this.ctx;
    const piece = this.piece;
    const cfg = STYLE_CONFIGS[piece.style];
    const rand = mulberry32(piece.seed + barIndex * 7919);
    const spb = 60 / piece.bpm;
    const eighth = spb / 2;

    const chordIdx = Math.floor(barIndex / cfg.barsPerChord) % piece.progression.length;
    const [chordOffset, isMinor] = piece.progression[chordIdx];
    const chordRoot = piece.rootMidi + chordOffset;
    const third = isMinor ? 3 : 4;
    const chordTones = [chordRoot, chordRoot + third, chordRoot + 7];

    // 和弦垫：整小节（每和弦第一小节触发，持续 barsPerChord 小节）
    if (barIndex % cfg.barsPerChord === 0) {
      const dur = spb * 4 * cfg.barsPerChord;
      for (const tone of chordTones) {
        this.playPadTone(tone - 12, barStart, dur, cfg);
      }
    }

    // 贝斯：根音（低八度）
    const bassRoot = chordRoot - 24;
    this.playBass(bassRoot, barStart, spb * 1.8, cfg);
    this.playBass(bassRoot, barStart + spb * 2, spb * 1.8, cfg);
    if (piece.style === 'energy') {
      this.playBass(bassRoot + 7, barStart + spb * 3, spb * 0.9, cfg);
    }

    // 轻节奏
    if (cfg.kick) {
      for (let b = 0; b < 4; b++) this.playKick(barStart + b * spb);
    }
    if (cfg.hat) {
      for (let e = 0; e < 8; e++) {
        if (e % 2 === 1) this.playHat(barStart + e * eighth, 0.05);
      }
    }

    // 旋律：五声音阶随机游走，八分网格
    let slot = 0;
    while (slot < 8) {
      if (rand() < cfg.density) {
        // 步进：偏向小步，偶尔大跳
        const r = rand();
        let step = 0;
        if (r < 0.3) step = -1;
        else if (r < 0.6) step = 1;
        else if (r < 0.72) step = -2;
        else if (r < 0.84) step = 2;
        else if (r < 0.9) step = rand() < 0.5 ? -3 : 3;
        // 向中段回归，避免跑出音域
        const mid = Math.floor(piece.ladder.length / 2);
        if (this.melodyPos > mid + 4 && step > 0) step = -step;
        if (this.melodyPos < mid - 4 && step < 0) step = -step;
        this.melodyPos = Math.max(0, Math.min(piece.ladder.length - 1, this.melodyPos + step));
        const midi = piece.ladder[this.melodyPos];
        const lenSlots = 1 + Math.floor(rand() * cfg.maxNoteLen);
        const vel = 0.65 + rand() * 0.35;
        this.playMelody(midi, barStart + slot * eighth, lenSlots * eighth * 0.92, vel, cfg);
        slot += lenSlots;
      } else {
        slot += 1;
      }
    }

    void ctx;
  }

  private playMelody(midi: number, time: number, dur: number, vel: number, cfg: StyleConfig): void {
    if (!this.ctx || !this.melodyBus) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = cfg.melodyWave;
    osc.frequency.value = midiToFreq(midi);
    const gain = ctx.createGain();
    const peak = cfg.melodyGain * vel;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), time + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + Math.max(dur, 0.08));
    osc.connect(gain);
    gain.connect(this.melodyBus);
    osc.start(time);
    osc.stop(time + dur + 0.05);
  }

  private playPadTone(midi: number, time: number, dur: number, cfg: StyleConfig): void {
    if (!this.ctx || !this.padBus) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = cfg.padWave;
    osc.frequency.value = midiToFreq(midi);
    osc.detune.value = (Math.random() * 8 - 4);
    const gain = ctx.createGain();
    const attack = Math.min(1.2, dur * 0.3);
    const release = Math.min(1.4, dur * 0.35);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(cfg.padGain / 3, time + attack);
    gain.gain.setValueAtTime(cfg.padGain / 3, time + Math.max(attack, dur - release));
    gain.gain.linearRampToValueAtTime(0.0001, time + dur);
    osc.connect(gain);
    gain.connect(this.padBus);
    osc.start(time);
    osc.stop(time + dur + 0.05);
  }

  private playBass(midi: number, time: number, dur: number, cfg: StyleConfig): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = midiToFreq(midi);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(cfg.bassGain, time + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + Math.max(dur, 0.1));
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(time);
    osc.stop(time + dur + 0.05);
  }

  private playKick(time: number): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.22, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.14);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(time);
    osc.stop(time + 0.16);
  }

  private playHat(time: number, vol: number): void {
    if (!this.ctx || !this.master || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 7500;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(time, Math.random() * 0.3);
    src.stop(time + 0.06);
  }
}
