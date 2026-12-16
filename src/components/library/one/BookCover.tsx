import React, { useEffect, useState } from 'react';
import { CheckCircle2, CloudDownload, Heart, Loader2, MoreHorizontal } from 'lucide-react';
import type { Book } from '../../../types/index.ts';
import { formatBookFormat, isBookRtl } from './libraryTypes.ts';
import { normalizeLibraryAuthor } from './authorMetadata.ts';

/**
 * Quiet editorial cloth/paper palettes for typographic fallback covers.
 * Restrained museum tones—no neon, no gaudy gradients.
 */
export const CLOTH_PALETTES = [
  { bg: '#2C343A', accent: '#C6A87C', ink: '#F5F1E8' }, // Slate Linen
  { bg: '#3C2F2B', accent: '#D1B38A', ink: '#F7F3EA' }, // Espresso Buckram
  { bg: '#263830', accent: '#C5B083', ink: '#F3F0E6' }, // Botanical Pine
  { bg: '#47332C', accent: '#DFC5A0', ink: '#FAF6EE' }, // Terracotta Umber
  { bg: '#2D3140', accent: '#C4B79C', ink: '#F2EFE8' }, // Archival Navy
  { bg: '#4A4338', accent: '#D8C7A6', ink: '#F8F5ED' }, // Warm Walnut
  { bg: '#333C35', accent: '#C7B89A', ink: '#F4F1E9' }, // Sage Folio
  { bg: '#175C46', accent: '#C9A96A', ink: '#EAF4EE' }, // Malachite
  { bg: '#1B3560', accent: '#C9A96A', ink: '#EDF1F6' }, // Porcelain Blue
  { bg: '#5C2418', accent: '#E8B87A', ink: '#F6ECE2' }, // Cinnabar Umber
  { bg: '#472E36', accent: '#E3B7C2', ink: '#FAF2F3' }, // Sakura Dusk
];

/** 文件名不当标题：去掉扩展名/下划线/连字符堆叠，排版成书名样子。 */
export function cleanCoverTitle(raw: string): string {
  const cleaned = (raw || '')
    .replace(/\.(pdf|epub|txt|md|mobi|azw3)$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || 'ONE';
}

export function hashTitle(title: string): number {
  let h = 0;
  for (let i = 0; i < title.length; i += 1) {
    h = (h * 31 + title.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export interface BookCoverProps {
  src?: string;
  title: string;
  author?: string;
  language?: string;
  year?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'hero';
  progress?: number;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<BookCoverProps['size']>, string> = {
  xs: 'w-10 h-[58px] rounded-[4px]',
  sm: 'w-14 h-[82px] rounded-[5px]',
  md: 'w-28 h-[164px] rounded-[6px]',
  lg: 'w-36 h-[212px] rounded-[7px]',
  hero: 'w-32 h-[188px] sm:w-40 sm:h-[234px] rounded-[8px]',
};

export const BookCover: React.FC<BookCoverProps> = ({
  src,
  title,
  author,
  language,
  size = 'md',
  progress,
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);
  useEffect(() => {
    setImgError(false);
  }, [src]);
  const hasRealCover = Boolean(src && src.trim() && !imgError);
  const displayAuthor = normalizeLibraryAuthor(author);
  const displayTitle = cleanCoverTitle(title);
  const palette = CLOTH_PALETTES[hashTitle(displayTitle) % CLOTH_PALETTES.length];
  const rtl = isBookRtl({ language: language || '', title, description: '' });
  const pct = typeof progress === 'number' && progress > 0 ? Math.min(100, Math.max(0, Math.round(progress))) : 0;

  return (
    <div
      className={`relative overflow-hidden select-none shrink-0 bg-[var(--i2-surface-elevated)] dark:bg-[var(--i2-fill-secondary)] ${SIZE_CLASSES[size]} ${className}`}
      style={{
        boxShadow: '0 10px 26px rgba(20, 18, 14, 0.13), 0 2px 6px rgba(20, 18, 14, 0.08)',
      }}
    >
      {hasRealCover ? (
        <img
          src={src}
          alt={title}
          loading="lazy"
          decoding="async"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
        />
      ) : (
        <div
          dir={rtl ? 'rtl' : 'ltr'}
          className="w-full h-full flex flex-col justify-between p-2.5 sm:p-3"
          style={{ backgroundColor: palette.bg, color: palette.ink }}
        >
          <div className="w-full border-t pt-1.5" style={{ borderColor: `${palette.accent}55` }}>
            <div
              className="line-clamp-3 font-medium leading-snug"
              style={{
                fontFamily: rtl
                  ? '"Amiri", "Noto Naskh Arabic", serif'
                  : '"Noto Serif SC", "New York", Georgia, serif',
                fontSize: size === 'xs' ? '8px' : size === 'sm' ? '9px' : size === 'hero' ? '14px' : '12px',
              }}
            >
              {title}
            </div>
          </div>
          {size !== 'xs' && displayAuthor && (
            <div
              className="truncate opacity-75"
              style={{
                fontSize: size === 'sm' ? '8px' : '10px',
                color: palette.accent,
              }}
            >
              {displayAuthor}
            </div>
          )}
        </div>
      )}

      {/* Subtle book-spine crease for tactile Apple Books realism */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-[6px]"
        style={{
          background: 'linear-gradient(90deg, rgba(0,0,0,0.22) 0%, rgba(255,255,255,0.14) 55%, rgba(0,0,0,0) 100%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-black/10 dark:ring-white/10"
      />

      {pct > 0 && size !== 'xs' && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-black/25">
          <div className="h-full bg-[var(--i2-seal)]" style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
};

export interface LibraryBookCardProps {
  book: Book;
  progress?: number;
  isFavorite?: boolean;
  isSelected?: boolean;
  isOfflineCached?: boolean;
  isDownloading?: boolean;
  locale?: 'zh' | 'en' | 'ar';
  onSelect: () => void;
  onQuickRead?: () => void;
  onCloudAction?: (e: React.MouseEvent) => void;
  onToggleFavorite?: (e: React.MouseEvent) => void;
}

export const LibraryBookCard: React.FC<LibraryBookCardProps> = ({
  book,
  progress = 0,
  isFavorite = false,
  isSelected = false,
  isOfflineCached = false,
  isDownloading = false,
  locale = 'zh',
  onSelect,
  onQuickRead,
  onCloudAction,
  onToggleFavorite,
}) => {
  const rtl = isBookRtl(book);
  const displayAuthor = normalizeLibraryAuthor(book.author);
  const fmt = formatBookFormat(book);
  const pct = Math.min(100, Math.max(0, Math.round(progress)));
  const pages = typeof book.pageCount === 'number' && book.pageCount > 0 ? book.pageCount : 0;

  const badgeLabel =
    pct >= 99
      ? locale === 'en' ? 'Finished' : locale === 'ar' ? 'مكتمل' : '已读完'
      : pct > 0
        ? `${pct}%`
        : locale === 'en' ? 'NEW' : locale === 'ar' ? 'جديد' : '新增';

  const badgeClass =
    pct >= 99
      ? 'bg-[#256D46] text-white'
      : pct > 0
        ? 'bg-[#9B5B2E] text-white'
        : 'bg-[#1D4ED8] dark:bg-[#2563EB] text-white';

  const pagesLabel = pages > 0
    ? locale === 'en'
      ? `${pages} pp.`
      : locale === 'ar'
        ? `${pages} صفحة`
        : `${pages} 页`
    : '';

  return (
    <div
      role="button"
      tabIndex={0}
      title={`${book.title}${displayAuthor ? ` · ${displayAuthor}` : ''}`}
      aria-label={`${book.title}${displayAuthor ? ` — ${displayAuthor}` : ''}`}
      onClick={() => (onQuickRead ? onQuickRead() : onSelect())}
      onContextMenu={(e) => {
        e.preventDefault();
        onSelect();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (onQuickRead) onQuickRead();
          else onSelect();
        }
      }}
      className={`group flex flex-col text-left cursor-pointer rounded-2xl p-2 -m-2 transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 ${
        isSelected
          ? 'bg-black/[0.04] dark:bg-white/[0.07]'
          : 'hover:bg-black/[0.025] dark:hover:bg-white/[0.04]'
      }`}
    >
      {/* Tactile macOS Apple Books 2:3 Cover */}
      <div className="relative w-full aspect-[2/3]">
        <BookCover
          src={book.coverImage}
          title={book.title}
          author={displayAuthor}
          language={book.language}
          progress={pct}
          className="!w-full !h-full !rounded-[5px] transition-transform duration-200 group-hover:-translate-y-1"
        />
        {onToggleFavorite && (
          <button
            type="button"
            onClick={onToggleFavorite}
            aria-label={isFavorite ? 'Remove favorite' : 'Add favorite'}
            className={`absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md transition-opacity ${
              isFavorite
                ? 'opacity-100 bg-black/50 text-[#F5C04F]'
                : 'opacity-0 group-hover:opacity-100 focus:opacity-100 bg-black/40 text-white/90 hover:bg-black/60'
            }`}
          >
            <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
          </button>
        )}
      </div>

      {/* Exact macOS Apple Books Action Row directly beneath cover */}
      <div className="mt-2.5 flex items-center justify-between gap-2 px-0.5">
        <span className={`inline-flex items-center px-2 py-[2px] rounded-full text-[10.5px] font-semibold tracking-tight leading-tight tabular-nums ${badgeClass}`}>
          {badgeLabel}
        </span>
        <div className="flex items-center gap-0.5 text-[#75716B] dark:text-[#9A948A]">
          {onCloudAction && (
            <button
              type="button"
              onClick={onCloudAction}
              disabled={isDownloading}
              aria-label={isOfflineCached ? 'Saved offline' : 'Download offline'}
              title={isOfflineCached ? (locale === 'en' ? 'Saved offline' : '已离线保存') : (locale === 'en' ? 'Save offline' : '下载离线全本')}
              className="w-6 h-6 rounded-full flex items-center justify-center hover:bg-black/[0.06] dark:hover:bg-white/[0.10] transition-colors disabled:opacity-60"
            >
              {isDownloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
              ) : isOfflineCached ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#256D46]" />
              ) : (
                <CloudDownload className="w-3.5 h-3.5" />
              )}
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect();
            }}
            aria-label={`${book.title} 详情`}
            title={locale === 'en' ? 'Book Details' : locale === 'ar' ? 'تفاصيل الكتاب' : '查看详情与目录'}
            className="w-6 h-6 rounded-full flex items-center justify-center hover:bg-black/[0.06] dark:hover:bg-white/[0.10] transition-colors"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Complete Book Title + Author & Verified Page Count */}
      <div dir={rtl ? 'rtl' : 'ltr'} className="mt-1.5 px-0.5 min-w-0 w-full space-y-0.5">
        <h3
          className="text-[13.5px] font-semibold leading-snug text-[#1C1B19] dark:text-[#F2EFE8] line-clamp-2"
          style={{
            fontFamily: rtl
              ? '"Amiri", "Noto Naskh Arabic", serif'
              : '"PingFang SC", "Noto Sans CJK SC", -apple-system, sans-serif',
          }}
        >
          {book.title}
        </h3>
        <div className="text-[11.5px] text-[#7A756D] dark:text-[#9A948B] truncate tabular-nums">
          {[displayAuthor, pagesLabel, fmt === 'PDF' ? 'PDF' : ''].filter(Boolean).join(' · ')}
        </div>
      </div>
    </div>
  );
};

export interface AppleGalleryBookCardProps {
  title: string;
  author?: string;
  coverImage?: string;
  language?: string;
  pageCount?: number;
  format?: string;
  sourceName?: string;
  isOpening?: boolean;
  isDownloading?: boolean;
  isInShelf?: boolean;
  locale?: 'zh' | 'en' | 'ar';
  onOpen: () => void;
  onCloudDownload: (e: React.MouseEvent) => void;
  onInspect: (e: React.MouseEvent) => void;
}

export const AppleGalleryBookCard: React.FC<AppleGalleryBookCardProps> = ({
  title,
  author,
  coverImage,
  language,
  pageCount,
  format,
  sourceName,
  isOpening = false,
  isDownloading = false,
  isInShelf = false,
  locale = 'zh',
  onOpen,
  onCloudDownload,
  onInspect,
}) => {
  const displayAuthor = normalizeLibraryAuthor(author);
  const rtl = language === 'ar' || /[\u0600-\u06FF]/.test(title);
  const pages = typeof pageCount === 'number' && pageCount > 0 ? pageCount : 0;
  const pagesText =
    pages > 0
      ? locale === 'en'
        ? `${pages} pp.`
        : locale === 'ar'
          ? `${pages} صفحة`
          : `${pages} 页`
      : '';

  const badgeText = isInShelf
    ? locale === 'en' ? 'In Library' : locale === 'ar' ? 'في المكتبة' : '在书架'
    : locale === 'en' ? 'NEW' : locale === 'ar' ? 'جديد' : '新增';

  return (
    <div
      role="button"
      tabIndex={0}
      title={`${title}${displayAuthor ? ` · ${displayAuthor}` : ''}`}
      aria-label={`${title}${displayAuthor ? ` — ${displayAuthor}` : ''}`}
      onClick={() => {
        if (!isOpening) onOpen();
      }}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !isOpening) {
          e.preventDefault();
          onOpen();
        }
      }}
      className={`group flex flex-col text-left cursor-pointer rounded-2xl p-2 -m-2 transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 hover:bg-black/[0.025] dark:hover:bg-white/[0.04] ${
        isOpening ? 'opacity-80 pointer-events-none' : ''
      }`}
    >
      {/* Tactile 2:3 Cover */}
      <div className="relative w-full aspect-[2/3]">
        <BookCover
          src={coverImage}
          title={title}
          author={displayAuthor}
          language={language}
          className="!w-full !h-full !rounded-[5px] transition-transform duration-200 group-hover:-translate-y-1"
        />
        {isOpening && (
          <div className="absolute inset-0 rounded-[5px] bg-black/45 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1.5 text-white">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span className="text-[11px] font-medium">
              {locale === 'en' ? 'Opening full book…' : locale === 'ar' ? 'جارٍ فتح الكتاب…' : '正在导入全本…'}
            </span>
          </div>
        )}
      </div>

      {/* Exact macOS Apple Books Action Row */}
      <div className="mt-2.5 flex items-center justify-between gap-2 px-0.5">
        <span
          className={`inline-flex items-center px-2 py-[2px] rounded-full text-[10.5px] font-semibold tracking-tight leading-tight ${
            isInShelf
              ? 'bg-[#256D46] text-white'
              : 'bg-[#1D4ED8] dark:bg-[#2563EB] text-white'
          }`}
        >
          {badgeText}
        </span>
        <div className="flex items-center gap-0.5 text-[#75716B] dark:text-[#9A948A]">
          <button
            type="button"
            onClick={onCloudDownload}
            disabled={isDownloading || isInShelf}
            aria-label={isInShelf ? 'Already in shelf' : 'Download full book to shelf'}
            title={
              isInShelf
                ? (locale === 'en' ? 'Saved to shelf' : '已加入书架')
                : (locale === 'en' ? 'Download full book to shelf' : '下载全本到书架')
            }
            className="w-6 h-6 rounded-full flex items-center justify-center hover:bg-black/[0.06] dark:hover:bg-white/[0.10] transition-colors disabled:opacity-75"
          >
            {isDownloading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
            ) : isInShelf ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#256D46]" />
            ) : (
              <CloudDownload className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onInspect}
            aria-label={`${title} 详情`}
            title={locale === 'en' ? 'Book Details' : locale === 'ar' ? 'تفاصيل الكتاب' : '查看书籍详情'}
            className="w-6 h-6 rounded-full flex items-center justify-center hover:bg-black/[0.06] dark:hover:bg-white/[0.10] transition-colors"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Full Title + Author & Real Page Count */}
      <div dir={rtl ? 'rtl' : 'ltr'} className="mt-1.5 px-0.5 min-w-0 w-full space-y-0.5">
        <h3
          className="text-[13.5px] font-semibold leading-snug text-[#1C1B19] dark:text-[#F2EFE8] line-clamp-2"
          style={{
            fontFamily: rtl
              ? '"Amiri", "Noto Naskh Arabic", serif'
              : '"PingFang SC", "Noto Sans CJK SC", -apple-system, sans-serif',
          }}
        >
          {title}
        </h3>
        <div className="text-[11.5px] text-[#7A756D] dark:text-[#9A948B] truncate tabular-nums">
          {[displayAuthor, pagesText, format === 'PDF' ? 'PDF' : '', sourceName?.trim() || ''].filter(Boolean).join(' · ')}
        </div>
      </div>
    </div>
  );
};
