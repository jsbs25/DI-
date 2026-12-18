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
  Highlighter,
  StickyNote,
  Trash2,
  PenLine,
  Eraser,
  Undo2,
  Redo2,
  Hand,
} from 'lucide-react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist/build/pdf.mjs';
import type { Book, BookAnnotation, BookInkStroke } from '../../../types/index.ts';

const PDF_UI_SANS_FONT =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', 'Microsoft YaHei', system-ui, sans-serif";
import type { ReadingAiAction } from '../../../../server/libraryReadingAi.ts';
import { containsArabic, normalizeArabicProse } from '../../../utils/arabicTextNormalize.ts';
import { isBookRtl, type LibraryLocale } from './libraryTypes.ts';
import { loadLocalBookBinary } from './libraryStorage.ts';
import { getVaultBookBlob, probeHttpRangeSupport, streamBookWithOpfs } from './opfsBookVault.ts';
import {
  canUseOffscreenPdfRender,
  closePdfDocInWorker,
  getPdfPageTextInWorker,
  openPdfDocInWorker,
  probeAndOutlinePdfInWorker,
  renderPdfPageInWorker,
  renderPdfPageJpegInWorker,
  renderPdfTileInWorker,
  searchPdfDocInWorker,
} from './pdfWorkerClient.ts';
import {
  cleanTappedWord,
  extractContextSentence,
  tokenizeInteractiveWords,
} from './wordTapUtils.ts';
import { InstantWordCard } from './InstantWordCard.tsx';
import { SentenceTranslatePopover } from './SentenceTranslatePopover.tsx';
import { captureStageSnapshotCanvas, PaperFlipOverlay, usePaperFlip, type ReaderChromeSnapshot } from './PaperFlip.tsx';
import {
  loadReaderPreferences,
  saveReaderPreferences,
  resolveFontCss,
  isArabicReaderFont,
  READER_FONT_FAMILIES,
  type ReaderFontFamilyId,
} from '../../../utils/readerPreferences.ts';
import { extractWordPrefetchCandidates, prefetchWordsBatch } from '../../../utils/wordLookup.ts';
import {
  getMemoryCachedPdfPage,
  hydrateBookCachedPages,
  loadCachedPdfPage,
  saveCachedPdfPage,
} from '../../../utils/pdfPageCacheDb.ts';
import { ReaderChrome } from './ReaderChrome.tsx';
import { PdfInkLayer, type PdfInkTool } from './PdfInkLayer.tsx';
import { replaceRestoredInkHistoryEntry, type InkHistoryEntry } from '../../../utils/libraryInkHistory.ts';

if (typeof window !== 'undefined' && !GlobalWorkerOptions.workerSrc) {
  GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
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
  initialTheme?: PdfThemeMode;
  initialPage?: number;
  hasTextFallback?: boolean;
  onSwitchToTextView?: () => void;
  onClose: () => void;
  onProgressChange?: (pageNumber: number, totalPages: number) => void;
  onOpenAiWithSelection: (selectedText: string, pageNumber: number, options?: PdfAiSelectionOptions) => void;
  onTogglePageBookmark?: (pageNumber: number, excerpt: string) => void;
  bookmarkedPages?: number[];
  annotations?: BookAnnotation[];
  onSaveHighlight?: (text: string, pageNumber: number) => void;
  onSaveInkStroke?: (stroke: BookInkStroke, pageNumber: number) => Promise<BookAnnotation | null>;
  onDeleteAnnotation?: (annotationId: string) => void | Promise<void>;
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
  onPageRendered?: (pageNumber: number) => void;
  onPageMeasured?: (w: number, h: number) => void;
  onTextSelected: (text: string, pageNumber: number) => void;
  onWordTapped: (word: string, contextSentence: string, pageNumber: number) => void;
  annotations: BookAnnotation[];
  inkEnabled: boolean;
  inkTool: PdfInkTool;
  inkColor: string;
  inkWidth: number;
  allowFingerInk: boolean;
  onInkCreate: (stroke: BookInkStroke, pageNumber: number) => void;
  onInkErase: (annotation: BookAnnotation) => void;
}

const PDF_THEME_TOKENS: Record<
  PdfThemeMode,
  { bg: string; surface: string; ink: string; muted: string; border: string; chrome: string }
> = {
  day: {
    bg: '#FCFBF9',
    surface: '#F6F4EF',
    ink: '#1D1D1F',
    muted: '#736E66',
    border: 'rgba(30,29,27,0.10)',
    chrome: 'bg-[#FCFBF9]/82 backdrop-blur-2xl border-[#E8E4DC]/80 text-[#1E1D1B]',
  },
  paper: {
    bg: '#FAF6EE',
    surface: '#F1EAD9',
    ink: '#2B2623',
    muted: '#756857',
    border: 'rgba(33,28,22,0.10)',
    chrome: 'bg-[#FAF6EE]/82 backdrop-blur-2xl border-[#E5DEC9]/80 text-[#211C16]',
  },
  night: {
    bg: '#080809',
    surface: '#141416',
    ink: '#E5E5EA',
    muted: '#9898A0',
    border: 'rgba(229,229,234,0.14)',
    chrome: 'bg-[#141416]/88 backdrop-blur-2xl border-white/10 text-[#E5E5EA]',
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
    onPageRendered,
    onPageMeasured,
    onTextSelected,
    onWordTapped,
    annotations,
    inkEnabled,
    inkTool,
    inkColor,
    inkWidth,
    allowFingerInk,
    onInkCreate,
    onInkErase,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [dimensions, setDimensions] = useState<{ w: number; h: number }>({
      w: Math.round(595 * scale),
      h: Math.round(842 * scale),
    });
    const [textSpans, setTextSpans] = useState<PdfTextSpan[]>([]);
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

          // Primary Path: Off-main-thread Web Worker + OffscreenCanvas -> ImageBitmap / 512px Tile Pyramid (Chromium/Firefox)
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

            // Use Multi-Resolution Tile Pyramid when zoomed high or high pixel area (> 950K px²)
            const useTiledPyramid = scale >= 1.35 || estW * estH > 950_000;
            if (useTiledPyramid && canvas) {
              const previewScale = Math.min(scale, 0.78);
              const previewRes = await renderPdfPageInWorker({
                docId: workerDocId,
                pageNumber,
                scale: previewScale,
                dpr: 1,
              });
              if (cancelled) {
                try { previewRes.bitmap.close(); } catch {}
                return;
              }
              const targetCssW = Math.max(1, Math.round((previewRes.w / previewScale) * scale));
              const targetCssH = Math.max(1, Math.round((previewRes.h / previewScale) * scale));
              const tileDpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
              const pixelW = Math.max(1, Math.floor(targetCssW * tileDpr));
              const pixelH = Math.max(1, Math.floor(targetCssH * tileDpr));
              setDimensions({ w: targetCssW, h: targetCssH });

              canvas.width = pixelW;
              canvas.height = pixelH;
              canvas.style.width = `${targetCssW}px`;
              canvas.style.height = `${targetCssH}px`;
              const ctx = canvas.getContext('2d', { alpha: false });
              if (ctx) {
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(previewRes.bitmap, 0, 0, pixelW, pixelH);
              }
              try { previewRes.bitmap.close(); } catch {}
              setRendered(true);
              onPageRendered?.(pageNumber);
              scheduleWorkerTextLayer(workerDocId);

              const TILE_SIZE = 512;
              const cols = Math.ceil(targetCssW / TILE_SIZE);
              const rows = Math.ceil(targetCssH / TILE_SIZE);
              const rect = canvas.getBoundingClientRect();
              const viewW = typeof window !== 'undefined' ? window.innerWidth : 1280;
              const viewH = typeof window !== 'undefined' ? window.innerHeight : 900;

              // Prioritize visible tiles first, then stream remaining perimeter tiles smoothly
              const tiles: Array<{ tx: number; ty: number; visible: boolean }> = [];
              for (let ty = 0; ty < rows; ty++) {
                for (let tx = 0; tx < cols; tx++) {
                  const tileScreenX = rect.left + tx * TILE_SIZE;
                  const tileScreenY = rect.top + ty * TILE_SIZE;
                  const visible =
                    rect.width === 0 ||
                    (tileScreenX + TILE_SIZE >= -120 &&
                      tileScreenX <= viewW + 120 &&
                      tileScreenY + TILE_SIZE >= -120 &&
                      tileScreenY <= viewH + 120);
                  tiles.push({ tx, ty, visible });
                }
              }
              tiles.sort((a, b) => Number(b.visible) - Number(a.visible));

              for (const t of tiles) {
                if (cancelled) return;
                const clipX = t.tx * TILE_SIZE;
                const clipY = t.ty * TILE_SIZE;
                const tileRes = await renderPdfTileInWorker({
                  docId: workerDocId,
                  pageNumber,
                  scale,
                  dpr: tileDpr,
                  clipX,
                  clipY,
                  clipW: TILE_SIZE,
                  clipH: TILE_SIZE,
                });
                if (cancelled) {
                  try { tileRes.bitmap.close(); } catch {}
                  return;
                }
                const liveCanvas = canvasRef.current;
                const liveCtx = liveCanvas?.getContext('2d', { alpha: false });
                if (liveCanvas && liveCtx) {
                  liveCtx.drawImage(
                    tileRes.bitmap,
                    Math.round(tileRes.clipX * tileRes.dpr),
                    Math.round(tileRes.clipY * tileRes.dpr)
                  );
                }
                try { tileRes.bitmap.close(); } catch {}
              }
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
        <PdfInkLayer
          pageNumber={pageNumber}
          enabled={inkEnabled}
          tool={inkTool}
          color={inkColor}
          width={inkWidth}
          allowFinger={allowFingerInk}
          annotations={annotations}
          onCreate={onInkCreate}
          onErase={onInkErase}
        />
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
  initialTheme = 'paper',
  initialPage = 1,
  hasTextFallback = false,
  onSwitchToTextView,
  onClose,
  onProgressChange,
  onOpenAiWithSelection,
  onTogglePageBookmark,
  bookmarkedPages = [],
  annotations = [],
  onSaveHighlight,
  onSaveInkStroke,
  onDeleteAnnotation,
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
  const preInkDisplayModeRef = useRef<PdfDisplayMode | null>(null);
  const [viewMode, setViewMode] = useState<'single' | 'spread' | 'scroll'>('single');
  const [fitMode, setFitMode] = useState<PdfFitMode>('auto');
  const [zoom, setZoom] = useState(1.0);
  const [theme, setTheme] = useState<PdfThemeMode>(initialTheme);
  const [isScannedNotice, setIsScannedNotice] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(false);
  const [inkMode, setInkMode] = useState(false);
  const [inkTool, setInkTool] = useState<PdfInkTool>('pen');
  const [inkColor, setInkColor] = useState('#242424');
  const [inkWidth, setInkWidth] = useState(2.8);
  const [allowFingerInk, setAllowFingerInk] = useState(false);
  const [inkUndoStack, setInkUndoStack] = useState<InkHistoryEntry[]>([]);
  const [inkRedoStack, setInkRedoStack] = useState<InkHistoryEntry[]>([]);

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
  const [readerRefiningPage, setReaderRefiningPage] = useState<number | null>(null);
  const [readerStreamingText, setReaderStreamingText] = useState<string>('');
  const [readerPageError, setReaderPageError] = useState<string | null>(null);
  const [readerRetryTick, setReaderRetryTick] = useState(0);

  const [outline, setOutline] = useState<PdfOutlineNode[]>([]);
  const [showToc, setShowToc] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<PdfSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedSnippet, setSelectedSnippet] = useState<{ text: string; page: number } | null>(null);
  const [fastTranslateTarget, setFastTranslateTarget] = useState<{ text: string; page: number } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  // Instant Tap-Any-Word Card state
  const [tappedWord, setTappedWord] = useState<{
    word: string;
    contextSentence: string;
    pageNumber: number;
  } | null>(null);

  // Pre-hydrate all IndexedDB cached OCR pages for this book into memory (0ms page turns)
  useEffect(() => {
    let active = true;
    void hydrateBookCachedPages(book.id).then((map) => {
      if (!active || map.size === 0) return;
      const patch: Record<number, string> = {};
      map.forEach((rec, pg) => {
        if (rec.text) {
          pageTextCacheRef.current.set(pg, rec.text);
          patch[pg] = rec.text;
        }
      });
      if (Object.keys(patch).length > 0) {
        setPageTextMap((prev) => ({ ...patch, ...prev }));
      }
    });
    return () => {
      active = false;
    };
  }, [book.id]);

  const readerRootRef = useRef<HTMLDivElement>(null);
  const readerChromeSnapshotRef = useRef<ReaderChromeSnapshot>({
    title: book.title,
    caption: '',
    progress: 0,
    dark: false,
    direction: locale === 'ar' ? 'rtl' : 'ltr',
  });
  const containerRef = useRef<HTMLDivElement>(null);
  const pageTextCacheRef = useRef<Map<number, string>>(new Map());
  const bitmapCacheRef = useRef<Map<string, CachedPageBitmap>>(new Map());
  const pageCanvasMapRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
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
    localeRef.current = locale;
  }, [locale]);

  useEffect(() => {
    onProgressChangeRef.current = onProgressChange;
  }, [onProgressChange]);

  useEffect(() => {
    const ts = PDF_THEME_TOKENS[theme];
    window.dispatchEvent(
      new CustomEvent('one-library-reader-surface', { detail: { bg: ts.bg, isDark: theme === 'night' } }),
    );
  }, [theme]);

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
    const abortCtrl = new AbortController();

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

        let resolvedBuffer: ArrayBuffer | undefined = localBin?.data;
        const absoluteUrl =
          !resolvedBuffer && pdfUrl
            ? pdfUrl.startsWith('http')
              ? pdfUrl
              : `${window.location.origin}${pdfUrl.startsWith('/') ? '' : '/'}${pdfUrl}`
            : undefined;

        const opfsKey = absoluteUrl ? `pdf:${book.id}:${absoluteUrl}` : `pdf:${book.id}`;

        // 0. Check OPFS zero-latency persistent disk vault before touching the network
        if (!resolvedBuffer && absoluteUrl) {
          try {
            const cachedOpfs = await getVaultBookBlob(opfsKey);
            if (cachedOpfs && cachedOpfs.size > 64) {
              resolvedBuffer = await cachedOpfs.arrayBuffer();
            }
          } catch {}
        }

        // If still missing from OPFS, probe HTTP 206 Range streaming capability;
        // if supported, stream via PDF.js partial byte ranges (<200ms Page 1) and warm OPFS lazily in background.
        let useStreamingRangeUrl = false;
        if (!resolvedBuffer && absoluteUrl) {
          const probe = await probeHttpRangeSupport(absoluteUrl, abortCtrl.signal);
          if (cancelled) return;
          if (probe.supportsRanges) {
            useStreamingRangeUrl = true;
            window.setTimeout(() => {
              if (!cancelled) {
                void streamBookWithOpfs(opfsKey, absoluteUrl, { mimeType: 'application/pdf' }).catch(() => {});
              }
            }, 1500);
          } else {
            const streamed = await streamBookWithOpfs(opfsKey, absoluteUrl, {
              mimeType: 'application/pdf',
              signal: abortCtrl.signal,
            });
            resolvedBuffer = await streamed.blob.arrayBuffer();
          }
        }

        if (!resolvedBuffer && !useStreamingRangeUrl) {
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
            const opened = await openPdfDocInWorker({
              docId,
              arrayBuffer: resolvedBuffer,
              url: !resolvedBuffer && useStreamingRangeUrl ? absoluteUrl : undefined,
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
        const task = resolvedBuffer
          ? getDocument({
              data: new Uint8Array(resolvedBuffer.slice(0)),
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
      abortCtrl.abort();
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

  // Idle adjacent-page bitmap pre-warming in Worker (eliminates flip latency on next/prev page turns)
  useEffect(() => {
    if (!workerDocId || loading || numPages <= 1 || displayMode !== 'original') return;
    if (zoom >= 1.35) return; // Zoomed views use tiled viewport rendering
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const targets = [currentPage + 1, currentPage - 1].filter(
        (p) => p >= 1 && p <= numPages
      );
      const estW = Math.round(basePageSize.w * zoom);
      const estH = Math.round(basePageSize.h * zoom);
      const dpr = computeSafeDpr(estW, estH, false);
      for (const targetPage of targets) {
        if (cancelled) return;
        const key = `${targetPage}@${zoom.toFixed(2)}@${dpr.toFixed(2)}`;
        if (bitmapCacheRef.current.has(key)) continue;
        try {
          const res = await renderPdfPageInWorker({
            docId: workerDocId,
            pageNumber: targetPage,
            scale: zoom,
            dpr,
          });
          if (cancelled) {
            try { res.bitmap.close(); } catch {}
            return;
          }
          putBitmapCache(bitmapCacheRef.current, key, {
            bitmap: res.bitmap,
            w: res.w,
            h: res.h,
            dpr: res.dpr,
          });
        } catch {}
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [basePageSize.h, basePageSize.w, currentPage, displayMode, loading, numPages, workerDocId, zoom]);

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
      for (const [maxEdge, quality] of [
        [960, 0.68],
        [760, 0.64],
      ] as const) {
        try {
          const res = await renderPdfPageJpegInWorker({
            docId: wId,
            pageNumber: pageNum,
            maxEdge,
            quality,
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
      opts?: {
        signal?: AbortSignal;
        onDelta?: (fullTextSoFar: string) => void;
        onDraftReady?: (draftText: string) => void;
      }
    ): Promise<{ text?: string; stage?: 'draft' | 'refined'; error?: string }> => {
      const payload = JSON.stringify({
        pageImageBase64,
        pageNumber: pageNum,
        bookTitle: book.title,
        language: book.language || (rtl ? 'ar' : 'auto'),
        fileHash: book.id,
        bookId: book.id,
        pdfUrl: book.externalReadUrl || undefined,
      });

      // 1. Primary: Dual-Stage SSE streaming endpoint (/api/library/ai/ocr-page-stream)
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
          let finalStage: 'draft' | 'refined' = 'draft';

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
                } else if (evt.stage === 'draft' && typeof evt.text === 'string' && evt.text.trim()) {
                  accumulated = evt.text.trim();
                  opts?.onDraftReady?.(accumulated);
                } else if (evt.done && typeof evt.text === 'string') {
                  accumulated = evt.text.trim();
                  finalStage = evt.stage === 'refined' || evt.cached ? 'refined' : 'draft';
                  opts?.onDelta?.(accumulated);
                } else if (evt.error) {
                  return { error: String(evt.error) };
                }
              } catch {}
            }
          }

          if (accumulated.trim()) {
            return { text: accumulated.trim(), stage: finalStage };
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
          return { text: data.text.trim(), stage: 'draft' };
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

  // Hydrate Native Platform Typography Mode whenever page changes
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
    setReaderRefiningPage(null);

    const hydrateReaderPage = async () => {
      const targetPage = currentPage;

      // 并行前瞻预读后续 3 页（+1/+2/+3）+ 顺带静默预热下一页高频难词
      const prefetchOnePage = async (nextPage: number, warmWords: boolean) => {
        if (cancelled) return;
        try {
          const idbHit = await loadCachedPdfPage(book.id, nextPage);
          if (idbHit?.text && idbHit.text.length >= 12) {
            pageTextCacheRef.current.set(nextPage, idbHit.text);
            setPageTextMap((prev) => (prev[nextPage] === idbHit.text ? prev : { ...prev, [nextPage]: idbHit.text }));
            return;
          }
          const nextEmb = await extractEmbeddedPageText(nextPage);
          if (nextEmb.length >= 25) {
            pageTextCacheRef.current.set(nextPage, nextEmb);
            setPageTextMap((prev) => (prev[nextPage] === nextEmb ? prev : { ...prev, [nextPage]: nextEmb }));
            if (warmWords) {
              const nextCandidates = extractWordPrefetchCandidates(nextEmb, 12);
              if (nextCandidates.length > 0) {
                void prefetchWordsBatch(nextCandidates, { bookTitle: book.title, lang: localeRef.current });
              }
            }
            return;
          }
          const nextJpeg = await renderPageToSafeJpeg(nextPage);
          if (!isValidPageImageDataUrl(nextJpeg) || cancelled) return;
          const res = await fetch('/api/library/ai/ocr-page', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            signal: controller.signal,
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
            void saveCachedPdfPage(book.id, nextPage, nextClean, 'draft');
            setPageTextMap((prev) => ({ ...prev, [nextPage]: nextClean }));
            if (warmWords && !cancelled) {
              const nextCandidates = extractWordPrefetchCandidates(nextClean, 12);
              if (nextCandidates.length > 0) {
                void prefetchWordsBatch(nextCandidates, { bookTitle: book.title, lang: localeRef.current });
              }
            }
          }
        } catch {}
      };

      const scheduleRollingPrefetch = () => {
        [80, 320, 750].forEach((delay, i) => {
          const nextPage = targetPage + 1 + i;
          if (
            nextPage <= numPages &&
            !pageTextCacheRef.current.has(nextPage) &&
            !getMemoryCachedPdfPage(book.id, nextPage) &&
            !readCachedPageText(book.id, nextPage) &&
            !ocrPrefetchedPagesRef.current.has(nextPage)
          ) {
            ocrPrefetchedPagesRef.current.add(nextPage);
            window.setTimeout(() => void prefetchOnePage(nextPage, i === 0), delay);
          }
        });
      };

      // 1. Check 0ms in-memory / IndexedDB / localStorage cache first
      const memOrLocal =
        pageTextCacheRef.current.get(targetPage) ||
        getMemoryCachedPdfPage(book.id, targetPage)?.text ||
        readCachedPageText(book.id, targetPage);
      if (memOrLocal && memOrLocal.trim().length >= 12) {
        pageTextCacheRef.current.set(targetPage, memOrLocal);
        setPageTextMap((prev) => (prev[targetPage] === memOrLocal ? prev : { ...prev, [targetPage]: memOrLocal }));
        setReaderLoadingPage(null);
        scheduleRollingPrefetch();
        return;
      }

      const idbRec = await loadCachedPdfPage(book.id, targetPage);
      if (cancelled) return;
      if (idbRec?.text && idbRec.text.trim().length >= 12) {
        pageTextCacheRef.current.set(targetPage, idbRec.text);
        setPageTextMap((prev) => ({ ...prev, [targetPage]: idbRec.text }));
        setReaderLoadingPage(null);
        scheduleRollingPrefetch();
        return;
      }

      setReaderLoadingPage(targetPage);

      // 2. Try fast embedded PDF text extraction (0–30ms for digital PDFs)
      const embedded = await extractEmbeddedPageText(targetPage);
      if (cancelled) return;
      if (embedded.length >= 25) {
        pageTextCacheRef.current.set(targetPage, embedded);
        setPageTextMap((prev) => ({ ...prev, [targetPage]: embedded }));
        setReaderLoadingPage(null);
        scheduleRollingPrefetch();
        return;
      }

      // 3. Scanned PDF page -> fast 960px JPEG -> Dual-Stage Streaming OCR!
      setIsScannedNotice(true);
      const jpeg = await renderPageToSafeJpeg(targetPage);
      if (cancelled) return;
      if (isValidPageImageDataUrl(jpeg)) {
        setPageImagePreviewMap((prev) => ({ ...prev, [targetPage]: jpeg }));
      } else {
        const cacheProbe = await runStreamingOcrForPage(targetPage, '', { signal: controller.signal });
        if (cancelled) return;
        if (cacheProbe.text && cacheProbe.text.trim().length >= 4) {
          const clean = cacheProbe.text.trim();
          pageTextCacheRef.current.set(targetPage, clean);
          writeCachedPageText(book.id, targetPage, clean);
          void saveCachedPdfPage(book.id, targetPage, clean, cacheProbe.stage || 'refined');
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

      let draftUnlocked = false;
      const ocrResult = await runStreamingOcrForPage(targetPage, jpeg, {
        signal: controller.signal,
        onDelta: (partial) => {
          if (!cancelled && !draftUnlocked) {
            setReaderStreamingText(partial);
          }
        },
        onDraftReady: (draftText) => {
          if (cancelled || !draftText) return;
          // Stage 1 秒出即解锁页面：用户可立刻阅读和点词查词，同时后台静默精校
          draftUnlocked = true;
          pageTextCacheRef.current.set(targetPage, draftText);
          writeCachedPageText(book.id, targetPage, draftText);
          void saveCachedPdfPage(book.id, targetPage, draftText, 'draft');
          setPageTextMap((prev) => ({ ...prev, [targetPage]: draftText }));
          setReaderStreamingText('');
          setReaderLoadingPage(null);
          setReaderRefiningPage(targetPage);
          scheduleRollingPrefetch();
        },
      });
      if (cancelled) return;

      setReaderRefiningPage(null);
      if (ocrResult.text && ocrResult.text.trim().length >= 4) {
        const clean = ocrResult.text.trim();
        pageTextCacheRef.current.set(targetPage, clean);
        writeCachedPageText(book.id, targetPage, clean);
        void saveCachedPdfPage(book.id, targetPage, clean, ocrResult.stage || 'refined');
        setPageTextMap((prev) => (prev[targetPage] === clean ? prev : { ...prev, [targetPage]: clean }));
        setReaderStreamingText('');
        setReaderLoadingPage(null);
        if (!draftUnlocked) scheduleRollingPrefetch();
      } else if (!draftUnlocked) {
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
        snapshotCanvas: captureStageSnapshotCanvas(readerRootRef.current, ts.bg, {
          readerChrome: readerChromeSnapshotRef.current,
        }),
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
        snapshotCanvas: captureStageSnapshotCanvas(readerRootRef.current, ts.bg, {
          canvases,
          canvasFilter: nightFilter,
          readerChrome: readerChromeSnapshotRef.current,
        }),
        snapshotNode: null,
        snapshotImages: [grabCanvasImg(p1), p2 ? grabCanvasImg(p2) : undefined],
      };
    }
    const singleCanvas = pageCanvasMapRef.current.get(currentPage);
    return {
      spread: false,
      snapshotCanvas: captureStageSnapshotCanvas(readerRootRef.current, ts.bg, {
        canvases: singleCanvas ? [singleCanvas] : [],
        canvasFilter: nightFilter,
        readerChrome: readerChromeSnapshotRef.current,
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
          mode: loadReaderPreferences().pageTransition === 'slide' ? 'cover' : 'curl',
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

  // Shared preferences are applied without replacing the authentic PDF page renderer.
  useEffect(() => {
    const handlePreferences = (event: Event) => {
      const patch = (event as CustomEvent<Record<string, unknown>>).detail;
      if (!patch || typeof patch !== 'object') return;
      if (typeof patch.fontSize === 'number') {
        const size = Math.min(34, Math.max(14, patch.fontSize));
        setReaderFontSize(size);
        try { window.localStorage.setItem(READER_FONT_STORAGE_KEY, String(size)); } catch {}
      }
      const themeName = String(patch.appleTheme || patch.bgPreset || '');
      if (/night|dark/i.test(themeName)) setTheme('night');
      else if (/paper|sepia|calm/i.test(themeName)) setTheme('paper');
      else if (/day|light|white/i.test(themeName)) setTheme('day');
    };
    window.addEventListener('one-reading-engine-preferences', handlePreferences);
    return () => window.removeEventListener('one-reading-engine-preferences', handlePreferences);
  }, []);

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

  // The unified reader engine can drive the authentic PDF renderer without owning its canvas.
  useEffect(() => {
    const handleEngineCommand = (event: Event) => {
      const detail = (event as CustomEvent).detail as {
        type?: string;
        locator?: { type?: string; page?: number };
      } | undefined;
      if (!detail) return;
      if (detail.type === 'next') goToPage(currentPage + 1);
      else if (detail.type === 'previous') goToPage(currentPage - 1);
      else if (detail.type === 'goTo' && detail.locator?.type === 'pdf-page' && detail.locator.page) {
        goToPage(detail.locator.page);
      }
    };
    window.addEventListener('one-pdf-reader-command', handleEngineCommand);
    return () => window.removeEventListener('one-pdf-reader-command', handleEngineCommand);
  }, [currentPage, goToPage]);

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
        let txt: string = pageTextCacheRef.current.get(p) ?? '';
        if (!pageTextCacheRef.current.has(p)) {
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

  const textAnnotations = useMemo(
    () => annotations.filter((annotation) => annotation.kind !== 'ink'),
    [annotations],
  );
  const inkPageSummaries = useMemo(() => {
    const counts = new Map<number, number>();
    for (const annotation of annotations) {
      if (annotation.kind !== 'ink' || typeof annotation.pageIndex !== 'number') continue;
      counts.set(annotation.pageIndex, (counts.get(annotation.pageIndex) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([pageNumber, strokeCount]) => ({ pageNumber, strokeCount }));
  }, [annotations]);
  const controlsActive = chromeVisible || showToc || showSearch || showNotes || showReaderSettings || inkMode;
  const glassSurfaceBg = theme === 'night' ? 'rgba(30,29,26,0.74)' : 'rgba(252,249,242,0.76)';
  const glassBorder = theme === 'night' ? 'rgba(255,255,255,0.12)' : 'rgba(33,28,22,0.10)';
  const remainingPdfPages = Math.max(0, numPages - (isSpreadActive && spreadBasePage + 1 <= numPages ? spreadBasePage + 1 : currentPage));
  const pdfProgressPct = numPages > 0 ? Math.min(100, Math.max(2, Math.round((currentPage / numPages) * 100))) : 0;
  const readerChromeCaption =
    locale === 'en'
      ? `${currentPage} / ${numPages} · ${remainingPdfPages} pages left`
      : locale === 'ar'
        ? `صفحة ${currentPage} / ${numPages} · متبقي ${remainingPdfPages} صفحة`
        : `第 ${currentPage} / ${numPages} 页 · 全书还剩 ${remainingPdfPages} 页`;
  readerChromeSnapshotRef.current = {
    title: book.title,
    caption: readerChromeCaption,
    progress: pdfProgressPct,
    dark: theme === 'night',
    direction: locale === 'ar' ? 'rtl' : 'ltr',
  };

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
    const pageTxt =
      displayMode === 'reader'
        ? activeReaderText
        : pageTextCacheRef.current.get(currentPage) || pageTextMap[currentPage] || '';
    if (!pageTxt || pageTxt.length < 24) return;
    if (displayMode === 'reader' && readerLoadingPage === currentPage && !pageTextMap[currentPage]) return;

    const pageKey = `${book.id}:${currentPage}`;
    if (prefetchedPagesRef.current.has(pageKey)) return;
    prefetchedPagesRef.current.add(pageKey);

    const topWords = extractWordPrefetchCandidates(pageTxt, 20);
    if (topWords.length === 0) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void prefetchWordsBatch(topWords, {
        bookTitle: book.title,
        lang: locale,
        signal: controller.signal,
      });
    }, 180);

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

  const createInkStroke = useCallback(async (stroke: BookInkStroke, pageNumber: number) => {
    if (!onSaveInkStroke) return;
    const saved = await onSaveInkStroke(stroke, pageNumber);
    if (!saved) return;
    const historyEntry: InkHistoryEntry = { action: 'add', annotation: saved };
    setInkUndoStack((prev) => [...prev, historyEntry].slice(-100));
    setInkRedoStack([]);
  }, [onSaveInkStroke]);

  const eraseInkStroke = useCallback(async (annotation: BookAnnotation) => {
    if (!onDeleteAnnotation) return;
    await onDeleteAnnotation(annotation.id);
    const historyEntry: InkHistoryEntry = { action: 'delete', annotation };
    setInkUndoStack((prev) => [...prev, historyEntry].slice(-100));
    setInkRedoStack([]);
  }, [onDeleteAnnotation]);

  const undoInk = useCallback(async () => {
    const entry = inkUndoStack[inkUndoStack.length - 1];
    if (!entry) return;
    setInkUndoStack((prev) => prev.slice(0, -1));
    if (entry.action === 'add') {
      await onDeleteAnnotation?.(entry.annotation.id);
      setInkRedoStack((prev) => [...prev, entry].slice(-100));
      return;
    }
    const stroke = entry.annotation.inkStroke;
    if (!stroke || !onSaveInkStroke) return;
    const restored = await onSaveInkStroke(stroke, entry.annotation.pageIndex || currentPage);
    if (restored) {
      const redoEntry: InkHistoryEntry = { action: 'delete', annotation: restored };
      // Keep the original command's chronological position, but point it at the new server ID.
      setInkUndoStack((prev) => replaceRestoredInkHistoryEntry(prev, entry.annotation.id, restored));
      setInkRedoStack((prev) => [...prev, redoEntry].slice(-100));
    }
  }, [currentPage, inkUndoStack, onDeleteAnnotation, onSaveInkStroke]);

  const redoInk = useCallback(async () => {
    const entry = inkRedoStack[inkRedoStack.length - 1];
    if (!entry) return;
    setInkRedoStack((prev) => prev.slice(0, -1));
    if (entry.action === 'add') {
      const stroke = entry.annotation.inkStroke;
      if (!stroke || !onSaveInkStroke) return;
      const restored = await onSaveInkStroke(stroke, entry.annotation.pageIndex || currentPage);
      if (restored) {
        const historyEntry: InkHistoryEntry = { action: 'add', annotation: restored };
        setInkUndoStack((prev) => [...prev, historyEntry].slice(-100));
      }
      return;
    }
    await onDeleteAnnotation?.(entry.annotation.id);
    const undoEntry: InkHistoryEntry = { action: 'delete', annotation: entry.annotation };
    setInkUndoStack((prev) => [...prev, undoEntry].slice(-100));
  }, [currentPage, inkRedoStack, onDeleteAnnotation, onSaveInkStroke]);

  return (
    <div
      ref={readerRootRef}
      dir={uiRtl ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[200] w-full flex flex-col overflow-hidden select-none transition-colors duration-200"
      style={{ backgroundColor: tStyle.bg, color: tStyle.ink, fontFamily: PDF_UI_SANS_FONT }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none fixed top-0 inset-x-0 z-[140] transition-colors duration-200"
        style={{
          height: 'max(env(safe-area-inset-top, 0px), var(--one-safe-top, 0px))',
          backgroundColor: tStyle.bg,
        }}
      />
      <ReaderChrome
        title={book.title}
        visible={controlsActive}
        dark={theme === 'night'}
        surfaceColor={tStyle.bg}
        progress={pdfProgressPct}
        caption={readerChromeCaption}
        curling={Boolean(flip)}
        pageIndex={currentPage - 1}
        pageCount={numPages}
        onSeek={(index) => goToPage(index + 1)}
        bookmarkActive={Boolean(bookmarkedPages?.includes(currentPage))}
        onBack={onClose}
        onBookmark={() => onTogglePageBookmark?.(
          currentPage,
          (pageTextCacheRef.current.get(currentPage) || `Page ${currentPage}`).slice(0, 120),
        )}
        locale={locale}
        actions={[
          {
            id: 'contents',
            label: locale === 'en' ? 'Contents' : locale === 'ar' ? 'الفهرس' : '目录',
            icon: ListTree,
            active: showToc,
            disabled: outline.length === 0,
            onSelect: () => {
              setShowToc(true);
              setShowSearch(false);
              setShowNotes(false);
            },
          },
          {
            id: 'search',
            label: locale === 'en' ? 'Search in PDF' : locale === 'ar' ? 'البحث في PDF' : '全文搜索',
            icon: Search,
            active: showSearch,
            onSelect: () => {
              setShowSearch(true);
              setShowToc(false);
              setShowNotes(false);
            },
          },
          {
            id: 'notes',
            label: locale === 'en' ? 'Bookmarks & notes' : locale === 'ar' ? 'الإشارات والملاحظات' : '书签与笔记',
            icon: StickyNote,
            active: showNotes,
            onSelect: () => {
              setShowNotes(true);
              setShowToc(false);
              setShowSearch(false);
            },
          },
          {
            id: 'appearance',
            label: locale === 'en' ? 'Font & appearance' : locale === 'ar' ? 'الخط والمظهر' : '字体与主题设置',
            icon: Type,
            active: showReaderSettings,
            onSelect: () => setShowReaderSettings(true),
          },
          {
            id: 'theme',
            label: theme === 'night'
              ? (locale === 'en' ? 'Warm paper theme' : locale === 'ar' ? 'المظهر الورقي' : '切换暖纸主题')
              : (locale === 'en' ? 'Night theme' : locale === 'ar' ? 'المظهر الليلي' : '切换夜间主题'),
            icon: theme === 'night' ? Sun : Moon,
            onSelect: () => setTheme((value) => value === 'night' ? 'paper' : 'night'),
          },
          {
            id: 'ink',
            label: locale === 'en' ? 'Handwriting & markup' : locale === 'ar' ? 'الكتابة والتعليق' : '手写与标注',
            icon: PenLine,
            active: inkMode,
            onSelect: () => {
              if (inkMode) {
                setInkMode(false);
                if (preInkDisplayModeRef.current) setDisplayMode(preInkDisplayModeRef.current);
                preInkDisplayModeRef.current = null;
                return;
              }
              preInkDisplayModeRef.current = displayMode;
              setDisplayMode('original');
              setInkMode(true);
              setInkTool('pen');
              setShowToc(false);
              setShowSearch(false);
              setShowNotes(false);
              setShowReaderSettings(false);
              setSelectedSnippet(null);
              setTappedWord(null);
              setChromeVisible(true);
            },
          },
          {
            id: 'pdf-mode',
            label: displayMode === 'original'
              ? (locale === 'en' ? 'Switch to text view' : locale === 'ar' ? 'التبديل إلى عرض النص' : '切换文字阅读')
              : (locale === 'en' ? 'Switch to original PDF' : locale === 'ar' ? 'عرض PDF الأصلي' : '切换 PDF 原版'),
            icon: FileText,
            onSelect: () => {
              if (inkMode) {
                setInkMode(false);
                preInkDisplayModeRef.current = null;
                setDisplayMode('reader');
                return;
              }
              setDisplayMode((value) => value === 'original' ? 'reader' : 'original');
            },
          },
          {
            id: 'page-layout',
            label: locale === 'en'
              ? `Page layout · ${viewMode}`
              : locale === 'ar'
                ? `تخطيط الصفحة · ${viewMode}`
                : `页面布局 · ${viewMode === 'single' ? '单页' : viewMode === 'spread' ? '双页' : '滚动'}`,
            icon: viewMode === 'spread' ? Columns2 : viewMode === 'scroll' ? Rows3 : Square,
            onSelect: () => setViewMode((value) => value === 'single' ? 'spread' : value === 'spread' ? 'scroll' : 'single'),
          },
          {
            id: 'assistant',
            label: locale === 'en' ? 'ONE reading assistant' : locale === 'ar' ? 'مساعد القراءة ONE' : 'ONE AI 伴读',
            icon: BookOpen,
            onSelect: () => void openAiForCurrentPage('explain'),
          },
        ]}
      />

      {inkMode && (
        <div
          className="fixed bottom-[calc(var(--one-reader-safe-bottom)_+_5.25rem)] left-1/2 z-[170] flex max-w-[96vw] -translate-x-1/2 items-center gap-2 overflow-x-auto rounded-2xl border px-3 py-2 shadow-[0_14px_40px_rgba(0,0,0,0.18)] backdrop-blur-2xl"
          style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder, color: tStyle.ink }}
          role="toolbar"
          aria-label={locale === 'en' ? 'PDF handwriting tools' : locale === 'ar' ? 'أدوات الكتابة على PDF' : 'PDF 手写工具'}
        >
          <button type="button" onClick={() => setInkTool('pen')} aria-pressed={inkTool === 'pen'} title={locale === 'en' ? 'Pen' : locale === 'ar' ? 'قلم' : '钢笔'} className={`rounded-xl p-2 ${inkTool === 'pen' ? 'bg-[#9B5B2E] text-white' : 'hover:bg-black/5 dark:hover:bg-white/10'}`}>
            <PenLine className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setInkTool('highlighter')} aria-pressed={inkTool === 'highlighter'} title={locale === 'en' ? 'Highlighter' : locale === 'ar' ? 'قلم تمييز' : '荧光笔'} className={`rounded-xl p-2 ${inkTool === 'highlighter' ? 'bg-[#9B5B2E] text-white' : 'hover:bg-black/5 dark:hover:bg-white/10'}`}>
            <Highlighter className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setInkTool('eraser')} aria-pressed={inkTool === 'eraser'} title={locale === 'en' ? 'Eraser' : locale === 'ar' ? 'ممحاة' : '橡皮擦'} className={`rounded-xl p-2 ${inkTool === 'eraser' ? 'bg-[#9B5B2E] text-white' : 'hover:bg-black/5 dark:hover:bg-white/10'}`}>
            <Eraser className="h-4 w-4" />
          </button>
          <span className="mx-0.5 h-6 w-px shrink-0" style={{ backgroundColor: glassBorder }} />
          {['#242424', '#D8493F', '#3478C8', '#D8AA35', '#39875B'].map((swatch) => (
            <button key={swatch} type="button" onClick={() => setInkColor(swatch)} aria-label={"Ink color " + swatch} aria-pressed={inkColor === swatch} className="h-5 w-5 shrink-0 rounded-full border-2" style={{ backgroundColor: swatch, borderColor: inkColor === swatch ? '#9B5B2E' : 'rgba(255,255,255,0.7)' }} />
          ))}
          <span className="mx-0.5 h-6 w-px shrink-0" style={{ backgroundColor: glassBorder }} />
          {[2, 3.5, 5.5].map((size) => (
            <button key={size} type="button" onClick={() => setInkWidth(size)} aria-pressed={inkWidth === size} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg" title={locale === 'en' ? 'Stroke width' : locale === 'ar' ? 'سماكة الخط' : '笔迹粗细'}>
              <span className="rounded-full" style={{ width: Math.max(3, size * 1.5), height: Math.max(3, size * 1.5), backgroundColor: tStyle.ink, opacity: inkWidth === size ? 1 : 0.55 }} />
            </button>
          ))}
          <button type="button" onClick={() => setAllowFingerInk((value) => !value)} aria-pressed={allowFingerInk} title={allowFingerInk ? (locale === 'en' ? 'Finger drawing enabled' : locale === 'ar' ? 'الرسم بالإصبع مفعّل' : '已允许手指书写') : (locale === 'en' ? 'Allow finger drawing' : locale === 'ar' ? 'السماح بالرسم بالإصبع' : '允许手指书写')} className={`rounded-xl p-2 ${allowFingerInk ? 'bg-black/10 dark:bg-white/15' : 'hover:bg-black/5 dark:hover:bg-white/10'}`}>
            <Hand className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => void undoInk()} disabled={inkUndoStack.length === 0} title={locale === 'en' ? 'Undo' : locale === 'ar' ? 'تراجع' : '撤销'} className="rounded-xl p-2 disabled:opacity-30 hover:bg-black/5 dark:hover:bg-white/10">
            <Undo2 className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => void redoInk()} disabled={inkRedoStack.length === 0} title={locale === 'en' ? 'Redo' : locale === 'ar' ? 'إعادة' : '重做'} className="rounded-xl p-2 disabled:opacity-30 hover:bg-black/5 dark:hover:bg-white/10">
            <Redo2 className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => {
            setInkMode(false);
            if (preInkDisplayModeRef.current) setDisplayMode(preInkDisplayModeRef.current);
            preInkDisplayModeRef.current = null;
          }} title={locale === 'en' ? 'Done' : locale === 'ar' ? 'تم' : '完成'} className="ml-1 rounded-xl bg-[#1E1D1B] px-3 py-2 text-[12px] font-medium text-white dark:bg-[#EAE6DF] dark:text-[#181715]">
            {locale === 'en' ? 'Done' : locale === 'ar' ? 'تم' : '完成'}
          </button>
        </div>
      )}

      {/* Typography, Layout & Appearance Popover (anchored near bottom-right glass button) */}
      {showReaderSettings && (
        <div
          className={`fixed bottom-[calc(var(--one-reader-safe-bottom)_+_5.5rem)] ${uiRtl ? 'left-4 sm:left-6' : 'right-4 sm:right-6'} z-[130] w-[min(340px,92vw)] max-h-[75dvh] overflow-y-auto rounded-[24px] border p-4 shadow-[0_24px_60px_rgba(0,0,0,0.22)] backdrop-blur-2xl`}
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
        {/* Frosted Translucent Floating TOC / Notes / Search Popover */}
        {(showToc || showSearch || showNotes) && (
          <aside
            className={`fixed top-[max(60px,calc(var(--one-safe-top)+52px))] bottom-[max(4rem,calc(var(--one-safe-bottom)+3rem))] ${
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
                  : showNotes
                    ? locale === 'en'
                      ? `Bookmarks & Notes (${annotations.length})`
                      : locale === 'ar'
                        ? `الإشارات والملاحظات (${annotations.length})`
                        : `书签与划线 (${annotations.length})`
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
                  setShowNotes(false);
                }}
                className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {showNotes ? (
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {textAnnotations.length === 0 && inkPageSummaries.length === 0 ? (
                  <p className="py-8 px-2 text-center text-[12.5px] opacity-65 leading-relaxed">
                    {locale === 'en'
                      ? 'Highlights, bookmarks and handwriting will appear here.'
                      : locale === 'ar'
                        ? 'ستظهر التظليلات والإشارات والكتابة اليدوية هنا.'
                        : '高亮、书签和手写批注会显示在这里。'}
                  </p>
                ) : (
                  <>
                    {textAnnotations.map((ann) => (
                      <div
                        key={ann.id}
                        className="rounded-xl p-2.5 border hover:border-[#9B5B2E]/50 transition-colors flex items-start justify-between gap-2"
                        style={{ borderColor: glassBorder }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (typeof ann.pageIndex === 'number' && ann.pageIndex >= 1) goToPage(ann.pageIndex);
                            setShowNotes(false);
                          }}
                          className="flex-1 text-start min-w-0"
                        >
                          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#9B5B2E] mb-0.5">
                            {ann.kind === 'bookmark' ? <Bookmark className="w-3 h-3" /> : <Highlighter className="w-3 h-3" />}
                            <span>
                              {ann.kind === 'bookmark'
                                ? locale === 'en' ? 'Bookmark' : '书签'
                                : ann.note
                                  ? locale === 'en' ? 'Note' : '批注'
                                  : locale === 'en' ? 'Highlight' : '划线'}
                            </span>
                            {typeof ann.pageIndex === 'number' && ann.pageIndex > 0 && (
                              <span className="tabular-nums">· P.{ann.pageIndex}</span>
                            )}
                          </div>
                          {ann.selectedText && (
                            <p className="text-[12.5px] line-clamp-3 opacity-85 leading-relaxed">{ann.selectedText}</p>
                          )}
                          {ann.note && (
                            <p className="mt-1 text-[11.5px] opacity-70 line-clamp-2">{ann.note}</p>
                          )}
                        </button>
                        {onDeleteAnnotation && (
                          <button
                            type="button"
                            onClick={() => onDeleteAnnotation(ann.id)}
                            aria-label="Delete"
                            className="w-6 h-6 rounded-lg flex items-center justify-center opacity-50 hover:opacity-100 hover:text-[#A8382B] shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                    {inkPageSummaries.length > 0 && (
                      <div className="pt-2">
                        <div className="flex items-center justify-between px-1 pb-1.5 text-[11px] font-medium opacity-65">
                          <span className="flex items-center gap-1.5">
                            <PenLine className="h-3 w-3" />
                            {locale === 'en' ? 'Handwriting' : locale === 'ar' ? 'كتابة يدوية' : '手写批注'}
                          </span>
                          <span className="tabular-nums">
                            {inkPageSummaries.reduce((sum, item) => sum + item.strokeCount, 0)}
                          </span>
                        </div>
                        {inkPageSummaries.map((item) => (
                          <button
                            key={item.pageNumber}
                            type="button"
                            onClick={() => {
                              goToPage(item.pageNumber);
                              setShowNotes(false);
                              setDisplayMode('original');
                            }}
                            className="mb-1 flex w-full items-center justify-between rounded-xl border px-3 py-2 text-start text-[12px] hover:border-[#9B5B2E]/50"
                            style={{ borderColor: glassBorder }}
                          >
                            <span>{locale === 'en' ? 'Page' : locale === 'ar' ? 'صفحة' : '第'} {item.pageNumber}</span>
                            <span className="opacity-60">
                              {item.strokeCount} {locale === 'en' ? 'strokes' : locale === 'ar' ? 'خطوط' : '笔'}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : showSearch ? (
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
            if (relX > 0.78) {
              const dir: 'next' | 'prev' = rtl ? 'prev' : 'next';
              if ((dir === 'next' && !canGoNext) || (dir === 'prev' && !canGoPrev)) return;
              dragFlipRef.current = {
                dir,
                startX: e.clientX,
                startY: e.clientY,
                lastX: e.clientX,
                lastTime: performance.now(),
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
                lastTime: performance.now(),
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
            const dt = Math.max(4, now - st.lastTime);
            const instVx = (e.clientX - st.lastX) / dt;
            st.vx = st.vx * 0.55 + instVx * 0.45;
            st.lastX = e.clientX;
            st.lastTime = now;
            const dx = e.clientX - st.startX;
            const dy = e.clientY - st.startY;
            const rawDist = Math.abs(dx);
            const curlRect = readerRootRef.current?.getBoundingClientRect() || rect;
            const relY = Math.min(0.9, Math.max(0.1, (e.clientY - curlRect.top) / Math.max(1, curlRect.height)));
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
                  mode: loadReaderPreferences().pageTransition === 'slide' ? 'cover' : 'curl',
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
            const dragSpan = Math.max(210, rect.width * 0.64);
            const progress = Math.min(0.98, Math.max(0.02, rawDist / dragSpan));
            st.lastProgress = progress;
            updateInteractive(progress, relY, Math.max(-0.62, Math.min(0.62, Math.atan2(dy, Math.max(1, Math.abs(dx))))));
          }}
          onPointerUp={(e) => {
            const st = dragFlipRef.current;
            if (!st || e.pointerId !== st.pointerId) return;
            dragFlipRef.current = null;
            if (!st.activated) return;
            const rect = containerRef.current?.getBoundingClientRect();
            const dragSpan = Math.max(210, (rect?.width || 400) * 0.64);
            const forwardDir = (st.dir === 'next') !== rtl ? -1 : 1;
            const directionalSpeed = (st.vx * forwardDir * 1000) / dragSpan;
            const complete = st.lastProgress >= 0.22 || (directionalSpeed >= 0.28 && st.lastProgress >= 0.05);
            const flickVel = Math.max(0.4, Math.min(4.2, Math.abs(directionalSpeed)));
            settleInteractive(complete, (ok) => {
              if (!ok) setCurrentPage(st.prevPage);
            }, flickVel);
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
              const curlRect = readerRootRef.current?.getBoundingClientRect() || rect;
              const relY = (e.clientY - curlRect.top) / Math.max(1, curlRect.height);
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
              ? 'px-6 sm:px-10 md:px-14 pt-[max(4.5rem,calc(var(--one-reader-safe-top)_+_3.25rem))] pb-[max(5rem,calc(var(--one-reader-safe-bottom)_+_3.5rem))]'
              : 'px-2 sm:px-6 pt-[max(4.25rem,calc(var(--one-reader-safe-top)_+_3rem))] pb-[max(4.5rem,calc(var(--one-reader-safe-bottom)_+_3rem))]'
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
                  dir={rtl ? 'rtl' : 'ltr'}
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
                      <p
                        key={pIdx}
                        onTouchStart={(e) => {
                          if (e.touches.length !== 1 || displayPara.length < 10) return;
                          if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
                          const paraSnippet = displayPara.slice(0, 1400);
                          longPressTimerRef.current = window.setTimeout(() => {
                            longPressTimerRef.current = null;
                            suppressNextClickRef.current = true;
                            setTappedWord(null);
                            setSelectedSnippet(null);
                            setFastTranslateTarget({ text: paraSnippet, page: currentPage });
                          }, 520);
                        }}
                        onTouchMove={() => {
                          if (longPressTimerRef.current) {
                            window.clearTimeout(longPressTimerRef.current);
                            longPressTimerRef.current = null;
                          }
                        }}
                        onTouchEnd={() => {
                          if (longPressTimerRef.current) {
                            window.clearTimeout(longPressTimerRef.current);
                            longPressTimerRef.current = null;
                          }
                        }}
                        onTouchCancel={() => {
                          if (longPressTimerRef.current) {
                            window.clearTimeout(longPressTimerRef.current);
                            longPressTimerRef.current = null;
                          }
                        }}
                        style={!rtl && /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/.test(displayPara)
                          ? { textAlign: 'justify', textAlignLast: 'start', textJustify: 'inter-character', unicodeBidi: 'plaintext' }
                          : undefined}
                        className="text-pretty"
                      >
                        {content}
                      </p>
                    );
                  })}

                  {(readerLoadingPage === currentPage || readerRefiningPage === currentPage) && (
                    <div className="flex items-center gap-2 pt-2 text-[12px] opacity-60">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9B5B2E]" />
                      <span>
                        {readerRefiningPage === currentPage
                          ? locale === 'en'
                            ? 'Refining typography in background…'
                            : locale === 'ar'
                              ? 'جارٍ التدقيق الدقيق في الخلفية…'
                              : '已可点词阅读 · 后台自动精校中…'
                          : locale === 'en'
                            ? 'Continuing page…'
                            : locale === 'ar'
                              ? 'جارٍ إكمال الصفحة…'
                              : '正在继续排版本页…'}
                      </span>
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
                      onPageRendered={prefetchAdjacentPages}
                      onPageMeasured={handlePageMeasured}
                      onTextSelected={handleTextSelected}
                      onWordTapped={handleWordTapped}
                      annotations={annotations}
                      inkEnabled={inkMode}
                      inkTool={inkTool}
                      inkColor={inkColor}
                      inkWidth={inkWidth}
                      allowFingerInk={allowFingerInk}
                      onInkCreate={(stroke, page) => { void createInkStroke(stroke, page); }}
                      onInkErase={eraseInkStroke}
                    />
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Contextual multi-word selection bar (Highlight / Direct Translate / Deep Explain) */}
        {selectedSnippet && !tappedWord && !fastTranslateTarget && (
          <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1E1D1B] text-[#FAF8F4] shadow-xl">
            {onSaveHighlight && (
              <button
                type="button"
                onClick={() => {
                  onSaveHighlight(selectedSnippet.text, selectedSnippet.page);
                  setSelectedSnippet(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 min-h-[36px] rounded-lg text-[12px] font-medium hover:bg-white/10 cursor-pointer"
              >
                <Highlighter className="w-3.5 h-3.5 text-[#F0C84B]" />
                {locale === 'en' ? 'Highlight' : locale === 'ar' ? 'تظليل' : '划线'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setFastTranslateTarget({ text: selectedSnippet.text, page: selectedSnippet.page });
                setSelectedSnippet(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 min-h-[36px] rounded-lg text-[12px] font-medium bg-[#9B5B2E] text-white hover:bg-[#864D26] cursor-pointer"
            >
              <Languages className="w-3.5 h-3.5" />
              {locale === 'en' ? 'Fast Translate' : locale === 'ar' ? 'ترجمة فورية' : '极速译句'}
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
              className="inline-flex items-center gap-1 px-2.5 min-h-[36px] rounded-lg text-[12px] font-medium hover:bg-white/10 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" />
              {locale === 'en' ? 'Deep Explain' : locale === 'ar' ? 'شرح مفصّل' : '深度精讲'}
            </button>
            <button
              type="button"
              onClick={() => setSelectedSnippet(null)}
              className="w-8 h-8 flex items-center justify-center rounded-lg opacity-65 hover:opacity-100 hover:bg-white/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Long-Press / Drag-Select Floating Fast Sentence Translation Popover */}
        {fastTranslateTarget && !tappedWord && (
          <SentenceTranslatePopover
            text={fastTranslateTarget.text}
            bookTitle={book.title}
            bookLanguage={book.language}
            pageNumber={fastTranslateTarget.page}
            locale={locale}
            dark={theme === 'night'}
            onClose={() => setFastTranslateTarget(null)}
            onHighlight={
              onSaveHighlight
                ? () => {
                    onSaveHighlight(fastTranslateTarget.text, fastTranslateTarget.page);
                    setFastTranslateTarget(null);
                  }
                : undefined
            }
            onDeepExplain={() => {
              onOpenAiWithSelection(fastTranslateTarget.text, fastTranslateTarget.page, {
                action: 'explain',
                contextPassage: pageTextCacheRef.current.get(fastTranslateTarget.page),
              });
              setFastTranslateTarget(null);
            }}
          />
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

    </div>
  );
};
