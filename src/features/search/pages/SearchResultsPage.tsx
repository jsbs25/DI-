import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LoaderCircle, Search } from 'lucide-react';
import '../styles/tokens.css';
import '../styles/search.css';
import '../styles/origin.css';
import { extractResults, streamSearch } from '../services/searchApi';
import { fetchResultsSession } from '../services/originApi';
import type { SearchResultItem } from '../types';

type UiLang = 'zh' | 'en' | 'ar';

export interface SearchResultsPageProps {
  searchId: string;
  lang?: string;
  onNavigateTab?: (tab: string) => void;
  // 浏览器只供 001/002；普通人点结果直接打开原站，不进站内浏览器
  canUseBrowser?: boolean;
}

function toUiLang(lang?: string): UiLang {
  return lang === 'ar' ? 'ar' : lang === 'en' ? 'en' : 'zh';
}

function cleanDescription(result: SearchResultItem): string {
  return String(result.description || result.snippet || '')
    .replace(/<\/?mark>/gi, '')
    .trim();
}

function browserUrl(url: string, title: string, canUseBrowser?: boolean): string {
  return canUseBrowser ? `/web?${new URLSearchParams({ url, title }).toString()}` : url;
}

/** A shareable search session, rendered with the same quiet input-and-results layout. */
export function SearchResultsPage({ searchId, lang, canUseBrowser }: SearchResultsPageProps) {
  const uiLang = toUiLang(lang);
  const [address, setAddress] = useState('');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [status, setStatus] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase('loading');
    setError(null);
    try {
      const session = await fetchResultsSession(searchId);
      if (controller.signal.aborted) return;
      setAddress(session.query);
      setStatus(session.status);
      setResults(session.results);
      setPhase('ready');

      if (session.status === 'running') {
        setStreaming(true);
        try {
          await streamSearch(searchId, (event) => {
            if (controller.signal.aborted) return;
            if (event.type === 'results.partial' || event.type === 'results.final') {
              const incoming = extractResults(event.payload);
              if (incoming.length > 0) {
                setResults((prev) => {
                  if (event.type === 'results.final') return incoming;
                  const merged = [...prev];
                  for (const item of incoming) {
                    const key = item.documentId || item.url;
                    const index = merged.findIndex((current) => (current.documentId || current.url) === key);
                    if (index >= 0) merged[index] = item;
                    else merged.push(item);
                  }
                  return merged;
                });
              }
            }
            if (event.type === 'search.completed') setStatus('completed');
            if (event.type === 'search.failed') setStatus('failed');
          }, controller.signal);
        } catch {
          // An SSE disconnect must not hide results already restored from the backend.
        } finally {
          if (abortRef.current === controller) setStreaming(false);
        }

        if (!controller.signal.aborted) {
          const latest = await fetchResultsSession(searchId).catch(() => null);
          if (latest) {
            setResults(latest.results);
            setStatus(latest.status);
          }
        }
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        setPhase('error');
        setError(cause instanceof Error ? cause.message : 'Unable to restore search');
      }
    } finally {
      if (abortRef.current === controller) setStreaming(false);
    }
  }, [searchId]);

  useEffect(() => {
    void load();
    return () => abortRef.current?.abort();
  }, [load]);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = address.trim();
    if (!value) return;
    let candidate = value;
    if (!/^https?:\/\//i.test(candidate) && /^[^\s]+\.[^\s]{2,}(\/\S*)?$/.test(candidate)) {
      candidate = `https://${candidate}`;
    }
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        window.location.assign(browserUrl(parsed.toString(), parsed.hostname, canUseBrowser));
        return;
      }
    } catch {
      // Search query.
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return;
    window.location.assign(`/search?q=${encodeURIComponent(value)}`);
  };

  const openResult = (result: SearchResultItem) => {
    if (result.url) window.location.assign(browserUrl(result.url, result.title || result.url, canUseBrowser));
  };

  return (
    <div className="one-search" dir={uiLang === 'ar' ? 'rtl' : undefined}>
      <div className="one-search-inner" style={{ paddingTop: 18 }}>
        <form className="os-searchbox" role="search" onSubmit={submit}>
          {streaming
            ? <LoaderCircle size={19} className="animate-spin" aria-hidden="true" style={{ flex: 'none', color: 'var(--os-text-3)' }} />
            : <Search size={19} aria-hidden="true" style={{ flex: 'none', color: 'var(--os-text-3)' }} />}
          <input
            type="search"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder={uiLang === 'zh' ? '搜索互联网，或输入网址…' : uiLang === 'ar' ? 'ابحث في الإنترنت أو أدخل عنوان موقع…' : 'Search the web or enter a website…'}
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

        {phase === 'loading' && (
          <div className="mt-4 flex items-center gap-2 text-sm" role="status" style={{ color: 'var(--os-text-2)' }}>
            <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />
            {uiLang === 'zh' ? '正在恢复搜索结果…' : 'Restoring results…'}
          </div>
        )}
        {phase === 'error' && (
          <p className="mt-4 text-sm" role="alert" style={{ color: 'var(--os-text-2)' }}>
            {uiLang === 'zh' ? '这次搜索结果暂时无法恢复，请重新搜索。' : 'These results cannot be restored. Please search again.'}
            {error ? <span className="sr-only"> {error}</span> : null}
          </p>
        )}

        {phase === 'ready' && results.length > 0 && (
          <section className="os-results" aria-label={uiLang === 'zh' ? '搜索结果' : 'Search results'}>
            {results.map((result) => {
              const description = cleanDescription(result);
              return (
                <article className="os-result" key={result.documentId || result.url || result.title}>
                  {result.domain && <div className="os-result-source"><span className="os-domain">{result.domain}</span></div>}
                  <h2 className="os-result-title">
                    {result.url ? (
                      <a
                        href={browserUrl(result.url, result.title || result.url, canUseBrowser)}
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

        {phase === 'ready' && results.length === 0 && status !== 'running' && (
          <p className="mt-5 text-sm" role="status" style={{ color: 'var(--os-text-2)' }}>
            {uiLang === 'zh' ? '没有找到结果，试试换一种关键词。' : uiLang === 'ar' ? 'لم يتم العثور على نتائج. جرّب كلمات أخرى.' : 'No results found. Try different keywords.'}
          </p>
        )}
      </div>
    </div>
  );
}

export default SearchResultsPage;
