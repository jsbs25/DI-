import React, { useEffect, useRef, useState } from 'react';
import type { Language } from '../../types/index.ts';
import { listRecentReadingHistory } from '../../utils/readerPreferences.ts';
import { extractBookIdFromProgressKey } from '../../utils/readingSessionSummary.ts';
import { loadDailyReadingGoalState } from '../library/one/libraryStorage.ts';

// 主页中间图书小书架（2026-12-15 定版，只取手法不搬原图）：
// 木质书架一层，左侧 3D 书脊，正在读的书封面朝外带百分比，底部阅读目标。
// 真实数据：/api/library/books + /api/library/shelf + 本地阅读进度；
// 阅读目标走书库同一份 loadDailyReadingGoalState。没数据如实空状态，不编假。

type ShelfBook = { id: string; title: string; author?: string; cover?: string; pct: number; updatedAt: string; pages?: number };

type Props = {
  lang: Language;
  ownerId: string;
  pinkTheme?: boolean;
  onOpenBook?: (bookId: string) => void;
  onSelectTab: (tab: string) => void;
};

const SPINE_COLORS = ['#2e4057', '#33523f', '#8a6a48', '#7a4a3a', '#96714a', '#2f4a3e', '#5b3a4a'];

export const HomeContinueWidget: React.FC<Props> = ({ lang, ownerId, pinkTheme, onOpenBook, onSelectTab }) => {
  const isZh = lang !== 'en' && lang !== 'ar';
  const [all, setAll] = useState<ShelfBook[] | null>(null);
  const [order, setOrder] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(`one-bookshelf-order:${ownerId}`) || '[]'); } catch { return []; }
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [flipping, setFlipping] = useState(false);
  const [mode, setMode] = useState<'spine' | 'face' | 'flat'>('face');
  const dragRef = useRef<{ id: string; x: number; moved: boolean } | null>(null);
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
      const merged = new Map<string, ShelfBook>();
      const put = (id: string, pct: number, updatedAt: string, title?: string) => {
        if (!id) return;
        const book = byId.get(id);
        const prev = merged.get(id);
        if (prev && prev.updatedAt >= updatedAt) return;
        merged.set(id, {
          id,
          title: String(book?.title || title || ''),
          author: book?.author ? String(book.author) : undefined,
          pages: Number(book?.pageCount || book?.totalPages || 0) || undefined,
          cover: book?.coverImage || book?.coverUrl || undefined,
          pct: Math.min(100, Math.max(0, Math.round(pct || 0))),
          updatedAt,
        });
      };
      const shelf: any[] = Array.isArray(shelfRes?.items) ? shelfRes.items : [];
      shelf.forEach((it) => put(String(it.bookId || ''), Number(it.progress || 0), String(it.updatedAt || it.savedAt || '')));
      listRecentReadingHistory(20, ownerId).forEach((rec) => {
        const id = extractBookIdFromProgressKey(rec.bookKey);
        if (id) put(id, Number(rec.progressPct || 0), String(rec.updatedAt || ''), rec.title);
      });
      setAll(
        [...merged.values()]
          .filter((b) => b.title)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      );
    })();
    return () => { alive = false; };
  }, [ownerId]);

  const ordered = [...(all || [])].sort((a, b) => {
    const ia = order.indexOf(a.id); const ib = order.indexOf(b.id);
    if (ia >= 0 || ib >= 0) return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    return b.updatedAt.localeCompare(a.updatedAt);
  }).slice(0, 14);
  const selected = ordered.find((b) => b.id === selectedId)
    || ordered.find((b) => b.pct > 0 && b.pct < 99)
    || ordered[0]
    || null;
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
      <div className="flex items-baseline gap-3">
        <h2 className="qh-serif text-[17px] font-semibold tracking-[0.06em]">
          {isZh ? '图书继续 · 阅读' : lang === 'ar' ? 'متابعة القراءة' : 'Continue Reading'}
        </h2>
      </div>
      <span className="one-bookshelf-pill">{isZh ? '继续' : lang === 'ar' ? 'متابعة' : 'Continue'}</span>
      <span className="one-bookshelf-modes" role="group" aria-label={isZh ? '陈列方式' : 'Display mode'}>
        {([['spine', 'SPINE OUT'], ['face', 'FACE OUT'], ['flat', 'LAY FLAT']] as const).map(([m, label]) => (
          <button key={m} type="button" onClick={() => setMode(m)} aria-pressed={mode === m}
            className={mode === m ? 'one-bookshelf-mode-active' : undefined}>{label}</button>
        ))}
      </span>

      <div className={`one-bookshelf${pinkTheme ? ' one-bookshelf-pink' : ''}`}>
        <div className="one-bookshelf-inner">
          {all === null ? (
            <div className="flex items-end gap-2 px-2" aria-hidden="true">
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className="i2-skeleton block w-6 rounded-[3px]" style={{ height: 118 - i * 6 }} />
              ))}
            </div>
          ) : all.length === 0 ? (
            <button
              type="button"
              onClick={() => onSelectTab('library')}
              className="block w-full cursor-pointer px-2 py-8 text-left text-sm leading-relaxed text-[#e8dcc8]"
            >
              {isZh ? '书架还空着，去书库挑一本开始读。' : lang === 'ar' ? 'الرف فارغ، اختر كتابًا من المكتبة.' : 'Your shelf is empty — pick a book in the library.'}
            </button>
          ) : (
            <>
              <div className="one-bookshelf-spines">
                {ordered.map((b, i) => (
                  <button
                    key={b.id}
                    type="button"
                    data-book-id={b.id}
                    onPointerDown={(e) => { dragRef.current = { id: b.id, x: e.clientX, moved: false }; }}
                    onPointerMove={(e) => {
                      const d = dragRef.current;
                      if (!d || d.id !== b.id) return;
                      if (Math.abs(e.clientX - d.x) > 8) d.moved = true;
                      if (!d.moved) return;
                      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-book-id]') as HTMLElement | null;
                      const overId = el?.dataset?.bookId;
                      if (overId) reorder(d.id, overId);
                    }}
                    onPointerUp={() => {
                      const d = dragRef.current;
                      dragRef.current = null;
                      if (d && !d.moved) { setSelectedId(b.id); setFlipping(false); }
                    }}
                    className={`one-book-spine${selected?.id === b.id ? ' one-book-spine-active' : ''}`}
                    style={{
                      background: `linear-gradient(90deg, rgba(0,0,0,.45), rgba(255,255,255,.14) 32%, rgba(0,0,0,.28) 78%), ${SPINE_COLORS[i % SPINE_COLORS.length]}`,
                      height: 124 - (i % 3) * 8,
                      width: Math.min(34, Math.max(17, 15 + (b.pages || 220) / 28)),
                      transform: selected?.id === b.id ? undefined : `rotate(${(b.id.charCodeAt(0) % 3) - 1}deg)`,
                    }}
                    aria-label={b.title}
                    title={b.title}
                  >
                    <span>{b.title}</span>
                  </button>
                ))}
              </div>
              {selected && (
                <div className="one-bookshelf-facing">
                  <button
                    type="button"
                    onClick={() => {
                      if (flipping) return;
                      setFlipping(true);
                      window.setTimeout(() => open(selected.id), 520);
                    }}
                    className={`one-book-facing one-book-mode-${mode}${flipping ? ' one-book-flipping' : ''}`}
                    aria-label={`${selected.title} ${selected.pct}%`}
                  >
                    <span className="one-book-face-front">
                      {selected.cover ? (
                        <img src={selected.cover} alt="" loading="lazy" />
                      ) : (
                        <span className="one-book-facing-fallback">{selected.title}</span>
                      )}
                    </span>
                    <span className="one-book-face-back">
                      <span className="one-book-titlepage-title">{selected.title}</span>
                      {selected.author && <span className="one-book-titlepage-author">{selected.author}</span>}
                      <span className="one-book-titlepage-pct">{selected.pct}%</span>
                    </span>
                    <span className="one-book-facing-tag">{selected.title} · {selected.pct}%</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
        <div className="one-bookshelf-plank" aria-hidden="true" />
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
