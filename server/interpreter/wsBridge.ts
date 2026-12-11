/**
 * ONE INTERPRETER — Real-Time Bidirectional WebSocket Streaming Bridge (/ws/interpreter)
 * (Parts 2.4, 3.2, 3.3, 4.1, 4.3, 12.1, 14)
 *
 * Manages independent streaming translation channels (Direction A & Direction B) per session:
 *  - Primary Live Speech-to-Speech: Gemini 4 Live Translate (`gemini-4-live-translate`)
 *    emitting live `session.input_transcript.delta`, `session.output_transcript.delta`,
 *    `session.output_audio.delta` (24kHz PCM16), and finalized segments persisted incrementally.
 *  - Explicit Universal Fallback Pipeline: `gemini-3.5-transcribe-live` live ASR ->
 *    streaming text translation (`translateTextUniversal`) -> `gemini-3.8-flash-lite-tts`.
 *  - Proper session lifecycle: handles `session.init`, `audio`, `session.update`, `session.close`
 *    (drains pending output before emitting `session.closed`), and records granular latency metrics.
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
  connectedAt: number;
  lastAudioAt: number;
  audioBytesReceived: number;
  activeSegmentId: string;
  turnStartMs: number;
  firstInputTranscriptEmitted: boolean;
  firstOutputTranscriptEmitted: boolean;
  firstOutputAudioEmitted: boolean;
  inputBuffer: string;
  outputBuffer: string;
  closing: boolean;
  fallbackFlushTimer: ReturnType<typeof setTimeout> | null;
}

interface IncomingWsPacket {
  type: 'session.init' | 'session.update' | 'audio' | 'text.translate' | 'session.close' | 'ping';
  sessionId?: string;
  channel?: 'A' | 'B';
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
    const channels = new Map<'A' | 'B', ChannelState>();

    const finalizeChannelSegment = (ch: ChannelState, reason: 'turn_complete' | 'close' | 'flush') => {
      const src = ch.inputBuffer.trim();
      const tgt = ch.outputBuffer.trim();
      if (!src && !tgt) return;

      const endMs = Math.max(0, Date.now() - sessionOriginMs);
      const startMs = Math.max(0, Math.min(endMs, ch.turnStartMs));
      const segId = ch.activeSegmentId;

      if (boundSessionId) {
        const saved = interpreterDb.appendTranscriptSegment({
          id: segId,
          sessionId: boundSessionId,
          direction: ch.channel,
          speakerId: ch.speakerId,
          speakerLabel: ch.speakerLabel,
          sourceLanguage: ch.sourceLanguage,
          targetLanguage: ch.targetLanguage,
          sourceText: src,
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
      }

      // Reset turn buffers for next continuous utterance (never overwrite historical segments!)
      ch.activeSegmentId = `seg_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      ch.inputBuffer = '';
      ch.outputBuffer = '';
      ch.turnStartMs = endMs;
      ch.firstInputTranscriptEmitted = false;
      ch.firstOutputTranscriptEmitted = false;
      ch.firstOutputAudioEmitted = false;
    };

    const flushUsageForChannel = (ch: ChannelState) => {
      if (!boundSessionId) return;
      // 16kHz PCM16 mono = 32,000 bytes/sec => 1,920,000 bytes/min
      const audioMinutes = ch.audioBytesReceived / 1_920_000;
      if (audioMinutes > 0.005) {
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
        ch.audioBytesReceived = 0;
      }
    };

    const closeChannel = async (dir: 'A' | 'B', drainMs = 600) => {
      const ch = channels.get(dir);
      if (!ch) return;
      ch.closing = true;
      if (ch.fallbackFlushTimer) {
        clearTimeout(ch.fallbackFlushTimer);
        ch.fallbackFlushTimer = null;
      }
      if (drainMs > 0 && (ch.inputBuffer.trim() || ch.outputBuffer.trim())) {
        await new Promise((r) => setTimeout(r, Math.min(drainMs, 1200)));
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
        await closeChannel(dir, 150);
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
        connectedAt: Date.now(),
        lastAudioAt: Date.now(),
        audioBytesReceived: 0,
        activeSegmentId: `seg_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
        turnStartMs: Math.max(0, Date.now() - sessionOriginMs),
        firstInputTranscriptEmitted: false,
        firstOutputTranscriptEmitted: false,
        firstOutputAudioEmitted: false,
        inputBuffer: '',
        outputBuffer: '',
        closing: false,
        fallbackFlushTimer: null,
      };
      channels.set(dir, ch);

      const connectStart = Date.now();

      if (!liveAi) {
        // No Gemini Live key — still support explicit text/fallback translation messages cleanly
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
          // Dedicated real-time speech-to-speech interpreter model (gemini-4-live-translate)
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
                    interpreterDb.recordProviderEvent({
                      sessionId: session.id,
                      userId: user.id,
                      provider: ch.providerLabel,
                      eventType: 'metric',
                      metricName: 'first_source_transcript_ms',
                      latencyMs: lat,
                    });
                    safeSend(ws, { type: 'session.metrics', channel: dir, metric: 'first_source_transcript_ms', latencyMs: lat });
                  }
                  // Prevent accidental duplicate tail fragments
                  if (!ch.inputBuffer.endsWith(delta)) {
                    ch.inputBuffer += delta;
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

                if (sc.outputTranscription?.text) {
                  const delta = String(sc.outputTranscription.text);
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
                  }
                  if (!ch.outputBuffer.endsWith(delta)) {
                    ch.outputBuffer += delta;
                    safeSend(ws, {
                      type: 'session.output_transcript.delta',
                      channel: dir,
                      segmentId: ch.activeSegmentId,
                      delta,
                      fullText: ch.outputBuffer,
                      targetLanguage: ch.targetLanguage,
                      speakerId: ch.speakerId,
                      speakerLabel: ch.speakerLabel,
                    });
                  }
                }

                for (const part of sc.modelTurn?.parts ?? []) {
                  if (part?.inlineData?.data) {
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
                      audio: part.inlineData.data,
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
                  safeSend(ws, { type: 'session.disconnected', channel: dir, reconnectable: true });
                }
              },
            },
          });
          ch.liveSession = liveSess;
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

                  // Trigger streaming clause translation + optional TTS after natural pause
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
                  }, 550);
                }
              },
              onerror: (err: any) => {
                safeSend(ws, { type: 'session.error', channel: dir, message: String(err?.message || err) });
              },
              onclose: () => {
                if (!ch.closing) {
                  finalizeChannelSegment(ch, 'close');
                  flushUsageForChannel(ch);
                  safeSend(ws, { type: 'session.disconnected', channel: dir, reconnectable: true });
                }
              },
            },
          });
          ch.liveSession = liveSess;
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
          // Re-open channel seamlessly with new target language
          void openChannel({ ...pkt, sessionId: boundSessionId || pkt.sessionId, channel: dir });
        } else if (ch) {
          if (pkt.speakerLabel) ch.speakerLabel = pkt.speakerLabel.slice(0, 60);
          if (pkt.speakerId) ch.speakerId = pkt.speakerId.slice(0, 64);
          safeSend(ws, { type: 'session.updated', channel: dir, targetLanguage: ch.targetLanguage });
        }
        return;
      }

      if (pkt.type === 'audio' && pkt.audio) {
        const dir: 'A' | 'B' = pkt.channel === 'B' ? 'B' : 'A';
        const ch = channels.get(dir);
        if (!ch || !ch.liveSession || ch.closing) return;
        ch.lastAudioAt = Date.now();
        ch.audioBytesReceived += Math.floor((pkt.audio.length * 3) / 4);
        const rate = pkt.sampleRate === 24000 ? 24000 : 16000;
        try {
          ch.liveSession.sendRealtimeInput({
            audio: {
              data: pkt.audio,
              mimeType: `audio/pcm;rate=${rate}`,
            },
          });
        } catch {}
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
        })();
        return;
      }

      if (pkt.type === 'session.close') {
        if (pkt.channel) {
          void closeChannel(pkt.channel, 600);
        } else {
          void Promise.all([closeChannel('A', 600), closeChannel('B', 600)]);
        }
      }
    });

    ws.on('close', () => {
      void Promise.all([closeChannel('A', 0), closeChannel('B', 0)]);
    });
  });
}
