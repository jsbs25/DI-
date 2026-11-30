import React from 'react';
import type { FixedCompanionId } from './companionEditions.ts';

interface FixedCompanionPickerProps {
  selectedId: FixedCompanionId;
  onSelect: (id: FixedCompanionId) => void;
  displayName?: string;
  statusText?: string | null;
  liveDotColor?: 'sky' | 'emerald' | null;
  isZh?: boolean;
  variant?: 'pill' | 'compact';
  isDark?: boolean;
  align?: 'center' | 'right' | 'left';
}

/**
 * ONE AI 名牌（Boss 2026-12-01 删旧定版）：
 * 原来的五个虚拟人物已全部删除，不再有伙伴选择器。
 * 这里只剩静态名牌：ONE AI（或调用方传入的专属展示名）+ 状态短字，不可点选、不弹选单。
 */
export const FixedCompanionPicker: React.FC<FixedCompanionPickerProps> = ({
  displayName,
  statusText,
  liveDotColor = null,
  isZh = true,
  variant = 'pill',
  isDark = false,
}) => {
  const label = displayName || 'ONE AI';
  const dot =
    liveDotColor === 'sky' ? '#38bdf8' : liveDotColor === 'emerald' ? '#34d399' : null;
  if (variant === 'compact') {
    return (
      <span className="inline-flex items-center gap-1.5" aria-label={label}>
        {dot && <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: dot }} />}
        <span className={isDark ? 'text-white/90' : 'text-neutral-800'}>{label}</span>
        {statusText ? <span className="text-xs opacity-70">{statusText}</span> : null}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm"
      style={{
        background: 'var(--i2-glass-bg-strong)',
        boxShadow: 'inset 0 0 0 1px var(--i2-border)',
        color: isDark ? '#fff' : undefined,
      }}
      aria-label={label}
    >
      {dot && <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: dot }} />}
      <span>{label}</span>
      {statusText ? <span className="text-xs opacity-70">{statusText}</span> : null}
    </span>
  );
};
