import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  Camera,
  Check,
  Copy,
  ImagePlus,
  Loader2,
  Search,
  Volume2,
  X,
} from 'lucide-react';
import type { Book } from '../../../types/index.ts';
import type { LibraryLocale } from './libraryTypes.ts';
import { runClientOcrFallback } from '../../../utils/clientOcrFallback.ts';
import { tokenizeRecognizedPageText } from '../../../utils/localLiteracyLookup.ts';
import { speakExpressively, stopExpressiveSpeech } from '../../../utils/expressiveSpeech.ts';
import { cleanTappedWord, extractContextSentence } from './wordTapUtils.ts';
import { InstantWordCard } from './InstantWordCard.tsx';
import { oneToast } from '../../ui/interactions.tsx';

export interface PageRecognitionModalProps {
  open: boolean;
  locale: LibraryLocale;
  onClose: () => void;
  onSearchBookTitle: (query: string) => void;
}

interface RecognizedResult {
  plainText: string;
  lines: string[];
  language: string;
  inferredTitle: string;
  inferredAuthor: string;
}

const SCAN_NOTES_KEY = 'one_library_page_scan_notes_v1';

async function compressImageFileToJpeg(file: File | Blob, maxEdge = 1400): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Image load failed'));
      image.src = objectUrl;
    });
    const w = Math.max(1, img.naturalWidth || img.width);
    const h = Math.max(1, img.naturalHeight || img.height);
    const longest = Math.max(w, h);
    const ratio = longest > maxEdge ? maxEdge / longest : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * ratio));
    canvas.height = Math.max(1, Math.round(h * ratio));
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
    canvas.width = 0;
    canvas.height = 0;
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const PageRecognitionModal: React.FC<PageRecognitionModalProps> = ({
  open,
  locale,
  onClose,
  onSearchBookTitle,
}) => {
  const uiRtl = locale === 'ar';
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const [languageHint, setLanguageHint] = useState<'auto' | 'zh' | 'ar' | 'en'>('auto');
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [recognizing, setRecognizing] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<RecognizedResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [savedNote, setSavedNote] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [tappedWord, setTappedWord] = useState<{ word: string; contextSentence: string } | null>(null);

  const syntheticBook = useMemo<Book>(() => {
    const lang = result?.language === 'ar' || result?.language === 'zh' || result?.language === 'en' ? result.language : 'zh';
    return {
      id: 'page_scan_session',
      title: result?.inferredTitle || (locale === 'en' ? 'Scanned Book Page' : locale === 'ar' ? 'صفحة ممسوحة ضوئياً' : '拍照识页'),
      author: result?.inferredAuthor || '',
      category: 'literature',
      language: lang,
      source: 'Open Access',
      description: '',
      readProgress: 0,
      chapters: [],
    };
  }, [locale, result?.inferredAuthor, result?.inferredTitle, result?.language]);

  const processImageBlob = useCallback(
    async (file: File | Blob) => {
      setError('');
      setResult(null);
      setCopied(false);
      setSavedNote(false);
      setTappedWord(null);
      setRecognizing(true);

      let dataUrl = '';
      try {
        dataUrl = await compressImageFileToJpeg(file);
        setPreviewUrl(dataUrl);

        const res = await fetch('/api/library/ai/recognize-page', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            imageBase64: dataUrl,
            languageHint,
          }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success && typeof data.plainText === 'string' && data.plainText.trim()) {
          setResult({
            plainText: data.plainText.trim(),
            lines: Array.isArray(data.lines) ? data.lines : [],
            language: data.language || 'auto',
            inferredTitle: data.inferredTitle || '',
            inferredAuthor: data.inferredAuthor || '',
          });
          return;
        }

        // Seamless local Tesseract fallback if server AI/OCR returned unavailable
        const localOcr = await runClientOcrFallback(dataUrl, languageHint === 'auto' ? undefined : languageHint);
        if (localOcr.text && localOcr.text.trim().length >= 2) {
          const clean = localOcr.text.trim();
          const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
          setResult({
            plainText: clean,
            lines,
            language: /[\u0600-\u06FF]/.test(clean) ? 'ar' : /[\u4E00-\u9FFF]/.test(clean) ? 'zh' : 'en',
            inferredTitle: lines[0]?.slice(0, 72) || '',
            inferredAuthor: '',
          });
          return;
        }

        setError(data?.error || (locale === 'en' ? 'Could not read text from this image.' : locale === 'ar' ? 'تعذر قراءة النص من الصورة.' : '未能识别出清晰文字，请保持光线充足后再试。'));
      } catch (err) {
        if (dataUrl) {
          try {
            const localOcr = await runClientOcrFallback(dataUrl, languageHint === 'auto' ? undefined : languageHint);
            if (localOcr.text && localOcr.text.trim().length >= 2) {
              const clean = localOcr.text.trim();
              const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
              setResult({
                plainText: clean,
                lines,
                language: /[\u0600-\u06FF]/.test(clean) ? 'ar' : /[\u4E00-\u9FFF]/.test(clean) ? 'zh' : 'en',
                inferredTitle: lines[0]?.slice(0, 72) || '',
                inferredAuthor: '',
              });
              return;
            }
          } catch {
            // fall through
          }
        }
        setError(err instanceof Error ? err.message : '识别失败，请重拍或换一张清晰图片。');
      } finally {
        setRecognizing(false);
      }
    },
    [languageHint, locale],
  );

  // Allow Ctrl+V / Cmd+V pasting a screenshot directly while open
  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = Array.from(e.clipboardData?.items || []);
      const imgItem = items.find((it) => it.type.startsWith('image/'));
      const blob = imgItem?.getAsFile();
      if (blob) {
        e.preventDefault();
        void processImageBlob(blob);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('paste', onPaste);
      stopExpressiveSpeech();
    };
  }, [open, processImageBlob]);

  const tokens = useMemo(
    () => (result?.plainText ? tokenizeRecognizedPageText(result.plainText) : []),
    [result?.plainText],
  );

  if (!open) return null;

  const isArabicResult = result ? (result.language === 'ar' || /[\u0600-\u06FF]/.test(result.plainText)) : false;

  const handleCopy = () => {
    if (!result?.plainText) return;
    navigator.clipboard?.writeText(result.plainText).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleSaveNote = () => {
    if (!result?.plainText) return;
    try {
      const existing = JSON.parse(window.localStorage.getItem(SCAN_NOTES_KEY) || '[]');
      const list = Array.isArray(existing) ? existing : [];
      list.unshift({
        id: `scan_${Date.now().toString(36)}`,
        title: result.inferredTitle || '拍照书摘',
        author: result.inferredAuthor || '',
        text: result.plainText.slice(0, 2000),
        createdAt: new Date().toISOString(),
      });
      window.localStorage.setItem(SCAN_NOTES_KEY, JSON.stringify(list.slice(0, 50)));
      setSavedNote(true);
      oneToast(locale === 'en' ? 'Saved to scan notes' : locale === 'ar' ? 'تم الحفظ في الملاحظات' : '已存入书摘笔记');
    } catch {
      // ignore storage failure
    }
  };

  const handleSpeak = () => {
    if (!result?.plainText) return;
    if (speaking) {
      stopExpressiveSpeech();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    void speakExpressively({
      text: result.plainText.slice(0, 1200),
      lang: isArabicResult ? 'ar' : result.language === 'en' ? 'en' : 'zh',
      module: 'library',
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  const searchCandidate = (result?.inferredTitle || result?.lines[0] || '').trim().slice(0, 80);

  return (
    <div
      dir={uiRtl ? 'rtl' : 'ltr'}
      onClick={onClose}
      className="fixed inset-0 z-[190] bg-black/50 flex items-end sm:items-center justify-center sm:p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-3xl max-h-[90dvh] rounded-t-2xl sm:rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] text-[var(--i2-text)] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--i2-border)] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold tracking-tight">
              {locale === 'en' ? 'Camera Page Scan & Word Lookup' : locale === 'ar' ? 'مسح الصفحة وقراءة الكلمات' : '拍照识页 · 点字读词 · 找同款全书'}
            </h2>
            <p className="text-[12.5px] text-[var(--i2-text-secondary)] mt-0.5">
              {locale === 'en'
                ? 'Snap a physical page or upload a screenshot — tap any recognized character or word to study.'
                : locale === 'ar'
                  ? 'صوّر صفحة كتاب أو ارفع لقطة شاشة واضغط على أي كلمة للشرح الفوري.'
                  : '拍摄纸质书页、古籍或上传截图（支持 Ctrl+V 粘贴），识别文字后点任意汉字/阿语词立即读音释义。'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-10 h-10 rounded-lg flex items-center justify-center text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Hidden file inputs */}
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void processImageBlob(f);
            e.target.value = '';
          }}
        />
        <input
          ref={uploadInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void processImageBlob(f);
            e.target.value = '';
          }}
        />

        {/* Controls Bar */}
        <div className="px-5 py-3 border-b border-[var(--i2-border)] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={recognizing}
              onClick={() => cameraInputRef.current?.click()}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--i2-seal)] text-white text-[13px] font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50 active:scale-[0.97] transition-transform"
            >
              <Camera className="w-4 h-4" />
              <span>{locale === 'en' ? 'Take Photo' : locale === 'ar' ? 'التقاط صورة' : '拍照识页'}</span>
            </button>
            <button
              type="button"
              disabled={recognizing}
              onClick={() => uploadInputRef.current?.click()}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-[var(--i2-border-strong)] text-[13px] font-medium hover:bg-[var(--i2-fill-secondary)] inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <ImagePlus className="w-4 h-4" />
              <span>{locale === 'en' ? 'Upload / Screenshot' : locale === 'ar' ? 'رفع صورة' : '相册 / 截图上传'}</span>
            </button>
          </div>

          <label className="flex items-center gap-2 text-[12.5px] text-[var(--i2-text-secondary)]">
            <span>{locale === 'en' ? 'Language' : locale === 'ar' ? 'اللغة' : '识别语种'}</span>
            <select
              value={languageHint}
              onChange={(e) => setLanguageHint(e.target.value as any)}
              className="min-h-[38px] rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 py-1 text-[12.5px] text-[var(--i2-text)] outline-none"
            >
              <option value="auto">{locale === 'en' ? 'Auto' : locale === 'ar' ? 'تلقائي' : '自动识别'}</option>
              <option value="zh">中文（简体 / 繁体 / 竖排）</option>
              <option value="ar">العربية（阿拉伯语）</option>
              <option value="en">English / Latin</option>
            </select>
          </label>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-5 grid grid-cols-1 md:grid-cols-12 gap-5">
          {/* Preview pane */}
          <div className="md:col-span-5 space-y-3">
            {previewUrl ? (
              <img
                src={previewUrl}
                alt="Scanned page preview"
                className="w-full max-h-[340px] object-contain rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg-secondary)]"
              />
            ) : (
              <div className="h-52 rounded-xl border border-dashed border-[var(--i2-border-strong)] bg-[var(--i2-bg)] flex flex-col items-center justify-center text-center px-4 gap-2 text-[var(--i2-text-tertiary)]">
                <Camera className="w-7 h-7 opacity-60" />
                <p className="text-[12.5px]">
                  {locale === 'en'
                    ? 'Take a photo of any book page or paste a screenshot.'
                    : locale === 'ar'
                      ? 'صوّر صفحة كتاب أو الصق لقطة شاشة هنا.'
                      : '点击上方「拍照识页」或「相册上传」，也可直接按 Ctrl+V 粘贴截图'}
                </p>
              </div>
            )}

            {result && (result.inferredTitle || result.inferredAuthor) && (
              <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] p-3 space-y-2">
                <p className="text-[11.5px] text-[var(--i2-text-tertiary)]">
                  {locale === 'en' ? 'Detected Book Info' : locale === 'ar' ? 'معلومات الكتاب المكتشفة' : '识别到的书目线索'}
                </p>
                {result.inferredTitle && (
                  <p className="text-[13.5px] font-semibold leading-snug">{result.inferredTitle}</p>
                )}
                {result.inferredAuthor && (
                  <p className="text-[12px] text-[var(--i2-text-secondary)]">{result.inferredAuthor}</p>
                )}
                {searchCandidate && (
                  <button
                    type="button"
                    onClick={() => {
                      onSearchBookTitle(searchCandidate);
                      onClose();
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#1E1D1B] text-white dark:bg-[#F2ECE0] dark:text-[#181715] text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>{locale === 'en' ? 'Search Global Library for This Book' : locale === 'ar' ? 'ابحث عن هذا الكتاب عالمياً' : '搜全网这本书（匹配可直读版）'}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Interactive Word-Tappable Output */}
          <div className="md:col-span-7 flex flex-col min-h-[240px]">
            {recognizing ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 py-10 text-[var(--i2-text-secondary)]">
                <Loader2 className="w-6 h-6 animate-spin text-[var(--i2-seal)]" />
                <p className="text-[13px]">
                  {locale === 'en' ? 'Recognizing page text…' : locale === 'ar' ? 'جارٍ التعرف على نص الصفحة…' : '正在高精度识别书中文字…'}
                </p>
              </div>
            ) : error ? (
              <div className="flex-1 flex items-center justify-center text-center text-[13px] text-[var(--i2-seal)] px-4">
                {error}
              </div>
            ) : result ? (
              <div className="flex-1 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--i2-text-tertiary)]">
                  <span>
                    {locale === 'en'
                      ? 'Tap any word or character below for Pinyin / Tashkeel / Definition'
                      : locale === 'ar'
                        ? 'اضغط على أي كلمة أدناه للتشكيل والترجمة'
                        : '点击下方任意字词，立即显示拼音 / 标音 / 部首与释义'}
                  </span>
                  <span className="tabular-nums">{result.plainText.length} 字</span>
                </div>

                <div
                  dir={isArabicResult ? 'rtl' : 'ltr'}
                  className="flex-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] p-4 text-[16.5px] leading-[1.95] whitespace-pre-wrap select-text overflow-y-auto max-h-[340px]"
                  style={
                    isArabicResult
                      ? { fontFamily: '"Amiri", "Noto Naskh Arabic", serif', fontSize: '20px', lineHeight: 2.15, letterSpacing: 0 }
                      : { fontFamily: '"Noto Serif SC", "Songti SC", Georgia, serif' }
                  }
                >
                  {tokens.map((tok, idx) => {
                    if (!tok.isWord) return <React.Fragment key={idx}>{tok.text}</React.Fragment>;
                    const cleaned = cleanTappedWord(tok.text);
                    const active = Boolean(tappedWord && cleaned && tappedWord.word === cleaned);
                    return (
                      <span
                        key={idx}
                        role="button"
                        tabIndex={-1}
                        onClick={() => {
                          if (!cleaned) return;
                          setTappedWord({
                            word: cleaned,
                            contextSentence: extractContextSentence(result.plainText, cleaned),
                          });
                        }}
                        className={`cursor-pointer rounded px-[1px] transition-colors hover:bg-[#D9A76A]/30 ${
                          active ? 'bg-[#D9A76A]/45 text-[var(--i2-seal)]' : ''
                        }`}
                      >
                        {tok.text}
                      </span>
                    );
                  })}
                </div>

                {/* Output Action Row */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleSpeak}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[var(--i2-border)] hover:bg-[var(--i2-fill-secondary)] text-[12.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>{speaking ? (locale === 'en' ? 'Stop' : '停止朗读') : (locale === 'en' ? 'Read Aloud' : '朗读')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[var(--i2-border)] hover:bg-[var(--i2-fill-secondary)] text-[12.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-[var(--i2-success)]" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? (locale === 'en' ? 'Copied' : '已复制') : (locale === 'en' ? 'Copy Text' : '复制全文')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveNote}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[var(--i2-border)] hover:bg-[var(--i2-fill-secondary)] text-[12.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    {savedNote ? <Check className="w-3.5 h-3.5 text-[var(--i2-success)]" /> : <BookMarked className="w-3.5 h-3.5" />}
                    <span>{savedNote ? (locale === 'en' ? 'Saved' : '已存书摘') : (locale === 'en' ? 'Save Excerpt' : '存为书摘')}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center text-center text-[13px] text-[var(--i2-text-tertiary)] px-4">
                {locale === 'en'
                  ? 'Recognized text will appear here with instant tap-to-read lookup.'
                  : locale === 'ar'
                    ? 'سيظهر النص المستخرج هنا مع إمكانية النقر على أي كلمة لشرحها.'
                    : '识别后的清晰正文会显示在这里，支持点字查拼音 / 标音 / 部首与释义。'}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Tap-any-word Literacy Card over scanned page */}
      {tappedWord && (
        <InstantWordCard
          book={syntheticBook}
          word={tappedWord.word}
          contextSentence={tappedWord.contextSentence}
          locale={locale}
          onClose={() => setTappedWord(null)}
          onDeepDive={(_action, w, ctx) => {
            setTappedWord(null);
            if (ctx || w) onSearchBookTitle(w);
          }}
        />
      )}
    </div>
  );
};
