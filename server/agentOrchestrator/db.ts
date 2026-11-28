/**
 * ONE AUTONOMOUS INTELLIGENCE · One Orchestrator — 编排记录存储
 *
 * 自开 node:sqlite 连接（与 oneAi/db.ts 同一 one_ai.db 文件、WAL 模式并存），
 * 只建自己的两张表：agent_orch_runs、agent_orch_subtasks，不碰任何现有表。
 * 路径口径与全站一致：EARTH_ONE_AI_DB_FILE 优先，否则
 * EARTH_ONE_DATA_DIR（默认 <cwd>/server_data）下的 one_ai.db。
 * 测试可传 customPath 用临时 DB 文件，互不污染。
 */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export type OrchRunStatus = 'running' | 'completed' | 'partial' | 'failed' | 'timeout';
export type OrchSubtaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped';

export interface OrchRunRecord {
  id: string;
  userId: string;
  sessionId: string;
  goal: string;
  status: OrchRunStatus;
  report: string;
  subtaskCount: number;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface OrchSubtaskRecord {
  id: string;
  runId: string;
  userId: string;
  role: string;
  title: string;
  prompt: string;
  dependsOn: string[];
  status: OrchSubtaskStatus;
  summary: string;
  error: string;
  createdAt: string;
  updatedAt: string;
}

export function resolveOrchDbPath(customPath?: string): string {
  if (customPath) return customPath;
  if (process.env.EARTH_ONE_AI_DB_FILE) return process.env.EARTH_ONE_AI_DB_FILE;
  const dir = process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data');
  return path.join(dir, 'one_ai.db');
}

function nowIso(): string {
  return new Date().toISOString();
}

export class OrchDb {
  private db: DatabaseSync;

  constructor(customPath?: string) {
    const finalPath = resolveOrchDbPath(customPath);
    const dir = path.dirname(finalPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(finalPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_orch_runs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        session_id TEXT NOT NULL DEFAULT '',
        goal TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'running',
        report TEXT NOT NULL DEFAULT '',
        subtask_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_agent_orch_runs_user ON agent_orch_runs(user_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS agent_orch_subtasks (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        prompt TEXT NOT NULL DEFAULT '',
        depends_on TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'pending',
        summary TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agent_orch_subtasks_run ON agent_orch_subtasks(run_id);
    `);
  }

  insertRun(run: Omit<OrchRunRecord, 'createdAt' | 'updatedAt' | 'finishedAt'>): void {
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO agent_orch_runs (id, user_id, session_id, goal, status, report, subtask_count, created_at, updated_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .run(run.id, run.userId, run.sessionId, run.goal, run.status, run.report, run.subtaskCount, ts, ts);
  }

  updateRun(
    id: string,
    patch: Partial<Pick<OrchRunRecord, 'status' | 'report' | 'subtaskCount'>> & { finished?: boolean }
  ): void {
    const sets: string[] = ['updated_at = ?'];
    const values: Array<string | number> = [nowIso()];
    if (patch.status !== undefined) {
      sets.push('status = ?');
      values.push(patch.status);
    }
    if (patch.report !== undefined) {
      sets.push('report = ?');
      values.push(patch.report);
    }
    if (patch.subtaskCount !== undefined) {
      sets.push('subtask_count = ?');
      values.push(patch.subtaskCount);
    }
    if (patch.finished) {
      sets.push('finished_at = ?');
      values.push(nowIso());
    }
    values.push(id);
    this.db.prepare(`UPDATE agent_orch_runs SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  }

  insertSubtask(sub: Omit<OrchSubtaskRecord, 'createdAt' | 'updatedAt'>): void {
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO agent_orch_subtasks (id, run_id, user_id, role, title, prompt, depends_on, status, summary, error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        sub.id,
        sub.runId,
        sub.userId,
        sub.role,
        sub.title,
        sub.prompt,
        JSON.stringify(sub.dependsOn || []),
        sub.status,
        sub.summary,
        sub.error,
        ts,
        ts
      );
  }

  updateSubtask(
    id: string,
    patch: Partial<Pick<OrchSubtaskRecord, 'status' | 'summary' | 'error'>>
  ): void {
    const sets: string[] = ['updated_at = ?'];
    const values: Array<string | number> = [nowIso()];
    if (patch.status !== undefined) {
      sets.push('status = ?');
      values.push(patch.status);
    }
    if (patch.summary !== undefined) {
      sets.push('summary = ?');
      values.push(patch.summary);
    }
    if (patch.error !== undefined) {
      sets.push('error = ?');
      values.push(patch.error);
    }
    values.push(id);
    this.db.prepare(`UPDATE agent_orch_subtasks SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  }

  private rowToRun(row: Record<string, unknown>): OrchRunRecord {
    return {
      id: String(row.id),
      userId: String(row.user_id),
      sessionId: String(row.session_id || ''),
      goal: String(row.goal || ''),
      status: String(row.status || 'running') as OrchRunStatus,
      report: String(row.report || ''),
      subtaskCount: Number(row.subtask_count || 0),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      finishedAt: row.finished_at ? String(row.finished_at) : null,
    };
  }

  private rowToSubtask(row: Record<string, unknown>): OrchSubtaskRecord {
    let dependsOn: string[] = [];
    try {
      const parsed = JSON.parse(String(row.depends_on || '[]'));
      if (Array.isArray(parsed)) dependsOn = parsed.map((d) => String(d));
    } catch {}
    return {
      id: String(row.id),
      runId: String(row.run_id),
      userId: String(row.user_id),
      role: String(row.role || ''),
      title: String(row.title || ''),
      prompt: String(row.prompt || ''),
      dependsOn,
      status: String(row.status || 'pending') as OrchSubtaskStatus,
      summary: String(row.summary || ''),
      error: String(row.error || ''),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  /** 按用户隔离列出编排记录（新到旧） */
  listRuns(userId: string, limit = 20): OrchRunRecord[] {
    const capped = Math.max(1, Math.min(50, Math.floor(limit) || 20));
    const rows = this.db
      .prepare('SELECT * FROM agent_orch_runs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(userId, capped) as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToRun(r));
  }

  /** 按用户隔离取单条记录（含子任务）；不是本人的返回 null（不泄露存在性） */
  getRun(userId: string, runId: string): { run: OrchRunRecord; subtasks: OrchSubtaskRecord[] } | null {
    const row = this.db
      .prepare('SELECT * FROM agent_orch_runs WHERE id = ? AND user_id = ?')
      .get(runId, userId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const subRows = this.db
      .prepare('SELECT * FROM agent_orch_subtasks WHERE run_id = ? ORDER BY created_at ASC, id ASC')
      .all(runId) as Array<Record<string, unknown>>;
    return { run: this.rowToRun(row), subtasks: subRows.map((r) => this.rowToSubtask(r)) };
  }

  close(): void {
    try {
      this.db.close();
    } catch {}
  }
}

let sharedDb: OrchDb | null = null;

/** 进程内共享连接（生产路径）；测试请直接 new OrchDb(临时路径) 并经 deps 注入 */
export function getOrchDb(): OrchDb {
  if (!sharedDb) sharedDb = new OrchDb();
  return sharedDb;
}
