import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  BookOpen,
  BookMarked,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Compass,
  ExternalLink,
  FileText,
  Flame,
  FolderPlus,
  Globe,
  Heart,
  Highlighter,
  Home,
  Layers,
  LayoutGrid,
  Library,
  Link2,
  List,
  Menu,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
  Loader2,} from 'lucide-react';
import type { Book, BookAnnotation, Booklist, BookShelfItem, BookReadingLocation, Language, User } from '../../types/index.ts';
import type { LibraryAgentAction } from '../../utils/oneAgentController.ts';
import { isExcludedBookLike } from '../../utils/contentExclusion.ts';
import {
  ensureOfflineProgressSyncListener,
  flushPendingProgressSync,
  estimateReadingMinutesFromChars,
  listRecentReadingHistory,
  loadBookProgress,
  queuePendingProgressSync,
  saveBookProgress,
} from '../../utils/readerPreferences.ts';
import { OneBookReader, type ReadingProgressDetail } from './one/OneBookReader.tsx';
import { fromLegacyShelfProgress, normalizeReaderLocationRecord } from './one/engine/location.ts';
import { libraryIntelApi } from './intel/api.ts';
import { LibraryIntelligenceWorkspace } from './intel/LibraryIntelligenceWorkspace.tsx';
import type { ReaderFormat } from './one/engine/types.ts';
import { importExternalRecord, type ExternalRecord } from './ExternalBookSearch.tsx';
import { AppleSearchView } from './one/AppleSearchView.tsx';
import {
  ISLAMIC_OPEN_CLASSICS,
  hydrateIslamicClassicBook,
  type IslamicOpenClassic,
} from './islamicOpenCatalog.ts';
import {
  MODERN_CHINESE_OPEN_BOOKS,
  hydrateModernZhOpenBook,
  type ModernZhOpenBook,
} from './modernChineseCatalog.ts';
import { AppleGalleryBookCard, BookCover, CLOTH_PALETTES, hashTitle, LibraryBookCard } from './one/BookCover.tsx';
import { Bookshelf, type BookshelfBook } from './one/OneBookshelf.tsx';
import { BookImportModal } from './one/BookImportModal.tsx';
import { BookInspector } from './one/BookInspector.tsx';
import { LibraryNotesHub, type HydratedLibraryNote } from './one/LibraryNotesHub.tsx';
import { KnowledgeLinksDrawer } from './one/KnowledgeLinksDrawer.tsx';
import { Skeleton } from '../ui/interactions.tsx';
import {
  addDailyReadingSeconds,
  buildOfflineCachePayload,
  canDeleteUserBook,
  deleteLocalAnnotation,
  listOfflineCachedBookIds,
  loadAllLocalAnnotations,
  loadDailyReadingGoalState,
  loadReadingHistorySummary,
  loadLibraryCollections,
  loadLibraryViewPrefs,
  loadLocalImportedBooks,
  loadShelfMetaFallbackMap,
  listPendingLocalImportSyncs,
  loadLocalBookBinary,
  removeLocalImportedBook,
  saveLocalImportedBook,
  removePendingLocalImportSync,
  removeOfflineBookCache,
  saveDailyReadingGoalMinutes,
  saveLibraryCollections,
  saveLibraryViewPrefs,
  saveOfflineBookCache,
  saveBookReaderLocation,
  loadBookReaderLocation,
  saveShelfMetaFallback,
  type DailyReadingGoalState,
} from './one/libraryStorage.ts';
import {
  formatBookFormat,
  formatCategoryLabel,
  formatLanguageLabel,
  formatRelativeDate,
  isBookRtl,
  isPdfBook,
  isEpubBook,
  LIBRARY_COPY,
  resolveEffectiveProgress,
  resolveLibraryLocale,
  type CustomCollection,
  type LibraryNavSection,
  type LibrarySortKey,
  type LibraryViewMode,
  type ShelfFilterKey,
  type ShelfMetaFallback,
} from './one/libraryTypes.ts';
import { buildLocalSegments } from './one/readerCore.ts';
import { normalizeLibraryAuthor } from './one/authorMetadata.ts';
import { prewarmPdfWorker } from './one/pdfWorkerClient.ts';
import { arrayBufferToBase64Async } from './one/epubPdfImporter.ts';
import { getCapturedVocabBuffer, oneCoreBus } from '../../core/unifiedCore.ts';

const LIBRARY_UI_SANS_FONT =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', 'Microsoft YaHei', system-ui, sans-serif";

export interface DigitalLibraryProps {
  lang: Language;
  currentUser?: (Partial<User> & { id: string; memberNumber?: string }) | null;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  onBackToApp?: () => void;
  focusBookId?: string | null;
  focusBookSeq?: number;
  focusBookAutoRead?: boolean;
  quickAction?: (LibraryAgentAction & { action?: 'search' | 'upload' | 'shelf' }) | null;
  headerCommSlot?: React.ReactNode;
  onOpenProfile?: () => void;
  isActive?: boolean;
}

// ---- Compatibility exports preserved for OneLibraryViews.tsx ----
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
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'hero';
}) {
  return <BookCover src={src} title={title} author={author} year={year} size={size} />;
}

export function BookCard({
  book,
  progress,
  onClick,
  onQuickRead,
}: {
  book: Book;
  progress?: number;
  onClick: () => void;
  onQuickRead?: () => void;
}) {
  return (
    <LibraryBookCard
      book={book}
      progress={progress}
      onSelect={onClick}
      onQuickRead={onQuickRead}
    />
  );
}

const CATEGORIES = [
  'all',
  'literature',
  'history',
  'philosophy',
  'science',
  'islamic_studies',
  'religion',
  'education',
  'computer_science',
] as const;

export const DigitalLibrary: React.FC<DigitalLibraryProps> = ({
  lang,
  currentUser,
  theme = 'light',
  onBackToApp,
  focusBookId,
  focusBookSeq,
  focusBookAutoRead,
  quickAction,
  headerCommSlot,
  onOpenProfile,
  isActive = true,
}) => {
  const locale = resolveLibraryLocale(lang);
  const t = LIBRARY_COPY[locale];
  const uiRtl = locale === 'ar';

  // Core data state (existing server books + user shelf + local offline imports)
  const [books, setBooks] = useState<Book[]>([]);
  const [shelfItems, setShelfItems] = useState<BookShelfItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [offlineIds, setOfflineIds] = useState<Set<string>>(() => new Set());
  const [cachingBookId, setCachingBookId] = useState<string | null>(null);

  // Private Library metadata is namespaced by account, never shared across logins.
  const storageOwnerId = currentUser?.id || 'guest';
  const [collectionsState, setCollectionsState] = useState(() => ({
    ownerId: storageOwnerId,
    items: loadLibraryCollections(storageOwnerId),
  }));
  const collections = collectionsState.ownerId === storageOwnerId ? collectionsState.items : [];
  const setCollections = (items: CustomCollection[]) => setCollectionsState({ ownerId: storageOwnerId, items });
  const [metaFallbackState, setMetaFallbackState] = useState(() => ({
    ownerId: storageOwnerId,
    items: loadShelfMetaFallbackMap(storageOwnerId),
  }));
  const metaFallback = metaFallbackState.ownerId === storageOwnerId ? metaFallbackState.items : {};
  const setMetaFallback = (items: Record<string, ShelfMetaFallback>) => setMetaFallbackState({ ownerId: storageOwnerId, items });
  useEffect(() => {
    setCollectionsState({ ownerId: storageOwnerId, items: loadLibraryCollections(storageOwnerId) });
    setMetaFallbackState({ ownerId: storageOwnerId, items: loadShelfMetaFallbackMap(storageOwnerId) });
  }, [storageOwnerId]);
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');

  // Navigation & view state (defaults to Apple Books Home)
  const [navSection, setNavSection] = useState<LibraryNavSection>('home');
  const [booklists, setBooklists] = useState<Booklist[]>([]);
  const [creatingBooklist, setCreatingBooklist] = useState(false);
  const [newBooklistTitle, setNewBooklistTitle] = useState('');
  const [newBooklistDesc, setNewBooklistDesc] = useState('');
  useEffect(() => {
    if (navSection !== 'explore') return;
    let alive = true;
    fetch('/api/library/booklists', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && Array.isArray(d?.booklists)) setBooklists(d.booklists);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [navSection]);

  // 首页直连外部书源策展书架（Shamela / QuranGallery / Turath / IslamHouse / Waqfeya / NYU ACO / Gutenberg）
  const [homeShelves, setHomeShelves] = useState<Array<{
    id: string;
    title: { zh: string; en: string; ar: string };
    subtitle: { zh: string; en: string; ar: string };
    books: ExternalRecord[];
  }>>([]);
  const [rotatingBooks, setRotatingBooks] = useState<ExternalRecord[]>([]);
  const [resourceCategory, setResourceCategory] = useState('全部');
  const [categoryBooks, setCategoryBooks] = useState<ExternalRecord[]>([]);
  const [openingExternalId, setOpeningExternalId] = useState<string | null>(null);
  const [cloudDownloadingIds, setCloudDownloadingIds] = useState<Set<string>>(() => new Set());
  const [cloudDownloadedIds, setCloudDownloadedIds] = useState<Set<string>>(() => new Set());
  const [inspectedExternalRecord, setInspectedExternalRecord] = useState<ExternalRecord | null>(null);
  const [externalOpenNotice, setExternalOpenNotice] = useState<{ title: string; message: string; officialUrl?: string } | null>(null);

  useEffect(() => {
    if (resourceCategory === '全部') { setCategoryBooks([]); return; }
    let alive = true;
    fetch(`/api/library/resource-browse?category=${encodeURIComponent(resourceCategory)}`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && Array.isArray(d?.books)) setCategoryBooks(d.books.filter((b: ExternalRecord) => !isExcludedBookLike(b))); })
      .catch(() => {});
    return () => { alive = false; };
  }, [resourceCategory]);

  useEffect(() => {
    let alive = true;
    const load = () => {
      fetch('/api/library/home-curated', { credentials: 'include' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!alive) return;
          if (Array.isArray(d?.shelves) && d.shelves.length > 0) {
            const cleanShelves = d.shelves.map((s: any) => ({
              ...s,
              books: Array.isArray(s.books) ? s.books.filter((b: ExternalRecord) => !isExcludedBookLike(b)) : [],
            }));
            setHomeShelves(cleanShelves);
            setRotatingBooks(cleanShelves.flatMap((s: any) => s.books || []).slice(0, 12));
          }
        })
        .catch(() => {});
    };
    load();
    const timer = window.setInterval(load, 5 * 60 * 1000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);
  const [shelfFilter, setShelfFilter] = useState<ShelfFilterKey>('all');
  const [knowledgeLinksOpen, setKnowledgeLinksOpen] = useState(false);
  const [serverDueFlashcards, setServerDueFlashcards] = useState<number>(0);
  const [localCapturedVocabCount, setLocalCapturedVocabCount] = useState<number>(() =>
    getCapturedVocabBuffer().filter((item) => !item.synced).length
  );
  const dueFlashcardsCount = serverDueFlashcards + localCapturedVocabCount;
  const openLanguageFlashcards = useCallback(() => {
    oneCoreBus.emit('one:navigate', { tab: 'arabic-learning', targetId: 'flashcards' });
  }, []);
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const initialPrefs = useMemo(() => loadLibraryViewPrefs(), []);
  const [viewMode, setViewMode] = useState<LibraryViewMode>(initialPrefs.viewMode);
  const [shelfOpenId, setShelfOpenId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<LibrarySortKey>((initialPrefs.sortBy as LibrarySortKey) || 'recent');
  const [dailyGoal, setDailyGoal] = useState<DailyReadingGoalState>(() => loadDailyReadingGoalState(storageOwnerId));
  const [goalPickerOpen, setGoalPickerOpen] = useState(false);
  const [goalCollapsed, setGoalCollapsed] = useState<boolean>(() => {
    try { return window.localStorage.getItem('one_library_goal_collapsed') === '1'; } catch { return false; }
  });
  const toggleGoalCollapsed = useCallback(() => {
    setGoalCollapsed((prev) => {
      const next = !prev;
      try { window.localStorage.setItem('one_library_goal_collapsed', next ? '1' : '0'); } catch {}
      return next;
    });
  }, []);
  const prevReadStripRef = useRef<HTMLDivElement>(null);
  const [notesVersion, setNotesVersion] = useState(0);
  const [remoteNotesByBook, setRemoteNotesByBook] = useState<Record<string, BookAnnotation[]>>({});
  const [notesLoading, setNotesLoading] = useState(false);

  useEffect(() => {
    setDailyGoal(loadDailyReadingGoalState(storageOwnerId));
  }, [storageOwnerId]);

  // Explore filters
  const [exploreCategory, setExploreCategory] = useState<string>('all');
  const [exploreLanguage, setExploreLanguage] = useState<string>('all');
  const [exploreFormat, setExploreFormat] = useState<string>('all');

  // True 3-device layout state (Desktop resizable sidebar + right inspector, Tablet collapsible sidebar + sheet, Mobile single column + bottom nav)
  const [sidebarWidth, setSidebarWidth] = useState<number>(232);
  const [tabletSidebarOpen, setTabletSidebarOpen] = useState<boolean>(false);
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState<boolean>(false);
  const [importModalOpen, setImportModalOpen] = useState<boolean>(false);
  const [pendingImportFiles, setPendingImportFiles] = useState<File[] | null>(null);
  const [libraryDropActive, setLibraryDropActive] = useState<boolean>(false);
  const dragDepthRef = useRef(0);

  // Active reader state
  const [readingSession, setReadingSession] = useState<{
    book: Book;
    initialChapterIndex?: number;
    initialSegmentIndex?: number;
    initialPageNumber?: number;
    initialEpubCfi?: string;
    initialReaderLocation?: BookReadingLocation | null;
  } | null>(null);

  const intelDocumentOwnersRef = useRef<Map<string, string>>(new Map());
  const intelReaderLocationsRef = useRef<Map<string, BookReadingLocation>>(new Map());

  // Sync live due flashcards count from Language Center + captured vocab buffer
  useEffect(() => {
    let alive = true;
    fetch('/api/language-intel/vocabulary/due', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!alive || !data) return;
        const arr = Array.isArray(data?.cards) ? data.cards : Array.isArray(data?.items) ? data.items : [];
        setServerDueFlashcards(arr.length);
      })
      .catch(() => {});
    const refreshLocal = () => {
      setLocalCapturedVocabCount(getCapturedVocabBuffer().filter((item) => !item.synced).length);
    };
    refreshLocal();
    const offVocab = oneCoreBus.on('one:vocab:captured', refreshLocal);
    return () => {
      alive = false;
      offVocab();
    };
  }, [currentUser?.id, readingSession]);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const resizingRef = useRef<boolean>(false);
  const libraryLoadEpochRef = useRef(0);

  // Persist grid/list & sort prefs
  useEffect(() => {
    saveLibraryViewPrefs({ viewMode, sortBy });
  }, [sortBy, viewMode]);

  // Keep offline progress records and retry requests inside the active account.
  useEffect(() => {
    ensureOfflineProgressSyncListener(storageOwnerId);
    void flushPendingProgressSync(storageOwnerId);
  }, [storageOwnerId]);

  // Live daily reading timer while a book/PDF is open in OneBookReader
  useEffect(() => {
    if (!readingSession) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      setDailyGoal(addDailyReadingSeconds(storageOwnerId, 5));
    }, 5000);
    return () => window.clearInterval(timer);
  }, [readingSession, storageOwnerId]);

  // Warm the PDF worker once without coupling it to account changes.
  useEffect(() => {
    const idle = (window as unknown as { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
    if (typeof idle === 'function') {
      idle(() => prewarmPdfWorker());
      return;
    }
    const timer = window.setTimeout(() => prewarmPdfWorker(), 600);
    return () => window.clearTimeout(timer);
  }, []);

  // Load existing server catalog, user shelf, local offline imports, and offline cache IDs
  const fetchLibraryData = useCallback(async (signal?: AbortSignal) => {
    const requestId = ++libraryLoadEpochRef.current;
    // Do not leave the previous account's shelf visible while the next account loads.
    setBooks([]);
    setShelfItems([]);
    setOfflineIds(new Set());
    setSelectedBookId(null);
    setLoading(true);
    try {
      const [booksRes, shelfRes, localImports, cachedIds] = await Promise.all([
        fetch('/api/library/books', { credentials: 'include', signal }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/library/shelf', { credentials: 'include', signal }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        loadLocalImportedBooks(currentUser?.id || 'guest'),
        listOfflineCachedBookIds(),
      ]);

      // Account changes can overlap slow HTTP/IndexedDB reads. Only the newest
      // request is allowed to publish its results into the shared UI state.
      if (signal?.aborted || requestId !== libraryLoadEpochRef.current) return;

      const serverBooks: Book[] = (Array.isArray(booksRes?.books)
        ? booksRes.books
        : Array.isArray(booksRes)
          ? booksRes
          : []
      ).filter((b: Book) => !isExcludedBookLike(b));
      const mergedMap = new Map<string, Book>();
      serverBooks.forEach((b) => mergedMap.set(b.id, b));
      localImports.forEach((b) => {
        if (!mergedMap.has(b.id) && !isExcludedBookLike(b)) mergedMap.set(b.id, b);
      });
      const allBooks = Array.from(mergedMap.values());
      setBooks(allBooks);

      const serverShelf: BookShelfItem[] = Array.isArray(shelfRes?.items)
        ? shelfRes.items.map((it: any) => ({
            id: it.id,
            userId: it.userId,
            bookId: it.bookId,
            status: it.status,
            progress: it.progress,
            lastReadChapterId: it.lastReadChapterId,
            lastReadPage: it.lastReadPage,
            totalPages: it.totalPages,
            lastReadScrollRatio: it.lastReadScrollRatio,
            lastReadSegmentIndex: it.lastReadSegmentIndex,
            lastReadEpubCfi: it.lastReadEpubCfi,
            readerLocation: it.readerLocation,
            isFavorite: it.isFavorite,
            collections: it.collections,
            savedAt: it.savedAt,
            updatedAt: it.updatedAt,
          }))
        : [];
      setShelfItems(serverShelf);
      setOfflineIds(new Set(cachedIds));

      setSelectedBookId((current) =>
        current && allBooks.some((book) => book.id === current)
          ? current
          : allBooks[0]?.id ?? null
      );
    } finally {
      if (!signal?.aborted && requestId === libraryLoadEpochRef.current) {
        setLoading(false);
      }
    }
  }, [currentUser?.id]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchLibraryData(controller.signal);
    return () => {
      controller.abort();
      libraryLoadEpochRef.current += 1;
    };
  }, [currentUser?.id, fetchLibraryData]);


  // Retry account-owned imports after a network interruption. The endpoint also
  // verifies expectedOwnerId so a retry cannot cross an account switch.
  const syncPendingLocalImports = useCallback(async () => {
    const ownerId = currentUser?.id;
    if (!ownerId || ownerId === 'guest' || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
    const pending = await listPendingLocalImportSyncs(ownerId);
    let syncedAny = false;
    for (const item of pending) {
      try {
        const binary = await loadLocalBookBinary(item.bookId);
        if (!binary?.data?.byteLength) continue;
        const fileBase64 = await arrayBufferToBase64Async(binary.data);
        const response = await fetch('/api/library/upload-pdf', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            expectedOwnerId: ownerId,
            title: item.title,
            author: item.author,
            language: item.language,
            publisher: item.publisher,
            year: item.year,
            description: item.description,
            filename: item.filename,
            mimeType: item.mimeType,
            fileBase64,
            coverImageBase64: item.coverImageBase64,
            pageCount: item.pageCount,
            cleanPages: item.cleanPages,
            chapters: item.chapters.length > 0 ? item.chapters : undefined,
            duplicatePolicy: 'preserve_distinct',
          }),
        });
        const data = await response.json().catch(() => null);
        // Keep the metadata and original binary until the server confirms the
        // deterministic private ID expected by this local import.
        if (!response.ok || !data?.success || data.book?.id !== item.bookId) continue;
        await removePendingLocalImportSync(item.bookId, ownerId);
        syncedAny = true;
      } catch {
        // Retry on the next reconnect or Library open.
      }
    }
    if (syncedAny) await fetchLibraryData();
  }, [currentUser?.id, fetchLibraryData]);

  useEffect(() => {
    const retry = () => { void syncPendingLocalImports(); };
    window.addEventListener('online', retry);
    window.addEventListener('one-library:pending-import-sync', retry);
    void syncPendingLocalImports();
    return () => {
      window.removeEventListener('online', retry);
      window.removeEventListener('one-library:pending-import-sync', retry);
    };
  }, [syncPendingLocalImports]);

  // Quick lookup maps
  const shelfByBookId = useMemo(() => {
    const map = new Map<string, BookShelfItem>();
    shelfItems.forEach((s) => map.set(s.bookId, s));
    return map;
  }, [shelfItems]);

  const localHistoryByBookId = useMemo(() => {
    const map = new Map<string, { progressPct: number; updatedAt: string; pageNumber: number }>();
    try {
      listRecentReadingHistory(80, storageOwnerId).forEach((rec) => {
        map.set(rec.bookKey, {
          progressPct: rec.progressPct,
          updatedAt: rec.updatedAt,
          pageNumber: rec.pageNumber,
        });
      });
    } catch {}
    return map;
  }, [books, readingSession, storageOwnerId]);

  const getProgress = useCallback(
    (book: Book) => {
      const shelf = shelfByBookId.get(book.id);
      const local = localHistoryByBookId.get(book.id) || loadBookProgress(book.id, storageOwnerId);
      return resolveEffectiveProgress(book, shelf, local?.progressPct);
    },
    [localHistoryByBookId, shelfByBookId, storageOwnerId]
  );

  const getLastUpdatedTs = useCallback(
    (book: Book) => {
      const shelf = shelfByBookId.get(book.id);
      const local = localHistoryByBookId.get(book.id);
      const ts1 = shelf?.updatedAt ? Date.parse(shelf.updatedAt) : 0;
      const ts2 = local?.updatedAt ? Date.parse(local.updatedAt) : 0;
      return Math.max(Number.isFinite(ts1) ? ts1 : 0, Number.isFinite(ts2) ? ts2 : 0);
    },
    [localHistoryByBookId, shelfByBookId]
  );

  const isFavoriteBook = useCallback(
    (bookId: string) => {
      const shelf = shelfByBookId.get(bookId);
      if (typeof shelf?.isFavorite === 'boolean') return shelf.isFavorite;
      if (shelf?.status === 'favorite') return true;
      return Boolean(metaFallback[bookId]?.isFavorite);
    },
    [metaFallback, shelfByBookId]
  );

  const getBookCollections = useCallback(
    (bookId: string): string[] => {
      const shelf = shelfByBookId.get(bookId);
      const fromServer = Array.isArray(shelf?.collections) ? shelf.collections : [];
      const fromLocal = Array.isArray(metaFallback[bookId]?.collections) ? metaFallback[bookId].collections! : [];
      return Array.from(new Set([...fromServer, ...fromLocal]));
    },
    [metaFallback, shelfByBookId]
  );

  // Open reader cleanly (with optional chapter/segment/locator jump)
  const openReader = useCallback(
    async (
      book: Book,
      chapterId?: string,
      segmentIndex?: number,
      explicitOverride?: {
        chapterIndex?: number;
        pageNumber?: number;
        readerLocation?: BookReadingLocation | null;
      }
    ) => {
      // Auto re-hydrate open-access modern Chinese or Islamic full-text books if reloaded from metadata-only cache
      let resolvedBook = book;
      if (
        !isPdfBook(resolvedBook) &&
        !isEpubBook(resolvedBook) &&
        (!Array.isArray(resolvedBook.chapters) || resolvedBook.chapters.length === 0)
      ) {
        const modernSpec = MODERN_CHINESE_OPEN_BOOKS.find((m) => m.id === resolvedBook.id);
        const islamicSpec = ISLAMIC_OPEN_CLASSICS.find((c) => c.id === resolvedBook.id);
        if (modernSpec || islamicSpec) {
          setBookOpenError(null);
          setReadingPrepOverlay({
            title: resolvedBook.title,
            author: resolvedBook.author || '',
            language: resolvedBook.language,
            status: `正在重新装载《${resolvedBook.title}》完整全本…`,
          });
          try {
            const hydrated = modernSpec
              ? await hydrateModernZhOpenBook(modernSpec, (status) =>
                  setReadingPrepOverlay({ title: resolvedBook.title, author: resolvedBook.author || '', language: 'zh', status }),
                )
              : await hydrateIslamicClassicBook(islamicSpec!, (status) =>
                  setReadingPrepOverlay({ title: resolvedBook.title, author: resolvedBook.author || '', language: islamicSpec!.language, status }),
                );
            resolvedBook = { ...hydrated, ownerId: storageOwnerId };
            setBooks((prev) => [resolvedBook, ...prev.filter((b) => b.id !== resolvedBook.id)]);
          } catch (err) {
            setBookOpenError(err instanceof Error ? err.message : `《${resolvedBook.title}》加载失败，请稍后重试`);
            setReadingPrepOverlay(null);
            return;
          } finally {
            setReadingPrepOverlay(null);
          }
        }
      }
      const shelf = shelfByBookId.get(resolvedBook.id);
      const local = loadBookProgress(resolvedBook.id, storageOwnerId);
      const format: ReaderFormat = isPdfBook(resolvedBook) ? 'pdf' : isEpubBook(resolvedBook) ? 'epub' : 'text';
      const legacyLocation = shelf ? fromLegacyShelfProgress(resolvedBook.id, format, shelf) : null;
      const localLocation = await loadBookReaderLocation(resolvedBook.id, storageOwnerId);
      const intelLocation = intelDocumentOwnersRef.current.get(resolvedBook.id) === storageOwnerId
        ? intelReaderLocationsRef.current.get(resolvedBook.id)
        : null;
      const locationCandidates = [shelf?.readerLocation, legacyLocation, intelLocation, localLocation]
        .filter((value): value is BookReadingLocation => Boolean(value))
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      const initialReaderLocation = explicitOverride?.readerLocation ?? locationCandidates[0] ?? null;
      const position = initialReaderLocation?.locator;
      const initialChapterIndex =
        typeof explicitOverride?.chapterIndex === 'number' && explicitOverride.chapterIndex >= 0
          ? explicitOverride.chapterIndex
          : chapterId
            ? Math.max(0, (resolvedBook.chapters || []).findIndex((c) => c.id === chapterId))
            : 0;
      setReadingSession({
        book: resolvedBook,
        initialChapterIndex,
        initialSegmentIndex:
          segmentIndex ??
          (position?.type === 'segment' ? position.segmentIndex : undefined) ??
          shelf?.lastReadSegmentIndex,
        initialPageNumber:
          explicitOverride?.pageNumber ??
          (position?.type === 'pdf-page' ? position.page : undefined) ??
          shelf?.lastReadPage ??
          local?.pageNumber ??
          1,
        initialEpubCfi:
          (position?.type === 'epub-cfi' ? position.cfi : undefined) ??
          shelf?.lastReadEpubCfi,
        initialReaderLocation,
      });
      setInspectedExternalRecord(null);
      setSelectedBookId(book.id);
      setMobileInspectorOpen(false);
    },
    [shelfByBookId, storageOwnerId]
  );

  // 智能书库文档通过现有 ONE 阅读器打开；这里只使用已提取正文，绝不替换 PDF/EPUB 原生阅读引擎。
  const openIntelDocument = useCallback(async (docId: string, locator?: Record<string, unknown>) => {
    try {
      const [content, progress] = await Promise.all([
        libraryIntelApi.getReaderContent(docId),
        libraryIntelApi.getProgress(docId),
      ]);
      const doc = content.document;
      const chapters = content.chapters
        .filter((chapter) => chapter.text.trim())
        .map((chapter, index) => ({
          id: chapter.id || `intel_${docId}_ch_${index + 1}`,
          title: chapter.title || `正文 ${index + 1}`,
          content: chapter.text,
        }));
      if (chapters.length === 0) {
        throw new Error('这本书还没有可阅读的文本。若它是扫描 PDF，请先在智能书库中完成文字识别。');
      }

      const book: Book = {
        id: doc.id,
        title: doc.title || '未命名文档',
        author: doc.author || '',
        category: 'literature',
        language: doc.language || 'und',
        source: 'ONE 书库',
        description: '',
        readProgress: Math.max(0, Math.min(100, Math.round((progress?.percent ?? doc.progressPercent ?? 0) * (progress?.percent !== undefined ? 100 : 1)))),
        chapters,
        // Intelligence ingestion supplies extracted text, not the original PDF/EPUB binary.
        // Render that text in ONE Core while the original native format engines remain unchanged.
        formatType: 'text',
        textAvailability: 'full_text',
        totalChars: chapters.reduce((sum, chapter) => sum + chapter.content.length, 0),
        ownerId: doc.ownerId,
      };

      // Progress/annotations are per active reader, including shared/public documents.
      intelDocumentOwnersRef.current.set(doc.id, storageOwnerId);
      const remoteLocation = progress?.locator
        ? normalizeReaderLocationRecord({
            schemaVersion: 1,
            bookId: doc.id,
            format: 'text',
            locator: progress.locator,
            updatedAt: progress.updatedAt || doc.updatedAt || new Date().toISOString(),
          }, doc.id)
        : null;
      if (remoteLocation) intelReaderLocationsRef.current.set(doc.id, remoteLocation);

      // Apply explicit citation / search hit locator when provided
      if (locator && typeof locator === 'object') {
        const nowIso = new Date().toISOString();
        const directNormalized = normalizeReaderLocationRecord(
          { schemaVersion: 1, bookId: doc.id, format: 'text', locator, updatedAt: nowIso },
          doc.id
        );
        const locChapterId = typeof locator.chapterId === 'string' ? locator.chapterId : undefined;
        const locChapterTitle = typeof locator.chapterTitle === 'string' ? locator.chapterTitle.trim() : undefined;
        const locQuote = typeof locator.quote === 'string' ? locator.quote.trim() : undefined;
        const locPage =
          typeof locator.page === 'number' && locator.page > 0
            ? locator.page
            : typeof locator.pageNumber === 'number' && locator.pageNumber > 0
              ? locator.pageNumber
              : undefined;
        const locSegIdx = typeof locator.segmentIndex === 'number' && locator.segmentIndex >= 0 ? locator.segmentIndex : undefined;

        let targetChapterIdx = -1;
        if (locChapterId) {
          targetChapterIdx = chapters.findIndex((c) => c.id === locChapterId);
        }
        if (targetChapterIdx < 0 && locChapterTitle) {
          const normTitle = locChapterTitle.toLowerCase();
          targetChapterIdx = chapters.findIndex((c) => c.title.trim().toLowerCase() === normTitle || c.title.toLowerCase().includes(normTitle));
        }
        if (targetChapterIdx < 0 && locQuote && locQuote.length >= 6) {
          const probe = locQuote.slice(0, 32).toLowerCase();
          targetChapterIdx = chapters.findIndex((c) => c.content.toLowerCase().includes(probe));
        }

        let targetSegIdx = locSegIdx;
        let targetOffset = 0;
        if (targetSegIdx === undefined && (targetChapterIdx >= 0 || (locQuote && locQuote.length >= 6))) {
          const built = buildLocalSegments(book);
          if (locQuote && locQuote.length >= 6) {
            const probe = locQuote.slice(0, 36).toLowerCase();
            const matchedSeg = built.segments.find(
              (s) => (targetChapterIdx < 0 || s.chapterIndex === targetChapterIdx) && s.text.toLowerCase().includes(probe)
            ) || built.segments.find((s) => s.text.toLowerCase().includes(probe));
            if (matchedSeg) {
              targetChapterIdx = matchedSeg.chapterIndex;
              targetSegIdx = matchedSeg.index;
              const off = matchedSeg.text.toLowerCase().indexOf(probe);
              if (off >= 0) targetOffset = off;
            }
          }
          if (targetSegIdx === undefined && targetChapterIdx >= 0) {
            const chOutline = built.outline[targetChapterIdx];
            if (chOutline) targetSegIdx = chOutline.startSegmentIndex;
          }
        }

        const resolvedChapter = targetChapterIdx >= 0 ? chapters[targetChapterIdx] : undefined;
        const explicitReaderLocation: BookReadingLocation | null =
          directNormalized ||
          (targetSegIdx !== undefined
            ? {
                schemaVersion: 1,
                bookId: doc.id,
                format: 'text',
                locator: {
                  type: 'segment',
                  chapterId: resolvedChapter?.id || locChapterId,
                  segmentIndex: targetSegIdx,
                  offset: targetOffset,
                  progression: Math.min(1, Math.max(0, targetChapterIdx / Math.max(1, chapters.length))),
                },
                updatedAt: nowIso,
              }
            : null);

        await openReader(book, resolvedChapter?.id || locChapterId, targetSegIdx, {
          chapterIndex: targetChapterIdx >= 0 ? targetChapterIdx : undefined,
          pageNumber: locPage,
          readerLocation: explicitReaderLocation,
        });
        return;
      }

      await openReader(book);
    } catch (err) {
      const message = err instanceof Error ? err.message : '暂时无法打开这份文档。';
      window.alert(message);
    }
  }, [openReader, storageOwnerId]);

  // 明确由用户触发：将当前账号书架里已具备正文的书加入该账号的私有 FTS/知识索引。
  // 后端还会二次校验 session、书籍可见性与个人书架归属；无正文的扫描件不会伪造成功。
  const syncExistingShelfBooks = useCallback(async () => {
    const shelfBookIds = new Set(shelfItems.map((item) => item.bookId));
    const candidates = books.filter((book) => shelfBookIds.has(book.id));
    let indexed = 0;
    let skipped = 0;
    let failed = 0;
    for (const book of candidates) {
      // Book-list APIs may intentionally strip chapter bodies; let the authenticated
      // server read the canonical full text and decide whether it can be indexed.
      try {
        await libraryIntelApi.syncExistingShelfBook(book.id);
        indexed += 1;
      } catch (err) {
        const status = typeof err === 'object' && err !== null && 'status' in err
          ? Number((err as { status?: unknown }).status)
          : 0;
        if (status === 422) skipped += 1;
        else failed += 1;
      }
    }
    return { indexed, skipped, failed };
  }, [books, shelfItems]);

  // 打开任意开源全本（现代中文白话全本 / 伊斯兰原典全本 / 全网开放全文）：自动入架并丝滑直达 OneBookReader
  const [homeCuratedTab, setHomeCuratedTab] = useState<'featured' | 'fiction' | 'essay' | 'islamic'>('featured');
  const [readingPrepOverlay, setReadingPrepOverlay] = useState<{
    title: string;
    author: string;
    language?: string;
    status: string;
  } | null>(null);
  const [bookOpenError, setBookOpenError] = useState<string | null>(null);
  const topSearchInputRef = useRef<HTMLInputElement>(null);
  const [hydratingIslamicId, setHydratingIslamicId] = useState<string | null>(null);
  const handleOpenIslamicClassicBook = useCallback(
    async (book: Book) => {
      const ownedBook: Book = { ...book, ownerId: storageOwnerId };
      try {
        await saveLocalImportedBook(ownedBook, storageOwnerId);
      } catch {}
      setBooks((prev) => [ownedBook, ...prev.filter((b) => b.id !== ownedBook.id)]);
      await openReader(ownedBook);
    },
    [openReader, storageOwnerId],
  );
  const handleQuickOpenIslamicClassic = useCallback(
    async (classic: IslamicOpenClassic) => {
      if (hydratingIslamicId) return;
      setBookOpenError(null);
      setHydratingIslamicId(classic.id);
      setReadingPrepOverlay({
        title: classic.title,
        author: classic.author,
        language: classic.language,
        status: `正在同步《${classic.title}》开源原典全本…`,
      });
      try {
        const hydrated = await hydrateIslamicClassicBook(classic, (status) => {
          setReadingPrepOverlay({ title: classic.title, author: classic.author, language: classic.language, status });
        });
        await handleOpenIslamicClassicBook(hydrated);
      } catch (err) {
        setBookOpenError(err instanceof Error ? err.message : `同步《${classic.title}》失败，请稍后重试`);
      } finally {
        setHydratingIslamicId(null);
        setReadingPrepOverlay(null);
      }
    },
    [handleOpenIslamicClassicBook, hydratingIslamicId],
  );

  const [hydratingModernId, setHydratingModernId] = useState<string | null>(null);
  const handleQuickOpenModernZh = useCallback(
    async (spec: ModernZhOpenBook) => {
      if (hydratingModernId) return;
      setBookOpenError(null);
      setHydratingModernId(spec.id);
      setReadingPrepOverlay({
        title: spec.title,
        author: spec.author,
        language: 'zh',
        status: `正在加载《${spec.title}》现代白话简体全本…`,
      });
      try {
        const hydrated = await hydrateModernZhOpenBook(spec, (status) => {
          setReadingPrepOverlay({ title: spec.title, author: spec.author, language: 'zh', status });
        });
        await handleOpenIslamicClassicBook(hydrated);
      } catch (err) {
        setBookOpenError(err instanceof Error ? err.message : `同步《${spec.title}》失败，请稍后重试`);
      } finally {
        setHydratingModernId(null);
        setReadingPrepOverlay(null);
      }
    },
    [handleOpenIslamicClassicBook, hydratingModernId],
  );

  // 点书直接进书库、用自己的阅读器打开（Boss 2026-12-14）：先导入书架再开阅读器，不嵌页不跳外站。
  const openExternalInReader = useCallback(async (record: ExternalRecord) => {
    setExternalOpenNotice(null);
    setOpeningExternalId(record.id);
    try {
      const result = await importExternalRecord(record);
      if (!result.ok || !result.book) {
        // Fallback: if this is an open-access PDF/EPUB (e.g. IslamHouse / Archive.org), stream directly inside ONE Reader!
        const directUrl = record.pdfUrl || record.epubUrl;
        if (directUrl && /^https?:\/\//i.test(directUrl)) {
          const isEpub = (record.format || '').toLowerCase() === 'epub' || /\.epub(\?|$)/i.test(directUrl);
          const proxiedUrl = `/api/library/pdf-stream?url=${encodeURIComponent(directUrl)}&ext=${isEpub ? 'epub' : 'pdf'}`;
          const directBook: Book = {
            id: record.id || `open_${Date.now()}`,
            title: record.title,
            author: record.author || record.sourceName || '',
            category: 'islamic_studies',
            language: record.language || 'ar',
            source: record.sourceName === 'Internet Archive' ? 'Internet Archive' : 'Open Access',
            description: record.description || '',
            coverImage: record.coverImage,
            readProgress: 0,
            chapters: [],
            formatType: isEpub ? 'epub' : 'pdf',
            epubUrl: proxiedUrl,
            externalReadUrl: proxiedUrl,
            sourceUrl: record.sourceUrl,
            ownerId: storageOwnerId,
          };
          setBooks((prev) => [directBook, ...prev.filter((b) => b.id !== directBook.id)]);
          await openReader(directBook);
          return;
        }
        if (result.officialUrl) {
          setExternalOpenNotice({
            title: record.title,
            message: result.error || '该典籍由官方图书馆提供在线高清阅览。',
            officialUrl: result.officialUrl,
          });
          return;
        }
        throw new Error(result.error || '暂时打不开');
      }
      const book = result.book as Book;
      setBooks((prev) => [book, ...prev.filter((b) => b.id !== book.id)]);
      void fetchLibraryData();
      openReader(book);
    } finally {
      setOpeningExternalId((cur) => (cur === record.id ? null : cur));
    }
  }, [fetchLibraryData, openReader, storageOwnerId]);

  const handleCloudDownloadExternal = useCallback(async (record: ExternalRecord) => {
    setCloudDownloadingIds((prev) => new Set(prev).add(record.id));
    try {
      const result = await importExternalRecord(record);
      if (result.ok && result.book) {
        const book = result.book as Book;
        setBooks((prev) => [book, ...prev.filter((b) => b.id !== book.id)]);
        setCloudDownloadedIds((prev) => new Set(prev).add(record.id));
        void fetchLibraryData();
      } else if (result.officialUrl) {
        setExternalOpenNotice({
          title: record.title,
          message: result.error || '该典籍由官方图书馆提供在线高清阅览。',
          officialUrl: result.officialUrl,
        });
      }
    } catch {
      // ignore transient network failure
    } finally {
      setCloudDownloadingIds((prev) => {
        const next = new Set(prev);
        next.delete(record.id);
        return next;
      });
    }
  }, [fetchLibraryData]);

  const handleInspectExternalRecord = useCallback((record: ExternalRecord) => {
    const existing = books.find((b) => b.title.trim() === record.title.trim());
    if (existing) {
      setInspectedExternalRecord(null);
      setSelectedBookId(existing.id);
    } else {
      setInspectedExternalRecord(record);
    }
    if (window.innerWidth < 1280) setMobileInspectorOpen(true);
  }, [books]);

  const isRecordInShelf = useCallback(
    (record: ExternalRecord) =>
      cloudDownloadedIds.has(record.id) ||
      books.some((b) => b.title.trim() === record.title.trim()),
    [books, cloudDownloadedIds]
  );

  // Open a specific note, highlight, or bookmark directly inside the reader
  const handleOpenNoteInReader = useCallback(
    (book: Book, ann: BookAnnotation) => {
      const shelf = shelfByBookId.get(book.id);
      const local = loadBookProgress(book.id, storageOwnerId);
      const isCfi = Boolean(ann.chapterId && ann.chapterId.startsWith('epubcfi'));
      const format: ReaderFormat = isPdfBook(book) ? 'pdf' : isEpubBook(book) ? 'epub' : 'text';
      const initialReaderLocation: BookReadingLocation | null =
        ann.readerLocation
          ? {
              schemaVersion: 1,
              bookId: book.id,
              format,
              locator: ann.readerLocation,
              updatedAt: ann.createdAt,
            }
          : shelf?.readerLocation || null;
      const position = initialReaderLocation?.locator;
      const initialChapterIndex =
        ann.chapterId && !isCfi
          ? Math.max(0, (book.chapters || []).findIndex((c) => c.id === ann.chapterId))
          : 0;
      setReadingSession({
        book,
        initialChapterIndex,
        initialSegmentIndex: position?.type === 'segment' ? position.segmentIndex : shelf?.lastReadSegmentIndex,
        initialPageNumber:
          (position?.type === 'pdf-page' ? position.page : undefined) ??
          (typeof ann.pageIndex === 'number' && ann.pageIndex >= 1 ? ann.pageIndex : undefined) ??
          shelf?.lastReadPage ??
          local?.pageNumber ??
          1,
        initialEpubCfi: position?.type === 'epub-cfi' ? position.cfi : isCfi ? ann.chapterId : shelf?.lastReadEpubCfi,
        initialReaderLocation,
      });
      setInspectedExternalRecord(null);
                      setSelectedBookId(book.id);
      setMobileInspectorOpen(false);
    },
    [shelfByBookId, storageOwnerId]
  );

  // Softly hydrate remote annotations for recently touched books when entering Notes Hub
  useEffect(() => {
    if (navSection !== 'notes' || books.length === 0) return;
    let cancelled = false;
    const candidateIds = books
      .filter((b) => !b.id.startsWith('local_'))
      .slice(0, 12)
      .map((b) => b.id);
    if (candidateIds.length === 0) return;
    setNotesLoading(true);
    Promise.all(
      candidateIds.map(async (bid) => {
        try {
          const r = await fetch(`/api/library/books/${encodeURIComponent(bid)}/annotations`, {
            credentials: 'include',
          });
          if (!r.ok) return [bid, [] as BookAnnotation[]] as const;
          const data = await r.json();
          const list: BookAnnotation[] = Array.isArray(data?.annotations) ? data.annotations : [];
          return [bid, list] as const;
        } catch {
          return [bid, [] as BookAnnotation[]] as const;
        }
      })
    )
      .then((pairs) => {
        if (cancelled) return;
        const next: Record<string, BookAnnotation[]> = {};
        for (const [bid, list] of pairs) {
          if (list.length > 0) next[bid] = list;
        }
        setRemoteNotesByBook(next);
      })
      .finally(() => {
        if (!cancelled) setNotesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [books, navSection, notesVersion]);

  // Merged all-books notes & highlights (local + remote, deduped by id, newest first)
  const hydratedNotes = useMemo<HydratedLibraryNote[]>(() => {
    void notesVersion;
    const localMap = loadAllLocalAnnotations(storageOwnerId);
    const bookById = new Map<string, Book>(books.map((b) => [b.id, b]));
    const merged = new Map<string, BookAnnotation>();
    for (const list of Object.values(remoteNotesByBook)) {
      for (const ann of list) merged.set(ann.id, ann);
    }
    for (const list of Object.values(localMap)) {
      for (const ann of list) merged.set(ann.id, ann);
    }
    return Array.from(merged.values())
      .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''))
      .map((annotation) => ({ annotation, book: bookById.get(annotation.bookId) }));
  }, [books, notesVersion, remoteNotesByBook, storageOwnerId]);

  const handleDeleteLibraryNote = useCallback(
    async (bookId: string, annotationId: string) => {
      deleteLocalAnnotation(bookId, annotationId, storageOwnerId);
      if (storageOwnerId !== 'shared') {
        deleteLocalAnnotation(bookId, annotationId, 'shared');
      }
      setRemoteNotesByBook((prev) => {
        const list = prev[bookId];
        if (!list) return prev;
        return { ...prev, [bookId]: list.filter((a) => a.id !== annotationId) };
      });
      setNotesVersion((v) => v + 1);
      if (!bookId.startsWith('local_')) {
        fetch(`/api/library/books/${encodeURIComponent(bookId)}/annotations/${encodeURIComponent(annotationId)}`, {
          method: 'DELETE',
          credentials: 'include',
        }).catch(() => {});
      }
    },
    [storageOwnerId]
  );

  const readingHistory = useMemo(
    () => loadReadingHistorySummary(storageOwnerId),
    [storageOwnerId, dailyGoal]
  );

  const finishedBooksCount = useMemo(
    () =>
      books.filter(
        (b) => (shelfByBookId.get(b.id)?.status === 'finished') || (shelfByBookId.get(b.id)?.progress || 0) >= 99
      ).length,
    [books, shelfByBookId]
  );

  // Handle focusBookId / quickAction external navigation from App.tsx (including freshly downloaded books from Jarvis)
  const focusRefreshAttemptRef = useRef<string>('');
  useEffect(() => {
    if (!focusBookId) return;
    const match = books.find((b) => b.id === focusBookId);
    if (!match) {
      const attemptKey = `${focusBookId}:${focusBookSeq || 0}`;
      if (!loading && focusRefreshAttemptRef.current !== attemptKey) {
        focusRefreshAttemptRef.current = attemptKey;
        void fetchLibraryData();
      }
      return;
    }
    setSelectedBookId(match.id);
    if (focusBookAutoRead) {
      openReader(match);
    } else if (window.innerWidth < 1024) {
      setMobileInspectorOpen(true);
    }
  }, [books, fetchLibraryData, focusBookAutoRead, focusBookId, focusBookSeq, loading, openReader]);

  useEffect(() => {
    if (!quickAction) return;
    if (quickAction.action === 'upload') {
      setImportModalOpen(true);
      return;
    }
    if (quickAction.query) {
      setSearchQuery(quickAction.query);
      if (quickAction.autoOpen && books.length > 0) {
        const q = quickAction.query.trim().toLowerCase();
        const found = books.find(
          (b) => b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q)
        );
        if (found) openReader(found);
      }
    }
  }, [books, openReader, quickAction]);

  // Desktop keyboard shortcuts (`/` search, `Esc` clear/close) — guarded by isActive
  useEffect(() => {
    if (!isActive || readingSession) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur();
        return;
      }
      if (e.key === '/' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        setNavSection('search');
      } else if (e.key === 'Escape') {
        if (importModalOpen) setImportModalOpen(false);
        else if (mobileInspectorOpen) setMobileInspectorOpen(false);
        else if (tabletSidebarOpen) setTabletSidebarOpen(false);
        else if (searchQuery) setSearchQuery('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [importModalOpen, isActive, mobileInspectorOpen, readingSession, searchQuery, tabletSidebarOpen]);

  // Desktop resizable sidebar drag handler
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!resizingRef.current) return;
      const next = uiRtl ? window.innerWidth - e.clientX : e.clientX;
      setSidebarWidth(Math.min(300, Math.max(196, next)));
    };
    const onMouseUp = () => {
      resizingRef.current = false;
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [uiRtl]);

  // Favorite & collection mutation helpers (server + local fallback)
  const handleToggleFavorite = useCallback(
    (book: Book) => {
      const nextFav = !isFavoriteBook(book.id);
      const nextMap = saveShelfMetaFallback(book.id, { isFavorite: nextFav }, storageOwnerId);
      setMetaFallback({ ...nextMap });
      setShelfItems((prev) => {
        const exists = prev.find((s) => s.bookId === book.id);
        if (exists) return prev.map((s) => (s.bookId === book.id ? { ...s, isFavorite: nextFav } : s));
        return [
          ...prev,
          {
            id: `local_shelf_${book.id}`,
            userId: currentUser?.id || 'local',
            bookId: book.id,
            status: nextFav ? 'favorite' : 'want_to_read',
            progress: getProgress(book),
            isFavorite: nextFav,
            savedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ];
      });
      void fetch(`/api/library/shelf/${encodeURIComponent(book.id)}/meta`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ isFavorite: nextFav }),
      }).catch(() => {});
    },
    [currentUser?.id, getProgress, isFavoriteBook, storageOwnerId]
  );

  const handleChangeShelfStatus = useCallback(
    (book: Book, status: 'reading' | 'want_to_read' | 'finished') => {
      const nextProgress = status === 'finished' ? 100 : status === 'reading' ? Math.max(1, getProgress(book)) : getProgress(book);
      setShelfItems((prev) => {
        const exists = prev.find((s) => s.bookId === book.id);
        if (exists) {
          return prev.map((s) =>
            s.bookId === book.id
              ? { ...s, status, progress: nextProgress, updatedAt: new Date().toISOString() }
              : s
          );
        }
        return [
          ...prev,
          {
            id: `local_shelf_${book.id}`,
            userId: currentUser?.id || 'local',
            bookId: book.id,
            status,
            progress: nextProgress,
            isFavorite: isFavoriteBook(book.id),
            savedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ];
      });
      void fetch(`/api/library/shelf/${encodeURIComponent(book.id)}/meta`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status, progress: nextProgress }),
      }).catch(() => {});
    },
    [currentUser?.id, getProgress, isFavoriteBook]
  );

  const handleToggleCollection = useCallback(
    (book: Book, collectionId: string) => {
      const current = getBookCollections(book.id);
      const next = current.includes(collectionId)
        ? current.filter((c) => c !== collectionId)
        : [...current, collectionId];
      const nextMap = saveShelfMetaFallback(book.id, { collections: next }, storageOwnerId);
      setMetaFallback({ ...nextMap });
      setShelfItems((prev) => {
        const exists = prev.find((s) => s.bookId === book.id);
        if (exists) return prev.map((s) => (s.bookId === book.id ? { ...s, collections: next } : s));
        return prev;
      });
      void fetch(`/api/library/shelf/${encodeURIComponent(book.id)}/meta`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ collections: next }),
      }).catch(() => {});
    },
    [getBookCollections, storageOwnerId]
  );

  const handleCreateCollection = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newCollectionName.trim().slice(0, 40);
    if (!name) return;
    const item: CustomCollection = {
      id: `col_${Date.now().toString(36)}`,
      name,
      createdAt: new Date().toISOString(),
    };
    const next = [...collections, item];
    setCollections(next);
    saveLibraryCollections(next, storageOwnerId);
    setNewCollectionName('');
    setCreatingCollection(false);
    setNavSection('library');
    setShelfFilter(`col:${item.id}`);
  };

  const handleDeleteCollection = useCallback(
    (collectionId: string) => {
      const next = collections.filter((c) => c.id !== collectionId);
      setCollections(next);
      saveLibraryCollections(next, storageOwnerId);
      if (shelfFilter === `col:${collectionId}`) {
        setShelfFilter('all');
      }
    },
    [collections, shelfFilter, storageOwnerId]
  );

  const handleDeleteBook = useCallback(
    async (targetBook: Book) => {
      await removeLocalImportedBook(targetBook.id, storageOwnerId);
      if (!targetBook.id.startsWith('local_')) {
        try {
          await fetch(`/api/library/books/${encodeURIComponent(targetBook.id)}`, {
            method: 'DELETE',
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
            credentials: 'include',
          });
        } catch {}
      }
      setBooks((prev) => {
        const remaining = prev.filter((b) => b.id !== targetBook.id);
        setSelectedBookId((cur) => (cur === targetBook.id ? remaining[0]?.id ?? null : cur));
        return remaining;
      });
      setShelfItems((prev) => prev.filter((s) => s.bookId !== targetBook.id));
      setOfflineIds((prev) => {
        if (!prev.has(targetBook.id)) return prev;
        const next = new Set(prev);
        next.delete(targetBook.id);
        return next;
      });
      setMobileInspectorOpen(false);
    },
    [storageOwnerId]
  );

  // Toggle offline cache from BookInspector
  const handleToggleOfflineCache = useCallback(
    async (book: Book) => {
      if (offlineIds.has(book.id)) {
        await removeOfflineBookCache(book.id);
        setOfflineIds((prev) => {
          const next = new Set(prev);
          next.delete(book.id);
          return next;
        });
        return;
      }
      setCachingBookId(book.id);
      try {
        let cachedOk = false;
        const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/segments?start=0&limit=400`, {
          credentials: 'include',
        }).catch(() => null);
        if (res?.ok) {
          const data = await res.json();
          if (Array.isArray(data?.segments) && data.segments.length > 0) {
            cachedOk = await saveOfflineBookCache(
              buildOfflineCachePayload(book, data.outline || [], data.segments)
            );
          }
        }
        if (!cachedOk) {
          const local = buildLocalSegments(book);
          cachedOk = await saveOfflineBookCache(buildOfflineCachePayload(book, local.outline, local.segments));
        }
        if (cachedOk) {
          setOfflineIds((prev) => new Set(prev).add(book.id));
        }
      } finally {
        setCachingBookId(null);
      }
    },
    [offlineIds]
  );

  // Share book + progress
  const handleShareBook = useCallback((book: Book, progress: number) => {
    const shareText = `《${book.title}》 · ${normalizeLibraryAuthor(book.author)}${progress > 0 ? ` (${progress}%)` : ''} — ONE Library`;
    navigator.clipboard?.writeText(shareText).catch(() => {});
  }, []);

  // Save reading progress callback passed to OneBookReader
  const handleSaveReadingProgress = useCallback(
    (
      book: Book,
      pct: number,
      chapterId?: string,
      chapterTitle?: string,
      detail?: ReadingProgressDetail
    ) => {
      const now = new Date().toISOString();
      if (intelDocumentOwnersRef.current.get(book.id) === storageOwnerId) {
        const currentLocation = detail?.readerLocation || intelReaderLocationsRef.current.get(book.id);
        if (currentLocation) intelReaderLocationsRef.current.set(book.id, currentLocation);
        void libraryIntelApi.saveProgress(
          book.id,
          Math.max(0, Math.min(1, pct / 100)),
          currentLocation?.locator as unknown as Record<string, unknown> | undefined,
        ).catch(() => {});
      }

      saveBookProgress({
        bookKey: book.id,
        accountId: storageOwnerId,
        title: book.title,
        sourceUrl: book.externalReadUrl,
        pageNumber: detail?.pageNumber || 1,
        totalPages: detail?.totalPages || book.pageCount || 1,
        chapterId,
        chapterTitle,
        scrollRatio: detail?.scrollRatio || 0,
        progressPct: pct,
        bookmarks: loadBookProgress(book.id, storageOwnerId)?.bookmarks || [],
        updatedAt: now,
      });

      setShelfItems((prev) => {
        const exists = prev.find((s) => s.bookId === book.id);
        if (exists) {
          return prev.map((s) =>
            s.bookId === book.id
              ? {
                  ...s,
                  progress: pct,
                  status: pct >= 99 ? 'finished' : 'reading',
                  lastReadChapterId: chapterId || s.lastReadChapterId,
                  lastReadPage: detail?.pageNumber ?? s.lastReadPage,
                  lastReadSegmentIndex: detail?.segmentIndex ?? s.lastReadSegmentIndex,
                  lastReadEpubCfi: detail?.cfi ?? s.lastReadEpubCfi,
                  readerLocation: detail?.readerLocation ?? s.readerLocation,
                  updatedAt: now,
                }
              : s
          );
        }
        return [
          {
            id: `shelf_${book.id}`,
            userId: currentUser?.id || 'local',
            bookId: book.id,
            status: pct >= 99 ? 'finished' : 'reading',
            progress: pct,
            lastReadChapterId: chapterId,
            lastReadPage: detail?.pageNumber,
            lastReadSegmentIndex: detail?.segmentIndex,
            lastReadEpubCfi: detail?.cfi,
            readerLocation: detail?.readerLocation,
            savedAt: now,
            updatedAt: now,
          },
          ...prev,
        ];
      });

      if (detail?.readerLocation) {
        void saveBookReaderLocation(detail.readerLocation, storageOwnerId);
      }

      const body = {
        expectedOwnerId: storageOwnerId,
        progress: pct,
        chapterId,
        pageNumber: detail?.pageNumber,
        totalPages: detail?.totalPages,
        scrollRatio: detail?.scrollRatio,
        segmentIndex: detail?.segmentIndex,
        cfi: detail?.cfi,
        readerLocation: detail?.readerLocation,
        clientUpdatedAt: now,
      };
      const endpoint = `/api/library/books/${encodeURIComponent(book.id)}/reading-progress`;
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body),
      }).catch(() => {
        queuePendingProgressSync({
          bookId: book.id,
          accountId: storageOwnerId,
          kind: 'book',
          endpoint,
          body,
          clientUpdatedAt: now,
        });
      });
    },
    [storageOwnerId]
  );

  // Single Featured Continue Reading Book (Apple Books discipline: ONLY ONE active book highlighted!)
  const continueReadingBook = useMemo(() => {
    const candidates = books
      .map((b) => ({ book: b, progress: getProgress(b), ts: getLastUpdatedTs(b) }))
      .filter((x) => x.progress > 0 || x.ts > 0)
      .sort((a, b) => {
        // Prioritize actively reading (<100%) most recently touched
        const aActive = a.progress > 0 && a.progress < 100 ? 1 : 0;
        const bActive = b.progress > 0 && b.progress < 100 ? 1 : 0;
        if (aActive !== bActive) return bActive - aActive;
        return b.ts - a.ts;
      });
    return candidates[0] || (books[0] ? { book: books[0], progress: getProgress(books[0]), ts: getLastUpdatedTs(books[0]) } : null);
  }, [books, getLastUpdatedTs, getProgress]);

  // Previously Read horizontal strip items (Apple Books Home "之前读过")
  const previouslyReadItems = useMemo(() => {
    return books
      .filter((book) => book.id !== continueReadingBook?.book.id)
      .map((b) => ({ book: b, progress: getProgress(b), ts: getLastUpdatedTs(b) }))
      .sort((a, b) => {
        if (b.ts !== a.ts) return b.ts - a.ts;
        return b.progress - a.progress;
      })
      .slice(0, 12);
  }, [books, continueReadingBook, getLastUpdatedTs, getProgress]);

  // Filtered & sorted bookshelf items
  const filteredBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = books.filter((b) => {
      if (q) {
        const hay = `${b.title} ${b.author} ${b.description || ''} ${b.subjects || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (navSection === 'explore') {
        if (exploreCategory !== 'all' && b.category !== exploreCategory) return false;
        if (exploreLanguage !== 'all' && !String(b.language || '').toLowerCase().startsWith(exploreLanguage)) return false;
        if (exploreFormat !== 'all' && formatBookFormat(b).toLowerCase() !== exploreFormat) return false;
        return true;
      }
      if (navSection === 'history') {
        return getProgress(b) > 0 || getLastUpdatedTs(b) > 0;
      }
      if (navSection === 'home') {
        return true;
      }
      // My Library filters
      if (shelfFilter === 'favorites') return isFavoriteBook(b.id);
      if (shelfFilter === 'finished') return getProgress(b) >= 99 || shelfByBookId.get(b.id)?.status === 'finished';
      if (shelfFilter === 'want_to_read') {
        const pct = getProgress(b);
        const st = shelfByBookId.get(b.id)?.status;
        return st === 'want_to_read' || (pct === 0 && st !== 'finished');
      }
      if (shelfFilter === 'pdf_only') return formatBookFormat(b) === 'PDF';
      if (shelfFilter === 'books_only') return formatBookFormat(b) !== 'PDF';
      if (shelfFilter === 'recent_read') return getProgress(b) > 0 || getLastUpdatedTs(b) > 0;
      if (shelfFilter === 'recent_added') return true;
      if (shelfFilter.startsWith('col:')) {
        const colId = shelfFilter.slice(4);
        return getBookCollections(b.id).includes(colId);
      }
      return true;
    });

    const effectiveSort: LibrarySortKey =
      navSection === 'history' || shelfFilter === 'recent_read'
        ? 'recent'
        : shelfFilter === 'recent_added'
          ? 'added'
          : sortBy;

    list = [...list].sort((a, b) => {
      if (effectiveSort === 'recent') return getLastUpdatedTs(b) - getLastUpdatedTs(a);
      if (effectiveSort === 'added') {
        const ta = Date.parse(a.importedAt || shelfByBookId.get(a.id)?.savedAt || '') || 0;
        const tb = Date.parse(b.importedAt || shelfByBookId.get(b.id)?.savedAt || '') || 0;
        return tb - ta;
      }
      if (effectiveSort === 'title') return a.title.localeCompare(b.title);
      if (effectiveSort === 'author') return (a.author || '').localeCompare(b.author || '');
      if (effectiveSort === 'progress') return getProgress(b) - getProgress(a);
      return 0;
    });

    return list;
  }, [
    books,
    exploreCategory,
    exploreFormat,
    exploreLanguage,
    getBookCollections,
    getLastUpdatedTs,
    getProgress,
    isFavoriteBook,
    navSection,
    searchQuery,
    shelfByBookId,
    shelfFilter,
    sortBy,
  ]);

  // Shelf view: same filtered books, mapped to cloth spines (ONE palettes).
  const shelfBooks = useMemo<BookshelfBook[]>(
    () =>
      filteredBooks.map((book) => {
        const hash = hashTitle(book.title);
        const palette = CLOTH_PALETTES[hash % CLOTH_PALETTES.length];
        return {
          id: book.id,
          title: book.title,
          author: normalizeLibraryAuthor(book.author) || undefined,
          color: palette.bg,
          textColor: palette.ink,
          coverImage: book.coverImage || undefined,
          thickness: 34 + (hash % 5) * 4,
        };
      }),
    [filteredBooks],
  );

  const shelfOpenBook = shelfOpenId ? filteredBooks.find((b) => b.id === shelfOpenId) : undefined;

  const selectedBook = useMemo<Book | null>(() => {
    if (inspectedExternalRecord) {
      const existing = books.find((b) => b.title.trim() === inspectedExternalRecord.title.trim());
      if (existing) return existing;
      return {
        id: `preview:${inspectedExternalRecord.id}`,
        title: inspectedExternalRecord.title,
        author: inspectedExternalRecord.author || '',
        coverImage: inspectedExternalRecord.coverImage || '',
        category: (inspectedExternalRecord.metadata?.category as string) || '文学',
        language: inspectedExternalRecord.language || 'zh',
        description: inspectedExternalRecord.description || '',
        pageCount: inspectedExternalRecord.pageCount,
        chapters: [],
        source: 'Open Access',
        readProgress: 0,
        externalReadUrl: inspectedExternalRecord.pdfUrl || inspectedExternalRecord.sourceUrl,
        epubUrl: inspectedExternalRecord.epubUrl,
        createdAt: new Date().toISOString(),
      } as Book;
    }
    return books.find((b) => b.id === selectedBookId) || filteredBooks[0] || null;
  }, [books, filteredBooks, inspectedExternalRecord, selectedBookId]);

  // Full-screen Reader View when active — portal to document.body to escape stacking contexts
  if (readingSession) {
    const readerNode = (
      <OneBookReader
        book={readingSession.book}
        lang={lang}
        initialChapterIndex={readingSession.initialChapterIndex}
        initialSegmentIndex={readingSession.initialSegmentIndex}
        initialPageNumber={readingSession.initialPageNumber}
        initialEpubCfi={readingSession.initialEpubCfi}
        initialReaderLocation={readingSession.initialReaderLocation}
        onClose={() => {
          setReadingSession(null);
          setNotesVersion((v) => v + 1);
        }}
        onSaveProgress={(pct, chId, chTitle, detail) =>
          handleSaveReadingProgress(readingSession.book, pct, chId, chTitle, detail)
        }
        onBookUpdated={(updated) => {
          setReadingSession((prev) => (prev ? { ...prev, book: updated } : prev));
          setBooks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
        }}
      />
    );
    return typeof document !== 'undefined' ? createPortal(readerNode, document.body) : readerNode;
  }

  const isDark = theme === 'dark';

  // Reusable Sidebar Navigation Content (used in Desktop permanent pane & Tablet collapsible drawer)
  const renderSidebarContent = () => {
    const navItemCls = (active: boolean) =>
      `relative w-full flex items-center gap-2.5 px-3 py-2 rounded-[6px] text-[13px] transition-colors cursor-pointer ${
        active
          ? 'bg-[var(--i2-fill)] text-[var(--ink-primary)] font-medium'
          : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)]/60'
      }`;
    const activeEdge = (
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-1.5 start-0 w-[2px] rounded-full bg-[var(--accent-brass)]"
      />
    );

    return (
      <div className="h-full flex flex-col py-4 px-3 select-none">
        {/* Library navigation: Home + shelf filters. Search stays in the top toolbar. */}
        <nav className="space-y-0.5">
          <button
            type="button"
            onClick={() => {
              setNavSection('home');
              setSearchQuery('');
              setTabletSidebarOpen(false);
            }}
            className={navItemCls(navSection === 'home')}
          >
            {navSection === 'home' && activeEdge}
            <Home
              className={`w-4 h-4 shrink-0 ${
                navSection === 'home' ? 'text-[var(--accent-brass)]' : 'opacity-70'
              }`}
            />
            <span className="truncate">{t.home}</span>
          </button>

          <div className="px-3 pt-5 pb-1.5 atelier-mono text-[10px] font-medium uppercase tracking-[0.16em] text-[var(--ink-archive)]">
            {t.myLibrary}
          </div>
          {(
            [
              { id: 'all' as ShelfFilterKey, label: t.allBooks, icon: Library },
              { id: 'want_to_read' as ShelfFilterKey, label: t.wantToRead, icon: Clock },
              { id: 'finished' as ShelfFilterKey, label: t.finished, icon: CheckCircle2 },
              { id: 'books_only' as ShelfFilterKey, label: t.booksOnly, icon: BookOpen },
              { id: 'pdf_only' as ShelfFilterKey, label: t.pdfOnly, icon: FileText },
              { id: 'favorites' as ShelfFilterKey, label: t.favorites, icon: Heart },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = navSection === 'library' && shelfFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setNavSection('library');
                  setShelfFilter(item.id);
                  setTabletSidebarOpen(false);
                }}
                className={navItemCls(active)}
              >
                {active && activeEdge}
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? 'text-[var(--accent-brass)]' : 'opacity-70'
                  }`}
                />
                <span className="truncate flex-1 text-start">
                  {item.id === 'all' ? item.label : item.label}
                </span>
                {item.id === 'all' && (
                  <span className="atelier-mono text-[10.5px] text-[var(--ink-archive)] tabular-nums">
                    {books.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Notes, Intelligence, Discover & History */}
        <div className="mt-5 pt-4 border-t border-[var(--hairline)] space-y-0.5">
          <button
            type="button"
            onClick={() => {
              setNavSection('notes');
              setTabletSidebarOpen(false);
            }}
            className={navItemCls(navSection === 'notes')}
          >
            {navSection === 'notes' && activeEdge}
            <Highlighter
              className={`w-4 h-4 shrink-0 ${
                navSection === 'notes' ? 'text-[var(--accent-brass)]' : 'opacity-70'
              }`}
            />
            <span className="truncate flex-1 text-start">
              {locale === 'en' ? 'Notes & Highlights' : locale === 'ar' ? 'الملاحظات والتظليلات' : '笔记与划线'}
            </span>
            {hydratedNotes.length > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-[4px] text-[10px] tabular-nums font-medium ${
                  navSection === 'notes'
                    ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                    : 'bg-[var(--bg-console)] text-[var(--ink-archive)]'
                }`}
              >
                {hydratedNotes.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setNavSection('intelligence');
              setTabletSidebarOpen(false);
            }}
            className={navItemCls(navSection === 'intelligence')}
          >
            {navSection === 'intelligence' && activeEdge}
            <BookOpen
              className={`w-4 h-4 shrink-0 ${
                navSection === 'intelligence' ? 'text-[var(--accent-brass)]' : 'opacity-70'
              }`}
            />
            <span className="truncate flex-1 text-start">
              {locale === 'en' ? 'Intelligence' : locale === 'ar' ? 'الذكاء المعرفي' : '智能研究'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setNavSection('explore');
              setTabletSidebarOpen(false);
            }}
            className={navItemCls(navSection === 'explore')}
          >
            {navSection === 'explore' && activeEdge}
            <Compass
              className={`w-4 h-4 shrink-0 ${
                navSection === 'explore' ? 'text-[var(--accent-brass)]' : 'opacity-70'
              }`}
            />
            <span className="truncate">{t.explore}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setNavSection('history');
              setTabletSidebarOpen(false);
            }}
            className={navItemCls(navSection === 'history')}
          >
            {navSection === 'history' && activeEdge}
            <Clock
              className={`w-4 h-4 shrink-0 ${
                navSection === 'history' ? 'text-[var(--accent-brass)]' : 'opacity-70'
              }`}
            />
            <span className="truncate">{t.history}</span>
          </button>

          {/* Due Flashcards Quick-Jump to Language Center */}
          <button
            type="button"
            onClick={() => {
              setTabletSidebarOpen(false);
              openLanguageFlashcards();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-[6px] text-[13px] transition-colors text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)]/60 cursor-pointer"
          >
            <Layers className="w-4 h-4 text-[var(--accent-brass)] shrink-0" />
            <span className="truncate flex-1 text-start">
              {locale === 'en' ? 'Due Flashcards' : locale === 'ar' ? 'بطاقات المراجعة' : '待复习闪卡'}
            </span>
            <span
              className={`px-1.5 py-0.5 rounded-[4px] text-[10px] tabular-nums font-medium ${
                dueFlashcardsCount > 0
                  ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border border-[var(--accent-brass)]/25'
                  : 'bg-[var(--bg-console)] text-[var(--ink-archive)]'
              }`}
            >
              {dueFlashcardsCount}
            </span>
          </button>
        </div>

        {/* Custom Collections */}
        <div className="mt-5 pt-4 border-t border-[var(--hairline)] flex-1 overflow-y-auto">
          <div className="px-3 mb-2 flex items-center justify-between">
            <span className="atelier-mono text-[10px] font-medium uppercase tracking-[0.16em] text-[var(--ink-archive)]">
              {t.collections}
            </span>
            <button
              type="button"
              onClick={() => setCreatingCollection((v) => !v)}
              aria-label={t.newCollection}
              className="w-6 h-6 rounded-[5px] flex items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {creatingCollection && (
            <form onSubmit={handleCreateCollection} className="px-1.5 mb-2.5 space-y-1.5">
              <input
                type="text"
                autoFocus
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                placeholder={t.newCollectionPlaceholder}
                className="w-full px-2.5 py-1.5 rounded-[6px] text-[12.5px] bg-[var(--bg-elevated)] border border-[var(--hairline-strong)] focus:border-[var(--accent-brass)] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] outline-none"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setCreatingCollection(false)}
                  className="px-2 py-1 text-[11.5px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  className="px-2.5 py-1 rounded-[5px] text-[11.5px] font-medium bg-[var(--accent-brass)] text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] cursor-pointer"
                >
                  {t.create}
                </button>
              </div>
            </form>
          )}

          <div className="space-y-0.5">
            {collections.map((col) => {
              const key: ShelfFilterKey = `col:${col.id}`;
              const active = navSection === 'library' && shelfFilter === key;
              return (
                <div
                  key={col.id}
                  className={`relative group flex items-center gap-1 rounded-[6px] transition-colors ${
                    active
                      ? 'bg-[var(--i2-fill)] text-[var(--ink-primary)] font-medium'
                      : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)]/60'
                  }`}
                >
                  {active && activeEdge}
                  <button
                    type="button"
                    onClick={() => {
                      setNavSection('library');
                      setShelfFilter(key);
                      setTabletSidebarOpen(false);
                    }}
                    className="flex-1 min-w-0 flex items-center gap-2 px-3 py-1.5 text-[12.5px] text-start cursor-pointer"
                  >
                    <FolderPlus
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active ? 'text-[var(--accent-brass)]' : 'opacity-60'
                      }`}
                    />
                    <span className="truncate">{col.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteCollection(col.id)}
                    aria-label={locale === 'en' ? `Delete collection ${col.name}` : `删除书单 ${col.name}`}
                    className="w-6 h-6 mr-1 rounded-[4px] flex items-center justify-center opacity-0 group-hover:opacity-70 focus:opacity-100 hover:!opacity-100 hover:text-[var(--accent-vermilion)] transition-opacity shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {!currentUser?.id && (
          <p className="px-3 pb-2 text-[11px] leading-relaxed text-[var(--ink-archive)]">
            游客书架临时保存，3天后清空；登录后永久保存。
          </p>
        )}
      </div>
    );
  };

  return (
    <div
      dir={uiRtl ? 'rtl' : 'ltr'}
      style={{ fontFamily: LIBRARY_UI_SANS_FONT }}
      onDragEnter={(e) => {
        if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setLibraryDropActive(true);
      }}
      onDragOver={(e) => {
        if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
        e.preventDefault();
      }}
      onDragLeave={() => {
        if (dragDepthRef.current > 0) dragDepthRef.current -= 1;
        if (dragDepthRef.current <= 0) {
          dragDepthRef.current = 0;
          setLibraryDropActive(false);
        }
      }}
      onDrop={(e) => {
        dragDepthRef.current = 0;
        setLibraryDropActive(false);
        const files = e.dataTransfer?.files;
        if (!files || files.length === 0) return;
        const supported = Array.from(files).filter((f) =>
          /\.(pdf|epub|txt|md|markdown)$/i.test(f.name)
        );
        if (supported.length === 0) return;
        e.preventDefault();
        setPendingImportFiles(supported);
        setImportModalOpen(true);
      }}
      className={`one-library-root relative h-full w-full flex overflow-hidden bg-transparent text-[var(--ink-primary)] ${
        isDark ? 'dark' : ''
      }`}
    >
      {/* DESKTOP (>=1024px): Serene Recessed Architectural Library Rail */}
      <aside
        style={{ width: `${sidebarWidth}px` }}
        className="one-library-sidebar hidden lg:block shrink-0 bg-[var(--bg-desk)]/60 border-e border-[var(--hairline)] relative"
      >
        {renderSidebarContent()}
        <div
          role="separator"
          aria-orientation="vertical"
          onMouseDown={() => {
            resizingRef.current = true;
          }}
          className={`absolute inset-y-0 ${uiRtl ? 'left-0' : 'right-0'} w-1.5 cursor-col-resize hover:bg-[var(--accent-brass)]/25 transition-colors`}
        />
      </aside>

      {/* TABLET (768px–1023px): Collapsible Sidebar Drawer */}
      {tabletSidebarOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden bg-black/55 backdrop-blur-[2px]"
          onClick={() => setTabletSidebarOpen(false)}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="one-library-drawer w-64 h-full bg-[var(--bg-desk)] border-e border-[var(--hairline-strong)]"
          >
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* CENTER WORKSPACE (Shared fluid canvas tailored per breakpoint) */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Always-Live Sleek Top Quantum Search & Utility Bar (Direct Type Anywhere -> Instant Read) */}
        <div className="px-4 sm:px-8 py-3 flex items-center gap-3 border-b border-[var(--hairline)] bg-[var(--bg-paper)]/82 backdrop-blur-md">
          <button
            type="button"
            onClick={() => setTabletSidebarOpen(true)}
            aria-label="Menu"
            className="flex lg:hidden shrink-0 w-9 h-9 rounded-[6px] items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] cursor-pointer transition-colors"
          >
            <Menu className="w-4 h-4 stroke-[1.6]" />
          </button>
          {(navSection !== 'home' || searchQuery.trim().length > 0) && (
            <button
              type="button"
              onClick={() => {
                setNavSection('home');
                setSearchQuery('');
              }}
              aria-label={t.home}
              className="flex lg:hidden shrink-0 items-center gap-1 px-2.5 h-8 rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] text-[12px] font-medium text-[var(--ink-primary)] hover:border-[var(--accent-brass)]/50 transition-colors cursor-pointer"
            >
              <ArrowLeft className={`w-3.5 h-3.5 ${uiRtl ? 'rotate-180' : ''}`} />
              <span>{t.home}</span>
            </button>
          )}
          <div className="relative flex-1 min-w-0 flex items-center">
            <Search
              className={`w-[15px] h-[15px] stroke-[1.65] absolute ${
                uiRtl ? 'right-3' : 'left-3'
              } text-[var(--accent-brass)] pointer-events-none`}
            />
            <input
              ref={topSearchInputRef}
              type="text"
              value={searchQuery}
              onFocus={() => {
                if (navSection !== 'search' && navSection !== 'external') {
                  // Keep smooth focus without disruptive jump when empty; typing switches immediately
                }
              }}
              onChange={(e) => {
                const val = e.target.value;
                setSearchQuery(val);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchQuery('');
                  if (navSection === 'search') setNavSection('home');
                  topSearchInputRef.current?.blur();
                } else if (e.key === 'Enter' && !searchQuery.trim()) {
                  setNavSection('search');
                }
              }}
              placeholder={
                locale === 'en'
                  ? 'Search modern Chinese, Islamic classics, or any book to read directly…'
                  : locale === 'ar'
                    ? 'ابحث عن أي كتاب أو مؤلف للقراءة المباشرة…'
                    : '直接搜索书名、现代小说、散文、古兰经、圣训，点击即看…'
              }
              aria-label={locale === 'en' ? 'Search library' : '搜索图书馆'}
              className={`w-full h-9 ${
                uiRtl ? 'pr-9 pl-8' : 'pl-9 pr-8'
              } rounded-[7px] text-[13.5px] bg-[var(--bg-elevated)]/90 text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] border border-[var(--hairline-strong)] focus:border-[var(--accent-brass)] focus:bg-[var(--bg-elevated)] outline-none transition-all`}
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  if (navSection === 'search') setNavSection('home');
                  topSearchInputRef.current?.focus();
                }}
                aria-label="清空搜索"
                className={`absolute ${
                  uiRtl ? 'left-2' : 'right-2'
                } w-5 h-5 rounded-full flex items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] cursor-pointer`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setNavSection(navSection === 'search' ? 'home' : 'search')}
                title="按主题直读"
                className={`hidden sm:inline-flex items-center absolute ${
                  uiRtl ? 'left-2' : 'right-2'
                } px-1.5 py-0.5 rounded-[4px] atelier-mono text-[10px] text-[var(--ink-archive)] hover:text-[var(--accent-brass)] border border-[var(--hairline)] cursor-pointer`}
              >
                {navSection === 'search' ? '返回' : '发现'}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={openLanguageFlashcards}
            title={locale === 'en' ? 'Review due vocabulary flashcards in Language Center' : locale === 'ar' ? 'مراجعة بطاقات المفردات في مركز اللغات' : '前往语言中心复习生词闪卡'}
            className={`shrink-0 inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[6px] border text-[12px] font-medium transition-colors cursor-pointer ${
              dueFlashcardsCount > 0
                ? 'border-[var(--accent-brass)]/35 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] hover:border-[var(--accent-brass)]/60'
                : 'border-[var(--hairline-strong)] bg-transparent text-[var(--ink-stone)] hover:border-[var(--accent-brass)]/45 hover:text-[var(--ink-primary)]'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0 text-[var(--accent-brass)]" />
            <span className="hidden sm:inline">
              {locale === 'en' ? 'Cards' : locale === 'ar' ? 'البطاقات' : '闪卡'}
            </span>
            <span className="tabular-nums font-semibold">{dueFlashcardsCount}</span>
          </button>
          <button
            type="button"
            onClick={() => setKnowledgeLinksOpen(true)}
            aria-label={locale === 'en' ? 'Knowledge links' : locale === 'ar' ? 'روابط المعرفة' : '知识关联'}
            title={locale === 'en' ? 'Knowledge Links (Books · Vocab · Notes · Research)' : locale === 'ar' ? 'روابط المعرفة' : '知识关联（书籍 · 词汇 · 批注 · 研究）'}
            className="shrink-0 w-8 h-8 rounded-[6px] flex items-center justify-center border border-[var(--hairline-strong)] bg-transparent text-[var(--ink-stone)] hover:border-[var(--accent-brass)]/50 hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5 stroke-[1.6]" />
          </button>
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            aria-label={locale === 'en' ? 'Import PDF or EPUB file' : locale === 'ar' ? 'استيراد ملف PDF أو EPUB' : '外部导入 PDF / EPUB 文件'}
            title={locale === 'en' ? 'Import' : locale === 'ar' ? 'استيراد' : '导入书籍'}
            className="shrink-0 inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-[6px] bg-[var(--accent-brass)] text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] active:scale-[0.98] text-[12px] font-medium transition-all cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 stroke-[1.75]" />
            <span className="hidden sm:inline">
              {locale === 'en' ? 'Import' : locale === 'ar' ? 'استيراد' : '导入'}
            </span>
          </button>
          {headerCommSlot}
        </div>

        {/* Main Scrollable Library Canvas */}
        <main className="one-library-main flex-1 overflow-y-auto px-4 sm:px-8 py-4 sm:py-6 pb-[calc(10rem+var(--one-safe-bottom,0px))] lg:pb-[calc(8rem+var(--one-safe-bottom,0px))] bg-transparent scroll-pb-40">
          <div className="max-w-5xl mx-auto space-y-6 sm:space-y-8">
            {/* ---- VIEW 0: MUSEUM READING ROOM HOME (Previously Read + Feature Spread + Curated Hall) ---- */}
            {navSection === 'home' && !searchQuery.trim() && (
              <div className="space-y-9">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h1 className="atelier-serif-zh text-[26px] sm:text-[30px] font-medium tracking-tight text-[var(--ink-primary)]">
                    {t.home}
                  </h1>
                  <div className="flex items-center gap-2 lg:hidden">
                    <button
                      type="button"
                      onClick={() => {
                        setNavSection('library');
                        setShelfFilter('pdf_only');
                      }}
                      className="lg:hidden px-3 py-1.5 rounded-[6px] text-[12px] font-medium border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] text-[var(--ink-stone)]"
                    >
                      PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNavSection('library');
                        setShelfFilter('all');
                      }}
                      className="lg:hidden px-3 py-1.5 rounded-[6px] text-[12px] font-medium border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] text-[var(--ink-stone)]"
                    >
                      {t.allBooks}
                    </button>
                  </div>
                </div>

                {/* Previously Read Horizontal Strip ("之前读过") */}
                {previouslyReadItems.length > 0 && (
                  <section aria-label={t.previouslyRead} className="space-y-3.5">
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => {
                          setNavSection('library');
                          setShelfFilter('recent_read');
                        }}
                        className="inline-flex items-center gap-1.5 atelier-serif-zh text-[18px] font-medium tracking-tight text-[var(--ink-primary)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                      >
                        <span>{t.previouslyRead}</span>
                        <ChevronRight className={`w-4 h-4 opacity-50 ${uiRtl ? 'rotate-180' : ''}`} />
                      </button>
                      <div className="hidden sm:flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => prevReadStripRef.current?.scrollBy({ left: -320, behavior: 'smooth' })}
                          aria-label="Scroll left"
                          className="w-7 h-7 rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-elevated)] hover:border-[var(--accent-brass)]/50 flex items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => prevReadStripRef.current?.scrollBy({ left: 320, behavior: 'smooth' })}
                          aria-label="Scroll right"
                          className="w-7 h-7 rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-elevated)] hover:border-[var(--accent-brass)]/50 flex items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div
                      ref={prevReadStripRef}
                      className="flex items-stretch gap-3.5 overflow-x-auto pb-2 snap-x no-scrollbar"
                    >
                      {previouslyReadItems.map(({ book, progress }) => {
                        const fmt = formatBookFormat(book);
                        const rtl = isBookRtl(book);
                        return (
                          <div
                            key={book.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => openReader(book)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openReader(book);
                              }
                            }}
                            className="snap-start shrink-0 w-[264px] sm:w-[280px] cursor-pointer rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--hairline)] hover:border-[var(--accent-brass)]/45 p-3 flex items-center gap-3.5 transition-colors"
                          >
                            <BookCover
                              src={book.coverImage}
                              title={book.title}
                              author={normalizeLibraryAuthor(book.author)}
                              language={book.language}
                              progress={progress}
                              size="sm"
                            />
                            <div dir={rtl ? 'rtl' : 'ltr'} className="min-w-0 flex-1">
                              <div
                                className="text-[13.5px] font-medium leading-snug text-[var(--ink-primary)] line-clamp-2"
                                style={{
                                  fontFamily: rtl
                                    ? '"Amiri", "Noto Naskh Arabic", serif'
                                    : '"Noto Serif SC", "Cormorant Garamond", Georgia, serif',
                                }}
                              >
                                {book.title}
                              </div>
                              <div className="mt-1 text-[11.5px] text-[var(--ink-stone)] truncate">
                                {normalizeLibraryAuthor(book.author) || '—'}
                              </div>
                              <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[var(--ink-archive)] tabular-nums">
                                <span className="atelier-mono text-[10.5px]">
                                  {fmt === 'PDF' ? 'PDF' : t.bookTypeLabel} · {progress}%
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setInspectedExternalRecord(null);
                                    setSelectedBookId(book.id);
                                    if (window.innerWidth < 1280) setMobileInspectorOpen(true);
                                  }}
                                  aria-label={`${book.title} 详情`}
                                  className="w-6 h-6 rounded-[5px] flex items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] transition-colors cursor-pointer"
                                >
                                  <MoreHorizontal className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Museum Feature Spread: Reading Now Hero + Daily Reading Goal */}
                <section aria-label={t.readingGoal} className="space-y-4">
                  {(() => {
                    const goalSecs = Math.max(60, dailyGoal.goalMinutes * 60);
                    const ratio = Math.min(1, dailyGoal.secondsToday / goalSecs);
                    const mins = Math.floor(dailyGoal.secondsToday / 60);
                    const secs = dailyGoal.secondsToday % 60;
                    const timeStr = `${mins}:${String(secs).padStart(2, '0')}`;
                    const primaryBook = continueReadingBook?.book || books[0];
                    const primaryPct = primaryBook ? getProgress(primaryBook) : 0;
                    const primaryRtl = primaryBook ? isBookRtl(primaryBook) : false;
                    const primaryTotalChars = primaryBook
                      ? (Array.isArray(primaryBook.chapters) && primaryBook.chapters.length > 0
                          ? primaryBook.chapters.reduce((s, c) => s + (c.content?.length || 0), 0)
                          : (primaryBook.pageCount || 160) * 1200)
                      : 0;
                    const primaryRemainMin = primaryTotalChars > 0
                      ? Math.max(1, Math.round(estimateReadingMinutesFromChars(primaryTotalChars, primaryBook?.language) * (1 - Math.min(99, primaryPct) / 100)))
                      : 0;

                    return (
                      <div className="rounded-[10px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] overflow-hidden">
                        <div
                          className={`grid ${
                            goalCollapsed
                              ? 'grid-cols-1 divide-y divide-[var(--hairline)]'
                              : 'grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--hairline)]'
                          }`}
                        >
                          {/* Reading Now Feature Panel */}
                          {primaryBook && (
                            <div
                              className={`relative overflow-hidden p-6 sm:p-7 flex flex-col sm:flex-row items-center sm:items-stretch gap-6 ${
                                goalCollapsed ? '' : 'lg:col-span-7'
                              }`}
                            >
                              {primaryBook.coverImage && (
                                <div
                                  aria-hidden="true"
                                  className="pointer-events-none absolute -inset-8 bg-cover bg-center blur-3xl opacity-[0.06]"
                                  style={{ backgroundImage: `url("${primaryBook.coverImage}")` }}
                                />
                              )}
                              <button
                                type="button"
                                onClick={() => openReader(primaryBook)}
                                className="relative z-10 shrink-0 group focus:outline-none cursor-pointer"
                              >
                                <BookCover
                                  src={primaryBook.coverImage}
                                  title={primaryBook.title}
                                  author={primaryBook.author}
                                  language={primaryBook.language}
                                  size="lg"
                                  progress={primaryPct}
                                  className="transition-transform duration-300 group-hover:-translate-y-1"
                                />
                              </button>
                              <div dir={primaryRtl ? 'rtl' : 'ltr'} className="relative z-10 flex-1 min-w-0 flex flex-col justify-between text-center sm:text-start">
                                <div>
                                  <div className="inline-flex items-center gap-2 atelier-mono text-[10px] font-medium uppercase tracking-[0.2em] text-[var(--accent-brass)]">
                                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-vermilion)]" aria-hidden="true" />
                                    {locale === 'en' ? 'Reading Now' : locale === 'ar' ? 'تقرأ الآن' : '正在阅读'}
                                  </div>
                                  <h2
                                    className="mt-2 text-[21px] sm:text-[23px] font-medium leading-snug text-[var(--ink-primary)] line-clamp-2"
                                    style={{
                                      fontFamily: primaryRtl
                                        ? '"Amiri", "Noto Naskh Arabic", serif'
                                        : '"Noto Serif SC", "Cormorant Garamond", Georgia, serif',
                                    }}
                                  >
                                    {primaryBook.title}
                                  </h2>
                                  <p className="mt-1 text-[13px] text-[var(--ink-stone)] truncate">
                                    {normalizeLibraryAuthor(primaryBook.author) || formatBookFormat(primaryBook)}
                                  </p>
                                </div>
                                <div className="mt-5 space-y-3.5">
                                  <div>
                                    <div className="flex items-center justify-between atelier-mono text-[10.5px] text-[var(--ink-archive)] tabular-nums mb-1.5">
                                      <span className="text-[var(--accent-brass)]">{primaryPct}%</span>
                                      {primaryRemainMin > 0 && (
                                        <span>
                                          {locale === 'en'
                                            ? `~${primaryRemainMin} min left`
                                            : locale === 'ar'
                                              ? `متبقي ~${primaryRemainMin} دقيقة`
                                              : `还剩约 ${primaryRemainMin} 分钟`}
                                        </span>
                                      )}
                                    </div>
                                    <div className="h-[2px] w-full rounded-full bg-[var(--hairline-strong)] overflow-hidden">
                                      <div
                                        className="h-full bg-[var(--accent-brass)] transition-[width] duration-300"
                                        style={{ width: `${Math.max(primaryPct > 0 ? 3 : 0, primaryPct)}%` }}
                                      />
                                    </div>
                                  </div>
                                  <div className="flex items-center justify-center sm:justify-start gap-2.5">
                                    <button
                                      type="button"
                                      onClick={() => openReader(primaryBook)}
                                      className="inline-flex items-center justify-center gap-2 px-5 py-2 rounded-[6px] text-[12.5px] font-medium tracking-[0.03em] bg-[var(--accent-brass)] text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] active:scale-[0.98] transition-all cursor-pointer"
                                    >
                                      <BookOpen className="w-3.5 h-3.5 stroke-[1.75]" />
                                      {primaryPct > 0 ? t.continueBtn : t.startReading}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setInspectedExternalRecord(null);
                                        setSelectedBookId(primaryBook.id);
                                        if (window.innerWidth < 1280) setMobileInspectorOpen(true);
                                      }}
                                      className="px-3.5 py-2 rounded-[6px] text-[12.5px] border border-[var(--hairline-strong)] text-[var(--ink-stone)] hover:border-[var(--accent-brass)]/50 hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                                    >
                                      {t.bookDetails}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Collapsible Daily Reading Goal Ring Panel */}
                          {goalCollapsed ? (
                            <div className="bg-[var(--bg-console)]/60 px-5 py-3 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <svg className="w-8 h-8 -rotate-90 shrink-0" viewBox="0 0 36 36">
                                  <circle cx="18" cy="18" r="14" fill="none" stroke="var(--hairline-strong)" strokeWidth="2.5" />
                                  <circle
                                    cx="18"
                                    cy="18"
                                    r="14"
                                    fill="none"
                                    stroke="var(--accent-brass)"
                                    strokeWidth="2.5"
                                    strokeLinecap="round"
                                    strokeDasharray={2 * Math.PI * 14}
                                    strokeDashoffset={2 * Math.PI * 14 * (1 - ratio)}
                                  />
                                </svg>
                                <div className="min-w-0 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12.5px]">
                                  <span className="atelier-mono font-medium text-[var(--ink-primary)] tabular-nums">
                                    {t.todayReadingProgress} {timeStr} / {dailyGoal.goalMinutes}m
                                  </span>
                                  <span className="text-[var(--ink-archive)] tabular-nums">
                                    {locale === 'en' ? `Streak ${readingHistory.streakDays}d` : locale === 'ar' ? `السلسلة ${readingHistory.streakDays} يوم` : `连续 ${readingHistory.streakDays} 天`}
                                  </span>
                                  <span className="hidden sm:inline text-[var(--ink-archive)] tabular-nums">
                                    {locale === 'en' ? `Finished ${finishedBooksCount}` : locale === 'ar' ? `مكتملة ${finishedBooksCount}` : `已读完 ${finishedBooksCount} 本`}
                                  </span>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={toggleGoalCollapsed}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] text-[11.5px] text-[var(--ink-stone)] hover:text-[var(--accent-brass)] shrink-0 cursor-pointer transition-colors"
                              >
                                <span>{locale === 'en' ? 'Expand' : locale === 'ar' ? 'توسيع' : '展开目标'}</span>
                                <ChevronDown className="w-3.5 h-3.5 stroke-[1.5]" />
                              </button>
                            </div>
                          ) : (
                            <div
                              className={`relative px-6 py-6 flex flex-col justify-between bg-[var(--bg-console)]/35 ${
                                primaryBook ? 'lg:col-span-5' : 'lg:col-span-12'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div>
                                  <h3 className="atelier-serif-zh text-[15.5px] font-medium text-[var(--ink-primary)]">{t.readingGoal}</h3>
                                  <p className="mt-0.5 text-[11.5px] text-[var(--ink-archive)]">{t.goalTargetFormat(dailyGoal.goalMinutes)}</p>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setGoalPickerOpen((v) => !v)}
                                    className="px-2.5 py-1 rounded-[5px] border border-[var(--hairline-strong)] atelier-mono text-[10.5px] text-[var(--ink-stone)] hover:border-[var(--accent-brass)]/60 hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                                  >
                                    {dailyGoal.goalMinutes}m
                                  </button>
                                  <button
                                    type="button"
                                    onClick={toggleGoalCollapsed}
                                    aria-label={locale === 'en' ? 'Collapse reading goal' : '折叠阅读目标'}
                                    title={locale === 'en' ? 'Collapse' : '折叠'}
                                    className="w-7 h-7 rounded-[5px] flex items-center justify-center text-[var(--ink-archive)] hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] transition-colors cursor-pointer"
                                  >
                                    <ChevronUp className="w-4 h-4 stroke-[1.5]" />
                                  </button>
                                </div>
                              </div>

                              {goalPickerOpen && (
                                <div className="mt-3 flex items-center justify-center gap-1 rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] p-1">
                                  {([10, 15, 30, 45, 60] as const).map((m) => (
                                    <button
                                      key={m}
                                      type="button"
                                      onClick={() => {
                                        setDailyGoal(saveDailyReadingGoalMinutes(storageOwnerId, m));
                                        setGoalPickerOpen(false);
                                      }}
                                      className={`px-2.5 py-1 rounded-[4px] atelier-mono text-[11px] font-medium transition-colors cursor-pointer ${
                                        dailyGoal.goalMinutes === m
                                          ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)]'
                                          : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                                      }`}
                                    >
                                      {m}m
                                    </button>
                                  ))}
                                </div>
                              )}

                              <div className="my-4 flex items-center justify-center gap-6">
                                <div className="relative w-[134px] h-[134px] flex items-center justify-center shrink-0">
                                  <svg className="w-full h-full -rotate-90" viewBox="0 0 140 140">
                                    <circle
                                      cx="70"
                                      cy="70"
                                      r="56"
                                      fill="none"
                                      stroke="var(--hairline-strong)"
                                      strokeWidth="6.5"
                                    />
                                    <circle
                                      cx="70"
                                      cy="70"
                                      r="56"
                                      fill="none"
                                      stroke="var(--accent-brass)"
                                      strokeWidth="6.5"
                                      strokeLinecap="round"
                                      strokeDasharray={2 * Math.PI * 56}
                                      strokeDashoffset={2 * Math.PI * 56 * (1 - Math.max(ratio, 0.02))}
                                      className="transition-[stroke-dashoffset] duration-500"
                                    />
                                  </svg>
                                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                                    <span className="atelier-clock-numerals text-[26px] font-semibold tracking-tight tabular-nums leading-none text-[var(--ink-primary)]">
                                      {timeStr}
                                    </span>
                                    <span className="mt-1.5 text-[10.5px] text-[var(--ink-archive)]">
                                      {t.todayReadingProgress}
                                    </span>
                                  </div>
                                </div>

                                <div className="space-y-3 text-start min-w-[96px]">
                                  <div>
                                    <div className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ink-archive)]">
                                      <Flame className="w-3 h-3 text-[var(--accent-brass)]" />
                                      {locale === 'en' ? 'Streak' : locale === 'ar' ? 'السلسلة' : '连续阅读'}
                                    </div>
                                    <div className="text-[16px] font-medium tabular-nums text-[var(--ink-primary)]">
                                      {readingHistory.streakDays}
                                      <span className="ms-1 text-[11px] font-normal text-[var(--ink-archive)]">
                                        {locale === 'en' ? 'd' : locale === 'ar' ? 'يوم' : '天'}
                                      </span>
                                    </div>
                                  </div>
                                  <div>
                                    <div className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ink-archive)]">
                                      <CheckCircle2 className="w-3 h-3 text-[var(--ink-stone)]" />
                                      {locale === 'en' ? 'Finished' : locale === 'ar' ? 'مكتملة' : '年度已读'}
                                    </div>
                                    <div className="text-[16px] font-medium tabular-nums text-[var(--ink-primary)]">
                                      {finishedBooksCount}
                                      <span className="ms-1 text-[11px] font-normal text-[var(--ink-archive)]">
                                        {locale === 'en' ? 'books' : locale === 'ar' ? 'كتب' : '本'}
                                      </span>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setNavSection('notes')}
                                    className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--accent-brass)] hover:underline cursor-pointer"
                                  >
                                    <Highlighter className="w-3 h-3" />
                                    {hydratedNotes.length} {locale === 'en' ? 'notes' : locale === 'ar' ? 'ملاحظة' : '条笔记'}
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </section>

                {/* Unified Museum Curated Shelf — 100% Direct Full-Text Read, Zero Siloed Halls */}
                <section aria-label="精选直读书架" className="space-y-5 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--hairline)] pb-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { id: 'featured' as const, label: locale === 'en' ? 'Featured' : '精选直读' },
                          { id: 'fiction' as const, label: locale === 'en' ? 'Modern Fiction' : '现代小说' },
                          { id: 'essay' as const, label: locale === 'en' ? 'Healing & Travel' : '治愈散文' },
                          { id: 'islamic' as const, label: locale === 'en' ? 'Islamic Classics' : '伊斯兰原典' },
                        ] as const
                      ).map((tab) => {
                        const active = homeCuratedTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setHomeCuratedTab(tab.id)}
                            className={`px-3 py-1.5 rounded-[6px] text-[12.5px] transition-all cursor-pointer border ${
                              active
                                ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] border-transparent font-medium'
                                : 'bg-[var(--bg-elevated)] text-[var(--ink-stone)] border-[var(--hairline)] hover:border-[var(--accent-brass)]/50 hover:text-[var(--ink-primary)]'
                            }`}
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setNavSection('search');
                        topSearchInputRef.current?.focus();
                      }}
                      className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--ink-stone)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                    >
                      <span>{locale === 'en' ? 'Search All Books' : '搜全库直读'}</span>
                      <ChevronRight className={`w-4 h-4 ${uiRtl ? 'rotate-180' : ''}`} />
                    </button>
                  </div>

                  {homeCuratedTab === 'islamic' ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-8">
                      {ISLAMIC_OPEN_CLASSICS.slice(0, 8).map((classic) => {
                        const busy = hydratingIslamicId === classic.id;
                        return (
                          <button
                            key={classic.id}
                            type="button"
                            disabled={Boolean(hydratingIslamicId || hydratingModernId)}
                            onClick={() => void handleQuickOpenIslamicClassic(classic)}
                            className="group text-start flex flex-col focus:outline-none cursor-pointer disabled:opacity-60"
                          >
                            <div className="relative w-full aspect-[2/3] rounded-[6px] overflow-hidden transition-transform duration-300 group-hover:-translate-y-1">
                              <BookCover
                                title={classic.language === 'ar' ? classic.titleAr : classic.title}
                                author={classic.author}
                                language={classic.language}
                                size="md"
                                className="!w-full !h-full"
                              />
                              <div className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-[5px] bg-black/75 backdrop-blur-md px-2 py-0.5 border border-[var(--accent-brass)]/35">
                                {busy ? (
                                  <Loader2 className="w-2.5 h-2.5 text-[var(--accent-brass)] animate-spin shrink-0" />
                                ) : (
                                  <BookOpen className="w-2.5 h-2.5 text-[var(--accent-brass)] shrink-0" />
                                )}
                                <span className="atelier-mono text-[9.5px] text-[#F0EAE0] truncate max-w-[96px]">
                                  {busy ? '同步中…' : classic.sourceBadge}
                                </span>
                              </div>
                            </div>
                            <div className="mt-2.5 space-y-0.5 min-w-0">
                              <div className="atelier-serif-zh text-[14px] font-medium text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] line-clamp-1 transition-colors">
                                {classic.title}
                              </div>
                              <div dir="rtl" className="atelier-arabic text-[12px] text-[var(--ink-stone)] truncate">
                                {classic.titleAr}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-8">
                      {(homeCuratedTab === 'featured'
                        ? [
                            ...MODERN_CHINESE_OPEN_BOOKS.slice(0, 6),
                            MODERN_CHINESE_OPEN_BOOKS.find((b) => b.id === 'modern_zh_maochengji')!,
                            MODERN_CHINESE_OPEN_BOOKS.find((b) => b.id === 'modern_zh_langman')!,
                          ].filter(Boolean)
                        : homeCuratedTab === 'fiction'
                          ? MODERN_CHINESE_OPEN_BOOKS.filter((b) => b.category === 'modern_fiction').slice(0, 8)
                          : MODERN_CHINESE_OPEN_BOOKS.filter(
                              (b) => b.category === 'healing_essay' || b.category === 'drama_poetry',
                            ).slice(0, 8)
                      ).map((spec) => {
                        const busy = hydratingModernId === spec.id;
                        return (
                          <button
                            key={spec.id}
                            type="button"
                            disabled={Boolean(hydratingModernId || hydratingIslamicId)}
                            onClick={() => void handleQuickOpenModernZh(spec)}
                            className="group text-start flex flex-col focus:outline-none cursor-pointer disabled:opacity-60"
                          >
                            <div className="relative w-full aspect-[2/3] rounded-[6px] overflow-hidden transition-transform duration-300 group-hover:-translate-y-1">
                              <BookCover
                                title={spec.title}
                                author={spec.author}
                                language="zh"
                                size="md"
                                className="!w-full !h-full"
                              />
                              <div className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-[5px] bg-black/75 backdrop-blur-md px-2 py-0.5 border border-[var(--accent-brass)]/35">
                                {busy ? (
                                  <Loader2 className="w-2.5 h-2.5 text-[var(--accent-brass)] animate-spin shrink-0" />
                                ) : (
                                  <BookOpen className="w-2.5 h-2.5 text-[var(--accent-brass)] shrink-0" />
                                )}
                                <span className="atelier-mono text-[9.5px] text-[#F0EAE0] truncate">
                                  {busy ? '同步中…' : '全本直读'}
                                </span>
                              </div>
                            </div>
                            <div className="mt-2.5 space-y-0.5 min-w-0">
                              <div className="atelier-serif-zh text-[14px] font-medium text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] line-clamp-1 transition-colors">
                                {spec.title}
                              </div>
                              <div className="text-[12px] text-[var(--ink-stone)] truncate">
                                {spec.author} · {spec.year}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Quiet Home Bookshelf Section Header */}
                <div className="flex items-center justify-between pt-2">
                  <h2 className="atelier-serif-zh text-[19px] font-medium tracking-tight text-[var(--ink-primary)]">
                    {t.allBooks}
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setNavSection('library');
                      setShelfFilter('all');
                    }}
                    className="inline-flex items-center gap-0.5 text-[12.5px] font-medium text-[var(--ink-stone)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                  >
                    <span>{t.browseLibrary}</span>
                    <ChevronRight className={`w-4 h-4 ${uiRtl ? 'rotate-180' : ''}`} />
                  </button>
                </div>
              </div>
            )}

            {/* ---- VIEW 1: MY LIBRARY ---- */}
            {!searchQuery.trim() && navSection === 'library' && (
              <>
                {/* My Bookshelf Header & Quiet Filter/Sort Controls */}
                <section aria-label={t.myBookshelf} className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <h2 className="text-[24px] sm:text-[26px] font-bold tracking-tight">
                        {shelfFilter === 'all'
                          ? t.allBooks
                          : shelfFilter === 'want_to_read'
                            ? t.wantToRead
                            : shelfFilter === 'books_only'
                              ? t.booksOnly
                              : shelfFilter === 'pdf_only'
                                ? t.pdfOnly
                                : shelfFilter === 'recent_read'
                                  ? t.recentlyRead
                                  : shelfFilter === 'recent_added'
                                    ? t.recentlyAdded
                                    : shelfFilter === 'favorites'
                                      ? t.favorites
                                      : shelfFilter === 'finished'
                                        ? t.finished
                                        : collections.find((c) => `col:${c.id}` === shelfFilter)?.name || t.myBookshelf}
                      </h2>
                      {shelfFilter.startsWith('col:') && (
                        <button
                          type="button"
                          onClick={() => handleDeleteCollection(shelfFilter.slice(4))}
                          aria-label={locale === 'en' ? 'Delete collection' : '删除当前书单'}
                          className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[var(--ink-archive)] hover:text-[var(--accent-vermilion)] hover:bg-[var(--i2-fill)] transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value as LibrarySortKey)}
                        aria-label="Sort books"
                        className="rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-[12.5px] text-[var(--ink-stone)] outline-none focus:border-[var(--accent-brass)]"
                      >
                        <option value="recent">{t.sortRecent}</option>
                        <option value="added">{t.sortAdded}</option>
                        <option value="title">{t.sortTitle}</option>
                        <option value="author">{t.sortAuthor}</option>
                        <option value="progress">{t.sortProgress}</option>
                      </select>

                      <div className="flex rounded-[6px] border border-[var(--hairline-strong)] overflow-hidden bg-[var(--bg-elevated)]">
                        <button
                          type="button"
                          onClick={() => setViewMode('grid')}
                          aria-label={t.gridView}
                          className={`w-8 h-8 flex items-center justify-center transition-colors cursor-pointer ${
                            viewMode === 'grid'
                              ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                              : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                          }`}
                        >
                          <LayoutGrid className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewMode('list')}
                          aria-label={t.listView}
                          className={`w-8 h-8 flex items-center justify-center transition-colors cursor-pointer ${
                            viewMode === 'list'
                              ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                              : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                          }`}
                        >
                          <List className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewMode('shelf')}
                          aria-label={t.shelfView}
                          className={`w-8 h-8 flex items-center justify-center transition-colors cursor-pointer ${
                            viewMode === 'shelf'
                              ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                              : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                          }`}
                        >
                          <Library className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Mobile horizontal quiet filter bar (since desktop sidebar is hidden on mobile) */}
                  <div className="flex lg:hidden items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1 no-scrollbar">
                    {(
                      [
                        { id: 'all' as ShelfFilterKey, label: `${t.allBooks} (${books.length})` },
                        { id: 'want_to_read' as ShelfFilterKey, label: t.wantToRead },
                        { id: 'finished' as ShelfFilterKey, label: t.finished },
                        { id: 'books_only' as ShelfFilterKey, label: t.booksOnly },
                        { id: 'pdf_only' as ShelfFilterKey, label: t.pdfOnly },
                        { id: 'favorites' as ShelfFilterKey, label: t.favorites },
                        ...collections.map((c) => ({ id: `col:${c.id}` as ShelfFilterKey, label: c.name })),
                      ]
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setShelfFilter(f.id)}
                        className={`px-3 py-1.5 rounded-[6px] text-[12px] whitespace-nowrap transition-colors min-h-[34px] border ${
                          shelfFilter === f.id
                            ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] border-transparent font-medium'
                            : 'text-[var(--ink-stone)] bg-[var(--bg-elevated)] border-[var(--hairline)]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </section>
              </>
            )}

            {/* ---- VIEW 2: EXPLORE ---- */}
            {!searchQuery.trim() && navSection === 'explore' && (
              <section className="space-y-4">
                <div>
                  <h2 className="text-[22px] font-semibold tracking-tight">{t.explore}</h2>
                  <p className="mt-1 text-[13.5px] text-[var(--i2-text-secondary)]">{t.exploreSubtitle}</p>
                </div>

                {/* Quiet filter row */}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={exploreCategory}
                    onChange={(e) => setExploreCategory(e.target.value)}
                    className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-3 py-1.5 text-[12.5px] outline-none"
                  >
                    <option value="all">{t.allCategories}</option>
                    {CATEGORIES.filter((c) => c !== 'all').map((c) => (
                      <option key={c} value={c}>
                        {formatCategoryLabel(c, locale)}
                      </option>
                    ))}
                  </select>
                  <select
                    value={exploreLanguage}
                    onChange={(e) => setExploreLanguage(e.target.value)}
                    className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-3 py-1.5 text-[12.5px] outline-none"
                  >
                    <option value="all">{t.allLanguages}</option>
                    <option value="zh">{formatLanguageLabel('zh', locale)}</option>
                    <option value="en">{formatLanguageLabel('en', locale)}</option>
                    <option value="ar">{formatLanguageLabel('ar', locale)}</option>
                  </select>
                  <select
                    value={exploreFormat}
                    onChange={(e) => setExploreFormat(e.target.value)}
                    className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-3 py-1.5 text-[12.5px] outline-none"
                  >
                    <option value="all">{t.allFormats}</option>
                    <option value="epub">EPUB</option>
                    <option value="pdf">PDF</option>
                    <option value="text">Ebook</option>
                  </select>
                </div>

                {/* Curated & Personal Booklists */}
                <div className="pt-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-[16px] font-semibold tracking-tight text-[var(--i2-text)]">
                        {locale === 'en' ? 'Curated & Personal Booklists' : locale === 'ar' ? 'قوائم القراءة المختارة' : '精选与自建书单'}
                      </h3>
                      <p className="text-[12.5px] text-[var(--i2-text-secondary)]">
                        {locale === 'en'
                          ? 'Open multilingual classics or organize your own study lists.'
                          : locale === 'ar'
                            ? 'تصفح مختارات التراث العربي والصيني والعالمي أو أنشئ قائمتك الخاصة.'
                            : '聚合中/阿/英典籍与开放学术专著，点击书目即可直达搜索与站内研读。'}
                      </p>
                    </div>
                    {currentUser && (
                      <button
                        type="button"
                        onClick={() => setCreatingBooklist((v) => !v)}
                        className="inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-[12.5px] font-medium bg-[var(--accent-brass)] text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] transition-colors cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{locale === 'en' ? 'New Booklist' : locale === 'ar' ? 'قائمة جديدة' : '新建书单'}</span>
                      </button>
                    )}
                  </div>
                  {creatingBooklist && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!newBooklistTitle.trim()) return;
                        try {
                          const res = await fetch('/api/library/booklists', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            credentials: 'include',
                            body: JSON.stringify({ title: newBooklistTitle.trim(), description: newBooklistDesc.trim(), languageScope: 'multilingual' }),
                          });
                          const d = await res.json();
                          if (res.ok && d?.booklist) {
                            setBooklists((prev) => [d.booklist, ...prev]);
                            setNewBooklistTitle('');
                            setNewBooklistDesc('');
                            setCreatingBooklist(false);
                          }
                        } catch {}
                      }}
                      className="rounded-[8px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] p-4 space-y-2.5 max-w-xl"
                    >
                      <input
                        type="text"
                        value={newBooklistTitle}
                        onChange={(e) => setNewBooklistTitle(e.target.value)}
                        placeholder={locale === 'en' ? 'Booklist title…' : '输入书单名称…'}
                        className="w-full rounded-[6px] border border-[var(--hairline-strong)] focus:border-[var(--accent-brass)] bg-transparent px-3 py-1.5 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] outline-none"
                      />
                      <input
                        type="text"
                        value={newBooklistDesc}
                        onChange={(e) => setNewBooklistDesc(e.target.value)}
                        placeholder={locale === 'en' ? 'Short description (optional)…' : '简短介绍（可选）…'}
                        className="w-full rounded-[6px] border border-[var(--hairline-strong)] focus:border-[var(--accent-brass)] bg-transparent px-3 py-1.5 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] outline-none"
                      />
                      <div className="flex items-center gap-2">
                        <button type="submit" className="rounded-[6px] px-3 py-1 text-[12.5px] font-medium bg-[var(--accent-brass)] text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] cursor-pointer">
                          {locale === 'en' ? 'Create' : '创建'}
                        </button>
                        <button type="button" onClick={() => setCreatingBooklist(false)} className="rounded-[6px] px-3 py-1 text-[12.5px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer">
                          {locale === 'en' ? 'Cancel' : '取消'}
                        </button>
                      </div>
                    </form>
                  )}
                  {booklists.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      {booklists.map((bl) => (
                        <div
                          key={bl.id}
                          className="rounded-[8px] border border-[var(--hairline)] hover:border-[var(--accent-brass)]/40 bg-[var(--bg-elevated)] p-4 space-y-2.5 transition-colors"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h4 className="atelier-serif-zh text-[15px] font-medium text-[var(--ink-primary)] truncate">{bl.title}</h4>
                              {bl.description && (
                                <p className="mt-0.5 text-[12px] text-[var(--ink-stone)] line-clamp-2">{bl.description}</p>
                              )}
                            </div>
                            {!bl.isCurated && currentUser?.id === bl.ownerId && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const res = await fetch(`/api/library/booklists/${encodeURIComponent(bl.id)}`, { method: 'DELETE', credentials: 'include' });
                                    if (res.ok) setBooklists((prev) => prev.filter((x) => x.id !== bl.id));
                                  } catch {}
                                }}
                                aria-label="Delete booklist"
                                className="p-1 text-[var(--ink-archive)] hover:text-[var(--accent-vermilion)] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {bl.items.slice(0, 6).map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => {
                                  setSearchQuery(item.title);
                                  setNavSection('search');
                                }}
                                className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--hairline-strong)] px-2.5 py-1 text-[12px] text-[var(--ink-primary)] hover:border-[var(--accent-brass)]/50 hover:bg-[var(--i2-fill)] transition-colors cursor-pointer"
                              >
                                <BookOpen className="w-3 h-3 text-[var(--accent-brass)] opacity-80" />
                                <span className="max-w-[180px] truncate">{item.title}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* ---- VIEW 3: READING HISTORY ---- */}
            {!searchQuery.trim() && navSection === 'history' && (
              <section>
                <h2 className="text-[22px] font-semibold tracking-tight">{t.history}</h2>
              </section>
            )}

            {/* ---- VIEW 3.5: ALL-BOOKS NOTES & HIGHLIGHTS HUB ---- */}
            {!searchQuery.trim() && navSection === 'intelligence' && (
              <LibraryIntelligenceWorkspace
                theme={theme}
                onOpenDoc={(docId, locator) => void openIntelDocument(docId, locator)}
                onSyncExistingShelf={currentUser?.id ? syncExistingShelfBooks : undefined}
              />
            )}

            {!searchQuery.trim() && navSection === 'notes' && (
              <LibraryNotesHub
                entries={hydratedNotes}
                books={books}
                locale={locale}
                loading={notesLoading}
                onOpenNoteInReader={handleOpenNoteInReader}
                onDeleteNote={handleDeleteLibraryNote}
              />
            )}

            {/* ---- VIEW 4: UNIFIED INSTANT-READ SEARCH (Active whenever typing in top bar OR on Search view) ---- */}
            {(navSection === 'search' || navSection === 'external' || searchQuery.trim().length > 0) && (
              <AppleSearchView
                locale={locale}
                query={searchQuery}
                onQueryChange={setSearchQuery}
                shelfBooks={books}
                getProgress={getProgress}
                selectedBookId={selectedBookId}
                openingExternalId={openingExternalId}
                cloudDownloadingIds={cloudDownloadingIds}
                isRecordInShelf={isRecordInShelf}
                onOpenShelfBook={(b) => openReader(b)}
                onInspectShelfBook={(b) => {
                  setInspectedExternalRecord(null);
                  setSelectedBookId(b.id);
                  if (window.innerWidth < 1280) setMobileInspectorOpen(true);
                }}
                onOpenExternalRecord={openExternalInReader}
                onCloudDownloadExternal={handleCloudDownloadExternal}
                onInspectExternalRecord={handleInspectExternalRecord}
                onOpenDirectBook={handleOpenIslamicClassicBook}
                onStartPrepOverlay={setReadingPrepOverlay}
                onOpenImportModal={() => setImportModalOpen(true)}
                hideInlineInput
              />
            )}

            {/* ---- BOOK COLLECTION RENDERER (Grid / List / History Timeline) ---- */}
            {searchQuery.trim().length > 0 || navSection === 'search' || navSection === 'external' || navSection === 'notes' || navSection === 'intelligence' ? null : loading ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-4 gap-3 sm:gap-5 pt-2">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="space-y-2.5">
                    <Skeleton className="w-full aspect-[2/3] rounded-lg" />
                    <Skeleton className="h-3.5 w-3/4 rounded" />
                    <Skeleton className="h-3 w-1/2 rounded" />
                  </div>
                ))}
              </div>
            ) : filteredBooks.length === 0 && !(navSection === 'home' && !searchQuery.trim() && (categoryBooks.length > 0 || homeShelves.length > 0 || rotatingBooks.length > 0)) ? (
              <div className="py-16 text-center max-w-sm mx-auto space-y-3">
                <BookOpen className="w-8 h-8 mx-auto text-[var(--i2-text-quaternary)] dark:text-[var(--i2-text-secondary)]" />
                <h3 className="text-[16px] font-medium">
                  {navSection === 'history'
                    ? t.emptyHistoryTitle
                    : searchQuery.trim()
                      ? t.emptySearchTitle
                      : t.emptyShelfTitle}
                </h3>
                <p className="text-[13px] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-quaternary)] leading-relaxed">
                  {navSection === 'history'
                    ? t.emptyHistoryDesc
                    : searchQuery.trim()
                      ? t.emptySearchDesc
                      : t.emptyShelfDesc}
                </p>
              </div>
            ) : viewMode === 'shelf' && navSection !== 'history' ? (
              <div>
                <Bookshelf
                  books={shelfBooks}
                  value={shelfOpenId}
                  onValueChange={(id) => {
                    setShelfOpenId(id);
                    if (id) setSelectedBookId(id);
                  }}
                  height={260}
                  labels={{ label: t.shelfView }}
                />
                {shelfOpenBook && (
                  <div className="mt-1 flex items-center gap-4 border-t border-[var(--hairline)] px-2 py-3.5">
                    <div dir={isBookRtl(shelfOpenBook) ? 'rtl' : 'ltr'} className="flex-1 min-w-0">
                      <h3 className="atelier-serif-zh text-[15px] font-medium text-[var(--ink-primary)] truncate">{shelfOpenBook.title}</h3>
                      <p className="text-[12.5px] text-[var(--ink-stone)] truncate mt-0.5">
                        {normalizeLibraryAuthor(shelfOpenBook.author)} · {formatLanguageLabel(shelfOpenBook.language, locale)} · {formatBookFormat(shelfOpenBook)}
                      </p>
                      <div className="mt-2 flex items-center gap-3 max-w-xs">
                        <div className="flex-1 h-[2px] rounded-full bg-[var(--hairline-strong)] overflow-hidden">
                          <div className="h-full bg-[var(--accent-brass)]" style={{ width: `${getProgress(shelfOpenBook)}%` }} />
                        </div>
                        <span className="atelier-mono text-[11px] text-[var(--ink-archive)] tabular-nums">{getProgress(shelfOpenBook)}%</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openReader(shelfOpenBook)}
                      className="px-3.5 py-2 rounded-[6px] text-[12.5px] font-medium bg-[var(--accent-brass)] text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] transition-colors shrink-0 cursor-pointer"
                    >
                      {getProgress(shelfOpenBook) >= 99 ? t.readAgain : t.openBook}
                    </button>
                  </div>
                )}
              </div>
            ) : navSection === 'history' || viewMode === 'list' ? (
              <div className="divide-y divide-[var(--hairline)] border-t border-b border-[var(--hairline)]">
                {filteredBooks.map((book) => {
                  const pct = getProgress(book);
                  const ts = getLastUpdatedTs(book);
                  const rtl = isBookRtl(book);
                  const selected = selectedBook?.id === book.id;
                  return (
                    <div
                      key={book.id}
                      onClick={() => {
                        setInspectedExternalRecord(null);
                        setSelectedBookId(book.id);
                        if (window.innerWidth < 1280) setMobileInspectorOpen(true);
                      }}
                      onDoubleClick={() => openReader(book)}
                      className={`py-3.5 px-3 flex items-center gap-4 cursor-pointer transition-colors rounded-[6px] ${
                        selected
                          ? 'bg-[var(--i2-fill)]'
                          : 'hover:bg-[var(--i2-fill)]/55'
                      }`}
                    >
                      <BookCover
                        src={book.coverImage}
                        title={book.title}
                        author={normalizeLibraryAuthor(book.author)}
                        language={book.language}
                        size="sm"
                        progress={pct}
                      />
                      <div dir={rtl ? 'rtl' : 'ltr'} className="flex-1 min-w-0">
                        <h3 className="atelier-serif-zh text-[15px] font-medium text-[var(--ink-primary)] truncate">{book.title}</h3>
                        <p className="text-[12.5px] text-[var(--ink-stone)] truncate mt-0.5">
                          {normalizeLibraryAuthor(book.author)} · {formatLanguageLabel(book.language, locale)} · {formatBookFormat(book)}
                        </p>
                        <div className="mt-2 flex items-center gap-3 max-w-xs">
                          <div className="flex-1 h-[2px] rounded-full bg-[var(--hairline-strong)] overflow-hidden">
                            <div className="h-full bg-[var(--accent-brass)]" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="atelier-mono text-[11px] text-[var(--ink-archive)] tabular-nums">{pct}%</span>
                          {ts > 0 && (
                            <span className="text-xs text-[var(--ink-archive)]">
                              {formatRelativeDate(new Date(ts).toISOString(), locale)}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openReader(book);
                        }}
                        className="px-3.5 py-2 rounded-[6px] text-[12.5px] font-medium border border-[var(--hairline-strong)] text-[var(--ink-primary)] hover:border-[var(--accent-brass)] hover:bg-[var(--accent-brass)] hover:text-[var(--i2-on-brand)] transition-colors shrink-0 cursor-pointer"
                      >
                        {pct >= 99 ? t.readAgain : t.openBook}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              navSection === 'home' && !searchQuery.trim() ? (
              <div className="space-y-8">
                {/* 博物馆策展极简细线分类栏（零胶囊堆砌） */}
                <div
                  className="flex items-center gap-5 overflow-x-auto border-b border-[var(--hairline)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  aria-label="分类"
                >
                  {['全部', '文学', '历史', '哲学', '传记', '语言学习', '社会', '艺术', '科学'].map((c) => {
                    const active = resourceCategory === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        aria-pressed={active}
                        onClick={() => { setResourceCategory(c); setExternalOpenNotice(null); }}
                        className={`shrink-0 pb-2.5 pt-1 text-[13.5px] border-b-2 transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--accent-brass)] text-[var(--ink-primary)] font-medium'
                            : 'border-transparent text-[var(--ink-archive)] hover:text-[var(--ink-stone)]'
                        }`}
                      >
                        {c === '全部' ? (locale === 'ar' ? 'المختارات' : locale === 'en' ? 'Curated' : '精选大厅') : c}
                      </button>
                    );
                  })}
                </div>

                {/* 官方图书馆高清阅览提示条（用于 NYU ACO / Waqfeya 等仅提供官方原站浏览的典籍） */}
                {externalOpenNotice && (
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-[8px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]">
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-medium text-[var(--ink-primary)] truncate">{externalOpenNotice.title}</div>
                      <div className="text-[12px] text-[var(--ink-stone)] mt-0.5">{externalOpenNotice.message}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {externalOpenNotice.officialUrl && (
                        <a
                          href={externalOpenNotice.officialUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[6px] text-[12.5px] font-medium bg-[var(--accent-brass)] text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          {locale === 'ar' ? 'افتح في المكتبة الأصلية' : locale === 'en' ? 'Open Official Reader' : '前往官方阅览'}
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => setExternalOpenNotice(null)}
                        className="px-2.5 py-1.5 text-[12px] text-[var(--ink-archive)] hover:text-[var(--ink-primary)] cursor-pointer"
                      >
                        {locale === 'en' ? 'Dismiss' : '关闭'}
                      </button>
                    </div>
                  </div>
                )}

                {resourceCategory !== '全部' ? (
                  categoryBooks.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-7 sm:gap-x-7 sm:gap-y-10">
                      {categoryBooks.map((record) => (
                        <AppleGalleryBookCard
                          key={record.id}
                          title={record.title}
                          author={record.author}
                          coverImage={record.coverImage}
                          language={record.language}
                          pageCount={record.pageCount}
                          format={record.format}
                          sourceName={record.sourceName}
                          isOpening={openingExternalId === record.id}
                          isDownloading={cloudDownloadingIds.has(record.id)}
                          isInShelf={isRecordInShelf(record)}
                          locale={locale}
                          onOpen={() => {
                            void openExternalInReader(record).catch((err: any) => {
                              setExternalOpenNotice({
                                title: record.title,
                                message: err?.message || (locale === 'en' ? 'This book is temporarily unavailable. Please try again.' : '该图书暂时无法打开，请稍后再试。'),
                                officialUrl: record.officialUrl || record.sourceUrl,
                              });
                            });
                          }}
                          onCloudDownload={(e) => {
                            e.stopPropagation();
                            void handleCloudDownloadExternal(record);
                          }}
                          onInspect={(e) => {
                            e.stopPropagation();
                            handleInspectExternalRecord(record);
                          }}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="py-12 text-center text-[13px] text-[var(--ink-archive)]">
                      {locale === 'en' ? 'Loading complete books for this category…' : '该分类完整厚书正在同步中，可切换精选大厅或直接搜索。'}
                    </div>
                  )
                ) : homeShelves.length > 0 ? (
                  <div className="space-y-11">
                    {homeShelves.map((shelf) => (
                      <section key={shelf.id} className="space-y-5">
                        <div className="flex items-end justify-between gap-4 border-b border-[var(--hairline)] pb-2.5">
                          <div className="min-w-0">
                            <h2 className="atelier-serif-zh text-[19px] font-medium tracking-tight text-[var(--ink-primary)]">
                              {shelf.title[locale] || shelf.title.zh}
                            </h2>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-7 sm:gap-x-7 sm:gap-y-10">
                          {shelf.books.map((record) => (
                            <AppleGalleryBookCard
                              key={record.id}
                              title={record.title}
                              author={record.author}
                              coverImage={record.coverImage}
                              language={record.language}
                              pageCount={record.pageCount}
                              format={record.format}
                              sourceName={record.sourceName}
                              isOpening={openingExternalId === record.id}
                              isDownloading={cloudDownloadingIds.has(record.id)}
                              isInShelf={isRecordInShelf(record)}
                              locale={locale}
                              onOpen={() => {
                                void openExternalInReader(record).catch((err: any) => {
                                  setExternalOpenNotice({
                                    title: record.title,
                                    message: err?.message || (locale === 'en' ? 'This book is temporarily unavailable. Please try again.' : '该图书暂时无法打开，请稍后再试。'),
                                    officialUrl: record.officialUrl || record.sourceUrl,
                                  });
                                });
                              }}
                              onCloudDownload={(e) => {
                                e.stopPropagation();
                                void handleCloudDownloadExternal(record);
                              }}
                              onInspect={(e) => {
                                e.stopPropagation();
                                handleInspectExternalRecord(record);
                              }}
                            />
                          ))}
                        </div>
                      </section>
                    ))}
                  </div>
                ) : null}
              </div>
              ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-7 sm:gap-x-7 sm:gap-y-10">
                {(navSection === 'home' && !searchQuery.trim() ? filteredBooks.slice(0, 8) : filteredBooks).map((book) => (
                  <LibraryBookCard
                    key={book.id}
                    book={book}
                    progress={getProgress(book)}
                    isFavorite={isFavoriteBook(book.id)}
                    isSelected={selectedBook?.id === book.id}
                    isOfflineCached={offlineIds.has(book.id)}
                    isDownloading={cachingBookId === book.id}
                    locale={locale}
                    onCloudAction={(e) => {
                      e.stopPropagation();
                      handleToggleOfflineCache(book);
                    }}
                    onSelect={() => {
                      setInspectedExternalRecord(null);
                      setSelectedBookId(book.id);
                      if (window.innerWidth < 1280) {
                        setMobileInspectorOpen(true);
                      }
                    }}
                    onQuickRead={() => openReader(book)}
                    onToggleFavorite={(e) => {
                      e.stopPropagation();
                      handleToggleFavorite(book);
                    }}
                  />
                ))}
              </div>
              )
            )}


          </div>
        </main>

      </div>

      {/* DESKTOP (>=1280px): Dedicated Right Rare-Book Monograph Panel (shown ONLY when a book is selected) */}
      {selectedBook && (
      <aside className="hidden xl:block w-[320px] shrink-0 border-s border-[var(--hairline)] bg-[var(--bg-desk)]/70">
        <BookInspector
          book={selectedBook}
          shelfItem={selectedBook ? shelfByBookId.get(selectedBook.id) : undefined}
          progress={selectedBook ? getProgress(selectedBook) : 0}
          isFavorite={selectedBook ? isFavoriteBook(selectedBook.id) : false}
          bookCollections={selectedBook ? getBookCollections(selectedBook.id) : []}
          allCollections={collections}
          isOfflineCached={selectedBook ? offlineIds.has(selectedBook.id) : false}
          isCachingOffline={Boolean(selectedBook && cachingBookId === selectedBook.id)}
          locale={locale}
          mode="pane"
          onStartReading={(b, chId, segIdx) => {
            if (b.id.startsWith('preview:') && inspectedExternalRecord) {
              setMobileInspectorOpen(false);
              void openExternalInReader(inspectedExternalRecord);
              return;
            }
            openReader(b, chId, segIdx);
          }}
          onToggleFavorite={handleToggleFavorite}
          onChangeShelfStatus={handleChangeShelfStatus}
          onToggleCollection={handleToggleCollection}
          onToggleOfflineCache={handleToggleOfflineCache}
          onShareBook={handleShareBook}
          canDeleteBook={canDeleteUserBook(selectedBook, storageOwnerId)}
          onDeleteBook={handleDeleteBook}
        />
      </aside>
      )}

      {/* TABLET & MOBILE (<1280px): Slide-Over / Full Book Detail Sheet */}
      {mobileInspectorOpen && selectedBook && (
        <div
          className="fixed inset-0 z-40 xl:hidden bg-black/40 backdrop-blur-[1px] flex justify-end"
          onClick={() => setMobileInspectorOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:w-[380px] h-full"
          >
            <BookInspector
              book={selectedBook}
              shelfItem={shelfByBookId.get(selectedBook.id)}
              progress={getProgress(selectedBook)}
              isFavorite={isFavoriteBook(selectedBook.id)}
              bookCollections={getBookCollections(selectedBook.id)}
              allCollections={collections}
              isOfflineCached={offlineIds.has(selectedBook.id)}
              isCachingOffline={cachingBookId === selectedBook.id}
              locale={locale}
              mode="sheet"
              onClose={() => setMobileInspectorOpen(false)}
              onStartReading={(b, chId, segIdx) => {
            if (b.id.startsWith('preview:') && inspectedExternalRecord) {
              setMobileInspectorOpen(false);
              void openExternalInReader(inspectedExternalRecord);
              return;
            }
            openReader(b, chId, segIdx);
          }}
              onToggleFavorite={handleToggleFavorite}
          onChangeShelfStatus={handleChangeShelfStatus}
              onToggleCollection={handleToggleCollection}
              onToggleOfflineCache={handleToggleOfflineCache}
              onShareBook={handleShareBook}
              canDeleteBook={canDeleteUserBook(selectedBook, storageOwnerId)}
              onDeleteBook={handleDeleteBook}
            />
          </div>
        </div>
      )}

      {/* Book open error toast */}
      {bookOpenError && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 flex items-center gap-3 rounded-[10px] border border-[var(--accent-vermilion)]/45 bg-[var(--bg-elevated)]/95 px-4 py-2.5 text-[12.5px] text-[var(--ink-primary)] shadow-2xl backdrop-blur-md">
          <span>{bookOpenError}</span>
          <button
            type="button"
            onClick={() => setBookOpenError(null)}
            className="text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Immersive Quantum Noir Reading Prep Overlay while hydrating open-access full text */}
      {readingPrepOverlay && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 backdrop-blur-md p-6">
          <div className="one-quantum-beam w-full max-w-sm rounded-[14px] border border-[var(--accent-brass)]/40 bg-[var(--bg-elevated)]/95 p-6 flex flex-col items-center text-center shadow-2xl">
            <BookCover
              title={readingPrepOverlay.title}
              author={readingPrepOverlay.author}
              language={readingPrepOverlay.language || 'zh'}
              size="md"
            />
            <div className="mt-4 atelier-serif-zh text-[18px] font-medium text-[var(--ink-primary)] line-clamp-2">
              {readingPrepOverlay.title}
            </div>
            <div className="mt-1 text-[12.5px] text-[var(--ink-stone)]">
              {readingPrepOverlay.author}
            </div>
            <div className="mt-4 inline-flex items-center gap-2 atelier-mono text-[11.5px] text-[var(--accent-brass)]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>{readingPrepOverlay.status}</span>
            </div>
          </div>
        </div>
      )}

      {/* Drag-and-drop PDF / EPUB overlay across the library */}
      {libraryDropActive && (
        <div className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-6">
          <div className="rounded-[10px] border border-dashed border-[var(--accent-brass)] bg-[var(--bg-elevated)]/95 px-10 py-8 text-center">
            <Upload className="w-8 h-8 mx-auto text-[var(--accent-brass)]" />
            <p className="mt-3 atelier-serif-zh text-[16px] font-medium text-[var(--ink-primary)]">
              {locale === 'en'
                ? 'Drop PDF or EPUB files to add to your library'
                : locale === 'ar'
                  ? 'أسقط ملفات PDF أو EPUB لإضافتها إلى مكتبتك'
                  : '松开即可导入外部 PDF / EPUB 到书架'}
            </p>
          </div>
        </div>
      )}

      {/* Multi-File EPUB & PDF Book Import Modal */}
      <BookImportModal
        open={importModalOpen}
        locale={locale}
        ownerId={currentUser?.id || 'guest'}
        existingBooks={books}
        collections={collections}
        initialFiles={pendingImportFiles}
        onInitialFilesConsumed={() => setPendingImportFiles(null)}
        onClose={() => setImportModalOpen(false)}
        onBookImported={(newBook, collectionId) => {
          setBooks((prev) => [newBook, ...prev.filter((b) => b.id !== newBook.id)]);
          setSelectedBookId(newBook.id);
          if (collectionId) handleToggleCollection(newBook, collectionId);
          void listOfflineCachedBookIds().then((ids) => setOfflineIds(new Set(ids)));
        }}
        onOpenExistingBook={(book) => openReader(book)}
      />

      <KnowledgeLinksDrawer
        open={knowledgeLinksOpen}
        locale={locale}
        books={books}
        focusBook={selectedBook}
        onClose={() => setKnowledgeLinksOpen(false)}
        onOpenBook={(bookId) => {
          const found = books.find((b) => b.id === bookId);
          if (found) openReader(found);
        }}
      />
    </div>
  );
};
