import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Copy,
  Folder,
  FolderPlus,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  QrCode,
  Send,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import type {
  InterpreterLanguageSpec,
  InterpreterMode,
  InterpreterSegment,
  SyncAiIntent,
  SyncAiMessage,
} from '../../services/interpreter/types';
import { formatTimerMMSS } from './LecSyncOrbStage';

const RTL_SCRIPT_RE = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

export function isTextRtl(text: string, langCode?: string, langByCode?: Map<string, InterpreterLanguageSpec>): boolean {
  if (langCode && langByCode?.get(langCode)?.rtl) return true;
  if (text && RTL_SCRIPT_RE.test(text)) return true;
  return false;
}

const SPEAKER_PALETTE = [
  { bar: '#5B9BF3', text: '#4A89E8', darkText: '#7AB3FF' }, // 发言人 1 - Sky Blue
  { bar: '#34C78A', text: '#2EB37B', darkText: '#56DDA4' }, // 发言人 2 - Emerald
  { bar: '#F59E0B', text: '#D97706', darkText: '#FBBF24' }, // 发言人 3 - Amber
  { bar: '#8B5CF6', text: '#7C3AED', darkText: '#A78BFA' }, // 发言人 4 - Violet
];

export interface LiveStreamCardItem {
  id: string;
  speakerId: string;
  speakerLabel: string;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  segment: InterpreterSegment;
}

interface LecSyncLiveStreamViewProps {
  theme: 'light' | 'dark';
  mode: InterpreterMode;
  lifecycle: 'idle' | 'connecting' | 'recording' | 'paused';
  elapsedSec: number;
  audioLevel: number;
  folderName: string;
  folders: string[];
  onChangeFolder: (folder: string) => void;
  onCreateFolder: (folder: string) => void;
  finalizedCards: LiveStreamCardItem[];
  livePartial: {
    sourceText: string;
    translatedText: string;
    sourceLanguage?: string;
    targetLanguage?: string;
  } | null;
  langByCode: Map<string, InterpreterLanguageSpec>;
  onBackToOrb: () => void;
  onPause: () => void;
  onResume: () => void;
  onEndAndSave: () => void;
  onStartNew: () => void;
  onReplaySegment: (seg: InterpreterSegment) => void;
  replayingSegId: string | null;
  onCopyText: (id: string, src: string, tgt: string) => void;
  copiedId: string | null;
  onExpandAttention: (card: LiveStreamCardItem) => void;
  onRenameSpeaker: (segId: string, nextName: string) => void;
  // Quick silent text input (optional, toggled in settings or text-only fallback)
  showQuickText: boolean;
  quickText: string;
  onChangeQuickText: (v: string) => void;
  onSubmitQuickText: (e: React.FormEvent) => void;
  sendingQuickText: boolean;
  // QR Share shortcut for 多人共享 mode
  onOpenQrShare?: () => void;
  creatingQrShare?: boolean;
  // Sync AI companion dock
  aiMessages: SyncAiMessage[];
  aiLoading: boolean;
  onAskSyncAi: (opts: { intent: SyncAiIntent; question?: string }) => void;
  onOpenFullSyncAi: () => void;
  onClearAiMessages?: () => void;
}

export const LecSyncLiveStreamView: React.FC<LecSyncLiveStreamViewProps> = ({
  theme,
  mode,
  lifecycle,
  elapsedSec,
  audioLevel,
  folderName,
  folders,
  onChangeFolder,
  onCreateFolder,
  finalizedCards,
  livePartial,
  langByCode,
  onBackToOrb,
  onPause,
  onResume,
  onEndAndSave,
  onStartNew,
  onReplaySegment,
  replayingSegId,
  onCopyText,
  copiedId,
  onExpandAttention,
  onRenameSpeaker,
  showQuickText,
  quickText,
  onChangeQuickText,
  onSubmitQuickText,
  sendingQuickText,
  onOpenQrShare,
  creatingQrShare,
  aiMessages,
  aiLoading,
  onAskSyncAi,
  onOpenFullSyncAi,
}) => {
  const isDark = theme === 'dark';
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [newFolderDraft, setNewFolderDraft] = useState('');
  const [aiInput, setAiInput] = useState('');
  const [aiDrawerExpanded, setAiDrawerExpanded] = useState(false);
  const [editingSpeakerId, setEditingSpeakerId] = useState<string | null>(null);
  const [editingSpeakerDraft, setEditingSpeakerDraft] = useState('');

  const feedScrollRef = useRef<HTMLDivElement | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const aiEndRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);

  const isLive = lifecycle === 'recording' || lifecycle === 'connecting';
  const isPaused = lifecycle === 'paused';

  // Map distinct speakerIds stably to 发言人 1, 发言人 2, ...
  const speakerMetaMap = useMemo(() => {
    const map = new Map<string, { index: number; defaultLabel: string }>();
    for (const c of finalizedCards) {
      const key = (c.speakerId || c.speakerLabel || 'spk_1').trim();
      if (!map.has(key)) {
        const idx = map.size;
        map.set(key, { index: idx, defaultLabel: `发言人 ${idx + 1}` });
      }
    }
    return map;
  }, [finalizedCards]);

  const resolveSpeakerDisplay = (card: LiveStreamCardItem) => {
    const key = (card.speakerId || card.speakerLabel || 'spk_1').trim();
    const meta = speakerMetaMap.get(key) || { index: 0, defaultLabel: '发言人 1' };
    const palette = SPEAKER_PALETTE[meta.index % SPEAKER_PALETTE.length];
    const raw = (card.speakerLabel || '').trim();
    // Present generic engine labels (我方/对方/Me/Participant B/Speaker) as clean LecSync 发言人 1 / 发言人 2
    const isGeneric =
      !raw ||
      /^(我方|对方|me|other|participant\s*[ab]|speaker\s*\d*|spk_[ab])$/i.test(raw);
    const label = isGeneric ? meta.defaultLabel : raw;
    return { label, palette };
  };

  // Auto-scroll smoothly when near bottom
  useEffect(() => {
    if (isNearBottomRef.current) {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [finalizedCards.length, livePartial?.sourceText, livePartial?.translatedText]);

  useEffect(() => {
    if (aiMessages.length > 0) {
      aiEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [aiMessages.length, aiLoading]);

  const handleFeedScroll = () => {
    const el = feedScrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distance < 140;
  };

  const submitAiCustom = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = aiInput.trim();
    if (!q || aiLoading) return;
    setAiInput('');
    setAiDrawerExpanded(true);
    onAskSyncAi({ intent: 'custom', question: q });
  };

  const triggerQuickIntent = (intent: SyncAiIntent) => {
    if (aiLoading) return;
    setAiDrawerExpanded(true);
    onAskSyncAi({ intent });
  };

  // 3-bar emerald live audio meter driven by real RMS audioLevel
  const normalizedLevel = isLive ? Math.min(1, Math.max(0.08, audioLevel * 1.45)) : 0;
  const bar1H = isLive ? Math.round(5 + normalizedLevel * 9) : 4;
  const bar2H = isLive ? Math.round(7 + normalizedLevel * 13) : 4;
  const bar3H = isLive ? Math.round(10 + normalizedLevel * 10) : 4;

  const liveSrcText = (livePartial?.sourceText || '').trim();
  const liveTgtText = (livePartial?.translatedText || '').trim();
  const liveSrcRtl = isTextRtl(liveSrcText, livePartial?.sourceLanguage, langByCode);
  const liveTgtRtl = isTextRtl(liveTgtText, livePartial?.targetLanguage, langByCode);

  return (
    <div
      className={`relative flex min-h-0 flex-1 flex-col overflow-hidden ${
        isDark ? 'bg-[#0B101B]' : 'bg-[#F7F8FA]'
      }`}
    >
      {/* Compact Sticky Top Header (h-14) */}
      <header
        className={`relative z-30 flex h-14 shrink-0 items-center justify-between gap-2 px-3 sm:px-5 border-b backdrop-blur-md ${
          isDark
            ? 'bg-[#0B101B]/90 border-slate-800/80'
            : 'bg-[#F7F8FA]/92 border-slate-200/70'
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onBackToOrb}
            aria-label="返回圆球页"
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-95 cursor-pointer ${
              isDark ? 'text-slate-200 hover:bg-white/10' : 'text-slate-800 hover:bg-slate-200/60'
            }`}
          >
            <ChevronLeft className="h-6 w-6" strokeWidth={2.1} />
          </button>

          {/* Folder Selector Pill: 📁 未分类 ∨ */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setFolderMenuOpen((v) => !v)}
              className={`inline-flex min-h-[40px] max-w-[165px] items-center gap-1.5 rounded-full px-2.5 text-[15px] font-medium transition cursor-pointer ${
                isDark
                  ? 'text-slate-100 hover:bg-white/10'
                  : 'text-slate-800 hover:bg-slate-200/60'
              }`}
            >
              <Folder className="h-[18px] w-[18px] shrink-0 text-slate-400" strokeWidth={1.8} />
              <span className="truncate">{folderName || '未分类'}</span>
              <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
            </button>

            {folderMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setFolderMenuOpen(false)}
                />
                <div
                  className={`absolute left-0 top-12 z-50 w-56 rounded-2xl p-2 shadow-2xl border ${
                    isDark
                      ? 'bg-[#161F2E] border-slate-700/80 text-slate-100'
                      : 'bg-white border-slate-200/80 text-slate-800'
                  }`}
                >
                  <div className="max-h-52 overflow-y-auto space-y-0.5">
                    {folders.map((f) => {
                      const selected = f === (folderName || '未分类');
                      return (
                        <button
                          key={f}
                          type="button"
                          onClick={() => {
                            onChangeFolder(f);
                            setFolderMenuOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13.5px] font-medium transition cursor-pointer ${
                            selected
                              ? isDark
                                ? 'bg-blue-500/20 text-blue-300'
                                : 'bg-blue-50 text-blue-600'
                              : isDark
                                ? 'hover:bg-white/5 text-slate-200'
                                : 'hover:bg-slate-100 text-slate-700'
                          }`}
                        >
                          <span className="truncate">{f}</span>
                          {selected && <Check className="h-4 w-4 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = newFolderDraft.trim();
                      if (!clean) return;
                      onCreateFolder(clean);
                      setNewFolderDraft('');
                      setFolderMenuOpen(false);
                    }}
                    className={`mt-2 flex items-center gap-1.5 border-t pt-2 ${
                      isDark ? 'border-slate-700/80' : 'border-slate-100'
                    }`}
                  >
                    <input
                      type="text"
                      value={newFolderDraft}
                      onChange={(e) => setNewFolderDraft(e.target.value)}
                      placeholder="新建文件夹…"
                      maxLength={30}
                      className={`min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-xs outline-none ${
                        isDark
                          ? 'bg-slate-800 text-slate-100 placeholder:text-slate-500'
                          : 'bg-slate-100 text-slate-800 placeholder:text-slate-400'
                      }`}
                    />
                    <button
                      type="submit"
                      aria-label="创建文件夹"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#3B82F6] text-white cursor-pointer"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                    </button>
                  </form>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right Controls: QR Share (for 多人共享) + Pause / Resume / Finish */}
        <div className="flex shrink-0 items-center gap-2">
          {mode === 'live_call' && onOpenQrShare && (
            <button
              type="button"
              disabled={creatingQrShare}
              onClick={onOpenQrShare}
              aria-label="扫码共享实时字幕"
              title="扫码共享实时字幕"
              className={`flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition cursor-pointer ${
                isDark
                  ? 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                  : 'bg-white text-slate-700 border border-slate-200/80 hover:bg-slate-50'
              }`}
            >
              <QrCode className="h-4 w-4 text-[#3B82F6]" />
              <span className="hidden sm:inline">{creatingQrShare ? '生成中' : '扫码共享'}</span>
            </button>
          )}

          {isLive && (
            <>
              <button
                type="button"
                onClick={onEndAndSave}
                title="结束录音并保存纪要"
                className={`inline-flex h-9 items-center gap-1 rounded-full px-3 text-[13px] font-medium transition active:scale-95 cursor-pointer ${
                  isDark
                    ? 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                    : 'bg-white text-slate-700 border border-slate-200/90 hover:bg-slate-100'
                }`}
              >
                <Square className="h-3 w-3 fill-current" />
                <span>保存</span>
              </button>
              <button
                type="button"
                onClick={onPause}
                className="inline-flex h-9 items-center justify-center rounded-full bg-[#EF4E5A] px-4 text-[14px] font-semibold text-white shadow-[0_4px_14px_rgba(239,78,90,0.32)] transition hover:bg-[#E13E4B] active:scale-95 cursor-pointer"
              >
                暂停
              </button>
            </>
          )}

          {isPaused && (
            <>
              <button
                type="button"
                onClick={onEndAndSave}
                className={`inline-flex h-9 items-center gap-1 rounded-full px-3.5 text-[13px] font-medium transition active:scale-95 cursor-pointer ${
                  isDark
                    ? 'bg-slate-800 text-slate-100 hover:bg-slate-700'
                    : 'bg-slate-200/90 text-slate-800 hover:bg-slate-300/80'
                }`}
              >
                <Square className="h-3 w-3 fill-current" />
                <span>结束保存</span>
              </button>
              <button
                type="button"
                onClick={onResume}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#3B82F6] px-4 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#2563EB] active:scale-95 cursor-pointer"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>继续</span>
              </button>
            </>
          )}

          {!isLive && !isPaused && (
            <button
              type="button"
              onClick={onStartNew}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#3B82F6] px-4 text-[13.5px] font-semibold text-white shadow-sm transition hover:bg-[#2563EB] active:scale-95 cursor-pointer"
            >
              <span>开始同传</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Content Area: Responsive 2-column on desktop (lg:), Single-column + Sticky AI Dock on mobile */}
      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 overflow-hidden lg:gap-5 lg:px-5 lg:py-4">
        {/* Left / Primary Scrollable Bilingual Speaker Feed */}
        <div
          ref={feedScrollRef}
          onScroll={handleFeedScroll}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3.5 pt-3.5 pb-6 lg:px-1 lg:pt-0"
        >
          <div className="space-y-3.5">
            {finalizedCards.map((card) => {
              const { label, palette } = resolveSpeakerDisplay(card);
              const srcRtl = isTextRtl(card.sourceText, card.sourceLanguage, langByCode);
              const tgtRtl = isTextRtl(card.translatedText, card.targetLanguage, langByCode);
              const isEditingThis = editingSpeakerId === card.segment.id;

              return (
                <article
                  key={card.id}
                  className={`group relative overflow-hidden rounded-[20px] px-4 py-3.5 transition ${
                    isDark
                      ? 'bg-[#141B29] border border-slate-800/80 shadow-[0_2px_12px_rgba(0,0,0,0.22)]'
                      : 'bg-white border border-slate-100/90 shadow-[0_2px_14px_rgba(15,23,42,0.035)]'
                  }`}
                >
                  {/* Delicate LecSync Left Speaker Indicator Pill aligned with Header */}
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-3.5 h-6 w-[3.5px] rounded-r-full"
                    style={{ backgroundColor: palette.bar }}
                  />

                  {/* Speaker Label Row + Hover/Tap Micro Actions */}
                  <div className="flex items-center justify-between gap-2">
                    {isEditingThis ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const next = editingSpeakerDraft.trim();
                          if (next) onRenameSpeaker(card.segment.id, next);
                          setEditingSpeakerId(null);
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          value={editingSpeakerDraft}
                          onChange={(e) => setEditingSpeakerDraft(e.target.value)}
                          autoFocus
                          maxLength={24}
                          className={`h-7 w-32 rounded-lg px-2 text-xs outline-none ${
                            isDark
                              ? 'bg-slate-800 text-slate-100 border border-slate-600'
                              : 'bg-slate-100 text-slate-900 border border-slate-200'
                          }`}
                        />
                        <button
                          type="submit"
                          className="rounded-md bg-[#3B82F6] px-2 py-1 text-[11px] font-medium text-white cursor-pointer"
                        >
                          保存
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingSpeakerId(null)}
                          className="rounded-md px-1.5 py-1 text-[11px] text-slate-400 cursor-pointer"
                        >
                          取消
                        </button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSpeakerId(card.segment.id);
                          setEditingSpeakerDraft(label);
                        }}
                        title="点击修改发言人名称"
                        className="text-[14px] font-medium tracking-tight hover:underline cursor-pointer"
                        style={{ color: isDark ? palette.darkText : palette.text }}
                      >
                        {label}
                      </button>
                    )}

                    <div className="flex items-center gap-0.5 opacity-70 transition group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => onReplaySegment(card.segment)}
                        aria-label="朗读译文"
                        title="朗读译文"
                        className={`flex h-8 w-8 items-center justify-center rounded-full transition cursor-pointer ${
                          replayingSegId === card.segment.id
                            ? 'text-[#3B82F6] bg-blue-50 dark:bg-blue-500/15'
                            : isDark
                              ? 'text-slate-400 hover:bg-white/10 hover:text-slate-200'
                              : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                        }`}
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onCopyText(card.id, card.sourceText, card.translatedText)}
                        aria-label="复制双语"
                        title="复制双语"
                        className={`flex h-8 w-8 items-center justify-center rounded-full transition cursor-pointer ${
                          isDark
                            ? 'text-slate-400 hover:bg-white/10 hover:text-slate-200'
                            : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                        }`}
                      >
                        {copiedId === card.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onExpandAttention(card)}
                        aria-label="全屏大字展示"
                        title="全屏大字展示"
                        className={`flex h-8 w-8 items-center justify-center rounded-full transition cursor-pointer ${
                          isDark
                            ? 'text-slate-400 hover:bg-white/10 hover:text-slate-200'
                            : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                        }`}
                      >
                        <Maximize2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Source Transcript (Muted, Proper RTL/LTR) */}
                  {card.sourceText && (
                    <p
                      dir={srcRtl ? 'rtl' : 'ltr'}
                      className={`mt-2 text-[14.5px] leading-[1.6] break-words ${
                        srcRtl ? 'text-right' : 'text-left'
                      } ${isDark ? 'text-slate-400' : 'text-slate-500'}`}
                    >
                      {card.sourceText}
                    </p>
                  )}

                  {/* Hairline Divider */}
                  {card.sourceText && card.translatedText && (
                    <div
                      className={`my-2.5 h-px w-full ${
                        isDark ? 'bg-slate-800/90' : 'bg-slate-100'
                      }`}
                    />
                  )}

                  {/* Bold High-Contrast Translation */}
                  {card.translatedText && (
                    <p
                      dir={tgtRtl ? 'rtl' : 'ltr'}
                      className={`text-[17px] sm:text-[18px] font-semibold leading-[1.55] break-words ${
                        tgtRtl ? 'text-right' : 'text-left'
                      } ${isDark ? 'text-slate-100' : 'text-slate-900'}`}
                    >
                      {card.translatedText}
                    </p>
                  )}
                </article>
              );
            })}

            {/* Live Active Streaming Card (Sky-Blue Ambient Glow + 录音中 00:11 + Real 3-Bar Emerald Meter) */}
            {(isLive || isPaused || Boolean(liveSrcText || liveTgtText)) && (
              <div
                className={`rounded-[22px] p-4 transition-all ${
                  isDark
                    ? 'bg-[#131C2D] border border-sky-500/35 shadow-[0_8px_28px_rgba(59,130,246,0.14)]'
                    : 'bg-white border border-sky-200/80 shadow-[0_8px_28px_rgba(59,130,246,0.09)]'
                }`}
              >
                {liveSrcText || liveTgtText ? (
                  <div className="space-y-2.5">
                    {liveSrcText && (
                      <p
                        dir={liveSrcRtl ? 'rtl' : 'ltr'}
                        className={`text-[16px] sm:text-[17px] font-medium leading-[1.55] break-words ${
                          liveSrcRtl ? 'text-right' : 'text-left'
                        } ${isDark ? 'text-slate-200' : 'text-slate-900'}`}
                      >
                        {liveSrcText}
                      </p>
                    )}
                    {liveTgtText && (
                      <p
                        dir={liveTgtRtl ? 'rtl' : 'ltr'}
                        className={`text-[18px] sm:text-[19px] font-bold leading-[1.5] break-words ${
                          liveTgtRtl ? 'text-right' : 'text-left'
                        } ${isDark ? 'text-white' : 'text-slate-950'}`}
                      >
                        {liveTgtText}
                      </p>
                    )}
                  </div>
                ) : (
                  <p
                    className={`py-1 text-[15px] ${
                      isDark ? 'text-slate-400' : 'text-slate-400'
                    }`}
                  >
                    {lifecycle === 'connecting'
                      ? '正在建立低延迟流式同传连接…'
                      : isPaused
                        ? '录音已暂停，轻点右上角「继续」恢复实时转录'
                        : '正在聆听，开口即可实时流式双语同传…'}
                  </p>
                )}

                <div
                  className={`mt-3.5 flex items-center justify-between border-t pt-3 ${
                    isDark ? 'border-slate-800/90' : 'border-slate-100'
                  }`}
                >
                  <div className="flex items-center gap-2 text-[14px]">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        isPaused
                          ? 'bg-[#EF4E5A]'
                          : lifecycle === 'connecting'
                            ? 'bg-amber-400 animate-pulse'
                            : isDark
                              ? 'bg-slate-200 animate-pulse'
                              : 'bg-slate-900 animate-pulse'
                      }`}
                    />
                    <span
                      className={`font-medium ${
                        isDark ? 'text-slate-200' : 'text-slate-900'
                      }`}
                    >
                      {isPaused ? '已暂停' : lifecycle === 'connecting' ? '连接中' : '录音中'}
                    </span>
                    <span className="font-mono tabular-nums text-slate-400">
                      {formatTimerMMSS(elapsedSec)}
                    </span>
                  </div>

                  {/* 3-Bar Emerald Live Audio Meter driven by real RMS audioLevel */}
                  <div
                    className="flex h-5 items-end gap-[3px]"
                    aria-label="实时音量指示"
                  >
                    <span
                      className="w-[3.5px] rounded-full bg-emerald-500 transition-[height] duration-75"
                      style={{ height: `${bar1H}px` }}
                    />
                    <span
                      className="w-[3.5px] rounded-full bg-emerald-500 transition-[height] duration-75"
                      style={{ height: `${bar2H}px` }}
                    />
                    <span
                      className="w-[3.5px] rounded-full bg-emerald-500 transition-[height] duration-75"
                      style={{ height: `${bar3H}px` }}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Empty State when idle & no segments yet */}
            {!isLive && !isPaused && finalizedCards.length === 0 && (
              <div
                className={`mt-10 flex flex-col items-center justify-center rounded-3xl px-6 py-12 text-center border ${
                  isDark
                    ? 'bg-[#131A27] border-slate-800/80 text-slate-400'
                    : 'bg-white border-slate-100 text-slate-500'
                }`}
              >
                <Sparkles className="h-8 w-8 text-[#3B82F6]/70" />
                <p className={`mt-3 text-[16px] font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                  当前还没有实时转录记录
                </p>
                <p className="mt-1.5 max-w-xs text-[13.5px]">
                  点击右上角「开始同传」或返回圆球页轻点蓝球，即可秒开边听边译与 Sync AI 伴听。
                </p>
              </div>
            )}
          </div>

          <div ref={feedEndRef} className="h-4 shrink-0" />
        </div>

        {/* Desktop Sidecar Sync AI Panel (lg: always visible 38% column, responsive per 10_mobile_touch_apps.md) */}
        <aside
          className={`hidden lg:flex lg:w-[360px] xl:w-[400px] shrink-0 flex-col overflow-hidden rounded-3xl border ${
            isDark
              ? 'bg-[#131A27] border-slate-800/90'
              : 'bg-white border-slate-200/75 shadow-[0_6px_28px_rgba(15,23,42,0.04)]'
          }`}
        >
          <div
            className={`flex items-center justify-between border-b px-4 py-3 ${
              isDark ? 'border-slate-800' : 'border-slate-100'
            }`}
          >
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#3B82F6]" />
              <span className={`text-[14px] font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                Sync AI 实时伴听
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenFullSyncAi}
              className="text-[12px] font-medium text-[#3B82F6] hover:underline cursor-pointer"
            >
              全屏打开
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {aiMessages.length === 0 ? (
              <div className={`py-8 text-center text-[13px] leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                <p className={`font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                  随时提问，不打断录音
                </p>
                <p className="mt-1.5">
                  轻点下方「没听懂」拆解刚才的难点，或点「要干嘛」提取作业与待办事项。
                </p>
              </div>
            ) : (
              aiMessages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words ${
                    m.role === 'user'
                      ? 'ml-8 bg-[#3B82F6] text-white'
                      : isDark
                        ? 'mr-2 bg-slate-800/90 text-slate-100'
                        : 'mr-2 bg-slate-100/90 text-slate-800'
                  }`}
                >
                  {m.content}
                </div>
              ))
            )}
            {aiLoading && (
              <div
                className={`inline-flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-[13px] ${
                  isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                }`}
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#3B82F6]" />
                <span>Sync AI 正在结合实时字幕思考…</span>
              </div>
            )}
            <div ref={aiEndRef} />
          </div>

          <div className={`border-t p-3 space-y-2.5 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => triggerQuickIntent('explain_missed')}
                className={`flex-1 min-h-[38px] rounded-full text-[13px] font-medium transition cursor-pointer disabled:opacity-50 ${
                  isDark
                    ? 'bg-slate-800 text-slate-100 hover:bg-slate-700'
                    : 'bg-slate-100 text-slate-800 hover:bg-slate-200/80'
                }`}
              >
                没听懂
              </button>
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => triggerQuickIntent('action_items')}
                className={`flex-1 min-h-[38px] rounded-full text-[13px] font-medium transition cursor-pointer disabled:opacity-50 ${
                  isDark
                    ? 'bg-slate-800 text-slate-100 hover:bg-slate-700'
                    : 'bg-slate-100 text-slate-800 hover:bg-slate-200/80'
                }`}
              >
                要干嘛
              </button>
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => triggerQuickIntent('summarize')}
                className={`flex-1 min-h-[38px] rounded-full text-[13px] font-medium transition cursor-pointer disabled:opacity-50 ${
                  isDark
                    ? 'bg-slate-800 text-slate-100 hover:bg-slate-700'
                    : 'bg-slate-100 text-slate-800 hover:bg-slate-200/80'
                }`}
              >
                实时要点
              </button>
            </div>
            <form onSubmit={submitAiCustom} className="flex items-center gap-2">
              <div
                className={`flex flex-1 items-center gap-2 rounded-full px-3.5 h-11 ${
                  isDark ? 'bg-slate-800/90' : 'bg-slate-100/95'
                }`}
              >
                <Sparkles className="h-4 w-4 shrink-0 text-slate-400" />
                <input
                  type="text"
                  value={aiInput}
                  onChange={(e) => setAiInput(e.target.value)}
                  placeholder="问 AI..."
                  className={`min-w-0 flex-1 bg-transparent text-[14px] outline-none ${
                    isDark
                      ? 'text-slate-100 placeholder:text-slate-500'
                      : 'text-slate-900 placeholder:text-slate-400'
                  }`}
                />
              </div>
              <button
                type="submit"
                disabled={!aiInput.trim() || aiLoading}
                aria-label="发送问题"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#3B82F6] text-white transition hover:bg-[#2563EB] disabled:opacity-40 cursor-pointer"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </aside>
      </div>

      {/* Optional Silent Quick-Text Translation Input (only when enabled in Settings or degraded text-only) */}
      {showQuickText && (
        <form
          onSubmit={onSubmitQuickText}
          className={`mx-auto flex w-full max-w-6xl items-center gap-2 px-3.5 py-2 border-t ${
            isDark ? 'bg-[#0F1624] border-slate-800' : 'bg-white border-slate-100'
          }`}
        >
          <input
            type="text"
            value={quickText}
            onChange={(e) => onChangeQuickText(e.target.value)}
            placeholder="静音打字实时翻译…"
            className={`min-w-0 flex-1 rounded-full px-4 h-10 text-[14px] outline-none ${
              isDark
                ? 'bg-slate-800 text-slate-100 placeholder:text-slate-500'
                : 'bg-slate-100 text-slate-900 placeholder:text-slate-400'
            }`}
          />
          <button
            type="submit"
            disabled={!quickText.trim() || sendingQuickText}
            className="inline-flex h-10 items-center justify-center rounded-full bg-[#3B82F6] px-4 text-[13px] font-medium text-white disabled:opacity-40 cursor-pointer"
          >
            {sendingQuickText ? '翻译中' : '发送'}
          </button>
        </form>
      )}

      {/* Mobile / Tablet Sticky Bottom AI Companion Dock (exact LecSync Image 3 bottom sheet) */}
      <div
        className={`lg:hidden shrink-0 rounded-t-[26px] border-t backdrop-blur-md transition-all duration-200 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] ${
          isDark
            ? 'bg-[#131A28]/96 border-slate-800 shadow-[0_-8px_30px_rgba(0,0,0,0.45)]'
            : 'bg-white/96 border-slate-200/70 shadow-[0_-8px_28px_rgba(15,23,42,0.06)]'
        }`}
      >
        {/* Drag Handle & Expand Toggle Row */}
        <div className="relative flex items-center justify-center pt-2.5 pb-1.5 px-4">
          <button
            type="button"
            onClick={() => setAiDrawerExpanded((v) => !v)}
            aria-label={aiDrawerExpanded ? '收起 AI 回答' : '展开 AI 回答'}
            className="flex h-5 w-20 items-center justify-center cursor-pointer"
          >
            <span
              className={`h-1 w-9 rounded-full ${
                isDark ? 'bg-slate-600' : 'bg-slate-300'
              }`}
            />
          </button>
          <button
            type="button"
            onClick={() => setAiDrawerExpanded((v) => !v)}
            aria-label={aiDrawerExpanded ? '收起' : '展开'}
            className={`absolute right-3 top-1.5 flex h-8 w-8 items-center justify-center rounded-full transition cursor-pointer ${
              isDark ? 'text-slate-400 hover:bg-white/10' : 'text-slate-400 hover:bg-slate-100'
            }`}
          >
            {aiDrawerExpanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>

        {/* Expandable Live Answer Drawer (never interrupts audio recording!) */}
        {aiDrawerExpanded && (
          <div
            className={`mx-3 mb-2.5 max-h-[42dvh] overflow-y-auto rounded-2xl p-3 space-y-2.5 border ${
              isDark
                ? 'bg-[#0D1320] border-slate-800'
                : 'bg-slate-50/90 border-slate-200/70'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#3B82F6]">
                <Sparkles className="h-3.5 w-3.5" />
                Sync AI 实时解答
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenFullSyncAi}
                  className="text-[12px] font-medium text-[#3B82F6] cursor-pointer"
                >
                  全屏查看
                </button>
                <button
                  type="button"
                  onClick={() => setAiDrawerExpanded(false)}
                  aria-label="收起抽屉"
                  className="text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {aiMessages.length === 0 && !aiLoading ? (
              <p className={`text-[13px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                直接输入问题，或轻点「没听懂 / 要干嘛」，我会结合当前实时双语字幕为你秒答。
              </p>
            ) : (
              aiMessages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words ${
                    m.role === 'user'
                      ? 'ml-10 bg-[#3B82F6] text-white'
                      : isDark
                        ? 'mr-2 bg-[#172033] text-slate-100'
                        : 'mr-2 bg-white text-slate-800 shadow-[0_1px_4px_rgba(15,23,42,0.05)]'
                  }`}
                >
                  {m.content}
                </div>
              ))
            )}
            {aiLoading && (
              <div className="inline-flex items-center gap-2 text-[13px] text-[#3B82F6]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Sync AI 正在理解刚才的内容…</span>
              </div>
            )}
          </div>
        )}

        {/* Exact LecSync Bottom Action Bar: ✨ 问 AI... | 没听懂 | 要干嘛 */}
        <div className="flex items-center gap-2 px-3.5 pt-1">
          <form
            onSubmit={submitAiCustom}
            className={`flex min-w-0 flex-1 items-center gap-2 rounded-full px-3.5 h-11 ${
              isDark ? 'bg-slate-800/95' : 'bg-[#F2F3F5]'
            }`}
          >
            <Sparkles className="h-[18px] w-[18px] shrink-0 text-slate-400" />
            <input
              type="text"
              value={aiInput}
              onChange={(e) => setAiInput(e.target.value)}
              onFocus={() => {
                if (aiMessages.length > 0) setAiDrawerExpanded(true);
              }}
              placeholder="问 AI..."
              className={`min-w-0 flex-1 bg-transparent text-[15px] outline-none ${
                isDark
                  ? 'text-slate-100 placeholder:text-slate-500'
                  : 'text-slate-900 placeholder:text-slate-400'
              }`}
            />
            {aiInput.trim() && (
              <button
                type="submit"
                disabled={aiLoading}
                aria-label="发送"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#3B82F6] text-white cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            )}
          </form>

          <button
            type="button"
            disabled={aiLoading}
            onClick={() => triggerQuickIntent('explain_missed')}
            className={`min-h-[44px] shrink-0 rounded-full px-4 text-[14.5px] font-medium transition active:scale-95 cursor-pointer disabled:opacity-50 ${
              isDark
                ? 'bg-slate-800 text-slate-100 hover:bg-slate-700'
                : 'bg-[#F2F3F5] text-slate-900 hover:bg-slate-200/80'
            }`}
          >
            没听懂
          </button>

          <button
            type="button"
            disabled={aiLoading}
            onClick={() => triggerQuickIntent('action_items')}
            className={`min-h-[44px] shrink-0 rounded-full px-4 text-[14.5px] font-medium transition active:scale-95 cursor-pointer disabled:opacity-50 ${
              isDark
                ? 'bg-slate-800 text-slate-100 hover:bg-slate-700'
                : 'bg-[#F2F3F5] text-slate-900 hover:bg-slate-200/80'
            }`}
          >
            要干嘛
          </button>
        </div>
      </div>
    </div>
  );
};
