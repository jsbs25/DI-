import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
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
import type { Book, BookAnnotation, BookReadingPosition } from '../../../types/index.ts';
import { AiReadingAssistant } from './AiReadingAssistant.tsx';
import type { ReadingAiAction } from '../../../../server/libraryReadingAi.ts';
import { createReaderQuoteContext } from './engine/annotations.ts';
import { extractWordPrefetchCandidates, prefetchWordsBatch } from '../../../utils/wordLookup.ts';
import { isBookRtl, type LibraryLocale } from './libraryTypes.ts';
import { deleteLocalAnnotation, loadLocalAnnotations, loadLocalBookBinary, saveLocalAnnotation } from './libraryStorage.ts';
import { captureStageSnapshotCanvas, PaperFlipOverlay, usePaperFlip, type ReaderChromeSnapshot } from './PaperFlip.tsx';
import { ReaderChrome } from './ReaderChrome.tsx';
import { loadReaderPreferences } from '../../../utils/readerPreferences.ts';

export interface EpubNativeFallbackProps {
  book: Book;
  epubUrl?: string;
  locale: LibraryLocale;
  initialCfi?: string;
  onClose: () => void;
  onCfiChange?: (cfi: string, progressPct: number) => void;
}

const THEME_PALETTES = {
  paper: { bg: '#FAF7F0', surface: '#F2ECE0', ink: '#2B2623', isDark: false },
  day: { bg: '#FCFBF9', surface: '#F5F2EC', ink: '#1D1D1F', isDark: false },
  night: { bg: '#080809', surface: '#141416', ink: '#E5E5EA', isDark: true },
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
  const readerRootRef = useRef<HTMLDivElement>(null);
  const readerChromeSnapshotRef = useRef<ReaderChromeSnapshot>({
    title: book.title,
    caption: '',
    progress: 0,
    dark: false,
    direction: locale === 'ar' ? 'rtl' : 'ltr',
  });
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
  const [currentCfi, setCurrentCfi] = useState('');
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPayload, setAiPayload] = useState<{ text: string; action?: ReadingAiAction; seq: number }>({
    text: '',
    seq: 0,
  });
  const [annotations, setAnnotations] = useState<BookAnnotation[]>(() => loadLocalAnnotations(book.id, book.ownerId || 'shared'));

  useEffect(() => {
    setAnnotations(loadLocalAnnotations(book.id, book.ownerId || 'shared'));
  }, [book.id, book.ownerId]);

  const activeBookmark = annotations.find((item) => item.kind === 'bookmark' && item.chapterId === 'epub_progress' && item.pageIndex === Math.round(progressPct));
  const toggleBookmark = useCallback(() => {
    if (activeBookmark) {
      deleteLocalAnnotation(book.id, activeBookmark.id, book.ownerId || 'shared');
      setAnnotations((items) => items.filter((item) => item.id !== activeBookmark.id));
      return;
    }
    const annotation: BookAnnotation = {
      id: `ann_epub_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      bookId: book.id,
      chapterId: currentCfi || 'epub_progress',
      selectedText: book.title,
      note: `EPUB · ${Math.round(progressPct)}%`,
      kind: 'bookmark',
      pageIndex: Math.round(progressPct),
      readerLocation: currentCfi ? {
        type: 'epub-cfi',
        cfi: currentCfi,
        progression: progressPct / 100,
      } : undefined,
      createdAt: new Date().toISOString(),
    };
    const next = saveLocalAnnotation(book.id, annotation, book.ownerId || 'shared');
    setAnnotations(next);
  }, [activeBookmark, book.id, book.ownerId, book.title, currentCfi, progressPct]);

  const { flip, metricsRef: flipMetricsRef, trigger: triggerFlip, done: flipDone } = usePaperFlip();

  const palette = THEME_PALETTES[theme];
  const controlsActive = chromeVisible || showToc || showSettings;
  const readerChromeCaption =
    locale === 'en' ? `${progressPct}% read`
      : locale === 'ar' ? `${progressPct}% مقروء`
        : `已阅读 ${progressPct}%`;
  readerChromeSnapshotRef.current = {
    title: book.title,
    caption: readerChromeCaption,
    progress: progressPct,
    dark: palette.isDark,
    direction: locale === 'ar' ? 'rtl' : 'ltr',
  };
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
          snapshotCanvas = captureStageSnapshotCanvas(readerRootRef.current || el, palette.bg, {
            documentBody: iframeDoc.body,
            documentOffset: frameRect ? { left: frameRect.left, top: frameRect.top } : undefined,
            readerChrome: readerChromeSnapshotRef.current,
          });
        }
      } catch {}
      const spread = !!el && el.clientWidth > el.clientHeight && el.clientWidth >= 1024;
      triggerFlip({
        dir,
        mode: loadReaderPreferences().pageTransition === 'slide' ? 'cover' : 'curl',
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

        const cjkParagraphStyle = {
          'p:lang(zh), p:lang(ja), p:lang(ko)': {
            'text-align': 'justify',
            'text-align-last': 'start',
            'text-justify': 'inter-character',
            'line-height': '1.78',
            'margin-block': '0 0.82em',
            'text-indent': '2em',
            'line-break': 'strict',
            'unicode-bidi': 'plaintext',
          },
          'p:lang(ar), p:lang(fa), p:lang(ur), [dir="rtl"] p': {
            'direction': 'rtl',
            'text-align': 'start',
            'text-indent': '0',
            'margin-block': '0 0.82em',
            'line-height': '1.95',
            'letter-spacing': '0',
            'unicode-bidi': 'plaintext',
          },
          'bdi, [dir="auto"]': { 'unicode-bidi': 'isolate' },
          'bdi[dir="rtl"]': { 'margin-inline': '3px', 'padding-inline': '3px' },
        };
        rendition.themes.register('day', { body: { background: '#FCFBF9', color: '#1E1D1B' }, ...cjkParagraphStyle });
        rendition.themes.register('paper', { body: { background: '#FAF7F0', color: '#211C16' }, ...cjkParagraphStyle });
        rendition.themes.register('night', { body: { background: '#080809', color: '#E5E5EA' }, ...cjkParagraphStyle });
        rendition.themes.select(theme);
        rendition.themes.fontSize(`${fontSize}px`);

        rendition.on('click', (ev: MouseEvent) => {
          const iframe = mountRef.current?.querySelector('iframe');
          const winW = iframe?.contentWindow?.innerWidth || mountRef.current?.clientWidth || 1;
          const winH = iframe?.contentWindow?.innerHeight || mountRef.current?.clientHeight || 1;
          const relX = ev.clientX / Math.max(1, winW);
          const iframeRect = iframe?.getBoundingClientRect();
          const rootRect = readerRootRef.current?.getBoundingClientRect();
          const pageClientY = (iframeRect?.top || 0) + ev.clientY;
          const relY = rootRect
            ? (pageClientY - rootRect.top) / Math.max(1, rootRect.height)
            : ev.clientY / Math.max(1, winH);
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
          if (cfi) {
            setCurrentCfi(cfi);
            onCfiChangeRef.current?.(cfi, pct);
          }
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
    const handlePreferences = (event: Event) => {
      const patch = (event as CustomEvent<Record<string, unknown>>).detail;
      if (!patch || typeof patch !== 'object') return;
      if (typeof patch.fontSize === 'number') setFontSize(Math.min(34, Math.max(14, patch.fontSize)));
      const themeName = String(patch.appleTheme || patch.bgPreset || '');
      if (/night|dark/i.test(themeName)) setTheme('night');
      else if (/paper|sepia|calm/i.test(themeName)) setTheme('paper');
      else if (/day|light|white/i.test(themeName)) setTheme('day');
    };
    window.addEventListener('one-reading-engine-preferences', handlePreferences);
    return () => window.removeEventListener('one-reading-engine-preferences', handlePreferences);
  }, []);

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

  const extractVisiblePageText = useCallback((): string => {
    try {
      const iframe = mountRef.current?.querySelector('iframe') as HTMLIFrameElement | null;
      const body = iframe?.contentDocument?.body;
      return String(body?.innerText || body?.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 2200);
    } catch {
      return '';
    }
  }, []);

  const prefetchedFallbackCfisRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (loading) return;
    const words = extractWordPrefetchCandidates(extractVisiblePageText(), 12);
    if (words.length === 0) return;
    const locationKey = currentCfi || `progress:${progressPct}`;
    const key = `${book.id}:${locationKey}:${locale}`;
    if (prefetchedFallbackCfisRef.current.has(key)) return;
    prefetchedFallbackCfisRef.current.add(key);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void prefetchWordsBatch(words, { bookTitle: book.title, lang: locale, signal: controller.signal });
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [book.id, book.title, currentCfi, extractVisiblePageText, loading, locale, progressPct]);

  const openAiWithCurrentPage = useCallback((action: ReadingAiAction = 'explain') => {
    const text = extractVisiblePageText() || book.title;
    setAiPayload((previous) => ({ text, action, seq: previous.seq + 1 }));
    setAiOpen(true);
  }, [book.title, extractVisiblePageText]);

  useEffect(() => {
    const handleEngineCommand = (event: Event) => {
      const detail = (event as CustomEvent).detail as { type?: string; locator?: { type?: string; cfi?: string } } | undefined;
      if (!detail) return;
      if (detail.type === 'next') nextPage();
      else if (detail.type === 'previous') prevPage();
      else if (detail.type === 'goTo' && detail.locator?.type === 'epub-cfi' && detail.locator.cfi) {
        void renditionRef.current?.display?.(detail.locator.cfi);
      }
    };
    window.addEventListener('one-epub-reader-command', handleEngineCommand);
    return () => window.removeEventListener('one-epub-reader-command', handleEngineCommand);
  }, [rtl]);

  return (
    <div
      ref={readerRootRef}
      dir={uiRtl ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[200] w-full flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: palette.bg, color: palette.ink }}
    >
      <ReaderChrome
        title={book.title}
        visible={controlsActive}
        dark={palette.isDark}
        surfaceColor={palette.bg}
        progress={progressPct}
        caption={readerChromeCaption}
        curling={Boolean(flip)}
        bookmarkActive={Boolean(activeBookmark)}
        onBack={onClose}
        onBookmark={toggleBookmark}
        locale={locale}
        actions={[
          {
            id: 'contents',
            label: locale === 'en' ? 'Contents' : locale === 'ar' ? 'الفهرس' : '目录',
            icon: ListTree,
            disabled: toc.length === 0,
            active: showToc,
            onSelect: () => {
              setShowToc(true);
              setShowSettings(false);
            },
          },
          {
            id: 'appearance',
            label: locale === 'en' ? 'Font & appearance' : locale === 'ar' ? 'الخط والمظهر' : '字体与主题设置',
            icon: Type,
            active: showSettings,
            onSelect: () => {
              setShowSettings(true);
              setShowToc(false);
            },
          },
          {
            id: 'reading-ai',
            label: locale === 'en' ? 'Explain this page' : locale === 'ar' ? 'اشرح هذه الصفحة' : '精讲当前页面',
            icon: BookOpen,
            onSelect: () => {
              setShowSettings(false);
              setShowToc(false);
              openAiWithCurrentPage('explain');
            },
          },
        ]}
      />
      {flip && <PaperFlipOverlay flip={flip} metricsRef={flipMetricsRef} onDone={flipDone} />}

      <div className="relative flex-1 min-h-0 flex overflow-hidden pt-[calc(var(--one-reader-safe-top)_+_3.5rem)] pb-[calc(var(--one-reader-safe-bottom)_+_3rem)]">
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
              className={`fixed bottom-[calc(var(--one-reader-safe-bottom)_+_5.5rem)] ${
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

      <AiReadingAssistant
        open={aiOpen}
        book={book}
        chapterId={currentCfi || 'epub-current-page'}
        chapterTitle={book.title}
        readerFormat="epub"
        readerLocation={currentCfi ? {
          type: 'epub-cfi',
          cfi: currentCfi,
          progression: progressPct / 100,
        } : undefined}
        selectedText={aiPayload.text}
        contextPassage={aiPayload.text}
        autoAction={aiPayload.action}
        autoRunSeq={aiPayload.seq}
        locale={locale}
        dark={palette.isDark}
        onClose={() => setAiOpen(false)}
        onSaveAsNote={async (payload) => {
          const locator: BookReadingPosition | undefined = currentCfi ? {
            type: 'epub-cfi',
            cfi: currentCfi,
            progression: progressPct / 100,
          } : undefined;
          const annotation: BookAnnotation = {
            id: `ann_epub_ai_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            bookId: book.id,
            chapterId: currentCfi || 'epub-current-page',
            selectedText: payload.selectedText,
            note: payload.note,
            aiExplanation: payload.aiExplanation,
            kind: 'note',
            readerLocation: locator,
            quoteContext: createReaderQuoteContext(extractVisiblePageText(), payload.selectedText) || undefined,
            createdAt: new Date().toISOString(),
          };
          setAnnotations(saveLocalAnnotation(book.id, annotation, book.ownerId || 'shared'));
        }}
      />
    </div>
  );
};
