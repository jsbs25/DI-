import React, { useState } from 'react';
import type { CompanionEdition } from './companionEditions.ts';
import type { CompanionActivity } from './companionLife.ts';

export type CompanionAvatarPhase = 'idle' | 'listening' | 'thinking' | 'speaking' | string;

interface CompanionAvatarProps {
  edition: CompanionEdition;
  size?: number;
  phase?: CompanionAvatarPhase;
  srcOverride?: string;
  activity?: CompanionActivity;
}

// 框内动态头像：像 Muse 头像一样一直在动。
// idle/listening：轻轻上下浮动 + 左右摇摆；thinking：呼吸光圈；speaking：小幅弹跳（说话感）。
// 形象图缺失时显示主题色占位（名字首字），把图片放到 public/assets/companions/ 即自动换上。
export const CompanionAvatar: React.FC<CompanionAvatarProps> = ({ edition, size = 40, phase = 'idle', srcOverride, activity }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const speaking = phase === 'speaking';
  const thinking = phase === 'thinking';
  const sleeping = activity === 'sleep' && !speaking && !thinking;
  const eating = (activity === 'breakfast' || activity === 'lunch' || activity === 'dinner') && !speaking;
  const animClass = speaking ? 'eo-companion-talk' : sleeping ? 'eo-companion-sleep' : eating ? 'eo-companion-eat' : 'eo-companion-idle';
  const imgSrc = srcOverride || edition.avatarSrc;

  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full"
      style={{
        width: size,
        height: size,
        boxShadow: `0 0 0 2px ${edition.theme.ring}, 0 4px 14px rgba(0,0,0,0.28)`,
        background: `linear-gradient(135deg, ${edition.theme.from}, ${edition.theme.to})`,
      }}
      aria-label={edition.name}
      role="img"
    >
      <style>{`
        @keyframes eo-companion-idle-kf {
          0%, 100% { transform: translate(0, 0) rotate(-2deg) scale(1, 1); }
          12% { transform: translate(3%, -5%) rotate(3deg) scale(1, 1); }
          24% { transform: translate(-3%, -2%) rotate(-4deg) scale(1.03, 0.97); }
          36% { transform: translate(0, -9%) rotate(0deg) scale(0.98, 1.04); }
          48% { transform: translate(-4%, -4%) rotate(-3deg) scale(1, 1); }
          60% { transform: translate(4%, -6%) rotate(4deg) scale(1.02, 0.98); }
          72% { transform: translate(1%, -1%) rotate(-1deg) scale(1, 0.94); }
          84% { transform: translate(-2%, -7%) rotate(2deg) scale(1, 1); }
        }
        @keyframes eo-companion-talk-kf {
          0%, 100% { transform: translateY(0) scale(1); }
          25% { transform: translateY(-7%) scale(1.04); }
          55% { transform: translateY(1%) scale(0.99); }
          80% { transform: translateY(-4%) scale(1.02); }
        }
        @keyframes eo-companion-ring-kf {
          0%, 100% { opacity: 0.25; transform: scale(0.92); }
          50% { opacity: 0.7; transform: scale(1.08); }
        }
        @keyframes eo-companion-sleep-kf {
          0%, 100% { transform: scale(1, 1); }
          50% { transform: scale(1.03, 0.97); }
        }
        @keyframes eo-companion-eat-kf {
          0%, 100% { transform: translateY(0) rotate(-1deg); }
          30% { transform: translateY(4%) rotate(1deg); }
          60% { transform: translateY(-2%) rotate(-1deg); }
        }
        @keyframes eo-companion-zzz-kf {
          0% { opacity: 0; transform: translate(0, 0) scale(0.7); }
          25% { opacity: 0.9; }
          100% { opacity: 0; transform: translate(45%, -120%) scale(1.15); }
        }
        .eo-companion-idle { animation: eo-companion-idle-kf 7.5s ease-in-out infinite; }
        .eo-companion-sleep { animation: eo-companion-sleep-kf 3.6s ease-in-out infinite; }
        .eo-companion-eat { animation: eo-companion-eat-kf 1.1s ease-in-out infinite; }
        .eo-companion-zzz { animation: eo-companion-zzz-kf 2.8s ease-out infinite; }
        .eo-companion-talk { animation: eo-companion-talk-kf 0.7s ease-in-out infinite; }
        .eo-companion-ring { animation: eo-companion-ring-kf 1.6s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) {
          .eo-companion-idle, .eo-companion-talk, .eo-companion-ring, .eo-companion-sleep, .eo-companion-eat, .eo-companion-zzz { animation: none; }
        }
      `}</style>
      {sleeping && (
        <span
          aria-hidden="true"
          className="eo-companion-zzz pointer-events-none absolute right-[8%] top-[6%] font-bold leading-none"
          style={{ color: edition.theme.text, fontSize: Math.round(size * 0.3), textShadow: '0 1px 4px rgba(255,255,255,0.7)' }}
        >
          Z
        </span>
      )}
      {thinking && (
        <span
          aria-hidden="true"
          className="eo-companion-ring pointer-events-none absolute inset-0 rounded-full border-2"
          style={{ borderColor: edition.theme.ring }}
        />
      )}
      {!imgFailed ? (
        <img
          src={imgSrc}
          alt={edition.name}
          draggable={false}
          onError={() => setImgFailed(true)}
          className={`${animClass} h-full w-full object-cover`}
        />
      ) : (
        <span
          aria-hidden="true"
          className={`${animClass} font-bold leading-none`}
          style={{ color: edition.theme.text, fontSize: Math.round(size * 0.42) }}
        >
          {edition.name.slice(0, 1)}
        </span>
      )}
    </span>
  );
};
