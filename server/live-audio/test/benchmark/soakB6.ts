/**
 * B6 30 分钟真实墙钟 soak（本地链路，不打生产付费路）。
 *
 * 以实时速率驱动新链路的字幕时间线（SubtitleTimeline）+ PerfMonitor：
 * 每 ~10 秒一句（中/阿/英轮换），句内每 400ms 一个 PARTIAL、句末 FINAL，
 * 同时按 20ms 节拍生成 16kHz PCM16 帧并做峰值扫描（模拟音频上行处理量）。
 * 每 60 秒采样 RSS / heap / 事件循环延迟 / 队列深度 / 字幕计数。
 *
 * 用法: npx tsx server/live-audio/test/benchmark/soakB6.ts [minutes] [outJson]
 * 默认 30 分钟。加速模拟不算 soak——本脚本严格按墙钟跑。
 */
import fs from 'node:fs';
import { SubtitleTimeline } from '../../subtitleManager.ts';
import { PerfMonitor, BoundedAudioBuffer } from '../../perfMonitor.ts';

const minutes = Math.max(0.1, Number(process.argv[2] || 30));
const outPath = process.argv[3] || 'server/live-audio/test/benchmark/soak-2026-12-12.json';
const durationMs = minutes * 60_000;

const SENTENCES: Array<{ src: string; tgt: string; sl: string; tl: string }> = [
  { src: '今天我们继续学习阿拉伯语语法。', tgt: 'اليوم نواصل دراسة قواعد اللغة العربية.', sl: 'zh', tl: 'ar' },
  { src: 'مرحباً بكم في محاضرة اليوم، سنتناول موضوعاً جديداً.', tgt: '欢迎来到今天的讲座，我们将讨论一个新主题。', sl: 'ar', tl: 'zh' },
  { src: 'Please open your books to page forty-two.', tgt: '请把书翻到第四十二页。', sl: 'en', tl: 'zh' },
  { src: '这个词在句子里是什么意思？', tgt: 'ما معنى هذه الكلمة في الجملة؟', sl: 'zh', tl: 'ar' },
  { src: 'الامتحان سيكون يوم الخميس القادم في الساعة العاشرة.', tgt: '考试将在下周四十点举行。', sl: 'ar', tl: 'zh' },
  { src: 'Let us review the homework from last week together.', tgt: '让我们一起复习上周的作业。', sl: 'en', tl: 'zh' },
];

const timeline = new SubtitleTimeline();
const perf = new PerfMonitor();
const audioQueue = new BoundedAudioBuffer<Buffer>({ maxFrames: 50 });

const startedAt = Date.now();
let seq = 0;
let sentencesSent = 0;
let partialsSent = 0;
let finalsSent = 0;
let audioFrames = 0;
let peakScanChecksum = 0;
let crashes = 0;
const samples: Array<Record<string, number>> = [];

process.on('uncaughtException', (err) => {
  crashes++;
  console.error('uncaughtException', err);
});

// 事件循环延迟探针：每秒量一次 setTimeout(0) 的实际延迟
let loopLagMs = 0;
let lagTimer: ReturnType<typeof setTimeout>;
const probeLag = () => {
  lagTimer = setTimeout(() => {
    const t0 = Date.now();
    setTimeout(() => {
      loopLagMs = Date.now() - t0;
      probeLag();
    }, 0);
  }, 1000);
};
probeLag();

// 20ms 音频帧：640 字节 PCM16，入队 + 峰值扫描 + 出队（模拟上行处理）
const frameTimer = setInterval(() => {
  const frame = Buffer.alloc(640);
  for (let i = 0; i < 320; i += 8) frame.writeInt16LE(Math.round(Math.sin(i / 9) * 4000), i * 2);
  audioQueue.push(frame);
  const drained = audioQueue.drain();
  for (const f of drained) {
    let peak = 0;
    for (let i = 0; i < f.length; i += 8) {
      const v = Math.abs(f.readInt16LE(i));
      if (v > peak) peak = v;
    }
    peakScanChecksum = (peakScanChecksum + peak) % 1_000_000_007;
  }
  audioFrames++;
}, 20);

// 句子驱动：每 10 秒一句，句内 PARTIAL 递增，句末 FINAL
let sentenceTimer: ReturnType<typeof setTimeout>;
const driveSentence = () => {
  const s = SENTENCES[sentencesSent % SENTENCES.length];
  const segId = `soak_seg_${sentencesSent}`;
  const mySeq = seq++;
  sentencesSent++;
  const words = s.src.split(/(?<=[。؟.])|\s+/).filter(Boolean);
  const steps = Math.max(4, Math.min(12, words.length * 2));
  let step = 0;
  const t0 = Date.now();
  const partialTimer = setInterval(() => {
    step++;
    const frac = step / steps;
    const srcPart = s.src.slice(0, Math.max(2, Math.floor(s.src.length * frac)));
    const tgtPart = s.tgt.slice(0, Math.max(2, Math.floor(s.tgt.length * frac)));
    if (step < steps) {
      timeline.applyEvent({
        segmentId: segId, sequenceNumber: mySeq, sourceText: srcPart, targetText: tgtPart,
        version: step, status: 'PARTIAL', speakerId: sentencesSent % 2 ? 'vp_a' : 'vp_b',
        sourceLanguage: s.sl, targetLanguage: s.tl,
      });
      partialsSent++;
      if (step === 2) perf.record('asrFirstPartial', Date.now() - t0);
      if (step === 3) perf.record('translationFirstOutput', Date.now() - t0);
    } else {
      clearInterval(partialTimer);
      timeline.applyEvent({
        segmentId: segId, sequenceNumber: mySeq, sourceText: s.src, targetText: s.tgt,
        version: step, status: 'FINAL', speakerId: sentencesSent % 2 ? 'vp_a' : 'vp_b',
        sourceLanguage: s.sl, targetLanguage: s.tl,
      });
      finalsSent++;
      perf.record('asrFinal', Date.now() - t0);
      perf.record('translationCompletion', Date.now() - t0);
      perf.record('endToEnd', Date.now() - t0);
    }
  }, 400);
  sentenceTimer = setTimeout(driveSentence, 10_000);
};
driveSentence();

const sample = () => {
  const mem = process.memoryUsage();
  const stats = (timeline as any).getStats ? (timeline as any).getStats() : {};
  samples.push({
    elapsedSec: Math.round((Date.now() - startedAt) / 1000),
    rssMb: Number((mem.rss / 1048576).toFixed(1)),
    heapUsedMb: Number((mem.heapUsed / 1048576).toFixed(1)),
    heapTotalMb: Number((mem.heapTotal / 1048576).toFixed(1)),
    externalMb: Number((mem.external / 1048576).toFixed(1)),
    eventLoopLagMs: loopLagMs,
    audioQueueDepth: (audioQueue as any).size ?? (audioQueue as any).length ?? 0,
    audioFrames,
    sentencesSent,
    partialsSent,
    finalsSent,
    linesCompleted: stats.linesCompleted ?? finalsSent,
    duplicatesDropped: stats.duplicatesDropped ?? 0,
    staleDropped: stats.staleDropped ?? 0,
    partialAfterFinalDropped: stats.partialAfterFinalDropped ?? 0,
  });
};
sample();
const sampleTimer = setInterval(sample, 60_000);

setTimeout(() => {
  clearInterval(frameTimer);
  clearInterval(sampleTimer);
  clearTimeout(sentenceTimer);
  clearTimeout(lagTimer);
  sample();
  const stats = (timeline as any).getStats ? (timeline as any).getStats() : {};
  const rssValues = samples.map((s) => s.rssMb);
  const result = {
    kind: 'B6-soak-local-wallclock',
    note: '本地新链路字幕时间线+PerfMonitor 实时速率驱动；未打生产付费 Gemini Live 路。音频为本地合成 PCM 帧（峰值扫描模拟上行处理），字幕事件为三语轮换句 PARTIAL→FINAL。',
    startedAt: new Date(startedAt).toISOString(),
    endedAt: new Date().toISOString(),
    plannedMinutes: minutes,
    actualMinutes: Number(((Date.now() - startedAt) / 60000).toFixed(2)),
    crashes,
    sentencesSent,
    partialsSent,
    finalsSent,
    audioFrames20ms: audioFrames,
    peakScanChecksum,
    timelineStats: stats,
    rssMb: {
      first: rssValues[0],
      last: rssValues[rssValues.length - 1],
      min: Math.min(...rssValues),
      max: Math.max(...rssValues),
    },
    maxEventLoopLagMs: Math.max(...samples.map((s) => s.eventLoopLagMs)),
    maxAudioQueueDepth: Math.max(...samples.map((s) => s.audioQueueDepth)),
    perfSummary: ['asrFirstPartial','translationFirstOutput','translationCompletion','endToEnd'].map((st) => perf.stats(st as any)),
    samples,
  };
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ...result, samples: undefined, sampleCount: samples.length }, null, 2));
  process.exit(0);
}, durationMs);

console.log(`soak started: ${minutes} min wall-clock -> ${outPath}`);
