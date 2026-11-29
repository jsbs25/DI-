import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

/**
 * ONE NEXT §11 统一交互组件（新增层，渐进采用，不强制替换存量实现）：
 * - OneModal：居中弹窗（焦点陷阱 + Escape + 背景模糊 + aria）
 * - OneSheet：底部抽屉（移动端）/ 居中面板（桌面端）
 * - OneConfirm：确认框（替代 window.confirm 的统一形态）
 * - OneToaster + oneToast()：Toast 队列（aria-live）
 * - EmptyState / ErrorState：空/错误状态
 * 视觉走 i2 玻璃令牌；动效时长用 --i2-dur-* 令牌。
 */

const glassPanelStyle: React.CSSProperties = {
  background: 'var(--i2-glass-bg, var(--i2-surface-elevated, var(--i2-surface)))',
  border: '1px solid var(--i2-glass-border, var(--i2-border))',
  backdropFilter: 'blur(28px) saturate(185%)',
  WebkitBackdropFilter: 'blur(28px) saturate(185%)',
  boxShadow: 'var(--i2-shadow-lg), inset 0 1px 0 var(--i2-glass-highlight, rgba(255,255,255,0.6))',
  color: 'var(--i2-text)',
};

function useFocusTrap(active: boolean, containerRef: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!active) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const container = containerRef.current;
    const focusables = () =>
      Array.from(
        container?.querySelectorAll<HTMLElement>(
          'button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])',
        ) || [],
      ).filter((el) => !el.hasAttribute('disabled'));
    const first = focusables()[0];
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const idx = items.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && idx <= 0) {
        e.preventDefault();
        items[items.length - 1].focus();
      } else if (!e.shiftKey && idx === items.length - 1) {
        e.preventDefault();
        items[0].focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      prevFocus?.focus?.();
    };
  }, [active, containerRef]);
}

export const OneModal: React.FC<{
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  maxWidth?: number;
}> = ({ open, onClose, title, children, maxWidth = 480 }) => {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(open, ref);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center px-4" role="presentation">
      <div className="i2-modal-backdrop i2-fade-in absolute inset-0 bg-black/35" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="i2-scale-in relative w-full rounded-[24px] p-5"
        style={{ ...glassPanelStyle, maxWidth }}
      >
        {title ? (
          <div className="mb-3 flex items-start justify-between gap-3">
            <h2 className="i2-text-title3">{title}</h2>
            <button type="button" onClick={onClose} aria-label="关闭" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer" style={{ color: 'var(--i2-text-secondary)' }}>
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : null}
        {children}
      </div>
    </div>
  );
};

export const OneSheet: React.FC<{
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
}> = ({ open, onClose, title, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(open, ref);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center" role="presentation">
      <div className="i2-modal-backdrop i2-fade-in absolute inset-0 bg-black/35" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="i2-slide-up relative max-h-[86dvh] w-full overflow-y-auto rounded-t-[26px] p-5 pb-[max(1.25rem,var(--one-safe-bottom,0px))] sm:max-w-[520px] sm:rounded-[26px]"
        style={glassPanelStyle}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full sm:hidden" style={{ background: 'var(--i2-border)' }} aria-hidden="true" />
        {title ? <h2 className="i2-text-title3 mb-3">{title}</h2> : null}
        {children}
      </div>
    </div>
  );
};

export const OneConfirm: React.FC<{
  open: boolean;
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  isZh?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ open, title, message, confirmLabel, cancelLabel, danger, isZh = true, onConfirm, onCancel }) => (
  <OneModal open={open} onClose={onCancel} title={title} maxWidth={400}>
    {message ? (
      <p className="i2-text-body mb-5" style={{ color: 'var(--i2-text-secondary)' }}>
        {message}
      </p>
    ) : null}
    <div className="flex gap-2">
      <button
        type="button"
        onClick={onCancel}
        className="flex-1 rounded-full border py-2.5 text-[14px] font-medium cursor-pointer"
        style={{ borderColor: 'var(--i2-border)', color: 'var(--i2-text)' }}
      >
        {cancelLabel || (isZh ? '取消' : 'Cancel')}
      </button>
      <button
        type="button"
        onClick={onConfirm}
        className="flex-1 rounded-full py-2.5 text-[14px] font-semibold cursor-pointer"
        style={{ background: danger ? 'var(--i2-danger, #d70015)' : 'var(--i2-brand)', color: '#fff' }}
      >
        {confirmLabel || (isZh ? '确定' : 'Confirm')}
      </button>
    </div>
  </OneModal>
);

/* ---------------- Toast ---------------- */

interface ToastItem {
  id: number;
  message: string;
  kind: 'success' | 'error' | 'info';
}

let toastSeq = 0;
export function oneToast(message: string, kind: ToastItem['kind'] = 'info') {
  window.dispatchEvent(new CustomEvent('one-toast', { detail: { message, kind } }));
}

export const OneToaster: React.FC = () => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);
  useEffect(() => {
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent)?.detail || {};
      const message = String(detail.message || '').trim();
      if (!message) return;
      const id = ++toastSeq;
      setToasts((prev) => [...prev.slice(-3), { id, message, kind: detail.kind || 'info' }]);
      window.setTimeout(() => dismiss(id), 3600);
    };
    window.addEventListener('one-toast', onToast);
    return () => window.removeEventListener('one-toast', onToast);
  }, [dismiss]);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--one-safe-bottom,0px)+84px)] z-[95] flex flex-col items-center gap-2 px-4" aria-live="polite" aria-atomic="false">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className="i2-slide-up pointer-events-auto flex max-w-[92vw] items-center gap-2 rounded-full px-4 py-2.5 text-[13.5px] shadow-lg"
          style={glassPanelStyle}
        >
          {t.kind === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--i2-success, #248a3d)' }} aria-hidden="true" />
          ) : t.kind === 'error' ? (
            <AlertTriangle className="h-4 w-4 shrink-0" style={{ color: 'var(--i2-danger, #d70015)' }} aria-hidden="true" />
          ) : (
            <Info className="h-4 w-4 shrink-0" style={{ color: 'var(--i2-brand)' }} aria-hidden="true" />
          )}
          <span className="min-w-0">{t.message}</span>
          <button type="button" onClick={() => dismiss(t.id)} aria-label="关闭提示" className="shrink-0 cursor-pointer opacity-60 hover:opacity-100">
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
};

/* ---------------- 空 / 错误状态 ---------------- */

export const EmptyState: React.FC<{ title: string; hint?: string; action?: React.ReactNode }> = ({ title, hint, action }) => (
  <div className="flex flex-col items-center px-6 py-10 text-center">
    <p className="i2-text-title3">{title}</p>
    {hint ? (
      <p className="i2-text-body mt-1.5" style={{ color: 'var(--i2-text-secondary)' }}>
        {hint}
      </p>
    ) : null}
    {action ? <div className="mt-4">{action}</div> : null}
  </div>
);

export const ErrorState: React.FC<{ title: string; hint?: string; onRetry?: () => void; isZh?: boolean }> = ({ title, hint, onRetry, isZh = true }) => (
  <div className="flex flex-col items-center px-6 py-10 text-center" role="alert">
    <AlertTriangle className="mb-2 h-6 w-6" style={{ color: 'var(--i2-danger, #d70015)' }} aria-hidden="true" />
    <p className="i2-text-title3">{title}</p>
    {hint ? (
      <p className="i2-text-body mt-1.5" style={{ color: 'var(--i2-text-secondary)' }}>
        {hint}
      </p>
    ) : null}
    {onRetry ? (
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 rounded-full border px-4 py-2 text-[13.5px] font-medium cursor-pointer"
        style={{ borderColor: 'var(--i2-border)', color: 'var(--i2-text)' }}
      >
        {isZh ? '重试' : 'Retry'}
      </button>
    ) : null}
  </div>
);
