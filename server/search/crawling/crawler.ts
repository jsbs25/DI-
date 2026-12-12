// ONE CRAWLER（M2/M8）：真后端抓取管线。
// claim(frontier) → robots 校验 → 单主机限速/并发 → HTTP 抓取 → 抽取 →
// 去重/索引 → 内链入队（深度/预算内）。事件回调供编排层流式输出真实进度。
import type { OneSearchConfig } from '../config.ts';
import type { SearchDb } from '../storage/db.ts';
import { bumpMetric } from '../storage/db.ts';
import { Frontier, type FrontierItem } from '../frontier/frontier.ts';
import { fetchPage } from '../fetching/fetcher.ts';
import {
  adaptContent, classifyAdapterFailure, recordAdapterAttempt,
} from '../adaptive/registry.ts';
import { extractRelationsForDocument } from '../intelligence/knowledgeGraph.ts';
import { refreshSourceProfile } from '../intelligence/sourceProfiles.ts';
import { Indexer } from '../indexing/indexer.ts';
import { parseRobotsTxt, robotsAllows, robotsCrawlDelayMs, type RobotsTxt } from './robots.ts';
import { parseSitemap } from '../discovery/sitemap.ts';
import { domainOf, normalizeUrl } from '../discovery/urlNormalize.ts';

export type CrawlEvent =
  | { kind: 'fetch.started'; url: string }
  | { kind: 'fetch.completed'; url: string; status: number; bytes: number; durationMs: number }
  | { kind: 'extraction.completed'; url: string; title: string; contentLength: number }
  | { kind: 'index.updated'; url: string; documentId: string; created: boolean }
  | { kind: 'fetch.failed'; url: string; error: string }
  | { kind: 'robots.blocked'; url: string };

export interface CrawlRunStats {
  attempted: number;
  fetched: number;
  notModified: number;
  robotsBlocked: number;
  failed: number;
  dead: number;
  indexed: number;
  discoveredLinks: number;
  domains: string[];
  avgFetchMs: number;
  durationMs: number;
}

const ROBOTS_TTL_MS = 24 * 3600_000;

export class OneCrawler {
  readonly frontier: Frontier;
  readonly indexer: Indexer;
  paused = false;
  private hostInFlight = new Map<string, number>();
  private hostLastFetch = new Map<string, number>();
  private robotsCache = new Map<string, RobotsTxt>();
  private activeWorkers = 0;
  /** In-process reservations prevent concurrent batches from overspending the daily page budget. */
  private reservedDailyPages = 0;

  constructor(private db: SearchDb, private cfg: OneSearchConfig) {
    this.frontier = new Frontier(db, cfg.maxQueue, cfg.maxRetries, cfg.allowPrivateForTests);
    this.indexer = new Indexer(db);
    this.frontier.recoverStuck();
  }

  get activeCount(): number { return this.activeWorkers; }

  private logCrawl(url: string, outcome: string, status: number | null, bytes: number, durationMs: number, error?: string): void {
    try {
      this.db.prepare(
        'INSERT INTO crawl_log(url,domain,outcome,http_status,bytes,duration_ms,error,at) VALUES(?,?,?,?,?,?,?,?)',
      ).run(url, domainOf(url), outcome, status, bytes, durationMs, error?.slice(0, 300) ?? null, Date.now());
    } catch { /* 日志失败不阻断 */ }
  }

  /** robots.txt 获取+缓存（DB 持久 + 内存）；遵守 crawl-delay */
  async getRobots(origin: string, signal?: AbortSignal): Promise<RobotsTxt> {
    const cached = this.robotsCache.get(origin);
    if (cached && Date.now() - cached.fetchedAt < ROBOTS_TTL_MS) return cached;
    const row = this.db.prepare(
      'SELECT robots_status,robots_body,robots_fetched_at FROM domain_state WHERE domain=?',
    ).get(domainOf(origin)) as { robots_status: string; robots_body: string | null; robots_fetched_at: number } | undefined;
    if (row && Date.now() - row.robots_fetched_at < ROBOTS_TTL_MS && row.robots_status !== 'unknown') {
      const robots: RobotsTxt = row.robots_status === 'ok' && row.robots_body
        ? { ...parseRobotsTxt(row.robots_body), fetchedAt: row.robots_fetched_at }
        : { groups: [], sitemaps: [], status: row.robots_status as RobotsTxt['status'], fetchedAt: row.robots_fetched_at };
      this.robotsCache.set(origin, robots);
      return robots;
    }
    const res = await fetchPage(`${origin}/robots.txt`, { ...this.cfg, maxResponseBytes: 512_000 }, { signal });
    let robots: RobotsTxt;
    if (res.ok && res.status === 200) robots = parseRobotsTxt(res.text);
    else if (res.status === 404 || res.status === 410) robots = { groups: [], sitemaps: [], status: 'missing', fetchedAt: Date.now() };
    else robots = { groups: [], sitemaps: [], status: 'unavailable', fetchedAt: Date.now() };
    this.robotsCache.set(origin, robots);
    try {
      this.db.prepare(`
        INSERT INTO domain_state(domain,robots_status,robots_body,robots_fetched_at,crawl_delay_ms)
        VALUES(?,?,?,?,?)
        ON CONFLICT(domain) DO UPDATE SET robots_status=excluded.robots_status,
          robots_body=excluded.robots_body, robots_fetched_at=excluded.robots_fetched_at,
          crawl_delay_ms=excluded.crawl_delay_ms
      `).run(domainOf(origin), robots.status, robots.status === 'ok' ? res.text.slice(0, 200_000) : null,
        robots.fetchedAt, robotsCrawlDelayMs(robots));
    } catch { /* noop */ }
    return robots;
  }

  /** sitemap 发现：robots 声明 + /sitemap.xml，index 递归一层，条目入队 P2 */
  async discoverSitemap(
    origin: string,
    signal?: AbortSignal,
    requestedSitemapUrl?: string,
  ): Promise<number> {
    const robots = await this.getRobots(origin, signal);
    const explicit = requestedSitemapUrl ? normalizeUrl(requestedSitemapUrl) : null;
    const explicitSameOrigin = explicit && new URL(explicit).origin === new URL(origin).origin
      ? explicit
      : null;
    const sitemapUrls = [...new Set([
      ...(explicitSameOrigin ? [explicitSameOrigin] : []),
      ...robots.sitemaps,
      `${origin}/sitemap.xml`,
    ])].slice(0, 5);
    let added = 0;
    const queue = [...sitemapUrls];
    let fetched = 0;
    while (queue.length && fetched < 10) {
      const smUrl = queue.shift()!;
      fetched++;
      const res = await fetchPage(smUrl, { ...this.cfg, maxResponseBytes: 5_000_000 }, { signal, acceptXml: true });
      if (!res.ok || !res.text.includes('<')) continue;
      const parsed = parseSitemap(res.text);
      if (parsed.isIndex) {
        for (const child of parsed.childSitemaps.slice(0, 5)) queue.push(child);
      } else {
        for (const entry of parsed.entries.slice(0, 1000)) {
          if (added >= 2000) break; // 单次 sitemap 发现入队预算
          if (this.frontier.enqueue(entry.url, {
            priority: 2, depth: 1, discoverySource: 'sitemap', sitemapLastmod: entry.lastmod,
          })) added++;
        }
      }
    }
    return added;
  }

  private coolingDomains(): Set<string> {
    const now = Date.now();
    const cooling = new Set<string>();
    for (const [domain, last] of this.hostLastFetch) {
      const delay = this.hostDelay(domain);
      if (now - last < delay) cooling.add(domain);
    }
    return cooling;
  }

  private hostDelay(domain: string): number {
    const row = this.db.prepare('SELECT crawl_delay_ms FROM domain_state WHERE domain=?')
      .get(domain) as { crawl_delay_ms: number | null } | undefined;
    return Math.max(this.cfg.hostDelayMs, row?.crawl_delay_ms ?? 0);
  }

  private busyDomains(): Set<string> {
    const busy = new Set<string>();
    for (const [domain, count] of this.hostInFlight) {
      if (count >= this.cfg.hostConcurrency) busy.add(domain);
    }
    return busy;
  }

  private dailyBudgetLeft(): number {
    const since = Date.now() - 24 * 3600_000;
    const row = this.db.prepare(
      "SELECT COUNT(*) AS c FROM crawl_log WHERE at>=? AND outcome IN ('fetched','not_modified','failed','dead','robots_blocked')",
    ).get(since) as { c: number };
    return Math.max(0, this.cfg.dailyFetchBudget - row.c);
  }

  /**
   * 运行一轮爬取：最多 maxPages 页、全局并发受控、单主机限速。
   * onlyUrls 指定时只抓这些（搜索激活场景），否则从 frontier 领取。
   */
  async runBatch(opts: {
    maxPages?: number;
    signal?: AbortSignal;
    onEvent?: (e: CrawlEvent) => void;
    followLinks?: boolean;
    deadlineMs?: number;
  } = {}): Promise<CrawlRunStats> {
    const started = Date.now();
    if (!this.cfg.systems.crawler) {
      // CRAWLER 系统独立停用：不抓取，其余系统不受影响
      return {
        attempted: 0, fetched: 0, notModified: 0, robotsBlocked: 0, failed: 0,
        dead: 0, indexed: 0, discoveredLinks: 0, domains: [], avgFetchMs: 0, durationMs: 0,
      };
    }
    // Reserve budget before awaiting anything so simultaneous search/manual/autonomous
    // batches cannot each observe the same remaining daily allowance.
    const requestedPages = Math.max(0, Math.min(
      opts.maxPages ?? this.cfg.maxPagesPerRun,
      this.cfg.maxPagesPerRun,
    ));
    const maxPages = Math.min(
      requestedPages,
      Math.max(0, this.dailyBudgetLeft() - this.reservedDailyPages),
    );
    this.reservedDailyPages += maxPages;

    const stats: CrawlRunStats = {
      attempted: 0, fetched: 0, notModified: 0, robotsBlocked: 0, failed: 0, dead: 0,
      indexed: 0, discoveredLinks: 0, domains: [], avgFetchMs: 0, durationMs: 0,
    };
    const domains = new Set<string>();
    let fetchMsTotal = 0;
    const deadline = started + (opts.deadlineMs ?? 120_000);

    try {
      while (stats.attempted < maxPages && !this.paused && !opts.signal?.aborted && Date.now() < deadline) {
        // globalConcurrency is shared by every runBatch caller, not multiplied by
        // concurrent searches and manual/autonomous scheduling requests.
        const availableWorkers = Math.max(0, this.cfg.globalConcurrency - this.activeWorkers);
        if (availableWorkers === 0) {
          await new Promise((resolve) => setTimeout(resolve, Math.min(100, Math.max(1, deadline - Date.now()))));
          continue;
        }

        const slots = Math.min(availableWorkers, maxPages - stats.attempted);
        const items = this.frontier.claim(
          slots, this.busyDomains(), this.coolingDomains(),
          this.cfg.hostConcurrency, this.hostInFlight,
        );
        if (!items.length) {
          // A queued item may only be waiting for a host cooldown or another batch.
          const queued = this.frontier.stats().queued || 0;
          if (queued > 0 && Date.now() + 300 < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 300));
            const retrySlots = Math.max(0, Math.min(
              this.cfg.globalConcurrency - this.activeWorkers,
              maxPages - stats.attempted,
            ));
            if (retrySlots === 0) continue;
            const retry = this.frontier.claim(
              retrySlots, this.busyDomains(), this.coolingDomains(),
              this.cfg.hostConcurrency, this.hostInFlight,
            );
            if (!retry.length) break;
            items.push(...retry);
          } else {
            break;
          }
        }

        await Promise.all(items.map(async (item) => {
          stats.attempted++;
          domains.add(item.domain);
          const outcome = await this.crawlOne(item, opts);
          fetchMsTotal += outcome.durationMs;
          if (outcome.kind === 'fetched') { stats.fetched++; stats.indexed++; stats.discoveredLinks += outcome.links; }
          else if (outcome.kind === 'not_modified') stats.notModified++;
          else if (outcome.kind === 'robots_blocked') stats.robotsBlocked++;
          else if (outcome.kind === 'dead') { stats.failed++; stats.dead++; }
          else stats.failed++;
        }));
      }
      stats.domains = [...domains];
      stats.avgFetchMs = stats.attempted ? Math.round(fetchMsTotal / stats.attempted) : 0;
      stats.durationMs = Date.now() - started;
      return stats;
    } finally {
      // Actual successful fetches are now reflected in crawl_log. Release unused
      // reservations so the next batch can use the remaining daily budget.
      this.reservedDailyPages = Math.max(0, this.reservedDailyPages - maxPages);
    }
  }

  private async crawlOne(
    item: FrontierItem,
    opts: { signal?: AbortSignal; onEvent?: (e: CrawlEvent) => void; followLinks?: boolean },
  ): Promise<{ kind: string; durationMs: number; links: number }> {
    const emit = (e: CrawlEvent) => { try { opts.onEvent?.(e); } catch { /* noop */ } };
    this.activeWorkers++;
    this.hostInFlight.set(item.domain, (this.hostInFlight.get(item.domain) || 0) + 1);
    try {
      const origin = new URL(item.url).origin;
      const robots = await this.getRobots(origin, opts.signal);
      if (!robotsAllows(robots, item.url)) {
        this.frontier.markRobotsBlocked(item.id);
        this.logCrawl(item.url, 'robots_blocked', null, 0, 0);
        bumpMetric(this.db, 'crawl_robots_blocked');
        emit({ kind: 'robots.blocked', url: item.url });
        return { kind: 'robots_blocked', durationMs: 0, links: 0 };
      }
      // 单主机限速：距上次抓取不足间隔则等待（自适应：crawl-delay 优先）
      const last = this.hostLastFetch.get(item.domain) || 0;
      const wait = this.hostDelay(item.domain) - (Date.now() - last);
      if (wait > 0 && last > 0) await new Promise((r) => setTimeout(r, Math.min(wait, 10_000)));
      this.hostLastFetch.set(item.domain, Date.now());

      emit({ kind: 'fetch.started', url: item.url });
      const res = await fetchPage(item.url, this.cfg, {
        etag: item.etag, lastModified: item.last_modified_header, signal: opts.signal,
      });
      emit({ kind: 'fetch.completed', url: res.finalUrl, status: res.status, bytes: res.bytes, durationMs: res.durationMs });

      if (res.notModified) {
        this.indexer.touchVerified(normalizeUrl(res.finalUrl) || res.finalUrl);
        this.frontier.markDone(item.id);
        this.logCrawl(item.url, 'not_modified', 304, 0, res.durationMs);
        bumpMetric(this.db, 'crawl_not_modified');
        return { kind: 'not_modified', durationMs: res.durationMs, links: 0 };
      }
      if (!res.ok) {
        const fate = this.frontier.markFailed(item.id, res.error || `http_${res.status}`, res.retryable !== false);
        this.logCrawl(item.url, fate === 'dead' ? 'dead' : 'failed', res.status || null, 0, res.durationMs, res.error);
        bumpMetric(this.db, 'crawl_failed');
        emit({ kind: 'fetch.failed', url: item.url, error: res.error || `http_${res.status}` });
        return { kind: fate === 'dead' ? 'dead' : 'failed', durationMs: res.durationMs, links: 0 };
      }

      // ONE ADAPTIVE WEB ENGINE：按内容类型分发（HTML/RSS/PDF/JSON/纯文本），
      // 尝试结果进兼容数据库（失败分类与诊断）
      const adaptStarted = Date.now();
      let adapted;
      try {
        adapted = adaptContent({ url: res.finalUrl, contentType: res.contentType, bodyText: res.text });
      } catch (err) {
        recordAdapterAttempt(this.db, {
          adapterId: 'unknown', adapterVersion: '0.0.0', url: res.finalUrl,
          contentType: res.contentType, outcome: 'failure',
          failureClass: classifyAdapterFailure(err),
          diagnostic: err instanceof Error ? err.message : String(err),
          durationMs: Date.now() - adaptStarted,
        });
        throw err;
      }
      const extracted = adapted.extracted;
      const failureClass = classifyAdapterFailure(null, adapted);
      recordAdapterAttempt(this.db, {
        adapterId: adapted.adapterId, adapterVersion: adapted.adapterVersion,
        url: res.finalUrl, contentType: res.contentType,
        outcome: failureClass ? 'failure' : 'success', failureClass,
        diagnostic: adapted.extractionLimited,
        contentLength: extracted.mainContent.length,
        durationMs: Date.now() - adaptStarted,
      });
      emit({
        kind: 'extraction.completed', url: res.finalUrl,
        title: extracted.title, contentLength: extracted.mainContent.length,
      });
      if (!this.cfg.systems.index) {
        // INDEX 系统独立停用：抓取成果不入库（如实不假装已索引）
        this.frontier.markDone(item.id);
        this.logCrawl(item.url, 'fetched', res.status, res.bytes, res.durationMs);
        bumpMetric(this.db, 'crawl_fetched');
        return { kind: 'fetched', durationMs: res.durationMs, links: 0 };
      }
      const outcome = this.indexer.indexDocument({
        url: res.finalUrl,
        extracted,
        discoverySource: item.discovery_source.startsWith('external:')
          ? 'one-crawler-live' : 'one-crawler',
        sourceType: adapted.adapterId === 'rss-feed' ? 'feed'
          : adapted.adapterId === 'pdf-metadata' ? 'document' : 'web',
        etag: res.etag,
        lastModifiedHeader: res.lastModified,
        sitemapLastmod: item.sitemap_lastmod,
      });
      emit({ kind: 'index.updated', url: outcome.canonicalUrl, documentId: outcome.documentId, created: outcome.created });
      if (this.cfg.systems.intelligence) {
        // INTELLIGENCE 派生：KG 证据关系 + 来源档案（失败不阻断抓取）
        try {
          const doc = this.indexer.getDocument(outcome.documentId);
          if (doc) {
            extractRelationsForDocument(this.db, {
              canonical_url: doc.canonical_url, domain: doc.domain, title: doc.title,
              description: doc.description, author: doc.author,
              headings: JSON.stringify(doc.headings),
              link_information: JSON.stringify(doc.link_information),
              last_verified_at: doc.last_verified_at,
            });
          }
          refreshSourceProfile(this.db, item.domain);
        } catch { /* 派生失败不影响索引 */ }
      }
      this.frontier.markDone(item.id);
      this.logCrawl(item.url, 'fetched', res.status, res.bytes, res.durationMs);
      bumpMetric(this.db, 'crawl_fetched');
      try {
        this.db.prepare(`
          INSERT INTO domain_state(domain,last_fetch_at,fetched_count) VALUES(?,?,1)
          ON CONFLICT(domain) DO UPDATE SET last_fetch_at=excluded.last_fetch_at,
            fetched_count=fetched_count+1
        `).run(item.domain, Date.now());
      } catch { /* noop */ }

      // 内链跟随：深度与预算内入队（同域优先 P3，外链 P4 少量）
      let links = 0;
      if (opts.followLinks !== false && item.depth < this.cfg.maxDepth) {
        for (const link of extracted.internalLinks.slice(0, 50)) {
          if (this.frontier.enqueue(link, {
            priority: 3, depth: item.depth + 1,
            discoverySource: 'link', discoveredFrom: outcome.canonicalUrl,
          })) links++;
        }
        for (const link of extracted.externalLinks.slice(0, 10)) {
          if (this.frontier.enqueue(link, {
            priority: 4, depth: item.depth + 1,
            discoverySource: 'link', discoveredFrom: outcome.canonicalUrl,
          })) links++;
        }
      }
      return { kind: 'fetched', durationMs: res.durationMs, links };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const fate = this.frontier.markFailed(item.id, msg, !opts.signal?.aborted);
      this.logCrawl(item.url, 'failed', null, 0, 0, msg);
      emit({ kind: 'fetch.failed', url: item.url, error: msg.slice(0, 200) });
      return { kind: fate === 'dead' ? 'dead' : 'failed', durationMs: 0, links: 0 };
    } finally {
      this.activeWorkers--;
      this.hostInFlight.set(item.domain, Math.max(0, (this.hostInFlight.get(item.domain) || 1) - 1));
    }
  }
}
