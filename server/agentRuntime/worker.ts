/**
 * One Runtime · Worker 执行器
 *
 * 从队列领取任务 → 注入的 executor 执行 → 成功 complete / 失败 fail（退避重试）。
 * 执行期间定期 heartbeat 续租；AbortSignal 支持取消；完成/最终失败写通知。
 * 默认 executor 动态 import server/ai/agentExecutor.ts 的 runAgentTask，
 * 把任务 prompt 交给现有 ONE AI 自主执行核心（免费模型优先、付费 0 的
 * 约束由既有链路保证，本模块不引入任何付费调用）。
 */
import { randomBytes } from 'node:crypto';
import { buildClockPromptSection } from '../../src/utils/clockContext.ts';
import { parseJsonSafe, type RuntimeLogLevel, type RuntimeTask } from './runtimeDb.ts';
import {
  appendLog,
  cancel as cancelTaskInQueue,
  claimNext,
  complete,
  createNotification,
  fail,
  getTask,
  heartbeat,
  recoverExpiredLeases,
  setWaitingConfirm,
  DEFAULT_LEASE_MS,
} from './taskQueue.ts';

export interface ExecutorContext {
  heartbeat: () => void;
  log: (level: RuntimeLogLevel, message: string, data?: unknown) => void;
  signal: AbortSignal;
}

export type RuntimeExecutor = (
  task: RuntimeTask,
  ctx: ExecutorContext,
) => Promise<{ result: unknown }>;

export interface RuntimeWorkerOptions {
  executor?: RuntimeExecutor;
  concurrency?: number;
  pollMs?: number;
  workerId?: string;
  leaseMs?: number;
  heartbeatMs?: number;
  /** 任务完成/失败时是否写站内通知，默认 true */
  notify?: boolean;
  /**
   * 站内通知同时走 Web Push 的发送函数（可注入便于测试）。
   * 不传时动态 import pushNotificationService.sendWebPushToUser；
   * 推送是尽力而为：无订阅/未配 VAPID 时静默，失败绝不影响任务状态机。
   */
  pushNotify?: (userId: string, payload: { type: 'notification'; title: string; body: string; tag?: string; url?: string }) => Promise<unknown>;
}

export interface RuntimeWorkerHandle {
  start: () => void;
  stop: () => Promise<void>;
  runOnce: () => Promise<number>;
  cancelTask: (taskId: string) => boolean;
  getStatus: () => { running: boolean; workerId: string; activeCount: number; concurrency: number };
}

const RUNTIME_SYSTEM_PROMPT =
  '你是 ONE AI，正在后台独立完成用户交代的任务。用中文把任务真正做完再汇报结果；' +
  '不要出现任何其他 AI 或模型的名字，只自称 ONE AI。做不到就如实说明原因，不要谎报完成。';

/** 兜底系统提示词 + 实时时钟段（2026-12-01 日期说错修复：后台任务也注入真实日期） */
function runtimeSystemPromptWithClock(): string {
  return `${RUNTIME_SYSTEM_PROMPT}\n${buildClockPromptSection(new Date())}`;
}

/** 默认执行器：复用既有自主执行核心 runAgentTask（动态 import，避免启动期耦合）。 */
export async function defaultRuntimeExecutor(task: RuntimeTask, ctx: ExecutorContext): Promise<{ result: unknown }> {
  const mod = await import('../ai/agentExecutor.ts');
  const payload = parseJsonSafe<Record<string, unknown>>(task.payload_json) ?? {};
  const tierRaw = String(payload.userTier || 'free');
  const userTier = (['guest', 'free', 'pro', 'admin'] as const).includes(tierRaw as never)
    ? (tierRaw as 'guest' | 'free' | 'pro' | 'admin')
    : 'free';
  const res = await mod.runAgentTask({
    userId: task.user_id,
    subjectKey: task.user_id,
    userTier,
    memberNumber: typeof payload.memberNumber === 'string' ? payload.memberNumber : undefined,
    urlProfileKey: 'runtime',
    lang: typeof payload.lang === 'string' ? payload.lang : 'zh',
    sessionId: `runtime-${task.id}`,
    prompt: task.prompt,
    systemPrompt: typeof payload.systemPrompt === 'string' && payload.systemPrompt ? payload.systemPrompt : runtimeSystemPromptWithClock(),
    history: [],
    signal: ctx.signal,
    onEvent: (event) => {
      try {
        ctx.log('info', event.label || `步骤 ${event.step}`, { step: event.step, tool: event.tool, status: event.status });
      } catch {}
    },
  });
  if (res.stoppedReason === 'confirm_required') {
    return {
      result: {
        __waitingConfirm: true,
        reply: res.reply,
        confirmRequest: res.confirmRequest ?? null,
        taskId: res.taskId,
      },
    };
  }
  if (!res.success) {
    throw new Error(res.reply || `执行未完成（${res.stoppedReason}）`);
  }
  return {
    result: {
      reply: res.reply,
      taskId: res.taskId,
      stoppedReason: res.stoppedReason,
      steps: Array.isArray(res.steps) ? res.steps.length : 0,
      researchSources: res.researchSources ?? [],
      generatedImages: res.generatedImages ?? [],
      createdFile: res.createdFile ?? null,
    },
  };
}

export function createRuntimeWorker(opts: RuntimeWorkerOptions = {}): RuntimeWorkerHandle {
  const executor: RuntimeExecutor = opts.executor ?? defaultRuntimeExecutor;
  const concurrency = Math.max(1, Math.min(16, Math.trunc(opts.concurrency ?? 2)));
  const pollMs = Math.max(100, Math.trunc(opts.pollMs ?? 2000));
  const workerId = opts.workerId || `worker_${randomBytes(4).toString('hex')}`;
  const leaseMs = Math.max(5000, Math.trunc(opts.leaseMs ?? DEFAULT_LEASE_MS));
  const heartbeatMs = Math.max(500, Math.trunc(opts.heartbeatMs ?? Math.floor(leaseMs / 3)));
  const notify = opts.notify !== false;

  /** 写站内通知 + 尽力而为 Web Push（推送失败静默，不影响任务状态机）。 */
  function notifyUser(input: { userId: string; taskId: string; title: string; body: string }): void {
    createNotification(input);
    void (async () => {
      try {
        const push = opts.pushNotify ?? (await import('../pushNotificationService.ts')).sendWebPushToUser;
        await push(input.userId, {
          type: 'notification',
          title: input.title,
          body: input.body,
          tag: `agent-task-${input.taskId}`,
          url: '/',
        });
      } catch {}
    })();
  }

  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = true;
  const active = new Map<string, AbortController>();

  async function executeClaimed(task: RuntimeTask): Promise<void> {
    const controller = new AbortController();
    active.set(task.id, controller);
    const hbTimer = setInterval(() => {
      try {
        heartbeat(task.id, workerId, { leaseMs });
      } catch {}
    }, heartbeatMs);
    if (typeof hbTimer === 'object' && hbTimer && 'unref' in hbTimer) {
      (hbTimer as { unref: () => void }).unref();
    }
    const ctx: ExecutorContext = {
      heartbeat: () => {
        try {
          heartbeat(task.id, workerId, { leaseMs });
        } catch {}
      },
      log: (level, message, data) => appendLog(task.id, level, message, data),
      signal: controller.signal,
    };
    try {
      const { result } = await executor(task, ctx);
      const current = getTask(task.id);
      if (!current || current.status !== 'running') {
        // 执行期间被暂停/取消：尊重用户操作，不覆盖状态
        appendLog(task.id, 'info', '任务在执行期间被暂停或取消，结果未写入。');
        return;
      }
      const resultObj = (result && typeof result === 'object' ? result : {}) as Record<string, unknown>;
      if (resultObj.__waitingConfirm === true) {
        setWaitingConfirm(task.id, result);
        if (notify) {
          notifyUser({
            userId: task.user_id,
            taskId: task.id,
            title: '有个任务等你确认',
            body: `「${task.title || '后台任务'}」需要你确认后 ONE AI 才能继续。`,
          });
        }
        return;
      }
      const done = complete(task.id, result, { workerId });
      if (done && notify) {
        notifyUser({
          userId: task.user_id,
          taskId: task.id,
          title: '任务已完成',
          body: `「${task.title || '后台任务'}」ONE AI 已经做完了，点开看结果。`,
        });
      }
    } catch (err) {
      const current = getTask(task.id);
      if (controller.signal.aborted || (current && current.status === 'cancelled')) {
        if (controller.signal.reason === 'worker_shutdown') {
          appendLog(task.id, 'info', 'Worker 正在关闭；Sovereign 检查点已保存，租约过期后由新 Worker 恢复。');
        } else {
          appendLog(task.id, 'info', '任务已被用户取消，执行已中止。');
        }
        return;
      }
      if (!current || current.status !== 'running') return;
      const message = err instanceof Error ? err.message : String(err);
      const { willRetry } = fail(task.id, message, { workerId });
      if (!willRetry && notify) {
        notifyUser({
          userId: task.user_id,
          taskId: task.id,
          title: '任务没能完成',
          body: `「${task.title || '后台任务'}」重试后仍失败：${message.slice(0, 120)}`,
        });
      }
    } finally {
      clearInterval(hbTimer);
      active.delete(task.id);
    }
  }

  /** 领取并执行一批（不超过空闲并发数），等本批全部结束，返回本批任务数。 */
  async function runOnce(): Promise<number> {
    let started = 0;
    const jobs: Array<Promise<void>> = [];
    while (active.size + jobs.length < concurrency) {
      let task: RuntimeTask | null = null;
      try {
        task = claimNext(workerId, { leaseMs });
      } catch {
        break;
      }
      if (!task) break;
      started++;
      jobs.push(executeClaimed(task));
    }
    await Promise.allSettled(jobs);
    return started;
  }

  return {
    start() {
      if (timer) return;
      stopped = false;
      // 启动先回收一遍过期租约（重启恢复）
      try {
        recoverExpiredLeases();
      } catch {}
      timer = setInterval(() => {
        if (stopped) return;
        void runOnce().catch(() => {});
      }, pollMs);
      if (typeof timer === 'object' && timer && 'unref' in timer) {
        (timer as { unref: () => void }).unref();
      }
      void runOnce().catch(() => {});
    },
    async stop() {
      stopped = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      // 中止在跑的任务；其状态由租约过期回收兜底回 queued
      for (const controller of active.values()) {
        try {
          controller.abort('worker_shutdown');
        } catch {}
      }
      active.clear();
    },
    runOnce,
    cancelTask(taskId: string): boolean {
      const controller = active.get(taskId);
      if (controller) {
        try {
          controller.abort('user_cancelled');
        } catch {}
      }
      return cancelTaskInQueue(taskId) !== null;
    },
    getStatus() {
      return {
        running: timer !== null,
        workerId,
        activeCount: active.size,
        concurrency,
      };
    },
  };
}
