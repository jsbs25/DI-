import React from 'react';
import {
  Feather,
  FileText,
  FlipVertical2,
  Headphones,
  History,
  Languages,
  Loader2,
  PhoneCall,
  Plus,
  QrCode,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AudioControlState,
  InterpreterGlossaryEntry,
  InterpreterMode,
  InterpreterTone,
} from '../../services/interpreter/types';
import { INTERPRETER_SCENE_PRESETS, type InterpreterScenePreset } from '../../services/interpreter/scenePresets.ts';
import { ElasticSlider } from '../ui/interactions.tsx';

export interface ModeOption {
  id: InterpreterMode;
  zh: string;
  en: string;
  ar: string;
}

interface InterpreterMoreDrawerProps {
  open: boolean;
  onClose: () => void;
  isZh: boolean;
  isAr: boolean;
  accent: string;
  accentSoft: string;
  mutedText: string;

  // View state & switches
  activeTab: 'stream' | 'refined' | 'pdf' | 'livekit';
  splitView: boolean;
  onSelectView: (view: 'stream' | 'split' | 'refined' | 'pdf' | 'livekit') => void;

  // Collaboration & history
  creatingQrShare: boolean;
  onOpenQrShare: () => void;
  archiveCount: number;
  onOpenArchive: () => void;

  // Direction & audio quick controls
  activeSpeakerDir: 'AUTO' | 'A' | 'B';
  onSwitchDirection: (dir: 'AUTO' | 'A' | 'B') => void;
  audioControls: AudioControlState;
  setAudioControls: React.Dispatch<React.SetStateAction<AudioControlState>>;
  audioOutputMode: 'speaker' | 'headphones';
  outputDevices: MediaDeviceInfo[];
  preferProvider: 'auto' | 'openai' | 'gemini' | 'fallback';
  setPreferProvider: (p: 'auto' | 'openai' | 'gemini' | 'fallback') => void;
  recordEnabled: boolean;
  setRecordEnabled: (v: boolean) => void;
  isLive: boolean;
  guestTemp?: boolean;

  // Modes, presets, tone, glossary
  modes: ModeOption[];
  mode: InterpreterMode;
  onSelectMode: (m: InterpreterMode) => void;
  activeScenePresetId: string;
  onApplyPreset: (preset: InterpreterScenePreset) => void;
  translationTone: InterpreterTone;
  setTranslationTone: (tone: InterpreterTone) => void;
  customGlossary: InterpreterGlossaryEntry[];
  glossarySourceInput: string;
  setGlossarySourceInput: (v: string) => void;
  glossaryTargetInput: string;
  setGlossaryTargetInput: (v: string) => void;
  onAddGlossary: () => void;
  onRemoveGlossary: (source: string) => void;

  labels: {
    tabStream: string;
    tabRefined: string;
    tabPdf: string;
    tabRemote: string;
    archiveBtn: string;
    autoPlay: string;
    mute: string;
    unmute: string;
    translatedOnly: string;
    duckingMode: string;
    translatedVol: string;
    originalVol: string;
    sysDefault: string;
    engineAuto: string;
    engineGemini: string;
    engineOpenai: string;
    engineFallback: string;
    recordToggle: string;
  };
}

/**
 * Unified "More" drawer preserving every advanced Live Translate feature:
 * views, collaboration, direction, audio mixer, devices, modes, presets, tone, and custom glossary.
 * Desktop: frosted right slide-over. Mobile: rounded-top bottom sheet with drag handle.
 */
export const InterpreterMoreDrawer: React.FC<InterpreterMoreDrawerProps> = ({
  open,
  onClose,
  isZh,
  isAr,
  accent,
  accentSoft,
  mutedText,
  activeTab,
  splitView,
  onSelectView,
  creatingQrShare,
  onOpenQrShare,
  archiveCount,
  onOpenArchive,
  activeSpeakerDir,
  onSwitchDirection,
  audioControls,
  setAudioControls,
  audioOutputMode,
  outputDevices,
  preferProvider,
  setPreferProvider,
  recordEnabled,
  setRecordEnabled,
  isLive,
  guestTemp,
  modes,
  mode,
  onSelectMode,
  activeScenePresetId,
  onApplyPreset,
  translationTone,
  setTranslationTone,
  customGlossary,
  glossarySourceInput,
  setGlossarySourceInput,
  glossaryTargetInput,
  setGlossaryTargetInput,
  onAddGlossary,
  onRemoveGlossary,
  labels,
}) => {
  if (!open) return null;

  const modeLabel = (m: ModeOption) => (isZh ? m.zh : isAr ? m.ar : m.en);
  const currentViewKey: 'stream' | 'split' | 'refined' | 'pdf' | 'livekit' =
    activeTab === 'stream' && splitView ? 'split' : activeTab;

  const viewItems: Array<{
    key: 'stream' | 'split' | 'refined' | 'pdf' | 'livekit';
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { key: 'stream', label: isZh ? '沉浸字幕' : isAr ? 'ترجمة' : 'Immersive', icon: Languages },
    { key: 'split', label: isZh ? '面对面双屏' : isAr ? 'شاشة مزدوجة' : '180° Split', icon: FlipVertical2 },
    { key: 'refined', label: labels.tabRefined, icon: Feather },
    { key: 'pdf', label: labels.tabPdf, icon: FileText },
    { key: 'livekit', label: labels.tabRemote, icon: PhoneCall },
  ];

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end justify-center bg-black/35 backdrop-blur-[2px] sm:items-stretch sm:justify-end"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? '更多功能与设置' : isAr ? 'المزيد من الأدوات والإعدادات' : 'More tools & settings'}
    >
      <aside
        dir={isAr ? 'rtl' : 'ltr'}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]/96 shadow-2xl backdrop-blur-xl sm:h-full sm:max-h-full sm:max-w-[400px] sm:rounded-none sm:border-y-0 sm:border-r-0 sm:border-l"
      >
        {/* Mobile grab handle */}
        <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
          <span className="h-1 w-10 rounded-full bg-[var(--i2-text-tertiary)]/40" />
        </div>

        {/* Drawer header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--i2-separator)] px-5 py-3.5">
          <h2 className="text-[15px] font-semibold tracking-tight text-[var(--i2-text)]">
            {isZh ? '工具与设置' : isAr ? 'الأدوات والإعدادات' : 'Tools & Settings'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition-colors"
            aria-label={isZh ? '关闭' : 'Close'}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable clean sections separated by 1px hairlines */}
        <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-[var(--i2-separator)] px-5 pb-8">
          {/* 1. Views & Modes */}
          <section className="py-4 space-y-2.5">
            <h3 className="text-xs font-medium" style={{ color: mutedText }}>
              {isZh ? '视图' : isAr ? 'العرض' : 'Views'}
            </h3>
            <div className="grid grid-cols-2 gap-1.5">
              {viewItems.map((item) => {
                const Icon = item.icon;
                const active = currentViewKey === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      onSelectView(item.key);
                      onClose();
                    }}
                    className={`flex min-h-[44px] items-center gap-2 rounded-xl px-3 text-left text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'text-[var(--i2-text)]'
                        : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)]'
                    }`}
                    style={active ? { background: accentSoft, color: accent } : undefined}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 2. Quick Actions: QR Companion & History */}
          <section className="py-4 space-y-1.5">
            <h3 className="mb-2 text-xs font-medium" style={{ color: mutedText }}>
              {isZh ? '协作与记录' : isAr ? 'المشاركة والسجل' : 'Share & History'}
            </h3>
            <button
              type="button"
              disabled={creatingQrShare}
              onClick={() => {
                onClose();
                onOpenQrShare();
              }}
              className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-[13px] font-medium text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer transition-colors disabled:opacity-50"
            >
              <span className="inline-flex items-center gap-2.5">
                {creatingQrShare ? (
                  <Loader2 className="h-4 w-4 animate-spin" style={{ color: accent }} />
                ) : (
                  <QrCode className="h-4 w-4" style={{ color: mutedText }} />
                )}
                <span>{isZh ? '跨设备扫码同传' : isAr ? 'مشاركة QR' : 'QR Companion Share'}</span>
              </span>
              <span className="text-xs" style={{ color: mutedText }}>
                {isZh ? '免登录观看' : 'Live view'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenArchive();
              }}
              className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-[13px] font-medium text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer transition-colors"
            >
              <span className="inline-flex items-center gap-2.5">
                <History className="h-4 w-4" style={{ color: mutedText }} />
                <span>{labels.archiveBtn}</span>
              </span>
              <span className="font-mono text-xs tabular-nums" style={{ color: mutedText }}>
                {archiveCount}
              </span>
            </button>
          </section>

          {/* 3. Listening Direction & Voice Quick Toggles */}
          <section className="py-4 space-y-3">
            <h3 className="text-xs font-medium" style={{ color: mutedText }}>
              {isZh ? '听译与声音' : isAr ? 'الاتجاه والصوت' : 'Listening & Voice'}
            </h3>

            {/* Direction segmented bar */}
            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px] text-[var(--i2-text)]">
                {isZh ? '识别方向' : isAr ? 'اتجاه الاستماع' : 'Direction'}
              </span>
              <div className="inline-flex rounded-lg bg-[var(--i2-fill-secondary)] p-0.5 text-xs font-medium">
                {(
                  [
                    { v: 'AUTO' as const, label: isZh ? '自动' : isAr ? 'تلقائي' : 'Auto' },
                    { v: 'A' as const, label: isZh ? '我方' : isAr ? 'أنا' : 'Me' },
                    { v: 'B' as const, label: isZh ? '对方' : isAr ? 'الآخر' : 'Other' },
                  ] as const
                ).map((opt) => {
                  const active = activeSpeakerDir === opt.v;
                  return (
                    <button
                      key={opt.v}
                      type="button"
                      onClick={() => onSwitchDirection(opt.v)}
                      className={`min-h-[34px] rounded-md px-3 transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[var(--i2-surface-elevated)] text-[var(--i2-text)] shadow-sm'
                          : 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Mute & Auto-play quick row */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAudioControls((c) => ({ ...c, muted: !c.muted }))}
                className="flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-[var(--i2-border)] px-3 text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                style={
                  audioControls.muted
                    ? { borderColor: 'rgba(220,38,38,0.4)', color: '#DC2626', background: 'rgba(220,38,38,0.06)' }
                    : { color: 'var(--i2-text)' }
                }
              >
                {audioControls.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                <span>{audioControls.muted ? labels.unmute : labels.mute}</span>
              </button>

              <button
                type="button"
                onClick={() => setAudioControls((c) => ({ ...c, autoPlay: !c.autoPlay }))}
                className="flex min-h-[42px] items-center justify-center gap-2 rounded-xl border px-3 text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                style={
                  audioControls.autoPlay
                    ? { borderColor: accent, background: accentSoft, color: accent }
                    : { borderColor: 'var(--i2-border)', color: mutedText }
                }
              >
                <span>{labels.autoPlay}</span>
              </button>
            </div>

            {/* Speed selector */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] text-[var(--i2-text)]">
                {isZh ? '朗读语速' : isAr ? 'سرعة النطق' : 'Voice speed'}
              </span>
              <div className="inline-flex rounded-lg bg-[var(--i2-fill-secondary)] p-0.5 font-mono text-xs tabular-nums">
                {([0.75, 1, 1.15] as const).map((rate) => {
                  const active = (audioControls.playbackRate ?? 1) === rate;
                  return (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => setAudioControls((c) => ({ ...c, playbackRate: rate }))}
                      className={`min-h-[32px] rounded-md px-2.5 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--i2-surface-elevated)] text-[var(--i2-text)] shadow-sm'
                          : 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                      }`}
                    >
                      {rate}x
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Playback mode */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setAudioControls((c) => ({ ...c, playbackMode: 'translated_only' }))}
                className="min-h-[38px] rounded-lg border px-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                style={
                  audioControls.playbackMode === 'translated_only'
                    ? { borderColor: accent, background: accentSoft, color: accent }
                    : { borderColor: 'var(--i2-border)', color: mutedText }
                }
              >
                {labels.translatedOnly}
              </button>
              <button
                type="button"
                onClick={() => setAudioControls((c) => ({ ...c, playbackMode: 'ducking' }))}
                className="min-h-[38px] rounded-lg border px-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap truncate"
                style={
                  audioControls.playbackMode === 'ducking'
                    ? { borderColor: accent, background: accentSoft, color: accent }
                    : { borderColor: 'var(--i2-border)', color: mutedText }
                }
              >
                {labels.duckingMode}
              </button>
            </div>

            {/* Volumes */}
            <div className="space-y-3 pt-1 text-xs">
              <div>
                <div className="mb-1 flex justify-between">
                  <span className="text-[var(--i2-text)]">{labels.translatedVol}</span>
                  <span className="font-mono tabular-nums" style={{ color: mutedText }}>
                    {Math.round(audioControls.translatedVolume * 100)}%
                  </span>
                </div>
                <ElasticSlider
                  min={0}
                  max={1}
                  step={0.05}
                  value={audioControls.translatedVolume}
                  onChange={(e) => setAudioControls((c) => ({ ...c, translatedVolume: Number(e.target.value) }))}
                  className="w-full"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between">
                  <span className="text-[var(--i2-text)]">{labels.originalVol}</span>
                  <span className="font-mono tabular-nums" style={{ color: mutedText }}>
                    {Math.round(audioControls.originalVolume * 100)}%
                  </span>
                </div>
                <ElasticSlider
                  min={0}
                  max={1}
                  step={0.05}
                  value={audioControls.originalVolume}
                  onChange={(e) => setAudioControls((c) => ({ ...c, originalVolume: Number(e.target.value) }))}
                  className="w-full"
                />
              </div>
            </div>

            {/* Advanced audio checkboxes */}
            <div className="space-y-2.5 pt-1 text-[13px] text-[var(--i2-text)]">
              <label className="flex min-h-[32px] cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={Boolean(audioControls.noisyRoomMode)}
                  onChange={(e) => setAudioControls((c) => ({ ...c, noisyRoomMode: e.target.checked }))}
                />
                <span>{isZh ? '嘈杂环境降噪门限' : isAr ? 'عزل الضوضاء التكيفي' : 'Noisy-room noise gate'}</span>
              </label>
              <label className="flex min-h-[32px] cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={audioControls.bargeInEnabled !== false}
                  onChange={(e) => setAudioControls((c) => ({ ...c, bargeInEnabled: e.target.checked }))}
                />
                <span>{isZh ? '开口自动打断播报' : isAr ? 'إيقاف النطق عند التحدث' : 'Auto barge-in on speech'}</span>
              </label>
              <label className="flex min-h-[32px] cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={recordEnabled}
                  disabled={isLive}
                  onChange={(e) => setRecordEnabled(e.target.checked)}
                />
                <span>{labels.recordToggle}</span>
              </label>
              <div className="flex items-center gap-1.5 text-[11px]" style={{ color: mutedText }}>
                <Headphones className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {audioOutputMode === 'headphones'
                    ? (isZh ? '已检测到耳机 · 免提全双工已启用' : 'Headphones detected · Full-duplex active')
                    : (isZh ? '扬声器外放 · 播报期自动防回声' : 'Speaker mode · Auto anti-echo active')}
                </span>
              </div>
              {guestTemp && (
                <p className="text-[11px] leading-relaxed" style={{ color: mutedText }}>
                  {isZh ? '游客录音临时保存，3天后清空；登录后永久保存。' : 'Guest recordings expire after 3 days.'}
                </p>
              )}
            </div>

            {/* Output device & engine selects */}
            <div className="space-y-2 pt-1">
              {outputDevices.length > 0 && (
                <select
                  value={audioControls.outputDeviceId}
                  onChange={(e) => setAudioControls((c) => ({ ...c, outputDeviceId: e.target.value }))}
                  className="min-h-[40px] w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 text-xs text-[var(--i2-text)] outline-none"
                >
                  <option value="">{labels.sysDefault}</option>
                  {outputDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `${labels.sysDefault} (${d.deviceId.slice(0, 4)})`}
                    </option>
                  ))}
                </select>
              )}
              <select
                value={preferProvider}
                onChange={(e) => setPreferProvider(e.target.value as 'auto' | 'openai' | 'gemini' | 'fallback')}
                className="min-h-[40px] w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 text-xs text-[var(--i2-text)] outline-none"
              >
                <option value="auto">{labels.engineAuto}</option>
                <option value="gemini">{labels.engineGemini}</option>
                <option value="openai">{labels.engineOpenai}</option>
                <option value="fallback">{labels.engineFallback}</option>
              </select>
            </div>
          </section>

          {/* 4. Scene Mode, Presets & Tone */}
          <section className="py-4 space-y-3">
            <h3 className="text-xs font-medium" style={{ color: mutedText }}>
              {isZh ? '场景与语气' : isAr ? 'المشهد والأسلوب' : 'Scene & Tone'}
            </h3>

            <div className="flex flex-wrap gap-1.5">
              {modes.map((m) => {
                const active = mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onSelectMode(m.id);
                      if (m.id === 'live_call') onClose();
                    }}
                    className="min-h-[36px] rounded-lg px-3 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                    style={
                      active
                        ? { background: accentSoft, color: accent }
                        : { color: mutedText, background: 'var(--i2-fill-secondary)' }
                    }
                  >
                    {modeLabel(m)}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px]" style={{ color: mutedText }}>
                {isZh ? '一键场景预设' : isAr ? 'أوضاع سريعة' : 'Quick presets'}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {INTERPRETER_SCENE_PRESETS.map((preset) => {
                  const active = activeScenePresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onApplyPreset(preset)}
                      className="min-h-[34px] rounded-lg border px-2.5 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                      style={
                        active
                          ? { borderColor: accent, background: accentSoft, color: accent }
                          : { borderColor: 'var(--i2-border)', color: mutedText }
                      }
                      title={isZh ? preset.descZh : preset.descEn}
                    >
                      {isZh ? preset.zh : isAr ? preset.ar : preset.en}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5 pt-0.5">
              {(
                [
                  { id: 'natural' as const, label: isZh ? '自然准确' : isAr ? 'طبيعي' : 'Natural' },
                  { id: 'formal' as const, label: isZh ? '正式商务' : isAr ? 'رسمي' : 'Formal' },
                  { id: 'casual' as const, label: isZh ? '日常口语' : isAr ? 'ودي' : 'Casual' },
                ] as const
              ).map((item) => {
                const active = translationTone === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTranslationTone(item.id)}
                    className="min-h-[36px] rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                    style={
                      active
                        ? { borderColor: accent, background: accentSoft, color: accent }
                        : { borderColor: 'var(--i2-border)', color: mutedText }
                    }
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* 5. Custom Terminology Glossary */}
          <section className="py-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-medium" style={{ color: mutedText }}>
                {isZh ? '专属术语锁定' : isAr ? 'مسرد المصطلحات' : 'Custom Glossary'}
              </h3>
              <span className="font-mono text-[11px] tabular-nums" style={{ color: mutedText }}>
                {customGlossary.length}/24
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={glossarySourceInput}
                onChange={(e) => setGlossarySourceInput(e.target.value)}
                placeholder={isZh ? '原文术语' : 'Source'}
                className="min-h-[38px] min-w-0 flex-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 text-xs text-[var(--i2-text)] outline-none"
              />
              <span className="text-xs" style={{ color: mutedText }}>→</span>
              <input
                type="text"
                value={glossaryTargetInput}
                onChange={(e) => setGlossaryTargetInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onAddGlossary();
                  }
                }}
                placeholder={isZh ? '指定译法' : 'Target'}
                className="min-h-[38px] min-w-0 flex-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 text-xs text-[var(--i2-text)] outline-none"
              />
              <button
                type="button"
                onClick={onAddGlossary}
                className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl text-white cursor-pointer"
                style={{ background: accent }}
                aria-label={isZh ? '添加术语' : 'Add term'}
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
            {customGlossary.length > 0 && (
              <div className="divide-y divide-[var(--i2-separator)] pt-1">
                {customGlossary.map((entry) => (
                  <div
                    key={entry.source}
                    className="flex items-center justify-between py-2 text-xs text-[var(--i2-text)]"
                  >
                    <span className="truncate pr-2">
                      {entry.source} <span style={{ color: mutedText }}>→</span> {entry.target}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRemoveGlossary(entry.source)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-red-500 cursor-pointer"
                      aria-label="Remove"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
};
