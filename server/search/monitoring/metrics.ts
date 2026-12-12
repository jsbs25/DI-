// 监控指标（Part X）：爬虫/索引/搜索/资源，全部来自真实计数。
import type { SearchDb } from '../storage/db.ts';
import { readMetrics } from '../storage/db.ts';
import type { OneCrawler } from '../crawling/crawler.ts';
import { statSync } from 'node:fs';

export function collectMetrics(db: SearchDb, crawler: OneCrawler, dbPath: string): Record<string, unknown> {
  const one = (sql: string, ...args: unknown[]) =>
    (db.prepare(sql).get(...(args as never[])) as { c: number }).c;
  const dayAgo = Date.now() - 24 * 3600_000;
  const avgFetch = db.prepare(
    "SELECT AVG(duration_ms) AS a FROM crawl_log WHERE at>=? AND outcome='fetched'",
  ).get(dayAgo) as { a: number | null };
  let dbBytes = 0;
  try { if (dbPath !== ':memory:') dbBytes = statSync(dbPath).size; } catch { /* noop */ }
  const mem = process.memoryUsage();
  return {
    crawler: {
      paused: crawler.paused,
      activeWorkers: crawler.activeCount,
      frontier: crawler.frontier.stats(),
      deadLetters: crawler.frontier.deadLetters(10),
      fetched24h: one("SELECT COUNT(*) c FROM crawl_log WHERE at>=? AND outcome='fetched'", dayAgo),
      failed24h: one("SELECT COUNT(*) c FROM crawl_log WHERE at>=? AND outcome IN ('failed','dead')", dayAgo),
      robotsBlocked24h: one("SELECT COUNT(*) c FROM crawl_log WHERE at>=? AND outcome='robots_blocked'", dayAgo),
      notModified24h: one("SELECT COUNT(*) c FROM crawl_log WHERE at>=? AND outcome='not_modified'", dayAgo),
      avgFetchMs24h: avgFetch.a ? Math.round(avgFetch.a) : 0,
    },
    index: {
      ...crawler.indexer.stats(),
      dbBytes,
    },
    search: readMetrics(db),
    resources: {
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      uptimeSec: Math.round(process.uptime()),
    },
  };
}
