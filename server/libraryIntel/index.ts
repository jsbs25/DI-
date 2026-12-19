/**
 * ONE LIBRARY INTELLIGENCE · 统一挂载入口（子任务 B）
 *
 * mountLibraryIntel(app, deps)：开关 ONE_LIBRARY_INTEL 默认关——关时只挂一个
 * /api/library-intel/* 的 404 兜底，不打开 library.db、不注册任何业务路由，
 * 线上行为零变化。开时：接 A 的 db/search/ingest + 现有模型路由 + Agent Runtime，
 * 组装 readingAi/knowledge/learning/research/tools 并注册 REST 路由。
 *
 * 协调人接线（server.ts，Boss 授权合并时）：
 *   import { mountLibraryIntel } from './server/libraryIntel/index.ts';
 *   const libIntel = await mountLibraryIntel(app, { getSessionUser, verifyMutationOrigin });
 *   // 工具登记：见 tools.ts 文件头 3 处接线（toolRegistry/toolExecutor/reasoningEngine）
 *   // 研究执行器分发：startAgentRuntime({ executor }) 里 payload.libraryIntel==='research'
 *   //   时走 libIntel.researchExecutor，其余走 defaultRuntimeExecutor（见 research.ts）
 *
 * 依赖解析全部动态 import + 名字兜底：A 的 search.ts/ingest.ts 若导出名与
 * architecture.md 约定不同，这里改一处即可，不动 B 的业务模块。
 * 模型默认接 server/ai/unifiedAiCore.ts 的 runUnifiedAiTurn（免费优先、付费 0）；
 * 凭据只在既有链路里，本文件不碰任何密钥。
 */
import type { Express, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { getLibraryDb, isLibraryIntelEnabled } from './db.ts';
import {
  createReadingAi,
  type HybridSearchFn,
  type ModelFn,
  type ReadingAi,
} from './readingAi.ts';
import { createKnowledge, type Knowledge } from './knowledge.ts';
import { createLearning, type Learning } from './learning.ts';
import {
  createResearch,
  createResearchExecutor,
  type Research,
  type ResearchRuntime,
} from './research.ts';
import { createLibraryIntelTools, type LibraryIntelTools } from './tools.ts';
import {
  registerLibraryIntelRoutes,
  type LibraryIngestInput,
  type LibraryIngestResult,
} from './routes.ts';

export type { LibraryIngestInput, LibraryIngestResult } from './routes.ts';

export { isLibraryIntelEnabled } from './db.ts';
export type { ReadingAi } from './readingAi.ts';
export type { Knowledge } from './knowledge.ts';
export type { Learning } from './learning.ts';
export type { Research } from './research.ts';
export type { LibraryIntelTools } from './tools.ts';
export { LIBRARY_INTEL_TOOL_DEFS, LIBRARY_INTEL_TOOL_NAMES } from './tools.ts';

export interface MountLibraryIntelDeps {
  getSessionUser: (req: Request) => { id: string } | null | undefined;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
  /** 覆盖模型调用（测试注入 stub 用；缺省走 runUnifiedAiTurn） */
  runModel?: ModelFn;
  /** 覆盖检索（测试注入用；缺省动态接 A 的 search.ts hybridSearch） */
  search?: HybridSearchFn;
  /** 覆盖数据库连接（测试传临时库用；缺省 getLibraryDb()） */
  db?: DatabaseSync;
  /** Agent Runtime 队列（缺省动态接 taskQueue；传 null 表示禁用后台入队） */
  runtime?: ResearchRuntime | null;
  /** Web Push（缺省动态接 pushNotificationService；失败静默） */
  pushNotify?: (
    userId: string,
    payload: { type: 'notification'; title: string; body: string; tag?: string; url?: string },
  ) => Promise<unknown>;
  /**
   * 入库（缺省动态接 A 的 ingest.ts ingestDocument(db, input)，它自建文档行+去重+解析；
   * 传 null 表示不接线，POST /documents 返回 501，不建孤儿行）。
   */
  ingest?: ((input: LibraryIngestInput) => Promise<LibraryIngestResult>) | null;
  /** fileRef → 服务端文件路径（现有上传通道的落盘约定由协调人注入；未注入时 fileRef 上传返回 501）。
   *  userId 供注入方校验文件归属（只允许用户自己的文件区，防目录穿越与越权读他人文件）。 */
  resolveFilePath?: (fileRef: string, userId?: string) => string | null;
}

export interface LibraryIntelHandles {
  isEnabled: boolean;
  db?: DatabaseSync;
  readingAi?: ReadingAi;
  knowledge?: Knowledge;
  learning?: Learning;
  research?: Research;
  tools?: LibraryIntelTools;
  /** RuntimeExecutor 形状的研究执行器（协调人在 startAgentRuntime 里分发） */
  researchExecutor?: ReturnType<typeof createResearchExecutor>;
}

/** 默认模型适配：runUnifiedAiTurn（免费模型优先；付费防线在既有链路，付费 0）。 */
async function defaultRunModel(): Promise<ModelFn> {
  const mod = await import('../ai/unifiedAiCore.ts');
  return async (req) => {
    const useRace = req.responseMimeType !== 'application/json' && (req.speed || 'fast') === 'fast';
    const turnReq = {
      prompt: req.prompt,
      systemInstruction: req.systemInstruction,
      maxTokens: req.maxTokens,
      temperature: req.temperature,
      responseMimeType: req.responseMimeType,
      mode: req.mode || 'library',
      speed: req.speed || 'fast',
    };
    const res = useRace ? await mod.runLibraryAiRace(turnReq) : await mod.runUnifiedAiTurn(turnReq);
    return { success: res.success, content: res.content, errorMessage: res.errorMessage };
  };
}

/**
 * 默认检索适配：A 的 search.ts hybridSearch(db, userId, query, opts)（首参 db，
 * 已与 A 落盘代码核对）。SearchHit 比 HybridHit 多 routes 字段，结构兼容。
 */
async function defaultSearch(db: DatabaseSync): Promise<HybridSearchFn> {
  const mod = (await import('./search.ts')) as Record<string, unknown>;
  const fn = (mod.hybridSearch || mod.searchLibrary || mod.default) as
    | ((db: DatabaseSync, userId: string, query: string, opts?: object) => Promise<unknown>)
    | undefined;
  if (typeof fn !== 'function') {
    throw new Error('search.ts 未导出 hybridSearch，请核对子任务 A 的接口。');
  }
  return async (userId, query, opts) =>
    (await fn(db, userId, query, opts)) as Awaited<ReturnType<HybridSearchFn>>;
}

/** 默认 Runtime 适配：taskQueue 的 enqueue/pause/resume/cancel/getTask/createNotification。 */
async function defaultRuntime(): Promise<ResearchRuntime | undefined> {
  try {
    const mod = await import('../agentRuntime/taskQueue.ts');
    return {
      enqueue: (input) => mod.enqueue(input),
      pause: (taskId) => mod.pause(taskId),
      resume: (taskId) => mod.resume(taskId),
      cancel: (taskId) => mod.cancel(taskId),
      getTask: (taskId) => mod.getTask(taskId),
      createNotification: (input) => mod.createNotification(input),
    };
  } catch {
    return undefined;
  }
}

/** 默认 Push 适配：pushNotificationService.sendWebPushToUser（尽力而为）。 */
async function defaultPush(): Promise<MountLibraryIntelDeps['pushNotify']> {
  try {
    const mod = await import('../pushNotificationService.ts');
    return async (userId, payload) => mod.sendWebPushToUser(userId, payload);
  } catch {
    return undefined;
  }
}

/**
 * 默认入库适配：A 的 ingest.ts ingestDocument(db, input)（已与 A 落盘代码核对：
 * 自建文档行、sha256 去重、解析切分、建 lib_jobs 镜像）。routes 不再预建文档行。
 */
async function defaultIngest(
  db: DatabaseSync,
): Promise<((input: LibraryIngestInput) => Promise<LibraryIngestResult>) | undefined> {
  try {
    const mod = (await import('./ingest.ts')) as Record<string, unknown>;
    const fn = mod.ingestDocument as
      | ((db: DatabaseSync, input: LibraryIngestInput) => Promise<LibraryIngestResult>)
      | undefined;
    if (typeof fn !== 'function') return undefined;
    return async (input) => fn(db, input);
  } catch {
    return undefined;
  }
}

/**
 * 组装全部服务（不碰 Express；测试与协调人复用）。
 * 注意：调用方负责开关判断——本函数被调用即视为已启用。
 */
export async function createLibraryIntelServices(
  deps: Omit<MountLibraryIntelDeps, 'getSessionUser' | 'verifyMutationOrigin'>,
): Promise<Required<Pick<LibraryIntelHandles, 'db' | 'readingAi' | 'knowledge' | 'learning' | 'research' | 'tools' | 'researchExecutor'>>> {
  const db = deps.db ?? (await getLibraryDb());
  const search = deps.search ?? (await defaultSearch(db));
  const runModel = deps.runModel ?? (await defaultRunModel());
  const runtime = deps.runtime === null ? undefined : deps.runtime ?? (await defaultRuntime());
  const pushNotify = deps.pushNotify ?? (await defaultPush());

  const readingAi = createReadingAi({ db, search, runModel });
  const knowledge = createKnowledge({ db, readingAi });
  const learning = createLearning({ db, search, runModel });
  const research = createResearch({ db, search, runModel, runtime, pushNotify });
  const tools = createLibraryIntelTools({ db, search, readingAi, learning, research });
  const researchExecutor = createResearchExecutor(research);
  return { db, readingAi, knowledge, learning, research, tools, researchExecutor };
}

/** 统一挂载：开关关 → 404 兜底零行为；开 → 组装服务 + 注册路由。 */
export async function mountLibraryIntel(
  app: Express,
  deps: MountLibraryIntelDeps,
): Promise<LibraryIntelHandles> {
  if (!isLibraryIntelEnabled()) {
    app.use('/api/library-intel', (_req: Request, res: Response) => {
      res.status(404).json({ error: 'disabled' });
    });
    return { isEnabled: false };
  }

  const services = await createLibraryIntelServices(deps);
  const ingest =
    deps.ingest === null ? undefined : deps.ingest ?? (await defaultIngest(services.db));
  const search = deps.search ?? (await defaultSearch(services.db));

  // 启动预热（仅生产环境延迟 45s 后台预热，开发环境按首次搜索/入库懒加载，避免启动期 ONNX 抢占 CPU 阻塞 3000 端口就绪）。
  const shouldEagerWarmup =
    process.env.ONE_LIBRARY_EAGER_WARMUP === 'true' ||
    (process.env.NODE_ENV === 'production' && process.env.ONE_LIBRARY_EAGER_WARMUP !== 'false');
  if (shouldEagerWarmup) {
    const warmupTimer = setTimeout(() => {
      void (async () => {
        try {
          const embed = await import('./embed.ts');
          await embed.ensureEmbedder();
        } catch {}
        try {
          await import('pdfjs-dist/legacy/build/pdf.mjs');
        } catch {}
      })();
    }, 45_000);
    warmupTimer.unref?.();
  }

  registerLibraryIntelRoutes(app, {
    getSessionUser: deps.getSessionUser,
    verifyMutationOrigin: deps.verifyMutationOrigin,
    db: services.db,
    search,
    services: {
      readingAi: services.readingAi,
      knowledge: services.knowledge,
      learning: services.learning,
      research: services.research,
    },
    ingest,
    resolveFilePath: deps.resolveFilePath,
  });

  return { isEnabled: true, ...services };
}
