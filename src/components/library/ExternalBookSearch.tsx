import React, { useMemo, useState } from 'react';
import { BookOpen, Download, ExternalLink, Globe, Loader2, Search } from 'lucide-react';
import type { LibraryLocale } from './one/libraryTypes.ts';

interface ExternalRecord {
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

interface FacetEntry {
  value: string;
  count: number;
}

interface SearchFacets {
  sources: FacetEntry[];
  languages: FacetEntry[];
  authors: FacetEntry[];
  categories: FacetEntry[];
}

interface SourceStatus {
  source: string;
  name: string;
  status: string;
  count: number;
  reason?: string;
}

const SOURCE_OPTIONS: Array<{ id: string; zh: string; en: string; ar: string }> = [
  { id: 'gutenberg', zh: '古登堡公版书', en: 'Project Gutenberg', ar: 'مشروع غوتنبرغ' },
  { id: 'archive', zh: '互联网档案馆', en: 'Internet Archive', ar: 'أرشيف الإنترنت' },
  { id: 'openlibrary', zh: 'Open Library 书目', en: 'Open Library', ar: 'المكتبة المفتوحة' },
  { id: 'wikisource', zh: '维基文库', en: 'Wikisource', ar: 'ويكي مصدر' },
  { id: 'ar_wikisource', zh: '阿拉伯语维基文库', en: 'Arabic Wikisource', ar: 'ويكي مصدر العربية' },
  { id: 'shamela', zh: 'الشاملة Shamela', en: 'Shamela', ar: 'المكتبة الشاملة' },
  { id: 'googlebooks', zh: 'Google Books', en: 'Google Books', ar: 'كتب غوغل' },
  { id: 'europeana', zh: 'Europeana', en: 'Europeana', ar: 'يوروبيانا' },
  { id: 'openalex', zh: 'OpenAlex 学术', en: 'OpenAlex', ar: 'OpenAlex' },
  { id: 'crossref', zh: 'Crossref 学术', en: 'Crossref', ar: 'Crossref' },
  { id: 'arxiv', zh: 'arXiv 论文', en: 'arXiv', ar: 'arXiv' },
  { id: 'europepmc', zh: 'Europe PMC', en: 'Europe PMC', ar: 'Europe PMC' },
  { id: 'pmc', zh: 'PMC 医学', en: 'PMC', ar: 'PMC' },
  { id: 'pubmed', zh: 'PubMed', en: 'PubMed', ar: 'PubMed' },
  { id: 'loc', zh: '美国国会图书馆', en: 'Library of Congress', ar: 'مكتبة الكونغرس' },
  { id: 'doaj', zh: 'DOAJ 开放期刊', en: 'DOAJ', ar: 'DOAJ' },
  { id: 'semanticscholar', zh: 'Semantic Scholar', en: 'Semantic Scholar', ar: 'Semantic Scholar' },
  { id: 'core', zh: 'CORE 开放论文', en: 'CORE', ar: 'CORE' },
  { id: 'hindawi', zh: 'مؤسسة هنداوي Hindawi', en: 'Hindawi Foundation', ar: 'مؤسسة هنداوي' },
];

const COPY = {
  zh: {
    title: '外部书源',
    subtitle: '搜正规开放馆藏：公版与开放许可的书可直接导入书库，受版权保护的书只显示书目并链回原站。',
    placeholder: '输入书名、作者或关键词，可用阿拉伯语搜',
    search: '搜索',
    searching: '正在多源并行搜索…',
    sources: '书源',
    all: '全部',
    language: '语言',
    author: '作者',
    category: '分类',
    source: '来源',
    importBtn: '导入书库',
    importing: '导入中…',
    imported: '已导入，去书架看',
    viewOfficial: '在原站查看',
    noResults: '没有搜到，换个关键词试试',
    loginHint: '请先登录后再搜索外部书源',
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
    timedOut: '超时未返回',
    disabled: '未启用',
    error: '出错',
    pdfBadge: 'PDF 站内下载',
    noorTitle: 'Noor Library（مكتبة نور）',
    noorDesc: '该站没有公开接口，这里只给出站外入口；旧书与作者同意免费的书可在原站免费读，受版权书原站只给封面与简介。',
    noorBtn: '去 Noor 看看',
  },
  en: {
    title: 'External Sources',
    subtitle: 'Search lawful open catalogs: public-domain and open-license books import directly; copyrighted books show metadata with a link to the official site.',
    placeholder: 'Title, author or keywords — Arabic works too',
    search: 'Search',
    searching: 'Searching all sources in parallel…',
    sources: 'Sources',
    all: 'All',
    language: 'Language',
    author: 'Author',
    category: 'Category',
    source: 'Source',
    importBtn: 'Import',
    importing: 'Importing…',
    imported: 'Imported — find it on your shelf',
    viewOfficial: 'View at source',
    noResults: 'No results — try other keywords',
    loginHint: 'Please sign in to search external sources',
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
    timedOut: 'Timed out',
    disabled: 'Disabled',
    error: 'Error',
    pdfBadge: 'PDF in-app',
    noorTitle: 'Noor Library',
    noorDesc: 'No public API is available, so this is an external link only. Old books and author-approved free books can be read there; copyrighted books show cover and summary only.',
    noorBtn: 'Visit Noor',
  },
  ar: {
    title: 'مصادر خارجية',
    subtitle: 'ابحث في الفهارس المفتوحة المشروعة: الكتب في الملكية العامة أو برخص مفتوحة تُستورد مباشرة، والمحمية بحقوق النشر تظهر بياناتها فقط مع رابط للموقع الرسمي.',
    placeholder: 'العنوان أو المؤلف أو كلمات مفتاحية',
    search: 'بحث',
    searching: 'جارٍ البحث في كل المصادر…',
    sources: 'المصادر',
    all: 'الكل',
    language: 'اللغة',
    author: 'المؤلف',
    category: 'التصنيف',
    source: 'المصدر',
    importBtn: 'استيراد',
    importing: 'جارٍ الاستيراد…',
    imported: 'تم الاستيراد',
    viewOfficial: 'عرض في المصدر',
    noResults: 'لا نتائج — جرّب كلمات أخرى',
    loginHint: 'سجّل الدخول أولاً للبحث في المصادر الخارجية',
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
    timedOut: 'انتهت المهلة',
    disabled: 'معطّل',
    error: 'خطأ',
    pdfBadge: 'PDF داخل التطبيق',
    noorTitle: 'مكتبة نور',
    noorDesc: 'لا توجد واجهة برمجية عامة، لذا هذا رابط خارجي فقط. الكتب القديمة والتي وافق مؤلفوها على مجانيتها تُقرأ هناك، والمحمية تظهر بصورتها وملخصها فقط.',
    noorBtn: 'زيارة نور',
  },
} as const;

const ARABIC_FONT = "'Amiri','Noto Naskh Arabic',serif";

// Shamela's 40 homepage categories (verified against shamela.ws, 2026-11-30).
const SHAMELA_CATEGORIES = [
  'العقيدة', 'الفرق والردود', 'التفسير', 'علوم القرآن وأصول التفسير', 'التجويد والقراءات',
  'كتب السنة', 'شروح الحديث', 'التخريج والأطراف', 'العلل والسؤلات الحديثية', 'علوم الحديث',
  'أصول الفقه', 'علوم الفقه والقواعد الفقهية', 'المنطق', 'الفقه الحنفي', 'الفقه المالكي',
  'الفقه الشافعي', 'الفقه الحنبلي', 'الفقه العام', 'مسائل فقهية', 'السياسة الشرعية والقضاء',
  'الفرائض والوصايا', 'الفتاوى', 'الرقائق والآداب والأذكار', 'السيرة النبوية', 'التاريخ',
  'التراجم والطبقات', 'الأنساب', 'البلدان والرحلات', 'كتب اللغة', 'الغريب والمعاجم',
  'النحو والصرف', 'الأدب', 'العروض والقوافي', 'الشعر ودواوينه', 'البلاغة',
  'الجوامع', 'فهارس الكتب والأدلة', 'الطب', 'كتب عامة', 'علوم أخرى',
];

function isArabicText(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}

export function ExternalBookSearch({
  locale,
  onImported,
}: {
  locale: LibraryLocale;
  onImported?: () => void;
}) {
  const t = COPY[locale];
  const [query, setQuery] = useState('');
  const [selectedSources, setSelectedSources] = useState<string[]>(SOURCE_OPTIONS.map(s => s.id));
  const [results, setResults] = useState<ExternalRecord[]>([]);
  const [facets, setFacets] = useState<SearchFacets | null>(null);
  const [statuses, setStatuses] = useState<SourceStatus[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);
  const [filterLanguage, setFilterLanguage] = useState('all');
  const [filterSource, setFilterSource] = useState('all');
  const [filterAuthor, setFilterAuthor] = useState('all');
  const [filterCategory, setFilterCategory] = useState('all');
  const [importingId, setImportingId] = useState<string | null>(null);
  const [importMsg, setImportMsg] = useState<Record<string, string>>({});

  const toggleSource = (id: string) => {
    setSelectedSources(prev => (prev.includes(id) ? prev.filter(s => s !== id) : [...prev, id]));
  };

  const runSearch = async (rawQuery?: string, sourcesOverride?: string[]) => {
    const q = (rawQuery ?? query).trim();
    if (!q) return;
    const sources = sourcesOverride ?? selectedSources;
    setLoading(true);
    setError('');
    setSearched(true);
    setFilterLanguage('all');
    setFilterSource('all');
    setFilterAuthor('all');
    setFilterCategory('all');
    try {
      const params = new URLSearchParams({ q, limit: '10' });
      if (sources.length && sources.length < SOURCE_OPTIONS.length) params.set('sources', sources.join(','));
      const res = await fetch(`/api/library/search?${params.toString()}`, { credentials: 'include' });
      if (res.status === 401) {
        setError(t.loginHint);
        setResults([]);
        return;
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(data?.error || t.failed);
        setResults([]);
        return;
      }
      setResults(Array.isArray(data.results) ? data.results : []);
      setFacets(data.facets || null);
      setStatuses(Array.isArray(data.sources) ? data.sources : []);
    } catch {
      setError(t.failed);
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  const importBook = async (record: ExternalRecord) => {
    setImportingId(record.id);
    try {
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
        setImportMsg(prev => ({ ...prev, [record.id]: t.imported }));
        onImported?.();
      } else if (data?.fallbackEmbedUrl) {
        window.open(data.fallbackEmbedUrl, '_blank', 'noopener,noreferrer');
        setImportMsg(prev => ({ ...prev, [record.id]: data.error || t.failed }));
      } else {
        setImportMsg(prev => ({ ...prev, [record.id]: data?.error || t.failed }));
      }
    } catch {
      setImportMsg(prev => ({ ...prev, [record.id]: t.failed }));
    } finally {
      setImportingId(null);
    }
  };

  const filtered = useMemo(() => {
    return results.filter(r => {
      if (filterLanguage !== 'all' && r.language !== filterLanguage) return false;
      if (filterSource !== 'all' && (r.sourceName || r.source) !== filterSource) return false;
      if (filterAuthor !== 'all' && r.author !== filterAuthor) return false;
      if (filterCategory !== 'all') {
        const subjects = r.metadata?.subjects ?? r.metadata?.categories ?? r.metadata?.subject;
        const list = Array.isArray(subjects) ? subjects.map(String) : typeof subjects === 'string' ? [subjects] : [];
        if (!list.includes(filterCategory)) return false;
      }
      return true;
    });
  }, [results, filterLanguage, filterSource, filterAuthor, filterCategory]);

  const facetSelect = (
    label: string,
    value: string,
    setValue: (v: string) => void,
    entries: FacetEntry[] | undefined,
  ) => {
    if (!entries || entries.length < 2) return null;
    return (
      <label className="flex items-center gap-1.5 text-[12px] text-[#4F555E] dark:text-[#A49E95]">
        <span>{label}</span>
        <select
          value={value}
          onChange={e => setValue(e.target.value)}
          className="rounded-lg border border-[rgba(70,76,84,.22)] dark:border-[#2E2C27] bg-white/70 dark:bg-[#1B1A17] px-2 py-1.5 text-[12.5px] text-[#26292E] dark:text-[#F0ECE5] outline-none max-w-[180px]"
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
        <h2 className="text-[22px] font-semibold tracking-tight text-[#26292E] dark:text-[#F0ECE5]">{t.title}</h2>
        <p className="mt-1 text-[13.5px] leading-relaxed text-[#4F555E] dark:text-[#9A958C]">{t.subtitle}</p>
      </div>

      <form
        className="flex gap-2"
        onSubmit={e => {
          e.preventDefault();
          void runSearch();
        }}
      >
        <div className="relative flex-1">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#565C64] dark:text-[#9A958C]" />
          <input
            type="search"
            dir="auto"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t.placeholder}
            style={isArabicText(query) ? { fontFamily: ARABIC_FONT } : undefined}
            className="w-full rounded-xl border border-[rgba(70,76,84,.22)] dark:border-[#2E2C27] bg-white/70 dark:bg-[#1B1A17] ps-9 pe-3 py-2.5 text-[14px] text-[#26292E] dark:text-[#F0ECE5] outline-none focus:border-[#B8381F]"
          />
        </div>
        <button
          type="submit"
          disabled={loading || !query.trim()}
          className="shrink-0 rounded-xl bg-[#B8381F] text-white px-4 py-2.5 text-[13.5px] font-medium disabled:opacity-50 flex items-center gap-1.5"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          {t.search}
        </button>
      </form>

      <div>
        <div className="text-[12px] font-medium text-[#4F555E] dark:text-[#A49E95] mb-1.5">{t.sources}</div>
        <div className="flex flex-wrap gap-1.5">
          {SOURCE_OPTIONS.map(opt => {
            const active = selectedSources.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => toggleSource(opt.id)}
                style={opt.id === 'shamela' || opt.id === 'ar_wikisource' || opt.id === 'hindawi' ? { fontFamily: ARABIC_FONT } : undefined}
                className={`rounded-full px-2.5 py-1 text-[12px] border transition-colors ${
                  active
                    ? 'bg-[#B8381F] border-[#B8381F] text-white'
                    : 'bg-white/60 dark:bg-[#1B1A17] border-[rgba(70,76,84,.22)] dark:border-[#2E2C27] text-[#4F555E] dark:text-[#A49E95]'
                }`}
              >
                {opt[locale]}
              </button>
            );
          })}
        </div>
      </div>

      {selectedSources.includes('shamela') && (
        <div>
          <div className="text-[12px] font-medium text-[#4F555E] dark:text-[#A49E95] mb-1.5">
            {locale === 'zh' ? 'Shamela 分类（点一个按分类搜）' : locale === 'ar' ? 'تصنيفات الشاملة' : 'Shamela categories'}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SHAMELA_CATEGORIES.map(cat => (
              <button
                key={cat}
                type="button"
                style={{ fontFamily: ARABIC_FONT }}
                onClick={() => {
                  setQuery(cat);
                  void runSearch(cat, ['shamela']);
                }}
                className="rounded-full px-2.5 py-1 text-[12.5px] border bg-white/60 dark:bg-[#1B1A17] border-[rgba(70,76,84,.22)] dark:border-[#2E2C27] text-[#26292E] dark:text-[#F0ECE5] hover:border-[#B8381F]"
              >
                {cat}
              </button>
            ))}
          </div>
        </div>
      )}

      {loading && <p className="text-[13px] text-[#4F555E] dark:text-[#9A958C]">{t.searching}</p>}
      {error && <p className="text-[13px] text-[#B8381F]">{error}</p>}

      {statuses.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {statuses.map(s => (
            <span
              key={s.source}
              className={`rounded-full px-2 py-0.5 text-[11px] border ${
                s.status === 'ok'
                  ? 'border-[rgba(70,76,84,.22)] text-[#4F555E] dark:text-[#A49E95]'
                  : 'border-[#B8381F]/40 text-[#B8381F]'
              }`}
              title={s.reason || ''}
            >
              {s.name} · {s.status === 'ok' ? s.count : s.status === 'disabled' ? t.disabled : s.status === 'unsupported' ? '—' : t.error}
            </span>
          ))}
        </div>
      )}

      {facets && results.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          {facetSelect(t.source, filterSource, setFilterSource, facets.sources)}
          {facetSelect(t.language, filterLanguage, setFilterLanguage, facets.languages)}
          {facetSelect(t.author, filterAuthor, setFilterAuthor, facets.authors)}
          {facetSelect(t.category, filterCategory, setFilterCategory, facets.categories)}
        </div>
      )}

      {searched && !loading && !error && filtered.length === 0 && (
        <p className="text-[13.5px] text-[#4F555E] dark:text-[#9A958C] py-6 text-center">{t.noResults}</p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {filtered.map(record => {
          const arabic = isArabicText(record.title) || record.language === 'ar';
          const msg = importMsg[record.id];
          return (
            <article
              key={`${record.source}-${record.id}`}
              className="rounded-2xl border border-[rgba(70,76,84,.22)] dark:border-[#2E2C27] bg-white/60 dark:bg-[#1B1A17] p-3 flex gap-3"
            >
              {record.coverImage ? (
                <img src={record.coverImage} alt="" loading="lazy" className="w-16 h-24 object-cover rounded-lg shrink-0 bg-[#E7E9EB]" />
              ) : (
                <div className="w-16 h-24 rounded-lg shrink-0 bg-[#E7E9EB] dark:bg-[#262420] flex items-center justify-center text-[#565C64] dark:text-[#9A958C]">
                  <BookOpen className="w-6 h-6" />
                </div>
              )}
              <div className="min-w-0 flex-1 flex flex-col">
                <h3
                  dir="auto"
                  style={arabic ? { fontFamily: ARABIC_FONT, lineHeight: 1.9 } : undefined}
                  className="text-[14px] font-semibold text-[#26292E] dark:text-[#F0ECE5] line-clamp-2"
                >
                  {record.title}
                </h3>
                <p dir="auto" style={arabic ? { fontFamily: ARABIC_FONT } : undefined} className="text-[12px] text-[#4F555E] dark:text-[#A49E95] truncate">
                  {record.author}
                  {record.year ? ` · ${record.year}` : ''}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  <span className="rounded px-1.5 py-0.5 text-[10.5px] bg-[#E7E9EB] dark:bg-[#262420] text-[#26292E] dark:text-[#F0ECE5]">
                    {record.sourceName}
                  </span>
                  {record.language && (
                    <span className="rounded px-1.5 py-0.5 text-[10.5px] bg-[#E7E9EB] dark:bg-[#262420] text-[#26292E] dark:text-[#F0ECE5]">
                      {record.language}
                    </span>
                  )}
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10.5px] ${
                      record.canImport ? 'bg-[#B8381F] text-white' : 'bg-[#E7E9EB] dark:bg-[#262420] text-[#4F555E] dark:text-[#A49E95]'
                    }`}
                    title={record.rightsNote}
                  >
                    {t.rights[record.rights] || record.rights}
                  </span>
                  {record.pdfUrl && (
                    <span className="rounded px-1.5 py-0.5 text-[10.5px] bg-[#B8381F] text-white">
                      {t.pdfBadge}
                    </span>
                  )}
                </div>
                {record.description && (
                  <p dir="auto" className="mt-1.5 text-[12px] leading-relaxed text-[#565C64] dark:text-[#9A958C] line-clamp-3">
                    {record.description}
                  </p>
                )}
                <div className="mt-auto pt-2 flex items-center gap-2">
                  {record.canImport ? (
                    <button
                      type="button"
                      disabled={importingId === record.id}
                      onClick={() => void importBook(record)}
                      className="rounded-lg bg-[#B8381F] text-white px-3 py-1.5 text-[12.5px] font-medium disabled:opacity-50 flex items-center gap-1"
                    >
                      {importingId === record.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                      {importingId === record.id ? t.importing : t.importBtn}
                    </button>
                  ) : (
                    <a
                      href={record.officialUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg border border-[rgba(70,76,84,.3)] dark:border-[#2E2C27] px-3 py-1.5 text-[12.5px] text-[#26292E] dark:text-[#F0ECE5] flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      {t.viewOfficial}
                    </a>
                  )}
                  {msg && <span className="text-[11.5px] text-[#4F555E] dark:text-[#A49E95] line-clamp-2">{msg}</span>}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <div className="rounded-2xl border border-[rgba(70,76,84,.22)] dark:border-[#2E2C27] bg-white/60 dark:bg-[#1B1A17] p-3 flex items-start gap-3">
        <Globe className="w-5 h-5 shrink-0 text-[#B8381F] mt-0.5" />
        <div className="min-w-0">
          <div style={{ fontFamily: ARABIC_FONT }} className="text-[14px] font-semibold text-[#26292E] dark:text-[#F0ECE5]">
            {t.noorTitle}
          </div>
          <p className="text-[12.5px] leading-relaxed text-[#4F555E] dark:text-[#9A958C]">{t.noorDesc}</p>
          <a
            href="https://www.noor-book.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-[rgba(70,76,84,.3)] dark:border-[#2E2C27] px-3 py-1.5 text-[12.5px] text-[#26292E] dark:text-[#F0ECE5]"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {t.noorBtn}
          </a>
        </div>
      </div>
    </section>
  );
}
