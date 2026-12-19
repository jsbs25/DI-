/**
 * ONE World-Class Real-Time Interpretation Engine (V3) — Unified Orchestrator
 *
 * Brings together:
 * - AdaptiveAudioQueue (20/40/60/100ms + dual size/TTL drop-stale-on-reconnect)
 * - UnifiedAsrRouter (Gemini Live primary + sherpa-onnx + Qwen3-ASR adapters)
 * - BoundedClassroomContextEngine (rolling turns + topic + Arabic glossary + entities)
 * - SubtitleStateMachineV3 (PROVISIONAL -> STABLE -> FINAL, epoch/version monotonic)
 * - MultiModelTranslationRouter (confidence/dialect/glossary/cost-gated routing)
 * - Shadow Mode Comparator (observes legacy finals vs V3 without interfering with legacy output)
 *
 * Safety invariants:
 * - In `shadow` mode: NEVER emits user-facing subtitle updates or DB persistence callbacks.
 *   Only emits read-only shadow telemetry snapshots so legacy production behavior is untouched.
 * - In `v3` mode: Emits authoritative `session.segment.update` events and falls back to legacy
 *   via `onFallback` if an unrecoverable pipeline error occurs.
 */
import { AdaptiveAudioQueue } from './adaptiveAudioQueue.ts';
import { UnifiedAsrRouter } from './asrProviderRouter.ts';
import { BoundedClassroomContextEngine } from './classroomContextEngine.ts';
import { MultiModelTranslationRouter } from './multiModelRouter.ts';
import { SubtitleStateMachineV3 } from './subtitleStateMachine.ts';
import type {
  AdaptiveAudioPolicyConfig,
  AsrStreamEventV3,
  EngineRolloutMode,
  GlossaryEntryV3,
  ShadowComparisonSnapshot,
  SubtitleSegmentV3,
  SubtitleWireEventV3,
  TranslationExecutorFn,
} from './types.ts';

export interface InterpreterEngineV3Options {
  sessionId: string;
  mode: Exclude<EngineRolloutMode, 'legacy'>;
  targetLanguageA: string;
  targetLanguageB?: string;
  classroomTopic?: string;
  glossary?: GlossaryEntryV3[];
  initialEpoch?: number;
  audioPolicy?: Partial<AdaptiveAudioPolicyConfig>;
  translationExecutor?: TranslationExecutorFn;
  /** Emitted ONLY in `v3` mode (suppressed in `shadow` mode). */
  onWireUpdate?: (event: SubtitleWireEventV3) => void;
  /** Emitted ONLY in `v3` mode when a segment reaches FINAL or post-final revision. */
  onFinalizedSegment?: (segment: SubtitleSegmentV3) => void;
  /** Emitted in both `shadow` and `v3` modes for observability & comparison. */
  onShadowSnapshot?: (snapshot: ShadowComparisonSnapshot) => void;
  /** Called once if V3 encounters an unrecoverable failure in `v3` mode. */
  onFallbackToLegacy?: (reason: string) => void;
}

function meanOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((a, b) => a + b, 0);
  return Math.round(sum / values.length);
}

export class InterpreterEngineV3 {
  readonly sessionId: string;
  readonly mode: Exclude<EngineRolloutMode, 'legacy'>;
  readonly context: BoundedClassroomContextEngine;
  readonly subtitles: SubtitleStateMachineV3;
  readonly asrRouter: UnifiedAsrRouter;
  readonly translationRouter: MultiModelTranslationRouter;
  readonly audioQueue: AdaptiveAudioQueue;

  private readonly targetByChannel: Record<'A' | 'B', string>;
  private readonly onWireUpdate?: (event: SubtitleWireEventV3) => void;
  private readonly onFinalizedSegment?: (segment: SubtitleSegmentV3) => void;
  private readonly onShadowSnapshot?: (snapshot: ShadowComparisonSnapshot) => void;
  private readonly onFallbackToLegacy?: (reason: string) => void;

  private readonly speechStartMsByChannel = new Map<'A' | 'B', number>();
  private readonly firstSourceLatencies: number[] = [];
  private readonly firstTranslationLatencies: number[] = [];
  private readonly stableLatencies: number[] = [];
  private readonly finalLatencies: number[] = [];
  private readonly dialectCounts: Record<string, number> = {};
  private glossaryMatchCount = 0;

  private legacyFinalCount = 0;
  private lastLegacyFinal?: { source: string; translated: string };
  private lastV3Final?: {
    source: string;
    translated: string;
    dialect: SubtitleSegmentV3['detectedDialect'];
    state: SubtitleSegmentV3['subtitleState'];
  };

  private fallbackTriggered = false;
  private closed = false;
  private pendingTranslations = new Set<Promise<void>>();

  constructor(opts: InterpreterEngineV3Options) {
    this.sessionId = opts.sessionId;
    this.mode = opts.mode;
    this.targetByChannel = {
      A: opts.targetLanguageA || 'zh',
      B: opts.targetLanguageB || 'ar',
    };
    this.onWireUpdate = opts.onWireUpdate;
    this.onFinalizedSegment = opts.onFinalizedSegment;
    this.onShadowSnapshot = opts.onShadowSnapshot;
    this.onFallbackToLegacy = opts.onFallbackToLegacy;

    this.context = new BoundedClassroomContextEngine({
      classroomTopic: opts.classroomTopic,
      glossary: opts.glossary,
    });
    this.subtitles = new SubtitleStateMachineV3(opts.initialEpoch ?? 1);
    this.asrRouter = new UnifiedAsrRouter();
    this.translationRouter = new MultiModelTranslationRouter(opts.translationExecutor);
    this.audioQueue = new AdaptiveAudioQueue(opts.audioPolicy);
  }

  updateClassroomPreferences(prefs: {
    classroomTopic?: string;
    glossary?: GlossaryEntryV3[];
    targetLanguageA?: string;
    targetLanguageB?: string;
  }): void {
    if (typeof prefs.classroomTopic === 'string') {
      this.context.setClassroomTopic(prefs.classroomTopic);
    }
    if (Array.isArray(prefs.glossary)) {
      this.context.setGlossary(prefs.glossary);
    }
    if (prefs.targetLanguageA) {
      this.targetByChannel.A = prefs.targetLanguageA;
    }
    if (prefs.targetLanguageB) {
      this.targetByChannel.B = prefs.targetLanguageB;
    }
  }

  /**
   * Handles reconnect / language swap: advances epoch so stale traffic is dropped,
   * and purges expired audio frames from the adaptive queue.
   */
  handleReconnect(nowMs = Date.now()): { nextEpoch: number; droppedStaleAudioFrames: number } {
    const nextEpoch = this.subtitles.advanceEpoch();
    const droppedStaleAudioFrames = this.audioQueue.purgeStaleOnReconnect(nowMs, 300);
    this.speechStartMsByChannel.clear();
    return { nextEpoch, droppedStaleAudioFrames };
  }

  /**
   * Observes incoming PCM16 audio frames for adaptive packetization, TTL eviction,
   * and speech onset latency anchoring.
   */
  ingestAudioFrame(opts: {
    channel: 'A' | 'B';
    pcm16: Buffer;
    sampleRate: number;
    seq: number;
    rms: number;
    nowMs?: number;
    rttMs?: number;
  }): ReturnType<AdaptiveAudioQueue['drainReadyPackets']> {
    if (this.closed) return [];
    const now = opts.nowMs ?? Date.now();
    if (typeof opts.rttMs === 'number') {
      this.audioQueue.observeNetworkRtt(opts.rttMs);
    }
    if (opts.rms >= 0.015 && !this.speechStartMsByChannel.has(opts.channel)) {
      this.speechStartMsByChannel.set(opts.channel, now);
    }
    this.audioQueue.pushFrame(
      {
        pcm16: opts.pcm16,
        sampleRate: opts.sampleRate,
        capturedAtMs: now,
        seq: opts.seq,
        rms: opts.rms,
      },
      now,
    );
    return this.audioQueue.drainReadyPackets(now);
  }

  /**
   * Records a legacy engine final utterance so Shadow Mode can emit side-by-side comparison metrics.
   */
  observeLegacyFinal(sourceText: string, translatedText: string): void {
    this.legacyFinalCount += 1;
    this.lastLegacyFinal = {
      source: String(sourceText || '').trim().slice(0, 220),
      translated: String(translatedText || '').trim().slice(0, 220),
    };
    this.emitShadowSnapshotSafe();
  }

  /**
   * Ingests a streaming ASR event from Gemini Live, Transcribe Live, Qwen3-ASR, or evaluation harness.
   */
  ingestAsrEvent(ev: AsrStreamEventV3): SubtitleSegmentV3 | null {
    if (this.closed) return null;
    try {
      const targetLanguage = this.targetByChannel[ev.channel] || 'zh';
      const ctx = this.context.buildPromptContext({
        sourceText: ev.text,
        sourceLanguage: ev.sourceLanguage,
        targetLanguage,
        preserveKeyArabicTerms: ev.isFinal,
      });

      const updated = this.subtitles.ingestSourceUpdate({
        sessionEpoch: ev.sessionEpoch,
        channel: ev.channel,
        providerSegmentId: ev.providerSegmentId,
        text: ev.text,
        isDelta: ev.isDelta,
        isFinal: ev.isFinal,
        isCorrection: ev.isCorrection,
        sourceLanguage: ev.sourceLanguage,
        targetLanguage,
        detectedDialect: ctx.dialect,
        glossaryHits: ctx.glossaryHits,
        speakerId: ev.speakerId || (ev.channel === 'B' ? 'spk_b' : 'spk_a'),
        speakerLabel: ev.speakerLabel || (ev.channel === 'B' ? 'Lecturer' : 'Speaker'),
        confidence: typeof ev.confidence === 'number' ? ev.confidence : 0.88,
        provider: ev.providerId,
        timestampMs: ev.timestampMs,
        audioOffsetMs: ev.audioOffsetMs ?? 0,
      });

      if (!updated) return null;

      const { segment, shouldTranslate } = updated;
      const speechStart = this.speechStartMsByChannel.get(ev.channel) ?? ev.timestampMs;

      if (segment.version === 1) {
        this.pushBounded(this.firstSourceLatencies, Math.max(0, ev.timestampMs - speechStart));
      }
      if (segment.subtitleState === 'STABLE' && segment.firstStableAtMs === ev.timestampMs) {
        this.pushBounded(this.stableLatencies, Math.max(0, ev.timestampMs - speechStart));
      }
      if (segment.subtitleState === 'FINAL') {
        this.speechStartMsByChannel.delete(ev.channel);
        this.dialectCounts[segment.detectedDialect] =
          (this.dialectCounts[segment.detectedDialect] || 0) + 1;
        this.glossaryMatchCount += segment.glossaryHits.length;
      }

      if (this.mode === 'v3') {
        this.onWireUpdate?.(this.subtitles.toWireEvent(segment));
      }

      if (shouldTranslate) {
        const p = this.runTranslationForSegment(segment, speechStart, ev.timestampMs);
        this.pendingTranslations.add(p);
        void p.finally(() => this.pendingTranslations.delete(p));
      }

      return segment;
    } catch (err: any) {
      this.handleFatalError(err?.message || 'V3 ingestAsrEvent error');
      return null;
    }
  }

  /**
   * Explicitly finalizes any active utterance on a channel (e.g. turnComplete or VAD endpoint).
   */
  finalizeChannelTurn(channel: 'A' | 'B', nowMs = Date.now()): SubtitleSegmentV3 | null {
    if (this.closed) return null;
    const finalized = this.subtitles.finalizeActiveChannel(channel, nowMs);
    if (!finalized) return null;

    const speechStart = this.speechStartMsByChannel.get(channel) ?? nowMs;
    this.speechStartMsByChannel.delete(channel);
    this.dialectCounts[finalized.detectedDialect] =
      (this.dialectCounts[finalized.detectedDialect] || 0) + 1;
    this.glossaryMatchCount += finalized.glossaryHits.length;

    if (this.mode === 'v3') {
      this.onWireUpdate?.(this.subtitles.toWireEvent(finalized));
    }

    const p = this.runTranslationForSegment(finalized, speechStart, nowMs);
    this.pendingTranslations.add(p);
    void p.finally(() => this.pendingTranslations.delete(p));

    return finalized;
  }

  /**
   * Waits for all in-flight translations to settle (essential for deterministic tests & benchmarks).
   */
  async flushPendingTranslations(): Promise<void> {
    while (this.pendingTranslations.size > 0) {
      await Promise.allSettled(Array.from(this.pendingTranslations));
    }
  }

  getShadowSnapshot(): ShadowComparisonSnapshot {
    const subStats = this.subtitles.getStats();
    const trStats = this.translationRouter.getStats();
    return {
      sessionId: this.sessionId,
      mode: this.mode,
      capturedAtIso: new Date().toISOString(),
      legacyFinalCount: this.legacyFinalCount,
      v3FinalCount: subStats.finalizedSegments,
      v3ProvisionalUpdates: subStats.provisionalUpdates,
      v3StableUpdates: subStats.stableUpdates,
      v3DuplicateBlocked: subStats.duplicateBlocked,
      v3StaleEpochBlocked: subStats.staleEpochBlocked,
      v3LateAfterFinalBlocked: subStats.lateAfterFinalBlocked,
      v3FlickerEvents: subStats.flickerEvents,
      v3GlossaryMatches: this.glossaryMatchCount,
      v3DialectCounts: { ...this.dialectCounts },
      v3AvgFirstSourceMs: meanOf(this.firstSourceLatencies),
      v3AvgFirstTranslatedMs: meanOf(this.firstTranslationLatencies),
      v3AvgStableMs: meanOf(this.stableLatencies),
      v3AvgFinalMs: meanOf(this.finalLatencies),
      v3EstimatedCostUsd: trStats.totalEstimatedCostUsd,
      adaptiveQueue: this.audioQueue.getStats(),
      lastLegacyFinal: this.lastLegacyFinal,
      lastV3Final: this.lastV3Final,
    };
  }

  close(nowMs = Date.now()): void {
    if (this.closed) return;
    this.finalizeChannelTurn('A', nowMs);
    this.finalizeChannelTurn('B', nowMs);
    this.closed = true;
    this.translationRouter.dispose();
    this.audioQueue.clear();
  }

  private async runTranslationForSegment(
    segment: SubtitleSegmentV3,
    speechStartMs: number,
    triggerTimestampMs: number,
  ): Promise<void> {
    const sourceToTranslate =
      segment.subtitleState === 'FINAL'
        ? segment.sourceText
        : segment.stableSourcePrefix || segment.sourceText;

    if (!sourceToTranslate.trim()) return;

    const ctx = this.context.buildPromptContext({
      sourceText: sourceToTranslate,
      sourceLanguage: segment.sourceLanguage,
      targetLanguage: segment.targetLanguage,
      preserveKeyArabicTerms: segment.subtitleState === 'FINAL',
    });

    const { output } = await this.translationRouter.translate({
      segmentId: segment.segmentId,
      sourceText: sourceToTranslate,
      sourceLanguage: segment.sourceLanguage,
      targetLanguage: segment.targetLanguage,
      subtitleState: segment.subtitleState,
      dialect: ctx.dialect,
      confidence: segment.confidence,
      classroomTopic: this.context.getClassroomTopic(),
      contextPrompt: ctx.contextPrompt,
      glossary: this.context.getGlossary(),
      glossaryHits: ctx.glossaryHits,
      isRevision: segment.isRevision,
    });

    if (!output.ok || !output.translatedText) return;

    const finishTimestampMs = triggerTimestampMs + Math.max(0, output.latencyMs);
    const prevHadTranslation = Boolean(this.subtitles.getSegment(segment.segmentId)?.translatedText);

    const reconciled = this.subtitles.applyTranslationResult({
      segmentId: segment.segmentId,
      sessionEpoch: segment.sessionEpoch,
      expectedVersion: segment.version,
      translatedText: output.translatedText,
      detectedSourceLanguage: output.detectedSourceLanguage,
      provider: output.provider,
      modelTier: output.tier,
      isFinalTranslation: segment.subtitleState === 'FINAL',
      isRevision: segment.isRevision,
      timestampMs: finishTimestampMs,
    });

    if (!reconciled) return;

    if (!prevHadTranslation) {
      this.pushBounded(this.firstTranslationLatencies, Math.max(0, finishTimestampMs - speechStartMs));
    }

    if (reconciled.subtitleState === 'FINAL') {
      this.pushBounded(this.finalLatencies, Math.max(0, finishTimestampMs - speechStartMs));
      this.context.recordFinalizedTurn({
        segmentId: reconciled.segmentId,
        sequenceNumber: reconciled.sequenceNumber,
        speakerLabel: reconciled.speakerLabel,
        sourceLanguage: reconciled.sourceLanguage,
        targetLanguage: reconciled.targetLanguage,
        sourceText: reconciled.sourceText,
        translatedText: reconciled.translatedText,
        dialect: reconciled.detectedDialect,
        finalizedAtMs: finishTimestampMs,
      });

      this.lastV3Final = {
        source: reconciled.sourceText.slice(0, 220),
        translated: reconciled.translatedText.slice(0, 220),
        dialect: reconciled.detectedDialect,
        state: reconciled.subtitleState,
      };
    }

    if (this.mode === 'v3') {
      this.onWireUpdate?.(this.subtitles.toWireEvent(reconciled));
      if (reconciled.subtitleState === 'FINAL') {
        this.onFinalizedSegment?.(reconciled);
      }
    }

    this.emitShadowSnapshotSafe();
  }

  private emitShadowSnapshotSafe(): void {
    try {
      this.onShadowSnapshot?.(this.getShadowSnapshot());
    } catch {
      // Observability errors never disrupt translation flow
    }
  }

  private handleFatalError(reason: string): void {
    if (this.mode === 'v3' && !this.fallbackTriggered) {
      this.fallbackTriggered = true;
      this.onFallbackToLegacy?.(reason);
    }
  }

  private pushBounded(arr: number[], value: number): void {
    arr.push(value);
    if (arr.length > 256) {
      arr.shift();
    }
  }
}
