/**
 * Steady Broadcast-Grade Voice Playback Engine
 *
 * Eliminates voice volume fluctuations ("忽大忽小") and base64 Audio-tag decode glitches
 * by routing all AI speech through a single WebAudio Master Voice Bus:
 *   BufferSource -> HighPass(80Hz) -> DynamicsCompressor(fixed broadcast leveling) -> MasterGain(0.88) -> Destination
 *
 * Guarantees:
 * - Constant, locked conversational loudness across every sentence and voice persona
 * - Zero erratic playbackRate/pitch warping (strictly 1.0x natural cadence)
 * - Smooth 10ms fade-in/out on start & stop (zero pops or clicks)
 * - Reliable decoding on Desktop Safari, Chrome, Edge, iOS, and Android
 */

import {
  attachLipSyncToMediaElement,
  CLOSED_LIP_SYNC_FRAME,
  WebAudioLipSyncAnalyzer,
  type LiveLipSyncFrame,
} from '../components/ai/webAudioLipSyncAnalyzer.ts';

let sharedCtx: AudioContext | null = null;
let sharedHighPass: BiquadFilterNode | null = null;
let sharedCompressor: DynamicsCompressorNode | null = null;
let sharedMasterGain: GainNode | null = null;
let sharedAnalyser: AnalyserNode | null = null;
// 高分辨率频谱分析器（逐音口型用）：256 点 FFT 分辨率太粗，分不清共振峰，
// 口型判定要用 1024 点；时域电平仍走 256 点的 sharedAnalyser（响应快）。
let sharedFreqAnalyser: AnalyserNode | null = null;
let sharedLipSyncAnalyzer: WebAudioLipSyncAnalyzer | null = null;
let activeHtmlLipSync: WebAudioLipSyncAnalyzer | null = null;

let activeSource: AudioBufferSourceNode | null = null;
let activeEnvelope: GainNode | null = null;
let activeHtmlAudio: HTMLAudioElement | null = null;
let activePlayToken = 0;

// 逐音口型（用户定版 2026-11-28）：朗读时登记正在读的文字与播放进度，
// 头像按进度逐字走口型时间轴（念到哪个字嘴就是哪个字的口型）。
let pendingSpeechText = '';
let activeSpeechText = '';
let activeStartedAtCtx = 0;
let activeDurationSec = 0;
// 语音实际起止（秒）：TTS 音频头尾常有静音，按整段时长算进度会让口型
// 一开始就超前、越走越偏；解码时扫出真正出声的区间，进度只在区间内走。
let activeSpeechStartSec = 0;
let activeSpeechEndSec = 0;

/** 播放前登记这段语音的文字（紧接着调用 playNormalized* 时生效） */
export function setSteadyVoiceText(text: string): void {
  pendingSpeechText = String(text || '');
}

/**
 * 当前稳声播放的文字与进度；没在播返回 null。
 * 进度按实际出声区间算（头尾静音已剔除）：还没出声时为负、播完后 ≥1，
 * 口型层据此闭嘴，不会无声张嘴。
 */
export function getSteadyVoicePlayback(): { text: string; progress: number } | null {
  if (activeHtmlAudio && !activeHtmlAudio.paused && !activeHtmlAudio.ended) {
    const d = activeHtmlAudio.duration;
    if (d && Number.isFinite(d) && d > 0) {
      // HTMLAudio 兜底路径拿不到样本级起止，按经验值剔除头尾静音
      const span = Math.max(0.05, d - 0.15);
      return { text: activeSpeechText, progress: (activeHtmlAudio.currentTime - 0.1) / span };
    }
    return { text: activeSpeechText, progress: -0.01 };
  }
  if (activeSource && sharedCtx && activeDurationSec > 0) {
    const elapsed = sharedCtx.currentTime - activeStartedAtCtx;
    const span = Math.max(0.05, activeSpeechEndSec - activeSpeechStartSec);
    return { text: activeSpeechText, progress: (elapsed - activeSpeechStartSec) / span };
  }
  return null;
}

/** 当前稳声播放的频谱原始数据（供逐帧口型判定）；没在播返回 null */
export function getSteadyVoiceFreqData(): { freqDb: Float32Array; sampleRate: number; level: number } | null {
  const analyser = sharedFreqAnalyser || sharedAnalyser;
  if (!analyser || !sharedCtx || sharedCtx.state !== 'running') return null;
  const freqDb = new Float32Array(analyser.frequencyBinCount);
  analyser.getFloatFrequencyData(freqDb);
  return { freqDb, sampleRate: sharedCtx.sampleRate, level: getSteadyVoiceLevel() };
}

/** Real-time Web Audio API lip-sync frame sampled from the steady master voice bus (or HTMLAudio fallback) */
export function getSteadyVoiceLipSyncFrame(): LiveLipSyncFrame {
  const webAudioPlaying = Boolean(activeSource);
  if (sharedLipSyncAnalyzer && sharedCtx && sharedCtx.state === 'running') {
    const f = sharedLipSyncAnalyzer.sample(webAudioPlaying);
    if (f.active || webAudioPlaying) return f;
  }
  const htmlPlaying = Boolean(activeHtmlAudio && !activeHtmlAudio.paused && !activeHtmlAudio.ended);
  if (activeHtmlLipSync && htmlPlaying) {
    return activeHtmlLipSync.sample(true);
  }
  return CLOSED_LIP_SYNC_FRAME;
}

const FIXED_VOICE_GAIN = 0.88;

function ensureVoiceBus(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;

  if (!sharedCtx || sharedCtx.state === 'closed') {
    sharedCtx = new Ctx();

    // Gentle 80Hz high-pass removes low-end thump/rumble from TTS synthesis
    sharedHighPass = sharedCtx.createBiquadFilter();
    sharedHighPass.type = 'highpass';
    sharedHighPass.frequency.value = 80;
    sharedHighPass.Q.value = 0.7;

    // Broadcast-style DynamicsCompressor keeps soft & loud syllables at steady loudness
    sharedCompressor = sharedCtx.createDynamicsCompressor();
    sharedCompressor.threshold.value = -18;
    sharedCompressor.knee.value = 12;
    sharedCompressor.ratio.value = 6;
    sharedCompressor.attack.value = 0.004;
    sharedCompressor.release.value = 0.12;

    // Fixed steady output level
    sharedMasterGain = sharedCtx.createGain();
    sharedMasterGain.gain.value = FIXED_VOICE_GAIN;

    // 口型电平分析：挂在主增益之后，读到的就是真正播出去的声音电平
    sharedAnalyser = sharedCtx.createAnalyser();
    sharedAnalyser.fftSize = 256;
    sharedAnalyser.smoothingTimeConstant = 0.35;

    // 逐音口型频谱分析：1024 点 FFT 才分得清共振峰（F1/F2），串在电平
    // 分析器之后（AnalyserNode 原样透传音频，不影响声音）
    sharedFreqAnalyser = sharedCtx.createAnalyser();
    sharedFreqAnalyser.fftSize = 1024;
    sharedFreqAnalyser.smoothingTimeConstant = 0.5;

    sharedLipSyncAnalyzer = new WebAudioLipSyncAnalyzer(sharedCtx, 2048);

    sharedHighPass.connect(sharedCompressor);
    sharedCompressor.connect(sharedMasterGain);
    sharedMasterGain.connect(sharedAnalyser);
    sharedAnalyser.connect(sharedFreqAnalyser);
    sharedFreqAnalyser.connect(sharedLipSyncAnalyzer.analyser);
    sharedLipSyncAnalyzer.analyser.connect(sharedCtx.destination);
  }

  return sharedCtx;
}

/**
 * 当前真正在播的语音电平 0~1（时域 RMS）：供伙伴口型连续驱动。
 * 没在播时分析器读到的是静音，返回 0——嘴自然闭合。
 */
export function getSteadyVoiceLevel(): number {
  if (sharedAnalyser && sharedCtx && sharedCtx.state === 'running') {
    const td = new Float32Array(sharedAnalyser.fftSize);
    sharedAnalyser.getFloatTimeDomainData(td);
    let sumSq = 0;
    for (let i = 0; i < td.length; i++) sumSq += td[i] * td[i];
    const rms = Math.sqrt(sumSq / Math.max(1, td.length));
    const level = Math.min(1, rms * 3.2);
    if (level > 0.01) return level;
  }
  // 解码失败走 HTMLAudio 兜底时声音不经过分析器：用音节感合成电平，
  // 保证口型照样连续动，不会闭着嘴出声
  if (activeHtmlAudio && !activeHtmlAudio.paused && !activeHtmlAudio.ended) {
    const t = activeHtmlAudio.currentTime;
    const syllable = 0.5 + 0.5 * Math.sin(t * 21.0) * Math.sin(t * 7.3 + 1.7);
    return 0.15 + 0.55 * Math.max(0, syllable);
  }
  return 0;
}

export function unlockSteadyVoiceAudio(): void {
  const ctx = ensureVoiceBus();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

export function stopSteadyVoice(): void {
  activePlayToken += 1;
  activeSpeechText = '';
  activeDurationSec = 0;
  activeSpeechStartSec = 0;
  activeSpeechEndSec = 0;
  sharedLipSyncAnalyzer?.reset();
  activeHtmlLipSync?.reset();
  activeHtmlLipSync = null;

  if (activeEnvelope && sharedCtx && sharedCtx.state === 'running') {
    try {
      const now = sharedCtx.currentTime;
      activeEnvelope.gain.cancelScheduledValues(now);
      activeEnvelope.gain.setValueAtTime(Math.max(0.0001, activeEnvelope.gain.value), now);
      activeEnvelope.gain.linearRampToValueAtTime(0.0001, now + 0.015);
    } catch {
      // ignore
    }
  }

  const prevSource = activeSource;
  activeSource = null;
  activeEnvelope = null;
  if (prevSource) {
    try {
      prevSource.onended = null;
      prevSource.stop(sharedCtx ? sharedCtx.currentTime + 0.018 : 0);
    } catch {
      try {
        prevSource.stop();
      } catch {
        // ignore
      }
    }
  }

  if (activeHtmlAudio) {
    try {
      activeHtmlAudio.onended = null;
      activeHtmlAudio.onerror = null;
      activeHtmlAudio.pause();
      activeHtmlAudio.src = '';
    } catch {
      // ignore
    }
    activeHtmlAudio = null;
  }
}

/**
 * Normalizes a decoded AudioBuffer in-place to a fixed conversational RMS (-16 dBFS)
 * with soft-knee peak limiting so every voice source (Gemini WAV or fallback MP3)
 * plays at the exact same comfortable, unchanging volume.
 */
/**
 * 归一化并扫出实际出声区间（首/末个高于静音门限的样本）。
 * 返回出声起止秒数，供口型进度校准；扫不到返回 null（按整段算）。
 */
function normalizeDecodedBufferInPlace(buffer: AudioBuffer): { startSec: number; endSec: number } | null {
  const channels = buffer.numberOfChannels;
  const len = buffer.length;
  if (len === 0 || channels === 0) return null;

  // Measure active speech RMS (ignore silence frames below -42 dBFS ~ 0.008)
  let sumSq = 0;
  let activeCount = 0;
  let peak = 0;
  let firstActive = -1;
  let lastActive = -1;

  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < len; i++) {
      const s = data[i];
      const abs = Math.abs(s);
      if (abs > peak) peak = abs;
      if (abs > 0.008) {
        sumSq += s * s;
        activeCount += 1;
        if (firstActive < 0 || i < firstActive) firstActive = i;
        if (i > lastActive) lastActive = i;
      }
    }
  }

  if (activeCount < 64 || peak < 0.002) return null;
  const bounds = firstActive >= 0 && lastActive > firstActive
    ? { startSec: firstActive / buffer.sampleRate, endSec: (lastActive + 1) / buffer.sampleRate }
    : null;

  const activeRms = Math.sqrt(sumSq / activeCount);
  // Target steady conversational RMS (~ -15.5 dBFS = 0.168)
  const targetRms = 0.168;
  const gain = Math.max(0.32, Math.min(3.4, targetRms / Math.max(activeRms, 0.005)));
  const ceiling = 0.88;
  const fadeSamples = Math.min(Math.floor(buffer.sampleRate * 0.008), Math.floor(len / 4));

  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < len; i++) {
      let v = data[i] * gain;
      // Smooth tanh soft-limiter above 0.72 so loud transients never clip or jump
      const abs = Math.abs(v);
      if (abs > 0.72) {
        v = Math.sign(v) * (0.72 + (ceiling - 0.72) * Math.tanh((abs - 0.72) / (ceiling - 0.72)));
      }
      if (i < fadeSamples) {
        v *= i / fadeSamples;
      } else if (i >= len - fadeSamples) {
        v *= (len - 1 - i) / fadeSamples;
      }
      data[i] = v;
    }
  }
  return bounds;
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const clean = base64.replace(/^data:[^;]+;base64,/, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function playNormalizedArrayBuffer(
  arrayBuffer: ArrayBuffer,
  mimeType = 'audio/wav',
  shouldContinue?: () => boolean
): Promise<boolean> {
  if (shouldContinue && !shouldContinue()) return false;
  stopSteadyVoice();
  const myToken = activePlayToken;

  const ctx = ensureVoiceBus();
  if (ctx && sharedHighPass) {
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (myToken !== activePlayToken || (shouldContinue && !shouldContinue())) return false;

      // Copy buffer because decodeAudioData detaches the passed ArrayBuffer
      const cloned = arrayBuffer.slice(0);
      const decoded = await ctx.decodeAudioData(cloned);
      if (myToken !== activePlayToken || (shouldContinue && !shouldContinue())) return false;

      const speechBounds = normalizeDecodedBufferInPlace(decoded);

      return await new Promise<boolean>((resolve) => {
        if (myToken !== activePlayToken || (shouldContinue && !shouldContinue())) {
          resolve(false);
          return;
        }
        const source = ctx.createBufferSource();
        source.buffer = decoded;
        source.playbackRate.value = 1.0;

        const env = ctx.createGain();
        env.gain.setValueAtTime(1.0, ctx.currentTime);

        source.connect(env);
        env.connect(sharedHighPass!);

        activeSource = source;
        activeEnvelope = env;
        activeSpeechText = pendingSpeechText;
        pendingSpeechText = '';
        activeStartedAtCtx = ctx.currentTime;
        activeDurationSec = decoded.duration;
        activeSpeechStartSec = speechBounds?.startSec ?? 0;
        activeSpeechEndSec = speechBounds?.endSec ?? decoded.duration;

        let settled = false;
        const done = (ok: boolean) => {
          if (settled) return;
          settled = true;
          if (activeSource === source) {
            activeSource = null;
            activeEnvelope = null;
            activeSpeechText = '';
            activeDurationSec = 0;
            activeSpeechStartSec = 0;
            activeSpeechEndSec = 0;
          }
          try {
            source.disconnect();
            env.disconnect();
          } catch {
            // ignore
          }
          resolve(ok);
        };

        source.onended = () => done(true);
        try {
          source.start(0);
        } catch {
          done(false);
        }
      });
    } catch {
      // Fall through to Blob HTMLAudio fallback if WebAudio decode fails
    }
  }

  // Safe Blob-URL HTMLAudioElement fallback (still locked at volume 0.85, playbackRate 1.0)
  if (myToken !== activePlayToken || (shouldContinue && !shouldContinue())) return false;
  try {
    const blob = new Blob([arrayBuffer], { type: mimeType });
    const objectUrl = URL.createObjectURL(blob);
    const audio = new Audio(objectUrl);
    audio.volume = 0.85;
    audio.playbackRate = 1.0;
    activeHtmlAudio = audio;
    activeHtmlLipSync = attachLipSyncToMediaElement(audio);
    activeSpeechText = pendingSpeechText;
    pendingSpeechText = '';

    return await new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (activeHtmlAudio === audio) {
          activeHtmlAudio = null;
          activeHtmlLipSync?.reset();
          activeHtmlLipSync = null;
          activeSpeechText = '';
        }
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // ignore
        }
        resolve(ok);
      };
      audio.onended = () => done(true);
      audio.onerror = () => done(false);
      audio.play().catch(() => done(false));
    });
  } catch {
    return false;
  }
}

export async function playNormalizedBase64Audio(
  base64Audio: string,
  mimeType = 'audio/wav',
  shouldContinue?: () => boolean
): Promise<boolean> {
  try {
    const ab = base64ToArrayBuffer(base64Audio);
    return await playNormalizedArrayBuffer(ab, mimeType, shouldContinue);
  } catch {
    return false;
  }
}
