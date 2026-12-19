import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  Download,
  FileText,
  FlipVertical2,
  Folder,
  FolderPlus,
  Headphones,
  Layers,
  Loader2,
  Maximize2,
  Mic,
  Plus,
  Printer,
  QrCode,
  Search,
  Send,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type {
  InterpreterBookmark,
  InterpreterBookmarkKind,
  InterpreterDocument,
  InterpreterLanguageSpec,
  InterpreterMode,
  InterpreterRefinementBundle,
  InterpreterSegment,
  InterpreterSession,
  PdfLayoutType,
  SubtitleLifecycleState,
  SyncAiIntent,
  SyncAiMessage,
} from '../../services/interpreter/types';
import { advanceLocalAgreement } from '../../services/interpreter/localAgreement';
import type { LiveStreamCardItem } from './LecSyncLiveStreamView';

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function formatMs(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  return formatClock(ms / 1000);
}

const BOOKMARK_KIND_META: Record<InterpreterBookmarkKind, { label: string; badgeClass: string }> = {
  highlight: { label: '重点', badgeClass: 'border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400' },
  action: { label: '待办', badgeClass: 'border-blue-500/35 bg-blue-500/10 text-[#2563EB]' },
  question: { label: '疑问', badgeClass: 'border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-400' },
};

const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

/* ============================================================================
 * 1. LIVE BILINGUAL TRANSCRIPT WORKSPACE (DeepL × Linear Professional Tool)
 * ========================================================================== */

interface LiveTranslatorCanvasProps {
  lifecycle: 'idle' | 'connecting' | 'recording' | 'paused';
  silenceStandby: boolean;
  recState: 'idle' | 'recording' | 'paused' | 'finalizing' | 'saved' | 'error';
  recordEnabled: boolean;
  elapsedSec: number;
  audioLevel: number;
  degradedNotice: string | null;
  savedBanner: string | null;
  onDismissSavedBanner: () => void;
  finalizedCards: LiveStreamCardItem[];
  livePartial: {
    sourceText: string;
    translatedText: string;
    sourceLanguage: string;
    targetLanguage: string;
    subtitleState?: SubtitleLifecycleState;
    stableSourcePrefix?: string;
    stableTranslatedPrefix?: string;
    detectedDialect?: string;
    glossaryHits?: Array<{ source: string; target: string }>;
  } | null;
  langByCode: Map<string, InterpreterLanguageSpec>;
  myLanguageLabel: string;
  otherLanguageLabel: string;
  onStartLive: () => void;
  onReplaySegment: (seg: InterpreterSegment) => void;
  replayingSegId: string | null;
  onCopyText: (id: string, src: string, tgt: string) => void;
  copiedId: string | null;
  onExpandAttention: (card: LiveStreamCardItem) => void;
  onRenameSpeaker: (segId: string, nextName: string) => void;
  onSavePhrase?: (seg: InterpreterSegment) => void;
  activeAudioUrl: string | null;
  audioPlayerRef: React.RefObject<HTMLAudioElement | null>;
  showQuickText: boolean;
  quickText: string;
  onChangeQuickText: (v: string) => void;
  onSubmitQuickText: (e: React.FormEvent) => void;
  sendingQuickText: boolean;
  streamEndRef: React.RefObject<HTMLDivElement | null>;
  bookmarks?: InterpreterBookmark[];
  onAddBookmark?: (opts: {
    segmentId?: string | null;
    timestampMs: number;
    kind: InterpreterBookmarkKind;
    note?: string;
  }) => void;
  onDeleteBookmark?: (id: string) => void;
  earbudMode?: boolean;
  onToggleEarbudMode?: () => void;
  onOpenSplitView?: () => void;
  onOpenQrShare?: () => void;
  companionGuestCount?: number;
  contextSummary?: string;
  classroomTopic?: string;
}

export const LiveTranslatorCanvas: React.FC<LiveTranslatorCanvasProps> = ({
  lifecycle,
  silenceStandby,
  recState,
  recordEnabled,
  elapsedSec,
  audioLevel,
  degradedNotice,
  savedBanner,
  onDismissSavedBanner,
  finalizedCards,
  livePartial,
  langByCode,
  myLanguageLabel,
  otherLanguageLabel,
  onStartLive,
  onReplaySegment,
  replayingSegId,
  onCopyText,
  copiedId,
  onExpandAttention,
  onRenameSpeaker,
  onSavePhrase,
  activeAudioUrl,
  audioPlayerRef,
  showQuickText,
  quickText,
  onChangeQuickText,
  onSubmitQuickText,
  sendingQuickText,
  streamEndRef,
  bookmarks = [],
  onAddBookmark,
  onDeleteBookmark,
  earbudMode = false,
  onToggleEarbudMode,
  onOpenSplitView,
  onOpenQrShare,
  companionGuestCount = 0,
  contextSummary = '',
  classroomTopic = '',
}) => {
  const [editingSpeakerId, setEditingSpeakerId] = useState<string | null>(null);
  const [speakerDraft, setSpeakerDraft] = useState('');
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [activePlaybackMs, setActivePlaybackMs] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const laStateRef = useRef<{ prevText: string; stablePrefix: string }>({ prevText: '', stablePrefix: '' });

  // Local Agreement-2 (LA-2) anti-flicker stabilization — prefers V3 server-locked stableTranslatedPrefix when present
  const stabilizedPartialTgt = useMemo(() => {
    const nextText = livePartial?.translatedText || '';
    if (!nextText) {
      laStateRef.current = { prevText: '', stablePrefix: '' };
      return { stable: '', draft: '', full: '' };
    }
    const serverStable = livePartial?.stableTranslatedPrefix;
    if (typeof serverStable === 'string' && serverStable.length > 0 && nextText.startsWith(serverStable)) {
      laStateRef.current = { prevText: nextText, stablePrefix: serverStable };
      return {
        stable: serverStable,
        draft: nextText.slice(serverStable.length),
        full: nextText,
      };
    }
    const result = advanceLocalAgreement(
      laStateRef.current.prevText,
      laStateRef.current.stablePrefix,
      nextText,
      false,
    );
    laStateRef.current = { prevText: nextText, stablePrefix: result.stable };
    return result;
  }, [livePartial?.translatedText, livePartial?.stableTranslatedPrefix]);

  const partialDialectLabel = useMemo(() => {
    const d = livePartial?.detectedDialect;
    if (d === 'ar-JO') return '约旦阿语';
    if (d === 'ar-LEV') return '黎凡特阿语';
    if (d === 'ar-MSA') return '现代标准阿语';
    if (d === 'ar-MIXED') return '标准语/口语混合';
    return '';
  }, [livePartial?.detectedDialect]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distance < 180) {
      el.scrollTop = el.scrollHeight;
    }
  }, [finalizedCards.length, livePartial?.sourceText, livePartial?.translatedText]);

  const isLive = lifecycle === 'recording';
  const isPaused = lifecycle === 'paused';
  const isConnecting = lifecycle === 'connecting';

  const statusMeta = useMemo(() => {
    if (isConnecting) return { state: 'connecting' as const, dot: 'bg-amber-500', text: '正在连接实时通道…' };
    if (isPaused) return { state: 'paused' as const, dot: 'bg-amber-500', text: '已暂停拾音' };
    if (isLive && silenceStandby) return { state: 'standby' as const, dot: 'bg-emerald-500/75', text: '静默保活 · 开口即译' };
    if (isLive) return { state: 'live' as const, dot: 'bg-emerald-500', text: '实时聆听与翻译中' };
    return null;
  }, [isConnecting, isLive, isPaused, silenceStandby]);

  const bookmarksBySegId = useMemo(() => {
    const map = new Map<string, InterpreterBookmark[]>();
    for (const bm of bookmarks) {
      if (!bm.segmentId) continue;
      const arr = map.get(bm.segmentId) || [];
      arr.push(bm);
      map.set(bm.segmentId, arr);
    }
    return map;
  }, [bookmarks]);

  const seekAudio = (startMs?: number) => {
    if (!activeAudioUrl || !audioPlayerRef.current || typeof startMs !== 'number') return;
    try {
      audioPlayerRef.current.currentTime = Math.max(0, startMs / 1000);
      audioPlayerRef.current.playbackRate = playbackSpeed;
      void audioPlayerRef.current.play().catch(() => {});
    } catch {}
  };

  const applyPlaybackSpeed = (rate: number) => {
    setPlaybackSpeed(rate);
    if (audioPlayerRef.current) {
      try {
        audioPlayerRef.current.playbackRate = rate;
      } catch {}
    }
  };

  const triggerLiveBookmark = (kind: InterpreterBookmarkKind) => {
    if (!onAddBookmark) return;
    const latestCard = finalizedCards[finalizedCards.length - 1];
    const tsMs = isLive ? elapsedSec * 1000 : latestCard?.segment.startMs ?? elapsedSec * 1000;
    onAddBookmark({
      segmentId: latestCard?.id || null,
      timestampMs: tsMs,
      kind,
      note: latestCard?.translatedText?.slice(0, 80) || livePartial?.translatedText?.slice(0, 80) || '',
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--i2-bg)]">
      {/* Subtle Hairline Live Status, Quick Modes & Bookmarks Strip */}
      <div className="shrink-0 border-b border-[var(--i2-border)] bg-[var(--i2-surface)]/65">
        {statusMeta && (
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-2 text-xs sm:px-6">
            <div className="flex items-center gap-2 text-[var(--i2-text-secondary)]">
              {statusMeta.state === 'connecting' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500" />
              ) : (
                <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} />
              )}
              <span className="font-medium text-[var(--i2-text)]">{statusMeta.text}</span>
              {recordEnabled && (recState === 'recording' || recState === 'finalizing') && (
                <span className="ml-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium text-red-500">
                  <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                  {recState === 'finalizing' ? '正在保存录音' : '同步录音中'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              {isLive && (
                <div className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-[var(--i2-fill-secondary)] sm:block">
                  <div
                    className="h-full rounded-full bg-[#2563EB] transition-[width] duration-100"
                    style={{ width: `${Math.min(100, Math.round((silenceStandby ? 0.04 : audioLevel) * 100))}%` }}
                  />
                </div>
              )}
              <span className="font-mono text-xs tabular-nums text-[var(--i2-text-tertiary)]">
                {formatClock(elapsedSec)}
              </span>
            </div>
          </div>
        )}

        {/* Quiet Quick-Action Strip: Earbud / 180° Split / QR Room / Instant Bookmarks */}
        <div
          className={`mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-1.5 text-[11px] sm:px-6 ${
            statusMeta ? 'border-t border-[var(--i2-border)]' : ''
          }`}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {onToggleEarbudMode && (
              <button
                type="button"
                onClick={onToggleEarbudMode}
                className={`inline-flex h-6 items-center gap-1 rounded-md border px-2 font-medium transition cursor-pointer ${
                  earbudMode
                    ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB]'
                    : 'border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                }`}
                title="AI 同传耳机模式：大字聚焦译文，全双工持续聆听不打断"
              >
                <Headphones className="h-3 w-3" />
                <span>同传耳机</span>
              </button>
            )}
            {onOpenSplitView && (
              <button
                type="button"
                onClick={onOpenSplitView}
                className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2 font-medium text-[var(--i2-text-secondary)] transition hover:text-[var(--i2-text)] cursor-pointer"
                title="面对面 180° 双人分屏"
              >
                <FlipVertical2 className="h-3 w-3" />
                <span>面对面 180°</span>
              </button>
            )}
            {onOpenQrShare && (
              <button
                type="button"
                onClick={onOpenQrShare}
                className={`inline-flex h-6 items-center gap-1 rounded-md border px-2 font-medium transition cursor-pointer ${
                  companionGuestCount > 0
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                }`}
                title="跨设备扫码双人互译 / 多语同传广播"
              >
                <QrCode className="h-3 w-3" />
                <span>扫码互译</span>
                {companionGuestCount > 0 && (
                  <span className="ml-0.5 font-mono tabular-nums">({companionGuestCount})</span>
                )}
              </button>
            )}
          </div>

          {onAddBookmark && (isLive || finalizedCards.length > 0) && (
            <div className="flex items-center gap-1">
              {(
                [
                  { kind: 'highlight', label: '标重点' },
                  { kind: 'action', label: '标待办' },
                  { kind: 'question', label: '标疑问' },
                ] as const
              ).map((item) => (
                <button
                  key={item.kind}
                  type="button"
                  onClick={() => triggerLiveBookmark(item.kind)}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2 text-[11px] text-[var(--i2-text-secondary)] transition hover:border-[#2563EB] hover:text-[#2563EB] cursor-pointer"
                >
                  <Bookmark className="h-2.5 w-2.5" />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {(classroomTopic || contextSummary) && (
          <div className="mx-auto max-w-4xl truncate border-t border-[var(--i2-border)] px-4 py-1.5 text-[11px] text-[var(--i2-text-secondary)] sm:px-6">
            {classroomTopic && (
              <>
                <span className="font-medium text-[var(--i2-text)]">课堂主题：</span>
                <span>{classroomTopic}</span>
                {contextSummary && <span className="mx-1.5 text-[var(--i2-text-tertiary)]">·</span>}
              </>
            )}
            {contextSummary && (
              <>
                <span className="font-medium text-[#2563EB]">领域语境：</span>
                <span>{contextSummary}</span>
              </>
            )}
          </div>
        )}

        {degradedNotice && (
          <div className="mx-auto max-w-4xl border-t border-[var(--i2-border)] px-4 py-2 text-xs text-amber-600 dark:text-amber-400 sm:px-6">
            {degradedNotice}
          </div>
        )}
        {savedBanner && !isLive && (
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 border-t border-[var(--i2-border)] px-4 py-2 text-xs text-[var(--i2-text-secondary)] sm:px-6">
            <span>{savedBanner}</span>
            <button
              type="button"
              onClick={onDismissSavedBanner}
              className="text-[11px] text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              知道了
            </button>
          </div>
        )}
      </div>

      {/* Linked Audio Playback Bar (Speed + Active Segment Tracking + Bookmark Jumps + Download) */}
      {activeAudioUrl && !isLive && (
        <div className="shrink-0 border-b border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-2 sm:px-6">
          <div className="mx-auto max-w-4xl space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-medium text-[var(--i2-text-secondary)]">录音回放</span>
              <audio
                ref={audioPlayerRef}
                controls
                src={activeAudioUrl}
                onTimeUpdate={(e) => setActivePlaybackMs(Math.round(e.currentTarget.currentTime * 1000))}
                onEnded={() => setActivePlaybackMs(null)}
                className="h-8 min-w-[200px] flex-1"
              />
              <div className="flex items-center gap-1">
                {PLAYBACK_SPEEDS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => applyPlaybackSpeed(r)}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[11px] tabular-nums transition cursor-pointer ${
                      playbackSpeed === r
                        ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB]'
                        : 'border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text-secondary)]'
                    }`}
                  >
                    {r}x
                  </button>
                ))}
              </div>
              <a
                href={activeAudioUrl}
                download="one-interpreter-recording.webm"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2 text-[11px] font-medium text-[var(--i2-text)] hover:border-[#2563EB] hover:text-[#2563EB]"
              >
                <Download className="h-3 w-3" />
                <span>下载录音</span>
              </a>
            </div>
            {bookmarks.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-[var(--i2-text-tertiary)]">书签跳转：</span>
                {bookmarks.map((bm) => {
                  const meta = BOOKMARK_KIND_META[bm.kind] || BOOKMARK_KIND_META.highlight;
                  return (
                    <span
                      key={bm.id}
                      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 ${meta.badgeClass}`}
                    >
                      <button
                        type="button"
                        onClick={() => seekAudio(bm.timestampMs)}
                        className="inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span className="font-mono tabular-nums">{formatMs(bm.timestampMs)}</span>
                        <span>{meta.label}</span>
                      </button>
                      {onDeleteBookmark && (
                        <button
                          type="button"
                          onClick={() => onDeleteBookmark(bm.id)}
                          className="opacity-65 hover:opacity-100 cursor-pointer"
                          aria-label="删除书签"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Bilingual Transcript Canvas */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-4xl">
          {finalizedCards.length === 0 && !livePartial ? (
            <div className="flex min-h-[52vh] flex-col items-center justify-center text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)]">
                <Mic className="h-5 w-5" />
              </div>
              <h2 className="text-base font-semibold tracking-tight text-[var(--i2-text)]">
                {myLanguageLabel} ⇄ {otherLanguageLabel} 实时同传就绪
              </h2>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[var(--i2-text-secondary)]">
                端到端极速首字与上下文语境精修双核驱动，支持持续拾音不打断、同步录音、扫码互译与矢量 PDF 归档。
              </p>
              {lifecycle === 'idle' && (
                <button
                  type="button"
                  onClick={onStartLive}
                  className="mt-5 inline-flex h-9 items-center gap-2 rounded-lg bg-[#2563EB] px-4 text-xs font-medium text-white shadow-xs transition hover:bg-[#1D4ED8] cursor-pointer"
                >
                  <Mic className="h-3.5 w-3.5" />
                  <span>开始实时同传</span>
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[var(--i2-border)]">
              {finalizedCards.map((card, cardIdx) => {
                const srcRtl = Boolean(langByCode.get(card.sourceLanguage)?.rtl);
                const tgtRtl = Boolean(langByCode.get(card.targetLanguage)?.rtl);
                const isEditingSpeaker = editingSpeakerId === card.id;
                const timeLabel = formatMs(card.segment.startMs);
                const cardBookmarks = bookmarksBySegId.get(card.id) || [];
                const nextStartMs = finalizedCards[cardIdx + 1]?.segment.startMs;
                const isPlayingCard =
                  activePlaybackMs !== null &&
                  typeof card.segment.startMs === 'number' &&
                  activePlaybackMs >= card.segment.startMs &&
                  (typeof nextStartMs === 'number'
                    ? activePlaybackMs < nextStartMs
                    : activePlaybackMs <= (card.segment.endMs || card.segment.startMs + 8000));

                return (
                  <article
                    key={card.id}
                    className={`group py-5 first:pt-1 transition-colors ${
                      isPlayingCard ? '-mx-3 rounded-xl bg-[#2563EB]/[0.05] px-3' : ''
                    }`}
                  >
                    {/* Quiet Metadata & Hover Actions */}
                    <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        {isEditingSpeaker ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (speakerDraft.trim()) onRenameSpeaker(card.id, speakerDraft.trim());
                              setEditingSpeakerId(null);
                            }}
                            className="flex items-center gap-1"
                          >
                            <input
                              type="text"
                              autoFocus
                              value={speakerDraft}
                              onChange={(e) => setSpeakerDraft(e.target.value)}
                              onBlur={() => setEditingSpeakerId(null)}
                              className="h-6 w-28 rounded border border-[#2563EB] bg-[var(--i2-bg)] px-1.5 text-xs text-[var(--i2-text)] focus:outline-none"
                            />
                          </form>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSpeakerId(card.id);
                              setSpeakerDraft(card.speakerLabel);
                            }}
                            title="点击修改发言人名称"
                            className="font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                          >
                            {card.speakerLabel}
                          </button>
                        )}
                        {timeLabel && (
                          <>
                            <span className="text-[var(--i2-border)]" aria-hidden="true">·</span>
                            <button
                              type="button"
                              onClick={() => seekAudio(card.segment.startMs)}
                              disabled={!activeAudioUrl}
                              className={`font-mono text-[11px] tabular-nums ${
                                isPlayingCard
                                  ? 'font-semibold text-[#2563EB]'
                                  : 'text-[var(--i2-text-tertiary)]'
                              } ${activeAudioUrl ? 'hover:text-[#2563EB] cursor-pointer' : 'cursor-default'}`}
                            >
                              {timeLabel}
                            </button>
                          </>
                        )}
                        {cardBookmarks.map((bm) => {
                          const meta = BOOKMARK_KIND_META[bm.kind] || BOOKMARK_KIND_META.highlight;
                          return (
                            <span
                              key={bm.id}
                              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${meta.badgeClass}`}
                            >
                              {meta.label}
                              {onDeleteBookmark && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteBookmark(bm.id)}
                                  className="opacity-65 hover:opacity-100 cursor-pointer"
                                  aria-label="取消书签"
                                >
                                  <X className="h-2.5 w-2.5" />
                                </button>
                              )}
                            </span>
                          );
                        })}
                      </div>

                      {/* Restrained hover actions */}
                      <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                        {onAddBookmark && (
                          <button
                            type="button"
                            onClick={() =>
                              onAddBookmark({
                                segmentId: card.id,
                                timestampMs: card.segment.startMs || 0,
                                kind: 'highlight',
                                note: card.translatedText?.slice(0, 80) || card.sourceText?.slice(0, 80) || '',
                              })
                            }
                            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-[var(--i2-text-secondary)] hover:bg-[var(--i2-surface)] hover:text-amber-600 cursor-pointer"
                            title="标记为重点书签"
                          >
                            <Bookmark className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">重点</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onReplaySegment(card.segment)}
                          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-[var(--i2-text-secondary)] hover:bg-[var(--i2-surface)] hover:text-[var(--i2-text)] cursor-pointer"
                          title="朗读译文"
                        >
                          {replayingSegId === card.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB]" />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5" />
                          )}
                          <span className="hidden sm:inline">朗读</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onCopyText(card.id, card.sourceText, card.translatedText)}
                          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-[var(--i2-text-secondary)] hover:bg-[var(--i2-surface)] hover:text-[var(--i2-text)] cursor-pointer"
                          title="复制双语"
                        >
                          {copiedId === card.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          <span className="hidden sm:inline">{copiedId === card.id ? '已复制' : '复制'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onExpandAttention(card)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--i2-text-secondary)] hover:bg-[var(--i2-surface)] hover:text-[var(--i2-text)] cursor-pointer"
                          title="全屏大字展示"
                        >
                          <Maximize2 className="h-3.5 w-3.5" />
                        </button>
                        {onSavePhrase && (
                          <button
                            type="button"
                            onClick={() => onSavePhrase(card.segment)}
                            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-[var(--i2-text-secondary)] hover:bg-[var(--i2-surface)] hover:text-[var(--i2-text)] cursor-pointer"
                            title="存入语言中心词库"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">存词</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Clean DeepL-style Bilingual Pair (Earbud Focus OR Side-by-side) */}
                    {earbudMode ? (
                      <div className="space-y-1.5">
                        <p
                          dir={tgtRtl ? 'rtl' : 'ltr'}
                          className="text-[19px] sm:text-[21px] font-semibold leading-[1.58] tracking-[-0.01em] text-[var(--i2-text)] whitespace-pre-wrap break-words"
                          style={tgtRtl ? { fontFamily: "'Noto Naskh Arabic', 'Amiri', serif" } : undefined}
                        >
                          {card.translatedText || card.sourceText}
                        </p>
                        <p
                          dir={srcRtl ? 'rtl' : 'ltr'}
                          className="text-[13px] leading-[1.68] text-[var(--i2-text-tertiary)] whitespace-pre-wrap break-words"
                          style={srcRtl ? { fontFamily: "'Noto Naskh Arabic', 'Amiri', serif" } : undefined}
                        >
                          {card.sourceText || '—'}
                        </p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-2 md:grid-cols-2 md:gap-8">
                        <p
                          dir={srcRtl ? 'rtl' : 'ltr'}
                          className="text-[13.5px] leading-[1.72] text-[var(--i2-text-secondary)] whitespace-pre-wrap break-words"
                          style={srcRtl ? { fontFamily: "'Noto Naskh Arabic', 'Amiri', serif" } : undefined}
                        >
                          {card.sourceText || '—'}
                        </p>
                        <p
                          dir={tgtRtl ? 'rtl' : 'ltr'}
                          className="text-[16px] sm:text-[17px] font-medium leading-[1.68] tracking-[-0.005em] text-[var(--i2-text)] whitespace-pre-wrap break-words"
                          style={tgtRtl ? { fontFamily: "'Noto Naskh Arabic', 'Amiri', serif" } : undefined}
                        >
                          {card.translatedText || card.sourceText}
                        </p>
                      </div>
                    )}
                  </article>
                );
              })}

              {/* Active Streaming Turn — 3-State PROVISIONAL -> STABLE -> FINAL Prefix Lock */}
              {livePartial && (livePartial.sourceText || livePartial.translatedText) && (
                <article className="my-3 rounded-xl border border-[#2563EB]/25 bg-[#2563EB]/[0.03] px-4 py-4">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 font-medium text-[#2563EB]">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>
                        {livePartial.subtitleState === 'STABLE'
                          ? '稳定前缀已锁定 · 持续补充'
                          : '草稿识别中 · 实时流式译文'}
                      </span>
                      {partialDialectLabel && (
                        <>
                          <span className="text-[var(--i2-text-tertiary)]" aria-hidden="true">·</span>
                          <span className="text-[var(--i2-text-secondary)]">{partialDialectLabel}</span>
                        </>
                      )}
                    </div>
                    {livePartial.glossaryHits && livePartial.glossaryHits.length > 0 && (
                      <span className="truncate font-mono text-[10.5px] text-[var(--i2-text-tertiary)]">
                        术语：{livePartial.glossaryHits.slice(0, 2).map((g) => `${g.source}→${g.target}`).join(' / ')}
                      </span>
                    )}
                  </div>
                  <div className={earbudMode ? 'space-y-1.5' : 'grid grid-cols-1 gap-2 md:grid-cols-2 md:gap-8'}>
                    {!earbudMode && (
                      <p
                        dir={Boolean(langByCode.get(livePartial.sourceLanguage)?.rtl) ? 'rtl' : 'ltr'}
                        className="text-[13.5px] leading-[1.72] text-[var(--i2-text-secondary)] whitespace-pre-wrap break-words"
                        style={Boolean(langByCode.get(livePartial.sourceLanguage)?.rtl) ? { fontFamily: "'Noto Naskh Arabic', 'Amiri', serif" } : undefined}
                      >
                        {livePartial.stableSourcePrefix && livePartial.sourceText.startsWith(livePartial.stableSourcePrefix) ? (
                          <>
                            <span className="text-[var(--i2-text)]">{livePartial.stableSourcePrefix}</span>
                            <span className="opacity-65">{livePartial.sourceText.slice(livePartial.stableSourcePrefix.length)}</span>
                          </>
                        ) : (
                          livePartial.sourceText || '…'
                        )}
                      </p>
                    )}
                    <p
                      dir={Boolean(langByCode.get(livePartial.targetLanguage)?.rtl) ? 'rtl' : 'ltr'}
                      className={`${
                        earbudMode ? 'text-[19px] sm:text-[21px] font-semibold' : 'text-[16px] sm:text-[17px] font-medium'
                      } leading-[1.68] tracking-[-0.005em] whitespace-pre-wrap break-words`}
                      style={Boolean(langByCode.get(livePartial.targetLanguage)?.rtl) ? { fontFamily: "'Noto Naskh Arabic', 'Amiri', serif" } : undefined}
                    >
                      {stabilizedPartialTgt.full ? (
                        <>
                          <span className="text-[var(--i2-text)]">{stabilizedPartialTgt.stable}</span>
                          <span className="text-[var(--i2-text-secondary)] opacity-75">{stabilizedPartialTgt.draft}</span>
                        </>
                      ) : (
                        <span className="text-[var(--i2-text-tertiary)]">正在生成译文…</span>
                      )}
                    </p>
                    {earbudMode && livePartial.sourceText && (
                      <p
                        dir={Boolean(langByCode.get(livePartial.sourceLanguage)?.rtl) ? 'rtl' : 'ltr'}
                        className="text-[13px] leading-[1.68] text-[var(--i2-text-tertiary)] whitespace-pre-wrap break-words"
                      >
                        {livePartial.sourceText}
                      </p>
                    )}
                  </div>
                </article>
              )}
            </div>
          )}
          <div ref={streamEndRef} />
        </div>
      </div>

      {/* Quiet Docked Quick Text Input Bar */}
      {showQuickText && (
        <div className="shrink-0 border-t border-[var(--i2-border)] bg-[var(--i2-bg)] px-4 py-3 sm:px-6">
          <form onSubmit={onSubmitQuickText} className="mx-auto flex max-w-4xl items-center gap-2">
            <input
              type="text"
              value={quickText}
              onChange={(e) => onChangeQuickText(e.target.value)}
              placeholder="输入任意文字，即时双语翻译并朗读…"
              className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 text-sm text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] focus:border-[#2563EB] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!quickText.trim() || sendingQuickText}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 text-xs font-medium text-white transition hover:bg-[#1D4ED8] disabled:opacity-45 cursor-pointer"
            >
              {sendingQuickText ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              <span>翻译</span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 2. ARCHIVE & RECORDINGS VIEW (History, Folders, Synthesis, 6-Template PDF)
 * ========================================================================== */

interface ArchiveWorkspaceViewProps {
  folders: string[];
  selectedFolder: string;
  onSelectFolder: (folder: string) => void;
  onCreateFolder: (folder: string) => void;
  sessions: InterpreterSession[];
  searchQuery: string;
  onSearchChange: (q: string) => void;
  activeSessionId: string | null;
  activeAudioUrl: string | null;
  documents: InterpreterDocument[];
  pdfLayout: PdfLayoutType;
  onChangePdfLayout: (layout: PdfLayoutType) => void;
  generatingPdf: boolean;
  onOpenSession: (sid: string) => void;
  onMoveSessionFolder: (sid: string, folderName: string) => void;
  onDeleteSession: (sid: string) => void;
  onGeneratePdf: () => void;
  onJumpToLive: () => void;
  bookmarks?: InterpreterBookmark[];
  onAutoCategorize?: (sessionId: string) => void;
  autoCategorizingId?: string | null;
  selectedSynthIds?: string[];
  onToggleSynthSelect?: (sessionId: string) => void;
  onRunCrossSynthesis?: (goal: 'review' | 'exam' | 'project') => void;
  synthesizing?: boolean;
  synthesisResult?: string | null;
  onClearSynthesis?: () => void;
  pdfIncludeRefined?: boolean;
  onTogglePdfRefined?: (v: boolean) => void;
  pdfIncludeSummary?: boolean;
  onTogglePdfSummary?: (v: boolean) => void;
  pdfIncludeVocab?: boolean;
  onTogglePdfVocab?: (v: boolean) => void;
  pdfIncludeGlossary?: boolean;
  onTogglePdfGlossary?: (v: boolean) => void;
  pdfIncludeBookmarks?: boolean;
  onTogglePdfBookmarks?: (v: boolean) => void;
  onExportFormat?: (fmt: 'md' | 'srt' | 'txt') => void;
}

export const ArchiveWorkspaceView: React.FC<ArchiveWorkspaceViewProps> = ({
  folders,
  selectedFolder,
  onSelectFolder,
  onCreateFolder,
  sessions,
  searchQuery,
  onSearchChange,
  activeSessionId,
  activeAudioUrl,
  documents,
  pdfLayout,
  onChangePdfLayout,
  generatingPdf,
  onOpenSession,
  onMoveSessionFolder,
  onDeleteSession,
  onGeneratePdf,
  onJumpToLive,
  bookmarks = [],
  onAutoCategorize,
  autoCategorizingId = null,
  selectedSynthIds = [],
  onToggleSynthSelect,
  onRunCrossSynthesis,
  synthesizing = false,
  synthesisResult = null,
  onClearSynthesis,
  pdfIncludeRefined = false,
  onTogglePdfRefined,
  pdfIncludeSummary = true,
  onTogglePdfSummary,
  pdfIncludeVocab = true,
  onTogglePdfVocab,
  pdfIncludeGlossary = true,
  onTogglePdfGlossary,
  pdfIncludeBookmarks = true,
  onTogglePdfBookmarks,
  onExportFormat,
}) => {
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [archiveSpeed, setArchiveSpeed] = useState<number>(1);
  const [copiedSynth, setCopiedSynth] = useState(false);
  const archiveAudioRef = useRef<HTMLAudioElement | null>(null);

  const visibleSessions = useMemo(() => {
    if (selectedFolder === 'all') return sessions;
    return sessions.filter((s) => (s.folderName || '未分类') === selectedFolder);
  }, [sessions, selectedFolder]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId],
  );

  const setArchivePlaybackSpeed = (rate: number) => {
    setArchiveSpeed(rate);
    if (archiveAudioRef.current) {
      try {
        archiveAudioRef.current.playbackRate = rate;
      } catch {}
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row bg-[var(--i2-bg)]">
      {/* Left: Search + Folder Filter + Multi-Session Synthesis + Session List */}
      <aside className="flex min-h-0 w-full flex-col border-b border-[var(--i2-border)] lg:w-80 lg:shrink-0 lg:border-b-0 lg:border-r">
        <div className="space-y-2.5 border-b border-[var(--i2-border)] p-3.5">
          <div className="flex items-center gap-2 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 text-[var(--i2-text-tertiary)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索历史记录或转写内容…"
              className="min-w-0 flex-1 bg-transparent text-xs text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => onSelectFolder('all')}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
                selectedFolder === 'all'
                  ? 'bg-[#2563EB]/10 text-[#2563EB]'
                  : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-surface)]'
              }`}
            >
              全部
            </button>
            {folders.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => onSelectFolder(f)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
                  selectedFolder === f
                    ? 'bg-[#2563EB]/10 text-[#2563EB]'
                    : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-surface)]'
                }`}
              >
                {f}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setCreatingFolder((v) => !v)}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-surface)] hover:text-[var(--i2-text)] cursor-pointer"
              title="新建文件夹"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          </div>

          {creatingFolder && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newFolderName.trim()) return;
                onCreateFolder(newFolderName.trim());
                setNewFolderName('');
                setCreatingFolder(false);
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="输入新文件夹名称…"
                className="h-7 min-w-0 flex-1 rounded-md border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2 text-xs text-[var(--i2-text)] focus:border-[#2563EB] focus:outline-none"
              />
              <button
                type="submit"
                className="h-7 rounded-md bg-[#2563EB] px-2.5 text-xs font-medium text-white cursor-pointer"
              >
                添加
              </button>
            </form>
          )}

          {/* Cross-Session Synthesis Bar */}
          {selectedSynthIds.length > 0 && onRunCrossSynthesis && (
            <div className="rounded-lg border border-[#2563EB]/25 bg-[#2563EB]/[0.04] p-2 text-[11px]">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="inline-flex items-center gap-1 font-medium text-[#2563EB]">
                  <Layers className="h-3 w-3" />
                  已选 {selectedSynthIds.length} 场跨场汇总
                </span>
                {synthesizing && <Loader2 className="h-3 w-3 animate-spin text-[#2563EB]" />}
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { goal: 'review', label: '复习整合' },
                    { goal: 'exam', label: '考前串讲' },
                    { goal: 'project', label: '项目梳理' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.goal}
                    type="button"
                    disabled={synthesizing}
                    onClick={() => onRunCrossSynthesis(item.goal)}
                    className="rounded border border-[#2563EB]/30 bg-[var(--i2-bg)] py-1 font-medium text-[#2563EB] hover:bg-[#2563EB] hover:text-white disabled:opacity-45 cursor-pointer"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 divide-y divide-[var(--i2-border)] overflow-y-auto">
          {visibleSessions.length === 0 ? (
            <div className="px-4 py-12 text-center text-xs text-[var(--i2-text-tertiary)]">
              暂无保存的翻译记录
            </div>
          ) : (
            visibleSessions.map((sess) => {
              const isSelected = sess.id === activeSessionId;
              const isChecked = selectedSynthIds.includes(sess.id);
              return (
                <div
                  key={sess.id}
                  onClick={() => onOpenSession(sess.id)}
                  className={`group flex cursor-pointer items-start justify-between gap-2 px-3.5 py-3 transition ${
                    isSelected ? 'bg-[#2563EB]/[0.07]' : 'hover:bg-[var(--i2-surface)]'
                  }`}
                >
                  {onToggleSynthSelect && (
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => onToggleSynthSelect(sess.id)}
                      aria-label={`选择 ${sess.title || '场次'} 参与跨场汇总`}
                      className="mt-1 h-3.5 w-3.5 shrink-0 accent-[#2563EB] cursor-pointer"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-[var(--i2-text)]">
                      {sess.title || '未命名同传记录'}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--i2-text-tertiary)]">
                      <span className="font-mono tabular-nums">{formatClock(sess.durationSec || 0)}</span>
                      <span>·</span>
                      <span>{sess.segmentCount ?? 0} 条</span>
                      {sess.hasRecording && (
                        <>
                          <span>·</span>
                          <span className="text-[#2563EB]">含录音</span>
                        </>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteSession(sess.id);
                    }}
                    className="rounded p-1 text-[var(--i2-text-tertiary)] opacity-0 group-hover:opacity-100 hover:text-red-500 cursor-pointer"
                    title="删除记录"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Right: Cross-Session Synthesis + Selected Session Tools */}
      <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-8">
        {synthesisResult && (
          <div className="mx-auto mb-6 max-w-2xl rounded-xl border border-[#2563EB]/30 bg-[var(--i2-surface)] p-4">
            <div className="mb-2 flex items-center justify-between gap-2 border-b border-[var(--i2-border)] pb-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB]">
                <Layers className="h-3.5 w-3.5" />
                跨场智能汇总报告
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(synthesisResult).then(() => {
                      setCopiedSynth(true);
                      setTimeout(() => setCopiedSynth(false), 1600);
                    });
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                >
                  {copiedSynth ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedSynth ? '已复制' : '复制'}</span>
                </button>
                {onClearSynthesis && (
                  <button
                    type="button"
                    onClick={onClearSynthesis}
                    className="text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)] cursor-pointer"
                    aria-label="关闭汇总"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            <div className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--i2-text)]">
              {synthesisResult}
            </div>
          </div>
        )}

        {!activeSession ? (
          <div className="flex h-full min-h-[280px] flex-col items-center justify-center text-center">
            <Folder className="mb-3 h-7 w-7 text-[var(--i2-text-tertiary)]" />
            <p className="text-sm font-medium text-[var(--i2-text)]">选择左侧任意场次查看录音与文档</p>
            <p className="mt-1 text-xs text-[var(--i2-text-tertiary)]">
              支持同步音频回放、AI 自动归类、跨场汇总及 6 套专业双语 PDF 导出
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-2xl space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--i2-border)] pb-4">
              <div>
                <h2 className="text-base font-semibold text-[var(--i2-text)]">{activeSession.title}</h2>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--i2-text-tertiary)]">
                  <span>时长 {formatClock(activeSession.durationSec || 0)}</span>
                  <span>·</span>
                  <span>{activeSession.segmentCount ?? 0} 条双语字幕</span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={activeSession.folderName || '未分类'}
                  onChange={(e) => onMoveSessionFolder(activeSession.id, e.target.value)}
                  className="h-8 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2 text-xs text-[var(--i2-text)] focus:outline-none"
                >
                  {folders.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
                {onAutoCategorize && (
                  <button
                    type="button"
                    disabled={autoCategorizingId === activeSession.id}
                    onClick={() => onAutoCategorize(activeSession.id)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-xs font-medium text-[var(--i2-text)] hover:border-[#2563EB] hover:text-[#2563EB] disabled:opacity-50 cursor-pointer"
                    title="由 Sync AI 根据本场内容自动识别分类文件夹与规范标题"
                  >
                    {autoCategorizingId === activeSession.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    <span>AI 自动归类</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onJumpToLive}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 text-xs font-medium text-[var(--i2-text)] hover:border-[var(--i2-text-tertiary)] cursor-pointer"
                >
                  查看完整字幕
                </button>
              </div>
            </div>

            {/* Audio Player with Speed & Download */}
            <section className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[var(--i2-text-secondary)]">场次录音</h3>
                {activeAudioUrl && (
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1">
                      {PLAYBACK_SPEEDS.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setArchivePlaybackSpeed(r)}
                          className={`rounded border px-1.5 py-0.5 font-mono text-[11px] tabular-nums transition cursor-pointer ${
                            archiveSpeed === r
                              ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB]'
                              : 'border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)]'
                          }`}
                        >
                          {r}x
                        </button>
                      ))}
                    </div>
                    <a
                      href={activeAudioUrl}
                      download={`${(activeSession.title || 'recording').replace(/[\\/:*?"<>|]+/g, '_')}.webm`}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2 py-1 text-[11px] font-medium text-[var(--i2-text)] hover:border-[#2563EB] hover:text-[#2563EB]"
                    >
                      <Download className="h-3 w-3" />
                      <span>下载录音</span>
                    </a>
                  </div>
                )}
              </div>
              {activeAudioUrl ? (
                <audio ref={archiveAudioRef} controls src={activeAudioUrl} className="w-full" />
              ) : (
                <p className="text-xs text-[var(--i2-text-tertiary)]">该场次未包含录音文件。</p>
              )}
            </section>

            {/* Bookmarks Index */}
            {bookmarks.length > 0 && (
              <section className="space-y-2 border-t border-[var(--i2-border)] pt-5">
                <h3 className="text-xs font-semibold text-[var(--i2-text-secondary)]">
                  重点书签索引（{bookmarks.length}）
                </h3>
                <div className="space-y-1.5">
                  {bookmarks.map((bm) => {
                    const meta = BOOKMARK_KIND_META[bm.kind] || BOOKMARK_KIND_META.highlight;
                    return (
                      <div
                        key={bm.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${meta.badgeClass}`}>
                            {meta.label}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--i2-text-tertiary)]">
                            {formatMs(bm.timestampMs)}
                          </span>
                          <span className="truncate text-[var(--i2-text)]">{bm.note || '已标记时间戳'}</span>
                        </div>
                        {activeAudioUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!archiveAudioRef.current) return;
                              archiveAudioRef.current.currentTime = Math.max(0, bm.timestampMs / 1000);
                              archiveAudioRef.current.playbackRate = archiveSpeed;
                              void archiveAudioRef.current.play().catch(() => {});
                            }}
                            className="shrink-0 text-[11px] text-[#2563EB] hover:underline cursor-pointer"
                          >
                            定位播放
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Publication-Grade 6-Template Bilingual PDF & Multi-Format Export */}
            <section className="space-y-3 border-t border-[var(--i2-border)] pt-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--i2-text)]">导出高清双语 PDF 与多格式文档</h3>
                  <p className="mt-0.5 text-xs text-[var(--i2-text-tertiary)]">
                    内置 6 套矢量排版模板，支持简体中文、英文与阿拉伯语 RTL，可一键下载或网页打印
                  </p>
                </div>
                <button
                  type="button"
                  disabled={generatingPdf}
                  onClick={onGeneratePdf}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50 cursor-pointer"
                >
                  {generatingPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                  <span>{generatingPdf ? '生成中…' : '生成 PDF'}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {(
                  [
                    { id: 'parallel', label: '左右对照' },
                    { id: 'vertical', label: '上下双语' },
                    { id: 'reverse_vertical', label: '译文优先' },
                    { id: 'multilingual', label: '多语归档' },
                    { id: 'executive_minutes', label: '会议/课堂纪要' },
                    { id: 'clean_transcript', label: '极简打印版' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onChangePdfLayout(item.id)}
                    className={`rounded-lg border py-1.5 text-xs font-medium transition cursor-pointer ${
                      pdfLayout === item.id
                        ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB]'
                        : 'border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {/* Modular PDF Section Toggles */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-xs text-[var(--i2-text-secondary)]">
                {onTogglePdfRefined && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pdfIncludeRefined}
                      onChange={(e) => onTogglePdfRefined(e.target.checked)}
                      className="accent-[#2563EB]"
                    />
                    <span>优先使用 AI 精校稿</span>
                  </label>
                )}
                {onTogglePdfSummary && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pdfIncludeSummary}
                      onChange={(e) => onTogglePdfSummary(e.target.checked)}
                      className="accent-[#2563EB]"
                    />
                    <span>摘要与纪要</span>
                  </label>
                )}
                {onTogglePdfVocab && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pdfIncludeVocab}
                      onChange={(e) => onTogglePdfVocab(e.target.checked)}
                      className="accent-[#2563EB]"
                    />
                    <span>重点词汇</span>
                  </label>
                )}
                {onTogglePdfGlossary && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pdfIncludeGlossary}
                      onChange={(e) => onTogglePdfGlossary(e.target.checked)}
                      className="accent-[#2563EB]"
                    />
                    <span>专业术语表</span>
                  </label>
                )}
                {onTogglePdfBookmarks && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pdfIncludeBookmarks}
                      onChange={(e) => onTogglePdfBookmarks(e.target.checked)}
                      className="accent-[#2563EB]"
                    />
                    <span>重点书签</span>
                  </label>
                )}
              </div>

              {/* Print Preview & One-Click Multi-Format Export (.md / .srt / .txt) */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <a
                  href={`/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}/export/html?layout=${encodeURIComponent(pdfLayout)}&includeBookmarks=${pdfIncludeBookmarks ? '1' : '0'}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-[11px] font-medium text-[var(--i2-text)] hover:border-[#2563EB] hover:text-[#2563EB]"
                >
                  <Printer className="h-3 w-3" />
                  <span>网页打印预览</span>
                </a>
                {onExportFormat && (
                  <>
                    <button
                      type="button"
                      onClick={() => onExportFormat('md')}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-[11px] font-medium text-[var(--i2-text-secondary)] hover:border-[#2563EB] hover:text-[#2563EB] cursor-pointer"
                    >
                      <Download className="h-3 w-3" />
                      <span>Markdown (.md)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onExportFormat('srt')}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-[11px] font-medium text-[var(--i2-text-secondary)] hover:border-[#2563EB] hover:text-[#2563EB] cursor-pointer"
                    >
                      <Download className="h-3 w-3" />
                      <span>双语字幕 (.srt)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onExportFormat('txt')}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-[11px] font-medium text-[var(--i2-text-secondary)] hover:border-[#2563EB] hover:text-[#2563EB] cursor-pointer"
                    >
                      <Download className="h-3 w-3" />
                      <span>纯文本 (.txt)</span>
                    </button>
                  </>
                )}
              </div>

              {documents.length > 0 && (
                <div className="space-y-1.5 pt-2">
                  {documents.map((doc) => (
                    <div
                      key={doc.id}
                      className="flex items-center justify-between rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1 truncate text-[var(--i2-text)]">
                        {doc.title || doc.layout} · {doc.pageCount || 1} 页
                      </div>
                      <div className="flex items-center gap-2.5">
                        <a
                          href={`/api/interpreter/documents/${encodeURIComponent(doc.id)}/download`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#2563EB] hover:underline"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>下载</span>
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. COMPANION NOTES & SUMMARY VIEW (Polished Notes + Grounded Q&A)
 * ========================================================================== */

interface CompanionNotesViewProps {
  mode: InterpreterMode;
  sessionTitle: string;
  segmentCount: number;
  aiMessages: SyncAiMessage[];
  aiLoading: boolean;
  refinementBundle: InterpreterRefinementBundle | null;
  refining: boolean;
  onAskSyncAi: (opts: { intent: SyncAiIntent; question?: string }) => void;
  onTriggerRefine: () => void;
  onClearMessages: () => void;
  onAddVocabToLangCenter?: (term: string, translation: string) => void;
}

export const CompanionNotesView: React.FC<CompanionNotesViewProps> = ({
  sessionTitle,
  segmentCount,
  aiMessages,
  aiLoading,
  refinementBundle,
  refining,
  onAskSyncAi,
  onTriggerRefine,
  onClearMessages,
  onAddVocabToLangCenter,
}) => {
  const [question, setQuestion] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim() || aiLoading) return;
    onAskSyncAi({ intent: 'custom', question: question.trim() });
    setQuestion('');
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--i2-bg)]">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-3xl space-y-6">
          {/* Header & One-click Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--i2-border)] pb-4">
            <div>
              <h2 className="text-base font-semibold text-[var(--i2-text)]">
                {sessionTitle || '伴听整理与精校笔记'}
              </h2>
              <p className="mt-0.5 text-xs text-[var(--i2-text-tertiary)]">
                基于当前 {segmentCount} 条实时转写记录生成摘要、词汇与问答
              </p>
            </div>
            <button
              type="button"
              disabled={refining || segmentCount === 0}
              onClick={onTriggerRefine}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-45 cursor-pointer"
            >
              {refining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              <span>{refining ? '正在生成精校…' : '生成精校笔记'}</span>
            </button>
          </div>

          {/* Quick Intent Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { intent: 'summarize', label: '梳理核心要点' },
                { intent: 'explain_missed', label: '刚才没听懂 · 通俗拆解' },
                { intent: 'action_items', label: '提取待办与作业' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.intent}
                type="button"
                disabled={aiLoading}
                onClick={() => onAskSyncAi({ intent: btn.intent })}
                className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-1.5 text-xs font-medium text-[var(--i2-text)] transition hover:border-[#2563EB] hover:text-[#2563EB] disabled:opacity-45 cursor-pointer"
              >
                {btn.label}
              </button>
            ))}
            {aiMessages.length > 0 && (
              <button
                type="button"
                onClick={onClearMessages}
                className="ml-auto text-xs text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)] cursor-pointer"
              >
                清空对话
              </button>
            )}
          </div>

          {/* Structured Refinement Summary if generated */}
          {refinementBundle && (
            <div className="space-y-4 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
              {refinementBundle.executiveSummary && (
                <div>
                  <h3 className="text-xs font-semibold text-[var(--i2-text-secondary)]">内容摘要</h3>
                  <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-[var(--i2-text)]">
                    {refinementBundle.executiveSummary}
                  </p>
                </div>
              )}

              {(() => {
                let vocabItems: Array<{ term: string; translation: string; note?: string }> = [];
                try {
                  const parsed = JSON.parse(refinementBundle.keyVocabularyJson || '[]');
                  if (Array.isArray(parsed)) vocabItems = parsed;
                } catch {}
                if (vocabItems.length === 0) return null;
                return (
                  <div className="border-t border-[var(--i2-border)] pt-3">
                    <h3 className="mb-2 text-xs font-semibold text-[var(--i2-text-secondary)]">重点词汇</h3>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {vocabItems.map((v, i) => (
                        <div
                          key={`${v.term}_${i}`}
                          className="flex items-start justify-between gap-2 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-[var(--i2-text)]">{v.term}</div>
                            <div className="mt-0.5 text-[var(--i2-text-secondary)]">{v.translation}</div>
                          </div>
                          {onAddVocabToLangCenter && (
                            <button
                              type="button"
                              onClick={() => onAddVocabToLangCenter(v.term, v.translation)}
                              className="shrink-0 rounded border border-[var(--i2-border)] px-1.5 py-0.5 text-[11px] text-[var(--i2-text-secondary)] hover:border-[#2563EB] hover:text-[#2563EB] cursor-pointer"
                            >
                              加入词库
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {refinementBundle.learningNotes && (
                <div className="border-t border-[var(--i2-border)] pt-3">
                  <h3 className="text-xs font-semibold text-[var(--i2-text-secondary)]">整理笔记</h3>
                  <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-[var(--i2-text)]">
                    {refinementBundle.learningNotes}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Q&A Transcript Thread */}
          {aiMessages.length > 0 && (
            <div className="space-y-3">
              {aiMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-xl px-4 py-3 text-sm leading-relaxed ${
                    msg.role === 'user'
                      ? 'ml-auto max-w-[85%] bg-[#2563EB] text-white'
                      : 'border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text)] whitespace-pre-wrap'
                  }`}
                >
                  {msg.content}
                </div>
              ))}
              {aiLoading && (
                <div className="flex items-center gap-2 text-xs text-[var(--i2-text-tertiary)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>正在基于当前实录整理回答…</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Question Bar */}
      <div className="shrink-0 border-t border-[var(--i2-border)] bg-[var(--i2-bg)] px-4 py-3 sm:px-6">
        <form onSubmit={handleSubmit} className="mx-auto flex max-w-3xl items-center gap-2">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="针对刚才听译的内容提问…"
            className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 text-sm text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] focus:border-[#2563EB] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!question.trim() || aiLoading}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-45 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            <span>提问</span>
          </button>
        </form>
      </div>
    </div>
  );
};
