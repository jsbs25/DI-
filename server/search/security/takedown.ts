// 内容移除与保留流程（M10）：takedown（Boss only，路由层把关）+ 保留期清理。
// 移除范围：索引文档+FTS+版本、frontier 待抓项、KG 中以该 URL/域名为
// 证据的关系；全程写 takedown_log 审计。保留期由 ONE_SEARCH_RETENTION_DAYS
// 配置（默认 365，0=不自动过期），retention/run 手动触发（不自设定时器
// 删数据，避免无人值守误删；自主调度须另行批准）。
import type { SearchDb } from '../storage/db.ts';
import { domainOf, normalizeUrl } from '../discovery/urlNormalize.ts';

export interface TakedownResult {
  target: string;
  targetKind: 'url' | 'domain' | 'retention';
  documentsRemoved: number;
  frontierRemoved: number;
  relationsRemoved: number;
}

function deleteDocuments(db: SearchDb, where: string, args: unknown[]): number {
  const rows = db.prepare(`SELECT document_id FROM documents WHERE ${where}`)
    .all(...(args as never[])) as Array<{ document_id: string }>;
  for (const r of rows) {
    db.prepare('DELETE FROM documents_fts WHERE document_id=?').run(r.document_id);
    db.prepare('DELETE FROM document_versions WHERE document_id=?').run(r.document_id);
    db.prepare('DELETE FROM documents WHERE document_id=?').run(r.document_id);
  }
  return rows.length;
}

function logTakedown(db: SearchDb, r: TakedownResult, reason: string, requestedBy: string): void {
  try {
    db.prepare(
      `INSERT INTO takedown_log(target,target_kind,reason,requested_by,
        documents_removed,frontier_removed,relations_removed,at)
       VALUES(?,?,?,?,?,?,?,?)`,
    ).run(r.target, r.targetKind, reason.slice(0, 500), requestedBy.slice(0, 100),
      r.documentsRemoved, r.frontierRemoved, r.relationsRemoved, new Date().toISOString());
  } catch { /* 审计失败不回滚移除本身 */ }
}

/** 按 URL 或域名下架。url 与 domain 至少给一个。 */
export function takedown(
  db: SearchDb,
  input: { url?: string; domain?: string; reason?: string; requestedBy?: string },
): TakedownResult {
  let result: TakedownResult;
  db.exec('BEGIN');
  try {
    if (input.url) {
      const norm = normalizeUrl(input.url) || input.url;
      const documentsRemoved = deleteDocuments(
        db, 'canonical_url=? OR original_url=?', [norm, input.url]);
      const frontier = db.prepare('DELETE FROM frontier WHERE url=? OR url=?')
        .run(norm, input.url);
      const relations = db.prepare('DELETE FROM kg_relations WHERE evidence_url=? OR evidence_url=?')
        .run(norm, input.url);
      result = {
        target: norm, targetKind: 'url', documentsRemoved,
        frontierRemoved: Number(frontier.changes),
        relationsRemoved: Number(relations.changes),
      };
    } else if (input.domain) {
      const domain = input.domain.toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
      const documentsRemoved = deleteDocuments(db, 'domain=?', [domain]);
      const frontier = db.prepare('DELETE FROM frontier WHERE domain=?').run(domain);
      const relations = db.prepare(
        'DELETE FROM kg_relations WHERE evidence_url LIKE ?',
      ).run(`%://${domain}/%`);
      result = {
        target: domain, targetKind: 'domain', documentsRemoved,
        frontierRemoved: Number(frontier.changes),
        relationsRemoved: Number(relations.changes),
      };
    } else {
      throw new Error('takedown requires url or domain');
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  logTakedown(db, result, input.reason || '', input.requestedBy || '');
  return result;
}

/**
 * 保留期清理：删 last_verified_at 早于保留期的文档，及同龄的
 * crawl_log/adapter_attempts。retentionDays=0 时不删任何东西并明示。
 */
export function runRetention(
  db: SearchDb, retentionDays: number, requestedBy = '',
): TakedownResult & { retentionDays: number; cutoff: string | null } {
  if (!retentionDays || retentionDays <= 0) {
    return {
      target: 'retention', targetKind: 'retention', documentsRemoved: 0,
      frontierRemoved: 0, relationsRemoved: 0, retentionDays: 0, cutoff: null,
    };
  }
  const cutoffMs = Date.now() - retentionDays * 86400_000;
  const cutoff = new Date(cutoffMs).toISOString();
  let result: TakedownResult;
  db.exec('BEGIN');
  try {
    const documentsRemoved = deleteDocuments(db, 'last_verified_at<?', [cutoff]);
    const relations = db.prepare('DELETE FROM kg_relations WHERE observed_at<?').run(cutoff);
    db.prepare('DELETE FROM crawl_log WHERE at<?').run(cutoffMs);
    db.prepare('DELETE FROM adapter_attempts WHERE at<?').run(cutoffMs);
    result = {
      target: `retention>${retentionDays}d`, targetKind: 'retention',
      documentsRemoved, frontierRemoved: 0,
      relationsRemoved: Number(relations.changes),
    };
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  logTakedown(db, result, `retention ${retentionDays} days`, requestedBy);
  return { ...result, retentionDays, cutoff };
}

export { domainOf };
