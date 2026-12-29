import React, { useEffect, useState } from 'react';
import { BookOpen, Loader2, Search } from 'lucide-react';
import {
  errorMessage,
  isRtlText,
  libraryIntelApi,
  type SearchHit,
} from './api.ts';

export interface LibraryFullTextSearchProps {
  theme?: 'light' | 'dark';
  onOpenDoc?: (docId: string, locator?: Record<string, unknown>) => void;
}

/**
 * Account-scoped full-text search over the Library Intelligence index.
 * The server performs owner/visibility filtering and returns source passages;
 * this view never treats a generated summary as a source citation.
 */
export const LibraryFullTextSearch: React.FC<LibraryFullTextSearchProps> = ({
  theme = 'light',
  onOpenDoc,
}) => {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    const normalized = query.trim();
    if (normalized.length < 2) {
      setHits([]);
      setError(null);
      setLoading(false);
      setSearched(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const result = await libraryIntelApi.search(normalized, { limit: 30 });
        if (!cancelled) {
          setHits(result.hits);
          setSearched(true);
        }
      } catch (err) {
        if (!cancelled) {
          setHits([]);
          setError(errorMessage(err));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const muted = 'text-[var(--i2-text-tertiary)]';
  const surface = theme === 'dark'
    ? 'bg-[#14110C] text-[#F5F3EE]'
    : 'bg-[var(--i2-bg)] text-[var(--i2-text)]';

  return (
    <section className={`min-h-full ${surface}`} aria-label="全文检索">
      <header className="mb-5">
        <p className={`text-[10px] font-semibold uppercase tracking-[0.2em] ${muted}`}>
          ONE / FULL TEXT INDEX
        </p>
        <h2 className="mt-1 text-[22px] font-semibold tracking-tight">全文检索</h2>
        <p className={`mt-1 text-[12.5px] ${muted}`}>
          搜索已建立索引的个人书籍与可见共享文档，结果保留原文出处。
        </p>
      </header>

      <label className="relative block">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--i2-text-tertiary)]" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索词句、概念、阿拉伯语原文……"
          aria-label="搜索书籍全文"
          className="h-12 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] pl-11 pr-4 text-[14px] outline-none transition focus:border-[var(--i2-text-tertiary)]"
        />
      </label>

      <div className="mt-4 flex min-h-7 items-center justify-between gap-3">
        <p className={`text-[12px] ${muted}`}>
          {query.trim().length < 2
            ? '输入至少两个字符开始检索'
            : loading
              ? '正在检索原文……'
              : searched
                ? `找到 ${hits.length} 条原文片段`
                : '等待检索'}
        </p>
        {loading && <Loader2 className="h-4 w-4 animate-spin text-[var(--i2-text-tertiary)]" />}
      </div>

      {error && (
        <p role="alert" className="mt-2 rounded-lg border border-[var(--i2-border)] px-3 py-2 text-[12px] text-[var(--i2-text-secondary)]">
          {error}
        </p>
      )}

      {searched && !loading && !error && hits.length === 0 && (
        <div className="mt-4 rounded-xl border border-[var(--i2-border)] px-5 py-12 text-center">
          <BookOpen className={`mx-auto h-7 w-7 ${muted}`} />
          <p className="mt-3 text-[13px] font-medium">没有找到匹配的原文</p>
          <p className={`mt-1 text-[12px] ${muted}`}>可先在“智能书库”中建立这本书的全文索引。</p>
        </div>
      )}

      <ol className="mt-3 space-y-2.5">
        {hits.map((hit) => {
          const rtl = isRtlText(hit.text || hit.citation.quote || '');
          const excerpt = hit.snippet || hit.citation.quote || hit.text;
          return (
            <li key={hit.chunkId} className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-3.5">
              <button
                type="button"
                onClick={() =>
                  onOpenDoc?.(hit.docId, {
                    chapterId: hit.citation?.chapterId,
                    chapterTitle: hit.chapterTitle || hit.citation?.chapterTitle,
                    page: hit.page ?? hit.citation?.page,
                    quote: hit.citation?.quote || hit.text?.slice(0, 120),
                    charStart: hit.citation?.charStart,
                  })
                }
                className="block w-full text-left"
              >
                <span className="flex items-center justify-between gap-3">
                  <span className="truncate text-[13px] font-semibold">{hit.docTitle || '未命名文档'}</span>
                  <span className="shrink-0 text-[11px] text-[var(--i2-text-tertiary)]">
                    {hit.page ? `第 ${hit.page} 页` : ''}
                  </span>
                </span>
                <span className="mt-1 block text-[11px] text-[var(--i2-text-tertiary)]">
                  {hit.chapterTitle || '正文'}
                </span>
                <span
                  dir={rtl ? 'rtl' : 'auto'}
                  className={`mt-2 block whitespace-pre-wrap text-[13px] leading-[1.9] text-[var(--i2-text-secondary)] ${rtl ? "font-['Noto_Naskh_Arabic','Amiri',serif]" : ''}`}
                >
                  {excerpt}
                </span>
                <span className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--i2-text)]">
                  打开这本书 <span aria-hidden="true">↗</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
};

export default LibraryFullTextSearch;
