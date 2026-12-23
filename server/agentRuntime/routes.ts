/**
 * One Runtime · HTTP 路由
 *
 * 模式参考 server/languageExam.ts 的 registerLanguageExamRoutes(app, deps)。
 * 开关 ONE_AGENT_RUNTIME !== '1' 时全部路由返回 404 { error: 'disabled' }，
 * 零行为变化。未登录 401；任务按 userId 隔离，跨用户访问 404；isBoss 可看全部。
 */
import type { Express, Request, Response } from 'express';
import {
  isRuntimeEnabled,
  serializeLog,
  serializeNotification,
  serializeSchedule,
  serializeTask,
  type RuntimeTask,
  type RuntimeTaskKind,
  type RuntimeTaskStatus,
} from './runtimeDb.ts';
import {
  cancel,
  enqueue,
  getTask,
  listLogs,
  listNotifications,
  listTasks,
  markNotificationRead,
  pause,
  queueDepth,
  resume,
  retryNow,
} from './taskQueue.ts';
import { createSchedule, deleteSchedule, getSchedule, listSchedules } from './scheduler.ts';

export interface AgentRuntimeDeps {
  getSessionUser: (req: Request) => { id: string } | null | undefined;
  isBoss?: (req: Request) => boolean;
  /** 可选：与现有写接口一致的来源校验（返回 false 表示已拦截并写了响应） */
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
  /** 可选：worker 状态提供者（health 接口展示） */
  getWorkerStatus?: () => { running: boolean; workerId: string; activeCount: number; concurrency: number };
  /** Abort an active worker task as well as updating its durable queue row. */
  cancelActiveTask?: (taskId: string) => boolean;
}

const VALID_STATUSES: RuntimeTaskStatus[] = [
  'queued',
  'running',
  'paused',
  'waiting_confirm',
  'succeeded',
  'failed',
  'cancelled',
];

export function registerAgentRuntimeRoutes(app: Express, deps: AgentRuntimeDeps): void {
  const guardEnabled = (_req: Request, res: Response): boolean => {
    if (!isRuntimeEnabled()) {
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

  const checkOrigin = (req: Request, res: Response): boolean => {
    if (deps.verifyMutationOrigin) return deps.verifyMutationOrigin(req, res);
    return true;
  };

  /** 取任务并校验归属：不存在或不属于当前用户（且非 Boss）一律 404，不泄露存在性。 */
  const loadOwnedTask = (req: Request, res: Response, user: { id: string }): RuntimeTask | null => {
    const task = getTask(String(req.params.id || ''));
    const boss = deps.isBoss ? deps.isBoss(req) : false;
    if (!task || (task.user_id !== user.id && !boss)) {
      res.status(404).json({ success: false, error: '任务不存在。' });
      return null;
    }
    return task;
  };

  /* ---------------- 任务 ---------------- */

  app.post('/api/agent-runtime/tasks', (req, res) => {
    if (!guardEnabled(req, res)) return;
    if (!checkOrigin(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const prompt = String(req.body?.prompt || '').trim();
    if (!prompt) {
      return res.status(400).json({ success: false, error: '请写清要 ONE AI 做的事。' });
    }
    if (req.body?.kind === 'sovereign') {
      return res.status(403).json({
        success: false,
        error: 'Sovereign tasks must be submitted through the authenticated Sovereign Core queue endpoint.',
      });
    }
    const task = enqueue({
      userId: user.id,
      title: typeof req.body?.title === 'string' ? req.body.title : '',
      prompt,
      kind: typeof req.body?.kind === 'string' ? (req.body.kind as RuntimeTaskKind) : undefined,
      payload:
        req.body?.payload && typeof req.body.payload === 'object' && !Array.isArray(req.body.payload)
          ? (req.body.payload as Record<string, unknown>)
          : undefined,
      priority: req.body?.priority,
      maxAttempts: req.body?.maxAttempts,
      runAfter: req.body?.runAfter,
    });
    return res.status(201).json({ success: true, task: serializeTask(task) });
  });

  app.get('/api/agent-runtime/tasks', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const boss = deps.isBoss ? deps.isBoss(req) : false;
    const statusRaw = String(req.query.status || '');
    const status = (VALID_STATUSES as string[]).includes(statusRaw)
      ? (statusRaw as RuntimeTaskStatus)
      : undefined;
    const { tasks, total } = listTasks({
      userId: boss ? undefined : user.id,
      status,
      limit: Number(req.query.limit) || undefined,
      offset: Number(req.query.offset) || undefined,
    });
    return res.json({ success: true, tasks: tasks.map(serializeTask), total });
  });

  app.get('/api/agent-runtime/tasks/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const task = loadOwnedTask(req, res, user);
    if (!task) return;
    return res.json({
      success: true,
      task: serializeTask(task),
      logs: listLogs(task.id).map(serializeLog),
    });
  });

  const transition =
    (fn: (id: string) => RuntimeTask | null, failMsg: string) => (req: Request, res: Response) => {
      if (!guardEnabled(req, res)) return;
      if (!checkOrigin(req, res)) return;
      const user = requireUser(req, res);
      if (!user) return;
      const task = loadOwnedTask(req, res, user);
      if (!task) return;
      const updated = fn(task.id);
      if (!updated) {
        return res.status(409).json({ success: false, error: failMsg });
      }
      return res.json({ success: true, task: serializeTask(updated) });
    };

  app.post('/api/agent-runtime/tasks/:id/pause', transition(pause, '这个任务现在不能暂停。'));
  app.post('/api/agent-runtime/tasks/:id/resume', transition(resume, '这个任务现在不能恢复。'));
  app.post('/api/agent-runtime/tasks/:id/cancel', (req, res) => {
    if (!guardEnabled(req, res)) return;
    if (!checkOrigin(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const task = loadOwnedTask(req, res, user);
    if (!task) return;
    let updated: RuntimeTask | null = null;
    try {
      if (deps.cancelActiveTask?.(task.id)) updated = getTask(task.id);
    } catch {}
    if (!updated) updated = cancel(task.id);
    if (!updated) return res.status(409).json({ success: false, error: '这个任务已经结束，不能取消。' });
    return res.json({ success: true, task: serializeTask(updated) });
  });
  app.post('/api/agent-runtime/tasks/:id/retry', transition(retryNow, '这个任务现在不能重试。'));

  /* ---------------- 计划（Scheduler） ---------------- */

  app.get('/api/agent-runtime/schedules', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const boss = deps.isBoss ? deps.isBoss(req) : false;
    const schedules = listSchedules(boss ? undefined : user.id);
    return res.json({ success: true, schedules: schedules.map(serializeSchedule) });
  });

  app.post('/api/agent-runtime/schedules', (req, res) => {
    if (!guardEnabled(req, res)) return;
    if (!checkOrigin(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const schedule = createSchedule({
        userId: user.id,
        name: typeof req.body?.name === 'string' ? req.body.name : '',
        kind: req.body?.kind,
        spec: req.body?.spec,
        taskTemplate: req.body?.taskTemplate,
      });
      return res.status(201).json({ success: true, schedule: serializeSchedule(schedule) });
    } catch (err) {
      return res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : '计划参数不合法。',
      });
    }
  });

  app.delete('/api/agent-runtime/schedules/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    if (!checkOrigin(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const schedule = getSchedule(String(req.params.id || ''));
    const boss = deps.isBoss ? deps.isBoss(req) : false;
    if (!schedule || (schedule.user_id !== user.id && !boss)) {
      return res.status(404).json({ success: false, error: '计划不存在。' });
    }
    deleteSchedule(schedule.id);
    return res.json({ success: true });
  });

  /* ---------------- 通知 ---------------- */

  app.get('/api/agent-runtime/notifications', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const notifications = listNotifications(user.id, {
      unreadOnly: String(req.query.unread || '') === '1',
      limit: Number(req.query.limit) || undefined,
    });
    return res.json({ success: true, notifications: notifications.map(serializeNotification) });
  });

  app.post('/api/agent-runtime/notifications/:id/read', (req, res) => {
    if (!guardEnabled(req, res)) return;
    if (!checkOrigin(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const ok = markNotificationRead(String(req.params.id || ''), user.id);
    if (!ok) return res.status(404).json({ success: false, error: '通知不存在。' });
    return res.json({ success: true });
  });

  /* ---------------- 健康 ---------------- */

  app.get('/api/agent-runtime/health', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    return res.json({
      success: true,
      enabled: true,
      queue: queueDepth(),
      worker: deps.getWorkerStatus ? deps.getWorkerStatus() : null,
    });
  });
}
