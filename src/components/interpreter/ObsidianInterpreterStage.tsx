import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  FileText,
  Headphones,
  History,
  Loader2,
  Mic,
  MicOff,
  Moon,
  MoreHorizontal,
  QrCode,
  SlidersHorizontal,
  Square,
  Sun,
  Volume2,
  X,
} from 'lucide-react';
import type { InterpreterSegment, InterpreterTone } from '../../services/interpreter/types';
import type { LiveStreamCardItem } from './LecSyncLiveStreamView';
import {
  AcousticSilkCanvas,
  EDITORIAL_SERIF_FONT,
  UI_SANS_FONT,
} from '../shared/ObsidianAmbientCanvases';

export type InterpreterViewMode = 'compare' | 'face_to_face' | 'immersive';

interface ObsidianInterpreterStageProps {
  isDark: boolean;
  isZh: boolean;
  isAr: boolean;
  viewMode: InterpreterViewMode;
  onChangeViewMode: (mode: InterpreterViewMode) => void;
  translationTone: InterpreterTone;
  onChangeTone: (tone: InterpreterTone) => void;
  lifecycle: 'idle' | 'connecting' | 'recording' | 'paused' | 'ended';
  audioLevel: number;
  myLanguageLabel: string;
  otherLanguageLabel: string;
  myIsRtl: boolean;
  otherIsRtl: boolean;
  activeSpeakerDir: 'AUTO' | 'A' | 'B';
  onOpenMyLangModal: () => void;
  onOpenOtherLangModal: () => void;
  onSwapLanguages: () => void;
  onToggleListen: (dir?: 'A' | 'B') => void;
  onStopAndSave: () => void;
  quickText: string;
  onChangeQuickText: (val: string) => void;
  onSubmitQuickText: (overrideText?: string) => void;
  sendingQuickText: boolean;
  finalizedCards: LiveStreamCardItem[];
  livePartial: {
    sourceText: string;
    translatedText: string;
    speakerLabel?: string;
    direction?: 'A' | 'B';
  } | null;
  onClearDisplay: () => void;
  onReplaySegment: (seg: InterpreterSegment) => void;
  replayingSegId: string | null;
  onCopyText: (id: string, src: string, tgt: string) => void;
  copiedId: string | null;
  onSavePhrase?: (seg: InterpreterSegment) => void;
  // Power-drawer callbacks (all legacy EARTH ONE capabilities preserved)
  onNavigateHome?: () => void;
  onOpenArchive: () => void;
  onOpenNotes: () => void;
  onOpenSettings: () => void;
  onOpenQrShare: () => void;
  onToggleEarbudMode: () => void;
  earbudMode: boolean;
  companionGuestCount: number;
  onToggleTheme?: () => void;
  workspaceTab: 'live' | 'archive' | 'notes';
  onBackToLive: () => void;
}

const QUICK_PHRASES_ZH = [
  '月色真美',
  '你好，很高兴认识你',
  'Where are you from?',
  '请问这里可以刷卡吗？',
];

const QUICK_PHRASES_EN = [
  'The moonlight is beautiful tonight',
  'Hello, nice to meet you',
  'Could you speak a bit slower?',
  'Where is the nearest station?',
];

export const ObsidianInterpreterStage: React.FC<ObsidianInterpreterStageProps> = ({
  isDark,
  isZh,
  isAr,
  viewMode,
  onChangeViewMode,
  translationTone,
  onChangeTone,
  lifecycle,
  audioLevel,
  myLanguageLabel,
  otherLanguageLabel,
  myIsRtl,
  otherIsRtl,
  activeSpeakerDir,
  onOpenMyLangModal,
  onOpenOtherLangModal,
  onSwapLanguages,
  onToggleListen,
  onStopAndSave,
  quickText,
  onChangeQuickText,
  onSubmitQuickText,
  sendingQuickText,
  finalizedCards,
  livePartial,
  onClearDisplay,
  onReplaySegment,
  replayingSegId,
  onCopyText,
  copiedId,
  onSavePhrase,
  onNavigateHome,
  onOpenArchive,
  onOpenNotes,
  onOpenSettings,
  onOpenQrShare,
  onToggleEarbudMode,
  earbudMode,
  companionGuestCount,
  onToggleTheme,
  workspaceTab,
  onBackToLive,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [swapSpin, setSwapSpin] = useState(false);
  const [localCleared, setLocalCleared] = useState(false);
  const [historyPeekOpen, setHistoryPeekOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const isListening = lifecycle === 'recording';
  const isConnecting = lifecycle === 'connecting';

  // Reset cleared marker whenever fresh speech or typed translation arrives
  const latestCard = finalizedCards.length > 0 ? finalizedCards[finalizedCards.length - 1] : null;
  const latestSignature = `${latestCard?.id || ''}:${livePartial?.sourceText || ''}:${livePartial?.translatedText || ''}`;
  const prevSigRef = useRef(latestSignature);
  useEffect(() => {
    if (latestSignature !== prevSigRef.current && latestSignature !== '::') {
      prevSigRef.current = latestSignature;
      setLocalCleared(false);
    }
  }, [latestSignature]);

  const activeSourceDisplay = useMemo(() => {
    if (localCleared && !livePartial?.sourceText) return '';
    if (livePartial?.sourceText?.trim()) return livePartial.sourceText.trim();
    if (latestCard?.sourceText?.trim()) return latestCard.sourceText.trim();
    return '';
  }, [localCleared, livePartial?.sourceText, latestCard?.sourceText]);

  const activeTargetDisplay = useMemo(() => {
    if (localCleared && !livePartial?.translatedText) return '';
    if (livePartial?.translatedText?.trim()) return livePartial.translatedText.trim();
    if (latestCard?.translatedText?.trim()) return latestCard.translatedText.trim();
    return '';
  }, [localCleared, livePartial?.translatedText, latestCard?.translatedText]);

  // Input value shown in Source Card: user typing takes priority, else live speech transcript
  const inputDisplayValue = quickText.length > 0 ? quickText : activeSourceDisplay;

  const toneLabelMap: Record<InterpreterTone, string> = isZh
    ? { natural: '自然', formal: '优雅', casual: '简洁' }
    : { natural: 'Natural', formal: 'Refined', casual: 'Concise' };

  const statusText = isConnecting
    ? isZh
      ? '连接声学通道…'
      : 'Connecting…'
    : isListening
      ? isZh
        ? '实时倾听中'
        : 'Listening live'
      : sendingQuickText
        ? isZh
          ? '实时传译中…'
          : 'Translating…'
        : isZh
          ? '实时就绪'
          : 'Live ready';

  const handleSwapClick = () => {
    setSwapSpin(true);
    onSwapLanguages();
    window.setTimeout(() => setSwapSpin(false), 320);
  };

  const handleClearAll = () => {
    onChangeQuickText('');
    setLocalCleared(true);
    onClearDisplay();
  };

  const handleSpeakLatest = () => {
    if (latestCard?.segment) {
      onReplaySegment(latestCard.segment);
      return;
    }
    if (activeTargetDisplay && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(activeTargetDisplay);
        window.speechSynthesis.speak(utter);
      } catch {}
    }
  };

  const handleCopySource = () => {
    const text = inputDisplayValue.trim();
    if (!text) return;
    onCopyText('src-active', text, '');
  };

  const handleCopyTarget = () => {
    const text = activeTargetDisplay.trim();
    if (!text) return;
    onCopyText('tgt-active', '', text);
  };

  const quickPhrases = isZh ? QUICK_PHRASES_ZH : QUICK_PHRASES_EN;
  const isFaceToFace = viewMode === 'face_to_face';
  const isImmersive = viewMode === 'immersive';

  return (
    <div
      className={`relative flex min-h-0 flex-col overflow-hidden ${workspaceTab === 'live' ? 'flex-1' : 'shrink-0'}`}
      style={{
        fontFamily: UI_SANS_FONT,
        backgroundColor: 'var(--obs-bg)',
        color: 'var(--obs-text)',
      }}
      dir={isAr ? 'rtl' : 'ltr'}
    >
      {/* Living Acoustic Silk Wave Background */}
      {workspaceTab === 'live' && (
        <AcousticSilkCanvas
          isDark={isDark}
          audioLevel={audioLevel}
          active={isListening || sendingQuickText}
          immersive={isImmersive}
        />
      )}

      {/* Subtle Ambient Radial Vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: isDark
            ? 'radial-gradient(ellipse 70% 55% at 50% 45%, rgba(201,178,137,0.05) 0%, rgba(8,8,10,0) 72%)'
            : 'radial-gradient(ellipse 70% 55% at 50% 45%, rgba(140,111,69,0.06) 0%, rgba(247,246,242,0) 72%)',
        }}
      />

      {/* Ultra-Clean 3-Zone Floating Top Bar */}
      <header className="relative z-20 shrink-0 px-3.5 pt-3 pb-2 sm:px-6 sm:pt-4">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2 sm:gap-4">
          {/* Zone 1: Brand Lockup (single line, EARTH ONE) */}
          <div className="flex shrink-0 items-center gap-1.5">
            {onNavigateHome && (
              <button
                type="button"
                onClick={onNavigateHome}
                aria-label={isZh ? '返回首页' : 'Home'}
                className="flex h-10 w-10 items-center justify-center rounded-full border border-transparent text-[var(--obs-text-secondary)] transition-colors hover:border-[var(--obs-border)] hover:bg-[var(--obs-pill-bg)] hover:text-[var(--obs-text)] cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={workspaceTab !== 'live' ? onBackToLive : undefined}
              className="inline-flex h-10 items-center gap-2 rounded-full border border-[var(--obs-border)] bg-[var(--obs-surface)] px-3.5 backdrop-blur-md transition-colors hover:border-[var(--obs-border-strong)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span
                className="flex h-4 w-4 items-center justify-center rounded-full border"
                style={{ borderColor: 'var(--obs-accent)' }}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: 'var(--obs-accent)' }}
                />
              </span>
              <span
                className="text-[12.5px] font-medium tracking-[0.2em] text-[var(--obs-text)] whitespace-nowrap"
                style={{ fontFamily: EDITORIAL_SERIF_FONT }}
              >
                EARTH ONE
              </span>
            </button>
          </div>

          {/* Zone 2: Segmented Mode Switch (对照 | 面对面 | 沉浸同传) */}
          {workspaceTab === 'live' ? (
            <nav
              aria-label={isZh ? '同传视图模式' : 'Interpreter view mode'}
              className="flex shrink-0 items-center rounded-full border border-[var(--obs-border)] bg-[var(--obs-surface)] p-1 backdrop-blur-md"
            >
              {(
                [
                  { id: 'compare', label: isZh ? '对照' : 'Split' },
                  { id: 'face_to_face', label: isZh ? '面对面' : 'Face' },
                  { id: 'immersive', label: isZh ? '沉浸同传' : 'Immersive' },
                ] as const
              ).map((tab) => {
                const active = viewMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onChangeViewMode(tab.id)}
                    className="h-8 rounded-full px-3 text-[12.5px] font-medium transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer sm:px-4"
                    style={{
                      backgroundColor: active ? 'var(--obs-pill-active-bg)' : 'transparent',
                      color: active ? 'var(--obs-text)' : 'var(--obs-text-secondary)',
                      boxShadow: active ? '0 1px 2px rgba(0,0,0,0.16)' : 'none',
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>
          ) : (
            <button
              type="button"
              onClick={onBackToLive}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--obs-border)] bg-[var(--obs-surface)] px-4 text-[12.5px] font-medium text-[var(--obs-text)] backdrop-blur-md transition-colors hover:border-[var(--obs-border-strong)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{isZh ? '返回同传画布' : 'Back to Live'}</span>
            </button>
          )}

          {/* Zone 3: Consolidated Top-Right Power Drawer Trigger */}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label={isZh ? '打开历史与高级菜单' : 'Open history and tools'}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--obs-border)] bg-[var(--obs-surface)] text-[var(--obs-text-secondary)] backdrop-blur-md transition-colors hover:border-[var(--obs-border-strong)] hover:text-[var(--obs-text)] cursor-pointer"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* MAIN STAGE BODY (only rendered when workspaceTab === 'live') */}
      {workspaceTab === 'live' && (
        <main className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto px-3.5 pb-[calc(5.25rem+var(--one-safe-bottom,0px))] lg:pb-8 sm:px-6">
          {isImmersive ? (
            /* ===== MODE 3: IMMERSIVE ACOUSTIC STAGE ===== */
            <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col items-center justify-center py-8 text-center">
              <div className="mb-3 flex items-center gap-2 text-xs text-[var(--obs-text-muted)]">
                <span>{myLanguageLabel}</span>
                <span aria-hidden="true">→</span>
                <span>{otherLanguageLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{toneLabelMap[translationTone]}</span>
              </div>

              {/* Quiet source transcript above */}
              {activeSourceDisplay && (
                <p
                  dir={myIsRtl ? 'rtl' : 'ltr'}
                  className="mb-4 max-w-2xl px-4 text-[16px] leading-relaxed text-[var(--obs-text-secondary)] transition-opacity duration-300 sm:text-[18px]"
                >
                  {activeSourceDisplay}
                </p>
              )}

              {/* Giant Luminous Editorial Serif Translation */}
              <h1
                dir={otherIsRtl ? 'rtl' : 'ltr'}
                className="max-w-3xl px-4 font-normal tracking-[-0.015em] text-[var(--obs-text)] transition-all duration-300"
                style={{
                  fontFamily: EDITORIAL_SERIF_FONT,
                  fontSize: activeTargetDisplay
                    ? 'clamp(2rem, 5.2vw, 3.6rem)'
                    : 'clamp(2.25rem, 5.6vw, 3.5rem)',
                  lineHeight: 1.28,
                  textWrap: 'balance',
                }}
              >
                {activeTargetDisplay || (isZh ? '静候声波' : 'Awaiting Voice')}
              </h1>

              {/* Subtle status line during connection/translation */}
              {(isConnecting || sendingQuickText) && (
                <div className="mt-4 inline-flex items-center gap-2 text-xs text-[var(--obs-accent)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{statusText}</span>
                </div>
              )}

              {/* Understated Duo Action Controls */}
              <div className="mt-10 flex flex-wrap items-center justify-center gap-3.5">
                <button
                  type="button"
                  onClick={() => onToggleListen('A')}
                  className="inline-flex min-h-[44px] items-center gap-2.5 rounded-full border px-6 py-2.5 text-[13.5px] font-medium backdrop-blur-md transition-all duration-200 active:scale-[0.98] whitespace-nowrap cursor-pointer"
                  style={{
                    borderColor: isListening ? 'var(--obs-accent)' : 'var(--obs-border-strong)',
                    backgroundColor: isListening ? 'var(--obs-accent-soft)' : 'var(--obs-surface)',
                    color: isListening ? 'var(--obs-accent)' : 'var(--obs-text)',
                    boxShadow: isListening ? '0 0 28px var(--obs-accent-glow)' : 'none',
                  }}
                >
                  {isListening ? (
                    <>
                      <Square className="h-3.5 w-3.5 fill-current" />
                      <span>{isZh ? '暂停倾听' : 'Pause'}</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-4 w-4" style={{ color: 'var(--obs-accent)' }} />
                      <span>{isZh ? '开始倾听' : 'Start Listening'}</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onChangeViewMode('compare')}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[var(--obs-border)] bg-[var(--obs-surface)] px-6 py-2.5 text-[13.5px] font-medium text-[var(--obs-text-secondary)] backdrop-blur-md transition-colors hover:border-[var(--obs-border-strong)] hover:text-[var(--obs-text)] whitespace-nowrap cursor-pointer"
                >
                  <span>{isZh ? '退出沉浸' : 'Exit Immersive'}</span>
                </button>
              </div>
            </div>
          ) : (
            /* ===== MODE 1 (COMPARE) & MODE 2 (180° FACE-TO-FACE) ===== */
            <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col pt-1 sm:pt-3">
              {/* Quiet Status + Tone Switch Sub-Bar */}
              <div className="mb-3 flex items-center justify-between gap-3 px-1">
                <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-[var(--obs-text-secondary)]">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full transition-colors"
                    style={{
                      backgroundColor: isListening ? 'var(--obs-accent)' : 'var(--obs-accent)',
                      boxShadow: isListening ? '0 0 10px var(--obs-accent-glow)' : 'none',
                    }}
                  />
                  <span className="truncate">{statusText}</span>
                  {finalizedCards.length > 0 && (
                    <>
                      <span aria-hidden="true" className="opacity-40">·</span>
                      <button
                        type="button"
                        onClick={() => setHistoryPeekOpen((v) => !v)}
                        className="text-[12px] text-[var(--obs-text-muted)] underline-offset-4 transition-colors hover:text-[var(--obs-text)] hover:underline whitespace-nowrap cursor-pointer tabular-nums"
                      >
                        {isZh ? `${finalizedCards.length} 句记录` : `${finalizedCards.length} turns`}
                      </button>
                    </>
                  )}
                </div>

                {/* Tone Switcher (自然 | 优雅 | 简洁) */}
                <div
                  role="group"
                  aria-label={isZh ? '译文语风' : 'Translation tone'}
                  className="flex shrink-0 items-center rounded-full border border-[var(--obs-border)] bg-[var(--obs-surface)] p-0.5 backdrop-blur-md"
                >
                  {(
                    [
                      { id: 'natural', label: isZh ? '自然' : 'Natural' },
                      { id: 'formal', label: isZh ? '优雅' : 'Refined' },
                      { id: 'casual', label: isZh ? '简洁' : 'Concise' },
                    ] as const
                  ).map((item) => {
                    const active = translationTone === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onChangeTone(item.id)}
                        className="h-7 rounded-full px-3 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        style={{
                          backgroundColor: active ? 'var(--obs-pill-active-bg)' : 'transparent',
                          color: active ? 'var(--obs-text)' : 'var(--obs-text-muted)',
                        }}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Dual-Card Stage (2-column split on desktop in Compare mode; stacked with 180° flip in Face-to-Face mode) */}
              <div
                className={`relative flex flex-1 flex-col gap-3 ${
                  isFaceToFace ? 'mx-auto w-full max-w-2xl' : 'lg:grid lg:grid-cols-[1fr_auto_1fr] lg:items-stretch lg:gap-4'
                }`}
              >
                {/* TOP / LEFT CARD: Source Language (rotates 180° smoothly in Face-to-Face mode) */}
                <section
                  className="flex min-h-[250px] flex-1 flex-col justify-between rounded-[26px] border border-[var(--obs-border)] bg-[var(--obs-surface)] p-5 backdrop-blur-xl transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] sm:min-h-[300px] sm:p-6"
                  style={{
                    transform: isFaceToFace ? 'rotate(180deg)' : 'rotate(0deg)',
                  }}
                >
                  {/* Card Top Bar */}
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={onOpenMyLangModal}
                      className="inline-flex min-h-[38px] items-center gap-2 rounded-full border border-[var(--obs-border)] bg-[var(--obs-surface-inset)] px-4 text-[13px] font-medium text-[var(--obs-text)] transition-colors hover:border-[var(--obs-border-strong)] whitespace-nowrap cursor-pointer"
                    >
                      <span className="max-w-[160px] truncate">{myLanguageLabel}</span>
                      <ChevronDown className="h-3.5 w-3.5 text-[var(--obs-text-muted)]" />
                    </button>
                    <span className="text-[12px] tracking-[0.04em] text-[var(--obs-text-muted)] whitespace-nowrap">
                      {isZh ? '原声' : 'Source'}
                    </span>
                  </div>

                  {/* Card Text / Voice Display Area */}
                  <div className="my-4 flex flex-1 flex-col">
                    <textarea
                      ref={textareaRef}
                      dir={myIsRtl ? 'rtl' : 'ltr'}
                      value={inputDisplayValue}
                      onChange={(e) => {
                        setLocalCleared(false);
                        onChangeQuickText(e.target.value);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          if (quickText.trim()) onSubmitQuickText();
                        }
                      }}
                      placeholder={
                        isZh
                          ? '键入或轻点下方麦克风，开始实时同传…'
                          : 'Type or tap the microphone to begin live interpretation…'
                      }
                      className="min-h-[116px] w-full flex-1 resize-none bg-transparent text-[22px] leading-[1.52] text-[var(--obs-text)] placeholder:text-[var(--obs-text-muted)] focus:outline-none sm:text-[26px]"
                      style={{ fontFamily: EDITORIAL_SERIF_FONT }}
                    />

                    {/* Subtle Quick-Phrase Starters when empty */}
                    {!inputDisplayValue.trim() && !isListening && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {quickPhrases.map((phrase) => (
                          <button
                            key={phrase}
                            type="button"
                            onClick={() => {
                              setLocalCleared(false);
                              onChangeQuickText(phrase);
                              onSubmitQuickText(phrase);
                            }}
                            className="rounded-full border border-[var(--obs-border)] bg-[var(--obs-surface-inset)] px-3 py-1.5 text-[12px] text-[var(--obs-text-secondary)] transition-colors hover:border-[var(--obs-border-strong)] hover:text-[var(--obs-text)] whitespace-nowrap cursor-pointer"
                          >
                            {phrase}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Card Bottom Action Bar */}
                  <div className="flex items-center justify-between gap-3 border-t border-[var(--obs-border)] pt-3.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleListen(isFaceToFace ? 'B' : 'A')}
                        aria-label={isListening ? (isZh ? '停止收音' : 'Stop listening') : (isZh ? '开始收音' : 'Start listening')}
                        className="flex h-11 w-11 items-center justify-center rounded-full border transition-all duration-200 active:scale-95 cursor-pointer"
                        style={{
                          borderColor:
                            isListening && (!isFaceToFace || activeSpeakerDir === 'B')
                              ? 'var(--obs-accent)'
                              : 'var(--obs-border-strong)',
                          backgroundColor:
                            isListening && (!isFaceToFace || activeSpeakerDir === 'B')
                              ? 'var(--obs-accent-soft)'
                              : 'var(--obs-surface-inset)',
                          color:
                            isListening && (!isFaceToFace || activeSpeakerDir === 'B')
                              ? 'var(--obs-accent)'
                              : 'var(--obs-text)',
                          boxShadow:
                            isListening && (!isFaceToFace || activeSpeakerDir === 'B')
                              ? '0 0 20px var(--obs-accent-glow)'
                              : 'none',
                        }}
                      >
                        {isConnecting ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : isListening && (!isFaceToFace || activeSpeakerDir === 'B') ? (
                          <MicOff className="h-4 w-4" />
                        ) : (
                          <Mic className="h-4 w-4" />
                        )}
                      </button>

                      {quickText.trim().length > 0 && (
                        <button
                          type="button"
                          disabled={sendingQuickText}
                          onClick={() => onSubmitQuickText()}
                          className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[12.5px] font-medium transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                          style={{
                            backgroundColor: 'var(--obs-cta-bg)',
                            color: 'var(--obs-cta-text)',
                          }}
                        >
                          {sendingQuickText ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : null}
                          <span>{isZh ? '翻译' : 'Translate'}</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={handleCopySource}
                        disabled={!inputDisplayValue.trim()}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-full px-3 text-[12.5px] text-[var(--obs-text-secondary)] transition-colors hover:bg-[var(--obs-pill-bg)] hover:text-[var(--obs-text)] disabled:opacity-35 whitespace-nowrap cursor-pointer"
                      >
                        {copiedId === 'src-active' ? (
                          <>
                            <Check className="h-3.5 w-3.5" style={{ color: 'var(--obs-accent)' }} />
                            <span>{isZh ? '已复制' : 'Copied'}</span>
                          </>
                        ) : (
                          <span>{isZh ? '复制' : 'Copy'}</span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handleClearAll}
                        disabled={!inputDisplayValue.trim() && !activeTargetDisplay.trim()}
                        className="inline-flex min-h-[40px] items-center rounded-full px-3 text-[12.5px] text-[var(--obs-text-secondary)] transition-colors hover:bg-[var(--obs-pill-bg)] hover:text-[var(--obs-text)] disabled:opacity-35 whitespace-nowrap cursor-pointer"
                      >
                        {isZh ? '清空' : 'Clear'}
                      </button>
                    </div>
                  </div>
                </section>

                {/* CENTRAL CIRCULAR LANGUAGE SWAP BUTTON */}
                <div className="z-10 flex shrink-0 items-center justify-center py-0.5">
                  <button
                    type="button"
                    onClick={handleSwapClick}
                    aria-label={isZh ? '互换语言' : 'Swap languages'}
                    className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--obs-border-strong)] bg-[var(--obs-bg-elevated)] text-[var(--obs-text-secondary)] shadow-sm transition-all duration-200 hover:border-[var(--obs-accent)] hover:text-[var(--obs-text)] active:scale-95 cursor-pointer"
                    style={{
                      transform: swapSpin ? 'rotate(180deg)' : 'rotate(0deg)',
                    }}
                  >
                    <ArrowUpDown className={`h-4 w-4 ${!isFaceToFace ? 'lg:rotate-90' : ''}`} />
                  </button>
                </div>

                {/* BOTTOM / RIGHT CARD: Target Translation */}
                <section className="flex min-h-[250px] flex-1 flex-col justify-between rounded-[26px] border border-[var(--obs-border)] bg-[var(--obs-surface)] p-5 backdrop-blur-xl sm:min-h-[300px] sm:p-6">
                  {/* Card Top Bar */}
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={onOpenOtherLangModal}
                      className="inline-flex min-h-[38px] items-center gap-2 rounded-full border border-[var(--obs-border)] bg-[var(--obs-surface-inset)] px-4 text-[13px] font-medium text-[var(--obs-text)] transition-colors hover:border-[var(--obs-border-strong)] whitespace-nowrap cursor-pointer"
                    >
                      <span className="max-w-[160px] truncate">{otherLanguageLabel}</span>
                      <ChevronDown className="h-3.5 w-3.5 text-[var(--obs-text-muted)]" />
                    </button>
                    <span className="text-[12px] tracking-[0.04em] text-[var(--obs-text-muted)] whitespace-nowrap">
                      {toneLabelMap[translationTone]}
                    </span>
                  </div>

                  {/* Editorial Serif Translation Output */}
                  <div className="my-4 flex flex-1 flex-col justify-start overflow-y-auto">
                    {activeTargetDisplay ? (
                      <p
                        dir={otherIsRtl ? 'rtl' : 'ltr'}
                        className="break-words text-[25px] leading-[1.48] text-[var(--obs-text)] sm:text-[30px]"
                        style={{ fontFamily: EDITORIAL_SERIF_FONT }}
                      >
                        {activeTargetDisplay}
                      </p>
                    ) : (
                      <p
                        className="text-[22px] leading-[1.52] text-[var(--obs-text-muted)] sm:text-[26px]"
                        style={{ fontFamily: EDITORIAL_SERIF_FONT }}
                      >
                        {sendingQuickText
                          ? isZh
                            ? '正在流式传译…'
                            : 'Translating in real time…'
                          : isZh
                            ? '译文将如光丝般实时显现…'
                            : 'Translation will appear here seamlessly…'}
                      </p>
                    )}
                  </div>

                  {/* Card Bottom Action Bar */}
                  <div className="flex items-center justify-between gap-3 border-t border-[var(--obs-border)] pt-3.5">
                    <div className="flex items-center gap-2">
                      {isFaceToFace && (
                        <button
                          type="button"
                          onClick={() => onToggleListen('A')}
                          aria-label={isZh ? '我方收音' : 'Speak'}
                          className="flex h-11 w-11 items-center justify-center rounded-full border transition-all duration-200 active:scale-95 cursor-pointer"
                          style={{
                            borderColor:
                              isListening && activeSpeakerDir === 'A'
                                ? 'var(--obs-accent)'
                                : 'var(--obs-border-strong)',
                            backgroundColor:
                              isListening && activeSpeakerDir === 'A'
                                ? 'var(--obs-accent-soft)'
                                : 'var(--obs-surface-inset)',
                            color:
                              isListening && activeSpeakerDir === 'A'
                                ? 'var(--obs-accent)'
                                : 'var(--obs-text)',
                          }}
                        >
                          <Mic className="h-4 w-4" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleSpeakLatest}
                        disabled={!activeTargetDisplay}
                        aria-label={isZh ? '朗读译文' : 'Speak translation'}
                        className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--obs-border)] bg-[var(--obs-surface-inset)] text-[var(--obs-text-secondary)] transition-colors hover:border-[var(--obs-border-strong)] hover:text-[var(--obs-text)] disabled:opacity-35 cursor-pointer"
                      >
                        <Volume2
                          className={`h-4 w-4 ${replayingSegId && latestCard?.segment?.id === replayingSegId ? 'animate-pulse' : ''}`}
                        />
                      </button>

                      {isListening && (
                        <button
                          type="button"
                          onClick={onStopAndSave}
                          className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--obs-border)] bg-[var(--obs-surface-inset)] px-3.5 text-[12px] font-medium text-[var(--obs-text-secondary)] transition-colors hover:border-[var(--obs-danger)] hover:text-[var(--obs-danger)] whitespace-nowrap cursor-pointer"
                        >
                          <Square className="h-3 w-3 fill-current" />
                          <span>{isZh ? '结束并保存' : 'End & Save'}</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      {onSavePhrase && latestCard?.segment && (
                        <button
                          type="button"
                          onClick={() => onSavePhrase(latestCard.segment!)}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-full px-3 text-[12.5px] text-[var(--obs-text-secondary)] transition-colors hover:bg-[var(--obs-pill-bg)] hover:text-[var(--obs-text)] whitespace-nowrap cursor-pointer"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                          <span>{isZh ? '生词本' : 'Save'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleCopyTarget}
                        disabled={!activeTargetDisplay}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-full px-3 text-[12.5px] text-[var(--obs-text-secondary)] transition-colors hover:bg-[var(--obs-pill-bg)] hover:text-[var(--obs-text)] disabled:opacity-35 whitespace-nowrap cursor-pointer"
                      >
                        {copiedId === 'tgt-active' ? (
                          <>
                            <Check className="h-3.5 w-3.5" style={{ color: 'var(--obs-accent)' }} />
                            <span>{isZh ? '已复制' : 'Copied'}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>{isZh ? '复制' : 'Copy'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </section>
              </div>

              {/* Collapsible Recent Transcript Strip (keeps main stage serene while making full session turns accessible) */}
              {historyPeekOpen && finalizedCards.length > 0 && (
                <div className="mt-4 rounded-[22px] border border-[var(--obs-border)] bg-[var(--obs-surface)] p-4 backdrop-blur-xl">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-[12px] font-medium text-[var(--obs-text-secondary)]">
                      {isZh ? '本次会话记录' : 'Session Transcript'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setHistoryPeekOpen(false)}
                      className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--obs-text-muted)] hover:bg-[var(--obs-pill-bg)] hover:text-[var(--obs-text)] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="max-h-56 space-y-3 overflow-y-auto pr-1">
                    {[...finalizedCards].reverse().map((card) => (
                      <div
                        key={card.id}
                        className="flex items-start justify-between gap-3 border-b border-[var(--obs-border)] pb-3 last:border-b-0 last:pb-0"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="text-[13px] text-[var(--obs-text-secondary)]">{card.sourceText}</p>
                          <p
                            className="text-[16px] text-[var(--obs-text)]"
                            style={{ fontFamily: EDITORIAL_SERIF_FONT }}
                          >
                            {card.translatedText}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {card.segment && (
                            <button
                              type="button"
                              onClick={() => onReplaySegment(card.segment!)}
                              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--obs-text-muted)] hover:bg-[var(--obs-pill-bg)] hover:text-[var(--obs-text)] cursor-pointer"
                              aria-label={isZh ? '朗读' : 'Replay'}
                            >
                              <Volume2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onCopyText(card.id, card.sourceText, card.translatedText)}
                            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--obs-text-muted)] hover:bg-[var(--obs-pill-bg)] hover:text-[var(--obs-text)] cursor-pointer"
                            aria-label={isZh ? '复制' : 'Copy'}
                          >
                            {copiedId === card.id ? (
                              <Check className="h-3.5 w-3.5" style={{ color: 'var(--obs-accent)' }} />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
      )}

      {/* TOP-RIGHT POWER DRAWER (Zero Feature Loss for all legacy EARTH ONE Interpreter capabilities) */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            onClick={() => setDrawerOpen(false)}
            className="absolute inset-0 bg-black/50 backdrop-blur-xs"
          />
          <aside
            className="relative z-10 flex h-full w-full max-w-[320px] flex-col border-l border-[var(--obs-border)] bg-[var(--obs-bg-elevated)] p-5 shadow-2xl"
            style={{ paddingTop: 'calc(var(--one-safe-top, 0px) + 1.25rem)' }}
          >
            <div className="mb-5 flex items-center justify-between">
              <div>
                <div className="text-[11px] tracking-[0.16em] text-[var(--obs-text-muted)]">
                  EARTH ONE
                </div>
                <h2
                  className="text-[20px] font-medium text-[var(--obs-text)]"
                  style={{ fontFamily: EDITORIAL_SERIF_FONT }}
                >
                  {isZh ? '同传工坊与设置' : 'Interpreter Tools'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label={isZh ? '关闭菜单' : 'Close menu'}
                className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--obs-border)] text-[var(--obs-text-secondary)] hover:text-[var(--obs-text)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-1.5 overflow-y-auto">
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenArchive();
                }}
                className="flex min-h-[46px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <History className="h-4 w-4 text-[var(--obs-accent)]" />
                  <span>{isZh ? '历史会话与双语 PDF 手记' : 'Session Archive & PDF Notes'}</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenNotes();
                }}
                className="flex min-h-[46px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <FileText className="h-4 w-4 text-[var(--obs-accent)]" />
                  <span>{isZh ? '伴听整理与智能精校' : 'Companion Notes & Refine'}</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenQrShare();
                }}
                className="flex min-h-[46px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <QrCode className="h-4 w-4 text-[var(--obs-accent)]" />
                  <span>{isZh ? '同传房间与二维码共享' : 'Live Room & QR Share'}</span>
                </span>
                {companionGuestCount > 0 && (
                  <span className="text-[12px] text-[var(--obs-accent)] tabular-nums">
                    {companionGuestCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  onToggleEarbudMode();
                }}
                className="flex min-h-[46px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <Headphones className="h-4 w-4 text-[var(--obs-accent)]" />
                  <span>{isZh ? '耳机防回声同传模式' : 'Earbud Anti-Echo Mode'}</span>
                </span>
                <span className="text-[12px] text-[var(--obs-text-muted)]">
                  {earbudMode ? (isZh ? '已开启' : 'On') : (isZh ? '关闭' : 'Off')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenSettings();
                }}
                className="flex min-h-[46px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <SlidersHorizontal className="h-4 w-4 text-[var(--obs-accent)]" />
                  <span>{isZh ? '高级设置、录音与术语表' : 'Audio, Recording & Glossary'}</span>
                </span>
              </button>

              {onToggleTheme && (
                <>
                  <div className="my-2.5 h-px bg-[var(--obs-border)]" />
                  <button
                    type="button"
                    onClick={onToggleTheme}
                    className="flex min-h-[46px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
                  >
                    <span className="flex items-center gap-3">
                      {isDark ? (
                        <Sun className="h-4 w-4 text-[var(--obs-accent)]" />
                      ) : (
                        <Moon className="h-4 w-4 text-[var(--obs-accent)]" />
                      )}
                      <span>{isDark ? (isZh ? '切换为素瓷浅色' : 'Switch to Light') : (isZh ? '切换为黑曜石暗色' : 'Switch to Obsidian Dark')}</span>
                    </span>
                  </button>
                </>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
