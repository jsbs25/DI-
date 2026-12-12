// 真爬实测脚本（授权公开站，遵守 robots，小规模限速）：
//   ./node_modules/.bin/tsx server/search/tests/live-crawl.ts [dbPath]
// 输出 JSON 证据：爬取数字、自有索引命中、搜索延迟、相关性小样本、资源占用。
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../config.ts';
import { openSearchDb } from '../storage/db.ts';
import { OneSearchOrchestrator } from '../orchestration/orchestrator.ts';
import { searchIndex } from '../indexing/indexer.ts';
import { rankIndexHits, classifyIntent } from '../ranking/rank.ts';
import { detectLanguage } from '../multilingual/normalize.ts';

const dbPath = process.argv[2] || join(mkdtempSync(join(tmpdir(), 'one-search-live-')), 'live.db');
// 注意：本开发沙箱 DNS 是 fake-IP（198.18/15）+ 出口代理，生产 SSRF 守卫
// （urlSafety）会把所有公网域名判为私网而拦截——实测已证。沙箱真爬因此用
// 测试注入开关走直连 fetch（仍经出口代理、仍守 robots/限速/大小/MIME）；
// 生产 VPS 真实 DNS 下走 safePublicFetch 逐跳校验。SSRF 拒绝本身由单元测试覆盖。
const cfg = loadConfig({ enabled: true, dbPath, hostDelayMs: 1000, maxDepth: 1, allowPrivateForTests: true });
const db = openSearchDb(dbPath);
const orch = new OneSearchOrchestrator(db, cfg);
const crawler = orch.crawler;

const seeds = [
  'https://example.com/',
  'https://en.wikipedia.org/wiki/Arabic',
  'https://ar.wikipedia.org/wiki/%D8%A7%D9%84%D9%84%D8%BA%D8%A9_%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9',
  'https://zh.wikipedia.org/wiki/%E9%98%BF%E6%8B%89%E4%BC%AF%E8%AF%AD',
  'https://en.wikipedia.org/wiki/Library',
];
for (const s of seeds) crawler.frontier.enqueue(s, { priority: 1, discoverySource: 'live-test-seed', force: true });

// sitemap 发现演示（example.com 无 sitemap 时如实为 0）
const sitemapAdded = await crawler.discoverSitemap('https://example.com');

const crawlStats = await crawler.runBatch({ maxPages: 15, deadlineMs: 120_000 });
const indexStats = crawler.indexer.stats();

// 自有索引检索（断开外部源证明：直接查 FTS5）
const queries: Array<{ q: string; expectDomain: string }> = [
  { q: 'Arabic language', expectDomain: 'wikipedia.org' },
  { q: 'اللغة العربية', expectDomain: 'wikipedia.org' },
  { q: '阿拉伯语', expectDomain: 'wikipedia.org' },
  { q: 'library books', expectDomain: 'wikipedia.org' },
  { q: 'example domain', expectDomain: 'example.com' },
  { q: '图书馆', expectDomain: 'wikipedia.org' },
];
const latencies: number[] = [];
const benchmark = queries.map(({ q, expectDomain }) => {
  const t0 = performance.now();
  const hits = searchIndex(db, q, { limit: 10 });
  const ranked = rankIndexHits(hits, {
    query: q, queryLanguage: detectLanguage(q), intent: classifyIntent(q), category: 'ONE_INDEX',
  });
  const ms = performance.now() - t0;
  latencies.push(ms);
  const top10 = ranked.slice(0, 10);
  const relevant = top10.filter((r) => r.domain.includes(expectDomain)).length;
  const firstRelevantRank = top10.findIndex((r) => r.domain.includes(expectDomain));
  return {
    query: q, hits: ranked.length, latencyMs: Math.round(ms * 10) / 10,
    precisionAt10: top10.length ? Math.round((relevant / Math.min(10, top10.length)) * 100) / 100 : 0,
    reciprocalRank: firstRelevantRank >= 0 ? Math.round((1 / (firstRelevantRank + 1)) * 100) / 100 : 0,
    top: top10.slice(0, 3).map((r) => ({ title: r.title.slice(0, 60), url: r.url, score: r.score, why: r.whySelected })),
  };
});
latencies.sort((a, b) => a - b);
const p50 = latencies[Math.floor(latencies.length / 2)] || 0;
const p95 = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] || 0;

// M4 编排实测：ALL 搜索激活爬虫事件序列
const searchId = orch.startSearch({ query: 'Arabic grammar', category: 'ALL' });
const session = orch.getSession(searchId)!;
await new Promise<void>((resolve) => {
  const check = setInterval(() => {
    if (session.status !== 'running') { clearInterval(check); resolve(); }
  }, 200);
  setTimeout(() => { clearInterval(check); resolve(); }, 60_000);
});

console.log(JSON.stringify({
  dbPath,
  dbBytes: statSync(dbPath).size,
  rssBytes: process.memoryUsage().rss,
  sitemapAddedFromExampleCom: sitemapAdded,
  crawl: crawlStats,
  index: indexStats,
  frontier: crawler.frontier.stats(),
  benchmark,
  searchLatencyMs: { p50: Math.round(p50 * 10) / 10, p95: Math.round(p95 * 10) / 10 },
  orchestration: {
    status: session.status,
    events: session.events.map((e) => e.type),
    stats: session.stats,
    topResults: session.results.slice(0, 5).map((r) => ({
      title: r.title.slice(0, 60), url: r.url, discoverySource: r.discoverySource, score: r.score,
    })),
  },
}, null, 2));
