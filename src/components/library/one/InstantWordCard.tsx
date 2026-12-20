import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  Check,
  GraduationCap,
  Languages,
  Loader2,
  Volume2,
  X,
} from 'lucide-react';
import type { Book } from '../../../types/index.ts';
import type { ReadingAiAction } from '../../../../server/libraryReadingAi.ts';
import { speakExpressively, stopExpressiveSpeech } from '../../../utils/expressiveSpeech.ts';
import { cleanAiText } from '../../../utils/cleanAiText.ts';
import type { LibraryLocale } from './libraryTypes.ts';
import { oneToast, RingDots, Skeleton, WaveBars } from '../../ui/interactions.tsx';
import { buildLanguageCenterVocabPayload } from './AiReadingAssistant.tsx';
import {
  fetchWordLookupEntry,
  getCachedWordLookupWithBaseFallback,
  normalizeLookupWordKey,
  pollWordLookupUpgrade,
  setCachedWordLookup,
  wordLookupCacheKey,
} from '../../../utils/wordLookup.ts';
import { analyzeWordLiteracyLocally } from '../../../utils/localLiteracyLookup.ts';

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
  pinyinWithTone?: string;
  radical?: string;
  strokeCount?: number;
  simplifiedTraditional?: string;
  compounds?: string[];
  vocalizedForm?: string;
  rootLetters?: string;
  morphForm?: string;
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

// 会话缓存统一走 utils/wordLookup（与 AppleBookReader/PdfDocumentViewer 同一份，
// 2026-12-01 查词三轮：此前本组件自带一份缓存+轮询，轮询遇一次失败即断链、
// 缓存命中 partial 时不再重启轮询——词卡「中文详解加载中」可无限转圈）。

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
  const localHint = useMemo(() => analyzeWordLiteracyLocally(word), [word]);
  const wordIsArabic = localHint.isArabic;
  const wordIsChinese = localHint.isChinese;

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

    const cacheKey = wordLookupCacheKey(word, contextSentence, locale);
    const payload = { word, contextSentence, bookTitle: book.title, lang: locale };
    const startPolling = () => {
      pollWordLookupUpgrade<WordLookupEntry>(
        payload,
        cacheKey,
        () => cancelled,
        (upgraded) => {
          if (!cancelled) setEntry(upgraded);
        },
        () => {
          if (!cancelled) setEntry((prev) => (prev ? { ...prev, enrichTimedOut: true } : prev));
        },
      );
    };
    const cachedHit = getCachedWordLookupWithBaseFallback<WordLookupEntry>(word, contextSentence, locale);
    if (cachedHit) {
      setEntry(cachedHit.entry);
      setLoading(false);
      if (cachedHit.isExact) {
        // 缓存命中 partial 时必须重启升级轮询（此前直接 return，词卡转圈永不升级）
        if (cachedHit.entry.partial && !cachedHit.entry.enrichTimedOut) startPolling();
        return;
      }
      // 命中了页面预热/跨句基础词条：0ms 立即出卡，同时静默在后台补全本句语境义
      void fetchWordLookupEntry<WordLookupEntry>(payload).then(({ entry: ctxEntry }) => {
        if (cancelled || !ctxEntry) return;
        const merged: WordLookupEntry = {
          ...cachedHit.entry,
          ...ctxEntry,
          meaning: ctxEntry.meaning || cachedHit.entry.meaning,
          reading: ctxEntry.reading || cachedHit.entry.reading,
          root: ctxEntry.root || cachedHit.entry.root,
          usage: ctxEntry.usage || cachedHit.entry.usage,
          example: ctxEntry.example || cachedHit.entry.example,
          synonyms: ctxEntry.synonyms?.length ? ctxEntry.synonyms : cachedHit.entry.synonyms,
          antonyms: ctxEntry.antonyms?.length ? ctxEntry.antonyms : cachedHit.entry.antonyms,
          wordForms: ctxEntry.wordForms?.length ? ctxEntry.wordForms : cachedHit.entry.wordForms,
        };
        setCachedWordLookup(cacheKey, merged);
        setEntry(merged);
        if (merged.partial) startPolling();
      });
      return;
    }

    setLoading(true);
    setEntry(null);

    (async () => {
      try {
        // 1. Primary: Instant Authoritative Dictionary + Contextual Meaning endpoint
        // 共享链路（9s 硬超时 + partial 退避重取 + 会话缓存），见 utils/wordLookup。
        const { entry: firstEntry } = await fetchWordLookupEntry<WordLookupEntry>(payload);
        if (!cancelled && firstEntry) {
          setCachedWordLookup(cacheKey, firstEntry);
          setEntry(firstEntry);
          setLoading(false);
          if (firstEntry.partial) startPolling();
          return;
        }

        // 2. Seamless Fallback (works for guest users too!): grounded /api/library/books/:id/ai-reading
        // 25s 硬超时（此前无超时，兜底链路挂住时骨架屏无限转）
        const fallbackController = new AbortController();
        const fallbackTimer = window.setTimeout(() => fallbackController.abort(), 25000);
        const fallbackRes = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/ai-reading`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: fallbackController.signal,
          body: JSON.stringify({
            chapterId: chapterId || (pageNumber ? `page_${pageNumber}` : 'ch_1'),
            selectedText: word,
            contextText: contextSentence,
            replyLanguage: locale,
            action: wordIsArabic ? 'arabic_grammar' : 'vocabulary',
            pageNumber,
          }),
        }).finally(() => window.clearTimeout(fallbackTimer));
        const fbData = await fallbackRes.json().catch(() => null);
        if (!cancelled && fallbackRes.ok && fbData?.success && fbData?.message?.content) {
          const parsedEntry: WordLookupEntry = {
            word,
            meaning: String(fbData.message.content).trim(),
            rawFallback: true,
          };
          setCachedWordLookup(cacheKey, parsedEntry);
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
                  : '查词服务暂时不可用，你可以点击下方“深度精讲”直接讲解。')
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
        oneToast(locale === 'en' ? 'Saved to vocabulary' : locale === 'ar' ? 'تم حفظ المفردة' : '已加入生词本');
        void fetch('/api/learning-loop/reading-event', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookId: book.id,
            bookTitle: book.title,
            excerpt: contextSentence || word,
            word: entry?.lemma || word,
            targetLang: payload.lang || (wordIsArabic ? 'ar' : 'en'),
            eventKind: 'vocab_sent',
          }),
        }).catch(() => {});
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
              className={`i2-pressable w-9 h-9 rounded-full flex items-center justify-center border border-current/15 transition-colors cursor-pointer ${
                speaking ? 'bg-[var(--i2-seal)] text-white border-[var(--i2-seal)]' : 'hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              {speaking ? <WaveBars live bars={3} /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
            {entry?.partOfSpeech && (
              <span className="text-[11.5px] font-medium text-[var(--i2-seal)]">
                · {entry.partOfSpeech}
              </span>
            )}
            {entry?.cefrLevel && (
              <span className="text-[11px] opacity-70 font-medium tabular-nums">
                · {entry.cefrLevel}
              </span>
            )}
          </div>
          {(entry?.pinyinWithTone ||
            entry?.reading ||
            entry?.vocalizedForm ||
            entry?.root ||
            entry?.rootLetters ||
            localHint.simplifiedTraditional ||
            (entry?.lemma && normalizeLookupWordKey(entry.lemma) !== normalizeLookupWordKey(entry.word || word))) && (
            <div className="mt-1 flex items-center gap-x-2.5 gap-y-1 flex-wrap text-[12.5px] opacity-80">
              {entry?.vocalizedForm && (
                <span
                  dir="rtl"
                  className="font-semibold text-[16px] text-[var(--i2-text)]"
                  style={{ fontFamily: '"Amiri", "Noto Naskh Arabic", serif', letterSpacing: 0 }}
                >
                  {entry.vocalizedForm}
                </span>
              )}
              {(entry?.pinyinWithTone || entry?.reading) && (
                <span className="font-medium text-[var(--i2-seal)]">
                  {entry.pinyinWithTone || entry.reading}
                </span>
              )}
              {entry?.lemma && normalizeLookupWordKey(entry.lemma) !== normalizeLookupWordKey(entry.word || word) && (
                <span dir={wordIsArabic ? 'rtl' : 'ltr'} className="font-medium opacity-90">
                  {locale === 'en' ? `Base: ${entry.lemma}` : locale === 'ar' ? `الأصل: ${entry.lemma}` : `原形: ${entry.lemma}`}
                </span>
              )}
              {(entry?.rootLetters || entry?.root) && (
                <span className="text-[var(--i2-seal)]" style={wordIsArabic ? { letterSpacing: 0 } : undefined}>
                  {wordIsArabic
                    ? `الجذر: ${entry.rootLetters || entry.root}`
                    : `词根: ${entry.rootLetters || entry.root}`}
                </span>
              )}
              {entry?.morphForm && (
                <span className="opacity-85">· {entry.morphForm}</span>
              )}
            </div>
          )}
          {(wordIsChinese || entry?.radical || entry?.strokeCount || entry?.simplifiedTraditional) && (
            <div className="mt-1 flex items-center gap-x-2.5 gap-y-0.5 flex-wrap text-[12px] text-[var(--i2-text-secondary)]">
              {entry?.radical && (
                <span>部首：{entry.radical}</span>
              )}
              {typeof entry?.strokeCount === 'number' && entry.strokeCount > 0 && (
                <span className="tabular-nums">笔画：{entry.strokeCount}</span>
              )}
              {(entry?.simplifiedTraditional || localHint.simplifiedTraditional) && (
                <span>{entry?.simplifiedTraditional || localHint.simplifiedTraditional}</span>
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
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-5/6" />
            <div className="flex gap-1.5 pt-1">
              <Skeleton className="h-5 w-14 rounded-full" />
              <Skeleton className="h-5 w-14 rounded-full" />
              <Skeleton className="h-5 w-14 rounded-full" />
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
              <div className="rounded-xl px-3 py-2 bg-[var(--i2-seal)]/[0.06] border border-[var(--i2-seal)]/20 text-[12.5px]">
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

            {(entry.compounds?.length || entry.synonyms?.length || entry.antonyms?.length || entry.wordForms?.length) ? (
              <div className="border-t border-current/10 pt-2.5 space-y-1.5 text-[12px]">
                {entry.compounds && entry.compounds.length > 0 && (
                  <p>
                    <span className="font-medium text-[var(--i2-seal)] me-1.5">常见组词：</span>
                    <span className="opacity-90">{entry.compounds.slice(0, 6).join(' · ')}</span>
                  </p>
                )}
                {entry.synonyms && entry.synonyms.length > 0 && (
                  <p>
                    <span className="font-medium text-[var(--i2-success)] me-1.5">
                      {locale === 'en' ? 'Synonyms:' : locale === 'ar' ? 'مرادفات:' : '近义词：'}
                    </span>
                    <span dir={wordIsArabic ? 'rtl' : 'ltr'} style={wordIsArabic ? { letterSpacing: 0 } : undefined}>
                      {entry.synonyms.slice(0, 6).join(' · ')}
                    </span>
                  </p>
                )}
                {entry.antonyms && entry.antonyms.length > 0 && (
                  <p>
                    <span className="font-medium text-[var(--i2-danger)] me-1.5">
                      {locale === 'en' ? 'Antonyms:' : locale === 'ar' ? 'أضداد:' : '反义词：'}
                    </span>
                    <span dir={wordIsArabic ? 'rtl' : 'ltr'} style={wordIsArabic ? { letterSpacing: 0 } : undefined}>
                      {entry.antonyms.slice(0, 4).join(' · ')}
                    </span>
                  </p>
                )}
                {entry.wordForms && entry.wordForms.length > 0 && (
                  <p>
                    <span className="font-medium opacity-75 me-1.5">
                      {locale === 'en' ? 'Forms:' : locale === 'ar' ? 'الصيغ:' : '词形变化：'}
                    </span>
                    <span dir={wordIsArabic ? 'rtl' : 'ltr'} style={wordIsArabic ? { letterSpacing: 0 } : undefined}>
                      {entry.wordForms.slice(0, 5).join(' · ')}
                    </span>
                  </p>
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
          className="i2-pressable inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg text-[12px] font-medium bg-[var(--i2-text)] text-[var(--i2-on-brand)] dark:bg-[var(--i2-brand)] hover:opacity-90 cursor-pointer"
        >
          <BookOpen className="w-3.5 h-3.5" />
          {locale === 'en' ? 'Deep Explain' : locale === 'ar' ? 'شرح مفصّل' : '深度精讲'}
        </button>

        <button
          type="button"
          onClick={() => onDeepDive('translate', contextSentence || word, contextSentence)}
          className="inline-flex items-center gap-1 px-2.5 py-2 min-h-[36px] rounded-lg text-[12px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10"
        >
          <Languages className="w-3.5 h-3.5" />
          {locale === 'en' ? 'Translate Sentence' : locale === 'ar' ? 'ترجمة الجملة' : '翻译全句'}
        </button>

        <button
          type="button"
          onClick={() => onDeepDive(wordIsArabic ? 'arabic_grammar' : 'grammar', word, contextSentence)}
          className="inline-flex items-center gap-1 px-2.5 py-2 min-h-[36px] rounded-lg text-[12px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10"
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
          className="ms-auto inline-flex items-center gap-1 px-2.5 py-2 min-h-[36px] rounded-lg text-[12px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-65"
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
