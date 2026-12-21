import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CircleAlert,
  Compass,
  Globe2,
  Home,
  Keyboard,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import '../styles/tokens.css';
import '../styles/search.css';
import '../styles/origin.css';
import '../styles/browser.css';

export interface OneWebPageProps {
  lang?: string;
  onNavigateTab?: (tab: string) => void;
}

/**
 * ONE BROWSER — one remote Chromium viewport.
 * This interface intentionally does not render fake tabs, bookmarks or downloads:
 * the current server contract exposes one remote session and screenshot-based actions.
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

/** URLs open directly; search terms go to the configured Bing search route. */
export function resolveAddress(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^[^\s]+\.[^\s]{2,}(\/\S*)?$/.test(value) && !value.includes(' ')) {
    return 'https://' + value;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
  return 'https://www.bing.com/search?q=' + encodeURIComponent(value) + '&setlang=zh-Hans';
}

type Session = { url: string; title: string; screenshot: string | null };

export function OneWebPage({ lang, onNavigateTab }: OneWebPageProps) {
  const uiLang = lang === 'ar' ? 'ar' : lang === 'en' ? 'en' : 'zh';
  const isZh = uiLang === 'zh';
  const isAr = uiLang === 'ar';
  const copy = {
    brandSub: isZh ? 'REMOTE WEB WORKSPACE' : isAr ? 'مساحة تصفح بعيدة' : 'REMOTE WEB WORKSPACE',
    remote: isZh ? '远程 Chromium' : isAr ? 'كروميوم عن بُعد' : 'REMOTE CHROMIUM',
    ready: isZh ? '待命' : isAr ? 'جاهز' : 'READY',
    opening: isZh ? '正在执行' : isAr ? 'قيد التنفيذ' : 'WORKING',
    connected: isZh ? '页面已打开' : isAr ? 'الصفحة مفتوحة' : 'PAGE OPEN',
    goHome: isZh ? '返回 ONE' : isAr ? 'العودة إلى ONE' : 'Back to ONE',
    back: isZh ? '后退' : isAr ? 'رجوع' : 'Back',
    forward: isZh ? '前进' : isAr ? 'تقدم' : 'Forward',
    reload: isZh ? '刷新' : isAr ? 'تحديث' : 'Reload',
    addressLabel: isZh ? '地址与网页搜索' : isAr ? 'عنوان الموقع والبحث' : 'Address and web search',
    addressPlaceholder: isZh ? '输入网址，或搜索网页内容' : isAr ? 'أدخل عنوان موقع أو كلمات للبحث' : 'Enter a URL or search the web',
    open: isZh ? '打开' : isAr ? 'افتح' : 'Open',
    viewport: isZh ? '远程页面视口' : isAr ? 'نافذة الصفحة البعيدة' : 'REMOTE PAGE VIEWPORT',
    emptyTitle: isZh ? '从一个地址开始' : isAr ? 'ابدأ بعنوان' : 'Start with an address',
    emptyText: isZh ? '输入网站地址直接访问，或输入关键词搜索。页面会在远程 Chromium 中打开。' : isAr ? 'أدخل عنوان موقع لفتحه أو كلمات للبحث. ستُفتح الصفحة داخل كروميوم البعيد.' : 'Enter a website to open it, or search for a phrase. The page runs in remote Chromium.',
    page: isZh ? '当前页面' : isAr ? 'الصفحة الحالية' : 'CURRENT PAGE',
    pageEmpty: isZh ? '尚未打开网页' : isAr ? 'لم تُفتح صفحة بعد' : 'No page open',
    controls: isZh ? '浏览操作' : isAr ? 'عناصر التحكم' : 'BROWSER CONTROLS',
    clickHint: isZh ? '点击网页画面中的链接或输入框，操作结果会返回一张新页面图像。' : isAr ? 'انقر على الروابط أو حقول الإدخال في صورة الصفحة، وستعود صورة محدثة بعد كل إجراء.' : 'Click links or fields in the page image. Each action returns a refreshed screenshot.',
    scrollUp: isZh ? '向上滚动' : isAr ? 'تمرير لأعلى' : 'Scroll up',
    scrollDown: isZh ? '向下滚动' : isAr ? 'تمرير لأسفل' : 'Scroll down',
    type: isZh ? '向网页输入文字' : isAr ? 'اكتب في الصفحة' : 'TYPE INTO PAGE',
    typeHint: isZh ? '先点击网页中的输入框，再在这里输入' : isAr ? 'انقر أولاً على حقل داخل الصفحة ثم اكتب هنا' : 'Click a field in the page first, then type here',
    send: isZh ? '发送文字并回车' : isAr ? 'إرسال النص والضغط على Enter' : 'Send text and press Enter',
    noPage: isZh ? '打开网页后可使用这些操作。' : isAr ? 'افتح صفحة لاستخدام عناصر التحكم.' : 'Open a page to use these controls.',
    working: isZh ? '正在更新远程页面…' : isAr ? 'جارٍ تحديث الصفحة البعيدة…' : 'Updating remote page…',
    viewNote: isZh ? '单个远程会话 · 390 × 844 视口' : isAr ? 'جلسة بعيدة واحدة · نافذة 390 × 844' : 'SINGLE REMOTE SESSION · 390 × 844 VIEWPORT',
    help: isZh ? '这是远程网页视口，不是实时视频流。点击、滚动和输入会触发页面更新。' : isAr ? 'هذه نافذة ويب بعيدة وليست بث فيديو مباشراً. يؤدي النقر والتمرير والكتابة إلى تحديث الصفحة.' : 'This is a remote web viewport, not a live video stream. Click, scroll and type actions request a new screenshot.',
    errorFallback: isZh ? '网页操作失败，请重试。' : isAr ? 'تعذر تنفيذ الإجراء. حاول مرة أخرى.' : 'The browser action failed. Please retry.',
    retry: isZh ? '重试打开' : isAr ? 'إعادة المحاولة' : 'Try again',
    secure: isZh ? '安全地址栏' : isAr ? 'شريط عنوان آمن' : 'ADDRESS BAR',
  };

  const [address, setAddress] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typeText, setTypeText] = useState('');
  const imgRef = useRef<HTMLImageElement | null>(null);
  const addressRef = useRef<HTMLInputElement | null>(null);
  const startedRef = useRef(false);

  const currentHost = useMemo(() => {
    const value = session?.url || '';
    if (!value) return '';
    try {
      return new URL(value).host;
    } catch {
      return value;
    }
  }, [session?.url]);

  const applySession = useCallback((data: { session?: Session }) => {
    if (!data.session) return;
    setSession(data.session);
    setAddress(data.session.url);
    try {
      window.history.replaceState({}, '', '/web?url=' + encodeURIComponent(data.session.url));
    } catch {
      // Address sync is best effort.
    }
  }, []);

  const open = useCallback(async (raw: string) => {
    const target = resolveAddress(raw);
    if (!target) {
      setError(isZh ? '请输入有效网址或搜索词。' : isAr ? 'أدخل عنواناً صالحاً أو كلمات للبحث.' : 'Enter a valid URL or search phrase.');
      return;
    }
    setLoading(true);
    setError(null);
    setTypeText('');
    try {
      const response = await fetch('/api/remote-browser/open', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: target }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.ok) throw new Error(data?.error || 'HTTP ' + response.status);
      applySession(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.errorFallback);
    } finally {
      setLoading(false);
    }
  }, [applySession, copy.errorFallback, isAr, isZh]);

  const act = useCallback(async (actions: unknown[]) => {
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
        void open(session.url);
        return;
      }
      if (!response.ok || !data?.ok) throw new Error(data?.error || 'HTTP ' + response.status);
      applySession(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.errorFallback);
    } finally {
      setLoading(false);
    }
  }, [applySession, copy.errorFallback, loading, open, session]);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const start = initialUrl();
    if (start) void open(start);
  }, [open]);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        addressRef.current?.focus();
        addressRef.current?.select();
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, []);

  const onTapShot = (event: React.MouseEvent<HTMLImageElement>) => {
    const img = imgRef.current;
    if (!img || loading) return;
    const rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = ((event.clientX - rect.left) / rect.width) * VIEWPORT.width;
    const y = ((event.clientY - rect.top) / rect.height) * VIEWPORT.height;
    void act([{ type: 'clickAt', x, y }, { type: 'waitMs' }]);
  };

  const handleTypeSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = typeText.trim();
    if (!value || !session || loading) return;
    void act([
      { type: 'typeText', text: value.slice(0, 500) },
      { type: 'press', key: 'Enter' },
      { type: 'waitMs' },
    ]);
    setTypeText('');
  };

  const statusText = loading ? copy.opening : session ? copy.connected : copy.ready;
  const pageTitle = session?.title || copy.pageEmpty;

  return (
    <div className="one-search one-browser-studio" dir={isAr ? 'rtl' : undefined} aria-busy={loading}>
      <style>{''}</style>
      <header className="ob-header">
        <div className="ob-brand">
          <div className="ob-brand-mark" aria-hidden="true"><Globe2 size={19} strokeWidth={1.7} /></div>
          <div className="ob-brand-copy">
            <div className="ob-brand-name">ONE BROWSER</div>
            <div className="ob-brand-sub">{copy.brandSub}</div>
          </div>
        </div>
        <div className="ob-header-meta">
          <div className="ob-engine-status" role="status" aria-live="polite">
            <span className={'ob-engine-dot' + (loading ? ' is-loading' : session ? ' is-ready' : '')} />
            <span>{copy.remote}</span>
            <span aria-hidden="true">/</span>
            <span>{statusText}</span>
          </div>
          <button type="button" className="ob-home-btn" onClick={() => onNavigateTab?.('globe')} aria-label={copy.goHome} title={copy.goHome}>
            <Home size={15} />
            {copy.goHome}
          </button>
        </div>
      </header>

      <div className="ob-address-wrap">
        <div className="ob-nav-group" aria-label={copy.controls}>
          <button type="button" className="ob-icon-btn" disabled={!session || loading} onClick={() => void act([{ type: 'back' }, { type: 'waitMs' }])} aria-label={copy.back} title={copy.back}>
            <ArrowLeft className="ob-mirror-icon" size={17} />
          </button>
          <button type="button" className="ob-icon-btn" disabled={!session || loading} onClick={() => void act([{ type: 'forward' }, { type: 'waitMs' }])} aria-label={copy.forward} title={copy.forward}>
            <ArrowRight className="ob-mirror-icon" size={17} />
          </button>
          <button type="button" className="ob-icon-btn" disabled={!session || loading} onClick={() => void act([{ type: 'reload' }, { type: 'waitMs' }])} aria-label={copy.reload} title={copy.reload}>
            <RefreshCw size={16} />
          </button>
        </div>
        <form className="ob-address-form" role="search" aria-label={copy.addressLabel} onSubmit={(event) => { event.preventDefault(); void open(address); }}>
          <LockKeyhole className="ob-address-icon" size={14} aria-label={copy.secure} />
          <input
            ref={addressRef}
            className="ob-address-input"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder={copy.addressPlaceholder}
            aria-label={copy.addressLabel}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          {address && (
            <button type="button" className="ob-clear-btn" onClick={() => setAddress('')} aria-label={isZh ? '清空地址' : 'Clear address'}>
              <X size={14} />
            </button>
          )}
        </form>
        <button type="button" className="ob-submit" disabled={loading || !address.trim()} onClick={() => void open(address)}>
          <Compass size={15} />
          {copy.open}
        </button>
      </div>

      {error && (
        <div className="ob-error" role="alert">
          <CircleAlert size={16} />
          <span>{error}</span>
          {address.trim() && <button type="button" className="ob-tool-btn" onClick={() => void open(address)} disabled={loading}>{copy.retry}</button>}
        </div>
      )}

      <main className="ob-main-grid">
        <section className="ob-stage" aria-label={copy.viewport}>
          <div className="ob-stage-content">
            <div className="ob-viewport-frame">
              <div className="ob-viewport-screen">
                {session?.screenshot ? (
                  <img
                    ref={imgRef}
                    className={'ob-screenshot' + (loading ? ' is-loading' : '')}
                    src={session.screenshot}
                    alt={session.title || session.url}
                    onClick={onTapShot}
                    draggable={false}
                    title={copy.clickHint}
                  />
                ) : (
                  <div className="ob-empty">
                    <div className="ob-empty-mark"><Globe2 size={25} strokeWidth={1.4} /></div>
                    <div className="ob-empty-kicker">ONE / REMOTE WEB</div>
                    <div className="ob-empty-title">{copy.emptyTitle}</div>
                    <p className="ob-empty-text">{copy.emptyText}</p>
                  </div>
                )}
                {loading && (
                  <div className="ob-loading-mask" role="status" aria-live="polite">
                    <LoaderCircle size={21} />
                    <span>{copy.working}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
          <div className="ob-viewport-caption">{copy.viewNote}</div>
        </section>

        <aside className="ob-side-panel" aria-label={copy.controls}>
          <section className="ob-page-info">
            <div className="ob-panel-kicker">{copy.page}</div>
            <div className="ob-page-title">{pageTitle}</div>
            <div className="ob-page-url">{currentHost || (session?.url ?? '')}</div>
          </section>

          <section className="ob-panel-section">
            <div className="ob-panel-heading">
              <span>{copy.controls}</span>
              <span className="ob-shortcut">390 × 844</span>
            </div>
            <p className="ob-panel-note">{copy.clickHint}</p>
            <div className="ob-tools-grid">
              <button type="button" className="ob-tool-btn" disabled={!session || loading} onClick={() => void act([{ type: 'scroll', dy: -660 }])}>
                <ArrowUp size={15} />{copy.scrollUp}
              </button>
              <button type="button" className="ob-tool-btn" disabled={!session || loading} onClick={() => void act([{ type: 'scroll', dy: 660 }])}>
                <ArrowDown size={15} />{copy.scrollDown}
              </button>
            </div>
          </section>

          <section className="ob-panel-section">
            <div className="ob-panel-heading"><span>{copy.type}</span><Keyboard size={15} /></div>
            <form className="ob-type-form" onSubmit={handleTypeSubmit}>
              <input
                className="ob-type-input"
                value={typeText}
                onChange={(event) => setTypeText(event.target.value)}
                placeholder={copy.typeHint}
                aria-label={copy.typeHint}
                disabled={!session || loading}
                maxLength={500}
              />
              <button type="submit" className="ob-type-submit" disabled={!session || loading || !typeText.trim()} aria-label={copy.send} title={copy.send}>
                <Send size={15} />
              </button>
            </form>
          </section>

          <div className="ob-panel-foot">
            <div className="ob-panel-kicker">REMOTE SESSION / VPS</div>
            <p>{copy.help}</p>
          </div>
        </aside>
      </main>

      {loading && (
        <div className="ob-status-line" role="status" aria-live="polite">
          <Activity size={14} />
          <span>{copy.working}</span>
        </div>
      )}
    </div>
  );
}

export default OneWebPage;
