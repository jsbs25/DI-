/**
 * ONE LANGUAGE INTELLIGENCE · 统一挂载入口（C 路）
 *
 * mountLanguageIntel(app, deps)：开关 ONE_LANGUAGE_INTEL 默认关——关时直接
 * return，不打开 language.db、不注册任何路由，线上行为零变化（与图书馆
 * mountLibraryIntel 的差异：图书馆关时挂 404 兜底，本模块按任务约定不挂载；
 * 前端 /api/language-intel/status 收到 404 即视为未开启，见 WIRING.md）。
 * 开时：组装 A/B 路服务 + 图书馆桥 + 工具，并注册 REST 路由。
 *
 * A 路（db/profile/placement/teacher/speaking/pronunciation）是纯函数式：
 * 函数自带 db 单例（getLanguageDb 同步），返回裸数据或 `XxxOk | AiFail`
 * （AiFail = { ok:false, reason, messageZh }，见 aiJson.ts）。
 * 本文件做一层适配：把纯函数包装成 routes.ts 的服务结构接口，统一转
 * LangResult（{ok:true,value} | {ok:false,status,code,error}）。
 * B 路（learningPath/assessment/listening/reading/writing/grammar/vocabulary）
 * 同样按纯函数名动态加载 + 名字兜底；某个函数缺失时对应接口回 501
 * 「还没接通」，不中断整个挂载、不编造结果。B 路落盘后若函数名不同，
 * 只改本文件 pickFn 名单，不动 routes/tools/libraryBridge。
 *
 * 协调人接线（server.ts，Boss 授权合并时；细节见 WIRING.md）：
 *   import { mountLanguageIntel } from './server/languageIntel/index.ts';
 *   const langIntel = await mountLanguageIntel(app, { getSessionUser, verifyMutationOrigin });
 *   // 工具登记：见 tools.ts 文件头 3 处接线（toolRegistry/toolExecutor/reasoningEngine）
 *   // 挂载位置必须在 vite 中间件之前（沿用图书馆教训）。
 *
 * 凭据只在既有链路里，本文件不碰任何密钥；AI 调用全部走免费额度，付费 0。
 */
import type { Express, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { getLanguageDb, isLanguageIntelEnabled, upsertLibraryPracticePack } from './db.ts';
import type { ModelFn } from '../libraryIntel/readingAi.ts';
import { getProfile, updateProfile, logStudyEvent, listStudyEvents } from './profile.ts';
import { startPlacement, submitPlacement } from './placement.ts';
import { explainConcept } from './teacher.ts';
import { analyzeSpeakingSession, type SpeakingTurn } from './speaking.ts';
import { checkPronunciation } from './pronunciation.ts';
import {
  generatePath as bGeneratePath,
  getActivePath,
  getTodayTasks as bGetTodayTasks,
  completeTask as bCompleteTask,
} from './learningPath.ts';
import { getSkillOverview, getProgressReport } from './assessment.ts';
import {
  generateListeningMaterial,
  listMaterials as bListMaterials,
  saveListeningMaterial,
  scoreDictation,
} from './listening.ts';
import { generateReadingMaterial, analyzeSelection as bAnalyzeSelection } from './reading.ts';
import { checkWriting as bCheckWriting, listWritingRecords } from './writing.ts';
import {
  createLibraryBridge,
  type LangResult,
  type LibraryBridge,
} from './libraryBridge.ts';
import {
  createLanguageIntelTools,
  type EnqueueStudyTaskFn,
  type LanguageIntelTools,
} from './tools.ts';
import { registerLanguageIntelRoutes, type LanguageIntelServices } from './routes.ts';

export { isLanguageIntelEnabled } from './db.ts';
export type { LibraryBridge } from './libraryBridge.ts';
export type { LanguageIntelTools } from './tools.ts';
export { LANGUAGE_INTEL_TOOL_DEFS, LANGUAGE_INTEL_TOOL_NAMES } from './tools.ts';
export type { LanguageIntelServices } from './routes.ts';

export interface MountLanguageIntelDeps {
  getSessionUser: (req: Request) => { id: string } | null | undefined;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
  /** 覆盖模型调用（libraryBridge 用；测试注入 stub，缺省走 runUnifiedAiTurn） */
  runModel?: ModelFn;
  /** 覆盖图书馆 DB 连接（缺省动态接 libraryIntel getLibraryDb()） */
  libDb?: DatabaseSync;
  /** Agent Runtime 入队（缺省动态接 taskQueue.enqueue；传 null 表示禁用，走降级） */
  enqueueTask?: EnqueueStudyTaskFn | null;
}

export interface LanguageIntelHandles {
  isEnabled: boolean;
  services?: LanguageIntelServices;
  tools?: LanguageIntelTools;
}

/* ------------------------------------------------------------------ */
/* 适配工具：AiFail / 裸数据 → LangResult                               */
/* ------------------------------------------------------------------ */

type AiFailLike = { ok: false; reason?: string; messageZh?: string };

function isAiFail(v: unknown): v is AiFailLike {
  return Boolean(
    v && typeof v === 'object' && (v as { ok?: unknown }).ok === false,
  );
}

/** 把 A/B 路的 `Ok | AiFail` 或裸数据统一成 LangResult。 */
function toLangResult<T>(v: unknown): LangResult<T> {
  if (isAiFail(v)) {
    const reason = String(v.reason || '');
    const status = reason.includes('invalid') || reason.includes('input') ? 400 : 502;
    return {
      ok: false,
      status,
      code: reason || 'AI_UNAVAILABLE',
      error: String(v.messageZh || 'ONE AI 这会儿没能完成，请稍后再试。'),
    };
  }
  if (v && typeof v === 'object' && (v as { ok?: unknown }).ok === true) {
    const { ok: _ok, ...rest } = v as Record<string, unknown>;
    return { ok: true, value: rest as T };
  }
  return { ok: true, value: v as T };
}

function notWired<T>(what: string): LangResult<T> {
  return { ok: false, status: 501, code: 'NOT_WIRED', error: `${what}还没接通，请稍后再试。` };
}

/** 语法练习完整题目（含答案）服务端暂存：下发剥答案，批改按 setId 取回（沿用考试 livePapers 模式）。 */
const grammarExerciseSets = new Map<string, { userId: string; exercises: unknown[]; createdAt: number }>();

function pruneGrammarExerciseSets(): void {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [key, entry] of grammarExerciseSets) {
    if (entry.createdAt < cutoff) grammarExerciseSets.delete(key);
  }
  if (grammarExerciseSets.size > 500) {
    const keys = [...grammarExerciseSets.keys()];
    for (const key of keys.slice(0, grammarExerciseSets.size - 500)) grammarExerciseSets.delete(key);
  }
}

type AnyFn = (...args: never[]) => unknown;

/** 从动态模块里按名字兜底取函数（B 路落盘后命名若不同，改这里名单即可）。 */
function pickFn(mod: Record<string, unknown>, names: string[]): AnyFn | undefined {
  for (const name of names) {
    if (typeof mod[name] === 'function') return mod[name] as AnyFn;
  }
  return undefined;
}

async function loadModule(path: string): Promise<Record<string, unknown>> {
  try {
    return (await import(path)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/* ------------------------------------------------------------------ */
/* 默认依赖适配                                                         */
/* ------------------------------------------------------------------ */

/** 默认模型适配（libraryBridge 用）：runUnifiedAiTurn（免费优先，付费 0）。 */
async function defaultRunModel(): Promise<ModelFn> {
  const mod = await import('../ai/unifiedAiCore.ts');
  return async (req) => {
    const res = await mod.runUnifiedAiTurn({
      prompt: req.prompt,
      systemInstruction: req.systemInstruction,
      maxTokens: req.maxTokens,
      temperature: req.temperature,
      responseMimeType: req.responseMimeType,
      mode: req.mode || 'language',
      speed: req.speed || 'fast',
    });
    return { success: res.success, content: res.content, errorMessage: res.errorMessage };
  };
}

/** 默认图书馆 DB 适配：libraryIntel 的 getLibraryDb()（只读使用，不改图书馆模块）。 */
async function defaultLibDb(): Promise<DatabaseSync> {
  const mod = await import('../libraryIntel/db.ts');
  return mod.getLibraryDb();
}

/** 默认 Runtime 适配：taskQueue.enqueue（kind='custom' + payload 标记 study_task）。 */
async function defaultEnqueueTask(): Promise<EnqueueStudyTaskFn | undefined> {
  try {
    const mod = await import('../agentRuntime/taskQueue.ts');
    return (input) => {
      const task = mod.enqueue({
        userId: input.userId,
        title: input.title,
        prompt: input.prompt,
        kind: 'custom',
        payload: input.payload ?? undefined,
        runAfter: input.runAfter,
      });
      return { id: task.id };
    };
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ */
/* 服务组装                                                             */
/* ------------------------------------------------------------------ */

/**
 * 组装全部服务（不碰 Express；测试与协调人复用）。
 * 注意：调用方负责开关判断——本函数被调用即视为已启用。
 */
export async function createLanguageIntelServices(
  deps: Omit<MountLanguageIntelDeps, 'getSessionUser' | 'verifyMutationOrigin'>,
): Promise<Required<Pick<LanguageIntelHandles, 'services' | 'tools'>>> {
  const libDb = deps.libDb ?? (await defaultLibDb());
  const runModel = deps.runModel ?? (await defaultRunModel());
  const enqueueTask =
    deps.enqueueTask === null ? undefined : deps.enqueueTask ?? (await defaultEnqueueTask());

  /* ---------- A 路：纯函数 → 服务结构适配 ---------- */

  const profile: LanguageIntelServices['profile'] = {
    getProfile: (userId, lang) => getProfile(userId, lang),
    upsertProfile: (input) => {
      const updated = updateProfile(input.userId, input.lang, {
        nativeLang: input.nativeLang,
        goal: input.goal,
      });
      return { ok: true, value: { profile: updated } };
    },
  };

  const placement: LanguageIntelServices['placement'] = {
    startPlacement: async (input) => {
      const { paper } = await startPlacement(input.userId, input.lang);
      return { ok: true, value: { paper } };
    },
    submitPlacement: (input) => {
      const paperId = String(input.sessionId || '');
      if (!paperId) {
        return { ok: false, status: 400, code: 'PAPER_REQUIRED', error: '缺少试卷 id，请重新开始入学测试。' };
      }
      try {
        const answers: Record<string, string> = {};
        for (const [k, v] of Object.entries(input.answers || {})) answers[k] = String(v ?? '');
        const result = submitPlacement(input.userId, paperId, answers);
        return { ok: true, value: { result } };
      } catch (err) {
        return {
          ok: false,
          status: 409,
          code: 'PAPER_EXPIRED',
          error: err instanceof Error ? err.message : '试卷已过期，请重新开始入学测试。',
        };
      }
    },
  };

  const teacher: LanguageIntelServices['teacher'] = {
    explain: async (input) =>
      toLangResult(await explainConcept(input.userId, input.lang, input.question, {
        context: input.context,
      })),
  };

  const speaking: LanguageIntelServices['speaking'] = {
    createReport: async (input) =>
      toLangResult(
        await analyzeSpeakingSession(
          input.userId,
          input.lang,
          input.scenario || '自由对话',
          (Array.isArray(input.transcript) ? input.transcript : []) as SpeakingTurn[],
        ),
      ),
  };

  const pronunciation: LanguageIntelServices['pronunciation'] = {
    check: async (input) =>
      toLangResult(
        await checkPronunciation(input.userId, input.lang, input.targetText, input.recognizedText),
      ),
  };

  /* ---------- B 路：动态加载纯函数 + 名字兜底（缺失回 501） ---------- */

  const [grammarMod, vocabMod, reviewMod] = await Promise.all([
    loadModule('./grammar.ts'),
    loadModule('./vocabulary.ts'),
    loadModule('./reviewQueue.ts'),
  ]);

  const learningPath: LanguageIntelServices['learningPath'] = {
    generatePath: (input) =>
      toLangResult(bGeneratePath(input.userId, input.lang, input.goal || '')),
    getCurrentPath: (userId, lang) => getActivePath(userId, lang),
    getTodayTasks: (userId, lang) => bGetTodayTasks(userId, lang),
    completeTask: (input) => {
      try {
        const task = bCompleteTask(input.userId, input.taskId, input.result || {});
        return { ok: true, value: { task } };
      } catch (err) {
        return {
          ok: false,
          status: 404,
          code: 'TASK_NOT_FOUND',
          error: err instanceof Error ? err.message : '任务不存在或不属于当前账号。',
        };
      }
    },
  };

  const assessment: LanguageIntelServices['assessment'] = {
    getOverview: (userId, lang) => getSkillOverview(userId, lang),
  };

  const listening: LanguageIntelServices['listening'] = {
    listMaterials: (userId, lang) => bListMaterials(userId, lang),
    generateMaterial: async (input) =>
      toLangResult(
        await generateListeningMaterial(
          input.userId,
          input.lang,
          input.level || 'A2',
          input.kind || 'sentences',
        ),
      ),
    gradeDictation: async (input) => {
      // B 路 scoreDictation(userId, materialId, answers: string[])；
      // 前端 dictation 兼容三种形状：string[] / {answers: string[]} / 单个字符串
      const raw = input.dictation;
      const answers: string[] = Array.isArray(raw)
        ? raw.map((x) => String(x ?? ''))
        : raw && typeof raw === 'object' && Array.isArray((raw as { answers?: unknown }).answers)
          ? ((raw as { answers: unknown[] }).answers).map((x) => String(x ?? ''))
          : [String(raw ?? '')];
      return toLangResult(await scoreDictation(input.userId, input.materialId, answers));
    },
  };

  const reading: LanguageIntelServices['reading'] = {
    generateMaterial: async (input) =>
      toLangResult(
        await generateReadingMaterial(
          input.userId,
          input.lang,
          input.level || 'A2',
          input.topic || '日常生活',
        ),
      ),
    analyzeSelection: async (input) =>
      toLangResult(
        await bAnalyzeSelection(
          input.userId,
          input.lang,
          input.text,
          (input.mode === 'translate' || input.mode === 'grammar' ? input.mode : 'explain') as never,
        ),
      ),
  };

  const writing: LanguageIntelServices['writing'] = {
    // B 路签名：checkWriting(userId, lang, kind, text)（kind 在 text 之前）
    checkWriting: async (input) =>
      toLangResult(await bCheckWriting(input.userId, input.lang, input.kind || 'paragraph', input.text)),
    listRecords: (userId, lang) => listWritingRecords(userId, lang),
  };

  const grammar: LanguageIntelServices['grammar'] = {
    listTopics: async (lang) => {
      const fn = pickFn(grammarMod, ['listGrammarTopics', 'listTopics', 'getGrammarTopics']);
      return fn ? fn(lang as never) : [];
    },
    explainTopic: async (input) => {
      const fn = pickFn(grammarMod, ['explainGrammarTopic', 'explainTopic', 'explainGrammar']);
      if (!fn) return notWired('语法讲解');
      return toLangResult(await fn(input.userId as never, input.lang as never, input.topic as never));
    },
    exercise: async (input) => {
      const fn = pickFn(grammarMod, ['grammarExercise', 'generateGrammarExercise', 'exercise']);
      if (!fn) return notWired('语法练习');
      const act = String(input.action || '').trim().toLowerCase();
      const isGrade = act === 'grade' || act === 'submit' || act === 'check';
      if (isGrade) {
        // 批改：按 setId 从服务端暂存取回完整题目（含答案），不信任前端回传的题目
        const payload = (input.answers && typeof input.answers === 'object' ? input.answers : {}) as {
          setId?: string;
          exercises?: unknown[];
          answers?: Record<string, string>;
        };
        const stored = payload.setId ? grammarExerciseSets.get(payload.setId) : undefined;
        if (!stored || stored.userId !== input.userId) {
          return {
            ok: false,
            status: 404,
            code: 'EXERCISE_SET_EXPIRED',
            error: '这套练习已过期，请重新生成一套再作答。',
          };
        }
        grammarExerciseSets.delete(payload.setId as string);
        return toLangResult<Record<string, unknown>>(
          await fn(
            input.userId as never,
            input.lang as never,
            input.topicId as never,
            input.action as never,
            { exercises: stored.exercises, answers: payload.answers || {} } as never,
          ),
        );
      }
      // 生成：完整题目暂存服务端，下发前端前剥掉答案字段（防泄题）
      const result = toLangResult<Record<string, unknown>>(
        await fn(input.userId as never, input.lang as never, input.topicId as never, input.action as never, input.answers as never),
      );
      if (result.ok) {
        const value = result.value as { exercises?: Array<Record<string, unknown>> };
        if (Array.isArray(value.exercises)) {
          pruneGrammarExerciseSets();
          const setId = `gex_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
          grammarExerciseSets.set(setId, { userId: input.userId, exercises: value.exercises, createdAt: Date.now() });
          value.exercises = value.exercises.map((ex) => {
            const { answerIndex: _a, answerText: _b, acceptedAnswers: _c, explanationZh: _d, ...rest } = ex;
            return rest;
          });
          (value as Record<string, unknown>).setId = setId;
        }
      }
      return result;
    },
  };

  const vocabulary: LanguageIntelServices['vocabulary'] = {
    saveWord: async (userId, lang, word, opts) => {
      const fn = pickFn(vocabMod, ['saveWord', 'addWord', 'saveVocabWord']);
      if (!fn) return notWired('收藏单词');
      return toLangResult(await fn(userId as never, lang as never, word as never, opts as never));
    },
    listDue: async (userId, lang, limit) => {
      const fn = pickFn(vocabMod, ['listDueCards', 'listDue', 'getDueWords']);
      return fn ? fn(userId as never, lang as never, limit as never) : [];
    },
    listCards: async (userId, lang, limit) => {
      const fn = pickFn(vocabMod, ['listCards']);
      return fn ? fn(userId as never, lang as never, undefined as never, limit as never) : [];
    },
    deleteCard: async (userId, cardId) => {
      const fn = pickFn(vocabMod, ['deleteCard']);
      return fn ? Boolean(await fn(userId as never, cardId as never)) : false;
    },
    reviewCard: async (input) => {
      const fn = pickFn(vocabMod, ['reviewCard', 'reviewWord', 'gradeReview']);
      if (!fn) return notWired('复习答题');
      return toLangResult(await fn(input.userId as never, input.cardId as never, input.quality as never));
    },
  };

  // Round 1B：今日复习队列（生词 + 错题，FSRS 排期）
  const review: LanguageIntelServices['review'] = {
    todayQueue: async (userId, lang, limit) => {
      const fn = pickFn(reviewMod, ['getTodayReviewQueue']);
      return fn
        ? fn(userId as never, lang as never, limit as never)
        : { ok: true, vocab: [], errors: [], counts: { vocabDue: 0, errorDue: 0, total: 0 } };
    },
    counts: async (userId, lang) => {
      const fn = pickFn(reviewMod, ['todayReviewCounts']);
      return fn ? fn(userId as never, lang as never) : { ok: true, vocabDue: 0, errorDue: 0, total: 0 };
    },
    reviewError: async (input) => {
      const fn = pickFn(reviewMod, ['reviewErrorItem']);
      if (!fn) return notWired('复习错题');
      return toLangResult(await fn(input.userId as never, input.errorId as never, input.quality as never));
    },
  };

  /* ---------- 图书馆桥 + 工具 ---------- */

  // 第 4 批：listening.ts 已补 saveListeningMaterial，bridge 的听力材料真落库
  // （persisted 不再恒 false；落库失败时 bridge 仍如实注明）。
  const createDailyTaskFn: ((input: never) => Promise<unknown>) | undefined = undefined; // B 路 learningPath.ts 无 createDailyTask：工具降级路径不走，create_study_task 无 Runtime 时如实报错
  const progressReportFn = getProgressReport;

  const libraryBridge: LibraryBridge = createLibraryBridge({
    libDb,
    runModel,
    vocabulary: {
      // bridge 只看是否抛错：AiFail / LangResult 失败时转成 throw，诚实计入 skippedWords
      saveWord: async (userId, lang, word, opts) => {
        const r = await vocabulary.saveWord(userId, lang, word, opts);
        if (!r.ok) throw new Error(r.error);
        return r.value;
      },
    },
    listening: {
      saveMaterial: (input) => saveListeningMaterial(input),
    },
    profile: {
      recordEvent: (input) => {
        logStudyEvent(input.userId, input.lang, input.kind, input.refId || '', input.summary);
      },
      savePracticePack: (input) =>
        upsertLibraryPracticePack(getLanguageDb(), {
          userId: input.userId,
          targetLang: input.targetLang,
          sourceBookId: input.sourceBookId,
          bookTitle: input.bookTitle,
          chapterId: input.chapterId,
          chapterTitle: input.chapterTitle,
          pack: input.pack as unknown as Record<string, unknown>,
        }),
    },
  });

  const services: LanguageIntelServices = {
    profile,
    placement,
    learningPath,
    teacher,
    speaking,
    pronunciation,
    listening,
    reading,
    writing,
    grammar,
    vocabulary,
    review,
    assessment,
    libraryBridge,
  };

  const tools = createLanguageIntelTools({
    profile: {
      getProfile: (userId, lang) => getProfile(userId, lang),
      listEvents: (userId, lang, limit) => listStudyEvents(userId, lang, { limit: limit || 50 }),
    },
    learningPath: {
      getTodayTasks: (userId, lang) => learningPath.getTodayTasks(userId, lang),
      // B 路 learningPath.ts 无 createDailyTask：恒 undefined，工具侧无 Runtime 时如实报错
      createDailyTask: undefined,
    },
    vocabulary: {
      listDue: (userId, lang, limit) => vocabulary.listDue(userId, lang, limit),
    },
    writing,
    grammar,
    assessment: {
      getOverview: (userId, lang) => assessment.getOverview(userId, lang),
      progressReport: progressReportFn
        ? async (userId, lang, days) => progressReportFn(userId as never, lang as never, days as never)
        : undefined,
    },
    libraryBridge,
    enqueueTask,
  });

  return { services, tools };
}

/** 统一挂载：开关关 → 直接 return 零行为；开 → 组装服务 + 注册路由。 */
export async function mountLanguageIntel(
  app: Express,
  deps: MountLanguageIntelDeps,
): Promise<LanguageIntelHandles> {
  if (!isLanguageIntelEnabled()) {
    return { isEnabled: false };
  }

  const { services, tools } = await createLanguageIntelServices(deps);

  registerLanguageIntelRoutes(app, {
    getSessionUser: deps.getSessionUser,
    verifyMutationOrigin: deps.verifyMutationOrigin,
    services,
  });

  return { isEnabled: true, services, tools };
}
