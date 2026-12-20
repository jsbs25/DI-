import React from 'react';
import type { FixedCompanionId } from './companionEditions.ts';
import { WorkingDots } from './WorkingDots.tsx';

interface FixedCompanionPickerProps {
  selectedId: FixedCompanionId;
  onSelect: (id: FixedCompanionId) => void;
  /** 兼容旧调用：旧伙伴名已按 Boss 2026-12-01 定版删除，传入的展示名不再显示 */
  displayName?: string;
  /** 可选下方/旁侧状态短字（如“搜索天气”“正在查资料…”） */
  statusText?: string | null;
  /** 实时通话中时显示微弱语音状态指示点 */
  liveDotColor?: 'sky' | 'emerald' | null;
  isZh?: boolean;
  /** pill：AI 中心头像正下方的洁白名牌；compact：顶栏或语言中心里的精致文字 */
  variant?: 'pill' | 'compact';
  isDark?: boolean;
  /** 兼容旧调用（原弹层对齐），现无弹层 */
  align?: 'center' | 'right' | 'left';
}

/**
 * ONE AI 名牌（Boss 2026-12-01 定版）：旧伙伴名（辰辰/晓晓/念念/阿泽等）与
 * 旧虚拟人物选单全删，活体形态独立呈现，不与旧人物叠加共存。
 * 此处只显示「ONE AI」+ 状态短字，不再提供形象切换；声音路由不变
 * （edition 仍在内部决定谷歌声音，界面不再露出旧名字）。
 */
export const FixedCompanionPicker: React.FC<FixedCompanionPickerProps> = ({
  statusText,
  liveDotColor = null,
  variant = 'pill',
  isDark = false,
}) => {
  const label = 'ONE AI';

  return (
    <div className="relative inline-flex flex-col items-center">
      {variant === 'pill' ? (
        <span className="relative z-20 inline-flex items-center gap-1.5 rounded-full bg-[var(--i2-glass-bg-strong)] px-4 py-1 text-[15px] font-semibold tracking-tight text-[var(--i2-text)] shadow-[0_6px_20px_rgba(38,41,46,0.10)] ring-1 ring-black/[0.05] whitespace-nowrap">
          {liveDotColor && (
            <span
              className={`h-2 w-2 rounded-full ${
                liveDotColor === 'sky' ? 'bg-[var(--i2-seal)]' : 'bg-[var(--i2-silver-2)]'
              }`}
            />
          )}
          <span>{label}</span>
        </span>
      ) : (
        <span
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold whitespace-nowrap ${
            isDark ? 'text-[#F4F6F9]' : 'text-[var(--i2-text)]'
          }`}
        >
          <span>{label}</span>
        </span>
      )}

      {statusText && (
        <span
          className={`mt-1 inline-flex items-center gap-1 text-[11px] font-medium tracking-wide whitespace-nowrap ${
            isDark ? 'text-sky-200/80' : 'text-[var(--i2-text-tertiary)]'
          }`}
        >
          {/* 实时动态（2026-12-01）：干活中的状态（以 … 结尾）带跳动点，跟真实工具执行同步 */}
          {/…$|\.\.\.$/.test(statusText) && <WorkingDots className="scale-75" />}
          {statusText}
        </span>
      )}
    </div>
  );
};
