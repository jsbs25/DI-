import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Search,
  Bookmark,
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
  Type,
  Columns2,
  Volume2,
} from 'lucide-react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Book } from '../../../types/index.ts';
import type { ReadingAiAction } from '../../../../server/libraryReadingAi.ts';
import { splitTextForExpressiveSpeech } from '../../../utils/expressiveSpeech.ts';
import { LibraryReadAloudBar } from './LibraryReadAloudBar.tsx';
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
import { captureStageSnapshotCanvas, PaperFlipOverlay, usePaperFlip } from './PaperFlip.tsx';
import {
  loadReaderPreferences,
  saveReaderPreferences,
  resolveFontCss,
  isArabicReaderFont,
  READER_FONT_FAMILIES,
  type ReaderFontFamilyId,
} from '../../../utils/readerPreferences.ts';
import { prefetchWordsBatch } from '../../../utils/wordLookup.ts';
import { runClientOcrFallback, type OcrWordBox } from '../../../utils/clientOcrFallback.ts';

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
  /** Reader-chosen text font (CSS stack) from OneBookReader prefs; falls back to built-in stacks. */
  fontCss?: string;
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
  bitmapCache: Map<string, CachedPageBitmap>;
  pageTextCache: Map<number, string>;
  pageCanvasMap: Map<number, HTMLCanvasElement>;
  ocrWordBoxMap: Map<number, OcrWordBox[]>;
  bookLanguage?: string;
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

function buildAbsolutePdfAssetOpts() {
  const origin = typeof window !== 'undefined' ? window.location.origin.replace(/\/+$/, '') : '';
  return {
    cMapUrl: `${origin}/pdfjs-assets/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${origin}/pdfjs-assets/standard_fonts/`,
    wasmUrl: `${origin}/pdfjs-assets/wasm/`,
    iccUrl: `${origin}/pdfjs-assets/iccs/`,
    useWasm: true,
    disableWorkerRendering: true,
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
    bitmapCache,
    pageTextCache,
    pageCanvasMap,
    ocrWordBoxMap,
    bookLanguage,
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
    const [textLayerLoaded, setTextLayerLoaded] = useState(false);
    const [ocrWords, setOcrWords] = useState<OcrWordBox[]>(() => ocrWordBoxMap.get(pageNumber) || []);
    const [rendered, setRendered] = useState(false);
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
        setTextLayerLoaded(false);
        return;
      }

      let cancelled = false;
      let renderTask: any = null;
      let idleTimer: number | null = null;

      setRenderError(null);
      setTextLayerLoaded(false);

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
            setTextLayerLoaded(true);
          } catch {
            if (!cancelled) {
              setTextSpans([]);
              setTextLayerLoaded(true);
            }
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
            if (!cancelled) {
              setTextSpans(spans);
              setTextLayerLoaded(true);
            }
          } catch {
            if (!cancelled) {
              setTextSpans([]);
              setTextLayerLoaded(true);
            }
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

        const ctx = activeCanvas.getContext('2d', { alpha: false });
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
            if (activeCanvas) {
              blitCachedEntryToCanvas(activeCanvas, entry);
            }
            setRendered(true);
            onPageRendered?.(pageNumber);
            scheduleWorkerTextLayer(workerDocId);
            return;
          }

          // Main-thread PDF.js canvas render (Apple WebKit/iOS/Safari & fallback; pdf.worker.min.mjs still parses off-thread!)
          try {
            await renderMainThreadPage(retryTick > 0);
          } catch (firstErr: any) {
            if (cancelled || firstErr?.name === 'RenderingCancelledException') return;
            // Automatic conservative retry at 1x DPR
            await renderMainThreadPage(true);
          }
        } catch (err: any) {
          if (cancelled || err?.name === 'RenderingCancelledException') return;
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
    }, [bitmapCache, locale, onPageMeasured, onPageRendered, pageNumber, pageTextCache, pdfDoc, retryTick, scale, shouldRender, workerDocId]);

    // When a rendered PDF page has no embedded PDF text layer (scanned page), build a clickable OCR word overlay
    useEffect(() => {
      if (!rendered || !shouldRender || !textLayerLoaded || textSpans.length > 0) {
        return;
      }
      const existing = ocrWordBoxMap.get(pageNumber);
      if (existing && existing.length > 0) {
        setOcrWords(existing);
        return;
      }
      let cancelled = false;
      const controller = new AbortController();
      const timer = window.setTimeout(async () => {
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        try {
          const ocr = await runClientOcrFallback(canvas, bookLanguage, { signal: controller.signal });
          if (cancelled) return;
          if (ocr.text && !pageTextCache.has(pageNumber)) {
            pageTextCache.set(pageNumber, ocr.text);
          }
          if (ocr.words.length > 0) {
            ocrWordBoxMap.set(pageNumber, ocr.words);
            setOcrWords(ocr.words);
          }
        } catch {
          // Ignore transient client OCR errors on background scanned pages
        }
      }, 240);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
        controller.abort();
      };
    }, [bookLanguage, ocrWordBoxMap, pageNumber, pageTextCache, rendered, shouldRender, textLayerLoaded, textSpans.length]);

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
        <canvas ref={canvasRef} className="block" />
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
        {rendered && textSpans.length === 0 && ocrWords.length > 0 && (
          <div className="absolute inset-0 overflow-hidden" aria-label={`Page ${pageNumber} scanned OCR text layer`}>
            {ocrWords.map((w, idx) => {
              const cleaned = cleanTappedWord(w.text);
              if (!cleaned) return null;
              const isHighlighted =
                Boolean(activeWord) &&
                cleaned.toLowerCase() === activeWord!.toLowerCase();
              return (
                <span
                  key={idx}
                  role="button"
                  tabIndex={-1}
                  onClick={(e) => handleWordClick(e, w.text, pageTextCache.get(pageNumber) || w.text)}
                  className={`absolute cursor-pointer rounded-[2px] text-transparent selection:bg-[#D9A76A]/40 transition-colors hover:bg-[#D9A76A]/25 ${
                    isHighlighted ? 'bg-[#D9A76A]/45 ring-1 ring-[#9B5B2E]/50' : ''
                  }`}
                  style={{
                    left: `${w.leftPct}%`,
                    top: `${w.topPct}%`,
                    width: `${Math.max(0.8, w.widthPct)}%`,
                    height: `${Math.max(1.0, w.heightPct)}%`,
                    fontSize: `${Math.max(10, Math.round((dimensions.h * w.heightPct) / 100))}px`,
                    lineHeight: 1,
                  }}
                >
                  {w.text}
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
  fontCss,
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
  const [readAloudOpen, setReadAloudOpen] = useState(false);
  const [ttsRate, setTtsRate] = useState(1.0);
  const [pageInput, setPageInput] = useState(String(Math.max(1, initialPage)));

  // Default to Native Platform Typography Mode ('reader') so every PDF renders as crisp,
  // full-screen, balanced platform text where every word is directly tappable!
  const [displayMode, setDisplayMode] = useState<PdfDisplayMode>('reader');
  const [viewMode, setViewMode] = useState<'single' | 'spread' | 'scroll'>('single');
  const [fitMode, setFitMode] = useState<PdfFitMode>('auto');
  const [zoom, setZoom] = useState(1.0);
  const [theme, setTheme] = useState<PdfThemeMode>('paper');
  const [isScannedNotice, setIsScannedNotice] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(false);

  // Native Platform Typography settings (saved locally)
  const [readerFontSize, setReaderFontSize] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem(READER_FONT_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 15 && saved <= 30) return saved;
    } catch {}
    return rtl ? 22 : 18;
  });

  // 读者自选字体（2026-12-01 统一阅读器：与文字书/EPUB 同一套 #330 字体表，
  // 手机/平板/电脑三端都可点开切换，选了即时生效并记住）
  const [readerFontFamilyId, setReaderFontFamilyId] = useState<ReaderFontFamilyId>(
    () => loadReaderPreferences().fontFamily || 'serif_zh',
  );
  const [showReaderSettings, setShowReaderSettings] = useState(false);
  const {
    flip,
    metricsRef: flipMetricsRef,
    trigger: triggerFlip,
    beginInteractive,
    updateInteractive,
    settleInteractive,
    done: flipDone,
  } = usePaperFlip();

  const effectiveFontCss = useMemo(() => {
    if (rtl && !isArabicReaderFont(readerFontFamilyId) && readerFontFamilyId !== 'custom') {
      return resolveFontCss('amiri_ar');
    }
    return resolveFontCss(readerFontFamilyId, loadReaderPreferences().customFontFamily) || fontCss;
  }, [fontCss, readerFontFamilyId, rtl]);

  const changeReaderFont = useCallback((id: ReaderFontFamilyId) => {
    setReaderFontFamilyId(id);
    try {
      saveReaderPreferences({ ...loadReaderPreferences(), fontFamily: id });
    } catch {}
  }, []);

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
  const ocrWordBoxMapRef = useRef<Map<number, OcrWordBox[]>>(new Map());
  const ocrAbortRef = useRef<AbortController | null>(null);
  const ocrPrefetchedPagesRef = useRef<Set<number>>(new Set());
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const dragFlipRef = useRef<{
    dir: 'next' | 'prev';
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    vx: number;
    pointerId: number;
    activated: boolean;
    prevPage: number;
    lastProgress: number;
  } | null>(null);
  const suppressNextClickRef = useRef<boolean>(false);
  const initialPageRef = useRef<number>(Math.max(1, initialPage));
  const localeRef = useRef<LibraryLocale>(locale);
  const onProgressChangeRef = useRef(onProgressChange);
  const lastReportedRef = useRef<{ page: number; total: number } | null>(null);

  useEffect(() => {
    const ts = PDF_THEME_TOKENS[theme];
    window.dispatchEvent(
      new CustomEvent('one-library-reader-surface', { detail: { bg: ts.bg, isDark: theme === 'night' } }),
    );
  }, [theme]);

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
      const h = el.clientHeight || Math.max(360, window.innerHeight - 60);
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

  const isSpreadActive = displayMode === 'original' && viewMode === 'spread' && viewportSize.w >= 720;

  // Recompute perfectly balanced responsive zoom for Original PDF mode across Phone / iPad / Desktop (single & 2-page spread)
  useEffect(() => {
    if (fitMode === 'manual') return;
    const baseW = Math.max(120, basePageSize.w);
    const baseH = Math.max(120, basePageSize.h);
    const isPhone = viewportSize.w < 640;
    const isTablet = viewportSize.w >= 640 && viewportSize.w < 1024;

    const padX = isPhone ? 8 : isTablet ? 28 : 56;
    const padY = isPhone ? 18 : 36;
    const availW = Math.max(240, viewportSize.w - padX);
    const availH = Math.max(240, viewportSize.h - padY);

    const perPageAvailW = isSpreadActive ? Math.max(160, (availW - 24) / 2) : availW;
    const widthScale = (isPhone ? perPageAvailW : Math.min(perPageAvailW, viewMode === 'scroll' ? 920 : perPageAvailW)) / baseW;
    const pageScale = Math.min(perPageAvailW / baseW, availH / baseH);

    let target: number;
    if (fitMode === 'width') {
      target = widthScale;
    } else if (fitMode === 'page') {
      target = pageScale;
    } else {
      target = isPhone || viewMode === 'scroll' ? widthScale : pageScale;
    }

    const clamped = Math.min(2.6, Math.max(0.32, target));
    setZoom(Number(clamped.toFixed(3)));
  }, [basePageSize.h, basePageSize.w, fitMode, isSpreadActive, viewMode, viewportSize.h, viewportSize.w]);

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
    ocrWordBoxMapRef.current.clear();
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
        const maxEdge = 1200;
        const longest = Math.max(existingCanvas.width, existingCanvas.height);
        if (longest <= maxEdge && existingCanvas.width * existingCanvas.height <= 1_400_000) {
          const direct = await canvasToSafeImageDataUrl(existingCanvas, 0.78);
          if (isValidPageImageDataUrl(direct)) return direct;
        } else {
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

    // 3. Render offscreen via Main-thread PDF.js (Apple iOS/iPadOS/Safari path) with 2-stage safe cap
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
        const ctx = tmp.getContext('2d', { alpha: false });
        if (!ctx) continue;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        await page.render({ canvasContext: ctx, canvas: tmp, viewport: vp }).promise;
        const dataUrl = await canvasToSafeImageDataUrl(tmp, quality);
        tmp.width = 0;
        tmp.height = 0;
        if (isValidPageImageDataUrl(dataUrl)) return dataUrl;
      } catch {}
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
        bookTitle: book.title,
        language: book.language || (rtl ? 'ar' : 'auto'),
        fileHash: book.id,
        // 2026-12-03 转文字修复：带上 bookId 与 pdfUrl，前端渲染失败时
        // 服务端能直接定位本地 PDF 渲染兜底，不再只靠 fileHash 反查。
        bookId: book.id,
        pdfUrl: book.externalReadUrl || undefined,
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
                ? 'Text extraction is temporarily unavailable for this scanned page.'
                : localeRef.current === 'ar'
                  ? 'تعذر تحويل هذه الصفحة المصورة حالياً.'
                  : '当前扫描页暂未能识别出文字，可切换“原版”查看原图或重试。',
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
    [book.id, book.language, book.title, rtl]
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

      // 滚动预取后续 3 页（即使当前页命中缓存或为数字 PDF，也持续保持前方 3 页 0ms 热缓冲）
      // 后台预取走轻量非流式 `/api/library/ai/ocr-page`（服务端已启用 Tesseract ∥ Vision 竞速 + 磁盘落盘）
      const prefetchOnePage = async (nextPage: number) => {
        if (cancelled) return;
        try {
          const nextEmb = await extractEmbeddedPageText(nextPage);
          if (nextEmb.length >= 25) {
            pageTextCacheRef.current.set(nextPage, nextEmb);
            setPageTextMap((prev) => (prev[nextPage] === nextEmb ? prev : { ...prev, [nextPage]: nextEmb }));
            return;
          }
          const nextJpeg = await renderPageToSafeJpeg(nextPage);
          if (!isValidPageImageDataUrl(nextJpeg) || cancelled) return;
          const res = await fetch('/api/library/ai/ocr-page', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
              pageImageBase64: nextJpeg,
              pageNumber: nextPage,
              bookTitle: book.title,
              language: book.language || (rtl ? 'ar' : 'auto'),
              fileHash: book.id,
              bookId: book.id,
              pdfUrl: book.externalReadUrl || undefined,
            }),
          });
          const data = await res.json().catch(() => null);
          if (res.ok && data?.success && typeof data.text === 'string' && data.text.trim().length >= 4) {
            const nextClean = data.text.trim();
            pageTextCacheRef.current.set(nextPage, nextClean);
            writeCachedPageText(book.id, nextPage, nextClean);
            setPageTextMap((prev) => ({ ...prev, [nextPage]: nextClean }));
          }
        } catch {}
      };

      const scheduleRollingPrefetch = () => {
        [250, 1000, 2100].forEach((delay, i) => {
          const nextPage = targetPage + 1 + i;
          if (
            nextPage <= numPages &&
            !pageTextCacheRef.current.has(nextPage) &&
            !readCachedPageText(book.id, nextPage) &&
            !ocrPrefetchedPagesRef.current.has(nextPage)
          ) {
            ocrPrefetchedPagesRef.current.add(nextPage);
            window.setTimeout(() => void prefetchOnePage(nextPage), delay);
          }
        });
      };

      // 1. Check in-memory cache / localStorage cache first (0ms!)
      const existingText =
        pageTextCacheRef.current.get(targetPage) ||
        readCachedPageText(book.id, targetPage);
      if (existingText && existingText.trim().length >= 12) {
        pageTextCacheRef.current.set(targetPage, existingText);
        setPageTextMap((prev) => (prev[targetPage] === existingText ? prev : { ...prev, [targetPage]: existingText }));
        setReaderLoadingPage(null);
        scheduleRollingPrefetch();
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
        scheduleRollingPrefetch();
        return;
      }

      // 3. Scanned PDF page -> render validated preview JPEG offscreen, then stream Vision OCR into native platform typography!
      setIsScannedNotice(true);
      const jpeg = await renderPageToSafeJpeg(targetPage);
      if (cancelled) return;
      if (isValidPageImageDataUrl(jpeg)) {
        setPageImagePreviewMap((prev) => ({ ...prev, [targetPage]: jpeg }));
      } else {
        // Still attempt server disk-cache lookup (server now checks disk cache before requiring image!)
        const cacheProbe = await runStreamingOcrForPage(targetPage, '', { signal: controller.signal });
        if (cancelled) return;
        if (cacheProbe.text && cacheProbe.text.trim().length >= 4) {
          const clean = cacheProbe.text.trim();
          pageTextCacheRef.current.set(targetPage, clean);
          writeCachedPageText(book.id, targetPage, clean);
          setPageTextMap((prev) => ({ ...prev, [targetPage]: clean }));
          setReaderLoadingPage(null);
          scheduleRollingPrefetch();
          return;
        }
        setReaderLoadingPage(null);
        setReaderPageError(
          localeRef.current === 'en'
            ? 'Unable to capture this page image right now. Tap Retry or switch to Original PDF.'
            : localeRef.current === 'ar'
              ? 'تعذر التقاط صورة هذه الصفحة حالياً. أعد المحاولة أو اعرض الصفحة الأصلية.'
              : '本页图像读取未完成，请点「重新转文字」或切换到顶部「原版」查看。'
        );
        return;
      }

      const ocrResult = await runStreamingOcrForPage(targetPage, jpeg, {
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
        scheduleRollingPrefetch();
      } else {
        // Offline / server-OCR fallback via local tesseract.js directly on the page image
        try {
          const clientOcr = await runClientOcrFallback(
            jpeg,
            book.language || (rtl ? 'ar' : undefined),
            { signal: controller.signal },
          );
          if (cancelled) return;
          if (clientOcr.words.length > 0) {
            ocrWordBoxMapRef.current.set(targetPage, clientOcr.words);
          }
          if (clientOcr.text && clientOcr.text.trim().length >= 4) {
            const clean = clientOcr.text.trim();
            pageTextCacheRef.current.set(targetPage, clean);
            writeCachedPageText(book.id, targetPage, clean);
            setPageTextMap((prev) => ({ ...prev, [targetPage]: clean }));
            setReaderStreamingText('');
            setReaderLoadingPage(null);
            scheduleRollingPrefetch();
            return;
          }
        } catch {
          if (cancelled) return;
        }
        setReaderLoadingPage(null);
        setReaderStreamingText('');
        setReaderPageError(
          ocrResult.error ||
            (localeRef.current === 'en'
              ? 'This page appears to be an image or cover page.'
              : localeRef.current === 'ar'
                ? 'يبدو أن هذه الصفحة صورة أو غلاف.'
                : '本页可能为封面或插图页，已为你显示原页图像。')
        );
      }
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

  const spreadBasePage = useMemo(() => {
    if (!isSpreadActive) return currentPage;
    return currentPage % 2 === 1 ? currentPage : Math.max(1, currentPage - 1);
  }, [currentPage, isSpreadActive]);

  const capturePdfCurlPayload = useCallback((): {
    spread: boolean;
    snapshotCanvas: HTMLCanvasElement | null;
    snapshotNode: HTMLElement | null;
    snapshotImages?: (string | undefined)[];
  } => {
    const ts = PDF_THEME_TOKENS[theme];
    if (displayMode === 'reader') {
      const article = containerRef.current?.querySelector('article');
      return {
        spread: false,
        snapshotCanvas: captureStageSnapshotCanvas(containerRef.current, ts.bg),
        snapshotNode: article ? (article.cloneNode(true) as HTMLElement) : null,
      };
    }
    const grabCanvasImg = (pg: number): string | undefined => {
      const c = pageCanvasMapRef.current.get(pg);
      if (c && c.width >= 32 && c.height >= 32) {
        try {
          const url = c.toDataURL('image/jpeg', 0.72);
          if (url && url.length > 200) return url;
        } catch {}
      }
      return pageImagePreviewMap[pg];
    };
    const nightFilter = theme === 'night' ? 'invert(0.88) hue-rotate(180deg) contrast(0.94)' : undefined;
    if (isSpreadActive) {
      const p1 = spreadBasePage;
      const p2 = p1 + 1 <= numPages ? p1 + 1 : undefined;
      const canvases = [pageCanvasMapRef.current.get(p1), p2 ? pageCanvasMapRef.current.get(p2) : undefined].filter(
        Boolean,
      ) as HTMLCanvasElement[];
      return {
        spread: true,
        snapshotCanvas: captureStageSnapshotCanvas(containerRef.current, ts.bg, {
          canvases,
          canvasFilter: nightFilter,
        }),
        snapshotNode: null,
        snapshotImages: [grabCanvasImg(p1), p2 ? grabCanvasImg(p2) : undefined],
      };
    }
    const singleCanvas = pageCanvasMapRef.current.get(currentPage);
    return {
      spread: false,
      snapshotCanvas: captureStageSnapshotCanvas(containerRef.current, ts.bg, {
        canvases: singleCanvas ? [singleCanvas] : [],
        canvasFilter: nightFilter,
      }),
      snapshotNode: null,
      snapshotImages: [grabCanvasImg(currentPage)],
    };
  }, [currentPage, displayMode, isSpreadActive, numPages, pageImagePreviewMap, spreadBasePage, theme]);

  const goToPage = useCallback(
    (p: number, cornerRelY = 0.84) => {
      if (numPages <= 0) return;
      const clamped = Math.min(numPages, Math.max(1, Math.floor(p)));
      const step = Math.abs(clamped - currentPage);
      const isStepTurn = step === 1 || (isSpreadActive && step <= 2);
      setChromeVisible(false);
      setShowReaderSettings(false);
      if (
        clamped !== currentPage &&
        isStepTurn &&
        !(displayMode === 'original' && viewMode === 'scroll')
      ) {
        const ts = PDF_THEME_TOKENS[theme];
        const snap = capturePdfCurlPayload();
        triggerFlip({
          dir: clamped > currentPage ? 'next' : 'prev',
          rtl,
          spread: snap.spread,
          paper: ts.bg,
          paperBack: ts.surface,
          cornerRelY: Math.min(0.9, Math.max(0.1, cornerRelY)),
          snapshotCanvas: snap.snapshotCanvas,
          snapshotNode: snap.snapshotNode,
          snapshotPadX: 28,
          snapshotPadY: 20,
          snapshotImages: snap.snapshotImages,
        });
      }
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
    [capturePdfCurlPayload, currentPage, displayMode, isSpreadActive, numPages, rtl, theme, triggerFlip, viewMode]
  );

  // Keyboard navigation (RTL-aware, spread-step-aware)
  useEffect(() => {
    const pageStep = isSpreadActive ? 2 : 1;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        if (tappedWord) setTappedWord(null);
        else if (showSearch) setShowSearch(false);
        else if (showToc) setShowToc(false);
        else if (showReaderSettings) setShowReaderSettings(false);
        else if (selectedSnippet) setSelectedSnippet(null);
        else if (chromeVisible) setChromeVisible(false);
      } else if (e.key === 'ArrowRight') {
        goToPage(rtl ? currentPage - pageStep : currentPage + pageStep);
      } else if (e.key === 'ArrowLeft') {
        goToPage(rtl ? currentPage + pageStep : currentPage - pageStep);
      } else if (
        (displayMode === 'reader' || viewMode !== 'scroll') &&
        (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey))
      ) {
        e.preventDefault();
        goToPage(currentPage + pageStep);
      } else if (
        (displayMode === 'reader' || viewMode !== 'scroll') &&
        (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey))
      ) {
        e.preventDefault();
        goToPage(currentPage - pageStep);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chromeVisible, currentPage, displayMode, goToPage, isSpreadActive, rtl, selectedSnippet, showReaderSettings, showSearch, showToc, tappedWord, viewMode]);

  // In-PDF full-text search (includes embedded PDF text + locally cached OCR pages)
  const runPdfSearch = useCallback(async () => {
    if ((!workerDocId && !pdfDoc) || !searchQuery.trim()) {
      setSearchHits([]);
      return;
    }
    setSearching(true);
    try {
      const q = searchQuery.trim().toLowerCase();
      const hits: PdfSearchHit[] = [];
      const hitPages = new Set<number>();
      if (workerDocId) {
        const res = await searchPdfDocInWorker(workerDocId, searchQuery, 180);
        for (const h of res.hits) {
          hits.push(h);
          hitPages.add(h.pageNumber);
        }
      }
      const maxScan = Math.min(numPages, 180);
      for (let p = 1; p <= maxScan && hits.length < 40; p += 1) {
        if (hitPages.has(p)) continue;
        let txt = pageTextCacheRef.current.get(p) ?? readCachedPageText(book.id, p);
        if (txt === undefined && !workerDocId && pdfDoc) {
          try {
            const pg = await pdfDoc.getPage(p);
            const tc = await pg.getTextContent();
            txt = tc.items.map((it: any) => (typeof it?.str === 'string' ? it.str : '')).join(' ').replace(/\s+/g, ' ');
            pageTextCacheRef.current.set(p, txt);
          } catch {
            txt = '';
          }
        }
        if (!txt) continue;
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
      hits.sort((a, b) => a.pageNumber - b.pageNumber);
      setSearchHits(hits);
    } finally {
      setSearching(false);
    }
  }, [book.id, numPages, pdfDoc, searchQuery, workerDocId]);

  const tStyle = PDF_THEME_TOKENS[theme];
  const visibleScrollPages = useMemo(() => {
    if (viewMode === 'scroll') {
      return Array.from({ length: numPages }, (_, i) => i + 1);
    }
    if (isSpreadActive) {
      const p1 = spreadBasePage;
      const p2 = p1 + 1 <= numPages ? p1 + 1 : null;
      const list = p2 ? [p1, p2] : [p1];
      return rtl ? [...list].reverse() : list;
    }
    return [currentPage];
  }, [currentPage, isSpreadActive, numPages, rtl, spreadBasePage, viewMode]);

  const controlsActive = chromeVisible || showToc || showSearch || showReaderSettings;
  const glassSurfaceBg = theme === 'night' ? 'rgba(30,29,26,0.74)' : 'rgba(252,249,242,0.76)';
  const glassBorder = theme === 'night' ? 'rgba(255,255,255,0.12)' : 'rgba(33,28,22,0.10)';
  const remainingPdfPages = Math.max(0, numPages - (isSpreadActive && spreadBasePage + 1 <= numPages ? spreadBasePage + 1 : currentPage));
  const pdfProgressPct = numPages > 0 ? Math.min(100, Math.max(2, Math.round((currentPage / numPages) * 100))) : 0;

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

  // 本页高频词单次批量后台预热（2026-12-04 查词四轮）：
  // 支持阿语 + 英语双语！把原先 8 次串行请求合并为 1 次 `/api/library/ai/lookup-batch`
  // 批量预热（最多 12 个实词，跳过常见虚词/停用词与已缓存词），结果直接落入内存 + localStorage；
  // 用户点开任意预热词 0ms 秒出词卡，并在后台静默补全本句语境义。
  const prefetchedPagesRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (displayMode !== 'reader' || !activeReaderText || activeReaderText.length < 24) return;
    // 仍在流式识别时等待全文就绪后再预热，避免半截词
    if (readerLoadingPage === currentPage && !pageTextMap[currentPage]) return;
    const pageKey = `${book.id}:${currentPage}`;
    if (prefetchedPagesRef.current.has(pageKey)) return;
    prefetchedPagesRef.current.add(pageKey);

    const EN_STOP_WORDS = new Set([
      'that', 'this', 'with', 'from', 'they', 'have', 'were', 'been', 'will', 'would',
      'there', 'their', 'about', 'which', 'when', 'what', 'where', 'your', 'more', 'also',
      'some', 'into', 'than', 'then', 'them', 'these', 'those', 'only', 'very', 'just',
      'like', 'over', 'such', 'most', 'many', 'much', 'even', 'made', 'make', 'could',
      'should', 'after', 'before', 'other', 'first', 'through', 'because', 'between',
    ]);
    const AR_STOP_WORDS = new Set([
      'من', 'في', 'على', 'إلى', 'الى', 'عن', 'مع', 'هذا', 'هذه', 'ذلك', 'تلك', 'الذي',
      'التي', 'الذين', 'كان', 'كانت', 'يكون', 'ليس', 'كما', 'بين', 'عند', 'بعد', 'قبل',
      'حتى', 'وقد', 'فإن', 'فان', 'لأن', 'لان', 'وهو', 'وهي', 'وهم', 'على', 'منه', 'منها',
    ]);

    const freq = new Map<string, number>();
    for (const tok of tokenizeInteractiveWords(activeReaderText)) {
      if (!tok.isWord) continue;
      const w = cleanTappedWord(tok.text);
      if (!w) continue;
      if (/[\u0600-\u06FF]/.test(w)) {
        const bare = w.replace(/[\u064B-\u065F\u0670\u0640]/g, '');
        if (bare.length < 3 || AR_STOP_WORDS.has(bare)) continue;
        freq.set(w, (freq.get(w) || 0) + 1);
      } else if (/^[a-zA-Z][a-zA-Z'-]{3,}$/.test(w)) {
        const lower = w.toLowerCase();
        if (EN_STOP_WORDS.has(lower)) continue;
        freq.set(lower, (freq.get(lower) || 0) + 1);
      }
    }

    const topWords = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([w]) => w);
    if (topWords.length === 0) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void prefetchWordsBatch(topWords, {
        bookTitle: book.title,
        lang: locale,
        signal: controller.signal,
      });
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeReaderText, book.id, book.title, currentPage, displayMode, locale, pageTextMap, readerLoadingPage]);

  const openAiForCurrentPage = async (action: ReadingAiAction = 'explain') => {
    const pageTxt =
      selectedSnippet?.text ||
      (pageTextMap[currentPage] || pageTextCacheRef.current.get(currentPage) || '').slice(0, 2400);
    const pageImageBase64 = !pageTxt ? activePagePreview || (await renderPageToSafeJpeg(currentPage)) : undefined;
    onOpenAiWithSelection(pageTxt || book.title, currentPage, {
      action,
      contextPassage: pageTxt || undefined,
      pageImageBase64,
    });
  };

  return (
    <div
      dir={uiRtl ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[200] w-full flex flex-col overflow-hidden select-none transition-colors duration-200"
      style={{ backgroundColor: tStyle.bg, color: tStyle.ink }}
    >
      {/* Crisp Apple-Books Top Controls (zero top-bar blur, solid matched background) */}
      <header
        className={`fixed top-0 inset-x-0 z-40 pointer-events-none pt-[max(12px,var(--one-safe-top))] px-3.5 sm:px-6 flex items-center justify-between gap-2 transition-all duration-300 ${
          controlsActive ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-2'
        }`}
      >
        <div className="pointer-events-auto flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="w-11 h-11 rounded-full flex items-center justify-center border shadow-[0_6px_18px_rgba(0,0,0,0.09)] transition-transform active:scale-95"
            style={{ backgroundColor: tStyle.bg, borderColor: tStyle.border }}
            aria-label="Back"
          >
            <ArrowLeft className={`w-4 h-4 ${uiRtl ? 'rotate-180' : ''}`} />
          </button>

          <div
            className="h-11 rounded-full px-1.5 border shadow-[0_6px_18px_rgba(0,0,0,0.09)] flex items-center gap-0.5"
            style={{ backgroundColor: tStyle.bg, borderColor: tStyle.border }}
          >
            {/* Mode Toggle: Text / Original PDF */}
            <button
              type="button"
              onClick={() => setDisplayMode('reader')}
              className={`inline-flex items-center gap-1 px-3 h-8 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                displayMode === 'reader' ? 'bg-[#9B5B2E] text-white' : 'opacity-75 hover:opacity-100'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{locale === 'en' ? 'Text' : locale === 'ar' ? 'نص' : '文字'}</span>
            </button>
            <button
              type="button"
              onClick={() => setDisplayMode('original')}
              className={`inline-flex items-center gap-1 px-3 h-8 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                displayMode === 'original' ? 'bg-[#9B5B2E] text-white' : 'opacity-75 hover:opacity-100'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>{locale === 'en' ? 'PDF' : locale === 'ar' ? 'أصلي' : '原版'}</span>
            </button>

            {displayMode === 'original' && (
              <>
                <div className="w-px h-4 bg-current/12 mx-0.5" />
                <button
                  type="button"
                  onClick={() => setViewMode((m) => (m === 'single' ? 'spread' : m === 'spread' ? 'scroll' : 'single'))}
                  title={
                    viewMode === 'single'
                      ? '单页 · 点击切换双页'
                      : viewMode === 'spread'
                        ? '双页 · 点击切换滚动'
                        : '滚动 · 点击切换单页'
                  }
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                    viewMode === 'spread' ? 'bg-[#9B5B2E]/18 text-[#9B5B2E]' : 'hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  {viewMode === 'spread' ? (
                    <Columns2 className="w-4 h-4" />
                  ) : viewMode === 'scroll' ? (
                    <Rows3 className="w-4 h-4" />
                  ) : (
                    <Square className="w-4 h-4" />
                  )}
                </button>
              </>
            )}

            {outline.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setShowToc((v) => !v);
                  setShowSearch(false);
                }}
                aria-label="Contents"
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                  showToc ? 'bg-[#9B5B2E]/18 text-[#9B5B2E]' : 'hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <ListTree className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setShowSearch((v) => !v);
                setShowToc(false);
              }}
              aria-label="Search PDF"
              className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                showSearch ? 'bg-[#9B5B2E]/18 text-[#9B5B2E]' : 'hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              <Search className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="hidden md:flex items-center justify-center min-w-0 px-3">
          <span
            className="text-[12.5px] font-medium truncate max-w-[32vw] px-3.5 py-1.5 rounded-full border"
            style={{ color: tStyle.muted, backgroundColor: tStyle.bg, borderColor: tStyle.border }}
          >
            {book.title}
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setReadAloudOpen((v) => !v)}
            aria-label={locale === 'en' ? 'Read page aloud' : '朗读本页'}
            className={`w-11 h-11 rounded-full flex items-center justify-center border shadow-[0_6px_18px_rgba(0,0,0,0.09)] transition-transform active:scale-95 ${
              readAloudOpen ? 'text-[#9B5B2E] border-[#9B5B2E]' : ''
            }`}
            style={{ backgroundColor: tStyle.bg, borderColor: readAloudOpen ? '#9B5B2E' : tStyle.border }}
          >
            <Volume2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => void openAiForCurrentPage('explain')}
            aria-label="Reading Companion"
            className="w-11 h-11 rounded-full flex items-center justify-center border shadow-[0_6px_18px_rgba(0,0,0,0.09)] text-[#9B5B2E] dark:text-[#D8A878] transition-transform active:scale-95"
            style={{ backgroundColor: tStyle.bg, borderColor: tStyle.border }}
          >
            <BookOpen className="w-4 h-4" />
          </button>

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
              className={`w-11 h-11 rounded-full flex items-center justify-center border shadow-[0_6px_18px_rgba(0,0,0,0.09)] transition-transform active:scale-95 ${
                isBookmarked ? 'text-[#C23B2B]' : ''
              }`}
              style={{ backgroundColor: tStyle.bg, borderColor: tStyle.border }}
            >
              <Bookmark className={`w-4 h-4 ${isBookmarked ? 'fill-current' : ''}`} />
            </button>
          )}
        </div>
      </header>

      {/* Typography, Layout & Appearance Popover (anchored near bottom-right glass button) */}
      {showReaderSettings && (
        <div
          className={`fixed bottom-18 ${uiRtl ? 'left-4 sm:left-6' : 'right-4 sm:right-6'} z-[130] w-[min(340px,92vw)] max-h-[75dvh] overflow-y-auto rounded-[24px] border p-4 shadow-[0_24px_60px_rgba(0,0,0,0.22)] backdrop-blur-2xl`}
          style={{
            backgroundColor: glassSurfaceBg,
            borderColor: glassBorder,
            color: tStyle.ink,
          }}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[13px] font-medium">
              {locale === 'en' ? 'Font & appearance' : locale === 'ar' ? 'الخط والمظهر' : '阅读外观与排版'}
            </span>
            <button
              type="button"
              onClick={() => setShowReaderSettings(false)}
              aria-label="Close"
              className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {displayMode === 'original' && (
            <div className="space-y-2 pb-3 mb-2 border-b" style={{ borderColor: glassBorder }}>
              <div className="flex items-center justify-between text-[12.5px]">
                <span className="opacity-70">{locale === 'en' ? 'PDF View' : locale === 'ar' ? 'عرض PDF' : '原版排版'}</span>
                <div className="flex rounded-full border overflow-hidden" style={{ borderColor: glassBorder }}>
                  {(
                    [
                      { id: 'single', zh: '单页', en: 'Single', ar: 'صفحة' },
                      { id: 'spread', zh: '双页', en: 'Spread', ar: 'مزدوج' },
                      { id: 'scroll', zh: '滚动', en: 'Scroll', ar: 'تمرير' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setViewMode(m.id)}
                      className={`px-2.5 py-1 text-[11.5px] ${viewMode === m.id ? 'bg-[#9B5B2E] text-white' : ''}`}
                    >
                      {locale === 'en' ? m.en : locale === 'ar' ? m.ar : m.zh}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between text-[12.5px]">
                <span className="opacity-70">{locale === 'en' ? 'Scale' : locale === 'ar' ? 'التكبير' : '缩放与适配'}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setFitMode('manual');
                      setZoom((z) => Math.max(0.45, Number((z - 0.15).toFixed(2))));
                    }}
                    className="w-7 h-7 rounded-full border flex items-center justify-center"
                    style={{ borderColor: glassBorder }}
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setFitMode((m) => (m === 'width' ? 'page' : 'width'))}
                    className="px-2.5 h-7 rounded-full border text-[11px] flex items-center gap-1"
                    style={{ borderColor: glassBorder }}
                  >
                    <Maximize2 className="w-3 h-3" />
                    {fitMode === 'width' ? '整页' : '适宽'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFitMode('manual');
                      setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))));
                    }}
                    className="w-7 h-7 rounded-full border flex items-center justify-center"
                    style={{ borderColor: glassBorder }}
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between py-2">
            <span className="text-[13px]">{locale === 'en' ? 'Font size' : locale === 'ar' ? 'حجم الخط' : '字号'}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setReaderFontSize((s) => Math.max(15, s - 1))}
                className="w-8 h-8 rounded-full border flex items-center justify-center"
                style={{ borderColor: glassBorder }}
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="text-[12px] tabular-nums w-6 text-center">{readerFontSize}</span>
              <button
                type="button"
                onClick={() => setReaderFontSize((s) => Math.min(30, s + 1))}
                className="w-8 h-8 rounded-full border flex items-center justify-center"
                style={{ borderColor: glassBorder }}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between py-2">
            <span className="text-[13px]">{locale === 'en' ? 'Theme' : locale === 'ar' ? 'المظهر' : '底色'}</span>
            <div className="flex rounded-full border overflow-hidden" style={{ borderColor: glassBorder }}>
              {(
                [
                  { id: 'paper', zh: '纸', en: 'Paper', ar: 'ورقي' },
                  { id: 'day', zh: '日', en: 'Day', ar: 'نهاري' },
                  { id: 'night', zh: '夜', en: 'Night', ar: 'ليلي' },
                ] as Array<{ id: PdfThemeMode; zh: string; en: string; ar: string }>
              ).map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setTheme(o.id)}
                  className="px-3 py-1 text-[12px]"
                  style={theme === o.id ? { backgroundColor: '#9B5B2E', color: '#fff' } : undefined}
                >
                  {locale === 'en' ? o.en : locale === 'ar' ? o.ar : o.zh}
                </button>
              ))}
            </div>
          </div>

          {(
            [
              { key: 'zh', label: locale === 'en' ? 'Chinese' : locale === 'ar' ? 'الصينية' : '汉语' },
              { key: 'ar', label: locale === 'en' ? 'Arabic' : locale === 'ar' ? 'العربية' : '阿拉伯语' },
              { key: 'en', label: locale === 'en' ? 'English' : locale === 'ar' ? 'الإنجليزية' : '英语' },
              { key: 'system', label: locale === 'en' ? 'System' : locale === 'ar' ? 'النظام' : '系统' },
            ] as const
          ).map((group) => (
            <div key={group.key} className="py-2 border-t" style={{ borderColor: glassBorder }}>
              <div className="text-[12px] opacity-60 mb-2">{group.label}</div>
              <div className="flex flex-wrap gap-1.5">
                {READER_FONT_FAMILIES.filter((f) => f.script === group.key).map((f) => {
                  const active = readerFontFamilyId === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => changeReaderFont(f.id)}
                      className="px-3 py-1.5 rounded-full border text-[12.5px]"
                      style={{
                        fontFamily: f.css,
                        borderColor: active ? '#9B5B2E' : glassBorder,
                        backgroundColor: active ? 'rgba(155,91,46,0.14)' : undefined,
                        color: active ? '#9B5B2E' : undefined,
                      }}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Main Content Area (100% Full-Canvas Protagonist) */}
      <div className="relative flex-1 flex overflow-hidden">
        {/* Frosted Translucent Floating TOC / Search Popover */}
        {(showToc || showSearch) && (
          <aside
            className={`fixed top-[max(60px,calc(var(--one-safe-top)+52px))] bottom-[max(4rem,calc(var(--one-safe-bottom)+3.5rem))] ${
              uiRtl ? 'right-3.5 sm:right-6' : 'left-3.5 sm:left-6'
            } w-80 max-w-[88vw] rounded-[24px] border backdrop-blur-2xl shadow-[0_24px_60px_rgba(0,0,0,0.18)] flex flex-col z-[125] overflow-hidden`}
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder, color: tStyle.ink }}
          >
            <div className="px-4 py-3 border-b flex items-center justify-between" style={{ borderColor: glassBorder }}>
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
                className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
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
                    className="flex-1 px-3 py-1.5 rounded-full text-[13px] bg-black/5 dark:bg-white/10 outline-none"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-full text-[12px] font-medium bg-[#1E1D1B] text-white dark:bg-[#EAE6DF] dark:text-[#181715]"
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
                      className="w-full text-start p-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 text-[12.5px]"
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
              <div className="flex-1 overflow-y-auto p-2.5 space-y-0.5">
                {outline.map((node, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      goToPage(node.pageNumber);
                      setShowToc(false);
                    }}
                    className="w-full text-start px-3 py-2 rounded-xl text-[13px] hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-between gap-2"
                  >
                    <span className="truncate">{node.title}</span>
                    <span className="text-[11px] opacity-50 shrink-0 tabular-nums">{node.pageNumber}</span>
                  </button>
                ))}
              </div>
            )}
          </aside>
        )}

        {/* Primary Full-Screen Reading Stage */}
        <div className="relative flex-1 flex flex-col min-h-0">
        <div
          ref={containerRef}
          onPointerDown={(e) => {
            if (e.button !== 0 || (displayMode === 'original' && viewMode === 'scroll')) return;
            const rect = containerRef.current?.getBoundingClientRect();
            if (!rect) return;
            const relX = (e.clientX - rect.left) / rect.width;
            const pageStep = isSpreadActive ? 2 : 1;
            const canGoNext = currentPage + pageStep <= numPages || (isSpreadActive && spreadBasePage + 2 <= numPages);
            const canGoPrev = currentPage > 1;
            const now = performance.now();
            if (relX > 0.78) {
              const dir: 'next' | 'prev' = rtl ? 'prev' : 'next';
              if ((dir === 'next' && !canGoNext) || (dir === 'prev' && !canGoPrev)) return;
              dragFlipRef.current = {
                dir,
                startX: e.clientX,
                startY: e.clientY,
                lastX: e.clientX,
                lastTime: now,
                vx: 0,
                pointerId: e.pointerId,
                activated: false,
                prevPage: currentPage,
                lastProgress: 0,
              };
            } else if (relX < 0.22) {
              const dir: 'next' | 'prev' = rtl ? 'next' : 'prev';
              if ((dir === 'next' && !canGoNext) || (dir === 'prev' && !canGoPrev)) return;
              dragFlipRef.current = {
                dir,
                startX: e.clientX,
                startY: e.clientY,
                lastX: e.clientX,
                lastTime: now,
                vx: 0,
                pointerId: e.pointerId,
                activated: false,
                prevPage: currentPage,
                lastProgress: 0,
              };
            }
          }}
          onPointerMove={(e) => {
            const st = dragFlipRef.current;
            if (!st || e.pointerId !== st.pointerId) return;
            const rect = containerRef.current?.getBoundingClientRect();
            if (!rect) return;
            const now = performance.now();
            const dt = Math.max(1, now - st.lastTime);
            const instantVx = (e.clientX - st.lastX) / dt;
            st.vx = st.vx * 0.45 + instantVx * 0.55;
            st.lastX = e.clientX;
            st.lastTime = now;
            const dx = e.clientX - st.startX;
            const dy = e.clientY - st.startY;
            const rawDist = Math.abs(dx);
            const relY = Math.min(0.92, Math.max(0.08, (e.clientY - rect.top) / Math.max(1, rect.height)));
            if (!st.activated) {
              if (rawDist < 12 || rawDist < Math.abs(dy) * 1.1) return;
              const snap = capturePdfCurlPayload();
              st.activated = true;
              suppressNextClickRef.current = true;
              setChromeVisible(false);
              setShowReaderSettings(false);
              setTappedWord(null);
              const step = isSpreadActive ? 2 : 1;
              const nextTarget =
                st.dir === 'next'
                  ? Math.min(numPages, st.prevPage + step)
                  : Math.max(1, st.prevPage - step);
              setCurrentPage(nextTarget);
              beginInteractive(
                {
                  dir: st.dir,
                  rtl,
                  spread: snap.spread,
                  paper: tStyle.bg,
                  paperBack: tStyle.surface,
                  cornerRelY: relY,
                  snapshotCanvas: snap.snapshotCanvas,
                  snapshotNode: snap.snapshotNode,
                  snapshotPadX: 28,
                  snapshotPadY: 20,
                  snapshotImages: snap.snapshotImages,
                },
                0.04,
                relY,
              );
            }
            const span = Math.max(200, rect.width * (isSpreadActive ? 0.55 : 0.68));
            const progress = Math.min(0.98, Math.max(0.02, rawDist / span));
            st.lastProgress = progress;
            updateInteractive(progress, relY);
          }}
          onPointerUp={(e) => {
            const st = dragFlipRef.current;
            if (!st || e.pointerId !== st.pointerId) return;
            dragFlipRef.current = null;
            if (!st.activated) return;
            const rectW = containerRef.current?.clientWidth || window.innerWidth || 400;
            const span = Math.max(200, rectW * (isSpreadActive ? 0.55 : 0.68));
            const expectedSign = st.dir === 'next' ? (rtl ? 1 : -1) : (rtl ? -1 : 1);
            const directionalSpeed = st.vx * expectedSign;
            const flickProgressVel = Math.max(0, (directionalSpeed * 1000) / span);
            const complete = st.lastProgress >= 0.22 || (directionalSpeed >= 0.28 && st.lastProgress >= 0.05);
            settleInteractive(
              complete,
              (ok) => {
                if (!ok) setCurrentPage(st.prevPage);
              },
              flickProgressVel,
            );
          }}
          onPointerCancel={() => {
            const st = dragFlipRef.current;
            if (!st) return;
            dragFlipRef.current = null;
            if (!st.activated) return;
            settleInteractive(false, () => setCurrentPage(st.prevPage));
          }}
          onClick={(e) => {
            if (suppressNextClickRef.current) {
              suppressNextClickRef.current = false;
              return;
            }
            const sel = window.getSelection?.()?.toString()?.trim();
            if (sel) return;
            if (showReaderSettings) {
              setShowReaderSettings(false);
              return;
            }
            if (showToc || showSearch) {
              setShowToc(false);
              setShowSearch(false);
              return;
            }
            if (tappedWord) {
              setTappedWord(null);
              return;
            }
            const rect = containerRef.current?.getBoundingClientRect();
            const isPagedPdf = displayMode === 'reader' || viewMode !== 'scroll';
            if (rect && isPagedPdf) {
              const relX = (e.clientX - rect.left) / rect.width;
              const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
              const pageStep = isSpreadActive ? 2 : 1;
              if (relX < 0.14) {
                goToPage(rtl ? currentPage + pageStep : currentPage - pageStep, relY);
                return;
              }
              if (relX > 0.86) {
                goToPage(rtl ? currentPage - pageStep : currentPage + pageStep, relY);
                return;
              }
            }
            // Tap screen center -> toggle floating Apple-Books controls
            setChromeVisible((v) => !v);
          }}
          onTouchStart={(e) => {
            if (e.touches.length === 1) {
              touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
            }
          }}
          onTouchEnd={(e) => {
            if (dragFlipRef.current?.activated) {
              touchStartRef.current = null;
              return;
            }
            if (
              (displayMode === 'reader' || viewMode !== 'scroll') &&
              touchStartRef.current !== null &&
              e.changedTouches.length === 1
            ) {
              const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
              const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
              touchStartRef.current = null;
              if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                const pageStep = isSpreadActive ? 2 : 1;
                const nextDelta = dx < 0 ? pageStep : -pageStep;
                goToPage(currentPage + (rtl ? -nextDelta : nextDelta));
              }
            }
          }}
          className={`flex-1 overflow-auto overscroll-contain ${
            displayMode === 'reader'
              ? 'px-6 sm:px-10 md:px-14 pt-[max(20px,calc(var(--one-safe-top)+12px))] pb-[max(44px,calc(var(--one-safe-bottom)+32px))]'
              : 'px-2 sm:px-6 pt-[max(14px,var(--one-safe-top))] pb-[max(40px,calc(var(--one-safe-bottom)+28px))]'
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
            <div className="min-h-full w-full flex flex-col max-w-4xl mx-auto">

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
                    fontFamily:
                      effectiveFontCss ||
                      (activeTextIsArabic
                        ? '"Amiri", "Noto Naskh Arabic", "Scheherazade New", Georgia, serif'
                        : '"Noto Serif SC", "Songti SC", "New York", Georgia, serif'),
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
                      <BookOpen className="w-3.5 h-3.5" />
                      {locale === 'en' ? 'Explain Page' : locale === 'ar' ? 'شرح الصفحة' : '精讲本页'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : workerDocId || pdfDoc ? (
            /* ===== MODE B: AUTHENTIC ORIGINAL PDF CANVAS (Single, 2-Page Spread, or Scroll) ===== */
            <div
              className={`min-h-full w-full flex ${
                isSpreadActive
                  ? 'flex-row items-center justify-center gap-3 sm:gap-5'
                  : viewMode === 'single'
                    ? 'flex-col items-center justify-center'
                    : 'flex-col items-center pb-12'
              }`}
            >
              {visibleScrollPages.map((pg) => {
                const inWindow = viewMode !== 'scroll' || Math.abs(pg - currentPage) <= 2;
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
                      bitmapCache={bitmapCacheRef.current}
                      pageTextCache={pageTextCacheRef.current}
                      pageCanvasMap={pageCanvasMapRef.current}
                      ocrWordBoxMap={ocrWordBoxMapRef.current}
                      bookLanguage={book.language || (rtl ? 'ar' : undefined)}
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
              <BookOpen className="w-3.5 h-3.5" />
              {locale === 'en' ? 'Deep Explain' : locale === 'ar' ? 'شرح مفصّل' : '深度精讲'}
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
        {flip && <PaperFlipOverlay flip={flip} metricsRef={flipMetricsRef} onDone={flipDone} />}
        </div>

      {/* Bottom-Right Translucent Circular Liquid-Glass Button (Aa / Layout / Theme) */}
      <button
        type="button"
        onClick={() => setShowReaderSettings((v) => !v)}
        aria-label={locale === 'en' ? 'Font & appearance' : locale === 'ar' ? 'الخط والمظهر' : '阅读外观与排版'}
        className={`fixed bottom-[max(18px,calc(var(--one-safe-bottom)+10px))] ${
          uiRtl ? 'left-4 sm:left-6' : 'right-4 sm:right-6'
        } z-40 w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-2xl border shadow-[0_8px_24px_rgba(0,0,0,0.12)] transition-all duration-300 cursor-pointer active:scale-95 ${
          controlsActive ? 'opacity-100 scale-100' : 'opacity-0 scale-90 pointer-events-none'
        } ${showReaderSettings ? 'ring-2 ring-[#9B5B2E]/60 text-[#9B5B2E]' : ''}`}
        style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
      >
        <Type className="w-4 h-4" />
      </button>

      {/* Minimal Apple Books Bottom Progress: centered remaining pages + page counter + ultra-thin hairline */}
      {numPages > 0 && (
        <div className="fixed bottom-0 inset-x-0 z-30 pointer-events-none">
          {/* Expanded floating circular scrubber bar when controls are visible */}
          <div
            className={`max-w-md mx-auto mb-3 px-3 pointer-events-auto transition-all duration-300 ${
              controlsActive ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2 pointer-events-none'
            }`}
          >
            <div
              className="h-10 rounded-full px-2.5 backdrop-blur-2xl border shadow-[0_8px_24px_rgba(0,0,0,0.10)] flex items-center gap-2"
              style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
            >
              <button
                type="button"
                onClick={() => goToPage(rtl ? currentPage + (isSpreadActive ? 2 : 1) : currentPage - (isSpreadActive ? 2 : 1))}
                disabled={rtl ? currentPage >= numPages : currentPage <= 1}
                aria-label="Previous page"
                className="w-7 h-7 rounded-full flex items-center justify-center disabled:opacity-30 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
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
                className="flex items-center gap-1 text-[11.5px] shrink-0"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  className="w-9 px-1 py-0.5 rounded-full bg-black/5 dark:bg-white/10 text-center text-[11.5px] outline-none tabular-nums"
                />
                <span className="opacity-60 tabular-nums">/ {numPages}</span>
              </form>
              <button
                type="button"
                onClick={() => goToPage(rtl ? currentPage - (isSpreadActive ? 2 : 1) : currentPage + (isSpreadActive ? 2 : 1))}
                disabled={rtl ? currentPage <= 1 : currentPage >= numPages}
                aria-label="Next page"
                className="w-7 h-7 rounded-full flex items-center justify-center disabled:opacity-30 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            className="px-4 pb-[max(6px,var(--one-safe-bottom))] flex items-center justify-center gap-3 text-[11px] tracking-wide"
            style={{ color: tStyle.muted }}
          >
            <span className="opacity-85">
              {locale === 'en'
                ? remainingPdfPages === 0
                  ? 'Last page'
                  : `${remainingPdfPages} pages left`
                : locale === 'ar'
                  ? `متبقي ${remainingPdfPages} صفحة`
                  : remainingPdfPages === 0
                    ? '全书末页'
                    : `本书还剩 ${remainingPdfPages} 页`}
            </span>
            <span className="opacity-60 tabular-nums">
              {isSpreadActive && spreadBasePage + 1 <= numPages
                ? `${spreadBasePage}–${spreadBasePage + 1} / ${numPages}`
                : `${currentPage} / ${numPages}`}
            </span>
          </div>

          <div className="w-full h-[2px] bg-black/[0.06] dark:bg-white/[0.08]">
            <div
              className="h-full bg-[#9B5B2E]/75 transition-[width] duration-300"
              style={{ width: `${pdfProgressPct}%` }}
            />
          </div>
        </div>
      )}
      <LibraryReadAloudBar
        open={readAloudOpen}
        bookId={book.id}
        bookTitle={book.title}
        chunks={
          readAloudOpen
            ? splitTextForExpressiveSpeech(
                pageTextCacheRef.current.get(currentPage) ||
                  (ocrWordBoxMapRef.current.get(currentPage) || []).map((w) => w.text).join(' '),
              )
            : []
        }
        lang={book.language || locale}
        rate={ttsRate}
        onRateChange={setTtsRate}
        isDark={theme === 'night'}
        uiLocale={locale}
        pageKey={currentPage}
        emptyNotice={
          locale === 'en'
            ? 'No readable text layer on this scanned page yet. Switch to Native/OCR mode to recognize it first.'
            : '当前扫描页尚未提取文字，请先切换为阅读/OCR 模式识别后再朗读。'
        }
        onChunksFinished={() => {
          if (currentPage < numPages) {
            goToPage(currentPage + 1);
          } else {
            setReadAloudOpen(false);
          }
        }}
        onClose={() => setReadAloudOpen(false)}
      />
    </div>
  );
};
