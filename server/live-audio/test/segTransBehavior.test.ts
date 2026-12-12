/**
 * ONE LIVE INTELLIGENCE — B 组 T1–T8 行为测试（M4 断句 + M5 翻译引擎）。
 *
 * 运行（本机实测路径，Router + 免费兜底均为真实调用）：
 *   node_modules/.bin/tsx server/live-audio/test/segTransBehavior.test.ts
 *
 * 用例（见 m4-m5-report.md §4）：
 *   T1 连续叙述前后句关联（上下文承接）        T5 受控修正（CORRECTION）
 *   T2 阿语长句停顿不断句（三级静音档位）      T6 乱序与重复（回退丢弃/缓存晋升）
 *   T3 六向翻译各一例                         T7 首翻延迟（LEVEL 2 → 首条译文）
 *   T4 方言标注（约旦/黎凡特/MSA）            T8 译文质量人工评分（本文件输出译文，评分见报告）
 *
 * 说明：
 * - M4 用真实时间驱动（sleep + tick），不用模拟时钟，保证静音档位走真实路径。
 * - M5 用真实翻译链（One AI Router 免费池 → 免费 Google 竞速兜底），不 mock。
 * - 结果以 JSON 写到 ~/workspace/one-live-intelligence/seg-trans-t1t8-results-2026-12-12.json，
 *   并在 stdout 打印逐项 PASS/FAIL 与延迟表。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  SemanticSegmentManager,
  type RecognitionEvent as M4RecognitionEvent,
  type SegmentEvent,
} from '../segmentManager.ts';
import {
  OneTranslationEngine,
  detectArabicVariant,
  type TranslationResult,
} from '../translationEngine.ts';

const REPORT_PATH = path.resolve(
  process.env.HOME ?? '~',
  'workspace/one-live-intelligence/seg-trans-t1t8-results-2026-12-12.json',
);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Check {
  name: string;
  pass: boolean;
  detail: string;
}
const checks: Check[] = [];
function check(name: string, cond: boolean, detail = ''): void {
  checks.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

interface LatencyRow {
  testCase: string;
  segmentId: string;
  ms: number;
  provider: string;
  cold: boolean;
  sourceText: string;
  targetText: string;
}
const latencies: LatencyRow[] = [];
const translations: Array<{ testCase: string; pair: string; source: string; target: string; provider: string; latencyMs: number }> = [];

let coldConsumed = false;

interface Harness {
  mgr: SemanticSegmentManager;
  engine: OneTranslationEngine;
  segEvents: SegmentEvent[];
  results: Array<{ result: TranslationResult; at: number }>;
  level2At: Map<string, number>;
  sessionId: string;
  pair: string;
}

function makeHarness(sessionId: string, src: string, tgt: string): Harness {
  const segEvents: SegmentEvent[] = [];
  const results: Array<{ result: TranslationResult; at: number }> = [];
  const level2At = new Map<string, number>();
  const engine = new OneTranslationEngine({
    onResult: (result) => {
      const at = Date.now();
      results.push({ result, at });
      const t0 = level2At.get(result.segmentId);
      if (t0 !== undefined && !latencies.some((l) => l.segmentId === result.segmentId && l.testCase === currentCase)) {
        const cold = !coldConsumed;
        coldConsumed = true;
        latencies.push({
          testCase: currentCase,
          segmentId: result.segmentId,
          ms: at - t0,
          provider: result.provider,
          cold,
          sourceText: result.sourceText,
          targetText: result.targetText,
        });
      }
      translations.push({
        testCase: currentCase,
        pair: `${src}->${tgt}`,
        source: result.sourceText,
        target: result.targetText,
        provider: result.provider,
        latencyMs: result.latencyMs,
      });
      console.log(`  [tr] ${result.segmentId} v${result.version} ${result.status} ${result.latencyMs}ms via ${result.provider}: ${JSON.stringify(result.sourceText)} => ${JSON.stringify(result.targetText)}`);
    },
  });
  engine.createSession(sessionId, src, tgt);
  const mgr = new SemanticSegmentManager(sessionId, {
    onSegmentEvent: (ev) => {
      segEvents.push(ev);
      if (ev.level === 2 && !level2At.has(ev.segmentId)) level2At.set(ev.segmentId, Date.now());
      console.log(`  [seg] ${ev.segmentId} L${ev.level} v${ev.version} ${ev.reason} p=${ev.sentenceEndProbability.toFixed(2)} silence=${ev.silenceMs}ms: ${JSON.stringify(ev.text)}`);
      if (ev.level >= 2) void engine.translateSegment(ev);
    },
  });
  return { mgr, engine, segEvents, results, level2At, sessionId, pair: `${src}->${tgt}` };
}

let currentCase = '';
let seqCounter = 0;

function feed(h: Harness, segId: string, lang: string, text: string, status: M4RecognitionEvent['status'], speaker = 'spk-a'): void {
  seqCounter += 1;
  h.mgr.handleRecognition({
    sessionId: h.sessionId,
    segmentId: segId,
    sequenceNumber: seqCounter,
    speakerId: speaker,
    sourceLanguage: lang,
    text,
    timestamp: Date.now(),
    status,
  });
}

async function waitForResult(h: Harness, segmentId: string, timeoutMs = 90000): Promise<TranslationResult | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = h.results.find((r) => r.result.segmentId === segmentId);
    if (found) return found.result;
    if (Date.now() > deadline) return null;
    await sleep(100);
  }
}

async function waitForResultVersion(
  h: Harness,
  segmentId: string,
  version: number,
  timeoutMs = 90000,
): Promise<TranslationResult | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = h.results.find((r) => r.result.segmentId === segmentId && r.result.version === version);
    if (found) return found.result;
    if (Date.now() > deadline) return null;
    await sleep(100);
  }
}

async function waitForLevel(h: Harness, segmentId: string, level: 2 | 3, timeoutMs = 15000): Promise<SegmentEvent | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = h.segEvents.find((e) => e.segmentId === segmentId && e.level === level);
    if (found) return found;
    if (Date.now() > deadline) return null;
    await sleep(50);
  }
}

function scriptCheck(target: string, text: string): boolean {
  if (target === 'zh') return !/[\u0600-\u06FF]/.test(text);
  if (target === 'ar') return !/[\u4E00-\u9FFF]/.test(text);
  if (target === 'en') return !/[\u4E00-\u9FFF\u0600-\u06FF]/.test(text);
  return true;
}

/** 去阿语变音符号（تشكيل）：模型常返回带 تشكيل 的译文， bare 正则会误判。 */
function stripArabicDiacritics(text: string): string {
  return String(text || '').replace(/[\u064B-\u0652\u0670\u0640]/g, '');
}

// ---------------------------------------------------------------------------
// T1：连续叙述前后句关联
// ---------------------------------------------------------------------------
async function t1(): Promise<void> {
  currentCase = 'T1';
  console.log('\n== T1 连续叙述前后句关联（zh->ar） ==');
  const h = makeHarness('t1', 'zh', 'ar');
  feed(h, 't1-s1', 'zh', '我昨天去了大学', 'PARTIAL');
  await sleep(1300);
  h.mgr.tick();
  const l2 = await waitForLevel(h, 't1-s1', 2);
  check('T1-1 第一句出 LEVEL 2（长静音兜底）', !!l2, l2 ? `reason=${l2.reason}` : 'no LEVEL 2');
  feed(h, 't1-s1', 'zh', '我昨天去了大学。', 'FINAL');
  const l3 = await waitForLevel(h, 't1-s1', 3);
  check('T1-2 第一句 FINAL+句号立即 LEVEL 3', !!l3, l3 ? `reason=${l3.reason}` : 'no LEVEL 3');
  const r1 = await waitForResult(h, 't1-s1');
  check('T1-3 第一句译出阿语', !!r1 && scriptCheck('ar', r1.targetText), r1 ? r1.targetText : 'no result');
  // 上下文承接：第二句翻译时，上下文窗口必须含第一段原文+译文。
  const session = h.engine.getSession('t1');
  const hint = session ? h.engine.buildContextHint(session, '我见到了我的老师。') : '';
  check('T1-4 上下文窗口含第一段原文+译文', hint.includes('我昨天去了大学') && (r1 ? hint.includes(r1.targetText) : false), hint.slice(0, 120));
  feed(h, 't1-s2', 'zh', '我见到了我的老师。', 'FINAL');
  const r2 = await waitForResult(h, 't1-s2');
  const teacherOk = !!r2 && /(معلم|أستاذ|مدرس)/.test(r2.targetText);
  check('T1-5 第二句译文含“老师”（承接大学场景）', teacherOk, r2 ? r2.targetText : 'no result');
  const stats = h.engine.getSessionStats('t1');
  check('T1-6 上下文窗口 2 段', (stats?.contextSize ?? 0) === 2, `contextSize=${stats?.contextSize}`);
  h.mgr.endSession();
  h.engine.endSession('t1');
}

// ---------------------------------------------------------------------------
// T2：阿语长句停顿不断句
// ---------------------------------------------------------------------------
async function t2(): Promise<void> {
  currentCase = 'T2';
  console.log('\n== T2 阿语长句停顿不断句（ar->zh） ==');
  const h = makeHarness('t2', 'ar', 'zh');
  const text = 'أنا أريد أن أذهب إلى الجامعة';
  feed(h, 't2-s1', 'ar', text, 'PARTIAL');
  await sleep(1250);
  h.mgr.tick();
  check('T2-1 停顿 1200ms 不出 LEVEL 2/3', !h.segEvents.some((e) => e.level >= 2), `events=${h.segEvents.filter((e) => e.level >= 2).length}`);
  await sleep(600); // 累计约 1850ms
  h.mgr.tick();
  check('T2-2 停顿 1800ms 不出 LEVEL 2/3', !h.segEvents.some((e) => e.level >= 2), `events=${h.segEvents.filter((e) => e.level >= 2).length}`);
  await sleep(300); // 累计约 2150ms（过 ar endMs=2000）
  h.mgr.tick();
  const l2 = h.segEvents.find((e) => e.level === 2);
  const l3early = h.segEvents.find((e) => e.level === 3);
  check('T2-3 停顿 2000ms+ 出 LEVEL 2（可开始翻译）', !!l2, l2 ? `reason=${l2.reason}` : 'no LEVEL 2');
  check('T2-4 阿语只凭静音不出 LEVEL 3（等标点/FINAL）', !l3early, l3early ? `unexpected L3 reason=${l3early.reason}` : 'still LEVEL 2');
  feed(h, 't2-s1', 'ar', text, 'FINAL');
  await sleep(2100);
  h.mgr.tick();
  const l3 = h.segEvents.find((e) => e.level === 3);
  check('T2-5 FINAL 后长静音出 LEVEL 3', !!l3, l3 ? `reason=${l3.reason}` : 'no LEVEL 3');
  const r1 = await waitForResult(h, 't2-s1');
  check('T2-6 阿语句子译出中文', !!r1 && scriptCheck('zh', r1.targetText) && r1.targetText.includes('大学'), r1 ? r1.targetText : 'no result');
  // 标点路径：FINAL + ؟ 立即 LEVEL 3
  feed(h, 't2-s2', 'ar', 'كيف حالك اليوم؟', 'FINAL');
  const l3b = await waitForLevel(h, 't2-s2', 3, 5000);
  check('T2-7 FINAL+؟ 立即 LEVEL 3', !!l3b, l3b ? `reason=${l3b.reason}` : 'no LEVEL 3');
  h.mgr.endSession();
  h.engine.endSession('t2');
}

// ---------------------------------------------------------------------------
// T3：六向翻译各一例
// ---------------------------------------------------------------------------
const T3_CASES: Array<{ src: string; tgt: string; text: string; mustContain: RegExp; label: string }> = [
  { src: 'zh', tgt: 'ar', text: '我昨天去了大学。', mustContain: /جامعة|كلية/, label: 'zh->ar' },
  { src: 'ar', tgt: 'zh', text: 'أريد أن أذهب إلى الجامعة غدًا.', mustContain: /大学/, label: 'ar->zh' },
  { src: 'zh', tgt: 'en', text: '今天天气很好，我们去公园散步吧。', mustContain: /park|weather/i, label: 'zh->en' },
  { src: 'en', tgt: 'zh', text: 'The library opens at nine in the morning.', mustContain: /图书馆/, label: 'en->zh' },
  { src: 'en', tgt: 'ar', text: 'My teacher lives near the university.', mustContain: /جامعة/, label: 'en->ar' },
  { src: 'ar', tgt: 'en', text: 'أنا أدرس اللغة العربية في الجامعة.', mustContain: /university|arabic/i, label: 'ar->en' },
];

async function t3(): Promise<void> {
  currentCase = 'T3';
  console.log('\n== T3 六向翻译 ==');
  for (const c of T3_CASES) {
    currentCase = `T3-${c.label}`;
    const h = makeHarness(`t3-${c.label}`, c.src, c.tgt);
    feed(h, `t3-${c.label}-s1`, c.src, c.text.replace(/[。.؟.]$/, ''), 'PARTIAL');
    feed(h, `t3-${c.label}-s1`, c.src, c.text, 'FINAL');
    const r = await waitForResult(h, `t3-${c.label}-s1`);
    const okText = !!r && r.targetText.length > 0 && scriptCheck(c.tgt, r.targetText) && c.mustContain.test(stripArabicDiacritics(r.targetText));
    check(`T3 ${c.label} 译文正确`, okText, r ? `${r.targetText} (via ${r.provider}, ${r.latencyMs}ms)` : 'no result');
    h.mgr.endSession();
    h.engine.endSession(`t3-${c.label}`);
  }
  currentCase = 'T3';
}

// ---------------------------------------------------------------------------
// T4：方言标注
// ---------------------------------------------------------------------------
async function t4(): Promise<void> {
  currentCase = 'T4';
  console.log('\n== T4 方言标注 ==');
  const jo = detectArabicVariant('بدي أروح على الجامعة هسا');
  check('T4-1 约旦句标 jordanian', jo.variant === 'jordanian', `${jo.variant} markers=${jo.markers.join(',')}`);
  const lev = detectArabicVariant('هلأ بدي روح على الجامعة');
  check('T4-2 黎凡特句标 levantine', lev.variant === 'levantine', `${lev.variant} markers=${lev.markers.join(',')}`);
  const msa = detectArabicVariant('أريد أن أذهب إلى الجامعة غدًا');
  check('T4-3 标准语句标 msa', msa.variant === 'msa', `${msa.variant} markers=${msa.markers.join(',')}`);
  const unk = detectArabicVariant('السلام عليكم');
  check('T4-4 标记不足返回 unknown（不猜）', unk.variant === 'unknown', unk.variant);
  // 方言不强行改写：约旦句直译中文，默认 normalizeDialect=false。
  const h = makeHarness('t4', 'ar', 'zh');
  const engineAny = h.engine as unknown as { options: { normalizeDialect: boolean } };
  check('T4-5 默认 normalizeDialect=false', engineAny.options.normalizeDialect === false, String(engineAny.options.normalizeDialect));
  feed(h, 't4-s1', 'ar', 'بدي أروح على الجامعة هسا', 'PARTIAL');
  await sleep(2100);
  h.mgr.tick();
  const l2 = await waitForLevel(h, 't4-s1', 2);
  check('T4-6 约旦句出 LEVEL 2（可翻）', !!l2, l2 ? `reason=${l2.reason}` : 'no LEVEL 2');
  const r = await waitForResult(h, 't4-s1');
  const okText = !!r && r.targetText.includes('大学') && /现在|想|要/.test(r.targetText);
  check('T4-7 约旦句按原意直译中文（不先改 MSA）', okText, r ? `${r.targetText} variant=${r.arabicVariant?.variant}` : 'no result');
  check('T4-8 翻译结果附带变体标注 jordanian', r?.arabicVariant?.variant === 'jordanian', r?.arabicVariant?.variant ?? 'none');
  h.mgr.endSession();
  h.engine.endSession('t4');
}

// ---------------------------------------------------------------------------
// T5：受控修正
// ---------------------------------------------------------------------------
async function t5(): Promise<void> {
  currentCase = 'T5';
  console.log('\n== T5 受控修正（zh->ar） ==');
  const h = makeHarness('t5', 'zh', 'ar');
  feed(h, 't5-s1', 'zh', '我明天去大学', 'PARTIAL');
  await sleep(1300);
  h.mgr.tick();
  await waitForLevel(h, 't5-s1', 2);
  // 在 LEVEL 2 翻译进行中/完成后发 CORRECTION 改文本。
  feed(h, 't5-s1', 'zh', '我明天去图书馆', 'CORRECTION');
  await sleep(200);
  const revision = h.segEvents.find((e) => e.reason === 'correction' && e.level === 2);
  check('T5-1 CORRECTION 发 LEVEL 2 修订版', !!revision && revision.text === '我明天去图书馆', revision ? `v${revision.version} ${revision.text}` : 'no revision');
  const versions = h.segEvents.filter((e) => e.segmentId === 't5-s1').map((e) => e.version);
  check('T5-2 同段 version 单调递增', versions.every((v, i) => i === 0 || v >= versions[i - 1]), versions.join(','));
  // 等修正版（v2）的译文出来再断言：旧版 v1 译文可能先到，不能拿它当最终结果。
  const r = await waitForResultVersion(h, 't5-s1', 2, 90000);
  const finalResults = h.results.filter((x) => x.result.segmentId === 't5-s1');
  const last = finalResults[finalResults.length - 1]?.result;
  check('T5-3 最终译文反映修正后文本（含图书馆）', !!r && /مكتبة/.test(r.targetText), r ? `${r.targetText} (v${r.version})` : 'no v2 result');
  const staleAfter = finalResults.some(
    (x, i) => i < finalResults.length - 1 && x.result.sourceText === '我明天去大学' && x.result.version >= (last?.version ?? 99),
  );
  check('T5-4 无旧版本译文在修正版之后乱序到达', !staleAfter, `${finalResults.length} results`);
  h.mgr.endSession();
  h.engine.endSession('t5');
}

// ---------------------------------------------------------------------------
// T6：乱序与重复
// ---------------------------------------------------------------------------
async function t6(): Promise<void> {
  currentCase = 'T6';
  console.log('\n== T6 乱序与重复 ==');
  const h = makeHarness('t6', 'zh', 'ar');
  feed(h, 't6-s1', 'zh', '你好', 'PARTIAL');
  const before = h.segEvents.length;
  const currentText = h.mgr.getCurrentSegment()?.text;
  // sequenceNumber 回退：手工构造一个回退事件（seq 比当前小）。
  seqCounter += 0; // 不递增计数器，下面直接用已用过的 seq
  h.mgr.handleRecognition({
    sessionId: 't6',
    segmentId: 't6-s1',
    sequenceNumber: seqCounter - 1,
    speakerId: 'spk-a',
    sourceLanguage: 'zh',
    text: '你好，今天',
    timestamp: Date.now(),
    status: 'PARTIAL',
  });
  check('T6-1 sequenceNumber 回退事件被丢弃', h.segEvents.length === before && h.mgr.getCurrentSegment()?.text === currentText, `events ${before}->${h.segEvents.length}`);
  // 正常走完并翻译，再重复发同一 LEVEL 2 事件 → 缓存晋升，不调模型。
  feed(h, 't6-s1', 'zh', '你好，今天怎么样？', 'PARTIAL');
  await sleep(1300);
  h.mgr.tick();
  const l2 = await waitForLevel(h, 't6-s1', 2);
  check('T6-2 正常出 LEVEL 2', !!l2, l2 ? `reason=${l2.reason}` : 'no LEVEL 2');
  const r1 = await waitForResult(h, 't6-s1');
  check('T6-3 首次翻译完成', !!r1, r1 ? r1.targetText : 'no result');
  const statsBefore = h.engine.getSessionStats('t6');
  const l2ev = h.segEvents.find((e) => e.segmentId === 't6-s1' && e.level === 2);
  if (l2ev) {
    const dup = await h.engine.translateSegment(l2ev);
    const statsAfter = h.engine.getSessionStats('t6');
    check('T6-4 重复 LEVEL 2 走 cache-promotion（latencyMs=0）', dup?.provider === 'cache-promotion' && dup?.latencyMs === 0, dup ? `${dup.provider} ${dup.latencyMs}ms` : 'null');
    check(
      'T6-5 重复事件不新增 Router 调用',
      (statsAfter?.routerCalls ?? -1) === (statsBefore?.routerCalls ?? -2),
      `routerCalls ${statsBefore?.routerCalls}->${statsAfter?.routerCalls}`,
    );
    check('T6-6 缓存晋升计数 +1', (statsAfter?.cachePromotions ?? 0) === (statsBefore?.cachePromotions ?? 0) + 1, `promotions ${statsBefore?.cachePromotions}->${statsAfter?.cachePromotions}`);
  } else {
    check('T6-4 重复 LEVEL 2 走 cache-promotion', false, 'no LEVEL 2 event to replay');
    check('T6-5 重复事件不新增 Router 调用', false, 'no LEVEL 2 event to replay');
    check('T6-6 缓存晋升计数 +1', false, 'no LEVEL 2 event to replay');
  }
  h.mgr.endSession();
  h.engine.endSession('t6');
}

// ---------------------------------------------------------------------------
// T7：首翻延迟汇总（T8 评分见报告正文，译文见下方 JSON）
// ---------------------------------------------------------------------------
function t7summary(): void {
  console.log('\n== T7 首翻延迟汇总（LEVEL 2 到达 → 首条译文） ==');
  const real = latencies.filter((l) => l.provider !== 'cache-promotion');
  const sorted = [...real].map((l) => l.ms).sort((a, b) => a - b);
  const p50 = sorted.length ? sorted[Math.floor(sorted.length / 2)] : -1;
  const max = sorted.length ? sorted[sorted.length - 1] : -1;
  for (const l of real) {
    console.log(`  ${l.testCase} ${l.segmentId}: ${l.ms}ms via ${l.provider}${l.cold ? ' (COLD first call)' : ''} — ${JSON.stringify(l.sourceText)} => ${JSON.stringify(l.targetText)}`);
  }
  console.log(`  n=${real.length} P50=${p50}ms max=${max}ms（规格目标 P50 ≤ 2500ms）`);
  check('T7-1 首翻延迟 P50 ≤ 2500ms（规格第十五部分验收目标）', p50 >= 0 && p50 <= 2500, `P50=${p50}ms n=${real.length}`);
  check('T7-2 全部首翻均有结果返回（无丢失）', real.length >= 10, `n=${real.length}`);
}

async function main(): Promise<void> {
  const started = Date.now();
  await t1();
  await t2();
  await t3();
  await t4();
  await t5();
  await t6();
  t7summary();
  const failed = checks.filter((c) => !c.pass);
  const report = {
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    checks,
    passed: checks.length - failed.length,
    failed: failed.length,
    latencies,
    translations,
    t8Note: 'T8 译文质量人工评分见测试报告正文（translations 数组为评分依据）。',
  };
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`\n==== 汇总：${checks.length - failed.length}/${checks.length} 通过，${failed.length} 失败，用时 ${((Date.now() - started) / 1000).toFixed(1)}s ====`);
  console.log(`报告已写：${REPORT_PATH}`);
  if (failed.length > 0) {
    console.log('失败项：');
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
    process.exit(1);
  }
}

main().catch((error: unknown) => {
  console.error('测试运行异常：', error);
  process.exit(1);
});
