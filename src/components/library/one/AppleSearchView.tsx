import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Clock, ExternalLink, Loader2, Search, Upload, X } from 'lucide-react';
import type { Book } from '../../../types/index.ts';
import type { ExternalRecord } from '../ExternalBookSearch.tsx';
import { AppleGalleryBookCard, BookCover, LibraryBookCard } from './BookCover.tsx';
import type { LibraryLocale } from './libraryTypes.ts';
import {
  hydrateIslamicClassicBook,
  matchIslamicClassics,
  searchFederatedIslamicAll,
  type IslamicOpenClassic,
} from '../islamicOpenCatalog.ts';
import {
  buildContemporaryStudyGuideBook,
  hydrateModernZhOpenBook,
  matchContemporaryChineseBooks,
  matchModernZhOpenBooks,
  type ModernZhOpenBook,
} from '../modernChineseCatalog.ts';

const RECENT_SEARCHES_KEY = 'one_library_apple_recent_searches_v1';
const MAX_RECENT = 6;

interface BrowseCategoryCard {
  id: string;
  category: string;
  title: { zh: string; en: string; ar: string };
  desc: { zh: string; en: string; ar: string };
  tintLight: string;
  tintDark: string;
}

const BROWSE_CATEGORIES: BrowseCategoryCard[] = [
  {
    id: 'modern_lit',
    category: '文学',
    title: { zh: '近代名家与小说', en: 'Modern Masters & Fiction', ar: 'الأدب والرواية الحديثة' },
    desc: { zh: '鲁迅、晚清长篇与现当代经典', en: 'Modern novels & literary prose', ar: 'روائع الرواية والنثر الحديث' },
    tintLight: '#F3EFE7',
    tintDark: '#22201C',
  },
  {
    id: 'history_chronicle',
    category: '历史',
    title: { zh: '历史与传记', en: 'History & Chronicles', ar: 'التاريخ والتراجم' },
    desc: { zh: '史记、演义与中外文明纪传', en: 'Dynastic chronicles & world history', ar: 'موسوعات التاريخ والحضارة' },
    tintLight: '#EEF1EC',
    tintDark: '#1C211D',
  },
  {
    id: 'philosophy',
    category: '哲学',
    title: { zh: '哲学与思辨', en: 'Philosophy & Reflection', ar: 'الفلسفة والفكر' },
    desc: { zh: '沉思录、人文典籍与思想经典', en: 'Stoic reflections & timeless thought', ar: 'كلاسيكيات الفلسفة والحكمة' },
    tintLight: '#F3ECE4',
    tintDark: '#241F1A',
  },
  {
    id: 'biography',
    category: '传记',
    title: { zh: '人物与纪实', en: 'Biography & Memoir', ar: 'السير والمذكرات' },
    desc: { zh: '名家生平、行迹与时代人物', en: 'Lives, letters & cultural figures', ar: 'تراجم الأعلام والمذكرات' },
    tintLight: '#ECEFF4',
    tintDark: '#1C2026',
  },
  {
    id: 'language',
    category: '语言学习',
    title: { zh: '语言与辞书', en: 'Language & Philology', ar: 'اللغة والأدب العربي' },
    desc: { zh: '古今文选、辞章与跨语种研读', en: 'Anthologies, philology & lexicons', ar: 'المعاجم وروائع البيان واللغة' },
    tintLight: '#EFECE8',
    tintDark: '#211F1D',
  },
  {
    id: 'society',
    category: '社会',
    title: { zh: '社会与人文', en: 'Society & Culture', ar: 'المجتمع والثقافة' },
    desc: { zh: '世情观察、政论与文明对话', en: 'Social essays & cultural studies', ar: 'دراسات اجتماعية وثقافية' },
    tintLight: '#F4ECEB',
    tintDark: '#241D1D',
  },
];

function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, MAX_RECENT);
    }
  } catch {}
  return [];
}

function saveRecentSearches(items: string[]): void {
  try {
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(items.slice(0, MAX_RECENT)));
  } catch {}
}

export interface AppleSearchViewProps {
  locale: LibraryLocale;
  query: string;
  onQueryChange: (q: string) => void;
  shelfBooks: Book[];
  getProgress: (book: Book) => number;
  selectedBookId: string | null;
  openingExternalId: string | null;
  cloudDownloadingIds: Set<string>;
  isRecordInShelf: (record: ExternalRecord) => boolean;
  onOpenShelfBook: (book: Book) => void;
  onInspectShelfBook: (book: Book) => void;
  onOpenExternalRecord: (record: ExternalRecord) => Promise<void>;
  onCloudDownloadExternal: (record: ExternalRecord) => Promise<void>;
  onInspectExternalRecord: (record: ExternalRecord) => void;
  onOpenIslamicClassic?: (book: Book) => Promise<void> | void;
  onOpenIslamicHall?: () => void;
  onOpenModernZhHall?: () => void;
  onOpenImportModal?: () => void;
}

export const AppleSearchView: React.FC<AppleSearchViewProps> = ({
  locale,
  query,
  onQueryChange,
  shelfBooks,
  getProgress,
  selectedBookId,
  openingExternalId,
  cloudDownloadingIds,
  isRecordInShelf,
  onOpenShelfBook,
  onInspectShelfBook,
  onOpenExternalRecord,
  onCloudDownloadExternal,
  onInspectExternalRecord,
  onOpenIslamicClassic,
  onOpenIslamicHall,
  onOpenModernZhHall,
  onOpenImportModal,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [catalogResults, setCatalogResults] = useState<ExternalRecord[]>([]);
  const [searchingCatalog, setSearchingCatalog] = useState(false);
  const [hydratingClassicId, setHydratingClassicId] = useState<string | null>(null);

  // Category browse sub-view when idle
  const [activeBrowseCat, setActiveBrowseCat] = useState<BrowseCategoryCard | null>(null);
  const [browseBooks, setBrowseBooks] = useState<ExternalRecord[]>([]);
  const [loadingBrowse, setLoadingBrowse] = useState(false);

  const isEn = locale === 'en';
  const isAr = locale === 'ar';

  useEffect(() => {
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 40);
    return () => window.clearTimeout(id);
  }, []);

  const recordSearchTerm = useCallback((term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, MAX_RECENT);
      saveRecentSearches(next);
      return next;
    });
  }, []);

  // Local shelf matches (instant) + Open Islamic Classics matches (0ms instant)
  const trimmedQuery = query.trim();
  const matchedIslamicClassics = useMemo(
    () => (trimmedQuery ? matchIslamicClassics(trimmedQuery) : []),
    [trimmedQuery],
  );
  const matchedModernZhOpen = useMemo(
    () => (trimmedQuery ? matchModernZhOpenBooks(trimmedQuery) : []),
    [trimmedQuery],
  );
  const matchedContemporaryZh = useMemo(
    () => (trimmedQuery ? matchContemporaryChineseBooks(trimmedQuery) : []),
    [trimmedQuery],
  );
  const handleReadModernZhOpen = useCallback(
    async (spec: ModernZhOpenBook) => {
      if (hydratingClassicId) return;
      setHydratingClassicId(spec.id);
      try {
        const book = await hydrateModernZhOpenBook(spec);
        if (onOpenIslamicClassic) {
          await onOpenIslamicClassic(book);
        } else {
          onOpenShelfBook(book);
        }
      } finally {
        setHydratingClassicId(null);
      }
    },
    [hydratingClassicId, onOpenIslamicClassic, onOpenShelfBook],
  );
  const handleReadIslamicClassic = useCallback(
    async (classic: IslamicOpenClassic) => {
      if (hydratingClassicId) return;
      setHydratingClassicId(classic.id);
      try {
        const book = await hydrateIslamicClassicBook(classic);
        if (onOpenIslamicClassic) {
          await onOpenIslamicClassic(book);
        } else {
          onOpenShelfBook(book);
        }
      } finally {
        setHydratingClassicId(null);
      }
    },
    [hydratingClassicId, onOpenIslamicClassic, onOpenShelfBook],
  );
  const matchedShelfBooks = useMemo(() => {
    if (!trimmedQuery) return [];
    const q = trimmedQuery.toLowerCase();
    return shelfBooks.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        (b.author || '').toLowerCase().includes(q) ||
        (b.description || '').toLowerCase().includes(q)
    );
  }, [shelfBooks, trimmedQuery]);

  // Remote / full library catalog matches (debounced, de-branded, deduplicated)
  useEffect(() => {
    if (!trimmedQuery) {
      setCatalogResults([]);
      setSearchingCatalog(false);
      return;
    }
    setActiveBrowseCat(null);
    let cancelled = false;
    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearchingCatalog(true);
      try {
        const enc = encodeURIComponent(trimmedQuery);
        const [resLocal, resLive, resIslamic] = await Promise.allSettled([
          fetch(`/api/library/resource-search?q=${enc}`, { credentials: 'include', signal: ctrl.signal }).then((r) =>
            r.ok ? r.json() : null
          ),
          fetch(`/api/library/search?q=${enc}&limit=24`, { credentials: 'include', signal: ctrl.signal }).then((r) =>
            r.ok ? r.json() : null
          ),
          searchFederatedIslamicAll(trimmedQuery, { signal: ctrl.signal }),
        ]);
        if (cancelled) return;

        const merged: ExternalRecord[] = [];
        const seenTitleKeys = new Set<string>();
        const shelfTitleSet = new Set(matchedShelfBooks.map((b) => b.title.trim().toLowerCase()));

        const pushList = (list: unknown) => {
          if (!Array.isArray(list)) return;
          for (const item of list as ExternalRecord[]) {
            if (!item?.id || !item?.title) continue;
            const norm = item.title.trim().toLowerCase();
            if (!norm || seenTitleKeys.has(norm) || shelfTitleSet.has(norm)) continue;
            seenTitleKeys.add(norm);
            merged.push({ ...item, sourceName: item.sourceName || '' });
          }
        };

        if (resIslamic.status === 'fulfilled' && resIslamic.value?.remoteBooks) {
          pushList(resIslamic.value.remoteBooks);
        }
        if (resLocal.status === 'fulfilled' && resLocal.value?.results) pushList(resLocal.value.results);
        if (resLive.status === 'fulfilled' && resLive.value?.results) pushList(resLive.value.results);

        setCatalogResults(merged.slice(0, 36));
        if (merged.length > 0 || matchedShelfBooks.length > 0 || matchedIslamicClassics.length > 0) {
          recordSearchTerm(trimmedQuery);
        }
      } catch {
        if (!cancelled) setCatalogResults([]);
      } finally {
        if (!cancelled) setSearchingCatalog(false);
      }
    }, 240);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [trimmedQuery, matchedShelfBooks, recordSearchTerm]);

  // Browse category loader
  useEffect(() => {
    if (!activeBrowseCat) {
      setBrowseBooks([]);
      return;
    }
    let cancelled = false;
    setLoadingBrowse(true);
    fetch(`/api/library/resource-browse?category=${encodeURIComponent(activeBrowseCat.category)}&lang=all`, {
      credentials: 'include',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        const rows: ExternalRecord[] = Array.isArray(data?.books)
          ? data.books.map((b: ExternalRecord) => ({ ...b, sourceName: '' }))
          : [];
        setBrowseBooks(rows);
      })
      .catch(() => {
        if (!cancelled) setBrowseBooks([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingBrowse(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeBrowseCat]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (trimmedQuery) recordSearchTerm(trimmedQuery);
  };

  const handleClearRecent = () => {
    setRecentSearches([]);
    saveRecentSearches([]);
  };

  const hasResults =
    matchedShelfBooks.length > 0 ||
    matchedModernZhOpen.length > 0 ||
    matchedContemporaryZh.length > 0 ||
    matchedIslamicClassics.length > 0 ||
    catalogResults.length > 0;

  return (
    <div className="max-w-[1080px] mx-auto pt-2 pb-16 space-y-10">
      {/* Apple Books Search Header + Single Centered Search Input (Zero Extra Buttons) */}
      <div className="space-y-5">
        <h1 className="text-[28px] sm:text-[32px] font-bold tracking-tight text-[#1C1B19] dark:text-[#F4F1EA]">
          {isEn ? 'Search' : isAr ? 'بحث' : '搜索'}
        </h1>

        <form onSubmit={handleSubmit} className="relative max-w-2xl">
          <Search
            className={`w-[18px] h-[18px] absolute top-1/2 -translate-y-1/2 ${
              isAr ? 'right-4' : 'left-4'
            } text-[#868179] dark:text-[#9A948A] pointer-events-none`}
          />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={
              isEn
                ? 'Search books, authors, or classics…'
                : isAr
                  ? 'ابحث عن كتاب أو مؤلف…'
                  : '搜索书名、作者或经典著作…'
            }
            aria-label={isEn ? 'Search library' : isAr ? 'بحث في المكتبة' : '搜索图书馆'}
            className={`w-full h-12 ${
              isAr ? 'pr-11 pl-10' : 'pl-11 pr-10'
            } rounded-lg text-[16px] bg-[#EFECE7] dark:bg-[#23211E] text-[#1C1B19] dark:text-[#F4F1EA] placeholder:text-[#8A857D] dark:placeholder:text-[#8E887E] border border-transparent focus:border-[#D4CFC6] dark:focus:border-white/[0.14] focus:bg-white dark:focus:bg-[#292723] outline-none transition-all duration-150`}
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                onQueryChange('');
                inputRef.current?.focus();
              }}
              aria-label={isEn ? 'Clear search' : isAr ? 'مسح البحث' : '清空搜索'}
              className={`absolute top-1/2 -translate-y-1/2 ${
                isAr ? 'left-3.5' : 'right-3.5'
              } w-6 h-6 rounded-full flex items-center justify-center text-[#8A857D] hover:text-[#1C1B19] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.10] transition-colors`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </form>
      </div>

      {/* STATE A: ACTIVE SEARCH RESULTS (Two Clean 4-Column Sections: 我的书架 + 全部书库) */}
      {trimmedQuery ? (
        <div className="space-y-12">
          {/* Group 1: My Shelf */}
          {matchedShelfBooks.length > 0 && (
            <section className="space-y-5">
              <div className="flex items-baseline justify-between border-b border-black/[0.07] dark:border-white/[0.08] pb-2.5">
                <h2 className="text-[19px] font-bold tracking-tight text-[#1C1B19] dark:text-[#F2EFE8]">
                  {isEn ? 'My Library' : isAr ? 'مكتبتي' : '我的书架'}
                </h2>
                <span className="text-[12.5px] text-[#7A756D] dark:text-[#9A948B] tabular-nums">
                  {matchedShelfBooks.length}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-7 gap-y-10">
                {matchedShelfBooks.map((book) => (
                  <LibraryBookCard
                    key={book.id}
                    book={book}
                    progress={getProgress(book)}
                    isSelected={selectedBookId === book.id}
                    locale={locale}
                    onSelect={() => onInspectShelfBook(book)}
                    onQuickRead={() => onOpenShelfBook(book)}
                  />
                ))}
              </div>
            </section>
          )}

          {/* Group 1.2: Modern & Contemporary Chinese Literature Matches (大冰 / 萧红 / 朱自清 / 余华 / 李娟…) */}
          {(matchedContemporaryZh.length > 0 || matchedModernZhOpen.length > 0) && (
            <section className="space-y-4">
              <div className="flex items-baseline justify-between border-b border-[var(--hairline)] pb-2.5">
                <h2 className="atelier-serif-zh text-[19px] font-medium tracking-tight text-[var(--ink-primary)]">
                  {isEn ? 'Modern & Contemporary Chinese Literature' : '现代中文文学 · 白话全本与当代热书'}
                </h2>
                <div className="flex items-center gap-3">
                  <span className="atelier-mono text-[11.5px] text-[var(--accent-brass)] tabular-nums">
                    {matchedContemporaryZh.length + matchedModernZhOpen.length}
                  </span>
                  {onOpenModernZhHall && (
                    <button
                      type="button"
                      onClick={onOpenModernZhHall}
                      className="text-[12px] text-[var(--accent-brass)] hover:underline cursor-pointer"
                    >
                      进入现代文学馆 →
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {matchedContemporaryZh.map((item) => (
                  <div
                    key={item.id}
                    className="one-quantum-card flex flex-col justify-between rounded-[10px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-3.5 hover:border-[var(--accent-brass)]/45 transition-all"
                  >
                    <div className="flex gap-3">
                      <BookCover title={item.title} author={item.author} language="zh" size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="atelier-mono text-[10px] text-[var(--accent-brass)] truncate">
                          当代热书 · {item.year}
                        </div>
                        <div className="mt-1 atelier-serif-zh text-[15px] font-medium text-[var(--ink-primary)] truncate">
                          {item.title}
                        </div>
                        <div className="text-[11.5px] text-[var(--ink-stone)]">{item.author}</div>
                        <p className="mt-1 text-[11.5px] text-[var(--ink-stone)] line-clamp-2">{item.description}</p>
                      </div>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2 pt-2 border-t border-[var(--hairline)]">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            const guide = buildContemporaryStudyGuideBook(item);
                            if (onOpenIslamicClassic) void onOpenIslamicClassic(guide);
                            else onOpenShelfBook(guide);
                          }}
                          className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--accent-brass)] px-2.5 py-1 text-[11px] font-medium text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] cursor-pointer"
                        >
                          <BookOpen className="h-3 w-3" />
                          <span>站内导读本</span>
                        </button>
                        {onOpenImportModal && (
                          <button
                            type="button"
                            onClick={onOpenImportModal}
                            className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--hairline-strong)] px-2 py-1 text-[11px] text-[var(--ink-stone)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] cursor-pointer"
                          >
                            <Upload className="h-3 w-3" />
                            <span>导入正版</span>
                          </button>
                        )}
                      </div>
                      <a
                        href={item.wereadSearchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-archive)] hover:text-[var(--accent-brass)]"
                      >
                        <span>微信读书</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>
                ))}
                {matchedModernZhOpen.map((spec) => {
                  const busy = hydratingClassicId === spec.id;
                  return (
                    <div
                      key={spec.id}
                      className="one-quantum-card flex gap-3.5 rounded-[10px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-3.5 hover:border-[var(--accent-brass)]/45 transition-all"
                    >
                      <button
                        type="button"
                        disabled={Boolean(hydratingClassicId)}
                        onClick={() => void handleReadModernZhOpen(spec)}
                        className="shrink-0 cursor-pointer"
                      >
                        <BookCover title={spec.title} author={spec.author} language="zh" size="sm" />
                      </button>
                      <div className="min-w-0 flex-1 flex flex-col justify-between">
                        <div>
                          <div className="atelier-mono text-[10px] text-[var(--accent-brass)] truncate">
                            {spec.badge}
                          </div>
                          <div className="mt-1 atelier-serif-zh text-[15px] font-medium text-[var(--ink-primary)] line-clamp-1">
                            {spec.title}
                          </div>
                          <div className="text-[11.5px] text-[var(--ink-stone)]">{spec.author}</div>
                        </div>
                        <div className="mt-2 flex items-center justify-end">
                          <button
                            type="button"
                            disabled={Boolean(hydratingClassicId)}
                            onClick={() => void handleReadModernZhOpen(spec)}
                            className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent-brass)] px-3 py-1 text-[11.5px] font-medium text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] cursor-pointer disabled:opacity-50"
                          >
                            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <BookOpen className="h-3 w-3" />}
                            <span>{busy ? '同步中…' : '全本直读'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Group 1.5: Instant Full-Text Open Islamic Classics (AlQuran / GitHub Hadith-API / HadeethEnc) */}
          {matchedIslamicClassics.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-baseline justify-between border-b border-[var(--hairline)] pb-2.5">
                <h2 className="atelier-serif-zh text-[19px] font-medium tracking-tight text-[var(--ink-primary)]">
                  {isEn ? 'Islamic Open Classics (Instant Full-Text)' : isAr ? 'المكتبة الإسلامية المفتوحة' : '伊斯兰开源原典 · 点击即刻全本阅读'}
                </h2>
                <div className="flex items-center gap-3">
                  <span className="atelier-mono text-[11.5px] text-[var(--accent-brass)] tabular-nums">
                    {matchedIslamicClassics.length}
                  </span>
                  {onOpenIslamicHall && (
                    <button
                      type="button"
                      onClick={onOpenIslamicHall}
                      className="text-[12px] text-[var(--accent-brass)] hover:underline cursor-pointer"
                    >
                      {isEn ? 'Open Hall →' : '进入典籍馆 →'}
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {matchedIslamicClassics.map((classic) => {
                  const busy = hydratingClassicId === classic.id;
                  return (
                    <div
                      key={classic.id}
                      className="one-quantum-card flex gap-3.5 rounded-[10px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-3.5 hover:border-[var(--accent-brass)]/45 transition-all"
                    >
                      <button
                        type="button"
                        disabled={Boolean(hydratingClassicId)}
                        onClick={() => void handleReadIslamicClassic(classic)}
                        className="shrink-0 cursor-pointer"
                      >
                        <BookCover
                          title={classic.language === 'ar' ? classic.titleAr : classic.title}
                          author={classic.author}
                          language={classic.language}
                          size="sm"
                        />
                      </button>
                      <div className="min-w-0 flex-1 flex flex-col justify-between">
                        <div>
                          <div className="atelier-mono text-[10px] text-[var(--accent-brass)]">
                            {classic.sourceBadge} · {classic.sourceLabel}
                          </div>
                          <div className="mt-1 atelier-serif-zh text-[14.5px] font-medium text-[var(--ink-primary)] line-clamp-1">
                            {classic.title}
                          </div>
                          <div dir="rtl" className="atelier-arabic text-[12.5px] text-[var(--ink-stone)] truncate">
                            {classic.titleAr}
                          </div>
                        </div>
                        <div className="mt-2 flex items-center justify-end">
                          <button
                            type="button"
                            disabled={Boolean(hydratingClassicId)}
                            onClick={() => void handleReadIslamicClassic(classic)}
                            className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent-brass)] px-3 py-1 text-[11.5px] font-medium text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] cursor-pointer disabled:opacity-50"
                          >
                            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <BookOpen className="h-3 w-3" />}
                            <span>{busy ? '同步中…' : '立即阅读'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Group 2: Full Catalog */}
          <section className="space-y-5">
            <div className="flex items-baseline justify-between border-b border-black/[0.07] dark:border-white/[0.08] pb-2.5">
              <h2 className="text-[19px] font-bold tracking-tight text-[#1C1B19] dark:text-[#F2EFE8]">
                {isEn ? 'Book Store & Catalog' : isAr ? 'جميع الكتب' : '全部书库'}
              </h2>
              {!searchingCatalog && catalogResults.length > 0 && (
                <span className="text-[12.5px] text-[#7A756D] dark:text-[#9A948B] tabular-nums">
                  {catalogResults.length}
                </span>
              )}
            </div>

            {searchingCatalog && catalogResults.length === 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-7 gap-y-10">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="space-y-2.5">
                    <div className="w-full aspect-[2/3] rounded-[5px] bg-black/[0.06] dark:bg-white/[0.07]" />
                    <div className="h-3.5 w-3/4 rounded bg-black/[0.06] dark:bg-white/[0.07]" />
                    <div className="h-3 w-1/2 rounded bg-black/[0.05] dark:bg-white/[0.06]" />
                  </div>
                ))}
              </div>
            ) : catalogResults.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-7 gap-y-10">
                {catalogResults.map((record) => (
                  <AppleGalleryBookCard
                    key={record.id}
                    title={record.title}
                    author={record.author}
                    coverImage={record.coverImage}
                    language={record.language}
                    pageCount={record.pageCount}
                    format={record.format}
                    isOpening={openingExternalId === record.id}
                    isDownloading={cloudDownloadingIds.has(record.id)}
                    isInShelf={isRecordInShelf(record)}
                    locale={locale}
                    onOpen={() => {
                      void onOpenExternalRecord(record);
                    }}
                    onCloudDownload={(e) => {
                      e.stopPropagation();
                      void onCloudDownloadExternal(record);
                    }}
                    onInspect={(e) => {
                      e.stopPropagation();
                      onInspectExternalRecord(record);
                    }}
                  />
                ))}
              </div>
            ) : !hasResults ? (
              <div className="py-16 text-center space-y-3">
                <p className="text-[15px] text-[#6B665F] dark:text-[#A19B91]">
                  {isEn
                    ? `No books found for “${trimmedQuery}”.`
                    : isAr
                      ? `لم يتم العثور على كتب لـ «${trimmedQuery}».`
                      : `未找到与「${trimmedQuery}」相关的书籍`}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onQueryChange('');
                    inputRef.current?.focus();
                  }}
                  className="text-[13.5px] font-medium text-[var(--accent-brass)] hover:underline cursor-pointer"
                >
                  {isEn ? 'Clear search' : isAr ? 'مسح البحث' : '清空搜索'}
                </button>
              </div>
            ) : (
              <p className="py-6 text-[13.5px] text-[#8A857D] dark:text-[#9A948B]">
                {isEn ? 'All matching books are already in your library above.' : '匹配书籍均已在上方「我的书架」中。'}
              </p>
            )}
          </section>
        </div>
      ) : activeBrowseCat ? (
        /* STATE B: CATEGORY BROWSE GALLERY (Clean 4-Column Apple Cover Grid) */
        <section className="space-y-6">
          <div className="space-y-2 border-b border-black/[0.07] dark:border-white/[0.08] pb-3">
            <button
              type="button"
              onClick={() => setActiveBrowseCat(null)}
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#7A756D] hover:text-[#1C1B19] dark:text-[#A19B91] dark:hover:text-[#F4F1EA] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{isEn ? 'Back to Search' : isAr ? 'العودة إلى البحث' : '返回搜索'}</span>
            </button>
            <h2 className="text-[21px] font-bold tracking-tight text-[#1C1B19] dark:text-[#F2EFE8]">
              {activeBrowseCat.title[locale] || activeBrowseCat.title.zh}
            </h2>
          </div>

          {loadingBrowse ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-7 gap-y-10">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="space-y-2.5">
                  <div className="w-full aspect-[2/3] rounded-[5px] bg-black/[0.06] dark:bg-white/[0.07]" />
                  <div className="h-3.5 w-3/4 rounded bg-black/[0.06] dark:bg-white/[0.07]" />
                </div>
              ))}
            </div>
          ) : browseBooks.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-7 gap-y-10">
              {browseBooks.map((record) => (
                <AppleGalleryBookCard
                  key={record.id}
                  title={record.title}
                  author={record.author}
                  coverImage={record.coverImage}
                  language={record.language}
                  pageCount={record.pageCount}
                  format={record.format}
                  isOpening={openingExternalId === record.id}
                  isDownloading={cloudDownloadingIds.has(record.id)}
                  isInShelf={isRecordInShelf(record)}
                  locale={locale}
                  onOpen={() => {
                    void onOpenExternalRecord(record);
                  }}
                  onCloudDownload={(e) => {
                    e.stopPropagation();
                    void onCloudDownloadExternal(record);
                  }}
                  onInspect={(e) => {
                    e.stopPropagation();
                    onInspectExternalRecord(record);
                  }}
                />
              ))}
            </div>
          ) : (
            <p className="py-12 text-center text-[14px] text-[#8A857D]">
              {isEn ? 'No books available in this section yet.' : '该分类书目正在同步中，请稍后再试。'}
            </p>
          )}
        </section>
      ) : (
        /* STATE C: IDLE APPLE BOOKS SEARCH LANDING (Recent Searches + 6 Editorial Category Cards) */
        <div className="space-y-10">
          {recentSearches.length > 0 && (
            <section className="space-y-3 max-w-2xl">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold tracking-tight text-[#1C1B19] dark:text-[#F2EFE8]">
                  {isEn ? 'Recent Searches' : isAr ? 'عمليات البحث الأخيرة' : '最近搜索'}
                </h2>
                <button
                  type="button"
                  onClick={handleClearRecent}
                  className="text-[12.5px] text-[#7A756D] hover:text-[#1C1B19] dark:text-[#9A948B] dark:hover:text-[#F2EFE8] transition-colors"
                >
                  {isEn ? 'Clear' : isAr ? 'مسح' : '清除'}
                </button>
              </div>
              <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                {recentSearches.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => onQueryChange(term)}
                    className="w-full py-2.5 flex items-center gap-3 text-start text-[14.5px] text-[#2C2A27] dark:text-[#E6E1D8] hover:text-[#1D4ED8] dark:hover:text-[#93C5FD] transition-colors"
                  >
                    <Clock className="w-4 h-4 text-[#9B958C] shrink-0" />
                    <span className="truncate">{term}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-4">
            <h2 className="text-[17px] font-bold tracking-tight text-[#1C1B19] dark:text-[#F2EFE8]">
              {isEn ? 'Browse Categories' : isAr ? 'تصفح التصنيفات' : '浏览分类'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {BROWSE_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveBrowseCat(cat)}
                  className="group text-start rounded-lg p-5 border border-black/[0.05] dark:border-white/[0.07] transition-all duration-150 hover:-translate-y-0.5 hover:border-black/[0.12] dark:hover:border-white/[0.16] bg-[#F3EFE7] dark:bg-[#22201C]"
                >
                  <div className="text-[16px] font-semibold tracking-tight text-[#1C1B19] dark:text-[#F4F1EA]">
                    {cat.title[locale] || cat.title.zh}
                  </div>
                  <p className="mt-1.5 text-[12.5px] text-[#757068] dark:text-[#9E988E] leading-relaxed">
                    {cat.desc[locale] || cat.desc.zh}
                  </p>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
