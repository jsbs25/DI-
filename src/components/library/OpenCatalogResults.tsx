import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, Globe, Loader2 } from 'lucide-react';
import { buildOfficialCatalogPortalLinks } from './catalogPortalLinks.ts';
import type { LibraryLocale } from './one/libraryTypes.ts';
import {
  EXTERNAL_COPY,
  ExternalRecordCard,
  ExternalSearchError,
  fetchExternalSearch,
  type ExternalRecord,
} from './ExternalBookSearch.tsx';

const HEADING = {
  zh: '开放馆藏',
  en: 'Open Catalogs',
  ar: 'الفهارس المفتوحة',
} as const;

const SUBTITLE = {
  zh: '开放馆藏里搜到的书，可直接导入到我的书架',
  en: 'Found in open catalogs — import straight to your shelf',
  ar: 'كتب من الفهارس المفتوحة — استوردها مباشرة إلى رفّك',
} as const;

// Session cache: same word searched again in this session returns instantly.
const sessionCache = new Map<string, ExternalRecord[]>();

/**
 * External open-catalog results shown under the library main search box.
 * Debounces 450ms, cancels superseded requests, caches per session.
 * Local shelf results render first (in DigitalLibrary); these appear progressively.
 */
export function OpenCatalogResults({
  query,
  locale,
  onImported,
}: {
  query: string;
  locale: LibraryLocale;
  onImported?: () => void;
}) {
  const t = EXTERNAL_COPY[locale];
  const officialPortals = buildOfficialCatalogPortalLinks(query, locale);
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

    const cacheKey = q.toLowerCase();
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
      fetchExternalSearch(q, controller.signal)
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
  }, [query, t.failed, t.loginHint]);

  return (
    <section aria-label={HEADING[locale]} className="space-y-3 pt-2">
      <div className="flex items-center gap-2">
        <Globe className="w-4 h-4 text-[#B8381F]" />
        <h2 className="text-[17px] font-semibold tracking-tight text-[#26292E] dark:text-[#F0ECE5]">
          {HEADING[locale]}
        </h2>
        {searched && !loading && results.length > 0 && (
          <span className="text-[12.5px] text-[#4F555E] dark:text-[#A49E95]">{t.resultsCount(results.length)}</span>
        )}
      </div>
      <p className="text-[12.5px] text-[#4F555E] dark:text-[#9A958C] -mt-1">{SUBTITLE[locale]}</p>

      {officialPortals.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" aria-label={locale === 'ar' ? 'مصادر بحث رسمية إضافية' : locale === 'en' ? 'More official catalog searches' : '更多官方书库搜索'}>
          {officialPortals.map((portal) => (
            <a
              key={portal.id}
              href={portal.href}
              target="_blank"
              rel="noopener noreferrer"
              title={portal.description}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-3 py-1.5 text-[12px] text-[var(--i2-text-secondary)] transition-colors hover:border-[var(--i2-seal)] hover:text-[var(--i2-text)]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>{portal.label}</span>
            </a>
          ))}
        </div>
      )}

      {loading && (
        <p className="flex items-center gap-2 text-[13px] text-[#4F555E] dark:text-[#9A958C]">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B8381F]" />
          {t.searching}
        </p>
      )}
      {error && <p className="text-[13px] text-[#B8381F]">{error}</p>}

      {searched && !loading && !error && results.length === 0 && (
        <p className="text-[13.5px] text-[#4F555E] dark:text-[#9A958C] py-4">{t.noResults}</p>
      )}

      {results.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {results.map(record => (
            <ExternalRecordCard
              key={`${record.source}-${record.id}`}
              record={record}
              locale={locale}
              onImported={onImported}
            />
          ))}
        </div>
      )}
    </section>
  );
}
