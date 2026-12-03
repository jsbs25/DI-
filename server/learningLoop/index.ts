/**
 * ONE LEARNING LOOP · 统一路由挂载 & 定时出卷后台调度器
 *
 * 路由前缀：/api/learning-loop/*
 * - GET  /api/learning-loop/summary              — 图书馆 + 语言中心 + 复习卷闭环总览
 * - POST /api/learning-loop/reading-event        — 图书馆阅读/高亮/笔记自动上报
 * - POST /api/learning-loop/send-word-to-language — 图书馆生词一键送入语言中心 FSRS 复习并留痕
 * - GET  /api/learning-loop/papers               — 获取全部复习卷列表
 * - GET  /api/learning-loop/papers/:id           — 获取单套复习卷详情
 * - POST /api/learning-loop/papers/generate      — 立即生成 1–3 套复习卷
 * - POST /api/learning-loop/papers/:id/submit    — 交卷自动批改并回流语言中心 FSRS + AI 记忆
 * - GET  /api/learning-loop/schedule             — 读取定时出卷计划
 * - PUT  /api/learning-loop/schedule             — 修改定时出卷计划（开关、频率、时段、每批套数）
 */
import type { Express, Request, Response } from 'express';
import { saveWord } from '../languageIntel/vocabulary.ts';
import {
  getLearningLoopDb,
  getQuizSchedule,
  getReviewPaper,
  listDueQuizSchedules,
  listReviewPapers,
  markScheduleRan,
  recordReadingEvent,
  upsertQuizSchedule,
  type ReadingEventKind,
  type ReviewCadence,
} from './db.ts';
import { getUserLearningSnapshot } from './context.ts';
import { generateReviewPaperBatch, submitAndGradeReviewPaper } from './quizEngine.ts';

export interface MountLearningLoopDeps {
  getSessionUser: (req: Request) => { id: string; username?: string; role?: string } | null | undefined;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
}

export function detectWordStudyLang(word: string, explicitLang?: string): string {
  const exp = String(explicitLang || '').trim().toLowerCase();
  if (['ar', 'en', 'zh', 'fr', 'es', 'de', 'ja', 'ko', 'ru', 'tr', 'ur', 'fa'].includes(exp)) {
    return exp;
  }
  const s = String(word || '');
  if (/[\u0600-\u06FF]/.test(s)) return 'ar';
  if (/[\u3040-\u30FF]/.test(s)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(s)) return 'ko';
  if (/[\u0400-\u04FF]/.test(s)) return 'ru';
  return 'en';
}

export function mountLearningLoop(app: Express, deps: MountLearningLoopDeps): { stopScheduler: () => void } {
  getLearningLoopDb();

  const requireUser = (req: Request, res: Response): { id: string; username?: string } | null => {
    const u = deps.getSessionUser(req);
    if (!u || !u.id) {
      res.status(401).json({ success: false, error: '请先登录后使用学习闭环功能。' });
      return null;
    }
    return u;
  };

  const checkOrigin = (req: Request, res: Response): boolean => {
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) {
      if (!res.headersSent) {
        res.status(403).json({ success: false, error: '请求来源校验失败。' });
      }
      return false;
    }
    return true;
  };

  app.get('/api/learning-loop/summary', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const snapshot = getUserLearningSnapshot(user.id);
      const schedule = getQuizSchedule(user.id);
      const papers = listReviewPapers(user.id, 18);
      res.json({
        success: true,
        snapshot,
        schedule,
        papers,
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : '读取学习闭环总览失败',
      });
    }
  });

  app.post('/api/learning-loop/reading-event', (req, res) => {
    const user = requireUser(req, res);
    if (!user || !checkOrigin(req, res)) return;
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    const bookTitle = String(b.bookTitle || '').trim();
    if (!bookTitle) {
      res.status(400).json({ success: false, error: '缺少书名。' });
      return;
    }
    const validKinds: ReadingEventKind[] = ['read', 'highlight', 'note', 'lookup', 'vocab_sent'];
    const eventKind: ReadingEventKind = validKinds.includes(b.eventKind) ? b.eventKind : 'read';
    try {
      const event = recordReadingEvent({
        userId: user.id,
        bookId: b.bookId ? String(b.bookId) : '',
        bookTitle,
        author: b.author ? String(b.author) : '',
        chapterTitle: b.chapterTitle ? String(b.chapterTitle) : '',
        pageNumber: b.pageNumber != null ? Number(b.pageNumber) : null,
        percent: b.percent != null ? Number(b.percent) : null,
        excerpt: b.excerpt ? String(b.excerpt) : '',
        note: b.note ? String(b.note) : '',
        word: b.word ? String(b.word) : '',
        targetLang: b.targetLang ? String(b.targetLang) : '',
        eventKind,
      });
      res.status(201).json({ success: true, event });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : '记录阅读轨迹失败',
      });
    }
  });

  app.post('/api/learning-loop/send-word-to-language', async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !checkOrigin(req, res)) return;
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    const word = String(b.word || '').trim().slice(0, 120);
    if (!word) {
      res.status(400).json({ success: false, error: '生词不能为空。' });
      return;
    }
    const targetLang = detectWordStudyLang(word, b.targetLang || b.lang);
    const bookTitle = String(b.bookTitle || '').trim().slice(0, 240);
    const chapterTitle = String(b.chapterTitle || '').trim().slice(0, 240);
    const excerpt = String(b.context || b.excerpt || '').trim().slice(0, 500);
    const contextSummary = [bookTitle ? `《${bookTitle}》` : '', chapterTitle, excerpt]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 500);

    try {
      const saved = await saveWord(user.id, targetLang, word, {
        context: contextSummary || undefined,
        definition: b.definition ? String(b.definition).trim().slice(0, 1000) : undefined,
        pronunciation: b.pronunciation ? String(b.pronunciation).trim().slice(0, 200) : undefined,
        example: b.example ? String(b.example).trim().slice(0, 500) : excerpt || undefined,
      });

      if (!saved.ok) {
        res.status(400).json({ success: false, error: saved.messageZh || '加入语言中心失败。' });
        return;
      }

      // Record cross-module reading event linking word -> Library book
      recordReadingEvent({
        userId: user.id,
        bookId: b.bookId ? String(b.bookId) : '',
        bookTitle: bookTitle || '图书馆阅读',
        chapterTitle,
        excerpt: excerpt || String(b.definition || ''),
        word,
        targetLang,
        eventKind: 'vocab_sent',
      });

      res.status(201).json({
        success: true,
        targetLang,
        existed: saved.existed,
        enriched: saved.enriched,
        card: saved.card,
        message: saved.existed
          ? `「${word}」已在语言中心生词本中，已关联本书语境。`
          : `已将「${word}」加入语言中心（FSRS 间隔复习已排期）。`,
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : '同步生词到语言中心失败',
      });
    }
  });

  app.get('/api/learning-loop/papers', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const limit = Math.max(1, Math.min(60, Number(req.query.limit) || 24));
    res.json({ success: true, papers: listReviewPapers(user.id, limit) });
  });

  app.get('/api/learning-loop/papers/:id', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const paper = getReviewPaper(user.id, String(req.params.id || ''));
    if (!paper) {
      res.status(404).json({ success: false, error: '复习卷不存在。' });
      return;
    }
    res.json({ success: true, paper });
  });

  app.post('/api/learning-loop/papers/generate', async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !checkOrigin(req, res)) return;
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    const count = Math.max(1, Math.min(3, Math.trunc(Number(b.count ?? b.paperCount) || 3)));
    const lang = b.lang === 'en' ? 'en' : 'zh';
    try {
      const result = await generateReviewPaperBatch(user.id, {
        paperCount: count,
        triggerKind: 'manual',
        lang,
        notify: true,
      });
      res.status(201).json({ success: true, ...result });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : '生成复习卷失败',
      });
    }
  });

  app.post('/api/learning-loop/papers/:id/submit', async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !checkOrigin(req, res)) return;
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    const answers = b.answers && typeof b.answers === 'object' ? b.answers : {};
    try {
      const result = await submitAndGradeReviewPaper(user.id, String(req.params.id || ''), answers);
      if (!result.ok) {
        res.status(404).json({ success: false, error: result.error });
        return;
      }
      res.json({
        success: true,
        paper: result.paper,
        syncedVocabCount: result.syncedVocabCount,
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : '提交批改失败',
      });
    }
  });

  app.get('/api/learning-loop/schedule', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    res.json({ success: true, schedule: getQuizSchedule(user.id) });
  });

  app.put('/api/learning-loop/schedule', (req, res) => {
    const user = requireUser(req, res);
    if (!user || !checkOrigin(req, res)) return;
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    try {
      const schedule = upsertQuizSchedule({
        userId: user.id,
        enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined,
        cadence: typeof b.cadence === 'string' ? (b.cadence as ReviewCadence) : undefined,
        hourOfDay: b.hourOfDay != null ? Number(b.hourOfDay) : undefined,
        papersPerBatch: b.papersPerBatch != null ? Number(b.papersPerBatch) : undefined,
      });
      res.json({ success: true, schedule });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : '更新定时出卷计划失败',
      });
    }
  });

  // Recurring background scheduler: checks due review paper schedules every 60s
  let tickBusy = false;
  const runDueReviewTick = async () => {
    if (tickBusy) return;
    tickBusy = true;
    try {
      const dueList = listDueQuizSchedules(Date.now(), 10);
      for (const sch of dueList) {
        try {
          // Advance schedule first so an exception never causes a retry storm
          markScheduleRan(sch.userId, sch, Date.now());
          const snap = getUserLearningSnapshot(sch.userId);
          // Only auto-send scheduled papers if user has real reading or vocabulary activity
          if (snap.recentBooks.length > 0 || snap.vocabStats.total > 0 || snap.recentErrors.length > 0) {
            await generateReviewPaperBatch(sch.userId, {
              paperCount: sch.papersPerBatch,
              triggerKind: 'scheduled',
              lang: 'zh',
              notify: true,
            });
          }
        } catch (err) {
          console.warn('[LearningLoop] scheduled quiz tick failed for user:', sch.userId, err instanceof Error ? err.message : err);
        }
      }
    } finally {
      tickBusy = false;
    }
  };

  const timer = setInterval(() => {
    void runDueReviewTick();
  }, 60_000);
  if (typeof timer === 'object' && timer && 'unref' in timer) {
    (timer as { unref: () => void }).unref();
  }

  return {
    stopScheduler: () => clearInterval(timer),
  };
}
