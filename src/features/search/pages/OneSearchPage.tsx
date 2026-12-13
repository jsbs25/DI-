import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LoaderCircle, Search } from 'lucide-react';
import '../styles/tokens.css';
import '../styles/search.css';
import '../styles/origin.css';
import { useOneSearch } from '../hooks/useOneSearch';
import { fetchHealth, SearchApiError } from '../services/searchApi';
import type { HealthState, SearchResultItem } from '../types';

export interface OneSearchPageProps {
  lang?: string;
  isBoss?: boolean;
  onNavigateTab?: (tab: string) => void;
  // 浏览器只供 001/002；普通人点结果直接打开原站，不进站内浏览器
  canUseBrowser?: boolean;
}

type UiLang = 'zh' | 'en' | 'ar';

function toUiLang(lang?: string): UiLang {
  return lang === 'ar' ? 'ar' : lang === 'en' ? 'en' : 'zh';
}

function resultText(result: SearchResultItem): string {
  return String(result.description || result.snippet || '')
    .replace(/<\/?mark>/gi, '')
    .trim();
}

function resultUrl(url: string, title: string, canUseBrowser?: boolean): string {
  return canUseBrowser ? `/web?${new URLSearchParams({ url, title }).toString()}` : url;
}

/**
 * ONE Search uses a single Google-like query field. Search mode, source discovery,
 * language choice and crawler telemetry are automatic/backend concerns, not page chrome.
 */
export function OneSearchPage({ lang, onNavigateTab, canUseBrowser }: OneSearchPageProps) {
  const uiLang = toUiLang(lang);
  const [query, setQuery] = useState('');
  const [health, setHealth] = useState<HealthState>({ kind: 'checking' });
  const search = useOneSearch();
  const autoRanRef = useRef(false);

  const checkHealth = useCallback(async () => {
    try {
      const status = await fetchHealth();
      setHealth(status.ok === false ? { kind: 'disabled', detail: '' } : { kind: 'ready', health: status });
    } catch (error) {
      const status = error instanceof SearchApiError ? error.status : 0;
      setHealth(status === 404 || status === 503
        ? { kind: 'disabled', detail: '' }
        : { kind: 'unreachable', detail: '' });
    }
  }, []);

  useEffect(() => { void checkHealth(); }, [checkHealth]);

  const ready = health.kind === 'ready';
  const isSearching = search.phase === 'submitting' || search.phase === 'streaming';

  const runSearch = useCallback((raw: string) => {
    const value = raw.trim();
    if (!value || !ready) return;
    setQuery(value);
    void search.run({
      query: value,
      category: 'all',
      language: 'auto',
      mode: 'standard',
    });
  }, [ready, search]);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = query.trim();
    if (!value) return;

    let candidate = value;
    if (!/^https?:\/\//i.test(candidate) && /^[^\s]+\.[^\s]{2,}(\/\S*)?$/.test(candidate)) {
      candidate = `https://${candidate}`;
    }
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        window.location.assign(resultUrl(parsed.toString(), parsed.hostname, canUseBrowser));
        return;
      }
    } catch {
      // Natural-language query continues to ONE Search.
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return;
    runSearch(value);
  };

  // /search?q= and home/browser handoffs start a search automatically when ready.
  useEffect(() => {
    if (!ready || autoRanRef.current) return;
    const fromUrl = new URLSearchParams(window.location.search).get('q')?.trim() || '';
    let fromSession = '';
    try {
      fromSession = sessionStorage.getItem('one-search-prefill')?.trim() || '';
      if (fromSession) sessionStorage.removeItem('one-search-prefill');
    } catch {
      // The query parameter remains the fallback.
    }
    const initial = fromUrl || fromSession;
    if (!initial) return;
    autoRanRef.current = true;
    runSearch(initial);
  }, [ready, runSearch]);

  useEffect(() => {
    if (search.searchId) {
      window.history.replaceState(
        {},
        '',
        `/search/results/${encodeURIComponent(search.searchId)}`,
      );
    }
  }, [search.searchId]);

  const openResult = (result: SearchResultItem) => {
    if (!result.url) return;
    window.location.assign(resultUrl(result.url, result.title || result.url, canUseBrowser));
  };

  const unavailable = health.kind === 'disabled' || health.kind === 'unreachable';

  return (
    <div className="one-search" dir={uiLang === 'ar' ? 'rtl' : undefined}>
      <div
        className="one-search-inner"
        style={{ paddingTop: 'clamp(24px, 7vh, 64px)' }}
      >
        <form
          className="os-searchbox"
          role="search"
          onSubmit={submit}
        >
          {isSearching
            ? <LoaderCircle size={19} className="animate-spin" aria-hidden="true" style={{ flex: 'none', color: 'var(--os-text-3)' }} />
            : <Search size={19} aria-hidden="true" style={{ flex: 'none', color: 'var(--os-text-3)' }} />}
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={
              uiLang === 'zh'
                ? '搜 ONE 书库与学习资料…'
                : uiLang === 'ar'
                  ? 'ابحث في الإنترنت أو أدخل عنوان موقع…'
                  : 'Search the web or enter a website…'
            }
            aria-label={uiLang === 'zh' ? '搜索互联网或输入网址' : 'Search the web or enter a website'}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
          />
          <button type="submit" className="sr-only" tabIndex={-1} aria-hidden="true">
            {uiLang === 'zh' ? '搜索' : 'Search'}
          </button>
        </form>

        {unavailable && (
          <p className="mt-3 text-sm" role="status" style={{ color: 'var(--os-text-2)' }}>
            {uiLang === 'zh'
              ? '搜索服务暂时不可用，请稍后再试。'
              : uiLang === 'ar'
                ? 'خدمة البحث غير متاحة مؤقتاً. حاول مرة أخرى لاحقاً.'
                : 'Search is temporarily unavailable. Please try again later.'}
          </p>
        )}

        {search.phase === 'failed' && search.error && (
          <p className="mt-3 text-sm" role="alert" style={{ color: 'var(--os-text-2)' }}>
            {uiLang === 'zh' ? '这次搜索没有完成，请修改关键词后重试。' : 'This search did not complete. Try another query.'}
          </p>
        )}

        {search.results.length > 0 && (
          <section className="os-results" aria-label={uiLang === 'zh' ? '搜索结果' : 'Search results'}>
            {search.results.map((result) => {
              const description = resultText(result);
              return (
                <article className="os-result" key={result.documentId || result.url || result.title}>
                  <div className="os-result-source">
                    <span className="os-domain">{result.domain || result.url}</span>
                  </div>
                  <h2 className="os-result-title">
                    {result.url ? (
                      <a
                        href={resultUrl(result.url, result.title || result.url, canUseBrowser)}
                        onClick={(event) => {
                          event.preventDefault();
                          openResult(result);
                        }}
                      >
                        {result.title || result.url}
                      </a>
                    ) : result.title}
                  </h2>
                  {description && <p className="os-result-desc">{description}</p>}
                </article>
              );
            })}
          </section>
        )}

        {search.phase === 'completed' && search.results.length === 0 && (
          <p className="mt-5 text-sm" role="status" style={{ color: 'var(--os-text-2)' }}>
            {uiLang === 'zh' ? '没有找到结果，试试换一种关键词。' : uiLang === 'ar' ? 'لم يتم العثور على نتائج. جرّب كلمات أخرى.' : 'No results found. Try different keywords.'}
          </p>
        )}
      </div>
    </div>
  );
}

export default OneSearchPage;
