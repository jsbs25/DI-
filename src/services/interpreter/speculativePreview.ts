/**
 * Bounded cadence for speculative translation previews.
 *
 * Browser SpeechRecognition may emit many interim updates per second. The preview
 * translator works on cumulative text, so one trailing sample per second keeps the
 * UI responsive without opening a model request for every phoneme-level update.
 */
export const SPECULATIVE_PREVIEW_DEBOUNCE_MS = 180;
export const SPECULATIVE_PREVIEW_MIN_INTERVAL_MS = 1_000;

export function resolveSpeculativePreviewDelay(
  lastSentAt: number,
  now = Date.now(),
): number {
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const safeLastSentAt = Number.isFinite(lastSentAt) ? lastSentAt : 0;
  const elapsed = safeLastSentAt > 0 ? Math.max(0, safeNow - safeLastSentAt) : Number.POSITIVE_INFINITY;
  const throttleRemaining = Number.isFinite(elapsed)
    ? Math.max(0, SPECULATIVE_PREVIEW_MIN_INTERVAL_MS - elapsed)
    : 0;

  return Math.max(SPECULATIVE_PREVIEW_DEBOUNCE_MS, throttleRemaining);
}
