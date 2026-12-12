import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../styles/tokens.css';
import '../styles/search.css';
import '../styles/origin.css';
import { SearchBox } from '../components/SearchBox';
import { CategoryTabs } from '../components/CategoryTabs';
import { ProgressStages } from '../components/ProgressStages';
import { ResultCard } from '../components/ResultCard';
import { AdminPanel } from '../components/AdminPanel';
import { DiscoveryDetails } from '../components/DiscoveryDetails';
import { SaveToLibraryDialog } from '../components/SaveToLibraryDialog';
import { useOneSearch } from '../hooks/useOneSearch';
import { useSpeechInput } from '../hooks/useSpeechInput';
import {
  clearRecentSearches,
  defaultCategories,
  fetchCategories,
  fetchHealth,
  loadRecentSearches,
  saveRecentSearch,
  saveVocabulary,
  SearchApiError,
} from '../services/searchApi';
import type {
  CategoryInfo,
  HealthState,
  RecentSearch,
  SearchCategoryId,
  SearchLanguage,
  SearchMode,
  SaveToLibraryInput,
  SearchResultItem,
} from '../types';

export interface OneSearchPageProps {
  lang?: string;
  isBoss?: boolean;
  /** 站内导航（App 的 navigateToTab）；未提供时生态入口不显示，不做假按钮 */
  onNavigateTab?: (tab: string) => void;
}

type UiLang = 'zh' | 'en' | 'ar';

const STRINGS: Record<UiLang, Record<string, string>> = {
  zh: {
    tagline: '发现、理解、核验。ONE 自己的爬虫与索引，实时为你找。',
    placeholder: '问问题、输关键词，或粘贴一个网址…',
    search: '搜索',
    mode: '模式',
    modeStandard: '标准',
    modeResearch: '深度研究',
    modeIndex: '只查 ONE 索引',
    language: '语言',
    langAuto: '自动',
    recent: '最近搜索',
    clear: '清除',
    unsupported: '未开通',
    checking: '正在确认 ONE SEARCH 是否开启…',
    disabledTitle: 'ONE SEARCH 尚未开启',
    disabledBody: '搜索服务还没有打开，这里不会放假结果。开启后刷新即可使用。',
    unreachableTitle: '暂时连不上 ONE SEARCH',
    retry: '重试',
    progress: '实时搜索中',
    cancel: '取消搜索',
    cancelled: '已取消这次搜索，已返回的结果保留在下面。',
    failed: '这次搜索失败了',
    noResults: '没有找到结果。可以换个说法，或换一种语言再试。',
    resultsCount: '条结果',
    firstResult: '首条结果',
    seconds: '秒',
    voice: '语音输入',
    voiceUnsupported: '当前浏览器不支持语音输入，请打字。',
    image: '图片输入',
    imageNotConnected: '图片搜索尚未接通：图片只在本机预览，不会上传，也不会假装搜图。接通后这里会明说。',
    removeImage: '移除图片',
    indexLine: 'ONE 索引现有',
    documents: '篇文档',
    domains: '个域名',
    translateQuery: '翻译这个查询',
    aiResearch: '去 AI 中心深度研究',
    openLibrary: '去书库',
    saveQueryWord: '把查询存为词汇',
    savedWord: '已存入生词',
    adminToggle: '管理监控',
    footer: '每条结果都标注来源：ONE 索引、ONE 爬虫实时发现，或外部发现源名称。外部来源绝不冒充 ONE 自己的索引。',
    categoryUnsupported: '这个分类还没有开通',
  },
  en: {
    tagline: 'Discover, understand, verify. ONE’s own crawler and index, searching live for you.',
    placeholder: 'Ask a question, type keywords, or paste a URL…',
    search: 'Search',
    mode: 'Mode',
    modeStandard: 'Standard',
    modeResearch: 'Research',
    modeIndex: 'ONE Index only',
    language: 'Language',
    langAuto: 'Auto',
    recent: 'Recent searches',
    clear: 'Clear',
    unsupported: 'not yet',
    checking: 'Checking whether ONE SEARCH is on…',
    disabledTitle: 'ONE SEARCH is not on yet',
    disabledBody: 'The search service is not enabled. No fake results here — refresh once it is turned on.',
    unreachableTitle: 'Cannot reach ONE SEARCH right now',
    retry: 'Retry',
    progress: 'Searching live',
    cancel: 'Cancel',
    cancelled: 'Search cancelled. Results already returned stay below.',
    failed: 'This search failed',
    noResults: 'No results found. Try different wording or another language.',
    resultsCount: 'results',
    firstResult: 'first result in',
    seconds: 's',
    voice: 'Voice input',
    voiceUnsupported: 'Voice input is not supported in this browser. Please type.',
    image: 'Image input',
    imageNotConnected: 'Image search is not connected yet: the image stays on this device as a preview only — nothing is uploaded or faked.',
    removeImage: 'Remove image',
    indexLine: 'ONE Index holds',
    documents: 'documents',
    domains: 'domains',
    translateQuery: 'Translate this query',
    aiResearch: 'Deep research in AI Center',
    openLibrary: 'Open Library',
    saveQueryWord: 'Save query as vocabulary',
    savedWord: 'Saved to vocabulary',
    adminToggle: 'Admin monitor',
    footer: 'Every result labels its source: ONE Index, found live by ONE Crawler, or the named external discovery source. External sources never pose as ONE’s own index.',
    categoryUnsupported: 'This category is not open yet',
  },
  ar: {
    tagline: 'اكتشف، افهم، تحقّق. زاحف ONE وفهرسه الخاص يبحثان لك مباشرة.',
    placeholder: 'اسأل سؤالاً، أو اكتب كلمات، أو الصق رابطاً…',
    search: 'بحث',
    mode: 'الوضع',
    modeStandard: 'قياسي',
    modeResearch: 'بحث معمّق',
    modeIndex: 'فهرس ONE فقط',
    language: 'اللغة',
    langAuto: 'تلقائي',
    recent: 'عمليات بحث أخيرة',
    clear: 'مسح',
    unsupported: 'قريباً',
    checking: 'جارٍ التحقق من تفعيل ONE SEARCH…',
    disabledTitle: 'ONE SEARCH غير مفعّل بعد',
    disabledBody: 'خدمة البحث غير مفعّلة بعد. لا نتائج وهمية هنا.',
    unreachableTitle: 'تعذّر الوصول إلى ONE SEARCH الآن',
    retry: 'إعادة المحاولة',
    progress: 'جارٍ البحث المباشر',
    cancel: 'إلغاء',
    cancelled: 'أُلغي البحث. النتائج التي وصلت تبقى أدناه.',
    failed: 'فشل هذا البحث',
    noResults: 'لا نتائج. جرّب صياغة أخرى أو لغة أخرى.',
    resultsCount: 'نتيجة',
    firstResult: 'أول نتيجة خلال',
    seconds: 'ث',
    voice: 'إدخال صوتي',
    voiceUnsupported: 'الإدخال الصوتي غير مدعوم في هذا المتصفح.',
    image: 'إدخال صورة',
    imageNotConnected: 'البحث بالصورة غير موصول بعد: الصورة تبقى معاينة على جهازك فقط.',
    removeImage: 'إزالة الصورة',
    indexLine: 'يحتوي فهرس ONE على',
    documents: 'مستند',
    domains: 'نطاق',
    translateQuery: 'ترجمة هذا الاستعلام',
    aiResearch: 'بحث معمّق في مركز AI',
    openLibrary: 'فتح المكتبة',
    saveQueryWord: 'حفظ الاستعلام كمفردة',
    savedWord: 'حُفظ في المفردات',
    adminToggle: 'مراقبة الإدارة',
    footer: 'كل نتيجة تُظهر مصدرها: فهرس ONE، أو اكتشاف مباشر من زاحف ONE، أو اسم مصدر الاكتشاف الخارجي.',
    categoryUnsupported: 'هذا التصنيف غير مفتوح بعد',
  },
};

function toUiLang(lang?: string): UiLang {
  if (lang === 'ar') return 'ar';
  if (lang === 'en') return 'en';
  return 'zh';
}

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F]/;

export function OneSearchPage({ lang, isBoss, onNavigateTab }: OneSearchPageProps) {
  const uiLang = toUiLang(lang);
  const t = STRINGS[uiLang];
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [category, setCategory] = useState<SearchCategoryId>('all');
  const [categories, setCategories] = useState<CategoryInfo[]>(defaultCategories);
  const [mode, setMode] = useState<SearchMode>('standard');
  const [language, setLanguage] = useState<SearchLanguage>('auto');
  const [health, setHealth] = useState<HealthState>({ kind: 'checking' });
  const [recent, setRecent] = useState<RecentSearch[]>(() => loadRecentSearches());
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [showAdmin, setShowAdmin] = useState(false);
  const [querySaveState, setQuerySaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [querySaveError, setQuerySaveError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [saveInitial, setSaveInitial] = useState<(Partial<SaveToLibraryInput> & { url: string; title: string }) | null>(null);
  const autoRanRef = useRef(false);

  const search = useOneSearch();
  const healthSeqRef = useRef(0);

  const checkHealth = useCallback(async () => {
    const seq = ++healthSeqRef.current;
    setHealth({ kind: 'checking' });
    try {
      const h = await fetchHealth();
      if (seq !== healthSeqRef.current) return;
      if (h.ok === false) {
        setHealth({ kind: 'disabled', detail: '' });
        return;
      }
      setHealth({ kind: 'ready', health: h });
      try {
        const cats = await fetchCategories();
        if (seq === healthSeqRef.current) setCategories(cats);
      } catch {
        // 分类接口失败时保持 supported=null（未知），不假装支持/不支持
      }
    } catch (e) {
      if (seq !== healthSeqRef.current) return;
      const status = e instanceof SearchApiError ? e.status : 0;
      const detail = e instanceof Error ? e.message : '';
      if (status === 404 || status === 503) setHealth({ kind: 'disabled', detail });
      else setHealth({ kind: 'unreachable', detail });
    }
  }, []);

  useEffect(() => { void checkHealth(); }, [checkHealth]);

  const isSearching = search.phase === 'submitting' || search.phase === 'streaming';
  useEffect(() => {
    if (!isSearching) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [isSearching]);

  const activeCategory = categories.find((c) => c.id === category);
  const categoryUnsupported = activeCategory?.supported === false;
  const ready = health.kind === 'ready';

  const runSearch = useCallback((q: string, cat: SearchCategoryId) => {
    const trimmed = q.trim();
    if (!trimmed || !ready) return;
    const catInfo = categories.find((c) => c.id === cat);
    if (catInfo?.supported === false) return; // 未开通分类不发请求，界面已明示
    setSubmittedQuery(trimmed);
    setQuerySaveState('idle');
    setQuerySaveError(null);
    setRecent(saveRecentSearch(trimmed, cat));
    void search.run({ query: trimmed, category: cat, language, mode });
  }, [ready, categories, language, mode, search]);

  const handleSubmit = useCallback(() => runSearch(query, category), [runSearch, query, category]);

  const handleCategorySelect = useCallback((id: SearchCategoryId) => {
    setCategory(id);
    const info = categories.find((c) => c.id === id);
    if (info?.supported !== false && submittedQuery && ready) {
      runSearch(submittedQuery, id);
    }
  }, [categories, submittedQuery, ready, runSearch]);

  // /search?q= 直达（ONE WEB 地址栏搜索词、结果页重新搜索）：就绪后自动搜一次
  useEffect(() => {
    if (autoRanRef.current || health.kind !== 'ready') return;
    const urlQuery = new URLSearchParams(window.location.search).get('q')?.trim() || '';
    let storedQuery = '';
    try {
      storedQuery = sessionStorage.getItem('one-search-prefill')?.trim() || '';
      if (storedQuery) sessionStorage.removeItem('one-search-prefill');
    } catch { /* URL query remains the fallback when session storage is unavailable */ }
    const q = urlQuery || storedQuery;
    if (!q) return;
    autoRanRef.current = true;
    setQuery(q);
    runSearch(q, 'all');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [health.kind]);

  // 搜索开始后地址栏同步到可分享的结果页（不刷新页面）
  useEffect(() => {
    if (search.searchId) {
      window.history.replaceState({}, '', `/search/results/${encodeURIComponent(search.searchId)}`);
    }
  }, [search.searchId]);

  const speech = useSpeechInput(useCallback((text: string, isFinal: boolean) => {
    setQuery(text);
    if (isFinal && text.trim()) {
      // 语音说完直接搜（零额外点击）；runSearch 内部仍守 ready/分类开关
      window.setTimeout(() => runSearch(text, category), 0);
    }
  }, [runSearch, category]));

  const speechLang = language === 'ar' ? 'ar-SA' : language === 'en' ? 'en-US' : language === 'zh' ? 'zh-CN' : uiLang === 'ar' ? 'ar-SA' : uiLang === 'en' ? 'en-US' : 'zh-CN';

  const handleImagePick = useCallback((file: File) => {
    setImagePreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
  }, []);

  useEffect(() => () => {
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveResultVocabulary = useCallback(async (result: SearchResultItem) => {
    await saveVocabulary({
      term: result.title.slice(0, 80),
      translation: (result.description ?? result.snippet ?? '').replace(/<\/?mark>/gi, '').slice(0, 200),
      language: result.language ?? (language === 'auto' ? uiLang : language),
      context: result.url,
    });
  }, [language, uiLang]);

  const saveQueryVocabulary = useCallback(async () => {
    if (!submittedQuery || querySaveState === 'saving') return;
    setQuerySaveState('saving');
    setQuerySaveError(null);
    try {
      await saveVocabulary({
        term: submittedQuery.slice(0, 80),
        translation: '',
        language: language === 'auto' ? (ARABIC_RE.test(submittedQuery) ? 'ar' : uiLang) : language,
        context: 'ONE SEARCH',
      });
      setQuerySaveState('saved');
    } catch (e) {
      setQuerySaveState('error');
      setQuerySaveError(e instanceof Error ? e.message : '保存失败');
    }
  }, [submittedQuery, querySaveState, language, uiLang]);

  const pageDir = uiLang === 'ar' || language === 'ar' ? 'rtl' : undefined;
  const elapsedSec = search.startedAt ? Math.max(0, (now - search.startedAt) / 1000) : 0;
  const firstResultSec = search.startedAt && search.firstResultAt
    ? ((search.firstResultAt - search.startedAt) / 1000).toFixed(1)
    : null;

  const indexLine = useMemo(() => {
    if (health.kind !== 'ready') return null;
    const docs = health.health.index?.documents;
    const domains = health.health.index?.domains;
    if (typeof docs !== 'number' && typeof domains !== 'number') return null;
    const parts: string[] = [];
    if (typeof docs === 'number') parts.push(`${docs.toLocaleString()} ${t.documents}`);
    if (typeof domains === 'number') parts.push(`${domains.toLocaleString()} ${t.domains}`);
    return `${t.indexLine} ${parts.join(' · ')}`;
  }, [health, t]);

  const hasSearched = search.phase !== 'idle';

  return (
    <div className="one-search" dir={pageDir}>
      <div className="one-search-inner">
        <header style={{ paddingTop: hasSearched ? 18 : 'clamp(36px, 10vh, 84px)' }}>
          <div className="os-brand">
            <span className="os-brand-word">
              ONE<span className="os-seal-dot" aria-hidden="true" />
            </span>
            <span className="os-brand-sub">Search</span>
          </div>
          <p className="os-tagline">{t.tagline}</p>
          {indexLine && <p className="os-tagline" style={{ marginTop: 4, fontSize: 13 }}>{indexLine}</p>}
        </header>

        <div style={{ marginTop: 26 }}>
          <SearchBox
            value={query}
            onChange={setQuery}
            onSubmit={handleSubmit}
            placeholder={t.placeholder}
            submitLabel={t.search}
            disabled={!ready || categoryUnsupported}
            voiceSupported={speech.supported}
            listening={speech.listening}
            onVoiceToggle={() => (speech.listening ? speech.stop() : speech.start(speechLang))}
            onImagePick={handleImagePick}
            voiceLabel={t.voice}
            imageLabel={t.image}
            clearLabel={t.clear}
          />
          {!speech.supported && (
            <p className="os-tagline" style={{ fontSize: 13, marginTop: 8 }}>{t.voiceUnsupported}</p>
          )}
          {speech.error && (
            <p className="os-tagline" style={{ fontSize: 13, marginTop: 8 }} role="alert">{speech.error}</p>
          )}
          {imagePreview && (
            <div className="os-notice">
              <img
                src={imagePreview}
                alt=""
                style={{ maxWidth: '100%', maxHeight: 220, borderRadius: 12, display: 'block', marginBottom: 10 }}
              />
              <strong>{t.imageNotConnected}</strong>
              <div>
                <button
                  type="button"
                  className="os-action"
                  onClick={() => {
                    URL.revokeObjectURL(imagePreview);
                    setImagePreview(null);
                  }}
                >
                  {t.removeImage}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="os-controls">
          <div className="os-control-group" role="group" aria-label={t.mode}>
            <span className="os-control-label">{t.mode}</span>
            {([
              ['standard', t.modeStandard],
              ['research', t.modeResearch],
              ['index', t.modeIndex],
            ] as Array<[SearchMode, string]>).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className="os-chip"
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="os-control-group" role="group" aria-label={t.language}>
            <span className="os-control-label">{t.language}</span>
            {([
              ['auto', t.langAuto],
              ['zh', '中文'],
              ['ar', 'العربية'],
              ['en', 'English'],
            ] as Array<[SearchLanguage, string]>).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className="os-chip"
                aria-pressed={language === value}
                onClick={() => setLanguage(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <CategoryTabs
          categories={categories}
          active={category}
          lang={uiLang}
          unsupportedLabel={t.unsupported}
          onSelect={handleCategorySelect}
        />

        {health.kind === 'checking' && (
          <div className="os-notice" role="status">{t.checking}</div>
        )}
        {health.kind === 'disabled' && (
          <div className="os-notice" role="status">
            <strong>{t.disabledTitle}。</strong>{t.disabledBody}
            {health.detail && <div style={{ marginTop: 6, fontSize: 13 }}>{health.detail}</div>}
            <div>
              <button type="button" className="os-action" onClick={() => void checkHealth()}>{t.retry}</button>
            </div>
          </div>
        )}
        {health.kind === 'unreachable' && (
          <div className="os-notice" role="alert">
            <strong>{t.unreachableTitle}。</strong>
            {health.detail && <span> {health.detail}</span>}
            <div>
              <button type="button" className="os-action" onClick={() => void checkHealth()}>{t.retry}</button>
            </div>
          </div>
        )}

        {ready && categoryUnsupported && (
          <div className="os-notice" role="status">
            <strong>{t.categoryUnsupported}。</strong>
            {activeCategory?.note ? <span> {activeCategory.note}</span> : null}
          </div>
        )}

        {ready && !hasSearched && recent.length > 0 && (
          <section className="os-recent" aria-label={t.recent}>
            <div className="os-section-title">
              <span>{t.recent}</span>
              <button
                type="button"
                className="os-clear-btn"
                onClick={() => { clearRecentSearches(); setRecent([]); }}
              >
                {t.clear}
              </button>
            </div>
            <ul className="os-recent-list">
              {recent.map((item) => (
                <li key={`${item.query}-${item.at}`}>
                  <button
                    type="button"
                    className="os-recent-item"
                    dir={ARABIC_RE.test(item.query) ? 'rtl' : undefined}
                    onClick={() => {
                      setQuery(item.query);
                      setCategory(item.category);
                      runSearch(item.query, item.category);
                    }}
                  >
                    {item.query}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {isSearching && (
          <ProgressStages
            stages={search.stages}
            lang={uiLang}
            title={`${t.progress} · ${elapsedSec.toFixed(0)}${t.seconds}`}
            cancelLabel={t.cancel}
            onCancel={() => void search.cancel()}
            showCancel
          />
        )}

        {search.events.length > 0 && (
          <DiscoveryDetails events={search.events} lang={uiLang} />
        )}

        {search.phase === 'cancelled' && (
          <div className="os-notice" role="status">{t.cancelled}</div>
        )}
        {search.phase === 'failed' && (
          <div className="os-notice" role="alert">
            <strong>{t.failed}。</strong>
            {search.error && <span> {search.error}</span>}
            <div>
              <button
                type="button"
                className="os-action"
                onClick={() => submittedQuery && runSearch(submittedQuery, category)}
              >
                {t.retry}
              </button>
            </div>
          </div>
        )}

        {hasSearched && (search.results.length > 0 || search.phase === 'completed') && (
          <section aria-label={uiLang === 'zh' ? '搜索结果' : 'Search results'}>
            <div className="os-section-title" style={{ marginTop: 26 }}>
              <span>
                {search.results.length} {t.resultsCount}
                {firstResultSec && ` · ${t.firstResult} ${firstResultSec}${t.seconds}`}
              </span>
            </div>

            {onNavigateTab && submittedQuery && (
              <div className="os-result-actions" style={{ marginTop: 12 }}>
                <button type="button" className="os-action" onClick={() => onNavigateTab('interpreter')}>
                  {t.translateQuery}
                </button>
                <button type="button" className="os-action" onClick={() => onNavigateTab('aihub')}>
                  {t.aiResearch}
                </button>
                <button type="button" className="os-action" onClick={() => onNavigateTab('library')}>
                  {t.openLibrary}
                </button>
                {submittedQuery.length <= 80 && (
                  <button
                    type="button"
                    className="os-action"
                    disabled={querySaveState === 'saving' || querySaveState === 'saved'}
                    onClick={() => void saveQueryVocabulary()}
                  >
                    {querySaveState === 'saved' ? t.savedWord : t.saveQueryWord}
                  </button>
                )}
              </div>
            )}
            {querySaveState === 'error' && querySaveError && (
              <div className="os-notice" role="alert">{querySaveError}</div>
            )}

            {search.phase === 'completed' && search.results.length === 0 ? (
              <div className="os-notice">{t.noResults}</div>
            ) : (
              <div className="os-results">
                {search.results.map((result) => (
                  <ResultCard
                    key={result.documentId || result.url}
                    result={result}
                    lang={uiLang}
                    onOpenInLibrary={
                      onNavigateTab && (category === 'books' || result.category === 'books')
                        ? () => onNavigateTab('library')
                        : undefined
                    }
                    onSaveVocabulary={saveResultVocabulary}
                    onOpenInWeb={result.url ? () => {
                      const params = new URLSearchParams({ url: result.url, title: result.title });
                      if (result.documentId) params.set('doc', result.documentId);
                      window.location.href = `/web?${params.toString()}`;
                    } : undefined}
                    onSaveToLibrary={result.url ? () => setSaveInitial({
                      url: result.url,
                      title: result.title,
                      publishedAt: result.publishedAt,
                      source: result.discoverySource,
                      kind: category === 'books' || result.category === 'books' ? 'research' : 'article',
                      content: result.description,
                    }) : undefined}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {isBoss && (
          <>
            <div className="os-result-actions" style={{ marginTop: 30 }}>
              <button
                type="button"
                className="os-action"
                aria-expanded={showAdmin}
                onClick={() => setShowAdmin((v) => !v)}
              >
                {t.adminToggle}
              </button>
            </div>
            {showAdmin && <AdminPanel lang={uiLang} />}
          </>
        )}

        <p className="os-footer-note">{t.footer}</p>
      </div>
      {saveInitial && (
        <SaveToLibraryDialog initial={saveInitial} lang={uiLang} onClose={() => setSaveInitial(null)} />
      )}
    </div>
  );
}

export default OneSearchPage;
