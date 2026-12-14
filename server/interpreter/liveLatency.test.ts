import assert from 'node:assert/strict';
import test from 'node:test';
import { claimFirstVisibleTranslationLatencyMs, resolveTurnElapsedMs } from './liveLatency.ts';

test('turn latency measures from the first audible frame, not the latest mic packet', () => {
  assert.equal(resolveTurnElapsedMs(10_000, 11_250, 11_230), 1_250);
});

test('turn latency falls back to the most recent audio time when no onset was recorded', () => {
  assert.equal(resolveTurnElapsedMs(0, 11_250, 10_900), 350);
});

test('first visible translated-text latency is claimed once per utterance', () => {
  const state = {
    firstVisibleTranslatedTextEmitted: false,
    activeTurnFirstAudioAt: 10_000,
    lastAudioAt: 11_230,
  };
  assert.equal(claimFirstVisibleTranslationLatencyMs(state, 11_250), 1_250);
  assert.equal(state.firstVisibleTranslatedTextEmitted, true);
  assert.equal(claimFirstVisibleTranslationLatencyMs(state, 11_500), null);
});

test('first visible translation uses the last audio frame only when onset is unavailable', () => {
  const state = {
    firstVisibleTranslatedTextEmitted: false,
    activeTurnFirstAudioAt: 0,
    lastAudioAt: 10_900,
  };
  assert.equal(claimFirstVisibleTranslationLatencyMs(state, 11_250), 350);
});

test('turn latency safely handles missing timestamps and clock skew', () => {
  assert.equal(resolveTurnElapsedMs(0, 10_000, 0), 0);
  assert.equal(resolveTurnElapsedMs(12_000, 11_000, 10_900), 0);
  assert.equal(resolveTurnElapsedMs(Number.NaN, 11_000, 10_800), 200);
});
