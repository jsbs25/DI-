import assert from 'node:assert/strict';
import test from 'node:test';
import {
  claimClientFirstVisibleTranslationLatencyMs,
  clearClientSpeechStart,
  createClientLiveLatencyTracker,
  markClientSpeechStart,
} from './liveTranslationLatency.ts';

test('measures speech-onset to first translated text using one monotonic clock', () => {
  const tracker = createClientLiveLatencyTracker();
  markClientSpeechStart(tracker, 'A', 1_000);
  assert.equal(claimClientFirstVisibleTranslationLatencyMs(tracker, 'A', 'seg-1', 1_640), 640);
});

test('AUTO speech onset is available to whichever direction wins turn arbitration', () => {
  const tracker = createClientLiveLatencyTracker();
  markClientSpeechStart(tracker, 'AUTO', 3_000);
  assert.equal(claimClientFirstVisibleTranslationLatencyMs(tracker, 'B', 'seg-b', 3_480), 480);
});

test('intra-turn VAD reopen does not reset the original speech onset', () => {
  const tracker = createClientLiveLatencyTracker();
  markClientSpeechStart(tracker, 'A', 10_000);
  markClientSpeechStart(tracker, 'A', 10_700);
  assert.equal(claimClientFirstVisibleTranslationLatencyMs(tracker, 'A', 'seg-pause', 11_000), 1_000);
});

test('a finalized turn allows the next utterance to establish a fresh onset', () => {
  const tracker = createClientLiveLatencyTracker();
  markClientSpeechStart(tracker, 'A', 10_000);
  clearClientSpeechStart(tracker, 'A');
  markClientSpeechStart(tracker, 'A', 12_000);
  assert.equal(claimClientFirstVisibleTranslationLatencyMs(tracker, 'A', 'seg-next', 12_400), 400);
});

test('AUTO VAD reopen does not reset either channel speech onset', () => {
  const tracker = createClientLiveLatencyTracker();
  markClientSpeechStart(tracker, 'AUTO', 4_000);
  markClientSpeechStart(tracker, 'AUTO', 4_650);
  assert.equal(claimClientFirstVisibleTranslationLatencyMs(tracker, 'A', 'seg-a-pause', 5_000), 1_000);
  assert.equal(claimClientFirstVisibleTranslationLatencyMs(tracker, 'B', 'seg-b-pause', 5_100), 1_100);
});

test('only the first translated update for a segment contributes to latency', () => {
  const tracker = createClientLiveLatencyTracker();
  markClientSpeechStart(tracker, 'A', 10_000);
  assert.equal(claimClientFirstVisibleTranslationLatencyMs(tracker, 'A', 'seg-2', 10_520), 520);
  assert.equal(claimClientFirstVisibleTranslationLatencyMs(tracker, 'A', 'seg-2', 10_900), null);
});

test('does not report without a matching speech onset or segment identity', () => {
  const tracker = createClientLiveLatencyTracker();
  assert.equal(claimClientFirstVisibleTranslationLatencyMs(tracker, 'A', 'seg-3', 1_500), null);
  markClientSpeechStart(tracker, 'A', 2_000);
  assert.equal(claimClientFirstVisibleTranslationLatencyMs(tracker, 'A', '', 2_500), null);
});

test('clock skew cannot produce a negative duration', () => {
  const tracker = createClientLiveLatencyTracker();
  markClientSpeechStart(tracker, 'B', 8_000);
  assert.equal(claimClientFirstVisibleTranslationLatencyMs(tracker, 'B', 'seg-4', 7_500), 0);
});
