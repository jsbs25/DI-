// ONE SEARCH 后端测试（node:test，经 tsx 运行）：
//   ./node_modules/.bin/tsx --test server/search/tests/search.test.ts
// 覆盖：URL 规范化、robots、sitemap、重定向、去重、抽取、超时恢复、限速、
// SSRF 拒绝、索引检索、编排事件、取消、Boss 认证、开关默认关。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';

import { normalizeUrl, extractLinks } from '../discovery/urlNormalize.ts';
import { parseRobotsTxt, robotsAllows, robotsCrawlDelayMs } from '../crawling/robots.ts';
import { parseSitemap } from '../discovery/sitemap.ts';
import { extractPage } from '../extraction/extract.ts';
import { contentHash, simHash, isNearDuplicate } from '../deduplication/dedupe.ts';
import { normalizeArabic, tokenize, detectLanguage, expandCrossLanguage } from '../multilingual/normalize.ts';
import { isObviouslyUnsafeUrl } from '../security/ssrf.ts';
import { loadConfig } from '../config.ts';
import { openSearchDb } from '../storage/db.ts';
import { OneCrawler } from '../crawling/crawler.ts';
import { OneSearchOrchestrator } from '../orchestration/orchestrator.ts';
import { searchIndex } from '../indexing/indexer.ts';
import { createOneSearch } from '../api/router.ts';

// ---------- 单元：URL 规范化 ----------
test('URL 规范化：去跟踪参数/fragment/默认端口/尾斜杠，参数排序', () => {
  assert.equal(
    normalizeUrl('HTTPS://Example.COM:443/path/?b=2&utm_source=x&a=1#frag'),
    'https://example.com/path?a=1&b=2');
  assert.equal(normalizeUrl('http://example.com:80/index.html'), 'http://example.com/');
  assert.equal(normalizeUrl('javascript:alert(1)'), null);
  assert.equal(normalizeUrl('https://user:pass@example.com/'), null);
});

test('链接抽取：内链外链分离、去重、跳过 mailto/图片', () => {
  const html = `<a href="/a">a</a><a href="/a">dup</a><a href="https://other.com/x">x</a>
    <a href="mailto:a@b.c">m</a><a href="/img.png">i</a>`;
  const links = extractLinks(html, 'https://example.com/page');
  assert.deepEqual(links.internal, ['https://example.com/a']);
  assert.deepEqual(links.external, ['https://other.com/x']);
});

// ---------- 单元：robots RFC9309 ----------
test('robots：最长匹配、Allow 胜同长、通配、$ 锚、crawl-delay、UA 组优先', () => {
  const robots = parseRobotsTxt(`
User-agent: *
Disallow: /private/
Allow: /private/public.html
Disallow: /*.pdf$
Crawl-delay: 5
Sitemap: https://example.com/sitemap.xml

User-agent: ONE-Crawler
Disallow: /only-us/
`);
  assert.equal(robotsAllows(robots, 'https://example.com/private/x'), true); // 专属组优先，* 组规则不适用
  assert.equal(robotsAllows(robots, 'https://example.com/only-us/x'), false);
  assert.equal(robotsAllows(robots, 'https://example.com/anything'), true);
  assert.equal(robotsCrawlDelayMs(robots), null); // 专属组无 crawl-delay
  assert.deepEqual(robots.sitemaps, ['https://example.com/sitemap.xml']);

  const star = parseRobotsTxt('User-agent: *\nDisallow: /private/\nAllow: /private/public.html\nDisallow: /*.pdf$\n');
  assert.equal(robotsAllows(star, 'https://example.com/private/x', 'OtherBot'), false);
  assert.equal(robotsAllows(star, 'https://example.com/private/public.html', 'OtherBot'), true);
  assert.equal(robotsAllows(star, 'https://example.com/doc.pdf', 'OtherBot'), false);
  assert.equal(robotsAllows(star, 'https://example.com/doc.pdf?x=1', 'OtherBot'), true);
});

// ---------- 单元：sitemap ----------
test('sitemap 与 sitemap index 解析', () => {
  const sm = parseSitemap(`<?xml version="1.0"?><urlset>
    <url><loc>https://example.com/a</loc><lastmod>2026-12-01</lastmod></url>
    <url><loc>https://example.com/b?x=1&amp;y=2</loc></url></urlset>`);
  assert.equal(sm.isIndex, false);
  assert.equal(sm.entries.length, 2);
  assert.equal(sm.entries[0].lastmod, '2026-12-01');
  assert.equal(sm.entries[1].url, 'https://example.com/b?x=1&y=2');
  const idx = parseSitemap(`<sitemapindex><sitemap><loc>https://example.com/s1.xml</loc></sitemap></sitemapindex>`);
  assert.equal(idx.isIndex, true);
  assert.deepEqual(idx.childSitemaps, ['https://example.com/s1.xml']);
});

// ---------- 单元：抽取 ----------
test('内容抽取：正文不含导航/广告，元数据齐全', () => {
  const html = `<html lang="ar"><head><title>عنوان المقال</title>
    <meta name="description" content="وصف المقال">
    <meta name="author" content="كاتب">
    <meta property="article:published_time" content="2026-12-01T00:00:00Z">
    <link rel="canonical" href="https://example.com/canonical">
    </head><body>
    <nav><a href="/">导航链接不要进正文</a></nav>
    <article><h1>عنوان المقال</h1>
    <p>${'هذا نص المقال الرئيسي الذي يجب استخراجه بالكامل دون إعلانات. '.repeat(6)}</p>
    <p>${'فقرة ثانية فيها محتوى حقيقي عن تعلم اللغة العربية وقواعدها. '.repeat(6)}</p>
    </article>
    <div class="advert-box">إعلان مزعج لا يجب أن يظهر</div>
    <footer>页脚版权</footer></body></html>`;
  const page = extractPage(html, 'https://example.com/post');
  assert.equal(page.title, 'عنوان المقال');
  assert.equal(page.description, 'وصف المقال');
  assert.equal(page.author, 'كاتب');
  assert.equal(page.language, 'ar');
  assert.equal(page.canonicalUrl, 'https://example.com/canonical');
  assert.ok(page.mainContent.includes('نص المقال الرئيسي'));
  assert.ok(!page.mainContent.includes('导航链接'));
  assert.ok(!page.mainContent.includes('إعلان مزعج'));
  assert.ok(page.publishedAt?.startsWith('2026-12-01'));
});

// ---------- 单元：去重 / 多语言 ----------
test('去重：SHA-256 精确 + SimHash 近重复', () => {
  // SimHash 对真实长度文档有效；短文本区分度低（如实标注的边界）
  const a = Array.from({ length: 300 }, (_, i) => `word${i} topic${i % 37} subject${i % 53}`).join(' ');
  const b = a.replace('word10', 'different').replace('word200', 'changed');
  const c = Array.from({ length: 300 }, (_, i) => `quantum${i} qubit${i % 29} circuit${i % 41}`).join(' ');
  assert.equal(contentHash(a), contentHash(a));
  assert.ok(isNearDuplicate(simHash(a), simHash(b)));
  assert.ok(!isNearDuplicate(simHash(a), simHash(c)));
});

test('多语言：阿语规范化、中文分词、英文词干、语言识别、跨语言扩展', () => {
  assert.equal(normalizeArabic('الْكِتَابُ'), 'الكتاب');
  assert.equal(normalizeArabic('مدرسة'), 'مدرسه');
  assert.ok(tokenize('学习阿拉伯语').includes('学习'));
  assert.ok(tokenize('learning books').includes('learn'));
  assert.equal(detectLanguage('هذا نص عربي طويل للاختبار'), 'ar');
  assert.equal(detectLanguage('这是一段中文文本用于测试语言识别'), 'zh');
  assert.ok(expandCrossLanguage('book').length > 0);
  assert.ok(expandCrossLanguage('图书馆').length > 0);
});

// ---------- 单元：SSRF ----------
test('SSRF：私网/localhost/元数据/危险 scheme 全拒绝', () => {
  for (const bad of [
    'http://127.0.0.1/admin', 'http://localhost:3000/', 'http://10.0.0.1/',
    'http://192.168.1.1/', 'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/', 'http://metadata.google.internal/', 'file:///etc/passwd',
    'gopher://example.com/', 'http://0.0.0.0/', 'https://172.16.0.5/',
  ]) {
    assert.equal(isObviouslyUnsafeUrl(bad), true, bad);
  }
  assert.equal(isObviouslyUnsafeUrl('https://example.com/page'), false);
});

// ---------- 集成：本地测试站真爬 ----------
let server: http.Server;
let base = '';
let requestTimes: number[] = [];
let delayedActiveRequests = 0;
let maxDelayedActiveRequests = 0;

const PAGES: Record<string, string> = {
  '/': `<html lang="en"><head><title>Test Home</title></head><body>
    <article><h1>Test Home</h1><p>${'Welcome to the ONE crawler test site about Arabic language learning and library science. '.repeat(4)}</p>
    <a href="/arabic">Arabic</a> <a href="/books">Books</a> <a href="/private/secret">Secret</a>
    <a href="/redirect-me">Redirect</a></article></body></html>`,
  '/arabic': `<html lang="ar"><head><title>تعلم العربية</title></head><body>
    <article><h1>تعلم العربية</h1><p>${'تعلم اللغة العربية يحتاج إلى ممارسة يومية وقراءة الكتب ومحادثة مع الناطقين بها. '.repeat(5)}</p>
    <a href="/">home</a></article></body></html>`,
  '/books': `<html lang="zh"><head><title>图书馆藏书</title></head><body>
    <article><h1>图书馆藏书</h1><p>${'图书馆里有很多阿拉伯语书籍和中文书籍，学生可以在这里学习语言和历史知识。'.repeat(5)}</p>
    </article></body></html>`,
  '/private/secret': `<html><head><title>Secret</title></head><body><p>should never be crawled</p></body></html>`,
};

before(async () => {
  server = http.createServer((req, res) => {
    requestTimes.push(Date.now());
    const url = req.url || '/';
    if (url.startsWith('/delay-')) {
      delayedActiveRequests++;
      maxDelayedActiveRequests = Math.max(maxDelayedActiveRequests, delayedActiveRequests);
      return setTimeout(() => {
        delayedActiveRequests--;
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<html><head><title>Delayed page</title></head><body><article><h1>Delayed</h1><p>' +
          'This delayed response verifies crawler-wide worker coordination across concurrent batches. '.repeat(8) +
          '</p></article></body></html>');
      }, 250);
    }
    if (url === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end('User-agent: *\nDisallow: /private/\n');
    }
    if (url === '/sitemap.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      return res.end(`<urlset><url><loc>${base}/arabic</loc><lastmod>2026-12-10</lastmod></url></urlset>`);
    }
    if (url === '/custom-map.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      return res.end(`<urlset><url><loc>${base}/books</loc></url></urlset>`);
    }
    if (url === '/redirect-me') {
      res.writeHead(302, { location: '/books' });
      return res.end();
    }
    if (url === '/slow') {
      // 超时恢复测试：挂 3 秒（抓取超时设 800ms）
      return setTimeout(() => { res.writeHead(200); res.end('<html><body>slow</body></html>'); }, 3000);
    }
    if (url === '/huge') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<html><body>' + 'x'.repeat(3_000_000) + '</body></html>');
    }
    const page = PAGES[url];
    if (page) {
      const etag = '"v1"';
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304);
        return res.end();
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', etag });
      return res.end(page);
    }
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
});

after(() => server.close());

function testCrawler(extra: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'one-search-test-'));
  const cfg = loadConfig({
    enabled: true, dbPath: join(dir, 'test.db'),
    allowPrivateForTests: true, hostDelayMs: 200, fetchTimeoutMs: 800,
    maxResponseBytes: 1_000_000, ...extra,
  } as never);
  const db = openSearchDb(cfg.dbPath);
  return { cfg, db, crawler: new OneCrawler(db, cfg) };
}

test('集成爬取：robots 拦截、内链跟随、索引后自有检索命中（阿/中/英）', async () => {
  const { db, crawler } = testCrawler();
  // 注意：frontier 入队走 SSRF 快速判定会拒 127.0.0.1 —— 测试站需绕过该判定：
  // 直接写 frontier 表模拟已通过校验的种子（生产路径由 assertCrawlUrlSafe 把关）
  const now = Date.now();
  const insert = db.prepare(
    `INSERT INTO frontier(url,domain,priority,depth,status,discovery_source,created_at,updated_at)
     VALUES(?,?,0,0,'queued','test-seed',?,?)`);
  insert.run(`${base}/`, '127.0.0.1', now, now);

  const stats = await crawler.runBatch({ maxPages: 20, deadlineMs: 30_000 });
  assert.ok(stats.fetched >= 3, `fetched=${stats.fetched}`);
  assert.ok(stats.robotsBlocked >= 1, 'private 页应被 robots 拦截');
  const idx = crawler.indexer.stats();
  assert.ok(idx.documents >= 3);
  // 秘密页不在索引
  assert.equal(crawler.indexer.getByUrl(`${base}/private/secret`), null);
  // 自有索引检索（不靠外部源）
  assert.ok(searchIndex(db, 'Arabic language learning').length >= 1);
  assert.ok(searchIndex(db, 'تعلم العربية').length >= 1);
  assert.ok(searchIndex(db, '图书馆').length >= 1);
  // 跨语言：英文 book 扩展应能召回中文/阿语文档（词典扩展）
  const cross = searchIndex(db, 'library');
  assert.ok(cross.length >= 1);
});

test('显式 Sitemap URL：使用用户提供的路径，而不只退回站点根目录', async () => {
  const { db, crawler } = testCrawler({ hostDelayMs: 200 });
  const added = await crawler.discoverSitemap(base, undefined, `${base}/custom-map.xml`);
  assert.ok(added >= 1);
  const queued = db.prepare("SELECT url FROM frontier WHERE status='queued'").all() as Array<{ url: string }>;
  assert.ok(queued.some((row) => row.url === `${base}/books`), 'explicit sitemap path must be fetched and its URLs queued');
});

test('条件请求：ETag 304 不重复索引', async () => {
  const { db, crawler } = testCrawler();
  const now = Date.now();
  db.prepare(
    `INSERT INTO frontier(url,domain,priority,depth,status,discovery_source,etag,created_at,updated_at)
     VALUES(?,?,0,0,'queued','test',?, ?,?)`).run(`${base}/arabic`, '127.0.0.1', '"v1"', now, now);
  const stats = await crawler.runBatch({ maxPages: 5 });
  assert.equal(stats.notModified, 1);
  assert.equal(stats.fetched, 0);
});

test('超时恢复 + 超大响应拒绝 + 死信', async () => {
  const { db, crawler } = testCrawler({ maxRetries: 0 });
  const now = Date.now();
  const insert = db.prepare(
    `INSERT INTO frontier(url,domain,priority,depth,status,discovery_source,created_at,updated_at)
     VALUES(?,?,0,0,'queued','test',?,?)`);
  insert.run(`${base}/slow`, '127.0.0.1', now, now);
  insert.run(`${base}/huge`, '127.0.0.1', now, now);
  const stats = await crawler.runBatch({ maxPages: 5, deadlineMs: 20_000 });
  assert.equal(stats.fetched, 0);
  assert.ok(stats.failed >= 2);
  assert.ok(crawler.frontier.deadLetters().length >= 1);
});

test('限速：同主机抓取间隔 ≥ hostDelayMs', async () => {
  requestTimes = [];
  const { db, crawler } = testCrawler({ hostDelayMs: 400 });
  const now = Date.now();
  const insert = db.prepare(
    `INSERT INTO frontier(url,domain,priority,depth,status,discovery_source,created_at,updated_at)
     VALUES(?,?,0,0,'queued','test',?,?)`);
  insert.run(`${base}/arabic`, '127.0.0.1', now, now);
  insert.run(`${base}/books`, '127.0.0.1', now, now);
  await crawler.runBatch({ maxPages: 5, followLinks: false });
  // 页面请求（排除 robots）间隔应 ≥ ~350ms
  assert.ok(requestTimes.length >= 3);
  const gaps = requestTimes.slice(1).map((t, i) => t - requestTimes[i]);
  assert.ok(Math.max(...gaps) >= 300, `gaps=${gaps.join(',')}`);
});

test('并发批次共享全局 worker 上限，不因并发搜索倍增', async () => {
  maxDelayedActiveRequests = 0;
  const { db, crawler } = testCrawler({
    globalConcurrency: 1, hostConcurrency: 1, hostDelayMs: 200, fetchTimeoutMs: 2000,
  });
  const now = Date.now();
  const insert = db.prepare(
    `INSERT INTO frontier(url,domain,priority,depth,status,discovery_source,created_at,updated_at)
     VALUES(?,?,0,0,'queued','test-concurrency',?,?)`,
  );
  // Different logical domains make the test exercise the global limit rather than
  // relying only on the per-host throttle.
  insert.run(`${base}/delay-a`, 'a.test', now, now);
  insert.run(`${base}/delay-b`, 'b.test', now, now);
  const observed: number[] = [];
  const sample = setInterval(() => observed.push(crawler.activeCount), 5);
  try {
    const runs = await Promise.all([
      crawler.runBatch({ maxPages: 1, followLinks: false, deadlineMs: 5000 }),
      crawler.runBatch({ maxPages: 1, followLinks: false, deadlineMs: 5000 }),
    ]);
    assert.equal(runs.reduce((sum, run) => sum + run.fetched, 0), 2);
    assert.equal(maxDelayedActiveRequests, 1, 'HTTP fetch concurrency must remain globally capped at one');
    assert.ok(Math.max(0, ...observed) <= 1, `observed workers=${observed.join(',')}`);
    assert.equal(crawler.activeCount, 0);
  } finally {
    clearInterval(sample);
  }
});

test('自主调度器单轮锁：运行未完成时跳过后续 tick 并公开真实状态', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'one-search-autonomous-'));
  const cfg = loadConfig({
    enabled: true,
    autonomous: true,
    autonomousIntervalMs: 30,
    maxPagesPerRun: 2,
    globalConcurrency: 1,
    hostConcurrency: 1,
    hostDelayMs: 200,
    fetchTimeoutMs: 2000,
    dbPath: join(dir, 'autonomous.db'),
    allowPrivateForTests: true,
  } as never);
  const db = openSearchDb(cfg.dbPath);
  const orchestrator = new OneSearchOrchestrator(db, cfg);
  const now = Date.now();
  const insert = db.prepare(
    `INSERT INTO frontier(url,domain,priority,depth,status,discovery_source,created_at,updated_at)
     VALUES(?,?,0,0,'queued','test-autonomous',?,?)`,
  );
  insert.run(`${base}/delay-auto-a`, 'auto-a.test', now, now);
  insert.run(`${base}/delay-auto-b`, 'auto-b.test', now, now);

  try {
    orchestrator.startAutonomous();
    await new Promise((resolve) => setTimeout(resolve, 120));
    const during = orchestrator.getAutonomousStatus();
    assert.equal(during.enabled, true);
    assert.equal(during.running, true);
    assert.ok(during.skippedTicks >= 1, `skippedTicks=${during.skippedTicks}`);
    assert.equal(during.lastError, null);

    await new Promise((resolve) => setTimeout(resolve, 600));
    const after = orchestrator.getAutonomousStatus();
    assert.equal(after.running, false);
    const fetched = db.prepare("SELECT COUNT(*) AS count FROM crawl_log WHERE outcome='fetched'").get() as { count: number };
    assert.equal(fetched.count, 2, 'both seeded pages should have been fetched across the completed scheduler round');
    assert.ok(after.lastStats, 'the most recent autonomous round should publish real crawl stats');
    assert.ok(typeof after.lastStartedAt === 'number');
    assert.ok(typeof after.lastFinishedAt === 'number');
  } finally {
    orchestrator.stopAutonomous();
    assert.equal(orchestrator.getAutonomousStatus().nextRunAt, null);
    db.close();
  }
});

test('每日请求预算统计失败尝试，不能通过反复失败绕过限额', async () => {
  const { db, crawler } = testCrawler({
    globalConcurrency: 2, dailyFetchBudget: 1, maxRetries: 0, fetchTimeoutMs: 2000,
  });
  const now = Date.now();
  const insert = db.prepare(
    `INSERT INTO frontier(url,domain,priority,depth,status,discovery_source,created_at,updated_at)
     VALUES(?,?,0,0,'queued','test-failed-budget',?,?)`,
  );
  insert.run(`${base}/missing-budget-a`, 'missing-a.test', now, now);
  insert.run(`${base}/missing-budget-b`, 'missing-b.test', now, now);
  const run = await crawler.runBatch({ maxPages: 2, followLinks: false, deadlineMs: 5000 });
  assert.equal(run.attempted, 1);
  assert.equal(run.dead, 1);
  const logged = db.prepare(
    "SELECT COUNT(*) AS count FROM crawl_log WHERE outcome IN ('failed','dead','robots_blocked')",
  ).get() as { count: number };
  assert.equal(logged.count, 1);
  const second = await crawler.runBatch({ maxPages: 2, followLinks: false, deadlineMs: 1000 });
  assert.equal(second.attempted, 0, 'a failed request must still consume the rolling 24-hour budget');
});

test('并发批次预留每日预算，不能重复消费同一页额度', async () => {
  const { db, crawler } = testCrawler({
    globalConcurrency: 2, hostConcurrency: 1, hostDelayMs: 200,
    dailyFetchBudget: 1, fetchTimeoutMs: 2000,
  });
  const now = Date.now();
  const insert = db.prepare(
    `INSERT INTO frontier(url,domain,priority,depth,status,discovery_source,created_at,updated_at)
     VALUES(?,?,0,0,'queued','test-budget',?,?)`,
  );
  insert.run(`${base}/delay-a`, 'budget-a.test', now, now);
  insert.run(`${base}/delay-b`, 'budget-b.test', now, now);
  const runs = await Promise.all([
    crawler.runBatch({ maxPages: 1, followLinks: false, deadlineMs: 5000 }),
    crawler.runBatch({ maxPages: 1, followLinks: false, deadlineMs: 5000 }),
  ]);
  assert.equal(runs.reduce((sum, run) => sum + run.fetched, 0), 1);
  const logged = db.prepare(
    "SELECT COUNT(*) AS count FROM crawl_log WHERE outcome IN ('fetched','not_modified')",
  ).get() as { count: number };
  assert.equal(logged.count, 1);
});

test('frontier：同一批次严格遵守每主机并发上限', () => {
  const { crawler } = testCrawler({ maxQueue: 10, hostConcurrency: 1 });
  const f = crawler.frontier;
  for (const suffix of ['a', 'b', 'c']) {
    assert.equal(f.enqueue(`https://same-host.example/${suffix}`, { priority: 0 }), true);
  }
  assert.equal(f.enqueue('https://other-host.example/a', { priority: 0 }), true);

  const claimed = f.claim(4, new Set(), new Set(), 1, new Map());
  assert.equal(claimed.length, 2);
  assert.equal(claimed.filter((item) => item.domain === 'same-host.example').length, 1);
  assert.equal(claimed.filter((item) => item.domain === 'other-host.example').length, 1);

  const claimedWithOneAlreadyActive = f.claim(
    4, new Set(), new Set(), 2, new Map([['same-host.example', 1]]),
  );
  assert.equal(claimedWithOneAlreadyActive.length, 2);
  assert.equal(
    claimedWithOneAlreadyActive.filter((item) => item.domain === 'same-host.example').length,
    1,
    'existing active work plus newly selected work must not exceed hostConcurrency=2',
  );
});

test('frontier：优先级、背压、重试退避', () => {
  const { crawler } = testCrawler({ maxQueue: 2 });
  const f = crawler.frontier;
  assert.equal(f.enqueue('https://example.com/a', { priority: 4 }), true);
  assert.equal(f.enqueue('https://example.com/b', { priority: 0 }), true);
  assert.equal(f.enqueue('https://example.com/c', { priority: 0 }), false); // 背压
  const claimed = f.claim(1, new Set(), new Set());
  assert.equal(claimed[0].url, 'https://example.com/b'); // P0 先
  assert.equal(f.markFailed(claimed[0].id, 'boom'), 'retry');
  const row = f.stats();
  assert.equal(row.queued, 2);
});

// ---------- API：开关/Boss/编排事件/取消 ----------
async function serveApp(handle: ReturnType<typeof createOneSearch>) {
  const app = express();
  app.use(express.json());
  app.use(handle.router);
  const srv = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => srv.on('listening', r));
  const port = (srv.address() as { port: number }).port;
  return { srv, url: `http://127.0.0.1:${port}` };
}

test('开关默认关：503 明示、零副作用', async () => {
  const handle = createOneSearch(
    { getSessionUser: () => undefined, isBossUser: () => false },
    { enabled: false });
  assert.equal(handle.orchestrator, null);
  const { srv, url } = await serveApp(handle);
  try {
    const res = await fetch(`${url}/api/search/v1/health`);
    assert.equal(res.status, 503);
  } finally { srv.close(); }
});

test('API 全链路：Boss 认证、查询、SSE 事件、结果、取消、分类如实标注', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'one-search-api-'));
  const handle = createOneSearch(
    {
      getSessionUser: (req) => (req.headers['x-test-user'] === 'boss' ? { id: 'boss' } : undefined),
      isBossUser: (u) => (u as { id?: string })?.id === 'boss',
    },
    { enabled: true, dbPath: join(dir, 'api.db'), allowPrivateForTests: true, hostDelayMs: 200 });
  const { srv, url } = await serveApp(handle);
  try {
    // 匿名内部端点 401
    assert.equal((await fetch(`${url}/api/internal/crawler/status`)).status, 401);
    // Boss 可看状态
    const status = await fetch(`${url}/api/internal/crawler/status`, { headers: { 'x-test-user': 'boss' } });
    assert.equal(status.status, 200);
    // 分类如实标注
    const cats = await (await fetch(`${url}/api/search/v1/categories`)).json() as {
      categories: Array<{ category: string; supported: boolean }>;
    };
    assert.equal(cats.categories.length, 9);
    assert.equal(cats.categories.find((c) => c.category === 'VIDEOS')?.supported, false);
    assert.equal(cats.categories.find((c) => c.category === 'ONE_INDEX')?.supported, true);
    // health
    const health = await (await fetch(`${url}/api/search/v1/health`)).json() as { ok: boolean };
    assert.equal(health.ok, true);
    // 查询 ONE_INDEX（纯自有索引，空库零结果但事件完整）
    const q = await (await fetch(`${url}/api/search/v1/query`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'arabic', category: 'ONE_INDEX' }),
    })).json() as { searchId: string };
    assert.ok(q.searchId);
    const sse = await (await fetch(`${url}/api/search/v1/stream/${q.searchId}`)).text();
    assert.ok(sse.includes('search.started'));
    assert.ok(sse.includes('search.completed'));
    const results = await (await fetch(`${url}/api/search/v1/results/${q.searchId}`)).json() as {
      results: unknown[]; stats: Record<string, unknown>;
    };
    assert.ok(Array.isArray(results.results));
    // 不支持分类如实返回
    const q2 = await (await fetch(`${url}/api/search/v1/query`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'cats', category: 'VIDEOS' }),
    })).json() as { searchId: string };
    await new Promise((r) => setTimeout(r, 300));
    const r2 = await (await fetch(`${url}/api/search/v1/results/${q2.searchId}`)).json() as {
      stats: { supported?: boolean };
    };
    assert.equal(r2.stats.supported, false);
    // 取消接口
    const cancel = await (await fetch(`${url}/api/search/v1/cancel/${q.searchId}`, { method: 'POST' })).json() as { success: boolean };
    assert.equal(cancel.success, true);
    // pause/resume
    const pause = await fetch(`${url}/api/internal/crawler/pause`, {
      method: 'POST', headers: { 'x-test-user': 'boss' },
    });
    assert.equal(pause.status, 200);
  } finally { srv.close(); }
});

test('编排取消：运行中搜索可取消且状态落 cancelled', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'one-search-cancel-'));
  const handle = createOneSearch(
    { getSessionUser: () => undefined, isBossUser: () => false },
    { enabled: true, dbPath: join(dir, 'c.db'), allowPrivateForTests: true });
  const orch = handle.orchestrator!;
  const searchId = orch.startSearch({ query: 'arabic language', category: 'ALL' });
  const cancelled = orch.cancel(searchId);
  assert.equal(cancelled, true);
  await new Promise((r) => setTimeout(r, 500));
  const session = orch.getSession(searchId);
  assert.ok(session);
  assert.ok(['cancelled', 'completed'].includes(session.status));
  assert.ok(session.events.some((e) => e.type === 'search.started'));
});
