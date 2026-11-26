import React, { useMemo } from 'react';
import type { Language } from '../../types/index.ts';
import type { CompanionEdition } from '../ai/companionEditions.ts';
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import { useCompanionLife } from '../ai/companionLife.ts';

// 001/002 专属主界面氛围层：只留氛围，不挡庭院。
// 002（妻子）全粉色少女感：粉色光晕、漂浮爱心、成成在庭院里散步；
// 001（本人）暖金光晕、漂浮爱心、晓晓散步。普通会员看不到这一层。

export const LoveHomeLayer: React.FC<{ edition: CompanionEdition; lang: Language }> = ({ edition, lang }) => {
  const isZh = lang !== 'en';
  const romantic = edition.id === 'chengcheng';
  const life = useCompanionLife(edition, null);

  const hearts = useMemo(
    () =>
      Array.from({ length: romantic ? 20 : 14 }, (_, i) => ({
        left: `${(i * 71) % 96 + 2}%`,
        size: 10 + ((i * 37) % 14),
        delay: `${(i % 7) * 1.7}s`,
        duration: `${11 + (i % 5) * 2.4}s`,
        opacity: 0.25 + ((i * 13) % 40) / 100,
      })),
    [romantic],
  );

  const wake = () => window.dispatchEvent(new Event('one-open-live-companion'));
  const accent = romantic ? '#FF8FB1' : '#F0CD8C';

  return (
    <div className="pointer-events-none fixed inset-0 z-20 overflow-hidden" aria-hidden={false}>
      <style>{`
        @keyframes eo-love-float-kf {
          0% { transform: translateY(12vh) rotate(-8deg) scale(0.8); opacity: 0; }
          12% { opacity: var(--eo-love-o, 0.4); }
          88% { opacity: var(--eo-love-o, 0.4); }
          100% { transform: translateY(-88vh) rotate(10deg) scale(1.05); opacity: 0; }
        }
        @keyframes eo-love-walk-kf {
          0%, 100% { transform: translateX(0); }
          50% { transform: translateX(min(46vw, 340px)); }
        }
        @keyframes eo-love-glow-kf {
          0%, 100% { opacity: 0.55; }
          50% { opacity: 0.9; }
        }
        .eo-love-heart { animation: eo-love-float-kf linear infinite; }
        .eo-love-walk { animation: eo-love-walk-kf 26s ease-in-out infinite; }
        .eo-love-glow { animation: eo-love-glow-kf 5s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) {
          .eo-love-heart, .eo-love-walk, .eo-love-glow { animation: none; }
        }
      `}</style>

      {/* 氛围光晕（001 暖金；002 不铺粉色光晕，粉色只给建筑和导航） */}
      {!romantic && (
        <div
          className="eo-love-glow absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 90% 55% at 50% 0%, rgba(240,205,140,0.20), transparent 60%), radial-gradient(ellipse 120% 70% at 50% 115%, rgba(64,160,150,0.16), transparent 65%)',
          }}
        />
      )}

      {/* 漂浮爱心 */}
      {hearts.map((h, i) => (
        <svg
          key={i}
          className="eo-love-heart absolute bottom-0"
          style={{
            left: h.left,
            width: h.size,
            height: h.size,
            animationDelay: h.delay,
            animationDuration: h.duration,
            ['--eo-love-o' as string]: h.opacity,
          }}
          viewBox="0 0 24 24"
          fill={accent}
          aria-hidden="true"
        >
          <path d="M12 21s-7.5-4.9-10-9.3C.4 8.6 2.3 5 5.7 5c2 0 3.4 1.1 4.3 2.4h4C15 6.1 16.4 5 18.4 5c3.4 0 5.3 3.6 3.7 6.7C19.5 16.1 12 21 12 21z" transform="scale(0.92) translate(1,0)" />
        </svg>
      ))}

      {/* 伴侣在庭院里散步（无框真角色） */}
      <div className="absolute bottom-[calc(5.4rem+var(--one-safe-bottom))] left-3">
        <button
          type="button"
          onClick={wake}
          className="eo-love-walk pointer-events-auto block cursor-pointer transition hover:scale-105 active:scale-95"
          aria-label={isZh ? `和${edition.name}聊天` : `Chat with ${edition.nameEn}`}
        >
          <CompanionAvatar edition={edition} size={84} phase="idle" activity={life.activity} outfitKey={life.outfitKey} srcOverride={life.avatarSrc} walking frameless />
        </button>
      </div>
    </div>
  );
};
