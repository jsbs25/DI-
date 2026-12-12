/**
 * ONE LIVE INTELLIGENCE — A4 接线层测试
 * server/live-audio/test/livePipeline.test.ts
 *
 * 运行：npx tsx server/live-audio/test/livePipeline.test.ts
 * 纯逻辑测试：假 ASR 路由 + 假翻译 + 假 TTS，不联网、不调模型、
 * 不碰音频硬件、不写库（落库走回调桩）。
 * 覆盖 a4-wiring-plan §5.2：开关三态、shadow 隔离、事件映射、
 * 定稿落库形状、TTS 队列、健康四态、假连接、脚本门、异常回退。
 */
import {
  LiveChannelPipeline,
  scriptMismatch,
  type AsrRouterLike,
  type LiveFinalizeInput,
  type TranslationEngineLike,
} from '../livePipeline.ts';
import {
  parseLivePipelineMode,
  resolveLivePipelineMode,
} from '../livePipelineConfig.ts';
import {
  BoundedAudioBuffer,
  PerfMonitor,
  RequestRegistry,
  WsLinkManager,
  summarizeHealth,
} from '../perfMonitor.ts';
import { SubtitleTimeline } from '../subtitleManager.ts';
import { TtsPlaybackQueue, type TtsProvider } from '../ttsProvider.ts';
import type { AsrSessionConfig, RecognitionEvent } from '../asr/types.ts';
import type { SegmentEvent } from '../segmentManager.ts';
import type { TranslationResult } from '../translationEngine.ts';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    passed += 1;
    console.log(`  PASS ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class FakeRouter implements AsrRouterLike {
  eventHandler: ((ev: RecognitionEvent) => void) | null = null;
  errorHandler: ((err: Error) => void) | null = null;
  pushed = 0;
  endSegmentCalls = 0;
  constructor(private readonly isAvailable = true) {}
  async available(): Promise<boolean> {
    return this.isAvailable;
  }
  async startSession(_config: AsrSessionConfig): Promise<void> {
    if (!this.isAvailable) throw new Error('fake asr unavailable');
  }
  async pushAudio(): Promise<void> {
    this.pushed += 1;
  }
  async endSegment(): Promise<void> {
    this.endSegmentCalls += 1;
  }
  async endSession(): Promise<void> {}
  onEvent(handler: (ev: RecognitionEvent) => void): () => void {
    this.eventHandler = handler;
    return () => {};
  }
  onError(handler: (error: Error) => void): () => void {
    this.errorHandler = handler;
    return () => {};
  }
  async close(): Promise<void> {}
  emit(ev: Partial<RecognitionEvent> & { text: string }): void {
    this.eventHandler?.({
      sessionId: 'ignored-by-pipeline',
      segmentId: 'seg-0',
      sequenceNumber: 0,
      sourceLanguage: 'zh',
      timestamp: Date.now(),
      status: 'PARTIAL',
      provider: 'fake-asr',
      ...ev,
    });
  }
}

class FakeTranslation implements TranslationEngineLike {
  calls: SegmentEvent[] = [];
  constructor(private readonly failPair = false) {}
  createSession(): unknown {
    if (this.failPair) throw new Error('Unsupported language pair: ar -> fr');
    return {};
  }
  async translateSegment(ev: SegmentEvent): Promise<TranslationResult | null> {
    this.calls.push(ev);
    return {
      segmentId: ev.segmentId,
      sequenceNumber: ev.sequenceNumber,
      sourceText: ev.text,
      targetText: 'مرحبا بالعالم.',
      targetLanguage: 'ar',
      version: ev.version,
      status: ev.corrected ? 'corrected' : ev.level === 3 ? 'final' : 'stable',
      latencyMs: 12,
      provider: 'fake-translator',
    };
  }
  endSession(): void {}
}

class FakeTtsProvider implements TtsProvider {
  readonly kind = 'existing' as const;
  readonly supportsRate = false;
  synthesized = 0;
  available(): boolean {
    return true;
  }
  async synthesize(): Promise<{ ok: boolean; mimeType: string; base64Audio: string; latencyMs: number }> {
    this.synthesized += 1;
    return { ok: true, mimeType: 'audio/wav', base64Audio: Buffer.from('fake-wav').toString('base64'), latencyMs: 3 };
  }
}

function makePipeline(mode: 'new' | 'shadow', overrides: {
  router?: FakeRouter;
  translation?: FakeTranslation;
  tts?: FakeTtsProvider;
  sourceLanguage?: string;
  targetLanguage?: string;
  speaker?: { speakerId: string; speakerLabel: string };
} = {}) {
  const emitted: Array<Record<string, unknown>> = [];
  const finalized: LiveFinalizeInput[] = [];
  const fallbacks: string[] = [];
  const metricsLog: unknown[] = [];
  const router = overrides.router ?? new FakeRouter();
  const translation = overrides.translation ?? new FakeTranslation();
  const tts = overrides.tts ?? new FakeTtsProvider();
  const speaker = overrides.speaker ?? { speakerId: 'vp_a', speakerLabel: '说话人 A' };
  const pipeline = new LiveChannelPipeline({
    mode,
    sessionId: 'sess-test',
    channel: 'A',
    sourceLanguage: overrides.sourceLanguage ?? 'zh',
    targetLanguage: overrides.targetLanguage ?? 'ar',
    sessionOriginMs: Date.now() - 1000,
    emit: (payload) => emitted.push(payload),
    onFinalize: (input) => {
      finalized.push(input);
      return { id: input.segmentId };
    },
    onFallback: (reason) => fallbacks.push(reason),
    getSpeaker: () => speaker,
    onMetrics: (m) => metricsLog.push(m),
    deps: { router, translationEngine: translation, ttsProvider: tts },
  });
  return { pipeline, router, translation, tts, emitted, finalized, fallbacks, metricsLog, speaker };
}

async function driveOneSentence(router: FakeRouter): Promise<void> {
  router.emit({ text: '你好世界', status: 'PARTIAL' });
  router.emit({ text: '你好世界。', status: 'FINAL' });
  await sleep(60);
}

// --- 开关三态 ---
{
  check('默认 legacy', parseLivePipelineMode(undefined) === 'legacy');
  check('未知值按 legacy', parseLivePipelineMode('banana') === 'legacy');
  check('env new', resolveLivePipelineMode(undefined, { ONE_LIVE_PIPELINE: 'new' }) === 'new');
  check(
    'preferPipeline 盖住 env',
    resolveLivePipelineMode('legacy', { ONE_LIVE_PIPELINE: 'new' }) === 'legacy',
  );
  check(
    'preferPipeline 非法值用 env',
    resolveLivePipelineMode('x', { ONE_LIVE_PIPELINE: 'shadow' }) === 'shadow',
  );
}

// --- new 模式全链路 ---
{
  const ctx = makePipeline('new');
  const started = await ctx.pipeline.start();
  check('new 启动 ok 且本地 ASR 明示', started.ok && started.asrLocality === 'local');
  ctx.pipeline.pushPcm16(new Int16Array(320).fill(1000), 16000);
  await sleep(20);
  check('音频帧泵到 ASR', ctx.router.pushed >= 1, `pushed=${ctx.router.pushed}`);
  await driveOneSentence(ctx.router);
  const types = ctx.emitted.map((e) => e.type);
  check('下发 input delta', types.includes('session.input_transcript.delta'), types.join(','));
  check('下发 output delta', types.includes('session.output_transcript.delta'));
  check('定稿落库回调一次', ctx.finalized.length === 1, `finalized=${ctx.finalized.length}`);
  const fin = ctx.finalized[0];
  check(
    '落库形状：命名空间 segmentId + provider 前缀 + 双语文本',
    Boolean(fin) &&
      fin.segmentId.startsWith('live_a_') &&
      fin.provider.startsWith('live-new:') &&
      fin.sourceText === '你好世界。' &&
      fin.translatedText === 'مرحبا بالعالم.' &&
      fin.speakerId === 'vp_a',
    JSON.stringify(fin),
  );
  check('TTS wav 下发', types.includes('session.output_audio.wav'), types.join(','));
  check('TTS 只合成一次', ctx.tts.synthesized === 1);
  await sleep(30);
  check(
    '学习卡片异步下发',
    ctx.emitted.some((e) => e.type === 'session.learning_card'),
    ctx.emitted.map((e) => e.type).join(','),
  );
  const health = ctx.pipeline.healthSnapshot();
  check('健康快照含 pipeline 与丢帧数', health.pipeline === 'live-new' && typeof health.droppedFrames === 'number');
  check('时间线一条字幕已完成', ctx.pipeline.getTimelineStats().linesCompleted === 1);
  ctx.pipeline.notifyPlaybackEnded(fin.segmentId);
  await ctx.pipeline.close(0);
}

// --- shadow 隔离：只记 metrics，不下发/不落库/不进 TTS ---
{
  const ctx = makePipeline('shadow');
  const started = await ctx.pipeline.start();
  check('shadow 启动 ok', started.ok);
  await driveOneSentence(ctx.router);
  check('shadow 零下发', ctx.emitted.length === 0, JSON.stringify(ctx.emitted.map((e) => e.type)));
  check('shadow 零落库', ctx.finalized.length === 0);
  check('shadow 不进 TTS', ctx.tts.synthesized === 0);
  const metrics = ctx.pipeline.getMetrics();
  check('shadow metrics 记到定稿', metrics.finals === 1 && metrics.lastFinalTarget.length > 0, JSON.stringify(metrics));
  check('shadow onMetrics 被调用', ctx.metricsLog.length >= 1);
  await ctx.pipeline.close(0);
}

// --- 假连接：ASR 不可用 / 语言对不支持 → start 失败且不下发 created 类事件 ---
{
  const ctx = makePipeline('new', { router: new FakeRouter(false) });
  const started = await ctx.pipeline.start();
  check('ASR 不可用 start 失败', !started.ok && started.modelStatus === 'unavailable');
  check('ASR 不可用零下发', ctx.emitted.length === 0);
  await ctx.pipeline.close(0);

  const ctx2 = makePipeline('new', {
    translation: new FakeTranslation(true),
    sourceLanguage: 'ar',
    targetLanguage: 'fr',
  });
  const started2 = await ctx2.pipeline.start();
  check('六向外语言对 start 失败（回退旧路）', !started2.ok);
  await ctx2.pipeline.close(0);
}

// --- 异常当场切回：ASR error → onFallback 只触发一次 ---
{
  const ctx = makePipeline('new');
  await ctx.pipeline.start();
  ctx.router.errorHandler?.(new Error('sidecar died'));
  ctx.router.errorHandler?.(new Error('sidecar died again'));
  check('onFallback 只触发一次', ctx.fallbacks.length === 1, JSON.stringify(ctx.fallbacks));
  await ctx.pipeline.close(0);
}

// --- 脚本门：期望阿语却识别出中文（AUTO 对侧回声）→ 不翻译不定稿 ---
{
  check('scriptMismatch ar/zh', scriptMismatch('ar', '你好世界'));
  check('scriptMismatch ar/ar 不误杀', !scriptMismatch('ar', 'مرحبا بالعالم'));
  const ctx = makePipeline('new', { sourceLanguage: 'ar', targetLanguage: 'zh' });
  await ctx.pipeline.start();
  ctx.router.emit({ text: '你好世界。', status: 'FINAL', sourceLanguage: 'ar' });
  await sleep(60);
  check('脚本门拦下对侧回声', ctx.finalized.length === 0 && ctx.pipeline.getMetrics().scriptGated >= 1);
  await ctx.pipeline.close(0);
}

// --- 字幕时间线：重复/旧版/PARTIAL-after-FINAL/CORRECTION/乱序 ---
{
  const tl = new SubtitleTimeline();
  const base = {
    segmentId: 's1',
    sequenceNumber: 2,
    sourceText: 'hello',
    targetText: '你好',
    speakerId: 'vp_a',
    sourceLanguage: 'en',
    targetLanguage: 'zh',
  };
  tl.applyEvent({ ...base, version: 1, status: 'PARTIAL' });
  tl.applyEvent({ ...base, version: 2, status: 'FINAL' });
  const partialAfterFinal = tl.applyEvent({ ...base, version: 3, status: 'PARTIAL', targetText: '覆盖' });
  check('FINAL 后 PARTIAL 被丢', !partialAfterFinal.applied);
  const correction = tl.applyEvent({ ...base, version: 4, status: 'CORRECTION', targetText: '您好' });
  check('高版本 CORRECTION 生效', correction.applied && tl.getLines()[0].targetText === '您好');
  const stale = tl.applyEvent({ ...base, version: 3, status: 'CORRECTION', targetText: '旧版' });
  check('旧版本被丢', !stale.applied && tl.getLines()[0].targetText === '您好');
  tl.applyEvent({ ...base, segmentId: 's0', sequenceNumber: 1, version: 1, status: 'FINAL' });
  check(
    '乱序按 sequenceNumber 排序且同段一条',
    tl.getLines().length === 2 && tl.getLines()[0].id === 's0' && tl.getLines()[1].id === 's1',
  );
}

// --- BoundedAudioBuffer 满 50 丢最旧且 onDrop 触发 ---
{
  const drops: number[] = [];
  const buf = new BoundedAudioBuffer<number>({ maxFrames: 50 }, (r) => drops.push(r.frames));
  for (let i = 0; i < 55; i++) buf.push(i);
  check('满 50 丢最旧并计数', buf.length === 50 && buf.droppedFramesTotal === 5 && drops.length === 5);
  check('丢的是最旧帧', buf.shift() === 5);
}

// --- TTS 队列：重复入队 skipped-duplicate，播完继续 ---
{
  const tts = new FakeTtsProvider();
  const statuses: string[] = [];
  const queue = new TtsPlaybackQueue({
    provider: tts,
    onItemChange: (item) => statuses.push(`${item.segmentId}:${item.status}`),
  });
  queue.enqueue({ segmentId: 'a', text: '你好', language: 'zh' });
  const dup = queue.enqueue({ segmentId: 'a', text: '你好', language: 'zh' });
  check('重复入队 skipped-duplicate', dup.status === 'skipped-duplicate');
  await sleep(30);
  queue.notifyPlaybackEnded('a');
  queue.enqueue({ segmentId: 'b', text: '世界', language: 'zh' });
  await sleep(220); // 队列 waitForCurrent 100ms 轮询放行
  check('播完后队列继续合成下一条', tts.synthesized === 2, `synthesized=${tts.synthesized} ${statuses.join(',')}`);
  queue.notifyPlaybackEnded('b');
  queue.clear();
}

// --- summarizeHealth 四态 ---
{
  const monitor = new PerfMonitor();
  const requests = new RequestRegistry();
  const buf = new BoundedAudioBuffer<unknown>({ maxFrames: 2 });
  const link = new WsLinkManager();
  link.onConnected();
  check(
    'healthy',
    summarizeHealth({ monitor, link, audioBuffer: buf, requests }).status === 'healthy',
  );
  monitor.record('translationCompletion', 99999);
  check('slow', summarizeHealth({ monitor, link, audioBuffer: buf, requests }).status === 'slow');
  buf.push(1);
  buf.push(2);
  buf.push(3);
  const bp = summarizeHealth({ monitor, link, audioBuffer: buf, requests });
  check('backpressured 且丢帧可见', bp.status === 'backpressured' && bp.droppedFrames === 1);
  link.close();
  check('offline', summarizeHealth({ monitor, link, audioBuffer: buf, requests }).status === 'offline');
}

// --- 阿语整句路：静音后必须调 endSegment 冲刷识别（2026-12-12 shadow
// 核验实测：此前从不调，阿语新链路全程零识别）；流式路不调 ---
{
  const loud = new Int16Array(1600).fill(8000); // 100ms @16k，rms 远超静音阈值
  const ctx = makePipeline('shadow', { sourceLanguage: 'ar', targetLanguage: 'zh' });
  await ctx.pipeline.start();
  for (let i = 0; i < 5; i++) ctx.pipeline.pushPcm16(loud, 16000);
  check('阿语说话中不冲刷', ctx.router.endSegmentCalls === 0);
  await sleep(1100); // 静音 ≥700ms + tick 150ms
  check('阿语静音后冲刷 endSegment', ctx.router.endSegmentCalls === 1, `calls=${ctx.router.endSegmentCalls}`);
  await ctx.pipeline.close(0);

  const ctxZh = makePipeline('shadow', { sourceLanguage: 'zh', targetLanguage: 'ar' });
  await ctxZh.pipeline.start();
  for (let i = 0; i < 5; i++) ctxZh.pipeline.pushPcm16(loud, 16000);
  await sleep(1100);
  check('流式路不调 endSegment', ctxZh.router.endSegmentCalls === 0);
  await ctxZh.pipeline.close(0);
}

// --- 丢帧不误报：喂 >5 秒音频（引擎队列 250 帧）droppedFrames 应为 0
// （2026-12-12 shadow 核验实测：队列不排空+计数翻倍，18.9 秒误报 1386）---
{
  const loud = new Int16Array(1600).fill(8000);
  const ctx = makePipeline('shadow', { sourceLanguage: 'zh', targetLanguage: 'ar' });
  await ctx.pipeline.start();
  for (let i = 0; i < 80; i++) {
    ctx.pipeline.pushPcm16(loud, 16000); // 共 8 秒 = 400 帧
    await sleep(5);
  }
  await sleep(100);
  const metrics = ctx.pipeline.getMetrics();
  check('长音频丢帧不误报', metrics.droppedFrames === 0, `dropped=${metrics.droppedFrames}`);
  check('帧都送到 ASR 路由', ctx.router.pushed >= 390, `pushed=${ctx.router.pushed}`);
  await ctx.pipeline.close(0);
}

console.log(`\nlivePipeline.test: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
