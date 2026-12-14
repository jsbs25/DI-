/**
 * Client-side live translation latency.
 *
 * All timestamps are captured with the same browser monotonic clock so the
 * result includes local capture/VAD, uplink, server processing, and downlink.
 * It ends when a non-empty translated-text event is received by the browser;
 * it does not claim to measure React paint or audible playback.
 */

export type LiveTranslationChannel = 'A' | 'B' | 'AUTO';

export interface ClientLiveLatencyTracker {
  speechStartedAtByChannel: Record<'A' | 'B', number | null>;
  reportedSegmentIds: Set<string>;
}

export function createClientLiveLatencyTracker(): ClientLiveLatencyTracker {
  return {
    speechStartedAtByChannel: { A: null, B: null },
    reportedSegmentIds: new Set<string>(),
  };
}

export function markClientSpeechStart(
  tracker: ClientLiveLatencyTracker,
  channel: LiveTranslationChannel,
  startedAtMs: number,
): void {
  if (!Number.isFinite(startedAtMs) || startedAtMs < 0) return;
  if (channel === 'AUTO') {
    if (tracker.speechStartedAtByChannel.A === null) tracker.speechStartedAtByChannel.A = startedAtMs;
    if (tracker.speechStartedAtByChannel.B === null) tracker.speechStartedAtByChannel.B = startedAtMs;
    return;
  }
  if (tracker.speechStartedAtByChannel[channel] === null) {
    tracker.speechStartedAtByChannel[channel] = startedAtMs;
  }
}

export function clearClientSpeechStart(
  tracker: ClientLiveLatencyTracker,
  channel: 'A' | 'B',
): void {
  tracker.speechStartedAtByChannel[channel] = null;
}

export function claimClientFirstVisibleTranslationLatencyMs(
  tracker: ClientLiveLatencyTracker,
  channel: 'A' | 'B',
  segmentId: string,
  receivedAtMs: number,
): number | null {
  const id = String(segmentId || '').trim();
  if (!id || !Number.isFinite(receivedAtMs) || receivedAtMs < 0) return null;
  if (tracker.reportedSegmentIds.has(id)) return null;

  const startedAtMs = tracker.speechStartedAtByChannel[channel];
  if (startedAtMs === null || !Number.isFinite(startedAtMs)) return null;

  tracker.reportedSegmentIds.add(id);
  // Bound session memory during long-running meetings.
  if (tracker.reportedSegmentIds.size > 128) {
    const oldest = tracker.reportedSegmentIds.values().next().value;
    if (oldest) tracker.reportedSegmentIds.delete(oldest);
  }

  return Math.max(0, receivedAtMs - startedAtMs);
}
