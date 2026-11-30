import React from 'react';
import type { Language } from '../../types/index.ts';
import type { CompanionEdition } from '../ai/companionEditions.ts';

// 001/002 专属主界面氛围层：只留氛围，不挡庭院。
// 002（妻子）：柔粉浪漫光晕；001（本人）暖金光晕。普通会员看不到这一层。
// Boss 定版（2026-11-29）：完全安静——漂浮爱心与光晕脉动动画全部去掉，只留静态柔光。
// 伴侣只有一个（悬浮 AI 里的那个），进庭院后自己下来逛花园，这里不放第二个。

export const LoveHomeLayer: React.FC<{ edition: CompanionEdition; lang: Language; memberNumber?: string | null }> = ({ edition, lang, memberNumber }) => {
  // 五位虚拟人物已删除：氛围按账号分（002 柔粉 / 001 暖金），不再按伙伴 id 分。
  const romantic = memberNumber === '00002' || edition.memberNumber === '00002';

  return (
    <div
      className={`pointer-events-none fixed inset-0 z-20 overflow-hidden${romantic ? ' pink-theme' : ''}`}
      data-pink-theme={romantic ? 'true' : undefined}
      aria-hidden={false}
    >
      {/* 氛围光晕（静态，无脉动）：001 暖金；002 柔粉 */}
      <div
        className="absolute inset-0"
        style={{
          background: romantic
            ? 'radial-gradient(ellipse 90% 55% at 50% 0%, var(--pink-rose-glow, rgba(244,114,182,0.24)), transparent 60%), radial-gradient(ellipse 120% 70% at 50% 115%, rgba(251,207,232,0.18), transparent 65%)'
            : 'radial-gradient(ellipse 90% 55% at 50% 0%, rgba(240,205,140,0.20), transparent 60%), radial-gradient(ellipse 120% 70% at 50% 115%, rgba(64,160,150,0.16), transparent 65%)',
        }}
      />

      {/* 伴侣只有一个（悬浮 AI 里的那个，进庭院后自己下来逛花园），这里不再放第二个 */}
    </div>
  );
};
