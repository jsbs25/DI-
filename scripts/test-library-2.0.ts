// ONE Library 2.0 — Comprehensive End-to-End Automated Test Suite
// Tests: real EPUB fixture, PDF validation, non-destructive duplicate detection,
// ZH/EN/AR in-book full-text search (with Arabic tashkeel tolerance),
// Arabic RTL detection & pagination integrity, all 9 AI Reading Assistant prompt actions,
// Language Center vocabulary bridge payload validation, and existing data preservation.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import {
  buildLocalSegments,
  isRtlBook,
  paginateBlocks,
  segmentsToBlocks,
} from '../src/components/library/one/readerCore.ts';
import { ownerScopedBookId, serverUploadBookBaseId } from '../src/utils/libraryBookIdentity.ts';
import {
  formatBookFormat,
  formatCategoryLabel,
  formatLanguageLabel,
  isBookRtl,
  LIBRARY_COPY,
  searchBookSegments,
} from '../src/components/library/one/libraryTypes.ts';
import {
  buildOfflineCachePayload,
  findDuplicateBookMatch,
} from '../src/components/library/one/libraryStorage.ts';
import { buildLanguageCenterVocabPayload } from '../src/components/library/one/AiReadingAssistant.tsx';
import {
  buildReadingPrompt,
  resolveReadingEvidence,
  type ReadingAiAction,
} from '../server/libraryReadingAi.ts';
import type { Book } from '../src/types/index.ts';
import { buildOfficialCatalogPortalLinks } from '../src/components/library/catalogPortalLinks.ts';
import { filterPendingProgressSyncItems, shouldDiscardPendingProgressSyncResponse } from '../src/utils/readerPreferences.ts';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`  ✗ ${name} — ${err?.message || err}`);
  }
}

console.log('ONE Library 2.0 Test Suite\n');

test('offline reading progress retry queue is isolated by account', () => {
  const pending = [
    { bookId: 'book-a', accountId: 'account-a', kind: 'book', endpoint: '/api/a', body: {}, clientUpdatedAt: '2026-12-12T10:00:00.000Z' },
    { bookId: 'book-a', accountId: 'account-b', kind: 'book', endpoint: '/api/a', body: {}, clientUpdatedAt: '2026-12-12T11:00:00.000Z' },
    { bookId: 'legacy', kind: 'book', endpoint: '/api/legacy', body: {}, clientUpdatedAt: '2026-12-12T09:00:00.000Z' },
  ] as any[];
  assert.deepEqual(filterPendingProgressSyncItems(pending, 'account-a').map((x) => x.accountId), ['account-a']);
  assert.deepEqual(filterPendingProgressSyncItems(pending, 'account-b').map((x) => x.accountId), ['account-b']);
  assert.deepEqual(filterPendingProgressSyncItems(pending).map((x) => x.bookId), ['legacy']);
  assert.equal(shouldDiscardPendingProgressSyncResponse(200), true);
  assert.equal(shouldDiscardPendingProgressSyncResponse(404), true, 'permanent missing-resource errors may be dropped');
  assert.equal(shouldDiscardPendingProgressSyncResponse(401), false, 'auth failures remain queued');
  assert.equal(shouldDiscardPendingProgressSyncResponse(403), false, 'account-switch mismatches remain queued');
  assert.equal(shouldDiscardPendingProgressSyncResponse(408), false, 'timeouts remain queued');
  assert.equal(shouldDiscardPendingProgressSyncResponse(429), false, 'throttling remains queued');
  assert.equal(shouldDiscardPendingProgressSyncResponse(500), false, 'server errors remain queued');
});


test('official Arabic catalog search links preserve the user query safely', () => {
  const query = 'مقدمة ابن خلدون & تاريخ';
  const portals = buildOfficialCatalogPortalLinks(`  ${query}  `, 'zh');
  assert.deepEqual(
    portals.map((item) => item.id),
    ['shamela', 'turath', 'waqfeya', 'aco', 'alwaraq', 'islamweb', 'noor', 'qdl'],
    'the official catalog set remains complete and in its stable display order',
  );
  const noor = portals.find((item) => item.id === 'noor');
  const waqfeya = portals.find((item) => item.id === 'waqfeya');
  assert.ok(noor?.href.startsWith('https://www.noor-book.com/'));
  assert.ok(waqfeya?.href.startsWith('https://waqfeya.net/books?q='));
  assert.ok(portals.every((item) => item.href.includes(encodeURIComponent(query))));
  assert.equal(buildOfficialCatalogPortalLinks('   ', 'ar').length, 0);
  assert.match(buildOfficialCatalogPortalLinks('فقه', 'ar').find((item) => item.id === 'noor')?.label || '', /مكتبة نور/);
});

// 1. Real EPUB Fixture Integrity & Pagination
test('private uploads receive stable account-scoped IDs without cross-account collisions', () => {
  const base = 'book_pdf_0123456789ab';
  const accountA = ownerScopedBookId(base, 'account-a');
  const accountB = ownerScopedBookId(base, 'account-b');
  assert.notEqual(accountA, accountB);
  assert.equal(ownerScopedBookId(base, 'account-a'), accountA, 'same account and file remain idempotent');
  assert.equal(ownerScopedBookId(base, 'guest'), base, 'guest-local IDs remain unscoped');
  assert.ok(accountA.startsWith(base + '_u'));
});

test('Real EPUB fixture unzips, contains container/OPF, and paginates with zero text loss', () => {
  const epubPath = path.resolve(process.cwd(), 'scripts/fixtures/synthetic-world-library.epub');
  assert.ok(fs.existsSync(epubPath), 'synthetic-world-library.epub must exist');
  const buf = fs.readFileSync(epubPath);
  assert.ok(buf.byteLength > 100 && buf[0] === 0x50 && buf[1] === 0x4b, 'EPUB must be valid ZIP');
  const entries = unzipSync(new Uint8Array(buf));
  const keys = Object.keys(entries);
  assert.ok(keys.some((k) => k.toLowerCase().includes('container.xml')), 'container.xml present');
  const xhtmlKey = keys.find((k) => /\.x?html?$/i.test(k));
  assert.ok(xhtmlKey, 'EPUB has XHTML content chapter');
  const text = strFromU8(entries[xhtmlKey!]).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.ok(text.length > 20, 'Extracted EPUB text is non-empty');

  const syntheticBook = {
    id: 'epub_fixture_1',
    title: 'Synthetic World Library',
    author: 'Test Author',
    category: 'literature',
    language: 'en',
    source: 'Open Access',
    description: 'Fixture',
    readProgress: 0,
    formatType: 'epub',
    chapters: [{ id: 'ch_1', title: 'Chapter 1', content: `${text}\n\n${text}` }],
  } as Book;

  const { segments, outline } = buildLocalSegments(syntheticBook);
  assert.equal(outline.length, 1);
  assert.ok(segments.length >= 2);
  const blocks = segmentsToBlocks(segments);
  const pages = paginateBlocks(blocks, (b) => Math.max(24, b.text.length * 0.6), 360, 12, 48);
  const joined = pages.flatMap((p) => p.blocks.map((b) => b.text)).join('');
  assert.equal(joined, segments.map((s) => s.text).join(''), 'Pagination preserves 100% of EPUB text');
});

// 2. Non-destructive Duplicate Detection
test('Duplicate book detection matches by hash prefix or normalized title+author without mutating existing books', () => {
  const existing: Book[] = [
    {
      id: 'book_epub_abc123def456',
      title: 'The Muqaddimah',
      author: 'Ibn Khaldun',
      category: 'history',
      language: 'en',
      source: 'Open Access',
      description: '',
      readProgress: 42,
      chapters: [],
    },
  ];
  const byHash = findDuplicateBookMatch(existing, {
    title: 'Different Filename',
    hashPrefix: 'abc123def456',
  });
  assert.equal(byHash?.id, 'book_epub_abc123def456');

  const byTitleAuthor = findDuplicateBookMatch(existing, {
    title: '  the   muqaddimah ',
    author: 'ibn khaldun',
  });
  assert.equal(byTitleAuthor?.id, 'book_epub_abc123def456');

  const nonMatch = findDuplicateBookMatch(existing, {
    title: 'Another Book',
    author: 'Another Author',
  });
  assert.equal(nonMatch, null);
  assert.equal(existing[0].readProgress, 42, 'Existing book progress untouched');
});

// 3. In-book Full-Text Search (ZH / EN / AR with diacritic tolerance)
test('In-book full-text search finds Chinese, English, and diacritic-tolerant Arabic passages', () => {
  const book = {
    id: 'multi_lang_search',
    title: 'Multilingual Reader',
    author: 'ONE',
    category: 'philosophy',
    language: 'ar',
    source: 'Open Access',
    description: '',
    readProgress: 0,
    chapters: [
      {
        id: 'ch_1',
        title: 'الفصل الأول',
        content:
          'العِلْمُ نُورٌ يُضِيءُ طَرِيقَ الإِنْسَانِ فِي الحَيَاةِ.\n\nQuiet reading restores clarity of thought across cultures.\n\n读书使人明智，历史使人深刻。',
      },
    ],
  } as Book;

  const { segments } = buildLocalSegments(book);
  const arHits = searchBookSegments(segments, 'العلم نور');
  assert.equal(arHits.length, 1, 'Arabic search matches text with tashkeel diacritics');
  const enHits = searchBookSegments(segments, 'clarity of thought');
  assert.equal(enHits.length, 1, 'English search matches case-insensitively');
  const zhHits = searchBookSegments(segments, '历史使人深刻');
  assert.equal(zhHits.length, 1, 'Chinese search matches exact phrase');
});

// 4. Complete Arabic RTL & Trilingual Localization
test('Arabic RTL detection and trilingual UI localization (ZH / EN / AR) are complete', () => {
  assert.equal(isRtlBook('ar', 'مقدمة ابن خلدون'), true);
  assert.equal(isBookRtl({ language: 'ar', title: 'مقدمة', description: '' }), true);
  assert.equal(isBookRtl({ language: 'zh', title: '中国通史', description: '' }), false);
  assert.equal(formatBookFormat({ formatType: 'pdf' } as Book), 'PDF');
  assert.equal(formatBookFormat({ formatType: 'epub' } as Book), 'EPUB');
  assert.equal(formatLanguageLabel('ar', 'ar'), 'العربية');
  assert.equal(formatCategoryLabel('history', 'zh'), '历史');
  assert.ok(LIBRARY_COPY.zh.continueReading && LIBRARY_COPY.en.continueReading && LIBRARY_COPY.ar.continueReading);
});

// 5. Offline Cache Payload Builder
test('Offline cache payload summarizes totalChars and preserves outline & segments', () => {
  const book = {
    id: 'offline_test',
    title: 'Offline Book',
    author: 'Author',
    category: 'literature',
    language: 'en',
    source: 'Open Access',
    description: '',
    readProgress: 0,
    chapters: [{ id: 'ch_1', title: 'Part I', content: 'Paragraph one.\n\nParagraph two.' }],
  } as Book;
  const { segments, outline } = buildLocalSegments(book);
  const rec = buildOfflineCachePayload(book, outline, segments);
  assert.equal(rec.bookId, 'offline_test');
  assert.equal(rec.segments.length, 2);
  assert.ok(rec.totalChars > 20);
});

// 6. ONE AI Reading Assistant — All 9 Server Prompt Actions + Grounding Invariant
test('All ONE AI Reading Assistant prompt actions build valid grounded prompts', () => {
  const book = {
    id: 'book_epub_test001',
    title: 'مقدمة ابن خلدون',
    author: 'ابن خلدون',
    category: 'history',
    language: 'ar',
    source: 'Open Access',
    sourceUrl: 'https://openlibrary.org/works/OL1W',
    textAvailability: 'full_text',
    description: '',
    readProgress: 0,
    chapters: [
      {
        id: 'ch_1',
        title: 'المقدمة الأولى',
        content: 'اعلم أن فن التاريخ فن عزيز المذهب جم الفوائد شريف الغاية.',
      },
    ],
  } as Book;

  const ev = resolveReadingEvidence(book, 'ch_1', 'اعلم أن فن التاريخ فن عزيز المذهب');
  assert.equal(ev.ok, true, 'Evidence resolves cleanly for verified book text');
  if (!ev.ok) return;

  const actions: ReadingAiAction[] = [
    'explain',
    'translate',
    'vocabulary',
    'grammar',
    'arabic_grammar',
    'background',
    'summarize',
    'ask',
    'study_material',
  ];

  for (const action of actions) {
    const { prompt, systemInstruction } = buildReadingPrompt(ev.evidence, 'zh', {
      action,
      targetLanguage: 'en',
      question: '为什么作者认为历史学高尚？',
      pageNumber: 3,
    });
    assert.ok(prompt.includes('مقدمة ابن خلدون'), `Prompt includes book title for action=${action}`);
    assert.ok(
      systemInstruction.includes('Do not claim to have read the whole book. Do not infer missing text'),
      `Grounding guard intact for action=${action}`
    );
  }
});

// 7. Cross-Module Language Center Vocabulary Bridge
test('Language Center vocabulary bridge maps Arabic/English/CJK safely to supported language codes', () => {
  const arPayload = buildLanguageCenterVocabPayload({
    word: 'العمران',
    bookTitle: 'مقدمة ابن خلدون',
    bookLanguage: 'ar',
    context: 'العمران البشري والاجتماع الإنساني',
    definition: 'Human civilization and social organization',
  });
  assert.equal(arPayload.lang, 'ar');
  assert.equal(arPayload.word, 'العمران');
  assert.ok(arPayload.source.includes('ONE Library'));

  // Chinese book language safely maps to 'en' (since Language Center supports ar/en/ja/fr/es/ko)
  const fallbackPayload = buildLanguageCenterVocabPayload({
    word: 'Renaissance',
    bookTitle: '世界史',
    bookLanguage: 'zh',
    context: 'The Renaissance began in Florence.',
    definition: '文艺复兴',
  });
  assert.equal(fallbackPayload.lang, 'en');
});

// 8. Production Data Preservation Check
test('server_data.json is never created or modified by the Library test suite', () => {
  const dataFile = path.resolve(process.cwd(), 'server_data.json');
  const existedBefore = fs.existsSync(dataFile);

  // CI intentionally has no production server_data.json. Never copy private
  // user data into CI just to satisfy a test; absence is a valid clean state.
  if (!existedBefore) {
    assert.equal(fs.existsSync(dataFile), false, 'The test suite must not create server_data.json');
    return;
  }

  // On a developer environment where the file is present, verify its structure
  // and exact bytes remain unchanged by this suite.
  const originalBytes = fs.readFileSync(dataFile);
  const data = JSON.parse(originalBytes.toString('utf8'));
  assert.ok(Array.isArray(data.books), 'Existing books collection remains readable');
  assert.ok(Array.isArray(data.users), 'Existing user accounts collection remains readable');
  assert.deepEqual(fs.readFileSync(dataFile), originalBytes, 'Existing server_data.json bytes must remain unchanged');
});

const sha1KnownVectorBytes = new TextEncoder().encode('abc');
const sha1KnownVectorBuffer = sha1KnownVectorBytes.buffer.slice(
  sha1KnownVectorBytes.byteOffset,
  sha1KnownVectorBytes.byteOffset + sha1KnownVectorBytes.byteLength
) as ArrayBuffer;
const serverSha1PdfId = await serverUploadBookBaseId('pdf', sha1KnownVectorBuffer);
test('offline import ID matches the server SHA-1 upload identity', () => {
  assert.equal(serverSha1PdfId, 'book_pdf_a9993e364706');
});

console.log(`\nONE Library 2.0 Test Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
