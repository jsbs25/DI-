import React, { useCallback, useEffect, useRef, useState } from 'react';
import '../styles/tokens.css';
import '../styles/search.css';
import '../styles/origin.css';
import { Share2 } from 'lucide-react';
import { ResultCard } from '../components/ResultCard';
import { DiscoveryDetails } from '../components/DiscoveryDetails';
import { SaveToLibraryDialog } from '../components/SaveToLibraryDialog';
import { fetchResultsSession } from '../services/originApi';
import { extractResults, saveVocabulary, streamSearch } from '../services/searchApi';
import type { SaveToLibraryInput, SearchResultItem, SearchStats, SearchStreamEvent } from '../types';

type UiLang = 'zh' | 'en' | 'ar';

export interface SearchResultsPageProps {
  searchId: string;
  lang?: string;
  onNavigateTab?: (tab: string) => void;
}

function toUiLang(lang?: string): UiLang {
  return lang === 'ar' ? 'ar' : lang === 'en' ? 'en' : 'zh';
}

/**
 * /search/results/:searchId — 可直达/可恢复的结果页，与 /search 主页分离。
 * 数据来自后端 GET results/:searchId；会话仍在跑时接 SSE 真实事件继续更新。
 * 会话过期（404）如实明示，不编造结果。
 */
export function SearchResultsPage({ searchId, lang, onNavigateTab }: SearchResultsPageProps) {
  const uiLang = toUiLang(lang);
  const zh = uiLang === 'zh';
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [stats, setStats] = useState<SearchStats | undefined>(undefined);
  const [events, setEvents] = useState<SearchStreamEvent[]>([]);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [saveInitial, setSaveInitial] = useState<(Partial<SaveToLibraryInput> & { url: string; title: string }) | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    setPhase('loading');
    setError(null);
    try {
      const session = await fetchResultsSession(searchId);
      setQuery(session.query);
      setCategory(session.category);
      setStatus(session.status);
      setResults(session.results);
      setStats(session.stats);
      setPhase('ready');
      // 会话仍在跑：接 SSE（后端先回放已有事件再推增量），只显示真实事件
      if (session.status === 'running') {
        const controller = new AbortController();
        abortRef.current = controller;
        try {
          await streamSearch(searchId, (event) => {
            setEvents((prev) => [...prev.slice(-199), event]);
            if (event.type === 'results.partial' || event.type === 'results.final') {
              const incoming = extractResults(event.payload);
              if (incoming.length > 0) {
                setResults((prev) => {
                  if (event.type === 'results.final') return incoming;
                  const merged = [...prev];
                  for (const item of incoming) {
                    const key = item.documentId || item.url;
                    const idx = merged.findIndex((r) => (r.documentId || r.url) === key);
                    if (idx >= 0) merged[idx] = item;
                    else merged.push(item);
                  }
                  return merged;
                });
              }
            }
            if (event.type === 'search.completed') setStatus('completed');
            if (event.type === 'search.failed') setStatus('failed');
          }, controller.signal);
          const finalSession = await fetchResultsSession(searchId).catch(() => null);
          if (finalSession) {
            setResults(finalSession.results);
            setStats(finalSession.stats);
            setStatus(finalSession.status);
          }
        } catch {
          // SSE 断开不覆盖已恢复的结果；状态如实留在 running 提示里
        }
      }
    } catch (e) {
      setPhase('error');
      setError(e instanceof Error ? e.message : zh ? '结果读取失败' : 'Failed to load results');
    }
  }, [searchId, zh]);

  useEffect(() => {
    void load();
    return () => abortRef.current?.abort();
  }, [load]);

  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: query || 'ONE SEARCH', url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setShareNote(zh ? '结果页链接已复制' : 'Results link copied');
    } catch {
      setShareNote(zh ? '分享取消或失败' : 'Share cancelled');
    }
    window.setTimeout(() => setShareNote(null), 2600);
  };

  const openInWeb = (result: SearchResultItem) => {
    const params = new URLSearchParams({ url: result.url, title: result.title });
    if (result.documentId) params.set('doc', result.documentId);
    window.location.href = `/web?${params.toString()}`;
  };

  const openSave = (result: SearchResultItem) => {
    setSaveInitial({
      url: result.url,
      title: result.title,
      publishedAt: result.publishedAt,
      source: result.discoverySource,
      kind: category === 'books' || result.category === 'books' ? 'research' : 'article',
      content: result.description,
    });
  };

  return (
    <div className="one-search" dir={uiLang === 'ar' ? 'rtl' : undefined}>
      <div className="one-search-inner">
        <header className="os-results-head">
          <div className="os-brand">
            <span className="os-brand-word" style={{ fontSize: 30 }}>
              ONE<span className="os-seal-dot" aria-hidden="true" />
            </span>
            <span className="os-brand-sub">Search</span>
          </div>
          {phase === 'ready' && (
            <>
              <h1 className="os-results-query" style={{ marginTop: 14 }}>{query || (zh ? '搜索结果' : 'Results')}</h1>
              <div className="os-results-meta">
                <span>{results.length} {zh ? '条结果' : 'results'}</span>
                {category && <span>{zh ? '分类' : 'Category'} {category}</span>}
                {status && (
                  <span>
                    {status === 'running'
                      ? (zh ? '仍在实时发现中…' : 'Still discovering live…')
                      : status === 'completed'
                        ? (zh ? '已完成' : 'Completed')
                        : status}
                  </span>
                )}
                {typeof stats?.tookMs === 'number' && <span>{(stats.tookMs / 1000).toFixed(1)}{zh ? '秒' : 's'}</span>}
              </div>
            </>
          )}
        </header>

        <div className="os-toolbar" style={{ marginTop: 14 }}>
          <a className="os-tool-btn" href="/search">{zh ? '新搜索' : 'New search'}</a>
          {query && (
            <a className="os-tool-btn" href={`/search?q=${encodeURIComponent(query)}`}>
              {zh ? '重新搜索' : 'Search again'}
            </a>
          )}
          <button type="button" className="os-tool-btn" onClick={() => void share()}>
            <Share2 size={15} aria-hidden="true" />
            {zh ? '分享结果页' : 'Share results'}
          </button>
          {shareNote && <span role="status" style={{ fontSize: 13, color: 'var(--os-text-2)' }}>{shareNote}</span>}
        </div>

        {phase === 'loading' && (
          <div className="os-notice" role="status">{zh ? '正在恢复这次搜索…' : 'Restoring this search…'}</div>
        )}
        {phase === 'error' && (
          <div className="os-notice" role="alert">
            <strong>{zh ? '打不开这次结果。' : 'Cannot open these results.'}</strong>
            {error && <span> {error}</span>}
            <div>
              <a className="os-action" href="/search">{zh ? '去重新搜索' : 'Search again'}</a>
              <button type="button" className="os-action" onClick={() => void load()}>{zh ? '重试' : 'Retry'}</button>
            </div>
          </div>
        )}

        {phase === 'ready' && events.length > 0 && (
          <DiscoveryDetails events={events} lang={uiLang} />
        )}

        {phase === 'ready' && (
          results.length === 0 ? (
            <div className="os-notice">
              {status === 'running'
                ? (zh ? '还在发现中，结果会陆续出现在这里。' : 'Still discovering — results will appear here.')
                : (zh ? '这次搜索没有结果。可以换个说法重新搜索。' : 'No results for this search.')}
            </div>
          ) : (
            <div className="os-results">
              {results.map((result) => (
                <ResultCard
                  key={result.documentId || result.url}
                  result={result}
                  lang={uiLang}
                  onOpenInWeb={result.url ? () => openInWeb(result) : undefined}
                  onSaveToLibrary={result.url ? () => openSave(result) : undefined}
                  onOpenInLibrary={
                    onNavigateTab && (category === 'books' || result.category === 'books')
                      ? () => onNavigateTab('library')
                      : undefined
                  }
                  onSaveVocabulary={async (r) => {
                    await saveVocabulary({
                      term: r.title.slice(0, 80),
                      translation: (r.description ?? r.snippet ?? '').replace(/<\/?mark>/gi, '').slice(0, 200),
                      language: r.language ?? uiLang,
                      context: r.url,
                    });
                  }}
                />
              ))}
            </div>
          )
        )}

        <p className="os-footer-note">
          {zh
            ? '结果页链接可分享、可恢复；后端会话过期后会如实提示重新搜索。每条结果都标注来源，外部来源绝不冒充 ONE 索引。'
            : 'This results link is shareable and restorable; if the backend session expires it says so honestly.'}
        </p>
      </div>

      {saveInitial && (
        <SaveToLibraryDialog initial={saveInitial} lang={uiLang} onClose={() => setSaveInitial(null)} />
      )}
    </div>
  );
}

export default SearchResultsPage;
