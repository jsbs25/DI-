/**
 * ONE-ULI Additive Express REST Routes (/api/uli/*)
 *
 * Strictly additive & zero-impact on existing ONE routes, /ws/interpreter,
 * couple 001/002 privacy isolation, LiveKit/WebRTC, AI Hub, Library, and Language Center.
 * Never exposes server secrets, internal system prompts, or private user logs.
 */
import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { oneUli } from './index.ts';
import { analyzeArabicSentenceMorphology, arabicToG2P } from './arabic-lab/morphologyEngine.ts';
import { normalizeJordanianLevantineToMsa } from './arabic-lab/jordanianNormalizer.ts';
import { UliError, type UliExecutionContext } from './types.ts';

export interface OneUliRouteDeps {
  getSessionUser: (req: Request) => any;
  verifyMutationOrigin: (req: Request, res: Response) => boolean;
  isBossUser: (user: any) => boolean;
}

function buildContext(req: Request, user: any, sessionId?: string): UliExecutionContext {
  const userId = user?.id ? String(user.id) : `guest:${req.ip || 'unknown'}`;
  const memberNumber = user?.memberNumber || user?.earthId ? String(user.memberNumber || user.earthId) : undefined;
  return {
    requestId: `uli_${crypto.randomBytes(5).toString('hex')}`,
    userId,
    sessionId: String(sessionId || `sess_${userId}`).slice(0, 80),
    memberNumber,
    isBoss: Boolean(user?.isBoss),
    allowExternalCloud: req.body?.allowExternalCloud !== false,
    allowNonCommercialResearch: false,
    timeoutMs: 15_000,
  };
}

export function mountOneUliRoutes(app: Express, deps: OneUliRouteDeps): void {
  // 1. Engine Status, Local/Offline Capability Matrix, Router Registry & Telemetry (no private user data)
  app.get('/api/uli/status', async (_req: Request, res: Response) => {
    try {
      const { localReport } = await oneUli.refreshLocalRuntimeHealth();
      res.json({
        ok: true,
        engine: 'ONE-ULI',
        version: oneUli.improvementPipeline.getActiveModelVersion(),
        localCapabilities: localReport,
        routerRegistry: oneUli.router.getRegistrySnapshot(),
        knowledgeStats: oneUli.knowledgeStore.getStats(),
        directS2SExperiments: oneUli.directS2SBranch.listRegisteredExperiments(),
        retentionPolicy: oneUli.security.getRetentionPolicy(),
        telemetry: oneUli.telemetry.snapshot(),
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || 'ULI status probe failed') });
    }
  });

  // 2. Offline Arabic Morphology, Dialect, Jordanian->MSA, G2P & USIR Semantic Analysis
  app.post('/api/uli/analyze/arabic', async (req: Request, res: Response) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const text = String(req.body?.text || '').trim().slice(0, 3000);
    if (!text) {
      return res.status(400).json({ ok: false, error: 'text is required' });
    }
    const usir = oneUli.semanticEngine.analyzeSync({
      text,
      sourceLanguage: req.body?.sourceLanguage || 'auto',
      dialectHint: req.body?.dialectHint,
    });
    const msa = normalizeJordanianLevantineToMsa(text);
    const morphology = analyzeArabicSentenceMorphology(text, usir.detectedDialect);
    const g2p = morphology.map((m) => ({
      surface: m.surface,
      g2p: arabicToG2P(m.diacritizedHint || m.surface, usir.detectedDialect),
      root: m.root,
      wazn: m.patternWazn,
    }));

    res.json({
      ok: true,
      connectivityTierUsed: 'full_offline',
      usir,
      msaContrastive: msa,
      g2p,
    });
  });

  // 3. ONE-ULI Autonomous Translation Intelligence (non-breaking parallel endpoint)
  app.post('/api/uli/translate', async (req: Request, res: Response) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const text = String(req.body?.text || '').trim().slice(0, 4000);
    const targetLanguage = String(req.body?.targetLanguage || 'zh').trim();
    if (!text) {
      return res.status(400).json({ ok: false, error: 'text is required' });
    }
    const user = deps.getSessionUser(req);
    const ctx = buildContext(req, user ? { ...user, isBoss: deps.isBossUser(user) } : null, req.body?.sessionId);

    try {
      const result = await oneUli.translationEngine.translate({
        text,
        sourceLanguage: req.body?.sourceLanguage || 'auto',
        targetLanguage,
        dialectHint: req.body?.dialectHint,
        taskType: req.body?.taskType || 'conversational',
        courseOrDomain: typeof req.body?.courseOrDomain === 'string' ? req.body.courseOrDomain.slice(0, 80) : undefined,
        glossary: Array.isArray(req.body?.glossary) ? req.body.glossary.slice(0, 30) : undefined,
        includeContrastiveAnalysis: Boolean(req.body?.includeContrastiveAnalysis),
        preferOffline: Boolean(req.body?.preferOffline),
        context: ctx,
      });
      res.json({ ok: true, result });
    } catch (err: any) {
      const status = err instanceof UliError && (err.code === 'UNAUTHORIZED' || err.code === 'PRIVACY_BOUNDARY_VIOLATION') ? 403 : 500;
      res.status(status).json({
        ok: false,
        code: err instanceof UliError ? err.code : 'INTERNAL_ERROR',
        error: String(err?.message || 'Translation failed'),
      });
    }
  });

  // 4. Multimodal Classroom Context Grounding (whiteboard OCR / PDF / slide anchor for current session;
  // guests stay strictly memory-only within their guest:<ip> scope, never persisted)
  app.post('/api/uli/multimodal/context', (req: Request, res: Response) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getSessionUser(req);
    const text = String(req.body?.text || '').trim();
    const sessionId = String(req.body?.sessionId || '').trim();
    if (!text || !sessionId) {
      return res.status(400).json({ ok: false, error: 'sessionId and text are required.' });
    }
    const ctx = buildContext(req, user ? { ...user, isBoss: deps.isBossUser(user) } : null, sessionId);
    const anchor = oneUli.multimodal.ingestVisualOrDocumentContext(ctx, {
      sourceType: req.body?.sourceType || 'whiteboard_ocr',
      text,
      speakerLabel: typeof req.body?.speakerLabel === 'string' ? req.body.speakerLabel.slice(0, 60) : undefined,
    });
    res.status(201).json({ ok: true, anchor });
  });

  app.get('/api/uli/multimodal/context', (req: Request, res: Response) => {
    const sessionId = String(req.query.sessionId || '').trim();
    if (!sessionId) {
      return res.status(400).json({ ok: false, error: 'sessionId is required.' });
    }
    const user = deps.getSessionUser(req);
    const ctx = buildContext(req, user ? { ...user, isBoss: deps.isBossUser(user) } : null, sessionId);
    try {
      const grounding = oneUli.multimodal.getGroundingContext(ctx, { limit: 12 });
      res.json({ ok: true, ...grounding });
    } catch (err: any) {
      const status = err instanceof UliError && (err.code === 'UNAUTHORIZED' || err.code === 'PRIVACY_BOUNDARY_VIOLATION') ? 403 : 500;
      res.status(status).json({ ok: false, error: String(err?.message || 'Failed to read multimodal context') });
    }
  });

  // 5. Curated Language Knowledge Store Lookup (approved records only)
  app.get('/api/uli/knowledge', async (req: Request, res: Response) => {
    const records = await oneUli.knowledgeStore.lookup({
      queryText: String(req.query.q || ''),
      sourceLanguage: typeof req.query.sourceLanguage === 'string' ? req.query.sourceLanguage : undefined,
      targetLanguage: typeof req.query.targetLanguage === 'string' ? req.query.targetLanguage : undefined,
      onlyApproved: true,
      limit: Number(req.query.limit || 20),
    });
    res.json({ ok: true, count: records.length, records });
  });

  // 6. Propose Knowledge Entry (stages into human-review queue; never auto-approved)
  app.post('/api/uli/knowledge/propose', async (req: Request, res: Response) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getSessionUser(req);
    if (!user?.id) {
      return res.status(401).json({ ok: false, error: 'Authentication required to propose knowledge entries.' });
    }
    const out = await oneUli.knowledgeStore.propose({
      kind: req.body?.kind || 'domain_term',
      sourceTerm: String(req.body?.sourceTerm || ''),
      targetTerm: String(req.body?.targetTerm || ''),
      msaEquivalent: typeof req.body?.msaEquivalent === 'string' ? req.body.msaEquivalent : undefined,
      language: String(req.body?.language || 'ar'),
      targetLanguage: String(req.body?.targetLanguage || 'zh'),
      dialect: req.body?.dialect,
      domain: typeof req.body?.domain === 'string' ? req.body.domain.slice(0, 60) : undefined,
      sourceProvenance: String(req.body?.sourceProvenance || 'user_submission'),
      license: String(req.body?.license || 'USER-CONFIRMED-INTERNAL'),
      qualityScore: 0.7,
      ownerScope: `user:${String(user.id)}`,
      notes: typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 200) : undefined,
    });
    res.status(out.accepted ? 201 : 409).json({ ok: out.accepted, ...out });
  });
}
