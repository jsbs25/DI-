import React, { useState } from 'react';
import type { CompanionEdition } from './companionEditions.ts';

export type CompanionAvatarPhase = 'idle' | 'listening' | 'thinking' | 'speaking' | string;

interface CompanionAvatarProps {
  edition: CompanionEdition;
  size?: number;
  phase?: CompanionAvatarPhase;
}

// 框内动态头像：像 Muse 头像一样一直在动。
// idle/listening：轻轻上下浮动 + 左右摇摆；thinking：呼吸光圈；speaking：小幅弹跳（说话感）。
// 形象图缺失时显示主题色占位（名字首字），把图片放到 public/assets/companions/ 即自动换上。
export const CompanionAvatar: React.FC<CompanionAvatarProps> = ({ edition, size = 40, phase = 'idle' }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const speaking = phase === 'speaking';
  const thinking = phase === 'thinking';
  const animClass = speaking ? 'eo-companion-talk' : 'eo-companion-idle';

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
        .eo-companion-idle { animation: eo-companion-idle-kf 7.5s ease-in-out infinite; }
        .eo-companion-talk { animation: eo-companion-talk-kf 0.7s ease-in-out infinite; }
        .eo-companion-ring { animation: eo-companion-ring-kf 1.6s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) {
          .eo-companion-idle, .eo-companion-talk, .eo-companion-ring { animation: none; }
        }
      `}</style>
      {thinking && (
        <span
          aria-hidden="true"
          className="eo-companion-ring pointer-events-none absolute inset-0 rounded-full border-2"
          style={{ borderColor: edition.theme.ring }}
        />
      )}
      {!imgFailed ? (
        <img
          src={edition.avatarSrc}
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
