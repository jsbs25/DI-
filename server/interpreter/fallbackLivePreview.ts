/**
 * Coalesce interim ASR updates before starting a speculative translation stream.
 * A first preview is allowed quickly; subsequent streams are sampled at a bounded
 * 450ms cadence per channel. The server translates the latest cumulative hypothesis,
 * not every phoneme-level ASR event.
 */
export const FALLBACK_PREVIEW_DEBOUNCE_MS = 140;
export const FALLBACK_PREVIEW_MIN_INTERVAL_MS = 450;

export function resolveFallbackPreviewDelay(lastSentAt: number, now = Date.now()): number {
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const safeLastSentAt = Number.isFinite(lastSentAt) ? lastSentAt : 0;
  if (safeLastSentAt <= 0) return FALLBACK_PREVIEW_DEBOUNCE_MS;
  const elapsed = Math.max(0, safeNow - safeLastSentAt);
  return Math.max(FALLBACK_PREVIEW_DEBOUNCE_MS, FALLBACK_PREVIEW_MIN_INTERVAL_MS - elapsed);
}
