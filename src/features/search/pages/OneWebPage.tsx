import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Code2,
  Compass,
  ExternalLink,
  GitBranch,
  Globe,
  Loader2,
  RotateCw,
  Search,
  Star,
  Video,
  X,
} from 'lucide-react';
import { isExcludedBookLike, isExcludedText } from '../../../utils/contentExclusion.ts';

export interface OneWebPageProps {
  lang?: string;
  onNavigateTab?: (tab: string) => void;
}

type SearchEngineId = 'web' | 'github' | 'wiki' | 'google' | 'arxiv' | 'youtube';

interface GitHubRepoHit {
  id: number;
  full_name: string;
  description: string | null;
  html_url: string;
  stargazers_count: number;
  language: string | null;
  updated_at: string;
}

interface WikiHit {
  pageid: number;
  title: string;
  snippet: string;
  url: string;
}

const VIEWPORT = { width: 390, height: 844 };

function initialUrl(): string {
  const params = new URLSearchParams(window.location.search);
  let storedUrl = '';
  try {
    storedUrl = sessionStorage.getItem('one-web-prefill') || '';
    if (storedUrl) sessionStorage.removeItem('one-web-prefill');
  } catch {}
  return params.get('url') || storedUrl;
}

function isLikelyUrl(raw: string): boolean {
  const v = raw.trim();
  if (/^https?:\/\//i.test(v)) return true;
  return /^[^\s]+\.[^\s]{2,}(\/\S*)?$/.test(v) && !v.includes(' ');
}

export function resolveAddress(raw: string, engine: SearchEngineId = 'web'): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (isLikelyUrl(value)) return `https://${value}`;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
  switch (engine) {
    case 'google':
      return `https://www.google.com/search?q=${encodeURIComponent(value)}`;
    case 'github':
      return `https://github.com/search?q=${encodeURIComponent(value)}&type=repositories`;
    case 'wiki':
      return `https://zh.wikipedia.org/w/index.php?search=${encodeURIComponent(value)}`;
    case 'arxiv':
      return `https://arxiv.org/search/?query=${encodeURIComponent(value)}&searchtype=all`;
    case 'youtube':
      return `https://www.youtube.com/results?search_query=${encodeURIComponent(value)}`;
    default:
      return `https://www.bing.com/search?q=${encodeURIComponent(value)}&setlang=zh-Hans`;
  }
}

type RemoteSession = { url: string; title: string; screenshot: string | null };

const SPEED_DIALS: Array<{ title: string; sub: string; url: string; badge: string }> = [
  { title: 'GitHub 开源宇宙', sub: '全球代码、AI 项目与开源库', url: 'https://github.com/trending', badge: 'GITHUB' },
  { title: 'Google 全网检索', sub: '全球信息与知识门户', url: 'https://www.google.com', badge: 'GOOGLE' },
  { title: 'Wikipedia 维基百科', sub: '全语种百科与词条', url: 'https://zh.wikipedia.org', badge: 'WIKI' },
  { title: 'arXiv 前沿论文', sub: 'AI、物理与计算机最新预印本', url: 'https://arxiv.org/list/cs.AI/recent', badge: 'ARXIV' },
  { title: 'Hacker News', sub: '硅谷极客与前沿科技热点', url: 'https://news.ycombinator.com', badge: 'TECH' },
  { title: 'Stack Overflow', sub: '全球开发者问答库', url: 'https://stackoverflow.com', badge: 'DEV' },
  { title: 'Cambridge Dictionary', sub: '剑桥权威英汉与音标词典', url: 'https://dictionary.cambridge.org', badge: 'STUDY' },
  { title: 'YouTube', sub: '全球教程、演讲与视频', url: 'https://www.youtube.com', badge: 'VIDEO' },
];

export function OneWebPage({ lang }: OneWebPageProps) {
  const uiLang = lang === 'ar' ? 'ar' : lang === 'en' ? 'en' : 'zh';
  const zh = uiLang === 'zh';

  const [engine, setEngine] = useState<SearchEngineId>('web');
  const [address, setAddress] = useState('');
  const [activeUrl, setActiveUrl] = useState('');
  const [renderMode, setRenderMode] = useState<'idle' | 'remote' | 'proxy' | 'results'>('idle');
  const [session, setSession] = useState<RemoteSession | null>(null);
  const [proxyTick, setProxyTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typeText, setTypeText] = useState('');

  // Live API Discovery results (GitHub + Wikipedia instant cards)
  const [ghResults, setGhResults] = useState<GitHubRepoHit[]>([]);
  const [wikiResults, setWikiResults] = useState<WikiHit[]>([]);
  const [searchingApis, setSearchingApis] = useState(false);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const startedRef = useRef(false);

  const applySession = useCallback((data: { session?: RemoteSession }) => {
    if (!data.session) return;
    setSession(data.session);
    setActiveUrl(data.session.url);
    setAddress(data.session.url);
    setRenderMode('remote');
    try {
      window.history.replaceState({}, '', `/web?url=${encodeURIComponent(data.session.url)}`);
    } catch {}
  }, []);

  const openUrlInBrowser = useCallback(
    async (targetUrl: string) => {
      setLoading(true);
      setError(null);
      setActiveUrl(targetUrl);
      setAddress(targetUrl);
      try {
        const response = await fetch('/api/remote-browser/open', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: targetUrl }),
        });
        const data = await response.json().catch(() => ({}));
        if (response.ok && data?.ok && data?.session) {
          applySession(data);
          return;
        }
        // Seamless automatic fallback to live interactive server-proxied iframe (/api/browser/page)
        // so EVERY user can browse real pages immediately with zero 403 dead-ends!
        setSession(null);
        setRenderMode('proxy');
        setProxyTick((n) => n + 1);
      } catch {
        setSession(null);
        setRenderMode('proxy');
        setProxyTick((n) => n + 1);
      } finally {
        setLoading(false);
      }
    },
    [applySession],
  );

  const runLiveApiDiscovery = useCallback(async (query: string, targetEngine: SearchEngineId) => {
    const clean = query.trim();
    if (!clean || isLikelyUrl(clean) || isExcludedText(clean)) {
      setGhResults([]);
      setWikiResults([]);
      return;
    }
    setSearchingApis(true);
    try {
      const wantGh = targetEngine === 'github' || targetEngine === 'web' || targetEngine === 'google';
      const wantWiki = targetEngine === 'wiki' || targetEngine === 'web' || targetEngine === 'google';
      const [ghRes, wikiRes] = await Promise.allSettled([
        wantGh
          ? fetch(
              `https://api.github.com/search/repositories?q=${encodeURIComponent(clean)}&sort=stars&order=desc&per_page=8`,
            ).then((r) => (r.ok ? r.json() : null))
          : Promise.resolve(null),
        wantWiki
          ? fetch(
              `https://${/[\u4e00-\u9fff]/.test(clean) ? 'zh' : 'en'}.wikipedia.org/w/api.php?action=query&list=search&srlimit=6&format=json&origin=*&srsearch=${encodeURIComponent(clean)}`,
            ).then((r) => (r.ok ? r.json() : null))
          : Promise.resolve(null),
      ]);

      if (ghRes.status === 'fulfilled' && Array.isArray(ghRes.value?.items)) {
        setGhResults(
          ghRes.value.items
            .filter((it: any) => !isExcludedBookLike({ name: it?.full_name, description: it?.description, url: it?.html_url }))
            .slice(0, 8),
        );
      } else {
        setGhResults([]);
      }

      if (wikiRes.status === 'fulfilled' && Array.isArray(wikiRes.value?.query?.search)) {
        const langPrefix = /[\u4e00-\u9fff]/.test(clean) ? 'zh' : 'en';
        setWikiResults(
          wikiRes.value.query.search
            .map((item: any) => ({
              pageid: Number(item.pageid),
              title: String(item.title || ''),
              snippet: String(item.snippet || '').replace(/<[^>]+>/g, ''),
              url: `https://${langPrefix}.wikipedia.org/wiki/${encodeURIComponent(String(item.title || ''))}`,
            }))
            .filter((w: WikiHit) => !isExcludedBookLike({ title: w.title, snippet: w.snippet, url: w.url }))
            .slice(0, 6),
        );
      } else {
        setWikiResults([]);
      }
    } catch {
      setGhResults([]);
      setWikiResults([]);
    } finally {
      setSearchingApis(false);
    }
  }, []);

  const handleGo = useCallback(
    async (raw: string, overrideEngine?: SearchEngineId) => {
      const activeEng = overrideEngine || engine;
      const trimmed = raw.trim();
      if (!trimmed) return;

      // Direct URL -> open immediately inside True Browser!
      if (isLikelyUrl(trimmed)) {
        setGhResults([]);
        setWikiResults([]);
        const target = resolveAddress(trimmed, activeEng);
        if (target) await openUrlInBrowser(target);
        return;
      }

      // GitHub or Wikipedia search -> show rich instant API cards FIRST + allow 1-click open inside True Browser!
      if (activeEng === 'github' || activeEng === 'wiki') {
        setRenderMode('results');
        setActiveUrl(resolveAddress(trimmed, activeEng) || '');
        await runLiveApiDiscovery(trimmed, activeEng);
        return;
      }

      // General / Google / arXiv / YouTube -> fire live GitHub+Wiki discovery in parallel AND open real search page!
      const target = resolveAddress(trimmed, activeEng);
      void runLiveApiDiscovery(trimmed, activeEng);
      if (target) {
        await openUrlInBrowser(target);
      }
    },
    [engine, openUrlInBrowser, runLiveApiDiscovery],
  );

  const act = useCallback(
    async (actions: unknown[]) => {
      if (loading || !session) return;
      setLoading(true);
      setError(null);
      try {
        const response = await fetch('/api/remote-browser/act', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ actions, url: session.url }),
        });
        const data = await response.json().catch(() => ({}));
        if (response.status === 409 && session.url) {
          setLoading(false);
          void openUrlInBrowser(session.url);
          return;
        }
        if (!response.ok || !data?.ok) throw new Error(data?.error || `HTTP ${response.status}`);
        applySession(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : zh ? '操作失败，请重试。' : 'Action failed.');
      } finally {
        setLoading(false);
      }
    },
    [applySession, loading, openUrlInBrowser, session, zh],
  );

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const start = initialUrl();
    if (start) {
      setAddress(start);
      void handleGo(start);
    }
  }, [handleGo]);

  const onTapShot = (event: React.MouseEvent<HTMLImageElement>) => {
    const img = imgRef.current;
    if (!img || loading) return;
    const rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = ((event.clientX - rect.left) / rect.width) * VIEWPORT.width;
    const y = ((event.clientY - rect.top) / rect.height) * VIEWPORT.height;
    void act([{ type: 'clickAt', x, y }, { type: 'waitMs' }]);
  };

  const proxyIframeSrc = activeUrl ? `/api/browser/page?url=${encodeURIComponent(activeUrl)}&_t=${proxyTick}` : '';

  const ENGINES: Array<{ id: SearchEngineId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'web', label: zh ? '全网直搜' : 'Web', icon: Compass },
    { id: 'github', label: 'GitHub', icon: GitBranch },
    { id: 'google', label: 'Google', icon: Globe },
    { id: 'wiki', label: zh ? '维基百科' : 'Wiki', icon: BookOpen },
    { id: 'arxiv', label: 'arXiv', icon: Code2 },
    { id: 'youtube', label: 'YouTube', icon: Video },
  ];

  return (
    <div dir={uiLang === 'ar' ? 'rtl' : 'ltr'} className="min-h-[calc(100dvh-var(--one-topbar-h,54px))] w-full bg-transparent text-[var(--ink-primary)] px-4 sm:px-8 py-5">
      <div className="mx-auto max-w-[1160px] space-y-5">
        {/* Apple Safari Pro Frosted Omnibox Header */}
        <div className="apple-pro-glass rounded-[20px] p-3.5 sm:p-4 space-y-3">
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              void handleGo(address);
            }}
            className="flex items-center gap-2"
          >
            <div className="relative flex-1 min-w-0 flex items-center">
              <Search className="w-4 h-4 text-[var(--accent-brass)] absolute left-3.5 pointer-events-none" />
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder={
                  zh
                    ? '搜 GitHub 开源项目、Google、维基百科、arXiv，或输入任意网址直达…'
                    : 'Search GitHub, Google, Wikipedia, arXiv, or enter any URL…'
                }
                autoComplete="off"
                spellCheck={false}
                className="w-full h-11 pl-10 pr-9 rounded-full bg-black/35 border border-white/10 focus:border-[var(--accent-brass)] text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] outline-none transition-colors"
              />
              {address && (
                <button
                  type="button"
                  onClick={() => {
                    setAddress('');
                    setRenderMode('idle');
                    setSession(null);
                    setActiveUrl('');
                    setGhResults([]);
                    setWikiResults([]);
                  }}
                  aria-label="清空"
                  className="absolute right-3 w-5 h-5 rounded-full flex items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={loading || !address.trim()}
              className="h-11 px-5 rounded-full bg-[var(--accent-brass)] text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] text-[13px] font-medium transition-all cursor-pointer disabled:opacity-45 shrink-0 inline-flex items-center gap-1.5"
            >
              {loading || searchingApis ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
              <span>{zh ? '直达' : 'Go'}</span>
            </button>
          </form>

          {/* Apple Segmented Multi-Engine Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="apple-pro-segmented inline-flex flex-wrap items-center gap-1 rounded-full p-1">
              {ENGINES.map((item) => {
                const Icon = item.icon;
                const active = engine === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setEngine(item.id);
                      if (address.trim()) void handleGo(address, item.id);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] transition-all cursor-pointer ${
                      active
                        ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] font-medium'
                        : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <Icon className="w-3 h-3" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            {activeUrl && (
              <div className="flex items-center gap-1.5">
                {renderMode === 'proxy' && (
                  <button
                    type="button"
                    onClick={() => setProxyTick((n) => n + 1)}
                    className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--hairline-strong)] px-2.5 text-[11px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
                  >
                    <RotateCw className="w-3 h-3" />
                    <span>{zh ? '刷新' : 'Reload'}</span>
                  </button>
                )}
                <a
                  href={activeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--hairline-strong)] px-2.5 text-[11px] text-[var(--ink-stone)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)]"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>{zh ? '新窗口打开' : 'External'}</span>
                </a>
              </div>
            )}
          </div>
        </div>

        {error && (
          <div className="rounded-[12px] border border-[var(--accent-vermilion)]/40 bg-[var(--accent-vermilion)]/10 px-4 py-2.5 text-[13px] text-[var(--ink-primary)]">
            {error}
          </div>
        )}

        {/* LIVE GITHUB & WIKIPEDIA INSTANT KNOWLEDGE CARDS (Like Google + GitHub Combined!) */}
        {(ghResults.length > 0 || wikiResults.length > 0) && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {ghResults.length > 0 && (
              <section className={`${wikiResults.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-2.5`}>
                <div className="flex items-center justify-between px-1">
                  <span className="atelier-mono text-[10.5px] uppercase tracking-[0.16em] text-[var(--accent-brass)]">
                    GITHUB LIVE REPOSITORIES · 开源项目直达
                  </span>
                  <span className="atelier-mono text-[10.5px] text-[var(--ink-archive)]">{ghResults.length} hits</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {ghResults.map((repo) => (
                    <button
                      key={repo.id}
                      type="button"
                      onClick={() => void openUrlInBrowser(repo.html_url)}
                      className="apple-pro-card group rounded-[14px] p-3.5 text-left transition-all hover:-translate-y-0.5 cursor-pointer flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-medium text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] truncate">
                            {repo.full_name}
                          </span>
                          <span className="inline-flex items-center gap-1 atelier-mono text-[10.5px] text-[var(--accent-brass)] shrink-0">
                            <Star className="w-3 h-3 fill-current" />
                            {repo.stargazers_count >= 1000
                              ? `${(repo.stargazers_count / 1000).toFixed(1)}k`
                              : repo.stargazers_count}
                          </span>
                        </div>
                        <p className="mt-1.5 text-[11.5px] leading-relaxed text-[var(--ink-stone)] line-clamp-2">
                          {repo.description || 'GitHub Open Source Repository'}
                        </p>
                      </div>
                      <div className="mt-2.5 pt-2 border-t border-[var(--hairline)] flex items-center justify-between text-[10.5px] text-[var(--ink-archive)]">
                        <span>{repo.language || 'Code'}</span>
                        <span className="text-[var(--accent-brass)]">在真浏览器打开 →</span>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {wikiResults.length > 0 && (
              <section className={`${ghResults.length > 0 ? 'lg:col-span-5' : 'lg:col-span-12'} space-y-2.5`}>
                <div className="flex items-center justify-between px-1">
                  <span className="atelier-mono text-[10.5px] uppercase tracking-[0.16em] text-[var(--accent-brass)]">
                    WIKIPEDIA KNOWLEDGE · 百科速查
                  </span>
                </div>
                <div className="space-y-2">
                  {wikiResults.map((hit) => (
                    <button
                      key={hit.pageid}
                      type="button"
                      onClick={() => void openUrlInBrowser(hit.url)}
                      className="apple-pro-card w-full rounded-[14px] p-3.5 text-left transition-all hover:-translate-y-0.5 cursor-pointer"
                    >
                      <div className="text-[13.5px] font-medium text-[var(--ink-primary)] hover:text-[var(--accent-brass)]">
                        {hit.title}
                      </div>
                      <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--ink-stone)] line-clamp-2">
                        {hit.snippet}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* IDLE SPEED DIAL LANDING */}
        {renderMode === 'idle' && ghResults.length === 0 && wikiResults.length === 0 && (
          <section className="space-y-3.5 pt-2">
            <div className="flex items-center justify-between px-1">
              <span className="atelier-mono text-[10.5px] uppercase tracking-[0.18em] text-[var(--accent-brass)]">
                ONE TRUE BROWSER · 全球开放入口（全员开放）
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {SPEED_DIALS.map((site) => (
                <button
                  key={site.url}
                  type="button"
                  onClick={() => void openUrlInBrowser(site.url)}
                  className="apple-pro-card group rounded-[16px] p-4 text-left transition-all hover:-translate-y-0.5 cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <span className="atelier-mono text-[9.5px] tracking-[0.14em] text-[var(--accent-brass)]">
                      {site.badge}
                    </span>
                    <Globe className="w-3.5 h-3.5 text-[var(--ink-archive)] group-hover:text-[var(--accent-brass)]" />
                  </div>
                  <div className="mt-2.5 atelier-serif-zh text-[15px] font-medium text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] transition-colors">
                    {site.title}
                  </div>
                  <p className="mt-1 text-[11.5px] text-[var(--ink-stone)] line-clamp-1">{site.sub}</p>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* REAL CHROMIUM REMOTE VIEWPORT */}
        {renderMode === 'remote' && session?.screenshot && (
          <div className="apple-pro-glass rounded-[18px] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button type="button" disabled={loading} onClick={() => void act([{ type: 'back' }, { type: 'waitMs' }])} className="h-8 px-3 rounded-full border border-white/10 text-[12px] text-[var(--ink-primary)] hover:border-[var(--accent-brass)] cursor-pointer inline-flex items-center gap-1">
                  <ArrowLeft className="w-3.5 h-3.5" />{zh ? '后退' : 'Back'}
                </button>
                <button type="button" disabled={loading} onClick={() => void act([{ type: 'reload' }, { type: 'waitMs' }])} className="h-8 px-3 rounded-full border border-white/10 text-[12px] text-[var(--ink-primary)] hover:border-[var(--accent-brass)] cursor-pointer inline-flex items-center gap-1">
                  <RotateCw className="w-3.5 h-3.5" />{zh ? '刷新' : 'Reload'}
                </button>
                <button type="button" disabled={loading} onClick={() => void act([{ type: 'scroll', dy: 520 }, { type: 'waitMs' }])} className="h-8 px-3 rounded-full border border-white/10 text-[12px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer">
                  {zh ? '向下翻页' : 'Scroll Down'}
                </button>
                <button type="button" disabled={loading} onClick={() => void act([{ type: 'scroll', dy: -520 }, { type: 'waitMs' }])} className="h-8 px-3 rounded-full border border-white/10 text-[12px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer">
                  {zh ? '向上翻页' : 'Scroll Up'}
                </button>
              </div>
              <form
                className="flex items-center gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!typeText.trim()) return;
                  const txt = typeText;
                  setTypeText('');
                  void act([{ type: 'typeText', text: txt }, { type: 'press', key: 'Enter' }, { type: 'waitMs' }]);
                }}
              >
                <input
                  value={typeText}
                  onChange={(e) => setTypeText(e.target.value)}
                  placeholder={zh ? '在网页焦点处输入文字并回车…' : 'Type into page…'}
                  className="h-8 px-3 rounded-full bg-black/40 border border-white/10 text-[12px] text-[var(--ink-primary)] outline-none focus:border-[var(--accent-brass)]"
                />
                <button type="submit" disabled={loading || !typeText.trim()} className="h-8 px-3 rounded-full bg-[var(--accent-brass)] text-[var(--i2-on-brand)] text-[12px] font-medium cursor-pointer disabled:opacity-45">
                  {zh ? '发送' : 'Send'}
                </button>
              </form>
            </div>
            <div className="flex justify-center">
              <img
                ref={imgRef}
                src={session.screenshot}
                alt={session.title || session.url}
                onClick={onTapShot}
                className="max-w-[440px] w-full rounded-[14px] border border-white/10 cursor-pointer shadow-2xl"
                style={{ opacity: loading ? 0.6 : 1 }}
              />
            </div>
          </div>
        )}

        {/* LIVE INTERACTIVE PROXIED BROWSER IFRAME (Instant Full-Width Web View for ALL Users!) */}
        {renderMode === 'proxy' && proxyIframeSrc && (
          <div className="apple-pro-glass overflow-hidden rounded-[18px]">
            <iframe
              key={proxyIframeSrc}
              src={proxyIframeSrc}
              title={activeUrl}
              className="w-full h-[72vh] min-h-[540px] border-0 bg-white"
              sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
            />
          </div>
        )}
      </div>
    </div>
  );
}
