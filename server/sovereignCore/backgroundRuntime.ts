/**
 * J.A.R.V.I.S. Sovereign Background Runtime
 *
 * Bridges authenticated Sovereign goals into the existing durable Agent Runtime:
 * SQLite queue -> lease/heartbeat -> Sovereign event/checkpoint DB -> notification.
 * This module does not create a second worker or bypass the existing runtime guards.
 */
import { createHash } from 'node:crypto';
import type { RuntimeTask } from '../agentRuntime/runtimeDb.ts';
import { getRuntimeDb, isRuntimeEnabled, parseJsonSafe } from '../agentRuntime/runtimeDb.ts';
import { enqueue, getTask, listTasks } from '../agentRuntime/taskQueue.ts';
import type { ExecutorContext } from '../agentRuntime/worker.ts';
import { buildPrincipal } from './securityGovernance.ts';
import { getSharedSovereignKernel, type OneSovereignKernel } from './kernel.ts';
import type { SovereignPrincipal, SovereignTaskRecord } from './types.ts';
import { discoverAndProposeToolPlaybook } from './toolScout.ts';

const SOVEREIGN_RUNTIME_SCHEMA = 'one.sovereign.runtime.v1';

interface SovereignRuntimePayload {
  schema: typeof SOVEREIGN_RUNTIME_SCHEMA;
  action: 'run' | 'resume' | 'discover_skill';
  memberNumber?: string;
  sessionId: string;
  goal?: string;
  sovereignTaskId?: string;
  enableLiveWeb: boolean;
  lang: 'zh' | 'en';
}

export interface QueueSovereignGoalInput {
  principal: SovereignPrincipal;
  goal: string;
  sessionId?: string;
  requestKey?: string;
  enableLiveWeb?: boolean;
  lang?: 'zh' | 'en';
  priority?: number;
}

export interface QueueSovereignResumeInput {
  principal: SovereignPrincipal;
  sovereignTaskId: string;
  sessionId?: string;
  requestKey?: string;
  enableLiveWeb?: boolean;
  lang?: 'zh' | 'en';
  priority?: number;
}

export interface QueueSovereignSkillDiscoveryInput {
  principal: SovereignPrincipal;
  goal: string;
  sessionId?: string;
  requestKey?: string;
  lang?: 'zh' | 'en';
  priority?: number;
}

export interface QueueSovereignResult {
  task: RuntimeTask;
  deduplicated: boolean;
}

function normalizeRequestKey(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim();
  if (!value) return undefined;
  if (value.length > 128 || !/^[A-Za-z0-9_.:-]+$/.test(value)) {
    throw new Error('The background request idempotency key is invalid.');
  }
  return value;
}

function enqueueIdempotently(input: {
  userId: string;
  title: string;
  prompt: string;
  payload: SovereignRuntimePayload;
  requestKey?: string;
  requestHash?: string;
  priority?: number;
}): QueueSovereignResult {
  if (!isRuntimeEnabled()) {
    throw new Error('The persistent Agent Runtime is disabled; the Sovereign task was not queued.');
  }
  const db = getRuntimeDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    if (input.requestKey) {
      const existing = db
        .prepare(
          'SELECT runtime_task_id, request_hash FROM sovereign_runtime_idempotency WHERE user_id = ? AND request_key = ? LIMIT 1',
        )
        .get(input.userId, input.requestKey) as { runtime_task_id?: string; request_hash?: string } | undefined;
      if (existing?.runtime_task_id) {
        if (existing.request_hash !== input.requestHash) {
          throw new Error('This idempotency key has already been used for a different Sovereign request.');
        }
        const task = getTask(String(existing.runtime_task_id));
        if (task && task.user_id === input.userId && task.kind === 'sovereign') {
          db.exec('COMMIT');
          return { task, deduplicated: true };
        }
        // A stale ledger row must not block a new task if its queue row is missing.
        db.prepare(
          'DELETE FROM sovereign_runtime_idempotency WHERE user_id = ? AND request_key = ?',
        ).run(input.userId, input.requestKey);
      }
    }

    const task = enqueue({
      userId: input.userId,
      title: input.title,
      prompt: input.prompt,
      kind: 'sovereign',
      payload: {
        ...input.payload,
        ...(input.requestKey ? { requestKey: input.requestKey } : {}),
      },
      priority: input.priority,
      maxAttempts: 3,
    });

    if (input.requestKey) {
      db.prepare(
        'INSERT INTO sovereign_runtime_idempotency (user_id, request_key, request_hash, runtime_task_id, created_at) VALUES (?, ?, ?, ?, ?)',
      ).run(input.userId, input.requestKey, input.requestHash || '', task.id, Date.now());
    }
    db.exec('COMMIT');
    return { task, deduplicated: false };
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw error;
  }
}

export function queueSovereignGoal(input: QueueSovereignGoalInput): QueueSovereignResult {
  const goal = String(input.goal || '').trim();
  if (!goal) throw new Error('Goal is required.');
  if (goal.length > 20_000) throw new Error('The Sovereign goal exceeds the 20,000 character limit.');
  if (!input.principal.userId || input.principal.userId === 'guest') {
    throw new Error('Persistent Sovereign background tasks require an authenticated user.');
  }
  const sessionId = String(input.sessionId || '').trim() || `runtime-${Date.now().toString(36)}`;
  const requestKey = normalizeRequestKey(input.requestKey);
  const payload: SovereignRuntimePayload = {
    schema: SOVEREIGN_RUNTIME_SCHEMA,
    action: 'run',
    memberNumber: input.principal.memberNumber,
    sessionId,
    goal,
    enableLiveWeb: input.enableLiveWeb !== false,
    lang: input.lang === 'en' ? 'en' : 'zh',
  };
  return enqueueIdempotently({
    userId: input.principal.userId,
    title: `JARVIS · ${goal.slice(0, 120)}`,
    prompt: goal,
    payload,
    requestKey,
    requestHash: createHash('sha256')
      .update(JSON.stringify({ action: 'run', goal, enableLiveWeb: payload.enableLiveWeb, lang: payload.lang }))
      .digest('hex'),
    priority: input.priority,
  });
}

export function queueSovereignResume(input: QueueSovereignResumeInput): QueueSovereignResult {
  if (!input.principal.userId || input.principal.userId === 'guest') {
    throw new Error('Persistent Sovereign background tasks require an authenticated user.');
  }
  const sovereignTaskId = String(input.sovereignTaskId || '').trim();
  if (!/^sov_tsk_[A-Za-z0-9_-]{6,80}$/.test(sovereignTaskId)) {
    throw new Error('The Sovereign task id is invalid.');
  }
  const kernel = getSharedSovereignKernel();
  const ownedTask = kernel.eventBus.getTaskForOwner(sovereignTaskId, input.principal.userId);
  if (!ownedTask) throw new Error('Task not found or access denied.');
  if (ownedTask.status === 'completed' || ownedTask.status === 'cancelled') {
    throw new Error(`A ${ownedTask.status} Sovereign task cannot be queued for resume.`);
  }
  const sessionId = String(input.sessionId || '').trim() || `runtime-resume-${Date.now().toString(36)}`;
  const requestKey = normalizeRequestKey(input.requestKey);
  const payload: SovereignRuntimePayload = {
    schema: SOVEREIGN_RUNTIME_SCHEMA,
    action: 'resume',
    memberNumber: input.principal.memberNumber,
    sessionId,
    sovereignTaskId,
    enableLiveWeb: input.enableLiveWeb !== false,
    lang: input.lang === 'en' ? 'en' : 'zh',
  };
  return enqueueIdempotently({
    userId: input.principal.userId,
    title: `JARVIS · 恢复任务 ${sovereignTaskId}`,
    prompt: `Resume Sovereign task ${sovereignTaskId}`,
    payload,
    requestKey,
    requestHash: createHash('sha256')
      .update(JSON.stringify({ action: 'resume', sovereignTaskId, enableLiveWeb: payload.enableLiveWeb, lang: payload.lang }))
      .digest('hex'),
    priority: input.priority,
  });
}

export function queueSovereignSkillDiscovery(input: QueueSovereignSkillDiscoveryInput): QueueSovereignResult {
  const goal = String(input.goal || '').trim();
  if (!goal) throw new Error('A tool-discovery goal is required.');
  if (goal.length > 6_000) throw new Error('The tool-discovery goal exceeds the 6,000 character limit.');
  if (!input.principal.userId || input.principal.userId === 'guest') {
    throw new Error('Tool discovery requires an authenticated user.');
  }
  const sessionId = String(input.sessionId || '').trim() || `tool-scout-${Date.now().toString(36)}`;
  const payload: SovereignRuntimePayload = {
    schema: SOVEREIGN_RUNTIME_SCHEMA,
    action: 'discover_skill',
    memberNumber: input.principal.memberNumber,
    sessionId,
    goal,
    enableLiveWeb: true,
    lang: input.lang === 'en' ? 'en' : 'zh',
  };
  const requestKey = normalizeRequestKey(input.requestKey);
  return enqueueIdempotently({
    userId: input.principal.userId,
    title: `ONE · 发现新工具能力`,
    prompt: goal,
    payload,
    requestKey,
    requestHash: createHash('sha256')
      .update(JSON.stringify({ action: 'discover_skill', goal, lang: payload.lang }))
      .digest('hex'),
    priority: input.priority,
  });
}

function toPublicOutcome(outcome: {
  task: SovereignTaskRecord;
  plan: { steps: Array<{ stepId: string; title: string; status: string }> };
  report: unknown;
  paused: boolean;
  eventsCount: number;
}) {
  return {
    sovereignTaskId: outcome.task.taskId,
    status: outcome.task.status,
    paused: outcome.paused,
    report: outcome.report,
    eventsCount: outcome.eventsCount,
    steps: outcome.plan.steps.map((step) => ({
      stepId: step.stepId,
      title: step.title,
      status: step.status,
    })),
  };
}

/**
 * RuntimeExecutor for task.kind === 'sovereign'.
 * The worker persists lease/heartbeat/retry state; the kernel persists the actual
 * plan, step evidence and recovery checkpoint in its own WAL database.
 */
export async function executeSovereignRuntimeTask(
  task: RuntimeTask,
  ctx: ExecutorContext,
  deps: {
    kernel?: OneSovereignKernel;
    discoverSkill?: typeof discoverAndProposeToolPlaybook;
  } = {},
): Promise<{ result: unknown }> {
  if (task.kind !== 'sovereign') throw new Error('Sovereign executor received a non-Sovereign runtime task.');
  const payload = parseJsonSafe<Record<string, unknown>>(task.payload_json);
  if (!payload || payload.schema !== SOVEREIGN_RUNTIME_SCHEMA) {
    throw new Error('Sovereign runtime payload schema is missing or invalid.');
  }
  if (task.user_id === '' || task.user_id === 'guest') {
    throw new Error('Sovereign runtime task is not bound to an authenticated owner.');
  }
  if (payload.action !== 'run' && payload.action !== 'resume' && payload.action !== 'discover_skill') {
    throw new Error('Unsupported Sovereign background action.');
  }

  // Background autonomy is always least-privilege. The authenticated queue route
  // stores the user's member number server-side; no client-supplied Boss flag is used.
  const memberNumber = typeof payload.memberNumber === 'string' ? payload.memberNumber : undefined;
  const principal = buildPrincipal({
    userId: task.user_id,
    memberNumber,
    isBoss: false,
  });
  const sessionId = typeof payload.sessionId === 'string' && payload.sessionId
    ? payload.sessionId
    : `runtime-${task.id}`;
  const enableLiveWeb = payload.enableLiveWeb !== false;
  const lang = payload.lang === 'en' ? 'en' : 'zh';
  const kernel = deps.kernel || getSharedSovereignKernel();
  const requestedSovereignTaskId =
    typeof payload.sovereignTaskId === 'string' ? payload.sovereignTaskId : '';

  if (payload.action === 'discover_skill') {
    const scout = await (deps.discoverSkill || discoverAndProposeToolPlaybook)({
      ownerId: task.user_id,
      goal: String(payload.goal || task.prompt || ''),
      taskId: task.id,
      signal: ctx.signal,
      lang,
    }, { kernel });
    if (ctx.signal.aborted && ctx.signal.reason === 'worker_shutdown') {
      // The research run and candidate (if created) are durable. The runtime lease
      // will retry this same task; the scout uses the runtime task ID in its slug.
      throw new Error('Worker shutdown interrupted tool discovery; the durable task will be retried.');
    }
    return {
      result: {
        action: 'discover_skill',
        status: scout.status,
        skillCandidate: {
          skillId: scout.skillId,
          slug: scout.skillSlug,
          name: scout.skillName,
          status: scout.status,
          validation: scout.validation,
        },
        researchId: scout.researchId,
        sourceUrls: scout.sourceUrls,
        inspectedSources: scout.inspectedSources,
        availableReadTools: scout.availableReadTools,
        reply: scout.note,
      },
    };
  }

  const unsubscribe = kernel.eventBus.subscribe('*', (event) => {
    if (event.ownerId !== principal.userId) return;
    if (requestedSovereignTaskId) {
      if (event.taskId !== requestedSovereignTaskId) return;
    } else if (event.sessionId !== sessionId) {
      return;
    }
    ctx.heartbeat();
    const stepId = typeof event.payload.stepId === 'string' ? event.payload.stepId : undefined;
    const archetype = typeof event.payload.archetype === 'string' ? event.payload.archetype : undefined;
    ctx.log('info', `Sovereign ${event.type}`, {
      sovereignTaskId: event.taskId,
      eventType: event.type,
      module: event.module,
      ...(stepId ? { stepId } : {}),
      ...(archetype ? { archetype } : {}),
    });
  });

  try {
    const outcome = payload.action === 'run'
      ? await kernel.runGoal({
          principal,
          sessionId,
          goal: String(payload.goal || task.prompt || ''),
          idempotencyKey: `sovereign-runtime:${task.id}`,
          enableLiveWeb,
          agentExecutionMode: 'agent',
          lang,
          signal: ctx.signal,
        })
      : await kernel.resumeTask({
          taskId: requestedSovereignTaskId,
          principal,
          newSessionId: sessionId,
          enableLiveWeb,
          agentExecutionMode: 'agent',
          lang,
          signal: ctx.signal,
        });

    if (ctx.signal.aborted && ctx.signal.reason === 'worker_shutdown') {
      // Leave the runtime row leased/running. Its lease will expire after process
      // restart and the same runtime task will resume the Sovereign checkpoint.
      throw new Error('Worker shutdown checkpointed this Sovereign task for lease recovery.');
    }
    if (outcome.task.status === 'cancelled') {
      return { result: { sovereignTaskId: outcome.task.taskId, status: 'cancelled' } };
    }
    if (outcome.task.status === 'completed' && outcome.report?.status === 'completed') {
      return { result: toPublicOutcome(outcome) };
    }
    if (outcome.paused || outcome.task.status === 'waiting_approval' || outcome.task.status === 'paused') {
      return {
        result: {
          __waitingConfirm: true,
          ...toPublicOutcome(outcome),
        },
      };
    }
    throw new Error(
      outcome.task.lastError ||
      `Sovereign task ended in status ${outcome.task.status}; acceptance report: ${outcome.report?.status || 'unavailable'}.`,
    );
  } finally {
    unsubscribe();
  }
}

export function getSovereignBackgroundTask(runtimeTaskId: string, ownerId: string): RuntimeTask | null {
  const task = getTask(runtimeTaskId);
  return task && task.user_id === ownerId && task.kind === 'sovereign' ? task : null;
}

export function listSovereignBackgroundTasks(ownerId: string, limit = 30): RuntimeTask[] {
  return listTasks({
    userId: ownerId,
    kind: 'sovereign',
    limit: Math.max(1, Math.min(100, limit)),
  }).tasks;
}
