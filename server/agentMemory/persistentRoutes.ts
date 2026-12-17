/**
 * ONE PERSISTENT INTELLIGENCE · M4 HTTP Routes (Fact Ledger & Hybrid Vector Recall)
 */
import type { Express, Request, Response } from 'express';
import { memoryService } from './memoryService.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import {
  appendPersistentEpisodicEvent,
  createPersistentFact,
  deletePersistentFact,
  isEligiblePersistentUserId,
  listPersistentEpisodicEvents,
  listPersistentFacts,
  PERSISTENT_FACT_CATEGORIES,
  queryPersistentFacts,
  updatePersistentFact,
  type PersistentFactCategory,
} from './persistentMemory.ts';

export interface PersistentMemoryRoutesDeps {
  getSessionUser: (req: Request) => { id: string; username?: string } | null | undefined;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
}

export function registerPersistentMemoryRoutes(
  app: Express,
  deps: PersistentMemoryRoutesDeps,
): void {
  const guardSwitch = (res: Response): boolean => {
    if (!isOneAiSwitchOn('ONE_PERSISTENT_MEMORY_VEC') && !isOneAiSwitchOn('ONE_AI_MEMORY_SERVICE_V2')) {
      res.status(404).json({ error: 'persistent_memory_disabled' });
      return false;
    }
    return true;
  };

  app.get('/api/memory/facts', async (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });
    if (!isEligiblePersistentUserId(user.id)) {
      return res.status(403).json({ error: 'guest_memory_forbidden' });
    }

    if (memoryService.isEnabled()) {
      const serviceFacts = await memoryService.list(user.id, Math.max(1, Math.min(200, Number(req.query.limit) || 100)));
      return res.json({ ok: true, facts: serviceFacts, backend: 'memory-service-v2' });
    }

    const catRaw = String(req.query.category || '').trim();
    const category = PERSISTENT_FACT_CATEGORIES.includes(catRaw as PersistentFactCategory)
      ? (catRaw as PersistentFactCategory)
      : undefined;
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 100));
    const facts = listPersistentFacts(user.id, { category, limit });
    res.json({ ok: true, facts });
  });

  app.post('/api/memory/facts', async (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (memoryService.isEnabled()) {
      const out = await memoryService.remember({
        userId: user.id,
        content: String(body.content || ''),
        category: body.category,
        source: typeof body.source === 'string' ? body.source : 'manual',
        confidence: typeof body.confidence === 'number' ? body.confidence : 0.95,
        canonicalKey: typeof body.canonicalKey === 'string' ? body.canonicalKey : undefined,
        keywords: typeof body.keywords === 'string' ? body.keywords : undefined,
        importance: typeof body.importance === 'number' ? body.importance : undefined,
      });
      if (!out.ok) return res.status(400).json({ ok: false, error: out.error });
      return res.status(201).json({ ok: true, fact: out.memory, backend: 'memory-service-v2' });
    }
    const out = await createPersistentFact({
      userId: user.id,
      content: String(body.content || ''),
      category: body.category,
      source: typeof body.source === 'string' ? body.source : 'manual',
      confidence: typeof body.confidence === 'number' ? body.confidence : 0.95,
      expiresAt: typeof body.expiresAt === 'number' ? body.expiresAt : null,
    });
    if (!out.ok) {
      const code = out.error === 'guest_memory_forbidden' ? 403 : 400;
      return res.status(code).json({ ok: false, error: out.error });
    }
    res.status(201).json({ ok: true, fact: out.fact });
  });

  app.patch('/api/memory/facts/:id', async (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (memoryService.isEnabled()) {
      const out = await memoryService.correct(user.id, String(req.params.id || ''), String(body.content || ''));
      if (!out.ok) return res.status(404).json({ ok: false, error: out.error });
      return res.json({ ok: true, fact: out.memory, backend: 'memory-service-v2' });
    }
    const out = await updatePersistentFact({
      userId: user.id,
      factId: String(req.params.id || ''),
      content: typeof body.content === 'string' ? body.content : undefined,
      category: body.category,
      confidence: typeof body.confidence === 'number' ? body.confidence : undefined,
    });
    if (!out.ok) {
      const code = out.error === 'fact_not_found' ? 404 : 400;
      return res.status(code).json({ ok: false, error: out.error });
    }
    res.json({ ok: true, fact: out.fact });
  });

  app.delete('/api/memory/facts/:id', async (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });

    if (memoryService.isEnabled()) {
      const out = await memoryService.delete(user.id, String(req.params.id || ''));
      if (!out.ok) return res.status(404).json({ ok: false, error: out.error });
      return res.json({ ok: true, deleted: true, backend: 'memory-service-v2' });
    }
    const out = deletePersistentFact(user.id, String(req.params.id || ''));
    if (!out.ok) return res.status(403).json({ ok: false, error: 'guest_memory_forbidden' });
    if (!out.deleted) return res.status(404).json({ ok: false, error: 'fact_not_found' });
    res.json({ ok: true, deleted: true });
  });

  app.post('/api/memory/search', async (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });
    if (!isEligiblePersistentUserId(user.id)) {
      return res.status(403).json({ error: 'guest_memory_forbidden' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const query = String(body.query || '').trim();
    if (!query) return res.status(400).json({ error: 'query_required' });

    if (memoryService.isEnabled()) {
      const result = await memoryService.search(user.id, query, typeof body.limit === 'number' ? body.limit : 10);
      return res.json({ ok: true, hits: result.memories, backend: result.backend, degraded: result.degraded, reason: result.reason });
    }
    const hits = await queryPersistentFacts({
      userId: user.id,
      query,
      limit: typeof body.limit === 'number' ? body.limit : 10,
      category: body.category,
    });
    res.json({ ok: true, hits });
  });

  app.get('/api/memory/events', (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });
    if (!isEligiblePersistentUserId(user.id)) {
      return res.status(403).json({ error: 'guest_memory_forbidden' });
    }
    const events = listPersistentEpisodicEvents(user.id, Number(req.query.limit) || 40);
    res.json({ ok: true, events });
  });

  app.post('/api/memory/events', (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = appendPersistentEpisodicEvent({
      userId: user.id,
      channel: typeof body.channel === 'string' ? body.channel : 'chat',
      summary: String(body.summary || ''),
      source: typeof body.source === 'string' ? body.source : 'user',
    });
    if (!out.ok) return res.status(400).json({ ok: false, error: out.error });
    res.status(201).json({ ok: true, event: out.event });
  });
}
