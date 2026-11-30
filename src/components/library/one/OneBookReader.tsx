// ONE Book Reader — rebuilt 2026-11-29 (Apple Books standard).
//
// Segment-driven: book text comes from server segments (single source of
// truth). Pages are measured against real DOM typography, so text always
// fills the page like a real book. AI features run on the existing ONE AI
// infrastructure (ai-reading / deep-explain / reading-engine endpoints) and
// surface through one AI Reading Assistant entry + selection menu.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  List,
  Loader2,
  NotebookPen,
  Play,
  Send,
  Sparkles,
  Square,
  Trash2,
  Type,
  Volume2,
  X,
} from 'lucide-react';
import type { Book, BookAnnotation, BookChapterOutline, BookSegmentItem, Language } from '../../../types/index.ts';
import {
  prefetchExpressiveSpeech,
  speakExpressively,
  splitTextForExpressiveSpeech,
  stopExpressiveSpeech,
} from '../../../utils/expressiveSpeech.ts';
import { containsArabic, normalizeArabicProse } from '../../../utils/arabicTextNormalize.ts';
import { ReadingCompanion } from '../ReadingCompanion.tsx';
import type { CompanionEdition } from '../../ai/companionEditions.ts';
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

export interface ReadingProgressDetail {
  pageNumber?: number;
  totalPages?: number;
  scrollRatio?: number;
  segmentIndex?: number;
  keepalive?: boolean;
}

export interface OneBookReaderProps {
  book: Book;
  lang: Language;
  initialChapterIndex?: number;
  initialSegmentIndex?: number;
  initialScrollRatio?: number;
  initialPageNumber?: number;
  initialAnnotations?: BookAnnotation[];
  segmentOutline?: BookChapterOutline[];
  initialSegments?: BookSegmentItem[];
  totalSegments?: number;
  onLoadSegments?: (
    offset: number,
    limit: number
  ) => Promise<{ segments: BookSegmentItem[]; totalSegments: number; hasMore: boolean } | null>;
  onClose: () => void;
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
  companionEdition?: CompanionEdition;
  /** Round 1B：引用跳转请求（点 AI 回答的引用卡 → 跳回原文段）；nonce 变化触发 */
  citationJumpRequest?: { chapterId?: string; quote: string; nonce: number } | null;
}

type ReaderThemeId = 'paper' | 'sepia' | 'dark';
type ReaderMode = 'paged' | 'scroll';
type ReaderFontId = 'serif' | 'sans' | 'kai';

interface ReaderPrefs {
  theme: ReaderThemeId;
  mode: ReaderMode;
  font: ReaderFontId;
  fontSize: number;
  lineHeight: number;
  margin: number;
  readAloudRate: number;
}

const PREFS_KEY = 'one_book_reader_prefs_v1';
const DEFAULT_PREFS: ReaderPrefs = {
  theme: 'paper',
  mode: 'paged',
  font: 'serif',
  fontSize: 19,
  lineHeight: 1.85,
  margin: 28,
  readAloudRate: 1,
};

/** Font stacks per preference (Library 2.0). Arabic/RTL always keeps the
 *  Amiri stack regardless of this preference. */
const FONT_STACKS: Record<ReaderFontId, string> = {
  serif: '"Noto Serif SC", "Songti SC", "STSong", Georgia, serif',
  sans: '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  kai: '"Kaiti SC", "STKaiti", "KaiTi", "Noto Serif SC", serif',
};

const THEMES: Record<ReaderThemeId, { bg: string; pageBg: string; ink: string; muted: string; border: string; accent: string; isDark: boolean }> = {
  paper: { bg: '#EDE7DA', pageBg: '#FBF7EE', ink: '#2B2620', muted: '#8A7F6D', border: '#E3D9C6', accent: '#8A6D3B', isDark: false },
  sepia: { bg: '#E4D5B8', pageBg: '#F3E9D2', ink: '#433422', muted: '#97805F', border: '#DCC9A3', accent: '#8A6D3B', isDark: false },
  dark: { bg: '#100E0B', pageBg: '#1B1813', ink: '#E8E2D5', muted: '#9A9182', border: '#332E25', accent: '#C9A86A', isDark: true },
};

function loadPrefs(): ReaderPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const p = JSON.parse(raw);
    return {
      theme: p.theme in THEMES ? p.theme : DEFAULT_PREFS.theme,
      mode: p.mode === 'scroll' ? 'scroll' : 'paged',
      font: p.font === 'sans' || p.font === 'kai' ? p.font : 'serif',
      fontSize: typeof p.fontSize === 'number' ? Math.min(28, Math.max(15, p.fontSize)) : DEFAULT_PREFS.fontSize,
      lineHeight: typeof p.lineHeight === 'number' ? Math.min(2.4, Math.max(1.5, p.lineHeight)) : DEFAULT_PREFS.lineHeight,
      margin: typeof p.margin === 'number' ? Math.min(56, Math.max(16, p.margin)) : DEFAULT_PREFS.margin,
      readAloudRate: typeof p.readAloudRate === 'number' ? Math.min(1.75, Math.max(0.75, p.readAloudRate)) : 1,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

type AiActionKind = 'explain' | 'translate' | 'arabic' | 'ask' | 'summarize' | 'learn';

interface AiPanelState {
  open: boolean;
  loading: boolean;
  title: string;
  answer: string | null;
  error: string | null;
  selection: string;
}

const SEGMENT_WINDOW = 40;

export const OneBookReader: React.FC<OneBookReaderProps> = ({
  book,
  lang,
  initialChapterIndex = 0,
  initialSegmentIndex,
  initialPageNumber,
  initialAnnotations = [],
  segmentOutline,
  initialSegments,
  totalSegments: totalSegmentsProp,
  onLoadSegments,
  onClose,
  onSessionExitSummary,
  onSaveProgress,
  onAnnotationsChange,
  companionEdition,
  citationJumpRequest,
}) => {
  const isZh = lang === 'zh';
  const [prefs, setPrefs] = useState<ReaderPrefs>(loadPrefs);
  const theme = THEMES[prefs.theme];

  // ---- Segment store -------------------------------------------------------
  const localFallback = useMemo(() => {
    if (onLoadSegments && outlineHasBodyText(segmentOutline)) return null;
    if (onLoadSegments && (totalSegmentsProp || 0) > 0) return null;
    return buildLocalSegments(book);
  }, [book, onLoadSegments, segmentOutline, totalSegmentsProp]);

  const outline: BookChapterOutline[] = useMemo(() => {
    if (segmentOutline && segmentOutline.length > 0) return segmentOutline;
    if (localFallback) return localFallback.outline;
    return (book.chapters || []).map((ch, idx) => ({
      id: ch.id,
      title: ch.title,
      index: idx,
      charCount: (ch.content || '').length,
      segmentCount: 1,
      startSegmentIndex: idx,
    }));
  }, [segmentOutline, localFallback, book.chapters]);

  const totalSegments = localFallback
    ? localFallback.segments.length
    : totalSegmentsProp && totalSegmentsProp > 0
      ? totalSegmentsProp
      : outline.reduce((acc, o) => acc + Math.max(1, o.segmentCount), 0);

  const [segmentsByIndex, setSegmentsByIndex] = useState<Map<number, BookSegmentItem>>(() => {
    const map = new Map<number, BookSegmentItem>();
    const seed = localFallback ? localFallback.segments : initialSegments || [];
    for (const s of seed) map.set(s.index, s);
    return map;
  });
  const [loadingChapters, setLoadingChapters] = useState<Set<number>>(new Set());
  const [loadError, setLoadError] = useState<string | null>(null);
  const inFlightRef = useRef<Set<number>>(new Set());

  const ensureSegments = useCallback(
    async (startIndex: number, count: number) => {
      if (!onLoadSegments || localFallback) return;
      const aligned = Math.floor(Math.max(0, startIndex) / SEGMENT_WINDOW) * SEGMENT_WINDOW;
      const end = Math.min(totalSegments, aligned + Math.max(SEGMENT_WINDOW, count));
      let missing = false;
      setSegmentsByIndex((prev) => {
        for (let i = aligned; i < end; i++) {
          if (!prev.has(i)) {
            missing = true;
            break;
          }
        }
        return prev;
      });
      if (!missing || inFlightRef.current.has(aligned)) return;
      inFlightRef.current.add(aligned);
      try {
        const res = await onLoadSegments(aligned, Math.max(SEGMENT_WINDOW, count));
        if (res && Array.isArray(res.segments) && res.segments.length > 0) {
          setSegmentsByIndex((prev) => {
            const next = new Map(prev);
            for (const s of res.segments) next.set(s.index, s);
            return next;
          });
          setLoadError(null);
        } else if (res === null) {
          setLoadError(isZh ? '正文加载失败，请检查网络后重试。' : 'Failed to load text. Check your connection and retry.');
        }
      } catch {
        setLoadError(isZh ? '正文加载失败，请检查网络后重试。' : 'Failed to load text. Check your connection and retry.');
      } finally {
        inFlightRef.current.delete(aligned);
      }
    },
    [onLoadSegments, localFallback, totalSegments, isZh]
  );

  const ensureChapter = useCallback(
    async (chapterIdx: number) => {
      const entry = outline[chapterIdx];
      if (!entry || localFallback) return;
      setLoadingChapters((prev) => new Set(prev).add(chapterIdx));
      try {
        await ensureSegments(entry.startSegmentIndex, Math.max(SEGMENT_WINDOW, entry.segmentCount));
        const next = outline[chapterIdx + 1];
        if (next) void ensureSegments(next.startSegmentIndex, SEGMENT_WINDOW);
      } finally {
        setLoadingChapters((prev) => {
          const nextSet = new Set(prev);
          nextSet.delete(chapterIdx);
          return nextSet;
        });
      }
    },
    [outline, localFallback, ensureSegments]
  );

  const segmentsByChapter = useMemo(() => groupSegmentsByChapter(segmentsByIndex.values()), [segmentsByIndex]);

  const chapterLoaded = useCallback(
    (chapterIdx: number): boolean => {
      const entry = outline[chapterIdx];
      if (!entry) return false;
      const segs = segmentsByChapter.get(chapterIdx) || [];
      return segs.length >= Math.max(1, entry.segmentCount);
    },
    [outline, segmentsByChapter]
  );

  // ---- Position ------------------------------------------------------------
  const startChapter = useMemo(() => {
    if (typeof initialSegmentIndex === 'number' && initialSegmentIndex > 0) {
      return chapterIndexForSegment(outline, initialSegmentIndex);
    }
    return Math.max(0, Math.min(outline.length - 1, initialChapterIndex || 0));
  }, [initialSegmentIndex, initialChapterIndex, outline]);

  const [chapterIndex, setChapterIndex] = useState(startChapter);
  const [pageIndex, setPageIndex] = useState(0);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [tocOpen, setTocOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [annotations, setAnnotations] = useState<BookAnnotation[]>(initialAnnotations);
  const [selectedText, setSelectedText] = useState('');
  const [selectionChapterId, setSelectionChapterId] = useState<string>('');
  const [aiPanel, setAiPanel] = useState<AiPanelState>({ open: false, loading: false, title: '', answer: null, error: null, selection: '' });
  const [askInput, setAskInput] = useState('');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingBlockKey, setSpeakingBlockKey] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const speakRunRef = useRef(0);
  const sessionStartPageRef = useRef(1);
  const pagesReadRef = useRef(1);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const scrollSegRef = useRef<number>(initialSegmentIndex || 0);
  const [scrollChapters, setScrollChapters] = useState<number[]>([startChapter]);

  const activeOutline = outline[chapterIndex] || outline[0];
  const activeChapterId = activeOutline?.id || book.chapters?.[chapterIndex]?.id || '';
  const activeChapterTitle = activeOutline?.title || book.chapters?.[chapterIndex]?.title || book.title;

  const sampleText = useMemo(() => {
    const first = segmentsByIndex.get(outline[0]?.startSegmentIndex || 0);
    return first?.text || book.description || '';
  }, [segmentsByIndex, outline, book.description]);
  const rtl = isRtlBook(book.language, sampleText);

  useEffect(() => {
    void ensureChapter(chapterIndex);
  }, [chapterIndex, ensureChapter]);

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {}
  }, [prefs]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(t);
  }, [toast]);

  // ---- Pagination (DOM-measured) ------------------------------------------
  const pageAreaRef = useRef<HTMLDivElement | null>(null);
  const measurerRef = useRef<HTMLDivElement | null>(null);
  const [pageBox, setPageBox] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = pageAreaRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      // Subtract vertical padding: rect includes it, but paginated content
      // must fit inside the padding box or the last line clips.
      const cs = window.getComputedStyle(el);
      const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      setPageBox({ width: Math.floor(rect.width), height: Math.max(0, Math.floor(rect.height - padY)) });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const measureBlock = useCallback(
    (block: ReaderBlock): number => {
      const measurer = measurerRef.current;
      if (!measurer) return 60;
      const p = document.createElement('p');
      p.textContent = block.text;
      p.style.margin = '0';
      p.style.whiteSpace = 'pre-line';
      measurer.appendChild(p);
      const h = p.getBoundingClientRect().height;
      measurer.removeChild(p);
      return Math.max(1, h);
    },
    []
  );

  const chapterBlocks = useMemo(() => {
    const segs = segmentsByChapter.get(chapterIndex) || [];
    return segmentsToBlocks(segs);
  }, [segmentsByChapter, chapterIndex]);

  const pages: ReaderPage[] = useMemo(() => {
    if (prefs.mode !== 'paged' || pageBox.height <= 0 || pageBox.width <= 0) return [];
    const gap = Math.round(prefs.fontSize * 0.9);
    return paginateBlocks(chapterBlocks, measureBlock, pageBox.height, gap, 112);
  }, [chapterBlocks, prefs.mode, prefs.fontSize, pageBox, measureBlock]);

  const clampedPageIndex = Math.max(0, Math.min(pageIndex, Math.max(0, pages.length - 1)));
  const currentPage = pages[clampedPageIndex];

  // Page-turn direction for the paper-feel slide animation.
  const prevTurnRef = useRef<{ chapter: number; page: number }>({ chapter: chapterIndex, page: clampedPageIndex });
  const turnDirection = (() => {
    const prev = prevTurnRef.current;
    if (chapterIndex !== prev.chapter) return chapterIndex > prev.chapter ? 'next' : 'prev';
    if (clampedPageIndex !== prev.page) return clampedPageIndex > prev.page ? 'next' : 'prev';
    return 'next';
  })();
  useEffect(() => {
    prevTurnRef.current = { chapter: chapterIndex, page: clampedPageIndex };
  }, [chapterIndex, clampedPageIndex]);

  // Anchor page when chapter loads / typography changes: keep first segment stable.
  const anchorSegRef = useRef<number>(initialSegmentIndex || 0);
  useEffect(() => {
    if (currentPage) anchorSegRef.current = currentPage.firstSegIndex;
  }, [currentPage]);

  useEffect(() => {
    if (prefs.mode !== 'paged' || pages.length === 0) return;
    const anchor = anchorSegRef.current;
    const idx = pages.findIndex((p) => anchor >= p.firstSegIndex && anchor <= p.lastSegIndex);
    if (idx >= 0 && idx !== clampedPageIndex) setPageIndex(idx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages]);

  // Estimated global page numbers (for progress display only).
  const estimatedTotalPages = useMemo(() => {
    const totalChars = outline.reduce((acc, o) => acc + (o.charCount || 0), 0);
    const chapterChars = activeOutline?.charCount || 0;
    if (pages.length > 0 && chapterChars > 0 && totalChars > 0) {
      return Math.max(pages.length, Math.round((totalChars / chapterChars) * pages.length));
    }
    return Math.max(1, pages.length);
  }, [outline, activeOutline, pages.length]);

  const estimatedGlobalPage = useMemo(() => {
    const beforeChars = outline.slice(0, chapterIndex).reduce((acc, o) => acc + (o.charCount || 0), 0);
    const totalChars = outline.reduce((acc, o) => acc + (o.charCount || 0), 0) || 1;
    const chapterFraction = pages.length > 0 ? clampedPageIndex / pages.length : 0;
    const chapterChars = activeOutline?.charCount || 0;
    const ratio = (beforeChars + chapterFraction * chapterChars) / totalChars;
    return Math.max(1, Math.round(ratio * estimatedTotalPages));
  }, [outline, chapterIndex, pages.length, clampedPageIndex, activeOutline, estimatedTotalPages]);

  const currentSegIndex = prefs.mode === 'paged'
    ? currentPage?.firstSegIndex ?? activeOutline?.startSegmentIndex ?? 0
    : scrollSegRef.current;
  const percent = progressPercent(currentSegIndex, totalSegments);

  // ---- Progress saving ------------------------------------------------------
  const saveTimerRef = useRef<number>(0);
  const saveProgressNow = useCallback(
    (segIndex: number, pageNumber?: number) => {
      const pct = progressPercent(segIndex, totalSegments);
      onSaveProgress(pct, activeChapterId, activeChapterTitle, {
        segmentIndex: segIndex,
        pageNumber: pageNumber ?? estimatedGlobalPage,
        totalPages: estimatedTotalPages,
        scrollRatio: totalSegments > 0 ? segIndex / totalSegments : 0,
      });
    },
    [onSaveProgress, activeChapterId, activeChapterTitle, totalSegments, estimatedGlobalPage, estimatedTotalPages]
  );

  useEffect(() => {
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => saveProgressNow(currentSegIndex), 900);
    return () => window.clearTimeout(saveTimerRef.current);
  }, [currentSegIndex, saveProgressNow]);

  // ---- Navigation -----------------------------------------------------------
  const goToChapter = useCallback(
    (idx: number, toLastPage = false) => {
      const clamped = Math.max(0, Math.min(outline.length - 1, idx));
      setChapterIndex(clamped);
      setPageIndex(toLastPage ? Number.MAX_SAFE_INTEGER : 0);
      anchorSegRef.current = outline[clamped]?.startSegmentIndex || 0;
      pagesReadRef.current += 1;
    },
    [outline]
  );

  const nextPage = useCallback(() => {
    if (prefs.mode !== 'paged') return;
    if (clampedPageIndex < pages.length - 1) {
      setPageIndex(clampedPageIndex + 1);
      pagesReadRef.current += 1;
    } else if (chapterIndex < outline.length - 1) {
      goToChapter(chapterIndex + 1);
    }
  }, [prefs.mode, clampedPageIndex, pages.length, chapterIndex, outline.length, goToChapter]);

  const prevPage = useCallback(() => {
    if (prefs.mode !== 'paged') return;
    if (clampedPageIndex > 0) {
      setPageIndex(clampedPageIndex - 1);
      pagesReadRef.current += 1;
    } else if (chapterIndex > 0) {
      goToChapter(chapterIndex - 1, true);
    }
  }, [prefs.mode, clampedPageIndex, chapterIndex, goToChapter]);

  // ---- Round 1B：引用跳转（点 AI 回答引用卡 → 跳回原文段） -------------------
  // 先在已加载段里按引文找；找不到则加载引文所在章节，段到达后重试；
  // 章节全加载仍找不到时退到跳章节。分页模式靠 anchorSegRef 定位页，
  // 滚动模式靠 data-seg-index 元素 scrollIntoView。
  const citationJumpRef = useRef<{ nonce: number; stage: 'init' | 'loading' | 'done'; chapterIdx: number }>({
    nonce: 0,
    stage: 'done',
    chapterIdx: -1,
  });
  const pendingScrollSegRef = useRef<number | null>(null);

  const performCitationJump = useCallback(
    (segIndex: number) => {
      const ch = chapterIndexForSegment(outline, segIndex);
      if (prefs.mode === 'paged') {
        anchorSegRef.current = segIndex;
        setChapterIndex(ch);
        setPageIndex(0);
      } else {
        setScrollChapters((prev) => (prev.includes(ch) ? prev : [...prev, ch].sort((a, b) => a - b)));
        setChapterIndex(ch);
        pendingScrollSegRef.current = segIndex;
      }
      setToast(isZh ? '已跳到引用原文' : 'Jumped to the cited passage');
    },
    [outline, prefs.mode, isZh],
  );

  useEffect(() => {
    if (!citationJumpRequest) return;
    const state = citationJumpRef.current;
    if (state.nonce !== citationJumpRequest.nonce) {
      state.nonce = citationJumpRequest.nonce;
      state.stage = 'init';
      state.chapterIdx = -1;
    }
    if (state.stage === 'done') return;

    const needle = String(citationJumpRequest.quote || '').replace(/\s+/g, '').slice(0, 40);
    const findSeg = (from: number, to: number): number => {
      if (!needle) return -1;
      for (let i = from; i < to; i++) {
        const seg = segmentsByIndex.get(i);
        if (seg && seg.text.replace(/\s+/g, '').includes(needle)) return i;
      }
      return -1;
    };

    if (state.stage === 'init') {
      const found = findSeg(0, totalSegments);
      if (found >= 0) {
        performCitationJump(found);
        state.stage = 'done';
        return;
      }
      const entry = citationJumpRequest.chapterId
        ? outline.find((o) => o.id === citationJumpRequest.chapterId)
        : undefined;
      if (entry) {
        state.chapterIdx = entry.index;
        state.stage = 'loading';
        void ensureChapter(entry.index);
        return;
      }
      setToast(isZh ? '没找到引用位置' : 'Cited passage not found');
      state.stage = 'done';
      return;
    }

    // loading：等章节段到达后重试
    const entry = outline[state.chapterIdx];
    if (!entry) {
      state.stage = 'done';
      return;
    }
    const found = findSeg(entry.startSegmentIndex, entry.startSegmentIndex + Math.max(1, entry.segmentCount));
    if (found >= 0) {
      performCitationJump(found);
      state.stage = 'done';
      return;
    }
    if (chapterLoaded(entry.index)) {
      goToChapter(entry.index);
      setToast(isZh ? '已跳到引用所在章节' : 'Jumped to the cited chapter');
      state.stage = 'done';
    }
  }, [
    citationJumpRequest,
    segmentsByIndex,
    totalSegments,
    outline,
    ensureChapter,
    chapterLoaded,
    goToChapter,
    performCitationJump,
    isZh,
  ]);

  // 滚动模式：目标段渲染出来后滚到它（章节刚加入流时等几帧）
  useEffect(() => {
    if (prefs.mode !== 'scroll' || pendingScrollSegRef.current === null) return;
    const target = pendingScrollSegRef.current;
    let frames = 0;
    let raf = 0;
    const tryScroll = () => {
      const el = scrollRef.current?.querySelector<HTMLElement>(`[data-seg-index="${target}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        pendingScrollSegRef.current = null;
        return;
      }
      frames += 1;
      if (frames < 30) raf = window.requestAnimationFrame(tryScroll);
      else pendingScrollSegRef.current = null;
    };
    raf = window.requestAnimationFrame(tryScroll);
    return () => window.cancelAnimationFrame(raf);
  }, [prefs.mode, segmentsByIndex, scrollChapters]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (aiPanel.open || tocOpen) return;
      if (e.key === 'ArrowRight') (rtl ? prevPage : nextPage)();
      else if (e.key === 'ArrowLeft') (rtl ? nextPage : prevPage)();
      else if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextPage, prevPage, rtl, aiPanel.open, tocOpen]);

  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || prefs.mode !== 'paged') return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.6) {
      const forward = rtl ? dx > 0 : dx < 0;
      if (forward) nextPage();
      else prevPage();
    }
  };

  const onPageTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (prefs.mode !== 'paged') {
      setChromeVisible((v) => !v);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const ratio = x / Math.max(1, rect.width);
    if (ratio < 0.28) (rtl ? nextPage : prevPage)();
    else if (ratio > 0.72) (rtl ? prevPage : nextPage)();
    else setChromeVisible((v) => !v);
  };

  // ---- Scroll mode ----------------------------------------------------------
  useEffect(() => {
    if (prefs.mode !== 'scroll') return;
    setScrollChapters((prev) => (prev.includes(chapterIndex) ? prev : [...prev, chapterIndex].sort((a, b) => a - b)));
    void ensureChapter(chapterIndex);
  }, [prefs.mode, chapterIndex, ensureChapter]);

  const onScrollFlow = () => {
    const el = scrollRef.current;
    if (!el) return;
    // Track topmost visible segment.
    const segEls = el.querySelectorAll<HTMLElement>('[data-seg-index]');
    const top = el.getBoundingClientRect().top + 80;
    let current = scrollSegRef.current;
    segEls.forEach((node) => {
      const r = node.getBoundingClientRect();
      if (r.top <= top && r.bottom >= top) {
        current = Number(node.dataset.segIndex || current);
      }
    });
    if (current !== scrollSegRef.current) {
      scrollSegRef.current = current;
      const ch = chapterIndexForSegment(outline, current);
      if (ch !== chapterIndex) setChapterIndex(ch);
    }
    // Load next chapter near bottom.
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 1200) {
      const last = Math.max(...scrollChapters);
      if (last < outline.length - 1) {
        setScrollChapters((prev) => [...prev, last + 1]);
        void ensureChapter(last + 1);
      }
    }
  };

  // ---- Selection ------------------------------------------------------------
  const captureSelection = () => {
    const sel = window.getSelection()?.toString().trim() || '';
    if (sel.length >= 2) {
      setSelectedText(sel.slice(0, 1200));
      setSelectionChapterId(activeChapterId);
    }
  };

  // ---- AI -------------------------------------------------------------------
  const runAi = useCallback(
    async (kind: AiActionKind, opts?: { question?: string; selection?: string }) => {
      const selection = (opts?.selection ?? selectedText).trim();
      const titles: Record<AiActionKind, string> = {
        explain: isZh ? 'AI 讲解' : 'AI Explain',
        translate: isZh ? '翻译' : 'Translate',
        arabic: isZh ? '阿拉伯语分析' : 'Arabic Analysis',
        ask: isZh ? '问 ONE' : 'Ask ONE',
        summarize: isZh ? '摘要' : 'Summary',
        learn: isZh ? '学习问题' : 'Study Questions',
      };
      setAiPanel({ open: true, loading: true, title: titles[kind], answer: null, error: null, selection });
      const post = async (url: string, body: unknown) => {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => null);
        return { ok: res.ok, data };
      };
      try {
        if (kind === 'explain') {
          const r = await post(`/api/library/books/${encodeURIComponent(book.id)}/ai-reading`, {
            chapterId: selectionChapterId || activeChapterId,
            selectedText: selection,
            mode: 'explain',
          });
          if (r.ok && r.data?.success && r.data.answer) {
            setAiPanel((s) => ({ ...s, loading: false, answer: String(r.data.answer) }));
            return;
          }
          const f = await post('/api/library/ai/deep-explain', {
            bookId: book.id,
            title: `${book.title} · ${activeChapterTitle}`,
            chapterTitle: activeChapterTitle,
            chapterIndex,
            passage: selection,
            pageNumber: estimatedGlobalPage,
            lang: isZh ? 'zh' : 'en',
          });
          if (f.data?.success && f.data.explanation) {
            setAiPanel((s) => ({ ...s, loading: false, answer: String(f.data.explanation) }));
            return;
          }
          throw new Error(f.data?.error || r.data?.error || 'explain failed');
        }
        if (kind === 'translate') {
          const targetLang = isZh ? 'zh' : 'en';
          const r = await post('/api/reading-engine/translate', {
            text: selection,
            targetLang,
            docId: book.id,
            lang: isZh ? 'zh' : 'en',
          });
          if (r.data?.success && r.data.translation) {
            const idioms = Array.isArray(r.data.idioms) && r.data.idioms.length > 0
              ? `\n\n${isZh ? '习语：' : 'Idioms:'}\n${r.data.idioms.map((x: any) => `· ${x.phrase} — ${x.explanation}`).join('\n')}`
              : '';
            setAiPanel((s) => ({ ...s, loading: false, answer: `${String(r.data.translation)}${idioms}` }));
            return;
          }
          throw new Error(r.data?.error || 'translate failed');
        }
        if (kind === 'arabic') {
          const r = await post('/api/reading-engine/arabic-analyze', {
            text: selection,
            docId: book.id,
            lang: isZh ? 'zh' : 'en',
          });
          if (r.data?.success) {
            const d = r.data;
            const parts: string[] = [];
            if (d.translation) parts.push(`${isZh ? '译文' : 'Translation'}：${d.translation}`);
            if (d.root) parts.push(`${isZh ? '词根' : 'Root'}：${d.root}`);
            if (d.morphology) parts.push(`${isZh ? '词法' : 'Morphology'}：${d.morphology}`);
            if (d.conjugation) parts.push(`${isZh ? '变位' : 'Conjugation'}：${d.conjugation}`);
            if (d.irab) parts.push(`إعراب：${d.irab}`);
            if (d.sentenceStructure) parts.push(`${isZh ? '句子结构' : 'Structure'}：${d.sentenceStructure}`);
            if (Array.isArray(d.vocab) && d.vocab.length > 0) {
              parts.push(`${isZh ? '词汇' : 'Vocabulary'}：\n${d.vocab.map((v: any) => `· ${v.word} — ${v.meaning}`).join('\n')}`);
            }
            if (Array.isArray(d.examples) && d.examples.length > 0) {
              parts.push(`${isZh ? '例句' : 'Examples'}：\n${d.examples.map((x: any) => `· ${x.ar}（${x.translation}）`).join('\n')}`);
            }
            setAiPanel((s) => ({ ...s, loading: false, answer: parts.join('\n\n') || String(d.answer || '') }));
            return;
          }
          throw new Error(r.data?.error || 'arabic failed');
        }
        if (kind === 'ask') {
          const question = (opts?.question || askInput).trim();
          if (!question) {
            setAiPanel((s) => ({ ...s, loading: false, answer: null }));
            return;
          }
          const r = await post(`/api/reading-engine/documents/${encodeURIComponent(book.id)}/ask`, {
            question,
            selection: selection || undefined,
            chapterId: activeChapterId,
            lang: isZh ? 'zh' : 'en',
          });
          if (r.data?.success && r.data.answer) {
            setAiPanel((s) => ({ ...s, loading: false, answer: String(r.data.answer) }));
            return;
          }
          const f = await post('/api/library/ai/deep-explain', {
            bookId: book.id,
            title: `${book.title} · ${activeChapterTitle}`,
            chapterTitle: activeChapterTitle,
            chapterIndex,
            passage: selection ? `${selection}\n\n${question}` : question,
            pageNumber: estimatedGlobalPage,
            lang: isZh ? 'zh' : 'en',
          });
          if (f.data?.success && f.data.explanation) {
            setAiPanel((s) => ({ ...s, loading: false, answer: String(f.data.explanation) }));
            return;
          }
          throw new Error(f.data?.error || r.data?.error || 'ask failed');
        }
        if (kind === 'summarize') {
          const r = await post(`/api/reading-engine/documents/${encodeURIComponent(book.id)}/summarize`, {
            scope: selection ? 'selection' : 'chapter',
            selection: selection || undefined,
            chapterId: activeChapterId,
            lang: isZh ? 'zh' : 'en',
          });
          if (r.data?.success && r.data.answer) {
            setAiPanel((s) => ({ ...s, loading: false, answer: String(r.data.answer) }));
            return;
          }
          const pageText = currentPage?.blocks.map((b) => b.text).join('\n').slice(0, 3200) || selection;
          const f = await post('/api/library/ai/deep-explain', {
            bookId: book.id,
            title: `${book.title} · ${activeChapterTitle}`,
            chapterTitle: activeChapterTitle,
            chapterIndex,
            passage: pageText,
            pageNumber: estimatedGlobalPage,
            lang: isZh ? 'zh' : 'en',
          });
          if (f.data?.success && f.data.explanation) {
            setAiPanel((s) => ({ ...s, loading: false, answer: String(f.data.explanation) }));
            return;
          }
          throw new Error(f.data?.error || r.data?.error || 'summarize failed');
        }
        if (kind === 'learn') {
          const r = await post(`/api/reading-engine/documents/${encodeURIComponent(book.id)}/learn/questions`, {
            chapterId: activeChapterId,
            lang: isZh ? 'zh' : 'en',
          });
          if (r.data?.success && Array.isArray(r.data.questions) && r.data.questions.length > 0) {
            const text = r.data.questions
              .map((q: any, i: number) => `${i + 1}. ${q.q}${Array.isArray(q.choices) && q.choices.length ? `\n${q.choices.map((c: string, ci: number) => `   ${String.fromCharCode(65 + ci)}. ${c}`).join('\n')}` : ''}\n${isZh ? '答案' : 'Answer'}：${q.answer}${q.explanation ? `\n${q.explanation}` : ''}`)
              .join('\n\n');
            setAiPanel((s) => ({ ...s, loading: false, answer: text }));
            return;
          }
          throw new Error(r.data?.error || 'learn failed');
        }
      } catch (err) {
        setAiPanel((s) => ({
          ...s,
          loading: false,
          error: isZh ? '暂时没能生成，请稍后再试。' : 'Could not generate right now. Please retry.',
        }));
      }
    },
    [selectedText, selectionChapterId, activeChapterId, activeChapterTitle, book.id, book.title, chapterIndex, estimatedGlobalPage, isZh, askInput, currentPage]
  );

  // ---- Annotations ----------------------------------------------------------
  const saveAnnotation = useCallback(
    async (payload: { selectedText: string; note?: string; aiExplanation?: string; kind: 'bookmark' | 'highlight' | 'note' }) => {
      try {
        const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chapterId: selectionChapterId || activeChapterId,
            selectedText: payload.selectedText,
            note: payload.note || '',
            aiExplanation: payload.aiExplanation,
            kind: payload.kind,
            pageIndex: estimatedGlobalPage,
          }),
        });
        const data = await res.json();
        if (data?.success && data.annotation) {
          const next = [data.annotation, ...annotations];
          setAnnotations(next);
          onAnnotationsChange?.(next);
          setToast(isZh ? '已保存' : 'Saved');
          return true;
        }
      } catch {}
      setToast(isZh ? '保存失败' : 'Save failed');
      return false;
    },
    [book.id, selectionChapterId, activeChapterId, estimatedGlobalPage, annotations, onAnnotationsChange, isZh]
  );

  const deleteAnnotation = useCallback(
    async (annId: string) => {
      try {
        await fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations/${encodeURIComponent(annId)}`, {
          method: 'DELETE',
        });
      } catch {}
      const next = annotations.filter((a) => a.id !== annId);
      setAnnotations(next);
      onAnnotationsChange?.(next);
    },
    [book.id, annotations, onAnnotationsChange]
  );

  const pageBookmark = useMemo(
    () =>
      annotations.find(
        (a) => a.kind === 'bookmark' && a.chapterId === activeChapterId && a.pageIndex === estimatedGlobalPage
      ) || null,
    [annotations, activeChapterId, estimatedGlobalPage]
  );

  const toggleBookmark = async () => {
    if (pageBookmark) {
      await deleteAnnotation(pageBookmark.id);
      setToast(isZh ? '已移除书签' : 'Bookmark removed');
      return;
    }
    const snippet = currentPage?.blocks[0]?.text.slice(0, 42) || activeChapterTitle;
    await saveAnnotation({
      selectedText: `书签：${activeChapterTitle}`,
      note: `第 ${estimatedGlobalPage} 页 · ${snippet}…`,
      kind: 'bookmark',
    });
  };

  // ---- Read aloud -----------------------------------------------------------
  const stopSpeaking = useCallback(() => {
    speakRunRef.current += 1;
    stopExpressiveSpeech();
    setIsSpeaking(false);
    setSpeakingBlockKey(null);
  }, []);

  const readAloud = useCallback(
    async (overrideText?: string) => {
      if (isSpeaking && !overrideText) {
        stopSpeaking();
        return;
      }
      const blocks = prefs.mode === 'paged' ? currentPage?.blocks || [] : chapterBlocks.slice(0, 12);
      const rawText = overrideText?.trim() || blocks.map((b) => b.text).join('\n').slice(0, 3200);
      const chunks = splitTextForExpressiveSpeech(rawText, 420);
      if (chunks.length === 0) return;
      const runId = ++speakRunRef.current;
      setIsSpeaking(true);
      const speechLang = rtl ? 'ar' : book.language || lang;
      try {
        for (let i = 0; i < chunks.length; i++) {
          if (speakRunRef.current !== runId) break;
          const next = chunks[i + 1];
          if (next) {
            void prefetchExpressiveSpeech({ text: next, lang: speechLang, module: 'library', emotion: 'storyteller' });
          }
          await new Promise<void>((resolve) => {
            void speakExpressively({
              text: chunks[i],
              lang: speechLang,
              module: 'library',
              emotion: 'storyteller',
              rate: prefs.readAloudRate,
              onEnd: () => resolve(),
              onError: () => resolve(),
            });
          });
        }
      } finally {
        if (speakRunRef.current === runId) {
          setIsSpeaking(false);
          setSpeakingBlockKey(null);
        }
      }
    },
    [isSpeaking, stopSpeaking, prefs.mode, prefs.readAloudRate, currentPage, chapterBlocks, rtl, book.language, lang]
  );

  useEffect(() => () => stopSpeaking(), [stopSpeaking]);

  // ---- Close ----------------------------------------------------------------
  const handleClose = useCallback(() => {
    stopSpeaking();
    saveProgressNow(currentSegIndex);
    if (onSessionExitSummary) {
      const excerpt = (currentPage?.blocks[0]?.text || '').slice(0, 200);
      onSessionExitSummary({
        bookId: book.id,
        bookTitle: book.title,
        author: book.author,
        coverImage: book.coverImage,
        formatType: book.formatType === 'pdf' ? 'pdf' : book.formatType === 'epub' ? 'epub' : 'ebook',
        startPage: sessionStartPageRef.current,
        endPage: estimatedGlobalPage,
        pagesRead: Math.max(1, pagesReadRef.current),
        totalPages: estimatedTotalPages,
        progressPct: percent,
        excerpt,
      });
    }
    onClose();
  }, [stopSpeaking, saveProgressNow, currentSegIndex, onSessionExitSummary, book, currentPage, estimatedGlobalPage, estimatedTotalPages, percent, onClose]);

  // ---- Rendering helpers ------------------------------------------------------
  const fontFamily = rtl
    ? '"Amiri", "Noto Naskh Arabic", "Scheherazade New", serif'
    : FONT_STACKS[prefs.font];

  const textStyle: React.CSSProperties = {
    fontFamily,
    fontSize: `${rtl ? Math.max(prefs.fontSize + 3, 21) : prefs.fontSize}px`,
    lineHeight: rtl ? Math.max(prefs.lineHeight, 2.1) : prefs.lineHeight,
    color: theme.ink,
    unicodeBidi: rtl ? 'plaintext' : undefined,
  };

  const renderBlock = (block: ReaderBlock, key: string) => {
    const text = rtl || containsArabic(block.text) ? normalizeArabicProse(block.text) : block.text;
    const headingMatch = text.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch && !text.includes('\n')) {
      return (
        <h2
          key={key}
          data-seg-index={block.segIndex}
          className="font-semibold"
          style={{ fontSize: '1.14em', lineHeight: 1.5, margin: 0 }}
          dir={rtl ? 'rtl' : 'ltr'}
        >
          {headingMatch[2].trim()}
        </h2>
      );
    }
    // Highlight rendering: wrap annotation matches.
    const chapterAnns = annotations.filter(
      (a) => a.chapterId === block.chapterId && a.kind !== 'bookmark' && a.selectedText && text.includes(a.selectedText)
    );
    let content: React.ReactNode = text;
    if (chapterAnns.length > 0) {
      const ann = chapterAnns[0];
      const idx = text.indexOf(ann.selectedText);
      content = (
        <>
          {text.slice(0, idx)}
          <mark style={{ backgroundColor: theme.isDark ? 'rgba(201,168,106,0.35)' : 'rgba(233,201,124,0.55)', color: 'inherit', borderRadius: 2 }}>
            {ann.selectedText}
          </mark>
          {text.slice(idx + ann.selectedText.length)}
        </>
      );
    }
    const isSpeakingBlock = speakingBlockKey === key;
    return (
      <p
        key={key}
        data-seg-index={block.segIndex}
        dir={rtl ? 'rtl' : 'ltr'}
        lang={rtl ? 'ar' : book.language || undefined}
        className="break-words"
        style={{
          margin: 0,
          textAlign: rtl ? 'right' : 'justify',
          textIndent: !rtl && !block.isContinuation ? '2em' : undefined,
          whiteSpace: 'pre-line',
          backgroundColor: isSpeakingBlock ? (theme.isDark ? 'rgba(201,168,106,0.14)' : 'rgba(138,109,59,0.08)') : undefined,
          borderRadius: 4,
        }}
      >
        {content}
      </p>
    );
  };

  const chapterHeader = (
    <header className="mb-6 pb-4" style={{ borderBottom: `1px solid ${theme.border}` }}>
      <div className="mb-1.5 text-[11px] uppercase tracking-[0.16em]" style={{ color: theme.muted }}>
        {isZh ? `第 ${chapterIndex + 1} 章` : `Chapter ${chapterIndex + 1}`}
      </div>
      <h1
        className="font-semibold"
        style={{ fontSize: rtl ? 27 : 25, lineHeight: rtl ? 1.85 : 1.35, color: theme.ink, margin: 0 }}
        dir={rtl ? 'rtl' : 'ltr'}
      >
        {containsArabic(activeChapterTitle) ? normalizeArabicProse(activeChapterTitle) : activeChapterTitle}
      </h1>
    </header>
  );

  const isChapterLoading = loadingChapters.has(chapterIndex) && !chapterLoaded(chapterIndex);
  const bookHasText = outlineHasBodyText(outline) || (localFallback?.segments.some((s) => s.text.trim().length > 0) ?? false);

  const renderPagedPage = () => {
    if (!bookHasText) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
          <p style={{ color: theme.muted }} className="text-[15px] leading-relaxed">
            {isZh ? '这本书还没有可读正文。' : 'This book has no readable text yet.'}
          </p>
          <p style={{ color: theme.muted }} className="text-[13px]">
            {isZh ? '回到书库重新导入或转换后再打开。' : 'Re-import or convert it from the library, then open again.'}
          </p>
        </div>
      );
    }
    if (isChapterLoading || (chapterBlocks.length === 0 && !loadError)) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3">
          <Loader2 className="h-6 w-6 animate-spin" style={{ color: theme.accent }} />
          <p style={{ color: theme.muted }} className="text-[13px]">
            {isZh ? '正在加载正文…' : 'Loading text…'}
          </p>
        </div>
      );
    }
    if (loadError && chapterBlocks.length === 0) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
          <p style={{ color: theme.muted }} className="text-[14px]">{loadError}</p>
          <button
            type="button"
            onClick={() => void ensureChapter(chapterIndex)}
            className="rounded-full px-4 py-2 text-[13px] font-medium cursor-pointer"
            style={{ backgroundColor: theme.accent, color: '#FFF8F0' }}
          >
            {isZh ? '重试' : 'Retry'}
          </button>
        </div>
      );
    }
    return (
      <div className="flex h-full flex-col" style={{ gap: `${Math.round(prefs.fontSize * 0.9)}px` }}>
        {clampedPageIndex === 0 && chapterHeader}
        {(currentPage?.blocks || []).map((block, i) => renderBlock(block, `pg_${chapterIndex}_${clampedPageIndex}_${i}`))}
      </div>
    );
  };

  const renderScrollFlow = () => (
    <div
      ref={scrollRef}
      onScroll={onScrollFlow}
      className="h-full overflow-y-auto"
      style={{ paddingLeft: `${prefs.margin}px`, paddingRight: `${prefs.margin}px` }}
      dir={rtl ? 'rtl' : 'ltr'}
    >
      <div className="mx-auto w-full py-8" style={{ maxWidth: 680 }}>
        {scrollChapters.map((chIdx) => {
          const entry = outline[chIdx];
          if (!entry) return null;
          const segs = segmentsByChapter.get(chIdx) || [];
          const blocks = segmentsToBlocks(segs);
          return (
            <section key={entry.id} className="mb-10">
              <header className="mb-6 pb-4" style={{ borderBottom: `1px solid ${theme.border}` }}>
                <div className="mb-1.5 text-[11px] uppercase tracking-[0.16em]" style={{ color: theme.muted }}>
                  {isZh ? `第 ${chIdx + 1} 章` : `Chapter ${chIdx + 1}`}
                </div>
                <h1 className="font-semibold" style={{ fontSize: rtl ? 27 : 25, lineHeight: rtl ? 1.85 : 1.35, color: theme.ink, margin: 0 }}>
                  {containsArabic(entry.title) ? normalizeArabicProse(entry.title) : entry.title}
                </h1>
              </header>
              <div className="flex flex-col" style={{ gap: `${Math.round(prefs.fontSize * 0.9)}px` }}>
                {blocks.length === 0 ? (
                  <p style={{ color: theme.muted }} className="text-[13px]">
                    {isZh ? '正在加载…' : 'Loading…'}
                  </p>
                ) : (
                  blocks.map((block, i) => renderBlock(block, `sc_${chIdx}_${i}`))
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );

  const selectionActions: Array<{ label: string; run: () => void }> = [
    { label: isZh ? '讲解' : 'Explain', run: () => void runAi('explain') },
    { label: isZh ? '翻译' : 'Translate', run: () => void runAi('translate') },
    ...(containsArabic(selectedText) || rtl
      ? [{ label: isZh ? '阿拉伯语分析' : 'Arabic', run: () => void runAi('arabic') }]
      : []),
    { label: isZh ? '问 ONE' : 'Ask ONE', run: () => void runAi('ask', { question: isZh ? '这段话是什么意思？' : 'What does this passage mean?' }) },
    { label: isZh ? '摘要' : 'Summarize', run: () => void runAi('summarize') },
    { label: isZh ? '朗读' : 'Read', run: () => void readAloud(selectedText) },
    {
      label: isZh ? '高亮' : 'Highlight',
      run: () => {
        void saveAnnotation({ selectedText, kind: 'highlight' });
        setSelectedText('');
        window.getSelection()?.removeAllRanges();
      },
    },
  ];

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col"
      style={{ backgroundColor: theme.bg, paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
      role="dialog"
      aria-label={isZh ? '阅读器' : 'Reader'}
    >
      <style>{`
        @keyframes one-page-in-next { from { opacity: 0.25; transform: translateX(14px); } to { opacity: 1; transform: translateX(0); } }
        @keyframes one-page-in-prev { from { opacity: 0.25; transform: translateX(-14px); } to { opacity: 1; transform: translateX(0); } }
        .one-page-turn-next { animation: one-page-in-next 180ms ease-out; }
        .one-page-turn-prev { animation: one-page-in-prev 180ms ease-out; }
        @media (prefers-reduced-motion: reduce) {
          .one-page-turn-next, .one-page-turn-prev { animation: none; }
        }
      `}</style>
      {/* Top chrome */}
      <div
        className={`flex items-center gap-2 px-3 py-2.5 transition-opacity duration-200 ${chromeVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        style={{ color: theme.ink }}
      >
        <button type="button" onClick={handleClose} aria-label={isZh ? '返回' : 'Back'} className="flex h-9 w-9 items-center justify-center rounded-full cursor-pointer" style={{ backgroundColor: theme.pageBg }}>
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <div className="truncate text-[13px] font-medium">{book.title}</div>
          <div className="truncate text-[11px]" style={{ color: theme.muted }}>{activeChapterTitle}</div>
        </div>
        <button type="button" onClick={() => setTocOpen(true)} aria-label={isZh ? '目录' : 'Contents'} className="flex h-9 w-9 items-center justify-center rounded-full cursor-pointer" style={{ backgroundColor: theme.pageBg }}>
          <List className="h-5 w-5" />
        </button>
        <button type="button" onClick={() => void toggleBookmark()} aria-label={isZh ? '书签' : 'Bookmark'} className="flex h-9 w-9 items-center justify-center rounded-full cursor-pointer" style={{ backgroundColor: theme.pageBg, color: pageBookmark ? theme.accent : theme.ink }}>
          <Bookmark className="h-5 w-5" fill={pageBookmark ? theme.accent : 'none'} />
        </button>
        <button type="button" onClick={() => setAppearanceOpen((v) => !v)} aria-label={isZh ? '外观' : 'Appearance'} className="flex h-9 w-9 items-center justify-center rounded-full cursor-pointer" style={{ backgroundColor: theme.pageBg }}>
          <Type className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={() => setAiPanel((s) => ({ ...s, open: true, title: isZh ? 'AI 阅读助手' : 'AI Reading Assistant', selection: selectedText }))}
          aria-label={isZh ? 'AI 阅读助手' : 'AI Reading Assistant'}
          className="flex h-9 w-9 items-center justify-center rounded-full cursor-pointer"
          style={{ backgroundColor: theme.accent, color: '#FFF8F0' }}
        >
          <Sparkles className="h-5 w-5" />
        </button>
      </div>

      {/* Appearance popover */}
      {appearanceOpen && (
        <div
          className="absolute right-3 top-14 z-20 w-[260px] rounded-2xl border p-4 shadow-xl"
          style={{ backgroundColor: theme.pageBg, borderColor: theme.border, color: theme.ink }}
        >
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[13px] font-medium">{isZh ? '阅读外观' : 'Appearance'}</span>
            <button type="button" onClick={() => setAppearanceOpen(false)} aria-label={isZh ? '关闭' : 'Close'} className="cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mb-3 flex gap-2">
            {(Object.keys(THEMES) as ReaderThemeId[]).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setPrefs((p) => ({ ...p, theme: id }))}
                className="flex-1 rounded-lg border px-2 py-2 text-[12px] cursor-pointer"
                style={{
                  backgroundColor: THEMES[id].pageBg,
                  color: THEMES[id].ink,
                  borderColor: prefs.theme === id ? theme.accent : THEMES[id].border,
                  borderWidth: prefs.theme === id ? 2 : 1,
                }}
              >
                {id === 'paper' ? (isZh ? '纸白' : 'Paper') : id === 'sepia' ? (isZh ? '护眼' : 'Sepia') : isZh ? '深色' : 'Dark'}
              </button>
            ))}
          </div>
          <div className="mb-3 flex gap-2">
            {(['paged', 'scroll'] as ReaderMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setPrefs((p) => ({ ...p, mode: m }))}
                className="flex-1 rounded-lg border px-2 py-2 text-[12px] cursor-pointer"
                style={{
                  borderColor: prefs.mode === m ? theme.accent : theme.border,
                  borderWidth: prefs.mode === m ? 2 : 1,
                  color: theme.ink,
                }}
              >
                {m === 'paged' ? (isZh ? '分页' : 'Paged') : isZh ? '滚动' : 'Scroll'}
              </button>
            ))}
          </div>
          <div className="mb-3 flex gap-2">
            {(['serif', 'sans', 'kai'] as ReaderFontId[]).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setPrefs((p) => ({ ...p, font: f }))}
                className="flex-1 rounded-lg border px-2 py-2 text-[12px] cursor-pointer"
                style={{
                  borderColor: prefs.font === f ? theme.accent : theme.border,
                  borderWidth: prefs.font === f ? 2 : 1,
                  color: theme.ink,
                  fontFamily: FONT_STACKS[f],
                }}
              >
                {f === 'serif' ? (isZh ? '衬线' : 'Serif') : f === 'sans' ? (isZh ? '无衬线' : 'Sans') : isZh ? '楷体' : 'Kai'}
              </button>
            ))}
          </div>
          {[
            { label: isZh ? '字号' : 'Font size', value: prefs.fontSize, min: 15, max: 28, step: 1, set: (v: number) => setPrefs((p) => ({ ...p, fontSize: v })) },
            { label: isZh ? '行距' : 'Line height', value: prefs.lineHeight, min: 1.5, max: 2.4, step: 0.05, set: (v: number) => setPrefs((p) => ({ ...p, lineHeight: v })) },
            { label: isZh ? '边距' : 'Margin', value: prefs.margin, min: 16, max: 56, step: 2, set: (v: number) => setPrefs((p) => ({ ...p, margin: v })) },
          ].map((row) => (
            <label key={row.label} className="mb-2 flex items-center gap-2 text-[12px]" style={{ color: theme.muted }}>
              <span className="w-12 shrink-0">{row.label}</span>
              <input
                type="range"
                min={row.min}
                max={row.max}
                step={row.step}
                value={row.value}
                onChange={(e) => row.set(Number(e.target.value))}
                className="flex-1"
              />
              <span className="w-8 text-right tabular-nums">{row.value}</span>
            </label>
          ))}
        </div>
      )}

      {/* Page / scroll area */}
      <div className="relative flex-1 min-h-0 px-3 pb-2 sm:px-6" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <div
          className="relative mx-auto h-full w-full max-w-[860px] overflow-hidden rounded-[4px]"
          style={{
            backgroundColor: theme.pageBg,
            boxShadow: theme.isDark
              ? '0 10px 40px rgba(0,0,0,0.55)'
              : '0 10px 40px rgba(60,50,35,0.18), inset 0 0 0 1px rgba(60,50,35,0.05)',
          }}
        >
          {prefs.mode === 'paged' ? (
            <div
              ref={pageAreaRef}
              className="h-full cursor-text overflow-hidden py-7 sm:py-9"
              style={{ paddingLeft: `${prefs.margin}px`, paddingRight: `${prefs.margin}px`, ...textStyle }}
              dir={rtl ? 'rtl' : 'ltr'}
              onClick={onPageTap}
              onMouseUp={captureSelection}
              onTouchEnd={captureSelection}
            >
              <div
                key={`${chapterIndex}-${clampedPageIndex}`}
                className={turnDirection === 'next' ? 'one-page-turn-next' : 'one-page-turn-prev'}
              >
                {renderPagedPage()}
              </div>
            </div>
          ) : (
            <div className="h-full" style={textStyle} onMouseUp={captureSelection} onTouchEnd={captureSelection} onClick={() => setChromeVisible((v) => !v)}>
              {renderScrollFlow()}
            </div>
          )}
          {/* Spine shading for paper feel */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-10"
            style={{
              [rtl ? 'right' : 'left']: 0,
              background: theme.isDark
                ? 'linear-gradient(to right, rgba(0,0,0,0.35), transparent)'
                : 'linear-gradient(to right, rgba(60,50,35,0.07), transparent)',
              transform: rtl ? 'scaleX(-1)' : undefined,
            }}
          />
          {/* Soft top light for paper feel (Library 2.0) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-10"
            style={{
              background: theme.isDark
                ? 'linear-gradient(to bottom, rgba(255,255,255,0.03), transparent)'
                : 'linear-gradient(to bottom, rgba(255,255,255,0.35), transparent)',
            }}
          />
        </div>

        {/* Hidden measurer (same typography as page) */}
        <div
          ref={measurerRef}
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-0 -z-10 opacity-0"
          style={{
            width: Math.max(200, pageBox.width || 600),
            paddingLeft: `${prefs.margin}px`,
            paddingRight: `${prefs.margin}px`,
            ...textStyle,
          }}
        />
      </div>

      {/* Bottom chrome */}
      <div
        className={`px-4 pb-3 pt-1 transition-opacity duration-200 ${chromeVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        style={{ color: theme.muted }}
      >
        <div className="mx-auto flex w-full max-w-[860px] items-center gap-3">
          <button type="button" onClick={rtl ? nextPage : prevPage} aria-label={isZh ? '上一页' : 'Previous page'} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer" style={{ backgroundColor: theme.pageBg, color: theme.ink }}>
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div className="flex-1">
            <div className="h-1 overflow-hidden rounded-full" style={{ backgroundColor: theme.border }}>
              <div className="h-full rounded-full transition-all" style={{ width: `${percent}%`, backgroundColor: theme.accent }} />
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] tabular-nums">
              <span>
                {isZh ? `第 ${estimatedGlobalPage} 页` : `Page ${estimatedGlobalPage}`}
                {prefs.mode === 'paged' && pages.length > 0 ? ` · ${clampedPageIndex + 1}/${pages.length}` : ''}
              </span>
              <span>{percent}%</span>
            </div>
          </div>
          <button type="button" onClick={() => void readAloud()} aria-label={isZh ? '朗读' : 'Read aloud'} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer" style={{ backgroundColor: isSpeaking ? theme.accent : theme.pageBg, color: isSpeaking ? '#FFF8F0' : theme.ink }}>
            {isSpeaking ? <Square className="h-3.5 w-3.5" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <button type="button" onClick={rtl ? prevPage : nextPage} aria-label={isZh ? '下一页' : 'Next page'} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer" style={{ backgroundColor: theme.pageBg, color: theme.ink }}>
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Selection menu */}
      {selectedText && !aiPanel.open && (
        <div
          className="fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-[860px] px-3 pb-[calc(env(safe-area-inset-bottom)+10px)]"
          style={{ color: theme.ink }}
        >
          <div
            className="flex flex-wrap items-center gap-1.5 rounded-2xl border p-2 shadow-xl"
            style={{ backgroundColor: theme.pageBg, borderColor: theme.border }}
          >
            {selectionActions.map((a) => (
              <button
                key={a.label}
                type="button"
                onClick={a.run}
                className="rounded-full px-3 py-1.5 text-[13px] font-medium cursor-pointer"
                style={{ backgroundColor: theme.bg, color: theme.ink }}
              >
                {a.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setSelectedText('');
                window.getSelection()?.removeAllRanges();
              }}
              aria-label={isZh ? '关闭' : 'Close'}
              className="ml-auto flex h-7 w-7 items-center justify-center rounded-full cursor-pointer"
              style={{ color: theme.muted }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* AI Reading Assistant panel */}
      {aiPanel.open && (
        <div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center" role="dialog" aria-label={isZh ? 'AI 阅读助手' : 'AI Reading Assistant'}>
          <button type="button" aria-label={isZh ? '关闭' : 'Close'} className="absolute inset-0 cursor-pointer" style={{ backgroundColor: 'rgba(20,16,10,0.45)' }} onClick={() => setAiPanel((s) => ({ ...s, open: false }))} />
          <div
            className="relative flex max-h-[82dvh] w-full max-w-[640px] flex-col rounded-t-3xl border p-5 shadow-2xl sm:rounded-3xl"
            style={{ backgroundColor: theme.pageBg, borderColor: theme.border, color: theme.ink }}
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4" style={{ color: theme.accent }} />
                <span className="text-[15px] font-semibold">{aiPanel.title}</span>
              </div>
              <button type="button" onClick={() => setAiPanel((s) => ({ ...s, open: false }))} aria-label={isZh ? '关闭' : 'Close'} className="cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            {aiPanel.selection && (
              <div className="mb-3 max-h-24 overflow-y-auto rounded-xl px-3 py-2 text-[13px] leading-relaxed" style={{ backgroundColor: theme.bg, color: theme.muted }}>
                {aiPanel.selection}
              </div>
            )}

            <div className="min-h-[120px] flex-1 overflow-y-auto">
              {aiPanel.loading ? (
                <div className="flex items-center gap-2 py-6 text-[13px]" style={{ color: theme.muted }}>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {isZh ? '正在思考…' : 'Thinking…'}
                </div>
              ) : aiPanel.error ? (
                <p className="py-4 text-[14px]" style={{ color: '#B3261E' }}>{aiPanel.error}</p>
              ) : aiPanel.answer ? (
                <p className="whitespace-pre-line text-[14.5px] leading-[1.85]">{aiPanel.answer}</p>
              ) : (
                <div className="flex flex-wrap gap-1.5 py-2">
                  {[
                    { label: isZh ? '解释这一页' : 'Explain this page', run: () => void runAi('explain', { selection: currentPage?.blocks.map((b) => b.text).join('\n').slice(0, 2400) || activeChapterTitle }) },
                    { label: isZh ? '本章摘要' : 'Chapter summary', run: () => void runAi('summarize', { selection: '' }) },
                    { label: isZh ? '翻译这一页' : 'Translate page', run: () => void runAi('translate', { selection: currentPage?.blocks.map((b) => b.text).join('\n').slice(0, 2400) || '' }) },
                    { label: isZh ? '出几道学习题' : 'Study questions', run: () => void runAi('learn', { selection: '' }) },
                  ].map((a) => (
                    <button
                      key={a.label}
                      type="button"
                      onClick={a.run}
                      className="rounded-full px-3 py-1.5 text-[13px] font-medium cursor-pointer"
                      style={{ backgroundColor: theme.bg, color: theme.ink }}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {aiPanel.answer && !aiPanel.loading && (
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => void readAloud(aiPanel.answer || '')}
                  className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-medium cursor-pointer"
                  style={{ backgroundColor: theme.bg, color: theme.ink }}
                >
                  <Play className="h-3.5 w-3.5" /> {isZh ? '朗读' : 'Listen'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void saveAnnotation({
                      selectedText: aiPanel.selection || activeChapterTitle,
                      note: '',
                      aiExplanation: aiPanel.answer || undefined,
                      kind: 'note',
                    });
                  }}
                  className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-medium cursor-pointer"
                  style={{ backgroundColor: theme.bg, color: theme.ink }}
                >
                  <NotebookPen className="h-3.5 w-3.5" /> {isZh ? '存为笔记' : 'Save as note'}
                </button>
              </div>
            )}

            <div className="mt-4 flex items-center gap-2">
              <input
                value={askInput}
                onChange={(e) => setAskInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && askInput.trim()) {
                    void runAi('ask', { question: askInput });
                    setAskInput('');
                  }
                }}
                placeholder={isZh ? '就这本书提问…' : 'Ask about this book…'}
                className="flex-1 rounded-full border px-4 py-2.5 text-[14px] outline-none"
                style={{ borderColor: theme.border, backgroundColor: theme.bg, color: theme.ink }}
              />
              <button
                type="button"
                onClick={() => {
                  if (!askInput.trim()) return;
                  void runAi('ask', { question: askInput });
                  setAskInput('');
                }}
                aria-label={isZh ? '发送' : 'Send'}
                className="flex h-10 w-10 items-center justify-center rounded-full cursor-pointer"
                style={{ backgroundColor: theme.accent, color: '#FFF8F0' }}
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TOC drawer */}
      {tocOpen && (
        <div className="fixed inset-0 z-40 flex" role="dialog" aria-label={isZh ? '目录' : 'Contents'}>
          <button type="button" aria-label={isZh ? '关闭' : 'Close'} className="absolute inset-0 cursor-pointer" style={{ backgroundColor: 'rgba(20,16,10,0.45)' }} onClick={() => setTocOpen(false)} />
          <div
            className="relative flex h-full w-[86%] max-w-[380px] flex-col border-r shadow-2xl"
            style={{ backgroundColor: theme.pageBg, borderColor: theme.border, color: theme.ink }}
          >
            <div className="flex items-center justify-between px-4 py-3.5" style={{ borderBottom: `1px solid ${theme.border}` }}>
              <span className="text-[15px] font-semibold">{isZh ? '目录' : 'Contents'}</span>
              <button type="button" onClick={() => setTocOpen(false)} aria-label={isZh ? '关闭' : 'Close'} className="cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-2 py-2">
              {outline.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => {
                    goToChapter(o.index);
                    setTocOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left cursor-pointer"
                  style={{
                    backgroundColor: o.index === chapterIndex ? theme.bg : 'transparent',
                    color: theme.ink,
                  }}
                >
                  <span className="min-w-0 flex-1 truncate text-[13.5px]" dir={containsArabic(o.title) ? 'rtl' : 'ltr'}>
                    {containsArabic(o.title) ? normalizeArabicProse(o.title) : o.title}
                  </span>
                  <span className="shrink-0 text-[11px] tabular-nums" style={{ color: theme.muted }}>
                    {o.charCount > 0 ? `${Math.max(1, Math.round(o.charCount / 380))}${isZh ? ' 页' : ' pp'}` : ''}
                  </span>
                </button>
              ))}
            </div>
            {annotations.length > 0 && (
              <div className="max-h-[38%] overflow-y-auto px-4 py-3" style={{ borderTop: `1px solid ${theme.border}` }}>
                <div className="mb-2 flex items-center gap-1.5 text-[12px] font-medium" style={{ color: theme.muted }}>
                  <Highlighter className="h-3.5 w-3.5" /> {isZh ? '书签与笔记' : 'Bookmarks & notes'} · {annotations.length}
                </div>
                {annotations.map((a) => (
                  <div key={a.id} className="group mb-2 flex items-start gap-2 rounded-xl px-3 py-2" style={{ backgroundColor: theme.bg }}>
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left cursor-pointer"
                      onClick={() => {
                        const idx = outline.findIndex((o) => o.id === a.chapterId);
                        if (idx >= 0) goToChapter(idx);
                        setTocOpen(false);
                      }}
                    >
                      <div className="truncate text-[12.5px] font-medium">{a.selectedText}</div>
                      {a.note && <div className="truncate text-[11.5px]" style={{ color: theme.muted }}>{a.note}</div>}
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteAnnotation(a.id)}
                      aria-label={isZh ? '删除' : 'Delete'}
                      className="shrink-0 cursor-pointer opacity-60 hover:opacity-100"
                      style={{ color: theme.muted }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Companion sitting on the page */}
      {companionEdition && (
        <ReadingCompanion
          edition={companionEdition}
          lang={lang}
          busy={aiPanel.loading}
          speaking={isSpeaking}
          onAnalyze={() => void runAi('explain', { selection: currentPage?.blocks.map((b) => b.text).join('\n').slice(0, 2400) || activeChapterTitle })}
          onReadAloud={() => void readAloud()}
          onTranslatePage={() => void runAi('translate', { selection: currentPage?.blocks.map((b) => b.text).join('\n').slice(0, 2400) || '' })}
          onAsk={() => setAiPanel((s) => ({ ...s, open: true, title: isZh ? 'AI 阅读助手' : 'AI Reading Assistant' }))}
        />
      )}

      {toast && (
        <div
          className="fixed left-1/2 top-[calc(env(safe-area-inset-top)+64px)] z-50 -translate-x-1/2 rounded-full px-4 py-2 text-[13px] font-medium shadow-lg"
          style={{ backgroundColor: theme.ink, color: theme.pageBg }}
        >
          {toast}
        </div>
      )}
    </div>
  );
};
