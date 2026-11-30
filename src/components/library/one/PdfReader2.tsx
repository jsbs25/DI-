import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Search,
  Bookmark,
  Sparkles,
  ListTree,
  Rows3,
  Square,
  X,
  Loader2,
  ArrowLeft,
  Sun,
  Moon,
  BookOpen,
  FileText,
  Languages,
  Maximize2,
  RefreshCw,
  Image as ImageIcon,
  Minus,
  Plus,
} from 'lucide-react';
import { getDocument, GlobalWorkerOptions, OPS, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Book } from '../../../types/index.ts';
import type { ReadingAiAction } from '../../../../server/libraryReadingAi.ts';
import { containsArabic, normalizeArabicProse } from '../../../utils/arabicTextNormalize.ts';
import { isBookRtl, type LibraryLocale } from './libraryTypes.ts';
import { loadLocalBookBinary } from './libraryStorage.ts';
import {
  canUseOffscreenPdfRender,
  closePdfDocInWorker,
  getPdfPageTextInWorker,
  openPdfDocInWorker,
  probeAndOutlinePdfInWorker,
  renderPdfPageInWorker,
  renderPdfPageJpegInWorker,
  searchPdfDocInWorker,
} from './pdfWorkerClient.ts';
import {
  cleanTappedWord,
  extractContextSentence,
  tokenizeInteractiveWords,
} from './wordTapUtils.ts';
import { InstantWordCard } from './InstantWordCard.tsx';

if (typeof window !== 'undefined' && !GlobalWorkerOptions.workerSrc) {
  GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
}

type PdfThemeMode = 'day' | 'paper' | 'night';
type PdfDisplayMode = 'reader' | 'original';
type PdfFitMode = 'auto' | 'width' | 'page' | 'manual';

interface PdfTextSpan {
  str: string;
  leftPct: number;
  topPct: number;
  fontSizePx: number;
}

interface PdfSearchHit {
  pageNumber: number;
  snippet: string;
}

interface PdfOutlineNode {
  title: string;
  pageNumber: number;
}

export interface PdfAiSelectionOptions {
  action?: ReadingAiAction;
  contextPassage?: string;
  pageImageBase64?: string;
}

export interface PdfReader2Props {
  book: Book;
  pdfUrl?: string;
  locale: LibraryLocale;
  initialPage?: number;
  hasTextFallback?: boolean;
  onSwitchToTextView?: () => void;
  onClose: () => void;
  onProgressChange?: (pageNumber: number, totalPages: number) => void;
  onOpenAiWithSelection: (selectedText: string, pageNumber: number, options?: PdfAiSelectionOptions) => void;
  onTogglePageBookmark?: (pageNumber: number, excerpt: string) => void;
  bookmarkedPages?: number[];
}

interface CachedPageBitmap {
  bitmap?: ImageBitmap;
  canvas?: HTMLCanvasElement;
  w: number;
  h: number;
  dpr: number;
}

interface PdfPageCanvasProps {
  workerDocId: string | null;
  pdfDoc: PDFDocumentProxy | null;
  pageNumber: number;
  scale: number;
  theme: PdfThemeMode;
  shouldRender: boolean;
  activeWord: string | null;
  locale: LibraryLocale;
  serverPageImageUrl?: string;
  bitmapCache: Map<string, CachedPageBitmap>;
  pageTextCache: Map<number, string>;
  pageCanvasMap: Map<number, HTMLCanvasElement>;
  onPageRendered?: (pageNumber: number) => void;
  onPageMeasured?: (w: number, h: number) => void;
  onTextSelected: (text: string, pageNumber: number) => void;
  onWordTapped: (word: string, contextSentence: string, pageNumber: number) => void;
}

const PDF_THEME_TOKENS: Record<
  PdfThemeMode,
  { bg: string; surface: string; ink: string; muted: string; border: string; chrome: string }
> = {
  day: {
    bg: '#FCFBF9',
    surface: '#F6F4EF',
    ink: '#1E1D1B',
    muted: '#736E66',
    border: 'rgba(30,29,27,0.10)',
    chrome: 'bg-[#FCFBF9]/95 border-[#E8E4DC] text-[#1E1D1B]',
  },
  paper: {
    bg: '#FAF6EE',
    surface: '#F1EAD9',
    ink: '#211C16',
    muted: '#756857',
    border: 'rgba(33,28,22,0.10)',
    chrome: 'bg-[#FAF6EE]/95 border-[#E5DEC9] text-[#211C16]',
  },
  night: {
    bg: '#151412',
    surface: '#1E1D1A',
    ink: '#E4DFD6',
    muted: '#948D82',
    border: 'rgba(228,223,214,0.11)',
    chrome: 'bg-[#191816]/95 border-[#2C2A25] text-[#E4DFD6]',
  },
};

const READER_FONT_STORAGE_KEY = 'one_pdf_reader_font_size_v1';
const OCR_LOCAL_CACHE_PREFIX = 'one_pdf_txt_v1:';

function isAppleOrCompactDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  return isIOS || window.innerWidth < 768;
}

/**
 * Compute a safe DPR that NEVER exceeds iOS Safari's GPU canvas memory ceiling
 * (~16.7M pixels total across active canvases, which silently renders solid white).
 */
function computeSafeDpr(cssWidth: number, cssHeight: number, forceConservative = false): number {
  if (typeof window === 'undefined') return 1;
  if (forceConservative) return 1;
  const compactOrApple = isAppleOrCompactDevice();
  const raw = window.devicePixelRatio || 1;
  const maxDpr = compactOrApple ? 1.5 : 2;
  const targetDpr = Math.min(maxDpr, Math.max(1, raw));
  const area = Math.max(1, cssWidth * cssHeight);
  const maxPixelArea = compactOrApple ? 2_200_000 : 7_000_000;
  if (area * targetDpr * targetDpr <= maxPixelArea) {
    return Number(targetDpr.toFixed(2));
  }
  const safe = Math.sqrt(maxPixelArea / area);
  return Number(Math.max(0.75, Math.min(targetDpr, safe)).toFixed(2));
}

function isAppleWebKit(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Android/i.test(ua);
  return isIOS || isSafari;
}

function buildServerPageImageUrl(pdfUrl: string | undefined, bookId: string, pageNumber: number): string | undefined {
  const m = typeof pdfUrl === 'string' ? pdfUrl.match(/\/api\/library\/local-pdfs\/([a-zA-Z0-9_-]+\.pdf)(?:[?#]|$)/) : null;
  if (m?.[1]) {
    return `/api/library/pdf-page-image?filename=${encodeURIComponent(m[1])}&page=${pageNumber}`;
  }
  if (bookId && pdfUrl && pdfUrl.startsWith('/api/library/local-pdfs/')) {
    return `/api/library/pdf-page-image?bookId=${encodeURIComponent(bookId)}&page=${pageNumber}`;
  }
  return undefined;
}

function buildAbsolutePdfAssetOpts(overrides?: { useWasm?: boolean }) {
  const origin = typeof window !== 'undefined' ? window.location.origin.replace(/\/+$/, '') : '';
  const appleWebKit = isAppleWebKit();
  return {
    cMapUrl: `${origin}/pdfjs-assets/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${origin}/pdfjs-assets/standard_fonts/`,
    wasmUrl: `${origin}/pdfjs-assets/wasm/`,
    iccUrl: `${origin}/pdfjs-assets/iccs/`,
    useWasm: overrides?.useWasm ?? true,
    disableWorkerRendering: true,
    // On Apple WebKit (macOS/iOS Safari), worker OffscreenCanvas + BMP ImageDecoder/createImageBitmap
    // frequently fails or yields blank canvases on large 1-bit JBIG2 scanned books. Sending raw decoded
    // pixels to main-thread putBinaryImageData avoids WebKit's worker GPU/BMP pipeline completely.
    ...(appleWebKit
      ? {
          isOffscreenCanvasSupported: false,
          isImageDecoderSupported: false,
        }
      : {}),
  };
}

function isValidPageImageDataUrl(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith('data:image/') && url.length >= 400;
}

async function canvasToSafeImageDataUrl(canvas: HTMLCanvasElement, quality = 0.78): Promise<string | undefined> {
  if (!canvas || canvas.width < 16 || canvas.height < 16) return undefined;
  try {
    const jpg = canvas.toDataURL('image/jpeg', quality);
    if (isValidPageImageDataUrl(jpg)) return jpg;
  } catch {}
  try {
    const png = canvas.toDataURL('image/png');
    if (isValidPageImageDataUrl(png)) return png;
  } catch {}
  if (typeof canvas.toBlob === 'function') {
    try {
      const blob = await new Promise<Blob | null>((resolve) => {
        try {
          canvas.toBlob((b) => resolve(b), 'image/jpeg', quality);
        } catch {
          resolve(null);
        }
      });
      if (blob && blob.size >= 256) {
        const dataUrl = await new Promise<string | undefined>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
          reader.onerror = () => resolve(undefined);
          reader.readAsDataURL(blob);
        });
        if (isValidPageImageDataUrl(dataUrl)) return dataUrl;
      }
    } catch {}
  }
  return undefined;
}

/**
 * Direct fallback for scanned PDF pages: if page.render() fails (e.g. WebKit canvas quirk),
 * read the decoded scanned image XObject directly from page.objs and paint it onto a compact canvas.
 */
async function extractDirectScannedImageDataUrl(
  page: any,
  maxEdge = 1100,
  quality = 0.78
): Promise<string | undefined> {
  try {
    const ops = await page.getOperatorList();
    if (!ops || !Array.isArray(ops.fnArray)) return undefined;
    const names: string[] = [];
    for (let i = 0; i < ops.fnArray.length; i += 1) {
      const fn = ops.fnArray[i];
      if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintImageMaskXObject ||
        fn === OPS.paintImageXObjectRepeat
      ) {
        const name = ops.argsArray?.[i]?.[0];
        if (typeof name === 'string' && !names.includes(name)) names.push(name);
      }
    }
    let best: any = null;
    let bestArea = 0;
    for (const name of names) {
      const obj = await new Promise<any>((resolve) => {
        const t = window.setTimeout(() => resolve(null), 6000);
        try {
          page.objs.get(name, (val: any) => {
            window.clearTimeout(t);
            resolve(val);
          });
        } catch {
          window.clearTimeout(t);
          resolve(null);
        }
      });
      if (obj && obj.width >= 32 && obj.height >= 32) {
        const area = obj.width * obj.height;
        if (area > bestArea) {
          bestArea = area;
          best = obj;
        }
      }
    }
    if (!best) return undefined;

    const srcW = Number(best.width);
    const srcH = Number(best.height);
    const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));
    const outCanvas = document.createElement('canvas');
    outCanvas.width = dstW;
    outCanvas.height = dstH;
    const outCtx = outCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
    if (!outCtx) return undefined;
    outCtx.fillStyle = '#FFFFFF';
    outCtx.fillRect(0, 0, dstW, dstH);

    if (best.bitmap) {
      outCtx.drawImage(best.bitmap, 0, 0, dstW, dstH);
    } else if (best.data && best.data.length > 0) {
      const kind = Number(best.kind || 1);
      const srcData: Uint8Array = best.data;
      const imgData = outCtx.createImageData(dstW, dstH);
      const dst = imgData.data;
      if (kind === 1) {
        const rowStride = (srcW + 7) >> 3;
        for (let y = 0; y < dstH; y += 1) {
          const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / dstH));
          const rOff = sy * rowStride;
          for (let x = 0; x < dstW; x += 1) {
            const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / dstW));
            const byte = srcData[rOff + (sx >> 3)] ?? 255;
            const v = ((byte >> (7 - (sx & 7))) & 1) ? 255 : 0;
            const dOff = (y * dstW + x) * 4;
            dst[dOff] = v;
            dst[dOff + 1] = v;
            dst[dOff + 2] = v;
            dst[dOff + 3] = 255;
          }
        }
      } else if (kind === 2 || kind === 3) {
        const bpp = kind === 3 ? 4 : 3;
        for (let y = 0; y < dstH; y += 1) {
          const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / dstH));
          for (let x = 0; x < dstW; x += 1) {
            const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / dstW));
            const sOff = (sy * srcW + sx) * bpp;
            const dOff = (y * dstW + x) * 4;
            dst[dOff] = srcData[sOff] ?? 255;
            dst[dOff + 1] = srcData[sOff + 1] ?? 255;
            dst[dOff + 2] = srcData[sOff + 2] ?? 255;
            dst[dOff + 3] = 255;
          }
        }
      } else {
        outCanvas.width = 0;
        outCanvas.height = 0;
        return undefined;
      }
      outCtx.putImageData(imgData, 0, 0);
    } else {
      outCanvas.width = 0;
      outCanvas.height = 0;
      return undefined;
    }

    const url = await canvasToSafeImageDataUrl(outCanvas, quality);
    outCanvas.width = 0;
    outCanvas.height = 0;
    return isValidPageImageDataUrl(url) ? url : undefined;
  } catch (err) {
    console.warn('[PdfReader2] Direct scanned image extraction failed:', err);
    return undefined;
  }
}

function extractStructuredTextFromItems(items: any[], viewport: any, scale: number): {
  spans: PdfTextSpan[];
  plainText: string;
} {
  const spans: PdfTextSpan[] = [];
  const lines: { y: number; fontSize: number; parts: string[] }[] = [];

  for (const raw of items) {
    const str = typeof raw?.str === 'string' ? raw.str : '';
    if (!Array.isArray(raw?.transform)) continue;
    const tx = raw.transform;
    const [vx, vy] = viewport.convertToViewportPoint(tx[4], tx[5]);
    const fontSizePx = Math.max(8, Math.hypot(tx[2], tx[3]) * scale);
    if (str.trim()) {
      spans.push({
        str,
        leftPct: (vx / viewport.width) * 100,
        topPct: ((vy - fontSizePx * 0.85) / viewport.height) * 100,
        fontSizePx,
      });
    }
    const lastLine = lines[lines.length - 1];
    const sameLine = lastLine && Math.abs(lastLine.y - vy) <= Math.max(4, fontSizePx * 0.55);
    if (sameLine) {
      if (str) lastLine.parts.push(str);
    } else if (str.trim()) {
      lines.push({ y: vy, fontSize: fontSizePx, parts: [str] });
    }
  }

  const paragraphs: string[] = [];
  let currentParaLines: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i].parts.join(' ').replace(/\s+/g, ' ').trim();
    if (!lineText) continue;
    if (i > 0) {
      const gap = Math.abs(lines[i].y - lines[i - 1].y);
      const baseLineH = Math.max(10, lines[i - 1].fontSize);
      if (gap > baseLineH * 1.75 && currentParaLines.length > 0) {
        paragraphs.push(currentParaLines.join(' '));
        currentParaLines = [];
      }
    }
    currentParaLines.push(lineText);
  }
  if (currentParaLines.length > 0) {
    paragraphs.push(currentParaLines.join(' '));
  }

  return {
    spans,
    plainText: paragraphs.join('\n\n').trim(),
  };
}

function readCachedPageText(bookId: string, pageNumber: number): string | null {
  try {
    const val = window.localStorage.getItem(`${OCR_LOCAL_CACHE_PREFIX}${bookId}:${pageNumber}`);
    return val && val.trim() ? val : null;
  } catch {
    return null;
  }
}

function writeCachedPageText(bookId: string, pageNumber: number, text: string): void {
  if (!text.trim()) return;
  try {
    const key = `${OCR_LOCAL_CACHE_PREFIX}${bookId}:${pageNumber}`;
    window.localStorage.setItem(key, text);
  } catch {
    // Evict older cached OCR entries if localStorage is near quota
    try {
      const keysToClear: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(OCR_LOCAL_CACHE_PREFIX)) keysToClear.push(k);
      }
      keysToClear.slice(0, Math.max(10, Math.floor(keysToClear.length / 2))).forEach((k) => {
        window.localStorage.removeItem(k);
      });
      window.localStorage.setItem(`${OCR_LOCAL_CACHE_PREFIX}${bookId}:${pageNumber}`, text);
    } catch {}
  }
}

function releaseCachedBitmap(entry?: CachedPageBitmap): void {
  if (!entry) return;
  try {
    entry.bitmap?.close?.();
  } catch {}
  if (entry.canvas) {
    entry.canvas.width = 0;
    entry.canvas.height = 0;
  }
}

function putBitmapCache(
  cache: Map<string, CachedPageBitmap>,
  key: string,
  entry: CachedPageBitmap,
  maxEntries = 8
): void {
  const existing = cache.get(key);
  if (existing && existing !== entry) {
    releaseCachedBitmap(existing);
    cache.delete(key);
  }
  cache.set(key, entry);
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) break;
    const evicted = cache.get(oldestKey);
    cache.delete(oldestKey);
    releaseCachedBitmap(evicted);
  }
}

function blitCachedEntryToCanvas(canvas: HTMLCanvasElement, cached: CachedPageBitmap): boolean {
  const srcW = cached.bitmap ? cached.bitmap.width : cached.canvas?.width || 0;
  const srcH = cached.bitmap ? cached.bitmap.height : cached.canvas?.height || 0;
  if (srcW <= 0 || srcH <= 0) return false;
  canvas.width = srcW;
  canvas.height = srcH;
  canvas.style.width = `${cached.w}px`;
  canvas.style.height = `${cached.h}px`;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return false;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (cached.bitmap) {
    ctx.drawImage(cached.bitmap, 0, 0);
  } else if (cached.canvas) {
    ctx.drawImage(cached.canvas, 0, 0);
  }
  return true;
}

/**
 * Fast (~0.2ms) sparse-grid check to detect silently blank white canvases
 * (e.g. when iOS/macOS Safari WebKit drops a large JBIG2/OpenJPEG scan without throwing).
 */
function isCanvasVisuallyBlank(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): boolean {
  if (width < 16 || height < 16) return true;
  try {
    const cols = 14;
    const rows = 18;
    const xStep = Math.max(1, Math.floor((width * 0.84) / cols));
    const yStep = Math.max(1, Math.floor((height * 0.84) / rows));
    const startX = Math.floor(width * 0.08);
    const startY = Math.floor(height * 0.08);
    for (let r = 0; r < rows; r += 1) {
      const y = Math.min(height - 1, startY + r * yStep);
      const rowData = ctx.getImageData(startX, y, Math.max(1, width - startX * 2), 1).data;
      for (let c = 0; c < cols; c += 1) {
        const idx = Math.min(rowData.length - 4, c * xStep * 4);
        if (rowData[idx] < 245 || rowData[idx + 1] < 245 || rowData[idx + 2] < 245) {
          return false;
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

const PdfPageCanvas: React.FC<PdfPageCanvasProps> = React.memo(
  ({
    workerDocId,
    pdfDoc,
    pageNumber,
    scale,
    theme,
    shouldRender,
    activeWord,
    locale,
    serverPageImageUrl,
    bitmapCache,
    pageTextCache,
    pageCanvasMap,
    onPageRendered,
    onPageMeasured,
    onTextSelected,
    onWordTapped,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [dimensions, setDimensions] = useState<{ w: number; h: number }>({
      w: Math.round(595 * scale),
      h: Math.round(842 * scale),
    });
    const [textSpans, setTextSpans] = useState<PdfTextSpan[]>([]);
    const [rendered, setRendered] = useState(false);
    const [fallbackImgSrc, setFallbackImgSrc] = useState<string | null>(null);
    const [renderError, setRenderError] = useState<string | null>(null);
    const [retryTick, setRetryTick] = useState(0);

    useEffect(() => {
      const el = canvasRef.current;
      if (el) pageCanvasMap.set(pageNumber, el);
      return () => {
        if (pageCanvasMap.get(pageNumber) === el) {
          pageCanvasMap.delete(pageNumber);
        }
      };
    }, [pageCanvasMap, pageNumber]);

    useEffect(() => {
      if (!shouldRender || (!workerDocId && !pdfDoc)) {
        setRendered(false);
        setTextSpans([]);
        return;
      }

      let cancelled = false;
      let renderTask: any = null;
      let idleTimer: number | null = null;

      setRenderError(null);

      const scheduleWorkerTextLayer = (docId: string) => {
        idleTimer = window.setTimeout(async () => {
          if (cancelled) return;
          try {
            const { spans, plainText } = await getPdfPageTextInWorker({
              docId,
              pageNumber,
              scale,
            });
            if (cancelled) return;
            if (plainText && !pageTextCache.has(pageNumber)) {
              pageTextCache.set(pageNumber, plainText);
            }
            setTextSpans(spans);
          } catch {
            if (!cancelled) setTextSpans([]);
          }
        }, 35);
      };

      const scheduleMainTextLayer = (page: any, viewport: any) => {
        idleTimer = window.setTimeout(async () => {
          if (cancelled) return;
          try {
            const tc = await page.getTextContent();
            if (cancelled) return;
            const { spans, plainText } = extractStructuredTextFromItems(tc.items as any[], viewport, scale);
            if (plainText && !pageTextCache.has(pageNumber)) {
              pageTextCache.set(pageNumber, plainText);
            }
            if (!cancelled) setTextSpans(spans);
          } catch {
            if (!cancelled) setTextSpans([]);
          }
        }, 45);
      };

      const renderMainThreadPage = async (conservative: boolean) => {
        if (!pdfDoc) return;
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const baseVp = page.getViewport({ scale: 1 });
        if (baseVp.width > 50 && baseVp.height > 50) {
          onPageMeasured?.(baseVp.width, baseVp.height);
        }

        const viewport = page.getViewport({ scale });
        const cssWidth = Math.max(1, Math.round(viewport.width));
        const cssHeight = Math.max(1, Math.round(viewport.height));
        const dpr = computeSafeDpr(cssWidth, cssHeight, conservative);
        const cacheKey = `${pageNumber}@${scale.toFixed(2)}@${dpr.toFixed(2)}`;

        const cached = bitmapCache.get(cacheKey);
        const activeCanvas = canvasRef.current;
        if (cached && activeCanvas && blitCachedEntryToCanvas(activeCanvas, cached)) {
          setDimensions({ w: cached.w, h: cached.h });
          setRendered(true);
          onPageRendered?.(pageNumber);
          scheduleMainTextLayer(page, viewport);
          return;
        }

        const pixelWidth = Math.max(1, Math.floor(cssWidth * dpr));
        const pixelHeight = Math.max(1, Math.floor(cssHeight * dpr));
        setDimensions({ w: cssWidth, h: cssHeight });

        if (!activeCanvas) return;
        activeCanvas.width = pixelWidth;
        activeCanvas.height = pixelHeight;
        activeCanvas.style.width = `${cssWidth}px`;
        activeCanvas.style.height = `${cssHeight}px`;

        const ctx = activeCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
        if (!ctx) throw new Error('Canvas 2D context unavailable');
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, pixelWidth, pixelHeight);
        ctx.restore();

        const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;
        renderTask = page.render({ canvasContext: ctx, canvas: activeCanvas, viewport, transform });
        await renderTask.promise;
        if (cancelled) return;

        // Guard against silent blank white canvas on Safari/iOS WebKit for JBIG2/scanned PDFs
        if (serverPageImageUrl && isCanvasVisuallyBlank(ctx, pixelWidth, pixelHeight)) {
          setFallbackImgSrc(serverPageImageUrl);
          setRendered(true);
          onPageRendered?.(pageNumber);
          scheduleMainTextLayer(page, viewport);
          return;
        }

        // Cache a snapshot on desktop / non-memory-constrained devices
        if (!isAppleOrCompactDevice()) {
          try {
            const offscreen = document.createElement('canvas');
            offscreen.width = pixelWidth;
            offscreen.height = pixelHeight;
            const octx = offscreen.getContext('2d', { alpha: false });
            if (octx) {
              octx.drawImage(activeCanvas, 0, 0);
              putBitmapCache(bitmapCache, cacheKey, {
                canvas: offscreen,
                w: cssWidth,
                h: cssHeight,
                dpr,
              });
            }
          } catch {}
        }

        setRendered(true);
        onPageRendered?.(pageNumber);
        scheduleMainTextLayer(page, viewport);
      };

      (async () => {
        try {
          setRendered(false);

          // Primary Path: Off-main-thread Web Worker + OffscreenCanvas -> ImageBitmap (Chromium/Firefox)
          if (workerDocId) {
            const estW = Math.round(595 * scale);
            const estH = Math.round(842 * scale);
            const dpr = computeSafeDpr(estW, estH, retryTick > 0);
            const cacheKey = `${pageNumber}@${scale.toFixed(2)}@${dpr.toFixed(2)}`;
            const cached = bitmapCache.get(cacheKey);
            const canvas = canvasRef.current;
            if (cached && canvas && blitCachedEntryToCanvas(canvas, cached)) {
              setDimensions({ w: cached.w, h: cached.h });
              setRendered(true);
              onPageRendered?.(pageNumber);
              scheduleWorkerTextLayer(workerDocId);
              return;
            }

            const result = await renderPdfPageInWorker({
              docId: workerDocId,
              pageNumber,
              scale,
              dpr,
            });
            if (cancelled) {
              try {
                result.bitmap.close();
              } catch {}
              return;
            }
            const entry: CachedPageBitmap = {
              bitmap: result.bitmap,
              w: result.w,
              h: result.h,
              dpr: result.dpr,
            };
            putBitmapCache(bitmapCache, cacheKey, entry);
            setDimensions({ w: result.w, h: result.h });
            const activeCanvas = canvasRef.current;
            let workerBlank = false;
            if (activeCanvas) {
              blitCachedEntryToCanvas(activeCanvas, entry);
              const wctx = activeCanvas.getContext('2d');
              if (wctx && serverPageImageUrl) {
                workerBlank = isCanvasVisuallyBlank(wctx, activeCanvas.width, activeCanvas.height);
              }
            }
            setFallbackImgSrc(workerBlank && serverPageImageUrl ? serverPageImageUrl : null);
            setRendered(true);
            onPageRendered?.(pageNumber);
            scheduleWorkerTextLayer(workerDocId);
            return;
          }

          // Main-thread PDF.js canvas render (Apple WebKit/iOS/Safari & fallback; pdf.worker.min.mjs still parses off-thread!)
          setFallbackImgSrc(null);
          try {
            await renderMainThreadPage(retryTick > 0);
          } catch (firstErr: any) {
            if (cancelled || firstErr?.name === 'RenderingCancelledException') return;
            // Automatic conservative retry at 1x DPR
            await renderMainThreadPage(true);
          }
        } catch (err: any) {
          if (cancelled || err?.name === 'RenderingCancelledException') return;
          console.warn('[PdfPageCanvas] Canvas render failed, trying image fallback:', err);
          if (serverPageImageUrl) {
            setFallbackImgSrc(serverPageImageUrl);
            setRendered(true);
            return;
          }
          setRenderError(
            locale === 'en'
              ? 'Page image failed to render.'
              : locale === 'ar'
                ? 'تعذر عرض هذه الصفحة.'
                : '本页图像渲染失败，请点击重试或切换文字模式。'
          );
        }
      })();

      return () => {
        cancelled = true;
        if (idleTimer !== null) window.clearTimeout(idleTimer);
        try {
          renderTask?.cancel?.();
        } catch {}
      };
    }, [bitmapCache, locale, onPageMeasured, onPageRendered, pageNumber, pageTextCache, pdfDoc, retryTick, scale, serverPageImageUrl, shouldRender, workerDocId]);

    const handleMouseUp = () => {
      const sel = window.getSelection?.()?.toString()?.trim();
      if (sel && sel.length >= 2) {
        onTextSelected(sel, pageNumber);
      }
    };

    const handleWordClick = (e: React.MouseEvent, rawWord: string, spanStr: string) => {
      const sel = window.getSelection?.()?.toString()?.trim();
      if (sel && sel.length > rawWord.length + 2) return;
      e.stopPropagation();
      const cleaned = cleanTappedWord(rawWord);
      if (!cleaned) return;
      const pageFullText = pageTextCache.get(pageNumber) || spanStr;
      const contextSentence = extractContextSentence(pageFullText, cleaned);
      onWordTapped(cleaned, contextSentence, pageNumber);
    };

    return (
      <div
        onMouseUp={handleMouseUp}
        onTouchEnd={handleMouseUp}
        className="relative mx-auto my-1.5 sm:my-3 select-text overflow-hidden rounded-[4px] bg-white shadow-[0_2px_16px_rgba(0,0,0,0.10)]"
        style={{
          width: `${Math.round(dimensions.w)}px`,
          height: `${Math.round(dimensions.h)}px`,
          // Note: Avoid CSS filter on day/paper modes — Safari WebKit drops large filtered canvases to white!
          filter: theme === 'night' ? 'invert(0.88) hue-rotate(180deg) contrast(0.94)' : undefined,
        }}
      >
        {fallbackImgSrc ? (
          <img
            src={fallbackImgSrc}
            alt={`Page ${pageNumber}`}
            onError={() => {
              setFallbackImgSrc(null);
              setRendered(false);
              setRenderError(
                locale === 'en'
                  ? 'Page image failed to render.'
                  : locale === 'ar'
                    ? 'تعذر عرض هذه الصفحة.'
                    : '本页图像渲染失败，请点击重试或切换文字模式。'
              );
            }}
            className="w-full h-full object-contain block bg-white"
          />
        ) : (
          <canvas ref={canvasRef} className="block" />
        )}
        {/* Warm paper tint overlay without GPU-breaking CSS filter */}
        {theme === 'paper' && rendered && (
          <div className="pointer-events-none absolute inset-0 bg-[#F3E9D2]/22 mix-blend-multiply" />
        )}
        {rendered && textSpans.length > 0 && (
          <div className="absolute inset-0 overflow-hidden" aria-label={`Page ${pageNumber} text layer`}>
            {textSpans.map((sp, idx) => {
              const tokens = tokenizeInteractiveWords(sp.str);
              return (
                <span
                  key={idx}
                  className="absolute whitespace-pre text-transparent selection:bg-[#D9A76A]/40"
                  style={{
                    left: `${sp.leftPct}%`,
                    top: `${sp.topPct}%`,
                    fontSize: `${sp.fontSizePx}px`,
                    lineHeight: 1.05,
                  }}
                >
                  {tokens.map((tok, tIdx) => {
                    if (!tok.isWord) return <React.Fragment key={tIdx}>{tok.text}</React.Fragment>;
                    const isHighlighted =
                      Boolean(activeWord) &&
                      cleanTappedWord(tok.text).toLowerCase() === activeWord!.toLowerCase();
                    return (
                      <span
                        key={tIdx}
                        role="button"
                        tabIndex={-1}
                        onClick={(e) => handleWordClick(e, tok.text, sp.str)}
                        className={`cursor-pointer rounded-[2px] transition-colors hover:bg-[#D9A76A]/28 ${
                          isHighlighted ? 'bg-[#D9A76A]/45 ring-1 ring-[#9B5B2E]/50' : ''
                        }`}
                      >
                        {tok.text}
                      </span>
                    );
                  })}
                </span>
              );
            })}
          </div>
        )}
        {renderError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-[#FAF6EE] px-4 text-center text-[#5A4E3F]">
            <p className="text-[13px]">{renderError}</p>
            <button
              type="button"
              onClick={() => setRetryTick((n) => n + 1)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#1E1D1B] text-white"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {locale === 'en' ? 'Retry' : locale === 'ar' ? 'إعادة المحاولة' : '重新加载本页'}
            </button>
          </div>
        )}
        {!rendered && !renderError && shouldRender && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#F6F3EC] text-[#8B857C]">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        )}
      </div>
    );
  }
);

export const PdfReader2: React.FC<PdfReader2Props> = ({
  book,
  pdfUrl,
  locale,
  initialPage = 1,
  hasTextFallback = false,
  onSwitchToTextView,
  onClose,
  onProgressChange,
  onOpenAiWithSelection,
  onTogglePageBookmark,
  bookmarkedPages = [],
}) => {
  const rtl = isBookRtl(book);
  const uiRtl = locale === 'ar';

  const [workerDocId, setWorkerDocId] = useState<string | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(Math.max(1, initialPage));
  const [pageInput, setPageInput] = useState(String(Math.max(1, initialPage)));

  // Default to Native Platform Typography Mode ('reader') so every PDF renders as crisp,
  // full-screen, balanced platform text where every word is directly tappable!
  const [displayMode, setDisplayMode] = useState<PdfDisplayMode>('reader');
  const [viewMode, setViewMode] = useState<'single' | 'scroll'>('single');
  const [fitMode, setFitMode] = useState<PdfFitMode>('auto');
  const [zoom, setZoom] = useState(1.0);
  const [theme, setTheme] = useState<PdfThemeMode>('paper');
  const [isScannedNotice, setIsScannedNotice] = useState(false);

  // Native Platform Typography settings (saved locally)
  const [readerFontSize, setReaderFontSize] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem(READER_FONT_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 15 && saved <= 30) return saved;
    } catch {}
    return rtl ? 22 : 18;
  });

  // Measured viewport & page geometry for pixel-accurate full-screen balanced fit on Desktop / iPad / iPhone
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({
    w: typeof window !== 'undefined' ? window.innerWidth : 1024,
    h: typeof window !== 'undefined' ? Math.max(400, window.innerHeight - 112) : 700,
  });
  const [basePageSize, setBasePageSize] = useState<{ w: number; h: number }>({ w: 595, h: 842 });

  // Native Reader Mode per-page text & streaming OCR state
  const [pageTextMap, setPageTextMap] = useState<Record<number, string>>({});
  const [pageImagePreviewMap, setPageImagePreviewMap] = useState<Record<number, string>>({});
  const [readerLoadingPage, setReaderLoadingPage] = useState<number | null>(null);
  const [readerStreamingText, setReaderStreamingText] = useState<string>('');
  const [readerPageError, setReaderPageError] = useState<string | null>(null);
  const [readerRetryTick, setReaderRetryTick] = useState(0);

  const [outline, setOutline] = useState<PdfOutlineNode[]>([]);
  const [showToc, setShowToc] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<PdfSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedSnippet, setSelectedSnippet] = useState<{ text: string; page: number } | null>(null);

  // Instant Tap-Any-Word Card state
  const [tappedWord, setTappedWord] = useState<{
    word: string;
    contextSentence: string;
    pageNumber: number;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const pageTextCacheRef = useRef<Map<number, string>>(new Map());
  const bitmapCacheRef = useRef<Map<string, CachedPageBitmap>>(new Map());
  const pageCanvasMapRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const ocrAbortRef = useRef<AbortController | null>(null);
  const ocrPrefetchedPagesRef = useRef<Set<number>>(new Set());
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const initialPageRef = useRef<number>(Math.max(1, initialPage));
  const localeRef = useRef<LibraryLocale>(locale);
  const onProgressChangeRef = useRef(onProgressChange);
  const lastReportedRef = useRef<{ page: number; total: number } | null>(null);

  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);

  useEffect(() => {
    onProgressChangeRef.current = onProgressChange;
  }, [onProgressChange]);

  useEffect(() => {
    try {
      window.localStorage.setItem(READER_FONT_STORAGE_KEY, String(readerFontSize));
    } catch {}
  }, [readerFontSize]);

  // Live ResizeObserver on main reading container (handles Desktop resize, iPad Split View, iPhone Safari toolbar/orientation)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth || window.innerWidth;
      const h = el.clientHeight || Math.max(360, window.innerHeight - 112);
      setViewportSize((prev) => (Math.abs(prev.w - w) > 2 || Math.abs(prev.h - h) > 2 ? { w, h } : prev));
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  // Recompute perfectly balanced responsive zoom for Original PDF mode across Phone / iPad / Desktop
  useEffect(() => {
    if (fitMode === 'manual') return;
    const baseW = Math.max(120, basePageSize.w);
    const baseH = Math.max(120, basePageSize.h);
    const isPhone = viewportSize.w < 640;
    const isTablet = viewportSize.w >= 640 && viewportSize.w < 1024;

    const padX = isPhone ? 8 : isTablet ? 28 : 56;
    const padY = isPhone ? 12 : 28;
    const availW = Math.max(240, viewportSize.w - padX);
    const availH = Math.max(240, viewportSize.h - padY);

    const widthScale = (isPhone ? availW : Math.min(availW, viewMode === 'scroll' ? 920 : availW)) / baseW;
    const pageScale = Math.min(availW / baseW, availH / baseH);

    let target: number;
    if (fitMode === 'width') {
      target = widthScale;
    } else if (fitMode === 'page') {
      target = pageScale;
    } else {
      // 'auto': Phone fills edge-to-edge width cleanly; Tablet/Desktop fits full page evenly in single mode
      target = isPhone || viewMode === 'scroll' ? widthScale : pageScale;
    }

    const clamped = Math.min(2.6, Math.max(0.35, target));
    setZoom(Number(clamped.toFixed(3)));
  }, [basePageSize.h, basePageSize.w, fitMode, viewMode, viewportSize.h, viewportSize.w]);

  // Load PDF document — Web Worker + OffscreenCanvas on Chromium/Firefox, main-thread canvas + pdf.worker.min.mjs on Apple/iOS
  useEffect(() => {
    let cancelled = false;
    let activeMainDoc: PDFDocumentProxy | null = null;
    let activeWorkerDocId: string | null = null;
    let bgTimer: number | null = null;

    setLoading(true);
    setError(null);
    setPdfDoc(null);
    setWorkerDocId(null);
    setOutline([]);
    setIsScannedNotice(false);
    setTappedWord(null);
    setPageTextMap({});
    setPageImagePreviewMap({});
    setReaderStreamingText('');
    setReaderPageError(null);
    ocrPrefetchedPagesRef.current.clear();
    pageTextCacheRef.current.clear();
    for (const entry of bitmapCacheRef.current.values()) {
      releaseCachedBitmap(entry);
    }
    bitmapCacheRef.current.clear();
    lastReportedRef.current = null;

    (async () => {
      try {
        const localBin = await loadLocalBookBinary(book.id);
        if (cancelled) return;

        if (!localBin?.data && !pdfUrl) {
          const curLocale = localeRef.current;
          throw new Error(
            curLocale === 'en'
              ? 'PDF file source is unavailable.'
              : curLocale === 'ar'
                ? 'مصدر ملف PDF غير متاح.'
                : 'PDF 文件源不可用。'
          );
        }

        // 1. Dedicated Web Worker + OffscreenCanvas (Chromium/Firefox; bypassed cleanly on Apple WebKit)
        if (canUseOffscreenPdfRender()) {
          try {
            const docId = `doc_${book.id}_${Date.now().toString(36)}`;
            const absoluteUrl =
              !localBin?.data && pdfUrl
                ? pdfUrl.startsWith('http')
                  ? pdfUrl
                  : `${window.location.origin}${pdfUrl.startsWith('/') ? '' : '/'}${pdfUrl}`
                : undefined;

            const opened = await openPdfDocInWorker({
              docId,
              arrayBuffer: localBin?.data,
              url: absoluteUrl,
              initialPage: initialPageRef.current,
            });
            if (cancelled) {
              void closePdfDocInWorker(docId);
              return;
            }
            activeWorkerDocId = docId;
            const start = Math.min(Math.max(1, initialPageRef.current), opened.numPages);
            if (opened.firstPageWidth > 50 && opened.firstPageHeight > 50) {
              setBasePageSize({ w: opened.firstPageWidth, h: opened.firstPageHeight });
            }
            setWorkerDocId(docId);
            setNumPages(opened.numPages);
            setCurrentPage(start);
            setPageInput(String(start));
            setLoading(false);

            bgTimer = window.setTimeout(async () => {
              if (cancelled) return;
              try {
                const probed = await probeAndOutlinePdfInWorker(docId);
                if (!cancelled) {
                  setIsScannedNotice(probed.isScanned);
                  if (probed.outline.length > 0) setOutline(probed.outline);
                }
              } catch {}
            }, 140);
            return;
          } catch {
            // Fall through gracefully to main-thread PDF.js
          }
        }

        // 2. Main-thread PDF.js (Apple iOS/iPadOS/macOS Safari & fallback — pdf.worker.min.mjs still parses off-thread!)
        const commonOpts = buildAbsolutePdfAssetOpts();
        const absoluteUrl =
          !localBin?.data && pdfUrl
            ? pdfUrl.startsWith('http')
              ? pdfUrl
              : `${window.location.origin}${pdfUrl.startsWith('/') ? '' : '/'}${pdfUrl}`
            : undefined;

        const task = localBin?.data
          ? getDocument({
              data: new Uint8Array(localBin.data.slice(0)),
              ...commonOpts,
            })
          : getDocument({
              url: absoluteUrl!,
              withCredentials: true,
              rangeChunkSize: 262144,
              disableAutoFetch: true,
              disableStream: false,
              ...commonOpts,
            });

        const doc = await task.promise;
        activeMainDoc = doc;
        if (cancelled) {
          await (doc as any).destroy?.();
          return;
        }
        const start = Math.min(Math.max(1, initialPageRef.current), doc.numPages);
        try {
          const firstPage = await doc.getPage(start);
          const baseVp = firstPage.getViewport({ scale: 1 });
          if (baseVp.width > 50 && baseVp.height > 50) {
            setBasePageSize({ w: baseVp.width, h: baseVp.height });
          }
        } catch {}
        if (cancelled) return;

        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setCurrentPage(start);
        setPageInput(String(start));
        setLoading(false);

        bgTimer = window.setTimeout(async () => {
          if (cancelled) return;
          try {
            let textChars = 0;
            const probeCount = Math.min(2, doc.numPages);
            for (let p = 1; p <= probeCount; p += 1) {
              if (cancelled) return;
              let txt = pageTextCacheRef.current.get(p);
              if (txt === undefined) {
                try {
                  const pg = await doc.getPage(p);
                  const vp = pg.getViewport({ scale: 1 });
                  const tc = await pg.getTextContent();
                  txt = extractStructuredTextFromItems(tc.items as any[], vp, 1).plainText;
                  if (txt) pageTextCacheRef.current.set(p, txt);
                } catch {
                  txt = '';
                }
              }
              textChars += (txt || '').length;
            }
            if (!cancelled) setIsScannedNotice(textChars < 40);
          } catch {}

          if (cancelled) return;
          try {
            const rawOutline = await doc.getOutline();
            if (Array.isArray(rawOutline) && rawOutline.length > 0 && !cancelled) {
              const flat: PdfOutlineNode[] = [];
              for (const item of rawOutline.slice(0, 60)) {
                if (cancelled) return;
                try {
                  let dest = item.dest;
                  if (typeof dest === 'string') dest = await doc.getDestination(dest);
                  if (Array.isArray(dest) && dest[0]) {
                    const idx = await doc.getPageIndex(dest[0]);
                    flat.push({ title: String(item.title || `Page ${idx + 1}`), pageNumber: idx + 1 });
                  }
                } catch {}
              }
              if (!cancelled) setOutline(flat);
            }
          } catch {}
        }, 160);
      } catch (err: any) {
        if (!cancelled) {
          const curLocale = localeRef.current;
          setError(
            err?.message ||
              (curLocale === 'en'
                ? 'Unable to open PDF.'
                : curLocale === 'ar'
                  ? 'تعذر فتح ملف PDF.'
                  : '无法打开 PDF 文档。')
          );
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (bgTimer !== null) window.clearTimeout(bgTimer);
      try {
        ocrAbortRef.current?.abort();
      } catch {}
      for (const entry of bitmapCacheRef.current.values()) {
        releaseCachedBitmap(entry);
      }
      bitmapCacheRef.current.clear();
      if (activeWorkerDocId) {
        void closePdfDocInWorker(activeWorkerDocId);
      }
      try {
        void (activeMainDoc as any)?.destroy?.();
      } catch {}
    };
  }, [book.id, pdfUrl]);

  // Debounced, deduplicated progress reporting
  useEffect(() => {
    if (numPages <= 0) return;
    setPageInput(String(currentPage));
    const prev = lastReportedRef.current;
    if (prev && prev.page === currentPage && prev.total === numPages) return;
    const timer = window.setTimeout(() => {
      lastReportedRef.current = { page: currentPage, total: numPages };
      onProgressChangeRef.current?.(currentPage, numPages);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [currentPage, numPages]);

  // Active refs for background prefetch & offscreen OCR capture
  const activePdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const activeWorkerDocIdRef = useRef<string | null>(null);
  useEffect(() => {
    activePdfDocRef.current = pdfDoc;
    activeWorkerDocIdRef.current = workerDocId;
    return () => {
      if (activePdfDocRef.current === pdfDoc) activePdfDocRef.current = null;
      if (activeWorkerDocIdRef.current === workerDocId) activeWorkerDocIdRef.current = null;
    };
  }, [pdfDoc, workerDocId]);

  /**
   * Render ANY page to a validated, compact JPEG/PNG dataURL (works even when Original PDF <canvas> is unmounted!).
   * Strictly caps longest edge & pixel area so iOS Safari never returns "data:," or overflows canvas RAM.
   */
  const renderPageToSafeJpeg = useCallback(async (pageNum: number): Promise<string | undefined> => {
    // 1. Reuse already-rendered on-screen canvas if available and valid
    const existingCanvas = pageCanvasMapRef.current.get(pageNum);
    if (existingCanvas && existingCanvas.width >= 32 && existingCanvas.height >= 32) {
      try {
        const existingCtx = existingCanvas.getContext('2d');
        const looksBlank = existingCtx
          ? isCanvasVisuallyBlank(existingCtx, existingCanvas.width, existingCanvas.height)
          : false;
        const maxEdge = 1200;
        const longest = Math.max(existingCanvas.width, existingCanvas.height);
        if (!looksBlank && longest <= maxEdge && existingCanvas.width * existingCanvas.height <= 1_400_000) {
          const direct = await canvasToSafeImageDataUrl(existingCanvas, 0.78);
          if (isValidPageImageDataUrl(direct)) return direct;
        } else if (!looksBlank) {
          const ratio = maxEdge / longest;
          const tmp = document.createElement('canvas');
          tmp.width = Math.max(1, Math.round(existingCanvas.width * ratio));
          tmp.height = Math.max(1, Math.round(existingCanvas.height * ratio));
          const tctx = tmp.getContext('2d', { alpha: false });
          if (tctx) {
            tctx.fillStyle = '#FFFFFF';
            tctx.fillRect(0, 0, tmp.width, tmp.height);
            tctx.drawImage(existingCanvas, 0, 0, tmp.width, tmp.height);
            const url = await canvasToSafeImageDataUrl(tmp, 0.78);
            tmp.width = 0;
            tmp.height = 0;
            if (isValidPageImageDataUrl(url)) return url;
          }
        }
      } catch {}
    }

    // 2. Render offscreen directly inside Web Worker -> JPEG dataURL (zero main-thread canvas memory!)
    const wId = activeWorkerDocIdRef.current || workerDocId;
    if (wId) {
      for (const maxEdge of [1200, 820]) {
        try {
          const res = await renderPdfPageJpegInWorker({
            docId: wId,
            pageNumber: pageNum,
            maxEdge,
            quality: 0.78,
          });
          if (isValidPageImageDataUrl(res?.dataUrl)) {
            return res.dataUrl;
          }
        } catch {}
      }
      // Fallback via Worker ImageBitmap -> temporary canvas
      try {
        const longestBase = Math.max(1, basePageSize.w, basePageSize.h);
        const safeScale = Math.min(1.6, 1100 / longestBase);
        const result = await renderPdfPageInWorker({
          docId: wId,
          pageNumber: pageNum,
          scale: safeScale,
          dpr: 1,
        });
        try {
          const maxEdge = 1100;
          const longest = Math.max(result.bitmap.width, result.bitmap.height, 1);
          const ratio = longest > maxEdge ? maxEdge / longest : 1;
          const tmp = document.createElement('canvas');
          tmp.width = Math.max(1, Math.round(result.bitmap.width * ratio));
          tmp.height = Math.max(1, Math.round(result.bitmap.height * ratio));
          const ctx = tmp.getContext('2d', { alpha: false });
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, tmp.width, tmp.height);
            ctx.drawImage(result.bitmap, 0, 0, tmp.width, tmp.height);
            const dataUrl = await canvasToSafeImageDataUrl(tmp, 0.78);
            tmp.width = 0;
            tmp.height = 0;
            if (isValidPageImageDataUrl(dataUrl)) return dataUrl;
          }
        } finally {
          try {
            result.bitmap.close();
          } catch {}
        }
      } catch {}
    }

    // 3. Render offscreen via Main-thread PDF.js (Apple iOS/iPadOS/Safari path) with 2-stage safe cap + direct XObject fallback
    const doc = activePdfDocRef.current || pdfDoc;
    if (!doc) return undefined;
    for (const [maxEdge, maxArea, quality] of [
      [1200, 1_350_000, 0.78],
      [820, 680_000, 0.72],
    ] as const) {
      try {
        const page = await doc.getPage(pageNum);
        const baseVp = page.getViewport({ scale: 1 });
        const longest = Math.max(1, baseVp.width, baseVp.height);
        // Never enforce a 0.75 floor: huge 300-DPI scans must scale down cleanly to fit maxEdge & maxArea!
        let scale = Math.min(1.8, maxEdge / longest);
        const estArea = baseVp.width * scale * (baseVp.height * scale);
        if (estArea > maxArea) {
          scale *= Math.sqrt(maxArea / estArea);
        }
        const vp = page.getViewport({ scale });
        const w = Math.max(1, Math.round(vp.width));
        const h = Math.max(1, Math.round(vp.height));
        const tmp = document.createElement('canvas');
        tmp.width = w;
        tmp.height = h;
        const ctx = tmp.getContext('2d', { alpha: false, willReadFrequently: true });
        if (!ctx) continue;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        try {
          await page.render({ canvasContext: ctx, canvas: tmp, viewport: vp }).promise;
          const blankRender = isCanvasVisuallyBlank(ctx, w, h);
          if (!blankRender) {
            const dataUrl = await canvasToSafeImageDataUrl(tmp, quality);
            tmp.width = 0;
            tmp.height = 0;
            if (isValidPageImageDataUrl(dataUrl)) return dataUrl;
          } else {
            tmp.width = 0;
            tmp.height = 0;
            const direct = await extractDirectScannedImageDataUrl(page, maxEdge, quality);
            if (isValidPageImageDataUrl(direct)) return direct;
          }
        } catch (renderErr) {
          tmp.width = 0;
          tmp.height = 0;
          console.warn('[PdfReader2] page.render failed, trying direct scanned image XObject fallback:', renderErr);
          const direct = await extractDirectScannedImageDataUrl(page, maxEdge, quality);
          if (isValidPageImageDataUrl(direct)) return direct;
        }
      } catch (err) {
        console.warn('[PdfReader2] renderPageToSafeJpeg stage failed:', err);
      }
    }
    return undefined;
  }, [basePageSize.h, basePageSize.w, pdfDoc, workerDocId]);

  /**
   * Extract embedded text from a PDF page (returns '' if scanned image page).
   */
  const extractEmbeddedPageText = useCallback(async (pageNum: number): Promise<string> => {
    const inMem = pageTextCacheRef.current.get(pageNum);
    if (inMem && inMem.trim().length >= 25) return inMem;

    const wId = activeWorkerDocIdRef.current;
    if (wId) {
      try {
        const res = await getPdfPageTextInWorker({ docId: wId, pageNumber: pageNum, scale: 1 });
        const txt = (res?.plainText || '').trim();
        if (txt.length >= 25) {
          pageTextCacheRef.current.set(pageNum, txt);
          return txt;
        }
      } catch {}
    }

    const doc = activePdfDocRef.current;
    if (doc) {
      try {
        const pg = await doc.getPage(pageNum);
        const vp = pg.getViewport({ scale: 1 });
        const tc = await pg.getTextContent();
        const txt = extractStructuredTextFromItems(tc.items as any[], vp, 1).plainText.trim();
        if (txt.length >= 25) {
          pageTextCacheRef.current.set(pageNum, txt);
          return txt;
        }
      } catch {}
    }

    return '';
  }, []);

  /**
   * Stream Vision OCR for a scanned PDF page -> renders platform native text in < 1s!
   */
  const runStreamingOcrForPage = useCallback(
    async (
      pageNum: number,
      pageImageBase64: string,
      opts?: { signal?: AbortSignal; onDelta?: (fullTextSoFar: string) => void }
    ): Promise<{ text?: string; error?: string }> => {
      const payload = JSON.stringify({
        pageImageBase64,
        pageNumber: pageNum,
        bookId: book.id,
        pdfUrl,
        bookTitle: book.title,
        language: book.language || (rtl ? 'ar' : 'auto'),
        fileHash: book.id,
      });

      // 1. Primary: SSE streaming endpoint (/api/library/ai/ocr-page-stream)
      try {
        const res = await fetch('/api/library/ai/ocr-page-stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: opts?.signal,
          body: payload,
        });

        if (res.ok && res.body && (res.headers.get('content-type') || '').includes('text/event-stream')) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let accumulated = '';

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const parts = buffer.split('\n\n');
            buffer = parts.pop() || '';
            for (const part of parts) {
              const line = part
                .split('\n')
                .map((l) => l.trim())
                .find((l) => l.startsWith('data:'));
              if (!line) continue;
              const rawJson = line.slice(5).trim();
              if (!rawJson) continue;
              try {
                const evt = JSON.parse(rawJson);
                if (typeof evt.delta === 'string' && evt.delta) {
                  accumulated += evt.delta;
                  opts?.onDelta?.(accumulated);
                } else if (evt.done && typeof evt.text === 'string') {
                  accumulated = evt.text;
                  opts?.onDelta?.(accumulated);
                } else if (evt.error) {
                  return { error: String(evt.error) };
                }
              } catch {}
            }
          }

          if (accumulated.trim()) {
            return { text: accumulated.trim() };
          }
        } else if (res.status === 401) {
          return {
            error:
              localeRef.current === 'en'
                ? 'Please sign in to convert scanned pages into interactive text.'
                : localeRef.current === 'ar'
                  ? 'يرجى تسجيل الدخول لتحويل الصفحات المصورة إلى نص تفاعلي.'
                  : '请先登录后即可将扫描页自动转为可点词精读文字（也可直接查看原版页面）。',
          };
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return {};
      }

      // 2. Fallback: Non-streaming JSON OCR endpoint (/api/library/ai/ocr-page)
      try {
        const res = await fetch('/api/library/ai/ocr-page', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: opts?.signal,
          body: payload,
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success && typeof data.text === 'string' && data.text.trim()) {
          return { text: data.text.trim() };
        }
        return {
          error:
            data?.error ||
            (localeRef.current === 'en'
              ? 'Text extraction is temporarily unavailable for this scanned page.'
              : localeRef.current === 'ar'
                ? 'تعذر تحويل هذه الصفحة المصورة حالياً.'
                : '当前扫描页暂未能识别出文字，可切换“原版”查看原图或重试。'),
        };
      } catch (err: any) {
        if (err?.name === 'AbortError') return {};
        return {
          error: localeRef.current === 'en' ? 'Network error while reading page.' : '网络异常，请点击重试。',
        };
      }
    },
    [book.id, book.language, book.title, pdfUrl, rtl]
  );

  // Hydrate Native Platform Typography Mode whenever page changes (instant for digital PDFs & cached scans; streaming OCR for uncached scans)
  useEffect(() => {
    if (displayMode !== 'reader' || loading || (!workerDocId && !pdfDoc) || numPages <= 0) return;

    let cancelled = false;
    try {
      ocrAbortRef.current?.abort();
    } catch {}
    const controller = new AbortController();
    ocrAbortRef.current = controller;

    setReaderPageError(null);
    setReaderStreamingText('');

    const hydrateReaderPage = async () => {
      const targetPage = currentPage;

      // 1. Check in-memory cache / localStorage cache first (0ms!)
      const existingText =
        pageTextCacheRef.current.get(targetPage) ||
        readCachedPageText(book.id, targetPage);
      if (existingText && existingText.trim().length >= 12) {
        pageTextCacheRef.current.set(targetPage, existingText);
        setPageTextMap((prev) => (prev[targetPage] === existingText ? prev : { ...prev, [targetPage]: existingText }));
        setReaderLoadingPage(null);
        return;
      }

      setReaderLoadingPage(targetPage);

      // 2. Try fast embedded PDF text extraction (0–30ms for digital PDFs!)
      const embedded = await extractEmbeddedPageText(targetPage);
      if (cancelled) return;
      if (embedded.length >= 25) {
        pageTextCacheRef.current.set(targetPage, embedded);
        setPageTextMap((prev) => ({ ...prev, [targetPage]: embedded }));
        setReaderLoadingPage(null);
        return;
      }

      // 3. Scanned PDF page -> render validated preview JPEG offscreen, then stream Vision OCR into native platform typography!
      // Even if client canvas capture fails (e.g. Safari/iOS quirk), we still invoke streaming OCR with bookId + pdfUrl
      // so the server renders & caches the page image directly and streams the interactive text back!
      // Bounded auto-retry (2026-11-30): transient capture/OCR failures (busy
      // worker, free-pool 429, slow dense pages) must not pin the page as
      // failed after a single pass; the captured JPEG is reused across attempts.
      setIsScannedNotice(true);
      const retryDelaysMs = [0, 1500, 4000];
      let capturedJpeg: string | undefined;
      let lastOcrError = '';
      for (let attempt = 0; attempt < retryDelaysMs.length; attempt++) {
        if (cancelled) return;
        if (retryDelaysMs[attempt] > 0) {
          await new Promise((r) => setTimeout(r, retryDelaysMs[attempt]));
          if (cancelled) return;
        }
        if (!isValidPageImageDataUrl(capturedJpeg)) {
          capturedJpeg = await renderPageToSafeJpeg(targetPage);
          if (cancelled) return;
          const serverFallbackImgUrl = buildServerPageImageUrl(pdfUrl, book.id, targetPage);
          if (isValidPageImageDataUrl(capturedJpeg)) {
            setPageImagePreviewMap((prev) => ({ ...prev, [targetPage]: capturedJpeg as string }));
          } else if (serverFallbackImgUrl) {
            setPageImagePreviewMap((prev) => ({ ...prev, [targetPage]: serverFallbackImgUrl }));
          }
        }

        const ocrResult = await runStreamingOcrForPage(targetPage, isValidPageImageDataUrl(capturedJpeg) ? capturedJpeg : '', {
          signal: controller.signal,
          onDelta: (partial) => {
            if (!cancelled) {
              setReaderStreamingText(partial);
            }
          },
        });
        if (cancelled) return;

        if (ocrResult.text && ocrResult.text.trim().length >= 4) {
        const clean = ocrResult.text.trim();
        pageTextCacheRef.current.set(targetPage, clean);
        writeCachedPageText(book.id, targetPage, clean);
        setPageTextMap((prev) => ({ ...prev, [targetPage]: clean }));
        setReaderStreamingText('');
        setReaderLoadingPage(null);

        // Quietly prefetch the next 2 pages so turning pages feels instant!
        // (2026-11-30 提速轮：由提前 1 页扩到 2 页，错开 400/1400ms 不抢当前页资源)
        const prefetchOnePage = async (nextPage: number) => {
          try {
            const nextEmb = await extractEmbeddedPageText(nextPage);
            if (nextEmb.length >= 25) {
              pageTextCacheRef.current.set(nextPage, nextEmb);
              setPageTextMap((prev) => ({ ...prev, [nextPage]: nextEmb }));
              return;
            }
            const nextJpeg = await renderPageToSafeJpeg(nextPage);
            if (cancelled) return;
            const nextServerUrl = buildServerPageImageUrl(pdfUrl, book.id, nextPage);
            if (!isValidPageImageDataUrl(nextJpeg) && !nextServerUrl) return;
            const nextOcr = await runStreamingOcrForPage(
              nextPage,
              isValidPageImageDataUrl(nextJpeg) ? nextJpeg : ''
            );
            if (nextOcr.text && nextOcr.text.trim().length >= 4) {
              const nextClean = nextOcr.text.trim();
              pageTextCacheRef.current.set(nextPage, nextClean);
              writeCachedPageText(book.id, nextPage, nextClean);
              setPageTextMap((prev) => ({ ...prev, [nextPage]: nextClean }));
            }
          } catch {}
        };
        [targetPage + 1, targetPage + 2].forEach((nextPage, idx) => {
          if (
            nextPage <= numPages &&
            !pageTextCacheRef.current.has(nextPage) &&
            !readCachedPageText(book.id, nextPage) &&
            !ocrPrefetchedPagesRef.current.has(nextPage)
          ) {
            ocrPrefetchedPagesRef.current.add(nextPage);
            window.setTimeout(() => {
              if (cancelled) return;
              void prefetchOnePage(nextPage);
            }, idx === 0 ? 400 : 1400);
          }
        });
          return;
        }
        lastOcrError = ocrResult.error || lastOcrError;
        setReaderStreamingText('');
      }

      // All bounded attempts exhausted: surface the last real error.
      setReaderLoadingPage(null);
      setReaderStreamingText('');
      setReaderPageError(
        lastOcrError ||
          (isValidPageImageDataUrl(capturedJpeg)
            ? localeRef.current === 'en'
              ? 'This page appears to be an image or cover page.'
              : localeRef.current === 'ar'
                ? 'يبدو أن هذه الصفحة صورة أو غلاف.'
                : '本页可能为封面或插图页，已为你显示原页图像。'
            : localeRef.current === 'en'
              ? 'Unable to capture this page image right now. Tap Retry or switch to Original PDF.'
              : localeRef.current === 'ar'
                ? 'تعذّر التقاط صورة هذه الصفحة الآن. اضغط إعادة المحاولة أو بدّل إلى PDF الأصلي.'
                : '本页图像读取未完成，可点「重新转文字」再试，或切到原版 PDF 查看。')
      );
    };

    void hydrateReaderPage();

    return () => {
      cancelled = true;
      try {
        controller.abort();
      } catch {}
    };
  }, [
    book.id,
    currentPage,
    displayMode,
    extractEmbeddedPageText,
    loading,
    numPages,
    pdfDoc,
    pdfUrl,
    readerRetryTick,
    renderPageToSafeJpeg,
    runStreamingOcrForPage,
    workerDocId,
  ]);

  // Background adjacent-page bitmap prefetch for Original PDF mode
  const prefetchInFlightRef = useRef<Set<string>>(new Set());
  const prefetchAdjacentPages = useCallback(
    (renderedPage: number) => {
      if (displayMode !== 'original' || (!workerDocId && !pdfDoc) || numPages <= 1) return;
      if (isAppleOrCompactDevice()) return; // Conserve iOS GPU memory
      const targetWorkerId = workerDocId;
      const targetDoc = pdfDoc;
      const dpr = computeSafeDpr(basePageSize.w * zoom, basePageSize.h * zoom);
      const targets = [renderedPage + 1, renderedPage - 1].filter((p) => p >= 1 && p <= numPages);
      for (const pNum of targets) {
        const key = `${pNum}@${zoom.toFixed(2)}@${dpr.toFixed(2)}`;
        if (bitmapCacheRef.current.has(key) || prefetchInFlightRef.current.has(key)) continue;
        prefetchInFlightRef.current.add(key);
        window.setTimeout(async () => {
          try {
            if (bitmapCacheRef.current.has(key)) return;
            if (targetWorkerId) {
              if (activeWorkerDocIdRef.current !== targetWorkerId) return;
              const result = await renderPdfPageInWorker({
                docId: targetWorkerId,
                pageNumber: pNum,
                scale: zoom,
                dpr,
              });
              if (activeWorkerDocIdRef.current !== targetWorkerId) {
                try {
                  result.bitmap.close();
                } catch {}
                return;
              }
              putBitmapCache(bitmapCacheRef.current, key, {
                bitmap: result.bitmap,
                w: result.w,
                h: result.h,
                dpr: result.dpr,
              });
              return;
            }
            if (!targetDoc || activePdfDocRef.current !== targetDoc) return;
            const pg = await targetDoc.getPage(pNum);
            if (activePdfDocRef.current !== targetDoc) return;
            const vp = pg.getViewport({ scale: zoom });
            const cssWidth = Math.max(1, Math.round(vp.width));
            const cssHeight = Math.max(1, Math.round(vp.height));
            const safeDpr = computeSafeDpr(cssWidth, cssHeight);
            const pixelWidth = Math.max(1, Math.floor(cssWidth * safeDpr));
            const pixelHeight = Math.max(1, Math.floor(cssHeight * safeDpr));
            const offscreen = document.createElement('canvas');
            offscreen.width = pixelWidth;
            offscreen.height = pixelHeight;
            const octx = offscreen.getContext('2d', { alpha: false });
            if (!octx) return;
            octx.setTransform(1, 0, 0, 1, 0, 0);
            octx.fillStyle = '#FFFFFF';
            octx.fillRect(0, 0, pixelWidth, pixelHeight);
            const transform = safeDpr !== 1 ? [safeDpr, 0, 0, safeDpr, 0, 0] : undefined;
            await pg.render({ canvasContext: octx, canvas: offscreen, viewport: vp, transform }).promise;
            if (activePdfDocRef.current !== targetDoc) {
              offscreen.width = 0;
              offscreen.height = 0;
              return;
            }
            putBitmapCache(bitmapCacheRef.current, key, {
              canvas: offscreen,
              w: cssWidth,
              h: cssHeight,
              dpr: safeDpr,
            });
          } catch {
            // Prefetch is best-effort
          } finally {
            prefetchInFlightRef.current.delete(key);
          }
        }, pNum === renderedPage + 1 ? 80 : 220);
      }
    },
    [basePageSize.h, basePageSize.w, displayMode, numPages, pdfDoc, workerDocId, zoom]
  );

  const handlePageMeasured = useCallback((w: number, h: number) => {
    setBasePageSize((prev) =>
      Math.abs(prev.w - w) > 8 || Math.abs(prev.h - h) > 8 ? { w, h } : prev
    );
  }, []);

  const handleTextSelected = useCallback((txt: string, p: number) => {
    setSelectedSnippet({ text: txt, page: p });
  }, []);

  const handleWordTapped = useCallback((word: string, contextSentence: string, pageNumber: number) => {
    setSelectedSnippet(null);
    setTappedWord({ word, contextSentence, pageNumber });
  }, []);

  const goToPage = useCallback(
    (p: number) => {
      if (numPages <= 0) return;
      const clamped = Math.min(numPages, Math.max(1, Math.floor(p)));
      setCurrentPage(clamped);
      setTappedWord(null);
      setSelectedSnippet(null);
      if (displayMode === 'reader' && containerRef.current) {
        containerRef.current.scrollTo({ top: 0, behavior: 'auto' });
      } else if (displayMode === 'original' && viewMode === 'scroll') {
        const el = document.getElementById(`pdf-page-anchor-${clamped}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [displayMode, numPages, viewMode]
  );

  // Keyboard navigation (RTL-aware)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        if (tappedWord) setTappedWord(null);
        else if (showSearch) setShowSearch(false);
        else if (showToc) setShowToc(false);
        else if (selectedSnippet) setSelectedSnippet(null);
      } else if (e.key === 'ArrowRight') {
        goToPage(rtl ? currentPage - 1 : currentPage + 1);
      } else if (e.key === 'ArrowLeft') {
        goToPage(rtl ? currentPage + 1 : currentPage - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentPage, goToPage, rtl, selectedSnippet, showSearch, showToc, tappedWord]);

  // In-PDF full-text search
  const runPdfSearch = useCallback(async () => {
    if ((!workerDocId && !pdfDoc) || !searchQuery.trim()) {
      setSearchHits([]);
      return;
    }
    setSearching(true);
    try {
      if (workerDocId) {
        const { hits } = await searchPdfDocInWorker(workerDocId, searchQuery, 180);
        setSearchHits(hits);
        return;
      }
      if (!pdfDoc) return;
      const q = searchQuery.trim().toLowerCase();
      const hits: PdfSearchHit[] = [];
      const maxScan = Math.min(numPages, 180);
      for (let p = 1; p <= maxScan && hits.length < 40; p += 1) {
        let txt = pageTextCacheRef.current.get(p);
        if (txt === undefined) {
          try {
            const pg = await pdfDoc.getPage(p);
            const tc = await pg.getTextContent();
            txt = tc.items.map((it: any) => (typeof it?.str === 'string' ? it.str : '')).join(' ').replace(/\s+/g, ' ');
            pageTextCacheRef.current.set(p, txt);
          } catch {
            txt = '';
          }
        }
        const idx = txt.toLowerCase().indexOf(q);
        if (idx >= 0) {
          const start = Math.max(0, idx - 32);
          const end = Math.min(txt.length, idx + q.length + 52);
          hits.push({
            pageNumber: p,
            snippet: `${start > 0 ? '…' : ''}${txt.slice(start, end)}${end < txt.length ? '…' : ''}`,
          });
        }
      }
      setSearchHits(hits);
    } finally {
      setSearching(false);
    }
  }, [numPages, pdfDoc, searchQuery, workerDocId]);

  const tStyle = PDF_THEME_TOKENS[theme];
  const visibleScrollPages = useMemo(() => {
    if (viewMode === 'single') return [currentPage];
    return Array.from({ length: numPages }, (_, i) => i + 1);
  }, [currentPage, numPages, viewMode]);

  const isBookmarked = bookmarkedPages.includes(currentPage);
  const activeReaderText = (pageTextMap[currentPage] || readerStreamingText || '').trim();
  const activePagePreview = pageImagePreviewMap[currentPage];
  const activeTextIsArabic = useMemo(
    () => containsArabic(activeReaderText) || rtl,
    [activeReaderText, rtl]
  );

  const activeParagraphs = useMemo(() => {
    if (!activeReaderText) return [];
    return activeReaderText
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
  }, [activeReaderText]);

  const openAiForCurrentPage = async (action: ReadingAiAction = 'explain') => {
    const pageTxt =
      selectedSnippet?.text ||
      (pageTextMap[currentPage] || pageTextCacheRef.current.get(currentPage) || '').slice(0, 2400);
    const cachedPreviewDataUrl = isValidPageImageDataUrl(activePagePreview)
      ? activePagePreview
      : undefined;
    const pageImageBase64 = !pageTxt
      ? cachedPreviewDataUrl || (await renderPageToSafeJpeg(currentPage))
      : undefined;
    onOpenAiWithSelection(pageTxt || book.title, currentPage, {
      action,
      contextPassage: pageTxt || undefined,
      pageImageBase64,
    });
  };

  return (
    <div
      dir={uiRtl ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[200] h-[100dvh] w-full flex flex-col overflow-hidden transition-colors duration-200"
      style={{ backgroundColor: tStyle.bg, color: tStyle.ink }}
    >
      {/* Clean Responsive Top Bar with Apple Safe Area */}
      <header
        className={`pt-[env(safe-area-inset-top)] border-b shrink-0 backdrop-blur-md ${tStyle.chrome}`}
      >
        <div className="h-13 sm:h-14 px-2.5 sm:px-5 flex items-center justify-between gap-2">
          {/* Left: Back + Book Title & Page */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 hover:bg-black/5 dark:hover:bg-white/10"
              aria-label="Back"
            >
              <ArrowLeft className={`w-4 h-4 ${uiRtl ? 'rotate-180' : ''}`} />
            </button>
            <div className="min-w-0">
              <h1 className="text-[13.5px] sm:text-[14px] font-medium truncate leading-tight">{book.title}</h1>
              <p className="text-[11px] opacity-60 truncate leading-tight mt-0.5">
                {numPages > 0 ? `${currentPage} / ${numPages}` : 'PDF'}
                {displayMode === 'reader'
                  ? locale === 'en'
                    ? ' · Tap any word'
                    : locale === 'ar'
                      ? ' · انقر أي كلمة للشرح'
                      : ' · 点任意词即译即讲'
                  : locale === 'en'
                    ? ' · Original PDF'
                    : locale === 'ar'
                      ? ' · عرض أصلي'
                      : ' · 原版页面'}
              </p>
            </div>
          </div>

          {/* Right: Mode Switcher + Compact Controls */}
          <div className="flex items-center gap-1 shrink-0">
            {/* Platform Text Mode vs Original PDF Mode Switcher */}
            <div
              className="inline-flex items-center rounded-lg border p-0.5 text-[11.5px] font-medium"
              style={{ borderColor: tStyle.border }}
            >
              <button
                type="button"
                onClick={() => setDisplayMode('reader')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition-colors ${
                  displayMode === 'reader'
                    ? 'bg-[#9B5B2E] text-white'
                    : 'opacity-75 hover:opacity-100'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{locale === 'en' ? 'Text' : locale === 'ar' ? 'نص' : '文字'}</span>
              </button>
              <button
                type="button"
                onClick={() => setDisplayMode('original')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition-colors ${
                  displayMode === 'original'
                    ? 'bg-[#9B5B2E] text-white'
                    : 'opacity-75 hover:opacity-100'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>{locale === 'en' ? 'PDF' : locale === 'ar' ? 'أصلي' : '原版'}</span>
              </button>
            </div>

            {/* Reader Typography Font Size Controls (in Text mode) */}
            {displayMode === 'reader' && (
              <div className="hidden sm:flex items-center rounded-lg border px-0.5" style={{ borderColor: tStyle.border }}>
                <button
                  type="button"
                  onClick={() => setReaderFontSize((s) => Math.max(15, s - 1))}
                  aria-label="Decrease font size"
                  className="w-7 h-7 rounded flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="text-[11px] tabular-nums px-1 opacity-70">{readerFontSize}</span>
                <button
                  type="button"
                  onClick={() => setReaderFontSize((s) => Math.min(30, s + 1))}
                  aria-label="Increase font size"
                  className="w-7 h-7 rounded flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Original PDF Fit & Zoom Controls */}
            {displayMode === 'original' && (
              <>
                <button
                  type="button"
                  onClick={() => setFitMode((m) => (m === 'width' ? 'page' : 'width'))}
                  title={fitMode === 'width' ? '适应整页' : '铺满宽度'}
                  className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Maximize2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode((m) => (m === 'single' ? 'scroll' : 'single'))}
                  title={viewMode === 'single' ? '连续滚动' : '单页视图'}
                  className="hidden sm:flex w-9 h-9 rounded-lg items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
                >
                  {viewMode === 'single' ? <Rows3 className="w-4 h-4" /> : <Square className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFitMode('manual');
                    setZoom((z) => Math.max(0.45, Number((z - 0.15).toFixed(2))));
                  }}
                  aria-label="Zoom out"
                  className="hidden md:flex w-8 h-8 rounded-lg items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFitMode('manual');
                    setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))));
                  }}
                  aria-label="Zoom in"
                  className="hidden md:flex w-8 h-8 rounded-lg items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              </>
            )}

            {/* Search */}
            <button
              type="button"
              onClick={() => {
                setShowSearch((v) => !v);
                setShowToc(false);
              }}
              aria-label="Search PDF"
              className={`hidden sm:flex w-8 h-8 sm:w-9 sm:h-9 rounded-lg items-center justify-center ${
                showSearch ? 'bg-[#9B5B2E]/15 text-[#9B5B2E]' : 'hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              <Search className="w-4 h-4" />
            </button>

            {/* Outline / TOC */}
            {outline.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setShowToc((v) => !v);
                  setShowSearch(false);
                }}
                aria-label="Contents"
                className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center ${
                  showToc ? 'bg-[#9B5B2E]/15 text-[#9B5B2E]' : 'hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <ListTree className="w-4 h-4" />
              </button>
            )}

            {/* Bookmark */}
            {onTogglePageBookmark && (
              <button
                type="button"
                onClick={() =>
                  onTogglePageBookmark(
                    currentPage,
                    (pageTextCacheRef.current.get(currentPage) || `Page ${currentPage}`).slice(0, 120)
                  )
                }
                aria-label="Bookmark page"
                className={`hidden sm:flex w-8 h-8 sm:w-9 sm:h-9 rounded-lg items-center justify-center ${
                  isBookmarked ? 'text-[#9B5B2E]' : 'hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <Bookmark className={`w-4 h-4 ${isBookmarked ? 'fill-current' : ''}`} />
              </button>
            )}

            {/* Theme Switcher */}
            <button
              type="button"
              onClick={() => setTheme((m) => (m === 'paper' ? 'night' : m === 'night' ? 'day' : 'paper'))}
              aria-label="Theme"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
            >
              {theme === 'night' ? (
                <Moon className="w-4 h-4" />
              ) : theme === 'day' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <BookOpen className="w-4 h-4" />
              )}
            </button>

            {/* AI Deep Explain Current Page */}
            <button
              type="button"
              onClick={() => void openAiForCurrentPage('explain')}
              aria-label="ONE AI Reading Assistant"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center text-[#8A5A32] dark:text-[#D5A776] hover:bg-black/5 dark:hover:bg-white/10"
            >
              <Sparkles className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="relative flex-1 flex overflow-hidden">
        {/* Optional TOC / Search Drawer */}
        {(showToc || showSearch) && (
          <aside className={`w-72 max-w-[85vw] border-e shrink-0 flex flex-col z-20 ${tStyle.chrome}`}>
            <div className="px-4 py-3 border-b border-current/10 flex items-center justify-between">
              <span className="text-[13px] font-medium">
                {showSearch
                  ? locale === 'en'
                    ? 'Search in PDF'
                    : locale === 'ar'
                      ? 'البحث في المستند'
                      : 'PDF 全文搜索'
                  : locale === 'en'
                    ? 'Contents'
                    : locale === 'ar'
                      ? 'الفهرس'
                      : '目录'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowSearch(false);
                  setShowToc(false);
                }}
                className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-black/5"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {showSearch ? (
              <div className="flex-1 flex flex-col overflow-hidden p-3 gap-3">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runPdfSearch();
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={locale === 'en' ? 'Find in document…' : locale === 'ar' ? 'ابحث في الصفحات…' : '搜索正文关键词…'}
                    className="flex-1 px-3 py-1.5 rounded-lg text-[13px] bg-black/5 dark:bg-white/10 outline-none"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#1E1D1B] text-white dark:bg-[#EAE6DF] dark:text-[#181715]"
                  >
                    {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  </button>
                </form>
                <div className="flex-1 overflow-y-auto space-y-1.5">
                  {searchHits.map((hit, idx) => (
                    <button
                      key={`${hit.pageNumber}_${idx}`}
                      type="button"
                      onClick={() => {
                        goToPage(hit.pageNumber);
                        setShowSearch(false);
                      }}
                      className="w-full text-start p-2.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[12.5px]"
                    >
                      <div className="text-[11px] font-medium text-[#9B5B2E] mb-0.5">
                        {locale === 'en' ? `Page ${hit.pageNumber}` : locale === 'ar' ? `صفحة ${hit.pageNumber}` : `第 ${hit.pageNumber} 页`}
                      </div>
                      <p className="line-clamp-3 opacity-80">{hit.snippet}</p>
                    </button>
                  ))}
                  {!searching && searchQuery.trim() && searchHits.length === 0 && (
                    <p className="text-[12px] opacity-60 px-2 py-4 text-center">
                      {isScannedNotice
                        ? locale === 'en'
                          ? 'Scanned PDFs do not have a searchable embedded text index.'
                          : locale === 'ar'
                            ? 'هذا الملف مصوّر ولا يحتوي على فهرس بحث نصي.'
                            : '扫描版 PDF 暂不支持跨页全文检索，可在当前页直接点词精讲。'
                        : locale === 'en'
                          ? 'No matches found.'
                          : locale === 'ar'
                            ? 'لم يتم العثور على نتائج.'
                            : '未找到匹配内容。'}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
                {outline.map((node, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      goToPage(node.pageNumber);
                      setShowToc(false);
                    }}
                    className="w-full text-start px-3 py-2 rounded-lg text-[13px] hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-between gap-2"
                  >
                    <span className="truncate">{node.title}</span>
                    <span className="text-[11px] opacity-50 shrink-0">{node.pageNumber}</span>
                  </button>
                ))}
              </div>
            )}
          </aside>
        )}

        {/* Primary Full-Screen Reading Stage */}
        <div
          ref={containerRef}
          onClick={() => {
            if (tappedWord) setTappedWord(null);
          }}
          onTouchStart={(e) => {
            if (e.touches.length === 1) {
              touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
            }
          }}
          onTouchEnd={(e) => {
            if (
              (displayMode === 'reader' || viewMode === 'single') &&
              touchStartRef.current !== null &&
              e.changedTouches.length === 1
            ) {
              const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
              const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
              touchStartRef.current = null;
              if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                const nextDelta = dx < 0 ? 1 : -1;
                goToPage(currentPage + (rtl ? -nextDelta : nextDelta));
              }
            }
          }}
          className={`flex-1 overflow-auto overscroll-contain ${
            displayMode === 'reader'
              ? 'px-5 sm:px-8 md:px-10 py-5 sm:py-8'
              : 'px-1 sm:px-4 py-1.5 sm:py-4'
          }`}
        >
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 opacity-70">
              <Loader2 className="w-6 h-6 animate-spin text-[#9B5B2E]" />
              <span className="text-[13px]">
                {locale === 'en' ? 'Opening book…' : locale === 'ar' ? 'جارٍ فتح الكتاب…' : '正在打开书籍…'}
              </span>
            </div>
          ) : error ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 text-center px-6">
              <p className="text-[14px] text-[#A8382B] dark:text-[#E07A6E]">{error}</p>
              {hasTextFallback && onSwitchToTextView && (
                <button
                  type="button"
                  onClick={onSwitchToTextView}
                  className="px-4 py-2 rounded-lg text-[13px] bg-[#1E1D1B] text-white"
                >
                  {locale === 'en' ? 'Open Text View' : locale === 'ar' ? 'فتح العرض النصي' : '改用文字版阅读'}
                </button>
              )}
            </div>
          ) : displayMode === 'reader' ? (
            /* ===== MODE A: NATIVE PLATFORM INTERACTIVE TYPOGRAPHY (Every Word Tappable!) ===== */
            <div className="min-h-full w-full max-w-[740px] mx-auto flex flex-col">
              {/* Mobile quick font-size + page status bar */}
              <div
                className="flex items-center justify-between gap-2 pb-3 mb-4 border-b text-[12px]"
                style={{ borderColor: tStyle.border, color: tStyle.muted }}
              >
                <span>
                  {locale === 'en'
                    ? `Page ${currentPage} of ${numPages}`
                    : locale === 'ar'
                      ? `صفحة ${currentPage} من ${numPages}`
                      : `第 ${currentPage} / ${numPages} 页`}
                </span>
                <div className="flex items-center gap-2">
                  <div className="flex sm:hidden items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setReaderFontSize((s) => Math.max(15, s - 1));
                      }}
                      className="px-2 py-0.5 rounded border text-[11.5px]"
                      style={{ borderColor: tStyle.border }}
                    >
                      A-
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setReaderFontSize((s) => Math.min(30, s + 1));
                      }}
                      className="px-2 py-0.5 rounded border text-[11.5px]"
                      style={{ borderColor: tStyle.border }}
                    >
                      A+
                    </button>
                  </div>
                  <span className="text-[11px] text-[#9B5B2E] dark:text-[#DFB384]">
                    {locale === 'en'
                      ? 'Tap any word'
                      : locale === 'ar'
                        ? 'اضغط على أي كلمة'
                        : '点任意单词翻译精讲'}
                  </span>
                </div>
              </div>

              {/* Loading initial page text (before first streamed characters arrive) */}
              {readerLoadingPage === currentPage && !activeReaderText ? (
                <div className="flex-1 flex flex-col items-center justify-center py-16 gap-3 opacity-80">
                  <Loader2 className="w-6 h-6 animate-spin text-[#9B5B2E]" />
                  <p className="text-[13.5px] text-center">
                    {isScannedNotice
                      ? locale === 'en'
                        ? 'Converting scanned page into native interactive text…'
                        : locale === 'ar'
                          ? 'جارٍ تحويل الصفحة المصورة إلى نص تفاعلي…'
                          : '正在将本页转为平台可点词排版文字…'
                      : locale === 'en'
                        ? 'Preparing page text…'
                        : locale === 'ar'
                          ? 'جارٍ تجهيز النص…'
                          : '正在排版当前页文字…'}
                  </p>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDisplayMode('original');
                    }}
                    className="mt-1 px-3 py-1.5 rounded-lg text-[12px] border hover:bg-black/5 dark:hover:bg-white/10"
                    style={{ borderColor: tStyle.border }}
                  >
                    {locale === 'en' ? 'View Original Page' : locale === 'ar' ? 'عرض الصفحة الأصلية' : '先看原版页面'}
                  </button>
                </div>
              ) : activeParagraphs.length > 0 ? (
                <article
                  dir={activeTextIsArabic ? 'rtl' : 'ltr'}
                  onMouseUp={() => {
                    const sel = window.getSelection?.()?.toString()?.trim();
                    if (sel && sel.length >= 2) {
                      setSelectedSnippet({ text: sel.slice(0, 2000), page: currentPage });
                    }
                  }}
                  className="flex-1 select-text space-y-5 pb-16"
                  style={{
                    fontFamily: activeTextIsArabic
                      ? '"Amiri", "Noto Naskh Arabic", "Scheherazade New", Georgia, serif'
                      : '"Noto Serif SC", "Songti SC", "New York", Georgia, serif',
                    fontSize: `${readerFontSize}px`,
                    lineHeight: activeTextIsArabic ? 2.15 : 1.9,
                    unicodeBidi: 'plaintext',
                  }}
                >
                  {activeParagraphs.map((rawPara, pIdx) => {
                    const isMainHeading = rawPara.startsWith('## ');
                    const isSubHeading = rawPara.startsWith('### ');
                    const stripped = rawPara.replace(/^#{1,3}\s+/, '').trim();
                    const displayPara = containsArabic(stripped) ? normalizeArabicProse(stripped) : stripped;
                    const tokens = tokenizeInteractiveWords(displayPara);

                    const content = tokens.map((tok, tIdx) => {
                      if (!tok.isWord) return <React.Fragment key={tIdx}>{tok.text}</React.Fragment>;
                      const cleaned = cleanTappedWord(tok.text);
                      const isActive =
                        Boolean(tappedWord) &&
                        cleaned.toLowerCase() === tappedWord!.word.toLowerCase();
                      return (
                        <span
                          key={tIdx}
                          role="button"
                          tabIndex={-1}
                          onClick={(e) => {
                            const sel = window.getSelection?.()?.toString()?.trim();
                            if (sel && sel.length > tok.text.length + 2) return;
                            e.stopPropagation();
                            if (!cleaned) return;
                            const ctx = extractContextSentence(displayPara, cleaned);
                            handleWordTapped(cleaned, ctx, currentPage);
                          }}
                          className={`inline cursor-pointer rounded-[4px] px-[1.5px] transition-colors ${
                            isActive
                              ? 'bg-[#9B5B2E] text-white'
                              : 'hover:bg-[#9B5B2E]/16 active:bg-[#9B5B2E]/28'
                          }`}
                        >
                          {tok.text}
                        </span>
                      );
                    });

                    if (isMainHeading) {
                      return (
                        <h2
                          key={pIdx}
                          className="font-semibold tracking-tight pt-1"
                          style={{ fontSize: `${Math.round(readerFontSize * 1.24)}px`, lineHeight: 1.5 }}
                        >
                          {content}
                        </h2>
                      );
                    }
                    if (isSubHeading) {
                      return (
                        <h3
                          key={pIdx}
                          className="font-semibold opacity-90"
                          style={{ fontSize: `${Math.round(readerFontSize * 1.1)}px`, lineHeight: 1.6 }}
                        >
                          {content}
                        </h3>
                      );
                    }
                    return (
                      <p key={pIdx} className="text-pretty">
                        {content}
                      </p>
                    );
                  })}

                  {readerLoadingPage === currentPage && (
                    <div className="flex items-center gap-2 pt-2 text-[12px] opacity-60">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9B5B2E]" />
                      <span>{locale === 'en' ? 'Continuing page…' : locale === 'ar' ? 'جارٍ إكمال الصفحة…' : '正在继续排版本页…'}</span>
                    </div>
                  )}
                </article>
              ) : (
                /* Graceful Image / Cover Fallback when a page has no extractable text or OCR is unavailable */
                <div className="flex-1 flex flex-col items-center justify-center gap-4 pb-10">
                  {activePagePreview && (
                    <img
                      src={activePagePreview}
                      alt={`${book.title} P.${currentPage}`}
                      className="w-full max-w-[520px] max-h-[64dvh] object-contain rounded-lg shadow-[0_4px_20px_rgba(0,0,0,0.12)] bg-white"
                    />
                  )}
                  {readerPageError && (
                    <p className="text-[13px] opacity-75 text-center max-w-md">{readerPageError}</p>
                  )}
                  <div className="flex items-center flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setReaderRetryTick((n) => n + 1);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[12.5px] font-medium border hover:bg-black/5 dark:hover:bg-white/10"
                      style={{ borderColor: tStyle.border }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      {locale === 'en' ? 'Retry Text' : locale === 'ar' ? 'إعادة استخراج النص' : '重新转文字'}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDisplayMode('original');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[12.5px] font-medium bg-[#1E1D1B] text-white dark:bg-[#EAE6DF] dark:text-[#181715]"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      {locale === 'en' ? 'Original PDF' : locale === 'ar' ? 'عرض أصلي' : '查看原版页'}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void openAiForCurrentPage('explain');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[12.5px] font-medium bg-[#9B5B2E] text-white"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {locale === 'en' ? 'AI Explain Page' : locale === 'ar' ? 'شرح الصفحة' : 'AI 精讲本页'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : workerDocId || pdfDoc ? (
            /* ===== MODE B: AUTHENTIC ORIGINAL PDF CANVAS (Even Full-Screen Responsive Fit) ===== */
            <div
              className={`min-h-full w-full flex flex-col items-center ${
                viewMode === 'single' ? 'justify-center' : 'pb-12'
              }`}
            >
              {visibleScrollPages.map((pg) => {
                const inWindow = viewMode === 'single' || Math.abs(pg - currentPage) <= 2;
                return (
                  <div
                    key={pg}
                    id={`pdf-page-anchor-${pg}`}
                    onMouseEnter={() => {
                      if (viewMode === 'scroll' && pg !== currentPage) setCurrentPage(pg);
                    }}
                  >
                    <PdfPageCanvas
                      workerDocId={workerDocId}
                      pdfDoc={pdfDoc}
                      pageNumber={pg}
                      scale={zoom}
                      theme={theme}
                      shouldRender={inWindow}
                      activeWord={tappedWord?.pageNumber === pg ? tappedWord.word : null}
                      locale={locale}
                      serverPageImageUrl={buildServerPageImageUrl(pdfUrl, book.id, pg)}
                      bitmapCache={bitmapCacheRef.current}
                      pageTextCache={pageTextCacheRef.current}
                      pageCanvasMap={pageCanvasMapRef.current}
                      onPageRendered={prefetchAdjacentPages}
                      onPageMeasured={handlePageMeasured}
                      onTextSelected={handleTextSelected}
                      onWordTapped={handleWordTapped}
                    />
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Contextual multi-word selection bar (Direct Translate / Deep Explain) */}
        {selectedSnippet && !tappedWord && (
          <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1E1D1B] text-[#FAF8F4] shadow-xl">
            <button
              type="button"
              onClick={() => {
                onOpenAiWithSelection(selectedSnippet.text, selectedSnippet.page, {
                  action: 'translate',
                  contextPassage: pageTextCacheRef.current.get(selectedSnippet.page),
                });
                setSelectedSnippet(null);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[12px] font-medium hover:bg-white/10"
            >
              <Languages className="w-3.5 h-3.5 text-[#E3B783]" />
              {locale === 'en' ? 'Translate' : locale === 'ar' ? 'ترجمة' : '翻译'}
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenAiWithSelection(selectedSnippet.text, selectedSnippet.page, {
                  action: 'explain',
                  contextPassage: pageTextCacheRef.current.get(selectedSnippet.page),
                });
                setSelectedSnippet(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[12px] font-medium bg-[#9B5B2E] text-white"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {locale === 'en' ? 'Deep Explain' : locale === 'ar' ? 'شرح مفصّل' : 'AI 精讲'}
            </button>
            <button
              type="button"
              onClick={() => setSelectedSnippet(null)}
              className="p-1 opacity-60 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Instant Tap-Any-Word Card (Translation + Pronunciation + Root + Context + Deep-Dive) */}
        {tappedWord && (
          <InstantWordCard
            book={book}
            word={tappedWord.word}
            contextSentence={tappedWord.contextSentence}
            pageNumber={tappedWord.pageNumber}
            chapterId={`page_${tappedWord.pageNumber}`}
            locale={locale}
            dark={theme === 'night'}
            onClose={() => setTappedWord(null)}
            onDeepDive={(action, w, ctx) => {
              const target = action === 'translate' ? ctx || w : w;
              onOpenAiWithSelection(target, tappedWord.pageNumber, {
                action,
                contextPassage: ctx || pageTextCacheRef.current.get(tappedWord.pageNumber),
              });
              setTappedWord(null);
            }}
          />
        )}
      </div>

      {/* Quiet Bottom Page Scrubber with Apple Safe Area */}
      {numPages > 0 && (
        <footer
          className={`pb-[env(safe-area-inset-bottom)] border-t shrink-0 ${tStyle.chrome}`}
        >
          <div className="h-12 px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => goToPage(rtl ? currentPage + 1 : currentPage - 1)}
              disabled={rtl ? currentPage >= numPages : currentPage <= 1}
              aria-label="Previous page"
              className="w-9 h-9 rounded-lg flex items-center justify-center disabled:opacity-30 hover:bg-black/5 dark:hover:bg-white/10"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="flex-1 flex items-center gap-2.5 sm:gap-3 max-w-lg mx-auto">
              <input
                type="range"
                min={1}
                max={numPages}
                value={currentPage}
                onChange={(e) => goToPage(Number(e.target.value))}
                className="flex-1 accent-[#9B5B2E] cursor-pointer"
              />
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = parseInt(pageInput, 10);
                  if (Number.isFinite(parsed)) goToPage(parsed);
                }}
                className="flex items-center gap-1 text-[12px] shrink-0"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  className="w-11 px-1.5 py-0.5 rounded border border-current/15 bg-transparent text-center text-[12px] outline-none tabular-nums"
                />
                <span className="opacity-60 tabular-nums">/ {numPages}</span>
              </form>
            </div>

            <button
              type="button"
              onClick={() => goToPage(rtl ? currentPage - 1 : currentPage + 1)}
              disabled={rtl ? currentPage <= 1 : currentPage >= numPages}
              aria-label="Next page"
              className="w-9 h-9 rounded-lg flex items-center justify-center disabled:opacity-30 hover:bg-black/5 dark:hover:bg-white/10"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </footer>
      )}
    </div>
  );
};
