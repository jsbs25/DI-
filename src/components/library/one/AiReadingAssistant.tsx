import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  X,
  Send,
  Languages,
  BookMarked,
  GraduationCap,
  BookmarkPlus,
  Check,
  Loader2,
  WifiOff,
  FileText,
  Square,
  Copy,
  Volume2,
  VolumeX,
  ShieldCheck,
  ExternalLink,
  MoreHorizontal,
  Globe,
} from 'lucide-react';
import type { Book, BookReadingPosition } from '../../../types/index.ts';
import type { LibraryTranslationStyle, ReadingAiAction } from '../../../../server/libraryReadingAi.ts';
import type { LibraryLocale } from './libraryTypes.ts';
import { cleanAiText } from '../../../utils/cleanAiText.ts';
import { consumeLibrarySseResponse } from '../../../utils/libraryAiStream.ts';
import {
  getLibraryVoiceGender,
  setLibraryVoiceGender,
  speakExpressively,
  stopExpressiveSpeech,
  subscribeLibraryVoiceGender,
  type LibraryVoiceGender,
} from '../../../utils/expressiveSpeech.ts';
import { SegmentedControl, PulseDots, WaveBars, oneToast } from '../../ui/interactions.tsx';

interface FactCheckWebSource {
  title: string;
  url: string;
  domain?: string;
}

interface FactCheckClaimItem {
  claim: string;
  verdict: 'verified' | 'partially_verified' | 'disputed' | 'opinion' | 'insufficient';
  explanation: string;
}

interface StructuredFactCheckResult {
  verdict: 'verified' | 'partially_verified' | 'disputed' | 'opinion' | 'insufficient';
  verdictLabel: string;
  summary: string;
  bookBasis: string;
  factVsOpinion: string;
  claims: FactCheckClaimItem[];
  webSources: FactCheckWebSource[];
  webGrounded: boolean;
  notice: string;
}

export interface AiReadingAssistantProps {
  open: boolean;
  book: Book;
  chapterId: string;
  chapterTitle: string;
  pageNumber?: number;
  readerLocation?: BookReadingPosition;
  readerFormat?: 'epub' | 'pdf' | 'text';
  selectedText: string;
  contextPassage?: string;
  pageImageBase64?: string;
  autoAction?: ReadingAiAction;
  autoRunSeq?: number;
  locale: LibraryLocale;
  dark?: boolean;
  onClose: () => void;
  onSaveAsNote: (payload: { selectedText: string; note: string; aiExplanation: string }) => Promise<void> | void;
}

const LANGUAGE_CENTER_ALLOWED = new Set(['ar', 'en', 'ja', 'fr', 'es', 'ko']);

/** Bounded client-side LRU cache so repeat lookups of the same passage/action render in <5ms. */
const CLIENT_ANSWER_CACHE_MAX = 80;
const clientAnswerCache = new Map<string, { answer: string; notice: string | null }>();

function getCachedAnswer(key: string): { answer: string; notice: string | null } | null {
  const hit = clientAnswerCache.get(key);
  if (!hit) return null;
  // Refresh LRU recency
  clientAnswerCache.delete(key);
  clientAnswerCache.set(key, hit);
  return hit;
}

function setCachedAnswer(key: string, value: { answer: string; notice: string | null }): void {
  if (!value.answer.trim()) return;
  if (clientAnswerCache.has(key)) clientAnswerCache.delete(key);
  clientAnswerCache.set(key, value);
  while (clientAnswerCache.size > CLIENT_ANSWER_CACHE_MAX) {
    const oldest = clientAnswerCache.keys().next().value;
    if (oldest !== undefined) clientAnswerCache.delete(oldest);
    else break;
  }
}

/**
 * Pure, unit-testable payload builder for sending reading vocabulary directly
 * to ONE Language Center (`POST /api/language-intel/vocabulary/save`).
 */
export function buildLanguageCenterVocabPayload(params: {
  word: string;
  bookTitle: string;
  bookLanguage?: string;
  context: string;
  definition: string;
}): {
  lang: string;
  word: string;
  source: string;
  context: string;
  definition: string;
} {
  const cleanWord = params.word.trim().slice(0, 120);
  const rawLang = String(params.bookLanguage || '').toLowerCase().slice(0, 2);
  let lang = LANGUAGE_CENTER_ALLOWED.has(rawLang) ? rawLang : 'en';
  if (/[\u0600-\u06FF]/.test(cleanWord)) lang = 'ar';
  else if (/[\u3040-\u30FF]/.test(cleanWord)) lang = 'ja';
  else if (/[\uAC00-\uD7AF]/.test(cleanWord)) lang = 'ko';

  return {
    lang,
    word: cleanWord,
    source: `ONE Library · ${params.bookTitle}`.slice(0, 100),
    context: params.context.trim().slice(0, 400),
    definition: params.definition.trim().slice(0, 500),
  };
}

interface ActionChip {
  id: ReadingAiAction;
  zh: string;
  en: string;
  ar: string;
}

const PRIMARY_ACTIONS: ActionChip[] = [
  { id: 'fact_check', zh: 'AI 查证', en: 'Fact-Check', ar: 'التحقق' },
  { id: 'translate', zh: '精译', en: 'Translate', ar: 'ترجم' },
  { id: 'vocabulary', zh: '查词注疏', en: 'Vocabulary', ar: 'المفردات' },
  { id: 'explain', zh: '精讲', en: 'Explain', ar: 'اشرح' },
];

const SECONDARY_ACTIONS: ActionChip[] = [
  { id: 'grammar', zh: '句法拆解', en: 'Grammar', ar: 'التحليل النحوي' },
  { id: 'background', zh: '语境与背景', en: 'Context', ar: 'السياق والخلفية' },
  { id: 'summarize', zh: '章节提要', en: 'Summary', ar: 'تلخيص' },
  { id: 'study_material', zh: '整理讲义', en: 'Study Notes', ar: 'مادة دراسية' },
];

const VERDICT_TONE: Record<StructuredFactCheckResult['verdict'], { badge: string; dot: string }> = {
  verified: {
    badge: 'border-[#16A34A]/30 bg-[#16A34A]/10 text-[#15803D] dark:text-[#4ADE80]',
    dot: 'bg-[#16A34A]',
  },
  partially_verified: {
    badge: 'border-[#D97706]/30 bg-[#D97706]/10 text-[#B45309] dark:text-[#FBBF24]',
    dot: 'bg-[#D97706]',
  },
  disputed: {
    badge: 'border-[#DC2626]/30 bg-[#DC2626]/10 text-[#B91C1C] dark:text-[#F87171]',
    dot: 'bg-[#DC2626]',
  },
  opinion: {
    badge: 'border-[#2563EB]/30 bg-[#2563EB]/10 text-[#1D4ED8] dark:text-[#60A5FA]',
    dot: 'bg-[#2563EB]',
  },
  insufficient: {
    badge: 'border-current/20 bg-black/[0.04] dark:bg-white/[0.06] opacity-80',
    dot: 'bg-current/50',
  },
};

interface HistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

export const AiReadingAssistant: React.FC<AiReadingAssistantProps> = ({
  open,
  book,
  chapterId,
  chapterTitle,
  pageNumber,
  readerLocation,
  readerFormat,
  selectedText,
  contextPassage,
  pageImageBase64,
  autoAction,
  autoRunSeq = 0,
  locale,
  dark = false,
  onClose,
  onSaveAsNote,
}) => {
  const uiRtl = locale === 'ar';
  const selectionIsArabic = useMemo(() => /[\u0600-\u06FF]/.test(selectedText || ''), [selectedText]);

  const [activeAction, setActiveAction] = useState<ReadingAiAction>('explain');
  const [targetLang, setTargetLang] = useState<'zh' | 'en' | 'ar'>(locale);
  const [translationStyle, setTranslationStyle] = useState<LibraryTranslationStyle>('idiomatic');
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const [factCheckResult, setFactCheckResult] = useState<StructuredFactCheckResult | null>(null);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [answer, setAnswer] = useState('');
  const [history, setHistory] = useState<HistoryTurn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [noteSaved, setNoteSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [vocabSent, setVocabSent] = useState(false);
  const [sendingVocab, setSendingVocab] = useState(false);
  const [vocabInput, setVocabInput] = useState('');

  const lastAutoSeqRef = useRef<number>(0);
  const abortRef = useRef<AbortController | null>(null);
  const answerScrollRef = useRef<HTMLDivElement | null>(null);
  const pendingStreamAnswerRef = useRef('');
  const streamPaintRafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      if (streamPaintRafRef.current !== null) {
        window.cancelAnimationFrame(streamPaintRafRef.current);
        streamPaintRafRef.current = null;
      }
      pendingStreamAnswerRef.current = '';
      stopExpressiveSpeech();
      setSpeaking(false);
      setMoreActionsOpen(false);
      return;
    }
    setError(null);
    setNoteSaved(false);
    setCopied(false);
    setVocabSent(false);
    setMoreActionsOpen(false);
    setFactCheckResult(null);
    setHistory([]);
    const candidate = (selectedText || '').trim().split(/[\s،,.;:!?。！？]+/).find((w) => w.length >= 2) || '';
    setVocabInput(candidate.slice(0, 60));
  }, [open, selectedText]);

  const [voiceGender, setVoiceGender] = useState<LibraryVoiceGender>(() => getLibraryVoiceGender());

  useEffect(() => {
    return subscribeLibraryVoiceGender((next) => setVoiceGender(next));
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (streamPaintRafRef.current !== null) {
        window.cancelAnimationFrame(streamPaintRafRef.current);
        streamPaintRafRef.current = null;
      }
      stopExpressiveSpeech();
    };
  }, []);

  const secondaryActions = useMemo(() => {
    if (!selectionIsArabic) return SECONDARY_ACTIONS;
    return SECONDARY_ACTIONS.map((a) =>
      a.id === 'grammar'
        ? { id: 'arabic_grammar' as ReadingAiAction, zh: '词根与语法', en: 'Arabic Grammar (I‘rāb)', ar: 'الإعراب والصرف والجذر' }
        : a,
    );
  }, [selectionIsArabic]);

  const actions = useMemo(() => [...PRIMARY_ACTIONS, ...secondaryActions], [secondaryActions]);

  const starterQuestions = useMemo(() => {
    if (selectionIsArabic) {
      return locale === 'ar'
        ? ['لماذا قال المؤلف هذا؟', 'اشرح هذه العبارة بعربية مبسطة', 'ما سياقها التاريخي؟']
        : locale === 'en'
          ? ['Why did the author phrase it this way?', 'Explain in simpler Arabic', 'What is the historical context?']
          : ['作者为什么这样表达？', '用浅显的阿拉伯语再讲一遍', '这句话背后的历史语境是什么？'];
    }
    return locale === 'ar'
      ? ['لماذا قال المؤلف هذا؟', 'ما الفكرة الجوهرية هنا؟']
      : locale === 'en'
        ? ['Why did the author say this?', 'What is the central claim here?']
        : ['作者为什么这样说？', '这段文字最核心的观点是什么？'];
  }, [locale, selectionIsArabic]);

  const followUpQuestions = useMemo(() => {
    if (locale === 'ar') {
      return ['أعطني مثالاً تطبيقياً', 'لخّصها في جملة واحدة'];
    }
    if (locale === 'en') {
      return ['Give a concrete example', 'Distill into one sentence'];
    }
    return ['再举一个贴切例句', '用一句话收束要点'];
  }, [locale]);

  const stopGeneration = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (streamPaintRafRef.current !== null) {
      window.cancelAnimationFrame(streamPaintRafRef.current);
      streamPaintRafRef.current = null;
    }
    setLoading(false);
    setStreaming(false);
  };

  const runAction = async (action: ReadingAiAction, customQuestion?: string, isFollowUp = false) => {
    const passage = (selectedText || '').trim();
    const hasScanImage = Boolean(pageImageBase64 && pageImageBase64.length > 200);
    if (!passage && !hasScanImage) {
      setError(
        locale === 'en'
          ? 'Select a word or passage in the book first.'
          : locale === 'ar'
            ? 'يرجى تحديد كلمة أو فقرة من الكتاب أولاً.'
            : '请先在正文中轻点单词或选中一段文字。',
      );
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError(
        locale === 'en'
          ? 'Offline right now. Reading continues normally; explanations return once reconnected.'
          : locale === 'ar'
            ? 'أنت غير متصل حالياً. يمكنك متابعة القراءة بشكل طبيعي، وسيعود الشرح عند عودة الاتصال.'
            : '当前处于离线状态。可继续阅读正文，恢复联网后即可随时查看伴读精讲。',
      );
      return;
    }

    abortRef.current?.abort();
    if (streamPaintRafRef.current !== null) {
      window.cancelAnimationFrame(streamPaintRafRef.current);
      streamPaintRafRef.current = null;
    }
    pendingStreamAnswerRef.current = '';
    stopExpressiveSpeech();
    setSpeaking(false);

    const trimmedQuestion = (customQuestion || (action === 'ask' ? question.trim() : '')).trim();
    const locationKey = !readerLocation
      ? 'no-location'
      : readerLocation.type === 'epub-cfi'
        ? `cfi:${readerLocation.cfi}`
        : readerLocation.type === 'pdf-page'
          ? `pdf:${readerLocation.page}:${readerLocation.pageCount || 0}`
          : `segment:${readerLocation.segmentId || readerLocation.segmentIndex || 0}:${readerLocation.offset}`;
    const cacheKey =
      !isFollowUp && !hasScanImage && action !== 'fact_check'
        ? `${book.id}|${readerFormat || 'unknown'}|${chapterId}|${pageNumber || 0}|${locationKey}|${action}|${action === 'translate' ? `${targetLang}:${translationStyle}` : locale}|${locale}|${passage.slice(0, 600)}|${trimmedQuestion}`
        : '';

    if (cacheKey) {
      const cached = getCachedAnswer(cacheKey);
      if (cached) {
        setActiveAction(action);
        setFactCheckResult(null);
        setError(null);
        setNoteSaved(false);
        setCopied(false);
        setAnswer(cached.answer);
        setNotice(cached.notice);
        setLoading(false);
        setStreaming(false);
        return;
      }
    }

    const controller = new AbortController();
    abortRef.current = controller;

    setActiveAction(action);
    setMoreActionsOpen(false);
    setLoading(true);
    setStreaming(false);
    setError(null);
    setNotice(null);
    setNoteSaved(false);
    setCopied(false);
    setAnswer('');
    setFactCheckResult(null);

    if (action === 'fact_check' && passage) {
      try {
        const fcRes = await fetch('/api/library/ai/fact-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: controller.signal,
          body: JSON.stringify({
            passage: passage.slice(0, 2600),
            context: contextPassage ? contextPassage.slice(0, 2200) : undefined,
            bookTitle: book.title,
            author: book.author,
            chapterTitle,
            pageNumber,
            question: trimmedQuestion || undefined,
            lang: locale,
          }),
        });
        const fcData = await fcRes.json().catch(() => null);
        if (!controller.signal.aborted) {
          if (fcRes.ok && fcData?.success && fcData?.result) {
            const resObj = fcData.result as StructuredFactCheckResult;
            setFactCheckResult(resObj);
            setNotice(resObj.notice || null);
            const plainSummary = [
              `【${resObj.verdictLabel}】${resObj.summary}`,
              resObj.bookBasis ? `书内依据：${resObj.bookBasis}` : '',
              resObj.factVsOpinion ? `事实与观点边界：${resObj.factVsOpinion}` : '',
            ]
              .filter(Boolean)
              .join('\n\n');
            setAnswer(plainSummary);
          } else {
            setError(fcData?.error || (locale === 'en' ? 'Fact-check is temporarily unavailable.' : 'AI 查证暂时不可用，请稍后重试。'));
          }
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError' && !controller.signal.aborted) {
          setError(locale === 'en' ? 'Unable to reach fact-check service.' : 'AI 查证网络波动，请稍后重试。');
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setLoading(false);
        setStreaming(false);
      }
      return;
    }

    const recentHistory = isFollowUp ? history.slice(-6) : [];
    const startedAt = Date.now();
    let finalRendered = '';
    let finalNotice: string | null = null;
    let streamErrored = false;

    const handleStreamCallbacks = {
      signal: controller.signal,
      onMeta: (meta: { notice?: string }) => {
        if (meta.notice) {
          finalNotice = meta.notice;
          setNotice(meta.notice);
        }
      },
      onDelta: (_delta: string, accumulated: string) => {
        setLoading(false);
        setStreaming(true);
        pendingStreamAnswerRef.current = accumulated;
        // Coalesce network chunks to at most one React paint per display frame.
        if (streamPaintRafRef.current === null) {
          streamPaintRafRef.current = window.requestAnimationFrame(() => {
            streamPaintRafRef.current = null;
            if (!controller.signal.aborted) setAnswer(pendingStreamAnswerRef.current);
          });
        }
      },
      onDone: (result: { text: string; notice?: string }) => {
        finalRendered = (result.text || pendingStreamAnswerRef.current || '').trim();
        if (streamPaintRafRef.current !== null) {
          window.cancelAnimationFrame(streamPaintRafRef.current);
          streamPaintRafRef.current = null;
        }
        if (result.notice) {
          finalNotice = result.notice;
          setNotice(result.notice);
        }
        if (finalRendered) setAnswer(finalRendered);
        setLoading(false);
        setStreaming(false);
      },
      onError: (errMsg: string) => {
        streamErrored = true;
        if (streamPaintRafRef.current !== null) {
          window.cancelAnimationFrame(streamPaintRafRef.current);
          streamPaintRafRef.current = null;
        }
        setError(errMsg);
        setLoading(false);
        setStreaming(false);
      },
    };

    try {
      // Scanned image page without extracted text -> stream directly from explain-page
      if (hasScanImage && (!passage || passage === book.title)) {
        const visionRes = await fetch('/api/library/ai/explain-page', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          credentials: 'include',
          signal: controller.signal,
          body: JSON.stringify({
            title: book.title,
            pageNumber,
            pageImageBase64,
            stream: true,
            question:
              trimmedQuestion ||
              (action === 'translate'
                ? '请逐段翻译这一页的主要内容，保留原文重点词句。'
                : action === 'vocabulary' || action === 'arabic_grammar'
                  ? '请挑出本页最核心的生词与表达，逐个给出读音、词根、中文翻译与例句。'
                  : '请精讲这一页在讲什么，给出流畅翻译、段落脉络与重点词解析。'),
            lang: locale,
          }),
        });
        const text = await consumeLibrarySseResponse(visionRes, handleStreamCallbacks, startedAt);
        if (!streamErrored && (finalRendered || text)) {
          const noteLabel =
            locale === 'en'
              ? 'Read directly from the scanned page image.'
              : locale === 'ar'
                ? 'تم الشرح مباشرة من صورة الصفحة الحالية.'
                : '基于当前扫描页画面直接识读。';
          setNotice(finalNotice || noteLabel);
        }
        return;
      }

      const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/ai-reading`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        credentials: 'include',
        signal: controller.signal,
        body: JSON.stringify({
          chapterId: chapterId || 'ch_1',
          selectedText: passage.slice(0, 3800),
          contextText: contextPassage ? contextPassage.slice(0, 2200) : undefined,
          replyLanguage: locale,
          action,
          targetLanguage: action === 'translate' ? targetLang : locale,
          translationStyle: action === 'translate' ? translationStyle : undefined,
          question: trimmedQuestion || undefined,
          history: recentHistory.length > 0 ? recentHistory : undefined,
          pageNumber,
          readerLocation,
          readerFormat,
          stream: true,
        }),
      });

      // Fallback for offline/local-only imported books not yet in server catalog (HTTP 404)
      if (res.status === 404) {
        const actionQuestion =
          trimmedQuestion ||
          (action === 'translate'
            ? `请将「${passage}」地道准确地翻译为${targetLang === 'en' ? '英文' : targetLang === 'ar' ? '阿拉伯语' : '中文'}。`
            : action === 'arabic_grammar'
              ? `请对阿拉伯语「${passage}」做词根（الجذر）、词形（الصرف）、句法（الإعراب）与语境精讲。`
              : action === 'vocabulary'
                ? `请精讲生词「${passage}」的读音、词根、核心义、本句语境义与常用搭配。`
                : action === 'grammar'
                  ? `请精讲「${passage}」的语法结构与句式用法。`
                  : `请结合上下文精讲「${passage}」，给出准确翻译与深层含义。`);
        const fbRes = await fetch('/api/library/ai/explain-page', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          credentials: 'include',
          signal: controller.signal,
          body: JSON.stringify({
            title: book.title,
            pageNumber,
            passage: contextPassage || passage,
            question: actionQuestion,
            lang: locale,
            stream: true,
          }),
        });
        const fbText = await consumeLibrarySseResponse(fbRes, handleStreamCallbacks, startedAt);
        const resolved = (finalRendered || fbText).trim();
        if (!streamErrored && resolved) {
          if (cacheKey) setCachedAnswer(cacheKey, { answer: resolved, notice: finalNotice });
          const userPrompt = trimmedQuestion || actions.find((a) => a.id === action)?.[locale] || action;
          setHistory((prev) => [...prev.slice(-4), { role: 'user', content: userPrompt }, { role: 'assistant', content: resolved.slice(0, 1200) }]);
        }
        return;
      }

      const streamedText = await consumeLibrarySseResponse(res, handleStreamCallbacks, startedAt);
      const resolved = (finalRendered || streamedText).trim();
      if (!streamErrored && resolved) {
        if (cacheKey) setCachedAnswer(cacheKey, { answer: resolved, notice: finalNotice });
        const userPrompt = trimmedQuestion || actions.find((a) => a.id === action)?.[locale] || action;
        setHistory((prev) => [...prev.slice(-4), { role: 'user', content: userPrompt }, { role: 'assistant', content: resolved.slice(0, 1200) }]);
        if (action === 'ask') setQuestion('');
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        return;
      }
      setError(
        locale === 'en'
          ? 'Unable to reach the reading companion right now.'
          : locale === 'ar'
            ? 'تعذر الاتصال بالرفيق القرائي حالياً.'
            : '当前网络波动，请稍后重试。',
      );
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setLoading(false);
      setStreaming(false);
    }
  };

  // Auto-run immediately when triggered from Tap-Any-Word or scanned-page explain
  useEffect(() => {
    if (!open || !autoAction || autoRunSeq <= 0) return;
    if (lastAutoSeqRef.current === autoRunSeq) return;
    lastAutoSeqRef.current = autoRunSeq;
    setAnswer('');
    void runAction(autoAction);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, autoAction, autoRunSeq, selectedText, contextPassage, pageImageBase64]);

  const handleSaveNote = async () => {
    if (!answer.trim()) return;
    await onSaveAsNote({
      selectedText: selectedText.trim(),
      note:
        activeAction === 'study_material'
          ? `[讲义 · ${chapterTitle}]`
          : `[伴读笔记 · ${chapterTitle}]`,
      aiExplanation: answer.trim(),
    });
    setNoteSaved(true);
    oneToast(locale === 'en' ? 'Saved to reading notes' : locale === 'ar' ? 'حُفظ في الملاحظات' : '已存入阅读笔记');
  };

  const handleCopy = async () => {
    const clean = cleanAiText(answer).trim();
    if (!clean) return;
    try {
      await navigator.clipboard.writeText(clean);
      setCopied(true);
      oneToast(locale === 'en' ? 'Copied' : locale === 'ar' ? 'تم النسخ' : '已复制精讲内容');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      oneToast(locale === 'en' ? 'Copy failed' : locale === 'ar' ? 'تعذر النسخ' : '复制失败');
    }
  };

  const startSpeakingAnswer = (genderOverride?: LibraryVoiceGender) => {
    const clean = cleanAiText(answer).trim();
    if (!clean) return;
    setSpeaking(true);
    void speakExpressively({
      text: clean.slice(0, 1200),
      lang: locale,
      module: 'library',
      emotion: 'gentle',
      voiceGender: genderOverride || voiceGender,
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  const handleToggleSpeak = () => {
    if (speaking) {
      stopExpressiveSpeech();
      setSpeaking(false);
      return;
    }
    startSpeakingAnswer();
  };

  const handleSwitchVoiceGender = (nextGender: LibraryVoiceGender) => {
    setVoiceGender(nextGender);
    setLibraryVoiceGender(nextGender);
    if (speaking) {
      stopExpressiveSpeech();
      window.setTimeout(() => startSpeakingAnswer(nextGender), 20);
    }
  };

  const handleSendToLanguageCenter = async () => {
    const word = vocabInput.trim();
    if (!word) return;
    setSendingVocab(true);
    setError(null);
    try {
      const payload = buildLanguageCenterVocabPayload({
        word,
        bookTitle: book.title,
        bookLanguage: book.language,
        context: selectedText,
        definition: answer ? cleanAiText(answer).slice(0, 360) : `From ${book.title} (${chapterTitle})`,
      });
      const res = await fetch('/api/language-intel/vocabulary/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setVocabSent(true);
        oneToast(locale === 'en' ? 'Added to Language Center' : locale === 'ar' ? 'أُضيف إلى مركز اللغات' : '已收入语言中心生词本');
      } else {
        setError(
          data?.error ||
            (locale === 'en'
              ? 'Please sign in to save vocabulary to Language Center.'
              : locale === 'ar'
                ? 'يرجى تسجيل الدخول لحفظ المفردات في مركز اللغات.'
                : '请先登录后再同步到语言中心生词本。'),
        );
      }
    } catch {
      setError(
        locale === 'en'
          ? 'Network error while saving vocabulary.'
          : locale === 'ar'
            ? 'تعذر حفظ المفردات حالياً.'
            : '同步生词失败，请稍后重试。',
      );
    } finally {
      setSendingVocab(false);
    }
  };

  if (!open) return null;

  const surface = dark
    ? 'bg-[var(--i2-bg)] text-[var(--i2-border)] border-[var(--i2-border)]'
    : 'bg-[var(--i2-bg)] text-[var(--i2-text)] border-[var(--i2-border)]';

  const cleanedAnswer = answer ? cleanAiText(answer) : '';
  const busy = loading || streaming;

  return (
    <aside
      dir={uiRtl ? 'rtl' : 'ltr'}
      className={`fixed inset-y-0 ${uiRtl ? 'left-0 border-r' : 'right-0 border-l'} z-[225] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] w-full sm:w-[416px] flex flex-col shadow-2xl ${surface}`}
    >
      {/* Editorial Header */}
      <div className="px-5 py-4 border-b border-current/10 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <BookOpen className="w-4 h-4 text-[var(--i2-seal)] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-[14.5px] font-semibold tracking-tight truncate">
              {locale === 'en' ? 'Reading Companion' : locale === 'ar' ? 'رفيق القراءة' : '伴读精讲'}
            </h2>
            <p className="text-[11px] opacity-60 truncate mt-0.5">
              {book.title} · {chapterTitle}
              {pageNumber ? ` · P.${pageNumber}` : ''}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Reading Companion"
          className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 i2-pressable"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div ref={answerScrollRef} className="flex-1 overflow-y-auto overscroll-contain px-5 py-4 space-y-4">
        {/* Selected Passage — Archival Hairline Frame (no thick left AI bar) */}
        <div
          dir={selectionIsArabic ? 'rtl' : 'ltr'}
          className="rounded-xl px-4 py-3 text-[13px] leading-relaxed bg-black/[0.028] dark:bg-white/[0.04] border border-current/10"
          style={selectionIsArabic ? { fontFamily: '"Amiri", "Noto Naskh Arabic", serif', fontSize: '15.5px', lineHeight: 1.9 } : undefined}
        >
          <p className="line-clamp-5">{selectedText || book.title}</p>
        </div>

        {/* Contextual Actions — 4 Primary Pillars + Clean Secondary Popover */}
        <div className="space-y-2.5">
          <div className="relative flex items-center gap-1.5">
            {PRIMARY_ACTIONS.map((act) => {
              const active = activeAction === act.id && (Boolean(answer) || Boolean(factCheckResult) || busy);
              return (
                <button
                  key={act.id}
                  type="button"
                  disabled={loading}
                  onClick={() => void runAction(act.id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] border transition-colors whitespace-nowrap shrink-0 cursor-pointer i2-pressable ${
                    active
                      ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB] font-medium'
                      : 'border-current/12 hover:bg-black/[0.04] dark:hover:bg-white/10'
                  }`}
                >
                  {act.id === 'fact_check' && <ShieldCheck className="w-3.5 h-3.5" />}
                  {act[locale]}
                </button>
              );
            })}

            <div className="relative ms-auto">
              <button
                type="button"
                onClick={() => setMoreActionsOpen((v) => !v)}
                aria-expanded={moreActionsOpen}
                aria-label={locale === 'en' ? 'More reading tools' : '更多研读工具'}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  secondaryActions.some((a) => a.id === activeAction) || moreActionsOpen
                    ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB]'
                    : 'border-current/12 hover:bg-black/[0.04] dark:hover:bg-white/10'
                }`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
              {moreActionsOpen && (
                <div className="absolute right-0 top-9 z-30 w-40 rounded-xl border border-current/12 bg-[var(--i2-bg)] p-1 shadow-lg">
                  {secondaryActions.map((act) => (
                    <button
                      key={act.id}
                      type="button"
                      disabled={loading}
                      onClick={() => void runAction(act.id)}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-start text-[12px] transition-colors cursor-pointer ${
                        activeAction === act.id
                          ? 'bg-[#2563EB]/10 text-[#2563EB] font-medium'
                          : 'hover:bg-black/[0.04] dark:hover:bg-white/10'
                      }`}
                    >
                      <span>{act[locale]}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Translation Options (shown cleanly when translating or ready to translate) */}
          {activeAction === 'translate' && (
            <div className="space-y-2 rounded-xl border border-current/10 bg-black/[0.02] dark:bg-white/[0.03] px-3 py-2 text-[11.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 opacity-75">
                  <Languages className="w-3.5 h-3.5" />
                  {locale === 'en' ? 'Translate to' : locale === 'ar' ? 'الترجمة إلى' : '目标语言'}
                </span>
                <SegmentedControl
                  className="text-[11px]"
                  value={targetLang}
                  onChange={(val) => {
                    const next = val as 'zh' | 'en' | 'ar';
                    setTargetLang(next);
                    if (answer && !busy) {
                      window.setTimeout(() => void runAction('translate'), 0);
                    }
                  }}
                  options={[
                    { value: 'zh', label: '简体中文' },
                    { value: 'en', label: 'EN' },
                    { value: 'ar', label: 'العربية' },
                  ]}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="opacity-75">
                  {locale === 'en' ? 'Style' : locale === 'ar' ? 'الأسلوب' : '译文风格'}
                </span>
                <SegmentedControl
                  className="text-[11px]"
                  value={translationStyle}
                  onChange={(val) => {
                    const next = val as LibraryTranslationStyle;
                    setTranslationStyle(next);
                    if (answer && !busy) {
                      window.setTimeout(() => void runAction('translate'), 0);
                    }
                  }}
                  options={[
                    { value: 'idiomatic', label: locale === 'en' ? 'Idiomatic' : '信达雅' },
                    { value: 'literal', label: locale === 'en' ? 'Literal' : '直译对照' },
                    { value: 'academic', label: locale === 'en' ? 'Academic' : '学术严谨' },
                  ]}
                />
              </div>
            </div>
          )}
        </div>

        {/* Starter Questions */}
        {!answer && !factCheckResult && !busy && (
          <div className="divide-y divide-current/8 border-t border-b border-current/10">
            {starterQuestions.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => {
                  setQuestion(q);
                  void runAction('ask', q);
                }}
                className="w-full text-start py-2.5 text-[12.5px] opacity-80 hover:opacity-100 transition-opacity cursor-pointer"
              >
                “{q}”
              </button>
            ))}
          </div>
        )}

        {/* Waiting for first token */}
        {loading && !answer && !factCheckResult && (
          <div className="py-8 flex flex-col items-center justify-center gap-3 opacity-75">
            <PulseDots />
            <span className="text-[12px]">
              {activeAction === 'fact_check'
                ? locale === 'en'
                  ? 'Cross-checking book evidence & web sources…'
                  : '正在交叉核验书内原文与权威来源…'
                : locale === 'en'
                  ? 'Reading passage…'
                  : locale === 'ar'
                    ? 'جارٍ القراءة…'
                    : '正在细读这段文字…'}
            </span>
          </div>
        )}

        {error && (
          <div className="rounded-xl p-3 text-[12.5px] bg-[var(--i2-danger)]/10 text-[var(--i2-danger)] flex items-start gap-2">
            <WifiOff className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Structured Dual-Layer AI Fact-Check Card */}
        {factCheckResult && !busy && (
          <div className="space-y-3">
            <div className="rounded-xl border border-current/12 bg-white/95 dark:bg-[var(--i2-fill-secondary)] p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span
                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11.5px] font-medium ${VERDICT_TONE[factCheckResult.verdict].badge}`}
                >
                  {factCheckResult.verdictLabel}
                </span>
                <span className="inline-flex items-center gap-1.5 text-[11px] tabular-nums opacity-65">
                  <Globe className="w-3 h-3" />
                  {factCheckResult.webGrounded
                    ? locale === 'en'
                      ? factCheckResult.webSources.length > 0
                        ? `Book + ${factCheckResult.webSources.length} Web Sources`
                        : 'Book + Live Web'
                      : factCheckResult.webSources.length > 0
                        ? `书内 + ${factCheckResult.webSources.length} 条联网来源`
                        : '书内 + 联网查证'
                    : locale === 'en'
                      ? 'Book-Only Basis'
                      : '书内溯源'}
                </span>
              </div>

              <p className="text-[13.5px] leading-[1.78] font-medium">{factCheckResult.summary}</p>

              {factCheckResult.bookBasis && (
                <div className="border-t border-current/10 pt-2.5 text-[12.5px] leading-relaxed">
                  <div className="text-[11px] font-medium opacity-60 mb-1">
                    {locale === 'en' ? 'Book Context Basis' : '书内原文依据'}
                  </div>
                  <p className="opacity-90">{factCheckResult.bookBasis}</p>
                </div>
              )}

              {factCheckResult.claims.length > 0 && (
                <div className="border-t border-current/10 pt-2.5 space-y-2">
                  <div className="text-[11px] font-medium opacity-60">
                    {locale === 'en' ? 'Point-by-Point Check' : '逐点核验'}
                  </div>
                  {factCheckResult.claims.map((c, idx) => (
                    <div key={idx} className="rounded-lg border border-current/10 p-2.5 text-[12.5px] space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-medium leading-snug">
                          <span className="me-1.5 font-mono text-[11px] tabular-nums opacity-50">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          {c.claim}
                        </span>
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 text-[10.5px] font-medium ${VERDICT_TONE[c.verdict].badge}`}
                        >
                          {c.verdict === 'verified'
                            ? '已证'
                            : c.verdict === 'partially_verified'
                              ? '部分'
                              : c.verdict === 'disputed'
                                ? '存疑'
                                : c.verdict === 'opinion'
                                  ? '观点'
                                  : '待考'}
                        </span>
                      </div>
                      <p className="text-[12px] opacity-80 leading-relaxed">{c.explanation}</p>
                    </div>
                  ))}
                </div>
              )}

              {factCheckResult.factVsOpinion && (
                <div className="border-t border-current/10 pt-2.5 text-[12px] opacity-80 leading-relaxed">
                  <span className="font-medium opacity-95 me-1">
                    {locale === 'en' ? 'Fact vs. Opinion:' : '事实与观点边界：'}
                  </span>
                  {factCheckResult.factVsOpinion}
                </div>
              )}

              {factCheckResult.webSources.length > 0 && (
                <div className="border-t border-current/10 pt-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-medium opacity-60">
                    <span>{locale === 'en' ? 'Verified External Sources' : '外部权威来源'}</span>
                    <span className="font-mono tabular-nums">{factCheckResult.webSources.length}</span>
                  </div>
                  <div className="space-y-1">
                    {factCheckResult.webSources.map((src) => (
                      <a
                        key={src.url}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-2 rounded-lg border border-current/10 px-2.5 py-1.5 text-[12px] hover:border-[#2563EB]/40 hover:text-[#2563EB] transition-colors"
                      >
                        <span className="truncate">{src.title}</span>
                        <span className="inline-flex items-center gap-1 shrink-0 text-[10.5px] opacity-65 font-mono">
                          {src.domain || 'source'}
                          <ExternalLink className="w-3 h-3" />
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
            {notice && <p className="text-[11px] opacity-55 leading-relaxed">{notice}</p>}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => void handleSaveNote()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                {noteSaved ? <Check className="w-3.5 h-3.5 text-[var(--i2-success)]" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                {noteSaved ? '已存笔记' : '存入笔记'}
              </button>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] border border-current/15 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[var(--i2-success)]" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? '已复制' : '复制查证'}
              </button>
            </div>
          </div>
        )}

        {/* Live Streamed / Completed Answer */}
        {cleanedAnswer && !factCheckResult && (
          <div className="space-y-3">
            <div className="rounded-xl p-4 bg-white/95 dark:bg-[var(--i2-fill-secondary)] border border-current/10 text-[13.5px] leading-[1.82] whitespace-pre-wrap">
              {cleanedAnswer}
              {streaming && (
                <span
                  aria-hidden
                  className="inline-block w-1.5 h-4 ms-1 align-middle bg-[var(--i2-seal)]/75 animate-pulse rounded-xs"
                />
              )}
            </div>

            {notice && <p className="text-[11px] opacity-55 leading-relaxed">{notice}</p>}

            {/* Quick Follow-Up Prompts + Utility Row once complete */}
            {!streaming && (
              <>
                <div className="flex flex-wrap items-center gap-1.5">
                  {followUpQuestions.map((fq) => (
                    <button
                      key={fq}
                      type="button"
                      onClick={() => void runAction('ask', fq, true)}
                      className="px-2.5 py-1 rounded-lg text-[11.5px] border border-current/12 opacity-75 hover:opacity-100 hover:bg-black/[0.04] dark:hover:bg-white/10 transition-colors"
                    >
                      {fq}
                    </button>
                  ))}
                </div>

                {/* Cross-Module Actions */}
                <div className="pt-3 space-y-3 border-t border-current/10">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleSaveNote()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10 i2-pressable"
                    >
                      {noteSaved ? <Check className="w-3.5 h-3.5 text-[var(--i2-success)]" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                      {noteSaved
                        ? locale === 'en'
                          ? 'Saved'
                          : locale === 'ar'
                            ? 'حُفظ'
                            : '已存笔记'
                        : locale === 'en'
                          ? 'Save Note'
                          : locale === 'ar'
                            ? 'حفظ ملاحظة'
                            : '存入笔记'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCopy()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] border border-current/15 hover:bg-black/5 dark:hover:bg-white/10 i2-pressable"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-[var(--i2-success)]" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied
                        ? locale === 'en'
                          ? 'Copied'
                          : locale === 'ar'
                            ? 'تم النسخ'
                            : '已复制'
                        : locale === 'en'
                          ? 'Copy'
                          : locale === 'ar'
                            ? 'نسخ'
                            : '复制'}
                    </button>

                    <button
                      type="button"
                      onClick={handleToggleSpeak}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] border border-current/15 hover:bg-black/5 dark:hover:bg-white/10 i2-pressable"
                    >
                      {speaking ? (
                        <>
                          <WaveBars live bars={3} />
                          <VolumeX className="w-3.5 h-3.5" />
                        </>
                      ) : (
                        <Volume2 className="w-3.5 h-3.5" />
                      )}
                      {speaking
                        ? locale === 'en'
                          ? 'Stop'
                          : locale === 'ar'
                            ? 'إيقاف'
                            : '停止朗读'
                        : locale === 'en'
                          ? 'Listen'
                          : locale === 'ar'
                            ? 'استماع'
                            : '听讲'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void runAction('study_material')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] border border-current/15 hover:bg-black/5 dark:hover:bg-white/10 i2-pressable"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      {locale === 'en' ? 'Study Notes' : locale === 'ar' ? 'مادة دراسية' : '整理讲义'}
                    </button>

                    <div className="inline-flex items-center gap-0.5 rounded-lg border border-current/12 p-0.5 bg-black/[0.025] dark:bg-white/[0.04] ms-auto shrink-0">
                      {(
                        [
                          { id: 'auto' as const, zh: '自动', en: 'Auto', ar: 'تلقائي' },
                          { id: 'female' as const, zh: '女声', en: 'Female', ar: 'أنثى' },
                          { id: 'male' as const, zh: '男声', en: 'Male', ar: 'ذكر' },
                        ]
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleSwitchVoiceGender(opt.id)}
                          className={`px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                            voiceGender === opt.id
                              ? 'bg-[var(--i2-seal)] text-white shadow-xs'
                              : 'opacity-70 hover:opacity-100'
                          }`}
                        >
                          {opt[locale]}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Send Vocabulary directly to ONE Language Center */}
                  <div className="rounded-xl p-3 bg-black/[0.028] dark:bg-white/[0.04] border border-current/8 space-y-2">
                    <div className="flex items-center gap-1.5 text-[11.5px] opacity-75">
                      <GraduationCap className="w-3.5 h-3.5 text-[var(--i2-seal)]" />
                      <span>
                        {locale === 'en'
                          ? 'Save word to Language Center'
                          : locale === 'ar'
                            ? 'إرسال مفردة إلى مركز اللغات'
                            : '收入语言中心生词本'}
                      </span>
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        dir={selectionIsArabic ? 'rtl' : 'ltr'}
                        value={vocabInput}
                        onChange={(e) => {
                          setVocabInput(e.target.value);
                          setVocabSent(false);
                        }}
                        placeholder={locale === 'en' ? 'Word or phrase…' : locale === 'ar' ? 'الكلمة أو العبارة…' : '输入要加入复习的词条…'}
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-[12.5px] bg-white dark:bg-[var(--i2-surface-elevated)] border border-current/12 outline-none"
                      />
                      <button
                        type="button"
                        disabled={sendingVocab || !vocabInput.trim()}
                        onClick={() => void handleSendToLanguageCenter()}
                        className="px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--i2-text)] text-white dark:bg-[var(--i2-brand)] dark:text-[var(--i2-on-brand)] disabled:opacity-40 shrink-0 inline-flex items-center gap-1 i2-pressable"
                      >
                        {sendingVocab ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : vocabSent ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <BookMarked className="w-3.5 h-3.5" />
                        )}
                        {vocabSent
                          ? locale === 'en'
                            ? 'Saved'
                            : locale === 'ar'
                              ? 'أُرسل'
                              : '已收入'
                          : locale === 'en'
                            ? 'Save'
                            : locale === 'ar'
                              ? 'حفظ'
                              : '收入'}
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Custom Question Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) {
            stopGeneration();
            return;
          }
          if (question.trim()) void runAction('ask', question.trim(), history.length > 0);
        }}
        className="p-3.5 border-t border-current/10 flex items-center gap-2 shrink-0"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={
            locale === 'en'
              ? 'Ask about this passage…'
              : locale === 'ar'
                ? 'اسأل عن هذه الفقرة…'
                : '继续追问这段内容…'
          }
          className="flex-1 px-3 py-2 rounded-xl text-[13px] bg-black/[0.04] dark:bg-white/[0.06] outline-none min-h-[40px]"
        />
        {busy ? (
          <button
            type="button"
            onClick={stopGeneration}
            aria-label="Stop generation"
            className="w-10 h-10 rounded-xl flex items-center justify-center bg-[var(--i2-seal)] text-white shrink-0 i2-pressable"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!question.trim()}
            aria-label="Send question"
            className="w-10 h-10 rounded-xl flex items-center justify-center bg-[var(--i2-text)] text-white dark:bg-[var(--i2-brand)] dark:text-[var(--i2-on-brand)] disabled:opacity-35 shrink-0 i2-pressable"
          >
            <Send className="w-4 h-4" />
          </button>
        )}
      </form>
    </aside>
  );
};

// Re-export icon reference used for clean tree-shaking check
export { BookOpen };
