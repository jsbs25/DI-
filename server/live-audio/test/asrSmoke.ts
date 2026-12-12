/**
 * ONE LIVE INTELLIGENCE — Milestone 3 端到端 smoke（TS 路由器 → Python sidecar）。
 *
 * 运行（1 核模拟）：
 *   taskset -c 0 node_modules/.bin/tsx server/live-audio/test/asrSmoke.ts
 * 环境变量（不设则用测试素材默认路径）：
 *   PYTHON_BIN, SHERPA_MODEL_DIR, VAD_MODEL
 *
 * 断言：
 * 1. 中文会话走流式主路：出 PARTIAL，且 FINAL 存在；同一 segment 内
 *    FINAL 之后不再出现 PARTIAL（账本在路由器层强制执行）。
 * 2. 阿语会话走整句路：endSegment 后出 FINAL，sourceLanguage 为 ar。
 * 3. 识别事件绝不带 confidence（模型不提供，不虚构）。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import assert from 'node:assert/strict';
import { Pcm16Resampler } from '../audioEngine.ts';
import { createDefaultRouter } from '../asr/index.ts';
import type { RecognitionEvent } from '../asr/types.ts';

const TEST_TMP = path.resolve(process.env.HOME ?? '~', 'workspace/one-live-intelligence/test-tmp');
const PYTHON_BIN = process.env.PYTHON_BIN ?? path.join(TEST_TMP, 'venv/bin/python');
const SHERPA_MODEL_DIR =
  process.env.SHERPA_MODEL_DIR ??
  path.join(TEST_TMP, 'models/sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16');
const VAD_MODEL = process.env.VAD_MODEL ?? path.join(TEST_TMP, 'models/silero_vad.onnx');

/** 最小 WAV 解析：PCM16、任意声道（取 ch0）、任意采样率。 */
function readWav(file: string): { samples: Int16Array; sampleRate: number } {
  const buf = fs.readFileSync(file);
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF', `${file}: not RIFF`);
  let offset = 12;
  let channels = 1;
  let sampleRate = 16000;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataLen = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'fmt ') {
      const audioFormat = buf.readUInt16LE(offset + 8);
      assert.equal(audioFormat, 1, `${file}: only PCM supported`);
      channels = buf.readUInt16LE(offset + 10);
      sampleRate = buf.readUInt32LE(offset + 12);
      bitsPerSample = buf.readUInt16LE(offset + 22);
      assert.equal(bitsPerSample, 16, `${file}: only 16-bit supported`);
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
  for (let i = 0; i < frames; i++) {
    samples[i] = buf.readInt16LE(dataStart + i * channels * 2);
  }
  return { samples, sampleRate };
}

function to16k(samples: Int16Array, sampleRate: number): Int16Array {
  if (sampleRate === 16000) return samples;
  return new Pcm16Resampler(sampleRate).process(samples);
}

async function main(): Promise<void> {
  const router = createDefaultRouter({ pythonBin: PYTHON_BIN, sherpaModelDir: SHERPA_MODEL_DIR, vadModel: VAD_MODEL });
  const errors: Error[] = [];
  router.onError((error) => errors.push(error));
  const seen: Array<RecognitionEvent & { atMs: number }> = [];
  router.onEvent((event) => {
    seen.push({ ...event, atMs: Date.now() });
    console.log(`[${event.provider}] ${event.status} ${event.segmentId} #${event.sequenceNumber} lang=${event.sourceLanguage}: ${event.text}`);
  });

  // --- 会话 1：中文（流式主路），0.wav 中英课堂实录 ---
  const zh = readWav(path.join(SHERPA_MODEL_DIR, 'test_wavs/0.wav'));
  const zh16k = to16k(zh.samples, zh.sampleRate);
  const zhStart = Date.now();
  let firstPartialMs: number | null = null;
  const zhMark = router.onEvent((event) => {
    if (event.sessionId === 'smoke-zh' && event.status === 'PARTIAL' && firstPartialMs === null) {
      firstPartialMs = Date.now() - zhStart;
    }
  });
  await router.startSession({ sessionId: 'smoke-zh', sourceLanguage: 'zh' });
  for (let i = 0; i < zh16k.length; i += 320) {
    await router.pushAudio('smoke-zh', zh16k.slice(i, i + 320));
  }
  await router.endSegment('smoke-zh');
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await router.endSession('smoke-zh');
  zhMark();
  const zhEvents = seen.filter((e) => e.sessionId === 'smoke-zh');
  const zhFinals = zhEvents.filter((e) => e.status === 'FINAL');
  assert.ok(zhEvents.some((e) => e.status === 'PARTIAL'), 'zh: expected at least one PARTIAL');
  assert.ok(zhFinals.length >= 1, 'zh: expected at least one FINAL');
  assert.ok(zhEvents.every((e) => e.confidence === undefined), 'zh: confidence must not be fabricated');
  // 同一 segment 内 FINAL 之后不得再有 PARTIAL（账本规则的端到端验证）。
  const finalizedAt = new Map<string, number>();
  for (const e of zhEvents) {
    if (e.status === 'FINAL') finalizedAt.set(e.segmentId, e.sequenceNumber);
    if (e.status === 'PARTIAL' && finalizedAt.has(e.segmentId)) {
      assert.fail(`zh: PARTIAL after FINAL for ${e.segmentId}`);
    }
  }
  console.log(`zh: ${zhEvents.length} events, ${zhFinals.length} finals, first partial ${firstPartialMs}ms, audio ${(zh16k.length / 16000).toFixed(2)}s`);

  // --- 会话 2：阿语（整句路），tts_ar.wav（Piper ar_JO-kareem 合成音） ---
  const ar = readWav(path.join(TEST_TMP, 'tts_ar.wav'));
  const ar16k = to16k(ar.samples, ar.sampleRate);
  const arStart = Date.now();
  await router.startSession({ sessionId: 'smoke-ar', sourceLanguage: 'ar' });
  for (let i = 0; i < ar16k.length; i += 320) {
    await router.pushAudio('smoke-ar', ar16k.slice(i, i + 320));
  }
  await router.endSegment('smoke-ar');
  await router.endSession('smoke-ar');
  const arEvents = seen.filter((e) => e.sessionId === 'smoke-ar');
  const arFinals = arEvents.filter((e) => e.status === 'FINAL');
  assert.ok(arFinals.length >= 1, 'ar: expected at least one FINAL');
  assert.ok(arEvents.every((e) => e.status === 'FINAL'), 'ar: non-streaming must emit FINAL only');
  assert.ok(arFinals.every((e) => e.sourceLanguage === 'ar'), 'ar: sourceLanguage must be ar');
  assert.ok(arEvents.every((e) => e.confidence === undefined), 'ar: confidence must not be fabricated');
  console.log(`ar: ${arEvents.length} events in ${Date.now() - arStart}ms, text=${JSON.stringify(arFinals.map((e) => e.text).join(' '))}`);

  const stats = router.getStats();
  console.log(`router stats: accepted=${stats.eventsAccepted} rejected=${stats.eventsRejected} ${JSON.stringify(stats.rejectedByReason)}`);
  assert.equal(stats.eventsRejected, 0, `expected no rejected events, got ${JSON.stringify(stats.rejectedByReason)}`);
  await router.close();
  if (errors.length > 0) {
    console.log(`provider errors (${errors.length}):`);
    for (const error of errors) console.log(`  - ${error.message}`);
  }
  console.log('ASR smoke passed.');
}

main().catch((error: unknown) => {
  console.error('ASR smoke FAILED:', error);
  process.exit(1);
});
