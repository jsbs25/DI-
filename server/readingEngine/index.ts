/**
 * ONE READING ENGINE · 统一挂载入口
 *
 * mountReadingEngine(app, deps)：开关 ONE_READING_ENGINE 默认开（Boss 2026-11-29 批准上线）——关时只挂
 * /api/reading-engine/* 的 404 兜底 + status 接口，不打开 library.db、
 * 不注册业务路由，线上行为零变化。开时复用 libraryIntel 的 db / 混合检索 /
 * 既有模型链路（runUnifiedAiTurn，免费优先、付费 0），组装 core+memory 并注册路由。
 *
 * 协调人接线（server.ts）：在 mountLibraryIntel 之后、vite 中间件之前调用，
 * try/catch 包裹，挂载失败不影响主服务。
 */
import type { Express, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { getLibraryDb } from '../libraryIntel/db.ts';
import {
  createReadingAi,
  type HybridSearchFn,
  type ModelFn,
} from '../libraryIntel/readingAi.ts';
import { createReadingEngineCore, type ReadingEngineCore } from './core.ts';
import { createReadingMemory, type ReadingMemory } from './memory.ts';
import { isReadingEngineEnabled, registerReadingEngineRoutes } from './routes.ts';

export { isReadingEngineEnabled } from './routes.ts';
export type { ReadingEngineCore } from './core.ts';
export type { ReadingMemory } from './memory.ts';

export interface MountReadingEngineDeps {
  getSessionUser: (req: Request) => { id: string } | null | undefined;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
  /** 覆盖模型调用（测试注入 stub 用；缺省走 runUnifiedAiTurn） */
  runModel?: ModelFn;
  /** 覆盖检索（测试注入用；缺省动态接 libraryIntel/search.ts hybridSearch） */
  search?: HybridSearchFn;
  /** 覆盖数据库连接（测试传临时库用；缺省 getLibraryDb()） */
  db?: DatabaseSync;
}

export interface ReadingEngineHandles {
  isEnabled: boolean;
  db?: DatabaseSync;
  core?: ReadingEngineCore;
  memory?: ReadingMemory;
}

/** 默认模型适配：runUnifiedAiTurn（与 libraryIntel/index.ts 同一链路，付费防线在既有链路）。 */
async function defaultRunModel(): Promise<ModelFn> {
  const mod = await import('../ai/unifiedAiCore.ts');
  return async (req) => {
    const res = await mod.runUnifiedAiTurn({
      prompt: req.prompt,
      systemInstruction: req.systemInstruction,
      maxTokens: req.maxTokens,
      temperature: req.temperature,
      responseMimeType: req.responseMimeType,
      mode: req.mode || 'library',
      speed: req.speed || 'fast',
    });
    return { success: res.success, content: res.content, errorMessage: res.errorMessage };
  };
}

/** 默认检索适配：libraryIntel/search.ts hybridSearch(db, userId, query, opts)。 */
async function defaultSearch(db: DatabaseSync): Promise<HybridSearchFn> {
  const mod = (await import('../libraryIntel/search.ts')) as Record<string, unknown>;
  const fn = (mod.hybridSearch || mod.searchLibrary || mod.default) as
    | ((db: DatabaseSync, userId: string, query: string, opts?: object) => Promise<unknown>)
    | undefined;
  if (typeof fn !== 'function') {
    throw new Error('search.ts 未导出 hybridSearch，请核对 libraryIntel 接口。');
  }
  return async (userId, query, opts) =>
    (await fn(db, userId, query, opts)) as Awaited<ReturnType<HybridSearchFn>>;
}

/** 组装服务（不碰 Express；测试复用）。调用方负责开关判断。 */
export async function createReadingEngineServices(
  deps: Omit<MountReadingEngineDeps, 'getSessionUser' | 'verifyMutationOrigin'>,
): Promise<{ db: DatabaseSync; core: ReadingEngineCore; memory: ReadingMemory }> {
  const db = deps.db ?? (await getLibraryDb());
  const search = deps.search ?? (await defaultSearch(db));
  const runModel = deps.runModel ?? (await defaultRunModel());
  const readingAi = createReadingAi({ db, search, runModel });
  const memory = createReadingMemory({ db, search });
  const core = createReadingEngineCore({ db, search, runModel, readingAi, memory });
  return { db, core, memory };
}

/** 统一挂载：开关关 → status 可查 + 其余 404 零行为；开 → 组装服务 + 注册路由。 */
export async function mountReadingEngine(
  app: Express,
  deps: MountReadingEngineDeps,
): Promise<ReadingEngineHandles> {
  if (!isReadingEngineEnabled()) {
    app.get('/api/reading-engine/status', (_req: Request, res: Response) => {
      res.json({ success: true, enabled: false });
    });
    app.use('/api/reading-engine', (_req: Request, res: Response) => {
      res.status(404).json({ error: 'disabled' });
    });
    return { isEnabled: false };
  }

  const services = await createReadingEngineServices(deps);
  registerReadingEngineRoutes(app, {
    getSessionUser: deps.getSessionUser,
    verifyMutationOrigin: deps.verifyMutationOrigin,
    core: services.core,
    memory: services.memory,
  });
  return { isEnabled: true, ...services };
}
