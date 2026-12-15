// ONE Book Reader — pure core logic (segment-driven, unit-testable).
//
// Design rule (2026-11-29 rebuild): server segments are the single source of
// truth for book text. The reader renders paragraphs directly from segments;
// it never depends on chapter bodies that may have been stripped from list
// payloads. When a book has no server segments (local-only books), segments
// are built locally from chapter content with the same shape.

import type { Book, BookChapterOutline, BookSegmentItem } from '../../../types/index.ts';
import { isEpubFigureBlock } from '../../../utils/epubFigureUtils.ts';

export interface ReaderBlock {
  segIndex: number;
  chapterIndex: number;
  chapterId: string;
  /** Segment text (may be a sentence-chunk of a longer segment). */
  text: string;
  /** UTF-16 offset of this chunk within its source segment. */
  segmentOffset?: number;
  isChapterStart: boolean;
  /** True when this block is a continuation chunk of a split segment. */
  isContinuation: boolean;
}

export interface ReaderPage {
  chapterIndex: number;
  blocks: ReaderBlock[];
  firstSegIndex: number;
  lastSegIndex: number;
}

/** Split chapter content into paragraph strings (blank-line separated). */
export function splitParagraphs(content: string): string[] {
  return (content || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Build segments locally from book.chapters (used only when the server has no
 * segments for this book, e.g. local-only imports that were never uploaded).
 */
export function buildLocalSegments(book: Book): { segments: BookSegmentItem[]; outline: BookChapterOutline[] } {
  const segments: BookSegmentItem[] = [];
  const outline: BookChapterOutline[] = [];
  const chapters = book.chapters && book.chapters.length > 0
    ? book.chapters
    : [{ id: 'ch_1', title: book.title, content: book.description || '' }];
  chapters.forEach((ch, chapterIndex) => {
    const startSegmentIndex = segments.length;
    const paras = splitParagraphs(ch.content || '');
    const list = paras.length > 0 ? paras : [''];
    list.forEach((text, paragraphIndex) => {
      segments.push({
        index: segments.length,
        id: `${ch.id}_seg_${paragraphIndex}`,
        chapterIndex,
        chapterId: ch.id,
        chapterTitle: ch.title,
        paragraphIndex,
        isChapterStart: paragraphIndex === 0,
        text,
      });
    });
    outline.push({
      id: ch.id,
      title: ch.title,
      index: chapterIndex,
      charCount: (ch.content || '').length,
      segmentCount: segments.length - startSegmentIndex,
      startSegmentIndex,
    });
  });
  return { segments, outline };
}

/** Group loaded segments by chapter index, each list sorted by segment index. */
export function groupSegmentsByChapter(
  segments: Iterable<BookSegmentItem>
): Map<number, BookSegmentItem[]> {
  const byChapter = new Map<number, BookSegmentItem[]>();
  for (const seg of segments) {
    const arr = byChapter.get(seg.chapterIndex) || [];
    arr.push(seg);
    byChapter.set(seg.chapterIndex, arr);
  }
  for (const arr of byChapter.values()) arr.sort((a, b) => a.index - b.index);
  return byChapter;
}

/** Find which chapter a global segment index belongs to (outline-based). */
export function chapterIndexForSegment(outline: BookChapterOutline[], segIndex: number): number {
  let found = 0;
  for (const o of outline) {
    if (segIndex >= o.startSegmentIndex) found = o.index;
    else break;
  }
  return found;
}

/** Reading progress percent (0-100) from a global segment index. */
export function progressPercent(segIndex: number, totalSegments: number): number {
  if (totalSegments <= 0) return 0;
  const clamped = Math.max(0, Math.min(totalSegments - 1, segIndex));
  return Math.min(100, Math.max(0, Math.round(((clamped + 1) / totalSegments) * 100)));
}

/** Split a long paragraph into sentence chunks of at most ~maxChars. */
export function splitIntoSentenceChunks(text: string, maxChars: number): string[] {
  const trimmed = (text || '').trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxChars) return [trimmed];
  // Split into sentence units KEEPING trailing punctuation + whitespace, so
  // chunks reassemble to the exact original text (no inserted spaces between
  // CJK/Arabic sentences).
  const units = trimmed.match(/[^。！？.!؟؛\n]+[。！？.!؟؛\n]?\s*/g) || [trimmed];
  if (units.length <= 1) {
    const out: string[] = [];
    for (let i = 0; i < trimmed.length; i += maxChars) out.push(trimmed.slice(i, i + maxChars));
    return out;
  }
  const out: string[] = [];
  let buf = '';
  for (const unit of units) {
    if (buf && buf.length + unit.length > maxChars) {
      out.push(buf);
      buf = unit;
    } else {
      buf += unit;
    }
  }
  if (buf) out.push(buf);
  return out;
}

/**
 * Turn a chapter's segments into render blocks, splitting oversized segments
 * into sentence chunks so no single block can overflow a page by itself.
 * `maxBlockChars` is a coarse guard; precise fitting happens in paginateBlocks
 * via the measurer.
 */
export function segmentsToBlocks(segments: BookSegmentItem[], maxBlockChars = 900): ReaderBlock[] {
  const blocks: ReaderBlock[] = [];
  for (const seg of segments) {
    const text = (seg.text || '').trim();
    if (!text) continue;
    if (isEpubFigureBlock(text)) {
      blocks.push({
        segIndex: seg.index,
        chapterIndex: seg.chapterIndex,
        chapterId: seg.chapterId,
        text,
        segmentOffset: 0,
        isChapterStart: seg.isChapterStart,
        isContinuation: false,
      });
      continue;
    }
    const chunks = splitIntoSentenceChunks(text, maxBlockChars);
    let segmentOffset = 0;
    chunks.forEach((chunk, i) => {
      blocks.push({
        segIndex: seg.index,
        chapterIndex: seg.chapterIndex,
        chapterId: seg.chapterId,
        text: chunk,
        segmentOffset,
        isChapterStart: seg.isChapterStart && i === 0,
        isContinuation: i > 0,
      });
      segmentOffset += chunk.length;
    });
  }
  return blocks;
}

export type BlockMeasurer = (block: ReaderBlock) => number;

/**
 * Paginate blocks into pages using measured heights.
 * - `pageHeight` is the usable content height of one page.
 * - `gap` is vertical space between blocks.
 * - `firstPageReserve` reserves extra height on the chapter's first page
 *   (chapter title header).
 * A block taller than a full page is hard-split by characters until it fits,
 * so pagination always terminates and never drops text.
 */
export function paginateBlocks(
  blocks: ReaderBlock[],
  measure: BlockMeasurer,
  pageHeight: number,
  gap: number,
  firstPageReserve = 0
): ReaderPage[] {
  if (blocks.length === 0) return [];
  const safeHeight = Math.max(120, pageHeight);
  const pages: ReaderPage[] = [];
  let current: ReaderBlock[] = [];
  let used = 0;
  let isFirstPage = true;

  const capacity = () => (isFirstPage ? Math.max(80, safeHeight - firstPageReserve) : safeHeight);

  const flush = () => {
    if (current.length === 0) return;
    pages.push({
      chapterIndex: current[0].chapterIndex,
      blocks: current,
      firstSegIndex: current[0].segIndex,
      lastSegIndex: current[current.length - 1].segIndex,
    });
    current = [];
    used = 0;
    isFirstPage = false;
  };

  const place = (block: ReaderBlock) => {
    const h = Math.max(1, measure(block));
    if (h > capacity() && current.length === 0) {
      if (isEpubFigureBlock(block.text)) {
        current.push(block);
        used = h;
        flush();
        return;
      }
      // Single block taller than a page: hard-split by characters.
      const chunks = splitIntoSentenceChunks(block.text, Math.max(80, Math.floor(block.text.length / 2)));
      if (chunks.length <= 1 || chunks[0] === block.text) {
        // Cannot split further; place it anyway (page will scroll-clip in UI
        // only in pathological cases; text is never dropped).
        current.push(block);
        used = h;
        flush();
        return;
      }
      let splitOffset = block.segmentOffset || 0;
      chunks.forEach((chunk, i) => {
        place({
          ...block,
          text: chunk,
          segmentOffset: splitOffset,
          isContinuation: block.isContinuation || i > 0,
        });
        splitOffset += chunk.length;
      });
      return;
    }
    const extra = current.length > 0 ? gap : 0;
    if (current.length > 0 && used + extra + h > capacity()) {
      flush();
      current.push(block);
      used = h;
    } else {
      current.push(block);
      used += extra + h;
    }
  };

  for (const block of blocks) place(block);
  flush();
  return pages;
}

/** True when an outline carries real body characters (not just titles).
 *  A title-only chapter (the 2026-11-29 "only titles, blank pages" failure
 *  shape) has charCount ≈ title length; real body text is far longer. */
export function outlineHasBodyText(outline: BookChapterOutline[] | undefined | null): boolean {
  if (!outline || outline.length === 0) return false;
  return outline.some((o) => (o.charCount || 0) > (o.title?.length || 0) + 20);
}

/** Detect RTL reading direction from language code or sample text. */
export function isRtlBook(language: string | undefined, sampleText: string): boolean {
  const lang = (language || '').toLowerCase();
  if (lang.startsWith('ar') || lang.startsWith('fa') || lang.startsWith('ur') || lang.startsWith('he')) return true;
  const sample = (sampleText || '').slice(0, 400);
  const arabic = (sample.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g) || []).length;
  return arabic > 20 && arabic / Math.max(1, sample.length) > 0.3;
}
