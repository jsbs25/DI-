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
  listUserGlossaryMemory,
  synthesizePublicationDossier,
  upsertUserGlossaryTerms,
  type DossierModuleSelection,
} from './dossierSynthesizer.ts';
import {
  DEFAULT_DOSSIER_MODULES,
  generatePublicationDossierPdf,
  renderPublicationDossierHtml,
} from './publicationPdfEngine.ts';
import { sanitizeGlossaryEntries } from '../translationEngine.ts';
import {
  compileLiveCognitiveNotes,
  verifyParagraphCitations,
  type LocalLibraryBookHit,
  type WebCitationSearchHit,
} from './cognitiveEngine.ts';

export interface SovereignInterpreterRouteDeps {
  getSessionUser: (req: Request) => any;
  verifyMutationOrigin: (req: Request, res: Response) => boolean;
  isBossUser: (user: any) => boolean;
  searchLocalBooks?: (query: string, limit?: number) => LocalLibraryBookHit[];
  searchWeb?: (query: string, limit?: number, lang?: string) => Promise<WebCitationSearchHit[]>;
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

export function mountSovereignInterpreterRoutes(app: Express, deps: SovereignInterpreterRouteDeps) {
  const { getSessionUser, verifyMutationOrigin, isBossUser } = deps;

  const resolveUser = (req: Request): any => {
    const u = getSessionUser(req);
    if (u?.id) return u;
    const ip = String(req.ip || '').trim().replace(/^::ffff:/i, '');
    const tempId = guestTempUserId(req);
    if (tempId) return { id: tempId, name: 'Guest', guestIp: ip, guestTemp: true };
    return { id: `guest:${ip}`, name: 'Guest', guestIp: ip };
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

  // 4b. L2a + L2b Parallel Cognitive Engine: Live Structured Document Editor + Timestamp-Bound Mind Map
  app.post('/api/interpreter/sovereign/cognitive-compile', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const body = req.body || {};
    const paragraphs = Array.isArray(body.paragraphs) ? body.paragraphs.slice(-30) : [];
    try {
      const compiled = await compileLiveCognitiveNotes({
        mode: body.mode === 'meeting' ? 'meeting' : body.mode === 'classroom' ? 'classroom' : 'realtime',
        topicHint: typeof body.topicHint === 'string' ? body.topicHint.slice(0, 200) : undefined,
        targetLanguage: String(body.targetLanguage || 'zh'),
        paragraphs: paragraphs.map((p: any, idx: number) => ({
          id: String(p?.id || `para_${idx + 1}`),
          speakerLabel: String(p?.speakerLabel || '主讲人'),
          sourceLanguage: String(p?.sourceLanguage || 'auto'),
          targetLanguage: String(p?.targetLanguage || 'zh'),
          sourceText: String(p?.sourceText || '').slice(0, 2400),
          translatedText: String(p?.translatedText || '').slice(0, 2400),
          startMs: Number(p?.startMs || idx * 6000),
          endMs: Number(p?.endMs || (idx + 1) * 6000),
        })),
        existingMindMap: body.existingMindMap || null,
        existingCitations: Array.isArray(body.existingCitations) ? body.existingCitations.slice(-16) : undefined,
      });
      res.json(compiled);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '实时文档与导图编译失败') });
    }
  });

  // 4c. L3 Autonomous Citation & Source Verification Engine (Local Digital Library + Live Web Search)
  app.post('/api/interpreter/sovereign/verify-citations', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    const body = req.body || {};
    const rawP = body.paragraph || body;
    const sourceText = String(rawP?.sourceText || '').trim();
    const translatedText = String(rawP?.translatedText || '').trim();
    if (!sourceText && !translatedText) {
      return res.json({ ok: true, hasCitations: false, citations: [], searchedLocalCount: 0, searchedWebCount: 0, provider: 'empty' });
    }
    try {
      const result = await verifyParagraphCitations({
        paragraph: {
          id: String(rawP?.id || `para_${Date.now()}`),
          speakerLabel: String(rawP?.speakerLabel || '主讲人'),
          sourceLanguage: String(rawP?.sourceLanguage || 'auto'),
          targetLanguage: String(rawP?.targetLanguage || 'zh'),
          sourceText: sourceText.slice(0, 2400),
          translatedText: translatedText.slice(0, 2400),
          startMs: Number(rawP?.startMs || 0),
          endMs: Number(rawP?.endMs || 0),
        },
        existingKeys: Array.isArray(body.existingKeys) ? body.existingKeys.map((k: any) => String(k || '')) : [],
        searchLocalBooks: deps.searchLocalBooks,
        searchWeb: deps.searchWeb,
      });
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, hasCitations: false, citations: [], error: String(err?.message || '引用溯源查证失败') });
    }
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

      const dossier = await synthesizePublicationDossier({
        session,
        segments: effectiveSegments,
        bookmarks,
        ownerUserId: user.id,
        customTitle: typeof body.customTitle === 'string' ? body.customTitle.slice(0, 140) : undefined,
        sceneOverride,
        forceRegenerate: Boolean(body.forceRegenerate),
      });

      if (Array.isArray(body.stitchedManuscript) && body.stitchedManuscript.length > 0) {
        dossier.stitchedManuscript = body.stitchedManuscript.slice(0, 160);
      }
      if (Array.isArray(body.citationsAppendix) && body.citationsAppendix.length > 0) {
        dossier.citationsAppendix = body.citationsAppendix.slice(0, 60);
      }
      if (body.liveMindMap && body.liveMindMap.centralTopic && Array.isArray(body.liveMindMap.branches) && body.liveMindMap.branches.length > 0) {
        dossier.mindMap = {
          centralTopic: String(body.liveMindMap.centralTopic),
          branches: body.liveMindMap.branches.slice(0, 6).map((b: any) => ({
            title: String(b.title || ''),
            emphasis: b.emphasis ? String(b.emphasis) : undefined,
            children: Array.isArray(b.nodes)
              ? b.nodes.map((n: any) => String(n.label || '')).filter(Boolean).slice(0, 4)
              : Array.isArray(b.children)
                ? b.children.slice(0, 4)
                : [],
          })),
        };
      }
      if (body.dualLayout === 'stacked_arabic' || body.dualLayout === 'side_by_side') {
        dossier.dualLayout = body.dualLayout;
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

      if (Array.isArray(req.body?.stitchedManuscript) && req.body.stitchedManuscript.length > 0) {
        dossier.stitchedManuscript = req.body.stitchedManuscript.slice(0, 160);
      }
      if (Array.isArray(req.body?.citationsAppendix) && req.body.citationsAppendix.length > 0) {
        dossier.citationsAppendix = req.body.citationsAppendix.slice(0, 60);
      }
      if (req.body?.liveMindMap?.centralTopic && Array.isArray(req.body?.liveMindMap?.branches) && req.body.liveMindMap.branches.length > 0) {
        dossier.mindMap = {
          centralTopic: String(req.body.liveMindMap.centralTopic),
          branches: req.body.liveMindMap.branches.slice(0, 6).map((b: any) => ({
            title: String(b.title || ''),
            emphasis: b.emphasis ? String(b.emphasis) : undefined,
            children: Array.isArray(b.nodes)
              ? b.nodes.map((n: any) => String(n.label || '')).filter(Boolean).slice(0, 4)
              : Array.isArray(b.children)
                ? b.children.slice(0, 4)
                : [],
          })),
        };
      }
      if (req.body?.dualLayout === 'stacked_arabic' || req.body?.dualLayout === 'side_by_side') {
        dossier.dualLayout = req.body.dualLayout;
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
