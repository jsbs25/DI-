import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLIENT_UPLINK_MAX_BUFFERED_AMOUNT_BYTES,
  CLIENT_UPLINK_MAX_QUEUE_AGE_MS,
  CLIENT_UPLINK_MAX_QUEUE_FRAMES,
  isFreshUplinkFrame,
} from './audioQueuePolicy.ts';

test('client uplink back-pressure limits remain bounded for real-time audio', () => {
  assert.equal(CLIENT_UPLINK_MAX_QUEUE_AGE_MS, 280);
  assert.equal(CLIENT_UPLINK_MAX_BUFFERED_AMOUNT_BYTES, 16 * 1024);
  assert.equal(CLIENT_UPLINK_MAX_QUEUE_FRAMES, 50);
});

test('fresh queued audio can drain after brief network congestion', () => {
  assert.equal(isFreshUplinkFrame(2_000, 2_280), true);
  assert.equal(isFreshUplinkFrame(2_000, 2_100), true);
});

test('stale or invalid queued audio is rejected rather than replayed late', () => {
  assert.equal(isFreshUplinkFrame(2_000, 2_281), false);
  assert.equal(isFreshUplinkFrame(2_001, 2_000), false);
  assert.equal(isFreshUplinkFrame(Number.NaN, 2_100), false);
});
