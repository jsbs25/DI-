import test from 'node:test';
import assert from 'node:assert/strict';
import type { ReconciledTranscriptSegment } from './types.ts';
import { CONVERSATION_BUBBLE_MERGE_WINDOW_MS, applyPartialUpdate, createInitialTranscriptStore, groupConversationBubbles, updateSegmentSpeaker } from './transcriptStore.ts';

function segment(input: {
  id: string;
  channel?: 'A' | 'B';
  speakerId?: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  sourceText: string;
  translatedText: string;
  startMs: number;
  endMs: number;
  finalized?: boolean;
}): ReconciledTranscriptSegment {
  const finalized = input.finalized ?? true;
  return {
    segmentId: input.id,
    sequenceNumber: Number(input.id.replace(/\D/g, '')) || 1,
    version: 1,
    channel: input.channel || 'A',
    speakerId: input.speakerId || (input.channel === 'B' ? 'spk_b' : 'spk_a'),
    speakerLabel: input.channel === 'B' ? '对方' : '我',
    speakerUncertain: false,
    sourceLanguage: input.sourceLanguage || (input.channel === 'B' ? 'ar' : 'zh'),
    targetLanguage: input.targetLanguage || (input.channel === 'B' ? 'zh' : 'ar'),
    sourceText: input.sourceText,
    translatedText: input.translatedText,
    state: finalized ? 'finalized' : 'recognizing',
    startMs: input.startMs,
    endMs: input.endMs,
    isFinalized: finalized,
    isRevision: false,
    confidence: 0.96,
    provider: 'test',
    recordingId: null,
    createdAt: new Date(input.startMs).toISOString(),
    lastUpdatedMs: input.endMs,
  };
}

test('the live compare grouping window is fixed at four seconds', () => {
  assert.equal(CONVERSATION_BUBBLE_MERGE_WINDOW_MS, 4_000);
});

test('same speaker and channel merge when the gap is exactly four seconds', () => {
  const bubbles = groupConversationBubbles([
    segment({ id: 'seg1', sourceText: '你好。', translatedText: 'مرحبا.', startMs: 1_000, endMs: 2_000 }),
    segment({ id: 'seg2', sourceText: '你好吗？', translatedText: 'كيف حالك؟', startMs: 6_000, endMs: 7_000 }),
  ], 'zh', 'ar');

  assert.equal(bubbles.length, 1);
  assert.match(bubbles[0].sourceText, /你好/);
  assert.match(bubbles[0].sourceText, /你好吗/);
});

test('same speaker starts a new bubble when the pause exceeds four seconds', () => {
  const bubbles = groupConversationBubbles([
    segment({ id: 'seg1', sourceText: '你好。', translatedText: 'مرحبا.', startMs: 1_000, endMs: 2_000 }),
    segment({ id: 'seg2', sourceText: '你好吗？', translatedText: 'كيف حالك؟', startMs: 6_001, endMs: 7_000 }),
  ], 'zh', 'ar');

  assert.equal(bubbles.length, 2);
});

test('a participant change never merges into the previous chat bubble', () => {
  const bubbles = groupConversationBubbles([
    segment({ id: 'seg1', channel: 'A', speakerId: 'speaker_user', sourceText: '你好。', translatedText: 'مرحبا.', startMs: 1_000, endMs: 2_000 }),
    segment({ id: 'seg2', channel: 'B', speakerId: 'speaker_guest', sourceLanguage: 'ar', targetLanguage: 'zh', sourceText: 'أهلاً.', translatedText: '你好。', startMs: 2_100, endMs: 3_000 }),
  ], 'zh', 'ar');

  assert.equal(bubbles.length, 2);
  assert.notEqual(bubbles[0].side, bubbles[1].side);
});

test('renaming a speaker label keeps the same speaker grouped in one bubble', () => {
  const first = segment({
    id: 'seg1',
    speakerId: 'speaker_user',
    sourceText: '你好。',
    translatedText: 'مرحبا.',
    startMs: 1_000,
    endMs: 2_000,
  });
  const second = segment({
    id: 'seg2',
    speakerId: 'speaker_user',
    sourceText: '今天见。',
    translatedText: 'أراك اليوم.',
    startMs: 2_500,
    endMs: 3_000,
  });
  const state = {
    byId: { seg1: first, seg2: second },
    orderedIds: ['seg1', 'seg2'],
    nextLocalSeq: 3,
    duplicatesBlocked: 0,
    staleUpdatesBlocked: 0,
  };
  const renamed = updateSegmentSpeaker(state, 'seg2', '老师');
  const bubbles = groupConversationBubbles(
    [renamed.byId.seg1, renamed.byId.seg2],
    'zh',
    'ar',
  );

  assert.equal(renamed.byId.seg2.speakerId, 'speaker_user');
  assert.equal(renamed.byId.seg2.speakerLabel, '老师');
  assert.equal(bubbles.length, 1);
  assert.equal(bubbles[0].speakerLabel, '老师');
});

test('the most recent speaker label is reflected in its merged bubble', () => {
  const bubbles = groupConversationBubbles([
    segment({ id: 'seg1', speakerId: 'person_one', sourceText: '第一句。', translatedText: 'الجملة الأولى.', startMs: 1_000, endMs: 2_000 }),
    {
      ...segment({ id: 'seg2', speakerId: 'person_one', sourceText: '第二句。', translatedText: 'الجملة الثانية.', startMs: 2_500, endMs: 3_000 }),
      speakerLabel: '发言人一',
    },
  ], 'zh', 'ar');

  assert.equal(bubbles.length, 1);
  assert.equal(bubbles[0].speakerLabel, '发言人一');
});

test('different identified speakers on the same channel remain separate', () => {
  const bubbles = groupConversationBubbles([
    segment({ id: 'seg1', speakerId: 'person_one', sourceText: '第一位。', translatedText: 'الأول.', startMs: 1_000, endMs: 2_000 }),
    segment({ id: 'seg2', speakerId: 'person_two', sourceText: '第二位。', translatedText: 'الثاني.', startMs: 2_500, endMs: 3_000 }),
  ], 'zh', 'ar');

  assert.equal(bubbles.length, 2);
});

test('generic speaker IDs may merge only within their own channel', () => {
  const bubbles = groupConversationBubbles([
    segment({ id: 'seg1', channel: 'A', speakerId: 'spk_a', sourceText: '甲。', translatedText: 'أ.', startMs: 1_000, endMs: 2_000 }),
    segment({ id: 'seg2', channel: 'B', speakerId: 'spk_b', sourceLanguage: 'ar', targetLanguage: 'zh', sourceText: 'ب.', translatedText: '乙。', startMs: 2_100, endMs: 3_000 }),
  ], 'zh', 'ar');

  assert.equal(bubbles.length, 2);
});

test('one streaming partial is represented by one active bubble', () => {
  const bubbles = groupConversationBubbles([
    segment({
      id: 'seg1',
      sourceText: '我想去',
      translatedText: 'أريد الذهاب',
      startMs: 1_000,
      endMs: 2_000,
      finalized: false,
    }),
  ], 'zh', 'ar');

  assert.equal(bubbles.length, 1);
  assert.equal(bubbles[0].isLive, true);
  assert.equal(bubbles[0].segments.length, 1);
});


function livePartial(segmentId: string) {
  return {
    segmentId,
    channel: 'A' as const,
    speakerId: 'speaker_user',
    speakerLabel: '我',
    sourceLanguage: 'zh',
    targetLanguage: 'ar',
    sourceText: '我想去大学',
    translatedText: 'أريد الذهاب إلى الجامعة',
    state: 'translating' as const,
  };
}

test('stale partial expiry is deterministic at the exact 1500ms boundary', () => {
  let state = createInitialTranscriptStore();
  state = applyPartialUpdate(state, livePartial('seg-old'), 'auto', 1_000);
  state = applyPartialUpdate(state, livePartial('seg-new'), 'auto', 2_499);
  assert.equal(state.byId.segOld?.isFinalized, undefined);
  assert.equal(state.byId['seg-old'].isFinalized, false);

  state = applyPartialUpdate(state, livePartial('seg-newer'), 'auto', 2_500);
  assert.equal(state.byId['seg-old'].isFinalized, true);
  assert.equal(state.byId['seg-old'].stableSourcePrefix, '我想去大学');
  assert.equal(state.byId['seg-old'].lastUpdatedMs, 1_000);
});

test('partial reconciliation uses the injected clock for lastUpdatedMs', () => {
  const state = applyPartialUpdate(
    createInitialTranscriptStore(),
    livePartial('seg-clock'),
    'auto',
    42_000,
  );
  assert.equal(state.byId['seg-clock'].lastUpdatedMs, 42_000);
});
