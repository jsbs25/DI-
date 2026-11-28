/**
 * Zero-Latency Web Audio API Lip-Sync & Lightweight 3D Morph Target Viseme Mapper
 *
 * Samples live AI audio output streams directly via Web Audio `AnalyserNode`
 * using a low-latency 512-pt FFT (~10.6ms @ 48kHz / ~21ms @ 24kHz, 4x faster than 2048-pt)
 * with `smoothingTimeConstant = 0.08`, trailing 256-sample (~5-10ms) short-window RMS +
 * Zero-Crossing Rate + transient onset detector, Adaptive AGC, and zero heap allocations.
 *
 * Maps extracted acoustic formant features directly to continuous ARKit-style 3D Morph Target
 * coefficients (`jawOpen`, `mouthFunnel`, `mouthPucker`, `mouthStretch`, `mouthClose`,
 * `mouthUpperUp`, `tongueOut`, `cheekPuff`, `onset`) with zero debounce for imperceptible
 * lip-sync lock with live speech output.
 */

import type { Viseme } from './visemeMotion.ts';

export interface LipMorphTargets {
  /** Primary lower-jaw & chin drop 0..1 */
  jawOpen: number;
  /** Rounded open vowel funnel (O / AW) 0..1 */
  mouthFunnel: number;
  /** Tight lip protrusion / rounding (OO / U / W) 0..1 */
  mouthPucker: number;
  /** Horizontal mouth-corner stretch (EE / IH / EH / S) 0..1 */
  mouthStretch: number;
  /** Crisp bilabial lip-press (M / B / P stop closures) 0..1 */
  mouthClose: number;
  /** Upper-lip lift exposing upper teeth arch (A / E / I / F / S) 0..1 */
  mouthUpperUp: number;
  /** Sculpted tongue visibility inside open aperture 0..1 */
  tongueOut: number;
  /** Subtle vocal-breath cheek / muzzle fullness 0..1 */
  cheekPuff: number;
  /** Instantaneous syllable-attack pulse 0..1 for micro brow & head emphasis */
  onset: number;
}

export const CLOSED_MORPH_TARGETS: LipMorphTargets = {
  jawOpen: 0,
  mouthFunnel: 0,
  mouthPucker: 0,
  mouthStretch: 0,
  mouthClose: 0,
  mouthUpperUp: 0,
  tongueOut: 0,
  cheekPuff: 0,
  onset: 0,
};

export interface LiveLipSyncFrame {
  /** True whenever real Web Audio output currently contains active speech energy */
  active: boolean;
  /** AGC-normalized loudness 0..1 */
  level: number;
  /** Primary classified viseme shape */
  viseme: Viseme;
  /** Continuous jaw/mouth openness 0..1 */
  openness: number;
  /** Continuous horizontal lip width multiplier (0.52 round .. 1.38 wide/flat) */
  width: number;
  /** Continuous lip rounding / protrusion 0..1 (strong on o/u/w) */
  pucker: number;
  /** Upper teeth visibility weight 0..1 (strong on a/e/i/s/f, low on o/u) */
  teeth: number;
  /** Anatomical lower jaw drop factor 0..1 */
  jawDrop: number;
  /** Continuous 3D Morph Target coefficients mapped directly from live audio features */
  morph: LipMorphTargets;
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
  morph: { ...CLOSED_MORPH_TARGETS },
  ts: 0,
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function expLerp(cur: number, target: number, dtMs: number, tauMs: number): number {
  const k = 1 - Math.exp(-clamp(dtMs, 1, 80) / Math.max(3, tauMs));
  return cur + (target - cur) * k;
}

export class WebAudioLipSyncAnalyzer {
  public readonly analyser: AnalyserNode;
  private readonly ctx: AudioContext;
  private readonly timeBuf: Float32Array<ArrayBuffer>;
  private readonly freqDbBuf: Float32Array<ArrayBuffer>;
  private readonly binHz: number;

  // Precomputed FFT bin indices for zero-overhead per-frame formant extraction
  private readonly bVoiceLo: number;
  private readonly bVoiceHi: number;
  private readonly bF1LowLo: number;
  private readonly bF1LowHi: number;
  private readonly bF1HighLo: number;
  private readonly bF1HighHi: number;
  private readonly bF2BackLo: number;
  private readonly bF2BackHi: number;
  private readonly bF2FrontLo: number;
  private readonly bF2FrontHi: number;
  private readonly bFricLo: number;
  private readonly bFricHi: number;

  // Adaptive AGC & transient envelope state
  private agcPeak = 0.075;
  private noiseFloor = 0.0038;
  private envLevel = 0;
  private prevRms = 0;
  private lastActiveTs = 0;
  private lastSampleTs = 0;

  // Ultra-fast single-stage smoothed Morph Target coefficients (zero debounce!)
  private mJawOpen = 0;
  private mFunnel = 0;
  private mPucker = 0;
  private mStretch = 0;
  private mClose = 0;
  private mUpperUp = 0;
  private mTongue = 0;
  private mCheekPuff = 0;
  private mOnset = 0;
  private smoothWidth = 1;
  private curViseme: Viseme = 'closed';

  // Reusable output objects (zero GC pressure at 60-120fps)
  private readonly morphOut: LipMorphTargets = { ...CLOSED_MORPH_TARGETS };
  private readonly frame: LiveLipSyncFrame;

  constructor(ctx: AudioContext, fftSize = 512) {
    this.ctx = ctx;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = fftSize;
    this.analyser.smoothingTimeConstant = 0.08;
    this.analyser.minDecibels = -90;
    this.analyser.maxDecibels = -10;

    this.timeBuf = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));
    this.freqDbBuf = new Float32Array(new ArrayBuffer(this.analyser.frequencyBinCount * 4));
    this.binHz = ctx.sampleRate / this.analyser.fftSize;

    const maxBin = this.analyser.frequencyBinCount - 1;
    const binFor = (hz: number) => clamp(Math.round(hz / this.binHz), 1, maxBin);
    this.bVoiceLo = binFor(85);
    this.bVoiceHi = Math.max(this.bVoiceLo, binFor(310));
    this.bF1LowLo = binFor(310);
    this.bF1LowHi = Math.max(this.bF1LowLo, binFor(560));
    this.bF1HighLo = binFor(560);
    this.bF1HighHi = Math.max(this.bF1HighLo, binFor(1120));
    this.bF2BackLo = binFor(1120);
    this.bF2BackHi = Math.max(this.bF2BackLo, binFor(1800));
    this.bF2FrontLo = binFor(1800);
    this.bF2FrontHi = Math.max(this.bF2FrontLo, binFor(3350));
    this.bFricLo = binFor(3350);
    this.bFricHi = Math.max(this.bFricLo, binFor(7200));

    this.frame = {
      ...CLOSED_LIP_SYNC_FRAME,
      morph: this.morphOut,
    };
  }

  /** Resets envelope & morph targets immediately (e.g., on barge-in / stop playback) */
  public reset(): void {
    this.envLevel = 0;
    this.prevRms = 0;
    this.mJawOpen = 0;
    this.mFunnel = 0;
    this.mPucker = 0;
    this.mStretch = 0;
    this.mClose = 0;
    this.mUpperUp = 0;
    this.mTongue = 0;
    this.mCheekPuff = 0;
    this.mOnset = 0;
    this.smoothWidth = 1;
    this.curViseme = 'closed';
    this.lastActiveTs = 0;
  }

  private bandEnergy(lo: number, hi: number): number {
    let sum = 0;
    for (let i = lo; i <= hi; i++) {
      const db = this.freqDbBuf[i];
      if (db > -84) {
        sum += Math.pow(10, db * 0.05);
      }
    }
    return sum / (hi - lo + 1);
  }

  /**
   * Samples the live Web Audio output stream and maps acoustic features directly to
   * continuous 3D Morph Target coefficients with minimal latency (~10ms).
   */
  public sample(
    isPlaybackExpected = true,
    nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now(),
  ): LiveLipSyncFrame {
    const dt = this.lastSampleTs ? clamp(nowMs - this.lastSampleTs, 1, 80) : 16;
    this.lastSampleTs = nowMs;

    if (this.ctx.state !== 'running') {
      return this.decayToClosed(dt, nowMs);
    }

    // 1. Short-window (trailing 256 samples ≈ 5-10ms) RMS + Zero-Crossing Rate for zero-latency attack
    this.analyser.getFloatTimeDomainData(this.timeBuf);
    const n = this.timeBuf.length;
    const start = n > 256 ? n - 256 : 0;
    const count = n - start;
    let sumSq = 0;
    let zeroCrossings = 0;
    let prev = this.timeBuf[start];
    for (let i = start; i < n; i++) {
      const s = this.timeBuf[i];
      sumSq += s * s;
      if ((s >= 0 && prev < 0) || (s < 0 && prev >= 0)) {
        zeroCrossings++;
      }
      prev = s;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, count));
    const zcr = zeroCrossings / Math.max(1, count);

    // 2. Adaptive noise floor, AGC sliding peak & instantaneous syllable-onset transient
    if (rms < 0.0055 && !isPlaybackExpected) {
      this.noiseFloor = this.noiseFloor * 0.96 + rms * 0.04;
    }
    const speechGate = Math.max(0.0048, this.noiseFloor * 2.2);
    const hasAudio = rms > speechGate;
    const sinceActiveMs = nowMs - this.lastActiveTs;

    if (hasAudio) {
      this.lastActiveTs = nowMs;
      this.agcPeak = Math.max(this.agcPeak * Math.exp(-dt / 2200), rms, 0.044);
    } else {
      this.agcPeak = Math.max(this.agcPeak * Math.exp(-dt / 3000), 0.052);
    }

    const active = hasAudio || (isPlaybackExpected && sinceActiveMs < 75 && this.envLevel > 0.03);

    const normRaw = hasAudio
      ? clamp((rms - speechGate * 0.6) / Math.max(0.032, this.agcPeak * 0.78), 0, 1.2)
      : 0;
    const deltaRms = rms - this.prevRms;
    const rawOnset = hasAudio && deltaRms > 0
      ? clamp((deltaRms / Math.max(0.032, this.agcPeak)) * 2.4, 0, 1)
      : 0;
    this.prevRms = rms;

    // Ultra-crisp attack (7ms) so syllable peaks lock immediately; natural release (28ms)
    const targetEnv = clamp(Math.pow(clamp(normRaw, 0, 1), 0.66) + rawOnset * 0.24, 0, 1);
    this.envLevel = expLerp(this.envLevel, targetEnv, dt, targetEnv > this.envLevel ? 7 : 28);
    if (!hasAudio && this.envLevel < 0.012) this.envLevel = 0;

    if (!active && this.envLevel <= 0.012) {
      return this.decayToClosed(dt, nowMs);
    }

    // 3. Fast 6-Band Formant Energy Extraction (precomputed bin indices, O(1))
    this.analyser.getFloatFrequencyData(this.freqDbBuf);
    const eVoice = this.bandEnergy(this.bVoiceLo, this.bVoiceHi);
    const eF1Low = this.bandEnergy(this.bF1LowLo, this.bF1LowHi);
    const eF1High = this.bandEnergy(this.bF1HighLo, this.bF1HighHi);
    const eF2Back = this.bandEnergy(this.bF2BackLo, this.bF2BackHi);
    const eF2Front = this.bandEnergy(this.bF2FrontLo, this.bF2FrontHi);
    const eFric = this.bandEnergy(this.bFricLo, this.bFricHi);

    const totalSpeech = Math.max(1e-7, eVoice + eF1Low + eF1High + eF2Back + eF2Front + eFric);
    const rVoice = eVoice / totalSpeech;
    const rF1Low = eF1Low / totalSpeech;
    const rF1High = eF1High / totalSpeech;
    const rF2Back = eF2Back / totalSpeech;
    const rF2Front = eF2Front / totalSpeech;
    const rFric = eFric / totalSpeech;

    // 4. Lightweight Direct Audio-Feature -> 3D Morph Target Coefficient Mapping
    const env = this.envLevel;

    // Detect crisp bilabial stop/nasal closure (M / B / P): brief energy dip during active phrase
    // with voiced hum or low high-frequency energy
    const isBilabialDip =
      (!hasAudio && sinceActiveMs < 110 && isPlaybackExpected) ||
      (env > 0.02 && env < 0.14 && rVoice > 0.42 && rF1High < 0.15 && zcr < 0.09);

    const isSibilant = zcr > 0.18 || (rFric > 0.22 && rF1High < 0.18);
    const openVowelScore = clamp((rF1High - 0.12) * 3.1, 0, 1);
    const roundVowelScore = clamp(((rF1Low + rF2Back) - (rF2Front + rFric) * 1.15) * 2.1, 0, 1);
    const spreadVowelScore = clamp(((rF2Front + rFric * 0.55) - rF2Back * 0.72 - 0.05) * 2.6, 0, 1);

    let tJawOpen = 0;
    let tFunnel = 0;
    let tPucker = 0;
    let tStretch = 0;
    let tClose = 0;
    let tUpperUp = 0;
    let tTongue = 0;
    let tCheekPuff = 0;
    let tWidth = 1.0;

    if (isBilabialDip) {
      this.curViseme = 'closed';
      tJawOpen = 0;
      tClose = clamp(0.68 + (0.14 - env) * 2.2, 0.55, 0.96);
      tPucker = 0.08;
      tCheekPuff = 0.16;
      tWidth = 0.94;
    } else if (isSibilant) {
      this.curViseme = 'small';
      tJawOpen = clamp(0.16 + env * 0.34, 0.14, 0.46);
      tStretch = clamp(0.45 + rFric * 1.2 + spreadVowelScore * 0.3, 0.38, 0.92);
      tUpperUp = clamp(0.65 + env * 0.3, 0.55, 0.95);
      tTongue = 0.15;
      tWidth = 1.16;
    } else {
      // Continuous soft-blended vowel articulation (zero hard jumps between mouth shapes!)
      const vowelJawBoost = 0.62 + openVowelScore * 0.48 - roundVowelScore * 0.10;
      tJawOpen = clamp(Math.pow(env, 0.74) * vowelJawBoost + rawOnset * 0.16, 0.08, 1.0);
      tFunnel = clamp(roundVowelScore * (0.45 + env * 0.55), 0, 1);
      tPucker = clamp(roundVowelScore * (rF1Low > rF1High ? 0.92 : 0.62) * (0.4 + env * 0.6), 0, 0.96);
      tStretch = clamp(spreadVowelScore * (0.48 + env * 0.52) * (1 - tPucker * 0.75), 0, 1);
      tUpperUp = clamp(
        (0.28 + openVowelScore * 0.42 + spreadVowelScore * 0.56) * (1 - tPucker * 0.85) * clamp(env * 1.35, 0.25, 1),
        0,
        1,
      );
      tTongue = clamp((tJawOpen - 0.16) * 1.15 * (0.75 + openVowelScore * 0.35) * (1 - tPucker * 0.35), 0, 1);
      tCheekPuff = clamp(env * (0.28 + roundVowelScore * 0.35 + rawOnset * 0.25), 0, 0.85);
      tWidth = clamp(1.0 + tStretch * 0.34 + openVowelScore * 0.10 - tFunnel * 0.28 - tPucker * 0.26, 0.54, 1.36);

      if (openVowelScore >= 0.46 && openVowelScore >= roundVowelScore) {
        this.curViseme = 'wide';
      } else if (roundVowelScore >= 0.38) {
        this.curViseme = 'round';
      } else if (spreadVowelScore >= 0.36) {
        this.curViseme = 'flat';
      } else if (tJawOpen > 0.28) {
        this.curViseme = 'open';
      } else {
        this.curViseme = 'small';
      }
    }

    // Ultra-fast asymmetric morph tracking (7ms attack / 24ms release = zero perceptible lag)
    this.mJawOpen = expLerp(this.mJawOpen, tJawOpen, dt, tJawOpen > this.mJawOpen ? 7 : 24);
    this.mFunnel = expLerp(this.mFunnel, tFunnel, dt, 14);
    this.mPucker = expLerp(this.mPucker, tPucker, dt, 14);
    this.mStretch = expLerp(this.mStretch, tStretch, dt, 14);
    this.mClose = expLerp(this.mClose, tClose, dt, tClose > this.mClose ? 8 : 16);
    this.mUpperUp = expLerp(this.mUpperUp, tUpperUp, dt, 14);
    this.mTongue = expLerp(this.mTongue, tTongue, dt, 16);
    this.mCheekPuff = expLerp(this.mCheekPuff, tCheekPuff, dt, 22);
    this.mOnset = expLerp(this.mOnset, rawOnset, dt, rawOnset > this.mOnset ? 5 : 42);
    this.smoothWidth = expLerp(this.smoothWidth, tWidth, dt, 14);

    this.morphOut.jawOpen = this.mJawOpen;
    this.morphOut.mouthFunnel = this.mFunnel;
    this.morphOut.mouthPucker = this.mPucker;
    this.morphOut.mouthStretch = this.mStretch;
    this.morphOut.mouthClose = this.mClose;
    this.morphOut.mouthUpperUp = this.mUpperUp;
    this.morphOut.tongueOut = this.mTongue;
    this.morphOut.cheekPuff = this.mCheekPuff;
    this.morphOut.onset = this.mOnset;

    this.frame.active = active || this.mJawOpen > 0.025 || this.mClose > 0.15;
    this.frame.level = this.envLevel;
    this.frame.viseme = this.curViseme;
    this.frame.openness = this.mJawOpen;
    this.frame.width = this.smoothWidth;
    this.frame.pucker = Math.max(this.mPucker, this.mFunnel * 0.72);
    this.frame.teeth = this.mUpperUp;
    this.frame.jawDrop = clamp(this.mJawOpen * (1 - this.mPucker * 0.16), 0, 1);
    this.frame.morph = this.morphOut;
    this.frame.ts = nowMs;
    return this.frame;
  }

  private decayToClosed(dt: number, nowMs: number): LiveLipSyncFrame {
    this.envLevel = expLerp(this.envLevel, 0, dt, 26);
    this.mJawOpen = expLerp(this.mJawOpen, 0, dt, 24);
    this.mFunnel = expLerp(this.mFunnel, 0, dt, 28);
    this.mPucker = expLerp(this.mPucker, 0, dt, 28);
    this.mStretch = expLerp(this.mStretch, 0, dt, 28);
    this.mClose = expLerp(this.mClose, 0, dt, 24);
    this.mUpperUp = expLerp(this.mUpperUp, 0, dt, 24);
    this.mTongue = expLerp(this.mTongue, 0, dt, 24);
    this.mCheekPuff = expLerp(this.mCheekPuff, 0, dt, 32);
    this.mOnset = expLerp(this.mOnset, 0, dt, 30);
    this.smoothWidth = expLerp(this.smoothWidth, 1, dt, 30);

    if (this.mJawOpen < 0.01 && this.mClose < 0.02) {
      this.mJawOpen = 0;
      this.mClose = 0;
      this.envLevel = 0;
      this.curViseme = 'closed';
    }

    this.morphOut.jawOpen = this.mJawOpen;
    this.morphOut.mouthFunnel = this.mFunnel;
    this.morphOut.mouthPucker = this.mPucker;
    this.morphOut.mouthStretch = this.mStretch;
    this.morphOut.mouthClose = this.mClose;
    this.morphOut.mouthUpperUp = this.mUpperUp;
    this.morphOut.tongueOut = this.mTongue;
    this.morphOut.cheekPuff = this.mCheekPuff;
    this.morphOut.onset = this.mOnset;

    this.frame.active = this.mJawOpen > 0.02 || this.mClose > 0.08;
    this.frame.level = this.envLevel;
    this.frame.viseme = this.mJawOpen > 0.02 ? this.curViseme : 'closed';
    this.frame.openness = this.mJawOpen;
    this.frame.width = this.smoothWidth;
    this.frame.pucker = Math.max(this.mPucker, this.mFunnel * 0.72);
    this.frame.teeth = this.mUpperUp;
    this.frame.jawDrop = this.mJawOpen;
    this.frame.morph = this.morphOut;
    this.frame.ts = nowMs;
    return this.frame;
  }
}

// WeakMap cache so an HTMLAudioElement is only attached to createMediaElementSource ONCE per element
const mediaElementAnalyzers = new WeakMap<HTMLAudioElement, WebAudioLipSyncAnalyzer>();
let sharedMediaCtx: AudioContext | null = null;

/**
 * Attaches a low-latency 512-pt Web Audio Lip-Sync Analyzer to an HTMLAudioElement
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
    const analyzer = new WebAudioLipSyncAnalyzer(sharedMediaCtx, 512);
    source.connect(analyzer.analyser);
    analyzer.analyser.connect(sharedMediaCtx.destination);
    mediaElementAnalyzers.set(audioEl, analyzer);
    return analyzer;
  } catch {
    return null;
  }
}
