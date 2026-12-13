/**
 * Adaptive Environment Noise Floor + Speech Hangover + Barge-In Detector
 */
export interface NoiseGateDecision {
  noiseFloorRms: number;
  isSpeechActive: boolean;
  shouldBargeIn: boolean;
  shouldAttenuate: boolean;
}

export class AdaptiveNoiseGate {
  private noiseFloorRms = 0.006;
  private speechHangoverUntil = 0;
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
    this.consecutiveBargeInFrames = 0;
  }

  public getNoiseFloor(): number {
    return this.noiseFloorRms;
  }

  public evaluateFrame(
    rawRms: number,
    nowMs: number,
    isPlayingTranslatedAudio: boolean,
  ): NoiseGateDecision {
    if (!isPlayingTranslatedAudio) {
      const cap = this.noisyRoomMode ? 0.065 : 0.04;
      if (rawRms < cap) {
        const alpha = rawRms < this.noiseFloorRms ? 0.08 : 0.025;
        this.noiseFloorRms = Math.max(0.002, this.noiseFloorRms * (1 - alpha) + rawRms * alpha);
      }
    }

    const speechMultiplier = this.noisyRoomMode ? 3.2 : 2.3;
    const minSpeechThreshold = this.noisyRoomMode ? 0.028 : 0.012;
    const speechThreshold = Math.max(minSpeechThreshold, this.noiseFloorRms * speechMultiplier);

    if (rawRms >= speechThreshold) {
      this.speechHangoverUntil = nowMs + 340;
    }
    const isSpeechActive = nowMs <= this.speechHangoverUntil;

    let shouldBargeIn = false;
    if (this.bargeInEnabled && isPlayingTranslatedAudio) {
      const bargeThreshold = Math.max(0.075, this.noiseFloorRms * 4.4);
      if (rawRms >= bargeThreshold) {
        this.consecutiveBargeInFrames += 1;
        if (this.consecutiveBargeInFrames >= 3) {
          shouldBargeIn = true;
          this.consecutiveBargeInFrames = 0;
          this.speechHangoverUntil = nowMs + 500;
        }
      } else {
        this.consecutiveBargeInFrames = 0;
      }
    } else {
      this.consecutiveBargeInFrames = 0;
    }

    const shouldAttenuate = this.noisyRoomMode && !isSpeechActive && !isPlayingTranslatedAudio;
    return { noiseFloorRms: this.noiseFloorRms, isSpeechActive, shouldBargeIn, shouldAttenuate };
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
