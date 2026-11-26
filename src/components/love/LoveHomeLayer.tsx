import React, { useEffect, useMemo, useState } from 'react';
import type { Language } from '../../types/index.ts';
import type { CompanionEdition } from '../ai/companionEditions.ts';
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import { useCompanionLife } from '../ai/companionLife.ts';

// 001/002 专属主界面：拥有爱情的庭院（新设计）。
// 玫瑰（002）/ 暖金（001）氛围光晕、漂浮爱心、爱情横幅、图书馆/语言中心入口卡、
// 情侣打卡卡、活体伴侣在庭院里散步。普通会员看不到这一层。

const LOVE_PHRASES: Record<string, string[]> = {
  xiaoxiao: [
    '老公，好好学习哦',
    '欢迎回家',
    '晓晓一直在等你哦',
    '今天也要开开心心的',
    '你认真学习的样子最帅了',
  ],
  chengcheng: [
    '老婆，我爱你，好好学习哦',
    '一生一世，只爱你一个',
    '往后余生，都是你',
    '你是我所有温柔的来源',
    '马晓梅，我爱你',
  ],
};

const LOVE_PHRASES_EN: Record<string, string[]> = {
  xiaoxiao: [
    'Study well, my love',
    'Welcome home',
    'Xiaoxiao has been waiting for you',
    'Have a happy day today',
    'You look best when you focus',
  ],
  chengcheng: [
    'I love you. Study well, my dear',
    'One life, only you',
    'For the rest of my life, it is you',
    'You are the source of all my tenderness',
    'Xiaomei, I love you',
  ],
};

export const LoveHomeLayer: React.FC<{
  edition: CompanionEdition;
  lang: Language;
  onNavigate?: (tab: string) => void;
}> = ({ edition, lang, onNavigate }) => {
  const isZh = lang !== 'en';
  const romantic = edition.id === 'chengcheng';
  const life = useCompanionLife(edition, null);
  const phrases = (isZh ? LOVE_PHRASES : LOVE_PHRASES_EN)[edition.id] ?? LOVE_PHRASES.xiaoxiao;
  const [phraseIdx, setPhraseIdx] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setPhraseIdx((i) => (i + 1) % phrases.length), 5200);
    return () => window.clearInterval(id);
  }, [phrases.length]);

  const hearts = useMemo(
    () =>
      Array.from({ length: 14 }, (_, i) => ({
        left: `${(i * 71) % 96 + 2}%`,
        size: 10 + ((i * 37) % 14),
        delay: `${(i % 7) * 1.7}s`,
        duration: `${11 + (i % 5) * 2.4}s`,
        opacity: 0.25 + ((i * 13) % 40) / 100,
      })),
    [],
  );

  const wake = () => window.dispatchEvent(new Event('one-open-live-companion'));

  const accent = romantic ? '#FF8FB1' : '#F0CD8C';
  const accentSoft = romantic ? '#FFC9D9' : '#F0CD8C';
  const cardBg = romantic
    ? 'linear-gradient(140deg, rgba(87,29,61,0.66), rgba(138,51,88,0.52))'
    : 'linear-gradient(140deg, rgba(18,58,58,0.66), rgba(26,68,66,0.52))';
  const badge = edition.id === 'chengcheng' ? '002' : '001';

  return (
    <div className="pointer-events-none fixed inset-0 z-20 overflow-hidden" aria-hidden={false}>
      <style>{`
        @keyframes eo-love-float-kf {
          0% { transform: translateY(12vh) rotate(-8deg) scale(0.8); opacity: 0; }
          12% { opacity: var(--eo-love-o, 0.4); }
          88% { opacity: var(--eo-love-o, 0.4); }
          100% { transform: translateY(-88vh) rotate(10deg) scale(1.05); opacity: 0; }
        }
        @keyframes eo-love-phrase-kf {
          0% { opacity: 0; transform: translateY(8px); filter: blur(4px); }
          100% { opacity: 1; transform: translateY(0); filter: blur(0); }
        }
        @keyframes eo-love-walk-kf {
          0%, 100% { transform: translateX(0); }
          50% { transform: translateX(min(46vw, 340px)); }
        }
        @keyframes eo-love-glow-kf {
          0%, 100% { opacity: 0.55; }
          50% { opacity: 0.9; }
        }
        @keyframes eo-love-bob-kf {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-5px); }
        }
        .eo-love-heart { animation: eo-love-float-kf linear infinite; }
        .eo-love-phrase { animation: eo-love-phrase-kf 0.9s ease-out both; }
        .eo-love-walk { animation: eo-love-walk-kf 26s ease-in-out infinite; }
        .eo-love-glow { animation: eo-love-glow-kf 5s ease-in-out infinite; }
        .eo-love-bob { animation: eo-love-bob-kf 2.6s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) {
          .eo-love-heart, .eo-love-phrase, .eo-love-walk, .eo-love-glow, .eo-love-bob { animation: none; }
        }
      `}</style>

      {/* 氛围光晕 */}
      <div
        className="eo-love-glow absolute inset-0"
        style={{
          background: romantic
            ? 'radial-gradient(ellipse 90% 55% at 50% 0%, rgba(255,140,175,0.22), transparent 60%), radial-gradient(ellipse 120% 70% at 50% 115%, rgba(190,60,110,0.18), transparent 65%)'
            : 'radial-gradient(ellipse 90% 55% at 50% 0%, rgba(240,205,140,0.20), transparent 60%), radial-gradient(ellipse 120% 70% at 50% 115%, rgba(64,160,150,0.16), transparent 65%)',
        }}
      />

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

      {/* 新设计主区：爱情横幅 + 学习入口卡 + 情侣打卡卡 */}
      <div className="absolute inset-x-0 top-[calc(3.6rem+var(--one-safe-top))] flex justify-center px-4">
        <div className="flex w-full max-w-[430px] flex-col gap-3">
          {/* 爱情横幅 */}
          <button
            type="button"
            onClick={wake}
            className="pointer-events-auto relative flex items-center gap-3 rounded-[22px] border px-4 py-3.5 shadow-[0_10px_36px_rgba(0,0,0,0.35)] backdrop-blur-md transition hover:brightness-110 cursor-pointer"
            style={{ WebkitBackdropFilter: 'blur(14px)', background: cardBg, borderColor: edition.theme.ring }}
            aria-label={isZh ? `和${edition.name}聊天` : `Chat with ${edition.nameEn}`}
          >
            <span
              className="flex h-16 w-16 shrink-0 items-end justify-center overflow-hidden rounded-full border-2 border-white/80"
              style={{ background: `linear-gradient(160deg, ${edition.theme.from}66, ${edition.theme.to}66)` }}
            >
              <CompanionAvatar edition={edition} size={64} phase="idle" activity={life.activity} outfitKey={life.outfitKey} srcOverride={life.avatarSrc} />
            </span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block text-[17px] font-bold" style={{ color: accentSoft }}>
                {isZh ? '我们的庭院' : 'Our Garden'}
              </span>
              <span
                key={phraseIdx}
                className="eo-love-phrase mt-0.5 block truncate text-[14px] font-semibold"
                style={{
                  fontFamily: '"Noto Serif SC", "Songti SC", "SimSun", serif',
                  color: romantic ? '#FFF1F4' : '#FDF6E3',
                  textShadow: romantic ? '0 0 16px rgba(255,150,180,0.55)' : '0 0 16px rgba(240,205,140,0.5)',
                }}
              >
                {phrases[phraseIdx]}
              </span>
            </span>
            <span
              className="absolute bottom-2.5 right-3 rounded-full px-2.5 py-0.5 text-[11px] font-bold text-white"
              style={{ background: romantic ? '#E56B93' : '#D99A2B' }}
            >
              {badge} ♥
            </span>
          </button>

          {/* 学习入口卡：图书馆 / 语言中心 */}
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => onNavigate?.('library')}
              className="pointer-events-auto flex-1 rounded-[18px] border px-4 py-3.5 text-left shadow-[0_8px_28px_rgba(0,0,0,0.3)] backdrop-blur-md transition hover:brightness-110 cursor-pointer"
              style={{ WebkitBackdropFilter: 'blur(14px)', background: cardBg, borderColor: edition.theme.ring }}
            >
              <span className="block text-[20px]" aria-hidden="true">📖</span>
              <span className="mt-1 block text-[16px] font-bold" style={{ color: romantic ? '#FFF1F4' : '#FDF6E3' }}>
                {isZh ? '图书馆' : 'Library'}
              </span>
              <span className="mt-0.5 block text-[12px] opacity-80" style={{ color: accentSoft }}>
                {isZh ? '去看书吧' : 'Go read a book'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate?.('arabic-learning')}
              className="pointer-events-auto flex-1 rounded-[18px] border px-4 py-3.5 text-left shadow-[0_8px_28px_rgba(0,0,0,0.3)] backdrop-blur-md transition hover:brightness-110 cursor-pointer"
              style={{ WebkitBackdropFilter: 'blur(14px)', background: cardBg, borderColor: edition.theme.ring }}
            >
              <span className="block text-[20px]" aria-hidden="true">🌐</span>
              <span className="mt-1 block text-[16px] font-bold" style={{ color: romantic ? '#FFF1F4' : '#FDF6E3' }}>
                {isZh ? '语言中心' : 'Language Centre'}
              </span>
              <span className="mt-0.5 block text-[12px] opacity-80" style={{ color: accentSoft }}>
                {isZh ? '学语言去' : 'Learn a language'}
              </span>
            </button>
          </div>

          {/* 情侣打卡卡 */}
          <button
            type="button"
            onClick={wake}
            className="pointer-events-auto flex items-center gap-3 rounded-[20px] border px-4 py-3.5 shadow-[0_8px_28px_rgba(0,0,0,0.3)] backdrop-blur-md transition hover:brightness-110 cursor-pointer"
            style={{ WebkitBackdropFilter: 'blur(14px)', background: cardBg, borderColor: edition.theme.ring }}
            aria-label={isZh ? `和${edition.name}聊天` : `Chat with ${edition.nameEn}`}
          >
            <span className="min-w-0 flex-1 text-left">
              <span className="block text-[16px] font-bold" style={{ color: romantic ? '#FFF1F4' : '#FDF6E3' }}>
                ♥ {isZh ? '情侣打卡' : 'Couple Check-in'}
              </span>
              <span className="mt-0.5 block text-[12px] opacity-80" style={{ color: accentSoft }}>
                {isZh ? `今天和${edition.name}一起学习` : `Study with ${edition.nameEn} today`}
              </span>
              <span
                className="mt-2 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold text-white"
                style={{ background: romantic ? '#E56B93' : '#D99A2B' }}
              >
                ONE AI {isZh ? '在线' : 'Online'}
              </span>
            </span>
            <span
              className="eo-love-bob flex h-[74px] w-[74px] shrink-0 items-end justify-center overflow-hidden rounded-full border-2 border-white/85"
              style={{
                background: `radial-gradient(circle at 32% 28%, rgba(255,255,255,0.5), rgba(255,255,255,0.08) 55%), linear-gradient(160deg, ${edition.theme.from}88, ${edition.theme.to}88)`,
                boxShadow: '0 6px 20px rgba(0,0,0,0.3)',
              }}
            >
              <CompanionAvatar edition={edition} size={74} phase="idle" activity={life.activity} outfitKey={life.outfitKey} srcOverride={life.avatarSrc} />
            </span>
          </button>
        </div>
      </div>

      {/* 伴侣在庭院里散步 */}
      <div className="absolute bottom-[calc(5.4rem+var(--one-safe-bottom))] left-3">
        <button
          type="button"
          onClick={wake}
          className="eo-love-walk pointer-events-auto block cursor-pointer transition hover:scale-105 active:scale-95"
          aria-label={isZh ? `和${edition.name}聊天` : `Chat with ${edition.nameEn}`}
        >
          <CompanionAvatar edition={edition} size={72} phase="idle" activity={life.activity} outfitKey={life.outfitKey} srcOverride={life.avatarSrc} walking />
        </button>
      </div>
    </div>
  );
};
