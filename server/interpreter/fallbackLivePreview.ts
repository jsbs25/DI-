/**
 * Coalesce interim ASR updates before starting a speculative translation stream.
 * A first preview is allowed quickly; subsequent streams are limited to one
 * request per second per fallback channel. The server emits the latest text
 * captured when the timer fires, not every phoneme-level ASR event.
 */
export const FALLBACK_PREVIEW_DEBOUNCE_MS = 180;
export const FALLBACK_PREVIEW_MIN_INTERVAL_MS = 1_000;

export function resolveFallbackPreviewDelay(lastSentAt: number, now = Date.now()): number {
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const safeLastSentAt = Number.isFinite(lastSentAt) ? lastSentAt : 0;
  if (safeLastSentAt <= 0) return FALLBACK_PREVIEW_DEBOUNCE_MS;
  const elapsed = Math.max(0, safeNow - safeLastSentAt);
  return Math.max(FALLBACK_PREVIEW_DEBOUNCE_MS, FALLBACK_PREVIEW_MIN_INTERVAL_MS - elapsed);
}
