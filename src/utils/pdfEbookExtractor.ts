import { Util, getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist/build/pdf.mjs';
import {
  containsArabic,
  detectArabicVisualReversal,
  detectBrokenArabicEncoding,
  detectGarbledOrNumericPdfText,
  isArabicChar,
  isArabicCombiningMark,
  isArabicHeavyText,
  normalizeArabicProse,
  repairUnambiguousArabicLigatures,
  sanitizePdfExtractedText,
} from './arabicTextNormalize.ts';
import { sanitizeImportedBookText, sanitizeImportedChapterTitle } from './bookTextCleaner.ts';

export type EbookBlockKind = 'h1' | 'h2' | 'paragraph' | 'footnote' | 'table';

export interface EbookBlock {
  id: string;
  kind: EbookBlockKind;
  text: string;
  rows?: string[][];
}

export interface ExtractedEbookPage {
  pageNumber: number;
  dir: 'rtl' | 'ltr';
  blocks: EbookBlock[];
  plainText: string;
  isLikelyScanned: boolean;
  extractionIssue?: 'scanned' | 'garbled_arabic' | 'garbled_numeric';
  ocrApplied?: boolean;
}

export interface PdfTocItem {
  title: string;
  pageNumber: number;
  level: number;
}

interface TextSpanItem {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
}

function isCjkChar(ch: string): boolean {
  return /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch);
}

/**
 * Geometry-aware line joiner: uses actual horizontal PDF point gaps so adjacent
 * Arabic glyph runs (e.g., separate PDF text operators forming one cursive word
 * or diacritic mark) concatenate WITHOUT inserting spurious spaces.
 */
function joinVisualLineItems(items: TextSpanItem[], isRtl: boolean, avgFontSize: number): string {
  let out = '';
  let prevItem: TextSpanItem | null = null;

  for (const item of items) {
    const part = item.str.replace(/[\r\n]+/g, ' ');
    if (!part || !part.replace(/\s+/g, '')) {
      if (out && !out.endsWith(' ')) {
        out += ' ';
      }
      prevItem = item;
      continue;
    }

    if (!out) {
      out = part;
      prevItem = item;
      continue;
    }

    const prevLast = out[out.length - 1];
    const nextFirst = part[0];

    // Calculate true visual gap between adjacent PDF glyph spans
    const gap = prevItem
      ? isRtl
        ? prevItem.x - (item.x + item.width)
        : item.x - (prevItem.x + prevItem.width)
      : avgFontSize;

    const spaceThreshold = isRtl
      ? Math.max(1.4, avgFontSize * 0.17)
      : Math.max(1.2, avgFontSize * 0.14);

    if (prevLast === ' ' || nextFirst === ' ') {
      out += part;
    } else if (isArabicCombiningMark(nextFirst)) {
      // Never put a space before an Arabic Harakat / Tashkeel diacritic
      out += part;
    } else if (isRtl && isArabicChar(prevLast) && isArabicChar(nextFirst) && gap < spaceThreshold) {
      // Adjacent Arabic glyph runs inside the same cursive word
      out += part;
    } else if (!isRtl && isCjkChar(prevLast) && isCjkChar(nextFirst) && gap < avgFontSize * 0.45) {
      out += part;
    } else if (!isRtl && prevLast === '-' && /[a-z]/.test(nextFirst)) {
      out = out.slice(0, -1) + part;
    } else if (gap < Math.max(0.6, avgFontSize * 0.06)) {
      // Overlapping or directly touching glyph spans
      out += part;
    } else {
      out += ' ' + part;
    }

    prevItem = item;
  }

  return sanitizeImportedBookText(out, { preserveBlankLines: false });
}

function joinWrappedLines(lines: string[], isRtl: boolean): string {
  let out = '';
  for (const raw of lines) {
    const part = raw.replace(/\s+/g, ' ').trim();
    if (!part) continue;
    if (!out) {
      out = part;
      continue;
    }
    const prevLast = out[out.length - 1];
    const nextFirst = part[0];
    if (!isRtl && isCjkChar(prevLast) && isCjkChar(nextFirst)) {
      out += part;
    } else if (!isRtl && prevLast === '-' && /[a-z]/.test(nextFirst)) {
      out = out.slice(0, -1) + part;
    } else {
      out += ' ' + part;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function parseOcrMarkdownToBlocks(ocrText: string, pageNumber: number): EbookBlock[] {
  const blocks: EbookBlock[] = [];
  const rawSections = ocrText
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean);

  rawSections.forEach((sec, idx) => {
    const cleanText = (val: string) => (containsArabic(val) ? normalizeArabicProse(val) : val);
    if (sec.startsWith('## ')) {
      blocks.push({ id: `p${pageNumber}_ocr_${idx}`, kind: 'h1', text: cleanText(sec.replace(/^##\s+/, '').trim()) });
    } else if (sec.startsWith('### ')) {
      blocks.push({ id: `p${pageNumber}_ocr_${idx}`, kind: 'h2', text: cleanText(sec.replace(/^###\s+/, '').trim()) });
    } else if (sec.startsWith('[脚注]') || sec.startsWith('[Footnote]')) {
      blocks.push({
        id: `p${pageNumber}_ocr_${idx}`,
        kind: 'footnote',
        text: cleanText(sec.replace(/^\[(脚注|Footnote)\]\s*/, '').trim()),
      });
    } else {
      blocks.push({
        id: `p${pageNumber}_ocr_${idx}`,
        kind: 'paragraph',
        text: cleanText(sec.replace(/\n+/g, ' ').trim()),
      });
    }
  });
  return blocks;
}

/**
 * Vision models without real image access sometimes "succeed" with refusal
 * prose ("No image was provided, please upload the page…"). That text must
 * never be accepted as book content — treat it as an OCR failure so the
 * caller degrades honestly instead of typesetting the refusal as a chapter.
 */
export function isLikelyOcrRefusal(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  const patterns = [
    /no image (or|was|has been) (provided|received|attached|supplied)/i,
    /no (scanned )?(page|image) (was )?(provided|received)/i,
    /please (upload|provide|attach).{0,50}(image|page|scan|photo)/i,
    /i (cannot|can't|can not|am unable to|'m unable to) (see|view|read|process|access).{0,40}(image|page|scan|photo|file)/i,
    /as an ai (language )?model/i,
    /没有(提供|收到|附上).{0,16}(图片|图像|页面|扫描)/,
    /请(上传|提供|附上).{0,24}(图片|图像|扫描|页面|照片)/,
    /无法(识别|读取|查看|处理).{0,16}(图片|图像|页面)/,
    /未(收到|提供).{0,12}(图片|图像|页面)/,
  ];
  return patterns.some((re) => re.test(t));
}

/**
 * Extracts structured, reflowable ebook content (headings, paragraphs, footnotes, tables)
 * from any PDF page via pdfjs-dist geometry, with full Arabic cursive & RTL normalization.
 */
export async function extractStructuredPdfPage(
  pdf: PDFDocumentProxy,
  pageNumber: number
): Promise<ExtractedEbookPage> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const textContent = await page.getTextContent();

  const rawItems: TextSpanItem[] = [];
  const fontSizes: number[] = [];

  for (const item of textContent.items as any[]) {
    if (!item || typeof item.str !== 'string') continue;
    const str = item.str.replace(/\u0000/g, '');
    if (!str.trim()) continue;
    const tx = Util.transform(viewport.transform, item.transform);
    const fontSize = Math.max(6, Math.hypot(tx[0], tx[1]) || Math.abs(item.height) || 12);
    const x = tx[4];
    const y = tx[5];
    const width = Math.max(0.5, Number(item.width || 0));
    rawItems.push({ str, x, y, width, fontSize });
    if (str.trim().length >= 2) fontSizes.push(fontSize);
  }

  if (rawItems.length === 0) {
    return {
      pageNumber,
      dir: 'ltr',
      blocks: [],
      plainText: '',
      isLikelyScanned: true,
      extractionIssue: 'scanned',
    };
  }

  const fullRawSample = rawItems.map((i) => i.str).join(' ');
  const isRtl = isArabicHeavyText(fullRawSample);

  const sortedSizes = [...fontSizes].sort((a, b) => a - b);
  const medianFontSize = sortedSizes[Math.floor(sortedSizes.length * 0.5)] || 12;

  // Group items into visual horizontal lines by y-coordinate proximity
  rawItems.sort((a, b) => a.y - b.y);
  interface VisualLine {
    y: number;
    avgFontSize: number;
    minX: number;
    maxX: number;
    items: TextSpanItem[];
    rawText: string;
    text: string;
    columnSegments: string[];
  }

  const lines: VisualLine[] = [];
  for (const it of rawItems) {
    const tol = Math.max(4, it.fontSize * 0.55);
    // rawItems are sorted by y, so only the most recent nearby rows can match.
    // Avoid the old full lines.find() scan for every span (quadratic on dense PDFs).
    let existing: VisualLine | undefined;
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const candidate = lines[i];
      const delta = it.y - candidate.y;
      if (delta > tol) break;
      if (Math.abs(delta) <= tol) {
        // Preserve the previous lines.find() behavior: prefer the earliest
        // matching row when unusually tall glyphs make two rows overlap.
        existing = candidate;
      }
    }
    if (existing) {
      existing.items.push(it);
      existing.y = (existing.y * (existing.items.length - 1) + it.y) / existing.items.length;
    } else {
      lines.push({
        y: it.y,
        avgFontSize: it.fontSize,
        minX: it.x,
        maxX: it.x + it.width,
        items: [it],
        rawText: '',
        text: '',
        columnSegments: [],
      });
    }
  }

  lines.sort((a, b) => a.y - b.y);

  // First pass: sort spans spatially and assemble raw line text (keeping Presentation Forms intact for reversal check)
  for (const line of lines) {
    // For RTL, sort by right edge descending so spans flow right-to-left naturally
    line.items.sort((a, b) => (isRtl ? (b.x + b.width) - (a.x + a.width) : a.x - b.x));
    line.avgFontSize = line.items.reduce((acc, i) => acc + i.fontSize, 0) / line.items.length;
    let minX = Infinity;
    let maxX = -Infinity;
    for (const item of line.items) {
      if (item.x < minX) minX = item.x;
      const right = item.x + item.width;
      if (right > maxX) maxX = right;
    }
    line.minX = Number.isFinite(minX) ? minX : 0;
    line.maxX = Number.isFinite(maxX) ? maxX : 0;
    line.rawText = joinVisualLineItems(line.items, isRtl, line.avgFontSize);
  }

  // Detect page-level visually-reversed Arabic BEFORE NFKC normalization
  const pageRawLinesSample = lines.map((l) => l.rawText).join('\n');
  const pageIsVisuallyReversed = isRtl && detectArabicVisualReversal(pageRawLinesSample);

  const normalizeTextForPage = (raw: string): string => {
    const cleaned = sanitizePdfExtractedText(raw);
    if (!cleaned) return '';
    if (!containsArabic(cleaned)) return cleaned.replace(/\s+/g, ' ').trim();
    return normalizeArabicProse(cleaned, {
      forceReverse: pageIsVisuallyReversed,
      skipReverseCheck: pageIsVisuallyReversed,
    });
  };

  // Second pass: normalize each line & detect tabular columns
  for (const line of lines) {
    line.text = normalizeTextForPage(line.rawText);

    const cols: string[] = [];
    let currentCol: TextSpanItem[] = [];
    for (let i = 0; i < line.items.length; i++) {
      const cur = line.items[i];
      if (i > 0) {
        const prev = line.items[i - 1];
        const gap = isRtl ? prev.x - (cur.x + cur.width) : cur.x - (prev.x + prev.width);
        if (gap > Math.max(26, line.avgFontSize * 2.4)) {
          const joined = normalizeTextForPage(joinVisualLineItems(currentCol, isRtl, line.avgFontSize));
          if (joined) cols.push(joined);
          currentCol = [];
        }
      }
      currentCol.push(cur);
    }
    const lastCol = normalizeTextForPage(joinVisualLineItems(currentCol, isRtl, line.avgFontSize));
    if (lastCol) cols.push(lastCol);
    line.columnSegments = cols;
  }

  // Filter out standalone page numbers, folios, and pure symbol/separator noise anywhere on the page
  // Remove repeated running headers/footers that appear as short lines at page edges.
  const edgeCounts = new Map<string, number>();
  for (const line of lines) {
    const t = sanitizeImportedBookText(line.text, { preserveBlankLines: false }).toLowerCase();
    if (!t || t.length > 90) continue;
    const nearEdge = line.y < viewport.height * 0.1 || line.y > viewport.height * 0.9;
    if (nearEdge) edgeCounts.set(t, (edgeCounts.get(t) || 0) + 1);
  }

  const filteredLines = lines.filter((line) => {
    const trimmed = sanitizeImportedBookText(line.text, { preserveBlankLines: false });
    if (!trimmed) return false;
    line.text = trimmed;
    const isStandaloneNum =
      /^[-–—()[\]\s]*(?:第\s*[\d一二三四五六七八九十百千万]+\s*[页頁]|page\s*\d+|p\.?\s*\d+|صفحة\s*[\d٠-٩]+|ص\s*[:.]?\s*[\d٠-٩]+|[\d٠-٩]{1,4}|[ivxlcdm]{1,6})[-–—()[\]\s]*$/i.test(
        trimmed
      );
    if (isStandaloneNum) return false;
    const nearEdge = line.y < viewport.height * 0.1 || line.y > viewport.height * 0.9;
    const edgeKey = trimmed.toLowerCase();
    if (nearEdge && (edgeCounts.get(edgeKey) || 0) >= 2 && trimmed.length <= 70) return false;
    return true;
  });

  // Reconstruct structured blocks (headings, paragraphs, tables, footnotes)
  const blocks: EbookBlock[] = [];
  let paraBuffer: string[] = [];
  let footnoteBuffer: string[] = [];
  let tableRows: string[][] = [];
  let prevLine: VisualLine | null = null;

  const flushParagraph = () => {
    if (paraBuffer.length === 0) return;
    const text = joinWrappedLines(paraBuffer, isRtl);
    if (text) {
      blocks.push({ id: `p${pageNumber}_b${blocks.length}`, kind: 'paragraph', text });
    }
    paraBuffer = [];
  };

  const flushFootnote = () => {
    if (footnoteBuffer.length === 0) return;
    const text = joinWrappedLines(footnoteBuffer, isRtl);
    if (text) {
      blocks.push({ id: `p${pageNumber}_fn${blocks.length}`, kind: 'footnote', text });
    }
    footnoteBuffer = [];
  };

  const flushTable = () => {
    if (tableRows.length === 0) return;
    if (tableRows.length >= 2) {
      blocks.push({
        id: `p${pageNumber}_tb${blocks.length}`,
        kind: 'table',
        text: tableRows.map((r) => r.join(' | ')).join('\n'),
        rows: tableRows,
      });
    } else {
      paraBuffer.push(tableRows[0].join('  '));
      flushParagraph();
    }
    tableRows = [];
  };

  const lineGaps: number[] = [];
  for (let i = 1; i < filteredLines.length; i++) {
    const g = filteredLines[i].y - filteredLines[i - 1].y;
    if (g > 2 && g < medianFontSize * 4) lineGaps.push(g);
  }
  lineGaps.sort((a, b) => a - b);
  const medianGap = lineGaps[Math.floor(lineGaps.length * 0.5)] || medianFontSize * 1.45;

  for (const line of filteredLines) {
    const isFootnote = line.y > viewport.height * 0.78 && line.avgFontSize <= medianFontSize * 0.86;
    const isH1 = !isFootnote && line.avgFontSize >= medianFontSize * 1.38 && line.text.length <= 120;
    const isH2 = !isFootnote && !isH1 && line.avgFontSize >= medianFontSize * 1.18 && line.text.length <= 120;
    const isTableRow = !isFootnote && !isH1 && !isH2 && line.columnSegments.length >= 3;

    if (isTableRow) {
      flushParagraph();
      flushFootnote();
      tableRows.push(line.columnSegments);
      prevLine = line;
      continue;
    } else if (tableRows.length > 0) {
      flushTable();
    }

    if (isFootnote) {
      flushParagraph();
      footnoteBuffer.push(line.text);
      prevLine = line;
      continue;
    } else if (footnoteBuffer.length > 0) {
      flushFootnote();
    }

    if (isH1 || isH2) {
      flushParagraph();
      blocks.push({
        id: `p${pageNumber}_h${blocks.length}`,
        kind: isH1 ? 'h1' : 'h2',
        text: line.text,
      });
      prevLine = line;
      continue;
    }

    // Decide whether to start a new paragraph based on vertical spacing or sentence end + indent
    if (prevLine && paraBuffer.length > 0) {
      const yGap = line.y - prevLine.y;
      const endsSentence = /[.!?。？！؛؟:：»”’]$/.test(prevLine.text);
      const isParagraphGap = yGap > medianGap * 1.42;
      const indentShift = isRtl
        ? prevLine.maxX - line.maxX > medianFontSize * 1.1
        : line.minX - prevLine.minX > medianFontSize * 1.1;
      if (isParagraphGap || (endsSentence && indentShift)) {
        flushParagraph();
      }
    }

    paraBuffer.push(line.text);
    prevLine = line;
  }

  flushTable();
  flushParagraph();
  flushFootnote();

  const plainText = sanitizePdfExtractedText(blocks.map((b) => b.text).join('\n\n'));
  const nonSpaceChars = plainText.replace(/\s+/g, '').length;
  const hasBrokenArabic =
    detectBrokenArabicEncoding(plainText) || detectBrokenArabicEncoding(pageRawLinesSample);
  const hasGarbledOrNumeric =
    !hasBrokenArabic &&
    (detectGarbledOrNumericPdfText(plainText) || detectGarbledOrNumericPdfText(pageRawLinesSample));
  const isScanned = nonSpaceChars < 28;
  const isUnusableTextLayer = isScanned || hasBrokenArabic || hasGarbledOrNumeric;

  return {
    pageNumber,
    dir: isRtl ? 'rtl' : 'ltr',
    blocks: isUnusableTextLayer ? [] : blocks,
    plainText: isUnusableTextLayer ? '' : plainText,
    isLikelyScanned: isUnusableTextLayer,
    extractionIssue: hasBrokenArabic
      ? 'garbled_arabic'
      : hasGarbledOrNumeric
        ? 'garbled_numeric'
        : isScanned
          ? 'scanned'
          : undefined,
  };
}

/**
 * Extracts real embedded PDF outline / chapters into a flat TOC list.
 */
export async function extractPdfToc(pdf: PDFDocumentProxy): Promise<PdfTocItem[]> {
  try {
    const outline = await pdf.getOutline();
    if (!Array.isArray(outline) || outline.length === 0) return [];
    const items: PdfTocItem[] = [];

    const walk = async (nodes: any[], level: number) => {
      for (const node of nodes) {
        if (items.length >= 160) return;
        const rawTitle = String(node?.title || '').trim();
        const title = containsArabic(rawTitle)
          ? repairUnambiguousArabicLigatures(normalizeArabicProse(rawTitle))
          : rawTitle;
        let pageNumber = 1;
        try {
          let dest = node.dest;
          if (typeof dest === 'string') {
            dest = await pdf.getDestination(dest);
          }
          if (Array.isArray(dest) && dest[0]) {
            const idx = await pdf.getPageIndex(dest[0]);
            if (Number.isFinite(idx)) pageNumber = idx + 1;
          }
        } catch {
          // fallback page 1
        }
        if (title) {
          items.push({ title, pageNumber, level });
        }
        if (Array.isArray(node.items) && node.items.length > 0) {
          await walk(node.items, level + 1);
        }
      }
    };

    await walk(outline, 0);
    return items;
  } catch {
    return [];
  }
}

/**
 * Renders a PDF page into a compact JPEG data URL offscreen for Gemini Vision OCR (scanned PDFs).
 */
export async function renderPdfPageToJpegDataUrl(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  scale = 1.0,
  opts?: { maxEdge?: number; quality?: number }
): Promise<string> {
  const page = await pdf.getPage(pageNumber);
  const baseVp = page.getViewport({ scale: 1 });
  const maxEdge = opts?.maxEdge ?? 880;
  const quality = opts?.quality ?? 0.62;
  const longestBase = Math.max(1, baseVp.width, baseVp.height);
  const clampedScale = Math.min(scale, maxEdge / longestBase);
  const viewport = page.getViewport({ scale: Math.max(0.35, clampedScale) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas context unavailable');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  canvas.width = 0;
  canvas.height = 0;
  return dataUrl;
}

/**
 * Renders Page 1 of a PDF into a crisp, compact 2:3-friendly book cover JPEG data URL.
 */
export async function renderPdfCoverThumbnail(pdf: PDFDocumentProxy): Promise<string | undefined> {
  try {
    const page = await pdf.getPage(1);
    const baseVp = page.getViewport({ scale: 1 });
    const targetWidth = 360;
    const scale = Math.min(1.4, Math.max(0.4, targetWidth / Math.max(1, baseVp.width)));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return undefined;
    ctx.fillStyle = '#FAF8F4';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    canvas.width = 0;
    canvas.height = 0;
    return dataUrl;
  } catch {
    return undefined;
  }
}

export interface ConvertedPdfChapter {
  id: string;
  title: string;
  content: string;
}

export interface WholePdfConversionProgress {
  stage: 'analyzing' | 'extracting' | 'ocr' | 'finalizing';
  currentPage: number;
  totalPages: number;
  cleanPages: number;
  ocrPages: number;
  message: string;
}

export interface WholePdfConversionResult {
  chapters: ConvertedPdfChapter[];
  language: 'ar' | 'zh' | 'en';
  pageCount: number;
  cleanPages: number;
  ocrPages: number;
  coverageRatio: number;
  isFullElectronicCoverage: boolean;
  needsFurtherOcrPages: number[];
  coverImage?: string;
}

/**
 * Converts an ENTIRE PDF document into clean, structured electronic book chapters in one pass:
 *  - Extracts clean Unicode pages in parallel batches (8 pages at once) across the whole book
 *  - Detects scanned / garbled-number / broken-Arabic pages automatically (NEVER leaking raw numbers)
 *  - Computes exact full-book coverageRatio so partial/scanned 100+ page PDFs are NEVER truncated to 2 chapters
 */
/** SHA-256 of raw file bytes (hex). Used as the server-side per-page OCR cache key. */
export async function computeFileHash(data: ArrayBuffer | Uint8Array): Promise<string> {
  try {
    const buf = data instanceof Uint8Array ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data;
    const digest = await crypto.subtle.digest('SHA-256', buf as ArrayBuffer);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return '';
  }
}

export async function convertPdfDocumentToEbook(
  pdf: PDFDocumentProxy,
  bookTitle: string,
  options?: {
    maxAutoOcrPages?: number;
    onProgress?: (p: WholePdfConversionProgress) => void;
    onBatchReady?: (chapters: ConvertedPdfChapter[], donePages: number, totalPages: number) => void;
    signal?: AbortSignal;
    /** SHA-256 of the source file bytes; enables the server persistent per-page OCR cache. */
    fileHash?: string;
  }
): Promise<WholePdfConversionResult> {
  const totalPages = pdf.numPages;
  const maxAutoOcrPages = options?.maxAutoOcrPages ?? 0;
  const onProgress = options?.onProgress;

  onProgress?.({
    stage: 'analyzing',
    currentPage: 0,
    totalPages,
    cleanPages: 0,
    ocrPages: 0,
    message: `正在快速解析目录与封面（共 ${totalPages} 页）…`,
  });

  const [toc, coverImage] = await Promise.all([
    extractPdfToc(pdf),
    renderPdfCoverThumbnail(pdf),
  ]);

  const pageTexts = new Map<number, string>();
  const scannedOrGarbledPages: number[] = [];
  let arCharTotal = 0;
  let zhCharTotal = 0;
  let enCharTotal = 0;
  let cleanPages = 0;

  // Pass 1: bounded sliding-window extraction. Unlike fixed batches, every
  // completed page immediately frees a slot for the next page, so one slow
  // page cannot stall the other seven and the following batch.
  const BATCH_SIZE = 8;
  const EXTRACT_CONCURRENCY = 8;
  let nextPage = 1;
  let processedPages = 0;
  const extractionInFlight = new Set<Promise<void>>();

  const publishExtractionProgress = () => {
    onProgress?.({
      stage: 'extracting',
      currentPage: processedPages,
      totalPages,
      cleanPages,
      ocrPages: 0,
      message: `正在极速解析全书文字：已处理 ${processedPages} / ${totalPages} 页…`,
    });

    // Deliver each completed group as soon as it is ready. Page order is
    // reconstructed by assemblePagesIntoChapters, not by completion order.
    if (options?.onBatchReady && pageTexts.size > 0) {
      const partialChapters = assemblePagesIntoChapters(pageTexts, toc, totalPages, bookTitle);
      if (partialChapters.length > 0) {
        options.onBatchReady(partialChapters, processedPages, totalPages);
      }
    }
  };

  const launchNextExtraction = (): void => {
    if (options?.signal?.aborted || nextPage > totalPages) return;
    const pageNumber = nextPage++;
    let task!: Promise<void>;

    task = (async () => {
      try {
        const ep = await extractStructuredPdfPage(pdf, pageNumber);
        if (ep && !ep.isLikelyScanned && ep.plainText.trim().length >= 24) {
          const formatted = sanitizeImportedBookText(
            ep.blocks
              .map((b) => sanitizeImportedBookText(b.text, { preserveBlankLines: true }))
              .filter(Boolean)
              .join('\n\n'),
            { preserveBlankLines: true }
          );
          if (formatted) {
            pageTexts.set(pageNumber, formatted);
            cleanPages += 1;
            arCharTotal += (formatted.match(/[\u0600-\u06FF]/g) || []).length;
            zhCharTotal += (formatted.match(/[\u4E00-\u9FFF]/g) || []).length;
            enCharTotal += (formatted.match(/[A-Za-z]/g) || []).length;
          } else {
            scannedOrGarbledPages.push(pageNumber);
          }
        } else {
          scannedOrGarbledPages.push(pageNumber);
        }
      } catch {
        scannedOrGarbledPages.push(pageNumber);
      }

      processedPages += 1;
      if (processedPages % BATCH_SIZE === 0 || processedPages === totalPages) {
        publishExtractionProgress();
      }
    })().finally(() => {
      extractionInFlight.delete(task);
      launchNextExtraction();
    });

    extractionInFlight.add(task);
  };

  for (let i = 0; i < Math.min(EXTRACT_CONCURRENCY, totalPages); i += 1) {
    launchNextExtraction();
  }
  while (extractionInFlight.size > 0) {
    await Promise.race(extractionInFlight);
  }
  // Preserve the last partial progress update when a caller cancels mid-book.
  if (processedPages > 0 && processedPages % BATCH_SIZE !== 0) {
    publishExtractionProgress();
  }
  scannedOrGarbledPages.sort((a, b) => a - b);

  // Pass 2: Optional Vision OCR only when explicitly requested (maxAutoOcrPages > 0)
  let ocrPages = 0;
  const remainingOcrPages: number[] = [];
  if (scannedOrGarbledPages.length > 0 && maxAutoOcrPages > 0 && !options?.signal?.aborted) {
    const pagesToOcrNow = scannedOrGarbledPages.slice(0, maxAutoOcrPages);
    for (let k = maxAutoOcrPages; k < scannedOrGarbledPages.length; k++) {
      remainingOcrPages.push(scannedOrGarbledPages[k]);
    }

    const languageHint =
      arCharTotal > zhCharTotal && arCharTotal > enCharTotal
        ? 'ar'
        : /[\u0600-\u06FF]/.test(bookTitle)
          ? 'ar'
          : zhCharTotal > enCharTotal || /[\u4E00-\u9FFF]/.test(bookTitle)
            ? 'zh'
            : 'auto';

    // Sliding-window pool (Library 2.0): keep OCR_CONCURRENCY pages in flight;
    // a finished page immediately frees its slot instead of waiting for the
    // slowest page of a fixed chunk. Results land in pageTexts by page number.
    const OCR_CONCURRENCY = 6;
    let consecutiveFailures = 0;
    let poolAborted = false;
    const fileHash = options?.fileHash || '';

    const ocrOnePage = async (pNum: number): Promise<{ ok: boolean; cleanBody: string; rateLimited: boolean }> => {
      try {
        const jpeg = await renderPdfPageToJpegDataUrl(pdf, pNum, 0.96, { maxEdge: 840, quality: 0.6 });
        const res = await fetch('/api/library/ai/ocr-page', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pageImageBase64: jpeg,
            pageNumber: pNum,
            bookTitle,
            language: languageHint,
            ...(fileHash ? { fileHash } : {}),
          }),
          signal: options?.signal,
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success && typeof data.text === 'string' && data.text.trim().length > 12) {
          const blocks = parseOcrMarkdownToBlocks(data.text, pNum);
          const cleanBody = blocks.map((b) => b.text).filter(Boolean).join('\n\n').trim();
          if (cleanBody && !detectGarbledOrNumericPdfText(cleanBody) && !isLikelyOcrRefusal(cleanBody)) {
            return { ok: true, cleanBody, rateLimited: false };
          }
        }
        // 429 / retryable fast-fail: page stays pending but must not count
        // toward the consecutive-failure abort (quota ≠ broken pipeline).
        const rateLimited = res.status === 429 || data?.retryable === true || typeof data?.retryAfterMs === 'number';
        return { ok: false, cleanBody: '', rateLimited };
      } catch {
        return { ok: false, cleanBody: '', rateLimited: false };
      }
    };

    let cursor = 0;
    const inFlight = new Set<Promise<void>>();
    const launch = (): void => {
      if (poolAborted || options?.signal?.aborted || cursor >= pagesToOcrNow.length) return;
      const pNum = pagesToOcrNow[cursor++];
      const holder: { task?: Promise<void> } = {};
      holder.task = (async () => {
        const item = await ocrOnePage(pNum);
        if (holder.task) inFlight.delete(holder.task);
        if (item.ok) {
          pageTexts.set(pNum, item.cleanBody);
          ocrPages += 1;
          consecutiveFailures = 0;
          arCharTotal += (item.cleanBody.match(/[\u0600-\u06FF]/g) || []).length;
          zhCharTotal += (item.cleanBody.match(/[\u4E00-\u9FFF]/g) || []).length;
          enCharTotal += (item.cleanBody.match(/[A-Za-z]/g) || []).length;
          // Incremental delivery: every finished page can reach the reader
          // immediately (callers throttle persistence/opening).
          if (options?.onBatchReady) {
            const partialChapters = assemblePagesIntoChapters(pageTexts, toc, totalPages, bookTitle);
            options.onBatchReady(partialChapters, cleanPages + ocrPages, totalPages);
          }
        } else {
          remainingOcrPages.push(pNum);
          if (!item.rateLimited) {
            consecutiveFailures += 1;
            if (consecutiveFailures >= 4) {
              poolAborted = true;
              for (let k = cursor; k < pagesToOcrNow.length; k++) remainingOcrPages.push(pagesToOcrNow[k]);
              cursor = pagesToOcrNow.length;
            }
          }
        }
        onProgress?.({
          stage: 'ocr',
          currentPage: cleanPages + ocrPages,
          totalPages,
          cleanPages,
          ocrPages,
          message: `正在 AI 识字精排（${cleanPages + ocrPages}/${totalPages}）…`,
        });
        launch();
      })();
      inFlight.add(holder.task);
    };
    for (let n = 0; n < Math.min(OCR_CONCURRENCY, pagesToOcrNow.length); n++) launch();
    while (inFlight.size > 0) await Promise.race(inFlight);
  } else if (scannedOrGarbledPages.length > 0) {
    for (let k = 0; k < scannedOrGarbledPages.length; k++) {
      remainingOcrPages.push(scannedOrGarbledPages[k]);
    }
  }

  onProgress?.({
    stage: 'finalizing',
    currentPage: totalPages,
    totalPages,
    cleanPages,
    ocrPages,
    message: '正在整理电子书目录并保存到书架…',
  });

  // Coverage counts BOTH clean text-layer pages and OCR-recognized pages.
  // (Previously only cleanPages counted, so a fully scanned book whose pages
  // were all OCR'd still scored 0% and its chapters were discarded.)
  const coveredPages = cleanPages + ocrPages;
  const coverageRatio = totalPages > 0 ? coveredPages / totalPages : 0;
  const isFullElectronicCoverage =
    totalPages > 0 && (totalPages <= 2 ? coveredPages >= 1 : coverageRatio >= 0.9);

  // Always return whatever usable text was extracted (clean or OCR), even when
  // coverage is partial: garbled/scanned pages were already blanked during
  // extraction, so partial chapters are safe to read in the unified reader.
  // Discarding them forced every mixed/scanned PDF back into the old viewer.
  const extractedChars = Array.from(pageTexts.values()).reduce((acc, t) => acc + t.trim().length, 0);
  const chapters = extractedChars >= 120
    ? assemblePagesIntoChapters(pageTexts, toc, totalPages, bookTitle)
    : [];

  const detectedLang: 'ar' | 'zh' | 'en' =
    arCharTotal >= Math.max(zhCharTotal, enCharTotal) && (arCharTotal > 20 || /[\u0600-\u06FF]/.test(bookTitle))
      ? 'ar'
      : zhCharTotal >= enCharTotal && (zhCharTotal > 20 || /[\u4E00-\u9FFF]/.test(bookTitle))
        ? 'zh'
        : 'en';

  return {
    chapters,
    language: detectedLang,
    pageCount: totalPages,
    cleanPages,
    ocrPages,
    coverageRatio,
    isFullElectronicCoverage,
    needsFurtherOcrPages: remainingOcrPages,
    coverImage,
  };
}

function assemblePagesIntoChapters(
  pageTexts: Map<number, string>,
  toc: PdfTocItem[],
  totalPages: number,
  bookTitle: string
): ConvertedPdfChapter[] {
  const sortedPageNums = Array.from(pageTexts.keys()).sort((a, b) => a - b);
  if (sortedPageNums.length === 0) return [];

  // Use embedded PDF TOC bookmarks only when they provide genuine multi-chapter coverage
  // (avoid collapsing a 100-page PDF into 2 giant chapters if TOC only has 2 top-level bookmarks)
  const topToc = toc
    .filter((t) => t.level <= 1 && t.pageNumber >= 1 && t.pageNumber <= totalPages)
    .reduce<PdfTocItem[]>((acc, item) => {
      if (!acc.some((x) => x.pageNumber === item.pageNumber)) acc.push(item);
      return acc;
    }, [])
    .sort((a, b) => a.pageNumber - b.pageNumber);

  if (topToc.length >= 3 || (topToc.length >= 2 && totalPages <= 25)) {
    const chapters: ConvertedPdfChapter[] = [];
    const prePages = sortedPageNums.filter((p) => p < topToc[0].pageNumber);
    if (prePages.length > 0) {
      chapters.push({
        id: 'ch_preface',
        title: '前言 / 卷首',
        content: prePages.map((p) => pageTexts.get(p) || '').filter(Boolean).join('\n\n'),
      });
    }
    for (let i = 0; i < topToc.length; i++) {
      const startP = topToc[i].pageNumber;
      const endP = i + 1 < topToc.length ? topToc[i + 1].pageNumber - 1 : totalPages;
      const chPages = sortedPageNums.filter((p) => p >= startP && p <= endP);
      if (chPages.length === 0) continue;

      // Subdivide overly long TOC ranges (> 25 pages) into readable ~12-page sections
      if (chPages.length > 25) {
        for (let k = 0; k < chPages.length; k += 12) {
          const sub = chPages.slice(k, k + 12);
          const body = sub.map((p) => pageTexts.get(p) || '').filter(Boolean).join('\n\n').trim();
          if (!body) continue;
          chapters.push({
            id: `ch_${chapters.length + 1}`,
            title: sanitizeImportedChapterTitle(
              `${topToc[i].title.slice(0, 90)}（第 ${sub[0]}–${sub[sub.length - 1]} 页）`,
              `第 ${chapters.length + 1} 章`
            ),
            content: body,
          });
        }
      } else {
        const body = chPages.map((p) => pageTexts.get(p) || '').filter(Boolean).join('\n\n').trim();
        if (body) {
          chapters.push({
            id: `ch_${chapters.length + 1}`,
            title: sanitizeImportedChapterTitle(topToc[i].title.slice(0, 120), `第 ${chapters.length + 1} 章`),
            content: body,
          });
        }
      }
    }
    if (chapters.length > 0) return chapters;
  }

  // Fallback: Group cleanly into well-proportioned electronic chapters covering ALL extracted pages
  const PAGES_PER_CHAPTER = sortedPageNums.length <= 16 ? 4 : 8;
  const chapters: ConvertedPdfChapter[] = [];
  for (let i = 0; i < sortedPageNums.length; i += PAGES_PER_CHAPTER) {
    const slice = sortedPageNums.slice(i, i + PAGES_PER_CHAPTER);
    const firstP = slice[0];
    const lastP = slice[slice.length - 1];
    const body = slice.map((p) => pageTexts.get(p) || '').filter(Boolean).join('\n\n').trim();
    if (!body) continue;
    const firstLine = sanitizeImportedChapterTitle(body.split('\n')[0] || '', '');
    const useHeading = firstLine.length >= 3 && firstLine.length <= 42 && !/[。！？.!?]$/.test(firstLine);
    const chNum = chapters.length + 1;
    chapters.push({
      id: `ch_${chNum}`,
      title: useHeading
        ? `${firstLine}（第 ${firstP}–${lastP} 页）`
        : firstP === lastP
          ? `${sanitizeImportedChapterTitle(bookTitle, '电子书').slice(0, 24)} · 第 ${firstP} 页`
          : `第 ${chNum} 部分（第 ${firstP}–${lastP} 页）`,
      content: body,
    });
  }
  return chapters;
}

/** Same proxy resolution PdfDocumentViewer uses, so raw external PDFs load through the site proxy. */
export function resolveProxyPdfUrl(rawUrl: string, title: string): string {
  if (!rawUrl) return rawUrl;
  if (rawUrl.startsWith('/api/library/pdf-stream') || rawUrl.startsWith('/api/library/ia-pdf-stream')) return rawUrl;
  if (rawUrl.startsWith('/api/library/local-pdfs/') || rawUrl.startsWith('/') || rawUrl.startsWith('blob:')) return rawUrl;
  const params = new URLSearchParams({ url: rawUrl, filename: title.slice(0, 80) });
  return `/api/library/pdf-stream?${params.toString()}`;
}

/**
 * Load a PDF from a URL and convert the whole document into electronic chapters
 * (same pipeline PdfDocumentViewer's "convert whole PDF" button uses), so the
 * library can open raw PDFs directly in the unified AppleBookReader.
 */
export async function convertPdfUrlToEbook(
  rawUrl: string,
  bookTitle: string,
  options?: {
    maxAutoOcrPages?: number;
    onProgress?: (p: WholePdfConversionProgress) => void;
    onBatchReady?: (chapters: ConvertedPdfChapter[], donePages: number, totalPages: number) => void;
    signal?: AbortSignal;
    fileHash?: string;
  }
): Promise<WholePdfConversionResult> {
  if (!GlobalWorkerOptions.workerSrc) {
    GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  }
  const task = getDocument({
    url: resolveProxyPdfUrl(rawUrl, bookTitle),
    withCredentials: false,
    cMapUrl: '/pdfjs-assets/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs-assets/standard_fonts/',
    wasmUrl: '/pdfjs-assets/wasm/',
    iccUrl: '/pdfjs-assets/iccs/',
    rangeChunkSize: 131072,
    disableAutoFetch: true,
    disableStream: false,
  });
  const pdf = await task.promise;
  try {
    return await convertPdfDocumentToEbook(pdf, bookTitle, options);
  } finally {
    try { await task.destroy(); } catch { /* ignore */ }
  }
}
