// Frontier Manager（M2-B）：持久优先级队列。P0 用户触发 / P1 新发现权威 /
// P2 新鲜常更新 / P3 常规复爬 / P4 低优先。重试指数退避、死信、背压上限。
import type { SearchDb } from '../storage/db.ts';
import { normalizeUrl, domainOf, isCrawlableUrl } from '../discovery/urlNormalize.ts';
import { isObviouslyUnsafeUrl, isInternalServiceUrl } from '../security/ssrf.ts';

export interface FrontierItem {
  id: number;
  url: string;
  domain: string;
  priority: number;
  depth: number;
  status: string;
  discovery_source: string;
  discovered_from: string | null;
  attempts: number;
  etag: string | null;
  last_modified_header: string | null;
  sitemap_lastmod: string | null;
}

export interface EnqueueOptions {
  priority?: number;
  depth?: number;
  discoverySource?: string;
  discoveredFrom?: string;
  sitemapLastmod?: string | null;
  /** 已索引文档复爬时带条件请求头 */
  etag?: string | null;
  lastModifiedHeader?: string | null;
  /** 强制重新入队（已 done 的 URL 复爬） */
  force?: boolean;
}

export class Frontier {
  constructor(
    private db: SearchDb,
    private maxQueue: number,
    private maxRetries: number,
    /** 仅测试注入：允许 localhost 测试站入队。生产永不开启。 */
    private allowPrivateForTests = false,
  ) {}

  queueSize(): number {
    const row = this.db.prepare(
      "SELECT COUNT(*) AS c FROM frontier WHERE status IN ('queued','fetching')",
    ).get() as { c: number };
    return row.c;
  }

  /** 入队（规范化+去重+背压）。返回 true=新入队/已提升优先级 */
  enqueue(rawUrl: string, opts: EnqueueOptions = {}): boolean {
    const url = normalizeUrl(rawUrl);
    if (!url || !isCrawlableUrl(url)) return false;
    if (!this.allowPrivateForTests && isObviouslyUnsafeUrl(url)) return false;
    if (isInternalServiceUrl(url)) return false; // 爬虫绝不访问 ONE 内部服务
    const priority = Math.min(4, Math.max(0, opts.priority ?? 3));
    const now = Date.now();
    const existing = this.db.prepare('SELECT id,status,priority FROM frontier WHERE url=?').get(url) as
      | { id: number; status: string; priority: number } | undefined;
    if (existing) {
      if (existing.status === 'queued') {
        if (priority < existing.priority) {
          this.db.prepare('UPDATE frontier SET priority=?, updated_at=? WHERE id=?').run(priority, now, existing.id);
          return true;
        }
        return false;
      }
      if (existing.status === 'fetching') return false;
      if (!opts.force && existing.status === 'done') return false;
      // failed/dead/blocked 或 force 复爬：重置
      this.db.prepare(
        `UPDATE frontier SET status='queued', priority=?, depth=?, discovery_source=?,
         attempts=0, next_attempt_at=0, last_error=NULL, etag=?, last_modified_header=?,
         sitemap_lastmod=?, updated_at=? WHERE id=?`,
      ).run(priority, opts.depth ?? 0, opts.discoverySource ?? 'seed',
        opts.etag ?? null, opts.lastModifiedHeader ?? null, opts.sitemapLastmod ?? null, now, existing.id);
      return true;
    }
    if (this.queueSize() >= this.maxQueue) return false; // 背压：队列满拒绝新入队
    this.db.prepare(
      `INSERT INTO frontier(url,domain,priority,depth,status,discovery_source,discovered_from,
       attempts,next_attempt_at,etag,last_modified_header,sitemap_lastmod,created_at,updated_at)
       VALUES(?,?,?,?, 'queued', ?,?,0,0,?,?,?,?,?)`,
    ).run(url, domainOf(url), priority, opts.depth ?? 0, opts.discoverySource ?? 'seed',
      opts.discoveredFrom ?? null, opts.etag ?? null, opts.lastModifiedHeader ?? null,
      opts.sitemapLastmod ?? null, now, now);
    return true;
  }

  enqueueMany(urls: string[], opts: EnqueueOptions = {}): number {
    let added = 0;
    for (const u of urls) if (this.enqueue(u, opts)) added++;
    return added;
  }

  /**
   * 领取下一批可抓项：优先级序、到期、跳过忙碌/限速中的域名（按域名调度）。
   * busyDomains: 达到单主机并发的域名；coolingDomains: 未过单主机间隔的域名。
   */
  claim(
    limit: number,
    busyDomains: Set<string>,
    coolingDomains: Set<string>,
    hostConcurrency = 1,
    hostInFlight: Map<string, number> = new Map(),
  ): FrontierItem[] {
    const now = Date.now();
    const rows = this.db.prepare(
      `SELECT * FROM frontier WHERE status='queued' AND next_attempt_at<=?
       ORDER BY priority ASC, created_at ASC LIMIT ?`,
    ).all(now, Math.max(limit * 20, 100)) as unknown as FrontierItem[];
    const picked: FrontierItem[] = [];
    const pickedPerDomain = new Map<string, number>();
    for (const row of rows) {
      if (picked.length >= limit) break;
      const alreadyInFlight = hostInFlight.get(row.domain) ?? 0;
      const alreadyPicked = pickedPerDomain.get(row.domain) ?? 0;
      if (
        busyDomains.has(row.domain) ||
        coolingDomains.has(row.domain) ||
        alreadyInFlight + alreadyPicked >= Math.max(1, hostConcurrency)
      ) continue;
      const upd = this.db.prepare(
        "UPDATE frontier SET status='fetching', updated_at=? WHERE id=? AND status='queued'",
      ).run(now, row.id);
      if (Number(upd.changes) > 0) {
        picked.push({ ...row, status: 'fetching' });
        pickedPerDomain.set(row.domain, alreadyPicked + 1);
      }
    }
    return picked;
  }

  markDone(id: number): void {
    this.db.prepare("UPDATE frontier SET status='done', last_error=NULL, updated_at=? WHERE id=?")
      .run(Date.now(), id);
  }

  markRobotsBlocked(id: number): void {
    this.db.prepare("UPDATE frontier SET status='blocked_robots', updated_at=? WHERE id=?")
      .run(Date.now(), id);
  }

  /** 失败：指数退避重试（30s→60s→120s…上限 1h + 抖动），超限进死信 */
  markFailed(id: number, error: string, retryable = true): 'retry' | 'dead' {
    const row = this.db.prepare('SELECT attempts FROM frontier WHERE id=?').get(id) as { attempts: number } | undefined;
    const attempts = (row?.attempts ?? 0) + 1;
    const now = Date.now();
    if (!retryable || attempts > this.maxRetries) {
      this.db.prepare(
        "UPDATE frontier SET status='dead', attempts=?, last_error=?, updated_at=? WHERE id=?",
      ).run(attempts, error.slice(0, 500), now, id);
      return 'dead';
    }
    const backoff = Math.min(3600_000, 30_000 * 2 ** (attempts - 1)) + Math.floor(Math.random() * 5000);
    this.db.prepare(
      "UPDATE frontier SET status='queued', attempts=?, next_attempt_at=?, last_error=?, updated_at=? WHERE id=?",
    ).run(attempts, now + backoff, error.slice(0, 500), now, id);
    return 'retry';
  }

  /** 进程重启恢复：fetching 残留回队列 */
  recoverStuck(): number {
    const r = this.db.prepare(
      "UPDATE frontier SET status='queued', next_attempt_at=0 WHERE status='fetching'",
    ).run();
    return Number(r.changes);
  }

  /** Count only retry-ready rows; future backoff items must not keep a batch sleeping. */
  readyQueueSize(now = Date.now()): number {
    const row = this.db.prepare(
      "SELECT COUNT(*) AS count FROM frontier WHERE status='queued' AND next_attempt_at<=?",
    ).get(now) as { count: number };
    return row.count;
  }

  stats(): Record<string, number> {
    const rows = this.db.prepare(
      'SELECT status, priority, COUNT(*) AS c FROM frontier GROUP BY status, priority',
    ).all() as Array<{ status: string; priority: number; c: number }>;
    const out: Record<string, number> = { queued: 0, fetching: 0, done: 0, dead: 0, blocked_robots: 0 };
    for (const r of rows) {
      out[r.status] = (out[r.status] || 0) + r.c;
      if (r.status === 'queued') out[`queued_p${r.priority}`] = r.c;
    }
    return out;
  }

  deadLetters(limit = 50): Array<Record<string, unknown>> {
    return this.db.prepare(
      "SELECT url,domain,attempts,last_error,updated_at FROM frontier WHERE status='dead' ORDER BY updated_at DESC LIMIT ?",
    ).all(limit) as Array<Record<string, unknown>>;
  }
}
