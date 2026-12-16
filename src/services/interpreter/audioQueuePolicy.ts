/**
 * Browser WebSocket uplink back-pressure policy for the live interpreter.
 * Audio must remain real-time: when the socket is congested, old queued frames
 * are discarded instead of being replayed as delayed speech after recovery.
 */
export const CLIENT_UPLINK_MAX_QUEUE_AGE_MS = 280;
export const CLIENT_UPLINK_MAX_BUFFERED_AMOUNT_BYTES = 16 * 1024;
export const CLIENT_UPLINK_MAX_QUEUE_FRAMES = 50;

export interface QueuedUplinkFrame {
  frame: Uint8Array<ArrayBuffer>;
  queuedAtMs: number;
}

export function isFreshUplinkFrame(
  queuedAtMs: number,
  nowMs: number,
  maxAgeMs = CLIENT_UPLINK_MAX_QUEUE_AGE_MS,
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
