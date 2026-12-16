import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSpeculativePreviewDelay } from './speculativePreview.ts';
import { applyPartialUpdate, createInitialTranscriptStore } from './transcriptStore.ts';

test('first speculative translation preview can start immediately after a short debounce', () => {
  assert.equal(resolveSpeculativePreviewDelay(0, 10_000), 120);
});

test('interim updates obey the 700ms minimum interval and 120ms debounce', () => {
  assert.equal(resolveSpeculativePreviewDelay(10_000, 10_250), 450);
  assert.equal(resolveSpeculativePreviewDelay(10_000, 10_900), 120);
  assert.equal(resolveSpeculativePreviewDelay(10_000, 11_200), 180);
});

test('speculative transcript updates replace the same live preview row', () => {
  let state = createInitialTranscriptStore();
  const base = {
    segmentId: 'spec_live',
    channel: 'A' as const,
    speakerId: 'spk_a',
    speakerLabel: 'Speaker A',
    sourceLanguage: 'zh',
    targetLanguage: 'ar',
  };

  state = applyPartialUpdate(state, {
    ...base,
    sourceText: '你好',
    translatedText: 'مرحباً',
  });
  assert.equal(state.byId.spec_live?.sourceText, '你好');
  assert.equal(state.byId.spec_live?.translatedText, 'مرحباً');

  state = applyPartialUpdate(state, {
    ...base,
    sourceText: '你好，最近怎么样',
    translatedText: 'مرحباً، كيف حالك',
  });
  assert.equal(state.orderedIds.filter((id) => id === 'spec_live').length, 1);
  assert.equal(state.byId.spec_live?.sourceText, '你好，最近怎么样');
  assert.equal(state.byId.spec_live?.translatedText, 'مرحباً، كيف حالك');
});

test('authoritative transcript replaces and removes the speculative placeholder', () => {
  let state = createInitialTranscriptStore();
  state = applyPartialUpdate(state, {
    segmentId: 'spec_live',
    channel: 'A',
    speakerId: 'spk_a',
    speakerLabel: 'Speaker A',
    sourceLanguage: 'zh',
    targetLanguage: 'ar',
    sourceText: '你好',
    translatedText: 'مرحباً',
  });
  state = applyPartialUpdate(state, {
    segmentId: 'live_A_1',
    channel: 'A',
    speakerId: 'spk_a',
    speakerLabel: 'Speaker A',
    sourceLanguage: 'zh',
    targetLanguage: 'ar',
    sourceText: '你好',
    translatedText: 'مرحباً',
  });

  assert.equal(state.byId.spec_live, undefined);
  assert.ok(state.byId.live_A_1);
});
