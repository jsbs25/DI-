// 来源智能（ONE INTELLIGENCE）：每域名档案表 + API 数据。
//
// 评分口径（流行≠可靠）：reliability 只由可核验证据构成——
// 抓取成功率（真实 crawl_log）、元数据完整度（作者/日期/结构化数据的
// 已索引文档占比）、新鲜度（最后核验距今）。不使用流量/流行度/域名年龄，
// 高权威域名不自动正确。证据不足（抓取尝试 <3）时 reliability=null
// 并明示原因，绝不给无证据的可靠性数字。
// Boss 可见全档案；普通用户只见结果级可靠性（有证据才给，见 publicSourceView）。
import type { SearchDb } from '../storage/db.ts';

export interface SourceProfile {
  domain: string;
  firstSeenAt: string | null;
  lastFetchAt: string | null;
  lastVerifiedAt: string | null;
  fetchAttempts: number;
  fetchSuccesses: number;
  successRate: number | null;
  robotsBlocked: number;
  robotsStatus: string;
  indexedDocuments: number;
  qualitySignals: Record<string, unknown>;
  reliability: number | null;
  reliabilityBasis: string | null;
  updatedAt: string;
}

const MIN_ATTEMPTS_FOR_RELIABILITY = 3;

function iso(ms: number | null | undefined): string | null {
  return ms && ms > 0 ? new Date(ms).toISOString() : null;
}

/** 从 crawl_log/domain_state/documents 派生刷新单个域名档案并落表。 */
export function refreshSourceProfile(db: SearchDb, domain: string): SourceProfile {
  const log = db.prepare(
    `SELECT COUNT(*) AS attempts,
            SUM(CASE WHEN outcome IN ('fetched','not_modified') THEN 1 ELSE 0 END) AS successes,
            SUM(CASE WHEN outcome='robots_blocked' THEN 1 ELSE 0 END) AS robots_blocked,
            MIN(at) AS first_at, MAX(at) AS last_at
     FROM crawl_log WHERE domain=?`,
  ).get(domain) as {
    attempts: number; successes: number | null; robots_blocked: number | null;
    first_at: number | null; last_at: number | null;
  };
  const state = db.prepare(
    'SELECT robots_status,last_fetch_at FROM domain_state WHERE domain=?',
  ).get(domain) as { robots_status: string; last_fetch_at: number } | undefined;
  const docs = db.prepare(
    `SELECT COUNT(*) AS c, MAX(last_verified_at) AS last_verified,
            AVG(LENGTH(main_content)) AS avg_len
     FROM documents WHERE domain=?`,
  ).get(domain) as { c: number; last_verified: string | null; avg_len: number | null };
  const qualityRows = db.prepare(
    'SELECT quality_signals FROM documents WHERE domain=? LIMIT 500',
  ).all(domain) as Array<{ quality_signals: string }>;
  let withAuthor = 0, withDate = 0, withStructured = 0;
  for (const r of qualityRows) {
    try {
      const q = JSON.parse(r.quality_signals) as Record<string, unknown>;
      if (q.hasAuthor) withAuthor++;
      if (q.hasDate) withDate++;
      if (q.structuredData) withStructured++;
    } catch { /* 坏信号忽略 */ }
  }
  const n = qualityRows.length;
  const metadataCompleteness = n
    ? (withAuthor + withDate + withStructured) / (3 * n) : 0;
  const attempts = log.attempts;
  const successes = log.successes ?? 0;
  const successRate = attempts > 0 ? successes / attempts : null;
  const lastVerifiedAt = docs.last_verified;
  const freshnessDays = lastVerifiedAt
    ? (Date.now() - Date.parse(lastVerifiedAt)) / 86400_000 : null;
  const freshnessScore = freshnessDays === null ? 0
    : Math.max(0, 1 - freshnessDays / 90);

  let reliability: number | null = null;
  let reliabilityBasis: string | null = null;
  if (attempts >= MIN_ATTEMPTS_FOR_RELIABILITY && successRate !== null) {
    reliability = Math.round(
      (0.5 * successRate + 0.3 * metadataCompleteness + 0.2 * freshnessScore) * 1000) / 1000;
    reliabilityBasis =
      `抓取成功率 ${successes}/${attempts}、元数据完整度 ${(metadataCompleteness * 100).toFixed(0)}%` +
      `（${n} 篇已索引）、最后核验 ${lastVerifiedAt || '无'}；不含流行度/流量因素`;
  } else {
    reliabilityBasis = `证据不足：抓取尝试 ${attempts} 次（需 ≥${MIN_ATTEMPTS_FOR_RELIABILITY}），不给可靠性数字`;
  }

  const profile: SourceProfile = {
    domain,
    firstSeenAt: iso(log.first_at),
    lastFetchAt: iso(state?.last_fetch_at) || iso(log.last_at),
    lastVerifiedAt,
    fetchAttempts: attempts,
    fetchSuccesses: successes,
    successRate,
    robotsBlocked: log.robots_blocked ?? 0,
    robotsStatus: state?.robots_status || 'unknown',
    indexedDocuments: docs.c,
    qualitySignals: {
      avgContentLength: docs.avg_len ? Math.round(docs.avg_len) : 0,
      authorRatio: n ? withAuthor / n : null,
      dateRatio: n ? withDate / n : null,
      structuredDataRatio: n ? withStructured / n : null,
      metadataCompleteness: n ? metadataCompleteness : null,
      freshnessDays: freshnessDays === null ? null : Math.round(freshnessDays * 10) / 10,
    },
    reliability,
    reliabilityBasis,
    updatedAt: new Date().toISOString(),
  };
  try {
    db.prepare(
      `INSERT INTO source_profiles(domain,first_seen_at,last_fetch_at,last_verified_at,
        fetch_attempts,fetch_successes,success_rate,robots_blocked,robots_status,
        indexed_documents,quality_signals,reliability,reliability_basis,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(domain) DO UPDATE SET
        first_seen_at=excluded.first_seen_at, last_fetch_at=excluded.last_fetch_at,
        last_verified_at=excluded.last_verified_at, fetch_attempts=excluded.fetch_attempts,
        fetch_successes=excluded.fetch_successes, success_rate=excluded.success_rate,
        robots_blocked=excluded.robots_blocked, robots_status=excluded.robots_status,
        indexed_documents=excluded.indexed_documents, quality_signals=excluded.quality_signals,
        reliability=excluded.reliability, reliability_basis=excluded.reliability_basis,
        updated_at=excluded.updated_at`,
    ).run(profile.domain, profile.firstSeenAt, profile.lastFetchAt, profile.lastVerifiedAt,
      profile.fetchAttempts, profile.fetchSuccesses, profile.successRate,
      profile.robotsBlocked, profile.robotsStatus, profile.indexedDocuments,
      JSON.stringify(profile.qualitySignals), profile.reliability,
      profile.reliabilityBasis, profile.updatedAt);
  } catch { /* 档案落表失败不阻断读取 */ }
  return profile;
}

export function listSourceProfiles(db: SearchDb, limit = 100): SourceProfile[] {
  const domains = db.prepare(
    `SELECT domain FROM (
       SELECT domain FROM crawl_log UNION SELECT domain FROM documents
       UNION SELECT domain FROM domain_state
     ) ORDER BY domain LIMIT ?`,
  ).all(Math.min(limit, 500)) as Array<{ domain: string }>;
  return domains.map((d) => refreshSourceProfile(db, d.domain));
}

/** 普通用户视图：只有结果级可靠性（有证据才给），不暴露抓取内部细节。 */
export function publicSourceView(db: SearchDb, domain: string): Record<string, unknown> {
  const p = refreshSourceProfile(db, domain);
  return {
    domain: p.domain,
    reliability: p.reliability,
    reliabilityBasis: p.reliability === null ? p.reliabilityBasis : '基于抓取成功率、元数据完整度与核验新鲜度（不含流行度）',
    lastVerifiedAt: p.lastVerifiedAt,
    evidence: { fetchAttempts: p.fetchAttempts, indexedDocuments: p.indexedDocuments },
  };
}
