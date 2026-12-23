import assert from 'node:assert/strict';
import { semanticParagraphText, stitchSemanticParagraphs } from '../src/components/interpreter/sovereign/semanticStitch.ts';
import type { SovereignCaptionItem } from '../src/components/interpreter/sovereign/types.ts';

function caption(overrides: Partial<SovereignCaptionItem> & Pick<SovereignCaptionItem, 'id' | 'sourceText' | 'translatedText' | 'startMs'>): SovereignCaptionItem {
  return {
    id: overrides.id,
    direction: overrides.direction || 'A',
    speakerId: overrides.speakerId || 'teacher-1',
    speakerLabel: overrides.speakerLabel || '老师',
    speakerRole: overrides.speakerRole || 'teacher',
    sourceLanguage: overrides.sourceLanguage || 'ar',
    targetLanguage: overrides.targetLanguage || 'zh',
    sourceText: overrides.sourceText,
    translatedText: overrides.translatedText,
    startMs: overrides.startMs,
    endMs: overrides.endMs ?? overrides.startMs + 1800,
    status: overrides.status || 'finalized',
    stablePrefix: overrides.stablePrefix,
    draftSuffix: overrides.draftSuffix,
    provider: 'semantic-stitch-test',
    bookmarkKind: overrides.bookmarkKind,
  };
}

// Pauses, even long thought pauses, do not fragment one speaker's same discourse.
const pauseStitched = stitchSemanticParagraphs([
  caption({ id: 's1', sourceText: 'أولاً ندرس مفهوم العلم', translatedText: '首先我们学习知识的概念', startMs: 0 }),
  caption({ id: 's2', sourceText: 'ثم ننتقل إلى تعريفه', translatedText: '然后转到它的定义', startMs: 22_000 }),
]);
assert.equal(pauseStitched.length, 1);
assert.deepEqual(pauseStitched[0].segmentIds, ['s1', 's2']);
assert.match(semanticParagraphText(pauseStitched[0], 'translation'), /然后转到它的定义/u);

// A real speaker change always starts a new paragraph.
const speakerSplit = stitchSemanticParagraphs([
  caption({ id: 's1', sourceText: 'First point.', translatedText: '第一点。', startMs: 0 }),
  caption({ id: 's2', sourceText: 'I have a question.', translatedText: '我有一个问题。', startMs: 900, speakerId: 'student-1', speakerLabel: '学生' }),
]);
assert.equal(speakerSplit.length, 2);

// Explicit discourse shift after a closed thought starts a new paragraph.
const topicSplit = stitchSemanticParagraphs([
  caption({ id: 's1', sourceText: 'We have completed the first argument.', translatedText: '第一个论点已经完成。', startMs: 0, sourceLanguage: 'en' }),
  caption({ id: 's2', sourceText: 'On another topic, consider the second example.', translatedText: '另一方面，考虑第二个例子。', startMs: 1300, sourceLanguage: 'en' }),
]);
assert.equal(topicSplit.length, 2);

// Direction/language changes cannot be stitched into the same stream.
const channelSplit = stitchSemanticParagraphs([
  caption({ id: 's1', sourceText: 'hello', translatedText: '你好', startMs: 0 }),
  caption({ id: 's2', sourceText: 'مرحبا', translatedText: 'hello', startMs: 800, direction: 'B', sourceLanguage: 'ar', targetLanguage: 'en' }),
]);
assert.equal(channelSplit.length, 2);

// Partial revisions replace the existing run in place; the paragraph identity and
// original timestamps remain stable, while stable/draft text is available to the renderer.
const partial = caption({
  id: 'live-1',
  sourceText: 'العلم نور',
  translatedText: '知识是光',
  startMs: 4_200,
  endMs: 5_100,
  status: 'partial',
  stablePrefix: '知识',
  draftSuffix: '是光',
});
const withPartial = stitchSemanticParagraphs([
  caption({ id: 'final-1', sourceText: 'نبدأ بالعلم.', translatedText: '我们从知识开始。', startMs: 0 }),
  partial,
]);
assert.equal(withPartial.length, 1);
assert.equal(withPartial[0].id, 'final-1');
assert.equal(withPartial[0].startMs, 0);
assert.equal(withPartial[0].endMs, 5_100);
assert.equal(withPartial[0].isLive, true);
assert.equal(withPartial[0].translationRuns[1].stableText, '知识');
assert.equal(withPartial[0].translationRuns[1].draftText, '是光');


 // A delayed revision for an older segment must update its original paragraph,
 // not append a duplicate after a newer paragraph has already appeared.
const lateRevision = stitchSemanticParagraphs([
  caption({ id: 'old-live', sourceText: 'العلم مفيد', translatedText: '知识有用', startMs: 100, status: 'partial', stablePrefix: '知识', draftSuffix: '有用' }),
  caption({ id: 'new-turn', sourceText: 'Now a different speaker.', translatedText: '现在换了一位说话人。', startMs: 200, speakerId: 'student-2' }),
  caption({ id: 'old-live', sourceText: 'العلم مفيد جداً', translatedText: '知识非常有用', startMs: 100, endMs: 900, status: 'finalized' }),
]);
assert.equal(lateRevision.length, 2);
assert.deepEqual(lateRevision[0].segmentIds, ['old-live']);
assert.equal(lateRevision[0].sourceRuns[0].text, 'العلم مفيد جداً');
assert.equal(lateRevision[0].translationRuns[0].text, '知识非常有用');
assert.equal(lateRevision[0].isLive, false);
assert.deepEqual(lateRevision[1].segmentIds, ['new-turn']);

console.log('Interpreter semantic stitch regressions passed.');
