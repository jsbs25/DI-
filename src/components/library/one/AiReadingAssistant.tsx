import React, { useEffect, useMemo, useState } from 'react';
import {
  Sparkles,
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
  BookOpen,
} from 'lucide-react';
import type { Book } from '../../../types/index.ts';
import type { ReadingAiAction } from '../../../../server/libraryReadingAi.ts';
import type { LibraryLocale } from './libraryTypes.ts';
import { cleanAiText } from '../../../utils/cleanAiText.ts';

export interface AiReadingAssistantProps {
  open: boolean;
  book: Book;
  chapterId: string;
  chapterTitle: string;
  pageNumber?: number;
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

const BASE_ACTIONS: ActionChip[] = [
  { id: 'explain', zh: '解释这段话', en: 'Explain', ar: 'اشرح النص' },
  { id: 'translate', zh: '翻译', en: 'Translate', ar: 'ترجم' },
  { id: 'vocabulary', zh: '生词解析', en: 'Vocabulary', ar: 'شرح المفردات' },
  { id: 'grammar', zh: '语法分析', en: 'Grammar', ar: 'التحليل النحوي' },
  { id: 'background', zh: '思想与背景', en: 'Context & History', ar: 'السياق والخلفية' },
  { id: 'summarize', zh: '章节摘要', en: 'Summarize', ar: 'تلخيص' },
  { id: 'study_material', zh: '转为学习材料', en: 'Study Material', ar: 'مادة دراسية' },
];

export const AiReadingAssistant: React.FC<AiReadingAssistantProps> = ({
  open,
  book,
  chapterId,
  chapterTitle,
  pageNumber,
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
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [noteSaved, setNoteSaved] = useState(false);
  const [vocabSent, setVocabSent] = useState(false);
  const [sendingVocab, setSendingVocab] = useState(false);
  const [vocabInput, setVocabInput] = useState('');
  const lastAutoSeqRef = React.useRef<number>(0);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNoteSaved(false);
    setVocabSent(false);
    // Suggest the first short word/phrase for instant Language Center saving
    const candidate = (selectedText || '').trim().split(/[\s،,.;:!?。！？]+/).find((w) => w.length >= 2) || '';
    setVocabInput(candidate.slice(0, 60));
  }, [open, selectedText]);

  const actions = useMemo(() => {
    if (!selectionIsArabic) return BASE_ACTIONS;
    return BASE_ACTIONS.map((a) =>
      a.id === 'grammar'
        ? { id: 'arabic_grammar' as ReadingAiAction, zh: '阿语语法与词根', en: 'Arabic Grammar (I‘rāb)', ar: 'الإعراب والصرف والجذر' }
        : a
    );
  }, [selectionIsArabic]);

  const starterQuestions = useMemo(() => {
    if (selectionIsArabic) {
      return locale === 'ar'
        ? ['لماذا قال المؤلف هذا؟', 'اشرح هذه العبارة بعربية مبسطة', 'ما سياقها التاريخي؟']
        : locale === 'en'
          ? ['Why did the author say this?', 'Explain in simpler Arabic', 'What is the historical context?']
          : ['为什么作者这样说？', '帮我用简单的阿拉伯语解释', '这句话在历史文化背景中是什么意思？'];
    }
    return locale === 'ar'
      ? ['لماذا قال المؤلف هذا؟', 'ما الفكرة الجوهرية هنا؟']
      : locale === 'en'
        ? ['Why did the author say this?', 'What is the deeper argument here?']
        : ['为什么作者这样说？', '这段话背后的核心思想是什么？'];
  }, [locale, selectionIsArabic]);

  const runAction = async (action: ReadingAiAction, customQuestion?: string) => {
    const passage = (selectedText || '').trim();
    const hasScanImage = Boolean(pageImageBase64 && pageImageBase64.length > 200);
    if (!passage && !hasScanImage) {
      setError(
        locale === 'en'
          ? 'Select a word or passage in the book first.'
          : locale === 'ar'
            ? 'يرجى تحديد كلمة أو فقرة من الكتاب أولاً.'
            : '请先在正文中点击任意单词或选中一段文字。'
      );
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError(
        locale === 'en'
          ? 'You are currently offline. Reading continues normally; AI explanations will resume when back online.'
          : locale === 'ar'
            ? 'أنت غير متصل حالياً. يمكنك متابعة القراءة بشكل طبيعي، وسيعود المساعد عند عودة الاتصال.'
            : '当前处于离线状态。你可以继续安静阅读，联网后即可随时使用 ONE AI 阅读助手。'
      );
      return;
    }

    setActiveAction(action);
    setLoading(true);
    setError(null);
    setNoteSaved(false);

    try {
      // If this is a scanned image page without extracted text, call Vision explain-page directly
      if (hasScanImage && (!passage || passage === book.title)) {
        const visionRes = await fetch('/api/library/ai/explain-page', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            title: book.title,
            pageNumber,
            pageImageBase64,
            question:
              customQuestion ||
              (action === 'translate'
                ? '请逐段翻译这一页的主要内容，保留原文重点词句。'
                : action === 'vocabulary' || action === 'arabic_grammar'
                  ? '请挑出本页最核心的生词与表达，逐个给出读音、词根、中文翻译与例句。'
                  : '请精讲这一页在讲什么，给出流畅翻译、段落脉络与重点词解析。'),
            lang: locale,
          }),
        });
        const vData = await visionRes.json().catch(() => null);
        if (!visionRes.ok || !vData?.success) {
          setError(
            vData?.error ||
              (locale === 'en'
                ? 'Unable to analyze this scanned page right now.'
                : locale === 'ar'
                  ? 'تعذر تحليل هذه الصفحة المصوّرة حالياً.'
                  : '当前扫描页 AI 精讲暂时不可用，请确认已登录或稍后重试。')
          );
          return;
        }
        setAnswer(String(vData.explanation || vData.answer || '').trim());
        setNotice(
          locale === 'en'
            ? 'Generated directly from the current scanned page image.'
            : locale === 'ar'
              ? 'تم التوليد مباشرة من صورة الصفحة الحالية.'
              : '基于当前扫描页画面直接识读并精讲。'
        );
        return;
      }

      const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/ai-reading`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          chapterId: chapterId || 'ch_1',
          selectedText: passage.slice(0, 3800),
          contextText: contextPassage ? contextPassage.slice(0, 2200) : undefined,
          replyLanguage: locale,
          action,
          targetLanguage: action === 'translate' ? targetLang : locale,
          question: customQuestion || (action === 'ask' ? question.trim() : undefined),
          pageNumber,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setAnswer(String(data.message?.content || '').trim());
        setNotice(typeof data.notice === 'string' ? data.notice : null);
        return;
      }

      // Fallback for offline/local-only imported books not yet in server catalog (HTTP 404)
      if (res.status === 404) {
        const actionQuestion =
          customQuestion ||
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
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            title: book.title,
            pageNumber,
            passage: contextPassage || passage,
            question: actionQuestion,
            lang: locale,
          }),
        });
        const fbData = await fbRes.json().catch(() => null);
        if (fbRes.ok && fbData?.success) {
          setAnswer(String(fbData.explanation || fbData.answer || '').trim());
          setNotice(null);
          return;
        }
      }

      setError(
        data?.error ||
          (locale === 'en'
            ? 'AI assistant is temporarily unavailable.'
            : locale === 'ar'
              ? 'المساعد غير متاح مؤقتاً.'
              : 'AI 阅读助手暂时不可用，请稍后再试。')
      );
    } catch {
      setError(
        locale === 'en'
          ? 'Unable to reach ONE AI right now.'
          : locale === 'ar'
            ? 'تعذر الاتصال بمساعد ONE حالياً.'
            : '当前无法连接到 ONE AI 服务。'
      );
    } finally {
      setLoading(false);
    }
  };

  // Auto-run immediately when triggered from Tap-Any-Word ("精讲 / 翻译 / 词根语法") or scanned-page explain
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
          ? `[Study Material · ${chapterTitle}]`
          : `[ONE AI · ${chapterTitle}]`,
      aiExplanation: answer.trim(),
    });
    setNoteSaved(true);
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
        definition: answer ? answer.slice(0, 360) : `From ${book.title} (${chapterTitle})`,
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
      } else {
        setError(data?.error || (locale === 'en' ? 'Please sign in to save vocabulary to Language Center.' : locale === 'ar' ? 'يرجى تسجيل الدخول لحفظ المفردات في مركز اللغات.' : '请先登录后再将生词同步到 Language Center。'));
      }
    } catch {
      setError(locale === 'en' ? 'Network error while saving vocabulary.' : locale === 'ar' ? 'تعذر حفظ المفردات حالياً.' : '同步生词到 Language Center 失败。');
    } finally {
      setSendingVocab(false);
    }
  };

  if (!open) return null;

  // 面板底必须不透明（2026-12-01 用户截图）：--i2-surface-elevated 是半透明玻璃，
  // 压在书页上会透字叠字看不清；改用实底 --i2-bg（与全站底色/阅读器纸色同系）。
  const surface = dark
    ? 'bg-[var(--i2-bg)] text-[var(--i2-border)] border-[var(--i2-border)]'
    : 'bg-[var(--i2-bg)] text-[var(--i2-text)] border-[var(--i2-border)]';

  return (
    <aside
      dir={uiRtl ? 'rtl' : 'ltr'}
      className={`fixed inset-y-0 ${uiRtl ? 'left-0 border-r' : 'right-0 border-l'} z-[225] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] w-full sm:w-[400px] flex flex-col shadow-2xl ${surface}`}
    >
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-current/10 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-[var(--i2-seal)] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold truncate">ONE AI Reading Assistant</h2>
            <p className="text-[11px] opacity-60 truncate">
              {book.title} · {chapterTitle}
              {pageNumber ? ` · P.${pageNumber}` : ''}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close AI Assistant"
          className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-4">
        {/* Selected Passage Quote */}
        <div
          dir={selectionIsArabic ? 'rtl' : 'ltr'}
          className="rounded-xl px-3.5 py-3 text-[13px] leading-relaxed bg-black/[0.035] dark:bg-white/[0.05] border-s-2 border-[var(--i2-seal)]"
          style={selectionIsArabic ? { fontFamily: '"Amiri", "Noto Naskh Arabic", serif', fontSize: '15.5px', lineHeight: 1.9 } : undefined}
        >
          <p className="line-clamp-5">{selectedText || book.title}</p>
        </div>

        {/* Contextual Actions */}
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {actions.map((act) => {
              const active = activeAction === act.id && Boolean(answer);
              return (
                <button
                  key={act.id}
                  type="button"
                  disabled={loading}
                  onClick={() => void runAction(act.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[12px] border transition-colors ${
                    active
                      ? 'border-[var(--i2-seal)] bg-[var(--i2-seal)]/12 text-[var(--i2-seal)] dark:text-[var(--i2-seal)]'
                      : 'border-current/12 hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  {act[locale]}
                </button>
              );
            })}
          </div>

          {/* Translation Target Selector */}
          <div className="flex items-center justify-between text-[11.5px] opacity-75 pt-0.5">
            <span className="inline-flex items-center gap-1">
              <Languages className="w-3.5 h-3.5" />
              {locale === 'en' ? 'Translate into:' : locale === 'ar' ? 'الترجمة إلى:' : '翻译目标语言：'}
            </span>
            <div className="flex items-center gap-1">
              {(['zh', 'en', 'ar'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setTargetLang(code)}
                  className={`px-2 py-0.5 rounded text-[11px] ${
                    targetLang === code ? 'bg-[var(--i2-text)] text-white dark:bg-[var(--i2-brand)] dark:text-[var(--i2-on-brand)]' : 'opacity-65 hover:opacity-100'
                  }`}
                >
                  {code === 'zh' ? '中文' : code === 'en' ? 'EN' : 'العربية'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Starter questions */}
        {!answer && !loading && (
          <div className="space-y-1.5">
            {starterQuestions.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => {
                  setQuestion(q);
                  void runAction('ask', q);
                }}
                className="w-full text-start px-3 py-2 rounded-lg text-[12.5px] bg-black/[0.025] dark:bg-white/[0.04] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
              >
                “{q}”
              </button>
            ))}
          </div>
        )}

        {/* Loading / Error / Answer */}
        {loading && (
          <div className="py-8 flex flex-col items-center justify-center gap-2 opacity-70">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--i2-seal)]" />
            <span className="text-[12.5px]">
              {locale === 'en' ? 'Reading passage carefully…' : locale === 'ar' ? 'جارٍ تحليل النص…' : '正在细读这段文字…'}
            </span>
          </div>
        )}

        {error && (
          <div className="rounded-xl p-3 text-[12.5px] bg-[var(--i2-danger)]/10 text-[var(--i2-danger)] flex items-start gap-2">
            <WifiOff className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {answer && !loading && (
          <div className="space-y-3">
            <div className="rounded-xl p-4 bg-white dark:bg-[var(--i2-fill-secondary)] border border-current/10 text-[13.5px] leading-[1.78] whitespace-pre-wrap">
              {cleanAiText(answer)}
            </div>
            {notice && <p className="text-[11px] opacity-55 leading-relaxed">{notice}</p>}

            {/* Cross-Module Actions: Save as Note + Send Vocabulary to Language Center */}
            <div className="pt-2 space-y-2.5 border-t border-current/10">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleSaveNote()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10"
                >
                  {noteSaved ? <Check className="w-3.5 h-3.5 text-[var(--i2-success)]" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                  {noteSaved
                    ? locale === 'en'
                      ? 'Saved to Notes'
                      : locale === 'ar'
                        ? 'حُفظ في الملاحظات'
                        : '已保存为阅读笔记'
                    : locale === 'en'
                      ? 'Save as Note'
                      : locale === 'ar'
                        ? 'حفظ كملاحظة'
                        : '保存为阅读笔记'}
                </button>
                <button
                  type="button"
                  onClick={() => void runAction('study_material')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] border border-current/15 hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <FileText className="w-3.5 h-3.5" />
                  {locale === 'en' ? 'Study Material' : locale === 'ar' ? 'تحويل لمادة دراسية' : '生成学习材料'}
                </button>
              </div>

              {/* Send Vocabulary directly to ONE Language Center */}
              <div className="rounded-xl p-2.5 bg-black/[0.03] dark:bg-white/[0.04] space-y-2">
                <div className="flex items-center gap-1.5 text-[11.5px] opacity-75">
                  <GraduationCap className="w-3.5 h-3.5 text-[var(--i2-seal)]" />
                  <span>
                    {locale === 'en'
                      ? 'Send word to Language Center'
                      : locale === 'ar'
                        ? 'إرسال مفردة إلى مركز اللغات'
                        : '将生词发送到 Language Center'}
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
                    placeholder={locale === 'en' ? 'Word or phrase…' : locale === 'ar' ? 'الكلمة أو العبارة…' : '输入要加入复习的生词…'}
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-[12.5px] bg-white dark:bg-[var(--i2-surface-elevated)] border border-current/12 outline-none"
                  />
                  <button
                    type="button"
                    disabled={sendingVocab || !vocabInput.trim()}
                    onClick={() => void handleSendToLanguageCenter()}
                    className="px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--i2-text)] text-white dark:bg-[var(--i2-brand)] dark:text-[var(--i2-on-brand)] disabled:opacity-40 shrink-0 inline-flex items-center gap-1"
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
                        ? 'Sent'
                        : locale === 'ar'
                          ? 'أُرسل'
                          : '已同步'
                      : locale === 'en'
                        ? 'Send'
                        : locale === 'ar'
                          ? 'إرسال'
                          : '发送'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Custom Question Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (question.trim()) void runAction('ask', question.trim());
        }}
        className="p-3 border-t border-current/10 flex items-center gap-2 shrink-0"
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
                : '针对这段内容提问…'
          }
          className="flex-1 px-3 py-2 rounded-xl text-[13px] bg-black/[0.04] dark:bg-white/[0.06] outline-none min-h-[40px]"
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          aria-label="Send question"
          className="w-10 h-10 rounded-xl flex items-center justify-center bg-[var(--i2-text)] text-white dark:bg-[var(--i2-brand)] dark:text-[var(--i2-on-brand)] disabled:opacity-35 shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </aside>
  );
};

// Re-export icon reference used for clean tree-shaking check
export { BookOpen };
