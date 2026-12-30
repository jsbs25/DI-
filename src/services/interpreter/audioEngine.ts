/**
 * ONE INTERPRETER — Ultra-Low-Latency, High-Accuracy Real-Time Audio Engine
 *
 * Key production upgrades:
 *  1) Broadcast Speech DSP Front-End (<0.2ms group delay):
 *     - 85Hz high-pass (cuts AC hum / rumble / breath pops)
 *     - 3kHz vocal presence shelf (+2.8dB consonant intelligibility boost for ASR accuracy)
 *     - 7.2kHz anti-aliasing low-pass before 16kHz PCM
 *     - Soft broadcast DynamicsCompressor (lifts quiet/distant speech, eliminates digital clipping)
 *  2) Off-Main-Thread AudioWorklet (20ms / 320-sample 16kHz PCM16 frames, graceful fallback to ScriptProcessor(512))
 *  3) Zero-Overhead Binary WebSocket Framing (Both Directions):
 *     - Uplink:   [0x01=AUTO | 0x02=A | 0x03=B][raw Int16 PCM16 LE @ 16kHz]
 *     - Downlink: [0x10=ChA PCM24k | 0x11=ChB PCM24k][raw Int16 PCM24k LE]
 *  4) Client-Side 400ms Pre-Roll Ring Buffer (zero dropped first syllables during WS handshake/reconnect)
 *  5) Smart Opposite-Channel Echo Guard (prevents speaker output from self-triggering the opposite channel)
 *  6) 4ms Interactive Playback Cushion + Click-Free Micro-Fade + 20s Keepalive Ping + Full BCP-47 Speech Hint
 */
import {
  AdaptiveQuietSpeechController,
  buildAdaptiveQuietSpeechDspChain,
  type AcousticTelemetry,
} from '../audio/adaptiveSpeechFrontEnd.ts';
import type {
  AudioControlState,
  EngineRolloutMode,
  InterpreterGlossaryEntry,
  InterpreterRecording,
  InterpreterTone,
  InterpreterSegment,
  LivePartialState,
  PipelineVersion,
  ResolvedTranslationRoute,
} from './types';
import { resolveSpeculativePreviewDelay } from './speculativePreview.ts';
import { AdaptiveNoiseGate, computePcm16Zcr, type AudioGateState } from './adaptiveNoiseGate.ts';
import { getOrCreateGuestId } from '../../utils/guestId.ts';
import {
  claimClientFirstVisibleTranslationLatencyMs,
  clearClientSpeechStart,
  createClientLiveLatencyTracker,
  markClientSpeechStart,
} from './liveTranslationLatency.ts';
import { buildInterpreterMicrophoneConstraints, shouldMuteMicrophoneDuringPlayback } from './audioCapturePolicy.ts';
import { pickBestBrowserVoice, resolveBcp47VoiceLang } from './realtimeTtsQueue.ts';
import { normalizeChineseText } from '../../utils/simplifiedChinese.ts';
import { apiUrl, wsUrl } from '../../apiBase.ts';

export interface InterpreterCaptureStatus {
  state: 'requesting' | 'capturing' | 'muted' | 'ended' | 'error';
  detail?: string;
  sampleRate?: number;
}

function describeMicrophoneError(error: unknown): string {
  const err = error as { name?: string; message?: string };
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return '麦克风权限未开放。请在浏览器网站设置中允许麦克风，然后重新开始。';
    case 'NotFoundError':
      return '没有检测到可用的麦克风。请连接或启用麦克风设备。';
    case 'NotReadableError':
    case 'AbortError':
      return '麦克风暂时无法读取，可能正被其他应用占用。请关闭占用麦克风的应用后重试。';
    case 'OverconstrainedError':
      return '所选麦克风不可用。请在语音设置中改用系统默认麦克风。';
    default:
      return String(err?.message || '无法启动麦克风。请检查浏览器权限和输入设备。');
  }
}

export async function requestInterpreterMicStream(deviceId = ''): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('当前浏览器无法访问麦克风。请使用 HTTPS 页面并允许麦克风权限。');
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(buildInterpreterMicrophoneConstraints(deviceId));
  } catch (firstError) {
    if (deviceId) throw new Error(describeMicrophoneError(firstError));
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (fallbackError) {
      throw new Error(describeMicrophoneError(fallbackError || firstError));
    }
  }
  const audioTracks = stream.getAudioTracks();
  if (!audioTracks.length || audioTracks.every(track => track.readyState !== 'live')) {
    for (const track of stream.getTracks()) track.stop();
    throw new Error('浏览器已返回麦克风流，但没有可用的实时音轨。请检查输入设备。');
  }
  return stream;
}

export function supportsSystemAudioCapture(): boolean {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) return false;
  const ua = navigator.userAgent || '';
  if (/iP(hone|ad|od)|Android|Mobile/i.test(ua)) return false;
  return true;
}

export async function requestInterpreterSystemAudioStream(
  fallbackDeviceId = '',
): Promise<{ stream: MediaStream; usedSource: 'system' | 'mic'; notice?: string }> {
  if (!supportsSystemAudioCapture()) {
    const mic = await requestInterpreterMicStream(fallbackDeviceId);
    return {
      stream: mic,
      usedSource: 'mic',
      notice: '当前设备或浏览器暂不支持直接采集系统声音，已自动切换为麦克风收音。',
    };
  }
  let displayStream: MediaStream;
  try {
    displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      } as MediaTrackConstraints,
    });
  } catch (err: any) {
    if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') {
      throw new Error('已取消系统声音共享。如需录制网课或会议声音，请在弹窗中选择标签页并勾选「分享音频」。');
    }
    const mic = await requestInterpreterMicStream(fallbackDeviceId);
    return {
      stream: mic,
      usedSource: 'mic',
      notice: '系统声音采集不可用，已自动回退为麦克风收音。',
    };
  }
  const audioTracks = displayStream.getAudioTracks().filter((t) => t.readyState === 'live');
  if (!audioTracks.length) {
    for (const t of displayStream.getTracks()) t.stop();
    throw new Error('未检测到系统音轨。请在共享弹窗中勾选「分享标签页音频 / 分享系统音频」后重试。');
  }
  // Release unneeded video track cleanly while keeping live system audio track
  for (const vt of displayStream.getVideoTracks()) {
    try {
      vt.stop();
    } catch {}
  }
  return {
    stream: new MediaStream(audioTracks),
    usedSource: 'system',
  };
}

const BIN_UP_AUTO = 0x01;
const BIN_UP_A = 0x02;
const BIN_UP_B = 0x03;
const BIN_V2_UP_AUTO = 0x21;
const BIN_V2_UP_A = 0x22;
const BIN_V2_UP_B = 0x23;
const BIN_DOWN_A_PCM24K = 0x10;
const BIN_DOWN_B_PCM24K = 0x11;
const HEADPHONE_DEVICE_RE = /headphone|headset|earbud|earphone|airpods|earpods|buds|pods|bluetooth|hands-free|handsfree|bose|sony wh|sony wf|jabra|beats|sennheiser|shokz|耳机|蓝牙/i;
const SPEAKER_POST_PLAYBACK_TAIL_MS = 650;

const BCP47_MAP: Record<string, string> = {
  zh: 'zh-CN',
  'zh-tw': 'zh-TW',
  yue: 'zh-HK',
  en: 'en-US',
  ar: 'ar-SA',
  ja: 'ja-JP',
  ko: 'ko-KR',
  fr: 'fr-FR',
  es: 'es-ES',
  de: 'de-DE',
  ru: 'ru-RU',
  pt: 'pt-BR',
  it: 'it-IT',
  hi: 'hi-IN',
  ur: 'ur-PK',
  tr: 'tr-TR',
  vi: 'vi-VN',
  th: 'th-TH',
  id: 'id-ID',
  ms: 'ms-MY',
  nl: 'nl-NL',
  pl: 'pl-PL',
  uk: 'uk-UA',
  el: 'el-GR',
  he: 'he-IL',
  fa: 'fa-IR',
  bn: 'bn-BD',
  ta: 'ta-IN',
  te: 'te-IN',
  sv: 'sv-SE',
  no: 'nb-NO',
  da: 'da-DK',
  fi: 'fi-FI',
  cs: 'cs-CZ',
  hu: 'hu-HU',
  ro: 'ro-RO',
  sk: 'sk-SK',
  bg: 'bg-BG',
  hr: 'hr-HR',
  sr: 'sr-RS',
  fil: 'fil-PH',
  tl: 'fil-PH',
  sw: 'sw-KE',
  kk: 'kk-KZ',
  uz: 'uz-UZ',
};

const PCM16_WORKLET_CODE = `
class OnePcm16CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.frameSize = 320; // 20ms @ 16kHz
    this.outBuf = new Int16Array(this.frameSize);
    this.outIdx = 0;
    this.srcFrac = 0;
    this.prevSample = 0;
    this.hasPrev = false;
    this.rmsSum = 0;
    this.rmsCount = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) return true;
    const ch = input[0];
    const inRate = sampleRate;

    if (inRate === this.targetRate) {
      for (let i = 0; i < ch.length; i++) {
        const s = ch[i];
        this.rmsSum += s * s;
        this.rmsCount++;
        const clamped = s > 1 ? 1 : s < -1 ? -1 : s;
        this.outBuf[this.outIdx++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
        if (this.outIdx >= this.frameSize) {
          this.flush();
        }
      }
    } else {
      const step = inRate / this.targetRate;
      let pos = this.srcFrac;
      const len = ch.length;
      while (pos < len) {
        let s;
        if (pos < 0) {
          const frac = pos + 1;
          s = this.prevSample + (ch[0] - this.prevSample) * frac;
        } else {
          const idx = Math.floor(pos);
          const frac = pos - idx;
          if (idx + 1 < len) {
            s = ch[idx] + (ch[idx + 1] - ch[idx]) * frac;
          } else {
            break;
          }
        }
        this.rmsSum += s * s;
        this.rmsCount++;
        const clamped = s > 1 ? 1 : s < -1 ? -1 : s;
        this.outBuf[this.outIdx++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
        if (this.outIdx >= this.frameSize) {
          this.flush();
        }
        pos += step;
      }
      this.prevSample = ch[len - 1];
      this.hasPrev = true;
      this.srcFrac = pos - len;
    }
    return true;
  }

  flush() {
    const copy = this.outBuf;
    const rms = this.rmsCount > 0 ? Math.sqrt(this.rmsSum / this.rmsCount) : 0;
    this.outBuf = new Int16Array(this.frameSize);
    this.outIdx = 0;
    this.rmsSum = 0;
    this.rmsCount = 0;
    this.port.postMessage({ pcm: copy.buffer, rms }, [copy.buffer]);
  }
}
registerProcessor('one-pcm16-capture', OnePcm16CaptureProcessor);
`;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToInt16(b64: string): Int16Array {
  const bin = atob(b64);
  const evenLen = bin.length - (bin.length % 2);
  if (evenLen <= 0) return new Int16Array(0);
  const bytes = new Uint8Array(evenLen);
  for (let i = 0; i < evenLen; i++) bytes[i] = bin.charCodeAt(i);
  return new Int16Array(bytes.buffer);
}

function downsampleLinearTo16kPcm16(input: Float32Array, inputSampleRate: number): Int16Array {
  if (inputSampleRate === 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputSampleRate / 16000;
  const newLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(newLen);
  const maxIdx = input.length - 1;
  for (let i = 0; i < newLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const nextIdx = idx < maxIdx ? idx + 1 : maxIdx;
    const frac = pos - idx;
    const s = Math.max(-1, Math.min(1, input[idx] + (input[nextIdx] - input[idx]) * frac));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string | undefined> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {}
  return undefined;
}

export function buildWsUrl(wsPath = '/ws/interpreter'): string {
  // 2026-12-13 游客临时档案：WS 带游客 ID，与 REST 同科目，录音才能保存（3 天清空）。
  let guestQuery = '';
  try {
    const guestId = getOrCreateGuestId();
    if (guestId) guestQuery = `?guestId=${encodeURIComponent(guestId)}`;
  } catch {}
  return `${wsUrl(wsPath)}${guestQuery}`;
}

export interface InterpreterEngineCallbacks {
  onStatusChange: (status: 'idle' | 'connecting' | 'live' | 'reconnecting' | 'error' | 'text-only', detail?: string) => void;
  onRouteResolved: (route: Partial<ResolvedTranslationRoute> & { providerLabel: string; isFallback: boolean; fallbackReason?: string }) => void;
  onPartial: (partial: LivePartialState) => void;
  onSegmentFinalized: (segment: InterpreterSegment, meta?: { sequenceNumber?: number; version?: number; isRevision?: boolean }) => void;
  onAudioLevel: (level: number) => void;
  onAcousticTelemetry?: (telemetry: AcousticTelemetry) => void;
  onCaptureStatus?: (status: InterpreterCaptureStatus) => void;
  onLatencyMetric: (metric: string, latencyMs: number) => void;
  onError: (message: string) => void;
  onTranslatedSpeechActive?: (active: boolean) => void;
  onOutputModeChange?: (mode: 'speaker' | 'headphones') => void;
  /** Fired whenever live streaming neural audio arrives for a channel/segment (prevents duplicate fallback TTS). */
  onStreamAudioReceived?: (info: { channel: 'A' | 'B'; segmentId?: string }) => void;
  /** Fired when browser connectivity transitions offline/online during an active session. */
  onOfflineChange?: (offline: boolean) => void;
  /** Fired whenever WebSocket ping/pong round-trip latency is measured. */
  onRttMeasured?: (rttMs: number) => void;
  onSegmentCancelled?: (segmentId: string) => void;
  onAudioStateChange?: (state: AudioGateState) => void;
  /** 声纹识别切换说话人时触发（2026-12-12 追加） */
  onSpeakerChanged?: (info: { channel: 'A' | 'B'; speakerId: string; speakerLabel: string; confidence: number }) => void;
  /** F2：服务端无语音 Key、通道降级为纯文本翻译模式时触发（不再假装已连接） */
  onTextOnlyMode?: (info: { channel: 'A' | 'B'; providerLabel: string; fallbackReason?: string }) => void;
  /** A4：链路/模型状态明示（legacy/live-shadow/live-new + ASR/TTS 提供方） */
  onPipelineStatus?: (info: {
    channel: 'A' | 'B';
    pipeline: string;
    asrProvider?: string;
    asrLocality?: string;
    ttsProvider?: string;
    ttsAvailability?: string;
    modelStatus?: string;
  }) => void;
  /** A4：服务端健康快照（session.health，含丢帧数） */
  onHealth?: (health: {
    channel: 'A' | 'B';
    status: string;
    message: string;
    droppedFrames: number;
    echoGatedFrames?: number;
    playingSegmentId?: string | null;
  }) => void;
  /** A4：定稿后学习卡片（session.learning_card） */
  onLearningCard?: (card: any) => void;
  /** A4/C7：上行背压丢帧计数（不再静默丢） */
  onUplinkDropped?: (totalDropped: number) => void;
  /** 智能静默保活状态变更：true = 静默待机防幻听，false = 正常拾音中 */
  onStandbyStateChange?: (standby: boolean) => void;
  /** 跨设备扫码同传室在线人数与模式变更 */
  onCompanionPresence?: (info: {
    roomMode: 'pair_bidirectional' | 'broadcast_multilingual';
    guestCount: number;
    languages?: string[];
  }) => void;
}

export class InterpreterAudioEngine {
  private callbacks: InterpreterEngineCallbacks;
  private audioControls: AudioControlState;

  private micStream: MediaStream | null = null;
  private micTrack: MediaStreamTrack | null = null;
  private captureCtx: AudioContext | null = null;
  private captureFrameObserved = false;
  private captureFrameWaiter: { timer: ReturnType<typeof setTimeout>; resolve: () => void; reject: (error: Error) => void } | null = null;
  private lastAudioLevelReportAt = 0;
  private captureNode: AudioNode | null = null;
  private workletBlobUrl: string | null = null;
  private dspNodes: AudioNode[] = [];
  private adaptiveGainNode: GainNode | null = null;
  private quietSpeechController = new AdaptiveQuietSpeechController();

  private playbackCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private nextStartTime = 0;
  private activePlaybackSources = new Set<AudioBufferSourceNode>();
  private activeEncodedAudio: { el: HTMLAudioElement; url: string } | null = null;
  private encodedAudioQueue: Array<{ b64: string; mimeType: string; segmentId?: string; channel?: 'A' | 'B' }> = [];
  private isDrainingEncodedQueue = false;
  private isPlayingTranslated = false;

  // Smart speaker-bleed echo guard state
  private lastPlayedChannel: 'A' | 'B' | null = null;
  private lastPlayedUntil = 0;
  private noiseFloorRms = 0.006;
  private noiseGate = new AdaptiveNoiseGate();
  private hardwareOutputMode: 'speaker' | 'headphones' = 'speaker';
  private audioOutputMode: 'speaker' | 'headphones' = 'speaker';
  private audioGateState: AudioGateState = 'LISTENING';
  /** Browser-monotonic speech-onset → first translated-text receive measurements. */
  private clientLiveLatency = createClientLiveLatencyTracker();
  private deviceChangeHandler: (() => void) | null = null;
  private visibilityChangeHandler: (() => void) | null = null;
  private onlineHandler: (() => void) | null = null;
  private offlineHandler: (() => void) | null = null;
  private pingSentAtMs = 0;
  private pongWatchdogTimer: ReturnType<typeof setTimeout> | null = null;

  // Smart Silence Keepalive state: prevents silence hallucinations & freezes while keeping 0ms wake + 280ms pre-roll
  private lastSpeechEnergyAt = 0;
  private captureStartedAt = 0;
  private silenceStandbyActive = false;
  private lastStandbyKeepaliveFrameAt = 0;
  private silencePreRollFrames: Array<{ pcm: Uint8Array; rms: number }> = [];

  // Dual-bounded client-side pre-roll ring buffer (size <= 25 frames AND TTL <= 1200ms; purged <= 350ms on reconnect)
  private preRollQueue: Array<{ frame: Uint8Array<ArrayBuffer>; capturedAtMs: number }> = [];

  // WebSocket transport (/ws/interpreter)
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempt = 0;
  private intentionalStop = false;
  private capturePaused = false;

  // OpenAI WebRTC transport (gpt-realtime-translate)
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private remoteAudioEl: HTMLAudioElement | null = null;
  private webrtcPartials = { src: '', tgt: '', segId: '' };

  // Active session routing ('AUTO' broadcasts to both A & B simultaneously for hands-free bidirectional interpretation)
  private sessionId: string | null = null;
  private activeChannel: 'A' | 'B' | 'AUTO' = 'AUTO';
  private channelTargets: Record<'A' | 'B', { sourceLanguage: string; targetLanguage: string; speakerId: string; speakerLabel: string }> = {
    A: { sourceLanguage: 'auto', targetLanguage: 'en', speakerId: 'spk_a', speakerLabel: 'Me' },
    B: { sourceLanguage: 'auto', targetLanguage: 'zh', speakerId: 'spk_b', speakerLabel: 'Participant B' },
  };
  private preferProvider: 'auto' | 'openai' | 'gemini' | 'fallback' = 'auto';
  private pipelineVersion: PipelineVersion = 'v2';
  private engineMode: EngineRolloutMode = 'shadow';
  private translationTone: InterpreterTone = 'natural';
  private translationGlossary: InterpreterGlossaryEntry[] = [];
  private translationContextSummary = '';
  private classroomTopic = '';
  private uplinkSeq = 0;
  private sessionStartMs = 0;
  private isBidirectional = true;

  // Hybrid speculative subtitle accelerator (~140-220ms streaming captions while Gemini Live synthesizes voice)
  private speechRec: any = null;
  private speechRecLang = '';
  private speechRecResultOffset = 0;
  private speechRecLatestResultCount = 0;
  private speculativeTimer: ReturnType<typeof setTimeout> | null = null;
  private speechEndFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private instantTurboMode = true;
  private lastSpeculativeText = '';
  private lastSpeculativeSentText = '';
  private lastSpeculativeSentAt = 0;
  private lastTurboCommittedText = '';
  private lastTurboCommittedAt = 0;
  private lastAuthoritativeDeltaAt = 0;

  // F2：已降级为纯文本模式的通道（服务端无语音 Key）——这些通道不再上行音频。
  private textOnlyChannels = new Set<'A' | 'B'>();

  // Dual-bounded uplink queue (max 30 frames AND max 1200ms age) so stale audio is never replayed after congestion
  private uplinkQueue: Array<{ frame: Uint8Array<ArrayBuffer>; capturedAtMs: number }> = [];
  private uplinkDroppedTotal = 0;
  private lastUplinkDropNotifyAt = 0;

  constructor(callbacks: InterpreterEngineCallbacks, initialControls: AudioControlState) {
    this.callbacks = callbacks;
    this.audioControls = { ...initialControls };
  }

  public setInstantTurboMode(enabled: boolean) {
    this.instantTurboMode = Boolean(enabled);
  }

  public updateTranslationPreferences(prefs: {
    tone?: InterpreterTone;
    glossary?: InterpreterGlossaryEntry[];
    contextSummary?: string;
    classroomTopic?: string;
    engineMode?: EngineRolloutMode;
  }) {
    if (prefs.tone) this.translationTone = prefs.tone;
    if (Array.isArray(prefs.glossary)) this.translationGlossary = prefs.glossary;
    if (typeof prefs.contextSummary === 'string') this.translationContextSummary = prefs.contextSummary.slice(0, 500);
    if (typeof prefs.classroomTopic === 'string') this.classroomTopic = prefs.classroomTopic.slice(0, 200);
    if (prefs.engineMode) this.engineMode = prefs.engineMode;
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.sessionId) {
      try {
        this.ws.send(
          JSON.stringify({
            type: 'session.update',
            sessionId: this.sessionId,
            channel: 'A',
            tone: this.translationTone,
            glossary: this.translationGlossary,
            contextSummary: this.translationContextSummary,
            classroomTopic: this.classroomTopic,
            engineMode: this.engineMode,
          }),
        );
      } catch {}
    }
  }

  public updateAudioControls(next: AudioControlState) {
    this.audioControls = { ...next };
    this.noiseGate.configure({
      noisyRoomMode: Boolean(next.noisyRoomMode),
      bargeInEnabled: next.earbudMode ? true : next.bargeInEnabled !== false,
    });
    this.quietSpeechController.setNoisyRoomMode(Boolean(next.noisyRoomMode));
    const effectiveMode: 'speaker' | 'headphones' = next.earbudMode ? 'headphones' : this.hardwareOutputMode;
    if (effectiveMode !== this.audioOutputMode) {
      this.audioOutputMode = effectiveMode;
      this.callbacks.onOutputModeChange?.(effectiveMode);
    }
    void this.refreshAudioOutputMode();
    const effectiveVol = next.muted || !next.autoPlay ? 0 : next.translatedVolume;
    if (this.gainNode && this.playbackCtx) {
      this.gainNode.gain.setTargetAtTime(effectiveVol, this.playbackCtx.currentTime, 0.03);
    }
    if (this.remoteAudioEl) {
      this.remoteAudioEl.volume = effectiveVol;
      this.remoteAudioEl.muted = next.muted || !next.autoPlay;
      if (next.outputDeviceId && typeof (this.remoteAudioEl as any).setSinkId === 'function') {
        void (this.remoteAudioEl as any).setSinkId(next.outputDeviceId).catch(() => {});
      }
    }
    if (this.playbackCtx && next.outputDeviceId && typeof (this.playbackCtx as any).setSinkId === 'function') {
      void (this.playbackCtx as any).setSinkId(next.outputDeviceId).catch(() => {});
    }
  }

  public setActiveChannel(channel: 'A' | 'B' | 'AUTO') {
    this.activeChannel = channel;
    this.syncSpeculativeSpeechLang();
  }

  /** Call synchronously inside the user gesture to unlock playback and capture contexts. */
  public unlockAudio() {
    this.ensurePlaybackContext();
    const capture = this.ensureCaptureContext();
    if (capture.state === 'suspended') void capture.resume().catch(() => {});
  }

  public updateChannelConfig(
    channel: 'A' | 'B',
    cfg: { sourceLanguage: string; targetLanguage: string; speakerId: string; speakerLabel: string },
  ) {
    this.channelTargets[channel] = { ...cfg };
    this.syncSpeculativeSpeechLang();
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.sessionId) {
      this.ws.send(
        JSON.stringify({
          type: 'session.update',
          sessionId: this.sessionId,
          channel,
          sourceLanguage: cfg.sourceLanguage,
          targetLanguage: cfg.targetLanguage,
          speakerId: cfg.speakerId,
          speakerLabel: cfg.speakerLabel,
          binaryAudio: true,
        }),
      );
    }
  }

  public isPaused(): boolean {
    return this.capturePaused;
  }

  public setPaused(paused: boolean) {
    if (this.capturePaused === paused) return;
    this.capturePaused = paused;
    if (this.micTrack && this.micTrack.readyState === 'live') {
      try {
        this.micTrack.enabled = !paused;
      } catch {}
    }
    if (paused) {
      this.stopPlayback();
      this.stopSpeculativeSpeechHint();
      this.callbacks.onAudioLevel(0);
      this.callbacks.onCaptureStatus?.({ state: 'muted', detail: '录音已暂停' });
    } else {
      this.startSpeculativeSpeechHint();
      this.callbacks.onCaptureStatus?.({
        state: 'capturing',
        detail: this.micTrack?.label || '正在收音',
        sampleRate: this.captureCtx?.sampleRate,
      });
    }
  }

  public getMicStream(): MediaStream | null {
    return this.micStream;
  }

  private resolveSpeechRecLocale(): string {
    const dir: 'A' | 'B' = this.activeChannel === 'B' ? 'B' : 'A';
    const src = (this.channelTargets[dir]?.sourceLanguage || 'zh').toLowerCase();
    if (BCP47_MAP[src]) return BCP47_MAP[src];
    const base = src.split('-')[0];
    if (BCP47_MAP[base]) return BCP47_MAP[base];
    return src && src !== 'auto' ? src : 'zh-CN';
  }

  private syncSpeculativeSpeechLang() {
    if (!this.speechRec || this.intentionalStop) return;
    const desired = this.resolveSpeechRecLocale();
    if (desired !== this.speechRecLang) {
      this.stopSpeculativeSpeechHint();
      this.startSpeculativeSpeechHint();
    }
  }

  public getAudioOutputMode(): 'speaker' | 'headphones' {
    return this.audioControls.earbudMode ? 'headphones' : this.audioOutputMode;
  }

  public getHardwareOutputMode(): 'speaker' | 'headphones' {
    return this.hardwareOutputMode;
  }

  public static async listAudioDevices(): Promise<{
    inputs: Array<{ deviceId: string; label: string }>;
    outputs: Array<{ deviceId: string; label: string; isHeadphones: boolean }>;
  }> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return { inputs: [], outputs: [] };
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `麦克风 ${idx + 1}`,
        }));
      const outputs = devices
        .filter((d) => d.kind === 'audiooutput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || (d.deviceId === 'default' ? '系统默认输出' : `音频输出 ${idx + 1}`),
          isHeadphones: HEADPHONE_DEVICE_RE.test(d.label || ''),
        }));
      return { inputs, outputs };
    } catch {
      return { inputs: [], outputs: [] };
    }
  }

  /**
   * Automatically detects whether audio output is going to external headphones/Bluetooth headset
   * (enabling full-duplex barge-in) vs device loudspeaker (enabling strict half-duplex anti-echo mute).
   */
  public async refreshAudioOutputMode(): Promise<'speaker' | 'headphones'> {
    let detected: 'speaker' | 'headphones' = 'speaker';
    try {
      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const outputs = devices.filter((d) => d.kind === 'audiooutput');
        const chosenId = this.audioControls.outputDeviceId;
        if (chosenId) {
          const chosen = outputs.find((d) => d.deviceId === chosenId);
          if (chosen && HEADPHONE_DEVICE_RE.test(chosen.label || '')) {
            detected = 'headphones';
          }
        } else {
          // Check default/communications output first, then any connected headset label
          const defOut = outputs.find((d) => d.deviceId === 'default' || d.deviceId === 'communications');
          if (defOut && HEADPHONE_DEVICE_RE.test(defOut.label || '')) {
            detected = 'headphones';
          } else if (!defOut && outputs.some((d) => HEADPHONE_DEVICE_RE.test(d.label || ''))) {
            detected = 'headphones';
          }
        }
      }
    } catch {}
    this.hardwareOutputMode = detected;
    const effectiveMode: 'speaker' | 'headphones' = this.audioControls.earbudMode ? 'headphones' : detected;
    if (effectiveMode !== this.audioOutputMode) {
      this.audioOutputMode = effectiveMode;
      this.callbacks.onOutputModeChange?.(effectiveMode);
    }
    return effectiveMode;
  }

  private bindDeviceChangeWatcher() {
    if (!this.deviceChangeHandler && typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
      this.deviceChangeHandler = () => {
        void this.refreshAudioOutputMode();
      };
      navigator.mediaDevices.addEventListener('devicechange', this.deviceChangeHandler);
      void this.refreshAudioOutputMode();
    }
    if (!this.visibilityChangeHandler && typeof document !== 'undefined') {
      this.visibilityChangeHandler = () => {
        if (document.visibilityState === 'visible' && !this.intentionalStop && !this.capturePaused) {
          if (this.captureCtx && this.captureCtx.state === 'suspended') {
            void this.captureCtx.resume().catch(() => {});
          }
          if (this.playbackCtx && this.playbackCtx.state === 'suspended') {
            void this.playbackCtx.resume().catch(() => {});
          }
        }
      };
      document.addEventListener('visibilitychange', this.visibilityChangeHandler);
    }
    if (!this.onlineHandler && typeof window !== 'undefined') {
      this.onlineHandler = () => {
        this.callbacks.onOfflineChange?.(false);
        if (!this.intentionalStop && (!this.ws || this.ws.readyState !== WebSocket.OPEN)) {
          this.reconnectAttempt = 0;
          if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
          }
          this.scheduleReconnect(this.isBidirectional);
        }
      };
      this.offlineHandler = () => {
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
        this.callbacks.onOfflineChange?.(true);
      };
      window.addEventListener('online', this.onlineHandler);
      window.addEventListener('offline', this.offlineHandler);
    }
  }

  private unbindDeviceChangeWatcher() {
    if (this.deviceChangeHandler && typeof navigator !== 'undefined' && navigator.mediaDevices?.removeEventListener) {
      navigator.mediaDevices.removeEventListener('devicechange', this.deviceChangeHandler);
    }
    this.deviceChangeHandler = null;
    if (this.visibilityChangeHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityChangeHandler);
    }
    this.visibilityChangeHandler = null;
    if (this.onlineHandler && typeof window !== 'undefined') {
      window.removeEventListener('online', this.onlineHandler);
    }
    if (this.offlineHandler && typeof window !== 'undefined') {
      window.removeEventListener('offline', this.offlineHandler);
    }
    this.onlineHandler = null;
    this.offlineHandler = null;
  }

  private ensureCaptureContext(): AudioContext {
    if (!this.captureCtx) {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) throw new Error('当前浏览器不支持 Web Audio，无法启动实时麦克风采集。');
      try {
        this.captureCtx = new Ctx({ sampleRate: 16000, latencyHint: 'interactive' });
      } catch {
        this.captureCtx = new Ctx({ latencyHint: 'interactive' });
      }
      const ctxRef = this.captureCtx;
      ctxRef.addEventListener('statechange', () => {
        if (
          this.captureCtx === ctxRef &&
          ctxRef.state === 'suspended' &&
          !this.intentionalStop &&
          !this.capturePaused
        ) {
          void ctxRef.resume().catch(() => {});
        }
      });
    }
    return this.captureCtx;
  }

  private ensurePlaybackContext() {
    if (!this.playbackCtx) {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      try {
        this.playbackCtx = new Ctx({ sampleRate: 24000, latencyHint: 'interactive' });
      } catch {
        this.playbackCtx = new Ctx({ sampleRate: 24000 });
      }
      const pCtx = this.playbackCtx;
      pCtx.addEventListener('statechange', () => {
        if (this.playbackCtx === pCtx && pCtx.state === 'suspended' && !this.intentionalStop) {
          void pCtx.resume().catch(() => {});
        }
      });
      this.gainNode = this.playbackCtx.createGain();
      this.gainNode.gain.value =
        this.audioControls.muted || !this.audioControls.autoPlay ? 0 : this.audioControls.translatedVolume;
      this.gainNode.connect(this.playbackCtx.destination);
      if (this.audioControls.outputDeviceId && typeof (this.playbackCtx as any).setSinkId === 'function') {
        void (this.playbackCtx as any).setSinkId(this.audioControls.outputDeviceId).catch(() => {});
      }
    }
    if (this.playbackCtx.state === 'suspended') {
      void this.playbackCtx.resume().catch(() => {});
    }
  }

  public playPcm16Int16(int16: Int16Array, sampleRate = 24000, channel: 'A' | 'B' = 'A') {
    if (this.audioControls.muted || !this.audioControls.autoPlay) return;
    if (!int16.length) return;
    this.ensurePlaybackContext();
    if (!this.playbackCtx || !this.gainNode) return;

    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768;

    const now = this.playbackCtx.currentTime;
    // Steady 65ms jitter cushion eliminates mobile/Wi-Fi micro-stutters and clicks;
    // NEVER reset nextStartTime back onto 'now' when queue grows — smoothly pace rate instead!
    const isFreshBurst = this.nextStartTime < now + 0.005;
    if (isFreshBurst) {
      const fadeInSamples = Math.min(Math.round(sampleRate * 0.006), Math.floor(float32.length / 4));
      for (let i = 0; i < fadeInSamples; i++) {
        float32[i] *= i / Math.max(1, fadeInSamples);
      }
      this.nextStartTime = now + 0.065;
    }

    const queuedSec = Math.max(0, this.nextStartTime - now);
    const baseRate = Math.min(1.25, Math.max(0.85, this.audioControls.playbackRate || 1));
    // Gentle adaptive catch-up pacing during continuous speech (zero clipping, zero overlap!)
    const catchupMultiplier =
      queuedSec >= 5.5 ? 1.16 : queuedSec >= 3.5 ? 1.11 : queuedSec >= 1.8 ? 1.05 : 1.0;
    const effectiveRate = Math.min(1.25, baseRate * catchupMultiplier);

    const buffer = this.playbackCtx.createBuffer(1, float32.length, sampleRate);
    buffer.getChannelData(0).set(float32);

    const src = this.playbackCtx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = effectiveRate;

    // Headphone Stereo Split: pan Channel A (Partner->Me) to Left ear (-0.82), Channel B (Me->Partner) to Right ear (+0.82)
    const shouldSplitStereo =
      Boolean(this.audioControls.earbudStereoSplit) &&
      this.getAudioOutputMode() === 'headphones' &&
      this.isBidirectional &&
      typeof this.playbackCtx.createStereoPanner === 'function';
    if (shouldSplitStereo) {
      const panner = this.playbackCtx.createStereoPanner();
      panner.pan.value = channel === 'B' ? 0.82 : -0.82;
      src.connect(panner);
      panner.connect(this.gainNode);
    } else {
      src.connect(this.gainNode);
    }

    const startAt = this.nextStartTime;
    this.nextStartTime = startAt + buffer.duration / effectiveRate;

    // Record echo-guard window for speaker mode; in headphone full-duplex mode, zero post-tail mute delay!
    const tailMs = this.getAudioOutputMode() === 'headphones' ? 0 : SPEAKER_POST_PLAYBACK_TAIL_MS;
    const playEndMs = Date.now() + Math.max(0, (this.nextStartTime - now) * 1000) + tailMs;
    this.lastPlayedChannel = channel;
    if (playEndMs > this.lastPlayedUntil) {
      this.lastPlayedUntil = playEndMs;
    }

    this.callbacks.onStreamAudioReceived?.({ channel });

    this.activePlaybackSources.add(src);
    if (!this.isPlayingTranslated) {
      this.isPlayingTranslated = true;
      this.callbacks.onTranslatedSpeechActive?.(true);
    }

    src.onended = () => {
      this.activePlaybackSources.delete(src);
      if (this.activePlaybackSources.size === 0) {
        this.isPlayingTranslated = false;
        this.callbacks.onTranslatedSpeechActive?.(false);
      }
    };
    src.start(startAt);
  }

  public playPcm16Base64(b64: string, sampleRate = 24000, channel: 'A' | 'B' = 'A') {
    const int16 = base64ToInt16(b64);
    this.playPcm16Int16(int16, sampleRate, channel);
  }

  /** A4/C4：播放状态回传服务端（驱动 TTS 队列与回声门）。 */
  private sendPlaybackEvent(
    type: 'playback.started' | 'playback.ended' | 'playback.error',
    segmentId?: string,
    channel?: 'A' | 'B',
    error?: string,
  ) {
    if (!segmentId || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify({ type, segmentId, channel, error }));
    } catch {}
  }

  /** A4：system-tts 指令播放（浏览器 speechSynthesis，仅在离线/无云端神经音轨降级路径启用），播完/出错回传。 */
  public playSystemTts(msg: {
    segmentId?: string;
    channel?: 'A' | 'B';
    text?: string;
    language?: string;
    rate?: number;
    volume?: number;
  }) {
    const segmentId = msg.segmentId;
    const channel = msg.channel === 'B' ? 'B' : 'A';
    const text = String(msg.text || '').trim();
    if (
      !text ||
      this.audioControls.muted ||
      !this.audioControls.autoPlay ||
      typeof window === 'undefined' ||
      !('speechSynthesis' in window)
    ) {
      this.sendPlaybackEvent('playback.ended', segmentId, channel);
      return;
    }
    try {
      const utt = new SpeechSynthesisUtterance(text);
      const lang = msg.language || this.channelTargets[channel]?.targetLanguage || 'zh';
      utt.lang = resolveBcp47VoiceLang(lang);
      const bestVoice = pickBestBrowserVoice(lang);
      if (bestVoice) utt.voice = bestVoice;
      utt.rate = Math.min(1.4, Math.max(0.75, msg.rate || this.audioControls.playbackRate || 1));
      utt.volume = Math.min(1, Math.max(0, msg.volume ?? this.audioControls.translatedVolume ?? 1));
      this.sendPlaybackEvent('playback.started', segmentId, channel);
      this.callbacks.onTranslatedSpeechActive?.(true);
      utt.onend = () => {
        const tailMs = this.getAudioOutputMode() === 'headphones' ? 0 : SPEAKER_POST_PLAYBACK_TAIL_MS;
        this.lastPlayedUntil = Math.max(this.lastPlayedUntil, Date.now() + tailMs);
        this.callbacks.onTranslatedSpeechActive?.(false);
        this.sendPlaybackEvent('playback.ended', segmentId, channel);
      };
      utt.onerror = () => {
        this.callbacks.onTranslatedSpeechActive?.(false);
        this.sendPlaybackEvent('playback.error', segmentId, channel, 'system_tts_error');
      };
      window.speechSynthesis.speak(utt);
    } catch {
      this.sendPlaybackEvent('playback.ended', segmentId, channel);
    }
  }

  public async playEncodedAudioBase64(
    b64: string,
    mimeType = 'audio/wav',
    segmentId?: string,
    channel?: 'A' | 'B',
  ) {
    if (this.audioControls.muted || !this.audioControls.autoPlay || !b64) return;
    if (this.encodedAudioQueue.length >= 6) {
      this.encodedAudioQueue.shift();
    }
    this.encodedAudioQueue.push({ b64, mimeType, segmentId, channel });
    if (!this.isDrainingEncodedQueue) {
      void this.drainEncodedAudioQueue();
    }
  }

  private async drainEncodedAudioQueue() {
    if (this.isDrainingEncodedQueue) return;
    this.isDrainingEncodedQueue = true;
    try {
      while (this.encodedAudioQueue.length > 0) {
        if (this.intentionalStop || this.capturePaused || this.audioControls.muted || !this.audioControls.autoPlay) {
          this.encodedAudioQueue = [];
          break;
        }
        const item = this.encodedAudioQueue.shift()!;
        await this.playSingleEncodedItem(item);
      }
    } finally {
      this.isDrainingEncodedQueue = false;
      if (!this.isPlayingTranslated) {
        this.callbacks.onTranslatedSpeechActive?.(false);
      }
    }
  }

  private async playSingleEncodedItem(item: {
    b64: string;
    mimeType: string;
    segmentId?: string;
    channel?: 'A' | 'B';
  }): Promise<void> {
    const bin = atob(item.b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const channel: 'A' | 'B' = item.channel === 'B' ? 'B' : 'A';
    this.callbacks.onStreamAudioReceived?.({ channel, segmentId: item.segmentId });

    // Always prefer the pre-unlocked Web Audio API AudioContext first so iOS Safari / Mobile browsers
    // NEVER silently block translated speech playback via HTMLAudioElement autoplay restrictions!
    const shouldSplitStereo =
      Boolean(this.audioControls.earbudStereoSplit) &&
      this.getAudioOutputMode() === 'headphones' &&
      this.isBidirectional;
    try {
      this.ensurePlaybackContext();
      if (this.playbackCtx && this.gainNode) {
        if (this.playbackCtx.state === 'suspended') {
          await this.playbackCtx.resume().catch(() => {});
        }
        const decoded = await this.playbackCtx.decodeAudioData(bytes.buffer.slice(0));
        await new Promise<void>((resolve) => {
          if (!this.playbackCtx || !this.gainNode) {
            resolve();
            return;
          }
          const src = this.playbackCtx.createBufferSource();
          src.buffer = decoded;
          const baseRate = Math.min(1.3, Math.max(0.75, this.audioControls.playbackRate || 1));
          const qDepth = this.encodedAudioQueue.length;
          const catchup = qDepth >= 3 ? 1.14 : qDepth === 2 ? 1.08 : qDepth === 1 ? 1.04 : 1.0;
          src.playbackRate.value = Math.min(1.28, baseRate * catchup);
          if (shouldSplitStereo && typeof this.playbackCtx.createStereoPanner === 'function') {
            const panner = this.playbackCtx.createStereoPanner();
            panner.pan.value = channel === 'B' ? 0.82 : -0.82;
            src.connect(panner);
            panner.connect(this.gainNode);
          } else {
            src.connect(this.gainNode);
          }
          this.activePlaybackSources.add(src);
          this.callbacks.onTranslatedSpeechActive?.(true);
          this.sendPlaybackEvent('playback.started', item.segmentId, channel);
          src.onended = () => {
            this.activePlaybackSources.delete(src);
            const tailMs = this.getAudioOutputMode() === 'headphones' ? 0 : SPEAKER_POST_PLAYBACK_TAIL_MS;
            this.lastPlayedUntil = Math.max(this.lastPlayedUntil, Date.now() + tailMs);
            this.sendPlaybackEvent('playback.ended', item.segmentId, channel);
            resolve();
          };
          src.start(0);
        });
        return;
      }
    } catch {
      // Fall through cleanly to HTMLAudioElement playback
    }

    const blob = new Blob([bytes], { type: item.mimeType });
    const url = URL.createObjectURL(blob);
    await new Promise<void>((resolve) => {
      const cleanup = () => {
        if (this.activeEncodedAudio?.url === url) {
          this.activeEncodedAudio = null;
        }
        URL.revokeObjectURL(url);
        resolve();
      };
      try {
        const audio = new Audio(url);
        audio.volume = this.audioControls.translatedVolume;
        const baseRate = Math.min(1.3, Math.max(0.75, this.audioControls.playbackRate || 1));
        const qDepth = this.encodedAudioQueue.length;
        const catchup = qDepth >= 3 ? 1.15 : qDepth === 2 ? 1.1 : qDepth === 1 ? 1.05 : 1.0;
        audio.playbackRate = Math.min(1.28, baseRate * catchup);
        (audio as any).preservesPitch = true;
        (audio as any).webkitPreservesPitch = true;
        this.activeEncodedAudio = { el: audio, url };
        if (this.audioControls.outputDeviceId && typeof (audio as any).setSinkId === 'function') {
          void (audio as any).setSinkId(this.audioControls.outputDeviceId).catch(() => {});
        }
        this.callbacks.onTranslatedSpeechActive?.(true);
        this.sendPlaybackEvent('playback.started', item.segmentId, channel);
        audio.onended = () => {
          const tailMs = this.getAudioOutputMode() === 'headphones' ? 0 : SPEAKER_POST_PLAYBACK_TAIL_MS;
          this.lastPlayedUntil = Math.max(this.lastPlayedUntil, Date.now() + tailMs);
          this.sendPlaybackEvent('playback.ended', item.segmentId, channel);
          cleanup();
        };
        audio.onerror = () => {
          this.sendPlaybackEvent('playback.error', item.segmentId, channel, 'audio playback error');
          cleanup();
        };
        void audio.play().catch(() => cleanup());
      } catch {
        cleanup();
      }
    });
  }

  private stopEncodedAudio() {
    this.encodedAudioQueue = [];
    if (this.activeEncodedAudio) {
      try {
        this.activeEncodedAudio.el.pause();
        this.activeEncodedAudio.el.src = '';
        URL.revokeObjectURL(this.activeEncodedAudio.url);
      } catch {}
      this.activeEncodedAudio = null;
    }
  }

  public stopPlayback() {
    this.stopEncodedAudio();
    for (const s of this.activePlaybackSources) {
      try {
        s.stop();
      } catch {}
    }
    this.activePlaybackSources.clear();
    this.nextStartTime = 0;
    this.lastPlayedUntil = 0;
    this.lastPlayedChannel = null;
    this.isPlayingTranslated = false;
    this.callbacks.onTranslatedSpeechActive?.(false);
  }

  private async requestOptimizedMic(): Promise<MediaStream> {
    return requestInterpreterMicStream(this.audioControls.inputDeviceId || '');
  }

  private bindMicrophoneTrackStatus(stream: MediaStream) {
    const track = stream.getAudioTracks().find(item => item.readyState === 'live');
    if (!track) throw new Error('没有可用的实时麦克风音轨。请检查输入设备。');
    this.micTrack = track;
    track.onmute = () => {
      if (!this.intentionalStop) this.callbacks.onCaptureStatus?.({ state: 'muted', detail: track.label || 'Microphone input muted' });
    };
    track.onunmute = () => {
      if (!this.intentionalStop) this.callbacks.onCaptureStatus?.({
        state: this.captureFrameObserved ? 'capturing' : 'requesting',
        detail: track.label || 'Microphone input',
        sampleRate: this.captureCtx?.sampleRate,
      });
    };
    track.onended = () => {
      if (!this.intentionalStop) {
        const message = '麦克风输入已中断。请检查设备连接和浏览器权限，然后重新开始。';
        this.callbacks.onCaptureStatus?.({ state: 'ended', detail: track.label || message });
        this.callbacks.onError(message);
      }
    };
  }

  private markCaptureFrameReceived() {
    if (this.captureFrameObserved) return;
    this.captureFrameObserved = true;
    this.callbacks.onCaptureStatus?.({
      state: 'capturing',
      detail: this.micTrack?.label || '麦克风音轨已接通',
      sampleRate: this.captureCtx?.sampleRate,
    });
    const waiter = this.captureFrameWaiter;
    if (waiter) {
      clearTimeout(waiter.timer);
      this.captureFrameWaiter = null;
      waiter.resolve();
    }
  }

  private waitForFirstCapturedFrame(timeoutMs = 2500): Promise<void> {
    if (this.captureFrameObserved) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const waiter = {
        timer: setTimeout(() => {
          if (this.captureFrameWaiter === waiter) this.captureFrameWaiter = null;
          reject(new Error('麦克风权限已取得，但浏览器没有产生音频帧。请检查输入设备是否被静音或占用。'));
        }, timeoutMs),
        resolve,
        reject,
      };
      this.captureFrameWaiter = waiter;
    });
  }

  private detachMicrophoneTrackHandlers() {
    if (!this.micTrack) return;
    this.micTrack.onmute = null;
    this.micTrack.onunmute = null;
    this.micTrack.onended = null;
    this.micTrack = null;
  }

  public async start(opts: {
    sessionId: string;
    channelA: { sourceLanguage: string; targetLanguage: string; speakerId: string; speakerLabel: string };
    channelB?: { sourceLanguage: string; targetLanguage: string; speakerId: string; speakerLabel: string };
    bidirectional: boolean;
    preferProvider?: 'auto' | 'openai' | 'gemini' | 'fallback';
    pipelineVersion?: PipelineVersion;
    engineMode?: EngineRolloutMode;
    classroomTopic?: string;
    audioSource?: 'mic' | 'system';
    onAudioSourceNotice?: (notice: string, actualSource: 'mic' | 'system') => void;
    preAcquiredStream?: MediaStream | null;
  }): Promise<{ ok: boolean; error?: string; actualSource?: 'mic' | 'system' }> {
    this.intentionalStop = false;
    this.capturePaused = false;
    this.captureFrameObserved = false;
    this.lastAudioLevelReportAt = 0;
    this.callbacks.onCaptureStatus?.({ state: 'requesting', detail: '正在打开麦克风…' });
    this.sessionId = opts.sessionId;
    this.sessionStartMs = Date.now();
    this.channelTargets.A = { ...opts.channelA };
    if (opts.channelB) this.channelTargets.B = { ...opts.channelB };
    this.preferProvider = opts.preferProvider || 'auto';
    this.pipelineVersion = opts.pipelineVersion || 'v2';
    if (opts.engineMode) this.engineMode = opts.engineMode;
    if (typeof opts.classroomTopic === 'string') this.classroomTopic = opts.classroomTopic.slice(0, 200);
    this.uplinkSeq = 0;
    this.clientLiveLatency = createClientLiveLatencyTracker();
    this.isBidirectional = opts.bidirectional;
    this.preRollQueue = [];
    this.uplinkQueue = [];
    this.textOnlyChannels.clear();
    this.noiseFloorRms = 0.006;
    this.noiseGate.reset();
    this.bindDeviceChangeWatcher();

    if (opts.bidirectional && opts.channelB && this.activeChannel !== 'A' && this.activeChannel !== 'B') {
      this.activeChannel = 'AUTO';
    }

    this.callbacks.onStatusChange('connecting', 'Connecting...');

    try {
      this.ensurePlaybackContext();
      this.ensureCaptureContext();
      const useOpenAiExplicit = this.preferProvider === 'openai';
      let actualSource: 'mic' | 'system' = opts.audioSource === 'system' ? 'system' : 'mic';
      const micPromise = opts.preAcquiredStream
        ? Promise.resolve(opts.preAcquiredStream)
        : opts.audioSource === 'system'
          ? requestInterpreterSystemAudioStream(this.audioControls.inputDeviceId || '').then((res) => {
              actualSource = res.usedSource;
              if (res.notice) opts.onAudioSourceNotice?.(res.notice, res.usedSource);
              return res.stream;
            })
          : this.requestOptimizedMic();

      if (!useOpenAiExplicit) {
        // Start capturing mic into the 400ms pre-roll buffer the instant mic resolves — in parallel with WS connect!
        const micSetupPromise = micPromise.then(async (stream) => {
          this.micStream = stream;
          this.bindMicrophoneTrackStatus(stream);
          await this.startPcm16Streaming();
          return stream;
        });

        await Promise.all([micSetupPromise, this.connectWebSocket(opts.bidirectional)]);
        if (this.intentionalStop) return { ok: false, error: 'Cancelled' };
        // Audio frame format is a transport detail. It must never disable live
        // source previews or their streamed provisional translations.
        this.startSpeculativeSpeechHint();
        return { ok: true, actualSource };
      }

      this.micStream = await micPromise;
      this.bindMicrophoneTrackStatus(this.micStream);
    } catch (err: any) {
      const msg = String(err?.message || describeMicrophoneError(err));
      this.callbacks.onCaptureStatus?.({ state: 'error', detail: msg });
      this.callbacks.onStatusChange('error', msg);
      this.callbacks.onError(msg);
      this.stop();
      return { ok: false, error: msg };
    }

    // Optional explicit OpenAI WebRTC negotiation path
    try {
      const res = await fetch(apiUrl(`/api/interpreter/sessions/${encodeURIComponent(opts.sessionId)}/client-secret`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          targetLanguage: opts.channelA.targetLanguage,
          preferProvider: this.preferProvider,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      if (data.route) {
        this.callbacks.onRouteResolved(data.route);
      }
      if (data.transport === 'openai_realtime_webrtc' && data.clientSecret && data.realtimeUrl) {
        const webrtcOk = await this.startOpenAiWebRtc(data.clientSecret, data.realtimeUrl, opts.sessionId);
        if (webrtcOk) {
          this.startLocalLevelMeter();
          this.callbacks.onStatusChange('live', 'Connected');
          return { ok: true };
        }
      }
      await this.startPcm16Streaming();
      await this.connectWebSocket(opts.bidirectional);
      this.startSpeculativeSpeechHint();
      return { ok: true };
    } catch (err: any) {
      const msg = String(err?.message || err);
      this.callbacks.onCaptureStatus?.({ state: 'error', detail: msg });
      this.callbacks.onStatusChange('error', msg);
      this.callbacks.onError(msg);
      this.stop();
      return { ok: false, error: msg };
    }
  }

  private async startOpenAiWebRtc(clientSecret: string, realtimeUrl: string, sessionId: string): Promise<boolean> {
    try {
      const pc = new RTCPeerConnection();
      this.pc = pc;

      const audioEl = document.createElement('audio');
      audioEl.autoplay = true;
      audioEl.volume = this.audioControls.muted || !this.audioControls.autoPlay ? 0 : this.audioControls.translatedVolume;
      audioEl.muted = this.audioControls.muted || !this.audioControls.autoPlay;
      this.remoteAudioEl = audioEl;

      pc.ontrack = (evt) => {
        if (evt.streams[0]) {
          audioEl.srcObject = evt.streams[0];
          void audioEl.play().catch(() => {});
        }
      };

      if (this.micStream) {
        for (const track of this.micStream.getAudioTracks()) {
          pc.addTrack(track, this.micStream);
        }
      }

      const dc = pc.createDataChannel('oai-events');
      this.dc = dc;
      dc.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          this.handleOpenAiEvent(msg, sessionId);
        } catch {}
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const sdpRes = await fetch(realtimeUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${clientSecret}`,
          'Content-Type': 'application/sdp',
        },
        body: offer.sdp,
      });

      if (!sdpRes.ok) {
        pc.close();
        this.pc = null;
        return false;
      }

      const answerSdp = await sdpRes.text();
      await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
      return true;
    } catch {
      return false;
    }
  }

  private handleOpenAiEvent(msg: any, sessionId: string) {
    const dir: 'A' | 'B' = this.activeChannel === 'B' ? 'B' : 'A';
    const ch = this.channelTargets[dir];
    if (!this.webrtcPartials.segId) {
      this.webrtcPartials.segId = `seg_${Date.now().toString(36)}`;
    }

    if (msg.type === 'conversation.item.input_audio_transcription.delta' || msg.type === 'input_audio_transcript.delta') {
      this.webrtcPartials.src += String(msg.delta || '');
      this.callbacks.onPartial({
        segmentId: this.webrtcPartials.segId,
        channel: dir,
        speakerId: ch.speakerId,
        speakerLabel: ch.speakerLabel,
        sourceText: this.webrtcPartials.src,
        translatedText: this.webrtcPartials.tgt,
        targetLanguage: ch.targetLanguage,
      });
    } else if (msg.type === 'response.audio_transcript.delta' || msg.type === 'response.output_audio_transcript.delta') {
      this.webrtcPartials.tgt += String(msg.delta || '');
      this.callbacks.onPartial({
        segmentId: this.webrtcPartials.segId,
        channel: dir,
        speakerId: ch.speakerId,
        speakerLabel: ch.speakerLabel,
        sourceText: this.webrtcPartials.src,
        translatedText: this.webrtcPartials.tgt,
        targetLanguage: ch.targetLanguage,
      });
    } else if (msg.type === 'response.done' || msg.type === 'response.audio_transcript.done') {
      const src = this.webrtcPartials.src.trim();
      const tgt = this.webrtcPartials.tgt.trim();
      if (!src && !tgt) return;
      const offsetMs = Math.max(0, Date.now() - this.sessionStartMs);
      const segId = this.webrtcPartials.segId;
      this.webrtcPartials = { src: '', tgt: '', segId: `seg_${Date.now().toString(36)}` };

      void fetch(apiUrl(`/api/interpreter/sessions/${encodeURIComponent(sessionId)}/segments`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          id: segId,
          direction: dir,
          speakerId: ch.speakerId,
          speakerLabel: ch.speakerLabel,
          sourceLanguage: ch.sourceLanguage,
          targetLanguage: ch.targetLanguage,
          sourceText: src,
          translatedText: tgt || src,
          startMs: Math.max(0, offsetMs - 3000),
          endMs: offsetMs,
          provider: 'ONE 低延迟实时通道',
        }),
      })
        .then((r) => r.json())
        .then((d) => {
          if (d?.segment) this.callbacks.onSegmentFinalized(d.segment);
        })
        .catch(() => {});
    }
  }

  private clearKeepalive() {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    if (this.pongWatchdogTimer) {
      clearTimeout(this.pongWatchdogTimer);
      this.pongWatchdogTimer = null;
    }
    this.pingSentAtMs = 0;
  }

  private async connectWebSocket(bidirectional: boolean): Promise<void> {
    // Detach any prior socket handlers cleanly before opening a new connection
    if (this.ws) {
      const prev = this.ws;
      this.ws = null;
      prev.onopen = null;
      prev.onmessage = null;
      prev.onerror = null;
      prev.onclose = null;
      try {
        prev.close();
      } catch {}
    }
    this.clearKeepalive();

    return await new Promise<void>((resolve, reject) => {
      const url = buildWsUrl('/ws/interpreter');
      const ws = new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      let opened = false;

      ws.onopen = () => {
        if (this.ws !== ws || this.intentionalStop) {
          try {
            ws.close();
          } catch {}
          resolve();
          return;
        }
        opened = true;
        this.reconnectAttempt = 0;

        let authToken: string | undefined;
        try {
          const tok = window.localStorage.getItem('earth_one_token');
          if (tok) authToken = tok;
        } catch {}

        const chA = this.channelTargets.A;
        ws.send(
          JSON.stringify({
            type: 'session.init',
            sessionId: this.sessionId,
            channel: 'A',
            sourceLanguage: chA.sourceLanguage,
            targetLanguage: chA.targetLanguage,
            speakerId: chA.speakerId,
            speakerLabel: chA.speakerLabel,
            preferProvider: this.preferProvider,
            pipelineVersion: this.pipelineVersion,
            engineMode: this.engineMode,
            classroomTopic: this.classroomTopic,
            contextSummary: this.translationContextSummary,
            tone: this.translationTone,
            glossary: this.translationGlossary,
            binaryAudio: true,
            ...(authToken ? { authToken } : {}),
          }),
        );
        if (bidirectional && this.channelTargets.B) {
          const chB = this.channelTargets.B;
          ws.send(
            JSON.stringify({
              type: 'session.init',
              sessionId: this.sessionId,
              channel: 'B',
              sourceLanguage: chB.sourceLanguage,
              targetLanguage: chB.targetLanguage,
              speakerId: chB.speakerId,
              speakerLabel: chB.speakerLabel,
              preferProvider: this.preferProvider,
              pipelineVersion: this.pipelineVersion,
              engineMode: this.engineMode,
              classroomTopic: this.classroomTopic,
              contextSummary: this.translationContextSummary,
              tone: this.translationTone,
              glossary: this.translationGlossary,
              binaryAudio: true,
              ...(authToken ? { authToken } : {}),
            }),
          );
        }

        // Flush ONLY fresh pre-roll frames (<= 350ms old) on connect/reconnect; discard stale audio!
        if (this.preRollQueue.length > 0) {
          const flushNow = Date.now();
          const buffered = this.preRollQueue.splice(0, this.preRollQueue.length);
          for (const item of buffered) {
            if (flushNow - item.capturedAtMs > 350) {
              this.uplinkDroppedTotal += 1;
              continue;
            }
            try {
              ws.send(item.frame);
            } catch {}
          }
        }
        // Also purge any stale queued uplink frames from before disconnect
        const reconnectNow = Date.now();
        while (this.uplinkQueue.length > 0 && reconnectNow - this.uplinkQueue[0].capturedAtMs > 350) {
          this.uplinkQueue.shift();
          this.uplinkDroppedTotal += 1;
        }

        // 15s keepalive heartbeat + RTT telemetry + 8.5s zombie-socket watchdog
        this.clearKeepalive();
        const sendHeartbeatPing = () => {
          if (this.ws === ws && ws.readyState === WebSocket.OPEN) {
            try {
              this.pingSentAtMs = Date.now();
              ws.send(JSON.stringify({ type: 'ping' }));
              if (this.pongWatchdogTimer) clearTimeout(this.pongWatchdogTimer);
              this.pongWatchdogTimer = setTimeout(() => {
                if (this.ws === ws && !this.intentionalStop && this.pingSentAtMs > 0) {
                  // Zombie connection detected: force clean close to trigger instant hot-reconnect
                  try {
                    ws.close(4008, 'heartbeat_timeout');
                  } catch {}
                }
              }, 8500);
            } catch {}
          }
        };
        // Probe RTT immediately after handshake so reliability telemetry is live from second 0
        setTimeout(sendHeartbeatPing, 1200);
        this.keepaliveTimer = setInterval(sendHeartbeatPing, 15_000);

        this.callbacks.onStatusChange('live', 'Connected to real-time interpreter stream');
        resolve();
      };

      ws.onmessage = (evt) => {
        if (this.ws !== ws) return;

        // Fast-path binary PCM24k downlink: [1B channel: 0x10=A, 0x11=B][raw Int16 PCM24k LE]
        if (evt.data instanceof ArrayBuffer) {
          if (evt.data.byteLength < 3) return;
          const bytes = new Uint8Array(evt.data);
          const header = bytes[0];
          if (header === BIN_DOWN_A_PCM24K || header === BIN_DOWN_B_PCM24K) {
            const pcmByteLen = (bytes.byteLength - 1) - ((bytes.byteLength - 1) % 2);
            if (pcmByteLen > 0) {
              const aligned = new Uint8Array(pcmByteLen);
              aligned.set(bytes.subarray(1, 1 + pcmByteLen));
              const int16 = new Int16Array(aligned.buffer);
              this.playPcm16Int16(int16, 24000, header === BIN_DOWN_B_PCM24K ? 'B' : 'A');
            }
          }
          return;
        }

        let msg: any;
        try {
          msg = JSON.parse(evt.data);
        } catch {
          return;
        }
        if (msg.type === 'pong') {
          if (this.pongWatchdogTimer) {
            clearTimeout(this.pongWatchdogTimer);
            this.pongWatchdogTimer = null;
          }
          if (this.pingSentAtMs > 0) {
            const rttMs = Math.max(1, Date.now() - this.pingSentAtMs);
            this.pingSentAtMs = 0;
            this.callbacks.onRttMeasured?.(rttMs);
            this.callbacks.onLatencyMetric('ws_rtt_ms', rttMs);
          }
          return;
        }

        if (msg.type === 'session.created') {
          // The server fallback already has interim ASR; avoid running a second
          // browser-native recognizer against the same microphone stream.
          if (String(msg.model || '').includes('transcribe-live') || String(msg.model || '').includes('one-realtime-stream')) {
            this.stopSpeculativeSpeechHint();
          }
          this.callbacks.onRouteResolved({
            providerLabel: msg.provider || 'ONE 旗舰实时同传引擎',
            modelId: msg.model || 'one-realtime-v4',
            isFallback: Boolean(msg.isFallback),
            fallbackReason: msg.fallbackReason,
          });
          if (typeof msg.connectLatencyMs === 'number') {
            this.callbacks.onLatencyMetric('ws_connect_ms', msg.connectLatencyMs);
          }
          if (msg.pipeline) {
            this.callbacks.onPipelineStatus?.({
              channel: msg.channel === 'B' ? 'B' : 'A',
              pipeline: String(msg.pipeline),
              asrProvider: msg.asrProvider,
              asrLocality: msg.asrLocality,
              ttsProvider: msg.ttsProvider,
              ttsAvailability: msg.ttsAvailability,
              modelStatus: msg.modelStatus,
            });
          }
        } else if (msg.type === 'session.text_only') {
          // F2：服务端无实时语音通道时降级为纯文本翻译模式
          const ch: 'A' | 'B' = msg.channel === 'B' ? 'B' : 'A';
          this.textOnlyChannels.add(ch);
          this.stopSpeculativeSpeechHint();
          this.stopMicCapture();
          this.callbacks.onStatusChange('text-only', '已切换至文字翻译模式');
          this.callbacks.onTextOnlyMode?.({
            channel: ch,
            providerLabel: msg.provider || 'ONE 文字翻译通道',
            fallbackReason: msg.fallbackReason,
          });
        } else if (msg.type === 'session.segment.update' && msg.segmentId) {
          this.lastAuthoritativeDeltaAt = Date.now();
          const chDir: 'A' | 'B' = msg.channel === 'B' ? 'B' : 'A';
          const srcLang = msg.sourceLanguage || this.channelTargets[chDir].sourceLanguage;
          const tgtLang = msg.targetLanguage || this.channelTargets[chDir].targetLanguage;
          const normSrc = normalizeChineseText(msg.sourceText || '', srcLang);
          const normTgt = normalizeChineseText(msg.translatedText || '', tgtLang);
          this.reportClientFirstVisibleTranslation(chDir, msg.segmentId, normTgt);
          this.callbacks.onPartial({
            segmentId: String(msg.segmentId),
            sessionEpoch: typeof msg.sessionEpoch === 'number' ? msg.sessionEpoch : undefined,
            sequenceNumber: typeof msg.sequenceNumber === 'number' ? msg.sequenceNumber : undefined,
            version: typeof msg.version === 'number' ? msg.version : undefined,
            channel: chDir,
            speakerId: msg.speakerId || this.channelTargets[chDir].speakerId,
            speakerLabel: msg.speakerLabel || this.channelTargets[chDir].speakerLabel,
            sourceLanguage: srcLang,
            sourceText: normSrc,
            translatedText: normTgt,
            stableSourcePrefix: typeof msg.stableSourcePrefix === 'string' ? msg.stableSourcePrefix : undefined,
            stableTranslatedPrefix: typeof msg.stableTranslatedPrefix === 'string' ? msg.stableTranslatedPrefix : undefined,
            targetLanguage: tgtLang,
            subtitleState: msg.subtitleState,
            detectedDialect: typeof msg.detectedDialect === 'string' ? msg.detectedDialect : undefined,
            glossaryHits: Array.isArray(msg.glossaryHits) ? msg.glossaryHits : undefined,
            state: msg.state,
            isFinalized: Boolean(msg.isFinalized),
            isRevision: Boolean(msg.isRevision),
            startMs: typeof msg.startMs === 'number' ? msg.startMs : undefined,
            endMs: typeof msg.endMs === 'number' ? msg.endMs : undefined,
            confidence: typeof msg.confidence === 'number' ? msg.confidence : null,
            provider: msg.provider,
          });
        } else if (msg.type === 'session.speculative.delta') {
          const targetSegId = String(msg.segmentId || '');
          const speculativeChannel: 'A' | 'B' = msg.channel === 'B' ? 'B' : 'A';
          const specSrcLang = msg.sourceLanguage || this.channelTargets[speculativeChannel].sourceLanguage;
          const specTgtLang = msg.targetLanguage || this.channelTargets[speculativeChannel].targetLanguage;
          const normSpecSrc = normalizeChineseText(msg.sourceText || '', specSrcLang);
          const normSpecTgt = normalizeChineseText(msg.translatedText || '', specTgtLang);
          this.reportClientFirstVisibleTranslation(speculativeChannel, targetSegId, normSpecTgt);
          // Only accept speculative deltas tied to a real backend segmentId (never ghost 'spec_live')
          if (targetSegId && targetSegId !== 'spec_live' && targetSegId !== 'speculative_live') {
            this.callbacks.onPartial({
              segmentId: targetSegId,
              channel: speculativeChannel,
              speakerId: msg.speakerId || 'spk_a',
              speakerLabel: msg.speakerLabel || 'Speaker',
              sourceLanguage: specSrcLang,
              sourceText: normSpecSrc,
              translatedText: normSpecTgt,
              targetLanguage: specTgtLang,
            });
            if (typeof msg.latencyMs === 'number') {
              this.callbacks.onLatencyMetric('speculative_ms', msg.latencyMs);
            }
          }
        } else if (msg.type === 'session.input_transcript.delta') {
          const chDir: 'A' | 'B' = msg.channel === 'B' ? 'B' : 'A';
          const inLang =
            msg.sourceLanguage && msg.sourceLanguage !== 'auto'
              ? msg.sourceLanguage
              : this.channelTargets[chDir].sourceLanguage;
          this.callbacks.onPartial({
            segmentId: msg.segmentId,
            channel: chDir,
            speakerId: msg.speakerId || this.channelTargets[chDir].speakerId,
            speakerLabel: msg.speakerLabel || this.channelTargets[chDir].speakerLabel,
            sourceLanguage: inLang,
            sourceText: normalizeChineseText(msg.fullText || msg.delta || '', inLang),
            translatedText: '',
            targetLanguage: this.channelTargets[chDir].targetLanguage,
          });
        } else if (msg.type === 'session.output_transcript.delta') {
          this.lastAuthoritativeDeltaAt = Date.now();
          const chDir: 'A' | 'B' = msg.channel === 'B' ? 'B' : 'A';
          const outSrcLang =
            msg.sourceLanguage && msg.sourceLanguage !== 'auto'
              ? msg.sourceLanguage
              : this.channelTargets[chDir].sourceLanguage;
          const outTgtLang = msg.targetLanguage || this.channelTargets[chDir].targetLanguage;
          const normOutTgt = normalizeChineseText(msg.fullText || msg.delta || '', outTgtLang);
          this.reportClientFirstVisibleTranslation(chDir, msg.segmentId, normOutTgt);
          this.callbacks.onPartial({
            segmentId: msg.segmentId,
            channel: chDir,
            speakerId: msg.speakerId || this.channelTargets[chDir].speakerId,
            speakerLabel: msg.speakerLabel || this.channelTargets[chDir].speakerLabel,
            sourceLanguage: outSrcLang,
            sourceText: normalizeChineseText(msg.sourceText || '', outSrcLang),
            translatedText: normOutTgt,
            targetLanguage: outTgtLang,
          });
        } else if (msg.type === 'session.output_audio.delta' && msg.audio) {
          this.playPcm16Base64(msg.audio, msg.sampleRate || 24000, msg.channel === 'B' ? 'B' : 'A');
        } else if (msg.type === 'session.output_audio.wav' && msg.audio) {
          void this.playEncodedAudioBase64(
            msg.audio,
            msg.mimeType || 'audio/wav',
            msg.segmentId,
            msg.channel === 'B' ? 'B' : 'A',
          );
        } else if (msg.type === 'session.segment.cancelled' && msg.segmentId) {
          this.clearClientSpeechStartForTurn(msg.channel === 'B' ? 'B' : 'A');
          this.callbacks.onSegmentCancelled?.(String(msg.segmentId));
        } else if (msg.type === 'session.segment.finalized' && msg.segment) {
          const finalizedDir: 'A' | 'B' = msg.channel === 'B' ? 'B' : 'A';
          const normalizedSegment: InterpreterSegment = {
            ...msg.segment,
            sourceText: normalizeChineseText(msg.segment.sourceText || '', msg.segment.sourceLanguage),
            translatedText: normalizeChineseText(msg.segment.translatedText || '', msg.segment.targetLanguage),
          };
          this.reportClientFirstVisibleTranslation(finalizedDir, normalizedSegment.id, normalizedSegment.translatedText);
          this.clearClientSpeechStartForTurn(finalizedDir);
          const speculativeDir: 'A' | 'B' = this.activeChannel === 'B' ? 'B' : 'A';
          if (finalizedDir === speculativeDir || this.activeChannel === 'AUTO') {
            // Turn is finalized: immediately re-enable simultaneous preview for the NEXT sentence with zero 850ms blackout!
            this.lastAuthoritativeDeltaAt = 0;
            this.lastSpeculativeText = '';
            this.lastSpeculativeSentText = '';
            this.lastSpeculativeSentAt = 0;
            // Advance SpeechRecognition result cursor past already-finalized utterances so the next
            // live sentence starts completely fresh with zero carry-over from previous sentences!
            this.speechRecResultOffset = this.speechRecLatestResultCount;
            if (this.speculativeTimer) clearTimeout(this.speculativeTimer);
            this.speculativeTimer = null;
            if (this.speechEndFlushTimer) clearTimeout(this.speechEndFlushTimer);
            this.speechEndFlushTimer = null;
          }
          this.callbacks.onSegmentFinalized(normalizedSegment, {
            sequenceNumber: typeof msg.sequenceNumber === 'number' ? msg.sequenceNumber : undefined,
            version: typeof msg.version === 'number' ? msg.version : undefined,
            isRevision: Boolean(msg.isRevision),
          });
        } else if (msg.type === 'session.speaker_changed') {
          // 声纹识别：同一只麦克风里换人说话，服务端按声音分出新说话人
          this.callbacks.onSpeakerChanged?.({
            channel: msg.channel === 'B' ? 'B' : 'A',
            speakerId: String(msg.speakerId || ''),
            speakerLabel: String(msg.speakerLabel || ''),
            confidence: typeof msg.confidence === 'number' ? msg.confidence : 0,
          });
        } else if (msg.type === 'session.metrics' && typeof msg.latencyMs === 'number') {
          this.callbacks.onLatencyMetric(msg.metric, msg.latencyMs);
        } else if (msg.type === 'session.interrupted') {
          // Continuous natural flow: let the in-flight translated phrase finish smoothly instead of cutting mid-word
        } else if (msg.type === 'session.pipeline') {
          this.callbacks.onPipelineStatus?.({
            channel: msg.channel === 'B' ? 'B' : 'A',
            pipeline: String(msg.pipeline || 'legacy'),
            asrProvider: msg.asrProvider,
            asrLocality: msg.asrLocality,
            ttsProvider: msg.ttsProvider,
            ttsAvailability: msg.ttsAvailability,
            modelStatus: msg.modelStatus,
          });
        } else if (msg.type === 'session.health') {
          this.callbacks.onHealth?.({
            channel: msg.channel === 'B' ? 'B' : 'A',
            status: String(msg.status || 'healthy'),
            message: String(msg.message || ''),
            droppedFrames: typeof msg.droppedFrames === 'number' ? msg.droppedFrames : 0,
            echoGatedFrames: msg.echoGatedFrames,
            playingSegmentId: msg.playingSegmentId ?? null,
          });
        } else if (msg.type === 'session.learning_card' && msg.card) {
          this.callbacks.onLearningCard?.(msg.card);
        } else if (msg.type === 'companion.presence') {
          this.callbacks.onCompanionPresence?.({
            roomMode: msg.roomMode === 'broadcast_multilingual' ? 'broadcast_multilingual' : 'pair_bidirectional',
            guestCount: typeof msg.guestCount === 'number' ? msg.guestCount : 0,
            languages: Array.isArray(msg.languages) ? msg.languages : undefined,
          });
        } else if (msg.type === 'session.output_audio.system_tts') {
          this.playSystemTts(msg);
        } else if (msg.type === 'session.playback') {
          this.callbacks.onTranslatedSpeechActive?.(msg.status === 'playing');
        } else if (msg.type === 'session.error') {
          this.callbacks.onError(msg.message || 'Interpreter stream error');
        } else if (msg.type === 'session.channel_closed' && msg.reconnectable && !this.intentionalStop) {
          // Re-init ONLY the closed channel cleanly without tearing down the sibling channel or WS!
          const closedDir: 'A' | 'B' = msg.channel === 'B' ? 'B' : 'A';
          const cfg = this.channelTargets[closedDir];
          if (this.ws && this.ws.readyState === WebSocket.OPEN && this.sessionId && cfg) {
            setTimeout(() => {
              if (!this.intentionalStop && this.ws && this.ws.readyState === WebSocket.OPEN) {
                let authToken: string | undefined;
                try {
                  const tok = window.localStorage.getItem('earth_one_token');
                  if (tok) authToken = tok;
                } catch {}
                this.ws.send(
                  JSON.stringify({
                    type: 'session.init',
                    sessionId: this.sessionId,
                    channel: closedDir,
                    sourceLanguage: cfg.sourceLanguage,
                    targetLanguage: cfg.targetLanguage,
                    speakerId: cfg.speakerId,
                    speakerLabel: cfg.speakerLabel,
                    preferProvider: this.preferProvider,
                    pipelineVersion: this.pipelineVersion,
                    engineMode: this.engineMode,
                    classroomTopic: this.classroomTopic,
                    contextSummary: this.translationContextSummary,
                    tone: this.translationTone,
                    glossary: this.translationGlossary,
                    binaryAudio: true,
                    ...(authToken ? { authToken } : {}),
                  }),
                );
              }
            }, 250);
          }
        } else if (msg.type === 'session.disconnected' && msg.reconnectable && !this.intentionalStop) {
          this.scheduleReconnect(bidirectional);
        }
      };

      ws.onerror = () => {
        if (!opened) reject(new Error('WebSocket connection failed'));
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.clearKeepalive();
        }
        if (!this.intentionalStop && this.ws === ws) {
          this.scheduleReconnect(bidirectional);
        }
      };
    });
  }

  private scheduleReconnect(bidirectional: boolean) {
    if (this.intentionalStop || this.reconnectTimer) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.callbacks.onOfflineChange?.(true);
      return;
    }
    const delay = Math.min(8000, 700 * Math.pow(1.65, this.reconnectAttempt));
    this.reconnectAttempt++;
    this.callbacks.onStatusChange('reconnecting', `正在自动重连同传通道（第 ${this.reconnectAttempt} 次）…`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.intentionalStop) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.callbacks.onOfflineChange?.(true);
        return;
      }
      void this.connectWebSocket(bidirectional).catch(() => {
        this.scheduleReconnect(bidirectional);
      });
    }, delay);
  }

  /**
   * Report capture/VAD-to-browser-receive latency once for the first non-empty
   * translated text attached to a real backend segment. performance.now() is
   * used at both endpoints; server Date.now() must never be subtracted here.
   */
  private clearClientSpeechStartForTurn(channel: 'A' | 'B') {
    clearClientSpeechStart(this.clientLiveLatency, channel);
    // AUTO shares a physical microphone between both directions. When one
    // channel wins turn arbitration, clear the shadow onset on the other too.
    if (this.activeChannel === 'AUTO') {
      clearClientSpeechStart(this.clientLiveLatency, channel === 'A' ? 'B' : 'A');
    }
  }

  private reportClientFirstVisibleTranslation(
    channel: 'A' | 'B',
    segmentId: unknown,
    translatedText: unknown,
  ) {
    if (!String(translatedText || '').trim()) return;
    const receivedAtMs =
      typeof performance !== 'undefined' && Number.isFinite(performance.now())
        ? performance.now()
        : Date.now();
    const latencyMs = claimClientFirstVisibleTranslationLatencyMs(
      this.clientLiveLatency,
      channel,
      String(segmentId || ''),
      receivedAtMs,
    );
    if (latencyMs !== null) {
      this.callbacks.onLatencyMetric('client_first_visible_translated_text_ms', latencyMs);
    }
  }

  /**
   * Routes a 20ms Int16 16kHz PCM frame over binary WS with smart opposite-channel speaker-bleed protection.
   */
  private setAudioGateState(next: AudioGateState) {
    if (next !== this.audioGateState) {
      this.audioGateState = next;
      this.callbacks.onAudioStateChange?.(next);
    }
  }

  private sendSinglePcmFrameOverWs(
    outboundPcm: Uint8Array,
    effectiveRms: number,
    channelByte: number,
    now: number,
  ) {
    let frame: Uint8Array<ArrayBuffer>;
    if (this.pipelineVersion === 'v2') {
      const v2Ch =
        channelByte === BIN_UP_AUTO ? BIN_V2_UP_AUTO : channelByte === BIN_UP_B ? BIN_V2_UP_B : BIN_V2_UP_A;
      const seq = (++this.uplinkSeq) >>> 0;
      const rmsQ15 = Math.max(0, Math.min(32767, Math.round(effectiveRms * 32767)));
      frame = new Uint8Array(new ArrayBuffer(8 + outboundPcm.byteLength));
      const view = new DataView(frame.buffer);
      frame[0] = v2Ch;
      frame[1] = 0;
      view.setUint32(2, seq, true);
      view.setUint16(6, rmsQ15, true);
      frame.set(outboundPcm, 8);
    } else {
      frame = new Uint8Array(new ArrayBuffer(1 + outboundPcm.byteLength));
      frame[0] = channelByte;
      frame.set(outboundPcm, 1);
    }

    const targetCh: 'A' | 'B' | 'AUTO' = channelByte === BIN_UP_B ? 'B' : channelByte === BIN_UP_A ? 'A' : 'AUTO';
    if (
      targetCh === 'AUTO'
        ? this.textOnlyChannels.has('A') && this.textOnlyChannels.has('B')
        : this.textOnlyChannels.has(targetCh)
    ) {
      return;
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      // Evict any frames exceeding 1200ms TTL before draining
      while (this.uplinkQueue.length > 0 && now - this.uplinkQueue[0].capturedAtMs > 1200) {
        this.uplinkQueue.shift();
        this.uplinkDroppedTotal += 1;
      }
      while (this.uplinkQueue.length > 0 && this.ws.bufferedAmount < 128 * 1024) {
        const queued = this.uplinkQueue.shift()!;
        if (now - queued.capturedAtMs > 1200) {
          this.uplinkDroppedTotal += 1;
          continue;
        }
        try {
          this.ws.send(queued.frame);
        } catch {}
      }
      if (this.ws.bufferedAmount < 128 * 1024 && this.uplinkQueue.length === 0) {
        try {
          this.ws.send(frame);
        } catch {}
      } else {
        this.uplinkQueue.push({ frame, capturedAtMs: now });
        while (
          this.uplinkQueue.length > 30 ||
          (this.uplinkQueue.length > 0 && now - this.uplinkQueue[0].capturedAtMs > 1200)
        ) {
          this.uplinkQueue.shift();
          this.uplinkDroppedTotal += 1;
          if (now - this.lastUplinkDropNotifyAt > 1000) {
            this.lastUplinkDropNotifyAt = now;
            this.callbacks.onUplinkDropped?.(this.uplinkDroppedTotal);
          }
        }
      }
    } else {
      this.preRollQueue.push({ frame, capturedAtMs: now });
      while (
        this.preRollQueue.length > 25 ||
        (this.preRollQueue.length > 0 && now - this.preRollQueue[0].capturedAtMs > 1200)
      ) {
        this.preRollQueue.shift();
      }
    }
  }

  private emitCapturedPcm16Frame(pcmBytes: Uint8Array, rawRms: number) {
    if (this.intentionalStop || this.capturePaused) return;
    if (pcmBytes.byteLength < 2 || pcmBytes.byteLength % 2 !== 0) return;
    this.markCaptureFrameReceived();
    const now = Date.now();
    const synthSpeaking = typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis.speaking;
    const isActivelyPlayingAudio = !this.audioControls.muted && this.audioControls.autoPlay &&
      (this.isPlayingTranslated || Boolean(this.activeEncodedAudio) || synthSpeaking);
    const isInCooldown = !isActivelyPlayingAudio && !this.audioControls.muted &&
      this.audioControls.autoPlay && now < this.lastPlayedUntil;
    const isPlayingOrCooldown = isActivelyPlayingAudio || isInCooldown;

    const effectiveOutputMode = this.getAudioOutputMode();
    if (effectiveOutputMode === 'headphones') this.setAudioGateState('FULL_DUPLEX');
    else if (isActivelyPlayingAudio) this.setAudioGateState('SPEAKING_TTS');
    else if (isInCooldown) this.setAudioGateState('COOLDOWN');
    else this.setAudioGateState('LISTENING');

    // Local VAD is diagnostic only. It must never decide whether a real microphone
    // frame is uploaded: missing a quiet syllable here used to send zero PCM to ASR.
    const zcr = computePcm16Zcr(pcmBytes);
    const gate = this.noiseGate.evaluateFrame(rawRms, now, isPlayingOrCooldown, zcr);
    this.noiseFloorRms = gate.noiseFloorRms;
    if (gate.justOpenedSpeech) {
      const onsetChannel = this.isBidirectional && this.activeChannel === 'AUTO' ? 'AUTO' :
        this.activeChannel === 'B' ? 'B' : 'A';
      const startedAtMs = typeof performance !== 'undefined' && Number.isFinite(performance.now()) ? performance.now() : now;
      markClientSpeechStart(this.clientLiveLatency, onsetChannel, startedAtMs);
    }
    // Continuous natural simultaneous interpretation: do NOT chop off the active translated sentence
    // while the user keeps speaking — adaptive queue pacing smoothly finishes and catches up.

    const channelByte = this.isBidirectional && this.activeChannel === 'AUTO' ? BIN_UP_AUTO :
      this.activeChannel === 'B' ? BIN_UP_B : BIN_UP_A;
    // Only an explicit user opt-out of barge-in (or speaker anti-echo mode) may mute capture during speaker playback.
    // In headphone full-duplex mode, capture ALWAYS stays open for simultaneous interpretation!
    const userRequestedHalfDuplex = shouldMuteMicrophoneDuringPlayback(
      effectiveOutputMode,
      isPlayingOrCooldown,
      effectiveOutputMode === 'headphones' ? true : this.audioControls.bargeInEnabled !== false,
    );
    if (userRequestedHalfDuplex) {
      if (now - this.lastAudioLevelReportAt >= 80) {
        this.lastAudioLevelReportAt = now;
        this.callbacks.onAudioLevel(0);
      }
      this.sendSinglePcmFrameOverWs(new Uint8Array(pcmBytes.byteLength), 0, channelByte, now);
      return;
    }
    const adapted = this.quietSpeechController.stepFromPostGainRms(rawRms, now);
    if (this.adaptiveGainNode && this.captureCtx) {
      try {
        this.adaptiveGainNode.gain.setTargetAtTime(adapted.nextGain, this.captureCtx.currentTime, 0.025);
      } catch {}
    }

    // Continuous Whisper-Safe Real-Time Passthrough:
    // NEVER replace quiet microphone audio with digital zero frames. The adaptive DSP chain
    // smoothly boosts whispered/distant speech while preserving room-floor headroom, and the
    // upstream flagship neural VAD handles speech segmentation without clipping soft voices.
    if (this.captureStartedAt === 0) {
      this.captureStartedAt = now;
      this.lastSpeechEnergyAt = now;
    }
    if (adapted.telemetry.speechActive || gate.isSpeechActive) {
      this.lastSpeechEnergyAt = now;
    }
    if (this.silenceStandbyActive) {
      this.silenceStandbyActive = false;
      this.callbacks.onStandbyStateChange?.(false);
    }

    if (now - this.lastAudioLevelReportAt >= 55) {
      this.lastAudioLevelReportAt = now;
      this.callbacks.onAudioLevel(Math.min(1, adapted.telemetry.rms * 4.2));
      this.callbacks.onAcousticTelemetry?.(adapted.telemetry);
    }
    this.sendSinglePcmFrameOverWs(pcmBytes, Math.max(rawRms, adapted.telemetry.rms), channelByte, now);
  }

  /**
   * Builds the broadcast-grade whisper-sensitive speech clarity DSP chain (<0.2ms group delay):
   * Mic -> 85Hz High-Pass -> 2.85kHz Consonant Presence (+3.5dB) -> Adaptive Auto-Gain -> 7.2kHz LPF -> Soft Limiter
   */
  private buildSpeechDspChain(ctx: AudioContext, source: MediaStreamAudioSourceNode): AudioNode {
    this.quietSpeechController.setNoisyRoomMode(Boolean(this.audioControls.noisyRoomMode));
    this.quietSpeechController.reset();
    const chain = buildAdaptiveQuietSpeechDspChain(ctx, source);
    this.adaptiveGainNode = chain.adaptiveGainNode;
    this.dspNodes = chain.nodes;
    return chain.outputNode;
  }

  private async startLocalLevelMeter() {
    if (!this.micStream || this.captureNode) return;
    const ctx = this.ensureCaptureContext();
    if (ctx.state !== 'running') await ctx.resume();
    if (ctx.state !== 'running') throw new Error('浏览器音频采集仍处于暂停状态。请重新点击开始并允许音频运行。');
    const src = ctx.createMediaStreamSource(this.micStream);
    const proc = ctx.createScriptProcessor(1024, 1, 1);
    const silent = ctx.createGain();
    silent.gain.value = 0;
    this.captureNode = proc;
    this.dspNodes = [src, silent];
    proc.onaudioprocess = (ev) => {
      const ch0 = ev.inputBuffer.getChannelData(0);
      let sum = 0;
      for (let i = 0; i < ch0.length; i++) sum += ch0[i] * ch0[i];
      const rms = Math.min(1, Math.sqrt(sum / ch0.length) * 3.8);
      this.markCaptureFrameReceived();
      const now = Date.now();
      if (now - this.lastAudioLevelReportAt >= 80) {
        this.lastAudioLevelReportAt = now;
        this.callbacks.onAudioLevel(rms);
      }
    };
    src.connect(proc);
    proc.connect(silent);
    silent.connect(ctx.destination);
    await this.waitForFirstCapturedFrame();
  }

  private async startPcm16Streaming() {
    if (!this.micStream || this.captureNode) return;
    const ctx = this.ensureCaptureContext();
    if (ctx.state !== 'running') await ctx.resume();
    if (ctx.state !== 'running') {
      throw new Error('浏览器麦克风音频上下文没有启动。请重新点击开始，保持页面处于前台。');
    }

    const src = ctx.createMediaStreamSource(this.micStream);
    const dspOut = this.buildSpeechDspChain(ctx, src);
    const silentSink = ctx.createGain();
    silentSink.gain.value = 0;
    this.dspNodes.push(silentSink);

    // Prefer off-main-thread AudioWorklet (20ms / 320-sample frames, zero UI jank!)
    if (typeof AudioWorkletNode !== 'undefined' && ctx.audioWorklet) {
      let worklet: AudioWorkletNode | null = null;
      let workletConnected = false;
      try {
        const blob = new Blob([PCM16_WORKLET_CODE], { type: 'application/javascript' });
        const blobUrl = URL.createObjectURL(blob);
        this.workletBlobUrl = blobUrl;
        await ctx.audioWorklet.addModule(blobUrl);
        if (this.intentionalStop || this.captureCtx !== ctx) return;
        worklet = new AudioWorkletNode(ctx, 'one-pcm16-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
        });
        worklet.port.onmessage = (ev: MessageEvent) => {
          const data = ev.data as { pcm?: ArrayBuffer; rms?: number };
          if (data?.pcm) this.emitCapturedPcm16Frame(new Uint8Array(data.pcm), Number(data.rms || 0));
        };
        this.captureNode = worklet;
        dspOut.connect(worklet);
        worklet.connect(silentSink);
        silentSink.connect(ctx.destination);
        workletConnected = true;
      } catch {
        if (worklet) {
          worklet.port.onmessage = null;
          try { worklet.disconnect(); } catch {}
        }
        if (this.captureNode === worklet) this.captureNode = null;
        if (this.workletBlobUrl) {
          try { URL.revokeObjectURL(this.workletBlobUrl); } catch {}
          this.workletBlobUrl = null;
        }
      }
      if (workletConnected && worklet) {
        // iOS Safari can accept an AudioWorklet graph yet fail to deliver process
        // callbacks on some device/browser combinations. Do not treat graph
        // construction as proof of microphone capture: fall back to the proven
        // ScriptProcessor path if the first real PCM frame never arrives.
        try {
          await this.waitForFirstCapturedFrame(1800);
          return;
        } catch {
          if (this.intentionalStop || this.captureCtx !== ctx) return;
          try {
            worklet.port.onmessage = null;
            worklet.disconnect();
          } catch {}
          if (this.captureNode === worklet) this.captureNode = null;
          try { dspOut.disconnect(worklet); } catch {}
          if (this.workletBlobUrl) {
            try { URL.revokeObjectURL(this.workletBlobUrl); } catch {}
            this.workletBlobUrl = null;
          }
          // Continue below and attach ScriptProcessor to the same live mic stream.
        }
      }
    }

    // Fallback for browsers without AudioWorklet: 512 frames (~10-32ms) with linear resampling
    const bufSize = ctx.sampleRate <= 24000 ? 512 : 1024;
    const proc = ctx.createScriptProcessor(bufSize, 1, 1);
    this.captureNode = proc;

    proc.onaudioprocess = (ev) => {
      const input = ev.inputBuffer.getChannelData(0);
      let sum = 0;
      for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
      const rawRms = Math.sqrt(sum / input.length);
      const pcm16 = downsampleLinearTo16kPcm16(input, ctx.sampleRate);
      this.emitCapturedPcm16Frame(new Uint8Array(pcm16.buffer), rawRms);
    };

    dspOut.connect(proc);
    proc.connect(silentSink);
    silentSink.connect(ctx.destination);
    await this.waitForFirstCapturedFrame();
  }

  /**
   * F2：只停麦克风采集（不断 WS、不动播放），供纯文本降级时调用。
   * 打字翻译继续走同一条 WS（text.translate），不需要再上行音频。
   */
  private stopMicCapture() {
    if (this.captureFrameWaiter) {
      const waiter = this.captureFrameWaiter;
      this.captureFrameWaiter = null;
      clearTimeout(waiter.timer);
      waiter.reject(new Error('麦克风采集已停止。'));
    }
    if (this.captureNode) {
      try {
        if ('port' in this.captureNode) {
          (this.captureNode as AudioWorkletNode).port.onmessage = null;
        }
        this.captureNode.disconnect();
      } catch {}
      this.captureNode = null;
    }
    for (const node of this.dspNodes) {
      try {
        node.disconnect();
      } catch {}
    }
    this.dspNodes = [];
    if (this.workletBlobUrl) {
      try {
        URL.revokeObjectURL(this.workletBlobUrl);
      } catch {}
      this.workletBlobUrl = null;
    }
    if (this.captureCtx) {
      try {
        void this.captureCtx.close().catch(() => {});
      } catch {}
      this.captureCtx = null;
    }
    this.detachMicrophoneTrackHandlers();
    if (this.micStream) {
      for (const t of this.micStream.getTracks()) t.stop();
      this.micStream = null;
    }
    this.preRollQueue = [];
  }

  /**
   * Schedule one bounded speculative request from the latest interim transcript.
   * We keep only one timer and sample at most once per second: SpeechRecognition
   * can emit many interim events per second, while the translation stream is
   * cumulative and each newer request supersedes the older preview.
   */
  private scheduleSpeculativeTranslationPreview() {
    if (
      this.speculativeTimer ||
      this.intentionalStop ||
      this.textOnlyChannels.size > 0 ||
      !this.lastSpeculativeText.trim()
    ) return;

    const delayMs = resolveSpeculativePreviewDelay(this.lastSpeculativeSentAt, Date.now());
    this.speculativeTimer = setTimeout(() => {
      this.speculativeTimer = null;
      const clean = this.lastSpeculativeText.trim();
      if (
        this.intentionalStop ||
        clean.length < 2 ||
        clean === this.lastSpeculativeSentText ||
        Date.now() - this.lastAuthoritativeDeltaAt < 850
      ) return;

      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;

      // Send actual activeChannel ('AUTO' | 'A' | 'B') so server resolves exact spoken language & direction!
      const previewChannel: 'AUTO' | 'A' | 'B' =
        this.activeChannel === 'A' || this.activeChannel === 'B' ? this.activeChannel : 'AUTO';
      try {
        ws.send(JSON.stringify({ type: 'interim.preview', channel: previewChannel, text: clean }));
        this.lastSpeculativeSentText = clean;
        this.lastSpeculativeSentAt = Date.now();
      } catch {}
      // If newer words already arrived while sending, ensure a trailing pass is armed
      if (this.lastSpeculativeText.trim() && this.lastSpeculativeText.trim() !== this.lastSpeculativeSentText) {
        this.scheduleSpeculativeTranslationPreview();
      }
    }, delayMs);
  }

  /**
   * Instant post-speech turbo flush: the exact moment the speaker finishes speaking
   * (SpeechRecognition isFinal OR 340ms micro-pause), immediately cancels debounce and
   * fires 0ms urgent preview + instant universal translation + TTS commit!
   */
  private flushSpeculativeInstant(cleanText: string, advanceOffsetTo?: number) {
    const clean = cleanText.trim();
    if (this.intentionalStop || this.capturePaused || clean.length < 2) return;
    if (Date.now() - this.lastAuthoritativeDeltaAt < 500) return;

    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    if (this.speculativeTimer) {
      clearTimeout(this.speculativeTimer);
      this.speculativeTimer = null;
    }
    if (this.speechEndFlushTimer) {
      clearTimeout(this.speechEndFlushTimer);
      this.speechEndFlushTimer = null;
    }

    const previewChannel: 'AUTO' | 'A' | 'B' =
      this.activeChannel === 'A' || this.activeChannel === 'B' ? this.activeChannel : 'AUTO';
    const commitDir: 'A' | 'B' = this.activeChannel === 'B' ? 'B' : 'A';
    const ch = this.channelTargets[commitDir];

    if (clean !== this.lastSpeculativeSentText) {
      try {
        ws.send(JSON.stringify({ type: 'interim.preview', channel: previewChannel, text: clean, urgent: true }));
        this.lastSpeculativeSentText = clean;
        this.lastSpeculativeSentAt = Date.now();
      } catch {}
    }

    if (
      this.instantTurboMode &&
      (clean !== this.lastTurboCommittedText || Date.now() - this.lastTurboCommittedAt > 3500)
    ) {
      this.lastTurboCommittedText = clean;
      this.lastTurboCommittedAt = Date.now();
      if (typeof advanceOffsetTo === 'number' && advanceOffsetTo > this.speechRecResultOffset) {
        this.speechRecResultOffset = advanceOffsetTo;
      }
      this.lastSpeculativeText = '';
      this.lastSpeculativeSentText = '';
      try {
        ws.send(
          JSON.stringify({
            type: 'text.translate',
            channel: commitDir,
            text: clean,
            sourceLanguage: ch.sourceLanguage,
            targetLanguage: ch.targetLanguage,
            speakerId: ch.speakerId,
            speakerLabel: ch.speakerLabel,
            speakAudio: Boolean(this.audioControls.autoPlay && !this.audioControls.muted),
          }),
        );
      } catch {}
    }
  }

  /**
   * Browser-native interim ASR accelerator for true simultaneous translate-while-speaking:
   * Captures spoken words immediately as they leave the user's mouth and streams `interim.preview`
   * to the server, which translates token-by-token (~140ms) bound to the channel's real `activeSegmentId`.
   * Authoritative Gemini Live deltas seamlessly supersede and finalize the exact same row in place.
   */
  private startSpeculativeSpeechHint() {
    try {
      if (this.speechRec || this.intentionalStop || this.capturePaused || this.textOnlyChannels.size > 0) return;
      const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (!SR) return;
      const rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      const locale = this.resolveSpeechRecLocale();
      this.speechRecLang = locale;
      this.speechRecResultOffset = 0;
      this.speechRecLatestResultCount = 0;
      rec.lang = locale;

      rec.onresult = (event: any) => {
        if (this.intentionalStop || this.capturePaused) return;
        const total = event.results?.length || 0;
        this.speechRecLatestResultCount = total;
        if (this.speechRecResultOffset > total) {
          this.speechRecResultOffset = 0;
        }
        // Never interfere when authoritative Gemini Live Translate is actively streaming this utterance.
        if (Date.now() - this.lastAuthoritativeDeltaAt < 850) return;

        // Read ONLY results from the current active turn (`speechRecResultOffset..total`)
        let liveText = '';
        let hasFinalSegment = false;
        for (let i = this.speechRecResultOffset; i < total; i++) {
          liveText += event.results[i]?.[0]?.transcript || '';
          if (event.results[i]?.isFinal) hasFinalSegment = true;
        }
        const clean = liveText.trim();
        if (clean.length < 2) return;
        const isSameText = clean === this.lastSpeculativeText;
        this.lastSpeculativeText = clean;

        if (!isSameText) {
          const dir: 'A' | 'B' = this.activeChannel === 'B' ? 'B' : 'A';
          const ch = this.channelTargets[dir];
          this.callbacks.onPartial({
            segmentId: 'spec_live',
            channel: dir,
            speakerId: ch.speakerId,
            speakerLabel: ch.speakerLabel,
            sourceText: clean,
            translatedText: '',
            sourceLanguage: ch.sourceLanguage,
            targetLanguage: ch.targetLanguage,
          });
        }

        if (this.speechEndFlushTimer) {
          clearTimeout(this.speechEndFlushTimer);
          this.speechEndFlushTimer = null;
        }

        // Instant zero-wait commit the millisecond SpeechRecognition marks the utterance final!
        if (hasFinalSegment && this.instantTurboMode) {
          this.flushSpeculativeInstant(clean, total);
          return;
        }

        if (!isSameText) {
          this.scheduleSpeculativeTranslationPreview();
        }

        // Snappy 340ms post-speech micro-pause flush: translates right after speaker finishes!
        if (this.instantTurboMode) {
          const capturedTotal = total;
          this.speechEndFlushTimer = setTimeout(() => {
            this.speechEndFlushTimer = null;
            if (this.lastSpeculativeText.trim() === clean) {
              this.flushSpeculativeInstant(clean, capturedTotal);
            }
          }, 340);
        }
      };

      rec.onend = () => {
        if (!this.intentionalStop && !this.capturePaused && this.speechRec === rec) {
          this.speechRecResultOffset = 0;
          this.speechRecLatestResultCount = 0;
          setTimeout(() => {
            if (!this.intentionalStop && !this.capturePaused && this.speechRec === rec) {
              try {
                rec.start();
              } catch {}
            }
          }, 220);
        }
      };

      rec.onerror = (evt: any) => {
        const errCode = String(evt?.error || '');
        // Stop futile restart loops on hard permission/capture conflicts (server parallel streaming ASR remains active!)
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed' || errCode === 'audio-capture') {
          if (this.speechRec === rec) {
            this.stopSpeculativeSpeechHint();
          }
        }
      };

      this.speechRec = rec;
      rec.start();
    } catch {}
  }

  private stopSpeculativeSpeechHint() {
    if (this.speculativeTimer) {
      clearTimeout(this.speculativeTimer);
      this.speculativeTimer = null;
    }
    if (this.speechEndFlushTimer) {
      clearTimeout(this.speechEndFlushTimer);
      this.speechEndFlushTimer = null;
    }
    if (this.speechRec) {
      const rec = this.speechRec;
      this.speechRec = null;
      this.speechRecLang = '';
      this.speechRecResultOffset = 0;
      this.speechRecLatestResultCount = 0;
      try {
        rec.onend = null;
        rec.onresult = null;
        rec.stop();
      } catch {}
    }
    this.lastSpeculativeText = '';
    this.lastSpeculativeSentText = '';
    this.lastSpeculativeSentAt = 0;
    this.lastAuthoritativeDeltaAt = 0;
  }

  public sendTextUtterance(text: string, speakAudio = true) {
    if (!text.trim()) return;
    const dir: 'A' | 'B' = this.activeChannel === 'B' ? 'B' : 'A';
    const ch = this.channelTargets[dir];
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: 'text.translate',
          channel: dir,
          text: text.trim(),
          sourceLanguage: ch.sourceLanguage,
          targetLanguage: ch.targetLanguage,
          speakerId: ch.speakerId,
          speakerLabel: ch.speakerLabel,
          offsetMs: Math.max(0, Date.now() - this.sessionStartMs),
          speakAudio,
        }),
      );
    }
  }

  public stop() {
    this.unbindDeviceChangeWatcher();
    this.intentionalStop = true;
    this.capturePaused = false;
    this.stopSpeculativeSpeechHint();
    this.clearKeepalive();
    if (this.captureFrameWaiter) {
      const waiter = this.captureFrameWaiter;
      this.captureFrameWaiter = null;
      clearTimeout(waiter.timer);
      waiter.reject(new Error('麦克风采集已停止。'));
    }
    this.preRollQueue = [];
    this.silencePreRollFrames = [];
    this.lastSpeechEnergyAt = 0;
    this.captureStartedAt = 0;
    if (this.silenceStandbyActive) {
      this.silenceStandbyActive = false;
      this.callbacks.onStandbyStateChange?.(false);
    }
    this.textOnlyChannels.clear();

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopPlayback();

    if (this.captureNode) {
      try {
        if ('port' in this.captureNode) {
          (this.captureNode as AudioWorkletNode).port.onmessage = null;
        }
        this.captureNode.disconnect();
      } catch {}
      this.captureNode = null;
    }
    for (const node of this.dspNodes) {
      try {
        node.disconnect();
      } catch {}
    }
    this.dspNodes = [];

    if (this.workletBlobUrl) {
      try {
        URL.revokeObjectURL(this.workletBlobUrl);
      } catch {}
      this.workletBlobUrl = null;
    }
    if (this.captureCtx) {
      try {
        void this.captureCtx.close();
      } catch {}
      this.captureCtx = null;
    }
    this.detachMicrophoneTrackHandlers();
    if (this.micStream) {
      for (const t of this.micStream.getTracks()) t.stop();
      this.micStream = null;
    }
    if (this.pc) {
      try {
        this.pc.close();
      } catch {}
      this.pc = null;
      this.dc = null;
    }
    if (this.remoteAudioEl) {
      this.remoteAudioEl.srcObject = null;
      this.remoteAudioEl = null;
    }
    // Capture oldWs locally so a fast restart never has its newly created WS closed by this timer!
    if (this.ws) {
      const oldWs = this.ws;
      this.ws = null;
      oldWs.onopen = null;
      oldWs.onmessage = null;
      oldWs.onerror = null;
      oldWs.onclose = null;
      try {
        if (oldWs.readyState === WebSocket.OPEN) {
          oldWs.send(JSON.stringify({ type: 'session.close' }));
        }
        setTimeout(() => {
          try {
            oldWs.close();
          } catch {}
        }, 250);
      } catch {}
    }
    this.callbacks.onAudioLevel(0);
    this.callbacks.onStatusChange('idle');
  }
}

/**
 * Resilient Chunked Audio Recording Uploader (Part 6.3):
 * - Captures microphone stream via MediaRecorder (supports WebM Opus on Chrome/Edge/Android & MP4 AAC on Safari/iOS).
 * - Uploads every 4 seconds with chunkIndex + SHA-256 checksum.
 * - Retries failed chunks automatically with backoff so long sessions survive temporary disconnects.
 */
interface PendingChunk {
  chunkIndex: number;
  blob: Blob;
  durationMs: number;
  attempts: number;
}

export class ChunkedRecordingUploader {
  private sessionId: string;
  private recordingId: string | undefined;
  private recorder: MediaRecorder | null = null;
  private mimeType = 'audio/webm';
  private chunkIndex = 0;
  private queue: PendingChunk[] = [];
  private flushPromise: Promise<void> | null = null;
  private paused = false;
  private stopping = false;
  private onUpdate: (info: { state: 'recording' | 'paused' | 'finalizing' | 'saved' | 'error'; recording?: InterpreterRecording; pendingChunks: number; error?: string }) => void;

  constructor(
    sessionId: string,
    onUpdate: (info: { state: 'recording' | 'paused' | 'finalizing' | 'saved' | 'error'; recording?: InterpreterRecording; pendingChunks: number; error?: string }) => void,
  ) {
    this.sessionId = sessionId;
    this.onUpdate = onUpdate;
  }

  public start(stream: MediaStream) {
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus',
    ];
    this.mimeType = candidates.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) || '';

    const recorder = this.mimeType
      ? new MediaRecorder(stream, { mimeType: this.mimeType })
      : new MediaRecorder(stream);
    if (!this.mimeType) {
      this.mimeType = recorder.mimeType || 'audio/webm';
    }
    this.recorder = recorder;
    this.chunkIndex = 0;
    this.paused = false;
    this.stopping = false;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.queue.push({
          chunkIndex: this.chunkIndex++,
          blob: ev.data,
          durationMs: 2000,
          attempts: 0,
        });
        void this.flushQueue();
      }
    };

    recorder.onerror = () => {
      if (!this.stopping) {
        this.onUpdate({
          state: 'error',
          pendingChunks: this.queue.length,
          error: '录音编码器异常，已保留已上传片段。',
        });
      }
    };

    recorder.start(2000);
    this.onUpdate({ state: 'recording', pendingChunks: this.queue.length });
  }

  public pause() {
    if (this.recorder && this.recorder.state === 'recording') {
      try {
        this.recorder.pause();
      } catch {
        // Safari/iOS older builds may not support MediaRecorder.pause(); degrade gracefully
      }
      this.paused = true;
      this.onUpdate({ state: 'paused', pendingChunks: this.queue.length });
    }
  }

  public resume() {
    if (this.recorder && this.recorder.state === 'paused') {
      try {
        this.recorder.resume();
      } catch {}
    }
    if (this.paused) {
      this.paused = false;
      this.onUpdate({ state: 'recording', pendingChunks: this.queue.length });
    }
  }

  private flushQueue(): Promise<void> {
    if (this.flushPromise) return this.flushPromise;
    this.flushPromise = this.runFlushLoop().finally(() => {
      this.flushPromise = null;
      // If more chunks arrived right as the loop exited, drain them immediately
      if (this.queue.length > 0) {
        void this.flushQueue();
      }
    });
    return this.flushPromise;
  }

  private async runFlushLoop(): Promise<void> {
    while (this.queue.length > 0) {
      const item = this.queue[0];
      const arrBuf = await item.blob.arrayBuffer();
      const sha = await sha256Hex(arrBuf);
      const audioBase64 = arrayBufferToBase64(arrBuf);

      try {
        const res = await fetch(apiUrl(`/api/interpreter/sessions/${encodeURIComponent(this.sessionId)}/recording/chunk`), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            recordingId: this.recordingId,
            chunkIndex: item.chunkIndex,
            mimeType: this.mimeType,
            durationMs: item.durationMs,
            audioBase64,
            sha256: sha,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
        if (data?.recording?.id) {
          this.recordingId = data.recording.id;
        }
        this.queue.shift();
        if (!this.stopping) {
          this.onUpdate({
            state: this.paused ? 'paused' : 'recording',
            recording: data.recording,
            pendingChunks: this.queue.length,
          });
        }
      } catch (err: any) {
        item.attempts++;
        if (item.attempts >= 8) {
          this.queue.shift();
          this.onUpdate({
            state: 'error',
            pendingChunks: this.queue.length,
            error: `录音分片 #${item.chunkIndex} 上传失败：${String(err?.message || err)}`,
          });
        } else {
          const backoffMs = Math.min(4000, 600 * Math.pow(1.6, item.attempts - 1));
          await new Promise((r) => setTimeout(r, backoffMs));
        }
      }
    }
  }

  private async drainAllPending(): Promise<void> {
    // Wait for any active flush + any newly queued tail chunks until queue is truly empty
    for (let guard = 0; guard < 12; guard++) {
      if (this.flushPromise) {
        await this.flushPromise;
      }
      if (this.queue.length === 0) break;
      await this.flushQueue();
    }
  }

  public async stopAndFinalize(): Promise<InterpreterRecording | null> {
    this.stopping = true;
    this.onUpdate({ state: 'finalizing', pendingChunks: this.queue.length });

    if (this.recorder && this.recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        const rec = this.recorder;
        if (!rec) return resolve();
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        rec.onstop = finish;
        setTimeout(finish, 3000);
        try {
          if (rec.state === 'recording') {
            try {
              rec.requestData();
            } catch {}
          }
          rec.stop();
        } catch {
          finish();
        }
      });
    }

    // Allow the final ondataavailable event microtask to enqueue, then strictly drain all uploads
    await new Promise((r) => setTimeout(r, 150));
    await this.drainAllPending();

    if (!this.recordingId) {
      this.onUpdate({ state: 'idle' as any, pendingChunks: 0 });
      return null;
    }
    try {
      const res = await fetch(apiUrl(`/api/interpreter/sessions/${encodeURIComponent(this.sessionId)}/recording/finalize`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ recordingId: this.recordingId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.recording) {
        this.onUpdate({ state: 'saved', recording: data.recording, pendingChunks: 0 });
        return data.recording as InterpreterRecording;
      }
      this.onUpdate({
        state: 'error',
        pendingChunks: 0,
        error: data?.error || `录音收尾失败 (HTTP ${res.status})`,
      });
    } catch (err: any) {
      this.onUpdate({ state: 'error', pendingChunks: this.queue.length, error: String(err?.message || err) });
    }
    return null;
  }
}
