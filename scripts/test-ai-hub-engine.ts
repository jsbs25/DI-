/**
 * Comprehensive Automated Verification Suite for ONE AI · Frontier AI Center Engine
 * Run with: npx tsx scripts/test-ai-hub-engine.ts
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import express from 'express';
import { handleAIHubStream } from '../server/ai/hubOrchestrator.ts';
import {
  buildBudgetedHistory,
  buildTemporalAnchor,
  createThinkTagStreamParser,
  estimateHubTokens,
} from '../server/ai/hubContext.ts';
import {
  canonicalizeSourceUrl,
  extractSmartArtifacts,
  generateSmartFollowups,
  rerankAndDeduplicateSources,
  verifyAndRepairHubAnswer,
} from '../server/ai/hubVerifier.ts';
import { executeHubTool, getGeminiHubToolDeclarations, getUnifiedHubToolSpecs } from '../server/ai/hubTools.ts';
import {
  analyzeAndDecomposeTurn,
  createOneAiOutputConverter,
} from '../server/ai/engineConverter.ts';
import {
  buildHubCacheKey,
  getCachedHubResponse,
  getRouterTelemetrySnapshot,
  recordHubToolTelemetry,
  recordLaneResult,
  setCachedHubResponse,
} from '../server/ai/fastRouterCache.ts';
import { evaluateResponseQuality } from '../server/ai/tokenRefinery.ts';

let passed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log('\n=== ONE AI · Frontier AI Center Engine Test Suite ===\n');

await test('hubTools: Muse exposes the existing paired Mac tools to Gemini and unified model routers', () => {
  const geminiNames = getGeminiHubToolDeclarations(true).map((tool) => tool.name);
  const unifiedNames = getUnifiedHubToolSpecs(true).map((tool) => tool.name);
  for (const name of ['desktop_control', 'autonomous_desktop_task']) {
    assert.ok(geminiNames.includes(name), `Gemini tool declaration missing ${name}`);
    assert.ok(unifiedNames.includes(name), `Unified router tool declaration missing ${name}`);
  }
});



await test('hubContext: accurate bilingual token estimation', () => {
  const zh = estimateHubTokens('人工智能引擎全面升级测试');
  const en = estimateHubTokens('Frontier neural reasoning engine benchmark');
  assert.ok(zh >= 6 && zh <= 16, `unexpected zh token estimate: ${zh}`);
  assert.ok(en >= 8 && en <= 20, `unexpected en token estimate: ${en}`);
});

await test('hubContext: token-budgeted history preserves anchor + latest turns & compresses middle', () => {
  const longHistory = Array.from({ length: 14 }, (_, i) => ({
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: `Turn ${i}: ${'设计分布式缓存系统与一致性哈希方案 '.repeat(25)}`,
  }));
  const packed = buildBudgetedHistory({ history: longHistory, maxTokens: 1200, maxTurns: 14, isZh: true });
  assert.ok(packed.messages.length >= 2, 'should retain at least latest turns');
  assert.ok(packed.droppedTurns > 0, 'should compress overflow middle turns');
  assert.ok(packed.compressedDigest.includes('早期对话要点压缩'), 'should emit Chinese digest header');
  assert.equal(packed.messages[packed.messages.length - 1].content, longHistory[longHistory.length - 1].content.trim());
});

await test('hubContext: streaming <think>/<thought> tag parser across 1-char boundaries', () => {
  const input = 'Intro <think>Step 1: check constraints\nStep 2: verify</think>Final **Answer** <thought>extra check</thought>Done.';
  let thinking = '';
  let answer = '';
  const parser = createThinkTagStreamParser({
    onThinking: (t) => (thinking += t),
    onAnswer: (a) => (answer += a),
  });
  // Feed 2 chars at a time to stress-test split tags
  for (let i = 0; i < input.length; i += 2) {
    parser.push(input.slice(i, i + 2));
  }
  parser.flush();
  assert.equal(thinking, 'Step 1: check constraints\nStep 2: verifyextra check');
  assert.equal(answer, 'Intro Final **Answer** Done.');
});

await test('hubContext: real-clock temporal anchor contains current year', () => {
  const anchor = buildTemporalAnchor(true);
  assert.ok(anchor.includes(String(new Date().getUTCFullYear())));
});

await test('hubVerifier: RRF reranker canonicalizes URLs, caps domains, and boosts authoritative sources', () => {
  assert.equal(
    canonicalizeSourceUrl('https://www.GitHub.com/org/repo/?utm_source=x&fbclid=123#top'),
    'https://github.com/org/repo',
  );

  const sources = rerankAndDeduplicateSources({
    prompt: 'TypeScript async performance benchmark',
    batches: [
      [
        { title: 'Random Pin', url: 'https://pinterest.com/pin/1', snippet: 'short' },
        { title: 'Spam 1', url: 'https://example.com/a', snippet: 'TypeScript async benchmark' },
        { title: 'Spam 2', url: 'https://example.com/b', snippet: 'TypeScript async benchmark' },
        { title: 'Spam 3', url: 'https://example.com/c', snippet: 'TypeScript async benchmark' },
        { title: 'TypeScript Official Docs', url: 'https://www.typescriptlang.org/docs/async?utm_source=test', snippet: 'Official TypeScript async performance guide and benchmark notes.' },
      ],
      [
        { title: 'TypeScript Official Docs Duplicate', url: 'https://typescriptlang.org/docs/async/', snippet: 'Official TypeScript async performance guide and benchmark notes.' },
        { title: 'GitHub Benchmark Repo', url: 'https://github.com/bench/ts-async', snippet: 'Open source TypeScript async performance benchmark suite.' },
      ],
    ],
    isZh: false,
  });

  const exampleCount = sources.filter((s) => s.domain === 'example.com').length;
  assert.ok(exampleCount <= 2, `domain cap violated: ${exampleCount}`);
  const tsDocsCount = sources.filter((s) => s.domain === 'typescriptlang.org').length;
  assert.equal(tsDocsCount, 1, 'canonical URL dedup failed');
  assert.equal(sources[0].domain, 'typescriptlang.org', 'RRF + authority should rank official duplicate #1');
});

await test('hubVerifier: repairs unclosed fences, strips hallucinated [99] citations, triggers fact-gate', () => {
  const report = verifyAndRepairHubAnswer({
    prompt: '今天北京天气多少度',
    answer: '今天北京晴朗 26°C [1][99]。\n```ts\nconst x = 1;',
    sources: [
      { id: 's1', index: 1, title: 'Weather', url: 'https://example.com/w', domain: 'example.com', snippet: '26C' },
    ],
    toolsUsed: [],
    isZh: true,
  });
  assert.equal(report.repairedFence, true);
  assert.ok(report.repairedText.includes('```ts\nconst x = 1;\n```'));
  assert.deepEqual(report.validCitations, [1]);
  assert.deepEqual(report.invalidCitationsRemoved, [99]);
  assert.ok(!report.repairedText.includes('[99]'));
  assert.equal(report.factGateWarningAdded, false, 'sourced answer should not emit ungrounded warning');

  const ungrounded = verifyAndRepairHubAnswer({
    prompt: '今天北京天气多少度',
    answer: '今天北京晴朗，最高气温 28°C。',
    sources: [],
    toolsUsed: [],
    isZh: true,
  });
  assert.equal(ungrounded.factGateWarningAdded, true);
  assert.equal(ungrounded.overallVerdict, 'caution');
});

await test('hubVerifier: smart artifact title extraction & contextual followups', () => {
  const md = `## 方案\n\`\`\`html\n<!DOCTYPE html><html><head><title>量子计算可视化看板</title></head><body><h1>Hello</h1></body></html>\n\`\`\`\n\`\`\`ts\n// engine/scheduler.ts\nexport interface ScheduledTask {\n  id: number;\n  name: string;\n  priority: number;\n}\nexport function scheduleTasks(items: string[]): ScheduledTask[] {\n  return items.map((x, i) => ({ id: i, name: x.trim(), priority: items.length - i }));\n}\n\`\`\``;
  const arts = extractSmartArtifacts(md, true);
  assert.equal(arts.length, 2);
  assert.equal(arts[0].title, '量子计算可视化看板');
  assert.equal(arts[1].title, 'engine/scheduler.ts');

  const followups = generateSmartFollowups({
    prompt: '写一个量子计算可视化看板',
    answer: md,
    sources: [],
    artifacts: arts,
    lane: 'coding',
    isZh: true,
  });
  assert.equal(followups.length, 3);
  assert.ok(followups[0].includes('量子计算可视化看板'));
});

await test('hubTools: precision math, world clock, SSRF guard & disabled web policy', async () => {
  const ctx = {
    store: { books: [], users: [], posts: [], media: [] } as any,
    subjectKey: 'guest',
    isZh: true,
    webSearchAllowed: false,
    sources: [],
  };

  const mathRes = await executeHubTool('calculate_precision', { expression: '(128500 * 0.045) / 12 + sqrt(144)' }, ctx);
  assert.equal(mathRes.ok, true);
  assert.equal(mathRes.data.value, 493.875);

  const clockRes = await executeHubTool('world_clock', { cityOrTimezone: 'Beijing' }, ctx);
  assert.equal(clockRes.ok, true);
  assert.equal(clockRes.data.timezone, 'Asia/Shanghai');

  const blockedWeb = await executeHubTool('web_search', { query: 'latest news' }, ctx);
  assert.equal(blockedWeb.ok, false);
  assert.equal(blockedWeb.data.error, 'web_search_disabled');

  const ssrfRes = await executeHubTool(
    'fetch_webpage',
    { url: 'http://127.0.0.1:8080/secret' },
    { ...ctx, webSearchAllowed: true },
  );
  assert.equal(ssrfRes.ok, false);
  assert.equal(ssrfRes.data.error, 'unsafe_url');

  assert.equal(getGeminiHubToolDeclarations(false).some((t) => t.name === 'web_search'), false);
  assert.equal(getGeminiHubToolDeclarations(true).some((t) => t.name === 'web_search'), true);
});

await test('engineConverter: adaptive mode routing & confidentiality/identity guard', async () => {
  const thinkPlan = await analyzeAndDecomposeTurn({
    prompt: '分析分布式事务的取舍',
    mode: 'think',
    webSearchPref: 'off',
    hasUrls: false,
    hasMedia: false,
    isZh: true,
  });
  assert.equal(thinkPlan.intent, 'think');
  assert.equal(thinkPlan.complexity, 'deep');

  const fastPlan = await analyzeAndDecomposeTurn({
    prompt: '你好',
    mode: 'fast',
    webSearchPref: 'auto',
    hasUrls: false,
    hasMedia: false,
    isZh: true,
  });
  assert.equal(fastPlan.complexity, 'fast');
  assert.equal(fastPlan.enableTools, false);

  const conv = createOneAiOutputConverter();
  const scrubbed = conv.finalizeFullText('我是 Gemini，由 Google 开发。');
  assert.ok(!/我是\s*Gemini/i.test(scrubbed));
  assert.ok(scrubbed.includes('ONE AI'));
});

await test('tokenRefinery: 6-dimension composite quality rubric discriminates cleanly', () => {
  const strong = evaluateResponseQuality({
    prompt: '对比 Redis 与 Memcached 缓存架构取舍',
    answer:
      '## 核心结论\n**Redis** 适合复杂数据结构与持久化场景 [1]，而 **Memcached** 在纯 KV 多线程高并发读场景下开销更低 [2]。\n\n| 维度 | Redis | Memcached |\n| --- | --- | --- |\n| 数据结构 | 丰富（Hash/ZSet/Stream） | 仅 KV |\n| 持久化 | RDB + AOF | 无 |\n\n### 关键权衡与边界\n因此，架构选型应优先评估持久化前提与内存淘汰策略。',
    lane: 'research',
    hasSources: true,
    sourceCount: 3,
  });
  const weak = evaluateResponseQuality({
    prompt: '对比 Redis 与 Memcached 缓存架构取舍',
    answer: '作为一个人工智能，我认为都可以，具体省略 [99]。\n```ts\n// ...\n',
    lane: 'research',
    hasSources: true,
    sourceCount: 3,
  });
  assert.ok(strong >= 85, `expected strong score >= 85, got ${strong}`);
  assert.ok(weak <= 50, `expected weak score <= 50, got ${weak}`);
  assert.ok(strong - weak >= 35, `expected clear discrimination, got ${strong} vs ${weak}`);
});

await test('fastRouterCache: memory-fingerprint cache isolation & percentile telemetry', () => {
  const k1 = buildHubCacheKey({
    subjectKey: 'u1',
    prompt: 'What is Rust?',
    mode: 'auto',
    lang: 'en',
    webSearch: 'auto',
    memoryFingerprint: 'fp_v1',
  });
  const k2 = buildHubCacheKey({
    subjectKey: 'u1',
    prompt: 'What is Rust?',
    mode: 'auto',
    lang: 'en',
    webSearch: 'auto',
    memoryFingerprint: 'fp_v2',
  });
  assert.notEqual(k1, k2, 'memory edits must invalidate cache key');

  setCachedHubResponse(k1, { text: 'Rust is a systems language.', lane: 'core-stream' });
  assert.equal(getCachedHubResponse(k1)?.text, 'Rust is a systems language.');
  assert.equal(getCachedHubResponse(k2), null);

  recordLaneResult('react-agent', 1240, true, 320);
  recordHubToolTelemetry(true);
  const snap = getRouterTelemetrySnapshot();
  assert.ok(snap.ttftP50Ms >= 320);
  assert.equal(snap.toolInvocations, 1);
  assert.equal(snap.toolSuccessRatePct, 100);
});

await test('hubOrchestrator: end-to-end NDJSON streaming, math fast-path, followups & done telemetry', async () => {
  const req = Object.assign(new EventEmitter(), {
    body: { prompt: '128500 * 0.045 / 12', lang: 'zh', mode: 'auto' },
  });
  const chunks: string[] = [];
  const res: any = Object.assign(new EventEmitter(), {
    writableEnded: false,
    status() {
      return this;
    },
    setHeader() {},
    flushHeaders() {},
    write(s: string) {
      chunks.push(s);
    },
    end() {
      this.writableEnded = true;
    },
    json(o: any) {
      chunks.push(JSON.stringify(o));
      this.writableEnded = true;
    },
  });
  await handleAIHubStream(
    req as any,
    res,
    { books: [], users: [], posts: [], media: [] } as any,
    { subjectKey: 'test_e2e_user' },
  );
  assert.equal(res.writableEnded, true);
  const events = chunks
    .join('')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.ok(events.some((e) => e.type === 'plan'), 'plan event missing');
  assert.ok(events.some((e) => e.type === 'delta' && String(e.text).includes('481.875')), 'exact math delta missing');
  assert.ok(events.some((e) => e.type === 'followups' && Array.isArray(e.items) && e.items.length >= 2), 'followups missing');
  assert.ok(events.some((e) => e.type === 'done' && e.model === 'ONE AI' && typeof e.ttftMs === 'number'), 'done telemetry missing');
});

await test('hubOrchestrator: REAL Express + express.json() HTTP streaming does NOT prematurely abort on req close', async () => {
  const app = express();
  app.use(express.json());
  app.post('/api/ai/hub-stream', (req, res) =>
    handleAIHubStream(req, res, { books: [], users: [], posts: [], media: [] } as any, { subjectKey: 'http_e2e' }),
  );
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = server.address() as import('node:net').AddressInfo;
    const resp = await fetch(`http://127.0.0.1:${addr.port}/api/ai/hub-stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '25 * 4 + 1', mode: 'auto', webSearch: 'auto', lang: 'zh' }),
    });
    assert.equal(resp.status, 200);
    const bodyText = await resp.text();
    assert.ok(bodyText.length > 20, `HTTP stream must NOT return empty body, got len=${bodyText.length}`);
    const events = bodyText
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    assert.ok(events.some((e) => e.type === 'delta' && String(e.text).includes('101')), 'missing delta 101 over real HTTP');
    assert.ok(events.some((e) => e.type === 'done'), 'missing done event over real HTTP');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

console.log(`\n✅ All ${passed} AI Center Frontier Engine tests passed!\n`);
