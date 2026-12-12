// ONE ORIGIN 后端新增测试（E 路）：
//   ./node_modules/.bin/tsx --test server/search/tests/origin.test.ts
// 覆盖：六系统开关、存书库打通（替身保存器验证字段保留/游客拒绝）、
// 适配器注册表与分发（RSS/PDF/JSON/纯文本/未实现如实标注）、知识图谱
// 证据关系、来源智能、WEB probe 真实响应头判定、takedown/保留期、
// 内部服务封锁、限流。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';

import { loadConfig } from '../config.ts';
import { SYSTEM_DEFINITIONS, systemStatus } from '../systems.ts';
import { openSearchDb } from '../storage/db.ts';
import { createOneSearch } from '../api/router.ts';
import { OneCrawler } from '../crawling/crawler.ts';
import { searchIndex } from '../indexing/indexer.ts';
import {
  ADAPTER_REGISTRY, validateAdapterRegistry, adaptContent, adapterStatus,
  recordAdapterAttempt,
} from '../adaptive/registry.ts';
import {
  validateSaveInput, buildLibraryBook, type LibraryBookDraft,
} from '../library/saveToLibrary.ts';
import {
  addRelation, extractRelationsForDocument, searchEntities, relationsForEntity,
} from '../intelligence/knowledgeGraph.ts';
import { refreshSourceProfile, publicSourceView } from '../intelligence/sourceProfiles.ts';
import { judgeEmbeddable, probeWebEmbed } from '../web/probe.ts';
import { takedown, runRetention } from '../security/takedown.ts';
import { isInternalServiceUrl } from '../security/ssrf.ts';
import { RateLimiter } from '../security/rateLimit.ts';

function testDb() {
  const dir = mkdtempSync(join(tmpdir(), 'one-origin-test-'));
  return openSearchDb(join(dir, 'test.db'));
}

// ---------- 六系统 ----------
test('六系统登记齐全：边界/开关/停用后果/API 都写清', () => {
  assert.equal(SYSTEM_DEFINITIONS.length, 6);
  assert.deepEqual(SYSTEM_DEFINITIONS.map((s) => s.id),
    ['SEARCH', 'CRAWLER', 'INDEX', 'WEB', 'READER', 'INTELLIGENCE']);
  for (const s of SYSTEM_DEFINITIONS) {
    assert.ok(s.boundary.length > 20 && s.switchEnv.startsWith('ONE_ORIGIN_'));
    assert.ok(s.disableEffect.length > 10 && s.api.length > 0);
  }
  const cfg = loadConfig({ systems: { web: false } as never });
  const status = systemStatus(cfg.systems);
  assert.equal(status.find((s) => s.id === 'WEB')?.enabled, false);
  assert.equal(status.find((s) => s.id === 'SEARCH')?.enabled, true);
});

// ---------- 存书库 ----------
test('存书库校验与组装：字段保留、owner 隔离、出处不丢、权利不冒充', () => {
  const input = validateSaveInput({
    url: 'https://example.com/article?utm_source=x', title: '一篇文章',
    author: '作者甲', publishedAt: '2026-12-01', source: 'example.com',
    content: '正文内容', kind: 'article',
  });
  assert.equal(input.url, 'https://example.com/article');
  const book = buildLibraryBook('user-1', input);
  assert.equal(book.ownerId, 'user-1');
  assert.equal(book.sourceUrl, 'https://example.com/article');
  assert.equal(book.externalReadUrl, 'https://example.com/article');
  assert.equal(book.author, '作者甲');
  assert.equal(book.year, '2026');
  assert.equal(book.connectorId, 'one-search');
  assert.equal(book.rightsClassification, 'user-saved-link');
  assert.equal(book.copyrightStatus, 'copyrighted');
  assert.ok(book.chapters[0].content.includes('来源：example.com'));
  assert.ok(book.chapters[0].content.includes('正文内容'));
  assert.equal(book.textAvailability, 'excerpt');
  // 同用户同 URL 同 kind 幂等 id；不同用户不同 id（隔离）
  assert.equal(buildLibraryBook('user-1', input).id, book.id);
  assert.notEqual(buildLibraryBook('user-2', input).id, book.id);
  // 校验拒绝：内网 URL、缺 source、坏 kind
  assert.throws(() => validateSaveInput({
    url: 'http://127.0.0.1/admin', title: 'x', source: 's', kind: 'website',
  }));
  assert.throws(() => validateSaveInput({
    url: 'https://example.com/', title: 'x', kind: 'website',
  }));
  assert.throws(() => validateSaveInput({
    url: 'https://example.com/', title: 'x', source: 's', kind: 'book',
  }));
});

// ---------- 适配器 ----------
test('适配器注册表：静态注册校验、未实现如实标注、AI 代码规则', () => {
  assert.deepEqual(validateAdapterRegistry(), []);
  const kinds = ADAPTER_REGISTRY.map((a) => a.kind);
  for (const k of ['static-html', 'js-rendered', 'react', 'vue', 'document',
    'news', 'academic', 'pdf', 'rss', 'structured-data']) {
    assert.ok(kinds.includes(k as never), k);
  }
  for (const a of ADAPTER_REGISTRY) {
    assert.ok(a.version && a.limits && a.security && a.rollback);
    if (a.implemented) assert.ok(a.codeRef?.startsWith('server/search/'));
    else assert.equal(a.codeRef, null);
  }
  assert.equal(ADAPTER_REGISTRY.find((a) => a.kind === 'react')?.implemented, false);
  assert.equal(ADAPTER_REGISTRY.find((a) => a.kind === 'rss')?.implemented, true);
  // 校验能抓出外部代码引用
  const bad = [{ ...ADAPTER_REGISTRY[0], codeRef: 'https://evil.example/adapter.js' }];
  assert.ok(validateAdapterRegistry(bad as never).length > 0);
});

test('适配器分发：HTML 走 static-html', () => {
  const out = adaptContent({
    url: 'https://example.com/p', contentType: 'text/html',
    bodyText: `<html><head><title>T</title></head><body><article><p>${'正文段落内容足够长。'.repeat(10)}</p></article></body></html>`,
  });
  assert.equal(out.adapterId, 'static-html');
  assert.equal(out.extracted.title, 'T');
});

test('适配器分发：RSS 解析条目与链接', () => {
  const out = adaptContent({
    url: 'https://example.com/feed.xml', contentType: 'application/rss+xml',
    bodyText: `<?xml version="1.0"?><rss><channel><title>示例订阅</title>
      <item><title>第一条</title><link>https://example.com/1</link>
      <description>摘要一</description><pubDate>Mon, 01 Dec 2026 00:00:00 GMT</pubDate></item>
      <item><title>第二条</title><link>https://example.com/2</link>
      <description>摘要二</description></item></channel></rss>`,
  });
  assert.equal(out.adapterId, 'rss-feed');
  assert.equal(out.extracted.title, '示例订阅');
  assert.ok(out.extracted.mainContent.includes('第一条'));
  assert.deepEqual(out.extracted.externalLinks,
    ['https://example.com/1', 'https://example.com/2']);
  assert.ok(out.extracted.publishedAt?.startsWith('2026-12-01'));
});

test('适配器分发：PDF 元数据与文本', () => {
  const pdf = '%PDF-1.4\n1 0 obj<</Title (Test Paper) /Author (Jane Doe) '
    + '/CreationDate (D:20261201000000Z)>>endobj\n'
    + '2 0 obj<</Type /Page>>endobj\n'
    + 'BT (Hello PDF world this is extractable text) Tj ET\n%%EOF';
  const out = adaptContent({
    url: 'https://example.com/paper.pdf', contentType: 'application/pdf', bodyText: pdf,
  });
  assert.equal(out.adapterId, 'pdf-metadata');
  assert.equal(out.extracted.title, 'Test Paper');
  assert.equal(out.extracted.author, 'Jane Doe');
  assert.ok(out.extracted.mainContent.includes('Hello PDF world'));
  // 无文本 PDF 如实标受限
  const empty = adaptContent({
    url: 'https://example.com/scan.pdf', contentType: 'application/pdf',
    bodyText: '%PDF-1.4\n<</Title (Scanned)>>\n%%EOF',
  });
  assert.ok(empty.extractionLimited?.includes('不冒充全文'));
});

test('适配器分发：JSON 结构化数据', () => {
  const out = adaptContent({
    url: 'https://example.com/data.json', contentType: 'application/json',
    bodyText: JSON.stringify({
      headline: '结构化标题', author: { name: '作者乙' },
      datePublished: '2026-12-02', description: '描述文字',
      articleBody: '这是结构化数据里的正文内容。',
    }),
  });
  assert.equal(out.adapterId, 'structured-data');
  assert.equal(out.extracted.title, '结构化标题');
  assert.equal(out.extracted.author, '作者乙');
  assert.ok(out.extracted.mainContent.includes('正文内容'));
});

test('适配器分发：纯文本文档 + 兼容库成功率统计', () => {
  const out = adaptContent({
    url: 'https://example.com/notes.txt', contentType: 'text/plain',
    bodyText: '标题行\n这是纯文本文档的正文内容，足够长。',
  });
  assert.equal(out.adapterId, 'plain-document');
  const db = testDb();
  recordAdapterAttempt(db, {
    adapterId: 'rss-feed', adapterVersion: '1.0.0', url: 'https://example.com/f',
    contentType: 'application/rss+xml', outcome: 'success', contentLength: 100,
  });
  recordAdapterAttempt(db, {
    adapterId: 'rss-feed', adapterVersion: '1.0.0', url: 'https://example.com/g',
    contentType: 'application/rss+xml', outcome: 'failure',
    failureClass: 'empty_content', diagnostic: 'no items',
  });
  const status = adapterStatus(db).find((a) => a.id === 'rss-feed')!;
  assert.equal(status.attempts, 2);
  assert.equal(status.successRate, 0.5);
  assert.equal(status.recentFailures[0].failure_class, 'empty_content');
  const never = adapterStatus(db).find((a) => a.id === 'pdf-metadata')!;
  assert.equal(never.successRate, null); // 无尝试不编造成功率
});

// ---------- 知识图谱 ----------
test('知识图谱：证据关系抽取、无证据拒绝、查询', () => {
  const db = testDb();
  const added = extractRelationsForDocument(db, {
    canonical_url: 'https://example.com/post', domain: 'example.com',
    title: '阿拉伯语学习', description: '关于学习阿拉伯语的文章',
    author: '作者甲', headings: JSON.stringify(['语法基础', '词汇积累']),
    link_information: JSON.stringify({ external: ['https://other.com/ref'] }),
    last_verified_at: '2026-12-12T00:00:00Z',
  });
  assert.ok(added >= 4); // published_on + authored + links_to + about×2
  const entities = searchEntities(db, '作者甲', 'author');
  assert.equal(entities.length, 1);
  const rels = relationsForEntity(db, 'example.com');
  assert.ok(rels.length >= 1);
  for (const r of rels) {
    assert.ok(String(r.evidence_url).startsWith('https://'));
    assert.ok(String(r.evidence_snippet).length > 0);
    assert.ok(Number(r.confidence) > 0);
    assert.ok(['verified', 'extracted'].includes(String(r.verification_status)));
  }
  // 无证据不入表
  assert.throws(() => addRelation(db, {
    subjectType: 'author', subjectName: 'x', predicate: 'authored',
    objectType: 'document', objectName: 'y', evidenceUrl: '',
    evidenceSnippet: 's', confidence: 0.5, verificationStatus: 'extracted',
  }));
  assert.throws(() => addRelation(db, {
    subjectType: 'author', subjectName: 'x', predicate: 'authored',
    objectType: 'document', objectName: 'y', evidenceUrl: 'https://e.com/',
    evidenceSnippet: '', confidence: 0.5, verificationStatus: 'extracted',
  }));
});

// ---------- 来源智能 ----------
test('来源智能：档案派生、证据不足不给可靠性、流行不入评分', () => {
  const db = testDb();
  const now = Date.now();
  const log = db.prepare(
    'INSERT INTO crawl_log(url,domain,outcome,http_status,bytes,duration_ms,at) VALUES(?,?,?,?,?,?,?)');
  log.run('https://a.com/1', 'a.com', 'fetched', 200, 100, 50, now);
  // 只有 1 次尝试：可靠性为 null 并明示
  let profile = refreshSourceProfile(db, 'a.com');
  assert.equal(profile.fetchAttempts, 1);
  assert.equal(profile.reliability, null);
  assert.ok(profile.reliabilityBasis?.includes('证据不足'));
  log.run('https://a.com/2', 'a.com', 'fetched', 200, 100, 50, now);
  log.run('https://a.com/3', 'a.com', 'failed', 500, 0, 50, now);
  log.run('https://a.com/private', 'a.com', 'robots_blocked', null, 0, 0, now);
  profile = refreshSourceProfile(db, 'a.com');
  assert.equal(profile.fetchAttempts, 4);
  assert.equal(profile.successRate, 0.5);
  assert.equal(profile.robotsBlocked, 1);
  assert.ok(profile.reliability !== null && profile.reliability >= 0 && profile.reliability <= 1);
  assert.ok(profile.reliabilityBasis?.includes('不含流行度'));
  const pub = publicSourceView(db, 'a.com');
  assert.equal(pub.domain, 'a.com');
  assert.ok(!('robotsBlocked' in pub)); // 普通用户不见抓取内部细节
});

// ---------- WEB probe 判定 ----------
test('WEB probe 判定：XFO/CSP frame-ancestors 真实规则', () => {
  const base = { targetUrl: 'https://news.example.com/a', embedderOrigin: 'https://one.example' };
  assert.equal(judgeEmbeddable({ ...base, xFrameOptions: 'DENY', contentSecurityPolicy: null }).embeddable, false);
  assert.equal(judgeEmbeddable({ ...base, xFrameOptions: 'SAMEORIGIN', contentSecurityPolicy: null }).embeddable, false);
  assert.equal(judgeEmbeddable({
    targetUrl: 'https://one.example/a', embedderOrigin: 'https://one.example',
    xFrameOptions: 'SAMEORIGIN', contentSecurityPolicy: null,
  }).embeddable, true);
  assert.equal(judgeEmbeddable({
    ...base, xFrameOptions: null,
    contentSecurityPolicy: "default-src 'self'; frame-ancestors 'none'",
  }).embeddable, false);
  assert.equal(judgeEmbeddable({
    ...base, xFrameOptions: 'DENY', // CSP 优先且允许时以 CSP 为准
    contentSecurityPolicy: 'frame-ancestors https://one.example',
  }).embeddable, true);
  assert.equal(judgeEmbeddable({ ...base, xFrameOptions: null, contentSecurityPolicy: null }).embeddable, true);
});

// ---------- 安全：内部封锁/限流/takedown/保留 ----------
test('内部服务封锁：内部 API 路径与私网不抓不探', () => {
  assert.equal(isInternalServiceUrl('https://example.com/api/internal/crawler/status'), true);
  assert.equal(isInternalServiceUrl('https://example.com/api/admin/users'), true);
  assert.equal(isInternalServiceUrl('https://example.com/article'), false);
  assert.equal(isInternalServiceUrl('file:///etc/passwd'), true);
  const db = testDb();
  const cfg = loadConfig({ enabled: true, dbPath: ':memory:' });
  const crawler = new OneCrawler(db, cfg);
  assert.equal(crawler.frontier.enqueue('https://example.com/api/internal/x'), false);
  assert.equal(crawler.frontier.enqueue('http://127.0.0.1/admin'), false);
  assert.equal(crawler.frontier.enqueue('https://example.com/page'), true);
});

test('限流：滑动窗口超限拒绝', () => {
  const limiter = new RateLimiter();
  assert.equal(limiter.allow('k', 2), true);
  assert.equal(limiter.allow('k', 2), true);
  assert.equal(limiter.allow('k', 2), false);
  assert.equal(limiter.allow('other', 2), true);
});

test('takedown 与保留期：删索引/frontier/KG 并留审计', async () => {
  const db = testDb();
  const cfg = loadConfig({ enabled: true, dbPath: ':memory:' });
  const crawler = new OneCrawler(db, cfg);
  crawler.indexer.indexDocument({
    url: 'https://gone.example.com/post',
    extracted: {
      title: '待下架文章', description: 'd', mainContent: '下架测试正文内容足够长用于索引检索。',
      headings: [], author: null, publishedAt: null, modifiedAt: null,
      canonicalUrl: null, language: 'zh', structuredData: [],
      internalLinks: [], externalLinks: [], images: [],
    },
    discoverySource: 'test',
  });
  assert.ok(searchIndex(db, '下架测试').length >= 1);
  extractRelationsForDocument(db, {
    canonical_url: 'https://gone.example.com/post', domain: 'gone.example.com',
    title: '待下架文章', description: 'd', author: null, headings: '[]',
    link_information: '{}', last_verified_at: new Date().toISOString(),
  });
  const result = takedown(db, {
    url: 'https://gone.example.com/post', reason: '站长请求', requestedBy: 'boss',
  });
  assert.equal(result.documentsRemoved, 1);
  assert.ok(result.relationsRemoved >= 1);
  assert.equal(searchIndex(db, '下架测试').length, 0);
  const audit = db.prepare('SELECT COUNT(*) c FROM takedown_log').get() as { c: number };
  assert.equal(audit.c, 1);
  // 保留期 0 = 不删并明示
  const retention = runRetention(db, 0);
  assert.equal(retention.documentsRemoved, 0);
  assert.equal(retention.cutoff, null);
});

// ---------- API 集成 ----------
let server: http.Server;
let base = '';
before(async () => {
  server = http.createServer((req, res) => {
    const url = req.url || '/';
    if (url === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end('User-agent: *\nAllow: /\n');
    }
    if (url === '/deny') {
      res.writeHead(200, { 'content-type': 'text/html', 'x-frame-options': 'DENY' });
      return res.end('<html><body>no embed</body></html>');
    }
    if (url === '/open') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<html><body>embed ok</body></html>');
    }
    if (url === '/feed.xml') {
      res.writeHead(200, { 'content-type': 'application/rss+xml' });
      return res.end('<rss><channel><title>测试订阅源</title>'
        + '<item><title>订阅条目阿拉伯语</title><link>https://example.com/x</link>'
        + '<description>订阅摘要</description></item></channel></rss>');
    }
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => server.close());

async function serveApp(handle: ReturnType<typeof createOneSearch>) {
  const app = express();
  app.use(express.json());
  app.use(handle.router);
  const srv = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => srv.on('listening', r));
  return { srv, url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` };
}

function apiHandle(extra: Record<string, unknown> = {}, saved: LibraryBookDraft[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'one-origin-api-'));
  return createOneSearch(
    {
      getSessionUser: (req) => {
        const u = req.headers['x-test-user'];
        return u ? { id: String(u) } : undefined;
      },
      isBossUser: (u) => (u as { id?: string })?.id === 'boss',
      librarySaver: {
        save: async (_userId: string, book: LibraryBookDraft) => {
          saved.push(book);
          return { bookId: book.id, shelfItemId: 'shelf_1', created: true };
        },
      },
    },
    { enabled: true, dbPath: join(dir, 'api.db'), allowPrivateForTests: true, ...extra } as never);
}

test('API：存书库游客 401 明示、登录写入现有 Library 适配层', async () => {
  const saved: LibraryBookDraft[] = [];
  const handle = apiHandle({}, saved);
  const { srv, url } = await serveApp(handle);
  try {
    const guest = await fetch(`${url}/api/search/v1/save-to-library`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        url: 'https://example.com/a', title: 'T', source: 'example.com', kind: 'bookmark',
      }),
    });
    assert.equal(guest.status, 401);
    assert.ok(((await guest.json()) as { error: string }).error.includes('需要登录'));
    const ok = await fetch(`${url}/api/search/v1/save-to-library`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-user': 'user-9' },
      body: JSON.stringify({
        url: 'https://example.com/a', title: '保存的文章', author: '作者丙',
        publishedAt: '2026-11-01', source: 'example.com', content: '正文', kind: 'article',
      }),
    });
    assert.equal(ok.status, 200);
    const body = await ok.json() as Record<string, unknown>;
    assert.equal(body.library, 'existing-library');
    assert.equal(body.ownerIsolated, true);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].ownerId, 'user-9');
    assert.equal(saved[0].sourceUrl, 'https://example.com/a');
    assert.equal(saved[0].author, '作者丙');
  } finally { srv.close(); }
});

test('API：WEB probe 真实响应头、systems、KG/来源/adapters/takedown 权限', async () => {
  const handle = apiHandle();
  const { srv, url } = await serveApp(handle);
  try {
    const deny = await (await fetch(
      `${url}/api/search/v1/web/probe?url=${encodeURIComponent(`${base}/deny`)}`)).json() as {
      probe: { embeddable: boolean; reason: string; evidence: { xFrameOptions: string } };
    };
    assert.equal(deny.probe.embeddable, false);
    assert.ok(deny.probe.reason.includes('DENY'));
    assert.equal(deny.probe.evidence.xFrameOptions, 'DENY');
    const open = await (await fetch(
      `${url}/api/search/v1/web/probe?url=${encodeURIComponent(`${base}/open`)}`)).json() as {
      probe: { embeddable: boolean; recommendation: string };
    };
    assert.equal(open.probe.embeddable, true);
    assert.equal(open.probe.recommendation, 'iframe-ok');
    // probe 拒绝内部路径
    const internal = await fetch(
      `${url}/api/search/v1/web/probe?url=${encodeURIComponent('https://example.com/api/internal/x')}`);
    assert.equal(internal.status, 400);

    const systems = await (await fetch(`${url}/api/search/v1/systems`)).json() as {
      systems: Array<{ id: string; enabled: boolean }>;
    };
    assert.equal(systems.systems.length, 6);

    // Boss 端点权限：匿名 401、普通用户 403、Boss 200
    assert.equal((await fetch(`${url}/api/internal/crawler/adapters`)).status, 401);
    assert.equal((await fetch(`${url}/api/internal/crawler/adapters`,
      { headers: { 'x-test-user': 'user-1' } })).status, 403);
    const adapters = await (await fetch(`${url}/api/internal/crawler/adapters`,
      { headers: { 'x-test-user': 'boss' } })).json() as {
      adapters: Array<{ id: string; implemented: boolean }>; registryErrors: string[];
    };
    assert.deepEqual(adapters.registryErrors, []);
    assert.ok(adapters.adapters.some((a) => a.id === 'rss-feed' && a.implemented));
    assert.equal((await fetch(`${url}/api/internal/crawler/takedown`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ domain: 'example.com' }),
    })).status, 401);
    const td = await fetch(`${url}/api/internal/crawler/takedown`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-user': 'boss' },
      body: JSON.stringify({ domain: 'example.com', reason: 'test' }),
    });
    assert.equal(td.status, 200);
  } finally { srv.close(); }
});

test('API：单系统停用不拖垮其余（WEB 关、READER 照常）', async () => {
  const handle = apiHandle({ systems: { web: false } });
  const { srv, url } = await serveApp(handle);
  try {
    const probe = await fetch(`${url}/api/search/v1/web/probe?url=https://example.com/`);
    assert.equal(probe.status, 503);
    assert.equal(((await probe.json()) as { system: string }).system, 'WEB');
    const save = await fetch(`${url}/api/search/v1/save-to-library`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-user': 'user-1' },
      body: JSON.stringify({
        url: 'https://example.com/b', title: 'T', source: 'example.com', kind: 'website',
      }),
    });
    assert.equal(save.status, 200);
    const health = await (await fetch(`${url}/api/search/v1/health`)).json() as {
      ok: boolean; systems: Record<string, boolean>;
    };
    assert.equal(health.ok, true);
    assert.equal(health.systems.WEB, false);
    assert.equal(health.systems.SEARCH, true);
  } finally { srv.close(); }
});

test('集成：爬 RSS 入索引 + KG/来源派生', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'one-origin-crawl-'));
  const cfg = loadConfig({
    enabled: true, dbPath: join(dir, 'c.db'),
    allowPrivateForTests: true, hostDelayMs: 200,
  } as never);
  const db = openSearchDb(cfg.dbPath);
  const crawler = new OneCrawler(db, cfg);
  const now = Date.now();
  db.prepare(
    `INSERT INTO frontier(url,domain,priority,depth,status,discovery_source,created_at,updated_at)
     VALUES(?,?,0,0,'queued','test-seed',?,?)`).run(`${base}/feed.xml`, '127.0.0.1', now, now);
  const stats = await crawler.runBatch({ maxPages: 5, followLinks: false });
  assert.equal(stats.fetched, 1);
  assert.ok(searchIndex(db, '订阅条目').length >= 1);
  const attempts = db.prepare(
    "SELECT adapter_id,outcome FROM adapter_attempts").all() as Array<Record<string, unknown>>;
  assert.equal(attempts[0].adapter_id, 'rss-feed');
  assert.equal(attempts[0].outcome, 'success');
  const kg = db.prepare('SELECT COUNT(*) c FROM kg_relations').get() as { c: number };
  assert.ok(kg.c >= 1);
  const profile = refreshSourceProfile(db, '127.0.0.1');
  assert.ok(profile.fetchAttempts >= 1);
});

test('probe 直连函数：内部地址拒绝', async () => {
  const cfg = loadConfig({ enabled: true });
  await assert.rejects(() => probeWebEmbed('http://127.0.0.1/admin', cfg));
  await assert.rejects(() => probeWebEmbed('https://example.com/api/admin/x', cfg));
});
