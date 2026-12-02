/**
 * ONE AI CENTER 2.0 · Live Per-Tool Performance Metrics (Phase 2 & 8)
 *
 * Tracks real runtime execution count, successes, failures, retries, active calls,
 * rolling P50/P95/P99 latency (ms), and last status/error for every tool.
 */

export interface ToolMetricsSnapshot {
  invocations: number;
  successes: number;
  failures: number;
  retries: number;
  activeCalls: number;
  successRate: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  lastDurationMs: number | null;
  lastStatus: 'idle' | 'running' | 'succeeded' | 'failed';
  lastError: string | null;
  lastInvokedAt: string | null;
}

interface MutableToolMetrics {
  invocations: number;
  successes: number;
  failures: number;
  retries: number;
  activeCalls: number;
  totalMs: number;
  samples: number[];
  lastDurationMs: number | null;
  lastStatus: 'idle' | 'running' | 'succeeded' | 'failed';
  lastError: string | null;
  lastInvokedAt: string | null;
}

const MAX_SAMPLES = 200;
const metricsByTool = new Map<string, MutableToolMetrics>();

function getOrCreate(toolName: string): MutableToolMetrics {
  let m = metricsByTool.get(toolName);
  if (!m) {
    m = {
      invocations: 0,
      successes: 0,
      failures: 0,
      retries: 0,
      activeCalls: 0,
      totalMs: 0,
      samples: [],
      lastDurationMs: null,
      lastStatus: 'idle',
      lastError: null,
      lastInvokedAt: null,
    };
    metricsByTool.set(toolName, m);
  }
  return m;
}

export function markToolExecutionStart(toolName: string): void {
  const m = getOrCreate(toolName);
  m.activeCalls += 1;
  m.lastStatus = 'running';
  m.lastInvokedAt = new Date().toISOString();
}

export function recordToolExecutionResult(params: {
  toolName: string;
  ok: boolean;
  durationMs: number;
  retries?: number;
  error?: string | null;
}): void {
  const m = getOrCreate(params.toolName);
  m.activeCalls = Math.max(0, m.activeCalls - 1);
  m.invocations += 1;
  if (params.ok) m.successes += 1;
  else m.failures += 1;
  if (params.retries && params.retries > 0) m.retries += params.retries;

  const d = Math.max(0, Number.isFinite(params.durationMs) ? Math.round(params.durationMs) : 0);
  m.totalMs += d;
  m.lastDurationMs = d;
  m.samples.push(d);
  if (m.samples.length > MAX_SAMPLES) {
    m.samples.splice(0, m.samples.length - MAX_SAMPLES);
  }
  m.lastStatus = params.ok ? 'succeeded' : 'failed';
  m.lastError = params.ok ? null : params.error ? String(params.error).slice(0, 240) : 'tool_failed';
  m.lastInvokedAt = new Date().toISOString();
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

export function getToolMetrics(toolName: string): ToolMetricsSnapshot {
  const m = metricsByTool.get(toolName);
  if (!m) {
    return {
      invocations: 0,
      successes: 0,
      failures: 0,
      retries: 0,
      activeCalls: 0,
      successRate: 1,
      avgMs: 0,
      p50Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      lastDurationMs: null,
      lastStatus: 'idle',
      lastError: null,
      lastInvokedAt: null,
    };
  }
  const sorted = [...m.samples].sort((a, b) => a - b);
  return {
    invocations: m.invocations,
    successes: m.successes,
    failures: m.failures,
    retries: m.retries,
    activeCalls: m.activeCalls,
    successRate: m.invocations > 0 ? Number((m.successes / m.invocations).toFixed(4)) : 1,
    avgMs: m.invocations > 0 ? Number((m.totalMs / m.invocations).toFixed(2)) : 0,
    p50Ms: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    p99Ms: percentile(sorted, 0.99),
    lastDurationMs: m.lastDurationMs,
    lastStatus: m.activeCalls > 0 ? 'running' : m.lastStatus,
    lastError: m.lastError,
    lastInvokedAt: m.lastInvokedAt,
  };
}

export function getAllToolMetrics(): Record<string, ToolMetricsSnapshot> {
  const out: Record<string, ToolMetricsSnapshot> = {};
  for (const name of metricsByTool.keys()) {
    out[name] = getToolMetrics(name);
  }
  return out;
}
