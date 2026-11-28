/**
 * ONE AUTONOMOUS INTELLIGENCE · One Runtime + One Scheduler 汇总入口（子任务 A）
 *
 * 接线方式（协调人负责，见汇报）：
 *   import { registerAgentRuntimeRoutes, startAgentRuntime } from './server/agentRuntime/index.ts';
 *   registerAgentRuntimeRoutes(app, { getSessionUser, isBoss, verifyMutationOrigin, getWorkerStatus });
 *   const stopRuntime = startAgentRuntime(); // 开关关时是空转，返回无害的 stop
 *
 * 开关：环境变量 ONE_AGENT_RUNTIME === '1' 才启用；关时路由 404、worker/scheduler 不启动。
 */
import { isRuntimeEnabled } from './runtimeDb.ts';
import { createRuntimeWorker, type RuntimeExecutor, type RuntimeWorkerHandle } from './worker.ts';
import { createScheduler, type SchedulerHandle } from './scheduler.ts';
import { recoverExpiredLeases } from './taskQueue.ts';

export * from './runtimeDb.ts';
export * from './taskQueue.ts';
export * from './scheduler.ts';
export * from './worker.ts';
export * from './routes.ts';

export interface StartAgentRuntimeOptions {
  executor?: RuntimeExecutor;
  concurrency?: number;
  pollMs?: number;
  schedulerMs?: number;
  workerId?: string;
}

export interface AgentRuntimeHandles {
  worker: RuntimeWorkerHandle;
  scheduler: SchedulerHandle;
  stop: () => Promise<void>;
}

let activeHandles: AgentRuntimeHandles | null = null;

/** 当前已启动的运行时句柄（供协调人把 getWorkerStatus 接到路由 deps）。未启动为 null。 */
export function getActiveRuntimeHandles(): AgentRuntimeHandles | null {
  return activeHandles;
}

/**
 * 启动 worker + scheduler。开关关时不启动任何东西，返回无害的 stop 函数。
 * 重复调用直接返回已有句柄的 stop（单例）。
 */
export function startAgentRuntime(opts: StartAgentRuntimeOptions = {}): () => Promise<void> {
  if (!isRuntimeEnabled()) {
    return async () => {};
  }
  if (activeHandles) return activeHandles.stop;

  // 重启恢复：先把过期租约的 running 任务放回队列
  try {
    recoverExpiredLeases();
  } catch {}

  const worker = createRuntimeWorker({
    executor: opts.executor,
    concurrency: opts.concurrency,
    pollMs: opts.pollMs,
    workerId: opts.workerId,
  });
  const scheduler = createScheduler({
    intervalMs: opts.schedulerMs,
    onTaskEnqueued: () => {
      // 有新任务入队时立刻推 worker 一把，不等下个轮询周期
      void worker.runOnce().catch(() => {});
    },
  });
  worker.start();
  scheduler.start();

  const stop = async (): Promise<void> => {
    scheduler.stop();
    await worker.stop();
    if (activeHandles && activeHandles.worker === worker) activeHandles = null;
  };
  activeHandles = { worker, scheduler, stop };
  return stop;
}
