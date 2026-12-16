/**
 * Server-side pre-connect / reconnect audio buffering policy.
 * Keep only recent speech: replaying stale audio after a reconnect adds latency
 * and makes the interpreter appear to translate speech that happened seconds ago.
 */
export const LIVE_PENDING_AUDIO_MAX_AGE_MS = 400;
export const LIVE_PENDING_AUDIO_MAX_FRAMES = 50;

export function isFreshPendingAudioFrame(
  queuedAtMs: number,
  nowMs = Date.now(),
  maxAgeMs = LIVE_PENDING_AUDIO_MAX_AGE_MS,
): boolean {
  return (
    Number.isFinite(queuedAtMs) &&
    Number.isFinite(nowMs) &&
    Number.isFinite(maxAgeMs) &&
    queuedAtMs >= 0 &&
    nowMs >= queuedAtMs &&
    nowMs - queuedAtMs <= Math.max(0, maxAgeMs)
  );
}
