// ONE Library — rebuilt views (2026-11-29, Apple Books standard).
// Read Now / My Library / Book Details progress block. Data and actions stay
// in DigitalLibrary; these components are presentation only.

import React, { useMemo, useState } from 'react';
import { BookOpen, ChevronRight, LayoutGrid, List, Search, Upload } from 'lucide-react';
import type { Book, BookshelfStatus, BookShelfItem } from '../../../types/index.ts';
import { BookCard, BookCoverThumb } from '../DigitalLibrary.tsx';
import { CoverFlow, Skeleton, SwipeRow } from '../../ui/interactions.tsx';

export interface ContinueItem {
  key: string;
  title: string;
  author?: string;
  coverImage?: string;
  progressPct: number;
  subtitle: string;
  book?: Book;
  sourceUrl?: string;
}

type ShelfEntry = BookShelfItem & { book: Book };

const sectionTitleCls = 'font-serif text-[19px] font-semibold tracking-tight text-[var(--color-one-text)]';
const mutedCls = 'text-[var(--color-one-text-muted)]';

/* -------------------------------------------------------------------------- */
/* Read Now (home)                                                             */
/* -------------------------------------------------------------------------- */

export const ReadNowSection: React.FC<{
  continueItems: ContinueItem[];
  recentBooks: Book[];
  libraryBooks: Book[];
  /** Library 2.0 home sections (all derived from real user data). */
  favoriteBooks?: Book[];
  historyBooks?: Book[];
  recommendedBooks?: Book[];
  onOpenBook: (book: Book) => void;
  onOpenDetail: (book: Book) => void;
  onImport: () => void;
  onSeeAllLibrary: () => void;
  isZh: boolean;
}> = ({ continueItems, recentBooks, libraryBooks, favoriteBooks = [], historyBooks = [], recommendedBooks = [], onOpenBook, onOpenDetail, onImport, onSeeAllLibrary, isZh }) => {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-4 pt-2 sm:px-6 xl:max-w-6xl">
      {/* Interactions 36 · 07 Skeleton：书架数据未到时的骨架占位 */}
      {continueItems.length === 0 && recentBooks.length === 0 && libraryBooks.length === 0 && (
        <section className="mb-10" aria-hidden="true">
          <Skeleton className="mb-4 h-6 w-32" />
          <div className="grid grid-cols-3 gap-x-4 gap-y-6 sm:grid-cols-4 md:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i}><Skeleton className="aspect-[3/4] w-full" /><Skeleton className="mt-2 h-3 w-4/5" /><Skeleton className="mt-1.5 h-3 w-3/5" /></div>
            ))}
          </div>
        </section>
      )}
      {/* Continue Reading */}
      {continueItems.length > 0 && (
        <section className="mb-10">
          <h2 className={`${sectionTitleCls} mb-4`}>{isZh ? '继续阅读' : 'Continue Reading'}</h2>
          {/* Interactions 36 · 15 Cover Flow：继续阅读封面流（居中放大、两侧倾斜） */}
          <CoverFlow>
            {continueItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => item.book && onOpenBook(item.book)}
                className="group w-[240px] shrink-0 cursor-pointer text-left sm:w-[280px]"
              >
                <div className="flex gap-3.5 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-elevated)] p-3.5 transition group-hover:-translate-y-0.5">
                  <BookCoverThumb src={item.coverImage} title={item.title} author={item.author} size="sm" />
                  <div className="min-w-0 flex-1">
                    <h3 className="line-clamp-2 font-serif text-[14px] font-semibold leading-snug text-[var(--color-one-text)]">
                      {item.title}
                    </h3>
                    {item.author && <p className={`mt-0.5 line-clamp-1 text-[11.5px] ${mutedCls}`}>{item.author}</p>}
                    <div className="mt-2.5 h-[3px] w-full overflow-hidden rounded-full bg-[var(--color-one-border)]">
                      <div
                        className="h-full rounded-full bg-[var(--color-one-accent)]"
                        style={{ width: `${Math.max(0, Math.min(100, item.progressPct))}%` }}
                      />
                    </div>
                    <p className={`mt-1.5 text-[11px] tabular-nums ${mutedCls}`}>{item.subtitle}</p>
                  </div>
                </div>
              </button>
            ))}
          </CoverFlow>
        </section>
      )}

      {/* Recently Imported */}
      {recentBooks.length > 0 && (
        <section className="mb-10">
          <h2 className={`${sectionTitleCls} mb-4`}>{isZh ? '最近导入' : 'Recently Imported'}</h2>
          <div className="grid grid-cols-3 gap-x-4 gap-y-6 sm:grid-cols-4 md:grid-cols-6">
            {recentBooks.slice(0, 6).map((book) => (
              <BookCard
                key={book.id}
                book={book}
                onClick={() => onOpenDetail(book)}
                onQuickRead={() => onOpenBook(book)}
              />
            ))}
          </div>
        </section>
      )}

      {/* My Favorites (Library 2.0) */}
      {favoriteBooks.length > 0 && (
        <section className="mb-10">
          <h2 className={`${sectionTitleCls} mb-4`}>{isZh ? '我的收藏' : 'My Favorites'}</h2>
          <div className="grid grid-cols-3 gap-x-4 gap-y-6 sm:grid-cols-4 md:grid-cols-6">
            {favoriteBooks.slice(0, 6).map((book) => (
              <BookCard
                key={book.id}
                book={book}
                onClick={() => onOpenDetail(book)}
                onQuickRead={() => onOpenBook(book)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Reading History (Library 2.0) */}
      {historyBooks.length > 0 && (
        <section className="mb-10">
          <h2 className={`${sectionTitleCls} mb-4`}>{isZh ? '阅读历史' : 'Reading History'}</h2>
          <div className="grid grid-cols-3 gap-x-4 gap-y-6 sm:grid-cols-4 md:grid-cols-6">
            {historyBooks.slice(0, 6).map((book) => (
              <BookCard
                key={book.id}
                book={book}
                onClick={() => onOpenDetail(book)}
                onQuickRead={() => onOpenBook(book)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Recommended for You (Library 2.0 — scored from the reader's own shelf) */}
      {recommendedBooks.length > 0 && (
        <section className="mb-10">
          <h2 className={`${sectionTitleCls} mb-1`}>{isZh ? '为你推荐' : 'Recommended for You'}</h2>
          <p className={`mb-4 text-[12.5px] ${mutedCls}`}>
            {isZh ? '按你书架的分类与语言，从馆藏中挑选。' : 'Picked from the catalogue by your shelf’s categories and languages.'}
          </p>
          <div className="grid grid-cols-3 gap-x-4 gap-y-6 sm:grid-cols-4 md:grid-cols-6">
            {recommendedBooks.slice(0, 6).map((book) => (
              <BookCard
                key={book.id}
                book={book}
                onClick={() => onOpenDetail(book)}
                onQuickRead={() => onOpenBook(book)}
              />
            ))}
          </div>
        </section>
      )}

      {/* My Library preview */}
      <section className="mb-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className={sectionTitleCls}>{isZh ? '我的书库' : 'My Library'}</h2>
          <button
            type="button"
            onClick={onSeeAllLibrary}
            className="flex cursor-pointer items-center gap-0.5 text-[13px] font-medium text-[var(--color-one-accent)] hover:underline"
          >
            {isZh ? '查看全部' : 'See All'} <ChevronRight className="h-4 w-4" />
          </button>
        </div>
        {libraryBooks.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--color-one-border-strong)] px-6 py-10 text-center">
            <p className={`text-[14px] ${mutedCls}`}>{isZh ? '书库还是空的，导入第一本书开始阅读。' : 'Your library is empty. Import your first book.'}</p>
            <button
              type="button"
              onClick={onImport}
              className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-full bg-[var(--color-one-accent)] px-5 py-2.5 text-[13.5px] font-medium text-[#FFF8F0] transition hover:opacity-90"
            >
              <Upload className="h-4 w-4" /> {isZh ? '导入书籍' : 'Import Books'}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-x-4 gap-y-6 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
            {libraryBooks.slice(0, 12).map((book) => (
              <BookCard
                key={book.id}
                book={book}
                onClick={() => onOpenDetail(book)}
                onQuickRead={() => onOpenBook(book)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* My Library (shelf)                                                          */
/* -------------------------------------------------------------------------- */

type ShelfSort = 'recent' | 'title' | 'progress';

export const MyLibraryView: React.FC<{
  items: ShelfEntry[];
  tabs: { id: BookshelfStatus | 'all'; label: string }[];
  activeTab: BookshelfStatus | 'all';
  onTabChange: (tab: BookshelfStatus | 'all') => void;
  onOpenBook: (book: Book) => void;
  onOpenDetail: (book: Book) => void;
  onImport: () => void;
  getPdfUrl: (book: Book) => string | null | undefined;
  isZh: boolean;
}> = ({ items, tabs, activeTab, onTabChange, onOpenBook, onOpenDetail, onImport, getPdfUrl, isZh }) => {
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const [sort, setSort] = useState<ShelfSort>('recent');
  const [query, setQuery] = useState('');
  const [langFilter, setLangFilter] = useState<string>('all');

  const languages = useMemo(() => {
    const set = new Set<string>();
    for (const i of items) if (i.book.language) set.add(i.book.language);
    return ['all', ...Array.from(set)];
  }, [items]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = items.filter((i) => {
      if (langFilter !== 'all' && i.book.language !== langFilter) return false;
      if (!q) return true;
      return `${i.book.title} ${i.book.author}`.toLowerCase().includes(q);
    });
    list = [...list];
    if (sort === 'title') list.sort((a, b) => a.book.title.localeCompare(b.book.title, 'zh'));
    else if (sort === 'progress') list.sort((a, b) => (b.progress || 0) - (a.progress || 0));
    else list.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return list;
  }, [items, query, langFilter, sort]);

  return (
    <div className="relative z-10 mx-auto w-full max-w-6xl px-4 py-8 sm:px-8">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-[26px] font-semibold tracking-tight text-[var(--color-one-text)]">
          {isZh ? '我的书库' : 'My Library'}
        </h1>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-full border border-[var(--color-one-border)] bg-[var(--color-one-surface-elevated)] px-3 py-1.5">
            <Search className="h-3.5 w-3.5 text-[var(--color-one-text-dim)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isZh ? '搜索书库…' : 'Search library…'}
              className="w-32 bg-transparent text-[13px] text-[var(--color-one-text)] outline-none placeholder:text-[var(--color-one-text-dim)] sm:w-44"
            />
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as ShelfSort)}
            aria-label={isZh ? '排序' : 'Sort'}
            className="cursor-pointer rounded-full border border-[var(--color-one-border)] bg-[var(--color-one-surface-elevated)] px-3 py-1.5 text-[12.5px] text-[var(--color-one-text)] outline-none"
          >
            <option value="recent">{isZh ? '最近阅读' : 'Recent'}</option>
            <option value="title">{isZh ? '书名' : 'Title'}</option>
            <option value="progress">{isZh ? '阅读进度' : 'Progress'}</option>
          </select>
          <div className="flex overflow-hidden rounded-full border border-[var(--color-one-border)]">
            <button
              type="button"
              onClick={() => setLayout('grid')}
              aria-label={isZh ? '网格视图' : 'Grid view'}
              className="flex h-8 w-9 cursor-pointer items-center justify-center"
              style={{ backgroundColor: layout === 'grid' ? 'var(--color-one-accent-soft)' : 'transparent', color: layout === 'grid' ? 'var(--color-one-accent)' : 'var(--color-one-text-muted)' }}
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setLayout('list')}
              aria-label={isZh ? '列表视图' : 'List view'}
              className="flex h-8 w-9 cursor-pointer items-center justify-center"
              style={{ backgroundColor: layout === 'list' ? 'var(--color-one-accent-soft)' : 'transparent', color: layout === 'list' ? 'var(--color-one-accent)' : 'var(--color-one-text-muted)' }}
            >
              <List className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-one-border)] pb-3">
        <div className="flex items-center gap-5 overflow-x-auto text-xs no-scrollbar">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={`relative shrink-0 cursor-pointer pb-1 font-medium whitespace-nowrap transition-colors ${
                activeTab === tab.id
                  ? 'text-[var(--color-one-text)]'
                  : 'text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]'
              }`}
            >
              {tab.label}
              {activeTab === tab.id && <span className="absolute inset-x-0 -bottom-[13px] h-[2px] bg-[var(--color-one-accent)]" />}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {languages.length > 2 && (
            <select
              value={langFilter}
              onChange={(e) => setLangFilter(e.target.value)}
              aria-label={isZh ? '语言筛选' : 'Language filter'}
              className="cursor-pointer rounded-full border border-[var(--color-one-border)] bg-transparent px-2.5 py-1 text-[12px] text-[var(--color-one-text-muted)] outline-none"
            >
              {languages.map((l) => (
                <option key={l} value={l}>
                  {l === 'all' ? (isZh ? '全部语言' : 'All languages') : l.toUpperCase()}
                </option>
              ))}
            </select>
          )}
          <span className="font-mono text-[11px] tabular-nums text-[var(--color-one-text-dim)]">
            {visible.length} {isZh ? '本' : 'books'}
          </span>
        </div>
      </div>

      {layout === 'grid' ? (
        <div className="grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          <button type="button" onClick={onImport} className="group flex w-full cursor-pointer flex-col text-left focus-visible:outline-none">
            <div className="flex aspect-[2/3] w-full flex-col items-center justify-center gap-2.5 rounded-[10px] border border-dashed border-[var(--color-one-border-strong)] bg-[var(--color-one-surface-soft)] p-4 text-center transition group-hover:-translate-y-0.5 group-hover:border-[var(--color-one-accent)]">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]">
                <Upload className="h-4 w-4" />
              </div>
              <div className="text-xs font-medium text-[var(--color-one-text)]">{isZh ? '导入书籍' : 'Import Books'}</div>
              <div className="text-[11px] leading-relaxed text-[var(--color-one-text-dim)]">
                {isZh ? '可多选 · EPUB / PDF' : 'Multi-select · EPUB / PDF'}
              </div>
            </div>
            <span className="mt-2.5 text-[13px] font-medium text-[var(--color-one-accent)]">+ {isZh ? '添加书籍' : 'Add Books'}</span>
          </button>
          {visible.map((item) => (
            <BookCard
              key={item.id}
              book={item.book}
              progress={item.progress}
              onClick={() => onOpenDetail(item.book)}
              onQuickRead={() => onOpenBook(item.book)}
            />
          ))}
        </div>
      ) : (
        <div className="flex flex-col divide-y divide-[var(--color-one-border)]">
          {visible.map((item) => {
            const pdfUrl = getPdfUrl(item.book);
            return (
              /* Interactions 36 · 16 Swipe Actions：书架列表左滑快捷操作 */
              <SwipeRow key={item.id} actions={[
                { label: isZh ? '阅读' : 'Read', color: '#B8381F', onClick: () => onOpenBook(item.book) },
                { label: isZh ? '详情' : 'Detail', color: '#4A4F57', onClick: () => onOpenDetail(item.book) },
              ]}>
              <div className="flex items-center gap-4 py-3.5">
                <button type="button" onClick={() => onOpenDetail(item.book)} className="shrink-0 cursor-pointer" aria-label={item.book.title}>
                  <BookCoverThumb src={item.book.coverImage} title={item.book.title} author={item.book.author} size="sm" />
                </button>
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => onOpenDetail(item.book)} className="block w-full cursor-pointer text-left">
                    <h3 className="line-clamp-1 font-serif text-[15px] font-semibold text-[var(--color-one-text)]">{item.book.title}</h3>
                    <p className={`mt-0.5 line-clamp-1 text-[12px] ${mutedCls}`}>{item.book.author}</p>
                  </button>
                  {item.progress > 0 && (
                    <div className="mt-2 flex items-center gap-2">
                      <div className="h-[3px] w-40 overflow-hidden rounded-full bg-[var(--color-one-border)]">
                        <div className="h-full bg-[var(--color-one-accent)]" style={{ width: `${Math.min(100, item.progress)}%` }} />
                      </div>
                      <span className={`text-[11px] tabular-nums ${mutedCls}`}>
                        {item.lastReadPage ? `${isZh ? '第' : 'p.'} ${item.lastReadPage} · ` : ''}{item.progress}%
                      </span>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onOpenBook(item.book)}
                  className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--color-one-accent)] px-4 py-2 text-[12.5px] font-medium text-[#FFF8F0] transition hover:opacity-90"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  {item.progress > 0 ? (isZh ? '继续' : 'Continue') : isZh ? '阅读' : 'Read'}
                </button>
                {pdfUrl && (
                  <a
                    href={pdfUrl.includes('?') ? `${pdfUrl}&download=1` : `${pdfUrl}?download=1&filename=${encodeURIComponent(item.book.title)}`}
                    download
                    className={`shrink-0 text-[11.5px] ${mutedCls} hover:text-[var(--color-one-text)]`}
                    title={isZh ? '下载原始 PDF' : 'Download original PDF'}
                  >
                    {isZh ? '原件 ↓' : 'Original ↓'}
                  </a>
                )}
              </div>
              </SwipeRow>
            );
          })}
          {visible.length === 0 && (
            <p className={`py-10 text-center text-[13.5px] ${mutedCls}`}>
              {isZh ? '没有符合条件的书。' : 'No books match.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Book Details — progress block (inserted into existing detail view)          */
/* -------------------------------------------------------------------------- */

export const BookProgressBlock: React.FC<{
  book: Book;
  progress: number;
  lastReadPage?: number;
  totalPages?: number;
  isZh: boolean;
}> = ({ book, progress, lastReadPage, totalPages, isZh }) => {
  const chapterCount = book.chapters?.length || 0;
  const totalChars = book.totalChars || book.chapters?.reduce((acc, c) => acc + (c.content?.length || 0), 0) || 0;
  const estPages = totalPages || (totalChars > 0 ? Math.max(1, Math.round(totalChars / 380)) : 0);
  if (progress <= 0 && chapterCount === 0 && estPages === 0) return null;
  return (
    <div className="mt-5 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] p-4">
      <div className="flex items-center justify-between text-[12px]">
        <span className="font-medium text-[var(--color-one-text)]">{isZh ? '阅读进度' : 'Reading Progress'}</span>
        <span className={`tabular-nums ${mutedCls}`}>
          {progress > 0
            ? `${lastReadPage ? `${isZh ? '第' : 'p.'} ${lastReadPage}${estPages ? `/${estPages}` : ''} · ` : ''}${progress}%`
            : isZh
              ? '尚未开始'
              : 'Not started'}
        </span>
      </div>
      <div className="mt-2.5 h-[4px] w-full overflow-hidden rounded-full bg-[var(--color-one-border)]">
        <div className="h-full w-full origin-left rounded-full bg-[var(--color-one-accent)] transition-transform duration-300" style={{ transform: `scaleX(${Math.max(0, Math.min(100, progress)) / 100})` }} />
      </div>
      <div className={`mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] ${mutedCls}`}>
        {chapterCount > 0 && <span>{chapterCount} {isZh ? '章' : 'chapters'}</span>}
        {estPages > 0 && <span>{isZh ? '约' : '≈'} {estPages} {isZh ? '页' : 'pages'}</span>}
        {book.estimatedMinutes ? <span>{isZh ? '约' : '≈'} {book.estimatedMinutes} {isZh ? '分钟' : 'min'}</span> : null}
        {book.language && <span>{book.language.toUpperCase()}</span>}
      </div>
    </div>
  );
};
