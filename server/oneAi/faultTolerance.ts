import type { ErrorCategory } from './types.ts';

export interface UnifiedHealthSnapshot {
  id: string;
  providerId?: string;
  source: 'gateway' | 'engine_converter' | 'openrouter_free' | 'openai_compatible';
  successCount: number;
  failureCount: number;
  consecutiveFailures: number;
  circuitState: 'closed' | 'open' | 'half_open';
  cooldownUntil: number;
  lastErrorCategory?: ErrorCategory;
  lastErrorMessage?: string;
  lastLatencyMs?: number;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  updatedAt: string;
}

const MAX_NODES = 256;
const healthStore = new Map<string, UnifiedHealthSnapshot>();

export type ExternalHealthSink = (snapshot: UnifiedHealthSnapshot, event: 'success' | 'failure') => void;
let registeredSink: ExternalHealthSink | null = null;

export function registerUnifiedHealthSink(sink: ExternalHealthSink | null): void {
  registeredSink = sink;
}

function getOrCreate(
  id: string,
  source: UnifiedHealthSnapshot['source'],
  providerId?: string
): UnifiedHealthSnapshot {
  let state = healthStore.get(id);
  if (!state) {
    if (healthStore.size >= MAX_NODES) {
      const oldestKey = healthStore.keys().next().value;
      if (oldestKey) healthStore.delete(oldestKey);
    }
    state = {
      id,
      providerId,
      source,
      successCount: 0,
      failureCount: 0,
      consecutiveFailures: 0,
      circuitState: 'closed',
      cooldownUntil: 0,
      updatedAt: new Date().toISOString(),
    };
    healthStore.set(id, state);
  }
  return state;
}

export function classifyHealthError(message: string, httpStatus?: number): ErrorCategory {
  if (httpStatus === 401 || httpStatus === 403) return 'auth_invalid';
  if (httpStatus === 429) return 'rate_limited';
  if (httpStatus && httpStatus >= 500) return 'upstream_5xx';
  const low = String(message || '').toLowerCase();
  if (low.includes('429') || low.includes('rate limit') || low.includes('too many requests')) return 'rate_limited';
  if (low.includes('quota') || low.includes('insufficient')) return 'quota_exhausted';
  if (low.includes('timeout') || low.includes('timed out') || low.includes('abort')) return 'timeout';
  if (low.includes('401') || low.includes('403') || low.includes('api key')) return 'auth_invalid';
  if (low.includes('context') && (low.includes('length') || low.includes('limit'))) return 'context_overflow';
  if (low.includes('502') || low.includes('503') || low.includes('504') || low.includes('500')) return 'upstream_5xx';
  return 'network_error';
}

export function computeBackoffWithJitterMs(params: {
  attempt: number;
  baseMs?: number;
  maxMs?: number;
  retryAfterMs?: number;
  jitterRatio?: number;
  randomValue?: number;
}): number {
  const base = Math.max(50, params.baseMs ?? 400);
  const max = Math.max(base, params.maxMs ?? 20_000);
  const attempt = Math.max(0, Math.min(8, Math.floor(params.attempt)));
  const exp = Math.min(max, base * Math.pow(2, attempt));
  const jitterRatio = Math.max(0, Math.min(0.5, params.jitterRatio ?? 0.25));
  const rand = typeof params.randomValue === 'number' ? Math.max(0, Math.min(1, params.randomValue)) : Math.random();
  const jitter = exp * jitterRatio * (rand * 2 - 1);
  const computed = Math.round(Math.max(0, Math.min(max, exp + jitter)));
  if (typeof params.retryAfterMs === 'number' && params.retryAfterMs > 0) {
    return Math.min(max, Math.max(computed, Math.round(params.retryAfterMs)));
  }
  return computed;
}

export function parseRetryAfterMs(headerValue: string | null | undefined): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;
  const secs = Number(trimmed);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(120_000, Math.round(secs * 1000));
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - Date.now();
    if (delta > 0) return Math.min(120_000, delta);
  }
  return undefined;
}

export function reportExternalNodeHealth(input: {
  id: string;
  providerId?: string;
  source: UnifiedHealthSnapshot['source'];
  ok: boolean;
  latencyMs?: number;
  httpStatus?: number;
  errorCategory?: ErrorCategory;
  errorMessage?: string;
  cooldownMs?: number;
  retryAfterMs?: number;
  circuitThreshold?: number;
}): UnifiedHealthSnapshot {
  const st = getOrCreate(input.id, input.source, input.providerId);
  const now = new Date().toISOString();
  const nowMs = Date.now();
  st.source = input.source;
  if (input.providerId) st.providerId = input.providerId;
  st.updatedAt = now;

  if (input.ok) {
    st.successCount += 1;
    st.consecutiveFailures = 0;
    st.circuitState = 'closed';
    st.cooldownUntil = 0;
    st.lastErrorCategory = undefined;
    st.lastErrorMessage = undefined;
    st.lastSuccessAt = now;
    if (typeof input.latencyMs === 'number' && input.latencyMs >= 0) {
      st.lastLatencyMs = Math.round(input.latencyMs);
    }
    try { registeredSink?.({ ...st }, 'success'); } catch {}
    return { ...st };
  }

  st.failureCount += 1;
  st.consecutiveFailures += 1;
  const category = input.errorCategory || classifyHealthError(input.errorMessage || '', input.httpStatus);
  st.lastErrorCategory = category;
  st.lastErrorMessage = redactSecretsInText(String(input.errorMessage || category)).slice(0, 180);
  st.lastFailureAt = now;

  const threshold = Math.max(1, input.circuitThreshold ?? (category === 'rate_limited' || category === 'auth_invalid' ? 1 : 2));
  const defaultCooldown =
    category === 'auth_invalid'
      ? 10 * 60_000
      : category === 'quota_exhausted'
        ? 15 * 60_000
        : category === 'rate_limited'
          ? Math.max(30_000, input.retryAfterMs ?? 60_000)
          : 45_000;

  if (st.consecutiveFailures >= threshold) {
    st.circuitState = 'open';
    st.cooldownUntil = nowMs + Math.max(1_000, input.cooldownMs ?? defaultCooldown);
  } else {
    st.circuitState = 'half_open';
    st.cooldownUntil = nowMs + Math.min(15_000, Math.max(1_000, input.cooldownMs ?? 15_000));
  }

  try { registeredSink?.({ ...st }, 'failure'); } catch {}
  return { ...st };
}

export function isCircuitOpen(id: string, nowMs = Date.now()): boolean {
  const st = healthStore.get(id);
  if (!st) return false;
  if (st.cooldownUntil <= nowMs) {
    if (st.circuitState === 'open') st.circuitState = 'half_open';
    return false;
  }
  return st.circuitState === 'open' || st.cooldownUntil > nowMs;
}

export function listUnifiedHealthSnapshots(): UnifiedHealthSnapshot[] {
  const now = Date.now();
  return [...healthStore.values()].map((s) => ({
    ...s,
    circuitState: s.circuitState === 'open' && s.cooldownUntil <= now ? 'half_open' : s.circuitState,
  }));
}

export function clearUnifiedHealthForTests(): void {
  healthStore.clear();
}

export function redactSecretsInText(input: string): string {
  return String(input || '')
    .replace(/Bearer\s+[A-Za-z0-9._\-]{10,}/gi, 'Bearer [REDACTED]')
    .replace(/\b(sk|pk|rk|ghp|gho|AIza)[A-Za-z0-9_\-]{10,}\b/g, '$1_[REDACTED]')
    .replace(/api[_-]?key\s*[:=]\s*[^\s&"']+/gi, 'api_key=[REDACTED]');
}

export interface ReplaySafetyInput {
  emittedFirstByte: boolean;
  hasMutatingToolExecuted: boolean;
  idempotencyProtected: boolean;
  errorCategory?: ErrorCategory;
  abortedByClient?: boolean;
}

export function isSafeToReplayAttempt(input: ReplaySafetyInput): { safe: boolean; reason: string } {
  if (input.abortedByClient) {
    return { safe: false, reason: 'client_aborted' };
  }
  if (input.hasMutatingToolExecuted && !input.idempotencyProtected) {
    return { safe: false, reason: 'mutating_side_effect_without_idempotency' };
  }
  if (input.emittedFirstByte && input.errorCategory !== 'rate_limited') {
    return { safe: false, reason: 'partial_stream_already_emitted' };
  }
  if (input.errorCategory === 'content_filtered' || input.errorCategory === 'context_overflow') {
    return { safe: false, reason: 'deterministic_input_error_' + input.errorCategory };
  }
  return { safe: true, reason: 'safe_pre_commit_failover' };
}
