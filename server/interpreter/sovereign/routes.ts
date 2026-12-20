/**
 * ONE 独一智声引擎 — Express API Routes (/api/interpreter/sovereign/*)
 *
 * Security & Access Control:
 *  - Owner-only access (or Boss admin) on session dossiers, PDF downloads, and glossary mutations.
 *  - CSRF origin verification (`verifyMutationOrigin`) on every state-mutating endpoint.
 *  - Parameterized SQLite queries, bounded input sizes, zero client-supplied API keys.
 */
import type { Express, Request, Response } from 'express';
import { interpreterDb, isGuestInterpreterUser } from '../db.ts';
import { guestTempUserId, isGuestTempUserId } from '../../guestTemp.ts';
import { saveWord } from '../../languageIntel/vocabulary.ts';
import {
  askSessionCopilot,
  evolveLiveContextMemory,
  getSovereignVoiceEngineSnapshot,
  transcribeAndTranslateAudioSovereign,
  translateDualSpeed,
} from './voiceEngine.ts';
import {
  deleteUserGlossaryTerm,
  getCachedPublicationDossier,
  savePublicationDossier,
  listUserGlossaryMemory,
  synthesizePublicationDossier,
  upsertUserGlossaryTerms,
  type DossierModuleSelection,
  type PublicationReferenceSource,
} from './dossierSynthesizer.ts';
import {
  DEFAULT_DOSSIER_MODULES,
  generatePublicationDossierPdf,
  renderPublicationDossierHtml,
} from './publicationPdfEngine.ts';
import { sanitizeGlossaryEntries } from '../translationEngine.ts';
import { getLibraryDb, isLibraryIntelEnabled } from '../../libraryIntel/db.ts';
import { hybridSearch } from '../../libraryIntel/search.ts';
import { searchWeb } from '../../webFetcher.ts';

export interface SovereignInterpreterRouteDeps {
  getSessionUser: (req: Request) => any;
  verifyMutationOrigin: (req: Request, res: Response) => boolean;
  isBossUser: (user: any) => boolean;
}

function parseModules(raw: any): DossierModuleSelection {
  if (!raw || typeof raw !== 'object') return DEFAULT_DOSSIER_MODULES;
  return {
    includeMindMapAndHighlights: raw.includeMindMapAndHighlights !== false,
    includeQaAndTimeline: raw.includeQaAndTimeline !== false,
    includeQuizAndReviewPlan: raw.includeQuizAndReviewPlan !== false,
    includeGlossaryFlashcards: raw.includeGlossaryFlashcards !== false,
    includeCornellParallel: raw.includeCornellParallel !== false,
  };
}

function extractReferenceQueries(rawText: string): string[] {
  const text = String(rawText || '').replace(/\s+/g, ' ').trim().slice(0, 3200);
  if (!text) return [];
  const out = new Set<string>();
  const add = (value: string) => {
    const query = String(value || '').replace(/[“”"'「」『』《》]/g, '').replace(/\s+/g, ' ').trim();
    if (query.length >= 2 && query.length <= 90 && !/^(?:hello|today|because|therefore|please|thank you|我们|就是说|然后)$/i.test(query)) {
      out.add(query);
    }
  };

  for (const match of text.matchAll(/《([^》]{2,90})》/gu)) add(match[1]);
  for (const match of text.matchAll(/[“「『"]([^”」』"]{5,90})[”」』"]/gu)) add(match[1]);
  for (const match of text.matchAll(/(?:كتاب|الكتاب|رواية|مؤلف|المؤرخ|الفيلسوف|الإمام|ابن|أبو|أبي)\s+([\u0600-\u06FF]{2,}(?:\s+[\u0600-\u06FF]{2,}){0,3})/gu)) add(match[1]);
  for (const match of text.matchAll(/(?:作者|学者|哲学家|历史学家|古籍|经典|论文|著作|根据)\s*([\u4e00-\u9fff]{2,6})/gu)) add(match[1]);
  for (const match of text.matchAll(/(?:book|author|study|paper|article|according to|quoted from|written by)\s+(?:the )?([A-Z][a-zA-Z'-]{2,}(?:\s+[A-Z][a-zA-Z'-]{2,}){0,3})/gu)) add(match[1]);
  for (const match of text.matchAll(/\b[A-Z][a-zA-Z'-]{2,}\s+[A-Z][a-zA-Z'-]{2,}(?:\s+[A-Z][a-zA-Z'-]{2,})?\b/gu)) add(match[0]);
  return [...out].slice(0, 4);
}

function sanitizeReferenceSources(raw: unknown, allowedSegmentIds: Set<string>): PublicationReferenceSource[] {
  if (!Array.isArray(raw)) return [];
  const out: PublicationReferenceSource[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, 60)) {
    if (!item || typeof item !== 'object') continue;
    const value = item as Record<string, any>;
    const segmentId = String(value.segmentId || '').slice(0, 120);
    const id = String(value.id || '').slice(0, 160);
    const title = String(value.title || '').trim().slice(0, 300);
    if (!id || !title || !allowedSegmentIds.has(segmentId)) continue;
    const source = value.source === 'library' ? 'library' : value.source === 'web' ? 'web' : null;
    if (!source) continue;
    const status = value.status === 'matched' && source === 'library' ? 'matched' : 'candidate';
    let url = '';
    try {
      const parsed = new URL(String(value.url || ''));
      if (['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password) url = parsed.toString();
    } catch {}
    const dedupeKey = `${segmentId}:${source}:${String(value.docId || url || title)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({
      id,
      segmentId,
      timestampMs: Math.max(0, Math.min(86_400_000, Number(value.timestampMs) || 0)),
      query: String(value.query || '').trim().slice(0, 120),
      title,
      source,
      status,
      ...(url ? { url } : {}),
      ...(source === 'library' && value.docId ? { docId: String(value.docId).slice(0, 120) } : {}),
      ...(source === 'library' && value.chapterTitle ? { chapterTitle: String(value.chapterTitle).slice(0, 240) } : {}),
      ...(source === 'library' && Number.isFinite(Number(value.page)) && Number(value.page) > 0 ? { page: Number(value.page) } : {}),
      ...(value.quote ? { quote: String(value.quote).slice(0, 1200) } : {}),
      ...(value.snippet ? { snippet: String(value.snippet).slice(0, 1000) } : {}),
    });
  }
  return out;
}

export function mountSovereignInterpreterRoutes(app: Express, deps: SovereignInterpreterRouteDeps) {
  const { getSessionUser, verifyMutationOrigin, isBossUser } = deps;

  const resolveUser = (req: Request): any => {
    const u = getSessionUser(req);
    if (u?.id) return u;
    const tempId = guestTempUserId(req);
    if (tempId) return { id: tempId, name: 'Guest', guestTemp: true };
    return { id: `guest:${req.ip || ''}`, name: 'Guest' };
  };

  const requireOwnedSession = (req: Request, res: Response, user: any) => {
    const sessionId = String(req.params.id || '').trim();
    const sess = interpreterDb.getSessionById(sessionId);
    if (!sess) {
      res.status(404).json({ error: '未找到该翻译会话记录。' });
      return null;
    }
    if (sess.ownerUserId !== user.id && !isBossUser(user)) {
      res.status(403).json({ error: '无权访问该翻译会话。' });
      return null;
    }
    return sess;
  };

  // 1. Live Engine Snapshot (Free Gemini + User's Own aiGateway + Global Languages)
  app.get('/api/interpreter/sovereign/engines', (req, res) => {
    const user = resolveUser(req);
    const snapshot = getSovereignVoiceEngineSnapshot();
    const glossary = listUserGlossaryMemory(user.id, 40);
    res.json({
      ok: true,
      engines: snapshot,
      userGlossary: glossary,
    });
  });

  // 2. High-Accuracy Multilingual Audio Chunk Transcribe + Translate (Gemini 3.5 Transcribe + Dual-Speed)
  app.post('/api/interpreter/sovereign/transcribe-translate', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = resolveUser(req);
    const body = req.body || {};
    const audioBase64 = String(body.audioBase64 || '');
    if (!audioBase64 || audioBase64.length > 16_000_000) {
      return res.status(400).json({ error: '音频数据缺失或超出单次识别大小限制。' });
    }
    const persistedGlossary = listUserGlossaryMemory(user.id, 20).map((g) => ({
      source: g.source,
      target: g.target,
    }));
    const mergedGlossary = sanitizeGlossaryEntries([
      ...persistedGlossary,
      ...(Array.isArray(body.glossary) ? body.glossary : []),
    ]);

    try {
      const result = await transcribeAndTranslateAudioSovereign({
        audioBase64,
        mimeType: String(body.mimeType || 'audio/webm'),
        sourceLanguage: String(body.sourceLanguage || 'auto'),
        targetLanguage: String(body.targetLanguage || 'zh'),
        mode: body.mode === 'classroom' || body.mode === 'meeting' || body.mode === 'call' ? body.mode : 'realtime',
        tone: body.tone === 'formal' || body.tone === 'casual' ? body.tone : 'natural',
        contextSummary: typeof body.contextSummary === 'string' ? body.contextSummary.slice(0, 800) : undefined,
        glossary: mergedGlossary,
        speakAudio: Boolean(body.speakAudio),
        voiceName: typeof body.voiceName === 'string' ? body.voiceName : undefined,
      });
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '语音识别翻译失败') });
    }
  });

  // 3. Dual-Speed Fusion Translator (Fast Caption Lane OR Semantic Speech-Ready Lane)
  app.post('/api/interpreter/sovereign/translate', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = resolveUser(req);
    const body = req.body || {};
    const text = String(body.text || '').trim();
    if (!text) return res.status(400).json({ error: '请输入需要翻译的内容。' });

    const persistedGlossary = listUserGlossaryMemory(user.id, 20).map((g) => ({
      source: g.source,
      target: g.target,
    }));
    const mergedGlossary = sanitizeGlossaryEntries([
      ...persistedGlossary,
      ...(Array.isArray(body.glossary) ? body.glossary : []),
    ]);

    try {
      const result = await translateDualSpeed({
        text,
        sourceLanguage: String(body.sourceLanguage || 'auto'),
        targetLanguage: String(body.targetLanguage || 'zh'),
        lane: body.lane === 'fast_caption' ? 'fast_caption' : 'semantic_speech',
        mode: body.mode === 'classroom' || body.mode === 'meeting' || body.mode === 'call' ? body.mode : 'realtime',
        tone: body.tone === 'formal' || body.tone === 'casual' ? body.tone : 'natural',
        contextSummary: typeof body.contextSummary === 'string' ? body.contextSummary.slice(0, 800) : undefined,
        glossary: mergedGlossary,
        previousTurns: Array.isArray(body.previousTurns) ? body.previousTurns.slice(-5) : undefined,
        speakAudio: Boolean(body.speakAudio),
        voiceName: typeof body.voiceName === 'string' ? body.voiceName : undefined,
      });
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '翻译请求处理失败') });
    }
  });

  // 4. Self-Learning Live Context & Outline Evolution (for Classroom & Meeting Mode)
  app.post('/api/interpreter/sovereign/evolve-context', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = resolveUser(req);
    const body = req.body || {};
    const segments = Array.isArray(body.segments) ? body.segments.slice(-50) : [];
    try {
      const evolved = await evolveLiveContextMemory({
        mode: body.mode === 'meeting' || body.mode === 'call' || body.mode === 'realtime' ? body.mode : 'classroom',
        topicHint: typeof body.topicHint === 'string' ? body.topicHint.slice(0, 200) : undefined,
        targetLanguage: String(body.targetLanguage || 'zh'),
        segments,
        existingGlossary: sanitizeGlossaryEntries(body.glossary),
      });

      if (evolved.discoveredTerms.length > 0 && !isGuestInterpreterUser(user.id)) {
        upsertUserGlossaryTerms(
          user.id,
          evolved.discoveredTerms.map((t) => ({
            source: t.source,
            target: t.target,
            domainTag: String(body.mode || 'classroom'),
            note: t.note,
          })),
        );
      }

      res.json({ ok: true, evolved });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '上下文进化更新失败') });
    }
  });

  // 5. Non-blocking source trace: user's own Library + public web candidates.
  app.post('/api/interpreter/sovereign/sessions/:id/references/scan', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = resolveUser(req);
    const session = requireOwnedSession(req, res, user);
    if (!session) return;
    const ownedSegmentIds = new Set(interpreterDb.listSegments(session.id).map((segment) => String(segment.id)));
    const rawSegments: any[] = Array.isArray(req.body?.segments)
      ? req.body.segments.slice(-5).filter((item: any) => ownedSegmentIds.has(String(item?.id || '')))
      : [];
    type ReferenceCandidate = {
      segmentId: string;
      timestampMs: number;
      query: string;
      sourceLanguage: string;
    };
    const candidates: ReferenceCandidate[] = rawSegments.flatMap((item: any): ReferenceCandidate[] => {
      const segmentId = String(item?.id || '').trim().slice(0, 120);
      const sourceText = String(item?.sourceText || '').trim().slice(0, 1800);
      const translatedText = String(item?.translatedText || '').trim().slice(0, 1800);
      if (!segmentId || !sourceText) return [];
      return extractReferenceQueries(`${sourceText} ${translatedText}`).map((query) => ({
        segmentId,
        timestampMs: Math.max(0, Number(item?.startMs) || 0),
        query,
        sourceLanguage: String(item?.sourceLanguage || 'en').slice(0, 8),
      }));
    });

    if (candidates.length === 0) {
      return res.json({ ok: true, scanned: 0, references: [], notice: '当前片段未发现明确书名、人名、引文或文献线索。' });
    }

    const references: PublicationReferenceSource[] = [];
    let libraryDb: Awaited<ReturnType<typeof getLibraryDb>> | null = null;
    if (isLibraryIntelEnabled()) {
      try { libraryDb = await getLibraryDb(); } catch { libraryDb = null; }
    }

    const tasks = candidates.slice(0, 12).map(async (candidate) => {
      const jobs: Array<Promise<unknown>> = [];
      if (libraryDb) {
        jobs.push(
          hybridSearch(libraryDb, user.id, candidate.query, { limit: 3 })
            .then((hits) => hits.map((hit) => ({
              id: `lib_${Buffer.from(`${candidate.segmentId}:${hit.chunk.id}`).toString('base64url').slice(0, 42)}`,
              segmentId: candidate.segmentId,
              timestampMs: candidate.timestampMs,
              query: candidate.query,
              title: hit.citation.docTitle,
              source: 'library' as const,
              status: 'matched' as const,
              docId: hit.citation.docId,
              chapterTitle: hit.citation.chapterTitle,
              page: hit.citation.page,
              quote: hit.citation.quote,
            }))),
        );
      }
      const lang = /^ar/i.test(candidate.sourceLanguage) ? 'ar' : /^zh/i.test(candidate.sourceLanguage) ? 'zh' : 'en';
      jobs.push(
        searchWeb(candidate.query, 3, 'auto', lang)
          .then((hits) => hits.map((hit) => ({
            id: `web_${Buffer.from(`${candidate.segmentId}:${hit.url}`).toString('base64url').slice(0, 42)}`,
            segmentId: candidate.segmentId,
            timestampMs: candidate.timestampMs,
            query: candidate.query,
            title: hit.title,
            source: 'web' as const,
            status: 'candidate' as const,
            url: hit.url,
            snippet: hit.snippet,
          }))),
      );
      const settled = await Promise.allSettled(jobs);
      for (const result of settled) {
        if (result.status === 'fulfilled' && Array.isArray(result.value)) references.push(...result.value as PublicationReferenceSource[]);
      }
    });

    await Promise.allSettled(tasks);
    const unique = new Map<string, PublicationReferenceSource>();
    for (const reference of references) {
      const key = `${reference.segmentId}:${reference.source}:${reference.docId || reference.url || reference.title}`;
      if (!unique.has(key)) unique.set(key, reference);
    }
    res.json({
      ok: true,
      scanned: candidates.length,
      references: [...unique.values()].slice(0, 36),
      notice: libraryDb
        ? '本地命中包含真实入库章节/页码与原文片段；网络结果仍为候选，未虚报为已核验。'
        : '本地图书馆检索当前不可用；已返回可获得的公开网页候选来源。',
    });
  });

  // 5. Live Classroom / Meeting Question Answering Copilot
  app.post('/api/interpreter/sovereign/ask', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const body = req.body || {};
    const question = String(body.question || '').trim();
    if (!question) return res.status(400).json({ error: '请输入您的问题。' });
    const segments = Array.isArray(body.segments) ? body.segments.slice(-100) : [];
    try {
      const result = await askSessionCopilot({
        question,
        mode: String(body.mode || 'classroom'),
        targetLanguage: String(body.targetLanguage || 'zh'),
        segments,
      });
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '课堂问答处理失败') });
    }
  });

  // 6. Synthesize (or fetch) Full Publication-Grade Knowledge Dossier for a Session
  app.post('/api/interpreter/sovereign/sessions/:id/dossier', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = resolveUser(req);
    const session = requireOwnedSession(req, res, user);
    if (!session) return;

    try {
      const body = req.body || {};
      const dbSegments = interpreterDb.listSegments(session.id);
      const effectiveSegments =
        dbSegments.length > 0
          ? dbSegments
          : Array.isArray(body.fallbackSegments)
            ? body.fallbackSegments.slice(0, 200).map((s: any, idx: number) => ({
                id: String(s.id || `seg_${idx}`),
                sessionId: session.id,
                seq: idx + 1,
                direction: s.direction === 'B' ? 'B' : 'A',
                speakerId: String(s.speakerId || 'spk_a'),
                speakerLabel: String(s.speakerLabel || '主讲人'),
                speakerUncertain: false,
                sourceLanguage: String(s.sourceLanguage || 'auto'),
                targetLanguage: String(s.targetLanguage || session.targetLanguage || 'zh'),
                sourceText: String(s.sourceText || ''),
                translatedText: String(s.translatedText || ''),
                startMs: Number(s.startMs || idx * 4000),
                endMs: Number(s.endMs || (idx + 1) * 4000),
                status: 'finalized' as const,
                provider: String(s.provider || 'sovereign'),
                confidence: 0.95,
                recordingId: null,
                createdAt: new Date().toISOString(),
              }))
            : [];

      const bookmarks = interpreterDb.listBookmarks(session.id);
      const sceneOverride =
        body.sceneType === 'classroom' || body.sceneType === 'meeting' || body.sceneType === 'call' || body.sceneType === 'realtime'
          ? body.sceneType
          : undefined;

      let dossier = await synthesizePublicationDossier({
        session,
        segments: effectiveSegments,
        bookmarks,
        ownerUserId: user.id,
        customTitle: typeof body.customTitle === 'string' ? body.customTitle.slice(0, 140) : undefined,
        sceneOverride,
        forceRegenerate: Boolean(body.forceRegenerate),
      });

      if (Array.isArray(body.referenceSources)) {
        dossier = {
          ...dossier,
          references: sanitizeReferenceSources(body.referenceSources, new Set(effectiveSegments.map((segment: any) => String(segment.id)))),
        };
        savePublicationDossier(user.id, dossier);
      }
      res.json({ ok: true, dossier });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '讲义生成失败，请重试。') });
    }
  });

  // 7. Interactive Editorial HTML Preview (safe standalone HTML for preview / print)
  app.post('/api/interpreter/sovereign/sessions/:id/dossier/preview', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = resolveUser(req);
    const session = requireOwnedSession(req, res, user);
    if (!session) return;

    try {
      const modules = parseModules(req.body?.modules);
      let dossier = getCachedPublicationDossier(session.id, user.id);
      if (!dossier) {
        const segments = interpreterDb.listSegments(session.id);
        const bookmarks = interpreterDb.listBookmarks(session.id);
        dossier = await synthesizePublicationDossier({
          session,
          segments,
          bookmarks,
          ownerUserId: user.id,
          customTitle: typeof req.body?.customTitle === 'string' ? req.body.customTitle : undefined,
        });
      }
      const html = renderPublicationDossierHtml(dossier, modules);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(html);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '讲义预览渲染失败') });
    }
  });

  // 8. Generate & Download True Multi-Script Vector PDF Knowledge Dossier
  app.post('/api/interpreter/sovereign/sessions/:id/dossier/pdf', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = resolveUser(req);
    const session = requireOwnedSession(req, res, user);
    if (!session) return;

    try {
      const modules = parseModules(req.body?.modules);
      let dossier = getCachedPublicationDossier(session.id, user.id);
      if (!dossier || req.body?.forceRegenerate) {
        const segments = interpreterDb.listSegments(session.id);
        const bookmarks = interpreterDb.listBookmarks(session.id);
        dossier = await synthesizePublicationDossier({
          session,
          segments,
          bookmarks,
          ownerUserId: user.id,
          customTitle: typeof req.body?.customTitle === 'string' ? req.body.customTitle : undefined,
          forceRegenerate: Boolean(req.body?.forceRegenerate),
        });
      }

      if (Array.isArray(req.body?.referenceSources)) {
        const pdfSegments = interpreterDb.listSegments(session.id);
        dossier = {
          ...dossier,
          references: sanitizeReferenceSources(req.body.referenceSources, new Set(pdfSegments.map((segment) => String(segment.id)))),
        };
        savePublicationDossier(user.id, dossier);
      }
      const pdfResult = await generatePublicationDossierPdf(dossier, modules);
      const safeFilename = (dossier.title || 'ONE-Knowledge-Dossier')
        .replace(/[\\/:*?"<>|\r\n]+/g, '_')
        .slice(0, 64);

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Dossier-Page-Count', String(pdfResult.pageCount));
      res.setHeader('X-Dossier-Pdf-Engine', pdfResult.engine);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="ONE-Dossier.pdf"; filename*=UTF-8''${encodeURIComponent(safeFilename + '.pdf')}`,
      );
      res.send(pdfResult.buffer);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || 'PDF 生成失败，请重试。') });
    }
  });

  // 9. One-Click Batch Import Bilingual Glossary Terms into EARTH ONE FSRS Flashcard Bank
  app.post('/api/interpreter/sovereign/sessions/:id/dossier/import-flashcards', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = resolveUser(req);
    const session = requireOwnedSession(req, res, user);
    if (!session) return;

    try {
      const bodyTerms = Array.isArray(req.body?.terms) ? req.body.terms : [];
      const cached = getCachedPublicationDossier(session.id, user.id);
      const sourceTerms = bodyTerms.length > 0 ? bodyTerms : cached?.glossary || [];
      if (sourceTerms.length === 0) {
        return res.status(400).json({ error: '当前讲义中暂无可导入的专业术语词卡。' });
      }

      let importedCount = 0;
      const targetOwnerId = user.id;
      for (const item of sourceTerms.slice(0, 30)) {
        const word = String(item?.term || item?.source || '').trim();
        const translation = String(item?.translation || item?.target || '').trim();
        if (!word || !translation) continue;
        try {
          const saved = await saveWord(
            targetOwnerId,
            String(item?.sourceLanguage || 'en').slice(0, 8),
            word,
            {
              definition: translation,
              pronunciation: String(item?.phonetic || ''),
              context: String(item?.definition || `摘自《${session.title || '独一智声课堂讲义'}》`).slice(0, 240),
              example: String(item?.example || '').slice(0, 240),
            },
          );
          if ((saved as any)?.ok) importedCount++;
        } catch {
          // continue importing remaining terms
        }
      }

      res.json({
        ok: true,
        importedCount,
        isGuest: isGuestInterpreterUser(user.id) || isGuestTempUserId(user.id),
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '词卡导入失败') });
    }
  });

  // 10. Persistent Self-Learning User Glossary Memory CRUD
  app.get('/api/interpreter/sovereign/glossary', (req, res) => {
    const user = resolveUser(req);
    res.json({ ok: true, terms: listUserGlossaryMemory(user.id, 80) });
  });

  app.post('/api/interpreter/sovereign/glossary', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = resolveUser(req);
    const terms = Array.isArray(req.body?.terms)
      ? req.body.terms
      : req.body?.source && req.body?.target
        ? [{ source: req.body.source, target: req.body.target, domainTag: req.body.domainTag, note: req.body.note }]
        : [];
    const saved = upsertUserGlossaryTerms(user.id, terms);
    res.json({ ok: true, saved, terms: listUserGlossaryMemory(user.id, 80) });
  });

  app.delete('/api/interpreter/sovereign/glossary/:termId', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const user = resolveUser(req);
    const deleted = deleteUserGlossaryTerm(user.id, String(req.params.termId || ''));
    res.json({ ok: true, deleted });
  });
}
