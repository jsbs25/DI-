// 负载小测（M10）：临时库种入文档后并发查询延迟 + RSS。
//   ./node_modules/.bin/tsx server/search/tests/load-check.ts [docs] [queries] [concurrency]
// 只用临时目录，不碰生产数据；数字为本机实测，1G VPS 上需另测（如实标注）。
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../config.ts';
import { openSearchDb } from '../storage/db.ts';
import { Indexer, searchIndex } from '../indexing/indexer.ts';

const docs = Number(process.argv[2] || 500);
const queries = Number(process.argv[3] || 200);
const concurrency = Number(process.argv[4] || 8);

const dir = mkdtempSync(join(tmpdir(), 'one-origin-load-'));
const cfg = loadConfig({ enabled: true, dbPath: join(dir, 'load.db') });
const db = openSearchDb(cfg.dbPath);
const indexer = new Indexer(db);

const seedStart = Date.now();
for (let i = 0; i < docs; i++) {
  indexer.indexDocument({
    url: `https://example${i % 25}.com/doc-${i}`,
    extracted: {
      title: `阿拉伯语学习资料 ${i} Arabic learning ${i}`,
      description: `第 ${i} 篇关于语言学习与图书馆的资料`,
      mainContent: ('学习阿拉伯语需要每日练习阅读与会话，图书馆提供丰富书籍。'
        + ` document ${i} arabic language learning library study practice.`).repeat(8),
      headings: ['语法', '词汇'], author: `作者${i % 10}`,
      publishedAt: null, modifiedAt: null, canonicalUrl: null, language: 'zh',
      structuredData: [], internalLinks: [], externalLinks: [], images: [],
    },
    discoverySource: 'load-check',
  });
}
const seedMs = Date.now() - seedStart;

const terms = ['阿拉伯语', '图书馆', 'arabic learning', '语言学习', '词汇'];
const latencies: number[] = [];
let done = 0;
const queryStart = Date.now();
async function worker(): Promise<void> {
  while (done < queries) {
    const n = done++;
    if (n >= queries) break;
    const t0 = performance.now();
    searchIndex(db, terms[n % terms.length], { limit: 20 });
    latencies.push(performance.now() - t0);
    // DatabaseSync 同步执行：让出事件循环模拟并发请求交错
    await new Promise((r) => setImmediate(r));
  }
}
await Promise.all(Array.from({ length: concurrency }, () => worker()));
const queryMs = Date.now() - queryStart;
latencies.sort((a, b) => a - b);
const pct = (p: number) => Math.round(latencies[Math.min(latencies.length - 1, Math.floor(p * latencies.length))] * 100) / 100;
const mem = process.memoryUsage();
console.log(JSON.stringify({
  docs, queries, concurrency, seedMs,
  queryTotalMs: queryMs,
  qps: Math.round((queries / queryMs) * 1000),
  p50Ms: pct(0.5), p95Ms: pct(0.95), maxMs: pct(1),
  rssMB: Math.round(mem.rss / 1048576),
  heapUsedMB: Math.round(mem.heapUsed / 1048576),
  note: '本机实测（临时库）；1G VPS 数字需上线前另测',
}, null, 2));
