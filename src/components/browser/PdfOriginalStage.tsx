import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import {
  LayoutGrid,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  X,
} from 'lucide-react';

export type PdfOriginalLayout = 'single' | 'spread' | 'scroll';
export type PdfZoomPreset = 'fit-width' | 'fit-page' | 'manual';

export interface PdfOriginalStageProps {
  pdf: PDFDocumentProxy;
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

interface CachedPageBitmap {
  canvas: HTMLCanvasElement;
  cssWidth: number;
  cssHeight: number;
  pixelWidth: number;
  pixelHeight: number;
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

const DEFAULT_PAGE_WIDTH = 595;
const DEFAULT_PAGE_HEIGHT = 842;
const MAX_LRU_CACHED_PAGES = 10;

function computeSafeDpr(cssWidth: number, cssHeight: number): number {
  const isCompactMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  const maxDpr = isCompactMobile ? 2.0 : 2.5;
  const rawDpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, maxDpr);
  const maxPixels = isCompactMobile ? 4_800_000 : 7_500_000;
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
  // Promote to MRU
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
 * Low-resolution lazy thumbnail tile for the visual page filmstrip drawer.
 */
const PdfThumbnailTile: React.FC<{
  pdf: PDFDocumentProxy;
  pageNumber: number;
  rotation: number;
  active: boolean;
  invertForDark: boolean;
  isDark: boolean;
  onSelect: (p: number) => void;
}> = React.memo(({ pdf, pageNumber, rotation, active, invertForDark, isDark, onSelect }) => {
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

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onSelect(pageNumber);
      }}
      className={`group flex shrink-0 flex-col items-center gap-1.5 rounded-xl p-1.5 transition cursor-pointer ${
        active
          ? 'bg-sky-500/20 ring-1 ring-cyan-400/70 shadow-[0_6px_20px_rgba(56,189,248,0.22)]'
          : isDark
            ? 'hover:bg-white/8'
            : 'hover:bg-sky-500/8'
      }`}
    >
      <div
        className="relative flex min-h-[118px] min-w-[92px] items-center justify-center overflow-hidden rounded-md border"
        style={{
          borderColor: active
            ? 'rgba(56, 189, 248, 0.7)'
            : isDark
              ? 'rgba(148, 163, 184, 0.2)'
              : 'rgba(14, 165, 233, 0.2)',
          backgroundColor: invertForDark ? '#0f172a' : '#FFFFFF',
        }}
      >
        <canvas
          ref={canvasRef}
          className={`block transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`}
          style={invertForDark ? { filter: 'invert(0.88) hue-rotate(180deg)' } : undefined}
        />
        {!loaded && <Loader2 className="absolute h-4 w-4 animate-spin text-sky-400/70" />}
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
 * - Instant <1ms blit from LRU offscreen bitmap cache when pre-rendered
 * - Retina HiDPI Canvas (up to 2.5x DPR with mobile memory guardrails)
 * - Pixel-aligned PDF.js TextLayer for native text selection, copying & search highlighting
 * - Clickable PDF internal link annotations (TOC & cross-references)
 * - Scanned PDF imagery left 100% authentic and unaltered
 */
const PdfOriginalPageTile: React.FC<{
  pdf: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  rotation: number;
  shouldRender: boolean;
  placeholderWidth: number;
  placeholderHeight: number;
  invertForDark: boolean;
  searchQuery?: string;
  borderColor: string;
  mutedColor: string;
  bitmapCacheRef: React.MutableRefObject<Map<string, CachedPageBitmap>>;
  onMeasured?: (pageNumber: number, baseWidth: number, baseHeight: number) => void;
  onJumpToPage?: (targetPage: number) => void;
}> = React.memo(
  ({
    pdf,
    pageNumber,
    scale,
    rotation,
    shouldRender,
    placeholderWidth,
    placeholderHeight,
    invertForDark,
    searchQuery,
    borderColor,
    mutedColor,
    bitmapCacheRef,
    onMeasured,
    onJumpToPage,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const textLayerRef = useRef<HTMLDivElement>(null);
    const [rendering, setRendering] = useState(false);
    const [renderError, setRenderError] = useState(false);
    const [pageDims, setPageDims] = useState<{ width: number; height: number } | null>(null);
    const [links, setLinks] = useState<PdfLinkHotspot[]>([]);
    const [retryTick, setRetryTick] = useState(0);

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
          // ignore unresolvable PDF destination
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
        // Ultra-fast <1ms blit from pre-rendered LRU offscreen bitmap cache
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (ctx) {
          canvas.width = cached.pixelWidth;
          canvas.height = cached.pixelHeight;
          canvas.style.width = `${cached.cssWidth}px`;
          canvas.style.height = `${cached.cssHeight}px`;
          ctx.drawImage(cached.canvas, 0, 0);
          setPageDims({ width: cached.cssWidth, height: cached.cssHeight });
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

            // Store crisp copy into LRU bitmap cache for instant revisiting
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

    return (
      <div
        className="relative shrink-0 overflow-hidden rounded-[8px] shadow-[0_18px_46px_rgba(3,10,24,0.28)] border transition-shadow select-text"
        style={{
          width: `${displayW}px`,
          height: `${displayH}px`,
          borderColor,
          backgroundColor: invertForDark ? '#111a2c' : '#FFFFFF',
        }}
        data-pdf-page={pageNumber}
      >
        <canvas
          ref={canvasRef}
          className="block"
          style={
            invertForDark
              ? {
                  filter: 'invert(0.89) hue-rotate(180deg) contrast(1.05)',
                }
              : undefined
          }
        />
        <div ref={textLayerRef} className="earth-pdf-text-layer" />
        {/* Clickable PDF internal TOC / cross-reference link hotspots */}
        {links.length > 0 && (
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
                  title="跳转文档内链接"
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
        {(!shouldRender || rendering) && !renderError && (
          <div
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs"
            style={{
              color: mutedColor,
              backgroundColor: shouldRender ? 'transparent' : 'rgba(56,189,248,0.04)',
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
            <span>第 {pageNumber} 页渲染中断</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setRetryTick((t) => t + 1);
              }}
              className="rounded-lg border border-sky-400/35 bg-sky-500/12 px-3 py-1 text-xs font-medium text-sky-400 cursor-pointer"
            >
              重试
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
  const [darkInvertEnabled, setDarkInvertEnabled] = useState(true);
  const [thumbnailsOpen, setThumbnailsOpen] = useState(false);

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

  // Track container dimensions cleanly across desktop resize and mobile orientation change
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

  // Spread mode auto-collapses to single page on narrow portrait mobile screens
  const canSpread = layout === 'spread' && viewportSize.width >= 760;

  // Compute effective PDF scale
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
      const targetW = canSpread ? (availW - 16) / 2 : availW;
      const byW = targetW / Math.max(1, base.width);
      const byH = availH / Math.max(1, base.height);
      return Math.max(0.45, Math.min(2.6, Math.min(byW, byH)));
    }
    const maxSingleWidth = Math.min(availW, 960);
    const targetW = canSpread ? Math.min((availW - 16) / 2, 700) : maxSingleWidth;
    return Math.max(0.45, Math.min(2.6, targetW / Math.max(1, base.width)));
  }, [viewportSize, zoomPreset, manualScale, canSpread, pageNumber, defaultMetric, metricsVersion]);

  // Background Idle Pre-Renderer for adjacent pages (+1, +2, -1) -> zero-flicker instant page turns
  useEffect(() => {
    if (!pdf || pageCount <= 1) return;
    let cancelled = false;
    const clampedScale = Math.max(0.35, Math.min(3.5, effectiveScale));
    const candidates = [pageNumber + 1, pageNumber + 2, pageNumber - 1].filter(
      (p) => p >= 1 && p <= pageCount && p !== pageNumber
    );

    const timer = window.setTimeout(async () => {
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
          putLruCache(bitmapCacheRef.current, key, {
            canvas: offscreen,
            cssWidth,
            cssHeight,
            pixelWidth,
            pixelHeight,
          });
        } catch {
          // ignore background pre-render interruptions
        }
      }
    }, 180);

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

  // Two-finger GPU live pinch-to-zoom (60fps transform preview, crisp HiDPI commit on lift)
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef<number>(1);
  const pinchRatioRef = useRef<number>(1);
  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastGestureWasPinchRef = useRef(false);
  const lastTapTimeRef = useRef(0);

  const handleTouchStart = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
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
    [effectiveScale]
  );

  const handleTouchMove = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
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
  }, []);

  const stepPage = useCallback(
    (direction: 'next' | 'prev') => {
      const step = canSpread ? 2 : 1;
      if (direction === 'next') {
        onPageChange(Math.min(pageCount, pageNumber + step));
      } else {
        onPageChange(Math.max(1, pageNumber - step));
      }
    },
    [canSpread, pageCount, pageNumber, onPageChange]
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
      if (!start || layout === 'scroll') return;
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
    [layout, isRtl, stepPage]
  );

  // Double-click / double-tap smart zoom toggle (fit-width <-> 1.65x zoom)
  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, input, [data-reader-floating-bar="true"]')) return;
      if (zoomPreset === 'manual' && manualScale > 1.35) {
        setZoomPreset('fit-width');
      } else {
        setZoomPreset('manual');
        setManualScale(Math.min(2.6, Number((effectiveScale * 1.55).toFixed(2))));
      }
    },
    [zoomPreset, manualScale, effectiveScale]
  );

  // Continuous Scroll Mode: track active visible page & maintain bounded render window (±2 pages)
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
    const first = pageNumber;
    const second = pageNumber + 1 <= pageCount ? pageNumber + 1 : null;
    if (!second) return [first];
    return isRtl ? [second, first] : [first, second];
  }, [canSpread, pageNumber, pageCount, isRtl]);

  const handleStageClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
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
    [layout, isRtl, stepPage, onToggleChrome, onTextSelectionChange]
  );

  const handleMouseUp = useCallback(() => {
    const selText = window.getSelection()?.toString().trim() || '';
    onTextSelectionChange?.(selText);
  }, [onTextSelectionChange]);

  const invertForDark = isDarkTheme && darkInvertEnabled;

  const allScrollPages = useMemo(() => {
    if (layout !== 'scroll') return [];
    const arr: number[] = [];
    for (let i = 1; i <= pageCount; i++) arr.push(i);
    return arr;
  }, [layout, pageCount]);

  // Bounded thumbnail strip window (±12 pages around active page for fast rendering on huge PDFs)
  const thumbnailWindowPages = useMemo(() => {
    if (!thumbnailsOpen) return [];
    const start = Math.max(1, pageNumber - 10);
    const end = Math.min(pageCount, start + 24);
    const list: number[] = [];
    for (let p = start; p <= end; p++) list.push(p);
    return list;
  }, [thumbnailsOpen, pageNumber, pageCount]);

  const glassPillStyle = palette.isDark
    ? {
        backgroundColor: 'rgba(7, 19, 38, 0.72)',
        borderColor: 'rgba(125, 211, 252, 0.24)',
        color: '#E6F1FF',
      }
    : {
        backgroundColor: 'rgba(248, 252, 255, 0.76)',
        borderColor: 'rgba(14, 165, 233, 0.24)',
        color: '#0B172A',
      };

  const activeAccent = palette.isDark ? '#38BDF8' : '#0284C7';
  const activeBg = palette.isDark ? 'rgba(56, 189, 248, 0.18)' : 'rgba(2, 132, 199, 0.14)';

  return (
    <div
      ref={viewportRef}
      data-pinch-zoom-allowed="true"
      onClick={handleStageClick}
      onDoubleClick={handleDoubleClick}
      onMouseUp={handleMouseUp}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="relative flex-1 min-w-0 h-full overflow-auto"
      style={{
        WebkitOverflowScrolling: 'touch',
        touchAction: zoomPreset === 'manual' && manualScale > 1.05 ? 'pan-x pan-y pinch-zoom' : 'pan-y pinch-zoom',
      }}
    >
      {/* Floating Cold Glass Zoom, Fit, Rotate & Thumbnail Bar */}
      <div
        data-reader-floating-bar="true"
        className={`sticky top-3 z-20 mx-auto w-fit flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] shadow-[0_14px_38px_rgba(3,10,24,0.3)] backdrop-blur-2xl transition-opacity duration-200 ${
          chromeVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        style={glassPillStyle}
      >
        <button
          type="button"
          onClick={() => adjustZoom(-0.15)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full hover:bg-sky-400/15 cursor-pointer transition-colors"
          title={isZh ? '缩小 (Ctrl+-)' : 'Zoom Out'}
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className="tabular-nums w-11 text-center font-medium">
          {Math.round(effectiveScale * livePinchRatio * 100)}%
        </span>
        <button
          type="button"
          onClick={() => adjustZoom(0.15)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full hover:bg-sky-400/15 cursor-pointer transition-colors"
          title={isZh ? '放大 (Ctrl++)' : 'Zoom In'}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <span className="mx-0.5 h-3.5 w-px opacity-25" style={{ backgroundColor: glassPillStyle.color }} />
        <button
          type="button"
          onClick={() => setZoomPreset('fit-width')}
          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition cursor-pointer whitespace-nowrap"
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
          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition cursor-pointer whitespace-nowrap"
          style={{
            backgroundColor: zoomPreset === 'fit-page' ? activeBg : 'transparent',
            color: zoomPreset === 'fit-page' ? activeAccent : palette.muted,
          }}
        >
          <Minimize2 className="h-3 w-3" />
          <span>{isZh ? '整页' : 'Page'}</span>
        </button>
        <span className="mx-0.5 h-3.5 w-px opacity-25" style={{ backgroundColor: glassPillStyle.color }} />
        <button
          type="button"
          onClick={() => setRotation((r) => (((r + 90) % 360) as 0 | 90 | 180 | 270))}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-sky-400/15 cursor-pointer"
          style={{
            backgroundColor: rotation !== 0 ? activeBg : 'transparent',
            color: rotation !== 0 ? activeAccent : palette.muted,
          }}
          title={isZh ? `顺时针旋转页面（当前 ${rotation}°）` : `Rotate 90° (${rotation}°)`}
        >
          <RotateCw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setThumbnailsOpen((v) => !v)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-sky-400/15 cursor-pointer"
          style={{
            backgroundColor: thumbnailsOpen ? activeBg : 'transparent',
            color: thumbnailsOpen ? activeAccent : palette.muted,
          }}
          title={isZh ? '页面缩略图预览' : 'Page Thumbnails'}
        >
          <LayoutGrid className="h-3.5 w-3.5" />
        </button>
        {isDarkTheme && (
          <>
            <span className="mx-0.5 h-3.5 w-px opacity-25" style={{ backgroundColor: glassPillStyle.color }} />
            <button
              type="button"
              onClick={() => setDarkInvertEnabled((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition cursor-pointer whitespace-nowrap"
              style={{
                backgroundColor: !darkInvertEnabled ? activeBg : 'transparent',
                color: !darkInvertEnabled ? activeAccent : palette.muted,
              }}
              title={isZh ? '切换深色护眼反色 / 原始彩图色彩' : 'Toggle dark-mode page inversion'}
            >
              <RotateCcw className="h-3 w-3" />
              <span>{darkInvertEnabled ? (isZh ? '原彩' : 'Orig Color') : (isZh ? '护眼' : 'Dark Ink')}</span>
            </button>
          </>
        )}
      </div>

      {/* Floating Frosted Glass Thumbnail Filmstrip Drawer */}
      {thumbnailsOpen && (
        <div
          data-reader-floating-bar="true"
          className="sticky top-14 z-20 mx-auto mt-2 w-[min(94vw,860px)] rounded-2xl border p-3 shadow-[0_20px_54px_rgba(3,10,24,0.38)] backdrop-blur-2xl"
          style={glassPillStyle}
        >
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-[11px] font-medium">
              {isZh ? `页面缩略图（共 ${pageCount} 页）` : `Page Thumbnails (${pageCount})`}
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
                invertForDark={invertForDark}
                isDark={palette.isDark}
                onSelect={(target) => {
                  onPageChange(target);
                  setThumbnailsOpen(false);
                }}
              />
            ))}
          </div>
        </div>
      )}

      {/* SINGLE OR TWO-PAGE SPREAD VIEW */}
      {layout !== 'scroll' && (
        <div className="min-h-full flex items-center justify-center px-3 sm:px-6 pt-3 pb-24">
          <div
            className={`flex items-start justify-center origin-top transition-transform duration-75 ${
              canSpread ? 'gap-3.5' : ''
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
                  invertForDark={invertForDark}
                  searchQuery={searchQuery}
                  borderColor={palette.border}
                  mutedColor={palette.muted}
                  bitmapCacheRef={bitmapCacheRef}
                  onMeasured={handlePageMeasured}
                  onJumpToPage={onPageChange}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* CONTINUOUS SCROLL VIEW (Bounded On-Demand Render Window ±2 Pages + LRU Instant Blit) */}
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
                  invertForDark={invertForDark}
                  searchQuery={searchQuery}
                  borderColor={palette.border}
                  mutedColor={palette.muted}
                  bitmapCacheRef={bitmapCacheRef}
                  onMeasured={handlePageMeasured}
                  onJumpToPage={onPageChange}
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
