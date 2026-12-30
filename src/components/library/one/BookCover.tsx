import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, CloudDownload, Heart, Loader2, MoreHorizontal } from 'lucide-react';
import type { Book } from '../../../types/index.ts';
import { formatBookFormat, isBookRtl } from './libraryTypes.ts';
import { normalizeLibraryAuthor } from './authorMetadata.ts';

/**
 * Museum rare-book cloth & leather bindings for typographic covers.
 * Warm archival earth & obsidian tones with antique champagne-gold foil (#C9A46B).
 * Zero blue, zero neon, zero gaudy gradients.
 */
export const CLOTH_PALETTES = [
  { bg: '#2B211C', accent: '#C9A46B', ink: '#F3ECE0' }, // Deep Espresso
  { bg: '#252422', accent: '#C9A46B', ink: '#F2ECE1' }, // Charcoal Linen
  { bg: '#213028', accent: '#C9A46B', ink: '#F0ECE2' }, // Botanical Pine
  { bg: '#452D24', accent: '#D4B483', ink: '#F6EFE4' }, // Terracotta Umber
  { bg: '#3B3228', accent: '#C9A46B', ink: '#F4EDE1' }, // Warm Walnut
  { bg: '#2E362F', accent: '#C9A46B', ink: '#F1EDE3' }, // Sage Folio
  { bg: '#4E241C', accent: '#D9B67E', ink: '#F7EFE5' }, // Cinnabar Umber
  { bg: '#2E2D2B', accent: '#C9A46B', ink: '#F0EAE0' }, // Smoked Slate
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
  const trimmedSrc = src?.trim() || '';
  const [imgError, setImgError] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setImgError(false);
    setImgLoaded(false);
    const el = imgRef.current;
    if (el && el.complete && trimmedSrc) {
      if (el.naturalWidth >= 60 && el.naturalHeight >= 80) {
        setImgLoaded(true);
      } else if (el.naturalWidth > 0 || el.naturalHeight > 0) {
        setImgError(true);
      }
    }
  }, [trimmedSrc]);

  const shouldTryImage = Boolean(trimmedSrc && !imgError);
  const displayAuthor = normalizeLibraryAuthor(author);
  const displayTitle = cleanCoverTitle(title);
  const palette = CLOTH_PALETTES[hashTitle(displayTitle) % CLOTH_PALETTES.length];
  const rtl = isBookRtl({ language: language || '', title, description: '' });
  const pct = typeof progress === 'number' && progress > 0 ? Math.min(100, Math.max(0, Math.round(progress))) : 0;

  return (
    <div
      className={`relative overflow-hidden select-none shrink-0 ${SIZE_CLASSES[size]} ${className}`}
      style={{
        backgroundColor: palette.bg,
        boxShadow: '0 16px 36px rgba(0, 0, 0, 0.45), 0 4px 10px rgba(0, 0, 0, 0.28)',
      }}
    >
      {/* Solid bespoke cloth/leather typographic base layer — always rendered underneath */}
      <div
        dir={rtl ? 'rtl' : 'ltr'}
        className="w-full h-full flex flex-col justify-between p-2.5 sm:p-3.5 relative"
        style={{
          backgroundColor: palette.bg,
          color: palette.ink,
          backgroundImage:
            'radial-gradient(ellipse 90% 70% at 65% 15%, rgba(201,164,107,0.09) 0%, rgba(0,0,0,0) 70%), linear-gradient(180deg, rgba(255,255,255,0.035) 0%, rgba(0,0,0,0.18) 100%)',
        }}
      >
        {/* Antique champagne-gold foil frame inset */}
        {size !== 'xs' && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-[5px] rounded-[2px] border"
            style={{ borderColor: `${palette.accent}2E` }}
          />
        )}

        <div
          className="relative z-10 w-full border-t pt-1.5"
          style={{ borderColor: `${palette.accent}66` }}
        >
          <div
            className="line-clamp-3 font-medium leading-snug tracking-[0.01em]"
            style={{
              fontFamily: rtl
                ? '"Amiri", "Noto Naskh Arabic", serif'
                : '"Noto Serif SC", "Cormorant Garamond", Georgia, serif',
              fontSize:
                size === 'xs'
                  ? '8px'
                  : size === 'sm'
                    ? '9.5px'
                    : size === 'hero'
                      ? '14.5px'
                      : size === 'lg'
                        ? '13px'
                        : '12px',
            }}
          >
            {displayTitle}
          </div>
        </div>

        {size !== 'xs' && (
          <div
            className="relative z-10 pt-1.5 border-t flex items-center justify-between gap-1"
            style={{ borderColor: `${palette.accent}38` }}
          >
            <div
              className="truncate tracking-[0.04em]"
              style={{
                fontSize: size === 'sm' ? '7.5px' : '9.5px',
                color: palette.accent,
                opacity: displayAuthor ? 0.88 : 0.55,
              }}
            >
              {displayAuthor || 'ONE ARCHIVE'}
            </div>
          </div>
        )}
      </div>

      {/* Real cover image overlay — only revealed once verified >= 60×80 */}
      {shouldTryImage && (
        <img
          ref={imgRef}
          src={trimmedSrc}
          alt={displayTitle}
          loading="lazy"
          decoding="async"
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth >= 60 && img.naturalHeight >= 80) {
              setImgLoaded(true);
            } else {
              setImgError(true);
            }
          }}
          onError={() => {
            setImgError(true);
            setImgLoaded(false);
          }}
          className={`absolute inset-0 z-10 w-full h-full object-cover transition-opacity duration-200 ${
            imgLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {/* Subtle vertical cloth-spine crease for rare-book realism */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 z-20 w-[7px]"
        style={{
          background:
            'linear-gradient(90deg, rgba(0,0,0,0.34) 0%, rgba(255,245,225,0.12) 48%, rgba(0,0,0,0.14) 72%, rgba(0,0,0,0) 100%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 rounded-[inherit] ring-1 ring-inset ring-white/[0.08]"
      />

      {/* Thin champagne-brass progress bar at bottom */}
      {pct > 0 && size !== 'xs' && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 h-[2.5px] bg-black/45">
          <div className="h-full bg-[var(--accent-brass)]" style={{ width: `${pct}%` }} />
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
      ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border border-[var(--accent-brass)]/30'
      : pct > 0
        ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] border border-transparent'
        : 'bg-[var(--bg-console)] text-[var(--ink-stone)] border border-[var(--hairline-strong)]';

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
      className={`group flex flex-col text-left cursor-pointer rounded-[8px] p-2.5 -m-2.5 transition-colors duration-150 outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-brass)] ${
        isSelected
          ? 'bg-[var(--i2-fill)] ring-1 ring-[var(--accent-brass)]/35'
          : 'hover:bg-[var(--i2-fill)]/70'
      }`}
    >
      {/* Tactile 2:3 Rare-Book Cover */}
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
            className={`absolute top-2 right-2 z-30 w-7 h-7 rounded-full flex items-center justify-center transition-opacity ${
              isFavorite
                ? 'opacity-100 bg-[#0C0B0A]/75 text-[var(--accent-brass)] border border-[var(--accent-brass)]/45'
                : 'opacity-0 group-hover:opacity-100 focus:opacity-100 bg-[#0C0B0A]/65 text-[var(--ink-primary)]/90 hover:bg-[#0C0B0A]/85'
            }`}
          >
            <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
          </button>
        )}
      </div>

      {/* Hairline Monograph Action Row */}
      <div className="mt-2.5 flex items-center justify-between gap-2 px-0.5">
        <span className={`inline-flex items-center px-2 py-[1.5px] rounded-[4px] text-[10px] font-medium tracking-[0.04em] leading-tight tabular-nums ${badgeClass}`}>
          {badgeLabel}
        </span>
        <div className="flex items-center gap-0.5 text-[var(--ink-stone)]">
          {onCloudAction && (
            <button
              type="button"
              onClick={onCloudAction}
              disabled={isDownloading}
              aria-label={isOfflineCached ? 'Saved offline' : 'Download offline'}
              title={isOfflineCached ? (locale === 'en' ? 'Saved offline' : '已离线保存') : (locale === 'en' ? 'Save offline' : '下载离线全本')}
              className="w-6 h-6 rounded-[5px] flex items-center justify-center hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] transition-colors disabled:opacity-60"
            >
              {isDownloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-brass)]" />
              ) : isOfflineCached ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent-brass)]" />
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
            className="w-6 h-6 rounded-[5px] flex items-center justify-center hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] transition-colors"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Complete Book Title + Author & Verified Page Count */}
      <div dir={rtl ? 'rtl' : 'ltr'} className="mt-1.5 px-0.5 min-w-0 w-full space-y-0.5">
        <h3
          className="text-[13.5px] font-medium leading-snug text-[var(--ink-primary)] line-clamp-2"
          style={{
            fontFamily: rtl
              ? '"Amiri", "Noto Naskh Arabic", serif'
              : '"Noto Serif SC", "Cormorant Garamond", Georgia, serif',
          }}
        >
          {book.title}
        </h3>
        <div className="text-[11.5px] text-[var(--ink-stone)] truncate tabular-nums">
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
  sourceName: _sourceName,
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
      className={`group flex flex-col text-left cursor-pointer rounded-[8px] p-2.5 -m-2.5 transition-colors duration-150 outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-brass)] hover:bg-[var(--i2-fill)]/70 ${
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
          <div className="absolute inset-0 z-30 rounded-[5px] bg-[#0C0B0A]/70 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1.5 text-[var(--ink-primary)]">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--accent-brass)]" />
            <span className="text-[11px] font-medium">
              {locale === 'en' ? 'Opening full book…' : locale === 'ar' ? 'جارٍ فتح الكتاب…' : '正在导入全本…'}
            </span>
          </div>
        )}
      </div>

      {/* Hairline Monograph Action Row */}
      <div className="mt-2.5 flex items-center justify-between gap-2 px-0.5">
        <span
          className={`inline-flex items-center px-2 py-[1.5px] rounded-[4px] text-[10px] font-medium tracking-[0.04em] leading-tight border ${
            isInShelf
              ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border-[var(--accent-brass)]/30'
              : 'bg-[var(--bg-console)] text-[var(--ink-stone)] border-[var(--hairline-strong)]'
          }`}
        >
          {badgeText}
        </span>
        <div className="flex items-center gap-0.5 text-[var(--ink-stone)]">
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
            className="w-6 h-6 rounded-[5px] flex items-center justify-center hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] transition-colors disabled:opacity-75"
          >
            {isDownloading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-brass)]" />
            ) : isInShelf ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent-brass)]" />
            ) : (
              <CloudDownload className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onInspect}
            aria-label={`${title} 详情`}
            title={locale === 'en' ? 'Book Details' : locale === 'ar' ? 'تفاصيل الكتاب' : '查看书籍详情'}
            className="w-6 h-6 rounded-[5px] flex items-center justify-center hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] transition-colors"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Full Title + Author & Real Page Count */}
      <div dir={rtl ? 'rtl' : 'ltr'} className="mt-1.5 px-0.5 min-w-0 w-full space-y-0.5">
        <h3
          className="text-[13.5px] font-medium leading-snug text-[var(--ink-primary)] line-clamp-2"
          style={{
            fontFamily: rtl
              ? '"Amiri", "Noto Naskh Arabic", serif'
              : '"Noto Serif SC", "Cormorant Garamond", Georgia, serif',
          }}
        >
          {title}
        </h3>
        <div className="text-[11.5px] text-[var(--ink-stone)] truncate tabular-nums">
          {[displayAuthor, pagesText, format === 'PDF' ? 'PDF' : ''].filter(Boolean).join(' · ')}
        </div>
      </div>
    </div>
  );
};
