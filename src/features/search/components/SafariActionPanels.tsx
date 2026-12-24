import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  CornerDownLeft,
  Delete,
  ExternalLink,
  Home,
  Keyboard,
  Star,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';

export interface SafariMoreMenuProps {
  open: boolean;
  onClose: () => void;
  uiLang: 'zh' | 'en' | 'ar';
  hasSession: boolean;
  activeUrl?: string;
  isFavorited: boolean;
  hasRecentVisits: boolean;
  loading: boolean;
  onScrollUp: () => void;
  onScrollDown: () => void;
  onToggleFavorite: () => void;
  onOpenKeyboard: () => void;
  onGoHome: () => void;
  onCloseSession: () => void;
  onClearHistory: () => void;
}

export function SafariMoreMenu({
  open,
  onClose,
  uiLang,
  hasSession,
  activeUrl,
  isFavorited,
  hasRecentVisits,
  loading,
  onScrollUp,
  onScrollDown,
  onToggleFavorite,
  onOpenKeyboard,
  onGoHome,
  onCloseSession,
  onClearHistory,
}: SafariMoreMenuProps) {
  const [copied, setCopied] = useState(false);
  const zh = uiLang === 'zh';
  const ar = uiLang === 'ar';

  useEffect(() => {
    if (!open) setCopied(false);
  }, [open]);

  if (!open) return null;

  const handleCopyUrl = async () => {
    if (!activeUrl) return;
    try {
      await navigator.clipboard.writeText(activeUrl);
      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
        onClose();
      }, 650);
    } catch {
      onClose();
    }
  };

  const rowClass =
    'flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-start text-[14px] text-[var(--i2-text)] transition-colors hover:bg-[var(--i2-fill-secondary)] disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <div className="fixed inset-0 z-[75]" role="dialog" aria-modal="true" aria-label={zh ? '浏览器更多操作' : 'More browser actions'}>
      <button
        type="button"
        aria-label={zh ? '关闭菜单' : 'Close menu'}
        onClick={onClose}
        className="fixed inset-0 cursor-default bg-black/25 backdrop-blur-[2px] md:bg-transparent md:backdrop-blur-none"
      />

      {/* Desktop popover top-right / Mobile rounded bottom sheet */}
      <div className="fixed inset-x-0 bottom-0 z-10 overflow-hidden rounded-t-3xl border-t border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]/95 pb-[calc(1rem+var(--one-safe-bottom))] shadow-2xl backdrop-blur-2xl md:inset-x-auto md:end-5 md:top-[calc(var(--one-topbar-h)+var(--one-safe-top)+56px)] md:bottom-auto md:w-64 md:rounded-2xl md:border md:pb-1">
        <div className="mx-auto my-2.5 h-1 w-10 rounded-full bg-[var(--i2-border-strong)] md:hidden" aria-hidden="true" />

        <div className="flex items-center justify-between border-b border-[var(--i2-border)] px-4 pb-2.5 pt-1 md:hidden">
          <span className="text-[14px] font-semibold text-[var(--i2-text)]">
            {zh ? '页面与浏览器' : ar ? 'الصفحة والمتصفح' : 'Page & Browser'}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={zh ? '关闭' : 'Close'}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--i2-fill-secondary)] text-[var(--i2-text-secondary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="py-1">
          {hasSession && (
            <>
              <button type="button" disabled={loading} onClick={() => { onScrollUp(); onClose(); }} className={rowClass}>
                <ArrowUp className="h-4 w-4 shrink-0 text-[var(--i2-text-secondary)]" />
                <span>{zh ? '向上翻屏' : ar ? 'تمرير لأعلى' : 'Scroll up'}</span>
              </button>
              <button type="button" disabled={loading} onClick={() => { onScrollDown(); onClose(); }} className={rowClass}>
                <ArrowDown className="h-4 w-4 shrink-0 text-[var(--i2-text-secondary)]" />
                <span>{zh ? '向下翻屏' : ar ? 'تمرير لأسفل' : 'Scroll down'}</span>
              </button>
              <button type="button" onClick={() => { onClose(); onOpenKeyboard(); }} className={rowClass}>
                <Keyboard className="h-4 w-4 shrink-0 text-[var(--i2-text-secondary)]" />
                <span>{zh ? '向网页输入框打字' : ar ? 'الكتابة في الصفحة' : 'Type into page field'}</span>
              </button>
              <div className="my-1 border-t border-[var(--i2-border)]" />
              <button type="button" onClick={() => { onToggleFavorite(); onClose(); }} className={rowClass}>
                <Star className={`h-4 w-4 shrink-0 ${isFavorited ? 'fill-amber-500 text-amber-500' : 'text-[var(--i2-text-secondary)]'}`} />
                <span>
                  {isFavorited
                    ? zh ? '从常去网站移除' : ar ? 'إزالة من المفضلة' : 'Remove from Favorites'
                    : zh ? '添加到常去网站' : ar ? 'إضافة إلى المفضلة' : 'Add to Favorites'}
                </span>
              </button>
              {activeUrl && (
                <>
                  <button type="button" onClick={() => void handleCopyUrl()} className={rowClass}>
                    {copied ? <Check className="h-4 w-4 shrink-0 text-emerald-500" /> : <Copy className="h-4 w-4 shrink-0 text-[var(--i2-text-secondary)]" />}
                    <span>
                      {copied
                        ? zh ? '已复制链接' : ar ? 'تم النسخ' : 'Link copied'
                        : zh ? '复制当前网址' : ar ? 'نسخ الرابط' : 'Copy link'}
                    </span>
                  </button>
                  <a
                    href={activeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={onClose}
                    className={rowClass}
                  >
                    <ExternalLink className="h-4 w-4 shrink-0 text-[var(--i2-text-secondary)]" />
                    <span>{zh ? '在系统浏览器打开' : ar ? 'فتح خارجياً' : 'Open externally'}</span>
                  </a>
                </>
              )}
              <div className="my-1 border-t border-[var(--i2-border)]" />
            </>
          )}

          <button type="button" onClick={() => { onGoHome(); onClose(); }} className={rowClass}>
            <Home className="h-4 w-4 shrink-0 text-[var(--i2-text-secondary)]" />
            <span>{zh ? '起始页' : ar ? 'صفحة البداية' : 'Start Page'}</span>
          </button>

          {hasSession && (
            <button type="button" onClick={() => { onCloseSession(); onClose(); }} className={rowClass}>
              <XCircle className="h-4 w-4 shrink-0 text-[var(--i2-text-secondary)]" />
              <span>{zh ? '关闭当前网页会话' : ar ? 'إغلاق الجلسة' : 'Close current page'}</span>
            </button>
          )}

          {hasRecentVisits && (
            <button
              type="button"
              onClick={() => { onClearHistory(); onClose(); }}
              className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-start text-[14px] text-rose-600 transition-colors hover:bg-rose-500/10 dark:text-rose-400"
            >
              <Trash2 className="h-4 w-4 shrink-0" />
              <span>{zh ? '清空本机浏览记录' : ar ? 'مسح السجل' : 'Clear browsing history'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export interface SafariPageKeyboardSheetProps {
  open: boolean;
  onClose: () => void;
  loading: boolean;
  uiLang: 'zh' | 'en' | 'ar';
  onSendText: (text: string, pressEnter: boolean) => void;
  onPressKey: (key: 'Enter' | 'Backspace') => void;
}

export function SafariPageKeyboardSheet({
  open,
  onClose,
  loading,
  uiLang,
  onSendText,
  onPressKey,
}: SafariPageKeyboardSheetProps) {
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const zh = uiLang === 'zh';
  const ar = uiLang === 'ar';

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  if (!open) return null;

  const submit = (pressEnter: boolean) => {
    const trimmed = text;
    if (!trimmed || loading) return;
    onSendText(trimmed, pressEnter);
    setText('');
  };

  return (
    <div className="fixed inset-x-0 bottom-[calc(5.75rem+var(--one-safe-bottom))] z-[72] px-3 pb-2 md:bottom-5 md:flex md:justify-center">
      <div className="mx-auto w-full max-w-[460px] rounded-2xl border border-[var(--i2-border-strong)] bg-[var(--i2-surface-elevated)]/95 p-3 shadow-2xl backdrop-blur-2xl">
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-[12px] font-medium text-[var(--i2-text-secondary)]">
            {zh
              ? '先轻点网页中的输入框，再在这里发送文字'
              : ar
                ? 'اضغط على حقل داخل الصفحة ثم اكتب هنا'
                : 'Tap a field inside the page, then send text here'}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={zh ? '收起输入栏' : 'Close keyboard bar'}
            className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill)] hover:text-[var(--i2-text)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit(true);
          }}
          className="flex items-center gap-2"
        >
          <input
            ref={inputRef}
            type="text"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={zh ? '输入内容并回车…' : ar ? 'اكتب النص…' : 'Type text to send…'}
            className="h-11 min-w-0 flex-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3.5 text-[16px] text-[var(--i2-text)] outline-none placeholder:text-[var(--i2-text-tertiary)] focus:border-[var(--i2-brand)] md:text-[14px]"
          />
          <button
            type="submit"
            disabled={loading || !text}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--i2-brand)] px-4 text-[13px] font-medium text-[var(--i2-on-brand)] transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <CornerDownLeft className="h-3.5 w-3.5" />
            <span>{zh ? '发送' : ar ? 'إرسال' : 'Send'}</span>
          </button>
        </form>

        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            disabled={loading || !text}
            onClick={() => submit(false)}
            className="min-h-[34px] rounded-lg px-2.5 text-[12px] text-[var(--i2-text-secondary)] transition-colors hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] disabled:opacity-40"
          >
            {zh ? '仅输入不回车' : 'Type only'}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => onPressKey('Enter')}
            className="min-h-[34px] rounded-lg px-2.5 text-[12px] text-[var(--i2-text-secondary)] transition-colors hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] disabled:opacity-40"
          >
            {zh ? '发送回车' : 'Enter'}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => onPressKey('Backspace')}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[12px] text-[var(--i2-text-secondary)] transition-colors hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] disabled:opacity-40"
          >
            <Delete className="h-3.5 w-3.5" />
            <span>{zh ? '退格' : 'Backspace'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export interface SafariAddFavoriteModalProps {
  open: boolean;
  onClose: () => void;
  uiLang: 'zh' | 'en' | 'ar';
  initialTitle?: string;
  initialUrl?: string;
  onSave: (title: string, url: string) => void;
}

export function SafariAddFavoriteModal({
  open,
  onClose,
  uiLang,
  initialTitle = '',
  initialUrl = '',
  onSave,
}: SafariAddFavoriteModalProps) {
  const [title, setTitle] = useState(initialTitle);
  const [url, setUrl] = useState(initialUrl);
  const [validationError, setValidationError] = useState<string | null>(null);
  const zh = uiLang === 'zh';
  const ar = uiLang === 'ar';

  useEffect(() => {
    if (open) {
      setTitle(initialTitle);
      setUrl(initialUrl);
      setValidationError(null);
    }
  }, [open, initialTitle, initialUrl]);

  if (!open) return null;

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const raw = url.trim();
    if (!raw) {
      setValidationError(zh ? '请输入网站地址。' : 'Please enter a website address.');
      return;
    }
    const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('invalid');
      }
      onSave(title.trim() || parsed.hostname.replace(/^www\./i, ''), parsed.toString());
      onClose();
    } catch {
      setValidationError(zh ? '网址格式不正确，例如 youtube.com' : 'Invalid URL, e.g. youtube.com');
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center p-4 sm:items-center" role="dialog" aria-modal="true" aria-label={zh ? '添加常去网站' : 'Add favorite website'}>
      <button
        type="button"
        aria-label={zh ? '关闭弹窗' : 'Close dialog'}
        onClick={onClose}
        className="fixed inset-0 cursor-default bg-black/35 backdrop-blur-xs"
      />
      <form
        onSubmit={handleSubmit}
        className="relative z-10 w-full max-w-md rounded-2xl border border-[var(--i2-border-strong)] bg-[var(--i2-surface-elevated)] p-5 shadow-2xl backdrop-blur-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[16px] font-semibold text-[var(--i2-text)]">
            {zh ? '添加到常去网站' : ar ? 'إضافة إلى المفضلة' : 'Add to Favorites'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={zh ? '关闭' : 'Close'}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3.5">
          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-[var(--i2-text-secondary)]">
              {zh ? '名称' : ar ? 'الاسم' : 'Title'}
            </span>
            <input
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={zh ? '例如：YouTube' : 'e.g. YouTube'}
              className="h-11 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3.5 text-[15px] text-[var(--i2-text)] outline-none placeholder:text-[var(--i2-text-tertiary)] focus:border-[var(--i2-brand)]"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-[var(--i2-text-secondary)]">
              {zh ? '网址' : ar ? 'الرابط' : 'Address'}
            </span>
            <input
              type="text"
              inputMode="url"
              value={url}
              onChange={(event) => {
                setUrl(event.target.value);
                setValidationError(null);
              }}
              placeholder="https://example.com"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-11 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3.5 text-[15px] text-[var(--i2-text)] outline-none placeholder:text-[var(--i2-text-tertiary)] focus:border-[var(--i2-brand)]"
            />
          </label>
          {validationError && (
            <p role="alert" className="text-[12px] text-rose-600 dark:text-rose-400">
              {validationError}
            </p>
          )}
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-xl px-4 text-[13px] font-medium text-[var(--i2-text-secondary)] transition-colors hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)]"
          >
            {zh ? '取消' : ar ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="submit"
            className="min-h-[40px] rounded-xl bg-[var(--i2-brand)] px-5 text-[13px] font-semibold text-[var(--i2-on-brand)] transition-opacity hover:opacity-90"
          >
            {zh ? '保存' : ar ? 'حفظ' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}
