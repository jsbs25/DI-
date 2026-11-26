import React, { useEffect, useRef, useState } from 'react';
import type { Language } from '../../types/index.ts';
import type { CompanionEdition } from '../ai/companionEditions.ts';
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import { getReadingPhrase, useCompanionLife } from '../ai/companionLife.ts';

// 陪读伴侣：走在书里（页面底部小范围散步），不挡视线；偶尔冒一句鼓励/夸夸。
// 点它会唤醒悬浮 AI 聊天；右上角小叉可以本次阅读先藏起来。
export const ReadingCompanion: React.FC<{ edition: CompanionEdition; lang: Language }> = ({ edition, lang }) => {
  const isZh = lang !== 'en';
  const life = useCompanionLife(edition, null);
  const [hidden, setHidden] = useState(false);
  const [bubble, setBubble] = useState<string | null>(null);
  const idxRef = useRef(0);

  useEffect(() => {
    if (hidden) return;
    let timer = 0;
    let hideTimer = 0;
    const schedule = (first: boolean) => {
      const delay = first ? 45000 : (3 + Math.random() * 3) * 60 * 1000;
      timer = window.setTimeout(fire, delay);
    };
    const fire = () => {
      setBubble(getReadingPhrase(edition.id, idxRef.current, isZh));
      idxRef.current += 1;
      hideTimer = window.setTimeout(() => setBubble(null), 10000);
      schedule(false);
    };
    schedule(true);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(hideTimer);
    };
  }, [edition, isZh, hidden]);

  if (hidden) return null;

  const wake = () => {
    window.dispatchEvent(new Event('one-open-live-companion'));
  };

  return (
    <div className="pointer-events-none fixed bottom-24 right-3 z-30 flex w-[190px] flex-col items-end select-none">
      <style>{`
        @keyframes eo-read-walk-kf {
          0%, 100% { transform: translateX(0) translateY(0) scaleX(1); }
          22% { transform: translateX(-58px) translateY(-3px) scaleX(1); }
          26% { transform: translateX(-64px) translateY(0) scaleX(-1); }
          48% { transform: translateX(-118px) translateY(-3px) scaleX(-1); }
          52% { transform: translateX(-124px) translateY(0) scaleX(1); }
          74% { transform: translateX(-56px) translateY(-3px) scaleX(1); }
          78% { transform: translateX(-50px) translateY(0) scaleX(-1); }
        }
        .eo-read-walk { animation: eo-read-walk-kf 16s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .eo-read-walk { animation: none; } }
      `}</style>
      {bubble && (
        <button
          type="button"
          onClick={wake}
          className="pointer-events-auto mb-2 max-w-[190px] rounded-2xl rounded-br-sm border px-3 py-2 text-left text-[12px] font-medium leading-snug shadow-[0_8px_24px_rgba(0,0,0,0.35)] backdrop-blur-md transition hover:brightness-110 cursor-pointer"
          style={{
            WebkitBackdropFilter: 'blur(12px)',
            background: `linear-gradient(135deg, ${edition.theme.from}E6, ${edition.theme.to}E6)`,
            borderColor: edition.theme.ring,
            color: edition.theme.text,
          }}
        >
          {bubble}
        </button>
      )}
      <div className="relative">
        <button
          type="button"
          onClick={wake}
          aria-label={isZh ? `和${edition.name}聊天` : `Chat with ${edition.nameEn}`}
          className="eo-read-walk pointer-events-auto block cursor-pointer transition hover:scale-105 active:scale-95"
        >
          <CompanionAvatar edition={edition} size={62} phase="idle" srcOverride={life.avatarSrc} outfitKey={life.outfitKey} activity={life.activity} frameless behavior="studying" />
        </button>
        <button
          type="button"
          onClick={() => setHidden(true)}
          aria-label={isZh ? '先藏起来' : 'Hide for now'}
          className="pointer-events-auto absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/55 text-[10px] leading-none text-white cursor-pointer"
        >
          ×
        </button>
      </div>
    </div>
  );
};
