import React, { useState } from 'react';
import { Heart } from 'lucide-react';
import type { Book } from '../../../types/index.ts';
import { formatBookFormat, isBookRtl } from './libraryTypes.ts';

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
];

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
  const hasRealCover = Boolean(src && src.trim() && !imgError);
  const palette = CLOTH_PALETTES[hashTitle(title || 'ONE') % CLOTH_PALETTES.length];
  const rtl = isBookRtl({ language: language || '', title, description: '' });
  const pct = typeof progress === 'number' && progress > 0 ? Math.min(100, Math.max(0, Math.round(progress))) : 0;

  return (
    <div
      className={`relative overflow-hidden select-none shrink-0 bg-[var(--i2-surface-elevated)] dark:bg-[var(--i2-fill-secondary)] ${SIZE_CLASSES[size]} ${className}`}
      style={{
        boxShadow: '0 2px 8px rgba(24, 20, 14, 0.12), 0 1px 2px rgba(24, 20, 14, 0.08)',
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
          {size !== 'xs' && author && (
            <div
              className="truncate opacity-75"
              style={{
                fontSize: size === 'sm' ? '8px' : '10px',
                color: palette.accent,
              }}
            >
              {author}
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
  onSelect: () => void;
  onQuickRead?: () => void;
  onToggleFavorite?: (e: React.MouseEvent) => void;
}

export const LibraryBookCard: React.FC<LibraryBookCardProps> = ({
  book,
  progress = 0,
  isFavorite = false,
  isSelected = false,
  isOfflineCached = false,
  onSelect,
  onQuickRead,
  onToggleFavorite,
}) => {
  const rtl = isBookRtl(book);
  const fmt = formatBookFormat(book);
  const pct = Math.min(100, Math.max(0, Math.round(progress)));

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onDoubleClick={onQuickRead}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`group flex flex-col text-left cursor-pointer rounded-xl p-2 -m-2 transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-seal)]/50 ${
        isSelected
          ? 'bg-[var(--i2-fill-secondary)] dark:bg-[var(--i2-fill-secondary)]'
          : 'hover:bg-[var(--i2-surface-elevated)]/80 dark:hover:bg-[var(--i2-surface-elevated)]'
      }`}
    >
      <div className="relative w-full aspect-[2/3] mb-2.5">
        <BookCover
          src={book.coverImage}
          title={book.title}
          author={book.author}
          language={book.language}
          progress={pct}
          className="!w-full !h-full !rounded-[7px] transition-transform duration-200 group-hover:-translate-y-0.5"
        />
        {onToggleFavorite && (
          <button
            type="button"
            onClick={onToggleFavorite}
            aria-label={isFavorite ? 'Remove favorite' : 'Add favorite'}
            className={`absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center transition-opacity ${
              isFavorite
                ? 'opacity-100 bg-black/55 text-[var(--i2-warning)]'
                : 'opacity-0 group-hover:opacity-100 focus:opacity-100 bg-black/45 text-white/90 hover:bg-black/65'
            }`}
          >
            <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
          </button>
        )}
      </div>

      <div dir={rtl ? 'rtl' : 'ltr'} className="min-w-0">
        <h3
          className="text-[13.5px] font-medium leading-snug text-[var(--i2-text)] line-clamp-2"
          style={rtl ? { fontFamily: '"Amiri", "Noto Naskh Arabic", serif', fontSize: '15px' } : undefined}
        >
          {book.title}
        </h3>
        <p className="mt-0.5 text-[12px] text-[var(--i2-text-secondary)] truncate">
          {book.author || '—'}
        </p>
        <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[var(--i2-text-tertiary)]">
          <span>{pct > 0 ? `${pct}%` : fmt}</span>
          {isOfflineCached && <span className="text-[var(--i2-text-tertiary)] dark:text-[var(--i2-seal)]">• Offline</span>}
        </div>
      </div>
    </div>
  );
};
