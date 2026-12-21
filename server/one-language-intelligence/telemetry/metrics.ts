/**
 * ONE-ULI Stage-Separated Telemetry Collector
 *
 * Strictly separates audio capture/network, queue wait, ASR inference,
 * semantic analysis, translation inference, stabilization, and end-to-end milestones.
 * Reports exact P50, P90, P95, and P99 latencies without conflating stages.
 */
import type { PercentileStats, StageLatencyBreakdown } from '../types.ts';

export type LatencyMetricKey = keyof StageLatencyBreakdown;

export function computePercentiles(samples: ReadonlyArray<number>): PercentileStats {
  if (samples.length === 0) {
    return { count: 0, minMs: 0, meanMs: 0, p50Ms: 0, p90Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
  }
  const sorted = [...samples].filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (sorted.length === 0) {
    return { count: 0, minMs: 0, meanMs: 0, p50Ms: 0, p90Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
  }
  const pick = (p: number): number => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(3));
  };
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    minMs: Number(sorted[0].toFixed(3)),
    meanMs: Number((sum / sorted.length).toFixed(3)),
    p50Ms: pick(50),
    p90Ms: pick(90),
    p95Ms: pick(95),
    p99Ms: pick(99),
    maxMs: Number(sorted[sorted.length - 1].toFixed(3)),
  };
}

export class UliTelemetryCollector {
  private readonly maxSamplesPerMetric: number;
  private readonly series = new Map<LatencyMetricKey, number[]>();
  private readonly counters = new Map<string, number>();

  constructor(maxSamplesPerMetric = 2000) {
    this.maxSamplesPerMetric = Math.max(50, maxSamplesPerMetric);
  }

  recordStage(key: LatencyMetricKey, durationMs: number): void {
    if (!Number.isFinite(durationMs) || durationMs < 0) return;
    let arr = this.series.get(key);
    if (!arr) {
      arr = [];
      this.series.set(key, arr);
    }
    arr.push(durationMs);
    if (arr.length > this.maxSamplesPerMetric) {
      arr.shift();
    }
  }

  recordBreakdown(breakdown: StageLatencyBreakdown): void {
    for (const [k, v] of Object.entries(breakdown)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        this.recordStage(k as LatencyMetricKey, v);
      }
    }
  }

  incrementCounter(name: string, delta = 1): void {
    this.counters.set(name, (this.counters.get(name) ?? 0) + delta);
  }

  getMetricPercentiles(key: LatencyMetricKey): PercentileStats {
    return computePercentiles(this.series.get(key) ?? []);
  }

  snapshot(): {
    latencies: Partial<Record<LatencyMetricKey, PercentileStats>>;
    counters: Record<string, number>;
    memoryRssMb: number;
  } {
    const latencies: Partial<Record<LatencyMetricKey, PercentileStats>> = {};
    for (const [k, vals] of this.series.entries()) {
      latencies[k] = computePercentiles(vals);
    }
    const counters: Record<string, number> = {};
    for (const [k, v] of this.counters.entries()) {
      counters[k] = v;
    }
    return {
      latencies,
      counters,
      memoryRssMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(2)),
    };
  }

  reset(): void {
    this.series.clear();
    this.counters.clear();
  }
}
