import { randomUUID } from 'node:crypto';
import type http from 'node:http';
import { verifyRtcTokenStrict } from './token.ts';
import { RtcTurnController } from './turn_controller.ts';
import { modelRouter } from '../gateway/router.ts';
import { appendConversationMessage, ensureConversationRow } from '../memory/context.ts';

interface WsLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: string, listener: (...args: any[]) => void): void;
}

interface WssLike {
  on(event: 'connection', listener: (ws: WsLike, req: http.IncomingMessage) => void): void;
}

export function attachAiCompanionWs(wss: WssLike): void {
  wss.on('connection', (ws: WsLike, req: http.IncomingMessage) => {
    const rawUrl = req.url || '/ws/ai-companion';
    const parsedUrl = new URL(rawUrl, 'http://localhost');
    const token = parsedUrl.searchParams.get('token') || '';
    const room = parsedUrl.searchParams.get('room') || undefined;

    const verified = verifyRtcTokenStrict(token, room);
    if (!verified.ok) {
      ws.send(JSON.stringify({ type: 'error', status: verified.status, error: verified.error }));
      ws.close(4001, verified.error);
      return;
    }

    const userId = String(verified.payload?.userId || verified.payload?.metadata?.userId || randomUUID());
    const isTemporary = Boolean(verified.payload?.metadata?.isTemporary);
    const roomId = String(verified.payload?.room || verified.payload?.video?.room || 'companion');
    const conversationId = randomUUID();

    const sendJson = (payload: Record<string, unknown>) => {
      if (ws.readyState === 1) {
        ws.send(JSON.stringify(payload));
      }
    };

    const controller = new RtcTurnController({
      onEvent: (event) => {
        sendJson(event as unknown as Record<string, unknown>);
      },
    });

    if (!isTemporary) {
      void ensureConversationRow({
        conversationId,
        userId,
        title: `Voice Companion · ${roomId}`,
        isTemporary: false,
      });
    }

    controller.startListening();
    sendJson({
      type: 'session.ready',
      room: roomId,
      conversationId,
      isTemporary,
      turnEpoch: controller.getTurnEpoch(),
    });

    ws.on('message', async (raw: Buffer | string) => {
      let msg: any;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }

      if (msg?.type === 'vad.activity') {
        controller.onUserVadActivity(Number(msg.rmsLevel || 0), Number(msg.speechDurationMs || 0));
        return;
      }

      if (msg?.type === 'transcript.partial') {
        const text = String(msg.text || '');
        controller.onPartialTranscript(text);
        sendJson({
          type: 'transcript.partial',
          utterance_id: String(msg.utterance_id || ''),
          lang: String(msg.lang || 'zh'),
          text,
          turn_epoch: controller.getTurnEpoch(),
        });
        return;
      }

      if (msg?.type === 'session.control') {
        if (msg.action === 'mute_mic' || msg.action === 'toggle_camera') {
          sendJson({
            type: 'session.control',
            action: msg.action,
            enabled: Boolean(msg.enabled),
            turnEpoch: controller.getTurnEpoch(),
          });
        } else if (msg.action === 'speech_finished') {
          controller.finishAssistantSpeaking(Number(msg.turnEpoch ?? controller.getTurnEpoch()));
        } else if (msg.action === 'reconnect') {
          controller.handleReconnect();
        }
        return;
      }

      if (msg?.type === 'transcript.final') {
        const utteranceId = String(msg.utterance_id || `utt_${randomUUID().slice(0, 8)}`);
        const text = String(msg.text || '').trim();
        const lang = String(msg.lang || 'zh');

        const decision = controller.onFinalTranscript(utteranceId, text);
        sendJson({
          type: 'transcript.final',
          utterance_id: utteranceId,
          lang,
          text,
          outcome: decision.outcome,
          turn_epoch: decision.turnEpoch,
          ...(decision.truncated ? { truncated: decision.truncated } : {}),
        });

        // Persist truncated assistant history strictly if not temporary
        if (decision.truncated && !isTemporary) {
          void appendConversationMessage(
            {
              conversationId,
              role: 'assistant',
              text: decision.truncated.truncatedText,
              interrupted: true,
              spokenMs: decision.truncated.spokenMs,
            },
            false,
          );
        }

        if (decision.outcome !== 'true_interruption_committed' && decision.outcome !== 'user_turn_committed') {
          return;
        }

        const turnEpoch = decision.turnEpoch;
        if (!isTemporary) {
          void appendConversationMessage({ conversationId, role: 'user', text }, false);
        }

        const assistantUtteranceId = `ast_${randomUUID().slice(0, 8)}`;
        let replyText = '';
        try {
          const historyMessages = controller.getHistory().slice(-10).map((h) => ({
            role: h.role,
            content: h.text,
          }));
          const res = await modelRouter.streamChat({
            userId,
            route: '/ws/ai-companion',
            tier: 'fast',
            turnEpoch,
            isEpochCurrent: (ep) => controller.isEpochCurrent(ep),
            systemInstruction:
              'You are a warm, concise real-time voice and camera study companion. Reply naturally in 1-3 short spoken sentences.',
            messages: historyMessages.length > 0 ? historyMessages : [{ role: 'user', content: text }],
            onDelta: (delta) => {
              if (!controller.isEpochCurrent(turnEpoch)) return;
              replyText += delta;
              sendJson({
                type: 'assistant.delta',
                utterance_id: assistantUtteranceId,
                text: delta,
                turn_epoch: turnEpoch,
              });
            },
          });

          if (res.abortedByEpoch || !controller.isEpochCurrent(turnEpoch)) {
            return;
          }

          const finalReply = (replyText || res.text || '').trim();
          if (finalReply) {
            const estimatedMs = Math.max(1200, finalReply.length * 145);
            controller.startAssistantSpeaking(
              {
                utteranceId: assistantUtteranceId,
                fullText: finalReply,
                estimatedDurationMs: estimatedMs,
              },
              turnEpoch,
            );
            sendJson({
              type: 'assistant.final',
              utterance_id: assistantUtteranceId,
              text: finalReply,
              estimated_duration_ms: estimatedMs,
              turn_epoch: turnEpoch,
            });
            if (!isTemporary) {
              void appendConversationMessage(
                {
                  conversationId,
                  role: 'assistant',
                  text: finalReply,
                  tokensIn: res.tokensIn,
                  tokensOut: res.tokensOut,
                  latencyMs: res.latencyMs,
                },
                false,
              );
            }
          } else {
            controller.startListening();
          }
        } catch (err: any) {
          if (controller.isEpochCurrent(turnEpoch)) {
            sendJson({
              type: 'error',
              error: String(err?.message || 'Companion turn failed').slice(0, 160),
              turn_epoch: turnEpoch,
            });
            controller.startListening();
          }
        }
      }
    });

    ws.on('close', () => {
      controller.handleDisconnect();
    });
  });
}
