import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  Columns2,
  Copy,
  Cpu,
  SlidersHorizontal,
  Volume2,
} from 'lucide-react';
import { isRtlCode, type StitchedParagraph } from './types.ts';
import { InkSilkFieldEngine } from './inkSilkEngine.ts';
import { extractArabicRoots, type ArabicRootNote } from './arabicRoots.ts';

interface MinimalCenteredSubtitleStageProps {
  paragraphs: StitchedParagraph[];
  sourceLangLabel: string;
  targetLangLabel: string;
  isRecording: boolean;
  isPaused?: boolean;
  statusMessage?: string;
  audioLevel: number;
  onSpeakParagraph: (para: StitchedParagraph) => void;
  onCaptureVocab: (para: StitchedParagraph) => void;
  onBookmarkParagraph: (para: StitchedParagraph, kind: 'highlight' | 'question' | 'action') => void;
  onInspectParagraphUli?: (para: StitchedParagraph) => void;
  onNavigateHome?: () => void;
  onSwitchToDualTrack?: () => void;
  onOpenMore?: () => void;
}

const PAPER_GRAIN_BG =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)' opacity='0.55'/%3E%3C/svg%3E\")";

function hasArabicScript(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F]/.test(text);
}

function tokenizeForInk(text: string, isArabic: boolean): string[] {
  if (!text) return [];
  if (isArabic) {
    return text.split(/(\s+)/).filter(Boolean);
  }
  const hasCjk = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(text);
  if (hasCjk) {
    return Array.from(text);
  }
  return text.split(/(\s+)/).filter(Boolean);
}

function detectIsDark(): boolean {
  if (typeof window === 'undefined') return false;
  if (document.documentElement.classList.contains('dark')) return true;
  if (document.documentElement.classList.contains('light')) return false;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

interface CondensingTextProps {
  text: string;
  isArabic: boolean;
  isLatest: boolean;
  animate: boolean;
  shellRef: React.RefObject<HTMLDivElement | null>;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  engineRef: React.RefObject<InkSilkFieldEngine | null>;
  onSettled: () => void;
}

const CondensingText: React.FC<CondensingTextProps> = ({
  text,
  isArabic,
  isLatest,
  animate,
  shellRef,
  scrollRef,
  engineRef,
  onSettled,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const completedRef = useRef(false);
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    if (!animate) {
      el.textContent = text;
      if (!completedRef.current) {
        completedRef.current = true;
        onSettledRef.current();
      }
      return;
    }

    el.innerHTML = '';
    completedRef.current = false;
    const tokens = tokenizeForInk(text, isArabic);
    let idx = 0;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const step = () => {
      if (cancelled) return;
      if (idx >= tokens.length) {
        if (!completedRef.current) {
          completedRef.current = true;
          const shell = shellRef.current;
          const engine = engineRef.current;
          if (shell && engine) {
            const sr = shell.getBoundingClientRect();
            const er = el.getBoundingClientRect();
            engine.setFrontierY(Math.min(sr.height * 0.62, er.bottom - sr.top));
          }
          onSettledRef.current();
        }
        return;
      }

      const raw = tokens[idx++];
      const span = document.createElement('span');
      span.textContent = raw;
      span.style.display = 'inline';
      span.style.opacity = '0';
      span.style.filter = 'blur(2.2px)';
      span.style.transition = 'opacity 0.16s ease-out, filter 0.24s cubic-bezier(0.22, 1, 0.36, 1)';
      el.appendChild(span);

      const shell = shellRef.current;
      const engine = engineRef.current;
      const scroller = scrollRef.current;

      if (shell && engine) {
        const shellRect = shell.getBoundingClientRect();
        const spanRect = span.getBoundingClientRect();
        const tx = spanRect.left - shellRect.left + spanRect.width * 0.5;
        const ty = spanRect.top - shellRect.top + spanRect.height * 0.5;

        engine.setFrontierY(Math.max(0, Math.min(shellRect.height * 0.62, spanRect.bottom - shellRect.top)));
        if (scroller && ty > shellRect.height * 0.58) {
          scroller.scrollTop += Math.min(48, ty - shellRect.height * 0.52);
        }

        engine.launchCondensation(tx, ty, () => {
          if (cancelled) return;
          span.style.opacity = '1';
          span.style.filter = 'blur(0px)';
        });
      } else {
        span.style.opacity = '1';
        span.style.filter = 'blur(0px)';
      }

      const isPunct = /^[，。！？、,.!?؟]$/.test(raw.trim());
      const baseDelay = isArabic || !/[\u4e00-\u9fff]/.test(raw) ? 84 : 52;
      timer = setTimeout(step, isPunct ? baseDelay + 75 : baseDelay);
    };

    step();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [animate, engineRef, isArabic, scrollRef, shellRef, text]);

  const typographyCls = isArabic
    ? isLatest
      ? "text-[26px] sm:text-[32px] lg:text-[35px] leading-[1.92] tracking-normal text-right break-words select-text font-['Noto_Naskh_Arabic','Scheherazade_New','IBM_Plex_Sans_Arabic',serif]"
      : "text-[19px] sm:text-[22px] leading-[1.82] tracking-normal text-right break-words select-text font-['Noto_Naskh_Arabic','Scheherazade_New','IBM_Plex_Sans_Arabic',serif]"
    : isLatest
      ? "text-[22px] sm:text-[28px] lg:text-[31px] leading-[1.52] tracking-[0.005em] font-normal break-words select-text font-['Noto_Serif_SC','Lora',Georgia,serif]"
      : "text-[17px] sm:text-[20px] leading-[1.6] tracking-[0.01em] font-normal break-words select-text font-['Noto_Serif_SC','Lora',Georgia,serif]";

  return (
    <div
      ref={containerRef}
      dir={isArabic ? 'rtl' : 'ltr'}
      className={typographyCls}
      style={{ color: 'var(--paper-ink)' }}
    />
  );
};

/**
 * 素纸凝墨 · Archival Cotton Paper & Xuan-Ink Night Living Canvas
 * Full-bleed 60fps ink-silk field driven by real microphone RMS energy,
 * Bezier glyph condensation, progressive Arabic trilateral root margin notes,
 * and tap-to-open quiet inline sentence actions.
 */
export const MinimalCenteredSubtitleStage: React.FC<MinimalCenteredSubtitleStageProps> = ({
  paragraphs,
  sourceLangLabel,
  targetLangLabel,
  isRecording,
  isPaused = false,
  statusMessage,
  audioLevel,
  onSpeakParagraph,
  onCaptureVocab,
  onBookmarkParagraph,
  onInspectParagraphUli,
  onNavigateHome,
  onSwitchToDualTrack,
  onOpenMore,
}) => {
  const [isDark, setIsDark] = useState<boolean>(() => detectIsDark());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [settledIds, setSettledIds] = useState<Record<string, boolean>>({});

  // Track which paragraph IDs existed at initial mount so restored history appears settled immediately.
  const mountedIdsRef = useRef<Set<string> | null>(null);
  if (mountedIdsRef.current === null) {
    mountedIdsRef.current = new Set(paragraphs.map((p) => p.id));
  }

  const shellRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<InkSilkFieldEngine | null>(null);
  const nearBottomRef = useRef<boolean>(true);
  const isLive = isRecording && !isPaused;

  // Watch html.dark class + system prefers-color-scheme automatically
  useEffect(() => {
    const sync = () => setIsDark(detectIsDark());
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    mq?.addEventListener?.('change', sync);
    return () => {
      obs.disconnect();
      mq?.removeEventListener?.('change', sync);
    };
  }, []);

  // Boot 60fps InkSilkFieldEngine on the full-bleed canvas
  useEffect(() => {
    const shell = shellRef.current;
    const canvas = canvasRef.current;
    if (!shell || !canvas) return;
    const engine = new InkSilkFieldEngine(canvas, shell);
    engine.setTheme(detectIsDark());
    engine.setActive(isLive);
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Sync theme, active live state, and live microphone RMS energy
  useEffect(() => {
    engineRef.current?.setTheme(isDark);
  }, [isDark]);

  useEffect(() => {
    engineRef.current?.setActive(isLive);
  }, [isLive]);

  useEffect(() => {
    engineRef.current?.setMicEnergy(isLive ? Math.min(1, Math.max(0, audioLevel * 1.45)) : 0);
  }, [audioLevel, isLive]);

  // Smooth autoscroll to latest sentence when user is near bottom
  const lastPara = paragraphs[paragraphs.length - 1];
  useEffect(() => {
    if (!nearBottomRef.current) return;
    const raf = window.requestAnimationFrame(() => {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [paragraphs.length, lastPara?.translatedText, lastPara?.draftTranslatedTail, lastPara?.sourceText]);

  // Compute Arabic trilateral root margin notes once per paragraph set
  const rootNotesById = useMemo<Record<string, ArabicRootNote[]>>(() => {
    const map: Record<string, ArabicRootNote[]> = {};
    for (const para of paragraphs) {
      const combinedAr = [
        hasArabicScript(para.translatedText) ? para.translatedText : '',
        hasArabicScript(para.sourceText) ? para.sourceText : '',
      ]
        .filter(Boolean)
        .join(' ');
      if (combinedAr) {
        const notes = extractArabicRoots(combinedAr, 4);
        if (notes.length > 0) map[para.id] = notes;
      }
    }
    return map;
  }, [paragraphs]);

  const handleCopy = async (para: StitchedParagraph) => {
    const text = [para.sourceText, para.translatedText].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(para.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === para.id ? null : cur)), 1600);
    } catch {}
  };

  const paperVars = useMemo<React.CSSProperties>(() => {
    if (isDark) {
      return {
        ['--paper-bg' as string]: '#121210',
        ['--paper-ink' as string]: '#EAE6DD',
        ['--paper-ink-2' as string]: 'rgba(234, 230, 221, 0.62)',
        ['--paper-ink-3' as string]: 'rgba(234, 230, 221, 0.36)',
        ['--paper-hairline' as string]: 'rgba(234, 230, 221, 0.14)',
        ['--paper-mist' as string]: 'rgba(24, 23, 20, 0.88)',
        ['--paper-surface' as string]: 'rgba(28, 27, 23, 0.94)',
        ['--paper-accent' as string]: '#D95843',
      };
    }
    return {
      ['--paper-bg' as string]: '#F2F1EC',
      ['--paper-ink' as string]: '#151513',
      ['--paper-ink-2' as string]: 'rgba(21, 21, 19, 0.56)',
      ['--paper-ink-3' as string]: 'rgba(21, 21, 19, 0.34)',
      ['--paper-hairline' as string]: 'rgba(21, 21, 19, 0.11)',
      ['--paper-mist' as string]: 'rgba(242, 241, 236, 0.86)',
      ['--paper-surface' as string]: 'rgba(248, 247, 242, 0.94)',
      ['--paper-accent' as string]: '#C83E2B',
    };
  }, [isDark]);

  return (
    <div
      ref={shellRef}
      style={{
        ...paperVars,
        backgroundColor: 'var(--paper-bg)',
        color: 'var(--paper-ink)',
      }}
      className="relative flex-1 min-h-0 w-full flex flex-col overflow-hidden transition-colors duration-300"
      onClick={() => {
        if (activeId) setActiveId(null);
      }}
    >
      {/* Full-bleed Archival Cotton Paper / Xuan-Ink 60fps Silk Canvas */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full z-0"
      />

      {/* 2.5% Cotton-Paper Fiber Grain Overlay */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[1] opacity-[0.028] mix-blend-multiply dark:mix-blend-soft-light"
        style={{ backgroundImage: PAPER_GRAIN_BG }}
      />

      {/* Soft Top & Bottom Paper Mist Fades */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-20 z-[2]"
        style={{
          background: 'linear-gradient(to bottom, var(--paper-bg) 18%, transparent 100%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-24 z-[2]"
        style={{
          background: 'linear-gradient(to top, var(--paper-bg) 10%, transparent 100%)',
        }}
      />

      {/* Ultra-Quiet Minimal Top Bar: ONE + Sole 5px Vermilion Dot + Subtle Actions */}
      <header className="relative z-10 flex items-center justify-between px-4 sm:px-7 pt-3 pb-2 shrink-0 select-none">
        <div className="flex items-center gap-2.5 min-w-0">
          {onNavigateHome && (
            <button
              type="button"
              onClick={onNavigateHome}
              aria-label="返回主页"
              className="flex h-8 w-8 items-center justify-center rounded-full transition-colors cursor-pointer"
              style={{ color: 'var(--paper-ink-2)' }}
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <span
            className="text-[13px] font-medium tracking-[0.26em] uppercase font-['Plus_Jakarta_Sans',sans-serif]"
            style={{ color: 'var(--paper-ink)' }}
          >
            ONE
          </span>
          <span
            aria-label={isLive ? '实时传译中' : '待命'}
            className={`h-[5px] w-[5px] rounded-full transition-colors duration-200 ${isLive ? 'animate-pulse' : ''}`}
            style={{ backgroundColor: isLive ? 'var(--paper-accent)' : 'var(--paper-ink-3)' }}
          />
          <span
            className="hidden sm:inline text-[11px] tracking-[0.06em] font-['Plus_Jakarta_Sans',sans-serif]"
            style={{ color: 'var(--paper-ink-3)' }}
          >
            {sourceLangLabel} ⇄ {targetLangLabel}
          </span>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          {onSwitchToDualTrack && (
            <button
              type="button"
              onClick={onSwitchToDualTrack}
              className="inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] tracking-[0.04em] transition-colors cursor-pointer hover:opacity-80"
              style={{
                color: 'var(--paper-ink-2)',
                border: '0.5px solid var(--paper-hairline)',
                backgroundColor: 'var(--paper-mist)',
              }}
              title="切换双轨工作台与课堂笔记"
            >
              <Columns2 className="h-3.5 w-3.5" />
              <span>双轨</span>
            </button>
          )}
          {onOpenMore && (
            <button
              type="button"
              onClick={onOpenMore}
              className="inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] tracking-[0.04em] transition-colors cursor-pointer hover:opacity-80"
              style={{
                color: 'var(--paper-ink-2)',
                border: '0.5px solid var(--paper-hairline)',
                backgroundColor: 'var(--paper-mist)',
              }}
              title="打开工具、导出与偏好设置"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>工具</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Chronological Archival Reading Stream */}
      <div
        ref={scrollRef}
        className="relative z-[5] flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-8 pt-6 pb-10"
        onScroll={(e) => {
          const el = e.currentTarget;
          nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
        }}
      >
        {paragraphs.length === 0 ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center px-6 text-center select-text">
            <h1
              className="text-[20px] sm:text-[24px] tracking-[0.28em] font-normal mb-2.5 font-['Noto_Serif_SC','Lora',Georgia,serif]"
              style={{ color: 'var(--paper-ink)' }}
            >
              {isLive ? '凝神聆听' : '素纸凝墨'}
            </h1>
            <p
              className="max-w-sm text-[13px] leading-[1.8] tracking-[0.04em]"
              style={{ color: 'var(--paper-ink-2)' }}
            >
              {isLive
                ? statusMessage || '声落墨聚，译文将于画布中央徐徐显现'
                : '轻点下方开始同传，或使用文字输入速译'}
            </p>
            <p
              className="mt-3 text-[11px] tracking-[0.1em] font-['Plus_Jakarta_Sans',sans-serif]"
              style={{ color: 'var(--paper-ink-3)' }}
            >
              {sourceLangLabel} ⇄ {targetLangLabel}
            </p>
          </div>
        ) : (
          <div className="mx-auto flex min-h-full w-full max-w-[680px] flex-col justify-end gap-7 sm:gap-9 pb-4 select-text">
            {paragraphs.map((para, idx) => {
              const dist = paragraphs.length - 1 - idx;
              const isLatest = dist === 0;
              const isActive = activeId === para.id;
              const srcRtl = isRtlCode(para.sourceLanguage) || hasArabicScript(para.sourceText);
              const tgtRtl =
                isRtlCode(para.targetLanguage) ||
                hasArabicScript(para.translatedText || para.draftTranslatedStable || '');
              const rootNotes = rootNotesById[para.id] || [];
              const wasPreMounted = mountedIdsRef.current?.has(para.id) ?? false;
              const shouldAnimate = !para.isLiveStreaming && !wasPreMounted && Boolean(para.translatedText) && !settledIds[para.id];
              const isSettled = !para.isLiveStreaming && (wasPreMounted || settledIds[para.id] || !para.translatedText);

              const opacityCls =
                isLatest || isActive
                  ? 'opacity-100'
                  : dist === 1
                    ? 'opacity-[0.82] hover:opacity-100'
                    : dist === 2
                      ? 'opacity-[0.64] hover:opacity-100'
                      : 'opacity-[0.48] hover:opacity-100';

              const showMeta = para.isLiveStreaming || isActive || Boolean(para.bookmarkKind);

              return (
                <article
                  key={para.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!para.isLiveStreaming) {
                      setActiveId((cur) => (cur === para.id ? null : para.id));
                    }
                  }}
                  className={`group mx-auto w-full px-1 py-2 text-center transition-opacity duration-250 ${opacityCls} ${
                    !para.isLiveStreaming ? 'cursor-pointer' : ''
                  }`}
                >
                  {showMeta && (
                    <div
                      className="mb-1.5 flex items-center justify-center gap-2 text-[11px] tracking-[0.06em]"
                      style={{ color: 'var(--paper-ink-3)' }}
                    >
                      <span>{para.speakerLabel || '发言人'}</span>
                      {para.isLiveStreaming && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span style={{ color: 'var(--paper-accent)' }}>实时凝墨</span>
                        </>
                      )}
                      {!para.isLiveStreaming && para.bookmarkKind && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span style={{ color: 'var(--paper-accent)' }}>
                            {para.bookmarkKind === 'highlight'
                              ? '重点'
                              : para.bookmarkKind === 'question'
                                ? '问答'
                                : '行动项'}
                          </span>
                        </>
                      )}
                    </div>
                  )}

                  {para.sourceText && (
                    <p
                      dir={srcRtl ? 'rtl' : 'ltr'}
                      className={`mx-auto max-w-[620px] whitespace-pre-wrap break-words text-balance ${
                        srcRtl
                          ? "font-['Noto_Naskh_Arabic','IBM_Plex_Sans_Arabic',serif] text-[15px] sm:text-[16.5px] leading-[1.85]"
                          : 'text-[13px] sm:text-[14.5px] leading-[1.68] tracking-[0.015em]'
                      }`}
                      style={{ color: 'var(--paper-ink-2)' }}
                    >
                      <span>{para.sourceText}</span>
                      {para.draftSourceTail && <span className="opacity-50">{para.draftSourceTail}</span>}
                    </p>
                  )}

                  <div className={para.sourceText ? 'mt-2.5' : ''}>
                    {para.isLiveStreaming ? (
                      para.translatedText || para.draftTranslatedStable || para.draftTranslatedTail ? (
                        <p
                          dir={tgtRtl ? 'rtl' : 'ltr'}
                          className={`mx-auto whitespace-pre-wrap break-words text-balance ${
                            tgtRtl
                              ? "text-[24px] sm:text-[30px] leading-[1.9] font-['Noto_Naskh_Arabic','Scheherazade_New',serif]"
                              : "text-[21px] sm:text-[27px] leading-[1.52] font-['Noto_Serif_SC','Lora',Georgia,serif]"
                          }`}
                          style={{ color: 'var(--paper-ink)' }}
                        >
                          <span>{para.translatedText}</span>
                          {para.draftTranslatedStable && <span>{para.draftTranslatedStable}</span>}
                          {para.draftTranslatedTail && <span className="opacity-55">{para.draftTranslatedTail}</span>}
                          <span
                            className="ml-1.5 inline-block h-[0.82em] w-[1.5px] align-middle opacity-75"
                            style={{ backgroundColor: 'var(--paper-accent)' }}
                          />
                        </p>
                      ) : (
                        <p className="text-[13px] tracking-[0.06em]" style={{ color: 'var(--paper-ink-3)' }}>
                          正在凝墨译出…
                        </p>
                      )
                    ) : para.translatedText ? (
                      <div className={tgtRtl ? 'text-right sm:text-center' : 'text-center'}>
                        <CondensingText
                          text={para.translatedText}
                          isArabic={tgtRtl}
                          isLatest={isLatest}
                          animate={shouldAnimate}
                          shellRef={shellRef}
                          scrollRef={scrollRef}
                          engineRef={engineRef}
                          onSettled={() => {
                            setSettledIds((prev) => (prev[para.id] ? prev : { ...prev, [para.id]: true }));
                          }}
                        />
                      </div>
                    ) : null}
                  </div>

                  {/* Progressive Arabic Trilateral Root Margin Notes (fades in after ink settles) */}
                  {rootNotes.length > 0 && (
                    <div
                      className={`mt-2.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 transition-all duration-500 ${
                        isSettled ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-1 pointer-events-none'
                      }`}
                      style={{ color: 'var(--paper-ink-3)' }}
                    >
                      {rootNotes.map((r) => (
                        <span
                          key={`${para.id}-${r.word}`}
                          className="inline-flex items-baseline gap-1 text-[11px] leading-relaxed"
                        >
                          <span
                            dir="rtl"
                            className="font-['Noto_Naskh_Arabic',serif] text-[13px]"
                            style={{ color: 'var(--paper-ink-2)' }}
                          >
                            {r.word}
                          </span>
                          <span className="font-['JetBrains_Mono',monospace] text-[10px] tracking-[0.02em]">
                            {r.root}
                          </span>
                          <span className="text-[10.5px] opacity-80">{r.meaningZh}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Hairline Subtle Divider Between Archival Entries */}
                  {!isLatest && (
                    <div
                      aria-hidden="true"
                      className="mx-auto mt-5 h-px w-12"
                      style={{ backgroundColor: 'var(--paper-hairline)' }}
                    />
                  )}

                  {/* Tap / Hover Floating Inline Action Bar */}
                  {!para.isLiveStreaming && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        backgroundColor: 'var(--paper-surface)',
                        border: '0.5px solid var(--paper-hairline)',
                      }}
                      className={`mt-3 inline-flex flex-wrap items-center justify-center gap-0.5 rounded-full px-1.5 py-1 backdrop-blur-md transition-all duration-150 ${
                        isActive
                          ? 'opacity-100 translate-y-0 pointer-events-auto'
                          : 'opacity-0 -translate-y-0.5 pointer-events-none group-hover:opacity-100 group-hover:translate-y-0 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:translate-y-0 group-focus-within:pointer-events-auto'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSpeakParagraph(para)}
                        className="flex h-8 w-8 items-center justify-center rounded-full transition-colors cursor-pointer hover:opacity-70"
                        style={{ color: 'var(--paper-ink-2)' }}
                        title="朗读译文"
                        aria-label="朗读译文"
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopy(para)}
                        className="flex h-8 w-8 items-center justify-center rounded-full transition-colors cursor-pointer hover:opacity-70"
                        style={{ color: 'var(--paper-ink-2)' }}
                        title="复制双语"
                        aria-label="复制双语"
                      >
                        {copiedId === para.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onBookmarkParagraph(para, 'highlight')}
                        className="flex h-8 w-8 items-center justify-center rounded-full transition-colors cursor-pointer hover:opacity-70"
                        style={{ color: para.bookmarkKind ? 'var(--paper-accent)' : 'var(--paper-ink-2)' }}
                        title="标为重点"
                        aria-label="标为重点"
                      >
                        <Bookmark className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onCaptureVocab(para)}
                        className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap hover:opacity-70"
                        style={{ color: 'var(--paper-ink-2)' }}
                        title="存入语言中心词库"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        <span>存词</span>
                      </button>
                      {onInspectParagraphUli && (
                        <button
                          type="button"
                          onClick={() => onInspectParagraphUli(para)}
                          className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap hover:opacity-70"
                          style={{ color: 'var(--paper-accent)' }}
                          title="阿语词根与语义分析"
                        >
                          <Cpu className="h-3.5 w-3.5" />
                          <span>分析</span>
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}

            {isLive && !paragraphs.some((p) => p.isLiveStreaming) && (
              <div
                className="flex items-center justify-center gap-2 pt-1 text-[11.5px] tracking-[0.06em]"
                style={{ color: 'var(--paper-ink-3)' }}
              >
                <span
                  className="h-[5px] w-[5px] rounded-full transition-colors duration-150"
                  style={{
                    backgroundColor: audioLevel > 0.04 ? 'var(--paper-accent)' : 'var(--paper-ink-3)',
                  }}
                />
                <span>凝神聆听中…</span>
              </div>
            )}

            <div ref={endRef} />
          </div>
        )}
      </div>
    </div>
  );
};
