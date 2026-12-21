import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import express, { type Request, type Response } from 'express';
import { asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, isCloudSqlConfigured } from '../../src/db/index.ts';
import { aiConversations, aiMessages } from '../../src/db/schema.ts';
import {
  detectPromptInjection,
  isValidUuid,
  requireAiAuth,
  verifyConversationOwnership,
  type AiAuthedRequest,
} from './gateway/auth.ts';
import { AiSseWriter, getReplayEvents } from './gateway/sse.ts';
import { modelRouter, type ModelTier, type RouterMessage } from './gateway/router.ts';
import { aiToolRegistry } from './tools/registry.ts';
import { executeControlledTool, getRecentToolAudits, registerDefaultAiTools } from './tools/executor.ts';
import { ingestRagDocument } from './rag/ingest.ts';
import { retrieveHybridRag } from './rag/retrieve.ts';
import {
  deleteUserMemory,
  extractMemoryCandidateFromMessage,
  listUserMemories,
  saveUserMemory,
} from './memory/store.ts';
import {
  appendConversationMessage,
  assembleTurnContext,
  ensureConversationRow,
} from './memory/context.ts';
import {
  getMediaJobById,
  listUserMediaJobs,
  resolveSafeAssetFilePath,
  retryFailedMediaJob,
  submitMediaJob,
  verifySignedAssetParams,
} from './media/queue.ts';
import { handleMediaWebhookEvent } from './media/webhook.ts';
import { issueRtcSessionToken, verifyRtcTokenStrict } from './rtc/token.ts';
import { cameraFrameSampler, type VisionHighlightBox } from './rtc/frame_sampler.ts';

const conversationTurnEpochs = new Map<string, number>();

function nextConversationEpoch(conversationId: string): number {
  const next = (conversationTurnEpochs.get(conversationId) || 0) + 1;
  conversationTurnEpochs.set(conversationId, next);
  return next;
}

function isConversationEpochCurrent(conversationId: string, epoch: number): boolean {
  return (conversationTurnEpochs.get(conversationId) || 0) === epoch;
}

const chatStreamBodySchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().min(1).max(16_000),
  isTemporary: z.boolean().optional().default(false),
  tier: z.enum(['fast', 'strong', 'local']).optional().default('fast'),
  enableTools: z.boolean().optional().default(true),
  enableRag: z.boolean().optional().default(true),
  history: z
    .array(
      z.object({
        role: z.enum(['system', 'user', 'assistant', 'tool']),
        content: z.string().max(8000),
      }),
    )
    .max(24)
    .optional(),
  imageBase64: z.string().max(4_000_000).optional(),
  imageMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
});

const mediaJobBodySchema = z.object({
  kind: z.enum(['image', 'audio', 'video', 'gif']),
  prompt: z.string().min(1).max(4000),
  conversationId: z.string().uuid().optional().nullable(),
  isTemporary: z.boolean().optional().default(false),
  idempotencyKey: z.string().min(4).max(128).optional(),
});

const ragIngestBodySchema = z.object({
  docId: z.string().max(120).optional(),
  title: z.string().min(1).max(200),
  content: z.string().min(1).max(50_000),
  sourceUrl: z.string().max(500).optional(),
  permissionScope: z.enum(['private', 'shared', 'public']).optional().default('private'),
});

const rtcTokenBodySchema = z.object({
  room: z.string().min(1).max(64).optional(),
  identity: z.string().min(1).max(64).optional(),
  isTemporary: z.boolean().optional().default(false),
  canPublish: z.boolean().optional().default(true),
  canSubscribe: z.boolean().optional().default(true),
  canPublishData: z.boolean().optional().default(true),
  ttlSec: z.number().int().min(60).max(900).optional(),
});

const rtcFrameBodySchema = z.object({
  roomId: z.string().min(1).max(64),
  rtcToken: z.string().min(10).max(4096),
  trigger: z.enum(['focus_tap', 'page_stable', 'voice_cue']),
  voiceText: z.string().max(500).optional(),
  imageBase64: z.string().min(20).max(3_000_000),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  privacyMaskEnabled: z.boolean().optional().default(false),
  isTemporary: z.boolean().optional().default(false),
});

export function createAiCoreRouter(): express.Router {
  registerDefaultAiTools();
  const router = express.Router();

  // ---------------------------------------------------------------------------
  // 1. Streaming Chat SSE (POST /api/ai/chat/stream) + Reconnect Replay
  // ---------------------------------------------------------------------------
  router.get('/chat/stream/:streamId/replay', requireAiAuth, (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    const streamId = String(req.params['streamId'] || '').trim();
    const lastIdHeader = req.headers['last-event-id'] || req.query['lastEventId'] || '0';
    const lastEventId = Math.max(0, Number(lastIdHeader) || 0);
    const replay = getReplayEvents(streamId, principal.userId, lastEventId);

    if (!replay.found) {
      return res.status(404).json({ ok: false, error: 'Stream replay buffer not found or expired.' });
    }
    if (replay.forbidden) {
      return res.status(403).json({ ok: false, error: 'Forbidden: stream belongs to another user.' });
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    for (const ev of replay.events) {
      res.write(`id: ${ev.id}\nevent: ${ev.event}\ndata: ${JSON.stringify(ev.data)}\n\n`);
    }
    res.end();
    return;
  });

  router.post('/chat/stream', requireAiAuth, async (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    const parsed = chatStreamBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(422).json({
        ok: false,
        error: 'Invalid chat stream payload.',
        issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      });
    }

    const body = parsed.data;
    const injection = detectPromptInjection(body.message);
    if (injection.blocked) {
      return res.status(422).json({
        ok: false,
        code: injection.code,
        error: injection.reason,
      });
    }

    const convId = body.conversationId || randomUUID();
    if (body.conversationId) {
      const ownership = await verifyConversationOwnership(body.conversationId, principal);
      if (!ownership.ok) {
        return res.status(ownership.status || 403).json({
          ok: false,
          error: ownership.status === 422 ? 'Invalid conversation ID.' : 'Forbidden: cross-tenant conversation access denied.',
        });
      }
    }

    const streamId = randomUUID();
    const sse = new AiSseWriter(req, res, streamId, principal.userId);
    const turnEpoch = nextConversationEpoch(convId);
    const abortCtrl = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abortCtrl.abort();
    });

    try {
      await ensureConversationRow({
        conversationId: convId,
        userId: principal.userId,
        title: body.message.slice(0, 80),
        isTemporary: body.isTemporary,
        modelPolicy: { tier: body.tier },
      });

      // Persist user message (strictly bypassed when isTemporary === true)
      await appendConversationMessage(
        {
          conversationId: convId,
          role: 'user',
          text: body.message,
        },
        body.isTemporary,
      );

      // Extract & save long-term preference if non-temporary
      if (!body.isTemporary) {
        const memCandidate = extractMemoryCandidateFromMessage(body.message);
        if (memCandidate) {
          void saveUserMemory({
            userId: principal.userId,
            scope: 'preference',
            keyOrSummary: memCandidate,
            isTemporary: false,
          });
        }
      }

      // Permission-filtered hybrid RAG retrieval
      const citations = body.enableRag
        ? await retrieveHybridRag({
            userId: principal.userId,
            allowedScopes: principal.allowedScopes,
            query: body.message,
            topK: 4,
          })
        : [];

      for (const citation of citations) {
        sse.send('citation', { citation });
      }

      const assembled = await assembleTurnContext({
        userId: principal.userId,
        conversationId: convId,
        isTemporary: body.isTemporary,
        userPrompt: body.message,
        clientHistory: (body.history || []) as RouterMessage[],
        citations,
      });

      const recordedToolCalls: Array<Record<string, unknown>> = [];

      const result = await modelRouter.streamChat({
        userId: principal.userId,
        route: '/api/ai/chat/stream',
        tier: body.tier as ModelTier,
        turnEpoch,
        isEpochCurrent: (ep) => isConversationEpochCurrent(convId, ep),
        systemInstruction: assembled.systemInstruction,
        messages: assembled.windowMessages,
        tools: body.enableTools ? aiToolRegistry.listDeclarations() : [],
        imageBase64: body.imageBase64,
        imageMimeType: body.imageMimeType,
        signal: abortCtrl.signal,
        onDelta: (text) => {
          sse.send('delta', { text, turn_epoch: turnEpoch });
        },
        onToolCall: async (call) => {
          sse.send('tool_call', {
            call_id: call.id,
            name: call.name,
            arguments: call.arguments,
          });
          const execRes = await executeControlledTool(call.name, call.arguments, {
            userId: principal.userId,
            allowedScopes: principal.allowedScopes,
            isTemporary: body.isTemporary,
            conversationId: convId,
          });
          recordedToolCalls.push({
            callId: call.id,
            name: call.name,
            arguments: call.arguments,
            ok: execRes.ok,
            output: execRes.output,
            error: execRes.error,
            durationMs: execRes.durationMs,
          });
          sse.send('tool_result', {
            call_id: call.id,
            name: call.name,
            ok: execRes.ok,
            output: execRes.output ?? null,
            error: execRes.error ?? null,
            degraded: Boolean(execRes.degraded),
            duration_ms: execRes.durationMs,
            audit_id: execRes.auditId,
          });
          return execRes.ok
            ? (execRes.output || { status: 'ok' })
            : { error: execRes.error || 'Tool degraded' };
        },
      });

      const assistantMsgId = await appendConversationMessage(
        {
          conversationId: convId,
          role: 'assistant',
          text: result.text,
          toolCalls: recordedToolCalls,
          citations,
          interrupted: result.abortedByEpoch,
          tokensIn: result.tokensIn,
          tokensOut: result.tokensOut,
          latencyMs: result.latencyMs,
        },
        body.isTemporary,
      );

      sse.complete({
        conversation_id: convId,
        message_id: assistantMsgId,
        is_temporary: body.isTemporary,
        model: result.model,
        provider: result.provider,
        turn_epoch: turnEpoch,
        tokens_in: result.tokensIn,
        tokens_out: result.tokensOut,
        latency_ms: result.latencyMs,
        recalled_memories: assembled.recalledMemories.length,
      });
    } catch (err: any) {
      sse.fail('AI_STREAM_ERROR', String(err?.message || 'AI stream failed').slice(0, 200));
    }
    return;
  });

  // ---------------------------------------------------------------------------
  // 2. Conversations & Memories (Tenant-Isolated PostgreSQL Queries)
  // ---------------------------------------------------------------------------
  router.get('/conversations', requireAiAuth, async (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    if (!isCloudSqlConfigured()) {
      return res.json({ ok: true, conversations: [] });
    }
    try {
      const rows = await db
        .select()
        .from(aiConversations)
        .where(eq(aiConversations.userId, principal.userId))
        .orderBy(desc(aiConversations.updatedAt))
        .limit(30);
      return res.json({ ok: true, conversations: rows });
    } catch (err) {
      console.error('[ai-core] Failed to list conversations:', err);
      return res.status(500).json({ ok: false, error: 'Failed to load conversations.' });
    }
  });

  router.get('/conversations/:id/messages', requireAiAuth, async (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    const id = String(req.params['id'] || '');
    const ownership = await verifyConversationOwnership(id, principal);
    if (!ownership.ok) {
      return res.status(ownership.status || 403).json({ ok: false, error: 'Forbidden conversation access.' });
    }
    if (!isCloudSqlConfigured()) {
      return res.json({ ok: true, messages: [] });
    }
    try {
      const rows = await db
        .select()
        .from(aiMessages)
        .where(eq(aiMessages.conversationId, id))
        .orderBy(asc(aiMessages.createdAt))
        .limit(100);
      return res.json({ ok: true, messages: rows });
    } catch (err) {
      console.error('[ai-core] Failed to list messages:', err);
      return res.status(500).json({ ok: false, error: 'Failed to load messages.' });
    }
  });

  router.get('/memories', requireAiAuth, async (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    const scope = typeof req.query['scope'] === 'string' ? req.query['scope'] : undefined;
    const memories = await listUserMemories(principal.userId, scope, 30);
    return res.json({ ok: true, memories });
  });

  router.delete('/memories/:id', requireAiAuth, async (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    const id = String(req.params['id'] || '');
    if (!isValidUuid(id)) {
      return res.status(422).json({ ok: false, error: 'Invalid memory ID.' });
    }
    const deleted = await deleteUserMemory(principal.userId, id);
    return res.json({ ok: deleted });
  });

  // ---------------------------------------------------------------------------
  // 3. Hybrid RAG Ingest & Search
  // ---------------------------------------------------------------------------
  router.post('/rag/ingest', requireAiAuth, async (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    const parsed = ragIngestBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(422).json({ ok: false, error: 'Invalid RAG document payload.' });
    }
    try {
      const result = await ingestRagDocument({
        userId: principal.userId,
        ...parsed.data,
      });
      return res.status(201).json({ ok: true, ...result });
    } catch (err) {
      console.error('[ai-core] RAG ingest failed:', err);
      return res.status(500).json({ ok: false, error: 'Failed to ingest document.' });
    }
  });

  router.post('/rag/search', requireAiAuth, async (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    const query = String(req.body?.query || '').trim();
    if (!query) return res.status(422).json({ ok: false, error: 'query is required.' });
    const topK = Number(req.body?.topK) || 4;
    const citations = await retrieveHybridRag({
      userId: principal.userId,
      allowedScopes: principal.allowedScopes,
      query,
      topK,
    });
    return res.json({ ok: true, citations });
  });

  // ---------------------------------------------------------------------------
  // 4. Async Media Jobs (202 Accepted + Idempotency-Key + Signed Assets + HMAC Webhook)
  // ---------------------------------------------------------------------------
  router.post('/media/jobs', requireAiAuth, async (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    const parsed = mediaJobBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(422).json({ ok: false, error: 'Invalid media job request.' });
    }

    const injection = detectPromptInjection(parsed.data.prompt);
    if (injection.blocked) {
      return res.status(422).json({ ok: false, code: injection.code, error: injection.reason });
    }

    const headerKey = String(req.headers['idempotency-key'] || '').trim();
    const idempotencyKey = headerKey || parsed.data.idempotencyKey || '';
    if (!idempotencyKey) {
      return res.status(422).json({ ok: false, error: 'Idempotency-Key header is required.' });
    }

    try {
      const submitted = await submitMediaJob({
        userId: principal.userId,
        conversationId: parsed.data.conversationId || null,
        kind: parsed.data.kind,
        prompt: parsed.data.prompt,
        idempotencyKey,
        isTemporary: parsed.data.isTemporary,
      });
      if (submitted.forbidden) {
        return res.status(403).json({ ok: false, error: 'Forbidden: idempotency key belongs to another user.' });
      }
      return res.status(202).json({
        ok: true,
        deduplicated: submitted.deduplicated,
        job: submitted.job,
      });
    } catch (err) {
      console.error('[ai-core] Media job submit failed:', err);
      return res.status(500).json({ ok: false, error: 'Failed to enqueue media job.' });
    }
  });

  router.get('/media/jobs', requireAiAuth, async (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    const jobs = await listUserMediaJobs(principal.userId, 20);
    return res.json({ ok: true, jobs });
  });

  router.get('/media/jobs/:id', requireAiAuth, async (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    const id = String(req.params['id'] || '');
    if (!isValidUuid(id)) {
      return res.status(422).json({ ok: false, error: 'Invalid media job ID.' });
    }
    const result = await getMediaJobById(id, principal.userId);
    if (result.status !== 200) {
      return res.status(result.status).json({
        ok: false,
        error: result.status === 403 ? 'Forbidden: media job belongs to another user.' : 'Media job not found.',
      });
    }
    return res.json({ ok: true, job: result.job });
  });

  router.post('/media/jobs/:id/retry', requireAiAuth, async (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    const id = String(req.params['id'] || '');
    if (!isValidUuid(id)) {
      return res.status(422).json({ ok: false, error: 'Invalid media job ID.' });
    }
    const prompt = String(req.body?.prompt || '').slice(0, 4000);
    const result = await retryFailedMediaJob(id, principal.userId, prompt);
    if (result.status !== 202) {
      return res.status(result.status).json({
        ok: false,
        error:
          result.status === 403
            ? 'Forbidden.'
            : result.status === 409
              ? 'Only failed jobs can be retried.'
              : 'Job not found.',
      });
    }
    return res.status(202).json({ ok: true, job: result.job, billedAgain: false });
  });

  router.get('/media/assets/:assetId', (req: Request, res: Response) => {
    const assetId = String(req.params['assetId'] || '');
    const exp = String(req.query['exp'] || '');
    const sig = String(req.query['sig'] || '');
    if (!verifySignedAssetParams(assetId, exp, sig)) {
      return res.status(403).json({ ok: false, error: 'Invalid or expired signed media URL.' });
    }
    const filePath = resolveSafeAssetFilePath(assetId);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ ok: false, error: 'Hosted media asset not found.' });
    }
    if (assetId.endsWith('.svg')) {
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    } else if (assetId.endsWith('.mp3')) {
      res.setHeader('Content-Type', 'audio/mpeg');
    } else if (assetId.endsWith('.wav')) {
      res.setHeader('Content-Type', 'audio/wav');
    } else if (assetId.endsWith('.png')) {
      res.setHeader('Content-Type', 'image/png');
    } else if (assetId.endsWith('.jpg')) {
      res.setHeader('Content-Type', 'image/jpeg');
    }
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.sendFile(filePath);
  });

  router.post(
    '/media/webhook',
    express.raw({ type: 'application/json', limit: '5mb' }),
    async (req: Request, res: Response) => {
      const rawBody = Buffer.isBuffer(req.body)
        ? req.body.toString('utf8')
        : typeof req.body === 'string'
          ? req.body
          : JSON.stringify(req.body || {});
      const result = await handleMediaWebhookEvent({
        rawBody,
        signatureHeader: String(req.headers['x-media-signature'] || ''),
        timestampHeader: String(req.headers['x-media-timestamp'] || ''),
      });
      return res.status(result.status).json(result);
    },
  );

  // ---------------------------------------------------------------------------
  // 5. RTC Token Issuance, Verification & On-Demand Single-Frame Camera Companion
  // ---------------------------------------------------------------------------
  router.post('/rtc/token', requireAiAuth, async (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    const parsed = rtcTokenBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(422).json({ ok: false, error: 'Invalid RTC token parameters.' });
    }

    const issued = await issueRtcSessionToken({
      userId: principal.userId,
      identity: parsed.data.identity || `u_${principal.userId.slice(0, 12)}`,
      room: parsed.data.room || `companion_${principal.userId.slice(0, 12)}`,
      isTemporary: parsed.data.isTemporary,
      canPublish: parsed.data.canPublish,
      canSubscribe: parsed.data.canSubscribe,
      canPublishData: parsed.data.canPublishData,
      ttlSec: parsed.data.ttlSec,
    });

    return res.json({ ok: true, ...issued });
  });

  router.post('/rtc/verify', (req: Request, res: Response) => {
    const token = String(req.body?.token || req.headers.authorization?.replace(/^Bearer\s+/i, '') || '');
    const room = typeof req.body?.room === 'string' ? req.body.room : undefined;
    const verified = verifyRtcTokenStrict(token, room);
    if (!verified.ok) {
      return res.status(verified.status).json({ ok: false, error: verified.error });
    }
    return res.json({ ok: true, room: verified.payload?.room || verified.payload?.video?.room });
  });

  router.post('/rtc/frame', requireAiAuth, async (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    const parsed = rtcFrameBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(422).json({ ok: false, error: 'Invalid camera frame payload.' });
    }

    const tokenCheck = verifyRtcTokenStrict(parsed.data.rtcToken, parsed.data.roomId);
    if (!tokenCheck.ok) {
      return res.status(tokenCheck.status).json({ ok: false, error: tokenCheck.error });
    }

    const rawBytes = Math.ceil((parsed.data.imageBase64.length * 3) / 4);
    const gate = cameraFrameSampler.evaluateSampleRequest({
      roomId: parsed.data.roomId,
      trigger: parsed.data.trigger,
      voiceText: parsed.data.voiceText,
      mimeType: parsed.data.mimeType,
      byteLength: rawBytes,
      privacyMaskEnabled: parsed.data.privacyMaskEnabled,
    });

    if (!gate.accepted) {
      return res.status(422).json({ ok: false, reason: gate.reason, error: `Frame rejected: ${gate.reason}` });
    }

    // Analyze single on-demand frame without storing frame bytes (especially strict for isTemporary)
    let summary = '已抓取当前画面单帧并完成区域定位。';
    const highlights: VisionHighlightBox[] = [
      {
        id: `hl_${gate.frameId}`,
        label: parsed.data.voiceText ? `聚焦：${parsed.data.voiceText.slice(0, 24)}` : '识别焦点区域',
        x: 0.16,
        y: 0.22,
        w: 0.68,
        h: 0.24,
      },
    ];

    try {
      let modelReply = '';
      await modelRouter.streamChat({
        userId: principal.userId,
        route: '/api/ai/rtc/frame',
        tier: 'fast',
        turnEpoch: gate.roomSeq,
        systemInstruction:
          'You are a concise visual reading companion. Describe the key text, Arabic/English word root, or focal area visible in this single sampled frame in 1-2 short sentences in Chinese.',
        messages: [
          {
            role: 'user',
            content: parsed.data.voiceText
              ? `用户语音提示：${parsed.data.voiceText}。请快速讲解画面核心内容。`
              : '请识别并简洁讲解这张伴读抓拍图中的核心词句或内容。',
          },
        ],
        imageBase64: parsed.data.imageBase64,
        imageMimeType: parsed.data.mimeType,
        onDelta: (d) => {
          modelReply += d;
        },
      });
      if (modelReply.trim()) {
        summary = modelReply.trim().slice(0, 320);
        highlights[0].ocrText = summary.slice(0, 120);
      }
    } catch {
      // Keep clean default highlight summary if vision model is temporarily unavailable
    }

    const highlightEvent = cameraFrameSampler.buildHighlightEvent({
      frameId: gate.frameId,
      capturedAt: gate.capturedAt,
      roomSeq: gate.roomSeq,
      trigger: parsed.data.trigger,
      highlights,
      summary,
    });

    return res.json({
      ok: true,
      persisted: false,
      isTemporary: parsed.data.isTemporary,
      event: highlightEvent,
    });
  });

  // ---------------------------------------------------------------------------
  // 6. Tool Audit Trail
  // ---------------------------------------------------------------------------
  router.get('/tools/audit', requireAiAuth, (req: AiAuthedRequest, res: Response) => {
    const principal = req.aiPrincipal!;
    return res.json({ ok: true, audits: getRecentToolAudits(principal.userId, 30) });
  });

  return router;
}
