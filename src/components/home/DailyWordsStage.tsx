import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Language } from '../../types/index.ts';
import { dailyWordsFor, type DailyWordLang } from './dailyWordsData.ts';

// 主页每日单词舞台（Boss 2026-11-30 定版）：伙伴旁边一块较大的空间，每天 20 个单词
// 一个接一个大字轮播出现（像小剧场），默认阿拉伯语、可切换英语，均带中文释义。
// 动画只走 opacity/transform（与主页经文轮换同一手法），页面不可见时暂停，
// 系统开启「减少动态效果」时不自动轮播（点按仍可手动切换）。不引入新依赖。

const STORAGE_KEY = 'eo-home-words-lang';
const ROTATE_MS = 4000;
const FADE_MS = 350;
const WORDS_PER_DAY = 20;

type Props = {
  pinkTheme: boolean;
  lang: Language;
};

export const DailyWordsStage: React.FC<Props> = ({ pinkTheme, lang }) => {
  const isZh = lang !== 'en' && lang !== 'ar';
  const textColor = pinkTheme ? 'var(--i2-pink-text)' : 'var(--i2-text)';
  const subColor = pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)';
  const accent = pinkTheme ? 'var(--i2-pink-strong)' : 'var(--i2-brand)';

  const [wordLang, setWordLang] = useState<DailyWordLang>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'en' ? 'en' : 'ar';
    } catch {
      return 'ar';
    }
  });
  const [idx, setIdx] = useState(0);
  const [fading, setFading] = useState(false);
  const [reducedMotion] = useState(() => {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  });
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const words = useMemo(() => dailyWordsFor(wordLang, new Date(), WORDS_PER_DAY), [wordLang]);
  const current = words[Math.min(idx, words.length - 1)];

  const advance = () => {
    if (words.length < 2) return;
    if (reducedMotion) {
      setIdx((p) => (p + 1) % words.length);
      return;
    }
    setFading(true);
    fadeTimer.current = setTimeout(() => {
      setIdx((p) => (p + 1) % words.length);
      setFading(false);
    }, FADE_MS);
  };

  // 自动轮播：每 4 秒换一个；页面不可见时顺延，不在后台空转
  useEffect(() => {
    if (reducedMotion || words.length < 2) return;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      if (document.hidden) {
        retry = setTimeout(tick, 2000);
        return;
      }
      advance();
    };
    const t = setTimeout(tick, ROTATE_MS);
    return () => {
      clearTimeout(t);
      if (retry) clearTimeout(retry);
    };
    // advance 依赖当前 words/idx，随 idx 变化重排下一次轮播（手动点按也会重置计时）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, wordLang, reducedMotion, words.length]);

  useEffect(
    () => () => {
      if (fadeTimer.current) clearTimeout(fadeTimer.current);
    },
    [],
  );

  const switchLang = (next: DailyWordLang) => {
    if (next === wordLang) return;
    setWordLang(next);
    setIdx(0);
    setFading(false);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {}
  };

  const pillStyle = (active: boolean): React.CSSProperties => ({
    borderRadius: '999px',
    padding: '2px 10px',
    fontSize: '0.75rem',
    lineHeight: 1.5,
    border: `1px solid ${active ? 'transparent' : 'var(--i2-border)'}`,
    background: active ? accent : 'transparent',
    color: active ? 'var(--i2-on-brand, #fff)' : subColor,
    transition: 'background-color 150ms ease, color 150ms ease, border-color 150ms ease',
  });

  return (
    <div className="min-w-0 flex-1">
      {/* 顶栏：今日单词 + 语言切换（选择记住） */}
      <div className="flex items-center justify-between gap-2">
        <span
          className="i2-text-caption1"
          style={{ letterSpacing: '0.14em', color: subColor }}
        >
          {isZh ? '今日单词' : lang === 'ar' ? 'كلمات اليوم' : "TODAY'S WORDS"}
        </span>
        <div
          className="flex shrink-0 items-center gap-1"
          role="group"
          aria-label={isZh ? '单词语言' : 'Word language'}
        >
          <button
            type="button"
            onClick={() => switchLang('ar')}
            aria-pressed={wordLang === 'ar'}
            className="cursor-pointer"
            style={pillStyle(wordLang === 'ar')}
          >
            العربية
          </button>
          <button
            type="button"
            onClick={() => switchLang('en')}
            aria-pressed={wordLang === 'en'}
            className="cursor-pointer"
            style={pillStyle(wordLang === 'en')}
          >
            English
          </button>
        </div>
      </div>

      {/* 单词舞台：大字轮播，点按手动换下一个 */}
      <button
        type="button"
        onClick={advance}
        aria-label={isZh ? '下一个单词' : 'Next word'}
        className="block w-full cursor-pointer"
        style={{ background: 'transparent', border: 0, padding: 0 }}
      >
        <div
          className="flex flex-col items-center justify-center"
          style={{ minHeight: '7.5rem' }}
        >
          <div
            style={{
              opacity: fading ? 0 : 1,
              transform: fading ? 'translateY(8px)' : 'translateY(0)',
              transition: reducedMotion
                ? 'none'
                : `opacity ${FADE_MS}ms ease, transform ${FADE_MS}ms ease`,
            }}
          >
            {wordLang === 'ar' ? (
              <div
                className="qh-arabic"
                style={{
                  fontSize: 'clamp(2.3rem, 10vw, 3.1rem)',
                  textAlign: 'center',
                  color: textColor,
                }}
              >
                {current.word}
              </div>
            ) : (
              <div
                style={{
                  fontFamily: 'var(--i2-font-serif)',
                  fontWeight: 600,
                  fontSize: 'clamp(1.9rem, 8vw, 2.7rem)',
                  lineHeight: 1.25,
                  textAlign: 'center',
                  color: textColor,
                }}
              >
                {current.word}
              </div>
            )}
            <div
              style={{
                fontSize: '1.05rem',
                lineHeight: 1.5,
                textAlign: 'center',
                color: subColor,
              }}
            >
              {current.zh}
            </div>
          </div>
        </div>
      </button>

      {/* 进度计数 */}
      <div
        className="qh-nums i2-text-caption1 text-right"
        style={{ color: subColor }}
        aria-hidden="true"
      >
        {idx + 1} / {words.length}
      </div>
    </div>
  );
};
