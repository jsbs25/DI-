import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileText,
  Folder,
  FolderPlus,
  Loader2,
  Maximize2,
  Mic,
  Pause,
  Play,
  Plus,
  Printer,
  Search,
  Send,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react';
import type {
  InterpreterDocument,
  InterpreterLanguageSpec,
  InterpreterMode,
  InterpreterRefinementBundle,
  InterpreterSegment,
  InterpreterSession,
  PdfLayoutType,
  SyncAiIntent,
  SyncAiMessage,
} from '../../services/interpreter/types';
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

/* ============================================================================
 * 1. LIVE BILINGUAL TRANSCRIPT WORKSPACE (DeepL × Linear Professional Tool)
 * ========================================================================== */

const LiveAudioMeterBar: React.FC<{
  silenceStandby: boolean;
  audioLevel?: number;
  subscribeAudioLevel?: (cb: (lvl: number) => void) => () => void;
}> = React.memo(({ silenceStandby, audioLevel = 0, subscribeAudioLevel }) => {
  const barRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const apply = (lvl: number) => {
      if (barRef.current) {
        const pct = Math.min(100, Math.round((silenceStandby ? 0.04 : lvl) * 100));
        barRef.current.style.width = `${pct}%`;
      }
    };
    if (subscribeAudioLevel) {
      return subscribeAudioLevel(apply);
    }
    apply(audioLevel);
    return undefined;
  }, [subscribeAudioLevel, silenceStandby, audioLevel]);

  return (
    <div className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-[var(--i2-fill-secondary)] sm:block">
      <div
        ref={barRef}
        className="h-full rounded-full bg-[#2563EB] transition-[width] duration-75"
        style={{ width: `${Math.min(100, Math.round((silenceStandby ? 0.04 : audioLevel) * 100))}%` }}
      />
    </div>
  );
});

const LiveElapsedClock: React.FC<{
  elapsedSec?: number;
  subscribeElapsedSec?: (cb: (sec: number) => void) => () => void;
}> = React.memo(({ elapsedSec = 0, subscribeElapsedSec }) => {
  const [sec, setSec] = useState<number>(elapsedSec);
  useEffect(() => {
    if (subscribeElapsedSec) {
      return subscribeElapsedSec(setSec);
    }
    setSec(elapsedSec);
    return undefined;
  }, [subscribeElapsedSec, elapsedSec]);

  return (
    <span className="font-mono text-xs tabular-nums text-[var(--i2-text-tertiary)]">
      {formatClock(sec)}
    </span>
  );
});

interface LiveFinalizedCardRowProps {
  card: LiveStreamCardItem;
  srcRtl: boolean;
  tgtRtl: boolean;
  timeLabel: string;
  isEditingSpeaker: boolean;
  speakerDraft: string;
  onStartEditSpeaker: (id: string, currentLabel: string) => void;
  onChangeSpeakerDraft: (v: string) => void;
  onCommitSpeaker: (id: string, nextName: string) => void;
  onCancelEditSpeaker: () => void;
  activeAudioUrl: string | null;
  onSeekAudio: (startMs?: number) => void;
  onReplaySegment: (seg: InterpreterSegment) => void;
  replaying: boolean;
  onCopyText: (id: string, src: string, tgt: string) => void;
  copied: boolean;
  onExpandAttention: (card: LiveStreamCardItem) => void;
  onSavePhrase?: (seg: InterpreterSegment) => void;
  onAskAi?: (seg: InterpreterSegment) => void;
}

const LiveFinalizedCardRow: React.FC<LiveFinalizedCardRowProps> = React.memo(({
  card,
  srcRtl,
  tgtRtl,
  timeLabel,
  isEditingSpeaker,
  speakerDraft,
  onStartEditSpeaker,
  onChangeSpeakerDraft,
  onCommitSpeaker,
  onCancelEditSpeaker,
  activeAudioUrl,
  onSeekAudio,
  onReplaySegment,
  replaying,
  onCopyText,
  copied,
  onExpandAttention,
  onSavePhrase,
  onAskAi,
}) => (
  <article
    className="group py-5 first:pt-1 transition-colors"
    style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 92px' }}
  >
    <div className="mb-2 flex items-center justify-between gap-2 text-xs">
      <div className="flex items-center gap-2 min-w-0">
        {isEditingSpeaker ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (speakerDraft.trim()) onCommitSpeaker(card.id, speakerDraft.trim());
              onCancelEditSpeaker();
            }}
            className="flex items-center gap-1"
          >
            <input
              type="text"
              autoFocus
              value={speakerDraft}
              onChange={(e) => onChangeSpeakerDraft(e.target.value)}
              onBlur={onCancelEditSpeaker}
              className="h-6 w-28 rounded border border-[#2563EB] bg-[var(--i2-bg)] px-1.5 text-xs text-[var(--i2-text)] focus:outline-none"
            />
          </form>
        ) : (
          <button
            type="button"
            onClick={() => onStartEditSpeaker(card.id, card.speakerLabel)}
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
              onClick={() => onSeekAudio(card.segment.startMs)}
              disabled={!activeAudioUrl}
              className={`font-mono text-[11px] tabular-nums text-[var(--i2-text-tertiary)] ${
                activeAudioUrl ? 'hover:text-[#2563EB] cursor-pointer' : 'cursor-default'
              }`}
            >
              {timeLabel}
            </button>
          </>
        )}
      </div>

      <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
        <button
          type="button"
          onClick={() => onReplaySegment(card.segment)}
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-[var(--i2-text-secondary)] hover:bg-[var(--i2-surface)] hover:text-[var(--i2-text)] cursor-pointer"
          title="朗读译文"
        >
          {replaying ? (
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
          {copied ? (
            <Check className="h-3.5 w-3.5 text-emerald-500" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          <span className="hidden sm:inline">{copied ? '已复制' : '复制'}</span>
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
        {onAskAi && (
          <button
            type="button"
            onClick={() => onAskAi(card.segment)}
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-[var(--i2-text-secondary)] hover:bg-[var(--i2-surface)] hover:text-[var(--i2-text)] cursor-pointer"
            title="送入 ONE AI 精讲这句话"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">问 AI</span>
          </button>
        )}
      </div>
    </div>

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
  </article>
));

interface LiveTranslatorCanvasProps {
  lifecycle: 'idle' | 'connecting' | 'recording' | 'paused';
  silenceStandby: boolean;
  recState: 'idle' | 'recording' | 'paused' | 'finalizing' | 'saved' | 'error';
  recordEnabled: boolean;
  elapsedSec?: number;
  audioLevel?: number;
  subscribeElapsedSec?: (cb: (sec: number) => void) => () => void;
  subscribeAudioLevel?: (cb: (lvl: number) => void) => () => void;
  degradedNotice: string | null;
  savedBanner: string | null;
  onDismissSavedBanner: () => void;
  finalizedCards: LiveStreamCardItem[];
  livePartial: {
    sourceText: string;
    translatedText: string;
    sourceLanguage: string;
    targetLanguage: string;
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
  onAskAi?: (seg: InterpreterSegment) => void;
  activeAudioUrl: string | null;
  audioPlayerRef: React.RefObject<HTMLAudioElement | null>;
  showQuickText: boolean;
  quickText: string;
  onChangeQuickText: (v: string) => void;
  onSubmitQuickText: (e: React.FormEvent) => void;
  sendingQuickText: boolean;
  streamEndRef: React.RefObject<HTMLDivElement | null>;
}

export const LiveTranslatorCanvas: React.FC<LiveTranslatorCanvasProps> = ({
  lifecycle,
  silenceStandby,
  recState,
  recordEnabled,
  elapsedSec = 0,
  audioLevel = 0,
  subscribeElapsedSec,
  subscribeAudioLevel,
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
  onAskAi,
  activeAudioUrl,
  audioPlayerRef,
  showQuickText,
  quickText,
  onChangeQuickText,
  onSubmitQuickText,
  sendingQuickText,
  streamEndRef,
}) => {
  const [editingSpeakerId, setEditingSpeakerId] = useState<string | null>(null);
  const [speakerDraft, setSpeakerDraft] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const rafScrollRef = useRef<number | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distance < 180 && rafScrollRef.current === null) {
      rafScrollRef.current = requestAnimationFrame(() => {
        rafScrollRef.current = null;
        if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      });
    }
    return () => {
      if (rafScrollRef.current !== null) {
        cancelAnimationFrame(rafScrollRef.current);
        rafScrollRef.current = null;
      }
    };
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

  const seekAudio = useCallback((startMs?: number) => {
    if (!activeAudioUrl || !audioPlayerRef.current || typeof startMs !== 'number') return;
    try {
      audioPlayerRef.current.currentTime = Math.max(0, startMs / 1000);
      void audioPlayerRef.current.play().catch(() => {});
    } catch {}
  }, [activeAudioUrl, audioPlayerRef]);

  const handleStartEditSpeaker = useCallback((id: string, label: string) => {
    setEditingSpeakerId(id);
    setSpeakerDraft(label);
  }, []);

  const handleCancelEditSpeaker = useCallback(() => {
    setEditingSpeakerId(null);
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--i2-bg)]">
      {/* Subtle Hairline Live Status & Audio Activity Strip (only when active or notice present) */}
      {(statusMeta || degradedNotice || savedBanner) && (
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
                  <LiveAudioMeterBar
                    silenceStandby={silenceStandby}
                    audioLevel={audioLevel}
                    subscribeAudioLevel={subscribeAudioLevel}
                  />
                )}
                <LiveElapsedClock elapsedSec={elapsedSec} subscribeElapsedSec={subscribeElapsedSec} />
              </div>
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
      )}

      {/* Playback bar if current session has saved recording */}
      {activeAudioUrl && !isLive && (
        <div className="shrink-0 border-b border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-2 sm:px-6">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-3">
            <span className="text-xs font-medium text-[var(--i2-text-secondary)]">录音回放</span>
            <audio ref={audioPlayerRef} controls src={activeAudioUrl} className="h-8 flex-1 min-w-[200px]" />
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
                支持自动双向识别、智能静默保活防幻听、同步分段录音，全链路统一规范简体中文。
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
              {finalizedCards.map((card) => (
                <LiveFinalizedCardRow
                  key={card.id}
                  card={card}
                  srcRtl={Boolean(langByCode.get(card.sourceLanguage)?.rtl)}
                  tgtRtl={Boolean(langByCode.get(card.targetLanguage)?.rtl)}
                  timeLabel={formatMs(card.segment.startMs)}
                  isEditingSpeaker={editingSpeakerId === card.id}
                  speakerDraft={editingSpeakerId === card.id ? speakerDraft : ''}
                  onStartEditSpeaker={handleStartEditSpeaker}
                  onChangeSpeakerDraft={setSpeakerDraft}
                  onCommitSpeaker={onRenameSpeaker}
                  onCancelEditSpeaker={handleCancelEditSpeaker}
                  activeAudioUrl={activeAudioUrl}
                  onSeekAudio={seekAudio}
                  onReplaySegment={onReplaySegment}
                  replaying={replayingSegId === card.id}
                  onCopyText={onCopyText}
                  copied={copiedId === card.id}
                  onExpandAttention={onExpandAttention}
                  onSavePhrase={onSavePhrase}
                  onAskAi={onAskAi}
                />
              ))}

              {/* Active Streaming Turn — clean bordered surface, no thick left accent bar */}
              {livePartial && (livePartial.sourceText || livePartial.translatedText) && (
                <article className="my-3 rounded-xl border border-[#2563EB]/25 bg-[#2563EB]/[0.03] px-4 py-4">
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-[#2563EB]">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>实时识别与翻译中</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2 md:gap-8">
                    <p
                      dir={Boolean(langByCode.get(livePartial.sourceLanguage)?.rtl) ? 'rtl' : 'ltr'}
                      className="text-[13.5px] leading-[1.72] text-[var(--i2-text-secondary)] whitespace-pre-wrap break-words"
                    >
                      {livePartial.sourceText || '…'}
                    </p>
                    <p
                      dir={Boolean(langByCode.get(livePartial.targetLanguage)?.rtl) ? 'rtl' : 'ltr'}
                      className="text-[16px] sm:text-[17px] font-medium leading-[1.68] tracking-[-0.005em] text-[var(--i2-text)] whitespace-pre-wrap break-words"
                    >
                      {livePartial.translatedText || '正在生成译文…'}
                    </p>
                  </div>
                </article>
              )}
            </div>
          )}
          <div ref={streamEndRef} />
        </div>
      </div>

      {/* Quiet Docked Quick Text Input Bar (shown when enabled or in text-only fallback) */}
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
 * 2. ARCHIVE & RECORDINGS VIEW (History, Folders, Audio Replay, Bilingual PDF)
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
}) => {
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  const visibleSessions = useMemo(() => {
    if (selectedFolder === 'all') return sessions;
    return sessions.filter((s) => (s.folderName || '未分类') === selectedFolder);
  }, [sessions, selectedFolder]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row bg-[var(--i2-bg)]">
      {/* Left: Search + Folder Filter + Session List */}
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
        </div>

        <div className="min-h-0 flex-1 divide-y divide-[var(--i2-border)] overflow-y-auto">
          {visibleSessions.length === 0 ? (
            <div className="px-4 py-12 text-center text-xs text-[var(--i2-text-tertiary)]">
              暂无保存的翻译记录
            </div>
          ) : (
            visibleSessions.map((sess) => {
              const isSelected = sess.id === activeSessionId;
              return (
                <div
                  key={sess.id}
                  onClick={() => onOpenSession(sess.id)}
                  className={`group flex cursor-pointer items-start justify-between gap-2 px-3.5 py-3 transition ${
                    isSelected ? 'bg-[#2563EB]/[0.07]' : 'hover:bg-[var(--i2-surface)]'
                  }`}
                >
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

      {/* Right: Selected Session Tools (Audio Replay + Folder + Bilingual PDF Export) */}
      <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-8">
        {!activeSession ? (
          <div className="flex h-full min-h-[280px] flex-col items-center justify-center text-center">
            <Folder className="mb-3 h-7 w-7 text-[var(--i2-text-tertiary)]" />
            <p className="text-sm font-medium text-[var(--i2-text)]">选择左侧任意场次查看录音与文档</p>
            <p className="mt-1 text-xs text-[var(--i2-text-tertiary)]">
              支持同步音频回放、目录归档及高清双语 PDF 导出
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
              <div className="flex items-center gap-2">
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
                <button
                  type="button"
                  onClick={onJumpToLive}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 text-xs font-medium text-[var(--i2-text)] hover:border-[var(--i2-text-tertiary)] cursor-pointer"
                >
                  查看完整字幕
                </button>
              </div>
            </div>

            {/* Audio Player */}
            <section className="space-y-2">
              <h3 className="text-xs font-semibold text-[var(--i2-text-secondary)]">场次录音</h3>
              {activeAudioUrl ? (
                <audio controls src={activeAudioUrl} className="w-full" />
              ) : (
                <p className="text-xs text-[var(--i2-text-tertiary)]">该场次未包含录音文件。</p>
              )}
            </section>

            {/* Bilingual PDF Export */}
            <section className="space-y-3 border-t border-[var(--i2-border)] pt-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--i2-text)]">导出高清双语 PDF</h3>
                  <p className="mt-0.5 text-xs text-[var(--i2-text-tertiary)]">
                    支持简体中文与多语种清晰矢量排版，可直接下载或打印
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

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {(
                  [
                    { id: 'parallel', label: '左右对照' },
                    { id: 'vertical', label: '上下双语' },
                    { id: 'reverse_vertical', label: '译文优先' },
                    { id: 'multilingual', label: '多语归档' },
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
