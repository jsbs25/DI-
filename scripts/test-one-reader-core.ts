// ONE Library rebuild — reader core tests (2026-11-29).
// Verifies: pagination never drops text, oversized paragraphs split safely,
// local segment building (EPUB/PDF-converted shape), Arabic RTL detection,
// progress math, and the title-only outline detector (the 2026-11-29
// "all books show only titles" failure shape).

import {
  buildLocalSegments,
  chapterIndexForSegment,
  groupSegmentsByChapter,
  isRtlBook,
  outlineHasBodyText,
  paginateBlocks,
  progressPercent,
  segmentsToBlocks,
  splitIntoSentenceChunks,
  splitParagraphs,
} from '../src/components/library/one/readerCore.ts';
import type { Book, BookSegmentItem } from '../src/types/index.ts';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra?: string) {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

// Fake measurer: height proportional to character count (CJK ≈ 1 unit/char).
const FONT = 17;
const LH = 1.9;
const fakeMeasurer = (block: { text: string }): number => {
  const charsPerLine = Math.max(8, Math.floor(340 / (FONT * 0.95)));
  const lines = Math.max(1, Math.ceil(block.text.length / charsPerLine));
  return lines * FONT * LH;
};
const GAP = 14;

function seg(index: number, chapterIndex: number, text: string, isChapterStart = false): BookSegmentItem {
  return {
    index,
    id: `seg_${index}`,
    chapterIndex,
    chapterId: `ch_${chapterIndex}`,
    chapterTitle: `第${chapterIndex + 1}章`,
    paragraphIndex: index,
    isChapterStart,
    text,
  };
}

const zhPara = (n: number) =>
  `公元前134年，汉武帝下诏求贤良。46岁的董仲舒受到推荐，来到长安参加对策。这是第${n}段测试文字，用来验证分页不会丢字。历史的长河滚滚向前，意识形态是把刀，握刀的人决定了方向。`;

console.log('ONE reader core tests\n');

// 1. Chinese book: paginate, no text loss
{
  const segments: BookSegmentItem[] = [];
  for (let i = 0; i < 120; i += 1) segments.push(seg(i, Math.floor(i / 40), zhPara(i), i % 40 === 0));
  const blocks = segmentsToBlocks(segments);
  const pages = paginateBlocks(blocks, fakeMeasurer, 620, GAP, 90);
  const joined = pages.flatMap((p) => p.blocks.map((b) => b.text)).join('');
  const expected = segments.map((s) => s.text).join('');
  check('Chinese book paginates into multiple pages', pages.length > 3, `pages=${pages.length}`);
  check('Pagination never drops text (Chinese)', joined === expected, `joined ${joined.length} vs expected ${expected.length}`);
  check('Every page has blocks', pages.every((p) => p.blocks.length > 0));
  check('First page reserves chapter header space', pages[0].blocks.length <= pages[1].blocks.length + 2);
}

// 2. Oversized paragraph splits, no loss
{
  const long = '很长的一段文字。'.repeat(600); // ~5400 chars, taller than one page
  const segments = [seg(0, 0, '开场白。', true), seg(1, 0, long), seg(2, 0, '结尾。')];
  const blocks = segmentsToBlocks(segments);
  const pages = paginateBlocks(blocks, fakeMeasurer, 620, GAP);
  const joined = pages.flatMap((p) => p.blocks.map((b) => b.text)).join('');
  check('Oversized paragraph is split across pages', pages.length > 2, `pages=${pages.length}`);
  check('Oversized split loses no characters', joined === segments.map((s) => s.text).join(''));
}

// 3. Sentence chunking
{
  const chunks = splitIntoSentenceChunks('第一句话。第二句话！第三句话？最后一句没有标点', 8);
  check('Sentence chunks respect max length roughly', chunks.every((c) => c.length <= 30));
  check('Sentence chunks reassemble exactly', chunks.join('') === '第一句话。第二句话！第三句话？最后一句没有标点');
}

// 4. Local segments from chapter content (EPUB / PDF-converted shape)
{
  const book = {
    id: 'local_test',
    title: '测试书',
    author: '作者',
    chapters: [
      { id: 'c1', title: '第一章', content: '第一段内容，足够长。\n\n第二段内容，也足够长。\n\n第三段。' },
      { id: 'c2', title: '第二章', content: '另一章的第一段。\n\n另一章的第二段。' },
    ],
  } as unknown as Book;
  const { segments, outline } = buildLocalSegments(book);
  check('Local outline built with char counts', outline.length === 2 && outline[0].charCount > 10);
  check('Local segments built from chapter content', segments.length === 5, `got ${segments.length}`);
  check('First segment of each chapter flagged', segments[0].isChapterStart && segments[3].isChapterStart && !segments[1].isChapterStart);
  const groups = groupSegmentsByChapter(segments);
  check('Segments group by chapter in order', groups.size === 2 && groups.get(0)?.length === 3 && groups.get(1)?.length === 2);
  check('chapterIndexForSegment resolves', chapterIndexForSegment(outline, 4) === 1 && chapterIndexForSegment(outline, 0) === 0);
}

// 5. splitParagraphs handles PDF-ish single newlines
{
  const paras = splitParagraphs('第一行\n第二行\n\n新段落。');
  check('splitParagraphs splits on blank lines, keeps single newlines joined', paras.length === 2 && paras[0].includes('第一行'));
}

// 6. Arabic RTL
{
  check('Arabic book detected RTL', isRtlBook('ar', 'رد المحتار على الدر المختار'));
  check('Chinese book not RTL', !isRtlBook('zh', '一读就上瘾的中国史'));
  check('Arabic sample text detected RTL without lang code', isRtlBook(undefined, 'الحمد لله رب العالمين والصلاة والسلام على أشرف المرسلين أما بعد'));
  const arSegments = [seg(0, 0, 'الحمد لله رب العالمين والصلاة والسلام على أشرف المرسلين. هذا نص عربي طويل للاختبار مع علامات الترقيم.', true), seg(1, 0, 'ثم إن الفقهاء اختلفوا في هذه المسألة على أقوال كثيرة، وذكر كل واحد منهم دليله من الكتاب والسنة.')];
  const pages = paginateBlocks(segmentsToBlocks(arSegments), fakeMeasurer, 620, GAP);
  check('Arabic segments paginate with text preserved', pages.flatMap((p) => p.blocks.map((b) => b.text)).join('') === arSegments.map((s) => s.text).join(''));
}

// 7. Progress math
{
  check('Progress at segment 0/40 small but > 0', progressPercent(0, 40) >= 1 && progressPercent(0, 40) <= 3, `got ${progressPercent(0, 40)}`);
  check('Progress at segment 10/40 ≈ 25-28%', Math.abs(progressPercent(10, 40) - 27) <= 2, `got ${progressPercent(10, 40)}`);
  check('Progress at last segment = 100%', progressPercent(39, 40) === 100);
  check('Progress clamps beyond end', progressPercent(999, 40) === 100);
  check('Progress with no segments = 0', progressPercent(0, 0) === 0);
}

// 8. Title-only outline detector (the 2026-11-29 screenshot failure shape)
{
  const titleOnly = [
    { id: 'ch_28', title: '意识形态是把刀', index: 28, charCount: 7, segmentCount: 1, startSegmentIndex: 0 },
    { id: 'ch_29', title: '王安石变法：农业和金融的碰撞', index: 29, charCount: 14, segmentCount: 1, startSegmentIndex: 1 },
  ];
  const realBody = [
    { id: 'ch_28', title: '意识形态是把刀', index: 28, charCount: 4223, segmentCount: 56, startSegmentIndex: 1084 },
    { id: 'ch_29', title: '王安石变法：农业和金融的碰撞', index: 29, charCount: 4204, segmentCount: 55, startSegmentIndex: 1140 },
  ];
  check('Title-only outline detected as no body text', outlineHasBodyText(titleOnly) === false);
  check('Real-body outline detected as having text', outlineHasBodyText(realBody) === true);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
