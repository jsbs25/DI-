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

async function main() {
  assert.equal(normalizeLookupWordKey('كِتَاب'), 'كتاب');
  assert.equal(normalizeLookupWordKey('BOOK'), 'book');

  const arabic: TestEntry = { word: 'كتاب', meaning: '书', partial: false };
  const english: TestEntry = { word: 'book', meaning: '书；书籍', partial: false };
  setCachedWordLookup(wordLookupCacheKey('كِتَاب', '', 'zh'), arabic);
  setCachedWordLookup(wordLookupCacheKey('BOOK', '', 'zh'), english);

  const originalFetch = globalThis.fetch;
  let networkCalls = 0;
  globalThis.fetch = (async () => {
    networkCalls += 1;
    throw new Error('A complete local cache hit must not reach the network');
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
    assert.equal(networkCalls, 0, 'complete local hits should perform zero fetches');
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log('library instant performance: Arabic/English normalized cache hits passed (0 network calls).');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
