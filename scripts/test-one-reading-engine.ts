import assert from 'node:assert/strict';
import type { Book, BookShelfItem } from '../src/types/index.ts';
import {
  clampProgression,
  fromLegacyShelfProgress,
  normalizeReaderLocationRecord,
  toLegacyShelfProgressPatch,
} from '../src/components/library/one/engine/location.ts';
import { ReaderAdapterRegistry } from '../src/components/library/one/engine/registry.ts';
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
