import assert from 'node:assert/strict';
import type { Book, BookShelfItem } from '../src/types/index.ts';
import { createTypographyProfile, detectReadingScript, splitBidiRuns } from '../src/components/library/one/engine/typography.ts';
import { createReaderQuoteContext, findQuoteReanchorOffset } from '../src/components/library/one/engine/annotations.ts';
import { buildReaderAiContext, formatReaderAiContext } from '../src/components/library/one/engine/aiContext.ts';
import { segmentsToBlocks } from '../src/components/library/one/readerCore.ts';
import { sanitizeBookReadingLocation } from '../server/library/readerLocation.ts';
import { buildReadingPrompt } from '../server/libraryReadingAi.ts';
import {
  clampProgression,
  fromLegacyShelfProgress,
  normalizeReaderLocationRecord,
  toLegacyShelfProgressPatch,
} from '../src/components/library/one/engine/location.ts';
import { ReaderAdapterRegistry } from '../src/components/library/one/engine/registry.ts';
import { extractWordPrefetchCandidates } from '../src/utils/wordLookup.ts';
import { normalizeLibraryAuthor } from '../src/components/library/one/authorMetadata.ts';
import { splitTextForExpressiveSpeech } from '../src/utils/expressiveSpeech.ts';
import type {
  ReaderAdapterDefinition,
  ReaderAdapterInstance,
  ReaderPublication,
} from '../src/components/library/one/engine/types.ts';

let passed = 0;
function check(name: string, run: () => void): void {
  run();
  passed += 1;
  console.log('  ✓ ' + name);
}

const timestamp = '2026-12-14T10:00:00.000Z';
const book = {
  id: 'book-1',
  title: 'Test Book',
  author: 'Test Author',
  language: 'zh',
  category: 'literature',
  source: 'ONE 书库',
  description: '',
  readProgress: 0,
  chapters: [],
} as unknown as Book;

console.log('ONE Reading Engine foundation tests\n');

check('reader read-aloud limits each cold-start synthesis passage to 120 characters', () => {
  const passage = '这是一本用于验证朗读分段策略的测试文本，'.repeat(24) + '最后一句。';
  const chunks = splitTextForExpressiveSpeech(passage, 120);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 120));
  assert.equal(chunks.join(''), passage);
});

check('reader word prefetch extracts useful Arabic and English terms only', () => {
  const words = extractWordPrefetchCandidates('This is a remarkable example. العربية الجميلة في هذا الكتاب. remarkable', 12);
  assert.ok(words.includes('remarkable'));
  assert.ok(words.includes('example'));
  assert.ok(words.includes('العربية'));
  assert.ok(!words.includes('This'));
  assert.ok(!words.includes('في'));
  assert.equal(words.filter((word) => word.toLowerCase() === 'remarkable').length, 1);
});

check('reader word prefetch respects its bounded candidate limit', () => {
  const words = extractWordPrefetchCandidates('authority knowledge philosophy civilization language understanding history literature', 3);
  assert.equal(words.length, 3);
});

check('reader word prefetch ranks repeatedly used terms first', () => {
  const words = extractWordPrefetchCandidates('rareword commonword commonword commonword secondword secondword thirdword', 2);
  assert.deepEqual(words, ['commonword', 'secondword']);
});

check('verified inverted pinyin author maps to canonical Chinese name', () => {
  assert.equal(normalizeLibraryAuthor('  Zeng,   Pu  '), '曾朴');
});

check('unknown inverted pinyin author is preserved rather than guessed', () => {
  assert.equal(normalizeLibraryAuthor('Wang, Wei'), 'Wang, Wei');
});


check('progression clamps below zero and above one', () => {
  assert.equal(clampProgression(-5), 0);
  assert.equal(clampProgression(2), 1);
});

check('invalid progression uses safe fallback', () => {
  assert.equal(clampProgression(Number.NaN, 0.4), 0.4);
});

check('EPUB CFI normalizes as a stable location', () => {
  const result = normalizeReaderLocationRecord({
    schemaVersion: 1,
    bookId: 'book-1',
    format: 'epub',
    updatedAt: timestamp,
    locator: { type: 'epub-cfi', cfi: 'epubcfi(/6/4!/4/2)', progression: 0.35 },
  });
  assert.equal(result?.locator.type, 'epub-cfi');
  assert.equal(result?.locator.progression, 0.35);
});

check('empty or oversized EPUB CFI is rejected', () => {
  const base = {
    schemaVersion: 1,
    bookId: 'book-1',
    format: 'epub',
    updatedAt: timestamp,
    locator: { type: 'epub-cfi', cfi: ' ', progression: 0 },
  };
  assert.equal(normalizeReaderLocationRecord(base), null);
  assert.equal(normalizeReaderLocationRecord({
    ...base,
    locator: { type: 'epub-cfi', cfi: 'x'.repeat(8193), progression: 0 },
  }), null);
});

check('PDF page position keeps its page and page count', () => {
  const result = normalizeReaderLocationRecord({
    schemaVersion: 1,
    bookId: 'book-1',
    format: 'pdf',
    updatedAt: timestamp,
    locator: { type: 'pdf-page', page: 6, pageCount: 11, progression: 0.5 },
  });
  assert.equal(result?.locator.type, 'pdf-page');
  if (result?.locator.type === 'pdf-page') {
    assert.equal(result.locator.page, 6);
    assert.equal(result.locator.pageCount, 11);
  }
});

check('PDF page cannot exceed declared page count', () => {
  assert.equal(normalizeReaderLocationRecord({
    schemaVersion: 1,
    bookId: 'book-1',
    format: 'pdf',
    updatedAt: timestamp,
    locator: { type: 'pdf-page', page: 12, pageCount: 11, progression: 1 },
  }), null);
});

check('segment locator preserves exact segment and character offset', () => {
  const result = normalizeReaderLocationRecord({
    schemaVersion: 1,
    bookId: 'book-1',
    format: 'text',
    updatedAt: timestamp,
    locator: {
      type: 'segment',
      chapterId: 'chapter-3',
      segmentId: 'segment-18',
      segmentIndex: 18,
      offset: 42,
      scrollRatio: 0.6,
      progression: 0.25,
    },
  });
  assert.equal(result?.locator.type, 'segment');
  if (result?.locator.type === 'segment') {
    assert.equal(result.locator.segmentIndex, 18);
    assert.equal(result.locator.offset, 42);
    assert.equal(result.locator.scrollRatio, 0.6);
  }
});

check('location rejects a mismatched book id', () => {
  assert.equal(normalizeReaderLocationRecord({
    schemaVersion: 1,
    bookId: 'different-book',
    format: 'text',
    updatedAt: timestamp,
    locator: { type: 'segment', segmentIndex: 2, offset: 0, progression: 0.1 },
  }, 'book-1'), null);
});

check('location rejects format and locator mismatches', () => {
  assert.equal(normalizeReaderLocationRecord({
    schemaVersion: 1,
    bookId: 'book-1',
    format: 'pdf',
    updatedAt: timestamp,
    locator: { type: 'epub-cfi', cfi: 'epubcfi(/6/4)', progression: 0.1 },
  }), null);
});

check('legacy EPUB CFI restores without mutating the shelf object', () => {
  const shelf = {
    bookId: 'book-1',
    progress: 40,
    lastReadEpubCfi: 'epubcfi(/6/8!/4/2)',
    savedAt: timestamp,
    updatedAt: timestamp,
  } as BookShelfItem;
  const before = JSON.stringify(shelf);
  const restored = fromLegacyShelfProgress('book-1', 'epub', shelf);
  assert.equal(restored?.locator.type, 'epub-cfi');
  assert.equal(JSON.stringify(shelf), before);
});

check('legacy PDF page and total pages restore as a PDF locator', () => {
  const restored = fromLegacyShelfProgress('book-1', 'pdf', {
    bookId: 'book-1',
    progress: 50,
    lastReadPage: 21,
    totalPages: 41,
    savedAt: timestamp,
    updatedAt: timestamp,
  } as BookShelfItem);
  assert.equal(restored?.locator.type, 'pdf-page');
  if (restored?.locator.type === 'pdf-page') {
    assert.equal(restored.locator.page, 21);
    assert.equal(restored.locator.progression, 0.5);
  }
});

check('legacy PDF page restores when total page count is unknown', () => {
  const restored = fromLegacyShelfProgress('book-1', 'pdf', {
    bookId: 'book-1',
    progress: 22,
    lastReadPage: 9,
    savedAt: timestamp,
    updatedAt: timestamp,
  } as BookShelfItem);
  assert.equal(restored?.locator.type, 'pdf-page');
  if (restored?.locator.type === 'pdf-page') {
    assert.equal(restored.locator.page, 9);
    assert.equal(restored.locator.pageCount, undefined);
  }
});

check('legacy segment locator restores and round-trips its offset', () => {
  const restored = fromLegacyShelfProgress('book-1', 'text', {
    bookId: 'book-1',
    progress: 30,
    lastReadChapterId: 'chapter-2',
    lastReadSegmentIndex: 9,
    locator: {
      bookId: 'book-1',
      chapterId: 'chapter-2',
      segmentIndex: 9,
      offset: 73,
      progression: 0.3,
      updatedAt: timestamp,
      deviceId: 'device-a',
    },
    savedAt: timestamp,
    updatedAt: timestamp,
  } as BookShelfItem);
  assert.equal(restored?.locator.type, 'segment');
  if (restored?.locator.type === 'segment') {
    assert.equal(restored.locator.offset, 73);
    const patch = toLegacyShelfProgressPatch(restored, 'device-b');
    assert.equal(patch.lastReadSegmentIndex, 9);
    assert.equal(patch.locator?.offset, 73);
    assert.equal(patch.locator?.deviceId, 'device-b');
  }
});

check('segment locator rejects a negative character offset', () => {
  assert.equal(normalizeReaderLocationRecord({
    schemaVersion: 1,
    bookId: 'book-1',
    format: 'text',
    updatedAt: timestamp,
    locator: { type: 'segment', segmentIndex: 4, offset: -1, progression: 0.2 },
  }), null);
});

check('segment locator rejects missing stable anchors', () => {
  assert.equal(normalizeReaderLocationRecord({
    schemaVersion: 1,
    bookId: 'book-1',
    format: 'text',
    updatedAt: timestamp,
    locator: { type: 'segment', offset: 0, progression: 0.2 },
  }), null);
});

check('legacy EPUB location writes back to the compatible CFI field', () => {
  const record = normalizeReaderLocationRecord({
    schemaVersion: 1,
    bookId: 'book-1',
    format: 'epub',
    updatedAt: timestamp,
    locator: { type: 'epub-cfi', cfi: 'epubcfi(/6/10!/4/2)', progression: 0.42 },
  });
  assert.ok(record);
  assert.equal(toLegacyShelfProgressPatch(record, 'device-a').lastReadEpubCfi, 'epubcfi(/6/10!/4/2)');
});

check('legacy PDF location writes back to compatible page fields', () => {
  const record = normalizeReaderLocationRecord({
    schemaVersion: 1,
    bookId: 'book-1',
    format: 'pdf',
    updatedAt: timestamp,
    locator: { type: 'pdf-page', page: 8, pageCount: 30, progression: 0.24 },
  });
  assert.ok(record);
  const patch = toLegacyShelfProgressPatch(record, 'device-a');
  assert.equal(patch.lastReadPage, 8);
  assert.equal(patch.totalPages, 30);
});

check('legacy PDF page beyond page count clamps without losing the position', () => {
  const restored = fromLegacyShelfProgress('book-1', 'pdf', {
    bookId: 'book-1',
    progress: 100,
    lastReadPage: 99,
    totalPages: 20,
    savedAt: timestamp,
    updatedAt: timestamp,
  } as BookShelfItem);
  assert.equal(restored?.locator.type, 'pdf-page');
  if (restored?.locator.type === 'pdf-page') {
    assert.equal(restored.locator.page, 20);
    assert.equal(restored.locator.progression, 1);
  }
});

check('CJK typography applies indentation and inter-character justification', () => {
  const profile = createTypographyProfile({ text: '这是用于排版测试的一段中文。', language: 'zh', lineHeight: 1.7 });
  assert.equal(profile.script, 'cjk');
  assert.equal(profile.textIndent, '2em');
  assert.equal(profile.textJustify, 'inter-character');
  assert.equal(profile.textAlign, 'justify');
});

check('Arabic typography preserves RTL joining and line-height', () => {
  const profile = createTypographyProfile({ text: 'الحمد لله رب العالمين', language: 'ar', lineHeight: 1.6 });
  assert.equal(profile.direction, 'rtl');
  assert.equal(profile.letterSpacing, '0');
  assert.ok(profile.lineHeight >= 1.95);
  assert.equal(profile.textIndent, 'none');
});

check('mixed-script passages are detected without forcing the whole paragraph RTL', () => {
  assert.equal(detectReadingScript('中文 text العربية'), 'mixed');
  const runs = splitBidiRuns('Hello العربية World');
  assert.ok(runs.some((run) => run.direction === 'rtl' && run.text.includes('العربية')));
  assert.ok(runs.some((run) => run.direction === 'ltr' && run.text.includes('Hello')));
});

check('annotation quote context reanchors only when the match is unique', () => {
  const source = '前一句。这里是需要标注的原文，后面还有补充。';
  const quote = createReaderQuoteContext(source, '这里是需要标注的原文');
  assert.ok(quote);
  assert.equal(findQuoteReanchorOffset(source, quote!), source.indexOf('这里是需要标注的原文'));
  assert.equal(findQuoteReanchorOffset('重复的原文。重复的原文。', { exact: '重复的原文' }), null);
});

check('text pagination preserves the original character offset of sentence chunks', () => {
  const blocks = segmentsToBlocks([{
    index: 12,
    id: 'segment-12',
    chapterIndex: 0,
    chapterId: 'chapter-1',
    chapterTitle: '第一章',
    paragraphIndex: 12,
    isChapterStart: false,
    text: '第一句话。第二句话。第三句话。',
  }], 6);
  assert.ok(blocks.length > 1);
  assert.equal(blocks[0].segmentOffset, 0);
  assert.equal(blocks.map((block) => block.text).join(''), '第一句话。第二句话。第三句话。');
  for (let i = 1; i < blocks.length; i += 1) {
    assert.equal(blocks[i].segmentOffset, blocks[i - 1].segmentOffset! + blocks[i - 1].text.length);
  }
});

check('server location validation rejects mismatched book ids and format spoofing', () => {
  const valid = {
    schemaVersion: 1,
    bookId: 'book-1',
    format: 'pdf',
    updatedAt: timestamp,
    locator: { type: 'pdf-page', page: 3, pageCount: 9, progression: 0.25 },
  };
  assert.equal(sanitizeBookReadingLocation(valid, 'another-book'), null);
  assert.equal(sanitizeBookReadingLocation({
    ...valid,
    locator: { type: 'epub-cfi', cfi: 'epubcfi(/6/4)', progression: 0.2 },
  }, 'book-1'), null);
  assert.ok(sanitizeBookReadingLocation(valid, 'book-1'));
});

check('server reading prompt includes exact PDF location and format', () => {
  const evidence = {
    book,
    chapter: { id: 'chapter-2', title: '第二章', content: '被核验的正文。' },
    selectedPassage: '被核验的正文。',
    context: '前一句。被核验的正文。后一句。',
    coverage: 'excerpt',
    notice: '',
    citation: {
      title: 'Test Book',
      author: 'Test Author',
      version: 'test',
      location: '第二章',
      sourceUrl: '',
    },
  } as any;
  const result = buildReadingPrompt(evidence, 'zh', {
    pageNumber: 4,
    readerFormat: 'pdf',
    readerLocation: { type: 'pdf-page', page: 4, pageCount: 20, progression: 3 / 19 },
  });
  assert.match(result.prompt, /PDF 第 4 \/ 20 页/);
  assert.match(result.prompt, /阅读格式：pdf/);
  assert.match(result.prompt, /不得据此推断未提供的正文内容/);
});

check('ONE AI context is grounded in the selected book and exact locator', () => {
  const context = buildReaderAiContext({
    book,
    format: 'pdf',
    chapterId: 'chapter-2',
    chapterTitle: '第二章',
    locator: { type: 'pdf-page', page: 4, pageCount: 20, progression: 3 / 19 },
    selectedText: '被选中的原文',
    surroundingText: '上一句。被选中的原文。下一句。',
  });
  const formatted = formatReaderAiContext(context);
  assert.match(formatted, /Test Book/);
  assert.match(formatted, /PDF page: 4 \/ 20/);
  assert.match(formatted, /Do not claim to have read unseen pages/);
  assert.match(formatted, /被选中的原文/);
});

function makeAdapter(id: string, priority: number): ReaderAdapterDefinition {
  const instance: ReaderAdapterInstance = {
    mount: async () => undefined,
    goTo: async () => true,
    next: async () => undefined,
    previous: async () => undefined,
    getLocation: () => null,
    setPreferences: () => undefined,
    destroy: () => undefined,
  };
  return {
    id,
    formats: ['epub'],
    priority,
    capabilities: {
      reflowable: true,
      fixedLayout: false,
      paginated: true,
      continuousScroll: true,
      textSelection: true,
      highlights: true,
      search: true,
      offline: true,
    },
    supports: () => true,
    create: () => instance,
  };
}

check('registry resolves the highest-priority compatible adapter', () => {
  const registry = new ReaderAdapterRegistry();
  registry.register(makeAdapter('fallback', 10));
  registry.register(makeAdapter('preferred', 20));
  const publication: ReaderPublication = { book, format: 'epub' };
  assert.equal(registry.resolve(publication)?.id, 'preferred');
});

check('registry ignores adapters that do not support the publication', () => {
  const registry = new ReaderAdapterRegistry();
  const adapter = makeAdapter('not-supported', 100);
  registry.register({ ...adapter, supports: () => false });
  assert.equal(registry.resolve({ book, format: 'epub' }), null);
});

check('registry unregister callback removes the registered adapter', () => {
  const registry = new ReaderAdapterRegistry();
  const remove = registry.register(makeAdapter('temporary', 1));
  assert.equal(registry.list().length, 1);
  remove();
  assert.equal(registry.list().length, 0);
});

check('registry rejects duplicate adapter ids', () => {
  const registry = new ReaderAdapterRegistry();
  registry.register(makeAdapter('duplicate', 1));
  assert.throws(() => registry.register(makeAdapter('duplicate', 2)));
});

console.log('\n' + passed + ' passed, 0 failed');
