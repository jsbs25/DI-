/**
 * Parse the Live API GoAway countdown without assuming one SDK serialization.
 * The current SDK emits protobuf Duration strings such as "60s".
 */
export function resolveLiveGoAwayTimeLeftMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(120_000, Math.max(0, Math.round(raw)));
  }
  const value = String(raw || '').trim();
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s)?$/i.exec(value);
  if (!match) return 60_000;
  const amount = Number(match[1]);
  const unit = (match[2] || 's').toLowerCase();
  const milliseconds = unit === 'ms' ? amount : amount * 1000;
  return Math.min(120_000, Math.max(0, Math.round(milliseconds)));
}

/** Leave a small safety margin before the provider closes the old socket. */
export const LIVE_GOAWAY_RECONNECT_MARGIN_MS = 1_500;
export const LIVE_GOAWAY_IDLE_POLL_MS = 250;

/** Keep the current utterance alive until the provider deadline is near. */
export function shouldDeferLiveGoAwayReconnect(
  hasActiveTurn: boolean,
  timeLeftMs: number,
): boolean {
  return hasActiveTurn && timeLeftMs > LIVE_GOAWAY_RECONNECT_MARGIN_MS;
}
