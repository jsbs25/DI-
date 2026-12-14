import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ListTree,
  Loader2,
  Minus,
  Plus,
  Type,
  X,
} from 'lucide-react';
import ePub from 'epubjs';
import type { Book } from '../../../types/index.ts';
import { isBookRtl, type LibraryLocale } from './libraryTypes.ts';
import { loadLocalBookBinary } from './libraryStorage.ts';
import { captureStageSnapshotCanvas, PaperFlipOverlay, usePaperFlip } from './PaperFlip.tsx';

export interface EpubNativeFallbackProps {
  book: Book;
  epubUrl?: string;
  locale: LibraryLocale;
  initialCfi?: string;
  onClose: () => void;
  onCfiChange?: (cfi: string, progressPct: number) => void;
}

const THEME_PALETTES = {
  paper: { bg: '#FAF7F0', surface: '#F2ECE0', ink: '#211C16', isDark: false },
  day: { bg: '#FCFBF9', surface: '#F5F2EC', ink: '#1E1D1B', isDark: false },
  night: { bg: '#161614', surface: '#201F1C', ink: '#E4DFD6', isDark: true },
} as const;

export const EpubNativeFallback: React.FC<EpubNativeFallbackProps> = ({
  book,
  epubUrl,
  locale,
  initialCfi,
  onClose,
  onCfiChange,
}) => {
  const rtl = isBookRtl(book);
  const uiRtl = locale === 'ar';
  const mountRef = useRef<HTMLDivElement>(null);
  const renditionRef = useRef<any>(null);
  const onCfiChangeRef = useRef(onCfiChange);
  onCfiChangeRef.current = onCfiChange;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<'day' | 'paper' | 'night'>('paper');
  const [fontSize, setFontSize] = useState<number>(18);
  const [toc, setToc] = useState<Array<{ label: string; href: string }>>([]);
  const [showToc, setShowToc] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(false);
  const [progressPct, setProgressPct] = useState(0);

  const { flip, metricsRef: flipMetricsRef, trigger: triggerFlip, done: flipDone } = usePaperFlip();

  const palette = THEME_PALETTES[theme];
  const controlsActive = chromeVisible || showToc || showSettings;
  const glassSurfaceBg = palette.isDark ? 'rgba(30,29,26,0.74)' : 'rgba(252,249,242,0.76)';
  const glassBorder = palette.isDark ? 'rgba(255,255,255,0.12)' : 'rgba(33,28,22,0.10)';

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('one-library-reader-surface', { detail: { bg: palette.bg, isDark: palette.isDark } }),
    );
  }, [palette.bg, palette.isDark]);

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
          snapshotCanvas = captureStageSnapshotCanvas(el, palette.bg, {
            documentBody: iframeDoc.body,
            documentOffset: frameRect ? { left: frameRect.left, top: frameRect.top } : undefined,
          });
        }
      } catch {}
      const spread = !!el && el.clientWidth > el.clientHeight && el.clientWidth >= 1024;
      triggerFlip({
        dir,
        rtl,
        spread,
        paper: palette.bg,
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
    [palette.bg, palette.surface, rtl, triggerFlip],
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

        epubInstance = ePub(source);
        const rendition = epubInstance.renderTo(mountRef.current, {
          width: '100%',
          height: '100%',
          spread: 'none',
          flow: 'paginated',
        });
        renditionRef.current = rendition;

        rendition.themes.register('day', { body: { background: '#FCFBF9', color: '#1E1D1B' } });
        rendition.themes.register('paper', { body: { background: '#FAF7F0', color: '#211C16' } });
        rendition.themes.register('night', { body: { background: '#161614', color: '#E4DFD6' } });
        rendition.themes.select(theme);
        rendition.themes.fontSize(`${fontSize}px`);

        rendition.on('click', (ev: MouseEvent) => {
          const iframe = mountRef.current?.querySelector('iframe');
          const winW = iframe?.contentWindow?.innerWidth || mountRef.current?.clientWidth || 1;
          const winH = iframe?.contentWindow?.innerHeight || mountRef.current?.clientHeight || 1;
          const relX = ev.clientX / Math.max(1, winW);
          const relY = ev.clientY / Math.max(1, winH);
          if (relX < 0.14) {
            turnRef.current(rtl ? 'next' : 'prev', relY);
            return;
          }
          if (relX > 0.86) {
            turnRef.current(rtl ? 'prev' : 'next', relY);
            return;
          }
          setChromeVisible((v) => !v);
        });

        await rendition.display(initialCfi || undefined);
        if (cancelled) return;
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
  }, [book.id, epubUrl, initialCfi, rtl]);

  useEffect(() => {
    try {
      renditionRef.current?.themes?.select(theme);
    } catch {}
  }, [theme]);

  useEffect(() => {
    try {
      renditionRef.current?.themes?.fontSize?.(`${fontSize}px`);
    } catch {}
  }, [fontSize]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowToc(false);
        setShowSettings(false);
        setChromeVisible(false);
      } else if (e.key === 'ArrowLeft') {
        turnWithFlip(rtl ? 'next' : 'prev');
      } else if (e.key === 'ArrowRight') {
        turnWithFlip(rtl ? 'prev' : 'next');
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
  }, [rtl, turnWithFlip]);

  const prevPage = (cornerRelY = 0.84) => turnWithFlip(rtl ? 'next' : 'prev', cornerRelY);
  const nextPage = (cornerRelY = 0.84) => turnWithFlip(rtl ? 'prev' : 'next', cornerRelY);

  return (
    <div
      dir={uiRtl ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[200] w-full flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: palette.bg, color: palette.ink }}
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
            if (relX < 0.14) {
              prevPage(relY);
              return;
            }
            if (relX > 0.86) {
              nextPage(relY);
              return;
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

          {showSettings && (
            <div
              onClick={(e) => e.stopPropagation()}
              className={`fixed bottom-16 ${
                uiRtl ? 'left-4 sm:left-6' : 'right-4 sm:right-6'
              } w-72 max-w-[88vw] rounded-3xl backdrop-blur-2xl border p-4 shadow-[0_20px_50px_rgba(0,0,0,0.18)] z-40 space-y-3`}
              style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
            >
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-medium opacity-75">
                  {locale === 'en' ? 'Appearance' : locale === 'ar' ? 'المظهر' : '阅读外观'}
                </span>
                <button type="button" onClick={() => setShowSettings(false)} className="w-7 h-7 rounded-full flex items-center justify-center">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[13px]">{locale === 'en' ? 'Size' : locale === 'ar' ? 'الحجم' : '字号'}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFontSize((s) => Math.max(14, s - 1))}
                    className="w-7 h-7 rounded-full border flex items-center justify-center"
                    style={{ borderColor: glassBorder }}
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-[13px] w-8 text-center tabular-nums">{fontSize}</span>
                  <button
                    type="button"
                    onClick={() => setFontSize((s) => Math.min(32, s + 1))}
                    className="w-7 h-7 rounded-full border flex items-center justify-center"
                    style={{ borderColor: glassBorder }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[13px]">{locale === 'en' ? 'Theme' : locale === 'ar' ? 'الخلفية' : '底色'}</span>
                <div className="flex rounded-full border overflow-hidden" style={{ borderColor: glassBorder }}>
                  {(
                    [
                      { id: 'paper', zh: '纸', en: 'Paper', ar: 'ورقي' },
                      { id: 'day', zh: '日', en: 'Day', ar: 'نهاري' },
                      { id: 'night', zh: '夜', en: 'Night', ar: 'ليلي' },
                    ] as const
                  ).map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => setTheme(o.id)}
                      className="px-3 py-1 text-[12px]"
                      style={theme === o.id ? { backgroundColor: '#9B5B2E', color: '#fff' } : undefined}
                    >
                      {o[locale]}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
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
