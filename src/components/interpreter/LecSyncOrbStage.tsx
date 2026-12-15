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

export const LANG_FLAG_EMOJI: Record<string, string> = {
  zh: '🇨🇳',
  'zh-tw': '🇹🇼',
  yue: '🇭🇰',
  en: '🇺🇸',
  ar: '🇸🇦',
  ja: '🇯🇵',
  ko: '🇰🇷',
  fr: '🇫🇷',
  es: '🇪🇸',
  de: '🇩🇪',
  ru: '🇷🇺',
  pt: '🇧🇷',
  it: '🇮🇹',
  hi: '🇮🇳',
  ur: '🇵🇰',
  tr: '🇹🇷',
  vi: '🇻🇳',
  th: '🇹🇭',
  id: '🇮🇩',
  ms: '🇲🇾',
  nl: '🇳🇱',
  pl: '🇵🇱',
  uk: '🇺🇦',
  el: '🇬🇷',
  he: '🇮🇱',
  fa: '🇮🇷',
  sv: '🇸🇪',
  no: '🇳🇴',
  da: '🇩🇰',
  fi: '🇫🇮',
  cs: '🇨🇿',
  ro: '🇷🇴',
  hu: '🇭🇺',
  bn: '🇧🇩',
  fil: '🇵🇭',
  sw: '🇰🇪',
};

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
    label: '会议速记',
    subtitle: '自动区分发言人并提炼会议结论与待办事项',
  },
  {
    id: 'classroom',
    label: '上课听讲',
    subtitle: '极速翻译并实时整理要点，随时问 AI 回答',
  },
  {
    id: 'live_call',
    label: '多人共享',
    subtitle: '一键扫码共享实时双语字幕，跨设备同步听译',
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

  const myFlag = LANG_FLAG_EMOJI[myLanguage] || '🌐';
  const otherFlag = LANG_FLAG_EMOJI[otherLanguage] || '🌐';

  const renderModeIcon = () => {
    if (isPaused) {
      return <Mic className="h-14 w-14 text-white drop-shadow-[0_2px_10px_rgba(255,255,255,0.45)]" strokeWidth={1.9} />;
    }
    if (activeModeObj.id === 'meeting') {
      return <FileText className="h-14 w-14 text-white drop-shadow-[0_2px_10px_rgba(255,255,255,0.45)]" strokeWidth={1.8} />;
    }
    if (activeModeObj.id === 'live_call') {
      return <Users className="h-14 w-14 text-white drop-shadow-[0_2px_10px_rgba(255,255,255,0.45)]" strokeWidth={1.8} />;
    }
    return <BookOpen className="h-14 w-14 text-white drop-shadow-[0_2px_10px_rgba(255,255,255,0.45)]" strokeWidth={1.8} />;
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-2 pb-6 select-none">
      {/* Top Bar: Home + Settings on left | 麦克风 / 系统声音 segmented control on right */}
      <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-2 py-1">
        <div className="flex items-center gap-1">
          {onNavigateHome && (
            <button
              type="button"
              onClick={onNavigateHome}
              aria-label="返回主页"
              title="返回主页"
              className={`flex h-11 w-11 items-center justify-center rounded-full transition active:scale-95 cursor-pointer ${
                isDark
                  ? 'text-slate-300 hover:bg-white/10'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="翻译设置"
            title="翻译设置"
            className={`flex h-11 w-11 items-center justify-center rounded-full transition active:scale-95 cursor-pointer ${
              isDark
                ? 'text-slate-300 hover:bg-white/10'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <SlidersHorizontal className="h-[19px] w-[19px]" />
          </button>
        </div>

        {/* 麦克风 | 系统声音 segmented toggle */}
        <div
          className={`inline-flex items-center rounded-full p-1 text-[13px] font-medium transition ${
            isDark
              ? 'bg-slate-800/90 border border-slate-700/80'
              : 'bg-slate-100/95 border border-slate-200/70'
          }`}
          role="tablist"
          aria-label="音源选择"
        >
          <button
            type="button"
            role="tab"
            aria-selected={audioSource === 'mic'}
            onClick={() => onSelectAudioSource('mic')}
            className={`min-h-[34px] rounded-full px-3.5 transition cursor-pointer ${
              audioSource === 'mic'
                ? isDark
                  ? 'bg-slate-700 text-white shadow-sm'
                  : 'bg-white text-slate-900 shadow-[0_1px_4px_rgba(15,23,42,0.08)]'
                : isDark
                  ? 'text-slate-400 hover:text-slate-200'
                  : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            麦克风
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={audioSource === 'system'}
            onClick={() => onSelectAudioSource('system')}
            className={`min-h-[34px] rounded-full px-3.5 transition cursor-pointer ${
              audioSource === 'system'
                ? isDark
                  ? 'bg-slate-700 text-white shadow-sm'
                  : 'bg-white text-slate-900 shadow-[0_1px_4px_rgba(15,23,42,0.08)]'
                : isDark
                  ? 'text-slate-400 hover:text-slate-200'
                  : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            系统声音
          </button>
        </div>
      </div>

      {/* Dismissible Saved Toast Banner (exact LecSync green check bar) */}
      {savedBanner && (
        <div className="mx-auto mt-2 w-full max-w-md animate-in fade-in slide-in-from-top-2 duration-200">
          <div
            className={`flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-[14px] ${
              isDark
                ? 'bg-[#161F2E] border border-slate-700/80 text-slate-100 shadow-lg'
                : 'bg-white border border-slate-100 text-slate-900 shadow-[0_8px_28px_rgba(15,23,42,0.07)]'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <CheckCircle2 className="h-[18px] w-[18px] shrink-0 text-emerald-500" />
              <span className="truncate font-medium">{savedBanner}</span>
            </div>
            <button
              type="button"
              onClick={onDismissSavedBanner}
              aria-label="关闭提示"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {degradedNotice && (
        <div className="mx-auto mt-2 w-full max-w-md">
          <div
            className={`rounded-xl px-3.5 py-2 text-xs ${
              isDark
                ? 'bg-amber-950/40 border border-amber-800/50 text-amber-200'
                : 'bg-amber-50 border border-amber-200 text-amber-800'
            }`}
          >
            {degradedNotice}
          </div>
        </div>
      )}

      {/* Center Stage: Translucent Glowing Orb + Mode/Pause Controls */}
      <div className="mx-auto my-auto flex w-full max-w-xl flex-col items-center justify-center py-6">
        {/* Interactive Orb Button */}
        <div className="relative flex items-center justify-center">
          {/* Soft Outer Ambient Halo */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute -inset-5 rounded-full blur-2xl transition-all duration-500 ${
              isPaused
                ? isDark
                  ? 'bg-rose-500/25 opacity-90'
                  : 'bg-rose-400/20 opacity-85'
                : isRecording
                  ? 'bg-sky-500/30 opacity-100 animate-pulse'
                  : isDark
                    ? 'bg-blue-500/25 opacity-80'
                    : 'bg-sky-400/22 opacity-80'
            }`}
          />
          <button
            type="button"
            onClick={isPaused ? onResumeLive : onTapOrb}
            disabled={isConnecting}
            aria-label={
              isPaused
                ? '继续实时转录'
                : isRecording
                  ? '返回实时转录'
                  : `开始${activeModeObj.label}`
            }
            className={`group relative flex h-44 w-44 sm:h-48 sm:w-48 items-center justify-center rounded-full transition-transform duration-300 active:scale-[0.96] hover:scale-[1.02] cursor-pointer focus:outline-none focus-visible:ring-4 focus-visible:ring-blue-400/50 ${
              isConnecting ? 'animate-pulse opacity-90' : ''
            }`}
            style={{
              background: isPaused
                ? isDark
                  ? 'radial-gradient(circle at 46% 40%, #FFC2C7 0%, #F46B76 36%, #E13D4C 74%, #F28B95 100%)'
                  : 'radial-gradient(circle at 46% 38%, #FFF0F2 0%, #F8A5AE 32%, #EB5864 70%, #F59DA6 100%)'
                : isDark
                  ? 'radial-gradient(circle at 46% 40%, #DBEAFE 0%, #7BB4FF 34%, #3B82F6 74%, #82B9FF 100%)'
                  : 'radial-gradient(circle at 46% 38%, #FFFFFF 0%, #CFE4FF 34%, #7BB3FF 72%, #A9CEFF 100%)',
              boxShadow: isPaused
                ? isDark
                  ? 'inset 0 -10px 24px rgba(190,18,60,0.45), inset 0 8px 20px rgba(255,255,255,0.45), 0 18px 42px rgba(239,68,68,0.32)'
                  : 'inset 0 -12px 26px rgba(225,29,72,0.34), inset 0 10px 24px rgba(255,255,255,0.75), 0 16px 38px rgba(239,68,68,0.22)'
                : isDark
                  ? 'inset 0 -10px 24px rgba(37,99,235,0.45), inset 0 8px 20px rgba(255,255,255,0.5), 0 18px 42px rgba(59,130,246,0.34)'
                  : 'inset 0 -12px 28px rgba(59,130,246,0.34), inset 0 10px 24px rgba(255,255,255,0.85), 0 16px 38px rgba(59,130,246,0.22)',
            }}
          >
            <div className="transition-transform duration-300 group-hover:scale-105">
              {renderModeIcon()}
            </div>
          </button>
        </div>

        {/* State-specific Caption & Controls Below Orb */}
        {isPaused ? (
          <div className="mt-8 flex flex-col items-center text-center">
            <div
              className={`flex items-center gap-2 text-[17px] font-semibold tracking-tight ${
                isDark ? 'text-slate-100' : 'text-slate-900'
              }`}
            >
              <span>{activeModeObj.label}</span>
              <span className="text-slate-400">·</span>
              <span>已暂停</span>
            </div>
            <div className="mt-2 font-mono text-[32px] font-bold tracking-wider tabular-nums text-[#E54D58]">
              {formatTimerMMSS(elapsedSec)}
            </div>
            <p className={`mt-2 text-[14px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              轻点红色圆球返回实时转录
            </p>
            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                onClick={onResumeLive}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#3B82F6] px-5 text-[14px] font-medium text-white shadow-sm transition hover:bg-[#2563EB] active:scale-[0.98] cursor-pointer"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>继续转录</span>
              </button>
              <button
                type="button"
                onClick={onEndAndSave}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 text-[14px] font-medium transition active:scale-[0.98] cursor-pointer ${
                  isDark
                    ? 'bg-slate-800 text-slate-100 border border-slate-700 hover:bg-slate-700'
                    : 'bg-slate-100 text-slate-800 hover:bg-slate-200/80'
                }`}
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>结束并保存</span>
              </button>
            </div>
          </div>
        ) : isRecording ? (
          <div className="mt-8 flex flex-col items-center text-center">
            <div
              className={`flex items-center gap-2 text-[17px] font-semibold ${
                isDark ? 'text-slate-100' : 'text-slate-900'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
              <span>{activeModeObj.label}</span>
              <span className="text-slate-400">·</span>
              <span>正在录音</span>
            </div>
            <div className="mt-2 font-mono text-[32px] font-bold tracking-wider tabular-nums text-[#3B82F6]">
              {formatTimerMMSS(elapsedSec)}
            </div>
            <p className={`mt-2 text-[14px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              轻点蓝色圆球返回实时双语字幕
            </p>
            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                onClick={onTapOrb}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#3B82F6] px-5 text-[14px] font-medium text-white shadow-sm transition hover:bg-[#2563EB] active:scale-[0.98] cursor-pointer"
              >
                <span>查看实时转录</span>
              </button>
              <button
                type="button"
                onClick={onEndAndSave}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 text-[14px] font-medium transition active:scale-[0.98] cursor-pointer ${
                  isDark
                    ? 'bg-slate-800 text-slate-100 border border-slate-700 hover:bg-slate-700'
                    : 'bg-slate-100 text-slate-800 hover:bg-slate-200/80'
                }`}
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>结束并保存</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* 3-Mode Selector: 会议速记 | 上课听讲 | 多人共享 */}
            <div className="mt-10 flex items-center justify-center gap-7 sm:gap-10">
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
                          ? 'text-white text-[18px] font-semibold'
                          : 'text-slate-900 text-[18px] font-semibold'
                        : isDark
                          ? 'text-slate-500 hover:text-slate-300 text-[16px] font-medium'
                          : 'text-slate-400 hover:text-slate-600 text-[16px] font-medium'
                    }`}
                  >
                    <span>{item.label}</span>
                    <span
                      aria-hidden="true"
                      className={`mt-1.5 h-1.5 w-1.5 rounded-full transition-all ${
                        isActive ? 'bg-[#3B82F6] scale-100 opacity-100' : 'scale-0 opacity-0'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            {/* Concise Mode Subtitle */}
            <p
              className={`mt-2 max-w-sm text-center text-[14px] leading-relaxed ${
                isDark ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              {isConnecting ? '正在连接流式同传通道…' : activeModeObj.subtitle}
            </p>

            {/* Elevated Floating Language Pair Card */}
            <div className="mt-7 w-full max-w-[420px]">
              <div
                className={`grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-2xl px-4 py-3.5 transition ${
                  isDark
                    ? 'bg-[#151C2A] border border-slate-800 shadow-[0_12px_32px_rgba(0,0,0,0.35)]'
                    : 'bg-white border border-slate-100 shadow-[0_10px_32px_rgba(15,23,42,0.06)]'
                }`}
              >
                {/* Left: 对话主语言 */}
                <button
                  type="button"
                  onClick={onOpenMyLang}
                  className="group flex min-w-0 flex-col items-start rounded-xl px-2 py-1 text-left transition hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer"
                >
                  <span className={`text-[12px] ${isDark ? 'text-slate-400' : 'text-slate-400'}`}>
                    对话主语言
                  </span>
                  <div className="mt-1.5 flex w-full items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-[15px] leading-none"
                        aria-hidden="true"
                      >
                        {myFlag}
                      </span>
                      <span
                        className={`truncate text-[15px] font-semibold ${
                          isDark ? 'text-slate-100' : 'text-slate-900'
                        }`}
                      >
                        {myLanguageLabel}
                      </span>
                    </div>
                    <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:text-slate-600" />
                  </div>
                </button>

                {/* Center Swap */}
                <button
                  type="button"
                  onClick={onSwapLanguages}
                  aria-label="互换语言"
                  title="互换语言"
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-90 cursor-pointer ${
                    isDark
                      ? 'text-slate-300 hover:bg-white/10'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <ArrowLeftRight className="h-[18px] w-[18px]" />
                </button>

                {/* Right: 翻译语言 */}
                <button
                  type="button"
                  onClick={onOpenOtherLang}
                  className="group flex min-w-0 flex-col items-start rounded-xl px-2 py-1 text-left transition hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer"
                >
                  <span className={`text-[12px] ${isDark ? 'text-slate-400' : 'text-slate-400'}`}>
                    翻译语言
                  </span>
                  <div className="mt-1.5 flex w-full items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-[15px] leading-none"
                        aria-hidden="true"
                      >
                        {otherFlag}
                      </span>
                      <span
                        className={`truncate text-[15px] font-semibold ${
                          isDark ? 'text-slate-100' : 'text-slate-900'
                        }`}
                      >
                        {otherLanguageLabel}
                      </span>
                    </div>
                    <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:text-slate-600" />
                  </div>
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
