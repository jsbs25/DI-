import React from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronLeft,
  Laptop,
  Mic,
  Pause,
  Play,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';
import type { InterpreterAudioSource, InterpreterMode } from '../../services/interpreter/types';
import type { AcousticTelemetry } from '../../services/audio/adaptiveSpeechFrontEnd';

export type LecSyncLifecycle = 'idle' | 'connecting' | 'recording' | 'live' | 'paused';

export function formatTimerMMSS(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function getLangFlag(code: string): string {
  const k = (code || '').toLowerCase();
  if (k.startsWith('zh')) return 'ZH';
  if (k.startsWith('en')) return 'EN';
  if (k.startsWith('ar')) return 'AR';
  if (k.startsWith('ja')) return 'JA';
  if (k.startsWith('ko')) return 'KO';
  if (k.startsWith('fr')) return 'FR';
  if (k.startsWith('de')) return 'DE';
  if (k.startsWith('es')) return 'ES';
  if (k.startsWith('ru')) return 'RU';
  if (k.startsWith('tr')) return 'TR';
  if (k.startsWith('pt')) return 'PT';
  if (k.startsWith('it')) return 'IT';
  if (k.startsWith('th')) return 'TH';
  if (k.startsWith('vi')) return 'VI';
  if (k.startsWith('id')) return 'ID';
  if (k.startsWith('hi')) return 'HI';
  if (k === 'auto') return 'AUTO';
  return (code || 'INT').slice(0, 4).toUpperCase();
}

interface LecSyncOrbStageProps {
  theme: 'light' | 'dark';
  mode: InterpreterMode;
  onSelectMode: (mode: InterpreterMode) => void;
  audioSource: InterpreterAudioSource;
  onSelectAudioSource: (source: InterpreterAudioSource) => void;
  myLanguage: string;
  otherLanguage: string;
  myLanguageLabel: string;
  otherLanguageLabel: string;
  onOpenMyLang: () => void;
  onOpenOtherLang: () => void;
  onSwapLanguages: () => void;
  lifecycle: LecSyncLifecycle;
  elapsedSec: number;
  savedBanner: string | { title: string; folderName: string } | null;
  onDismissSavedBanner: () => void;
  onTapOrb: () => void;
  onResumeLive: () => void;
  onEndAndSave: () => void;
  onOpenSettings: () => void;
  onNavigateHome?: () => void;
  degradedNotice?: string | null;
  acousticTelemetry?: AcousticTelemetry | null;
}

const DB_TICKS = [-60, -48, -36, -24, -12, 0];

/**
 * ONE Swiss Precision Acoustic Console (瑞士精密声学同传台)
 * Zero orbs, zero gradients, zero pills, zero AI clichés.
 * Pure architectural paper/carbon grid, calibrated linear dBFS scale, mechanical transport.
 */
export const LecSyncOrbStage: React.FC<LecSyncOrbStageProps> = ({
  theme,
  mode,
  onSelectMode,
  audioSource,
  onSelectAudioSource,
  myLanguage,
  otherLanguage,
  myLanguageLabel,
  otherLanguageLabel,
  onOpenMyLang,
  onOpenOtherLang,
  onSwapLanguages,
  lifecycle,
  elapsedSec,
  savedBanner,
  onDismissSavedBanner,
  onTapOrb,
  onResumeLive,
  onEndAndSave,
  onOpenSettings,
  onNavigateHome,
  degradedNotice,
  acousticTelemetry,
}) => {
  const isDark = theme === 'dark';
  const isLive = lifecycle === 'recording' || lifecycle === 'live';
  const isPaused = lifecycle === 'paused';
  const isConnecting = lifecycle === 'connecting';

  const modeTabs: Array<{ id: InterpreterMode; label: string }> = [
    { id: 'meeting', label: '会议' },
    { id: 'classroom', label: '课堂' },
    { id: 'live_call', label: '共享' },
  ];

  // Calibrated dBFS normalization (-60dB .. 0dB -> 0..1)
  const dbFs = isLive && acousticTelemetry ? acousticTelemetry.dbFs : -60;
  const noiseFloorDb = isLive && acousticTelemetry ? acousticTelemetry.noiseFloorDb : -54;
  const gainDb = isLive && acousticTelemetry ? acousticTelemetry.gainDb : 3.2;
  const speechActive = Boolean(isLive && acousticTelemetry?.speechActive);
  const meterRatio = Math.max(0, Math.min(1, (dbFs + 60) / 60));
  const noiseRatio = Math.max(0, Math.min(1, (noiseFloorDb + 60) / 60));

  const borderCls = isDark ? 'border-[#222226]' : 'border-[#E4E4E0]';
  const surfaceCls = isDark ? 'bg-[#131316]' : 'bg-[#F7F7F5]';
  const mutedCls = isDark ? 'text-[#8A8A8E]' : 'text-[#6B6B68]';
  const inkCls = isDark ? 'text-[#F4F4F0]' : 'text-[#111111]';

  const stateText = isConnecting
    ? '正在建立声学通道'
    : isLive
      ? speechActive
        ? '收音中 · 人声锁定'
        : '收音中 · 轻声待命'
      : isPaused
        ? '已暂停 · 可继续或归档'
        : '待机 · 轻声自适应增益就绪';

  return (
    <div
      className={`relative flex min-h-0 flex-1 flex-col overflow-y-auto select-none ${
        isDark ? 'bg-[#0B0B0C] text-[#F4F4F0]' : 'bg-[#FFFFFF] text-[#111111]'
      }`}
    >
      {/* Top Hairline Control Bar (3-zone architectural row) */}
      <header className={`flex h-14 shrink-0 items-center justify-between gap-4 border-b px-4 sm:px-6 ${borderCls}`}>
        <div className="flex items-center gap-2 shrink-0">
          {onNavigateHome && (
            <button
              type="button"
              onClick={onNavigateHome}
              aria-label="返回主界面"
              className={`flex h-10 w-10 -ml-2 items-center justify-center transition-colors cursor-pointer ${mutedCls} hover:${inkCls}`}
            >
              <ChevronLeft className="h-5 w-5" strokeWidth={1.75} />
            </button>
          )}
          <span className={`text-[15px] font-semibold tracking-tight whitespace-nowrap ${inkCls}`}>
            ONE 声学同传
          </span>
        </div>

        {/* Interactive Source Segmented Switch */}
        <div
          role="group"
          aria-label="声音来源"
          className={`inline-flex items-center border p-0.5 ${borderCls} ${surfaceCls}`}
        >
          <button
            type="button"
            onClick={() => onSelectAudioSource('mic')}
            className={`inline-flex h-8 items-center gap-1.5 px-3 text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
              audioSource === 'mic'
                ? isDark
                  ? 'bg-[#F4F4F0] text-[#0B0B0C]'
                  : 'bg-[#111111] text-[#FFFFFF]'
                : mutedCls
            }`}
          >
            <Mic className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>麦克风</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectAudioSource('system')}
            className={`inline-flex h-8 items-center gap-1.5 px-3 text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
              audioSource === 'system'
                ? isDark
                  ? 'bg-[#F4F4F0] text-[#0B0B0C]'
                  : 'bg-[#111111] text-[#FFFFFF]'
                : mutedCls
            }`}
          >
            <Laptop className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>系统声</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="偏好设置"
          className={`flex h-10 w-10 -mr-2 items-center justify-center transition-colors cursor-pointer ${mutedCls}`}
        >
          <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </header>

      {/* Main Centered Precision Console */}
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-between px-4 py-6 sm:px-8 sm:py-10">
        {/* Notices */}
        <div className="space-y-2">
          {savedBanner && (
            <div className={`flex items-center justify-between gap-3 border px-4 py-2.5 text-[13px] ${borderCls} ${surfaceCls}`}>
              <span className="truncate">
                {typeof savedBanner === 'string' ? savedBanner : `已归档至「${savedBanner.folderName}」 · ${savedBanner.title}`}
              </span>
              <button
                type="button"
                onClick={onDismissSavedBanner}
                aria-label="关闭提示"
                className={`p-1 cursor-pointer ${mutedCls}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {degradedNotice && (
            <div className={`border px-4 py-2 text-[12.5px] ${borderCls} ${mutedCls}`}>
              {degradedNotice}
            </div>
          )}
        </div>

        {/* Center Hero: Mode Switch + Chronometer + Calibrated dBFS Linear Instrument */}
        <section className="my-auto py-4 space-y-8">
          {/* Scene Mode Hairline Tabs */}
          <div className={`flex items-center justify-between border-b pb-3 ${borderCls}`}>
            <div className="flex items-center gap-6" role="tablist" aria-label="同传场景">
              {modeTabs.map((t) => {
                const active = mode === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onSelectMode(t.id)}
                    className={`relative pb-3 -mb-[13px] text-[13.5px] whitespace-nowrap transition-colors cursor-pointer ${
                      active ? `font-semibold ${inkCls}` : `font-normal ${mutedCls}`
                    }`}
                  >
                    {t.label}
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#FF4F00]"
                      />
                    )}
                  </button>
                );
              })}
            </div>
            <span className={`font-mono text-[11px] tabular-nums ${mutedCls}`}>
              单一声线 · 连贯队列
            </span>
          </div>

          {/* Primary Chronometer & Calibrated Status */}
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
            <div>
              <div className={`text-[12px] tracking-wide ${mutedCls}`}>
                {stateText}
              </div>
              <div
                className={`mt-1 font-mono text-[56px] sm:text-[72px] font-normal leading-none tracking-[-0.04em] tabular-nums ${
                  isLive ? 'text-[#FF4F00]' : inkCls
                }`}
              >
                {formatTimerMMSS(elapsedSec)}
              </div>
            </div>

            {/* Real Calibrated Acoustic Metrics (unboxed tabular mono) */}
            <div className={`flex items-center gap-5 font-mono text-[12px] tabular-nums ${mutedCls}`}>
              <div>
                <div className="text-[10.5px]">输入电平</div>
                <div className={`mt-0.5 text-[14px] font-medium ${inkCls}`}>
                  {isLive ? `${dbFs.toFixed(0)} dB` : '-- dB'}
                </div>
              </div>
              <div className={`h-6 w-px ${isDark ? 'bg-[#222226]' : 'bg-[#E4E4E0]'}`} />
              <div>
                <div className="text-[10.5px]">自动增益</div>
                <div className={`mt-0.5 text-[14px] font-medium ${speechActive ? 'text-[#FF4F00]' : inkCls}`}>
                  {isLive ? `+${gainDb.toFixed(1)} dB` : '+3.2 dB'}
                </div>
              </div>
              <div className={`h-6 w-px ${isDark ? 'bg-[#222226]' : 'bg-[#E4E4E0]'}`} />
              <div>
                <div className="text-[10.5px]">环境底噪</div>
                <div className={`mt-0.5 text-[14px] font-medium ${inkCls}`}>
                  {isLive ? `${noiseFloorDb.toFixed(0)} dB` : '-54 dB'}
                </div>
              </div>
            </div>
          </div>

          {/* Calibrated Linear Acoustic Ruler (-60 to 0 dBFS) */}
          <div className="space-y-2">
            <div className={`relative h-12 w-full border ${borderCls} ${surfaceCls} overflow-hidden`}>
              {/* Background Fine Grid Ticks (30 intervals) */}
              <div className="pointer-events-none absolute inset-0 flex justify-between px-0">
                {Array.from({ length: 31 }).map((_, idx) => (
                  <span
                    key={idx}
                    className={`h-full w-px ${
                      idx % 6 === 0
                        ? isDark
                          ? 'bg-[#2E2E34]'
                          : 'bg-[#D6D6D0]'
                        : isDark
                          ? 'bg-[#1C1C20]'
                          : 'bg-[#EBEBE6]'
                    }`}
                  />
                ))}
              </div>

              {/* Adaptive Ambient Noise Floor Hairline Marker */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 bottom-0 w-px bg-[#8A8A8E]/70 transition-transform duration-150"
                style={{ left: `${noiseRatio * 100}%` }}
              />

              {/* Live GPU-Composited Acoustic Level Ribbon */}
              <div
                aria-hidden="true"
                className={`absolute inset-y-2 left-0 right-0 origin-left transition-transform duration-75 ${
                  speechActive
                    ? 'bg-[#FF4F00]'
                    : isLive
                      ? isDark
                        ? 'bg-[#F4F4F0]/80'
                        : 'bg-[#111111]/80'
                      : isDark
                        ? 'bg-[#2A2A30]'
                        : 'bg-[#D8D8D2]'
                }`}
                style={{
                  transform: `scaleX(${isLive ? Math.max(0.015, meterRatio) : 0.008})`,
                }}
              />
            </div>

            {/* Scale Numerals */}
            <div className={`flex justify-between font-mono text-[10.5px] tabular-nums ${mutedCls}`}>
              {DB_TICKS.map((tick) => (
                <span key={tick}>{tick === 0 ? '0 dB' : tick}</span>
              ))}
            </div>
          </div>

          {/* Tactile Mechanical Transport Controls */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2">
            {isPaused ? (
              <>
                <button
                  type="button"
                  onClick={onResumeLive}
                  className="inline-flex h-13 flex-1 items-center justify-center gap-2.5 bg-[#FF4F00] px-6 text-[14.5px] font-semibold text-white transition-opacity hover:opacity-92 active:scale-[0.99] cursor-pointer"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>继续实时听译</span>
                </button>
                <button
                  type="button"
                  onClick={onEndAndSave}
                  className={`inline-flex h-13 sm:w-44 items-center justify-center gap-2 border px-5 text-[14px] font-medium transition-colors cursor-pointer ${borderCls} ${inkCls} hover:${surfaceCls}`}
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>结束并归档</span>
                </button>
              </>
            ) : isLive ? (
              <>
                <button
                  type="button"
                  onClick={onTapOrb}
                  className="inline-flex h-13 flex-1 items-center justify-center gap-2.5 bg-[#FF4F00] px-6 text-[14.5px] font-semibold text-white transition-opacity hover:opacity-92 active:scale-[0.99] cursor-pointer"
                >
                  <Pause className="h-4 w-4 fill-current" />
                  <span>进入实录 / 暂停</span>
                </button>
                <button
                  type="button"
                  onClick={onEndAndSave}
                  className={`inline-flex h-13 sm:w-44 items-center justify-center gap-2 border px-5 text-[14px] font-medium transition-colors cursor-pointer ${borderCls} ${inkCls} hover:${surfaceCls}`}
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>结束并归档</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={isConnecting}
                onClick={onTapOrb}
                className={`inline-flex h-14 w-full items-center justify-center gap-3 px-6 text-[15px] font-semibold transition-all active:scale-[0.99] disabled:opacity-60 cursor-pointer ${
                  isDark
                    ? 'bg-[#F4F4F0] text-[#0B0B0C] hover:bg-white'
                    : 'bg-[#111111] text-[#FFFFFF] hover:bg-[#222222]'
                }`}
              >
                <span className="h-2.5 w-2.5 bg-[#FF4F00]" aria-hidden="true" />
                <span>{isConnecting ? '正在启动声学引擎…' : '开始实时听译'}</span>
              </button>
            )}
          </div>
        </section>

        {/* Bottom Architectural Language Pair Rail */}
        <section
          aria-label="语言配置"
          className={`grid grid-cols-[1fr_auto_1fr] items-stretch border ${borderCls} ${surfaceCls}`}
        >
          <button
            type="button"
            onClick={onOpenOtherLang}
            className="flex min-h-[60px] flex-col justify-center px-4 py-2.5 text-left transition-colors cursor-pointer"
          >
            <span className={`font-mono text-[10.5px] uppercase tracking-wider ${mutedCls}`}>
              对方语音 · {getLangFlag(otherLanguage)}
            </span>
            <span className={`mt-0.5 flex items-center gap-1.5 text-[14.5px] font-semibold truncate ${inkCls}`}>
              <span className="truncate">{otherLanguageLabel}</span>
              <ChevronDown className={`h-3.5 w-3.5 shrink-0 ${mutedCls}`} />
            </span>
          </button>

          <button
            type="button"
            onClick={onSwapLanguages}
            aria-label="互换源语言与目标语言"
            className={`flex w-12 items-center justify-center border-x transition-colors cursor-pointer ${borderCls} ${mutedCls} hover:text-[#FF4F00]`}
          >
            <ArrowLeftRight className="h-4 w-4" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={onOpenMyLang}
            className="flex min-h-[60px] flex-col justify-center px-4 py-2.5 text-right transition-colors cursor-pointer"
          >
            <span className={`font-mono text-[10.5px] uppercase tracking-wider ${mutedCls}`}>
              译成 · {getLangFlag(myLanguage)}
            </span>
            <span className={`mt-0.5 flex items-center justify-end gap-1.5 text-[14.5px] font-semibold truncate ${inkCls}`}>
              <span className="truncate">{myLanguageLabel}</span>
              <ChevronDown className={`h-3.5 w-3.5 shrink-0 ${mutedCls}`} />
            </span>
          </button>
        </section>
      </main>
    </div>
  );
};
