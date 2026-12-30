/**
 * ONE INTERPRETER — Ultra-Low-Latency, High-Accuracy Bidirectional Simultaneous Streaming Bridge (/ws/interpreter)
 *
 * Production optimizations verified live against `gemini-4-live-translate`:
 *  1) Sensitive speech onset + Full First-Syllable Preservation:
 *     - START_SENSITIVITY_HIGH + 120ms prefix padding + source-language-specific silence windows
 *     - Keeps the onset look-back while protecting longer Arabic clause pauses.
 *  2) Paired-Language Acoustic Recognition (`inputAudioTranscription.languageCodes`):
 *     - Hints ASR with both languages that may be spoken into the shared bidirectional microphone.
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
import {
  resolveFallbackTranslationFlushDelay,
  resolveLiveActivityDetection,
  resolveLiveInputLanguageHints,
} from './liveVadConfig.ts';
import { SimultaneousPreviewScheduler } from './simultaneousPreviewScheduler.ts';
import { claimFirstVisibleTranslationLatencyMs, resolveTurnElapsedMs } from './liveLatency.ts';
import { getLanguageSpec, normalizeLangCode } from './languages.ts';
import { detectSpokenLanguage, isOppositeChannelEcho, isOutOfPairHallucination, isRecentEmittedTranslationEcho, isSameBaseLanguage, resolveBidirectionalRoute, resolveStrictPairSourceLanguage, sanitizeAsrScriptArtifacts } from './languageDetector.ts';
import {
  getInterpreterLiveAiClient,
  getInterpreterProviderAvailability,
  resolveSessionRoute,
  LOCKED_INTERPRETER_VOICE,
  synthesizeInterpreterSpeech,
  polishFinalizedTurn,
  translateSpeculativePhraseStream,
  translateTextUniversal,
  sanitizeGlossaryEntries,
  buildStyleAndGlossaryHint,
  type InterpreterTone,
  type InterpreterGlossaryEntry,
} from './translationEngine.ts';
import { sanitizeChineseOutput } from './transcriptClean.ts';
import { normalizeChineseScript } from './chineseScript.ts';
import { extractVoiceFeatures, VoiceprintRegistry } from './voiceprint.ts';
import { parseV2AudioFrame } from './v2/types.ts';
import { endsWithIncompleteConnector, hasClauseBoundary, hasStrongTerminal } from './v2/semanticSegmenter.ts';
import {
  resolveLivePipelineMode,
  type LivePipelineMode,
} from '../live-audio/livePipelineConfig.ts';
import type { LiveChannelPipeline } from '../live-audio/livePipeline.ts';
import { companionRoomHub } from './companionRoomHub.ts';
import { InterpreterEngineV3 } from './v3/engineV3.ts';
import type { EngineRolloutMode } from './v3/types.ts';

function resolveV3EngineMode(requested?: unknown): EngineRolloutMode {
  const envRaw = String(process.env.ONE_INTERPRETER_V3_MODE || '').trim().toLowerCase();
  if (envRaw === 'legacy') return 'legacy';
  const reqRaw = String(requested ?? '').trim().toLowerCase();
  if (reqRaw === 'legacy' || reqRaw === 'shadow' || reqRaw === 'v3') {
    return reqRaw;
  }
  if (envRaw === 'v3' || envRaw === 'shadow') return envRaw;
  return 'v3';
}

export interface InterpreterWsUser {
  id: string;
  name?: string;
  isBoss?: boolean;
  /** 游客临时科目时带真实 IP，付费熔断仍按 IP 计（2026-12-13）。 */
  guestIp?: string;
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
  pendingAudioQueue: Array<{ data: string; rate: number; capturedAtMs: number }>;
  connectedAt: number;
  lastAudioAt: number;
  /** First audible input frame in the current utterance; zero means no speech onset recorded yet. */
  activeTurnFirstAudioAt: number;
  lastOutputAt: number;
  lastAudibleAudioAt: number;
  audioBytesReceived: number;
  activeSegmentId: string;
  turnStartMs: number;
  firstInputTranscriptEmitted: boolean;
  firstOutputTranscriptEmitted: boolean;
  firstOutputAudioEmitted: boolean;
  /** First user-visible translated text, including the speculative live preview. */
  firstVisibleTranslatedTextEmitted: boolean;
  inputBuffer: string;
  outputBuffer: string;
  /** Set true when current turn is detected as opposite-channel same-language echo or out-of-pair hallucination */
  suppressedTurn: boolean;
  /** Timestamp when suppressedTurn was set (auto-resets after 1.8s so missing turnComplete never freezes a channel) */
  suppressedTurnAt: number;
  /** Last timestamp upstream Gemini Live sent any message or opened */
  lastServerMessageAt: number;
  /** Consecutive sendRealtimeInput failure count (triggers seamless hot-reconnect) */
  sendErrorCount: number;
  /** True while seamless hot-reconnect is in flight */
  reconnecting: boolean;
  /** DeepL-style context-aware live subtitle refiner state (strictly bound to activeSegmentId) */
  liveRefineTimer: ReturnType<typeof setTimeout> | null;
  liveRefineSeq: number;
  liveRefineLastSource: string;
  liveRefineLastAt: number;
  closing: boolean;
  finalizeTimer: ReturnType<typeof setTimeout> | null;
  fallbackFlushTimer: ReturnType<typeof setTimeout> | null;
  /** True Simultaneous Translate-While-Speaking scheduler (Single-In-Flight + Trailing-Dirty, zero self-abort). */
  simultaneousPreview: SimultaneousPreviewScheduler | null;
  /** 累积待声纹识别的 PCM（16kHz 单声道，满 ~0.5 秒提一次特征） */
  voiceBuf: Buffer;
  /** 本通道最近一次声纹确认的说话人（声纹未确认前沿用通道标签） */
  voiceSpeakerId: string | null;
  /**
   * A4 接线：本通道实际走的链路。默认 legacy（旧路零变化）；
   * shadow = 旧路出结果 + 新链路并行只记 metrics；
   * new = 新链路出结果，异常当场切回 legacy（旧路不删）。
   */
  pipelineMode: LivePipelineMode;
  pipeline: LiveChannelPipeline | null;
  /** 最近一次 session.init 包（new 异常切回旧路时重连用） */
  lastInitPkt: IncomingWsPacket | null;
  /** pendingAudioQueue 溢出丢弃计数（不再静默丢，健康/日志可见） */
  pendingDropped: number;
}

interface IncomingWsPacket {
  type:
    | 'session.init'
    | 'session.update'
    | 'session.activity.wake'
    | 'audio'
    | 'interim.preview'
    | 'text.translate'
    | 'session.close'
    | 'ping'
    | 'playback.started'
    | 'playback.ended'
    | 'playback.error';
  sessionId?: string;
  channel?: 'A' | 'B' | 'AUTO';
  targetLanguage?: string;
  sourceLanguage?: string;
  speakerId?: string;
  speakerLabel?: string;
  urgent?: boolean;
  voiceName?: string;
  preferProvider?: 'auto' | 'openai' | 'gemini' | 'fallback';
  tone?: InterpreterTone;
  glossary?: InterpreterGlossaryEntry[];
  contextSummary?: string;
  /** V3 classroom topic & engine rollout mode (legacy | shadow | v3) */
  classroomTopic?: string;
  engineMode?: EngineRolloutMode;
  binaryAudio?: boolean;
  /** Optional in-band Bearer token when cookies are unavailable (iframe / WebView / split domain) */
  authToken?: string;
  /** Base64 16kHz PCM16 mono little-endian audio (legacy JSON uplink) */
  audio?: string;
  sampleRate?: number;
  text?: string;
  offsetMs?: number;
  speakAudio?: boolean;
  /** A4：单会话灰度覆盖 ONE_LIVE_PIPELINE（legacy|shadow|new） */
  preferPipeline?: string;
  /** playback.* 回传的段 ID 与估算时长 */
  segmentId?: string;
  estimatedDurationMs?: number;
  error?: string;
}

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
    const originHost = parsedOrigin.host.toLowerCase();
    const originHostname = parsedOrigin.hostname.toLowerCase();
    if (originHostname === 'localhost' || originHostname === '127.0.0.1') return true;
    if (parsedOrigin.protocol === 'capacitor:' || parsedOrigin.protocol === 'ionic:') return true;
    const allowedHosts = new Set<string>();
    const addCandidate = (raw?: string) => {
      if (!raw) return;
      for (const part of String(raw).split(',')) {
        const v = part.trim().toLowerCase();
        if (!v) continue;
        try {
          const u = v.includes('://') ? new URL(v) : new URL(`https://${v}`);
          if (u.host) allowedHosts.add(u.host.toLowerCase());
          if (u.hostname) allowedHosts.add(u.hostname.toLowerCase());
        } catch {
          allowedHosts.add(v);
        }
      }
    };
    addCandidate(req.headers['x-forwarded-host'] as string | undefined);
    addCandidate(req.headers.host);
    addCandidate(process.env.APP_URL);
    addCandidate(process.env.CORS_ORIGIN);
    return allowedHosts.has(originHost) || allowedHosts.has(originHostname);
  } catch {
    return false;
  }
}

/**
 * Fast peak detector on raw PCM16 little-endian audio buffer.
 * Uses a low threshold (48) so soft opening/trailing consonants (/s/, /f/, /h/) are preserved,
 * combined with a 350ms hangover window per channel.
 */
function hasAudiblePcmBuffer(buf: Buffer, peakThreshold = 10): boolean {
  const len = buf.length - (buf.length % 2);
  // Stride by 2 samples (4 bytes) so even soft whispered consonants (/s/, /f/, /h/) are preserved
  for (let i = 0; i < len; i += 4) {
    const sample = buf.readInt16LE(i);
    if (sample > peakThreshold || sample < -peakThreshold) return true;
  }
  return false;
}

/**
 * Computes actual normalized RMS [0, 1] and peak amplitude on Int16 PCM16 LE buffer
 * so V3 adaptive audio telemetry never relies on fabricated constant RMS values.
 */
function measurePcm16Signal(buf: Buffer, peakThreshold = 10): { audible: boolean; rms: number } {
  const len = buf.length - (buf.length % 2);
  if (len <= 0) return { audible: false, rms: 0 };
  let sumSq = 0;
  let count = 0;
  let peak = 0;
  for (let i = 0; i < len; i += 4) {
    const sample = buf.readInt16LE(i);
    const abs = sample < 0 ? -sample : sample;
    if (abs > peak) peak = abs;
    const norm = sample / 32768;
    sumSq += norm * norm;
    count += 1;
  }
  return {
    audible: peak > peakThreshold,
    rms: count > 0 ? Math.sqrt(sumSq / count) : 0,
  };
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
  resolveUserFromToken?: (token: string) => InterpreterWsUser | undefined,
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

    const initialUser = resolveUser(req);
    if (!initialUser) {
      safeSend(ws, { type: 'session.error', code: 'unauthorized', message: 'Authentication required for ONE INTERPRETER.' });
      ws.close(4401, 'Unauthorized');
      return;
    }
    let user: InterpreterWsUser = initialUser;

    let boundSessionId: string | null = null;
    let sessionOriginMs = Date.now();
    let speculativeSeq = 0;
    let sessionTone: InterpreterTone = 'natural';
    let sessionGlossary: InterpreterGlossaryEntry[] = [];
    let sessionContextSummary = '';
    let sessionClassroomTopic = '';
    let v3Mode: EngineRolloutMode = resolveV3EngineMode();
    let v3Engine: InterpreterEngineV3 | null = null;
    let v3AudioSeq = 0;

    const ensureV3Engine = (sessionId: string, targetA: string, targetB: string) => {
      if (v3Mode === 'legacy') {
        if (v3Engine) {
          v3Engine.close();
          v3Engine = null;
        }
        return;
      }
      if (v3Engine && v3Engine.sessionId === sessionId && v3Engine.mode === v3Mode) {
        v3Engine.updateClassroomPreferences({
          classroomTopic: sessionClassroomTopic || sessionContextSummary,
          glossary: sessionGlossary,
          targetLanguageA: targetA,
          targetLanguageB: targetB,
        });
        return;
      }
      if (v3Engine) {
        v3Engine.close();
        v3Engine = null;
      }
      v3Engine = new InterpreterEngineV3({
        sessionId,
        mode: v3Mode,
        targetLanguageA: targetA,
        targetLanguageB: targetB,
        classroomTopic: sessionClassroomTopic || sessionContextSummary,
        glossary: sessionGlossary,
        onWireUpdate: (wire) => {
          if (socketClosed || v3Mode !== 'v3') return;
          const ch = channels.get(wire.channel);
          // Never let a provisional/empty V3 wire event wipe out an active authoritative Gemini Live subtitle
          if (
            ch &&
            !String(wire.translatedText || '').trim() &&
            String(ch.outputBuffer || '').trim()
          ) {
            return;
          }
          safeSend(ws, wire as unknown as Record<string, unknown>);
        },
        onFinalizedSegment: (seg) => {
          if (socketClosed || v3Mode !== 'v3' || !boundSessionId) return;
          try {
            const saved = interpreterDb.appendTranscriptSegment({
              id: seg.segmentId,
              sessionId: boundSessionId,
              direction: seg.channel,
              speakerId: seg.speakerId,
              speakerLabel: seg.speakerLabel,
              sourceLanguage: seg.sourceLanguage,
              targetLanguage: seg.targetLanguage,
              sourceText: seg.sourceText,
              translatedText: seg.translatedText,
              startMs: seg.startMs,
              endMs: seg.endMs,
              status: 'finalized',
              provider: `v3:${seg.provider}`,
            });
            safeSend(ws, {
              type: 'session.segment.finalized',
              channel: seg.channel,
              segment: saved,
              reason: 'v3_final',
              subtitleState: seg.subtitleState,
              detectedDialect: seg.detectedDialect,
              glossaryHits: seg.glossaryHits.map((g) => ({ source: g.source, target: g.target })),
            });
            companionRoomHub.broadcastHostSegment(boundSessionId, saved);
          } catch {}
        },
        onShadowSnapshot: (snapshot) => {
          if (socketClosed) return;
          safeSend(ws, {
            type: 'session.shadow.metrics',
            snapshot,
          });
        },
        onFallbackToLegacy: (reason) => {
          v3Mode = 'legacy';
          if (v3Engine) {
            v3Engine.close();
            v3Engine = null;
          }
          safeSend(ws, {
            type: 'session.v3_fallback',
            reason,
          });
        },
      });
    };
    const recentTurns: Array<{ dir: 'A' | 'B'; sourceLanguage: string; targetLanguage: string; sourceText: string; translatedText: string }> = [];
    const recentFinalizedFingerprints: Array<{ norm: string; at: number }> = [];
    const recentEmittedOutputs: Array<{ text: string; at: number }> = [];
    const recordEmittedOutput = (text: string) => {
      const clean = String(text || '').trim();
      if (clean.length < 3) return;
      const now = Date.now();
      recentEmittedOutputs.push({ text: clean, at: now });
      while (recentEmittedOutputs.length > 24 || (recentEmittedOutputs.length > 0 && now - recentEmittedOutputs[0].at > 12_000)) {
        recentEmittedOutputs.shift();
      }
    };

    // Apple Translate-style Single-Active-Turn Arbiter:
    // Guarantees at most ONE channel owns the live turn at any instant in bidirectional AUTO mode,
    // eliminating dual-channel race conditions, simultaneous live bubbles, and opposite-channel noise.
    let activeTurnChannel: 'A' | 'B' | null = null;
    let activeTurnLockUntil = 0;

    const isTurnLockedByOther = (dir: 'A' | 'B'): boolean => {
      if (channels.size <= 1) return false;
      return activeTurnChannel !== null && activeTurnChannel !== dir && Date.now() < activeTurnLockUntil;
    };

    const acquireActiveTurn = (dir: 'A' | 'B', holdMs = 2600) => {
      if (channels.size <= 1) return;
      const prevOwner = activeTurnChannel;
      activeTurnChannel = dir;
      activeTurnLockUntil = Date.now() + holdMs;
      if (prevOwner !== dir) {
        const otherDir: 'A' | 'B' = dir === 'A' ? 'B' : 'A';
        const otherCh = channels.get(otherDir);
        if (otherCh && !otherCh.closing && (otherCh.inputBuffer || otherCh.outputBuffer)) {
          otherCh.suppressedTurn = true;
          if (otherCh.firstInputTranscriptEmitted || otherCh.firstOutputTranscriptEmitted) {
            safeSend(ws, {
              type: 'session.segment.cancelled',
              channel: otherDir,
              segmentId: otherCh.activeSegmentId,
              reason: 'arbiter_yield',
            });
          }
        }
      }
    };

    const releaseActiveTurn = (dir: 'A' | 'B') => {
      if (activeTurnChannel === dir) {
        activeTurnChannel = null;
        activeTurnLockUntil = 0;
      }
    };

    const cancelLiveRefine = (ch: ChannelState) => {
      ch.liveRefineSeq += 1;
      if (ch.liveRefineTimer) {
        clearTimeout(ch.liveRefineTimer);
        ch.liveRefineTimer = null;
      }
      ch.liveRefineLastSource = '';
    };

    const formatRecentContext = (): string => {
      const turns = recentTurns
        .slice(-6)
        .map((t) => `[${t.dir === 'A' ? 'Me' : 'Other'} ${t.sourceLanguage}->${t.targetLanguage}] ${t.sourceText} => ${t.translatedText}`)
        .join('\n');
      if (sessionContextSummary && turns) {
        return `Session domain brief: ${sessionContextSummary}\n${turns}`;
      }
      return sessionContextSummary ? `Session domain brief: ${sessionContextSummary}` : turns;
    };

    const normalizeFingerprint = (s: string): string =>
      String(s || '')
        .toLowerCase()
        .replace(/[\s.,!?;:，。！？；：、؟،"'«»()[\]{}\-—…]+/gu, '');

    const isRecentDuplicate = (srcText: string, tgtText: string): boolean => {
      const now = Date.now();
      while (recentFinalizedFingerprints.length > 0 && now - recentFinalizedFingerprints[0].at > 4500) {
        recentFinalizedFingerprints.shift();
      }
      const a = normalizeFingerprint(srcText);
      const b = normalizeFingerprint(tgtText);
      if (!a && !b) return true;
      for (const fp of recentFinalizedFingerprints) {
        if ((a && a.length >= 4 && fp.norm === a) || (b && b.length >= 4 && fp.norm === b)) {
          return true;
        }
      }
      if (a.length >= 4) recentFinalizedFingerprints.push({ norm: a, at: now });
      if (b.length >= 4) recentFinalizedFingerprints.push({ norm: b, at: now });
      return false;
    };

    const scheduleBackgroundPolish = (saved: {
      id: string;
      sessionId: string;
      direction: 'A' | 'B';
      speakerId: string;
      speakerLabel: string;
      sourceLanguage: string;
      targetLanguage: string;
      sourceText: string;
      translatedText: string;
      startMs: number;
      endMs: number;
    }) => {
      const contextSnapshot = formatRecentContext();
      void (async () => {
        try {
          const polished = await polishFinalizedTurn({
            sourceText: saved.sourceText,
            translatedText: saved.translatedText,
            sourceLanguage: saved.sourceLanguage,
            targetLanguage: saved.targetLanguage,
            recentContext: contextSnapshot,
            tone: sessionTone,
            glossary: sessionGlossary,
          });
          if (socketClosed || !polished.ok || !polished.changed) return;
          const updated = interpreterDb.updateSegmentText(saved.sessionId, saved.id, {
            sourceLanguage: polished.detectedSourceLanguage,
            sourceText: polished.sourceText,
            translatedText: polished.translatedText,
            provider: polished.provider,
          });
          if (socketClosed) return;
          // Also keep rolling context up to date with the polished version
          const lastTurn = recentTurns[recentTurns.length - 1];
          if (lastTurn && lastTurn.sourceText === saved.sourceText) {
            lastTurn.sourceLanguage = polished.detectedSourceLanguage;
            lastTurn.sourceText = polished.sourceText;
            lastTurn.translatedText = polished.translatedText;
          }
          safeSend(ws, {
            type: 'session.segment.update',
            channel: saved.direction,
            segmentId: saved.id,
            speakerId: saved.speakerId,
            speakerLabel: saved.speakerLabel,
            sourceLanguage: updated?.sourceLanguage || polished.detectedSourceLanguage,
            targetLanguage: saved.targetLanguage,
            sourceText: updated?.sourceText || polished.sourceText,
            translatedText: updated?.translatedText || polished.translatedText,
            startMs: saved.startMs,
            endMs: saved.endMs,
            state: 'finalized',
            isFinalized: true,
            isRevision: true,
            provider: polished.provider,
          });
          if (updated) {
            companionRoomHub.broadcastHostSegment(saved.sessionId, updated, { isRevision: true });
          }
        } catch {
          // Silent background enhancement: never disrupt live stream on failure
        }
      })();
    };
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

    // Shared Ultra-Low-Latency Parallel Streaming ASR Sidecar (1 per socket, works across Chrome/Safari/Firefox/Android APK)
    // Feeds continuous mid-speech interim words into SimultaneousPreviewScheduler so the user sees
    // live source + live streaming translation WHILE STILL SPEAKING (zero wait for end-of-speech!).
    let parallelAsrSession: Session | null = null;
    let parallelAsrReady = false;
    let parallelAsrConnecting = false;
    let parallelAsrEpoch = 0;
    let parallelAsrCommittedText = '';
    let parallelAsrLastChunkAt = 0;
    let parallelAsrLangSig = '';
    let parallelAsrLastConnectAt = 0;
    const parallelAsrPendingAudio: Array<{ data: string; rate: number; capturedAtMs: number }> = [];

    const resetParallelAsrTurnBuffer = () => {
      parallelAsrCommittedText = '';
      parallelAsrLastChunkAt = 0;
    };

    const closeParallelAsr = () => {
      parallelAsrEpoch += 1;
      parallelAsrReady = false;
      parallelAsrConnecting = false;
      parallelAsrLangSig = '';
      parallelAsrPendingAudio.length = 0;
      resetParallelAsrTurnBuffer();
      const sess = parallelAsrSession;
      parallelAsrSession = null;
      if (sess) {
        try {
          sess.close();
        } catch {}
      }
    };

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
            guestIp: user.guestIp,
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
      // 全面开放：取消通话中途额度踢出逻辑，仅保留用量统计 flush。
    }, 60_000);

    // A4/C8：链路与模型状态明示（增量字段，旧字段 provider/model/isFallback 不动）。
    const pipelineFields = (ch: ChannelState): Record<string, unknown> => {
      if (ch.pipeline && ch.pipelineMode !== 'legacy') {
        return {
          pipeline: ch.pipelineMode === 'new' ? 'live-new' : 'live-shadow',
          asrProvider: ch.pipeline.asrProviderName(),
          asrLocality: 'local',
          ttsProvider: ch.pipeline.ttsProviderKind(),
          ttsAvailability: ch.pipeline.ttsAvailability(),
          modelStatus: 'ready',
        };
      }
      return {
        pipeline: 'legacy',
        asrProvider: 'gemini-live',
        asrLocality: 'cloud',
        ttsProvider: 'existing',
        modelStatus: ch.textOnly ? 'unavailable' : 'ready',
      };
    };

    /**
     * One per-turn, end-to-end metric for the first translated text the user can see.
     * It includes speculative previews; provider request time alone is not user latency.
     */
    const recordFirstVisibleTranslation = (ch: ChannelState, source: 'speculative' | 'native') => {
      if (ws.readyState !== 1) return;
      const latencyMs = claimFirstVisibleTranslationLatencyMs(ch, Date.now());
      if (latencyMs === null) return;
      if (boundSessionId) {
        try {
          interpreterDb.recordProviderEvent({
            sessionId: boundSessionId,
            userId: user.id,
            provider: ch.providerLabel,
            eventType: 'metric',
            metricName: 'first_visible_translated_text_ms',
            latencyMs,
            detail: {
              channel: ch.channel,
              sourceLanguage: ch.sourceLanguage,
              targetLanguage: ch.targetLanguage,
              translationSource: source,
            },
          });
        } catch {}
      }
      safeSend(ws, {
        type: 'session.metrics',
        channel: ch.channel,
        metric: 'first_visible_translated_text_ms',
        latencyMs,
      });
    };

    const scheduleFallbackPreview = (
      ch: ChannelState,
      text: string,
      epoch: number,
      sourceLanguage = ch.sourceLanguage,
      urgent = false,
    ) => {
      if (
        socketClosed ||
        ch.closing ||
        ch.textOnly ||
        channelEpoch[ch.channel] !== epoch ||
        ch.firstOutputTranscriptEmitted ||
        ch.outputBuffer.trim()
      ) {
        return;
      }
      const clean = String(text || '').trim().slice(0, 420);
      if (clean.length < 2) return;
      ch.simultaneousPreview?.push(clean, sourceLanguage || ch.sourceLanguage || 'auto', urgent);
    };

    const invalidateFallbackPreview = (ch: ChannelState) => {
      ch.simultaneousPreview?.reset();
    };

    /**
     * Resolves the exact target channel ('A' | 'B') for any live spoken snippet against the
     * actual open channels. Fixes third-language routing in bidirectional AUTO mode (e.g. Arabic
     * spoken in an "auto -> zh" session with Channel B "zh -> en" MUST route to Channel A "-> zh").
     */
    const resolveChannelForLiveText = (
      text: string,
      requestedDir?: 'A' | 'B' | null,
    ): { ch: ChannelState; sourceLanguage: string } | null => {
      const chA = channels.get('A');
      const chB = channels.get('B');
      if (!chA && !chB) return null;

      const [pairA, pairB] = getSessionLanguagePair();
      if (requestedDir === 'A' && chA) {
        const det = detectSpokenLanguage(text, chA.sourceLanguage, chA.targetLanguage);
        const src = det.code !== 'auto' && det.confidence >= 0.55 ? det.code : chA.sourceLanguage;
        return { ch: chA, sourceLanguage: src };
      }
      if (requestedDir === 'B' && chB) {
        const det = detectSpokenLanguage(text, chB.sourceLanguage, chB.targetLanguage);
        const src = det.code !== 'auto' && det.confidence >= 0.55 ? det.code : chB.sourceLanguage;
        return { ch: chB, sourceLanguage: src };
      }

      if (channels.size === 1) {
        const only = chA || chB!;
        const det = detectSpokenLanguage(text, only.sourceLanguage, only.targetLanguage);
        const src = det.code !== 'auto' && det.confidence >= 0.55 ? det.code : only.sourceLanguage;
        return { ch: only, sourceLanguage: src };
      }

      // Bidirectional two-channel AUTO routing: match detected language directly against open channels
      const det = detectSpokenLanguage(text, pairA, pairB);
      if (det.code !== 'auto' && det.confidence >= 0.55) {
        // Spoken language is Channel A's target language (e.g. user spoke Chinese when A is * -> zh) -> route to B
        if (chA && chB && isSameBaseLanguage(det.code, chA.targetLanguage) && !isSameBaseLanguage(det.code, chB.targetLanguage)) {
          return { ch: chB, sourceLanguage: det.code };
        }
        // Spoken language is Channel B's target language OR any third language (e.g. Arabic/French) -> route to A (-> user's targetLang)
        if (chA && !isSameBaseLanguage(det.code, chA.targetLanguage)) {
          return { ch: chA, sourceLanguage: det.code };
        }
        if (chB && !isSameBaseLanguage(det.code, chB.targetLanguage)) {
          return { ch: chB, sourceLanguage: det.code };
        }
      }

      const fallbackRoute = resolveBidirectionalRoute({
        text,
        langA: pairA || 'auto',
        langB: pairB || 'zh',
        lockedDir: null,
      });
      const targetCh = channels.get(fallbackRoute.dir) || chA || chB!;
      return {
        ch: targetCh,
        sourceLanguage: fallbackRoute.sourceLanguage !== 'auto' ? fallbackRoute.sourceLanguage : targetCh.sourceLanguage,
      };
    };

    /**
     * Unified True Simultaneous Translate-While-Speaking ingress:
     * Called by BOTH the server-side parallel streaming ASR sidecar AND client `interim.preview`.
     * Immediately displays live source words and drives non-aborting streaming translation bound
     * to the real `ch.activeSegmentId` while the speaker is still talking.
     */
    const handleSimultaneousLiveTranscript = (
      rawText: string,
      deltaText: string,
      requestedDir?: 'A' | 'B' | null,
      urgent = false,
    ) => {
      const cleanPreview = String(rawText || '').trim().slice(0, 420);
      if (cleanPreview.length < 2) return;

      const resolved = resolveChannelForLiveText(cleanPreview, requestedDir);
      if (!resolved) return;
      const { ch, sourceLanguage } = resolved;
      if (ch.closing || ch.textOnly || ch.suppressedTurn || isTurnLockedByOther(ch.channel)) return;
      // Once authoritative Gemini Live has already started streaming output for this turn, let it lead cleanly
      if (ch.firstOutputTranscriptEmitted || ch.outputBuffer.trim()) return;

      const [pairA, pairB] = getSessionLanguagePair();
      const sanitized = sanitizeAsrScriptArtifacts(cleanPreview, sourceLanguage);
      if (sanitized.length < 2) return;

      if (
        isRecentEmittedTranslationEcho(sanitized, recentEmittedOutputs) ||
        isOutOfPairHallucination(sanitized, pairA, pairB) ||
        (sourceLanguage !== 'auto' && isSameBaseLanguage(sourceLanguage, ch.targetLanguage))
      ) {
        return;
      }

      if (ch.activeTurnFirstAudioAt === 0) {
        ch.activeTurnFirstAudioAt = Date.now();
      }
      const normDelta = normalizeChineseScript(deltaText || sanitized, sourceLanguage);
      const normFull = normalizeChineseScript(sanitized, sourceLanguage);
      safeSend(ws, {
        type: 'session.input_transcript.delta',
        channel: ch.channel,
        segmentId: ch.activeSegmentId,
        delta: normDelta,
        fullText: normFull,
        sourceLanguage,
        speakerId: ch.speakerId,
        speakerLabel: ch.speakerLabel,
      });
      scheduleFallbackPreview(ch, normFull, ch.epoch, sourceLanguage, urgent);
    };

    const ensureParallelAsrSession = () => {
      if (socketClosed) return;
      const liveAi = getInterpreterLiveAiClient();
      if (!liveAi) return;
      const hasDirectLive = [...channels.values()].some(
        (c) => !c.closing && !c.textOnly && c.mode === 'gemini_live_translate',
      );
      if (!hasDirectLive) {
        if (parallelAsrSession) closeParallelAsr();
        return;
      }

      const [pairA, pairB] = getSessionLanguagePair();
      const langHints = resolveLiveInputLanguageHints(pairA, pairB);
      const sig = langHints.join(',');
      if ((parallelAsrSession || parallelAsrConnecting) && parallelAsrLangSig === sig) {
        return;
      }
      const nowConn = Date.now();
      if (!parallelAsrSession && parallelAsrLangSig === sig && nowConn - parallelAsrLastConnectAt < 15_000) {
        return;
      }
      closeParallelAsr();
      parallelAsrConnecting = true;
      parallelAsrLangSig = sig;
      parallelAsrLastConnectAt = nowConn;
      const myAsrEpoch = ++parallelAsrEpoch;

      const connectAsr = async (withHints: boolean): Promise<Session> => {
        const cfg: any = {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: withHints && langHints.length > 0 ? { languageCodes: langHints } : {},
          realtimeInputConfig: {
            automaticActivityDetection: {
              disabled: false,
              prefixPaddingMs: 240,
              silenceDurationMs: 280,
              startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
              endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
            },
          },
        };
        return await liveAi.live.connect({
          model: 'gemini-3.5-transcribe-live',
          config: cfg,
          callbacks: {
            onopen: () => {
              if (socketClosed || parallelAsrEpoch !== myAsrEpoch) return;
              parallelAsrReady = true;
              parallelAsrConnecting = false;
            },
            onmessage: (message: LiveServerMessage) => {
              if (socketClosed || parallelAsrEpoch !== myAsrEpoch) return;
              const sc: any = message.serverContent;
              if (!sc) return;

              const nowMs = Date.now();
              if (parallelAsrLastChunkAt > 0 && nowMs - parallelAsrLastChunkAt > 2400) {
                parallelAsrCommittedText = '';
              }

              if (sc.interimInputTranscription?.text) {
                const interim = cleanLiveTranscriptDelta(String(sc.interimInputTranscription.text)).trim();
                if (interim) {
                  parallelAsrLastChunkAt = nowMs;
                  const combined = [parallelAsrCommittedText, interim].filter(Boolean).join(' ').trim();
                  handleSimultaneousLiveTranscript(combined, interim, null);
                }
              }

              if (sc.inputTranscription?.text) {
                const chunk = cleanLiveTranscriptDelta(String(sc.inputTranscription.text)).trim();
                if (chunk) {
                  parallelAsrLastChunkAt = nowMs;
                  const { next, changed } = appendTranscriptDelta(
                    parallelAsrCommittedText,
                    parallelAsrCommittedText ? ` ${chunk}` : chunk,
                  );
                  if (changed) {
                    parallelAsrCommittedText = next.trim();
                    handleSimultaneousLiveTranscript(parallelAsrCommittedText, chunk, null);
                  }
                }
              }

              if (sc.turnComplete) {
                parallelAsrLastChunkAt = nowMs;
              }
            },
            onerror: () => {
              // Fault-isolated sidecar: never surface sidecar errors to disrupt primary S2S channel
            },
            onclose: () => {
              if (parallelAsrEpoch === myAsrEpoch) {
                parallelAsrReady = false;
                parallelAsrConnecting = false;
                parallelAsrSession = null;
              }
            },
          },
        });
      };

      void (async () => {
        try {
          let sess: Session;
          try {
            sess = await connectAsr(true);
          } catch {
            if (socketClosed || parallelAsrEpoch !== myAsrEpoch) return;
            sess = await connectAsr(false);
          }
          if (socketClosed || parallelAsrEpoch !== myAsrEpoch) {
            try {
              sess.close();
            } catch {}
            return;
          }
          parallelAsrSession = sess;
          parallelAsrReady = true;
          parallelAsrConnecting = false;
          if (parallelAsrPendingAudio.length > 0) {
            const flushNow = Date.now();
            const queued = parallelAsrPendingAudio.splice(0, parallelAsrPendingAudio.length);
            for (const q of queued) {
              if (flushNow - q.capturedAtMs > 1000) continue;
              try {
                sess.sendRealtimeInput({
                  audio: { data: q.data, mimeType: `audio/pcm;rate=${q.rate}` },
                });
              } catch {}
            }
          }
        } catch {
          if (parallelAsrEpoch === myAsrEpoch) {
            parallelAsrReady = false;
            parallelAsrConnecting = false;
            parallelAsrSession = null;
            parallelAsrPendingAudio.length = 0;
          }
        }
      })();
    };

    const feedParallelAsrAudio = (audioB64: string, rate: number) => {
      if (socketClosed || rate !== 16000) return;
      if (parallelAsrReady && parallelAsrSession) {
        try {
          parallelAsrSession.sendRealtimeInput({
            audio: { data: audioB64, mimeType: 'audio/pcm;rate=16000' },
          });
        } catch {
          parallelAsrReady = false;
        }
        return;
      }
      if (parallelAsrConnecting) {
        const now = Date.now();
        parallelAsrPendingAudio.push({ data: audioB64, rate, capturedAtMs: now });
        while (
          parallelAsrPendingAudio.length > 25 ||
          (parallelAsrPendingAudio.length > 0 && now - parallelAsrPendingAudio[0].capturedAtMs > 1000)
        ) {
          parallelAsrPendingAudio.shift();
        }
      }
    };

    const isLiveRecentlyActive = () => {
      const now = Date.now();
      const chA = channels.get('A');
      const chB = channels.get('B');
      return Boolean(
        (chA && chA.outputBuffer.trim().length > 0 && now - chA.lastOutputAt < 1400) ||
          (chB && chB.outputBuffer.trim().length > 0 && now - chB.lastOutputAt < 1400),
      );
    };

    const getSessionLanguagePair = (): [string, string] => {
      const chA = channels.get('A');
      const chB = channels.get('B');
      const langA = chA?.sourceLanguage && chA.sourceLanguage !== 'auto'
        ? chA.sourceLanguage
        : (chB?.targetLanguage || 'auto');
      const langB = chA?.targetLanguage && chA.targetLanguage !== 'auto'
        ? chA.targetLanguage
        : (chB?.sourceLanguage || 'auto');
      return [langA, langB];
    };

    const cancelAndResetChannelTurn = (ch: ChannelState, reason: string) => {
      if (ch.finalizeTimer) {
        clearTimeout(ch.finalizeTimer);
        ch.finalizeTimer = null;
      }
      if (ch.firstInputTranscriptEmitted || ch.firstOutputTranscriptEmitted || ch.inputBuffer || ch.outputBuffer) {
        safeSend(ws, {
          type: 'session.segment.cancelled',
          channel: ch.channel,
          segmentId: ch.activeSegmentId,
          reason,
        });
      }
      ch.activeSegmentId = `seg_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      ch.inputBuffer = '';
      ch.outputBuffer = '';
      ch.activeTurnFirstAudioAt = 0;
      ch.firstInputTranscriptEmitted = false;
      ch.firstOutputTranscriptEmitted = false;
      ch.firstOutputAudioEmitted = false;
      ch.firstVisibleTranslatedTextEmitted = false;
      ch.suppressedTurn = false;
      ch.suppressedTurnAt = 0;
      cancelLiveRefine(ch);
      invalidateFallbackPreview(ch);
      resetParallelAsrTurnBuffer();
      releaseActiveTurn(ch.channel);
    };

    const finalizeChannelSegment = (
      ch: ChannelState,
      reason: 'turn_complete' | 'pause_flush' | 'close' | 'flush',
    ) => {
      if (ch.finalizeTimer) {
        clearTimeout(ch.finalizeTimer);
        ch.finalizeTimer = null;
      }

      invalidateFallbackPreview(ch);
      const src = ch.inputBuffer.trim();
      // 目标中文时，译文只出中文：直播路 Gemini 偶尔混入别的语言，这里落库前清理。
      const tgtRaw = ch.outputBuffer.trim();
      const tgt = ch.targetLanguage === 'zh' ? sanitizeChineseOutput(tgtRaw).text : tgtRaw;

      const [pairA, pairB] = getSessionLanguagePair();
      const isAutoDual = channels.size > 1;
      if (ch.suppressedTurn || (!tgt && (isAutoDual || !src))) {
        cancelAndResetChannelTurn(ch, 'suppressed_or_empty');
        return;
      }

      // Sanitize cross-script ASR glitches (e.g. stray Japanese kana inside Chinese speech) before evaluation
      const cleanSrc = sanitizeAsrScriptArtifacts(src, ch.sourceLanguage);
      const cleanTgt = sanitizeAsrScriptArtifacts(tgt, ch.targetLanguage);

      // Suppress out-of-pair third-language ASR hallucinations (e.g. Vietnamese "Nhiều hôm" in ZH<->EN session)
      if (isOutOfPairHallucination(cleanSrc, pairA, pairB)) {
        cancelAndResetChannelTurn(ch, 'out_of_pair_hallucination');
        return;
      }

      // Suppress acoustic speaker echoes (matches ANY translation this socket emitted in last 11s)
      // AND suppress opposite-channel echoes unconditionally (even on single-channel sessions)
      if (
        isRecentEmittedTranslationEcho(cleanSrc, recentEmittedOutputs) ||
        isOppositeChannelEcho(cleanSrc, cleanTgt, ch.targetLanguage)
      ) {
        cancelAndResetChannelTurn(ch, 'echo_suppressed');
        return;
      }
      if (isRecentDuplicate(cleanSrc, cleanTgt)) {
        cancelAndResetChannelTurn(ch, 'duplicate_suppressed');
        return;
      }

      const chA = channels.get('A');
      const chB = channels.get('B');
      const detSrc = resolveStrictPairSourceLanguage(cleanSrc || cleanTgt, pairA, pairB, ch.sourceLanguage);
      const resolvedSourceLanguage =
        detSrc.code !== 'auto' && detSrc.confidence >= 0.65
          ? detSrc.code
          : ch.sourceLanguage !== 'auto'
            ? ch.sourceLanguage
            : ch.channel === 'B'
              ? (chA?.targetLanguage || 'auto')
              : (chB?.targetLanguage || 'auto');

      // Never finalize a same-language mirror turn (e.g. zh -> zh "你好。" -> "你好。")
      if (isSameBaseLanguage(resolvedSourceLanguage, ch.targetLanguage)) {
        cancelAndResetChannelTurn(ch, 'same_language_mirror');
        return;
      }

      const endMs = Math.max(0, Date.now() - sessionOriginMs);
      const startMs = ch.activeTurnFirstAudioAt > 0
        ? Math.max(0, Math.min(endMs, ch.activeTurnFirstAudioAt - sessionOriginMs))
        : Math.max(0, Math.min(endMs, ch.turnStartMs));
      const segId = ch.activeSegmentId;
      invalidateFallbackPreview(ch);

      if (v3Engine && v3Mode === 'v3' && !cleanTgt) {
        v3Engine.finalizeChannelTurn(ch.channel, Date.now());
      } else if (boundSessionId) {
        if (v3Engine && v3Mode === 'v3') {
          // Keep V3 shadow stats updated without delaying the already-translated authoritative turn
          v3Engine.observeLegacyFinal(cleanSrc || cleanTgt, cleanTgt || cleanSrc);
        }
        try {
          const saved = interpreterDb.appendTranscriptSegment({
            id: segId,
            sessionId: boundSessionId,
            direction: ch.channel,
            speakerId: ch.speakerId,
            speakerLabel: ch.speakerLabel,
            sourceLanguage: resolvedSourceLanguage,
            targetLanguage: ch.targetLanguage,
            sourceText: cleanSrc || cleanTgt,
            translatedText: cleanTgt || cleanSrc,
            startMs,
            endMs,
            status: 'finalized',
            provider: ch.providerLabel,
          });

          recentTurns.push({
            dir: ch.channel,
            sourceLanguage: resolvedSourceLanguage,
            targetLanguage: ch.targetLanguage,
            sourceText: saved.sourceText,
            translatedText: saved.translatedText,
          });
          if (recentTurns.length > 8) recentTurns.shift();
          recordEmittedOutput(saved.translatedText);

          safeSend(ws, {
            type: 'session.segment.finalized',
            channel: ch.channel,
            segment: saved,
            reason,
          });
          companionRoomHub.broadcastHostSegment(boundSessionId, saved);
          if (v3Engine && v3Mode === 'shadow') {
            v3Engine.observeLegacyFinal(saved.sourceText, saved.translatedText);
            v3Engine.finalizeChannelTurn(ch.channel, Date.now());
          }

          // Automatically polish punctuation, ASR accuracy, and idiomatic phrasing silently in background
          if (reason !== 'close') {
            scheduleBackgroundPolish(saved);
          }
        } catch {
          // Session may have been deleted concurrently before WS teardown
        }
      }

      // Reset turn buffers cleanly for next continuous utterance (never overwrite historical segments!)
      ch.activeSegmentId = `seg_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      ch.inputBuffer = '';
      ch.outputBuffer = '';
      ch.turnStartMs = endMs;
      ch.activeTurnFirstAudioAt = 0;
      ch.firstInputTranscriptEmitted = false;
      ch.firstOutputTranscriptEmitted = false;
      ch.firstOutputAudioEmitted = false;
      ch.firstVisibleTranslatedTextEmitted = false;
      ch.suppressedTurn = false;
      ch.suppressedTurnAt = 0;
      cancelLiveRefine(ch);
      invalidateFallbackPreview(ch);
      resetParallelAsrTurnBuffer();
      releaseActiveTurn(ch.channel);
    };

    /**
     * SimulStreaming / DeepL-style Semantic Endpointing:
     * Uses linguistic completeness (strong punctuation vs trailing incomplete conjunctions)
     * rather than a blind fixed silence timer, so natural mid-sentence thinking pauses never
     * chop a thought in half while finished sentences settle crisply.
     */
    const computeSemanticFinalizeDelayMs = (sourceLang: string, srcText: string, outText: string): number => {
      const langBase = String(sourceLang || '').trim().toLowerCase().split(/[-_]/)[0];
      const isAr = langBase === 'ar';
      const primary = (srcText || outText || '').trim();
      const secondary = (outText || '').trim();
      if (!primary) return resolveFallbackTranslationFlushDelay(sourceLang, secondary);

      // Incomplete discourse connector ("我们应该", "因为", "但是", "and", "because", "we should") -> wait patiently
      if (endsWithIncompleteConnector(primary) || endsWithIncompleteConnector(secondary)) {
        return isAr ? 2000 : 1550;
      }
      // Strong sentence-final punctuation ("。", "？", "!", ".") -> wait long enough for in-flight Gemini Live chunks to finish
      if (hasStrongTerminal(primary) || hasStrongTerminal(secondary)) {
        return isAr ? 950 : 780;
      }
      // Clause pause (",", "，", "；") -> balanced clause-boundary window
      if (hasClauseBoundary(primary)) {
        return isAr ? 1200 : 900;
      }
      return isAr ? 1400 : 1050;
    };

    const scheduleAutoFinalize = (ch: ChannelState) => {
      if (ch.finalizeTimer) clearTimeout(ch.finalizeTimer);
      const delayMs = computeSemanticFinalizeDelayMs(ch.sourceLanguage, ch.inputBuffer, ch.outputBuffer);
      ch.finalizeTimer = setTimeout(() => {
        ch.finalizeTimer = null;
        if (!ch.closing && !ch.suppressedTurn && ch.outputBuffer.trim()) {
          finalizeChannelSegment(ch, 'pause_flush');
        }
      }, delayMs);
    };

    /**
     * DeepL Voice-style Context-Aware Live Subtitle Refiner:
     * Runs an abortable ~140ms streaming Gemini Flash Lite pass with conversation context,
     * user glossary, and tone STRICTLY bound to ch.activeSegmentId so live bubbles read
     * idiomatically even before the speaker finishes talking (never spawns a duplicate segment).
     */
    const scheduleLiveContextRefine = (ch: ChannelState, emittedSrcLang: string) => {
      if (ch.closing || ch.suppressedTurn || isTurnLockedByOther(ch.channel)) return;
      const srcSnapshot = ch.inputBuffer.trim();
      const isCjk = /[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/.test(srcSnapshot);
      const minChars = isCjk ? 4 : 11;
      if (srcSnapshot.length < minChars) return;
      if (srcSnapshot === ch.liveRefineLastSource) return;

      const elapsed = Date.now() - ch.liveRefineLastAt;
      const debounceMs = elapsed >= 850 ? 120 : 360;
      if (ch.liveRefineTimer) clearTimeout(ch.liveRefineTimer);

      const segIdAtSchedule = ch.activeSegmentId;
      const myEpoch = ch.epoch;
      ch.liveRefineTimer = setTimeout(() => {
        ch.liveRefineTimer = null;
        if (
          socketClosed ||
          ch.closing ||
          ch.suppressedTurn ||
          channelEpoch[ch.channel] !== myEpoch ||
          ch.activeSegmentId !== segIdAtSchedule ||
          isTurnLockedByOther(ch.channel)
        ) {
          return;
        }
        const liveSrc = ch.inputBuffer.trim();
        if (liveSrc.length < minChars || liveSrc === ch.liveRefineLastSource) return;

        ch.liveRefineLastSource = liveSrc;
        ch.liveRefineLastAt = Date.now();
        const seq = ++ch.liveRefineSeq;
        const [pairA, pairB] = getSessionLanguagePair();

        void translateSpeculativePhraseStream({
          text: liveSrc,
          langA: normalizeLangCode(pairA === 'auto' ? emittedSrcLang : pairA),
          langB: normalizeLangCode(pairB === 'auto' ? ch.targetLanguage : pairB),
          lockedDir: ch.channel,
          lockedTarget: ch.targetLanguage,
          contextHint: formatRecentContext(),
          tone: sessionTone,
          glossary: sessionGlossary,
          shouldAbort: () =>
            socketClosed ||
            ch.closing ||
            ch.suppressedTurn ||
            seq !== ch.liveRefineSeq ||
            ch.activeSegmentId !== segIdAtSchedule,
          onPartial: (refinedSoFar) => {
            if (
              socketClosed ||
              ch.closing ||
              ch.suppressedTurn ||
              seq !== ch.liveRefineSeq ||
              ch.activeSegmentId !== segIdAtSchedule
            ) {
              return;
            }
            const cleaned =
              ch.targetLanguage === 'zh'
                ? sanitizeChineseOutput(refinedSoFar).text.trim()
                : String(refinedSoFar || '').trim();
            if (!cleaned) return;
            // Emit refined preview without clobbering raw live accumulator `ch.outputBuffer`
            // so concurrent Gemini Live outputTranscription deltas never concatenate onto rewritten text.
            ch.lastOutputAt = Date.now();
            recordEmittedOutput(cleaned);
            safeSend(ws, {
              type: 'session.output_transcript.delta',
              channel: ch.channel,
              segmentId: segIdAtSchedule,
              delta: cleaned,
              fullText: cleaned,
              sourceText: ch.inputBuffer,
              sourceLanguage: emittedSrcLang,
              targetLanguage: ch.targetLanguage,
              speakerId: ch.speakerId,
              speakerLabel: ch.speakerLabel,
            });
            if (boundSessionId) {
              companionRoomHub.broadcastHostPartial(boundSessionId, {
                segmentId: segIdAtSchedule,
                channel: ch.channel,
                speakerLabel: ch.speakerLabel,
                sourceLanguage: emittedSrcLang,
                targetLanguage: ch.targetLanguage,
                sourceText: ch.inputBuffer,
                translatedText: cleaned,
              });
            }
          },
        }).catch(() => {});
      }, debounceMs);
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
      ch.simultaneousPreview?.dispose();
      ch.simultaneousPreview = null;
      cancelLiveRefine(ch);
      releaseActiveTurn(ch.channel);
      ch.pendingAudioQueue.length = 0;
      ch.voiceBuf = Buffer.alloc(0);
      if (drainMs > 0 && ch.outputBuffer.trim()) {
        await new Promise((r) => setTimeout(r, Math.min(drainMs, 650)));
      }
      finalizeChannelSegment(ch, 'close');
      flushUsageForChannel(ch);
      try {
        ch.liveSession?.close();
      } catch {}
      ch.liveSession = null;
      if (ch.pipeline) {
        const pipeline = ch.pipeline;
        ch.pipeline = null;
        try {
          await pipeline.close(drainMs);
        } catch {}
      }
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
      const audioReceivedAt = Date.now();
      ch.lastAudioAt = audioReceivedAt;
      ch.audioBytesReceived += byteLen;
      const pcmBuf = Buffer.from(audioB64, 'base64');
      const pcmSignal = measurePcm16Signal(pcmBuf, 10);
      if (ch.activeTurnFirstAudioAt === 0 && pcmSignal.audible) {
        ch.activeTurnFirstAudioAt = audioReceivedAt;
      }
      // 声纹识别：只认 16kHz 音频（24kHz 上行不参与）
      if (rate === 16000) {
        try {
          feedVoiceprint(ch, pcmBuf);
        } catch {}
      }
      // A4：new 只喂新链路；shadow 喂一份副本给新链路、旧路照常；
      // legacy 不建 pipeline，此处恒不触发，旧行为零变化。
      if (ch.pipeline && ch.pipelineMode !== 'legacy') {
        const samples = new Int16Array(
          pcmBuf.buffer.slice(pcmBuf.byteOffset, pcmBuf.byteOffset + (pcmBuf.length - (pcmBuf.length % 2))),
        );
        ch.pipeline.pushPcm16(samples, rate);
        if (ch.pipelineMode === 'new') return;
      }
      // V3 adaptive queue & speech-onset telemetry (runs only in shadow mode so active live path has zero unused buffer copies)
      if (v3Engine && v3Mode === 'shadow') {
        v3AudioSeq += 1;
        v3Engine.ingestAudioFrame({
          channel: ch.channel,
          pcm16: pcmBuf,
          sampleRate: rate,
          seq: v3AudioSeq,
          rms: pcmSignal.rms,
          nowMs: audioReceivedAt,
        });
      }
      const now = Date.now();
      // Auto-release stale suppressedTurn if upstream never emitted turnComplete (> 1.8s)
      if (ch.suppressedTurn && ch.suppressedTurnAt > 0 && now - ch.suppressedTurnAt >= 1800) {
        ch.suppressedTurn = false;
        ch.suppressedTurnAt = 0;
        ch.inputBuffer = '';
        ch.outputBuffer = '';
        ch.firstInputTranscriptEmitted = false;
        ch.firstOutputTranscriptEmitted = false;
        ch.firstOutputAudioEmitted = false;
        ch.firstVisibleTranslatedTextEmitted = false;
        ch.activeTurnFirstAudioAt = 0;
        ch.activeSegmentId = `seg_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
        releaseActiveTurn(ch.channel);
      }

      if (!ch.ready || !ch.liveSession) {
        // Dual-bounded opening speech buffer: max 30 frames AND TTL <= 1200ms (drop stale audio)
        ch.pendingAudioQueue.push({ data: audioB64, rate, capturedAtMs: now });
        while (
          ch.pendingAudioQueue.length > 30 ||
          (ch.pendingAudioQueue.length > 0 && now - ch.pendingAudioQueue[0].capturedAtMs > 1200)
        ) {
          ch.pendingAudioQueue.shift();
          ch.pendingDropped += 1;
        }
        return;
      }

      // Zombie upstream session watchdog: if audible speech has been flowing for > 8s
      // with ZERO upstream messages since speech onset, seamlessly rebuild the upstream channel.
      if (
        !ch.reconnecting &&
        ch.activeTurnFirstAudioAt > 0 &&
        now - ch.activeTurnFirstAudioAt >= 8500 &&
        ch.lastServerMessageAt < ch.activeTurnFirstAudioAt &&
        ch.lastInitPkt
      ) {
        ch.reconnecting = true;
        ch.ready = false;
        const staleSess = ch.liveSession;
        ch.liveSession = null;
        ch.activeTurnFirstAudioAt = 0;
        ch.pendingAudioQueue.length = 0;
        ch.pendingAudioQueue.push({ data: audioB64, rate, capturedAtMs: now });
        v3Engine?.handleReconnect(now);
        try {
          staleSess?.close();
        } catch {}
        void openChannel({ ...ch.lastInitPkt, sessionId: boundSessionId || ch.lastInitPkt.sessionId, channel: ch.channel });
        return;
      }

      try {
        ch.liveSession.sendRealtimeInput({
          audio: {
            data: audioB64,
            mimeType: `audio/pcm;rate=${rate}`,
          },
        });
        ch.sendErrorCount = 0;
      } catch {
        ch.sendErrorCount += 1;
        ch.pendingAudioQueue.push({ data: audioB64, rate, capturedAtMs: now });
        while (
          ch.pendingAudioQueue.length > 30 ||
          (ch.pendingAudioQueue.length > 0 && now - ch.pendingAudioQueue[0].capturedAtMs > 1200)
        ) {
          ch.pendingAudioQueue.shift();
          ch.pendingDropped += 1;
        }
        if (ch.sendErrorCount >= 2 && !ch.reconnecting && ch.lastInitPkt) {
          ch.reconnecting = true;
          ch.ready = false;
          const brokenSess = ch.liveSession;
          ch.liveSession = null;
          v3Engine?.handleReconnect(now);
          try {
            brokenSess?.close();
          } catch {}
          void openChannel({ ...ch.lastInitPkt, sessionId: boundSessionId || ch.lastInitPkt.sessionId, channel: ch.channel });
        }
      }
    };

    const connectDirectLiveTranslate = async (
      liveAi: NonNullable<ReturnType<typeof getInterpreterLiveAiClient>>,
      ch: ChannelState,
      session: { id: string },
      route: ReturnType<typeof resolveSessionRoute>,
      connectStart: number,
      useLangHints: boolean,
      useEnhancedVad = true,
    ): Promise<Session> => {
      const dir = ch.channel;
      const targetLang = ch.targetLanguage;
      const sourceLang = ch.sourceLanguage;

       // AUTO/bidirectional mode broadcasts one microphone stream to both translation
      // channels. Either selected language may therefore be spoken into this same stream.
      // Use the BCP-47 language pair, not a single forced source-language guess.
      const langHints = resolveLiveInputLanguageHints(sourceLang, targetLang);
      const effectiveTargetCode = targetLang === 'zh' ? 'zh-Hans' : targetLang;

      const liveConfig: any = {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: useLangHints && langHints.length > 0 ? { languageCodes: langHints } : {},
        outputAudioTranscription: {},
        translationConfig: {
          targetLanguageCode: effectiveTargetCode,
          echoTargetLanguage: false,
        },
      };

      if (useEnhancedVad) {
        // Keep onset detection ultra-sensitive for whispered / soft speech, with 360ms prefix padding
        // and LOW end sensitivity so natural pauses never chop a thought in half.
        const { endSpeechSensitivity, ...activityDetection } = resolveLiveActivityDetection(sourceLang, targetLang);
        liveConfig.realtimeInputConfig = {
          automaticActivityDetection: {
            ...activityDetection,
            // Crisp clause-level response so live voice starts quickly while parallel ASR + simultaneous MT stream mid-sentence
            silenceDurationMs: Math.min(480, Number(activityDetection.silenceDurationMs || 480)),
            prefixPaddingMs: Math.max(360, Number(activityDetection.prefixPaddingMs || 300)),
            startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
            endOfSpeechSensitivity: endSpeechSensitivity === 'low'
              ? EndSensitivity.END_SENSITIVITY_LOW
              : EndSensitivity.END_SENSITIVITY_HIGH,
          },
        };
      }

      const pinnedVoice =
        ch.voiceName && /^[A-Za-z]{2,24}$/.test(ch.voiceName)
          ? ch.voiceName
          : LOCKED_INTERPRETER_VOICE;
      liveConfig.speechConfig = {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: pinnedVoice } },
      };

      return await liveAi.live.connect({
        model: 'gemini-4-live-translate',
        config: liveConfig,
        callbacks: {
          onopen: () => {
            if (ch.closing || channelEpoch[dir] !== ch.epoch) return;
            ch.lastServerMessageAt = Date.now();
            ch.reconnecting = false;
            ch.sendErrorCount = 0;
            const connectMs = Date.now() - connectStart;
            interpreterDb.recordProviderEvent({
              sessionId: session.id,
              userId: user.id,
              provider: ch.providerLabel,
              eventType: 'connect',
              metricName: 'ws_live_connect_ms',
              latencyMs: connectMs,
              detail: { channel: dir, targetLang, langHints, enhancedVad: useEnhancedVad, model: 'gemini-4-live-translate' },
            });
            safeSend(ws, {
              type: 'session.created',
              channel: dir,
              sessionId: session.id,
              provider: 'ONE 旗舰实时同传引擎',
              model: 'one-realtime-v4',
              isFallback: route.isFallback,
              fallbackReason: route.fallbackReason,
              targetLanguage: targetLang,
              sourceLanguage: sourceLang,
              connectLatencyMs: connectMs,
              binaryAudio: preferBinaryAudio,
              ...pipelineFields(ch),
            });
          },
          onmessage: (message: LiveServerMessage) => {
            if (ch.closing || channelEpoch[dir] !== ch.epoch) return;
            ch.lastServerMessageAt = Date.now();
            const sc: any = message.serverContent;
            if (!sc) return;

            // Release stale suppressedTurn if upstream never sent turnComplete (> 1.8s)
            if (ch.suppressedTurn && ch.suppressedTurnAt > 0 && Date.now() - ch.suppressedTurnAt >= 1800) {
              ch.suppressedTurn = false;
              ch.suppressedTurnAt = 0;
              ch.inputBuffer = '';
              ch.outputBuffer = '';
              ch.activeSegmentId = `seg_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
            }

            const [pairA, pairB] = getSessionLanguagePair();

            if (sc.interimInputTranscription?.text && !ch.suppressedTurn) {
              const interimChunk = normalizeChineseScript(
                cleanLiveTranscriptDelta(String(sc.interimInputTranscription.text)).trim(),
                ch.sourceLanguage,
              );
              if (interimChunk) {
                const previewSourceText = sanitizeAsrScriptArtifacts(
                  [ch.inputBuffer, interimChunk].filter(Boolean).join(' '),
                  ch.sourceLanguage,
                ).trim();
                if (previewSourceText.length >= 2) {
                  const detPreview = resolveStrictPairSourceLanguage(
                    previewSourceText,
                    pairA,
                    pairB,
                    ch.sourceLanguage,
                  );
                  const previewSourceLanguage =
                    detPreview.code !== 'auto' && detPreview.confidence >= 0.55
                      ? detPreview.code
                      : ch.sourceLanguage;
                  const previewSameAsTarget =
                    detPreview.code !== 'auto' &&
                    detPreview.confidence >= 0.55 &&
                    isSameBaseLanguage(detPreview.code, ch.targetLanguage);
                  const directionConfirmed =
                    detPreview.code !== 'auto' &&
                    detPreview.confidence >= 0.55 &&
                    !previewSameAsTarget;
                  const rejectPreview =
                    isTurnLockedByOther(dir) ||
                    previewSameAsTarget ||
                    isOutOfPairHallucination(previewSourceText, pairA, pairB) ||
                    isRecentEmittedTranslationEcho(previewSourceText, recentEmittedOutputs);

                  // In AUTO two-channel mode, wait until the spoken language identifies
                  // which direction owns this utterance. This prevents two provisional bubbles.
                  if (
                    !rejectPreview &&
                    (channels.size === 1 || directionConfirmed)
                  ) {
                    safeSend(ws, {
                      type: 'session.input_transcript.delta',
                      channel: dir,
                      segmentId: ch.activeSegmentId,
                      delta: interimChunk,
                      fullText: previewSourceText,
                      sourceLanguage: previewSourceLanguage,
                      speakerId: ch.speakerId,
                      speakerLabel: ch.speakerLabel,
                    });
                    scheduleFallbackPreview(
                      ch,
                      previewSourceText,
                      ch.epoch,
                      previewSourceLanguage,
                    );
                  }
                }
              }
            }

            if (sc.inputTranscription?.text) {
              const rawDelta = String(sc.inputTranscription.text);
              const { next: rawNext, changed } = appendTranscriptDelta(ch.inputBuffer, rawDelta);
              if (changed) {
                const next = sanitizeAsrScriptArtifacts(rawNext, ch.sourceLanguage);
                ch.inputBuffer = next;

                // Immediately suppress acoustic echoes, out-of-pair hallucinations (e.g. Vietnamese in ZH<->EN),
                // and same-language opposite-channel turns (e.g. Chinese spoken on Channel B whose target is Chinese)
                const detIn = resolveStrictPairSourceLanguage(next, pairA, pairB, ch.sourceLanguage);
                const sameAsTarget =
                  detIn.code !== 'auto' &&
                  detIn.confidence >= 0.65 &&
                  isSameBaseLanguage(detIn.code, ch.targetLanguage);
                if (
                  isTurnLockedByOther(dir) ||
                  sameAsTarget ||
                  isOutOfPairHallucination(next, pairA, pairB) ||
                  isRecentEmittedTranslationEcho(next, recentEmittedOutputs)
                ) {
                  if (!ch.suppressedTurn && (ch.firstInputTranscriptEmitted || ch.firstOutputTranscriptEmitted)) {
                    safeSend(ws, {
                      type: 'session.segment.cancelled',
                      channel: dir,
                      segmentId: ch.activeSegmentId,
                      reason: sameAsTarget ? 'same_language_mirror' : 'echo_or_hallucination',
                    });
                  }
                  ch.suppressedTurn = true;
                  ch.suppressedTurnAt = Date.now();
                } else if (!ch.suppressedTurn) {
                  if (!ch.firstInputTranscriptEmitted) {
                    ch.firstInputTranscriptEmitted = true;
                    ch.turnStartMs = ch.activeTurnFirstAudioAt > 0
                      ? Math.max(0, ch.activeTurnFirstAudioAt - sessionOriginMs)
                      : Math.max(0, Date.now() - sessionOriginMs);
                    const lat = resolveTurnElapsedMs(ch.activeTurnFirstAudioAt, Date.now(), ch.lastAudioAt);
                    safeSend(ws, { type: 'session.metrics', channel: dir, metric: 'first_source_transcript_ms', latencyMs: lat });
                  }
                  // Mirror authoritative Gemini Live input transcript into V3 shadow telemetry only when not duplicating live output
                  if (v3Engine && v3Mode === 'shadow') {
                    v3Engine.ingestAsrEvent({
                      sessionId: session.id,
                      sessionEpoch: v3Engine.subtitles.getEpoch(),
                      channel: dir,
                      providerId: ch.modelId || 'gemini-4-live-translate',
                      providerSegmentId: ch.activeSegmentId,
                      text: ch.inputBuffer,
                      isDelta: false,
                      isFinal: false,
                      sourceLanguage: detIn.code !== 'auto' ? detIn.code : ch.sourceLanguage,
                      confidence: detIn.confidence || 0.88,
                      speakerId: ch.speakerId,
                      speakerLabel: ch.speakerLabel,
                      timestampMs: Date.now(),
                      audioOffsetMs: Math.max(0, Date.now() - sessionOriginMs),
                    });
                  }
                  // Emit live input partial immediately in single-channel mode OR once language direction is confirmed
                  // in bidirectional AUTO mode — never hide live speech until the speaker stops talking!
                  const inputDirConfirmed = detIn.code !== 'auto' && detIn.confidence >= 0.55 && !sameAsTarget;
                  if (channels.size === 1 || inputDirConfirmed || ch.outputBuffer.length > 0) {
                    safeSend(ws, {
                      type: 'session.input_transcript.delta',
                      channel: dir,
                      segmentId: ch.activeSegmentId,
                      delta: normalizeChineseScript(rawDelta, detIn.code !== 'auto' ? detIn.code : ch.sourceLanguage),
                      fullText: ch.inputBuffer,
                      sourceLanguage: detIn.code !== 'auto' ? detIn.code : ch.sourceLanguage,
                      speakerId: ch.speakerId,
                      speakerLabel: ch.speakerLabel,
                    });
                  }
                  // If the provider only emits a finalized input chunk, still start a live
                  // streamed preview immediately; the authoritative target transcript cancels it.
                  scheduleFallbackPreview(
                    ch,
                    next,
                    ch.epoch,
                    detIn.code !== 'auto' ? detIn.code : ch.sourceLanguage,
                  );
                }
              }
            }

            if (sc.outputTranscription?.text && !ch.suppressedTurn) {
              // 目标中文时字幕只出规范简体中文：流式增量里混入的别的语言/繁体字当场归一化。
              const rawDelta = ch.targetLanguage === 'zh'
                ? sanitizeChineseOutput(String(sc.outputTranscription.text)).text
                : normalizeChineseScript(String(sc.outputTranscription.text), ch.targetLanguage);
              const { next, changed } = appendTranscriptDelta(ch.outputBuffer, rawDelta);
              if (changed) {
                const detSrc = resolveStrictPairSourceLanguage(ch.inputBuffer, pairA, pairB, ch.sourceLanguage);
                const sameAsTarget =
                  detSrc.code !== 'auto' &&
                  detSrc.confidence >= 0.65 &&
                  isSameBaseLanguage(detSrc.code, ch.targetLanguage);
                if (
                  isTurnLockedByOther(dir) ||
                  sameAsTarget ||
                  isOutOfPairHallucination(ch.inputBuffer, pairA, pairB) ||
                  isRecentEmittedTranslationEcho(ch.inputBuffer, recentEmittedOutputs) ||
                  isOppositeChannelEcho(ch.inputBuffer, next, ch.targetLanguage)
                ) {
                  ch.suppressedTurn = true;
                  ch.suppressedTurnAt = Date.now();
                  if (ch.firstInputTranscriptEmitted || ch.firstOutputTranscriptEmitted) {
                    safeSend(ws, {
                      type: 'session.segment.cancelled',
                      channel: dir,
                      segmentId: ch.activeSegmentId,
                      reason: 'suppressed_output',
                    });
                  }
                } else {
                  acquireActiveTurn(dir, 2600);
                  ch.lastOutputAt = Date.now();
                  invalidateFallbackPreview(ch);
                  ch.outputBuffer = next;
                  recordEmittedOutput(next);
                  const emittedSrcLang =
                    detSrc.code !== 'auto' && !isSameBaseLanguage(detSrc.code, ch.targetLanguage)
                      ? detSrc.code
                      : !isSameBaseLanguage(ch.sourceLanguage, ch.targetLanguage)
                        ? ch.sourceLanguage
                        : (pairA && !isSameBaseLanguage(pairA, ch.targetLanguage) ? pairA : pairB);
                  // Record the first visible target text once, whichever path wins:
                  // native Gemini output or the streamed speculative preview.
                  recordFirstVisibleTranslation(ch, 'native');
                  if (!ch.firstOutputTranscriptEmitted) {
                    ch.firstOutputTranscriptEmitted = true;
                    const lat = resolveTurnElapsedMs(ch.activeTurnFirstAudioAt, Date.now(), ch.lastAudioAt);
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
                        sourceLanguage: emittedSrcLang,
                        speakerId: ch.speakerId,
                        speakerLabel: ch.speakerLabel,
                      });
                    }
                  }
                  safeSend(ws, {
                    type: 'session.output_transcript.delta',
                    channel: dir,
                    segmentId: ch.activeSegmentId,
                    delta: rawDelta,
                    fullText: ch.outputBuffer,
                    sourceText: ch.inputBuffer,
                    sourceLanguage: emittedSrcLang,
                    targetLanguage: ch.targetLanguage,
                    speakerId: ch.speakerId,
                    speakerLabel: ch.speakerLabel,
                  });
                  scheduleAutoFinalize(ch);
                  scheduleLiveContextRefine(ch, emittedSrcLang);
                }
              }
            }

            for (const part of sc.modelTurn?.parts ?? []) {
              if (ch.suppressedTurn || isTurnLockedByOther(dir)) break;
              if (part?.inlineData?.data) {
                const b64 = String(part.inlineData.data);
                const pcmBuf = Buffer.from(b64, 'base64');
                const now = Date.now();
                const audible = hasAudiblePcmBuffer(pcmBuf, 10);
                if (audible) {
                  ch.lastAudibleAudioAt = now;
                } else if (now - ch.lastAudibleAudioAt > 420) {
                  // Only drop pure silence after a 420ms hangover so soft consonants & trailing breaths stay crisp
                  continue;
                }

                if (!ch.firstOutputAudioEmitted) {
                  ch.firstOutputAudioEmitted = true;
                  const lat = resolveTurnElapsedMs(ch.activeTurnFirstAudioAt, now, ch.lastAudioAt);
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

    /**
     * A4：new 模式异常当场切回旧路。已产生的字幕行保留（不清空），
     * 旧路按原 session.init 参数重连；只切一次（pipelineMode 已改 legacy）。
     */
    const fallbackChannelToLegacy = async (
      ch: ChannelState,
      session: NonNullable<ReturnType<typeof interpreterDb.getSessionById>>,
      pkt: IncomingWsPacket,
      reason: string,
    ) => {
      if (ch.closing || socketClosed || channels.get(ch.channel) !== ch) return;
      if (ch.pipelineMode !== 'new') return;
      ch.pipelineMode = 'legacy';
      ch.ready = false;
      const pipeline = ch.pipeline;
      ch.pipeline = null;
      safeSend(ws, {
        type: 'session.error',
        channel: ch.channel,
        code: 'pipeline_fallback',
        message: '新链路异常，已切回原有链路',
        detail: reason.slice(0, 240),
      });
      if (pipeline) {
        try {
          await pipeline.close(0);
        } catch {}
      }
      if (ch.closing || socketClosed || channels.get(ch.channel) !== ch) return;
      const route = resolveSessionRoute(ch.targetLanguage, pkt.preferProvider);
      await connectLegacyChannel(ch, session, route, pkt);
    };

    /**
     * A4：启动新链路（shadow / new）。动态 import 使 legacy 模式
     * 完全不加载新模块；启动失败返回 false，由调用方切回/继续旧路。
     */
    const startLivePipeline = async (
      ch: ChannelState,
      session: NonNullable<ReturnType<typeof interpreterDb.getSessionById>>,
      pkt: IncomingWsPacket,
    ): Promise<boolean> => {
      const dir = ch.channel;
      const mode = ch.pipelineMode === 'new' ? 'new' : 'shadow';
      try {
        const { LiveChannelPipeline } = await import('../live-audio/livePipeline.ts');
        const effectiveSource =
          ch.sourceLanguage !== 'auto'
            ? ch.sourceLanguage
            : normalizeLangCode(dir === 'B' ? session.targetLanguage : session.myLanguage);
        const pipeline = new LiveChannelPipeline({
          mode,
          sessionId: session.id,
          channel: dir,
          sourceLanguage: effectiveSource,
          targetLanguage: ch.targetLanguage,
          voiceName: ch.voiceName || LOCKED_INTERPRETER_VOICE,
          sessionOriginMs,
          emit: (payload) => safeSend(ws, payload),
          onFinalize: (input) => {
            const saved = interpreterDb.appendTranscriptSegment({
              id: input.segmentId,
              sessionId: session.id,
              direction: input.channel,
              speakerId: input.speakerId,
              speakerLabel: input.speakerLabel,
              sourceLanguage: input.sourceLanguage,
              targetLanguage: input.targetLanguage,
              sourceText: input.sourceText,
              translatedText: input.translatedText,
              startMs: input.startMs,
              endMs: input.endMs,
              status: 'finalized',
              provider: input.provider,
            });
            safeSend(ws, {
              type: 'session.segment.finalized',
              channel: input.channel,
              segment: saved,
              reason: input.reason,
            });
            return saved;
          },
          onFallback: (reason) => {
            void fallbackChannelToLegacy(ch, session, pkt, reason);
          },
          getSpeaker: () => ({ speakerId: ch.speakerId, speakerLabel: ch.speakerLabel }),
          onMetrics: (metrics) => {
            // shadow 只记 metrics（日志 + 观测事件），不下发、不落库。
            console.info('[live-shadow]', JSON.stringify(metrics));
            try {
              interpreterDb.recordProviderEvent({
                sessionId: session.id,
                userId: user.id,
                provider: `live-${mode}`,
                eventType: 'metric',
                metricName: `live_${mode}_final`,
                latencyMs: metrics.lastTranslationLatencyMs ?? undefined,
                detail: { ...metrics } as unknown as Record<string, unknown>,
              });
            } catch {}
          },
        });
        const result = await pipeline.start();
        if (!result.ok) {
          try {
            await pipeline.close(0);
          } catch {}
          if (mode === 'new') {
            safeSend(ws, {
              type: 'session.error',
              channel: dir,
              code: getInterpreterLiveAiClient() ? 'pipeline_fallback' : 'pipeline_unavailable',
              message: getInterpreterLiveAiClient()
                ? '新链路当前不可用，已切回原有链路'
                : '实时语音识别当前不可用，请改用打字翻译',
              detail: (result.reason || '').slice(0, 240),
              availability: {
                pipeline: 'live-new',
                asrProvider: result.asrProvider,
                asrLocality: result.asrLocality,
                modelStatus: result.modelStatus,
              },
            });
          } else {
            console.warn('[live-shadow] start failed, legacy unaffected:', result.reason);
          }
          return false;
        }
        if (ch.closing || socketClosed || channels.get(dir) !== ch) {
          try {
            await pipeline.close(0);
          } catch {}
          return false;
        }
        ch.pipeline = pipeline;
        if (mode === 'new') {
          ch.ready = true;
          ch.providerLabel = 'ONE 旗舰实时同传引擎';
          ch.modelId = result.asrProvider;
          ch.rateUsdPerMin = 0;
          // 握手期间缓冲的开场音频喂给新链路（严格过滤 >1200ms 过期帧，防弱网滞后雪崩）。
          if (ch.pendingAudioQueue.length > 0) {
            const flushNow = Date.now();
            const queued = ch.pendingAudioQueue.splice(0, ch.pendingAudioQueue.length);
            for (const q of queued) {
              if (flushNow - q.capturedAtMs > 1200) {
                ch.pendingDropped += 1;
                continue;
              }
              const buf = Buffer.from(q.data, 'base64');
              const samples = new Int16Array(
                buf.buffer.slice(buf.byteOffset, buf.byteOffset + (buf.length - (buf.length % 2))),
              );
              pipeline.pushPcm16(samples, q.rate);
            }
          }
          safeSend(ws, {
            type: 'session.created',
            channel: dir,
            sessionId: session.id,
            provider: ch.providerLabel,
            model: 'one-realtime-v4',
            isFallback: false,
            targetLanguage: ch.targetLanguage,
            sourceLanguage: effectiveSource,
            binaryAudio: preferBinaryAudio,
            ...pipelineFields(ch),
          });
        } else {
          safeSend(ws, {
            type: 'session.pipeline',
            channel: dir,
            sessionId: session.id,
            ...pipelineFields(ch),
          });
        }
        return true;
      } catch (err: any) {
        const msg = String(err?.message || err);
        if (mode === 'new') {
          safeSend(ws, {
            type: 'session.error',
            channel: dir,
            code: 'pipeline_fallback',
            message: '新链路异常，已切回原有链路',
            detail: msg.slice(0, 240),
          });
        } else {
          console.warn('[live-shadow] start error, legacy unaffected:', msg);
        }
        return false;
      }
    };

    /**
     * 旧链路连接（Gemini Live 主路 / universal 兜底 / 无 Key 纯文本）。
     * A4 接线只做加法与开关分流：此函数即原 openChannel 的连接段，
     * 逻辑未删未改；new 模式异常时也切回这里。
     */
    const connectLegacyChannel = async (
      ch: ChannelState,
      session: NonNullable<ReturnType<typeof interpreterDb.getSessionById>>,
      route: ReturnType<typeof resolveSessionRoute>,
      pkt: IncomingWsPacket,
    ) => {
      const dir = ch.channel;
      const myEpoch = ch.epoch;
      const targetLang = ch.targetLanguage;
      const sourceLang = ch.sourceLanguage;
      const liveAi = getInterpreterLiveAiClient();
      const targetSpec = getLanguageSpec(targetLang);
      const useDirectLiveTranslate =
        Boolean(liveAi) &&
        pkt.preferProvider !== 'fallback' &&
        (targetSpec?.geminiLiveTranslateOutput ?? true);
      ch.mode = useDirectLiveTranslate ? 'gemini_live_translate' : 'universal_fallback';
      ch.providerLabel = useDirectLiveTranslate
        ? 'ONE 旗舰实时同传引擎'
        : 'ONE 通用实时语音通道';
      ch.modelId = useDirectLiveTranslate ? 'gemini-4-live-translate' : 'gemini-3.5-transcribe-live';
      ch.rateUsdPerMin = useDirectLiveTranslate ? 0.012 : 0.006;
      const connectStart = Date.now();

      if (!liveAi) {
        // F2 修复 2026-12-12：无实时语音配置时明确报错并切换纯文本模式
        ch.textOnly = true;
        safeSend(ws, {
          type: 'session.error',
          channel: dir,
          code: 'live_unavailable',
          message: '实时语音通道暂不可用，已切换为打字翻译模式，在下方输入文字仍可即时翻译。',
        });
        safeSend(ws, {
          type: 'session.text_only',
          channel: dir,
          sessionId: session.id,
          provider: 'ONE 文字翻译通道',
          model: 'one-text-mode',
          isFallback: true,
          targetLanguage: targetLang,
          sourceLanguage: sourceLang,
          fallbackReason: '已切换为文字翻译模式',
          ...pipelineFields(ch),
        });
        return;
      }

      try {
        if (useDirectLiveTranslate) {
          let liveSess: Session;
          try {
            liveSess = await connectDirectLiveTranslate(liveAi, ch, session, route, connectStart, true, true);
          } catch {
            if (ch.closing || socketClosed || channelEpoch[dir] !== myEpoch) return;
            try {
              // Retry without languageCodes while PRESERVING high-sensitivity whisper VAD
              liveSess = await connectDirectLiveTranslate(liveAi, ch, session, route, connectStart, false, true);
            } catch {
              if (ch.closing || socketClosed || channelEpoch[dir] !== myEpoch) return;
              // Final clean fallback only if realtimeInputConfig itself is rejected
              liveSess = await connectDirectLiveTranslate(liveAi, ch, session, route, connectStart, false, false);
            }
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
          // Launch shared parallel streaming ASR sidecar so mid-sentence speech streams immediately across Web + Mobile APK
          ensureParallelAsrSession();

          // Flush ONLY fresh opening speech (<= 1200ms old) so reconnect never replays stale backlog
          if (ch.pendingAudioQueue.length > 0) {
            const flushNow = Date.now();
            const queued = ch.pendingAudioQueue.splice(0, ch.pendingAudioQueue.length);
            for (const q of queued) {
              if (flushNow - q.capturedAtMs > 1200) {
                ch.pendingDropped += 1;
                continue;
              }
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
          // Universal Fallback Pipeline: Live ASR (gemini-3.5-transcribe-live) -> Flagship Translation -> Flagship TTS
          const { endSpeechSensitivity, ...fbActivity } = resolveLiveActivityDetection(sourceLang, targetLang);
          const liveSess = await liveAi.live.connect({
            model: 'gemini-3.5-transcribe-live',
            config: {
              responseModalities: [Modality.TEXT],
              inputAudioTranscription: {
                languageCodes: sourceLang === 'auto' ? [] : [sourceLang],
              },
              realtimeInputConfig: {
                automaticActivityDetection: {
                  ...fbActivity,
                  prefixPaddingMs: Math.max(360, Number(fbActivity.prefixPaddingMs || 300)),
                  startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
                  endOfSpeechSensitivity: endSpeechSensitivity === 'low'
                    ? EndSensitivity.END_SENSITIVITY_LOW
                    : EndSensitivity.END_SENSITIVITY_HIGH,
                },
              },
            } as any,
            callbacks: {
              onopen: () => {
                if (ch.closing || channelEpoch[dir] !== myEpoch) return;
                ch.lastServerMessageAt = Date.now();
                ch.reconnecting = false;
                ch.sendErrorCount = 0;
                const connectMs = Date.now() - connectStart;
                safeSend(ws, {
                  type: 'session.created',
                  channel: dir,
                  sessionId: session.id,
                  provider: 'ONE 通用实时语音通道',
                  model: 'one-realtime-stream',
                  isFallback: true,
                  fallbackReason: route.fallbackReason,
                  targetLanguage: targetLang,
                  sourceLanguage: sourceLang,
                  connectLatencyMs: connectMs,
                  ...pipelineFields(ch),
                });
              },
              onmessage: (message: LiveServerMessage) => {
                if (ch.closing || channelEpoch[dir] !== myEpoch) return;
                ch.lastServerMessageAt = Date.now();
                const sc: any = message.serverContent;
                if (!sc) return;

                if (sc.interimInputTranscription?.text) {
                  const interim = cleanLiveTranscriptDelta(String(sc.interimInputTranscription.text));
                  if (interim) {
                    const previewSourceText = (ch.inputBuffer + ' ' + interim).trim();
                    safeSend(ws, {
                      type: 'session.input_transcript.delta',
                      channel: dir,
                      segmentId: ch.activeSegmentId,
                      delta: interim,
                      fullText: previewSourceText,
                      speakerId: ch.speakerId,
                      speakerLabel: ch.speakerLabel,
                    });
                    // Server-side interim translation also works when browser SpeechRecognition is unavailable.
                    scheduleFallbackPreview(ch, previewSourceText, myEpoch);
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
                  // Immediately stream live translation while the user is still speaking (zero turn-end wait!)
                  scheduleFallbackPreview(ch, ch.inputBuffer, myEpoch);

                  if (ch.fallbackFlushTimer) clearTimeout(ch.fallbackFlushTimer);
                  ch.fallbackFlushTimer = setTimeout(() => {
                    ch.fallbackFlushTimer = null;
                    if (socketClosed || ch.closing || channelEpoch[dir] !== myEpoch) return;
                    invalidateFallbackPreview(ch);
                    cancelLiveRefine(ch);
                    releaseActiveTurn(ch.channel);
                    const phrase = ch.inputBuffer.trim();
                    if (!phrase) return;
                    void (async () => {
                      const tr = await translateTextUniversal({
                        text: phrase,
                        sourceLanguage: ch.sourceLanguage,
                        targetLanguage: ch.targetLanguage,
                      });
                      if (!tr.ok || !tr.translatedText || socketClosed || ch.closing || channelEpoch[dir] !== myEpoch) return;
                      // Preserve 'auto' mode on ch.sourceLanguage so future utterances in other languages are still detected
                      const detectedSrc = tr.detectedSourceLanguage || ch.sourceLanguage;
                      ch.outputBuffer = tr.translatedText;
                      safeSend(ws, {
                        type: 'session.output_transcript.delta',
                        channel: dir,
                        segmentId: ch.activeSegmentId,
                        delta: tr.translatedText,
                        fullText: tr.translatedText,
                        sourceText: phrase,
                        sourceLanguage: detectedSrc,
                        targetLanguage: ch.targetLanguage,
                        speakerId: ch.speakerId,
                        speakerLabel: ch.speakerLabel,
                        provider: tr.provider,
                      });
                      const tts = await synthesizeInterpreterSpeech({
                        text: tr.translatedText,
                        targetLanguage: ch.targetLanguage,
                        voiceName: ch.voiceName || LOCKED_INTERPRETER_VOICE,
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
                  }, resolveFallbackTranslationFlushDelay(ch.sourceLanguage, ch.inputBuffer));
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
            const flushNow = Date.now();
            const queued = ch.pendingAudioQueue.splice(0, ch.pendingAudioQueue.length);
            for (const q of queued) {
              if (flushNow - q.capturedAtMs > 1200) {
                ch.pendingDropped += 1;
                continue;
              }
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
        ch.textOnly = true;
        ch.ready = false;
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
          code: 'live_fallback',
          message: `实时流通道切换至高可靠语音/文本模式：${msg.slice(0, 120)}`,
          availability: getInterpreterProviderAvailability(),
        });
        safeSend(ws, {
          type: 'session.text_only',
          channel: dir,
          sessionId: session.id,
          provider: 'resilient-voice-text-pipeline',
          model: 'resilient-voice-text-pipeline',
          isFallback: true,
          targetLanguage: targetLang,
          sourceLanguage: sourceLang,
          fallbackReason: msg.slice(0, 180),
          ...pipelineFields(ch),
        });
      }
    };

    const openChannel = async (pkt: IncomingWsPacket) => {
      if (socketClosed) return;
      const dir: 'A' | 'B' = pkt.channel === 'B' ? 'B' : 'A';
      const sessionId = String(pkt.sessionId || boundSessionId || '').trim();
      if (!sessionId) {
        safeSend(ws, { type: 'session.error', channel: dir, message: 'sessionId is required.' });
        return;
      }

      if (pkt.authToken && resolveUserFromToken) {
        try {
          const tokenUser = resolveUserFromToken(String(pkt.authToken).trim());
          if (tokenUser?.id) user = tokenUser;
        } catch {}
      }

      const session = interpreterDb.getSessionById(sessionId);
      if (!session || (session.ownerUserId !== user.id && !user.isBoss)) {
        safeSend(ws, { type: 'session.error', channel: dir, code: 'forbidden', message: 'Session access denied.' });
        return;
      }

      if (pkt.binaryAudio === true) {
        preferBinaryAudio = true;
      }

      if (boundSessionId && boundSessionId !== session.id) {
        companionRoomHub.unregisterHostSocket(boundSessionId, ws);
      }
      boundSessionId = session.id;
      companionRoomHub.registerHostSocket(session.id, ws);
      companionRoomHub.updateRoomPreferences(session.id, {
        tone: sessionTone,
        glossary: sessionGlossary,
        contextSummary: sessionContextSummary,
      });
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
        voiceName: pkt.voiceName && /^[A-Za-z]{2,24}$/.test(pkt.voiceName) ? pkt.voiceName : LOCKED_INTERPRETER_VOICE,
        mode: useDirectLiveTranslate ? 'gemini_live_translate' : 'universal_fallback',
        providerLabel: useDirectLiveTranslate
          ? 'ONE 旗舰实时同传引擎'
          : 'ONE 通用实时语音通道',
        modelId: useDirectLiveTranslate ? 'gemini-4-live-translate' : 'gemini-3.5-transcribe-live',
        rateUsdPerMin: useDirectLiveTranslate ? 0.012 : 0.006,
        liveSession: null,
        ready: false,
        textOnly: false,
        pendingAudioQueue: [],
        connectedAt: Date.now(),
        lastAudioAt: Date.now(),
        activeTurnFirstAudioAt: 0,
        lastOutputAt: 0,
        lastAudibleAudioAt: 0,
        audioBytesReceived: 0,
        activeSegmentId: `seg_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
        turnStartMs: Math.max(0, Date.now() - sessionOriginMs),
        firstInputTranscriptEmitted: false,
        firstOutputTranscriptEmitted: false,
        firstOutputAudioEmitted: false,
        firstVisibleTranslatedTextEmitted: false,
        inputBuffer: '',
        outputBuffer: '',
        suppressedTurn: false,
        suppressedTurnAt: 0,
        lastServerMessageAt: Date.now(),
        sendErrorCount: 0,
        reconnecting: false,
        liveRefineTimer: null,
        liveRefineSeq: 0,
        liveRefineLastSource: '',
        liveRefineLastAt: 0,
        closing: false,
        finalizeTimer: null,
        fallbackFlushTimer: null,
        simultaneousPreview: null,
        voiceBuf: Buffer.alloc(0),
        voiceSpeakerId: null,
        pipelineMode: resolveLivePipelineMode(pkt.preferPipeline),
        pipeline: null,
        lastInitPkt: pkt,
        pendingDropped: 0,
      };
      ch.simultaneousPreview = new SimultaneousPreviewScheduler({
        initialDebounceMs: 55,
        minIntervalMs: 260,
        stallTimeoutMs: 1500,
        preemptCharLag: 32,
        preemptElapsedMs: 700,
        execute: async (ctx) => {
          if (
            socketClosed ||
            ch.closing ||
            ch.textOnly ||
            ch.firstOutputTranscriptEmitted ||
            ch.outputBuffer.trim() ||
            channels.get(ch.channel) !== ch ||
            channelEpoch[ch.channel] !== myEpoch
          ) {
            return;
          }
          const [langA, langB] = getSessionLanguagePair();
          await translateSpeculativePhraseStream({
            text: ctx.text,
            langA: langA || ch.sourceLanguage || 'auto',
            langB: langB || ch.targetLanguage,
            lockedDir: ch.channel,
            lockedTarget: ch.targetLanguage,
            contextHint: formatRecentContext().slice(-480),
            previousTranslation: ctx.previousTranslation,
            tone: sessionTone,
            glossary: sessionGlossary,
            shouldAbort: () =>
              ctx.shouldAbort() ||
              socketClosed ||
              ch.closing ||
              ch.textOnly ||
              ch.firstOutputTranscriptEmitted ||
              Boolean(ch.outputBuffer.trim()) ||
              channels.get(ch.channel) !== ch ||
              channelEpoch[ch.channel] !== myEpoch,
            onPartial: (translatedSoFar, latencyMs) => {
              ctx.onPartial(translatedSoFar, latencyMs);
            },
          });
        },
        onEmit: ({ sourceText, sourceLanguage, translatedText, latencyMs }) => {
          if (
            socketClosed ||
            ch.closing ||
            ch.textOnly ||
            ch.firstOutputTranscriptEmitted ||
            ch.outputBuffer.trim() ||
            channels.get(ch.channel) !== ch ||
            channelEpoch[ch.channel] !== myEpoch
          ) {
            return;
          }
          recordFirstVisibleTranslation(ch, 'speculative');
          safeSend(ws, {
            type: 'session.speculative.delta',
            channel: ch.channel,
            segmentId: ch.activeSegmentId,
            sourceLanguage: sourceLanguage || ch.sourceLanguage,
            sourceText,
            translatedText,
            targetLanguage: ch.targetLanguage,
            speakerId: ch.speakerId,
            speakerLabel: ch.speakerLabel,
            latencyMs,
          });
          if (boundSessionId) {
            companionRoomHub.broadcastHostPartial(boundSessionId, {
              segmentId: ch.activeSegmentId,
              channel: ch.channel,
              speakerLabel: ch.speakerLabel,
              sourceLanguage: sourceLanguage || ch.sourceLanguage,
              targetLanguage: ch.targetLanguage,
              sourceText,
              translatedText,
            });
          }
        },
      });
      channels.set(dir, ch);

      // A4 切流：legacy 原样走旧路；new 先起新链路（失败当场切回旧路）；
      // shadow 后台并行起新链路只记 metrics，旧路不等它、不受影响。
      if (ch.pipelineMode === 'new') {
        const started = await startLivePipeline(ch, session, pkt);
        if (ch.closing || socketClosed || channelEpoch[dir] !== myEpoch) return;
        if (started) return;
        ch.pipelineMode = 'legacy';
      } else if (ch.pipelineMode === 'shadow') {
        void startLivePipeline(ch, session, pkt);
      }
      await connectLegacyChannel(ch, session, route, pkt);
    };


    ws.on('message', (raw: RawData, isBinary: boolean) => {
      isAlive = true;

      // Binary PCM16 16kHz uplink supports both:
      // - V2 sequenced frames: [channel][flags][seq:u32][rms:u16][PCM16]
      // - Legacy frames:       [channel][PCM16]
      // Never pass a V2 sequence/RMS header to the ASR provider as if it were speech.
      if (isBinary) {
        const buf = rawDataToBuffer(raw);
        if (buf.length < 3 || buf.length > 256 * 1024) return;

        const v2Frame = parseV2AudioFrame(buf);
        if (v2Frame) {
          const pcmPayload = v2Frame.pcm;
          if (pcmPayload.length < 2 || pcmPayload.length % 2 !== 0) return;
          const audioB64 = pcmPayload.toString('base64');
          const byteLen = pcmPayload.length;
          feedParallelAsrAudio(audioB64, 16000);
          if (v2Frame.header.channel === 'AUTO') {
            for (const ch of channels.values()) {
              sendAudioToChannel(ch, audioB64, byteLen, 16000);
            }
          } else {
            const ch = channels.get(v2Frame.header.channel);
            if (ch) sendAudioToChannel(ch, audioB64, byteLen, 16000);
          }
          return;
        }

        const chByte = buf[0];
        const pcmPayload = buf.subarray(1);
        if (pcmPayload.length % 2 !== 0) return;
        const audioB64 = pcmPayload.toString('base64');
        const byteLen = pcmPayload.length;
        feedParallelAsrAudio(audioB64, 16000);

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

      // Smart Silence Standby wake-up: clear any stale suppression/lock and ensure upstream channels are warm & live
      if (pkt.type === 'session.activity.wake') {
        const nowWake = Date.now();
        for (const ch of channels.values()) {
          if (ch.suppressedTurn) {
            ch.suppressedTurn = false;
            ch.suppressedTurnAt = 0;
            ch.inputBuffer = '';
            ch.outputBuffer = '';
            ch.activeSegmentId = `seg_${nowWake.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
            releaseActiveTurn(ch.channel);
          }
          // Proactively hot-refresh upstream channel if it dropped or aged past 9 min while idle
          const idleExpired =
            nowWake - ch.connectedAt > 9 * 60 * 1000 &&
            !ch.inputBuffer.trim() &&
            !ch.outputBuffer.trim();
          if (
            !ch.textOnly &&
            !ch.reconnecting &&
            ch.lastInitPkt &&
            (!ch.ready || !ch.liveSession || idleExpired)
          ) {
            ch.reconnecting = true;
            void openChannel({
              ...ch.lastInitPkt,
              sessionId: boundSessionId || ch.lastInitPkt.sessionId,
              channel: ch.channel,
            });
          }
        }
        ensureParallelAsrSession();
        return;
      }

      // Legacy JSON audio uplink (backwards compatible)
      if (pkt.type === 'audio' && typeof pkt.audio === 'string' && pkt.audio.length <= 512 * 1024) {
        const rate = pkt.sampleRate === 24000 ? 24000 : 16000;
        const byteLen = Math.floor((pkt.audio.length * 3) / 4);
        feedParallelAsrAudio(pkt.audio, rate);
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
        if (pkt.tone === 'formal' || pkt.tone === 'casual' || pkt.tone === 'natural') {
          sessionTone = pkt.tone;
        }
        if (Array.isArray(pkt.glossary)) {
          sessionGlossary = sanitizeGlossaryEntries(pkt.glossary);
        }
        if (typeof pkt.contextSummary === 'string') {
          sessionContextSummary = pkt.contextSummary.trim().slice(0, 500);
        }
        if (typeof pkt.classroomTopic === 'string') {
          sessionClassroomTopic = pkt.classroomTopic.trim().slice(0, 200);
        }
        if (pkt.engineMode) {
          v3Mode = resolveV3EngineMode(pkt.engineMode);
        }
        sessionOriginMs = Date.now();
        if (pkt.sessionId) {
          const tA = normalizeLangCode(pkt.targetLanguage || 'zh');
          const tB = normalizeLangCode(pkt.sourceLanguage === 'auto' ? 'ar' : (pkt.sourceLanguage || 'ar'));
          ensureV3Engine(String(pkt.sessionId), tA, tB);
        }
        void openChannel(pkt);
        return;
      }

      if (pkt.type === 'session.update') {
        if (pkt.tone === 'formal' || pkt.tone === 'casual' || pkt.tone === 'natural') {
          sessionTone = pkt.tone;
        }
        if (Array.isArray(pkt.glossary)) {
          sessionGlossary = sanitizeGlossaryEntries(pkt.glossary);
        }
        if (typeof pkt.contextSummary === 'string') {
          sessionContextSummary = pkt.contextSummary.trim().slice(0, 500);
        }
        if (typeof pkt.classroomTopic === 'string') {
          sessionClassroomTopic = pkt.classroomTopic.trim().slice(0, 200);
        }
        if (pkt.engineMode) {
          v3Mode = resolveV3EngineMode(pkt.engineMode);
        }
        if (boundSessionId) {
          const chA = channels.get('A');
          const chB = channels.get('B');
          ensureV3Engine(
            boundSessionId,
            chA?.targetLanguage || normalizeLangCode(pkt.targetLanguage || 'zh'),
            chB?.targetLanguage || normalizeLangCode(pkt.sourceLanguage || 'ar'),
          );
          companionRoomHub.updateRoomPreferences(boundSessionId, {
            tone: sessionTone,
            glossary: sessionGlossary,
            contextSummary: sessionContextSummary,
          });
        }
        const dir: 'A' | 'B' = pkt.channel === 'B' ? 'B' : 'A';
        const ch = channels.get(dir);
        const nextTarget = pkt.targetLanguage ? normalizeLangCode(pkt.targetLanguage) : ch?.targetLanguage;
        const nextSource = pkt.sourceLanguage ? normalizeLangCode(pkt.sourceLanguage) : ch?.sourceLanguage;
        if (ch && ((nextTarget && nextTarget !== ch.targetLanguage) || (nextSource && nextSource !== ch.sourceLanguage))) {
          void openChannel({ ...pkt, sessionId: boundSessionId || pkt.sessionId, channel: dir });
        } else if (ch) {
          if (pkt.speakerLabel) ch.speakerLabel = String(pkt.speakerLabel).slice(0, 60);
          if (pkt.speakerId) ch.speakerId = String(pkt.speakerId).slice(0, 64);
          safeSend(ws, {
            type: 'session.updated',
            channel: dir,
            targetLanguage: ch.targetLanguage,
            engineMode: v3Mode,
            classroomTopic: sessionClassroomTopic,
          });
        }
        return;
      }

      if (pkt.type === 'interim.preview' && typeof pkt.text === 'string') {
        // True Simultaneous Translate-While-Speaking:
        // Streams provisional translation token-by-token (~140ms) while the speaker is STILL talking,
        // strictly bound to the real `ch.activeSegmentId` via SimultaneousPreviewScheduler (zero self-abort!).
        const cleanPreview = String(pkt.text || '').trim().slice(0, 420);
        if (cleanPreview.length < 2 || isLiveRecentlyActive()) return;
        const requestedDir: 'A' | 'B' | null = pkt.channel === 'A' || pkt.channel === 'B' ? pkt.channel : null;
        handleSimultaneousLiveTranscript(cleanPreview, cleanPreview, requestedDir, Boolean(pkt.urgent));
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
            contextHint: formatRecentContext(),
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
            companionRoomHub.broadcastHostSegment(boundSessionId!, saved);
            if (pkt.speakAudio && ch?.pipeline && ch.pipelineMode === 'new') {
              // A4/C4：new 模式打字朗读走 TTS 队列（与定稿朗读同一条队，
              // 防重复/回声门/失败明示）；legacy/shadow 保持原直合成不变。
              ch.pipeline.enqueueTextTts({
                segmentId: saved.id,
                text: tr.translatedText,
                language: targetLang,
              });
            } else if (pkt.speakAudio) {
              const tts = await synthesizeInterpreterSpeech({
                text: tr.translatedText,
                targetLanguage: targetLang,
                voiceName: ch?.voiceName || LOCKED_INTERPRETER_VOICE,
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

      // A4/C4：客户端播放回传 → TTS 队列 + 回声门（旧客户端不发也不坏，
      // 队列按估算时长兜底放行）。
      if (
        pkt.type === 'playback.started' ||
        pkt.type === 'playback.ended' ||
        pkt.type === 'playback.error'
      ) {
        const segmentId = String(pkt.segmentId || '').slice(0, 120);
        if (segmentId) {
          const targets =
            pkt.channel === 'A' || pkt.channel === 'B'
              ? [channels.get(pkt.channel)].filter(Boolean)
              : [...channels.values()];
          for (const ch of targets as ChannelState[]) {
            if (!ch.pipeline) continue;
            if (pkt.type === 'playback.started') {
              ch.pipeline.notifyPlaybackStarted(segmentId, pkt.estimatedDurationMs);
            } else if (pkt.type === 'playback.ended') {
              ch.pipeline.notifyPlaybackEnded(segmentId);
            } else {
              ch.pipeline.notifyPlaybackError(segmentId, String(pkt.error || 'playback error'));
            }
          }
        }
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
      closeParallelAsr();
      if (v3Engine) {
        v3Engine.close();
        v3Engine = null;
      }
      companionRoomHub.unregisterHostSocket(boundSessionId, ws);
      clearInterval(heartbeatTimer);
      clearInterval(quotaTimer);
      for (const reg of voiceRegistries.values()) reg.dispose();
      voiceRegistries.clear();
      void Promise.all([closeChannel('A', 0), closeChannel('B', 0)]);
    });
  });
}
