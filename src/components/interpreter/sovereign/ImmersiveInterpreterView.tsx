/**
 * ONE 独一智声 · 沉浸模式 (iPhone Space-Black Immersive Interpreter View)
 *
 * Hides all sidebars, controls, and cognitive drawers:
 *  - Default iPhone Space-Black canvas (`#090A0D`)
 *  - Faint top bidirectional observation micro-strip (language pair, elapsed timer, L1-L4 micro-status, Esc exit)
 *  - Centered giant continuous bilingual subtitles (zero bubbles, muted draft tail settling in-place to pure white)
 *  - Single responsive bottom acoustic pressure hairline reacting strictly to real audioLevel
 */
import React, { useEffect, useMemo } from 'react';
import {
  Minimize2,
  Mic,
  Pause,
  Play,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  findLangLabel,
  formatMmSs,
  hasArabicScript,
  isRtlCode,
  type PipelineTelemetryState,
  type StitchedParagraph,
  type VerifiedCitationEntry,
} from './types.ts';

interface ImmersiveInterpreterViewProps {
  open: boolean;
  onExit: () => void;
  paragraphs: StitchedParagraph[];
  citations: VerifiedCitationEntry[];
  sourceLang: string;
  targetLang: string;
  isRecording: boolean;
  isPaused: boolean;
  elapsedSec: number;
  audioLevel: number;
  autoSpeak: boolean;
  telemetry: PipelineTelemetryState;
  onToggleRecord: () => void;
  onTogglePause: () => void;
  onToggleAutoSpeak: () => void;
  onSelectCitationAndExit: (citationId: string) => void;
}

const SUP_DIGITS = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];
function toSup(n: number): string {
  return String(n)
    .split('')
    .map((d) => SUP_DIGITS[Number(d)] || d)
    .join('');
}

export const ImmersiveInterpreterView: React.FC<ImmersiveInterpreterViewProps> = ({
  open,
  onExit,
  paragraphs,
  citations,
  sourceLang,
  targetLang,
  isRecording,
  isPaused,
  elapsedSec,
  audioLevel,
  autoSpeak,
  telemetry,
  onToggleRecord,
  onTogglePause,
  onToggleAutoSpeak,
  onSelectCitationAndExit,
}) => {
  // Press Esc to smoothly exit Immersive Mode
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onExit();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onExit]);

  // Compute responsive SVG acoustic pressure curve strictly from real audioLevel
  const wavePath = useMemo(() => {
    const level = isRecording && !isPaused ? Math.min(1, Math.max(0.03, audioLevel * 1.45)) : 0.015;
    const width = 1000;
    const midY = 24;
    const amp = level * 18;
    const points: string[] = [];
    const segments = 48;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const x = t * width;
      // Gaussian envelope centered in the middle so ends stay hair-thin and tranquil
      const env = Math.exp(-Math.pow((t - 0.5) * 4.2, 2));
      const freq = Math.sin(t * Math.PI * 10) * 0.65 + Math.cos(t * Math.PI * 16) * 0.35;
      const y = midY + freq * amp * env;
      points.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(2)}`);
    }
    return points.join(' ');
  }, [audioLevel, isRecording, isPaused]);

  if (!open) return null;

  const activePara = paragraphs[paragraphs.length - 1] || null;
  const prevPara = paragraphs.length >= 2 ? paragraphs[paragraphs.length - 2] : null;
  const activeCitations = activePara
    ? citations
        .map((c, idx) => ({ ...c, index: c.index ?? idx + 1 }))
        .filter((c) => c.paragraphId === activePara.id)
    : [];

  const activeSrcRtl = activePara
    ? isRtlCode(activePara.sourceLanguage) || hasArabicScript(activePara.sourceText || activePara.draftSourceTail || '')
    : isRtlCode(sourceLang);
  const activeTgtRtl = activePara
    ? isRtlCode(activePara.targetLanguage) || hasArabicScript(activePara.translatedText || activePara.draftTranslatedTail || '')
    : isRtlCode(targetLang);

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0C0B0A] text-[#F0EAE0] flex flex-col justify-between select-none overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="沉浸同声传译模式"
    >
      {/* Top Faint Bidirectional Observation Micro-Strip */}
      <header className="px-5 sm:px-10 py-4 flex items-center justify-between gap-4 text-[11px] text-[#A1988C] hover:text-[#F0EAE0] transition-opacity">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-medium text-[#F0EAE0]/85">
            {findLangLabel(sourceLang)} ⇄ {findLangLabel(targetLang)}
          </span>
          <span aria-hidden="true">·</span>
          <span className="atelier-mono tabular-nums">
            {isRecording ? (isPaused ? '已暂停' : formatMmSs(elapsedSec * 1000)) : '待命'}
          </span>
        </div>

        <div className="hidden md:flex items-center gap-2 atelier-mono text-[10.5px] tracking-wide text-[#6D665D] truncate">
          <span>L1 {telemetry.l1.detail}</span>
          <span aria-hidden="true">·</span>
          <span>L2 {telemetry.l2.detail}</span>
          <span aria-hidden="true">·</span>
          <span>L3 {telemetry.l3.detail}</span>
        </div>

        <button
          type="button"
          onClick={onExit}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[7px] text-[#A1988C] hover:text-[#F0EAE0] hover:bg-[#1B1815] transition-colors cursor-pointer shrink-0"
        >
          <Minimize2 className="w-3.5 h-3.5" />
          <span>退出沉浸</span>
        </button>
      </header>

      {/* Center Giant Continuous Bilingual Subtitle Viewport */}
      <main className="flex-1 min-h-0 flex flex-col items-center justify-center px-6 sm:px-14 lg:px-24 overflow-y-auto select-text">
        <div className="w-full max-w-5xl space-y-8 py-6">
          {/* Previous Paragraph Context (quietly receded) */}
          {prevPara && (
            <div className="opacity-35 transition-opacity space-y-1.5">
              <p
                dir={isRtlCode(prevPara.sourceLanguage) || hasArabicScript(prevPara.sourceText) ? 'rtl' : 'ltr'}
                className="text-sm sm:text-base text-[#A1988C] leading-relaxed line-clamp-2"
              >
                {prevPara.sourceText}
              </p>
              <p
                dir={isRtlCode(prevPara.targetLanguage) || hasArabicScript(prevPara.translatedText) ? 'rtl' : 'ltr'}
                className="text-lg sm:text-2xl font-medium text-[#F0EAE0]/85 leading-snug line-clamp-2"
              >
                {prevPara.translatedText}
              </p>
            </div>
          )}

          {/* Active Continuous Paragraph (Giant High-Contrast Typography) */}
          {activePara ? (
            <div className="space-y-4">
              {/* Source Line */}
              <p
                dir={activeSrcRtl ? 'rtl' : 'ltr'}
                className={`text-[#A1988C] leading-relaxed whitespace-pre-wrap ${
                  activeSrcRtl
                    ? 'atelier-arabic text-xl sm:text-2xl text-right leading-[1.95]'
                    : 'text-base sm:text-xl'
                }`}
              >
                <span>{activePara.sourceText}</span>
                {activePara.isLiveStreaming && activePara.draftSourceTail && (
                  <span className="text-[#6D665D]">
                    {activePara.sourceText ? ' ' : ''}
                    {activePara.draftSourceTail}
                  </span>
                )}
              </p>

              {/* Translation Line (Warm Ivory Final + Travertine Streaming Tail) */}
              <p
                dir={activeTgtRtl ? 'rtl' : 'ltr'}
                className={`font-medium tracking-tight text-[#F0EAE0] whitespace-pre-wrap ${
                  activeTgtRtl
                    ? 'atelier-arabic text-3xl sm:text-5xl text-right leading-[1.65]'
                    : 'text-2xl sm:text-4xl lg:text-[42px] leading-[1.38]'
                }`}
              >
                <span>{activePara.translatedText}</span>
                {activeCitations.map((c) => (
                  <sup key={c.id} className="ml-1">
                    <button
                      type="button"
                      onClick={() => onSelectCitationAndExit(c.id)}
                      title={`[${c.index}] ${c.bookTitle} · ${c.locationDetail}`}
                      className="text-base sm:text-xl font-semibold text-[#C9A46B] hover:underline cursor-pointer"
                    >
                      {toSup(c.index)}
                    </button>
                  </sup>
                ))}
                {activePara.isLiveStreaming && (activePara.draftTranslatedStable || activePara.draftTranslatedTail) && (
                  <>
                    {activePara.translatedText ? ' ' : ''}
                    {activePara.draftTranslatedStable && (
                      <span className="text-[#F0EAE0]">{activePara.draftTranslatedStable}</span>
                    )}
                    {activePara.draftTranslatedTail && (
                      <span className="text-[#A1988C] font-normal">{activePara.draftTranslatedTail}</span>
                    )}
                  </>
                )}
              </p>
            </div>
          ) : (
            <div className="text-center space-y-3 py-12">
              <p className="atelier-serif-zh text-2xl sm:text-4xl font-normal tracking-[0.05em] text-[#F0EAE0]/90">
                {isRecording ? '正在聆听，开口即实时连续字幕…' : '沉浸双语同传已就绪'}
              </p>
              <p className="text-sm text-[#6D665D]">
                全屏曜石玄黑 · 后台持续静默编译文档、知识导图与典籍引用溯源
              </p>
            </div>
          )}
        </div>
      </main>

      {/* Bottom Minimalist Acoustic Pressure Line + Quiet Controls */}
      <footer className="px-6 sm:px-10 pb-6 pt-2 flex flex-col items-center gap-3">
        <div className="w-full max-w-4xl">
          <svg
            viewBox="0 0 1000 48"
            preserveAspectRatio="none"
            className="w-full h-10 overflow-visible"
            aria-hidden="true"
          >
            {/* Base hairline */}
            <line x1="0" y1="24" x2="1000" y2="24" stroke="rgba(240,234,224,0.12)" strokeWidth="1" />
            {/* Responsive acoustic pressure curve */}
            <path
              d={wavePath}
              fill="none"
              stroke={isRecording && !isPaused ? '#C9A46B' : 'rgba(240,234,224,0.32)'}
              strokeWidth={isRecording && !isPaused ? '1.8' : '1.1'}
              strokeLinecap="round"
            />
          </svg>
        </div>

        {/* Quiet Minimal Controls */}
        <div className="flex items-center gap-2.5 opacity-75 hover:opacity-100 transition-opacity">
          {isRecording && (
            <button
              type="button"
              onClick={onTogglePause}
              aria-label={isPaused ? '继续拾音' : '暂停拾音'}
              className="w-9 h-9 rounded-[8px] border border-[#F0EAE0]/15 bg-[#1B1815] hover:border-[#C9A46B]/50 text-[#F0EAE0] inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleRecord}
            className={`h-9 px-4 rounded-[8px] text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer ${
              isRecording
                ? 'bg-[#1B1815] border border-[#C84B31]/60 text-[#C84B31] hover:opacity-90'
                : 'bg-[#C84B31] text-[#F8F3EC] hover:opacity-90'
            }`}
          >
            {isRecording ? <Square className="w-3 h-3 fill-current" /> : <Mic className="w-3.5 h-3.5" />}
            <span>{isRecording ? '停止同传' : '开始同传'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleAutoSpeak}
            aria-label={autoSpeak ? '静音播报' : '开启同声播报'}
            className={`w-9 h-9 rounded-[8px] border inline-flex items-center justify-center transition-colors cursor-pointer ${
              autoSpeak
                ? 'border-[#C9A46B]/45 bg-[#C9A46B]/15 text-[#C9A46B]'
                : 'border-[#F0EAE0]/15 bg-[#1B1815] text-[#A1988C] hover:text-[#F0EAE0]'
            }`}
          >
            {autoSpeak ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
        </div>
      </footer>
    </div>
  );
};
