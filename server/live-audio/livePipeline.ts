/**
 * ONE LIVE INTELLIGENCE — A4 接线集成层（livePipeline）
 *
 * 按 a4-wiring-plan-2026-12-12.md §3 把新核心接进 /ws/interpreter：
 *
 *   WS 音频帧 → OneAudioEngine（回声门/有界队列/丢帧计数）
 *     → BoundedAudioBuffer（满 50 帧丢最旧并上报，不静默）
 *     → AsrRouter（Sherpa 流式中英 / faster-whisper 阿语整句，免费免钥匙）
 *     → SemanticSegmentManager（LEVEL 1/2/3，150ms tick）
 *     → OneTranslationEngine（LEVEL 2/3 才翻译，串行队列）
 *     → SubtitleTimeline（同 segmentId 只更新不新建，旧版/重复丢弃）
 *     → 旧事件名下发（input/output delta、segment.finalized）+ 定稿落库回调
 *     → TtsPlaybackQueue（定稿译文入队；wav / system-tts / 失败明示）
 *     → LanguageIntelligenceService（定稿后异步学习卡片，不堵实时路径）
 *     → PerfMonitor + WsLinkManager + summarizeHealth → session.health
 *
 * 模式（livePipelineConfig.ts，默认 legacy）：
 * - 本类只在 shadow / new 时被实例化；legacy 时 wsBridge 不建实例，
 *   旧路行为零变化。
 * - shadow：全程并行跑，但 emit / 落库 / TTS / 学习卡片全部抑制，
 *   只经 onMetrics 记 metrics，绝不影响用户输出。
 * - new：新链路出结果；任一环节抛错/不可用经 onFallback 通知
 *   wsBridge 当场切回旧路（旧路一行不删）。
 *
 * 执行时核对结论（方案 §8 三项必核点）：
 * - sequenceNumber：两个 Provider 各自从 0 单调递增（per-session），
 *   但 segmentId 形如 `seg-0`，跨通道/跨会话会撞且不满足落库 ID
 *   规则。本层自设单调分配器重写 sequenceNumber，并把 segmentId
 *   命名空间化为 `live_<通道>_<序号>_<原id>`（原值保留在 metrics）。
 * - speakerId：Provider 只透传 startSession 时的静态 config.speakerId，
 *   声纹切换后不会更新。本层在 Router 出口用通道当前声纹说话人
 *   重写 ev.speakerId，断句器据此在换人时定稿上一段。
 * - 翻译结果：OneTranslationEngine 同时回调 onResult 并返回结果，
 *   本层只用返回值，避免双发定稿。
 *
 * AUTO 双通道防回声：旧 Gemini 路靠 echoTargetLanguage 抑制对侧通道；
 * 新链路没有这个机制，改用文字脚本门——期望源语言与识别文本脚本
 * 明显不符（如期望阿语却识别出汉字）时不翻译、不定稿、不下发，
 * 只记 metrics。en 期望下中英混说仍可能漏过，如实标注为已知边界。
 */

import { OneAudioEngine, type AudioFrame } from './audioEngine.ts';
import { createDefaultRouter } from './asr/index.ts';
import type { AsrProvider, AsrSessionConfig, RecognitionEvent } from './asr/types.ts';
import { LanguageIntelligenceService, type LearningCard } from './languageIntelligence.ts';
import { liveAsrPaths, type LivePipelineMode } from './livePipelineConfig.ts';
import {
  BoundedAudioBuffer,
  PerfMonitor,
  RequestRegistry,
  WsLinkManager,
  summarizeHealth,
  type SessionHealthSnapshot,
} from './perfMonitor.ts';
import { SemanticSegmentManager, type SegmentEvent } from './segmentManager.ts';
import { SubtitleTimeline } from './subtitleManager.ts';
import {
  OneTranslationEngine,
  type LiveTranslationGlossaryEntry,
  type LiveTranslationTone,
  type TranslationResult,
} from './translationEngine.ts';
import {
  TtsPlaybackQueue,
  resolveProviderKind,
  type TtsPlaybackItem,
  type TtsProvider,
} from './ttsProvider.ts';
import { sanitizeChineseOutput } from '../interpreter/transcriptClean.ts';
import { warmUpLiveTranslationLanes } from './warmup.ts';

export type LivePipelineRunMode = Exclude<LivePipelineMode, 'legacy'>;

export interface LiveFinalizeInput {
  segmentId: string;
  channel: 'A' | 'B';
  speakerId: string;
  speakerLabel: string;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  startMs: number;
  endMs: number;
  provider: string;
  reason: 'final' | 'correction';
}

export interface LivePipelineMetrics {
  mode: LivePipelineRunMode;
  channel: 'A' | 'B';
  framesReceived: number;
  recognitionEvents: number;
  segmentEvents: Record<string, number>;
  translations: number;
  finals: number;
  corrections: number;
  translateFailures: number;
  scriptGated: number;
  ttsEnqueued: number;
  learningCards: number;
  droppedFrames: number;
  echoGatedFrames: number;
  errors: number;
  lastFinalSource: string;
  lastFinalTarget: string;
  lastTranslationLatencyMs: number | null;
}

/** 可注入的 ASR 路由形状（真实 AsrRouter 与测试桩都满足）。 */
export interface AsrRouterLike {
  startSession(config: AsrSessionConfig): Promise<void>;
  pushAudio(sessionId: string, pcm: Int16Array): Promise<void>;
  endSegment?(sessionId: string): Promise<void>;
  endSession(sessionId: string): Promise<void>;
  onEvent(handler: (event: RecognitionEvent) => void): () => void;
  onError(handler: (error: Error) => void): () => void;
  close(): Promise<void>;
  /** 注入桩可选：真实路由没有此方法，可用性由 Provider 检查。 */
  available?: () => Promise<boolean>;
  /** 按源语言查实际 Provider 可用性（真实 AsrRouter 提供）。 */
  availableFor?: (language: string) => Promise<boolean>;
}

export interface TranslationEngineLike {
  createSession(conversationId: string, sourceLanguage: string, targetLanguage: string): unknown;
  translateSegment(ev: SegmentEvent): Promise<TranslationResult | null>;
  endSession(conversationId: string): void;
}

export interface LivePipelineDeps {
  router?: AsrRouterLike;
  /** 真实路由的两个 Provider（可用性检查 + 状态明示用）。 */
  streamingProvider?: AsrProvider;
  segmentProvider?: AsrProvider;
  translationEngine?: TranslationEngineLike;
  ttsQueue?: TtsPlaybackQueue;
  ttsProvider?: TtsProvider;
  learning?: LanguageIntelligenceService;
}

export interface LiveChannelPipelineOptions {
  mode: LivePipelineRunMode;
  /** 落库会话 ID（DB sessionId）。 */
  sessionId: string;
  channel: 'A' | 'B';
  /** 具体源语言（调用方已把 auto 解析成会话语言对的一侧）。 */
  sourceLanguage: string;
  targetLanguage: string;
  tone?: LiveTranslationTone;
  glossary?: LiveTranslationGlossaryEntry[];
  voiceName?: string;
  /** sessionOrigin 的 epoch ms，用于 startMs/endMs 换算。 */
  sessionOriginMs: number;
  emit: (payload: Record<string, unknown>) => void;
  /** 定稿落库+下发（wsBridge 实现）；shadow 时本层永不调用。 */
  onFinalize: (input: LiveFinalizeInput) => unknown;
  /** new 模式异常切回旧路（只触发一次）。 */
  onFallback: (reason: string) => void;
  /** 通道当前声纹说话人（声纹切换后实时读取）。 */
  getSpeaker: () => { speakerId: string; speakerLabel: string };
  /** shadow metrics 出口（也用于 new 的定稿观测）。 */
  onMetrics?: (metrics: LivePipelineMetrics) => void;
  deps?: LivePipelineDeps;
}

export interface LivePipelineStartResult {
  ok: boolean;
  asrProvider: string;
  asrLocality: 'local' | 'unavailable';
  modelStatus: 'ready' | 'degraded' | 'unavailable';
  reason?: string;
}

/** 期望源语言与识别文本脚本明显不符（AUTO 双通道对侧回声门）。 */
export function scriptMismatch(expectedSource: string, text: string): boolean {
  const t = String(text || '');
  if (!t.trim()) return false;
  const arabic = (t.match(/[\u0600-\u06FF]/g) || []).length;
  const cjk = (t.match(/[\u4E00-\u9FFF]/g) || []).length;
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  const lang = expectedSource.toLowerCase().split('-')[0];
  if (lang === 'ar') return arabic === 0 && (cjk > 0 || latin > 2);
  if (lang === 'zh') return cjk === 0 && arabic > 0;
  if (lang === 'en') return latin === 0 && (cjk > 0 || arabic > 0);
  return false;
}

export class LiveChannelPipeline {
  readonly mode: LivePipelineRunMode;
  readonly channel: 'A' | 'B';
  /** 全链路内部会话 ID（通道作用域，避免 A/B 两路撞 segment/序号）。 */
  readonly pipelineSessionId: string;

  private readonly opts: LiveChannelPipelineOptions;
  private readonly engine: OneAudioEngine;
  private readonly router: AsrRouterLike;
  private readonly streamingProvider?: AsrProvider;
  private readonly segmentProvider?: AsrProvider;
  private readonly segmentManager: SemanticSegmentManager;
  private readonly translation: TranslationEngineLike;
  private readonly timeline = new SubtitleTimeline();
  private readonly ttsQueue: TtsPlaybackQueue;
  private readonly learning: LanguageIntelligenceService;
  private readonly perf = new PerfMonitor();
  private readonly audioBuffer: BoundedAudioBuffer<AudioFrame>;
  private readonly requests = new RequestRegistry();
  private readonly link = new WsLinkManager();

  private started = false;
  private closed = false;
  private fallbackFired = false;
  private pumping = false;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private lastHealthStatus = '';
  private seqAllocator = 0;
  private segmentCounter = 0;
  /**
   * 阿语整句路（faster-whisper）只缓冲音频，endSegment 才识别出 FINAL。
   * 2026-12-12 shadow 核验实测：本层此前从不调 endSegment，阿语新链路
   * 全程零识别事件（预热 10 秒也一样），切 new 等于阿语同传全灭。
   * 现在按静音触发：有语音后静音 ≥700ms（或连续语音 ≥15s）调一次
   * router.endSegment()，sidecar 内 VAD 切句后回 FINAL。
   */
  private lastSpeechAtMs = 0;
  private speechSinceFlush = false;
  private segmentStartedAtMs = 0;
  private segmentFlushInFlight = false;
  private readonly segmentIdMap = new Map<string, string>();
  /**
   * 时间线版本号：L2 stable 与 L3 final 文本不变时 segment version 相同，
   * 直接喂时间线会把 FINAL 当同版本重复丢掉、字幕永远停在 Stable。
   * 本层按段自增，保证每次状态推进版本严格递增。
   */
  private readonly timelineVersions = new Map<string, number>();
  private nextTimelineVersion(segmentId: string): number {
    const next = (this.timelineVersions.get(segmentId) ?? 0) + 1;
    this.timelineVersions.set(segmentId, next);
    return next;
  }
  private readonly segmentMeta = new Map<
    string,
    { createdAt: number; speakerId: string; speakerLabel: string; sourceLanguage: string }
  >();
  private readonly metrics: LivePipelineMetrics;

  constructor(opts: LiveChannelPipelineOptions) {
    this.opts = opts;
    this.mode = opts.mode;
    this.channel = opts.channel;
    this.pipelineSessionId = `${opts.sessionId}:${opts.channel}`;
    this.metrics = {
      mode: opts.mode,
      channel: opts.channel,
      framesReceived: 0,
      recognitionEvents: 0,
      segmentEvents: {},
      translations: 0,
      finals: 0,
      corrections: 0,
      translateFailures: 0,
      scriptGated: 0,
      ttsEnqueued: 0,
      learningCards: 0,
      droppedFrames: 0,
      echoGatedFrames: 0,
      errors: 0,
      lastFinalSource: '',
      lastFinalTarget: '',
      lastTranslationLatencyMs: null,
    };

    this.engine = new OneAudioEngine(this.pipelineSessionId, { channel: opts.channel });
    this.audioBuffer = new BoundedAudioBuffer<AudioFrame>({ maxFrames: 50 }, (record) => {
      this.metrics.droppedFrames += record.frames;
      this.perf.observeQueueLength(this.audioBuffer.length);
      this.pushHealth(true);
    });
    this.engine.on((event) => {
      if (event.type === 'frame') {
        // 帧已由事件交付给本层；引擎内部队列必须同步排空，否则队列
        // （250 帧=5 秒）满后每帧都记一次 queue-overflow 丢帧，
        // health/metrics 会误报持续丢帧（2026-12-12 shadow 核验实测：
        // 18.9 秒音频误报 droppedFrames=1386，实际帧都送到了）。
        this.engine.drain();
        this.audioBuffer.push(event.frame);
        void this.pump();
      } else if (event.type === 'dropped') {
        this.metrics.droppedFrames += event.count;
        this.pushHealth(true);
      } else if (event.type === 'input' && event.activity === 'speech') {
        const now = Date.now();
        if (!this.speechSinceFlush) {
          this.speechSinceFlush = true;
          this.segmentStartedAtMs = now;
        }
        this.lastSpeechAtMs = now;
        this.segmentManager.notifyVad(true, 0);
      }
    });

    const deps = opts.deps ?? {};
    if (deps.router) {
      this.router = deps.router;
      this.streamingProvider = deps.streamingProvider;
      this.segmentProvider = deps.segmentProvider;
    } else {
      const paths = liveAsrPaths();
      const router = createDefaultRouter({
        pythonBin: paths.pythonBin,
        sherpaModelDir: paths.sherpaModelDir,
        vadModel: paths.vadModel,
        fasterWhisperModel: paths.fasterWhisperModel,
        correction: paths.correction,
      });
      this.router = router;
      // createDefaultRouter 内部建的 Provider 不外露；可用性改由
      // startSession 抛错判定（Provider 不可用时明确抛错，不建假连接）。
      this.streamingProvider = undefined;
      this.segmentProvider = undefined;
    }
    this.router.onEvent((ev) => this.handleRecognition(ev));
    this.router.onError((err) => this.handleError(err));

    this.segmentManager = new SemanticSegmentManager(this.pipelineSessionId, {
      onSegmentEvent: (ev) => this.handleSegmentEvent(ev),
    });
    // 主路 Router 超时压到 3 秒：默认 15 秒在 shadow 核验里把首定稿
    // 拖到 20.7 秒（旧路免费竞速实测 0.3–1.2 秒）；超时后走免费兜底。
    this.translation =
      deps.translationEngine ?? new OneTranslationEngine({
        userTier: 'guest',
        routerTimeoutMs: 3000,
        tone: opts.tone,
        glossary: opts.glossary,
      });
    this.ttsQueue =
      deps.ttsQueue ??
      new TtsPlaybackQueue({
        provider: deps.ttsProvider,
        onItemChange: (item) => this.handleTtsItem(item),
        onEchoGateChange: (suppress) => {
          this.engine.setPlaybackActive(suppress, this.channel);
        },
      });
    this.learning =
      deps.learning ??
      new LanguageIntelligenceService({
        onCard: (card) => this.handleLearningCard(card),
      });
  }

  private get shadow(): boolean {
    return this.mode === 'shadow';
  }

  /** 用户可见下发：shadow 一律抑制（只记 metrics）。 */
  private emit(payload: Record<string, unknown>): void {
    if (this.shadow || this.closed) return;
    try {
      this.opts.emit(payload);
    } catch {}
  }

  private relevantProvider(): AsrProvider | undefined {
    const lang = this.opts.sourceLanguage.toLowerCase();
    return lang.startsWith('ar') ? this.segmentProvider : this.streamingProvider;
  }

  asrProviderName(): string {
    const provider = this.relevantProvider();
    if (provider) return provider.info.name;
    return this.opts.sourceLanguage.toLowerCase().startsWith('ar')
      ? 'faster-whisper-tiny'
      : 'sherpa-zipformer-zh-en';
  }

  ttsProviderKind(): string {
    return this.ttsQueue.provider.kind;
  }

  ttsAvailability(): string {
    return resolveProviderKind().reason;
  }

  async start(): Promise<LivePipelineStartResult> {
    // 会话预热：用户刚打开同传，第一句几秒后就来——后台先暖翻译两条免费路，
    // 不等首句撞冷启动（fire-and-forget，60 秒内暖过自动跳过）。
    void warmUpLiveTranslationLanes('session-start');
    const asrProvider = this.asrProviderName();
    try {
      // 翻译会话先建：六向之外直接抛错 → 调用方回退旧路，不崩 socket。
      this.translation.createSession(
        this.pipelineSessionId,
        this.opts.sourceLanguage,
        this.opts.targetLanguage,
      );
      const provider = this.relevantProvider();
      if (provider && !(await provider.available())) {
        return {
          ok: false,
          asrProvider,
          asrLocality: 'unavailable',
          modelStatus: 'unavailable',
          reason: `${asrProvider} unavailable (model files or runtime missing)`,
        };
      }
      if (this.router.available && !(await this.router.available())) {
        return {
          ok: false,
          asrProvider,
          asrLocality: 'unavailable',
          modelStatus: 'unavailable',
          reason: `${asrProvider} unavailable`,
        };
      }
      // 真实路由内部 Provider 不外露：按源语言查可用性，阿语模型
      // 缺失时 start 当场失败回退旧路，不等第一句说完才发现。
      if (
        this.router.availableFor &&
        !(await this.router.availableFor(this.opts.sourceLanguage))
      ) {
        return {
          ok: false,
          asrProvider,
          asrLocality: 'unavailable',
          modelStatus: 'unavailable',
          reason: `${asrProvider} unavailable (model files or runtime missing)`,
        };
      }
      await this.router.startSession({
        sessionId: this.pipelineSessionId,
        sourceLanguage: this.opts.sourceLanguage,
        speakerId: this.opts.getSpeaker().speakerId,
      });
    } catch (err) {
      return {
        ok: false,
        asrProvider,
        asrLocality: 'unavailable',
        modelStatus: 'unavailable',
        reason: String((err as Error)?.message || err),
      };
    }
    this.engine.start();
    this.link.onConnected();
    this.started = true;
    this.tickTimer = setInterval(() => {
      try {
        this.segmentManager.tick();
        this.maybeFlushSegment();
      } catch (err) {
        this.handleError(err as Error);
      }
    }, 150);
    this.healthTimer = setInterval(() => this.pushHealth(false), 1500);
    this.pushHealth(true);
    return { ok: true, asrProvider, asrLocality: 'local', modelStatus: 'ready' };
  }

  /** 上行音频入口（PCM16，任意采样率，引擎内统一到 16kHz 切 20ms 帧）。 */
  pushPcm16(samples: Int16Array, sampleRate = 16000): void {
    if (!this.started || this.closed) return;
    this.metrics.framesReceived += 1;
    try {
      this.engine.pushPcm16(samples, { sampleRate, channel: this.channel });
      const stats = this.engine.getStats();
      this.metrics.echoGatedFrames = stats.echoGatedFrames;
    } catch (err) {
      this.handleError(err as Error);
    }
  }

  /** 阿语整句路静音冲刷（见 speechSinceFlush 注释）；流式路不触发。 */
  private maybeFlushSegment(): void {
    if (!this.started || this.closed || this.segmentFlushInFlight) return;
    if (!this.opts.sourceLanguage.toLowerCase().startsWith('ar')) return;
    if (!this.speechSinceFlush || !this.router.endSegment) return;
    const now = Date.now();
    const silenceMs = now - this.lastSpeechAtMs;
    const segmentMs = now - this.segmentStartedAtMs;
    if (silenceMs < 700 && segmentMs < 15_000) return;
    this.speechSinceFlush = false;
    this.segmentFlushInFlight = true;
    void this.router
      .endSegment(this.pipelineSessionId)
      .catch((err) => this.handleError(err as Error))
      .finally(() => {
        this.segmentFlushInFlight = false;
      });
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      let frame = this.audioBuffer.shift();
      while (frame && !this.closed) {
        this.perf.observeQueueLength(this.audioBuffer.length);
        await this.router.pushAudio(this.pipelineSessionId, frame.pcm);
        frame = this.audioBuffer.shift();
      }
    } catch (err) {
      this.handleError(err as Error);
    } finally {
      this.pumping = false;
    }
  }

  private namespaceSegmentId(providerSegmentId: string): string {
    let mapped = this.segmentIdMap.get(providerSegmentId);
    if (!mapped) {
      const clean = providerSegmentId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
      mapped = `live_${this.channel.toLowerCase()}_${++this.segmentCounter}_${clean}`;
      this.segmentIdMap.set(providerSegmentId, mapped);
    }
    return mapped;
  }

  private handleRecognition(ev: RecognitionEvent): void {
    if (this.closed) return;
    this.metrics.recognitionEvents += 1;
    const speaker = this.opts.getSpeaker();
    // 重写序号（单调分配器）+ segmentId 命名空间 + 当前声纹说话人。
    const rewritten: RecognitionEvent = {
      ...ev,
      sessionId: this.pipelineSessionId,
      segmentId: this.namespaceSegmentId(ev.segmentId),
      sequenceNumber: ++this.seqAllocator,
      speakerId: speaker.speakerId,
      sourceLanguage: ev.sourceLanguage && ev.sourceLanguage !== 'auto'
        ? ev.sourceLanguage
        : this.opts.sourceLanguage,
    };
    if (!this.segmentMeta.has(rewritten.segmentId)) {
      this.segmentMeta.set(rewritten.segmentId, {
        createdAt: ev.timestamp || Date.now(),
        speakerId: speaker.speakerId,
        speakerLabel: speaker.speakerLabel,
        sourceLanguage: rewritten.sourceLanguage,
      });
    }
    try {
      this.segmentManager.handleRecognition(rewritten);
    } catch (err) {
      this.handleError(err as Error);
    }
  }

  private handleSegmentEvent(ev: SegmentEvent): void {
    const key = `level${ev.level}`;
    this.metrics.segmentEvents[key] = (this.metrics.segmentEvents[key] ?? 0) + 1;
    const speaker = this.opts.getSpeaker();
    const meta = this.segmentMeta.get(ev.segmentId);
    if (meta) {
      meta.speakerId = ev.speakerId;
      meta.speakerLabel = speaker.speakerLabel;
    }

    if (scriptMismatch(this.opts.sourceLanguage, ev.text)) {
      this.metrics.scriptGated += 1;
      return;
    }

    if (ev.level === 1) {
      this.timeline.applyEvent({
        segmentId: ev.segmentId,
        sequenceNumber: ev.sequenceNumber,
        sourceText: ev.text,
        targetText: '',
        version: this.nextTimelineVersion(ev.segmentId),
        status: 'PARTIAL',
        speakerId: ev.speakerId,
        speakerLabel: speaker.speakerLabel,
        sourceLanguage: ev.sourceLanguage,
        targetLanguage: this.opts.targetLanguage,
        timestamp: ev.updatedAt,
      });
      this.emit({
        type: 'session.input_transcript.delta',
        channel: this.channel,
        segmentId: ev.segmentId,
        delta: ev.text,
        fullText: ev.text,
        speakerId: ev.speakerId,
        speakerLabel: speaker.speakerLabel,
      });
      return;
    }

    // LEVEL 2/3：翻译（异步串行，不阻塞断句回调）。
    const req = this.requests.register('translate', 20_000, ev.segmentId);
    void this.translation
      .translateSegment(ev)
      .then((result) => {
        this.requests.complete(req.seq);
        if (!result) {
          if (ev.level === 3) {
            // 翻译失败不落库（避免无译文“定稿”污染双语记录），明示错误，
            // 时间线保留原文行。
            this.metrics.translateFailures += 1;
            this.emit({
              type: 'session.error',
              channel: this.channel,
              code: 'translate_failed',
              message: '这一句翻译失败，原文已保留，请重试或改用打字翻译。',
              segmentId: ev.segmentId,
            });
          }
          return;
        }
        this.handleTranslationResult(ev, result);
      })
      .catch((err) => {
        this.requests.complete(req.seq);
        this.metrics.translateFailures += 1;
        this.handleError(err as Error);
      });
  }

  private handleTranslationResult(ev: SegmentEvent, result: TranslationResult): void {
    this.metrics.translations += 1;
    this.metrics.lastTranslationLatencyMs = result.latencyMs;
    this.perf.record('translationCompletion', result.latencyMs);
    const speaker = this.opts.getSpeaker();
    const meta = this.segmentMeta.get(ev.segmentId);
    const targetText =
      this.opts.targetLanguage === 'zh'
        ? sanitizeChineseOutput(result.targetText).text
        : result.targetText;
    const isFinal = result.status === 'final';
    const isCorrected = result.status === 'corrected';

    const applied = this.timeline.applyEvent({
      segmentId: ev.segmentId,
      sequenceNumber: ev.sequenceNumber,
      sourceText: result.sourceText,
      targetText,
      version: this.nextTimelineVersion(ev.segmentId),
      status: isCorrected ? 'CORRECTION' : isFinal ? 'FINAL' : 'PARTIAL',
      speakerId: ev.speakerId,
      speakerLabel: meta?.speakerLabel ?? speaker.speakerLabel,
      sourceLanguage: ev.sourceLanguage,
      targetLanguage: this.opts.targetLanguage,
      timestamp: ev.updatedAt,
    });
    if (result.status === 'stable') this.timeline.markStable(ev.segmentId);
    if (!applied.applied && !isFinal && !isCorrected) return;

    this.emit({
      type: 'session.output_transcript.delta',
      channel: this.channel,
      segmentId: ev.segmentId,
      delta: targetText,
      fullText: targetText,
      sourceText: result.sourceText,
      targetLanguage: this.opts.targetLanguage,
      speakerId: ev.speakerId,
      speakerLabel: meta?.speakerLabel ?? speaker.speakerLabel,
    });

    if (!isFinal && !isCorrected) return;

    if (isCorrected) this.metrics.corrections += 1;
    else this.metrics.finals += 1;
    this.metrics.lastFinalSource = result.sourceText.slice(0, 200);
    this.metrics.lastFinalTarget = targetText.slice(0, 200);

    if (!this.shadow) {
      const startMs = Math.max(0, (meta?.createdAt ?? ev.createdAt) - this.opts.sessionOriginMs);
      const endMs = Math.max(startMs, ev.updatedAt - this.opts.sessionOriginMs);
      try {
        this.opts.onFinalize({
          segmentId: ev.segmentId,
          channel: this.channel,
          speakerId: ev.speakerId,
          speakerLabel: meta?.speakerLabel ?? speaker.speakerLabel,
          sourceLanguage: ev.sourceLanguage,
          targetLanguage: this.opts.targetLanguage,
          sourceText: result.sourceText,
          translatedText: targetText,
          startMs,
          endMs,
          provider: `live-new:${this.asrProviderName()}+${result.provider}`,
          reason: isCorrected ? 'correction' : 'final',
        });
      } catch (err) {
        this.handleError(err as Error);
      }
      // 定稿译文进 TTS 队列（corrected 不重播，避免同一句说两遍）。
      if (isFinal && targetText.trim()) {
        this.metrics.ttsEnqueued += 1;
        this.ttsQueue.enqueue({
          segmentId: ev.segmentId,
          text: targetText,
          language: this.opts.targetLanguage,
          voice: this.opts.voiceName,
        });
      }
      // 学习卡片：定稿后异步，不堵实时路径。
      this.learning.enqueue({
        segmentId: ev.segmentId,
        sessionId: this.opts.sessionId,
        sourceText: result.sourceText,
        sourceLanguage: ev.sourceLanguage,
        translation: targetText,
      });
    }
    this.opts.onMetrics?.(this.getMetrics());
  }

  private handleTtsItem(item: TtsPlaybackItem): void {
    if (item.status === 'playing' && item.audio) {
      if (item.audio.kind === 'base64') {
        this.emit({
          type: 'session.output_audio.wav',
          channel: this.channel,
          segmentId: item.segmentId,
          mimeType: item.audio.mimeType,
          audio: item.audio.base64,
        });
      } else if (item.audio.kind === 'system-tts') {
        this.emit({
          type: 'session.output_audio.system_tts',
          channel: this.channel,
          segmentId: item.segmentId,
          text: item.audio.text,
          language: item.audio.language,
          voice: item.audio.voice,
          rate: item.audio.rate,
          volume: item.audio.volume,
        });
      }
      this.emit({
        type: 'session.playback',
        channel: this.channel,
        segmentId: item.segmentId,
        status: 'playing',
      });
    } else if (item.status === 'failed') {
      this.emit({
        type: 'session.error',
        channel: this.channel,
        code: 'tts_failed',
        message: item.error || '译文朗读失败',
        segmentId: item.segmentId,
      });
      this.emit({
        type: 'session.playback',
        channel: this.channel,
        segmentId: item.segmentId,
        status: 'failed',
      });
    } else if (item.status === 'done') {
      this.emit({
        type: 'session.playback',
        channel: this.channel,
        segmentId: item.segmentId,
        status: 'done',
      });
    }
  }

  private handleLearningCard(card: LearningCard): void {
    this.metrics.learningCards += 1;
    this.emit({
      type: 'session.learning_card',
      channel: this.channel,
      card: card as unknown as Record<string, unknown>,
    });
  }

  /** text.translate 的朗读（new 模式走 TTS 队列，与定稿朗读同一条队）。 */
  enqueueTextTts(input: { segmentId: string; text: string; language: string }): void {
    if (this.shadow || this.closed) return;
    this.metrics.ttsEnqueued += 1;
    this.ttsQueue.enqueue({
      segmentId: input.segmentId,
      text: input.text,
      language: input.language,
      voice: this.opts.voiceName,
    });
  }

  notifyPlaybackStarted(segmentId: string, estimatedDurationMs?: number): void {
    this.ttsQueue.notifyPlaybackStarted(segmentId, estimatedDurationMs);
    this.engine.setPlaybackActive(true, this.channel);
  }

  notifyPlaybackEnded(segmentId: string): void {
    this.ttsQueue.notifyPlaybackEnded(segmentId);
    if (!this.ttsQueue.shouldSuppressRecognition().suppress) {
      this.engine.setPlaybackActive(false, this.channel);
    }
  }

  notifyPlaybackError(segmentId: string, error: string): void {
    this.ttsQueue.notifyPlaybackError(segmentId, error);
    if (!this.ttsQueue.shouldSuppressRecognition().suppress) {
      this.engine.setPlaybackActive(false, this.channel);
    }
  }

  healthSnapshot(): SessionHealthSnapshot & {
    pipeline: string;
    channel: 'A' | 'B';
    echoGatedFrames: number;
    playingSegmentId: string | null;
  } {
    const snapshot = summarizeHealth({
      monitor: this.perf,
      link: this.link,
      audioBuffer: this.audioBuffer as BoundedAudioBuffer<unknown>,
      requests: this.requests,
    });
    // 引擎侧丢帧（队列溢出/回声门 stale）也并入可见 droppedFrames。
    const engineDropped = this.engine.getStats().droppedFrames;
    return {
      ...snapshot,
      droppedFrames: snapshot.droppedFrames + engineDropped,
      pipeline: this.shadow ? 'live-shadow' : 'live-new',
      channel: this.channel,
      echoGatedFrames: this.engine.getStats().echoGatedFrames,
      playingSegmentId: this.ttsQueue.currentItem?.segmentId ?? null,
    };
  }

  private pushHealth(force: boolean): void {
    if (!this.started || this.closed) return;
    const health = this.healthSnapshot();
    if (this.shadow) return; // shadow 只在定稿时记 metrics，不刷健康日志。
    if (!force && health.status === this.lastHealthStatus && health.droppedFrames === 0) {
      // 状态没变也每 1.5s 推一次（方案 §3.6），前端据此显示存活状态。
    }
    this.lastHealthStatus = health.status;
    this.emit({ type: 'session.health', ...health });
  }

  getMetrics(): LivePipelineMetrics {
    return {
      ...this.metrics,
      segmentEvents: { ...this.metrics.segmentEvents },
      // metrics.droppedFrames 已含引擎 dropped 事件 + 有界缓冲丢帧；
      // 此前再加一遍引擎计数，丢帧数翻倍误报（shadow 核验实测）。
      droppedFrames: this.metrics.droppedFrames,
      echoGatedFrames: this.engine.getStats().echoGatedFrames,
    };
  }

  getTimelineStats() {
    return this.timeline.getStats();
  }

  private handleError(err: Error): void {
    this.metrics.errors += 1;
    if (this.shadow) return; // shadow 只在定稿时记 metrics，不刷健康日志。
    if (!this.fallbackFired && this.started && !this.closed) {
      this.fallbackFired = true;
      try {
        this.opts.onFallback(String(err?.message || err));
      } catch {}
    }
  }

  async close(drainMs = 350): Promise<void> {
    if (this.closed) return;
    // 阿语整句路：先把缓冲音频冲刷识别（FINAL 在 endSegment 内回），
    // 否则关会话时最后一句永远识别不出来（closed 后事件被丢）。
    let flushedSegment = false;
    if (
      this.opts.sourceLanguage.toLowerCase().startsWith('ar') &&
      this.speechSinceFlush &&
      this.router.endSegment
    ) {
      this.speechSinceFlush = false;
      flushedSegment = true;
      try {
        await Promise.race([
          this.router.endSegment(this.pipelineSessionId),
          new Promise((r) => setTimeout(r, 10_000)),
        ]);
      } catch {}
    }
    // 先定稿残留片段（触发 LEVEL 3 → 翻译 → 落库回调），再拆链路。
    try {
      this.segmentManager.endSession();
    } catch {}
    if (flushedSegment) {
      // 等最后一句翻译定稿（最多 2.5 秒），不让它随拆链路丢失。
      const finalsBefore = this.metrics.finals + this.metrics.corrections;
      for (let i = 0; i < 25; i++) {
        if (this.metrics.finals + this.metrics.corrections > finalsBefore) break;
        await new Promise((r) => setTimeout(r, 100));
      }
    } else if (drainMs > 0) {
      await new Promise((r) => setTimeout(r, Math.min(drainMs, 650)));
    }
    this.closed = true;
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.tickTimer = null;
    this.healthTimer = null;
    try {
      this.ttsQueue.clear();
    } catch {}
    try {
      this.translation.endSession(this.pipelineSessionId);
    } catch {}
    try {
      await this.router.endSession(this.pipelineSessionId);
    } catch {}
    try {
      await this.router.close();
    } catch {}
    try {
      this.engine.close();
    } catch {}
    this.link.close();
    this.started = false;
  }
}
