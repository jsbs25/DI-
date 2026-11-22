import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import { Loader2, Maximize2, Minimize2, Minus, Plus, RotateCcw } from 'lucide-react';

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

const DEFAULT_PAGE_WIDTH = 595;
const DEFAULT_PAGE_HEIGHT = 842;

/**
 * Single authentic PDF page tile: HiDPI Canvas + pixel-aligned PDF.js TextLayer
 * for native text selection, copying, and search highlighting, while leaving
 * scanned PDF imagery 100% unaltered.
 */
const PdfOriginalPageTile: React.FC<{
  pdf: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  shouldRender: boolean;
  placeholderWidth: number;
  placeholderHeight: number;
  invertForDark: boolean;
  searchQuery?: string;
  borderColor: string;
  mutedColor: string;
  onMeasured?: (pageNumber: number, baseWidth: number, baseHeight: number) => void;
}> = React.memo(
  ({
    pdf,
    pageNumber,
    scale,
    shouldRender,
    placeholderWidth,
    placeholderHeight,
    invertForDark,
    searchQuery,
    borderColor,
    mutedColor,
    onMeasured,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const textLayerRef = useRef<HTMLDivElement>(null);
    const [rendering, setRendering] = useState(false);
    const [renderError, setRenderError] = useState(false);
    const [pageDims, setPageDims] = useState<{ width: number; height: number } | null>(null);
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

    useEffect(() => {
      if (!shouldRender) {
        // Release GPU/RAM bitmap when scrolled far out of viewport on large PDFs
        const canvas = canvasRef.current;
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        if (textLayerRef.current) {
          textLayerRef.current.replaceChildren();
        }
        return;
      }

      let cancelled = false;
      let renderTask: RenderTask | undefined;
      let textLayerTask: TextLayer | undefined;

      setRendering(true);
      setRenderError(false);

      pdf
        .getPage(pageNumber)
        .then(async (page) => {
          if (cancelled) return;
          const baseViewport = page.getViewport({ scale: 1 });
          onMeasured?.(pageNumber, baseViewport.width, baseViewport.height);

          const clampedScale = Math.max(0.35, Math.min(3.5, scale));
          const viewport = page.getViewport({ scale: clampedScale });
          const cssWidth = Math.max(1, Math.floor(viewport.width));
          const cssHeight = Math.max(1, Math.floor(viewport.height));
          setPageDims({ width: cssWidth, height: cssHeight });

          const canvas = canvasRef.current;
          if (!canvas) return;
          const ctx = canvas.getContext('2d', { alpha: false });
          if (!ctx) return;

          // Cap backing store to keep iOS/Android canvas memory bounded on 500+ page scans
          const rawDpr = Math.min(window.devicePixelRatio || 1, 2);
          const maxPixels = 5_500_000;
          const desiredPixels = cssWidth * cssHeight * rawDpr * rawDpr;
          const effectiveDpr =
            desiredPixels > maxPixels ? Math.max(1, Math.sqrt(maxPixels / Math.max(1, cssWidth * cssHeight))) : rawDpr;

          canvas.width = Math.max(1, Math.floor(cssWidth * effectiveDpr));
          canvas.height = Math.max(1, Math.floor(cssHeight * effectiveDpr));
          canvas.style.width = `${cssWidth}px`;
          canvas.style.height = `${cssHeight}px`;

          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.restore();

          const transform = effectiveDpr !== 1 ? [effectiveDpr, 0, 0, effectiveDpr, 0, 0] : undefined;
          renderTask = page.render({ canvas, canvasContext: ctx, viewport, transform });
          await renderTask.promise;
          if (cancelled) return;
          setRendering(false);

          // Render selectable & copyable PDF.js TextLayer 1:1 over canvas (scanned PDFs naturally have empty text items)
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
              // Scanned PDFs or pages without text layers cleanly fall back to canvas-only display
            }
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
        } catch {
          // ignore
        }
        try {
          textLayerTask?.cancel();
        } catch {
          // ignore
        }
      };
    }, [pdf, pageNumber, scale, shouldRender, retryTick, onMeasured, applySearchHighlights, searchQuery]);

    const displayW = pageDims?.width ?? placeholderWidth;
    const displayH = pageDims?.height ?? placeholderHeight;

    return (
      <div
        className="relative shrink-0 overflow-hidden rounded-[6px] shadow-[0_10px_34px_rgba(0,0,0,0.14)] border transition-shadow select-text"
        style={{
          width: `${displayW}px`,
          height: `${displayH}px`,
          borderColor,
          backgroundColor: invertForDark ? '#1a1e26' : '#FFFFFF',
        }}
        data-pdf-page={pageNumber}
      >
        <canvas
          ref={canvasRef}
          className="block"
          style={
            invertForDark
              ? {
                  filter: 'invert(0.88) hue-rotate(180deg) contrast(1.04)',
                }
              : undefined
          }
        />
        <div ref={textLayerRef} className="earth-pdf-text-layer" />
        {(!shouldRender || rendering) && !renderError && (
          <div
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs"
            style={{ color: mutedColor, backgroundColor: shouldRender ? 'transparent' : 'rgba(128,128,128,0.06)' }}
          >
            {shouldRender && <Loader2 className="h-5 w-5 animate-spin opacity-60" />}
            <span className="tabular-nums opacity-70">{pageNumber}</span>
          </div>
        )}
        {renderError && (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-xs"
            style={{ color: mutedColor }}
          >
            <span>第 {pageNumber} 页渲染中断</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setRetryTick((t) => t + 1);
              }}
              className="rounded-lg border px-3 py-1 text-xs font-medium cursor-pointer"
              style={{ borderColor }}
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
  const [viewportSize, setViewportSize] = useState({ width: 900, height: 700 });
  const [zoomPreset, setZoomPreset] = useState<PdfZoomPreset>('fit-width');
  const [manualScale, setManualScale] = useState(1.15);
  const [darkInvertEnabled, setDarkInvertEnabled] = useState(true);

  // Cache page natural aspect dimensions so scroll spacers are exact
  const pageMetricsRef = useRef<Map<number, PageBaseMetric>>(new Map());
  const [defaultMetric, setDefaultMetric] = useState<PageBaseMetric>({
    width: DEFAULT_PAGE_WIDTH,
    height: DEFAULT_PAGE_HEIGHT,
  });
  const [metricsVersion, setMetricsVersion] = useState(0);

  // Measure page 1 on load for accurate initial fit-width / fit-page
  useEffect(() => {
    let cancelled = false;
    pageMetricsRef.current.clear();
    pdf
      .getPage(1)
      .then((p) => {
        if (cancelled) return;
        const vp = p.getViewport({ scale: 1 });
        const metric = { width: Math.max(100, vp.width), height: Math.max(100, vp.height) };
        pageMetricsRef.current.set(1, metric);
        setDefaultMetric(metric);
        setMetricsVersion((v) => v + 1);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pdf]);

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
    const padY = 92;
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
    // fit-width (cap comfortable reading width on ultra-wide monitors)
    const maxSingleWidth = Math.min(availW, 920);
    const targetW = canSpread ? Math.min((availW - 16) / 2, 680) : maxSingleWidth;
    return Math.max(0.45, Math.min(2.4, targetW / Math.max(1, base.width)));
  }, [viewportSize, zoomPreset, manualScale, canSpread, pageNumber, defaultMetric, metricsVersion]);

  const adjustZoom = useCallback(
    (delta: number) => {
      setZoomPreset('manual');
      setManualScale((prev) => {
        const base = zoomPreset === 'manual' ? prev : effectiveScale;
        return Math.max(0.5, Math.min(3.0, Number((base + delta).toFixed(2))));
      });
    },
    [zoomPreset, effectiveScale]
  );

  // Two-finger pinch-to-zoom + single-finger horizontal swipe (single/spread) + tap-to-toggle chrome
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef<number>(1);
  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastGestureWasPinchRef = useRef(false);

  const handleTouchStart = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        pinchStartDistRef.current = Math.hypot(dx, dy);
        pinchStartScaleRef.current = effectiveScale;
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
      const ratio = dist / pinchStartDistRef.current;
      const nextScale = Math.max(0.5, Math.min(3.0, Number((pinchStartScaleRef.current * ratio).toFixed(2))));
      setZoomPreset('manual');
      setManualScale(nextScale);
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
      if (e.touches.length < 2) {
        pinchStartDistRef.current = null;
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
      // Only swipe-turn when zoomed at or near fit width so panned zoomed pages can scroll horizontally
      const el = viewportRef.current;
      const canHorizontalPan = el ? el.scrollWidth > el.clientWidth + 24 : false;
      if (!canHorizontalPan && dt < 650 && Math.abs(dx) >= 52 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        const swipeLeft = dx < 0;
        // In RTL (Arabic), swiping right goes to next page; swiping left goes to previous page
        const goNext = isRtl ? !swipeLeft : swipeLeft;
        stepPage(goNext ? 'next' : 'prev');
      }
    },
    [layout, isRtl, stepPage]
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

  // When user jumps via TOC / slider / search in continuous scroll mode, scroll target slot into view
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

  // Compute pages visible in single / spread modes
  const activeSpreadPages = useMemo(() => {
    if (!canSpread) return [pageNumber];
    // Cover page 1 stands alone or pairs with 2; pair evenly from current page
    const first = pageNumber;
    const second = pageNumber + 1 <= pageCount ? pageNumber + 1 : null;
    if (!second) return [first];
    // In RTL Arabic books, the lower page number sits on the RIGHT, higher page number on the LEFT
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
      // Edge taps in single/spread mode turn pages; center tap toggles immersive chrome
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

  // Render list for scroll mode
  const allScrollPages = useMemo(() => {
    if (layout !== 'scroll') return [];
    const arr: number[] = [];
    for (let i = 1; i <= pageCount; i++) arr.push(i);
    return arr;
  }, [layout, pageCount]);

  return (
    <div
      ref={viewportRef}
      data-pinch-zoom-allowed="true"
      onClick={handleStageClick}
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
      {/* Floating Minimal Zoom & Fit Pill (hides cleanly in immersive reading mode) */}
      <div
        data-reader-floating-bar="true"
        className={`sticky top-3 z-20 mx-auto w-fit flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] shadow-lg backdrop-blur-md transition-opacity duration-200 ${
          chromeVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        style={{
          backgroundColor: palette.isDark ? 'rgba(20,24,31,0.88)' : 'rgba(255,255,255,0.9)',
          borderColor: palette.border,
          color: palette.ink,
        }}
      >
        <button
          type="button"
          onClick={() => adjustZoom(-0.15)}
          className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          title={isZh ? '缩小' : 'Zoom Out'}
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className="tabular-nums w-11 text-center font-medium">{Math.round(effectiveScale * 100)}%</span>
        <button
          type="button"
          onClick={() => adjustZoom(0.15)}
          className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          title={isZh ? '放大' : 'Zoom In'}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <span className="mx-0.5 h-3.5 w-px opacity-25" style={{ backgroundColor: palette.ink }} />
        <button
          type="button"
          onClick={() => setZoomPreset('fit-width')}
          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 transition cursor-pointer"
          style={{
            backgroundColor: zoomPreset === 'fit-width' ? 'rgba(36,120,100,0.16)' : 'transparent',
            color: zoomPreset === 'fit-width' ? '#247864' : palette.muted,
          }}
        >
          <Maximize2 className="h-3 w-3" />
          <span>{isZh ? '适宽' : 'Width'}</span>
        </button>
        <button
          type="button"
          onClick={() => setZoomPreset('fit-page')}
          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 transition cursor-pointer"
          style={{
            backgroundColor: zoomPreset === 'fit-page' ? 'rgba(36,120,100,0.16)' : 'transparent',
            color: zoomPreset === 'fit-page' ? '#247864' : palette.muted,
          }}
        >
          <Minimize2 className="h-3 w-3" />
          <span>{isZh ? '整页' : 'Page'}</span>
        </button>
        {isDarkTheme && (
          <>
            <span className="mx-0.5 h-3.5 w-px opacity-25" style={{ backgroundColor: palette.ink }} />
            <button
              type="button"
              onClick={() => setDarkInvertEnabled((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 transition cursor-pointer"
              style={{
                backgroundColor: !darkInvertEnabled ? 'rgba(36,120,100,0.18)' : 'transparent',
                color: !darkInvertEnabled ? '#52b798' : palette.muted,
              }}
              title={isZh ? '切换深色护眼反色 / 原始彩图色彩' : 'Toggle dark-mode page inversion'}
            >
              <RotateCcw className="h-3 w-3" />
              <span>{darkInvertEnabled ? (isZh ? '原彩' : 'Orig Color') : (isZh ? '护眼' : 'Dark Ink')}</span>
            </button>
          </>
        )}
      </div>

      {/* SINGLE OR TWO-PAGE SPREAD VIEW */}
      {layout !== 'scroll' && (
        <div className="min-h-full flex items-center justify-center px-3 sm:px-6 pt-3 pb-24">
          <div className={`flex items-start justify-center ${canSpread ? 'gap-3' : ''}`}>
            {activeSpreadPages.map((pNum) => {
              const m = pageMetricsRef.current.get(pNum) || defaultMetric;
              return (
                <PdfOriginalPageTile
                  key={pNum}
                  pdf={pdf}
                  pageNumber={pNum}
                  scale={effectiveScale}
                  shouldRender={true}
                  placeholderWidth={Math.floor(m.width * effectiveScale)}
                  placeholderHeight={Math.floor(m.height * effectiveScale)}
                  invertForDark={invertForDark}
                  searchQuery={searchQuery}
                  borderColor={palette.border}
                  mutedColor={palette.muted}
                  onMeasured={handlePageMeasured}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* CONTINUOUS SCROLL VIEW (Bounded On-Demand Render Window ±2 Pages for Large PDFs) */}
      {layout === 'scroll' && (
        <div className="flex flex-col items-center gap-5 px-3 sm:px-6 pt-4 pb-28">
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
                  shouldRender={shouldRender}
                  placeholderWidth={Math.floor(m.width * effectiveScale)}
                  placeholderHeight={Math.floor(m.height * effectiveScale)}
                  invertForDark={invertForDark}
                  searchQuery={searchQuery}
                  borderColor={palette.border}
                  mutedColor={palette.muted}
                  onMeasured={handlePageMeasured}
                />
                <span className="text-[10px] tabular-nums select-none opacity-55" style={{ color: palette.muted }}>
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
