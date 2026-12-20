/**
 * Measure latency from the first audible input frame of the active utterance,
 * not from the last 20ms microphone packet. Using lastAudioAt alone makes a
 * continuously streaming microphone report near-zero latency for every turn.
 */
export function resolveTurnElapsedMs(
  firstAudibleAt: number,
  now: number,
  fallbackLastAudioAt = now,
): number {
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const startAt = Number.isFinite(firstAudibleAt) && firstAudibleAt > 0
    ? firstAudibleAt
    : Number.isFinite(fallbackLastAudioAt) && fallbackLastAudioAt > 0
      ? fallbackLastAudioAt
      : safeNow;

  return Math.max(0, safeNow - startAt);
}
