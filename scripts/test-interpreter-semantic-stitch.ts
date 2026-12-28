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

// A late teacher revision must update the teacher paragraph after a student paragraph exists.
const lateRevision = stitchSemanticParagraphs([
  caption({ id: 'teacher-1', sourceText: 'الدرس يبدأ الآن', translatedText: '课程现在开始', startMs: 100 }),
  caption({ id: 'student-1', sourceText: 'لدي سؤال', translatedText: '我有一个问题', startMs: 500, speakerId: 'student', speakerLabel: '学生' }),
  caption({ id: 'teacher-1', sourceText: 'الدرس يبدأ الآن بالتعريف', translatedText: '课程现在从定义开始', startMs: 100, endMs: 2600 }),
]);
assert.equal(lateRevision.length, 2);
assert.equal(lateRevision[0].sourceRuns[0].text, 'الدرس يبدأ الآن بالتعريف');
assert.equal(lateRevision[0].translationRuns[0].text, '课程现在从定义开始');
assert.deepEqual(lateRevision[1].segmentIds, ['student-1']);

// Equal-timestamp final-first input must not let a stale partial overwrite final text.
const finalWins = stitchSemanticParagraphs([
  caption({ id: 'same-id', sourceText: 'الترجمة النهائية', translatedText: '最终译文', startMs: 900, status: 'finalized' }),
  caption({ id: 'same-id', sourceText: 'مسودة قديمة', translatedText: '旧草稿', startMs: 900, status: 'partial' }),
]);
assert.equal(finalWins.length, 1);
assert.equal(finalWins[0].sourceRuns[0].text, 'الترجمة النهائية');
assert.equal(finalWins[0].translationRuns[0].text, '最终译文');
assert.equal(finalWins[0].isLive, false);

console.log('Interpreter semantic stitch regressions passed.');
