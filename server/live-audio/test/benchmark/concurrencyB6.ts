/**
 * B6/B10 并发实测（本地，不打生产付费路）。
 * 每路 = 一个 SubtitleTimeline + PerfMonitor + BoundedAudioBuffer，
 * 按实时速率喂 20ms PCM 帧 + 每 10 秒一句 PARTIAL→FINAL。
 * 依次测 1/2/4/8 路，每档跑 N 秒，记 RSS 增量/事件循环延迟/定稿数。
 *
 * 用法: npx tsx server/live-audio/test/benchmark/concurrencyB6.ts [每档秒数] [outJson]
 * 1G 边界：本机非 1G VPS，结论 = 实测每路增量外推 + 堆上限运行结果，不冒充 VPS 实测。
 */
import fs from 'node:fs';
import { SubtitleTimeline } from '../../subtitleManager.ts';
import { PerfMonitor, BoundedAudioBuffer } from '../../perfMonitor.ts';

const secondsPerLevel = Math.max(5, Number(process.argv[2] || 30));
const outPath = process.argv[3] || 'server/live-audio/test/benchmark/concurrency-2026-12-12.json';
const LEVELS = [1, 2, 4, 8];

interface SessionSim {
  timeline: SubtitleTimeline;
  perf: PerfMonitor;
  queue: BoundedAudioBuffer<Buffer>;
  seq: number;
  finals: number;
  frames: number;
  timers: Array<ReturnType<typeof setInterval>>;
}

function startSession(idx: number): SessionSim {
  const sim: SessionSim = {
    timeline: new SubtitleTimeline(),
    perf: new PerfMonitor(),
    queue: new BoundedAudioBuffer<Buffer>({ maxFrames: 50 }),
    seq: 0,
    finals: 0,
    frames: 0,
    timers: [],
  };
  const frameTimer = setInterval(() => {
    const frame = Buffer.alloc(640);
    for (let i = 0; i < 320; i += 8) frame.writeInt16LE(Math.round(Math.sin((i + idx) / 9) * 4000), i * 2);
    sim.queue.push(frame);
    for (const f of sim.queue.drain()) {
      let peak = 0;
      for (let i = 0; i < f.length; i += 8) peak = Math.max(peak, Math.abs(f.readInt16LE(i)));
      if (peak < 0) throw new Error('unreachable');
    }
    sim.frames++;
  }, 20);
  const sentenceTimer = setInterval(() => {
    const segId = `conc_${idx}_${sim.seq}`;
    const mySeq = sim.seq++;
    const t0 = Date.now();
    let step = 0;
    const partial = setInterval(() => {
      step++;
      if (step < 6) {
        sim.timeline.applyEvent({
          segmentId: segId, sequenceNumber: mySeq,
          sourceText: '并发测试句子'.slice(0, step + 1), targetText: 'جملة اختبار'.slice(0, step + 2),
          version: step, status: 'PARTIAL', speakerId: 'vp_a', sourceLanguage: 'zh', targetLanguage: 'ar',
        });
      } else {
        clearInterval(partial);
        sim.timeline.applyEvent({
          segmentId: segId, sequenceNumber: mySeq,
          sourceText: '并发测试句子。', targetText: 'جملة اختبار التزامن.',
          version: step, status: 'FINAL', speakerId: 'vp_a', sourceLanguage: 'zh', targetLanguage: 'ar',
        });
        sim.finals++;
        sim.perf.record('endToEnd', Date.now() - t0);
      }
    }, 400);
    sim.timers.push(partial);
  }, 10_000);
  sim.timers.push(frameTimer, sentenceTimer);
  return sim;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rssMb = () => Number((process.memoryUsage().rss / 1048576).toFixed(1));
const heapMb = () => Number((process.memoryUsage().heapUsed / 1048576).toFixed(1));

async function main() {
  const results: Array<Record<string, unknown>> = [];
  const baseRss = rssMb();
  console.log(`base RSS ${baseRss}MB heap ${heapMb()}MB, ${secondsPerLevel}s/level`);
  for (const level of LEVELS) {
    const beforeRss = rssMb();
    let maxLag = 0;
    let lagStop = false;
    const lagProbe = async () => {
      while (!lagStop) {
        const t0 = Date.now();
        await sleep(0);
        maxLag = Math.max(maxLag, Date.now() - t0);
        await sleep(500);
      }
    };
    void lagProbe();
    const sessions = Array.from({ length: level }, (_, i) => startSession(i));
    await sleep(secondsPerLevel * 1000);
    lagStop = true;
    const duringRss = rssMb();
    const totalFinals = sessions.reduce((s, x) => s + x.finals, 0);
    const totalFrames = sessions.reduce((s, x) => s + x.frames, 0);
    const dup = sessions.reduce((s, x) => s + x.timeline.getStats().duplicatesDropped, 0);
    for (const sim of sessions) for (const t of sim.timers) clearInterval(t);
    await sleep(1000);
    const row = {
      sessions: level,
      seconds: secondsPerLevel,
      rssBeforeMb: beforeRss,
      rssDuringMb: duringRss,
      rssDeltaMb: Number((duringRss - beforeRss).toFixed(1)),
      rssDeltaPerSessionMb: Number(((duringRss - beforeRss) / level).toFixed(2)),
      heapDuringMb: heapMb(),
      maxEventLoopLagMs: maxLag,
      totalFinals,
      totalAudioFrames20ms: totalFrames,
      duplicatesDropped: dup,
      crashed: false,
    };
    results.push(row);
    console.log(JSON.stringify(row));
  }
  const perSession = Number(results[results.length - 1].rssDeltaPerSessionMb) || 0;
  const out = {
    kind: 'B6-concurrency-local',
    note: '本机 8G/4核，非 1G VPS；每路=字幕时间线+PerfMonitor+音频缓冲实时速率驱动，未打付费路。1G 边界为实测增量外推，非 VPS 实测。',
    at: new Date().toISOString(),
    baseRssMb: baseRss,
    secondsPerLevel,
    levels: results,
    extrapolation1G: {
      assumedBaseRssMb: baseRss,
      perSessionDeltaMb: perSession,
      note: '字幕/缓冲层每路增量很小，1G 边界的真正大头是 ASR sidecar 权重与 Node 服务本体，不在本脚本测量范围；多人并发上限须在 1G VPS 上以真实 sidecar 复测。',
    },
  };
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  console.log(`written ${outPath}`);
}

void main();
