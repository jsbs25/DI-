import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import {
  ALL_FIXED_COMPANIONS,
  FIXED_BOY_COMPANIONS,
  FIXED_GIRL_COMPANIONS,
  type FixedCompanionId,
} from './companionEditions.ts';

interface FixedCompanionPickerProps {
  selectedId: FixedCompanionId;
  onSelect: (id: FixedCompanionId) => void;
  /** 可选自定义展示名（如夫妻专属昵称）；未传则显示当前伴侣名 */
  displayName?: string;
  /** 可选下方/旁侧状态短字（如“搜索天气”“正在查资料…”） */
  statusText?: string | null;
  /** 实时通话中时显示微弱语音状态指示点 */
  liveDotColor?: 'sky' | 'emerald' | null;
  isZh?: boolean;
  /** pill：AI 中心头像正下方的洁白名牌按钮；compact：顶栏或语言中心里的精致文字按钮 */
  variant?: 'pill' | 'compact';
  isDark?: boolean;
  /** 弹出面板水平对齐方式 */
  align?: 'center' | 'right' | 'left';
}

/**
 * 隐藏式 5 位固定伴侣切换器（Pip 同款清爽设计）：
 * 默认只展示当前伴侣名字（绝不把 5 个头像平铺堆在界面上），
 * 点击名字后才优雅弹出「女 2 位 + 男 3 位」选单，点选即全站同步切换并自动收起。
 */
export const FixedCompanionPicker: React.FC<FixedCompanionPickerProps> = ({
  selectedId,
  onSelect,
  displayName,
  statusText,
  liveDotColor = null,
  isZh = true,
  variant = 'pill',
  isDark = false,
  align = 'center',
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const current =
    ALL_FIXED_COMPANIONS.find((c) => c.id === selectedId) ?? FIXED_GIRL_COMPANIONS[0];
  const label = displayName || (isZh ? current.name : current.nameEn);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const handlePick = (id: FixedCompanionId) => {
    onSelect(id);
    setOpen(false);
  };

  const popoverAlignClass =
    align === 'right'
      ? 'right-0'
      : align === 'left'
        ? 'left-0'
        : 'left-1/2 -translate-x-1/2';

  const renderItem = (ed: (typeof ALL_FIXED_COMPANIONS)[number]) => {
    const active = ed.id === selectedId;
    return (
      <button
        key={ed.id}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          handlePick(ed.id);
        }}
        className={`group flex flex-col items-center gap-1.5 rounded-2xl p-2 transition-[background-color,box-shadow] duration-150 cursor-pointer focus:outline-none ${
          active
            ? isDark
              ? 'bg-sky-500/18 ring-1 ring-sky-400/50'
              : 'bg-sky-50 ring-1 ring-sky-500/40'
            : isDark
              ? 'hover:bg-white/[0.08]'
              : 'hover:bg-slate-100/90'
        }`}
      >
        <span
          className={`relative h-12 w-12 overflow-hidden rounded-full bg-white transition-transform duration-150 group-hover:scale-[1.04] ${
            active
              ? 'ring-2 ring-sky-500 shadow-[0_4px_12px_rgba(178,58,38,0.25)]'
              : 'ring-1 ring-black/10'
          }`}
        >
          <img
            src={ed.avatarSrc}
            alt={isZh ? ed.name : ed.nameEn}
            draggable={false}
            className="h-full w-full object-cover"
            style={{
              transform: `scale(${ed.frameScale ?? 1.38})`,
              transformOrigin: `50% ${ed.frameOriginY ?? '26%'}`,
            }}
          />
          {active && (
            <span className="absolute bottom-0 right-0 flex h-4 w-4 items-center justify-center rounded-full bg-sky-500 text-white shadow">
              <Check className="h-2.5 w-2.5" strokeWidth={3} />
            </span>
          )}
        </span>
        <span
          className={`text-[11px] font-medium whitespace-nowrap ${
            active
              ? isDark
                ? 'text-sky-300'
                : 'text-sky-700'
              : isDark
                ? 'text-slate-200'
                : 'text-slate-700'
          }`}
        >
          {isZh ? ed.name : ed.nameEn}
        </span>
      </button>
    );
  };

  return (
    <div ref={rootRef} className="relative inline-flex flex-col items-center">
      {variant === 'pill' ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
          aria-expanded={open}
          aria-haspopup="listbox"
          title={isZh ? '点击切换 AI 形象' : 'Tap to switch companion'}
          className="relative z-20 inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1 text-[15px] font-semibold tracking-tight text-[#111827] shadow-[0_6px_20px_rgba(15,23,42,0.10)] ring-1 ring-black/[0.05] transition-[background-color,scale] duration-150 ease-out hover:bg-slate-50 active:scale-[0.96] cursor-pointer whitespace-nowrap"
        >
          {liveDotColor && (
            <span
              className={`h-2 w-2 rounded-full ${
                liveDotColor === 'sky' ? 'bg-sky-500' : 'bg-emerald-500'
              }`}
            />
          )}
          <span>{label}</span>
          <ChevronDown
            className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-150 ${
              open ? 'rotate-180 text-slate-600' : ''
            }`}
            strokeWidth={2.2}
          />
        </button>
      ) : (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
          aria-expanded={open}
          aria-haspopup="listbox"
          title={isZh ? '点击切换 AI 形象' : 'Tap to switch companion'}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
            isDark
              ? 'text-[#eef6ff] hover:bg-white/[0.08]'
              : 'text-[#0b192c] hover:bg-black/[0.05]'
          }`}
        >
          <span>{label}</span>
          <ChevronDown
            className={`h-3.5 w-3.5 opacity-60 transition-transform duration-150 ${
              open ? 'rotate-180 opacity-100' : ''
            }`}
            strokeWidth={2.2}
          />
        </button>
      )}

      {statusText && (
        <span
          className={`mt-1 text-[11px] font-medium tracking-wide whitespace-nowrap ${
            isDark ? 'text-sky-200/80' : 'text-slate-500'
          }`}
        >
          {statusText}
        </span>
      )}

      {open && (
        <div
          role="listbox"
          aria-label={isZh ? '切换伴侣形象' : 'Switch companion'}
          onClick={(e) => e.stopPropagation()}
          className={`absolute top-full mt-2.5 z-50 w-[264px] rounded-2xl p-3.5 backdrop-blur-xl i2-pop-in origin-top ${popoverAlignClass} ${
            isDark
              ? 'bg-[#0f172a]/95 text-white border border-white/12 shadow-[0_18px_48px_rgba(0,0,0,0.55)]'
              : 'bg-white/98 text-slate-900 border border-slate-200/90 shadow-[0_18px_48px_rgba(15,23,42,0.16)]'
          }`}
        >
          <div className="mb-2.5 flex items-center justify-between px-1">
            <span className={`text-[12px] font-semibold ${isDark ? 'text-white/90' : 'text-slate-800'}`}>
              {isZh ? '切换形象' : 'Switch Companion'}
            </span>
            <span className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-400'}`}>
              {isZh ? '2 女 · 3 男' : '2 F · 3 M'}
            </span>
          </div>

          <div className="space-y-2.5">
            <div>
              <div className={`mb-1 px-1 text-[10px] font-medium ${isDark ? 'text-rose-200/70' : 'text-slate-400'}`}>
                {isZh ? '女生' : 'Girls'}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {FIXED_GIRL_COMPANIONS.map(renderItem)}
              </div>
            </div>

            <div className={`h-px ${isDark ? 'bg-white/10' : 'bg-slate-100'}`} />

            <div>
              <div className={`mb-1 px-1 text-[10px] font-medium ${isDark ? 'text-sky-200/70' : 'text-slate-400'}`}>
                {isZh ? '男生' : 'Boys'}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {FIXED_BOY_COMPANIONS.map(renderItem)}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
