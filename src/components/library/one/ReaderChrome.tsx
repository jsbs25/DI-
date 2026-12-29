import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  Ellipsis,
  X,
  type LucideIcon,
} from 'lucide-react';
import './readerChrome.css';

export interface ReaderChromeAction {
  id: string;
  label: string;
  description?: string;
  icon: LucideIcon;
  active?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface ReaderChromeProps {
  title: string;
  subtitle?: string;
  visible: boolean;
  dark: boolean;
  progress: number;
  caption: string;
  pageIndex?: number;
  pageCount?: number;
  onSeek?: (pageIndex: number) => void;
  /** Fraction-based navigation for reflowable EPUBs with no fixed page count. */
  seekProgress?: number;
  onSeekProgress?: (progressPct: number) => void;
  bookmarkActive?: boolean;
  onBack: () => void;
  onBookmark: () => void;
  actions: ReaderChromeAction[];
  locale?: 'zh' | 'en' | 'ar';
  /** During a page curl the title/footer are painted into the page texture. */
  curling?: boolean;
  /** Actual active page color, available before the global theme event settles. */
  surfaceColor?: string;
  /** Optional compact top-bar action pills rendered beside the bookmark button. */
  topTrailingActions?: React.ReactNode;
  /** Zen Focus Mode: hides top chrome, footer caption/progress bar, and more button. */
  zenMode?: boolean;
}

export const ReaderChrome: React.FC<ReaderChromeProps> = ({
  title,
  subtitle,
  visible,
  dark,
  progress,
  caption,
  pageIndex,
  pageCount,
  onSeek,
  seekProgress,
  onSeekProgress,
  bookmarkActive = false,
  onBack,
  onBookmark,
  actions,
  locale = 'zh',
  curling = false,
  surfaceColor,
  topTrailingActions,
  zenMode = false,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  useEffect(() => {
    if (!visible) setMenuOpen(false);
  }, [visible]);

  const safeProgress = Math.min(100, Math.max(0, Number(progress) || 0));
  const canSeek = typeof onSeek === 'function' && typeof pageCount === 'number' && pageCount > 1;
  const canSeekProgress = typeof onSeekProgress === 'function' && typeof seekProgress === 'number';
  const safeSeekProgress = Math.min(100, Math.max(0, Number(seekProgress) || 0));
  const currentPageIndex = Math.min(
    Math.max(0, pageIndex ?? 0),
    Math.max(0, (pageCount ?? 1) - 1),
  );

  return (
    <>
      <header
        className={`one-reader-chrome__top ${visible && !zenMode ? 'is-visible' : 'is-hidden'} ${curling ? 'is-curling' : ''}`}
        data-dark={dark ? 'true' : 'false'}
        dir={locale === 'ar' ? 'rtl' : 'ltr'}
        style={{ backgroundColor: surfaceColor || 'var(--one-reader-bg, transparent)', '--one-reader-chrome-surface': surfaceColor || 'var(--one-reader-bg, transparent)' } as React.CSSProperties}
      >
        <button
          type="button"
          onClick={onBack}
          className="one-reader-chrome__round"
          aria-label={locale === 'en' ? 'Close reader' : locale === 'ar' ? 'إغلاق القارئ' : '返回书库'}
          title={locale === 'en' ? 'Close' : locale === 'ar' ? 'إغلاق' : '返回'}
        >
          <X size={18} strokeWidth={1.8} />
        </button>

        <div className="one-reader-chrome__heading" aria-live="polite">
          <span className="one-reader-chrome__title" title={title}>{title}</span>
          {subtitle && subtitle !== title && (
            <span className="one-reader-chrome__subtitle">{subtitle}</span>
          )}
        </div>

        <div className="one-reader-chrome__top-end">
          {topTrailingActions}
          <button
            type="button"
            onClick={onBookmark}
            className={`one-reader-chrome__round ${bookmarkActive ? 'is-bookmarked' : ''}`}
            aria-label={locale === 'en' ? 'Bookmark this position' : locale === 'ar' ? 'إضافة إشارة مرجعية' : '添加书签'}
            title={locale === 'en' ? 'Bookmark' : locale === 'ar' ? 'إشارة مرجعية' : '书签'}
          >
            <Bookmark size={18} strokeWidth={1.8} fill={bookmarkActive ? 'currentColor' : 'none'} />
          </button>
        </div>
      </header>

      <footer className={`one-reader-chrome__footer ${curling ? 'is-curling' : ''} ${zenMode ? 'is-zen' : ''}`} data-dark={dark ? 'true' : 'false'}>
        <div className="one-reader-chrome__caption" aria-live="polite">{caption}</div>
        <div className="one-reader-chrome__progress" style={{ '--reader-progress': `${safeProgress}%` } as React.CSSProperties}>
          <span className="one-reader-chrome__progress-fill" />
          {canSeekProgress ? (
            <input
              className="one-reader-chrome__seek"
              type="range"
              min={0}
              max={100}
              step={0.1}
              value={safeSeekProgress}
              onChange={(event) => onSeekProgress!(Number(event.target.value))}
              aria-label={locale === 'en' ? 'Reading position' : locale === 'ar' ? 'موضع القراءة' : '阅读进度'}
            />
          ) : canSeek ? (
            <input
              className="one-reader-chrome__seek"
              type="range"
              min={0}
              max={Math.max(1, pageCount! - 1)}
              step={1}
              value={currentPageIndex}
              onChange={(event) => onSeek!(Number(event.target.value))}
              aria-label={locale === 'en' ? 'Reading position' : locale === 'ar' ? 'موضع القراءة' : '阅读进度'}
            />
          ) : null}
        </div>
      </footer>

      {menuOpen && (
        <button
          type="button"
          className="one-reader-chrome__scrim"
          aria-label={locale === 'en' ? 'Close menu' : locale === 'ar' ? 'إغلاق القائمة' : '关闭菜单'}
          onClick={() => setMenuOpen(false)}
        />
      )}
      <div
        className={`one-reader-chrome__more-anchor ${visible && !zenMode ? 'is-visible' : 'is-hidden'}`}
        data-dark={dark ? 'true' : 'false'}
        dir={locale === 'ar' ? 'rtl' : 'ltr'}
      >
        {menuOpen && (
          <div className="one-reader-chrome__menu" role="menu">
              <div className="one-reader-chrome__menu-title">
                {locale === 'en' ? 'Reading tools' : locale === 'ar' ? 'أدوات القراءة' : '阅读工具'}
              </div>
              {actions.map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.id}
                    type="button"
                    role="menuitem"
                    disabled={action.disabled}
                    onClick={() => {
                      setMenuOpen(false);
                      action.onSelect();
                    }}
                    className={`one-reader-chrome__menu-item ${action.active ? 'is-active' : ''}`}
                  >
                    <Icon size={17} strokeWidth={1.8} />
                    <span className="one-reader-chrome__menu-copy">
                      <span>{action.label}</span>
                      {action.description && <small>{action.description}</small>}
                    </span>
                  </button>
                );
              })}
          </div>
        )}
        <button
          type="button"
          className={`one-reader-chrome__round one-reader-chrome__more-button ${menuOpen ? 'is-open' : ''}`}
          onClick={() => setMenuOpen((open) => !open)}
          aria-label={menuOpen ? 'Close reading tools' : 'More reading tools'}
          aria-expanded={menuOpen}
          title={locale === 'en' ? 'More' : locale === 'ar' ? 'المزيد' : '更多'}
        >
          {menuOpen ? <X size={19} strokeWidth={1.8} /> : <Ellipsis size={20} strokeWidth={1.8} />}
        </button>
      </div>
    </>
  );
};
