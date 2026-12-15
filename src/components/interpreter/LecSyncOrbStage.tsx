import React from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  FileText,
  Mic,
  Play,
  SlidersHorizontal,
  Square,
  Users,
  X,
} from 'lucide-react';
import type { InterpreterAudioSource, InterpreterMode } from '../../services/interpreter/types';

export function formatTimerMMSS(sec: number): string {
  const safe = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export interface LecSyncModeOption {
  id: InterpreterMode;
  label: string;
  subtitle: string;
}

export const LECSYNC_MODES: LecSyncModeOption[] = [
  {
    id: 'meeting',
    label: '会议纪要',
    subtitle: '恒定声线顺畅连译，自动沉淀结论与待办',
  },
  {
    id: 'classroom',
    label: '课堂听讲',
    subtitle: '自然流式同传不卡顿，随时向问思 AI 拆解难点',
  },
  {
    id: 'live_call',
    label: '多人共享',
    subtitle: '跨设备扫码同步双语实录，多方交流一镜联通',
  },
];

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
  lifecycle: 'idle' | 'connecting' | 'recording' | 'paused';
  elapsedSec: number;
  savedBanner: string | null;
  onDismissSavedBanner: () => void;
  onTapOrb: () => void;
  onResumeLive: () => void;
  onEndAndSave: () => void;
  onOpenSettings: () => void;
  onNavigateHome?: () => void;
  degradedNotice?: string | null;
}

/**
 * ONE 原创启动台 — 东方留白 × 地球星环声纹仪 × 朱砂印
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
}) => {
  const isDark = theme === 'dark';
  const activeModeObj =
    LECSYNC_MODES.find((m) => m.id === mode) ||
    (mode === 'language_learning'
      ? LECSYNC_MODES[1]
      : mode === 'face_to_face'
        ? LECSYNC_MODES[2]
        : LECSYNC_MODES[1]);

  const isPaused = lifecycle === 'paused';
  const isRecording = lifecycle === 'recording';
  const isConnecting = lifecycle === 'connecting';

  const sealColor = isDark ? '#E0684A' : '#D9553B';
  const jadeColor = isDark ? '#7FA372' : '#62855A';

  const renderCenterGlyph = () => {
    const cls = isPaused
      ? 'h-11 w-11 text-[#D9553B] dark:text-[#F48C72]'
      : isRecording
        ? 'h-11 w-11 text-[#62855A] dark:text-[#8FB882]'
        : isDark
          ? 'h-11 w-11 text-[#F5F3EE]'
          : 'h-11 w-11 text-[#1C1A17]';

    if (isPaused) return <Mic className={cls} strokeWidth={1.7} />;
    if (activeModeObj.id === 'meeting') return <FileText className={cls} strokeWidth={1.65} />;
    if (activeModeObj.id === 'live_call') return <Users className={cls} strokeWidth={1.65} />;
    return <BookOpen className={cls} strokeWidth={1.65} />;
  };

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-2 pb-6 select-none"
      style={{
        background: isDark
          ? 'radial-gradient(ellipse 85% 48% at 50% 0%, rgba(224,104,74,0.08), transparent 64%), #0C0B0F'
          : 'radial-gradient(ellipse 85% 48% at 50% 0%, rgba(217,85,59,0.055), transparent 64%), #FAF8F4',
      }}
    >
      {/* Top Editorial Bar: Home + ONE Cinnabar Seal Brand | 麦克风 · 系统声音 + Settings */}
      <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-2 py-1">
        <div className="flex items-center gap-2">
          {onNavigateHome && (
            <button
              type="button"
              onClick={onNavigateHome}
              aria-label="返回主页"
              title="返回主页"
              className={`flex h-11 w-11 items-center justify-center rounded-full transition active:scale-95 cursor-pointer ${
                isDark
                  ? 'text-[#F5F3EE]/80 hover:bg-white/10'
                  : 'text-[#1C1A17]/80 hover:bg-[#1C1A17]/5'
              }`}
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}
          <div className="flex items-center gap-2">
            <span
              className="inline-flex h-6 w-6 items-center justify-center rounded-[7px] text-[10px] font-bold tracking-tighter text-white shadow-sm"
              style={{ backgroundColor: sealColor }}
              aria-hidden="true"
            >
              一
            </span>
            <span
              className={`text-[15px] font-semibold tracking-[0.04em] ${
                isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'
              }`}
            >
              ONE 同传
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Warm Frosted Glass Audio Source Switcher */}
          <div
            className={`inline-flex items-center rounded-full p-0.5 text-[12.5px] font-medium transition border ${
              isDark
                ? 'bg-white/[0.05] border-white/12'
                : 'bg-[#F1ECE2]/90 border-[#E5DDD0]'
            }`}
            role="tablist"
            aria-label="音源切换"
          >
            <button
              type="button"
              role="tab"
              aria-selected={audioSource === 'mic'}
              onClick={() => onSelectAudioSource('mic')}
              className={`min-h-[34px] rounded-full px-3 transition cursor-pointer ${
                audioSource === 'mic'
                  ? isDark
                    ? 'bg-[#26232D] text-[#F5F3EE] shadow-sm'
                    : 'bg-white text-[#1C1A17] shadow-[0_1px_4px_rgba(28,26,23,0.08)]'
                  : isDark
                    ? 'text-[#F5F3EE]/55 hover:text-[#F5F3EE]/85'
                    : 'text-[#6E6552] hover:text-[#1C1A17]'
              }`}
            >
              麦克风
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={audioSource === 'system'}
              onClick={() => onSelectAudioSource('system')}
              className={`min-h-[34px] rounded-full px-3 transition cursor-pointer ${
                audioSource === 'system'
                  ? isDark
                    ? 'bg-[#26232D] text-[#F5F3EE] shadow-sm'
                    : 'bg-white text-[#1C1A17] shadow-[0_1px_4px_rgba(28,26,23,0.08)]'
                  : isDark
                    ? 'text-[#F5F3EE]/55 hover:text-[#F5F3EE]/85'
                    : 'text-[#6E6552] hover:text-[#1C1A17]'
              }`}
            >
              系统声音
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="同传偏好"
            title="同传偏好"
            className={`flex h-10 w-10 items-center justify-center rounded-full transition active:scale-95 cursor-pointer ${
              isDark
                ? 'text-[#F5F3EE]/75 hover:bg-white/10'
                : 'text-[#6E6552] hover:bg-[#1C1A17]/5'
            }`}
          >
            <SlidersHorizontal className="h-[18px] w-[18px]" />
          </button>
        </div>
      </div>

      {/* Dismissible Saved Notice Banner */}
      {savedBanner && (
        <div className="mx-auto mt-2.5 w-full max-w-md animate-in fade-in slide-in-from-top-2 duration-200">
          <div
            className={`flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-[13.5px] border backdrop-blur-md ${
              isDark
                ? 'bg-[#17161E]/92 border-white/12 text-[#F5F3EE] shadow-lg'
                : 'bg-white/92 border-[#E6DFD3] text-[#1C1A17] shadow-[0_8px_24px_rgba(28,26,23,0.06)]'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <CheckCircle2 className="h-[18px] w-[18px] shrink-0" style={{ color: jadeColor }} />
              <span className="truncate font-medium">{savedBanner}</span>
            </div>
            <button
              type="button"
              onClick={onDismissSavedBanner}
              aria-label="关闭提示"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#8A8172] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {degradedNotice && (
        <div className="mx-auto mt-2 w-full max-w-md">
          <div
            className={`rounded-xl px-3.5 py-2 text-xs border ${
              isDark
                ? 'bg-amber-950/35 border-amber-800/40 text-amber-200'
                : 'bg-[#FBF3E4] border-[#E8D5B5] text-[#7A541E]'
            }`}
          >
            {degradedNotice}
          </div>
        </div>
      )}

      {/* Center Stage: Original ONE 地球星环 · 声纹仪 */}
      <div className="mx-auto my-auto flex w-full max-w-xl flex-col items-center justify-center py-5">
        <div className="relative flex h-60 w-60 sm:h-64 sm:w-64 items-center justify-center">
          {/* Outer Planetary Orbit Ring SVG (Unmistakably EARTH ONE) */}
          <svg
            viewBox="0 0 260 260"
            className={`pointer-events-none absolute inset-0 h-full w-full ${
              isRecording ? 'animate-[spin_18s_linear_infinite]' : 'animate-[spin_42s_linear_infinite]'
            }`}
            aria-hidden="true"
          >
            {/* Tilted Orbital Ellipse 1 */}
            <ellipse
              cx="130"
              cy="130"
              rx="116"
              ry="72"
              transform="rotate(-24 130 130)"
              fill="none"
              stroke={isPaused ? sealColor : isRecording ? jadeColor : isDark ? 'rgba(245,243,238,0.22)' : 'rgba(110,101,82,0.24)'}
              strokeWidth="1.15"
              strokeDasharray="4 6"
            />
            {/* Tilted Orbital Ellipse 2 */}
            <ellipse
              cx="130"
              cy="130"
              rx="108"
              ry="108"
              fill="none"
              stroke={isPaused ? 'rgba(217,85,59,0.22)' : isRecording ? 'rgba(98,133,90,0.28)' : isDark ? 'rgba(245,243,238,0.12)' : 'rgba(110,101,82,0.14)'}
              strokeWidth="1"
            />
            {/* Orbiting Cinnabar / Jade Planet Node */}
            <circle
              cx="236"
              cy="84"
              r="4.5"
              fill={isRecording ? jadeColor : sealColor}
            />
          </svg>

          {/* Soft Atmospheric Halo Behind Globe */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute h-44 w-44 rounded-full blur-2xl transition-all duration-500 ${
              isRecording ? 'animate-pulse' : ''
            }`}
            style={{
              background: isPaused
                ? 'radial-gradient(circle, rgba(217,85,59,0.28) 0%, transparent 72%)'
                : isRecording
                  ? 'radial-gradient(circle, rgba(98,133,90,0.28) 0%, transparent 72%)'
                  : isDark
                    ? 'radial-gradient(circle, rgba(224,104,74,0.16) 0%, rgba(194,163,107,0.10) 50%, transparent 72%)'
                    : 'radial-gradient(circle, rgba(194,163,107,0.24) 0%, rgba(217,85,59,0.12) 55%, transparent 74%)',
            }}
          />

          {/* Main Interactive ONE Globe Core */}
          <button
            type="button"
            onClick={isPaused ? onResumeLive : onTapOrb}
            disabled={isConnecting}
            aria-label={
              isPaused
                ? '继续自然连译'
                : isRecording
                  ? '返回实时双语实录'
                  : `开启${activeModeObj.label}`
            }
            className={`group relative flex h-44 w-44 sm:h-48 sm:w-48 items-center justify-center overflow-hidden rounded-full transition-transform duration-300 active:scale-[0.96] hover:scale-[1.02] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D9553B]/50 ${
              isConnecting ? 'animate-pulse opacity-90' : ''
            }`}
            style={{
              background: isPaused
                ? isDark
                  ? 'radial-gradient(circle at 38% 32%, rgba(244,140,114,0.28), rgba(217,85,59,0.16) 52%, rgba(20,18,24,0.92) 100%)'
                  : 'radial-gradient(circle at 38% 32%, #FFFFFF 0%, #FDF1EE 48%, #F8DCD5 100%)'
                : isRecording
                  ? isDark
                    ? 'radial-gradient(circle at 38% 32%, rgba(127,163,114,0.28), rgba(98,133,90,0.14) 54%, rgba(20,18,24,0.92) 100%)'
                    : 'radial-gradient(circle at 38% 32%, #FFFFFF 0%, #F1F6EE 50%, #DDE9D8 100%)'
                  : isDark
                    ? 'radial-gradient(circle at 36% 30%, rgba(255,255,255,0.14), rgba(255,255,255,0.05) 52%, rgba(18,17,22,0.92) 100%)'
                    : 'radial-gradient(circle at 36% 30%, #FFFFFF 0%, #F7F3EB 58%, #EAE2D3 100%)',
              border: isPaused
                ? `1.5px solid ${isDark ? 'rgba(224,104,74,0.55)' : 'rgba(217,85,59,0.42)'}`
                : isRecording
                  ? `1.5px solid ${isDark ? 'rgba(127,163,114,0.55)' : 'rgba(98,133,90,0.45)'}`
                  : `1.5px solid ${isDark ? 'rgba(255,255,255,0.18)' : 'rgba(178,165,142,0.42)'}`,
              boxShadow: isDark
                ? '0 22px 54px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.22)'
                : '0 20px 48px rgba(43,38,32,0.09), inset 0 2px 0 rgba(255,255,255,0.95)',
            }}
          >
            {/* Subtle Engraved Globe Latitude / Longitude Meridians */}
            <svg
              viewBox="0 0 180 180"
              className="pointer-events-none absolute inset-0 h-full w-full"
              aria-hidden="true"
            >
              <ellipse
                cx="90"
                cy="90"
                rx="44"
                ry="86"
                fill="none"
                stroke={isDark ? 'rgba(245,243,238,0.08)' : 'rgba(110,101,82,0.12)'}
                strokeWidth="1"
              />
              <ellipse
                cx="90"
                cy="90"
                rx="86"
                ry="34"
                fill="none"
                stroke={isDark ? 'rgba(245,243,238,0.08)' : 'rgba(110,101,82,0.12)'}
                strokeWidth="1"
              />
              <line
                x1="90"
                y1="4"
                x2="90"
                y2="176"
                stroke={isDark ? 'rgba(245,243,238,0.06)' : 'rgba(110,101,82,0.08)'}
                strokeWidth="1"
              />
            </svg>

            {/* Center Glyph + Restrained Cinnabar Horizon Dot */}
            <div className="relative flex flex-col items-center justify-center transition-transform duration-300 group-hover:scale-105">
              {renderCenterGlyph()}
              <span
                className="mt-2.5 text-[11px] font-medium tracking-[0.14em]"
                style={{
                  color: isPaused
                    ? sealColor
                    : isRecording
                      ? jadeColor
                      : isDark
                        ? 'rgba(245,243,238,0.58)'
                        : '#6E6552',
                }}
              >
                {isPaused ? '已暂停' : isRecording ? '连译中' : isConnecting ? '连接中' : '轻点聆听'}
              </span>
            </div>
          </button>
        </div>

        {/* State-Specific Details Below Star-Ring */}
        {isPaused ? (
          <div className="mt-5 flex flex-col items-center text-center">
            <div
              className={`flex items-center gap-2 text-[16px] font-semibold tracking-tight ${
                isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'
              }`}
            >
              <span>{activeModeObj.label}</span>
              <span className="text-[#9E9484]">·</span>
              <span>已暂停</span>
            </div>
            <div
              className="mt-2 font-mono text-[32px] font-bold tracking-wider tabular-nums"
              style={{ color: sealColor }}
            >
              {formatTimerMMSS(elapsedSec)}
            </div>
            <p className={`mt-1.5 text-[13.5px] ${isDark ? 'text-[#F5F3EE]/55' : 'text-[#6E6552]'}`}>
              轻点星环继续自然连译 · 原声线保持不变
            </p>
            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                onClick={onResumeLive}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full px-6 text-[14px] font-medium text-white shadow-sm transition active:scale-[0.98] cursor-pointer"
                style={{ backgroundColor: sealColor }}
              >
                <Play className="h-4 w-4 fill-current" />
                <span>继续连译</span>
              </button>
              <button
                type="button"
                onClick={onEndAndSave}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 text-[14px] font-medium transition active:scale-[0.98] cursor-pointer border ${
                  isDark
                    ? 'bg-white/[0.06] border-white/14 text-[#F5F3EE] hover:bg-white/10'
                    : 'bg-white border-[#E4DCD0] text-[#1C1A17] hover:bg-[#F3EFE8]'
                }`}
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>结束并归档</span>
              </button>
            </div>
          </div>
        ) : isRecording ? (
          <div className="mt-5 flex flex-col items-center text-center">
            <div
              className={`flex items-center gap-2 text-[16px] font-semibold ${
                isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'
              }`}
            >
              <span className="h-2 w-2 rounded-full animate-pulse" style={{ backgroundColor: jadeColor }} />
              <span>{activeModeObj.label}</span>
              <span className="text-[#9E9484]">·</span>
              <span>恒定声线自然连译中</span>
            </div>
            <div
              className="mt-2 font-mono text-[32px] font-bold tracking-wider tabular-nums"
              style={{ color: jadeColor }}
            >
              {formatTimerMMSS(elapsedSec)}
            </div>
            <p className={`mt-1.5 text-[13.5px] ${isDark ? 'text-[#F5F3EE]/55' : 'text-[#6E6552]'}`}>
              轻点星环回到实时双语实录
            </p>
            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                onClick={onTapOrb}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full px-6 text-[14px] font-medium text-white shadow-sm transition active:scale-[0.98] cursor-pointer"
                style={{ backgroundColor: jadeColor }}
              >
                <span>返回实时实录</span>
              </button>
              <button
                type="button"
                onClick={onEndAndSave}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 text-[14px] font-medium transition active:scale-[0.98] cursor-pointer border ${
                  isDark
                    ? 'bg-white/[0.06] border-white/14 text-[#F5F3EE] hover:bg-white/10'
                    : 'bg-white border-[#E4DCD0] text-[#1C1A17] hover:bg-[#F3EFE8]'
                }`}
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>结束并归档</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Oriental Editorial Mode Switcher with Cinnabar Hairline Brush Mark */}
            <div className="mt-6 flex items-center justify-center gap-8 sm:gap-11">
              {LECSYNC_MODES.map((item) => {
                const isActive = activeModeObj.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectMode(item.id)}
                    className={`relative flex min-h-[44px] flex-col items-center justify-center px-1 transition cursor-pointer ${
                      isActive
                        ? isDark
                          ? 'text-[#F5F3EE] text-[17px] font-semibold'
                          : 'text-[#1C1A17] text-[17px] font-semibold'
                        : isDark
                          ? 'text-[#F5F3EE]/42 hover:text-[#F5F3EE]/72 text-[15.5px] font-normal'
                          : 'text-[#8A8172] hover:text-[#1C1A17] text-[15.5px] font-normal'
                    }`}
                  >
                    <span>{item.label}</span>
                    <span
                      aria-hidden="true"
                      className="mt-1.5 h-[2.5px] rounded-full transition-all duration-200"
                      style={{
                        width: isActive ? '18px' : '0px',
                        opacity: isActive ? 1 : 0,
                        backgroundColor: sealColor,
                      }}
                    />
                  </button>
                );
              })}
            </div>

            <p
              className={`mt-2 max-w-sm text-center text-[13.5px] leading-relaxed ${
                isDark ? 'text-[#F5F3EE]/58' : 'text-[#6E6552]'
              }`}
            >
              {isConnecting ? '正在连通恒定声线同传通道…' : activeModeObj.subtitle}
            </p>

            {/* Original ONE Frosted Bilingual Capsule Bar (No Copied Flag Card!) */}
            <div className="mt-7 w-full max-w-[430px]">
              <div
                className={`grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 rounded-full p-2 transition border backdrop-blur-md ${
                  isDark
                    ? 'bg-white/[0.045] border-white/12 shadow-[0_14px_34px_rgba(0,0,0,0.38)]'
                    : 'bg-white/88 border-[#E6DFD3] shadow-[0_10px_30px_rgba(43,38,32,0.055)]'
                }`}
              >
                <button
                  type="button"
                  onClick={onOpenMyLang}
                  className={`group flex min-w-0 items-center justify-between gap-2 rounded-full px-3.5 py-2 text-left transition cursor-pointer ${
                    isDark ? 'hover:bg-white/[0.06]' : 'hover:bg-[#F5F1E8]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className={`text-[10.5px] tracking-wider ${isDark ? 'text-[#F5F3EE]/45' : 'text-[#8A8172]'}`}>
                      对话主语 · {myLanguage.toUpperCase()}
                    </div>
                    <div
                      className={`mt-0.5 truncate text-[15px] font-semibold ${
                        isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'
                      }`}
                    >
                      {myLanguageLabel}
                    </div>
                  </div>
                  <ChevronDown className="h-4 w-4 shrink-0 text-[#9E9484]" />
                </button>

                <button
                  type="button"
                  onClick={onSwapLanguages}
                  aria-label="互换双向语言"
                  title="互换双向语言"
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition active:scale-90 cursor-pointer border ${
                    isDark
                      ? 'bg-white/[0.06] border-white/12 text-[#F5F3EE]/85 hover:bg-white/12'
                      : 'bg-[#FAF8F4] border-[#E6DFD3] text-[#1C1A17] hover:bg-[#F0EAE0]'
                  }`}
                >
                  <ArrowLeftRight className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={onOpenOtherLang}
                  className={`group flex min-w-0 items-center justify-between gap-2 rounded-full px-3.5 py-2 text-left transition cursor-pointer ${
                    isDark ? 'hover:bg-white/[0.06]' : 'hover:bg-[#F5F1E8]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className={`text-[10.5px] tracking-wider ${isDark ? 'text-[#F5F3EE]/45' : 'text-[#8A8172]'}`}>
                      双向译语 · {otherLanguage.toUpperCase()}
                    </div>
                    <div
                      className={`mt-0.5 truncate text-[15px] font-semibold ${
                        isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'
                      }`}
                    >
                      {otherLanguageLabel}
                    </div>
                  </div>
                  <ChevronDown className="h-4 w-4 shrink-0 text-[#9E9484]" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
