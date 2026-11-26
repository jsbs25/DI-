import React, { useState } from 'react';
import type { CompanionEdition } from './companionEditions.ts';
import type { CompanionActivity, CompanionOutfitKey } from './companionLife.ts';

export type CompanionAvatarPhase = 'idle' | 'listening' | 'thinking' | 'speaking' | string;

interface CompanionAvatarProps {
  edition: CompanionEdition;
  size?: number;
  phase?: CompanionAvatarPhase;
  activity?: CompanionActivity;
  outfitKey?: CompanionOutfitKey;
  walking?: boolean;
  srcOverride?: string;
}

// 活体伴侣：用设计图的样子（用户确认的调皮版），但一直在动——
// 呼吸、摇摆、偶尔蹦一下、走路时摇摇晃晃、说话时弹跳、睡觉时慢呼吸冒 Zzz。
// 换装/吃饭/睡觉由 companionLife 切换形象图（srcOverride）。
export const CompanionAvatar: React.FC<CompanionAvatarProps> = ({
  edition,
  size = 40,
  phase = 'idle',
  activity = 'study',
  walking = false,
  srcOverride,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const speaking = phase === 'speaking';
  const thinking = phase === 'thinking';
  const sleeping = activity === 'sleep' && !speaking;
  const eating = (activity === 'breakfast' || activity === 'lunch' || activity === 'dinner') && !speaking;
  const animClass = speaking
    ? 'eo-alive-talk'
    : walking
      ? 'eo-alive-walk'
      : sleeping
        ? 'eo-alive-sleep'
        : eating
          ? 'eo-alive-eat'
          : 'eo-alive-idle';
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
        @keyframes eo-alive-idle-kf {
          0%, 100% { transform: translateY(0) rotate(-1.6deg) scale(1, 1); }
          18% { transform: translateY(-3.5%) rotate(1.6deg) scale(1.01, 0.99); }
          36% { transform: translateY(0.5%) rotate(-1deg) scale(0.99, 1.01); }
          52% { transform: translateY(-8%) rotate(2deg) scale(1.03, 0.96); }
          58% { transform: translateY(1%) rotate(-2deg) scale(0.97, 1.04); }
          64% { transform: translateY(-4%) rotate(1deg) scale(1.01, 0.99); }
          82% { transform: translateY(-2%) rotate(-1.6deg) scale(1, 1); }
        }
        @keyframes eo-alive-talk-kf {
          0%, 100% { transform: translateY(0) scale(1, 1); }
          25% { transform: translateY(-6%) scale(1.04, 0.97); }
          55% { transform: translateY(1%) scale(0.98, 1.03); }
          80% { transform: translateY(-3.5%) scale(1.02, 0.99); }
        }
        @keyframes eo-alive-walk-kf {
          0%, 100% { transform: translateY(0) rotate(-3.2deg); }
          50% { transform: translateY(-5%) rotate(3.2deg); }
        }
        @keyframes eo-alive-sleep-kf {
          0%, 100% { transform: scale(1, 1); }
          50% { transform: scale(1.025, 0.98); }
        }
        @keyframes eo-alive-eat-kf {
          0%, 100% { transform: translateY(0) rotate(-1deg); }
          35% { transform: translateY(3%) rotate(1.2deg); }
          65% { transform: translateY(-2%) rotate(-1deg); }
        }
        @keyframes eo-alive-ring-kf {
          0%, 100% { opacity: 0.25; transform: scale(0.92); }
          50% { opacity: 0.7; transform: scale(1.08); }
        }
        @keyframes eo-alive-zzz-kf {
          0% { opacity: 0; transform: translate(0, 0) scale(0.7); }
          30% { opacity: 0.95; }
          100% { opacity: 0; transform: translate(38%, -110%) scale(1.2); }
        }
        @keyframes eo-alive-fadein-kf {
          0% { opacity: 0.25; }
          100% { opacity: 1; }
        }
        .eo-alive-idle { animation: eo-alive-idle-kf 6.5s ease-in-out infinite; }
        .eo-alive-talk { animation: eo-alive-talk-kf 0.7s ease-in-out infinite; }
        .eo-alive-walk { animation: eo-alive-walk-kf 0.62s ease-in-out infinite; }
        .eo-alive-sleep { animation: eo-alive-sleep-kf 3.8s ease-in-out infinite; }
        .eo-alive-eat { animation: eo-alive-eat-kf 1.1s ease-in-out infinite; }
        .eo-alive-ring { animation: eo-alive-ring-kf 1.6s ease-in-out infinite; }
        .eo-alive-zzz { animation: eo-alive-zzz-kf 2.8s ease-out infinite; }
        .eo-alive-img { animation: eo-alive-fadein-kf 0.6s ease-out; }
        @media (prefers-reduced-motion: reduce) {
          .eo-alive-idle, .eo-alive-talk, .eo-alive-walk, .eo-alive-sleep, .eo-alive-eat, .eo-alive-ring, .eo-alive-zzz, .eo-alive-img { animation: none; }
        }
      `}</style>
      {thinking && (
        <span
          aria-hidden="true"
          className="eo-alive-ring pointer-events-none absolute inset-0 z-10 rounded-full border-2"
          style={{ borderColor: edition.theme.ring }}
        />
      )}
      {sleeping && (
        <span
          aria-hidden="true"
          className="eo-alive-zzz pointer-events-none absolute right-[10%] top-[8%] z-10 font-bold leading-none"
          style={{ color: edition.theme.text, fontSize: Math.round(size * 0.3), textShadow: '0 1px 4px rgba(255,255,255,0.75)' }}
        >
          Z
        </span>
      )}
      {!imgFailed ? (
        <img
          key={imgSrc.slice(0, 64)}
          src={imgSrc}
          alt={edition.name}
          draggable={false}
          onError={() => setImgFailed(true)}
          className={`${animClass} eo-alive-img h-full w-full object-cover`}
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
