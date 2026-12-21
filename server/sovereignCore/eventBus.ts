/**
 * ONE SOVEREIGN INTELLIGENCE · Phase 2 Event-Driven Event Bus & Durable Task State Machine
 *
 * Replaces fragile nested model chains with a persisted, idempotent, monotonic 15-event bus:
 *   TaskCreated | GoalUnderstood | PlanGenerated | AgentAssigned | ToolRequested |
 *   PermissionGranted | ToolExecuted | EvidenceCollected | ResultVerified | MemoryUpdated |
 *   SkillProposed | SkillValidated | TaskCompleted | TaskFailed | RecoveryStarted
 *
 * Guarantees:
 *  - Event persistence in SQLite WAL (`sov_events` + `sov_tasks`).
 *  - Idempotent emission & task creation via `idempotencyKey`.
 *  - Strict legal state transitions + cancellation + deadline timeout enforcement.
 *  - Full cross-session task recovery & event replay.
 */
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSharedSovereignCoreDb } from './db.ts';
import {
  SOVEREIGN_MODULE_VERSIONS,
  type SovereignEventEnvelope,
  type SovereignEventType,
  type SovereignPrincipal,
  type SovereignTaskRecord,
  type SovereignTaskStatus,
} from './types.ts';

type EventListener = (event: SovereignEventEnvelope) => void;

const VALID_TASK_TRANSITIONS: Record<SovereignTaskStatus, ReadonlySet<SovereignTaskStatus>> = {
  created: new Set(['planning', 'running', 'paused', 'cancelled', 'failed']),
  planning: new Set(['running', 'waiting_approval', 'paused', 'cancelled', 'failed']),
  running: new Set(['running', 'waiting_approval', 'paused', 'recovering', 'completed', 'failed', 'cancelled']),
  waiting_approval: new Set(['running', 'paused', 'cancelled', 'failed']),
  paused: new Set(['planning', 'running', 'recovering', 'cancelled', 'failed']),
  recovering: new Set(['planning', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled']),
  completed: new Set(),
  failed: new Set(['recovering', 'cancelled']),
  cancelled: new Set(),
};

export function canTransitionTaskStatus(from: SovereignTaskStatus, to: SovereignTaskStatus): boolean {
  return VALID_TASK_TRANSITIONS[from]?.has(to) ?? false;
}

function hydrateTask(row: Record<string, any>): SovereignTaskRecord {
  return {
    taskId: String(row.task_id),
    sessionId: String(row.session_id),
    ownerId: String(row.owner_id),
    isolationNamespace: String(row.isolation_namespace),
    idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
    goal: String(row.goal),
    status: String(row.status) as SovereignTaskStatus,
    priority: Number(row.priority || 5),
    maxSteps: Number(row.max_steps || 20),
    stepsCompleted: Number(row.steps_completed || 0),
    deadlineAt: Number(row.deadline_at || 0),
    planJson: row.plan_json ? String(row.plan_json) : null,
    checkpointJson: row.checkpoint_json ? String(row.checkpoint_json) : null,
    reportJson: row.report_json ? String(row.report_json) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    recoveryCount: Number(row.recovery_count || 0),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
    finishedAt: row.finished_at !== null && row.finished_at !== undefined ? Number(row.finished_at) : null,
  };
}

function hydrateEvent(row: Record<string, any>): SovereignEventEnvelope {
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(String(row.payload_json || '{}'));
  } catch {}
  return {
    eventId: String(row.event_id),
    seq: Number(row.seq || 0),
    taskId: String(row.task_id),
    sessionId: String(row.session_id),
    ownerId: String(row.owner_id),
    type: String(row.event_type) as SovereignEventType,
    idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
    module: String(row.module || 'kernel') as SovereignEventEnvelope['module'],
    payload,
    createdAt: Number(row.created_at || 0),
  };
}

export class SovereignEventBus {
  public readonly version = SOVEREIGN_MODULE_VERSIONS.eventBus;
  private readonly db: DatabaseSync;
  private readonly listeners = new Map<SovereignEventType | '*', Set<EventListener>>();

  constructor(db?: DatabaseSync) {
    this.db = db || getSharedSovereignCoreDb();
  }

  public subscribe(type: SovereignEventType | '*', listener: EventListener): () => void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  public createTask(input: {
    principal: SovereignPrincipal;
    sessionId: string;
    goal: string;
    idempotencyKey?: string;
    priority?: number;
    maxSteps?: number;
    timeoutMs?: number;
  }): { task: SovereignTaskRecord; deduplicated: boolean } {
    const cleanGoal = String(input.goal || '').trim();
    if (!cleanGoal) throw new Error('Task goal is required.');

    if (input.idempotencyKey) {
      const existing = this.db
        .prepare('SELECT * FROM sov_tasks WHERE owner_id = ? AND idempotency_key = ? LIMIT 1')
        .get(input.principal.userId, input.idempotencyKey) as Record<string, any> | undefined;
      if (existing) {
        return { task: hydrateTask(existing), deduplicated: true };
      }
    }

    const now = Date.now();
    const taskId = `sov_tsk_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const timeoutMs = Math.max(5_000, Math.min(86_400_000, input.timeoutMs ?? 600_000));
    const maxSteps = Math.max(1, Math.min(60, input.maxSteps ?? 20));
    const priority = Math.max(1, Math.min(10, input.priority ?? 5));

    this.db
      .prepare(
        `INSERT INTO sov_tasks
          (task_id, session_id, owner_id, isolation_namespace, idempotency_key, goal, status, priority, max_steps, steps_completed, deadline_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'created', ?, ?, 0, ?, ?, ?)`,
      )
      .run(
        taskId,
        input.sessionId,
        input.principal.userId,
        input.principal.isolationNamespace,
        input.idempotencyKey || null,
        cleanGoal,
        priority,
        maxSteps,
        now + timeoutMs,
        now,
        now,
      );

    const task = this.getTask(taskId)!;
    this.emit({
      taskId,
      sessionId: input.sessionId,
      ownerId: input.principal.userId,
      type: 'TaskCreated',
      module: 'kernel',
      idempotencyKey: `created:${taskId}`,
      payload: { goal: cleanGoal, priority, maxSteps, deadlineAt: task.deadlineAt },
    });

    return { task, deduplicated: false };
  }

  public getTask(taskId: string): SovereignTaskRecord | null {
    const row = this.db.prepare('SELECT * FROM sov_tasks WHERE task_id = ?').get(taskId) as Record<string, any> | undefined;
    return row ? hydrateTask(row) : null;
  }

  public getTaskForOwner(taskId: string, ownerId: string): SovereignTaskRecord | null {
    const row = this.db
      .prepare('SELECT * FROM sov_tasks WHERE task_id = ? AND owner_id = ?')
      .get(taskId, ownerId) as Record<string, any> | undefined;
    return row ? hydrateTask(row) : null;
  }

  public listTasksForOwner(ownerId: string, opts?: { status?: SovereignTaskStatus; limit?: number }): SovereignTaskRecord[] {
    const limit = Math.max(1, Math.min(100, opts?.limit ?? 30));
    const rows = opts?.status
      ? (this.db
          .prepare('SELECT * FROM sov_tasks WHERE owner_id = ? AND status = ? ORDER BY updated_at DESC LIMIT ?')
          .all(ownerId, opts.status, limit) as Array<Record<string, any>>)
      : (this.db
          .prepare('SELECT * FROM sov_tasks WHERE owner_id = ? ORDER BY updated_at DESC LIMIT ?')
          .all(ownerId, limit) as Array<Record<string, any>>);
    return rows.map(hydrateTask);
  }

  public transitionTask(
    taskId: string,
    nextStatus: SovereignTaskStatus,
    patch?: {
      plan?: unknown;
      checkpoint?: unknown;
      report?: unknown;
      lastError?: string | null;
      stepsCompleted?: number;
      incrementRecovery?: boolean;
    },
  ): SovereignTaskRecord {
    const current = this.getTask(taskId);
    if (!current) throw new Error(`Task not found: ${taskId}`);
    if (current.status !== nextStatus && !canTransitionTaskStatus(current.status, nextStatus)) {
      throw new Error(`Illegal task state transition: ${current.status} -> ${nextStatus}`);
    }

    const now = Date.now();
    const isTerminal = nextStatus === 'completed' || nextStatus === 'failed' || nextStatus === 'cancelled';
    const planJson = patch?.plan !== undefined ? JSON.stringify(patch.plan) : current.planJson;
    const checkpointJson = patch?.checkpoint !== undefined ? JSON.stringify(patch.checkpoint) : current.checkpointJson;
    const reportJson = patch?.report !== undefined ? JSON.stringify(patch.report) : current.reportJson;
    const lastError = patch?.lastError !== undefined ? patch.lastError : current.lastError;
    const stepsCompleted = patch?.stepsCompleted !== undefined ? patch.stepsCompleted : current.stepsCompleted;
    const recoveryCount = current.recoveryCount + (patch?.incrementRecovery ? 1 : 0);

    this.db
      .prepare(
        `UPDATE sov_tasks
         SET status = ?, plan_json = ?, checkpoint_json = ?, report_json = ?, last_error = ?,
             steps_completed = ?, recovery_count = ?, updated_at = ?, finished_at = ?
         WHERE task_id = ?`,
      )
      .run(
        nextStatus,
        planJson,
        checkpointJson,
        reportJson,
        lastError,
        stepsCompleted,
        recoveryCount,
        now,
        isTerminal ? now : null,
        taskId,
      );

    return this.getTask(taskId)!;
  }

  public isTaskTimedOut(taskId: string): boolean {
    const task = this.getTask(taskId);
    if (!task) return true;
    return task.deadlineAt > 0 && Date.now() > task.deadlineAt;
  }

  public cancelTask(taskId: string, ownerId: string, reason = 'Cancelled by user'): SovereignTaskRecord {
    const task = this.getTaskForOwner(taskId, ownerId);
    if (!task) throw new Error('Task not found or access denied');
    if (task.status === 'completed' || task.status === 'cancelled') return task;
    const updated = this.transitionTask(taskId, 'cancelled', { lastError: reason });
    this.emit({
      taskId,
      sessionId: task.sessionId,
      ownerId: task.ownerId,
      type: 'TaskFailed',
      module: 'kernel',
      payload: { cancelled: true, reason },
    });
    return updated;
  }

  public startRecovery(taskId: string, ownerId: string, reason: string): SovereignTaskRecord {
    const task = this.getTaskForOwner(taskId, ownerId);
    if (!task) throw new Error('Task not found or access denied');
    if (task.status === 'completed' || task.status === 'cancelled') {
      throw new Error(`Cannot recover terminal task in status ${task.status}`);
    }
    const updated = this.transitionTask(taskId, 'recovering', {
      lastError: null,
      incrementRecovery: true,
    });
    this.emit({
      taskId,
      sessionId: task.sessionId,
      ownerId: task.ownerId,
      type: 'RecoveryStarted',
      module: 'eventBus',
      payload: { reason, recoveryCount: updated.recoveryCount, fromCheckpoint: Boolean(task.checkpointJson) },
    });
    return updated;
  }

  public emit<T extends Record<string, unknown>>(input: {
    taskId: string;
    sessionId: string;
    ownerId: string;
    type: SovereignEventType;
    module: SovereignEventEnvelope['module'];
    payload: T;
    idempotencyKey?: string;
  }): { event: SovereignEventEnvelope<T>; deduplicated: boolean } {
    if (input.idempotencyKey) {
      const existing = this.db
        .prepare('SELECT * FROM sov_events WHERE task_id = ? AND idempotency_key = ? LIMIT 1')
        .get(input.taskId, input.idempotencyKey) as Record<string, any> | undefined;
      if (existing) {
        return { event: hydrateEvent(existing) as SovereignEventEnvelope<T>, deduplicated: true };
      }
    }

    const maxSeqRow = this.db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM sov_events WHERE task_id = ?')
      .get(input.taskId) as { max_seq?: number } | undefined;
    const seq = Number(maxSeqRow?.max_seq || 0) + 1;
    const now = Date.now();
    const eventId = `sov_ev_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;

    this.db
      .prepare(
        `INSERT INTO sov_events
          (event_id, seq, task_id, session_id, owner_id, event_type, idempotency_key, module, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        eventId,
        seq,
        input.taskId,
        input.sessionId,
        input.ownerId,
        input.type,
        input.idempotencyKey || null,
        input.module,
        JSON.stringify(input.payload || {}),
        now,
      );

    const envelope: SovereignEventEnvelope<T> = {
      eventId,
      seq,
      taskId: input.taskId,
      sessionId: input.sessionId,
      ownerId: input.ownerId,
      type: input.type,
      idempotencyKey: input.idempotencyKey || null,
      module: input.module,
      payload: input.payload,
      createdAt: now,
    };

    for (const key of [input.type, '*'] as const) {
      const set = this.listeners.get(key);
      if (set) {
        for (const fn of set) {
          try {
            fn(envelope);
          } catch {
            // Listener isolation: one failing subscriber never corrupts the event bus
          }
        }
      }
    }

    return { event: envelope, deduplicated: false };
  }

  public getTaskEvents(taskId: string, afterSeq = 0): SovereignEventEnvelope[] {
    const rows = this.db
      .prepare('SELECT * FROM sov_events WHERE task_id = ? AND seq > ? ORDER BY seq ASC')
      .all(taskId, afterSeq) as Array<Record<string, any>>;
    return rows.map(hydrateEvent);
  }
}
