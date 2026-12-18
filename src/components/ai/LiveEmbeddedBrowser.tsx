import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ExternalLink,
  FilePlus2,
  Globe,
  Maximize2,
  Minimize2,
  RotateCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { apiUrl } from '../../apiBase.ts';

export interface EmbeddedBrowserTab {
  title: string;
  url: string;
  domain?: string;
  snippet?: string;
}

interface CleanReaderData {
  url: string;
  title: string;
  author?: string;
  readTime?: string;
  content: string;
  headings?: string[];
  links?: string[];
}

interface LiveEmbeddedBrowserProps {
  lang: Language;
  tabs: EmbeddedBrowserTab[];
  activeUrl: string;
  onSelectUrl: (url: string) => void;
  onUpdateTabs?: (tabs: EmbeddedBrowserTab[], activeUrl: string) => void;
  onSendPageToAI?: (payload: { title: string; url: string; content: string }) => void;
  onSaveToCanvas?: (payload: { title: string; url: string; content: string }) => void;
  compact?: boolean;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onClose?: () => void;
}

function normalizeUrlOrSearch(raw: string): { kind: 'url'; value: string } | { kind: 'search'; value: string } {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return { kind: 'url', value: trimmed };
  }
  if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+([/?#].*)?$/.test(trimmed) && !trimmed.includes(' ')) {
    return { kind: 'url', value: `https://${trimmed}` };
  }
  return { kind: 'search', value: trimmed };
}

function extractDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return 'web';
  }
}

export const LiveEmbeddedBrowser: React.FC<LiveEmbeddedBrowserProps> = ({
  lang,
  tabs,
  activeUrl,
  onSelectUrl,
  onUpdateTabs,
  onSendPageToAI,
  onSaveToCanvas,
  compact = false,
  isFullscreen = false,
  onToggleFullscreen,
  onClose,
}) => {
  const isZh = lang === 'zh';
  const [addressInput, setAddressInput] = useState(activeUrl);
  const [viewMode, setViewMode] = useState<'live' | 'reader'>('live');
  const [reloadTick, setReloadTick] = useState(0);
  const [historyStack, setHistoryStack] = useState<string[]>(activeUrl ? [activeUrl] : []);
  const [historyIdx, setHistoryIdx] = useState(activeUrl ? 0 : -1);
  const [iframeLoading, setIframeLoading] = useState(false);
  const [searchingBar, setSearchingBar] = useState(false);
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState<string | null>(null);
  const [readerData, setReaderData] = useState<CleanReaderData | null>(null);
  const [resolvedTitles, setResolvedTitles] = useState<Record<string, string>>({});

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const readerContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setAddressInput(activeUrl);
    if (!activeUrl) return;
    setIframeLoading(true);
    setReaderData(null);
    setReaderError(null);
    setHistoryStack((prev) => {
      const curr = prev[historyIdx];
      if (curr === activeUrl) return prev;
      const sliced = prev.slice(0, historyIdx + 1);
      const next = [...sliced, activeUrl].slice(-25);
      setHistoryIdx(next.length - 1);
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeUrl]);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!ev.data || typeof ev.data !== 'object') return;
      if (ev.data.type === 'one-browser-nav' && typeof ev.data.url === 'string') {
        const nextUrl = ev.data.url.trim();
        if (/^https?:\/\//i.test(nextUrl)) {
          onSelectUrl(nextUrl);
        }
      } else if (ev.data.type === 'one-browser-loaded' && typeof ev.data.url === 'string') {
        setIframeLoading(false);
        if (typeof ev.data.title === 'string' && ev.data.title.trim()) {
          setResolvedTitles((prev) => ({ ...prev, [ev.data.url]: ev.data.title.trim() }));
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onSelectUrl]);

  const loadCleanReader = useCallback(
    async (targetUrl: string): Promise<CleanReaderData | null> => {
      if (!targetUrl) return null;
      setReaderLoading(true);
      setReaderError(null);
      try {
        const res = await fetch(apiUrl('/api/browser/fetch-preview'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: targetUrl }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || (isZh ? '无法提纯此网页正文' : 'Unable to distill page'));
        }
        const parsed: CleanReaderData = {
          url: targetUrl,
          title: data.title || extractDomain(targetUrl),
          author: data.author,
          readTime: data.readTime,
          content: data.content || '',
          headings: Array.isArray(data.headings) ? data.headings : [],
          links: Array.isArray(data.links) ? data.links : [],
        };
        setReaderData(parsed);
        return parsed;
      } catch (err: any) {
        setReaderError(err?.message || (isZh ? '正文提纯失败' : 'Distill failed'));
        return null;
      } finally {
        setReaderLoading(false);
      }
    },
    [isZh]
  );

  useEffect(() => {
    if (viewMode === 'reader' && activeUrl && (!readerData || readerData.url !== activeUrl)) {
      void loadCleanReader(activeUrl);
    }
  }, [viewMode, activeUrl, readerData, loadCleanReader]);

  const handleAddressSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = normalizeUrlOrSearch(addressInput);
    if (!parsed.value) return;
    if (parsed.kind === 'url') {
      const exists = tabs.some((t) => t.url === parsed.value);
      if (!exists && onUpdateTabs) {
        onUpdateTabs(
          [{ title: extractDomain(parsed.value), url: parsed.value, domain: extractDomain(parsed.value) }, ...tabs].slice(0, 8),
          parsed.value
        );
      } else {
        onSelectUrl(parsed.value);
      }
      return;
    }

    setSearchingBar(true);
    try {
      const res = await fetch(
        apiUrl(`/api/browser/search?q=${encodeURIComponent(parsed.value)}&lang=${isZh ? 'zh' : 'en'}`)
      );
      const data = await res.json();
      if (data?.success && Array.isArray(data.results) && data.results.length > 0) {
        const nextTabs: EmbeddedBrowserTab[] = data.results.slice(0, 6).map((r: any) => ({
          title: String(r.title || extractDomain(r.url)),
          url: String(r.url),
          domain: extractDomain(String(r.url)),
          snippet: String(r.snippet || ''),
        }));
        if (onUpdateTabs) {
          onUpdateTabs(nextTabs, nextTabs[0].url);
        } else {
          onSelectUrl(nextTabs[0].url);
        }
      }
    } finally {
      setSearchingBar(false);
    }
  };

  const canBack = historyIdx > 0;
  const canForward = historyIdx >= 0 && historyIdx < historyStack.length - 1;

  const handleBack = () => {
    if (!canBack) return;
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    onSelectUrl(historyStack[nextIdx]);
  };

  const handleForward = () => {
    if (!canForward) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    onSelectUrl(historyStack[nextIdx]);
  };

  const handleReload = () => {
    setIframeLoading(true);
    setReloadTick((t) => t + 1);
    if (viewMode === 'reader' && activeUrl) {
      void loadCleanReader(activeUrl);
    }
  };

  const handleJumpToHeading = (headingText: string) => {
    const container = readerContainerRef.current;
    if (!container) return;
    const norm = headingText.trim().toLowerCase();
    const candidates = container.querySelectorAll('p, h2, h3');
    for (const el of candidates) {
      if (el.textContent && el.textContent.toLowerCase().includes(norm.slice(0, 24))) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        break;
      }
    }
  };

  const proxySrc = useMemo(() => {
    if (!activeUrl) return '';
    return apiUrl(`/api/browser/page?url=${encodeURIComponent(activeUrl)}&_t=${reloadTick}`);
  }, [activeUrl, reloadTick]);

  const activeTitle =
    resolvedTitles[activeUrl] ||
    tabs.find((t) => t.url === activeUrl)?.title ||
    extractDomain(activeUrl);

  return (
    <div
      className={`flex flex-col overflow-hidden bg-[#FFFFFF] dark:bg-[#141518] text-[#111827] dark:text-[#F3F4F6] ${
        compact ? 'rounded-2xl border border-[#E5E7EB] dark:border-[#27272A]' : 'h-full'
      }`}
    >
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#E5E7EB] dark:border-[#27272A] bg-[#F9FAFB] dark:bg-[#111215] px-3 py-2">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={handleBack}
            disabled={!canBack}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] disabled:opacity-30 dark:text-[#9CA3AF] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6] transition-colors"
            title={isZh ? '后退' : 'Back'}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleForward}
            disabled={!canForward}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] disabled:opacity-30 dark:text-[#9CA3AF] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6] transition-colors"
            title={isZh ? '前进' : 'Forward'}
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleReload}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:text-[#9CA3AF] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6] transition-colors"
            title={isZh ? '刷新网页' : 'Reload'}
          >
            <RotateCw className={`h-3.5 w-3.5 ${iframeLoading || searchingBar ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <form onSubmit={(e) => void handleAddressSubmit(e)} className="flex min-w-[150px] flex-1 items-center">
          <div className="relative flex w-full items-center">
            <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#9CA3AF]" />
            <input
              type="text"
              value={addressInput}
              onChange={(e) => setAddressInput(e.target.value)}
              placeholder={isZh ? '输入网址或搜索网页…' : 'Enter URL or search web…'}
              className="h-8 w-full rounded-full border border-[#E5E7EB] dark:border-[#27272A] bg-[#FFFFFF] dark:bg-[#17181C] pl-8 pr-3 text-xs text-[#111827] dark:text-[#F3F4F6] focus:border-[#9CA3AF] focus:outline-none"
            />
          </div>
        </form>

        <div className="flex items-center gap-1">
          <div className="flex items-center rounded-lg bg-[#F3F4F6] dark:bg-[#1E2025] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('live')}
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                viewMode === 'live'
                  ? 'bg-[#FFFFFF] dark:bg-[#27272A] text-[#111827] dark:text-[#F3F4F6] shadow-xs'
                  : 'text-[#6B7280] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
              }`}
            >
              <Globe className="h-3 w-3" />
              <span>{isZh ? '实时网页' : 'Live Web'}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('reader')}
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                viewMode === 'reader'
                  ? 'bg-[#FFFFFF] dark:bg-[#27272A] text-[#111827] dark:text-[#F3F4F6] shadow-xs'
                  : 'text-[#6B7280] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
              }`}
            >
              <BookOpen className="h-3 w-3" />
              <span>{isZh ? '纯净阅读' : 'Reader'}</span>
            </button>
          </div>

          {onSendPageToAI && activeUrl && (
            <button
              type="button"
              onClick={async () => {
                if (readerData && readerData.url === activeUrl) {
                  onSendPageToAI({ title: readerData.title, url: activeUrl, content: readerData.content });
                  return;
                }
                const loaded = await loadCleanReader(activeUrl);
                if (loaded) {
                  onSendPageToAI({ title: loaded.title, url: activeUrl, content: loaded.content });
                }
              }}
              className="hidden h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] dark:border-[#27272A] bg-[#FFFFFF] dark:bg-[#17181C] px-2.5 text-[11px] font-medium text-[#111827] dark:text-[#F3F4F6] hover:bg-[#F3F4F6] dark:hover:bg-[#27272A] sm:inline-flex whitespace-nowrap shrink-0 transition-colors"
              title={isZh ? '引用当前网页继续向 AI 提问' : 'Ask AI about this page'}
            >
              <Sparkles className="h-3 w-3 text-[#2563EB]" />
              <span>{isZh ? '问 AI' : 'Ask AI'}</span>
            </button>
          )}

          {onSaveToCanvas && activeUrl && (
            <button
              type="button"
              onClick={async () => {
                if (readerData && readerData.url === activeUrl) {
                  onSaveToCanvas({ title: readerData.title, url: activeUrl, content: readerData.content });
                  return;
                }
                const loaded = await loadCleanReader(activeUrl);
                if (loaded) {
                  onSaveToCanvas({ title: loaded.title, url: activeUrl, content: loaded.content });
                }
              }}
              className="hidden h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] dark:border-[#27272A] bg-[#FFFFFF] dark:bg-[#17181C] px-2.5 text-[11px] font-medium text-[#111827] dark:text-[#F3F4F6] hover:bg-[#F3F4F6] dark:hover:bg-[#27272A] sm:inline-flex whitespace-nowrap shrink-0 transition-colors"
              title={isZh ? '将提纯网页存入画布以排版和导出' : 'Save clean article to Artifact Canvas'}
            >
              <FilePlus2 className="h-3 w-3 text-[#6B7280]" />
              <span>{isZh ? '存入画布' : 'To Canvas'}</span>
            </button>
          )}

          {activeUrl && (
            <a
              href={activeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:text-[#9CA3AF] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6] transition-colors"
              title={isZh ? '在新标签页打开原站' : 'Open externally'}
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}

          {onToggleFullscreen && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:text-[#9CA3AF] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6] transition-colors"
              title={isFullscreen ? (isZh ? '退出全屏' : 'Exit fullscreen') : (isZh ? '全屏浏览' : 'Fullscreen')}
            >
              {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:text-[#9CA3AF] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6] transition-colors"
              title={isZh ? '收起浏览器' : 'Close browser'}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {tabs.length > 0 && (
        <div className="flex items-center gap-1 overflow-x-auto border-b border-[#E5E7EB] dark:border-[#27272A] bg-[#FFFFFF] dark:bg-[#141518] px-3 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {tabs.map((tab, idx) => {
            const active = tab.url === activeUrl;
            const label = resolvedTitles[tab.url] || tab.title || tab.domain || extractDomain(tab.url);
            return (
              <button
                key={`${tab.url}_${idx}`}
                type="button"
                onClick={() => onSelectUrl(tab.url)}
                className={`inline-flex max-w-[190px] shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] transition-colors ${
                  active
                    ? 'bg-[#F3F4F6] dark:bg-[#27272A] font-medium text-[#111827] dark:text-[#F3F4F6]'
                    : 'text-[#6B7280] dark:text-[#9CA3AF] hover:bg-[#F9FAFB] dark:hover:bg-[#1E2025] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
                }`}
                title={`${label} · ${tab.url}`}
              >
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className={`relative min-h-0 flex-1 ${compact ? 'h-[380px]' : ''}`}>
        {!activeUrl ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center p-6 text-center text-xs text-[#6B7280]">
            <Globe className="mb-2 h-6 w-6 opacity-50" />
            <p>{isZh ? '输入关键词或网址，即可直接查看实时网页' : 'Enter a query or URL to browse live'}</p>
          </div>
        ) : viewMode === 'live' ? (
          <div className="relative h-full w-full bg-white">
            <iframe
              ref={iframeRef}
              key={`${activeUrl}_${reloadTick}`}
              src={proxySrc}
              title={activeTitle}
              onLoad={() => setIframeLoading(false)}
              className="h-full w-full border-0 bg-white"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            />
          </div>
        ) : (
          <div ref={readerContainerRef} className="h-full overflow-y-auto bg-[#FFFFFF] dark:bg-[#0D0E10] p-5 sm:p-7">
            <div className="mx-auto max-w-[65ch]">
              {readerLoading ? (
                <p className="text-xs text-[#6B7280]">{isZh ? '正在提纯网页正文内容…' : 'Distilling webpage content…'}</p>
              ) : readerError ? (
                <div className="rounded-xl border border-[#E5E7EB] dark:border-[#27272A] bg-[#F9FAFB] dark:bg-[#17181C] p-5 text-xs">
                  <p className="font-medium text-[#111827] dark:text-[#F3F4F6]">{readerError}</p>
                  <p className="mt-1.5 text-[#6B7280]">
                    {isZh ? '可切换回「实时网页」或在新标签页查看原站。' : 'Switch back to Live Web or open externally.'}
                  </p>
                </div>
              ) : readerData ? (
                <article className="space-y-4">
                  <div className="border-b border-[#E5E7EB] dark:border-[#27272A] pb-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B7280]">
                      <span>{extractDomain(readerData.url)}</span>
                      {readerData.author && (
                        <>
                          <span>·</span>
                          <span>{readerData.author}</span>
                        </>
                      )}
                      {readerData.readTime && (
                        <>
                          <span>·</span>
                          <span>{readerData.readTime}</span>
                        </>
                      )}
                    </div>
                    <h2 className="mt-1.5 text-lg font-semibold leading-snug">{readerData.title}</h2>
                  </div>

                  {readerData.headings && readerData.headings.length > 0 && (
                    <div className="rounded-xl bg-[#F7F7F8] dark:bg-[#17181C] px-3.5 py-2.5">
                      <p className="mb-1.5 text-[11px] font-medium text-[#6B7280]">
                        {isZh ? '文章结构目录' : 'Outline'}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {readerData.headings.slice(0, 8).map((hd, hIdx) => (
                          <button
                            key={hIdx}
                            type="button"
                            onClick={() => handleJumpToHeading(hd)}
                            className="rounded-lg bg-[#FFFFFF] dark:bg-[#23252C] px-2 py-1 text-left text-[11px] text-[#374151] dark:text-[#D1D5DB] hover:bg-[#ECECEE] dark:hover:bg-[#27272A]"
                          >
                            {hd}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-3 text-[15px] leading-[1.7] text-[#111827] dark:text-[#F3F4F6]">
                    {readerData.content.split('\n\n').map((p, idx) => (
                      <p key={idx}>{p}</p>
                    ))}
                  </div>

                  {readerData.links && readerData.links.length > 0 && (
                    <div className="border-t border-[#E5E7EB] dark:border-[#27272A] pt-4">
                      <p className="mb-2 text-xs font-medium text-[#6B7280]">
                        {isZh ? '相关页面链接' : 'Links on page'}
                      </p>
                      <div className="grid gap-1.5">
                        {readerData.links.slice(0, 8).map((lnk, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              setViewMode('live');
                              onSelectUrl(lnk);
                            }}
                            className="truncate rounded-lg border border-[#E5E7EB] dark:border-[#27272A] bg-[#F9FAFB] dark:bg-[#17181C] px-3 py-2 text-left text-xs hover:bg-[#F3F4F6] dark:hover:bg-[#27272A]"
                          >
                            {lnk}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </article>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
