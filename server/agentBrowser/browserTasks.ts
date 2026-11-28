/**
 * One Browser · 浏览器任务记录（ONE AUTONOMOUS INTELLIGENCE 任务 D）
 *
 * 记录 AI 每次浏览器动作（打开/点击/填表/提交/下载/截图/快照）与回执
 * （成功/失败/原因/耗时），供 AI 查询「我刚才干了什么」，治没记忆与谎报。
 * 只建一张表 agent_browser_tasks，步骤以 JSON 存在 steps_json 列。
 * DB 路径与项目其他模块一致：EARTH_ONE_DATA_DIR 或 server_data/。
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export type BrowserTaskStatus = 'running' | 'succeeded' | 'failed';

export interface BrowserTaskStep {
  action: string;
  ok: boolean;
  detail?: string;
  durationMs?: number;
  at: string;
}

export interface BrowserTask {
  id: string;
  userId: string;
  action: string;
  url: string;
  status: BrowserTaskStatus;
  detail: string;
  steps: BrowserTaskStep[];
  durationMs: number | null;
  createdAt: string;
  finishedAt: string | null;
}

function defaultDbPath(): string {
  if (process.env.ONE_AGENT_BROWSER_DB_FILE) return process.env.ONE_AGENT_BROWSER_DB_FILE;
  const dir = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
  return path.join(dir, 'agent_browser.db');
}

function nowIso(): string {
  return new Date().toISOString();
}

function rowToTask(row: Record<string, unknown>): BrowserTask {
  let steps: BrowserTaskStep[] = [];
  try {
    const parsed = JSON.parse(String(row.steps_json || '[]'));
    if (Array.isArray(parsed)) steps = parsed as BrowserTaskStep[];
  } catch {
    steps = [];
  }
  return {
    id: String(row.id),
    userId: String(row.user_id || ''),
    action: String(row.action || ''),
    url: String(row.url || ''),
    status: (String(row.status || 'running') as BrowserTaskStatus),
    detail: String(row.detail || ''),
    steps,
    durationMs: row.duration_ms == null ? null : Number(row.duration_ms),
    createdAt: String(row.created_at || ''),
    finishedAt: row.finished_at == null ? null : String(row.finished_at),
  };
}

export class AgentBrowserTaskStore {
  private db: DatabaseSync;

  constructor(dbPath?: string) {
    const finalPath = dbPath || defaultDbPath();
    if (finalPath !== ':memory:') {
      fs.mkdirSync(path.dirname(finalPath), { recursive: true });
    }
    this.db = new DatabaseSync(finalPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_browser_tasks (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL DEFAULT '',
        action TEXT NOT NULL DEFAULT '',
        url TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'running',
        detail TEXT NOT NULL DEFAULT '',
        steps_json TEXT NOT NULL DEFAULT '[]',
        duration_ms INTEGER,
        created_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_agent_browser_tasks_user ON agent_browser_tasks(user_id, created_at DESC);
    `);
  }

  createTask(input: { userId?: string; action: string; url?: string }): BrowserTask {
    const id = `abt_${randomBytes(8).toString('hex')}`;
    const createdAt = nowIso();
    this.db.prepare(`
      INSERT INTO agent_browser_tasks (id, user_id, action, url, status, detail, steps_json, duration_ms, created_at, finished_at)
      VALUES (?, ?, ?, ?, 'running', '', '[]', NULL, ?, NULL)
    `).run(id, String(input.userId || ''), String(input.action || ''), String(input.url || ''), createdAt);
    return this.getTask(id) as BrowserTask;
  }

  appendStep(id: string, step: { action: string; ok: boolean; detail?: string; durationMs?: number }): BrowserTask | undefined {
    const task = this.getTask(id);
    if (!task) return undefined;
    const next: BrowserTaskStep = {
      action: String(step.action || ''),
      ok: Boolean(step.ok),
      ...(step.detail ? { detail: String(step.detail).slice(0, 1000) } : {}),
      ...(typeof step.durationMs === 'number' ? { durationMs: Math.round(step.durationMs) } : {}),
      at: nowIso(),
    };
    const steps = [...task.steps, next].slice(-100);
    this.db.prepare('UPDATE agent_browser_tasks SET steps_json = ? WHERE id = ?')
      .run(JSON.stringify(steps), id);
    return this.getTask(id);
  }

  finishTask(id: string, input: { ok: boolean; detail?: string; durationMs?: number }): BrowserTask | undefined {
    const task = this.getTask(id);
    if (!task) return undefined;
    const started = Date.parse(task.createdAt);
    const durationMs = typeof input.durationMs === 'number'
      ? Math.round(input.durationMs)
      : (Number.isFinite(started) ? Math.max(0, Date.now() - started) : null);
    this.db.prepare(`
      UPDATE agent_browser_tasks
      SET status = ?, detail = ?, duration_ms = ?, finished_at = ?
      WHERE id = ?
    `).run(input.ok ? 'succeeded' : 'failed', String(input.detail || '').slice(0, 2000), durationMs, nowIso(), id);
    return this.getTask(id);
  }

  getTask(id: string): BrowserTask | undefined {
    const row = this.db.prepare('SELECT * FROM agent_browser_tasks WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    return row ? rowToTask(row) : undefined;
  }

  listTasks(opts: { userId?: string; limit?: number } = {}): BrowserTask[] {
    const limit = Math.min(Math.max(1, Math.floor(opts.limit || 50)), 200);
    const rows = opts.userId
      ? this.db.prepare('SELECT * FROM agent_browser_tasks WHERE user_id = ? ORDER BY created_at DESC LIMIT ?').all(String(opts.userId), limit)
      : this.db.prepare('SELECT * FROM agent_browser_tasks ORDER BY created_at DESC LIMIT ?').all(limit);
    return (rows as Array<Record<string, unknown>>).map(rowToTask);
  }

  close(): void {
    try { this.db.close(); } catch { /* ignore */ }
  }
}

let sharedStore: AgentBrowserTaskStore | undefined;

/** 进程内单例（路由层用）；测试请直接 new AgentBrowserTaskStore(临时路径)。 */
export function getAgentBrowserTaskStore(): AgentBrowserTaskStore {
  if (!sharedStore) sharedStore = new AgentBrowserTaskStore();
  return sharedStore;
}
