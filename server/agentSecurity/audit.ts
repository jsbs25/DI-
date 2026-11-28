/**
 * One Sentinel 安全管理 · 安全审计日志。
 *
 * detail 入库前脱敏：key/token/password/secret/credential 类字段一律打码，
 * 序列化后截断（默认 1000 字符）。绝不记录密钥数值。
 * 与现有 ai_tool_audit（工具执行审计）互补：本表记安全事件
 * （急停开关、权限拒绝、确认门拦截等）。
 */
import { randomBytes } from 'node:crypto';
import { getAgentSecurityDb } from './db.ts';

const SECRET_KEY_RE = /pass|secret|token|api[_-]?key|credential|auth|cookie|session/i;
const MAX_DETAIL_CHARS = 1000;

export function sanitizeAuditDetail(detail: unknown): string {
  if (detail === undefined || detail === null) return '';
  let text: string;
  if (typeof detail === 'string') {
    text = detail;
  } else {
    try {
      text = JSON.stringify(detail, (k, v) => (SECRET_KEY_RE.test(k) ? '***' : v));
    } catch {
      text = String(detail);
    }
  }
  // 字符串形态里也兜底打码：password=xxx / "token": "xxx" 等
  text = text
    .replace(/((?:password|passwd|pwd|token|secret|api[_-]?key|credential)\s*[:=]\s*)[^\s,;}"']+/gi, '$1***')
    .replace(/("(?:password|passwd|pwd|token|secret|api[_-]?key|credential)"\s*:\s*")[^"]*"/gi, '$1***"');
  return text.slice(0, MAX_DETAIL_CHARS);
}

export interface AuditEntryInput {
  userId?: string | null;
  action: string;
  target?: string | null;
  detail?: unknown;
  result?: string;
}

export interface AuditRow {
  id: string;
  userId: string | null;
  action: string;
  target: string | null;
  detail: string;
  result: string;
  createdAt: string;
}

export function recordAudit(entry: AuditEntryInput): AuditRow {
  const row: AuditRow = {
    id: `as_${Date.now().toString(36)}_${randomBytes(5).toString('hex')}`,
    userId: entry.userId ?? null,
    action: String(entry.action || 'unknown').slice(0, 128),
    target: entry.target ? String(entry.target).slice(0, 256) : null,
    detail: sanitizeAuditDetail(entry.detail),
    result: String(entry.result || 'ok').slice(0, 64),
    createdAt: new Date().toISOString(),
  };
  try {
    getAgentSecurityDb()
      .prepare(
        'INSERT INTO agent_audit_logs (id, user_id, action, target, detail, result, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(row.id, row.userId, row.action, row.target, row.detail, row.result, row.createdAt);
  } catch {
    // 审计写失败绝不阻断主流程
  }
  return row;
}

export interface AuditFilters {
  userId?: string;
  action?: string;
  result?: string;
  from?: string;
  to?: string;
}

export interface AuditPage {
  page?: number;
  pageSize?: number;
}

export function queryAudit(filters: AuditFilters = {}, page: AuditPage = {}): {
  rows: AuditRow[];
  total: number;
  page: number;
  pageSize: number;
} {
  const pageNum = Math.max(1, Math.floor(Number(page.page) || 1));
  const pageSize = Math.max(1, Math.min(200, Math.floor(Number(page.pageSize) || 50)));
  const where: string[] = [];
  const params: (string | number | null)[] = [];
  if (filters.userId) {
    where.push('user_id = ?');
    params.push(filters.userId);
  }
  if (filters.action) {
    where.push('action = ?');
    params.push(filters.action);
  }
  if (filters.result) {
    where.push('result = ?');
    params.push(filters.result);
  }
  if (filters.from) {
    where.push('created_at >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('created_at <= ?');
    params.push(filters.to);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getAgentSecurityDb();
  const totalRow = db.prepare(`SELECT COUNT(*) AS c FROM agent_audit_logs ${whereSql}`).get(...params) as { c: number };
  const raw = db
    .prepare(
      `SELECT id, user_id, action, target, detail, result, created_at FROM agent_audit_logs ${whereSql}
       ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (pageNum - 1) * pageSize) as any[];
  return {
    rows: raw.map((r) => ({
      id: String(r.id),
      userId: r.user_id ?? null,
      action: String(r.action),
      target: r.target ?? null,
      detail: String(r.detail || ''),
      result: String(r.result || 'ok'),
      createdAt: String(r.created_at),
    })),
    total: Number(totalRow?.c || 0),
    page: pageNum,
    pageSize,
  };
}
