import { createHash } from 'node:crypto';

export type RouterLane = 'terminal' | 'cache' | 'fast-tool' | 'core-stream' | 'gateway';

interface CachedHubResponse {
  expiresAt: number;
  text: string;
  sources?: Array<{ id: string; index: number; title: string; url: string; domain: string; snippet: string }>;
  followups?: string[];
  lane: RouterLane;
}

interface LaneMetric {
  count: number;
  errors: number;
  avgLatencyMs: number;
}

const CACHE_MAX = 220;
const responseCache = new Map<string, CachedHubResponse>();

const laneMetrics: Record<RouterLane, LaneMetric> = {
  terminal: { count: 0, errors: 0, avgLatencyMs: 0 },
  cache: { count: 0, errors: 0, avgLatencyMs: 0 },
  'fast-tool': { count: 0, errors: 0, avgLatencyMs: 0 },
  'core-stream': { count: 0, errors: 0, avgLatencyMs: 0 },
  gateway: { count: 0, errors: 0, avgLatencyMs: 0 },
};

let cacheHits = 0;
let cacheMisses = 0;
const startedAtMs = Date.now();

export function recordLaneResult(lane: RouterLane, latencyMs: number, ok = true): void {
  const m = laneMetrics[lane];
  m.count += 1;
  if (!ok) m.errors += 1;
  const safeMs = Math.max(1, Math.round(latencyMs));
  m.avgLatencyMs = m.count === 1 ? safeMs : Math.round(m.avgLatencyMs * 0.72 + safeMs * 0.28);
}

export function buildHubCacheKey(params: {
  subjectKey: string;
  prompt: string;
  mode: string;
  lang: 'zh' | 'en';
  webSearch: string;
}): string {
  const normalized = params.prompt.trim().toLowerCase().replace(/\s+/g, ' ');
  return createHash('sha1')
    .update(`${params.subjectKey}::${params.lang}::${params.mode}::${params.webSearch}::${normalized}`)
    .digest('hex')
    .slice(0, 20);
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
    lanes: { ...laneMetrics },
  };
}
