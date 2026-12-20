import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  // 点牌子上的伴侣打开时：牌子面板变成和伴侣的聊天框
  chatMode?: boolean;
  companionName?: string;
}

const HALO = ''; // Bright clear glass: ink text needs no dark halo
const HALO_SOFT = '';

interface PlaqueChatMsg { role: 'user' | 'assistant'; content: string }

const PlaqueChat: React.FC<{ isZh: boolean; companionName?: string; onClose: () => void }> = ({ isZh, companionName, onClose }) => {
  const [messages, setMessages] = useState<PlaqueChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, sending]);

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    setInput('');
    const history = [...messages];
    setMessages((prev) => [...prev, { role: 'user', content: text }]);
    setSending(true);
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: text, history, mode: 'general', channel: 'plaque-chat' }),
      });
      const data = await res.json().catch(() => ({}));
      const reply = String(data?.reply || data?.message?.content || '').trim();
      setMessages((prev) => [...prev, { role: 'assistant', content: reply || (isZh ? '我刚刚没听清，你再说一遍？' : 'Sorry, please say that again.') }]);
    } catch {
      setMessages((prev) => [...prev, { role: 'assistant', content: isZh ? '网络有点卡，再试一次吧。' : 'Network hiccup, please retry.' }]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? '和伴侣聊天' : 'Chat with companion'}
      className="fixed inset-0 z-[72] flex items-end justify-center bg-[rgba(33,29,23,0.10)] p-3 sm:items-center sm:p-6"
      onClick={onClose}
    >
      <section
        onClick={(e) => e.stopPropagation()}
        className="i2-glass-strong relative flex max-h-[min(86dvh,760px)] w-full max-w-[680px] flex-col overflow-hidden rounded-[26px] border text-[var(--i2-text)]"
      >
        <div className="relative flex items-center justify-between gap-3 border-b border-[var(--i2-border)] px-6 py-4">
          <div className={`text-sm font-semibold text-[var(--color-one-gold)] ${HALO_SOFT}`}>
            {isZh ? `和${companionName || '伙伴'}聊天` : `Chat with ${companionName || 'companion'}`}
          </div>
          <button type="button" onClick={onClose} aria-label={isZh ? '关闭' : 'Close'} className="rounded-full border border-[var(--i2-border-strong)] p-1.5 text-[var(--i2-text-secondary)] transition hover:bg-[var(--i2-fill-secondary)] cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div ref={listRef} className="min-h-[240px] flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {messages.length === 0 && (
            <p className={`text-center text-sm text-[var(--i2-text-secondary)] ${HALO_SOFT}`}>
              {isZh ? `你好呀，我是${companionName || '你的伙伴'}，想聊什么都可以哦。` : 'Hi! Ask me anything.'}
            </p>
          )}
          {messages.map((m, i) => (
            <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[82%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm leading-[1.8] ${m.role === 'user' ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]' : 'bg-[var(--i2-fill-secondary)] text-[var(--i2-text)] border border-[var(--i2-border)]'}`}>
                {m.content}
              </div>
            </div>
          ))}
          {sending && (
            <div className="flex justify-start">
              <div className="flex items-center gap-2 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] px-3.5 py-2.5 text-sm text-[var(--i2-text-secondary)]">
                <Loader2 className="h-4 w-4 animate-spin" />
                {isZh ? '正在想…' : 'Thinking…'}
              </div>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 border-t border-[var(--i2-border)] px-4 py-3">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void send(); }}
            placeholder={isZh ? '想说什么？' : 'Type a message…'}
            aria-label={isZh ? '给 ONE AI 发消息' : 'Message ONE AI'}
            name="daily-study-message"
            autoComplete="off"
            className="h-11 flex-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] px-3.5 text-sm text-[var(--i2-text)] outline-none placeholder:text-[var(--i2-text-tertiary)] focus-visible:border-[var(--i2-seal)]"
          />
          <button
            type="button"
            onClick={() => void send()}
            disabled={sending || !input.trim()}
            className="h-11 shrink-0 rounded-xl bg-[var(--i2-brand)] px-5 text-sm font-semibold text-[var(--i2-on-brand)] transition hover:bg-[var(--i2-brand-hover)] disabled:opacity-50 cursor-pointer"
          >
            {isZh ? '发送' : 'Send'}
          </button>
        </div>
      </section>
    </div>
  );
};

export const DailyStudyPlaque: React.FC<DailyStudyPlaqueProps> = ({
  open,
  onClose,
  lang,
  onSelectTab,
  onOpenBook,
  chatMode,
  companionName,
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
  const [entered, setEntered] = useState(false);
  const [tilt, setTilt] = useState<{ rx: number; ry: number; gx: number; gy: number }>({
    rx: 0,
    ry: 0,
    gx: 50,
    gy: 20,
  });
  const panelRef = useRef<HTMLDivElement | null>(null);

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
      const raf = window.requestAnimationFrame(() => setEntered(true));
      return () => window.cancelAnimationFrame(raf);
    }
    setEntered(false);
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 20 });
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

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const rect = panelRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const ry = (nx - 0.5) * 4.4;
    const rx = (0.5 - ny) * 3.6;
    setTilt({
      rx: Math.max(-2.6, Math.min(2.6, rx)),
      ry: Math.max(-3.0, Math.min(3.0, ry)),
      gx: Math.round(nx * 100),
      gy: Math.round(ny * 100),
    });
  };

  const handlePointerLeave = () => {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 20 });
  };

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
  if (chatMode) return <PlaqueChat isZh={isZh} companionName={companionName} onClose={onClose} />;

  const ringRadius = 46;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const progressRatio = snapshot.score > 0 ? Math.max(0.06, Math.min(1, snapshot.score / 100)) : 0.04;
  const ringDashOffset = ringCircumference * (1 - progressRatio);
  const maxDayPages = Math.max(6, ...snapshot.rhythm7Days.map((d) => d.pages));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? '全透明每日学习成绩 AI 投影' : 'Spatial Holographic Study Achievement'}
      className="fixed inset-0 z-[72] flex items-end justify-center bg-[rgba(33,29,23,0.10)] p-3 sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        style={{
          transform: entered
            ? `perspective(1200px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) translate3d(0,0,0) scale(1)`
            : 'perspective(1200px) translate3d(0,12px,0) scale(0.92)',
          opacity: entered ? 1 : 0,
        }}
        className="relative w-full max-w-[680px] transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform"
      >
        {/* Ultra-Transparent Crystal Holographic Projection Plane */}
        <section
          className="i2-glass-strong relative flex max-h-[min(86dvh,760px)] w-full flex-col overflow-hidden rounded-[26px] border text-[var(--i2-text)]"
        >
          {/* Pointer-Tracked Optical Crystal Specular Sheen */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 transition-opacity duration-200"
            style={{
              background: `radial-gradient(520px circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,0.20), rgba(194,163,107,0.06) 36%, transparent 70%)`,
            }}
          />

          {/* Holographic Optical Edge Hairlines & Corner Reticle Brackets */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-[var(--i2-border-strong)] to-transparent"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-16 bottom-0 h-px bg-gradient-to-r from-transparent via-[var(--color-one-gold)] to-transparent"
          />
          <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-3.5 h-3.5 w-3.5 border-l-[1.5px] border-t-[1.5px] border-[var(--color-one-gold)]" />
          <span aria-hidden="true" className="pointer-events-none absolute right-3.5 top-3.5 h-3.5 w-3.5 border-r-[1.5px] border-t-[1.5px] border-[var(--i2-border-strong)]" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-3.5 left-3.5 h-3.5 w-3.5 border-b-[1.5px] border-l-[1.5px] border-[var(--i2-border-strong)]" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-3.5 right-3.5 h-3.5 w-3.5 border-b-[1.5px] border-r-[1.5px] border-[var(--color-one-gold)]" />

          {/* Spatial Hologram Header */}
          <div className="relative flex items-center justify-between gap-3 border-b border-[var(--i2-border)] px-6 py-4">
            <div className="min-w-0">
              <div className={`flex items-center gap-2 text-[11px] font-semibold tracking-[0.14em] text-[var(--color-one-gold)] ${HALO_SOFT}`}>
                <Award className="h-3.5 w-3.5 shrink-0" />
                <span>{isZh ? '每日学习成绩 · AI 全息光影' : 'DAILY STUDY · SPATIAL HOLOGRAM'}</span>
              </div>
              <div className={`mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[var(--i2-text-secondary)] tabular-nums ${HALO_SOFT}`}>
                <span>{isZh ? snapshot.dateLabelZh : snapshot.dateLabelEn}</span>
                <span aria-hidden="true" className="opacity-60">·</span>
                <span className="font-medium text-[var(--color-one-gold)]">{isZh ? snapshot.realmTitleZh : snapshot.realmTitleEn}</span>
                <span aria-hidden="true" className="opacity-60">·</span>
                <span>
                  {snapshot.streakDays > 0
                    ? isZh ? `连续求学 ${snapshot.streakDays} 天` : `${snapshot.streakDays}-day streak`
                    : isZh ? '今日新程' : 'New study day'}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {summaries.length > todaySummaries.length && (
                <button
                  type="button"
                  onClick={() => setShowArchive((v) => !v)}
                  className={`cursor-pointer rounded-lg border border-[var(--i2-border-strong)] bg-[var(--i2-fill-secondary)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--i2-text)] transition hover:border-[var(--color-one-gold)] hover:bg-[var(--i2-fill)] whitespace-nowrap ${HALO_SOFT}`}
                >
                  {showArchive ? (isZh ? '仅看今日' : 'Today') : (isZh ? '往日典藏' : 'Archive')}
                </button>
              )}
              <button
                type="button"
                onClick={() => void refreshData(true)}
                aria-label={isZh ? '刷新总结' : 'Refresh'}
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] text-[var(--i2-text)] transition hover:border-[var(--i2-border-strong)] hover:bg-[var(--i2-fill)] hover:text-[var(--i2-text)]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingRemote ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label={isZh ? '收起投影' : 'Close'}
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] text-[var(--i2-text)] transition hover:border-[var(--i2-border-strong)] hover:bg-[var(--i2-fill)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Transparent Spatial Relief Stage: Astrolabe + Ledger + Four Lamps + 7-Day Rhythm */}
          <div className="relative border-b border-[var(--i2-border)] px-6 py-5">
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-[124px_1fr] sm:items-center">
              {/* Floating Optical Astrolabe Score Ring */}
              <div className="mx-auto flex flex-col items-center sm:mx-0">
                <div className="relative flex h-[116px] w-[116px] items-center justify-center">
                  <svg viewBox="0 0 116 116" className="h-full w-full -rotate-90" aria-hidden="true">
                    <circle
                      cx="58"
                      cy="58"
                      r="54"
                      fill="none"
                      className="stroke-[var(--color-one-gold)] opacity-40"
                      strokeWidth="1.2"
                      strokeDasharray="2 6.8"
                    />
                    <circle
                      cx="58"
                      cy="58"
                      r={ringRadius}
                      className="fill-[var(--i2-fill-secondary)] stroke-[var(--i2-border)]"
                      strokeWidth="5.5"
                    />
                    <circle
                      cx="58"
                      cy="58"
                      r={ringRadius}
                      fill="none"
                      stroke="url(#holoScoreGrad)"
                      strokeWidth="5.5"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringDashOffset}
                      className="transition-[stroke-dashoffset] duration-700 ease-out"
                    />
                    <defs>
                      <linearGradient id="holoScoreGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#fff4cf" />
                        <stop offset="55%" stopColor="#f0ca76" />
                        <stop offset="100%" stopColor="#AAB1BC" />
                      </linearGradient>
                    </defs>
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className={`font-serif text-[32px] font-semibold leading-none text-[var(--i2-text)] tabular-nums ${HALO}`}>
                      {snapshot.score > 0 ? snapshot.score : snapshot.grade}
                    </span>
                    <span className={`mt-1.5 text-[10.5px] font-semibold tracking-[0.12em] text-[var(--color-one-gold)] ${HALO_SOFT}`}>
                      {snapshot.score > 0 ? (isZh ? `${snapshot.grade} 级` : `GRADE ${snapshot.grade}`) : (isZh ? '待启卷' : 'READY')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Realm Proclamation + Unboxed Four-Column Tabular Ledger */}
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className={`font-serif text-[22px] font-semibold tracking-tight text-[var(--i2-text)] ${HALO}`}>
                    {isZh ? snapshot.realmTitleZh : snapshot.realmTitleEn}
                  </h2>
                  <span className={`text-xs font-medium text-[var(--color-one-gold)] tabular-nums ${HALO_SOFT}`}>
                    {snapshot.score >= 90
                      ? isZh ? '今日四灯圆满' : 'Daily pinnacle reached'
                      : isZh
                        ? `再进 ${Math.max(0, snapshot.nextMilestoneScore - snapshot.score)} 分 · ${snapshot.nextMilestoneLabelZh}`
                        : `${Math.max(0, snapshot.nextMilestoneScore - snapshot.score)} pts to ${snapshot.nextMilestoneLabelEn}`}
                  </span>
                </div>
                <p className={`mt-1 text-xs leading-relaxed text-[var(--i2-text-secondary)] ${HALO_SOFT}`}>
                  {isZh ? snapshot.realmVerseZh : snapshot.realmVerseEn}
                </p>

                <div className="mt-4 grid grid-cols-4 divide-x divide-[var(--i2-separator)] border-t border-[var(--i2-border)] pt-3">
                  <div className="pr-2">
                    <div className={`text-[11px] text-[var(--i2-text-secondary)] ${HALO_SOFT}`}>{isZh ? '今日精读' : 'Pages'}</div>
                    <div className={`mt-0.5 font-serif text-[20px] font-semibold text-[var(--i2-text)] tabular-nums ${HALO}`}>
                      {snapshot.pagesRead}
                      <span className="ml-0.5 font-sans text-[11px] font-normal text-[var(--i2-text-secondary)]">
                        {isZh ? '页' : 'p'}
                      </span>
                    </div>
                  </div>
                  <div className="px-2.5">
                    <div className={`text-[11px] text-[var(--i2-text-secondary)] ${HALO_SOFT}`}>{isZh ? '涉猎典籍' : 'Books'}</div>
                    <div className={`mt-0.5 font-serif text-[20px] font-semibold text-[var(--i2-text)] tabular-nums ${HALO}`}>
                      {snapshot.bookCount}
                      <span className="ml-0.5 font-sans text-[11px] font-normal text-[var(--i2-text-secondary)]">
                        {isZh ? '卷' : ''}
                      </span>
                    </div>
                  </div>
                  <div className="px-2.5">
                    <div className={`text-[11px] text-[var(--i2-text-secondary)] ${HALO_SOFT}`}>{isZh ? '成篇总结' : 'Notes'}</div>
                    <div className={`mt-0.5 font-serif text-[20px] font-semibold text-[var(--i2-text)] tabular-nums ${HALO}`}>
                      {snapshot.summaryCount}
                      <span className="ml-0.5 font-sans text-[11px] font-normal text-[var(--i2-text-secondary)]">
                        {isZh ? '篇' : ''}
                      </span>
                    </div>
                  </div>
                  <div className="pl-2.5">
                    <div className={`text-[11px] text-[var(--i2-text-secondary)] ${HALO_SOFT}`}>{isZh ? '专注沉淀' : 'Focus'}</div>
                    <div className={`mt-0.5 font-serif text-[20px] font-semibold text-[var(--i2-text)] tabular-nums ${HALO}`}>
                      {snapshot.focusMinutes}
                      <span className="ml-0.5 font-sans text-[11px] font-normal text-[var(--i2-text-secondary)]">
                        {isZh ? '分' : 'm'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Ceremonial Four Knowledge Lamps + 7-Day Study Rhythm Split */}
            <div className="mt-5 grid grid-cols-1 gap-4 border-t border-[var(--i2-border)] pt-4 sm:grid-cols-[1.35fr_1fr] sm:items-end">
              <div>
                <div className={`mb-2 flex items-center justify-between text-[11px] text-[var(--i2-text-secondary)] ${HALO_SOFT}`}>
                  <span>{isZh ? '今日知识四灯进度' : 'Daily Knowledge Lamps'}</span>
                  <span className="font-mono font-semibold text-[var(--color-one-gold)] tabular-nums">
                    {snapshot.litLampCount} / 4
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-2.5">
                  {snapshot.lamps.map((lamp) => (
                    <div key={lamp.id} className="flex flex-col">
                      <div className="relative flex h-5 items-center">
                        <span
                          className={`h-[2.5px] w-full rounded-full ${
                            lamp.lit
                              ? 'bg-[#e8c877]'
                              : 'bg-[var(--i2-fill)]'
                          }`}
                        />
                        <span
                          className={`absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 rotate-45 border ${
                            lamp.lit
                              ? 'border-[var(--color-one-gold)] bg-[#fae09e]'
                              : 'border-[var(--i2-border-strong)] bg-[var(--i2-fill-secondary)]'
                          }`}
                        />
                      </div>
                      <div className={`mt-1 text-center text-[11.5px] font-medium ${lamp.lit ? 'text-[var(--color-one-gold)]' : 'text-[var(--i2-text-tertiary)]'} ${HALO_SOFT}`}>
                        {isZh ? lamp.labelZh : lamp.labelEn}
                      </div>
                      <div className={`mt-0.5 truncate text-center text-[10px] text-[var(--i2-text-tertiary)] ${HALO_SOFT}`}>
                        {isZh ? lamp.detailZh : lamp.detailEn}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="sm:border-l sm:border-[var(--i2-border)] sm:pl-4">
                <div className={`mb-2 flex items-center justify-between text-[11px] text-[var(--i2-text-secondary)] ${HALO_SOFT}`}>
                  <span>{isZh ? '近七日知识累积' : '7-Day Rhythm'}</span>
                  <span className="tabular-nums text-[var(--i2-text)]">
                    {isZh ? `共 ${snapshot.rhythm7Days.reduce((a, b) => a + b.pages, 0)} 页` : `${snapshot.rhythm7Days.reduce((a, b) => a + b.pages, 0)}p`}
                  </span>
                </div>
                <div className="grid grid-cols-7 items-end gap-1.5">
                  {snapshot.rhythm7Days.map((day) => {
                    const ratio = day.pages > 0 ? Math.max(0.24, Math.min(1, day.pages / maxDayPages)) : 0.1;
                    return (
                      <div key={day.dayKey} className="flex flex-col items-center gap-1" title={`${day.dayKey}: ${day.pages}p`}>
                        <div className="flex h-9 w-full items-end justify-center">
                          <span
                            className={`w-2.5 rounded-t-[3px] transition-[height,background-color] duration-300 ${
                              day.isToday
                                ? day.pages > 0
                                  ? 'bg-[#e2b659]'
                                  : 'bg-[#f5dfa8]/55'
                                : day.pages > 0
                                  ? 'bg-[var(--color-one-gold)]'
                                  : 'bg-[var(--i2-fill)]'
                            }`}
                            style={{ height: `${Math.round(ratio * 100)}%` }}
                          />
                        </div>
                        <span
                          className={`text-[10.5px] tabular-nums ${HALO_SOFT} ${
                            day.isToday ? 'font-semibold text-[var(--color-one-gold)]' : 'text-[var(--i2-text-secondary)]'
                          }`}
                        >
                          {isZh ? day.weekdayZh : day.weekdayEn.slice(0, 1)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Translucent Summaries Scrollable List */}
          <div className="relative flex-1 space-y-3 overflow-y-auto overscroll-contain px-6 py-4">
            <div className="flex items-center justify-between">
              <h2 className={`text-[12.5px] font-semibold tracking-[0.04em] text-[var(--i2-text)] ${HALO_SOFT}`}>
                {showArchive
                  ? isZh ? '全部阅读总结典藏' : 'All Reading Summaries'
                  : isZh ? '今日书籍总结与批注' : "Today's Book Summaries"}
              </h2>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSelectTab('library');
                }}
                className={`cursor-pointer text-[12px] font-semibold text-[var(--color-one-gold)] transition hover:text-[var(--i2-text)] whitespace-nowrap ${HALO_SOFT}`}
              >
                {isZh ? '前往书库 →' : 'Open Library →'}
              </button>
            </div>

            {!showArchive &&
              todayHistoryWithoutSummary.map((rec) => {
                const isBusy = summarizingKey === rec.bookKey;
                const bid = extractBookIdFromProgressKey(rec.bookKey);
                return (
                  <div
                    key={rec.bookKey}
                    className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] p-4 transition hover:border-[var(--i2-border-strong)] hover:bg-[var(--i2-fill)]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className={`truncate font-serif text-[15px] font-semibold text-[var(--i2-text)] ${HALO_SOFT}`}>
                          {rec.title}
                        </div>
                        <div className={`mt-1 text-xs text-[var(--i2-text-secondary)] tabular-nums ${HALO_SOFT}`}>
                          {isZh
                            ? `今日读至第 ${Math.max(1, rec.pageNumber || 1)} 页 · 进度 ${Math.round(rec.progressPct || 0)}%`
                            : `Page ${Math.max(1, rec.pageNumber || 1)} · ${Math.round(rec.progressPct || 0)}%`}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(summarizingKey)}
                        onClick={() => void handleQuickSummarizeHistory(rec)}
                        className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--color-one-gold)] px-3.5 text-xs font-semibold text-[var(--i2-on-brand)] transition hover:opacity-90 disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                        <span>{isBusy ? (isZh ? '总结中' : 'Saving') : (isZh ? '生成总结' : 'Summarize')}</span>
                      </button>
                    </div>
                    <div className="mt-2.5 flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleOpenBookItem(bid)}
                        className={`cursor-pointer text-xs font-medium text-[var(--i2-brand)] transition hover:text-[var(--i2-text)] ${HALO_SOFT}`}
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
                    className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] p-4 transition hover:border-[var(--i2-border-strong)] hover:bg-[var(--i2-fill)]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setExpandedSummaryId((cur) => (cur === item.id ? null : item.id))}
                        className="min-w-0 flex-1 cursor-pointer text-left"
                      >
                        <div className={`flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-[var(--color-one-gold)] tabular-nums ${HALO_SOFT}`}>
                          <span>{rangeText}</span>
                          {typeof item.progressPct === 'number' && item.progressPct > 0 && (
                            <>
                              <span aria-hidden="true" className="opacity-60">·</span>
                              <span className="text-[var(--i2-text-secondary)]">{item.progressPct}%</span>
                            </>
                          )}
                        </div>
                        <h3
                          dir={/[\u0600-\u06FF]/.test(item.bookTitle) ? 'rtl' : 'auto'}
                          className={`mt-1 line-clamp-1 font-serif text-[16px] font-semibold text-[var(--i2-text)] ${HALO}`}
                        >
                          {item.bookTitle}
                        </h3>
                        {item.author && (
                          <p className={`mt-0.5 truncate text-xs text-[var(--i2-text-secondary)] ${HALO_SOFT}`}>{item.author}</p>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveSummary(item.id)}
                        aria-label={isZh ? '移除此条总结' : 'Remove summary'}
                        className="shrink-0 cursor-pointer rounded-full p-1.5 text-[var(--i2-text-secondary)] transition hover:bg-[var(--i2-fill)] hover:text-[var(--i2-text)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className={`mt-3 border-t border-[var(--i2-border)] pt-3 text-[var(--i2-text)] ${HALO_SOFT}`}>
                      {item.status === 'generating' ? (
                        <div className="flex items-center gap-2 py-1 text-xs text-[var(--i2-text)]">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-one-gold)]" />
                          <span>{isZh ? '正在整理今日所读内容总结…' : 'Summarizing today’s reading…'}</span>
                        </div>
                      ) : isExpanded ? (
                        <CleanReadingProse
                          text={item.summary}
                          compact
                          accentColor="var(--color-one-gold)"
                          mutedColor="var(--i2-text-secondary)"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setExpandedSummaryId(item.id)}
                          className="block w-full cursor-pointer text-left text-[13px] leading-relaxed text-[var(--i2-text-secondary)] line-clamp-2 hover:text-[var(--i2-text)]"
                        >
                          {stripReadingSymbols(item.summary)}
                        </button>
                      )}
                    </div>

                    {item.status !== 'generating' && (
                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--i2-border)] pt-2.5 text-xs">
                        <div className="flex items-center gap-4">
                          <button
                            type="button"
                            onClick={() => handleOpenBookItem(item.bookId)}
                            className={`inline-flex cursor-pointer items-center gap-1.5 font-medium text-[var(--i2-brand)] transition hover:text-[var(--i2-text)] ${HALO_SOFT}`}
                          >
                            <BookOpen className="h-3.5 w-3.5" />
                            <span>{isZh ? '继续阅读' : 'Read'}</span>
                          </button>
                          {item.summary && (
                            <button
                              type="button"
                              onClick={() => handleToggleSpeak(item)}
                              className={`inline-flex cursor-pointer items-center gap-1.5 text-[var(--i2-text-secondary)] transition hover:text-[var(--i2-text)] ${HALO_SOFT}`}
                            >
                              {speakingId === item.id ? (
                                <VolumeX className="h-3.5 w-3.5 text-[var(--color-one-gold)]" />
                              ) : (
                                <Volume2 className="h-3.5 w-3.5" />
                              )}
                              <span>{speakingId === item.id ? (isZh ? '停止朗读' : 'Stop') : (isZh ? '语音朗读' : 'Listen')}</span>
                            </button>
                          )}
                        </div>
                        <span className={`font-mono text-[11px] text-[var(--i2-text-secondary)] tabular-nums ${HALO_SOFT}`}>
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
              <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] px-6 py-9 text-center">
                <p className={`font-serif text-[16px] font-semibold text-[var(--i2-text)] ${HALO}`}>
                  {isZh ? '今日尚未记录书籍总结' : 'No reading summary yet today'}
                </p>
                <p className={`mx-auto mt-2 max-w-[340px] text-xs leading-relaxed text-[var(--i2-text-secondary)] ${HALO_SOFT}`}>
                  {isZh
                    ? '前往庭院里的「书库」阅读任意书籍，退出阅读后系统将自动凝练总结，并在眼前点亮这片透明全息成就光影。'
                    : 'Open any book in the Library. When you finish reading, your summary and score materialize right here in this transparent spatial projection.'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectTab('library');
                  }}
                  className="mt-5 inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-[var(--color-one-gold)] bg-[var(--color-one-gold)] px-5 text-xs font-semibold text-[var(--i2-on-brand)] transition hover:opacity-90 whitespace-nowrap"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  <span>{isZh ? '进入书库' : 'Open Library'}</span>
                </button>
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
};

export default DailyStudyPlaque;
