import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Highlighter,
  RefreshCw,
  Volume2,
  X,
} from 'lucide-react';
import { speakExpressively, stopExpressiveSpeech } from '../../../utils/expressiveSpeech.ts';
import type { LibraryLocale } from './libraryTypes.ts';
import { oneToast, Skeleton, WaveBars } from '../../ui/interactions.tsx';

export interface SentenceTranslatePopoverProps {
  text: string;
  bookTitle?: string;
  bookLanguage?: string;
  pageNumber?: number;
  locale: LibraryLocale;
  dark?: boolean;
  onClose: () => void;
  onHighlight?: () => void;
  onDeepExplain: () => void;
}

/**
 * 纸墨风长按 / 框选整句极速流式翻译浮层。
 * 无需切出阅读页或展开侧边栏：走 `/api/library/ai/translate-sentence-stream` 亚秒级流式输出译文，
 * 并提供一键复制、原声朗读、划线收藏与深度精讲入口。
 */
export const SentenceTranslatePopover: React.FC<SentenceTranslatePopoverProps> = ({
  text,
  bookTitle,
  bookLanguage,
  locale,
  dark = false,
  onClose,
  onHighlight,
  onDeepExplain,
}) => {
  const uiRtl = locale === 'ar';
  const sourceIsArabic = useMemo(() => /[\u0600-\u06FF]/.test(text), [text]);

  const [translation, setTranslation] = useState('');
  const [streaming, setStreaming] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const clean = String(text || '').trim().slice(0, 1500);
    if (!clean) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setTranslation('');
    setStreaming(true);
    setError('');
    setCopied(false);

    (async () => {
      try {
        const res = await fetch('/api/library/ai/translate-sentence-stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: controller.signal,
          body: JSON.stringify({
            text: clean,
            bookTitle,
            targetLang: locale === 'en' ? 'en' : locale === 'ar' ? 'ar' : 'zh',
          }),
        });
        if (!res.ok || !res.body) {
          throw new Error('stream_failed');
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let acc = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            const line = frame.trim();
            if (!line.startsWith('data:')) continue;
            try {
              const evt = JSON.parse(line.slice(5).trim());
              if (typeof evt?.delta === 'string' && evt.delta) {
                acc += evt.delta;
                setTranslation(acc);
              }
              if (evt?.done && typeof evt?.text === 'string' && evt.text) {
                acc = evt.text;
                setTranslation(acc);
              }
              if (evt?.error && !acc) {
                setError(String(evt.error));
              }
            } catch {
              // Ignore malformed partial SSE frame
            }
          }
        }
        if (!acc && !controller.signal.aborted) {
          setError(
            locale === 'en'
              ? 'Fast translation is temporarily unavailable.'
              : locale === 'ar'
                ? 'تعذرت الترجمة السريعة حالياً.'
                : '极速译句暂时不可用，请重试。',
          );
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setError(
            locale === 'en'
              ? 'Unable to translate right now. Please retry.'
              : locale === 'ar'
                ? 'تعذر الاتصال بالترجمة، يرجى إعادة المحاولة.'
                : '译句连接中断，请点击重试。',
          );
        }
      } finally {
        if (!controller.signal.aborted) setStreaming(false);
      }
    })();

    return () => {
      controller.abort();
      stopExpressiveSpeech();
    };
  }, [bookTitle, locale, retryTick, text]);

  const handleCopy = async () => {
    const target = translation.trim() || text.trim();
    if (!target) return;
    try {
      await navigator.clipboard.writeText(target);
      setCopied(true);
      oneToast(locale === 'en' ? 'Translation copied' : locale === 'ar' ? 'تم نسخ الترجمة' : '已复制译文');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      oneToast(locale === 'en' ? 'Copy failed' : '复制失败');
    }
  };

  const handleSpeak = () => {
    if (speaking) {
      stopExpressiveSpeech();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    void speakExpressively({
      text: text.slice(0, 600),
      lang: sourceIsArabic ? 'ar' : bookLanguage || 'en',
      module: 'library',
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  const surface = dark
    ? 'bg-[#1D1B18]/96 text-[#EAE6DF] border-white/12'
    : 'bg-[#FBF9F4]/98 text-[#1E1D1B] border-[#1E1D1B]/12';

  return (
    <div
      dir={uiRtl ? 'rtl' : 'ltr'}
      onClick={(e) => e.stopPropagation()}
      className={`fixed bottom-[calc(env(safe-area-inset-bottom)+58px)] sm:bottom-6 left-1/2 -translate-x-1/2 z-[214] w-[calc(100%-24px)] max-w-[520px] max-h-[58dvh] flex flex-col rounded-2xl border shadow-[0_14px_44px_rgba(0,0,0,0.22)] backdrop-blur-md overflow-hidden transition-all duration-150 ${surface}`}
    >
      {/* Header: Source Snippet + Close */}
      <div className="px-4 pt-3 pb-2.5 border-b border-current/10 flex items-start justify-between gap-2.5 shrink-0">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-medium text-[#9B5B2E] mb-1">
            {locale === 'en'
              ? 'Instant Sentence Translation'
              : locale === 'ar'
                ? 'ترجمة فورية للجملة'
                : '整句极速译文'}
          </div>
          <p
            dir={sourceIsArabic ? 'rtl' : 'ltr'}
            className="text-[13px] opacity-72 line-clamp-2 leading-relaxed"
            style={
              sourceIsArabic
                ? { fontFamily: '"Amiri", "Noto Naskh Arabic", serif', fontSize: '15px' }
                : undefined
            }
          >
            {text}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="w-10 h-10 -me-1.5 -mt-1 rounded-xl flex items-center justify-center opacity-65 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body: Live Streamed Translation */}
      <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3 text-[14.5px] leading-[1.78]">
        {streaming && !translation ? (
          <div className="space-y-2 py-1" aria-label="translating">
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : error ? (
          <div className="flex items-center justify-between gap-3 py-1">
            <p className="text-[13px] text-[#A8382B] dark:text-[#E07A6E]">{error}</p>
            <button
              type="button"
              onClick={() => setRetryTick((n) => n + 1)}
              className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg text-[12.5px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {locale === 'en' ? 'Retry' : locale === 'ar' ? 'إعادة' : '重试'}
            </button>
          </div>
        ) : (
          <p className="whitespace-pre-wrap text-pretty font-normal">
            {translation}
            {streaming && (
              <span className="inline-block w-1.5 h-4 ms-1 align-middle bg-[#9B5B2E]/65 animate-pulse rounded-sm" />
            )}
          </p>
        )}
      </div>

      {/* Action Footer: Copy, Speak, Highlight, Deep Explain */}
      <div className="px-3.5 py-2 border-t border-current/10 bg-black/[0.025] dark:bg-white/[0.03] flex items-center gap-1.5 overflow-x-auto shrink-0">
        <button
          type="button"
          onClick={() => void handleCopy()}
          disabled={!translation}
          className="inline-flex items-center gap-1.5 px-2.5 min-h-[40px] rounded-lg text-[12px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-45 shrink-0 cursor-pointer"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
          {copied
            ? locale === 'en' ? 'Copied' : locale === 'ar' ? 'نُسخ' : '已复制'
            : locale === 'en' ? 'Copy' : locale === 'ar' ? 'نسخ' : '复制译文'}
        </button>

        <button
          type="button"
          onClick={handleSpeak}
          className={`inline-flex items-center gap-1.5 px-2.5 min-h-[40px] rounded-lg text-[12px] font-medium border transition-colors shrink-0 cursor-pointer ${
            speaking
              ? 'bg-[#9B5B2E] text-white border-[#9B5B2E]'
              : 'border-current/15 hover:bg-black/5 dark:hover:bg-white/10'
          }`}
        >
          {speaking ? <WaveBars live bars={3} /> : <Volume2 className="w-3.5 h-3.5" />}
          {locale === 'en' ? 'Read Aloud' : locale === 'ar' ? 'قراءة' : '朗读原文'}
        </button>

        {onHighlight && (
          <button
            type="button"
            onClick={onHighlight}
            className="inline-flex items-center gap-1.5 px-2.5 min-h-[40px] rounded-lg text-[12px] font-medium border border-current/15 hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <Highlighter className="w-3.5 h-3.5 text-[#9B5B2E]" />
            {locale === 'en' ? 'Highlight' : locale === 'ar' ? 'تظليل' : '划线'}
          </button>
        )}

        <button
          type="button"
          onClick={onDeepExplain}
          className="ms-auto inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg text-[12px] font-medium bg-[#9B5B2E] text-white hover:bg-[#864D26] shrink-0 cursor-pointer"
        >
          <BookOpen className="w-3.5 h-3.5" />
          {locale === 'en' ? 'Deep Dive' : locale === 'ar' ? 'شرح مفصل' : '深度精讲'}
        </button>
      </div>
    </div>
  );
};
