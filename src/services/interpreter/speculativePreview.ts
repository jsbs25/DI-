/**
 * Bounded cadence for speculative translation previews.
 *
 * Browser SpeechRecognition may emit many interim updates per second. A snappy 60ms
 * leading debounce gets the very first words on screen immediately, while a 280ms
 * minimum interval keeps true simultaneous translate-while-speaking fluid without
 * flooding the socket on every phoneme.
 */
export const SPECULATIVE_PREVIEW_DEBOUNCE_MS = 60;
export const SPECULATIVE_PREVIEW_MIN_INTERVAL_MS = 280;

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
