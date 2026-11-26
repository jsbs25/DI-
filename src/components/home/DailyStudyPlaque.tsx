import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  BookOpen,
  Loader2,
  RefreshCw,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import {
  buildDailyStudySnapshot,
  extractBookIdFromProgressKey,
  getLocalDayKey,
  loadLocalSessionSummaries,
  mergeSessionSummaryLists,
  READING_SUMMARY_UPDATED_EVENT,
  saveLocalSessionSummaries,
  type ReadingSessionSummaryRecord,
} from '../../utils/readingSessionSummary.ts';
import {
  listRecentReadingHistory,
  type BookProgressRecord,
} from '../../utils/readerPreferences.ts';
import { CleanReadingProse, stripReadingSymbols } from '../library/CleanReadingProse.tsx';
import { speakExpressively, stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';

interface DailyStudyPlaqueProps {
  open: boolean;
  onClose: () => void;
  lang: Language;
  onSelectTab: (tab: string) => void;
  onOpenBook?: (bookId: string) => void;
}

export const DailyStudyPlaque: React.FC<DailyStudyPlaqueProps> = ({
  open,
  onClose,
  lang,
  onSelectTab,
  onOpenBook,
}) => {
  const isZh = lang !== 'en';
  const [showArchive, setShowArchive] = useState(false);
  const [summaries, setSummaries] = useState<ReadingSessionSummaryRecord[]>(() =>
    loadLocalSessionSummaries()
  );
  const [history, setHistory] = useState<BookProgressRecord[]>(() =>
    listRecentReadingHistory(10)
  );
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [summarizingKey, setSummarizingKey] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [expandedSummaryId, setExpandedSummaryId] = useState<string | null>(null);

  const todayKey = getLocalDayKey();

  const refreshData = useCallback(async (withSpinner = false) => {
    setHistory(listRecentReadingHistory(10));
    const localItems = loadLocalSessionSummaries();
    setSummaries((prev) => mergeSessionSummaryLists(prev, localItems));
    if (withSpinner) setLoadingRemote(true);
    try {
      const res = await fetch('/api/library/session-summaries?limit=12');
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && Array.isArray(data.items)) {
        const merged = mergeSessionSummaryLists(
          data.items as ReadingSessionSummaryRecord[],
          loadLocalSessionSummaries()
        );
        setSummaries(merged);
        saveLocalSessionSummaries(merged);
      }
    } catch {
      // Keep local summaries when offline
    } finally {
      if (withSpinner) setLoadingRemote(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void refreshData(false);
    }
  }, [open, refreshData]);

  useEffect(() => {
    const onSummaryEvent = () => {
      setSummaries(loadLocalSessionSummaries());
    };
    const onProgressEvent = () => {
      setHistory(listRecentReadingHistory(10));
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key.includes('reading_session_summaries') || e.key.includes('reader_progress')) {
        setSummaries(loadLocalSessionSummaries());
        setHistory(listRecentReadingHistory(10));
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open) onClose();
    };
    window.addEventListener(READING_SUMMARY_UPDATED_EVENT, onSummaryEvent);
    window.addEventListener('earthone:reading-progress-updated', onProgressEvent);
    window.addEventListener('storage', onStorage);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener(READING_SUMMARY_UPDATED_EVENT, onSummaryEvent);
      window.removeEventListener('earthone:reading-progress-updated', onProgressEvent);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      stopExpressiveSpeech();
      setSpeakingId(null);
    }
  }, [open]);

  const todaySummaries = useMemo(
    () => summaries.filter((item) => getLocalDayKey(item.createdAt) === todayKey),
    [summaries, todayKey]
  );

  const todayHistoryWithoutSummary = useMemo(() => {
    const summarizedTitles = new Set(
      todaySummaries.map((s) => (s.bookId || s.bookTitle || '').trim().toLowerCase())
    );
    return history.filter((rec) => {
      if (getLocalDayKey(rec.updatedAt) !== todayKey) return false;
      const bid = extractBookIdFromProgressKey(rec.bookKey);
      const keyA = (bid || '').toLowerCase();
      const keyB = (rec.title || '').trim().toLowerCase();
      if (keyA && summarizedTitles.has(keyA)) return false;
      if (keyB && summarizedTitles.has(keyB)) return false;
      return Boolean(rec.title);
    });
  }, [history, todaySummaries, todayKey]);

  const snapshot = useMemo(
    () => buildDailyStudySnapshot(summaries, history),
    [summaries, history]
  );

  const displayedSummaries = showArchive ? summaries : todaySummaries;

  const handleQuickSummarizeHistory = async (rec: BookProgressRecord) => {
    if (summarizingKey) return;
    setSummarizingKey(rec.bookKey);
    const bookId = extractBookIdFromProgressKey(rec.bookKey);
    const endPage = Math.max(1, Number(rec.pageNumber || 1));
    const startPage = Math.max(1, endPage - 2);
    const pagesRead = Math.max(1, endPage - startPage + 1);
    const formatType: 'pdf' | 'epub' | 'ebook' = rec.bookKey.startsWith('pdf:')
      ? 'pdf'
      : rec.bookKey.startsWith('epub:')
        ? 'epub'
        : 'ebook';
    const excerpt =
      rec.bookmarks?.[0]?.excerpt ||
      (rec.chapterTitle
        ? `当前阅读至《${rec.title}》${rec.chapterTitle}，第 ${endPage} 页（总进度 ${Math.round(rec.progressPct || 0)}%）。`
        : `今日阅读《${rec.title}》至第 ${endPage} 页，进度 ${Math.round(rec.progressPct || 0)}%。`);

    try {
      const res = await fetch('/api/library/ai/session-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId,
          bookTitle: rec.title,
          formatType,
          startPage,
          endPage,
          pagesRead,
          totalPages: rec.totalPages || undefined,
          progressPct: Math.round(rec.progressPct || 0),
          excerpt,
          lang,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && data.item) {
        const record: ReadingSessionSummaryRecord = { ...data.item, status: 'ready' };
        setSummaries((prev) => {
          const next = mergeSessionSummaryLists([record], prev);
          saveLocalSessionSummaries(next);
          return next;
        });
        setExpandedSummaryId(record.id);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setSummarizingKey(null);
    }
  };

  const handleRemoveSummary = (id: string) => {
    setSummaries((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveLocalSessionSummaries(next);
      return next;
    });
    if (!id.startsWith('rss_pending_')) {
      void fetch(`/api/library/session-summaries/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
  };

  const handleToggleSpeak = (item: ReadingSessionSummaryRecord) => {
    if (speakingId === item.id) {
      stopExpressiveSpeech();
      setSpeakingId(null);
      return;
    }
    const clean = stripReadingSymbols(item.summary).slice(0, 600);
    if (!clean) return;
    setSpeakingId(item.id);
    void speakExpressively({
      text: `${item.bookTitle}。${clean}`,
      lang,
      module: 'library',
      emotion: 'gentle',
      onEnd: () => setSpeakingId((cur) => (cur === item.id ? null : cur)),
      onError: () => setSpeakingId((cur) => (cur === item.id ? null : cur)),
    });
  };

  const handleOpenBookItem = (bookId?: string) => {
    onClose();
    if (bookId && onOpenBook) {
      onOpenBook(bookId);
    } else {
      onSelectTab('library');
    }
  };

  if (!open) return null;

  const ringRadius = 34;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - Math.max(0, Math.min(100, snapshot.score)) / 100);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? '每日学习成绩与今日书籍总结' : 'Daily Study Score & Book Summaries'}
      className="fixed inset-0 z-[72] flex items-end justify-center bg-[#020712]/58 p-3 backdrop-blur-md sm:items-center sm:p-6"
      onClick={onClose}
    >
      <section
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[min(86dvh,720px)] w-full max-w-[600px] flex-col overflow-hidden rounded-[28px] border border-[#e6c786]/26 bg-[#071324]/92 text-slate-100 shadow-[0_28px_80px_rgba(2,8,22,0.72),inset_0_1px_0_rgba(230,199,134,0.22)] backdrop-blur-3xl"
        style={{ WebkitBackdropFilter: 'blur(32px)' }}
      >
        {/* Subtle engraved gold top hairline */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-[#e6c786]/70 to-transparent"
        />

        {/* Modal Top Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-6 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-medium tracking-[0.14em] text-[#e6c786]">
              <Award className="h-3.5 w-3.5 shrink-0" />
              <span>{isZh ? '每日学习成绩 · 燃灯同学' : 'DAILY STUDY ACHIEVEMENT'}</span>
            </div>
            <p className="mt-0.5 text-xs text-slate-300/75 tabular-nums">
              {isZh ? snapshot.dateLabelZh : snapshot.dateLabelEn} · {isZh ? snapshot.labelZh : snapshot.labelEn}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {summaries.length > todaySummaries.length && (
              <button
                type="button"
                onClick={() => setShowArchive((v) => !v)}
                className="cursor-pointer rounded-full border border-white/12 px-3 py-1 text-[11.5px] font-medium text-slate-200 transition hover:bg-white/10 hover:text-white"
              >
                {showArchive ? (isZh ? '仅看今日' : 'Today') : (isZh ? '往日记录' : 'Archive')}
              </button>
            )}
            <button
              type="button"
              onClick={() => void refreshData(true)}
              aria-label={isZh ? '刷新总结' : 'Refresh'}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-slate-300 transition hover:bg-white/10 hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingRemote ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={isZh ? '关闭成绩牌' : 'Close'}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white/[0.06] text-slate-200 transition hover:bg-white/15 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Score Overview Band */}
        <div className="grid grid-cols-1 gap-4 border-b border-white/10 bg-white/[0.025] px-6 py-5 sm:grid-cols-[auto_1fr] sm:items-center sm:gap-6">
          <div className="flex items-center gap-4">
            <div className="relative flex h-[84px] w-[84px] shrink-0 items-center justify-center">
              <svg viewBox="0 0 84 84" className="h-full w-full -rotate-90">
                <circle
                  cx="42"
                  cy="42"
                  r={ringRadius}
                  fill="none"
                  stroke="rgba(255,255,255,0.1)"
                  strokeWidth="5"
                />
                <circle
                  cx="42"
                  cy="42"
                  r={ringRadius}
                  fill="none"
                  stroke="url(#dailyScoreGrad)"
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringDashOffset}
                />
                <defs>
                  <linearGradient id="dailyScoreGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#f4d898" />
                    <stop offset="100%" stopColor="#56ccf2" />
                  </linearGradient>
                </defs>
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="font-serif text-[24px] font-semibold leading-none text-[#f6e3b6] tabular-nums">
                  {snapshot.score > 0 ? snapshot.score : snapshot.grade}
                </span>
                <span className="mt-1 text-[10px] tracking-[0.08em] text-[#e6c786]/80">
                  {snapshot.score > 0 ? (isZh ? `${snapshot.grade} 级` : `Grade ${snapshot.grade}`) : (isZh ? '待开启' : 'Ready')}
                </span>
              </div>
            </div>
            <div className="sm:hidden">
              <div className="text-[15px] font-semibold text-white">
                {isZh ? snapshot.labelZh : snapshot.labelEn}
              </div>
              <div className="mt-0.5 text-xs text-slate-400">
                {isZh ? '依据今日阅读页数与书籍总结智能评定' : 'Calculated from today’s reading & summaries'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 divide-x divide-white/10 rounded-2xl border border-white/10 bg-[#050e1c]/65 py-3">
            <div className="px-3 text-center">
              <div className="text-[11px] text-slate-400">{isZh ? '今日阅读' : 'Pages'}</div>
              <div className="mt-1 font-serif text-[20px] font-semibold text-white tabular-nums">
                {snapshot.pagesRead}
                <span className="ml-0.5 text-[11px] font-sans font-normal text-slate-400">
                  {isZh ? '页' : 'p'}
                </span>
              </div>
            </div>
            <div className="px-3 text-center">
              <div className="text-[11px] text-slate-400">{isZh ? '在读书籍' : 'Books'}</div>
              <div className="mt-1 font-serif text-[20px] font-semibold text-white tabular-nums">
                {snapshot.bookCount}
                <span className="ml-0.5 text-[11px] font-sans font-normal text-slate-400">
                  {isZh ? '本' : ''}
                </span>
              </div>
            </div>
            <div className="px-3 text-center">
              <div className="text-[11px] text-slate-400">{isZh ? '今日总结' : 'Summaries'}</div>
              <div className="mt-1 font-serif text-[20px] font-semibold text-white tabular-nums">
                {snapshot.summaryCount}
                <span className="ml-0.5 text-[11px] font-sans font-normal text-slate-400">
                  {isZh ? '篇' : ''}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Summaries Scrollable List */}
        <div className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-6 py-4">
          <div className="flex items-center justify-between">
            <h2 className="text-[12.5px] font-medium tracking-[0.04em] text-slate-300">
              {showArchive
                ? isZh ? '全部阅读总结记录' : 'All Reading Summaries'
                : isZh ? '今日书籍总结' : "Today's Book Summaries"}
            </h2>
            <button
              type="button"
              onClick={() => {
                onClose();
                onSelectTab('library');
              }}
              className="cursor-pointer text-[12px] font-medium text-[#e6c786] transition hover:text-[#f6e3b6]"
            >
              {isZh ? '前往燃灯同学的书库 →' : 'Open Library →'}
            </button>
          </div>

          {!showArchive &&
            todayHistoryWithoutSummary.map((rec) => {
              const isBusy = summarizingKey === rec.bookKey;
              const bid = extractBookIdFromProgressKey(rec.bookKey);
              return (
                <div
                  key={rec.bookKey}
                  className="rounded-2xl border border-white/10 bg-white/[0.04] p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate font-serif text-[15px] font-medium text-white">
                        {rec.title}
                      </div>
                      <div className="mt-1 text-xs text-slate-400 tabular-nums">
                        {isZh
                          ? `今日读至第 ${Math.max(1, rec.pageNumber || 1)} 页 · 进度 ${Math.round(rec.progressPct || 0)}%`
                          : `Page ${Math.max(1, rec.pageNumber || 1)} · ${Math.round(rec.progressPct || 0)}%`}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(summarizingKey)}
                      onClick={() => void handleQuickSummarizeHistory(rec)}
                      className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[#e6c786] px-3.5 text-xs font-medium text-slate-950 transition hover:brightness-105 disabled:opacity-50"
                    >
                      {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                      <span>{isBusy ? (isZh ? '总结中' : 'Saving') : (isZh ? '生成总结' : 'Summarize')}</span>
                    </button>
                  </div>
                  <div className="mt-2.5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleOpenBookItem(bid)}
                      className="cursor-pointer text-xs text-sky-300 transition hover:text-sky-200"
                    >
                      {isZh ? '继续阅读 →' : 'Continue reading →'}
                    </button>
                  </div>
                </div>
              );
            })}

          {displayedSummaries.length > 0 ? (
            displayedSummaries.map((item) => {
              const isExpanded = expandedSummaryId === item.id || displayedSummaries.length === 1;
              const rangeText =
                item.startPage === item.endPage
                  ? isZh ? `第 ${item.startPage} 页` : `Page ${item.startPage}`
                  : isZh
                    ? `第 ${item.startPage}–${item.endPage} 页 · 共 ${item.pagesRead} 页`
                    : `Pages ${item.startPage}–${item.endPage} · ${item.pagesRead}p`;
              return (
                <article
                  key={item.id}
                  className="rounded-2xl border border-white/10 bg-white/[0.045] p-4 transition hover:border-white/20"
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setExpandedSummaryId((cur) => (cur === item.id ? null : item.id))}
                      className="min-w-0 flex-1 cursor-pointer text-left"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#e6c786]/90 tabular-nums">
                        <span>{rangeText}</span>
                        {typeof item.progressPct === 'number' && item.progressPct > 0 && (
                          <>
                            <span aria-hidden="true" className="opacity-45">·</span>
                            <span className="text-slate-400">{item.progressPct}%</span>
                          </>
                        )}
                      </div>
                      <h3
                        dir={/[\u0600-\u06FF]/.test(item.bookTitle) ? 'rtl' : 'auto'}
                        className="mt-1 line-clamp-1 font-serif text-[16px] font-semibold text-white"
                      >
                        {item.bookTitle}
                      </h3>
                      {item.author && (
                        <p className="mt-0.5 truncate text-xs text-slate-400">{item.author}</p>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveSummary(item.id)}
                      aria-label={isZh ? '移除此条总结' : 'Remove summary'}
                      className="shrink-0 cursor-pointer rounded-full p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="mt-3 border-t border-white/10 pt-3 text-slate-200/92">
                    {item.status === 'generating' ? (
                      <div className="flex items-center gap-2 py-1 text-xs text-slate-300">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#e6c786]" />
                        <span>{isZh ? '正在整理今日所读内容总结…' : 'Summarizing today’s reading…'}</span>
                      </div>
                    ) : isExpanded ? (
                      <CleanReadingProse
                        text={item.summary}
                        compact
                        accentColor="#e6c786"
                        mutedColor="rgba(226,232,240,0.6)"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setExpandedSummaryId(item.id)}
                        className="block w-full cursor-pointer text-left text-[13px] leading-relaxed text-slate-300 line-clamp-2 hover:text-white"
                      >
                        {stripReadingSymbols(item.summary)}
                      </button>
                    )}
                  </div>

                  {item.status !== 'generating' && (
                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/8 pt-2.5 text-xs">
                      <div className="flex items-center gap-4">
                        <button
                          type="button"
                          onClick={() => handleOpenBookItem(item.bookId)}
                          className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-sky-300 transition hover:text-sky-200"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                          <span>{isZh ? '继续阅读' : 'Read'}</span>
                        </button>
                        {item.summary && (
                          <button
                            type="button"
                            onClick={() => handleToggleSpeak(item)}
                            className="inline-flex cursor-pointer items-center gap-1.5 text-slate-300 transition hover:text-white"
                          >
                            {speakingId === item.id ? (
                              <VolumeX className="h-3.5 w-3.5 text-[#e6c786]" />
                            ) : (
                              <Volume2 className="h-3.5 w-3.5" />
                            )}
                            <span>{speakingId === item.id ? (isZh ? '停止朗读' : 'Stop') : (isZh ? '语音朗读' : 'Listen')}</span>
                          </button>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        {new Date(item.createdAt).toLocaleTimeString(isZh ? 'zh-CN' : 'en-US', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  )}
                </article>
              );
            })
          ) : todayHistoryWithoutSummary.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-6 py-10 text-center">
              <p className="font-serif text-[16px] font-medium text-white">
                {isZh ? '今日尚未记录书籍总结' : 'No reading summary yet today'}
              </p>
              <p className="mx-auto mt-2 max-w-[340px] text-xs leading-relaxed text-slate-400">
                {isZh
                  ? '前往燃灯同学的书库阅读任意书籍，退出阅读后系统将自动整理今日所读内容，并同步点亮庭院中央的 3D 每日学习成绩牌。'
                  : 'Open any book in the Library. When you finish reading, your summary and daily score appear here and on the 3D courtyard board.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSelectTab('library');
                }}
                className="mt-5 inline-flex h-9 cursor-pointer items-center gap-2 rounded-full bg-[#e6c786] px-5 text-xs font-semibold text-slate-950 transition hover:brightness-105"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>{isZh ? '进入燃灯同学的书库' : 'Open Library'}</span>
              </button>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
};

export default DailyStudyPlaque;
