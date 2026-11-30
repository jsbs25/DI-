import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { speakExpressively, stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';
import { LibraryIntelHome } from './intel/LibraryIntelHome.tsx';
import { KnowledgePanel } from './intel/KnowledgePanel.tsx';
import { StudyPanel } from './intel/StudyPanel.tsx';
import { ResearchRoom } from './intel/ResearchRoom.tsx';
import { libraryIntelApi } from './intel/api.ts';
import { SelectionAiBar, type SelectionInfo } from './intel/SelectionAiBar.tsx';
import {
  BookOpen,
  Search,
  Sparkles,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Sun,
  Moon,
  Compass,
  X,
  ExternalLink,
  Info,
  Star,
  Volume2,
  VolumeX,
  Globe,
  Library,
  Clock,
  Heart,
  BookMarked,
  Plus,
  Check,
  ArrowRight,
  Maximize2,
  Menu,
  User,
  Download,
  Loader2,
  Trash2,
  Upload,
  FileUp,
  Layers,
  ArrowLeft,
  LayoutGrid,
  List,
  Send,
  Square,
  Copy,
  Quote,
  BookCopy,
  RefreshCw,
  NotebookPen,
} from 'lucide-react';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Book, Chapter, BookAnnotation, BookChapterOutline, BookSegmentItem, BookShelfItem, BookshelfStatus, Language } from '../../types/index.ts';
import { EpubReader } from './EpubReader.tsx';
import { OneBookReader, type ReadingProgressDetail } from './one/OneBookReader.tsx';
import { BookProgressBlock, MyLibraryView, ReadNowSection } from './one/OneLibraryViews.tsx';

import { getCompanionEdition, getMemberCompanionEdition, type MemberCompanionGender } from '../ai/companionEditions.ts';
import { PdfDocumentViewer } from '../browser/PdfDocumentViewer.tsx';
import { CleanReadingProse, stripReadingSymbols } from './CleanReadingProse.tsx';
import { getBookEmbedUrl, getBookPdfUrl, isRtlLanguage } from './bookEmbedUrl.ts';
import { AdminLibrary } from './AdminLibrary.tsx';
import { filterLibrarySearchResults, getLibrarySearchFilterOptions, LIBRARY_RIGHTS_FILTER_LABELS } from './searchFilters.ts';
import type { LibraryAgentAction } from '../../utils/oneAgentController.ts';
import { streamLibraryAi, type LibraryAiGlobalBook, type LibraryAiRecommendedBook } from '../../utils/libraryAiStream.ts';
import {
  loadLocalSessionSummaries,
  mergeSessionSummaryLists,
  saveLocalSessionSummaries,
  type ReadingSessionExitPayload,
  type ReadingSessionSummaryRecord,
} from '../../utils/readingSessionSummary.ts';
import {
  buildRisRecord,
  formatBookCitation,
  generateAccessionCode,
  triggerTextDownload,
  type CitationStyle,
} from '../../utils/libraryCitations.ts';
import grandReadingRoomImg from '../../assets/images/library_grand_reading_room_1795440121235.jpg';
import manuscriptExhibitionImg from '../../assets/images/library_manuscript_exhibition_1795440122674.jpg';
import scholarlyAtlasImg from '../../assets/images/library_scholarly_atlas_1795440121215.jpg';
import {
  ensureOfflineProgressSyncListener,
  flushPendingProgressSync,
  isTimestampNewer,
  listRecentReadingHistory,
  loadBookProgress,
  queuePendingProgressSync,
  type BookProgressRecord,
} from '../../utils/readerPreferences.ts';
import { computeFileHash, convertPdfDocumentToEbook, convertPdfUrlToEbook, renderPdfPageToJpegDataUrl, type WholePdfConversionProgress } from '../../utils/pdfEbookExtractor.ts';
import { extractEpubArrayBufferToChapters, extractEpubUrlToChapters } from '../../utils/epubTextExtractor.ts';
import { parseFileForInstantLibrary } from '../../utils/universalFileImporter.ts';
import { sanitizeImportedBookText, sanitizeImportedChapterTitle } from '../../utils/bookTextCleaner.ts';


// pdf.js legacy build: the modern build requires Uint8Array.prototype.toHex
// (Chrome 140+/Safari 18.2+); legacy ships polyfills so PDF conversion and the
// fallback viewer also work on older browsers/WebViews.
GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();

interface DigitalLibraryProps {
  lang: Language;
  currentUser?: { id: string; memberNumber?: string } | null;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  onBackToApp?: () => void;
  /** When set, opens the detail view (or directly launches Apple Books Reader when focusBookAutoRead is true). */
  focusBookId?: string | null;
  focusBookSeq?: number;
  focusBookAutoRead?: boolean;
  /** Driven by One. voice AI: searches & immediately opens the matched book reader cleanly on mobile and desktop. */
  quickAction?: LibraryAgentAction | null;
  /** Communication & quick-call trigger docked in the top bar so it never obstructs library cards or readers. */
  headerCommSlot?: React.ReactNode;
}

interface OnlineLibraryResult {
  id: string;
  externalId?: string;
  title: string;
  author: string;
  language: string;
  coverImage?: string;
  description: string;
  year?: string;
  textUrl?: string;
  epubUrl?: string;
  source: string;
  sourceName?: string;
  sourceUrl?: string;
  providerFullTextUrl?: string;
  pageTitle?: string;
  rightsClassification?: string;
  rightsNote?: string;
  licenseUrl?: string;
  availability?: string;
  downloadLinks?: string[];
  identifier?: string;
  isbn?: string[];
  doi?: string;
  metadata?: Record<string, unknown>;
  canImport?: boolean;
}

interface OnlineSourceStatus {
  source: string;
  name: string;
  status: 'ok' | 'error' | 'disabled' | 'unsupported';
  count: number;
  reason?: string;
}

type DailyExhibitionId =
  | 'exhibition_civilizations'
  | 'exhibition_arabic_silkroad'
  | 'exhibition_science_frontier'
  | 'exhibition_world_aesthetics';

interface DailyCuratedBookItem {
  id: string;
  title: string;
  author: string;
  category: string;
  language: string;
  year?: string;
  coverImage: string;
  description: string;
  source: string;
  sourceUrl: string;
  embedUrl?: string;
  pdfUrl?: string;
  textUrl?: string;
  epubUrl?: string;
  identifier?: string;
  externalId?: string;
  connectorId?: string;
  canImport?: boolean;
  dailyThemeTag?: string;
  dailyDateKey: string;
}

interface DailyDisciplineCatalog {
  category: string;
  label: string;
  dailyTheme: string;
  count: number;
  books: DailyCuratedBookItem[];
}

interface DailyExhibitionCatalog {
  id: DailyExhibitionId;
  title: string;
  subtitle: string;
  curatorialNote: string;
  bannerKey: 'grand_reading_room' | 'manuscripts' | 'scholarly_atlas' | 'world_aesthetics';
  dailyDateKey: string;
  count: number;
  books: DailyCuratedBookItem[];
}

interface DailyLibraryCatalogSnapshot {
  version: number;
  dateKey: string;
  generatedAt: string;
  aiCurated: boolean;
  aiDigest: string;
  disciplines: Record<string, DailyDisciplineCatalog>;
  exhibitions: Record<DailyExhibitionId, DailyExhibitionCatalog>;
}

type CuratedLibraryBook = Book & {
  pdfUrl?: string;
  embedUrl?: string;
  textUrl?: string;
  identifier?: string;
  canImport?: boolean;
  dailyThemeTag?: string;
  dailyDateKey?: string;
};

const EXHIBITION_BANNER_MAP: Record<DailyExhibitionCatalog['bannerKey'], string> = {
  grand_reading_room: grandReadingRoomImg,
  manuscripts: manuscriptExhibitionImg,
  scholarly_atlas: scholarlyAtlasImg,
  world_aesthetics: grandReadingRoomImg,
};

function mapDailySourceLabel(rawSource?: string): Book['source'] {
  const s = String(rawSource || '').toLowerCase();
  if (s.includes('archive')) return 'Internet Archive';
  if (s.includes('gutenberg')) return 'Project Gutenberg';
  if (s.includes('open library')) return 'Open Library';
  return 'Open Access';
}

function dailyItemToLibraryBook(item: DailyCuratedBookItem): CuratedLibraryBook {
  return {
    id: item.id,
    title: item.title,
    author: item.author || '燃灯同学的书库典藏',
    category: (item.category || 'literature') as Book['category'],
    language: item.language || 'en',
    year: item.year,
    source: mapDailySourceLabel(item.source),
    coverImage: item.coverImage,
    description: item.description,
    readProgress: 0,
    chapters: [],
    copyrightStatus: 'open_access',
    formatType: item.epubUrl ? 'epub' : item.pdfUrl ? 'pdf' : undefined,
    externalReadUrl: item.pdfUrl || item.embedUrl || item.sourceUrl,
    epubUrl: item.epubUrl,
    connectorId: item.connectorId,
    externalId: item.externalId,
    sourceUrl: item.sourceUrl,
    pdfUrl: item.pdfUrl,
    embedUrl: item.embedUrl,
    textUrl: item.textUrl,
    identifier: item.identifier,
    canImport: item.canImport,
    dailyThemeTag: item.dailyThemeTag,
    dailyDateKey: item.dailyDateKey,
  };
}

function safeHttpsUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function libraryAuthHeaders(): Record<string, string> {
  return {};
}

// ---------------------------------------------------------------------------
// Real category taxonomy (only real books are shown — no fabricated entries)
// ---------------------------------------------------------------------------
const CATEGORIES: { id: string; label: string; description: string }[] = [
  { id: 'romance', label: '现代言情', description: '正规出版浪漫言情与深情小说全本' },
  { id: 'modern_fiction', label: '现代小说', description: '现当代高分成长治愈与都市小说' },
  { id: 'literature', label: '文学与艺术', description: '世界文学经典与艺术' },
  { id: 'history', label: '历史与文明', description: '人类文明史与历史研究' },
  { id: 'philosophy', label: '哲学与思想', description: '东西方哲学思想典籍' },
  { id: 'science', label: '科学与技术', description: '自然科学与技术进步' },
  { id: 'religion', label: '古代典籍与人文', description: '古代经典与文化比较研究' },
  { id: 'islamic_studies', label: '阿拉伯语古典文献', description: '阿拉伯语与丝路古典文献' },
  { id: 'education', label: '教育与语言', description: '教育与语言学习' },
  { id: 'computer_science', label: '计算与 AI', description: '计算机科学与人工智能' }
];

const SHELF_TABS: { id: BookshelfStatus | 'all'; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'reading', label: '正在阅读' },
  { id: 'finished', label: '已读完' },
  { id: 'want_to_read', label: '想读' },
  { id: 'favorite', label: '收藏' }
];

export const DigitalLibrary: React.FC<DigitalLibraryProps> = ({
  lang,
  currentUser,
  theme,
  onToggleTheme,
  onBackToApp,
  focusBookId,
  focusBookSeq,
  focusBookAutoRead,
  quickAction,
  headerCommSlot,
}) => {
  const isZh = lang !== 'en';
  // ---- View routing ----
  const [view, setView] = useState<'home' | 'category' | 'exhibition' | 'detail' | 'shelf' | 'vocab' | 'research' | 'admin' | 'intel'>('home');
  // ONE LIBRARY INTELLIGENCE 子视图：智能首页 / 知识 / 学习 / 研究室
  const [intelPanel, setIntelPanel] = useState<'home' | 'knowledge' | 'study' | 'research'>('home');
  const [intelResearchId, setIntelResearchId] = useState<string | undefined>(undefined);
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [activeExhibitionId, setActiveExhibitionId] = useState<DailyExhibitionId>('exhibition_civilizations');
  const [recentHistory, setRecentHistory] = useState<BookProgressRecord[]>(() => listRecentReadingHistory(6));
  const [vocabItems, setVocabItems] = useState<Array<{
    id: string;
    word: string;
    lemma?: string;
    reading?: string;
    partOfSpeech?: string;
    meaning: string;
    usage?: string;
    example?: string;
    bookTitle?: string;
    savedAt?: string;
  }>>([]);
  const [vocabLoading, setVocabLoading] = useState(false);

  const refreshRecentHistory = () => setRecentHistory(listRecentReadingHistory(6));

  const loadVocabulary = async () => {
    setVocabLoading(true);
    try {
      const res = await fetch('/api/library/vocabulary');
      const data = await res.json();
      if (data?.success && Array.isArray(data.items)) setVocabItems(data.items);
    } catch {} finally {
      setVocabLoading(false);
    }
  };

  useEffect(() => {
    if (view === 'vocab') void loadVocabulary();
    if (view === 'home' || view === 'shelf') refreshRecentHistory();
  }, [view]);

  // ---- Daily Reading Session Auto-Summaries (今日阅读退出自动总结呈现在主界面) ----
  const [sessionSummaries, setSessionSummaries] = useState<ReadingSessionSummaryRecord[]>(() =>
    loadLocalSessionSummaries()
  );

  const sessionSummariesInitRef = useRef(false);
  useEffect(() => {
    if (!sessionSummariesInitRef.current) {
      sessionSummariesInitRef.current = true;
      return;
    }
    saveLocalSessionSummaries(sessionSummaries);
  }, [sessionSummaries]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/library/session-summaries')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data?.success || !Array.isArray(data.items)) return;
        const remote: ReadingSessionSummaryRecord[] = data.items.map((it: any) => ({
          ...it,
          status: 'ready' as const,
        }));
        setSessionSummaries((prev) => mergeSessionSummaryLists(remote, prev));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- Data (instant stale-while-revalidate cache so Library opens in <10ms) ----
  const [books, setBooks] = useState<Book[]>(() => {
    try {
      const cached = sessionStorage.getItem('earth_one_library_books_cache_v1');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return [];
  });
  const [dailyCatalog, setDailyCatalog] = useState<DailyLibraryCatalogSnapshot | null>(() => {
    try {
      const cached = sessionStorage.getItem('earth_one_daily_catalog_v2');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && parsed.disciplines && parsed.exhibitions) return parsed;
      }
    } catch {}
    return null;
  });
  const [dailyRefreshing, setDailyRefreshing] = useState(false);
  const [dailyNotice, setDailyNotice] = useState<string | null>(null);
  const [allHomeDisplayLimit, setAllHomeDisplayLimit] = useState(40);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScope, setSearchScope] = useState<'all' | 'local' | 'pdf' | 'global'>('all');
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);

  // ---- Online search ----
  const [onlineResults, setOnlineResults] = useState<OnlineLibraryResult[]>([]);
  const [onlineSourceStatuses, setOnlineSourceStatuses] = useState<OnlineSourceStatus[]>([]);
  const [onlineSourceFilter, setOnlineSourceFilter] = useState('all');
  const [onlineRightsFilter, setOnlineRightsFilter] = useState('all');
  const [onlineLanguageFilter, setOnlineLanguageFilter] = useState('all');
  const [onlineYearFilter, setOnlineYearFilter] = useState('all');
  const [isSearchingOnline, setIsSearchingOnline] = useState(false);
  const [isCrawling, setIsCrawling] = useState(false);
  const [isSearchingIslamic, setIsSearchingIslamic] = useState(false);
  const [islamicResults, setIslamicResults] = useState<any[]>([]);
  const [islamicSources, setIslamicSources] = useState<Array<{ id: string; name: string; count: number; status?: string }>>([]);
  const [savingIslamicId, setSavingIslamicId] = useState<string | null>(null);
  const [crawlResults, setCrawlResults] = useState<any[]>([]);
  const [crawlSources, setCrawlSources] = useState<any[]>([]);
  const [crawlReader, setCrawlReader] = useState<any | null>(null);
  const [pdfReader, setPdfReader] = useState<{
    url: string;
    title: string;
    sourceUrl?: string;
    bookId?: string;
    initialPage?: number;
  } | null>(null);
  const [webReader, setWebReader] = useState<{ url: string; title: string; sourceUrl?: string; label: string } | null>(null);
  const [readerNotice, setReaderNotice] = useState<string | null>(null);
  const [ingestingId, setIngestingId] = useState<string | null>(null);
  const [ingestError, setIngestError] = useState<string | null>(null);
  const onlineFilterOptions = useMemo(() => getLibrarySearchFilterOptions(onlineResults), [onlineResults]);
  const visibleOnlineResults = useMemo(
    () => filterLibrarySearchResults(onlineResults, onlineSourceFilter, onlineRightsFilter, onlineLanguageFilter, onlineYearFilter),
    [onlineResults, onlineSourceFilter, onlineRightsFilter, onlineLanguageFilter, onlineYearFilter]
  );

  // ---- Bookshelf ----
  const [shelf, setShelf] = useState<Array<BookShelfItem & { book: Book }>>([]);
  const [shelfTab, setShelfTab] = useState<BookshelfStatus | 'all'>('all');

  // ---- Reader modal ----
  const [readingBook, setReadingBook] = useState<Book | null>(null);
  const [readingEpub, setReadingEpub] = useState<Book | null>(null);
  const [activeChapterIndex, setActiveChapterIndex] = useState(0);
  const [segmentedReaderMeta, setSegmentedReaderMeta] = useState<{
    bookId: string;
    outline: BookChapterOutline[];
    initialSegments: BookSegmentItem[];
    totalSegments: number;
    initialSegmentIndex?: number;
    initialScrollRatio?: number;
    initialPageNumber?: number;
  } | null>(null);
  const [fontSize, setFontSize] = useState<number>(18);
  const [lineHeight, setLineHeight] = useState<number>(1.9);
  const [readerTheme, setReaderTheme] = useState<'dark' | 'sepia' | 'light' | 'focus'>('dark');
  const [annotations, setAnnotations] = useState<BookAnnotation[]>([]);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // ---- Text selection & AI ----
  // 智能书库阅读：当前阅读器对应的 library.db 文档 id（SelectionAiBar 解释/批注走智能书库接口）
  const [intelReaderDocId, setIntelReaderDocId] = useState<string | null>(null);
  const [intelSelection, setIntelSelection] = useState<SelectionInfo | null>(null);
  const [intelAnchor, setIntelAnchor] = useState<{ x: number; y: number } | null>(null);
  // Round 1B：点 AI 回答引用卡 → 阅读器跳回原文段
  const [citationJumpRequest, setCitationJumpRequest] = useState<{
    chapterId?: string;
    quote: string;
    nonce: number;
  } | null>(null);
  const [selectedText, setSelectedText] = useState('');
  const [isAiExplaining, setIsAiExplaining] = useState(false);
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);
  const [aiCitation, setAiCitation] = useState<BookAnnotation['citation'] | null>(null);
  const [aiReadingNotice, setAiReadingNotice] = useState<string | null>(null);
  const [aiAnswerReady, setAiAnswerReady] = useState(false);
  const [aiNoteSaved, setAiNoteSaved] = useState(false);
  const [aiSaveMessage, setAiSaveMessage] = useState<string | null>(null);
  const [annotationNote, setAnnotationNote] = useState('');
  const [isAnnotationDrawerOpen, setIsAnnotationDrawerOpen] = useState(false);

  // ---- Text-to-speech ----
  const [isSpeaking, setIsSpeaking] = useState(false);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const readerDialogRef = useRef<HTMLDivElement>(null);
  const readerReturnFocusRef = useRef<HTMLElement | null>(null);
  const savingProgressRef = useRef(false);
  const savingAnnotationRef = useRef(false);
  const mountedRef = useRef(true);

  // ---- Universal Instant Importer ----
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [readerSessionId, setReaderSessionId] = useState<number>(1);
  const activeBlobUrlRef = useRef<string | null>(null);
  const [pdfImportState, setPdfImportState] = useState<{
    filename: string;
    stage: WholePdfConversionProgress['stage'] | 'reading' | 'uploading' | 'error';
    currentPage: number;
    totalPages: number;
    message: string;
    coverPreview?: string;
    error?: string;
  } | null>(null);
  const [homeCategoryTab, setHomeCategoryTab] = useState<string>('all');
  const [pageScrollPercent, setPageScrollPercent] = useState<number>(0);

  // =========================================================================
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);

  // Track how far the user has scrolled through DigitalLibrary / current book view
  useEffect(() => {
    setPageScrollPercent(0);
    let rafId = 0;
    const measureScroll = () => {
      const docEl = document.documentElement;
      const scrollTop = window.scrollY ?? docEl.scrollTop ?? 0;
      const maxDocScroll = Math.max(0, docEl.scrollHeight - window.innerHeight);
      if (maxDocScroll <= 16) {
        setPageScrollPercent(view === 'detail' ? 100 : 0);
        return;
      }
      setPageScrollPercent(Math.min(100, Math.max(0, (scrollTop / maxDocScroll) * 100)));
    };
    const scheduleMeasure = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(measureScroll);
    };
    scheduleMeasure();
    window.addEventListener('scroll', scheduleMeasure, { passive: true });
    window.addEventListener('resize', scheduleMeasure, { passive: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', scheduleMeasure);
      window.removeEventListener('resize', scheduleMeasure);
    };
  }, [view, selectedBook?.id, readingBook?.id]);

  // Data loading (stale-while-revalidate: never block UI with blank spinner if cache exists)
  // =========================================================================
  const loadBooks = async () => {
    const isDefaultAll = activeCategory === 'all' && !searchQuery.trim();
    if (!isDefaultAll || books.length === 0) {
      setIsLoading(true);
    }
    try {
      const url = new URL('/api/library/books', window.location.origin);
      if (activeCategory !== 'all') url.searchParams.set('category', activeCategory);
      if (searchQuery.trim()) url.searchParams.set('search', searchQuery.trim());
      const res = await fetch(url.toString());
      const data = await res.json();
      if (data.success && Array.isArray(data.books)) {
        setBooks(data.books);
        if (isDefaultAll && data.books.length > 0) {
          try {
            sessionStorage.setItem(
              'earth_one_library_books_cache_v1',
              JSON.stringify(data.books.slice(0, 80))
            );
          } catch {}
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadBooks();
  }, [activeCategory, searchQuery]);

  // Daily AI-crawled disciplines (>=50 books/discipline) & special exhibitions
  useEffect(() => {
    let cancelled = false;
    fetch('/api/library/daily-catalog')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data?.success || !data.disciplines) return;
        const snapshot: DailyLibraryCatalogSnapshot = {
          version: Number(data.version || 2),
          dateKey: String(data.dateKey || ''),
          generatedAt: String(data.generatedAt || ''),
          aiCurated: Boolean(data.aiCurated),
          aiDigest: String(data.aiDigest || ''),
          disciplines: data.disciplines,
          exhibitions: data.exhibitions || {},
        };
        setDailyCatalog(snapshot);
        try {
          sessionStorage.setItem('earth_one_daily_catalog_v2', JSON.stringify(snapshot));
        } catch {}
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRefreshDailyCatalog = useCallback(async () => {
    if (dailyRefreshing) return;
    setDailyRefreshing(true);
    setDailyNotice(null);
    try {
      const res = await fetch('/api/library/daily-catalog/refresh', { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && data.disciplines) {
        const snapshot: DailyLibraryCatalogSnapshot = {
          version: Number(data.version || 2),
          dateKey: String(data.dateKey || ''),
          generatedAt: String(data.generatedAt || ''),
          aiCurated: Boolean(data.aiCurated),
          aiDigest: String(data.aiDigest || ''),
          disciplines: data.disciplines,
          exhibitions: data.exhibitions || {},
        };
        setDailyCatalog(snapshot);
        try {
          sessionStorage.setItem('earth_one_daily_catalog_v2', JSON.stringify(snapshot));
        } catch {}
        setDailyNotice(`AI 后台编目已焕新（${snapshot.dateKey}）：全学科每门 50+ 部与 4 大特藏展厅均已更新。`);
      } else {
        setDailyNotice(data?.error || '每日轮换同步暂未完成，请稍后重试。');
      }
    } catch {
      setDailyNotice('网络波动，每日轮换同步暂未完成。');
    } finally {
      setDailyRefreshing(false);
    }
  }, [dailyRefreshing]);

  // Cross-module & AI navigation: when a book id is provided, load full chapters
  // and immediately open the Apple Books Reader if focusBookAutoRead is enabled.
  useEffect(() => {
    if (!focusBookId) return;
    let cancelled = false;
    fetch(`/api/library/books/${focusBookId}`)
      .then(r => r.json())
      .then(async d => {
        if (!cancelled && d.success && d.book) {
          setSelectedBook(d.book);
          if (Array.isArray(d.annotations)) setAnnotations(d.annotations);
          setView('detail');
          if (focusBookAutoRead) {
            await openReader(d.book);
          }
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [focusBookId, focusBookSeq, focusBookAutoRead]);

  const handledLibrarySeqRef = useRef<number>(0);
  useEffect(() => {
    if (!quickAction || !quickAction.query?.trim() || quickAction.seq === handledLibrarySeqRef.current) return;
    handledLibrarySeqRef.current = quickAction.seq;
    const q = quickAction.query.trim();
    if (/^__noor_library__$|مكتبة\s*ال?نور|noor[\s-]?book|努尔图书馆|伊斯兰(?:书籍|书库|电子书|图书|PDF)/i.test(q)) {
      const cleanedQ = q
        .replace(/__noor_library__|مكتبة\s*ال?نور|noor[\s-]?book|努尔图书馆|伊斯兰(?:书籍|书库|电子书|图书|PDF)/gi, '')
        .trim() || 'مقدمة ابن خلدون';
      setView('home');
      void handleUnifiedSearch(cleanedQ);
      return;
    }
    let cancelled = false;

    setView('home');
    setSearchQuery(q);
    setIngestError(null);
    setReaderNotice(null);
    setIsCrawling(true);
    setCrawlResults([]);
    setCrawlSources([]);

    void (async () => {
      try {
        const [localRes, crawlRes] = await Promise.all([
          fetch(`/api/library/books?search=${encodeURIComponent(q)}`).then(r => r.json()).catch(() => null),
          fetch(`/api/library/crawl?q=${encodeURIComponent(q)}&limit=16`).then(r => r.json()).catch(() => null),
        ]);
        if (cancelled) return;

        const localList: Book[] = Array.isArray(localRes?.books) ? localRes.books : [];
        const crawledList: any[] = Array.isArray(crawlRes?.results) ? crawlRes.results : [];
        if (crawlRes?.success) {
          setCrawlResults(crawledList);
          setCrawlSources(Array.isArray(crawlRes.sources) ? crawlRes.sources : []);
        }

        if (quickAction.autoOpen !== false) {
          const qLower = q.toLowerCase();
          const localHit = localList.find(b =>
            (b.title || '').toLowerCase().includes(qLower) || qLower.includes((b.title || '').toLowerCase())
          ) || localList[0];

          if (localHit) {
            const fullLocal = (await loadFullBook(localHit.id)) || localHit;
            const hasReadableLocal = Boolean(
              fullLocal.epubUrl ||
              getBookPdfUrl(fullLocal as any) ||
              (fullLocal.chapters && fullLocal.chapters.some(ch => ch.content && ch.content.trim().length > 0)) ||
              getBookEmbedUrl(fullLocal as any)
            );
            if (hasReadableLocal) {
              setSelectedBook(fullLocal);
              await openReader(fullLocal);
              return;
            }
          }

          // Prefer genuine literary full-text editions (skip legal verdict noise)
          const legalNoiseRe = /判决书|裁定书|民事一审|民事二审|合同纠纷|有限责任公司|股份有限公司/;
          const importCandidate = crawledList.find(
            (r) =>
              r?.canImport &&
              ['wikisource', 'gutenberg', 'ar_wikisource'].includes(String(r.source || '').toLowerCase()) &&
              !legalNoiseRe.test(String(r.title || ''))
          );
          if (importCandidate) {
            try {
              setIngestingId(importCandidate.id);
              const ingestResp = await fetch('/api/library/ingest', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  textUrl: importCandidate.textUrl,
                  externalId: importCandidate.id,
                  pageTitle: importCandidate.pageTitle,
                  identifier: importCandidate.identifier,
                  epubUrl: importCandidate.epubUrl,
                  source: importCandidate.source,
                  title: importCandidate.title,
                  author: importCandidate.author,
                  coverImage: importCandidate.coverImage,
                  description: importCandidate.description,
                  language: importCandidate.language,
                  sourceUrl: importCandidate.sourceUrl,
                }),
              }).then(r => r.json());
              if (!cancelled && ingestResp?.success && ingestResp.book) {
                setBooks(prev => (prev.find(b => b.id === ingestResp.book.id) ? prev : [ingestResp.book, ...prev]));
                setSelectedBook(ingestResp.book);
                setIngestingId(null);
                await openReader(ingestResp.book);
                return;
              }
            } catch {} finally {
              if (!cancelled) setIngestingId(null);
            }
          }

          // Otherwise auto-open embeddable Archive / Google Books / YouTube Audiobook / Bilibili Book Reading cleanly in-app
          const playableCandidate =
            crawledList.find(r => getBookPdfUrl(r)) ||
            crawledList.find(r => Boolean(getBookEmbedUrl(r))) ||
            crawledList[0];

          if (playableCandidate) {
            const pdf = getBookPdfUrl(playableCandidate);
            if (pdf) {
              setPdfReader({ url: pdf, title: playableCandidate.title, sourceUrl: playableCandidate.sourceUrl });
              return;
            }
            const embed = getBookEmbedUrl(playableCandidate);
            if (embed) {
              setWebReader({
                url: embed.url,
                title: playableCandidate.title,
                sourceUrl: playableCandidate.sourceUrl,
                label: embed.label,
              });
              return;
            }
            setCrawlReader(playableCandidate);
          }
        }
      } finally {
        if (!cancelled) setIsCrawling(false);
      }
    })();

    return () => { cancelled = true; };
  }, [quickAction]);

  useEffect(() => {
    let cancelled = false;
    setShelf([]);
    fetch('/api/library/shelf', { headers: libraryAuthHeaders() })
      .then(res => res.json())
      .then(data => {
        if (!cancelled && data.success && Array.isArray(data.items)) setShelf(data.items);
      })
      .catch(console.error);
    return () => { cancelled = true; };
  }, [currentUser?.id]);

  // =========================================================================
  // Search & ingest
  // =========================================================================
  const handleCrawlBooks = async (overrideQuery?: string, preserveOnline = false) => {
    const q = (typeof overrideQuery === 'string' ? overrideQuery : searchQuery).trim();
    if (!q) return;
    if (typeof overrideQuery === 'string') setSearchQuery(overrideQuery);
    setIsCrawling(true);
    setIngestError(null);
    setCrawlResults([]);
    setCrawlSources([]);
    if (!preserveOnline) {
      setOnlineResults([]);
      setOnlineSourceStatuses([]);
    }
    try {
      const res = await fetch(`/api/library/crawl?q=${encodeURIComponent(q)}&limit=16`);
      const data = await res.json();
      if (data.success) {
        setCrawlResults(Array.isArray(data.results) ? data.results : []);
        setCrawlSources(Array.isArray(data.sources) ? data.sources : []);
        if (!data.results?.length && !preserveOnline) setIngestError('未从开放图书来源检索到结果，请尝试其他关键词。');
      } else {
        if (!preserveOnline) setIngestError(data.error || '开放图书爬取/检索失败，请稍后重试。');
      }
    } catch (err: any) {
      if (!preserveOnline) setIngestError(`爬取异常: ${err.message}`);
    } finally {
      setIsCrawling(false);
    }
  };

  const handleIngestCrawledBook = async (r: any) => {
    if (!r?.canImport || ingestingId) return;
    setIngestingId(r.id);
    setIngestError(null);
    try {
      const res = await fetch('/api/library/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          textUrl: r.textUrl,
          externalId: r.id,
          pageTitle: r.pageTitle,
          identifier: r.identifier,
          epubUrl: r.epubUrl,
          source: r.source,
          title: r.title,
          author: r.author,
          coverImage: r.coverImage,
          description: r.description,
          language: r.language,
          sourceUrl: r.sourceUrl
        })
      });
      const data = await res.json();
      if (data.success && data.book) {
        setBooks(prev => (prev.find((b: Book) => b.id === data.book.id) ? prev : [data.book, ...prev]));
        setIngestingId(null);
        setSelectedBook(data.book);
        await openReader(data.book);
      } else if (data.fallbackEmbedUrl) {
        setIngestingId(null);
        setWebReader({
          url: data.fallbackEmbedUrl,
          title: r.title,
          sourceUrl: r.sourceUrl,
          label: 'Internet Archive 在线阅览'
        });
      } else {
        setIngestError(data.error || '保存失败，请稍后重试。');
        setIngestingId(null);
      }
    } catch (err: any) {
      setIngestError(`保存异常: ${err.message}`);
      setIngestingId(null);
    }
  };

  const handleOnlineSearch = async (overrideQuery?: string, preserveCrawl = false) => {
    const q = (typeof overrideQuery === 'string' ? overrideQuery : searchQuery).trim();
    if (!q) return;
    if (typeof overrideQuery === 'string') {
      setSearchQuery(overrideQuery);
    }
    setIsSearchingOnline(true);
    setIngestError(null);
    setOnlineSourceFilter('all');
    setOnlineRightsFilter('all');
    setOnlineLanguageFilter('all');
    setOnlineYearFilter('all');
    setOnlineResults([]);
    setOnlineSourceStatuses([]);
    if (!preserveCrawl) {
      setCrawlResults([]);
      setCrawlSources([]);
    }

    try {
      const res = await fetch(`/api/library/search?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (data.success && data.results) {
        setOnlineResults(data.results);
        setOnlineSourceStatuses(Array.isArray(data.sources) ? data.sources : []);
        if (data.results.length === 0 && !preserveCrawl) {
          setIngestError('未找到匹配的全球馆藏，请尝试其他书名、作者、ISBN 或 DOI。');
        }
      } else {
        if (!preserveCrawl) setIngestError(data.error || '在线搜索失败，请稍后重试。');
      }
    } catch (err: any) {
      if (!preserveCrawl) setIngestError(`搜索异常: ${err.message}`);
    } finally {
      setIsSearchingOnline(false);
    }
  };

  const handleSearchIslamicBooks = async (overrideQuery?: string) => {
    const q = (typeof overrideQuery === 'string' ? overrideQuery : searchQuery).trim();
    if (!q) return;
    setIsSearchingIslamic(true);
    setIslamicResults([]);
    setIslamicSources([]);
    try {
      const res = await fetch(
        `/api/library/islamic/books?type=books&lang=all&limit=24&q=${encodeURIComponent(q)}`
      );
      const data = await res.json();
      if (data?.success && Array.isArray(data.items)) {
        setIslamicResults(data.items);
        setIslamicSources(Array.isArray(data.sources) ? data.sources : []);
      }
    } catch {
      // Non-blocking: other global sources still render
    } finally {
      setIsSearchingIslamic(false);
    }
  };

  const handleSaveIslamicBookToShelf = async (item: any, openAfterSave = false) => {
    if (!item || savingIslamicId) return;
    setSavingIslamicId(item.id);
    setReaderNotice(null);
    try {
      const res = await fetch('/api/library/islamic/save-to-shelf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...libraryAuthHeaders() },
        body: JSON.stringify({
          pdfUrl: item.pdfUrl,
          textUrl: item.textUrl,
          title: item.title,
          author: item.author,
          description: item.description,
          language: item.language,
          sourcePageUrl: item.sourcePageUrl,
          coverImage: item.coverImage,
        }),
      });
      const data = await res.json();
      if (data?.success && data.book) {
        const savedBook: Book = data.book;
        setBooks((prev) => (prev.some((b) => b.id === savedBook.id) ? prev : [savedBook, ...prev]));
        setShelf((prev) => {
          const entry: BookShelfItem & { book: Book } = {
            id: data.shelfItem?.id || `shelf_${savedBook.id}`,
            userId: data.shelfItem?.userId || currentUser?.id || 'guest',
            bookId: savedBook.id,
            status: data.shelfItem?.status || 'reading',
            progress: data.shelfItem?.progress || 0,
            savedAt: data.shelfItem?.savedAt || new Date().toISOString(),
            updatedAt: data.shelfItem?.updatedAt || new Date().toISOString(),
            book: savedBook,
          };
          return prev.some((i) => i.bookId === savedBook.id)
            ? prev.map((i) => (i.bookId === savedBook.id ? entry : i))
            : [entry, ...prev];
        });
        setIslamicResults((prev) =>
          prev.map((x) => (x.id === item.id ? { ...x, onShelf: true, savedBookId: savedBook.id, pdfUrl: data.localPdfUrl || x.pdfUrl } : x))
        );
        if (openAfterSave) {
          // 已入书架的书统一走 openReader（先拉服务端文字/转换进纸面阅读器，
          // 转换不出文字才由 openReader 内部退回原版查看器兜底）。
          await openReader(savedBook);
        } else {
          setReaderNotice(`《${savedBook.title}》已下载 PDF 并加入「我的书架」。`);
        }
      } else {
        setReaderNotice(data?.error || '下载到书架未完成，请尝试直接在线阅读。');
      }
    } catch {
      setReaderNotice('下载 PDF 时网络波动，请稍后重试。');
    } finally {
      setSavingIslamicId(null);
    }
  };

  const handleUnifiedSearch = async (overrideQuery?: string) => {
    const q = (typeof overrideQuery === 'string' ? overrideQuery : searchQuery).trim();
    if (!q) return;
    if (typeof overrideQuery === 'string') setSearchQuery(overrideQuery);
    void handleSearchIslamicBooks(q);
    void handleCrawlBooks(q, true);
    void handleOnlineSearch(q, true);
  };

  const handleIngestBook = async (r: OnlineLibraryResult) => {
    if (r.canImport !== true || (!r.textUrl && !r.pageTitle && !r.identifier && !r.epubUrl) || ingestingId) return;
    setIngestingId(r.id);
    setIngestError(null);
    try {
      const res = await fetch('/api/library/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          textUrl: r.textUrl,
          externalId: r.externalId,
          pageTitle: r.pageTitle,
          identifier: r.identifier,
          epubUrl: r.epubUrl,
          source: r.source,
          title: r.title,
          author: r.author,
          coverImage: r.coverImage,
          description: r.description,
          language: r.language,
          sourceUrl: r.sourceUrl,
          rightsClassification: r.rightsClassification
        })
      });
      const data = await res.json();
      if (data.success && data.book) {
        setBooks(prev => (prev.find(b => b.id === data.book.id) ? prev : [data.book, ...prev]));
        setIngestingId(null);
        setSelectedBook(data.book);
        await openReader(data.book);
      } else if (data.fallbackEmbedUrl) {
        setIngestingId(null);
        setWebReader({
          url: data.fallbackEmbedUrl,
          title: r.title,
          sourceUrl: r.sourceUrl,
          label: 'Internet Archive 在线阅览'
        });
      } else {
        setIngestError(data.error || '保存失败，请稍后重试。');
        setIngestingId(null);
      }
    } catch (err: any) {
      setIngestError(`保存异常: ${err.message}`);
      setIngestingId(null);
    }
  };

  // =========================================================================
  // Reader
  // =========================================================================
  const getOnlineReaderReason = (ref: any): string => {
    if (!ref) return '未提供可用的阅读资源。';
    if (ref.canReadOnline === false) return ref.rightsNote || ref.availability === 'official-source-only' ? `该资源按来源标注仅提供官方页面访问：${ref.rightsNote || '请在来源站点阅读'}。` : (ref.rightsNote || '来源未提供可直接在线阅读的公开副本。');
    const embed = getBookEmbedUrl(ref);
    if (embed) return '';
    const pdf = getBookPdfUrl(ref);
    if (pdf) return '';
    if (ref.sourceUrl || ref.externalReadUrl) return '该来源暂不支持站内嵌入或内置阅读器打开（可能受跨域/嵌入策略、登录或版权限制），请通过“官方来源/前往来源平台”在原站阅读。';
    return '未找到可在线阅读的公开链接；如有版权或访问限制，请通过合法来源获取。';
  };

  const openExternalReadable = (ref: any) => {
    setReaderNotice(null);
    const pdf = getBookPdfUrl(ref);
    if (pdf) { setPdfReader({ url: pdf, title: ref.title || 'PDF', sourceUrl: ref.sourceUrl || ref.externalReadUrl || pdf }); return; }
    const txt = typeof ref?.textUrl === 'string' && /^https?:\/\//i.test(ref.textUrl) ? ref.textUrl : null;
    if (txt) {
      const proxied = `/api/library/pdf-stream?url=${encodeURIComponent(txt)}&filename=${encodeURIComponent(ref.title || 'book')}&ext=txt`;
      setPdfReader({ url: proxied, title: ref.title || '电子书', sourceUrl: ref.sourceUrl || ref.externalReadUrl || txt });
      return;
    }
    const embed = getBookEmbedUrl(ref);
    if (embed) { setWebReader({ url: embed.url, title: ref.title || '在线阅读', sourceUrl: ref.sourceUrl || ref.externalReadUrl, label: embed.label }); return; }
    const reason = getOnlineReaderReason(ref);
    setReaderNotice(reason);
    if (ref.sourceUrl || ref.externalReadUrl) window.open(ref.sourceUrl || ref.externalReadUrl, '_blank', 'noopener,noreferrer');
  };

  const ensureShelfForReading = async (book: Book): Promise<(BookShelfItem & { book: Book }) | null> => {
    const existing = shelf.find(i => i.bookId === book.id);
    if (existing) return existing;
    try {
      const res = await fetch('/api/library/shelf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...libraryAuthHeaders() },
        body: JSON.stringify({ bookId: book.id, status: 'reading' })
      });
      const data = await res.json();
      if (data.success && data.item) {
        const entry = { ...data.item, book } as BookShelfItem & { book: Book };
        setShelf(prev => prev.some(i => i.bookId === book.id) ? prev.map(i => i.bookId === book.id ? entry : i) : [...prev, entry]);
        return entry;
      }
    } catch (e) {
      console.error(e);
    }
    return null;
  };

  // Segmented chunk loader for AppleBookReader virtual scrolling
  const fetchBookSegmentsChunk = useCallback(async (bookId: string, offset: number, limit = 40) => {
    try {
      const res = await fetch(
        `/api/library/books/${encodeURIComponent(bookId)}/segments?offset=${Math.max(0, offset)}&limit=${Math.max(1, limit)}`,
        { headers: libraryAuthHeaders() }
      );
      const data = await res.json();
      if (!data?.success || !Array.isArray(data.segments)) return null;
      return {
        segments: data.segments as BookSegmentItem[],
        totalSegments: Number(data.totalSegments) || data.segments.length,
        hasMore: Boolean(data.hasMore),
      };
    } catch {
      return null;
    }
  }, []);

  const fetchServerReadingProgress = useCallback(async (bookId: string): Promise<BookShelfItem | null> => {
    try {
      const res = await fetch(`/api/library/books/${encodeURIComponent(bookId)}/reading-progress`, {
        headers: libraryAuthHeaders(),
      });
      const data = await res.json();
      return data?.success && data.item ? (data.item as BookShelfItem) : null;
    } catch {
      return null;
    }
  }, []);

  const openReader = async (book: Book, overrideChapterIndex?: number) => {
    // 统一阅读器：所有书先拉服务端分段文字进 AppleBookReader（整页纸面+跟手卷页+RTL）；
    // EPUB 无服务端文字时才用 epub.js；原始 PDF 无服务端文字时先走整本转换管线转成章节
    // 再进 AppleBookReader，PdfDocumentViewer 只作转换失败的最后兜底。
    const resolvedEpubUrl =
      book.epubUrl ||
      (book.formatType === 'epub' && book.externalReadUrl && /\.epub(\?|$)/i.test(book.externalReadUrl)
        ? book.externalReadUrl
        : undefined);
    const pdfUrl =
      getBookPdfUrl(book as any) ||
      ((book as any).pdfUrl as string | undefined) ||
      (book.formatType === 'pdf' ? (book as any).textUrl || book.externalReadUrl : null);

    // Attempt fast segmented initial load from server first (returns outline + first 40 segments + server reading progress)
    let targetBook = book;
    let segOutline: BookChapterOutline[] = [];
    let segInitial: BookSegmentItem[] = [];
    let segTotal = 0;
    let serverProgress: BookShelfItem | null = null;

    if (!book.id.startsWith('daily_')) {
      try {
        const segRes = await fetch(
          `/api/library/books/${encodeURIComponent(book.id)}/segments?offset=0&limit=40&includeMeta=1`,
          { headers: libraryAuthHeaders() }
        );
        if (segRes.ok) {
          const segData = await segRes.json();
          // Guard: the server emits one (empty) segment per chapter even when
          // chapter bodies are empty, so totalSegments > 0 alone would open a
          // blank paper reader. Require real characters in the outline.
          const outlineChars = Array.isArray(segData?.outline)
            ? segData.outline.reduce((acc: number, o: any) => acc + (Number(o?.charCount) || 0), 0)
            : 0;
          if (segData?.success && Array.isArray(segData.outline) && segData.outline.length > 0 && Number(segData.totalSegments) > 0 && outlineChars > 0) {
            segOutline = segData.outline;
            segInitial = Array.isArray(segData.segments) ? segData.segments : [];
            segTotal = Number(segData.totalSegments) || segInitial.length;
            if (segData.readingProgress) serverProgress = segData.readingProgress;
            if (Array.isArray(segData.annotations)) setAnnotations(segData.annotations);

            // If user previously read deeper into the book, prefetch that exact segment window immediately
            const savedSegIdx = typeof serverProgress?.lastReadSegmentIndex === 'number' ? serverProgress.lastReadSegmentIndex : 0;
            const savedChIdx = serverProgress?.lastReadChapterId
              ? segOutline.findIndex((o) => o.id === serverProgress!.lastReadChapterId)
              : -1;
            const resumeSegStart = savedSegIdx > 0
              ? Math.floor(savedSegIdx / 40) * 40
              : savedChIdx > 0 && segOutline[savedChIdx]
                ? Math.floor(segOutline[savedChIdx].startSegmentIndex / 40) * 40
                : 0;
            if (resumeSegStart > 0) {
              const resumeChunk = await fetchBookSegmentsChunk(book.id, resumeSegStart, 40);
              if (resumeChunk?.segments?.length) {
                const seen = new Set(segInitial.map((s) => s.index));
                for (const s of resumeChunk.segments) {
                  if (!seen.has(s.index)) segInitial.push(s);
                }
              }
            }

            // Ensure targetBook has chapter skeletons matching the full outline
            const baseMeta = (segData.bookMeta as Book | undefined) || book;
            const byChapter = new Map<number, BookSegmentItem[]>();
            segInitial.forEach((s) => {
              const arr = byChapter.get(s.chapterIndex) || [];
              arr.push(s);
              byChapter.set(s.chapterIndex, arr);
            });
            const hydratedChapters: Chapter[] = segOutline.map((o) => {
              const existing = book.chapters?.find((c) => c.id === o.id);
              if (existing?.content?.trim()) return existing;
              const segs = (byChapter.get(o.index) || []).sort((a, b) => a.index - b.index);
              return {
                id: o.id,
                title: o.title,
                content: segs.map((s) => s.text).filter(Boolean).join('\n\n'),
              };
            });
            targetBook = { ...baseMeta, chapters: hydratedChapters };
          }
        }
      } catch {
        // Fall back cleanly to full book object if already loaded
      }
    }

    const hasReadableText =
      segTotal > 0 ||
      (targetBook.chapters && targetBook.chapters.length > 0 && targetBook.chapters.some(ch => ch.content && ch.content.trim().length > 0));

    if (hasReadableText) {
      readerReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      let shelfItem = serverProgress || shelf.find(item => item.bookId === targetBook.id);
      if (!shelfItem) shelfItem = await ensureShelfForReading(targetBook) || undefined;
      const savedChapterIndex = shelfItem?.lastReadChapterId
        ? targetBook.chapters.findIndex(chapter => chapter.id === shelfItem!.lastReadChapterId)
        : -1;
      const legacyProgressIndex = shelfItem?.progress
        ? Math.min(targetBook.chapters.length - 1, Math.max(0, Math.round((shelfItem.progress / 100) * targetBook.chapters.length) - 1))
        : 0;
      setSegmentedReaderMeta(
        segOutline.length > 0
          ? {
              bookId: targetBook.id,
              outline: segOutline,
              initialSegments: segInitial,
              totalSegments: segTotal,
              initialSegmentIndex: shelfItem?.lastReadSegmentIndex,
              initialScrollRatio: shelfItem?.lastReadScrollRatio,
              initialPageNumber: shelfItem?.lastReadPage,
            }
          : null
      );
      setReaderSessionId((k) => k + 1);
      setReadingBook(targetBook);
      const resolvedChapter =
        typeof overrideChapterIndex === 'number' &&
        overrideChapterIndex >= 0 &&
        overrideChapterIndex < targetBook.chapters.length
          ? overrideChapterIndex
          : savedChapterIndex >= 0
            ? savedChapterIndex
            : legacyProgressIndex;
      setActiveChapterIndex(resolvedChapter);
      setAiExplanation(null);
      setAiCitation(null);
      setAiReadingNotice(null);
      setAiAnswerReady(false);
      setAiNoteSaved(false);
      setAiSaveMessage(null);
      setSelectedText('');
      setAnnotationNote('');
      return;
    }
    // 无服务端文字的 EPUB：先提取正文文字进 AppleBookReader（与所有书同一个阅读器）；
    // 提取失败（图片版/固定版式等）才退回 epub.js 阅读器兜底。
    if (resolvedEpubUrl) {
      setReaderNotice('正在把这本 EPUB 转成电子书，请稍等…');
      try {
        const extracted = await extractEpubUrlToChapters(resolvedEpubUrl, {
          bookId: book.id.startsWith('local_') ? undefined : book.id,
          fallbackTitle: book.title,
          onProgress: (m) => { if (mountedRef.current) setReaderNotice(m); },
        });
        if (extracted.chapters.some((c) => c.content.trim().length > 40)) {
          let convertedBook: Book | null = null;
          if (!book.id.startsWith('local_') && !book.id.startsWith('daily_') && !book.id.startsWith('intel_')) {
            try {
              const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/ebook-chapters`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...libraryAuthHeaders() },
                body: JSON.stringify({ chapters: extracted.chapters, language: extracted.language }),
              });
              const data = await res.json();
              if (res.ok && data?.success && data.book) convertedBook = data.book as Book;
            } catch { /* 保存失败也用本地章节直接读 */ }
          }
          if (!convertedBook) {
            convertedBook = {
              ...book,
              formatType: 'text',
              language: extracted.language,
              chapters: extracted.chapters,
            };
          }
          if (!mountedRef.current) return;
          setReaderNotice(null);
          setBooks((prev) =>
            prev.some((b) => b.id === convertedBook!.id)
              ? prev.map((b) => (b.id === convertedBook!.id ? convertedBook! : b))
              : [convertedBook!, ...prev]
          );
          setShelf((prev) =>
            prev.map((item) => (item.bookId === convertedBook!.id ? { ...item, book: convertedBook! } : item))
          );
          await openReader(convertedBook, overrideChapterIndex);
          return;
        }
      } catch { /* 提取失败走下面的 epub.js 阅读器兜底 */ }
      if (!mountedRef.current) return;
      setReaderNotice(null);
      const epubBook = book.epubUrl ? book : { ...book, epubUrl: resolvedEpubUrl };
      if (!book.id.startsWith('local_') && !shelf.some((item) => item.bookId === book.id)) {
        const serverItem = await fetchServerReadingProgress(book.id);
        if (serverItem && mountedRef.current) {
          setShelf((prev) =>
            prev.some((i) => i.bookId === book.id)
              ? prev.map((i) => (i.bookId === book.id ? { ...serverItem, book: epubBook } : i))
              : [{ ...serverItem, book: epubBook }, ...prev]
          );
        }
      }
      setReaderSessionId((k) => k + 1);
      setReadingEpub(epubBook);
      await ensureShelfForReading(epubBook);
      return;
    }

    // 无服务端文字的原始 PDF：先走整本转换管线转成章节，再进 AppleBookReader；
    // 转换失败（扫描件无文字等）才退回 PdfDocumentViewer 兜底。
    if (pdfUrl) {
      setReaderNotice('正在把这本 PDF 转成电子书，请稍等…');
      try {
        // Library 2.0: persist partial conversions as they land (throttled),
        // so reopening the book shows converted-so-far text immediately.
        let lastPartialSaveAt = 0;
        let lastPartialSavePages = 0;
        const result = await convertPdfUrlToEbook(pdfUrl, book.title, {
          maxAutoOcrPages: 20,
          onProgress: (p) => { if (mountedRef.current) setReaderNotice(p.message); },
          onBatchReady: (partialChapters, donePages) => {
            if (book.id.startsWith('local_') || book.id.startsWith('daily_') || book.id.startsWith('intel_')) return;
            if (!partialChapters.some((c) => c.content && c.content.trim().length > 40)) return;
            const now = Date.now();
            if (donePages - lastPartialSavePages < 3 && now - lastPartialSaveAt < 2000) return;
            lastPartialSaveAt = now;
            lastPartialSavePages = donePages;
            void fetch(`/api/library/books/${encodeURIComponent(book.id)}/ebook-chapters`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...libraryAuthHeaders() },
              body: JSON.stringify({ chapters: partialChapters }),
            }).catch(() => { /* partial save is best-effort */ });
          },
        });
        if (result.chapters.some((c) => c.content && c.content.trim().length > 40)) {
          let convertedBook: Book | null = null;
          if (!book.id.startsWith('local_') && !book.id.startsWith('daily_') && !book.id.startsWith('intel_')) {
            try {
              const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/ebook-chapters`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...libraryAuthHeaders() },
                body: JSON.stringify({
                  chapters: result.chapters,
                  language: result.language,
                  coverImageBase64: result.coverImage,
                  pageCount: result.pageCount,
                }),
              });
              const data = await res.json();
              if (res.ok && data?.success && data.book) convertedBook = data.book as Book;
            } catch { /* 保存失败也用本地章节直接读 */ }
          }
          if (!convertedBook) {
            convertedBook = {
              ...book,
              formatType: 'text',
              language: result.language,
              coverImage: result.coverImage || book.coverImage,
              chapters: result.chapters,
            };
          }
          if (!mountedRef.current) return;
          setReaderNotice(null);
          setBooks((prev) =>
            prev.some((b) => b.id === convertedBook!.id)
              ? prev.map((b) => (b.id === convertedBook!.id ? convertedBook! : b))
              : [convertedBook!, ...prev]
          );
          setShelf((prev) =>
            prev.map((item) => (item.bookId === convertedBook!.id ? { ...item, book: convertedBook! } : item))
          );
          await openReader(convertedBook, overrideChapterIndex);
          return;
        }
      } catch { /* 转换失败走下面的 PDF 查看器兜底 */ }
      if (!mountedRef.current) return;
      // 体面降级：说明为什么没进纸面阅读器（多为扫描件识别未成功），查看器里可点「整本转换」重试。
      setReaderNotice('这本 PDF 没能转成电子书文字（多为扫描件且文字识别未成功），先用原版查看器打开；可在查看器里点「整本转换」重试，或逐页用 AI 讲解/翻译。');
      const shelfItem = shelf.find(item => item.bookId === book.id) || (await fetchServerReadingProgress(book.id)) || undefined;
      const localSaved = loadBookProgress(`book:${book.id}`);
      const useLocalNewer =
        localSaved?.pageNumber &&
        localSaved.pageNumber >= 1 &&
        isTimestampNewer(localSaved.updatedAt, shelfItem?.updatedAt);
      const restoredPage = useLocalNewer
        ? localSaved.pageNumber
        : shelfItem?.lastReadPage || localSaved?.pageNumber;
      setPdfReader({
        url: pdfUrl,
        title: book.title,
        sourceUrl: book.sourceUrl || book.externalReadUrl || pdfUrl,
        bookId: book.id,
        initialPage: restoredPage,
      });
      await ensureShelfForReading(book);
      return;
    }

    const txt = typeof (book as any)?.textUrl === 'string' && /^https?:\/\//i.test((book as any).textUrl) ? (book as any).textUrl : null;
    if (txt) {
      const proxied = `/api/library/pdf-stream?url=${encodeURIComponent(txt)}&filename=${encodeURIComponent(book.title)}&ext=txt`;
      setPdfReader({ url: proxied, title: book.title, sourceUrl: book.sourceUrl || book.externalReadUrl || txt, bookId: book.id });
      await ensureShelfForReading(book);
      return;
    }
    const embed = getBookEmbedUrl(book as any);
    if (embed) { setWebReader({ url: embed.url, title: book.title, sourceUrl: book.sourceUrl || book.externalReadUrl, label: embed.label }); await ensureShelfForReading(book); return; }
    if (book.id.startsWith('daily_')) {
      setView('home');
      void handleUnifiedSearch(book.title);
      return;
    }
    setReaderNotice('该书籍当前没有可在站内阅读的全文（可能仅有元数据/受版权限制/需在来源站点借阅或登录）。请使用“资源来源/官方来源”在合法来源查看。');
  };

  // List/shelf endpoints return metadata only, so fetch the full book
  // (with chapter bodies) before showing the detail view or opening the reader.
  const loadFullBook = async (bookId: string): Promise<Book | null> => {
    try {
      const res = await fetch(`/api/library/books/${bookId}`, { headers: libraryAuthHeaders() });
      const data = await res.json();
      if (!data.success || !data.book) return null;
      setAnnotations(Array.isArray(data.annotations) ? data.annotations : []);
      return data.book as Book;
    } catch {
      return null;
    }
  };

  // ONE LIBRARY INTELLIGENCE：智能书库点开一本书 → 桥接到现有阅读器。
  // 两套编号（library.db doc id vs 旧 Book id）映射：第 4 批起先按 id/书名找旧书
  // （找到走原有阅读链路）；找不到就直读 library.db 的章节+chunk 原文组装 Book
  // 打开阅读器，智能书库新传的书也能打开原文。两种路径都记下 intelReaderDocId，
  // 阅读时选中文字走 SelectionAiBar（智能书库解释接口）。
  const openIntelDoc = async (docId: string, locator?: Record<string, unknown>) => {
    try {
      const doc = await libraryIntelApi.getDoc(docId);
      const pool: Book[] = [...shelf.map((item) => item.book), ...books];
      const norm = (s: string) => s.trim().toLowerCase();
      const docTitle = norm(doc.title || '');
      const match =
        pool.find((b) => b.id === docId) ||
        (docTitle ? pool.find((b) => norm(b.title || '') === docTitle) : undefined);
      const chapterIndex =
        typeof locator?.chapterIndex === 'number' ? (locator.chapterIndex as number) : undefined;
      if (match) {
        setIntelReaderDocId(docId);
        await openReader(match, chapterIndex);
        return;
      }
      const content = await libraryIntelApi.getReaderContent(docId);
      const chapters = content.chapters
        .filter((c) => c.text.trim().length > 0)
        .map((c) => ({ id: c.id, title: c.title || '正文', content: c.text }));
      if (chapters.length === 0) {
        setReaderNotice(
          doc.status === 'needs_ocr'
            ? '这本书是扫描件，还没识别文字；在智能书库里点「识别文字」后就能打开原文。'
            : '这本书还没有可读的正文（可能还在入库或入库失败），暂时打不开原文。'
        );
        return;
      }
      const intelBook: Book = {
        id: `intel_${docId}`,
        title: content.document.title || doc.title || '未命名',
        author: content.document.author || doc.author || '',
        category: 'literature',
        language: content.document.language || 'zh',
        source: 'Open Access',
        description: '',
        readProgress: 0,
        chapters,
        formatType: 'text',
        textAvailability: 'full_text',
      };
      setIntelReaderDocId(docId);
      await openReader(intelBook, chapterIndex);
    } catch {
      setReaderNotice('打开这本书失败了，稍后再试。');
    }
  };

  const openBookDetail = async (book: Book) => {
    setSelectedBook(book);
    setView('detail');
    if (book.id.startsWith('daily_')) return;
    const full = await loadFullBook(book.id);
    if (full) setSelectedBook(full);
  };

  const openShelfBook = async (book: Book) => {
    // Segmented openReader fetches outline + first window directly without waiting for full book download
    await openReader(book);
  };

  const revokeActiveBlobUrl = useCallback(() => {
    if (activeBlobUrlRef.current) {
      try {
        URL.revokeObjectURL(activeBlobUrlRef.current);
      } catch {}
      activeBlobUrlRef.current = null;
    }
  }, []);

  const closeReader = () => {
    stopSpeaking();
    setReadingBook(null);
    setSegmentedReaderMeta(null);
    setIsAnnotationDrawerOpen(false);
    setIntelReaderDocId(null);
    setIntelSelection(null);
    setIntelAnchor(null);
    revokeActiveBlobUrl();
  };

  // 智能书库阅读：监听选区 → SelectionAiBar（解释/提问/高亮/笔记/卡片走智能书库接口）
  useEffect(() => {
    if (!readingBook || !intelReaderDocId) return;
    let timer = 0;
    const onSelectionChange = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const sel = window.getSelection();
        const text = sel?.toString().trim() || '';
        if (!sel || sel.isCollapsed || text.length < 2) {
          setIntelSelection(null);
          return;
        }
        try {
          const rect = sel.getRangeAt(0).getBoundingClientRect();
          setIntelAnchor({ x: rect.left + rect.width / 2, y: rect.top });
        } catch {
          setIntelAnchor(null);
        }
        const chapter = readingBook.chapters[activeChapterIndex];
        setIntelSelection({
          text: text.slice(0, 4000),
          docId: intelReaderDocId,
          chapterId: chapter?.id,
          locator: { chapterIndex: activeChapterIndex },
        });
      }, 250);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [readingBook, intelReaderDocId, activeChapterIndex]);

  useEffect(() => {
    if (!readingBook) return;
    const returnFocus = readerReturnFocusRef.current;
    readerDialogRef.current?.focus();
    return () => {
      window.requestAnimationFrame(() => {
        if (returnFocus?.isConnected) returnFocus.focus();
      });
    };
  }, [readingBook?.id]);

  const handleReaderDialogKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeReader();
      return;
    }
    if (event.key !== 'Tab') return;
    const dialog = readerDialogRef.current;
    if (!dialog) return;
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled])'));
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const stopSpeaking = () => {
    stopExpressiveSpeech();
    setIsSpeaking(false);
  };

  const handleReadAloud = () => {
    const chapter = readingBook?.chapters[activeChapterIndex];
    if (!chapter) return;
    if (isSpeaking) { stopSpeaking(); return; }
    setIsSpeaking(true);
    void speakExpressively({
      text: chapter.content.slice(0, 600),
      lang: readingBook?.language || 'zh',
      module: 'library',
      emotion: 'storyteller',
      rate: 0.98,
      onEnd: () => setIsSpeaking(false),
      onError: () => setIsSpeaking(false),
    });
  };

  const handleReadSelection = () => {
    if (!selectedText) return;
    setIsSpeaking(true);
    void speakExpressively({
      text: selectedText.slice(0, 600),
      lang: readingBook?.language || 'zh',
      module: 'library',
      emotion: 'storyteller',
      rate: 0.98,
      onEnd: () => setIsSpeaking(false),
      onError: () => setIsSpeaking(false),
    });
  };

  const handleTextSelection = () => {
    const selection = window.getSelection();
    if (selection && selection.toString().trim().length > 3) {
      setSelectedText(selection.toString().trim());
      setAiExplanation(null);
      setAiCitation(null);
      setAiReadingNotice(null);
      setAiAnswerReady(false);
      setAiNoteSaved(false);
      setAiSaveMessage(null);
    }
  };

  const handleExplainSelection = async () => {
    if (!selectedText || !readingBook) return;
    const chapter = readingBook.chapters[activeChapterIndex];
    if (!chapter) return;
    setIsAiExplaining(true);
    setAiExplanation(null);
    setAiCitation(null);
    setAiReadingNotice(null);
    setAiAnswerReady(false);
    setAiNoteSaved(false);
    setAiSaveMessage(null);
    try {
      const res = await fetch(`/api/library/books/${encodeURIComponent(readingBook.id)}/ai-reading`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapterId: chapter.id, selectedText, replyLanguage: lang })
      });
      const data = await res.json();
      setAiCitation(data.citation || null);
      setAiReadingNotice(data.notice || null);
      if (data.success && data.message) {
        setAiExplanation(data.message.content);
        setAiAnswerReady(true);
      } else {
        setAiExplanation(data.error || '无法核验当前正文，未生成 AI 解读。');
      }
    } catch (err: any) {
      setAiExplanation(`请求出错: ${err.message}`);
    } finally {
      setIsAiExplaining(false);
    }
  };

  const handleSaveAnnotation = async () => {
    if (!readingBook || !selectedText || savingAnnotationRef.current) return;
    savingAnnotationRef.current = true;
    const currentChapter = readingBook.chapters[activeChapterIndex];
    const saveAiKnowledgeNote = !!(aiCitation && aiExplanation && aiAnswerReady && !aiNoteSaved);
      if (saveAiKnowledgeNote && !currentUser) {
        setAiSaveMessage('登录后才能将带来源的 AI 解读保存为仅自己可见的知识笔记；当前解读尚未保存。');
        return;
      }
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      let res: Response;
      try {
        res = await fetch(saveAiKnowledgeNote
          ? `/api/library/books/${readingBook.id}/knowledge-notes`
          : `/api/library/books/${readingBook.id}/annotations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(saveAiKnowledgeNote ? libraryAuthHeaders() : {}) },
          body: JSON.stringify({
            chapterId: currentChapter?.id || 'ch1',
            selectedText,
            note: annotationNote,
            aiExplanation: aiExplanation || undefined
          }),
          signal: controller.signal
        });
      } finally {
        clearTimeout(timeout);
      }
      const data = await res.json();
      if (data.success && data.annotation) {
        setAnnotations(prev => [data.annotation, ...prev]);
        setAnnotationNote('');
        if (!saveAiKnowledgeNote) {
          setSelectedText('');
          setAiExplanation(null);
          setAiCitation(null);
          setAiReadingNotice(null);
          setAiAnswerReady(false);
          setAiNoteSaved(false);
        }
        if (saveAiKnowledgeNote) setAiNoteSaved(true);
        setAiSaveMessage(saveAiKnowledgeNote ? '已保存为仅自己可见、带来源引用的知识笔记。' : null);
      } else {
        setAiSaveMessage(data.error || '保存笔记失败。');
      }
    } catch (e) {
      setAiSaveMessage(`保存笔记失败: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      savingAnnotationRef.current = false;
    }
  };

  // =========================================================================
  // Bookshelf actions
  // =========================================================================
  const addToShelf = async (book: Book, status: BookshelfStatus = 'want_to_read') => {
    try {
      const res = await fetch('/api/library/shelf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...libraryAuthHeaders() },
        body: JSON.stringify({ bookId: book.id, status })
      });
      const data = await res.json();
      if (data.success) {
        setShelf(prev => {
          const exists = prev.find(i => i.bookId === book.id);
          const entry = { ...data.item, book };
          return exists ? prev.map(i => (i.bookId === book.id ? entry : i)) : [...prev, entry];
        });
      }
    } catch (e) {
      console.error(e);
    }
  };

  const removeFromShelf = async (bookId: string) => {
    try {
      await fetch(`/api/library/shelf/${encodeURIComponent(bookId)}`, {
        method: 'DELETE',
        headers: libraryAuthHeaders()
      });
      setShelf(prev => prev.filter(i => i.bookId !== bookId));
    } catch (e) {
      console.error(e);
    }
  };

  const saveShelfReadingState = async (book: Book, chapterIndex: number, requestedProgress?: number) => {
    const chapter = book.chapters[chapterIndex];
    if (!chapter) return;
    if (!shelf.some(item => item.bookId === book.id)) {
      await ensureShelfForReading(book);
    }
    const progress = requestedProgress ?? Math.min(99, Math.round(((chapterIndex + 1) / book.chapters.length) * 100));
    try {
      const res = await fetch(`/api/library/shelf/${encodeURIComponent(book.id)}/reading-state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...libraryAuthHeaders() },
        body: JSON.stringify({ chapterId: chapter.id, progress })
      });
      const data = await res.json();
      if (data.success && data.item) {
        setShelf(prev => {
          const bookRef = prev.find(item => item.bookId === book.id)?.book || book;
          const entry = { ...data.item, book: bookRef };
          return prev.some(item => item.bookId === book.id) ? prev.map(item => item.bookId === book.id ? entry : item) : [...prev, entry];
        });
      }
    } catch (e) {
      console.error(e);
    }
  };

  // Register online reconnect listener & flush any queued offline reading records
  useEffect(() => {
    ensureOfflineProgressSyncListener();
    void flushPendingProgressSync(libraryAuthHeaders());
    const onOnline = () => {
      void flushPendingProgressSync(libraryAuthHeaders());
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [currentUser?.id]);

  const saveEpubProgress = async (
    bookId: string,
    progress: number,
    cfi: string,
    ownerId?: string,
    keepalive?: boolean
  ) => {
    const clientUpdatedAt = new Date().toISOString();
    // Always reflect live reading progress in local shelf state (including guest / local sessions)
    if (!keepalive && mountedRef.current) {
      setShelf((prev) =>
        prev.map((item) =>
          item.bookId === bookId
            ? { ...item, progress, lastReadEpubCfi: cfi, updatedAt: clientUpdatedAt }
            : item
        )
      );
    }
    if (!ownerId || currentUser?.id !== ownerId || bookId.startsWith('local_')) return;
    if (!keepalive && !shelf.some(item => item.bookId === bookId && item.userId === ownerId)) {
      const book = readingEpub?.id === bookId ? readingEpub : selectedBook?.id === bookId ? selectedBook : books.find(b => b.id === bookId);
      if (book) await ensureShelfForReading(book);
    }
    const endpoint = `/api/library/shelf/${encodeURIComponent(bookId)}/epub-reading-state`;
    const reqBody = { progress, cfi, ownerId, clientUpdatedAt };
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...libraryAuthHeaders() },
        body: JSON.stringify(reqBody),
        keepalive: Boolean(keepalive),
      });
      if (!res.ok) {
        queuePendingProgressSync({ bookId, kind: 'epub', endpoint, body: { progress, cfi, ownerId }, clientUpdatedAt });
        return;
      }
      if (!keepalive) {
        const data = await res.json();
        if (data.success && data.item && mountedRef.current) {
          setShelf(prev => {
            const bookRef = prev.find(item => item.bookId === bookId)?.book || readingEpub || selectedBook || books.find(b => b.id === bookId);
            if (!bookRef) return prev;
            const entry = { ...data.item, book: bookRef };
            return prev.some(item => item.bookId === bookId) ? prev.map(item => item.bookId === bookId ? entry : item) : [...prev, entry];
          });
        }
      }
    } catch (e) {
      queuePendingProgressSync({ bookId, kind: 'epub', endpoint, body: { progress, cfi, ownerId }, clientUpdatedAt });
      if (!keepalive) console.error(e);
    }
  };

  // Unified server-side reading progress persistence (works for authenticated users & guests, text & PDF books)
  // Includes clientUpdatedAt conflict protection and offline retry queueing on network failure.
  const saveReadingProgressToServer = useCallback(
    async (
      bookId: string,
      payload: {
        progress: number;
        chapterId?: string;
        pageNumber?: number;
        totalPages?: number;
        scrollRatio?: number;
        segmentIndex?: number;
        keepalive?: boolean;
      },
      bookRefFallback?: Book
    ) => {
      if (!bookId) return;
      const clientUpdatedAt = new Date().toISOString();
      const endpoint = `/api/library/books/${encodeURIComponent(bookId)}/reading-progress`;
      const bodyObj = {
        progress: payload.progress,
        chapterId: payload.chapterId,
        pageNumber: payload.pageNumber,
        totalPages: payload.totalPages,
        scrollRatio: payload.scrollRatio,
        segmentIndex: payload.segmentIndex,
        clientUpdatedAt,
      };
      const bodyStr = JSON.stringify(bodyObj);

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...libraryAuthHeaders() },
          body: bodyStr,
          keepalive: Boolean(payload.keepalive),
        });
        if (!res.ok) {
          queuePendingProgressSync({ bookId, kind: 'book', endpoint, body: bodyObj, clientUpdatedAt });
          return;
        }
        if (!payload.keepalive) {
          const data = await res.json();
          if (data?.success && data.item && mountedRef.current) {
            setShelf(prev => {
              const existingBook =
                prev.find(i => i.bookId === bookId)?.book ||
                bookRefFallback ||
                books.find(b => b.id === bookId);
              if (!existingBook) return prev;
              const entry = { ...data.item, book: existingBook };
              return prev.some(i => i.bookId === bookId)
                ? prev.map(i => (i.bookId === bookId ? entry : i))
                : [entry, ...prev];
            });
          }
        }
      } catch (e) {
        queuePendingProgressSync({ bookId, kind: 'book', endpoint, body: bodyObj, clientUpdatedAt });
        if (!payload.keepalive) console.error(e);
      }
    },
    [books]
  );

  const saveProgress = async (
    progress: number,
    chapterIdOverride?: string,
    detail?: ReadingProgressDetail
  ) => {
    if (!readingBook) return;
    if (!detail?.keepalive && savingProgressRef.current) return;
    if (!detail?.keepalive) savingProgressRef.current = true;
    const chapter = chapterIdOverride
      ? readingBook.chapters.find(c => c.id === chapterIdOverride) || readingBook.chapters[activeChapterIndex]
      : readingBook.chapters[activeChapterIndex];
    try {
      await saveReadingProgressToServer(
        readingBook.id,
        {
          progress,
          chapterId: chapterIdOverride || chapter?.id,
          pageNumber: detail?.pageNumber,
          totalPages: detail?.totalPages,
          scrollRatio: detail?.scrollRatio,
          segmentIndex: detail?.segmentIndex,
          keepalive: detail?.keepalive,
        },
        readingBook
      );
    } finally {
      if (!detail?.keepalive) savingProgressRef.current = false;
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.();
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.();
      setIsFullscreen(false);
    }
  };

  // =========================================================================
  // Universal Instant-Open File / Software / Document Importer
  // Opens immediately in <150ms for PDF, EPUB, Word, HTML, CSV, Code, Archives & Binaries,
  // then persists cleanly to the bookshelf in the background without blocking or remounting.
  // =========================================================================
  const handleImportLocalFile = useCallback(async (file: File, opts?: { silent?: boolean }) => {
    if (!file) return;
    const rawName = file.name || '未命名文件';
    setReaderNotice(null);
    setPdfImportState(null);

    try {
      const parsed = await parseFileForInstantLibrary(file);
      const tempBook = parsed.book;
      const tempId = tempBook.id;

      // Revoke any previous ephemeral local object URL before launching new instant session
      if (activeBlobUrlRef.current && activeBlobUrlRef.current !== parsed.blobUrl) {
        try {
          URL.revokeObjectURL(activeBlobUrlRef.current);
        } catch {}
      }
      activeBlobUrlRef.current = parsed.blobUrl || null;

      // Optimistically show in catalog & shelf right away
      const optimisticShelfEntry: BookShelfItem & { book: Book } = {
        id: `shelf_${tempId}`,
        userId: currentUser?.id || 'guest',
        bookId: tempId,
        status: 'reading',
        progress: 0,
        savedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        book: tempBook,
      };
      setBooks((prev) => [tempBook, ...prev.filter((b) => b.id !== tempId)]);
      setShelf((prev) => [optimisticShelfEntry, ...prev.filter((i) => i.bookId !== tempId)]);

      // 统一阅读器：导入的 PDF / EPUB 也先转成文字章节进 AppleBookReader，
      // 与正在读的书同一个阅读器、同一个样子；只有转换不出文字时才退回旧查看器兜底。
      // (Previously PDF imports went straight to PdfDocumentViewer and EPUB
      // imports straight to EpubReader, bypassing the unified reader entirely.)
      let importChapters: Chapter[] = parsed.chapters;
      let importCleanPages = 0;
      let importPageCount = 0;
      let importCover: string | undefined;
      let importLang: string = parsed.detectedLanguage;
      const openInPaperReader = (paperBook: Book) => {
        setBooks((prev) => [paperBook, ...prev.filter((b) => b.id !== tempId && b.id !== paperBook.id)]);
        setShelf((prev) => prev.map((i) => (i.bookId === tempId ? { ...i, book: paperBook } : i)));
        if (opts?.silent) return;
        setPdfReader(null);
        setReadingEpub(null);
        setSegmentedReaderMeta(null);
        setReadingBook(paperBook);
        setActiveChapterIndex(0);
        setSelectedText('');
        setAiExplanation(null);
        setAiCitation(null);
        setAiReadingNotice(null);
        setAiAnswerReady(false);
        setAiNoteSaved(false);
        setAiSaveMessage(null);
        setAnnotationNote('');
      };

      setReaderSessionId((k) => k + 1);
      if (parsed.kind === 'pdf' && parsed.blobUrl) {
        setPdfImportState({
          filename: rawName,
          stage: 'analyzing',
          currentPage: 0,
          totalPages: 0,
          message: '正在把这本 PDF 转成电子书…',
        });
        let opened = false;
        try {
          const buf = await file.arrayBuffer();
          const loadingTask = getDocument({
            data: new Uint8Array(buf),
            cMapUrl: '/pdfjs-assets/cmaps/',
            cMapPacked: true,
            standardFontDataUrl: '/pdfjs-assets/standard_fonts/',
            wasmUrl: '/pdfjs-assets/wasm/',
            iccUrl: '/pdfjs-assets/iccs/',
          });
          const pdfDoc = await loadingTask.promise;
          try {
            importPageCount = pdfDoc.numPages || 0;
            // Library 2.0 incremental delivery: hash the file for the server
            // per-page OCR cache, and open the paper reader as soon as the
            // first converted batch has real text (read while converting).
            const importFileHash = await computeFileHash(buf);
            let partialOpened = false;
            let lastPartialPages = 0;
            const result = await convertPdfDocumentToEbook(pdfDoc, tempBook.title, {
              maxAutoOcrPages: 20,
              fileHash: importFileHash || undefined,
              onProgress: (p) => {
                if (!mountedRef.current) return;
                setPdfImportState({
                  filename: rawName,
                  stage: p.stage,
                  currentPage: p.currentPage,
                  totalPages: p.totalPages,
                  message: p.message,
                  coverPreview: importCover,
                });
              },
              onBatchReady: (partialChapters, donePages) => {
                if (!mountedRef.current) return;
                if (!partialChapters.some((c) => c.content && c.content.trim().length > 40)) return;
                importChapters = partialChapters as Chapter[];
                if (!partialOpened) {
                  partialOpened = true;
                  opened = true;
                  openInPaperReader({
                    ...tempBook,
                    formatType: 'text',
                    chapters: partialChapters as Chapter[],
                  });
                  lastPartialPages = donePages;
                  return;
                }
                // Throttle in-place chapter refreshes (every ≥3 new pages).
                if (donePages - lastPartialPages < 3) return;
                lastPartialPages = donePages;
                setReadingBook((cur) =>
                  cur && cur.id === tempId ? { ...cur, chapters: partialChapters as Chapter[] } : cur
                );
              },
            });
            importCover = result.coverImage;
            importCleanPages = result.cleanPages + result.ocrPages;
            importLang = result.language;
            if (result.chapters.some((c) => c.content && c.content.trim().length > 40)) {
              importChapters = result.chapters;
              if (partialOpened) {
                // Already reading the partial conversion: refresh chapters in
                // place without remounting the reader or losing position.
                setReadingBook((cur) =>
                  cur && cur.id === tempId
                    ? { ...cur, language: result.language, coverImage: result.coverImage || cur.coverImage, chapters: result.chapters }
                    : cur
                );
                opened = true;
              } else {
              openInPaperReader({
                ...tempBook,
                formatType: 'text',
                language: result.language,
                coverImage: result.coverImage || tempBook.coverImage,
                chapters: result.chapters,
              });
              opened = true;
              }
            }
          } finally {
            void loadingTask.destroy().catch(() => {});
          }
        } catch {
          // Conversion failure falls through to the original PDF viewer below.
        }
        setPdfImportState(null);
        if (!opened && !opts?.silent) {
          setReadingBook(null);
          setReadingEpub(null);
          setPdfReader({
            url: parsed.blobUrl,
            title: tempBook.title,
            bookId: tempId,
            initialPage: 1,
          });
          setReaderNotice('这本 PDF 没能转成电子书文字（多为扫描件且文字识别未成功），先用原版查看器打开；可在查看器里点「整本转换」重试。');
        }
      } else if (parsed.kind === 'epub' && parsed.blobUrl) {
        setPdfImportState({
          filename: rawName,
          stage: 'reading',
          currentPage: 0,
          totalPages: 0,
          message: '正在把这本 EPUB 转成电子书…',
        });
        let opened = false;
        try {
          const extracted = await extractEpubArrayBufferToChapters(
            await file.arrayBuffer(),
            tempBook.title,
            (m) => {
              if (!mountedRef.current) return;
              setPdfImportState({ filename: rawName, stage: 'reading', currentPage: 0, totalPages: 0, message: m });
            }
          );
          if (extracted.chapters.some((c) => c.content.trim().length > 40)) {
            importChapters = extracted.chapters;
            importLang = extracted.language;
            openInPaperReader({
              ...tempBook,
              formatType: 'text',
              language: extracted.language,
              chapters: extracted.chapters,
            });
            opened = true;
          }
        } catch {
          // Extraction failure falls through to the epub.js reader below.
        }
        setPdfImportState(null);
        if (!opened && !opts?.silent) {
          setPdfReader(null);
          setReadingBook(null);
          setReadingEpub(tempBook);
        }
      } else {
        openInPaperReader(tempBook);
      }

      // Persist to server bookshelf in the background without blocking or remounting the open reader.
      // Converted chapters ride along so the server book has real text and the
      // segments endpoint can serve it in the unified reader on every reopen.
      void (async () => {
        try {
          let coverImageBase64: string | undefined = importCover;
          let pageCount = importPageCount || importChapters.length || 1;

          if (parsed.kind === 'pdf' && !coverImageBase64) {
            try {
              const buf = await file.arrayBuffer();
              const loadingTask = getDocument({
                data: new Uint8Array(buf),
                cMapUrl: '/pdfjs-assets/cmaps/',
                cMapPacked: true,
                standardFontDataUrl: '/pdfjs-assets/standard_fonts/',
                wasmUrl: '/pdfjs-assets/wasm/',
                iccUrl: '/pdfjs-assets/iccs/',
              });
              const pdfDoc = await loadingTask.promise;
              try {
                pageCount = pdfDoc.numPages || 1;
                coverImageBase64 = await renderPdfPageToJpegDataUrl(pdfDoc, 1, 0.45);
              } finally {
                void loadingTask.destroy().catch(() => {});
              }
            } catch {
              // Cover extraction is purely enhancement; never fail background save
            }
          }

          // Skip raw binary base64 upload if file exceeds 46MB (JSON 65MB limit); chapters/metadata still persist cleanly
          const canSendRawBase64 = file.size <= 46 * 1024 * 1024;
          if (!canSendRawBase64 && importChapters.length === 0) {
            if (mountedRef.current) {
              setReaderNotice(`「${rawName}」已在本机秒开阅读（文件超过 46MB，暂仅本地直读，不上传原文件至云端）。`);
            }
            return;
          }

          const fileBase64 = canSendRawBase64 ? await parsed.uploadBase64Promise : undefined;
          const res = await fetch('/api/library/upload-pdf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...libraryAuthHeaders() },
            body: JSON.stringify({
              filename: rawName,
              title: tempBook.title,
              author: tempBook.author,
              description: tempBook.description,
              language: importLang,
              category: tempBook.category,
              fileBase64,
              chapters: importChapters,
              coverImageBase64,
              pageCount,
              cleanPages: importCleanPages > 0 ? importCleanPages : Math.max(1, importChapters.length || pageCount),
            }),
          });
          const data = await res.json();
          if (!res.ok || !data?.success || !data.book || !mountedRef.current) return;

          const savedBook: Book = data.book;
          setBooks((prev) => [
            savedBook,
            ...prev.filter((b) => b.id !== tempId && b.id !== savedBook.id),
          ]);
          setShelf((prev) => {
            const withoutTemp = prev.filter((i) => i.bookId !== tempId && i.bookId !== savedBook.id);
            const entry: BookShelfItem & { book: Book } = {
              id: `shelf_${savedBook.id}`,
              userId: currentUser?.id || 'guest',
              bookId: savedBook.id,
              status: 'reading',
              progress: 0,
              savedAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              book: savedBook,
            };
            return [entry, ...withoutTemp];
          });

          // Seamlessly hand off bookId while keeping stable readerSessionId / blobUrl so reader NEVER remounts
          setPdfReader((cur) => (cur && cur.bookId === tempId ? { ...cur, bookId: savedBook.id } : cur));
          setReadingEpub((cur) =>
            cur && cur.id === tempId
              ? { ...savedBook, epubUrl: cur.epubUrl }
              : cur
          );
          setReadingBook((cur) =>
            cur && cur.id === tempId
              ? { ...cur, id: savedBook.id, coverImage: savedBook.coverImage || cur.coverImage }
              : cur
          );
        } catch {
          // Instant local reading remains uninterrupted even when offline or transient network error occurs
        }
      })();
    } catch (err: any) {
      if (mountedRef.current) {
        setPdfImportState({
          filename: rawName,
          stage: 'error',
          currentPage: 0,
          totalPages: 0,
          message: '文件读取未能完成',
          error: err?.message || '读取本地文件时发生异常，请重试。',
        });
      }
    }
  }, [currentUser?.id]);

  // ONE Library rebuild: multi-file import queue (sequential, per-file status, retry, duplicate skip)
  type ImportQueueItem = {
    id: string;
    file: File;
    name: string;
    status: 'waiting' | 'importing' | 'done' | 'failed' | 'duplicate';
    error?: string;
  };
  const [importQueue, setImportQueue] = useState<ImportQueueItem[]>([]);
  const importQueueRef = useRef<ImportQueueItem[]>([]);
  const importRunningRef = useRef(false);

  const runImportQueue = useCallback(async () => {
    if (importRunningRef.current) return;
    importRunningRef.current = true;
    try {
      for (;;) {
        const next = importQueueRef.current.find((i) => i.status === 'waiting');
        if (!next) break;
        const update = (patch: Partial<ImportQueueItem>) => {
          importQueueRef.current = importQueueRef.current.map((i) => (i.id === next.id ? { ...i, ...patch } : i));
          setImportQueue(importQueueRef.current);
        };
        update({ status: 'importing' });
        try {
          await handleImportLocalFile(next.file, { silent: true });
          update({ status: 'done' });
        } catch (err: any) {
          update({ status: 'failed', error: err?.message || '导入失败' });
        }
      }
    } finally {
      importRunningRef.current = false;
    }
  }, [handleImportLocalFile]);

  const enqueueImports = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      if (files.length === 1) {
        void handleImportLocalFile(files[0]);
        return;
      }
      const existingTitles = new Set(
        books.map((b) => (b.title || '').trim().toLowerCase()).filter(Boolean)
      );
      const items: ImportQueueItem[] = files.map((file, idx) => {
        const derivedTitle = file.name.replace(/\.[^.]+$/, '').trim().toLowerCase();
        const dup = derivedTitle.length > 1 && existingTitles.has(derivedTitle);
        return {
          id: `imp_${Date.now()}_${idx}`,
          file,
          name: file.name,
          status: dup ? 'duplicate' : 'waiting',
          error: dup ? '已在书库中，已跳过' : undefined,
        };
      });
      importQueueRef.current = [...importQueueRef.current, ...items];
      setImportQueue(importQueueRef.current);
      void runImportQueue();
    },
    [books, handleImportLocalFile, runImportQueue]
  );

  const retryImportItem = useCallback(
    (id: string) => {
      importQueueRef.current = importQueueRef.current.map((i) =>
        i.id === id ? { ...i, status: 'waiting', error: undefined } : i
      );
      setImportQueue(importQueueRef.current);
      void runImportQueue();
    },
    [runImportQueue]
  );

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length > 0) enqueueImports(files);
  };

  const handleDropPdf = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length > 0) enqueueImports(files);
  };

  // =========================================================================
  // Derived data
  // =========================================================================
  const activeChapter: Chapter | undefined = readingBook?.chapters[activeChapterIndex];

  const featuredBook = useMemo(() => {
    return (
      books.find(
        (b) =>
          (b.category === 'romance' || b.category === 'modern_fiction') &&
          typeof b.coverImage === 'string' &&
          b.coverImage.startsWith('/assets/library/')
      ) ||
      books.find((b) => b.category === 'romance' || b.category === 'modern_fiction') ||
      books.find((b) => b.coverImage) ||
      books[0]
    );
  }, [books]);

  const mergedCatalogBooks = useMemo(() => {
    const out: Book[] = [];
    const seenIds = new Set<string>();
    const seenTitleCat = new Set<string>();

    const addBook = (b: Book) => {
      const titleKey = `${b.category}::${String(b.title || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff\u0600-\u06ff]+/g, '')}`;
      if (seenIds.has(b.id) || (titleKey.length > b.category.length + 3 && seenTitleCat.has(titleKey))) return;
      seenIds.add(b.id);
      seenTitleCat.add(titleKey);
      out.push(b);
    };

    for (const b of books) addBook(b);
    if (dailyCatalog?.disciplines) {
      for (const disc of Object.values(dailyCatalog.disciplines)) {
        for (const item of disc.books || []) {
          addBook(dailyItemToLibraryBook(item));
        }
      }
    }
    return out;
  }, [books, dailyCatalog]);

  const booksByCategory = (category: string) => mergedCatalogBooks.filter(b => b.category === category);

  const visibleHomeCatalogBooks = useMemo(() => {
    if (homeCategoryTab === 'all') return mergedCatalogBooks;
    return mergedCatalogBooks.filter((b) => b.category === homeCategoryTab);
  }, [mergedCatalogBooks, homeCategoryTab]);

  const activeCategoryTabs = useMemo(() => {
    const present = new Set<string>(mergedCatalogBooks.map((b) => b.category).filter(Boolean));
    if (dailyCatalog?.disciplines) {
      for (const k of Object.keys(dailyCatalog.disciplines)) present.add(k);
    }
    return CATEGORIES.filter((c) => present.has(c.id));
  }, [mergedCatalogBooks, dailyCatalog]);

  const continueReadingList = useMemo(() => {
    const items: Array<{
      key: string;
      title: string;
      author?: string;
      coverImage?: string;
      progressPct: number;
      subtitle: string;
      book?: Book;
      sourceUrl?: string;
    }> = [];
    const seen = new Set<string>();

    // Prefer server-synced shelf items currently in progress
    for (const entry of shelf) {
      if (!entry.book) continue;
      if (entry.progress > 0 || entry.status === 'reading') {
        seen.add(entry.book.id);
        seen.add(entry.book.title);
        const pageLabel = entry.lastReadPage
          ? `第 ${entry.lastReadPage}${entry.totalPages ? `/${entry.totalPages}` : ''} 页`
          : entry.book.formatType === 'text'
            ? '电子版'
            : '在读';
        items.push({
          key: `shelf:${entry.book.id}`,
          title: entry.book.title,
          author: entry.book.author,
          coverImage: entry.book.coverImage,
          progressPct: Math.max(1, Math.min(100, entry.progress || 1)),
          subtitle: `${pageLabel} · ${entry.progress || 0}%`,
          book: entry.book,
        });
      }
    }

    // Supplement with local recent reading history
    for (const rec of recentHistory) {
      if (seen.has(rec.title) || seen.has(rec.bookKey)) continue;
      seen.add(rec.title);
      const matched = books.find((b) => b.id === rec.bookKey || b.title === rec.title);
      items.push({
        key: rec.bookKey,
        title: rec.title,
        author: matched?.author,
        coverImage: matched?.coverImage,
        progressPct: rec.progressPct,
        subtitle: `第 ${rec.pageNumber}/${rec.totalPages} 页 · ${rec.progressPct}%`,
        book: matched,
        sourceUrl: rec.sourceUrl,
      });
    }

    return items.slice(0, 6);
  }, [shelf, recentHistory, books]);

  // Library 2.0 home sections — all derived from the reader's real data.
  const homeFavoriteBooks = useMemo(
    () => shelf.filter((i) => i.status === 'favorite' && i.book).map((i) => i.book!),
    [shelf]
  );
  const homeHistoryBooks = useMemo(() => {
    const seen = new Set<string>();
    const out: Book[] = [];
    for (const rec of recentHistory) {
      const matched = books.find((b) => b.id === rec.bookKey || b.title === rec.title);
      if (matched && !seen.has(matched.id)) {
        seen.add(matched.id);
        out.push(matched);
      }
    }
    return out;
  }, [recentHistory, books]);
  const homeRecommendedBooks = useMemo(() => {
    const shelfBooks = shelf.filter((i) => i.book).map((i) => i.book!);
    if (shelfBooks.length === 0) return [];
    const shelvedIds = new Set(shelfBooks.map((b) => b.id));
    const catCount = new Map<string, number>();
    const langCount = new Map<string, number>();
    const subjectCount = new Map<string, number>();
    for (const b of shelfBooks) {
      if (b.category) catCount.set(b.category, (catCount.get(b.category) || 0) + 1);
      if (b.language) langCount.set(b.language, (langCount.get(b.language) || 0) + 1);
      for (const tok of (b.subjects || '').split(/[,，;；]/).map((s) => s.trim().toLowerCase()).filter(Boolean)) {
        subjectCount.set(tok, (subjectCount.get(tok) || 0) + 1);
      }
    }
    return books
      .filter((b) => !shelvedIds.has(b.id))
      .map((b) => {
        let score = 0;
        if (b.category && catCount.has(b.category)) score += 3;
        if (b.language && langCount.has(b.language)) score += 2;
        for (const tok of (b.subjects || '').split(/[,，;；]/).map((s) => s.trim().toLowerCase()).filter(Boolean)) {
          if (subjectCount.has(tok)) score += 1;
        }
        return { b, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((x) => x.b);
  }, [shelf, books]);

  const shelfBooks = useMemo(() => {
    if (shelfTab === 'all') return shelf;
    return shelf.filter(i => i.status === shelfTab);
  }, [shelf, shelfTab]);

  const isOnShelf = (bookId: string) => shelf.some(i => i.bookId === bookId);

  // =========================================================================
  // Render helpers
  // =========================================================================
  const readerBg = readerTheme === 'sepia'
    ? 'bg-[#181512] text-[#E0D6C4]'
    : readerTheme === 'light'
    ? 'bg-[#FCF9F2] text-[#211D17]'
    : 'bg-[#14110C] text-[#F5F3EE]';

  // =========================================================================
  // World-Class Reading Sanctuary State (Apple Books + Readwise + Literal)
  // =========================================================================
  const [catalogLayout, setCatalogLayout] = useState<'grid' | 'list'>('grid');
  const [catalogSort, setCatalogSort] = useState<'curated' | 'year_desc' | 'title' | 'chapters' | 'ebook_only' | 'pdf_only'>('curated');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [spotlightSpeaking, setSpotlightSpeaking] = useState(false);
  const [detailAiQuestion, setDetailAiQuestion] = useState('');
  const [detailAiTurns, setDetailAiTurns] = useState<Array<{ q: string; a: string; citedSections?: string[] }>>([]);
  const [detailAiLoading, setDetailAiLoading] = useState(false);
  const [detailAiError, setDetailAiError] = useState<string | null>(null);
  const [detailAiSpeaking, setDetailAiSpeaking] = useState(false);
  const detailAiAbortRef = useRef<AbortController | null>(null);
  const [vocabSpeakingId, setVocabSpeakingId] = useState<string | null>(null);
  const [citationStyle, setCitationStyle] = useState<CitationStyle>('gbt7714');
  const [copiedCitation, setCopiedCitation] = useState(false);
  const [showAllToc, setShowAllToc] = useState(false);

  // World Benchmark Libraries & Cross-Book Comparative Research Desk
  const [researchBookIds, setResearchBookIds] = useState<string[]>([]);
  const [researchQuestion, setResearchQuestion] = useState('');
  const [researchAnswer, setResearchAnswer] = useState('');
  const [researchLoading, setResearchLoading] = useState(false);
  const [researchError, setResearchError] = useState<string | null>(null);
  const [researchCopied, setResearchCopied] = useState(false);
  const researchAbortRef = useRef<AbortController | null>(null);

  // Cross-Book ONE AI Librarian Desk (跨书研读与全球书籍智能检索)
  const [librarianOpen, setLibrarianOpen] = useState(false);
  const [librarianInput, setLibrarianInput] = useState('');
  const [librarianLoading, setLibrarianLoading] = useState(false);
  const [librarianError, setLibrarianError] = useState<string | null>(null);
  const [librarianTurns, setLibrarianTurns] = useState<
    Array<{
      q: string;
      a: string;
      recommendedBooks?: LibraryAiRecommendedBook[];
      globalBooks?: LibraryAiGlobalBook[];
    }>
  >([]);
  const librarianAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    detailAiAbortRef.current?.abort();
    detailAiAbortRef.current = null;
    setDetailAiLoading(false);
    setDetailAiQuestion('');
    setDetailAiTurns([]);
    setDetailAiError(null);
    setDetailAiSpeaking(false);
    setCopiedCitation(false);
    setShowAllToc(false);
    stopExpressiveSpeech();
    setSpotlightSpeaking(false);
  }, [selectedBook?.id, view]);

  useEffect(() => {
    return () => {
      detailAiAbortRef.current?.abort();
      librarianAbortRef.current?.abort();
      researchAbortRef.current?.abort();
    };
  }, []);

  // Readwise-style `/` keyboard shortcut to jump directly into global library search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (readingBook || readingEpub || pdfReader) return;
      e.preventDefault();
      setView('home');
      window.setTimeout(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }, 20);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [readingBook, readingEpub, pdfReader]);

  const sortedHomeCatalogBooks = useMemo(() => {
    let list = [...visibleHomeCatalogBooks];
    if (catalogSort === 'curated') {
      const curatedRank = (b: Book): number => {
        const isNovel = b.category === 'romance' || b.category === 'modern_fiction';
        const hasBespokeCover = typeof b.coverImage === 'string' && b.coverImage.startsWith('/assets/library/');
        const isFullText = b.formatType === 'text' && (b.chapters?.length || 0) > 0;
        const lang = String(b.language || '').toLowerCase();
        const title = String(b.title || '');
        const hasZhTitle = lang.startsWith('zh') || /[\u4e00-\u9fff]/.test(title);
        if (isNovel && hasBespokeCover && isFullText) return 0;
        if (isNovel && isFullText) return 1;
        if (isNovel) return 2;
        if (hasBespokeCover && isFullText) return 3;
        if (hasZhTitle) return 4;
        if (lang.startsWith('ar') || /[\u0600-\u06FF]/.test(title)) return 5;
        return 6;
      };
      list.sort((a, b) => curatedRank(a) - curatedRank(b));
    } else if (catalogSort === 'ebook_only') {
      list = list.filter((b) => b.formatType === 'text' || b.formatType === 'epub');
    } else if (catalogSort === 'pdf_only') {
      list = list.filter((b) => b.formatType === 'pdf');
    } else if (catalogSort === 'year_desc') {
      list.sort((a, b) => {
        const ya = parseInt(String(a.year || '').replace(/[^-\d]/g, ''), 10) || -9999;
        const yb = parseInt(String(b.year || '').replace(/[^-\d]/g, ''), 10) || -9999;
        return yb - ya;
      });
    } else if (catalogSort === 'title') {
      list.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN'));
    } else if (catalogSort === 'chapters') {
      list.sort((a, b) => (b.chapters?.length || 0) - (a.chapters?.length || 0));
    }
    return list;
  }, [visibleHomeCatalogBooks, catalogSort]);

  const toggleResearchBook = useCallback((bookId: string) => {
    setResearchBookIds((prev) => {
      if (prev.includes(bookId)) return prev.filter((id) => id !== bookId);
      if (prev.length >= 4) return [...prev.slice(1), bookId];
      return [...prev, bookId];
    });
  }, []);

  const handleStopComparativeResearch = useCallback(() => {
    researchAbortRef.current?.abort();
    researchAbortRef.current = null;
    setResearchLoading(false);
  }, []);

  const handleRunComparativeResearch = useCallback(
    async (overridePrompt?: string) => {
      const targetBooks = books.filter((b) => researchBookIds.includes(b.id));
      const basePrompt = (overridePrompt ?? researchQuestion).trim();
      if (!basePrompt && targetBooks.length === 0) return;

      researchAbortRef.current?.abort();
      const controller = new AbortController();
      researchAbortRef.current = controller;
      setResearchLoading(true);
      setResearchError(null);
      setResearchAnswer('');
      setResearchCopied(false);

      const bookRoster = targetBooks.length > 0
        ? targetBooks
            .map((b, idx) => {
              const acc = generateAccessionCode(b);
              const chHint = (b.chapters || []).slice(0, 4).map((c) => c.title).join(' / ');
              return `[典籍${idx + 1}] 《${b.title}》（作者：${b.author}｜索书号：${acc.callNumber}${b.year ? `｜${b.year}` : ''}）${b.description ? `\n摘要：${b.description.slice(0, 220)}` : ''}${chHint ? `\n部分章节：${chHint}` : ''}`;
            })
            .join('\n\n')
        : '';

      const compiledQuestion = [
        bookRoster ? `请严格围绕以下馆藏选定典籍展开学术级别的跨书比较研究：\n\n${bookRoster}` : '',
        `研究命题：${basePrompt || '请对比上述选定典籍的核心思想脉络、方法论差异，以及它们在当今数字文明中的互文共鸣。'}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      await streamLibraryAi(
        {
          action: 'librarian',
          question: compiledQuestion,
          lang: lang === 'en' ? 'en' : 'zh',
        },
        {
          signal: controller.signal,
          onDelta: (_d, acc) => {
            if (!mountedRef.current) return;
            setResearchAnswer(acc);
          },
          onDone: (res) => {
            if (!mountedRef.current) return;
            setResearchAnswer(res.text);
          },
          onError: (err) => {
            if (!mountedRef.current) return;
            setResearchError(err);
          },
        }
      );

      if (mountedRef.current && researchAbortRef.current === controller) {
        researchAbortRef.current = null;
        setResearchLoading(false);
      }
    },
    [books, researchBookIds, researchQuestion, lang]
  );

  const categoryCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const b of mergedCatalogBooks) {
      if (b.category) map[b.category] = (map[b.category] || 0) + 1;
    }
    return map;
  }, [mergedCatalogBooks]);

  const exhibitionList = useMemo(() => {
    const order: DailyExhibitionId[] = [
      'exhibition_civilizations',
      'exhibition_arabic_silkroad',
      'exhibition_science_frontier',
      'exhibition_world_aesthetics',
    ];
    if (dailyCatalog?.exhibitions) {
      return order
        .map((id) => dailyCatalog.exhibitions[id])
        .filter((ex): ex is DailyExhibitionCatalog => Boolean(ex));
    }
    return [];
  }, [dailyCatalog]);

  const activeExhibition = useMemo(() => {
    return dailyCatalog?.exhibitions?.[activeExhibitionId] || exhibitionList[0] || null;
  }, [dailyCatalog, activeExhibitionId, exhibitionList]);

  const activeDisciplineInfo = useMemo(() => {
    if (homeCategoryTab === 'all') return null;
    return dailyCatalog?.disciplines?.[homeCategoryTab] || null;
  }, [dailyCatalog, homeCategoryTab]);

  const spotlightEntry = useMemo(() => {
    if (continueReadingList.length > 0) {
      const top = continueReadingList[0];
      return {
        mode: 'continue' as const,
        title: top.title,
        author: top.author || top.book?.author || '燃灯同学的书库典藏',
        coverImage: top.coverImage || top.book?.coverImage,
        progressPct: top.progressPct,
        subtitle: top.subtitle,
        description:
          top.book?.description ||
          '继续上次阅读进度，随时呼出 ONE AI 深度精读、全文问答与真情实感人声朗读。',
        language: top.book?.language,
        formatLabel: top.book?.formatType === 'text' ? '精排电子版' : top.book?.formatType === 'pdf' ? '原版 PDF' : '典籍',
        book: top.book,
        sourceUrl: top.sourceUrl,
      };
    }
    if (featuredBook) {
      return {
        mode: 'curated' as const,
        title: featuredBook.title,
        author: featuredBook.author || '馆藏精选',
        coverImage: featuredBook.coverImage,
        progressPct: 0,
        subtitle: `${featuredBook.chapters?.length || 1} 章 · 全本支持 ONE AI`,
        description:
          featuredBook.description ||
          '精选全球经典文献与典籍，打开即享无干扰纸感排版、全本 ONE AI 伴读与真情实感人声朗读。',
        language: featuredBook.language,
        formatLabel: featuredBook.formatType === 'text' ? '精排电子版' : featuredBook.formatType === 'pdf' ? '原版 PDF' : '馆藏典籍',
        book: featuredBook,
        sourceUrl: undefined as string | undefined,
      };
    }
    return null;
  }, [continueReadingList, featuredBook]);

  const handleToggleExpressiveRead = useCallback(
    async (text: string, target: 'spotlight' | 'detail' | string, bookLang?: string) => {
      const isSame =
        (target === 'spotlight' && spotlightSpeaking) ||
        (target === 'detail' && detailAiSpeaking) ||
        (target !== 'spotlight' && target !== 'detail' && vocabSpeakingId === target);

      stopExpressiveSpeech();
      setSpotlightSpeaking(false);
      setDetailAiSpeaking(false);
      setVocabSpeakingId(null);

      if (isSame || !text.trim()) return;

      if (target === 'spotlight') setSpotlightSpeaking(true);
      else if (target === 'detail') setDetailAiSpeaking(true);
      else setVocabSpeakingId(target);

      const detectedLang =
        bookLang === 'ar' || /[\u0600-\u06FF]/.test(text)
          ? 'ar'
          : bookLang === 'en' || /^[A-Za-z0-9\s.,!?'"-]+$/.test(text.slice(0, 60))
            ? 'en'
            : 'zh';

      try {
        await speakExpressively({
          text: text.slice(0, 600),
          module: 'library',
          emotion: target === 'detail' ? 'warm_tutor' : 'storyteller',
          lang: detectedLang,
          onEnd: () => {
            if (!mountedRef.current) return;
            setSpotlightSpeaking(false);
            setDetailAiSpeaking(false);
            setVocabSpeakingId(null);
          },
        });
      } catch {
        if (!mountedRef.current) return;
        setSpotlightSpeaking(false);
        setDetailAiSpeaking(false);
        setVocabSpeakingId(null);
      }
    },
    [spotlightSpeaking, detailAiSpeaking, vocabSpeakingId]
  );

  const handleStopDetailAi = useCallback(() => {
    detailAiAbortRef.current?.abort();
    detailAiAbortRef.current = null;
    setDetailAiLoading(false);
  }, []);

  const handleAskDetailAi = useCallback(
    async (overridePrompt?: string, actionOverride?: 'qa' | 'summarize' | 'quotes') => {
      if (!selectedBook) return;
      const q = (overridePrompt ?? detailAiQuestion).trim();
      if (!q) return;
      detailAiAbortRef.current?.abort();
      const controller = new AbortController();
      detailAiAbortRef.current = controller;
      setDetailAiLoading(true);
      setDetailAiError(null);
      if (!overridePrompt) setDetailAiQuestion('');

      const priorHistory = detailAiTurns.slice(-4).flatMap((t) => [
        { role: 'user' as const, content: t.q },
        { role: 'assistant' as const, content: t.a },
      ]);
      const turnIdx = detailAiTurns.length;
      setDetailAiTurns((prev) => [...prev, { q, a: '' }]);

      const chunks = (selectedBook.chapters || [])
        .filter((ch) => Boolean(ch.content?.trim()))
        .slice(0, 14)
        .map((ch, idx) => ({
          label: ch.title || `第 ${idx + 1} 章`,
          page: idx + 1,
          text: `${ch.title}\n${(ch.content || '').slice(0, 2200)}`,
        }));
      const fallbackIntro = [
        selectedBook.title,
        selectedBook.author ? `作者：${selectedBook.author}` : '',
        selectedBook.description ? `简介：${selectedBook.description}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      await streamLibraryAi(
        {
          action: actionOverride || 'qa',
          bookId: selectedBook.id,
          bookTitle: selectedBook.title,
          author: selectedBook.author,
          scope: actionOverride === 'summarize' ? 'book' : undefined,
          question: q,
          currentSectionText: chunks[0]?.text || fallbackIntro,
          fullBookChunks: chunks.length > 0 ? chunks : undefined,
          history: actionOverride ? [] : priorHistory,
          lang: lang === 'en' ? 'en' : 'zh',
        },
        {
          signal: controller.signal,
          onMeta: (meta) => {
            if (!mountedRef.current || !meta.citedSections?.length) return;
            setDetailAiTurns((prev) =>
              prev.map((item, idx) => (idx === turnIdx ? { ...item, citedSections: meta.citedSections } : item))
            );
          },
          onDelta: (_d, acc) => {
            if (!mountedRef.current) return;
            setDetailAiTurns((prev) =>
              prev.map((item, idx) => (idx === turnIdx ? { ...item, a: acc } : item))
            );
          },
          onDone: (res) => {
            if (!mountedRef.current) return;
            setDetailAiTurns((prev) =>
              prev.map((item, idx) =>
                idx === turnIdx
                  ? { ...item, a: res.text, citedSections: res.citedSections.length ? res.citedSections : item.citedSections }
                  : item
              )
            );
          },
          onError: (err) => {
            if (!mountedRef.current) return;
            setDetailAiError(err);
            setDetailAiTurns((prev) => prev.filter((_, idx) => idx !== turnIdx || Boolean(prev[idx]?.a)));
          },
        }
      );

      if (mountedRef.current && detailAiAbortRef.current === controller) {
        detailAiAbortRef.current = null;
        setDetailAiLoading(false);
      }
    },
    [selectedBook, detailAiQuestion, detailAiTurns, lang]
  );

  const handleStopLibrarian = useCallback(() => {
    librarianAbortRef.current?.abort();
    librarianAbortRef.current = null;
    setLibrarianLoading(false);
  }, []);

  const handleAskLibrarian = useCallback(
    async (overridePrompt?: string) => {
      const q = (overridePrompt ?? librarianInput).trim();
      if (!q) return;
      setLibrarianOpen(true);
      librarianAbortRef.current?.abort();
      const controller = new AbortController();
      librarianAbortRef.current = controller;
      setLibrarianLoading(true);
      setLibrarianError(null);
      if (!overridePrompt) setLibrarianInput('');

      const priorHistory = librarianTurns.slice(-4).flatMap((t) => [
        { role: 'user' as const, content: t.q },
        { role: 'assistant' as const, content: t.a },
      ]);
      const turnIdx = librarianTurns.length;
      setLibrarianTurns((prev) => [...prev, { q, a: '' }]);

      await streamLibraryAi(
        {
          action: 'librarian',
          question: q,
          history: priorHistory,
          lang: lang === 'en' ? 'en' : 'zh',
        },
        {
          signal: controller.signal,
          onDelta: (_d, acc) => {
            if (!mountedRef.current) return;
            setLibrarianTurns((prev) =>
              prev.map((item, idx) => (idx === turnIdx ? { ...item, a: acc } : item))
            );
          },
          onDone: (res) => {
            if (!mountedRef.current) return;
            setLibrarianTurns((prev) =>
              prev.map((item, idx) =>
                idx === turnIdx
                  ? {
                      ...item,
                      a: res.text,
                      recommendedBooks: res.recommendedBooks,
                      globalBooks: res.globalBooks,
                    }
                  : item
              )
            );
          },
          onError: (err) => {
            if (!mountedRef.current) return;
            setLibrarianError(err);
            setLibrarianTurns((prev) => prev.filter((_, idx) => idx !== turnIdx || Boolean(prev[idx]?.a)));
          },
        }
      );

      if (mountedRef.current && librarianAbortRef.current === controller) {
        librarianAbortRef.current = null;
        setLibrarianLoading(false);
      }
    },
    [librarianInput, librarianTurns, lang]
  );

  const handleReadingSessionExit = useCallback(
    async (payload: ReadingSessionExitPayload) => {
      if (!payload || !payload.bookTitle) return;
      const pendingId = `rss_pending_${Date.now().toString(36)}`;
      const nowIso = new Date().toISOString();
      const pendingRecord: ReadingSessionSummaryRecord = {
        id: pendingId,
        bookId: payload.bookId,
        bookTitle: payload.bookTitle,
        author: payload.author,
        coverImage: payload.coverImage,
        formatType: payload.formatType,
        startPage: payload.startPage,
        endPage: payload.endPage,
        pagesRead: payload.pagesRead,
        totalPages: payload.totalPages,
        progressPct: payload.progressPct,
        summary: '',
        status: 'generating',
        createdAt: nowIso,
      };
      setSessionSummaries((prev) =>
        [pendingRecord, ...prev.filter((p) => p.bookTitle !== payload.bookTitle || p.createdAt.slice(0, 10) !== nowIso.slice(0, 10))].slice(0, 12)
      );

      try {
        const res = await fetch('/api/library/ai/session-summary', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, lang }),
        });
        const data = await res.json().catch(() => null);
        if (!mountedRef.current) return;
        if (res.ok && data?.success && data.item) {
          const finalRecord: ReadingSessionSummaryRecord = {
            ...data.item,
            status: 'ready',
          };
          setSessionSummaries((prev) =>
            mergeSessionSummaryLists(
              [finalRecord],
              prev.filter((item) => item.id !== pendingId)
            )
          );
        } else {
          const rangeLabel =
            payload.startPage === payload.endPage
              ? `第 ${payload.startPage} 页`
              : `第 ${payload.startPage}–${payload.endPage} 页（共 ${payload.pagesRead} 页）`;
          setSessionSummaries((prev) =>
            prev.map((item) =>
              item.id === pendingId
                ? {
                    ...item,
                    status: 'error' as const,
                    summary: `今日已记录阅读《${payload.bookTitle}》${rangeLabel}，AI 总结服务暂时繁忙，您可以稍后重试或继续阅读。`,
                  }
                : item
            )
          );
        }
      } catch {
        if (!mountedRef.current) return;
        setSessionSummaries((prev) => prev.filter((item) => item.id !== pendingId));
      }
    },
    [lang]
  );

  const handleRemoveSessionSummary = useCallback((id: string) => {
    setSessionSummaries((prev) => prev.filter((s) => s.id !== id));
    if (!id.startsWith('rss_pending_')) {
      void fetch(`/api/library/session-summaries/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    }
  }, []);

  const hasSearchResults =
    islamicResults.length > 0 ||
    isSearchingIslamic ||
    crawlResults.length > 0 ||
    isCrawling ||
    onlineResults.length > 0 ||
    isSearchingOnline ||
    Boolean(ingestError);

  const glassSurface =
    'i2-card bg-[var(--color-one-surface)] backdrop-blur-2xl border border-[var(--color-one-border)] shadow-[var(--shadow-one-sm)]';

  return (
    <div
      className="i2-page i2-mod i2-vars-original relative flex min-h-[100dvh] flex-1 flex-col bg-[var(--color-one-bg)] text-[var(--color-one-text)]"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDraggingFile) setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={handleDropPdf}
    >
      {/* Quiet Heritage: no glow orbs — quiet bright ground only */}

      {/* Hidden native file input — accepts any document, ebook, code, archive, or binary file */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={handleFileInputChange}
        className="hidden"
      />

      {/* ONE Library rebuild: multi-file import queue panel */}
      {importQueue.length > 0 && (
        <div className="fixed inset-x-3 bottom-3 z-[70] mx-auto max-w-md rounded-2xl border border-[var(--color-one-border-strong)] bg-[var(--color-one-surface-elevated)] shadow-[0_18px_50px_rgba(0,0,0,0.22)] sm:inset-x-auto sm:right-5 sm:mx-0 sm:w-[380px]">
          <div className="flex items-center justify-between border-b border-[var(--color-one-border)] px-4 py-2.5">
            <span className="text-[13px] font-medium text-[var(--color-one-text)]">
              正在导入书籍（{importQueue.filter((i) => i.status === 'done').length}/{importQueue.length}）
            </span>
            <button
              type="button"
              onClick={() => {
                importQueueRef.current = importQueueRef.current.filter(
                  (i) => i.status === 'waiting' || i.status === 'importing'
                );
                setImportQueue(importQueueRef.current);
              }}
              className="cursor-pointer text-[12px] text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]"
            >
              清除已完成
            </button>
          </div>
          <ul className="max-h-56 divide-y divide-[var(--color-one-border)] overflow-y-auto px-4">
            {importQueue.map((item) => (
              <li key={item.id} className="flex items-center gap-2.5 py-2.5">
                <span
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px]"
                  style={{
                    backgroundColor:
                      item.status === 'done'
                        ? 'rgba(46,139,87,0.14)'
                        : item.status === 'failed'
                          ? 'rgba(190,60,60,0.12)'
                          : 'var(--color-one-accent-soft)',
                    color:
                      item.status === 'done' ? '#2E8B57' : item.status === 'failed' ? '#BE3C3C' : 'var(--color-one-accent)',
                  }}
                >
                  {item.status === 'done' ? '✓' : item.status === 'failed' ? '!' : item.status === 'duplicate' ? '–' : '…'}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12.5px] text-[var(--color-one-text)]">{item.name}</p>
                  <p className="text-[11px] text-[var(--color-one-text-muted)]">
                    {item.status === 'waiting'
                      ? '排队中…'
                      : item.status === 'importing'
                        ? '正在转换并入库…'
                        : item.status === 'done'
                          ? '已加入书库'
                          : item.error || '失败'}
                  </p>
                </div>
                {item.status === 'failed' && (
                  <button
                    type="button"
                    onClick={() => retryImportItem(item.id)}
                    className="shrink-0 cursor-pointer rounded-full border border-[var(--color-one-border-strong)] px-2.5 py-1 text-[11px] text-[var(--color-one-text)] hover:border-[var(--color-one-accent)]"
                  >
                    重试
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ===================================================================== */}
      {/* REFINED APPLE-STYLE LIBRARY HEADER                                    */}
      {/* ===================================================================== */}
      <header className="i2-page-header sticky top-0 z-40 border-b border-[var(--color-one-border)]/75 bg-[var(--color-one-bg)]/82 backdrop-blur-2xl pt-[var(--one-safe-top)]">
        <div className="mx-auto flex h-14 w-full max-w-5xl xl:max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          {/* Left: Back to Main Interface + Wordmark */}
          <div className="flex min-w-0 shrink-0 items-center gap-2.5">
            {onBackToApp && (
              <button
                type="button"
                onClick={() => {
                  stopExpressiveSpeech();
                  onBackToApp();
                }}
                aria-label="返回主界面"
                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium text-[var(--color-one-text-muted)] transition hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">返回</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setView('home');
                setSearchQuery('');
                setSearchScope('all');
                setIslamicResults([]);
                setIslamicSources([]);
                setCrawlResults([]);
                setOnlineResults([]);
                setIngestError(null);
              }}
              className="flex shrink-0 cursor-pointer items-center gap-2 text-left whitespace-nowrap"
            >
              <span className="font-serif text-[15.5px] font-semibold tracking-tight text-[var(--color-one-text)]">
                {currentUser?.memberNumber === '00002' ? '晓晓的书库' : '燃灯同学的书库'}
              </span>
            </button>
          </div>

          {/* Center: Apple Segmented Control (Zero counts, zero recommendations) */}
          <nav
            className="flex items-center rounded-full border border-[var(--color-one-border)]/80 bg-[var(--color-one-surface-soft)]/75 p-0.5 text-[12.5px] shadow-[inset_0_1px_1px_rgba(0,0,0,0.04)]"
            aria-label="燃灯同学的书库导航"
          >
            {[
              { id: 'home', label: '搜索' },
              { id: 'shelf', label: '书架' },
              { id: 'vocab', label: '生词本' },
              { id: 'intel', label: '智能书库' },
            ].map((n) => {
              const active = view === n.id || (n.id === 'home' && (view === 'category' || view === 'detail'));
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setView(n.id as any)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex h-7 shrink-0 cursor-pointer items-center rounded-full px-3.5 whitespace-nowrap font-medium transition-all sm:px-4 ${
                    active
                      ? 'bg-[var(--color-one-surface-elevated)] text-[var(--color-one-text)] shadow-[0_1px_4px_rgba(0,0,0,0.12)]'
                      : 'text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]'
                  }`}
                >
                  <span>{n.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right: Quiet Theme Toggle + Import */}
          <div className="flex shrink-0 items-center gap-2">
            {headerCommSlot}
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
                title={theme === 'dark' ? '浅色模式' : '深色模式'}
                className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--color-one-text-muted)] transition hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)]"
              >
                {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={Boolean(pdfImportState && pdfImportState.stage !== 'error')}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--color-one-text)] px-3.5 text-xs font-medium text-[var(--color-one-bg)] transition hover:opacity-85 disabled:opacity-50 whitespace-nowrap"
            >
              <Upload className="h-3 w-3 shrink-0" />
              <span>导入书籍</span>
            </button>
          </div>
        </div>
      </header>

      {/* Drag-and-drop overlay feedback */}
      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[var(--color-one-bg)]/80 backdrop-blur-xl">
          <div className="rounded-3xl border border-dashed border-[var(--color-one-accent)] bg-[var(--color-one-surface-elevated)] px-10 py-9 text-center shadow-[var(--shadow-one-lg)]">
            <FileUp className="mx-auto mb-3 h-8 w-8 text-[var(--color-one-accent)]" />
            <p className="font-serif text-lg font-semibold text-[var(--color-one-text)]">松手即刻入库，秒速 AI 识字精排</p>
            <p className="mt-1.5 text-xs text-[var(--color-one-text-muted)]">
              支持 PDF · EPUB · DOCX · ODT · HTML · Markdown · TXT · 自动同步至燃灯同学的书库
            </p>
          </div>
        </div>
      )}

      {/* Live Whole-Book PDF Conversion Progress Banner */}
      {pdfImportState && (
        <div className="relative z-10 mx-auto mt-4 w-full max-w-5xl xl:max-w-6xl px-4 sm:px-6">
          <div className={`i2-card i2-pressable flex items-start gap-4 rounded-2xl p-4 ${glassSurface}`}>
            {pdfImportState.coverPreview ? (
              <img
                src={pdfImportState.coverPreview}
                alt=""
                className="i2-cover h-16 w-11 shrink-0 rounded-md border border-[var(--color-one-border)] object-cover"
              />
            ) : (
              <div className="flex h-16 w-11 shrink-0 items-center justify-center rounded-md border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] text-[var(--color-one-accent)]">
                {pdfImportState.stage === 'error' ? <X className="h-4 w-4 text-[var(--i2-danger)]" /> : <Loader2 className="h-4 w-4 animate-spin" />}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-sm font-medium text-[var(--color-one-text)]">{pdfImportState.filename}</p>
                {pdfImportState.stage === 'error' ? (
                  <button
                    type="button"
                    onClick={() => setPdfImportState(null)}
                    className="cursor-pointer p-1 text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : pdfImportState.totalPages > 0 ? (
                  <span className="shrink-0 font-mono text-xs tabular-nums text-[var(--color-one-text-muted)]">
                    {pdfImportState.currentPage} / {pdfImportState.totalPages}
                  </span>
                ) : null}
              </div>
              <p className={`mt-1 text-xs ${pdfImportState.stage === 'error' ? 'text-[var(--i2-danger)]' : 'text-[var(--color-one-text-muted)]'}`}>
                {pdfImportState.error || pdfImportState.message}
              </p>
              {pdfImportState.stage !== 'error' && (
                <div className="i2-progress mt-2.5 h-[3px] w-full overflow-hidden rounded-full bg-[var(--color-one-border)]">
                  <div
                    className="h-full bg-[var(--color-one-accent)] transition-all duration-300"
                    style={{
                      width: `${
                        pdfImportState.totalPages > 0
                          ? Math.max(8, Math.round((pdfImportState.currentPage / pdfImportState.totalPages) * 100))
                          : 20
                      }%`,
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {readerNotice && (
        <div role="status" className="relative z-10 mx-auto mt-3 w-full max-w-5xl xl:max-w-6xl px-4 sm:px-6">
          <div className="flex items-start justify-between gap-3 rounded-xl border border-[var(--i2-warning)]/30 bg-[rgba(176,122,46,0.08)] px-4 py-3 text-xs text-[var(--color-one-text)] backdrop-blur-xl">
            <p className="leading-relaxed">
              <span className="font-semibold text-[var(--i2-warning)]">阅读提示：</span>
              {readerNotice}
            </p>
            <button
              type="button"
              onClick={() => setReaderNotice(null)}
              className="shrink-0 cursor-pointer rounded-lg p-1 text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* HOME VIEW — 燃灯同学的书库 · Apple Books Editorial Craft              */}
      {/* ===================================================================== */}
      {view === 'home' && (() => {
        const trimmedQ = searchQuery.trim();
        const lowerQ = trimmedQ.toLowerCase();
        const localMatches = trimmedQ
          ? mergedCatalogBooks
              .filter((b) => {
                const hay = `${b.title || ''} ${b.author || ''} ${b.description || ''} ${(b as any).isbn || ''}`.toLowerCase();
                return hay.includes(lowerQ);
              })
              .slice(0, 12)
          : [];
        const isSearchingView = Boolean(trimmedQ) || hasSearchResults;
        const isBusySearch = isSearchingOnline || isCrawling || isSearchingIslamic;

        const showLocalSection = searchScope === 'all' || searchScope === 'local';
        const showPdfSection = searchScope === 'all' || searchScope === 'pdf';
        const showGlobalSection = searchScope === 'all' || searchScope === 'global';

        // Personal active desk: ONLY the user's actual real reading history or saved shelf books (never recommendations)
        const personalDeskItems: Array<{
          key: string;
          title: string;
          author?: string;
          coverImage?: string;
          progressPct: number;
          subtitle: string;
          book?: Book;
          sourceUrl?: string;
        }> =
          continueReadingList.length > 0
            ? continueReadingList.slice(0, 4)
            : shelf
                .filter((entry) => Boolean(entry.book))
                .slice(0, 4)
                .map((entry) => ({
                  key: `shelf:${entry.book!.id}`,
                  title: entry.book!.title,
                  author: entry.book!.author,
                  coverImage: entry.book!.coverImage,
                  progressPct: Math.max(0, Math.min(100, entry.progress || 0)),
                  subtitle: entry.lastReadPage ? `第 ${entry.lastReadPage} 页` : '个人藏书',
                  book: entry.book!,
                }));

        return (
          <div className="relative z-10 mx-auto flex w-full max-w-5xl xl:max-w-6xl flex-1 flex-col px-4 pb-16 pt-8 sm:px-6 sm:pt-12">
            {/* Sculpted Editorial Search Stage */}
            <section
              className={`relative mx-auto w-full transition-all duration-300 ${
                isSearchingView ? 'max-w-4xl' : 'max-w-[680px] pt-2 sm:pt-6'
              }`}
            >
              {!isSearchingView && (
                <div className="relative mb-8 text-center sm:mb-10">
                  <div aria-hidden="true" className="qh-rule mx-auto mb-5 w-14" />
                  <p className="qh-label">
                    PERSONAL ARCHIVE · AI READING
                  </p>
                  <h1 className="mt-3 font-serif text-[34px] font-semibold tracking-[-0.025em] text-[var(--color-one-text)] sm:text-[46px] sm:leading-[1.12]">
                    {currentUser?.memberNumber === '00002' ? '晓晓的书库' : '燃灯同学的书库'}
                  </h1>
                  <p className="mx-auto mt-3 max-w-md text-[14px] leading-relaxed text-[var(--color-one-text-muted)]">
                    检索全球文献与个人藏书，极速流式 AI 识字精排与每日总结
                  </p>
                </div>
              )}

              {/* Tactile Layered Apple Spotlight Search Bar */}
              <div className="group relative overflow-hidden rounded-[26px] border border-[var(--color-one-border-strong)]/85 bg-[var(--color-one-surface-elevated)]/92 shadow-[0_14px_42px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.14)] backdrop-blur-2xl transition-all duration-200 focus-within:border-[var(--color-one-text)]/45 focus-within:shadow-[0_18px_52px_rgba(0,0,0,0.13),inset_0_1px_0_rgba(255,255,255,0.2)]">
                <div className="flex items-center px-2 py-1.5 sm:px-2.5 sm:py-2">
                  <Search className="pointer-events-none ml-3.5 h-[19px] w-[19px] shrink-0 text-[var(--color-one-text-dim)] transition-colors group-focus-within:text-[var(--color-one-text)]" />
                  <label htmlFor="world-library-search" className="sr-only">搜索书籍</label>
                  <input
                    ref={searchInputRef}
                    id="world-library-search"
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleUnifiedSearch()}
                    placeholder="搜索书名、作者、阿拉伯语原著或 ISBN…"
                    autoComplete="off"
                    className="w-full bg-transparent py-2.5 pl-3.5 pr-3 text-[15px] text-[var(--color-one-text)] placeholder:text-[var(--color-one-text-dim)] focus:outline-none sm:text-[15.5px]"
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setIslamicResults([]);
                        setIslamicSources([]);
                        setCrawlResults([]);
                        setOnlineResults([]);
                        setIngestError(null);
                      }}
                      aria-label="清空搜索"
                      className="mr-1.5 inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--color-one-text-dim)] transition hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  ) : (
                    <kbd className="mr-2.5 hidden shrink-0 rounded-md border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/70 px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--color-one-text-dim)] sm:inline-block">
                      ↵
                    </kbd>
                  )}
                  <button
                    type="button"
                    onClick={() => handleUnifiedSearch()}
                    disabled={isBusySearch || !trimmedQ}
                    className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center rounded-[18px] bg-[var(--color-one-text)] px-5 text-[13.5px] font-medium text-[var(--color-one-bg)] transition hover:opacity-88 disabled:opacity-30 whitespace-nowrap"
                  >
                    {isBusySearch ? <Loader2 className="h-4 w-4 animate-spin" /> : '搜索'}
                  </button>
                </div>

                {/* Integrated Apple Search Scope Bar */}
                <div className="flex items-center justify-between gap-2 border-t border-[var(--color-one-border)]/65 bg-[var(--color-one-surface-soft)]/35 px-4 py-2">
                  <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                    {(
                      [
                        { id: 'all', label: '全部书源' },
                        { id: 'local', label: '我的书库' },
                        { id: 'pdf', label: '原版文献' },
                        { id: 'global', label: '全球书目' },
                      ] as const
                    ).map((tab) => {
                      const active = searchScope === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setSearchScope(tab.id)}
                          className={`cursor-pointer rounded-full px-3 py-1 text-[12px] font-medium transition whitespace-nowrap ${
                            active
                              ? 'bg-[var(--color-one-surface-elevated)] text-[var(--color-one-text)] shadow-[0_1px_3px_rgba(0,0,0,0.08)]'
                              : 'text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                  <span className="hidden shrink-0 text-[11px] text-[var(--color-one-text-dim)] sm:inline">
                    支持中 / 英 / 阿三语精准检索
                  </span>
                </div>
              </div>
            </section>

            {/* IDLE CRAFT STAGE: Personal Reading Desk + 2-Card Apple Bento Utility Dock */}
            {!isSearchingView && (
              <div className="mx-auto mt-12 w-full max-w-4xl space-y-10 sm:mt-14">
                {/* 1. Personal Reading Desk (Strictly the user's own active/saved books, zero recommendations) */}
                {/* Read Now: Continue Reading / Recently Imported / My Library (ONE Library rebuild) */}
                <ReadNowSection
                  continueItems={personalDeskItems}
                  recentBooks={books.filter((b) => /^book_(epub|pdf|txt|doc|md)/.test(b.id)).slice(0, 6)}
                  libraryBooks={shelf.filter((i) => Boolean(i.book)).map((i) => i.book!)}
                  favoriteBooks={homeFavoriteBooks}
                  historyBooks={homeHistoryBooks}
                  recommendedBooks={homeRecommendedBooks}
                  onOpenBook={(b) => void openReader(b)}
                  onOpenDetail={(b) => {
                    setSelectedBook(b);
                    setView('detail');
                  }}
                  onImport={() => fileInputRef.current?.click()}
                  onSeeAllLibrary={() => setView('shelf')}
                  isZh={isZh}
                />

                {/* 2. Two-Card Apple Bento Craft Utility Dock (Zero recommendations, zero noisy counts) */}
                <section aria-label="书库工具" className="grid grid-cols-1 gap-4 md:grid-cols-12">
                  {/* Left Bento Card: Drag & Drop + Ultra-Fast Stream OCR Import */}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={Boolean(pdfImportState && pdfImportState.stage !== 'error')}
                    className={`group relative flex cursor-pointer flex-col justify-between overflow-hidden rounded-[26px] p-6 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--color-one-border-strong)] hover:shadow-[0_16px_40px_rgba(0,0,0,0.09)] disabled:opacity-50 md:col-span-7 ${glassSurface}`}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-[10.5px] font-medium uppercase tracking-[0.2em] text-[var(--color-one-text-dim)]">
                          FAST AI OCR & TYPESETTING
                        </p>
                        <h3 className="mt-2 font-serif text-[21px] font-semibold tracking-tight text-[var(--color-one-text)]">
                          拖入或导入任意书籍
                        </h3>
                        <p className="mt-2 max-w-md text-[13px] leading-relaxed text-[var(--color-one-text-muted)]">
                          支持原版 PDF、EPUB、Word、Markdown 与文本文件。扫描件自动启用极速流式 AI 识字并精排，翻页即读。
                        </p>
                      </div>
                      <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/80 text-[var(--color-one-text)] transition-transform duration-200 group-hover:scale-105">
                        <FileUp className="h-5 w-5" />
                      </span>
                    </div>

                    <div className="mt-6 flex items-center justify-between border-t border-[var(--color-one-border)]/70 pt-4 text-[12.5px]">
                      <span className="text-[var(--color-one-text-dim)]">PDF · EPUB · DOCX · TXT</span>
                      <span className="inline-flex items-center gap-1 font-medium text-[var(--color-one-text)]">
                        <span>选择文件入库</span>
                        <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </button>

                  {/* Right Bento Card: Quiet Personal Vault (Shelf & Vocabulary) */}
                  <div className={`flex flex-col justify-between rounded-[26px] p-6 md:col-span-5 ${glassSurface}`}>
                    <div>
                      <p className="text-[10.5px] font-medium uppercase tracking-[0.2em] text-[var(--color-one-text-dim)]">
                        PRIVATE COLLECTION
                      </p>
                      <h3 className="mt-2 font-serif text-[21px] font-semibold tracking-tight text-[var(--color-one-text)]">
                        私人书架与笔记
                      </h3>
                      <p className="mt-2 text-[13px] leading-relaxed text-[var(--color-one-text-muted)]">
                        云端同步收藏典籍、书签进度与划词生词本，退出阅读自动汇总至首页学习成绩牌。
                      </p>
                    </div>

                    <div className="mt-6 divide-y divide-[var(--color-one-border)]/70 border-t border-[var(--color-one-border)]/70">
                      <button
                        type="button"
                        onClick={() => setView('shelf')}
                        className="group flex w-full cursor-pointer items-center justify-between py-3 text-left text-[13.5px] font-medium text-[var(--color-one-text)] transition hover:opacity-80"
                      >
                        <span className="inline-flex items-center gap-2.5">
                          <Library className="h-4 w-4 text-[var(--color-one-text-muted)]" />
                          <span>打开个人书架</span>
                        </span>
                        <ChevronRight className="h-4 w-4 text-[var(--color-one-text-dim)] transition-transform group-hover:translate-x-0.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setView('vocab')}
                        className="group flex w-full cursor-pointer items-center justify-between pt-3 text-left text-[13.5px] font-medium text-[var(--color-one-text)] transition hover:opacity-80"
                      >
                        <span className="inline-flex items-center gap-2.5">
                          <BookMarked className="h-4 w-4 text-[var(--color-one-text-muted)]" />
                          <span>温习多语种生词本</span>
                        </span>
                        <ChevronRight className="h-4 w-4 text-[var(--color-one-text-dim)] transition-transform group-hover:translate-x-0.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setView('intel')}
                        className="group flex w-full cursor-pointer items-center justify-between pt-3 text-left text-[13.5px] font-medium text-[var(--color-one-text)] transition hover:opacity-80"
                      >
                        <span className="inline-flex items-center gap-2.5">
                          <NotebookPen className="h-4 w-4 text-[var(--color-one-text-muted)]" />
                          <span>高亮、笔记与知识</span>
                        </span>
                        <ChevronRight className="h-4 w-4 text-[var(--color-one-text-dim)] transition-transform group-hover:translate-x-0.5" />
                      </button>
                    </div>
                  </div>
                </section>
              </div>
            )}

            {/* Search Results (Only shown when user actively searches, scoped by searchScope) */}
            {isSearchingView && (
              <div className="mx-auto mt-10 w-full max-w-4xl space-y-10 pb-16">
                {showLocalSection && localMatches.length > 0 && (
                  <section aria-label="馆藏匹配" className="space-y-4">
                    <h2 className="border-b border-[var(--color-one-border)] pb-2.5 text-[13px] font-medium text-[var(--color-one-text-muted)]">
                      我的书库直达
                    </h2>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {localMatches.map((book) => {
                        const isAr = book.language === 'ar' || /[\u0600-\u06FF]/.test(book.title || '');
                        return (
                          <div
                            key={book.id}
                            className={`flex items-center gap-3.5 rounded-2xl p-3.5 transition hover:border-[var(--color-one-border-strong)] ${glassSurface}`}
                          >
                            <button
                              type="button"
                              onClick={() => void openBookDetail(book)}
                              className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 text-left"
                            >
                              <BookCoverThumb
                                src={book.coverImage}
                                title={book.title}
                                author={book.author}
                                year={book.year}
                                size="sm"
                              />
                              <div className="min-w-0 flex-1">
                                <h3
                                  dir={isAr ? 'rtl' : 'auto'}
                                  className="line-clamp-1 font-serif text-[15px] font-medium text-[var(--color-one-text)]"
                                >
                                  {book.title}
                                </h3>
                                {book.author && (
                                  <p className="mt-0.5 truncate text-xs text-[var(--color-one-text-muted)]">
                                    {book.author}
                                  </p>
                                )}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => void openShelfBook(book)}
                              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--color-one-text)] px-3.5 text-xs font-medium text-[var(--color-one-bg)] transition hover:opacity-85 whitespace-nowrap"
                            >
                              <BookOpen className="h-3.5 w-3.5" />
                              <span>阅读</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {showPdfSection && (islamicResults.length > 0 || isSearchingIslamic) && (
                  <section aria-labelledby="library-pdf-results-title" aria-busy={isSearchingIslamic} className="space-y-4">
                    <h2 id="library-pdf-results-title" className="border-b border-[var(--color-one-border)] pb-2.5 text-[13px] font-medium text-[var(--color-one-text-muted)]">
                      原版文献
                    </h2>
                    {isSearchingIslamic ? (
                      <div role="status" className="flex items-center justify-center gap-2 py-8 text-xs text-[var(--color-one-text-muted)]">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>正在搜索…</span>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {islamicResults.map((item: any) => {
                          const isAr = item.language === 'ar' || /[\u0600-\u06FF]/.test(String(item.title || ''));
                          const saving = savingIslamicId === item.id;
                          return (
                            <div
                              key={item.id}
                              className={`flex flex-col justify-between gap-3 rounded-2xl p-4 transition hover:border-[var(--color-one-border-strong)] ${glassSurface}`}
                            >
                              <div className="flex items-start gap-3 min-w-0">
                                <BookCoverThumb
                                  src={item.coverImage}
                                  title={item.title}
                                  author={item.author}
                                  year={item.year}
                                  size="sm"
                                />
                                <div className="min-w-0 flex-1">
                                  <h4
                                    dir={isAr ? 'rtl' : 'auto'}
                                    className={`line-clamp-2 text-sm font-semibold leading-snug text-[var(--color-one-text)] ${isAr ? 'font-serif text-base' : ''}`}
                                  >
                                    {item.title}
                                  </h4>
                                  {item.author && (
                                    <p dir={isAr ? 'rtl' : 'auto'} className="mt-1 truncate text-xs text-[var(--color-one-text-muted)]">
                                      {item.author}
                                    </p>
                                  )}
                                  {item.description && (
                                    <p dir={isAr ? 'rtl' : 'auto'} className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[var(--color-one-text-dim)]">
                                      {item.description}
                                    </p>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-2 border-t border-[var(--color-one-border)] pt-3">
                                {(item.pdfUrl || item.textUrl) && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (item.pdfUrl) {
                                        setPdfReader({ url: item.pdfUrl, title: item.title, sourceUrl: item.sourcePageUrl });
                                      } else if (item.textUrl) {
                                        const proxied = `/api/library/pdf-stream?url=${encodeURIComponent(item.textUrl)}&filename=${encodeURIComponent(item.title)}&ext=txt`;
                                        setPdfReader({ url: proxied, title: item.title, sourceUrl: item.sourcePageUrl || item.textUrl });
                                      } else {
                                        void handleSaveIslamicBookToShelf(item, true);
                                      }
                                    }}
                                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--color-one-text)] px-3.5 text-xs font-medium text-[var(--color-one-bg)] transition hover:opacity-85 whitespace-nowrap"
                                  >
                                    <BookOpen className="h-3.5 w-3.5" />
                                    <span>阅读</span>
                                  </button>
                                )}
                                {(item.pdfUrl || item.textUrl) && (
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => void handleSaveIslamicBookToShelf(item, false)}
                                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--color-one-border-strong)] px-3.5 text-xs text-[var(--color-one-text)] transition hover:border-[var(--color-one-text)] disabled:opacity-50 whitespace-nowrap"
                                  >
                                    {saving ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : item.onShelf ? (
                                      <Check className="h-3.5 w-3.5" />
                                    ) : (
                                      <Download className="h-3.5 w-3.5" />
                                    )}
                                    <span>{saving ? '保存中…' : item.onShelf ? '已在书架' : '加入书架'}</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}

                {showGlobalSection && (crawlResults.length > 0 || isCrawling) && (
                  <section aria-labelledby="library-crawl-results-title" aria-busy={isCrawling} className="space-y-4">
                    <h2 id="library-crawl-results-title" className="border-b border-[var(--color-one-border)] pb-2.5 text-[13px] font-medium text-[var(--color-one-text-muted)]">
                      公开书库
                    </h2>
                    {isCrawling ? (
                      <div role="status" className="py-6 text-center text-xs text-[var(--color-one-text-muted)]">正在检索公开书籍…</div>
                    ) : (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {crawlResults
                          .filter((r: any) => !['youtube', 'bilibili'].includes(String(r.source || '').toLowerCase()))
                          .map((r: any) => {
                            const embedInfo = getBookEmbedUrl(r);
                            return (
                              <div key={r.id} className={`flex items-start gap-3 rounded-2xl p-4 transition hover:border-[var(--color-one-border-strong)] ${glassSurface}`}>
                                <BookCoverThumb src={r.coverImage} title={r.title} author={r.author} year={r.year} size="sm" />
                                <div className="min-w-0 flex-1">
                                  <h4 className="line-clamp-1 text-sm font-medium text-[var(--color-one-text)]">{r.title}</h4>
                                  <p className="mt-0.5 truncate text-xs text-[var(--color-one-text-muted)]">
                                    {r.author}{r.year ? ` · ${r.year}` : ''}
                                  </p>
                                  {r.description && (
                                    <p className="mt-1.5 line-clamp-2 text-xs text-[var(--color-one-text-dim)]">{r.description}</p>
                                  )}
                                  <div className="mt-3 flex flex-wrap items-center gap-2">
                                    {r.canImport && (
                                      <button
                                        type="button"
                                        onClick={() => handleIngestCrawledBook(r)}
                                        disabled={ingestingId === r.id}
                                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--color-one-text)] px-3.5 text-xs font-medium text-[var(--color-one-bg)] transition hover:opacity-85 disabled:opacity-50 whitespace-nowrap"
                                      >
                                        {ingestingId === r.id ? <span>保存中…</span> : <><BookOpen className="h-3.5 w-3.5" /><span>阅读</span></>}
                                      </button>
                                    )}
                                    {(r.canReadOnline || embedInfo || getBookPdfUrl(r) || r.textUrl || r.sourceUrl) && !r.canImport && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const pdf = getBookPdfUrl(r);
                                          if (pdf) { setPdfReader({ url: pdf, title: r.title, sourceUrl: r.sourceUrl }); return; }
                                          if (r.textUrl) {
                                            const proxied = `/api/library/pdf-stream?url=${encodeURIComponent(r.textUrl)}&filename=${encodeURIComponent(r.title)}&ext=txt`;
                                            setPdfReader({ url: proxied, title: r.title, sourceUrl: r.sourceUrl || r.textUrl });
                                            return;
                                          }
                                          if (embedInfo) { setWebReader({ url: embedInfo.url, title: r.title, sourceUrl: r.sourceUrl, label: embedInfo.label }); return; }
                                          setReaderNotice(getOnlineReaderReason(r));
                                          if (r.sourceUrl) window.open(r.sourceUrl, '_blank', 'noopener,noreferrer');
                                        }}
                                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--color-one-border-strong)] px-3.5 text-xs text-[var(--color-one-text)] transition hover:border-[var(--color-one-text)] whitespace-nowrap"
                                      >
                                        <span>阅读</span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                      </div>
                    )}
                  </section>
                )}

                {showGlobalSection && (onlineResults.length > 0 || isSearchingOnline || ingestError) && (
                  <section aria-labelledby="library-online-results-title" aria-busy={isSearchingOnline} className="space-y-4">
                    <h2 id="library-online-results-title" className="border-b border-[var(--color-one-border)] pb-2.5 text-[13px] font-medium text-[var(--color-one-text-muted)]">
                      全球书目
                    </h2>
                    {ingestError && <div role="status" aria-live="polite" className="text-xs text-[var(--i2-danger)]">{ingestError}</div>}
                    {isSearchingOnline ? (
                      <div role="status" aria-live="polite" className="py-6 text-center text-xs text-[var(--color-one-text-muted)]">正在查询全球书目…</div>
                    ) : (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {visibleOnlineResults
                          .filter((r) => !['youtube', 'bilibili'].includes(String(r.source || '').toLowerCase()))
                          .map((r) => {
                            const canImport = r.canImport === true;
                            return (
                              <div key={r.id} className={`flex items-start gap-3 rounded-2xl p-4 transition hover:border-[var(--color-one-border-strong)] ${glassSurface}`}>
                                <BookCoverThumb src={r.coverImage} title={r.title} author={r.author} year={r.year} size="sm" />
                                <div className="min-w-0 flex-1">
                                  <h4 className="line-clamp-1 text-sm font-medium text-[var(--color-one-text)]">{r.title}</h4>
                                  <p className="mt-0.5 truncate text-xs text-[var(--color-one-text-muted)]">
                                    {r.author}{r.year ? ` · ${r.year}` : ''}
                                  </p>
                                  {r.description && (
                                    <p className="mt-1.5 line-clamp-2 text-xs text-[var(--color-one-text-dim)]">{r.description}</p>
                                  )}
                                  <div className="mt-3 flex items-center gap-3">
                                    {canImport && (
                                      <button
                                        type="button"
                                        onClick={() => handleIngestBook(r)}
                                        disabled={ingestingId === r.id}
                                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--color-one-text)] px-3.5 text-xs font-medium text-[var(--color-one-bg)] transition hover:opacity-85 disabled:opacity-50 whitespace-nowrap"
                                      >
                                        {ingestingId === r.id ? <span>保存中…</span> : <><BookOpen className="h-3.5 w-3.5" /><span>阅读</span></>}
                                      </button>
                                    )}
                                    {r.sourceUrl && (
                                      <a href={r.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-[var(--color-one-text-dim)] hover:text-[var(--color-one-text)]">
                                        查看来源 ↗
                                      </a>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                      </div>
                    )}
                  </section>
                )}

                {!isBusySearch &&
                  (!showLocalSection || localMatches.length === 0) &&
                  (!showPdfSection || islamicResults.length === 0) &&
                  (!showGlobalSection || (crawlResults.length === 0 && onlineResults.length === 0)) &&
                  !ingestError && (
                    <div className="py-16 text-center">
                      <p className="text-sm text-[var(--color-one-text-muted)]">
                        按回车或点击「搜索」在书库中检索「{trimmedQ}」
                      </p>
                    </div>
                  )}
              </div>
            )}
          </div>
        );
      })()}

      {/* ===================================================================== */}
      {/* CATEGORY VIEW                                                        */}
      {/* ===================================================================== */}
      {view === 'category' && (
        <div className="relative z-10 mx-auto w-full max-w-6xl px-4 py-8 sm:px-8">
          <button
            type="button"
            onClick={() => setView('home')}
            className="mb-6 flex cursor-pointer items-center gap-1 text-xs text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]"
          >
            <ChevronLeft className="h-4 w-4" />
            <span>返回馆藏</span>
          </button>
          <div className="mb-6 flex items-center gap-5 overflow-x-auto border-b border-[var(--color-one-border)] pb-2.5 text-xs no-scrollbar">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategory(cat.id)}
                className={`relative shrink-0 cursor-pointer pb-1 font-medium transition-colors whitespace-nowrap ${
                  activeCategory === cat.id
                    ? 'text-[var(--color-one-text)]'
                    : 'text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]'
                }`}
              >
                {cat.label} ({categoryCounts[cat.id] || 0})
                {activeCategory === cat.id && <span className="absolute inset-x-0 -bottom-[11px] h-[2px] bg-[var(--color-one-accent)]" />}
              </button>
            ))}
          </div>
          {(() => {
            const categoryViewList = activeCategory === 'all' ? mergedCatalogBooks : booksByCategory(activeCategory);
            return categoryViewList.length > 0 ? (
              <div className="grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {categoryViewList.map((book) => (
                  <BookCard
                    key={book.id}
                    book={book}
                    onClick={() => openBookDetail(book)}
                    onQuickRead={() => void openShelfBook(book)}
                  />
                ))}
              </div>
            ) : (
              <div className="i2-empty py-16 text-center text-sm text-[var(--color-one-text-muted)]">该分类暂无书籍。</div>
            );
          })()}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SPECIAL EXHIBITION VIEW (4 Distinct Halls, AI Rotated Daily)           */}
      {/* ===================================================================== */}
      {view === 'exhibition' && (
        <div className="relative z-10 mx-auto w-full max-w-6xl px-4 py-8 sm:px-8">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setView('home')}
              className="flex cursor-pointer items-center gap-1 text-xs text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]"
            >
              <ChevronLeft className="h-4 w-4" />
              <span>返回馆藏主页</span>
            </button>
            <button
              type="button"
              disabled={dailyRefreshing}
              onClick={() => void handleRefreshDailyCatalog()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-one-border-strong)] px-3 text-xs font-medium text-[var(--color-one-text)] transition hover:border-[var(--color-one-accent)] hover:text-[var(--color-one-accent)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${dailyRefreshing ? 'animate-spin text-[var(--color-one-accent)]' : ''}`} />
              <span>{dailyRefreshing ? '正在 AI 换新全部展厅…' : '立即 AI 换新今日展品'}</span>
            </button>
          </div>

          {/* Hall Switcher Tabs */}
          {exhibitionList.length > 0 && (
            <div className="mb-6 flex items-center gap-4 overflow-x-auto border-b border-[var(--color-one-border)] pb-3 text-xs no-scrollbar">
              {exhibitionList.map((hall) => (
                <button
                  key={hall.id}
                  type="button"
                  onClick={() => setActiveExhibitionId(hall.id)}
                  className={`relative shrink-0 cursor-pointer pb-1 font-medium transition-colors whitespace-nowrap ${
                    activeExhibition?.id === hall.id
                      ? 'text-[var(--color-one-text)]'
                      : 'text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]'
                  }`}
                >
                  {hall.title}
                  <span className="ml-1.5 font-mono text-[10px] opacity-75">({hall.count})</span>
                  {activeExhibition?.id === hall.id && (
                    <span className="absolute inset-x-0 -bottom-[13px] h-[2px] bg-[var(--color-one-accent)]" />
                  )}
                </button>
              ))}
            </div>
          )}

          {activeExhibition ? (
            <>
              {/* Curatorial Hall Header */}
              <div className={`mb-8 overflow-hidden rounded-3xl ${glassSurface}`}>
                <div className="grid grid-cols-1 md:grid-cols-12">
                  <div className="aspect-[16/9] md:col-span-5 md:aspect-auto">
                    <img
                      src={EXHIBITION_BANNER_MAP[activeExhibition.bannerKey] || grandReadingRoomImg}
                      alt={activeExhibition.title}
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="flex flex-col justify-between p-6 md:col-span-7">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[var(--color-one-accent)]">
                        <span>每日 AI 独立策展</span>
                        <span>·</span>
                        <span>{activeExhibition.dailyDateKey}</span>
                        <span>·</span>
                        <span>本展厅共 {activeExhibition.count} 部独享典籍</span>
                      </div>
                      <h1 className="mt-2 font-serif text-2xl font-semibold text-[var(--color-one-text)]">
                        {activeExhibition.title}
                      </h1>
                      <p className="mt-1 text-sm text-[var(--color-one-text-muted)]">
                        {activeExhibition.subtitle}
                      </p>
                      <p className="mt-3 border-l-2 border-[var(--color-one-accent)]/60 pl-3 text-xs leading-relaxed text-[var(--color-one-text-dim)]">
                        {activeExhibition.curatorialNote}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Distinct Daily Exhibition Book Grid */}
              <div className="grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {activeExhibition.books.map((item) => {
                  const bookObj = dailyItemToLibraryBook(item);
                  return (
                    <BookCard
                      key={item.id}
                      book={bookObj}
                      onClick={() => openBookDetail(bookObj)}
                      onQuickRead={() => void openShelfBook(bookObj)}
                    />
                  );
                })}
              </div>
            </>
          ) : (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-[var(--color-one-text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--color-one-accent)]" />
              <span>正在加载今日专题展厅典籍…</span>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* BOOK DETAIL VIEW — Bodleian Archival Edition × ONE AI Book Guide     */}
      {/* ===================================================================== */}
      {view === 'detail' && selectedBook && (
        <div className="relative z-10 mx-auto w-full max-w-5xl xl:max-w-6xl px-4 py-8 sm:px-8">
          <button
            type="button"
            onClick={() => setView('home')}
            className="mb-6 inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--color-one-text-muted)] transition hover:text-[var(--color-one-text)]"
          >
            <ChevronLeft className="h-4 w-4" />
            <span>返回馆藏主页</span>
          </button>

          <div className={`rounded-3xl p-6 sm:p-8 ${glassSurface}`}>
            <div className="grid grid-cols-1 gap-8 md:grid-cols-12">
              {/* Left: Cover & Primary Reading Controls */}
              <div className="md:col-span-4">
                <div className="mx-auto max-w-[240px] md:max-w-none">
                  <BookCoverThumb
                    src={selectedBook.coverImage}
                    title={selectedBook.title}
                    author={selectedBook.author}
                    year={selectedBook.year}
                    size="lg"
                  />
                </div>
                <div className="mt-5 space-y-2.5">
                  {(selectedBook.chapters?.some((c) => c.content?.trim()) ||
                    selectedBook.epubUrl ||
                    (selectedBook as any).pdfUrl ||
                    getBookPdfUrl(selectedBook as any) ||
                    getBookEmbedUrl(selectedBook as any)) ? (
                    <button
                      type="button"
                      onClick={() => openReader(selectedBook)}
                      className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[var(--color-one-accent)] text-sm font-medium text-[#FFF8F0] transition hover:opacity-90"
                    >
                      <BookOpen className="h-4 w-4" />
                      <span>{selectedBook.formatType === 'text' ? '立即精排阅读' : '立即打开阅读'}</span>
                    </button>
                  ) : (selectedBook.sourceUrl || selectedBook.externalReadUrl) ? (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => {
                          setView('home');
                          void handleUnifiedSearch(selectedBook.title);
                        }}
                        className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[var(--color-one-accent)] text-sm font-medium text-[#FFF8F0] transition hover:opacity-90"
                      >
                        <Search className="h-4 w-4" />
                        <span>全网检索全本 PDF / 电子版</span>
                      </button>
                      <a
                        href={selectedBook.sourceUrl || selectedBook.externalReadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-[var(--color-one-border-strong)] bg-[var(--color-one-surface-soft)] text-xs font-medium text-[var(--color-one-text)] transition hover:border-[var(--color-one-accent)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>查看官方馆藏页 ↗</span>
                      </a>
                    </div>
                  ) : (
                    <div className="w-full rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] py-3 text-center text-xs text-[var(--color-one-text-muted)]">
                      该记录无可用站内阅读入口
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        isOnShelf(selectedBook.id)
                          ? removeFromShelf(selectedBook.id)
                          : addToShelf(selectedBook, 'want_to_read')
                      }
                      className={`flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2 text-xs font-medium transition whitespace-nowrap ${
                        isOnShelf(selectedBook.id)
                          ? 'border-[var(--color-one-accent)]/40 bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                          : 'border-[var(--color-one-border-strong)] bg-[var(--color-one-surface-soft)] text-[var(--color-one-text)] hover:border-[var(--color-one-accent)]'
                      }`}
                    >
                      {isOnShelf(selectedBook.id) ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      <span>{isOnShelf(selectedBook.id) ? '已在书架' : '加入书架'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => addToShelf(selectedBook, 'favorite')}
                      className="flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[var(--color-one-border-strong)] bg-[var(--color-one-surface-soft)] px-2 text-xs font-medium text-[var(--color-one-text)] transition hover:border-[var(--color-one-accent)] whitespace-nowrap"
                    >
                      <Heart className="h-3.5 w-3.5 text-[var(--i2-danger)]" />
                      <span>收藏典籍</span>
                    </button>
                  </div>

                  {selectedBook.description && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleToggleExpressiveRead(
                          `${selectedBook.title}，作者 ${selectedBook.author}。${selectedBook.description}`,
                          'detail',
                          selectedBook.language
                        )
                      }
                      className={`flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 text-xs font-medium transition ${
                        detailAiSpeaking
                          ? 'border-[var(--color-one-accent)] bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                          : 'border-[var(--color-one-border)] bg-transparent text-[var(--color-one-text-muted)] hover:border-[var(--color-one-border-strong)] hover:text-[var(--color-one-text)]'
                      }`}
                    >
                      {detailAiSpeaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                      <span>{detailAiSpeaking ? '停止情感朗读' : '真情实感朗读简介'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => toggleResearchBook(selectedBook.id)}
                    className={`flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 text-xs font-medium transition ${
                      researchBookIds.includes(selectedBook.id)
                        ? 'border-[var(--color-one-accent)] bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                        : 'border-[var(--color-one-border)] bg-transparent text-[var(--color-one-text-muted)] hover:border-[var(--color-one-border-strong)] hover:text-[var(--color-one-text)]'
                    }`}
                  >
                    <BookCopy className="h-3.5 w-3.5" />
                    <span>
                      {researchBookIds.includes(selectedBook.id)
                        ? `已选入对比研读台 (${researchBookIds.length}/4)`
                        : '加入跨书对比研究'}
                    </span>
                  </button>
                  {(() => {
                    const entry = shelf.find((i) => i.bookId === selectedBook.id);
                    return (
                      <BookProgressBlock
                        book={selectedBook}
                        progress={entry?.progress || 0}
                        lastReadPage={entry?.lastReadPage}
                        totalPages={entry?.totalPages}
                        isZh={isZh}
                      />
                    );
                  })()}
                </div>
              </div>

              {/* Right: Archival Accession Metadata, Synopsis, Clickable TOC & Book-Scoped ONE AI */}
              <div className="min-w-0 md:col-span-8">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-one-text-muted)]">
                  <span className="font-medium text-[var(--color-one-accent)]">{selectedBook.source || '燃灯同学的书库典藏'}</span>
                  {selectedBook.language && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{selectedBook.language.toUpperCase()}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{selectedBook.formatType === 'text' ? '精排电子版' : selectedBook.formatType === 'pdf' ? '原版 PDF' : '典籍'}</span>
                  <span aria-hidden="true">·</span>
                  <span>全本支持 ONE AI</span>
                </div>

                <h1
                  dir={/[\u0600-\u06FF]/.test(selectedBook.title) ? 'rtl' : 'auto'}
                  className="mt-2 font-serif text-2xl font-semibold leading-tight text-[var(--color-one-text)] [text-wrap:balance] sm:text-3xl"
                >
                  {selectedBook.title}
                </h1>
                <p className="mt-2 text-sm text-[var(--color-one-text-muted)]">{selectedBook.author}</p>

                {/* Museum Accession Metadata Definition List */}
                {(() => {
                  const accession = generateAccessionCode(selectedBook);
                  return (
                    <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-3 border-y border-[var(--color-one-border)] py-4 text-xs sm:grid-cols-3">
                      <MetaItem label="馆藏登录号" value={accession.callNumber} />
                      <MetaItem label="学科编目" value={accession.classLabel} />
                      {selectedBook.year && <MetaItem label="出版年份" value={selectedBook.year} />}
                      {selectedBook.publisher && <MetaItem label="出版机构" value={selectedBook.publisher} />}
                      {selectedBook.isbn && <MetaItem label="ISBN" value={selectedBook.isbn} />}
                      {selectedBook.language && <MetaItem label="语言" value={selectedBook.language.toUpperCase()} />}
                      {selectedBook.originalLanguage && <MetaItem label="原始语言" value={selectedBook.originalLanguage} />}
                      <MetaItem
                        label="篇幅结构"
                        value={
                          selectedBook.estimatedMinutes
                            ? `${selectedBook.chapters.length} 章节 · 约 ${selectedBook.estimatedMinutes} 分钟`
                            : `${selectedBook.chapters.length} 章节`
                        }
                      />
                    </dl>
                  );
                })()}

                {selectedBook.description && (
                  <div className="mt-6">
                    <h3 className="mb-2 font-serif text-sm font-semibold text-[var(--color-one-text)]">典籍提要</h3>
                    <p className="max-w-prose text-sm leading-relaxed text-[var(--color-one-text-muted)]">
                      {selectedBook.description}
                    </p>
                  </div>
                )}

                {/* Authoritative 5-Standard Academic Citation & Bibliographic Export */}
                {(() => {
                  const formatted = formatBookCitation(selectedBook, citationStyle);
                  return (
                    <div className="mt-6 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--color-one-text)]">
                          <Quote className="h-3.5 w-3.5 text-[var(--color-one-accent)]" />
                          <span>国际标准学术引用与书目导出</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 text-[11px]">
                          {(
                            [
                              { id: 'gbt7714', label: 'GB/T 7714' },
                              { id: 'apa', label: 'APA 7' },
                              { id: 'mla', label: 'MLA 9' },
                              { id: 'chicago', label: 'Chicago' },
                              { id: 'bibtex', label: 'BibTeX' },
                            ] as const
                          ).map((st) => (
                            <button
                              key={st.id}
                              type="button"
                              onClick={() => {
                                setCitationStyle(st.id);
                                setCopiedCitation(false);
                              }}
                              className={`cursor-pointer rounded-md px-2 py-0.5 font-medium transition ${
                                citationStyle === st.id
                                  ? 'bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                                  : 'text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]'
                              }`}
                            >
                              {st.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <pre className="mt-3 overflow-x-auto whitespace-pre-wrap break-words rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-bg)]/70 p-3 font-mono text-[11px] leading-relaxed text-[var(--color-one-text)]">
                        {formatted}
                      </pre>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(formatted).then(() => {
                              setCopiedCitation(true);
                              window.setTimeout(() => setCopiedCitation(false), 1800);
                            });
                          }}
                          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-one-border-strong)] px-3 text-[11px] font-medium text-[var(--color-one-text)] transition hover:border-[var(--color-one-accent)] whitespace-nowrap"
                        >
                          {copiedCitation ? <Check className="h-3.5 w-3.5 text-[var(--i2-success)]" /> : <Copy className="h-3.5 w-3.5" />}
                          <span>{copiedCitation ? '已复制引文' : '复制标准引文'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerTextDownload(
                              `${selectedBook.title.slice(0, 36)}.bib`,
                              formatBookCitation(selectedBook, 'bibtex'),
                              'application/x-bibtex;charset=utf-8'
                            )
                          }
                          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-one-border)] px-3 text-[11px] text-[var(--color-one-text-muted)] transition hover:border-[var(--color-one-border-strong)] hover:text-[var(--color-one-text)] whitespace-nowrap"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>导出 .bib</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerTextDownload(
                              `${selectedBook.title.slice(0, 36)}.ris`,
                              buildRisRecord(selectedBook),
                              'application/x-research-info-systems;charset=utf-8'
                            )
                          }
                          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-one-border)] px-3 text-[11px] text-[var(--color-one-text-muted)] transition hover:border-[var(--color-one-border-strong)] hover:text-[var(--color-one-text)] whitespace-nowrap"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>导出 .ris (Zotero)</span>
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {/* Book-Scoped ONE AI Guide & Multi-Turn Streaming Q&A */}
                <div className="mt-7 rounded-2xl border border-[var(--color-one-border-strong)] bg-[var(--color-one-surface-soft)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--color-one-text)]">
                      <Sparkles className="h-3.5 w-3.5 text-[var(--color-one-accent)]" />
                      <span>ONE AI 全书导读与流式问答</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[var(--color-one-accent)]">
                      {[
                        { label: '核心思想', q: '请用清晰精炼的结构提炼这本书最核心的思想与阅读价值。', action: 'qa' as const },
                        { label: '全书脉络', q: '请梳理整本书的章节结构与思想递进脉络。', action: 'summarize' as const },
                        { label: '经典金句', q: '请从本书中精选最值得收藏的原著金句并简要赏析。', action: 'quotes' as const },
                        { label: '阅读导览', q: '请为初次阅读本书的读者生成一份循序渐进的阅读导览。', action: 'qa' as const },
                        { label: '作者与背景', q: '请介绍本书作者生平以及本书诞生的历史与文化背景。', action: 'qa' as const },
                      ].map((preset, i) => (
                        <React.Fragment key={preset.label}>
                          {i > 0 && <span aria-hidden="true" className="text-[var(--color-one-border-strong)]">·</span>}
                          <button
                            type="button"
                            disabled={detailAiLoading}
                            onClick={() => void handleAskDetailAi(preset.q, preset.action)}
                            className="cursor-pointer transition hover:underline disabled:opacity-50"
                          >
                            {preset.label}
                          </button>
                        </React.Fragment>
                      ))}
                    </div>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleAskDetailAi();
                    }}
                    className="mt-3 flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={detailAiQuestion}
                      onChange={(e) => setDetailAiQuestion(e.target.value)}
                      placeholder={`向 ONE AI 提问关于《${selectedBook.title}》的任何问题（已自动检索全书正文）…`}
                      className="h-9 flex-1 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-bg)]/60 px-3 text-xs text-[var(--color-one-text)] placeholder:text-[var(--color-one-text-dim)] focus:border-[var(--color-one-accent)] focus:outline-none"
                    />
                    {detailAiLoading ? (
                      <button
                        type="button"
                        onClick={handleStopDetailAi}
                        className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--color-one-border-strong)] px-3 text-xs font-medium text-[var(--color-one-text)] whitespace-nowrap"
                      >
                        <Square className="h-3 w-3 fill-current" />
                        <span>停止</span>
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={!detailAiQuestion.trim()}
                        className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--color-one-accent)] px-3.5 text-xs font-medium text-[#FFF8F0] transition hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>提问</span>
                      </button>
                    )}
                  </form>

                  {detailAiError && (
                    <p className="mt-2.5 text-xs text-[var(--i2-danger)]">{detailAiError}</p>
                  )}

                  {detailAiTurns.length > 0 && (
                    <div className="mt-3.5 space-y-4 border-t border-[var(--color-one-border)] pt-3.5">
                      {detailAiTurns.map((turn, idx) => (
                        <div key={idx} className="space-y-2">
                          <div className="rounded-lg bg-[var(--color-one-bg)]/65 px-3 py-1.5 text-xs font-medium text-[var(--color-one-text)]">
                            问：{turn.q}
                          </div>
                          {turn.citedSections && turn.citedSections.length > 0 && (
                            <div className="px-1 text-[11px] text-[var(--color-one-text-dim)]">
                              参考章节：{turn.citedSections.slice(0, 4).join(' · ')}
                            </div>
                          )}
                          {turn.a ? (
                            <div className="px-1">
                              <CleanReadingProse text={turn.a} compact />
                              {!detailAiLoading && idx === detailAiTurns.length - 1 && (
                                <div className="mt-2 flex items-center justify-end">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleToggleExpressiveRead(stripReadingSymbols(turn.a), 'detail', lang)
                                    }
                                    className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-[var(--color-one-accent)] hover:underline"
                                  >
                                    {detailAiSpeaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                                    <span>{detailAiSpeaking ? '停止朗读回答' : '真情实感朗读回答'}</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 px-1 py-2 text-xs text-[var(--color-one-text-muted)]">
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-one-accent)]" />
                              <span>ONE AI 正在检索全书章节并流式作答…</span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Interactive Clickable Table of Contents */}
                {selectedBook.chapters.length > 0 && (
                  <div className="mt-7">
                    <div className="mb-2.5 flex items-baseline justify-between">
                      <h3 className="font-serif text-sm font-semibold text-[var(--color-one-text)]">章节目录</h3>
                      <span className="font-mono text-[11px] tabular-nums text-[var(--color-one-text-dim)]">
                        点击直达对应章节
                      </span>
                    </div>
                    <ol className="divide-y divide-[var(--color-one-border)] border-y border-[var(--color-one-border)] text-xs">
                      {(showAllToc ? selectedBook.chapters : selectedBook.chapters.slice(0, 14)).map((ch, i) => (
                        <li key={ch.id}>
                          <button
                            type="button"
                            onClick={() => void openReader(selectedBook, i)}
                            className="group flex w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left text-[var(--color-one-text-muted)] transition hover:text-[var(--color-one-accent)]"
                          >
                            <span className="flex min-w-0 items-center gap-3">
                              <span className="w-6 shrink-0 font-mono text-[11px] tabular-nums text-[var(--color-one-text-dim)]">
                                {String(i + 1).padStart(2, '0')}
                              </span>
                              <span className="truncate font-medium">{ch.title}</span>
                            </span>
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-0 transition group-hover:opacity-100" />
                          </button>
                        </li>
                      ))}
                    </ol>
                    {selectedBook.chapters.length > 14 && (
                      <button
                        type="button"
                        onClick={() => setShowAllToc((v) => !v)}
                        className="mt-2.5 cursor-pointer text-xs font-medium text-[var(--color-one-accent)] hover:underline"
                      >
                        {showAllToc ? '收起章节目录' : `展开全部 ${selectedBook.chapters.length} 章节`}
                      </button>
                    )}
                  </div>
                )}

                {(selectedBook.sourceUrl || selectedBook.externalReadUrl) && (
                  <div className="mt-6 flex flex-wrap gap-3">
                    <a
                      href={selectedBook.sourceUrl || selectedBook.externalReadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-9 items-center gap-2 rounded-xl border border-[var(--color-one-border-strong)] bg-[var(--color-one-surface-soft)] px-4 text-xs font-medium text-[var(--color-one-text)] transition hover:border-[var(--color-one-accent)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>查看原始典籍来源</span>
                    </a>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ONE LIBRARY INTELLIGENCE：智能书库（私人书库/知识/学习/研究，服务端 /api/library-intel） */}
      {view === 'intel' && (
        <div className="relative z-10 mx-auto w-full max-w-6xl px-4 py-8 sm:px-8">
          {intelPanel === 'home' && (
            <LibraryIntelHome
              theme={theme === 'dark' ? 'dark' : 'light'}
              onOpenDoc={(docId, locator) => void openIntelDoc(docId, locator)}
              onOpenKnowledge={() => setIntelPanel('knowledge')}
              onOpenStudy={() => setIntelPanel('study')}
              onOpenResearch={(researchId) => {
                setIntelResearchId(researchId);
                setIntelPanel('research');
              }}
            />
          )}
          {intelPanel === 'knowledge' && (
            <KnowledgePanel
              theme={theme === 'dark' ? 'dark' : 'light'}
              onClose={() => setIntelPanel('home')}
              onOpenDoc={(docId, locator) => void openIntelDoc(docId, locator)}
            />
          )}
          {intelPanel === 'study' && (
            <StudyPanel
              theme={theme === 'dark' ? 'dark' : 'light'}
              onClose={() => setIntelPanel('home')}
              onOpenDoc={(docId) => void openIntelDoc(docId)}
            />
          )}
          {intelPanel === 'research' && (
            <ResearchRoom
              theme={theme === 'dark' ? 'dark' : 'light'}
              researchId={intelResearchId}
              onClose={() => setIntelPanel('home')}
              onOpenDoc={(docId, locator) => void openIntelDoc(docId, locator)}
            />
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SHELF VIEW — Literal.club Status Tabs + Personal Glass Bookshelf      */}
      {/* ===================================================================== */}
      {view === 'shelf' && (
        <MyLibraryView
          items={shelfBooks.filter((i): i is BookShelfItem & { book: Book } => Boolean(i.book))}
          tabs={SHELF_TABS}
          activeTab={shelfTab}
          onTabChange={(tab) => setShelfTab(tab)}
          onOpenBook={(b) => void openReader(b)}
          onOpenDetail={(b) => {
            setSelectedBook(b);
            setView('detail');
          }}
          onImport={() => fileInputRef.current?.click()}
          getPdfUrl={(b) => getBookPdfUrl(b)}
          isZh={isZh}
        />
      )}

      {view === 'vocab' && (
        <div className="relative z-10 mx-auto w-full max-w-4xl px-4 py-8 sm:px-8">
          <div className="mb-6 flex items-center justify-between border-b border-[var(--color-one-border)] pb-4">
            <div>
              <h2 className="font-serif text-xl font-semibold text-[var(--color-one-text)]">个人词汇与阅读摘录</h2>
              <p className="mt-1 text-xs text-[var(--color-one-text-muted)]">
                阅读时由 ONE AI 注解并收录的生词，支持真情实感人声跟读与跨设备同步。
              </p>
            </div>
            <button
              type="button"
              onClick={() => setView('home')}
              className="flex h-9 cursor-pointer items-center gap-1 rounded-xl px-3 text-xs text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)] whitespace-nowrap"
            >
              <ChevronLeft className="h-4 w-4" />
              <span>返回馆藏</span>
            </button>
          </div>

          {vocabLoading ? (
            <div className="py-12 text-center text-xs text-[var(--color-one-text-muted)]">正在加载个人生词本…</div>
          ) : vocabItems.length === 0 ? (
            <div className={`rounded-3xl border-dashed py-16 text-center text-[var(--color-one-text-muted)] ${glassSurface}`}>
              <Sparkles className="mx-auto mb-3 h-8 w-8 text-[var(--color-one-text-dim)]" />
              <p className="text-sm font-medium text-[var(--color-one-text)]">生词与摘录本为空</p>
              <p className="mt-1 text-xs">打开任意书籍，点选词句即可由 ONE AI 精讲并一键收入个人词汇库。</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              {vocabItems.map((v) => {
                const speakingThis = vocabSpeakingId === v.id;
                return (
                  <div key={v.id} className={`rounded-2xl p-4 ${glassSurface}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="font-serif text-base font-semibold text-[var(--color-one-text)]">{v.word}</span>
                          {v.partOfSpeech && <span className="text-[11px] text-[var(--color-one-accent)]">{v.partOfSpeech}</span>}
                        </div>
                        {v.reading && <div className="text-xs text-[var(--color-one-text-muted)]">{v.reading}</div>}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            void handleToggleExpressiveRead(
                              v.example ? `${v.word}. ${v.example}` : v.word,
                              v.id
                            )
                          }
                          className={`cursor-pointer rounded-lg p-1.5 transition ${
                            speakingThis
                              ? 'bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                              : 'text-[var(--color-one-text-muted)] hover:text-[var(--color-one-accent)]'
                          }`}
                          title="真情实感发音"
                        >
                          {speakingThis ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch(`/api/library/vocabulary/${encodeURIComponent(v.id)}`, { method: 'DELETE' }).catch(() => {});
                            setVocabItems((prev) => prev.filter((item) => item.id !== v.id));
                          }}
                          className="cursor-pointer rounded-lg p-1.5 text-[var(--color-one-text-dim)] hover:text-[var(--i2-danger)]"
                          title="删除生词"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-[var(--color-one-text)]">{v.meaning}</p>
                    {v.usage && <p className="mt-1 text-[11px] text-[var(--color-one-text-muted)]">用法：{v.usage}</p>}
                    {v.example && <p className="mt-1 text-[11px] italic text-[var(--color-one-text-dim)]">{v.example}</p>}
                    {v.bookTitle && <p className="mt-2.5 text-[10px] text-[var(--color-one-text-dim)]">出自《{v.bookTitle}》</p>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* WORLD LIBRARIES FEDERATION & COMPARATIVE AI RESEARCH DESK            */}
      {/* ===================================================================== */}
      {view === 'research' && (
        <div className="relative z-10 mx-auto w-full max-w-6xl space-y-10 px-4 py-8 sm:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-one-border)] pb-4">
            <div>
              <h1 className="font-serif text-2xl font-semibold text-[var(--color-one-text)]">
                世界名馆联邦枢纽与 ONE AI 比较研究台
              </h1>
              <p className="mt-1 text-xs text-[var(--color-one-text-muted)]">
                直通美国国会图书馆、法国 BnF Gallica、大英博德利、arXiv、Crossref、Internet Archive 与中国国家图书馆，并支持多典籍跨书研读
              </p>
            </div>
            <button
              type="button"
              onClick={() => setView('home')}
              className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-xl border border-[var(--color-one-border)] px-3 text-xs text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)] whitespace-nowrap"
            >
              <ChevronLeft className="h-4 w-4" />
              <span>返回馆藏主页</span>
            </button>
          </div>

          {/* World Benchmark Libraries Federation Directory */}
          <section className="space-y-4">
            <div className={`flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center ${glassSurface}`}>
              <div className="relative flex flex-1 items-center">
                <Search className="pointer-events-none ml-3 h-4 w-4 shrink-0 text-[var(--color-one-text-dim)]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && searchQuery.trim()) {
                      setView('home');
                      void handleUnifiedSearch();
                    }
                  }}
                  placeholder="输入关键词（同步传入以下所有世界国家馆检索链接，如 quantum, Averroes, 敦煌, AI）…"
                  className="w-full bg-transparent py-2 pl-2.5 pr-3 text-sm text-[var(--color-one-text)] placeholder:text-[var(--color-one-text-dim)] focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const q = searchQuery.trim() || 'philosophy';
                  setView('home');
                  void handleUnifiedSearch(q);
                }}
                className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[var(--color-one-accent)] px-4 text-xs font-medium text-[#FFF8F0] transition hover:opacity-90 whitespace-nowrap"
              >
                <Globe className="h-3.5 w-3.5" />
                <span>站内并行检索 arXiv · Crossref · IA</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {(() => {
                const enc = encodeURIComponent(searchQuery.trim() || 'classical manuscript');
                const archives = [
                  {
                    name: '美国国会图书馆 · Library of Congress',
                    badge: '站外直达',
                    desc: '全球规模最大图书馆，珍本手稿、世界数字典籍与编目标准体系。',
                    url: `https://www.loc.gov/books/?q=${enc}`,
                  },
                  {
                    name: '联合国教科文 · World Digital Library',
                    badge: '世界记忆',
                    desc: '跨文明孤本、古地图、羊皮纸写本与高清文物数字化馆藏。',
                    url: `https://www.loc.gov/collections/world-digital-library/?q=${enc}`,
                  },
                  {
                    name: '法国国家图书馆 · BnF Gallica',
                    badge: '欧陆珍本',
                    desc: '数百万册欧洲古籍、东方写本、版画与历史报刊数字化文献。',
                    url: `https://gallica.bnf.fr/services/engine/search/sru?operation=searchRetrieve&version=1.2&query=${enc}`,
                    webUrl: 'https://gallica.bnf.fr/',
                  },
                  {
                    name: '牛津大学博德利 · Digital Bodleian',
                    badge: '剑桥/牛津标准',
                    desc: '大英与牛津大学珍藏手稿、中东暨东亚写本高精影像开放平台。',
                    url: `https://digital.bodleian.ox.ac.uk/search/?q=${enc}`,
                  },
                  {
                    name: 'arXiv · 国际科学开放预印本 PDF',
                    badge: '站内直连 PDF',
                    desc: '物理、数学、计算机科学、人工智能全文 PDF，站内秒开阅读与 ONE AI 精讲。',
                    url: `https://arxiv.org/search/?query=${enc}&searchtype=all`,
                    inAppQuery: searchQuery.trim() || 'transformer neural network',
                  },
                  {
                    name: 'Crossref · 全球 DOI 学术著作库',
                    badge: '站内实时联邦',
                    desc: '跨出版社权威学术专著、期刊文献 DOI 元数据与引文索引。',
                    url: `https://search.crossref.org/?q=${enc}&from_ui=yes`,
                    inAppQuery: searchQuery.trim() || 'world literature history',
                  },
                  {
                    name: 'Internet Archive & Open Library',
                    badge: '站内直连全本',
                    desc: '数千万册公共领域原版扫描 PDF、EPUB 与多媒体文献总库。',
                    url: `https://archive.org/search?query=${enc}`,
                    inAppQuery: searchQuery.trim() || 'Avicenna',
                  },
                  {
                    name: '中国国家图书馆 · 中华古籍资源库',
                    badge: '东方典籍',
                    desc: '中华善本古籍、敦煌遗书与民国文献数字资源联合检索平台。',
                    url: `https://read.nlc.cn/allSearch/searchList?searchType=10024&showType=1&pageNo=1&searchWord=${enc}`,
                  },
                  {
                    name: '阿拉伯古典文献联邦 · Shamela / Waqfeya',
                    badge: '站内直连阿语库',
                    desc: '人类历史、哲学、文学、法理与古典阿拉伯语万卷数字总库。',
                    url: `https://shamela.ws/search?q=${enc}`,
                    inAppQuery: searchQuery.trim() || 'مقدمة ابن خلدون',
                  },
                ];
                return archives.map((lib) => (
                  <div key={lib.name} className={`flex flex-col justify-between gap-3 rounded-2xl p-4 ${glassSurface}`}>
                    <div>
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-mono text-[var(--color-one-accent)]">{lib.badge}</span>
                      </div>
                      <h3 className="mt-1.5 font-serif text-sm font-semibold text-[var(--color-one-text)]">
                        {lib.name}
                      </h3>
                      <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-one-text-muted)]">
                        {lib.desc}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-one-border)] pt-3">
                      {lib.inAppQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setView('home');
                            void handleUnifiedSearch(lib.inAppQuery);
                          }}
                          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-[var(--color-one-accent)] px-3 text-[11px] font-medium text-[#FFF8F0] transition hover:opacity-90 whitespace-nowrap"
                        >
                          <Search className="h-3 w-3" />
                          <span>站内联合检索</span>
                        </button>
                      )}
                      <a
                        href={lib.webUrl || lib.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--color-one-border-strong)] px-3 text-[11px] text-[var(--color-one-text)] transition hover:border-[var(--color-one-accent)] whitespace-nowrap"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>直达官方馆藏</span>
                      </a>
                    </div>
                  </div>
                ));
              })()}
            </div>
          </section>

          {/* Cross-Book ONE AI Comparative Scholarly Desk */}
          <section className={`rounded-3xl p-5 sm:p-7 ${glassSurface}`}>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-one-border)] pb-4">
              <div>
                <div className="flex items-center gap-2 text-base font-semibold text-[var(--color-one-text)]">
                  <Sparkles className="h-4 w-4 text-[var(--color-one-accent)]" />
                  <h2 className="font-serif">ONE AI 跨书比较研究台</h2>
                </div>
                <p className="mt-1 text-xs text-[var(--color-one-text-muted)]">
                  从馆藏中选择最多 4 部典籍（当前已选 {researchBookIds.length}/4 部），提出跨文明或专题命题，实时生成学术比较研读报告。
                </p>
              </div>
              {researchBookIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setResearchBookIds([])}
                  className="cursor-pointer text-xs text-[var(--color-one-text-dim)] hover:text-[var(--color-one-text)]"
                >
                  清空已选典籍
                </button>
              )}
            </div>

            {/* Book Picker Strip */}
            <div className="mt-4 grid max-h-[260px] grid-cols-1 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
              {books.slice(0, 24).map((b) => {
                const selected = researchBookIds.includes(b.id);
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => toggleResearchBook(b.id)}
                    className={`flex cursor-pointer items-center gap-3 rounded-xl border p-2.5 text-left transition ${
                      selected
                        ? 'border-[var(--color-one-accent)] bg-[var(--color-one-accent-soft)]'
                        : 'border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] hover:border-[var(--color-one-border-strong)]'
                    }`}
                  >
                    <BookCoverThumb src={b.coverImage} title={b.title} author={b.author} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-serif text-xs font-semibold text-[var(--color-one-text)]">
                        {b.title}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-[var(--color-one-text-muted)]">
                        {b.author} · {b.chapters?.length || 0} 章
                      </div>
                    </div>
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border text-[10px] ${
                        selected
                          ? 'border-[var(--color-one-accent)] bg-[var(--color-one-accent)] text-[#FFF8F0]'
                          : 'border-[var(--color-one-border-strong)] text-transparent'
                      }`}
                    >
                      <Check className="h-3 w-3" />
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Thesis Presets & Input */}
            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[var(--color-one-accent)]">
              {[
                '比较所选典籍中的宇宙秩序观、伦理准则与修身路径有何异同？',
                '梳理这些经典在人类思想史上的演进脉络与当代现实意义。',
                '请以大英/国会图书馆特藏策展人视角，为所选典籍撰写一份互文导读与研究提纲。',
              ].map((thesis, idx) => (
                <React.Fragment key={thesis}>
                  {idx > 0 && <span aria-hidden="true" className="text-[var(--color-one-border-strong)]">·</span>}
                  <button
                    type="button"
                    disabled={researchLoading}
                    onClick={() => {
                      setResearchQuestion(thesis);
                      void handleRunComparativeResearch(thesis);
                    }}
                    className="cursor-pointer text-left hover:underline disabled:opacity-50"
                  >
                    {thesis}
                  </button>
                </React.Fragment>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleRunComparativeResearch();
              }}
              className="mt-3 flex flex-col gap-2 sm:flex-row"
            >
              <input
                type="text"
                value={researchQuestion}
                onChange={(e) => setResearchQuestion(e.target.value)}
                placeholder="输入你的跨书学术命题（例如：比较《道德经》的「无为」与《沉思录》的斯多葛理性）…"
                className="h-10 flex-1 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-bg)]/60 px-3.5 text-xs text-[var(--color-one-text)] placeholder:text-[var(--color-one-text-dim)] focus:border-[var(--color-one-accent)] focus:outline-none"
              />
              {researchLoading ? (
                <button
                  type="button"
                  onClick={handleStopComparativeResearch}
                  className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[var(--color-one-border-strong)] px-4 text-xs font-medium text-[var(--color-one-text)] whitespace-nowrap"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>停止生成</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!researchQuestion.trim() && researchBookIds.length === 0}
                  className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[var(--color-one-accent)] px-5 text-xs font-medium text-[#FFF8F0] transition hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>启动跨书对比研读</span>
                </button>
              )}
            </form>

            {researchError && <p className="mt-3 text-xs text-[var(--i2-danger)]">{researchError}</p>}

            {(researchAnswer || researchLoading) && (
              <div className="mt-5 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-bg)]/50 p-5">
                {researchAnswer ? (
                  <>
                    <CleanReadingProse text={researchAnswer} />
                    {!researchLoading && (
                      <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--color-one-border)] pt-3">
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(researchAnswer).then(() => {
                              setResearchCopied(true);
                              window.setTimeout(() => setResearchCopied(false), 1800);
                            });
                          }}
                          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-one-border)] px-3 text-[11px] text-[var(--color-one-text)] hover:border-[var(--color-one-accent)]"
                        >
                          {researchCopied ? <Check className="h-3.5 w-3.5 text-[var(--i2-success)]" /> : <Copy className="h-3.5 w-3.5" />}
                          <span>{researchCopied ? '已复制研读报告' : '复制研究全文'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerTextDownload(
                              `comparative-research-${new Date().toISOString().slice(0, 10)}.txt`,
                              researchAnswer
                            )
                          }
                          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-one-border)] px-3 text-[11px] text-[var(--color-one-text-muted)] hover:border-[var(--color-one-border-strong)] hover:text-[var(--color-one-text)]"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>导出研读笔记 (.txt)</span>
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex items-center gap-2 py-4 text-xs text-[var(--color-one-text-muted)]">
                    <Loader2 className="h-4 w-4 animate-spin text-[var(--color-one-accent)]" />
                    <span>ONE AI 首席馆长正在调阅所选典籍并进行跨文明学术梳理…</span>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* ADMIN VIEW                                                           */}
      {/* ===================================================================== */}
      {view === 'admin' && (
        <div className="relative z-10">
          <AdminLibrary onBack={() => setView('home')} />
        </div>
      )}

      {/* ===================================================================== */}
      {/* APPLE BOOKS FULL-SCREEN READER                                       */}
      {/* ===================================================================== */}
      {/* 伴侣只有一个：打开书时他改坐书页上边缘陪读（点他分析这一页），悬浮入口同时藏起来 */}
      {readingBook && activeChapter && (
        <OneBookReader
          key={`apple_reader_${readerSessionId}`}
          book={readingBook}
          lang={lang}
          initialChapterIndex={activeChapterIndex}
          initialSegmentIndex={
            segmentedReaderMeta?.bookId === readingBook.id ? segmentedReaderMeta.initialSegmentIndex : undefined
          }
          initialScrollRatio={
            segmentedReaderMeta?.bookId === readingBook.id ? segmentedReaderMeta.initialScrollRatio : undefined
          }
          initialPageNumber={
            segmentedReaderMeta?.bookId === readingBook.id ? segmentedReaderMeta.initialPageNumber : undefined
          }
          segmentOutline={
            segmentedReaderMeta?.bookId === readingBook.id ? segmentedReaderMeta.outline : undefined
          }
          initialSegments={
            segmentedReaderMeta?.bookId === readingBook.id ? segmentedReaderMeta.initialSegments : undefined
          }
          totalSegments={
            segmentedReaderMeta?.bookId === readingBook.id ? segmentedReaderMeta.totalSegments : undefined
          }
          onLoadSegments={
            readingBook.id.startsWith('local_') || readingBook.id.startsWith('intel_')
              ? undefined
              : (offset, limit) => fetchBookSegmentsChunk(readingBook.id, offset, limit)
          }
          initialAnnotations={annotations}
          citationJumpRequest={citationJumpRequest}
          onSessionExitSummary={(payload) => {
            void handleReadingSessionExit(payload);
          }}
          onClose={() => {
            closeReader();
            refreshRecentHistory();
          }}
          onSaveProgress={(progress, chapterId, _chapterTitle, detail) => {
            if (chapterId) {
              const idx = readingBook.chapters.findIndex((c) => c.id === chapterId);
              if (idx >= 0 && idx !== activeChapterIndex) setActiveChapterIndex(idx);
            }
            if (!readingBook.id.startsWith('local_') && !readingBook.id.startsWith('intel_')) {
              void saveProgress(progress, chapterId, detail);
            }
          }}
          onAnnotationsChange={setAnnotations}
          companionEdition={
            getCompanionEdition(currentUser?.memberNumber) ??
            getMemberCompanionEdition((() => { try { return localStorage.getItem('eo-member-companion-gender') as MemberCompanionGender | null; } catch { return null; } })())
          }
        />
      )}

      {/* 智能书库选区 AI 工具条（第 4 批挂载）：选中文字 → 解释/提问/高亮/笔记/卡片 */}
      {readingBook && intelReaderDocId && (
        <SelectionAiBar
          selection={intelSelection}
          anchor={intelAnchor}
          onClose={() => {
            setIntelSelection(null);
            window.getSelection()?.removeAllRanges();
          }}
          onSpeak={(text) => {
            void speakExpressively({
              text: text.slice(0, 1200),
              lang: readingBook.language || 'zh',
              module: 'library',
              emotion: 'storyteller',
              rate: 0.98,
            });
          }}
          speakText={async (text, opts) =>
            speakExpressively({
              text: text.slice(0, 1200),
              lang: readingBook.language || 'zh',
              module: 'library',
              emotion: 'storyteller',
              rate: (opts?.rate ?? 1) * 0.98,
            })
          }
          userLang={readingBook.language || 'zh'}
          theme={readerTheme === 'dark' || readerTheme === 'focus' ? 'dark' : 'light'}
          onCitationJump={(citation) => {
            setCitationJumpRequest({
              chapterId: citation.chapterId,
              quote: citation.quote,
              nonce: Date.now(),
            });
          }}
        />
      )}

      {/* ===================================================================== */}
      {/* EPUB READER                                                          */}
      {/* ===================================================================== */}
      {readingEpub && (() => {
        const activeUserId = currentUser?.id || 'guest';
        const shelfEntry = shelf.find((item) => item.bookId === readingEpub.id && (item.userId === activeUserId || !currentUser?.id));
        const localEpub = loadBookProgress(`epub:${readingEpub.id}`);
        const preferLocalCfi =
          Boolean(localEpub?.cfi) &&
          isTimestampNewer(localEpub?.updatedAt, shelfEntry?.updatedAt);
        const resolvedInitialCfi = preferLocalCfi
          ? localEpub?.cfi
          : shelfEntry?.lastReadEpubCfi || localEpub?.cfi;
        return (
          <EpubReader
            key={`epub_reader_${readerSessionId}`}
            book={readingEpub}
            ownerId={currentUser?.id}
            lang={lang}
            initialCfi={resolvedInitialCfi}
            onProgress={(progress, cfi, bookId, ownerId, keepalive) => {
              void saveEpubProgress(bookId, progress, cfi, ownerId, keepalive);
            }}
            onSessionExitSummary={(payload) => {
              void handleReadingSessionExit(payload);
            }}
            onClose={() => {
              setReadingEpub(null);
              revokeActiveBlobUrl();
              refreshRecentHistory();
            }}
          />
        );
      })()}
      {crawlReader && (() => {
        const embed = getBookEmbedUrl(crawlReader);
        return (
          <div role="dialog" aria-modal="true" aria-label="在线阅读" className="fixed inset-0 z-[70] flex flex-col bg-[var(--color-one-bg)] text-[var(--color-one-text)]">
            <div className="flex items-center justify-between border-b border-[var(--color-one-border)] bg-[var(--color-one-surface-elevated)] px-4 py-3 backdrop-blur-2xl">
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold text-[var(--color-one-text)]">{crawlReader.title}</h2>
                <p className="truncate text-[11px] text-[var(--color-one-text-muted)]">{crawlReader.author} · {crawlReader.source}</p>
              </div>
              <div className="ml-3 flex shrink-0 items-center gap-2">
                {crawlReader.sourceUrl && (
                  <a href={crawlReader.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-[var(--color-one-border)] px-3 text-xs text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]">
                    <ExternalLink className="h-3.5 w-3.5" /> 官方来源
                  </a>
                )}
                <button type="button" onClick={() => setCrawlReader(null)} aria-label="关闭阅读器" className="rounded-xl p-2 text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)]"><X className="h-4 w-4" /></button>
              </div>
            </div>
            {embed ? (
              <iframe
                src={embed.url}
                title={crawlReader.title}
                className="min-h-0 flex-1 border-0 bg-[#FCF9F2]"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
              />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-[var(--color-one-text-muted)]">
                <p>该来源暂不支持站内嵌入阅读，请使用官方来源打开。</p>
                {crawlReader.sourceUrl && <a href={crawlReader.sourceUrl} target="_blank" rel="noopener noreferrer" className="rounded-xl bg-[var(--color-one-accent)] px-4 py-2 text-[#FFF8F0]">打开官方来源</a>}
              </div>
            )}
          </div>
        );
      })()}
      {webReader && (
        <div role="dialog" aria-modal="true" aria-label="网页原文阅读" className="fixed inset-0 z-[70] flex flex-col bg-[var(--color-one-bg)] text-[var(--color-one-text)]">
          <div className="flex items-center justify-between border-b border-[var(--color-one-border)] bg-[var(--color-one-surface-elevated)] px-4 py-3 backdrop-blur-2xl">
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-[var(--color-one-text)]">{webReader.title}</h2>
              <p className="truncate text-[11px] text-[var(--color-one-text-muted)]">{webReader.label}</p>
            </div>
            <div className="ml-3 flex shrink-0 items-center gap-2">
              {webReader.sourceUrl && (
                <a href={webReader.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-[var(--color-one-border)] px-3 text-xs text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]">
                  <ExternalLink className="h-3.5 w-3.5" /> 官方来源
                </a>
              )}
              <button type="button" onClick={() => setWebReader(null)} aria-label="关闭阅读器" className="rounded-xl p-2 text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)]"><X className="h-4 w-4" /></button>
            </div>
          </div>
          <iframe
            src={webReader.url}
            title={webReader.title}
            className="min-h-0 flex-1 border-0 bg-[#FCF9F2]"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        </div>
      )}
      {pdfReader && (
        <div role="dialog" aria-modal="true" aria-label={pdfReader.title} className="fixed inset-0 z-[70] flex flex-col">
          <PdfDocumentViewer
            sourceUrl={pdfReader.url}
            title={pdfReader.title}
            lang={lang}
            bookId={pdfReader.bookId}
            initialPage={pdfReader.initialPage}
            originPageUrl={pdfReader.sourceUrl}
            onServerSaveProgress={
              pdfReader.bookId && !pdfReader.bookId.startsWith('local_')
                ? (payload) => {
                    void saveReadingProgressToServer(pdfReader.bookId!, {
                      progress: payload.progress,
                      pageNumber: payload.pageNumber,
                      totalPages: payload.totalPages,
                      scrollRatio: payload.scrollRatio,
                      keepalive: payload.keepalive,
                    });
                  }
                : undefined
            }
            onConvertedToEbook={(convertedBook) => {
              setBooks((prev) =>
                prev.some((b) => b.id === convertedBook.id)
                  ? prev.map((b) => (b.id === convertedBook.id ? convertedBook : b))
                  : [convertedBook, ...prev]
              );
              setShelf((prev) =>
                prev.map((item) => (item.bookId === convertedBook.id ? { ...item, book: convertedBook } : item))
              );
              setPdfReader(null);
              revokeActiveBlobUrl();
              void openReader(convertedBook);
            }}
            onSessionExitSummary={(payload) => {
              void handleReadingSessionExit(payload);
            }}
            onClose={() => {
              setPdfReader(null);
              revokeActiveBlobUrl();
              refreshRecentHistory();
            }}
          />
        </div>
      )}
    </div>
  );
};

// ===========================================================================
// Tactile Book Cover Thumbnail with Authentic Spine & Archival Cloth Fallback
// ===========================================================================
const ARCHIVAL_COVER_PALETTES = [
  { bg: '#3A352B', border: 'rgba(221,211,188,0.24)', accent: '#C6CCD5', text: '#F5F3EE', dim: 'rgba(245,243,238,0.6)' },
  { bg: '#273532', border: 'rgba(218,197,156,0.26)', accent: '#D9C296', text: '#F8F5EF', dim: 'rgba(248,245,239,0.58)' },
  { bg: '#2C2422', border: 'rgba(232,199,154,0.24)', accent: '#E4BE8B', text: '#FAF6F0', dim: 'rgba(250,246,240,0.58)' },
  { bg: '#403A2E', border: 'rgba(237,230,214,0.24)', accent: '#AAB1BC', text: '#F7F2E8', dim: 'rgba(247,242,232,0.6)' },
  { bg: '#332E24', border: 'rgba(221,211,188,0.22)', accent: '#D67B5C', text: '#F5F3EE', dim: 'rgba(245,243,238,0.58)' },
  { bg: '#2E4029', border: 'rgba(196,212,178,0.24)', accent: '#A3BC8C', text: '#F4F9F5', dim: 'rgba(244,249,245,0.58)' },
];

function pickCoverPalette(title: string) {
  let hash = 0;
  for (let i = 0; i < title.length; i++) {
    hash = (hash * 31 + title.charCodeAt(i)) | 0;
  }
  return ARCHIVAL_COVER_PALETTES[Math.abs(hash) % ARCHIVAL_COVER_PALETTES.length];
}

function isSlowBlockedCoverHost(url?: string): boolean {
  if (!url) return true;
  return /images\.unsplash\.com|source\.unsplash\.com/i.test(url);
}

export function BookCoverThumb({
  src,
  title,
  author,
  year,
  size = 'md',
}: {
  src?: string;
  title: string;
  author?: string;
  year?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const blocked = isSlowBlockedCoverHost(src);
  const [stage, setStage] = useState<'primary' | 'proxy' | 'fallback'>(() =>
    src && !blocked ? 'primary' : title ? 'proxy' : 'fallback'
  );
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(false);
    if (src && !blocked) {
      setStage('primary');
    } else if (title) {
      setStage('proxy');
    } else {
      setStage('fallback');
    }
  }, [src, blocked, title]);

  const proxyUrl = useMemo(() => {
    const qs = new URLSearchParams();
    if (src && !blocked) qs.set('url', src);
    if (title) qs.set('title', title);
    if (author) qs.set('author', author);
    return `/api/library/cover-proxy?${qs.toString()}`;
  }, [src, blocked, title, author]);

  const activeSrc = stage === 'primary' ? src : stage === 'proxy' ? proxyUrl : undefined;
  const isAr = /[\u0600-\u06FF]/.test(title || '');
  const pal = useMemo(() => pickCoverPalette(title || 'ONE'), [title]);
  const dims =
    size === 'sm'
      ? 'h-16 w-11 rounded-[6px]'
      : size === 'lg'
        ? 'aspect-[2/3] w-full max-w-xs rounded-[10px]'
        : 'aspect-[2/3] w-full rounded-[10px]';

  return (
    <div
      className={`relative shrink-0 overflow-hidden border border-[var(--color-one-border)] shadow-[0_10px_28px_rgba(60,50,35,0.16)] dark:shadow-[0_14px_34px_rgba(0,0,0,0.48)] ${dims}`}
      style={{ backgroundColor: pal.bg }}
    >
      {/* Tactile Apple Books spine crease & light edge */}
      <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-[9px] bg-gradient-to-r from-[rgba(33,29,23,0.35)] via-[#FFF8F0]/15 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-[#FFF8F0]/25" />

      {/* Subtle archival cloth under-layer while lazy-loading or if cover proxy returns 404 */}
      {(!loaded || stage === 'fallback' || !activeSrc) && (
        <div
          dir={isAr ? 'rtl' : 'auto'}
          className={`flex h-full w-full flex-col justify-between text-left ${size === 'sm' ? 'p-1.5 pl-2.5' : 'p-4 pl-5'}`}
          style={{
            background: `linear-gradient(155deg, ${pal.bg} 0%, rgba(20,17,12,0.94) 100%)`,
          }}
        >
          <div className="flex items-center justify-between gap-1">
            <span className="h-[2px] w-6 rounded-full" style={{ backgroundColor: pal.accent }} />
            {year && size !== 'sm' && (
              <span className="font-mono text-[9px] tabular-nums" style={{ color: pal.dim }}>
                {year}
              </span>
            )}
          </div>
          <span
            className={`qh-serif line-clamp-4 font-semibold leading-snug ${
              size === 'sm' ? 'text-[9px]' : size === 'lg' ? 'text-lg' : 'text-[13px]'
            }`}
            style={{ color: pal.text }}
          >
            {title}
          </span>
          <span
            className={`truncate ${size === 'sm' ? 'text-[7px]' : 'text-[10px]'}`}
            style={{ color: pal.dim }}
          >
            {author || 'Archival Edition'}
          </span>
        </div>
      )}

      {stage !== 'fallback' && activeSrc && (
        <img
          src={activeSrc}
          alt={title}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            // Reject 1x1 transparent GIF/PNG placeholders (e.g. Open Library missing cover stubs)
            if (e.currentTarget.naturalWidth <= 4 || e.currentTarget.naturalHeight <= 4) {
              setLoaded(false);
              setStage((prev) => (prev === 'primary' ? 'proxy' : 'fallback'));
              return;
            }
            setLoaded(true);
          }}
          onError={() => {
            setLoaded(false);
            setStage((prev) => (prev === 'primary' ? 'proxy' : 'fallback'));
          }}
          className={`absolute inset-0 h-full w-full object-cover transition-all duration-300 group-hover:scale-[1.03] ${
            loaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </div>
  );
}

// ===========================================================================
// Book Card (Apple Books × Literal.club Editorial Gallery Proportion)
// ===========================================================================
export function BookCard({
  book,
  onClick,
  onQuickRead,
  progress,
  formatHint,
}: {
  book: Book;
  onClick: () => void;
  onQuickRead?: () => void;
  progress?: number;
  formatHint?: string;
}) {
  const isAr = book.language === 'ar' || /[\u0600-\u06FF]/.test(book.title || '');
  const chapterCount = book.chapters?.length || 0;
  const metaText = [
    chapterCount > 0 ? `${chapterCount} 章` : formatHint || (book.formatType === 'pdf' ? 'PDF' : ''),
    book.estimatedMinutes ? `约 ${book.estimatedMinutes} 分钟` : '',
    book.language ? book.language.toUpperCase() : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="i2-pressable group flex w-full flex-col text-left">
      <div className="relative w-full transition-transform duration-200 ease-out group-hover:-translate-y-1">
        <button
          type="button"
          onClick={onClick}
          aria-label={`查看《${book.title}》详情`}
          className="block w-full cursor-pointer text-left focus-visible:outline-none"
        >
          <BookCoverThumb
            src={book.coverImage}
            title={book.title}
            author={book.author}
            year={book.year}
            size="md"
          />
        </button>
        {onQuickRead && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onQuickRead();
            }}
            aria-label={`立即开读《${book.title}》`}
            className="i2-glass-strong absolute right-2 bottom-2 z-20 inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium opacity-0 transition-opacity duration-200 group-hover:opacity-100 focus-visible:opacity-100 whitespace-nowrap"
          >
            <BookOpen className="h-3 w-3 shrink-0" />
            <span>开读</span>
          </button>
        )}
        {typeof progress === 'number' && progress > 0 && (
          <div className="i2-progress mt-2 h-[2px] w-full overflow-hidden rounded-full bg-[var(--color-one-border)]">
            <div className="h-full bg-[var(--color-one-accent)]" style={{ width: `${Math.min(100, progress)}%` }} />
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={onClick}
        className="mt-2.5 block w-full cursor-pointer text-left focus-visible:outline-none"
      >
        <h3
          dir={isAr ? 'rtl' : 'auto'}
          className={`line-clamp-2 font-serif text-[13.5px] font-semibold leading-snug text-[var(--color-one-text)] transition-colors group-hover:text-[var(--color-one-accent)] ${
            isAr ? 'text-[14.5px]' : ''
          }`}
        >
          {book.title}
        </h3>
        <p className="mt-0.5 line-clamp-1 text-[11px] text-[var(--color-one-text-muted)]">{book.author}</p>
        {metaText && (
          <p className="mt-0.5 text-[10.5px] tracking-wide tabular-nums text-[var(--color-one-text-dim)]">{metaText}</p>
        )}
      </button>
    </div>
  );
}

// ===========================================================================
// Archival Accession Metadata Item (Unboxed hairline definition list cell)
// ===========================================================================
function MetaItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-[var(--color-one-text-dim)]">{label}</dt>
      <dd className="mt-0.5 truncate font-medium text-[var(--color-one-text)] tabular-nums">{value}</dd>
    </div>
  );
}
