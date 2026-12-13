import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, GraduationCap } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { dailyThemeFor, type DailyWordLang } from './dailyWordsData.ts';
import { StepTrack } from '../ui/interactions.tsx';
import {
  buildDailyQueue,
  enrollDailyWord,
  fetchDueCards,
  gradeDailyCard,
  themeOnlyQueue,
  type DailyQueueItem,
} from './dailyWordsFsrs.ts';

// 主页今日单词舞台（Boss 2026-11-30 23:03 定版）：
// - 每天一个系列主题（主题池按日轮换），当天 20 词全属同一系列。
// - 版式：框最右边一小块只循环出单词（一次一个，大字轮播）；
//   左边较大区域用当天 20 词组出的 5 个简单对话句循环播放。
// - 阿语单词与句子全标符号（تشكيل），中文翻译全保留；英语可切（句子对应英语）。
// 动画只走 opacity/transform，页面不可见时暂停，系统「减少动态效果」时不自动轮播。
// 容器固定 LTR 排版保证「右单字、左句子」物理位置不随界面语言翻转，阿语文本内层 RTL。
// 2026-12-01 接 FSRS 调度（dailyWordsFsrs.ts）：20 词队列到期复习优先+主题新词补齐，
// 版式与交互不变；主题词展示入卡、手动点按到期词计复习，接口不可用时回退纯主题。

const STORAGE_KEY = 'eo-home-words-lang';
const WORD_ROTATE_MS = 4000;
const SENTENCE_ROTATE_MS = 6000;
const FADE_MS = 350;

type Props = {
  pinkTheme: boolean;
  lang: Language;
  onPracticeLanguage?: () => void;
};

export const DailyWordsStage: React.FC<Props> = ({ pinkTheme, lang, onPracticeLanguage }) => {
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
  const [wordIdx, setWordIdx] = useState(0);
  const [sentenceIdx, setSentenceIdx] = useState(0);
  const [wordFading, setWordFading] = useState(false);
  const [sentenceFading, setSentenceFading] = useState(false);
  const [reducedMotion] = useState(() => {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  });
  const wordFadeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sentenceFadeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const theme = useMemo(() => dailyThemeFor(new Date()), []);
  const sentences = theme.sentences;
  const currentSentence = sentences[Math.min(sentenceIdx, sentences.length - 1)];
  const themeTitle = isZh ? theme.titleZh : lang === 'ar' ? theme.titleAr : theme.titleEn;

  // FSRS 调度（2026-12-01）：今日 20 词 = 到期复习词优先 + 当日主题新词补齐；
  // 初始为纯主题队列（与接入前一致），到期卡拉到后重组；失败静默保持纯主题。
  const [queue, setQueue] = useState<DailyQueueItem[]>(() => themeOnlyQueue(theme.words));
  const enrolledRef = useRef<Set<string>>(new Set());
  const gradedRef = useRef<Set<string>>(new Set());
  const words = queue;
  const currentWord = words[Math.min(wordIdx, words.length - 1)];

  useEffect(() => {
    let alive = true;
    void fetchDueCards(wordLang).then((due) => {
      if (!alive || due.length === 0) return;
      setQueue(buildDailyQueue(theme.words, due, wordLang));
      setWordIdx(0);
      setWordFading(false);
    });
    return () => {
      alive = false;
    };
  }, [wordLang, theme]);

  // 主题新词被展示时入生词卡（每词每会话一次，服务端去重；失败静默）
  useEffect(() => {
    if (!currentWord || currentWord.isReview) return;
    const text = wordLang === 'ar' ? currentWord.ar : currentWord.en;
    const key = `${wordLang}:${text}`;
    if (!text || enrolledRef.current.has(key)) return;
    enrolledRef.current.add(key);
    void enrollDailyWord(wordLang, text, currentWord.zh);
  }, [currentWord, wordLang]);

  const advanceWord = (manual = false) => {
    if (words.length < 2) return;
    // 手动点按跳过到期复习词 = 复习评分 good；自动轮播不评分
    if (manual && currentWord?.isReview && currentWord.cardId && !gradedRef.current.has(currentWord.cardId)) {
      gradedRef.current.add(currentWord.cardId);
      void gradeDailyCard(currentWord.cardId, 4);
    }
    if (reducedMotion) {
      setWordIdx((p) => (p + 1) % words.length);
      return;
    }
    setWordFading(true);
    wordFadeTimer.current = setTimeout(() => {
      setWordIdx((p) => (p + 1) % words.length);
      setWordFading(false);
    }, FADE_MS);
  };

  const advanceSentence = () => {
    if (sentences.length < 2) return;
    if (reducedMotion) {
      setSentenceIdx((p) => (p + 1) % sentences.length);
      return;
    }
    setSentenceFading(true);
    sentenceFadeTimer.current = setTimeout(() => {
      setSentenceIdx((p) => (p + 1) % sentences.length);
      setSentenceFading(false);
    }, FADE_MS);
  };

  // 单词自动轮播：每 4 秒换一个；页面不可见时顺延
  useEffect(() => {
    if (reducedMotion || words.length < 2) return;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      if (document.hidden) {
        retry = setTimeout(tick, 2000);
        return;
      }
      advanceWord();
    };
    const t = setTimeout(tick, WORD_ROTATE_MS);
    return () => {
      clearTimeout(t);
      if (retry) clearTimeout(retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wordIdx, wordLang, reducedMotion, words.length]);

  // 句子自动轮播：每 6 秒换一句（5 句循环）；页面不可见时顺延
  useEffect(() => {
    if (reducedMotion || sentences.length < 2) return;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      if (document.hidden) {
        retry = setTimeout(tick, 2000);
        return;
      }
      advanceSentence();
    };
    const t = setTimeout(tick, SENTENCE_ROTATE_MS);
    return () => {
      clearTimeout(t);
      if (retry) clearTimeout(retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sentenceIdx, wordLang, reducedMotion, sentences.length]);

  useEffect(
    () => () => {
      if (wordFadeTimer.current) clearTimeout(wordFadeTimer.current);
      if (sentenceFadeTimer.current) clearTimeout(sentenceFadeTimer.current);
    },
    [],
  );

  const switchLang = (next: DailyWordLang) => {
    if (next === wordLang) return;
    setWordLang(next);
    // 先回纯主题队列，等新语言到期卡拉到再重组（避免旧语言复习词串台）
    setQueue(themeOnlyQueue(theme.words));
    setWordIdx(0);
    setSentenceIdx(0);
    setWordFading(false);
    setSentenceFading(false);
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

  const fadeStyle = (fading: boolean): React.CSSProperties => ({
    opacity: fading ? 0 : 1,
    transform: fading ? 'translateY(8px)' : 'translateY(0)',
    transition: reducedMotion ? 'none' : `opacity ${FADE_MS}ms ease, transform ${FADE_MS}ms ease`,
  });

  return (
    <div className="min-w-0 flex-1" dir="ltr">
      {/* 顶栏：今日单词 · 当日系列主题 + 语言切换（选择记住） */}
      <div className="flex items-center justify-between gap-2">
        <span
          className="i2-text-caption1"
          style={{ letterSpacing: '0.14em', color: subColor }}
        >
          {isZh ? '今日单词' : lang === 'ar' ? 'كلمات اليوم' : "TODAY'S WORDS"}
          <span aria-hidden="true"> · </span>
          <span dir={lang === 'ar' ? 'rtl' : undefined}>{themeTitle}</span>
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

      {/* 主体：左大区 5 句循环 + 右小块单字轮播（物理左右固定，不随语言翻转） */}
      <div className="flex items-stretch gap-3">
        {/* 左：句子舞台（点按换下一句） */}
        <button
          type="button"
          onClick={advanceSentence}
          aria-label={isZh ? '下一句' : 'Next sentence'}
          className="min-w-0 flex-1 cursor-pointer"
          style={{ background: 'transparent', border: 0, padding: 0, textAlign: 'left' }}
        >
          <div
            className="flex h-full flex-col items-center justify-center"
            style={{ minHeight: '7.5rem' }}
          >
            <div style={fadeStyle(sentenceFading)}>
              {wordLang === 'ar' ? (
                <div
                  className="qh-arabic"
                  dir="rtl"
                  style={{
                    fontSize: 'clamp(1.15rem, 4.6vw, 1.45rem)',
                    lineHeight: 1.9,
                    textAlign: 'center',
                    color: textColor,
                  }}
                >
                  {currentSentence.ar}
                </div>
              ) : (
                <div
                  style={{
                    fontFamily: 'var(--i2-font-serif)',
                    fontWeight: 600,
                    fontSize: 'clamp(0.95rem, 3.8vw, 1.15rem)',
                    lineHeight: 1.5,
                    textAlign: 'center',
                    color: textColor,
                  }}
                >
                  {currentSentence.en}
                </div>
              )}
              <div
                style={{
                  fontSize: '0.85rem',
                  lineHeight: 1.5,
                  textAlign: 'center',
                  color: subColor,
                }}
              >
                {currentSentence.zh}
              </div>
            </div>
          </div>
        </button>

        {/* 分隔线 */}
        <div aria-hidden="true" style={{ width: 1, background: 'var(--i2-border)', flexShrink: 0 }} />

        {/* 右：单词小块（点按换下一个词） */}
        <button
          type="button"
          onClick={() => advanceWord(true)}
          aria-label={isZh ? '下一个单词' : 'Next word'}
          className="shrink-0 cursor-pointer"
          style={{ background: 'transparent', border: 0, padding: 0, width: '34%', maxWidth: 150, minWidth: 92 }}
        >
          <div
            className="flex h-full flex-col items-center justify-center"
            style={{ minHeight: '7.5rem' }}
          >
            <div style={fadeStyle(wordFading)}>
              {wordLang === 'ar' ? (
                <div
                  className="qh-arabic"
                  dir="rtl"
                  style={{
                    fontSize: 'clamp(1.6rem, 7vw, 2.2rem)',
                    lineHeight: 1.6,
                    textAlign: 'center',
                    color: textColor,
                  }}
                >
                  {currentWord.ar}
                </div>
              ) : (
                <div
                  style={{
                    fontFamily: 'var(--i2-font-serif)',
                    fontWeight: 600,
                    fontSize: 'clamp(1.2rem, 5.5vw, 1.6rem)',
                    lineHeight: 1.3,
                    textAlign: 'center',
                    color: textColor,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {currentWord.en}
                </div>
              )}
              <div
                style={{
                  fontSize: '0.9rem',
                  lineHeight: 1.5,
                  textAlign: 'center',
                  color: subColor,
                }}
              >
                {currentWord.zh}
              </div>
            </div>
          </div>
        </button>
      </div>

      {/* 底部统一进度与操作栏：单一进度 + 一键朗读 + 进入口语练兵场 */}
      <div className="mt-2 flex items-center justify-between gap-3 pt-1.5 border-t border-[var(--i2-separator)]">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="qh-nums i2-text-caption1 shrink-0" style={{ color: subColor }}>
            {wordIdx + 1} / {words.length}
          </span>
          <StepTrack total={words.length} current={wordIdx} className="max-w-[160px] flex-1" />
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
              try {
                window.speechSynthesis.cancel();
                const phrase = wordLang === 'ar'
                  ? `${currentSentence.ar} . ${currentWord.ar}`
                  : `${currentSentence.en}. ${currentWord.en}`;
                const utt = new SpeechSynthesisUtterance(phrase);
                utt.lang = wordLang === 'ar' ? 'ar-JO' : 'en-US';
                utt.rate = 0.94;
                window.speechSynthesis.speak(utt);
              } catch {}
            }}
            aria-label={isZh ? '朗读今日句子与单词' : 'Speak sentence and word'}
            className="inline-flex items-center gap-1 rounded-full border border-[var(--i2-border)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--i2-fill-secondary)] transition-colors cursor-pointer"
            style={{ color: textColor }}
          >
            <Volume2 className="h-3.5 w-3.5" style={{ color: accent }} />
            <span>{isZh ? '朗读' : lang === 'ar' ? 'نطق' : 'Speak'}</span>
          </button>
          {onPracticeLanguage && (
            <button
              type="button"
              onClick={onPracticeLanguage}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--i2-border)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--i2-fill-secondary)] transition-colors cursor-pointer"
              style={{ color: textColor }}
            >
              <GraduationCap className="h-3.5 w-3.5" style={{ color: accent }} />
              <span>{isZh ? '练口语' : lang === 'ar' ? 'تدريب' : 'Practice'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
