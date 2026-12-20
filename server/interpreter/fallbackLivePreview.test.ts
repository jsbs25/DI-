import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FALLBACK_PREVIEW_DEBOUNCE_MS,
  FALLBACK_PREVIEW_MIN_INTERVAL_MS,
  resolveFallbackPreviewDelay,
} from './fallbackLivePreview.ts';

test('fallback interim translation starts after a short initial debounce', () => {
  assert.equal(resolveFallbackPreviewDelay(0, 10_000), FALLBACK_PREVIEW_DEBOUNCE_MS);
});

test('fallback interim updates are coalesced to at most one preview per second per channel', () => {
  assert.equal(resolveFallbackPreviewDelay(10_000, 10_250), 750);
  assert.equal(resolveFallbackPreviewDelay(10_000, 10_900), FALLBACK_PREVIEW_DEBOUNCE_MS);
  assert.equal(resolveFallbackPreviewDelay(10_000, 11_200), FALLBACK_PREVIEW_DEBOUNCE_MS);
});

test('invalid clock values cannot produce negative or unbounded delays', () => {
  assert.equal(resolveFallbackPreviewDelay(Number.NaN, 10_000), FALLBACK_PREVIEW_DEBOUNCE_MS);
  assert.equal(resolveFallbackPreviewDelay(10_000, Number.NaN), FALLBACK_PREVIEW_DEBOUNCE_MS);
  assert.equal(resolveFallbackPreviewDelay(10_000, 9_000), FALLBACK_PREVIEW_MIN_INTERVAL_MS);
});
