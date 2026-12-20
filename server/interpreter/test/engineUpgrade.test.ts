import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanTranscriptRules } from '../transcriptClean.ts';
import {
  applyFinalizedSegment,
  applyPartialUpdate,
  createInitialTranscriptStore,
} from '../../../src/services/interpreter/transcriptStore.ts';

test('cleanTranscriptRules normalizes fast-speech Mandarin homophones while preserving laughter', () => {
  const fixed = cleanTranscriptRules('因位你门什莫时候回来看一会而，哈哈哈哈哈', 'zh');
  assert.equal(fixed.changed, true);
  assert.equal(fixed.text, '因为你们什么时候回来看一会儿，哈哈哈哈哈');

  const yueFixed = cleanTranscriptRules('没关西对不其', 'yue');
  assert.equal(yueFixed.changed, true);
  assert.equal(yueFixed.text, '没关系对不起');

  const enFixed = cleanTranscriptRules('we would of gone tomorrow', 'en');
  assert.equal(enFixed.changed, true);
  assert.equal(enFixed.text, 'we would have gone tomorrow');
});

test('transcriptStore reuses orderedIds reference when in-place partial updates preserve ordering keys', () => {
  let store = createInitialTranscriptStore();
  store = applyPartialUpdate(store, {
    segmentId: 'seg_1',
    sequenceNumber: 1,
    channel: 'A',
    speakerId: 'spk_a',
    speakerLabel: 'Me',
    sourceLanguage: 'zh',
    targetLanguage: 'en',
    sourceText: '你好',
    translatedText: '',
    startMs: 100,
  });
  const firstOrderRef = store.orderedIds;

  store = applyPartialUpdate(store, {
    segmentId: 'seg_1',
    sequenceNumber: 1,
    channel: 'A',
    speakerId: 'spk_a',
    speakerLabel: 'Me',
    sourceLanguage: 'zh',
    targetLanguage: 'en',
    sourceText: '你好，请问',
    translatedText: 'Hello, may I ask',
    startMs: 100,
  });
  assert.equal(store.orderedIds, firstOrderRef);

  store = applyFinalizedSegment(store, {
    id: 'seg_1',
    sessionId: 'sess_1',
    seq: 1,
    direction: 'A',
    speakerId: 'spk_a',
    speakerLabel: 'Me',
    speakerUncertain: false,
    sourceLanguage: 'zh',
    targetLanguage: 'en',
    sourceText: '你好，请问现在方便吗？',
    translatedText: 'Hello, is now a good time?',
    startMs: 100,
    endMs: 900,
    status: 'finalized',
    provider: 'gemini-4-live-translate',
    confidence: 0.98,
    recordingId: null,
    createdAt: new Date().toISOString(),
  });
  assert.equal(store.orderedIds, firstOrderRef);
  assert.equal(store.byId['seg_1'].isFinalized, true);
});
