/**
 * ONE LANGUAGE INTELLIGENCE · AI 中心工具登记（C 路）
 *
 * 向 toolRegistry 登记 7 个服务端工具（补齐审计差距：AI 中心对语言学习
 * 此前只有打开/切换类工具，无学习记录查询、复习安排、写作分析、语法讲解、
 * 长期学习任务等深度工具）：
 *   language_learning_status（read）/ language_arrange_review（write）/
 *   language_analyze_writing（write）/ language_explain_grammar（read）/
 *   language_create_study_task（write）/ language_progress_report（read）/
 *   language_from_book（write）
 *
 * 登记方式与图书馆工具（server/libraryIntel/tools.ts）完全同款：
 * - sideEffect 分级：只读=read；写自己数据的=write；均为本人学习数据内读写，
 *   不走确认门（与 create_file / recall_or_save_memory 同规矩）。
 * - 开关 ONE_LANGUAGE_INTEL 默认关（db.ts isLanguageIntelEnabled，env=1 才开）：
 *   关时 execute 直接回 disabled，工具清单侧由协调人在 listTextAgentTools 里过滤。
 * - 工具上下文 ctx.userId = authUserId；无登录一律拒绝，不走 guest 共享。
 *
 * 协调人接线（最小侵入，共 3 处，细节见 WIRING.md）：
 * 1) server/ai/toolRegistry.ts：import { LANGUAGE_INTEL_TOOL_DEFS } 并展开进
 *    TEXT_ONLY_TOOL_DEFS（必须在 textOnlyToolMap 构建前）。
 * 2) server/ai/toolExecutor.ts：handlers 里加 7 个条目，统一转发
 *    executeLanguageIntelTool(name, args, ctx)（ctx.userId 取 ctx.authUserId）。
 * 3) server/ai/reasoningEngine.ts：TEXT_AGENT_TOOL_NAMES 追加
 *    LANGUAGE_INTEL_TOOL_NAMES，并在 listTextAgentTools 里按
 *    isLanguageIntelEnabled() 过滤（关时清单与改动前一致）。
 *
 * language_create_study_task 走现有 ONE Agent Runtime（taskQueue.enqueue，
 * kind='custom' + payload.languageIntel='study_task'），不建第二套任务系统；
 * Runtime 未接线（deps.enqueueTask 缺省）时降级写 lang_daily_task，
 * 并在结果里如实说明降级，不假装已建长期任务。
 */
import type { ToolDef } from '../ai/toolRegistry.ts';
import { isLanguageIntelEnabled } from './db.ts';
import type { BookPracticePack, LangResult } from './libraryBridge.ts';

/* ------------------------------------------------------------------ */
/* 结构接口（与 A/B 路工厂产物对齐；命名若有出入只改 index.ts 接线）    */
/* ------------------------------------------------------------------ */

export interface LanguageToolsProfile {
  getProfile: (userId: string, lang: string) => Promise<unknown> | unknown;
  listEvents?: (userId: string, lang: string, limit?: number) => Promise<unknown> | unknown;
}

export interface LanguageToolsLearningPath {
  getTodayTasks: (userId: string, lang: string) => Promise<unknown> | unknown;
  createDailyTask?: (input: {
    userId: string;
    lang: string;
    kind: string;
    title: string;
    payload?: Record<string, unknown>;
  }) => Promise<unknown> | unknown;
}

export interface LanguageToolsVocabulary {
  listDue: (userId: string, lang: string, limit?: number) => Promise<unknown> | unknown;
}

export interface LanguageToolsWriting {
  checkWriting: (input: {
    userId: string;
    lang: string;
    text: string;
    kind?: string;
  }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
}

export interface LanguageToolsGrammar {
  explainTopic: (input: {
    userId: string;
    lang: string;
    topic: string;
  }) => Promise<LangResult<Record<string, unknown>>> | LangResult<Record<string, unknown>>;
}

export interface LanguageToolsAssessment {
  getOverview: (userId: string, lang: string) => Promise<unknown> | unknown;
  progressReport?: (userId: string, lang: string, days?: number) => Promise<unknown> | unknown;
}

export interface LanguageToolsBridge {
  generateFromBook: (
    userId: string,
    documentId: string,
    lang: string,
    opts?: { chapterId?: string },
  ) => Promise<LangResult<BookPracticePack>>;
}

/** Agent Runtime 入队接口（index.ts 接 taskQueue.enqueue；缺省走降级） */
export type EnqueueStudyTaskFn = (input: {
  userId: string;
  title: string;
  prompt: string;
  payload?: Record<string, unknown>;
  runAfter?: number;
}) => { id: string } | Promise<{ id: string }>;

export interface LanguageIntelToolsDeps {
  profile: LanguageToolsProfile;
  learningPath: LanguageToolsLearningPath;
  vocabulary: LanguageToolsVocabulary;
  writing: LanguageToolsWriting;
  grammar: LanguageToolsGrammar;
  assessment: LanguageToolsAssessment;
  libraryBridge: LanguageToolsBridge;
  enqueueTask?: EnqueueStudyTaskFn;
}

export interface LanguageToolContext {
  /** 登录用户 id（store user.id）；缺失即拒绝，不提供 guest 兜底 */
  userId?: string;
  lang?: string;
}

export const LANGUAGE_INTEL_TOOL_NAMES = [
  'language_learning_status',
  'language_arrange_review',
  'language_analyze_writing',
  'language_explain_grammar',
  'language_create_study_task',
  'language_progress_report',
  'language_from_book',
] as const;

export type LanguageIntelToolName = (typeof LANGUAGE_INTEL_TOOL_NAMES)[number];

export function isLanguageIntelToolName(name: string): name is LanguageIntelToolName {
  return (LANGUAGE_INTEL_TOOL_NAMES as readonly string[]).includes(name);
}

const LANG_PROP = {
  type: 'string',
  description: '目标语言代码，如 ar（阿拉伯语）/ en（英语）；不填默认 ar',
} as const;

export const LANGUAGE_INTEL_TOOL_DEFS: ToolDef[] = [
  {
    name: 'language_learning_status',
    description:
      '查用户当前语言学习状态：学习档案（内部分级 A1-C1、七项技能分、薄弱点）、今日任务、今日待复习生词数量。只读。用户问「我学到哪了/今天学什么/要复习什么」时用这个。',
    paramsSchema: {
      type: 'object',
      properties: { lang: LANG_PROP },
      required: [],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 10000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'language_arrange_review',
    description:
      '给用户安排一次词汇复习：拉出今日到期生词，生成一条今日复习任务。会往他的学习计划里写一条任务。用户说「帮我安排复习/今天复习一下单词」时用这个。',
    paramsSchema: {
      type: 'object',
      properties: {
        lang: LANG_PROP,
        limit: { type: 'number', description: '本次复习词数上限，默认 20，最多 50' },
      },
      required: [],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 10000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'language_analyze_writing',
    description:
      '分析用户写的一段外语文字：拼写/语法/词汇/结构/自然度分项检查，指出错误原因并给出修改版与理由，原文与修改版双存。写作导师只引导改错，不替用户写完整篇作业。',
    paramsSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要分析的外语文字' },
        lang: LANG_PROP,
        kind: { type: 'string', description: '可选：写作类型，如 sentence/paragraph/diary/email/academic' },
      },
      required: ['text'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 45000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'language_explain_grammar',
    description:
      '讲解一个语法点：结构化讲解 + 例句 + 常见错误，阿拉伯语会区分现代标准阿拉伯语与方言。只读。用户问「这个语法怎么回事/为什么这么说」时用这个。',
    paramsSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: '要讲的语法点，如「阿拉伯语名词句」或用户原句里的语法问题' },
        lang: LANG_PROP,
      },
      required: ['topic'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 30000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'language_create_study_task',
    description:
      '给用户创建一个长期学习任务（走 ONE Agent Runtime，可带提醒时间）：如「每天复习 20 个阿拉伯语单词，坚持一个月」。会创建后台任务。',
    paramsSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '任务标题，如「每日阿拉伯语单词复习」' },
        prompt: { type: 'string', description: '任务内容说明（给后台执行器看的完整指令）' },
        lang: LANG_PROP,
        runAfterISO: { type: 'string', description: '可选：首次执行/提醒时间 ISO 格式，如 2026-11-30T09:00:00+03:00' },
      },
      required: ['title', 'prompt'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 15000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'language_progress_report',
    description:
      '生成用户长期学习进步报告：七项技能分变化、评估历史、学习事件流水摘要。只读。用户问「我进步了吗/这段时间学得怎么样」时用这个。',
    paramsSchema: {
      type: 'object',
      properties: {
        lang: LANG_PROP,
        days: { type: 'number', description: '回看天数，默认 30，最多 365' },
      },
      required: [],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 15000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'language_from_book',
    description:
      '把用户图书馆里的一本书（或一章）转成语言练习：提取生词收藏、语法点、听力材料、口语题、阅读题与写作任务。会往他的词汇系统与听力中心写数据。需要先有文档 id（可用 search_library 找到）。',
    paramsSchema: {
      type: 'object',
      properties: {
        documentId: { type: 'string', description: '图书馆文档 id' },
        chapterId: { type: 'string', description: '可选：只针对这一章' },
        lang: LANG_PROP,
      },
      required: ['documentId'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 60000,
    quotaCost: 2,
    enabled: true,
    source: 'agent-orchestrator',
  },
];

function disabledResult(): Record<string, unknown> {
  return { ok: false, error: '语言智能功能还没开启（ONE_LANGUAGE_INTEL 开关未打开）。' };
}

function noUserResult(): Record<string, unknown> {
  return { ok: false, error: '需要先登录才能用语言学习工具。' };
}

const pickLang = (args: Record<string, unknown>, ctx: LanguageToolContext): string =>
  String(args.lang || ctx.lang || 'ar').trim().toLowerCase().slice(0, 10) || 'ar';

export function createLanguageIntelTools(deps: LanguageIntelToolsDeps) {
  const { profile, learningPath, vocabulary, writing, grammar, assessment, libraryBridge } = deps;

  async function learningStatus(
    args: Record<string, unknown>,
    ctx: LanguageToolContext,
  ): Promise<Record<string, unknown>> {
    const lang = pickLang(args, ctx);
    const [prof, tasks, due] = await Promise.all([
      profile.getProfile(ctx.userId!, lang),
      learningPath.getTodayTasks(ctx.userId!, lang),
      vocabulary.listDue(ctx.userId!, lang, 50),
    ]);
    const dueCount = Array.isArray(due) ? due.length : 0;
    const taskCount = Array.isArray(tasks) ? tasks.length : 0;
    return {
      ok: true,
      lang,
      profile: prof ?? null,
      todayTasks: tasks ?? [],
      dueWords: due ?? [],
      summary: prof
        ? `已查到 ${lang} 学习档案：今日任务 ${taskCount} 条，待复习生词 ${dueCount} 个。`
        : `还没有 ${lang} 学习档案，建议先做入学水平测试。今日任务 ${taskCount} 条，待复习生词 ${dueCount} 个。`,
    };
  }

  async function arrangeReview(
    args: Record<string, unknown>,
    ctx: LanguageToolContext,
  ): Promise<Record<string, unknown>> {
    const lang = pickLang(args, ctx);
    const limit = Math.max(1, Math.min(50, Number(args.limit) || 20));
    const due = await vocabulary.listDue(ctx.userId!, lang, limit);
    const words = Array.isArray(due) ? due : [];
    if (words.length === 0) {
      return { ok: true, dueWords: [], summary: '今天没有到期要复习的生词，不用安排复习任务。' };
    }
    let task: unknown = null;
    let persisted = false;
    if (learningPath.createDailyTask) {
      try {
        task = await learningPath.createDailyTask({
          userId: ctx.userId!,
          lang,
          kind: 'vocabulary_review',
          title: `复习 ${words.length} 个到期生词`,
          payload: { wordCount: words.length },
        });
        persisted = true;
      } catch {
        persisted = false;
      }
    }
    return {
      ok: true,
      dueWords: words,
      task,
      persisted,
      summary: persisted
        ? `已安排复习：${words.length} 个到期生词，今日任务已建好。`
        : `有 ${words.length} 个到期生词；今日任务接口这会儿没接通，先把词列给你直接复习。`,
    };
  }

  async function analyzeWriting(
    args: Record<string, unknown>,
    ctx: LanguageToolContext,
  ): Promise<Record<string, unknown>> {
    const text = String(args.text || '').trim();
    if (!text) return { ok: false, error: '要分析的文字不能为空。' };
    const lang = pickLang(args, ctx);
    const r = await writing.checkWriting({
      userId: ctx.userId!,
      lang,
      text,
      kind: String(args.kind || '').trim() || undefined,
    });
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, ...r.value };
  }

  async function explainGrammar(
    args: Record<string, unknown>,
    ctx: LanguageToolContext,
  ): Promise<Record<string, unknown>> {
    const topic = String(args.topic || '').trim();
    if (!topic) return { ok: false, error: '要讲的语法点不能为空。' };
    const lang = pickLang(args, ctx);
    const r = await grammar.explainTopic({ userId: ctx.userId!, lang, topic });
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, ...r.value };
  }

  async function createStudyTask(
    args: Record<string, unknown>,
    ctx: LanguageToolContext,
  ): Promise<Record<string, unknown>> {
    const title = String(args.title || '').trim().slice(0, 200);
    const prompt = String(args.prompt || '').trim();
    if (!title || !prompt) return { ok: false, error: '任务标题和内容都不能为空。' };
    const lang = pickLang(args, ctx);
    const runAfterRaw = String(args.runAfterISO || '').trim();
    const runAfterMs = runAfterRaw ? Date.parse(runAfterRaw) : NaN;

    // 首选：ONE Agent Runtime 长期任务（不建第二套）
    if (deps.enqueueTask) {
      try {
        const task = await deps.enqueueTask({
          userId: ctx.userId!,
          title,
          prompt,
          payload: { languageIntel: 'study_task', lang },
          runAfter: Number.isFinite(runAfterMs) ? runAfterMs : undefined,
        });
        return {
          ok: true,
          taskId: task.id,
          via: 'agent_runtime',
          summary: `长期学习任务「${title}」已建好（后台任务 ${task.id}）。`,
        };
      } catch (err) {
        return {
          ok: false,
          error: `建长期任务失败：${err instanceof Error ? err.message.slice(0, 300) : '未知错误'}`,
        };
      }
    }

    // 降级：Agent Runtime 未接线 → 写 lang_daily_task，并如实说明
    if (learningPath.createDailyTask) {
      try {
        const task = await learningPath.createDailyTask({
          userId: ctx.userId!,
          lang,
          kind: 'study_task',
          title,
          payload: { prompt, runAfterISO: runAfterRaw || undefined },
        });
        return {
          ok: true,
          task,
          via: 'daily_task_fallback',
          summary: `长期任务通道（Agent Runtime）这会儿没接通，已先把「${title}」记成今日学习任务；长期提醒还没生效，别当成已经建好了。`,
        };
      } catch (err) {
        return {
          ok: false,
          error: `建学习任务失败：${err instanceof Error ? err.message.slice(0, 300) : '未知错误'}`,
        };
      }
    }

    return { ok: false, error: '学习任务通道还没接通（Agent Runtime 与每日任务接口都不可用）。' };
  }

  async function progressReport(
    args: Record<string, unknown>,
    ctx: LanguageToolContext,
  ): Promise<Record<string, unknown>> {
    const lang = pickLang(args, ctx);
    const days = Math.max(1, Math.min(365, Number(args.days) || 30));
    const overview = await assessment.getOverview(ctx.userId!, lang);
    const report = assessment.progressReport
      ? await assessment.progressReport(ctx.userId!, lang, days)
      : null;
    const events = profile.listEvents
      ? await profile.listEvents(ctx.userId!, lang, 50)
      : null;
    return {
      ok: true,
      lang,
      days,
      overview: overview ?? null,
      report,
      recentEvents: events ?? [],
      summary: `已汇总最近 ${days} 天的 ${lang} 学习进步数据（技能总览 + 事件流水）。`,
    };
  }

  async function fromBook(
    args: Record<string, unknown>,
    ctx: LanguageToolContext,
  ): Promise<Record<string, unknown>> {
    const documentId = String(args.documentId || '').trim();
    if (!documentId) return { ok: false, error: '缺少文档 id。' };
    const lang = pickLang(args, ctx);
    const r = await libraryBridge.generateFromBook(ctx.userId!, documentId, lang, {
      chapterId: String(args.chapterId || '').trim() || undefined,
    });
    if (!r.ok) return { ok: false, error: r.error };
    return {
      ok: true,
      pack: r.value,
      summary: r.value.notice,
    };
  }

  /** 统一执行入口（toolExecutor 转发到这里；返回形状与现有工具一致：{ok, ...}）。 */
  async function executeLanguageIntelTool(
    name: string,
    args: Record<string, unknown>,
    ctx: LanguageToolContext,
  ): Promise<Record<string, unknown> | null> {
    if (!isLanguageIntelToolName(name)) return null;
    if (!isLanguageIntelEnabled()) return disabledResult();
    if (!ctx.userId) return noUserResult();
    try {
      switch (name) {
        case 'language_learning_status':
          return await learningStatus(args, ctx);
        case 'language_arrange_review':
          return await arrangeReview(args, ctx);
        case 'language_analyze_writing':
          return await analyzeWriting(args, ctx);
        case 'language_explain_grammar':
          return await explainGrammar(args, ctx);
        case 'language_create_study_task':
          return await createStudyTask(args, ctx);
        case 'language_progress_report':
          return await progressReport(args, ctx);
        case 'language_from_book':
          return await fromBook(args, ctx);
        default:
          return null;
      }
    } catch (err) {
      return {
        ok: false,
        error: `语言学习工具执行失败：${err instanceof Error ? err.message.slice(0, 300) : '未知错误'}`,
      };
    }
  }

  return { defs: LANGUAGE_INTEL_TOOL_DEFS, executeLanguageIntelTool };
}

export type LanguageIntelTools = ReturnType<typeof createLanguageIntelTools>;
