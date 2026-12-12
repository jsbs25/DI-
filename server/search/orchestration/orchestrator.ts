// OneSearchOrchestrator（M4/M7）：查询理解→意图分类→自有索引即时检索→
// 外部发现候选→激活爬虫并行抓取→抽取索引→ONE RANK 重排→增量事件流。
// 事件只来自真实操作；可取消（AbortController 贯穿发现与抓取）。
import { randomUUID } from 'node:crypto';
import type { OneSearchConfig } from '../config.ts';
import type { SearchDb } from '../storage/db.ts';
import { bumpMetric } from '../storage/db.ts';
import { OneCrawler, type CrawlRunStats } from '../crawling/crawler.ts';
import { searchIndex } from '../indexing/indexer.ts';
import { rankIndexHits, reciprocalRankFusion, classifyIntent, type QueryIntent } from '../ranking/rank.ts';
import { detectLanguage } from '../multilingual/normalize.ts';
import {
  discoverOpenAlex, discoverCrossref, discoverArxiv, discoverOpenLibrary,
  discoverWikipedia, candidateToResult, type ExternalCandidate,
} from '../discovery/external.ts';
import { buildExtractiveResearch, type ResearchReport } from '../research/research.ts';
import type { SearchCategory, SearchEvent, SearchResultItem } from '../types.ts';
import { normalizeUrl } from '../discovery/urlNormalize.ts';

export interface CategoryInfo {
  category: SearchCategory;
  supported: boolean;
  pipeline: string;
}

export const CATEGORY_INFO: CategoryInfo[] = [
  { category: 'ALL', supported: true, pipeline: 'ONE 自有索引 + 外部发现补充(Wikipedia/OpenAlex/Open Library) + 搜索激活爬虫实时抓取' },
  { category: 'IMAGES', supported: true, pipeline: 'ONE 自有索引中已爬页面抽取的图片引用（无独立图片爬取管线，覆盖随索引增长）' },
  { category: 'VIDEOS', supported: false, pipeline: 'unsupported: 无合规免费视频发现管线（YouTube 等需钥匙/条款限制），不假装支持' },
  { category: 'NEWS', supported: false, pipeline: 'unsupported: 无合规免费新闻管线（新闻 API 普遍需钥匙），不假装支持；ALL 中可命中已索引新闻页' },
  { category: 'ACADEMIC', supported: true, pipeline: 'OpenAlex + Crossref + arXiv 免费公开 API（标注 external 来源）+ 自有索引学术文档 + 爬虫抓取核验' },
  { category: 'BOOKS', supported: true, pipeline: 'Open Library 免费公开 API（标注 external 来源）+ 自有索引图书文档' },
  { category: 'PLACES', supported: false, pipeline: 'unsupported: 无合规免费地点管线（地图/POI API 需钥匙），不假装支持' },
  { category: 'KNOWLEDGE', supported: true, pipeline: 'Wikipedia 免费公开 API（标注 external 来源）+ 自有索引 + 爬虫抓取入索引' },
  { category: 'ONE_INDEX', supported: true, pipeline: '仅 ONE 自有 FTS5 索引，不调用任何外部源（证明独立检索）' },
];

export interface SearchSession {
  searchId: string;
  query: string;
  category: SearchCategory;
  language: string;
  mode: string;
  intent: QueryIntent;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  events: SearchEvent[];
  listeners: Set<(e: SearchEvent) => void>;
  results: SearchResultItem[];
  research: ResearchReport | null;
  stats: Record<string, unknown>;
  startedAt: number;
  firstResultMs: number | null;
  controller: AbortController;
}

const SESSION_TTL_MS = 30 * 60_000;
const MAX_SESSIONS = 200;

export class OneSearchOrchestrator {
  readonly crawler: OneCrawler;
  private sessions = new Map<string, SearchSession>();
  private autonomousTimer: ReturnType<typeof setInterval> | null = null;
  private autonomousTickRunning = false;
  private autonomousNextRunAt: number | null = null;
  private autonomousLastStartedAt: number | null = null;
  private autonomousLastFinishedAt: number | null = null;
  private autonomousLastError: string | null = null;
  private autonomousLastStats: CrawlRunStats | null = null;
  private autonomousSkippedTicks = 0;

  constructor(private db: SearchDb, private cfg: OneSearchConfig) {
    this.crawler = new OneCrawler(db, cfg);
  }

  getSession(searchId: string): SearchSession | undefined {
    return this.sessions.get(searchId);
  }

  cancel(searchId: string): boolean {
    const s = this.sessions.get(searchId);
    if (!s || s.status !== 'running') return false;
    s.controller.abort();
    s.status = 'cancelled';
    return true;
  }

  private emit(session: SearchSession, type: SearchEvent['type'], data: Record<string, unknown>): void {
    const event: SearchEvent = { type, searchId: session.searchId, at: new Date().toISOString(), data };
    session.events.push(event);
    for (const fn of session.listeners) {
      try { fn(event); } catch { /* 监听者异常不影响搜索 */ }
    }
  }

  /** 启动搜索（异步执行，事件经 session 流出）。返回 searchId。 */
  startSearch(input: { query: string; category?: string; language?: string; mode?: string }): string {
    const query = String(input.query || '').trim().slice(0, 500);
    const category = (CATEGORY_INFO.some((c) => c.category === input.category)
      ? input.category : 'ALL') as SearchCategory;
    const searchId = randomUUID();
    const session: SearchSession = {
      searchId, query, category,
      language: input.language || detectLanguage(query),
      mode: input.mode || 'standard',
      intent: classifyIntent(query),
      status: 'running', events: [], listeners: new Set(), results: [],
      research: null, stats: {}, startedAt: Date.now(), firstResultMs: null,
      controller: new AbortController(),
    };
    // 会话表上限 + TTL 清理（会话状态非队列，内存可接受；frontier/索引持久）
    if (this.sessions.size >= MAX_SESSIONS) {
      const oldest = [...this.sessions.values()].sort((a, b) => a.startedAt - b.startedAt)[0];
      if (oldest) this.sessions.delete(oldest.searchId);
    }
    this.sessions.set(searchId, session);
    setTimeout(() => this.sessions.delete(searchId), SESSION_TTL_MS).unref?.();
    void this.runSearch(session).catch((err) => {
      session.status = session.controller.signal.aborted ? 'cancelled' : 'failed';
      this.emit(session, 'search.failed', { error: err instanceof Error ? err.message : String(err) });
    });
    return searchId;
  }

  private async externalDiscovery(session: SearchSession): Promise<ExternalCandidate[]> {
    const { query, category, language } = session;
    const signal = session.controller.signal;
    const jobs: Array<Promise<ExternalCandidate[]>> = [];
    if (category === 'ALL' || category === 'KNOWLEDGE') jobs.push(discoverWikipedia(query, language, signal));
    if (category === 'ALL' || category === 'ACADEMIC') jobs.push(discoverOpenAlex(query, signal));
    if (category === 'ACADEMIC') jobs.push(discoverCrossref(query, signal), discoverArxiv(query, signal));
    if (category === 'ALL' || category === 'BOOKS') jobs.push(discoverOpenLibrary(query, signal));
    const settled = await Promise.allSettled(jobs);
    const out: ExternalCandidate[] = [];
    const seen = new Set<string>();
    for (const r of settled) {
      if (r.status !== 'fulfilled') continue;
      for (const c of r.value) {
        const norm = normalizeUrl(c.url);
        if (!norm || seen.has(norm)) continue;
        seen.add(norm);
        out.push({ ...c, url: norm });
      }
    }
    return out;
  }

  private async runSearch(session: SearchSession): Promise<void> {
    const { query, category } = session;
    const signal = session.controller.signal;
    bumpMetric(this.db, 'search_requests');
    this.emit(session, 'search.started', {
      query, category, language: session.language, intent: session.intent, mode: session.mode,
    });

    const catInfo = CATEGORY_INFO.find((c) => c.category === category)!;
    if (!catInfo.supported) {
      session.stats = { supported: false, pipeline: catInfo.pipeline, totalMs: Date.now() - session.startedAt };
      session.status = 'completed';
      this.emit(session, 'results.final', { count: 0, supported: false, pipeline: catInfo.pipeline });
      this.emit(session, 'search.completed', { count: 0, supported: false });
      return;
    }

    // 1) 自有索引即时检索（首批结果）；INDEX 系统停用时跳过并明示
    const indexHits = this.cfg.systems.index ? searchIndex(this.db, query, { limit: 50 }) : [];
    let indexResults = rankIndexHits(indexHits, {
      query, queryLanguage: session.language, intent: session.intent, category,
    });
    if (category === 'IMAGES') {
      indexResults = this.imageResults(indexHits, session);
    }
    if (indexResults.length) {
      session.results = indexResults;
      session.firstResultMs = Date.now() - session.startedAt;
      this.emit(session, 'results.partial', {
        count: indexResults.length, source: 'one-index',
        firstResultMs: session.firstResultMs, results: indexResults.slice(0, 20),
      });
    }
    if (category === 'ONE_INDEX' || category === 'IMAGES' || signal.aborted) {
      return this.finish(session, indexResults, {
        externalCandidates: 0, liveFetched: 0,
        indexDisabled: !this.cfg.systems.index, crawlerDisabled: !this.cfg.systems.crawler,
      });
    }

    // 2) 外部发现候选（标注来源）+ 激活爬虫
    this.emit(session, 'discovery.started', { category });
    const candidates = await this.externalDiscovery(session);
    if (signal.aborted) return this.finish(session, indexResults, { cancelled: true });
    this.emit(session, 'discovery.candidates_found', {
      count: candidates.length,
      sources: [...new Set(candidates.map((c) => c.discoverySource))],
      urls: candidates.slice(0, 20).map((c) => c.url),
    });

    // 候选入 frontier P0（用户触发高相关），已在索引中的不重复抓
    const indexedUrls = new Set(indexResults.map((r) => r.url));
    let enqueued = 0;
    // CRAWLER 系统停用：不入队不抓取，外部候选仍以 external 标注返回
    for (const c of this.cfg.systems.crawler ? candidates : []) {
      if (indexedUrls.has(c.url)) continue;
      if (this.crawler.frontier.enqueue(c.url, {
        priority: 0, depth: 0, discoverySource: c.discoverySource, force: true,
      })) enqueued++;
    }

    let liveFetched = 0;
    if (enqueued > 0 && this.cfg.maxLiveFetchPerSearch > 0 && !this.crawler.paused) {
      this.emit(session, 'crawler.started', { enqueued, maxPages: this.cfg.maxLiveFetchPerSearch });
      const stats = await this.crawler.runBatch({
        maxPages: this.cfg.maxLiveFetchPerSearch,
        signal,
        followLinks: false,
        deadlineMs: 25_000,
        onEvent: (e) => {
          if (e.kind === 'fetch.started') this.emit(session, 'fetch.started', { url: e.url });
          else if (e.kind === 'fetch.completed') this.emit(session, 'fetch.completed', { url: e.url, status: e.status, bytes: e.bytes, durationMs: e.durationMs });
          else if (e.kind === 'extraction.completed') this.emit(session, 'extraction.completed', { url: e.url, title: e.title, contentLength: e.contentLength });
          else if (e.kind === 'index.updated') this.emit(session, 'index.updated', { url: e.url, documentId: e.documentId, created: e.created });
        },
      });
      liveFetched = stats.fetched;
      bumpMetric(this.db, 'search_live_fetched', stats.fetched);
    }
    if (signal.aborted) return this.finish(session, indexResults, { cancelled: true });

    // 3) 抓取后重查自有索引（新入索引文档以 one-crawler-live 标注合并）
    const refreshedHits = this.cfg.systems.index ? searchIndex(this.db, query, { limit: 50 }) : [];
    const refreshed = rankIndexHits(refreshedHits, {
      query, queryLanguage: session.language, intent: session.intent, category,
    }).map((r) => {
      const wasIndexed = indexedUrls.has(r.url);
      return wasIndexed ? r : { ...r, discoverySource: 'one-crawler-live' as const };
    });

    // 4) 外部候选（未被抓入索引的）以 external 标注保留，RRF 融合
    const refreshedUrls = new Set(refreshed.map((r) => r.url));
    const externalResults = candidates
      .filter((c) => !refreshedUrls.has(c.url))
      .map((c, i) => candidateToResult(c, category, i));
    const fused = reciprocalRankFusion([refreshed, externalResults]).slice(0, 30);

    return this.finish(session, fused, {
      externalCandidates: candidates.length, liveFetched,
      indexDisabled: !this.cfg.systems.index, crawlerDisabled: !this.cfg.systems.crawler,
    });
  }

  private imageResults(hits: ReturnType<typeof searchIndex>, session: SearchSession): SearchResultItem[] {
    const out: SearchResultItem[] = [];
    const ranked = rankIndexHits(hits, {
      query: session.query, queryLanguage: session.language, intent: session.intent, category: 'IMAGES',
    });
    const byId = new Map(hits.map((h) => [h.document.document_id, h.document]));
    for (const r of ranked) {
      const doc = r.documentId ? byId.get(r.documentId) : undefined;
      const images = doc?.link_information.images || [];
      for (const img of images.slice(0, 3)) {
        out.push({ ...r, imageUrl: img, whySelected: `已索引页面《${r.title}》中抽取的图片引用` });
        if (out.length >= 30) return out;
      }
    }
    return out;
  }

  private finish(session: SearchSession, results: SearchResultItem[], extra: Record<string, unknown>): void {
    session.results = results;
    if (session.firstResultMs === null && results.length) {
      session.firstResultMs = Date.now() - session.startedAt;
    }
    if (session.mode === 'research' && results.length) {
      const fullText = new Map<string, string>();
      for (const r of results.slice(0, 8)) {
        if (r.documentId) {
          const doc = this.crawler.indexer.getDocument(r.documentId);
          if (doc) fullText.set(r.url, doc.main_content);
        }
      }
      session.research = buildExtractiveResearch(session.query, results, fullText);
    }
    const totalMs = Date.now() - session.startedAt;
    session.stats = {
      ...extra,
      totalResults: results.length,
      indexResults: results.filter((r) => r.discoverySource === 'one-index').length,
      liveResults: results.filter((r) => r.discoverySource === 'one-crawler-live').length,
      externalResults: results.filter((r) => r.discoverySource.startsWith('external:')).length,
      firstResultMs: session.firstResultMs,
      totalMs,
      intent: session.intent,
      language: session.language,
    };
    if (results.length === 0) bumpMetric(this.db, 'search_zero_results');
    session.status = session.controller.signal.aborted ? 'cancelled' : 'completed';
    this.emit(session, 'results.final', { count: results.length, results: results.slice(0, 30), stats: session.stats });
    this.emit(session, 'search.completed', { count: results.length, totalMs, status: session.status });
  }

  /** 真实调度状态；错误不再被静默吞掉，供 Boss 监控诊断。 */
  getAutonomousStatus(): {
    enabled: boolean;
    running: boolean;
    paused: boolean;
    intervalMs: number;
    nextRunAt: number | null;
    lastStartedAt: number | null;
    lastFinishedAt: number | null;
    lastError: string | null;
    lastStats: CrawlRunStats | null;
    skippedTicks: number;
  } {
    return {
      enabled: this.cfg.autonomous && this.cfg.systems.crawler,
      running: this.autonomousTickRunning,
      paused: this.crawler.paused,
      intervalMs: this.cfg.autonomousIntervalMs,
      nextRunAt: this.autonomousNextRunAt,
      lastStartedAt: this.autonomousLastStartedAt,
      lastFinishedAt: this.autonomousLastFinishedAt,
      lastError: this.autonomousLastError,
      lastStats: this.autonomousLastStats,
      skippedTicks: this.autonomousSkippedTicks,
    };
  }

  /** 自主发现调度器（M8，默认关）：单轮锁 + 到期复爬 + 真实运行记录。 */
  startAutonomous(): void {
    if (!this.cfg.autonomous || !this.cfg.systems.crawler || this.autonomousTimer) return;
    this.autonomousNextRunAt = Date.now() + this.cfg.autonomousIntervalMs;

    const tick = async () => {
      const now = Date.now();
      this.autonomousNextRunAt = now + this.cfg.autonomousIntervalMs;
      if (this.autonomousTickRunning || this.crawler.paused) {
        this.autonomousSkippedTicks++;
        return;
      }

      this.autonomousTickRunning = true;
      this.autonomousLastStartedAt = now;
      this.autonomousLastError = null;
      try {
        // 智能复爬：到期文档 P2 入队（带条件请求头）
        for (const doc of this.crawler.indexer.dueForRecrawl(50)) {
          this.crawler.frontier.enqueue(doc.canonical_url, {
            priority: doc.source_type === 'news' ? 1 : 2,
            depth: 0, discoverySource: 'recrawl', force: true,
            etag: doc.etag, lastModifiedHeader: doc.last_modified_header,
          });
        }
        this.autonomousLastStats = await this.crawler.runBatch({
          maxPages: this.cfg.maxPagesPerRun,
          deadlineMs: 10 * 60_000,
        });
      } catch (err) {
        this.autonomousLastError = err instanceof Error ? err.message : String(err);
      } finally {
        this.autonomousTickRunning = false;
        this.autonomousLastFinishedAt = Date.now();
        if (!this.autonomousTimer) this.autonomousNextRunAt = null;
      }
    };

    this.autonomousTimer = setInterval(() => void tick(), this.cfg.autonomousIntervalMs);
    this.autonomousTimer.unref?.();
  }

  stopAutonomous(): void {
    if (this.autonomousTimer) clearInterval(this.autonomousTimer);
    this.autonomousTimer = null;
    this.autonomousNextRunAt = null;
  }
}
