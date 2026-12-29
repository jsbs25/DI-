import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ElasticSlider, NotchSlider, oneToast } from '../../ui/interactions.tsx';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  Layers,
  ListTree,
  Loader2,
  Maximize2,
  Minimize2,
  NotebookPen,
  Pause,
  Play,
  Rows3,
  Search,
  Share2,
  Square,
  Trash2,
  Type,
  Volume2,
  WifiOff,
  X,
  Clock,
  FileText,
  Languages,
  SkipBack,
  SkipForward,
  Sun,
  Undo2,
} from 'lucide-react';

const READER_UI_SANS_FONT =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', 'Microsoft YaHei', system-ui, sans-serif";
const TTS_RATE_OPTIONS = [0.8, 1.0, 1.25, 1.5, 2.0] as const;
const TTS_SLEEP_OPTIONS = [0, 15, 30, 60] as const;
import type {
  Book,
  BookAnnotation,
  BookChapterOutline,
  BookSegmentItem,
  BookReadingLocation,
  BookReadingPosition,
  Language,
} from '../../../types/index.ts';
import {
  prefetchExpressiveSpeech,
  primeExpressiveAudio,
  speakExpressively,
  splitTextForExpressiveSpeech,
  stopExpressiveSpeech,
  stripFigureTokensForSpeech,
} from '../../../utils/expressiveSpeech.ts';
import { containsArabic, normalizeArabicProse } from '../../../utils/arabicTextNormalize.ts';
import { extractEpubUrlToChapters } from '../../../utils/epubTextExtractor.ts';
import { hasEpubFigureTokens, parseEpubFigureToken, type EpubFigurePayload } from '../../../utils/epubFigureUtils.ts';
import { EpubFigureLightbox } from './EpubFigureLightbox.tsx';
import {
  APPLE_READER_THEMES,
  APPLE_READER_THEME_LIST,
  estimateReadingMinutesFromChars,
  normalizeAppleTheme,
  normalizePageTransition,
  type AppleReaderThemeId,
  type ReaderPageTransitionId,
  loadReaderPreferences,
  saveReaderPreferences,
  READER_FONT_FAMILIES,
  resolveFontCss,
  isArabicReaderFont,
  type ReaderPreferences,
  type ReaderFontFamilyId,
  type ReaderWidthMode,
} from '../../../utils/readerPreferences.ts';
import {
  buildLocalSegments,
  chapterIndexForSegment,
  groupSegmentsByChapter,
  isRtlBook,
  outlineHasBodyText,
  paginateBlocks,
  progressPercent,
  segmentsToBlocks,
  type ReaderBlock,
  type ReaderPage,
} from './readerCore.ts';
import {
  findTextMatchRanges,
  isEpubBook,
  isPdfBook,
  resolveLibraryLocale,
  searchBookSegments,
  type BookSearchMatch,
  type LibraryLocale,
} from './libraryTypes.ts';
import {
  buildOfflineCachePayload,
  deleteLocalAnnotation,
  loadLocalAnnotations,
  loadOfflineBookCache,
  saveLocalAnnotation,
  saveOfflineBookCache,
} from './libraryStorage.ts';
import { PdfReader2 } from './PdfReader2.tsx';
import { captureStageSnapshotCanvas, PaperFlipOverlay, usePaperFlip, type ReaderChromeSnapshot } from './PaperFlip.tsx';
import { EpubNativeFallback } from './EpubNativeFallback.tsx';
import { FoliateReader } from './FoliateReader.tsx';
import { AiReadingAssistant, buildLanguageCenterVocabPayload } from './AiReadingAssistant.tsx';
import { WholeBookStudyStudioModal } from './WholeBookStudyStudioModal.tsx';
import { ReaderChrome } from './ReaderChrome.tsx';
import { InstantWordCard } from './InstantWordCard.tsx';
import { oneCoreBus } from '../../../core/unifiedCore.ts';
import { extractWordAtPoint } from './wordTapUtils.ts';
import { extractWordPrefetchCandidates, prefetchWordsBatch } from '../../../utils/wordLookup.ts';
import { createReaderLocationRecord } from './engine/location.ts';
import { createTypographyProfile, splitBidiRuns } from './engine/typography.ts';
import { createReaderQuoteContext } from './engine/annotations.ts';
import { resolveOneReaderAdapter } from './engine/builtins.ts';
import type { ReaderAdapterInstance, ReaderRendererHint } from './engine/types.ts';
import type { ReadingAiAction } from '../../../../server/libraryReadingAi.ts';

export interface ReadingProgressDetail {
  pageNumber?: number;
  totalPages?: number;
  scrollRatio?: number;
  segmentIndex?: number;
  cfi?: string;
  keepalive?: boolean;
  readerLocation?: BookReadingLocation;
}

export interface OneBookReaderProps {
  book: Book;
  lang: Language;
  initialChapterIndex?: number;
  initialSegmentIndex?: number;
  initialScrollRatio?: number;
  initialPageNumber?: number;
  initialEpubCfi?: string;
  initialReaderLocation?: BookReadingLocation | null;
  initialAnnotations?: BookAnnotation[];
  segmentOutline?: BookChapterOutline[];
  initialSegments?: BookSegmentItem[];
  totalSegments?: number;
  onLoadSegments?: (
    offset: number,
    limit: number
  ) => Promise<{ segments: BookSegmentItem[]; totalSegments: number; hasMore: boolean } | null>;
  onClose: () => void;
  onBookUpdated?: (updated: Book) => void;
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
  onSaveProgress: (
    progressPercent: number,
    chapterId?: string,
    chapterTitle?: string,
    detail?: ReadingProgressDetail
  ) => void;
  onAnnotationsChange?: (annotations: BookAnnotation[]) => void;
  /** Optional legacy prop kept for drop-in signature compatibility */
  companionEdition?: unknown;
}

type ReaderThemeKey = AppleReaderThemeId;
type ReaderMarginKey = 'compact' | 'standard' | 'generous';
type DrawerTab = 'toc' | 'bookmarks' | 'notes' | 'search';

const THEME_STYLES = APPLE_READER_THEMES;

const HIGHLIGHT_TINTS: Record<'yellow' | 'green' | 'blue' | 'pink', { bg: string; dot: string }> = {
  yellow: { bg: 'rgba(234, 198, 108, 0.34)', dot: '#D4A53B' },
  green: { bg: 'rgba(130, 186, 144, 0.30)', dot: '#5B9A6D' },
  blue: { bg: 'rgba(128, 174, 219, 0.28)', dot: '#5B8EC2' },
  pink: { bg: 'rgba(224, 152, 166, 0.30)', dot: '#C96D80' },
};

const BILINGUAL_CACHE_KEY = 'one-lib-bilingual-v1';
const BILINGUAL_CACHE_MAX = 500;

function hashBilingualText(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) {
    h = ((h << 5) + h) ^ text.charCodeAt(i);
  }
  return (h >>> 0).toString(36);
}

function readBilingualCache(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(BILINGUAL_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeBilingualCacheEntry(key: string, value: string): void {
  if (typeof window === 'undefined' || !value.trim()) return;
  try {
    const store = readBilingualCache();
    store[key] = value;
    const keys = Object.keys(store);
    if (keys.length > BILINGUAL_CACHE_MAX) {
      const overflow = keys.length - BILINGUAL_CACHE_MAX;
      for (let i = 0; i < overflow; i += 1) delete store[keys[i]];
    }
    window.localStorage.setItem(BILINGUAL_CACHE_KEY, JSON.stringify(store));
  } catch {}
}

async function fetchInterlinearTranslation(params: {
  text: string;
  bookTitle: string;
  targetLang: 'zh' | 'en' | 'ar';
  signal: AbortSignal;
  onDelta?: (partial: string) => void;
}): Promise<string> {
  const clean = params.text.trim().slice(0, 1400);
  if (!clean) return '';

  // Primary: fast SSE endpoint used by SentenceTranslatePopover
  try {
    const res = await fetch('/api/library/ai/translate-sentence-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      signal: params.signal,
      body: JSON.stringify({
        text: clean,
        bookTitle: params.bookTitle,
        targetLang: params.targetLang,
      }),
    });
    if (res.ok && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let acc = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';
        for (const frame of frames) {
          const line = frame.trim();
          if (!line.startsWith('data:')) continue;
          try {
            const evt = JSON.parse(line.slice(5).trim());
            if (typeof evt?.delta === 'string' && evt.delta) {
              acc += evt.delta;
              params.onDelta?.(acc);
            }
            if (evt?.done && typeof evt?.text === 'string' && evt.text) {
              acc = evt.text;
              params.onDelta?.(acc);
            }
          } catch {}
        }
      }
      if (acc.trim()) return acc.trim();
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') return '';
  }

  // Fallback: structured JSON translation endpoint
  try {
    const targetName = params.targetLang === 'en' ? 'English' : params.targetLang === 'ar' ? 'Arabic' : 'Chinese';
    const res = await fetch('/api/ai/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      signal: params.signal,
      body: JSON.stringify({
        text: clean,
        targetLang: targetName,
        explanationLang: params.targetLang,
      }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.success && typeof data.translation === 'string' && data.translation.trim()) {
      params.onDelta?.(data.translation.trim());
      return data.translation.trim();
    }
  } catch {}
  return '';
}

function mapPresetToTheme(preset?: string, appleTheme?: string): ReaderThemeKey {
  return normalizeAppleTheme(appleTheme, preset);
}

export const OneBookReader: React.FC<OneBookReaderProps> = ({
  book,
  lang,
  initialChapterIndex = 0,
  initialSegmentIndex,
  initialPageNumber = 1,
  initialEpubCfi,
  initialReaderLocation,
  initialAnnotations = [],
  segmentOutline,
  initialSegments,
  totalSegments: propTotalSegments,
  onLoadSegments,
  onClose,
  onSaveProgress,
  onAnnotationsChange,
  onBookUpdated,
}) => {
  const locale: LibraryLocale = resolveLibraryLocale(lang);
  const uiRtl = locale === 'ar';
  const initialLocator = initialReaderLocation?.locator;
  const readerFormat: 'epub' | 'pdf' | 'text' = isPdfBook(book) ? 'pdf' : isEpubBook(book) ? 'epub' : 'text';
  const resolvedInitialSegmentIndex =
    initialLocator?.type === 'segment' ? initialLocator.segmentIndex ?? initialSegmentIndex : initialSegmentIndex;
  const resolvedInitialPageNumber =
    initialLocator?.type === 'pdf-page' ? initialLocator.page : initialPageNumber;
  const resolvedInitialEpubCfi =
    initialLocator?.type === 'epub-cfi' ? initialLocator.cfi : initialEpubCfi;

  const pdfSourceUrl = useMemo(() => {
    if (!isPdfBook(book)) return undefined;
    if (book.externalReadUrl) return book.externalReadUrl;
    const rawPdf = (book as any).pdfUrl;
    if (typeof rawPdf === 'string' && rawPdf.trim()) return rawPdf;
    return undefined;
  }, [book]);

  const epubSourceUrl = useMemo(() => {
    if (book.epubUrl) return book.epubUrl;
    if (book.externalReadUrl && /\.epub(\?|$)/i.test(book.externalReadUrl)) return book.externalReadUrl;
    return undefined;
  }, [book]);

  // Decide initial engine mode: PDF opens authentically in PdfReader2 by default;
  // optional Text View is only available when genuine extracted text exists.
  const [pdfMode, setPdfMode] = useState<'pdf' | 'text'>(() => (isPdfBook(book) ? 'pdf' : 'text'));
  const [useNativeEpubFallback, setUseNativeEpubFallback] = useState(false);
  // 2026-12-01 foliate-js 接入：EPUB 原生渲染优先走 foliate，失败切回 epubjs 兜底
  const [foliateFailed, setFoliateFailed] = useState(false);
  const readerRendererHint: ReaderRendererHint =
    isPdfBook(book) && pdfMode === 'pdf'
      ? 'pdfjs'
      : useNativeEpubFallback && epubSourceUrl
        ? foliateFailed ? 'epubjs-fallback' : 'epub-foliate'
        : isEpubBook(book) ? 'segmented-epub' : 'segmented-text';
  const readerAdapterDefinition = useMemo(
    () => resolveOneReaderAdapter(book, readerFormat, readerRendererHint),
    [book, readerFormat, readerRendererHint],
  );

  // Loaded segment store & outline
  const [outline, setOutline] = useState<BookChapterOutline[]>(() => segmentOutline || []);
  const [segmentsMap, setSegmentsMap] = useState<Map<number, BookSegmentItem>>(() => {
    const m = new Map<number, BookSegmentItem>();
    if (initialSegments) initialSegments.forEach((s) => m.set(s.index, s));
    return m;
  });
  const [totalSegments, setTotalSegments] = useState<number>(propTotalSegments || initialSegments?.length || 0);
  const [loadingContent, setLoadingContent] = useState<boolean>(false);
  const isShamelaBook = Boolean((book as any).shamelaBookId || String(book.id || '').startsWith('shamela_'));
  const [shamelaHasMore, setShamelaHasMore] = useState<boolean>(() => Boolean((book as any).shamelaHasMore ?? isShamelaBook));
  const [loadingMoreShamela, setLoadingMoreShamela] = useState<boolean>(false);

  const handleLoadMoreShamela = useCallback(async () => {
    if (!isShamelaBook || loadingMoreShamela) return;
    setLoadingMoreShamela(true);
    try {
      const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/load-more-shamela`, {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && data.book) {
        onBookUpdated?.(data.book as Book);
        setShamelaHasMore(Boolean(data.hasMore));
        const nextIdx = outline.length;
        // Refresh segments from server for the newly appended chapters
        const segRes = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/segments?start=0&limit=120`, {
          credentials: 'include',
        });
        const segData = await segRes.json().catch(() => null);
        if (segRes.ok && segData?.success) {
          if (Array.isArray(segData.outline)) setOutline(segData.outline);
          if (typeof segData.totalSegments === 'number') setTotalSegments(segData.totalSegments);
          if (Array.isArray(segData.segments)) {
            setSegmentsMap((prev) => {
              const next = new Map(prev);
              segData.segments.forEach((s: BookSegmentItem) => next.set(s.index, s));
              return next;
            });
          }
          if (data.addedChapters > 0) {
            setCurrentChapterIndex(nextIdx);
            setCurrentPageInChapter(0);
          }
        }
      }
    } finally {
      setLoadingMoreShamela(false);
    }
  }, [book.id, isShamelaBook, loadingMoreShamela, onBookUpdated, outline.length]);
  const [offlineCached, setOfflineCached] = useState<boolean>(false);

  // Typography & reader prefs
  const savedPrefs = useMemo<ReaderPreferences>(() => loadReaderPreferences(), []);
  const [themeKey, setThemeKey] = useState<ReaderThemeKey>(() => mapPresetToTheme(savedPrefs.bgPreset, savedPrefs.appleTheme));
  const [brightness, setBrightness] = useState<number>(() => Math.min(100, Math.max(45, savedPrefs.brightness ?? 100)));
  const [pageTransition, setPageTransition] = useState<ReaderPageTransitionId>(() =>
    normalizePageTransition(savedPrefs.pageTransition, savedPrefs.layoutMode)
  );
  const [jumpHistory, setJumpHistory] = useState<Array<{ chapterIndex: number; pageIndex: number; chapterTitle: string; pageLabel: number }>>([]);
  const [scrubberDragging, setScrubberDragging] = useState<boolean>(false);
  const scrubberStartRef = useRef<{ chapterIndex: number; pageIndex: number; chapterTitle: string } | null>(null);
  const [fontSize, setFontSize] = useState<number>(() => Math.min(28, Math.max(14, savedPrefs.fontSize || 18)));
  const [lineHeight, setLineHeight] = useState<number>(() => Math.min(2.3, Math.max(1.5, savedPrefs.lineHeight || 1.85)));
  const [marginMode, setMarginMode] = useState<ReaderMarginKey>(() => savedPrefs.marginMode || 'standard');
  const [widthMode, setWidthMode] = useState<ReaderWidthMode>(() => savedPrefs.widthMode || 'standard');
  const {
    flip,
    metricsRef: flipMetricsRef,
    trigger: triggerFlip,
    beginInteractive,
    updateInteractive,
    settleInteractive,
    done: flipDone,
  } = usePaperFlip();
  const [layoutMode, setLayoutMode] = useState<'paged' | 'scroll'>(() =>
    savedPrefs.layoutMode === 'scroll' ? 'scroll' : 'paged'
  );
  const [fontFamilyId, setFontFamilyId] = useState<ReaderFontFamilyId>(
    () => savedPrefs.fontFamily || 'serif_zh'
  );

  // Reading navigation state — auto-hide chrome while reading (reveal on center tap)
  const [currentChapterIndex, setCurrentChapterIndex] = useState<number>(Math.max(0, initialChapterIndex));
  const [currentPageInChapter, setCurrentPageInChapter] = useState<number>(0);
  const [chromeVisible, setChromeVisible] = useState<boolean>(false);
  const [showAppearance, setShowAppearance] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeSearchHighlight, setActiveSearchHighlight] = useState<string>('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pendingSearchJumpRef = useRef<{ chapterIndex: number; segIndex: number } | null>(null);
  const [copiedPosition, setCopiedPosition] = useState<boolean>(false);

  // Zen Focus Mode (Cmd+\ / Ctrl+\) & Interlinear Bilingual Reading Mode (双语对照)
  const [zenMode, setZenMode] = useState<boolean>(false);
  const [zenHintVisible, setZenHintVisible] = useState<boolean>(false);
  const [bilingualMode, setBilingualMode] = useState<boolean>(false);
  const [bilingualMap, setBilingualMap] = useState<Record<string, string>>(() => readBilingualCache());
  const [bilingualLoadingKeys, setBilingualLoadingKeys] = useState<Set<string>>(() => new Set());
  const bilingualInFlightRef = useRef<Set<string>>(new Set());

  // Interactive highlight <mark> popover state
  const [activeHighlightPopover, setActiveHighlightPopover] = useState<{
    annotation: BookAnnotation;
    noteDraft: string;
  } | null>(null);

  // Annotations (bookmarks, highlights, notes)
  const [annotations, setAnnotations] = useState<BookAnnotation[]>(() => {
    const local = loadLocalAnnotations(book.id, book.ownerId || 'shared');
    const merged = new Map<string, BookAnnotation>();
    [...initialAnnotations, ...local].forEach((a) => merged.set(a.id, a));
    return Array.from(merged.values()).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  });

  // Selection, Instant Word Tap & ONE AI Reading Assistant (hidden by default!)
  const [selectionState, setSelectionState] = useState<{ text: string; segIndex: number; chapterId: string } | null>(null);
  const [tappedWord, setTappedWord] = useState<{ word: string; contextSentence: string; chapterId: string } | null>(null);
  const [noteComposer, setNoteComposer] = useState<{ text: string; chapterId: string; draft: string } | null>(null);
  const [aiOpen, setAiOpen] = useState<boolean>(false);
  const [studyStudioOpen, setStudyStudioOpen] = useState<boolean>(false);
  const [aiPayload, setAiPayload] = useState<{
    text: string;
    chapterId: string;
    chapterTitle: string;
    pageNumber?: number;
    contextPassage?: string;
    pageImageBase64?: string;
    readerLocation?: BookReadingPosition;
    autoAction?: ReadingAiAction;
    autoRunSeq: number;
  }>({
    text: '',
    chapterId: 'ch_1',
    chapterTitle: book.title,
    autoRunSeq: 0,
  });

  // Immersive TTS Read-Aloud controller state (speed, chunk navigation, sleep timer, spoken highlight)
  const [ttsPlaying, setTtsPlaying] = useState<boolean>(false);
  const [ttsLoading, setTtsLoading] = useState<boolean>(false);
  const [ttsBarOpen, setTtsBarOpen] = useState<boolean>(false);
  const [ttsRate, setTtsRate] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('one_reader_tts_rate'));
      if (Number.isFinite(saved) && saved >= 0.7 && saved <= 2.2) return saved;
    } catch {}
    return 1.0;
  });
  const [ttsChunkIndex, setTtsChunkIndex] = useState<number>(0);
  const [ttsTotalChunks, setTtsTotalChunks] = useState<number>(0);
  const [ttsActiveSnippet, setTtsActiveSnippet] = useState<string>('');
  const [ttsActiveSegIndex, setTtsActiveSegIndex] = useState<number | null>(null);
  const [lightboxFigure, setLightboxFigure] = useState<EpubFigurePayload | null>(null);
  const [ttsSleepMinutes, setTtsSleepMinutes] = useState<number>(0);
  const [ttsSleepRemainingSec, setTtsSleepRemainingSec] = useState<number>(0);
  const ttsActiveRef = useRef<boolean>(false);
  const ttsAutoContinueRef = useRef<boolean>(false);
  const ttsChunksRef = useRef<Array<{ text: string; segIndex: number }>>([]);
  const ttsRateRef = useRef<number>(ttsRate);
  useEffect(() => {
    ttsRateRef.current = ttsRate;
    try { window.localStorage.setItem('one_reader_tts_rate', String(ttsRate)); } catch {}
  }, [ttsRate]);

  const activeReaderLocationRef = useRef<BookReadingPosition | null>(initialLocator || null);
  const activeReaderAdapterRef = useRef<ReaderAdapterInstance | null>(null);
  const readerRootRef = useRef<HTMLDivElement>(null);
  const readerChromeSnapshotRef = useRef<ReaderChromeSnapshot>({
    title: book.title,
    caption: '',
    progress: 0,
    dark: false,
    direction: locale === 'ar' ? 'rtl' : 'ltr',
  });
  const stageRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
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
    prevChapter: number;
    prevPage: number;
    lastProgress: number;
  } | null>(null);
  const suppressNextClickRef = useRef<boolean>(false);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({ width: 720, height: 640 });
  const [articleHeight, setArticleHeight] = useState<number>(0);
  const [pageCapacityFactor, setPageCapacityFactor] = useState<number>(0.985);

  // Notify global App shell to suppress floating back button, bottom nav, and AI launcher while reading
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('one-library-reader-active', { detail: { active: true } }));
    return () => {
      window.dispatchEvent(new CustomEvent('one-library-reader-surface', { detail: null }));
      window.dispatchEvent(new CustomEvent('one-library-reader-active', { detail: { active: false } }));
    };
  }, []);

  // Broadcast reflowable reader surface palette when Branch 3 is active
  useEffect(() => {
    if ((isPdfBook(book) && pdfMode === 'pdf') || (useNativeEpubFallback && epubSourceUrl)) return;
    const ts = THEME_STYLES[themeKey];
    window.dispatchEvent(
      new CustomEvent('one-library-reader-surface', { detail: { bg: ts.bg, isDark: ts.isDark } }),
    );
  }, [book, epubSourceUrl, pdfMode, themeKey, useNativeEpubFallback]);

  // Persist preference changes quietly
  useEffect(() => {
    saveReaderPreferences({
      ...savedPrefs,
      bgPreset: THEME_STYLES[themeKey].bgPreset,
      appleTheme: themeKey,
      brightness,
      pageTransition,
      fontSize,
      lineHeight,
      marginMode,
      widthMode,
      layoutMode,
      fontFamily: fontFamilyId,
    });
  }, [brightness, fontFamilyId, fontSize, layoutMode, lineHeight, marginMode, pageTransition, savedPrefs, themeKey, widthMode]);

  // Measure viewport for accurate DOM pagination
  useEffect(() => {
    const updateSize = () => {
      const el = stageRef.current;
      if (el) {
        setStageSize({ width: el.clientWidth, height: el.clientHeight });
      } else {
        setStageSize({ width: window.innerWidth, height: Math.max(320, window.innerHeight - 130) });
      }
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [drawerTab, aiOpen]);

  // Measure the actual article box (after top/bottom chrome padding) so page
  // capacity matches the visible text area instead of a guessed reserve.
  // A wrong reserve left the last line clipped above a large blank band
  // (2026-12-15 phone screenshot).
  useEffect(() => {
    const el = articleRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const h = el.clientHeight;
      setArticleHeight((prev) => (Math.abs(prev - h) > 1 ? h : prev));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [layoutMode, loadingContent]);

  // Fetch annotations from server if available
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && Array.isArray(data?.annotations)) {
          const local = loadLocalAnnotations(book.id, book.ownerId || 'shared');
          const merged = new Map<string, BookAnnotation>();
          [...data.annotations, ...local].forEach((a: BookAnnotation) => merged.set(a.id, a));
          setAnnotations(Array.from(merged.values()).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [book.id]);

  // Load book segments: priority -> server segments -> IndexedDB offline cache -> book.chapters -> client EPUB extraction -> epubjs fallback
  useEffect(() => {
    if (pdfMode === 'pdf' && isPdfBook(book)) return;
    let cancelled = false;

    const hydrate = async () => {
      // Check if we already have real body text loaded
      if (segmentsMap.size > 0 && outlineHasBodyText(outline)) {
        return;
      }
      setLoadingContent(true);
      try {
        // 1. Try local book.chapters first if populated
        if (Array.isArray(book.chapters) && book.chapters.some((c) => (c.content || '').trim().length > 40)) {
          const local = buildLocalSegments(book);
          if (!cancelled) {
            const m = new Map<number, BookSegmentItem>();
            local.segments.forEach((s) => m.set(s.index, s));
            setSegmentsMap(m);
            setOutline(local.outline);
            setTotalSegments(local.segments.length);
            void saveOfflineBookCache(buildOfflineCachePayload(book, local.outline, local.segments)).then((ok) => {
              if (!cancelled && ok) setOfflineCached(true);
            });
          }
          return;
        }

        // 2. IndexedDB offline cache FIRST (instant reopen), then refresh from server silently
        let hadCache = false;
        try {
          const cached = await loadOfflineBookCache(book.id);
          if (cached && cached.segments.length > 0 && !cancelled) {
            const m = new Map<number, BookSegmentItem>();
            cached.segments.forEach((s) => m.set(s.index, s));
            setSegmentsMap(m);
            setOutline(cached.outline);
            setTotalSegments(cached.segments.length);
            setOfflineCached(true);
            hadCache = true;
          }
        } catch {}

        // 3. Server segments: window around the resume point, then prefetch the next window
        const fetchWindow = async (startSeg: number, limit: number): Promise<boolean> => {
          const res = await fetch(
            `/api/library/books/${encodeURIComponent(book.id)}/segments?start=${startSeg}&limit=${limit}`,
            { credentials: 'include' }
          );
          if (!res.ok) return false;
          const data = await res.json();
          const fetchedSegs: BookSegmentItem[] = Array.isArray(data?.segments) ? data.segments : [];
          const fetchedOutline: BookChapterOutline[] = Array.isArray(data?.outline) ? data.outline : [];
          if (fetchedSegs.length === 0 || !outlineHasBodyText(fetchedOutline)) return false;
          if (!cancelled) {
            setSegmentsMap((prev) => {
              const next = new Map(prev);
              fetchedSegs.forEach((s) => next.set(s.index, s));
              return next;
            });
            setOutline(fetchedOutline);
            setTotalSegments(Number(data.totalSegments) || fetchedSegs.length);
            void saveOfflineBookCache(buildOfflineCachePayload(book, fetchedOutline, fetchedSegs)).then((ok) => {
              if (!cancelled && ok) setOfflineCached(true);
            });
          }
          return true;
        };
        try {
          const startSeg = Math.max(0, (resolvedInitialSegmentIndex || 0) - 40);
          const ok = await fetchWindow(startSeg, 200);
          if (ok) {
            void fetchWindow(startSeg + 200, 200).catch(() => {});
            if (epubSourceUrl && isEpubBook(book)) {
              void (async () => {
                try {
                  const extracted = await extractEpubUrlToChapters(epubSourceUrl, {
                    bookId: book.id,
                    fallbackTitle: book.title,
                  });
                  if (!cancelled && extracted.chapters.length > 0 && (extracted.figureCount || 0) > 0) {
                    const local = buildLocalSegments({ ...book, chapters: extracted.chapters });
                    if (local.segments.some((seg) => hasEpubFigureTokens(seg.text))) {
                      const m = new Map<number, BookSegmentItem>();
                      local.segments.forEach((seg) => m.set(seg.index, seg));
                      setSegmentsMap(m);
                      setOutline(local.outline);
                      setTotalSegments(local.segments.length);
                      void saveOfflineBookCache(buildOfflineCachePayload(book, local.outline, local.segments)).then((saved) => {
                        if (!cancelled && saved) setOfflineCached(true);
                      });
                    }
                  }
                } catch {}
              })();
            }
            return;
          }
        } catch {
          // Offline — fall through (cache already applied above when present)
        }
        if (hadCache) return;

        // 4. Client-side EPUB text extraction if EPUB URL exists
        if (epubSourceUrl && isEpubBook(book)) {
          try {
            const extracted = await extractEpubUrlToChapters(epubSourceUrl, {
              bookId: book.id,
              fallbackTitle: book.title,
            });
            if (extracted.chapters.length > 0) {
              const local = buildLocalSegments({ ...book, chapters: extracted.chapters });
              if (!cancelled) {
                const m = new Map<number, BookSegmentItem>();
                local.segments.forEach((s) => m.set(s.index, s));
                setSegmentsMap(m);
                setOutline(local.outline);
                setTotalSegments(local.segments.length);
                void saveOfflineBookCache(buildOfflineCachePayload(book, local.outline, local.segments)).then((ok) => {
                  if (!cancelled && ok) setOfflineCached(true);
                });
              }
              return;
            }
          } catch {
            // Fixed-layout / image-only EPUB -> native epubjs fallback
          }
          if (!cancelled) setUseNativeEpubFallback(true);
          return;
        }

        // 5. Fallback to book description if metadata-only
        const fallback = buildLocalSegments(book);
        if (!cancelled) {
          const m = new Map<number, BookSegmentItem>();
          fallback.segments.forEach((s) => m.set(s.index, s));
          setSegmentsMap(m);
          setOutline(fallback.outline);
          setTotalSegments(fallback.segments.length);
        }
      } finally {
        if (!cancelled) setLoadingContent(false);
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [book, epubSourceUrl, resolvedInitialSegmentIndex, pdfMode]);

  // Lazy-load chapter segments from server when jumping to an unloaded chapter
  const ensureChapterLoaded = useCallback(
    async (chIdx: number) => {
      const chOutline = outline[chIdx];
      if (!chOutline) return;
      if (segmentsMap.has(chOutline.startSegmentIndex)) return;
      const limit = Math.max(120, Math.min(300, chOutline.segmentCount + 40));
      try {
        let fetched: BookSegmentItem[] = [];
        if (onLoadSegments) {
          const res = await onLoadSegments(chOutline.startSegmentIndex, limit);
          if (res?.segments) fetched = res.segments;
        } else {
          const r = await fetch(
            `/api/library/books/${encodeURIComponent(book.id)}/segments?start=${chOutline.startSegmentIndex}&limit=${limit}`,
            { credentials: 'include' }
          );
          if (r.ok) {
            const d = await r.json();
            if (Array.isArray(d?.segments)) fetched = d.segments;
          }
        }
        if (fetched.length > 0) {
          setSegmentsMap((prev) => {
            const next = new Map(prev);
            fetched.forEach((s) => next.set(s.index, s));
            return next;
          });
        }
      } catch {}
    },
    [book.id, onLoadSegments, outline, segmentsMap]
  );

  // Resolve initial chapter from initialSegmentIndex when outline arrives
  const initialJumpDoneRef = useRef(false);
  useEffect(() => {
    if (initialJumpDoneRef.current || outline.length === 0) return;
    if (typeof resolvedInitialSegmentIndex === 'number' && resolvedInitialSegmentIndex > 0) {
      const ch = chapterIndexForSegment(outline, resolvedInitialSegmentIndex);
      setCurrentChapterIndex(ch);
      initialJumpDoneRef.current = true;
    }
  }, [resolvedInitialSegmentIndex, outline]);

  // Group loaded segments by chapter
  const segmentsByChapter = useMemo(() => groupSegmentsByChapter(segmentsMap.values()), [segmentsMap]);
  const currentChapterOutline = outline[currentChapterIndex] || outline[0];
  const currentChapterSegments = useMemo(
    () => segmentsByChapter.get(currentChapterIndex) || [],
    [currentChapterIndex, segmentsByChapter]
  );

  const sampleText = useMemo(
    () => currentChapterSegments.slice(0, 3).map((s) => s.text).join(' ') || book.title,
    [book.title, currentChapterSegments]
  );
  const bookRtl = useMemo(() => isRtlBook(book.language, sampleText), [book.language, sampleText]);

  // Reader-chosen font wins; Arabic books fall back to an Arabic font only when
  // the reader's pick cannot render Arabic (saved choice is never overwritten).
  const effectiveFontCss = useMemo(() => {
    if (bookRtl && !isArabicReaderFont(fontFamilyId) && fontFamilyId !== 'custom') {
      return resolveFontCss('amiri_ar');
    }
    return resolveFontCss(fontFamilyId, savedPrefs.customFontFamily);
  }, [bookRtl, fontFamilyId, savedPrefs.customFontFamily]);

  // Compute measure width & paginate current chapter deterministically using readerCore.ts
  // 整页版式（2026-12-01 统一阅读器定版）：文字铺满整页，不收成中间窄栏；
  // 宽屏横置（≥1024）双栏展开像翻开的书。版心偏好 narrow 时仍尊重窄栏。
  const horizontalPad = marginMode === 'compact' ? 24 : marginMode === 'generous' ? 32 : 26;
  const isSpread = layoutMode === 'paged' && stageSize.width >= 1024;
  const spreadGap = 56;
  const fullLineWidth = Math.max(240, stageSize.width - horizontalPad * 2);
  const activeWidthMode = THEME_STYLES[themeKey].widthOverride || widthMode;
  const contentMaxWidth = activeWidthMode === 'narrow' ? Math.min(680, fullLineWidth) : fullLineWidth;
  const effectiveLineWidth = contentMaxWidth;
  const columnLineWidth = isSpread ? Math.max(200, (effectiveLineWidth - spreadGap) / 2) : effectiveLineWidth;
  const effectiveLineHeight = bookRtl ? Math.max(1.95, lineHeight) : lineHeight;

  // Reset auto-fit capacity factor whenever layout/font metrics change
  useEffect(() => {
    setPageCapacityFactor(0.985);
  }, [stageSize.width, stageSize.height, articleHeight, fontSize, effectiveLineHeight, isSpread, currentChapterIndex]);

  const chapterPages = useMemo<ReaderPage[]>(() => {
    if (currentChapterSegments.length === 0) return [];
    const blocks = segmentsToBlocks(currentChapterSegments, 820);
    const avgCharWidth = bookRtl ? fontSize * 0.56 : /[\u4E00-\u9FFF]/.test(sampleText) ? fontSize * 0.99 : fontSize * 0.53;
    const charsPerLine = Math.max(16, Math.floor(columnLineWidth / avgCharWidth));
    const paraGap = 16; // Matches Tailwind space-y-4 (16px)
    const usableHeight = articleHeight > 0 ? Math.max(260, articleHeight) : Math.max(260, stageSize.height - 168);
    const maxFigureImgHeight = Math.max(160, Math.min(420, Math.round(usableHeight * 0.64)));
    const measure = (block: ReaderBlock): number => {
      const fig = parseEpubFigureToken(block.text);
      if (fig) {
        const aspect =
          fig.width && fig.height && fig.width > 0 && fig.height > 0
            ? Math.min(1.6, Math.max(0.32, fig.height / fig.width))
            : 0.62;
        const imgH = Math.min(maxFigureImgHeight, Math.max(120, Math.round(columnLineWidth * aspect)));
        const captionH = fig.caption
          ? Math.max(1, Math.ceil(fig.caption.length / Math.max(16, Math.floor(columnLineWidth / 13)))) * 20 + 12
          : 0;
        return imgH + captionH + 22;
      }
      const lines = Math.max(1, Math.ceil((block.text.length || 1) / charsPerLine));
      return lines * fontSize * effectiveLineHeight;
    };
    // 双栏展开按 columnFill: auto 充满左栏底部再流向右栏，搭配溢出保护确保零裁切且底部不留空
    const pageHeight = (isSpread ? usableHeight * 2 : usableHeight) * pageCapacityFactor;
    const firstReserve = isSpread ? 72 : 48;
    return paginateBlocks(blocks, measure, pageHeight, paraGap, firstReserve);
  }, [articleHeight, bookRtl, columnLineWidth, currentChapterSegments, effectiveLineHeight, fontSize, isSpread, pageCapacityFactor, sampleText, stageSize.height]);

  const initialOffsetAppliedRef = useRef(false);
  useEffect(() => {
    if (initialOffsetAppliedRef.current || !initialLocator || chapterPages.length === 0) return;
    if (initialLocator.type !== 'segment') {
      initialOffsetAppliedRef.current = true;
      return;
    }
    const segmentIndex = initialLocator.segmentIndex;
    if (segmentIndex === undefined) return;
    const targetPage = chapterPages.findIndex((page) =>
      page.blocks.some((block) => {
        if (block.segIndex !== segmentIndex) return false;
        const start = block.segmentOffset || 0;
        return initialLocator.offset >= start && initialLocator.offset <= start + block.text.length;
      })
    );
    if (targetPage >= 0) {
      setCurrentPageInChapter(targetPage);
      initialOffsetAppliedRef.current = true;
    } else if (currentChapterSegments.length > 0 && currentChapterSegments.some((segment) => segment.index === segmentIndex)) {
      // The position is in this loaded chapter, but no split block exactly covers it.
      // Fall back to the first page containing the source segment; never jump to an unrelated chapter.
      const fallbackPage = chapterPages.findIndex((page) =>
        page.blocks.some((block) => block.segIndex === segmentIndex)
      );
      if (fallbackPage >= 0) {
        setCurrentPageInChapter(fallbackPage);
        initialOffsetAppliedRef.current = true;
      }
    }
  }, [chapterPages, currentChapterSegments, initialLocator, currentChapterIndex]);

  const safePageIndex = Math.min(Math.max(0, currentPageInChapter), Math.max(0, chapterPages.length - 1));
  const activePage = chapterPages[safePageIndex];

  // Resolve pending search-hit exact page jump after chapter switch or pagination update
  useEffect(() => {
    const pending = pendingSearchJumpRef.current;
    if (!pending || pending.chapterIndex !== currentChapterIndex) return;
    if (layoutMode === 'paged') {
      if (chapterPages.length === 0) return;
      const exactPage = chapterPages.findIndex((page) =>
        page.blocks.some((blk) => blk.segIndex === pending.segIndex)
      );
      pendingSearchJumpRef.current = null;
      if (exactPage >= 0) setCurrentPageInChapter(exactPage);
    } else {
      pendingSearchJumpRef.current = null;
      window.requestAnimationFrame(() => {
        const el = scrollRef.current?.querySelector(`[data-seg-index="${pending.segIndex}"]`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
  }, [chapterPages, currentChapterIndex, layoutMode]);

  // Interlinear Bilingual Reading target language & paragraph translation pipeline
  const bilingualTargetLang: 'zh' | 'en' | 'ar' = useMemo(() => {
    const isBookChinese = /[\u4E00-\u9FFF]/.test(sampleText) && !bookRtl;
    if (locale === 'zh') return isBookChinese ? 'en' : 'zh';
    if (locale === 'en') return !isBookChinese && !bookRtl ? 'zh' : 'en';
    return bookRtl ? 'zh' : 'ar';
  }, [bookRtl, locale, sampleText]);

  const getBilingualCacheKey = useCallback(
    (rawText: string) => {
      const normalized = stripFigureTokensForSpeech(rawText).replace(/\s+/g, ' ').trim();
      return `${book.id}:${bilingualTargetLang}:${hashBilingualText(normalized)}:${normalized.length}`;
    },
    [bilingualTargetLang, book.id]
  );

  const translateParagraphInterlinear = useCallback(
    async (rawText: string, signal: AbortSignal) => {
      const clean = stripFigureTokensForSpeech(rawText).replace(/\s+/g, ' ').trim();
      if (clean.length < 4) return;
      const key = getBilingualCacheKey(clean);
      if (bilingualMap[key] || bilingualInFlightRef.current.has(key)) return;
      const persisted = readBilingualCache()[key];
      if (persisted) {
        setBilingualMap((prev) => (prev[key] ? prev : { ...prev, [key]: persisted }));
        return;
      }
      bilingualInFlightRef.current.add(key);
      setBilingualLoadingKeys((prev) => new Set(prev).add(key));
      try {
        const finalTranslation = await fetchInterlinearTranslation({
          text: clean,
          bookTitle: book.title,
          targetLang: bilingualTargetLang,
          signal,
          onDelta: (partial) => {
            if (!signal.aborted && partial.trim()) {
              setBilingualMap((prev) => ({ ...prev, [key]: partial }));
            }
          },
        });
        if (!signal.aborted && finalTranslation) {
          writeBilingualCacheEntry(key, finalTranslation);
          setBilingualMap((prev) => ({ ...prev, [key]: finalTranslation }));
        }
      } finally {
        bilingualInFlightRef.current.delete(key);
        setBilingualLoadingKeys((prev) => {
          if (!prev.has(key)) return prev;
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    },
    [bilingualMap, bilingualTargetLang, book.title, getBilingualCacheKey]
  );

  useEffect(() => {
    if (!bilingualMode || loadingContent || (isPdfBook(book) && pdfMode === 'pdf')) return;
    const rawTexts =
      layoutMode === 'paged'
        ? (activePage?.blocks || []).map((b) => b.text)
        : currentChapterSegments.slice(0, 14).map((s) => s.text);
    const pendingTexts = rawTexts
      .map((t) => stripFigureTokensForSpeech(t).replace(/\s+/g, ' ').trim())
      .filter((t) => t.length >= 4 && !parseEpubFigureToken(t));
    if (pendingTexts.length === 0) return;

    const controller = new AbortController();
    let idx = 0;
    const worker = async () => {
      while (!controller.signal.aborted && idx < pendingTexts.length) {
        const nextText = pendingTexts[idx++];
        await translateParagraphInterlinear(nextText, controller.signal);
      }
    };
    void Promise.all([worker(), worker()]);
    return () => {
      controller.abort();
    };
  }, [activePage, bilingualMode, book, currentChapterSegments, layoutMode, loadingContent, pdfMode, translateParagraphInterlinear]);

  // Quietly prewarm vocabulary for each visible text page. The batched helper
  // skips cached terms, deduplicates concurrent requests and never blocks turns.
  const prefetchedVisiblePageKeysRef = useRef<Set<string>>(new Set());
  const activePageText = useMemo(
    () => (activePage?.blocks || []).map((block) => stripFigureTokensForSpeech(block.text)).filter(Boolean).join(' '),
    [activePage],
  );
  useEffect(() => {
    if (isPdfBook(book) || layoutMode !== 'paged' || loadingContent || !activePageText.trim()) return;
    const words = extractWordPrefetchCandidates(activePageText, 18);
    if (words.length === 0) return;
    const pageKey = `${book.id}:${currentChapterIndex}:${safePageIndex}:${locale}`;
    if (prefetchedVisiblePageKeysRef.current.has(pageKey)) return;
    prefetchedVisiblePageKeysRef.current.add(pageKey);

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void prefetchWordsBatch(words, {
        bookTitle: book.title,
        lang: locale,
        signal: controller.signal,
      });
    }, 120);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activePageText, book, book.id, book.title, currentChapterIndex, layoutMode, loadingContent, locale, safePageIndex]);

  const remainingChapterChars = useMemo(() => {
    if (layoutMode === 'paged' && chapterPages.length > 0) {
      let chars = 0;
      for (let i = safePageIndex; i < chapterPages.length; i += 1) {
        for (const blk of chapterPages[i].blocks) chars += blk.text.length;
      }
      return chars;
    }
    return currentChapterOutline?.charCount || currentChapterSegments.reduce((s, seg) => s + seg.text.length, 0);
  }, [chapterPages, currentChapterOutline?.charCount, currentChapterSegments, layoutMode, safePageIndex]);
  const remainingBookChars = useMemo(() => {
    let chars = remainingChapterChars;
    for (let i = currentChapterIndex + 1; i < outline.length; i += 1) {
      chars += outline[i].charCount || Math.max(1200, outline[i].segmentCount * 160);
    }
    return chars;
  }, [currentChapterIndex, outline, remainingChapterChars]);
  const remainingChapterMinutes = useMemo(
    () => estimateReadingMinutesFromChars(remainingChapterChars, book.language || (bookRtl ? 'ar' : undefined)),
    [book.language, bookRtl, remainingChapterChars]
  );
  const remainingBookMinutes = useMemo(
    () => estimateReadingMinutesFromChars(remainingBookChars, book.language || (bookRtl ? 'ar' : undefined)),
    [book.language, bookRtl, remainingBookChars]
  );
  const pushJumpHistory = useCallback(() => {
    const chTitle = currentChapterOutline?.title || book.title;
    setJumpHistory((prev) => {
      const top = prev[prev.length - 1];
      if (top && top.chapterIndex === currentChapterIndex && top.pageIndex === safePageIndex) return prev;
      return [
        ...prev.slice(-7),
        {
          chapterIndex: currentChapterIndex,
          pageIndex: safePageIndex,
          chapterTitle: chTitle,
          pageLabel: safePageIndex + 1,
        },
      ];
    });
  }, [book.title, currentChapterIndex, currentChapterOutline?.title, safePageIndex]);

  // Live DOM overflow guard: if CSS multi-column ever spills horizontally into a 3rd column or clips vertically, nudge capacity down slightly
  useLayoutEffect(() => {
    if (layoutMode !== 'paged' || loadingContent) return;
    const el = articleRef.current;
    if (!el || pageCapacityFactor <= 0.84) return;
    const horizOverflow = isSpread && el.scrollWidth > el.clientWidth + 4;
    const vertOverflow = !isSpread && el.scrollHeight > el.clientHeight + 6;
    if (horizOverflow || vertOverflow) {
      setPageCapacityFactor((f) => Math.max(0.84, Number((f - 0.03).toFixed(3))));
    }
  }, [activePage, isSpread, layoutMode, loadingContent, pageCapacityFactor]);

  // Auto-save reading progress
  const onSaveProgressRef = useRef(onSaveProgress);
  useEffect(() => {
    onSaveProgressRef.current = onSaveProgress;
  }, [onSaveProgress]);

  const lastSavedTextKeyRef = useRef<string>('');
  useEffect(() => {
    if (pdfMode === 'pdf' && isPdfBook(book)) return;
    if (!activePage || totalSegments <= 0) return;
    const segIdx = activePage.firstSegIndex;
    const pct = progressPercent(segIdx, totalSegments);
    const chId = currentChapterOutline?.id || `ch_${currentChapterIndex + 1}`;
    const chTitle = currentChapterOutline?.title || book.title;
    const saveKey = `${book.id}:${chId}:${segIdx}:${safePageIndex}`;
    if (lastSavedTextKeyRef.current === saveKey) return;
    const timer = window.setTimeout(() => {
      lastSavedTextKeyRef.current = saveKey;
      const firstBlock = activePage.blocks[0];
      const sourceSegment = segmentsMap.get(segIdx);
      const readerLocation = createReaderLocationRecord(book.id, readerFormat, {
        type: 'segment',
        chapterId: chId,
        segmentId: sourceSegment?.id,
        segmentIndex: segIdx,
        offset: firstBlock?.segmentOffset || 0,
        progression: pct / 100,
      });
      if (readerLocation) {
        activeReaderLocationRef.current = readerLocation.locator;
        if (activeReaderAdapterRef.current?.reportLocation) {
          activeReaderAdapterRef.current.reportLocation(readerLocation);
        } else {
          onSaveProgressRef.current(pct, chId, chTitle, {
            segmentIndex: segIdx,
            pageNumber: safePageIndex + 1,
            totalPages: chapterPages.length,
            readerLocation,
          });
        }
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [activePage, book.id, book.title, chapterPages.length, currentChapterIndex, currentChapterOutline, pdfMode, readerFormat, safePageIndex, segmentsMap, totalSegments]);

  const jumpToLastPageRef = useRef(false);
  const goToChapter = useCallback(
    async (chIdx: number, pageIdx = 0) => {
      const clamped = Math.min(Math.max(0, chIdx), Math.max(0, outline.length - 1));
      await ensureChapterLoaded(clamped);
      setCurrentChapterIndex(clamped);
      setCurrentPageInChapter(pageIdx);
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
    },
    [ensureChapterLoaded, outline.length]
  );

  useLayoutEffect(() => {
    if (!jumpToLastPageRef.current || chapterPages.length === 0) return;
    jumpToLastPageRef.current = false;
    setCurrentPageInChapter(chapterPages.length - 1);
  }, [chapterPages.length, currentChapterIndex]);

  // Prefetch the next chapter in the background so crossing a chapter boundary is instant
  useEffect(() => {
    if (outline.length === 0) return;
    const next = currentChapterIndex + 1;
    if (next >= outline.length) return;
    const t = window.setTimeout(() => {
      void ensureChapterLoaded(next);
    }, 800);
    return () => window.clearTimeout(t);
  }, [currentChapterIndex, ensureChapterLoaded, outline.length]);

  // Seamless Shamela full-book auto-continuation: silently fetch next pages before hitting the end
  const autoShamelaLastLenRef = useRef<number>(0);
  useEffect(() => {
    if (!isShamelaBook || !shamelaHasMore || loadingMoreShamela) return;
    if (outline.length === 0) return;
    if (currentChapterIndex < outline.length - 2) return;
    if (autoShamelaLastLenRef.current === outline.length) return;
    autoShamelaLastLenRef.current = outline.length;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/load-more-shamela`, {
            method: 'POST',
            credentials: 'include',
          });
          const data = await res.json().catch(() => null);
          if (res.ok && data?.success && data.book) {
            onBookUpdated?.(data.book as Book);
            setShamelaHasMore(Boolean(data.hasMore));
            const segRes = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/segments?start=0&limit=180`, {
              credentials: 'include',
            });
            const segData = await segRes.json().catch(() => null);
            if (segRes.ok && segData?.success) {
              if (Array.isArray(segData.outline)) setOutline(segData.outline);
              if (Array.isArray(segData.segments)) {
                setSegmentsMap((prev) => {
                  const next = new Map(prev);
                  (segData.segments as BookSegmentItem[]).forEach((s) => next.set(s.index, s));
                  return next;
                });
                setTotalSegments(Number(segData.totalSegments || segData.segments.length));
              }
            }
          }
        } catch {
          // manual button remains available as fallback
        }
      })();
    }, 900);
    return () => window.clearTimeout(timer);
  }, [book.id, currentChapterIndex, isShamelaBook, loadingMoreShamela, onBookUpdated, outline.length, shamelaHasMore]);

  // 3D Conical Paper-Curl snapshot helper (used by both tap & keyboard turns)
  const flipFromCurrentPage = useCallback(
    (dir: 'next' | 'prev', cornerRelY = 0.84) => {
      if (layoutMode !== 'paged') return;
      if (pageTransition === 'none') return;
      const article = articleRef.current || stageRef.current?.querySelector('article');
      const snapshotNode = article ? (article.cloneNode(true) as HTMLElement) : null;
      const ts = THEME_STYLES[themeKey];
      const snapshotCanvas = captureStageSnapshotCanvas(readerRootRef.current || stageRef.current, ts.bg, {
        readerChrome: readerChromeSnapshotRef.current,
      });
      triggerFlip({
        dir,
        mode: pageTransition === 'slide' ? 'cover' : 'curl',
        rtl: bookRtl,
        spread: isSpread,
        paper: ts.bg,
        paperBack: ts.surface,
        cornerRelY: Math.min(0.9, Math.max(0.1, cornerRelY)),
        snapshotCanvas,
        snapshotNode,
        snapshotMaxWidth: contentMaxWidth,
        snapshotPadX: horizontalPad,
        snapshotPadY: 14,
      });
    },
    [bookRtl, contentMaxWidth, horizontalPad, isSpread, layoutMode, pageTransition, themeKey, triggerFlip],
  );

  const turnNext = useCallback(
    (cornerRelY = 0.84) => {
      setChromeVisible(false);
      setShowAppearance(false);
      if (safePageIndex < chapterPages.length - 1) {
        flipFromCurrentPage('next', cornerRelY);
        setCurrentPageInChapter(safePageIndex + 1);
      } else if (currentChapterIndex < outline.length - 1) {
        flipFromCurrentPage('next', cornerRelY);
        jumpToLastPageRef.current = false;
        void goToChapter(currentChapterIndex + 1, 0);
      }
    },
    [chapterPages.length, currentChapterIndex, flipFromCurrentPage, goToChapter, outline.length, safePageIndex]
  );

  const turnPrev = useCallback(
    (cornerRelY = 0.84) => {
      setChromeVisible(false);
      setShowAppearance(false);
      if (safePageIndex > 0) {
        flipFromCurrentPage('prev', cornerRelY);
        setCurrentPageInChapter(safePageIndex - 1);
      } else if (currentChapterIndex > 0) {
        flipFromCurrentPage('prev', cornerRelY);
        jumpToLastPageRef.current = true;
        void goToChapter(currentChapterIndex - 1, 0);
      }
    },
    [currentChapterIndex, flipFromCurrentPage, goToChapter, safePageIndex]
  );

  // The adapter registry is the shared control/state boundary. Existing renderer
  // components remain intact, but their location events now flow through one contract.
  useEffect(() => {
    if (!readerAdapterDefinition || typeof document === 'undefined') return;
    const adapter = readerAdapterDefinition.create();
    activeReaderAdapterRef.current = adapter;
    const context = {
      publication: { book, format: readerFormat, rendererHint: readerRendererHint },
      container: document.body,
      initialLocation: initialReaderLocation || null,
      preferences: loadReaderPreferences(),
      onLocationChange: (record: BookReadingLocation) => {
        if (record.bookId !== book.id) return;
        activeReaderLocationRef.current = record.locator;
        const locator = record.locator;
        const detail: ReadingProgressDetail = { readerLocation: record };
        let chapterId = book.title;
        let chapterTitle = book.title;
        if (locator.type === 'segment') {
          chapterId = locator.chapterId || (locator.segmentId || 'reader-segment');
          chapterTitle = outline.find((chapter) => chapter.id === locator.chapterId)?.title || book.title;
          detail.segmentIndex = locator.segmentIndex;
          detail.scrollRatio = locator.scrollRatio;
        } else if (locator.type === 'epub-cfi') {
          chapterId = 'epub_cfi';
          detail.cfi = locator.cfi;
        } else {
          chapterId = `page_${locator.page}`;
          chapterTitle = `Page ${locator.page}`;
          detail.pageNumber = locator.page;
          detail.totalPages = locator.pageCount;
        }
        onSaveProgressRef.current(
          Math.min(100, Math.max(0, Math.round(locator.progression * 100))),
          chapterId,
          chapterTitle,
          detail,
        );
      },
      onError: (error: Error) => {
        console.error('[ONE Reading Engine]', error);
      },
    };
    void adapter.mount(context);
    return () => {
      if (activeReaderAdapterRef.current === adapter) activeReaderAdapterRef.current = null;
      void adapter.destroy();
    };
  }, [book.id, book.title, initialReaderLocation, outline, readerAdapterDefinition?.id, readerFormat, readerRendererHint]);

  useEffect(() => {
    const handleEngineCommand = (event: Event) => {
      const detail = (event as CustomEvent).detail as { adapterId?: string; type?: string; payload?: unknown } | undefined;
      if (!detail || detail.adapterId !== readerAdapterDefinition?.id) return;
      if (detail.type === 'next') {
        if (readerAdapterDefinition?.id === 'one.reader.pdfjs') {
          window.dispatchEvent(new CustomEvent('one-pdf-reader-command', { detail: { type: 'next' } }));
        } else if (readerAdapterDefinition?.id.startsWith('one.reader.epub.')) {
          window.dispatchEvent(new CustomEvent('one-epub-reader-command', { detail: { type: 'next' } }));
        } else turnNext();
      } else if (detail.type === 'previous') {
        if (readerAdapterDefinition?.id === 'one.reader.pdfjs') {
          window.dispatchEvent(new CustomEvent('one-pdf-reader-command', { detail: { type: 'previous' } }));
        } else if (readerAdapterDefinition?.id.startsWith('one.reader.epub.')) {
          window.dispatchEvent(new CustomEvent('one-epub-reader-command', { detail: { type: 'previous' } }));
        } else turnPrev();
      } else if (detail.type === 'setPreferences') {
        const preferences = detail.payload;
        window.dispatchEvent(new CustomEvent('one-reading-engine-preferences', { detail: preferences }));
        const next = preferences as Partial<ReaderPreferences> | undefined;
        if (!next) return;
        if (typeof next.fontSize === 'number') setFontSize(Math.min(34, Math.max(14, next.fontSize)));
        if (typeof next.lineHeight === 'number') setLineHeight(Math.min(2.4, Math.max(1.4, next.lineHeight)));
        if (next.fontFamily) setFontFamilyId(next.fontFamily);
        if (next.marginMode) setMarginMode(next.marginMode);
        if (next.widthMode) setWidthMode(next.widthMode);
        if (next.layoutMode) setLayoutMode(next.layoutMode === 'scroll' ? 'scroll' : 'paged');
        if (typeof next.brightness === 'number') setBrightness(Math.min(100, Math.max(45, next.brightness)));
        if (next.appleTheme || next.bgPreset) setThemeKey(mapPresetToTheme(next.bgPreset, next.appleTheme));
        saveReaderPreferences({ ...loadReaderPreferences(), ...next });
      } else if (detail.type === 'goTo') {
        const locator = detail.payload as BookReadingPosition;
        if (locator?.type === 'segment') {
          const index = outline.findIndex((chapter) => chapter.id === locator.chapterId);
          if (index >= 0) void goToChapter(index, 0);
        } else if (locator?.type === 'epub-cfi') {
          window.dispatchEvent(new CustomEvent('one-epub-reader-command', { detail: { type: 'goTo', locator } }));
        } else if (locator?.type === 'pdf-page') {
          window.dispatchEvent(new CustomEvent('one-pdf-reader-command', { detail: { type: 'goTo', locator } }));
        }
      }
    };
    document.body.addEventListener('one-reading-engine-command', handleEngineCommand);
    return () => document.body.removeEventListener('one-reading-engine-command', handleEngineCommand);
  }, [goToChapter, outline, readerAdapterDefinition?.id, turnNext, turnPrev]);

  // Keyboard shortcuts (Cmd+F search, Cmd+\ Zen Focus, RTL-mirrored arrows + Space / PageUp / PageDown)
  useEffect(() => {
    if (pdfMode === 'pdf' && isPdfBook(book)) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setZenMode(false);
        setShowAppearance(false);
        setDrawerTab('search');
        window.setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 30);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        setZenMode((prev) => {
          const next = !prev;
          if (next) {
            setChromeVisible(false);
            setDrawerTab(null);
            setShowAppearance(false);
            setActiveHighlightPopover(null);
            setZenHintVisible(true);
          }
          return next;
        });
        return;
      }
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur();
        return;
      }
      if (e.key === 'Escape') {
        if (aiOpen) setAiOpen(false);
        else if (activeHighlightPopover) setActiveHighlightPopover(null);
        else if (tappedWord) setTappedWord(null);
        else if (drawerTab) setDrawerTab(null);
        else if (showAppearance) setShowAppearance(false);
        else if (selectionState) setSelectionState(null);
        else if (zenMode) setZenMode(false);
        else if (chromeVisible) setChromeVisible(false);
      } else if (e.key === '/') {
        e.preventDefault();
        setZenMode(false);
        setDrawerTab('search');
        window.setTimeout(() => searchInputRef.current?.focus(), 30);
      } else if (layoutMode === 'paged' && e.key === 'ArrowRight') {
        if (bookRtl) turnPrev();
        else turnNext();
      } else if (layoutMode === 'paged' && e.key === 'ArrowLeft') {
        if (bookRtl) turnNext();
        else turnPrev();
      } else if (layoutMode === 'paged' && (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey))) {
        e.preventDefault();
        turnNext();
      } else if (layoutMode === 'paged' && (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey))) {
        e.preventDefault();
        turnPrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeHighlightPopover, aiOpen, book, bookRtl, chromeVisible, drawerTab, layoutMode, pdfMode, selectionState, showAppearance, tappedWord, turnNext, turnPrev, zenMode]);

  useEffect(() => {
    if (!zenMode) {
      setZenHintVisible(false);
      return;
    }
    const timer = window.setTimeout(() => setZenHintVisible(false), 2600);
    return () => window.clearTimeout(timer);
  }, [zenMode, zenHintVisible]);

  // Stop TTS on unmount
  useEffect(() => {
    return () => {
      ttsActiveRef.current = false;
      stopExpressiveSpeech();
    };
  }, []);

  const buildPageTtsChunks = useCallback(
    (blocks: Array<{ segIndex: number; text: string }>): Array<{ text: string; segIndex: number }> => {
      const result: Array<{ text: string; segIndex: number }> = [];
      for (const blk of blocks) {
        const clean = stripFigureTokensForSpeech(blk.text);
        if (!clean) continue;
        const maxLen = result.length === 0 ? 96 : 135;
        const parts = splitTextForExpressiveSpeech(clean, maxLen);
        for (const p of parts) {
          if (p.trim()) result.push({ text: p.trim(), segIndex: blk.segIndex });
        }
      }
      return result;
    },
    []
  );

  const getActiveTtsBlocks = useCallback((): Array<{ segIndex: number; text: string }> => {
    if (layoutMode === 'paged' && activePage) {
      return activePage.blocks.map((b) => ({ segIndex: b.segIndex, text: b.text }));
    }
    return currentChapterSegments.slice(0, 24).map((s) => ({ segIndex: s.index, text: s.text }));
  }, [activePage, currentChapterSegments, layoutMode]);

  const stopReadAloud = useCallback((closeBar = false) => {
    ttsActiveRef.current = false;
    ttsAutoContinueRef.current = false;
    stopExpressiveSpeech();
    setTtsLoading(false);
    setTtsPlaying(false);
    setTtsActiveSnippet('');
    setTtsActiveSegIndex(null);
    if (closeBar) {
      setTtsBarOpen(false);
      setTtsSleepMinutes(0);
      setTtsSleepRemainingSec(0);
    }
  }, []);

  const nextPagePrefetchRef = useRef<() => void>(() => {});
  const autoAdvancePageRef = useRef<() => boolean>(() => false);

  useEffect(() => {
    nextPagePrefetchRef.current = () => {
      if (layoutMode !== 'paged') return;
      const upcomingPage = chapterPages[safePageIndex + 1];
      if (!upcomingPage) return;
      const upcomingChunks = buildPageTtsChunks(
        upcomingPage.blocks.map((b) => ({ segIndex: b.segIndex, text: b.text }))
      );
      if (upcomingChunks[0]) {
        void prefetchExpressiveSpeech({
          text: upcomingChunks[0].text,
          lang: book.language || locale,
          module: 'library',
          emotion: 'storyteller',
        });
      }
    };
    autoAdvancePageRef.current = () => {
      if (layoutMode !== 'paged') return false;
      const hasNextPage = safePageIndex < chapterPages.length - 1;
      const hasNextChapter = currentChapterIndex < outline.length - 1;
      if (!hasNextPage && !hasNextChapter) return false;
      ttsAutoContinueRef.current = true;
      turnNext(0.84);
      return true;
    };
  }, [book.language, buildPageTtsChunks, chapterPages, currentChapterIndex, layoutMode, locale, outline.length, safePageIndex, turnNext]);

  const speakChunkAt = useCallback(
    (chunks: Array<{ text: string; segIndex: number }>, startIdx: number) => {
      if (!chunks.length || startIdx < 0 || startIdx >= chunks.length) {
        stopReadAloud(false);
        return;
      }
      primeExpressiveAudio();
      stopExpressiveSpeech();
      ttsChunksRef.current = chunks;
      setTtsTotalChunks(chunks.length);
      ttsActiveRef.current = true;
      setTtsLoading(true);
      setTtsPlaying(false);
      setTtsBarOpen(true);

      const runIdx = (idx: number) => {
        if (!ttsActiveRef.current) return;
        if (idx >= chunks.length) {
          if (autoAdvancePageRef.current()) {
            setTtsPlaying(false);
            setTtsLoading(true);
            return;
          }
          ttsActiveRef.current = false;
          ttsAutoContinueRef.current = false;
          setTtsLoading(false);
          setTtsPlaying(false);
          setTtsActiveSnippet('');
          setTtsActiveSegIndex(null);
          return;
        }
        const entry = chunks[idx];
        setTtsChunkIndex(idx);
        setTtsActiveSnippet(entry.text);
        setTtsActiveSegIndex(entry.segIndex);
        setTtsLoading(true);
        setTtsPlaying(false);
        void speakExpressively({
          text: entry.text,
          lang: book.language || locale,
          module: 'library',
          emotion: 'storyteller',
          rate: ttsRateRef.current,
          onStart: () => {
            if (!ttsActiveRef.current) return;
            setTtsLoading(false);
            setTtsPlaying(true);
            const nextChunk = chunks[idx + 1];
            if (nextChunk) {
              void prefetchExpressiveSpeech({
                text: nextChunk.text,
                lang: book.language || locale,
                module: 'library',
                emotion: 'storyteller',
              });
            }
            if (idx >= chunks.length - 2) {
              nextPagePrefetchRef.current();
            }
          },
          onEnd: () => {
            if (ttsActiveRef.current) {
              setTtsPlaying(false);
              runIdx(idx + 1);
            }
          },
          onError: () => {
            ttsActiveRef.current = false;
            ttsAutoContinueRef.current = false;
            setTtsLoading(false);
            setTtsPlaying(false);
            setTtsActiveSegIndex(null);
          },
        });
      };
      runIdx(startIdx);
    },
    [book.language, locale, stopReadAloud]
  );

  const prewarmKeyRef = useRef<string>('');
  useEffect(() => {
    if (ttsPlaying || ttsLoading || loadingContent) return;
    const blocks = getActiveTtsBlocks();
    const chunks = buildPageTtsChunks(blocks);
    const first = chunks[0]?.text;
    if (!first) return;
    const key = `${book.id}:${currentChapterIndex}:${safePageIndex}:${first.slice(0, 32)}`;
    if (prewarmKeyRef.current === key) return;
    const timer = window.setTimeout(() => {
      prewarmKeyRef.current = key;
      void prefetchExpressiveSpeech({
        text: first,
        lang: book.language || locale,
        module: 'library',
        emotion: 'storyteller',
      });
    }, 260);
    return () => window.clearTimeout(timer);
  }, [book.id, book.language, buildPageTtsChunks, currentChapterIndex, getActiveTtsBlocks, loadingContent, locale, safePageIndex, ttsLoading, ttsPlaying]);

  const lastAutoPageKeyRef = useRef<string>('');
  useEffect(() => {
    const pageKey = `${currentChapterIndex}:${safePageIndex}:${activePage?.blocks.length || 0}`;
    if (!ttsAutoContinueRef.current || !ttsActiveRef.current || loadingContent) {
      lastAutoPageKeyRef.current = pageKey;
      return;
    }
    if (pageKey === lastAutoPageKeyRef.current) return;
    const blocks = getActiveTtsBlocks();
    const chunks = buildPageTtsChunks(blocks);
    if (chunks.length === 0) {
      if (autoAdvancePageRef.current()) {
        lastAutoPageKeyRef.current = pageKey;
        return;
      }
      stopReadAloud(false);
      return;
    }
    lastAutoPageKeyRef.current = pageKey;
    ttsAutoContinueRef.current = false;
    const timer = window.setTimeout(() => {
      if (ttsActiveRef.current) {
        speakChunkAt(chunks, 0);
      }
    }, 240);
    return () => window.clearTimeout(timer);
  }, [activePage, buildPageTtsChunks, currentChapterIndex, getActiveTtsBlocks, loadingContent, safePageIndex, speakChunkAt, stopReadAloud]);

  const toggleReadAloud = useCallback(() => {
    if (ttsPlaying || ttsLoading) {
      stopReadAloud(false);
      return;
    }
    primeExpressiveAudio();
    const chunks = buildPageTtsChunks(getActiveTtsBlocks());
    if (chunks.length === 0) return;
    const samePageChunks =
      ttsChunksRef.current.length === chunks.length &&
      ttsChunksRef.current[0]?.text === chunks[0]?.text;
    const resumeIdx = samePageChunks && ttsChunkIndex < chunks.length ? ttsChunkIndex : 0;
    speakChunkAt(chunks, resumeIdx);
  }, [buildPageTtsChunks, getActiveTtsBlocks, speakChunkAt, stopReadAloud, ttsChunkIndex, ttsLoading, ttsPlaying]);

  const stepReadAloud = useCallback(
    (delta: number) => {
      const chunks = ttsChunksRef.current;
      if (!chunks.length) return;
      const nextIdx = Math.max(0, Math.min(chunks.length - 1, ttsChunkIndex + delta));
      speakChunkAt(chunks, nextIdx);
    },
    [speakChunkAt, ttsChunkIndex]
  );

  const cycleTtsRate = useCallback(() => {
    const idx = TTS_RATE_OPTIONS.findIndex((r) => Math.abs(r - ttsRate) < 0.05);
    const next = TTS_RATE_OPTIONS[(idx + 1) % TTS_RATE_OPTIONS.length];
    setTtsRate(next);
    ttsRateRef.current = next;
    if (ttsPlaying && ttsChunksRef.current.length > 0) {
      speakChunkAt(ttsChunksRef.current, ttsChunkIndex);
    }
  }, [speakChunkAt, ttsChunkIndex, ttsPlaying, ttsRate]);

  const cycleTtsSleepTimer = useCallback(() => {
    const idx = TTS_SLEEP_OPTIONS.indexOf(ttsSleepMinutes as (typeof TTS_SLEEP_OPTIONS)[number]);
    const nextMins = TTS_SLEEP_OPTIONS[(idx + 1) % TTS_SLEEP_OPTIONS.length];
    setTtsSleepMinutes(nextMins);
    setTtsSleepRemainingSec(nextMins * 60);
  }, [ttsSleepMinutes]);

  useEffect(() => {
    if (!ttsPlaying || ttsSleepRemainingSec <= 0) return;
    const timer = window.setInterval(() => {
      setTtsSleepRemainingSec((prev) => {
        if (prev <= 1) {
          stopReadAloud(false);
          setTtsSleepMinutes(0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [stopReadAloud, ttsPlaying, ttsSleepRemainingSec]);

  // Save annotation helper (Bookmark / Highlight / Note / AI Note)
  const persistAnnotation = useCallback(
    async (payload: {
      chapterId: string;
      selectedText: string;
      note: string;
      aiExplanation?: string;
      color?: BookAnnotation['color'];
      kind: 'highlight' | 'bookmark' | 'note';
      pageIndex?: number;
      readerLocation?: BookReadingPosition;
      quoteContext?: BookAnnotation['quoteContext'];
    }) => {
      const anchoredPayload = {
        ...payload,
        readerLocation: payload.readerLocation || activeReaderLocationRef.current || undefined,
        quoteContext: payload.quoteContext || createReaderQuoteContext(
          activePage?.blocks.map((block) => block.text).join('\n') || '',
          payload.selectedText
        ) || undefined,
      };
      const optimistic: BookAnnotation = {
        id: `ann_local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        bookId: book.id,
        chapterId: payload.chapterId,
        selectedText: payload.selectedText,
        note: payload.note,
        aiExplanation: payload.aiExplanation,
        color: payload.color,
        kind: payload.kind,
        pageIndex: payload.pageIndex,
        readerLocation: anchoredPayload.readerLocation,
        quoteContext: anchoredPayload.quoteContext,
        createdAt: new Date().toISOString(),
      };
      try {
        const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(anchoredPayload),
        });
        const data = await res.json().catch(() => null);
        const saved: BookAnnotation = res.ok && data?.annotation ? data.annotation : optimistic;
        saveLocalAnnotation(book.id, saved, book.ownerId || 'shared');
        setAnnotations((prev) => {
          const next = [saved, ...prev.filter((a) => a.id !== saved.id)];
          onAnnotationsChange?.(next);
          return next;
        });
      } catch {
        saveLocalAnnotation(book.id, optimistic, book.ownerId || 'shared');
        setAnnotations((prev) => {
          const next = [optimistic, ...prev];
          onAnnotationsChange?.(next);
          return next;
        });
      }
    },
    [activePage, book.id, onAnnotationsChange]
  );

  const removeAnnotation = useCallback(
    async (annId: string) => {
      deleteLocalAnnotation(book.id, annId, book.ownerId || 'shared');
      setAnnotations((prev) => {
        const next = prev.filter((a) => a.id !== annId);
        onAnnotationsChange?.(next);
        return next;
      });
      try {
        await fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations/${encodeURIComponent(annId)}`, {
          method: 'DELETE',
          credentials: 'include',
        });
      } catch {}
    },
    [book.id, book.ownerId, onAnnotationsChange]
  );

  const updateExistingAnnotation = useCallback(
    async (ann: BookAnnotation, patch: { color?: BookAnnotation['color']; note?: string }) => {
      const updated: BookAnnotation = {
        ...ann,
        ...(patch.color !== undefined ? { color: patch.color } : {}),
        ...(patch.note !== undefined ? { note: patch.note } : {}),
      };
      saveLocalAnnotation(book.id, updated, book.ownerId || 'shared');
      setAnnotations((prev) => {
        const next = prev.map((a) => (a.id === updated.id ? updated : a));
        onAnnotationsChange?.(next);
        return next;
      });
      try {
        await fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            id: updated.id,
            chapterId: updated.chapterId,
            selectedText: updated.selectedText,
            note: updated.note,
            aiExplanation: updated.aiExplanation,
            color: updated.color,
            kind: updated.kind,
            pageIndex: updated.pageIndex,
            readerLocation: updated.readerLocation,
            quoteContext: updated.quoteContext,
          }),
        });
      } catch {}
    },
    [book.id, book.ownerId, onAnnotationsChange]
  );

  const createFlashcardFromText = useCallback(
    (rawText: string, noteOrMeaning?: string) => {
      const cleaned = rawText.replace(/\s+/g, ' ').trim().slice(0, 140);
      if (!cleaned) return;
      const meaning = (noteOrMeaning || '').trim().slice(0, 420);
      oneCoreBus.emit('one:vocab:captured', {
        word: cleaned,
        meaning: meaning || undefined,
        sourceModule: 'library',
        sourceId: book.id,
      });
      oneToast(
        locale === 'en'
          ? `Flashcard created: ${cleaned.slice(0, 32)}`
          : locale === 'ar'
            ? `تمت إضافة بطاقة: ${cleaned.slice(0, 32)}`
            : `已制卡加入待复习：${cleaned.slice(0, 24)}`
      );
      const payload = buildLanguageCenterVocabPayload({
        word: cleaned,
        bookTitle: book.title,
        bookLanguage: containsArabic(cleaned) ? 'ar' : book.language,
        context: rawText.trim().slice(0, 360),
        definition: meaning || cleaned,
      });
      void fetch('/api/language-intel/vocabulary/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      }).catch(() => {});
    },
    [book.id, book.language, book.title, locale]
  );

  // Bookmark current location toggle
  const currentChapterId = currentChapterOutline?.id || `ch_${currentChapterIndex + 1}`;
  const currentBookmark = useMemo(
    () =>
      annotations.find(
        (a) =>
          a.kind === 'bookmark' &&
          a.chapterId === currentChapterId &&
          (a.pageIndex === undefined || a.pageIndex === safePageIndex)
      ),
    [annotations, currentChapterId, safePageIndex]
  );

  const toggleCurrentBookmark = () => {
    if (currentBookmark) {
      void removeAnnotation(currentBookmark.id);
      return;
    }
    const excerpt = activePage?.blocks[0]?.text.slice(0, 120) || currentChapterOutline?.title || book.title;
    void persistAnnotation({
      chapterId: currentChapterId,
      selectedText: excerpt,
      note: `${currentChapterOutline?.title || book.title} · P.${safePageIndex + 1}`,
      kind: 'bookmark',
      pageIndex: safePageIndex,
    });
  };

  // In-book full-text search results
  const searchResults = useMemo<BookSearchMatch[]>(() => {
    if (!searchQuery.trim()) return [];
    return searchBookSegments(segmentsMap.values(), searchQuery, 60);
  }, [searchQuery, segmentsMap]);

  // Share book + current reading position
  const handleSharePosition = () => {
    const pct = activePage && totalSegments > 0 ? progressPercent(activePage.firstSegIndex, totalSegments) : 0;
    const text = `《${book.title}》 — ${book.author} (${currentChapterOutline?.title || ''}, ${pct}%)`;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedPosition(true);
    setTimeout(() => setCopiedPosition(false), 1800);
  };

  // Selection handler inside reflowable prose
  const handleProseSelection = () => {
    const sel = window.getSelection?.()?.toString()?.trim();
    if (!sel || sel.length < 2) {
      setSelectionState(null);
      return;
    }
    setSelectionState({
      text: sel.slice(0, 2400),
      segIndex: activePage?.firstSegIndex ?? 0,
      chapterId: currentChapterId,
    });
  };

  // Save offline cache manually
  const handleSaveOfflineNow = async () => {
    const allSegs = Array.from(segmentsMap.values()).sort((a, b) => a.index - b.index);
    if (allSegs.length === 0) return;
    const ok = await saveOfflineBookCache(buildOfflineCachePayload(book, outline, allSegs));
    if (ok) setOfflineCached(true);
  };

  // Highlight lookup map for current chapter (all highlights + notes with selectedText)
  const chapterHighlights = useMemo(
    () =>
      annotations.filter(
        (a) => (a.kind === 'highlight' || (a.kind === 'note' && Boolean(a.selectedText))) && a.chapterId === currentChapterId
      ),
    [annotations, currentChapterId]
  );

  const renderProseWithHighlights = (rawText: string) => {
    const display = containsArabic(rawText) ? normalizeArabicProse(rawText) : rawText;
    const renderBidiSafe = (value: string, keyPrefix: string) =>
      splitBidiRuns(value).map((run, index) => (
        <bdi
          key={`${keyPrefix}-${index}`}
          dir={run.direction}
          className="one-bidi-isolate"
          style={{ unicodeBidi: 'isolate', marginInline: run.direction === 'rtl' ? '3px' : undefined, paddingInline: run.direction === 'rtl' ? '3px' : undefined }}
        >
          {run.text}
        </bdi>
      ));

    type SpanItem =
      | { kind: 'highlight'; start: number; end: number; annotation: BookAnnotation }
      | { kind: 'search'; start: number; end: number };

    const rawSpans: SpanItem[] = [];

    // 1. Collect ALL matching highlights in this paragraph (multi-highlight per paragraph!)
    for (const h of chapterHighlights) {
      const needle = (h.selectedText || '').trim();
      if (needle.length < 2) continue;
      const needleNorm = containsArabic(needle) ? normalizeArabicProse(needle) : needle;
      let searchPos = 0;
      while (searchPos < display.length) {
        const idx = display.indexOf(needleNorm, searchPos);
        if (idx < 0) break;
        rawSpans.push({ kind: 'highlight', start: idx, end: idx + needleNorm.length, annotation: h });
        searchPos = idx + needleNorm.length;
      }
    }

    // 2. Collect Arabic-diacritics-insensitive search query highlights when active
    if (activeSearchHighlight.trim().length > 0) {
      const searchRanges = findTextMatchRanges(display, activeSearchHighlight);
      for (const r of searchRanges) {
        rawSpans.push({ kind: 'search', start: r.start, end: r.end });
      }
    }

    if (rawSpans.length === 0) return renderBidiSafe(display, 'prose');

    // Sort by start offset; prefer search hits visually on exact ties, otherwise longer highlight spans first
    rawSpans.sort((a, b) => {
      if (a.start !== b.start) return a.start - b.start;
      if (a.kind !== b.kind) return a.kind === 'highlight' ? -1 : 1;
      return b.end - a.end;
    });

    // Resolve overlaps cleanly into non-overlapping ordered segments
    const resolved: SpanItem[] = [];
    let cursor = 0;
    for (const span of rawSpans) {
      if (span.start < cursor) continue;
      resolved.push(span);
      cursor = span.end;
    }

    const parts: React.ReactNode[] = [];
    let pos = 0;
    resolved.forEach((span, i) => {
      if (span.start > pos) {
        parts.push(
          <React.Fragment key={`t-${i}`}>
            {renderBidiSafe(display.slice(pos, span.start), `p-${i}`)}
          </React.Fragment>
        );
      }
      const slice = display.slice(span.start, span.end);
      if (span.kind === 'search') {
        parts.push(
          <mark
            key={`s-${i}`}
            style={{
              backgroundColor: 'rgba(155, 91, 46, 0.28)',
              color: 'inherit',
              borderRadius: '3px',
              padding: '0 2px',
              boxShadow: 'inset 0 -2px 0 rgba(155, 91, 46, 0.72)',
            }}
          >
            {renderBidiSafe(slice, `sh-${i}`)}
          </mark>
        );
      } else {
        const ann = span.annotation;
        const tint = HIGHLIGHT_TINTS[(ann.color as keyof typeof HIGHLIGHT_TINTS) || 'yellow'] || HIGHLIGHT_TINTS.yellow;
        parts.push(
          <mark
            key={`h-${ann.id}-${i}`}
            role="button"
            tabIndex={-1}
            title={ann.note || (locale === 'en' ? 'Click to edit highlight' : locale === 'ar' ? 'انقر لتعديل التظليل' : '点击编辑划线或制卡')}
            onClick={(e) => {
              e.stopPropagation();
              setTappedWord(null);
              setSelectionState(null);
              setActiveHighlightPopover({ annotation: ann, noteDraft: ann.note || '' });
            }}
            style={{
              backgroundColor: tint.bg,
              color: 'inherit',
              borderRadius: '3px',
              padding: '0 2px',
              cursor: 'pointer',
              borderBottom: ann.note ? `1.5px dotted ${tint.dot}` : undefined,
            }}
          >
            {renderBidiSafe(slice, `hl-${i}`)}
          </mark>
        );
      }
      pos = span.end;
    });
    if (pos < display.length) {
      parts.push(
        <React.Fragment key="t-end">
          {renderBidiSafe(display.slice(pos), 'p-end')}
        </React.Fragment>
      );
    }
    return <>{parts}</>;
  };

  const renderInterlinearTranslationBlock = (rawText: string) => {
    if (!bilingualMode) return null;
    const clean = stripFigureTokensForSpeech(rawText).replace(/\s+/g, ' ').trim();
    if (clean.length < 4 || parseEpubFigureToken(rawText)) return null;
    const key = getBilingualCacheKey(clean);
    const translated = bilingualMap[key];
    const isLoading = bilingualLoadingKeys.has(key);
    const targetIsRtl = bilingualTargetLang === 'ar';
    return (
      <div
        dir={targetIsRtl ? 'rtl' : 'ltr'}
        onClick={(e) => {
          e.stopPropagation();
          if (!translated && !isLoading) {
            const ctrl = new AbortController();
            void translateParagraphInterlinear(clean, ctrl.signal);
          }
        }}
        className="mt-2 mb-1 ps-3 py-1 border-s-2 text-[0.86em] leading-[1.72] transition-opacity"
        style={{
          borderColor: 'rgba(155, 91, 46, 0.36)',
          color: THEME_STYLES[themeKey].muted,
          fontFamily: targetIsRtl
            ? '"Amiri", "Noto Naskh Arabic", serif'
            : READER_UI_SANS_FONT,
        }}
      >
        {translated ? (
          <span>{translated}</span>
        ) : isLoading ? (
          <span className="inline-flex items-center gap-1.5 text-[12px] opacity-65">
            <Loader2 className="w-3 h-3 animate-spin" />
            {locale === 'en' ? 'Translating…' : locale === 'ar' ? 'جارٍ الترجمة…' : '译文生成中…'}
          </span>
        ) : (
          <span className="text-[12px] opacity-55 cursor-pointer hover:opacity-90">
            {locale === 'en' ? 'Tap to translate paragraph' : locale === 'ar' ? 'انقر لترجمة الفقرة' : '点击翻译本段'}
          </span>
        )}
      </div>
    );
  };

  // --- Branch 1: Authentic PDF Reader (respects original PDF layout) ---
  if (readerAdapterDefinition?.id === 'one.reader.pdfjs') {
    const hasRealTextFallback =
      (Array.isArray(book.chapters) && book.chapters.some((c) => (c.content || '').trim().length > 100)) ||
      outlineHasBodyText(outline);
    const bookmarkedPages = annotations
      .filter((a) => a.kind === 'bookmark' && typeof a.pageIndex === 'number')
      .map((a) => a.pageIndex!);

    return (
      <>
        {brightness < 100 && (
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-[260] transition-opacity duration-150"
            style={{ backgroundColor: `rgba(8, 6, 4, ${((100 - brightness) / 100 * 0.62).toFixed(3)})` }}
          />
        )}
        <PdfReader2
          book={book}
          pdfUrl={pdfSourceUrl}
          locale={locale}
          fontCss={effectiveFontCss}
          initialTheme={themeKey}
          initialPage={resolvedInitialPageNumber}
          hasTextFallback={hasRealTextFallback}
          onSwitchToTextView={() => setPdfMode('text')}
          onClose={onClose}
          bookmarkedPages={bookmarkedPages}
          onProgressChange={(page, total) => {
            const pct = Math.min(100, Math.max(1, Math.round((page / Math.max(1, total)) * 100)));
            const readerLocation = createReaderLocationRecord(book.id, 'pdf', {
              type: 'pdf-page',
              page,
              pageCount: total,
              progression: total > 1 ? (page - 1) / (total - 1) : 0,
            });
            if (readerLocation) {
              activeReaderLocationRef.current = readerLocation.locator;
              if (activeReaderAdapterRef.current?.reportLocation) activeReaderAdapterRef.current.reportLocation(readerLocation);
              else onSaveProgress(pct, `page_${page}`, `Page ${page}`, {
                pageNumber: page,
                totalPages: total,
                readerLocation,
              });
            }
          }}
          annotations={annotations}
          onSaveHighlight={(text, page) => {
            void persistAnnotation({
              chapterId: `page_${page}`,
              selectedText: text,
              note: '',
              kind: 'highlight',
              color: 'yellow',
              pageIndex: page,
            });
          }}
          onDeleteAnnotation={(annId) => {
            void removeAnnotation(annId);
          }}
          onTogglePageBookmark={(page, excerpt) => {
            const existing = annotations.find((a) => a.kind === 'bookmark' && a.pageIndex === page);
            if (existing) {
              void removeAnnotation(existing.id);
            } else {
              void persistAnnotation({
                chapterId: `page_${page}`,
                selectedText: excerpt,
                note: `PDF Page ${page}`,
                kind: 'bookmark',
                pageIndex: page,
              });
            }
          }}
          onOpenAiWithSelection={(text, page, opts) => {
            setAiPayload((prev) => ({
              text,
              chapterId: `page_${page}`,
              chapterTitle: `Page ${page}`,
              pageNumber: page,
              contextPassage: opts?.contextPassage,
              pageImageBase64: opts?.pageImageBase64,
              readerLocation: activeReaderLocationRef.current || {
                type: 'pdf-page',
                page,
                progression: book.pageCount && book.pageCount > 1 ? (page - 1) / (book.pageCount - 1) : 0,
              },
              autoAction: opts?.action,
              autoRunSeq: opts?.action ? prev.autoRunSeq + 1 : prev.autoRunSeq,
            }));
            setAiOpen(true);
          }}
        />
        <AiReadingAssistant
          open={aiOpen}
          book={book}
          chapterId={aiPayload.chapterId}
          chapterTitle={aiPayload.chapterTitle}
          pageNumber={aiPayload.pageNumber}
          readerLocation={aiPayload.readerLocation || activeReaderLocationRef.current || undefined}
          readerFormat="pdf"
          selectedText={aiPayload.text}
          contextPassage={aiPayload.contextPassage}
          pageImageBase64={aiPayload.pageImageBase64}
          autoAction={aiPayload.autoAction}
          autoRunSeq={aiPayload.autoRunSeq}
          locale={locale}
          dark={THEME_STYLES[themeKey].isDark}
          onClose={() => setAiOpen(false)}
          onSaveAsNote={async (p) => {
            await persistAnnotation({
              chapterId: aiPayload.chapterId,
              selectedText: p.selectedText,
              note: p.note,
              aiExplanation: p.aiExplanation,
              kind: 'note',
              pageIndex: aiPayload.pageNumber,
              readerLocation: aiPayload.readerLocation || activeReaderLocationRef.current || undefined,
            });
          }}
        />
      </>
    );
  }

  // --- Branch 2: Fixed-layout / Image-only EPUB Native Fallback ---
  // 2026-12-01：优先 foliate-js 渲染（分页/滚动、点词查词、读者字体），
  // 打开失败自动切回 epubjs 兜底（EpubNativeFallback 原样保留）。
  if (
    readerAdapterDefinition?.id === 'one.reader.epub.foliate' ||
    readerAdapterDefinition?.id === 'one.reader.epub.epubjs-fallback'
  ) {
    if (readerAdapterDefinition.id === 'one.reader.epub.foliate') {
      return (
        <FoliateReader
          book={book}
          epubUrl={epubSourceUrl}
          locale={locale}
          initialCfi={resolvedInitialEpubCfi}
          onClose={onClose}
          onCfiChange={(cfi, pct) => {
            const readerLocation = cfi ? createReaderLocationRecord(book.id, 'epub', {
              type: 'epub-cfi',
              cfi,
              progression: pct / 100,
            }) : null;
            if (readerLocation) {
              activeReaderLocationRef.current = readerLocation.locator;
              if (activeReaderAdapterRef.current?.reportLocation) activeReaderAdapterRef.current.reportLocation(readerLocation);
              else onSaveProgress(pct, 'epub_cfi', book.title, { cfi, readerLocation });
            }
          }}
          onFallback={() => setFoliateFailed(true)}
        />
      );
    }
    return (
      <EpubNativeFallback
        book={book}
        epubUrl={epubSourceUrl}
        locale={locale}
        initialCfi={initialEpubCfi}
        onClose={onClose}
        onCfiChange={(cfi, pct) => {
          const readerLocation = cfi ? createReaderLocationRecord(book.id, 'epub', {
              type: 'epub-cfi',
              cfi,
              progression: pct / 100,
            }) : null;
            if (readerLocation) {
              activeReaderLocationRef.current = readerLocation.locator;
              if (activeReaderAdapterRef.current?.reportLocation) activeReaderAdapterRef.current.reportLocation(readerLocation);
              else onSaveProgress(pct, 'epub_cfi', book.title, { cfi, readerLocation });
            }
        }}
      />
    );
  }

  // --- Branch 3: Unified Reflowable EPUB & Ebook Quiet Reader ---
  const tStyle = THEME_STYLES[themeKey];
  const currentPct =
    activePage && totalSegments > 0
      ? progressPercent(activePage.firstSegIndex, totalSegments)
      : outline.length > 0
        ? Math.round(((currentChapterIndex + 1) / outline.length) * 100)
        : 0;
  const remainingPagesInChapter = Math.max(0, chapterPages.length - 1 - safePageIndex);
  const readerChromeCaption =
    layoutMode === 'paged' && chapterPages.length > 0
      ? locale === 'en'
        ? `${safePageIndex + 1} / ${chapterPages.length} · ${remainingPagesInChapter} left · ~${remainingChapterMinutes} min`
        : locale === 'ar'
          ? `صفحة ${safePageIndex + 1} / ${chapterPages.length} · متبقي ${remainingPagesInChapter} · ~${remainingChapterMinutes} د`
          : `${safePageIndex + 1} / ${chapterPages.length} 页 · 本章还剩 ${remainingPagesInChapter} 页 · 约 ${remainingChapterMinutes} 分钟`
      : `${currentPct}%`;
  readerChromeSnapshotRef.current = {
    title: book.title,
    caption: readerChromeCaption,
    progress: currentPct,
    dark: tStyle.isDark,
    direction: locale === 'ar' ? 'rtl' : 'ltr',
  };
  const glassSurfaceBg = tStyle.isDark ? 'rgba(30,29,26,0.74)' : 'rgba(252,249,242,0.76)';
  const glassBorder = tStyle.isDark ? 'rgba(255,255,255,0.12)' : 'rgba(33,28,22,0.10)';
  const controlsActive = chromeVisible || drawerTab !== null || showAppearance;

  return (
    <div
      ref={readerRootRef}
      dir={uiRtl ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[200] w-full flex flex-col overflow-hidden select-none transition-colors duration-200"
      style={{ backgroundColor: tStyle.bg, color: tStyle.ink, fontFamily: READER_UI_SANS_FONT }}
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
        zenMode={zenMode}
        dark={tStyle.isDark}
        surfaceColor={tStyle.bg}
        progress={currentPct}
        caption={readerChromeCaption}
        curling={Boolean(flip)}
        pageIndex={safePageIndex}
        pageCount={layoutMode === 'paged' ? chapterPages.length : undefined}
        onSeek={layoutMode === 'paged' ? setCurrentPageInChapter : undefined}
        bookmarkActive={Boolean(currentBookmark)}
        onBack={onClose}
        onBookmark={toggleCurrentBookmark}
        locale={locale}
        topTrailingActions={
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setBilingualMode((v) => !v);
            }}
            aria-pressed={bilingualMode}
            title={locale === 'en' ? 'Toggle Interlinear Bilingual Reading' : locale === 'ar' ? 'تبديل القراءة ثنائية اللغة' : '开启/关闭双语对照阅读'}
            className={`one-reader-chrome__pill ${bilingualMode ? 'is-active' : ''}`}
          >
            <Languages size={14} strokeWidth={1.9} />
            <span>{locale === 'en' ? 'Bilingual' : locale === 'ar' ? 'ثنائي اللغة' : '双语'}</span>
          </button>
        }
        actions={[
          {
            id: 'bilingual',
            label: locale === 'en' ? 'Interlinear Bilingual' : locale === 'ar' ? 'القراءة ثنائية اللغة' : '双语对照阅读',
            description: locale === 'en' ? 'Inline translation below paragraphs (cached)' : locale === 'ar' ? 'ترجمة فورية تحت كل فقرة' : '段下实时对照译文 · 本地缓存秒开',
            icon: Languages,
            active: bilingualMode,
            onSelect: () => setBilingualMode((v) => !v),
          },
          {
            id: 'zen-focus',
            label: zenMode
              ? (locale === 'en' ? 'Exit Zen Focus' : locale === 'ar' ? 'إنهاء وضع التركيز' : '退出禅定专注')
              : (locale === 'en' ? 'Zen Focus Mode (⌘\\)' : locale === 'ar' ? 'وضع التركيز الكامل' : '禅定专注模式 (⌘\\)'),
            icon: zenMode ? Minimize2 : Maximize2,
            active: zenMode,
            onSelect: () => {
              setZenMode((v) => {
                const next = !v;
                if (next) {
                  setChromeVisible(false);
                  setDrawerTab(null);
                  setShowAppearance(false);
                  setZenHintVisible(true);
                }
                return next;
              });
            },
          },
          {
            id: 'contents',
            label: locale === 'en' ? 'Contents' : locale === 'ar' ? 'الفهرس' : '目录',
            icon: ListTree,
            onSelect: () => setDrawerTab('toc'),
          },
          {
            id: 'search',
            label: locale === 'en' ? 'Search in book (⌘F)' : locale === 'ar' ? 'البحث داخل الكتاب' : '全文搜索 (⌘F)',
            icon: Search,
            onSelect: () => {
              setDrawerTab('search');
              window.setTimeout(() => searchInputRef.current?.focus(), 30);
            },
          },
          {
            id: 'appearance',
            label: locale === 'en' ? 'Font & appearance' : locale === 'ar' ? 'الخط والمظهر' : '字体与主题设置',
            icon: Type,
            active: showAppearance,
            onSelect: () => setShowAppearance(true),
          },
          {
            id: 'read-aloud',
            label: ttsLoading
              ? (locale === 'en' ? 'Preparing audio…' : locale === 'ar' ? 'جارٍ تجهيز الصوت…' : '正在准备语音…')
              : (locale === 'en' ? 'Read aloud' : locale === 'ar' ? 'القراءة الصوتية' : '听书朗读'),
            icon: ttsLoading ? Loader2 : ttsPlaying ? Pause : Volume2,
            active: ttsLoading || ttsPlaying,
            onSelect: toggleReadAloud,
          },
          {
            id: 'notes',
            label: locale === 'en' ? 'Bookmarks & notes' : locale === 'ar' ? 'الإشارات والملاحظات' : '书签与笔记',
            icon: NotebookPen,
            onSelect: () => setDrawerTab('notes'),
          },
          {
            id: 'whole-book-essence',
            label: locale === 'en' ? 'Whole-Book Essence & PDF' : locale === 'ar' ? 'خلاصة الكتاب الشاملة PDF' : '整书精华 · 三语 PDF',
            description: locale === 'en' ? 'ZH / AR / EN executive PDF + exam notes' : locale === 'ar' ? 'ملخص شامل بالعربية / الصينية / الإنجليزية' : '中/阿(RTL)/英精华 PDF · 逐页必考点',
            icon: FileText,
            onSelect: () => setStudyStudioOpen(true),
          },
          {
            id: 'assistant',
            label: locale === 'en' ? 'ONE reading assistant' : locale === 'ar' ? 'مساعد القراءة ONE' : 'ONE AI 伴读',
            icon: BookOpen,
            onSelect: () => {
              const passage =
                selectionState?.text ||
                activePage?.blocks.map((b) => b.text).join('\n').slice(0, 1400) ||
                currentChapterSegments.slice(0, 3).map((seg) => seg.text).join('\n').slice(0, 1400);
              setAiPayload((prev) => ({
                text: passage,
                chapterId: currentChapterId,
                chapterTitle: currentChapterOutline?.title || book.title,
                pageNumber: safePageIndex + 1,
                contextPassage: passage,
                autoAction: 'explain',
                autoRunSeq: prev.autoRunSeq + 1,
              }));
              setAiOpen(true);
            },
          },
          {
            id: 'offline',
            label: offlineCached
              ? (locale === 'en' ? 'Offline copy ready' : locale === 'ar' ? 'متاح دون اتصال' : '已缓存离线版本')
              : (locale === 'en' ? 'Save for offline' : locale === 'ar' ? 'حفظ دون اتصال' : '保存离线版本'),
            icon: WifiOff,
            onSelect: () => void handleSaveOfflineNow(),
          },
          {
            id: 'share',
            label: locale === 'en' ? 'Copy reading position' : locale === 'ar' ? 'نسخ موضع القراءة' : '复制阅读位置',
            icon: Share2,
            onSelect: handleSharePosition,
          },
        ]}
      />
      {flip && <PaperFlipOverlay flip={flip} metricsRef={flipMetricsRef} onDone={flipDone} />}

      {/* Typography & Reading Mode Popover (anchored cleanly near bottom-right glass button) */}
      {showAppearance && (
        <div
          className={`fixed bottom-[calc(var(--one-reader-safe-bottom)_+_5.5rem)] ${uiRtl ? 'left-4 sm:left-6' : 'right-4 sm:right-6'} z-[130] w-80 max-w-[92vw] max-h-[75dvh] overflow-y-auto rounded-xl p-4  border  space-y-4`}
          style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
        >
          {/* Apple Books 6 Curated Themes */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-medium" style={{ color: tStyle.muted }}>
              <span>{locale === 'en' ? 'Themes' : locale === 'ar' ? 'السمات' : '阅读主题'}</span>
              <span className="opacity-75">{tStyle.label[locale] || tStyle.label.zh}</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {APPLE_READER_THEME_LIST.map((opt) => {
                const active = themeKey === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setThemeKey(opt.id)}
                    className={`flex flex-col items-center justify-center py-2.5 px-1.5 rounded-lg border transition-all ${
                      active ? 'ring-2 ring-[#9B5B2E] scale-[1.02]' : 'hover:opacity-90'
                    }`}
                    style={{
                      backgroundColor: opt.bg,
                      color: opt.ink,
                      borderColor: active ? '#9B5B2E' : 'rgba(128,120,110,0.22)',
                    }}
                  >
                    <span
                      className="text-[17px] leading-none mb-1"
                      style={{ fontWeight: opt.fontWeight, fontFamily: effectiveFontCss }}
                    >
                      Aa
                    </span>
                    <span className="text-[10.5px] opacity-80 tracking-tight">
                      {opt.label[locale] || opt.label.zh}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Apple Books In-Reader Brightness Slider */}
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px] font-medium" style={{ color: tStyle.muted }}>
              <span>{locale === 'en' ? 'Brightness' : locale === 'ar' ? 'السطوع' : '屏幕亮度'}</span>
              <span className="tabular-nums opacity-80">{brightness}%</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Sun className="w-3.5 h-3.5 opacity-45 shrink-0" />
              <ElasticSlider
                min={45}
                max={100}
                step={1}
                value={brightness}
                onChange={(e) => setBrightness(Number(e.target.value))}
                className="flex-1"
              />
              <Sun className="w-4.5 h-4.5 opacity-85 shrink-0" />
            </div>
          </div>

          {/* Apple Books 4 Page Transitions (Curl / Slide / None / Scroll) */}
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium block" style={{ color: tStyle.muted }}>
              {locale === 'en' ? 'Page Turning' : locale === 'ar' ? 'تقليب الصفحات' : '翻页动效'}
            </span>
            <div className="grid grid-cols-4 gap-1 rounded-xl p-1 border" style={{ borderColor: tStyle.border, backgroundColor: tStyle.isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)' }}>
              {(
                [
                  { id: 'curl' as const, zh: '卷页', en: 'Curl', ar: 'طي' },
                  { id: 'slide' as const, zh: '掀开', en: 'Cover', ar: 'كشف' },
                  { id: 'none' as const, zh: '无动效', en: 'None', ar: 'فوري' },
                  { id: 'scroll' as const, zh: '滚动', en: 'Scroll', ar: 'تمرير' },
                ]
              ).map((mode) => {
                const active = (layoutMode === 'scroll' ? 'scroll' : pageTransition) === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => {
                      setPageTransition(mode.id);
                      setLayoutMode(mode.id === 'scroll' ? 'scroll' : 'paged');
                    }}
                    className={`py-1.5 rounded-lg text-[11px] font-medium transition-colors ${
                      active ? 'bg-[#9B5B2E] text-white ' : 'opacity-75 hover:opacity-100'
                    }`}
                  >
                    {locale === 'en' ? mode.en : locale === 'ar' ? mode.ar : mode.zh}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Font Family — reader picks per language (4+ each), choice persists */}
          <div className="space-y-2.5">
            {(
              [
                { script: 'system' as const, title: locale === 'en' ? 'System' : locale === 'ar' ? 'النظام' : '系统字体' },
                { script: 'zh' as const, title: locale === 'en' ? 'Chinese' : locale === 'ar' ? 'الصينية' : '中文字体' },
                { script: 'ar' as const, title: locale === 'en' ? 'Arabic · العربية' : locale === 'ar' ? 'العربية' : '阿拉伯语字体 · العربية' },
                { script: 'en' as const, title: locale === 'en' ? 'English' : locale === 'ar' ? 'الإنجليزية' : '英文字体' },
              ]
            ).map((group) => (
              <div key={group.script}>
                <div className="mb-1 text-[11px] font-medium" style={{ color: tStyle.muted }}>
                  {group.title}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {READER_FONT_FAMILIES.filter((f) => f.script === group.script).map((f) => {
                    const active = fontFamilyId === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setFontFamilyId(f.id)}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[12px] ${
                          active ? 'border-[#9B5B2E] bg-[#9B5B2E]/15 text-[#9B5B2E] font-medium' : ''
                        }`}
                        style={active ? undefined : { borderColor: tStyle.border }}
                      >
                        <span className="truncate text-[11px]">{f.label}</span>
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
          </div>

          {/* Font Size */}
          <div className="flex items-center justify-between gap-3 text-[12.5px]">
            <span style={{ color: tStyle.muted }}>{locale === 'en' ? 'Size' : locale === 'ar' ? 'الحجم' : '字号'}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFontSize((s) => Math.max(14, s - 1))}
                className="w-8 h-8 rounded-lg border flex items-center justify-center text-[13px]"
                style={{ borderColor: tStyle.border }}
              >
                A-
              </button>
              <span className="w-9 text-center tabular-nums text-[12.5px]">{fontSize}</span>
              <button
                type="button"
                onClick={() => setFontSize((s) => Math.min(28, s + 1))}
                className="w-8 h-8 rounded-lg border flex items-center justify-center text-[14px]"
                style={{ borderColor: tStyle.border }}
              >
                A+
              </button>
            </div>
          </div>

          {/* Line Spacing */}
          <div className="flex items-center justify-between gap-3 text-[12.5px]">
            <span style={{ color: tStyle.muted }}>{locale === 'en' ? 'Spacing' : locale === 'ar' ? 'تباعد الأسطر' : '行距'}</span>
            {/* Interactions 36 · 10 Elastic Slider：行距弹性滑杆 */}
            <ElasticSlider
              min={1.5}
              max={2.3}
              step={0.05}
              value={lineHeight}
              onChange={(e) => setLineHeight(Number(e.target.value))}
              className="w-36"
            />
          </div>

          {/* Margins */}
          <div className="flex items-center justify-between gap-2 text-[12.5px]">
            <span style={{ color: tStyle.muted }}>{locale === 'en' ? 'Margins' : locale === 'ar' ? 'الهوامش' : '页边距'}</span>
            <div className="flex gap-1">
              {(['compact', 'standard', 'generous'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMarginMode(m)}
                  className={`px-2.5 py-1 rounded-md text-[11.5px] border ${
                    marginMode === m ? 'border-[#9B5B2E] bg-[#9B5B2E]/15 text-[#9B5B2E]' : ''
                  }`}
                  style={marginMode === m ? undefined : { borderColor: tStyle.border }}
                >
                  {m === 'compact'
                    ? locale === 'en' ? 'Narrow' : locale === 'ar' ? 'ضيق' : '窄'
                    : m === 'standard'
                      ? locale === 'en' ? 'Medium' : locale === 'ar' ? 'متوسط' : '适中'
                      : locale === 'en' ? 'Wide' : locale === 'ar' ? 'واسع' : '宽'}
                </button>
              ))}
            </div>
          </div>

          {/* 版心宽度（2026-12-01 统一阅读器：默认全宽铺满，可选窄栏） */}
          <div className="flex items-center justify-between gap-2 text-[12.5px]">
            <span style={{ color: tStyle.muted }}>{locale === 'en' ? 'Text width' : locale === 'ar' ? 'عرض النص' : '版心'}</span>
            <div className="flex gap-1">
              {(
                [
                  { id: 'narrow', zh: '窄', en: 'Narrow', ar: 'ضيق' },
                  { id: 'standard', zh: '标准', en: 'Standard', ar: 'قياسي' },
                  { id: 'wide', zh: '全宽', en: 'Full', ar: 'كامل' },
                ] as const
              ).map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setWidthMode(o.id)}
                  className={`px-2.5 py-1 rounded-md text-[11.5px] border ${
                    widthMode === o.id ? 'border-[#9B5B2E] bg-[#9B5B2E]/15 text-[#9B5B2E]' : ''
                  }`}
                  style={widthMode === o.id ? undefined : { borderColor: tStyle.border }}
                >
                  {locale === 'en' ? o.en : locale === 'ar' ? o.ar : o.zh}
                </button>
              ))}
            </div>
          </div>

          {/* TTS Speed + Offline Cache */}
          <div className="pt-2 border-t flex items-center justify-between gap-2 text-[12px]" style={{ borderColor: tStyle.border }}>
            <div className="flex items-center gap-1.5">
              <Play className="w-3.5 h-3.5 opacity-60" />
              {([0.8, 1.0, 1.25, 1.5] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setTtsRate(r)}
                  className={`px-1.5 py-0.5 rounded text-[11px] ${
                    ttsRate === r ? 'bg-[#9B5B2E] text-white' : 'opacity-65'
                  }`}
                >
                  {r}x
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void handleSaveOfflineNow()}
              className="inline-flex items-center gap-1 text-[11.5px] opacity-80 hover:opacity-100"
            >
              <WifiOff className="w-3.5 h-3.5" />
              {offlineCached
                ? locale === 'en' ? 'Offline Ready' : locale === 'ar' ? 'متاح محلياً' : '已离线缓存'
                : locale === 'en' ? 'Cache' : locale === 'ar' ? 'حفظ' : '缓存'}
            </button>
          </div>
        </div>
      )}

      {/* Main Reading Workspace (100% Full-Canvas Protagonist) */}
      <div className="relative flex-1 flex overflow-hidden">
        {/* Frosted Translucent Floating TOC / Bookmarks / Notes / Search Popover */}
        {drawerTab && (
          <aside
            className={`fixed top-[max(60px,calc(var(--one-safe-top)+52px))] bottom-[max(4rem,calc(var(--one-safe-bottom)+3rem))] ${
              uiRtl ? 'right-3.5 sm:right-6' : 'left-3.5 sm:left-6'
            } w-80 max-w-[88vw] rounded-xl border   flex flex-col z-[125] overflow-hidden`}
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
          >
            <div className="px-3.5 pt-3 pb-2.5 border-b flex items-center justify-between gap-2" style={{ borderColor: glassBorder }}>
              <div className="flex items-center gap-1 text-[12px]">
                {(
                  [
                    { id: 'toc', zh: '目录', en: 'Contents', ar: 'الفهرس' },
                    { id: 'bookmarks', zh: '书签', en: 'Bookmarks', ar: 'العلامات' },
                    { id: 'notes', zh: '笔记', en: 'Notes', ar: 'الملاحظات' },
                    { id: 'search', zh: '搜索', en: 'Search', ar: 'بحث' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDrawerTab(tab.id)}
                    className={`px-2.5 py-1.5 rounded-lg font-medium transition-colors ${
                      drawerTab === tab.id ? 'bg-[#9B5B2E]/15 text-[#9B5B2E]' : 'opacity-65 hover:opacity-100'
                    }`}
                  >
                    {tab[locale]}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setDrawerTab(null)}
                className="w-7 h-7 rounded-md flex items-center justify-center opacity-70 hover:opacity-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-1">
              {drawerTab === 'toc' &&
                outline.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    dir={bookRtl ? 'rtl' : 'ltr'}
                    onClick={() => {
                      if (ch.index !== currentChapterIndex) pushJumpHistory();
                      void goToChapter(ch.index, 0);
                      if (window.innerWidth < 1024) setDrawerTab(null);
                    }}
                    className={`w-full text-start px-3 py-2.5 rounded-lg text-[13px] transition-colors truncate ${
                      ch.index === currentChapterIndex ? 'bg-[#9B5B2E]/15 text-[#9B5B2E] font-medium' : 'hover:bg-black/5'
                    }`}
                  >
                    {ch.title}
                  </button>
                ))}

              {drawerTab === 'bookmarks' &&
                (annotations.filter((a) => a.kind === 'bookmark').length === 0 ? (
                  <p className="py-8 text-center text-[12.5px] opacity-60">
                    {locale === 'en' ? 'No bookmarks yet.' : locale === 'ar' ? 'لا توجد علامات مرجعية بعد.' : '还没有添加书签。'}
                  </p>
                ) : (
                  annotations
                    .filter((a) => a.kind === 'bookmark')
                    .map((bm) => (
                      <div
                        key={bm.id}
                        className="p-2.5 rounded-lg border flex items-start justify-between gap-2"
                        style={{ borderColor: tStyle.border }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            const idx = outline.findIndex((o) => o.id === bm.chapterId);
                            if (idx >= 0) { pushJumpHistory(); void goToChapter(idx, bm.pageIndex || 0); }
                          }}
                          className="text-start flex-1 min-w-0"
                        >
                          <div className="text-[12px] font-medium text-[#9B5B2E] truncate">{bm.note}</div>
                          <p className="text-[12px] opacity-75 line-clamp-2 mt-0.5">{bm.selectedText}</p>
                        </button>
                        <button
                          type="button"
                          onClick={() => void removeAnnotation(bm.id)}
                          className="p-1 opacity-50 hover:opacity-100"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                ))}

              {drawerTab === 'notes' &&
                (annotations.filter((a) => a.kind !== 'bookmark').length === 0 ? (
                  <p className="py-8 text-center text-[12.5px] opacity-60">
                    {locale === 'en'
                      ? 'Highlight text or save an AI explanation to create reading notes.'
                      : locale === 'ar'
                        ? 'ظلّل نصاً أو احفظ شرح المساعد لإنشاء ملاحظات القراءة.'
                        : '选中文字高亮、批注或保存 AI 解释后，会汇总在这里。'}
                  </p>
                ) : (
                  annotations
                    .filter((a) => a.kind !== 'bookmark')
                    .map((nt) => (
                      <div
                        key={nt.id}
                        className="p-3 rounded-xl border space-y-1.5"
                        style={{ borderColor: tStyle.border }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-[12px] italic opacity-75 line-clamp-2">“{nt.selectedText}”</p>
                          <button
                            type="button"
                            onClick={() => void removeAnnotation(nt.id)}
                            className="p-1 opacity-50 hover:opacity-100 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {nt.note && <p className="text-[12.5px] font-medium">{nt.note}</p>}
                        {nt.aiExplanation && (
                          <p className="text-[12px] opacity-80 whitespace-pre-wrap line-clamp-6 pt-1 border-t" style={{ borderColor: tStyle.border }}>
                            {nt.aiExplanation}
                          </p>
                        )}
                      </div>
                    ))
                ))}

              {drawerTab === 'search' && (
                <div className="space-y-3">
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={searchInputRef}
                      type="search"
                      autoFocus
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        if (!e.target.value.trim()) setActiveSearchHighlight('');
                      }}
                      placeholder={locale === 'en' ? 'Search in this book…' : locale === 'ar' ? 'ابحث داخل الكتاب…' : '全书正文搜索（支持阿语去标音）…'}
                      className="flex-1 px-3 py-2 rounded-lg text-[13px] bg-black/[0.05] dark:bg-white/[0.08] outline-none"
                    />
                    {activeSearchHighlight && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setActiveSearchHighlight('');
                        }}
                        title={locale === 'en' ? 'Clear highlight' : '清除高亮'}
                        className="px-2 py-2 rounded-lg text-[11.5px] opacity-70 hover:opacity-100"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {searchQuery.trim() && searchResults.length === 0 && (
                    <p className="py-6 text-center text-[12.5px] opacity-60">
                      {locale === 'en' ? 'No matches in loaded chapters.' : locale === 'ar' ? 'لا توجد نتائج مطابقة.' : '未找到匹配段落。'}
                    </p>
                  )}
                  <div className="space-y-1.5">
                    {searchResults.map((hit, idx) => (
                      <button
                        key={`${hit.segIndex}_${idx}`}
                        type="button"
                        dir={bookRtl ? 'rtl' : 'ltr'}
                        onClick={() => {
                          pushJumpHistory();
                          setActiveSearchHighlight(searchQuery.trim());
                          if (hit.chapterIndex === currentChapterIndex) {
                            if (layoutMode === 'paged') {
                              const exactPage = chapterPages.findIndex((p) =>
                                p.blocks.some((b) => b.segIndex === hit.segIndex)
                              );
                              setCurrentPageInChapter(exactPage >= 0 ? exactPage : 0);
                            } else {
                              window.requestAnimationFrame(() => {
                                const el = scrollRef.current?.querySelector(`[data-seg-index="${hit.segIndex}"]`);
                                el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                              });
                            }
                          } else {
                            pendingSearchJumpRef.current = { chapterIndex: hit.chapterIndex, segIndex: hit.segIndex };
                            void goToChapter(hit.chapterIndex, 0);
                          }
                          if (window.innerWidth < 1024) setDrawerTab(null);
                        }}
                        className="w-full text-start p-2.5 rounded-lg hover:bg-black/5 text-[12.5px]"
                      >
                        <div className="text-[11px] font-medium text-[#9B5B2E] truncate">{hit.chapterTitle}</div>
                        <p className="mt-0.5 opacity-80 line-clamp-3">{hit.snippet}</p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Quiet Reading Canvas */}
        <main
          ref={stageRef}
          onPointerDown={(e) => {
            if (layoutMode !== 'paged' || e.button !== 0) return;
            const rect = stageRef.current?.getBoundingClientRect();
            if (!rect) return;
            const relX = (e.clientX - rect.left) / rect.width;
            const canGoNext = safePageIndex < chapterPages.length - 1 || currentChapterIndex < outline.length - 1;
            const canGoPrev = safePageIndex > 0 || currentChapterIndex > 0;
            if (relX > 0.78) {
              const dir: 'next' | 'prev' = bookRtl ? 'prev' : 'next';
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
                prevChapter: currentChapterIndex,
                prevPage: safePageIndex,
                lastProgress: 0,
              };
            } else if (relX < 0.22) {
              const dir: 'next' | 'prev' = bookRtl ? 'next' : 'prev';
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
                prevChapter: currentChapterIndex,
                prevPage: safePageIndex,
                lastProgress: 0,
              };
            }
          }}
          onPointerMove={(e) => {
            const st = dragFlipRef.current;
            if (!st || e.pointerId !== st.pointerId || layoutMode !== 'paged') return;
            const rect = stageRef.current?.getBoundingClientRect();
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
            // The WebGL canvas and its texture both use the full-screen reader root as their viewport.
            const flipRect = readerRootRef.current?.getBoundingClientRect() || rect;
            const relY = Math.min(0.92, Math.max(0.08, (e.clientY - flipRect.top) / Math.max(1, flipRect.height)));
            if (!st.activated) {
              if (rawDist < 12 || rawDist < Math.abs(dy) * 1.1) return;
              const article = articleRef.current || stageRef.current?.querySelector('article');
              const snapshotNode = article ? (article.cloneNode(true) as HTMLElement) : null;
              const ts = THEME_STYLES[themeKey];
              const snapshotCanvas = captureStageSnapshotCanvas(readerRootRef.current || stageRef.current, ts.bg, {
                readerChrome: readerChromeSnapshotRef.current,
              });
              st.activated = true;
              suppressNextClickRef.current = true;
              setChromeVisible(false);
              setShowAppearance(false);
              setTappedWord(null);
              if (st.dir === 'next') {
                if (safePageIndex < chapterPages.length - 1) setCurrentPageInChapter(safePageIndex + 1);
                else if (currentChapterIndex < outline.length - 1) {
                  jumpToLastPageRef.current = false;
                  void goToChapter(currentChapterIndex + 1, 0);
                }
              } else {
                if (safePageIndex > 0) setCurrentPageInChapter(safePageIndex - 1);
                else if (currentChapterIndex > 0) {
                  jumpToLastPageRef.current = true;
                  void goToChapter(currentChapterIndex - 1, 0);
                }
              }
              beginInteractive(
                {
                  dir: st.dir,
                  mode: pageTransition === 'slide' ? 'cover' : 'curl',
                  rtl: bookRtl,
                  spread: isSpread,
                  paper: ts.bg,
                  paperBack: ts.surface,
                  cornerRelY: relY,
                  snapshotCanvas,
                  snapshotNode,
                  snapshotMaxWidth: contentMaxWidth,
                  snapshotPadX: horizontalPad,
                  snapshotPadY: 14,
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
            const rect = stageRef.current?.getBoundingClientRect();
            const dragSpan = Math.max(210, (rect?.width || 400) * 0.64);
            const forwardDir = (st.dir === 'next') !== bookRtl ? -1 : 1;
            const directionalSpeed = (st.vx * forwardDir * 1000) / dragSpan;
            const complete = st.lastProgress >= 0.22 || (directionalSpeed >= 0.28 && st.lastProgress >= 0.05);
            const flickVel = Math.max(0.4, Math.min(4.2, Math.abs(directionalSpeed)));
            settleInteractive(complete, (ok) => {
              if (!ok) {
                jumpToLastPageRef.current = false;
                if (st.prevChapter !== currentChapterIndex) {
                  void goToChapter(st.prevChapter, st.prevPage);
                } else {
                  setCurrentPageInChapter(st.prevPage);
                }
              }
            }, flickVel);
          }}
          onPointerCancel={() => {
            const st = dragFlipRef.current;
            if (!st) return;
            dragFlipRef.current = null;
            if (!st.activated) return;
            settleInteractive(false, () => {
              jumpToLastPageRef.current = false;
              if (st.prevChapter !== currentChapterIndex) {
                void goToChapter(st.prevChapter, st.prevPage);
              } else {
                setCurrentPageInChapter(st.prevPage);
              }
            });
          }}
          onTouchStart={(e) => {
            if (layoutMode === 'paged' && e.touches.length === 1) {
              touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
            }
          }}
          onTouchEnd={(e) => {
            if (dragFlipRef.current?.activated) {
              touchStartRef.current = null;
              return;
            }
            if (layoutMode === 'paged' && touchStartRef.current && e.changedTouches.length === 1) {
              const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
              const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
              touchStartRef.current = null;
              if (Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy) * 1.3) {
                if (dx < 0) {
                  if (bookRtl) turnPrev();
                  else turnNext();
                } else {
                  if (bookRtl) turnNext();
                  else turnPrev();
                }
              }
            }
          }}
          onMouseUp={handleProseSelection}
          onClick={(e) => {
            if (suppressNextClickRef.current) {
              suppressNextClickRef.current = false;
              return;
            }
            const sel = window.getSelection?.()?.toString()?.trim();
            if (sel) return;
            if (showAppearance) {
              setShowAppearance(false);
              return;
            }
            if (drawerTab) {
              setDrawerTab(null);
              return;
            }
            const rect = stageRef.current?.getBoundingClientRect();
            if (!rect) return;
            const relX = (e.clientX - rect.left) / rect.width;
            const rootRect = readerRootRef.current?.getBoundingClientRect() || rect;
            const relY = Math.min(0.92, Math.max(0.08, (e.clientY - rootRect.top) / Math.max(1, rootRect.height)));
            if (layoutMode === 'paged' && relX < 0.14) {
              setTappedWord(null);
              if (bookRtl) turnNext(relY);
              else turnPrev(relY);
              return;
            }
            if (layoutMode === 'paged' && relX > 0.86) {
              setTappedWord(null);
              if (bookRtl) turnPrev(relY);
              else turnNext(relY);
              return;
            }
            // Tap any word inside prose -> instant dictionary + translation + deep-dive card!
            const targetEl = e.target as HTMLElement | null;
            if (targetEl && targetEl.closest('article p')) {
              const hit = extractWordAtPoint(e.clientX, e.clientY);
              if (hit && hit.word) {
                setSelectionState(null);
                setTappedWord({
                  word: hit.word,
                  contextSentence: hit.contextSentence,
                  chapterId: currentChapterId,
                });
                return;
              }
            }
            if (tappedWord) {
              setTappedWord(null);
              return;
            }
            if (activeHighlightPopover) {
              setActiveHighlightPopover(null);
              return;
            }
            if (zenMode) {
              setZenHintVisible(true);
              return;
            }
            // Tap screen center -> smoothly toggle all floating liquid-glass reader controls
            setChromeVisible((v) => !v);
          }}
          className="one-reader-stage relative flex-1 overflow-hidden flex flex-col"
        >
          {loadingContent ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 opacity-65">
              <Loader2 className="w-6 h-6 animate-spin" />
              <span className="text-[13px]">
                {locale === 'en' ? 'Preparing pages…' : locale === 'ar' ? 'جارٍ تجهيز الصفحات…' : '正在排布书页…'}
              </span>
            </div>
          ) : layoutMode === 'paged' ? (
            <div
              className="relative flex-1 flex items-stretch justify-center pt-[max(4.25rem,calc(var(--one-reader-safe-top)_+_3.25rem))] pb-[max(3.75rem,calc(var(--one-reader-safe-bottom)_+_2.75rem))] overflow-hidden"
              style={{ paddingInline: horizontalPad }}
            >
              <article
                ref={articleRef}
                dir={bookRtl ? 'rtl' : 'ltr'}
                lang={book.language || undefined}
                className={`w-full h-full select-text ${isSpread ? 'overflow-hidden' : 'overflow-y-auto'}`}
                style={{
                  maxWidth: `${contentMaxWidth}px`,
                  fontFamily: effectiveFontCss,
                  fontSize: `${fontSize}px`,
                  fontWeight: tStyle.fontWeight,
                  lineHeight: effectiveLineHeight,
                  letterSpacing: bookRtl ? '0' : undefined,
                  unicodeBidi: 'plaintext',
                  transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease',
                  transform: 'translateX(0)',
                  ...(isSpread
                    ? { columnCount: 2, columnGap: `${spreadGap}px`, columnFill: 'auto' as const }
                    : {}),
                }}
              >
                {safePageIndex === 0 && currentChapterOutline && (
                  <h2
                    className="font-semibold mb-6 tracking-tight"
                    style={{
                      fontSize: `${Math.round(fontSize * 1.32)}px`,
                      lineHeight: 1.35,
                      ...(isSpread ? { columnSpan: 'all' as const } : {}),
                    }}
                  >
                    {currentChapterOutline.title}
                  </h2>
                )}
                <div className="space-y-4">
                  {(activePage?.blocks || []).map((blk, i) => {
                    const fig = parseEpubFigureToken(blk.text);
                    if (fig) {
                      const figMaxH = Math.max(160, Math.min(420, Math.round((articleHeight > 0 ? articleHeight : stageSize.height - 168) * 0.64)));
                      return (
                        <figure
                          key={`${blk.segIndex}_${i}`}
                          onPointerDown={(e) => e.stopPropagation()}
                          onPointerUp={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            setLightboxFigure(fig);
                          }}
                          className="my-2 flex flex-col items-center break-inside-avoid cursor-zoom-in group"
                        >
                          <img
                            src={fig.src}
                            alt={fig.alt || fig.caption || ''}
                            loading="eager"
                            decoding="async"
                            style={{ maxHeight: `${figMaxH}px`, borderColor: tStyle.border }}
                            className={`max-w-full w-auto object-contain rounded-lg border transition-transform duration-200 group-hover:scale-[1.01] ${
                              tStyle.isDark ? 'brightness-[0.90] contrast-[1.03]' : ''
                            }`}
                          />
                          {fig.caption && (
                            <figcaption
                              className="mt-2 max-w-[92%] text-center text-[12.5px] leading-relaxed"
                              style={{ color: tStyle.muted }}
                            >
                              {fig.caption}
                            </figcaption>
                          )}
                        </figure>
                      );
                    }
                    const spokenMatch =
                      (ttsPlaying || ttsLoading) &&
                      (ttsActiveSegIndex === blk.segIndex ||
                        (ttsActiveSnippet.length >= 6 &&
                          blk.text.includes(ttsActiveSnippet.slice(0, Math.min(24, ttsActiveSnippet.length)))));
                    return (
                      <div key={`${blk.segIndex}_${i}`} data-seg-index={blk.segIndex}>
                        <p
                          dir={createTypographyProfile({ text: blk.text, language: book.language, bookRtl, lineHeight: effectiveLineHeight }).direction}
                          lang={book.language || undefined}
                          style={(() => {
                            const profile = createTypographyProfile({ text: blk.text, language: book.language, bookRtl, lineHeight: effectiveLineHeight });
                            return {
                              textAlign: profile.textAlign,
                              textAlignLast: 'start' as const,
                              textJustify: profile.textJustify,
                              textIndent: profile.textIndent === 'none' ? 0 : profile.textIndent,
                              lineHeight: profile.lineHeight,
                              letterSpacing: profile.letterSpacing,
                              unicodeBidi: 'plaintext' as const,
                              ...(spokenMatch
                                ? {
                                    backgroundColor: tStyle.isDark ? 'rgba(214, 174, 118, 0.14)' : 'rgba(180, 128, 66, 0.10)',
                                    boxShadow: tStyle.isDark
                                      ? '0 0 24px rgba(214, 174, 118, 0.12), inset 2px 0 0 rgba(226, 186, 130, 0.55)'
                                      : '0 0 20px rgba(180, 128, 66, 0.09), inset 2px 0 0 rgba(155, 91, 46, 0.45)',
                                  }
                                : {}),
                            };
                          })()}
                          className={`text-pretty rounded-xl transition-all duration-500 ${
                            spokenMatch ? 'px-3 py-1.5 -mx-3' : ''
                          }`}
                        >
                          {renderProseWithHighlights(blk.text)}
                        </p>
                        {renderInterlinearTranslationBlock(blk.text)}
                      </div>
                    );
                  })}
                </div>
              </article>
            </div>
          ) : (
            <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 sm:px-10 pt-[max(4.25rem,calc(var(--one-reader-safe-top)_+_3.25rem))] pb-[max(4.5rem,calc(var(--one-reader-safe-bottom)_+_3rem))]">
              <article
                dir={bookRtl ? 'rtl' : 'ltr'}
                lang={book.language || undefined}
                className="mx-auto select-text pb-20"
                style={{
                  maxWidth: `${contentMaxWidth}px`,
                  fontFamily: effectiveFontCss,
                  fontSize: `${fontSize}px`,
                  fontWeight: tStyle.fontWeight,
                  lineHeight: effectiveLineHeight,
                  letterSpacing: bookRtl ? '0' : undefined,
                  unicodeBidi: 'plaintext',
                }}
              >
                {currentChapterOutline && (
                  <h2
                    className="font-semibold mb-7"
                    style={{ fontSize: `${Math.round(fontSize * 1.35)}px`, lineHeight: 1.35 }}
                  >
                    {currentChapterOutline.title}
                  </h2>
                )}
                <div className="space-y-4">
                  {currentChapterSegments.map((seg) => {
                    const fig = parseEpubFigureToken(seg.text);
                    if (fig) {
                      return (
                        <figure
                          key={seg.id}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            setLightboxFigure(fig);
                          }}
                          className="my-4 flex flex-col items-center cursor-zoom-in group"
                        >
                          <img
                            src={fig.src}
                            alt={fig.alt || fig.caption || ''}
                            loading="lazy"
                            decoding="async"
                            style={{ borderColor: tStyle.border }}
                            className={`max-w-full max-h-[68vh] w-auto object-contain rounded-lg border transition-transform duration-200 group-hover:scale-[1.01] ${
                              tStyle.isDark ? 'brightness-[0.90] contrast-[1.03]' : ''
                            }`}
                          />
                          {fig.caption && (
                            <figcaption
                              className="mt-2 max-w-[92%] text-center text-[12.5px] leading-relaxed"
                              style={{ color: tStyle.muted }}
                            >
                              {fig.caption}
                            </figcaption>
                          )}
                        </figure>
                      );
                    }
                    const spokenMatch = (ttsPlaying || ttsLoading) && ttsActiveSegIndex === seg.index;
                    return (
                      <div key={seg.id} data-seg-index={seg.index}>
                        <p
                          className={`text-pretty rounded-xl transition-all duration-500 ${spokenMatch ? 'px-3 py-1.5 -mx-3' : ''}`}
                          dir={createTypographyProfile({ text: seg.text, language: book.language, bookRtl, lineHeight: effectiveLineHeight }).direction}
                          lang={book.language || undefined}
                          style={(() => {
                            const profile = createTypographyProfile({ text: seg.text, language: book.language, bookRtl, lineHeight: effectiveLineHeight });
                            return {
                              textAlign: profile.textAlign,
                              textAlignLast: 'start' as const,
                              textJustify: profile.textJustify,
                              textIndent: profile.textIndent === 'none' ? 0 : profile.textIndent,
                              lineHeight: profile.lineHeight,
                              letterSpacing: profile.letterSpacing,
                              unicodeBidi: 'plaintext' as const,
                              ...(spokenMatch
                                ? {
                                    backgroundColor: tStyle.isDark ? 'rgba(214, 174, 118, 0.14)' : 'rgba(180, 128, 66, 0.10)',
                                    boxShadow: tStyle.isDark
                                      ? '0 0 24px rgba(214, 174, 118, 0.12), inset 2px 0 0 rgba(226, 186, 130, 0.55)'
                                      : '0 0 20px rgba(180, 128, 66, 0.09), inset 2px 0 0 rgba(155, 91, 46, 0.45)',
                                  }
                                : {}),
                            };
                          })()}
                        >
                          {renderProseWithHighlights(seg.text)}
                        </p>
                        {renderInterlinearTranslationBlock(seg.text)}
                      </div>
                    );
                  })}
                </div>
                <div className="mt-12 pt-6 border-t flex items-center justify-between text-[13px]" style={{ borderColor: tStyle.border }}>
                  <button
                    type="button"
                    disabled={currentChapterIndex <= 0}
                    onClick={() => void goToChapter(currentChapterIndex - 1, 0)}
                    className="px-4 py-2 rounded-lg border disabled:opacity-30"
                    style={{ borderColor: tStyle.border }}
                  >
                    {locale === 'en' ? 'Previous Chapter' : locale === 'ar' ? 'الفصل السابق' : '上一章'}
                  </button>
                  {currentChapterIndex >= outline.length - 1 && isShamelaBook && shamelaHasMore ? (
                    <button
                      type="button"
                      disabled={loadingMoreShamela}
                      onClick={() => void handleLoadMoreShamela()}
                      className="px-4 py-2 rounded-lg border font-medium disabled:opacity-50"
                      style={{ borderColor: tStyle.border }}
                    >
                      {loadingMoreShamela
                        ? (locale === 'ar' ? 'جارٍ التحميل…' : locale === 'en' ? 'Loading…' : '正在续载…')
                        : (locale === 'ar' ? 'تحميل الصفحات التالية' : locale === 'en' ? 'Load Next Pages' : '续载后续章节')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={currentChapterIndex >= outline.length - 1}
                      onClick={() => void goToChapter(currentChapterIndex + 1, 0)}
                      className="px-4 py-2 rounded-lg border disabled:opacity-30"
                      style={{ borderColor: tStyle.border }}
                    >
                      {locale === 'en' ? 'Next Chapter' : locale === 'ar' ? 'الفصل التالي' : '下一章'}
                    </button>
                  )}
                </div>
              </article>
            </div>
          )}

          {/* Contextual Selection Toolbar (Highlight / Note / ONE AI) */}
          {selectionState && (
            <div className="absolute bottom-[calc(var(--one-reader-safe-bottom)_+_4.5rem)] left-1/2 -translate-x-1/2 z-40 flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1E1D1B] text-[#FAF8F4]">
              {(['yellow', 'green', 'blue', 'pink'] as const).map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={`Highlight ${color}`}
                  onClick={() => {
                    void persistAnnotation({
                      chapterId: selectionState.chapterId,
                      selectedText: selectionState.text,
                      note: '',
                      color,
                      kind: 'highlight',
                      pageIndex: safePageIndex,
                    });
                    setSelectionState(null);
                  }}
                  className="w-6 h-6 rounded-full flex items-center justify-center hover:scale-110 transition-transform"
                >
                  <span className="w-4 h-4 rounded-full" style={{ backgroundColor: HIGHLIGHT_TINTS[color].dot }} />
                </button>
              ))}
              <div className="w-px h-4 bg-white/20 mx-1" />
              <button
                type="button"
                onClick={() => {
                  setNoteComposer({ text: selectionState.text, chapterId: selectionState.chapterId, draft: '' });
                  setSelectionState(null);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[12px] hover:bg-white/10"
              >
                <NotebookPen className="w-3.5 h-3.5" />
                {locale === 'en' ? 'Note' : locale === 'ar' ? 'ملاحظة' : '批注'}
              </button>
              <button
                type="button"
                onClick={() => {
                  createFlashcardFromText(selectionState.text);
                  setSelectionState(null);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[12px] hover:bg-white/10 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5 text-[#E5B883]" />
                {locale === 'en' ? 'Flashcard' : locale === 'ar' ? 'بطاقة' : '制卡'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAiPayload((prev) => ({
                    text: selectionState.text,
                    chapterId: selectionState.chapterId,
                    chapterTitle: currentChapterOutline?.title || book.title,
                    pageNumber: safePageIndex + 1,
                    contextPassage: selectionState.text,
                    autoAction: 'translate',
                    autoRunSeq: prev.autoRunSeq + 1,
                  }));
                  setAiOpen(true);
                  setSelectionState(null);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[12px] hover:bg-white/10"
              >
                <Languages className="w-3.5 h-3.5 text-[#E5B883]" />
                {locale === 'en' ? 'Translate' : locale === 'ar' ? 'ترجمة' : '翻译'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAiPayload((prev) => ({
                    text: selectionState.text,
                    chapterId: selectionState.chapterId,
                    chapterTitle: currentChapterOutline?.title || book.title,
                    pageNumber: safePageIndex + 1,
                    contextPassage: selectionState.text,
                    autoAction: 'explain',
                    autoRunSeq: prev.autoRunSeq + 1,
                  }));
                  setAiOpen(true);
                  setSelectionState(null);
                }}
                className="i2-pressable inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium bg-[#9B5B2E] text-white cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5" />
                {locale === 'en' ? 'Deep Explain' : locale === 'ar' ? 'شرح مفصّل' : '深度精讲'}
              </button>
              <button
                type="button"
                onClick={() => setSelectionState(null)}
                className="p-1 opacity-60 hover:opacity-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Instant Tap-Any-Word Card for Reflowable EPUB/TXT Books */}
          {tappedWord && (
            <InstantWordCard
              book={book}
              word={tappedWord.word}
              contextSentence={tappedWord.contextSentence}
              chapterId={tappedWord.chapterId}
              pageNumber={safePageIndex + 1}
              locale={locale}
              dark={tStyle.isDark}
              onClose={() => setTappedWord(null)}
              onDeepDive={(action, w, ctx) => {
                setAiPayload((prev) => ({
                  text: action === 'translate' ? ctx || w : w,
                  chapterId: tappedWord.chapterId,
                  chapterTitle: currentChapterOutline?.title || book.title,
                  pageNumber: safePageIndex + 1,
                  contextPassage: ctx,
                  autoAction: action,
                  autoRunSeq: prev.autoRunSeq + 1,
                }));
                setAiOpen(true);
                setTappedWord(null);
              }}
            />
          )}

        </main>
      </div>

      {/* Immersive Floating Read-Aloud Controller Bar (Play/Pause, Prev/Next, Speed, Sleep Timer) */}
      {ttsBarOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed bottom-[calc(var(--one-reader-safe-bottom)_+_5.75rem)] inset-x-0 z-40 flex justify-center px-3 pointer-events-none"
        >
          <div
            className="pointer-events-auto flex items-center gap-1.5 sm:gap-2 px-3 py-2 rounded-full border max-w-full"
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
          >
            <button
              type="button"
              onClick={() => stepReadAloud(-1)}
              disabled={ttsChunkIndex <= 0}
              aria-label={locale === 'en' ? 'Previous sentence' : '上一句'}
              className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-35"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={toggleReadAloud}
              aria-label={ttsLoading ? 'Preparing audio' : ttsPlaying ? 'Pause' : 'Play'}
              className="w-9 h-9 rounded-full flex items-center justify-center bg-[#9B5B2E] text-white active:scale-95 transition-transform"
            >
              {ttsLoading
                ? <Loader2 className="w-4 h-4 animate-spin" />
                : ttsPlaying
                  ? <Pause className="w-4 h-4" />
                  : <Play className="w-4 h-4 ms-0.5" />}
            </button>
            <button
              type="button"
              onClick={() => stepReadAloud(1)}
              disabled={ttsTotalChunks === 0 || ttsChunkIndex >= ttsTotalChunks - 1}
              aria-label={locale === 'en' ? 'Next sentence' : '下一句'}
              className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-35"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
            {ttsTotalChunks > 0 && (
              <span className="px-1.5 text-[11.5px] opacity-70 tabular-nums">
                {ttsChunkIndex + 1}/{ttsTotalChunks}
              </span>
            )}
            <button
              type="button"
              onClick={cycleTtsRate}
              title={locale === 'en' ? 'Playback speed' : '朗读倍速'}
              className="px-2.5 h-7 rounded-full text-[11.5px] font-medium tabular-nums border hover:bg-black/5 dark:hover:bg-white/10"
              style={{ borderColor: glassBorder }}
            >
              {ttsRate.toFixed(ttsRate % 1 === 0 ? 1 : 2).replace(/0$/, '')}x
            </button>
            <button
              type="button"
              onClick={cycleTtsSleepTimer}
              title={locale === 'en' ? 'Sleep timer' : '定时关闭'}
              className={`inline-flex items-center gap-1 px-2.5 h-7 rounded-full text-[11.5px] tabular-nums border hover:bg-black/5 dark:hover:bg-white/10 ${
                ttsSleepRemainingSec > 0 ? 'text-[#9B5B2E] font-medium' : 'opacity-80'
              }`}
              style={{ borderColor: glassBorder }}
            >
              <Clock className="w-3 h-3" />
              <span>
                {ttsSleepRemainingSec > 0
                  ? `${Math.floor(ttsSleepRemainingSec / 60)}:${String(ttsSleepRemainingSec % 60).padStart(2, '0')}`
                  : locale === 'en' ? 'Timer' : '定时'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => stopReadAloud(true)}
              aria-label="Close Read Aloud"
              className="w-7 h-7 rounded-full flex items-center justify-center opacity-65 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Inline Note Composer Sheet */}
      {noteComposer && (
        <div
          className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-black/40 p-3"
          onClick={() => setNoteComposer(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-lg p-4 border space-y-3"
            style={{ backgroundColor: tStyle.surface, borderColor: tStyle.border }}
          >
            <div className="flex items-center justify-between">
              <span className="text-[13.5px] font-medium inline-flex items-center gap-1.5">
                <Highlighter className="w-4 h-4 text-[#9B5B2E]" />
                {locale === 'en' ? 'Add Reading Note' : locale === 'ar' ? 'إضافة ملاحظة' : '添加阅读批注'}
              </span>
              <button type="button" onClick={() => setNoteComposer(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12px] italic opacity-75 line-clamp-3 rounded-lg border border-current/12 px-2.5 py-2 bg-black/[0.025] dark:bg-white/[0.04]">
              “{noteComposer.text}”
            </p>
            <textarea
              autoFocus
              rows={3}
              value={noteComposer.draft}
              onChange={(e) => setNoteComposer({ ...noteComposer, draft: e.target.value })}
              placeholder={locale === 'en' ? 'Write your thoughts…' : locale === 'ar' ? 'اكتب ملاحظتك هنا…' : '写下你的想法…'}
              className="w-full rounded-xl p-3 text-[13px] bg-black/[0.04] dark:bg-white/[0.06] outline-none resize-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNoteComposer(null)}
                className="px-3.5 py-1.5 rounded-lg text-[12.5px] opacity-75"
              >
                {locale === 'en' ? 'Cancel' : locale === 'ar' ? 'إلغاء' : '取消'}
              </button>
              <button
                type="button"
                onClick={() => {
                  void persistAnnotation({
                    chapterId: noteComposer.chapterId,
                    selectedText: noteComposer.text,
                    note: noteComposer.draft.trim(),
                    color: 'yellow',
                    kind: 'note',
                    pageIndex: safePageIndex,
                  });
                  setNoteComposer(null);
                }}
                className="px-4 py-1.5 rounded-lg text-[12.5px] font-medium bg-[#1E1D1B] text-white dark:bg-[#EAE6DF] dark:text-[#181715]"
              >
                {locale === 'en' ? 'Save Note' : locale === 'ar' ? 'حفظ' : '保存批注'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Zen Focus Mode subtle hover/tap exit hint */}
      {zenMode && (
        <div
          onMouseEnter={() => setZenHintVisible(true)}
          className="fixed top-[calc(var(--one-reader-safe-top)_+_12px)] right-4 z-[160] p-2"
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setZenMode(false);
            }}
            className={`inline-flex items-center gap-1.5 px-3 h-8 rounded-full border text-[11.5px] font-medium transition-all duration-200 cursor-pointer ${
              zenHintVisible ? 'opacity-90 translate-y-0' : 'opacity-0 hover:opacity-90 -translate-y-1'
            }`}
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder, color: tStyle.ink }}
          >
            <Minimize2 className="w-3.5 h-3.5 text-[#9B5B2E]" />
            <span>{locale === 'en' ? 'Exit Zen (⌘\\)' : locale === 'ar' ? 'خروج من التركيز' : '退出专注 (⌘\\)'}</span>
          </button>
        </div>
      )}

      {/* Interactive Highlight <mark> Popover (Color / Edit Note / Make FSRS Flashcard / Delete) */}
      {activeHighlightPopover && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed bottom-[calc(var(--one-reader-safe-bottom)_+_5rem)] left-1/2 -translate-x-1/2 z-[155] w-[calc(100%-24px)] max-w-[400px] rounded-xl border p-3.5 space-y-2.5 shadow-lg"
          style={{ backgroundColor: tStyle.surface, borderColor: tStyle.border, color: tStyle.ink }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {(['yellow', 'green', 'blue', 'pink'] as const).map((color) => {
                const isSelected = (activeHighlightPopover.annotation.color || 'yellow') === color;
                return (
                  <button
                    key={color}
                    type="button"
                    aria-label={`Change highlight to ${color}`}
                    onClick={() => {
                      const nextAnn = { ...activeHighlightPopover.annotation, color };
                      setActiveHighlightPopover({ ...activeHighlightPopover, annotation: nextAnn });
                      void updateExistingAnnotation(activeHighlightPopover.annotation, { color });
                    }}
                    className={`w-6 h-6 rounded-full flex items-center justify-center transition-transform cursor-pointer ${
                      isSelected ? 'ring-2 ring-[#9B5B2E] scale-110' : 'hover:scale-105'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full" style={{ backgroundColor: HIGHLIGHT_TINTS[color].dot }} />
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  createFlashcardFromText(
                    activeHighlightPopover.annotation.selectedText,
                    activeHighlightPopover.noteDraft || activeHighlightPopover.annotation.note
                  );
                  setActiveHighlightPopover(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 h-7 rounded-lg text-[11.5px] font-medium bg-[#9B5B2E] text-white hover:bg-[#864D26] cursor-pointer"
              >
                <Layers className="w-3 h-3" />
                {locale === 'en' ? 'Flashcard' : locale === 'ar' ? 'بطاقة' : '制卡'}
              </button>
              <button
                type="button"
                onClick={() => {
                  void removeAnnotation(activeHighlightPopover.annotation.id);
                  setActiveHighlightPopover(null);
                }}
                aria-label="Delete highlight"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[#A8382B] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setActiveHighlightPopover(null)}
                aria-label="Close"
                className="w-7 h-7 rounded-lg flex items-center justify-center opacity-65 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <p className="text-[12px] italic opacity-75 line-clamp-2">
            “{activeHighlightPopover.annotation.selectedText}”
          </p>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={activeHighlightPopover.noteDraft}
              onChange={(e) =>
                setActiveHighlightPopover({ ...activeHighlightPopover, noteDraft: e.target.value })
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  void updateExistingAnnotation(activeHighlightPopover.annotation, {
                    note: activeHighlightPopover.noteDraft.trim(),
                  });
                  setActiveHighlightPopover(null);
                }
              }}
              placeholder={locale === 'en' ? 'Add or edit note…' : locale === 'ar' ? 'أضف أو عدّل ملاحظة…' : '添加或编辑批注…'}
              className="flex-1 px-2.5 py-1.5 rounded-lg text-[12.5px] bg-black/[0.05] dark:bg-white/[0.08] outline-none"
            />
            <button
              type="button"
              onClick={() => {
                void updateExistingAnnotation(activeHighlightPopover.annotation, {
                  note: activeHighlightPopover.noteDraft.trim(),
                });
                oneToast(locale === 'en' ? 'Note saved' : locale === 'ar' ? 'تم حفظ الملاحظة' : '批注已保存');
                setActiveHighlightPopover(null);
              }}
              className="px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#1E1D1B] text-white dark:bg-[#EAE6DF] dark:text-[#181715] cursor-pointer"
            >
              {locale === 'en' ? 'Save' : locale === 'ar' ? 'حفظ' : '保存'}
            </button>
          </div>
        </div>
      )}

      {/* Apple Books Jump-Back Capsule ("← 返回第 X 页") — positioned cleanly above TTS bar when active */}
      {jumpHistory.length > 0 && !zenMode && !selectionState && !tappedWord && !activeHighlightPopover && (
        <div
          className={`fixed left-1/2 -translate-x-1/2 z-[115] transition-all duration-200 ${
            ttsBarOpen
              ? 'bottom-[calc(var(--one-reader-safe-bottom)_+_9.75rem)]'
              : 'bottom-[calc(var(--one-reader-safe-bottom)_+_5.25rem)]'
          } ${
            controlsActive ? 'opacity-100 translate-y-0' : 'opacity-80 hover:opacity-100 translate-y-0'
          }`}
        >
          <div
            className="inline-flex items-center gap-1.5 h-8 ps-3 pe-1.5 rounded-full border text-[12px]"
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
          >
            <button
              type="button"
              onClick={() => {
                const target = jumpHistory[jumpHistory.length - 1];
                if (!target) return;
                setJumpHistory((prev) => prev.slice(0, -1));
                void goToChapter(target.chapterIndex, target.pageIndex);
              }}
              className="inline-flex items-center gap-1.5 font-medium hover:opacity-80 transition-opacity max-w-[240px]"
            >
              <Undo2 className="w-3.5 h-3.5 text-[#9B5B2E] shrink-0" />
              <span className="truncate">
                {locale === 'en'
                  ? `Back to p.${jumpHistory[jumpHistory.length - 1].pageLabel}`
                  : locale === 'ar'
                    ? `العودة إلى صفحة ${jumpHistory[jumpHistory.length - 1].pageLabel}`
                    : `返回第 ${jumpHistory[jumpHistory.length - 1].pageLabel} 页`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setJumpHistory([])}
              aria-label="Dismiss jump back"
              className="w-5 h-5 rounded-full flex items-center justify-center opacity-55 hover:opacity-100"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {lightboxFigure && (
        <EpubFigureLightbox
          figure={lightboxFigure}
          locale={locale}
          onClose={() => setLightboxFigure(null)}
        />
      )}

      <WholeBookStudyStudioModal
        open={studyStudioOpen}
        book={book}
        units={outline.map((ch, idx) => ({
          unitIndex: idx + 1,
          unitLabel: ch.title ? `第 ${idx + 1} 章 · ${ch.title}` : `第 ${idx + 1} 章`,
          text: (segmentsByChapter.get(idx) || []).map((s) => s.text).join('\n'),
        }))}
        currentExcerpt={activePage?.blocks.map((b) => b.text).join('\n') || ''}
        dark={tStyle.isDark}
        onClose={() => setStudyStudioOpen(false)}
      />

      {/* ONE AI Reading Assistant (Hidden by default; contextual) */}
      <AiReadingAssistant
        open={aiOpen}
        book={book}
        chapterId={aiPayload.chapterId}
        chapterTitle={aiPayload.chapterTitle}
        pageNumber={aiPayload.pageNumber}
        readerLocation={aiPayload.readerLocation || activeReaderLocationRef.current || undefined}
        readerFormat={readerFormat}
        selectedText={aiPayload.text}
        contextPassage={aiPayload.contextPassage}
        pageImageBase64={aiPayload.pageImageBase64}
        autoAction={aiPayload.autoAction}
        autoRunSeq={aiPayload.autoRunSeq}
        locale={locale}
        dark={tStyle.isDark}
        onClose={() => setAiOpen(false)}
        onSaveAsNote={async (p) => {
          await persistAnnotation({
            chapterId: aiPayload.chapterId,
            selectedText: p.selectedText,
            note: p.note,
            aiExplanation: p.aiExplanation,
            kind: 'note',
            pageIndex: aiPayload.pageNumber,
            readerLocation: aiPayload.readerLocation || activeReaderLocationRef.current || undefined,
          });
        }}
      />
    </div>
  );
};
