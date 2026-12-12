import React, { useEffect, useState } from 'react';
import { StarRating, LikeButton } from '../../ui/interactions.tsx';
import {
  BookOpen,
  Heart,
  Share2,
  Check,
  Download,
  WifiOff,
  FolderPlus,
  X,
  ListTree,
  Loader2,
  ChevronRight,
  ChevronLeft,
} from 'lucide-react';
import type { Book, BookChapterOutline, BookShelfItem } from '../../../types/index.ts';
import {
  formatBookFormat,
  formatCategoryLabel,
  formatLanguageLabel,
  formatRelativeDate,
  isBookRtl,
  LIBRARY_COPY,
  type CustomCollection,
  type LibraryLocale,
} from './libraryTypes.ts';
import { BookCover } from './BookCover.tsx';
import { languageIntelApi, type LibraryPracticePack } from '../../learning/intel/api.ts';

export interface BookInspectorProps {
  book: Book | null;
  shelfItem?: BookShelfItem;
  progress: number;
  isFavorite: boolean;
  bookCollections: string[];
  allCollections: CustomCollection[];
  isOfflineCached: boolean;
  isCachingOffline?: boolean;
  locale: LibraryLocale;
  mode: 'pane' | 'sheet';
  onClose?: () => void;
  onStartReading: (book: Book, chapterId?: string, segmentIndex?: number) => void;
  onToggleFavorite: (book: Book) => void;
  onToggleCollection: (book: Book, collectionId: string) => void;
  onToggleOfflineCache: (book: Book) => void;
  onShareBook: (book: Book, progress: number) => void;
}

export const BookInspector: React.FC<BookInspectorProps> = ({
  book,
  shelfItem,
  progress,
  isFavorite,
  bookCollections,
  allCollections,
  isOfflineCached,
  isCachingOffline = false,
  locale,
  mode,
  onClose,
  onStartReading,
  onToggleFavorite,
  onToggleCollection,
  onToggleOfflineCache,
  onShareBook,
}) => {
  const t = LIBRARY_COPY[locale];
  const uiRtl = locale === 'ar';
  const [outline, setOutline] = useState<BookChapterOutline[]>([]);
  const [loadingOutline, setLoadingOutline] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showCollectionsPicker, setShowCollectionsPicker] = useState(false);
  const [studyTargetLang, setStudyTargetLang] = useState('ar');
  const [studyChapterId, setStudyChapterId] = useState('');
  const [studyPack, setStudyPack] = useState<LibraryPracticePack | null>(null);
  const [studyStatus, setStudyStatus] = useState<'idle' | 'loading' | 'error' | 'ready'>('idle');
  const [studyError, setStudyError] = useState('');

  // Interactions 36 · 23 Star Rating：我的评分（本地存，按书 id）
  const [myRating, setMyRating] = useState<number>(() => {
    try { return Number(localStorage.getItem(`one-book-rating-${book?.id}`) || 0); } catch { return 0; }
  });
  useEffect(() => {
    try { setMyRating(Number(localStorage.getItem(`one-book-rating-${book?.id}`) || 0)); } catch { setMyRating(0); }
  }, [book?.id]);
  useEffect(() => {
    setStudyPack(null);
    setStudyStatus('idle');
    setStudyError('');
    setStudyChapterId('');
  }, [book?.id]);

  const handleGenerateStudyPack = async () => {
    if (!book || studyStatus === 'loading') return;
    setStudyStatus('loading');
    setStudyError('');
    try {
      const pack = await languageIntelApi.generateFromLibraryBook({
        bookId: book.id,
        targetLang: studyTargetLang,
        chapterId: studyChapterId || undefined,
      });
      setStudyPack(pack);
      setStudyStatus('ready');
    } catch (error) {
      setStudyStatus('error');
      setStudyError(error instanceof Error ? error.message : '练习包生成失败，请重试。');
    }
  };


  useEffect(() => {
    if (!book) {
      setOutline([]);
      return;
    }
    if (Array.isArray(book.chapters) && book.chapters.length > 0) {
      let running = 0;
      setOutline(
        book.chapters.map((ch, idx) => {
          const item: BookChapterOutline = {
            id: ch.id,
            title: ch.title,
            index: idx,
            charCount: (ch.content || '').length,
            segmentCount: Math.max(1, (ch.content || '').split(/\n{2,}/).filter(Boolean).length),
            startSegmentIndex: running,
          };
          running += item.segmentCount;
          return item;
        })
      );
      return;
    }

    let cancelled = false;
    setLoadingOutline(true);
    fetch(`/api/library/books/${encodeURIComponent(book.id)}/segments?start=0&limit=1`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && Array.isArray(data?.outline)) {
          setOutline(data.outline);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingOutline(false);
      });

    return () => {
      cancelled = true;
    };
  }, [book]);

  if (!book) {
    return (
      <div
        dir={uiRtl ? 'rtl' : 'ltr'}
        className="h-full flex flex-col items-center justify-center text-center px-8 text-[var(--i2-text-tertiary)]"
      >
        <BookOpen className="w-7 h-7 opacity-40 mb-3" />
        <p className="text-[13.5px] leading-relaxed max-w-[220px]">{t.selectBookHint}</p>
      </div>
    );
  }

  const bookRtl = isBookRtl(book);
  const fmt = formatBookFormat(book);
  const downloadHref = book.epubUrl || (book.externalReadUrl?.startsWith('/api/library/local-') ? book.externalReadUrl : undefined);
  const lastRead = formatRelativeDate(shelfItem?.updatedAt, locale);

  const handleShare = () => {
    onShareBook(book, progress);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      dir={uiRtl ? 'rtl' : 'ltr'}
      className="h-full flex flex-col bg-[var(--i2-surface-elevated)] dark:bg-[var(--i2-on-brand)] text-[var(--i2-text)]"
    >
      {/* Top header */}
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--i2-border)] shrink-0">
        <span className="text-[12px] font-medium tracking-wide uppercase text-[var(--i2-text-tertiary)]">
          {t.bookDetails}
        </span>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={t.cancel}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)]"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto px-5 py-6 space-y-6">
        {/* Cover & Title */}
        <div className="flex flex-col items-center text-center">
          <BookCover
            src={book.coverImage}
            title={book.title}
            author={book.author}
            language={book.language}
            size={mode === 'sheet' ? 'hero' : 'lg'}
            progress={progress}
          />
          <h2
            dir={bookRtl ? 'rtl' : 'ltr'}
            className="mt-4 text-[19px] font-semibold leading-snug text-[var(--i2-text)] max-w-[280px]"
            style={{
              fontFamily: bookRtl
                ? '"Amiri", "Noto Naskh Arabic", serif'
                : '"Noto Serif SC", "New York", Georgia, serif',
            }}
          >
            {book.title}
          </h2>
          <p className="mt-1 text-[13.5px] text-[var(--i2-text-secondary)]">{book.author}</p>

          {/* Progress indicator */}
          <div className="mt-3 w-full max-w-[240px]">
            <div className="flex items-center justify-between text-[11.5px] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-quaternary)] mb-1.5">
              <span>{t.progressLabel(progress)}</span>
              {lastRead && <span>{lastRead}</span>}
            </div>
            <div className="h-[3px] rounded-full bg-[var(--i2-separator-opaque)] dark:bg-[var(--i2-fill-secondary)] overflow-hidden">
              <div
                className="h-full w-full origin-left bg-[var(--i2-seal)] transition-transform duration-300"
                style={{ transform: `scaleX(${progress / 100})` }}
              />
            </div>
          </div>

          {/* Primary Read CTA */}
          <button
            type="button"
            onClick={() => onStartReading(book)}
            className="mt-5 w-full max-w-[240px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-[14px] font-medium bg-[var(--i2-text)] text-[var(--i2-on-brand)] dark:bg-[var(--i2-brand)] hover:opacity-90 transition-opacity min-h-[44px]"
          >
            <BookOpen className="w-4 h-4" />
            {progress > 0 ? t.continueBtn : t.startReading}
          </button>

          {/* Interactions 36 · 22 Like + 23 Star Rating：收藏迸发与我的评分 */}
          <div className="mt-3 flex items-center justify-center gap-3">
            <LikeButton liked={isFavorite} onToggle={() => onToggleFavorite(book)} className="text-[var(--i2-seal)]" />
            <StarRating value={myRating} onChange={(v) => { setMyRating(v); try { localStorage.setItem(`one-book-rating-${book.id}`, String(v)); } catch { /* ignore */ } }} className="text-[var(--i2-text-quaternary)]" />
          </div>

          {/* Secondary quiet actions */}
          <div className="mt-3 flex items-center justify-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => onToggleFavorite(book)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] border transition-colors min-h-[36px] ${
                isFavorite
                  ? 'border-[var(--i2-seal)]/60 bg-[var(--i2-surface-elevated)] text-[var(--i2-seal)] dark:bg-[var(--i2-surface-elevated)] dark:text-[var(--i2-seal)]'
                  : 'border-[var(--i2-border)] dark:border-[var(--i2-border)] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-quaternary)] hover:bg-[var(--i2-surface-elevated)] dark:hover:bg-[var(--i2-fill-secondary)]'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
              {isFavorite ? t.favoriteRemove : t.favoriteAdd}
            </button>

            <button
              type="button"
              onClick={() => onToggleOfflineCache(book)}
              disabled={isCachingOffline}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] border transition-colors min-h-[36px] ${
                isOfflineCached
                  ? 'border-[var(--i2-success)]/50 bg-[#EEF4EF] text-[var(--i2-success)] dark:bg-[#1E2A21] dark:text-[var(--i2-success)]'
                  : 'border-[var(--i2-border)] dark:border-[var(--i2-border)] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-quaternary)] hover:bg-[var(--i2-surface-elevated)] dark:hover:bg-[var(--i2-fill-secondary)]'
              }`}
            >
              {isCachingOffline ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" />
              )}
              {isOfflineCached ? t.offlineSaved : t.saveOffline}
            </button>

            <button
              type="button"
              onClick={handleShare}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] border border-[var(--i2-border)] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-quaternary)] hover:bg-[var(--i2-surface-elevated)] dark:hover:bg-[var(--i2-fill-secondary)] min-h-[36px]"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[var(--i2-success)]" /> : <Share2 className="w-3.5 h-3.5" />}
              {copied ? t.copiedLink : t.shareBook}
            </button>

            {downloadHref && (
              <a
                href={`${downloadHref}${downloadHref.includes('?') ? '&' : '?'}download=1`}
                download
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] border border-[var(--i2-border)] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-quaternary)] hover:bg-[var(--i2-surface-elevated)] dark:hover:bg-[var(--i2-fill-secondary)] min-h-[36px]"
              >
                <Download className="w-3.5 h-3.5" />
                {t.downloadOriginal}
              </a>
            )}

          </div>
        </div>

        {/* Book → Language Center: grounded in readable chapter text. */}
        <section className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-bg)]/55 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[var(--i2-seal)]" />
            <div className="min-w-0">
              <h3 className="text-[13px] font-semibold">{locale === 'zh' ? '从本书生成语言练习' : locale === 'ar' ? 'أنشئ تدريبات من هذا الكتاب' : 'Create language practice from this book'}</h3>
              <p className="text-[11px] text-[var(--i2-text-tertiary)]">{locale === 'zh' ? '生词和听力会保存到语言中心；语法、阅读、口语、写作练习在此查看。' : locale === 'ar' ? 'تُحفظ المفردات والاستماع في مركز اللغات؛ وتظهر تدريبات القواعد والقراءة والمحادثة والكتابة هنا.' : 'Vocabulary and listening are saved to Language Center; grammar, reading, speaking and writing exercises are shown here.'}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="min-w-0 text-[11px] text-[var(--i2-text-secondary)]">
              {locale === 'zh' ? '学习语言' : locale === 'ar' ? 'لغة التعلّم' : 'Study language'}
              <select value={studyTargetLang} onChange={(e) => setStudyTargetLang(e.target.value)} className="mt-1 w-full rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-2 py-2 text-xs text-[var(--i2-text)]">
                <option value="ar">العربية · Arabic</option>
                <option value="en">English</option>
                <option value="fr">Français</option>
                <option value="es">Español</option>
                <option value="ja">日本語</option>
                <option value="ko">한국어</option>
              </select>
            </label>
            <label className="min-w-0 text-[11px] text-[var(--i2-text-secondary)]">
              {locale === 'zh' ? '内容范围' : locale === 'ar' ? 'نطاق المحتوى' : 'Content range'}
              <select value={studyChapterId} onChange={(e) => setStudyChapterId(e.target.value)} className="mt-1 w-full rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-2 py-2 text-xs text-[var(--i2-text)]">
                <option value="">{locale === 'zh' ? '全书精选' : locale === 'ar' ? 'مختارات من الكتاب' : 'Selected book content'}</option>
                {outline.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.title}</option>)}
              </select>
            </label>
          </div>
          <button type="button" onClick={() => void handleGenerateStudyPack()} disabled={studyStatus === 'loading'} className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--i2-text)] px-3 py-2 text-xs font-medium text-[var(--i2-on-brand)] transition-opacity hover:opacity-90 disabled:opacity-60 dark:bg-[var(--i2-brand)]">
            {studyStatus === 'loading' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BookOpen className="h-3.5 w-3.5" />}
            {studyStatus === 'loading'
              ? (locale === 'zh' ? '正在分析本书…' : locale === 'ar' ? 'جارٍ تحليل الكتاب…' : 'Building study pack…')
              : (locale === 'zh' ? '生成学习材料' : locale === 'ar' ? 'إنشاء مواد التعلّم' : 'Generate study pack')}
          </button>
          {studyStatus === 'error' && <p role="alert" className="text-xs leading-relaxed text-[var(--i2-danger)]">{studyError}</p>}
          {studyPack && (
            <div className="space-y-2.5 border-t border-[var(--i2-border)] pt-3">
              <p role="status" className="text-xs leading-relaxed text-[var(--i2-text-secondary)]">{studyPack.notice}</p>
              {studyPack.savedToArchive && <p className="text-[11px] text-[var(--i2-success)]">{locale === 'zh' ? '已保存到语言中心的学习档案，可在“学习档案”中再次打开。' : 'Saved to your Language Center archive.'}</p>}
              {studyPack.source === 'fallback' && <p className="text-[11px] text-[var(--i2-text-tertiary)]">{locale === 'zh' ? '本次使用规则降级素材，不是 AI 提取结果。' : 'Fallback material was used; this is not an AI extraction.'}</p>}
              <div className="flex flex-wrap gap-1.5">
                {studyPack.savedWords.slice(0, 12).map((word) => <span key={word} className="rounded-lg border border-[var(--i2-border)] px-2 py-1 text-[11px]">{word}</span>)}
              </div>
              {studyPack.skippedWords.length > 0 && <p className="text-[11px] text-[var(--i2-text-tertiary)]">{studyPack.skippedWords.length + (locale === 'zh' ? ' 个词未能保存到复习卡片。' : ' words were not saved to review cards.')}</p>}
              {studyPack.grammarPoints.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold">{locale === 'zh' ? '语法要点' : locale === 'ar' ? 'نقاط القواعد' : 'Grammar points'}</p>
                  {studyPack.grammarPoints.slice(0, 3).map((item, index) => <div key={index} className="rounded-lg bg-[var(--i2-fill-secondary)] p-2 text-[11px]"><p className="font-medium">{item.title}</p><p className="mt-1 leading-relaxed text-[var(--i2-text-secondary)]">{item.explanation}</p></div>)}
                </div>
              )}
              <div className="space-y-2 text-[11px] text-[var(--i2-text-secondary)]">
                {studyPack.savedWords.length === 0 && <p>{locale === 'zh' ? '本次没有新增词汇卡。' : 'No new vocabulary cards were added.'}</p>}
                {studyPack.listening.sentences.length > 0 && (
                  <p>{locale === 'zh' ? '听力素材：' + studyPack.listening.sentences.length + ' 句' + (studyPack.listening.persisted ? '（已存入语言中心）' : '（未保存）') : 'Listening: ' + studyPack.listening.sentences.length + ' sentences' + (studyPack.listening.persisted ? ' · saved to Language Center' : ' · not saved')}</p>
                )}
                {studyPack.speakingPrompts.length > 0 && (
                  <div>
                    <p className="mb-1 font-semibold">{locale === 'zh' ? '口语练习' : locale === 'ar' ? 'تدريبات المحادثة' : 'Speaking practice'}</p>
                    {studyPack.speakingPrompts.slice(0, 2).map((prompt, index) => <p key={index} className="rounded-lg bg-[var(--i2-fill-secondary)] p-2">• {prompt}</p>)}
                  </div>
                )}
                {studyPack.readingQuestions.length > 0 && (
                  <div>
                    <p className="mb-1 font-semibold">{locale === 'zh' ? '阅读理解' : locale === 'ar' ? 'الفهم القرائي' : 'Reading comprehension'}</p>
                    {studyPack.readingQuestions.slice(0, 2).map((item, index) => <div key={index} className="rounded-lg bg-[var(--i2-fill-secondary)] p-2"><p>{item.question}</p>{item.answer && <p className="mt-1 text-[var(--i2-text-tertiary)]">{locale === 'zh' ? '参考答案：' : 'Suggested answer: '}{item.answer}</p>}</div>)}
                  </div>
                )}
                {studyPack.writingTask.instruction && (
                  <div className="rounded-lg bg-[var(--i2-fill-secondary)] p-2">
                    <p className="font-semibold">{studyPack.writingTask.title}</p>
                    <p className="mt-1">{studyPack.writingTask.instruction}</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Collections */}
        {allCollections.length > 0 && (
          <div className="pt-4 border-t border-[var(--i2-border)]">
            <button
              type="button"
              onClick={() => setShowCollectionsPicker((v) => !v)}
              className="w-full flex items-center justify-between text-[12.5px] font-medium text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-quaternary)]"
            >
              <span className="inline-flex items-center gap-1.5">
                <FolderPlus className="w-3.5 h-3.5" />
                {t.addToCollection}
              </span>
              <span className="text-[11px] text-[var(--i2-text-tertiary)]">
                {bookCollections.length > 0 ? `${bookCollections.length}` : '+'}
              </span>
            </button>
            {showCollectionsPicker && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {allCollections.map((col) => {
                  const active = bookCollections.includes(col.id);
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => onToggleCollection(book, col.id)}
                      className={`px-2.5 py-1 rounded-md text-[12px] border transition-colors ${
                        active
                          ? 'border-[var(--i2-seal)] bg-[var(--i2-surface-elevated)] text-[var(--i2-seal)] dark:bg-[var(--i2-surface-elevated)] dark:text-[var(--i2-seal)]'
                          : 'border-[var(--i2-border)] dark:border-[var(--i2-border)] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-secondary)]'
                      }`}
                    >
                      {active ? <Check className="mr-0.5 inline h-3 w-3 -mt-0.5" aria-hidden="true" /> : null}
                      {col.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Metadata Table */}
        <div className="pt-4 border-t border-[var(--i2-border)] grid grid-cols-2 gap-y-3 gap-x-4 text-[12.5px]">
          <div>
            <div className="text-[11px] text-[var(--i2-text-tertiary)]">{t.formatLabel}</div>
            <div className="mt-0.5 font-medium">{fmt}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--i2-text-tertiary)]">{t.languageLabel}</div>
            <div className="mt-0.5 font-medium">{formatLanguageLabel(book.language, locale)}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--i2-text-tertiary)]">{t.allCategories.replace(/全部|All |كل /, '')}</div>
            <div className="mt-0.5 font-medium">{formatCategoryLabel(book.category, locale)}</div>
          </div>
          {book.pageCount ? (
            <div>
              <div className="text-[11px] text-[var(--i2-text-tertiary)]">{t.pagesCount(book.pageCount)}</div>
              <div className="mt-0.5 font-medium">{book.year || '—'}</div>
            </div>
          ) : book.year ? (
            <div>
              <div className="text-[11px] text-[var(--i2-text-tertiary)]">{t.yearLabel}</div>
              <div className="mt-0.5 font-medium">{book.year}</div>
            </div>
          ) : null}
          {book.publisher && (
            <div className="col-span-2">
              <div className="text-[11px] text-[var(--i2-text-tertiary)]">{t.publisherLabel}</div>
              <div className="mt-0.5 font-medium">{book.publisher}</div>
            </div>
          )}
        </div>

        {/* Synopsis */}
        <div className="pt-4 border-t border-[var(--i2-border)]">
          <p
            dir={bookRtl ? 'rtl' : 'ltr'}
            className="text-[13px] leading-[1.7] text-[var(--i2-text-secondary)] dark:text-[var(--i2-border-strong)]"
          >
            {book.description?.trim() || t.noSynopsis}
          </p>
        </div>

        {/* Interactive Table of Contents */}
        {(loadingOutline || outline.length > 0) && (
          <div className="pt-4 border-t border-[var(--i2-border)]">
            <div className="flex items-center justify-between mb-2.5">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-wide text-[var(--i2-text-tertiary)]">
                <ListTree className="w-3.5 h-3.5" />
                {t.toc}
              </span>
              {outline.length > 0 && (
                <span className="text-[11.5px] text-[var(--i2-text-tertiary)]">{t.chaptersCount(outline.length)}</span>
              )}
            </div>
            {loadingOutline ? (
              <div className="py-4 flex items-center justify-center text-[var(--i2-text-tertiary)]">
                <Loader2 className="w-4 h-4 animate-spin" />
              </div>
            ) : (
              <ul className="divide-y divide-[var(--i2-fill-secondary)] dark:divide-[var(--i2-border)]">
                {outline.slice(0, 40).map((ch) => (
                  <li key={ch.id}>
                    <button
                      type="button"
                      dir={bookRtl ? 'rtl' : 'ltr'}
                      onClick={() => onStartReading(book, ch.id, ch.startSegmentIndex)}
                      className="w-full py-2.5 flex items-center justify-between gap-2 text-start text-[13px] text-[var(--i2-border)] hover:text-[var(--i2-seal)] transition-colors"
                    >
                      <span className="truncate">{ch.title}</span>
                      {uiRtl ? (
                        <ChevronLeft className="w-3.5 h-3.5 shrink-0 opacity-40" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-40" />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
