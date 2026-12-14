import React, { useEffect, useState } from 'react';
import { StarRating, LikeButton } from '../../ui/interactions.tsx';
import {
  BookOpen,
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
  Trash2,
  Clock,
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
import { estimateReadingMinutesFromChars } from '../../../utils/readerPreferences.ts';
import { normalizeLibraryAuthor } from './authorMetadata.ts';

const INSPECTOR_UI_SANS_FONT =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', 'Microsoft YaHei', system-ui, sans-serif";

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
  onChangeShelfStatus?: (book: Book, status: 'reading' | 'want_to_read' | 'finished') => void;
  onToggleCollection: (book: Book, collectionId: string) => void;
  onToggleOfflineCache: (book: Book) => void;
  onShareBook: (book: Book, progress: number) => void;
  canDeleteBook?: boolean;
  onDeleteBook?: (book: Book) => void | Promise<void>;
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
  onChangeShelfStatus,
  onToggleCollection,
  onToggleOfflineCache,
  onShareBook,
  canDeleteBook = false,
  onDeleteBook,
}) => {
  const t = LIBRARY_COPY[locale];
  const uiRtl = locale === 'ar';
  const displayAuthor = normalizeLibraryAuthor(book?.author);
  const [outline, setOutline] = useState<BookChapterOutline[]>([]);
  const [loadingOutline, setLoadingOutline] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showCollectionsPicker, setShowCollectionsPicker] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Interactions 36 · 23 Star Rating：我的评分（本地存，按书 id）
  const [myRating, setMyRating] = useState<number>(() => {
    try { return Number(localStorage.getItem(`one-book-rating-${book?.id}`) || 0); } catch { return 0; }
  });
  useEffect(() => {
    setConfirmingDelete(false);
    setDeleting(false);
    try { setMyRating(Number(localStorage.getItem(`one-book-rating-${book?.id}`) || 0)); } catch { setMyRating(0); }
  }, [book?.id]);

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
        style={{ fontFamily: INSPECTOR_UI_SANS_FONT }}
        className="h-full flex flex-col items-center justify-center text-center px-8 text-[var(--i2-text-tertiary)]"
      >
        <BookOpen className="w-7 h-7 opacity-40 mb-3" />
        <p className="text-[13.5px] leading-relaxed max-w-[220px]">{t.selectBookHint}</p>
      </div>
    );
  }

  const bookRtl = isBookRtl(book);
  const fmt = formatBookFormat(book);
  const downloadHref =
    (book as any).epubDownloadUrl ||
    book.epubUrl ||
    (!book.id.startsWith('local_') && !book.id.startsWith('preview:')
      ? `/api/library/books/${encodeURIComponent(book.id)}/epub`
      : undefined);
  const originalPdfHref =
    (book as any).originalPdfUrl ||
    (book.externalReadUrl && (/\.pdf(\?|$)/i.test(book.externalReadUrl) || book.externalReadUrl.includes('/local-pdfs/') || book.externalReadUrl.startsWith('/books/'))
      ? book.externalReadUrl
      : undefined);
  const lastRead = formatRelativeDate(shelfItem?.updatedAt, locale);
  const totalEstimatedChars = outline.reduce((sum, ch) => sum + (ch.charCount || Math.max(1200, ch.segmentCount * 160)), 0)
    || (Array.isArray(book.chapters) ? book.chapters.reduce((s, c) => s + (c.content?.length || 0), 0) : 0)
    || ((book.pageCount || 0) * 1400);
  const estimatedTotalMin = totalEstimatedChars > 0 ? estimateReadingMinutesFromChars(totalEstimatedChars, book.language) : 0;
  const remainingMin = estimatedTotalMin > 0 ? Math.max(1, Math.round(estimatedTotalMin * (1 - Math.min(99, progress) / 100))) : 0;
  const activeShelfStatus: 'reading' | 'want_to_read' | 'finished' =
    shelfItem?.status === 'finished' || progress >= 99
      ? 'finished'
      : shelfItem?.status === 'reading' || progress > 0
        ? 'reading'
        : 'want_to_read';

  const handleShare = () => {
    onShareBook(book, progress);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      dir={uiRtl ? 'rtl' : 'ltr'}
      style={{ fontFamily: INSPECTOR_UI_SANS_FONT }}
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
        {/* Apple Books Immersive Cover Header with Subtle Blurred Ambiance */}
        <div className="relative -mx-5 -mt-6 px-5 pt-7 pb-5 overflow-hidden flex flex-col items-center text-center border-b border-[var(--i2-border)]/70">
          {book.coverImage && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 scale-125 bg-cover bg-center blur-3xl opacity-[0.16] dark:opacity-[0.22]"
              style={{ backgroundImage: `url("${book.coverImage}")` }}
            />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-[var(--i2-surface-elevated)]/65 to-[var(--i2-surface-elevated)] dark:via-[var(--i2-on-brand)]/75 dark:to-[var(--i2-on-brand)]" />
          <div className="relative z-10 flex flex-col items-center w-full">
            <BookCover
              src={book.coverImage}
              title={book.title}
              author={displayAuthor}
              language={book.language}
              size={mode === 'sheet' ? 'hero' : 'lg'}
              progress={progress}
              className="shadow-[0_14px_34px_rgba(24,20,14,0.22)]"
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
            <p className="mt-1 text-[13.5px] text-[var(--i2-text-secondary)]">{displayAuthor}</p>

            {/* Reading Time Estimate & Progress */}
            <div className="mt-3 w-full max-w-[244px]">
              <div className="flex items-center justify-between text-[11.5px] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-quaternary)] mb-1.5">
                <span>{t.progressLabel(progress)}</span>
                {remainingMin > 0 ? (
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Clock className="w-3 h-3 opacity-70" />
                    {locale === 'en'
                      ? `~${remainingMin}m left`
                      : locale === 'ar'
                        ? `متبقي ~${remainingMin} د`
                        : `约剩 ${remainingMin} 分钟`}
                  </span>
                ) : (
                  lastRead && <span>{lastRead}</span>
                )}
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
              className="mt-4 w-full max-w-[244px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full text-[14px] font-medium bg-[#1E1D1B] text-white dark:bg-[#F2ECE0] dark:text-[#181715] hover:opacity-90 transition-opacity min-h-[42px] shadow-sm"
            >
              <BookOpen className="w-4 h-4" />
              {progress > 0 ? t.continueBtn : t.startReading}
            </button>

            {/* Apple Books 1-Click Shelf Status Switcher (Reading / Want to Read / Finished) */}
            {onChangeShelfStatus && (
              <div className="mt-3 w-full max-w-[244px] grid grid-cols-3 gap-1 p-1 rounded-full bg-black/[0.05] dark:bg-white/[0.08] border border-[var(--i2-border)]/70">
                {(
                  [
                    { id: 'reading' as const, zh: '在读', en: 'Reading', ar: 'أقرأ' },
                    { id: 'want_to_read' as const, zh: '想读', en: 'Want', ar: 'أريد' },
                    { id: 'finished' as const, zh: '已读完', en: 'Finished', ar: 'مكتمل' },
                  ]
                ).map((st) => {
                  const active = activeShelfStatus === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => onChangeShelfStatus(book, st.id)}
                      className={`py-1 rounded-full text-[11.5px] font-medium transition-all ${
                        active
                          ? 'bg-white dark:bg-[#2E2C28] text-[var(--i2-text)] shadow-sm'
                          : 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                      }`}
                    >
                      {locale === 'en' ? st.en : locale === 'ar' ? st.ar : st.zh}
                    </button>
                  );
                })}
              </div>
            )}

          {/* Interactions 36 · 22 Like + 23 Star Rating：收藏迸发与我的评分 */}
          <div className="mt-3 flex items-center justify-center gap-3">
            <LikeButton liked={isFavorite} onToggle={() => onToggleFavorite(book)} className="text-[var(--i2-seal)]" />
            <StarRating value={myRating} onChange={(v) => { setMyRating(v); try { localStorage.setItem(`one-book-rating-${book.id}`, String(v)); } catch { /* ignore */ } }} className="text-[var(--i2-text-quaternary)]" />
          </div>

          {/* Secondary quiet actions (no duplicate favorite control alongside LikeButton) */}
          <div className="mt-3 flex items-center justify-center gap-1.5 flex-wrap">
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
                {locale === 'en' ? 'Download EPUB' : locale === 'ar' ? 'تنزيل EPUB' : '下载 EPUB'}
              </a>
            )}

            {originalPdfHref && (
              <a
                href={`${originalPdfHref}${originalPdfHref.includes('?') ? '&' : '?'}download=1`}
                download
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] border border-[var(--i2-border)] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-quaternary)] hover:bg-[var(--i2-surface-elevated)] dark:hover:bg-[var(--i2-fill-secondary)] min-h-[36px]"
              >
                <Download className="w-3.5 h-3.5" />
                {locale === 'en' ? 'Original PDF' : locale === 'ar' ? 'نسخة PDF الأصلية' : '原版 PDF'}
              </a>
            )}

            {canDeleteBook && onDeleteBook && (
              confirmingDelete ? (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={async () => {
                    setDeleting(true);
                    try {
                      await onDeleteBook(book);
                    } finally {
                      setDeleting(false);
                      setConfirmingDelete(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium border border-[#A8382B] bg-[#A8382B] text-white min-h-[36px]"
                >
                  {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  {locale === 'en' ? 'Confirm Delete' : locale === 'ar' ? 'تأكيد الحذف' : '确认删除'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] border border-[var(--i2-border)] text-[var(--i2-text-secondary)] hover:text-[#A8382B] hover:border-[#A8382B]/40 min-h-[36px]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {locale === 'en' ? 'Delete' : locale === 'ar' ? 'حذف' : '删除本书'}
                </button>
              )
            )}
          </div>
          </div>
        </div>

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
          {typeof book.pageCount === 'number' && book.pageCount > 0 && (
            <div>
              <div className="text-[11px] text-[var(--i2-text-tertiary)]">
                {locale === 'en' ? 'Length' : locale === 'ar' ? 'عدد الصفحات' : '完整页数'}
              </div>
              <div className="mt-0.5 font-medium tabular-nums">
                {locale === 'en'
                  ? `${book.pageCount} pages`
                  : locale === 'ar'
                    ? `${book.pageCount} صفحة`
                    : `${book.pageCount} 页 · 全本`}
              </div>
            </div>
          )}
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
            className="text-[13px] leading-[1.7] text-[var(--i2-text-secondary)]"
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
                      className="w-full py-2.5 flex items-center justify-between gap-2 text-start text-[13px] text-[var(--i2-text)] hover:text-[var(--i2-seal)] transition-colors"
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
