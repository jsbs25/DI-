import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import type { Language } from '../../types/index.ts';
import { listRecentReadingHistory } from '../../utils/readerPreferences.ts';
import { extractBookIdFromProgressKey } from '../../utils/readingSessionSummary.ts';
import { loadDailyReadingGoalState } from '../library/one/libraryStorage.ts';

const HomeBookshelf3D = lazy(() =>
  import('./HomeBookshelf3D.tsx').then((m) => ({ default: m.HomeBookshelf3D })),
);

// 主页中间图书小书架（2026-12-15 定版，只取手法不搬原图）：
// 木质书架一层，左侧 3D 书脊，正在读的书封面朝外带百分比，底部阅读目标。
// 真实数据：/api/library/home-shelf（只放001本人上传的PDF/EPUB、去重、滚动最新20本）
// + 本地阅读进度百分比；
// 阅读目标走书库同一份 loadDailyReadingGoalState。没数据如实空状态，不编假。

type ShelfBook = { id: string; title: string; author?: string; cover?: string; pct: number; updatedAt: string; pages?: number };

type Props = {
  lang: Language;
  ownerId: string;
  pinkTheme?: boolean;
  onOpenBook?: (bookId: string) => void;
  onSelectTab: (tab: string) => void;
  /** 每日名言（2026-12-15 23:40 用户改定）：挪到书架上面空的那一行右侧 */
  proverb?: React.ReactNode;
};

export const HomeContinueWidget: React.FC<Props> = ({ lang, ownerId, pinkTheme, onOpenBook, onSelectTab, proverb }) => {
  const isZh = lang !== 'en' && lang !== 'ar';
  const [all, setAll] = useState<ShelfBook[] | null>(null);
  const [order, setOrder] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(`one-bookshelf-order:${ownerId}`) || '[]'); } catch { return []; }
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [flipping, setFlipping] = useState(false);
  const dragRef = useRef<{ id: string; x: number; moved: boolean } | null>(null);
  const [goal, setGoal] = useState(() => loadDailyReadingGoalState(ownerId));

  useEffect(() => {
    setGoal(loadDailyReadingGoalState(ownerId));
    let alive = true;
    (async () => {
      const homeRes = await fetch('/api/library/home-shelf', { credentials: 'include' })
        .then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (!alive) return;
      const catalog: any[] = Array.isArray(homeRes?.books) ? homeRes.books : [];
      const historyPct = new Map<string, number>();
      listRecentReadingHistory(20, ownerId).forEach((rec) => {
        const id = extractBookIdFromProgressKey(rec.bookKey);
        if (id) historyPct.set(id, Number(rec.progressPct || 0));
      });
      const seen = new Set<string>();
      const list: ShelfBook[] = [];
      for (const book of catalog) {
        const id = String(book.id || '');
        const title = String(book.title || '');
        const key = `${title.toLowerCase().replace(/\s+/g, '')}|${String(book.author || '').toLowerCase().replace(/\s+/g, '')}`;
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
        if (list.length >= 20) break; // 滚动保留最新20本，新加挤掉最旧
      }
      setAll(list);
    })();
    return () => { alive = false; };
  }, [ownerId]);

  const ordered = [...(all || [])].sort((a, b) => {
    const ia = order.indexOf(a.id); const ib = order.indexOf(b.id);
    if (ia >= 0 || ib >= 0) return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    return b.updatedAt.localeCompare(a.updatedAt);
  }).slice(0, 20);
  // 默认书脊陈列，点书才转封面（2026-12-15 定版）
  const selected = ordered.find((b) => b.id === selectedId) || null;
  const reorder = (dragId: string, overId: string) => {
    if (dragId === overId) return;
    const ids = ordered.map((b) => b.id);
    const from = ids.indexOf(dragId); const to = ids.indexOf(overId);
    if (from < 0 || to < 0) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    setOrder(ids);
    try { localStorage.setItem(`one-bookshelf-order:${ownerId}`, JSON.stringify(ids)); } catch {}
  };

  const goalSecs = Math.max(60, goal.goalMinutes * 60);
  const remainMin = Math.max(0, Math.ceil((goalSecs - goal.secondsToday) / 60));
  const ring = Math.min(1, goal.secondsToday / goalSecs);
  const C = 2 * Math.PI * 7;
  const open = (id: string) => (onOpenBook ? onOpenBook(id) : onSelectTab('library'));

  return (
    <div aria-label={isZh ? '继续阅读' : 'Continue reading'}>
      <div className="flex items-start justify-between gap-4">
        <h2 className="qh-serif shrink-0 pt-1 text-[17px] font-semibold tracking-[0.06em]">
          {isZh ? '图书继续 · 阅读' : lang === 'ar' ? 'متابعة القراءة' : 'Continue Reading'}
        </h2>
        {proverb}
      </div>
      <span className="one-bookshelf-pill">{isZh ? '继续' : lang === 'ar' ? 'متابعة' : 'Continue'}</span>

      <div className={`one-bookshelf${pinkTheme ? ' one-bookshelf-pink' : ''}`}>
        {all === null ? (
          <div className="flex items-end gap-2 px-4 py-10" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="i2-skeleton block w-6 rounded-[3px]" style={{ height: 118 - i * 6 }} />
            ))}
          </div>
        ) : all.length === 0 ? (
          <button
            type="button"
            onClick={() => onSelectTab('library')}
            className="block w-full cursor-pointer px-4 py-10 text-left text-sm leading-relaxed text-[#e8dcc8]"
          >
            {isZh ? '书架还空着，去书库挑一本开始读。' : lang === 'ar' ? 'الرف فارغ، اختر كتابًا من المكتبة.' : 'Your shelf is empty — pick a book in the library.'}
          </button>
        ) : (
          <Suspense fallback={<div className="one-bookshelf-3d" aria-hidden="true" />}>
            <HomeBookshelf3D
              books={ordered}
              selectedId={selected?.id || null}
              onSelect={(id) => { setSelectedId(id); setFlipping(false); }}
              onReorder={reorder}
              onOpen={(id) => {
                if (flipping) return;
                setFlipping(true);
                window.setTimeout(() => open(id), 420);
              }}
            />
          </Suspense>
        )}
        {selected && all && all.length > 0 && (
          <div className="one-bookshelf-selected-tag">{selected.title} · {selected.pct}%</div>
        )}
      </div>

      <div className="mt-3 flex items-center gap-2 text-[13px] opacity-80">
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
