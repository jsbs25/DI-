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
  Pause,
  Play,
  QrCode,
  Send,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import type {
  InterpreterLanguageSpec,
  InterpreterMode,
  InterpreterSegment,
  SubtitleLifecycleState,
  SyncAiIntent,
  SyncAiMessage,
} from '../../services/interpreter/types';
import type { AcousticTelemetry } from '../../services/audio/adaptiveSpeechFrontEnd';
import { formatTimerMMSS } from './LecSyncOrbStage';

const RTL_SCRIPT_RE = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

export function isTextRtl(
  text: string,
  langCode?: string,
  langByCode?: Map<string, InterpreterLanguageSpec>,
): boolean {
  if (langCode && langByCode?.get(langCode)?.rtl) return true;
  if (text && RTL_SCRIPT_RE.test(text)) return true;
  return false;
}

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
    subtitleState?: SubtitleLifecycleState;
    stableSourcePrefix?: string;
    stableTranslatedPrefix?: string;
    detectedDialect?: string;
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
  acousticTelemetry?: AcousticTelemetry | null;
}

/**
 * ONE Swiss Editorial Transcript Ledger (瑞士编辑实录流)
 * Zero bubbles, zero card-stacking, zero left colored stripes, zero sparkles.
 * Pure 1px hairlines, crisp editorial bilingual typography, live calibrated signal strip.
 */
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
  acousticTelemetry,
}) => {
  const isDark = theme === 'dark';
  const isRecording = lifecycle === 'recording';
  const isPaused = lifecycle === 'paused';
  const isConnecting = lifecycle === 'connecting';

  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [newFolderDraft, setNewFolderDraft] = useState('');
  const [editingSpeakerSegId, setEditingSpeakerSegId] = useState<string | null>(null);
  const [speakerDraft, setSpeakerDraft] = useState('');
  const [aiInput, setAiInput] = useState('');
  const [aiExpanded, setAiExpanded] = useState(false);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const aiEndRef = useRef<HTMLDivElement | null>(null);

  const borderCls = isDark ? 'border-[#222226]' : 'border-[#E4E4E0]';
  const surfaceCls = isDark ? 'bg-[#131316]' : 'bg-[#F7F7F5]';
  const bgCls = isDark ? 'bg-[#0B0B0C]' : 'bg-[#FFFFFF]';
  const inkCls = isDark ? 'text-[#F4F4F0]' : 'text-[#111111]';
  const mutedCls = isDark ? 'text-[#8A8A8E]' : 'text-[#6B6B68]';

  // Stable numeric speaker indexing (01, 02, 03...)
  const speakerIndexMap = useMemo(() => {
    const map = new Map<string, string>();
    let nextIdx = 1;
    for (const c of finalizedCards) {
      const key = c.speakerId || c.speakerLabel || 'default';
      if (!map.has(key)) {
        map.set(key, String(nextIdx).padStart(2, '0'));
        nextIdx += 1;
      }
    }
    return map;
  }, [finalizedCards]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [finalizedCards.length, livePartial?.sourceText, livePartial?.translatedText]);

  useEffect(() => {
    if (aiExpanded || aiMessages.length > 0) {
      aiEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [aiMessages.length, aiLoading, aiExpanded]);

  const submitAi = (e: React.FormEvent) => {
    e.preventDefault();
    const q = aiInput.trim();
    if (!q || aiLoading) return;
    setAiInput('');
    setAiExpanded(true);
    onAskSyncAi({ intent: 'custom', question: q });
  };

  const triggerIntent = (intent: SyncAiIntent) => {
    if (aiLoading) return;
    setAiExpanded(true);
    onAskSyncAi({ intent });
  };

  const levelRatio = Math.max(
    0.04,
    Math.min(1, acousticTelemetry ? (acousticTelemetry.dbFs + 60) / 60 : audioLevel),
  );
  const modeLabel = mode === 'meeting' ? '会议' : mode === 'live_call' ? '共享' : '课堂';

  return (
    <div className={`flex min-h-0 flex-1 flex-col overflow-hidden ${bgCls} ${inkCls}`}>
      {/* Top Single-Row Hairline Header */}
      <header className={`relative z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b px-4 sm:px-6 ${borderCls} ${bgCls}`}>
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onBackToOrb}
            aria-label="返回声学控制台"
            className={`flex h-10 w-10 -ml-2 items-center justify-center transition-colors cursor-pointer ${mutedCls}`}
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={1.75} />
          </button>

          {/* Plain Typographic Folder Selector (Zero Pills) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setFolderMenuOpen((v) => !v)}
              className={`inline-flex h-9 items-center gap-1.5 text-[14px] font-medium whitespace-nowrap cursor-pointer ${inkCls}`}
            >
              <Folder className={`h-4 w-4 ${mutedCls}`} strokeWidth={1.75} />
              <span className="max-w-[140px] truncate">{folderName || '未分类'}</span>
              <ChevronDown className={`h-3.5 w-3.5 ${mutedCls}`} />
            </button>

            {folderMenuOpen && (
              <div
                className={`absolute left-0 top-full mt-2 w-60 border p-2 z-40 ${borderCls} ${bgCls}`}
              >
                <div className="max-h-48 overflow-y-auto divide-y divide-transparent">
                  {folders.map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => {
                        onChangeFolder(f);
                        setFolderMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between px-2.5 py-2 text-left text-[13px] cursor-pointer ${
                        f === folderName ? 'font-semibold text-[#FF4F00]' : inkCls
                      }`}
                    >
                      <span className="truncate">{f}</span>
                      {f === folderName && <Check className="h-3.5 w-3.5" />}
                    </button>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = newFolderDraft.trim();
                    if (!clean) return;
                    onCreateFolder(clean);
                    onChangeFolder(clean);
                    setNewFolderDraft('');
                    setFolderMenuOpen(false);
                  }}
                  className={`mt-2 flex items-center gap-1.5 border-t pt-2 ${borderCls}`}
                >
                  <input
                    type="text"
                    value={newFolderDraft}
                    onChange={(e) => setNewFolderDraft(e.target.value)}
                    placeholder="新建手记夹…"
                    maxLength={28}
                    className={`min-w-0 flex-1 border px-2 py-1.5 text-[12px] outline-none ${borderCls} ${surfaceCls}`}
                  />
                  <button
                    type="submit"
                    aria-label="创建"
                    className="flex h-8 w-8 shrink-0 items-center justify-center bg-[#111111] text-white dark:bg-[#F4F4F0] dark:text-[#0B0B0C] cursor-pointer"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                  </button>
                </form>
              </div>
            )}
          </div>

          <span className={`hidden sm:inline text-[12px] ${mutedCls}`} aria-hidden="true">·</span>
          <span className={`hidden sm:inline font-mono text-[11.5px] tabular-nums ${mutedCls}`}>
            {modeLabel} · {formatTimerMMSS(elapsedSec)}
          </span>
        </div>

        {/* Right Transport Actions */}
        <div className="flex shrink-0 items-center gap-2">
          {onOpenQrShare && (
            <button
              type="button"
              disabled={creatingQrShare}
              onClick={onOpenQrShare}
              aria-label="跨设备扫码共享"
              className={`flex h-9 w-9 items-center justify-center border transition-colors cursor-pointer ${borderCls} ${mutedCls}`}
            >
              <QrCode className="h-4 w-4" strokeWidth={1.75} />
            </button>
          )}

          {isRecording ? (
            <button
              type="button"
              onClick={onPause}
              className="inline-flex h-9 items-center gap-1.5 bg-[#FF4F00] px-3.5 text-[12.5px] font-semibold text-white whitespace-nowrap cursor-pointer"
            >
              <Pause className="h-3.5 w-3.5 fill-current" />
              <span>暂停</span>
            </button>
          ) : isPaused ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onResume}
                className="inline-flex h-9 items-center gap-1.5 bg-[#FF4F00] px-3 text-[12.5px] font-semibold text-white whitespace-nowrap cursor-pointer"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>继续</span>
              </button>
              <button
                type="button"
                onClick={onEndAndSave}
                className={`inline-flex h-9 items-center gap-1.5 border px-3 text-[12.5px] font-medium whitespace-nowrap cursor-pointer ${borderCls} ${inkCls}`}
              >
                <Square className="h-3 w-3 fill-current" />
                <span>归档</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={isConnecting}
              onClick={onStartNew}
              className={`inline-flex h-9 items-center gap-1.5 px-3.5 text-[12.5px] font-semibold whitespace-nowrap cursor-pointer ${
                isDark ? 'bg-[#F4F4F0] text-[#0B0B0C]' : 'bg-[#111111] text-white'
              }`}
            >
              <span>{isConnecting ? '连接中…' : '开始听译'}</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Split Body: Editorial Transcript Ledger + Desktop Sidecar */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left/Primary Transcript Column */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-4">
            <div className="mx-auto max-w-3xl">
              {finalizedCards.length === 0 && !livePartial && (
                <div className={`py-16 text-center space-y-2 border-b ${borderCls}`}>
                  <p className={`text-[15px] font-medium ${inkCls}`}>
                    {isRecording ? '声学通道已开启，轻声说话即可立即识别' : '尚无双语实录'}
                  </p>
                  <p className={`font-mono text-[12px] ${mutedCls}`}>
                    自适应增益默认开启 · 单一真人声线排队连播
                  </p>
                </div>
              )}

              {/* Swiss Hairline Editorial Ledger Rows */}
              <div className={`divide-y ${isDark ? 'divide-[#222226]' : 'divide-[#E4E4E0]'}`}>
                {finalizedCards.map((card, index) => {
                  const spkKey = card.speakerId || card.speakerLabel || 'default';
                  const spkNum = speakerIndexMap.get(spkKey) || String(index + 1).padStart(2, '0');
                  const srcRtl = isTextRtl(card.sourceText, card.sourceLanguage, langByCode);
                  const tgtRtl = isTextRtl(card.translatedText, card.targetLanguage, langByCode);
                  const isReplaying = replayingSegId === card.segment.id;
                  const isCopied = copiedId === card.id;
                  const isEditing = editingSpeakerSegId === card.segment.id;

                  return (
                    <article key={card.id} className="group py-5 first:pt-2">
                      {/* Unboxed Metadata Header Row (Zero Pills) */}
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-2 text-[12px]">
                          <span className="font-mono font-semibold text-[#FF4F00] tabular-nums">
                            {spkNum}
                          </span>
                          <span className={mutedCls} aria-hidden="true">·</span>
                          {isEditing ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                const clean = speakerDraft.trim();
                                if (clean) onRenameSpeaker(card.segment.id, clean);
                                setEditingSpeakerSegId(null);
                              }}
                              className="inline-flex items-center gap-1"
                            >
                              <input
                                type="text"
                                value={speakerDraft}
                                onChange={(e) => setSpeakerDraft(e.target.value)}
                                autoFocus
                                onBlur={() => setEditingSpeakerSegId(null)}
                                maxLength={24}
                                className={`w-28 border-b bg-transparent text-[12px] outline-none ${borderCls} ${inkCls}`}
                              />
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSpeakerSegId(card.segment.id);
                                setSpeakerDraft(card.speakerLabel || `发言人 ${spkNum}`);
                              }}
                              title="点击重命名发言人"
                              className={`truncate font-medium transition-colors cursor-pointer ${mutedCls} hover:${inkCls}`}
                            >
                              {card.speakerLabel || `发言人 ${spkNum}`}
                            </button>
                          )}
                        </div>

                        {/* Quiet Functional Actions */}
                        <div className="flex shrink-0 items-center gap-1 opacity-80 sm:opacity-40 sm:group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => onReplaySegment(card.segment)}
                            aria-label="回放译文语音"
                            className={`flex h-8 w-8 items-center justify-center transition-colors cursor-pointer ${
                              isReplaying ? 'text-[#FF4F00]' : mutedCls
                            }`}
                          >
                            <Volume2 className="h-4 w-4" strokeWidth={1.75} />
                          </button>
                          <button
                            type="button"
                            onClick={() => onCopyText(card.id, card.sourceText, card.translatedText)}
                            aria-label="复制双语文本"
                            className={`flex h-8 w-8 items-center justify-center transition-colors cursor-pointer ${
                              isCopied ? 'text-[#FF4F00]' : mutedCls
                            }`}
                          >
                            {isCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />}
                          </button>
                          <button
                            type="button"
                            onClick={() => onExpandAttention(card)}
                            aria-label="全屏展示译文"
                            className={`flex h-8 w-8 items-center justify-center transition-colors cursor-pointer ${mutedCls}`}
                          >
                            <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                        </div>
                      </div>

                      {/* Primary Translated Prose */}
                      {card.translatedText && (
                        <p
                          dir={tgtRtl ? 'rtl' : 'ltr'}
                          className={`mt-2 text-[18px] sm:text-[19px] font-medium leading-[1.6] tracking-[-0.01em] break-words ${inkCls}`}
                        >
                          {card.translatedText}
                        </p>
                      )}

                      {/* Quiet Secondary Source Prose */}
                      {card.sourceText && (
                        <p
                          dir={srcRtl ? 'rtl' : 'ltr'}
                          className={`mt-1.5 text-[13.5px] leading-[1.55] break-words ${mutedCls}`}
                        >
                          {card.sourceText}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>

              {/* Active Live Utterance Strip (Zero Card Box, Crisp Hairline + Calibrated Bar) */}
              {(isRecording || livePartial) && (
                <div className={`mt-2 border-t-2 border-[#FF4F00] pt-4 pb-6`}>
                  <div className="flex items-center justify-between gap-3 font-mono text-[11.5px] tabular-nums">
                    <span className="text-[#FF4F00] font-medium">
                      {livePartial?.subtitleState === 'STABLE'
                        ? '稳定锁定 · 持续连译'
                        : isRecording
                          ? '正在收音 · 自然连译'
                          : '实时译文'}
                    </span>
                    <div className="flex items-center gap-3">
                      {isRecording && acousticTelemetry && (
                        <span className={mutedCls}>
                          {acousticTelemetry.dbFs.toFixed(0)} dB · +{acousticTelemetry.gainDb.toFixed(0)} dB
                        </span>
                      )}
                      <span className={mutedCls}>{formatTimerMMSS(elapsedSec)}</span>
                    </div>
                  </div>

                  {/* Ultra-thin Real-time Signal Ruler */}
                  {isRecording && (
                    <div className={`mt-2 h-[2px] w-full overflow-hidden ${isDark ? 'bg-[#222226]' : 'bg-[#E4E4E0]'}`}>
                      <div
                        className="h-full w-full origin-left bg-[#FF4F00] transition-transform duration-75"
                        style={{ transform: `scaleX(${levelRatio})` }}
                      />
                    </div>
                  )}

                  {livePartial?.translatedText ? (
                    <p
                      dir={isTextRtl(livePartial.translatedText, livePartial.targetLanguage, langByCode) ? 'rtl' : 'ltr'}
                      className={`mt-3 text-[18px] sm:text-[19px] font-medium leading-[1.6] break-words ${inkCls}`}
                    >
                      {livePartial.stableTranslatedPrefix &&
                      livePartial.translatedText.startsWith(livePartial.stableTranslatedPrefix) ? (
                        <>
                          <span>{livePartial.stableTranslatedPrefix}</span>
                          <span className="opacity-60">
                            {livePartial.translatedText.slice(livePartial.stableTranslatedPrefix.length)}
                          </span>
                        </>
                      ) : (
                        livePartial.translatedText
                      )}
                    </p>
                  ) : (
                    <p className={`mt-3 text-[14px] ${mutedCls}`}>
                      轻声或正常说话，译文将在此连续流式展开…
                    </p>
                  )}

                  {livePartial?.sourceText && (
                    <p
                      dir={isTextRtl(livePartial.sourceText, livePartial.sourceLanguage, langByCode) ? 'rtl' : 'ltr'}
                      className={`mt-1.5 text-[13.5px] leading-[1.5] break-words ${mutedCls}`}
                    >
                      {livePartial.stableSourcePrefix &&
                      livePartial.sourceText.startsWith(livePartial.stableSourcePrefix) ? (
                        <>
                          <span className={inkCls}>{livePartial.stableSourcePrefix}</span>
                          <span className="opacity-65">
                            {livePartial.sourceText.slice(livePartial.stableSourcePrefix.length)}
                          </span>
                        </>
                      ) : (
                        livePartial.sourceText
                      )}
                    </p>
                  )}
                </div>
              )}

              <div ref={listEndRef} className="h-4" />
            </div>
          </div>

          {/* Optional Quiet Text Input Row */}
          {showQuickText && (
            <form
              onSubmit={onSubmitQuickText}
              className={`shrink-0 border-t px-4 py-2 ${borderCls} ${surfaceCls}`}
            >
              <div className="mx-auto flex max-w-3xl items-center gap-2">
                <input
                  type="text"
                  value={quickText}
                  onChange={(e) => onChangeQuickText(e.target.value)}
                  placeholder="静音输入文字直接翻译…"
                  className={`min-w-0 flex-1 bg-transparent py-1.5 text-[13.5px] outline-none ${inkCls}`}
                />
                <button
                  type="submit"
                  disabled={!quickText.trim() || sendingQuickText}
                  className={`h-8 px-3 text-[12px] font-medium disabled:opacity-40 cursor-pointer ${
                    isDark ? 'bg-[#F4F4F0] text-[#0B0B0C]' : 'bg-[#111111] text-white'
                  }`}
                >
                  {sendingQuickText ? '翻译中…' : '发送'}
                </button>
              </div>
            </form>
          )}

          {/* Bottom Hairline Companion Rail (Mobile + Compact Desktop) */}
          <div className={`shrink-0 border-t ${borderCls} ${bgCls} lg:hidden`}>
            {aiExpanded && (
              <div className={`max-h-56 overflow-y-auto border-b px-4 py-3 space-y-2.5 ${borderCls} ${surfaceCls}`}>
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className={`font-mono ${mutedCls}`}>问思伴听 · 基于本场实录</span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={onOpenFullSyncAi}
                      className="text-[#FF4F00] font-medium cursor-pointer"
                    >
                      全屏展开
                    </button>
                    <button
                      type="button"
                      onClick={() => setAiExpanded(false)}
                      aria-label="收起问思面板"
                      className={`cursor-pointer ${mutedCls}`}
                    >
                      <Minimize2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {aiMessages.length === 0 ? (
                  <p className={`text-[12.5px] ${mutedCls}`}>点下方「没听懂 / 要干嘛」或直接提问。</p>
                ) : (
                  aiMessages.slice(-6).map((m) => (
                    <div
                      key={m.id}
                      className={`text-[13.5px] leading-relaxed whitespace-pre-wrap break-words ${
                        m.role === 'user' ? 'font-semibold text-[#FF4F00]' : inkCls
                      }`}
                    >
                      {m.role === 'user' ? `问：${m.content}` : m.content}
                    </div>
                  ))
                )}
                {aiLoading && (
                  <div className={`flex items-center gap-2 text-[12.5px] ${mutedCls}`}>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FF4F00]" />
                    <span>正在梳理实录…</span>
                  </div>
                )}
                <div ref={aiEndRef} />
              </div>
            )}

            <form
              onSubmit={submitAi}
              className="flex items-center gap-2 px-3 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom,0px))]"
            >
              <input
                type="text"
                value={aiInput}
                onChange={(e) => setAiInput(e.target.value)}
                placeholder="针对实录提问…"
                className={`min-w-0 flex-1 h-10 border px-3 text-[13.5px] outline-none ${borderCls} ${surfaceCls} ${inkCls}`}
              />
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => triggerIntent('explain_missed')}
                className={`h-10 shrink-0 border px-2.5 text-[12.5px] font-medium whitespace-nowrap cursor-pointer disabled:opacity-50 ${borderCls} ${inkCls}`}
              >
                没听懂
              </button>
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => triggerIntent('action_items')}
                className={`h-10 shrink-0 border px-2.5 text-[12.5px] font-medium whitespace-nowrap cursor-pointer disabled:opacity-50 ${borderCls} ${inkCls}`}
              >
                要干嘛
              </button>
              {aiInput.trim() && (
                <button
                  type="submit"
                  disabled={aiLoading}
                  aria-label="发送提问"
                  className="flex h-10 w-10 shrink-0 items-center justify-center bg-[#FF4F00] text-white cursor-pointer"
                >
                  <Send className="h-4 w-4" />
                </button>
              )}
            </form>
          </div>
        </div>

        {/* Desktop Right Sidecar Companion Column (Clean Hairline Split) */}
        <aside className={`hidden lg:flex w-80 xl:w-96 shrink-0 flex-col border-l ${borderCls} ${surfaceCls}`}>
          <div className={`flex h-12 shrink-0 items-center justify-between border-b px-4 ${borderCls}`}>
            <span className="text-[13px] font-semibold">问思伴听</span>
            <button
              type="button"
              onClick={onOpenFullSyncAi}
              className={`text-[12px] cursor-pointer ${mutedCls} hover:text-[#FF4F00]`}
            >
              展开全部
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => triggerIntent('explain_missed')}
                className={`border px-3 py-2.5 text-left transition-colors cursor-pointer disabled:opacity-50 ${borderCls} ${bgCls} hover:border-[#FF4F00]`}
              >
                <div className="text-[13px] font-semibold">没听懂</div>
                <div className={`mt-0.5 text-[11px] ${mutedCls}`}>拆解刚讲内容</div>
              </button>
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => triggerIntent('action_items')}
                className={`border px-3 py-2.5 text-left transition-colors cursor-pointer disabled:opacity-50 ${borderCls} ${bgCls} hover:border-[#FF4F00]`}
              >
                <div className="text-[13px] font-semibold">要干嘛</div>
                <div className={`mt-0.5 text-[11px] ${mutedCls}`}>提取待办与结论</div>
              </button>
            </div>

            {aiMessages.length === 0 ? (
              <p className={`pt-4 text-[12.5px] leading-relaxed ${mutedCls}`}>
                实时追踪当前同传上下文，随时提问或一键拆解难点。
              </p>
            ) : (
              <div className={`divide-y ${isDark ? 'divide-[#222226]' : 'divide-[#E4E4E0]'}`}>
                {aiMessages.map((m) => (
                  <div key={m.id} className="py-3 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words">
                    <div className={`mb-1 font-mono text-[10.5px] ${m.role === 'user' ? 'text-[#FF4F00]' : mutedCls}`}>
                      {m.role === 'user' ? '提问' : '回答'}
                    </div>
                    <div className={inkCls}>{m.content}</div>
                  </div>
                ))}
              </div>
            )}

            {aiLoading && (
              <div className={`flex items-center gap-2 text-[12.5px] ${mutedCls}`}>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FF4F00]" />
                <span>正在结合实录分析…</span>
              </div>
            )}
            <div ref={aiEndRef} />
          </div>

          <form onSubmit={submitAi} className={`shrink-0 border-t p-3 ${borderCls} ${bgCls}`}>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={aiInput}
                onChange={(e) => setAiInput(e.target.value)}
                placeholder="针对实录提问…"
                className={`min-w-0 flex-1 h-9 border px-3 text-[13px] outline-none ${borderCls} ${surfaceCls} ${inkCls}`}
              />
              <button
                type="submit"
                disabled={!aiInput.trim() || aiLoading}
                aria-label="发送"
                className="flex h-9 w-9 shrink-0 items-center justify-center bg-[#FF4F00] text-white disabled:opacity-40 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </form>
        </aside>
      </div>
    </div>
  );
};
