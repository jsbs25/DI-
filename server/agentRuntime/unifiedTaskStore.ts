/**
 * ONE AUTONOMOUS RUNTIME · M3 Unified Task State Machine
 *
 * Converges chat, visible browser, voice background delegation, and MCP jobs
 * onto a single durable state machine with:
 * - Idempotency key deduplication (prevents duplicate writes on network retry)
 * - Checkpoint persistence (pause/wait-for-confirm/resume without losing steps)
 * - Hard step-cap enforcement (blocks infinite loops cleanly)
 * - Strict userId ownership isolation
 */
import type { DatabaseSync } from 'node:sqlite';
import { getRuntimeDb, newRuntimeId, parseJsonSafe, stringifyJsonSafe } from './runtimeDb.ts';

export type UnifiedTaskChannel = 'chat' | 'browser' | 'voice' | 'background' | 'mcp';

export type UnifiedTaskStatus =
  | 'queued'
  | 'running'
  | 'waiting_confirm'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface UnifiedTaskCheckpoint {
  step: number;
  phase: string;
  cursor?: string;
  notes?: string;
  data?: Record<string, unknown>;
  savedAt: number;
}

export interface UnifiedTaskPendingConfirm {
  action: string;
  reason: string;
  riskLevel: 'medium' | 'high';
  requestedAt: number;
}

export interface UnifiedAgentTask {
  id: string;
  userId: string;
  idempotencyKey: string | null;
  channel: UnifiedTaskChannel;
  title: string;
  goal: string;
  status: UnifiedTaskStatus;
  stepsExecuted: number;
  maxSteps: number;
  checkpoint: UnifiedTaskCheckpoint | null;
  pendingConfirm: UnifiedTaskPendingConfirm | null;
  result: unknown;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
}

interface UnifiedTaskRow {
  id: string;
  user_id: string;
  idempotency_key: string | null;
  channel: string;
  title: string;
  goal: string;
  status: string;
  steps_executed: number;
  max_steps: number;
  checkpoint_json: string | null;
  pending_confirm_json: string | null;
  result_json: string | null;
  error: string | null;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
}

const VALID_TRANSITIONS: Record<UnifiedTaskStatus, Set<UnifiedTaskStatus>> = {
  queued: new Set(['running', 'waiting_confirm', 'paused', 'cancelled', 'failed']),
  running: new Set(['running', 'waiting_confirm', 'paused', 'completed', 'failed', 'cancelled']),
  // A server-issued, owner-checked one-time confirmation may directly complete a tool action.
  // Generic state-only resume remains separate and only transitions to running.
  waiting_confirm: new Set(['running', 'paused', 'completed', 'cancelled', 'failed']),
  paused: new Set(['running', 'cancelled', 'failed']),
  completed: new Set(),
  failed: new Set(['running']),
  cancelled: new Set(),
};

export function canTransitionUnifiedStatus(from: UnifiedTaskStatus, to: UnifiedTaskStatus): boolean {
  return VALID_TRANSITIONS[from]?.has(to) ?? false;
}

let initializedForDb: DatabaseSync | null = null;

function ensureUnifiedTaskTable(db: DatabaseSync): void {
  if (initializedForDb === db) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS unified_agent_tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      idempotency_key TEXT,
      channel TEXT NOT NULL DEFAULT 'chat',
      title TEXT NOT NULL DEFAULT '',
      goal TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'queued',
      steps_executed INTEGER NOT NULL DEFAULT 0,
      max_steps INTEGER NOT NULL DEFAULT 12,
      checkpoint_json TEXT,
      pending_confirm_json TEXT,
      result_json TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      finished_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_unified_agent_tasks_idem
      ON unified_agent_tasks (user_id, idempotency_key)
      WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_unified_agent_tasks_user
      ON unified_agent_tasks (user_id, updated_at DESC);
  `);
  initializedForDb = db;
}

function hydrateRow(row: UnifiedTaskRow): UnifiedAgentTask {
  return {
    id: row.id,
    userId: row.user_id,
    idempotencyKey: row.idempotency_key,
    channel: (row.channel as UnifiedTaskChannel) || 'chat',
    title: row.title,
    goal: row.goal,
    status: (row.status as UnifiedTaskStatus) || 'queued',
    stepsExecuted: row.steps_executed,
    maxSteps: row.max_steps,
    checkpoint: parseJsonSafe<UnifiedTaskCheckpoint>(row.checkpoint_json),
    pendingConfirm: parseJsonSafe<UnifiedTaskPendingConfirm>(row.pending_confirm_json),
    result: parseJsonSafe<unknown>(row.result_json),
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
  };
}

export function createOrReuseUnifiedTask(input: {
  userId: string;
  goal: string;
  title?: string;
  channel?: UnifiedTaskChannel;
  idempotencyKey?: string;
  maxSteps?: number;
}): { task: UnifiedAgentTask; deduplicated: boolean } {
  const db = getRuntimeDb();
  ensureUnifiedTaskTable(db);

  const idem = input.idempotencyKey?.trim() || null;
  if (idem) {
    const existing = db
      .prepare('SELECT * FROM unified_agent_tasks WHERE user_id = ? AND idempotency_key = ? LIMIT 1')
      .get(input.userId, idem) as unknown as UnifiedTaskRow | undefined;
    if (existing) {
      return { task: hydrateRow(existing), deduplicated: true };
    }
  }

  const now = Date.now();
  const id = newRuntimeId('utask');
  const goal = String(input.goal || '').trim().slice(0, 2000);
  const title = (input.title?.trim() || goal.slice(0, 64) || 'Autonomous Task').slice(0, 120);
  const channel: UnifiedTaskChannel = input.channel || 'chat';
  const maxSteps = Math.max(1, Math.min(30, input.maxSteps ?? 12));

  db.prepare(
    `INSERT INTO unified_agent_tasks
      (id, user_id, idempotency_key, channel, title, goal, status, steps_executed, max_steps, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?)`,
  ).run(id, input.userId, idem, channel, title, goal, maxSteps, now, now);

  const row = db
    .prepare('SELECT * FROM unified_agent_tasks WHERE id = ?')
    .get(id) as unknown as UnifiedTaskRow;
  return { task: hydrateRow(row), deduplicated: false };
}

export function getUnifiedTaskForUser(userId: string, taskId: string): UnifiedAgentTask | null {
  const db = getRuntimeDb();
  ensureUnifiedTaskTable(db);
  const row = db
    .prepare('SELECT * FROM unified_agent_tasks WHERE id = ? AND user_id = ? LIMIT 1')
    .get(taskId, userId) as unknown as UnifiedTaskRow | undefined;
  return row ? hydrateRow(row) : null;
}

export function listUnifiedTasksForUser(userId: string, limit = 30): UnifiedAgentTask[] {
  const db = getRuntimeDb();
  ensureUnifiedTaskTable(db);
  const clamped = Math.max(1, Math.min(100, limit));
  const rows = db
    .prepare('SELECT * FROM unified_agent_tasks WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?')
    .all(userId, clamped) as unknown as UnifiedTaskRow[];
  return rows.map(hydrateRow);
}

export function recordUnifiedTaskCheckpoint(input: {
  userId: string;
  taskId: string;
  phase: string;
  notes?: string;
  cursor?: string;
  data?: Record<string, unknown>;
  nextStatus?: UnifiedTaskStatus;
  pendingConfirm?: UnifiedTaskPendingConfirm | null;
  incrementStep?: boolean;
}): { ok: boolean; task?: UnifiedAgentTask; error?: string } {
  const db = getRuntimeDb();
  ensureUnifiedTaskTable(db);
  const current = getUnifiedTaskForUser(input.userId, input.taskId);
  if (!current) return { ok: false, error: 'task_not_found' };

  const nextSteps = current.stepsExecuted + (input.incrementStep === false ? 0 : 1);
  let targetStatus: UnifiedTaskStatus = input.nextStatus || 'running';

  // Hard step-cap guard: pause instead of looping infinitely
  if (nextSteps >= current.maxSteps && targetStatus === 'running') {
    targetStatus = 'paused';
  }

  if (current.status !== targetStatus && !canTransitionUnifiedStatus(current.status, targetStatus)) {
    return { ok: false, error: `invalid_transition:${current.status}->${targetStatus}` };
  }

  const now = Date.now();
  const checkpoint: UnifiedTaskCheckpoint = {
    step: nextSteps,
    phase: input.phase,
    cursor: input.cursor,
    notes: input.notes,
    data: input.data,
    savedAt: now,
  };
  const finishedAt =
    targetStatus === 'completed' || targetStatus === 'failed' || targetStatus === 'cancelled'
      ? now
      : null;

  db.prepare(
    `UPDATE unified_agent_tasks
     SET status = ?, steps_executed = ?, checkpoint_json = ?, pending_confirm_json = ?,
         updated_at = ?, finished_at = COALESCE(?, finished_at)
     WHERE id = ? AND user_id = ?`,
  ).run(
    targetStatus,
    nextSteps,
    stringifyJsonSafe(checkpoint),
    input.pendingConfirm === undefined
      ? stringifyJsonSafe(current.pendingConfirm)
      : stringifyJsonSafe(input.pendingConfirm),
    now,
    finishedAt,
    input.taskId,
    input.userId,
  );

  return { ok: true, task: getUnifiedTaskForUser(input.userId, input.taskId) || undefined };
}

export function resumeUnifiedTask(input: {
  userId: string;
  taskId: string;
  approved?: boolean;
  extendMaxSteps?: number;
}): { ok: boolean; task?: UnifiedAgentTask; error?: string } {
  const db = getRuntimeDb();
  ensureUnifiedTaskTable(db);
  const current = getUnifiedTaskForUser(input.userId, input.taskId);
  if (!current) return { ok: false, error: 'task_not_found' };

  const now = Date.now();
  if (current.status === 'waiting_confirm') {
    if (input.approved === false) {
      db.prepare(
        `UPDATE unified_agent_tasks
         SET status = 'cancelled', pending_confirm_json = NULL, error = 'user_rejected_confirmation',
             updated_at = ?, finished_at = ?
         WHERE id = ? AND user_id = ?`,
      ).run(now, now, input.taskId, input.userId);
      return { ok: true, task: getUnifiedTaskForUser(input.userId, input.taskId) || undefined };
    }
    db.prepare(
      `UPDATE unified_agent_tasks
       SET status = 'running', pending_confirm_json = NULL, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(now, input.taskId, input.userId);
    return { ok: true, task: getUnifiedTaskForUser(input.userId, input.taskId) || undefined };
  }

  if (current.status === 'paused' || current.status === 'failed' || current.status === 'queued') {
    const newMax =
      typeof input.extendMaxSteps === 'number' && input.extendMaxSteps > current.maxSteps
        ? Math.min(40, input.extendMaxSteps)
        : Math.max(current.maxSteps, current.stepsExecuted + 4);
    db.prepare(
      `UPDATE unified_agent_tasks
       SET status = 'running', max_steps = ?, error = NULL, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(newMax, now, input.taskId, input.userId);
    return { ok: true, task: getUnifiedTaskForUser(input.userId, input.taskId) || undefined };
  }

  return { ok: false, error: `cannot_resume_from:${current.status}` };
}

export function completeOrCancelUnifiedTask(input: {
  userId: string;
  taskId: string;
  status: 'completed' | 'failed' | 'cancelled';
  result?: unknown;
  error?: string;
}): { ok: boolean; task?: UnifiedAgentTask; error?: string } {
  const db = getRuntimeDb();
  ensureUnifiedTaskTable(db);
  const current = getUnifiedTaskForUser(input.userId, input.taskId);
  if (!current) return { ok: false, error: 'task_not_found' };
  if (!canTransitionUnifiedStatus(current.status, input.status)) {
    return { ok: false, error: `invalid_transition:${current.status}->${input.status}` };
  }
  const now = Date.now();
  db.prepare(
    `UPDATE unified_agent_tasks
     SET status = ?, pending_confirm_json = NULL, result_json = ?, error = ?,
         updated_at = ?, finished_at = ?
     WHERE id = ? AND user_id = ?`,
  ).run(
    input.status,
    input.result !== undefined ? stringifyJsonSafe(input.result) : null,
    input.error || null,
    now,
    now,
    input.taskId,
    input.userId,
  );
  return { ok: true, task: getUnifiedTaskForUser(input.userId, input.taskId) || undefined };
}
