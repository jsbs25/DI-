/**
 * Real-Time Web Audio API Lip-Sync & Formant Viseme Analyzer
 *
 * Samples live AI audio output streams directly via Web Audio `AnalyserNode`
 * (2048-pt FFT + time-domain RMS + Zero-Crossing Rate + 6-band speech formant ratios)
 * with Adaptive Automatic Gain Control (AGC) and zero per-frame heap allocations.
 *
 * Drives continuous facial mouth shapes (visemes: closed / small / open / wide / round / flat),
 * jaw drop, lip width, lip rounding/pucker, and upper-teeth exposure at 60fps.
 */

import type { Viseme } from './visemeMotion.ts';

export interface LiveLipSyncFrame {
  /** True whenever real Web Audio output currently contains active speech energy */
  active: boolean;
  /** AGC-normalized loudness 0..1 */
  level: number;
  /** Primary classified viseme shape */
  viseme: Viseme;
  /** Continuous jaw/mouth openness 0..1 */
  openness: number;
  /** Continuous horizontal lip width multiplier (0.56 round .. 1.34 wide/flat) */
  width: number;
  /** Continuous lip rounding / protrusion 0..1 (strong on o/u/w) */
  pucker: number;
  /** Upper teeth visibility weight 0..1 (strong on a/e/i/s/f, low on o/u) */
  teeth: number;
  /** Anatomical lower jaw drop factor 0..1 */
  jawDrop: number;
  /** Timestamp (ms) of sample */
  ts: number;
}

export const CLOSED_LIP_SYNC_FRAME: LiveLipSyncFrame = {
  active: false,
  level: 0,
  viseme: 'closed',
  openness: 0,
  width: 1,
  pucker: 0,
  teeth: 0,
  jawDrop: 0,
  ts: 0,
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function expLerp(cur: number, target: number, dtMs: number, tauMs: number): number {
  const k = 1 - Math.exp(-clamp(dtMs, 1, 80) / Math.max(6, tauMs));
  return cur + (target - cur) * k;
}

export class WebAudioLipSyncAnalyzer {
  public readonly analyser: AnalyserNode;
  private readonly ctx: AudioContext;
  private readonly timeBuf: Float32Array<ArrayBuffer>;
  private readonly freqDbBuf: Float32Array<ArrayBuffer>;
  private readonly binHz: number;

  // Adaptive AGC & envelope state
  private agcPeak = 0.08;
  private noiseFloor = 0.004;
  private envLevel = 0;
  private prevRms = 0;
  private lastActiveTs = 0;
  private lastSampleTs = 0;

  // Smoothed acoustic ratios for stable coarticulated visemes
  private smoothOpen = 0;
  private smoothWidth = 1;
  private smoothPucker = 0;
  private smoothTeeth = 0;
  private smoothJaw = 0;
  private curViseme: Viseme = 'closed';
  private pendingViseme: Viseme = 'closed';
  private pendingFrames = 0;

  // Reusable output object (zero GC pressure at 60fps)
  private readonly frame: LiveLipSyncFrame = { ...CLOSED_LIP_SYNC_FRAME };

  constructor(ctx: AudioContext, fftSize = 2048) {
    this.ctx = ctx;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = fftSize;
    this.analyser.smoothingTimeConstant = 0.32;
    this.analyser.minDecibels = -92;
    this.analyser.maxDecibels = -12;

    this.timeBuf = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));
    this.freqDbBuf = new Float32Array(new ArrayBuffer(this.analyser.frequencyBinCount * 4));
    this.binHz = ctx.sampleRate / this.analyser.fftSize;
  }

  /** Resets envelope immediately (e.g., on barge-in / stop playback) */
  public reset(): void {
    this.envLevel = 0;
    this.prevRms = 0;
    this.smoothOpen = 0;
    this.smoothWidth = 1;
    this.smoothPucker = 0;
    this.smoothTeeth = 0;
    this.smoothJaw = 0;
    this.curViseme = 'closed';
    this.pendingViseme = 'closed';
    this.pendingFrames = 0;
    this.lastActiveTs = 0;
  }

  /**
   * Samples the live Web Audio output stream and computes real-time viseme & articulation parameters.
   * Call once per animation frame (60fps).
   */
  public sample(isPlaybackExpected = true, nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()): LiveLipSyncFrame {
    const dt = this.lastSampleTs ? clamp(nowMs - this.lastSampleTs, 1, 80) : 16;
    this.lastSampleTs = nowMs;

    if (this.ctx.state !== 'running') {
      return this.decayToClosed(dt, nowMs);
    }

    // 1. Time-domain RMS + Zero-Crossing Rate (ZCR)
    this.analyser.getFloatTimeDomainData(this.timeBuf);
    const n = this.timeBuf.length;
    let sumSq = 0;
    let zeroCrossings = 0;
    let prev = this.timeBuf[0];
    for (let i = 0; i < n; i++) {
      const s = this.timeBuf[i];
      sumSq += s * s;
      if ((s >= 0 && prev < 0) || (s < 0 && prev >= 0)) {
        zeroCrossings++;
      }
      prev = s;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, n));
    const zcr = zeroCrossings / Math.max(1, n);

    // 2. Adaptive noise floor & AGC sliding peak
    if (rms < 0.006 && !isPlaybackExpected) {
      this.noiseFloor = this.noiseFloor * 0.96 + rms * 0.04;
    }
    const speechGate = Math.max(0.0055, this.noiseFloor * 2.4);
    const hasAudio = rms > speechGate;

    if (hasAudio) {
      this.lastActiveTs = nowMs;
      // Fast upward peak capture, slow 2.4s release so speech dynamics stay vibrant
      this.agcPeak = Math.max(this.agcPeak * Math.exp(-dt / 2400), rms, 0.048);
    } else {
      this.agcPeak = Math.max(this.agcPeak * Math.exp(-dt / 3200), 0.055);
    }

    // Hold active briefly (65ms) across stop-consonant closures so transitions stay fluid
    const active = hasAudio || (isPlaybackExpected && nowMs - this.lastActiveTs < 65 && this.envLevel > 0.04);

    // Instantaneous AGC-normalized speech loudness with onset transient punch
    const normRaw = hasAudio ? clamp((rms - speechGate * 0.65) / Math.max(0.035, this.agcPeak * 0.82), 0, 1.15) : 0;
    const onsetBoost = hasAudio && rms > this.prevRms ? clamp((rms - this.prevRms) / Math.max(0.04, this.agcPeak) * 0.45, 0, 0.25) : 0;
    this.prevRms = rms;

    const targetEnv = clamp(Math.pow(clamp(normRaw, 0, 1), 0.72) + onsetBoost, 0, 1);
    this.envLevel = expLerp(this.envLevel, targetEnv, dt, targetEnv > this.envLevel ? 14 : 46);
    if (!hasAudio && this.envLevel < 0.015) this.envLevel = 0;

    if (!active && this.envLevel <= 0.015) {
      return this.decayToClosed(dt, nowMs);
    }

    // 3. 6-Band Speech Formant FFT Energy Extraction
    this.analyser.getFloatFrequencyData(this.freqDbBuf);
    const bins = this.freqDbBuf.length;
    const binFor = (hz: number) => clamp(Math.round(hz / this.binHz), 1, bins - 1);

    const bandEnergy = (loHz: number, hiHz: number): number => {
      const a = binFor(loHz);
      const b = Math.max(a, binFor(hiHz));
      let sum = 0;
      for (let i = a; i <= b; i++) {
        const db = this.freqDbBuf[i];
        if (db > -86) {
          sum += Math.pow(10, db / 20);
        }
      }
      return sum / Math.max(1, b - a + 1);
    };

    const eVoice = bandEnergy(85, 310);      // Fundamental pitch / voicing
    const eF1Low = bandEnergy(310, 540);     // Close vowels (i/u) & nasals
    const eF1High = bandEnergy(540, 1080);   // Open vowels (a/æ) -> strong jaw drop
    const eF2Back = bandEnergy(1080, 1750);  // Back / rounded vowels (o/u)
    const eF2Front = bandEnergy(1750, 3250); // Front / spread vowels (e/i)
    const eFric = bandEnergy(3250, 7200);    // Sibilants & fricatives (s/sh/f)

    const totalSpeech = Math.max(1e-7, eVoice + eF1Low + eF1High + eF2Back + eF2Front + eFric);
    const rF1Low = eF1Low / totalSpeech;
    const rF1High = eF1High / totalSpeech;
    const rF2Back = eF2Back / totalSpeech;
    const rF2Front = eF2Front / totalSpeech;
    const rFric = eFric / totalSpeech;

    // 4. Formant-Driven Viseme Classification + Continuous Articulation Targets
    let rawViseme: Viseme = 'open';
    let targetOpen = this.envLevel;
    let targetWidth = 1.0;
    let targetPucker = 0;
    let targetTeeth = 0.45;

    if (this.envLevel < 0.045) {
      rawViseme = 'closed';
      targetOpen = 0;
      targetWidth = 1.0;
      targetPucker = 0;
      targetTeeth = 0;
    } else if (zcr > 0.19 || (rFric > 0.24 && rF1High < 0.16)) {
      // Sibilants / fricatives (s, sh, z, f, v, th): narrow aperture, visible teeth
      rawViseme = 'small';
      targetOpen = clamp(this.envLevel * 0.42, 0.14, 0.42);
      targetWidth = 1.12;
      targetPucker = 0.05;
      targetTeeth = 0.82;
    } else if (rF1High > 0.24 && rF1High >= rF1Low * 0.92) {
      // Open vowels (a, aa, ah, æ): widest jaw drop!
      rawViseme = 'wide';
      targetOpen = clamp(0.42 + this.envLevel * 0.62, 0.42, 1.0);
      targetWidth = 1.12;
      targetPucker = 0.04;
      targetTeeth = 0.68;
    } else if ((rF1Low + rF2Back) > (rF2Front + rFric) * 1.45 && rF2Front < 0.17) {
      // Rounded vowels (o, oh, oo, u): rounded narrow lips, strong pucker, hidden teeth
      rawViseme = 'round';
      targetOpen = clamp(0.32 + this.envLevel * 0.56, 0.30, 0.88);
      targetWidth = 0.62;
      targetPucker = clamp(0.55 + this.envLevel * 0.42, 0.45, 0.96);
      targetTeeth = 0.12;
    } else if (rF2Front > 0.22 && rF2Front > rF2Back * 1.1) {
      // Front spread vowels (ee, ih, eh): stretched wide smile-like aperture, bright upper teeth
      rawViseme = 'flat';
      targetOpen = clamp(0.24 + this.envLevel * 0.46, 0.24, 0.68);
      targetWidth = 1.28;
      targetPucker = 0;
      targetTeeth = 0.88;
    } else if (this.envLevel > 0.22) {
      // Mid central vowels (e, er, schwa)
      rawViseme = 'open';
      targetOpen = clamp(0.28 + this.envLevel * 0.62, 0.28, 0.90);
      targetWidth = 1.04;
      targetPucker = 0.12;
      targetTeeth = 0.52;
    } else {
      rawViseme = 'small';
      targetOpen = clamp(this.envLevel * 0.72, 0.12, 0.44);
      targetWidth = 0.98;
      targetPucker = 0.08;
      targetTeeth = 0.35;
    }

    // 2-frame debounce between non-closed visemes for silky coarticulation; instant open/close
    if (rawViseme === this.curViseme) {
      this.pendingFrames = 0;
    } else if (rawViseme === 'closed' || this.curViseme === 'closed') {
      this.curViseme = rawViseme;
      this.pendingFrames = 0;
    } else if (rawViseme === this.pendingViseme) {
      this.pendingFrames += 1;
      if (this.pendingFrames >= 2) {
        this.curViseme = rawViseme;
        this.pendingFrames = 0;
      }
    } else {
      this.pendingViseme = rawViseme;
      this.pendingFrames = 1;
    }

    // Smooth continuous articulation curves (fast opening 20ms, natural closing 48ms)
    this.smoothOpen = expLerp(this.smoothOpen, targetOpen, dt, targetOpen > this.smoothOpen ? 18 : 44);
    this.smoothWidth = expLerp(this.smoothWidth, targetWidth, dt, 38);
    this.smoothPucker = expLerp(this.smoothPucker, targetPucker, dt, 40);
    this.smoothTeeth = expLerp(this.smoothTeeth, targetTeeth, dt, 42);
    const targetJaw = clamp(this.smoothOpen * (1 - this.smoothPucker * 0.18), 0, 1);
    this.smoothJaw = expLerp(this.smoothJaw, targetJaw, dt, 26);

    this.frame.active = active || this.smoothOpen > 0.03;
    this.frame.level = this.envLevel;
    this.frame.viseme = this.curViseme;
    this.frame.openness = this.smoothOpen;
    this.frame.width = this.smoothWidth;
    this.frame.pucker = this.smoothPucker;
    this.frame.teeth = this.smoothTeeth;
    this.frame.jawDrop = this.smoothJaw;
    this.frame.ts = nowMs;
    return this.frame;
  }

  private decayToClosed(dt: number, nowMs: number): LiveLipSyncFrame {
    this.envLevel = expLerp(this.envLevel, 0, dt, 42);
    this.smoothOpen = expLerp(this.smoothOpen, 0, dt, 42);
    this.smoothWidth = expLerp(this.smoothWidth, 1, dt, 55);
    this.smoothPucker = expLerp(this.smoothPucker, 0, dt, 50);
    this.smoothTeeth = expLerp(this.smoothTeeth, 0, dt, 42);
    this.smoothJaw = expLerp(this.smoothJaw, 0, dt, 45);
    if (this.smoothOpen < 0.012) {
      this.smoothOpen = 0;
      this.smoothJaw = 0;
      this.envLevel = 0;
      this.curViseme = 'closed';
    }
    this.frame.active = this.smoothOpen > 0.025;
    this.frame.level = this.envLevel;
    this.frame.viseme = this.smoothOpen > 0.025 ? this.curViseme : 'closed';
    this.frame.openness = this.smoothOpen;
    this.frame.width = this.smoothWidth;
    this.frame.pucker = this.smoothPucker;
    this.frame.teeth = this.smoothTeeth;
    this.frame.jawDrop = this.smoothJaw;
    this.frame.ts = nowMs;
    return this.frame;
  }
}

// WeakMap cache so an HTMLAudioElement is only attached to createMediaElementSource ONCE per element
const mediaElementAnalyzers = new WeakMap<HTMLAudioElement, WebAudioLipSyncAnalyzer>();
let sharedMediaCtx: AudioContext | null = null;

/**
 * Attaches a real-time Web Audio Lip-Sync Analyzer to an HTMLAudioElement (e.g. blob WAV/MP3 TTS)
 * while routing audio cleanly to `ctx.destination` so playback is uninterrupted.
 */
export function attachLipSyncToMediaElement(audioEl: HTMLAudioElement): WebAudioLipSyncAnalyzer | null {
  if (typeof window === 'undefined') return null;
  const existing = mediaElementAnalyzers.get(audioEl);
  if (existing) return existing;

  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!sharedMediaCtx || sharedMediaCtx.state === 'closed') {
      sharedMediaCtx = new Ctx();
    }
    if (sharedMediaCtx.state === 'suspended') {
      void sharedMediaCtx.resume().catch(() => {});
    }
    const source = sharedMediaCtx.createMediaElementSource(audioEl);
    const analyzer = new WebAudioLipSyncAnalyzer(sharedMediaCtx, 2048);
    source.connect(analyzer.analyser);
    analyzer.analyser.connect(sharedMediaCtx.destination);
    mediaElementAnalyzers.set(audioEl, analyzer);
    return analyzer;
  } catch {
    return null;
  }
}
