import React, { useEffect, useRef, useState } from 'react';
import type { Language } from '../../types/index.ts';
import type { CompanionEdition } from '../ai/companionEditions.ts';
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import { getReadingPhrase, useCompanionLife } from '../ai/companionLife.ts';

// 陪读伴侣（书上坐着版）：打开书以后伙伴坐在书页上边缘，脚悬着晃、左右看看，
// 不挡正文字；点它分析当前这一页。右上角小叉可以本次阅读先藏起来。
export const ReadingCompanion: React.FC<{
  edition: CompanionEdition;
  lang: Language;
  busy?: boolean;
  onAnalyze?: () => void;
}> = ({ edition, lang, busy = false, onAnalyze }) => {
  const isZh = lang !== 'en';
  const life = useCompanionLife(edition, null);
  const [hidden, setHidden] = useState(false);
  const [bubble, setBubble] = useState<string | null>(
    isZh ? '点我帮你分析这一页' : 'Tap me to explain this page',
  );
  const idxRef = useRef(0);

  useEffect(() => {
    if (hidden) return;
    let timer = 0;
    let hideTimer = 0;
    const schedule = (first: boolean) => {
      const delay = first ? 14000 : (3 + Math.random() * 3) * 60 * 1000;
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

  const tap = () => {
    setBubble(null);
    if (onAnalyze) onAnalyze();
    else window.dispatchEvent(new Event('one-open-live-companion'));
  };

  return (
    <div className="pointer-events-none fixed left-1/2 top-[calc(env(safe-area-inset-top)+58px)] z-30 flex -translate-x-1/2 flex-col items-center select-none">
      <style>{`
        @keyframes eo-sit-on-book-kf {
          0%, 100% { transform: translateY(0) rotate(0deg); }
          18% { transform: translateY(-2px) rotate(-2deg); }
          38% { transform: translateY(0) rotate(0deg); }
          55% { transform: translateY(-2px) rotate(2deg); }
          74% { transform: translateY(0) rotate(0deg); }
          88% { transform: translateY(-1px) rotate(-1deg); }
        }
        .eo-sit-on-book { animation: eo-sit-on-book-kf 5.2s ease-in-out infinite; transform-origin: 50% 85%; }
        @media (prefers-reduced-motion: reduce) { .eo-sit-on-book { animation: none; } }
      `}</style>
      <div className="relative flex items-start">
        <button
          type="button"
          onClick={tap}
          aria-label={isZh ? `让${edition.name}分析这一页` : `Ask ${edition.nameEn} to explain this page`}
          className="eo-sit-on-book pointer-events-auto block cursor-pointer transition hover:scale-105 active:scale-95"
        >
          <CompanionAvatar
            edition={edition}
            size={78}
            phase={busy ? 'thinking' : 'idle'}
            srcOverride={life.avatarSrc}
            outfitKey={life.outfitKey}
            activity={life.activity}
            frameless
            behavior={busy ? 'studying' : 'normal'}
          />
        </button>
        {bubble && !busy && (
          <button
            type="button"
            onClick={tap}
            className="pointer-events-auto ml-1 mt-2 max-w-[170px] rounded-2xl rounded-bl-sm border px-3 py-2 text-left text-[12px] font-medium leading-snug shadow-[0_8px_24px_rgba(0,0,0,0.25)] backdrop-blur-md transition hover:brightness-110 cursor-pointer"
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
        <button
          type="button"
          onClick={() => setHidden(true)}
          aria-label={isZh ? '先藏起来' : 'Hide for now'}
          className="pointer-events-auto absolute -left-2 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/55 text-[10px] leading-none text-white cursor-pointer"
        >
          ×
        </button>
      </div>
    </div>
  );
};
