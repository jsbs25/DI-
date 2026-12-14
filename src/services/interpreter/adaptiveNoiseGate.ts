/**
 * Lightweight local VAD used for latency diagnostics and barge-in only.
 * It must never gate or attenuate the source PCM stream sent to the ASR provider.
 */

export type AudioGateState = 'LISTENING' | 'SPEAKING_TTS' | 'COOLDOWN' | 'FULL_DUPLEX';

export interface NoiseGateDecision {
  noiseFloorRms: number;
  isSpeechActive: boolean;
  /** True on the frame where speech transitions from inactive to active. */
  justOpenedSpeech: boolean;
  shouldBargeIn: boolean;
  shouldAttenuate: boolean;
}

/** Computes the zero-crossing rate (0..1) of a 16 kHz mono PCM16 frame. */
export function computePcm16Zcr(pcmBytes: Uint8Array): number {
  const sampleCount = pcmBytes.byteLength >> 1;
  if (sampleCount < 2) return 0;
  const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength);
  let prev = view.getInt16(0, true);
  let crossings = 0;
  for (let i = 1; i < sampleCount; i++) {
    const cur = view.getInt16(i * 2, true);
    if ((prev >= 0 && cur < 0) || (prev < 0 && cur >= 0)) crossings += 1;
    prev = cur;
  }
  return crossings / (sampleCount - 1);
}

export class AdaptiveNoiseGate {
  private noiseFloorRms = 0.004;
  private speechHangoverUntil = -1;
  private wasSpeechActive = false;
  private consecutiveSpeechFrames = 0;
  private consecutiveBargeInFrames = 0;
  private noisyRoomMode = false;
  private bargeInEnabled = true;

  public configure(opts: { noisyRoomMode?: boolean; bargeInEnabled?: boolean }) {
    if (typeof opts.noisyRoomMode === 'boolean') this.noisyRoomMode = opts.noisyRoomMode;
    if (typeof opts.bargeInEnabled === 'boolean') this.bargeInEnabled = opts.bargeInEnabled;
  }

  public reset() {
    this.noiseFloorRms = 0.004;
    this.speechHangoverUntil = -1;
    this.wasSpeechActive = false;
    this.consecutiveSpeechFrames = 0;
    this.consecutiveBargeInFrames = 0;
  }

  public resetSpeechHangover() {
    this.speechHangoverUntil = -1;
    this.wasSpeechActive = false;
    this.consecutiveSpeechFrames = 0;
    this.consecutiveBargeInFrames = 0;
  }

  public getNoiseFloor(): number {
    return this.noiseFloorRms;
  }

  public evaluateFrame(rawRms: number, nowMs: number, isPlayingTranslatedAudio: boolean, zcr?: number): NoiseGateDecision {
    const finiteRms = Number.isFinite(rawRms) ? Math.max(0, rawRms) : 0;

    // Learn only from near-silence. The previous 0.04 RMS ceiling classified quiet
    // speech as room noise and slowly raised the detector threshold into the voice band.
    if (!isPlayingTranslatedAudio && finiteRms <= Math.max(0.0045, this.noiseFloorRms * 1.2)) {
      const alpha = finiteRms < this.noiseFloorRms ? 0.08 : 0.004;
      this.noiseFloorRms = Math.max(0.002, Math.min(0.012, this.noiseFloorRms * (1 - alpha) + finiteRms * alpha));
    }

    const speechThreshold = Math.max(this.noisyRoomMode ? 0.012 : 0.0055, this.noiseFloorRms * 1.45);
    // Do not reject unvoiced fricatives or sibilants solely due to a high zero-crossing rate.
    const zcrLooksLikeSpeech = typeof zcr !== 'number' ||
      (zcr >= 0.001 && zcr <= 0.49) || finiteRms >= speechThreshold * 1.5;

    if (finiteRms >= speechThreshold && zcrLooksLikeSpeech) {
      this.consecutiveSpeechFrames += 1;
      if (this.wasSpeechActive || this.consecutiveSpeechFrames >= 2 || finiteRms >= speechThreshold * 1.65) {
        this.speechHangoverUntil = nowMs + 620;
      }
    } else {
      this.consecutiveSpeechFrames = 0;
    }

    const isSpeechActive = nowMs <= this.speechHangoverUntil;
    const justOpenedSpeech = isSpeechActive && !this.wasSpeechActive;
    this.wasSpeechActive = isSpeechActive;

    let shouldBargeIn = false;
    if (this.bargeInEnabled && isPlayingTranslatedAudio) {
      const bargeThreshold = Math.max(this.noisyRoomMode ? 0.02 : 0.01, this.noiseFloorRms * 2.5);
      if (finiteRms >= bargeThreshold && zcrLooksLikeSpeech) {
        this.consecutiveBargeInFrames += 1;
        if (this.consecutiveBargeInFrames >= 3) {
          shouldBargeIn = true;
          this.consecutiveBargeInFrames = 0;
          this.speechHangoverUntil = nowMs + 620;
          this.wasSpeechActive = true;
        }
      } else {
        this.consecutiveBargeInFrames = 0;
      }
    } else {
      this.consecutiveBargeInFrames = 0;
    }

    return {
      noiseFloorRms: this.noiseFloorRms,
      isSpeechActive,
      justOpenedSpeech,
      shouldBargeIn,
      // Source PCM is never attenuated by this local diagnostic detector.
      shouldAttenuate: false,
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
