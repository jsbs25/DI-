import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveFallbackTranslationFlushDelay,
  resolveLiveActivityDetection,
  resolveLiveInputLanguageHints,
} from './liveVadConfig.ts';
import {
  AdaptiveQuietSpeechController,
  IDLE_STANDBY_GAIN,
} from '../../src/services/audio/adaptiveSpeechFrontEnd.ts';
import {
  resolveSpeculativePreviewDelay,
  SPECULATIVE_PREVIEW_DEBOUNCE_MS,
  SPECULATIVE_PREVIEW_MIN_INTERVAL_MS,
} from '../../src/services/interpreter/speculativePreview.ts';

test('resolveFallbackTranslationFlushDelay flushes promptly at sentence endings while remaining patient mid-clause', () => {
  assert.equal(resolveFallbackTranslationFlushDelay('zh', '今天会议已经结束了。'), 340);
  assert.equal(resolveFallbackTranslationFlushDelay('en', 'We finished the review.'), 340);
  assert.equal(resolveFallbackTranslationFlushDelay('ar', 'انتهى الاجتماع الآن؟'), 440);

  // Mid-clause / non-terminal utterances stay patient so natural pauses are not chopped
  assert.ok(resolveFallbackTranslationFlushDelay('zh', '今天会议我们主要讨论') >= 600);
  assert.ok(resolveFallbackTranslationFlushDelay('en', 'Today we want to discuss') >= 700);
  assert.ok(resolveFallbackTranslationFlushDelay('ar', 'اليوم نريد أن نناقش') >= 900);
});

test('resolveLiveActivityDetection uses shared pair window and generous prefix padding', () => {
  const zhEn = resolveLiveActivityDetection('zh', 'en');
  const zhAr = resolveLiveActivityDetection('zh', 'ar');
  assert.equal(zhEn.prefixPaddingMs, 300);
  assert.ok(zhAr.silenceDurationMs > zhEn.silenceDurationMs);
  assert.equal(zhAr.endSpeechSensitivity, 'low');
});

test('resolveLiveInputLanguageHints normalizes all Chinese variants to Simplified zh-Hans', () => {
  assert.deepEqual(resolveLiveInputLanguageHints('zh-TW', 'en'), ['zh-Hans', 'en']);
  assert.deepEqual(resolveLiveInputLanguageHints('zh-HK', 'ar-SA'), ['zh-Hans', 'ar-SA']);
  assert.deepEqual(resolveLiveInputLanguageHints('auto', 'zh'), []);
});

test('AdaptiveQuietSpeechController boosts quiet speech without pumping room silence', () => {
  const ctrl = new AdaptiveQuietSpeechController();

  // Steady quiet room noise (~0.0015 RMS) should stay near IDLE_STANDBY_GAIN
  let now = 1_000;
  for (let i = 0; i < 15; i += 1) {
    ctrl.stepFromPostGainRms(0.0015 * ctrl.getCurrentGain(), now);
    now += 30;
  }
  assert.ok(ctrl.getCurrentGain() <= IDLE_STANDBY_GAIN + 0.25);

  // Soft distant speech (~0.012 raw RMS) should wake speechActive and ramp gain cleanly upward
  let lastSpeechActive = false;
  for (let i = 0; i < 10; i += 1) {
    const res = ctrl.stepFromPostGainRms(0.012 * ctrl.getCurrentGain(), now);
    lastSpeechActive = res.telemetry.speechActive;
    now += 30;
  }
  assert.equal(lastSpeechActive, true);
  assert.ok(ctrl.getCurrentGain() > IDLE_STANDBY_GAIN * 2.5);
});

test('resolveSpeculativePreviewDelay enforces snappy bounded cadence', () => {
  assert.equal(resolveSpeculativePreviewDelay(0, 10_000), SPECULATIVE_PREVIEW_DEBOUNCE_MS);
  assert.equal(
    resolveSpeculativePreviewDelay(10_000, 10_200),
    SPECULATIVE_PREVIEW_MIN_INTERVAL_MS - 200,
  );
  assert.equal(resolveSpeculativePreviewDelay(10_000, 11_000), SPECULATIVE_PREVIEW_DEBOUNCE_MS);
});
