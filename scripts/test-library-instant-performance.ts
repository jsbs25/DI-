import assert from 'node:assert/strict';
import {
  fetchWordLookupEntry,
  normalizeLookupWordKey,
  setCachedWordLookup,
  wordLookupCacheKey,
} from '../src/utils/wordLookup.ts';

interface TestEntry {
  word: string;
  meaning: string;
  partial?: boolean;
}

async function verifyPdfSlidingWindowAndIncrementalBatches() {
  const totalPages = 17;
  let activeTextExtractions = 0;
  let maxActiveTextExtractions = 0;
  let pageOneCompleted = false;
  let laterPageStartedBeforePageOneCompleted = false;

  // A deterministic PDFDocumentProxy-shaped fixture exercises the actual
  // converter without external files, network services, OCR, or user data.
  const pdf = {
    numPages: totalPages,
    getOutline: async () => null,
    getPage: async (pageNumber: number) => ({
      getViewport: () => ({
        transform: [1, 0, 0, 1, 0, 0],
        width: 612,
        height: 792,
      }),
      getTextContent: async () => {
        if (pageNumber > 8 && !pageOneCompleted) {
          laterPageStartedBeforePageOneCompleted = true;
        }
        activeTextExtractions += 1;
        maxActiveTextExtractions = Math.max(maxActiveTextExtractions, activeTextExtractions);
        // Make page 1 deliberately slower: a fixed batch would wait for it
        // before progressing to the next group, while a sliding window fills
        // released slots with later pages immediately.
        const delayMs = pageNumber === 1 ? 45 : (pageNumber % 3) + 2;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        activeTextExtractions -= 1;
        if (pageNumber === 1) pageOneCompleted = true;

        const pageText =
          `Page ${String(pageNumber).padStart(2, '0')} contains searchable embedded text and preserves its original page order.`;
        return {
          items: [{
            str: pageText,
            transform: [12, 0, 0, 12, 40, 400],
            width: pageText.length * 5.5,
            height: 12,
          }],
        };
      },
    }),
  } as any;

  const delivered: Array<{ chapters: Array<{ content: string }>; done: number; total: number }> = [];
  const { convertPdfDocumentToEbook } = await import('../src/utils/pdfEbookExtractor.ts');
  const result = await convertPdfDocumentToEbook(pdf, 'PDF 性能回归测试', {
    onBatchReady: (chapters, done, total) => delivered.push({ chapters, done, total }),
  });

  assert.equal(result.pageCount, totalPages);
  assert.equal(result.cleanPages, totalPages);
  assert.equal(result.ocrPages, 0);
  assert.ok(result.chapters.length > 0, 'embedded text should form readable chapters');

  const allChapterText = result.chapters.map((chapter) => chapter.content).join('\n');
  for (let page = 1; page <= totalPages; page += 1) {
    assert.ok(
      allChapterText.includes(`Page ${String(page).padStart(2, '0')}`),
      `converted chapters must preserve page ${page}`,
    );
  }

  assert.ok(delivered.length >= 2, 'partial chapter snapshots should be delivered during extraction');
  assert.ok(
    delivered.some((batch) => batch.done < totalPages),
    'at least one chapter snapshot must arrive before the full PDF is extracted',
  );
  assert.equal(delivered[delivered.length - 1]?.done, totalPages);
  assert.ok(maxActiveTextExtractions > 1, 'page extraction should run concurrently');
  assert.ok(maxActiveTextExtractions <= 8, 'page extraction concurrency must remain bounded at eight');
  assert.equal(
    laterPageStartedBeforePageOneCompleted,
    true,
    'page 9 must start before deliberately slow page 1 completes (sliding window, not fixed batches)',
  );
}

async function main() {
  await verifyPdfSlidingWindowAndIncrementalBatches();
  assert.equal(normalizeLookupWordKey('كِتَاب'), 'كتاب');
  assert.equal(normalizeLookupWordKey('BOOK'), 'book');

  const arabic: TestEntry = { word: 'كتاب', meaning: '书', partial: false };
  const english: TestEntry = { word: 'book', meaning: '书；书籍', partial: false };
  setCachedWordLookup(wordLookupCacheKey('كِتَاب', 'قرأت هذا الكتاب.', 'zh'), arabic);
  setCachedWordLookup(wordLookupCacheKey('BOOK', 'I read this book.', 'zh'), english);

  const originalFetch = globalThis.fetch;
  let networkCalls = 0;
  globalThis.fetch = (async () => {
    networkCalls += 1;
    throw new Error('A complete exact-context cache hit must not reach the network');
  }) as typeof fetch;

  try {
    const arabicResult = await fetchWordLookupEntry<TestEntry>({
      word: 'كتاب',
      contextSentence: 'قرأت هذا الكتاب.',
      lang: 'zh',
    });
    const englishResult = await fetchWordLookupEntry<TestEntry>({
      word: 'book',
      contextSentence: 'I read this book.',
      lang: 'zh',
    });

    assert.equal(arabicResult.entry?.meaning, '书');
    assert.equal(englishResult.entry?.meaning, '书；书籍');
    assert.equal(networkCalls, 0, 'complete exact-context cache hits should perform zero fetches');

    // A base entry should still appear instantly in the reader, but the shared
    // lookup must revalidate when a sentence is available so context meaning
    // is not silently lost.
    setCachedWordLookup(wordLookupCacheKey('read', '', 'zh'), {
      word: 'read',
      meaning: '阅读',
      partial: false,
    });
    globalThis.fetch = (async () => {
      networkCalls += 1;
      return {
        ok: true,
        json: async () => ({
          success: true,
          entry: {
            word: 'read',
            meaning: '阅读',
            contextMeaning: '在这个句子中表示理解文字。',
            partial: false,
          },
        }),
      } as Response;
    }) as typeof fetch;

    const contextual = await fetchWordLookupEntry<TestEntry & { contextMeaning?: string }>({
      word: 'read',
      contextSentence: 'I read the book every day.',
      lang: 'zh',
    });
    assert.equal(networkCalls, 1, 'base cache must revalidate when contextual meaning is requested');
    assert.equal(contextual.entry?.contextMeaning, '在这个句子中表示理解文字。');
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log('library instant performance: Arabic/English normalized cache hits passed (0 network calls).');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
