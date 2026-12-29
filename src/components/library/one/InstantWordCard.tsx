import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  Check,
  GraduationCap,
  Languages,
  Layers,
  Loader2,
  ShieldCheck,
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
  fetchWordContextMeaningFast,
  fetchWordLookupEntry,
  getCachedWordLookupWithBaseFallback,
  normalizeLookupWordKey,
  pollWordLookupUpgrade,
  setCachedWordLookup,
  wordLookupCacheKey,
} from '../../../utils/wordLookup.ts';
import { createKnowledgeLink, oneCoreBus, recordPerfMetric } from '../../../core/unifiedCore.ts';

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
  /** true = 仅极端兜底时标记；常规单次直出恒为 false */
  partial?: boolean;
  /** true = 0ms 命中本地内置核心词库（零网络请求） */
  fromOfflineLexicon?: boolean;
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
  const wordIsArabic = useMemo(() => /[\u0600-\u06FF]/.test(word), [word]);

  const [loading, setLoading] = useState(true);
  const [contextLoading, setContextLoading] = useState(false);
  const [entry, setEntry] = useState<WordLookupEntry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savingVocab, setSavingVocab] = useState(false);
  const [vocabSaved, setVocabSaved] = useState(false);
  const [creatingCard, setCreatingCard] = useState(false);
  const [cardCreated, setCardCreated] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setVocabSaved(false);
    setCardCreated(false);
    setContextLoading(false);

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
    const lookupStartedAt = performance.now();
    const cachedHit = getCachedWordLookupWithBaseFallback<WordLookupEntry>(word, contextSentence, locale);
    if (cachedHit) {
      recordPerfMetric('library.dict.lookup', Math.max(0.1, performance.now() - lookupStartedAt), true);
      setEntry(cachedHit.entry);
      setLoading(false);
      if (cachedHit.isExact) {
        if (cachedHit.entry.partial && !cachedHit.entry.enrichTimedOut) startPolling();
        return;
      }
      // L0 离线核心词库或 L1 翻页预热词条 0ms 秒出：仅在存在句子语境且缺少本句语境义时，静默补一次轻量单句语境精解（~400ms）
      if (contextSentence && contextSentence.trim().length >= 8 && !cachedHit.entry.contextMeaning) {
        setContextLoading(true);
        void fetchWordContextMeaningFast(payload).then((ctxMeaning) => {
          if (cancelled) return;
          setContextLoading(false);
          if (!ctxMeaning) return;
          const merged: WordLookupEntry = {
            ...cachedHit.entry,
            contextMeaning: ctxMeaning,
            partial: false,
          };
          setCachedWordLookup(cacheKey, merged);
          setEntry(merged);
        });
      }
      return;
    }

    setLoading(true);
    setEntry(null);

    (async () => {
      try {
        // 1. Primary: Ultra-Fast Single-Lane Dictionary + Contextual Meaning endpoint
        const { entry: firstEntry } = await fetchWordLookupEntry<WordLookupEntry>(payload);
        if (!cancelled && firstEntry && firstEntry.meaning) {
          recordPerfMetric('library.dict.lookup', performance.now() - lookupStartedAt, false);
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

  const handleCreateFlashcard = async () => {
    setCreatingCard(true);
    const targetWord = (entry?.lemma || word).trim();
    const meaningText = [entry?.meaning, entry?.contextMeaning].filter(Boolean).join(' · ').slice(0, 420);
    // Always capture into ONE unified core bus immediately (works for guests & offline too)
    oneCoreBus.emit('one:vocab:captured', {
      word: targetWord,
      meaning: meaningText || undefined,
      root: entry?.root,
      sourceModule: 'library',
      sourceId: book.id,
    });
    setCardCreated(true);
    setVocabSaved(true);
    oneToast(
      locale === 'en'
        ? `Flashcard created: ${targetWord}`
        : locale === 'ar'
          ? `تم إنشاء بطاقة مراجعة: ${targetWord}`
          : `已制卡加入待复习：${targetWord}`
    );

    // Non-blocking sync to Language Center FSRS backend
    try {
      const payload = buildLanguageCenterVocabPayload({
        word: targetWord,
        bookTitle: book.title,
        bookLanguage: wordIsArabic ? 'ar' : book.language,
        context: contextSentence || word,
        definition: meaningText || word,
      });
      void fetch('/api/language-intel/vocabulary/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      }).catch(() => {});
      void createKnowledgeLink({
        sourceType: 'book',
        sourceId: book.id,
        sourceLabel: book.title,
        targetType: 'vocab',
        targetId: `vocab_${targetWord}`,
        targetLabel: `${targetWord}${meaningText ? ` · ${meaningText.slice(0, 60)}` : ''}`,
        relation: 'extracted_from',
        note: contextSentence ? contextSentence.slice(0, 140) : undefined,
      });
    } finally {
      setCreatingCard(false);
    }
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
        oneCoreBus.emit('one:vocab:captured', {
          word: entry?.lemma || word,
          meaning: entry?.meaning || entry?.contextMeaning,
          root: entry?.root,
          sourceModule: 'library',
          sourceId: book.id,
        });
        void createKnowledgeLink({
          sourceType: 'book',
          sourceId: book.id,
          sourceLabel: book.title,
          targetType: 'vocab',
          targetId: `vocab_${entry?.lemma || word}`,
          targetLabel: `${entry?.lemma || word}${entry?.meaning ? ` · ${entry.meaning.slice(0, 60)}` : ''}`,
          relation: 'extracted_from',
          note: contextSentence ? contextSentence.slice(0, 140) : undefined,
        });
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
      className={`fixed bottom-[calc(env(safe-area-inset-bottom)+58px)] sm:bottom-6 left-1/2 -translate-x-1/2 z-[215] w-[calc(100%-24px)] max-w-[460px] max-h-[62dvh] flex flex-col rounded-lg border   overflow-hidden ${surface}`}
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
          {(entry?.reading || entry?.root || (entry?.lemma && normalizeLookupWordKey(entry.lemma) !== normalizeLookupWordKey(entry.word || word))) && (
            <div className="mt-1 flex items-center gap-2 flex-wrap text-[12px] opacity-70">
              {entry.lemma && normalizeLookupWordKey(entry.lemma) !== normalizeLookupWordKey(entry.word || word) && (
                <span dir={wordIsArabic ? 'rtl' : 'ltr'} className="font-medium opacity-90">
                  {locale === 'en' ? `Base: ${entry.lemma}` : locale === 'ar' ? `الأصل: ${entry.lemma}` : `原形: ${entry.lemma}`}
                </span>
              )}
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

            {entry.contextMeaning ? (
              <div className="rounded-xl px-3 py-2 bg-[var(--i2-seal)]/[0.06] border border-[var(--i2-seal)]/20 text-[12.5px]">
                <span className="font-medium text-[var(--i2-seal)] me-1.5">
                  {locale === 'en' ? 'In this sentence:' : locale === 'ar' ? 'في هذا السياق:' : '本句语境义：'}
                </span>
                <span>{entry.contextMeaning}</span>
              </div>
            ) : contextLoading ? (
              <div className="rounded-xl px-3 py-1.5 bg-[var(--i2-seal)]/[0.04] border border-[var(--i2-seal)]/12 text-[11.5px] opacity-65 flex items-center gap-1.5">
                <RingDots />
                <span>{locale === 'en' ? 'Refining contextual meaning…' : locale === 'ar' ? 'جارٍ تحديد المعنى السياقي…' : '语境精解补全中…'}</span>
              </div>
            ) : null}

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

      {/* Direct Action Footer: Fact-Check, Translate Sentence, Deep Explain, Save Word */}
      <div className="px-3.5 py-2.5 border-t border-current/10 bg-black/[0.025] dark:bg-white/[0.03] flex items-center flex-wrap gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => onDeepDive('fact_check', word, contextSentence)}
          className="i2-pressable inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg text-[12px] font-medium bg-[#2563EB] text-white hover:bg-[#1D4ED8] cursor-pointer"
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          {locale === 'en' ? 'Fact-Check' : locale === 'ar' ? 'تحقق' : 'AI 查证'}
        </button>

        <button
          type="button"
          onClick={() => onDeepDive('translate', contextSentence || word, contextSentence)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg text-[12px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
        >
          <Languages className="w-3.5 h-3.5" />
          {locale === 'en' ? 'Translate' : locale === 'ar' ? 'ترجمة' : '译全句'}
        </button>

        <button
          type="button"
          onClick={() => onDeepDive(wordIsArabic ? 'arabic_grammar' : 'explain', word, contextSentence)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg text-[12px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
        >
          {wordIsArabic ? <GraduationCap className="w-3.5 h-3.5" /> : <BookOpen className="w-3.5 h-3.5" />}
          {wordIsArabic
            ? locale === 'en'
              ? 'Root & I‘rāb'
              : locale === 'ar'
                ? 'الجذر والإعراب'
                : '词根语法'
            : locale === 'en'
              ? 'Deep Explain'
              : locale === 'ar'
                ? 'شرح'
                : '精讲'}
        </button>

        <button
          type="button"
          disabled={creatingCard || cardCreated}
          onClick={() => void handleCreateFlashcard()}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg text-[12px] font-medium bg-[#9B5B2E] text-white hover:bg-[#864D26] disabled:opacity-70 cursor-pointer"
        >
          {creatingCard ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : cardCreated ? (
            <Check className="w-3.5 h-3.5" />
          ) : (
            <Layers className="w-3.5 h-3.5" />
          )}
          {cardCreated
            ? locale === 'en'
              ? 'Card Added'
              : locale === 'ar'
                ? 'تمت البطاقة'
                : '已制卡'
            : locale === 'en'
              ? 'Flashcard'
              : locale === 'ar'
                ? 'بطاقة'
                : '制卡'}
        </button>

        <button
          type="button"
          disabled={savingVocab || vocabSaved}
          onClick={() => void handleSaveVocab()}
          className="ms-auto inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg text-[12px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-65 cursor-pointer"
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
              ? 'Save'
              : locale === 'ar'
                ? 'حفظ'
                : '生词本'}
        </button>
      </div>
    </div>
  );
};
