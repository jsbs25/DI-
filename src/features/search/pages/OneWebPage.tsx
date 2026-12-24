import React, { useCallback, useEffect, useRef, useState } from 'react';
import '../styles/tokens.css';
import '../styles/search.css';
import '../styles/origin.css';

export interface OneWebPageProps {
  lang?: string;
  onNavigateTab?: (tab: string) => void;
}

/**
 * ONE 通用浏览器（Boss 2026-12-13 定版：像 Chrome 一样）。
 * - 地址栏输入网址：直接打开原网页。
 * - 地址栏输入关键词：打开搜索引擎结果页（Bing；VPS 出口实测 Google 弹机器人
 *   验证、DuckDuckGo 拦截，Bing 稳定），点结果在同一浏览器里打开目标页，
 *   例如搜 YouTube 能点开 YouTube。
 * - 页面由 VPS 真 Chromium 运行，截图回传，点画面即点网页；
 *   一步一图，不是实时视频流。只供 001/002 私人空间，普通人接口 403。
 * ONE SEARCH 自有搜索保留在 /search，不在此页。
 */

const VIEWPORT = { width: 390, height: 844 };

function initialUrl(): string {
  const params = new URLSearchParams(window.location.search);
  let storedUrl = '';
  try {
    storedUrl = sessionStorage.getItem('one-web-prefill') || '';
    if (storedUrl) sessionStorage.removeItem('one-web-prefill');
  } catch {
    // URL parameter remains the fallback.
  }
  return params.get('url') || storedUrl;
}

/** 网址直达；关键词转 Bing 结果页（与首页搜索框同一行为）。 */
export function resolveAddress(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^[^\s]+\.[^\s]{2,}(\/\S*)?$/.test(value) && !value.includes(' ')) {
    return `https://${value}`;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
  return `https://www.bing.com/search?q=${encodeURIComponent(value)}&setlang=zh-Hans`;
}

type Session = { url: string; title: string; screenshot: string | null };

export function OneWebPage({ lang }: OneWebPageProps) {
  const uiLang = lang === 'ar' ? 'ar' : lang === 'en' ? 'en' : 'zh';
  const zh = uiLang === 'zh';
  const [address, setAddress] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typeText, setTypeText] = useState('');
  const imgRef = useRef<HTMLImageElement | null>(null);
  const startedRef = useRef(false);

  const applySession = useCallback((data: { session?: Session }) => {
    if (!data.session) return;
    setSession(data.session);
    setAddress(data.session.url);
    try {
      window.history.replaceState({}, '', `/web?url=${encodeURIComponent(data.session.url)}`);
    } catch { /* history is best-effort */ }
  }, []);

  const open = useCallback(async (raw: string) => {
    const target = resolveAddress(raw);
    if (!target) {
      setError(zh ? '请输入网址或搜索词。' : 'Enter a website or search terms.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/remote-browser/open', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: target }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.ok) throw new Error(data?.error || `HTTP ${response.status}`);
      applySession(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : (zh ? '网页打开失败，请重试。' : 'Failed to open page.'));
    } finally {
      setLoading(false);
    }
  }, [applySession, zh]);

  const act = useCallback(async (actions: unknown[]) => {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/remote-browser/act', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actions, url: session?.url || '' }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 409 && session?.url) {
        // 会话过期（单槽被巡检/AI 顶掉等）：自动重开当前页，不让用户干瞪眼
        setLoading(false);
        void open(session.url);
        return;
      }
      if (!response.ok || !data?.ok) throw new Error(data?.error || `HTTP ${response.status}`);
      applySession(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : (zh ? '操作失败，请重试。' : 'Action failed.'));
    } finally {
      setLoading(false);
    }
  }, [applySession, loading, open, session, zh]);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const start = initialUrl();
    if (start) void open(start);
  }, [open]);

  const onTapShot = (event: React.MouseEvent<HTMLImageElement>) => {
    const img = imgRef.current;
    if (!img || loading) return;
    const rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = ((event.clientX - rect.left) / rect.width) * VIEWPORT.width;
    const y = ((event.clientY - rect.top) / rect.height) * VIEWPORT.height;
    void act([{ type: 'clickAt', x, y }, { type: 'waitMs' }]);
  };

  const btn: React.CSSProperties = {
    minHeight: 44, padding: '0 14px', borderRadius: 999,
    border: '1px solid var(--os-border, #ddd)', background: 'var(--os-surface, #fff)',
    color: 'var(--os-text, #111)', fontSize: 14, cursor: 'pointer',
  };

  return (
    <div className="one-search" dir={uiLang === 'ar' ? 'rtl' : undefined}>
      <div className="one-search-inner os-web" style={{ paddingTop: 12, minHeight: 'calc(100dvh - var(--one-topbar-h, 0px))' }}>
        <form
          className="os-addr-form"
          role="search"
          aria-label={zh ? '地址和网页搜索' : 'Address and web search'}
          onSubmit={(event) => { event.preventDefault(); void open(address); }}
        >
          <input
            className="os-addr-input"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder={zh ? '输入网址，或搜索任何东西…' : uiLang === 'ar' ? 'أدخل عنوان موقع أو ابحث…' : 'Enter a website or search anything…'}
            aria-label={zh ? '输入网址或搜索' : 'Enter a website or search'}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <button
            type="submit"
            disabled={loading || !address.trim()}
            style={{ minHeight: 44, padding: '0 18px', borderRadius: 999, border: 'none', background: 'var(--os-seal, #1D4ED8)', color: '#fff', fontSize: 14, fontWeight: 600, cursor: 'pointer', opacity: loading || !address.trim() ? 0.5 : 1 }}
          >
            {zh ? '打开' : 'Go'}
          </button>
        </form>

        {error && (
          <p role="alert" style={{ marginTop: 12, fontSize: 14, color: 'var(--os-seal, #1D4ED8)' }}>{error}</p>
        )}
        {loading && (
          <p role="status" style={{ marginTop: 12, fontSize: 14 }}>{zh ? '正在打开…' : 'Loading…'}</p>
        )}

        {!session && !loading && !error && (
          <p style={{ marginTop: 16, fontSize: 14, opacity: 0.75 }}>
            {zh ? '像 Chrome 一样：输入网址直接打开，输入关键词搜索，点结果打开页面。' : 'Like Chrome: enter a URL to open it, or keywords to search.'}
          </p>
        )}

        {session?.screenshot && (
          <img
            ref={imgRef}
            src={session.screenshot}
            alt={session.title || session.url}
            onClick={onTapShot}
            style={{ width: '100%', marginTop: 12, borderRadius: 12, border: '1px solid var(--os-border, #ddd)', cursor: 'pointer', opacity: loading ? 0.6 : 1 }}
          />
        )}

        {session && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
              <button type="button" style={btn} disabled={loading} onClick={() => void act([{ type: 'back' }, { type: 'waitMs' }])}>{zh ? '后退' : 'Back'}</button>
              <button type="button" style={btn} disabled={loading} onClick={() => void act([{ type: 'forward' }, { type: 'waitMs' }])}>{zh ? '前进' : 'Forward'}</button>
              <button type="button" style={btn} disabled={loading} onClick={() => void act([{ type: 'reload' }, { type: 'waitMs' }])}>{zh ? '刷新' : 'Reload'}</button>
              <button type="button" style={btn} disabled={loading} onClick={() => void act([{ type: 'scroll', dy: -600 }])}>{zh ? '上滑' : 'Scroll up'}</button>
              <button type="button" style={btn} disabled={loading} onClick={() => void act([{ type: 'scroll', dy: 600 }])}>{zh ? '下滑' : 'Scroll down'}</button>
            </div>
            <form
              style={{ display: 'flex', gap: 8, marginTop: 8 }}
              onSubmit={(event) => {
                event.preventDefault();
                if (!typeText) return;
                void act([{ type: 'typeText', text: typeText }, { type: 'press', key: 'Enter' }, { type: 'waitMs' }]);
                setTypeText('');
              }}
            >
              <input
                value={typeText}
                onChange={(event) => setTypeText(event.target.value)}
                placeholder={zh ? '先点中页面里的输入框，再在这里打字回车' : 'Tap a field in the page, then type here'}
                aria-label={zh ? '在页面里打字' : 'Type into page'}
                style={{ flex: 1, minHeight: 44, padding: '0 14px', borderRadius: 999, border: '1px solid var(--os-border, #ddd)', fontSize: 14 }}
              />
              <button type="submit" style={btn} disabled={loading || !typeText}>{zh ? '回车' : 'Enter'}</button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

export default OneWebPage;
