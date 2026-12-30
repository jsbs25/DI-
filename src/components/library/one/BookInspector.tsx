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
        className="h-full flex flex-col items-center justify-center text-center px-8 text-[var(--ink-archive)]"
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
      className={`h-full flex flex-col text-[var(--ink-primary)] ${
        mode === 'sheet'
          ? 'bg-[var(--bg-paper)] border-s border-[var(--hairline-strong)]'
          : 'bg-[var(--bg-desk)]/70'
      }`}
    >
      {/* Top Monograph Header */}
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--hairline)] shrink-0">
        <span className="atelier-mono text-[10.5px] font-medium tracking-[0.16em] uppercase text-[var(--ink-archive)]">
          {t.bookDetails}
        </span>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={t.cancel}
            className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Scrollable Monograph Body */}
      <div className="flex-1 overflow-y-auto px-5 py-6 space-y-6">
        {/* Rare-Book Cover Presentation Header */}
        <div className="relative -mx-5 -mt-6 px-5 pt-7 pb-6 overflow-hidden flex flex-col items-center text-center border-b border-[var(--hairline)]">
          {book.coverImage && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 scale-125 bg-cover bg-center blur-3xl opacity-[0.12]"
              style={{ backgroundImage: `url("${book.coverImage}")` }}
            />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-[var(--bg-desk)]/75 to-[var(--bg-desk)]" />
          <div className="relative z-10 flex flex-col items-center w-full">
            <BookCover
              src={book.coverImage}
              title={book.title}
              author={displayAuthor}
              language={book.language}
              size={mode === 'sheet' ? 'hero' : 'lg'}
              progress={progress}
            />
            <h2
              dir={bookRtl ? 'rtl' : 'ltr'}
              className="mt-4 text-[18.5px] font-medium leading-snug text-[var(--ink-primary)] max-w-[272px]"
              style={{
                fontFamily: bookRtl
                  ? '"Amiri", "Noto Naskh Arabic", serif'
                  : '"Noto Serif SC", "Cormorant Garamond", Georgia, serif',
              }}
            >
              {book.title}
            </h2>
            <p className="mt-1 text-[13px] text-[var(--ink-stone)]">{displayAuthor || formatBookFormat(book)}</p>

            {/* Reading Time Estimate & Champagne-Brass Progress */}
            <div className="mt-3.5 w-full max-w-[244px]">
              <div className="flex items-center justify-between atelier-mono text-[10.5px] text-[var(--ink-archive)] mb-1.5">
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
              <div className="h-[2px] rounded-full bg-[var(--hairline-strong)] overflow-hidden">
                <div
                  className="h-full w-full origin-left bg-[var(--accent-brass)] transition-transform duration-300"
                  style={{ transform: `scaleX(${progress / 100})` }}
                />
              </div>
            </div>

            {/* Sculpted Champagne-Brass Primary CTA */}
            <button
              type="button"
              onClick={() => onStartReading(book)}
              className="mt-4 w-full max-w-[244px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-[6px] text-[13.5px] font-medium bg-[var(--accent-brass)] text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] active:scale-[0.99] transition-all min-h-[40px] cursor-pointer"
            >
              <BookOpen className="w-4 h-4 stroke-[1.75]" />
              {progress > 0 ? t.continueBtn : t.startReading}
            </button>

            {/* Quiet Hairline 1-Click Shelf Status Switcher */}
            {onChangeShelfStatus && (
              <div className="mt-3 w-full max-w-[244px] grid grid-cols-3 gap-1 p-1 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--hairline)]">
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
                      className={`py-1 rounded-[4px] text-[11.5px] font-medium transition-colors cursor-pointer border ${
                        active
                          ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border-[var(--accent-brass)]/35'
                          : 'border-transparent text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {locale === 'en' ? st.en : locale === 'ar' ? st.ar : st.zh}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Favorite & Personal Star Rating */}
            <div className="mt-3.5 flex items-center justify-center gap-3">
              <LikeButton liked={isFavorite} onToggle={() => onToggleFavorite(book)} className="text-[var(--accent-vermilion)]" />
              <StarRating
                value={myRating}
                onChange={(v) => {
                  setMyRating(v);
                  try {
                    localStorage.setItem(`one-book-rating-${book.id}`, String(v));
                  } catch {
                    /* ignore */
                  }
                }}
                className="text-[var(--accent-brass)]"
              />
            </div>

            {/* Quiet Hairline Secondary Actions */}
            <div className="mt-3.5 flex items-center justify-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => onToggleOfflineCache(book)}
                disabled={isCachingOffline}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-[11.5px] border transition-colors min-h-[34px] cursor-pointer ${
                  isOfflineCached
                    ? 'border-[var(--accent-brass)]/45 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                    : 'border-[var(--hairline-strong)] bg-transparent text-[var(--ink-stone)] hover:border-[var(--accent-brass)]/45 hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)]'
                }`}
              >
                {isCachingOffline ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-brass)]" />
                ) : (
                  <WifiOff className="w-3.5 h-3.5" />
                )}
                {isOfflineCached ? t.offlineSaved : t.saveOffline}
              </button>

              <button
                type="button"
                onClick={handleShare}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-[11.5px] border border-[var(--hairline-strong)] bg-transparent text-[var(--ink-stone)] hover:border-[var(--accent-brass)]/45 hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] transition-colors min-h-[34px] cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[var(--accent-brass)]" /> : <Share2 className="w-3.5 h-3.5" />}
                {copied ? t.copiedLink : t.shareBook}
              </button>

              {downloadHref && (
                <a
                  href={`${downloadHref}${downloadHref.includes('?') ? '&' : '?'}download=1`}
                  download
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-[11.5px] border border-[var(--hairline-strong)] bg-transparent text-[var(--ink-stone)] hover:border-[var(--accent-brass)]/45 hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] transition-colors min-h-[34px]"
                >
                  <Download className="w-3.5 h-3.5" />
                  {locale === 'en' ? 'Download EPUB' : locale === 'ar' ? 'تنزيل EPUB' : '下载 EPUB'}
                </a>
              )}

              {originalPdfHref && (
                <a
                  href={`${originalPdfHref}${originalPdfHref.includes('?') ? '&' : '?'}download=1`}
                  download
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-[11.5px] border border-[var(--hairline-strong)] bg-transparent text-[var(--ink-stone)] hover:border-[var(--accent-brass)]/45 hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] transition-colors min-h-[34px]"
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
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-[11.5px] font-medium border border-[var(--accent-vermilion)] bg-[var(--accent-vermilion)] text-[#F7EFE5] min-h-[34px] cursor-pointer"
                  >
                    {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    {locale === 'en' ? 'Confirm Delete' : locale === 'ar' ? 'تأكيد الحذف' : '确认删除'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-[11.5px] border border-[var(--hairline-strong)] text-[var(--ink-stone)] hover:text-[var(--accent-vermilion)] hover:border-[var(--accent-vermilion)]/45 transition-colors min-h-[34px] cursor-pointer"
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
          <div className="pt-4 border-t border-[var(--hairline)]">
            <button
              type="button"
              onClick={() => setShowCollectionsPicker((v) => !v)}
              className="w-full flex items-center justify-between text-[12px] font-medium text-[var(--ink-stone)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <FolderPlus className="w-3.5 h-3.5 text-[var(--accent-brass)]" />
                {t.addToCollection}
              </span>
              <span className="atelier-mono text-[10.5px] text-[var(--ink-archive)]">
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
                      className={`px-2.5 py-1 rounded-[5px] text-[11.5px] border transition-colors cursor-pointer ${
                        active
                          ? 'border-[var(--accent-brass)]/50 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                          : 'border-[var(--hairline-strong)] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:border-[var(--accent-brass)]/35'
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

        {/* Clean Hairline Monograph Metadata Rows */}
        <div className="divide-y divide-[var(--hairline)] border-t border-b border-[var(--hairline)] text-[12.5px]">
          <div className="py-2.5 flex items-center justify-between gap-4">
            <span className="text-[11.5px] text-[var(--ink-archive)]">{t.formatLabel}</span>
            <span className="font-medium text-[var(--ink-primary)] atelier-mono text-[11.5px]">{fmt}</span>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <span className="text-[11.5px] text-[var(--ink-archive)]">{t.languageLabel}</span>
            <span className="font-medium text-[var(--ink-primary)]">{formatLanguageLabel(book.language, locale)}</span>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <span className="text-[11.5px] text-[var(--ink-archive)]">{t.allCategories.replace(/全部|All |كل /, '')}</span>
            <span className="font-medium text-[var(--ink-primary)]">{formatCategoryLabel(book.category, locale)}</span>
          </div>
          {typeof book.pageCount === 'number' && book.pageCount > 0 && (
            <div className="py-2.5 flex items-center justify-between gap-4">
              <span className="text-[11.5px] text-[var(--ink-archive)]">
                {locale === 'en' ? 'Length' : locale === 'ar' ? 'عدد الصفحات' : '完整页数'}
              </span>
              <span className="font-medium text-[var(--ink-primary)] tabular-nums">
                {locale === 'en'
                  ? `${book.pageCount} pages`
                  : locale === 'ar'
                    ? `${book.pageCount} صفحة`
                    : `${book.pageCount} 页`}
              </span>
            </div>
          )}
          {book.year && (
            <div className="py-2.5 flex items-center justify-between gap-4">
              <span className="text-[11.5px] text-[var(--ink-archive)]">{t.yearLabel}</span>
              <span className="font-medium text-[var(--ink-primary)] tabular-nums">{book.year}</span>
            </div>
          )}
          {book.publisher && (
            <div className="py-2.5 flex items-center justify-between gap-4">
              <span className="text-[11.5px] text-[var(--ink-archive)] shrink-0">{t.publisherLabel}</span>
              <span className="font-medium text-[var(--ink-primary)] truncate text-end">{book.publisher}</span>
            </div>
          )}
        </div>

        {/* Synopsis */}
        <div>
          <p
            dir={bookRtl ? 'rtl' : 'ltr'}
            className="text-[13px] leading-[1.75] text-[var(--ink-stone)]"
          >
            {book.description?.trim() || t.noSynopsis}
          </p>
        </div>

        {/* Interactive Table of Contents */}
        {(loadingOutline || outline.length > 0) && (
          <div className="pt-4 border-t border-[var(--hairline)]">
            <div className="flex items-center justify-between mb-2.5">
              <span className="inline-flex items-center gap-1.5 atelier-mono text-[10.5px] font-medium uppercase tracking-[0.14em] text-[var(--ink-archive)]">
                <ListTree className="w-3.5 h-3.5 text-[var(--accent-brass)]" />
                {t.toc}
              </span>
              {outline.length > 0 && (
                <span className="text-[11px] text-[var(--ink-archive)] tabular-nums">{t.chaptersCount(outline.length)}</span>
              )}
            </div>
            {loadingOutline ? (
              <div className="py-4 flex items-center justify-center text-[var(--ink-archive)]">
                <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-brass)]" />
              </div>
            ) : (
              <ul className="divide-y divide-[var(--hairline)]">
                {outline.slice(0, 40).map((ch) => (
                  <li key={ch.id}>
                    <button
                      type="button"
                      dir={bookRtl ? 'rtl' : 'ltr'}
                      onClick={() => onStartReading(book, ch.id, ch.startSegmentIndex)}
                      className="w-full py-2.5 flex items-center justify-between gap-2 text-start text-[12.5px] text-[var(--ink-primary)]/90 hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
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
