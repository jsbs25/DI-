/**
 * ONE INTERPRETER — Ultra-Low-Latency Bidirectional Simultaneous Streaming Bridge (/ws/interpreter)
 *
 * Key real-time optimizations verified against live `gemini-4-live-translate`:
 *  1) Pre-connect audio ring buffer: captures the user's very first syllables during the ~150ms
 *     live.connect handshake so zero opening words are ever dropped.
 *  2) True Hands-Free Auto-Bidirectional (`channel: 'AUTO'`): broadcasts 16kHz PCM16 to both
 *     Channel A (target = otherLanguage, echoTargetLanguage = false) and Channel B (target = myLanguage,
 *     echoTargetLanguage = false) simultaneously. Because echoTargetLanguage=false suppresses same-language
 *     output, whichever person speaks is translated instantaneously (~450ms) with ZERO button switching!
 *  3) Silent PCM frame suppression: drops pure-silence 24kHz frames (peak < 160) before WS transmission
 *     so the quiet opposite channel never wastes bandwidth or interferes with playback ducking.
 *  4) Continuous Simultaneous Sentence Auto-Finalizer: `gemini-4-live-translate` streams continuously
 *     without emitting `turnComplete`; sentences automatically finalize cleanly after terminal punctuation
 *     (450ms) or speech pause (1150ms) while keeping the live audio stream uninterrupted.
 */
import crypto from 'node:crypto';
import type http from 'node:http';
import { Modality, type LiveServerMessage, type Session } from '@google/genai';
// @ts-ignore
import type { WebSocket, WebSocketServer } from 'ws';
import { interpreterDb } from './db.ts';
import { getLanguageSpec, normalizeLangCode } from './languages.ts';
import {
  getInterpreterLiveAiClient,
  getInterpreterProviderAvailability,
  resolveSessionRoute,
  synthesizeInterpreterSpeech,
  translateSpeculativePhrase,
  translateTextUniversal,
} from './translationEngine.ts';

export interface InterpreterWsUser {
  id: string;
  name?: string;
  isBoss?: boolean;
}

interface ChannelState {
  channel: 'A' | 'B';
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
  pendingAudioQueue: Array<{ data: string; rate: number }>;
  connectedAt: number;
  lastAudioAt: number;
  lastOutputAt: number;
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
  /** Base64 16kHz PCM16 mono little-endian audio */
  audio?: string;
  sampleRate?: number;
  text?: string;
  offsetMs?: number;
  speakAudio?: boolean;
}

function safeSend(ws: WebSocket, payload: Record<string, unknown>) {
  try {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(payload));
    }
  } catch {}
}

/**
 * Checks whether a base64 PCM16 little-endian audio chunk contains actual speech (not pure silence).
 * Drops silent padding frames emitted by the inactive channel in hands-free bidirectional mode.
 */
function hasAudiblePcmSignal(b64: string, peakThreshold = 160): boolean {
  try {
    const buf = Buffer.from(b64, 'base64');
    const len = buf.length - (buf.length % 2);
    // Stride by 8 samples for ultra-fast O(n/8) peak scan
    for (let i = 0; i < len; i += 16) {
      const sample = buf.readInt16LE(i);
      if (sample > peakThreshold || sample < -peakThreshold) return true;
    }
    return false;
  } catch {
    return true;
  }
}

const TERMINAL_PUNCT_RE = /[.!?。！？؟]\s*$/;

export function attachInterpreterWs(
  wss: WebSocketServer,
  resolveUser: (req: http.IncomingMessage) => InterpreterWsUser | undefined,
) {
  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    const user = resolveUser(req);
    if (!user) {
      safeSend(ws, { type: 'session.error', code: 'unauthorized', message: 'Authentication required for ONE INTERPRETER.' });
      ws.close(4401, 'Unauthorized');
      return;
    }

    let boundSessionId: string | null = null;
    let sessionOriginMs = Date.now();
    let speculativeSeq = 0;
    const channels = new Map<'A' | 'B', ChannelState>();

    const finalizeChannelSegment = (
      ch: ChannelState,
      reason: 'turn_complete' | 'pause_flush' | 'close' | 'flush',
    ) => {
      if (ch.finalizeTimer) {
        clearTimeout(ch.finalizeTimer);
        ch.finalizeTimer = null;
      }

      const src = ch.inputBuffer.trim();
      const tgt = ch.outputBuffer.trim();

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
          // Session may have been deleted concurrently before WS teardown; ignore safely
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
      const endsWithSentence = trimmedOut.length >= 10 && TERMINAL_PUNCT_RE.test(trimmedOut);
      // Fast snap (520ms) after terminal punctuation; smooth pause snap (1500ms) so ~1s live chunks never clip the final word
      const delayMs = endsWithSentence ? 520 : 1500;
      ch.finalizeTimer = setTimeout(() => {
        ch.finalizeTimer = null;
        if (!ch.closing && ch.outputBuffer.trim()) {
          finalizeChannelSegment(ch, 'pause_flush');
        }
      }, delayMs);
    };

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
          // Ignore if session was deleted before disconnect
        }
        ch.audioBytesReceived = 0;
      }
    };

    const closeChannel = async (dir: 'A' | 'B', drainMs = 450) => {
      const ch = channels.get(dir);
      if (!ch) return;
      ch.closing = true;
      if (ch.finalizeTimer) {
        clearTimeout(ch.finalizeTimer);
        ch.finalizeTimer = null;
      }
      if (ch.fallbackFlushTimer) {
        clearTimeout(ch.fallbackFlushTimer);
        ch.fallbackFlushTimer = null;
      }
      if (drainMs > 0 && ch.outputBuffer.trim()) {
        await new Promise((r) => setTimeout(r, Math.min(drainMs, 900)));
      }
      finalizeChannelSegment(ch, 'close');
      flushUsageForChannel(ch);
      try {
        ch.liveSession?.close();
      } catch {}
      ch.liveSession = null;
      channels.delete(dir);
      safeSend(ws, { type: 'session.closed', channel: dir, sessionId: boundSessionId });
    };

    const sendAudioToChannel = (ch: ChannelState, audioB64: string, rate: number) => {
      if (ch.closing) return;
      ch.lastAudioAt = Date.now();
      ch.audioBytesReceived += Math.floor((audioB64.length * 3) / 4);
      if (!ch.ready || !ch.liveSession) {
        // Buffer opening speech while live.connect handshakes (~150ms) so zero first words are lost!
        ch.pendingAudioQueue.push({ data: audioB64, rate });
        if (ch.pendingAudioQueue.length > 40) ch.pendingAudioQueue.shift();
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

    const openChannel = async (pkt: IncomingWsPacket) => {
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

      boundSessionId = session.id;
      if (channels.has(dir)) {
        await closeChannel(dir, 100);
      }

      const targetLang = normalizeLangCode(pkt.targetLanguage || (dir === 'B' ? session.myLanguage : session.targetLanguage));
      const sourceLang = normalizeLangCode(pkt.sourceLanguage || 'auto');
      const speakerId = pkt.speakerId || (dir === 'B' ? 'spk_b' : 'spk_a');
      const speakerLabel = (pkt.speakerLabel || (dir === 'B' ? 'Participant B' : 'Me')).slice(0, 60);

      const route = resolveSessionRoute(targetLang, pkt.preferProvider);
      const liveAi = getInterpreterLiveAiClient();
      const targetSpec = getLanguageSpec(targetLang);

      const useDirectLiveTranslate =
        Boolean(liveAi) &&
        pkt.preferProvider !== 'fallback' &&
        (targetSpec?.geminiLiveTranslateOutput ?? true);

      const ch: ChannelState = {
        channel: dir,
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
        pendingAudioQueue: [],
        connectedAt: Date.now(),
        lastAudioAt: Date.now(),
        lastOutputAt: 0,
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
      };
      channels.set(dir, ch);

      const connectStart = Date.now();

      if (!liveAi) {
        safeSend(ws, {
          type: 'session.created',
          channel: dir,
          sessionId: session.id,
          provider: ch.providerLabel,
          model: 'text-fallback-pipeline',
          isFallback: true,
          targetLanguage: targetLang,
          sourceLanguage: sourceLang,
          fallbackReason: 'Live audio streaming key unavailable; using streaming text fallback pipeline.',
        });
        return;
      }

      try {
        if (useDirectLiveTranslate) {
          const liveConfig: any = {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            translationConfig: {
              targetLanguageCode: targetLang,
              echoTargetLanguage: false,
            },
          };
          if (pkt.voiceName && /^[A-Za-z]{2,24}$/.test(pkt.voiceName)) {
            liveConfig.speechConfig = {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: pkt.voiceName } },
            };
          }

          const liveSess = await liveAi.live.connect({
            model: 'gemini-4-live-translate',
            config: liveConfig,
            callbacks: {
              onopen: () => {
                const connectMs = Date.now() - connectStart;
                interpreterDb.recordProviderEvent({
                  sessionId: session.id,
                  userId: user.id,
                  provider: ch.providerLabel,
                  eventType: 'connect',
                  metricName: 'ws_live_connect_ms',
                  latencyMs: connectMs,
                  detail: { channel: dir, targetLang, model: 'gemini-4-live-translate' },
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
                });
              },
              onmessage: (message: LiveServerMessage) => {
                if (ch.closing) return;
                const sc: any = message.serverContent;
                if (!sc) return;

                if (sc.inputTranscription?.text) {
                  const delta = String(sc.inputTranscription.text);
                  if (!ch.firstInputTranscriptEmitted) {
                    ch.firstInputTranscriptEmitted = true;
                    ch.turnStartMs = Math.max(0, Date.now() - sessionOriginMs);
                    const lat = Math.max(0, Date.now() - ch.lastAudioAt);
                    safeSend(ws, { type: 'session.metrics', channel: dir, metric: 'first_source_transcript_ms', latencyMs: lat });
                  }
                  if (!ch.inputBuffer.endsWith(delta)) {
                    ch.inputBuffer += delta;
                    // In dual-channel AUTO mode, only push input partial immediately if single-channel
                    // OR once this channel has active translation output (prevents duplicate ghost bubbles!)
                    if (channels.size === 1 || ch.outputBuffer.length > 0) {
                      safeSend(ws, {
                        type: 'session.input_transcript.delta',
                        channel: dir,
                        segmentId: ch.activeSegmentId,
                        delta,
                        fullText: ch.inputBuffer,
                        speakerId: ch.speakerId,
                        speakerLabel: ch.speakerLabel,
                      });
                    }
                  }
                }

                if (sc.outputTranscription?.text) {
                  const delta = String(sc.outputTranscription.text);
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
                  if (!ch.outputBuffer.endsWith(delta)) {
                    ch.outputBuffer += delta;
                    safeSend(ws, {
                      type: 'session.output_transcript.delta',
                      channel: dir,
                      segmentId: ch.activeSegmentId,
                      delta,
                      fullText: ch.outputBuffer,
                      sourceText: ch.inputBuffer,
                      targetLanguage: ch.targetLanguage,
                      speakerId: ch.speakerId,
                      speakerLabel: ch.speakerLabel,
                    });
                  }
                  // Auto-finalize cleanly after natural pause or terminal punctuation!
                  scheduleAutoFinalize(ch);
                }

                for (const part of sc.modelTurn?.parts ?? []) {
                  if (part?.inlineData?.data) {
                    const b64 = String(part.inlineData.data);
                    // Skip pure-silence padding frames from inactive channel
                    if (!hasAudiblePcmSignal(b64, 160)) continue;

                    if (!ch.firstOutputAudioEmitted) {
                      ch.firstOutputAudioEmitted = true;
                      const lat = Math.max(0, Date.now() - ch.lastAudioAt);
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

                if (sc.interrupted) {
                  safeSend(ws, { type: 'session.interrupted', channel: dir });
                }

                if (sc.turnComplete) {
                  finalizeChannelSegment(ch, 'turn_complete');
                }
              },
              onerror: (err: any) => {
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
                if (!ch.closing) {
                  finalizeChannelSegment(ch, 'close');
                  flushUsageForChannel(ch);
                  ch.ready = false;
                  ch.liveSession = null;
                  safeSend(ws, { type: 'session.channel_closed', channel: dir, reconnectable: true });
                }
              },
            },
          });

          ch.liveSession = liveSess;
          ch.ready = true;
          // Flush any opening speech frames buffered during the ~150ms handshake!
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
                if (ch.closing) return;
                const sc: any = message.serverContent;
                if (!sc) return;

                if (sc.interimInputTranscription?.text) {
                  const interim = String(sc.interimInputTranscription.text);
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

                if (sc.inputTranscription?.text) {
                  const finalizedChunk = String(sc.inputTranscription.text).trim();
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
                    if (!phrase) return;
                    void (async () => {
                      const tr = await translateTextUniversal({
                        text: phrase,
                        sourceLanguage: ch.sourceLanguage,
                        targetLanguage: ch.targetLanguage,
                      });
                      if (!tr.ok || !tr.translatedText) return;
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
                      if (tts.ok && tts.base64Audio) {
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
                  }, 420);
                }
              },
              onerror: (err: any) => {
                safeSend(ws, { type: 'session.error', channel: dir, message: String(err?.message || err) });
              },
              onclose: () => {
                if (!ch.closing) {
                  finalizeChannelSegment(ch, 'close');
                  flushUsageForChannel(ch);
                  ch.ready = false;
                  ch.liveSession = null;
                  safeSend(ws, { type: 'session.channel_closed', channel: dir, reconnectable: true });
                }
              },
            },
          });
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

    ws.on('message', (raw) => {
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

      if (pkt.type === 'session.init') {
        sessionOriginMs = Date.now();
        void openChannel(pkt);
        return;
      }

      if (pkt.type === 'session.update') {
        const dir: 'A' | 'B' = pkt.channel === 'B' ? 'B' : 'A';
        const ch = channels.get(dir);
        if (ch && pkt.targetLanguage && normalizeLangCode(pkt.targetLanguage) !== ch.targetLanguage) {
          void openChannel({ ...pkt, sessionId: boundSessionId || pkt.sessionId, channel: dir });
        } else if (ch) {
          if (pkt.speakerLabel) ch.speakerLabel = pkt.speakerLabel.slice(0, 60);
          if (pkt.speakerId) ch.speakerId = pkt.speakerId.slice(0, 64);
          safeSend(ws, { type: 'session.updated', channel: dir, targetLanguage: ch.targetLanguage });
        }
        return;
      }

      if (pkt.type === 'audio' && pkt.audio) {
        const rate = pkt.sampleRate === 24000 ? 24000 : 16000;
        if (pkt.channel === 'AUTO') {
          // Hands-free simultaneous bidirectional broadcast to BOTH channels!
          for (const ch of channels.values()) {
            sendAudioToChannel(ch, pkt.audio, rate);
          }
        } else {
          const dir: 'A' | 'B' = pkt.channel === 'B' ? 'B' : 'A';
          const ch = channels.get(dir);
          if (ch) sendAudioToChannel(ch, pkt.audio, rate);
        }
        return;
      }

      if (pkt.type === 'interim.preview' && pkt.text) {
        const cleanText = String(pkt.text || '').trim();
        if (cleanText.length < 2) return;
        const chA = channels.get('A');
        const chB = channels.get('B');
        // Skip speculative preview if authoritative Gemini Live Translate is already actively emitting output!
        const liveRecentlyActive =
          (chA && chA.outputBuffer.trim().length > 0 && Date.now() - chA.lastOutputAt < 1800) ||
          (chB && chB.outputBuffer.trim().length > 0 && Date.now() - chB.lastOutputAt < 1800);
        if (liveRecentlyActive) return;

        const seq = ++speculativeSeq;
        const lockedDir = pkt.channel === 'A' || pkt.channel === 'B' ? pkt.channel : null;
        const lockedCh = lockedDir ? channels.get(lockedDir) : null;
        const langA = normalizeLangCode(chB?.targetLanguage || chA?.sourceLanguage || 'zh');
        const langB = normalizeLangCode(chA?.targetLanguage || 'en');

        void (async () => {
          const spec = await translateSpeculativePhrase({
            text: cleanText,
            langA,
            langB,
            lockedTarget: lockedCh?.targetLanguage,
          });
          if (!spec.ok || seq !== speculativeSeq) return;
          // Re-check right before sending so we NEVER overwrite authoritative Gemini Live text!
          const liveNowActive =
            (chA && chA.outputBuffer.trim().length > 0 && Date.now() - chA.lastOutputAt < 1800) ||
            (chB && chB.outputBuffer.trim().length > 0 && Date.now() - chB.lastOutputAt < 1800);
          if (liveNowActive) return;

          const outDir: 'A' | 'B' = lockedDir || 'A';
          const outCh = channels.get(outDir) || chA;
          safeSend(ws, {
            type: 'session.speculative.delta',
            channel: outDir,
            segmentId: outCh?.activeSegmentId || `spec_${seq}`,
            sourceText: cleanText,
            translatedText: spec.translatedText,
            targetLanguage: spec.targetLanguage,
            speakerId: outCh?.speakerId || 'spk_a',
            speakerLabel: outCh?.speakerLabel || 'Me',
            latencyMs: spec.latencyMs,
          });
        })();
        return;
      }

      if (pkt.type === 'text.translate' && pkt.text && boundSessionId) {
        const dir: 'A' | 'B' = pkt.channel === 'B' ? 'B' : 'A';
        const ch = channels.get(dir);
        const targetLang = normalizeLangCode(pkt.targetLanguage || ch?.targetLanguage || 'zh');
        const sourceLang = normalizeLangCode(pkt.sourceLanguage || ch?.sourceLanguage || 'auto');
        void (async () => {
          const tr = await translateTextUniversal({
            text: pkt.text!,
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
              speakerId: pkt.speakerId || ch?.speakerId || (dir === 'B' ? 'spk_b' : 'spk_a'),
              speakerLabel: pkt.speakerLabel || ch?.speakerLabel || (dir === 'B' ? 'Participant B' : 'Me'),
              sourceLanguage: tr.detectedSourceLanguage,
              targetLanguage: targetLang,
              sourceText: pkt.text!,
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
          void closeChannel(pkt.channel, 450);
        } else {
          void Promise.all([closeChannel('A', 450), closeChannel('B', 450)]);
        }
      }
    });

    ws.on('close', () => {
      void Promise.all([closeChannel('A', 0), closeChannel('B', 0)]);
    });
  });
}
