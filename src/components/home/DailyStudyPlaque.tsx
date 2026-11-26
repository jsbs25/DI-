import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import {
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
  lang: Language;
  onSelectTab: (tab: string) => void;
  onOpenBook?: (bookId: string) => void;
}

function extractBookIdFromKey(bookKey: string): string | undefined {
  const raw = String(bookKey || '').trim();
  if (!raw) return undefined;
  const cleaned = raw.replace(/^(ebook|epub|pdf):/i, '').trim();
  if (!cleaned || /^https?:\/\//i.test(cleaned) || cleaned.startsWith('/')) return undefined;
  return cleaned;
}

function computeDailyScore(pages: number, books: number, summaries: number): {
  score: number;
  grade: string;
  labelZh: string;
  labelEn: string;
} {
  if (pages <= 0 && books <= 0 && summaries <= 0) {
    return { score: 0, grade: '—', labelZh: '待开启', labelEn: 'Ready' };
  }
  const raw = Math.min(100, Math.round(pages * 4 + books * 14 + summaries * 20));
  const score = Math.max(12, raw);
  if (score >= 90) return { score, grade: 'S', labelZh: '卓越', labelEn: 'Mastery' };
  if (score >= 75) return { score, grade: 'A+', labelZh: '优秀', labelEn: 'Excellent' };
  if (score >= 55) return { score, grade: 'A', labelZh: '良好', labelEn: 'Great' };
  return { score, grade: 'B', labelZh: '精进中', labelEn: 'Growing' };
}

export const DailyStudyPlaque: React.FC<DailyStudyPlaqueProps> = ({
  lang,
  onSelectTab,
  onOpenBook,
}) => {
  const isZh = lang !== 'en';
  const [boxOpen, setBoxOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : false
  );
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
    void refreshData(false);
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
    window.addEventListener(READING_SUMMARY_UPDATED_EVENT, onSummaryEvent);
    window.addEventListener('earthone:reading-progress-updated', onProgressEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(READING_SUMMARY_UPDATED_EVENT, onSummaryEvent);
      window.removeEventListener('earthone:reading-progress-updated', onProgressEvent);
      window.removeEventListener('storage', onStorage);
      stopExpressiveSpeech();
    };
  }, [refreshData]);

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
      const bid = extractBookIdFromKey(rec.bookKey);
      const keyA = (bid || '').toLowerCase();
      const keyB = (rec.title || '').trim().toLowerCase();
      if (keyA && summarizedTitles.has(keyA)) return false;
      if (keyB && summarizedTitles.has(keyB)) return false;
      return Boolean(rec.title);
    });
  }, [history, todaySummaries, todayKey]);

  const stats = useMemo(() => {
    const bookKeys = new Set<string>();
    let pagesRead = 0;

    for (const s of todaySummaries) {
      bookKeys.add((s.bookId || s.bookTitle).trim().toLowerCase());
      pagesRead += Math.max(1, Number(s.pagesRead || 0));
    }
    for (const h of todayHistoryWithoutSummary) {
      const k = (extractBookIdFromKey(h.bookKey) || h.title).trim().toLowerCase();
      if (!bookKeys.has(k)) {
        bookKeys.add(k);
        pagesRead += Math.max(1, Math.min(20, Number(h.pageNumber || 1)));
      }
    }

    const readySummaryCount = todaySummaries.filter((s) => s.status !== 'error').length;
    const bookCount = bookKeys.size;
    const perf = computeDailyScore(pagesRead, bookCount, readySummaryCount);
    return {
      pagesRead,
      bookCount,
      summaryCount: readySummaryCount,
      ...perf,
    };
  }, [todaySummaries, todayHistoryWithoutSummary]);

  const displayedSummaries = showArchive ? summaries : todaySummaries;

  const handleQuickSummarizeHistory = async (rec: BookProgressRecord) => {
    if (summarizingKey) return;
    setSummarizingKey(rec.bookKey);
    const bookId = extractBookIdFromKey(rec.bookKey);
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
    if (bookId && onOpenBook) {
      onOpenBook(bookId);
    } else {
      onSelectTab('library');
    }
  };

  const todayDisplayDate = useMemo(() => {
    const now = new Date();
    return isZh
      ? `${now.getMonth() + 1}月${now.getDate()}日`
      : now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }, [isZh]);

  return (
    <aside
      aria-label={isZh ? '每日学习成绩与今日书籍总结' : 'Daily Study Score and Today Book Summary'}
      className="pointer-events-none fixed left-3 right-3 bottom-[5.15rem] z-[46] flex flex-col items-start gap-2.5 sm:left-5 sm:right-auto lg:bottom-6 lg:left-6 lg:flex-row lg:items-end"
    >
      {/* 1. Mounted Achievement Signboard Plaque ("盒那边放一个招牌，这上面就显示每天学习的那个成绩就行") */}
      <button
        type="button"
        onClick={() => setBoxOpen((v) => !v)}
        aria-expanded={boxOpen}
        className="pointer-events-auto group relative flex w-full max-w-[360px] cursor-pointer items-center justify-between gap-3.5 overflow-hidden rounded-[22px] border border-[#e6c786]/28 bg-[#071324]/78 px-4 py-3 text-left text-slate-100 shadow-[0_14px_38px_rgba(2,8,22,0.52),inset_0_1px_0_rgba(230,199,134,0.22)] backdrop-blur-2xl transition hover:border-[#e6c786]/50 lg:w-[216px] lg:flex-col lg:items-stretch lg:gap-3 lg:px-4 lg:py-3.5"
        style={{ WebkitBackdropFilter: 'blur(24px)' }}
      >
        {/* Subtle engraved gold top hairline */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-[#e6c786]/65 to-transparent"
        />

        <div className="flex items-center justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10.5px] font-medium tracking-[0.12em] text-[#e6c786]">
              <Award className="h-3.5 w-3.5 shrink-0" />
              <span>{isZh ? '每日学习成绩' : 'DAILY SCORE'}</span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-300/75 tabular-nums">
              {todayDisplayDate} · {isZh ? stats.labelZh : stats.labelEn}
            </div>
          </div>

          <div className="flex items-baseline gap-1 shrink-0">
            <span className="font-serif text-[26px] font-semibold leading-none tracking-tight text-[#f6e3b6] tabular-nums">
              {stats.score > 0 ? stats.score : stats.grade}
            </span>
            {stats.score > 0 && (
              <span className="text-[10.5px] font-medium text-[#e6c786]/80">
                {isZh ? '分' : 'pt'}
              </span>
            )}
          </div>
        </div>

        {/* Clean hairline-separated 3-metric score strip */}
        <div className="hidden grid-cols-3 divide-x divide-white/10 border-t border-white/10 pt-2.5 lg:grid">
          <div className="pr-2">
            <div className="text-[10px] text-slate-400">{isZh ? '阅读' : 'Pages'}</div>
            <div className="mt-0.5 text-[13px] font-semibold text-white tabular-nums">
              {stats.pagesRead}
              <span className="ml-0.5 text-[10px] font-normal text-slate-400">{isZh ? '页' : 'p'}</span>
            </div>
          </div>
          <div className="px-2">
            <div className="text-[10px] text-slate-400">{isZh ? '书籍' : 'Books'}</div>
            <div className="mt-0.5 text-[13px] font-semibold text-white tabular-nums">
              {stats.bookCount}
              <span className="ml-0.5 text-[10px] font-normal text-slate-400">{isZh ? '本' : ''}</span>
            </div>
          </div>
          <div className="pl-2">
            <div className="text-[10px] text-slate-400">{isZh ? '总结' : 'Notes'}</div>
            <div className="mt-0.5 text-[13px] font-semibold text-white tabular-nums">
              {stats.summaryCount}
              <span className="ml-0.5 text-[10px] font-normal text-slate-400">{isZh ? '篇' : ''}</span>
            </div>
          </div>
        </div>

        {/* Mobile inline compact metrics + chevron */}
        <div className="flex items-center gap-3 lg:hidden">
          <span className="text-[11px] text-slate-300 tabular-nums">
            {stats.pagesRead}{isZh ? '页' : 'p'} · {stats.bookCount}{isZh ? '本' : 'b'}
          </span>
          {boxOpen ? (
            <ChevronDown className="h-4 w-4 text-slate-300" />
          ) : (
            <ChevronUp className="h-4 w-4 text-slate-300" />
          )}
        </div>

        {/* Desktop subtle toggle footer */}
        <div className="hidden items-center justify-between border-t border-white/10 pt-2 text-[11px] text-slate-300/80 group-hover:text-white lg:flex">
          <span>{isZh ? '今日书籍总结' : "Today's Summaries"}</span>
          {boxOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
        </div>
      </button>

      {/* 2. Main Interface Today's Book Summary Box ("总结的那个位置是放到主界面上，主界面那个盒里面") */}
      {boxOpen && (
        <section
          aria-label={isZh ? '今日书籍总结' : "Today's Book Summaries"}
          className="pointer-events-auto flex w-full max-w-[392px] max-h-[min(56dvh,420px)] flex-col overflow-hidden rounded-[24px] border border-sky-200/18 bg-[#071324]/82 text-slate-100 shadow-[0_18px_48px_rgba(2,8,22,0.58),inset_0_1px_0_rgba(255,255,255,0.1)] backdrop-blur-2xl sm:w-[376px]"
          style={{ WebkitBackdropFilter: 'blur(26px)' }}
        >
          {/* Box Header */}
          <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <BookOpen className="h-3.5 w-3.5 shrink-0 text-[#e6c786]" />
                <h2 className="truncate text-[13.5px] font-semibold tracking-tight text-white">
                  {showArchive
                    ? isZh ? '全部阅读总结' : 'All Summaries'
                    : isZh ? '今日书籍总结' : "Today's Reading Summary"}
                </h2>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {summaries.length > todaySummaries.length && (
                <button
                  type="button"
                  onClick={() => setShowArchive((v) => !v)}
                  className="cursor-pointer rounded-lg px-2 py-1 text-[11px] text-slate-300 transition hover:bg-white/10 hover:text-white"
                >
                  {showArchive ? (isZh ? '仅今日' : 'Today') : (isZh ? '往日' : 'Past')}
                </button>
              )}
              <button
                type="button"
                onClick={() => void refreshData(true)}
                aria-label={isZh ? '刷新总结' : 'Refresh summaries'}
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingRemote ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setBoxOpen(false)}
                aria-label={isZh ? '收起总结盒' : 'Close summary box'}
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Box Body */}
          <div className="flex-1 space-y-2.5 overflow-y-auto overscroll-contain px-4 py-3">
            {/* Books read today awaiting one-click summary */}
            {!showArchive &&
              todayHistoryWithoutSummary.map((rec) => {
                const isBusy = summarizingKey === rec.bookKey;
                const bid = extractBookIdFromKey(rec.bookKey);
                return (
                  <div
                    key={rec.bookKey}
                    className="rounded-2xl border border-white/10 bg-white/[0.04] p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-serif text-[13.5px] font-medium text-white">
                          {rec.title}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                          {isZh
                            ? `今日读至第 ${Math.max(1, rec.pageNumber || 1)} 页 · 进度 ${Math.round(rec.progressPct || 0)}%`
                            : `Page ${Math.max(1, rec.pageNumber || 1)} · ${Math.round(rec.progressPct || 0)}%`}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(summarizingKey)}
                        onClick={() => void handleQuickSummarizeHistory(rec)}
                        className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-[#e6c786] px-2.5 text-[11px] font-medium text-slate-950 transition hover:brightness-105 disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Sparkles className="h-3 w-3" />
                        )}
                        <span>{isBusy ? (isZh ? '总结中' : 'Saving') : (isZh ? '生成总结' : 'Summarize')}</span>
                      </button>
                    </div>
                    <div className="mt-2 flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() => handleOpenBookItem(bid)}
                        className="cursor-pointer text-[11px] text-sky-300 transition hover:text-sky-200"
                      >
                        {isZh ? '继续阅读 →' : 'Continue reading →'}
                      </button>
                    </div>
                  </div>
                );
              })}

            {/* Generated Reading Summaries */}
            {displayedSummaries.length > 0 ? (
              displayedSummaries.map((item) => {
                const isExpanded =
                  expandedSummaryId === item.id || displayedSummaries.length === 1;
                const rangeText =
                  item.startPage === item.endPage
                    ? isZh ? `第 ${item.startPage} 页` : `Page ${item.startPage}`
                    : isZh
                      ? `第 ${item.startPage}–${item.endPage} 页 · 共 ${item.pagesRead} 页`
                      : `Pages ${item.startPage}–${item.endPage} · ${item.pagesRead}p`;
                return (
                  <article
                    key={item.id}
                    className="rounded-2xl border border-white/10 bg-white/[0.045] p-3.5 transition hover:border-white/18"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedSummaryId((cur) => (cur === item.id ? null : item.id))
                        }
                        className="min-w-0 flex-1 cursor-pointer text-left"
                      >
                        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-[#e6c786]/90 tabular-nums">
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
                          className="mt-1 line-clamp-1 font-serif text-[14px] font-semibold text-white"
                        >
                          {item.bookTitle}
                        </h3>
                        {item.author && (
                          <p className="truncate text-[11px] text-slate-400">{item.author}</p>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveSummary(item.id)}
                        aria-label={isZh ? '移除此条总结' : 'Remove summary'}
                        className="shrink-0 cursor-pointer rounded-md p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mt-2.5 border-t border-white/10 pt-2.5 text-slate-200/92">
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
                          className="block w-full cursor-pointer text-left text-[12px] leading-relaxed text-slate-300 line-clamp-2 hover:text-white"
                        >
                          {stripReadingSymbols(item.summary)}
                        </button>
                      )}
                    </div>

                    {item.status !== 'generating' && (
                      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-white/8 pt-2 text-[11px]">
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => handleOpenBookItem(item.bookId)}
                            className="inline-flex cursor-pointer items-center gap-1 font-medium text-sky-300 transition hover:text-sky-200"
                          >
                            <BookOpen className="h-3 w-3" />
                            <span>{isZh ? '继续阅读' : 'Read'}</span>
                          </button>
                          {item.summary && (
                            <button
                              type="button"
                              onClick={() => handleToggleSpeak(item)}
                              className="inline-flex cursor-pointer items-center gap-1 text-slate-300 transition hover:text-white"
                            >
                              {speakingId === item.id ? (
                                <VolumeX className="h-3 w-3 text-[#e6c786]" />
                              ) : (
                                <Volume2 className="h-3 w-3" />
                              )}
                              <span>{speakingId === item.id ? (isZh ? '停止' : 'Stop') : (isZh ? '朗读' : 'Listen')}</span>
                            </button>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-slate-400 tabular-nums">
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
              <div className="py-6 text-center">
                <p className="text-[13px] font-medium text-white/92">
                  {isZh ? '今日尚未记录书籍总结' : 'No reading summary yet today'}
                </p>
                <p className="mx-auto mt-1.5 max-w-[260px] text-[11.5px] leading-relaxed text-slate-400">
                  {isZh
                    ? '在图书馆搜索并阅读任意书籍，退出阅读后自动在此生成今日总结并计入学习成绩。'
                    : 'Open any book in the Library. When you finish reading, a concise summary and daily score appear here.'}
                </p>
                <button
                  type="button"
                  onClick={() => onSelectTab('library')}
                  className="mt-4 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-white px-4 text-[12px] font-medium text-slate-950 transition hover:bg-slate-100"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  <span>{isZh ? '前往图书馆' : 'Open Library'}</span>
                </button>
              </div>
            ) : null}
          </div>
        </section>
      )}
    </aside>
  );
};

export default DailyStudyPlaque;
