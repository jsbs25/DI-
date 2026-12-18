/**
 * ONE AUTONOMOUS INTELLIGENCE · One Runtime 持久化任务引擎（子任务 A）
 *
 * 本模块只负责：开关判定、SQLite 连接（node:sqlite DatabaseSync 自开连接，
 * 与 server/oneAi/db.ts 同一库文件、WAL 模式）、自有四张表的建表与类型定义。
 * 不改任何既有表；开关 ONE_AGENT_RUNTIME !== '1' 时上层路由 404、worker 不启动，
 * 零行为变化。
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';

/** 运行时开关：走集中开关表（默认开，env '0' 可关回滚）。每次调用实时读，便于测试切换。 */
export function isRuntimeEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AGENT_RUNTIME');
}

export type RuntimeTaskKind = 'chat_task' | 'orchestrated' | 'browser' | 'dev' | 'maintenance' | 'custom';
export type RuntimeTaskStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'waiting_confirm'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export const RUNTIME_TASK_KINDS: RuntimeTaskKind[] = [
  'chat_task',
  'orchestrated',
  'browser',
  'dev',
  'maintenance',
  'custom',
];

export const TERMINAL_STATUSES: RuntimeTaskStatus[] = ['succeeded', 'failed', 'cancelled'];

export interface RuntimeTask {
  id: string;
  user_id: string;
  title: string;
  prompt: string;
  kind: RuntimeTaskKind;
  payload_json: string | null;
  status: RuntimeTaskStatus;
  priority: number;
  attempts: number;
  max_attempts: number;
  run_after: number;
  lease_owner: string | null;
  lease_expires_at: number | null;
  heartbeat_at: number | null;
  result_json: string | null;
  error: string | null;
  created_at: number;
  updated_at: number;
  started_at: number | null;
  finished_at: number | null;
}

export type RuntimeLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface RuntimeLog {
  id: string;
  task_id: string;
  ts: number;
  level: RuntimeLogLevel;
  message: string;
  data_json: string | null;
}

export type ScheduleKind = 'once' | 'interval' | 'cron';

export interface AgentSchedule {
  id: string;
  user_id: string;
  name: string;
  kind: ScheduleKind;
  spec_json: string;
  task_template_json: string;
  enabled: number;
  next_run_at: number | null;
  last_run_at: number | null;
  created_at: number;
}

export interface AgentNotification {
  id: string;
  user_id: string;
  task_id: string | null;
  title: string;
  body: string;
  read: number;
  created_at: number;
}

/** 任务模板（调度触发时据此 enqueue） */
export interface RuntimeTaskTemplate {
  title?: string;
  prompt: string;
  kind?: RuntimeTaskKind;
  payload?: Record<string, unknown>;
  priority?: number;
  maxAttempts?: number;
}

export function newRuntimeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(5).toString('hex')}`;
}

export function resolveRuntimeDbPath(): string {
  if (process.env.EARTH_ONE_AI_DB_FILE) return process.env.EARTH_ONE_AI_DB_FILE;
  const dir = process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data');
  return path.join(dir, 'one_ai.db');
}

let cachedDb: DatabaseSync | null = null;
let cachedPath: string | null = null;

/**
 * 打开（或复用）运行时 DB 连接并确保四张自有表存在。
 * 路径变化时（如测试切换 EARTH_ONE_AI_DB_FILE）自动重开。
 */
export function getRuntimeDb(): DatabaseSync {
  const dbPath = resolveRuntimeDbPath();
  if (cachedDb && cachedPath === dbPath) return cachedDb;
  if (cachedDb) {
    try {
      cachedDb.close();
    } catch {}
    cachedDb = null;
    cachedPath = null;
  }
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  initRuntimeTables(db);
  cachedDb = db;
  cachedPath = dbPath;
  return db;
}

/** 测试用：关闭并清掉缓存连接（下次 getRuntimeDb 重新打开）。 */
export function closeRuntimeDb(): void {
  if (cachedDb) {
    try {
      cachedDb.close();
    } catch {}
  }
  cachedDb = null;
  cachedPath = null;
}

export function initRuntimeTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_runtime_tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      prompt TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'chat_task',
      payload_json TEXT,
      status TEXT NOT NULL DEFAULT 'queued',
      priority INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      run_after INTEGER NOT NULL DEFAULT 0,
      lease_owner TEXT,
      lease_expires_at INTEGER,
      heartbeat_at INTEGER,
      result_json TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      started_at INTEGER,
      finished_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_agent_runtime_tasks_claim
      ON agent_runtime_tasks (status, run_after, priority DESC, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_agent_runtime_tasks_user
      ON agent_runtime_tasks (user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS agent_runtime_logs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      ts INTEGER NOT NULL,
      level TEXT NOT NULL DEFAULT 'info',
      message TEXT NOT NULL DEFAULT '',
      data_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_agent_runtime_logs_task
      ON agent_runtime_logs (task_id, ts ASC);

    CREATE TABLE IF NOT EXISTS agent_schedules (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'once',
      spec_json TEXT NOT NULL DEFAULT '{}',
      task_template_json TEXT NOT NULL DEFAULT '{}',
      enabled INTEGER NOT NULL DEFAULT 1,
      next_run_at INTEGER,
      last_run_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_schedules_due
      ON agent_schedules (enabled, next_run_at ASC);
    CREATE INDEX IF NOT EXISTS idx_agent_schedules_user
      ON agent_schedules (user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS agent_notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      task_id TEXT,
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      read INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_notifications_user
      ON agent_notifications (user_id, read, created_at DESC);

    CREATE TABLE IF NOT EXISTS agent_playbooks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      trigger_pattern TEXT NOT NULL,
      domain TEXT NOT NULL DEFAULT 'general',
      verified_steps_json TEXT NOT NULL DEFAULT '[]',
      pitfalls_json TEXT NOT NULL DEFAULT '[]',
      success_count INTEGER NOT NULL DEFAULT 0,
      fail_count INTEGER NOT NULL DEFAULT 0,
      last_verified_at INTEGER,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (user_id, domain, trigger_pattern)
    );
    CREATE INDEX IF NOT EXISTS idx_agent_playbooks_user_enabled
      ON agent_playbooks (user_id, enabled, success_count DESC, last_verified_at DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_playbooks_domain
      ON agent_playbooks (domain, enabled, success_count DESC);
  `);
}

/** 把库行里的 JSON 文本安全解析成对象（解析失败返回 null，不抛错）。 */
export function parseJsonSafe<T = unknown>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function stringifyJsonSafe(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}

/** 对外序列化：把 *_json 文本展开成对象字段，前端直接可用。 */
export function serializeTask(row: RuntimeTask) {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    prompt: row.prompt,
    kind: row.kind,
    payload: parseJsonSafe<Record<string, unknown>>(row.payload_json),
    status: row.status,
    priority: row.priority,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    runAfter: row.run_after,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    heartbeatAt: row.heartbeat_at,
    result: parseJsonSafe<unknown>(row.result_json),
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

export function serializeLog(row: RuntimeLog) {
  return {
    id: row.id,
    taskId: row.task_id,
    ts: row.ts,
    level: row.level,
    message: row.message,
    data: parseJsonSafe<unknown>(row.data_json),
  };
}

export function serializeSchedule(row: AgentSchedule) {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    kind: row.kind,
    spec: parseJsonSafe<Record<string, unknown>>(row.spec_json) ?? {},
    taskTemplate: parseJsonSafe<RuntimeTaskTemplate>(row.task_template_json) ?? { prompt: '' },
    enabled: row.enabled === 1,
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    createdAt: row.created_at,
  };
}

export function serializeNotification(row: AgentNotification) {
  return {
    id: row.id,
    userId: row.user_id,
    taskId: row.task_id,
    title: row.title,
    body: row.body,
    read: row.read === 1,
    createdAt: row.created_at,
  };
}
