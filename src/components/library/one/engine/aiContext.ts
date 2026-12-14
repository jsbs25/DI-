import type { Book, BookReadingPosition } from '../../../../types/index.ts';

export interface ReaderAiContext {
  bookId: string;
  title: string;
  author: string;
  language: string;
  format: 'epub' | 'pdf' | 'text';
  chapterId: string;
  chapterTitle: string;
  pageNumber?: number;
  locator: BookReadingPosition;
  selectedText: string;
  surroundingText: string;
}

export function buildReaderAiContext(input: {
  book: Book;
  format: ReaderAiContext['format'];
  chapterId: string;
  chapterTitle: string;
  locator: BookReadingPosition;
  selectedText: string;
  surroundingText?: string;
  pageNumber?: number;
}): ReaderAiContext {
  return {
    bookId: input.book.id,
    title: input.book.title,
    author: input.book.author || '',
    language: input.book.language || 'und',
    format: input.format,
    chapterId: input.chapterId,
    chapterTitle: input.chapterTitle,
    ...(Number.isFinite(input.pageNumber) && (input.pageNumber || 0) > 0
      ? { pageNumber: Math.floor(input.pageNumber!) }
      : {}),
    locator: input.locator,
    selectedText: String(input.selectedText || '').slice(0, 4000),
    surroundingText: String(input.surroundingText || input.selectedText || '').slice(0, 2200),
  };
}

/** A compact, deterministic context block; the model is explicitly told not to infer unseen pages. */
export function formatReaderAiContext(context: ReaderAiContext): string {
  const location = context.locator.type === 'epub-cfi'
    ? `EPUB CFI: ${context.locator.cfi}`
    : context.locator.type === 'pdf-page'
      ? `PDF page: ${context.locator.page}${context.locator.pageCount ? ` / ${context.locator.pageCount}` : ''}`
      : `Segment: ${(context.locator.segmentId || context.locator.segmentIndex) ?? 'unknown'}; offset: ${context.locator.offset}`;
  return [
    `Publication: ${context.title} — ${context.author}`,
    `Chapter: ${context.chapterTitle} (${context.chapterId})`,
    `Location: ${location}`,
    `Language: ${context.language}; format: ${context.format}`,
    'Use only the selected passage and supplied surrounding text. Do not claim to have read unseen pages or the whole book.',
    'Selected passage:',
    context.selectedText,
    'Surrounding text:',
    context.surroundingText,
  ].join('\n');
}
