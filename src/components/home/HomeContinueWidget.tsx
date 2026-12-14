import React, { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { listRecentReadingHistory } from '../../utils/readerPreferences.ts';
import { extractBookIdFromProgressKey } from '../../utils/readingSessionSummary.ts';
import { loadDailyReadingGoalState } from '../library/one/libraryStorage.ts';

// 主页「继续」小组件（2026-12-15 定版，苹果图书继续小组件样子）：
// 继续阅读两本书封面+书名+百分比，底部阅读目标进度。
// 真实数据：/api/library/books + /api/library/shelf + 本地阅读进度；
// 阅读目标走书库同一份 loadDailyReadingGoalState。没数据如实空状态，不编假。

type ContinueBook = { id: string; title: string; cover?: string; pct: number; updatedAt: string };

type Props = {
  lang: Language;
  ownerId: string;
  pinkTheme?: boolean;
  onOpenBook?: (bookId: string) => void;
  onSelectTab: (tab: string) => void;
};

export const HomeContinueWidget: React.FC<Props> = ({ lang, ownerId, pinkTheme, onOpenBook, onSelectTab }) => {
  const isZh = lang !== 'en' && lang !== 'ar';
  const [books, setBooks] = useState<ContinueBook[] | null>(null);
  const [goal, setGoal] = useState(() => loadDailyReadingGoalState(ownerId));

  useEffect(() => {
    setGoal(loadDailyReadingGoalState(ownerId));
    let alive = true;
    (async () => {
      const [booksRes, shelfRes] = await Promise.all([
        fetch('/api/library/books', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/library/shelf', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      if (!alive) return;
      const catalog: any[] = Array.isArray(booksRes?.books) ? booksRes.books : Array.isArray(booksRes) ? booksRes : [];
      const byId = new Map<string, any>(catalog.map((b) => [String(b.id), b]));
      const merged = new Map<string, ContinueBook>();
      const put = (id: string, pct: number, updatedAt: string, title?: string) => {
        if (!id || !(pct > 0) || pct >= 99) return;
        const book = byId.get(id);
        const prev = merged.get(id);
        if (prev && prev.updatedAt >= updatedAt) return;
        merged.set(id, {
          id,
          title: String(book?.title || title || ''),
          cover: book?.coverImage || book?.coverUrl || undefined,
          pct: Math.min(98, Math.max(1, Math.round(pct))),
          updatedAt,
        });
      };
      const shelf: any[] = Array.isArray(shelfRes?.items) ? shelfRes.items : [];
      shelf.forEach((it) => put(String(it.bookId || ''), Number(it.progress || 0), String(it.updatedAt || it.savedAt || '')));
      listRecentReadingHistory(20, ownerId).forEach((rec) => {
        const id = extractBookIdFromProgressKey(rec.bookKey);
        if (id) put(id, Number(rec.progressPct || 0), String(rec.updatedAt || ''), rec.title);
      });
      setBooks(
        [...merged.values()]
          .filter((b) => b.title)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, 2),
      );
    })();
    return () => { alive = false; };
  }, [ownerId]);

  const goalSecs = Math.max(60, goal.goalMinutes * 60);
  const remainMin = Math.max(0, Math.ceil((goalSecs - goal.secondsToday) / 60));
  const ring = Math.min(1, goal.secondsToday / goalSecs);
  const C = 2 * Math.PI * 7;

  const open = (id: string) => (onOpenBook ? onOpenBook(id) : onSelectTab('library'));

  return (
    <div
      className="one-continue-widget"
      style={pinkTheme ? { background: 'var(--i2-pink-surface)', color: 'var(--i2-pink-text)' } : undefined}
      aria-label={isZh ? '继续阅读' : 'Continue reading'}
    >
      <div className="flex items-center justify-between">
        <span className="text-[15px] font-semibold tracking-[0.04em]">{isZh ? '继续' : lang === 'ar' ? 'متابعة' : 'Continue'}</span>
        <BookOpen size={20} strokeWidth={2.2} style={{ color: pinkTheme ? 'var(--i2-pink-strong)' : '#d94a30' }} aria-hidden="true" />
      </div>

      {books === null ? (
        <div className="mt-4 grid grid-cols-2 gap-4" aria-hidden="true">
          {[0, 1].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <span className="i2-skeleton block h-[76px] w-[54px] shrink-0 rounded-[4px]" />
              <span className="i2-skeleton block h-4 flex-1" />
            </div>
          ))}
        </div>
      ) : books.length === 0 ? (
        <button
          type="button"
          onClick={() => onSelectTab('library')}
          className="mt-4 block w-full cursor-pointer text-left text-sm leading-relaxed opacity-70"
        >
          {isZh ? '还没有正在读的书，去书库挑一本开始读。' : lang === 'ar' ? 'لا كتاب قيد القراءة بعد، اختر كتابًا من المكتبة.' : 'Nothing in progress yet — pick a book in the library.'}
        </button>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-4">
          {books.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => open(b.id)}
              className="flex min-w-0 cursor-pointer items-center gap-3 text-left transition-transform duration-150 ease-out active:scale-[0.97]"
              aria-label={`${b.title} ${b.pct}%`}
            >
              {b.cover ? (
                <img
                  src={b.cover}
                  alt=""
                  loading="lazy"
                  className="h-[76px] w-[54px] shrink-0 rounded-[4px] object-cover shadow-[0_6px_16px_rgba(0,0,0,0.35)]"
                />
              ) : (
                <span className="one-continue-cover-fallback" aria-hidden="true">{b.title.slice(0, 2)}</span>
              )}
              <span className="min-w-0">
                <span className="block truncate text-[15px] font-medium leading-snug">{b.title}</span>
                <span className="mt-0.5 block text-sm tabular-nums opacity-60">{b.pct}%</span>
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="mt-4 flex items-center gap-2 text-[13px] opacity-80">
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="shrink-0 -rotate-90">
          <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
          <circle
            cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
            strokeDasharray={C} strokeDashoffset={C * (1 - ring)}
          />
        </svg>
        <span className="tabular-nums">
          {remainMin > 0
            ? isZh ? `距离目标还有 ${remainMin} 分钟` : lang === 'ar' ? `تبقّى ${remainMin} دقيقة للهدف` : `${remainMin} min to your goal`
            : isZh ? '今日阅读目标已达成' : lang === 'ar' ? 'تحقق هدف القراءة اليوم' : 'Daily reading goal reached'}
        </span>
      </div>
    </div>
  );
};
