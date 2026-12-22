import React from 'react';
import { useJarvisBusState, jarvisBus } from '../../services/jarvis/jarvisBus.ts';
import type { Language } from '../../types/index.ts';

interface JarvisSwitchButtonProps {
  lang: Language;
  compact?: boolean;
  className?: string;
}

/**
 * Minimalist "贾维斯" (J.A.R.V.I.S.) background consciousness switch placed right beside the ONE wordmark.
 * One click toggles the high-sensitivity background voice daemon on/off.
 */
export const JarvisSwitchButton: React.FC<JarvisSwitchButtonProps> = ({
  lang,
  compact = false,
  className = '',
}) => {
  const { active, phase, inputLevel, outputLevel } = useJarvisBusState();
  const isZh = lang === 'zh';
  const isAr = lang === 'ar';
  const label = isZh ? '贾维斯' : isAr ? 'جارفيس' : 'Jarvis';

  const level = Math.max(inputLevel, outputLevel);
  const bar1 = active ? Math.max(4, Math.min(13, 4 + level * 11)) : 4;
  const bar2 = active ? Math.max(5, Math.min(14, 6 + level * 12)) : 4;
  const bar3 = active ? Math.max(4, Math.min(12, 4 + level * 9)) : 4;

  const isBusy = phase === 'executing' || phase === 'connecting';

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        jarvisBus.dispatch({ type: 'toggle' });
      }}
      aria-pressed={active}
      title={
        active
          ? isZh
            ? '贾维斯后台运行中 · 点击关闭 (Option + Space)'
            : 'J.A.R.V.I.S. active in background · Click to turn off'
          : isZh
            ? '开启贾维斯后台语音中枢 · 轻声直说即可操控全站 (Option + Space)'
            : 'Enable J.A.R.V.I.S. background voice control (Alt + Space)'
      }
      className={`group inline-flex items-center gap-1.5 rounded-[6px] border transition-colors duration-150 cursor-pointer shrink-0 select-none ${
        compact ? 'h-8 w-8 justify-center px-0' : 'h-8 px-2.5'
      } ${
        active
          ? 'border-[#141413] bg-[#141413] text-[#F4F3EE]'
          : 'border-[var(--hairline-strong)] bg-transparent text-[var(--ink-stone)] hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)]'
      } ${className}`}
    >
      {active ? (
        <span className="inline-flex items-center gap-[2px] h-3.5" aria-hidden="true">
          <span
            className={`w-[2px] rounded-full transition-all duration-75 ${
              isBusy ? 'bg-[#E0523C] animate-pulse' : 'bg-[#E0523C]'
            }`}
            style={{ height: `${bar1}px` }}
          />
          <span
            className="w-[2px] rounded-full bg-[#F4F3EE] transition-all duration-75"
            style={{ height: `${bar2}px` }}
          />
          <span
            className="w-[2px] rounded-full bg-[#E0523C] transition-all duration-75"
            style={{ height: `${bar3}px` }}
          />
        </span>
      ) : (
        <span
          className="h-1.5 w-1.5 rounded-full bg-[var(--ink-archive)] group-hover:bg-[var(--accent-vermilion)] transition-colors"
          aria-hidden="true"
        />
      )}
      {!compact && (
        <span className="text-[12px] font-normal tracking-[0.04em] whitespace-nowrap leading-none">
          {label}
        </span>
      )}
    </button>
  );
};
