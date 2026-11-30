import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignJustify,
  AlignLeft,
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Copy,
  CornerUpLeft,
  Highlighter,
  Languages,
  List,
  Loader2,
  Maximize,
  Minimize,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Send,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Book, Language } from '../../types/index.ts';
import { CleanReadingProse } from './CleanReadingProse.tsx';
import {
  PrecisionTranslationPanel,
  type PrecisionPageTranslationState,
  type PrecisionTargetLang,
} from './PrecisionTranslationPanel.tsx';
import {
  prefetchExpressiveSpeech,
  speakExpressively,
  splitTextForExpressiveSpeech,
  stopExpressiveSpeech,
} from '../../utils/expressiveSpeech.ts';
import {
  DEFAULT_READER_PREFS,
  READER_BG_PRESETS,
  READER_FONT_FAMILIES,
  TEXT_COLOR_PRESETS,
  isArabicReaderFont,
  loadBookProgress,
  loadReaderPreferences,
  normalizeBgPreset,
  normalizeLayoutMode,
  resolveFontCss,
  resolveReaderPalette,
  sanitizeCustomFontName,
  saveBookProgress,
  saveReaderPreferences,
  type BookBookmarkItem,
  type ReaderBgPresetId,
  type ReaderPreferences,
} from '../../utils/readerPreferences.ts';

interface EpubReaderProps {
  book: Book;
  onClose: () => void;
  initialCfi?: string;
  ownerId?: string;
  lang?: Language;
  onProgress?: (progress: number, cfi: string, bookId: string, ownerId?: string, keepalive?: boolean) => void;
  onSessionExitSummary?: (payload: {
    bookId?: string;
    bookTitle: string;
    author?: string;
    coverImage?: string;
    formatType: 'pdf' | 'epub' | 'ebook';
    startPage: number;
    endPage: number;
    pagesRead: number;
    totalPages?: number;
    progressPct?: number;
    excerpt: string;
  }) => void;
}

interface FlatTocItem {
  id: string;
  href: string;
  label: string;
  depth: number;
}

interface EpubHighlightItem {
  id: string;
  cfiRange: string;
  quote: string;
  note?: string;
  color: string;
  chapterTitle?: string;
  createdAt: string;
}

interface EpubSearchHit {
  cfi: string;
  excerpt: string;
  chapterLabel: string;
}

const HIGHLIGHT_COLORS: Array<{ id: string; label: string; fill: string; swatch: string }> = [
  { id: 'amber', label: '琥珀', fill: 'rgba(245, 194, 66, 0.36)', swatch: '#F2C14E' },
  { id: 'mint', label: '青竹', fill: 'rgba(127, 163, 114, 0.34)', swatch: '#7FA372' },
  { id: 'sky', label: '晴空', fill: 'rgba(122, 155, 181, 0.32)', swatch: '#7A9BB5' },
  { id: 'rose', label: '茜红', fill: 'rgba(227, 155, 180, 0.34)', swatch: '#E39BB4' },
  { id: 'lavender', label: '丁香', fill: 'rgba(160, 139, 181, 0.32)', swatch: '#A08BB5' },
];

function getSafeSourceUrl(value?: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    /* Show no source link when the stored URL is malformed. */
  }
  return null;
}

function flattenTocItems(
  items: any[],
  depth = 0,
  visited: WeakSet<object> = new WeakSet(),
  out: FlatTocItem[] = []
): FlatTocItem[] {
  if (!Array.isArray(items) || depth > 12 || out.length >= 2000) return out;
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    if (visited.has(it)) continue;
    visited.add(it);
    out.push({
      id: String(it.id || `${depth}_${out.length}_${it.href || ''}`),
      href: String(it.href || ''),
      label: String(it.label || '').trim() || 'Untitled',
      depth,
    });
    if (out.length >= 2000) break;
    if (Array.isArray(it.subitems) && it.subitems.length > 0) {
      flattenTocItems(it.subitems, depth + 1, visited, out);
    }
  }
  return out;
}

function extractParentFontFaceCss(): string {
  const rules: string[] = [];
  try {
    const baseHref = window.location.origin;
    for (const sheet of Array.from(document.styleSheets)) {
      let cssRules: CSSRuleList | null = null;
      try {
        cssRules = sheet.cssRules;
      } catch {
        continue;
      }
      if (!cssRules) continue;
      for (const rule of Array.from(cssRules)) {
        if (rule.type === CSSRule.FONT_FACE_RULE) {
          // Resolve relative font asset URLs against app origin so blob/srcdoc EPUB iframes load fonts cleanly
          const fixed = rule.cssText.replace(/url\((['"]?)(\/[^)'"]+)\1\)/g, `url($1${baseHref}$2$1)`);
          rules.push(fixed);
        }
      }
    }
  } catch {
    // ignore stylesheet introspection errors
  }
  return rules.join('\n');
}

function normalizeEpubHref(href: string): string {
  const clean = String(href || '').split('#')[0].trim();
  if (!clean) return '';
  try {
    return decodeURIComponent(clean).replace(/^(\.\/|\.\.\/)+/, '').replace(/^\/+/, '');
  } catch {
    return clean.replace(/^(\.\/|\.\.\/)+/, '').replace(/^\/+/, '');
  }
}

function hrefMatchesActive(tocHref: string, activeHref: string): boolean {
  if (!tocHref || !activeHref) return false;
  if (tocHref === activeHref) return true;
  const a = normalizeEpubHref(tocHref);
  const b = normalizeEpubHref(activeHref);
  if (!a || !b) return false;
  return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

function resolveEpubMarginPx(mode: ReaderPreferences['marginMode'], isMobile: boolean): number {
  if (isMobile) {
    if (mode === 'compact') return 14;
    if (mode === 'generous') return 30;
    return 20;
  }
  if (mode === 'compact') return 26;
  if (mode === 'generous') return 72;
  return 46;
}

function resolveEpubContainerMaxWidth(
  widthMode: ReaderPreferences['widthMode'],
  isSpread: boolean
): string {
  if (isSpread) return '1280px';
  if (widthMode === 'narrow') return '680px';
  if (widthMode === 'wide') return '1080px';
  return '880px';
}

function localAnnotationsKey(bookId: string): string {
  return `earth_one_epub_annotations:v1:${bookId}`;
}

function loadLocalHighlights(bookId: string): EpubHighlightItem[] {
  try {
    const raw = localStorage.getItem(localAnnotationsKey(bookId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalHighlights(bookId: string, items: EpubHighlightItem[]): void {
  try {
    localStorage.setItem(localAnnotationsKey(bookId), JSON.stringify(items.slice(0, 300)));
  } catch {
    // ignore quota errors
  }
}

/**
 * Professional EPUB 2 & EPUB 3 Reader built on epub.js.
 * Preserves same-origin proxy & rights verification while delivering Apple Books / Readest grade
 * typography, Arabic RTL shaping & font injection, highlights, notes, bookmarks, full-text search,
 * chapter preloading, single/spread/scroll layouts, and immersive distraction-free chrome.
 */
export const EpubReader: React.FC<EpubReaderProps> = ({
  book,
  onClose,
  initialCfi,
  ownerId,
  lang = 'zh',
  onProgress,
  onSessionExitSummary,
}) => {
  const isZh = lang === 'zh';
  const officialSourceUrl = getSafeSourceUrl(book.externalReadUrl) || getSafeSourceUrl(book.sourceUrl);
  const bookKey = useMemo(() => `epub:${book.id}`, [book.id]);

  // Unified persisted reader preferences
  const [prefs, setPrefs] = useState<ReaderPreferences>(() => loadReaderPreferences());
  const palette = useMemo(() => resolveReaderPalette(prefs), [prefs]);
  const normalizedLayout = useMemo(() => normalizeLayoutMode(prefs.layoutMode), [prefs.layoutMode]);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024
  );

  // RTL detection (book metadata, OPF direction, language code, Arabic title/content)
  const [autoDetectedRtl, setAutoDetectedRtl] = useState(() =>
    /^(ar|he|fa|ur|ps|sd|yi|ug|dv|ku)\b/i.test(book.language || '') ||
    /[\u0600-\u06FF\u0750-\u077F]/.test(book.title || '')
  );
  const isRtl = useMemo(() => {
    if (prefs.readingDirection === 'rtl') return true;
    if (prefs.readingDirection === 'ltr') return false;
    return autoDetectedRtl;
  }, [prefs.readingDirection, autoDetectedRtl]);

  const effectiveFontCss = useMemo(() => {
    if (isRtl && !isArabicReaderFont(prefs.fontFamily) && prefs.fontFamily !== 'custom') {
      return '"Amiri", "Noto Naskh Arabic", "Scheherazade New", "Traditional Arabic", serif';
    }
    return resolveFontCss(prefs.fontFamily, prefs.customFontFamily);
  }, [isRtl, prefs.fontFamily, prefs.customFontFamily]);

  const updatePrefs = useCallback((patch: Partial<ReaderPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveReaderPreferences(next);
      return next;
    });
  }, []);

  // Core epub.js refs & state
  const viewerRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const bookInstanceRef = useRef<any>(null);
  const renditionRef = useRef<any>(null);
  const currentCfiRef = useRef<string>(initialCfi || loadBookProgress(bookKey)?.cfi || '');
  const preloadedHrefsRef = useRef<Set<string>>(new Set());

  const [toc, setToc] = useState<FlatTocItem[]>([]);
  const [activeHref, setActiveHref] = useState('');
  const [currentCfi, setCurrentCfi] = useState<string>(() => currentCfiRef.current);
  const [currentChapterTitle, setCurrentChapterTitle] = useState('');
  const [chapterPageInfo, setChapterPageInfo] = useState<{ page: number; total: number } | null>(null);
  const [epubSpecVersion, setEpubSpecVersion] = useState<'EPUB 3' | 'EPUB 2'>('EPUB 3');
  const [isFixedLayout, setIsFixedLayout] = useState(false);
  const [jumpBackLoc, setJumpBackLoc] = useState<{ cfi: string; label: string; progress: number } | null>(null);
  const [scrubPreviewPct, setScrubPreviewPct] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(() => loadBookProgress(bookKey)?.progressPct || 0);
  const [locationsReady, setLocationsReady] = useState(false);
  const bookIdRef = useRef(book.id);
  const prevBookIdRef = useRef(book.id);
  bookIdRef.current = book.id;
  const isFixedLayoutRef = useRef(isFixedLayout);
  isFixedLayoutRef.current = isFixedLayout;

  // UI Overlays & Immersive Chrome
  const [chromeVisible, setChromeVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<'toc' | 'bookmarks' | 'notes'>('toc');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  // Search state
  const [searchInput, setSearchInput] = useState('');
  const [searchRunning, setSearchRunning] = useState(false);
  const [searchHits, setSearchHits] = useState<EpubSearchHit[]>([]);
  const [searchActiveQuery, setSearchActiveQuery] = useState('');
  const searchTokenRef = useRef(0);

  // Bookmarks, Highlights & Notes
  const [bookmarks, setBookmarks] = useState<BookBookmarkItem[]>(() => loadBookProgress(bookKey)?.bookmarks || []);
  const [highlights, setHighlights] = useState<EpubHighlightItem[]>(() => loadLocalHighlights(book.id));
  const [selectionPopup, setSelectionPopup] = useState<{
    cfiRange: string;
    text: string;
    noteDraft: string;
    editingNote: boolean;
  } | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);
  // ONE AI Reading Companion for EPUB
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiTab, setAiTab] = useState<'explain' | 'qa' | 'summary'>('explain');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiExplainText, setAiExplainText] = useState('');
  const [aiQuestionInput, setAiQuestionInput] = useState('');
  const [aiQaHistory, setAiQaHistory] = useState<Array<{ q: string; a: string }>>([]);
  const [aiSummaryText, setAiSummaryText] = useState('');
  const [selectionTranslation, setSelectionTranslation] = useState<{ loading: boolean; text: string } | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const readAloudRunIdRef = useRef(0);

  // Precision Page-by-Page 1-to-1 Aligned Translation for EPUB
  const [precisionPanelOpen, setPrecisionPanelOpen] = useState(false);
  const [precisionTargetLang, setPrecisionTargetLang] = useState<PrecisionTargetLang>(() => (isZh ? 'zh' : 'en'));
  const [precisionPageMap, setPrecisionPageMap] = useState<Record<string, PrecisionPageTranslationState>>({});
  const precisionInFlightRef = useRef<Set<string>>(new Set());

  // Keep refs of dynamic values for epub.js event handlers without recreating rendition
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const paletteRef = useRef(palette);
  paletteRef.current = palette;
  const isRtlRef = useRef(isRtl);
  isRtlRef.current = isRtl;
  const effectiveFontCssRef = useRef(effectiveFontCss);
  effectiveFontCssRef.current = effectiveFontCss;
  const tocRef = useRef(toc);
  tocRef.current = toc;
  const activeHrefRef = useRef(activeHref);
  activeHrefRef.current = activeHref;
  const highlightsRef = useRef(highlights);
  highlightsRef.current = highlights;
  const bookmarksRef = useRef(bookmarks);
  bookmarksRef.current = bookmarks;
  const viewportWidthRef = useRef(viewportWidth);
  viewportWidthRef.current = viewportWidth;

  // Progress queue & flush
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const pendingProgressRef = useRef<{ progress: number; cfi: string; bookId: string; ownerId?: string } | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushProgress = useCallback((keepalive = false) => {
    if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
    progressTimerRef.current = null;
    const pending = pendingProgressRef.current;
    pendingProgressRef.current = null;
    if (pending) {
      onProgressRef.current?.(pending.progress, pending.cfi, pending.bookId, pending.ownerId, keepalive);
    } else if (keepalive && currentCfiRef.current && currentCfiRef.current.startsWith('epubcfi(')) {
      const latestBookId = bookIdRef.current;
      if (ownerId && !latestBookId.startsWith('local_')) {
        onProgressRef.current?.(progressRef.current, currentCfiRef.current, latestBookId, ownerId, true);
      }
    }
  }, [ownerId]);

  const progressRef = useRef(progress);
  progressRef.current = progress;
  const chapterTitleRef = useRef(currentChapterTitle);
  chapterTitleRef.current = currentChapterTitle;

  const queueProgress = useCallback(
    (nextProgress: number, cfi: string, chapterTitle: string) => {
      const clampedPct = Math.max(0, Math.min(100, Math.round(nextProgress)));
      const activeBookId = bookIdRef.current;
      const activeKey = `epub:${activeBookId}`;
      // Always persist locally with timestamp (even for guests or when offline)
      saveBookProgress({
        bookKey: activeKey,
        title: book.title,
        sourceUrl: book.epubUrl,
        pageNumber: Math.max(1, clampedPct),
        totalPages: 100,
        chapterTitle,
        cfi,
        scrollRatio: clampedPct / 100,
        progressPct: clampedPct,
        bookmarks: bookmarksRef.current,
        updatedAt: new Date().toISOString(),
      });
      if (cfi.startsWith('epubcfi(') && cfi.length <= 2048) {
        pendingProgressRef.current = { progress: clampedPct, cfi, bookId: activeBookId, ownerId };
        if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
        progressTimerRef.current = setTimeout(() => flushProgress(false), 600);
      }
    },
    [book.title, book.epubUrl, ownerId, flushProgress]
  );

  // Seamlessly migrate progress when a locally uploaded EPUB receives its persisted server bookId
  useEffect(() => {
    const prevId = prevBookIdRef.current;
    if (prevId !== book.id && prevId.startsWith('local_') && !book.id.startsWith('local_')) {
      prevBookIdRef.current = book.id;
      const cfi = currentCfiRef.current;
      if (cfi && cfi.startsWith('epubcfi(')) {
        queueProgress(progressRef.current, cfi, chapterTitleRef.current);
        flushProgress(false);
      }
    } else {
      prevBookIdRef.current = book.id;
    }
  }, [book.id, queueProgress, flushProgress]);

  // Flush reading progress reliably on tab switch / page unload (keepalive)
  useEffect(() => {
    const onPageHide = () => flushProgress(true);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushProgress(true);
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [flushProgress]);

  const sessionStartPctRef = useRef<number | null>(null);
  const visitedEpubStepsRef = useRef<number>(0);
  const visitedEpubTextsRef = useRef<Map<string, string>>(new Map());
  const onSessionExitSummaryRef = useRef(onSessionExitSummary);
  onSessionExitSummaryRef.current = onSessionExitSummary;

  const handleToggleReadAloud = useCallback(async () => {
    if (isSpeaking) {
      readAloudRunIdRef.current += 1;
      stopExpressiveSpeech();
      setIsSpeaking(false);
      return;
    }

    let rawText = '';
    try {
      const contentsList = renditionRef.current?.getContents?.() || [];
      rawText = contentsList
        .map((c: any) => String(c?.document?.body?.innerText || c?.document?.body?.textContent || '').trim())
        .filter(Boolean)
        .join('\n\n')
        .trim();
    } catch {
      rawText = '';
    }

    const clean = rawText
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+\n/g, '\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim()
      .slice(0, 3200);
    if (!clean) return;

    const runId = ++readAloudRunIdRef.current;
    setIsSpeaking(true);
    const chunks = splitTextForExpressiveSpeech(clean, 420);
    const detectedLang: 'zh' | 'ar' | 'en' = /[\u4e00-\u9fff]/.test(clean)
      ? 'zh'
      : /[\u0600-\u06FF]/.test(clean)
        ? 'ar'
        : book.language === 'ar' || book.language === 'en' || book.language === 'zh'
          ? book.language
          : 'zh';

    try {
      for (let i = 0; i < chunks.length; i++) {
        if (readAloudRunIdRef.current !== runId) break;
        const nextChunk = chunks[i + 1];
        if (nextChunk) {
          prefetchExpressiveSpeech({
            text: nextChunk,
            lang: detectedLang,
            module: 'library',
            emotion: 'storyteller',
          });
        }
        await speakExpressively({
          text: chunks[i],
          lang: detectedLang,
          module: 'library',
          emotion: 'storyteller',
          rate: detectedLang === 'zh' ? 0.96 : 0.98,
        });
      }
    } finally {
      if (readAloudRunIdRef.current === runId) {
        setIsSpeaking(false);
      }
    }
  }, [isSpeaking, book.language]);

  const closeReader = useCallback(() => {
    readAloudRunIdRef.current += 1;
    stopExpressiveSpeech();
    setIsSpeaking(false);
    flushProgress(false);
    if (onSessionExitSummaryRef.current && visitedEpubStepsRef.current >= 2) {
      const startPage = Math.max(1, sessionStartPctRef.current ?? 1);
      const endPage = Math.max(startPage, progressRef.current || startPage);
      const pagesRead = Math.max(visitedEpubStepsRef.current, Math.abs(endPage - startPage) + 1);
      const excerpt = Array.from(visitedEpubTextsRef.current.entries())
        .slice(-6)
        .map(([label, txt]) => `【${label}】\n${txt}`)
        .join('\n\n')
        .slice(0, 8000);
      onSessionExitSummaryRef.current({
        bookId: bookIdRef.current,
        bookTitle: book.title,
        author: book.author,
        coverImage: book.coverImage,
        formatType: 'epub',
        startPage,
        endPage,
        pagesRead,
        totalPages: 100,
        progressPct: progressRef.current,
        excerpt,
      });
    }
    onClose();
  }, [flushProgress, onClose, book.title, book.author, book.coverImage]);

  // Responsive viewport width tracking
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Fullscreen listener
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await (dialogRef.current || document.documentElement).requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      setChromeVisible((v) => !v);
    }
  }, []);

  // Load server annotations (bookmarks & highlights) when available
  useEffect(() => {
    if (book.id.startsWith('local_')) return;
    let cancelled = false;
    fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !Array.isArray(data?.annotations)) return;
        const serverBookmarks: BookBookmarkItem[] = [];
        const serverHighlights: EpubHighlightItem[] = [];
        for (const a of data.annotations) {
          if (a?.kind === 'bookmark' && typeof a?.cfi === 'string' && a.cfi.startsWith('epubcfi(')) {
            serverBookmarks.push({
              id: String(a.id),
              pageNumber: Number(a.pageNumber || 1),
              cfi: a.cfi,
              label: a.chapterTitle || '书签',
              excerpt: String(a.quote || a.note || '').slice(0, 90),
              createdAt: String(a.createdAt || new Date().toISOString()),
            });
          } else if (
            (a?.kind === 'highlight' || a?.kind === 'note') &&
            typeof a?.cfi === 'string' &&
            a.cfi.startsWith('epubcfi(')
          ) {
            serverHighlights.push({
              id: String(a.id),
              cfiRange: a.cfi,
              quote: String(a.quote || ''),
              note: a.note ? String(a.note) : undefined,
              color: String(a.color || 'amber'),
              chapterTitle: a.chapterTitle ? String(a.chapterTitle) : undefined,
              createdAt: String(a.createdAt || new Date().toISOString()),
            });
          }
        }
        if (serverBookmarks.length > 0) {
          setBookmarks((prev) => {
            const byCfi = new Map<string, BookBookmarkItem>();
            for (const b of [...serverBookmarks, ...prev]) {
              const key = b.cfi || b.id;
              if (!byCfi.has(key)) byCfi.set(key, b);
            }
            return Array.from(byCfi.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          });
        }
        if (serverHighlights.length > 0) {
          setHighlights((prev) => {
            const byCfi = new Map<string, EpubHighlightItem>();
            for (const h of [...serverHighlights, ...prev]) {
              if (!byCfi.has(h.cfiRange)) byCfi.set(h.cfiRange, h);
            }
            const merged = Array.from(byCfi.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
            saveLocalHighlights(book.id, merged);
            return merged;
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [book.id]);

  // Apply standard EPUB 2 & EPUB 3 typography, theme, RTL shaping, semantic footnotes, ruby & code preservation
  const applyStylesToRendition = useCallback((rend: any) => {
    if (!rend) return;
    const p = prefsRef.current;
    const pal = paletteRef.current;
    const rtl = isRtlRef.current;
    const fontFamily = effectiveFontCssRef.current;
    const isMobile = viewportWidthRef.current < 640;
    const marginPx = resolveEpubMarginPx(p.marginMode, isMobile);
    const effectiveLineHeight = rtl ? Math.max(p.lineHeight, 2.05) : p.lineHeight;
    const effectiveFontSize = rtl ? Math.max(p.fontSize + 2, 18) : p.fontSize;
    const effectiveLetterSpacing = rtl ? '0' : `${p.letterSpacing}em`;
    const effectiveAlign = rtl ? (p.align === 'left' ? 'right' : 'justify') : p.align;

    // Preserve EPUB 3 Fixed-Layout (pre-paginated) author geometry without destructive CSS overrides
    if (isFixedLayoutRef.current) {
      try {
        rend.themes.default({
          html: {
            background: `${pal.paper} !important`,
          },
          body: {
            margin: '0 auto !important',
          },
          'img, svg': {
            'max-width': '100% !important',
            'max-height': '100% !important',
          },
        });
      } catch {
        // ignore
      }
      return;
    }

    try {
      rend.themes.default({
        html: {
          direction: rtl ? 'rtl !important' : 'ltr !important',
          background: `${pal.paper} !important`,
          color: `${pal.ink} !important`,
          'text-rendering': 'optimizeLegibility',
          '-webkit-font-smoothing': 'antialiased',
        },
        body: {
          direction: rtl ? 'rtl !important' : 'ltr !important',
          background: `${pal.paper} !important`,
          color: `${pal.ink} !important`,
          'font-family': `${fontFamily} !important`,
          'font-size': `${effectiveFontSize}px !important`,
          'line-height': `${effectiveLineHeight} !important`,
          'letter-spacing': `${effectiveLetterSpacing} !important`,
          'padding-left': `${marginPx}px !important`,
          'padding-right': `${marginPx}px !important`,
          'padding-top': '22px !important',
          'padding-bottom': '32px !important',
          'font-feature-settings': rtl ? '"liga" 1, "calt" 1, "mark" 1, "mkmk" 1' : '"kern" 1, "liga" 1, "palt" 1',
          'font-kerning': 'normal',
          'line-break': 'strict',
          'hanging-punctuation': 'allow-end',
          'unicode-bidi': 'plaintext',
          'overflow-wrap': 'break-word',
          'word-break': 'normal',
          hyphens: rtl ? 'none' : 'auto',
        },
        'p, li, dd, dt': {
          color: `${pal.ink} !important`,
          'font-family': 'inherit !important',
          'line-height': `${effectiveLineHeight} !important`,
          'letter-spacing': `${effectiveLetterSpacing} !important`,
          'text-align': effectiveAlign,
          'line-break': 'strict',
          'hanging-punctuation': 'allow-end',
          'unicode-bidi': 'plaintext',
        },
        p: {
          'margin-bottom': `${p.paragraphSpacing}em !important`,
        },
        blockquote: {
          color: `${pal.muted} !important`,
          'border-inline-start': `2px solid ${pal.border} !important`,
          'padding-inline-start': '1.05em !important',
          margin: '1.15em 0 !important',
          'font-style': rtl ? 'normal' : 'italic',
          'unicode-bidi': 'plaintext',
        },
        'h1, h2, h3, h4, h5, h6': {
          color: `${pal.ink} !important`,
          'font-family': 'inherit !important',
          'font-weight': '650 !important',
          'letter-spacing': rtl ? '0 !important' : undefined,
          'unicode-bidi': 'plaintext',
          'line-height': '1.38 !important',
          margin: '1.35em 0 0.6em !important',
          'break-after': 'avoid',
          'page-break-after': 'avoid',
        },
        'pre, code, kbd, samp': {
          'font-family': '"JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, Consolas, monospace !important',
          'letter-spacing': '0 !important',
          'text-align': 'left !important',
          direction: 'ltr !important',
          'unicode-bidi': 'isolate',
        },
        pre: {
          background: `${pal.surface} !important`,
          border: `1px solid ${pal.border} !important`,
          'border-radius': '8px !important',
          padding: '0.85em 1em !important',
          'overflow-x': 'auto !important',
          'font-size': '0.86em !important',
          'line-height': '1.55 !important',
        },
        a: {
          color: `${pal.isDark ? '#C6CCD5' : '#2B2B2E'} !important`,
          'text-decoration-thickness': '1px',
          'text-underline-offset': '3px',
        },
        'img, svg, video, canvas': {
          'max-width': '100% !important',
          'max-height': '82vh !important',
          height: 'auto !important',
          'object-fit': 'contain !important',
          'border-radius': '6px',
        },
        'figure': {
          margin: '1.2em auto !important',
          'text-align': 'center !important',
          'break-inside': 'avoid',
        },
        figcaption: {
          'font-size': '0.84em !important',
          color: `${pal.muted} !important`,
          'margin-top': '0.45em !important',
          'text-align': 'center !important',
        },
        table: {
          'max-width': '100% !important',
          'border-collapse': 'collapse !important',
          margin: '1em 0 !important',
          'font-size': '0.9em !important',
        },
        'th, td': {
          border: `1px solid ${pal.border} !important`,
          padding: '0.45em 0.65em !important',
          color: `${pal.ink} !important`,
        },
        hr: {
          border: 'none !important',
          'border-top': `1px solid ${pal.border} !important`,
          margin: '1.5em auto !important',
          width: '60%',
        },
        'ruby rt': {
          'font-size': '0.58em !important',
          color: `${pal.muted} !important`,
        },
        'bdi, [dir="ltr"], [dir="rtl"]': {
          'unicode-bidi': 'isolate',
        },
        'aside, .footnote, .footnotes, .endnote, .hashiyah, .commentary, [role="doc-footnote"], [role="doc-endnote"]': {
          'font-size': '0.88em !important',
          'line-height': `${Math.max(1.72, effectiveLineHeight - 0.15)} !important`,
          color: `${pal.muted} !important`,
          'border-inline-start': `2px solid ${pal.border} !important`,
          'padding-inline-start': '0.85em !important',
          margin: '1em 0 !important',
          'unicode-bidi': 'plaintext',
        },
      });
    } catch {
      // ignore if rendition is mid-destroy
    }
  }, []);

  // Re-apply styles live whenever preferences or RTL direction change (no reload needed!)
  useEffect(() => {
    if (renditionRef.current) {
      applyStylesToRendition(renditionRef.current);
      // Also update injected iframe document direction & lang attributes live
      try {
        const contentsList = renditionRef.current.getContents?.() || [];
        for (const c of contentsList) {
          const doc = c?.document;
          if (!doc?.documentElement) continue;
          if (!isFixedLayoutRef.current) {
            doc.documentElement.setAttribute('dir', isRtl ? 'rtl' : 'ltr');
            if (isRtl) doc.documentElement.setAttribute('lang', 'ar');
          }
        }
        // Reflow paginated columns smoothly when container width or margins change
        if (viewerRef.current && typeof renditionRef.current.resize === 'function') {
          window.requestAnimationFrame(() => {
            try {
              const rect = viewerRef.current?.getBoundingClientRect();
              if (rect && rect.width > 0 && rect.height > 0) {
                renditionRef.current?.resize(rect.width, rect.height);
              }
            } catch {
              // ignore resize race
            }
          });
        }
      } catch {
        // ignore
      }
    }
  }, [prefs, palette, isRtl, effectiveFontCss, viewportWidth, isFixedLayout, applyStylesToRendition]);

  // Apply existing highlights onto rendition whenever highlights list changes
  const renderHighlightsOnRendition = useCallback((rend: any, list: EpubHighlightItem[]) => {
    if (!rend?.annotations) return;
    for (const h of list) {
      const swatch = HIGHLIGHT_COLORS.find((c) => c.id === h.color) || HIGHLIGHT_COLORS[0];
      try {
        rend.annotations.remove(h.cfiRange, 'highlight');
      } catch {
        // ignore if not yet added
      }
      try {
        rend.annotations.highlight(
          h.cfiRange,
          { id: h.id },
          () => {
            setSidebarOpen(true);
            setSidebarTab('notes');
          },
          'earth-epub-hl',
          { fill: swatch.fill, 'fill-opacity': '0.55', 'mix-blend-mode': 'multiply' }
        );
      } catch {
        // ignore stale CFI
      }
    }
  }, []);

  // Page turn helpers (always advance logically forward/backward in book reading order)
  const turnForward = useCallback(() => {
    void renditionRef.current?.next();
  }, []);

  const turnBackward = useCallback(() => {
    void renditionRef.current?.prev();
  }, []);

  // Screen-space Left/Right button actions (automatically reversed for Arabic RTL!)
  const handleLeftEdgeAction = useCallback(() => {
    if (isRtlRef.current) turnForward();
    else turnBackward();
  }, [turnForward, turnBackward]);

  const handleRightEdgeAction = useCallback(() => {
    if (isRtlRef.current) turnBackward();
    else turnForward();
  }, [turnForward, turnBackward]);

  // Mount epub.js Book & Rendition (re-mounts rendition cleanly if layout mode changes while keeping CFI)
  const effectiveSpread = normalizedLayout === 'spread' && viewportWidth >= 900 ? 'always' : 'none';
  const effectiveFlow = normalizedLayout === 'scroll' ? 'scrolled-doc' : 'paginated';
  const effectiveManager = normalizedLayout === 'scroll' ? 'continuous' : 'default';

  useEffect(() => {
    let cancelled = false;
    let localBook: any = null;
    let localRendition: any = null;
    const parentFontsCss = extractParentFontFaceCss();

    const mount = async () => {
      if (!book.epubUrl) {
        setError('此书没有 EPUB 资源。');
        setLoading(false);
        return;
      }
      // Rights/connector metadata may be incomplete for legitimate open EPUBs.
      // The server-side proxy enforces approved hosts, size limits, and ZIP validation.
      const isLocalVault =
        (book.epubUrl || '').startsWith('blob:') ||
        /^\/api\/library\/local-epubs\/[a-zA-Z0-9_-]+\.epub$/.test(book.epubUrl || '');
      if (!isLocalVault) {
        try {
          const u = new URL(book.epubUrl);
          if (u.protocol !== 'https:' && u.protocol !== 'http:') {
            setError('此 EPUB 来源协议不受支持。请改用官方来源页面。');
            setLoading(false);
            return;
          }
        } catch {
          // relative/other URLs are handled by proxy; continue
        }
      }

      setLoading(true);
      setError(null);
      preloadedHrefsRef.current.clear();

      try {
        const ePub = (await import('epubjs')).default;
        const rawUrl = book.epubUrl || '';
        const isDirectSameOrigin =
          rawUrl.startsWith('blob:') ||
          /^\/api\/library\/local-epubs\/[a-zA-Z0-9_-]+\.epub$/.test(rawUrl) ||
          (rawUrl.startsWith('/') && rawUrl.toLowerCase().endsWith('.epub'));
        const proxyUrl = `/api/library/epub-proxy?bookId=${encodeURIComponent(bookIdRef.current)}`;

        // Fast path: fetch EPUB 2/3 archive bytes as ArrayBuffer so ZIP extraction & first paint are instant.
        let bookObj: any;
        if (isDirectSameOrigin) {
          const resp = await fetch(rawUrl, { credentials: 'include' });
          if (!resp.ok) throw new Error(`EPUB fetch ${resp.status}`);
          const buf = await resp.arrayBuffer();
          bookObj = ePub(buf);
        } else {
          try {
            const resp = await fetch(proxyUrl, { credentials: 'include' });
            if (!resp.ok) throw new Error(`EPUB proxy ${resp.status}`);
            const buf = await resp.arrayBuffer();
            bookObj = ePub(buf);
          } catch {
            bookObj = ePub(proxyUrl);
          }
        }
        localBook = bookObj;

        if (!viewerRef.current) return;
        viewerRef.current.replaceChildren();

        const rend = bookObj.renderTo(viewerRef.current, {
          width: '100%',
          height: '100%',
          spread: effectiveSpread,
          flow: effectiveFlow,
          manager: effectiveManager,
          allowScriptedContent: false,
        });
        localRendition = rend;

        // Hook every EPUB iframe to inject parent Arabic/CJK @font-face rules, RTL bidi, & native touch/tap gestures
        rend.hooks.content.register((contents: any) => {
          const doc: Document | undefined = contents?.document;
          const win: Window | undefined = contents?.window;
          if (!doc) return;

          // 1. Inject app's bundled @fontsource fonts (Amiri, Scheherazade New, Noto Naskh Arabic) into iframe
          if (parentFontsCss && !doc.getElementById('earth-one-bundled-fonts')) {
            const styleEl = doc.createElement('style');
            styleEl.id = 'earth-one-bundled-fonts';
            styleEl.textContent = parentFontsCss;
            doc.head?.appendChild(styleEl);
          }

          // 2. Detect Arabic content directly in the chapter if auto direction hasn't detected RTL yet
          const bodySample = (doc.body?.textContent || '').slice(0, 1200);
          const arCount = (bodySample.match(/[\u0600-\u06FF\u0750-\u077F]/g) || []).length;
          const otherCount = (bodySample.match(/[A-Za-z\u4E00-\u9FFF]/g) || []).length;
          if (arCount >= 24 && arCount >= otherCount * 0.45) {
            setAutoDetectedRtl(true);
          }

          // 3. Set HTML dir & lang attributes accurately for Unicode Bidi + Arabic shaping
          const rtlNow = isRtlRef.current || (arCount >= 24 && arCount >= otherCount * 0.45);
          doc.documentElement.setAttribute('dir', rtlNow ? 'rtl' : 'ltr');
          if (rtlNow) {
            doc.documentElement.setAttribute('lang', 'ar');
          }

          // 4. Attach touch swipe & tap-to-hide/edge-turn handlers inside the EPUB iframe
          let touchStartX: number | null = null;
          let touchStartY: number | null = null;
          let touchStartTime = 0;

          doc.addEventListener(
            'touchstart',
            (ev: TouchEvent) => {
              if (ev.touches.length !== 1) return;
              touchStartX = ev.touches[0].clientX;
              touchStartY = ev.touches[0].clientY;
              touchStartTime = Date.now();
            },
            { passive: true }
          );

          doc.addEventListener(
            'touchend',
            (ev: TouchEvent) => {
              if (touchStartX == null || touchStartY == null) return;
              const t = ev.changedTouches[0];
              const dx = t ? t.clientX - touchStartX : 0;
              const dy = t ? t.clientY - touchStartY : 0;
              const dt = Date.now() - touchStartTime;
              touchStartX = null;
              touchStartY = null;

              const sel = win?.getSelection?.()?.toString().trim() || '';
              if (sel.length > 0) return;

              if (effectiveFlow === 'paginated' && dt < 650 && Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.25) {
                const swipeLeft = dx < 0;
                const goNext = isRtlRef.current ? !swipeLeft : swipeLeft;
                if (goNext) void rend.next();
                else void rend.prev();
              }
            },
            { passive: true }
          );

          doc.addEventListener('click', (ev: MouseEvent) => {
            const target = ev.target as HTMLElement | null;
            if (target?.closest('a, button, input, summary')) return;
            const sel = win?.getSelection?.()?.toString().trim() || '';
            if (sel.length > 0) return;
            setSelectionPopup(null);
            if (effectiveFlow === 'paginated' && win) {
              const relX = ev.clientX / Math.max(1, win.innerWidth);
              if (relX < 0.16) {
                if (isRtlRef.current) void rend.next();
                else void rend.prev();
                return;
              }
              if (relX > 0.84) {
                if (isRtlRef.current) void rend.prev();
                else void rend.next();
                return;
              }
            }
            setChromeVisible((v) => !v);
          });

          // 5. Forward Escape & Arrow keys fired while iframe has focus
          doc.addEventListener('keydown', (ev: KeyboardEvent) => {
            if (ev.key === 'ArrowRight') {
              if (effectiveFlow === 'paginated') {
                if (isRtlRef.current) void rend.prev();
                else void rend.next();
              }
            } else if (ev.key === 'ArrowLeft') {
              if (effectiveFlow === 'paginated') {
                if (isRtlRef.current) void rend.next();
                else void rend.prev();
              }
            } else if (ev.key === 'Escape') {
              setSelectionPopup(null);
              setSettingsOpen(false);
              setSearchOpen(false);
              setSidebarOpen(false);
            }
          });
        });

        // Listen for user text selection inside EPUB iframe (Highlights, Notes, Copy)
        rend.on('selected', (cfiRange: string, contents: any) => {
          try {
            const text = contents?.window?.getSelection?.()?.toString().trim() || '';
            if (text.length >= 2) {
              setSelectionPopup({
                cfiRange,
                text: text.slice(0, 600),
                noteDraft: '',
                editingNote: false,
              });
            }
          } catch {
            // ignore
          }
        });

        await bookObj.ready;
        if (cancelled) return;

        // Inspect OPF package metadata for EPUB 2 vs EPUB 3 spec, fixed-layout & RTL direction
        const pkg: any = bookObj.packaging || bookObj.package || {};
        const pkgMeta: any = pkg.metadata || {};
        const spineAny: any = bookObj.spine;
        const detectedFixed =
          String(pkgMeta?.layout || '').toLowerCase() === 'pre-paginated';
        isFixedLayoutRef.current = detectedFixed;
        setIsFixedLayout(detectedFixed);
        setEpubSpecVersion(pkg?.navPath ? 'EPUB 3' : 'EPUB 2');

        const opfDir = String(pkgMeta?.direction || spineAny?.direction || '').toLowerCase();
        const opfLang = String(pkgMeta?.language || book.language || '');
        if (opfDir === 'rtl' || /^(ar|he|fa|ur|ps|sd|yi|ug|dv|ku)\b/i.test(opfLang)) {
          setAutoDetectedRtl(true);
        }

        const nav = await bookObj.loaded.navigation;
        if (cancelled) return;
        let flatToc = flattenTocItems(nav?.toc || []);
        // Standard EPUB 2/3 fallback: if NCX/Nav TOC is absent, synthesize navigable chapters from spine
        if (flatToc.length === 0 && Array.isArray(spineAny?.spineItems) && spineAny.spineItems.length > 0) {
          flatToc = spineAny.spineItems.map((sp: any, idx: number) => {
            const baseName = String(sp?.href || '')
              .split('/')
              .pop()
              ?.replace(/\.(x?html?|xml)$/i, '')
              .replace(/[_-]+/g, ' ')
              .trim();
            return {
              id: String(sp?.idref || `spine_${idx}`),
              href: String(sp?.href || ''),
              label: baseName ? `${idx + 1}. ${baseName}` : `${isZh ? '章节' : 'Section'} ${idx + 1}`,
              depth: 0,
            };
          });
        }

        bookInstanceRef.current = bookObj;
        renditionRef.current = rend;
        setToc(flatToc);
        applyStylesToRendition(rend);

        // Relocated event: update progress, active chapter, page-in-chapter, save CFI, and preload next spine section
        rend.on('relocated', (location: any) => {
          const start = location?.start;
          if (!start) return;
          const cfi = typeof start.cfi === 'string' ? start.cfi : '';
          if (cfi) {
            currentCfiRef.current = cfi;
            setCurrentCfi(cfi);
          }

          if (start.displayed && typeof start.displayed.page === 'number' && typeof start.displayed.total === 'number') {
            setChapterPageInfo({
              page: Math.max(1, start.displayed.page),
              total: Math.max(1, start.displayed.total),
            });
          } else {
            setChapterPageInfo(null);
          }

          let pct = 0;
          if (bookObj.locations && bookObj.locations.length?.() > 0 && typeof bookObj.locations.percentageFromCfi === 'function' && cfi) {
            const locPct = bookObj.locations.percentageFromCfi(cfi);
            if (Number.isFinite(locPct) && locPct >= 0) {
              pct = Math.round(locPct * 100);
            }
          } else if (typeof start.percentage === 'number' && Number.isFinite(start.percentage) && start.percentage > 0) {
            pct = Math.round(start.percentage * 100);
          } else if (typeof start.index === 'number' && spineAny?.spineItems?.length) {
            const totalSpine = Math.max(1, spineAny.spineItems.length);
            const inChapterRatio =
              start.displayed && start.displayed.total > 0
                ? (start.displayed.page - 1) / start.displayed.total
                : 0;
            pct = Math.round(((start.index + inChapterRatio) / totalSpine) * 100);
          }
          const clampedPct = Math.max(0, Math.min(100, pct));
          setProgress(clampedPct);

          const href = String(start.href || '');
          setActiveHref(href);
          const matchedToc = tocRef.current.find((t) => hrefMatchesActive(t.href, href));
          const chTitle = matchedToc?.label || '';
          if (chTitle) setCurrentChapterTitle(chTitle);

          if (cfi) {
            queueProgress(clampedPct, cfi, chTitle);
          }

          if (sessionStartPctRef.current === null) {
            sessionStartPctRef.current = Math.max(1, clampedPct);
          }
          visitedEpubStepsRef.current += 1;
          try {
            const contentsList = rend.getContents?.() || [];
            const activeText = contentsList
              .map((c: any) => String(c?.document?.body?.innerText || '').trim())
              .filter(Boolean)
              .join('\n')
              .replace(/\s+/g, ' ')
              .trim();
            if (activeText.length >= 25) {
              const keyLabel = chTitle || `进度 ${clampedPct}%`;
              if (visitedEpubTextsRef.current.size >= 16 && !visitedEpubTextsRef.current.has(keyLabel)) {
                const firstK = visitedEpubTextsRef.current.keys().next().value;
                if (firstK) visitedEpubTextsRef.current.delete(firstK);
              }
              visitedEpubTextsRef.current.set(keyLabel, activeText.slice(0, 1400));
            }
          } catch {
            // ignore iframe text read errors
          }

          // Chapter Preloading: silently warm up the next spine item so turning across chapters is instant
          if (typeof start.index === 'number' && bookObj.spine) {
            const nextItem: any = bookObj.spine.get(start.index + 1);
            if (nextItem?.href && !preloadedHrefsRef.current.has(nextItem.href)) {
              preloadedHrefsRef.current.add(nextItem.href);
              try {
                void Promise.resolve(nextItem.load(bookObj.load.bind(bookObj))).catch(() => {});
              } catch {
                // ignore preload errors
              }
            }
          }
        });

        // Safety: clear loading on displayed event or after short timeout so UI never gets stuck.
        let loadingCleared = false;
        const clearLoading = () => {
          if (cancelled || loadingCleared) return;
          loadingCleared = true;
          setLoading(false);
          renderHighlightsOnRendition(rend, highlightsRef.current);
        };
        rend.on('displayed', clearLoading);
        const loadingTimeout = window.setTimeout(() => {
          if (!cancelled && !loadingCleared) {
            console.warn('[EpubReader] display timeout, clearing loading overlay');
            clearLoading();
          }
        }, 6000);

        const restoreTarget = currentCfiRef.current || initialCfi || undefined;
        try {
          await rend.display(restoreTarget);
        } catch (displayErr) {
          if (restoreTarget) {
            try { await rend.display(); }
            catch (e2) { window.clearTimeout(loadingTimeout); throw e2; }
          } else {
            window.clearTimeout(loadingTimeout);
            throw displayErr;
          }
        }
        window.clearTimeout(loadingTimeout);
        if (cancelled) return;
        clearLoading();

        // Generate book-wide CFI locations asynchronously in idle time; recalibrate exact percentage when ready.
        const genLocations = () => {
          if (cancelled) return;
          void bookObj.locations
            .generate(900)
            .then(() => {
              if (cancelled) return;
              setLocationsReady(true);
              const curCfi = currentCfiRef.current;
              if (curCfi && typeof bookObj.locations.percentageFromCfi === 'function') {
                const exact = bookObj.locations.percentageFromCfi(curCfi);
                if (Number.isFinite(exact) && exact >= 0) {
                  const exactPct = Math.max(0, Math.min(100, Math.round(exact * 100)));
                  setProgress(exactPct);
                }
              }
            })
            .catch(() => {});
        };
        if (typeof (window as any).requestIdleCallback === 'function') {
          (window as any).requestIdleCallback(genLocations, { timeout: 1200 });
        } else {
          setTimeout(genLocations, 300);
        }
      } catch (err: any) {
        if (!cancelled) {
          setError('EPUB 加载失败: ' + (err?.message || err));
          setLoading(false);
        }
      }
    };

    void mount();

    return () => {
      cancelled = true;
      readAloudRunIdRef.current += 1;
      stopExpressiveSpeech();
      flushProgress(false);
      try {
        localRendition?.destroy?.();
      } catch {
        // ignore
      }
      try {
        localBook?.destroy?.();
      } catch {
        // ignore
      }
      if (renditionRef.current === localRendition) renditionRef.current = null;
      if (bookInstanceRef.current === localBook) bookInstanceRef.current = null;
    };
    // Keyed by epubUrl & layout mode (NOT book.id) so background server persistence handoff never reloads the open book
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.epubUrl, effectiveSpread, effectiveFlow, effectiveManager]);

  // Global keyboard shortcuts & modal focus restoration
  useEffect(() => {
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setSearchOpen(true);
        setChromeVisible(true);
        return;
      }
      if (event.key === 'Escape') {
        if (selectionPopup || settingsOpen || searchOpen || sidebarOpen || aiDrawerOpen) {
          setSelectionPopup(null);
          setSelectionTranslation(null);
          setSettingsOpen(false);
          setSearchOpen(false);
          setSidebarOpen(false);
          setAiDrawerOpen(false);
          return;
        }
        event.preventDefault();
        closeReader();
        return;
      }
      if (event.shiftKey && event.key === 'ArrowRight') {
        event.preventDefault();
        if (isRtlRef.current) goPrevChapter();
        else goNextChapter();
        return;
      }
      if (event.shiftKey && event.key === 'ArrowLeft') {
        event.preventDefault();
        if (isRtlRef.current) goNextChapter();
        else goPrevChapter();
        return;
      }
      if (effectiveFlow === 'paginated') {
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          handleRightEdgeAction();
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          handleLeftEdgeAction();
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
      window.requestAnimationFrame(() => {
        if (returnFocusRef.current?.isConnected) returnFocusRef.current.focus();
      });
    };
  }, [closeReader, effectiveFlow, handleLeftEdgeAction, handleRightEdgeAction, selectionPopup, settingsOpen, searchOpen, sidebarOpen, aiDrawerOpen]);

  // Bookmark toggle for current CFI
  const isCurrentBookmarked = useMemo(
    () => Boolean(currentCfi && bookmarks.some((b) => b.cfi === currentCfi)),
    [bookmarks, currentCfi]
  );

  const toggleBookmark = useCallback(() => {
    const cfi = currentCfiRef.current;
    if (!cfi) return;
    const existing = bookmarks.find((b) => b.cfi === cfi);
    if (existing) {
      const nextList = bookmarks.filter((b) => b.id !== existing.id);
      setBookmarks(nextList);
      saveBookProgress({
        bookKey,
        title: book.title,
        sourceUrl: book.epubUrl,
        pageNumber: Math.max(1, progress),
        totalPages: 100,
        chapterTitle: currentChapterTitle,
        cfi,
        scrollRatio: progress / 100,
        progressPct: progress,
        bookmarks: nextList,
        updatedAt: new Date().toISOString(),
      });
      if (!existing.id.startsWith('bm_') && !book.id.startsWith('local_')) {
        void fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations/${encodeURIComponent(existing.id)}`, {
          method: 'DELETE',
        }).catch(() => {});
      }
      return;
    }

    const localId = `bm_${Date.now()}`;
    const item: BookBookmarkItem = {
      id: localId,
      pageNumber: Math.max(1, progress),
      cfi,
      label: currentChapterTitle || `${progress}%`,
      excerpt: `${isZh ? '阅读进度' : 'Progress'} ${progress}%`,
      createdAt: new Date().toISOString(),
    };
    const nextList = [item, ...bookmarks];
    setBookmarks(nextList);
    saveBookProgress({
      bookKey,
      title: book.title,
      sourceUrl: book.epubUrl,
      pageNumber: Math.max(1, progress),
      totalPages: 100,
      chapterTitle: currentChapterTitle,
      cfi,
      scrollRatio: progress / 100,
      progressPct: progress,
      bookmarks: nextList,
      updatedAt: new Date().toISOString(),
    });
    if (book.id.startsWith('local_')) return;
    void fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'bookmark',
        cfi,
        pageNumber: Math.max(1, progress),
        chapterTitle: item.label,
        quote: item.excerpt,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.annotation?.id) {
          setBookmarks((prev) =>
            prev.map((b) => (b.id === localId ? { ...b, id: String(data.annotation.id) } : b))
          );
        }
      })
      .catch(() => {});
  }, [bookmarks, bookKey, book.id, book.title, book.epubUrl, progress, currentChapterTitle, isZh]);

  // Add Highlight / Note from selected EPUB range
  const saveSelectionAnnotation = useCallback(
    (colorId: string, noteText?: string) => {
      if (!selectionPopup) return;
      const localId = `hl_${Date.now()}`;
      const newItem: EpubHighlightItem = {
        id: localId,
        cfiRange: selectionPopup.cfiRange,
        quote: selectionPopup.text,
        note: noteText?.trim() || undefined,
        color: colorId,
        chapterTitle: currentChapterTitle || undefined,
        createdAt: new Date().toISOString(),
      };
      const nextList = [newItem, ...highlights.filter((h) => h.cfiRange !== newItem.cfiRange)];
      setHighlights(nextList);
      saveLocalHighlights(book.id, nextList);
      renderHighlightsOnRendition(renditionRef.current, [newItem]);
      setSelectionPopup(null);

      // Clear iframe selection cleanly
      try {
        const contentsList = renditionRef.current?.getContents?.() || [];
        for (const c of contentsList) {
          c?.window?.getSelection?.()?.removeAllRanges();
        }
      } catch {
        // ignore
      }

      if (book.id.startsWith('local_')) return;
      void fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: newItem.note ? 'note' : 'highlight',
          cfi: newItem.cfiRange,
          color: colorId,
          chapterTitle: currentChapterTitle || undefined,
          quote: newItem.quote,
          note: newItem.note,
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.annotation?.id) {
            setHighlights((prev) => {
              const updated = prev.map((h) => (h.id === localId ? { ...h, id: String(data.annotation.id) } : h));
              saveLocalHighlights(book.id, updated);
              return updated;
            });
          }
        })
        .catch(() => {});
    },
    [selectionPopup, currentChapterTitle, highlights, book.id, renderHighlightsOnRendition]
  );

  const deleteHighlight = useCallback(
    (item: EpubHighlightItem) => {
      try {
        renditionRef.current?.annotations?.remove(item.cfiRange, 'highlight');
      } catch {
        // ignore
      }
      const nextList = highlights.filter((h) => h.id !== item.id);
      setHighlights(nextList);
      saveLocalHighlights(book.id, nextList);
      if (!item.id.startsWith('hl_')) {
        void fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations/${encodeURIComponent(item.id)}`, {
          method: 'DELETE',
        }).catch(() => {});
      }
    },
    [highlights, book.id]
  );

  // Full-Text Search across all EPUB spine sections with cancellation
  const runEpubSearch = useCallback(async (rawQuery: string) => {
    const q = rawQuery.trim();
    const token = ++searchTokenRef.current;
    setSearchActiveQuery(q);
    setSearchHits([]);
    const bookObj = bookInstanceRef.current;
    if (!q || !bookObj?.spine?.spineItems) {
      setSearchRunning(false);
      return;
    }
    setSearchRunning(true);
    const hits: EpubSearchHit[] = [];
    const items = bookObj.spine.spineItems as any[];
    for (let i = 0; i < items.length; i++) {
      if (searchTokenRef.current !== token) return;
      const item = items[i];
      try {
        await item.load(bookObj.load.bind(bookObj));
        const found = item.find(q) || [];
        if (Array.isArray(found) && found.length > 0) {
          const tocMatch = tocRef.current.find(
            (t) => item.href && t.href.split('#')[0] === String(item.href).split('#')[0]
          );
          const chapterLabel = tocMatch?.label || `章节 ${i + 1}`;
          for (const f of found.slice(0, 12)) {
            if (f?.cfi) {
              hits.push({
                cfi: String(f.cfi),
                excerpt: String(f.excerpt || '').replace(/\s+/g, ' ').trim(),
                chapterLabel,
              });
            }
          }
          if (searchTokenRef.current === token) {
            setSearchHits([...hits]);
          }
        }
        // Only unload sections that are not currently visible
        if (item.href && item.href !== activeHref) {
          item.unload?.();
        }
      } catch {
        // ignore section errors
      }
      if (i % 3 === 0) {
        await new Promise((r) => window.setTimeout(r, 0));
      }
    }
    if (searchTokenRef.current === token) {
      setSearchRunning(false);
    }
  }, [activeHref]);

  const activeTocIndex = useMemo(
    () => toc.findIndex((item) => hrefMatchesActive(item.href, activeHref)),
    [toc, activeHref]
  );

  const recordJumpBack = useCallback(() => {
    const cfi = currentCfiRef.current;
    if (!cfi) return;
    setJumpBackLoc({
      cfi,
      label: chapterTitleRef.current || `${progressRef.current}%`,
      progress: progressRef.current,
    });
  }, []);

  const displayResolvedTarget = useCallback(async (target: string) => {
    const rend = renditionRef.current;
    const bookObj = bookInstanceRef.current;
    if (!rend || !target) return;
    try {
      await rend.display(target);
      return;
    } catch {
      // Fallback for EPUB 2 NCX / EPUB 3 Nav relative or encoded hrefs
    }
    try {
      const canonical = typeof bookObj?.canonical === 'function' ? bookObj.canonical(target) : '';
      if (canonical && canonical !== target) {
        await rend.display(canonical);
        return;
      }
    } catch {
      // continue to spine match
    }
    const spineItems: any[] = bookObj?.spine?.spineItems || [];
    const matched = spineItems.find((sp: any) => hrefMatchesActive(target, String(sp?.href || '')));
    if (matched?.href) {
      try {
        await rend.display(matched.href);
      } catch {
        // ignore
      }
    }
  }, []);

  const jumpToTarget = useCallback(
    (target: string, skipJumpBack = false) => {
      if (!skipJumpBack) recordJumpBack();
      void displayResolvedTarget(target);
      setSidebarOpen(false);
      setSearchOpen(false);
    },
    [recordJumpBack, displayResolvedTarget]
  );

  const handleJumpBack = useCallback(() => {
    if (!jumpBackLoc?.cfi) return;
    const targetCfi = jumpBackLoc.cfi;
    setJumpBackLoc(null);
    void displayResolvedTarget(targetCfi);
  }, [jumpBackLoc, displayResolvedTarget]);

  const goPrevChapter = useCallback(() => {
    const list = tocRef.current;
    const curHref = activeHrefRef.current;
    if (list.length > 0) {
      const curIdx = list.findIndex((t) => hrefMatchesActive(t.href, curHref));
      if (curIdx > 0) {
        jumpToTarget(list[curIdx - 1].href);
        return;
      }
    }
    const bookObj = bookInstanceRef.current;
    const loc = renditionRef.current?.currentLocation?.();
    const curSpineIdx = typeof loc?.start?.index === 'number' ? loc.start.index : -1;
    if (curSpineIdx > 0 && bookObj?.spine?.get) {
      const prevSp = bookObj.spine.get(curSpineIdx - 1);
      if (prevSp?.href) jumpToTarget(prevSp.href);
    }
  }, [jumpToTarget]);

  const goNextChapter = useCallback(() => {
    const list = tocRef.current;
    const curHref = activeHrefRef.current;
    if (list.length > 0) {
      const curIdx = list.findIndex((t) => hrefMatchesActive(t.href, curHref));
      if (curIdx >= 0 && curIdx < list.length - 1) {
        jumpToTarget(list[curIdx + 1].href);
        return;
      }
    }
    const bookObj = bookInstanceRef.current;
    const loc = renditionRef.current?.currentLocation?.();
    const curSpineIdx = typeof loc?.start?.index === 'number' ? loc.start.index : -1;
    const total = bookObj?.spine?.spineItems?.length || 0;
    if (curSpineIdx >= 0 && curSpineIdx + 1 < total && bookObj?.spine?.get) {
      const nextSp = bookObj.spine.get(curSpineIdx + 1);
      if (nextSp?.href) jumpToTarget(nextSp.href);
    }
  }, [jumpToTarget]);

  const handleScrubProgress = useCallback(
    (pct: number) => {
      recordJumpBack();
      setProgress(pct);
      const bookObj = bookInstanceRef.current;
      if (bookObj?.locations && locationsReady) {
        const cfi = bookObj.locations.cfiFromPercentage(Math.max(0, Math.min(1, pct / 100)));
        if (cfi) {
          void renditionRef.current?.display(cfi);
        }
      } else if (bookObj?.spine?.items?.length) {
        const idx = Math.min(
          bookObj.spine.items.length - 1,
          Math.max(0, Math.floor((pct / 100) * bookObj.spine.items.length))
        );
        void renditionRef.current?.display(idx);
      }
    },
    [locationsReady, recordJumpBack]
  );

  const scrubChapterHint = useMemo(() => {
    if (scrubPreviewPct == null || toc.length === 0) return '';
    const idx = Math.min(toc.length - 1, Math.max(0, Math.floor((scrubPreviewPct / 100) * toc.length)));
    return toc[idx]?.label || '';
  }, [scrubPreviewPct, toc]);

  const extractCurrentEpubParagraphs = useCallback((): string[] => {
    try {
      const contentsList = renditionRef.current?.getContents?.() || [];
      const paras: string[] = [];
      for (const c of contentsList) {
        const doc: Document | undefined = c?.document;
        if (!doc?.body) continue;
        const nodes = doc.body.querySelectorAll('h1, h2, h3, h4, p, blockquote, li');
        if (nodes.length > 0) {
          nodes.forEach((node) => {
            const t = (node.textContent || '').replace(/\s+/g, ' ').trim();
            if (t.length >= 2) paras.push(t);
          });
        } else {
          const raw = String(doc.body.innerText || doc.body.textContent || '').trim();
          raw
            .split(/\n{2,}/)
            .map((s) => s.trim())
            .filter(Boolean)
            .forEach((s) => paras.push(s));
        }
      }
      return paras.slice(0, 24);
    } catch {
      return [];
    }
  }, []);

  const precisionLocationKey = `${activeHref || currentCfi || 'page'}_${chapterPageInfo?.page || 1}_${precisionTargetLang}`;

  const fetchEpubPrecisionTranslation = useCallback(
    async (targetLangOverride?: PrecisionTargetLang, forceRefresh = false) => {
      const tLang = targetLangOverride || precisionTargetLang;
      const cacheKey = `${activeHref || currentCfi || 'page'}_${chapterPageInfo?.page || 1}_${tLang}`;
      if (!forceRefresh && precisionInFlightRef.current.has(cacheKey)) return;

      const paragraphs = extractCurrentEpubParagraphs();
      if (paragraphs.length === 0) return;

      precisionInFlightRef.current.add(cacheKey);
      setPrecisionPageMap((prev) => ({
        ...prev,
        [cacheKey]: {
          loading: true,
          pageNumber: chapterPageInfo?.page,
          targetLang: tLang,
          segments: prev[cacheKey]?.segments || [],
          glossary: prev[cacheKey]?.glossary || [],
        },
      }));

      try {
        const res = await fetch('/api/library/ai/translate-page', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookId: book.id,
            bookTitle: book.title,
            author: book.author,
            chapterTitle: currentChapterTitle || undefined,
            pageNumber: chapterPageInfo?.page || Math.max(1, progress),
            targetLang: tLang,
            paragraphs,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success) throw new Error(data?.error || '本页精确翻译失败');
        setPrecisionPageMap((prev) => ({
          ...prev,
          [cacheKey]: {
            loading: false,
            cached: Boolean(data.cached),
            pageNumber: chapterPageInfo?.page,
            targetLang: tLang,
            sourceLanguage: data.sourceLanguage,
            segments: Array.isArray(data.segments) ? data.segments : [],
            glossary: Array.isArray(data.glossary) ? data.glossary : [],
            fullTranslation: data.fullTranslation || '',
          },
        }));
      } catch (err: any) {
        setPrecisionPageMap((prev) => ({
          ...prev,
          [cacheKey]: {
            loading: false,
            error: err?.message || '本页精确翻译暂时不可用，请稍后重试。',
            pageNumber: chapterPageInfo?.page,
            targetLang: tLang,
            segments: [],
            glossary: [],
          },
        }));
      } finally {
        precisionInFlightRef.current.delete(cacheKey);
      }
    },
    [
      activeHref,
      book.author,
      book.id,
      book.title,
      chapterPageInfo?.page,
      currentChapterTitle,
      currentCfi,
      extractCurrentEpubParagraphs,
      precisionTargetLang,
      progress,
    ]
  );

  useEffect(() => {
    if (!precisionPanelOpen || loading || error) return;
    if (!precisionPageMap[precisionLocationKey]) {
      const timer = window.setTimeout(() => {
        void fetchEpubPrecisionTranslation(precisionTargetLang, false);
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [precisionPanelOpen, loading, error, precisionLocationKey, precisionPageMap, precisionTargetLang, fetchEpubPrecisionTranslation]);

  const anyOverlayOpen = sidebarOpen || settingsOpen || searchOpen || aiDrawerOpen || precisionPanelOpen || Boolean(selectionPopup);
  const showChrome = chromeVisible || anyOverlayOpen || loading || Boolean(error);

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="epub-reader-title"
      tabIndex={-1}
      className="fixed inset-0 z-[75] flex flex-col overflow-hidden transition-colors duration-200 focus:outline-none"
      style={{ backgroundColor: palette.bg, color: palette.ink }}
      data-testid="epub-professional-reader"
    >
      {/* Top Serene Header Bar (auto-hides on center tap) */}
      <header
        className={`shrink-0 z-30 flex items-center justify-between gap-2 px-3 sm:px-5 min-h-[52px] border-b transition-[opacity,transform] duration-200 ${
          showChrome ? 'translate-y-0 opacity-100' : '-translate-y-full opacity-0 pointer-events-none absolute inset-x-0 top-0'
        }`}
        style={{
          backgroundColor: palette.isDark ? 'rgba(24,21,15,0.95)' : 'rgba(253,251,246,0.94)',
          borderColor: palette.border,
          paddingTop: 'max(0.4rem, env(safe-area-inset-top))',
          paddingBottom: '0.4rem',
          backdropFilter: 'blur(12px)',
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            ref={closeButtonRef}
            type="button"
            onClick={closeReader}
            aria-label={isZh ? '关闭 EPUB 阅读器' : 'Close EPUB Reader'}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition hover:opacity-75 cursor-pointer shrink-0"
            style={{ backgroundColor: palette.surface, color: palette.ink }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{isZh ? '返回' : 'Back'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSidebarOpen((v) => !v);
              setSettingsOpen(false);
              setSearchOpen(false);
            }}
            aria-label={sidebarOpen ? '关闭目录' : '打开目录'}
            aria-expanded={sidebarOpen}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg transition hover:opacity-75 cursor-pointer shrink-0"
            style={{ backgroundColor: sidebarOpen ? palette.surface : 'transparent' }}
            title={isZh ? '目录、书签与笔记' : 'Contents, Bookmarks & Notes'}
          >
            <List className="h-4 w-4" />
          </button>

          <div className="min-w-0 pl-1">
            <h2
              id="epub-reader-title"
              dir="auto"
              className="truncate text-[13px] font-semibold tracking-tight max-w-[38vw] sm:max-w-[36vw]"
            >
              {book.title}
            </h2>
            <p className="truncate text-[10.5px] max-w-[38vw] sm:max-w-[36vw] tabular-nums" dir="auto" style={{ color: palette.muted }}>
              {currentChapterTitle || book.author}
              {' · '}
              {epubSpecVersion}
              {isFixedLayout ? (isZh ? ' · 固定版式' : ' · Fixed') : ''}
              {chapterPageInfo ? ` · ${chapterPageInfo.page}/${chapterPageInfo.total}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              setSettingsOpen(false);
              setSidebarOpen(false);
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg transition hover:opacity-75 cursor-pointer"
            style={{ backgroundColor: searchOpen ? palette.surface : 'transparent' }}
            title={isZh ? '全文搜索 (⌘F)' : 'Search'}
          >
            <Search className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={toggleBookmark}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg transition hover:opacity-75 cursor-pointer"
            title={isCurrentBookmarked ? (isZh ? '移除书签' : 'Remove Bookmark') : isZh ? '添加书签' : 'Bookmark'}
          >
            {isCurrentBookmarked ? (
              <BookmarkCheck className="h-4 w-4 text-[var(--i2-brand)] dark:text-[#C6CCD5]" />
            ) : (
              <Bookmark className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleToggleReadAloud()}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium transition hover:opacity-80 cursor-pointer"
            style={{
              backgroundColor: isSpeaking ? 'var(--i2-brand-soft)' : 'transparent',
              color: isSpeaking ? 'var(--i2-brand)' : palette.ink,
            }}
            title={isSpeaking ? (isZh ? '停止真情朗读' : 'Stop Reading Aloud') : (isZh ? '真人情感朗读本章' : 'Read Chapter Aloud')}
          >
            {isSpeaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{isSpeaking ? (isZh ? '停止' : 'Stop') : (isZh ? '朗读' : 'Listen')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSettingsOpen((v) => !v);
              setSidebarOpen(false);
              setSearchOpen(false);
            }}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium transition hover:opacity-75 cursor-pointer"
            style={{ backgroundColor: settingsOpen ? palette.surface : 'transparent' }}
            title={isZh ? '排版与外观设置' : 'Reading Settings'}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Aa</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !precisionPanelOpen;
              setPrecisionPanelOpen(next);
              if (next) {
                setAiDrawerOpen(false);
                setSettingsOpen(false);
                setSearchOpen(false);
              }
            }}
            className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 text-xs font-semibold transition hover:opacity-85 cursor-pointer"
            style={
              precisionPanelOpen
                ? { backgroundColor: 'var(--i2-brand)', borderColor: 'var(--i2-brand)', color: '#FFF8F0' }
                : { backgroundColor: palette.surface, borderColor: palette.border, color: palette.ink }
            }
            title={isZh ? '开启本页精确双语对照翻译' : 'Precision page translation'}
          >
            <Languages className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{isZh ? '精确译文' : 'Translate'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setAiDrawerOpen((v) => !v);
              setPrecisionPanelOpen(false);
              setSettingsOpen(false);
              setSearchOpen(false);
            }}
            className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold transition hover:opacity-85 cursor-pointer"
            style={{
              background: aiDrawerOpen ? 'var(--i2-brand)' : palette.surface,
              color: aiDrawerOpen ? '#FFF8F0' : palette.ink,
            }}
            title={isZh ? 'ONE AI 智能伴读与翻译' : 'ONE AI Reading'}
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--i2-brand)]" style={aiDrawerOpen ? { color: '#FFF8F0' } : undefined} />
            <span>ONE AI</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-lg transition hover:opacity-75 cursor-pointer"
            title={isFullscreen ? (isZh ? '退出全屏' : 'Exit Fullscreen') : isZh ? '全屏阅读' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* Main Stage */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {/* Left Drawer: TOC / Bookmarks / Highlights & Notes */}
        {sidebarOpen && (
          <aside
            id="epub-reader-toc"
            aria-label={isZh ? '目录与标注' : 'Contents & Annotations'}
            className="absolute inset-y-0 left-0 z-30 w-[min(86vw,320px)] border-r flex flex-col shadow-2xl"
            style={{ backgroundColor: palette.bg, borderColor: palette.border }}
          >
            <div className="flex items-center justify-between px-3 py-2.5 border-b" style={{ borderColor: palette.border }}>
              <div className="inline-flex items-center gap-1 rounded-xl p-0.5 text-[11px] font-medium" style={{ backgroundColor: palette.surface }}>
                {[
                  { id: 'toc' as const, label: isZh ? '目录' : 'TOC' },
                  { id: 'bookmarks' as const, label: `${isZh ? '书签' : 'Marks'} (${bookmarks.length})` },
                  { id: 'notes' as const, label: `${isZh ? '笔记' : 'Notes'} (${highlights.length})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSidebarTab(tab.id)}
                    className="rounded-lg px-2.5 py-1 transition cursor-pointer"
                    style={
                      sidebarTab === tab.id
                        ? { backgroundColor: palette.paper, color: palette.ink }
                        : { color: palette.muted }
                    }
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setSidebarOpen(false)} className="p-1 opacity-70 hover:opacity-100 cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
              {sidebarTab === 'toc' && (
                <>
                  {toc.length === 0 ? (
                    <p className="px-2 py-6 text-xs text-center" style={{ color: palette.muted }}>
                      {isZh ? '未检测到章节目录' : 'No table of contents found'}
                    </p>
                  ) : (
                    toc.map((item, idx) => {
                      const isActive = hrefMatchesActive(item.href, activeHref);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => jumpToTarget(item.href)}
                          dir="auto"
                          style={{
                            paddingInlineStart: `${10 + Math.min(item.depth, 3) * 14}px`,
                            backgroundColor: isActive ? 'var(--i2-brand-soft)' : 'transparent',
                            color: isActive ? 'var(--i2-brand)' : palette.ink,
                          }}
                          className="w-full flex items-center justify-between gap-2 text-start rounded-lg py-2 pe-2.5 text-xs transition hover:opacity-80 cursor-pointer"
                        >
                          <span className="line-clamp-2">{item.label}</span>
                          {isActive && (
                            <span className="shrink-0 text-[10px] tabular-nums opacity-75">
                              {idx + 1}/{toc.length}
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </>
              )}

              {sidebarTab === 'bookmarks' && (
                <>
                  {bookmarks.length === 0 ? (
                    <p className="px-2 py-8 text-xs text-center" style={{ color: palette.muted }}>
                      {isZh ? '轻点顶部书签图标即可收藏当前阅读位置。' : 'Tap the bookmark icon to save your spot.'}
                    </p>
                  ) : (
                    bookmarks.map((bm) => (
                      <div
                        key={bm.id}
                        onClick={() => bm.cfi && jumpToTarget(bm.cfi)}
                        className="flex items-start justify-between gap-2 rounded-xl border px-3 py-2.5 cursor-pointer transition hover:opacity-85"
                        style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium line-clamp-1" dir="auto">{bm.label}</div>
                          <div className="text-[11px] mt-0.5" style={{ color: palette.muted }}>{bm.excerpt}</div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setBookmarks((prev) => prev.filter((x) => x.id !== bm.id));
                            if (!bm.id.startsWith('bm_')) {
                              void fetch(
                                `/api/library/books/${encodeURIComponent(book.id)}/annotations/${encodeURIComponent(bm.id)}`,
                                { method: 'DELETE' }
                              ).catch(() => {});
                            }
                          }}
                          className="p-1 opacity-55 hover:opacity-100 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </>
              )}

              {sidebarTab === 'notes' && (
                <>
                  {highlights.length === 0 ? (
                    <p className="px-2 py-8 text-xs text-center leading-relaxed" style={{ color: palette.muted }}>
                      {isZh
                        ? '在正文中长按或拖选任意段落，即可添加彩色高亮与阅读笔记。'
                        : 'Select any passage to highlight or add reading notes.'}
                    </p>
                  ) : (
                    highlights.map((hl) => {
                      const sw = HIGHLIGHT_COLORS.find((c) => c.id === hl.color) || HIGHLIGHT_COLORS[0];
                      return (
                        <div
                          key={hl.id}
                          onClick={() => jumpToTarget(hl.cfiRange)}
                          className="rounded-xl border p-3 space-y-1.5 cursor-pointer transition hover:opacity-90"
                          style={{
                            borderColor: palette.border,
                            backgroundColor: palette.surface,
                            borderInlineStartWidth: '3px',
                            borderInlineStartColor: sw.swatch,
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs leading-relaxed line-clamp-3" dir="auto">
                              “{hl.quote}”
                            </p>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteHighlight(hl);
                              }}
                              className="p-1 opacity-55 hover:opacity-100 cursor-pointer shrink-0"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          {hl.note && (
                            <p className="text-[11px] rounded-lg px-2 py-1.5" dir="auto" style={{ backgroundColor: palette.paper }}>
                              {hl.note}
                            </p>
                          )}
                          {hl.chapterTitle && (
                            <div className="text-[10px]" dir="auto" style={{ color: palette.muted }}>
                              {hl.chapterTitle}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </>
              )}
            </div>
          </aside>
        )}

        {/* Full-Text Search Popover */}
        {searchOpen && (
          <div
            className="absolute right-3 top-3 z-30 w-[min(92vw,360px)] max-h-[76vh] flex flex-col rounded-2xl border p-3.5 shadow-2xl"
            style={{ backgroundColor: palette.bg, borderColor: palette.border, color: palette.ink }}
          >
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-semibold">{isZh ? '全书检索' : 'Search Book'}</span>
              <button
                type="button"
                onClick={() => {
                  searchTokenRef.current += 1;
                  setSearchRunning(false);
                  setSearchOpen(false);
                }}
                className="p-1 opacity-65 hover:opacity-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runEpubSearch(searchInput);
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={isZh ? '输入中文、英文或阿拉伯语关键词…' : 'Search text in EPUB…'}
                dir="auto"
                autoFocus
                className="flex-1 rounded-xl border px-3 py-1.5 text-xs bg-transparent outline-none"
                style={{ borderColor: palette.border }}
              />
              <button
                type="submit"
                className="rounded-xl bg-[var(--i2-brand)] px-3 py-1.5 text-xs font-medium text-[var(--i2-on-brand)] cursor-pointer"
              >
                {isZh ? '搜索' : 'Go'}
              </button>
            </form>
            {searchActiveQuery && (
              <div className="mt-2 flex items-center justify-between text-[11px]" style={{ color: palette.muted }}>
                <span>
                  {searchRunning
                    ? isZh
                      ? `正在检索章节… 已匹配 ${searchHits.length} 处`
                      : `Searching… ${searchHits.length} hits`
                    : isZh
                      ? `共找到 ${searchHits.length} 处匹配`
                      : `${searchHits.length} results`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    searchTokenRef.current += 1;
                    setSearchInput('');
                    setSearchActiveQuery('');
                    setSearchHits([]);
                    setSearchRunning(false);
                  }}
                  className="underline cursor-pointer"
                >
                  {isZh ? '清除' : 'Clear'}
                </button>
              </div>
            )}
            <div className="mt-2.5 flex-1 overflow-y-auto space-y-1.5">
              {searchHits.map((hit, idx) => (
                <button
                  key={`${hit.cfi}_${idx}`}
                  type="button"
                  onClick={() => jumpToTarget(hit.cfi)}
                  className="w-full text-start rounded-xl border px-3 py-2 transition hover:opacity-85 cursor-pointer"
                  style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                >
                  <div className="text-[11px] font-medium mb-0.5 truncate" dir="auto">{hit.chapterLabel}</div>
                  <p className="text-[11px] line-clamp-2 leading-relaxed" dir="auto" style={{ color: palette.muted }}>
                    {hit.excerpt}
                  </p>
                </button>
              ))}
              {!searchRunning && searchActiveQuery && searchHits.length === 0 && (
                <p className="py-6 text-center text-xs" style={{ color: palette.muted }}>
                  {isZh ? '未找到相关内容' : 'No matches found'}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Unified Reading Settings Popover */}
        {settingsOpen && (
          <div
            className="absolute right-3 top-3 z-30 w-[min(92vw,356px)] max-h-[82vh] overflow-y-auto rounded-2xl border p-4 shadow-2xl space-y-4"
            style={{ backgroundColor: palette.bg, borderColor: palette.border, color: palette.ink }}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">{isZh ? '阅读设置' : 'Reading Settings'}</span>
              <button
                type="button"
                onClick={() => {
                  saveReaderPreferences(DEFAULT_READER_PREFS);
                  setPrefs({ ...DEFAULT_READER_PREFS });
                }}
                className="inline-flex items-center gap-1 text-[11px] opacity-70 hover:opacity-100 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span>{isZh ? '恢复默认' : 'Reset'}</span>
              </button>
            </div>

            {/* Page Layout */}
            <div>
              <div className="text-[11px] mb-1.5" style={{ color: palette.muted }}>{isZh ? '页面布局' : 'Layout'}</div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: 'single' as const, label: isZh ? '单页' : 'Single' },
                  { id: 'spread' as const, label: isZh ? '双页' : 'Spread' },
                  { id: 'scroll' as const, label: isZh ? '连续滚动' : 'Scroll' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updatePrefs({ layoutMode: opt.id })}
                    className="rounded-xl border py-1.5 text-xs font-medium transition cursor-pointer"
                    style={{
                      borderColor: normalizedLayout === opt.id ? 'var(--i2-brand)' : palette.border,
                      backgroundColor: normalizedLayout === opt.id ? 'rgba(198,204,213,0.16)' : palette.surface,
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Reading Direction */}
            <div>
              <div className="text-[11px] mb-1.5" style={{ color: palette.muted }}>
                {isZh ? '阅读方向' : 'Direction'}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: 'auto' as const, label: isZh ? `自动${autoDetectedRtl ? '(RTL)' : '(LTR)'}` : 'Auto' },
                  { id: 'ltr' as const, label: 'LTR →' },
                  { id: 'rtl' as const, label: '← RTL 阿语' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updatePrefs({ readingDirection: opt.id })}
                    className="rounded-xl border py-1.5 text-[11px] font-medium transition cursor-pointer"
                    style={{
                      borderColor: prefs.readingDirection === opt.id ? 'var(--i2-brand)' : palette.border,
                      backgroundColor: prefs.readingDirection === opt.id ? 'rgba(198,204,213,0.16)' : palette.surface,
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 5 Background Themes + Custom */}
            <div>
              <div className="text-[11px] mb-1.5" style={{ color: palette.muted }}>{isZh ? '背景颜色' : 'Background'}</div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['white', 'warm', 'cream', 'dark', 'black'] as Array<Exclude<ReaderBgPresetId, 'custom' | 'night'>>).map(
                  (id) => {
                    const preset = READER_BG_PRESETS[id];
                    const active = normalizeBgPreset(prefs.bgPreset) === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => updatePrefs({ bgPreset: id })}
                        className="flex items-center justify-center rounded-xl border py-1.5 px-2 text-[11px] transition cursor-pointer"
                        style={{
                          borderColor: active ? 'var(--i2-brand)' : palette.border,
                          backgroundColor: preset.paper,
                          color: preset.ink,
                          boxShadow: active ? '0 0 0 1px var(--i2-brand)' : undefined,
                        }}
                      >
                        <span className="font-medium truncate">{preset.label}</span>
                      </button>
                    );
                  }
                )}
                <label
                  className="flex items-center justify-center gap-1 rounded-xl border py-1.5 px-2 text-[11px] cursor-pointer"
                  style={{
                    borderColor: prefs.bgPreset === 'custom' ? 'var(--i2-brand)' : palette.border,
                    backgroundColor: palette.surface,
                  }}
                >
                  <input
                    type="color"
                    value={prefs.customBgColor}
                    onChange={(e) => updatePrefs({ bgPreset: 'custom', customBgColor: e.target.value })}
                    className="h-3.5 w-3.5 cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span className="font-medium">{isZh ? '自定义' : 'Custom'}</span>
                </label>
              </div>
            </div>

            {/* Font Size */}
            <div>
              <div className="flex items-center justify-between text-[11px] mb-1.5" style={{ color: palette.muted }}>
                <span>{isZh ? '字体大小' : 'Font Size'}</span>
                <span className="tabular-nums font-medium">{prefs.fontSize}px</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => updatePrefs({ fontSize: Math.max(14, prefs.fontSize - 1) })}
                  className="inline-flex h-8 w-9 items-center justify-center rounded-lg border cursor-pointer"
                  style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <input
                  type="range"
                  min={14}
                  max={34}
                  step={1}
                  value={prefs.fontSize}
                  onChange={(e) => updatePrefs({ fontSize: Number(e.target.value) })}
                  className="flex-1 accent-[var(--i2-brand)] cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => updatePrefs({ fontSize: Math.min(34, prefs.fontSize + 1) })}
                  className="inline-flex h-8 w-9 items-center justify-center rounded-lg border cursor-pointer"
                  style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Fixed-layout EPUB 3 notice */}
            {isFixedLayout && (
              <p className="rounded-xl border px-3 py-2 text-[11px] leading-relaxed" style={{ borderColor: palette.border, backgroundColor: palette.surface, color: palette.muted }}>
                {isZh
                  ? '当前为 EPUB 3 固定版式书籍，已保留原书精准版面与插图排版。'
                  : 'Fixed-layout EPUB 3 detected; publisher layout and artwork proportions are preserved.'}
              </p>
            )}

            {/* Text Color Override */}
            <div>
              <div className="text-[11px] mb-1.5" style={{ color: palette.muted }}>
                {isZh ? '文字颜色' : 'Text Color'}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {TEXT_COLOR_PRESETS.map((c) => (
                  <button
                    key={c.label}
                    type="button"
                    onClick={() => updatePrefs({ textColor: c.value })}
                    className="inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] cursor-pointer"
                    style={{
                      borderColor: prefs.textColor === c.value ? 'var(--i2-brand)' : palette.border,
                      backgroundColor: prefs.textColor === c.value ? 'rgba(198,204,213,0.16)' : palette.surface,
                    }}
                  >
                    {c.value && (
                      <span
                        className="h-2.5 w-2.5 rounded-full border border-black/20"
                        style={{ backgroundColor: c.value }}
                      />
                    )}
                    <span>{c.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Line Height & Letter Spacing (auto-locked to 0 for Arabic) */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1" style={{ color: palette.muted }}>
                  <span>{isZh ? '行距' : 'Line Height'}</span>
                  <span className="tabular-nums">{prefs.lineHeight.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={1.4}
                  max={2.4}
                  step={0.05}
                  value={prefs.lineHeight}
                  onChange={(e) => updatePrefs({ lineHeight: Number(e.target.value) })}
                  className="w-full accent-[var(--i2-brand)] cursor-pointer"
                />
              </div>
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1" style={{ color: palette.muted }}>
                  <span>{isZh ? '字间距' : 'Tracking'}</span>
                  <span className="tabular-nums">
                    {isRtl ? '0 (阿语防断连)' : `${prefs.letterSpacing.toFixed(2)}em`}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.12}
                  step={0.01}
                  disabled={isRtl}
                  value={isRtl ? 0 : prefs.letterSpacing}
                  onChange={(e) => updatePrefs({ letterSpacing: Number(e.target.value) })}
                  className="w-full accent-[var(--i2-brand)] cursor-pointer disabled:opacity-40"
                />
              </div>
            </div>

            {/* Paragraph Spacing & Text Alignment */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1" style={{ color: palette.muted }}>
                  <span>{isZh ? '段间距' : 'Paragraph'}</span>
                  <span className="tabular-nums">{prefs.paragraphSpacing.toFixed(2)}em</span>
                </div>
                <input
                  type="range"
                  min={0.6}
                  max={2.2}
                  step={0.1}
                  value={prefs.paragraphSpacing}
                  onChange={(e) => updatePrefs({ paragraphSpacing: Number(e.target.value) })}
                  className="w-full accent-[var(--i2-brand)] cursor-pointer"
                />
              </div>
              <div>
                <div className="text-[11px] mb-1" style={{ color: palette.muted }}>
                  {isZh ? '对齐方式' : 'Alignment'}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => updatePrefs({ align: 'left' })}
                    className="inline-flex items-center justify-center gap-1 rounded-lg border py-1 text-[11px] cursor-pointer"
                    style={{
                      borderColor: prefs.align === 'left' ? 'var(--i2-brand)' : palette.border,
                      backgroundColor: prefs.align === 'left' ? 'rgba(198,204,213,0.16)' : palette.surface,
                    }}
                  >
                    <AlignLeft className="h-3 w-3" />
                    <span>{isZh ? '左对齐' : 'Left'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => updatePrefs({ align: 'justify' })}
                    className="inline-flex items-center justify-center gap-1 rounded-lg border py-1 text-[11px] cursor-pointer"
                    style={{
                      borderColor: prefs.align === 'justify' ? 'var(--i2-brand)' : palette.border,
                      backgroundColor: prefs.align === 'justify' ? 'rgba(198,204,213,0.16)' : palette.surface,
                    }}
                  >
                    <AlignJustify className="h-3 w-3" />
                    <span>{isZh ? '两端' : 'Justify'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Page Margins & Column Width */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-[11px] mb-1.5" style={{ color: palette.muted }}>{isZh ? '页面边距' : 'Margins'}</div>
                <div className="grid grid-cols-3 gap-1">
                  {(['compact', 'standard', 'generous'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => updatePrefs({ marginMode: m })}
                      className="rounded-lg border py-1 text-[11px] cursor-pointer"
                      style={{
                        borderColor: prefs.marginMode === m ? 'var(--i2-brand)' : palette.border,
                        backgroundColor: prefs.marginMode === m ? 'rgba(198,204,213,0.16)' : palette.surface,
                      }}
                    >
                      {m === 'compact' ? (isZh ? '紧凑' : 'Tight') : m === 'generous' ? (isZh ? '宽松' : 'Wide') : isZh ? '标准' : 'Normal'}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="text-[11px] mb-1.5" style={{ color: palette.muted }}>{isZh ? '版心宽度' : 'Width'}</div>
                <div className="grid grid-cols-3 gap-1">
                  {(['narrow', 'standard', 'wide'] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => updatePrefs({ widthMode: w })}
                      className="rounded-lg border py-1 text-[11px] cursor-pointer"
                      style={{
                        borderColor: prefs.widthMode === w ? 'var(--i2-brand)' : palette.border,
                        backgroundColor: prefs.widthMode === w ? 'rgba(198,204,213,0.16)' : palette.surface,
                      }}
                    >
                      {w === 'narrow' ? (isZh ? '窄栏' : 'Narrow') : w === 'wide' ? (isZh ? '宽栏' : 'Wide') : isZh ? '适中' : 'Mid'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Fonts: System / Chinese / Arabic Dedicated / English / Custom */}
            <div className="space-y-3">
              {([
                { script: 'system' as const, title: isZh ? '系统字体' : 'System' },
                { script: 'zh' as const, title: isZh ? '中文字体' : 'Chinese' },
                { script: 'ar' as const, title: isZh ? '阿拉伯语专用字体 · العربية' : 'Arabic · العربية' },
                { script: 'en' as const, title: isZh ? '英文字体' : 'English' },
              ]).map((group) => (
                <div key={group.script}>
                  <div className="text-[11px] font-medium mb-1.5" style={{ color: palette.muted }}>
                    {group.title}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {READER_FONT_FAMILIES.filter((f) => f.script === group.script).map((f) => {
                      const active = prefs.fontFamily === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => updatePrefs({ fontFamily: f.id })}
                          className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition cursor-pointer"
                          style={{
                            borderColor: active ? 'var(--i2-brand)' : palette.border,
                            backgroundColor: active ? 'rgba(198,204,213,0.16)' : palette.surface,
                            color: active ? 'var(--i2-brand)' : palette.ink,
                          }}
                        >
                          <span className="truncate font-sans text-[11px]">{f.label}</span>
                          <span
                            dir={group.script === 'ar' ? 'rtl' : 'ltr'}
                            lang={group.script === 'ar' ? 'ar' : undefined}
                            className="shrink-0 text-sm leading-none"
                            style={{ fontFamily: f.css }}
                          >
                            {f.sample}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              <div>
                <div className="text-[11px] font-medium mb-1" style={{ color: palette.muted }}>
                  {isZh ? '自定义本地字体' : 'Custom Font Name'}
                </div>
                <input
                  type="text"
                  value={prefs.customFontFamily}
                  onChange={(e) => {
                    const clean = sanitizeCustomFontName(e.target.value);
                    updatePrefs({ customFontFamily: clean, fontFamily: clean ? 'custom' : prefs.fontFamily });
                  }}
                  placeholder={isZh ? '例如：LXGW WenKai / Traditional Arabic' : 'e.g. Palatino / Amiri'}
                  className="w-full rounded-lg border px-2.5 py-1.5 text-xs bg-transparent outline-none"
                  style={{ borderColor: palette.border }}
                />
              </div>
            </div>
          </div>
        )}

        {/* EPUB Reading Paper Canvas */}
        <div
          className="relative flex-1 min-w-0 flex items-center justify-center overflow-hidden"
          style={{ backgroundColor: palette.bg }}
        >
          {/* Desktop subtle side turn arrows in paginated mode */}
          {effectiveFlow === 'paginated' && !loading && !error && (
            <>
              <button
                type="button"
                onClick={handleLeftEdgeAction}
                aria-label={isRtl ? '下一页' : '上一页'}
                className={`hidden md:flex absolute left-3 z-20 h-11 w-11 items-center justify-center rounded-full border shadow-sm transition-[opacity] cursor-pointer ${
                  showChrome ? 'opacity-75 hover:opacity-100' : 'opacity-0 hover:opacity-75'
                }`}
                style={{ backgroundColor: palette.paper, borderColor: palette.border, color: palette.ink }}
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={handleRightEdgeAction}
                aria-label={isRtl ? '上一页' : '下一页'}
                className={`hidden md:flex absolute right-3 z-20 h-11 w-11 items-center justify-center rounded-full border shadow-sm transition-[opacity] cursor-pointer ${
                  showChrome ? 'opacity-75 hover:opacity-100' : 'opacity-0 hover:opacity-75'
                }`}
                style={{ backgroundColor: palette.paper, borderColor: palette.border, color: palette.ink }}
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}

          {loading && (
            <div
              role="status"
              aria-live="polite"
              className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 text-sm"
              style={{ color: palette.muted, backgroundColor: palette.bg }}
            >
              <Loader2 className="h-6 w-6 animate-spin text-[var(--i2-brand)]" />
              <span>{isZh ? '正在打开 EPUB…' : 'Opening EPUB…'}</span>
            </div>
          )}

          {error && (
            <div role="alert" className="max-w-md p-6 text-center space-y-4">
              <BookOpen className="mx-auto h-9 w-9 opacity-45" />
              <p className="text-sm leading-relaxed">{error}</p>
              {officialSourceUrl && (
                <a
                  href={officialSourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-10 items-center justify-center rounded-xl border px-4 py-2 text-xs font-medium underline underline-offset-4"
                  style={{ borderColor: palette.border }}
                >
                  {isZh ? '前往官方来源页面' : 'Open Official Source'}
                </a>
              )}
            </div>
          )}

          <div
            className="w-full h-full mx-auto transition-[max-width,background-color,box-shadow]"
            style={{
              maxWidth: resolveEpubContainerMaxWidth(prefs.widthMode, effectiveSpread === 'always'),
              backgroundColor: palette.paper,
              boxShadow: palette.isDark ? '0 0 40px rgba(0,0,0,0.45)' : '0 8px 36px rgba(40,30,18,0.08)',
              display: error ? 'none' : 'block',
            }}
          >
            <div ref={viewerRef} className="w-full h-full" />
          </div>

          {/* Jump-Back History Pill */}
          {jumpBackLoc && !loading && !error && (
            <div className="absolute bottom-4 left-4 z-20 flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-medium shadow-lg backdrop-blur-xl"
              style={{
                backgroundColor: palette.isDark ? 'rgba(24,21,15,0.88)' : 'rgba(253,251,246,0.9)',
                borderColor: palette.border,
                color: palette.ink,
              }}
            >
              <button
                type="button"
                onClick={handleJumpBack}
                className="inline-flex items-center gap-1.5 cursor-pointer hover:text-[var(--i2-brand)] transition-colors"
              >
                <CornerUpLeft className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
                <span className="max-w-[160px] truncate">
                  {isZh ? `返回：${jumpBackLoc.label}` : `Back: ${jumpBackLoc.label}`}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setJumpBackLoc(null)}
                aria-label={isZh ? '忽略返回提示' : 'Dismiss'}
                className="ml-1 p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>

        {/* Precision Split-View Page Translation Panel for EPUB */}
        {precisionPanelOpen && !loading && !error && (
          <div className="fixed inset-y-[52px] right-0 z-30 w-[min(92vw,440px)] shadow-2xl lg:static lg:inset-auto lg:z-10 lg:w-[440px] xl:w-[480px] lg:shrink-0 lg:shadow-none">
            <PrecisionTranslationPanel
              title={book.title}
              pageLabel={
                currentChapterTitle
                  ? `${currentChapterTitle}${chapterPageInfo ? ` · ${chapterPageInfo.page}/${chapterPageInfo.total}` : ''}`
                  : `${progress}%`
              }
              state={precisionPageMap[precisionLocationKey] || null}
              targetLang={precisionTargetLang}
              onChangeTargetLang={(tl) => setPrecisionTargetLang(tl)}
              onRetry={() => void fetchEpubPrecisionTranslation(precisionTargetLang, true)}
              onClose={() => setPrecisionPanelOpen(false)}
              isZh={isZh}
              palette={palette}
              fontSize={prefs.fontSize}
            />
          </div>
        )}

        {/* Floating Selection Bar: 5-Color Highlights, Reading Note & Copy */}
        {selectionPopup && (
          <div
            className="fixed bottom-16 left-1/2 -translate-x-1/2 z-40 w-[min(94vw,400px)] rounded-2xl border p-3 shadow-2xl backdrop-blur-xl space-y-2.5"
            style={{
              backgroundColor: palette.isDark ? 'rgba(30,26,19,0.97)' : 'rgba(253,251,246,0.97)',
              borderColor: palette.border,
              color: palette.ink,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Highlighter className="h-3.5 w-3.5 opacity-65" />
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => saveSelectionAnnotation(c.id, selectionPopup.noteDraft)}
                    title={c.label}
                    className="h-6 w-6 rounded-full border border-black/15 transition hover:scale-110 cursor-pointer"
                    style={{ backgroundColor: c.swatch }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    const txt = selectionPopup.text.trim();
                    if (!txt) return;
                    setSelectionTranslation({ loading: true, text: '' });
                    void fetch('/api/library/ai/translate', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        bookId: book.id,
                        text: txt.slice(0, 3600),
                        targetLang: isZh ? 'zh' : 'en',
                        bookTitle: book.title,
                      }),
                    })
                      .then((r) => r.json())
                      .then((d) => {
                        setSelectionTranslation({
                          loading: false,
                          text: d?.success && d.translation ? d.translation : d?.error || '翻译失败，请重试。',
                        });
                      })
                      .catch(() => setSelectionTranslation({ loading: false, text: '网络波动，请稍后重试。' }));
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium hover:bg-[var(--i2-fill)] cursor-pointer"
                >
                  <Languages className="h-3.5 w-3.5" />
                  <span>{isZh ? '翻译' : 'Translate'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const txt = selectionPopup.text.trim();
                    if (!txt) return;
                    setAiDrawerOpen(true);
                    setAiTab('explain');
                    setAiLoading(true);
                    setAiError('');
                    void fetch('/api/library/ai/deep-explain', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        bookId: book.id,
                        title: `${book.title}${currentChapterTitle ? ` · ${currentChapterTitle}` : ''}`,
                        passage: txt.slice(0, 4200),
                        lang: isZh ? 'zh' : 'en',
                      }),
                    })
                      .then((r) => r.json())
                      .then((d) => {
                        if (d?.success && d.explanation) setAiExplainText(d.explanation);
                        else setAiError(d?.error || 'AI 精讲暂时不可用。');
                      })
                      .catch(() => setAiError('网络波动，请稍后重试。'))
                      .finally(() => setAiLoading(false));
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--i2-brand)] px-2 py-1 text-xs font-semibold text-[var(--i2-on-brand)] cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{isZh ? 'AI 精讲' : 'AI Explain'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectionPopup((prev) => (prev ? { ...prev, editingNote: !prev.editingNote } : null))
                  }
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium hover:bg-[var(--i2-fill)] cursor-pointer"
                >
                  <StickyNote className="h-3.5 w-3.5" />
                  <span>{isZh ? '笔记' : 'Note'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (navigator.clipboard?.writeText) {
                      void navigator.clipboard.writeText(selectionPopup.text).catch(() => {});
                    }
                    setCopiedNotice(true);
                    window.setTimeout(() => setCopiedNotice(false), 1400);
                    setSelectionPopup(null);
                    setSelectionTranslation(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium hover:bg-[var(--i2-fill)] cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{copiedNotice ? (isZh ? '已复制' : 'Copied') : isZh ? '复制' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectionPopup(null);
                    setSelectionTranslation(null);
                  }}
                  className="p-1 opacity-60 hover:opacity-100 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {selectionTranslation && (
              <div className="rounded-xl border p-2.5 text-xs leading-relaxed" style={{ borderColor: palette.border, backgroundColor: palette.surface }}>
                <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-[var(--i2-brand)]">
                  <span>{isZh ? 'AI 段落译文' : 'AI Translation'}</span>
                  <button type="button" onClick={() => setSelectionTranslation(null)} className="cursor-pointer opacity-70 hover:opacity-100"><X className="h-3 w-3" /></button>
                </div>
                {selectionTranslation.loading ? (
                  <div className="flex items-center gap-1.5 py-1 opacity-75"><Loader2 className="h-3.5 w-3.5 animate-spin" /><span>{isZh ? '正在翻译…' : 'Translating…'}</span></div>
                ) : (
                  <CleanReadingProse compact text={selectionTranslation.text} mutedColor={palette.muted} accentColor="var(--i2-brand)" />
                )}
              </div>
            )}

            {selectionPopup.editingNote && (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={selectionPopup.noteDraft}
                  onChange={(e) =>
                    setSelectionPopup((prev) => (prev ? { ...prev, noteDraft: e.target.value } : null))
                  }
                  placeholder={isZh ? '写下这段的阅读批注…' : 'Write a reading note…'}
                  dir="auto"
                  autoFocus
                  className="flex-1 rounded-xl border px-2.5 py-1.5 text-xs bg-transparent outline-none"
                  style={{ borderColor: palette.border }}
                />
                <button
                  type="button"
                  onClick={() => saveSelectionAnnotation('amber', selectionPopup.noteDraft)}
                  className="rounded-xl bg-[var(--i2-brand)] px-3 py-1.5 text-xs font-medium text-[var(--i2-on-brand)] cursor-pointer"
                >
                  {isZh ? '保存' : 'Save'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Right-Side Unified ONE AI Side Sheet for EPUB */}
        {aiDrawerOpen && (
          <aside
            className="absolute inset-y-0 right-0 z-40 flex w-[min(94vw,390px)] flex-col border-l shadow-2xl lg:static lg:shadow-none"
            style={{
              backgroundColor: palette.bg,
              borderColor: palette.border,
              color: palette.ink,
            }}
          >
            <div className="flex items-center justify-between gap-2 border-b px-4 py-3" style={{ borderColor: palette.border }}>
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--i2-brand)]" />
                <span className="text-xs font-semibold">ONE AI 智能阅读</span>
              </div>
              <button
                type="button"
                onClick={() => setAiDrawerOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer opacity-70 hover:opacity-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1 border-b px-3 py-2" style={{ borderColor: palette.border }}>
              {[
                { id: 'explain' as const, label: isZh ? 'AI 精讲' : 'Explain' },
                { id: 'qa' as const, label: isZh ? '全书问答' : 'Q&A' },
                { id: 'summary' as const, label: isZh ? 'AI 总结' : 'Summary' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setAiTab(t.id)}
                  className="cursor-pointer rounded-lg py-1.5 text-[11px] font-medium transition"
                  style={{
                    backgroundColor: aiTab === t.id ? 'var(--i2-brand)' : 'transparent',
                    color: aiTab === t.id ? '#FFF8F0' : palette.muted,
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-3.5 text-xs leading-relaxed">
              {(() => {
                const extractCurrentChapterText = (): string => {
                  try {
                    const contents = renditionRef.current?.getContents?.() || [];
                    const joined = contents
                      .map((c: any) => String(c?.document?.body?.innerText || c?.document?.body?.textContent || '').trim())
                      .filter(Boolean)
                      .join('\n\n');
                    return joined.slice(0, 5200) || currentChapterTitle || book.title;
                  } catch {
                    return currentChapterTitle || book.title;
                  }
                };

                const runExplain = async (customQ?: string) => {
                  const passage = selectionPopup?.text?.trim() || extractCurrentChapterText();
                  setAiLoading(true);
                  setAiError('');
                  try {
                    const res = await fetch('/api/library/ai/deep-explain', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        bookId: book.id,
                        title: `${book.title}${currentChapterTitle ? ` · ${currentChapterTitle}` : ''}`,
                        passage,
                        question: customQ || undefined,
                        lang: isZh ? 'zh' : 'en',
                      }),
                    });
                    const d = await res.json();
                    if (d?.success && d.explanation) {
                      setAiExplainText(d.explanation);
                      if (customQ) setAiQuestionInput('');
                    } else {
                      setAiError(d?.error || 'AI 精讲暂时不可用。');
                    }
                  } catch {
                    setAiError('网络波动，请稍后重试。');
                  } finally {
                    setAiLoading(false);
                  }
                };

                const runSummary = async () => {
                  const content = extractCurrentChapterText();
                  setAiLoading(true);
                  setAiError('');
                  try {
                    const res = await fetch('/api/library/ai/summarize', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        bookId: book.id,
                        title: `${book.title}${currentChapterTitle ? ` · ${currentChapterTitle}` : ''}`,
                        scope: 'chapter',
                        content,
                        lang: isZh ? 'zh' : 'en',
                      }),
                    });
                    const d = await res.json();
                    if (d?.success && d.summary) setAiSummaryText(d.summary);
                    else setAiError(d?.error || '总结生成失败。');
                  } catch {
                    setAiError('网络波动，请稍后重试。');
                  } finally {
                    setAiLoading(false);
                  }
                };

                return (
                  <>
                    {aiTab === 'explain' && (
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <span className="truncate text-[11px]" style={{ color: palette.muted }}>
                          {currentChapterTitle || book.title}
                        </span>
                        <button
                          type="button"
                          disabled={aiLoading}
                          onClick={() => void runExplain()}
                          className="shrink-0 cursor-pointer rounded-lg bg-[var(--i2-brand)] px-2.5 py-1 text-[11px] font-medium text-[var(--i2-on-brand)] disabled:opacity-40"
                        >
                          {aiLoading ? (isZh ? '精讲中…' : 'Analyzing…') : isZh ? '精讲当前章' : 'Explain Section'}
                        </button>
                      </div>
                    )}
                    {aiTab === 'summary' && (
                      <div className="mb-3 flex justify-end">
                        <button
                          type="button"
                          disabled={aiLoading}
                          onClick={() => void runSummary()}
                          className="cursor-pointer rounded-lg bg-[var(--i2-brand)] px-3 py-1.5 text-[11px] font-medium text-[var(--i2-on-brand)] disabled:opacity-40"
                        >
                          {aiLoading ? (isZh ? '提炼中…' : 'Summarizing…') : isZh ? '生成本章核心提要' : 'Summarize Chapter'}
                        </button>
                      </div>
                    )}
                    {aiLoading ? (
                      <div className="flex flex-col items-center justify-center gap-2.5 py-10 text-center" style={{ color: palette.muted }}>
                        <Loader2 className="h-5 w-5 animate-spin text-[var(--i2-brand)]" />
                        <span>{isZh ? 'ONE AI 正在研读章节上下文…' : 'Analyzing chapter context…'}</span>
                      </div>
                    ) : aiError ? (
                      <div className="rounded-xl border border-[var(--i2-danger)]/30 bg-[var(--i2-brand-soft)] p-3 text-[var(--i2-danger)]">{aiError}</div>
                    ) : aiTab === 'explain' ? (
                      aiExplainText ? (
                        <CleanReadingProse text={aiExplainText} mutedColor={palette.muted} accentColor="var(--i2-brand)" />
                      ) : (
                        <p style={{ color: palette.muted }}>
                          {isZh
                            ? '点击上方「精讲当前章」，或在正文中划选任意段落点击「AI 精讲」，即可获取结构化背景解析、重点词汇与深层脉络。'
                            : 'Click Explain Section or select any text to ask ONE AI.'}
                        </p>
                      )
                    ) : aiTab === 'qa' ? (
                      <div className="space-y-3">
                        {aiQaHistory.length === 0 && (
                          <p style={{ color: palette.muted }}>
                            {isZh ? '围绕正在阅读的 EPUB 章节内容向 ONE AI 提问。' : 'Ask anything about the chapter you are reading.'}
                          </p>
                        )}
                        {aiQaHistory.map((turn, idx) => (
                          <div key={idx} className="space-y-1.5">
                            <div className="rounded-xl px-3 py-2 font-medium" style={{ backgroundColor: palette.surface }}>
                              问：{turn.q}
                            </div>
                            <CleanReadingProse text={turn.a} mutedColor={palette.muted} accentColor="var(--i2-brand)" />
                          </div>
                        ))}
                      </div>
                    ) : aiSummaryText ? (
                      <CleanReadingProse text={aiSummaryText} mutedColor={palette.muted} accentColor="var(--i2-brand)" />
                    ) : (
                      <p style={{ color: palette.muted }}>
                        {isZh ? '点击「生成本章核心提要」快速提炼当前章节精华。' : 'Generate a structured summary of this chapter.'}
                      </p>
                    )}
                  </>
                );
              })()}
            </div>

            {aiTab !== 'summary' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const q = aiQuestionInput.trim();
                  if (!q || aiLoading) return;
                  const contents = renditionRef.current?.getContents?.() || [];
                  const ctxText = contents
                    .map((c: any) => String(c?.document?.body?.innerText || c?.document?.body?.textContent || '').trim())
                    .filter(Boolean)
                    .join('\n\n')
                    .slice(0, 5200) || currentChapterTitle || book.title;
                  setAiLoading(true);
                  setAiError('');
                  if (aiTab === 'qa') {
                    void fetch('/api/library/ai/book-qa', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        bookId: book.id,
                        title: book.title,
                        question: q,
                        currentPageText: ctxText,
                        bookChunks: [{ page: 1, text: ctxText }],
                        lang: isZh ? 'zh' : 'en',
                      }),
                    })
                      .then((r) => r.json())
                      .then((d) => {
                        if (d?.success && d.answer) {
                          setAiQaHistory((prev) => [...prev, { q, a: d.answer }]);
                          setAiQuestionInput('');
                        } else {
                          setAiError(d?.error || '问答暂时不可用。');
                        }
                      })
                      .catch(() => setAiError('网络波动，请稍后重试。'))
                      .finally(() => setAiLoading(false));
                  } else {
                    void fetch('/api/library/ai/deep-explain', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        bookId: book.id,
                        title: `${book.title}${currentChapterTitle ? ` · ${currentChapterTitle}` : ''}`,
                        passage: ctxText,
                        question: q,
                        lang: isZh ? 'zh' : 'en',
                      }),
                    })
                      .then((r) => r.json())
                      .then((d) => {
                        if (d?.success && d.explanation) {
                          setAiExplainText(d.explanation);
                          setAiQuestionInput('');
                        } else {
                          setAiError(d?.error || 'AI 精讲暂时不可用。');
                        }
                      })
                      .catch(() => setAiError('网络波动，请稍后重试。'))
                      .finally(() => setAiLoading(false));
                  }
                }}
                className="flex items-center gap-1.5 border-t p-3"
                style={{ borderColor: palette.border }}
              >
                <input
                  type="text"
                  value={aiQuestionInput}
                  onChange={(e) => setAiQuestionInput(e.target.value)}
                  placeholder={aiTab === 'qa' ? (isZh ? '结合当前章节提问…' : 'Ask about this chapter…') : isZh ? '针对当前页追问…' : 'Ask follow-up…'}
                  className="h-9 flex-1 rounded-xl border bg-transparent px-3 text-xs outline-none"
                  style={{ borderColor: palette.border, color: palette.ink }}
                />
                <button
                  type="submit"
                  disabled={aiLoading || !aiQuestionInput.trim()}
                  className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-[var(--i2-brand)] text-[var(--i2-on-brand)] disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
            )}
          </aside>
        )}
      </div>

      <footer
        className={`shrink-0 z-30 flex items-center justify-between gap-2 sm:gap-3 px-3 sm:px-4 min-h-[48px] border-t text-xs select-none transition-[opacity,transform] duration-200 ${
          showChrome ? 'translate-y-0 opacity-100' : 'translate-y-full opacity-0 pointer-events-none absolute inset-x-0 bottom-0'
        }`}
        style={{
          backgroundColor: palette.isDark ? 'rgba(24,21,15,0.9)' : 'rgba(251,248,241,0.9)',
          borderColor: palette.border,
          paddingBottom: 'max(0.25rem, env(safe-area-inset-bottom))',
          backdropFilter: 'blur(18px)',
        }}
      >
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={isRtl ? goNextChapter : goPrevChapter}
            disabled={toc.length > 0 && (isRtl ? activeTocIndex >= toc.length - 1 : activeTocIndex <= 0)}
            aria-label={isRtl ? (isZh ? '下一章' : 'Next chapter') : isZh ? '上一章' : 'Previous chapter'}
            title={isRtl ? (isZh ? '下一章 (Shift+←)' : 'Next Chapter') : isZh ? '上一章 (Shift+←)' : 'Previous Chapter'}
            className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-lg transition hover:opacity-75 disabled:opacity-30 cursor-pointer"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleLeftEdgeAction}
            aria-label={isRtl ? '下一页' : '上一页'}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 py-1 transition hover:opacity-75 cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
            <span className="hidden sm:inline whitespace-nowrap">
              {isRtl ? (isZh ? '下一页' : 'Next') : isZh ? '上一页' : 'Prev'}
            </span>
          </button>
        </div>

        <div className="relative flex flex-1 max-w-md items-center gap-2.5">
          {scrubPreviewPct !== null && (
            <div
              className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-[11px] font-medium shadow-lg backdrop-blur-xl tabular-nums"
              style={{
                backgroundColor: palette.isDark ? 'rgba(24,21,15,0.94)' : 'rgba(253,251,246,0.94)',
                borderColor: palette.border,
                color: palette.ink,
              }}
            >
              {scrubChapterHint ? `${scrubChapterHint.slice(0, 24)} · ` : ''}
              {scrubPreviewPct}%
            </div>
          )}
          <input
            type="range"
            min={0}
            max={100}
            value={scrubPreviewPct ?? progress}
            dir={isRtl ? 'rtl' : 'ltr'}
            onInput={(e) => setScrubPreviewPct(Number((e.target as HTMLInputElement).value))}
            onChange={(e) => {
              const val = Number(e.target.value);
              setScrubPreviewPct(null);
              handleScrubProgress(val);
            }}
            onPointerUp={() => setScrubPreviewPct(null)}
            onTouchEnd={() => setScrubPreviewPct(null)}
            aria-label={isZh ? '阅读进度' : 'Reading progress'}
            className="flex-1 accent-[var(--i2-brand)] cursor-pointer"
          />
          <span className="tabular-nums text-[11px] shrink-0 whitespace-nowrap" style={{ color: palette.muted }}>
            {chapterPageInfo ? `${chapterPageInfo.page}/${chapterPageInfo.total} · ` : ''}
            {scrubPreviewPct ?? progress}%
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleRightEdgeAction}
            aria-label={isRtl ? '上一页' : '下一页'}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 py-1 transition hover:opacity-75 cursor-pointer"
          >
            <span className="hidden sm:inline whitespace-nowrap">
              {isRtl ? (isZh ? '上一页' : 'Prev') : isZh ? '下一页' : 'Next'}
            </span>
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={isRtl ? goPrevChapter : goNextChapter}
            disabled={toc.length > 0 && (isRtl ? activeTocIndex <= 0 : activeTocIndex >= toc.length - 1)}
            aria-label={isRtl ? (isZh ? '上一章' : 'Previous chapter') : isZh ? '下一章' : 'Next chapter'}
            title={isRtl ? (isZh ? '上一章 (Shift+→)' : 'Previous Chapter') : isZh ? '下一章 (Shift+→)' : 'Next Chapter'}
            className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-lg transition hover:opacity-75 disabled:opacity-30 cursor-pointer"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>
        </div>
      </footer>
    </div>
  );
};
