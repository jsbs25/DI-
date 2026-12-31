import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Clock, Loader2, Search, ShieldCheck, Upload, X } from 'lucide-react';
import type { Book } from '../../../types/index.ts';
import type { ExternalRecord } from '../ExternalBookSearch.tsx';
import { AppleGalleryBookCard, BookCover, LibraryBookCard } from './BookCover.tsx';
import type { LibraryLocale } from './libraryTypes.ts';
import { isExcludedBookLike, isExcludedText } from '../../../utils/contentExclusion.ts';
import {
  ISLAMIC_OPEN_CLASSICS,
  hydrateIslamicClassicBook,
  matchIslamicClassics,
  searchFederatedIslamicAll,
  type IslamicOpenClassic,
} from '../islamicOpenCatalog.ts';
import {
  MODERN_CHINESE_OPEN_BOOKS,
  getRecommendedOpenBooksForNotice,
  hydrateModernZhOpenBook,
  hydrateSingleWikisourceWork,
  matchCopyrightedContemporaryNotice,
  matchModernZhOpenBooks,
  searchModernChineseWikisource,
  type LiveWikisourceHit,
  type ModernZhOpenBook,
} from '../modernChineseCatalog.ts';

const RECENT_SEARCHES_KEY = 'one_library_apple_recent_searches_v2';
const MAX_RECENT = 6;

type SearchScopeFilter = 'all' | 'modern_zh' | 'islamic' | 'web_open' | 'shelf';

interface EditorialCategoryCard {
  id: string;
  kind: 'modern_fiction' | 'healing_essay' | 'drama_poetry' | 'islamic' | 'remote';
  remoteCategory?: string;
  eyebrow: string;
  title: { zh: string; en: string; ar: string };
  desc: { zh: string; en: string; ar: string };
  countLabel: string;
}

const EDITORIAL_CATEGORIES: EditorialCategoryCard[] = [
  {
    id: 'cat_modern_fiction',
    kind: 'modern_fiction',
    eyebrow: 'MODERN FICTION · FULL TEXT',
    title: { zh: '现代白话小说', en: 'Modern Chinese Fiction', ar: 'الرواية الصينية الحديثة' },
    desc: { zh: '老舍《骆驼祥子》《猫城记》、萧红《呼兰河传》、鲁迅《呐喊》全本直读', en: 'Lao She, Xiao Hong, Lu Xun — instant full-text reading', ar: 'أبرز الروايات الصينية الحديثة للقراءة المباشرة' },
    countLabel: '全本直读',
  },
  {
    id: 'cat_healing_essay',
    kind: 'healing_essay',
    eyebrow: 'HEALING & TRAVEL PROSE',
    title: { zh: '治愈散文与行旅', en: 'Healing Essays & Travel', ar: 'المقالات الوجدانية والرحلات' },
    desc: { zh: '朱自清《背影》《欧游杂记》、萧红《商市街》、郁达夫《屐痕处处》、许地山《落花生》', en: 'Warm modern essays, travelogues & memoirs in Simplified Chinese', ar: 'خواطر السفر والحياة اليومية بالنثر الحديث' },
    countLabel: '全本直读',
  },
  {
    id: 'cat_islamic',
    kind: 'islamic',
    eyebrow: 'OPEN ISLAMIC CORPUS',
    title: { zh: '伊斯兰原典全本', en: 'Islamic Classics (AR / ZH / EN)', ar: 'المكتبة الإسلامية المفتوحة' },
    desc: { zh: '古兰经阿中英三语全本、六大圣训集、脑威四十段、经注与中阿对照圣训百科', en: 'Trilingual Quran, Kutub al-Sittah, Nawawi 40 & Tafsirs', ar: 'القرآن الكريم والكتب الستة والتفاسير والأربعين النووية' },
    countLabel: `${ISLAMIC_OPEN_CLASSICS.length} 部原典`,
  },
  {
    id: 'cat_drama_poetry',
    kind: 'drama_poetry',
    eyebrow: 'DRAMA & MODERN POETRY',
    title: { zh: '现代话剧与浪漫诗文', en: 'Modern Drama & Poetry', ar: 'المسرح والشعر الحديث' },
    desc: { zh: '老舍《茶馆》全三幕、徐志摩《再别康桥》、戴望舒《雨巷》、鲁迅《野草》', en: 'Teahouse, Xu Zhimo, Dai Wangshu & Wild Grass', ar: 'مسرحية المقهى وروائع الشعر الصيني الحديث' },
    countLabel: '全本直读',
  },
  {
    id: 'cat_philosophy',
    kind: 'remote',
    remoteCategory: '哲学',
    eyebrow: 'THOUGHT & HUMANITIES',
    title: { zh: '哲学与文明思辨', en: 'Philosophy & Humanities', ar: 'الفلسفة والفكر الإنساني' },
    desc: { zh: '东西方思想经典、哲学沉思与文明对话馆藏', en: 'Stoic reflections & cross-civilization classics', ar: 'كلاسيكيات الفلسفة والحكمة العالمية' },
    countLabel: '开放馆藏',
  },
  {
    id: 'cat_biography',
    kind: 'remote',
    remoteCategory: '传记',
    eyebrow: 'BIOGRAPHY & MEMOIR',
    title: { zh: '人物传记与纪实', en: 'Biography & Memoir', ar: 'السير والمذكرات' },
    desc: { zh: '时代人物生平、书信回忆录与世界纪实文学', en: 'Lives, letters & modern documentary prose', ar: 'تراجم الأعلام والمذكرات الإنسانية' },
    countLabel: '开放馆藏',
  },
];

const QUICK_SEARCH_CHIPS = [
  '骆驼祥子',
  '茶馆',
  '呼兰河传',
  '背影',
  '欧游杂记',
  '猫城记',
  '古兰经',
  '布哈里圣训',
  '脑威四十段',
  '治愈散文',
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
  onOpenDirectBook?: (book: Book) => Promise<void> | void;
  onStartPrepOverlay?: (info: { title: string; author: string; language?: string; status: string } | null) => void;
  onOpenImportModal?: () => void;
  hideInlineInput?: boolean;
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
  onOpenDirectBook,
  onStartPrepOverlay,
  onOpenImportModal,
  hideInlineInput = false,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [scope, setScope] = useState<SearchScopeFilter>('all');
  const [catalogResults, setCatalogResults] = useState<ExternalRecord[]>([]);
  const [wikisourceHits, setWikisourceHits] = useState<LiveWikisourceHit[]>([]);
  const [searchingRemote, setSearchingRemote] = useState(false);
  const [hydratingId, setHydratingId] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const [activeBrowseCat, setActiveBrowseCat] = useState<EditorialCategoryCard | null>(null);
  const [browseRemoteBooks, setBrowseRemoteBooks] = useState<ExternalRecord[]>([]);
  const [loadingBrowse, setLoadingBrowse] = useState(false);

  const isEn = locale === 'en';
  const isAr = locale === 'ar';

  useEffect(() => {
    if (hideInlineInput) return;
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 40);
    return () => window.clearTimeout(id);
  }, [hideInlineInput]);

  const recordSearchTerm = useCallback((term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, MAX_RECENT);
      saveRecentSearches(next);
      return next;
    });
  }, []);

  const trimmedQuery = query.trim();

  const copyrightedNotice = useMemo(
    () => (trimmedQuery ? matchCopyrightedContemporaryNotice(trimmedQuery) : null),
    [trimmedQuery],
  );

  const matchedShelfBooks = useMemo(() => {
    if (!trimmedQuery || isExcludedText(trimmedQuery)) return [];
    const q = trimmedQuery.toLowerCase();
    return shelfBooks.filter(
      (b) =>
        !isExcludedBookLike(b) &&
        (b.title.toLowerCase().includes(q) ||
          (b.author || '').toLowerCase().includes(q) ||
          (b.description || '').toLowerCase().includes(q)),
    );
  }, [shelfBooks, trimmedQuery]);

  const matchedModernZhOpen = useMemo(() => {
    if (!trimmedQuery) return [];
    const direct = matchModernZhOpenBooks(trimmedQuery);
    if (!copyrightedNotice) return direct;
    const rec = getRecommendedOpenBooksForNotice(copyrightedNotice);
    const seen = new Set(direct.map((b) => b.id));
    return [...direct, ...rec.filter((b) => !seen.has(b.id))];
  }, [trimmedQuery, copyrightedNotice]);

  const matchedIslamicClassics = useMemo(
    () => (trimmedQuery ? matchIslamicClassics(trimmedQuery) : []),
    [trimmedQuery],
  );

  const openBookDirectly = useCallback(
    async (book: Book) => {
      if (onOpenDirectBook) {
        await onOpenDirectBook(book);
      } else {
        onOpenShelfBook(book);
      }
    },
    [onOpenDirectBook, onOpenShelfBook],
  );

  const handleReadModernZh = useCallback(
    async (spec: ModernZhOpenBook) => {
      if (hydratingId) return;
      setInlineError(null);
      setHydratingId(spec.id);
      onStartPrepOverlay?.({
        title: spec.title,
        author: spec.author,
        language: 'zh',
        status: `正在加载《${spec.title}》现代白话全本…`,
      });
      try {
        const book = await hydrateModernZhOpenBook(spec, (status) => {
          onStartPrepOverlay?.({ title: spec.title, author: spec.author, language: 'zh', status });
        });
        await openBookDirectly(book);
      } catch (err) {
        setInlineError(err instanceof Error ? err.message : `《${spec.title}》加载失败，请重试`);
      } finally {
        setHydratingId(null);
        onStartPrepOverlay?.(null);
      }
    },
    [hydratingId, onStartPrepOverlay, openBookDirectly],
  );

  const handleReadIslamicClassic = useCallback(
    async (classic: IslamicOpenClassic) => {
      if (hydratingId) return;
      setInlineError(null);
      setHydratingId(classic.id);
      onStartPrepOverlay?.({
        title: classic.title,
        author: classic.author,
        language: classic.language,
        status: `正在同步《${classic.title}》开源原典全本…`,
      });
      try {
        const book = await hydrateIslamicClassicBook(classic, (status) => {
          onStartPrepOverlay?.({ title: classic.title, author: classic.author, language: classic.language, status });
        });
        await openBookDirectly(book);
      } catch (err) {
        setInlineError(err instanceof Error ? err.message : `《${classic.title}》加载失败，请重试`);
      } finally {
        setHydratingId(null);
        onStartPrepOverlay?.(null);
      }
    },
    [hydratingId, onStartPrepOverlay, openBookDirectly],
  );

  const handleReadWikisourceHit = useCallback(
    async (hit: LiveWikisourceHit) => {
      const key = `ws_${hit.pageid}`;
      if (hydratingId) return;
      setInlineError(null);
      setHydratingId(key);
      onStartPrepOverlay?.({
        title: hit.simplifiedTitle,
        author: '开放中文全本',
        language: 'zh',
        status: `正在展开《${hit.simplifiedTitle}》简体正文…`,
      });
      try {
        const book = await hydrateSingleWikisourceWork(hit);
        await openBookDirectly(book);
      } catch (err) {
        setInlineError(err instanceof Error ? err.message : '该条目暂无独立正文，试试其他结果');
      } finally {
        setHydratingId(null);
        onStartPrepOverlay?.(null);
      }
    },
    [hydratingId, onStartPrepOverlay, openBookDirectly],
  );

  // Unified Federated Live Search: Chinese Wikisource + Islamic Global APIs + ONE Backend Catalog
  useEffect(() => {
    if (!trimmedQuery || isExcludedText(trimmedQuery)) {
      setCatalogResults([]);
      setWikisourceHits([]);
      setSearchingRemote(false);
      setInlineError(null);
      return;
    }
    setActiveBrowseCat(null);
    setInlineError(null);
    let cancelled = false;
    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearchingRemote(true);
      try {
        const enc = encodeURIComponent(trimmedQuery);
        const [resLocal, resLive, resIslamic, resWikisource] = await Promise.allSettled([
          fetch(`/api/library/resource-search?q=${enc}`, { credentials: 'include', signal: ctrl.signal }).then((r) =>
            r.ok ? r.json() : null,
          ),
          fetch(`/api/library/search?q=${enc}&limit=24`, { credentials: 'include', signal: ctrl.signal }).then((r) =>
            r.ok ? r.json() : null,
          ),
          searchFederatedIslamicAll(trimmedQuery, { signal: ctrl.signal }),
          searchModernChineseWikisource(trimmedQuery, ctrl.signal),
        ]);
        if (cancelled) return;

        const merged: ExternalRecord[] = [];
        const seenTitleKeys = new Set<string>();
        const shelfTitleSet = new Set(matchedShelfBooks.map((b) => b.title.trim().toLowerCase()));
        const modernTitleSet = new Set(matchedModernZhOpen.map((b) => b.title.trim().toLowerCase()));

        const pushList = (list: unknown) => {
          if (!Array.isArray(list)) return;
          for (const item of list as ExternalRecord[]) {
            if (!item?.id || !item?.title) continue;
            if (isExcludedBookLike(item)) continue;
            const norm = item.title.trim().toLowerCase();
            if (!norm || seenTitleKeys.has(norm) || shelfTitleSet.has(norm) || modernTitleSet.has(norm)) continue;
            seenTitleKeys.add(norm);
            merged.push({ ...item, sourceName: item.sourceName || '' });
          }
        };

        if (resIslamic.status === 'fulfilled' && resIslamic.value?.remoteBooks) pushList(resIslamic.value.remoteBooks);
        if (resLocal.status === 'fulfilled' && resLocal.value?.results) pushList(resLocal.value.results);
        if (resLive.status === 'fulfilled' && resLive.value?.results) pushList(resLive.value.results);

        const wsRaw = resWikisource.status === 'fulfilled' ? resWikisource.value : [];
        const wsClean = wsRaw.filter((h) => {
          const norm = h.simplifiedTitle.trim().toLowerCase();
          return !modernTitleSet.has(norm) && !shelfTitleSet.has(norm);
        });

        setCatalogResults(merged.slice(0, 32));
        setWikisourceHits(wsClean);
        if (
          merged.length > 0 ||
          wsClean.length > 0 ||
          matchedShelfBooks.length > 0 ||
          matchedModernZhOpen.length > 0 ||
          matchedIslamicClassics.length > 0
        ) {
          recordSearchTerm(trimmedQuery);
        }
      } catch {
        if (!cancelled) {
          setCatalogResults([]);
          setWikisourceHits([]);
        }
      } finally {
        if (!cancelled) setSearchingRemote(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [trimmedQuery, matchedShelfBooks, matchedModernZhOpen, matchedIslamicClassics.length, recordSearchTerm]);

  // Remote category loader (only for remote categories)
  useEffect(() => {
    if (!activeBrowseCat || activeBrowseCat.kind !== 'remote' || !activeBrowseCat.remoteCategory) {
      setBrowseRemoteBooks([]);
      setLoadingBrowse(false);
      return;
    }
    let cancelled = false;
    setLoadingBrowse(true);
    fetch(`/api/library/resource-browse?category=${encodeURIComponent(activeBrowseCat.remoteCategory)}&lang=all`, {
      credentials: 'include',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        const rows: ExternalRecord[] = Array.isArray(data?.books)
          ? data.books
              .filter((b: ExternalRecord) => !isExcludedBookLike(b))
              .map((b: ExternalRecord) => ({ ...b, sourceName: '' }))
          : [];
        setBrowseRemoteBooks(rows);
      })
      .catch(() => {
        if (!cancelled) setBrowseRemoteBooks([]);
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

  const showShelf = scope === 'all' || scope === 'shelf';
  const showModernZh = scope === 'all' || scope === 'modern_zh';
  const showIslamic = scope === 'all' || scope === 'islamic';
  const showWebOpen = scope === 'all' || scope === 'web_open';

  const totalMatches =
    matchedShelfBooks.length +
    matchedModernZhOpen.length +
    matchedIslamicClassics.length +
    wikisourceHits.length +
    catalogResults.length;

  const hasVisibleResults =
    (showShelf && matchedShelfBooks.length > 0) ||
    (showModernZh && matchedModernZhOpen.length > 0) ||
    (showIslamic && matchedIslamicClassics.length > 0) ||
    (showWebOpen && (wikisourceHits.length > 0 || catalogResults.length > 0));

  // Reusable luxury vertical book cover card for instant-read modern Chinese / Islamic / Wikisource books
  const renderInstantCoverCard = (opts: {
    key: string;
    title: string;
    subtitle?: string;
    author: string;
    badge: string;
    language: string;
    busy: boolean;
    onClick: () => void;
  }) => (
    <button
      key={opts.key}
      type="button"
      disabled={Boolean(hydratingId)}
      onClick={opts.onClick}
      className="group text-start flex flex-col focus:outline-none cursor-pointer disabled:opacity-60"
    >
      <div className="relative w-full aspect-[2/3] rounded-[6px] overflow-hidden transition-transform duration-300 group-hover:-translate-y-1">
        <BookCover
          title={opts.title}
          author={opts.author}
          language={opts.language}
          size="md"
          className="!w-full !h-full"
        />
        {/* Subtle top-right badge (never overlaps cover author text at bottom) */}
        <div className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-[5px] bg-black/75 backdrop-blur-md px-2 py-0.5 border border-[var(--accent-brass)]/35">
          {opts.busy ? (
            <Loader2 className="w-2.5 h-2.5 text-[var(--accent-brass)] animate-spin shrink-0" />
          ) : (
            <BookOpen className="w-2.5 h-2.5 text-[var(--accent-brass)] shrink-0" />
          )}
          <span className="atelier-mono text-[9.5px] text-[#F0EAE0] truncate max-w-[96px]">
            {opts.busy ? '同步中…' : opts.badge}
          </span>
        </div>
      </div>
      <div className="mt-2.5 space-y-0.5 min-w-0">
        <div className="atelier-serif-zh text-[14px] font-medium leading-snug text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] line-clamp-1 transition-colors">
          {opts.title}
        </div>
        {opts.subtitle ? (
          <div dir={opts.language === 'ar' ? 'rtl' : 'ltr'} className="text-[12px] text-[var(--ink-stone)] truncate">
            {opts.subtitle}
          </div>
        ) : (
          <div className="text-[12px] text-[var(--ink-stone)] truncate">{opts.author}</div>
        )}
      </div>
    </button>
  );

  return (
    <div className="max-w-[1080px] mx-auto pt-1 pb-16 space-y-8">
      {/* Header + Optional Inline Search Box (hidden when top bar already hosts the live input) */}
      {!hideInlineInput && (
        <div className="space-y-4">
          <div className="flex items-baseline justify-between gap-3">
            <h1 className="atelier-serif-zh text-[26px] sm:text-[30px] font-medium tracking-tight text-[var(--ink-primary)]">
              {isEn ? 'Search & Read Instantly' : isAr ? 'البحث والقراءة الفورية' : '全库直搜 · 点击即读'}
            </h1>
            {trimmedQuery && (
              <span className="atelier-mono text-[11px] text-[var(--accent-brass)] tabular-nums">
                {searchingRemote ? '全网同步检索中…' : `${totalMatches} 册可直读`}
              </span>
            )}
          </div>

          <form onSubmit={handleSubmit} className="relative max-w-2xl">
            <Search
              className={`w-[17px] h-[17px] absolute top-1/2 -translate-y-1/2 ${
                isAr ? 'right-4' : 'left-4'
              } text-[var(--ink-stone)] pointer-events-none`}
            />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder={
                isEn
                  ? 'Search modern novels, essays, Quran, Hadith, or any author…'
                  : isAr
                    ? 'ابحث عن أي كتاب أو مؤلف للقراءة الفورية…'
                    : '搜现代小说、治愈散文、古兰经、圣训或任意作者，点开直接看…'
              }
              aria-label={isEn ? 'Search library' : isAr ? 'بحث في المكتبة' : '搜索图书馆'}
              className={`w-full h-12 ${
                isAr ? 'pr-11 pl-10' : 'pl-11 pr-10'
              } rounded-[8px] text-[15px] bg-[var(--bg-elevated)] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] border border-[var(--hairline-strong)] focus:border-[var(--accent-brass)] outline-none transition-all duration-150`}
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
                } w-6 h-6 rounded-full flex items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] transition-colors cursor-pointer`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </form>
        </div>
      )}

      {/* STATE A: ACTIVE UNIFIED SEARCH RESULTS */}
      {trimmedQuery ? (
        <div className="space-y-7">
          {/* Sleek Scope Filter Pills */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--hairline)] pb-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all' as SearchScopeFilter, label: `全部可直读`, count: totalMatches },
                  { id: 'modern_zh' as SearchScopeFilter, label: '现代中文', count: matchedModernZhOpen.length },
                  { id: 'islamic' as SearchScopeFilter, label: '伊斯兰原典', count: matchedIslamicClassics.length },
                  { id: 'web_open' as SearchScopeFilter, label: '全网开放全文', count: wikisourceHits.length + catalogResults.length },
                  { id: 'shelf' as SearchScopeFilter, label: '我的书架', count: matchedShelfBooks.length },
                ] as const
              ).map((tab) => {
                const active = scope === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setScope(tab.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-[12px] transition-all cursor-pointer border ${
                      active
                        ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] border-transparent font-medium'
                        : 'bg-[var(--bg-elevated)] text-[var(--ink-stone)] border-[var(--hairline)] hover:border-[var(--accent-brass)]/50 hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {tab.count > 0 && (
                      <span className={`atelier-mono text-[10.5px] tabular-nums ${active ? 'opacity-85' : 'text-[var(--accent-brass)]'}`}>
                        {tab.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {searchingRemote && (
              <span className="inline-flex items-center gap-1.5 atelier-mono text-[11px] text-[var(--accent-brass)]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>同步全网开放书库…</span>
              </span>
            )}
          </div>

          {/* Transparent Copyright Notice for Contemporary Protected Works (NO fake external cards!) */}
          {copyrightedNotice && (
            <div className="rounded-[10px] border border-[var(--accent-brass)]/35 bg-[var(--bg-elevated)] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <ShieldCheck className="w-4 h-4 text-[var(--accent-brass)] shrink-0 mt-0.5" />
                <div className="text-[12.5px] leading-relaxed text-[var(--ink-stone)]">
                  <span className="font-medium text-[var(--ink-primary)]">
                    《{copyrightedNotice.title}》（{copyrightedNotice.author}）
                  </span>
                  为当代受版权保护出版物，ONE 严格合规不内置盗版文本。如你已拥有该书的正版 EPUB / PDF / TXT，点右侧导入即可在本阅读器完整阅读；下方已为你精选同风格（{copyrightedNotice.moodNote}）全本现代白话书，点击立即看。
                </div>
              </div>
              {onOpenImportModal && (
                <button
                  type="button"
                  onClick={onOpenImportModal}
                  className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-[var(--accent-brass)] text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] text-[12px] font-medium transition-colors cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>导入本地正版直读</span>
                </button>
              )}
            </div>
          )}

          {inlineError && (
            <div className="rounded-[8px] border border-[var(--accent-vermilion)]/40 bg-[var(--accent-vermilion)]/10 px-4 py-2.5 text-[12.5px] text-[var(--ink-primary)]">
              {inlineError}
            </div>
          )}

          {/* UNIFIED 4-COLUMN LUXURY COVER GALLERY (Every card opens right inside OneBookReader!) */}
          {hasVisibleResults ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-9">
              {/* 1. User's own shelf matches */}
              {showShelf &&
                matchedShelfBooks.map((book) => (
                  <LibraryBookCard
                    key={`shelf_${book.id}`}
                    book={book}
                    progress={getProgress(book)}
                    isSelected={selectedBookId === book.id}
                    locale={locale}
                    onSelect={() => onInspectShelfBook(book)}
                    onQuickRead={() => onOpenShelfBook(book)}
                  />
                ))}

              {/* 2. Modern Vernacular Chinese Full-Text Books (23 curated) */}
              {showModernZh &&
                matchedModernZhOpen.map((spec) =>
                  renderInstantCoverCard({
                    key: `mzh_${spec.id}`,
                    title: spec.title,
                    author: `${spec.author} · ${spec.year}`,
                    badge: '现代全本直读',
                    language: 'zh',
                    busy: hydratingId === spec.id,
                    onClick: () => void handleReadModernZh(spec),
                  }),
                )}

              {/* 3. Open Islamic Classics (18 curated trilingual/Arabic/Chinese full-text) */}
              {showIslamic &&
                matchedIslamicClassics.map((classic) =>
                  renderInstantCoverCard({
                    key: `isl_${classic.id}`,
                    title: classic.title,
                    subtitle: classic.titleAr,
                    author: classic.author,
                    badge: classic.sourceBadge,
                    language: classic.language,
                    busy: hydratingId === classic.id,
                    onClick: () => void handleReadIslamicClassic(classic),
                  }),
                )}

              {/* 4. Live Chinese Wikisource Open Full-Text Hits (auto Simplified + auto multi-chapter) */}
              {showWebOpen &&
                wikisourceHits.map((hit) =>
                  renderInstantCoverCard({
                    key: `ws_${hit.pageid}`,
                    title: hit.simplifiedTitle,
                    author: '开放中文全文 · 即点即读',
                    badge: '全网白话直读',
                    language: 'zh',
                    busy: hydratingId === `ws_${hit.pageid}`,
                    onClick: () => void handleReadWikisourceHit(hit),
                  }),
                )}

              {/* 5. Federated IslamHouse / Internet Archive / Backend Catalog */}
              {showWebOpen &&
                catalogResults.map((record) => (
                  <AppleGalleryBookCard
                    key={`ext_${record.id}`}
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
                    onOpen={() => void onOpenExternalRecord(record)}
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
          ) : searchingRemote ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-9">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="space-y-2.5 animate-pulse">
                  <div className="w-full aspect-[2/3] rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--hairline)]" />
                  <div className="h-3.5 w-3/4 rounded bg-[var(--bg-elevated)]" />
                  <div className="h-3 w-1/2 rounded bg-[var(--bg-elevated)]" />
                </div>
              ))}
            </div>
          ) : (
            <div className="py-16 text-center space-y-3">
              <p className="text-[15px] text-[var(--ink-stone)]">
                {isEn
                  ? `No directly readable books found for “${trimmedQuery}”.`
                  : `未找到与「${trimmedQuery}」匹配的开放全本`}
              </p>
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    onQueryChange('');
                    inputRef.current?.focus();
                  }}
                  className="text-[13px] font-medium text-[var(--accent-brass)] hover:underline cursor-pointer"
                >
                  清空搜索
                </button>
                {onOpenImportModal && (
                  <button
                    type="button"
                    onClick={onOpenImportModal}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[var(--hairline-strong)] text-[12.5px] text-[var(--ink-primary)] hover:border-[var(--accent-brass)] cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>导入本地 EPUB / PDF</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      ) : activeBrowseCat ? (
        /* STATE B: DIRECT-READ CATEGORY GALLERY */
        <section className="space-y-6">
          <div className="space-y-2 border-b border-[var(--hairline)] pb-3">
            <button
              type="button"
              onClick={() => setActiveBrowseCat(null)}
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink-stone)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{isEn ? 'Back to Search' : isAr ? 'العودة' : '返回搜索'}</span>
            </button>
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="atelier-serif-zh text-[22px] font-medium tracking-tight text-[var(--ink-primary)]">
                {activeBrowseCat.title[locale] || activeBrowseCat.title.zh}
              </h2>
              <span className="atelier-mono text-[11px] text-[var(--accent-brass)]">
                {activeBrowseCat.eyebrow}
              </span>
            </div>
          </div>

          {activeBrowseCat.kind === 'islamic' ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-9">
              {ISLAMIC_OPEN_CLASSICS.map((classic) =>
                renderInstantCoverCard({
                  key: classic.id,
                  title: classic.title,
                  subtitle: classic.titleAr,
                  author: classic.author,
                  badge: classic.sourceBadge,
                  language: classic.language,
                  busy: hydratingId === classic.id,
                  onClick: () => void handleReadIslamicClassic(classic),
                }),
              )}
            </div>
          ) : activeBrowseCat.kind !== 'remote' ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-9">
              {MODERN_CHINESE_OPEN_BOOKS.filter((b) => b.category === activeBrowseCat.kind).map((spec) =>
                renderInstantCoverCard({
                  key: spec.id,
                  title: spec.title,
                  author: `${spec.author} · ${spec.year}`,
                  badge: '现代全本直读',
                  language: 'zh',
                  busy: hydratingId === spec.id,
                  onClick: () => void handleReadModernZh(spec),
                }),
              )}
            </div>
          ) : loadingBrowse ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-9">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="space-y-2.5 animate-pulse">
                  <div className="w-full aspect-[2/3] rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--hairline)]" />
                  <div className="h-3.5 w-3/4 rounded bg-[var(--bg-elevated)]" />
                </div>
              ))}
            </div>
          ) : browseRemoteBooks.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-9">
              {browseRemoteBooks.map((record) => (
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
                  onOpen={() => void onOpenExternalRecord(record)}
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
            <p className="py-12 text-center text-[14px] text-[var(--ink-stone)]">
              该分类书目正在同步中，你也可以直接在顶部输入任意书名搜索直读。
            </p>
          )}
        </section>
      ) : (
        /* STATE C: IDLE NOIR ATELIER SEARCH LANDING */
        <div className="space-y-9">
          {/* Quick 1-Click Direct-Read Chips */}
          <section className="space-y-3">
            <div className="atelier-mono text-[10.5px] uppercase tracking-[0.16em] text-[var(--ink-archive)]">
              {isEn ? 'INSTANT READ QUERIES' : '热门直读检索'}
            </div>
            <div className="flex flex-wrap gap-2">
              {QUICK_SEARCH_CHIPS.map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => onQueryChange(term)}
                  className="px-3 py-1.5 rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] text-[12.5px] text-[var(--ink-primary)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                >
                  {term}
                </button>
              ))}
            </div>
          </section>

          {recentSearches.length > 0 && (
            <section className="space-y-3 max-w-2xl">
              <div className="flex items-center justify-between">
                <h2 className="atelier-serif-zh text-[15px] font-medium tracking-tight text-[var(--ink-primary)]">
                  {isEn ? 'Recent Searches' : isAr ? 'عمليات البحث الأخيرة' : '最近搜索'}
                </h2>
                <button
                  type="button"
                  onClick={handleClearRecent}
                  className="text-[12px] text-[var(--ink-archive)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                >
                  {isEn ? 'Clear' : isAr ? 'مسح' : '清除'}
                </button>
              </div>
              <div className="divide-y divide-[var(--hairline)]">
                {recentSearches.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => onQueryChange(term)}
                    className="w-full py-2.5 flex items-center gap-3 text-start text-[14px] text-[var(--ink-primary)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5 text-[var(--ink-archive)] shrink-0" />
                    <span className="truncate">{term}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-4">
            <h2 className="atelier-serif-zh text-[18px] font-medium tracking-tight text-[var(--ink-primary)]">
              {isEn ? 'Browse Instant-Read Collections' : isAr ? 'تصفح التصنيفات' : '按主题直读'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {EDITORIAL_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveBrowseCat(cat)}
                  className="one-quantum-card group text-start rounded-[10px] p-5 border border-[var(--hairline)] bg-[var(--bg-elevated)] hover:border-[var(--accent-brass)]/50 transition-all duration-200 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="atelier-mono text-[9.5px] uppercase tracking-[0.16em] text-[var(--accent-brass)]">
                      {cat.eyebrow}
                    </span>
                    <span className="atelier-mono text-[10px] text-[var(--ink-archive)]">
                      {cat.countLabel}
                    </span>
                  </div>
                  <div className="mt-2 atelier-serif-zh text-[17px] font-medium tracking-tight text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] transition-colors">
                    {cat.title[locale] || cat.title.zh}
                  </div>
                  <p className="mt-1.5 text-[12.5px] text-[var(--ink-stone)] leading-relaxed line-clamp-2">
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
