import React, { useState } from 'react';
import '../styles/tokens.css';
import '../styles/search.css';
import '../styles/origin.css';
import { ReaderView } from '../components/ReaderView';

export interface OneWebPageProps {
  lang?: string;
  onNavigateTab?: (tab: string) => void;
}

type BrowserLocation = {
  url: string;
  title: string;
  documentId?: string;
};

function initialLocation(): BrowserLocation {
  const params = new URLSearchParams(window.location.search);
  let storedUrl = '';
  try {
    storedUrl = sessionStorage.getItem('one-web-prefill') || '';
    if (storedUrl) sessionStorage.removeItem('one-web-prefill');
  } catch {
    // The URL parameter remains the fallback.
  }
  const url = params.get('url') || storedUrl;
  return {
    url,
    title: params.get('title') || (url ? domainOf(url) : ''),
    documentId: params.get('doc') || undefined,
  };
}

function domainOf(url: string): string {
  try { return new URL(url).hostname; } catch { return url; }
}

function normalizeAddress(input: string): { kind: 'url'; url: string } | { kind: 'search'; query: string } | { kind: 'invalid' } {
  const raw = input.trim();
  if (!raw) return { kind: 'invalid' };

  let candidate = raw;
  if (!/^https?:\/\//i.test(candidate) && /^[^\s]+\.[^\s]{2,}(\/\S*)?(\?\S*)?(#\S*)?$/.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return { kind: 'url', url: parsed.toString() };
    }
  } catch {
    // Natural-language input is sent to ONE Search below.
  }

  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return { kind: 'invalid' };
  return { kind: 'search', query: raw };
}

/**
 * ONE Browser keeps the page chrome intentionally quiet: one address/search field,
 * then the actual page. A URL opens in the isolated original-page viewer; keywords
 * move to ONE Search. Search, reading and crawling engines remain separate services.
 */
export function OneWebPage({ lang, onNavigateTab }: OneWebPageProps) {
  const uiLang = lang === 'ar' ? 'ar' : lang === 'en' ? 'en' : 'zh';
  const [page, setPage] = useState<BrowserLocation>(initialLocation);
  const [address, setAddress] = useState(() => initialLocation().url);

  const navigate = (raw: string) => {
    const destination = normalizeAddress(raw);
    if (destination.kind === 'invalid') return;
    if (destination.kind === 'search') {
      window.location.assign(`/search?q=${encodeURIComponent(destination.query)}`);
      return;
    }

    const next = { url: destination.url, title: domainOf(destination.url) };
    setPage(next);
    setAddress(next.url);
    window.history.replaceState({}, '', `/web?url=${encodeURIComponent(next.url)}`);
  };

  return (
    <div className="one-search" dir={uiLang === 'ar' ? 'rtl' : undefined}>
      <div
        className="one-search-inner os-web"
        style={{ paddingTop: 12, minHeight: 'calc(100dvh - var(--one-topbar-h, 0px))' }}
      >
        <form
          className="os-addr-form"
          role="search"
          aria-label={uiLang === 'zh' ? '地址和网页搜索' : 'Address and web search'}
          onSubmit={(event) => {
            event.preventDefault();
            navigate(address);
          }}
        >
          <input
            className="os-addr-input"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder={
              uiLang === 'zh'
                ? '输入网址，或搜索你想了解的内容'
                : uiLang === 'ar'
                  ? 'أدخل عنوان موقع أو ابحث عما تريد'
                  : 'Enter a website or search the web'
            }
            aria-label={uiLang === 'zh' ? '输入网址或搜索' : 'Enter a website or search'}
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <button type="submit" className="sr-only">
            {uiLang === 'zh' ? '打开' : 'Go'}
          </button>
        </form>

        {page.url && (
          <ReaderView
            key={page.url}
            url={page.url}
            title={page.title}
            documentId={page.documentId}
            lang={uiLang}
            onNavigateTab={onNavigateTab}
          />
        )}
      </div>
    </div>
  );
}

export default OneWebPage;
