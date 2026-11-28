/**
 * One Runtime · 任务队列状态机
 *
 * 全部同步操作（node:sqlite DatabaseSync）。claim 用 BEGIN IMMEDIATE 事务
 * 保证多 worker 不重复领取；租约（lease）+ 心跳 + 过期回收支撑重启恢复；
 * fail 走指数退避重试，attempts 耗尽才落 failed。
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  getRuntimeDb,
  newRuntimeId,
  stringifyJsonSafe,
  RUNTIME_TASK_KINDS,
  TERMINAL_STATUSES,
  type AgentNotification,
  type RuntimeLog,
  type RuntimeLogLevel,
  type RuntimeTask,
  type RuntimeTaskKind,
  type RuntimeTaskStatus,
} from './runtimeDb.ts';

export const DEFAULT_LEASE_MS = 60_000;
export const DEFAULT_MAX_ATTEMPTS = 3;

export interface EnqueueInput {
  userId: string;
  title?: string;
  prompt: string;
  kind?: RuntimeTaskKind;
  payload?: Record<string, unknown>;
  priority?: number;
  maxAttempts?: number;
  runAfter?: number;
}

function db(): DatabaseSync {
  return getRuntimeDb();
}

function normalizeKind(kind: unknown): RuntimeTaskKind {
  return typeof kind === 'string' && (RUNTIME_TASK_KINDS as string[]).includes(kind)
    ? (kind as RuntimeTaskKind)
    : 'chat_task';
}

function clampInt(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

export function enqueue(input: EnqueueInput): RuntimeTask {
  const now = Date.now();
  const id = newRuntimeId('rt');
  const row: RuntimeTask = {
    id,
    user_id: String(input.userId || ''),
    title: String(input.title || '').slice(0, 200),
    prompt: String(input.prompt || ''),
    kind: normalizeKind(input.kind),
    payload_json: stringifyJsonSafe(input.payload ?? null),
    status: 'queued',
    priority: clampInt(input.priority, 0, -100, 100),
    attempts: 0,
    max_attempts: clampInt(input.maxAttempts, DEFAULT_MAX_ATTEMPTS, 1, 20),
    run_after: Number.isFinite(Number(input.runAfter)) ? Math.trunc(Number(input.runAfter)) : now,
    lease_owner: null,
    lease_expires_at: null,
    heartbeat_at: null,
    result_json: null,
    error: null,
    created_at: now,
    updated_at: now,
    started_at: null,
    finished_at: null,
  };
  db()
    .prepare(
      `INSERT INTO agent_runtime_tasks
       (id, user_id, title, prompt, kind, payload_json, status, priority, attempts, max_attempts,
        run_after, lease_owner, lease_expires_at, heartbeat_at, result_json, error,
        created_at, updated_at, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.id, row.user_id, row.title, row.prompt, row.kind, row.payload_json, row.status,
      row.priority, row.attempts, row.max_attempts, row.run_after, row.lease_owner,
      row.lease_expires_at, row.heartbeat_at, row.result_json, row.error,
      row.created_at, row.updated_at, row.started_at, row.finished_at,
    );
  appendLog(id, 'info', '任务已入队，等待 ONE AI 执行。');
  return row;
}

/**
 * 领取下一个到期任务：status=queued 且 run_after<=now，
 * 按 priority DESC、created_at ASC。领取即写租约、attempts+1、status=running。
 */
export function claimNext(workerId: string, opts?: { now?: number; leaseMs?: number }): RuntimeTask | null {
  const now = opts?.now ?? Date.now();
  const leaseMs = opts?.leaseMs ?? DEFAULT_LEASE_MS;
  const conn = db();
  conn.exec('BEGIN IMMEDIATE');
  try {
    const candidate = conn
      .prepare(
        `SELECT * FROM agent_runtime_tasks
         WHERE status = 'queued' AND run_after <= ?
         ORDER BY priority DESC, created_at ASC
         LIMIT 1`,
      )
      .get(now) as RuntimeTask | undefined;
    if (!candidate) {
      conn.exec('COMMIT');
      return null;
    }
    const res = conn
      .prepare(
        `UPDATE agent_runtime_tasks
         SET status = 'running', attempts = attempts + 1, lease_owner = ?,
             lease_expires_at = ?, heartbeat_at = ?, started_at = COALESCE(started_at, ?),
             updated_at = ?
         WHERE id = ? AND status = 'queued'`,
      )
      .run(workerId, now + leaseMs, now, now, now, candidate.id);
    if (Number(res.changes) !== 1) {
      conn.exec('COMMIT');
      return null;
    }
    const claimed = conn
      .prepare('SELECT * FROM agent_runtime_tasks WHERE id = ?')
      .get(candidate.id) as unknown as RuntimeTask;
    conn.exec('COMMIT');
    appendLog(candidate.id, 'info', '任务已被领取，开始执行。', { workerId, attempt: claimed.attempts });
    return claimed;
  } catch (err) {
    try {
      conn.exec('ROLLBACK');
    } catch {}
    throw err;
  }
}

/** 执行中心跳：刷新 heartbeat_at 并顺延租约。只有租约持有者能续。 */
export function heartbeat(taskId: string, workerId: string, opts?: { now?: number; leaseMs?: number }): boolean {
  const now = opts?.now ?? Date.now();
  const leaseMs = opts?.leaseMs ?? DEFAULT_LEASE_MS;
  const res = db()
    .prepare(
      `UPDATE agent_runtime_tasks
       SET heartbeat_at = ?, lease_expires_at = ?, updated_at = ?
       WHERE id = ? AND status = 'running' AND lease_owner = ?`,
    )
    .run(now, now + leaseMs, now, taskId, workerId);
  return Number(res.changes) === 1;
}

export function complete(taskId: string, result: unknown, opts?: { workerId?: string; now?: number }): RuntimeTask | null {
  const now = opts?.now ?? Date.now();
  const conn = db();
  const res = opts?.workerId
    ? conn
        .prepare(
          `UPDATE agent_runtime_tasks
           SET status = 'succeeded', result_json = ?, error = NULL,
               lease_owner = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ?
           WHERE id = ? AND status = 'running' AND lease_owner = ?`,
        )
        .run(stringifyJsonSafe(result), now, now, taskId, opts.workerId)
    : conn
        .prepare(
          `UPDATE agent_runtime_tasks
           SET status = 'succeeded', result_json = ?, error = NULL,
               lease_owner = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ?
           WHERE id = ? AND status IN ('running', 'queued', 'waiting_confirm')`,
        )
        .run(stringifyJsonSafe(result), now, now, taskId);
  if (Number(res.changes) !== 1) return null;
  appendLog(taskId, 'info', '任务执行完成。');
  return getTask(taskId);
}

/** 退避毫秒：1s、2s、4s…封顶 60s（attempts 为已尝试次数）。 */
export function backoffMsForAttempt(attempts: number): number {
  return Math.min(60_000, 1000 * 2 ** Math.max(0, attempts - 1));
}

/**
 * 标记失败：attempts < max_attempts 时回 queued 并按退避推迟 run_after；
 * 否则落 failed（终态）。返回更新后的任务与是否将重试。
 */
export function fail(
  taskId: string,
  error: string,
  opts?: { workerId?: string; now?: number; backoffMs?: number },
): { task: RuntimeTask | null; willRetry: boolean } {
  const now = opts?.now ?? Date.now();
  const current = getTask(taskId);
  if (!current) return { task: null, willRetry: false };
  if (TERMINAL_STATUSES.includes(current.status)) return { task: current, willRetry: false };
  if (opts?.workerId && current.lease_owner && current.lease_owner !== opts.workerId) {
    return { task: current, willRetry: false };
  }
  const willRetry = current.attempts < current.max_attempts;
  const conn = db();
  if (willRetry) {
    const backoff = opts?.backoffMs ?? backoffMsForAttempt(current.attempts);
    conn
      .prepare(
        `UPDATE agent_runtime_tasks
         SET status = 'queued', error = ?, run_after = ?,
             lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(String(error || '执行失败').slice(0, 2000), now + backoff, now, taskId);
    appendLog(taskId, 'warn', '本次执行失败，已安排自动重试。', {
      error: String(error || '').slice(0, 500),
      attempt: current.attempts,
      maxAttempts: current.max_attempts,
      backoffMs: backoff,
    });
  } else {
    conn
      .prepare(
        `UPDATE agent_runtime_tasks
         SET status = 'failed', error = ?,
             lease_owner = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(String(error || '执行失败').slice(0, 2000), now, now, taskId);
    appendLog(taskId, 'error', '任务执行失败，已用完重试次数。', {
      error: String(error || '').slice(0, 500),
      attempt: current.attempts,
      maxAttempts: current.max_attempts,
    });
  }
  return { task: getTask(taskId), willRetry };
}

/** 暂停：queued / running / waiting_confirm → paused，清租约。 */
export function pause(taskId: string): RuntimeTask | null {
  const now = Date.now();
  const res = db()
    .prepare(
      `UPDATE agent_runtime_tasks
       SET status = 'paused', lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
       WHERE id = ? AND status IN ('queued', 'running', 'waiting_confirm')`,
    )
    .run(now, taskId);
  if (Number(res.changes) !== 1) return null;
  appendLog(taskId, 'info', '任务已暂停。');
  return getTask(taskId);
}

/** 恢复：paused / waiting_confirm → queued，立即到期。 */
export function resume(taskId: string): RuntimeTask | null {
  const now = Date.now();
  const res = db()
    .prepare(
      `UPDATE agent_runtime_tasks
       SET status = 'queued', run_after = ?, updated_at = ?
       WHERE id = ? AND status IN ('paused', 'waiting_confirm')`,
    )
    .run(now, now, taskId);
  if (Number(res.changes) !== 1) return null;
  appendLog(taskId, 'info', '任务已恢复，重新排队。');
  return getTask(taskId);
}

/** 取消：非终态 → cancelled。 */
export function cancel(taskId: string): RuntimeTask | null {
  const now = Date.now();
  const res = db()
    .prepare(
      `UPDATE agent_runtime_tasks
       SET status = 'cancelled', lease_owner = NULL, lease_expires_at = NULL,
           finished_at = ?, updated_at = ?
       WHERE id = ? AND status NOT IN ('succeeded', 'failed', 'cancelled')`,
    )
    .run(now, now, taskId);
  if (Number(res.changes) !== 1) return null;
  appendLog(taskId, 'info', '任务已取消。');
  return getTask(taskId);
}

/** 立即重试：failed / cancelled / paused → queued，attempts 归零、立即到期。 */
export function retryNow(taskId: string): RuntimeTask | null {
  const now = Date.now();
  const res = db()
    .prepare(
      `UPDATE agent_runtime_tasks
       SET status = 'queued', attempts = 0, error = NULL, run_after = ?,
           lease_owner = NULL, lease_expires_at = NULL, finished_at = NULL, updated_at = ?
       WHERE id = ? AND status IN ('failed', 'cancelled', 'paused')`,
    )
    .run(now, now, taskId);
  if (Number(res.changes) !== 1) return null;
  appendLog(taskId, 'info', '任务已手动重试，重新排队。');
  return getTask(taskId);
}

/** 需要用户确认时挂起（worker 收到 confirm_required 时调用）。 */
export function setWaitingConfirm(taskId: string, detail?: unknown): RuntimeTask | null {
  const now = Date.now();
  const res = db()
    .prepare(
      `UPDATE agent_runtime_tasks
       SET status = 'waiting_confirm', result_json = COALESCE(?, result_json),
           lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
       WHERE id = ? AND status = 'running'`,
    )
    .run(stringifyJsonSafe(detail ?? null), now, taskId);
  if (Number(res.changes) !== 1) return null;
  appendLog(taskId, 'info', '任务需要你确认后才能继续，已挂起等待。');
  return getTask(taskId);
}

/**
 * 重启恢复：租约过期仍 running 的任务回 queued（清租约、立即到期）。
 * attempts 不回滚——崩溃也算一次尝试，防止毒任务无限循环。
 */
export function recoverExpiredLeases(now: number = Date.now()): number {
  const conn = db();
  const expired = conn
    .prepare(
      `SELECT id FROM agent_runtime_tasks
       WHERE status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?`,
    )
    .all(now) as Array<{ id: string }>;
  if (expired.length === 0) return 0;
  const res = conn
    .prepare(
      `UPDATE agent_runtime_tasks
       SET status = 'queued', run_after = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
       WHERE status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?`,
    )
    .run(now, now, now);
  for (const { id } of expired) {
    appendLog(id, 'warn', '执行中断（租约过期），任务已自动恢复排队。');
  }
  return Number(res.changes);
}

export function getTask(taskId: string): RuntimeTask | null {
  const row = db().prepare('SELECT * FROM agent_runtime_tasks WHERE id = ?').get(taskId) as
    | RuntimeTask
    | undefined;
  return row ?? null;
}

export interface ListTasksOptions {
  userId?: string;
  status?: RuntimeTaskStatus;
  kind?: RuntimeTaskKind;
  limit?: number;
  offset?: number;
}

export function listTasks(opts: ListTasksOptions = {}): { tasks: RuntimeTask[]; total: number } {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (opts.userId) {
    where.push('user_id = ?');
    params.push(opts.userId);
  }
  if (opts.status) {
    where.push('status = ?');
    params.push(opts.status);
  }
  if (opts.kind) {
    where.push('kind = ?');
    params.push(opts.kind);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = clampInt(opts.limit, 50, 1, 200);
  const offset = clampInt(opts.offset, 0, 0, 100_000);
  const totalRow = db()
    .prepare(`SELECT COUNT(*) AS c FROM agent_runtime_tasks ${whereSql}`)
    .get(...params) as { c: number };
  const tasks = db()
    .prepare(
      `SELECT * FROM agent_runtime_tasks ${whereSql}
       ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as unknown as RuntimeTask[];
  return { tasks, total: Number(totalRow.c) };
}

/** 各状态计数（health 接口用）。 */
export function queueDepth(): Record<RuntimeTaskStatus, number> {
  const rows = db()
    .prepare('SELECT status, COUNT(*) AS c FROM agent_runtime_tasks GROUP BY status')
    .all() as Array<{ status: RuntimeTaskStatus; c: number }>;
  const out: Record<RuntimeTaskStatus, number> = {
    queued: 0,
    running: 0,
    paused: 0,
    waiting_confirm: 0,
    succeeded: 0,
    failed: 0,
    cancelled: 0,
  };
  for (const r of rows) out[r.status] = Number(r.c);
  return out;
}

export function appendLog(taskId: string, level: RuntimeLogLevel, message: string, data?: unknown): void {
  try {
    db()
      .prepare('INSERT INTO agent_runtime_logs (id, task_id, ts, level, message, data_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(newRuntimeId('log'), taskId, Date.now(), level, String(message || '').slice(0, 1000), stringifyJsonSafe(data ?? null));
  } catch {
    // 日志失败不拖垮主流程
  }
}

export function listLogs(taskId: string, limit: number = 200): RuntimeLog[] {
  return db()
    .prepare('SELECT * FROM agent_runtime_logs WHERE task_id = ? ORDER BY ts ASC LIMIT ?')
    .all(taskId, clampInt(limit, 200, 1, 1000)) as unknown as RuntimeLog[];
}

/* ---------------- 通知 ---------------- */

export function createNotification(input: {
  userId: string;
  taskId?: string | null;
  title: string;
  body: string;
}): AgentNotification {
  const row: AgentNotification = {
    id: newRuntimeId('ntf'),
    user_id: String(input.userId || ''),
    task_id: input.taskId ?? null,
    title: String(input.title || '').slice(0, 200),
    body: String(input.body || '').slice(0, 1000),
    read: 0,
    created_at: Date.now(),
  };
  db()
    .prepare('INSERT INTO agent_notifications (id, user_id, task_id, title, body, read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(row.id, row.user_id, row.task_id, row.title, row.body, row.read, row.created_at);
  return row;
}

export function listNotifications(userId: string, opts?: { unreadOnly?: boolean; limit?: number }): AgentNotification[] {
  const limit = clampInt(opts?.limit, 50, 1, 200);
  if (opts?.unreadOnly) {
    return db()
      .prepare('SELECT * FROM agent_notifications WHERE user_id = ? AND read = 0 ORDER BY created_at DESC LIMIT ?')
      .all(userId, limit) as unknown as AgentNotification[];
  }
  return db()
    .prepare('SELECT * FROM agent_notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(userId, limit) as unknown as AgentNotification[];
}

export function markNotificationRead(notificationId: string, userId: string): boolean {
  const res = db()
    .prepare('UPDATE agent_notifications SET read = 1 WHERE id = ? AND user_id = ?')
    .run(notificationId, userId);
  return Number(res.changes) === 1;
}

export function getNotification(notificationId: string): AgentNotification | null {
  const row = db().prepare('SELECT * FROM agent_notifications WHERE id = ?').get(notificationId) as
    | AgentNotification
    | undefined;
  return row ?? null;
}
