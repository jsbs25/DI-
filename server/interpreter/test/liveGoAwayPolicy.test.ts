import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LIVE_GOAWAY_IDLE_POLL_MS,
  LIVE_GOAWAY_RECONNECT_MARGIN_MS,
  resolveLiveGoAwayTimeLeftMs,
} from '../liveGoAwayPolicy.ts';

test('GoAway duration strings are interpreted as milliseconds or seconds', () => {
  assert.equal(resolveLiveGoAwayTimeLeftMs('60s'), 60_000);
  assert.equal(resolveLiveGoAwayTimeLeftMs('1500ms'), 1_500);
  assert.equal(resolveLiveGoAwayTimeLeftMs('1.25s'), 1_250);
});

test('GoAway duration parsing has bounded safe fallbacks', () => {
  assert.equal(resolveLiveGoAwayTimeLeftMs(undefined), 60_000);
  assert.equal(resolveLiveGoAwayTimeLeftMs('unknown'), 60_000);
  assert.equal(resolveLiveGoAwayTimeLeftMs('-10s'), 60_000);
  assert.equal(resolveLiveGoAwayTimeLeftMs('999s'), 120_000);
  assert.equal(resolveLiveGoAwayTimeLeftMs(0), 0);
});

test('reconnect polling uses a small provider-close safety margin', () => {
  assert.equal(LIVE_GOAWAY_RECONNECT_MARGIN_MS, 1_500);
  assert.equal(LIVE_GOAWAY_IDLE_POLL_MS, 250);
});
