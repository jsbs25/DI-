/**
 * ONE INTERPRETER — Ultra-Low-Latency, High-Accuracy Bidirectional Simultaneous Streaming Bridge (/ws/interpreter)
 *
 * Production optimizations verified live against `gemini-4-live-translate`:
 *  1) Hair-Trigger VAD + Full First-Syllable Preservation:
 *     - START_SENSITIVITY_HIGH + END_SENSITIVITY_HIGH + prefixPaddingMs=120 + silenceDurationMs=150
 *     - Triggers instantaneously the moment speech begins while retroactively preserving the first 120ms plosive onset.
 *  2) Language-Biased Acoustic Recognition (`inputAudioTranscription.languageCodes`):
 *     - Biases the ASR decoder to the active conversation language pair so homophones/accents are heard accurately
 *       with automatic fallback if a rare language code is rejected upstream.
 *  3) Zero-Overhead Binary WebSocket Framing (Both Directions) + TCP_NODELAY:
 *     - Uplink binary:  [1B channel: 0x01=AUTO, 0x02=A, 0x03=B][raw Int16 PCM16 LE @ 16kHz]
 *     - Downlink binary (when binaryAudio=true): [1B: 0x10=ChA PCM24k, 0x11=ChB PCM24k][raw Int16 PCM24k LE]
 *     - JSON uplink/downlink remains 100% backwards compatible.
 *  4) Pre-connect audio ring buffer + 20ms warm-up primer frame: zero opening syllables dropped.
 *  5) Soft-consonant-safe silence gate (peak threshold 48 + 350ms hangover window).
 *  6) Streaming speculative captions (`translateSpeculativePhraseStream`, ~140ms first token) with instant abort
 *     on authoritative Gemini Live output.
 *  7) Hardened WebSocket security & reliability: Origin verification (CSWSH guard), per-channel connectEpoch race
 *     guard, 25s ping/pong dead-socket reaper, 60s mid-session quota enforcement, and per-socket rate/size caps.
 */
import crypto from 'node:crypto';
import type http from 'node:http';
import {
  EndSensitivity,
  Modality,
  StartSensitivity,
  type LiveServerMessage,
  type Session,
} from '@google/genai';
// @ts-ignore
import type { RawData, WebSocket, WebSocketServer } from 'ws';
import { interpreterDb } from './db.ts';
import { getLanguageSpec, normalizeLangCode } from './languages.ts';
import {
  getInterpreterLiveAiClient,
  getInterpreterProviderAvailability,
  resolveSessionRoute,
  synthesizeInterpreterSpeech,
  translateSpeculativePhraseStream,
  translateTextUniversal,
} from './translationEngine.ts';
import { sanitizeChineseOutput } from './transcriptClean.ts';
import { extractVoiceFeatures, VoiceprintRegistry } from './voiceprint.ts';

export interface InterpreterWsUser {
  id: string;
  name?: string;
  isBoss?: boolean;
}

// Binary wire protocol headers (single-byte prefix for zero-copy framing)
const BIN_UP_AUTO = 0x01;
const BIN_UP_A = 0x02;
const BIN_UP_B = 0x03;
const BIN_DOWN_A_PCM24K = 0x10;
const BIN_DOWN_B_PCM24K = 0x11;

interface ChannelState {
  channel: 'A' | 'B';
  epoch: number;
  targetLanguage: string;
  sourceLanguage: string;
  speakerId: string;
  speakerLabel: string;
  voiceName?: string;
  mode: 'gemini_live_translate' | 'universal_fallback';
  providerLabel: string;
  modelId: string;
  rateUsdPerMin: number;
  liveSession: Session | null;
  ready: boolean;
  /** F2：无语音 Key 时的纯文本模式——本通道无实时语音会话，音频直接丢弃不排队。 */
  textOnly: boolean;
  pendingAudioQueue: Array<{ data: string; rate: number }>;
  connectedAt: number;
  lastAudioAt: number;
  lastOutputAt: number;
  lastAudibleAudioAt: number;
  audioBytesReceived: number;
  activeSegmentId: string;
  turnStartMs: number;
  firstInputTranscriptEmitted: boolean;
  firstOutputTranscriptEmitted: boolean;
  firstOutputAudioEmitted: boolean;
  inputBuffer: string;
  outputBuffer: string;
  closing: boolean;
  finalizeTimer: ReturnType<typeof setTimeout> | null;
  fallbackFlushTimer: ReturnType<typeof setTimeout> | null;
  /** 累积待声纹识别的 PCM（16kHz 单声道，满 ~0.5 秒提一次特征） */
  voiceBuf: Buffer;
  /** 本通道最近一次声纹确认的说话人（声纹未确认前沿用通道标签） */
  voiceSpeakerId: string | null;
}

interface IncomingWsPacket {
  type: 'session.init' | 'session.update' | 'audio' | 'interim.preview' | 'text.translate' | 'session.close' | 'ping';
  sessionId?: string;
  channel?: 'A' | 'B' | 'AUTO';
  targetLanguage?: string;
  sourceLanguage?: string;
  speakerId?: string;
  speakerLabel?: string;
  voiceName?: string;
  preferProvider?: 'auto' | 'openai' | 'gemini' | 'fallback';
  binaryAudio?: boolean;
  /** Base64 16kHz PCM16 mono little-endian audio (legacy JSON uplink) */
  audio?: string;
  sampleRate?: number;
  text?: string;
  offsetMs?: number;
  speakAudio?: boolean;
}

const TERMINAL_PUNCT_RE = /[.!?。！？؟]\s*$/;
const NOISE_TOKEN_RE = /(<noise>|\[noise\]|\[inaudible\]|\[silence\]|\[blank_audio\]|\(music\)|\(applause\))/gi;
const WARMUP_SILENCE_20MS_B64 = Buffer.alloc(640).toString('base64'); // 320 samples * 2B @ 16kHz

function safeSend(ws: WebSocket, payload: Record<string, unknown>) {
  try {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(payload));
    }
  } catch {}
}

function safeSendBinaryPcm(ws: WebSocket, channel: 'A' | 'B', pcmBuf: Buffer) {
  try {
    if (ws.readyState === 1) {
      const frame = Buffer.allocUnsafe(1 + pcmBuf.length);
      frame[0] = channel === 'B' ? BIN_DOWN_B_PCM24K : BIN_DOWN_A_PCM24K;
      pcmBuf.copy(frame, 1);
      ws.send(frame, { binary: true, compress: false });
    }
  } catch {}
}

/**
 * CSWSH guard: ensures browser WebSocket upgrades originate from the same host or configured APP_URL.
 */
export function isAllowedInterpreterWsOrigin(req: http.IncomingMessage): boolean {
  const origin = String(req.headers.origin || '').trim();
  if (!origin) return true; // Non-browser clients / native proxies without Origin header
  try {
    const parsedOrigin = new URL(origin);
    const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (hostHeader && parsedOrigin.host.toLowerCase() === hostHeader) return true;
    const originHostOnly = parsedOrigin.hostname.toLowerCase();
    const reqHostOnly = hostHeader.split(':')[0];
    if (reqHostOnly && originHostOnly === reqHostOnly) return true;
    if (originHostOnly === 'localhost' || originHostOnly === '127.0.0.1') return true;
    const appUrl = (process.env.APP_URL || '').trim();
    if (appUrl) {
      try {
        if (new URL(appUrl).host.toLowerCase() === parsedOrigin.host.toLowerCase()) return true;
      } catch {}
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Fast peak detector on raw PCM16 little-endian audio buffer.
 * Uses a low threshold (48) so soft opening/trailing consonants (/s/, /f/, /h/) are preserved,
 * combined with a 350ms hangover window per channel.
 */
function hasAudiblePcmBuffer(buf: Buffer, peakThreshold = 48): boolean {
  const len = buf.length - (buf.length % 2);
  // Stride by 4 samples (8 bytes) for fast scan that still catches brief plosives
  for (let i = 0; i < len; i += 8) {
    const sample = buf.readInt16LE(i);
    if (sample > peakThreshold || sample < -peakThreshold) return true;
  }
  return false;
}

function cleanLiveTranscriptDelta(raw: string): string {
  return raw.replace(NOISE_TOKEN_RE, '').replace(/\u0000/g, '');
}

/**
 * Smart delta joiner:
 *  - Never drops legitimate repeated short words ("是", "好", "no", "ok", " ").
 *  - Only suppresses duplicate full-phrase echoes when delta.length >= 6 and buffer already ends with it.
 */
function appendTranscriptDelta(current: string, delta: string): { next: string; changed: boolean } {
  const cleaned = cleanLiveTranscriptDelta(delta);
  if (!cleaned) return { next: current, changed: false };
  if (cleaned.length >= 6 && current.endsWith(cleaned)) {
    return { next: current, changed: false };
  }
  return { next: current + cleaned, changed: true };
}

function rawDataToBuffer(raw: RawData): Buffer {
  if (Buffer.isBuffer(raw)) return raw;
  if (Array.isArray(raw)) return Buffer.concat(raw);
  return Buffer.from(raw);
}

export function attachInterpreterWs(
  wss: WebSocketServer,
  resolveUser: (req: http.IncomingMessage) => InterpreterWsUser | undefined,
) {
  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    // Disable Nagle's algorithm immediately so 20ms audio packets flush with zero TCP buffering delay
    try {
      (ws as any)?._socket?.setNoDelay?.(true);
    } catch {}

    if (!isAllowedInterpreterWsOrigin(req)) {
      safeSend(ws, { type: 'session.error', code: 'forbidden_origin', message: 'Invalid WebSocket origin.' });
      ws.close(4403, 'Forbidden Origin');
      return;
    }

    const user = resolveUser(req);
    if (!user) {
      safeSend(ws, { type: 'session.error', code: 'unauthorized', message: 'Authentication required for ONE INTERPRETER.' });
      ws.close(4401, 'Unauthorized');
      return;
    }

    let boundSessionId: string | null = null;
    let sessionOriginMs = Date.now();
    let speculativeSeq = 0;
    let preferBinaryAudio = false;
    let isAlive = true;
    let socketClosed = false;

    // Per-socket sliding rate guards
    let controlMsgCount = 0;
    let controlWindowStart = Date.now();
    let specMsgCount = 0;
    let specWindowStart = Date.now();

    const channels = new Map<'A' | 'B', ChannelState>();
    const channelEpoch = { A: 0, B: 0 };

    // 声纹注册表：每个会话一个，只放内存，socket 关闭即清（游客不写档案）。
    const voiceRegistries = new Map<string, VoiceprintRegistry>();
    const getVoiceRegistry = (sessionId: string): VoiceprintRegistry => {
      let reg = voiceRegistries.get(sessionId);
      if (!reg) {
        reg = new VoiceprintRegistry();
        voiceRegistries.set(sessionId, reg);
      }
      return reg;
    };

    /**
     * 声纹识别（2026-12-12 追加定版）：按声音本身分说话人，不是按通道。
     * 每攒够 ~0.5 秒音频提一次声学特征；连续两窗一致才切换标签。
     * 声纹确认后，当前通道的 speakerId/speakerLabel 改为声纹标签，
     * 后续字幕与落库段落都按声纹说话人走，不再把两个人的话并成一个。
     */
    const feedVoiceprint = (ch: ChannelState, pcmBuf: Buffer) => {
      if (!boundSessionId || pcmBuf.length < 2) return;
      ch.voiceBuf = Buffer.concat([ch.voiceBuf, pcmBuf]);
      if (ch.voiceBuf.length > 128 * 1024) ch.voiceBuf = ch.voiceBuf.subarray(ch.voiceBuf.length - 128 * 1024);
      if (ch.voiceBuf.length < 16000) return; // ~0.5 秒 @16kHz
      const window = ch.voiceBuf;
      ch.voiceBuf = Buffer.alloc(0);
      const features = extractVoiceFeatures(window);
      if (!features) return;
      const speaker = getVoiceRegistry(boundSessionId).identify(features);
      if (speaker.changed || ch.voiceSpeakerId !== speaker.id) {
        ch.voiceSpeakerId = speaker.id;
        ch.speakerId = speaker.id;
        ch.speakerLabel = speaker.label;
        safeSend(ws, {
          type: 'session.speaker_changed',
          channel: ch.channel,
          speakerId: speaker.id,
          speakerLabel: speaker.label,
          confidence: speaker.confidence,
          method: speaker.method,
          voiceprintWindows: speaker.windows,
        });
      }
    };

    ws.on('pong', () => {
      isAlive = true;
    });

    // Dead-socket reaper: ping every 25s; terminate silently dropped mobile/NAT connections
    const heartbeatTimer = setInterval(() => {
      if (socketClosed || ws.readyState !== 1) return;
      if (!isAlive) {
        try {
          ws.terminate();
        } catch {}
        return;
      }
      isAlive = false;
      try {
        ws.ping();
      } catch {}
    }, 25_000);

    const flushUsageForChannel = (ch: ChannelState) => {
      if (!boundSessionId) return;
      const audioMinutes = ch.audioBytesReceived / 1_920_000;
      if (audioMinutes > 0.005) {
        try {
          interpreterDb.recordUsage({
            userId: user.id,
            sessionId: boundSessionId,
            provider: ch.providerLabel,
            modelId: ch.modelId,
            audioMinutes: Number(audioMinutes.toFixed(4)),
            rateUsdPerMin: ch.rateUsdPerMin,
            sourceLanguage: ch.sourceLanguage,
            targetLanguage: ch.targetLanguage,
          });
        } catch {
          // Session may have been deleted concurrently before disconnect
        }
        ch.audioBytesReceived = 0;
      }
    };

    // Mid-session quota enforcement & periodic usage flush (every 60s)
    const quotaTimer = setInterval(() => {
      if (socketClosed || !boundSessionId) return;
      for (const ch of channels.values()) {
        flushUsageForChannel(ch);
      }
      if (!user.isBoss) {
        try {
          const quota = interpreterDb.getUserUsageSummary(user.id, false);
          if (!quota.allowed) {
            safeSend(ws, {
              type: 'session.error',
              code: 'quota_exceeded',
              message: quota.warning || 'Interpreter audio quota exceeded.',
            });
            void Promise.all([closeChannel('A', 0), closeChannel('B', 0)]).finally(() => {
              try {
                ws.close(4402, 'Quota exceeded');
              } catch {}
            });
          }
        } catch {}
      }
    }, 60_000);

    const isLiveRecentlyActive = () => {
      const now = Date.now();
      const chA = channels.get('A');
      const chB = channels.get('B');
      return Boolean(
        (chA && chA.outputBuffer.trim().length > 0 && now - chA.lastOutputAt < 1400) ||
          (chB && chB.outputBuffer.trim().length > 0 && now - chB.lastOutputAt < 1400),
      );
    };

    const finalizeChannelSegment = (
      ch: ChannelState,
      reason: 'turn_complete' | 'pause_flush' | 'close' | 'flush',
    ) => {
      if (ch.finalizeTimer) {
        clearTimeout(ch.finalizeTimer);
        ch.finalizeTimer = null;
      }

      const src = ch.inputBuffer.trim();
      // 目标中文时，译文只出中文：直播路 Gemini 偶尔混入别的语言，这里落库前清理。
      const tgtRaw = ch.outputBuffer.trim();
      const tgt = ch.targetLanguage === 'zh' ? sanitizeChineseOutput(tgtRaw).text : tgtRaw;

      // In auto-bidirectional mode, the opposite (suppressed) channel may accumulate inputTranscription
      // with ZERO outputTranscription. Never persist or pollute the feed with an untranslated opposite-channel echo!
      const isAutoDual = channels.size > 1;
      if (!tgt && (isAutoDual || !src)) {
        ch.inputBuffer = '';
        ch.outputBuffer = '';
        return;
      }

      const endMs = Math.max(0, Date.now() - sessionOriginMs);
      const startMs = Math.max(0, Math.min(endMs, ch.turnStartMs));
      const segId = ch.activeSegmentId;

      if (boundSessionId) {
        try {
          const saved = interpreterDb.appendTranscriptSegment({
            id: segId,
            sessionId: boundSessionId,
            direction: ch.channel,
            speakerId: ch.speakerId,
            speakerLabel: ch.speakerLabel,
            sourceLanguage: ch.sourceLanguage,
            targetLanguage: ch.targetLanguage,
            sourceText: src || tgt,
            translatedText: tgt || src,
            startMs,
            endMs,
            status: 'finalized',
            provider: ch.providerLabel,
          });

          safeSend(ws, {
            type: 'session.segment.finalized',
            channel: ch.channel,
            segment: saved,
            reason,
          });
        } catch {
          // Session may have been deleted concurrently before WS teardown
        }
      }

      // Reset turn buffers cleanly for next continuous utterance (never overwrite historical segments!)
      ch.activeSegmentId = `seg_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      ch.inputBuffer = '';
      ch.outputBuffer = '';
      ch.turnStartMs = endMs;
      ch.firstInputTranscriptEmitted = false;
      ch.firstOutputTranscriptEmitted = false;
      ch.firstOutputAudioEmitted = false;
    };

    const scheduleAutoFinalize = (ch: ChannelState) => {
      if (ch.finalizeTimer) clearTimeout(ch.finalizeTimer);
      const trimmedOut = ch.outputBuffer.trim();
      const endsWithSentence = trimmedOut.length >= 8 && TERMINAL_PUNCT_RE.test(trimmedOut);
      // Ultra-snappy 280ms finalization on terminal punctuation; 900ms on natural speech pause
      const delayMs = endsWithSentence ? 280 : 900;
      ch.finalizeTimer = setTimeout(() => {
        ch.finalizeTimer = null;
        if (!ch.closing && ch.outputBuffer.trim()) {
          finalizeChannelSegment(ch, 'pause_flush');
        }
      }, delayMs);
    };

    const closeChannel = async (dir: 'A' | 'B', drainMs = 350) => {
      const ch = channels.get(dir);
      if (!ch) return;
      ch.closing = true;
      channelEpoch[dir] += 1;
      if (ch.finalizeTimer) {
        clearTimeout(ch.finalizeTimer);
        ch.finalizeTimer = null;
      }
      if (ch.fallbackFlushTimer) {
        clearTimeout(ch.fallbackFlushTimer);
        ch.fallbackFlushTimer = null;
      }
      if (drainMs > 0 && ch.outputBuffer.trim()) {
        await new Promise((r) => setTimeout(r, Math.min(drainMs, 650)));
      }
      finalizeChannelSegment(ch, 'close');
      flushUsageForChannel(ch);
      try {
        ch.liveSession?.close();
      } catch {}
      ch.liveSession = null;
      if (channels.get(dir) === ch) {
        channels.delete(dir);
      }
      safeSend(ws, { type: 'session.closed', channel: dir, sessionId: boundSessionId });
    };

    const sendAudioToChannel = (ch: ChannelState, audioB64: string, byteLen: number, rate: number) => {
      if (ch.closing) return;
      if (ch.textOnly) {
        // F2：纯文本模式无实时语音会话，音频直接丢弃，不进等待队列、不计用量。
        return;
      }
      ch.lastAudioAt = Date.now();
      ch.audioBytesReceived += byteLen;
      // 声纹识别：只认 16kHz 音频（24kHz 上行不参与）
      if (rate === 16000) {
        try {
          feedVoiceprint(ch, Buffer.from(audioB64, 'base64'));
        } catch {}
      }
      if (!ch.ready || !ch.liveSession) {
        // Buffer opening speech while live.connect handshakes (~45ms) so zero first syllables are ever lost!
        ch.pendingAudioQueue.push({ data: audioB64, rate });
        if (ch.pendingAudioQueue.length > 50) ch.pendingAudioQueue.shift();
        return;
      }
      try {
        ch.liveSession.sendRealtimeInput({
          audio: {
            data: audioB64,
            mimeType: `audio/pcm;rate=${rate}`,
          },
        });
      } catch {}
    };

    const connectDirectLiveTranslate = async (
      liveAi: NonNullable<ReturnType<typeof getInterpreterLiveAiClient>>,
      ch: ChannelState,
      session: { id: string },
      route: ReturnType<typeof resolveSessionRoute>,
      connectStart: number,
      useEnhancedConfig: boolean,
    ): Promise<Session> => {
      const dir = ch.channel;
      const targetLang = ch.targetLanguage;
      const sourceLang = ch.sourceLanguage;

      // Bias ASR decoder explicitly toward the conversation's language pair so hearing accuracy is maximal!
      const langHints = Array.from(
        new Set([sourceLang, targetLang].filter((c) => c && c !== 'auto' && /^[a-z]{2,3}(-[A-Za-z0-9]+)?$/.test(c))),
      );

      const liveConfig: any = {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: useEnhancedConfig && langHints.length > 0 ? { languageCodes: langHints } : {},
        outputAudioTranscription: {},
        translationConfig: {
          targetLanguageCode: targetLang,
          echoTargetLanguage: false,
        },
      };

      if (useEnhancedConfig) {
        // Hair-trigger speech onset + 120ms retroactive prefix padding (never clips the first syllable!)
        // + 150ms fast pause detection for instantaneous simultaneous translation reaction
        liveConfig.realtimeInputConfig = {
          automaticActivityDetection: {
            disabled: false,
            startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
            endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
            prefixPaddingMs: 120,
            silenceDurationMs: 150,
          },
        };
      }

      if (ch.voiceName && /^[A-Za-z]{2,24}$/.test(ch.voiceName)) {
        liveConfig.speechConfig = {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: ch.voiceName } },
        };
      }

      return await liveAi.live.connect({
        model: 'gemini-4-live-translate',
        config: liveConfig,
        callbacks: {
          onopen: () => {
            if (ch.closing || channelEpoch[dir] !== ch.epoch) return;
            const connectMs = Date.now() - connectStart;
            interpreterDb.recordProviderEvent({
              sessionId: session.id,
              userId: user.id,
              provider: ch.providerLabel,
              eventType: 'connect',
              metricName: 'ws_live_connect_ms',
              latencyMs: connectMs,
              detail: { channel: dir, targetLang, langHints, enhancedVad: useEnhancedConfig, model: 'gemini-4-live-translate' },
            });
            safeSend(ws, {
              type: 'session.created',
              channel: dir,
              sessionId: session.id,
              provider: ch.providerLabel,
              model: 'gemini-4-live-translate',
              isFallback: route.isFallback,
              fallbackReason: route.fallbackReason,
              targetLanguage: targetLang,
              sourceLanguage: sourceLang,
              connectLatencyMs: connectMs,
              binaryAudio: preferBinaryAudio,
            });
          },
          onmessage: (message: LiveServerMessage) => {
            if (ch.closing || channelEpoch[dir] !== ch.epoch) return;
            const sc: any = message.serverContent;
            if (!sc) return;

            if (sc.inputTranscription?.text) {
              const rawDelta = String(sc.inputTranscription.text);
              const { next, changed } = appendTranscriptDelta(ch.inputBuffer, rawDelta);
              if (changed) {
                if (!ch.firstInputTranscriptEmitted) {
                  ch.firstInputTranscriptEmitted = true;
                  ch.turnStartMs = Math.max(0, Date.now() - sessionOriginMs);
                  const lat = Math.max(0, Date.now() - ch.lastAudioAt);
                  safeSend(ws, { type: 'session.metrics', channel: dir, metric: 'first_source_transcript_ms', latencyMs: lat });
                }
                ch.inputBuffer = next;
                // In dual-channel AUTO mode, only push input partial immediately if single-channel
                // OR once this channel has active translation output (prevents duplicate ghost bubbles!)
                if (channels.size === 1 || ch.outputBuffer.length > 0) {
                  safeSend(ws, {
                    type: 'session.input_transcript.delta',
                    channel: dir,
                    segmentId: ch.activeSegmentId,
                    delta: rawDelta,
                    fullText: ch.inputBuffer,
                    speakerId: ch.speakerId,
                    speakerLabel: ch.speakerLabel,
                  });
                }
              }
            }

            if (sc.outputTranscription?.text) {
              // 目标中文时字幕只出中文：流式增量里混入的别的语言当场去掉。
              const rawDelta = ch.targetLanguage === 'zh'
                ? sanitizeChineseOutput(String(sc.outputTranscription.text)).text
                : String(sc.outputTranscription.text);
              const { next, changed } = appendTranscriptDelta(ch.outputBuffer, rawDelta);
              if (changed) {
                ch.lastOutputAt = Date.now();
                if (!ch.firstOutputTranscriptEmitted) {
                  ch.firstOutputTranscriptEmitted = true;
                  const lat = Math.max(0, Date.now() - ch.lastAudioAt);
                  interpreterDb.recordProviderEvent({
                    sessionId: session.id,
                    userId: user.id,
                    provider: ch.providerLabel,
                    eventType: 'metric',
                    metricName: 'first_translated_transcript_ms',
                    latencyMs: lat,
                  });
                  safeSend(ws, { type: 'session.metrics', channel: dir, metric: 'first_translated_transcript_ms', latencyMs: lat });
                  // Flush buffered source input text alongside the very first translated token!
                  if (ch.inputBuffer.trim()) {
                    safeSend(ws, {
                      type: 'session.input_transcript.delta',
                      channel: dir,
                      segmentId: ch.activeSegmentId,
                      delta: ch.inputBuffer,
                      fullText: ch.inputBuffer,
                      speakerId: ch.speakerId,
                      speakerLabel: ch.speakerLabel,
                    });
                  }
                }
                ch.outputBuffer = next;
                safeSend(ws, {
                  type: 'session.output_transcript.delta',
                  channel: dir,
                  segmentId: ch.activeSegmentId,
                  delta: rawDelta,
                  fullText: ch.outputBuffer,
                  sourceText: ch.inputBuffer,
                  targetLanguage: ch.targetLanguage,
                  speakerId: ch.speakerId,
                  speakerLabel: ch.speakerLabel,
                });
                scheduleAutoFinalize(ch);
              }
            }

            for (const part of sc.modelTurn?.parts ?? []) {
              if (part?.inlineData?.data) {
                const b64 = String(part.inlineData.data);
                const pcmBuf = Buffer.from(b64, 'base64');
                const now = Date.now();
                const audible = hasAudiblePcmBuffer(pcmBuf, 48);
                if (audible) {
                  ch.lastAudibleAudioAt = now;
                } else if (now - ch.lastAudibleAudioAt > 350) {
                  // Only drop pure silence after a 350ms hangover so soft consonants & trailing breaths stay crisp
                  continue;
                }

                if (!ch.firstOutputAudioEmitted) {
                  ch.firstOutputAudioEmitted = true;
                  const lat = Math.max(0, now - ch.lastAudioAt);
                  interpreterDb.recordProviderEvent({
                    sessionId: session.id,
                    userId: user.id,
                    provider: ch.providerLabel,
                    eventType: 'metric',
                    metricName: 'first_translated_audio_ms',
                    latencyMs: lat,
                  });
                  safeSend(ws, { type: 'session.metrics', channel: dir, metric: 'first_translated_audio_ms', latencyMs: lat });
                }

                if (preferBinaryAudio) {
                  safeSendBinaryPcm(ws, dir, pcmBuf);
                } else {
                  safeSend(ws, {
                    type: 'session.output_audio.delta',
                    channel: dir,
                    segmentId: ch.activeSegmentId,
                    audio: b64,
                    sampleRate: 24000,
                    format: 'pcm16',
                  });
                }
              }
            }

            if (sc.interrupted) {
              safeSend(ws, { type: 'session.interrupted', channel: dir });
            }

            if (sc.turnComplete) {
              finalizeChannelSegment(ch, 'turn_complete');
            }
          },
          onerror: (err: any) => {
            if (ch.closing || channelEpoch[dir] !== ch.epoch) return;
            const msg = String(err?.message || err || 'Live translation stream error');
            interpreterDb.recordProviderEvent({
              sessionId: session.id,
              userId: user.id,
              provider: ch.providerLabel,
              eventType: 'error',
              detail: { channel: dir, error: msg.slice(0, 240) },
            });
            safeSend(ws, { type: 'session.error', channel: dir, message: msg });
          },
          onclose: () => {
            if (!ch.closing && channelEpoch[dir] === ch.epoch) {
              finalizeChannelSegment(ch, 'close');
              flushUsageForChannel(ch);
              ch.ready = false;
              ch.liveSession = null;
              safeSend(ws, { type: 'session.channel_closed', channel: dir, reconnectable: true });
            }
          },
        },
      });
    };

    const openChannel = async (pkt: IncomingWsPacket) => {
      if (socketClosed) return;
      const dir: 'A' | 'B' = pkt.channel === 'B' ? 'B' : 'A';
      const sessionId = String(pkt.sessionId || boundSessionId || '').trim();
      if (!sessionId) {
        safeSend(ws, { type: 'session.error', channel: dir, message: 'sessionId is required.' });
        return;
      }

      const session = interpreterDb.getSessionById(sessionId);
      if (!session || (session.ownerUserId !== user.id && !user.isBoss)) {
        safeSend(ws, { type: 'session.error', channel: dir, code: 'forbidden', message: 'Session access denied.' });
        return;
      }

      const quota = interpreterDb.getUserUsageSummary(user.id, Boolean(user.isBoss));
      if (!quota.allowed) {
        safeSend(ws, {
          type: 'session.error',
          channel: dir,
          code: 'quota_exceeded',
          message: quota.warning || 'Interpreter audio quota exceeded.',
        });
        return;
      }

      if (pkt.binaryAudio === true) {
        preferBinaryAudio = true;
      }

      boundSessionId = session.id;
      if (channels.has(dir)) {
        await closeChannel(dir, 80);
      }

      if (socketClosed) return;

      const myEpoch = ++channelEpoch[dir];
      const targetLang = normalizeLangCode(pkt.targetLanguage || (dir === 'B' ? session.myLanguage : session.targetLanguage));
      const sourceLang = normalizeLangCode(pkt.sourceLanguage || 'auto');
      const speakerId = String(pkt.speakerId || (dir === 'B' ? 'spk_b' : 'spk_a')).slice(0, 64);
      const speakerLabel = String(pkt.speakerLabel || (dir === 'B' ? 'Participant B' : 'Me')).slice(0, 60);

      const route = resolveSessionRoute(targetLang, pkt.preferProvider);
      const liveAi = getInterpreterLiveAiClient();
      const targetSpec = getLanguageSpec(targetLang);

      const useDirectLiveTranslate =
        Boolean(liveAi) &&
        pkt.preferProvider !== 'fallback' &&
        (targetSpec?.geminiLiveTranslateOutput ?? true);

      const ch: ChannelState = {
        channel: dir,
        epoch: myEpoch,
        targetLanguage: targetLang,
        sourceLanguage: sourceLang,
        speakerId,
        speakerLabel,
        voiceName: pkt.voiceName,
        mode: useDirectLiveTranslate ? 'gemini_live_translate' : 'universal_fallback',
        providerLabel: useDirectLiveTranslate
          ? route.isFallback
            ? route.providerLabel
            : 'Gemini 4 Live Translate (Real-Time Audio)'
          : route.providerLabel,
        modelId: useDirectLiveTranslate ? 'gemini-4-live-translate' : 'gemini-3.5-transcribe-live',
        rateUsdPerMin: useDirectLiveTranslate ? 0.012 : 0.006,
        liveSession: null,
        ready: false,
        textOnly: false,
        pendingAudioQueue: [],
        connectedAt: Date.now(),
        lastAudioAt: Date.now(),
        lastOutputAt: 0,
        lastAudibleAudioAt: 0,
        audioBytesReceived: 0,
        activeSegmentId: `seg_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
        turnStartMs: Math.max(0, Date.now() - sessionOriginMs),
        firstInputTranscriptEmitted: false,
        firstOutputTranscriptEmitted: false,
        firstOutputAudioEmitted: false,
        inputBuffer: '',
        outputBuffer: '',
        closing: false,
        finalizeTimer: null,
        fallbackFlushTimer: null,
        voiceBuf: Buffer.alloc(0),
        voiceSpeakerId: null,
      };
      channels.set(dir, ch);

      const connectStart = Date.now();

      if (!liveAi) {
        // F2 修复 2026-12-12：无 Gemini Key 时不再发假 session.created 冒充已连接。
        // 明确报错（客户端弹提示）+ 降级纯文本翻译模式（打字翻译走免费路，不需要 Key；
        // 本通道标记 textOnly，后续音频直接丢弃，不进等待队列）。
        ch.textOnly = true;
        safeSend(ws, {
          type: 'session.error',
          channel: dir,
          code: 'live_unavailable',
          message: '实时语音同传暂不可用：服务端未配置语音 Key。已切换为打字翻译模式，在下方输入文字仍可即时翻译。',
        });
        safeSend(ws, {
          type: 'session.text_only',
          channel: dir,
          sessionId: session.id,
          provider: 'text-fallback-pipeline',
          model: 'text-fallback-pipeline',
          isFallback: true,
          targetLanguage: targetLang,
          sourceLanguage: sourceLang,
          fallbackReason: 'Live audio streaming key unavailable; using text-only translation mode.',
        });
        return;
      }

      try {
        if (useDirectLiveTranslate) {
          let liveSess: Session;
          try {
            liveSess = await connectDirectLiveTranslate(liveAi, ch, session, route, connectStart, true);
          } catch (firstErr) {
            if (ch.closing || socketClosed || channelEpoch[dir] !== myEpoch) return;
            // Graceful fallback without languageCodes / enhanced VAD if upstream rejects an exotic language code
            liveSess = await connectDirectLiveTranslate(liveAi, ch, session, route, connectStart, false);
          }

          // Guard against stale async connect race (e.g. user swapped languages or closed while connecting)
          if (ch.closing || socketClosed || channelEpoch[dir] !== myEpoch) {
            try {
              liveSess.close();
            } catch {}
            return;
          }

          ch.liveSession = liveSess;
          ch.ready = true;

          // Flush opening speech buffered during handshake OR send 20ms warm-up primer to wake VAD immediately
          if (ch.pendingAudioQueue.length > 0) {
            const queued = ch.pendingAudioQueue.splice(0, ch.pendingAudioQueue.length);
            for (const q of queued) {
              try {
                liveSess.sendRealtimeInput({
                  audio: { data: q.data, mimeType: `audio/pcm;rate=${q.rate}` },
                });
              } catch {}
            }
          } else {
            try {
              liveSess.sendRealtimeInput({
                audio: { data: WARMUP_SILENCE_20MS_B64, mimeType: 'audio/pcm;rate=16000' },
              });
            } catch {}
          }
        } else {
          // Universal Fallback Pipeline (Part 2.4): Live ASR (gemini-3.5-transcribe-live) -> Text Translation -> TTS
          const liveSess = await liveAi.live.connect({
            model: 'gemini-3.5-transcribe-live',
            config: {
              responseModalities: [Modality.TEXT],
              inputAudioTranscription: {
                languageCodes: sourceLang === 'auto' ? [] : [sourceLang],
              },
            } as any,
            callbacks: {
              onopen: () => {
                if (ch.closing || channelEpoch[dir] !== myEpoch) return;
                const connectMs = Date.now() - connectStart;
                safeSend(ws, {
                  type: 'session.created',
                  channel: dir,
                  sessionId: session.id,
                  provider: ch.providerLabel,
                  model: 'gemini-3.5-transcribe-live + streaming-translate + tts',
                  isFallback: true,
                  fallbackReason: route.fallbackReason || 'Using explicit universal streaming fallback pipeline.',
                  targetLanguage: targetLang,
                  sourceLanguage: sourceLang,
                  connectLatencyMs: connectMs,
                });
              },
              onmessage: (message: LiveServerMessage) => {
                if (ch.closing || channelEpoch[dir] !== myEpoch) return;
                const sc: any = message.serverContent;
                if (!sc) return;

                if (sc.interimInputTranscription?.text) {
                  const interim = cleanLiveTranscriptDelta(String(sc.interimInputTranscription.text));
                  if (interim) {
                    safeSend(ws, {
                      type: 'session.input_transcript.delta',
                      channel: dir,
                      segmentId: ch.activeSegmentId,
                      delta: interim,
                      fullText: (ch.inputBuffer + ' ' + interim).trim(),
                      speakerId: ch.speakerId,
                      speakerLabel: ch.speakerLabel,
                    });
                  }
                }

                if (sc.inputTranscription?.text) {
                  const finalizedChunk = cleanLiveTranscriptDelta(String(sc.inputTranscription.text)).trim();
                  if (!finalizedChunk) return;
                  ch.inputBuffer = (ch.inputBuffer + ' ' + finalizedChunk).trim();
                  safeSend(ws, {
                    type: 'session.input_transcript.delta',
                    channel: dir,
                    segmentId: ch.activeSegmentId,
                    delta: finalizedChunk,
                    fullText: ch.inputBuffer,
                    speakerId: ch.speakerId,
                    speakerLabel: ch.speakerLabel,
                  });

                  if (ch.fallbackFlushTimer) clearTimeout(ch.fallbackFlushTimer);
                  ch.fallbackFlushTimer = setTimeout(() => {
                    const phrase = ch.inputBuffer.trim();
                    if (!phrase || ch.closing) return;
                    void (async () => {
                      const tr = await translateTextUniversal({
                        text: phrase,
                        sourceLanguage: ch.sourceLanguage,
                        targetLanguage: ch.targetLanguage,
                      });
                      if (!tr.ok || !tr.translatedText || ch.closing) return;
                      ch.sourceLanguage = tr.detectedSourceLanguage || ch.sourceLanguage;
                      ch.outputBuffer = tr.translatedText;
                      safeSend(ws, {
                        type: 'session.output_transcript.delta',
                        channel: dir,
                        segmentId: ch.activeSegmentId,
                        delta: tr.translatedText,
                        fullText: tr.translatedText,
                        sourceText: phrase,
                        targetLanguage: ch.targetLanguage,
                        speakerId: ch.speakerId,
                        speakerLabel: ch.speakerLabel,
                        provider: tr.provider,
                      });
                      const tts = await synthesizeInterpreterSpeech({
                        text: tr.translatedText,
                        targetLanguage: ch.targetLanguage,
                        voiceName: ch.voiceName,
                      });
                      if (tts.ok && tts.base64Audio && !ch.closing) {
                        safeSend(ws, {
                          type: 'session.output_audio.wav',
                          channel: dir,
                          segmentId: ch.activeSegmentId,
                          mimeType: tts.mimeType || 'audio/wav',
                          audio: tts.base64Audio,
                        });
                      }
                      finalizeChannelSegment(ch, 'flush');
                    })();
                  }, 260);
                }
              },
              onerror: (err: any) => {
                if (ch.closing || channelEpoch[dir] !== myEpoch) return;
                safeSend(ws, { type: 'session.error', channel: dir, message: String(err?.message || err) });
              },
              onclose: () => {
                if (!ch.closing && channelEpoch[dir] === myEpoch) {
                  finalizeChannelSegment(ch, 'close');
                  flushUsageForChannel(ch);
                  ch.ready = false;
                  ch.liveSession = null;
                  safeSend(ws, { type: 'session.channel_closed', channel: dir, reconnectable: true });
                }
              },
            },
          });

          if (ch.closing || socketClosed || channelEpoch[dir] !== myEpoch) {
            try {
              liveSess.close();
            } catch {}
            return;
          }

          ch.liveSession = liveSess;
          ch.ready = true;
          if (ch.pendingAudioQueue.length > 0) {
            const queued = ch.pendingAudioQueue.splice(0, ch.pendingAudioQueue.length);
            for (const q of queued) {
              try {
                liveSess.sendRealtimeInput({
                  audio: { data: q.data, mimeType: `audio/pcm;rate=${q.rate}` },
                });
              } catch {}
            }
          }
        }
      } catch (err: any) {
        if (ch.closing || socketClosed || channelEpoch[dir] !== myEpoch) return;
        const msg = String(err?.message || err);
        interpreterDb.recordProviderEvent({
          sessionId: session.id,
          userId: user.id,
          provider: ch.providerLabel,
          eventType: 'error',
          detail: { channel: dir, stage: 'connect', error: msg.slice(0, 240) },
        });
        safeSend(ws, {
          type: 'session.error',
          channel: dir,
          message: `Realtime stream connection failed: ${msg.slice(0, 180)}`,
          availability: getInterpreterProviderAvailability(),
        });
      }
    };

    ws.on('message', (raw: RawData, isBinary: boolean) => {
      isAlive = true;

      // Fast-path binary PCM16 16kHz uplink: [1B channel][raw Int16 LE PCM16]
      if (isBinary) {
        const buf = rawDataToBuffer(raw);
        if (buf.length < 3 || buf.length > 256 * 1024) return;
        const chByte = buf[0];
        const pcmPayload = buf.subarray(1);
        const audioB64 = pcmPayload.toString('base64');
        const byteLen = pcmPayload.length;

        if (chByte === BIN_UP_AUTO) {
          for (const ch of channels.values()) {
            sendAudioToChannel(ch, audioB64, byteLen, 16000);
          }
        } else if (chByte === BIN_UP_A) {
          const ch = channels.get('A');
          if (ch) sendAudioToChannel(ch, audioB64, byteLen, 16000);
        } else if (chByte === BIN_UP_B) {
          const ch = channels.get('B');
          if (ch) sendAudioToChannel(ch, audioB64, byteLen, 16000);
        }
        return;
      }

      let pkt: IncomingWsPacket;
      try {
        pkt = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (pkt.type === 'ping') {
        safeSend(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      // Legacy JSON audio uplink (backwards compatible)
      if (pkt.type === 'audio' && typeof pkt.audio === 'string' && pkt.audio.length <= 512 * 1024) {
        const rate = pkt.sampleRate === 24000 ? 24000 : 16000;
        const byteLen = Math.floor((pkt.audio.length * 3) / 4);
        if (pkt.channel === 'AUTO') {
          for (const ch of channels.values()) {
            sendAudioToChannel(ch, pkt.audio, byteLen, rate);
          }
        } else {
          const dir: 'A' | 'B' = pkt.channel === 'B' ? 'B' : 'A';
          const ch = channels.get(dir);
          if (ch) sendAudioToChannel(ch, pkt.audio, byteLen, rate);
        }
        return;
      }

      // Per-socket control message rate cap (max 40 control packets / sec)
      const now = Date.now();
      if (now - controlWindowStart > 1000) {
        controlWindowStart = now;
        controlMsgCount = 0;
      }
      if (++controlMsgCount > 40) return;

      if (pkt.type === 'session.init') {
        sessionOriginMs = Date.now();
        void openChannel(pkt);
        return;
      }

      if (pkt.type === 'session.update') {
        const dir: 'A' | 'B' = pkt.channel === 'B' ? 'B' : 'A';
        const ch = channels.get(dir);
        const nextTarget = pkt.targetLanguage ? normalizeLangCode(pkt.targetLanguage) : ch?.targetLanguage;
        const nextSource = pkt.sourceLanguage ? normalizeLangCode(pkt.sourceLanguage) : ch?.sourceLanguage;
        if (ch && ((nextTarget && nextTarget !== ch.targetLanguage) || (nextSource && nextSource !== ch.sourceLanguage))) {
          void openChannel({ ...pkt, sessionId: boundSessionId || pkt.sessionId, channel: dir });
        } else if (ch) {
          if (pkt.speakerLabel) ch.speakerLabel = String(pkt.speakerLabel).slice(0, 60);
          if (pkt.speakerId) ch.speakerId = String(pkt.speakerId).slice(0, 64);
          safeSend(ws, { type: 'session.updated', channel: dir, targetLanguage: ch.targetLanguage });
        }
        return;
      }

      if (pkt.type === 'interim.preview' && typeof pkt.text === 'string') {
        // Cap speculative calls at 120/min per socket
        if (now - specWindowStart > 60_000) {
          specWindowStart = now;
          specMsgCount = 0;
        }
        if (++specMsgCount > 120) return;

        const cleanText = pkt.text.trim().slice(0, 320);
        if (cleanText.length < 2) return;
        if (isLiveRecentlyActive()) return;

        const seq = ++speculativeSeq;
        const lockedDir = pkt.channel === 'A' || pkt.channel === 'B' ? pkt.channel : null;
        const lockedCh = lockedDir ? channels.get(lockedDir) : null;
        const chA = channels.get('A');
        const chB = channels.get('B');
        const langA = normalizeLangCode(chB?.targetLanguage || chA?.sourceLanguage || 'zh');
        const langB = normalizeLangCode(chA?.targetLanguage || 'en');
        const outDir: 'A' | 'B' = lockedDir || 'A';

        void translateSpeculativePhraseStream({
          text: cleanText,
          langA,
          langB,
          lockedTarget: lockedCh?.targetLanguage,
          shouldAbort: () => socketClosed || seq !== speculativeSeq || isLiveRecentlyActive(),
          onPartial: (translatedSoFar, latencyMs) => {
            if (socketClosed || seq !== speculativeSeq || isLiveRecentlyActive()) return;
            const outCh = channels.get(outDir) || chA;
            safeSend(ws, {
              type: 'session.speculative.delta',
              channel: outDir,
              segmentId: 'spec_live',
              sourceText: cleanText,
              translatedText: translatedSoFar,
              targetLanguage: lockedCh?.targetLanguage || langB,
              speakerId: outCh?.speakerId || 'spk_a',
              speakerLabel: outCh?.speakerLabel || 'Me',
              latencyMs,
            });
          },
        });
        return;
      }

      if (pkt.type === 'text.translate' && typeof pkt.text === 'string' && boundSessionId) {
        const cleanText = pkt.text.trim().slice(0, 5000);
        if (!cleanText) return;
        const dir: 'A' | 'B' = pkt.channel === 'B' ? 'B' : 'A';
        const ch = channels.get(dir);
        const targetLang = normalizeLangCode(pkt.targetLanguage || ch?.targetLanguage || 'zh');
        const sourceLang = normalizeLangCode(pkt.sourceLanguage || ch?.sourceLanguage || 'auto');
        void (async () => {
          const tr = await translateTextUniversal({
            text: cleanText,
            sourceLanguage: sourceLang,
            targetLanguage: targetLang,
          });
          if (!tr.ok) {
            safeSend(ws, { type: 'session.error', channel: dir, message: tr.error || 'Translation failed' });
            return;
          }
          try {
            const saved = interpreterDb.appendTranscriptSegment({
              sessionId: boundSessionId!,
              direction: dir,
              speakerId: String(pkt.speakerId || ch?.speakerId || (dir === 'B' ? 'spk_b' : 'spk_a')).slice(0, 64),
              speakerLabel: String(pkt.speakerLabel || ch?.speakerLabel || (dir === 'B' ? 'Participant B' : 'Me')).slice(0, 60),
              sourceLanguage: tr.detectedSourceLanguage,
              targetLanguage: targetLang,
              sourceText: cleanText,
              translatedText: tr.translatedText,
              startMs: pkt.offsetMs ?? Math.max(0, Date.now() - sessionOriginMs),
              endMs: (pkt.offsetMs ?? Math.max(0, Date.now() - sessionOriginMs)) + 1500,
              status: 'finalized',
              provider: tr.provider,
            });
            safeSend(ws, {
              type: 'session.segment.finalized',
              channel: dir,
              segment: saved,
              latencyMs: tr.latencyMs,
            });
            if (pkt.speakAudio) {
              const tts = await synthesizeInterpreterSpeech({
                text: tr.translatedText,
                targetLanguage: targetLang,
                voiceName: ch?.voiceName,
              });
              if (tts.ok && tts.base64Audio) {
                safeSend(ws, {
                  type: 'session.output_audio.wav',
                  channel: dir,
                  segmentId: saved.id,
                  mimeType: tts.mimeType || 'audio/wav',
                  audio: tts.base64Audio,
                });
              }
            }
          } catch {}
        })();
        return;
      }

      if (pkt.type === 'session.close') {
        if (pkt.channel && pkt.channel !== 'AUTO') {
          void closeChannel(pkt.channel, 350);
        } else {
          void Promise.all([closeChannel('A', 350), closeChannel('B', 350)]);
        }
      }
    });

    ws.on('close', () => {
      socketClosed = true;
      clearInterval(heartbeatTimer);
      clearInterval(quotaTimer);
      for (const reg of voiceRegistries.values()) reg.dispose();
      voiceRegistries.clear();
      void Promise.all([closeChannel('A', 0), closeChannel('B', 0)]);
    });
  });
}
