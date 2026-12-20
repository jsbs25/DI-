import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Globe, Loader2 } from 'lucide-react';
import type { LibraryLocale } from './one/libraryTypes.ts';
import {
  EXTERNAL_COPY,
  ExternalRecordCard,
  ExternalSearchError,
  fetchExternalSearch,
  matchesFormatFilter,
  type ExternalRecord,
  type LibraryFormatFilter,
} from './ExternalBookSearch.tsx';

const HEADING = {
  zh: '全网合法开放馆藏',
  en: 'Open Global Library',
  ar: 'الفهارس المفتوحة العالمية',
} as const;

const SUBTITLE = {
  zh: '聚合法开放书源并自动合并去重版本，点开直接在书库阅读器里精读',
  en: 'Merged open editions from legal catalogs — tap any edition to read in ONE reader',
  ar: 'نسخ موحّدة من الفهارس القانونية — اضغط للقراءة مباشرة في قارئ ONE',
} as const;

// Session cache: same word + format searched again in this session returns instantly.
const sessionCache = new Map<string, ExternalRecord[]>();

/**
 * External open-catalog results shown under the library main search box.
 * Debounces 450ms, cancels superseded requests, caches per session.
 */
export function OpenCatalogResults({
  query,
  locale,
  onImported,
  onOpenRecord,
}: {
  query: string;
  locale: LibraryLocale;
  onImported?: () => void;
  onOpenRecord?: (record: ExternalRecord) => Promise<void>;
}) {
  const t = EXTERNAL_COPY[locale];
  const [formatFilter, setFormatFilter] = useState<LibraryFormatFilter>('all');
  const [results, setResults] = useState<ExternalRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      setError('');
      setSearched(false);
      setLoading(false);
      return;
    }

    const cacheKey = `${q.toLowerCase()}::${formatFilter}`;
    const cached = sessionCache.get(cacheKey);
    if (cached) {
      setResults(cached);
      setError('');
      setSearched(true);
      setLoading(false);
      return;
    }

    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError('');
      fetchExternalSearch(q, controller.signal, formatFilter)
        .then(data => {
          if (requestSeqRef.current !== seq) return;
          sessionCache.set(cacheKey, data.results);
          setResults(data.results);
          setSearched(true);
        })
        .catch(err => {
          if (controller.signal.aborted || requestSeqRef.current !== seq) return;
          if (err instanceof ExternalSearchError && err.status === 401) {
            setError(t.loginHint);
          } else {
            setError(err instanceof Error && err.message !== 'failed' ? err.message : t.failed);
          }
          setResults([]);
          setSearched(true);
        })
        .finally(() => {
          if (requestSeqRef.current === seq) setLoading(false);
        });
    }, 450);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, formatFilter, t.failed, t.loginHint]);

  const filtered = useMemo(
    () => results.filter((r) => matchesFormatFilter(r, formatFilter)),
    [results, formatFilter],
  );

  const FORMAT_KEYS: LibraryFormatFilter[] = ['all', 'readable', 'epub', 'pdf', 'text'];

  return (
    <section aria-label={HEADING[locale]} className="space-y-3 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-[var(--i2-seal)]" />
          <h2 className="text-[17px] font-semibold tracking-tight text-[var(--i2-text)]">
            {HEADING[locale]}
          </h2>
          {searched && !loading && filtered.length > 0 && (
            <span className="text-[12.5px] text-[var(--i2-text-secondary)] tabular-nums">{t.resultsCount(filtered.length)}</span>
          )}
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {FORMAT_KEYS.map((key) => {
            const active = formatFilter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFormatFilter(key)}
                className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors border ${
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
      </div>
      <p className="text-[12.5px] text-[var(--i2-text-secondary)] -mt-1">{SUBTITLE[locale]}</p>

      {loading && (
        <p className="flex items-center gap-2 text-[13px] text-[var(--i2-text-secondary)]">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--i2-seal)]" />
          {t.searching}
        </p>
      )}
      {error && <p className="text-[13px] text-[var(--i2-seal)]">{error}</p>}

      {searched && !loading && !error && filtered.length === 0 && (
        <p className="text-[13.5px] text-[var(--i2-text-secondary)] py-4">{t.noResults}</p>
      )}

      {filtered.length > 0 && (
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
      )}
    </section>
  );
}
