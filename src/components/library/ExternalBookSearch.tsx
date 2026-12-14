import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Download, ExternalLink, Loader2, Search } from 'lucide-react';
import type { LibraryLocale } from './one/libraryTypes.ts';
import { OrbitDots } from '../ui/interactions.tsx';
import { BookCover } from './one/BookCover.tsx';

export interface ExternalRecord {
  id: string;
  externalId: string;
  source: string;
  sourceName: string;
  sourceUrl: string;
  officialUrl: string;
  title: string;
  author: string;
  language: string;
  year?: string;
  publisher?: string;
  description: string;
  coverImage?: string;
  identifier?: string;
  pageTitle?: string;
  doi?: string;
  textUrl?: string;
  epubUrl?: string;
  pdfUrl?: string;
  rights: string;
  rightsNote: string;
  canImport: boolean;
  metadata?: Record<string, unknown>;
}

export interface FacetEntry {
  value: string;
  count: number;
}

export interface SearchFacets {
  languages: FacetEntry[];
  authors: FacetEntry[];
  categories: FacetEntry[];
}

export const EXTERNAL_COPY = {
  zh: {
    title: '外部书源',
    subtitle: '一个搜索框搜全部开放馆藏：公版与开放许可的书可直接导入书库，受版权保护的书只显示书目并链回原站。',
    placeholder: '输入书名、作者或关键词，可用阿拉伯语搜',
    search: '搜索',
    searching: '正在搜索…',
    all: '全部',
    language: '语言',
    author: '作者',
    category: '分类',
    resultsCount: (n: number) => `共 ${n} 本`,
    importBtn: '导入书库',
    importing: '导入中…',
    imported: '已导入，去书架看',
    viewOfficial: '在原站查看',
    noResults: '没有搜到，换个关键词试试',
    loginHint: '搜索暂时不可用，请稍后再试',
    failed: '搜索失败，稍后再试',
    rights: {
      PUBLIC_DOMAIN: '公版',
      OPEN_LICENSE: '开放许可',
      OPEN_ACCESS: '开放获取',
      BORROWABLE: '可借阅',
      PREVIEW_ONLY: '仅预览',
      METADATA_ONLY: '仅书目',
      COPYRIGHT_RESTRICTED: '受版权保护',
      UNKNOWN: '权利待核',
    } as Record<string, string>,
    pdfBadge: 'PDF 站内下载',
  },
  en: {
    title: 'External Sources',
    subtitle: 'One search box across all open catalogs: public-domain and open-license books import directly; copyrighted books show metadata with a link to the official site.',
    placeholder: 'Title, author or keywords — Arabic works too',
    search: 'Search',
    searching: 'Searching…',
    all: 'All',
    language: 'Language',
    author: 'Author',
    category: 'Category',
    resultsCount: (n: number) => `${n} results`,
    importBtn: 'Import',
    importing: 'Importing…',
    imported: 'Imported — find it on your shelf',
    viewOfficial: 'View at source',
    noResults: 'No results — try other keywords',
    loginHint: 'Search is temporarily unavailable, please retry',
    failed: 'Search failed — try again later',
    rights: {
      PUBLIC_DOMAIN: 'Public domain',
      OPEN_LICENSE: 'Open license',
      OPEN_ACCESS: 'Open access',
      BORROWABLE: 'Borrowable',
      PREVIEW_ONLY: 'Preview only',
      METADATA_ONLY: 'Metadata only',
      COPYRIGHT_RESTRICTED: 'Copyrighted',
      UNKNOWN: 'Rights unverified',
    } as Record<string, string>,
    pdfBadge: 'PDF in-app',
  },
  ar: {
    title: 'مصادر خارجية',
    subtitle: 'مربع بحث واحد يبحث في كل الفهارس المفتوحة: الكتب في الملكية العامة أو برخص مفتوحة تُستورد مباشرة، والمحمية بحقوق النشر تظهر بياناتها فقط مع رابط للموقع الرسمي.',
    placeholder: 'العنوان أو المؤلف أو كلمات مفتاحية',
    search: 'بحث',
    searching: 'جارٍ البحث…',
    all: 'الكل',
    language: 'اللغة',
    author: 'المؤلف',
    category: 'التصنيف',
    resultsCount: (n: number) => `${n} نتيجة`,
    importBtn: 'استيراد',
    importing: 'جارٍ الاستيراد…',
    imported: 'تم الاستيراد',
    viewOfficial: 'عرض في المصدر',
    noResults: 'لا نتائج — جرّب كلمات أخرى',
    loginHint: 'البحث غير متاح مؤقتاً، حاول مرة أخرى',
    failed: 'فشل البحث — حاول لاحقاً',
    rights: {
      PUBLIC_DOMAIN: 'ملكية عامة',
      OPEN_LICENSE: 'رخصة مفتوحة',
      OPEN_ACCESS: 'وصول مفتوح',
      BORROWABLE: 'للاستعارة',
      PREVIEW_ONLY: 'معاينة فقط',
      METADATA_ONLY: 'بيانات فقط',
      COPYRIGHT_RESTRICTED: 'محمي بحقوق النشر',
      UNKNOWN: 'الحقوق غير مؤكدة',
    } as Record<string, string>,
    pdfBadge: 'PDF داخل التطبيق',
  },
} as const;

const ARABIC_FONT = "'Amiri','Noto Naskh Arabic',serif";

export function isArabicText(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}

export class ExternalSearchError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Search all external open catalogs via the server fan-out endpoint.
 * 2026-12-11 起搜索对游客开放（只读元数据）；401 保留作兜底，不再是常态。
 * Throws ExternalSearchError. Pass an AbortSignal to cancel superseded requests.
 */
export async function fetchExternalSearch(
  q: string,
  signal?: AbortSignal,
): Promise<{ results: ExternalRecord[]; facets: SearchFacets | null }> {
  const params = new URLSearchParams({ q, limit: '10' });
  const [res, resourceRes] = await Promise.all([
    fetch(`/api/library/search?${params.toString()}`, { credentials: 'include', signal }),
    fetch(`/api/library/resource-search?q=${encodeURIComponent(q)}`, { credentials: 'include', signal }).catch(() => null),
  ]);
  if (res.status === 401) {
    throw new ExternalSearchError(401, 'unauthorized');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    throw new ExternalSearchError(res.status, data?.error || 'failed');
  }
  const external: ExternalRecord[] = Array.isArray(data.results) ? data.results : [];
  let own: ExternalRecord[] = [];
  try {
    const rd = resourceRes && resourceRes.ok ? await resourceRes.json() : null;
    if (Array.isArray(rd?.results)) own = rd.results;
  } catch { /* own library optional */ }
  const seen = new Set(own.map(r => `${r.source}:${r.externalId}`));
  return {
    results: [...own, ...external.filter(r => !seen.has(`${r.source}:${r.externalId}`))],
    facets: data.facets || null,
  };
}

/**
 * Import one external record into the user's shelf.
 * Returns { ok } or { ok: false, error, fallbackEmbedUrl? }.
 */
export async function importExternalRecord(
  record: ExternalRecord,
): Promise<{ ok: boolean; error?: string; fallbackEmbedUrl?: string }> {
  const res = await fetch('/api/library/ingest', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: record.source,
      externalId: record.externalId,
      identifier: record.identifier,
      pageTitle: record.pageTitle,
      doi: record.doi,
      language: record.language,
      textUrl: record.textUrl,
      epubUrl: record.epubUrl,
      title: record.title,
      author: record.author,
      coverImage: record.coverImage,
      description: record.description,
    }),
  });
  const data = await res.json().catch(() => null);
  if (res.ok && data?.success) {
    return { ok: true };
  }
  return {
    ok: false,
    error: data?.error || undefined,
    fallbackEmbedUrl: data?.fallbackEmbedUrl || undefined,
  };
}

/**
 * One external-catalog result card with its own import state.
 * Shared by the External Sources page and the unified main-search results.
 * Shows rights/PDF badges only — never lists source names to readers.
 */
export function ExternalRecordCard({
  record,
  locale,
  onImported,
}: {
  record: ExternalRecord;
  locale: LibraryLocale;
  onImported?: () => void;
}) {
  const t = EXTERNAL_COPY[locale];
  const [importing, setImporting] = useState(false);
  const [msg, setMsg] = useState('');
  const [readText, setReadText] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const handleInSiteRead = async () => {
    setReading(true);
    try {
      const res = await fetch(`/api/library/resource-read?id=${encodeURIComponent(record.id)}`, { credentials: 'include' });
      const data = await res.json().catch(() => null);
      setReadText(data?.text || data?.error || '暂时读不到这一页，稍后再试。');
    } catch {
      setReadText('暂时读不到这一页，稍后再试。');
    } finally {
      setReading(false);
    }
  };

  const handleImport = async () => {
    setImporting(true);
    try {
      const result = await importExternalRecord(record);
      if (result.ok) {
        setMsg(t.imported);
        onImported?.();
      } else if (result.fallbackEmbedUrl) {
        window.open(result.fallbackEmbedUrl, '_blank', 'noopener,noreferrer');
        setMsg(result.error || t.failed);
      } else {
        setMsg(result.error || t.failed);
      }
    } catch {
      setMsg(t.failed);
    } finally {
      setImporting(false);
    }
  };

  const arabic = isArabicText(record.title) || record.language === 'ar';
  return (
    <article className="rounded-[20px] border border-[rgba(70,76,84,.22)] dark:border-[var(--i2-border)] bg-white/60 dark:bg-[var(--i2-surface-elevated)] backdrop-blur-md p-3 flex gap-3 shadow-[0_1px_2px_rgba(38,41,46,.04),0_10px_28px_-16px_rgba(38,41,46,.16)]">
      {record.coverImage ? (
        <img
          src={record.coverImage}
          alt=""
          loading="lazy"
          className="w-16 h-24 object-cover rounded-lg shrink-0 bg-[var(--i2-bg-secondary)] outline outline-black/10 dark:outline-white/10 -outline-offset-1"
        />
      ) : (
        <BookCover title={record.title} author={record.author} language={record.language} size="sm" className="!w-16 !h-24 !rounded-lg" />
      )}
      <div className="min-w-0 flex-1 flex flex-col">
        <h3
          dir="auto"
          style={arabic ? { fontFamily: ARABIC_FONT, lineHeight: 1.9 } : undefined}
          className="text-[14px] font-semibold text-[var(--i2-text)] line-clamp-2"
        >
          {record.title}
        </h3>
        <p dir="auto" style={arabic ? { fontFamily: ARABIC_FONT } : undefined} className="text-[12px] text-[var(--i2-text-secondary)] truncate">
          {record.author}
          {record.year ? ` · ${record.year}` : ''}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1">
          {record.language && (
            <span className="rounded px-1.5 py-0.5 text-[10.5px] bg-[var(--i2-bg-secondary)] dark:bg-[var(--i2-fill-secondary)] text-[var(--i2-text)]">
              {record.language}
            </span>
          )}
          <span
            className={`rounded px-1.5 py-0.5 text-[10.5px] ${
              record.canImport ? 'bg-[var(--i2-seal)] text-white' : 'bg-[var(--i2-bg-secondary)] dark:bg-[var(--i2-fill-secondary)] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-secondary)]'
            }`}
            title={record.rightsNote}
          >
            {t.rights[record.rights] || record.rights}
          </span>
          {record.pdfUrl && (
            <span className="rounded px-1.5 py-0.5 text-[10.5px] bg-[var(--i2-seal)] text-white">
              {t.pdfBadge}
            </span>
          )}
        </div>
        {record.description && (
          <p dir="auto" className="mt-1.5 text-[12px] leading-relaxed text-[var(--i2-text-tertiary)] dark:text-[var(--i2-text-secondary)] line-clamp-3">
            {record.description}
          </p>
        )}
        <div className="mt-auto pt-2 flex items-center gap-2">
          {record.canImport ? (
            <button
              type="button"
              disabled={importing}
              onClick={() => void handleImport()}
              className="rounded-lg bg-[var(--i2-seal)] text-white ps-2.5 pe-3 py-1.5 text-[12.5px] font-medium disabled:opacity-50 flex items-center gap-1 shadow-[0_1px_2px_rgba(184,56,31,.25)] transition-transform duration-150 active:scale-[0.96]"
            >
              {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {importing ? t.importing : t.importBtn}
            </button>
          ) : record.source === 'shamela' ? (
            <button
              type="button"
              disabled={reading}
              onClick={() => void handleInSiteRead()}
              className="rounded-lg bg-[var(--i2-seal)] text-white ps-2.5 pe-3 py-1.5 text-[12.5px] font-medium disabled:opacity-50 flex items-center gap-1"
            >
              {reading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BookOpen className="w-3.5 h-3.5" />}
              {locale === 'ar' ? 'اقرأ هنا' : locale === 'en' ? 'Read here' : '站内读'}
            </button>
          ) : (
            <a
              href={record.officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-[rgba(70,76,84,.3)] dark:border-[var(--i2-border)] ps-2.5 pe-3 py-1.5 text-[12.5px] text-[var(--i2-text)] flex items-center gap-1 transition-[border-color,transform] duration-150 hover:border-[var(--i2-seal)] active:scale-[0.96]"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {t.viewOfficial}
            </a>
          )}
          {msg && <span className="text-[11.5px] text-[var(--i2-text-secondary)] line-clamp-2">{msg}</span>}
        </div>
      </div>
      {readText !== null && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-6" onClick={() => setReadText(null)}>
          <div className="bg-[var(--i2-surface-elevated)] w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <h3 dir="auto" style={{ fontFamily: ARABIC_FONT, lineHeight: 1.9 }} className="text-[17px] font-semibold">{record.title}</h3>
              <button type="button" onClick={() => setReadText(null)} className="shrink-0 rounded-full border border-[var(--i2-border)] px-3 py-1 text-[12px]">关闭</button>
            </div>
            <p dir="rtl" style={{ fontFamily: ARABIC_FONT, lineHeight: 2.1 }} className="mt-3 whitespace-pre-wrap text-[16px] text-[var(--i2-text)]">{readText}</p>
          </div>
        </div>
      )}
    </article>
  );
}

export function ExternalBookSearch({
  locale,
  onImported,
  sharedQuery,
  onSharedQueryChange,
}: {
  locale: LibraryLocale;
  onImported?: () => void;
  /** Word typed in the library main search box; synced both ways. */
  sharedQuery?: string;
  onSharedQueryChange?: (q: string) => void;
}) {
  const t = EXTERNAL_COPY[locale];
  const [query, setQuery] = useState(sharedQuery ?? '');
  const [results, setResults] = useState<ExternalRecord[]>([]);
  const [facets, setFacets] = useState<SearchFacets | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);
  const [filterLanguage, setFilterLanguage] = useState('all');
  const [filterAuthor, setFilterAuthor] = useState('all');
  const [filterCategory, setFilterCategory] = useState('all');
  // Last value we pushed up to the parent, so our own echo isn't treated as an external change.
  const lastEmittedRef = useRef<string | null>(null);

  const runSearch = async (raw?: string) => {
    const q = (raw ?? query).trim();
    if (!q) return;
    setLoading(true);
    setError('');
    setSearched(true);
    setFilterLanguage('all');
    setFilterAuthor('all');
    setFilterCategory('all');
    try {
      const data = await fetchExternalSearch(q);
      setResults(data.results);
      setFacets(data.facets);
    } catch (err) {
      if (err instanceof ExternalSearchError && err.status === 401) {
        setError(t.loginHint);
      } else {
        setError(err instanceof Error && err.message !== 'failed' ? err.message : t.failed);
      }
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  // Sync from the main search box: adopt the word and search (debounced),
  // so switching to this page never requires re-typing.
  useEffect(() => {
    if (sharedQuery === undefined) return;
    if (sharedQuery === lastEmittedRef.current) return;
    if (sharedQuery === query) return;
    setQuery(sharedQuery);
    if (!sharedQuery.trim()) return;
    const timer = window.setTimeout(() => {
      void runSearch(sharedQuery);
    }, 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedQuery]);

  const handleQueryChange = (value: string) => {
    setQuery(value);
    lastEmittedRef.current = value;
    onSharedQueryChange?.(value);
  };

  const filtered = useMemo(() => {
    return results.filter(r => {
      if (filterLanguage !== 'all' && r.language !== filterLanguage) return false;
      if (filterAuthor !== 'all' && r.author !== filterAuthor) return false;
      if (filterCategory !== 'all') {
        const subjects = r.metadata?.subjects ?? r.metadata?.categories ?? r.metadata?.subject;
        const list = Array.isArray(subjects) ? subjects.map(String) : typeof subjects === 'string' ? [subjects] : [];
        if (!list.includes(filterCategory)) return false;
      }
      return true;
    });
  }, [results, filterLanguage, filterAuthor, filterCategory]);

  const facetSelect = (
    label: string,
    value: string,
    setValue: (v: string) => void,
    entries: FacetEntry[] | undefined,
  ) => {
    if (!entries || entries.length < 2) return null;
    return (
      <label className="flex items-center gap-1.5 text-[12px] text-[var(--i2-text-secondary)]">
        <span>{label}</span>
        <select
          value={value}
          onChange={e => setValue(e.target.value)}
          className="rounded-lg border border-[rgba(70,76,84,.22)] dark:border-[var(--i2-border)] bg-white/70 dark:bg-[var(--i2-surface-elevated)] px-2 py-1.5 text-[12.5px] text-[var(--i2-text)] outline-none max-w-[180px] transition-colors focus:border-[var(--i2-seal)]"
        >
          <option value="all">{t.all}</option>
          {entries.map(entry => (
            <option key={entry.value} value={entry.value}>
              {entry.value} ({entry.count})
            </option>
          ))}
        </select>
      </label>
    );
  };

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-[22px] font-semibold tracking-tight text-[var(--i2-text)]">{t.title}</h2>
        <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--i2-text-secondary)]">{t.subtitle}</p>
      </div>

      <form
        className="sticky top-2 z-20 flex gap-2 rounded-3xl bg-[var(--i2-surface-elevated)]/85 backdrop-blur-xl p-1.5 -m-1.5 shadow-[0_10px_30px_-14px_rgba(38,41,46,.28)]"
        onSubmit={e => {
          e.preventDefault();
          void runSearch();
        }}
      >
        <div className="relative flex-1">
          <Search className="absolute start-3.5 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-[var(--i2-seal)]" />
          <input
            type="search"
            dir="auto"
            value={query}
            onChange={e => handleQueryChange(e.target.value)}
            placeholder={t.placeholder}
            style={isArabicText(query) ? { fontFamily: ARABIC_FONT } : undefined}
            className="w-full min-h-[50px] rounded-2xl border-2 border-[rgba(70,76,84,.35)] dark:border-[var(--i2-border)] bg-white dark:bg-[var(--i2-surface-elevated)] ps-11 pe-3.5 py-3 text-[16px] text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] dark:placeholder:text-[var(--i2-text-tertiary)] outline-none shadow-[0_1px_2px_rgba(38,41,46,.06),0_8px_24px_-12px_rgba(38,41,46,.18)] transition-[border-color,box-shadow] duration-150 focus:border-[var(--i2-seal)] focus:shadow-[0_0_0_3px_rgba(184,56,31,.16),0_8px_24px_-12px_rgba(38,41,46,.18)]"
          />
        </div>
        <button
          type="submit"
          disabled={loading || !query.trim()}
          className="shrink-0 rounded-2xl bg-[var(--i2-seal)] text-white ps-3.5 pe-4 py-3 text-[13.5px] font-medium disabled:opacity-50 flex items-center gap-1.5 shadow-[0_1px_2px_rgba(184,56,31,.25),0_8px_20px_-8px_rgba(184,56,31,.45)] transition-transform duration-150 active:scale-[0.96]"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          {t.search}
        </button>
      </form>

      {loading && (
        <p className="flex items-center gap-2 text-[13px] text-[var(--i2-text-secondary)]">
          {/* Interactions 36 · 19 Orbit：多源并行搜索轨道点 */}
          <OrbitDots className="text-[var(--i2-seal)]" />
          {t.searching}
        </p>
      )}
      {error && <p className="text-[13px] text-[var(--i2-seal)]">{error}</p>}

      {facets && results.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="text-[12.5px] font-medium text-[var(--i2-text-secondary)]">{t.resultsCount(filtered.length)}</span>
          {facetSelect(t.language, filterLanguage, setFilterLanguage, facets.languages)}
          {facetSelect(t.author, filterAuthor, setFilterAuthor, facets.authors)}
          {facetSelect(t.category, filterCategory, setFilterCategory, facets.categories)}
        </div>
      )}

      {searched && !loading && !error && filtered.length === 0 && (
        <p className="text-[13.5px] text-[var(--i2-text-secondary)] py-6 text-center">{t.noResults}</p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {filtered.map(record => (
          <ExternalRecordCard
            key={`${record.source}-${record.id}`}
            record={record}
            locale={locale}
            onImported={onImported}
          />
        ))}
      </div>
    </section>
  );
}
