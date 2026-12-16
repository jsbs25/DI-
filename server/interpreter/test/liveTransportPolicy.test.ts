import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isFreshPendingAudioFrame,
  LIVE_PENDING_AUDIO_MAX_AGE_MS,
  LIVE_PENDING_AUDIO_MAX_FRAMES,
} from '../liveTransportPolicy.ts';

test('server audio reconnect queue has an explicit bounded age and frame count', () => {
  assert.equal(LIVE_PENDING_AUDIO_MAX_AGE_MS, 400);
  assert.equal(LIVE_PENDING_AUDIO_MAX_FRAMES, 50);
});

test('recent queued audio remains eligible for replay', () => {
  assert.equal(isFreshPendingAudioFrame(1_000, 1_400), true);
  assert.equal(isFreshPendingAudioFrame(1_000, 1_399), true);
});

test('stale, future-dated, or invalid queued audio is never replayed', () => {
  assert.equal(isFreshPendingAudioFrame(1_000, 1_401), false);
  assert.equal(isFreshPendingAudioFrame(1_001, 1_000), false);
  assert.equal(isFreshPendingAudioFrame(Number.NaN, 1_000), false);
});
