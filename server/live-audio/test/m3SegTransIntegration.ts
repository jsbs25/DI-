/**
 * ONE LIVE INTELLIGENCE — M3 真实事件流 × M4/M5 联调。
 *
 * 运行（1 核模拟，与 M3 smoke 同口径）：
 *   taskset -c 0 node_modules/.bin/tsx server/live-audio/test/m3SegTransIntegration.ts
 * 环境变量（不设则用测试素材默认路径）：
 *   PYTHON_BIN, SHERPA_MODEL_DIR, VAD_MODEL
 *
 * 链路：真实 wav → M3 AsrRouter（Sherpa 流式 zh-en / faster-whisper 阿语整句）
 *   → M4 SemanticSegmentManager（M3 事件直喂，无适配器；F2 修复后类型直通）
 *   → M5 OneTranslationEngine（真实 Router + 免费兜底）。
 * 宿主每 150ms 调一次 mgr.tick()（模拟真实集成层的驱动节拍）。
 *
 * 断言：
 *   I1 同 segmentId 内 SegmentEvent.version 非递减，且 version 递增 ⟺ 文本变化
 *      （LEVEL 晋升不改文本时 version 不变，如 L1 v5 → L3 v5）；
 *   I2 每条 TranslationResult 都有同 segmentId + 同 version + 同 sequenceNumber 的 SegmentEvent；
 *   I3 同会话内 TranslationResult 到达顺序的 sequenceNumber 非递减；
 *   I4 无译文指向 M4 未发出过的 segmentId；
 *   I5 每会话至少 1 个 LEVEL 3 与 1 条译文；
 *   I6 zh 会话走流式（见过 PARTIAL），ar 会话只出 FINAL（整句路）；
 *   I7 M3 账本零拒绝（FINAL 后无 PARTIAL 覆盖）；
 *   I8 译文 version 与其 SegmentEvent.version 一致（无错版）。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import assert from 'node:assert/strict';
import { Pcm16Resampler } from '../audioEngine.ts';
import { createDefaultRouter } from '../asr/index.ts';
import type { RecognitionEvent as M3RecognitionEvent } from '../asr/types.ts';
import { SemanticSegmentManager, type SegmentEvent } from '../segmentManager.ts';
import { OneTranslationEngine, type TranslationResult } from '../translationEngine.ts';

const TEST_TMP = path.resolve(process.env.HOME ?? '~', 'workspace/one-live-intelligence/test-tmp');
const PYTHON_BIN = process.env.PYTHON_BIN ?? path.join(TEST_TMP, 'venv/bin/python');
const SHERPA_MODEL_DIR =
  process.env.SHERPA_MODEL_DIR ??
  path.join(TEST_TMP, 'models/sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16');
const VAD_MODEL = process.env.VAD_MODEL ?? path.join(TEST_TMP, 'models/silero_vad.onnx');
const REPORT_PATH = path.resolve(
  process.env.HOME ?? '~',
  'workspace/one-live-intelligence/m3-seg-trans-integration-2026-12-12.json',
);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 最小 WAV 解析：PCM16、任意声道（取 ch0）、任意采样率（同 asrSmoke.ts）。 */
function readWav(file: string): { samples: Int16Array; sampleRate: number } {
  const buf = fs.readFileSync(file);
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF', `${file}: not RIFF`);
  let offset = 12;
  let channels = 1;
  let sampleRate = 16000;
  let dataStart = -1;
  let dataLen = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'fmt ') {
      assert.equal(buf.readUInt16LE(offset + 8), 1, `${file}: only PCM supported`);
      channels = buf.readUInt16LE(offset + 10);
      sampleRate = buf.readUInt32LE(offset + 12);
      assert.equal(buf.readUInt16LE(offset + 22), 16, `${file}: only 16-bit supported`);
    } else if (id === 'data') {
      dataStart = offset + 8;
      dataLen = size;
      break;
    }
    offset += 8 + size + (size % 2);
  }
  assert.ok(dataStart > 0, `${file}: no data chunk`);
  const frames = Math.floor(dataLen / 2 / channels);
  const samples = new Int16Array(frames);
  for (let i = 0; i < frames; i++) samples[i] = buf.readInt16LE(dataStart + i * channels * 2);
  return { samples, sampleRate };
}

function to16k(samples: Int16Array, sampleRate: number): Int16Array {
  if (sampleRate === 16000) return samples;
  return new Pcm16Resampler(sampleRate).process(samples);
}

interface SessionTrace {
  sessionId: string;
  pair: string;
  m3Events: Array<M3RecognitionEvent & { atMs: number }>;
  segEvents: Array<SegmentEvent & { atMs: number }>;
  results: Array<{ result: TranslationResult; atMs: number }>;
  level2At: Map<string, number>;
  finalAt: Map<string, number>;
  level3At: Map<string, number>;
}

async function main(): Promise<void> {
  const started = Date.now();
  const router = createDefaultRouter({ pythonBin: PYTHON_BIN, sherpaModelDir: SHERPA_MODEL_DIR, vadModel: VAD_MODEL });
  const errors: Error[] = [];
  router.onError((error) => errors.push(error));
  const traces = new Map<string, SessionTrace>();
  const managers = new Map<string, SemanticSegmentManager>();
  const engines = new Map<string, OneTranslationEngine>();

  function traceFor(sessionId: string, pair: string): SessionTrace {
    let t = traces.get(sessionId);
    if (t) return t;
    const [src, tgt] = pair.split('->');
    const engine = new OneTranslationEngine({
      onResult: (result) => {
        const tr = traces.get(sessionId);
        if (tr) tr.results.push({ result, atMs: Date.now() });
        console.log(`  [tr:${sessionId}] ${result.segmentId} v${result.version} ${result.status} ${result.latencyMs}ms via ${result.provider}: ${JSON.stringify(result.sourceText)} => ${JSON.stringify(result.targetText)}`);
      },
    });
    engine.createSession(sessionId, src, tgt);
    engines.set(sessionId, engine);
    const mgr = new SemanticSegmentManager(sessionId, {
      onSegmentEvent: (ev) => {
        const tr = traces.get(sessionId);
        if (!tr) return;
        tr.segEvents.push({ ...ev, atMs: Date.now() });
        if (ev.level === 2 && !tr.level2At.has(ev.segmentId)) tr.level2At.set(ev.segmentId, Date.now());
        if (ev.level === 3 && !tr.level3At.has(ev.segmentId)) tr.level3At.set(ev.segmentId, Date.now());
        console.log(`  [seg:${sessionId}] ${ev.segmentId} L${ev.level} v${ev.version} ${ev.reason}: ${JSON.stringify(ev.text)}`);
        if (ev.level >= 2) void engine.translateSegment(ev);
      },
    });
    managers.set(sessionId, mgr);
    t = { sessionId, pair, m3Events: [], segEvents: [], results: [], level2At: new Map(), finalAt: new Map(), level3At: new Map() };
    traces.set(sessionId, t);
    return t;
  }

  // M3 事件直喂 M4（无适配器；F2 修复后 M3 的可选 speakerId 与 M4 类型直通）。
  router.onEvent((event) => {
    const tr = traces.get(event.sessionId);
    if (!tr) return;
    tr.m3Events.push({ ...event, atMs: Date.now() });
    if (event.status === 'FINAL' && !tr.finalAt.has(event.segmentId)) tr.finalAt.set(event.segmentId, Date.now());
    console.log(`  [m3:${event.sessionId}] ${event.provider} ${event.status} ${event.segmentId} #${event.sequenceNumber}: ${JSON.stringify(event.text)}`);
    managers.get(event.sessionId)?.handleRecognition(event);
  });

  // 宿主 tick 节拍：每 150ms 推一次（真实集成层的驱动方式）。
  const ticker = setInterval(() => {
    for (const mgr of managers.values()) mgr.tick();
  }, 150);

  // --- 会话 1：中文 0.wav（流式主路），zh -> ar ---
  traceFor('int-zh', 'zh->ar');
  const zh = readWav(path.join(SHERPA_MODEL_DIR, 'test_wavs/0.wav'));
  const zh16k = to16k(zh.samples, zh.sampleRate);
  await router.startSession({ sessionId: 'int-zh', sourceLanguage: 'zh' });
  for (let i = 0; i < zh16k.length; i += 320) {
    await router.pushAudio('int-zh', zh16k.slice(i, i + 320));
  }
  await router.endSegment('int-zh');
  await sleep(2500);
  managers.get('int-zh')?.endSession();
  await router.endSession('int-zh');

  // --- 会话 2：阿语 tts_ar.wav（整句路），ar -> zh ---
  traceFor('int-ar', 'ar->zh');
  const ar = readWav(path.join(TEST_TMP, 'tts_ar.wav'));
  const ar16k = to16k(ar.samples, ar.sampleRate);
  await router.startSession({ sessionId: 'int-ar', sourceLanguage: 'ar' });
  for (let i = 0; i < ar16k.length; i += 320) {
    await router.pushAudio('int-ar', ar16k.slice(i, i + 320));
  }
  await router.endSegment('int-ar');
  await sleep(2500);
  managers.get('int-ar')?.endSession();
  await router.endSession('int-ar');

  // 等待在途翻译落定（冷 Router 15s 中止 + 兜底约 3s，留足余量）。
  const waitDeadline = Date.now() + 90000;
  while (Date.now() < waitDeadline) {
    const pending = [...traces.values()].some((tr) => {
      const want = tr.segEvents.filter((e) => e.level >= 2).map((e) => `${e.segmentId}@v${e.version}`);
      const got = new Set(tr.results.map((r) => `${r.result.segmentId}@v${r.result.version}`));
      return want.some((w) => !got.has(w));
    });
    if (!pending) break;
    await sleep(200);
  }
  clearInterval(ticker);
  await router.close();

  // --- 断言 ---
  const failures: string[] = [];
  const check = (name: string, cond: boolean, detail = '') => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
    if (!cond) failures.push(`${name}: ${detail}`);
  };

  for (const tr of traces.values()) {
    // I1：同 segmentId 内 version 非递减，且 version 递增 ⟺ 文本变化
    // （设计语义：version 是文本修订号，LEVEL 晋升不改文本时 version 不变；
    //  严格递增的旧断言是错的——L1 v5 → L3 v5 是同文本晋升，不是重复修订）。
    const lastSeen = new Map<string, { version: number; text: string }>();
    let versionOk = true;
    let versionDetail = '';
    for (const e of tr.segEvents) {
      const prev = lastSeen.get(e.segmentId);
      if (prev) {
        if (e.version < prev.version) {
          versionOk = false;
          versionDetail = `${e.segmentId} version 回退 ${prev.version}->${e.version}`;
        }
        if (e.text !== prev.text && e.version <= prev.version) {
          versionOk = false;
          versionDetail = `${e.segmentId} 文本变了但 version 未增 (${prev.version}->${e.version})`;
        }
        if (e.text === prev.text && e.version !== prev.version) {
          versionOk = false;
          versionDetail = `${e.segmentId} 文本未变但 version 变了 (${prev.version}->${e.version})`;
        }
      }
      lastSeen.set(e.segmentId, { version: e.version, text: e.text });
    }
    check(`I1 [${tr.sessionId}] version 非递减且递增⟺文本变化`, versionOk, versionDetail || `${tr.segEvents.length} events`);

    // I2/I4/I8：每条译文都有同 segmentId + version + sequenceNumber 的 SegmentEvent。
    const segKey = new Set(tr.segEvents.map((e) => `${e.segmentId}@v${e.version}#${e.sequenceNumber}`));
    const segIds = new Set(tr.segEvents.map((e) => e.segmentId));
    let matchOk = true;
    let unknownSeg = false;
    for (const { result } of tr.results) {
      if (!segKey.has(`${result.segmentId}@v${result.version}#${result.sequenceNumber}`)) matchOk = false;
      if (!segIds.has(result.segmentId)) unknownSeg = true;
    }
    check(`I2 [${tr.sessionId}] 译文 version/sequenceNumber 与 SegmentEvent 一致`, matchOk, `${tr.results.length} results`);
    check(`I4 [${tr.sessionId}] 无译文指向未知 segmentId`, !unknownSeg, '');

    // I3：同会话译文到达顺序 sequenceNumber 非递减。
    const seqs = tr.results.map((r) => r.result.sequenceNumber);
    check(`I3 [${tr.sessionId}] 译文到达顺序 sequenceNumber 非递减`, seqs.every((s, i) => i === 0 || s >= seqs[i - 1]), seqs.join(','));

    // I5：至少 1 个 LEVEL 3 与 1 条译文。
    const l3Count = tr.segEvents.filter((e) => e.level === 3).length;
    check(`I5 [${tr.sessionId}] ≥1 LEVEL 3 且 ≥1 译文`, l3Count >= 1 && tr.results.length >= 1, `L3=${l3Count} results=${tr.results.length}`);

    // I6：路况。
    const partials = tr.m3Events.filter((e) => e.status === 'PARTIAL').length;
    const finals = tr.m3Events.filter((e) => e.status === 'FINAL').length;
    if (tr.sessionId === 'int-zh') {
      check('I6 [int-zh] 流式路见过 PARTIAL', partials >= 1, `PARTIAL=${partials} FINAL=${finals}`);
    } else {
      check('I6 [int-ar] 整句路只出 FINAL', partials === 0 && finals >= 1, `PARTIAL=${partials} FINAL=${finals}`);
    }

    // 延迟表：M3 FINAL → LEVEL 3；LEVEL 2 → 首译文。
    for (const [segId, t0] of tr.finalAt) {
      const t1 = tr.level3At.get(segId);
      if (t1 !== undefined) console.log(`  [lat:${tr.sessionId}] ${segId} M3 FINAL -> LEVEL 3: ${t1 - t0}ms`);
    }
    for (const [segId, t0] of tr.level2At) {
      const first = tr.results.find((r) => r.result.segmentId === segId);
      if (first) console.log(`  [lat:${tr.sessionId}] ${segId} LEVEL 2 -> 首译文: ${first.atMs - t0}ms via ${first.result.provider}`);
    }
    console.log(`  [sum:${tr.sessionId}] M3=${tr.m3Events.length} SEG=${tr.segEvents.length} (L1=${tr.segEvents.filter((e) => e.level === 1).length} L2=${tr.segEvents.filter((e) => e.level === 2).length} L3=${tr.segEvents.filter((e) => e.level === 3).length}) TR=${tr.results.length}`);
  }

  const stats = router.getStats();
  check('I7 M3 账本零拒绝', stats.eventsRejected === 0, `accepted=${stats.eventsAccepted} rejected=${stats.eventsRejected} ${JSON.stringify(stats.rejectedByReason)}`);
  if (errors.length > 0) {
    console.log(`provider errors (${errors.length}):`);
    for (const error of errors) console.log(`  - ${error.message}`);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    failures,
    routerStats: stats,
    sessions: [...traces.values()].map((tr) => ({
      sessionId: tr.sessionId,
      pair: tr.pair,
      m3Events: tr.m3Events.length,
      segEvents: tr.segEvents.length,
      level3: tr.segEvents.filter((e) => e.level === 3).length,
      results: tr.results.map((r) => ({
        segmentId: r.result.segmentId,
        version: r.result.version,
        sequenceNumber: r.result.sequenceNumber,
        status: r.result.status,
        provider: r.result.provider,
        latencyMs: r.result.latencyMs,
        sourceText: r.result.sourceText,
        targetText: r.result.targetText,
      })),
      segEventLog: tr.segEvents.map((e) => ({ segmentId: e.segmentId, level: e.level, version: e.version, seq: e.sequenceNumber, reason: e.reason, text: e.text })),
    })),
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`\n==== 联调：${failures.length === 0 ? '全部通过' : `${failures.length} 项失败`}，用时 ${((Date.now() - started) / 1000).toFixed(1)}s ====`);
  console.log(`报告已写：${REPORT_PATH}`);
  if (failures.length > 0) {
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

main().catch((error: unknown) => {
  console.error('联调运行异常：', error);
  process.exit(1);
});
