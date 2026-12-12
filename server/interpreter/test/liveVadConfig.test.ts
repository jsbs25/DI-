import assert from 'node:assert/strict';
import test from 'node:test';
import { LIVE_ACTIVITY_DETECTION } from '../liveVadConfig.ts';

test('live translation keeps sensitive onset detection and a natural pause window', () => {
  assert.equal(LIVE_ACTIVITY_DETECTION.disabled, false);
  assert.equal(LIVE_ACTIVITY_DETECTION.prefixPaddingMs, 120);
  assert.ok(
    LIVE_ACTIVITY_DETECTION.silenceDurationMs >= 500 &&
      LIVE_ACTIVITY_DETECTION.silenceDurationMs <= 800,
    'silenceDurationMs should remain in the Google-recommended 500–800ms range',
  );
});
