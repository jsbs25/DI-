import React from 'react';
import {
  FIXED_BOY_COMPANIONS,
  FIXED_GIRL_COMPANIONS,
  type FixedCompanionId,
} from './companionEditions.ts';

interface FixedCompanionPickerProps {
  selectedId: FixedCompanionId;
  onSelect: (id: FixedCompanionId) => void;
  isZh?: boolean;
  compact?: boolean;
  isDark?: boolean;
}

/**
 * 固定 5 位 AI 伴侣选择器（女 2 位 + 男 3 位），零上传、零杂项，一键在 5 个固定卡通形象间切换。
 */
export const FixedCompanionPicker: React.FC<FixedCompanionPickerProps> = ({
  selectedId,
  onSelect,
  isZh = true,
  compact = false,
  isDark = false,
}) => {
  const btnSize = compact ? 'h-7 w-7' : 'h-9 w-9';

  const renderChip = (ed: (typeof FIXED_GIRL_COMPANIONS)[number]) => {
    const active = ed.id === selectedId;
    return (
      <button
        key={ed.id}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onSelect(ed.id);
        }}
        aria-label={isZh ? ed.name : ed.nameEn}
        aria-pressed={active}
        title={isZh ? `${ed.name} · ${ed.gender === 'girl' ? '女' : '男'}` : ed.nameEn}
        className={`relative ${btnSize} shrink-0 overflow-hidden rounded-full bg-white transition-all duration-150 cursor-pointer focus:outline-none ${
          active
            ? 'ring-2 ring-sky-500 scale-105 shadow-[0_4px_12px_rgba(14,165,233,0.28)]'
            : isDark
              ? 'ring-1 ring-white/20 opacity-75 hover:opacity-100 hover:scale-105'
              : 'ring-1 ring-black/10 opacity-80 hover:opacity-100 hover:scale-105'
        }`}
      >
        <img
          src={ed.avatarSrc}
          alt={isZh ? ed.name : ed.nameEn}
          draggable={false}
          className="h-full w-full object-cover"
          style={{
            transform: `scale(${ed.frameScale ?? 1.36})`,
            transformOrigin: `50% ${ed.frameOriginY ?? '26%'}`,
          }}
        />
      </button>
    );
  };

  return (
    <div
      className={`inline-flex items-center ${compact ? 'gap-1.5' : 'gap-2.5'} rounded-full ${
        compact ? 'px-2 py-1' : 'px-3 py-1.5'
      } ${
        isDark
          ? 'bg-white/[0.06] ring-1 ring-white/10'
          : 'bg-white/90 shadow-[0_2px_12px_rgba(15,23,42,0.06)] ring-1 ring-black/[0.06]'
      }`}
    >
      <div className="flex items-center gap-1.5">
        {!compact && (
          <span className={`text-[10px] font-medium select-none ${isDark ? 'text-rose-200/70' : 'text-rose-500/80'}`}>
            {isZh ? '女' : 'F'}
          </span>
        )}
        {FIXED_GIRL_COMPANIONS.map(renderChip)}
      </div>

      <span className={`h-4 w-px ${isDark ? 'bg-white/15' : 'bg-black/10'}`} aria-hidden="true" />

      <div className="flex items-center gap-1.5">
        {!compact && (
          <span className={`text-[10px] font-medium select-none ${isDark ? 'text-sky-200/70' : 'text-sky-600/80'}`}>
            {isZh ? '男' : 'M'}
          </span>
        )}
        {FIXED_BOY_COMPANIONS.map(renderChip)}
      </div>
    </div>
  );
};
