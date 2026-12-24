/**
 * ONE Unified Adaptive Quiet-Speech Acoustic Front-End (M2 采集层合一 · 轻声秒抓)
 *
 * Shared by both OneInterpreter (audioEngine.ts) and AI Center Live Voice (audioLiveClient.ts).
 *
 * Why quiet speech used to be missed:
 * 1. Browser noiseSuppression aggressively erases soft/whispered voices before JS sees them.
 * 2. Unity-gain / downward-only compressors left soft speech (-45dBFS to -28dBFS) too quiet
 *    for server-side VAD and STT to lock onto the opening consonant.
 *
 * How this front-end solves it cleanly:
 * - Preserves raw voice energy (noiseSuppression: false, echoCancellation: true, autoGainControl: true).
 * - 80Hz HPF (removes AC hum / desk rumble) -> 2.8kHz Consonant Clarity Peaking (+3.5dB)
 *   -> Adaptive Auto-Gain Node (tracks room noise floor in real time, smoothly lifts quiet speech
 *      up to +18dB toward -17dBFS ASR sweet spot without pumping silence)
 *   -> 7.2kHz Anti-Alias LPF -> Soft-Knee Brickwall Limiter (prevents clipping on sudden loud speech).
 */

export interface AcousticTelemetry {
  /** Post-gain normalized RMS (0..1) */
  rms: number;
  /** Calibrated dBFS (-60..0) */
  dbFs: number;
  /** Tracked ambient room noise floor in dBFS (-60..-15) */
  noiseFloorDb: number;
  /** Current applied adaptive makeup gain in dB (0..18) */
  gainDb: number;
  /** True when vocal energy exceeds adaptive noise floor + margin */
  speechActive: boolean;
}

export interface AdaptiveGainState {
  noiseFloorRms: number;
  currentGain: number;
  speechHoldUntil: number;
}

export const QUIET_SPEECH_TARGET_RMS = 0.17; // ~ -15.4 dBFS (crisp ASR/VAD lock-on for whispers & distant speakers)
export const MAX_ADAPTIVE_GAIN = 12.5; // +21.9 dB clean upward lift for whispers/soft speech
export const IDLE_STANDBY_GAIN = 2.35; // +7.4 dB warm standby so the opening syllable of a whisper is never lost
export const MIN_ADAPTIVE_GAIN = 0.8; // gentle attenuation for very close loud speakers

export function rmsToDbFs(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0.0001) return -60;
  return Math.max(-60, Math.min(0, 20 * Math.log10(rms)));
}

export function gainToDb(gain: number): number {
  if (!Number.isFinite(gain) || gain <= 0.001) return 0;
  return Math.max(-6, Math.min(22, 20 * Math.log10(gain)));
}

/**
 * Pure deterministic adaptive gain & noise-floor tracker (unit-testable, zero DOM dependencies).
 * Given post-gain RMS from AudioWorklet, computes smooth next gain multiplier and calibrated telemetry
 * without ever starving whispers or pumping loud ambient rooms.
 */
export class AdaptiveQuietSpeechController {
  private noiseFloorRms = 0.0012; // ~ -58 dBFS initial quiet room estimate
  private currentGain = IDLE_STANDBY_GAIN;
  private speechHoldUntil = 0;
  private noisyRoomMode = false;

  public setNoisyRoomMode(enabled: boolean) {
    this.noisyRoomMode = Boolean(enabled);
  }

  public reset() {
    this.noiseFloorRms = this.noisyRoomMode ? 0.0024 : 0.0012;
    this.currentGain = this.noisyRoomMode ? 1.45 : IDLE_STANDBY_GAIN;
    this.speechHoldUntil = 0;
  }

  public getCurrentGain(): number {
    return this.currentGain;
  }

  public getNoiseFloorRms(): number {
    return this.noiseFloorRms;
  }

  /**
   * Process one audio frame (~20-40ms).
   * @param postGainRms RMS measured after the GainNode (as emitted by AudioWorklet)
   * @param nowMs monotonic timestamp in ms
   */
  public stepFromPostGainRms(postGainRms: number, nowMs = Date.now()): {
    nextGain: number;
    telemetry: AcousticTelemetry;
  } {
    const safePostRms = Number.isFinite(postGainRms) && postGainRms > 0 ? postGainRms : 0;
    const rawRms = safePostRms / Math.max(0.5, this.currentGain);

    const standbyGain = this.noisyRoomMode ? 1.45 : IDLE_STANDBY_GAIN;
    const maxGain = this.noisyRoomMode ? 6.8 : MAX_ADAPTIVE_GAIN;
    const floorCeiling = this.noisyRoomMode ? 0.028 : 0.012;

    // Ultra-sensitive whisper onset in standard mode (-61 dBFS floor), stricter in noisy hall mode
    const onsetThreshold = this.noisyRoomMode
      ? Math.max(0.0024, this.noiseFloorRms * 1.65)
      : Math.max(0.00085, this.noiseFloorRms * 1.32);
    const isInstantSpeech = rawRms >= onsetThreshold;

    if (isInstantSpeech) {
      this.speechHoldUntil = nowMs + 650; // hold gain across soft inter-syllable dips and breaths
    }
    const speechActive = isInstantSpeech || nowMs < this.speechHoldUntil;

    // Update ambient noise floor ONLY from genuine near-silence so soft speech never raises the threshold
    if (!speechActive) {
      const alpha = rawRms < this.noiseFloorRms ? 0.1 : 0.008;
      this.noiseFloorRms = Math.max(
        0.00045,
        Math.min(floorCeiling, this.noiseFloorRms * (1 - alpha) + rawRms * alpha),
      );
    } else if (rawRms < this.noiseFloorRms) {
      this.noiseFloorRms = Math.max(0.00045, this.noiseFloorRms * 0.95 + rawRms * 0.05);
    }

    // Compute desired gain: lift whispers smoothly toward QUIET_SPEECH_TARGET_RMS, glide back gently during silence
    let desiredGain = standbyGain;
    if (speechActive && rawRms > 0.00025) {
      const rawDesired = QUIET_SPEECH_TARGET_RMS / rawRms;
      desiredGain = Math.max(MIN_ADAPTIVE_GAIN, Math.min(maxGain, rawDesired));
    }

    // Asymmetric envelope: snappy lift on whisper onset, instant protective ducking on sudden loud peaks
    let coeff = 0.06;
    if (desiredGain < this.currentGain) {
      coeff = rawRms * this.currentGain > 0.34 ? 0.58 : 0.14;
    } else if (speechActive) {
      coeff = 0.45;
    }
    this.currentGain = this.currentGain + (desiredGain - this.currentGain) * coeff;

    const effectivePostRms = Math.min(1, rawRms * this.currentGain);
    return {
      nextGain: this.currentGain,
      telemetry: {
        rms: effectivePostRms,
        dbFs: rmsToDbFs(effectivePostRms),
        noiseFloorDb: rmsToDbFs(this.noiseFloorRms * standbyGain),
        gainDb: Math.max(0, gainToDb(this.currentGain)),
        speechActive,
      },
    };
  }
}

export interface AdaptiveDspChain {
  outputNode: AudioNode;
  adaptiveGainNode: GainNode;
  nodes: AudioNode[];
}

/**
 * Constructs the unified 5-stage quiet-speech DSP chain on any Web Audio AudioContext.
 */
export function buildAdaptiveQuietSpeechDspChain(
  ctx: AudioContext,
  source: MediaStreamAudioSourceNode,
): AdaptiveDspChain {
  // 1. 85Hz High-pass filter: cuts HVAC hum & desk vibration while preserving warm voice fundamentals
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 85;
  hp.Q.value = 0.707;

  // 2. 2.85kHz Vocal Intelligibility Presence: +3.5dB consonant & fricative clarity for whispers & ZH/EN/AR ASR
  const clarity = ctx.createBiquadFilter();
  clarity.type = 'peaking';
  clarity.frequency.value = 2850;
  clarity.Q.value = 0.85;
  clarity.gain.value = 3.5;

  // 3. Real-time Adaptive Auto-Gain Node (driven by AdaptiveQuietSpeechController)
  const adaptiveGain = ctx.createGain();
  adaptiveGain.gain.value = IDLE_STANDBY_GAIN;

  // 4. 7.2kHz Anti-Alias Low-pass filter (Butterworth) for clean 16kHz PCM decimation
  const aa = ctx.createBiquadFilter();
  aa.type = 'lowpass';
  aa.frequency.value = Math.min(7200, ctx.sampleRate * 0.45);
  aa.Q.value = 0.707;

  // 5. Soft-Knee Protective Brickwall Limiter (never pumps silence; prevents sudden loud clipping)
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -5;
  limiter.knee.value = 10;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.0015;
  limiter.release.value = 0.06;

  source.connect(hp);
  hp.connect(clarity);
  clarity.connect(adaptiveGain);
  adaptiveGain.connect(aa);
  aa.connect(limiter);

  return {
    outputNode: limiter,
    adaptiveGainNode: adaptiveGain,
    nodes: [source, hp, clarity, adaptiveGain, aa, limiter],
  };
}

/** Unified browser microphone constraints that never erase quiet syllables. */
export function buildUnifiedQuietMicConstraints(deviceId = ''): MediaStreamConstraints {
  return {
    audio: {
      echoCancellation: { ideal: true },
      noiseSuppression: { ideal: false },
      autoGainControl: { ideal: true },
      channelCount: { ideal: 1 },
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
    video: false,
  };
}
