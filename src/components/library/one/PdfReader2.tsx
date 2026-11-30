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
} from 'lucide-react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Book } from '../../../types/index.ts';
import { isBookRtl, type LibraryLocale } from './libraryTypes.ts';
import { loadLocalBookBinary } from './libraryStorage.ts';

if (typeof window !== 'undefined' && !GlobalWorkerOptions.workerSrc) {
  GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
}

type PdfThemeMode = 'day' | 'paper' | 'night';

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

export interface PdfReader2Props {
  book: Book;
  pdfUrl?: string;
  locale: LibraryLocale;
  initialPage?: number;
  hasTextFallback?: boolean;
  onSwitchToTextView?: () => void;
  onClose: () => void;
  onProgressChange?: (pageNumber: number, totalPages: number) => void;
  onOpenAiWithSelection: (selectedText: string, pageNumber: number) => void;
  onTogglePageBookmark?: (pageNumber: number, excerpt: string) => void;
  bookmarkedPages?: number[];
}

interface CachedPageBitmap {
  canvas: HTMLCanvasElement;
  w: number;
  h: number;
  dpr: number;
}

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  theme: PdfThemeMode;
  shouldRender: boolean;
  bitmapCache: Map<string, CachedPageBitmap>;
  pageTextCache: Map<number, string>;
  onPageRendered?: (pageNumber: number) => void;
  onTextSelected: (text: string, pageNumber: number) => void;
}

function getTargetDpr(): number {
  if (typeof window === 'undefined') return 1;
  const raw = window.devicePixelRatio || 1;
  const isCompact = window.innerWidth < 768;
  return Math.min(isCompact ? 1.5 : 2, raw);
}

function putBitmapCache(
  cache: Map<string, CachedPageBitmap>,
  key: string,
  entry: CachedPageBitmap,
  maxEntries = 8
): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, entry);
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) break;
    const evicted = cache.get(oldestKey);
    cache.delete(oldestKey);
    if (evicted) {
      evicted.canvas.width = 0;
      evicted.canvas.height = 0;
    }
  }
}

const PdfPageCanvas: React.FC<PdfPageCanvasProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    scale,
    theme,
    shouldRender,
    bitmapCache,
    pageTextCache,
    onPageRendered,
    onTextSelected,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [dimensions, setDimensions] = useState<{ w: number; h: number }>({ w: 612 * scale, h: 792 * scale });
    const [textSpans, setTextSpans] = useState<PdfTextSpan[]>([]);
    const [rendered, setRendered] = useState(false);

    useEffect(() => {
      if (!shouldRender) {
        setRendered(false);
        setTextSpans([]);
        return;
      }

      let cancelled = false;
      let renderTask: any = null;
      let idleTimer: number | null = null;

      const dpr = getTargetDpr();
      const cacheKey = `${pageNumber}@${scale.toFixed(2)}@${dpr.toFixed(2)}`;

      const scheduleTextLayer = (page: any, viewport: any) => {
        idleTimer = window.setTimeout(async () => {
          if (cancelled) return;
          try {
            const tc = await page.getTextContent();
            if (cancelled) return;
            const spans: PdfTextSpan[] = [];
            const plainParts: string[] = [];
            for (const raw of tc.items as any[]) {
              const str = typeof raw?.str === 'string' ? raw.str : '';
              if (!str.trim() || !Array.isArray(raw.transform)) continue;
              plainParts.push(str);
              const tx = raw.transform;
              const [vx, vy] = viewport.convertToViewportPoint(tx[4], tx[5]);
              const fontSizePx = Math.max(8, Math.hypot(tx[2], tx[3]) * scale);
              spans.push({
                str,
                leftPct: (vx / viewport.width) * 100,
                topPct: ((vy - fontSizePx * 0.85) / viewport.height) * 100,
                fontSizePx,
              });
            }
            if (!pageTextCache.has(pageNumber)) {
              pageTextCache.set(pageNumber, plainParts.join(' ').replace(/\s+/g, ' ').trim());
            }
            if (!cancelled) setTextSpans(spans);
          } catch {
            if (!cancelled) setTextSpans([]);
          }
        }, 45);
      };

      (async () => {
        try {
          const cached = bitmapCache.get(cacheKey);
          const canvas = canvasRef.current;
          if (cached && canvas) {
            setDimensions({ w: cached.w, h: cached.h });
            canvas.width = cached.canvas.width;
            canvas.height = cached.canvas.height;
            canvas.style.width = `${cached.w}px`;
            canvas.style.height = `${cached.h}px`;
            const ctx = canvas.getContext('2d', { alpha: false });
            if (ctx) {
              ctx.setTransform(1, 0, 0, 1, 0, 0);
              ctx.drawImage(cached.canvas, 0, 0);
            }
            setRendered(true);
            onPageRendered?.(pageNumber);

            // Lazily hydrate selectable text overlay without blocking instant canvas blit
            const page = await pdfDoc.getPage(pageNumber);
            if (!cancelled) {
              const viewport = page.getViewport({ scale });
              scheduleTextLayer(page, viewport);
            }
            return;
          }

          setRendered(false);
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;

          const viewport = page.getViewport({ scale });
          const cssWidth = Math.max(1, Math.round(viewport.width));
          const cssHeight = Math.max(1, Math.round(viewport.height));
          const pixelWidth = Math.max(1, Math.floor(cssWidth * dpr));
          const pixelHeight = Math.max(1, Math.floor(cssHeight * dpr));
          setDimensions({ w: cssWidth, h: cssHeight });

          const activeCanvas = canvasRef.current;
          if (!activeCanvas) return;
          activeCanvas.width = pixelWidth;
          activeCanvas.height = pixelHeight;
          activeCanvas.style.width = `${cssWidth}px`;
          activeCanvas.style.height = `${cssHeight}px`;

          const ctx = activeCanvas.getContext('2d', { alpha: false });
          if (!ctx) return;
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

          // Snapshot rendered canvas into fast LRU cache for instant revisit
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

          setRendered(true);
          onPageRendered?.(pageNumber);
          scheduleTextLayer(page, viewport);
        } catch {
          // Render cancelled on rapid page turn or zoom
        }
      })();

      return () => {
        cancelled = true;
        if (idleTimer !== null) window.clearTimeout(idleTimer);
        try {
          renderTask?.cancel?.();
        } catch {}
      };
    }, [bitmapCache, onPageRendered, pageNumber, pageTextCache, pdfDoc, scale, shouldRender]);

    const handleMouseUp = () => {
      const sel = window.getSelection?.()?.toString()?.trim();
      if (sel && sel.length >= 2) {
        onTextSelected(sel, pageNumber);
      }
    };

    return (
      <div
        onMouseUp={handleMouseUp}
        onTouchEnd={handleMouseUp}
        className="relative mx-auto my-3 select-text overflow-hidden rounded-[4px] bg-white shadow-[0_2px_14px_rgba(0,0,0,0.09)]"
        style={{
          width: `${Math.round(dimensions.w)}px`,
          height: `${Math.round(dimensions.h)}px`,
          filter:
            theme === 'night'
              ? 'invert(0.88) hue-rotate(180deg) contrast(0.94)'
              : theme === 'paper'
                ? 'sepia(0.14) contrast(0.98)'
                : undefined,
        }}
      >
        <canvas ref={canvasRef} className="block" />
        {rendered && textSpans.length > 0 && (
          <div className="absolute inset-0 overflow-hidden" aria-label={`Page ${pageNumber} text layer`}>
            {textSpans.map((sp, idx) => (
              <span
                key={idx}
                className="absolute whitespace-pre text-transparent selection:bg-[#D9A76A]/40 cursor-text"
                style={{
                  left: `${sp.leftPct}%`,
                  top: `${sp.topPct}%`,
                  fontSize: `${sp.fontSizePx}px`,
                  lineHeight: 1.05,
                }}
              >
                {sp.str}
              </span>
            ))}
          </div>
        )}
        {!rendered && shouldRender && (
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

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(Math.max(1, initialPage));
  const [pageInput, setPageInput] = useState(String(Math.max(1, initialPage)));
  const [viewMode, setViewMode] = useState<'single' | 'scroll'>('single');
  const [zoom, setZoom] = useState(1.1);
  const [theme, setTheme] = useState<PdfThemeMode>('paper');
  const [isScannedNotice, setIsScannedNotice] = useState(false);

  const [outline, setOutline] = useState<PdfOutlineNode[]>([]);
  const [showToc, setShowToc] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<PdfSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedSnippet, setSelectedSnippet] = useState<{ text: string; page: number } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const pageTextCacheRef = useRef<Map<number, string>>(new Map());
  const bitmapCacheRef = useRef<Map<string, CachedPageBitmap>>(new Map());
  const touchStartXRef = useRef<number | null>(null);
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

  // Auto-fit initial zoom to viewport width
  useEffect(() => {
    const computeFitScale = () => {
      const width = containerRef.current?.clientWidth || window.innerWidth;
      const target = width < 640 ? (width - 24) / 612 : Math.min(1.35, Math.max(0.85, (width - 96) / 640));
      setZoom(Number(target.toFixed(2)));
    };
    computeFitScale();
  }, []);

  // Load PDF document — prefer instant local RAM/IndexedDB binary FIRST, fall back to range-streamed URL
  useEffect(() => {
    let cancelled = false;
    let activeDoc: PDFDocumentProxy | null = null;
    let bgTimer: number | null = null;
    setLoading(true);
    setError(null);
    setOutline([]);
    setIsScannedNotice(false);
    pageTextCacheRef.current.clear();
    for (const entry of bitmapCacheRef.current.values()) {
      entry.canvas.width = 0;
      entry.canvas.height = 0;
    }
    bitmapCacheRef.current.clear();
    lastReportedRef.current = null;

    (async () => {
      try {
        let task: ReturnType<typeof getDocument>;
        const localBin = await loadLocalBookBinary(book.id);
        const commonOpts = {
          cMapUrl: '/pdfjs-assets/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/pdfjs-assets/standard_fonts/',
          wasmUrl: '/pdfjs-assets/wasm/',
          iccUrl: '/pdfjs-assets/iccs/',
        };
        if (localBin?.data) {
          // 0ms RAM / ~15ms IndexedDB open — never re-download an already-local PDF!
          task = getDocument({
            data: new Uint8Array(localBin.data.slice(0)),
            ...commonOpts,
          });
        } else if (pdfUrl) {
          task = getDocument({
            url: pdfUrl,
            withCredentials: true,
            rangeChunkSize: 262144,
            disableAutoFetch: true,
            disableStream: false,
            ...commonOpts,
          });
        } else {
          const curLocale = localeRef.current;
          throw new Error(
            curLocale === 'en'
              ? 'PDF file source is unavailable.'
              : curLocale === 'ar'
                ? 'مصدر ملف PDF غير متاح.'
                : 'PDF 文件源不可用。'
          );
        }

        const doc = await task.promise;
        activeDoc = doc;
        if (cancelled) {
          await (doc as any).destroy?.();
          return;
        }
        const start = Math.min(Math.max(1, initialPageRef.current), doc.numPages);
        // Auto-fit zoom to actual page width (scanned books often have custom widths)
        try {
          const firstPage = await doc.getPage(start);
          const baseVp = firstPage.getViewport({ scale: 1 });
          if (baseVp.width > 50 && !cancelled) {
            const availW = Math.max(280, (containerRef.current?.clientWidth || window.innerWidth) - (window.innerWidth < 640 ? 24 : 80));
            const fit = Math.min(window.innerWidth < 640 ? 1.5 : 1.45, Math.max(0.45, availW / baseVp.width));
            setZoom(Number(fit.toFixed(2)));
          }
        } catch {}
        if (cancelled) return;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setCurrentPage(start);
        setPageInput(String(start));
        // Unblock Page 1 rendering IMMEDIATELY — never block on outline or text probes
        setLoading(false);

        // Defer scanned-PDF probe and outline extraction into non-blocking background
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
                  const tc = await pg.getTextContent();
                  txt = tc.items.map((it: any) => (typeof it?.str === 'string' ? it.str : '')).join(' ').trim();
                  pageTextCacheRef.current.set(p, txt);
                } catch {
                  txt = '';
                }
              }
              textChars += txt.length;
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
        }, 180);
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
      for (const entry of bitmapCacheRef.current.values()) {
        entry.canvas.width = 0;
        entry.canvas.height = 0;
      }
      bitmapCacheRef.current.clear();
      try {
        void (activeDoc as any)?.destroy?.();
      } catch {}
    };
  }, [book.id, pdfUrl]);

  // Debounced, deduplicated progress reporting (uses ref to prevent re-render loops)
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

  // Background pre-render next & previous page into offscreen bitmap cache for instant page turns
  const activePdfDocRef = useRef<PDFDocumentProxy | null>(null);
  useEffect(() => {
    activePdfDocRef.current = pdfDoc;
    return () => {
      if (activePdfDocRef.current === pdfDoc) activePdfDocRef.current = null;
    };
  }, [pdfDoc]);

  const prefetchInFlightRef = useRef<Set<string>>(new Set());

  const prefetchAdjacentPages = useCallback(
    (renderedPage: number) => {
      if (!pdfDoc || numPages <= 1) return;
      const targetDoc = pdfDoc;
      const dpr = getTargetDpr();
      const targets = [renderedPage + 1, renderedPage - 1].filter((p) => p >= 1 && p <= numPages);
      for (const pNum of targets) {
        const key = `${pNum}@${zoom.toFixed(2)}@${dpr.toFixed(2)}`;
        if (bitmapCacheRef.current.has(key) || prefetchInFlightRef.current.has(key)) continue;
        prefetchInFlightRef.current.add(key);
        window.setTimeout(async () => {
          try {
            if (activePdfDocRef.current !== targetDoc) return;
            if (bitmapCacheRef.current.has(key)) return;
            const pg = await targetDoc.getPage(pNum);
            if (activePdfDocRef.current !== targetDoc) return;
            const vp = pg.getViewport({ scale: zoom });
            const cssWidth = Math.max(1, Math.round(vp.width));
            const cssHeight = Math.max(1, Math.round(vp.height));
            const pixelWidth = Math.max(1, Math.floor(cssWidth * dpr));
            const pixelHeight = Math.max(1, Math.floor(cssHeight * dpr));
            const offscreen = document.createElement('canvas');
            offscreen.width = pixelWidth;
            offscreen.height = pixelHeight;
            const octx = offscreen.getContext('2d', { alpha: false });
            if (!octx) return;
            octx.setTransform(1, 0, 0, 1, 0, 0);
            octx.imageSmoothingEnabled = true;
            octx.imageSmoothingQuality = 'high';
            octx.fillStyle = '#FFFFFF';
            octx.fillRect(0, 0, pixelWidth, pixelHeight);
            const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;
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
              dpr,
            });
          } catch {
            // Prefetch is best-effort
          } finally {
            prefetchInFlightRef.current.delete(key);
          }
        }, pNum === renderedPage + 1 ? 80 : 220);
      }
    },
    [numPages, pdfDoc, zoom]
  );

  const handleTextSelected = useCallback((txt: string, p: number) => {
    setSelectedSnippet({ text: txt, page: p });
  }, []);

  const goToPage = useCallback(
    (p: number) => {
      if (numPages <= 0) return;
      const clamped = Math.min(numPages, Math.max(1, Math.floor(p)));
      setCurrentPage(clamped);
      if (viewMode === 'scroll') {
        const el = document.getElementById(`pdf-page-anchor-${clamped}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [numPages, viewMode]
  );

  // Keyboard navigation (RTL-aware)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        if (showSearch) setShowSearch(false);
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
  }, [currentPage, goToPage, rtl, selectedSnippet, showSearch, showToc]);

  // In-PDF full-text search across pages
  const runPdfSearch = useCallback(async () => {
    if (!pdfDoc || !searchQuery.trim()) {
      setSearchHits([]);
      return;
    }
    const q = searchQuery.trim().toLowerCase();
    setSearching(true);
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
          pg.cleanup();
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
    setSearching(false);
  }, [numPages, pdfDoc, searchQuery]);

  const themeBg =
    theme === 'night'
      ? 'bg-[#141413] text-[#E4DFD6]'
      : theme === 'paper'
        ? 'bg-[#EFEBE2] text-[#1E1D1B]'
        : 'bg-[#F5F5F4] text-[#1E1D1B]';

  const chromeBg =
    theme === 'night'
      ? 'bg-[#1B1A18]/95 border-[#2B2925] text-[#E4DFD6]'
      : 'bg-[#FAF8F4]/95 border-[#E5DFD5] text-[#1E1D1B]';

  const visibleScrollPages = useMemo(() => {
    if (viewMode === 'single') return [currentPage];
    return Array.from({ length: numPages }, (_, i) => i + 1);
  }, [currentPage, numPages, viewMode]);

  const isBookmarked = bookmarkedPages.includes(currentPage);

  return (
    <div dir={uiRtl ? 'rtl' : 'ltr'} className={`fixed inset-0 z-[120] flex flex-col ${themeBg}`}>
      {/* Quiet Top Bar */}
      <header className={`min-h-14 pt-[env(safe-area-inset-top)] px-3 sm:px-5 border-b flex items-center justify-between gap-2 shrink-0 backdrop-blur-md ${chromeBg}`}>
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="Back"
          >
            <ArrowLeft className={`w-4 h-4 ${uiRtl ? 'rotate-180' : ''}`} />
          </button>
          <div className="min-w-0">
            <h1 className="text-[14px] font-medium truncate">{book.title}</h1>
            <p className="text-[11px] opacity-60 truncate">
              PDF {numPages > 0 ? `· ${currentPage} / ${numPages}` : ''}
              {isScannedNotice
                ? locale === 'en'
                  ? ' · Original Page Scan'
                  : locale === 'ar'
                    ? ' · نسخة مصوّرة أصلية'
                    : ' · 原版扫描页'
                : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5">
          {hasTextFallback && onSwitchToTextView && (
            <button
              type="button"
              onClick={onSwitchToTextView}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] border border-current/15 hover:bg-black/5 dark:hover:bg-white/10"
            >
              <FileText className="w-3.5 h-3.5" />
              {locale === 'en' ? 'Text View' : locale === 'ar' ? 'عرض نصي' : '切换文字版'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setViewMode((m) => (m === 'single' ? 'scroll' : 'single'))}
            title={viewMode === 'single' ? 'Continuous scroll' : 'Single page'}
            className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
          >
            {viewMode === 'single' ? <Rows3 className="w-4 h-4" /> : <Square className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
            aria-label="Zoom out"
            className="hidden sm:flex w-9 h-9 rounded-lg items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
            aria-label="Zoom in"
            className="hidden sm:flex w-9 h-9 rounded-lg items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setShowSearch((v) => !v);
              setShowToc(false);
            }}
            aria-label="Search PDF"
            className={`w-9 h-9 rounded-lg flex items-center justify-center ${
              showSearch ? 'bg-[#9B5B2E]/15 text-[#9B5B2E]' : 'hover:bg-black/5 dark:hover:bg-white/10'
            }`}
          >
            <Search className="w-4 h-4" />
          </button>
          {outline.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setShowToc((v) => !v);
                setShowSearch(false);
              }}
              aria-label="Contents"
              className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                showToc ? 'bg-[#9B5B2E]/15 text-[#9B5B2E]' : 'hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              <ListTree className="w-4 h-4" />
            </button>
          )}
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
              className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                isBookmarked ? 'text-[#9B5B2E]' : 'hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              <Bookmark className={`w-4 h-4 ${isBookmarked ? 'fill-current' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setTheme((m) => (m === 'paper' ? 'night' : m === 'night' ? 'day' : 'paper'))}
            aria-label="Theme"
            className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
          >
            {theme === 'night' ? <Moon className="w-4 h-4" /> : theme === 'day' ? <Sun className="w-4 h-4" /> : <BookOpen className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => {
              const pageTxt = selectedSnippet?.text || (pageTextCacheRef.current.get(currentPage) || '').slice(0, 1500);
              onOpenAiWithSelection(pageTxt || book.title, currentPage);
            }}
            aria-label="ONE AI Reading Assistant"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#8A5A32] dark:text-[#D5A776] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Sparkles className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="relative flex-1 flex overflow-hidden">
        {/* Optional TOC / Search Drawer */}
        {(showToc || showSearch) && (
          <aside className={`w-72 max-w-[85vw] border-e shrink-0 flex flex-col z-20 ${chromeBg}`}>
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
                      onClick={() => goToPage(hit.pageNumber)}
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
                          ? 'This scanned PDF does not contain an embedded text layer.'
                          : locale === 'ar'
                            ? 'هذا الملف مصوّر ولا يحتوي على طبقة نصية قابلة للبحث.'
                            : '该扫描版 PDF 不含内嵌文本层，无法检索文字。'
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

        {/* PDF Canvas Viewport */}
        <div
          ref={containerRef}
          onTouchStart={(e) => {
            if (viewMode === 'single' && e.touches.length === 1) {
              touchStartXRef.current = e.touches[0].clientX;
            }
          }}
          onTouchEnd={(e) => {
            if (viewMode === 'single' && touchStartXRef.current !== null && e.changedTouches.length === 1) {
              const dx = e.changedTouches[0].clientX - touchStartXRef.current;
              touchStartXRef.current = null;
              if (Math.abs(dx) > 56) {
                const nextDelta = dx < 0 ? 1 : -1;
                goToPage(currentPage + (rtl ? -nextDelta : nextDelta));
              }
            }
          }}
          className="flex-1 overflow-auto px-3 py-4"
        >
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 opacity-70">
              <Loader2 className="w-6 h-6 animate-spin" />
              <span className="text-[13px]">
                {locale === 'en' ? 'Opening PDF…' : locale === 'ar' ? 'جارٍ فتح ملف PDF…' : '正在打开 PDF 文档…'}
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
          ) : pdfDoc ? (
            <div className="flex flex-col items-center">
              {visibleScrollPages.map((pg) => {
                // Sliding-window rendering: mount canvases only within +-2 pages of currentPage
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
                      pdfDoc={pdfDoc}
                      pageNumber={pg}
                      scale={zoom}
                      theme={theme}
                      shouldRender={inWindow}
                      bitmapCache={bitmapCacheRef.current}
                      pageTextCache={pageTextCacheRef.current}
                      onPageRendered={prefetchAdjacentPages}
                      onTextSelected={handleTextSelected}
                    />
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Quiet contextual selection pill */}
        {selectedSnippet && (
          <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#1E1D1B] text-[#FAF8F4] shadow-xl">
            <button
              type="button"
              onClick={() => {
                onOpenAiWithSelection(selectedSnippet.text, selectedSnippet.page);
                setSelectedSnippet(null);
              }}
              className="inline-flex items-center gap-1.5 text-[12.5px] font-medium"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#E3B783]" />
              {locale === 'en' ? 'Ask ONE AI' : locale === 'ar' ? 'اسأل مساعد ONE' : 'ONE AI 解读选段'}
            </button>
            <button
              type="button"
              onClick={() => setSelectedSnippet(null)}
              className="opacity-60 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Quiet Bottom Page Scrubber */}
      {numPages > 0 && (
        <footer className={`min-h-[52px] pb-[env(safe-area-inset-bottom)] px-4 py-1.5 border-t flex items-center justify-between gap-3 shrink-0 ${chromeBg}`}>
          <button
            type="button"
            onClick={() => goToPage(rtl ? currentPage + 1 : currentPage - 1)}
            disabled={rtl ? currentPage >= numPages : currentPage <= 1}
            className="w-9 h-9 rounded-lg flex items-center justify-center disabled:opacity-30 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="flex-1 flex items-center gap-3 max-w-lg mx-auto">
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
                className="w-11 px-1.5 py-0.5 rounded border border-current/15 bg-transparent text-center text-[12px] outline-none"
              />
              <span className="opacity-60">/ {numPages}</span>
            </form>
          </div>

          <button
            type="button"
            onClick={() => goToPage(rtl ? currentPage - 1 : currentPage + 1)}
            disabled={rtl ? currentPage <= 1 : currentPage >= numPages}
            className="w-9 h-9 rounded-lg flex items-center justify-center disabled:opacity-30 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </footer>
      )}
    </div>
  );
};
