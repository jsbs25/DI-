import React, { useEffect, useState } from 'react';
import type { Language } from '../../types/index.ts';
import { listRecentReadingHistory } from '../../utils/readerPreferences.ts';
import { extractBookIdFromProgressKey } from '../../utils/readingSessionSummary.ts';
import { loadDailyReadingGoalState } from '../library/one/libraryStorage.ts';

// 首页阅读区采用二维编辑式书目排版，不挂载 Three.js 书架。
// 仍读取真实个人书架、最近阅读进度和书库共同使用的每日阅读目标。

type ShelfBook = {
  id: string;
  title: string;
  author?: string;
  cover?: string;
  pct: number;
  updatedAt: string;
  pages?: number;
};

type Props = {
  lang: Language;
  ownerId: string;
  pinkTheme?: boolean;
  onOpenBook?: (bookId: string) => void;
  onSelectTab: (tab: string) => void;
  proverb?: React.ReactNode;
};

export const HomeContinueWidget: React.FC<Props> = ({
  lang,
  ownerId,
  pinkTheme,
  onOpenBook,
  onSelectTab,
  proverb,
}) => {
  const isZh = lang !== 'en' && lang !== 'ar';
  const [all, setAll] = useState<ShelfBook[] | null>(null);
  const [order] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`one-bookshelf-order:${ownerId}`) || '[]');
      return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
    } catch {
      return [];
    }
  });
  const [goal, setGoal] = useState(() => loadDailyReadingGoalState(ownerId));

  useEffect(() => {
    setGoal(loadDailyReadingGoalState(ownerId));
    let alive = true;

    (async () => {
      const homeRes = await fetch('/api/library/home-shelf', { credentials: 'include' })
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null);

      if (!alive) return;

      const catalog: any[] = Array.isArray(homeRes?.books) ? homeRes.books : [];
      const historyPct = new Map<string, number>();

      listRecentReadingHistory(20, ownerId).forEach((record) => {
        const id = extractBookIdFromProgressKey(record.bookKey);
        if (id) historyPct.set(id, Number(record.progressPct || 0));
      });

      const seen = new Set<string>();
      const list: ShelfBook[] = [];

      for (const book of catalog) {
        const id = String(book.id || '');
        const title = String(book.title || '');
        const key = `${title.toLowerCase().replace(/\\s+/g, '')}|${String(book.author || '').toLowerCase().replace(/\\s+/g, '')}`;

        if (!id || !title || seen.has(key)) continue;
        seen.add(key);

        list.push({
          id,
          title,
          author: book.author ? String(book.author) : undefined,
          pages: Number(book.pageCount || book.totalPages || 0) || undefined,
          cover: book.coverImage || book.coverUrl || book.cover || undefined,
          pct: Math.min(100, Math.max(0, Math.round(Number(book.homeShelf?.progress || historyPct.get(id) || 0)))),
          updatedAt: String(book.homeShelf?.savedAt || ''),
        });

        if (list.length >= 20) break;
      }

      setAll(list);
    })();

    return () => {
      alive = false;
    };
  }, [ownerId]);

  const ordered = [...(all || [])].sort((a, b) => {
    const indexA = order.indexOf(a.id);
    const indexB = order.indexOf(b.id);
    if (indexA >= 0 || indexB >= 0) {
      return (indexA < 0 ? 999 : indexA) - (indexB < 0 ? 999 : indexB);
    }
    return b.updatedAt.localeCompare(a.updatedAt);
  });
  const visibleBooks = ordered.slice(0, 4);

  const goalSecs = Math.max(60, goal.goalMinutes * 60);
  const remainMin = Math.max(0, Math.ceil((goalSecs - goal.secondsToday) / 60));
  const ring = Math.min(1, goal.secondsToday / goalSecs);
  const circumference = 2 * Math.PI * 7;
  const open = (id: string) => (onOpenBook ? onOpenBook(id) : onSelectTab('library'));

  return (
    <div className={`one-home-reading-widget${pinkTheme ? ' one-home-reading-widget-pink' : ''}`} aria-label={isZh ? '继续阅读' : 'Continue reading'}>
      <div className="one-home-reading-widget-heading">
        <div>
          <span className="one-home-reading-widget-kicker">{isZh ? '你的书架' : lang === 'ar' ? 'رف كتبك' : 'YOUR SHELF'}</span>
          <h3>{isZh ? '继续阅读' : lang === 'ar' ? 'متابعة القراءة' : 'Continue reading'}</h3>
        </div>
        {proverb}
        <button type="button" className="one-home-section-link" onClick={() => onSelectTab('library')}>
          {isZh ? '全部书籍' : lang === 'ar' ? 'كل الكتب' : 'All books'}
        </button>
      </div>

      {all === null ? (
        <div className="one-home-books-grid" aria-hidden="true">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="one-home-book-skeleton">
              <span className="i2-skeleton" />
              <span className="i2-skeleton" />
            </div>
          ))}
        </div>
      ) : visibleBooks.length === 0 ? (
        <button type="button" onClick={() => onSelectTab('library')} className="one-home-empty-shelf">
          <span className="one-home-empty-shelf-mark" aria-hidden="true">＋</span>
          <span className="one-home-empty-shelf-title">
            {isZh ? '书架还空着' : lang === 'ar' ? 'رف كتبك فارغ' : 'Your shelf is empty'}
          </span>
          <span className="one-home-empty-shelf-copy">
            {isZh ? '去图书馆发现一本值得收藏的书。' : lang === 'ar' ? 'اكتشف كتابًا وأضفه إلى رفك.' : 'Discover a book and add it to your shelf.'}
          </span>
        </button>
      ) : (
        <div className="one-home-books-grid">
          {visibleBooks.map((book, index) => (
            <button
              key={book.id}
              type="button"
              className="one-home-book-item"
              onClick={() => open(book.id)}
              aria-label={isZh ? `继续阅读：${book.title}` : `Continue reading: ${book.title}`}
            >
              <span className="one-home-book-cover-wrap">
                {book.cover ? (
                  <img src={book.cover} alt="" loading="lazy" className="one-home-book-cover" />
                ) : (
                  <span className="one-home-book-cover-fallback" aria-hidden="true">
                    <span>ONE</span>
                    <span>{String(index + 1).padStart(2, '0')}</span>
                  </span>
                )}
                <span className="one-home-book-index">{String(index + 1).padStart(2, '0')}</span>
              </span>
              <span className="one-home-book-meta">
                <span className="one-home-book-title">{book.title}</span>
                <span className="one-home-book-author">{book.author || (isZh ? '作者未提供' : lang === 'ar' ? 'المؤلف غير متاح' : 'Author unavailable')}</span>
                <span className="one-home-book-progress">
                  <span><span style={{ width: `${book.pct}%` }} /></span>
                  <small>{book.pct}%</small>
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="one-home-reading-goal">
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="shrink-0 -rotate-90">
          <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeOpacity="0.22" strokeWidth="2.5" />
          <circle
            cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - ring)}
          />
        </svg>
        <span className="tabular-nums">
          {remainMin > 0
            ? isZh ? `距离今日阅读目标还有 ${remainMin} 分钟` : lang === 'ar' ? `تبقّى ${remainMin} دقيقة لهدف القراءة` : `${remainMin} min left to today's reading goal`
            : isZh ? '今日阅读目标已达成' : lang === 'ar' ? 'تحقق هدف القراءة اليوم' : 'Daily reading goal reached'}
        </span>
      </div>
    </div>
  );
};
