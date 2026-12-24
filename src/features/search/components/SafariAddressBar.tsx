import React, { useEffect, useState } from 'react';
import { ArrowRight, Lock, RotateCw, Search, Star, X } from 'lucide-react';
import { extractDisplayDomain } from '../services/browserStorage';

export interface SafariAddressBarProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  activeUrl?: string;
  loading: boolean;
  isFavorited: boolean;
  onToggleFavorite?: () => void;
  onReload?: () => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  variant: 'desktop' | 'mobile';
  uiLang: 'zh' | 'en' | 'ar';
}

export function SafariAddressBar({
  value,
  onChange,
  onSubmit,
  activeUrl,
  loading,
  isFavorited,
  onToggleFavorite,
  onReload,
  inputRef,
  variant,
  uiLang,
}: SafariAddressBarProps) {
  const [focused, setFocused] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!loading) {
      setProgress(0);
      return;
    }
    setProgress(24);
    const t1 = window.setTimeout(() => setProgress(58), 260);
    const t2 = window.setTimeout(() => setProgress(82), 900);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [loading]);

  const hasActivePage = Boolean(activeUrl);
  const isHttps = Boolean(activeUrl && /^https:\/\//i.test(activeUrl));
  const displayDomain = activeUrl ? extractDisplayDomain(activeUrl) : '';
  const showCenteredDomain = hasActivePage && !focused;

  const placeholder =
    uiLang === 'zh'
      ? '搜索或输入网站名称'
      : uiLang === 'ar'
        ? 'ابحث أو أدخل اسم موقع'
        : 'Search or enter website name';

  useEffect(() => {
    if (!focused) return;
    const frame = window.requestAnimationFrame(() => {
      const el = inputRef?.current;
      if (el) {
        el.focus();
        if (hasActivePage) el.select();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focused, hasActivePage, inputRef]);

  const handleFormSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    setFocused(false);
    inputRef?.current?.blur();
    onSubmit(trimmed);
  };

  const focusInput = () => {
    setFocused(true);
  };

  const heightClass = variant === 'mobile' ? 'h-11' : 'h-9';
  const radiusClass = variant === 'mobile' ? 'rounded-[14px]' : 'rounded-[11px]';

  return (
    <form
      role="search"
      aria-label={placeholder}
      onSubmit={handleFormSubmit}
      className={`group relative flex min-w-0 flex-1 items-center overflow-hidden border transition-[background-color,border-color,box-shadow] duration-150 ${heightClass} ${radiusClass} ${
        focused
          ? 'border-[var(--i2-brand)] bg-[var(--i2-surface-elevated)] shadow-[0_0_0_3px_var(--i2-brand-soft)]'
          : 'border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] hover:border-[var(--i2-border-strong)] hover:bg-[var(--i2-surface)]'
      }`}
    >
      {showCenteredDomain ? (
        <button
          type="button"
          onClick={focusInput}
          aria-label={
            uiLang === 'zh'
              ? `当前网址 ${displayDomain}，点击编辑`
              : `Current site ${displayDomain}, tap to edit`
          }
          className="flex h-full min-w-0 flex-1 cursor-text items-center justify-center gap-1.5 px-10 text-center outline-none"
        >
          {isHttps && (
            <Lock
              aria-hidden="true"
              className="h-3 w-3 shrink-0 text-[var(--i2-text-tertiary)]"
              strokeWidth={2}
            />
          )}
          <span className="truncate text-[13px] font-medium tracking-[-0.01em] text-[var(--i2-text)] sm:text-[13.5px]">
            {displayDomain}
          </span>
        </button>
      ) : (
        <div className="flex h-full min-w-0 flex-1 items-center gap-2 ps-3 pe-1.5">
          <Search
            aria-hidden="true"
            className="h-3.5 w-3.5 shrink-0 text-[var(--i2-text-tertiary)]"
            strokeWidth={2}
          />
          <input
            ref={inputRef}
            type="text"
            inputMode="url"
            value={value}
            onFocus={(event) => {
              setFocused(true);
              if (hasActivePage) {
                event.currentTarget.select();
              }
            }}
            onBlur={() => setFocused(false)}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
            aria-label={placeholder}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            className="h-full min-w-0 flex-1 bg-transparent text-[16px] text-[var(--i2-text)] outline-none placeholder:text-[var(--i2-text-tertiary)] md:text-[13.5px]"
          />
          {value && (
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange('');
                inputRef?.current?.focus();
              }}
              aria-label={uiLang === 'zh' ? '清空输入' : 'Clear input'}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-tertiary)] transition-colors hover:bg-[var(--i2-fill)] hover:text-[var(--i2-text)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          {focused && value.trim() && (
            <button
              type="submit"
              onMouseDown={(event) => event.preventDefault()}
              aria-label={uiLang === 'zh' ? '前往' : 'Go'}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--i2-brand)] text-[var(--i2-on-brand)] transition-transform active:scale-95"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Right inline controls inside the unified bar (idle state with an open page) */}
      {showCenteredDomain && (
        <div className="absolute inset-y-0 end-1 flex items-center gap-0.5">
          {variant === 'desktop' && onToggleFavorite && (
            <button
              type="button"
              onClick={onToggleFavorite}
              aria-label={
                isFavorited
                  ? uiLang === 'zh' ? '取消收藏' : 'Remove favorite'
                  : uiLang === 'zh' ? '收藏到常去网站' : 'Add to favorites'
              }
              title={
                isFavorited
                  ? uiLang === 'zh' ? '已加入常去网站' : 'In favorites'
                  : uiLang === 'zh' ? '添加到常去网站' : 'Add to favorites'
              }
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--i2-fill)] ${
                isFavorited
                  ? 'text-amber-500'
                  : 'text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)]'
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${isFavorited ? 'fill-amber-500' : ''}`} />
            </button>
          )}
          {onReload && (
            <button
              type="button"
              onClick={onReload}
              disabled={loading}
              aria-label={uiLang === 'zh' ? '重新加载' : 'Reload page'}
              title={uiLang === 'zh' ? '重新加载' : 'Reload'}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] transition-colors hover:bg-[var(--i2-fill)] hover:text-[var(--i2-text)] disabled:opacity-50"
            >
              <RotateCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[var(--i2-brand)]' : ''}`} />
            </button>
          )}
        </div>
      )}

      {/* Hidden input fallback when in centered-domain mode so programmatic ref.focus() works seamlessly */}
      {showCenteredDomain && (
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onFocus={() => setFocused(true)}
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
        />
      )}

      {/* Safari-style hairline loading bar along bottom edge */}
      {loading && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-[var(--i2-brand-soft)]"
        >
          <span
            className="block h-full bg-[var(--i2-brand)] transition-[width] duration-300 ease-out"
            style={{ width: `${progress}%` }}
          />
        </span>
      )}
    </form>
  );
}
