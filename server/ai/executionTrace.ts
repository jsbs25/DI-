/**
 * ONE AI CENTER 2.0 · Unified Execution Trace & Observability Engine (Phase 8 & 9)
 *
 * Every autonomous AI task receives a unique traceId recording:
 * - user request (redacted), model endpoint/provider, execution plan
 * - available/selected/invoked/completed/failed/verified tool lifecycle states
 * - redacted tool arguments, structured results, errors, retries, parallel batch IDs
 * - browser & container runtime states, verification conclusion, TTFT & total latency
 *
 * Dual storage:
 * - In-memory ring buffer (200 traces) for <1ms live lookups
 * - Parameterized SQLite persistence (ai_execution_traces) in server_data/one_ai.db
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { sanitizeTracePayload } from '../agentSecurity/sentinel.ts';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';

export interface ExecutionTraceEvent { type: string; at: string; data: Record<string, unknown>; }
export interface RouteDecisionTraceEvent { endpointId: string | null; canonicalId: string | null; providerId: string | null; attempt: number; status: 'started' | 'succeeded' | 'failed'; latencyMs: number; ttftMs?: number; totalTokens?: number; estimatedCostUsd?: number; paidCall?: boolean; errorCategory?: string | null; }

export type ToolLifecycleState =
  | 'available'
  | 'selected'
  | 'invoked'
  | 'completed'
  | 'failed'
  | 'verified';

export interface TracedToolEvent {
  step: number;
  toolId: string;
  toolName: string;
  category: string;
  schemaHash?: string;
  lifecycle: ToolLifecycleState;
  parallelBatchId?: string;
  redactedArgs: Record<string, unknown>;
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  retries: number;
  ok?: boolean;
  verified?: boolean;
  verificationEvidence?: string;
  errorCode?: string | null;
  errorMessage?: string | null;
  resultSummary?: string;
  resultPreview?: unknown;
  backend?: string;
}

export interface ExecutionTraceRecord {
  traceId: string;
  taskId: string;
  userId: string;
  sessionId: string;
  requestSummary: string;
  mode: string;
  modelEndpointId: string | null;
  providerId: string | null;
  availableToolsCount: number;
  selectedTools: string[];
  planGoal: string | null;
  planStepCount: number;
  toolEvents: TracedToolEvent[];
  browserState: Record<string, unknown> | null;
  containerState: Record<string, unknown> | null;
  status: 'running' | 'completed' | 'paused' | 'waiting_confirm' | 'failed' | 'cancelled';
  stoppedReason: string | null;
  verified: boolean | null;
  verificationGaps: string[];
  totalTokens: number;
  ttftMs: number | null;
  totalMs: number | null;
  startedAt: string;
  finishedAt: string | null;
  /** Versioned additive fields; old persisted traces remain readable. */
  schemaVersion?: number;
  events?: ExecutionTraceEvent[];
  routeEvents?: RouteDecisionTraceEvent[];
  memorySnapshot?: Record<string, unknown> | null;
  finalReply?: string | null;
  finalReplySha256?: string | null;
  finalReplyBytes?: number;
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number; paidCalls?: number; estimatedCostUsd?: number };
}

const SECRET_KEY_PATTERN = /pass(word|wd)?|secret|token|api[_-]?key|credential|authorization|cookie|private[_-]?key/i;

export function redactSecrets(input: string): string {
  let s = String(input || '');
  if (!s) return s;
  s = s
    .replace(/\b(gh[pousr]_[A-Za-z0-9_]{16,})\b/g, '[REDACTED_GH_TOKEN]')
    .replace(/\b(github_pat_[A-Za-z0-9_]{20,})\b/g, '[REDACTED_GH_PAT]')
    .replace(/\b(AIza[0-9A-Za-z_-]{20,})\b/g, '[REDACTED_GOOGLE_KEY]')
    .replace(/\b(sk-(?:proj-|live-|test-|ant-api\d+-)?[A-Za-z0-9_-]{20,})\b/g, '[REDACTED_API_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[REDACTED_TOKEN]')
    .replace(
      /((?:password|passwd|pwd|token|secret|api[_-]?key|credential)\s*[:=]\s*["']?)[^\s,;}"']+/gi,
      '$1[REDACTED]'
    );
  return s;
}

export function redactArgsObject(args: Record<string, unknown>): Record<string, unknown> {
  const sanitized = sanitizeTracePayload(args);
  if (sanitized && typeof sanitized === 'object' && !Array.isArray(sanitized)) {
    return sanitized as Record<string, unknown>;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args || {})) {
    if (SECRET_KEY_PATTERN.test(k)) {
      out[k] = '[REDACTED]';
      continue;
    }
    if (typeof v === 'string') {
      out[k] = redactSecrets(v).slice(0, 400);
    } else if (Array.isArray(v)) {
      out[k] = v.slice(0, 12).map((item) =>
        typeof item === 'string'
          ? redactSecrets(item).slice(0, 200)
          : item && typeof item === 'object'
            ? redactArgsObject(item as Record<string, unknown>)
            : item
      );
    } else if (v && typeof v === 'object') {
      out[k] = redactArgsObject(v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function createTraceId(): string {
  return `trc_${Date.now().toString(36)}_${randomBytes(5).toString('hex')}`;
}

const MAX_MEMORY_TRACES = 200;
const memoryTraces = new Map<string, ExecutionTraceRecord>();
const memoryTraceOrder: string[] = [];

let cachedDb: DatabaseSync | null = null;
let cachedDbPath = '';

function resolveTraceDbPath(): string {
  const custom = (process.env.EARTH_ONE_AI_DB_FILE || '').trim();
  if (custom) return custom;
  const dataDir = path.resolve(process.cwd(), 'server_data');
  return path.join(dataDir, 'one_ai.db');
}

function getTraceDb(): DatabaseSync {
  const dbPath = resolveTraceDbPath();
  if (cachedDb && cachedDbPath === dbPath) return cachedDb;
  if (cachedDb) {
    try {
      cachedDb.close();
    } catch {}
    cachedDb = null;
  }
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_execution_traces (
      trace_id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      session_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'running',
      stopped_reason TEXT,
      verified INTEGER,
      total_ms INTEGER,
      trace_json TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ai_traces_user_time
      ON ai_execution_traces(user_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ai_traces_task
      ON ai_execution_traces(task_id);
  `);
  cachedDb = db;
  cachedDbPath = dbPath;
  return db;
}

function saveToMemory(trace: ExecutionTraceRecord): void {
  if (!memoryTraces.has(trace.traceId)) {
    memoryTraceOrder.push(trace.traceId);
    while (memoryTraceOrder.length > MAX_MEMORY_TRACES) {
      const oldest = memoryTraceOrder.shift();
      if (oldest) memoryTraces.delete(oldest);
    }
  }
  memoryTraces.set(trace.traceId, trace);
}

function persistTraceToDb(trace: ExecutionTraceRecord): void {
  try {
    const db = getTraceDb();
    db.prepare(
      `INSERT INTO ai_execution_traces
        (trace_id, task_id, user_id, session_id, status, stopped_reason, verified, total_ms, trace_json, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(trace_id) DO UPDATE SET
        status = excluded.status,
        stopped_reason = excluded.stopped_reason,
        verified = excluded.verified,
        total_ms = excluded.total_ms,
        trace_json = excluded.trace_json,
        finished_at = excluded.finished_at`
    ).run(
      trace.traceId,
      trace.taskId,
      trace.userId,
      trace.sessionId,
      trace.status,
      trace.stoppedReason,
      trace.verified === null ? null : trace.verified ? 1 : 0,
      trace.totalMs,
      JSON.stringify(trace),
      trace.startedAt,
      trace.finishedAt
    );
  } catch {
    // Trace persistence failure must never break AI execution
  }
}

export class ExecutionTraceRecorder {
  public readonly record: ExecutionTraceRecord;
  private readonly startedAtMs: number;

  constructor(params: {
    traceId?: string;
    taskId: string;
    userId: string;
    sessionId: string;
    requestSummary?: string;
    prompt?: string;
    mode: string;
    availableToolsCount?: number;
    availableTools?: string[];
  }) {
    this.startedAtMs = Date.now();
    const rawSummary = params.requestSummary ?? params.prompt ?? '';
    const toolsCount =
      typeof params.availableToolsCount === 'number'
        ? params.availableToolsCount
        : Array.isArray(params.availableTools)
          ? params.availableTools.length
          : 0;
    this.record = {
      traceId: params.traceId || createTraceId(),
      taskId: params.taskId,
      userId: params.userId,
      sessionId: params.sessionId,
      requestSummary: (sanitizeTracePayload(rawSummary) as string || '').slice(0, 400),
      mode: params.mode,
      modelEndpointId: null,
      providerId: null,
      availableToolsCount: toolsCount,
      selectedTools: [],
      planGoal: null,
      planStepCount: 0,
      toolEvents: [],
      browserState: null,
      containerState: null,
      status: 'running',
      stoppedReason: null,
      verified: null,
      verificationGaps: [],
      totalTokens: 0,
      ttftMs: null,
      totalMs: null,
      startedAt: new Date(this.startedAtMs).toISOString(),
      finishedAt: null,
      schemaVersion: 2,
      events: [],
      routeEvents: [],
      memorySnapshot: null,
      finalReply: null,
      finalReplySha256: null,
      finalReplyBytes: 0,
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, paidCalls: 0, estimatedCostUsd: 0 },
    };
    saveToMemory(this.record);
    this.persistIncrementally();
  }

  private persistIncrementally(): void {
    if (!isOneAiSwitchOn('ONE_AI_TRACE_INCREMENTAL')) return;
    saveToMemory(this.record);
    persistTraceToDb(this.record);
  }

  public recordEvent(type: string, data: Record<string, unknown> = {}): void {
    const event: ExecutionTraceEvent = {
      type: String(type || 'event').slice(0, 64),
      at: new Date().toISOString(),
      data: (sanitizeTracePayload(data) || {}) as Record<string, unknown>,
    };
    this.record.events = [...(this.record.events || []), event].slice(-500);
    this.persistIncrementally();
  }

  public recordRouteDecision(event: RouteDecisionTraceEvent): void {
    const safe = sanitizeTracePayload(event) as RouteDecisionTraceEvent;
    this.record.routeEvents = [...(this.record.routeEvents || []), safe].slice(-100);
    this.recordEvent('route_decision', safe as unknown as Record<string, unknown>);
  }

  public setMemorySnapshot(snapshot: Record<string, unknown> | null): void {
    this.record.memorySnapshot = snapshot ? (sanitizeTracePayload(snapshot) as Record<string, unknown>) : null;
    this.recordEvent('memory_snapshot', { available: Boolean(snapshot), ...(snapshot || {}) });
  }

  public setFinalReply(reply: string): void {
    const raw = String(reply || '');
    this.record.finalReplySha256 = createHash('sha256').update(raw).digest('hex');
    this.record.finalReplyBytes = Buffer.byteLength(raw, 'utf8');
    if (isOneAiSwitchOn('ONE_AI_TRACE_CAPTURE_FINAL_REPLY')) {
      const safe = sanitizeTracePayload(raw.slice(0, 4000));
      this.record.finalReply = typeof safe === 'string' ? safe : '';
    } else {
      this.record.finalReply = null;
    }
    this.recordEvent('final_reply', {
      sha256: this.record.finalReplySha256,
      bytes: this.record.finalReplyBytes,
      captured: this.record.finalReply !== null,
    });
  }

  public setUsage(usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number; paidCalls?: number; estimatedCostUsd?: number }): void {
    this.record.usage = { ...(this.record.usage || {}), ...usage };
    if (typeof usage.totalTokens === 'number') this.record.totalTokens = usage.totalTokens;
    this.recordEvent('usage', this.record.usage as Record<string, unknown>);
  }

  public setModel(endpointId: string | null, providerId?: string | null): void {
    if (endpointId) this.record.modelEndpointId = endpointId;
    if (providerId) this.record.providerId = providerId;
    this.recordEvent('model_selected', { endpointId, providerId: providerId || null });
  }

  public setPlan(
    goalOrPlan: string | { goal?: string; steps?: unknown[] } | null,
    stepCount?: number
  ): void {
    if (goalOrPlan && typeof goalOrPlan === 'object') {
      const g = typeof goalOrPlan.goal === 'string' ? goalOrPlan.goal : '';
      const count = Array.isArray(goalOrPlan.steps) ? goalOrPlan.steps.length : stepCount ?? 0;
      this.record.planGoal = g ? String(sanitizeTracePayload(g)).slice(0, 300) : null;
      this.record.planStepCount = count;
      this.recordEvent('plan_created', { goal: this.record.planGoal, stepCount: count });
      return;
    }
    this.record.planGoal = goalOrPlan ? String(sanitizeTracePayload(goalOrPlan)).slice(0, 300) : null;
    this.record.planStepCount = stepCount ?? 0;
    this.recordEvent('plan_created', { goal: this.record.planGoal, stepCount: this.record.planStepCount });
  }

  public markTtft(): void {
    if (this.record.ttftMs === null) {
      this.record.ttftMs = Math.max(0, Date.now() - this.startedAtMs);
    }
  }

  public recordToolSelected(toolName: string): void {
    if (!this.record.selectedTools.includes(toolName)) {
      this.record.selectedTools.push(toolName);
    }
  }

  public startToolEvent(params: {
    step: number;
    toolId?: string;
    toolName?: string;
    tool?: string;
    category?: string;
    schema?: unknown;
    args: Record<string, unknown>;
    parallelBatchId?: string;
  }): TracedToolEvent {
    const resolvedName = params.toolName || params.tool || 'unknown_tool';
    const resolvedCategory = params.category || 'app';
    const resolvedId = params.toolId || `one.${resolvedCategory}.${resolvedName}`;
    this.recordToolSelected(resolvedName);
    const ev: TracedToolEvent = {
      step: params.step,
      toolId: resolvedId,
      toolName: resolvedName,
      category: resolvedCategory,
      schemaHash: params.schema === undefined ? undefined : createHash('sha256').update(JSON.stringify(sanitizeTracePayload(params.schema))).digest('hex'),
      lifecycle: 'invoked',
      parallelBatchId: params.parallelBatchId,
      redactedArgs: redactArgsObject(params.args),
      startedAt: new Date().toISOString(),
      retries: 0,
    };
    this.record.toolEvents.push(ev);
    this.recordEvent('tool_started', { step: ev.step, toolName: ev.toolName, toolId: ev.toolId, args: ev.redactedArgs });
    return ev;
  }

  public finishToolEvent(
    ev: TracedToolEvent,
    outcome: {
      ok: boolean;
      durationMs?: number;
      retries?: number;
      verified?: boolean;
      verificationEvidence?: string;
      errorCode?: string | null;
      errorMessage?: string | null;
      error?: string | null;
      resultSummary?: string;
      resultPreview?: unknown;
      backend?: string;
    }
  ): void {
    const endedMs = Date.now();
    const startedMs = Date.parse(ev.startedAt);
    const computedDuration = Number.isFinite(startedMs) ? Math.max(0, endedMs - startedMs) : 0;
    ev.endedAt = new Date(endedMs).toISOString();
    ev.durationMs = Math.max(0, Math.round(outcome.durationMs ?? computedDuration));
    ev.retries = outcome.retries ?? ev.retries;
    ev.ok = outcome.ok;
    ev.verified = outcome.verified;
    ev.verificationEvidence = outcome.verificationEvidence
      ? String(sanitizeTracePayload(outcome.verificationEvidence)).slice(0, 300)
      : undefined;
    const rawErr = outcome.errorMessage ?? outcome.error ?? null;
    ev.errorCode = outcome.errorCode ? String(sanitizeTracePayload(outcome.errorCode)).slice(0, 64) : outcome.ok ? null : rawErr ? String(sanitizeTracePayload(rawErr)).slice(0, 64) : null;
    const safeError = rawErr ? sanitizeTracePayload(rawErr) : null;
    ev.errorMessage = typeof safeError === 'string' ? safeError.slice(0, 300) : safeError ? JSON.stringify(safeError).slice(0, 300) : null;
    const safeSummary = outcome.resultSummary ? sanitizeTracePayload(outcome.resultSummary) : undefined;
    ev.resultSummary = typeof safeSummary === 'string' ? safeSummary.slice(0, 500) : safeSummary ? JSON.stringify(safeSummary).slice(0, 500) : undefined;
    ev.backend = outcome.backend;
    if (outcome.resultPreview !== undefined) ev.resultPreview = sanitizeTracePayload(outcome.resultPreview);
    if (outcome.ok && outcome.verified) {
      ev.lifecycle = 'verified';
    } else if (outcome.ok) {
      ev.lifecycle = 'completed';
    } else {
      ev.lifecycle = 'failed';
    }
    this.recordEvent('tool_finished', { step: ev.step, toolName: ev.toolName, ok: ev.ok, verified: ev.verified, durationMs: ev.durationMs, retries: ev.retries, errorCode: ev.errorCode });
  }

  public setBrowserState(state: Record<string, unknown> | null): void {
    this.record.browserState = state ? (sanitizeTracePayload(state) as Record<string, unknown>) : null;
    this.recordEvent('browser_state', { available: Boolean(state) });
  }

  public setContainerState(state: Record<string, unknown> | null): void {
    this.record.containerState = state ? (sanitizeTracePayload(state) as Record<string, unknown>) : null;
    this.recordEvent('container_state', { available: Boolean(state) });
  }

  public finalize(params: {
    status: ExecutionTraceRecord['status'];
    stoppedReason: string | null;
    verified?: boolean | null;
    verificationGaps?: string[];
    gaps?: string[];
    error?: string | null;
    totalTokens?: number;
  }): ExecutionTraceRecord {
    this.record.status = params.status;
    this.record.stoppedReason = params.stoppedReason;
    this.record.verified = params.verified ?? null;
    const rawGaps = params.verificationGaps ?? params.gaps ?? (params.error ? [params.error] : []);
    this.record.verificationGaps = rawGaps.map((g) => String(sanitizeTracePayload(g)).slice(0, 240));
    if (typeof params.totalTokens === 'number') {
      this.record.totalTokens = params.totalTokens;
    }
    this.record.totalMs = Math.max(0, Date.now() - this.startedAtMs);
    this.record.finishedAt = new Date().toISOString();
    this.record.usage = { ...(this.record.usage || {}), totalTokens: this.record.totalTokens };
    this.recordEvent('trace_finalized', { status: this.record.status, stoppedReason: this.record.stoppedReason, verified: this.record.verified });
    saveToMemory(this.record);
    persistTraceToDb(this.record);
    return this.record;
  }
}

export function getExecutionTrace(traceId: string): ExecutionTraceRecord | null {
  const id = String(traceId || '').trim();
  if (!id) return null;
  const mem = memoryTraces.get(id);
  if (mem) return mem;
  try {
    const db = getTraceDb();
    const row = db
      .prepare('SELECT trace_json FROM ai_execution_traces WHERE trace_id = ?')
      .get(id) as { trace_json?: string } | undefined;
    if (row?.trace_json) {
      const parsed = JSON.parse(row.trace_json) as ExecutionTraceRecord;
      saveToMemory(parsed);
      return parsed;
    }
  } catch {}
  return null;
}


/** Produce an anonymized, replay-oriented case from an authorized trace. */
export function buildEvaluationCaseFromTrace(trace: ExecutionTraceRecord): Record<string, unknown> {
  const safe = {
    schemaVersion: 1,
    source: 'one-ai-execution-trace',
    exportedAt: new Date().toISOString(),
    traceId: trace.traceId,
    input: { prompt: trace.requestSummary, mode: trace.mode },
    planning: { goal: trace.planGoal, stepCount: trace.planStepCount },
    routing: (trace.routeEvents || []).map((event) => ({
      endpointId: event.endpointId,
      canonicalId: event.canonicalId,
      providerId: event.providerId,
      attempt: event.attempt,
      status: event.status,
      latencyMs: event.latencyMs,
      paidCall: event.paidCall === true,
      errorCategory: event.errorCategory || null,
    })),
    steps: trace.toolEvents.map((event) => ({
      step: event.step,
      tool: event.toolName,
      category: event.category,
      schemaHash: event.schemaHash || null,
      args: event.redactedArgs,
      ok: event.ok === true,
      verified: event.verified === true,
      durationMs: event.durationMs || 0,
      retries: event.retries,
      errorCode: event.errorCode || null,
      resultSummary: event.resultSummary || null,
      resultPreview: event.resultPreview,
    })),
    outcome: { status: trace.status, stoppedReason: trace.stoppedReason, verified: trace.verified, gaps: trace.verificationGaps },
    usage: trace.usage || { totalTokens: trace.totalTokens },
    finalReplyEvidence: { sha256: trace.finalReplySha256 || null, bytes: trace.finalReplyBytes || 0 },
    capturedAt: trace.startedAt,
  };
  return (sanitizeTracePayload(safe) || {}) as Record<string, unknown>;
}

export function listExecutionTraces(opts?: {
  userId?: string;
  limit?: number;
}): ExecutionTraceRecord[] {
  const limit = Math.min(100, Math.max(1, Math.floor(opts?.limit ?? 30)));
  const userId = opts?.userId?.trim();
  try {
    const db = getTraceDb();
    const rows = userId
      ? (db
          .prepare(
            'SELECT trace_json FROM ai_execution_traces WHERE user_id = ? ORDER BY started_at DESC LIMIT ?'
          )
          .all(userId, limit) as Array<{ trace_json?: string }>)
      : (db
          .prepare('SELECT trace_json FROM ai_execution_traces ORDER BY started_at DESC LIMIT ?')
          .all(limit) as Array<{ trace_json?: string }>);
    const parsed: ExecutionTraceRecord[] = [];
    for (const r of rows) {
      if (r.trace_json) {
        try {
          parsed.push(JSON.parse(r.trace_json) as ExecutionTraceRecord);
        } catch {}
      }
    }
    if (parsed.length > 0) return parsed;
  } catch {}
  const list = Array.from(memoryTraces.values())
    .filter((t) => (!userId ? true : t.userId === userId))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return list.slice(0, limit);
}
