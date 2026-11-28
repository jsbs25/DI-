/**
 * One Sentinel 安全管理 · 专用数据库连接（node:sqlite 自开连接）。
 *
 * 路径口径与 server/oneAi/db.ts 一致：EARTH_ONE_AI_DB_FILE 优先，
 * 否则 EARTH_ONE_DATA_DIR（默认 ./server_data）下的 one_ai.db。
 * 测试可用 ONE_AGENT_SECURITY_DB_FILE 指向临时库，绝不碰生产库。
 * 只建两张表：agent_security_flags（急停等开关标记）、agent_audit_logs（安全审计）。
 */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

function resolveDbPath(): string {
  if (process.env.ONE_AGENT_SECURITY_DB_FILE) return process.env.ONE_AGENT_SECURITY_DB_FILE;
  if (process.env.EARTH_ONE_AI_DB_FILE) return process.env.EARTH_ONE_AI_DB_FILE;
  const dir = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
  return path.join(dir, 'one_ai.db');
}

let db: DatabaseSync | null = null;

export function getAgentSecurityDb(): DatabaseSync {
  if (db) return db;
  const finalPath = resolveDbPath();
  const dir = path.dirname(finalPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  db = new DatabaseSync(finalPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_security_flags (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT '',
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      action TEXT NOT NULL,
      target TEXT,
      detail TEXT NOT NULL DEFAULT '',
      result TEXT NOT NULL DEFAULT 'ok',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_audit_user_time ON agent_audit_logs(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_agent_audit_action_time ON agent_audit_logs(action, created_at);
  `);
  return db;
}

/** 测试用：关掉连接并清掉单例，下次按新环境变量重开。生产代码不要调。 */
export function _resetAgentSecurityDbForTest(): void {
  try {
    db?.close();
  } catch {}
  db = null;
}

export function getSecurityFlag(key: string): string | null {
  try {
    const row = getAgentSecurityDb()
      .prepare('SELECT value FROM agent_security_flags WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? String(row.value) : null;
  } catch {
    return null;
  }
}

export function setSecurityFlag(key: string, value: string, updatedBy?: string | null): void {
  getAgentSecurityDb()
    .prepare(
      `INSERT INTO agent_security_flags (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    )
    .run(key, value, updatedBy ?? null, new Date().toISOString());
}
