import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Camera, Download, Loader2, Search } from 'lucide-react';
import type { LibraryLocale } from './one/libraryTypes.ts';
import { OrbitDots } from '../ui/interactions.tsx';
import { BookCover } from './one/BookCover.tsx';

export type LibraryFormatFilter = 'all' | 'readable' | 'epub' | 'pdf' | 'text';

export interface ExternalLibraryEdition {
  id: string;
  externalId: string;
  source: string;
  sourceName: string;
  format: 'epub' | 'pdf' | 'text' | 'web' | 'metadata';
  url: string;
  pdfUrl?: string;
  epubUrl?: string;
  textUrl?: string;
  canImport: boolean;
  rights: string;
  rightsNote: string;
  year?: string;
  language?: string;
  identifier?: string;
  pageTitle?: string;
  doi?: string;
}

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
  providerFullTextUrl?: string;
  primaryFormat?: 'epub' | 'pdf' | 'text' | 'web' | 'metadata';
  editions?: ExternalLibraryEdition[];
  rights: string;
  rightsNote: string;
  canImport: boolean;
  inSiteReadable?: boolean;
  pageCount?: number;
  isCompleteBook?: boolean;
  format?: string;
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
    title: '全网合法开放馆藏',
    subtitle: '聚合法开放书源（Standard Ebooks · Gutenberg · Open Library · DOAB · OAPEN · Internet Archive · Wikisource · Gallica 等），搜到即可站内直读。',
    placeholder: '输入书名、作者、ISBN 或阿拉伯语书名…',
    search: '搜索',
    searching: '正在全网并行检索并匹配可直读版本…',
    all: '全部',
    language: '语言',
    author: '作者',
    category: '分类',
    resultsCount: (n: number) => `共 ${n} 本`,
    importBtn: '导入书架',
    importing: '导入中…',
    imported: '已导入书架',
    viewOfficial: '站内直读',
    noResults: '没有搜到匹配结果，可尝试更换关键词或筛选条件',
    loginHint: '登录后即可导入并站内精读开放馆藏',
    failed: '搜索失败，请稍后重试',
    scanPage: '拍照识页',
    formats: {
      all: '全部格式',
      readable: '仅可直读',
      epub: 'EPUB',
      pdf: 'PDF',
      text: 'TXT / 网页',
    } as Record<LibraryFormatFilter, string>,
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
    pdfBadge: 'PDF',
    epubBadge: 'EPUB',
    textBadge: '全文',
  },
  en: {
    title: 'Global Open Library Federation',
    subtitle: 'Search across legal open-access repositories and open directly in the ONE reader.',
    placeholder: 'Title, author, ISBN, or Arabic keywords…',
    search: 'Search',
    searching: 'Searching open catalogs and matching readable editions…',
    all: 'All',
    language: 'Language',
    author: 'Author',
    category: 'Category',
    resultsCount: (n: number) => `${n} results`,
    importBtn: 'Import',
    importing: 'Importing…',
    imported: 'Added to shelf',
    viewOfficial: 'Read here',
    noResults: 'No matching books — try other keywords or format filters',
    loginHint: 'Sign in to import and read full editions in-app',
    failed: 'Search failed — try again later',
    scanPage: 'Scan page',
    formats: {
      all: 'All formats',
      readable: 'Direct read',
      epub: 'EPUB',
      pdf: 'PDF',
      text: 'TXT / Web',
    } as Record<LibraryFormatFilter, string>,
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
    pdfBadge: 'PDF',
    epubBadge: 'EPUB',
    textBadge: 'Full text',
  },
  ar: {
    title: 'الفهارس المفتوحة العالمية',
    subtitle: 'ابحث في المستودعات القانونية المفتوحة واقرأ مباشرة داخل قارئ ONE.',
    placeholder: 'العنوان أو المؤلف أو كلمات مفتاحية…',
    search: 'بحث',
    searching: 'جارٍ البحث ومطابقة النسخ القابلة للقراءة…',
    all: 'الكل',
    language: 'اللغة',
    author: 'المؤلف',
    category: 'التصنيف',
    resultsCount: (n: number) => `${n} نتيجة`,
    importBtn: 'استيراد',
    importing: 'جارٍ الاستيراد…',
    imported: 'تمت الإضافة للرف',
    viewOfficial: 'اقرأ هنا',
    noResults: 'لا نتائج مطابقة — جرّب كلمات أو تصفية أخرى',
    loginHint: 'سجّل الدخول لاستيراد الكتاب وقراءته مباشرة',
    failed: 'فشل البحث — حاول لاحقاً',
    scanPage: 'مسح صفحة',
    formats: {
      all: 'كل الصيغ',
      readable: 'قراءة مباشرة',
      epub: 'EPUB',
      pdf: 'PDF',
      text: 'نص / ويب',
    } as Record<LibraryFormatFilter, string>,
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
    pdfBadge: 'PDF',
    epubBadge: 'EPUB',
    textBadge: 'نص كامل',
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

export function resolvePrimaryFormatLabel(record: ExternalRecord): string {
  if (record.primaryFormat === 'epub' || record.epubUrl) return 'EPUB';
  if (record.primaryFormat === 'pdf' || record.pdfUrl) return 'PDF';
  if (record.primaryFormat === 'text' || record.textUrl) return 'TXT';
  if (record.primaryFormat === 'web' || record.providerFullTextUrl) return 'WEB';
  return 'CAT';
}

export function matchesFormatFilter(record: ExternalRecord, filter: LibraryFormatFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'readable') {
    return Boolean(record.canImport || record.epubUrl || record.pdfUrl || record.textUrl || record.providerFullTextUrl || record.inSiteReadable);
  }
  if (filter === 'epub') {
    return Boolean(record.epubUrl || record.primaryFormat === 'epub' || record.editions?.some((e) => e.format === 'epub' || e.epubUrl));
  }
  if (filter === 'pdf') {
    return Boolean(record.pdfUrl || record.primaryFormat === 'pdf' || record.editions?.some((e) => e.format === 'pdf' || e.pdfUrl));
  }
  if (filter === 'text') {
    return Boolean(record.textUrl || record.primaryFormat === 'text' || record.editions?.some((e) => e.format === 'text' || e.textUrl));
  }
  return true;
}

/**
 * Search all external open catalogs via the server fan-out endpoint.
 * Throws ExternalSearchError. Pass an AbortSignal to cancel superseded requests.
 */
export async function fetchExternalSearch(
  q: string,
  signal?: AbortSignal,
  format: LibraryFormatFilter = 'all',
): Promise<{ results: ExternalRecord[]; facets: SearchFacets | null }> {
  const params = new URLSearchParams({ q, limit: '10' });
  if (format !== 'all') params.set('format', format);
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
  const filteredOwn = own.filter((r) => matchesFormatFilter(r, format));
  const seen = new Set(filteredOwn.map(r => `${r.source}:${r.externalId}`));
  return {
    results: [...filteredOwn, ...external.filter(r => !seen.has(`${r.source}:${r.externalId}`))],
    facets: data.facets || null,
  };
}

/**
 * Import one external record into the user's shelf.
 * Sends the full connector identity required by /api/library/ingest.
 */
export async function importExternalRecord(
  record: ExternalRecord,
): Promise<{ ok: boolean; status?: number; error?: string; fallbackEmbedUrl?: string; officialUrl?: string; book?: any }> {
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
      textUrl: record.textUrl,
      epubUrl: record.epubUrl,
      title: record.title,
      author: record.author,
      coverImage: record.coverImage,
      description: record.description,
      language: record.language,
    }),
  });
  const data = await res.json().catch(() => null);
  if (res.ok && data?.success) {
    return { ok: true, status: res.status, book: data.book };
  }
  return {
    ok: false,
    status: res.status,
    error: data?.error || undefined,
    fallbackEmbedUrl: data?.fallbackEmbedUrl || undefined,
    officialUrl: data?.officialUrl || record.officialUrl || undefined,
  };
}

export function buildRecordForEdition(base: ExternalRecord, edition?: ExternalLibraryEdition): ExternalRecord {
  if (!edition) return base;
  return {
    ...base,
    id: edition.id,
    externalId: edition.externalId,
    source: edition.source,
    sourceName: edition.sourceName,
    sourceUrl: edition.url || base.sourceUrl,
    officialUrl: edition.url || base.officialUrl,
    pdfUrl: edition.pdfUrl ?? base.pdfUrl,
    epubUrl: edition.epubUrl ?? base.epubUrl,
    textUrl: edition.textUrl ?? base.textUrl,
    primaryFormat: edition.format,
    canImport: edition.canImport,
    rights: edition.rights || base.rights,
    rightsNote: edition.rightsNote || base.rightsNote,
    year: edition.year || base.year,
    language: edition.language || base.language,
    identifier: edition.identifier ?? base.identifier,
    pageTitle: edition.pageTitle ?? base.pageTitle,
    doi: edition.doi ?? base.doi,
  };
}

/**
 * One external-catalog result card with edition switcher + 1-tap direct read.
 */
export function ExternalRecordCard({
  record,
  locale,
  onImported,
  onOpenRecord,
}: {
  record: ExternalRecord;
  locale: LibraryLocale;
  onImported?: () => void;
  onOpenRecord?: (record: ExternalRecord) => Promise<void>;
}) {
  const t = EXTERNAL_COPY[locale];
  const editions = useMemo(() => (record.editions && record.editions.length > 0 ? record.editions : null), [record.editions]);
  const [selectedEditionIdx, setSelectedEditionIdx] = useState(0);
  const activeEdition = editions?.[selectedEditionIdx];
  const activeRecord = useMemo(() => buildRecordForEdition(record, activeEdition), [record, activeEdition]);

  const [importing, setImporting] = useState(false);
  const [msg, setMsg] = useState('');
  const [reading, setReading] = useState(false);

  const handleInSiteRead = async () => {
    if (!onOpenRecord) return;
    setReading(true);
    setMsg('');
    try {
      await onOpenRecord(activeRecord);
    } catch (err) {
      setMsg(err instanceof Error && err.message ? err.message : t.failed);
    } finally {
      setReading(false);
    }
  };

  const handleImport = async () => {
    setImporting(true);
    setMsg('');
    try {
      const result = await importExternalRecord(activeRecord);
      if (result.ok) {
        setMsg(t.imported);
        onImported?.();
      } else if (result.status === 401) {
        setMsg(t.loginHint);
      } else if (result.fallbackEmbedUrl) {
        setMsg(result.error || '该档案仅支持在线扫描阅览，请点「站内直读」。');
      } else {
        setMsg(result.error || t.failed);
      }
    } catch {
      setMsg(t.failed);
    } finally {
      setImporting(false);
    }
  };

  const arabic = isArabicText(activeRecord.title) || activeRecord.language === 'ar';
  const formatLabel = resolvePrimaryFormatLabel(activeRecord);
  const rightsLabel = t.rights[activeRecord.rights] || activeRecord.rights;

  const metaParts = [
    activeRecord.language ? activeRecord.language.toUpperCase() : null,
    formatLabel,
    activeRecord.year || null,
    rightsLabel,
  ].filter(Boolean) as string[];

  return (
    <article className="rounded-2xl border border-[var(--i2-card-border)] dark:border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] p-3.5 flex gap-3.5 shadow-[0_1px_2px_rgba(38,41,46,.04)] transition-colors hover:border-[var(--i2-border-strong)]">
      {activeRecord.coverImage ? (
        <img
          src={activeRecord.coverImage}
          alt=""
          loading="lazy"
          className="w-16 h-24 object-cover rounded-lg shrink-0 bg-[var(--i2-bg-secondary)] outline outline-black/10 dark:outline-white/10 -outline-offset-1"
        />
      ) : (
        <BookCover title={activeRecord.title} author={activeRecord.author} language={activeRecord.language} size="sm" className="!w-16 !h-24 !rounded-lg shrink-0" />
      )}
      <div className="min-w-0 flex-1 flex flex-col">
        <h3
          dir="auto"
          style={arabic ? { fontFamily: ARABIC_FONT, lineHeight: 1.8 } : undefined}
          className="text-[14.5px] font-semibold text-[var(--i2-text)] line-clamp-2"
        >
          {activeRecord.title}
        </h3>
        <p dir="auto" style={arabic ? { fontFamily: ARABIC_FONT } : undefined} className="text-[12.5px] text-[var(--i2-text-secondary)] truncate mt-0.5">
          {activeRecord.author}
        </p>

        {/* Clean typographical metadata line (zero pill clutter) */}
        <p className="mt-1 text-[11.5px] text-[var(--i2-text-tertiary)] truncate tabular-nums" title={activeRecord.rightsNote}>
          {metaParts.join(' · ')}
        </p>

        {/* Multi-edition switcher when cross-source merge found >1 edition */}
        {editions && editions.length > 1 && (
          <div className="mt-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {editions.slice(0, 4).map((ed, idx) => {
              const selected = idx === selectedEditionIdx;
              const edFormat = ed.epubUrl || ed.format === 'epub' ? 'EPUB' : ed.pdfUrl || ed.format === 'pdf' ? 'PDF' : ed.textUrl || ed.format === 'text' ? 'TXT' : 'WEB';
              return (
                <button
                  key={`${ed.source}-${ed.id}-${idx}`}
                  type="button"
                  onClick={() => {
                    setSelectedEditionIdx(idx);
                    setMsg('');
                  }}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 border transition-colors ${
                    selected
                      ? 'border-[var(--i2-seal)] bg-[var(--i2-seal)]/10 text-[var(--i2-seal)]'
                      : 'border-[var(--i2-border)] text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)]'
                  }`}
                >
                  {edFormat} · {ed.sourceName.replace(/^Project\s+/i, '')}
                </button>
              );
            })}
          </div>
        )}

        {activeRecord.description && (
          <p dir="auto" className="mt-1.5 text-[12px] leading-relaxed text-[var(--i2-text-tertiary)] dark:text-[var(--i2-text-secondary)] line-clamp-2">
            {activeRecord.description}
          </p>
        )}

        <div className="mt-auto pt-2.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={reading || !onOpenRecord}
            onClick={() => void handleInSiteRead()}
            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[var(--i2-seal)] text-white text-[12.5px] font-medium disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-[0.97] transition-transform"
          >
            {reading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BookOpen className="w-3.5 h-3.5" />}
            <span>{t.viewOfficial}</span>
          </button>
          {activeRecord.canImport && (
            <button
              type="button"
              disabled={importing}
              onClick={() => void handleImport()}
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-[var(--i2-border-strong)] text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] text-[12.5px] font-medium disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-[0.97] transition-transform"
            >
              {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>{importing ? t.importing : t.importBtn}</span>
            </button>
          )}
          {msg && <span className="text-[11.5px] text-[var(--i2-text-secondary)] line-clamp-2">{msg}</span>}
        </div>
      </div>
    </article>
  );
}

export function ExternalBookSearch({
  locale,
  onImported,
  onOpenRecord,
  onOpenPageScan,
  sharedQuery,
  onSharedQueryChange,
}: {
  locale: LibraryLocale;
  onImported?: () => void;
  onOpenRecord?: (record: ExternalRecord) => Promise<void>;
  onOpenPageScan?: () => void;
  /** Word typed in the library main search box; synced both ways. */
  sharedQuery?: string;
  onSharedQueryChange?: (q: string) => void;
}) {
  const t = EXTERNAL_COPY[locale];
  const [query, setQuery] = useState(sharedQuery ?? '');
  const [formatFilter, setFormatFilter] = useState<LibraryFormatFilter>('all');
  const [results, setResults] = useState<ExternalRecord[]>([]);
  const [facets, setFacets] = useState<SearchFacets | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);
  const [filterLanguage, setFilterLanguage] = useState('all');
  const [filterAuthor, setFilterAuthor] = useState('all');
  const [filterCategory, setFilterCategory] = useState('all');
  const lastEmittedRef = useRef<string | null>(null);

  const runSearch = async (raw?: string, fmt?: LibraryFormatFilter) => {
    const q = (raw ?? query).trim();
    if (!q) return;
    const activeFmt = fmt ?? formatFilter;
    setLoading(true);
    setError('');
    setSearched(true);
    setFilterLanguage('all');
    setFilterAuthor('all');
    setFilterCategory('all');
    try {
      const data = await fetchExternalSearch(q, undefined, activeFmt);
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

  useEffect(() => {
    if (sharedQuery === undefined) return;
    if (sharedQuery === lastEmittedRef.current) return;
    if (sharedQuery === query) return;
    setQuery(sharedQuery);
    if (!sharedQuery.trim()) return;
    const timer = window.setTimeout(() => {
      void runSearch(sharedQuery, formatFilter);
    }, 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedQuery]);

  const handleQueryChange = (value: string) => {
    setQuery(value);
    lastEmittedRef.current = value;
    onSharedQueryChange?.(value);
  };

  const handleFormatChange = (nextFmt: LibraryFormatFilter) => {
    setFormatFilter(nextFmt);
    if (query.trim()) {
      void runSearch(query, nextFmt);
    }
  };

  const filtered = useMemo(() => {
    return results.filter(r => {
      if (!matchesFormatFilter(r, formatFilter)) return false;
      if (filterLanguage !== 'all' && r.language !== filterLanguage) return false;
      if (filterAuthor !== 'all' && r.author !== filterAuthor) return false;
      if (filterCategory !== 'all') {
        const subjects = r.metadata?.subjects ?? r.metadata?.categories ?? r.metadata?.subject;
        const list = Array.isArray(subjects) ? subjects.map(String) : typeof subjects === 'string' ? [subjects] : [];
        if (!list.includes(filterCategory)) return false;
      }
      return true;
    });
  }, [results, formatFilter, filterLanguage, filterAuthor, filterCategory]);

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
          className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-2.5 py-1.5 text-[12.5px] text-[var(--i2-text)] outline-none max-w-[180px] transition-colors focus:border-[var(--i2-seal)]"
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

  const FORMAT_KEYS: LibraryFormatFilter[] = ['all', 'readable', 'epub', 'pdf', 'text'];

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[22px] font-semibold tracking-tight text-[var(--i2-text)]">{t.title}</h2>
          <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--i2-text-secondary)]">{t.subtitle}</p>
        </div>
        {onOpenPageScan && (
          <button
            type="button"
            onClick={onOpenPageScan}
            className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[var(--i2-border-strong)] bg-[var(--i2-surface-elevated)] text-[13px] font-medium text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] inline-flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <Camera className="w-4 h-4 text-[var(--i2-seal)]" />
            <span>{t.scanPage}</span>
          </button>
        )}
      </div>

      {sharedQuery === undefined && (
        <form
          className="flex gap-2"
          onSubmit={e => {
            e.preventDefault();
            void runSearch();
          }}
        >
          <div className="relative flex-1">
            <Search className="absolute start-3.5 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-[var(--i2-seal)] pointer-events-none" />
            <input
              type="search"
              dir="auto"
              value={query}
              onChange={e => handleQueryChange(e.target.value)}
              placeholder={t.placeholder}
              style={isArabicText(query) ? { fontFamily: ARABIC_FONT } : undefined}
              className="w-full min-h-[48px] rounded-2xl border border-[var(--i2-border-strong)] bg-[var(--i2-surface-elevated)] ps-11 pe-3.5 py-2.5 text-[16px] text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] outline-none transition-colors focus:border-[var(--i2-seal)]"
            />
          </div>
          <button
            type="submit"
            disabled={loading || !query.trim()}
            className="shrink-0 min-h-[48px] rounded-2xl bg-[var(--i2-seal)] text-white px-4 py-2.5 text-[13.5px] font-medium disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap active:scale-[0.97] transition-transform"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            <span>{t.search}</span>
          </button>
        </form>
      )}

      {/* Format Filter Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {FORMAT_KEYS.map((key) => {
          const active = formatFilter === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => handleFormatChange(key)}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg text-[12.5px] font-medium whitespace-nowrap shrink-0 transition-colors border ${
                active
                  ? 'bg-[#1E1D1B] text-white border-[#1E1D1B] dark:bg-[#F2ECE0] dark:text-[#181715] dark:border-[#F2ECE0]'
                  : 'bg-[var(--i2-surface-elevated)] text-[var(--i2-text-secondary)] border-[var(--i2-border)] hover:bg-[var(--i2-fill-secondary)]'
              }`}
            >
              {t.formats[key]}
            </button>
          );
        })}
      </div>

      {loading && (
        <p className="flex items-center gap-2 text-[13px] text-[var(--i2-text-secondary)]">
          <OrbitDots className="text-[var(--i2-seal)]" />
          {t.searching}
        </p>
      )}
      {error && <p className="text-[13px] text-[var(--i2-seal)]">{error}</p>}

      {facets && results.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="text-[12.5px] font-medium text-[var(--i2-text-secondary)] tabular-nums">{t.resultsCount(filtered.length)}</span>
          {facetSelect(t.language, filterLanguage, setFilterLanguage, facets.languages)}
          {facetSelect(t.author, filterAuthor, setFilterAuthor, facets.authors)}
          {facetSelect(t.category, filterCategory, setFilterCategory, facets.categories)}
        </div>
      )}

      {searched && !loading && !error && filtered.length === 0 && (
        <p className="text-[13.5px] text-[var(--i2-text-secondary)] py-6 text-center">{t.noResults}</p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
        {filtered.map(record => (
          <ExternalRecordCard
            key={`${record.source}-${record.id}`}
            record={record}
            locale={locale}
            onImported={onImported}
            onOpenRecord={onOpenRecord}
          />
        ))}
      </div>
    </section>
  );
}
