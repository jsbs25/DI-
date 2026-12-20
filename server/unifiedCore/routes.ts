/**
 * ONE 3.0 — Unified Intelligence Core HTTP Routes (`/api/unified/*`)
 * Bridges all 8 modules with strict server-side session authentication,
 * 001/002 couple privacy isolation, SSRF-safe Research ingestion,
 * Gemini Interactions API synthesis, cached dictionary lookup, and Personal OS CRUD.
 */

import type { Express, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { unifiedCoreStore, type UnifiedCoreStore, type ResearchSource, type OneModuleId } from './store.ts';
import { getSharedOneCoreStore } from '../oneCore/store.ts';
import { assertSafePublicUrl } from '../urlSafety.ts';
import { searchWeb, fetchAndExtract } from '../webFetcher.ts';
import { lookupAuthoritativeDictionary } from '../dictionaryService.ts';

export interface UnifiedRoutesDeps {
  store: any;
  coreStore?: UnifiedCoreStore;
  getSessionUser: (req: Request) => any | undefined;
  verifyMutationOrigin: (req: Request, res: Response) => boolean;
}

const VALID_MODULES = new Set<OneModuleId>([
  'globe',
  'aihub',
  'interpreter',
  'arabic-learning',
  'library',
  'research',
  'media',
  'chat',
  'personal-os',
]);

// Server-side fast LRU for dictionary lookups (tracks real cache hits & latency)
const unifiedDictCache = new Map<string, { entry: any; expiresAt: number }>();
const DICT_CACHE_TTL_MS = 30 * 60 * 1000;

function normalizeDictKey(word: string, ctx: string): string {
  return `${word.trim().toLowerCase().replace(/[\u064B-\u065F\u0670]/g, '')}::${ctx.trim().slice(0, 80).toLowerCase()}`;
}

function canUserViewBook(book: any, user: any | undefined): boolean {
  if (!book) return false;
  const ownerId = String(book.ownerId || book.uploadedByUserId || '').trim();
  const isPrivateUpload = book.origin === 'user_upload' || Boolean(ownerId);
  if (!isPrivateUpload) return true;
  if (!user) return false;
  return ownerId === String(user.id);
}

async function synthesizeResearchWithGemini(
  query: string,
  sources: Array<ResearchSource & { excerpt?: string }>,
): Promise<{
  title: string;
  summary: string;
  keyFindings: string[];
  sections: Array<{ heading: string; content: string }>;
} | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  try {
    const ai = new GoogleGenAI({ apiKey });
    const sourceDigest = sources
      .map(
        (s, idx) =>
          `[${idx + 1}] ${s.title} (${s.domain})\nURL: ${s.url}\nExcerpt: ${(s.excerpt || s.snippet || '').slice(0, 900)}`,
      )
      .join('\n\n');

    const prompt = [
      `Research topic: ${query}`,
      'Sources collected from live web verification:',
      sourceDigest || '(No live excerpts fetched; synthesize carefully and note limited external sources.)',
      '',
      'Return ONLY valid JSON with shape:',
      '{"title":"concise report title","summary":"2-4 sentence executive synthesis","keyFindings":["finding 1","finding 2","finding 3"],"sections":[{"heading":"section heading","content":"detailed factual synthesis citing [1], [2] where applicable"}]}',
    ].join('\n');

    const interaction = await (ai.interactions.create as any)({
      model: 'gemini-helium',
      input: prompt,
      system_instruction:
        'You are a careful research analyst. Respond in the same language as the research topic. Never fabricate URLs or unverified facts; cite only the provided source indices [1], [2], etc. Output strict JSON only.',
      generation_config: {
        temperature: 0.2,
        max_output_tokens: 1200,
      },
      store: false,
    });

    const outputs = Array.isArray(interaction?.outputs) ? interaction.outputs : [];
    const textOut = outputs
      .filter((o: any) => o?.type === 'text' && typeof o?.text === 'string')
      .map((o: any) => o.text)
      .join('\n')
      .trim();
    if (!textOut) return null;

    const cleaned = textOut.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    return {
      title: String(parsed.title || query).slice(0, 180),
      summary: String(parsed.summary || '').slice(0, 1200),
      keyFindings: Array.isArray(parsed.keyFindings)
        ? parsed.keyFindings.map((f: any) => String(f)).filter(Boolean).slice(0, 8)
        : [],
      sections: Array.isArray(parsed.sections)
        ? parsed.sections
            .filter((s: any) => s && typeof s.heading === 'string' && typeof s.content === 'string')
            .slice(0, 6)
            .map((s: any) => ({
              heading: String(s.heading).slice(0, 140),
              content: String(s.content).slice(0, 3500),
            }))
        : [],
    };
  } catch {
    return null;
  }
}

export function registerUnifiedCoreRoutes(app: Express, deps: UnifiedRoutesDeps): void {
  const core = deps.coreStore || unifiedCoreStore;

  const requireAuth = (req: Request, res: Response): any | null => {
    const user = deps.getSessionUser(req);
    if (!user || !user.id) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return null;
    }
    return user;
  };

  // 1. Unified Context Snapshot (strictly scoped to authenticated session user)
  app.get('/api/unified/context', (req, res) => {
    const user = deps.getSessionUser(req);
    const getOneCoreSummary = () => {
      try {
        const models = getSharedOneCoreStore().listModels();
        const activeModels = models.filter((m) => m.enabled && m.tier !== 'C');
        const avgLatency =
          activeModels.length > 0
            ? Math.round(
                activeModels.reduce((acc, m) => acc + (Number(m.avgLatencyMs) || 0), 0) / activeModels.length,
              )
            : 0;
        const primary = activeModels.find((m) => m.tier === 'A') || activeModels[0] || null;
        return {
          activeModels: activeModels.length,
          totalModels: models.length,
          avgLatencyMs: avgLatency,
          primaryModel: primary ? primary.displayName || primary.id : null,
        };
      } catch {
        return { activeModels: 0, totalModels: 0, avgLatencyMs: 0, primaryModel: null };
      }
    };

    const allBooks = Array.isArray(deps.store?.books) ? deps.store.books : [];
    const oneCoreSummary = getOneCoreSummary();

    if (!user || !user.id) {
      const publicBooks = allBooks.filter((b: any) => canUserViewBook(b, undefined));
      const sampleBook = publicBooks[0] || null;
      return res.json({
        success: true,
        context: {
          authenticated: false,
          consent: {
            shareLibraryWithLanguage: true,
            shareTranslationWithLanguage: true,
            shareResearchWithAi: true,
            sharePersonalOsWithAi: false,
            updatedAt: new Date().toISOString(),
          },
          counts: {
            openTasks: 0,
            activeReminders: 0,
            upcomingEvents: 0,
            researchReports: 0,
            knowledgeLinks: 0,
            books: publicBooks.length,
          },
          recentHistory: [],
          mediaState: null,
          activeAiTask: null,
          observatory: {
            library: {
              totalBooks: publicBooks.length,
              latestBook: sampleBook
                ? {
                    id: String(sampleBook.id),
                    title: String(sampleBook.title || ''),
                    author: String(sampleBook.author || ''),
                    category: String(sampleBook.category || ''),
                  }
                : null,
            },
            ai: {
              ...oneCoreSummary,
              recentTasks: [],
            },
            language: {
              totalCards: Array.isArray(deps.store?.vocab) ? deps.store.vocab.length : 0,
              dueCards: 0,
            },
            translation: {
              latestTitle: null,
              latestTimestamp: null,
            },
          },
        },
      });
    }

    const bucket = core.getBucket(user.id);
    const visibleBooksList = allBooks.filter((b: any) => canUserViewBook(b, user));
    const userVocab = Array.isArray(deps.store?.vocab)
      ? deps.store.vocab.filter((v: any) => !v?.userId || String(v.userId) === String(user.id))
      : [];
    const nowMs = Date.now();
    const dueCards = userVocab.filter((v: any) => {
      if (!v?.nextReviewAt) return false;
      const t = Date.parse(String(v.nextReviewAt));
      return Number.isFinite(t) && t <= nowMs;
    }).length;
    const latestHistoryBook = bucket.history.find((h) => h.module === 'library');
    const latestBookObj =
      (latestHistoryBook?.targetId
        ? visibleBooksList.find((b: any) => String(b.id) === String(latestHistoryBook.targetId))
        : null) || visibleBooksList[0] || null;
    const latestTranslationEvent = bucket.history.find((h) => h.module === 'interpreter') || null;

    return res.json({
      success: true,
      context: {
        authenticated: true,
        userId: user.id,
        memberNumber: user.memberNumber,
        consent: bucket.consent,
        counts: {
          openTasks: bucket.tasks.filter((t) => !t.completed).length,
          activeReminders: bucket.reminders.filter((r) => r.active).length,
          upcomingEvents: bucket.events.length,
          researchReports: bucket.researchReports.length,
          knowledgeLinks: bucket.knowledgeLinks.length,
          books: visibleBooksList.length,
        },
        recentHistory: bucket.history.slice(0, 12),
        mediaState: bucket.mediaState,
        activeAiTask: bucket.aiTasks[0] || null,
        observatory: {
          library: {
            totalBooks: visibleBooksList.length,
            latestBook: latestBookObj
              ? {
                  id: String(latestBookObj.id),
                  title: String(latestBookObj.title || ''),
                  author: String(latestBookObj.author || ''),
                  category: String(latestBookObj.category || ''),
                }
              : null,
          },
          ai: {
            ...oneCoreSummary,
            recentTasks: bucket.aiTasks.slice(0, 6),
          },
          language: {
            totalCards: userVocab.length,
            dueCards,
          },
          translation: {
            latestTitle: latestTranslationEvent ? latestTranslationEvent.title : null,
            latestTimestamp: latestTranslationEvent ? latestTranslationEvent.timestamp : null,
          },
        },
      },
    });
  });

  // 2. Authorized Cross-Module Data Sharing Consent
  app.patch('/api/unified/consent', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const consent = core.updateConsent(user.id, req.body || {});
    res.json({ success: true, consent });
  });

  // 3. Cross-Module Unified Search (privacy-isolated per user & 001/002 rules)
  app.get('/api/unified/search', (req, res) => {
    const started = performance.now();
    const rawQ = String(req.query?.q || '').trim();
    const limit = Math.min(40, Math.max(1, Number(req.query?.limit || 15) || 15));
    const user = deps.getSessionUser(req);
    const scopeId = user?.id ? String(user.id) : 'guest';

    if (!rawQ) {
      return res.json({ success: true, query: '', elapsedMs: 0, cached: false, results: [] });
    }

    const cached = core.getCachedSearch<any[]>(scopeId, `${rawQ}|${limit}`);
    if (cached) {
      const elapsedMs = Math.max(0.1, Math.round((performance.now() - started) * 10) / 10);
      core.recordPerf('unified.search', elapsedMs, true);
      return res.json({ success: true, query: rawQ, elapsedMs, cached: true, results: cached });
    }

    const q = rawQ.toLowerCase();
    const results: Array<{
      id: string;
      module: OneModuleId;
      type: string;
      title: string;
      subtitle?: string;
      snippet?: string;
      targetId?: string;
      timestamp?: string;
    }> = [];

    // Library books (strictly enforcing private upload visibility)
    const books = Array.isArray(deps.store?.books) ? deps.store.books : [];
    for (const b of books) {
      if (!canUserViewBook(b, user)) continue;
      const hay = `${b.title || ''} ${b.author || ''} ${b.description || ''} ${b.subjects || ''}`.toLowerCase();
      if (hay.includes(q)) {
        results.push({
          id: `book_${b.id}`,
          module: 'library',
          type: 'book',
          title: String(b.title || 'Untitled'),
          subtitle: String(b.author || b.category || ''),
          snippet: String(b.description || '').slice(0, 140),
          targetId: String(b.id),
        });
      }
      if (results.length >= limit * 2) break;
    }

    if (user?.id) {
      // User's own book annotations
      const annotations = Array.isArray(deps.store?.bookAnnotations) ? deps.store.bookAnnotations : [];
      for (const a of annotations) {
        if (String(a.userId || '') !== String(user.id)) continue;
        const hay = `${a.selectedText || ''} ${a.note || ''}`.toLowerCase();
        if (hay.includes(q)) {
          results.push({
            id: `ann_${a.id}`,
            module: 'library',
            type: 'annotation',
            title: String(a.selectedText || a.note || '').slice(0, 90),
            subtitle: String(a.note || '').slice(0, 100),
            targetId: String(a.bookId || ''),
            timestamp: a.createdAt,
          });
        }
      }

      // User's own unified bucket: Research reports, Tasks, Reminders, Events
      const bucket = core.getBucket(user.id);
      for (const rep of bucket.researchReports) {
        const hay = `${rep.title} ${rep.query} ${rep.summary}`.toLowerCase();
        if (hay.includes(q)) {
          results.push({
            id: rep.id,
            module: 'research',
            type: 'research',
            title: rep.title,
            subtitle: rep.query,
            snippet: rep.summary.slice(0, 140),
            targetId: rep.id,
            timestamp: rep.createdAt,
          });
        }
      }
      for (const t of bucket.tasks) {
        if (`${t.title} ${t.notes || ''}`.toLowerCase().includes(q)) {
          results.push({
            id: t.id,
            module: 'personal-os',
            type: 'task',
            title: t.title,
            subtitle: t.dueAt ? `Due ${t.dueAt}` : t.priority,
            snippet: t.notes,
            targetId: t.id,
            timestamp: t.updatedAt,
          });
        }
      }
      for (const r of bucket.reminders) {
        if (r.title.toLowerCase().includes(q)) {
          results.push({
            id: r.id,
            module: 'personal-os',
            type: 'reminder',
            title: r.title,
            subtitle: r.remindAt,
            targetId: r.id,
            timestamp: r.createdAt,
          });
        }
      }
      for (const ev of bucket.events) {
        if (`${ev.title} ${ev.location || ''} ${ev.notes || ''}`.toLowerCase().includes(q)) {
          results.push({
            id: ev.id,
            module: 'personal-os',
            type: 'event',
            title: ev.title,
            subtitle: ev.startAt,
            snippet: ev.location || ev.notes,
            targetId: ev.id,
            timestamp: ev.createdAt,
          });
        }
      }

      // Authenticated user's OWN accessible conversations (respects 001/002 privacy isolation via store.getConversationsForUser)
      if (typeof deps.store?.getConversationsForUser === 'function') {
        const allowedConvs = deps.store.getConversationsForUser(user.id) as Array<{ id: string; name?: string }>;
        const allowedIds = new Set(allowedConvs.map((c) => c.id));
        const convNameMap = new Map(allowedConvs.map((c) => [c.id, c.name || '']));
        const messages = Array.isArray(deps.store?.messages) ? deps.store.messages : [];
        let msgHits = 0;
        for (let i = messages.length - 1; i >= 0 && msgHits < 6; i--) {
          const m = messages[i];
          if (!m || !allowedIds.has(m.conversationId)) continue;
          const content = String(m.content || '');
          if (content.toLowerCase().includes(q)) {
            results.push({
              id: `msg_${m.id}`,
              module: 'chat',
              type: 'message',
              title: convNameMap.get(m.conversationId) || 'Message',
              snippet: content.slice(0, 140),
              targetId: String(m.conversationId),
              timestamp: m.timestamp || m.createdAt,
            });
            msgHits++;
          }
        }
      }
    }

    const finalResults = results.slice(0, limit);
    core.setCachedSearch(scopeId, `${rawQ}|${limit}`, finalResults);
    const elapsedMs = Math.max(0.1, Math.round((performance.now() - started) * 10) / 10);
    core.recordPerf('unified.search', elapsedMs, false);
    return res.json({ success: true, query: rawQ, elapsedMs, cached: false, results: finalResults });
  });

  // 4. Cached Unified Dictionary Lookup (with real timing & cache-hit reporting)
  app.post('/api/unified/dictionary/lookup', async (req, res) => {
    const started = performance.now();
    const word = String(req.body?.word || '').trim().slice(0, 100);
    const contextSentence = String(req.body?.contextSentence || '').trim().slice(0, 320);
    if (!word) {
      return res.status(400).json({ success: false, error: 'word is required' });
    }
    const key = normalizeDictKey(word, contextSentence);
    const hit = unifiedDictCache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      const elapsedMs = Math.max(0.1, Math.round((performance.now() - started) * 10) / 10);
      core.recordPerf('library.dict.server', elapsedMs, true);
      return res.json({ success: true, entry: hit.entry, cached: true, elapsedMs });
    }
    try {
      const entry = await lookupAuthoritativeDictionary(word, contextSentence || undefined);
      if (unifiedDictCache.size >= 1500) {
        const oldest = unifiedDictCache.keys().next().value;
        if (oldest !== undefined) unifiedDictCache.delete(oldest);
      }
      unifiedDictCache.set(key, { entry, expiresAt: Date.now() + DICT_CACHE_TTL_MS });
      const elapsedMs = Math.max(0.1, Math.round((performance.now() - started) * 10) / 10);
      core.recordPerf('library.dict.server', elapsedMs, false);
      return res.json({ success: true, entry, cached: false, elapsedMs });
    } catch (err: any) {
      return res.status(502).json({ success: false, error: err?.message || 'Dictionary lookup failed' });
    }
  });

  // 5. Personal OS: Tasks CRUD
  app.get('/api/unified/personal-os/tasks', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ success: true, tasks: core.listTasks(user.id) });
  });

  app.post('/api/unified/personal-os/tasks', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const title = String(req.body?.title || '').trim();
    if (!title) return res.status(400).json({ success: false, error: 'Task title is required' });
    const task = core.createTask(user.id, {
      title,
      notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
      dueAt: typeof req.body?.dueAt === 'string' ? req.body.dueAt : undefined,
      priority: req.body?.priority,
      sourceModule: VALID_MODULES.has(req.body?.sourceModule) ? req.body.sourceModule : 'personal-os',
    });
    res.status(201).json({ success: true, task });
  });

  app.patch('/api/unified/personal-os/tasks/:id', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const updated = core.updateTask(user.id, req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ success: false, error: 'Task not found' });
    res.json({ success: true, task: updated });
  });

  app.delete('/api/unified/personal-os/tasks/:id', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const removed = core.deleteTask(user.id, req.params.id);
    if (!removed) return res.status(404).json({ success: false, error: 'Task not found' });
    res.json({ success: true });
  });

  // 6. Personal OS: Reminders CRUD
  app.get('/api/unified/personal-os/reminders', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ success: true, reminders: core.listReminders(user.id) });
  });

  app.post('/api/unified/personal-os/reminders', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const title = String(req.body?.title || '').trim();
    const remindAt = String(req.body?.remindAt || '').trim();
    if (!title || !remindAt) {
      return res.status(400).json({ success: false, error: 'title and remindAt are required' });
    }
    const reminder = core.createReminder(user.id, { title, remindAt, repeat: req.body?.repeat });
    res.status(201).json({ success: true, reminder });
  });

  app.patch('/api/unified/personal-os/reminders/:id', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const updated = core.toggleReminder(user.id, req.params.id, Boolean(req.body?.active));
    if (!updated) return res.status(404).json({ success: false, error: 'Reminder not found' });
    res.json({ success: true, reminder: updated });
  });

  app.delete('/api/unified/personal-os/reminders/:id', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const removed = core.deleteReminder(user.id, req.params.id);
    if (!removed) return res.status(404).json({ success: false, error: 'Reminder not found' });
    res.json({ success: true });
  });

  // 7. Personal OS: Calendar Events CRUD
  app.get('/api/unified/personal-os/events', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ success: true, events: core.listEvents(user.id) });
  });

  app.post('/api/unified/personal-os/events', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const title = String(req.body?.title || '').trim();
    const startAt = String(req.body?.startAt || '').trim();
    if (!title || !startAt) {
      return res.status(400).json({ success: false, error: 'title and startAt are required' });
    }
    const event = core.createEvent(user.id, {
      title,
      startAt,
      endAt: typeof req.body?.endAt === 'string' ? req.body.endAt : undefined,
      location: typeof req.body?.location === 'string' ? req.body.location : undefined,
      notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
    });
    res.status(201).json({ success: true, event });
  });

  app.delete('/api/unified/personal-os/events/:id', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const removed = core.deleteEvent(user.id, req.params.id);
    if (!removed) return res.status(404).json({ success: false, error: 'Event not found' });
    res.json({ success: true });
  });

  // 8. Cross-Module History
  app.get('/api/unified/personal-os/history', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const limit = Number(req.query?.limit || 25) || 25;
    res.json({ success: true, history: core.listHistory(user.id, limit) });
  });

  app.post('/api/unified/personal-os/history', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const mod = VALID_MODULES.has(req.body?.module) ? (req.body.module as OneModuleId) : 'globe';
    const action = String(req.body?.action || 'visit').trim();
    const title = String(req.body?.title || '').trim();
    if (!title) return res.status(400).json({ success: false, error: 'title is required' });
    const item = core.addHistory(user.id, {
      module: mod,
      action,
      title,
      targetId: typeof req.body?.targetId === 'string' ? req.body.targetId : undefined,
    });
    res.status(201).json({ success: true, item });
  });

  // 9. Knowledge Links (Books <-> Vocab <-> Annotations <-> Research <-> Translation)
  app.get('/api/unified/knowledge-links', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const nodeId = typeof req.query?.nodeId === 'string' ? req.query.nodeId : undefined;
    res.json({ success: true, links: core.listKnowledgeLinks(user.id, nodeId) });
  });

  app.post('/api/unified/knowledge-links', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const { sourceType, sourceId, sourceLabel, targetType, targetId, targetLabel, relation, note } = req.body || {};
    if (!sourceType || !sourceId || !targetType || !targetId) {
      return res.status(400).json({ success: false, error: 'source and target fields are required' });
    }
    const link = core.addKnowledgeLink(user.id, {
      sourceType,
      sourceId: String(sourceId),
      sourceLabel: String(sourceLabel || sourceId),
      targetType,
      targetId: String(targetId),
      targetLabel: String(targetLabel || targetId),
      relation: relation || 'references',
      note: typeof note === 'string' ? note : undefined,
    });
    res.status(201).json({ success: true, link });
  });

  app.delete('/api/unified/knowledge-links/:id', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const removed = core.deleteKnowledgeLink(user.id, req.params.id);
    if (!removed) return res.status(404).json({ success: false, error: 'Knowledge link not found' });
    res.json({ success: true });
  });

  // 10. Research Studio: Safe Web Search, Source Verification, Extraction & Save to Library
  app.get('/api/unified/research/reports', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ success: true, reports: core.listResearchReports(user.id) });
  });

  app.post('/api/unified/research/extract-url', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const rawUrl = String(req.body?.url || '').trim();
    if (!rawUrl) return res.status(400).json({ success: false, error: 'url is required' });
    try {
      await assertSafePublicUrl(rawUrl);
    } catch {
      return res.status(400).json({ success: false, error: 'Only safe public HTTP(S) URLs are allowed' });
    }
    try {
      const page = await fetchAndExtract(rawUrl);
      return res.json({
        success: true,
        page: {
          url: page.url,
          title: page.title,
          author: page.author,
          readTime: page.readTime,
          wordCount: page.wordCount || 0,
          httpStatus: page.httpStatus || 200,
          content: String(page.content || '').slice(0, 12000),
        },
      });
    } catch (err: any) {
      return res.status(502).json({ success: false, error: err?.message || 'Failed to extract URL' });
    }
  });

  app.post('/api/unified/research/run', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const started = performance.now();
    const query = String(req.body?.query || '').trim().slice(0, 240);
    const urls: string[] = Array.isArray(req.body?.urls)
      ? req.body.urls.map((u: any) => String(u || '').trim()).filter(Boolean).slice(0, 4)
      : [];
    if (!query && urls.length === 0) {
      return res.status(400).json({ success: false, error: 'query or urls is required' });
    }

    // Validate any explicitly provided URLs first
    const safeUrls: string[] = [];
    for (const u of urls) {
      try {
        await assertSafePublicUrl(u);
        safeUrls.push(u);
      } catch {
        return res.status(400).json({ success: false, error: `Blocked unsafe URL: ${u.slice(0, 80)}` });
      }
    }

    const collectedSources: Array<ResearchSource & { excerpt?: string }> = [];

    // 1) Live web search when query is provided
    if (query) {
      try {
        const hits = await searchWeb(query, 6);
        for (const h of hits) {
          if (!h.url) continue;
          let domain = '';
          try {
            domain = new URL(h.url).hostname.replace(/^www\./, '');
          } catch {
            continue;
          }
          collectedSources.push({
            title: h.title || domain,
            url: h.url,
            snippet: h.snippet || '',
            domain,
            verified: false,
          });
        }
      } catch {
        // Proceed with direct URLs or local synthesis gracefully
      }
    }

    // 2) Add any explicitly submitted safe URLs
    for (const u of safeUrls) {
      if (!collectedSources.some((s) => s.url === u)) {
        const domain = new URL(u).hostname.replace(/^www\./, '');
        collectedSources.unshift({ title: domain, url: u, snippet: '', domain, verified: false });
      }
    }

    // 3) Verify & extract top 3 public sources concurrently
    const toVerify = collectedSources.slice(0, 3);
    await Promise.all(
      toVerify.map(async (src) => {
        try {
          await assertSafePublicUrl(src.url);
          const page = await fetchAndExtract(src.url);
          src.verified = true;
          src.httpStatus = page.httpStatus || 200;
          src.extractedChars = (page.content || '').length;
          if (page.title && page.title.length > 3) src.title = page.title;
          src.excerpt = String(page.content || '').slice(0, 1400);
          if (!src.snippet && src.excerpt) src.snippet = src.excerpt.slice(0, 220);
        } catch {
          src.verified = false;
        }
      }),
    );

    // 4) Structured report synthesis (Gemini Interactions API when configured, deterministic source synthesis fallback)
    const synthesized = await synthesizeResearchWithGemini(query || safeUrls[0], collectedSources);
    const verifiedCount = collectedSources.filter((s) => s.verified).length;
    const reportData = synthesized || {
      title: query || collectedSources[0]?.title || 'Research Brief',
      summary:
        collectedSources.length > 0
          ? `Collected ${collectedSources.length} web sources (${verifiedCount} verified and extracted) for "${query || safeUrls[0]}".`
          : `No external web sources were reachable for "${query || safeUrls[0]}".`,
      keyFindings: collectedSources
        .slice(0, 4)
        .map((s) => `${s.title} (${s.domain}): ${(s.snippet || s.excerpt || '').slice(0, 180)}`)
        .filter(Boolean),
      sections: collectedSources.slice(0, 3).map((s) => ({
        heading: `${s.title} (${s.domain})`,
        content: (s.excerpt || s.snippet || 'Source snippet unavailable.').slice(0, 1500),
      })),
    };

    const cleanSources: ResearchSource[] = collectedSources.map(({ excerpt: _ex, ...rest }) => rest);
    const user = deps.getSessionUser(req);
    const report = user?.id
      ? core.saveResearchReport(user.id, {
          query: query || safeUrls[0],
          title: reportData.title,
          summary: reportData.summary,
          keyFindings: reportData.keyFindings,
          sections: reportData.sections,
          sources: cleanSources,
        })
      : {
          id: `res_guest_${Date.now()}`,
          query: query || safeUrls[0],
          title: reportData.title,
          summary: reportData.summary,
          keyFindings: reportData.keyFindings,
          sections: reportData.sections,
          sources: cleanSources,
          createdAt: new Date().toISOString(),
        };

    if (user?.id) {
      core.addHistory(user.id, {
        module: 'research',
        action: 'research_report',
        title: report.title,
        targetId: report.id,
      });
    }

    const elapsedMs = Math.max(1, Math.round((performance.now() - started) * 10) / 10);
    core.recordPerf('research.run', elapsedMs, false);
    return res.json({ success: true, report, elapsedMs });
  });

  app.post('/api/unified/research/reports/:id/save-to-library', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const report = core.getResearchReport(user.id, req.params.id);
    if (!report) {
      return res.status(404).json({ success: false, error: 'Research report not found' });
    }

    const bookId = report.savedBookId || `research_${report.id}`;
    const chapters = [
      {
        id: `${bookId}_ch_0`,
        title: 'Executive Summary & Key Findings',
        content: [
          report.summary,
          '',
          ...report.keyFindings.map((f, i) => `${i + 1}. ${f}`),
        ].join('\n'),
      },
      ...report.sections.map((sec, idx) => ({
        id: `${bookId}_ch_${idx + 1}`,
        title: sec.heading,
        content: sec.content,
      })),
      {
        id: `${bookId}_ch_sources`,
        title: 'Verified Sources',
        content: report.sources
          .map((s, i) => `[${i + 1}] ${s.title}\n${s.url}\n${s.verified ? 'Verified' : 'Indexed'} — ${s.snippet}`)
          .join('\n\n'),
      },
    ];

    const newBook: any = {
      id: bookId,
      title: report.title,
      author: user.displayName || 'ONE Research',
      category: 'Academic',
      language: /[\u0600-\u06FF]/.test(report.title) ? 'Arabic' : /[\u4e00-\u9fa5]/.test(report.title) ? 'Chinese' : 'English',
      year: String(new Date().getFullYear()),
      source: 'ONE 书库',
      description: report.summary.slice(0, 400),
      readProgress: 0,
      chapters,
      formatType: 'text',
      origin: 'user_upload',
      ownerId: user.id,
      uploadedByUserId: user.id,
      subjects: `Research, ${report.query}`.slice(0, 120),
    };

    if (typeof deps.store?.addBook === 'function') {
      deps.store.addBook(newBook);
    }
    if (typeof deps.store?.addToBookShelf === 'function') {
      deps.store.addToBookShelf(user.id, bookId, 'want_to_read');
    }

    core.markResearchSavedToBook(user.id, report.id, bookId);
    const link = core.addKnowledgeLink(user.id, {
      sourceType: 'research',
      sourceId: report.id,
      sourceLabel: report.title,
      targetType: 'book',
      targetId: bookId,
      targetLabel: report.title,
      relation: 'saved_to',
    });
    core.addHistory(user.id, {
      module: 'library',
      action: 'saved_research',
      title: report.title,
      targetId: bookId,
    });
    core.invalidateSearchCacheForUser(user.id);

    return res.json({ success: true, bookId, link, report: core.getResearchReport(user.id, report.id) });
  });

  // 11. Media Cross-Page Persistent State
  app.get('/api/unified/media/state', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ success: true, state: core.getMediaState(user.id) });
  });

  app.post('/api/unified/media/state', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const { kind, itemId, title, artistOrChannel, positionSec, durationSec, subtitleLang } = req.body || {};
    if (!itemId || !title) {
      return res.status(400).json({ success: false, error: 'itemId and title are required' });
    }
    const state = core.saveMediaState(user.id, {
      kind: kind === 'video' ? 'video' : 'music',
      itemId: String(itemId),
      title: String(title),
      artistOrChannel: typeof artistOrChannel === 'string' ? artistOrChannel : undefined,
      positionSec: Number(positionSec) || 0,
      durationSec: Number(durationSec) || 0,
      subtitleLang:
        subtitleLang === 'zh' || subtitleLang === 'en' || subtitleLang === 'ar' || subtitleLang === 'off'
          ? subtitleLang
          : undefined,
    });
    res.json({ success: true, state });
  });

  // 12. AI Task Lifecycle Records (Planned -> Executing -> Verifying -> Succeeded/Failed)
  app.get('/api/unified/ai/tasks', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ success: true, tasks: core.listAiTasks(user.id) });
  });

  app.post('/api/unified/ai/tasks', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = requireAuth(req, res);
    if (!user) return;
    const { id, goal, model, status, steps, error } = req.body || {};
    if (!goal || !status) {
      return res.status(400).json({ success: false, error: 'goal and status are required' });
    }
    const record = core.upsertAiTask(user.id, {
      id: typeof id === 'string' ? id : undefined,
      goal: String(goal),
      model: String(model || 'gemini-helium'),
      status,
      steps: Array.isArray(steps) ? steps : [],
      error: typeof error === 'string' ? error : undefined,
    });
    res.json({ success: true, task: record });
  });

  // 13. Real Measured Performance Metrics
  app.post('/api/unified/perf', (req, res) => {
    const metric = String(req.body?.metric || '').trim();
    const durationMs = Number(req.body?.durationMs);
    if (!metric || !Number.isFinite(durationMs)) {
      return res.status(400).json({ success: false, error: 'metric and durationMs are required' });
    }
    core.recordPerf(metric, durationMs, Boolean(req.body?.cached));
    res.json({ success: true });
  });

  app.get('/api/unified/perf', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ success: true, summary: core.getPerfSummary() });
  });
}
