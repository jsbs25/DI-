import { AdaptiveQuietSpeechController, buildAdaptiveQuietSpeechDspChain } from '../../services/audio/adaptiveSpeechFrontEnd';
/**
 * Real-time bidirectional PCM WebAudio client for Gemini Live API:
 * - Captures mic at 16kHz PCM little-endian base64
 * - Local Voice Activity Detection (VAD) for zero-latency barge-in interruption
 * - Plays 24kHz PCM model output gaplessly via scheduled AudioBufferSourceNodes
 * - Exposes instant flushOutput() to cancel queued & playing AI speech in < 5ms
 * - Exposes real-time mic & speaker energy meters for the 3D Living Orb
 */

import {
  CLOSED_LIP_SYNC_FRAME,
  WebAudioLipSyncAnalyzer,
  type LiveLipSyncFrame,
} from './webAudioLipSyncAnalyzer.ts';

export interface AudioLiveCallbacks {
  onMicPcmBase64: (base64Pcm: string) => void;
  onLocalBargeIn?: () => void;
  onError?: (err: Error) => void;
}

function float32ToPcm16Base64(floatData: Float32Array): string {
  const pcm16 = new Int16Array(floatData.length);
  for (let i = 0; i < floatData.length; i++) {
    const s = Math.max(-1, Math.min(1, floatData[i]));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function pcm16Base64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(bytes.byteLength / 2);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = view.getInt16(i * 2, true) / 32768;
  }
  return samples;
}

export class AudioLiveClient {
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private dspNodes: AudioNode[] = [];
  private adaptiveGainNode: GainNode | null = null;
  private quietSpeechController = new AdaptiveQuietSpeechController();
  private processor: ScriptProcessorNode | null = null;
  private muteSink: GainNode | null = null;

  private outputGain: GainNode | null = null;
  private outputAnalyser: AnalyserNode | null = null;
  // 高分辨率频谱分析器（逐音口型用）：256 点 FFT 分不清共振峰，口型判定要用 1024 点
  private outputFreqAnalyser: AnalyserNode | null = null;
  private lipSyncAnalyzer: WebAudioLipSyncAnalyzer | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;

  private micEnergy = 0;
  private noiseFloor = 0.01;
  private consecutiveSpeechFrames = 0;
  private lastBargeInAt = 0;
  private isAssistantOutputting = false;
  private echoSuppressUntil = 0;
  private preRollFrames: string[] = [];
  private analyserData = new Uint8Array(32);
  private onOutputIdleCallback: (() => void) | null = null;

  // Real-time acoustic vocal prosody emotion sensing from user's live microphone stream
  private prosodyEnergyAvg = 0;
  private prosodyEnergyVar = 0;
  private prosodyPitchHz = 0;
  private prosodyPitchVar = 0;
  private prosodyVoicedFrames = 0;
  private prosodyLastActiveAt = 0;
  private detectedProsody: { emotion: string; intensity: number } | null = null;

  public setOnOutputIdle(cb: (() => void) | null) {
    this.onOutputIdleCallback = cb;
  }

  public setAssistantOutputting(active: boolean) {
    const wasActive = this.isAssistantOutputting;
    this.isAssistantOutputting = active;
    if (!active && this.activeSources.size === 0) {
      // AI 说完：开启回声抑制窗口（此前只在音频 onended 里设置，
      // 若 onended 时输出标记还没清就会漏设，麦克风把尾音发回服务器造成自问自答）
      if (wasActive) this.echoSuppressUntil = Date.now() + 1500;
      this.onOutputIdleCallback?.();
    }
  }

  public isPlayingOutput(): boolean {
    if (this.activeSources.size > 0) return true;
    if (this.outputCtx && this.nextStartTime > this.outputCtx.currentTime + 0.04) return true;
    return false;
  }

  /** 输出频谱原始数据（供逐帧口型判定：按频谱区分元音口型）；没在播返回 null */
  public getOutputFreqData(): { freqDb: Float32Array; sampleRate: number; level: number } | null {
    const analyser = this.outputFreqAnalyser || this.outputAnalyser;
    if (!analyser || !this.outputCtx || !this.isPlayingOutput()) return null;
    const freqDb = new Float32Array(analyser.frequencyBinCount);
    analyser.getFloatFrequencyData(freqDb);
    return { freqDb, sampleRate: this.outputCtx.sampleRate, level: this.getEnergies().output };
  }

  /** Real-time Web Audio API lip-sync frame sampled directly from the 24kHz PCM output stream */
  public getLipSyncFrame(): LiveLipSyncFrame {
    if (!this.lipSyncAnalyzer) return CLOSED_LIP_SYNC_FRAME;
    return this.lipSyncAnalyzer.sample(this.isPlayingOutput() || this.isAssistantOutputting);
  }

  /**
   * Real-time acoustic vocal emotion inferred directly from the user's live speaking prosody
   * (pitch, intonation variance, energy cadence). Holds smoothly for 4.5s after user stops talking.
   */
  public getDetectedUserProsody(): { emotion: string; intensity: number } | null {
    if (!this.detectedProsody) return null;
    const age = Date.now() - this.prosodyLastActiveAt;
    if (age > 4500) return null;
    const fade = age > 2800 ? Math.max(0.35, 1 - (age - 2800) / 1700) : 1;
    return {
      emotion: this.detectedProsody.emotion,
      intensity: this.detectedProsody.intensity * fade,
    };
  }

  public getEnergies(): { input: number; output: number } {
    let output = 0;
    if (this.outputAnalyser && this.isPlayingOutput()) {
      // 时域 RMS 对音节起伏最敏感，口型跟着一个字一个字走（浮点时域更平滑）
      const td = new Float32Array(this.outputAnalyser.fftSize);
      this.outputAnalyser.getFloatTimeDomainData(td);
      let sumSq = 0;
      for (let i = 0; i < td.length; i++) sumSq += td[i] * td[i];
      const rms = Math.sqrt(sumSq / Math.max(1, td.length));
      output = Math.min(1, rms * 3.2);
    }
    return {
      input: this.micEnergy,
      output,
    };
  }

  public async ensureOutputReady() {
    if (!this.outputCtx) {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      try {
        this.outputCtx = new Ctx({ sampleRate: 24000 });
      } catch {
        // iOS 等浏览器不支持指定采样率时用默认采样率，播放时会自动重采样
        this.outputCtx = new Ctx();
      }
      this.outputGain = this.outputCtx.createGain();
      this.outputGain.gain.value = 0.88;

      const compressor = this.outputCtx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 12;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.12;

      this.outputAnalyser = this.outputCtx.createAnalyser();
      this.outputAnalyser.fftSize = 256;
      this.outputAnalyser.smoothingTimeConstant = 0.12;
      // 逐音口型频谱分析：低延迟 512 点 FFT 兼顾共振峰与零延迟口型响应
      this.outputFreqAnalyser = this.outputCtx.createAnalyser();
      this.outputFreqAnalyser.fftSize = 512;
      this.outputFreqAnalyser.smoothingTimeConstant = 0.15;
      this.lipSyncAnalyzer = new WebAudioLipSyncAnalyzer(this.outputCtx, 512);
      this.outputGain.connect(compressor);
      compressor.connect(this.outputAnalyser);
      this.outputAnalyser.connect(this.outputFreqAnalyser);
      this.outputFreqAnalyser.connect(this.lipSyncAnalyzer.analyser);
      this.lipSyncAnalyzer.analyser.connect(this.outputCtx.destination);
      this.analyserData = new Uint8Array(this.outputAnalyser.frequencyBinCount);
      this.nextStartTime = this.outputCtx.currentTime;
    }
    if (this.outputCtx.state === 'suspended') {
      await this.outputCtx.resume();
    }
  }

  public async startMic(callbacks: AudioLiveCallbacks): Promise<void> {
    await this.ensureOutputReady();

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone capture is not supported in this browser.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        sampleRate: 16000,
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: true,
      },
    });
    this.micStream = stream;

    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    let inputCtx: AudioContext;
    try {
      inputCtx = new Ctx({ sampleRate: 16000 });
    } catch {
      // 不支持指定采样率时用默认采样率，下方已有重采样到 16k 的逻辑
      inputCtx = new Ctx();
    }
    if (inputCtx.state === 'suspended') {
      await inputCtx.resume();
    }
    this.inputCtx = inputCtx;

    const source = inputCtx.createMediaStreamSource(stream);
    this.micSource = source;

    // 1024 samples @ 16kHz = 64ms per frame for near-instant barge-in reaction
    const processor = inputCtx.createScriptProcessor(1024, 1, 1);
    this.processor = processor;
    this.preRollFrames = [];

    // Route through a zero-gain sink so ScriptProcessorNode ticks without speaker feedback
    const muteSink = inputCtx.createGain();
    muteSink.gain.value = 0;
    this.muteSink = muteSink;

    processor.onaudioprocess = (ev) => {
      const raw = ev.inputBuffer.getChannelData(0);
      // Resample if browser ignored requested 16kHz sampleRate
      const samples =
        inputCtx.sampleRate === 16000
          ? raw
          : this.downsampleBuffer(raw, inputCtx.sampleRate, 16000);

      // Compute RMS energy for 3D orb & ultra-fast local VAD barge-in
      let sumSq = 0;
      for (let i = 0; i < samples.length; i++) {
        sumSq += samples[i] * samples[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, samples.length));
      const adapted = this.quietSpeechController.stepFromPostGainRms(rms, Date.now());
      if (this.adaptiveGainNode && this.inputCtx) {
        try {
          this.adaptiveGainNode.gain.setTargetAtTime(adapted.nextGain, this.inputCtx.currentTime, 0.035);
        } catch {}
      }
      this.micEnergy = Math.min(1, rms * 8.0);

      // Adaptive ambient noise floor when AI isn't speaking
      if (!this.isPlayingOutput() && rms < 0.05) {
        this.noiseFloor = this.noiseFloor * 0.96 + rms * 0.04;
      }

      // Real-time acoustic vocal prosody emotion sensing while user speaks (zero allocations)
      const userSpeakingClean = !this.isPlayingOutput() && !this.isAssistantOutputting && rms > Math.max(0.022, this.noiseFloor * 2.6);
      if (userSpeakingClean) {
        this.analyzeUserProsodyFrame(samples, rms, Date.now());
      } else if (Date.now() - this.prosodyLastActiveAt > 900) {
        this.prosodyVoicedFrames = Math.max(0, this.prosodyVoicedFrames - 1);
      }

      const b64 = float32ToPcm16Base64(samples);
      const nowTs = Date.now();
      const assistantPlaying = this.isPlayingOutput() || this.isAssistantOutputting;
      let bargeTriggered = false;

      // Barge-in thresholds deliberately strict: on phone speakers the AI's own
      // voice leaks into the mic and used to trigger false barge-ins, making the
      // AI hear itself and self-answer. Real close speech is much louder.
      // 自适应：AI 输出越响，漏进麦克风的回声越强，阈值跟着抬高；AI 说得轻时阈值回落，
      // 轻声打断也能被听见（不再是固定值一刀切）。
      const outputLeakEstimate = this.getEnergies().output / 3.2;
      const softThreshold = Math.max(0.05, this.noiseFloor * 3.5, outputLeakEstimate * 0.8);
      const instantThreshold = Math.max(0.085, this.noiseFloor * 5, outputLeakEstimate * 1.2);

      if (assistantPlaying) {
        this.preRollFrames.push(b64);
        // 预滚 6 帧（约 384ms）：打断瞬间把开头音节完整补发，不削首字
        if (this.preRollFrames.length > 6) {
          this.preRollFrames.shift();
        }

        if (rms > softThreshold) {
          this.consecutiveSpeechFrames += rms > instantThreshold ? 2 : 1;
          if (this.consecutiveSpeechFrames >= 3 && nowTs - this.lastBargeInAt > 400) {
            this.lastBargeInAt = nowTs;
            this.consecutiveSpeechFrames = 0;
            this.flushOutput();
            this.echoSuppressUntil = 0;
            callbacks.onLocalBargeIn?.();
            bargeTriggered = true;
          }
        } else {
          this.consecutiveSpeechFrames = Math.max(0, this.consecutiveSpeechFrames - 1);
        }
      } else {
        this.consecutiveSpeechFrames = 0;
      }

      // On local barge-in, flush buffered pre-roll frames first so the opening syllable isn't clipped
      if (bargeTriggered) {
        const framesToSend = this.preRollFrames.length > 0 ? this.preRollFrames : [b64];
        this.preRollFrames = [];
        for (const frame of framesToSend) {
          callbacks.onMicPcmBase64(frame);
        }
        return;
      }

      if (!assistantPlaying) {
        if (nowTs < this.echoSuppressUntil) {
          // AI 刚说完的回声抑制期：先缓冲不上送，防止麦克风把 AI 自己的尾音
          // 当成用户说话发回服务器（自问自答）。用户真开口时把缓冲一起补发，不丢字。
          this.preRollFrames.push(b64);
          if (this.preRollFrames.length > 12) {
            this.preRollFrames.shift();
          }
        } else if (this.preRollFrames.length > 0) {
          if (rms > softThreshold) {
            const buffered = this.preRollFrames;
            this.preRollFrames = [];
            for (const frame of buffered) {
              callbacks.onMicPcmBase64(frame);
            }
            callbacks.onMicPcmBase64(b64);
          } else {
            this.preRollFrames = [];
            callbacks.onMicPcmBase64(b64);
          }
        } else {
          callbacks.onMicPcmBase64(b64);
        }
      }
    };

    this.quietSpeechController.reset();
    const dspChain = buildAdaptiveQuietSpeechDspChain(inputCtx, source);
    this.adaptiveGainNode = dspChain.adaptiveGainNode;
    this.dspNodes = dspChain.nodes;
    dspChain.outputNode.connect(processor);
    processor.connect(muteSink);
    muteSink.connect(inputCtx.destination);
  }

  private downsampleBuffer(buffer: Float32Array, fromRate: number, toRate: number): Float32Array {
    if (fromRate === toRate) return buffer;
    const ratio = fromRate / toRate;
    const outLen = Math.round(buffer.length / ratio);
    const out = new Float32Array(outLen);
    let offsetResult = 0;
    let offsetBuffer = 0;
    while (offsetResult < out.length) {
      const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
      let accum = 0;
      let count = 0;
      for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
        accum += buffer[i];
        count++;
      }
      out[offsetResult] = count > 0 ? accum / count : 0;
      offsetResult++;
      offsetBuffer = nextOffsetBuffer;
    }
    return out;
  }

  public enqueuePcm24k(base64Pcm: string) {
    if (!this.outputCtx || !this.outputGain) return;
    if (this.outputCtx.state === 'suspended') {
      void this.outputCtx.resume();
    }

    const float32 = pcm16Base64ToFloat32(base64Pcm);
    if (float32.length === 0) return;

    const audioBuffer = this.outputCtx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(float32 as unknown as Float32Array<ArrayBuffer>, 0);

    const src = this.outputCtx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(this.outputGain);

    const now = this.outputCtx.currentTime;
    const isFreshStart = this.nextStartTime <= now + 0.004;
    const startAt = isFreshStart ? now + 0.008 : Math.max(now + 0.008, this.nextStartTime);
    this.nextStartTime = startAt + audioBuffer.duration;

    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
      if (this.activeSources.size === 0 && !this.isAssistantOutputting) {
        this.echoSuppressUntil = Date.now() + 1500;
        this.onOutputIdleCallback?.();
      }
      try {
        src.disconnect();
      } catch {}
    };

    try {
      src.start(startAt);
    } catch {
      this.activeSources.delete(src);
    }
  }

  public flushOutput() {
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {}
    }
    this.activeSources.clear();
    if (this.outputCtx) {
      this.nextStartTime = this.outputCtx.currentTime;
    }
    this.isAssistantOutputting = false;
    this.lipSyncAnalyzer?.reset();
  }

  /**
   * Lightweight 16kHz autocorrelation pitch + energy-cadence prosody estimator.
   * Runs per 64ms mic frame with zero heap allocations to automatically sense the user's live tone:
   * - bright high energy + bouncy pitch -> excited / playful / cheerful
   * - melodic rising intonation + soft-medium voice -> coquettish / affectionate
   * - gentle low energy + steady low pitch -> empathetic / calm
   */
  private analyzeUserProsodyFrame(samples: Float32Array, rms: number, nowTs: number): void {
    const len = samples.length;
    if (len < 256) return;

    // Autocorrelation lag search across human vocal pitch range: 95Hz..380Hz @ 16kHz -> lag 42..168
    let bestLag = 0;
    let bestCorr = 0;
    let norm0 = 0;
    for (let i = 0; i < 320 && i < len; i++) norm0 += samples[i] * samples[i];
    if (norm0 > 1e-6) {
      for (let lag = 42; lag <= 168; lag += 2) {
        let corr = 0;
        const limit = Math.min(320, len - lag);
        for (let i = 0; i < limit; i += 2) {
          corr += samples[i] * samples[i + lag];
        }
        if (corr > bestCorr) {
          bestCorr = corr;
          bestLag = lag;
        }
      }
    }

    const pitchRatio = bestLag > 0 && norm0 > 0 ? bestCorr / (norm0 * 0.5) : 0;
    const isVoiced = pitchRatio > 0.34;
    const pitchHz = isVoiced && bestLag > 0 ? 16000 / bestLag : this.prosodyPitchHz;

    this.prosodyVoicedFrames = Math.min(40, this.prosodyVoicedFrames + (isVoiced ? 2 : 1));
    this.prosodyLastActiveAt = nowTs;

    const eDelta = Math.abs(rms - this.prosodyEnergyAvg);
    this.prosodyEnergyAvg = this.prosodyEnergyAvg === 0 ? rms : this.prosodyEnergyAvg * 0.82 + rms * 0.18;
    this.prosodyEnergyVar = this.prosodyEnergyVar * 0.84 + eDelta * 0.16;

    if (isVoiced && pitchHz >= 90 && pitchHz <= 400) {
      const pDelta = this.prosodyPitchHz > 0 ? Math.abs(pitchHz - this.prosodyPitchHz) : 0;
      this.prosodyPitchHz = this.prosodyPitchHz === 0 ? pitchHz : this.prosodyPitchHz * 0.80 + pitchHz * 0.20;
      this.prosodyPitchVar = this.prosodyPitchVar * 0.82 + pDelta * 0.18;
    }

    if (this.prosodyVoicedFrames < 5) return;

    const e = this.prosodyEnergyAvg;
    const ev = this.prosodyEnergyVar;
    const p = this.prosodyPitchHz;
    const pv = this.prosodyPitchVar;

    if (e > 0.115 && (ev > 0.024 || pv > 22)) {
      this.detectedProsody = { emotion: 'excited', intensity: Math.min(0.95, 0.72 + e * 1.4) };
    } else if (ev > 0.020 && pv > 18 && p > 180) {
      this.detectedProsody = { emotion: 'playful', intensity: 0.84 };
    } else if (p > 235 && pv > 15 && e >= 0.035 && e <= 0.12) {
      // Soft-bright sing-song / melodic intonation -> warm sweet 撒娇/affectionate micro-expression
      this.detectedProsody = { emotion: 'coquettish', intensity: 0.82 };
    } else if (e > 0.068 && pv > 11) {
      this.detectedProsody = { emotion: 'cheerful', intensity: 0.80 };
    } else if (e < 0.042 && pv < 9 && p > 0 && p < 165) {
      this.detectedProsody = { emotion: 'empathetic', intensity: 0.72 };
    } else if (e > 0.045) {
      this.detectedProsody = { emotion: 'cheerful', intensity: 0.62 };
    }
  }

  public stopMic() {
    this.micEnergy = 0;
    this.prosodyVoicedFrames = 0;
    this.prosodyEnergyAvg = 0;
    this.prosodyEnergyVar = 0;
    this.prosodyPitchHz = 0;
    this.prosodyPitchVar = 0;
    this.detectedProsody = null;
    if (this.processor) {
      try {
        this.processor.onaudioprocess = null;
        this.processor.disconnect();
      } catch {}
      this.processor = null;
    }
    if (this.muteSink) {
      try {
        this.muteSink.disconnect();
      } catch {}
      this.muteSink = null;
    }
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {}
      this.micSource = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        try {
          track.stop();
        } catch {}
      }
      this.micStream = null;
    }
    if (this.inputCtx) {
      try {
        void this.inputCtx.close();
      } catch {}
      this.inputCtx = null;
    }
  }

  public dispose() {
    this.flushOutput();
    this.stopMic();
    if (this.outputCtx) {
      try {
        void this.outputCtx.close();
      } catch {}
      this.outputCtx = null;
    }
    this.outputGain = null;
    this.outputAnalyser = null;
    this.outputFreqAnalyser = null;
    this.lipSyncAnalyzer = null;
  }
}
