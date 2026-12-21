/**
 * ONE INTERPRETER — Express REST API Router (Parts 2, 3, 6, 7, 8, 10, 12, 14, 15, 17)
 *
 * Strictly enforces:
 *  - 2026-12-11 23:51 起：同声传译对游客开放（免登录、不限次）——实时翻译类端点走
 *    requireInterpreterGuest（游客 guest:<ip>，会话/片段/精校/PDF 只放内存，不写档案）；
 *    录音归档（chunk/finalize）、录音签发、生词收藏、Boss 管理仍需登录（档案写操作）。
 *  - Owner-only access (or Boss admin) on sessions, recordings, and documents
 *  - CSRF origin verification on mutating routes
 *  - Per-user rate limiting & audio minute quotas（登录用户；游客不限次）
 *  - Zero private transcript exposure on Boss observability endpoint
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import express, { type Express, type Request, type Response } from 'express';
import {
  createCompanionShareToken,
  createSignedDownloadToken,
  interpreterDb,
  verifyCompanionShareToken,
  isGuestInterpreterUser,
  verifySignedDownloadToken,
  type InterpreterMode,
  type PdfLayoutType,
} from './db.ts';
import {
  INTERPRETER_LANGUAGES,
  OPENAI_REALTIME_OUTPUT_CODES,
  normalizeLangCode,
} from './languages.ts';
import {
  getInterpreterProviderAvailability,
  mintOpenAiRealtimeTranslationSecret,
  optimizeSessionTranscript,
  answerLiveSessionQuestion,
  extractContextGlossaryFromMaterial,
  autoCategorizeSession,
  synthesizeMultiSessions,
  type SyncAiIntent,
  resolveSessionRoute,
  synthesizeInterpreterSpeech,
  sanitizeGlossaryEntries,
  translateTextUniversal,
  type InterpreterTone,
} from './translationEngine.ts';
import { companionRoomHub, type CompanionRoomMode } from './companionRoomHub.ts';
import { generateBilingualPdf, renderBilingualDocumentHtml } from './pdfEngine.ts';
import { guestBreaker } from './guestBreaker.ts';
import { saveWord } from '../languageIntel/vocabulary.ts';
import { GUEST_TEMP_NOTICE_ZH, GUEST_TEMP_RECORDING_CAP_BYTES, guestTempUserId, isGuestTempUserId } from '../guestTemp.ts';
import path from 'node:path';
import { compareAudioFrameStrategies } from './v3/adaptiveAudioQueue.ts';
import { UnifiedAsrRouter } from './v3/asrProviderRouter.ts';
import { evaluateRealAudioRecording, MAX_REAL_AUDIO_EVAL_BYTES } from './v3/eval/realAudioHarness.ts';
import type { EvaluationDirection } from './v3/types.ts';
import { mountSovereignInterpreterRoutes } from './sovereign/routes.ts';
import type { LocalLibraryBookHit, WebCitationSearchHit } from './sovereign/cognitiveEngine.ts';

export interface InterpreterRouteDeps {
  getSessionUser: (req: Request) => any;
  verifyMutationOrigin: (req: Request, res: Response) => boolean;
  isBossUser: (user: any) => boolean;
  searchLocalBooks?: (query: string, limit?: number) => LocalLibraryBookHit[];
  searchWeb?: (query: string, limit?: number) => Promise<WebCitationSearchHit[]>;
}

const VALID_MODES = new Set<InterpreterMode>([
  'face_to_face',
  'classroom',
  'meeting',
  'live_call',
  'language_learning',
]);

const VALID_LAYOUTS = new Set<PdfLayoutType>([
  'vertical',
  'reverse_vertical',
  'parallel',
  'multilingual',
  'executive_minutes',
  'clean_transcript',
]);

const ALLOWED_AUDIO_MIMES = new Map<string, string>([
  ['audio/webm', 'audio/webm'],
  ['audio/webm;codecs=opus', 'audio/webm;codecs=opus'],
  ['audio/mp4', 'audio/mp4'],
  ['audio/aac', 'audio/aac'],
  ['audio/ogg', 'audio/ogg'],
  ['audio/ogg;codecs=opus', 'audio/ogg;codecs=opus'],
  ['audio/wav', 'audio/wav'],
  ['audio/mpeg', 'audio/mpeg'],
]);

function sanitizeAudioMimeType(raw: unknown): string {
  const normalized = String(raw || 'audio/webm')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
  return ALLOWED_AUDIO_MIMES.get(normalized) || 'audio/webm';
}

// Simple in-memory per-user sliding window rate limiter with periodic stale-key pruning (Part 14)
const rateBuckets = new Map<string, number[]>();
let lastRatePruneAt = Date.now();
function checkRateLimit(key: string, maxPerMin: number): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  if (now - lastRatePruneAt > 120_000 || rateBuckets.size > 2000) {
    lastRatePruneAt = now;
    for (const [k, stamps] of rateBuckets.entries()) {
      const kept = stamps.filter((ts) => ts > windowStart);
      if (kept.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, kept);
    }
  }
  const arr = (rateBuckets.get(key) || []).filter((ts) => ts > windowStart);
  if (arr.length >= maxPerMin) {
    rateBuckets.set(key, arr);
    return false;
  }
  arr.push(now);
  rateBuckets.set(key, arr);
  return true;
}

/**
 * LiveKit Translation Sidecar deduplication registry (Part 10.2 & 10.3):
 * Keyed by `${roomName}:${sourceParticipant}:${targetLanguage}` so 5 listeners
 * requesting Arabic for Speaker A share ONE live translation pipeline!
 */
interface LiveKitSidecarEntry {
  key: string;
  roomName: string;
  sourceParticipant: string;
  targetLanguage: string;
  sessionId: string;
  listeners: Set<string>;
  createdAt: string;
  updatedAt: string;
}
const livekitSidecars = new Map<string, LiveKitSidecarEntry>();
const MAX_LIVEKIT_SIDECARS = 500;

function cleanupStaleSidecars() {
  const cutoff = Date.now() - 4 * 60 * 60 * 1000;
  for (const [k, v] of livekitSidecars.entries()) {
    if (Date.parse(v.updatedAt) < cutoff || v.listeners.size === 0) {
      livekitSidecars.delete(k);
    }
  }
}

export function mountInterpreterRoutes(app: Express, deps: InterpreterRouteDeps) {
  const { getSessionUser, verifyMutationOrigin, isBossUser } = deps;
  // Mount Sovereign 3-Mode Voice Engine & Publication PDF Dossier routes
  mountSovereignInterpreterRoutes(app, deps);
  // C9：登录会话自动过期 sweep（首次 dry-run，之后每小时真删已结束超期会话）
  interpreterDb.startRetentionSweep();

  const requireUser = (req: Request, res: Response): any | null => {
    const user = getSessionUser(req);
    if (!user?.id) {
      res.status(401).json({ error: 'Authentication required for ONE INTERPRETER.' });
      return null;
    }
    return user;
  };

  // 2026-12-11 23:51 同声传译对游客开放：免登录、不限次。
  // 登录用户走真实账号；游客用 guest:<ip> 作科目，会话/片段/精校/PDF 只放内存不写档案；
  // 游客跳过本文件内的 per-user 限流与分钟限额（db 层 getUserUsageSummary 对游客恒返回不限）。
  const requireInterpreterGuest = (req: Request, res: Response): any | null => {
    const user = getSessionUser(req);
    if (user?.id) return user;
    // 2026-12-13 游客临时档案：带前端游客 ID 的走 guesttemp:<id> 落盘临时保存
    // （书架/生词/录音 3 天清空）；没带的仍 guest:<ip> 内存会话不保存。
    const tempId = guestTempUserId(req);
    if (tempId) return { id: tempId, name: 'Guest', guestIp: req.ip || '', guestTemp: true };
    return { id: `guest:${req.ip || ''}`, name: 'Guest', guestIp: req.ip || '' };
  };
  const isAnyGuest = (user: any): boolean =>
    isGuestInterpreterUser(user?.id) || isGuestTempUserId(user?.id);

  const requireOwnedSession = (req: Request, res: Response, user: any) => {
    const sess = interpreterDb.getSessionById(String(req.params.id || ''));
    if (!sess) {
      res.status(404).json({ error: 'Interpreter session not found.' });
      return null;
    }
    if (sess.ownerUserId !== user.id && !isBossUser(user)) {
      res.status(403).json({ error: 'Access denied to this interpreter session.' });
      return null;
    }
    return sess;
  };

  // 1. Capabilities, 74 languages, provider status, and user quota
  app.get('/api/interpreter/capabilities', (req, res) => {
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const availability = getInterpreterProviderAvailability();
    const quota = interpreterDb.getUserUsageSummary(user.id, isBossUser(user), user.guestIp);
    // F6：游客付费路熔断态（前端入口处预先明示降级；登录用户不受影响）
    const guestCheck = isAnyGuest(user)
      ? guestBreaker.checkGuest(user.guestIp || '')
      : { allowed: true as const };
    const breakerSnap = guestBreaker.snapshot();
    res.json({
      languages: INTERPRETER_LANGUAGES,
      openaiDirectOutputCodes: Array.from(OPENAI_REALTIME_OUTPUT_CODES),
      availability,
      quota,
      guestBreaker: {
        tripped: !guestCheck.allowed,
        reason: guestCheck.allowed ? null : guestCheck.reason,
        message: guestCheck.allowed ? null : guestCheck.message,
        capUsd: breakerSnap.capUsd,
        remainingUsd: breakerSnap.remainingUsd,
        sessionMinutesLimit: breakerSnap.sessionMinutesLimit,
        ipDailyMinutesLimit: breakerSnap.ipDailyMinutesLimit,
      },
      guestTemp: isGuestTempUserId(user.id),
      guestTempNotice: isGuestTempUserId(user.id) ? GUEST_TEMP_NOTICE_ZH : undefined,
      pricingReferenceUsdPerMin: {
        openaiRealtimeTranslate: 0.034,
        geminiLiveTranslate: 0.012,
        universalFallback: 0.006,
      },
    });
  });

  // 2. Create interpreter session
  app.post('/api/interpreter/sessions', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    if (!isAnyGuest(user) && !checkRateLimit(`create:${user.id}`, 30)) {
      return res.status(429).json({ error: 'Too many sessions created. Please wait a moment.' });
    }

    const quota = interpreterDb.getUserUsageSummary(user.id, isBossUser(user), user.guestIp);
    if (!isAnyGuest(user) && !quota.allowed) {
      return res.status(402).json({ error: quota.warning || 'Interpreter quota reached.', quota });
    }

    const body = req.body || {};
    const mode: InterpreterMode = VALID_MODES.has(body.mode) ? body.mode : 'face_to_face';
    const myLanguage = normalizeLangCode(body.myLanguage || 'zh');
    const otherLanguage = normalizeLangCode(body.otherLanguage || 'en');
    const sourceLanguage = normalizeLangCode(body.sourceLanguage || 'auto');
    const targetLanguage = normalizeLangCode(body.targetLanguage || myLanguage);
    const preferProvider =
      body.preferProvider === 'openai' || body.preferProvider === 'gemini' || body.preferProvider === 'fallback'
        ? body.preferProvider
        : 'auto';

    const route = resolveSessionRoute(targetLanguage, preferProvider);

    const session = interpreterDb.createSession({
      ownerUserId: user.id,
      title: typeof body.title === 'string' ? body.title : undefined,
      folderName: typeof body.folderName === 'string' ? body.folderName : undefined,
      mode,
      myLanguage: myLanguage === 'auto' ? 'zh' : myLanguage,
      otherLanguage: otherLanguage === 'auto' ? 'en' : otherLanguage,
      sourceLanguage,
      targetLanguage: targetLanguage === 'auto' ? 'zh' : targetLanguage,
      bidirectional: body.bidirectional !== false,
      provider: route.providerLabel,
      modelId: route.modelId,
      isFallbackProvider: route.isFallback,
      recordingConsentConfirmed: Boolean(body.recordingConsentConfirmed),
      livekitRoomName: typeof body.livekitRoomName === 'string' ? body.livekitRoomName.slice(0, 80) : null,
    });

    res.status(201).json({
      session,
      route,
      participants: interpreterDb.listParticipants(session.id),
      quota,
    });
  });

  // 3. List user's session archive (search + mode filter)
  app.get('/api/interpreter/sessions', (req, res) => {
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const sessions = interpreterDb.listSessionsForUser(user.id, {
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      mode: typeof req.query.mode === 'string' ? req.query.mode : undefined,
      folder: typeof req.query.folder === 'string' ? req.query.folder : undefined,
      limit: Number(req.query.limit || 50),
      offset: Number(req.query.offset || 0),
    });
    const folders = interpreterDb.listFoldersForUser(user.id);
    res.json({ sessions, folders });
  });

  // 4. Get full session detail
  app.get('/api/interpreter/sessions/:id', (req, res) => {
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;

    const participants = interpreterDb.listParticipants(session.id);
    const segments = interpreterDb.listSegments(session.id);
    const refinement = interpreterDb.getRefinement(session.id);
    const recordings = interpreterDb.listRecordingsForSession(session.id);
    const documents = interpreterDb.listDocumentsForSession(session.id);
    const route = resolveSessionRoute(session.targetLanguage);

    res.json({
      session,
      route,
      participants,
      segments,
      refinement,
      recordings,
      documents,
    });
  });

  // 5. Update session metadata / languages / status
  app.patch('/api/interpreter/sessions/:id', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;

    const body = req.body || {};
    const patch: any = {};
    if (typeof body.title === 'string' && body.title.trim()) patch.title = body.title.trim();
    if (typeof body.folderName === 'string' && body.folderName.trim()) patch.folderName = body.folderName.trim();
    if (VALID_MODES.has(body.mode)) patch.mode = body.mode;
    if (typeof body.myLanguage === 'string') patch.myLanguage = normalizeLangCode(body.myLanguage);
    if (typeof body.otherLanguage === 'string') patch.otherLanguage = normalizeLangCode(body.otherLanguage);
    if (typeof body.sourceLanguage === 'string') patch.sourceLanguage = normalizeLangCode(body.sourceLanguage);
    if (typeof body.targetLanguage === 'string') {
      const nextTarget = normalizeLangCode(body.targetLanguage);
      patch.targetLanguage = nextTarget;
      const route = resolveSessionRoute(nextTarget);
      patch.provider = route.providerLabel;
      patch.modelId = route.modelId;
      patch.isFallbackProvider = route.isFallback;
    }
    if (typeof body.bidirectional === 'boolean') patch.bidirectional = body.bidirectional;
    if (typeof body.recordingConsentConfirmed === 'boolean') {
      patch.recordingConsentConfirmed = body.recordingConsentConfirmed;
    }
    if (['created', 'active', 'paused', 'ended', 'error'].includes(body.status)) {
      patch.status = body.status;
      if (body.status === 'ended' && !session.endedAt) {
        patch.endedAt = new Date().toISOString();
      }
    }
    if (typeof body.durationSec === 'number' && Number.isFinite(body.durationSec)) {
      patch.durationSec = Math.max(0, body.durationSec);
    }

    const updated = interpreterDb.updateSession(session.id, patch);
    res.json({ session: updated });
  });

  // 6. Delete session + recordings + PDFs
  app.delete('/api/interpreter/sessions/:id', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;

    const deleted = interpreterDb.deleteSession(session.id);
    res.json({ ok: deleted, id: session.id });
  });

  // 7. Mint short-lived OpenAI gpt-realtime-translate client secret OR return explicit WS routing
  app.post('/api/interpreter/sessions/:id/client-secret', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;
    if (!isAnyGuest(user) && !checkRateLimit(`secret:${user.id}`, 40)) {
      return res.status(429).json({ error: 'Rate limit exceeded for translation session tokens.' });
    }

    const quota = interpreterDb.getUserUsageSummary(user.id, isBossUser(user), user.guestIp);
    if (!isAnyGuest(user) && !quota.allowed) {
      return res.status(402).json({ error: quota.warning || 'Quota exceeded.', quota });
    }

    // F6：游客付费路已熔断时不签发任何付费密钥、不开付费通道，
    // 明确降级免费文字翻译（打字翻译不限次，界面常驻明示原因）。
    if (isAnyGuest(user)) {
      const check = guestBreaker.checkGuest(user.guestIp || '');
      if (!check.allowed) {
        return res.json({
          transport: 'text_only',
          degraded: true,
          code: 'guest_breaker',
          reason: check.reason,
          message: check.message,
          wsPath: null,
        });
      }
    }

    const body = req.body || {};
    const targetLanguage = normalizeLangCode(body.targetLanguage || session.targetLanguage);
    const preferProvider =
      body.preferProvider === 'openai' || body.preferProvider === 'gemini' || body.preferProvider === 'fallback'
        ? body.preferProvider
        : 'auto';
    const route = resolveSessionRoute(targetLanguage, preferProvider);

    if (route.transport === 'openai_realtime_webrtc') {
      const minted = await mintOpenAiRealtimeTranslationSecret({
        targetLanguage,
        voice: typeof body.voice === 'string' ? body.voice : undefined,
      });
      if (minted.ok && minted.clientSecret) {
        interpreterDb.recordProviderEvent({
          sessionId: session.id,
          userId: user.id,
          provider: route.providerLabel,
          eventType: 'client_secret_minted',
          detail: { targetLanguage, model: minted.model },
        });
        return res.json({
          transport: 'openai_realtime_webrtc',
          route,
          clientSecret: minted.clientSecret,
          expiresAt: minted.expiresAt,
          realtimeUrl: minted.realtimeUrl,
          model: minted.model,
        });
      }
      // Explicit fallback if OpenAI secret mint failed transiently
      const fallbackRoute = resolveSessionRoute(targetLanguage, 'gemini');
      return res.json({
        transport: fallbackRoute.transport,
        route: {
          ...fallbackRoute,
          isFallback: true,
          fallbackReason: `OpenAI Realtime secret error (${minted.error}); routed transparently to ${fallbackRoute.providerLabel}.`,
        },
        wsPath: '/ws/interpreter',
      });
    }

    res.json({
      transport: route.transport,
      route,
      wsPath: '/ws/interpreter',
    });
  });

  // 8. Append/sync finalized transcript segment (for WebRTC client or LiveKit sidecar)
  app.post('/api/interpreter/sessions/:id/segments', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;

    if (!checkRateLimit(`seg:${user.id}`, 120)) {
      return res.status(429).json({ error: 'Segment rate limit exceeded.' });
    }

    const b = req.body || {};
    const srcText = String(b.sourceText || '').slice(0, 8000);
    const tgtText = String(b.translatedText || '').slice(0, 8000);
    if (!srcText.trim() && !tgtText.trim()) {
      return res.status(400).json({ error: 'Segment requires sourceText or translatedText.' });
    }

    const saved = interpreterDb.appendTranscriptSegment({
      id: typeof b.id === 'string' ? b.id.slice(0, 80) : undefined,
      sessionId: session.id,
      direction: b.direction === 'B' ? 'B' : 'A',
      speakerId: typeof b.speakerId === 'string' ? b.speakerId.slice(0, 64) : undefined,
      speakerLabel: typeof b.speakerLabel === 'string' ? b.speakerLabel.slice(0, 60) : undefined,
      speakerUncertain: Boolean(b.speakerUncertain),
      sourceLanguage: normalizeLangCode(b.sourceLanguage || session.sourceLanguage),
      targetLanguage: normalizeLangCode(b.targetLanguage || session.targetLanguage),
      sourceText: srcText,
      translatedText: tgtText,
      startMs: Number(b.startMs || 0),
      endMs: Number(b.endMs || 0),
      status: b.status === 'partial' || b.status === 'error' ? b.status : 'finalized',
      provider: String(b.provider || session.provider).slice(0, 80),
      confidence: typeof b.confidence === 'number' ? b.confidence : null,
      recordingId: typeof b.recordingId === 'string' ? b.recordingId.slice(0, 80) : null,
    });

    if (typeof b.audioMinutes === 'number' && b.audioMinutes > 0 && b.audioMinutes < 30) {
      interpreterDb.recordUsage({
        userId: user.id,
        sessionId: session.id,
        provider: String(b.provider || session.provider),
        modelId: session.modelId,
        audioMinutes: b.audioMinutes,
        rateUsdPerMin: session.modelId === 'gpt-realtime-translate' ? 0.034 : 0.012,
        sourceLanguage: saved.sourceLanguage,
        targetLanguage: saved.targetLanguage,
      });
    }

    res.status(201).json({ segment: saved });
  });

  // 9. Speaker attribution correction (Part 4.2 — never modifies raw text!)
  app.patch('/api/interpreter/sessions/:id/segments/:segId/speaker', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;

    const { speakerId, speakerLabel } = req.body || {};
    if (!String(speakerLabel || '').trim()) {
      return res.status(400).json({ error: 'speakerLabel is required.' });
    }
    const updated = interpreterDb.updateSegmentSpeaker(
      session.id,
      String(req.params.segId || ''),
      String(speakerId || 'spk_custom'),
      String(speakerLabel),
    );
    if (!updated) return res.status(404).json({ error: 'Segment not found.' });
    res.json({ segment: updated });
  });

  // 9b. Inline edit recognized source text & instant context-aware re-translation
  app.post('/api/interpreter/sessions/:id/segments/:segId/retranslate', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;

    const segId = String(req.params.segId || '').trim();
    const newSourceText = String(req.body?.sourceText || '').trim().slice(0, 3000);
    if (!segId || !newSourceText) {
      return res.status(400).json({ error: 'sourceText is required.' });
    }

    const allSegs = interpreterDb.listSegments(session.id);
    const idx = allSegs.findIndex((s) => s.id === segId);
    if (idx < 0) return res.status(404).json({ error: 'Segment not found.' });
    const targetSeg = allSegs[idx];

    const contextWindow = allSegs
      .slice(Math.max(0, idx - 3), idx)
      .map((s) => `[${s.direction === 'A' ? 'Me' : 'Other'}] ${s.sourceText} => ${s.translatedText}`)
      .join('\n');

    const rawTone = String(req.body?.tone || 'natural');
    const tone: InterpreterTone =
      rawTone === 'formal' || rawTone === 'casual' ? rawTone : 'natural';
    const glossary = sanitizeGlossaryEntries(req.body?.glossary);

    const tr = await translateTextUniversal({
      text: newSourceText,
      sourceLanguage: targetSeg.sourceLanguage,
      targetLanguage: targetSeg.targetLanguage,
      contextHint: contextWindow,
      tone,
      glossary,
    });

    if (!tr.ok || !tr.translatedText) {
      return res.status(502).json({ error: tr.error || 'Re-translation failed.' });
    }

    const updated = interpreterDb.updateSegmentText(session.id, segId, {
      sourceLanguage: tr.detectedSourceLanguage || targetSeg.sourceLanguage,
      sourceText: newSourceText,
      translatedText: tr.translatedText,
    });
    if (!updated) return res.status(404).json({ error: 'Segment not found.' });
    res.json({ segment: updated, provider: tr.provider, latencyMs: tr.latencyMs });
  });

  // 9c. Cross-Device QR Companion Share — issue HMAC companion token & initialize room mode
  app.post('/api/interpreter/sessions/:id/companion-token', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;

    const reqMode = req.body?.roomMode;
    const roomMode: CompanionRoomMode =
      reqMode === 'broadcast_multilingual' ? 'broadcast_multilingual' : 'pair_bidirectional';
    const roomState = companionRoomHub.setRoomMode(session.id, roomMode);

    const { token, expiresAt } = createCompanionShareToken({
      sessionId: session.id,
      userId: user.id,
      ttlSec: 7200,
    });
    res.json({
      token,
      expiresAt,
      sessionId: session.id,
      roomMode: roomState.roomMode,
      guestCount: roomState.guestCount,
      sharePath: `/?module=interpreter&companion=${encodeURIComponent(token)}`,
    });
  });

  // 9c-2. Switch live QR companion room mode (pair_bidirectional <-> broadcast_multilingual)
  app.patch('/api/interpreter/sessions/:id/companion-mode', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;

    const nextMode: CompanionRoomMode =
      req.body?.roomMode === 'broadcast_multilingual' ? 'broadcast_multilingual' : 'pair_bidirectional';
    const state = companionRoomHub.setRoomMode(session.id, nextMode);
    res.json({ ok: true, ...state });
  });

  // 9d. Cross-Device QR Companion Live Feed (HTTP fallback, HMAC-verified)
  app.get('/api/interpreter/companion/:token/stream', (req, res) => {
    const token = String(req.params.token || '').trim();
    const verified = verifyCompanionShareToken(token);
    if (!verified.valid || !verified.sessionId) {
      return res.status(401).json({ error: 'Companion share link expired or invalid.' });
    }
    const session = interpreterDb.getSessionById(verified.sessionId);
    if (!session) {
      return res.status(404).json({ error: 'Session ended or unavailable.' });
    }
    const segments = interpreterDb.listSegments(session.id);
    const presence = companionRoomHub.getRoomPresence(session.id);
    res.json({
      session: {
        id: session.id,
        title: session.title,
        myLanguage: session.myLanguage,
        otherLanguage: session.otherLanguage,
        status: session.status,
      },
      segments,
      roomMode: presence.roomMode,
      guestCount: presence.guestCount,
      expiresAt: verified.expiresAt,
    });
  });

  // 9e. Cross-Device QR Companion Guest Utterance REST fallback (Pair Bi-Directional Mode)
  app.post('/api/interpreter/companion/:token/utterance', async (req, res) => {
    const token = String(req.params.token || '').trim();
    const verified = verifyCompanionShareToken(token);
    if (!verified.valid || !verified.sessionId) {
      return res.status(401).json({ error: '扫码链接已失效，请重新扫码。' });
    }
    const b = req.body || {};
    const result = await companionRoomHub.handleGuestUtterance({
      sessionId: verified.sessionId,
      sourceText: String(b.text || ''),
      sourceLanguage: typeof b.sourceLanguage === 'string' ? b.sourceLanguage : undefined,
      guestLabel: typeof b.guestLabel === 'string' ? b.guestLabel : undefined,
    });
    if (!result.ok) {
      return res.status(400).json({ error: result.error || '发送失败，请重试。' });
    }
    res.status(201).json({ ok: true, segment: result.segment });
  });

  // 10. Idempotent chunked audio recording upload (Part 6.3)
  app.post(
    '/api/interpreter/sessions/:id/recording/chunk',
    express.json({ limit: '16mb' }),
    (req, res) => {
      if (!verifyMutationOrigin(req, res)) return;
      const user = requireInterpreterGuest(req, res);
      if (!user) return;
      const session = requireOwnedSession(req, res, user);
      if (!session) return;
      // 2026-12-13：游客临时录音开放（guesttemp 落盘，3 天清空，单游客 50MB 上限）；
      // 无游客标识的普通游客仍不保存（没法隔离）。
      if (isGuestInterpreterUser(user.id)) {
        return res.status(403).json({ error: '游客标识缺失，刷新页面后再录音；录音临时保存，3天后清空，登录后永久保存。' });
      }

      const b = req.body || {};
      const chunkIndex = Number(b.chunkIndex);
      if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex > 100_000) {
        return res.status(400).json({ error: 'Invalid chunkIndex.' });
      }
      const b64 = String(b.audioBase64 || '');
      if (!b64 || b64.length > 16 * 1024 * 1024) {
        return res.status(400).json({ error: 'Invalid or oversized audio chunk.' });
      }
      const buffer = Buffer.from(b64, 'base64');
      if (!buffer.length) {
        return res.status(400).json({ error: 'Empty audio chunk.' });
      }

      const quota = interpreterDb.getUserUsageSummary(user.id, isBossUser(user), user.guestIp);
      if (quota.storageUsedBytes + buffer.length > quota.storageQuotaBytes) {
        return res.status(413).json({
          error: isGuestTempUserId(user.id)
            ? `游客临时录音最多保存 ${Math.round(GUEST_TEMP_RECORDING_CAP_BYTES / 1024 / 1024)}MB，已满；删掉旧录音或登录后永久保存。`
            : 'Recording storage quota exceeded.',
        });
      }

      try {
        const result = interpreterDb.upsertRecordingChunk({
          sessionId: session.id,
          ownerUserId: user.id,
          recordingId: typeof b.recordingId === 'string' ? b.recordingId : undefined,
          chunkIndex,
          mimeType: sanitizeAudioMimeType(b.mimeType),
          durationMs: Number(b.durationMs || 0),
          buffer,
          clientSha256: typeof b.sha256 === 'string' ? b.sha256 : undefined,
        });
        res.status(result.duplicate ? 200 : 201).json(result);
      } catch (err: any) {
        interpreterDb.recordProviderEvent({
          sessionId: session.id,
          userId: user.id,
          provider: 'recording-store',
          eventType: 'recording_error',
          detail: { error: String(err?.message || err).slice(0, 200) },
        });
        res.status(400).json({ error: String(err?.message || 'Chunk upload failed.') });
      }
    },
  );

  // 11. Finalize recording (strictly ordered assembly + SHA-256)
  app.post('/api/interpreter/sessions/:id/recording/finalize', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;
    // 2026-12-11 23:51：游客模式不保存录音（录音文件就是档案）；实时翻译本身不受影响。
    if (isGuestInterpreterUser(user.id)) {
      return res.status(403).json({ error: '游客模式不保存录音，可正常使用实时翻译；登录后可保存录音档案。' });
    }

    const recordingId = String(req.body?.recordingId || '').trim();
    if (!recordingId) return res.status(400).json({ error: 'recordingId is required.' });
    const finalized = interpreterDb.finalizeRecording(session.id, recordingId);
    if (!finalized) return res.status(404).json({ error: 'Recording not found.' });

    const signed = createSignedDownloadToken({
      resourceType: 'recording',
      resourceId: finalized.id,
      userId: user.id,
      isBoss: isBossUser(user),
      ttlSec: 900,
    });
    res.json({
      recording: finalized,
      streamUrl: `/api/interpreter/recordings/${encodeURIComponent(finalized.id)}/stream?token=${encodeURIComponent(signed.token)}`,
      expiresAt: signed.expiresAt,
    });
  });

  // 12. Issue signed URL for recording download/streaming
  app.post('/api/interpreter/recordings/:recId/signed-url', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const rec = interpreterDb.getRecordingById(String(req.params.recId || ''));
    if (!rec) return res.status(404).json({ error: 'Recording not found.' });
    if (rec.ownerUserId !== user.id && !isBossUser(user)) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const signed = createSignedDownloadToken({
      resourceType: 'recording',
      resourceId: rec.id,
      userId: user.id,
      isBoss: isBossUser(user),
      ttlSec: 900,
    });
    res.json({
      streamUrl: `/api/interpreter/recordings/${encodeURIComponent(rec.id)}/stream?token=${encodeURIComponent(signed.token)}`,
      downloadUrl: `/api/interpreter/recordings/${encodeURIComponent(rec.id)}/stream?download=1&token=${encodeURIComponent(signed.token)}`,
      expiresAt: signed.expiresAt,
    });
  });

  // 13. Range-capable secure recording stream / download
  app.get('/api/interpreter/recordings/:recId/stream', (req, res) => {
    const rec = interpreterDb.getRecordingById(String(req.params.recId || ''));
    if (!rec) return res.status(404).json({ error: 'Recording not found.' });

    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const user = getSessionUser(req) || (guestTempUserId(req) ? { id: guestTempUserId(req) } : null);
    const tokenCheck = token ? verifySignedDownloadToken(token, 'recording', rec.id) : { valid: false };

    const authorized =
      (user?.id && (rec.ownerUserId === user.id || isBossUser(user))) ||
      (tokenCheck.valid && (tokenCheck.userId === rec.ownerUserId || tokenCheck.isBoss));

    if (!authorized) {
      return res.status(403).json({ error: 'Unauthorized recording access.' });
    }

    const absPath = interpreterDb.getRecordingAbsPath(rec);
    if (!fs.existsSync(absPath)) {
      return res.status(404).json({ error: 'Audio file missing from storage.' });
    }

    const stat = fs.statSync(absPath);
    const total = stat.size;
    res.setHeader('Content-Type', sanitizeAudioMimeType(rec.mimeType));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=300');
    if (req.query.download === '1') {
      const ext = (rec.storageRelPath.split('.').pop() || 'webm').replace(/[^a-z0-9]/gi, '') || 'webm';
      res.setHeader('Content-Disposition', `attachment; filename="one-interpreter-${rec.id}.${ext}"`);
    }

    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(range);
      if (!m || total <= 0) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${total}`);
        return res.end();
      }
      const start = Number(m[1]);
      const end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= total || start > end) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${total}`);
        return res.end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      return fs.createReadStream(absPath, { start, end }).pipe(res);
    }

    res.setHeader('Content-Length', String(total));
    fs.createReadStream(absPath).pipe(res);
  });

  // 14. Post-Recording AI Transcript Optimization (Part 7 — raw transcript stays strictly immutable)
  app.post('/api/interpreter/sessions/:id/refine', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;
    if (!isAnyGuest(user) && !checkRateLimit(`refine:${user.id}`, 12)) {
      return res.status(429).json({ error: 'Too many refinement requests. Please wait a minute.' });
    }

    const segments = interpreterDb.listSegments(session.id);
    if (!segments.length) {
      return res.status(400).json({ error: 'No transcript segments found to optimize.' });
    }

    const started = Date.now();
    const result = await optimizeSessionTranscript({
      sessionTitle: session.title,
      sourceLanguage: session.sourceLanguage,
      targetLanguage: session.targetLanguage,
      mode: session.mode,
      segments,
    });

    if (!result.ok) {
      return res.status(503).json({ error: result.error || 'Refinement unavailable.' });
    }

    interpreterDb.saveRefinementResults({
      sessionId: session.id,
      provider: result.provider,
      executiveSummary: result.executiveSummary,
      keyVocabulary: result.keyVocabulary,
      glossary: result.glossary,
      learningNotes: result.learningNotes,
      segments: result.refinedSegments,
    });

    interpreterDb.recordProviderEvent({
      sessionId: session.id,
      userId: user.id,
      provider: result.provider,
      eventType: 'transcript_refined',
      metricName: 'refine_latency_ms',
      latencyMs: Date.now() - started,
    });

    res.json({
      ok: true,
      refinement: interpreterDb.getRefinement(session.id),
      latencyMs: Date.now() - started,
    });
  });

  // 14b. Sync AI Live & Archive Transcript Q&A ("问 AI..." / "没听懂" / "要干嘛" / "要点")
  app.post('/api/interpreter/ask-ai', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    if (!isAnyGuest(user) && !checkRateLimit(`syncai:${user.id}`, 40)) {
      return res.status(429).json({ error: '提问过于频繁，请稍候片刻再试。' });
    }
    const body = req.body || {};
    const validIntents = new Set<SyncAiIntent>(['custom', 'explain_missed', 'action_items', 'summarize']);
    const intent: SyncAiIntent = validIntents.has(body.intent) ? body.intent : 'custom';
    const question = typeof body.question === 'string' ? body.question.trim().slice(0, 1000) : '';
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';

    let sessionTitle = typeof body.sessionTitle === 'string' ? body.sessionTitle.slice(0, 120) : '';
    let mode = VALID_MODES.has(body.mode) ? body.mode : 'classroom';
    let myLanguage = typeof body.myLanguage === 'string' ? normalizeLangCode(body.myLanguage) : 'zh';
    let otherLanguage = typeof body.otherLanguage === 'string' ? normalizeLangCode(body.otherLanguage) : 'en';

    let segments: Array<{
      speakerLabel?: string;
      sourceLanguage?: string;
      targetLanguage?: string;
      sourceText: string;
      translatedText: string;
    }> = [];

    if (Array.isArray(body.segments) && body.segments.length > 0) {
      segments = body.segments.slice(-80).map((s: any) => ({
        speakerLabel: typeof s?.speakerLabel === 'string' ? s.speakerLabel.slice(0, 40) : undefined,
        sourceLanguage: typeof s?.sourceLanguage === 'string' ? s.sourceLanguage : undefined,
        targetLanguage: typeof s?.targetLanguage === 'string' ? s.targetLanguage : undefined,
        sourceText: String(s?.sourceText || '').slice(0, 2000),
        translatedText: String(s?.translatedText || '').slice(0, 2000),
      }));
    }

    if (sessionId) {
      const owned = interpreterDb.getSessionById(sessionId);
      if (owned && (owned.ownerUserId === user.id || isBossUser(user))) {
        if (!sessionTitle) sessionTitle = owned.title;
        mode = owned.mode;
        myLanguage = owned.myLanguage;
        otherLanguage = owned.otherLanguage;
        if (segments.length === 0) {
          segments = interpreterDb.listSegments(owned.id).map((s) => ({
            speakerLabel: s.speakerLabel,
            sourceLanguage: s.sourceLanguage,
            targetLanguage: s.targetLanguage,
            sourceText: s.sourceText,
            translatedText: s.translatedText,
          }));
        }
      }
    }

    const livePartial =
      body.livePartial && typeof body.livePartial === 'object'
        ? {
            sourceText: String(body.livePartial.sourceText || '').slice(0, 1200),
            translatedText: String(body.livePartial.translatedText || '').slice(0, 1200),
          }
        : null;

    const history = Array.isArray(body.history)
      ? body.history
          .slice(-8)
          .filter((h: any) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
          .map((h: any) => ({ role: h.role as 'user' | 'assistant', content: String(h.content).slice(0, 800) }))
      : [];

    const started = Date.now();
    const result = await answerLiveSessionQuestion({
      question,
      intent,
      mode,
      sessionTitle,
      myLanguage,
      otherLanguage,
      uiLanguage: typeof body.uiLanguage === 'string' ? body.uiLanguage : myLanguage,
      segments,
      livePartial,
      history,
    });

    if (!result.ok) {
      return res.status(503).json({ error: result.error || 'Sync AI 暂时不可用。' });
    }
    res.json({
      ok: true,
      answer: result.answer,
      provider: result.provider,
      latencyMs: Date.now() - started,
    });
  });

  // 15. Generate Bilingual PDF (Part 8 — all 4 layouts)
  app.post('/api/interpreter/sessions/:id/pdf', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;
    if (!isAnyGuest(user) && !checkRateLimit(`pdf:${user.id}`, 20)) {
      return res.status(429).json({ error: 'Too many PDF generation requests. Please wait.' });
    }

    const b = req.body || {};
    const layout: PdfLayoutType = VALID_LAYOUTS.has(b.layout) ? b.layout : 'vertical';
    const includeRefined = Boolean(b.includeRefined);
    const includeAiSummary = b.includeAiSummary !== false;
    const includeVocabulary = b.includeVocabulary !== false;
    const includeGlossary = b.includeGlossary !== false;
    const includeLearningNotes = b.includeLearningNotes !== false;
    const customTitle = typeof b.title === 'string' ? b.title.trim().slice(0, 120) : undefined;

    const segments = interpreterDb.listSegments(session.id);
    if (!segments.length) {
      return res.status(400).json({ error: 'Cannot generate PDF for an empty transcript.' });
    }
    const refinement = interpreterDb.getRefinement(session.id);
    const bookmarks = interpreterDb.listBookmarks(session.id);
    const includeBookmarks = b.includeBookmarks !== false;

    const started = Date.now();
    try {
      const pdf = await generateBilingualPdf({
        session,
        segments,
        refinedSegments: refinement.segments,
        refinementBundle: refinement.bundle,
        bookmarks: includeBookmarks ? bookmarks : [],
        layout,
        includeRefined,
        includeAiSummary,
        includeVocabulary,
        includeGlossary,
        includeLearningNotes,
        customTitle,
      });

      const docRow = interpreterDb.saveDocumentRecord({
        sessionId: session.id,
        ownerUserId: user.id,
        title: customTitle || session.title,
        layout,
        includeRefined,
        includeAiSummary,
        engine: pdf.engine,
        pdfBuffer: pdf.buffer,
        pageCount: pdf.pageCount,
      });

      const signed = createSignedDownloadToken({
        resourceType: 'document',
        resourceId: docRow.id,
        userId: user.id,
        isBoss: isBossUser(user),
        ttlSec: 900,
      });

      interpreterDb.recordProviderEvent({
        sessionId: session.id,
        userId: user.id,
        provider: pdf.engine,
        eventType: 'pdf_generated',
        metricName: 'pdf_generate_ms',
        latencyMs: Date.now() - started,
        detail: { layout, pageCount: pdf.pageCount, byteSize: pdf.buffer.length },
      });

      res.status(201).json({
        document: docRow,
        downloadUrl: `/api/interpreter/documents/${encodeURIComponent(docRow.id)}/download?token=${encodeURIComponent(signed.token)}`,
        expiresAt: signed.expiresAt,
      });
    } catch (err: any) {
      interpreterDb.recordProviderEvent({
        sessionId: session.id,
        userId: user.id,
        provider: 'pdf-engine',
        eventType: 'pdf_error',
        detail: { error: String(err?.message || err).slice(0, 200) },
      });
      res.status(500).json({ error: `PDF generation failed: ${String(err?.message || err)}` });
    }
  });

  // 16. Secure PDF Download (session cookie OR valid HMAC signed token)
  app.get('/api/interpreter/documents/:docId/download', (req, res) => {
    const doc = interpreterDb.getDocumentById(String(req.params.docId || ''));
    if (!doc) return res.status(404).json({ error: 'Document not found.' });

    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const user = getSessionUser(req) || (guestTempUserId(req) ? { id: guestTempUserId(req) } : null);
    const tokenCheck = token ? verifySignedDownloadToken(token, 'document', doc.id) : { valid: false };

    const authorized =
      (user?.id && (doc.ownerUserId === user.id || isBossUser(user))) ||
      (tokenCheck.valid && (tokenCheck.userId === doc.ownerUserId || tokenCheck.isBoss));

    if (!authorized) {
      return res.status(403).json({ error: 'Unauthorized document access.' });
    }

    // 2026-12-11 23:51：游客 PDF 只在内存里，直接回字节流（不走磁盘）。
    const guestBuffer = interpreterDb.getGuestDocumentBuffer(doc.id);
    if (guestBuffer) {
      const guestSafeName = (doc.title || 'one-interpreter')
        .replace(/[^\w\u4e00-\u9fff\u0600-\u06ff-]+/g, '_')
        .slice(0, 64);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', 'sandbox');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="ONE-Interpreter-${doc.id}.pdf"; filename*=UTF-8''${encodeURIComponent(`${guestSafeName}-${doc.layout}.pdf`)}`,
      );
      res.setHeader('Content-Length', String(guestBuffer.length));
      res.setHeader('Cache-Control', 'private, max-age=300');
      return res.send(guestBuffer);
    }

    const absPath = interpreterDb.getDocumentAbsPath(doc);
    if (!fs.existsSync(absPath)) {
      return res.status(404).json({ error: 'PDF file missing from storage.' });
    }

    const safeFileName = (doc.title || 'one-interpreter')
      .replace(/[^\w\u4e00-\u9fff\u0600-\u06ff-]+/g, '_')
      .slice(0, 64);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="ONE-Interpreter-${doc.id}.pdf"; filename*=UTF-8''${encodeURIComponent(`${safeFileName}-${doc.layout}.pdf`)}`,
    );
    res.setHeader('Cache-Control', 'private, max-age=300');
    fs.createReadStream(absPath).pipe(res);
  });

  // 17. Audio-linked bilingual HTML preview (Part 8.5)
  app.get('/api/interpreter/sessions/:id/preview-html', (req, res) => {
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;

    const layout: PdfLayoutType = VALID_LAYOUTS.has(req.query.layout as any)
      ? (req.query.layout as PdfLayoutType)
      : 'vertical';
    const includeRefined = req.query.refined === '1';
    const includeAiSummary = req.query.summary !== '0';

    const segments = interpreterDb.listSegments(session.id);
    const refinement = interpreterDb.getRefinement(session.id);
    const bookmarks = interpreterDb.listBookmarks(session.id);
    const html = renderBilingualDocumentHtml({
      session,
      segments,
      refinedSegments: refinement.segments,
      refinementBundle: refinement.bundle,
      bookmarks,
      layout,
      includeRefined,
      includeAiSummary,
    });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  });

  // 18. Direct universal text translation (fallback & instant testing)
  app.post('/api/interpreter/translate-text', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    if (!isAnyGuest(user) && !checkRateLimit(`tr:${user.id}`, 60)) {
      return res.status(429).json({ error: 'Translation rate limit exceeded.' });
    }

    const b = req.body || {};
    const inputText = String(b.text || '').trim().slice(0, 5000);
    if (!inputText) {
      return res.status(400).json({ error: 'text is required.' });
    }
    const result = await translateTextUniversal({
      text: inputText,
      sourceLanguage: typeof b.sourceLanguage === 'string' ? b.sourceLanguage : 'auto',
      targetLanguage: String(b.targetLanguage || 'en'),
      contextHint: typeof b.contextHint === 'string' ? b.contextHint.slice(0, 400) : undefined,
    });

    if (!result.ok) {
      return res.status(502).json({ error: result.error || 'Translation failed.' });
    }

    if (typeof b.sessionId === 'string' && b.saveSegment !== false) {
      const sess = interpreterDb.getSessionById(b.sessionId);
      if (sess && (sess.ownerUserId === user.id || isBossUser(user))) {
        const segment = interpreterDb.appendTranscriptSegment({
          sessionId: sess.id,
          direction: b.direction === 'B' ? 'B' : 'A',
          speakerId: typeof b.speakerId === 'string' ? b.speakerId.slice(0, 64) : undefined,
          speakerLabel: typeof b.speakerLabel === 'string' ? b.speakerLabel.slice(0, 60) : undefined,
          sourceLanguage: result.detectedSourceLanguage,
          targetLanguage: normalizeLangCode(b.targetLanguage || sess.targetLanguage),
          sourceText: inputText,
          translatedText: result.translatedText,
          startMs: Number(b.startMs || 0),
          endMs: Number(b.endMs || 0),
          status: 'finalized',
          provider: result.provider,
        });
        return res.json({ ...result, segment });
      }
    }

    res.json(result);
  });

  // 19. Synthesize translated speech for individual segment replay (Part 5)
  app.post('/api/interpreter/tts', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    if (!isAnyGuest(user) && !checkRateLimit(`tts:${user.id}`, 40)) {
      return res.status(429).json({ error: 'Speech synthesis rate limit exceeded.' });
    }

    const b = req.body || {};
    const out = await synthesizeInterpreterSpeech({
      text: String(b.text || '').slice(0, 2000),
      targetLanguage: String(b.targetLanguage || 'en'),
      voiceName: typeof b.voiceName === 'string' ? b.voiceName : undefined,
    });
    if (!out.ok) {
      return res.status(503).json({ error: out.error || 'TTS unavailable.' });
    }
    res.json(out);
  });

  // 20. LiveKit Translation Sidecar deduplication coordinator (Part 10.2 & 10.3)
  app.post('/api/interpreter/livekit/sidecar', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    if (!checkRateLimit(`lk:${user.id}`, 60)) {
      return res.status(429).json({ error: 'Sidecar registration rate limit exceeded.' });
    }
    cleanupStaleSidecars();

    const b = req.body || {};
    const roomName = String(b.roomName || '').trim().slice(0, 80);
    const sourceParticipant = String(b.sourceParticipant || '').trim().slice(0, 80);
    const targetLanguage = normalizeLangCode(b.targetLanguage || 'en');
    if (!roomName || !sourceParticipant) {
      return res.status(400).json({ error: 'roomName and sourceParticipant are required.' });
    }

    const key = `${roomName}:${sourceParticipant}:${targetLanguage}`;
    const now = new Date().toISOString();
    let entry = livekitSidecars.get(key);
    let deduplicated = false;

    if (entry) {
      entry.listeners.add(user.id);
      entry.updatedAt = now;
      deduplicated = true;
    } else {
      if (livekitSidecars.size >= MAX_LIVEKIT_SIDECARS) {
        const oldestKey = livekitSidecars.keys().next().value;
        if (oldestKey) livekitSidecars.delete(oldestKey);
      }
      const candidateSess = typeof b.sessionId === 'string' ? interpreterDb.getSessionById(b.sessionId) : null;
      const ownedSessionId =
        candidateSess && (candidateSess.ownerUserId === user.id || isBossUser(user))
          ? candidateSess.id
          : `lk_${crypto.randomBytes(5).toString('hex')}`;
      entry = {
        key,
        roomName,
        sourceParticipant,
        targetLanguage,
        sessionId: ownedSessionId,
        listeners: new Set([user.id]),
        createdAt: now,
        updatedAt: now,
      };
      livekitSidecars.set(key, entry);
    }

    res.json({
      sidecarKey: entry.key,
      deduplicated,
      listenerCount: entry.listeners.size,
      route: resolveSessionRoute(targetLanguage),
      dataChannelTopic: 'one-interpreter-caption',
    });
  });

  app.delete('/api/interpreter/livekit/sidecar', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const key = String(req.body?.sidecarKey || '').trim();
    const entry = livekitSidecars.get(key);
    if (entry) {
      entry.listeners.delete(user.id);
      if (entry.listeners.size === 0) livekitSidecars.delete(key);
    }
    res.json({ ok: true });
  });

  // 21. Language Center vocabulary integration (Part 9.7)
  app.post('/api/interpreter/save-vocab', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (user && isGuestInterpreterUser(user.id)) {
      return res.status(403).json({ error: '游客标识缺失，刷新页面后再收藏；生词临时保存，3天后清空，登录后永久保存。' });
    }
    if (!user) return;
    if (!checkRateLimit(`vocab:${user.id}`, 60)) {
      return res.status(429).json({ error: 'Too many vocabulary saves. Please wait.' });
    }
    const b = req.body || {};
    const word = String(b.term || b.word || '').trim().slice(0, 120);
    const lang = normalizeLangCode(b.language || 'en');
    if (!word) return res.status(400).json({ error: 'term is required.' });

    try {
      const saved = await saveWord(user.id, lang, word, {
        context: typeof b.context === 'string' ? b.context.slice(0, 400) : undefined,
        definition: typeof b.translation === 'string' && b.translation.trim() ? b.translation.trim().slice(0, 400) : undefined,
      });
      res.json(saved);
    } catch (err: any) {
      res.status(500).json({ error: String(err?.message || 'Could not save vocabulary item.') });
    }
  });

  // 22. Client latency & reliability telemetry (Part 13)
  app.post('/api/interpreter/metrics', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    if (!checkRateLimit(`metrics:${user.id}`, 120)) {
      return res.status(429).json({ error: 'Metrics rate limit exceeded.' });
    }
    const b = req.body || {};
    let safeDetail: Record<string, unknown> | undefined;
    if (b.detail && typeof b.detail === 'object' && !Array.isArray(b.detail)) {
      const rawJson = JSON.stringify(b.detail);
      if (rawJson.length <= 1024) safeDetail = b.detail;
    }
    interpreterDb.recordProviderEvent({
      sessionId: typeof b.sessionId === 'string' ? b.sessionId.slice(0, 80) : 'client',
      userId: user.id,
      provider: String(b.provider || 'client').slice(0, 80),
      eventType: String(b.eventType || 'metric').slice(0, 40),
      metricName: typeof b.metricName === 'string' ? b.metricName.slice(0, 60) : undefined,
      latencyMs: typeof b.latencyMs === 'number' && Number.isFinite(b.latencyMs) ? b.latencyMs : undefined,
      detail: safeDetail,
    });
    res.json({ ok: true });
  });

  // 23. Translation quality evaluation report (Part 12.4)
  app.post('/api/interpreter/sessions/:id/quality', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;
    if (!checkRateLimit(`quality:${user.id}`, 40)) {
      return res.status(429).json({ error: 'Quality report rate limit exceeded.' });
    }

    const b = req.body || {};
    const report = interpreterDb.saveQualityReport({
      sessionId: session.id,
      segmentId: typeof b.segmentId === 'string' ? b.segmentId.slice(0, 80) : null,
      reviewerUserId: user.id,
      accuracyScore: Number(b.accuracyScore || 5),
      fluencyScore: Number(b.fluencyScore || 5),
      terminologyNotes: typeof b.terminologyNotes === 'string' ? b.terminologyNotes.slice(0, 1000) : '',
    });
    res.status(201).json({ report });
  });

  // 24. Boss-only Admin Observability & Cost Control (Part 17 — NEVER exposes private transcript text!)
  app.get('/api/interpreter/admin/metrics', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!isBossUser(user)) {
      return res.status(403).json({ error: 'Boss admin access required.' });
    }
    const summary = interpreterDb.getAdminObservabilitySummary();
    res.json({
      ...summary,
      availability: getInterpreterProviderAvailability(),
      activeSidecars: livekitSidecars.size,
      privacyNotice: 'Metrics & technical telemetry only. Private user transcripts and recordings are never exposed here.',
    });
  });

  // 25. C10 批量删除：用户删自己全部同传记录（必须带 confirm 字面值防误触）
  app.delete('/api/interpreter/sessions', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const body = req.body || {};
    if (body.deleteAll !== true || body.confirm !== 'DELETE_ALL') {
      return res.status(400).json({
        error: '批量删除需带 { deleteAll: true, confirm: "DELETE_ALL" } 确认，防误触。',
      });
    }
    const result = interpreterDb.deleteAllSessionsForUser(user.id);
    res.json({ ok: true, ...result });
  });

  // 26. F6 Boss 游客熔断可见/可调 + C9 保留期（Boss-only）
  app.get('/api/interpreter/admin/guest-breaker', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!isBossUser(user)) {
      return res.status(403).json({ error: 'Boss admin access required.' });
    }
    res.json(interpreterDb.getGuestBreakerAdminState());
  });

  app.post('/api/interpreter/admin/guest-breaker', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!isBossUser(user)) {
      return res.status(403).json({ error: 'Boss admin access required.' });
    }
    const body = req.body || {};
    let capUsd: number | undefined;
    if (body.capUsd !== undefined) {
      capUsd = Number(body.capUsd);
      if (!Number.isFinite(capUsd) || capUsd < 0) {
        return res.status(400).json({ error: 'capUsd 必须是非负数字（美元/天）。' });
      }
      // 防手滑：超过 $50/天需二次确认
      if (capUsd > 50 && body.confirmHighCap !== true) {
        return res.status(400).json({
          error: '每日游客付费上限超过 $50 需二次确认（confirmHighCap: true）。',
        });
      }
    }
    const action =
      body.action === 'trip' || body.action === 'restore' || body.action === 'reset'
        ? body.action
        : undefined;
    let retentionDays: number | undefined;
    if (body.retentionDays !== undefined) {
      retentionDays = Number(body.retentionDays);
      if (![0, 30, 90, 180].includes(retentionDays)) {
        return res.status(400).json({ error: 'retentionDays 只能是 0（永不过期）/ 30 / 90 / 180。' });
      }
    }
    res.json(interpreterDb.applyGuestBreakerAdmin({ capUsd, action, retentionDays }));
  });

  // 27. C9/C10 Boss 按天数批量清已结束会话（默认 dry-run，真删须显式 dryRun:false）
  app.post('/api/interpreter/admin/purge', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!isBossUser(user)) {
      return res.status(403).json({ error: 'Boss admin access required.' });
    }
    const body = req.body || {};
    const olderThanDays = Number(body.olderThanDays);
    if (!Number.isFinite(olderThanDays) || olderThanDays < 0) {
      return res.status(400).json({ error: 'olderThanDays 必须是非负数字。' });
    }
    const dryRun = body.dryRun !== false;
    res.json(interpreterDb.purgeEndedSessionsOlderThan(olderThanDays, { dryRun }));
  });

  // 28. Real-time Session Bookmarks (Highlight / Action / Question timestamps)
  app.get('/api/interpreter/sessions/:id/bookmarks', (req, res) => {
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;
    res.json({ bookmarks: interpreterDb.listBookmarks(session.id) });
  });

  app.post('/api/interpreter/sessions/:id/bookmarks', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;
    const b = req.body || {};
    const kind = b.kind === 'action' || b.kind === 'question' ? b.kind : 'highlight';
    const bookmark = interpreterDb.addBookmark({
      sessionId: session.id,
      segmentId: typeof b.segmentId === 'string' ? b.segmentId : null,
      timestampMs: Number(b.timestampMs || 0),
      kind,
      note: typeof b.note === 'string' ? b.note : '',
    });
    res.status(201).json({ bookmark });
  });

  app.delete('/api/interpreter/sessions/:id/bookmarks/:bookmarkId', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;
    const deleted = interpreterDb.deleteBookmark(session.id, String(req.params.bookmarkId || ''));
    res.json({ ok: true, deleted });
  });

  // 29. LecSync-style Pre-Session Material Context & Glossary Extractor
  app.post('/api/interpreter/extract-glossary', express.json({ limit: '4mb' }), async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    if (!isAnyGuest(user) && !checkRateLimit(`glossary:${user.id}`, 20)) {
      return res.status(429).json({ error: '请求过于频繁，请稍后再试。' });
    }
    const b = req.body || {};
    const result = await extractContextGlossaryFromMaterial({
      text: String(b.text || ''),
      filename: typeof b.filename === 'string' ? b.filename.slice(0, 120) : undefined,
      sourceLanguage: typeof b.sourceLanguage === 'string' ? b.sourceLanguage : 'en',
      targetLanguage: typeof b.targetLanguage === 'string' ? b.targetLanguage : 'zh',
    });
    if (!result.ok) {
      return res.status(400).json({ error: result.error || '未能从材料中提取术语。' });
    }
    res.json(result);
  });

  // 30. Sync AI Automatic Session Categorization (Smart Folder + Clean Title)
  app.post('/api/interpreter/sessions/:id/auto-categorize', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    const session = requireOwnedSession(req, res, user);
    if (!session) return;
    const segments = interpreterDb.listSegments(session.id);
    const existingFolders = Array.isArray(req.body?.existingFolders)
      ? req.body.existingFolders.map((x: any) => String(x || '').trim()).filter(Boolean)
      : undefined;
    const result = await autoCategorizeSession({
      title: session.title,
      mode: session.mode,
      existingFolders,
      segments: segments.map((s) => ({ sourceText: s.sourceText, translatedText: s.translatedText })),
    });
    if (result.ok) {
      interpreterDb.updateSession(session.id, {
        folderName: result.folderName,
        title: req.body?.applyTitle === true && result.suggestedTitle ? result.suggestedTitle : undefined,
      });
    }
    res.json(result);
  });

  // 31. Multi-Session Cross-Synthesis (LecSync-style Review / Exam / Project Digest)
  app.post('/api/interpreter/sessions/synthesize', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = requireInterpreterGuest(req, res);
    if (!user) return;
    if (!isAnyGuest(user) && !checkRateLimit(`synth:${user.id}`, 15)) {
      return res.status(429).json({ error: '跨场汇总请求过于频繁，请稍后再试。' });
    }
    const b = req.body || {};
    const ids: string[] = Array.isArray(b.sessionIds)
      ? b.sessionIds.map((x: any) => String(x || '').trim()).filter(Boolean).slice(0, 8)
      : [];
    if (ids.length === 0) {
      return res.status(400).json({ error: '请至少选择 1 个需要汇总的场次。' });
    }
    const ownedSessions = ids
      .map((sid) => interpreterDb.getSessionById(sid))
      .filter((s): s is NonNullable<typeof s> => Boolean(s && (s.ownerUserId === user.id || isBossUser(user))));
    if (ownedSessions.length === 0) {
      return res.status(404).json({ error: '未找到可访问的翻译场次。' });
    }
    const goal =
      b.goal === 'exam' || b.goal === 'project' || b.goal === 'custom' ? b.goal : 'review';
    const result = await synthesizeMultiSessions({
      sessions: ownedSessions.map((s) => ({
        id: s.id,
        title: s.title,
        startedAt: s.startedAt,
        segments: interpreterDb.listSegments(s.id).map((seg) => ({
          startMs: seg.startMs,
          speakerLabel: seg.speakerLabel,
          sourceText: seg.sourceText,
          translatedText: seg.translatedText,
        })),
      })),
      goal,
      customPrompt: typeof b.customPrompt === 'string' ? b.customPrompt.slice(0, 400) : undefined,
    });
    if (!result.ok) {
      return res.status(400).json({ error: result.error || '汇总失败，请稍后重试。' });
    }
    res.json(result);
  });

  // 32. ONE Interpreter V3 — Engine Status, ASR Adapter Health & Audio Frame Matrix
  app.get('/api/interpreter/v3/status', async (req, res) => {
    const user = requireInterpreterGuest(req, res);
    if (!user) return;

    const router = new UnifiedAsrRouter();
    const providers = await router.inspectAllProviders();
    const audioFrameComparison = compareAudioFrameStrategies();
    const envRolloutMode = (process.env.ONE_INTERPRETER_V3_MODE || 'shadow').trim().toLowerCase();

    let latestSyntheticSummary: Record<string, unknown> | null = null;
    try {
      const reportPath = path.resolve(
        process.cwd(),
        'server/interpreter/v3/eval/latest-synthetic-benchmark.json',
      );
      if (fs.existsSync(reportPath)) {
        const parsed = JSON.parse(fs.readFileSync(reportPath, 'utf-8'));
        if (parsed?.report) {
          latestSyntheticSummary = {
            reportId: parsed.report.reportId,
            generatedAtIso: parsed.report.generatedAtIso,
            datasetKind: parsed.report.datasetKind,
            realAudioVerified: parsed.report.realAudioVerified,
            scenarioCount: parsed.report.scenarioCount,
            passedCount: parsed.report.passedCount,
            quality: parsed.report.quality,
            latencies: parsed.report.latencies,
            shadowDeltaVsLegacy: parsed.report.shadowDeltaVsLegacy,
          };
        }
      }
    } catch {
      latestSyntheticSummary = null;
    }

    res.json({
      engineVersion: 'ONE-Interpreter-V3.0',
      globalEnvMode: envRolloutMode === 'legacy' || envRolloutMode === 'v3' ? envRolloutMode : 'shadow',
      providers,
      audioFrameComparison,
      latestSyntheticSummary,
    });
  });

  // 33. ONE Interpreter V3 — Real Classroom Recording Evaluation (Strictly Separated from Synthetic Benchmarks)
  const VALID_EVAL_DIRECTIONS = new Set<EvaluationDirection>([
    'ar->zh',
    'zh->ar',
    'ar-JO->zh',
    'ar-LEV->zh',
    'ar-MSA->zh',
    'en->zh',
    'en->ar',
    'mixed',
  ]);

  app.post(
    '/api/interpreter/v3/evaluate-audio',
    express.json({ limit: '22mb' }),
    async (req, res) => {
      if (!verifyMutationOrigin(req, res)) return;
      const user = requireInterpreterGuest(req, res);
      if (!user) return;
      if (!checkRateLimit(`v3eval:${user.id}`, 8)) {
        return res.status(429).json({ error: '真实录音评测请求过于频繁，请稍候再试。' });
      }

      const b = req.body || {};
      const audioBase64 = typeof b.audioBase64 === 'string' ? b.audioBase64.trim() : '';
      if (!audioBase64) {
        return res.status(400).json({ error: '请上传有效的 WAV 录音文件。' });
      }
      if (audioBase64.length > Math.ceil((MAX_REAL_AUDIO_EVAL_BYTES * 4) / 3) + 128) {
        return res.status(413).json({ error: '音频文件超过 15MB 上限。' });
      }

      const wavBuffer = Buffer.from(audioBase64, 'base64');
      if (wavBuffer.length === 0 || wavBuffer.length > MAX_REAL_AUDIO_EVAL_BYTES) {
        return res.status(400).json({ error: '音频内容无效或超过 15MB 上限。' });
      }

      const direction: EvaluationDirection = VALID_EVAL_DIRECTIONS.has(b.direction)
        ? b.direction
        : 'ar-JO->zh';
      const glossary = sanitizeGlossaryEntries(b.glossary).slice(0, 48);
      const classroomTopic =
        typeof b.classroomTopic === 'string' ? b.classroomTopic.trim().slice(0, 200) : '';
      const referenceSourceText =
        typeof b.referenceSourceText === 'string' ? b.referenceSourceText.trim().slice(0, 4000) : '';
      const referenceTargetText =
        typeof b.referenceTargetText === 'string' ? b.referenceTargetText.trim().slice(0, 4000) : '';
      const filename =
        typeof b.filename === 'string'
          ? b.filename.replace(/[^a-zA-Z0-9._\-\u4e00-\u9fff\u0600-\u06ff ]+/g, '_').slice(0, 100)
          : 'classroom.wav';

      const result = await evaluateRealAudioRecording({
        filename,
        direction,
        wavBuffer,
        referenceSourceText,
        referenceTargetText,
        classroomTopic,
        glossary,
      });

      if (!result.ok) {
        return res.status(422).json({ ok: false, error: result.error || '真实录音评测失败。' });
      }
      res.json(result);
    },
  );
}
