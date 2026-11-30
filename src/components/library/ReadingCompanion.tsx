import React, { useEffect, useRef, useState } from 'react';
import type { Language } from '../../types/index.ts';
import type { CompanionEdition } from '../ai/companionEditions.ts';
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import { faceEmotionFromText } from '../ai/companionEmotions.ts';
import { createCompanionVisemeSource } from '../ai/visemeSource.ts';
import { getReadingPhrase, useCompanionLife } from '../ai/companionLife.ts';
import { useAgentUiState } from '../../agent/uiStateManager.ts';

// 陪读伴侣（书上坐着版）：打开书以后伙伴坐在书页上边缘，脚悬着晃、左右看看，
// 不挡正文字；点它弹出真功能菜单：分析这一页 / 朗读这一页 / 翻译这一页 / 问伙伴。
// 右上角小叉可以本次阅读先藏起来。
export const ReadingCompanion: React.FC<{
  edition: CompanionEdition;
  lang: Language;
  busy?: boolean;
  speaking?: boolean;
  onAnalyze?: () => void;
  onReadAloud?: () => void;
  onTranslatePage?: () => void;
  onAsk?: () => void;
}> = ({ edition, lang, busy = false, speaking = false, onAnalyze, onReadAloud, onTranslatePage, onAsk }) => {
  const isZh = lang !== 'en';
  const agentSnap = useAgentUiState();
  const life = useCompanionLife(edition, agentSnap.liveWeather ?? null);
  const [hidden, setHidden] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [bubble, setBubble] = useState<string | null>(
    isZh ? '点我，我来帮你读这一页' : 'Tap me, I can help with this page',
  );
  const idxRef = useRef(0);
  // 逐音口型（用户定版 2026-11-28）：朗读时按文字逐字对口型
  const readingVisemeSourceRef = useRef<(() => ReturnType<ReturnType<typeof createCompanionVisemeSource>>) | null>(null);
  if (!readingVisemeSourceRef.current) {
    readingVisemeSourceRef.current = createCompanionVisemeSource();
  }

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
    if (onAnalyze || onReadAloud || onTranslatePage || onAsk) {
      setMenuOpen((open) => !open);
    } else {
      window.dispatchEvent(new Event('one-open-live-companion'));
    }
  };

  const runAction = (action?: () => void) => {
    setMenuOpen(false);
    setBubble(null);
    action?.();
  };

  const menuItems: { label: string; action?: () => void; active?: boolean }[] = [
    { label: isZh ? '分析这一页' : 'Explain this page', action: onAnalyze },
    {
      label: speaking ? (isZh ? '停止朗读' : 'Stop reading') : isZh ? '朗读这一页' : 'Read aloud',
      action: onReadAloud,
      active: speaking,
    },
    { label: isZh ? '翻译这一页' : 'Translate this page', action: onTranslatePage },
    { label: isZh ? `问${edition.name}` : `Ask ${edition.nameEn}`, action: onAsk },
  ].filter((item) => item.action);

  return (
    <div className="pointer-events-none fixed left-1/2 top-[calc(env(safe-area-inset-top)+58px)] z-30 flex -translate-x-1/2 flex-col items-center select-none">
      {/* 用户定版（2026-11-28）：头像整体不晃不跳，坐书上也安静坐着 */}
      <div className="relative flex items-start">
        <button
          type="button"
          onClick={tap}
          aria-label={isZh ? `让${edition.name}分析这一页` : `Ask ${edition.nameEn} to explain this page`}
          className="pointer-events-auto block cursor-pointer transition hover:scale-105 active:scale-[0.96]"
        >
          <CompanionAvatar
            edition={edition}
            size={78}
            phase={speaking ? 'speaking' : busy ? 'thinking' : 'idle'}
            visemeSource={readingVisemeSourceRef.current}
            srcOverride={life.avatarSrc}
            outfitKey={life.outfitKey}
            activity={life.activity}
            frameless
            behavior={busy ? 'studying' : 'normal'}
            working={busy}
            emotion={faceEmotionFromText(bubble ?? '').emotion}
            emotionIntensity={faceEmotionFromText(bubble ?? '').intensity}
          />
        </button>
        {bubble && !busy && !menuOpen && (
          <button
            type="button"
            onClick={tap}
            className="pointer-events-auto ml-1 mt-2 max-w-[170px] rounded-2xl rounded-bl-sm border px-3 py-2 text-left text-[12px] font-medium leading-snug shadow-[0_8px_24px_rgba(60,50,35,0.25)] backdrop-blur-md transition hover:brightness-110 cursor-pointer"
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
          className="pointer-events-auto absolute -left-2 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[rgba(33,29,23,0.55)] text-[10px] leading-none text-[#FFF8F0] cursor-pointer"
        >
          ×
        </button>
      </div>
      {menuOpen && menuItems.length > 0 && (
        <div
          className="pointer-events-auto mt-1.5 flex flex-col gap-1 rounded-2xl border p-1.5 shadow-[0_12px_32px_rgba(60,50,35,0.32)] backdrop-blur-md"
          style={{
            WebkitBackdropFilter: 'blur(12px)',
            background: `linear-gradient(160deg, ${edition.theme.from}F2, ${edition.theme.to}F2)`,
            borderColor: edition.theme.ring,
          }}
        >
          {menuItems.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => runAction(item.action)}
              className="rounded-xl px-3.5 py-2 text-left text-[13px] font-semibold leading-none transition hover:brightness-110 active:scale-[0.96] cursor-pointer"
              style={{
                color: edition.theme.text,
                background: item.active ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.18)',
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
