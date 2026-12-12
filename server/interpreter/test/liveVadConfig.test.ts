import assert from 'node:assert/strict';
import test from 'node:test';
import { LIVE_ACTIVITY_DETECTION, LIVE_TRANSLATION_FINALIZE_DELAYS } from '../liveVadConfig.ts';

test('live translation keeps sensitive onset detection and a natural pause window', () => {
  assert.equal(LIVE_ACTIVITY_DETECTION.disabled, false);
  assert.equal(LIVE_ACTIVITY_DETECTION.prefixPaddingMs, 120);
  assert.ok(
    LIVE_ACTIVITY_DETECTION.silenceDurationMs >= 500 &&
      LIVE_ACTIVITY_DETECTION.silenceDurationMs <= 800,
    'silenceDurationMs should remain in the Google-recommended 500–800ms range',
  );
  assert.ok(
    LIVE_TRANSLATION_FINALIZE_DELAYS.terminalPunctuationMs >= 500 &&
      LIVE_TRANSLATION_FINALIZE_DELAYS.terminalPunctuationMs <= 800,
    'terminal-punctuation fallback must not close a segment during ordinary short pauses',
  );
  assert.ok(
    LIVE_TRANSLATION_FINALIZE_DELAYS.naturalPauseMs >=
      LIVE_TRANSLATION_FINALIZE_DELAYS.terminalPunctuationMs,
    'natural pause flush should be no shorter than punctuation flush',
  );
});
