// ONE SEARCH API（plan 契约严格实现）+ 内部 crawler 端点（Boss 认证）。
// 开关 ONE_SEARCH_ENABLED 由 oneAiSwitches 集中默认值控制（目前代码默认开）；设为 0 时全部 503 明示，不建库、不起定时器、零影响。
import express from 'express';
import { loadConfig, ONE_SEARCH_VERSION, type OneSearchConfig } from '../config.ts';
import { openSearchDb, type SearchDb } from '../storage/db.ts';
import { OneSearchOrchestrator, CATEGORY_INFO } from '../orchestration/orchestrator.ts';
import { collectMetrics } from '../monitoring/metrics.ts';
import { systemStatus, type OneOriginSystemId } from '../systems.ts';
import {
  validateSaveInput, buildLibraryBook, defaultLibrarySaver,
  SaveValidationError, type LibrarySaver,
} from '../library/saveToLibrary.ts';
import { adapterStatus, validateAdapterRegistry } from '../adaptive/registry.ts';
import {
  searchEntities, relationsForEntity, rebuildKnowledgeGraph, kgStats,
} from '../intelligence/knowledgeGraph.ts';
import { listSourceProfiles, publicSourceView } from '../intelligence/sourceProfiles.ts';
import { probeWebEmbed, webAssessment } from '../web/probe.ts';
import { takedown, runRetention } from '../security/takedown.ts';
import { RateLimiter } from '../security/rateLimit.ts';

export interface OneSearchDeps {
  getSessionUser: (req: express.Request) => unknown;
  isBossUser: (user: never) => boolean;
  /** 存书库保存器（默认懒加载现有 Library store；测试注入替身） */
  librarySaver?: LibrarySaver;
}

export interface OneSearchHandle {
  router: express.Router;
  /** 仅 enabled 时非 null（测试/协调人实测用） */
  orchestrator: OneSearchOrchestrator | null;
  db: SearchDb | null;
  config: OneSearchConfig;
}

export function createOneSearch(deps: OneSearchDeps, overrides: Partial<OneSearchConfig> = {}): OneSearchHandle {
  const cfg = loadConfig(overrides);
  const router = express.Router();

  if (!cfg.enabled) {
    const disabled = (_req: express.Request, res: express.Response) =>
      res.status(503).json({ success: false, error: 'ONE SEARCH 未启用（ONE_SEARCH_ENABLED 未开启）', enabled: false });
    router.all('/api/search/v1/*', disabled);
    router.all('/api/internal/crawler/*', disabled);
    router.all('/api/internal/intelligence/*', disabled);
    return { router, orchestrator: null, db: null, config: cfg };
  }

  const db = openSearchDb(cfg.dbPath);
  const orchestrator = new OneSearchOrchestrator(db, cfg);
  orchestrator.startAutonomous();

  const requireBoss = (req: express.Request, res: express.Response): boolean => {
    const user = deps.getSessionUser(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required.' });
      return false;
    }
    if (!deps.isBossUser(user as never)) {
      res.status(403).json({ success: false, error: '仅主控管理员拥有此权限。' });
      return false;
    }
    return true;
  };

  const limiter = new RateLimiter();
  const clientKey = (req: express.Request) =>
    String((req as { ip?: string }).ip || req.socket?.remoteAddress || 'unknown');
  const rateLimited = (req: express.Request, res: express.Response,
    bucket: string, limit: number): boolean => {
    const key = `${bucket}:${clientKey(req)}`;
    if (limiter.allow(key, limit)) return false;
    res.setHeader('Retry-After', String(limiter.retryAfterSeconds(key)));
    res.status(429).json({ success: false, error: '请求过于频繁，请稍后再试' });
    return true;
  };
  // 六系统独立门禁（systems.ts 登记）：停用回 503 明示，不拖垮其余系统
  const systemGate = (id: OneOriginSystemId) =>
    (_req: express.Request, res: express.Response, next: express.NextFunction) => {
      const enabled = {
        SEARCH: cfg.systems.search, CRAWLER: cfg.systems.crawler,
        INDEX: cfg.systems.index, WEB: cfg.systems.web,
        READER: cfg.systems.reader, INTELLIGENCE: cfg.systems.intelligence,
      }[id];
      if (!enabled) {
        return res.status(503).json({
          success: false, error: `ONE ${id} 系统已独立停用`, system: id, enabled: false,
        });
      }
      return next();
    };

  // ---- 公开搜索 API ----
  router.post('/api/search/v1/query', systemGate('SEARCH'), (req, res) => {
    if (rateLimited(req, res, 'query', cfg.queryRatePerMinute)) return;
    const { query, category, language, mode } = (req.body || {}) as Record<string, unknown>;
    if (typeof query !== 'string' || !query.trim()) {
      return res.status(400).json({ success: false, error: 'query 不能为空' });
    }
    const searchId = orchestrator.startSearch({
      query,
      category: typeof category === 'string' ? category : undefined,
      language: typeof language === 'string' ? language : undefined,
      mode: typeof mode === 'string' ? mode : undefined,
    });
    res.json({ searchId, status: 'running' });
  });

  router.get('/api/search/v1/stream/:searchId', (req, res) => {
    const session = orchestrator.getSession(req.params.searchId);
    if (!session) return res.status(404).json({ success: false, error: 'search not found' });
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    const send = (e: { type: string }) => {
      res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    };
    // 先回放已有事件，再订阅增量
    for (const e of session.events) send(e);
    if (session.status !== 'running') return res.end();
    const listener = (e: { type: string }) => {
      send(e);
      if (e.type === 'search.completed' || e.type === 'search.failed') {
        session.listeners.delete(listener as never);
        res.end();
      }
    };
    session.listeners.add(listener as never);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 15_000);
    heartbeat.unref?.();
    req.on('close', () => {
      clearInterval(heartbeat);
      session.listeners.delete(listener as never);
    });
  });

  router.get('/api/search/v1/results/:searchId', (req, res) => {
    const session = orchestrator.getSession(req.params.searchId);
    if (!session) return res.status(404).json({ success: false, error: 'search not found' });
    res.json({
      searchId: session.searchId,
      query: session.query,
      category: session.category,
      status: session.status,
      results: session.results,
      research: session.research,
      stats: session.stats,
    });
  });

  router.post('/api/search/v1/cancel/:searchId', (req, res) => {
    const cancelled = orchestrator.cancel(req.params.searchId);
    res.json({ success: true, cancelled });
  });

  router.get('/api/search/v1/document/:documentId', systemGate('INDEX'), (req, res) => {
    const doc = orchestrator.crawler.indexer.getDocument(req.params.documentId);
    if (!doc) return res.status(404).json({ success: false, error: 'document not found' });
    const { main_content, ...rest } = doc;
    res.json({
      ...rest,
      mainContentPreview: main_content.slice(0, 2000),
      contentLength: main_content.length,
    });
  });

  router.get('/api/search/v1/health', (_req, res) => {
    const idx = orchestrator.crawler.indexer.stats();
    const frontier = orchestrator.crawler.frontier.stats();
    res.json({
      ok: true,
      enabled: true,
      version: ONE_SEARCH_VERSION,
      index: { documents: idx.documents, domains: idx.domains },
      systems: Object.fromEntries(systemStatus(cfg.systems).map((x) => [x.id, x.enabled])),
      crawler: {
        queued: frontier.queued || 0,
        active: orchestrator.crawler.activeCount,
        paused: orchestrator.crawler.paused,
        autonomous: (() => {
          const status = orchestrator.getAutonomousStatus();
          return {
            enabled: status.enabled,
            running: status.running,
            intervalMs: status.intervalMs,
            nextRunAt: status.nextRunAt,
            lastStartedAt: status.lastStartedAt,
            lastFinishedAt: status.lastFinishedAt,
            skippedTicks: status.skippedTicks,
          };
        })(),
      },
    });
  });

  router.get('/api/search/v1/categories', (_req, res) => {
    res.json({ categories: CATEGORY_INFO });
  });

  // 六系统边界与开关状态（公开只读）
  router.get('/api/search/v1/systems', (_req, res) => {
    res.json({ success: true, systems: systemStatus(cfg.systems) });
  });

  // 存书库（READER）：需登录，游客 401 明示；写入现有 Library 真实存储
  router.post('/api/search/v1/save-to-library', systemGate('READER'), async (req, res) => {
    const user = deps.getSessionUser(req) as { id?: string } | undefined;
    if (!user?.id) {
      return res.status(401).json({
        success: false, error: '存入书库需要登录，游客不能保存（书库按账号隔离）',
      });
    }
    if (rateLimited(req, res, `save:${user.id}`, cfg.saveRatePerMinute)) return;
    try {
      const input = validateSaveInput(req.body);
      const book = buildLibraryBook(user.id, input);
      const saver = deps.librarySaver || defaultLibrarySaver;
      const saved = await saver.save(user.id, book);
      res.json({
        success: true, bookId: saved.bookId, shelfItemId: saved.shelfItemId,
        created: saved.created, kind: input.kind, sourceUrl: input.url,
        title: input.title, author: input.author ?? null,
        publishedAt: input.publishedAt ?? null, source: input.source,
        library: 'existing-library', ownerIsolated: true,
      });
    } catch (err) {
      if (err instanceof SaveValidationError) {
        return res.status(400).json({ success: false, error: err.message });
      }
      return res.status(500).json({
        success: false, error: err instanceof Error ? err.message : '存入书库失败',
      });
    }
  });

  // 知识图谱查询（INTELLIGENCE）：只回带证据的关系
  router.get('/api/search/v1/knowledge/entities', systemGate('INTELLIGENCE'), (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) return res.status(400).json({ success: false, error: 'q 不能为空' });
    const type = typeof req.query.type === 'string' ? req.query.type : undefined;
    res.json({ success: true, entities: searchEntities(db, q, type), stats: kgStats(db) });
  });

  router.get('/api/search/v1/knowledge/relations', systemGate('INTELLIGENCE'), (req, res) => {
    const entity = typeof req.query.entity === 'string' ? req.query.entity.trim() : '';
    if (!entity) return res.status(400).json({ success: false, error: 'entity 不能为空' });
    res.json({ success: true, relations: relationsForEntity(db, entity) });
  });

  // 来源可靠性（普通用户只见结果级，有证据才给）
  router.get('/api/search/v1/source', systemGate('INTELLIGENCE'), (req, res) => {
    const domain = typeof req.query.domain === 'string'
      ? req.query.domain.trim().toLowerCase() : '';
    if (!domain || !/^[a-z0-9.-]+$/.test(domain)) {
      return res.status(400).json({ success: false, error: 'domain 无效' });
    }
    res.json({ success: true, source: publicSourceView(db, domain) });
  });

  // ONE WEB 内嵌探测（真实响应头判定；SSRF 全套；不转发凭据）
  router.get('/api/search/v1/web/probe', systemGate('WEB'), async (req, res) => {
    if (rateLimited(req, res, 'probe', cfg.probeRatePerMinute)) return;
    const url = typeof req.query.url === 'string' ? req.query.url : '';
    if (!url) return res.status(400).json({ success: false, error: 'url 不能为空' });
    const embedderOrigin = typeof req.query.embedderOrigin === 'string'
      ? req.query.embedderOrigin
      : (typeof req.headers.origin === 'string' ? req.headers.origin : null);
    try {
      const result = await probeWebEmbed(url, cfg, { embedderOrigin });
      res.json({ success: true, probe: result });
    } catch (err) {
      res.status(400).json({
        success: false, error: err instanceof Error ? err.message : '探测失败',
      });
    }
  });

  router.get('/api/search/v1/web/assessment', systemGate('WEB'), (_req, res) => {
    res.json({ success: true, assessment: webAssessment() });
  });

  // 爬虫身份公开说明（Part IX：公开爬虫文档）
  router.get('/api/search/v1/crawler', (_req, res) => {
    res.json({
      name: 'ONE-Crawler',
      userAgent: cfg.userAgent,
      robots: 'RFC 9309 合规；尊重 Allow/Disallow/Crawl-delay；不绕登录/付费墙/CAPTCHA/访问控制',
      rateLimit: `单主机最小间隔 ${cfg.hostDelayMs}ms、单主机并发 ${cfg.hostConcurrency}`,
      contact: 'https://www.xn--dqry4os3s3gb.com/crawler',
      removal: '站长可通过 robots.txt Disallow: / 阻止抓取；下架请求经站点联系渠道处理',
    });
  });

  // ---- 内部 crawler 端点（Boss 认证，匿名 401 / 非 Boss 403）----
  router.post('/api/internal/crawler/discover', systemGate('CRAWLER'), async (req, res) => {
    if (!requireBoss(req, res)) return;
    const { urls, priority, sitemap } = (req.body || {}) as Record<string, unknown>;
    let added = 0;
    if (Array.isArray(urls)) {
      added += orchestrator.crawler.frontier.enqueueMany(
        urls.filter((u): u is string => typeof u === 'string').slice(0, 500),
        {
          priority: typeof priority === 'number' ? priority : 1,
          discoverySource: 'boss-discover', force: true,
        },
      );
    }
    let sitemapAdded = 0;
    if (typeof sitemap === 'string') {
      try {
        const sitemapUrl = new URL(sitemap);
        if (sitemapUrl.protocol === 'http:' || sitemapUrl.protocol === 'https:') {
          sitemapAdded = await orchestrator.crawler.discoverSitemap(
            sitemapUrl.origin,
            undefined,
            sitemapUrl.toString(),
          );
        }
      } catch { /* sitemap 发现失败如实回 0 */ }
    }
    res.json({ success: true, added, sitemapAdded, frontier: orchestrator.crawler.frontier.stats() });
  });

  router.post('/api/internal/crawler/schedule', systemGate('CRAWLER'), async (req, res) => {
    if (!requireBoss(req, res)) return;
    const maxPages = typeof req.body?.maxPages === 'number'
      ? Math.min(req.body.maxPages, cfg.maxPagesPerRun) : cfg.maxPagesPerRun;
    const stats = await orchestrator.crawler.runBatch({ maxPages, deadlineMs: 5 * 60_000 });
    res.json({ success: true, stats });
  });

  router.get('/api/internal/crawler/status', (req, res) => {
    if (!requireBoss(req, res)) return;
    res.json({
      success: true,
      paused: orchestrator.crawler.paused,
      activeWorkers: orchestrator.crawler.activeCount,
      autonomous: orchestrator.getAutonomousStatus(),
      frontier: orchestrator.crawler.frontier.stats(),
      index: orchestrator.crawler.indexer.stats(),
      config: {
        hostDelayMs: cfg.hostDelayMs, hostConcurrency: cfg.hostConcurrency,
        globalConcurrency: cfg.globalConcurrency, maxQueue: cfg.maxQueue,
        dailyFetchBudget: cfg.dailyFetchBudget, userAgent: cfg.userAgent,
      },
    });
  });

  router.get('/api/internal/crawler/metrics', (req, res) => {
    if (!requireBoss(req, res)) return;
    res.json({ success: true, metrics: collectMetrics(db, orchestrator.crawler, cfg.dbPath) });
  });

  router.post('/api/internal/crawler/pause', (req, res) => {
    if (!requireBoss(req, res)) return;
    orchestrator.crawler.paused = true;
    res.json({ success: true, paused: true });
  });

  router.post('/api/internal/crawler/resume', (req, res) => {
    if (!requireBoss(req, res)) return;
    orchestrator.crawler.paused = false;
    res.json({ success: true, paused: false });
  });

  // 适配器注册表 + 成功率（Boss；AI 生成代码不进生产执行的登记校验一并返回）
  router.get('/api/internal/crawler/adapters', systemGate('CRAWLER'), (req, res) => {
    if (!requireBoss(req, res)) return;
    res.json({
      success: true,
      registryErrors: validateAdapterRegistry(),
      rule: '适配器只能是仓库内静态注册；AI 生成代码须经评审+测试+批准随仓库发布，运行时不接受外部代码',
      adapters: adapterStatus(db),
    });
  });

  // 内容移除（Boss only）：按 url/domain 下架索引+frontier+KG 证据关系
  router.post('/api/internal/crawler/takedown', async (req, res) => {
    if (!requireBoss(req, res)) return;
    const user = deps.getSessionUser(req) as { id?: string } | undefined;
    const { url, domain, reason } = (req.body || {}) as Record<string, unknown>;
    if (typeof url !== 'string' && typeof domain !== 'string') {
      return res.status(400).json({ success: false, error: 'url 或 domain 至少给一个' });
    }
    try {
      const result = takedown(db, {
        url: typeof url === 'string' ? url : undefined,
        domain: typeof domain === 'string' ? domain : undefined,
        reason: typeof reason === 'string' ? reason : '',
        requestedBy: user?.id || 'boss',
      });
      res.json({ success: true, takedown: result });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : '下架失败' });
    }
  });

  // 保留期清理（Boss only，手动触发；配置 ONE_SEARCH_RETENTION_DAYS）
  router.post('/api/internal/crawler/retention/run', (req, res) => {
    if (!requireBoss(req, res)) return;
    const user = deps.getSessionUser(req) as { id?: string } | undefined;
    const result = runRetention(db, cfg.retentionDays, user?.id || 'boss');
    res.json({ success: true, retention: result });
  });

  // 来源智能全档案（Boss）
  router.get('/api/internal/intelligence/sources', systemGate('INTELLIGENCE'), (req, res) => {
    if (!requireBoss(req, res)) return;
    res.json({ success: true, sources: listSourceProfiles(db) });
  });

  // 知识图谱重建（Boss）：从已索引文档重抽证据关系
  router.post('/api/internal/intelligence/kg/rebuild', systemGate('INTELLIGENCE'), (req, res) => {
    if (!requireBoss(req, res)) return;
    res.json({ success: true, kg: rebuildKnowledgeGraph(db) });
  });

  return { router, orchestrator, db, config: cfg };
}

/** server.ts 最小挂载入口 */
export function createOneSearchRouter(deps: OneSearchDeps): express.Router {
  return createOneSearch(deps).router;
}
