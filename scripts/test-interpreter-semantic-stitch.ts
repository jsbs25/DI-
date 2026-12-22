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

// A late finalization for an earlier speaker must update its original paragraph,
 // even after another speaker has already appended a newer paragraph.
const interleaved = stitchSemanticParagraphs([
  caption({ id: 'teacher-live', sourceText: 'المحاضرة تبدأ الآن', translatedText: '课程现在开始', startMs: 100, status: 'partial', stablePrefix: '课程', draftSuffix: '现在开始' }),
  caption({ id: 'student-question', sourceText: 'هل يمكن أن أسأل؟', translatedText: '我可以提问吗？', startMs: 900, speakerId: 'student-1', speakerLabel: '学生' }),
  caption({ id: 'teacher-live', sourceText: 'المحاضرة تبدأ اليوم', translatedText: '今天课程开始', startMs: 1_100, endMs: 1_500, status: 'finalized' }),
]);
assert.equal(interleaved.length, 2);
assert.equal(interleaved[0].id, 'teacher-live');
assert.equal(interleaved[0].segmentIds.length, 1);
assert.equal(interleaved[0].sourceRuns[0].text, 'المحاضرة تبدأ اليوم');
assert.equal(interleaved[0].translationRuns[0].text, '今天课程开始');
assert.equal(interleaved[0].isLive, false);
assert.equal(interleaved[0].startMs, 100);
assert.equal(interleaved[0].endMs, 1_500);
assert.equal(interleaved[1].id, 'student-question');
assert.equal(semanticParagraphText(interleaved[0], 'translation'), '今天课程开始');

console.log('Interpreter semantic stitch regressions passed.');
