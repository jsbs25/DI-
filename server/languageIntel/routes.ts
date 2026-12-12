/**
 * ONE LANGUAGE INTELLIGENCE · REST 路由（C 路）
 *
 * 前缀 /api/language-intel/*，模式与 server/libraryIntel/routes.ts 一致：
 * - 开关 ONE_LANGUAGE_INTEL 关时全部 404 { error: 'disabled' }（零行为变化）；
 * - 未登录 401（中文提示）——档案/保存类接口仍如此；AI 生成类接口 2026-12-11 起对游客开放
 *   （requireGuestOrUser：游客 guest:<ip> 科目 + 每日 1000 次桶，服务层不写档案）；
 * - 写操作走 deps.verifyMutationOrigin（与现有写接口一致）；
 * - 所有资源经 A/B 路服务层强制 user_id 隔离，越权一律 404（不泄露存在性）；
 * - 参数在路由层先校验（语言代码白名单、长度上限），错误文案一律中文；
 * - AI 生成类接口失败时由服务层降级或如实报错，路由不编造结果。
 *
 * 诚实边界（与 architecture.md 一致）：
 * - 内部分级 A1–C1 是学习参考分级，不是官方考试成绩；
 * - 发音比对是「识别匹配度」，不是音素级发音分；
 * - 写作导师引导改错，不替用户写完整篇作业；
 * - 阿拉伯语 MSA 与方言严格区分标注（由 grammar/teacher 服务层保证）。
 */
import type { Express, Request, Response } from 'express';
import { store, isBossUser } from '../store.ts';
import type { User } from '../../src/types/index.ts';
import { checkUserQuota } from '../oneAi/quotaAndSecurity.ts';
import { getLanguageDb, isLanguageIntelEnabled, listLibraryPracticePacks } from './db.ts';
import type { BookPracticePack, LangResult } from './libraryBridge.ts';

/* ------------------------------------------------------------------ */
/* 服务结构接口（与 A/B 路工厂产物对齐；命名若有出入只改 index.ts 接线） */
/* ------------------------------------------------------------------ */

export interface LanguageIntelServices {
  profile: {
    getProfile: (userId: string, lang: string) => Promise<unknown> | unknown;
    upsertProfile: (input: {
      userId: string;
      lang: string;
      nativeLang?: string;
      goal?: string;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
  };
  placement: {
    startPlacement: (input: {
      userId: string;
      lang: string;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
    submitPlacement: (input: {
      userId: string;
      lang: string;
      sessionId?: string;
      answers: Record<string, unknown>;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
  };
  learningPath: {
    generatePath: (input: {
      userId: string;
      lang: string;
      goal?: string;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
    getCurrentPath: (userId: string, lang: string) => Promise<unknown> | unknown;
    getTodayTasks: (userId: string, lang: string) => Promise<unknown> | unknown;
    completeTask: (input: {
      userId: string;
      taskId: string;
      result?: Record<string, unknown>;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
  };
  teacher: {
    explain: (input: {
      userId: string;
      lang: string;
      question: string;
      context?: string;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
  };
  speaking: {
    createReport: (input: {
      userId: string;
      lang: string;
      scenario?: string;
      transcript: unknown;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
  };
  pronunciation: {
    check: (input: {
      userId: string;
      lang: string;
      targetText: string;
      recognizedText: string;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
  };
  listening: {
    listMaterials: (userId: string, lang: string) => Promise<unknown> | unknown;
    generateMaterial: (input: {
      userId: string;
      lang: string;
      level?: string;
      kind?: string;
      topic?: string;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
    gradeDictation: (input: {
      userId: string;
      lang: string;
      materialId: string;
      dictation: unknown;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
  };
  reading: {
    generateMaterial: (input: {
      userId: string;
      lang: string;
      level?: string;
      topic?: string;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
    analyzeSelection: (input: {
      userId: string;
      lang: string;
      text: string;
      mode?: string;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
  };
  writing: {
    checkWriting: (input: {
      userId: string;
      lang: string;
      text: string;
      kind?: string;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
    listRecords: (userId: string, lang: string) => Promise<unknown> | unknown;
  };
  grammar: {
    listTopics: (lang: string) => Promise<unknown> | unknown;
    explainTopic: (input: {
      userId: string;
      lang: string;
      topic: string;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
    exercise: (input: {
      userId: string;
      lang: string;
      topicId?: string;
      action?: string;
      answers?: unknown;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
  };
  vocabulary: {
    saveWord: (
      userId: string,
      lang: string,
      word: string,
      opts?: { source?: string; context?: string; definition?: string; pronunciation?: string; example?: string },
    ) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
    listDue: (userId: string, lang: string, limit?: number) => Promise<unknown> | unknown;
    /** 全部卡片列表（旧闪卡改读服务端 SRS 后浏览模式用）；未接线时返回空数组 */
    listCards?: (userId: string, lang?: string, limit?: number) => Promise<unknown> | unknown;
    /** 删除一张卡；未接线时返回 false */
    deleteCard?: (userId: string, cardId: string) => Promise<boolean> | boolean;
    reviewCard: (input: {
      userId: string;
      cardId: string;
      quality: number;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
  };
  /** Round 1B：今日复习队列（生词 + 错题 FSRS 排期）；未接线时接口返回空队列 */
  review?: {
    todayQueue: (userId: string, lang?: string, limit?: number) => Promise<unknown> | unknown;
    counts: (userId: string, lang?: string) => Promise<unknown> | unknown;
    reviewError: (input: {
      userId: string;
      errorId: string;
      quality: number;
    }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
  };
  assessment: {
    getOverview: (userId: string, lang: string) => Promise<unknown> | unknown;
  };
  libraryBridge: {
    generateFromBook: (
      userId: string,
      documentId: string,
      lang: string,
      opts?: { chapterId?: string },
    ) => Promise<LangResult<BookPracticePack>>;
    generateFromText: (
      userId: string,
      documentId: string,
      title: string,
      lang: string,
      content: string,
      chapterId?: string | null,
      chapterTitle?: string,
    ) => Promise<LangResult<BookPracticePack>>;
  };
}

export interface LanguageIntelRoutesDeps {
  getSessionUser: (req: Request) => { id: string } | null | undefined;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
  services: LanguageIntelServices;
}

/** 语言中心现有 6 种语言（languageCoach LANGUAGE_CATALOG 同口径） */
const SUPPORTED_LANGS = ['ar', 'en', 'ja', 'fr', 'es', 'ko'];
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1'];

export function registerLanguageIntelRoutes(app: Express, deps: LanguageIntelRoutesDeps): void {
  const { services } = deps;

  const guardEnabled = (_req: Request, res: Response): boolean => {
    if (!isLanguageIntelEnabled()) {
      res.status(404).json({ error: 'disabled' });
      return false;
    }
    return true;
  };

  const requireUser = (req: Request, res: Response): { id: string } | null => {
    const user = deps.getSessionUser(req);
    if (!user) {
      res.status(401).json({ success: false, error: '请先登录。' });
      return null;
    }
    return user;
  };

  // 2026-12-11 AI 全开放：AI 生成类接口对游客开放（免费、免登录）。
  // 登录用户用真实账号；游客用 guest:<ip> 作科目，服务层按 guest: 前缀不写档案；
  // 游客走 checkUserQuota(null, ip) 每日 1000 次桶防刷，超限 429。
  const requireGuestOrUser = (req: Request, res: Response): { id: string } | null => {
    const user = deps.getSessionUser(req);
    if (user) return user;
    const ip = req.ip || '';
    if (!checkUserQuota(null, ip)) {
      res.status(429).json({ success: false, error: '今天 AI 使用次数已用完，明天再来。' });
      return null;
    }
    return { id: `guest:${ip}` };
  };

  const checkOrigin = (req: Request, res: Response): boolean => {
    if (deps.verifyMutationOrigin) return deps.verifyMutationOrigin(req, res);
    return true;
  };

  const sendResult = <T>(res: Response, r: LangResult<T>, okStatus = 200): void => {
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error, code: r.code });
      return;
    }
    res.status(okStatus).json({ success: true, ...(r.value as Record<string, unknown>) });
  };

  const body = (req: Request): Record<string, unknown> =>
    (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

  const str = (v: unknown, max = 2000): string => String(v ?? '').trim().slice(0, max);

  /** 语言参数：缺省 ar；不在白名单 → 400 中文提示（返回 null 表示已响应） */
  const pickLang = (raw: unknown, res: Response): string | null => {
    const lang = str(raw, 10).toLowerCase() || 'ar';
    if (!SUPPORTED_LANGS.includes(lang)) {
      res.status(400).json({
        success: false,
        error: `暂不支持这种语言（${lang}）。目前支持：阿拉伯语、英语、日语、法语、西班牙语、韩语。`,
      });
      return null;
    }
    return lang;
  };

  const pickLevel = (raw: unknown): string | undefined => {
    const level = str(raw, 10).toUpperCase();
    return LEVELS.includes(level) ? level : undefined;
  };

  const badRequest = (res: Response, error: string): void => {
    res.status(400).json({ success: false, error });
  };

  const serverError = (res: Response, err: unknown, label: string): void => {
    res.status(500).json({
      success: false,
      error: `${label}失败：${err instanceof Error ? err.message.slice(0, 300) : '未知错误'}`,
    });
  };

  /* ---------------- 状态与档案 ---------------- */

  app.get('/api/language-intel/status', (req, res) => {
    // 开关关时本路由不会被挂载（index.ts 直接 return），前端收到 404 即视为未开启；
    // 能走到这里说明开关已开。2026-12-11 起对游客开放（游客 1000 次/天桶防刷）。
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    res.json({ success: true, enabled: true, langs: SUPPORTED_LANGS });
  });

  app.get('/api/language-intel/profile', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const lang = pickLang(req.query.lang, res);
    if (!lang) return;
    try {
      const profile = await services.profile.getProfile(user.id, lang);
      res.json({ success: true, profile: profile ?? null });
    } catch (err) {
      serverError(res, err, '读取学习档案');
    }
  });

  app.put('/api/language-intel/profile', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang ?? b.targetLang, res);
    if (!lang) return;
    try {
      const r = await services.profile.upsertProfile({
        userId: user.id,
        lang,
        nativeLang: str(b.nativeLang, 10) || undefined,
        goal: str(b.goal, 500) || undefined,
      });
      sendResult(res, r);
    } catch (err) {
      serverError(res, err, '保存学习档案');
    }
  });

  /* ---------------- 入学测试与学习路线 ---------------- */

  app.post('/api/language-intel/placement/start', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const lang = pickLang(body(req).lang, res);
    if (!lang) return;
    try {
      sendResult(res, await services.placement.startPlacement({ userId: user.id, lang }), 201);
    } catch (err) {
      serverError(res, err, '生成入学测试');
    }
  });

  app.post('/api/language-intel/placement/submit', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    const answers = b.answers && typeof b.answers === 'object' ? (b.answers as Record<string, unknown>) : null;
    if (!answers) return badRequest(res, '缺少答题内容。');
    try {
      sendResult(
        res,
        await services.placement.submitPlacement({
          userId: user.id,
          lang,
          sessionId: str(b.sessionId ?? b.paperId, 100) || undefined,
          answers,
        }),
      );
    } catch (err) {
      serverError(res, err, '批改入学测试');
    }
  });

  app.post('/api/language-intel/path/generate', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    try {
      sendResult(
        res,
        await services.learningPath.generatePath({
          userId: user.id,
          lang,
          goal: str(b.goal, 500) || undefined,
        }),
        201,
      );
    } catch (err) {
      serverError(res, err, '生成学习路线');
    }
  });

  app.get('/api/language-intel/path', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const lang = pickLang(req.query.lang, res);
    if (!lang) return;
    try {
      const path = await services.learningPath.getCurrentPath(user.id, lang);
      res.json({ success: true, path: path ?? null });
    } catch (err) {
      serverError(res, err, '读取学习路线');
    }
  });

  app.get('/api/language-intel/tasks/today', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const lang = pickLang(req.query.lang, res);
    if (!lang) return;
    try {
      const tasks = await services.learningPath.getTodayTasks(user.id, lang);
      res.json({ success: true, tasks: tasks ?? [] });
    } catch (err) {
      serverError(res, err, '读取今日任务');
    }
  });

  app.post('/api/language-intel/tasks/:id/complete', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const taskId = String(req.params.id || '');
    if (!taskId) return badRequest(res, '缺少任务 id。');
    try {
      sendResult(
        res,
        await services.learningPath.completeTask({
          userId: user.id,
          taskId,
          result: b.result && typeof b.result === 'object' ? (b.result as Record<string, unknown>) : undefined,
        }),
      );
    } catch (err) {
      serverError(res, err, '完成任务');
    }
  });

  /* ---------------- AI 教师 / 口语 / 发音 ---------------- */

  app.post('/api/language-intel/teacher/explain', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    const question = str(b.question, 4000);
    if (!question) return badRequest(res, '问题不能为空。');
    try {
      sendResult(
        res,
        await services.teacher.explain({
          userId: user.id,
          lang,
          question,
          context: str(b.context, 4000) || undefined,
        }),
      );
    } catch (err) {
      serverError(res, err, 'AI 教师讲解');
    }
  });

  app.post('/api/language-intel/speaking/report', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    if (b.transcript === undefined || b.transcript === null) return badRequest(res, '缺少口语会话记录。');
    try {
      sendResult(
        res,
        await services.speaking.createReport({
          userId: user.id,
          lang,
          scenario: str(b.scenario, 200) || undefined,
          transcript: b.transcript,
        }),
        201,
      );
    } catch (err) {
      serverError(res, err, '生成口语报告');
    }
  });

  app.post('/api/language-intel/pronunciation/check', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    const targetText = str(b.targetText, 1000);
    const recognizedText = str(b.recognizedText, 1000);
    if (!targetText) return badRequest(res, '缺少目标句。');
    if (!recognizedText) return badRequest(res, '没听清你说的话，请再说一遍。');
    try {
      sendResult(
        res,
        await services.pronunciation.check({ userId: user.id, lang, targetText, recognizedText }),
      );
    } catch (err) {
      serverError(res, err, '发音比对');
    }
  });

  /* ---------------- 听力 ---------------- */

  app.get('/api/language-intel/listening/materials', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const lang = pickLang(req.query.lang, res);
    if (!lang) return;
    try {
      const materials = await services.listening.listMaterials(user.id, lang);
      res.json({ success: true, materials: materials ?? [] });
    } catch (err) {
      serverError(res, err, '读取听力材料');
    }
  });

  app.post('/api/language-intel/listening/generate', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    try {
      sendResult(
        res,
        await services.listening.generateMaterial({
          userId: user.id,
          lang,
          level: pickLevel(b.level),
          kind: str(b.kind, 40) || undefined,
          topic: str(b.topic, 300) || undefined,
        }),
        201,
      );
    } catch (err) {
      serverError(res, err, '生成听力材料');
    }
  });

  app.post('/api/language-intel/listening/dictation', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    const materialId = str(b.materialId, 100);
    if (!materialId) return badRequest(res, '缺少听力材料 id。');
    if (b.dictation === undefined || b.dictation === null) return badRequest(res, '缺少听写内容。');
    try {
      sendResult(
        res,
        await services.listening.gradeDictation({
          userId: user.id,
          lang,
          materialId,
          dictation: b.dictation,
        }),
      );
    } catch (err) {
      serverError(res, err, '听写评分');
    }
  });

  /* ---------------- 阅读 ---------------- */

  app.post('/api/language-intel/reading/generate', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    try {
      sendResult(
        res,
        await services.reading.generateMaterial({
          userId: user.id,
          lang,
          level: pickLevel(b.level),
          topic: str(b.topic, 300) || undefined,
        }),
        201,
      );
    } catch (err) {
      serverError(res, err, '生成阅读材料');
    }
  });

  app.post('/api/language-intel/reading/analyze', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    const text = str(b.text, 2000);
    if (!text) return badRequest(res, '所选文字不能为空。');
    try {
      sendResult(
        res,
        await services.reading.analyzeSelection({
          userId: user.id,
          lang,
          text,
          mode: str(b.mode, 20) || undefined,
        }),
      );
    } catch (err) {
      serverError(res, err, '选词分析');
    }
  });

  /* ---------------- 写作 ---------------- */

  app.post('/api/language-intel/writing/check', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    const text = str(b.text, 8000);
    if (!text) return badRequest(res, '要检查的文字不能为空。');
    try {
      sendResult(
        res,
        await services.writing.checkWriting({
          userId: user.id,
          lang,
          text,
          kind: str(b.kind, 40) || undefined,
        }),
      );
    } catch (err) {
      serverError(res, err, '写作检查');
    }
  });

  app.get('/api/language-intel/writing/records', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const lang = pickLang(req.query.lang, res);
    if (!lang) return;
    try {
      const records = await services.writing.listRecords(user.id, lang);
      res.json({ success: true, records: records ?? [] });
    } catch (err) {
      serverError(res, err, '读取写作记录');
    }
  });

  /* ---------------- 语法 ---------------- */

  app.get('/api/language-intel/grammar/topics', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    const lang = pickLang(req.query.lang, res);
    if (!lang) return;
    try {
      const topics = await services.grammar.listTopics(lang);
      res.json({ success: true, topics: topics ?? [] });
    } catch (err) {
      serverError(res, err, '读取语法主题');
    }
  });

  app.post('/api/language-intel/grammar/explain', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    const topic = str(b.topic, 500);
    if (!topic) return badRequest(res, '要讲的语法点不能为空。');
    try {
      sendResult(res, await services.grammar.explainTopic({ userId: user.id, lang, topic }));
    } catch (err) {
      serverError(res, err, '语法讲解');
    }
  });

  app.post('/api/language-intel/grammar/exercise', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    try {
      sendResult(
        res,
        await services.grammar.exercise({
          userId: user.id,
          lang,
          topicId: str(b.topicId, 100) || undefined,
          action: str(b.action, 40) || undefined,
          answers: b.answers,
        }),
      );
    } catch (err) {
      serverError(res, err, '语法练习');
    }
  });

  /* ---------------- 词汇 ---------------- */

  app.post('/api/language-intel/vocabulary/save', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    const word = str(b.word, 200);
    if (!word) return badRequest(res, '单词不能为空。');
    try {
      sendResult(
        res,
        await services.vocabulary.saveWord(user.id, lang, word, {
          source: str(b.source, 40) || undefined,
          context: str(b.context, 500) || undefined,
          definition: str(b.definition, 1000) || undefined,
          pronunciation: str(b.pronunciation, 200) || undefined,
          example: str(b.example, 500) || undefined,
        }),
        201,
      );
    } catch (err) {
      serverError(res, err, '收藏单词');
    }
  });

  app.get('/api/language-intel/vocabulary/list', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    // lang 可空（全部语言）；给了才校验
    const langRaw = str(req.query.lang, 10);
    const lang = langRaw ? pickLang(langRaw, res) : undefined;
    if (langRaw && !lang) return;
    const limit = Math.max(1, Math.min(300, Number(req.query.limit) || 200));
    try {
      const cards = services.vocabulary.listCards
        ? await services.vocabulary.listCards(user.id, lang ?? undefined, limit)
        : [];
      res.json({ success: true, cards: cards ?? [] });
    } catch (err) {
      serverError(res, err, '读取生词列表');
    }
  });

  app.get('/api/language-intel/vocabulary/due', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const lang = pickLang(req.query.lang, res);
    if (!lang) return;
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    try {
      const cards = await services.vocabulary.listDue(user.id, lang, limit);
      res.json({ success: true, cards: cards ?? [] });
    } catch (err) {
      serverError(res, err, '读取待复习生词');
    }
  });

  app.delete('/api/language-intel/vocabulary/:cardId', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const cardId = str(req.params.cardId, 100);
    if (!cardId) return badRequest(res, '缺少卡片 id。');
    try {
      const deleted = services.vocabulary.deleteCard
        ? await services.vocabulary.deleteCard(user.id, cardId)
        : false;
      if (!deleted) {
        res.status(404).json({ success: false, error: '这张卡不存在。' });
        return;
      }
      res.json({ success: true, deleted: true });
    } catch (err) {
      serverError(res, err, '删除生词卡');
    }
  });

  app.post('/api/language-intel/vocabulary/review', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const cardId = str(b.cardId, 100);
    if (!cardId) return badRequest(res, '缺少卡片 id。');
    const quality = Number(b.quality);
    if (!Number.isFinite(quality) || quality < 0 || quality > 5) {
      return badRequest(res, '评分无效（应为 0-5）。');
    }
    try {
      sendResult(res, await services.vocabulary.reviewCard({ userId: user.id, cardId, quality }));
    } catch (err) {
      serverError(res, err, '复习答题');
    }
  });

  /* ---------------- 今日复习队列（Round 1B：FSRS） ---------------- */

  app.get('/api/language-intel/review/today', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const langRaw = req.query.lang;
    const lang = langRaw ? pickLang(langRaw, res) : undefined;
    if (langRaw && !lang) return;
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
    try {
      const queue = services.review
        ? await services.review.todayQueue(user.id, lang ?? undefined, limit)
        : { ok: true, vocab: [], errors: [], counts: { vocabDue: 0, errorDue: 0, total: 0 } };
      res.json({ success: true, queue });
    } catch (err) {
      serverError(res, err, '读取今日复习队列');
    }
  });

  app.get('/api/language-intel/review/counts', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const langRaw = req.query.lang;
    const lang = langRaw ? pickLang(langRaw, res) : undefined;
    if (langRaw && !lang) return;
    try {
      const counts = services.review
        ? await services.review.counts(user.id, lang ?? undefined)
        : { ok: true, vocabDue: 0, errorDue: 0, total: 0 };
      res.json({ success: true, counts });
    } catch (err) {
      serverError(res, err, '读取今日复习计数');
    }
  });

  app.post('/api/language-intel/review/error', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const errorId = str(b.errorId, 100);
    if (!errorId) return badRequest(res, '缺少错题 id。');
    const quality = Number(b.quality);
    if (!Number.isFinite(quality) || quality < 0 || quality > 5) {
      return badRequest(res, '评分无效（应为 0-5）。');
    }
    if (!services.review) {
      res.status(501).json({ success: false, error: '错题复习未接线。' });
      return;
    }
    try {
      sendResult(res, await services.review.reviewError({ userId: user.id, errorId, quality }));
    } catch (err) {
      serverError(res, err, '复习错题');
    }
  });

  // Saved Library-derived study packs: always scoped to the authenticated learner.
  app.get('/api/language-intel/library-bridge/packs', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const langRaw = req.query.lang;
    const lang = langRaw ? pickLang(langRaw, res) : undefined;
    if (langRaw && !lang) return;
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    try {
      const packs = listLibraryPracticePacks(getLanguageDb(), user.id, lang, limit);
      res.json({ success: true, packs });
    } catch (err) {
      serverError(res, err, '读取图书馆学习包档案');
    }
  });

  /* ---------------- 评估与图书馆转化 ---------------- */

  app.get('/api/language-intel/assessment/overview', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    const lang = pickLang(req.query.lang, res);
    if (!lang) return;
    try {
      const overview = await services.assessment.getOverview(user.id, lang);
      res.json({ success: true, overview: overview ?? null });
    } catch (err) {
      serverError(res, err, '读取能力总览');
    }
  });

  app.get('/api/language-intel/library-bridge/packs', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const langRaw = req.query.lang;
    const lang = langRaw ? pickLang(langRaw, res) : undefined;
    if (langRaw && !lang) return;
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    try {
      const packs = listLibraryPracticePacks(getLanguageDb(), user.id, lang, limit);
      res.json({ success: true, packs });
    } catch (err) {
      serverError(res, err, '读取图书馆学习包档案');
    }
  });

  app.post('/api/language-intel/library-bridge/generate', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    const documentId = str(b.documentId, 100);
    if (!documentId) return badRequest(res, '缺少文档 id。');
    try {
      const r = await services.libraryBridge.generateFromBook(user.id, documentId, lang, {
        chapterId: str(b.chapterId, 100) || undefined,
      });
      sendResult(res, r.ok ? { ok: true, value: { pack: r.value } } : r, 201);
    } catch (err) {
      serverError(res, err, '图书馆转语言练习');
    }
  });

  // Existing Library store → Language Center. Source-book access is checked on
  // the server; the browser never submits arbitrary book text or ownership claims.
  app.post('/api/language-intel/library-bridge/generate-from-library-book', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const lang = pickLang(b.lang, res);
    if (!lang) return;
    const bookId = str(b.bookId, 160);
    if (!bookId) return badRequest(res, '缺少书籍 id。');
    const requestedChapterId = str(b.chapterId, 160) || undefined;

    const book = store.books.find((item) => item.id === bookId);
    if (!book || (book.ownerId && book.ownerId !== user.id && !isBossUser(user as User))) {
      return res.status(404).json({ success: false, error: '这本书不存在或你无权查看。' });
    }

    const chapters = Array.isArray(book.chapters) ? book.chapters : [];
    const selectedChapters = requestedChapterId
      ? chapters.filter((chapter) => chapter.id === requestedChapterId)
      : chapters;
    if (requestedChapterId && selectedChapters.length === 0) {
      return res.status(404).json({ success: false, error: '找不到指定章节。' });
    }
    const fullText = selectedChapters
      .map((chapter) => String(chapter.content || '').trim())
      .filter(Boolean)
      .join('\n')
      .slice(0, 72000);
    if (fullText.replace(/\s+/g, '').length < 80) {
      return res.status(422).json({
        success: false,
        code: 'BOOK_TEXT_UNAVAILABLE',
        error: '这本书目前没有足够的可提取正文；请先完成文字识别或导入可检索文本。',
      });
    }

    try {
      const chapterTitle = requestedChapterId
        ? selectedChapters[0]?.title || ''
        : chapters.length > 1 ? '全书精选内容' : chapters[0]?.title || '';
      const result = await services.libraryBridge.generateFromText(
        user.id,
        book.id,
        book.title,
        lang,
        fullText,
        requestedChapterId || null,
        chapterTitle,
      );
      if (!result.ok) {
        return res.status(result.status).json({ success: false, code: result.code, error: result.error });
      }
      return res.status(201).json({ success: true, pack: result.value });
    } catch (err) {
      serverError(res, err, '从图书馆生成语言练习');
    }
  });
;
}
