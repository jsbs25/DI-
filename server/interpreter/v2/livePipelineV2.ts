/**
 * ONE LIVE TRANSLATION v2 — Isolated Real-Time Pipeline Orchestrator
 *
 * Connects:
 *   Sequenced Binary Audio Intake -> Acoustic VAD & Gap Telemetry
 *   -> Authoritative Streaming ASR (existing Gemini Live / Transcribe Live providers)
 *   -> StreamingSegmentLedger (Phase 2)
 *   -> SemanticSegmenter (Phase 3)
 *   -> TranslationContextEngine (Phase 4)
 *   -> Ordered Wire Updates + DB Persistence (Phase 6)
 *   -> V2TelemetryCollector (Phase 7)
 *
 * Strictly opt-in (`pipelineVersion: 'v2'` or `ONE_LIVE_PIPELINE=v2`).
 * Preserves all existing providers, DB schema, and legacy fallback compatibility.
 */
import { StreamingSegmentLedger } from './segmentLedger.ts';
import { SemanticSegmenter } from './semanticSegmenter.ts';
import {
  TranslationContextEngine,
  type TranslationProviderFn,
} from './translationContextEngine.ts';
import { V2TelemetryCollector } from './telemetry.ts';
import type {
  AsrInputEvent,
  SemanticSegmentEmission,
  TranslationOutputEvent,
  V2SegmentationConfig,
  V2SegmentWirePayload,
  V2TelemetrySnapshot,
} from './types.ts';

export interface LivePipelineV2Options {
  sessionId: string;
  sessionOriginMs: number;
  targetLanguageA: string;
  targetLanguageB?: string;
  segmentationConfig?: V2SegmentationConfig;
  glossary?: Record<string, string>;
  /** Optional custom translator adapter (defaults to existing `translateTextUniversal`). */
  translationProvider?: TranslationProviderFn;
  /** Emits structured v2 segment state updates to WebSocket / frontend store. */
  onWireUpdate: (payload: V2SegmentWirePayload) => void;
  /** Persists finalized/revised segments into existing interpreterDb without duplicates. */
  onFinalizedSegment?: (event: TranslationOutputEvent) => void;
  /** Optional latency metric hook. */
  onLatencyMetric?: (metric: string, latencyMs: number) => void;
  /** Disable internal setInterval when driven deterministically in tests. */
  manualClock?: boolean;
}

export class LiveTranslationPipelineV2 {
  readonly sessionId: string;
  readonly ledger: StreamingSegmentLedger;
  readonly segmenter: SemanticSegmenter;
  readonly translator: TranslationContextEngine;
  readonly telemetry: V2TelemetryCollector;

  private readonly sessionOriginMs: number;
  private readonly onWireUpdate: (payload: V2SegmentWirePayload) => void;
  private readonly onFinalizedSegment?: (event: TranslationOutputEvent) => void;
  private readonly onLatencyMetric?: (metric: string, latencyMs: number) => void;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private speechStartByChannel = new Map<'A' | 'B', number>();
  private firstAsrRecorded = new Set<string>();
  private firstTransRecorded = new Set<string>();
  private closed = false;

  constructor(opts: LivePipelineV2Options) {
    this.sessionId = opts.sessionId;
    this.sessionOriginMs = opts.sessionOriginMs;
    this.onWireUpdate = opts.onWireUpdate;
    this.onFinalizedSegment = opts.onFinalizedSegment;
    this.onLatencyMetric = opts.onLatencyMetric;

    this.telemetry = new V2TelemetryCollector('v2');
    this.ledger = new StreamingSegmentLedger();
    this.translator = new TranslationContextEngine({
      targetLanguageA: opts.targetLanguageA,
      targetLanguageB: opts.targetLanguageB,
      glossary: opts.glossary,
      provider: opts.translationProvider,
      onOutput: (out) => this.handleTranslationOutput(out),
    });
    this.segmenter = new SemanticSegmenter({
      sessionId: opts.sessionId,
      ledger: this.ledger,
      config: opts.segmentationConfig,
      onEmission: (em) => this.handleSemanticEmission(em),
    });

    if (!opts.manualClock) {
      this.tickTimer = setInterval(() => {
        if (!this.closed) {
          this.segmenter.tick(Date.now());
        }
      }, 100);
    }
  }

  /**
   * Computes RMS directly from PCM16 LE buffer when header RMS isn't provided.
   */
  static computePcm16Rms(pcm: Buffer): number {
    const samples = Math.floor(pcm.length / 2);
    if (samples === 0) return 0;
    let sumSq = 0;
    for (let i = 0; i < samples; i++) {
      const s = pcm.readInt16LE(i * 2) / 32768;
      sumSq += s * s;
    }
    return Math.sqrt(sumSq / samples);
  }

  /**
   * Ingests a sequenced 20ms audio frame into telemetry & adaptive acoustic VAD.
   */
  ingestAudioFrame(opts: {
    channel: 'A' | 'B';
    seq: number;
    rms: number;
    nowMs?: number;
    captureLatencyMs?: number;
  }): { speechActive: boolean; dropped: number; outOfOrder: boolean } {
    if (this.closed) return { speechActive: false, dropped: 0, outOfOrder: false };
    const now = opts.nowMs ?? Date.now();
    const frameStats = this.telemetry.observeAudioFrame(opts.channel, opts.seq, opts.captureLatencyMs);
    const offsetMs = Math.max(0, now - this.sessionOriginMs);
    const { speechActive } = this.segmenter.observeAudioEnergy(opts.channel, opts.rms, now, offsetMs);
    if (speechActive && !this.speechStartByChannel.has(opts.channel)) {
      this.speechStartByChannel.set(opts.channel, now);
    }
    return { speechActive, ...frameStats };
  }

  /**
   * Feeds authoritative streaming ASR output (from Gemini Live / Transcribe Live / test harness).
   */
  ingestAsrEvent(ev: Omit<AsrInputEvent, 'sessionId'>): void {
    if (this.closed) return;
    const now = ev.timestampMs;
    const activeBefore = this.ledger.getActiveSegment(ev.channel);
    this.segmenter.handleAsrEvent({
      ...ev,
      sessionId: this.sessionId,
      audioOffsetMs: ev.audioOffsetMs ?? Math.max(0, now - this.sessionOriginMs),
    });

    const activeAfter = this.ledger.getActiveSegment(ev.channel);
    const segId = activeAfter?.segmentId || activeBefore?.segmentId;
    if (segId && !this.firstAsrRecorded.has(segId)) {
      this.firstAsrRecorded.add(segId);
      const speechStart = this.speechStartByChannel.get(ev.channel) ?? now;
      const lat = Math.max(0, now - speechStart);
      this.telemetry.recordFirstTranscriptionLatency(lat);
      this.onLatencyMetric?.('first_source_transcript_ms', lat);
    }
  }

  /**
   * Deterministic tick entry point (used by tests & internal 100ms timer).
   */
  tick(nowMs: number): void {
    if (!this.closed) {
      this.segmenter.tick(nowMs);
    }
  }

  /**
   * Updates target language on a channel when user swaps languages mid-session.
   */
  setTargetLanguage(channel: 'A' | 'B', targetLanguage: string): void {
    this.translator.setTargetLanguage(channel, targetLanguage);
  }

  addGlossaryTerm(sourceTerm: string, targetTerm: string): void {
    this.translator.addGlossaryTerm(sourceTerm, targetTerm);
  }

  /**
   * Flushes any in-progress utterance on channel close / explicit turn-end.
   */
  flushChannel(channel: 'A' | 'B', nowMs = Date.now(), reason: 'session-close' | 'provider-final' = 'session-close'): void {
    this.segmenter.flushChannel(channel, nowMs, reason);
  }

  getTelemetrySnapshot(): V2TelemetrySnapshot {
    const ledgerStats = this.ledger.getStats();
    const trStats = this.translator.getStats();
    this.telemetry.syncEngineCounts({
      duplicatesPrevented: ledgerStats.duplicatesPrevented,
      provisionalAborts: trStats.provisionalAborts,
      cachePromotions: trStats.cachePromotions,
      finalizedSegments: ledgerStats.finalizedSegments,
      revisionsApplied: ledgerStats.revisionsApplied,
    });
    return this.telemetry.snapshot();
  }

  close(nowMs = Date.now()): void {
    if (this.closed) return;
    this.flushChannel('A', nowMs, 'session-close');
    this.flushChannel('B', nowMs, 'session-close');
    this.closed = true;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.translator.dispose();
  }

  private handleSemanticEmission(em: SemanticSegmentEmission): void {
    if (em.level === 3) {
      this.speechStartByChannel.delete(em.channel);
    }
    void this.translator.handleSegmentEmission(em);
  }

  private handleTranslationOutput(out: TranslationOutputEvent): void {
    if (out.translatedText && !this.firstTransRecorded.has(out.segmentId)) {
      this.firstTransRecorded.add(out.segmentId);
      const lat = Math.max(0, out.latencyMs);
      this.telemetry.recordFirstTranslationLatency(lat);
      this.onLatencyMetric?.('first_translated_transcript_ms', lat);
    }

    if (out.isFinalized && !out.isRevision) {
      const segDuration = Math.max(0, out.endMs - out.startMs);
      const finalLat = Math.max(0, out.latencyMs);
      this.telemetry.recordFinalSentenceLatency(finalLat);
      this.onLatencyMetric?.('final_sentence_latency_ms', finalLat);
      void segDuration;
    }

    const wire: V2SegmentWirePayload = {
      type: 'session.segment.update',
      pipelineVersion: 'v2',
      channel: out.channel,
      segmentId: out.segmentId,
      sequenceNumber: out.sequenceNumber,
      version: out.version,
      speakerId: out.speakerId,
      speakerLabel: out.speakerLabel,
      sourceLanguage: out.sourceLanguage,
      targetLanguage: out.targetLanguage,
      sourceText: out.sourceText,
      translatedText: out.translatedText,
      state: out.state,
      isFinalized: out.isFinalized,
      isRevision: out.isRevision,
      startMs: out.startMs,
      endMs: out.endMs,
      confidence: out.confidence,
      provider: out.provider,
      reason: out.reason,
    };

    this.onWireUpdate(wire);

    if (out.isFinalized) {
      this.onFinalizedSegment?.(out);
    }
  }
}
