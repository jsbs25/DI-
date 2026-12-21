/**
 * ONE-ULI Layer 1: Audio Perception Layer
 *
 * Implements real PCM16 DSP front-end primitives:
 * - Format unification (mono Int16 LE, linear resampling to 16kHz when needed)
 * - DC offset removal
 * - Adaptive noise floor tracking & soft spectral/time-domain noise gate
 * - Energy + Zero-Crossing Rate (ZCR) Voice Activity Detection (VAD) with hangover
 * - Acoustic quality assessment (RMS, peak, SNR dB, clipping ratio)
 * - Lightweight acoustic speaker-turn shift detector (centroid + pitch-proxy ZCR delta)
 */
import type { AudioQualityReport } from '../types.ts';

export interface AudioPerceptionConfig {
  targetSampleRate: number;
  vadSpeechRmsThreshold: number;
  vadSnrMarginDb: number;
  vadHangoverMs: number;
  noiseFloorAlpha: number;
  noiseGateAttenuation: number;
}

const DEFAULT_CONFIG: AudioPerceptionConfig = {
  targetSampleRate: 16000,
  vadSpeechRmsThreshold: 0.0085,
  vadSnrMarginDb: 6.0,
  vadHangoverMs: 350,
  noiseFloorAlpha: 0.06,
  noiseGateAttenuation: 0.18,
};

/**
 * Downmixes/resamples Int16 PCM to canonical 16kHz mono Int16 LE.
 */
export function normalizePcm16Mono(
  pcm16: Buffer,
  inputSampleRate: number,
  inputChannels = 1,
  targetSampleRate = 16000,
): Buffer {
  const chCount = Math.max(1, Math.min(8, Math.floor(inputChannels)));
  const frameStride = chCount * 2;
  const totalFrames = Math.floor(pcm16.length / frameStride);
  if (totalFrames <= 0) return Buffer.alloc(0);

  // Step 1: mix to mono Float32 [-1, 1]
  const mono = new Float32Array(totalFrames);
  let mean = 0;
  for (let i = 0; i < totalFrames; i++) {
    let sum = 0;
    for (let c = 0; c < chCount; c++) {
      sum += pcm16.readInt16LE(i * frameStride + c * 2) / 32768;
    }
    const sample = sum / chCount;
    mono[i] = sample;
    mean += sample;
  }
  mean /= totalFrames;

  // Step 2: remove DC offset
  for (let i = 0; i < totalFrames; i++) {
    mono[i] -= mean;
  }

  // Step 3: resample if needed (linear interpolation)
  const srcRate = Math.max(8000, inputSampleRate || targetSampleRate);
  let resampled: Float32Array;
  if (srcRate === targetSampleRate) {
    resampled = mono;
  } else {
    const ratio = srcRate / targetSampleRate;
    const outLen = Math.max(1, Math.floor(totalFrames / ratio));
    resampled = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = mono[Math.min(idx, totalFrames - 1)];
      const s1 = mono[Math.min(idx + 1, totalFrames - 1)];
      resampled[i] = s0 + (s1 - s0) * frac;
    }
  }

  const out = Buffer.allocUnsafe(resampled.length * 2);
  for (let i = 0; i < resampled.length; i++) {
    const clamped = Math.max(-1, Math.min(0.999969, resampled[i]));
    out.writeInt16LE(Math.round(clamped * 32767), i * 2);
  }
  return out;
}

export interface PerceptionFrameResult {
  normalizedPcm16: Buffer;
  denoisedPcm16: Buffer;
  quality: AudioQualityReport;
  vadActive: boolean;
  inHangover: boolean;
  speakerTurnChanged: boolean;
  speakerClusterId: string;
}

export class AudioPerceptionPipeline {
  private readonly cfg: AudioPerceptionConfig;
  private noiseFloorRms = 0.0025;
  private lastSpeechAtMs = 0;
  private prevSpeakerFeature: { rms: number; zcr: number } | null = null;
  private speakerChangeConsecutive = 0;
  private currentSpeakerIndex = 1;

  constructor(config?: Partial<AudioPerceptionConfig>) {
    this.cfg = { ...DEFAULT_CONFIG, ...config };
  }

  processFrame(
    pcm16: Buffer,
    sampleRate = 16000,
    channels = 1,
    timestampMs = Date.now(),
  ): PerceptionFrameResult {
    const normalized = normalizePcm16Mono(pcm16, sampleRate, channels, this.cfg.targetSampleRate);
    const sampleCount = Math.floor(normalized.length / 2);
    if (sampleCount === 0) {
      return {
        normalizedPcm16: normalized,
        denoisedPcm16: normalized,
        quality: {
          rms: 0,
          peak: 0,
          dcOffset: 0,
          zeroCrossingRate: 0,
          estimatedNoiseFloorRms: this.noiseFloorRms,
          estimatedSnrDb: 0,
          clippingRatio: 0,
          speechDetected: false,
          qualityGrade: 'silence',
        },
        vadActive: false,
        inHangover: false,
        speakerTurnChanged: false,
        speakerClusterId: `spk_${this.currentSpeakerIndex}`,
      };
    }

    let sum = 0;
    let sumSq = 0;
    let peak = 0;
    let zeroCrossings = 0;
    let clipped = 0;
    let prevSign = 0;

    for (let i = 0; i < sampleCount; i++) {
      const raw = normalized.readInt16LE(i * 2);
      const v = raw / 32768;
      sum += v;
      sumSq += v * v;
      const abs = Math.abs(v);
      if (abs > peak) peak = abs;
      if (abs >= 0.985) clipped += 1;
      const sign = v >= 0 ? 1 : -1;
      if (i > 0 && sign !== prevSign) zeroCrossings += 1;
      prevSign = sign;
    }

    const dcOffset = sum / sampleCount;
    const rms = Math.sqrt(sumSq / sampleCount);
    const zcr = zeroCrossings / sampleCount;
    const clippingRatio = clipped / sampleCount;

    // SNR estimate against adaptive noise floor
    const snrLinear = rms / Math.max(this.noiseFloorRms, 0.0005);
    const estimatedSnrDb = Number((20 * Math.log10(Math.max(snrLinear, 1e-4))).toFixed(2));

    // Voice tends to have ZCR in [0.015, 0.35] and SNR above threshold (or strong absolute energy)
    const energyTrigger =
      rms >= this.cfg.vadSpeechRmsThreshold &&
      (estimatedSnrDb >= this.cfg.vadSnrMarginDb || rms >= 0.025);
    const speechBandZcr = zcr >= 0.005 && zcr <= 0.42;
    const speechDetected = energyTrigger && speechBandZcr;

    if (speechDetected) {
      this.lastSpeechAtMs = timestampMs;
    } else if (rms > 0.0001) {
      // Adapt noise floor smoothly during non-speech frames
      this.noiseFloorRms =
        this.noiseFloorRms * (1 - this.cfg.noiseFloorAlpha) + rms * this.cfg.noiseFloorAlpha;
      this.noiseFloorRms = Math.max(0.0005, Math.min(0.06, this.noiseFloorRms));
    }

    const inHangover =
      !speechDetected &&
      this.lastSpeechAtMs > 0 &&
      timestampMs - this.lastSpeechAtMs <= this.cfg.vadHangoverMs;
    const vadActive = speechDetected || inHangover;

    // Soft noise gate attenuation when non-speech
    const denoised = Buffer.allocUnsafe(normalized.length);
    const gain = vadActive ? 1.0 : this.cfg.noiseGateAttenuation;
    for (let i = 0; i < sampleCount; i++) {
      const s = normalized.readInt16LE(i * 2);
      denoised.writeInt16LE(Math.round(s * gain), i * 2);
    }

    // Lightweight acoustic speaker shift heuristic (requires 3 consecutive shifted speech frames)
    let speakerTurnChanged = false;
    if (speechDetected) {
      if (this.prevSpeakerFeature) {
        const zcrDelta = Math.abs(zcr - this.prevSpeakerFeature.zcr);
        const rmsRatio = Math.max(rms, 0.001) / Math.max(this.prevSpeakerFeature.rms, 0.001);
        if (zcrDelta >= 0.095 || rmsRatio >= 2.8 || rmsRatio <= 0.36) {
          this.speakerChangeConsecutive += 1;
          if (this.speakerChangeConsecutive >= 3) {
            this.currentSpeakerIndex = this.currentSpeakerIndex === 1 ? 2 : 1;
            this.speakerChangeConsecutive = 0;
            speakerTurnChanged = true;
            this.prevSpeakerFeature = { rms, zcr };
          }
        } else {
          this.speakerChangeConsecutive = 0;
          this.prevSpeakerFeature = {
            rms: this.prevSpeakerFeature.rms * 0.8 + rms * 0.2,
            zcr: this.prevSpeakerFeature.zcr * 0.8 + zcr * 0.2,
          };
        }
      } else {
        this.prevSpeakerFeature = { rms, zcr };
      }
    }

    let qualityGrade: AudioQualityReport['qualityGrade'];
    if (clippingRatio >= 0.02) {
      qualityGrade = 'clipped';
    } else if (!vadActive && rms < 0.004) {
      qualityGrade = 'silence';
    } else if (rms < 0.012 && vadActive) {
      qualityGrade = 'very_quiet';
    } else if (estimatedSnrDb < 8) {
      qualityGrade = 'noisy';
    } else if (estimatedSnrDb >= 18) {
      qualityGrade = 'excellent';
    } else {
      qualityGrade = 'good';
    }

    return {
      normalizedPcm16: normalized,
      denoisedPcm16: denoised,
      quality: {
        rms: Number(rms.toFixed(5)),
        peak: Number(peak.toFixed(5)),
        dcOffset: Number(dcOffset.toFixed(5)),
        zeroCrossingRate: Number(zcr.toFixed(5)),
        estimatedNoiseFloorRms: Number(this.noiseFloorRms.toFixed(5)),
        estimatedSnrDb,
        clippingRatio: Number(clippingRatio.toFixed(5)),
        speechDetected,
        qualityGrade,
      },
      vadActive,
      inHangover,
      speakerTurnChanged,
      speakerClusterId: `spk_${this.currentSpeakerIndex}`,
    };
  }

  reset(): void {
    this.noiseFloorRms = 0.0025;
    this.lastSpeechAtMs = 0;
    this.prevSpeakerFeature = null;
    this.speakerChangeConsecutive = 0;
    this.currentSpeakerIndex = 1;
  }
}
