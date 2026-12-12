/**
 * ONE LIVE TRANSLATION v2 — Performance & Quality Telemetry Collector (Phase 7)
 *
 * Non-intrusive instrumentation for benchmarking and live diagnostics:
 * - Audio capture latency
 * - First transcription latency
 * - First translation latency
 * - Final sentence latency
 * - Dropped & out-of-order audio frames
 * - Duplicate segments prevented & stale versions rejected
 * - Process CPU & memory footprint
 */
import type { PipelineVersion, V2TelemetrySnapshot } from './types.ts';

export class V2TelemetryCollector {
  private readonly pipelineVersion: PipelineVersion;
  private readonly startCpu: NodeJS.CpuUsage;
  private framesReceived = 0;
  private framesDropped = 0;
  private outOfOrderFrames = 0;
  private lastSeqByChannel = new Map<string, number>();

  private audioCaptureLatencyMs: number[] = [];
  private firstTranscriptionLatencyMs: number[] = [];
  private firstTranslationLatencyMs: number[] = [];
  private finalSentenceLatencyMs: number[] = [];

  private duplicatesPrevented = 0;
  private staleVersionsRejected = 0;
  private provisionalAborts = 0;
  private cachePromotions = 0;
  private finalizedSegments = 0;
  private revisionsApplied = 0;

  constructor(pipelineVersion: PipelineVersion = 'v2') {
    this.pipelineVersion = pipelineVersion;
    this.startCpu = process.cpuUsage();
  }

  observeAudioFrame(channel: string, seq: number, captureLatencyMs?: number): { dropped: number; outOfOrder: boolean } {
    this.framesReceived++;
    let dropped = 0;
    let outOfOrder = false;

    const prevSeq = this.lastSeqByChannel.get(channel);
    if (typeof prevSeq === 'number') {
      if (seq <= prevSeq) {
        outOfOrder = true;
        this.outOfOrderFrames++;
      } else if (seq > prevSeq + 1) {
        dropped = seq - prevSeq - 1;
        this.framesDropped += dropped;
      }
    }
    if (typeof prevSeq !== 'number' || seq > prevSeq) {
      this.lastSeqByChannel.set(channel, seq);
    }

    if (typeof captureLatencyMs === 'number' && Number.isFinite(captureLatencyMs) && captureLatencyMs >= 0) {
      this.pushBounded(this.audioCaptureLatencyMs, captureLatencyMs);
    }

    return { dropped, outOfOrder };
  }

  recordDroppedFrames(count: number): void {
    if (count > 0) this.framesDropped += count;
  }

  recordFirstTranscriptionLatency(ms: number): void {
    if (Number.isFinite(ms) && ms >= 0) this.pushBounded(this.firstTranscriptionLatencyMs, ms);
  }

  recordFirstTranslationLatency(ms: number): void {
    if (Number.isFinite(ms) && ms >= 0) this.pushBounded(this.firstTranslationLatencyMs, ms);
  }

  recordFinalSentenceLatency(ms: number): void {
    if (Number.isFinite(ms) && ms >= 0) this.pushBounded(this.finalSentenceLatencyMs, ms);
  }

  recordDuplicatePrevented(): void {
    this.duplicatesPrevented++;
  }

  recordStaleVersionRejected(): void {
    this.staleVersionsRejected++;
  }

  syncEngineCounts(counts: {
    duplicatesPrevented?: number;
    provisionalAborts?: number;
    cachePromotions?: number;
    finalizedSegments?: number;
    revisionsApplied?: number;
  }): void {
    if (typeof counts.duplicatesPrevented === 'number') {
      this.duplicatesPrevented = Math.max(this.duplicatesPrevented, counts.duplicatesPrevented);
    }
    if (typeof counts.provisionalAborts === 'number') {
      this.provisionalAborts = counts.provisionalAborts;
    }
    if (typeof counts.cachePromotions === 'number') {
      this.cachePromotions = counts.cachePromotions;
    }
    if (typeof counts.finalizedSegments === 'number') {
      this.finalizedSegments = counts.finalizedSegments;
    }
    if (typeof counts.revisionsApplied === 'number') {
      this.revisionsApplied = counts.revisionsApplied;
    }
  }

  snapshot(): V2TelemetrySnapshot {
    const cpu = process.cpuUsage(this.startCpu);
    const mem = process.memoryUsage();
    return {
      pipelineVersion: this.pipelineVersion,
      framesReceived: this.framesReceived,
      framesDropped: this.framesDropped,
      outOfOrderFrames: this.outOfOrderFrames,
      audioCaptureLatencyMs: [...this.audioCaptureLatencyMs],
      firstTranscriptionLatencyMs: [...this.firstTranscriptionLatencyMs],
      firstTranslationLatencyMs: [...this.firstTranslationLatencyMs],
      finalSentenceLatencyMs: [...this.finalSentenceLatencyMs],
      duplicatesPrevented: this.duplicatesPrevented,
      staleVersionsRejected: this.staleVersionsRejected,
      provisionalAborts: this.provisionalAborts,
      cachePromotions: this.cachePromotions,
      finalizedSegments: this.finalizedSegments,
      revisionsApplied: this.revisionsApplied,
      cpuUserMs: Number((cpu.user / 1000).toFixed(2)),
      cpuSystemMs: Number((cpu.system / 1000).toFixed(2)),
      rssMb: Number((mem.rss / (1024 * 1024)).toFixed(2)),
      heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(2)),
    };
  }

  private pushBounded(arr: number[], value: number): void {
    arr.push(Math.round(value));
    if (arr.length > 500) arr.shift();
  }
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}
