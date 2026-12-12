import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../styles/tokens.css';
import '../styles/search.css';
import '../styles/origin.css';
import {
  ArrowLeft, ArrowRight, BookOpen, Bookmark, BookmarkCheck, Languages,
  Library, Plus, RotateCw, Share2, Sparkles, X,
} from 'lucide-react';
import { ReaderView } from '../components/ReaderView';
import { SaveToLibraryDialog } from '../components/SaveToLibraryDialog';
import { loadBookmarks, saveBookmarks } from '../services/originApi';
import type { ReaderMode, SaveToLibraryInput, WebBookmark, WebTab } from '../types';

type UiLang = 'zh' | 'en' | 'ar';

export interface OneWebPageProps {
  lang?: string;
  onNavigateTab?: (tab: string) => void;
}

function toUiLang(lang?: string): UiLang {
  return lang === 'ar' ? 'ar' : lang === 'en' ? 'en' : 'zh';
}

let tabSeq = 0;
function newTab(url = '', title = '', documentId?: string): WebTab {
  tabSeq += 1;
  return {
    id: `tab-${Date.now()}-${tabSeq}`,
    url,
    title: title || url,
    documentId,
    history: url ? [url] : [],
    historyIndex: url ? 0 : -1,
  };
}

/** 地址栏输入归一化：网址直接开；非网址当搜索词去 ONE SEARCH。 */
function normalizeAddress(input: string): { kind: 'url'; url: string } | { kind: 'search'; query: string } {
  const raw = input.trim();
  if (/^https?:\/\//i.test(raw)) return { kind: 'url', url: raw };
  if (/^[^\s]+\.[^\s]{2,}(\/\S*)?$/.test(raw) && !raw.includes(' ')) {
    return { kind: 'url', url: `https://${raw}` };
  }
  return { kind: 'search', query: raw };
}

function domainOf(url: string): string {
  try { return new URL(url).hostname; } catch { return url; }
}

/**
 * ONE WEB（/web）：内置浏览面。
 * 网页版如实评估：不用 iframe 作主架构冒充真浏览器——当前端只能安全内嵌
 * 允许内嵌的站点（sandbox 最小权限、不带凭据）；不允许内嵌的站点明示并给原站入口。
 * 真浏览器（WKWebView/WebView/Chromium 运行时）是原生端的事，网页版不假装。
 * 默认 ORIGINAL 原网页，阅读/翻译/理解由用户主动切换。
 */
export function OneWebPage({ lang, onNavigateTab }: OneWebPageProps) {
  const uiLang = toUiLang(lang);
  const zh = uiLang === 'zh';
  const [tabs, setTabs] = useState<WebTab[]>(() => {
    const params = new URLSearchParams(window.location.search);
    const urlParam = params.get('url') ?? '';
    let storedUrl = '';
    try {
      storedUrl = sessionStorage.getItem('one-web-prefill') || '';
      if (storedUrl) sessionStorage.removeItem('one-web-prefill');
    } catch { /* direct /web?url= remains the fallback */ }
    const url = urlParam || storedUrl;
    const title = params.get('title') ?? '';
    const doc = params.get('doc') ?? undefined;
    return [newTab(url, title, doc)];
  });
  const [activeId, setActiveId] = useState<string>(() => tabs[0].id);
  const [address, setAddress] = useState<string>(() => tabs[0].url);
  const [mode, setMode] = useState<ReaderMode>('original');
  const [frameKey, setFrameKey] = useState(0);
  const [bookmarks, setBookmarks] = useState<WebBookmark[]>(loadBookmarks);
  const [saveInitial, setSaveInitial] = useState<(Partial<SaveToLibraryInput> & { url: string; title: string }) | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const addressRef = useRef<HTMLInputElement>(null);

  const active = useMemo(
    () => tabs.find((t) => t.id === activeId) ?? tabs[0],
    [tabs, activeId],
  );

  useEffect(() => { setAddress(active?.url ?? ''); }, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { saveBookmarks(bookmarks); }, [bookmarks]);

  const updateTab = useCallback((id: string, patch: Partial<WebTab>) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const navigate = useCallback((input: string) => {
    const target = normalizeAddress(input);
    if (target.kind === 'search') {
      window.location.href = `/search?q=${encodeURIComponent(target.query)}`;
      return;
    }
    setTabs((prev) => prev.map((t) => {
      if (t.id !== activeId) return t;
      const history = [...t.history.slice(0, t.historyIndex + 1), target.url];
      return { ...t, url: target.url, title: domainOf(target.url), documentId: undefined, history, historyIndex: history.length - 1 };
    }));
    setAddress(target.url);
    setMode('original');
  }, [activeId]);

  const goHistory = useCallback((delta: number) => {
    if (!active) return;
    const nextIndex = active.historyIndex + delta;
    if (nextIndex < 0 || nextIndex >= active.history.length) return;
    const url = active.history[nextIndex];
    updateTab(active.id, { historyIndex: nextIndex, url, title: domainOf(url), documentId: undefined });
    setAddress(url);
    setMode('original');
  }, [active, updateTab]);

  const addTab = useCallback((url = '', title = '') => {
    const tab = newTab(url, title);
    setTabs((prev) => [...prev, tab]);
    setActiveId(tab.id);
    setMode('original');
    window.setTimeout(() => addressRef.current?.focus(), 50);
  }, []);

  const closeTab = useCallback((id: string) => {
    setTabs((prev) => {
      if (prev.length <= 1) return [newTab()];
      const idx = prev.findIndex((t) => t.id === id);
      const next = prev.filter((t) => t.id !== id);
      if (id === activeId) setActiveId(next[Math.max(0, idx - 1)].id);
      return next;
    });
  }, [activeId]);

  const isBookmarked = active?.url ? bookmarks.some((b) => b.url === active.url) : false;
  const toggleBookmark = () => {
    if (!active?.url) return;
    setBookmarks((prev) => isBookmarked
      ? prev.filter((b) => b.url !== active.url)
      : [{ url: active.url, title: active.title || active.url, at: Date.now() }, ...prev]);
  };

  const share = async () => {
    if (!active?.url) return;
    const payload = { title: active.title || active.url, url: active.url };
    try {
      if (navigator.share) {
        await navigator.share(payload);
        return;
      }
      await navigator.clipboard.writeText(active.url);
      setShareNote(zh ? '链接已复制' : 'Link copied');
    } catch {
      setShareNote(zh ? '分享取消或失败' : 'Share cancelled');
    }
    window.setTimeout(() => setShareNote(null), 2600);
  };

  const openSave = () => {
    if (!active?.url) return;
    const isPdf = /\.pdf($|\?)/i.test(active.url);
    setSaveInitial({
      url: active.url,
      title: active.title || active.url,
      source: domainOf(active.url),
      kind: isPdf ? 'pdf' : 'website',
    });
  };

  return (
    <div className="one-search" dir={uiLang === 'ar' ? 'rtl' : undefined}>
      <div className="one-search-inner os-web">
        <header style={{ paddingTop: 18 }}>
          <div className="os-brand">
            <span className="os-brand-word" style={{ fontSize: 30 }}>
              ONE<span className="os-seal-dot" aria-hidden="true" />
            </span>
            <span className="os-brand-sub">Web</span>
          </div>
          <p className="os-tagline" style={{ fontSize: 13 }}>
            {zh
              ? '网页版浏览面：能安全内嵌的站在这里打开；不允许内嵌的站会明说，并给打开原站。默认原网页，阅读/翻译/理解你主动点。'
              : 'Web browsing surface: sites that allow safe embedding open here; others are labelled honestly with a link to the original. Original page by default.'}
          </p>
        </header>

        <div className="os-web-tabs" role="tablist" aria-label={zh ? '标签页' : 'Tabs'}>
          {tabs.map((tab) => (
            <span
              key={tab.id}
              role="tab"
              aria-selected={tab.id === activeId}
              tabIndex={0}
              className="os-web-tab"
              onClick={() => { setActiveId(tab.id); setMode('original'); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveId(tab.id);
                  setMode('original');
                }
              }}
            >
              <span className="os-web-tab-title">{tab.title || (zh ? '新标签' : 'New tab')}</span>
              <button
                type="button"
                className="os-web-tab-close"
                aria-label={zh ? '关闭标签' : 'Close tab'}
                onClick={(e) => { e.stopPropagation(); closeTab(tab.id); }}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </span>
          ))}
          <button type="button" className="os-tool-btn" onClick={() => addTab()} aria-label={zh ? '新标签' : 'New tab'}>
            <Plus size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="os-addr-bar">
          <button
            type="button" className="os-tool-btn"
            aria-label={zh ? '后退' : 'Back'}
            disabled={!active || active.historyIndex <= 0}
            onClick={() => goHistory(-1)}
          >
            <ArrowLeft size={17} aria-hidden="true" />
          </button>
          <button
            type="button" className="os-tool-btn"
            aria-label={zh ? '前进' : 'Forward'}
            disabled={!active || active.historyIndex >= active.history.length - 1}
            onClick={() => goHistory(1)}
          >
            <ArrowRight size={17} aria-hidden="true" />
          </button>
          <button
            type="button" className="os-tool-btn"
            aria-label={zh ? '刷新' : 'Reload'}
            disabled={!active?.url}
            onClick={() => setFrameKey((k) => k + 1)}
          >
            <RotateCw size={16} aria-hidden="true" />
          </button>
          <form
            className="os-addr-form"
            onSubmit={(e) => { e.preventDefault(); if (address.trim()) navigate(address); }}
          >
            <input
              ref={addressRef}
              className="os-addr-input"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder={zh ? '输入网址，或搜索词去 ONE SEARCH…' : 'Enter a URL, or search with ONE SEARCH…'}
              aria-label={zh ? '地址栏' : 'Address bar'}
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            <button type="submit" className="os-tool-btn" disabled={!address.trim()}>
              {zh ? '打开' : 'Go'}
            </button>
          </form>
        </div>

        <div className="os-toolbar" style={{ marginTop: 10 }}>
          <button
            type="button" className="os-tool-btn"
            aria-pressed={isBookmarked}
            disabled={!active?.url}
            onClick={toggleBookmark}
          >
            {isBookmarked
              ? <BookmarkCheck size={15} aria-hidden="true" />
              : <Bookmark size={15} aria-hidden="true" />}
            {zh ? '收藏' : 'Bookmark'}
          </button>
          <button type="button" className="os-tool-btn" disabled={!active?.url} onClick={() => void share()}>
            <Share2 size={15} aria-hidden="true" />
            {zh ? '分享' : 'Share'}
          </button>
          <button
            type="button" className="os-tool-btn"
            aria-pressed={mode === 'reader'}
            disabled={!active?.url}
            onClick={() => setMode(mode === 'reader' ? 'original' : 'reader')}
          >
            <BookOpen size={15} aria-hidden="true" />
            {zh ? '阅读模式' : 'Reader'}
          </button>
          <button
            type="button" className="os-tool-btn"
            aria-pressed={mode === 'translate'}
            disabled={!active?.url}
            onClick={() => setMode(mode === 'translate' ? 'original' : 'translate')}
          >
            <Languages size={15} aria-hidden="true" />
            {zh ? '翻译' : 'Translate'}
          </button>
          <button
            type="button" className="os-tool-btn"
            aria-pressed={mode === 'understand'}
            disabled={!active?.url}
            onClick={() => setMode(mode === 'understand' ? 'original' : 'understand')}
          >
            <Sparkles size={15} aria-hidden="true" />
            {zh ? 'AI 理解' : 'AI'}
          </button>
          <button type="button" className="os-tool-btn" disabled={!active?.url} onClick={openSave}>
            <Library size={15} aria-hidden="true" />
            {zh ? '存书库' : 'Save'}
          </button>
          {shareNote && <span role="status" style={{ fontSize: 13, color: 'var(--os-text-2)' }}>{shareNote}</span>}
        </div>

        {bookmarks.length > 0 && (
          <div className="os-bookmarks" aria-label={zh ? '收藏（本机）' : 'Bookmarks (this device)'}>
            {bookmarks.slice(0, 12).map((b) => (
              <button
                key={b.url}
                type="button"
                className="os-bookmark"
                title={b.url}
                onClick={() => navigate(b.url)}
              >
                <Bookmark size={13} aria-hidden="true" />
                <span>{b.title}</span>
              </button>
            ))}
          </div>
        )}

        {active?.url ? (
          <ReaderView
            key={active.id}
            url={active.url}
            title={active.title}
            documentId={active.documentId}
            lang={uiLang}
            mode={mode}
            onModeChange={setMode}
            frameKey={frameKey}
            onNavigateTab={onNavigateTab}
          />
        ) : (
          <div className="os-web-viewport">
            <div className="os-web-empty">
              <p>{zh ? '在上方地址栏输入网址打开，或输入搜索词去 ONE SEARCH。' : 'Enter a URL above, or type keywords to search with ONE SEARCH.'}</p>
              <p style={{ fontSize: 13 }}>
                {zh
                  ? '收藏保存在这台设备上；存书库则存进你登录账号的书库，两者分开。'
                  : 'Bookmarks stay on this device; Save to Library stores in your account library.'}
              </p>
            </div>
          </div>
        )}

        <p className="os-footer-note">
          {zh
            ? '安全边界：内嵌页运行在最小权限沙箱里，不带 ONE 登录态、令牌与用户数据；需要登录的网站请打开原站。真浏览器运行时（原生 WebView/Chromium）不在网页版假装。'
            : 'Safety: embedded pages run in a least-privilege sandbox without ONE login, tokens or user data. A real browser runtime is not faked on the web.'}
        </p>
      </div>

      {saveInitial && (
        <SaveToLibraryDialog initial={saveInitial} lang={uiLang} onClose={() => setSaveInitial(null)} />
      )}
    </div>
  );
}

export default OneWebPage;
