import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  BookOpen,
  Crop,
  Focus,
  Highlighter,
  LayoutGrid,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

export type PdfOriginalLayout = 'single' | 'spread' | 'scroll';
export type PdfZoomPreset = 'fit-width' | 'fit-page' | 'manual';
export type PdfPaperFilter = 'original' | 'parchment' | 'sage' | 'midnight';
export type HighlightColorId = 'amber' | 'sky' | 'emerald' | 'rose';

export interface PdfOriginalStageProps {
  pdf: PDFDocumentProxy;
  bookKey?: string;
  pageCount: number;
  pageNumber: number;
  layout: PdfOriginalLayout;
  isRtl: boolean;
  isDarkTheme: boolean;
  isZh: boolean;
  searchQuery?: string;
  palette: {
    bg: string;
    paper: string;
    surface: string;
    ink: string;
    muted: string;
    border: string;
    isDark: boolean;
  };
  chromeVisible: boolean;
  onPageChange: (nextPage: number) => void;
  onToggleChrome: () => void;
  onTextSelectionChange?: (selectedText: string) => void;
}

interface PageBaseMetric {
  width: number;
  height: number;
}

interface CropBounds {
  left: number;   // 0..0.35
  right: number;  // 0..0.35
  top: number;    // 0..0.35
  bottom: number; // 0..0.35
}

interface CachedPageBitmap {
  canvas: HTMLCanvasElement;
  cssWidth: number;
  cssHeight: number;
  pixelWidth: number;
  pixelHeight: number;
  cropBounds?: CropBounds;
}

interface PdfLinkHotspot {
  id: string;
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  url?: string;
  dest?: string | unknown[];
}

interface PageHighlightBox {
  id: string;
  pageNumber: number;
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  color: HighlightColorId;
  note?: string;
  createdAt: number;
}

const DEFAULT_PAGE_WIDTH = 595;
const DEFAULT_PAGE_HEIGHT = 842;
const MAX_LRU_CACHED_PAGES = 16;

const HIGHLIGHT_STYLES: Record<HighlightColorId, { fill: string; border: string; dot: string; labelZh: string }> = {
  amber: {
    fill: 'rgba(217, 164, 91, 0.34)',
    border: 'rgba(176, 122, 46, 0.55)',
    dot: '#B07A2E',
    labelZh: '琥珀黄',
  },
  sky: {
    fill: 'rgba(198,204,213, 0.28)',
    border: 'rgba(178,58,38, 0.55)',
    dot: '#2B2B2E',
    labelZh: '晴空蓝',
  },
  emerald: {
    fill: 'rgba(127, 163, 114, 0.28)',
    border: 'rgba(74, 103, 65, 0.55)',
    dot: '#4A6741',
    labelZh: '翡翠绿',
  },
  rose: {
    fill: 'rgba(224, 104, 74, 0.28)',
    border: 'rgba(158, 59, 46, 0.55)',
    dot: '#9E3B2E',
    labelZh: '珊瑚红',
  },
};

function computeSafeDpr(cssWidth: number, cssHeight: number): number {
  const isCompactMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  const maxDpr = isCompactMobile ? 2.25 : 3.0;
  const deviceDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  // Supersample at least 1.75x on desktop (and 1.5x on mobile) so thin CJK/Arabic/serif strokes stay razor-sharp
  const rawDpr = Math.min(Math.max(isCompactMobile ? 1.5 : 1.75, deviceDpr), maxDpr);
  const maxPixels = isCompactMobile ? 5_400_000 : 10_400_000;
  const desiredPixels = cssWidth * cssHeight * rawDpr * rawDpr;
  if (desiredPixels <= maxPixels) return rawDpr;
  return Math.max(1, Math.sqrt(maxPixels / Math.max(1, cssWidth * cssHeight)));
}

function makeCacheKey(pageNumber: number, scale: number, rotation: number): string {
  return `${pageNumber}@${scale.toFixed(2)}@r${rotation}`;
}

function putLruCache(
  cache: Map<string, CachedPageBitmap>,
  key: string,
  value: CachedPageBitmap
) {
  if (cache.has(key)) {
    const prev = cache.get(key);
    cache.delete(key);
    if (prev && prev.canvas !== value.canvas) {
      prev.canvas.width = 0;
      prev.canvas.height = 0;
    }
  }
  cache.set(key, value);
  while (cache.size > MAX_LRU_CACHED_PAGES) {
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

function getLruCache(
  cache: Map<string, CachedPageBitmap>,
  key: string
): CachedPageBitmap | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function clearLruCache(cache: Map<string, CachedPageBitmap>) {
  cache.forEach((entry) => {
    entry.canvas.width = 0;
    entry.canvas.height = 0;
  });
  cache.clear();
}

/**
 * Fast strided pixel-margin scanner for Smart Auto-Crop ("智能裁边").
 * Detects excess white print margins safely without clipping headings or page numbers.
 */
function detectCanvasCropBounds(canvas: HTMLCanvasElement): CropBounds | undefined {
  try {
    const w = canvas.width;
    const h = canvas.height;
    if (w < 40 || h < 40) return undefined;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return undefined;
    const img = ctx.getImageData(0, 0, w, h).data;
    const stepX = Math.max(2, Math.floor(w / 180));
    const stepY = Math.max(2, Math.floor(h / 240));
    const threshold = 242;

    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;
    let inkHits = 0;

    for (let y = 0; y < h; y += stepY) {
      const rowOffset = y * w * 4;
      for (let x = 0; x < w; x += stepX) {
        const idx = rowOffset + x * 4;
        const r = img[idx];
        const g = img[idx + 1];
        const b = img[idx + 2];
        if (r < threshold || g < threshold || b < threshold) {
          inkHits++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (inkHits < 12 || maxX <= minX || maxY <= minY) return undefined;

    const padX = 0.028;
    const padY = 0.025;
    const left = Math.max(0, Math.min(0.24, minX / w - padX));
    const right = Math.max(0, Math.min(0.24, 1 - maxX / w - padX));
    const top = Math.max(0, Math.min(0.2, minY / h - padY));
    const bottom = Math.max(0, Math.min(0.2, 1 - maxY / h - padY));

    // Only apply crop if meaningful whitespace exists (>= 6% total horizontal gain)
    if (left + right < 0.06 && top + bottom < 0.06) return undefined;
    return { left, right, top, bottom };
  } catch {
    return undefined;
  }
}

function buildPaperCanvasFilter(paperFilter: PdfPaperFilter, scanEnhance: boolean): string | undefined {
  const parts: string[] = [];
  if (paperFilter === 'midnight') {
    parts.push('invert(0.89) hue-rotate(180deg)');
    parts.push(scanEnhance ? 'contrast(1.18) brightness(1.03)' : 'contrast(1.05)');
  } else if (paperFilter === 'parchment') {
    parts.push('sepia(0.22) brightness(0.97)');
    parts.push(scanEnhance ? 'contrast(1.18) saturate(0.95)' : 'contrast(1.03)');
  } else if (paperFilter === 'sage') {
    parts.push('sepia(0.14) hue-rotate(62deg) saturate(0.82) brightness(0.96)');
    parts.push(scanEnhance ? 'contrast(1.18)' : 'contrast(1.02)');
  } else if (scanEnhance) {
    parts.push('contrast(1.22) brightness(1.01)');
  }
  return parts.length > 0 ? parts.join(' ') : undefined;
}

function paperBaseBg(paperFilter: PdfPaperFilter): string {
  if (paperFilter === 'midnight') return '#1c1813';
  if (paperFilter === 'parchment') return '#f6efe0';
  if (paperFilter === 'sage') return '#eaf2e9';
  return '#FFFFFF';
}

function loadSavedHighlights(storageKey: string): PageHighlightBox[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Low-resolution lazy thumbnail tile for the visual page filmstrip drawer.
 */
const PdfThumbnailTile: React.FC<{
  pdf: PDFDocumentProxy;
  pageNumber: number;
  rotation: number;
  active: boolean;
  paperFilter: PdfPaperFilter;
  isDark: boolean;
  highlightCount: number;
  onSelect: (p: number) => void;
}> = React.memo(({ pdf, pageNumber, rotation, active, paperFilter, isDark, highlightCount, onSelect }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let task: RenderTask | undefined;
    setLoaded(false);

    pdf
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled || !canvasRef.current) return;
        const base = page.getViewport({ scale: 1, rotation });
        const targetW = 92;
        const scale = targetW / Math.max(1, base.width);
        const vp = page.getViewport({ scale, rotation });
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        canvas.width = Math.max(1, Math.floor(vp.width * dpr));
        canvas.height = Math.max(1, Math.floor(vp.height * dpr));
        canvas.style.width = `${Math.floor(vp.width)}px`;
        canvas.style.height = `${Math.floor(vp.height)}px`;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;
        task = page.render({ canvas, canvasContext: ctx, viewport: vp, transform });
        return task.promise.then(() => {
          if (!cancelled) setLoaded(true);
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {}
    };
  }, [pdf, pageNumber, rotation]);

  const filterCss = buildPaperCanvasFilter(paperFilter, false);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onSelect(pageNumber);
      }}
      className={`group flex shrink-0 flex-col items-center gap-1.5 rounded-xl p-1.5 transition cursor-pointer ${
        active
          ? 'bg-[var(--i2-brand-soft)] ring-1 ring-[var(--i2-brand)] shadow-[var(--i2-shadow-sm)]'
          : isDark
            ? 'hover:bg-[var(--i2-fill)]'
            : 'hover:bg-[var(--i2-brand-soft)]'
      }`}
    >
      <div
        className="relative flex min-h-[118px] min-w-[92px] items-center justify-center overflow-hidden rounded-md border"
        style={{
          borderColor: active
            ? 'rgba(198,204,213, 0.7)'
            : isDark
              ? 'rgba(184, 174, 151, 0.2)'
              : 'rgba(178,58,38, 0.2)',
          backgroundColor: paperBaseBg(paperFilter),
        }}
      >
        <canvas
          ref={canvasRef}
          className={`block transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`}
          style={filterCss ? { filter: filterCss } : undefined}
        />
        {!loaded && <Loader2 className="absolute h-4 w-4 animate-spin text-sky-400/70" />}
        {highlightCount > 0 && (
          <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-amber-400 shadow" />
        )}
      </div>
      <span
        className={`text-[10px] tabular-nums font-medium ${
          active ? 'text-cyan-400' : isDark ? 'text-slate-300/80' : 'text-slate-600'
        }`}
      >
        {pageNumber}
      </span>
    </button>
  );
});

PdfThumbnailTile.displayName = 'PdfThumbnailTile';

/**
 * Single authentic PDF page tile:
 * - Instant <1ms blit from 16-page LRU offscreen bitmap cache
 * - Retina HiDPI Canvas (up to 3.0x DPR desktop / 2.2x mobile)
 * - Smart Auto-Crop whitespace trimming (1:1 synced with TextLayer & links)
 * - Optical Paper Filters + Scan Clarity Enhancement
 * - Interactive Area Highlights & Margin Notes layer
 * - Pixel-aligned PDF.js TextLayer + Clickable Internal Links
 */
const PdfOriginalPageTile: React.FC<{
  pdf: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  rotation: number;
  shouldRender: boolean;
  placeholderWidth: number;
  placeholderHeight: number;
  paperFilter: PdfPaperFilter;
  scanEnhance: boolean;
  autoCrop: boolean;
  highlightToolActive: boolean;
  activeHighlightColor: HighlightColorId;
  pageHighlights: PageHighlightBox[];
  searchQuery?: string;
  borderColor: string;
  mutedColor: string;
  isZh: boolean;
  bitmapCacheRef: React.MutableRefObject<Map<string, CachedPageBitmap>>;
  onMeasured?: (pageNumber: number, baseWidth: number, baseHeight: number) => void;
  onJumpToPage?: (targetPage: number) => void;
  onAddHighlight: (box: Omit<PageHighlightBox, 'id' | 'createdAt'>) => void;
  onDeleteHighlight: (id: string) => void;
}> = React.memo(
  ({
    pdf,
    pageNumber,
    scale,
    rotation,
    shouldRender,
    placeholderWidth,
    placeholderHeight,
    paperFilter,
    scanEnhance,
    autoCrop,
    highlightToolActive,
    activeHighlightColor,
    pageHighlights,
    searchQuery,
    borderColor,
    mutedColor,
    isZh,
    bitmapCacheRef,
    onMeasured,
    onJumpToPage,
    onAddHighlight,
    onDeleteHighlight,
  }) => {
    const innerLayerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const textLayerRef = useRef<HTMLDivElement>(null);
    const [rendering, setRendering] = useState(false);
    const [renderError, setRenderError] = useState(false);
    const [pageDims, setPageDims] = useState<{ width: number; height: number } | null>(null);
    const [cropBounds, setCropBounds] = useState<CropBounds | undefined>(undefined);
    const [links, setLinks] = useState<PdfLinkHotspot[]>([]);
    const [retryTick, setRetryTick] = useState(0);

    // Interactive drag-to-highlight state
    const [draftBox, setDraftBox] = useState<{
      startX: number;
      startY: number;
      currX: number;
      currY: number;
    } | null>(null);

    const applySearchHighlights = useCallback((container: HTMLDivElement | null, query: string) => {
      if (!container) return;
      const needle = query.trim().toLowerCase();
      const spans = container.querySelectorAll('span');
      spans.forEach((span) => {
        if (!needle) {
          if (span.hasAttribute('data-search-hit')) {
            span.removeAttribute('data-search-hit');
          }
          return;
        }
        const txt = (span.textContent || '').toLowerCase();
        if (txt && txt.includes(needle)) {
          span.setAttribute('data-search-hit', 'true');
        } else if (span.hasAttribute('data-search-hit')) {
          span.removeAttribute('data-search-hit');
        }
      });
    }, []);

    useEffect(() => {
      applySearchHighlights(textLayerRef.current, searchQuery || '');
    }, [searchQuery, applySearchHighlights]);

    const handleInternalDestClick = useCallback(
      async (dest: string | unknown[]) => {
        if (!onJumpToPage) return;
        try {
          const resolved = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
          if (Array.isArray(resolved) && resolved[0]) {
            const pageIdx = await pdf.getPageIndex(resolved[0] as any);
            if (Number.isFinite(pageIdx)) {
              onJumpToPage(pageIdx + 1);
            }
          }
        } catch {
          // ignore unresolvable destination
        }
      },
      [pdf, onJumpToPage]
    );

    useEffect(() => {
      if (!shouldRender) {
        const canvas = canvasRef.current;
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        if (textLayerRef.current) {
          textLayerRef.current.replaceChildren();
        }
        setLinks([]);
        return;
      }

      let cancelled = false;
      let renderTask: RenderTask | undefined;
      let textLayerTask: TextLayer | undefined;

      const clampedScale = Math.max(0.35, Math.min(3.5, scale));
      const cacheKey = makeCacheKey(pageNumber, clampedScale, rotation);
      const cached = getLruCache(bitmapCacheRef.current, cacheKey);

      if (cached && canvasRef.current) {
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (ctx) {
          canvas.width = cached.pixelWidth;
          canvas.height = cached.pixelHeight;
          canvas.style.width = `${cached.cssWidth}px`;
          canvas.style.height = `${cached.cssHeight}px`;
          ctx.drawImage(cached.canvas, 0, 0);
          setPageDims({ width: cached.cssWidth, height: cached.cssHeight });
          setCropBounds(cached.cropBounds);
          setRendering(false);
          setRenderError(false);
        }
      } else {
        setRendering(true);
        setRenderError(false);
      }

      pdf
        .getPage(pageNumber)
        .then(async (page) => {
          if (cancelled) return;
          const baseViewport = page.getViewport({ scale: 1, rotation });
          onMeasured?.(pageNumber, baseViewport.width, baseViewport.height);

          const viewport = page.getViewport({ scale: clampedScale, rotation });
          const cssWidth = Math.max(1, Math.floor(viewport.width));
          const cssHeight = Math.max(1, Math.floor(viewport.height));
          setPageDims({ width: cssWidth, height: cssHeight });

          if (!cached) {
            const canvas = canvasRef.current;
            if (!canvas) return;
            const ctx = canvas.getContext('2d', { alpha: false });
            if (!ctx) return;

            const effectiveDpr = computeSafeDpr(cssWidth, cssHeight);
            const pixelWidth = Math.max(1, Math.floor(cssWidth * effectiveDpr));
            const pixelHeight = Math.max(1, Math.floor(cssHeight * effectiveDpr));

            canvas.width = pixelWidth;
            canvas.height = pixelHeight;
            canvas.style.width = `${cssWidth}px`;
            canvas.style.height = `${cssHeight}px`;

            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, pixelWidth, pixelHeight);
            ctx.restore();

            const transform = effectiveDpr !== 1 ? [effectiveDpr, 0, 0, effectiveDpr, 0, 0] : undefined;
            renderTask = page.render({ canvas, canvasContext: ctx, viewport, transform });
            await renderTask.promise;
            if (cancelled) return;

            const detectedCrop = detectCanvasCropBounds(canvas);
            setCropBounds(detectedCrop);

            try {
              const offscreen = document.createElement('canvas');
              offscreen.width = pixelWidth;
              offscreen.height = pixelHeight;
              const offCtx = offscreen.getContext('2d', { alpha: false });
              if (offCtx) {
                offCtx.drawImage(canvas, 0, 0);
                putLruCache(bitmapCacheRef.current, cacheKey, {
                  canvas: offscreen,
                  cssWidth,
                  cssHeight,
                  pixelWidth,
                  pixelHeight,
                  cropBounds: detectedCrop,
                });
              }
            } catch {
              // ignore memory limit on offscreen copy
            }
            setRendering(false);
          }

          // Render selectable & copyable PDF.js TextLayer 1:1 over canvas
          const textContainer = textLayerRef.current;
          if (textContainer) {
            textContainer.replaceChildren();
            textContainer.style.width = `${cssWidth}px`;
            textContainer.style.height = `${cssHeight}px`;
            textContainer.style.setProperty('--scale-factor', String(viewport.scale));
            textContainer.style.setProperty('--total-scale-factor', String(viewport.scale));
            textContainer.style.setProperty('--scale-round-x', '1px');
            textContainer.style.setProperty('--scale-round-y', '1px');
            try {
              const textContent = await page.getTextContent({ includeMarkedContent: false });
              if (cancelled || !textLayerRef.current) return;
              if (Array.isArray(textContent.items) && textContent.items.length > 0) {
                textLayerTask = new TextLayer({
                  textContentSource: textContent,
                  container: textContainer,
                  viewport,
                });
                await textLayerTask.render();
                if (!cancelled) {
                  applySearchHighlights(textContainer, searchQuery || '');
                }
              }
            } catch {
              // Scanned PDFs cleanly render canvas-only
            }
          }

          // Extract clickable internal/external link annotations cleanly
          try {
            const annots = await page.getAnnotations({ intent: 'display' });
            if (cancelled) return;
            const mapped: PdfLinkHotspot[] = [];
            for (let i = 0; i < annots.length; i++) {
              const a = annots[i] as any;
              if (a?.subtype !== 'Link' || !Array.isArray(a.rect) || a.rect.length !== 4) continue;
              if (!a.dest && !a.url) continue;
              const [x1, y1, x2, y2] = a.rect as [number, number, number, number];
              const [t0, t1, t2, t3, t4, t5] = viewport.transform;
              const p1x = t0 * x1 + t2 * y1 + t4;
              const p1y = t1 * x1 + t3 * y1 + t5;
              const p2x = t0 * x2 + t2 * y2 + t4;
              const p2y = t1 * x2 + t3 * y2 + t5;
              const minX = Math.min(p1x, p2x);
              const maxX = Math.max(p1x, p2x);
              const minY = Math.min(p1y, p2y);
              const maxY = Math.max(p1y, p2y);
              const wPct = ((maxX - minX) / Math.max(1, cssWidth)) * 100;
              const hPct = ((maxY - minY) / Math.max(1, cssHeight)) * 100;
              if (wPct < 0.5 || hPct < 0.4) continue;
              const safeUrl =
                typeof a.url === 'string' && /^https?:\/\//i.test(a.url) ? a.url : undefined;
              mapped.push({
                id: `${pageNumber}_lnk_${i}`,
                leftPct: (minX / Math.max(1, cssWidth)) * 100,
                topPct: (minY / Math.max(1, cssHeight)) * 100,
                widthPct: wPct,
                heightPct: hPct,
                url: safeUrl,
                dest: a.dest,
              });
            }
            setLinks(mapped);
          } catch {
            if (!cancelled) setLinks([]);
          }
        })
        .catch((err) => {
          if (cancelled) return;
          if (err?.name === 'RenderingCancelledException') return;
          setRenderError(true);
          setRendering(false);
        });

      return () => {
        cancelled = true;
        try {
          renderTask?.cancel();
        } catch {}
        try {
          textLayerTask?.cancel();
        } catch {}
      };
    }, [
      pdf,
      pageNumber,
      scale,
      rotation,
      shouldRender,
      retryTick,
      onMeasured,
      applySearchHighlights,
      searchQuery,
      bitmapCacheRef,
    ]);

    const displayW = pageDims?.width ?? placeholderWidth;
    const displayH = pageDims?.height ?? placeholderHeight;
    const filterCss = buildPaperCanvasFilter(paperFilter, scanEnhance);

    // Smart Auto-Crop geometry: scales inner page layer cleanly while keeping outer slot tidy
    const activeCrop = autoCrop && cropBounds ? cropBounds : null;
    const cropVisibleW = activeCrop ? Math.max(0.55, 1 - activeCrop.left - activeCrop.right) : 1;
    const cropVisibleH = activeCrop ? Math.max(0.55, 1 - activeCrop.top - activeCrop.bottom) : 1;
    const cropZoom = activeCrop ? Math.min(1.42, 1 / cropVisibleW) : 1;
    const frameW = Math.floor(displayW * (activeCrop ? cropVisibleW * cropZoom : 1));
    const frameH = Math.floor(displayH * (activeCrop ? cropVisibleH * cropZoom : 1));

    const handleHighlightPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!highlightToolActive) return;
      if ((e.target as HTMLElement)?.closest('[data-highlight-box="true"]')) return;
      const el = innerLayerRef.current;
      if (!el) return;
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100));
      const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100));
      setDraftBox({ startX: x, startY: y, currX: x, currY: y });
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    };

    const handleHighlightPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draftBox) return;
      const el = innerLayerRef.current;
      if (!el) return;
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100));
      const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100));
      setDraftBox((prev) => (prev ? { ...prev, currX: x, currY: y } : null));
    };

    const handleHighlightPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draftBox) return;
      e.stopPropagation();
      const leftPct = Math.min(draftBox.startX, draftBox.currX);
      const topPct = Math.min(draftBox.startY, draftBox.currY);
      const widthPct = Math.abs(draftBox.currX - draftBox.startX);
      const heightPct = Math.abs(draftBox.currY - draftBox.startY);
      setDraftBox(null);
      if (widthPct >= 1.8 && heightPct >= 1.0) {
        onAddHighlight({
          pageNumber,
          leftPct,
          topPct,
          widthPct,
          heightPct,
          color: activeHighlightColor,
        });
      }
    };

    return (
      <div
        className={`relative shrink-0 overflow-hidden rounded-[8px] shadow-[var(--i2-shadow-md)] border transition-shadow ${
          highlightToolActive ? 'cursor-crosshair select-none' : 'select-text'
        }`}
        style={{
          width: `${frameW}px`,
          height: `${frameH}px`,
          borderColor,
          backgroundColor: paperBaseBg(paperFilter),
        }}
        data-pdf-page={pageNumber}
        onPointerDown={highlightToolActive ? handleHighlightPointerDown : undefined}
        onPointerMove={highlightToolActive ? handleHighlightPointerMove : undefined}
        onPointerUp={highlightToolActive ? handleHighlightPointerUp : undefined}
      >
        <div
          ref={innerLayerRef}
          className="relative origin-top-left"
          style={{
            width: `${displayW}px`,
            height: `${displayH}px`,
            transform: activeCrop
              ? `scale(${cropZoom}) translate(${-activeCrop.left * displayW}px, ${-activeCrop.top * displayH}px)`
              : undefined,
          }}
        >
          <canvas
            ref={canvasRef}
            className="block"
            style={filterCss ? { filter: filterCss } : undefined}
          />
          <div
            ref={textLayerRef}
            className={`earth-pdf-text-layer ${highlightToolActive ? 'pointer-events-none' : ''}`}
          />

          {/* Persistent User Area Highlights Layer */}
          {(pageHighlights.length > 0 || draftBox) && (
            <div className="pointer-events-none absolute inset-0 z-[4]">
              {pageHighlights.map((box) => {
                const st = HIGHLIGHT_STYLES[box.color] || HIGHLIGHT_STYLES.amber;
                return (
                  <div
                    key={box.id}
                    data-highlight-box="true"
                    className="group pointer-events-auto absolute rounded-[3px] transition-opacity"
                    style={{
                      left: `${box.leftPct}%`,
                      top: `${box.topPct}%`,
                      width: `${box.widthPct}%`,
                      height: `${box.heightPct}%`,
                      backgroundColor: st.fill,
                      border: `1px solid ${st.border}`,
                      mixBlendMode: paperFilter === 'midnight' ? 'screen' : 'multiply',
                    }}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteHighlight(box.id);
                      }}
                      title={isZh ? '移除此高亮' : 'Remove highlight'}
                      className="absolute -right-2 -top-2 hidden group-hover:flex h-5 w-5 items-center justify-center rounded-full bg-[var(--i2-gray-950)]/90 text-[var(--i2-gray-50)] shadow cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}

              {draftBox && (
                <div
                  className="absolute rounded-[3px] border border-dashed"
                  style={{
                    left: `${Math.min(draftBox.startX, draftBox.currX)}%`,
                    top: `${Math.min(draftBox.startY, draftBox.currY)}%`,
                    width: `${Math.abs(draftBox.currX - draftBox.startX)}%`,
                    height: `${Math.abs(draftBox.currY - draftBox.startY)}%`,
                    backgroundColor: HIGHLIGHT_STYLES[activeHighlightColor].fill,
                    borderColor: HIGHLIGHT_STYLES[activeHighlightColor].border,
                  }}
                />
              )}
            </div>
          )}

          {/* Clickable PDF internal TOC / cross-reference link hotspots */}
          {links.length > 0 && !highlightToolActive && (
            <div className="pointer-events-none absolute inset-0 z-[3]">
              {links.map((lnk) =>
                lnk.dest ? (
                  <button
                    key={lnk.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleInternalDestClick(lnk.dest!);
                    }}
                    className="pointer-events-auto absolute rounded-[2px] transition-colors hover:bg-sky-400/18 cursor-pointer"
                    style={{
                      left: `${lnk.leftPct}%`,
                      top: `${lnk.topPct}%`,
                      width: `${lnk.widthPct}%`,
                      height: `${lnk.heightPct}%`,
                    }}
                    title={isZh ? '跳转文档内链接' : 'Jump to internal link'}
                  />
                ) : lnk.url ? (
                  <a
                    key={lnk.id}
                    href={lnk.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="pointer-events-auto absolute rounded-[2px] transition-colors hover:bg-sky-400/18"
                    style={{
                      left: `${lnk.leftPct}%`,
                      top: `${lnk.topPct}%`,
                      width: `${lnk.widthPct}%`,
                      height: `${lnk.heightPct}%`,
                    }}
                    title={lnk.url}
                  />
                ) : null
              )}
            </div>
          )}
        </div>

        {(!shouldRender || rendering) && !renderError && (
          <div
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs"
            style={{
              color: mutedColor,
              backgroundColor: shouldRender ? 'transparent' : 'rgba(198,204,213,0.04)',
            }}
          >
            {shouldRender && <Loader2 className="h-5 w-5 animate-spin text-sky-400/70" />}
            <span className="tabular-nums opacity-70">{pageNumber}</span>
          </div>
        )}
        {renderError && (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-xs backdrop-blur-md"
            style={{ color: mutedColor }}
          >
            <span>{isZh ? `第 ${pageNumber} 页渲染中断` : `Page ${pageNumber} failed to render`}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setRetryTick((t) => t + 1);
              }}
              className="rounded-lg border border-sky-400/35 bg-sky-500/12 px-3 py-1 text-xs font-medium text-sky-400 cursor-pointer"
            >
              {isZh ? '重试' : 'Retry'}
            </button>
          </div>
        )}
      </div>
    );
  }
);

PdfOriginalPageTile.displayName = 'PdfOriginalPageTile';

export const PdfOriginalStage: React.FC<PdfOriginalStageProps> = ({
  pdf,
  bookKey,
  pageCount,
  pageNumber,
  layout,
  isRtl,
  isDarkTheme,
  isZh,
  searchQuery,
  palette,
  chromeVisible,
  onPageChange,
  onToggleChrome,
  onTextSelectionChange,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const bitmapCacheRef = useRef<Map<string, CachedPageBitmap>>(new Map());
  const [viewportSize, setViewportSize] = useState({ width: 900, height: 700 });
  const [zoomPreset, setZoomPreset] = useState<PdfZoomPreset>('fit-width');
  const [manualScale, setManualScale] = useState(1.15);
  const [livePinchRatio, setLivePinchRatio] = useState(1);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [paperFilter, setPaperFilter] = useState<PdfPaperFilter>(() => (isDarkTheme ? 'midnight' : 'original'));
  const [scanEnhance, setScanEnhance] = useState(false);
  const [autoCrop, setAutoCrop] = useState(false);
  const [coverOffset, setCoverOffset] = useState(true);
  const [readingRuler, setReadingRuler] = useState(false);
  const [rulerY, setRulerY] = useState(280);
  const [thumbnailsOpen, setThumbnailsOpen] = useState(false);
  const [highlightToolActive, setHighlightToolActive] = useState(false);
  const [activeHighlightColor, setActiveHighlightColor] = useState<HighlightColorId>('amber');

  const highlightStorageKey = useMemo(
    () => `earth_one_pdf_highlights_v1_${(bookKey || 'default').slice(0, 80)}`,
    [bookKey]
  );
  const [highlights, setHighlights] = useState<PageHighlightBox[]>(() => loadSavedHighlights(highlightStorageKey));

  useEffect(() => {
    setHighlights(loadSavedHighlights(highlightStorageKey));
  }, [highlightStorageKey]);

  useEffect(() => {
    try {
      window.localStorage.setItem(highlightStorageKey, JSON.stringify(highlights));
    } catch {}
  }, [highlightStorageKey, highlights]);

  // Sync default midnight filter when user switches global reader theme between light and dark
  useEffect(() => {
    setPaperFilter((prev) => {
      if (isDarkTheme && prev === 'original') return 'midnight';
      if (!isDarkTheme && prev === 'midnight') return 'original';
      return prev;
    });
  }, [isDarkTheme]);

  const handleAddHighlight = useCallback((box: Omit<PageHighlightBox, 'id' | 'createdAt'>) => {
    setHighlights((prev) => [
      ...prev,
      { ...box, id: `hl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, createdAt: Date.now() },
    ]);
  }, []);

  const handleDeleteHighlight = useCallback((id: string) => {
    setHighlights((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // Cache page natural aspect dimensions so scroll spacers are exact
  const pageMetricsRef = useRef<Map<number, PageBaseMetric>>(new Map());
  const [defaultMetric, setDefaultMetric] = useState<PageBaseMetric>({
    width: DEFAULT_PAGE_WIDTH,
    height: DEFAULT_PAGE_HEIGHT,
  });
  const [metricsVersion, setMetricsVersion] = useState(0);

  // Clear LRU cache on PDF change or unmount to prevent canvas memory leaks
  useEffect(() => {
    const cache = bitmapCacheRef.current;
    clearLruCache(cache);
    return () => {
      clearLruCache(cache);
    };
  }, [pdf]);

  // Measure page 1 on load or rotation for accurate fit-width / fit-page
  useEffect(() => {
    let cancelled = false;
    pageMetricsRef.current.clear();
    pdf
      .getPage(1)
      .then((p) => {
        if (cancelled) return;
        const vp = p.getViewport({ scale: 1, rotation });
        const metric = { width: Math.max(100, vp.width), height: Math.max(100, vp.height) };
        pageMetricsRef.current.set(1, metric);
        setDefaultMetric(metric);
        setMetricsVersion((v) => v + 1);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pdf, rotation]);

  const handlePageMeasured = useCallback((pNum: number, w: number, h: number) => {
    const prev = pageMetricsRef.current.get(pNum);
    if (!prev || Math.abs(prev.width - w) > 2 || Math.abs(prev.height - h) > 2) {
      pageMetricsRef.current.set(pNum, { width: w, height: h });
      setMetricsVersion((v) => v + 1);
    }
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const sync = () => {
      setViewportSize({
        width: Math.max(280, el.clientWidth),
        height: Math.max(280, el.clientHeight),
      });
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const canSpread = layout === 'spread' && viewportSize.width >= 760;

  const effectiveScale = useMemo(() => {
    const padX = viewportSize.width < 640 ? 20 : 56;
    const padY = 96;
    const availW = Math.max(240, viewportSize.width - padX);
    const availH = Math.max(260, viewportSize.height - padY);
    const base = pageMetricsRef.current.get(pageNumber) || defaultMetric;

    if (zoomPreset === 'manual') {
      return Math.max(0.45, Math.min(3.2, manualScale));
    }
    if (zoomPreset === 'fit-page') {
      const targetW = canSpread ? (availW - 18) / 2 : availW;
      const byW = targetW / Math.max(1, base.width);
      const byH = availH / Math.max(1, base.height);
      return Math.max(0.45, Math.min(2.8, Math.min(byW, byH)));
    }
    const maxSingleWidth = Math.min(availW, 980);
    const targetW = canSpread ? Math.min((availW - 18) / 2, 720) : maxSingleWidth;
    return Math.max(0.45, Math.min(2.8, targetW / Math.max(1, base.width)));
  }, [viewportSize, zoomPreset, manualScale, canSpread, pageNumber, defaultMetric, metricsVersion]);

  // Background Idle Pre-Renderer for adjacent pages (+1, +2, -1, +3) -> zero-flicker page turns
  useEffect(() => {
    if (!pdf || pageCount <= 1) return;
    let cancelled = false;
    const clampedScale = Math.max(0.35, Math.min(3.5, effectiveScale));
    const candidates = [pageNumber + 1, pageNumber + 2, pageNumber - 1, pageNumber + 3].filter(
      (p) => p >= 1 && p <= pageCount && p !== pageNumber
    );

    const runPreRender = async () => {
      for (const p of candidates) {
        if (cancelled) return;
        const key = makeCacheKey(p, clampedScale, rotation);
        if (bitmapCacheRef.current.has(key)) continue;
        try {
          const page = await pdf.getPage(p);
          if (cancelled) return;
          const vp = page.getViewport({ scale: clampedScale, rotation });
          const cssWidth = Math.max(1, Math.floor(vp.width));
          const cssHeight = Math.max(1, Math.floor(vp.height));
          const effectiveDpr = computeSafeDpr(cssWidth, cssHeight);
          const pixelWidth = Math.max(1, Math.floor(cssWidth * effectiveDpr));
          const pixelHeight = Math.max(1, Math.floor(cssHeight * effectiveDpr));

          const offscreen = document.createElement('canvas');
          offscreen.width = pixelWidth;
          offscreen.height = pixelHeight;
          const ctx = offscreen.getContext('2d', { alpha: false });
          if (!ctx) continue;
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, pixelWidth, pixelHeight);
          const transform = effectiveDpr !== 1 ? [effectiveDpr, 0, 0, effectiveDpr, 0, 0] : undefined;
          const task = page.render({ canvas: offscreen, canvasContext: ctx, viewport: vp, transform });
          await task.promise;
          if (cancelled) {
            offscreen.width = 0;
            offscreen.height = 0;
            return;
          }
          const cropBounds = detectCanvasCropBounds(offscreen);
          putLruCache(bitmapCacheRef.current, key, {
            canvas: offscreen,
            cssWidth,
            cssHeight,
            pixelWidth,
            pixelHeight,
            cropBounds,
          });
        } catch {
          // ignore pre-render interruptions
        }
      }
    };

    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void });
    if (typeof ric.requestIdleCallback === 'function') {
      const idleId = ric.requestIdleCallback(() => void runPreRender(), { timeout: 600 });
      return () => {
        cancelled = true;
        ric.cancelIdleCallback?.(idleId);
      };
    }

    const timer = window.setTimeout(() => void runPreRender(), 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pdf, pageCount, pageNumber, effectiveScale, rotation]);

  const adjustZoom = useCallback(
    (delta: number) => {
      setZoomPreset('manual');
      setManualScale((prev) => {
        const base = zoomPreset === 'manual' ? prev : effectiveScale;
        return Math.max(0.5, Math.min(3.2, Number((base + delta).toFixed(2))));
      });
    },
    [zoomPreset, effectiveScale]
  );

  // Power-user keyboard shortcuts (+, -, 0, r, c, g, h, l)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        adjustZoom(0.15);
      } else if (e.key === '-') {
        e.preventDefault();
        adjustZoom(-0.15);
      } else if (e.key === '0') {
        e.preventDefault();
        setZoomPreset('fit-width');
      } else if (e.key === 'r' || e.key === 'R') {
        setRotation((r) => (((r + 90) % 360) as 0 | 90 | 180 | 270));
      } else if (e.key === 'c' || e.key === 'C') {
        setAutoCrop((v) => !v);
      } else if (e.key === 'g' || e.key === 'G') {
        setThumbnailsOpen((v) => !v);
      } else if (e.key === 'h' || e.key === 'H') {
        setHighlightToolActive((v) => !v);
      } else if (e.key === 'l' || e.key === 'L') {
        setReadingRuler((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [adjustZoom]);

  // Desktop Ctrl/Cmd + Wheel crisp zoom
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const step = e.deltaY < 0 ? 0.12 : -0.12;
      adjustZoom(step);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [adjustZoom]);

  // Two-finger GPU live pinch-to-zoom & swipe navigation
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef<number>(1);
  const pinchRatioRef = useRef<number>(1);
  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastGestureWasPinchRef = useRef(false);
  const lastTapTimeRef = useRef(0);

  const handleTouchStart = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (highlightToolActive) return;
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        pinchStartDistRef.current = Math.hypot(dx, dy);
        pinchStartScaleRef.current = effectiveScale;
        pinchRatioRef.current = 1;
        setLivePinchRatio(1);
        lastGestureWasPinchRef.current = true;
        swipeStartRef.current = null;
        return;
      }
      if (e.touches.length === 1) {
        pinchStartDistRef.current = null;
        lastGestureWasPinchRef.current = false;
        swipeStartRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          time: Date.now(),
        };
      }
    },
    [effectiveScale, highlightToolActive]
  );

  const handleTouchMove = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (readingRuler && e.touches.length === 1 && viewportRef.current) {
      const rect = viewportRef.current.getBoundingClientRect();
      setRulerY(e.touches[0].clientY - rect.top);
    }
    if (e.touches.length === 2 && pinchStartDistRef.current && pinchStartDistRef.current > 12) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const rawRatio = dist / pinchStartDistRef.current;
      const targetScale = Math.max(0.5, Math.min(3.2, pinchStartScaleRef.current * rawRatio));
      const clampedRatio = targetScale / Math.max(0.1, pinchStartScaleRef.current);
      pinchRatioRef.current = clampedRatio;
      setLivePinchRatio(clampedRatio);
    }
  }, [readingRuler]);

  const stepPage = useCallback(
    (direction: 'next' | 'prev') => {
      if (canSpread && coverOffset) {
        if (direction === 'next') {
          if (pageNumber === 1) onPageChange(Math.min(pageCount, 2));
          else onPageChange(Math.min(pageCount, pageNumber + 2));
        } else {
          if (pageNumber <= 2) onPageChange(1);
          else onPageChange(Math.max(1, pageNumber - 2));
        }
        return;
      }
      const step = canSpread ? 2 : 1;
      if (direction === 'next') {
        onPageChange(Math.min(pageCount, pageNumber + step));
      } else {
        onPageChange(Math.max(1, pageNumber - step));
      }
    },
    [canSpread, coverOffset, pageCount, pageNumber, onPageChange]
  );

  const handleTouchEnd = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (e.touches.length < 2 && pinchStartDistRef.current !== null) {
        const committed = Math.max(
          0.5,
          Math.min(3.2, Number((pinchStartScaleRef.current * pinchRatioRef.current).toFixed(2)))
        );
        pinchStartDistRef.current = null;
        pinchRatioRef.current = 1;
        setLivePinchRatio(1);
        setZoomPreset('manual');
        setManualScale(committed);
      }
      if (lastGestureWasPinchRef.current) {
        if (e.touches.length === 0) {
          lastGestureWasPinchRef.current = false;
        }
        return;
      }
      const start = swipeStartRef.current;
      swipeStartRef.current = null;
      if (!start || layout === 'scroll' || highlightToolActive) return;
      const t = e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      const dt = Date.now() - start.time;
      const el = viewportRef.current;
      const canHorizontalPan = el ? el.scrollWidth > el.clientWidth + 24 : false;
      if (!canHorizontalPan && dt < 650 && Math.abs(dx) >= 52 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        const swipeLeft = dx < 0;
        const goNext = isRtl ? !swipeLeft : swipeLeft;
        stepPage(goNext ? 'next' : 'prev');
      }
    },
    [layout, isRtl, stepPage, highlightToolActive]
  );

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (highlightToolActive) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, input, [data-reader-floating-bar="true"]')) return;
      if (zoomPreset === 'manual' && manualScale > 1.35) {
        setZoomPreset('fit-width');
      } else {
        setZoomPreset('manual');
        setManualScale(Math.min(2.6, Number((effectiveScale * 1.55).toFixed(2))));
      }
    },
    [zoomPreset, manualScale, effectiveScale, highlightToolActive]
  );

  const scrollItemRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const programmaticScrollRef = useRef(false);
  const lastObservedPageRef = useRef(pageNumber);

  useEffect(() => {
    if (layout !== 'scroll' || pageCount <= 0) return;
    const root = viewportRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;

    const ratios = new Map<number, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const p = Number((entry.target as HTMLElement).dataset.pageSlot);
          if (!Number.isFinite(p)) continue;
          if (entry.isIntersecting) {
            ratios.set(p, entry.intersectionRatio);
          } else {
            ratios.delete(p);
          }
        }
        if (programmaticScrollRef.current || ratios.size === 0) return;
        let bestPage = lastObservedPageRef.current;
        let bestRatio = -1;
        ratios.forEach((r, p) => {
          if (r > bestRatio) {
            bestRatio = r;
            bestPage = p;
          }
        });
        if (bestPage !== lastObservedPageRef.current) {
          lastObservedPageRef.current = bestPage;
          onPageChange(bestPage);
        }
      },
      { root, threshold: [0.1, 0.35, 0.65] }
    );

    scrollItemRefs.current.forEach((node) => io.observe(node));
    return () => io.disconnect();
  }, [layout, pageCount, onPageChange]);

  useEffect(() => {
    if (layout !== 'scroll') return;
    if (pageNumber === lastObservedPageRef.current) return;
    lastObservedPageRef.current = pageNumber;
    const node = scrollItemRefs.current.get(pageNumber);
    if (!node) return;
    programmaticScrollRef.current = true;
    node.scrollIntoView({ behavior: 'auto', block: 'start' });
    const t = window.setTimeout(() => {
      programmaticScrollRef.current = false;
    }, 280);
    return () => clearTimeout(t);
  }, [layout, pageNumber]);

  const activeSpreadPages = useMemo(() => {
    if (!canSpread) return [pageNumber];
    if (coverOffset && pageNumber === 1) return [1];
    const startPage = coverOffset && pageNumber % 2 === 1 ? pageNumber - 1 : pageNumber;
    const first = Math.max(1, startPage);
    const second = first + 1 <= pageCount ? first + 1 : null;
    if (!second) return [first];
    return isRtl ? [second, first] : [first, second];
  }, [canSpread, coverOffset, pageNumber, pageCount, isRtl]);

  const handleStageClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (highlightToolActive) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, input, label, [data-reader-floating-bar="true"]')) return;
      const selText = window.getSelection()?.toString().trim() || '';
      if (selText.length > 0) {
        onTextSelectionChange?.(selText);
        return;
      }
      const now = Date.now();
      if (now - lastTapTimeRef.current < 260) {
        lastTapTimeRef.current = 0;
        return;
      }
      lastTapTimeRef.current = now;

      const el = viewportRef.current;
      if (el && layout !== 'scroll') {
        const rect = el.getBoundingClientRect();
        const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
        const canHorizontalPan = el.scrollWidth > el.clientWidth + 24;
        if (!canHorizontalPan && relX < 0.14) {
          stepPage(isRtl ? 'next' : 'prev');
          return;
        }
        if (!canHorizontalPan && relX > 0.86) {
          stepPage(isRtl ? 'prev' : 'next');
          return;
        }
      }
      onToggleChrome();
    },
    [layout, isRtl, stepPage, onToggleChrome, onTextSelectionChange, highlightToolActive]
  );

  const handleMouseUp = useCallback(() => {
    if (highlightToolActive) return;
    const selText = window.getSelection()?.toString().trim() || '';
    onTextSelectionChange?.(selText);
  }, [onTextSelectionChange, highlightToolActive]);

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!readingRuler || !viewportRef.current) return;
      const rect = viewportRef.current.getBoundingClientRect();
      setRulerY(e.clientY - rect.top);
    },
    [readingRuler]
  );

  const allScrollPages = useMemo(() => {
    if (layout !== 'scroll') return [];
    const arr: number[] = [];
    for (let i = 1; i <= pageCount; i++) arr.push(i);
    return arr;
  }, [layout, pageCount]);

  const thumbnailWindowPages = useMemo(() => {
    if (!thumbnailsOpen) return [];
    const start = Math.max(1, pageNumber - 10);
    const end = Math.min(pageCount, start + 24);
    const list: number[] = [];
    for (let p = start; p <= end; p++) list.push(p);
    return list;
  }, [thumbnailsOpen, pageNumber, pageCount]);

  const highlightsByPage = useMemo(() => {
    const map = new Map<number, PageHighlightBox[]>();
    for (const h of highlights) {
      const list = map.get(h.pageNumber);
      if (list) list.push(h);
      else map.set(h.pageNumber, [h]);
    }
    return map;
  }, [highlights]);

  const glassPillStyle = palette.isDark
    ? {
        backgroundColor: 'rgba(20, 17, 12, 0.78)',
        borderColor: 'rgba(194,163,107, 0.24)',
        color: '#F5F3EE',
      }
    : {
        backgroundColor: 'rgba(253, 251, 246, 0.86)',
        borderColor: 'rgba(178,58,38, 0.22)',
        color: '#211D17',
      };

  const activeAccent = palette.isDark ? '#C6CCD5' : '#2B2B2E';
  const activeBg = palette.isDark ? 'rgba(198,204,213, 0.18)' : 'rgba(178,58,38, 0.14)';

  const paperModes: Array<{ id: PdfPaperFilter; dot: string; label: string }> = [
    { id: 'original', dot: '#FFFFFF', label: isZh ? '原版白纸' : 'White' },
    { id: 'parchment', dot: '#F2E5C6', label: isZh ? '羊皮暖纸' : 'Parchment' },
    { id: 'sage', dot: '#D6E8D5', label: isZh ? '护眼淡绿' : 'Sage' },
    { id: 'midnight', dot: '#241f18', label: isZh ? '暗夜护眼' : 'Midnight' },
  ];

  return (
    <div
      ref={viewportRef}
      data-pinch-zoom-allowed="true"
      onClick={handleStageClick}
      onDoubleClick={handleDoubleClick}
      onMouseUp={handleMouseUp}
      onMouseMove={handleMouseMove}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="relative flex-1 min-w-0 h-full overflow-auto"
      style={{
        WebkitOverflowScrolling: 'touch',
        touchAction: highlightToolActive
          ? 'none'
          : zoomPreset === 'manual' && manualScale > 1.05
            ? 'pan-x pan-y pinch-zoom'
            : 'pan-y pinch-zoom',
      }}
    >
      {/* Floating Precision PDF Studio Toolbar (Zoom, Fit, Smart Crop, Paper Filters, Scan Enhance, Highlight, Ruler, Thumbnails) */}
      <div
        data-reader-floating-bar="true"
        className={`sticky top-3 z-20 mx-auto w-fit max-w-[96vw] flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-full border px-2.5 py-1 text-[11px] shadow-[var(--i2-shadow-sm)] backdrop-blur-2xl transition-opacity duration-200 ${
          chromeVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        style={glassPillStyle}
      >
        <button
          type="button"
          onClick={() => adjustZoom(-0.15)}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-sky-400/15 cursor-pointer transition-colors"
          title={isZh ? '缩小 (-)' : 'Zoom Out (-)'}
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setZoomPreset('fit-width')}
          className="tabular-nums w-11 shrink-0 text-center font-medium hover:opacity-80 cursor-pointer"
          title={isZh ? '重置适宽缩放 (0)' : 'Reset zoom (0)'}
        >
          {Math.round(effectiveScale * livePinchRatio * 100)}%
        </button>
        <button
          type="button"
          onClick={() => adjustZoom(0.15)}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-sky-400/15 cursor-pointer transition-colors"
          title={isZh ? '放大 (+)' : 'Zoom In (+)'}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>

        <span className="mx-0.5 h-3.5 w-px shrink-0 opacity-20" style={{ backgroundColor: glassPillStyle.color }} />

        <button
          type="button"
          onClick={() => setZoomPreset('fit-width')}
          className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 transition cursor-pointer whitespace-nowrap"
          style={{
            backgroundColor: zoomPreset === 'fit-width' ? activeBg : 'transparent',
            color: zoomPreset === 'fit-width' ? activeAccent : palette.muted,
          }}
        >
          <Maximize2 className="h-3 w-3" />
          <span>{isZh ? '适宽' : 'Width'}</span>
        </button>
        <button
          type="button"
          onClick={() => setZoomPreset('fit-page')}
          className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 transition cursor-pointer whitespace-nowrap"
          style={{
            backgroundColor: zoomPreset === 'fit-page' ? activeBg : 'transparent',
            color: zoomPreset === 'fit-page' ? activeAccent : palette.muted,
          }}
        >
          <Minimize2 className="h-3 w-3" />
          <span>{isZh ? '整页' : 'Page'}</span>
        </button>

        <span className="mx-0.5 h-3.5 w-px shrink-0 opacity-20" style={{ backgroundColor: glassPillStyle.color }} />

        {/* Smart Margin Auto-Crop */}
        <button
          type="button"
          onClick={() => setAutoCrop((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 transition cursor-pointer whitespace-nowrap"
          style={{
            backgroundColor: autoCrop ? activeBg : 'transparent',
            color: autoCrop ? activeAccent : palette.muted,
          }}
          title={isZh ? '智能裁切多余白边，放大正文 (C)' : 'Smart Auto-Crop Margins (C)'}
        >
          <Crop className="h-3 w-3" />
          <span className="hidden sm:inline">{isZh ? '裁边' : 'Crop'}</span>
        </button>

        {/* Scan Clarity Enhancement */}
        <button
          type="button"
          onClick={() => setScanEnhance((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 transition cursor-pointer whitespace-nowrap"
          style={{
            backgroundColor: scanEnhance ? activeBg : 'transparent',
            color: scanEnhance ? activeAccent : palette.muted,
          }}
          title={isZh ? '扫描版字体对比度锐化增强' : 'Enhance Faint Scan Clarity'}
        >
          <Sparkles className="h-3 w-3" />
          <span className="hidden md:inline">{isZh ? '锐化' : 'Crisp'}</span>
        </button>

        {/* Reading Ruler Focus Guide */}
        <button
          type="button"
          onClick={() => setReadingRuler((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 transition cursor-pointer whitespace-nowrap"
          style={{
            backgroundColor: readingRuler ? activeBg : 'transparent',
            color: readingRuler ? activeAccent : palette.muted,
          }}
          title={isZh ? '专注阅读标尺，辅助精读长段 (L)' : 'Reading Focus Ruler (L)'}
        >
          <Focus className="h-3 w-3" />
          <span className="hidden lg:inline">{isZh ? '标尺' : 'Ruler'}</span>
        </button>

        {/* Interactive Area Highlighter Tool */}
        <button
          type="button"
          onClick={() => setHighlightToolActive((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 transition cursor-pointer whitespace-nowrap"
          style={{
            backgroundColor: highlightToolActive ? activeBg : 'transparent',
            color: highlightToolActive ? activeAccent : palette.muted,
          }}
          title={isZh ? '框选荧光高亮批注，悬停可删 (H)' : 'Area Highlighter Tool (H)'}
        >
          <Highlighter className="h-3 w-3" />
          <span className="hidden sm:inline">{isZh ? '高亮' : 'Mark'}</span>
        </button>

        {highlightToolActive && (
          <div className="flex shrink-0 items-center gap-1 pl-0.5 pr-1">
            {(Object.keys(HIGHLIGHT_STYLES) as HighlightColorId[]).map((cid) => (
              <button
                key={cid}
                type="button"
                onClick={() => setActiveHighlightColor(cid)}
                aria-label={HIGHLIGHT_STYLES[cid].labelZh}
                className={`h-4 w-4 rounded-full border transition-transform cursor-pointer ${
                  activeHighlightColor === cid ? 'scale-115 ring-2 ring-sky-400/70' : 'opacity-70 hover:opacity-100'
                }`}
                style={{
                  backgroundColor: HIGHLIGHT_STYLES[cid].dot,
                  borderColor: 'rgba(255,255,255,0.6)',
                }}
              />
            ))}
          </div>
        )}

        <span className="mx-0.5 h-3.5 w-px shrink-0 opacity-20" style={{ backgroundColor: glassPillStyle.color }} />

        {/* 4 Optical Paper Filter Dots */}
        <div className="flex shrink-0 items-center gap-1 px-0.5" role="group" aria-label={isZh ? '光学纸张滤镜' : 'Paper filter'}>
          {paperModes.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setPaperFilter(m.id)}
              title={m.label}
              aria-label={m.label}
              className={`h-4 w-4 rounded-full border transition-transform cursor-pointer ${
                paperFilter === m.id ? 'scale-115 ring-2 ring-sky-400/80' : 'opacity-75 hover:opacity-100'
              }`}
              style={{
                backgroundColor: m.dot,
                borderColor: m.id === 'midnight' ? 'rgba(184,174,151,0.55)' : 'rgba(33,29,23,0.22)',
              }}
            />
          ))}
        </div>

        <span className="mx-0.5 h-3.5 w-px shrink-0 opacity-20" style={{ backgroundColor: glassPillStyle.color }} />

        {canSpread && (
          <button
            type="button"
            onClick={() => setCoverOffset((v) => !v)}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 transition cursor-pointer whitespace-nowrap"
            style={{
              backgroundColor: coverOffset ? activeBg : 'transparent',
              color: coverOffset ? activeAccent : palette.muted,
            }}
            title={isZh ? '双页跨页时封面单独成页 (1 | 2-3)' : 'Solo Cover Page in Spread'}
          >
            <BookOpen className="h-3 w-3" />
            <span className="hidden lg:inline">{isZh ? '封面单页' : 'Cover'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setRotation((r) => (((r + 90) % 360) as 0 | 90 | 180 | 270))}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition hover:bg-sky-400/15 cursor-pointer"
          style={{
            backgroundColor: rotation !== 0 ? activeBg : 'transparent',
            color: rotation !== 0 ? activeAccent : palette.muted,
          }}
          title={isZh ? `顺时针旋转页面（当前 ${rotation}° · R）` : `Rotate 90° (${rotation}°)`}
        >
          <RotateCw className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setThumbnailsOpen((v) => !v)}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition hover:bg-sky-400/15 cursor-pointer"
          style={{
            backgroundColor: thumbnailsOpen ? activeBg : 'transparent',
            color: thumbnailsOpen ? activeAccent : palette.muted,
          }}
          title={isZh ? '页面缩略图胶片条 (G)' : 'Page Thumbnails (G)'}
        >
          <LayoutGrid className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Subtle Highlighter Status Hint */}
      {highlightToolActive && (
        <div
          data-reader-floating-bar="true"
          className="sticky top-13 z-20 mx-auto mt-1.5 w-fit rounded-full border px-3 py-1 text-[11px] backdrop-blur-xl shadow"
          style={glassPillStyle}
        >
          <span>
            {isZh
              ? '高亮模式已开启：在页面任意位置按住拖动即可标记（悬停高亮区域可删除）'
              : 'Highlight mode active: drag across any region to mark (hover to delete)'}
          </span>
          <button
            type="button"
            onClick={() => setHighlightToolActive(false)}
            className="ml-2 font-semibold text-sky-400 hover:underline cursor-pointer"
          >
            {isZh ? '完成' : 'Done'}
          </button>
        </div>
      )}

      {/* Floating Frosted Glass Thumbnail Filmstrip Drawer */}
      {thumbnailsOpen && (
        <div
          data-reader-floating-bar="true"
          className="sticky top-14 z-20 mx-auto mt-2 w-[min(94vw,880px)] rounded-2xl border p-3 shadow-[var(--i2-shadow-md)] backdrop-blur-2xl"
          style={glassPillStyle}
        >
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-[11px] font-medium">
              {isZh
                ? `页面缩略图 · 共 ${pageCount} 页${highlights.length > 0 ? ` · ${highlights.length} 处高亮` : ''}`
                : `Thumbnails · ${pageCount} pages`}
            </span>
            <button
              type="button"
              onClick={() => setThumbnailsOpen(false)}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-sky-400/15 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {thumbnailWindowPages.map((p) => (
              <PdfThumbnailTile
                key={p}
                pdf={pdf}
                pageNumber={p}
                rotation={rotation}
                active={p === pageNumber}
                paperFilter={paperFilter}
                isDark={palette.isDark}
                highlightCount={highlightsByPage.get(p)?.length || 0}
                onSelect={(target) => {
                  onPageChange(target);
                  setThumbnailsOpen(false);
                }}
              />
            ))}
          </div>
        </div>
      )}

      {/* Translucent Reading Focus Ruler Overlay */}
      {readingRuler && (
        <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden" aria-hidden="true">
          <div
            className="absolute inset-x-0 transition-[top] duration-75"
            style={{
              top: 0,
              height: `${Math.max(0, rulerY - 26)}px`,
              backgroundColor: palette.isDark ? 'rgba(20, 17, 12, 0.44)' : 'rgba(33, 29, 23, 0.14)',
            }}
          />
          <div
            className="absolute inset-x-0 border-y transition-[top] duration-75"
            style={{
              top: `${Math.max(0, rulerY - 26)}px`,
              height: '58px',
              borderColor: palette.isDark ? 'rgba(198,204,213, 0.35)' : 'rgba(178,58,38, 0.3)',
            }}
          />
          <div
            className="absolute inset-x-0 bottom-0 transition-[top] duration-75"
            style={{
              top: `${Math.max(0, rulerY + 32)}px`,
              backgroundColor: palette.isDark ? 'rgba(20, 17, 12, 0.44)' : 'rgba(33, 29, 23, 0.14)',
            }}
          />
        </div>
      )}

      {/* SINGLE OR TWO-PAGE SPREAD VIEW */}
      {layout !== 'scroll' && (
        <div className="min-h-full flex items-center justify-center px-3 sm:px-6 pt-3 pb-24">
          <div
            className={`flex items-start justify-center origin-top transition-transform duration-75 ${
              canSpread && activeSpreadPages.length > 1 ? 'gap-3.5' : ''
            }`}
            style={livePinchRatio !== 1 ? { transform: `scale(${livePinchRatio})` } : undefined}
          >
            {activeSpreadPages.map((pNum) => {
              const m = pageMetricsRef.current.get(pNum) || defaultMetric;
              return (
                <PdfOriginalPageTile
                  key={pNum}
                  pdf={pdf}
                  pageNumber={pNum}
                  scale={effectiveScale}
                  rotation={rotation}
                  shouldRender={true}
                  placeholderWidth={Math.floor(m.width * effectiveScale)}
                  placeholderHeight={Math.floor(m.height * effectiveScale)}
                  paperFilter={paperFilter}
                  scanEnhance={scanEnhance}
                  autoCrop={autoCrop}
                  highlightToolActive={highlightToolActive}
                  activeHighlightColor={activeHighlightColor}
                  pageHighlights={highlightsByPage.get(pNum) || []}
                  searchQuery={searchQuery}
                  borderColor={palette.border}
                  mutedColor={palette.muted}
                  isZh={isZh}
                  bitmapCacheRef={bitmapCacheRef}
                  onMeasured={handlePageMeasured}
                  onJumpToPage={onPageChange}
                  onAddHighlight={handleAddHighlight}
                  onDeleteHighlight={handleDeleteHighlight}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* CONTINUOUS SCROLL VIEW (Bounded On-Demand Render Window ±2 Pages + 16-Page LRU Instant Blit) */}
      {layout === 'scroll' && (
        <div
          className="flex flex-col items-center gap-5 px-3 sm:px-6 pt-4 pb-28 origin-top"
          style={livePinchRatio !== 1 ? { transform: `scale(${livePinchRatio})` } : undefined}
        >
          {allScrollPages.map((pNum) => {
            const m = pageMetricsRef.current.get(pNum) || defaultMetric;
            const shouldRender = Math.abs(pNum - pageNumber) <= 2;
            return (
              <div
                key={pNum}
                data-page-slot={pNum}
                ref={(el) => {
                  if (el) scrollItemRefs.current.set(pNum, el);
                  else scrollItemRefs.current.delete(pNum);
                }}
                className="flex flex-col items-center gap-1.5"
              >
                <PdfOriginalPageTile
                  pdf={pdf}
                  pageNumber={pNum}
                  scale={effectiveScale}
                  rotation={rotation}
                  shouldRender={shouldRender}
                  placeholderWidth={Math.floor(m.width * effectiveScale)}
                  placeholderHeight={Math.floor(m.height * effectiveScale)}
                  paperFilter={paperFilter}
                  scanEnhance={scanEnhance}
                  autoCrop={autoCrop}
                  highlightToolActive={highlightToolActive}
                  activeHighlightColor={activeHighlightColor}
                  pageHighlights={highlightsByPage.get(pNum) || []}
                  searchQuery={searchQuery}
                  borderColor={palette.border}
                  mutedColor={palette.muted}
                  isZh={isZh}
                  bitmapCacheRef={bitmapCacheRef}
                  onMeasured={handlePageMeasured}
                  onJumpToPage={onPageChange}
                  onAddHighlight={handleAddHighlight}
                  onDeleteHighlight={handleDeleteHighlight}
                />
                <span className="text-[10px] tabular-nums select-none opacity-60" style={{ color: palette.muted }}>
                  {pNum} / {pageCount}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default PdfOriginalStage;
