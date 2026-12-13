/**
 * LiveKit / WebRTC-grade Adaptive Environment Noise Floor + Speech-Band ZCR VAD
 * + Speech Onset Pre-Roll Trigger + Barge-In Detector
 */

export type AudioGateState = 'LISTENING' | 'SPEAKING_TTS' | 'COOLDOWN' | 'FULL_DUPLEX';

export interface NoiseGateDecision {
  noiseFloorRms: number;
  isSpeechActive: boolean;
  /** True on the exact frame where speech transitions from inactive -> active (triggers pre-roll flush). */
  justOpenedSpeech: boolean;
  shouldBargeIn: boolean;
  shouldAttenuate: boolean;
}

/**
 * Computes Zero-Crossing Rate (0..1) of a 16kHz Int16 mono PCM frame.
 * Human voiced speech + consonants sit cleanly in [0.010, 0.38];
 * DC/AC hum sits < 0.008 and sharp static hiss / keyboard clicks sit > 0.44.
 */
export function computePcm16Zcr(pcmBytes: Uint8Array): number {
  const sampleCount = pcmBytes.byteLength >> 1;
  if (sampleCount < 2) return 0;
  const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength);
  let prev = view.getInt16(0, true);
  let crossings = 0;
  for (let i = 1; i < sampleCount; i++) {
    const cur = view.getInt16(i * 2, true);
    if ((prev >= 0 && cur < 0) || (prev < 0 && cur >= 0)) {
      crossings += 1;
    }
    prev = cur;
  }
  return crossings / (sampleCount - 1);
}

export class AdaptiveNoiseGate {
  private noiseFloorRms = 0.006;
  private speechHangoverUntil = 0;
  private wasSpeechActive = false;
  private consecutiveSpeechFrames = 0;
  private consecutiveBargeInFrames = 0;
  private noisyRoomMode = false;
  private bargeInEnabled = true;

  public configure(opts: { noisyRoomMode?: boolean; bargeInEnabled?: boolean }) {
    if (typeof opts.noisyRoomMode === "boolean") this.noisyRoomMode = opts.noisyRoomMode;
    if (typeof opts.bargeInEnabled === "boolean") this.bargeInEnabled = opts.bargeInEnabled;
  }

  public reset() {
    this.noiseFloorRms = 0.006;
    this.speechHangoverUntil = 0;
    this.wasSpeechActive = false;
    this.consecutiveSpeechFrames = 0;
    this.consecutiveBargeInFrames = 0;
  }

  public resetSpeechHangover() {
    this.speechHangoverUntil = 0;
    this.wasSpeechActive = false;
    this.consecutiveSpeechFrames = 0;
    this.consecutiveBargeInFrames = 0;
  }

  public getNoiseFloor(): number {
    return this.noiseFloorRms;
  }

  public evaluateFrame(
    rawRms: number,
    nowMs: number,
    isPlayingTranslatedAudio: boolean,
    zcr?: number,
  ): NoiseGateDecision {
    if (!isPlayingTranslatedAudio) {
      const cap = this.noisyRoomMode ? 0.065 : 0.04;
      if (rawRms < cap) {
        const alpha = rawRms < this.noiseFloorRms ? 0.08 : 0.02;
        this.noiseFloorRms = Math.max(0.002, this.noiseFloorRms * (1 - alpha) + rawRms * alpha);
      }
    }

    const speechMultiplier = this.noisyRoomMode ? 3.2 : 2.25;
    const minSpeechThreshold = this.noisyRoomMode ? 0.026 : 0.011;
    const speechThreshold = Math.max(minSpeechThreshold, this.noiseFloorRms * speechMultiplier);

    // Speech-band spectral sanity: reject pure DC/AC hum (zcr < 0.008) and pure sharp hiss/clicks (zcr > 0.46)
    // unless energy is very strong (loud plosive or close-mic speech).
    const zcrLooksLikeSpeech =
      typeof zcr !== "number" ||
      (zcr >= 0.008 && zcr <= 0.44) ||
      rawRms >= speechThreshold * 2.2;

    if (rawRms >= speechThreshold && zcrLooksLikeSpeech) {
      this.consecutiveSpeechFrames += 1;
      // Require 2 consecutive speech-band frames (40ms) to open from silence (blocks single 20ms desk clicks),
      // or refresh immediately if already inside an active speech utterance.
      if (this.wasSpeechActive || this.consecutiveSpeechFrames >= 2 || rawRms >= speechThreshold * 1.9) {
        this.speechHangoverUntil = nowMs + 560;
      }
    } else {
      this.consecutiveSpeechFrames = 0;
    }

    const isSpeechActive = nowMs <= this.speechHangoverUntil;
    const justOpenedSpeech = isSpeechActive && !this.wasSpeechActive;
    this.wasSpeechActive = isSpeechActive;

    let shouldBargeIn = false;
    if (this.bargeInEnabled && isPlayingTranslatedAudio) {
      const bargeThreshold = Math.max(0.075, this.noiseFloorRms * 4.4);
      if (rawRms >= bargeThreshold && zcrLooksLikeSpeech) {
        this.consecutiveBargeInFrames += 1;
        if (this.consecutiveBargeInFrames >= 3) {
          shouldBargeIn = true;
          this.consecutiveBargeInFrames = 0;
          this.speechHangoverUntil = nowMs + 600;
          this.wasSpeechActive = true;
        }
      } else {
        this.consecutiveBargeInFrames = 0;
      }
    } else {
      this.consecutiveBargeInFrames = 0;
    }

    const shouldAttenuate = this.noisyRoomMode && !isSpeechActive && !isPlayingTranslatedAudio;
    return {
      noiseFloorRms: this.noiseFloorRms,
      isSpeechActive,
      justOpenedSpeech,
      shouldBargeIn,
      shouldAttenuate,
    };
  }
}

export function attenuatePcm16Frame(pcmBytes: Uint8Array, gain = 0.14): Uint8Array {
  const out = new Uint8Array(pcmBytes.length);
  const inView = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength);
  const outView = new DataView(out.buffer);
  for (let i = 0; i + 1 < pcmBytes.byteLength; i += 2) {
    const sample = inView.getInt16(i, true);
    const scaled = Math.max(-32768, Math.min(32767, Math.round(sample * gain)));
    outView.setInt16(i, scaled, true);
  }
  return out;
}
