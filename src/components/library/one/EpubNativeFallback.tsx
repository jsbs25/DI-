import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ListTree,
  Loader2,
  Type,
  X,
} from 'lucide-react';
import ePub from 'epubjs';
import type { Book } from '../../../types/index.ts';
import { isBookRtl, type LibraryLocale } from './libraryTypes.ts';
import { loadLocalBookBinary } from './libraryStorage.ts';
import { captureStageSnapshotCanvas, PaperFlipOverlay, usePaperFlip } from './PaperFlip.tsx';
import { ReaderAppearancePanel } from './ReaderAppearancePanel.tsx';
import {
  buildEpubInjectedCss,
  loadReaderPreferences,
  normalizeLayoutMode,
  resolveReaderPalette,
  saveReaderPreferences,
  type ReaderPreferences,
} from '../../../utils/readerPreferences.ts';

export interface EpubNativeFallbackProps {
  book: Book;
  epubUrl?: string;
  locale: LibraryLocale;
  initialCfi?: string;
  onClose: () => void;
  onCfiChange?: (cfi: string, progressPct: number) => void;
}

export const EpubNativeFallback: React.FC<EpubNativeFallbackProps> = ({
  book,
  epubUrl,
  locale,
  initialCfi,
  onClose,
  onCfiChange,
}) => {
  const rtl = isBookRtl(book);
  const isChineseBook = useMemo(() => {
    const lang = String(book.language || '').toLowerCase();
    return lang.startsWith('zh') || lang.includes('chinese') || /[\u4E00-\u9FFF]/.test(book.title || '');
  }, [book.language, book.title]);
  const uiRtl = locale === 'ar';
  const mountRef = useRef<HTMLDivElement>(null);
  const renditionRef = useRef<any>(null);
  const onCfiChangeRef = useRef(onCfiChange);
  onCfiChangeRef.current = onCfiChange;
  const prefsRef = useRef<ReaderPreferences>(loadReaderPreferences());

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<ReaderPreferences>(prefsRef.current);
  const [toc, setToc] = useState<Array<{ label: string; href: string }>>([]);
  const [showToc, setShowToc] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(false);
  const [progressPct, setProgressPct] = useState(0);

  const { flip, metricsRef: flipMetricsRef, trigger: triggerFlip, done: flipDone } = usePaperFlip();

  const palette = useMemo(() => resolveReaderPalette(prefs), [prefs]);
  const effectiveRtl = rtl || (!rtl && isChineseBook && prefs.writingMode === 'vertical');
  const layoutMode = normalizeLayoutMode(prefs.layoutMode);
  const controlsActive = chromeVisible || showToc || showSettings;
  const glassSurfaceBg = palette.isDark ? 'rgba(30,29,26,0.74)' : 'rgba(252,249,242,0.76)';
  const glassBorder = palette.isDark ? 'rgba(255,255,255,0.12)' : 'rgba(33,28,22,0.10)';

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('one-library-reader-surface', { detail: { bg: palette.paper, isDark: palette.isDark } }),
    );
  }, [palette.isDark, palette.paper]);

  const applyRenditionStyles = useCallback(
    (nextPrefs: ReaderPreferences) => {
      const r = renditionRef.current;
      if (!r) return;
      try {
        const mode = normalizeLayoutMode(nextPrefs.layoutMode);
        const css = buildEpubInjectedCss(nextPrefs, rtl, isChineseBook);
        r.themes?.default?.({
          html: { 'font-size': `${nextPrefs.fontSize}px` },
          body: { background: palette.paper, color: palette.ink },
        });
        // Inject full stylesheet into active epubjs iframe documents
        const contents = typeof r.getContents === 'function' ? r.getContents() : [];
        for (const c of contents || []) {
          const doc: Document | undefined = c?.document;
          if (!doc) continue;
          let styleEl = doc.getElementById('one-apple-epub-style') as HTMLStyleElement | null;
          if (!styleEl) {
            styleEl = doc.createElement('style');
            styleEl.id = 'one-apple-epub-style';
            doc.head?.appendChild(styleEl);
          }
          styleEl.textContent = css;
        }
        r.spread?.(mode === 'spread' ? 'auto' : 'none');
        r.flow?.(mode === 'scroll' ? 'scrolled-doc' : 'paginated');
      } catch {}
    },
    [isChineseBook, palette.ink, palette.paper, rtl],
  );

  const updatePrefs = useCallback(
    (patch: Partial<ReaderPreferences>) => {
      const next = { ...prefsRef.current, ...patch };
      prefsRef.current = next;
      setPrefs(next);
      saveReaderPreferences(next);
      applyRenditionStyles(next);
    },
    [applyRenditionStyles],
  );

  const turnWithFlip = useCallback(
    (dir: 'next' | 'prev', cornerRelY = 0.84) => {
      setChromeVisible(false);
      setShowSettings(false);
      const el = mountRef.current;
      let snapshotCanvas: HTMLCanvasElement | null = null;
      try {
        const iframe = el?.querySelector('iframe') as HTMLIFrameElement | null;
        const iframeDoc = iframe?.contentDocument;
        const frameRect = iframe?.getBoundingClientRect();
        if (el && iframeDoc?.body) {
          snapshotCanvas = captureStageSnapshotCanvas(el, palette.paper, {
            documentBody: iframeDoc.body,
            documentOffset: frameRect ? { left: frameRect.left, top: frameRect.top } : undefined,
          });
        }
      } catch {}
      const spread =
        !!el &&
        el.clientWidth > el.clientHeight &&
        el.clientWidth >= 900 &&
        normalizeLayoutMode(prefsRef.current.layoutMode) === 'spread';
      triggerFlip({
        dir,
        rtl: effectiveRtl,
        spread,
        paper: palette.paper,
        paperBack: palette.surface,
        cornerRelY: Math.min(0.9, Math.max(0.1, cornerRelY)),
        snapshotCanvas,
        snapshot: null,
      });
      window.setTimeout(() => {
        if (dir === 'next') renditionRef.current?.next?.();
        else renditionRef.current?.prev?.();
      }, 65);
    },
    [effectiveRtl, palette.paper, palette.surface, triggerFlip],
  );

  const turnRef = useRef(turnWithFlip);
  turnRef.current = turnWithFlip;

  useEffect(() => {
    let cancelled = false;
    let epubInstance: any = null;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const localBin = await loadLocalBookBinary(book.id);
        let source: ArrayBuffer | string | null = localBin?.data ? localBin.data.slice(0) : null;
        if (!source && epubUrl) {
          const res = await fetch(epubUrl, { credentials: 'include' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          source = await res.arrayBuffer();
        }
        if (!source) throw new Error('EPUB binary unavailable');
        if (cancelled || !mountRef.current) return;

        const initMode = normalizeLayoutMode(prefsRef.current.layoutMode);
        epubInstance = ePub(source);
        const rendition = epubInstance.renderTo(mountRef.current, {
          width: '100%',
          height: '100%',
          spread: initMode === 'spread' ? 'auto' : 'none',
          flow: initMode === 'scroll' ? 'scrolled-doc' : 'paginated',
        });
        renditionRef.current = rendition;

        rendition.hooks?.content?.register?.((contents: any) => {
          const doc: Document | undefined = contents?.document;
          if (!doc) return;
          let styleEl = doc.getElementById('one-apple-epub-style') as HTMLStyleElement | null;
          if (!styleEl) {
            styleEl = doc.createElement('style');
            styleEl.id = 'one-apple-epub-style';
            doc.head?.appendChild(styleEl);
          }
          styleEl.textContent = buildEpubInjectedCss(prefsRef.current, rtl, isChineseBook);
        });

        rendition.on('click', (ev: MouseEvent) => {
          const iframe = mountRef.current?.querySelector('iframe');
          const winW = iframe?.contentWindow?.innerWidth || mountRef.current?.clientWidth || 1;
          const winH = iframe?.contentWindow?.innerHeight || mountRef.current?.clientHeight || 1;
          const relX = ev.clientX / Math.max(1, winW);
          const relY = ev.clientY / Math.max(1, winH);
          if (normalizeLayoutMode(prefsRef.current.layoutMode) !== 'scroll') {
            if (relX < 0.14) {
              turnRef.current(effectiveRtl ? 'next' : 'prev', relY);
              return;
            }
            if (relX > 0.86) {
              turnRef.current(effectiveRtl ? 'prev' : 'next', relY);
              return;
            }
          }
          setChromeVisible((v) => !v);
        });

        await rendition.display(initialCfi || undefined);
        if (cancelled) return;
        applyRenditionStyles(prefsRef.current);
        setLoading(false);

        const nav = await epubInstance.loaded.navigation;
        if (!cancelled && Array.isArray(nav?.toc)) {
          setToc(nav.toc.map((n: any) => ({ label: String(n.label || '').trim(), href: String(n.href || '') })));
        }

        rendition.on('relocated', (loc: any) => {
          const cfi = loc?.start?.cfi;
          const pct = Math.min(100, Math.max(0, Math.round((Number(loc?.start?.percentage) || 0) * 100)));
          setProgressPct(pct);
          if (cfi) onCfiChangeRef.current?.(cfi, pct);
        });
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message || 'Failed to open EPUB');
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      try {
        epubInstance?.destroy?.();
      } catch {}
    };
  }, [applyRenditionStyles, book.id, effectiveRtl, epubUrl, initialCfi, isChineseBook, rtl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowToc(false);
        setShowSettings(false);
        setChromeVisible(false);
      } else if (e.key === 'ArrowLeft') {
        turnWithFlip(effectiveRtl ? 'next' : 'prev');
      } else if (e.key === 'ArrowRight') {
        turnWithFlip(effectiveRtl ? 'prev' : 'next');
      } else if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) {
        e.preventDefault();
        turnWithFlip('next');
      } else if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) {
        e.preventDefault();
        turnWithFlip('prev');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [effectiveRtl, turnWithFlip]);

  const prevPage = (cornerRelY = 0.84) => turnWithFlip(effectiveRtl ? 'next' : 'prev', cornerRelY);
  const nextPage = (cornerRelY = 0.84) => turnWithFlip(effectiveRtl ? 'prev' : 'next', cornerRelY);

  return (
    <div
      dir={uiRtl ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[200] w-full flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: palette.paper, color: palette.ink }}
    >
      {/* Floating Apple-Books Liquid-Glass Top Controls */}
      <header
        className={`fixed top-0 inset-x-0 z-40 pointer-events-none pt-[max(12px,var(--one-safe-top))] px-3.5 sm:px-6 flex items-center justify-between gap-2 transition-all duration-300 ${
          controlsActive ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-2'
        }`}
      >
        <div className="pointer-events-auto flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back"
            className="w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-2xl border shadow-[0_8px_24px_rgba(0,0,0,0.10)] transition-transform active:scale-95"
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
          >
            <ArrowLeft className={`w-4 h-4 ${uiRtl ? 'rotate-180' : ''}`} />
          </button>
          <span
            className="hidden sm:inline-flex items-center px-3.5 h-9 rounded-full backdrop-blur-2xl border text-[13px] font-medium truncate max-w-[260px] shadow-[0_6px_20px_rgba(0,0,0,0.06)]"
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
          >
            {book.title}
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          {toc.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setShowToc((v) => !v);
                setShowSettings(false);
              }}
              aria-label="Contents"
              className="w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-2xl border shadow-[0_8px_24px_rgba(0,0,0,0.10)] transition-transform active:scale-95"
              style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
            >
              <ListTree className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      <div className="relative flex-1 min-h-0 flex overflow-hidden pt-[var(--one-safe-top)]">
        {showToc && (
          <aside
            className="fixed top-[max(62px,calc(var(--one-safe-top)+52px))] bottom-[max(5rem,calc(var(--one-safe-bottom)+4rem))] start-3.5 sm:start-6 z-40 w-80 max-w-[86vw] rounded-3xl p-4 overflow-y-auto backdrop-blur-2xl border shadow-[0_20px_50px_rgba(0,0,0,0.16)]"
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
          >
            <div className="flex items-center justify-between mb-3 px-1">
              <span className="text-[13px] font-semibold tracking-tight">
                {locale === 'en' ? 'Contents' : locale === 'ar' ? 'الفهرس' : '目录'}
              </span>
              <button
                type="button"
                onClick={() => setShowToc(false)}
                className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {toc.map((item, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  renditionRef.current?.display?.(item.href);
                  setShowToc(false);
                }}
                className="w-full text-start px-2.5 py-2 rounded-xl text-[13px] hover:bg-black/5 dark:hover:bg-white/10 truncate"
              >
                {item.label}
              </button>
            ))}
          </aside>
        )}

        <div
          className="relative flex-1 min-w-0 h-full"
          onClick={(e) => {
            if (showToc || showSettings) {
              setShowToc(false);
              setShowSettings(false);
              return;
            }
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
            const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
            if (layoutMode !== 'scroll') {
              if (relX < 0.14) {
                prevPage(relY);
                return;
              }
              if (relX > 0.86) {
                nextPage(relY);
                return;
              }
            }
            setChromeVisible((v) => !v);
          }}
        >
          <div ref={mountRef} className="w-full h-full" />
          {flip && <PaperFlipOverlay flip={flip} metricsRef={flipMetricsRef} onDone={flipDone} />}
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center">
              <Loader2 className="w-6 h-6 animate-spin opacity-60" />
            </div>
          )}
          {error && (
            <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-[14px] text-[#A8382B]">
              {error}
            </div>
          )}

          <ReaderAppearancePanel
            open={showSettings}
            locale={locale}
            prefs={prefs}
            isArabicBook={rtl}
            isChineseBook={isChineseBook}
            glassSurfaceBg={glassSurfaceBg}
            glassBorder={glassBorder}
            inkColor={palette.ink}
            mutedColor={palette.muted}
            isDark={palette.isDark}
            uiRtl={uiRtl}
            onUpdate={updatePrefs}
            onClose={() => setShowSettings(false)}
          />
        </div>
      </div>

      {/* Bottom-Right Translucent Circular Liquid-Glass Button */}
      <button
        type="button"
        onClick={() => setShowSettings((v) => !v)}
        aria-label={locale === 'en' ? 'Appearance' : locale === 'ar' ? 'المظهر' : '阅读外观'}
        className={`fixed bottom-[max(18px,calc(var(--one-safe-bottom)+10px))] ${
          uiRtl ? 'left-4 sm:left-6' : 'right-4 sm:right-6'
        } z-40 w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-2xl border shadow-[0_8px_24px_rgba(0,0,0,0.12)] transition-all duration-300 cursor-pointer active:scale-95 ${
          controlsActive ? 'opacity-100 scale-100' : 'opacity-0 scale-90 pointer-events-none'
        } ${showSettings ? 'ring-2 ring-[#9B5B2E]/60 text-[#9B5B2E]' : ''}`}
        style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
      >
        <Type className="w-4 h-4" />
      </button>

      {/* Auto-hiding prev/next pill */}
      <div
        className={`fixed bottom-[max(36px,calc(var(--one-safe-bottom)+26px))] inset-x-0 z-30 flex justify-center pointer-events-none transition-all duration-300 ${
          controlsActive ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
        }`}
      >
        <div
          className="pointer-events-auto h-10 px-3 rounded-full backdrop-blur-2xl border shadow-[0_8px_24px_rgba(0,0,0,0.10)] flex items-center gap-3"
          style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
        >
          <button type="button" onClick={() => prevPage()} aria-label="Previous" className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-[11.5px] opacity-75 tabular-nums min-w-[40px] text-center">{progressPct}%</span>
          <button type="button" onClick={() => nextPage()} aria-label="Next" className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5">
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Quiet bottom progress hairline */}
      <footer className="shrink-0 z-20 pointer-events-none select-none pb-[var(--one-safe-bottom)]">
        <div className="px-4 py-1 flex items-center justify-center text-[11px] opacity-75 tabular-nums">
          {progressPct}%
        </div>
        <div className="w-full h-[2px] bg-black/[0.06] dark:bg-white/[0.08]">
          <div
            className="h-full bg-[#9B5B2E]/75 transition-[width] duration-300"
            style={{ width: `${Math.min(100, Math.max(2, progressPct))}%` }}
          />
        </div>
      </footer>
    </div>
  );
};
