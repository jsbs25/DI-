import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  Check,
  GraduationCap,
  Languages,
  Loader2,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import type { Book } from '../../../types/index.ts';
import type { ReadingAiAction } from '../../../../server/libraryReadingAi.ts';
import { speakExpressively, stopExpressiveSpeech } from '../../../utils/expressiveSpeech.ts';
import { cleanAiText } from '../../../utils/cleanAiText.ts';
import type { LibraryLocale } from './libraryTypes.ts';
import { RingDots } from '../../ui/interactions.tsx';
import { buildLanguageCenterVocabPayload } from './AiReadingAssistant.tsx';

export interface WordLookupEntry {
  word: string;
  lemma?: string;
  reading?: string;
  partOfSpeech?: string;
  cefrLevel?: string;
  root?: string;
  meaning: string;
  usage?: string;
  contextMeaning?: string;
  example?: string;
  synonyms?: string[];
  antonyms?: string[];
  wordForms?: string[];
  related?: string[];
  /** true = 快速通道先行结果，中文富集稍后升级 */
  partial?: boolean;
  /** 客户端轮询耗尽仍未等到富集：停转圈、提示稍后重试（不伪装完整） */
  enrichTimedOut?: boolean;
  audioUrl?: string;
  sources?: string[];
  rawFallback?: boolean;
}

export interface InstantWordCardProps {
  book: Book;
  word: string;
  contextSentence: string;
  pageNumber?: number;
  chapterId?: string;
  locale: LibraryLocale;
  dark?: boolean;
  onClose: () => void;
  onDeepDive: (action: ReadingAiAction, word: string, contextSentence: string) => void;
}

// Client-side memory cache so tapping the same word again responds in 0ms
const WORD_LOOKUP_CACHE = new Map<string, WordLookupEntry>();

export const InstantWordCard: React.FC<InstantWordCardProps> = ({
  book,
  word,
  contextSentence,
  pageNumber,
  chapterId,
  locale,
  dark = false,
  onClose,
  onDeepDive,
}) => {
  const uiRtl = locale === 'ar';
  const wordIsArabic = useMemo(() => /[\u0600-\u06FF]/.test(word), [word]);

  const [loading, setLoading] = useState(true);
  const [entry, setEntry] = useState<WordLookupEntry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savingVocab, setSavingVocab] = useState(false);
  const [vocabSaved, setVocabSaved] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setVocabSaved(false);

    const cacheKey = `${word.toLowerCase()}::${contextSentence.slice(0, 80)}::${locale}`;
    const cached = WORD_LOOKUP_CACHE.get(cacheKey);
    if (cached) {
      setEntry(cached);
      setLoading(false);
      return;
    }

    setLoading(true);
    setEntry(null);

    (async () => {
      try {
        // 1. Primary: Instant Authoritative Dictionary + Contextual Meaning endpoint
        // 9s 硬超时（2026-12-01 全站审查）：服务端竞速预算 2.8s，超时说明链路异常，
        // 不再让骨架屏无限转，转入兜底/报错。
        const fetchLookup = async (): Promise<WordLookupEntry | null> => {
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), 9000);
          try {
            const res = await fetch('/api/library/ai/lookup-word', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              signal: controller.signal,
              body: JSON.stringify({
                word,
                contextSentence,
                bookTitle: book.title,
                lang: locale,
              }),
            });
            const data = await res.json().catch(() => null);
            if (res.ok && data?.success && data?.entry) return data.entry as WordLookupEntry;
            return null;
          } finally {
            window.clearTimeout(timer);
          }
        };

        const firstEntry = await fetchLookup().catch(() => null);
        if (!cancelled && firstEntry) {
          WORD_LOOKUP_CACHE.set(cacheKey, firstEntry);
          setEntry(firstEntry);
          setLoading(false);
          // 快速通道先行结果：后台富集需要几秒，退避重取最多 4 次，拿到完整版无感升级
          // （此前只重取一次，富集慢时用户一直停在半成品条目上）
          if (firstEntry.partial) {
            // 富集最坏约 45s（Gemini 30s hard + 路由 14s）；此前只轮询约 14s，
            // 富集没落地就放弃、词卡永远转圈（2026-12-01 用户实测）。窗口拉到
            // 约 90s；耗尽后停转圈给诚实提示（缓存仍留 partial，再点词会重查）。
            const delays = [1200, 2500, 4000, 6000, 8000, 10000, 12000, 15000, 15000, 15000];
            const retry = (idx: number) => {
              if (cancelled) return;
              if (idx >= delays.length) {
                setEntry((prev) => (prev ? { ...prev, enrichTimedOut: true } : prev));
                return;
              }
              setTimeout(() => {
                if (cancelled) return;
                void fetchLookup()
                  .then((upgraded) => {
                    if (cancelled || !upgraded) return;
                    if (!upgraded.partial) {
                      WORD_LOOKUP_CACHE.set(cacheKey, upgraded);
                      setEntry(upgraded);
                    } else {
                      retry(idx + 1);
                    }
                  })
                  .catch(() => retry(idx + 1));
              }, delays[idx]);
            };
            retry(0);
          }
          return;
        }

        // 2. Seamless Fallback (works for guest users too!): grounded /api/library/books/:id/ai-reading
        const fallbackRes = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/ai-reading`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            chapterId: chapterId || (pageNumber ? `page_${pageNumber}` : 'ch_1'),
            selectedText: word,
            contextText: contextSentence,
            replyLanguage: locale,
            action: wordIsArabic ? 'arabic_grammar' : 'vocabulary',
            pageNumber,
          }),
        });
        const fbData = await fallbackRes.json().catch(() => null);
        if (!cancelled && fallbackRes.ok && fbData?.success && fbData?.message?.content) {
          const parsedEntry: WordLookupEntry = {
            word,
            meaning: String(fbData.message.content).trim(),
            rawFallback: true,
          };
          WORD_LOOKUP_CACHE.set(cacheKey, parsedEntry);
          setEntry(parsedEntry);
          setLoading(false);
          return;
        }

        if (!cancelled) {
          setError(
            fbData?.error ||
              (locale === 'en'
                ? 'Word lookup is temporarily unavailable.'
                : locale === 'ar'
                  ? 'تعذر شرح الكلمة حالياً.'
                  : '查词服务暂时不可用，你可以点击下方“AI 精讲”直接讲解。')
          );
          setLoading(false);
        }
      } catch {
        if (!cancelled) {
          setError(
            locale === 'en'
              ? 'Unable to connect right now.'
              : locale === 'ar'
                ? 'تعذر الاتصال حالياً.'
                : '网络连接异常，请稍后重试。'
          );
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      try {
        audioRef.current?.pause();
      } catch {}
      stopExpressiveSpeech();
    };
  }, [book.id, book.title, chapterId, contextSentence, locale, pageNumber, word, wordIsArabic]);

  const handlePlayAudio = () => {
    setSpeaking(true);
    if (entry?.audioUrl) {
      try {
        const audio = new Audio(entry.audioUrl);
        audioRef.current = audio;
        audio.onended = () => setSpeaking(false);
        audio.onerror = () => {
          setSpeaking(false);
          void speakExpressively({
            text: word,
            lang: wordIsArabic ? 'ar' : book.language || 'en',
            module: 'library',
          });
        };
        void audio.play();
        return;
      } catch {}
    }
    void speakExpressively({
      text: word,
      lang: wordIsArabic ? 'ar' : book.language || 'en',
      module: 'library',
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  const handleSaveVocab = async () => {
    setSavingVocab(true);
    try {
      const payload = buildLanguageCenterVocabPayload({
        word: entry?.lemma || word,
        bookTitle: book.title,
        bookLanguage: wordIsArabic ? 'ar' : book.language,
        context: contextSentence || word,
        definition: [entry?.meaning, entry?.contextMeaning].filter(Boolean).join(' · ').slice(0, 420),
      });
      const res = await fetch('/api/language-intel/vocabulary/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setVocabSaved(true);
      } else {
        setError(
          data?.error ||
            (locale === 'en'
              ? 'Please sign in to save words to Language Center.'
              : locale === 'ar'
                ? 'يرجى تسجيل الدخول لحفظ المفردات.'
                : '请先登录后再将生词加入生词本。')
        );
      }
    } catch {
      setError(locale === 'en' ? 'Failed to save word.' : '保存生词失败。');
    } finally {
      setSavingVocab(false);
    }
  };

  const surface = dark
    ? 'bg-[var(--i2-surface-elevated)]/98 text-[var(--i2-text)] border-[var(--i2-border)]'
    : 'bg-[var(--i2-surface-elevated)]/98 text-[var(--i2-text)] border-[var(--i2-border)]';

  return (
    <div
      dir={uiRtl ? 'rtl' : 'ltr'}
      onClick={(e) => e.stopPropagation()}
      className={`fixed bottom-[calc(env(safe-area-inset-bottom)+58px)] sm:bottom-6 left-1/2 -translate-x-1/2 z-[215] w-[calc(100%-24px)] max-w-[460px] max-h-[62dvh] flex flex-col rounded-2xl border shadow-[0_14px_44px_rgba(0,0,0,0.24)] backdrop-blur-md overflow-hidden ${surface}`}
    >
      {/* Header: Word + Reading + Audio + Close */}
      <div className="px-4 pt-3.5 pb-2.5 border-b border-current/10 flex items-start justify-between gap-3 shrink-0">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              dir={wordIsArabic ? 'rtl' : 'ltr'}
              className="text-[20px] font-semibold leading-tight tracking-tight"
              style={
                wordIsArabic
                  ? { fontFamily: '"Amiri", "Noto Naskh Arabic", serif', fontSize: '23px' }
                  : undefined
              }
            >
              {entry?.word || word}
            </span>
            <button
              type="button"
              onClick={handlePlayAudio}
              aria-label="Pronounce word"
              className={`w-7 h-7 rounded-full flex items-center justify-center border border-current/15 transition-colors ${
                speaking ? 'bg-[var(--i2-seal)] text-white border-[var(--i2-seal)]' : 'hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              <Volume2 className="w-3.5 h-3.5" />
            </button>
            {entry?.partOfSpeech && (
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--i2-seal)]/12 text-[var(--i2-seal)] font-medium">
                {entry.partOfSpeech}
              </span>
            )}
            {entry?.cefrLevel && (
              <span className="text-[10.5px] px-1.5 py-0.5 rounded border border-current/15 opacity-75 font-medium">
                {entry.cefrLevel}
              </span>
            )}
          </div>
          {(entry?.reading || entry?.root) && (
            <div className="mt-1 flex items-center gap-2 flex-wrap text-[12px] opacity-70">
              {entry.reading && <span>{entry.reading}</span>}
              {entry.root && (
                <span className="text-[var(--i2-seal)]">
                  {wordIsArabic ? `الجذر: ${entry.root}` : `词根: ${entry.root}`}
                </span>
              )}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="w-8 h-8 rounded-lg flex items-center justify-center opacity-65 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body: Translation + Context Meaning + Usage/Example */}
      <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3 space-y-2.5 text-[13.5px] leading-relaxed">
        {loading ? (
          <div className="py-1 space-y-2.5" aria-label="loading">
            <div className="h-4 w-3/4 rounded bg-current/10 animate-pulse" />
            <div className="h-3.5 w-full rounded bg-current/10 animate-pulse" />
            <div className="h-3.5 w-5/6 rounded bg-current/10 animate-pulse" />
            <div className="flex gap-1.5 pt-1">
              <div className="h-5 w-14 rounded-full bg-current/10 animate-pulse" />
              <div className="h-5 w-14 rounded-full bg-current/10 animate-pulse" />
              <div className="h-5 w-14 rounded-full bg-current/10 animate-pulse" />
            </div>
          </div>
        ) : error ? (
          <p className="text-[12.5px] text-[var(--i2-danger)]">{error}</p>
        ) : entry ? (
          <>
            {entry.meaning ? (
              <div className={entry.rawFallback ? 'whitespace-pre-wrap leading-[1.72]' : 'font-medium'}>
                {cleanAiText(entry.meaning)}
              </div>
            ) : null}

            {entry.contextMeaning && (
              <div className="rounded-xl px-3 py-2 bg-[var(--i2-seal)]/[0.08] border-s-2 border-[var(--i2-seal)] text-[12.5px]">
                <span className="font-medium text-[var(--i2-seal)] me-1.5">
                  {locale === 'en' ? 'In this sentence:' : locale === 'ar' ? 'في هذا السياق:' : '本句语境义：'}
                </span>
                <span>{entry.contextMeaning}</span>
              </div>
            )}

            {entry.usage && (
              <p className="text-[12.5px] opacity-80">
                <span className="font-medium opacity-90 me-1">
                  {locale === 'en' ? 'Usage:' : locale === 'ar' ? 'الاستخدام:' : '搭配与用法：'}
                </span>
                {entry.usage}
              </p>
            )}

            {entry.example && (
              <p className="text-[12.5px] opacity-75 italic border-t border-current/10 pt-2">
                {entry.example}
              </p>
            )}

            {(entry.synonyms?.length || entry.antonyms?.length || entry.wordForms?.length) ? (
              <div className="border-t border-current/10 pt-2.5 space-y-1.5">
                {entry.synonyms && entry.synonyms.length > 0 && (
                  <div className="flex items-start gap-1.5 flex-wrap">
                    <span className="text-[11px] font-medium text-[var(--i2-success)] shrink-0 pt-0.5">
                      {locale === 'en' ? 'Synonyms' : locale === 'ar' ? 'مرادفات' : '近义词'}
                    </span>
                    {entry.synonyms.slice(0, 6).map((s) => (
                      <span key={`syn-${s}`} dir={/[\u0600-\u06FF]/.test(s) ? 'rtl' : 'ltr'} className="text-[11.5px] px-1.5 py-0.5 rounded-full bg-[var(--i2-success)]/10 text-[var(--i2-success)]">
                        {s}
                      </span>
                    ))}
                  </div>
                )}
                {entry.antonyms && entry.antonyms.length > 0 && (
                  <div className="flex items-start gap-1.5 flex-wrap">
                    <span className="text-[11px] font-medium text-[var(--i2-danger)] shrink-0 pt-0.5">
                      {locale === 'en' ? 'Antonyms' : locale === 'ar' ? 'أضداد' : '反义词'}
                    </span>
                    {entry.antonyms.slice(0, 4).map((s) => (
                      <span key={`ant-${s}`} dir={/[\u0600-\u06FF]/.test(s) ? 'rtl' : 'ltr'} className="text-[11.5px] px-1.5 py-0.5 rounded-full bg-[var(--i2-danger)]/10 text-[var(--i2-danger)]">
                        {s}
                      </span>
                    ))}
                  </div>
                )}
                {entry.wordForms && entry.wordForms.length > 0 && (
                  <div className="flex items-start gap-1.5 flex-wrap">
                    <span className="text-[11px] font-medium opacity-70 shrink-0 pt-0.5">
                      {locale === 'en' ? 'Forms' : locale === 'ar' ? 'الصيغ' : '词形变化'}
                    </span>
                    {entry.wordForms.slice(0, 5).map((s) => (
                      <span key={`wf-${s}`} dir={/[\u0600-\u06FF]/.test(s) ? 'rtl' : 'ltr'} className="text-[11.5px] px-1.5 py-0.5 rounded-full border border-current/15 opacity-85">
                        {s}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            {entry.partial && !entry.enrichTimedOut && (
              <p className="text-[11px] opacity-55 flex items-center gap-1.5">
                {/* Interactions 36 · 02 Ring Dots：中文详解加载环点 */}
                <RingDots /> 
                {locale === 'en' ? 'Chinese notes loading…' : locale === 'ar' ? 'جارٍ تحميل الشرح…' : '中文详解加载中…'}
              </p>
            )}
            {entry.partial && entry.enrichTimedOut && (
              <p className="text-[11px] opacity-55">
                {locale === 'en' ? 'Chinese notes are slow to generate — tap the word again in a moment.' : locale === 'ar' ? 'الشرح الصيني بطيء التوليد — انقر الكلمة مرة أخرى بعد قليل.' : '中文详解生成较慢，稍后点词可重试。'}
              </p>
            )}
          </>
        ) : null}
      </div>

      {/* Direct Action Footer: Instant Deep-Dive, Translate Sentence, Grammar/Root, Save Word */}
      <div className="px-3.5 py-2.5 border-t border-current/10 bg-black/[0.025] dark:bg-white/[0.03] flex items-center flex-wrap gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => onDeepDive('explain', word, contextSentence)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--i2-text)] text-[var(--i2-on-brand)] dark:bg-[var(--i2-brand)] hover:opacity-90"
        >
          <Sparkles className="w-3.5 h-3.5 text-[var(--i2-seal)]" />
          {locale === 'en' ? 'Deep Explain' : locale === 'ar' ? 'شرح مفصّل' : 'AI 精讲'}
        </button>

        <button
          type="button"
          onClick={() => onDeepDive('translate', contextSentence || word, contextSentence)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10"
        >
          <Languages className="w-3.5 h-3.5" />
          {locale === 'en' ? 'Translate Sentence' : locale === 'ar' ? 'ترجمة الجملة' : '翻译全句'}
        </button>

        <button
          type="button"
          onClick={() => onDeepDive(wordIsArabic ? 'arabic_grammar' : 'grammar', word, contextSentence)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10"
        >
          <GraduationCap className="w-3.5 h-3.5" />
          {wordIsArabic
            ? locale === 'en'
              ? 'Root & I‘rāb'
              : locale === 'ar'
                ? 'الجذر والإعراب'
                : '词根语法'
            : locale === 'en'
              ? 'Grammar'
              : locale === 'ar'
                ? 'النحو'
                : '语法精讲'}
        </button>

        <button
          type="button"
          disabled={savingVocab || vocabSaved}
          onClick={() => void handleSaveVocab()}
          className="ms-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-65"
        >
          {savingVocab ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : vocabSaved ? (
            <Check className="w-3.5 h-3.5 text-[var(--i2-success)]" />
          ) : (
            <BookMarked className="w-3.5 h-3.5" />
          )}
          {vocabSaved
            ? locale === 'en'
              ? 'Saved'
              : locale === 'ar'
                ? 'محفوظ'
                : '已收藏'
            : locale === 'en'
              ? 'Save Word'
              : locale === 'ar'
                ? 'حفظ'
                : '生词本'}
        </button>
      </div>
    </div>
  );
};
