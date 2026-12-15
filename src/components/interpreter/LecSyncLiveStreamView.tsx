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

/** ONE Quiet Heritage mineral speaker palette (ochre / moss jade / cinnabar / slate) */
const ONE_SPEAKER_PALETTE = [
  { dot: '#A97845', text: '#8C6239', darkText: '#D2A673' }, // 发言人 1 — 矿石古铜
  { dot: '#62855A', text: '#4E6E47', darkText: '#8CB580' }, // 发言人 2 — 苔青玉色
  { dot: '#D9553B', text: '#C0442D', darkText: '#EC8269' }, // 发言人 3 — 朱砂印色
  { dot: '#6E7480', text: '#575D68', darkText: '#AAB1BC' }, // 发言人 4 — 墨石银灰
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
  showQuickText: boolean;
  quickText: string;
  onChangeQuickText: (v: string) => void;
  onSubmitQuickText: (e: React.FormEvent) => void;
  sendingQuickText: boolean;
  onOpenQrShare?: () => void;
  creatingQrShare?: boolean;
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
  const sealColor = isDark ? '#E0684A' : '#D9553B';
  const jadeColor = isDark ? '#7FA372' : '#62855A';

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
    const palette = ONE_SPEAKER_PALETTE[meta.index % ONE_SPEAKER_PALETTE.length];
    const raw = (card.speakerLabel || '').trim();
    const isGeneric =
      !raw ||
      /^(我方|对方|me|other|participant\s*[ab]|speaker\s*\d*|spk_[ab])$/i.test(raw);
    return { label: isGeneric ? meta.defaultLabel : raw, palette };
  };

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
    isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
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

  // Organic 5-bar moss-jade harmonic audio meter driven by real RMS audioLevel
  const lvl = isLive ? Math.min(1, Math.max(0.08, audioLevel * 1.45)) : 0;
  const waveHeights = isLive
    ? [
        Math.round(4 + lvl * 8),
        Math.round(6 + lvl * 13),
        Math.round(8 + lvl * 15),
        Math.round(6 + lvl * 11),
        Math.round(4 + lvl * 7),
      ]
    : [4, 4, 4, 4, 4];

  const liveSrcText = (livePartial?.sourceText || '').trim();
  const liveTgtText = (livePartial?.translatedText || '').trim();
  const liveSrcRtl = isTextRtl(liveSrcText, livePartial?.sourceLanguage, langByCode);
  const liveTgtRtl = isTextRtl(liveTgtText, livePartial?.targetLanguage, langByCode);

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ backgroundColor: isDark ? '#0C0B0F' : '#FAF8F4' }}
    >
      {/* Compact Sticky ONE Header */}
      <header
        className={`relative z-30 flex h-14 shrink-0 items-center justify-between gap-2 px-3 sm:px-5 border-b backdrop-blur-xl ${
          isDark
            ? 'bg-[#0C0B0F]/88 border-white/10'
            : 'bg-[#FAF8F4]/90 border-[#EAE3D7]'
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onBackToOrb}
            aria-label="返回星环台"
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-95 cursor-pointer ${
              isDark ? 'text-[#F5F3EE] hover:bg-white/10' : 'text-[#1C1A17] hover:bg-[#1C1A17]/5'
            }`}
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={2.1} />
          </button>

          {/* Archive Folder Picker */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setFolderMenuOpen((v) => !v)}
              className={`inline-flex min-h-[38px] max-w-[168px] items-center gap-1.5 rounded-full px-3 text-[14.5px] font-medium transition cursor-pointer ${
                isDark
                  ? 'text-[#F5F3EE] hover:bg-white/10'
                  : 'text-[#1C1A17] hover:bg-[#1C1A17]/5'
              }`}
            >
              <Folder className="h-4 w-4 shrink-0 text-[#9E9484]" strokeWidth={1.8} />
              <span className="truncate">{folderName || '未分类'}</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#9E9484]" />
            </button>

            {folderMenuOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setFolderMenuOpen(false)} />
                <div
                  className={`absolute left-0 top-12 z-50 w-56 rounded-2xl p-2 shadow-2xl border backdrop-blur-xl ${
                    isDark
                      ? 'bg-[#17161E]/96 border-white/14 text-[#F5F3EE]'
                      : 'bg-white/96 border-[#E6DFD3] text-[#1C1A17]'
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
                                ? 'bg-[#E0684A]/18 text-[#F29078]'
                                : 'bg-[#FDF1EE] text-[#D9553B]'
                              : isDark
                                ? 'hover:bg-white/6 text-[#F5F3EE]/85'
                                : 'hover:bg-[#F4EFE6] text-[#1C1A17]'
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
                      isDark ? 'border-white/10' : 'border-[#EFE9DF]'
                    }`}
                  >
                    <input
                      type="text"
                      value={newFolderDraft}
                      onChange={(e) => setNewFolderDraft(e.target.value)}
                      placeholder="新建归档文件夹…"
                      maxLength={30}
                      className={`min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-xs outline-none ${
                        isDark
                          ? 'bg-white/8 text-[#F5F3EE] placeholder:text-white/35'
                          : 'bg-[#F3EFE8] text-[#1C1A17] placeholder:text-[#9E9484]'
                      }`}
                    />
                    <button
                      type="submit"
                      aria-label="创建文件夹"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white cursor-pointer"
                      style={{ backgroundColor: sealColor }}
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                    </button>
                  </form>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex shrink-0 items-center gap-2">
          {mode === 'live_call' && onOpenQrShare && (
            <button
              type="button"
              disabled={creatingQrShare}
              onClick={onOpenQrShare}
              aria-label="扫码共享实时字幕"
              className={`flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition cursor-pointer border ${
                isDark
                  ? 'bg-white/[0.06] border-white/12 text-[#F5F3EE] hover:bg-white/10'
                  : 'bg-white border-[#E4DCD0] text-[#1C1A17] hover:bg-[#F4EFE6]'
              }`}
            >
              <QrCode className="h-4 w-4" style={{ color: sealColor }} />
              <span className="hidden sm:inline">{creatingQrShare ? '生成中' : '扫码共享'}</span>
            </button>
          )}

          {isLive && (
            <>
              <button
                type="button"
                onClick={onEndAndSave}
                title="结束录音并归档纪要"
                className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition active:scale-95 cursor-pointer border ${
                  isDark
                    ? 'bg-white/[0.06] border-white/14 text-[#F5F3EE] hover:bg-white/10'
                    : 'bg-white border-[#E4DCD0] text-[#1C1A17] hover:bg-[#F3EFE8]'
                }`}
              >
                <Square className="h-3 w-3 fill-current" />
                <span>归档</span>
              </button>
              <button
                type="button"
                onClick={onPause}
                className="inline-flex h-9 items-center justify-center rounded-full px-4 text-[13.5px] font-semibold text-white shadow-sm transition active:scale-95 cursor-pointer"
                style={{ backgroundColor: sealColor }}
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
                className={`inline-flex h-9 items-center gap-1 rounded-full px-3.5 text-[13px] font-medium transition active:scale-95 cursor-pointer border ${
                  isDark
                    ? 'bg-white/[0.06] border-white/14 text-[#F5F3EE]'
                    : 'bg-white border-[#E4DCD0] text-[#1C1A17]'
                }`}
              >
                <Square className="h-3 w-3 fill-current" />
                <span>结束归档</span>
              </button>
              <button
                type="button"
                onClick={onResume}
                className="inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13.5px] font-semibold text-white shadow-sm transition active:scale-95 cursor-pointer"
                style={{ backgroundColor: jadeColor }}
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
              className="inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13.5px] font-semibold text-white shadow-sm transition active:scale-95 cursor-pointer"
              style={{ backgroundColor: sealColor }}
            >
              <span>开始连译</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Content: Responsive 2-column desktop + single-column mobile */}
      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 overflow-hidden lg:gap-5 lg:px-5 lg:py-4">
        {/* Left: Editorial Bilingual Feed */}
        <div
          ref={feedScrollRef}
          onScroll={handleFeedScroll}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3.5 pt-3.5 pb-6 lg:px-1 lg:pt-0"
        >
          <div className="space-y-3">
            {finalizedCards.map((card) => {
              const { label, palette } = resolveSpeakerDisplay(card);
              const srcRtl = isTextRtl(card.sourceText, card.sourceLanguage, langByCode);
              const tgtRtl = isTextRtl(card.translatedText, card.targetLanguage, langByCode);
              const isEditingThis = editingSpeakerId === card.segment.id;

              return (
                <article
                  key={card.id}
                  className={`group relative rounded-[20px] px-4 py-3.5 transition border ${
                    isDark
                      ? 'bg-[#15141B] border-white/[0.08] shadow-[0_2px_12px_rgba(0,0,0,0.24)]'
                      : 'bg-white/92 border-[#EAE3D7] shadow-[0_2px_14px_rgba(43,38,32,0.035)]'
                  }`}
                >
                  {/* Minimal ONE Speaker Header (Mineral Dot — No Copied Left Stripe) */}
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
                              ? 'bg-white/10 text-[#F5F3EE] border border-white/20'
                              : 'bg-[#F3EFE8] text-[#1C1A17] border border-[#DFD7C9]'
                          }`}
                        />
                        <button
                          type="submit"
                          className="rounded-md px-2 py-1 text-[11px] font-medium text-white cursor-pointer"
                          style={{ backgroundColor: sealColor }}
                        >
                          保存
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingSpeakerId(null)}
                          className="rounded-md px-1.5 py-1 text-[11px] text-[#9E9484] cursor-pointer"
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
                        title="点击修改发言人称呼"
                        className="inline-flex items-center gap-2 text-[13px] font-medium tracking-wide hover:underline cursor-pointer"
                        style={{ color: isDark ? palette.darkText : palette.text }}
                      >
                        <span
                          aria-hidden="true"
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: palette.dot }}
                        />
                        <span>{label}</span>
                      </button>
                    )}

                    <div className="flex items-center gap-0.5 opacity-65 transition group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => onReplaySegment(card.segment)}
                        aria-label="朗读译文"
                        title="用锁定声线重听"
                        className={`flex h-8 w-8 items-center justify-center rounded-full transition cursor-pointer ${
                          replayingSegId === card.segment.id
                            ? 'text-[#D9553B] bg-[#FDF1EE] dark:bg-[#E0684A]/18'
                            : isDark
                              ? 'text-[#F5F3EE]/50 hover:bg-white/10 hover:text-[#F5F3EE]'
                              : 'text-[#8A8172] hover:bg-[#F3EFE8] hover:text-[#1C1A17]'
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
                            ? 'text-[#F5F3EE]/50 hover:bg-white/10 hover:text-[#F5F3EE]'
                            : 'text-[#8A8172] hover:bg-[#F3EFE8] hover:text-[#1C1A17]'
                        }`}
                      >
                        {copiedId === card.id ? (
                          <Check className="h-3.5 w-3.5" style={{ color: jadeColor }} />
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
                            ? 'text-[#F5F3EE]/50 hover:bg-white/10 hover:text-[#F5F3EE]'
                            : 'text-[#8A8172] hover:bg-[#F3EFE8] hover:text-[#1C1A17]'
                        }`}
                      >
                        <Maximize2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Source Transcript */}
                  {card.sourceText && (
                    <p
                      dir={srcRtl ? 'rtl' : 'ltr'}
                      className={`mt-2 text-[14px] leading-[1.65] break-words ${
                        srcRtl ? 'text-right' : 'text-left'
                      } ${isDark ? 'text-[#F5F3EE]/58' : 'text-[#6E6552]'}`}
                    >
                      {card.sourceText}
                    </p>
                  )}

                  {card.sourceText && card.translatedText && (
                    <div
                      className={`my-2.5 h-px w-full ${
                        isDark ? 'bg-white/[0.07]' : 'bg-[#F1ECE2]'
                      }`}
                    />
                  )}

                  {/* Bold High-Contrast Translation */}
                  {card.translatedText && (
                    <p
                      dir={tgtRtl ? 'rtl' : 'ltr'}
                      className={`text-[17.5px] sm:text-[18.5px] font-semibold leading-[1.58] break-words ${
                        tgtRtl ? 'text-right' : 'text-left'
                      } ${isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'}`}
                    >
                      {card.translatedText}
                    </p>
                  )}
                </article>
              );
            })}

            {/* Live Active Flowing Card (Warm Cinnabar-Jade Rim + 5-bar Organic Moss-Jade Meter) */}
            {(isLive || isPaused || Boolean(liveSrcText || liveTgtText)) && (
              <div
                className={`rounded-[22px] p-4 transition-all border ${
                  isDark
                    ? 'bg-[#17161F] border-[#E0684A]/32 shadow-[0_10px_28px_rgba(0,0,0,0.34)]'
                    : 'bg-white border-[#DFC7BC] shadow-[0_8px_28px_rgba(217,85,59,0.08)]'
                }`}
              >
                {liveSrcText || liveTgtText ? (
                  <div className="space-y-2.5">
                    {liveSrcText && (
                      <p
                        dir={liveSrcRtl ? 'rtl' : 'ltr'}
                        className={`text-[15.5px] sm:text-[16.5px] font-medium leading-[1.58] break-words ${
                          liveSrcRtl ? 'text-right' : 'text-left'
                        } ${isDark ? 'text-[#F5F3EE]/82' : 'text-[#4B4439]'}`}
                      >
                        {liveSrcText}
                      </p>
                    )}
                    {liveTgtText && (
                      <p
                        dir={liveTgtRtl ? 'rtl' : 'ltr'}
                        className={`text-[18.5px] sm:text-[19.5px] font-bold leading-[1.52] break-words ${
                          liveTgtRtl ? 'text-right' : 'text-left'
                        } ${isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'}`}
                      >
                        {liveTgtText}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className={`py-1 text-[14.5px] ${isDark ? 'text-[#F5F3EE]/48' : 'text-[#8A8172]'}`}>
                    {lifecycle === 'connecting'
                      ? '正在连通恒定声线自然同传通道…'
                      : isPaused
                        ? '已暂停，轻点「继续」从容衔接连译'
                        : '请自然开口讲话，译文与恒定声线将如流水般顺畅跟进…'}
                  </p>
                )}

                <div
                  className={`mt-3.5 flex items-center justify-between border-t pt-3 ${
                    isDark ? 'border-white/[0.08]' : 'border-[#F1ECE2]'
                  }`}
                >
                  <div className="flex items-center gap-2 text-[13.5px]">
                    <span
                      className={`h-2 w-2 rounded-full ${isPaused ? '' : 'animate-pulse'}`}
                      style={{
                        backgroundColor: isPaused ? sealColor : lifecycle === 'connecting' ? '#D9A45B' : jadeColor,
                      }}
                    />
                    <span className={`font-medium ${isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'}`}>
                      {isPaused ? '已暂停' : lifecycle === 'connecting' ? '连接中' : '自然连译'}
                    </span>
                    <span className="font-mono tabular-nums text-[#8A8172]">
                      {formatTimerMMSS(elapsedSec)}
                    </span>
                  </div>

                  {/* 5-bar Organic Moss-Jade Harmonic Waveform driven by real RMS */}
                  <div className="flex h-5 items-end gap-[3px]" aria-label="实时收音声波">
                    {waveHeights.map((h, i) => (
                      <span
                        key={i}
                        className="w-[3px] rounded-full transition-[height] duration-75"
                        style={{ height: `${h}px`, backgroundColor: jadeColor }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}

            {!isLive && !isPaused && finalizedCards.length === 0 && (
              <div
                className={`mt-10 flex flex-col items-center justify-center rounded-3xl px-6 py-12 text-center border ${
                  isDark
                    ? 'bg-[#15141B] border-white/[0.08] text-[#F5F3EE]/55'
                    : 'bg-white/90 border-[#EAE3D7] text-[#6E6552]'
                }`}
              >
                <Sparkles className="h-7 w-7" style={{ color: sealColor }} />
                <p className={`mt-3 text-[16px] font-semibold ${isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'}`}>
                  当前尚无实时双语实录
                </p>
                <p className="mt-1.5 max-w-xs text-[13.5px]">
                  轻点右上角「开始连译」或返回星环启动台，即可自然顺畅连续同传。
                </p>
              </div>
            )}
          </div>

          <div ref={feedEndRef} className="h-4 shrink-0" />
        </div>

        {/* Desktop Sidecar 「问思伴听」 Panel */}
        <aside
          className={`hidden lg:flex lg:w-[360px] xl:w-[400px] shrink-0 flex-col overflow-hidden rounded-3xl border ${
            isDark
              ? 'bg-[#15141B] border-white/[0.09]'
              : 'bg-white/92 border-[#EAE3D7] shadow-[0_8px_28px_rgba(43,38,32,0.04)]'
          }`}
        >
          <div
            className={`flex items-center justify-between border-b px-4 py-3 ${
              isDark ? 'border-white/[0.08]' : 'border-[#F1ECE2]'
            }`}
          >
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4" style={{ color: sealColor }} />
              <span className={`text-[14px] font-semibold ${isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'}`}>
                问思伴听
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenFullSyncAi}
              className="text-[12px] font-medium hover:underline cursor-pointer"
              style={{ color: sealColor }}
            >
              全屏问思
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {aiMessages.length === 0 ? (
              <div className={`py-8 text-center text-[13px] leading-relaxed ${isDark ? 'text-[#F5F3EE]/52' : 'text-[#6E6552]'}`}>
                <p className={`font-medium ${isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'}`}>
                  随听随问，不打断语音连译
                </p>
                <p className="mt-1.5">
                  点下方「没听懂」拆解刚讲的难点，或点「要干嘛」即刻梳理任务与待办。
                </p>
              </div>
            ) : (
              aiMessages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words ${
                    m.role === 'user'
                      ? 'ml-8 text-white'
                      : isDark
                        ? 'mr-2 bg-white/[0.06] text-[#F5F3EE]'
                        : 'mr-2 bg-[#F5F1E8] text-[#1C1A17]'
                  }`}
                  style={m.role === 'user' ? { backgroundColor: sealColor } : undefined}
                >
                  {m.content}
                </div>
              ))
            )}
            {aiLoading && (
              <div
                className={`inline-flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-[13px] ${
                  isDark ? 'bg-white/[0.06] text-[#F5F3EE]/75' : 'bg-[#F5F1E8] text-[#6E6552]'
                }`}
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: sealColor }} />
                <span>问思 AI 正在结合实录作答…</span>
              </div>
            )}
            <div ref={aiEndRef} />
          </div>

          <div className={`border-t p-3 space-y-2.5 ${isDark ? 'border-white/[0.08]' : 'border-[#F1ECE2]'}`}>
            <div className="flex items-center gap-2">
              {(
                [
                  ['explain_missed', '没听懂'],
                  ['action_items', '要干嘛'],
                  ['summarize', '理要点'],
                ] as Array<[SyncAiIntent, string]>
              ).map(([intent, txt]) => (
                <button
                  key={intent}
                  type="button"
                  disabled={aiLoading}
                  onClick={() => triggerQuickIntent(intent)}
                  className={`flex-1 min-h-[38px] rounded-full text-[13px] font-medium transition cursor-pointer disabled:opacity-50 ${
                    isDark
                      ? 'bg-white/[0.07] text-[#F5F3EE] hover:bg-white/[0.12]'
                      : 'bg-[#F3EFE8] text-[#1C1A17] hover:bg-[#EAE3D7]'
                  }`}
                >
                  {txt}
                </button>
              ))}
            </div>
            <form onSubmit={submitAiCustom} className="flex items-center gap-2">
              <div
                className={`flex flex-1 items-center gap-2 rounded-full px-3.5 h-11 ${
                  isDark ? 'bg-white/[0.06]' : 'bg-[#F3EFE8]'
                }`}
              >
                <Sparkles className="h-4 w-4 shrink-0 text-[#9E9484]" />
                <input
                  type="text"
                  value={aiInput}
                  onChange={(e) => setAiInput(e.target.value)}
                  placeholder="问思 AI..."
                  className={`min-w-0 flex-1 bg-transparent text-[14px] outline-none ${
                    isDark
                      ? 'text-[#F5F3EE] placeholder:text-white/35'
                      : 'text-[#1C1A17] placeholder:text-[#9E9484]'
                  }`}
                />
              </div>
              <button
                type="submit"
                disabled={!aiInput.trim() || aiLoading}
                aria-label="发送问题"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white disabled:opacity-40 cursor-pointer"
                style={{ backgroundColor: sealColor }}
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </aside>
      </div>

      {/* Optional Silent Quick-Text Input */}
      {showQuickText && (
        <form
          onSubmit={onSubmitQuickText}
          className={`mx-auto flex w-full max-w-6xl items-center gap-2 px-3.5 py-2 border-t ${
            isDark ? 'bg-[#121118] border-white/10' : 'bg-white border-[#EAE3D7]'
          }`}
        >
          <input
            type="text"
            value={quickText}
            onChange={(e) => onChangeQuickText(e.target.value)}
            placeholder="静音打字即时翻译…"
            className={`min-w-0 flex-1 rounded-full px-4 h-10 text-[14px] outline-none ${
              isDark
                ? 'bg-white/[0.07] text-[#F5F3EE] placeholder:text-white/35'
                : 'bg-[#F3EFE8] text-[#1C1A17] placeholder:text-[#9E9484]'
            }`}
          />
          <button
            type="submit"
            disabled={!quickText.trim() || sendingQuickText}
            className="inline-flex h-10 items-center justify-center rounded-full px-4 text-[13px] font-medium text-white disabled:opacity-40 cursor-pointer"
            style={{ backgroundColor: sealColor }}
          >
            {sendingQuickText ? '翻译中' : '发送'}
          </button>
        </form>
      )}

      {/* Mobile Floating ONE「问思伴听」Dock */}
      <div
        className={`lg:hidden shrink-0 rounded-t-[26px] border-t backdrop-blur-xl transition-all duration-200 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] ${
          isDark
            ? 'bg-[#14131A]/96 border-white/12 shadow-[0_-10px_30px_rgba(0,0,0,0.48)]'
            : 'bg-white/95 border-[#E8E1D5] shadow-[0_-8px_28px_rgba(43,38,32,0.06)]'
        }`}
      >
        <div className="relative flex items-center justify-center pt-2.5 pb-1.5 px-4">
          <button
            type="button"
            onClick={() => setAiDrawerExpanded((v) => !v)}
            aria-label={aiDrawerExpanded ? '收起问思解答' : '展开问思解答'}
            className="flex h-5 w-20 items-center justify-center cursor-pointer"
          >
            <span className={`h-1 w-9 rounded-full ${isDark ? 'bg-white/20' : 'bg-[#D8CFC1]'}`} />
          </button>
          <button
            type="button"
            onClick={() => setAiDrawerExpanded((v) => !v)}
            aria-label={aiDrawerExpanded ? '收起' : '展开'}
            className={`absolute right-3 top-1.5 flex h-8 w-8 items-center justify-center rounded-full transition cursor-pointer ${
              isDark ? 'text-white/45 hover:bg-white/10' : 'text-[#8A8172] hover:bg-[#F3EFE8]'
            }`}
          >
            {aiDrawerExpanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>

        {aiDrawerExpanded && (
          <div
            className={`mx-3 mb-2.5 max-h-[42dvh] overflow-y-auto rounded-2xl p-3 space-y-2.5 border ${
              isDark ? 'bg-[#0E0D13] border-white/10' : 'bg-[#FAF8F4] border-[#EAE3D7]'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: sealColor }}>
                <Sparkles className="h-3.5 w-3.5" />
                问思实时解答
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenFullSyncAi}
                  className="text-[12px] font-medium cursor-pointer"
                  style={{ color: sealColor }}
                >
                  全屏查看
                </button>
                <button
                  type="button"
                  onClick={() => setAiDrawerExpanded(false)}
                  aria-label="收起抽屉"
                  className="text-[#9E9484] hover:text-[#1C1A17] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {aiMessages.length === 0 && !aiLoading ? (
              <p className={`text-[13px] ${isDark ? 'text-[#F5F3EE]/52' : 'text-[#6E6552]'}`}>
                随时输入问题，或轻点「没听懂 / 要干嘛」，结合实录即刻为你拆解。
              </p>
            ) : (
              aiMessages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words ${
                    m.role === 'user'
                      ? 'ml-10 text-white'
                      : isDark
                        ? 'mr-2 bg-[#1A1922] text-[#F5F3EE]'
                        : 'mr-2 bg-white text-[#1C1A17] border border-[#EFE9DF]'
                  }`}
                  style={m.role === 'user' ? { backgroundColor: sealColor } : undefined}
                >
                  {m.content}
                </div>
              ))
            )}
            {aiLoading && (
              <div className="inline-flex items-center gap-2 text-[13px]" style={{ color: sealColor }}>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>问思 AI 正在理解刚才的话…</span>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center gap-2 px-3.5 pt-1">
          <form
            onSubmit={submitAiCustom}
            className={`flex min-w-0 flex-1 items-center gap-2 rounded-full px-3.5 h-11 ${
              isDark ? 'bg-white/[0.07]' : 'bg-[#F3EFE8]'
            }`}
          >
            <Sparkles className="h-[17px] w-[17px] shrink-0" style={{ color: sealColor }} />
            <input
              type="text"
              value={aiInput}
              onChange={(e) => setAiInput(e.target.value)}
              onFocus={() => {
                if (aiMessages.length > 0) setAiDrawerExpanded(true);
              }}
              placeholder="问 AI..."
              className={`min-w-0 flex-1 bg-transparent text-[14.5px] outline-none ${
                isDark
                  ? 'text-[#F5F3EE] placeholder:text-white/38'
                  : 'text-[#1C1A17] placeholder:text-[#9E9484]'
              }`}
            />
            {aiInput.trim() && (
              <button
                type="submit"
                disabled={aiLoading}
                aria-label="发送"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white cursor-pointer"
                style={{ backgroundColor: sealColor }}
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            )}
          </form>

          <button
            type="button"
            disabled={aiLoading}
            onClick={() => triggerQuickIntent('explain_missed')}
            className={`min-h-[44px] shrink-0 rounded-full px-4 text-[14px] font-medium transition active:scale-95 cursor-pointer disabled:opacity-50 ${
              isDark
                ? 'bg-white/[0.08] text-[#F5F3EE] hover:bg-white/[0.14]'
                : 'bg-[#F3EFE8] text-[#1C1A17] hover:bg-[#EAE3D7]'
            }`}
          >
            没听懂
          </button>

          <button
            type="button"
            disabled={aiLoading}
            onClick={() => triggerQuickIntent('action_items')}
            className={`min-h-[44px] shrink-0 rounded-full px-4 text-[14px] font-medium transition active:scale-95 cursor-pointer disabled:opacity-50 ${
              isDark
                ? 'bg-white/[0.08] text-[#F5F3EE] hover:bg-white/[0.14]'
                : 'bg-[#F3EFE8] text-[#1C1A17] hover:bg-[#EAE3D7]'
            }`}
          >
            要干嘛
          </button>
        </div>
      </div>
    </div>
  );
};
