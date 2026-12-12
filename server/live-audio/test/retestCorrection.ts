/**
 * CORRECTION 补跳词同集前后量测 + R2 真实语音端到端。
 *
 * 真实链路：createDefaultRouter（Sherpa 流式 + faster-whisper
 * CORRECTION 复核 + 阿语整句路），100ms 分块实时配速喂 benchmark
 * testset（合成语音）+ 0.wav（模型自带真实课堂录音，中英混说）。
 * 前 = FINAL 拼接；后 = FINAL 被 CORRECTION 修订后的拼接。
 * 归一化与 retestE1E2.py 逐字一致（zh CER 去标点空格；en/ar WER）。
 *
 * 用法（模型在 test-tmp，见 e1e2 报告）：
 *   ONE_LIVE_PYTHON_BIN=~/workspace/one-live-intelligence/test-tmp/venv/bin/python \
 *   node_modules/.bin/tsx server/live-audio/test/retestCorrection.ts [outJson]
 * 环境变量：ONE_LIVE_ASR_MODEL_DIR / ONE_LIVE_VAD_MODEL 可覆盖模型路径。
 * 诚实边界：testset 是合成 TTS + 一段真实录音；真人真机未测。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDefaultRouter } from '../asr/index.ts';
import type { RecognitionEvent } from '../asr/types.ts';

const HOME = os.homedir();
const TEST_TMP = path.join(HOME, 'workspace/one-live-intelligence/test-tmp');
const MODEL_DIR =
  process.env.ONE_LIVE_ASR_MODEL_DIR ??
  path.join(TEST_TMP, 'models/sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16');
const VAD_MODEL = process.env.ONE_LIVE_VAD_MODEL ?? path.join(TEST_TMP, 'models/silero_vad.onnx');
const PYTHON = process.env.ONE_LIVE_PYTHON_BIN ?? path.join(TEST_TMP, 'venv/bin/python');
const TESTSET_DIR = path.join(HOME, 'workspace/one-live-intelligence/benchmark/testset');
const OUT = process.argv[2] ?? '';

function readWavPcm16(file: string): Int16Array {
  const buf = fs.readFileSync(file);
  // 最小 WAV 解析：找 data chunk（testset 为 PCM16 mono 16kHz）。
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'data') {
      const bytes = buf.subarray(offset + 8, offset + 8 + size);
      return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 2));
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error(`no data chunk in ${file}`);
}

const CJK_PUNCT = '，。、；：？！·…—「」『』（）《》〈〉“”‘’～';
const ASCII_PUNCT = '.,;:?!"\'()[]{}<>/-_—–…';
const normZh = (s: string) =>
  [...s].filter((ch) => !/\s/.test(ch) && !CJK_PUNCT.includes(ch) && !ASCII_PUNCT.includes(ch)).join('');
const normEnWords = (s: string) =>
  s.toLowerCase().replace(new RegExp(`[${ASCII_PUNCT.replace(/[\\\]^-]/g, '\\$&')}]`, 'g'), ' ').split(/\s+/).filter(Boolean);
const normArWords = (s: string) =>
  s
    .replace(/[ً-ْٰـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/[،؟.,;:?!"'()[\]{}]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

function levenshtein<T>(a: T[], b: T[]): number {
  if (a.length < b.length) [a, b] = [b, a];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    prev = cur;
  }
  return prev[b.length];
}

function score(lang: string, ref: string, hyp: string): { metric: string; value: number } {
  if (lang.startsWith('zh')) {
    const r = [...normZh(ref)];
    const h = [...normZh(hyp)];
    return { metric: 'CER', value: Math.round((levenshtein(h, r) / r.length) * 10000) / 10000 };
  }
  const norm = lang === 'ar' ? normArWords : normEnWords;
  const r = norm(ref);
  const h = norm(hyp);
  return { metric: 'WER', value: Math.round((levenshtein(h, r) / r.length) * 10000) / 10000 };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface ItemResult {
  id: string;
  lang: string;
  metric: string;
  before: number;
  after: number;
  finals: string[];
  corrections: Array<{ segmentId: string; from: string; to: string; latencyMs: number }>;
  firstFinalMs: number | null;
  audioS: number;
}

async function runItem(
  router: ReturnType<typeof createDefaultRouter>,
  id: string,
  wav: string,
  lang: string,
  ref: string,
): Promise<ItemResult> {
  const pcm = readWavPcm16(wav);
  const sessionId = `retest-${id}`;
  const finals = new Map<string, string>();
  const finalOrder: string[] = [];
  const corrected = new Map<string, string>();
  const corrections: ItemResult['corrections'] = [];
  const finalAt = new Map<string, number>();
  let firstFinalMs: number | null = null;
  const t0 = Date.now();
  const handler = (ev: RecognitionEvent) => {
    if (ev.sessionId !== sessionId) return;
    if (ev.status === 'FINAL') {
      if (!finals.has(ev.segmentId)) finalOrder.push(ev.segmentId);
      finals.set(ev.segmentId, ev.text);
      finalAt.set(ev.segmentId, Date.now() - t0);
      if (firstFinalMs === null) firstFinalMs = Date.now() - t0;
    } else if (ev.status === 'CORRECTION') {
      corrections.push({
        segmentId: ev.segmentId,
        from: finals.get(ev.segmentId) ?? '',
        to: ev.text,
        latencyMs: Date.now() - t0 - (finalAt.get(ev.segmentId) ?? 0),
      });
      corrected.set(ev.segmentId, ev.text);
    }
  };
  router.onEvent(handler);
  await router.startSession({ sessionId, sourceLanguage: lang });
  const chunk = 1600; // 100ms
  for (let i = 0; i < pcm.length; i += chunk) {
    await router.pushAudio(sessionId, pcm.subarray(i, i + chunk));
    const target = ((i + chunk) / 16000) * 1000;
    const wait = target - (Date.now() - t0);
    if (wait > 0) await sleep(wait);
  }
  await router.endSession(sessionId);
  const beforeText = finalOrder.map((s) => finals.get(s)).join(' ');
  const afterText = finalOrder.map((s) => corrected.get(s) ?? finals.get(s)).join(' ');
  const b = score(lang, ref, beforeText);
  const a = score(lang, ref, afterText);
  console.log(
    `${id} ${b.metric} ${b.value} -> ${a.value} corrections=${corrections.length} ` +
      `firstFinal=${firstFinalMs}ms\n  before=${JSON.stringify(beforeText)}\n  after =${JSON.stringify(afterText)}`,
  );
  return {
    id,
    lang,
    metric: b.metric,
    before: b.value,
    after: a.value,
    finals: finalOrder.map((s) => finals.get(s) ?? ''),
    corrections,
    firstFinalMs,
    audioS: Math.round((pcm.length / 16000) * 100) / 100,
  };
}

async function main(): Promise<void> {
  const testset = JSON.parse(fs.readFileSync(path.join(TESTSET_DIR, 'testset.json'), 'utf8')) as {
    items: Array<{ id: string; source_lang: string; reference: string; wav: string }>;
  };
  const router = createDefaultRouter({
    pythonBin: PYTHON,
    sherpaModelDir: MODEL_DIR,
    vadModel: VAD_MODEL,
    onCorrectionDecision: (d) =>
      console.log(
        `  decision ${d.segmentId} adopt=${d.adopt} reason=${d.reason} sim=${d.similarity.toFixed(2)} redecode=${JSON.stringify(d.redecodeText)}`,
      ),
  });
  router.onError((err) => console.error('router error:', err.message));
  const results: ItemResult[] = [];
  for (const item of testset.items) {
    const lang = item.source_lang === 'zh+en' ? 'zh' : item.source_lang;
    results.push(await runItem(router, item.id, path.join(TESTSET_DIR, item.wav), lang, item.reference));
  }
  // 0.wav：真实课堂录音（中英混说），参考为 e1e2 报告推定转写。
  results.push(
    await runItem(
      router,
      '0.wav',
      path.join(MODEL_DIR, 'test_wavs/0.wav'),
      'zh',
      '昨天是 Monday，today is the day after tomorrow，是星期三',
    ),
  );
  await router.close();
  if (OUT) {
    fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
    console.log(`wrote ${OUT}`);
  }
}

void main();
