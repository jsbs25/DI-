/**
 * Bounded cadence for provisional live translation.
 *
 * The authoritative audio transport remains sequenced 20ms PCM frames. This helper
 * controls only how often cumulative ASR text is offered to the existing streaming
 * translator; it never buffers audio or waits for a full sentence.
 */
export const LIVE_CONTEXT_REFINE_INTERVAL_MS = 260;
export const LIVE_CONTEXT_REFINE_INITIAL_DELAY_MS = 70;

/** Require a meaningful two-word / two-character prefix, not a single phoneme or word. */
export function hasMeaningfulLiveRefineText(text: string): boolean {
  const clean = String(text || '').trim();
  if (!clean) return false;
  const cjkCount = (clean.match(/[\\u4E00-\\u9FFF\\u3040-\\u30FF\\uAC00-\\uD7AF]/g) || []).length;
  if (cjkCount > 0) return cjkCount >= 2;
  return clean.split(/\\s+/u).filter(Boolean).length >= 2;
}

/** First preview is prompt; later preview starts are bounded by a 260ms cadence. */
export function resolveLiveContextRefineDelay(lastStartedAtMs: number, nowMs = Date.now()): number {
  if (!Number.isFinite(nowMs) || nowMs < 0) return LIVE_CONTEXT_REFINE_INITIAL_DELAY_MS;
  if (!Number.isFinite(lastStartedAtMs) || lastStartedAtMs <= 0) return LIVE_CONTEXT_REFINE_INITIAL_DELAY_MS;
  return Math.max(0, LIVE_CONTEXT_REFINE_INTERVAL_MS - Math.max(0, nowMs - lastStartedAtMs));
}
