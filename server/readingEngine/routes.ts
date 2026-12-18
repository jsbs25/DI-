/**
 * ONE READING ENGINE · REST 路由（前缀 /api/reading-engine/*）
 *
 * 模式与 server/libraryIntel/routes.ts 一致：
 * - 开关 ONE_READING_ENGINE 关时全部 404 { error: 'disabled' }（零行为变化）；
 * - 2026-12-13 AI 完全开放：讲解/翻译/分析/问答/摘要/生词提取/出题/下一步
 *   对游客开放（guest:<ip> 每日 1000 次桶，私书仍 404 隔离，游客不写对话档案）；
 *   知识记忆与学习缺口是个人档案，仍须登录。写操作走 verifyMutationOrigin。
 */
import type { Express, Request, Response } from 'express';
import { guestTempUserId } from '../guestTemp.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import { checkUserQuota } from '../oneAi/quotaAndSecurity.ts';
import type { LibResult } from '../libraryIntel/readingAi.ts';
import type { ReadingEngineCore } from './core.ts';
import type { ReadingMemory } from './memory.ts';

export function isReadingEngineEnabled(): boolean {
  return isOneAiSwitchOn('ONE_READING_ENGINE');
}

export interface ReadingEngineRoutesDeps {
  getSessionUser: (req: Request) => { id: string } | null | undefined;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
  core: ReadingEngineCore;
  memory: ReadingMemory;
}

export function registerReadingEngineRoutes(app: Express, deps: ReadingEngineRoutesDeps): void {
  const { core, memory } = deps;

  const guardEnabled = (_req: Request, res: Response): boolean => {
    if (!isReadingEngineEnabled()) {
      res.status(404).json({ error: 'disabled' });
      return false;
    }
    return true;
  };

  const requireUser = (req: Request, _res: Response): { id: string } | null => {
    // 2026-12-18 功能全开放：游客用临时科目隔离个人档案，不再要求登录；
    // 无合法游客 ID 时用 IP 科目兜底（只影响本人临时数据，不串正式账号）。
    const user = deps.getSessionUser(req);
    if (user) return user;
    return { id: guestTempUserId(req) || `guest:${req.ip || 'unknown'}` };
  };

  // 游客或登录用户：AI 生成类接口免登录，游客走每日 1000 次桶防刷。
  const requireGuestOrUser = (req: Request, res: Response): { id: string } | null => {
    const user = deps.getSessionUser(req);
    if (user) return user;
    const ip = req.ip || 'unknown';
    const quota = checkUserQuota(null, ip);
    if (!quota.allowed) {
      res.status(429).json({ success: false, error: quota.reason || '今天 AI 使用次数已用完，明天再来。' });
      return null;
    }
    return { id: `guest:${ip}` };
  };

  const checkOrigin = (req: Request, res: Response): boolean => {
    if (deps.verifyMutationOrigin) return deps.verifyMutationOrigin(req, res);
    return true;
  };

  const sendResult = <T>(res: Response, r: LibResult<T>, okStatus = 200): void => {
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error, code: r.code });
      return;
    }
    res.status(okStatus).json({ success: true, ...(r.value as Record<string, unknown>) });
  };

  const body = (req: Request): Record<string, unknown> =>
    (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

  const str = (v: unknown, max = 2000): string => String(v ?? '').trim().slice(0, max);

  const positionOf = (b: Record<string, unknown>) => {
    const p = (b.position && typeof b.position === 'object' ? b.position : {}) as Record<string, unknown>;
    return {
      chapterId: str(p.chapterId, 100) || str(b.chapterId, 100) || undefined,
      chapterIndex: typeof p.chapterIndex === 'number' ? p.chapterIndex : undefined,
      page: typeof p.page === 'number' ? p.page : typeof b.page === 'number' ? (b.page as number) : undefined,
      percent: typeof p.percent === 'number' ? p.percent : undefined,
      locator:
        p.locator && typeof p.locator === 'object'
          ? (p.locator as Record<string, unknown>)
          : b.locator && typeof b.locator === 'object'
            ? (b.locator as Record<string, unknown>)
            : undefined,
    };
  };

  /* ---------------- 状态（前端据此决定是否启用新菜单） ---------------- */

  app.get('/api/reading-engine/status', (_req, res) => {
    res.json({ success: true, enabled: isReadingEngineEnabled() });
  });

  /* ---------------- §3A 讲解 ---------------- */

  app.post('/api/reading-engine/documents/:id/explain', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = await core.explain(user.id, String(req.params.id || ''), {
      selection: str(b.selection, 4000),
      mode: str(b.mode, 30) || undefined,
      position: positionOf(b),
      lang: str(b.lang, 10) || undefined,
    });
    sendResult(res, r);
  });

  /* ---------------- §3B 翻译 ---------------- */

  app.post('/api/reading-engine/translate', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = await core.translate(user.id, {
      text: str(b.text, 4000),
      level: str(b.level, 20) || undefined,
      targetLang: str(b.targetLang, 10) || undefined,
      style: str(b.style, 20) || undefined,
      compare: b.compare === true,
      docId: str(b.docId, 100) || undefined,
      lang: str(b.lang, 10) || undefined,
    });
    sendResult(res, r);
  });

  /* ---------------- §3C 阿拉伯语分析 ---------------- */

  app.post('/api/reading-engine/arabic-analyze', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = await core.arabicAnalyze(user.id, {
      text: str(b.text, 2000),
      docId: str(b.docId, 100) || undefined,
      lang: str(b.lang, 10) || undefined,
    });
    sendResult(res, r);
  });

  /* ---------------- §3D 就书问答 ---------------- */

  app.post('/api/reading-engine/documents/:id/ask', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = await core.ask(user.id, String(req.params.id || ''), {
      question: str(b.question, 2000),
      selection: str(b.selection, 4000) || undefined,
      position: positionOf(b),
      lang: str(b.lang, 10) || undefined,
    });
    sendResult(res, r);
  });

  /* ---------------- §3E 摘要 ---------------- */

  app.post('/api/reading-engine/documents/:id/summarize', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = await core.summarize(user.id, String(req.params.id || ''), {
      scope: str(b.scope, 20) || undefined,
      selection: str(b.selection, 4000) || undefined,
      chapterId: str(b.chapterId, 100) || undefined,
      otherChapterId: str(b.otherChapterId, 100) || undefined,
      page: typeof b.page === 'number' ? b.page : undefined,
      lang: str(b.lang, 10) || undefined,
    });
    sendResult(res, r);
  });

  /* ---------------- §3F 生词 + §3G 学习 ---------------- */

  app.post('/api/reading-engine/documents/:id/vocab', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = await core.extractVocab(user.id, String(req.params.id || ''), {
      selection: str(b.selection, 4000) || undefined,
      chapterId: str(b.chapterId, 100) || undefined,
      lang: str(b.lang, 10) || undefined,
    });
    sendResult(res, r);
  });

  app.post('/api/reading-engine/documents/:id/learn/questions', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = await core.learnQuestions(user.id, String(req.params.id || ''), {
      chapterId: str(b.chapterId, 100) || undefined,
      difficulty: str(b.difficulty, 20) || undefined,
      lang: str(b.lang, 10) || undefined,
    });
    sendResult(res, r);
  });

  app.get('/api/reading-engine/learn/gaps', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const docId = str(req.query.docId, 100) || undefined;
    sendResult(res, core.gapAnalysis(user.id, docId));
  });

  app.get('/api/reading-engine/documents/:id/next-steps', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    const r = await core.nextSteps(user.id, String(req.params.id || ''), {
      lang: str(req.query.lang, 10) || undefined,
    });
    sendResult(res, r);
  });

  /* ---------------- §5 阅读知识记忆 ---------------- */

  app.post('/api/reading-engine/knowledge', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = memory.saveKnowledge(user.id, {
      sourceType: str(b.sourceType, 30) || undefined,
      title: str(b.title, 300),
      body: str(b.body, 8000),
      docId: str(b.docId, 100) || null,
      chapterId: str(b.chapterId, 100) || null,
      chunkId: str(b.chunkId, 100) || null,
      quote: str(b.quote, 2000),
      lang: str(b.lang, 10),
    });
    sendResult(res, r, 201);
  });

  app.get('/api/reading-engine/knowledge', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const limit = Number(req.query.limit);
    const offset = Number(req.query.offset);
    const r = memory.listKnowledge(user.id, {
      sourceType: str(req.query.sourceType, 30) || undefined,
      docId: str(req.query.docId, 100) || undefined,
      limit: Number.isFinite(limit) ? limit : undefined,
      offset: Number.isFinite(offset) ? offset : undefined,
    });
    res.json({ success: true, items: r.items, total: r.total });
  });

  app.post('/api/reading-engine/knowledge/:id/confirm', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    sendResult(res, memory.confirmKnowledge(user.id, String(req.params.id || '')));
  });

  app.delete('/api/reading-engine/knowledge/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    sendResult(res, memory.deleteKnowledge(user.id, String(req.params.id || '')));
  });

  app.get('/api/reading-engine/cross-book', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const r = await memory.searchAcrossBooks(user.id, str(req.query.concept, 200));
    sendResult(res, r);
  });
}
