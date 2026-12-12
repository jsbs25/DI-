/**
 * 1G 内存并发复测（真实 ASR 链，非 mock）。
 *
 * 每路 = 一个真实会话（独立 Sherpa sidecar 进程 + 共享
 * faster-whisper CORRECTION/阿语 sidecar），实时配速喂
 * benchmark 音频（01 中文 + 02 英文循环），测 1/2/4/8 路。
 * RSS = Node 进程 + 全部子进程（/proc 扫描），与 1024MB 预算
 * 对比，给出 1G 下的路数上限。
 *
 * 诚实边界：本机无 cgroup/systemd 可强制限内存（systemd-run
 * 不可用），这是 RSS 记账 + 预算判定，不是 1G VPS 实测；
 * VPS 上 Node 主进程还跑网站其余部分，预算须再扣那部分。
 *
 * 用法：node_modules/.bin/tsx server/live-audio/test/benchmark/concurrency1g.ts [每档秒数] [outJson]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDefaultRouter } from '../../asr/index.ts';
import type { RecognitionEvent } from '../../asr/types.ts';

const HOME = os.homedir();
const TEST_TMP = path.join(HOME, 'workspace/one-live-intelligence/test-tmp');
const MODEL_DIR =
  process.env.ONE_LIVE_ASR_MODEL_DIR ??
  path.join(TEST_TMP, 'models/sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16');
const VAD_MODEL = process.env.ONE_LIVE_VAD_MODEL ?? path.join(TEST_TMP, 'models/silero_vad.onnx');
const PYTHON = process.env.ONE_LIVE_PYTHON_BIN ?? path.join(TEST_TMP, 'venv/bin/python');
const TESTSET_DIR = path.join(HOME, 'workspace/one-live-intelligence/benchmark/testset');
const SECONDS = Math.max(15, Number(process.argv[2] || 30));
const OUT = process.argv[3] ?? '';
const BUDGET_MB = 1024;

function readWavPcm16(file: string): Int16Array {
  const buf = fs.readFileSync(file);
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

/** Node + 全部后代进程 RSS（MB），/proc 扫描 ppid 链。 */
function totalRssMb(): { total: number; node: number; children: number; childCount: number } {
  const rss = new Map<number, number>();
  const ppid = new Map<number, number>();
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const close = stat.lastIndexOf(')');
      const fields = stat.slice(close + 2).split(' ');
      ppid.set(pid, Number(fields[1]));
      const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      const m = status.match(/^VmRSS:\s+(\d+) kB/m);
      rss.set(pid, m ? Number(m[1]) / 1024 : 0);
    } catch {
      // 进程刚退出，跳过
    }
  }
  let children = 0;
  let childCount = 0;
  for (const pid of rss.keys()) {
    let p = ppid.get(pid);
    let depth = 0;
    while (p && depth < 10) {
      if (p === process.pid) {
        children += rss.get(pid) ?? 0;
        childCount += 1;
        break;
      }
      p = ppid.get(p);
      depth += 1;
    }
  }
  const node = (rss.get(process.pid) ?? 0);
  return {
    total: Math.round((node + children) * 10) / 10,
    node: Math.round(node * 10) / 10,
    children: Math.round(children * 10) / 10,
    childCount,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runLevel(sessions: number, audio: Int16Array[]): Promise<Record<string, unknown>> {
  const router = createDefaultRouter({
    pythonBin: PYTHON,
    sherpaModelDir: MODEL_DIR,
    vadModel: VAD_MODEL,
  });
  let finals = 0;
  let corrections = 0;
  let errors = 0;
  router.onEvent((ev: RecognitionEvent) => {
    if (ev.status === 'FINAL') finals += 1;
    if (ev.status === 'CORRECTION') corrections += 1;
  });
  router.onError(() => {
    errors += 1;
  });
  const ids: string[] = [];
  for (let i = 0; i < sessions; i++) {
    const id = `conc1g-${sessions}-${i}`;
    ids.push(id);
    await router.startSession({ sessionId: id, sourceLanguage: i % 2 === 0 ? 'zh' : 'en' });
  }
  let peak = totalRssMb();
  const sampler = setInterval(() => {
    const now = totalRssMb();
    if (now.total > peak.total) peak = now;
  }, 500);
  const t0 = Date.now();
  const feeders = ids.map(async (id, idx) => {
    const pcm = audio[idx % audio.length];
    let pos = 0;
    while (Date.now() - t0 < SECONDS * 1000) {
      const chunk = pcm.subarray(pos, pos + 1600);
      pos += 1600;
      if (pos >= pcm.length) pos = 0;
      await router.pushAudio(id, chunk.length ? chunk : pcm.subarray(0, 1600));
      const target = Math.floor((Date.now() - t0) / 100) * 100 + 100;
      await sleep(Math.max(0, target - (Date.now() - t0)));
    }
  });
  await Promise.all(feeders);
  for (const id of ids) await router.endSession(id);
  clearInterval(sampler);
  const end = totalRssMb();
  if (end.total > peak.total) peak = end;
  await router.close();
  const result = {
    sessions,
    seconds: SECONDS,
    peakTotalRssMb: peak.total,
    nodeRssMb: peak.node,
    sidecarRssMb: peak.children,
    sidecarCount: peak.childCount,
    perSessionSidecarMb:
      peak.childCount > 0 ? Math.round((peak.children / peak.childCount) * 10) / 10 : null,
    finals,
    corrections,
    errors,
    fits1g: peak.total < BUDGET_MB,
    headroomMb: Math.round((BUDGET_MB - peak.total) * 10) / 10,
  };
  console.log(JSON.stringify(result));
  return result;
}

async function main(): Promise<void> {
  const audio = [
    readWavPcm16(path.join(TESTSET_DIR, '01_zh_continuous.wav')),
    readWavPcm16(path.join(TESTSET_DIR, '02_en_continuous.wav')),
  ];
  const levels: Array<Record<string, unknown>> = [];
  for (const sessions of [1, 2, 4, 8]) {
    levels.push(await runLevel(sessions, audio));
    await sleep(2000);
  }
  const report = {
    kind: '1g-concurrency-real-asr',
    note: '本机 RSS 记账（Node+sidecar 子进程）vs 1024MB 预算；无 cgroup 强制限内存，非 1G VPS 实测。VPS 上 Node 还跑网站其余部分，须另扣。',
    at: new Date().toISOString(),
    budgetMb: BUDGET_MB,
    levels,
  };
  if (OUT) {
    fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
    console.log(`wrote ${OUT}`);
  }
}

void main();
