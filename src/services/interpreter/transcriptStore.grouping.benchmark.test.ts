import test from 'node:test';
import assert from 'node:assert/strict';
import type { ReconciledTranscriptSegment } from './types.ts';
import { CONVERSATION_BUBBLE_MERGE_WINDOW_MS, groupConversationBubbles } from './transcriptStore.ts';

// Deterministic synthetic conversation: 2 participants, 50 short turns each.
// Every speaker turn contains 5 finalized transcript segments separated by 500 ms.
function fixture() {
  const segments: ReconciledTranscriptSegment[] = [];
  let clock = 1_000;
  for (let turn = 0; turn < 20; turn += 1) {
    const channel = turn % 2 === 0 ? 'A' : 'B';
    const speakerId = channel === 'A' ? 'speaker_user' : 'speaker_guest';
    for (let part = 0; part < 5; part += 1) {
      const startMs = clock;
      const endMs = startMs + 350;
      const arabic = channel === 'B';
      segments.push({
        segmentId: `turn-${turn}-part-${part}`,
        sequenceNumber: segments.length + 1,
        version: 1,
        channel,
        speakerId,
        speakerLabel: channel === 'A' ? '我' : '对方',
        speakerUncertain: false,
        sourceLanguage: arabic ? 'ar' : 'zh',
        targetLanguage: arabic ? 'zh' : 'ar',
        sourceText: arabic ? 'كيف حالك' : '你好',
        translatedText: arabic ? '你好吗' : 'كيف حالك',
        state: 'finalized',
        startMs,
        endMs,
        isFinalized: true,
        isRevision: false,
        confidence: 1,
        provider: 'benchmark-fixture',
        recordingId: null,
        createdAt: new Date(startMs).toISOString(),
        lastUpdatedMs: endMs,
      });
      clock = endMs + 150;
    }
    // A 5-second pause and speaker switch must create a distinct message.
    clock += 5_000;
  }
  return segments;
}

test('chat bubble compaction benchmark preserves turn boundaries while reducing card count', () => {
  const segments = fixture();
  const bubbles = groupConversationBubbles(segments, 'zh', 'ar');
  const expectedTurns = 20;

  assert.equal(CONVERSATION_BUBBLE_MERGE_WINDOW_MS, 4_000);
  assert.equal(segments.length, 100);
  assert.equal(bubbles.length, expectedTurns);
  assert.equal(
    bubbles.reduce((count, bubble) => count + bubble.segments.length, 0),
    segments.length,
  );
  assert.ok(bubbles.every((bubble) => bubble.segments.length === 5));
  assert.equal(bubbles.filter((bubble) => bubble.side === 'right').length, 10);
  assert.equal(bubbles.filter((bubble) => bubble.side === 'left').length, 10);

  const compaction = 1 - bubbles.length / segments.length;
  assert.equal(compaction, 0.8);
});
