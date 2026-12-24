/**
 * J.A.R.V.I.S. — Unified Durable Task Ledger, Disconnect-Resume, Episodic Memory & Playbooks
 *
 * Persists ALL Jarvis autonomous/computer-use tasks into the existing SQLite WAL runtime database
 * (`server/agentRuntime/runtimeDb.ts` → `one_ai.db`) — zero extra DB files:
 *   • `jarvis_durable_tasks`: full lifecycle, TaskContract, checkpoint, taint state, pending confirm
 *   • `jarvis_task_events`:   sequenced SSE event journal enabling lossless disconnect/reconnect replay
 *   • `jarvis_episodic_ledger`: past task memories (what worked, what failed, lessons learned)
 *   • `jarvis_procedural_playbooks`: reusable skill templates distilled from verified executions
 */
import crypto from 'node:crypto';
import { getRuntimeDb } from '../agentRuntime/runtimeDb.ts';
import type { TaskContract, TaskStepReceipt, TaskTerminalStatus } from './jarvisTaskContract.ts';
import { createCleanTaintState, parseTaint, serializeTaint, type TaintState } from './jarvisSecurity.ts';

export type DurableTaskRunStatus =
  | 'running'
  | 'awaiting_confirm'
  | 'awaiting_human'
  | 'paused'
  | 'completed_verified'
  | 'completed_unverified'
  | 'partial'
  | 'failed'
  | 'cancelled';

export interface PendingConfirmPayload {
  step: number;
  action: string;
  args: Record<string, unknown>;
  batch?: Array<{ action: string; args: Record<string, unknown> }>;
  reason: string;
  riskTier: string;
  requestedAt: number;
}

export interface DurableTaskCheckpoint {
  nextStep: number;
  history: TaskStepReceipt[];
  lastFrontmostApp?: string;
}

export interface JarvisDurableTaskRecord {
  id: string;
  userId: string;
  channelHint: string;
  goal: string;
  contract: TaskContract;
  status: DurableTaskRunStatus;
  ok: boolean;
  verified: boolean;
  needsHuman: boolean;
  summary: string;
  checkpoint: DurableTaskCheckpoint;
  taint: TaintState;
  pendingConfirm: PendingConfirmPayload | null;
  stepsExecuted: number;
  maxSteps: number;
  eventSeq: number;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
}

export interface JarvisTaskEventRecord {
  taskId: string;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  ts: number;
}

export interface EpisodicMemoryRecord {
  id: string;
  userId: string;
  taskId: string;
  goal: string;
  intentCategory: string;
  terminalStatus: TaskTerminalStatus;
  summary: string;
  lessons: string;
  appsUsed: string[];
  riskScore: number;
  durationMs: number;
  createdAt: number;
}

export interface ProceduralPlaybookRecord {
  id: string;
  userId: string;
  signatureKey: string;
  title: string;
  intentCategory: string;
  stepsSummary: string[];
  successCount: number;
  failCount: number;
  lastStatus: string;
  lastUsedAt: number;
}

let schemaReady = false;

function ensureSchema() {
  if (schemaReady) return;
  const db = getRuntimeDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS jarvis_durable_tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      channel_hint TEXT NOT NULL DEFAULT '',
      goal TEXT NOT NULL,
      contract_json TEXT NOT NULL,
      status TEXT NOT NULL,
      ok INTEGER NOT NULL DEFAULT 0,
      verified INTEGER NOT NULL DEFAULT 0,
      needs_human INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL DEFAULT '',
      checkpoint_json TEXT NOT NULL,
      taint_json TEXT NOT NULL,
      pending_confirm_json TEXT,
      steps_executed INTEGER NOT NULL DEFAULT 0,
      max_steps INTEGER NOT NULL DEFAULT 7,
      event_seq INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      finished_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_jarvis_durable_tasks_user ON jarvis_durable_tasks(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_jarvis_durable_tasks_status ON jarvis_durable_tasks(status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS jarvis_task_events (
      task_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      ts INTEGER NOT NULL,
      PRIMARY KEY (task_id, seq)
    );

    CREATE TABLE IF NOT EXISTS jarvis_episodic_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      goal TEXT NOT NULL,
      intent_category TEXT NOT NULL,
      terminal_status TEXT NOT NULL,
      summary TEXT NOT NULL,
      lessons TEXT NOT NULL DEFAULT '',
      apps_used_json TEXT NOT NULL DEFAULT '[]',
      risk_score REAL NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_jarvis_episodic_user ON jarvis_episodic_ledger(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS jarvis_procedural_playbooks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      signature_key TEXT NOT NULL,
      title TEXT NOT NULL,
      intent_category TEXT NOT NULL,
      steps_json TEXT NOT NULL,
      success_count INTEGER NOT NULL DEFAULT 0,
      fail_count INTEGER NOT NULL DEFAULT 0,
      last_status TEXT NOT NULL DEFAULT '',
      last_used_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE (user_id, signature_key)
    );
  `);
  schemaReady = true;
}

/** Reset cached schema flag when tests switch runtime DB path. */
export function resetJarvisDurableSchemaForTests(): void {
  schemaReady = false;
}

function rowToTask(row: any): JarvisDurableTaskRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    channelHint: String(row.channel_hint || ''),
    goal: String(row.goal),
    contract: JSON.parse(String(row.contract_json)) as TaskContract,
    status: String(row.status) as DurableTaskRunStatus,
    ok: Boolean(row.ok),
    verified: Boolean(row.verified),
    needsHuman: Boolean(row.needs_human),
    summary: String(row.summary || ''),
    checkpoint: JSON.parse(String(row.checkpoint_json)) as DurableTaskCheckpoint,
    taint: parseTaint(row.taint_json ? String(row.taint_json) : null),
    pendingConfirm: row.pending_confirm_json ? (JSON.parse(String(row.pending_confirm_json)) as PendingConfirmPayload) : null,
    stepsExecuted: Number(row.steps_executed) || 0,
    maxSteps: Number(row.max_steps) || 7,
    eventSeq: Number(row.event_seq) || 0,
    error: row.error ? String(row.error) : null,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    finishedAt: row.finished_at != null ? Number(row.finished_at) : null,
  };
}

export function makeActionIdempotencyKey(
  taskId: string,
  step: number,
  action: string,
  args: Record<string, unknown>,
): string {
  const payload = JSON.stringify({ taskId, step, action, args });
  return `idk_${crypto.createHash('sha256').update(payload).digest('hex').slice(0, 24)}`;
}

export function createDurableTask(opts: {
  userId: string;
  channelHint?: string;
  goal: string;
  contract: TaskContract;
}): JarvisDurableTaskRecord {
  ensureSchema();
  const db = getRuntimeDb();
  const id = `jt_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const now = Date.now();
  const checkpoint: DurableTaskCheckpoint = { nextStep: 1, history: [] };
  const taint = createCleanTaintState();

  db.prepare(
    `INSERT INTO jarvis_durable_tasks
      (id, user_id, channel_hint, goal, contract_json, status, ok, verified, needs_human, summary,
       checkpoint_json, taint_json, pending_confirm_json, steps_executed, max_steps, event_seq, error, created_at, updated_at, finished_at)
     VALUES (?, ?, ?, ?, ?, 'running', 0, 0, 0, '', ?, ?, NULL, 0, ?, 0, NULL, ?, ?, NULL)`,
  ).run(
    id,
    opts.userId,
    opts.channelHint || '',
    opts.goal,
    JSON.stringify(opts.contract),
    JSON.stringify(checkpoint),
    serializeTaint(taint),
    opts.contract.maxSteps,
    now,
    now,
  );
  return getDurableTask(id)!;
}

export function getDurableTask(taskId: string): JarvisDurableTaskRecord | null {
  ensureSchema();
  const db = getRuntimeDb();
  const row = db.prepare('SELECT * FROM jarvis_durable_tasks WHERE id = ?').get(taskId);
  return row ? rowToTask(row) : null;
}

export function listDurableTasks(userId: string, limit = 25): JarvisDurableTaskRecord[] {
  ensureSchema();
  const db = getRuntimeDb();
  const rows = db
    .prepare('SELECT * FROM jarvis_durable_tasks WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?')
    .all(userId, Math.max(1, Math.min(100, limit)));
  return rows.map(rowToTask);
}

export function updateDurableTaskCheckpoint(opts: {
  taskId: string;
  status?: DurableTaskRunStatus;
  checkpoint: DurableTaskCheckpoint;
  taint: TaintState;
  stepsExecuted: number;
  summary?: string;
}): void {
  ensureSchema();
  const db = getRuntimeDb();
  const now = Date.now();
  db.prepare(
    `UPDATE jarvis_durable_tasks
     SET status = COALESCE(?, status),
         checkpoint_json = ?,
         taint_json = ?,
         steps_executed = ?,
         summary = COALESCE(?, summary),
         pending_confirm_json = NULL,
         updated_at = ?
     WHERE id = ?`,
  ).run(
    opts.status ?? null,
    JSON.stringify(opts.checkpoint),
    serializeTaint(opts.taint),
    opts.stepsExecuted,
    opts.summary ?? null,
    now,
    opts.taskId,
  );
}

export function setDurableTaskPendingConfirm(taskId: string, payload: PendingConfirmPayload, summary: string): void {
  ensureSchema();
  const db = getRuntimeDb();
  db.prepare(
    `UPDATE jarvis_durable_tasks
     SET status = 'awaiting_confirm',
         needs_human = 1,
         pending_confirm_json = ?,
         summary = ?,
         updated_at = ?
     WHERE id = ?`,
  ).run(JSON.stringify(payload), summary, Date.now(), taskId);
}

export function clearDurableTaskPendingConfirm(taskId: string): void {
  ensureSchema();
  const db = getRuntimeDb();
  db.prepare(
    `UPDATE jarvis_durable_tasks
     SET status = 'running',
         needs_human = 0,
         pending_confirm_json = NULL,
         updated_at = ?
     WHERE id = ?`,
  ).run(Date.now(), taskId);
}

export function finalizeDurableTask(opts: {
  taskId: string;
  status: DurableTaskRunStatus;
  ok: boolean;
  verified: boolean;
  needsHuman: boolean;
  summary: string;
  error?: string | null;
}): void {
  ensureSchema();
  const db = getRuntimeDb();
  const now = Date.now();
  const isFinal =
    opts.status === 'completed_verified' ||
    opts.status === 'completed_unverified' ||
    opts.status === 'partial' ||
    opts.status === 'failed' ||
    opts.status === 'cancelled';
  db.prepare(
    `UPDATE jarvis_durable_tasks
     SET status = ?,
         ok = ?,
         verified = ?,
         needs_human = ?,
         summary = ?,
         error = ?,
         pending_confirm_json = NULL,
         updated_at = ?,
         finished_at = CASE WHEN ? THEN ? ELSE finished_at END
     WHERE id = ?`,
  ).run(
    opts.status,
    opts.ok ? 1 : 0,
    opts.verified ? 1 : 0,
    opts.needsHuman ? 1 : 0,
    opts.summary,
    opts.error ?? null,
    now,
    isFinal ? 1 : 0,
    now,
    opts.taskId,
  );
}

export function appendTaskEvent(
  taskId: string,
  type: string,
  payload: Record<string, unknown>,
): JarvisTaskEventRecord {
  ensureSchema();
  const db = getRuntimeDb();
  const now = Date.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT event_seq FROM jarvis_durable_tasks WHERE id = ?').get(taskId) as
      | { event_seq?: number }
      | undefined;
    const seq = (Number(row?.event_seq) || 0) + 1;
    db.prepare('UPDATE jarvis_durable_tasks SET event_seq = ?, updated_at = ? WHERE id = ?').run(seq, now, taskId);
    const persistedPayload: Record<string, unknown> = { ...payload };
    if (typeof persistedPayload.screenshotBase64 === 'string') {
      persistedPayload.screenshotBytes = persistedPayload.screenshotBase64.length;
      persistedPayload.screenshotRedactedForPrivacy = true;
      delete persistedPayload.screenshotBase64;
    }
    db.prepare(
      'INSERT INTO jarvis_task_events (task_id, seq, type, payload_json, ts) VALUES (?, ?, ?, ?, ?)',
    ).run(taskId, seq, type, JSON.stringify(persistedPayload), now);
    db.exec('COMMIT');
    return { taskId, seq, type, payload, ts: now };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw err;
  }
}

export function getTaskEventsAfter(taskId: string, afterSeq = 0): JarvisTaskEventRecord[] {
  ensureSchema();
  const db = getRuntimeDb();
  const rows = db
    .prepare('SELECT task_id, seq, type, payload_json, ts FROM jarvis_task_events WHERE task_id = ? AND seq > ? ORDER BY seq ASC')
    .all(taskId, Math.max(0, Math.floor(afterSeq)));
  return rows.map((r: any) => ({
    taskId: String(r.task_id),
    seq: Number(r.seq),
    type: String(r.type),
    payload: JSON.parse(String(r.payload_json || '{}')),
    ts: Number(r.ts),
  }));
}

/**
 * Boot-time crash recovery: any task left in `running` when the server died is transitioned
 * cleanly to `paused` with its full checkpoint intact so the user can inspect or resume it.
 */
export function recoverOrphanedJarvisTasksOnBoot(): number {
  ensureSchema();
  const db = getRuntimeDb();
  const res = db
    .prepare(
      `UPDATE jarvis_durable_tasks
       SET status = 'paused',
           summary = CASE WHEN summary = '' THEN '服务重启，任务已保存断点等待续跑。' ELSE summary END,
           updated_at = ?
       WHERE status = 'running'`,
    )
    .run(Date.now());
  return Number(res.changes || 0);
}

// ---------------------------------------------------------------------------
// Episodic Task Memory & Procedural Playbook Library
// ---------------------------------------------------------------------------

function tokenizeForRecall(text: string): string[] {
  const s = String(text || '').toLowerCase();
  const words = s.match(/[\u4e00-\u9fff]{2,}|[a-z0-9]{2,}/g) || [];
  const bigrams: string[] = [];
  for (const w of words) {
    if (/^[\u4e00-\u9fff]+$/.test(w) && w.length >= 3) {
      for (let i = 0; i <= w.length - 2; i++) bigrams.push(w.slice(i, i + 2));
    }
  }
  return [...new Set([...words, ...bigrams])].slice(0, 32);
}

export function recordEpisodicOutcome(opts: {
  userId: string;
  taskId: string;
  goal: string;
  intentCategory: string;
  terminalStatus: TaskTerminalStatus;
  summary: string;
  lessons?: string;
  appsUsed?: string[];
  riskScore?: number;
  durationMs?: number;
}): void {
  ensureSchema();
  const db = getRuntimeDb();
  const id = `ep_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  db.prepare(
    `INSERT INTO jarvis_episodic_ledger
      (id, user_id, task_id, goal, intent_category, terminal_status, summary, lessons, apps_used_json, risk_score, duration_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    opts.userId,
    opts.taskId,
    opts.goal.slice(0, 500),
    opts.intentCategory,
    opts.terminalStatus,
    opts.summary.slice(0, 600),
    (opts.lessons || '').slice(0, 400),
    JSON.stringify((opts.appsUsed || []).slice(0, 10)),
    Number(opts.riskScore) || 0,
    Math.max(0, Math.floor(opts.durationMs || 0)),
    Date.now(),
  );
}

export function recallRelevantEpisodes(userId: string, goal: string, limit = 4): EpisodicMemoryRecord[] {
  ensureSchema();
  const db = getRuntimeDb();
  const rows = db
    .prepare('SELECT * FROM jarvis_episodic_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT 60')
    .all(userId);
  const queryTokens = tokenizeForRecall(goal);
  const scored = rows.map((r: any) => {
    const hay = `${r.goal} ${r.intent_category} ${r.summary} ${r.lessons}`.toLowerCase();
    let score = 0;
    for (const tok of queryTokens) {
      if (hay.includes(tok)) score += tok.length >= 3 ? 2 : 1;
    }
    if (String(r.terminal_status) === 'completed_verified') score += 0.5;
    return { row: r, score };
  });
  return scored
    .filter((x) => x.score > 0 || queryTokens.length === 0)
    .sort((a, b) => b.score - a.score || Number(b.row.created_at) - Number(a.row.created_at))
    .slice(0, limit)
    .map(({ row }) => ({
      id: String(row.id),
      userId: String(row.user_id),
      taskId: String(row.task_id),
      goal: String(row.goal),
      intentCategory: String(row.intent_category),
      terminalStatus: String(row.terminal_status) as TaskTerminalStatus,
      summary: String(row.summary),
      lessons: String(row.lessons || ''),
      appsUsed: JSON.parse(String(row.apps_used_json || '[]')),
      riskScore: Number(row.risk_score) || 0,
      durationMs: Number(row.duration_ms) || 0,
      createdAt: Number(row.created_at) || 0,
    }));
}

export function recordProceduralPlaybook(opts: {
  userId: string;
  intentCategory: string;
  goal: string;
  history: TaskStepReceipt[];
  succeeded: boolean;
  lastStatus: string;
}): void {
  if (opts.history.length === 0) return;
  ensureSchema();
  const db = getRuntimeDb();
  const stepsSummary = opts.history
    .filter((h) => h.ok)
    .map((h) => h.action)
    .slice(0, 8);
  if (stepsSummary.length === 0 && opts.succeeded) return;
  const sigSeed = `${opts.intentCategory}:${stepsSummary.join('>') || opts.goal.slice(0, 40)}`;
  const signatureKey = crypto.createHash('sha1').update(sigSeed).digest('hex').slice(0, 16);
  const now = Date.now();
  const existing = db
    .prepare('SELECT id, success_count, fail_count FROM jarvis_procedural_playbooks WHERE user_id = ? AND signature_key = ?')
    .get(opts.userId, signatureKey) as { id: string; success_count: number; fail_count: number } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE jarvis_procedural_playbooks
       SET success_count = ?, fail_count = ?, last_status = ?, last_used_at = ?, steps_json = ?
       WHERE id = ?`,
    ).run(
      Number(existing.success_count) + (opts.succeeded ? 1 : 0),
      Number(existing.fail_count) + (opts.succeeded ? 0 : 1),
      opts.lastStatus,
      now,
      JSON.stringify(stepsSummary),
      existing.id,
    );
  } else {
    db.prepare(
      `INSERT INTO jarvis_procedural_playbooks
        (id, user_id, signature_key, title, intent_category, steps_json, success_count, fail_count, last_status, last_used_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `pb_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      opts.userId,
      signatureKey,
      opts.goal.slice(0, 80),
      opts.intentCategory,
      JSON.stringify(stepsSummary),
      opts.succeeded ? 1 : 0,
      opts.succeeded ? 0 : 1,
      opts.lastStatus,
      now,
      now,
    );
  }
}

export function recallMatchingPlaybooks(
  userId: string,
  intentCategory: string,
  goal: string,
  limit = 3,
): ProceduralPlaybookRecord[] {
  ensureSchema();
  const db = getRuntimeDb();
  const rows = db
    .prepare(
      `SELECT * FROM jarvis_procedural_playbooks
       WHERE user_id = ? AND (intent_category = ? OR success_count > 0)
       ORDER BY success_count DESC, last_used_at DESC LIMIT 20`,
    )
    .all(userId, intentCategory);
  const queryTokens = tokenizeForRecall(goal);
  return rows
    .map((r: any) => {
      let score = String(r.intent_category) === intentCategory ? 3 : 0;
      const hay = String(r.title || '').toLowerCase();
      for (const tok of queryTokens) {
        if (hay.includes(tok)) score += 1;
      }
      score += Math.min(2, Number(r.success_count || 0) * 0.4);
      return { row: r, score };
    })
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ row }) => ({
      id: String(row.id),
      userId: String(row.user_id),
      signatureKey: String(row.signature_key),
      title: String(row.title),
      intentCategory: String(row.intent_category),
      stepsSummary: JSON.parse(String(row.steps_json || '[]')),
      successCount: Number(row.success_count) || 0,
      failCount: Number(row.fail_count) || 0,
      lastStatus: String(row.last_status || ''),
      lastUsedAt: Number(row.last_used_at) || 0,
    }));
}
