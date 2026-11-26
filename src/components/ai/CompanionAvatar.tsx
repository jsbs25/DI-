import React from 'react';
import type { CompanionEdition } from './companionEditions.ts';
import type { CompanionActivity, CompanionOutfitKey } from './companionLife.ts';
import { LiveCompanion } from './LiveCompanion.tsx';

export type CompanionAvatarPhase = 'idle' | 'listening' | 'thinking' | 'speaking' | string;

interface CompanionAvatarProps {
  edition: CompanionEdition;
  size?: number;
  phase?: CompanionAvatarPhase;
  activity?: CompanionActivity;
  outfitKey?: CompanionOutfitKey;
  walking?: boolean;
}

// 活体伴侣头像：框里住着一个能动的角色（眨眼/呼吸/说话/走路/吃饭/睡觉），不是图片。
export const CompanionAvatar: React.FC<CompanionAvatarProps> = ({
  edition,
  size = 40,
  phase = 'idle',
  activity = 'study',
  outfitKey = 'base',
  walking = false,
}) => {
  const thinking = phase === 'thinking';

  return (
    <span
      className="relative inline-flex shrink-0 items-end justify-center overflow-hidden rounded-full"
      style={{
        width: size,
        height: size,
        boxShadow: `0 0 0 2px ${edition.theme.ring}, 0 4px 14px rgba(0,0,0,0.28)`,
        background: `linear-gradient(160deg, ${edition.theme.from}55, ${edition.theme.to}55), radial-gradient(circle at 50% 30%, rgba(255,255,255,0.35), transparent 65%)`,
      }}
      aria-label={edition.name}
      role="img"
    >
      <style>{`
        @keyframes eo-companion-ring-kf {
          0%, 100% { opacity: 0.25; transform: scale(0.92); }
          50% { opacity: 0.7; transform: scale(1.08); }
        }
        .eo-companion-ring { animation: eo-companion-ring-kf 1.6s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) {
          .eo-companion-ring { animation: none; }
        }
      `}</style>
      {thinking && (
        <span
          aria-hidden="true"
          className="eo-companion-ring pointer-events-none absolute inset-0 z-10 rounded-full border-2"
          style={{ borderColor: edition.theme.ring }}
        />
      )}
      <LiveCompanion
        edition={edition}
        size={Math.round(size * 0.92)}
        phase={phase}
        activity={activity}
        outfitKey={outfitKey}
        walking={walking}
      />
    </span>
  );
};
