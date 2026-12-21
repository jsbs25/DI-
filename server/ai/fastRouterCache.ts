import { createHash } from 'node:crypto';

export type RouterLane = 'terminal' | 'cache' | 'fast-tool' | 'core-stream' | 'react-agent' | 'gateway';

interface CachedHubResponse {
  expiresAt: number;
  text: string;
  thinking?: string;
  sources?: Array<{ id: string; index: number; title: string; url: string; domain: string; snippet: string }>;
  followups?: string[];
  lane: RouterLane;
}

interface LaneMetric {
  count: number;
  errors: number;
  avgLatencyMs: number;
  avgTtftMs: number;
}

const CACHE_MAX = 280;
const LATENCY_WINDOW_MAX = 120;
const responseCache = new Map<string, CachedHubResponse>();
const recentTtftSamples: number[] = [];
const recentTotalSamples: number[] = [];
let totalToolInvocations = 0;
let totalToolErrors = 0;

const laneMetrics: Record<RouterLane, LaneMetric> = {
  terminal: { count: 0, errors: 0, avgLatencyMs: 0, avgTtftMs: 0 },
  cache: { count: 0, errors: 0, avgLatencyMs: 0, avgTtftMs: 0 },
  'fast-tool': { count: 0, errors: 0, avgLatencyMs: 0, avgTtftMs: 0 },
  'core-stream': { count: 0, errors: 0, avgLatencyMs: 0, avgTtftMs: 0 },
  'react-agent': { count: 0, errors: 0, avgLatencyMs: 0, avgTtftMs: 0 },
  gateway: { count: 0, errors: 0, avgLatencyMs: 0, avgTtftMs: 0 },
};

let cacheHits = 0;
let cacheMisses = 0;
const startedAtMs = Date.now();

function pushWindowSample(arr: number[], value: number) {
  if (!Number.isFinite(value) || value <= 0) return;
  arr.push(Math.round(value));
  if (arr.length > LATENCY_WINDOW_MAX) arr.shift();
}

function percentile(arr: number[], p: number): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function recordLaneResult(lane: RouterLane, latencyMs: number, ok = true, ttftMs?: number): void {
  const m = laneMetrics[lane] || laneMetrics['core-stream'];
  m.count += 1;
  if (!ok) m.errors += 1;
  const safeMs = Math.max(1, Math.round(latencyMs));
  m.avgLatencyMs = m.count === 1 ? safeMs : Math.round(m.avgLatencyMs * 0.72 + safeMs * 0.28);
  pushWindowSample(recentTotalSamples, safeMs);
  if (typeof ttftMs === 'number' && ttftMs > 0) {
    const safeTtft = Math.max(1, Math.round(ttftMs));
    m.avgTtftMs = m.avgTtftMs === 0 ? safeTtft : Math.round(m.avgTtftMs * 0.72 + safeTtft * 0.28);
    pushWindowSample(recentTtftSamples, safeTtft);
  }
}

export function recordHubToolTelemetry(ok: boolean): void {
  totalToolInvocations += 1;
  if (!ok) totalToolErrors += 1;
}

export function buildHubCacheKey(params: {
  subjectKey: string;
  prompt: string;
  mode: string;
  lang: 'zh' | 'en';
  webSearch: string;
  memoryFingerprint?: string;
}): string {
  const normalized = params.prompt
    .trim()
    .toLowerCase()
    .replace(/[？?！!。，,\s]+/g, ' ')
    .trim();
  const memFp = params.memoryFingerprint || 'none';
  return createHash('sha1')
    .update(`${params.subjectKey}::${params.lang}::${params.mode}::${params.webSearch}::${memFp}::${normalized}`)
    .digest('hex')
    .slice(0, 24);
}

export function getCachedHubResponse(key: string): CachedHubResponse | null {
  const hit = responseCache.get(key);
  if (!hit) {
    cacheMisses += 1;
    return null;
  }
  if (hit.expiresAt <= Date.now()) {
    responseCache.delete(key);
    cacheMisses += 1;
    return null;
  }
  // Refresh LRU order
  responseCache.delete(key);
  responseCache.set(key, hit);
  cacheHits += 1;
  return hit;
}

export function setCachedHubResponse(
  key: string,
  payload: Omit<CachedHubResponse, 'expiresAt'>,
  ttlMs = 10 * 60 * 1000
): void {
  if (!payload.text || payload.text.trim().length < 2) return;
  if (!responseCache.has(key) && responseCache.size >= CACHE_MAX) {
    const oldest = responseCache.keys().next().value;
    if (oldest !== undefined) responseCache.delete(oldest);
  }
  responseCache.set(key, {
    ...payload,
    expiresAt: Date.now() + ttlMs,
  });
}

export function getRouterTelemetrySnapshot() {
  const totalLookups = cacheHits + cacheMisses;
  const hitRatePct = totalLookups > 0 ? Math.round((cacheHits / totalLookups) * 100) : 0;
  return {
    uptimeSeconds: Math.round((Date.now() - startedAtMs) / 1000),
    cacheEntries: responseCache.size,
    cacheCapacity: CACHE_MAX,
    cacheHits,
    cacheMisses,
    hitRatePct,
    ttftP50Ms: percentile(recentTtftSamples, 50),
    ttftP95Ms: percentile(recentTtftSamples, 95),
    totalLatencyP50Ms: percentile(recentTotalSamples, 50),
    totalLatencyP95Ms: percentile(recentTotalSamples, 95),
    toolInvocations: totalToolInvocations,
    toolSuccessRatePct:
      totalToolInvocations > 0
        ? Math.round(((totalToolInvocations - totalToolErrors) / totalToolInvocations) * 100)
        : 100,
    lanes: { ...laneMetrics },
  };
}
