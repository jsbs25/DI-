import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Home,
  Keyboard,
  LoaderCircle,
  MoreHorizontal,
  RotateCw,
  X,
} from 'lucide-react';
import { SafariAddressBar } from '../components/SafariAddressBar';
import { SafariStartPage } from '../components/SafariStartPage';
import {
  SafariAddFavoriteModal,
  SafariMoreMenu,
  SafariPageKeyboardSheet,
} from '../components/SafariActionPanels';
import {
  createFavoriteItem,
  extractDisplayDomain,
  isFavoriteUrl,
  loadFavorites,
  loadRecentVisits,
  normalizeUrlKey,
  pushRecentVisit,
  saveFavorites,
  saveRecentVisits,
  type FavoriteSite,
  type RecentVisit,
} from '../services/browserStorage';

export interface OneWebPageProps {
  lang?: string;
  onNavigateTab?: (tab: string) => void;
}

const VIEWPORT = { width: 390, height: 844 };

function initialUrl(): string {
  if (typeof window === 'undefined') return '';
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

/** 网址直达；关键词转搜索引擎结果页。 */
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
type TapRipple = { id: number; xPct: number; yPct: number };

export function OneWebPage({ lang }: OneWebPageProps) {
  const uiLang: 'zh' | 'en' | 'ar' = lang === 'ar' ? 'ar' : lang === 'en' ? 'en' : 'zh';
  const zh = uiLang === 'zh';
  const ar = uiLang === 'ar';

  const [address, setAddress] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [viewMode, setViewMode] = useState<'start' | 'page'>('start');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastAttemptedTarget, setLastAttemptedTarget] = useState<string | null>(null);

  const [favorites, setFavorites] = useState<FavoriteSite[]>(() => loadFavorites());
  const [recentVisits, setRecentVisits] = useState<RecentVisit[]>(() => loadRecentVisits());
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [addFavoriteOpen, setAddFavoriteOpen] = useState(false);
  const [tapRipple, setTapRipple] = useState<TapRipple | null>(null);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const desktopInputRef = useRef<HTMLInputElement | null>(null);
  const mobileInputRef = useRef<HTMLInputElement | null>(null);
  const startedRef = useRef(false);

  const applySession = useCallback((data: { session?: Session }) => {
    if (!data.session) return;
    const nextSession = data.session;
    setSession(nextSession);
    setViewMode('page');
    setAddress(nextSession.url);
    setRecentVisits((prev) => pushRecentVisit(prev, nextSession.url, nextSession.title || extractDisplayDomain(nextSession.url)));
    try {
      window.history.replaceState({}, '', `/web?url=${encodeURIComponent(nextSession.url)}`);
    } catch {
      // History update is best-effort.
    }
  }, []);

  const open = useCallback(async (raw: string) => {
    const target = resolveAddress(raw);
    if (!target) {
      setError(zh ? '请输入有效网址或搜索词。' : ar ? 'أدخل رابطاً صالحاً أو كلمة بحث.' : 'Enter a valid website or search terms.');
      return;
    }
    setLastAttemptedTarget(target);
    setAddress(target);
    setLoading(true);
    setError(null);
    setMoreMenuOpen(false);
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
      setError(
        err instanceof Error
          ? err.message
          : zh ? '网页暂时无法打开，请稍后重试。' : ar ? 'تعذّر فتح الصفحة، حاول مجدداً.' : 'Unable to open this page. Please try again.',
      );
    } finally {
      setLoading(false);
    }
  }, [applySession, ar, zh]);

  const act = useCallback(async (actions: unknown[]) => {
    if (loading || !session) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/remote-browser/act', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actions, url: session.url || '' }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 409 && session.url) {
        setLoading(false);
        void open(session.url);
        return;
      }
      if (!response.ok || !data?.ok) throw new Error(data?.error || `HTTP ${response.status}`);
      applySession(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : zh ? '页面操作失败，请重试。' : ar ? 'فشلت العملية، حاول مجدداً.' : 'Action failed. Please try again.',
      );
    } finally {
      setLoading(false);
    }
  }, [applySession, ar, loading, open, session, zh]);

  const closeRemoteSession = useCallback(() => {
    setSession(null);
    setViewMode('start');
    setAddress('');
    setKeyboardOpen(false);
    setError(null);
    try {
      window.history.replaceState({}, '', '/web');
    } catch {
      // Ignore history errors.
    }
    void fetch('/api/remote-browser/stop', {
      method: 'POST',
      credentials: 'same-origin',
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const start = initialUrl();
    if (start) {
      setViewMode('page');
      void open(start);
    }
  }, [open]);

  // Global Safari shortcuts: Cmd/Ctrl+L or '/' focuses address bar; Esc closes popovers
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        const isDesktop = window.matchMedia('(min-width: 768px)').matches;
        const target = isDesktop ? desktopInputRef.current : mobileInputRef.current;
        target?.focus();
        target?.select();
        return;
      }
      if (
        event.key === '/' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !(document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement)
      ) {
        event.preventDefault();
        const isDesktop = window.matchMedia('(min-width: 768px)').matches;
        const target = isDesktop ? desktopInputRef.current : mobileInputRef.current;
        target?.focus();
        return;
      }
      if (event.key === 'Escape') {
        setMoreMenuOpen(false);
        setKeyboardOpen(false);
        setAddFavoriteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const onTapShot = (event: React.MouseEvent<HTMLImageElement>) => {
    const img = imgRef.current;
    if (!img || loading) return;
    const rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const relX = (event.clientX - rect.left) / rect.width;
    const relY = (event.clientY - rect.top) / rect.height;
    const x = relX * VIEWPORT.width;
    const y = relY * VIEWPORT.height;

    const rippleId = Date.now();
    setTapRipple({ id: rippleId, xPct: relX * 100, yPct: relY * 100 });
    window.setTimeout(() => {
      setTapRipple((prev) => (prev?.id === rippleId ? null : prev));
    }, 520);

    void act([{ type: 'clickAt', x, y }, { type: 'waitMs' }]);
  };

  const isViewingPage = viewMode === 'page' && Boolean(session);
  const activeUrl = isViewingPage ? session?.url : undefined;
  const isCurrentFavorited = Boolean(activeUrl && isFavoriteUrl(favorites, activeUrl));

  const handleToggleFavorite = () => {
    if (!session?.url) return;
    const key = normalizeUrlKey(session.url);
    if (isFavoriteUrl(favorites, session.url)) {
      const next = favorites.filter((item) => normalizeUrlKey(item.url) !== key);
      setFavorites(next);
      saveFavorites(next);
    } else {
      const created = createFavoriteItem(session.title || extractDisplayDomain(session.url), session.url);
      const next = [...favorites, created];
      setFavorites(next);
      saveFavorites(next);
    }
  };

  const handleAddFavorite = (title: string, url: string) => {
    const key = normalizeUrlKey(url);
    const filtered = favorites.filter((item) => normalizeUrlKey(item.url) !== key);
    const next = [...filtered, createFavoriteItem(title, url)];
    setFavorites(next);
    saveFavorites(next);
  };

  const handleRemoveFavorite = (id: string) => {
    const next = favorites.filter((item) => item.id !== id);
    setFavorites(next);
    saveFavorites(next);
  };

  const handleRemoveRecent = (url: string) => {
    const key = normalizeUrlKey(url);
    const next = recentVisits.filter((item) => normalizeUrlKey(item.url) !== key);
    setRecentVisits(next);
    saveRecentVisits(next);
  };

  const handleClearRecent = () => {
    setRecentVisits([]);
    saveRecentVisits([]);
  };

  const goStartPage = () => {
    setViewMode('start');
    setKeyboardOpen(false);
    setMoreMenuOpen(false);
    setError(null);
  };

  const navIconBtnClass =
    'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--i2-text-secondary)] transition-colors hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-30';

  const mobileIconBtnClass =
    'flex h-10 min-w-[44px] items-center justify-center rounded-xl text-[var(--i2-text-secondary)] transition-colors active:bg-[var(--i2-fill-secondary)] active:text-[var(--i2-text)] disabled:opacity-30';

  return (
    <div
      dir={ar ? 'rtl' : 'ltr'}
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--i2-bg)] text-[var(--i2-text)]"
    >
      {/* 1. DESKTOP: Apple Safari Single-Row Frosted Unified Top Toolbar */}
      <header className="hidden h-14 shrink-0 items-center gap-3 border-b border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]/88 px-4 backdrop-blur-xl md:flex lg:px-6">
        {/* Left: Minimal Navigation Controls */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={!isViewingPage || loading}
            onClick={() => void act([{ type: 'back' }, { type: 'waitMs' }])}
            aria-label={zh ? '后退' : ar ? 'رجوع' : 'Back'}
            title={zh ? '后退' : 'Back'}
            className={navIconBtnClass}
          >
            <ChevronLeft className="h-[18px] w-[18px]" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            disabled={!isViewingPage || loading}
            onClick={() => void act([{ type: 'forward' }, { type: 'waitMs' }])}
            aria-label={zh ? '前进' : ar ? 'تقدم' : 'Forward'}
            title={zh ? '前进' : 'Forward'}
            className={navIconBtnClass}
          >
            <ChevronRight className="h-[18px] w-[18px]" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            disabled={!isViewingPage || loading}
            onClick={() => void act([{ type: 'reload' }, { type: 'waitMs' }])}
            aria-label={zh ? '重新加载' : ar ? 'إعادة تحميل' : 'Reload'}
            title={zh ? '重新加载' : 'Reload'}
            className={navIconBtnClass}
          >
            <RotateCw className={`h-4 w-4 ${loading && isViewingPage ? 'animate-spin text-[var(--i2-brand)]' : ''}`} strokeWidth={1.8} />
          </button>
        </div>

        {/* Center: Iconic Safari Unified Frosted Smart Address Bar */}
        <div className="mx-auto flex min-w-0 flex-1 max-w-[600px]">
          <SafariAddressBar
            variant="desktop"
            uiLang={uiLang}
            inputRef={desktopInputRef}
            value={address}
            onChange={setAddress}
            onSubmit={(val) => void open(val)}
            activeUrl={activeUrl}
            loading={loading}
            isFavorited={isCurrentFavorited}
            onToggleFavorite={handleToggleFavorite}
            onReload={isViewingPage ? () => void act([{ type: 'reload' }, { type: 'waitMs' }]) : undefined}
          />
        </div>

        {/* Right: Clean Home, Page Keyboard & More Menu */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={goStartPage}
            aria-label={zh ? '起始页' : ar ? 'صفحة البداية' : 'Start Page'}
            title={zh ? '起始页' : 'Start Page'}
            className={`${navIconBtnClass} ${viewMode === 'start' ? 'bg-[var(--i2-fill-secondary)] text-[var(--i2-text)]' : ''}`}
          >
            <Home className="h-4 w-4" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            disabled={!isViewingPage}
            onClick={() => setKeyboardOpen((prev) => !prev)}
            aria-label={zh ? '向网页输入框打字' : ar ? 'الكتابة في الصفحة' : 'Type into page field'}
            title={zh ? '网页打字输入' : 'Type into page'}
            className={`${navIconBtnClass} ${keyboardOpen ? 'bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]' : ''}`}
          >
            <Keyboard className="h-4 w-4" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            onClick={() => setMoreMenuOpen((prev) => !prev)}
            aria-label={zh ? '更多选项' : ar ? 'المزيد' : 'More actions'}
            aria-expanded={moreMenuOpen}
            title={zh ? '更多' : 'More'}
            className={`${navIconBtnClass} ${moreMenuOpen ? 'bg-[var(--i2-fill-secondary)] text-[var(--i2-text)]' : ''}`}
          >
            <MoreHorizontal className="h-[18px] w-[18px]" strokeWidth={1.8} />
          </button>
        </div>
      </header>

      {/* 2. MAIN CONTENT CANVAS (Scrollable Start Page OR Crisp Remote Webpage Frame) */}
      <main className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {/* Clean Inline Error Banner */}
        {error && (
          <div
            role="alert"
            className="mx-4 mt-3 flex max-w-[600px] items-center justify-between gap-3 rounded-xl border border-rose-500/25 bg-rose-500/8 px-4 py-2.5 text-[13px] text-rose-700 dark:text-rose-300 sm:mx-auto"
          >
            <span className="min-w-0 flex-1 leading-snug">{error}</span>
            <div className="flex shrink-0 items-center gap-1.5">
              {lastAttemptedTarget && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void open(lastAttemptedTarget)}
                  className="min-h-[30px] rounded-lg bg-rose-500/15 px-2.5 text-[12px] font-medium transition-colors hover:bg-rose-500/25"
                >
                  {zh ? '重试' : ar ? 'إعادة' : 'Retry'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setError(null)}
                aria-label={zh ? '关闭提示' : 'Dismiss error'}
                className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-rose-500/15"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {viewMode === 'start' || (!session && !loading) ? (
          <SafariStartPage
            uiLang={uiLang}
            favorites={favorites}
            recentVisits={recentVisits}
            loading={loading}
            activeSessionDomain={session ? extractDisplayDomain(session.url) : null}
            onResumeSession={session ? () => setViewMode('page') : undefined}
            onNavigate={(raw) => void open(raw)}
            onOpenAddFavorite={() => setAddFavoriteOpen(true)}
            onRemoveFavorite={handleRemoveFavorite}
            onRemoveRecent={handleRemoveRecent}
            onClearRecent={handleClearRecent}
          />
        ) : (
          <div className="flex min-h-full w-full flex-col items-center px-2 py-2 sm:px-6 sm:py-6">
            <div className="relative flex w-full max-w-[490px] items-start justify-center gap-3">
              {/* Crisp Framed Webpage Canvas */}
              <div className="relative w-full max-w-[412px] overflow-hidden rounded-[20px] border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] shadow-[0_8px_36px_rgba(0,0,0,0.08)]">
                {session?.screenshot ? (
                  <div className="relative w-full bg-white">
                    <img
                      ref={imgRef}
                      src={session.screenshot}
                      alt={session.title || session.url}
                      onClick={onTapShot}
                      draggable={false}
                      className={`block w-full select-none cursor-pointer transition-opacity duration-150 ${
                        loading ? 'opacity-65' : 'opacity-100'
                      }`}
                    />
                    {tapRipple && (
                      <span
                        key={tapRipple.id}
                        aria-hidden="true"
                        style={{ left: `${tapRipple.xPct}%`, top: `${tapRipple.yPct}%` }}
                        className="pointer-events-none absolute h-9 w-9 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--i2-brand)] bg-[var(--i2-brand-soft)] animate-ping"
                      />
                    )}
                  </div>
                ) : (
                  <div className="flex aspect-[390/760] w-full flex-col items-center justify-center gap-3 bg-[var(--i2-surface)] px-6 text-center text-[13px] text-[var(--i2-text-tertiary)]">
                    <LoaderCircle className="h-6 w-6 animate-spin text-[var(--i2-brand)]" />
                    <span>{zh ? '正在加载网页…' : ar ? 'جارٍ تحميل الصفحة…' : 'Loading page…'}</span>
                  </div>
                )}

                {loading && session?.screenshot && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="pointer-events-none absolute inset-x-0 top-3 flex justify-center"
                  >
                    <span className="inline-flex items-center gap-2 rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]/92 px-3.5 py-1.5 text-[12px] font-medium text-[var(--i2-text)] shadow-md backdrop-blur-md">
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin text-[var(--i2-brand)]" />
                      <span>{zh ? '更新画面中…' : ar ? 'جارٍ التحديث…' : 'Updating…'}</span>
                    </span>
                  </div>
                )}
              </div>

              {/* Desktop Discreet Side Control Rail (Scroll Up/Down & Keyboard) */}
              {session && (
                <div className="sticky top-6 hidden flex-col items-center gap-1.5 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]/85 p-1.5 shadow-sm backdrop-blur-xl md:flex">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void act([{ type: 'scroll', dy: -620 }])}
                    aria-label={zh ? '向上翻屏' : 'Scroll up'}
                    title={zh ? '向上翻屏' : 'Scroll up'}
                    className={navIconBtnClass}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void act([{ type: 'scroll', dy: 620 }])}
                    aria-label={zh ? '向下翻屏' : 'Scroll down'}
                    title={zh ? '向下翻屏' : 'Scroll down'}
                    className={navIconBtnClass}
                  >
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <div className="my-0.5 h-px w-5 bg-[var(--i2-border)]" />
                  <button
                    type="button"
                    onClick={() => setKeyboardOpen((prev) => !prev)}
                    aria-label={zh ? '向网页输入框打字' : 'Type into page'}
                    title={zh ? '向网页输入框打字' : 'Type into page'}
                    className={`${navIconBtnClass} ${keyboardOpen ? 'bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]' : ''}`}
                  >
                    <Keyboard className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* 3. MOBILE: iOS Safari Floating Frosted Bottom Address & Thumb Control Bar */}
      <footer className="flex shrink-0 flex-col gap-1.5 border-t border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]/92 px-3 pt-2 pb-1.5 backdrop-blur-2xl md:hidden">
        <SafariAddressBar
          variant="mobile"
          uiLang={uiLang}
          inputRef={mobileInputRef}
          value={address}
          onChange={setAddress}
          onSubmit={(val) => void open(val)}
          activeUrl={activeUrl}
          loading={loading}
          isFavorited={isCurrentFavorited}
          onReload={isViewingPage ? () => void act([{ type: 'reload' }, { type: 'waitMs' }]) : undefined}
        />

        <nav
          aria-label={zh ? '浏览器导航控制' : 'Browser navigation controls'}
          className="grid grid-cols-5 items-center"
        >
          <button
            type="button"
            disabled={!isViewingPage || loading}
            onClick={() => void act([{ type: 'back' }, { type: 'waitMs' }])}
            aria-label={zh ? '后退' : 'Back'}
            className={mobileIconBtnClass}
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            disabled={!isViewingPage || loading}
            onClick={() => void act([{ type: 'forward' }, { type: 'waitMs' }])}
            aria-label={zh ? '前进' : 'Forward'}
            className={mobileIconBtnClass}
          >
            <ChevronRight className="h-5 w-5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={goStartPage}
            aria-label={zh ? '起始页' : 'Start Page'}
            className={`${mobileIconBtnClass} ${viewMode === 'start' ? 'text-[var(--i2-text)]' : ''}`}
          >
            <Home className="h-[18px] w-[18px]" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            disabled={!isViewingPage}
            onClick={() => setKeyboardOpen((prev) => !prev)}
            aria-label={zh ? '向网页输入框打字' : 'Type into page'}
            className={`${mobileIconBtnClass} ${keyboardOpen ? 'text-[var(--i2-brand)]' : ''}`}
          >
            <Keyboard className="h-[18px] w-[18px]" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => setMoreMenuOpen((prev) => !prev)}
            aria-label={zh ? '更多选项' : 'More actions'}
            aria-expanded={moreMenuOpen}
            className={`${mobileIconBtnClass} ${moreMenuOpen ? 'text-[var(--i2-text)]' : ''}`}
          >
            <MoreHorizontal className="h-5 w-5" strokeWidth={1.75} />
          </button>
        </nav>
      </footer>

      {/* 4. ON-DEMAND OVERLAYS (More Menu / Page Keyboard Bar / Add Favorite Modal) */}
      <SafariMoreMenu
        open={moreMenuOpen}
        onClose={() => setMoreMenuOpen(false)}
        uiLang={uiLang}
        hasSession={Boolean(session)}
        activeUrl={session?.url}
        isFavorited={Boolean(session?.url && isFavoriteUrl(favorites, session.url))}
        hasRecentVisits={recentVisits.length > 0}
        loading={loading}
        onScrollUp={() => void act([{ type: 'scroll', dy: -620 }])}
        onScrollDown={() => void act([{ type: 'scroll', dy: 620 }])}
        onToggleFavorite={handleToggleFavorite}
        onOpenKeyboard={() => setKeyboardOpen(true)}
        onGoHome={goStartPage}
        onCloseSession={closeRemoteSession}
        onClearHistory={handleClearRecent}
      />

      <SafariPageKeyboardSheet
        open={keyboardOpen && isViewingPage}
        onClose={() => setKeyboardOpen(false)}
        loading={loading}
        uiLang={uiLang}
        onSendText={(text, pressEnter) => {
          const actions = pressEnter
            ? [{ type: 'typeText', text }, { type: 'press', key: 'Enter' }, { type: 'waitMs' }]
            : [{ type: 'typeText', text }, { type: 'waitMs' }];
          void act(actions);
        }}
        onPressKey={(key) => void act([{ type: 'press', key }, { type: 'waitMs' }])}
      />

      <SafariAddFavoriteModal
        open={addFavoriteOpen}
        onClose={() => setAddFavoriteOpen(false)}
        uiLang={uiLang}
        initialTitle={session?.title || ''}
        initialUrl={session?.url || ''}
        onSave={handleAddFavorite}
      />
    </div>
  );
}

export default OneWebPage;
