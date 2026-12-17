/**
 * ONE 实时翻译 · AETHER 三模式舞台
 * 对照（双栏原文/译文）· 面对面（180° 翻转双人）· 沉浸同传（大字译文+声波细线）
 * 只做呈现层：翻译引擎、录音、朗读、PDF、语言与不限次逻辑全部保留在 OneInterpreter。
 */
import React, { useEffect, useRef } from 'react';
import { ArrowUpDown, Mic, Square, Volume2 } from 'lucide-react';
import type { InterpreterTone } from '../../services/interpreter/types';

export type InterpreterViewMode = 'compare' | 'face' | 'immersive';

const VIEW_MODES: Array<{ id: InterpreterViewMode; label: string }> = [
  { id: 'compare', label: '对照' },
  { id: 'face', label: '面对面' },
  { id: 'immersive', label: '沉浸同传' },
];

const TONES: Array<{ id: InterpreterTone; label: string }> = [
  { id: 'natural', label: '自然' },
  { id: 'formal', label: '优雅' },
  { id: 'casual', label: '简洁' },
];

const SERIF = "'Songti SC', 'STSong', 'Noto Serif CJK SC', 'Noto Naskh Arabic', Georgia, serif";
const GOLD = '#C9A86A';

export interface AetherStageProps {
  theme?: 'light' | 'dark';
  viewMode: InterpreterViewMode;
  onChangeViewMode: (m: InterpreterViewMode) => void;
  lifecycle: 'idle' | 'connecting' | 'recording' | 'paused';
  tone: InterpreterTone;
  onChangeTone: (t: InterpreterTone) => void;
  myLanguageLabel: string;
  otherLanguageLabel: string;
  myRtl: boolean;
  otherRtl: boolean;
  /** 沉浸：最新一句（partial 优先，其次最新定稿） */
  latestSource: string;
  latestTranslated: string;
  latestSourceRtl: boolean;
  latestTranslatedRtl: boolean;
  previousTranslated: string;
  /** 面对面：上下两半文本 */
  faceOtherText: string;
  faceMeText: string;
  activeSpeakerDir: 'AUTO' | 'A' | 'B';
  isLive: boolean;
  onTriggerHalfMic: (dir: 'A' | 'B') => void;
  onSwapLanguages: () => void;
  onStartLive: () => void;
  onStopLive: () => void;
  onReplayLatest?: () => void;
  subscribeAudioLevel?: (cb: (lvl: number) => void) => () => void;
  /** 对照模式内容（现有 LiveTranslatorCanvas，功能全保留） */
  children: React.ReactNode;
}

/** 光丝 canvas：多条正弦发丝线随真实拾音电平起伏，静默时缓慢呼吸 */
const WaveformLines: React.FC<{
  active: boolean;
  dark: boolean;
  subscribeAudioLevel?: (cb: (lvl: number) => void) => () => void;
}> = ({ active, dark, subscribeAudioLevel }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const levelRef = useRef(0);
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    if (!subscribeAudioLevel) return undefined;
    return subscribeAudioLevel((lvl) => {
      levelRef.current = lvl;
    });
  }, [subscribeAudioLevel]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let t = 0;
    let amp = 0.25;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    const draw = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      const target = activeRef.current ? 0.3 + Math.min(1, levelRef.current * 2.4) : 0.22;
      amp += (target - amp) * 0.06;
      const threads = 7;
      for (let i = 0; i < threads; i += 1) {
        const phase = (i - (threads - 1) / 2) * 0.55;
        const a = h * 0.34 * amp * (1 - Math.abs(i - 3) * 0.13);
        ctx.beginPath();
        for (let x = 0; x <= w; x += Math.max(4, w / 160)) {
          const u = x / w;
          const envelope = Math.sin(u * Math.PI);
          const y =
            h / 2 +
            Math.sin(u * Math.PI * 2.2 + t + phase) * a * envelope +
            Math.sin(u * Math.PI * 5.1 - t * 0.7 + phase * 2) * a * 0.28 * envelope;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle =
          i === 3
            ? dark
              ? 'rgba(201,168,106,0.55)'
              : 'rgba(138,109,59,0.55)'
            : dark
              ? `rgba(255,255,255,${0.05 + i * 0.018})`
              : `rgba(25,23,19,${0.05 + i * 0.018})`;
        ctx.lineWidth = i === 3 ? 1.2 : 0.8;
        ctx.stroke();
      }
      t += reduced ? 0 : 0.016;
      if (!reduced) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [dark]);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-x-0 top-1/2 h-[52%] w-full -translate-y-1/2"
      aria-hidden="true"
    />
  );
};

export const AetherInterpreterStage: React.FC<AetherStageProps> = (props) => {
  const {
    theme = 'dark',
    viewMode,
    onChangeViewMode,
    lifecycle,
    tone,
    onChangeTone,
    myLanguageLabel,
    otherLanguageLabel,
    myRtl,
    otherRtl,
    latestSource,
    latestTranslated,
    latestSourceRtl,
    latestTranslatedRtl,
    previousTranslated,
    faceOtherText,
    faceMeText,
    activeSpeakerDir,
    isLive,
    onTriggerHalfMic,
    onSwapLanguages,
    onStartLive,
    onStopLive,
    onReplayLatest,
    subscribeAudioLevel,
    children,
  } = props;

  const statusText =
    lifecycle === 'recording'
      ? '实时聆听中'
      : lifecycle === 'connecting'
        ? '正在连接…'
        : lifecycle === 'paused'
          ? '已暂停'
          : '实时就绪';

  return (
    <div
      className="relative m-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-[26px] shadow-[0_18px_50px_rgba(0,0,0,0.35)] sm:m-3"
      style={
        (theme === 'dark'
          ? ({

              backgroundColor: '#060607',
              color: '#FFFFFF',
              '--ae-panel': '#101013',
              '--ae-chip': 'rgba(255,255,255,0.08)',
              '--ae-chip-active': 'rgba(255,255,255,0.14)',
              '--ae-border': 'var(--ae-chip-active)',
              '--ae-text': '#F7F4EC',
              '--ae-muted': 'rgba(255,255,255,0.55)',
              '--ae-faint': 'rgba(255,255,255,0.35)',
              '--ae-gold-text': '#E8D9B8',
              '--i2-bg': '#060607',
              '--i2-surface': '#101013',
              '--i2-surface-raised': '#17171B',
              '--i2-surface-sunken': '#0A0A0C',
              '--i2-fill-secondary': '#1C1C21',
              '--i2-border': 'rgba(255,255,255,0.10)',
              '--i2-separator': 'rgba(255,255,255,0.10)',
              '--i2-text': '#F5F2EA',
              '--i2-text-secondary': 'rgba(245,242,234,0.62)',
              '--i2-text-tertiary': 'rgba(245,242,234,0.40)',
            } as React.CSSProperties)
          : ({
              backgroundColor: '#F4F1EA',
              color: '#191713',
              '--ae-panel': '#FBF9F4',
              '--ae-chip': 'rgba(25,23,19,0.06)',
              '--ae-chip-active': 'rgba(25,23,19,0.12)',
              '--ae-border': 'rgba(25,23,19,0.12)',
              '--ae-text': '#191713',
              '--ae-muted': 'rgba(25,23,19,0.58)',
              '--ae-faint': 'rgba(25,23,19,0.38)',
              '--ae-gold-text': '#8A6D3B',
              '--i2-bg': '#F4F1EA',
              '--i2-surface': '#FBF9F4',
              '--i2-surface-raised': '#FFFFFF',
              '--i2-surface-sunken': '#ECE7DC',
              '--i2-fill-secondary': '#E7E1D3',
              '--i2-border': 'rgba(25,23,19,0.12)',
              '--i2-separator': 'rgba(25,23,19,0.12)',
              '--i2-text': '#191713',
              '--i2-text-secondary': 'rgba(25,23,19,0.62)',
              '--i2-text-tertiary': 'rgba(25,23,19,0.42)',
            } as React.CSSProperties))
      }
    >
      {/* 舞台顶栏：品牌 + 三模式分段切换 */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 pt-3 sm:px-5 sm:pt-4">
        <span
          className="hidden items-center gap-2 rounded-full border border-[var(--ae-border)] bg-[var(--ae-chip)] px-4 py-2 text-[13px] tracking-[0.42em] text-[var(--ae-text)] min-[420px]:inline-flex"
          style={{ fontFamily: SERIF }}
        >
          <span
            className="inline-block h-1.5 w-1.5 rounded-full"
            style={{ background: GOLD }}
            aria-hidden="true"
          />
          ONE
        </span>
        <div
          className="ml-auto flex items-center rounded-full border border-[var(--ae-border)] bg-[var(--ae-chip)] p-1"
          role="tablist"
          aria-label="实时翻译显示模式"
        >
          {VIEW_MODES.map((m) => {
            const active = viewMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChangeViewMode(m.id)}
                className={`rounded-full px-3.5 py-1.5 text-[13px] transition cursor-pointer sm:px-5 ${
                  active ? 'bg-[var(--ae-chip-active)] font-medium text-[var(--ae-text)]' : 'text-[var(--ae-muted)] hover:text-[var(--ae-text)]'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 状态 + 语气（自然/优雅/简洁，接现有 translationTone） */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-3 sm:px-6">
        <span className="inline-flex items-center gap-2 text-xs text-[var(--ae-muted)]">
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ background: lifecycle === 'recording' ? '#E5484D' : GOLD }}
            aria-hidden="true"
          />
          {statusText}
        </span>
        <div className="flex items-center rounded-full border border-[var(--ae-border)] bg-[var(--ae-chip)] p-0.5" aria-label="译文语气">
          {TONES.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tone === t.id}
              onClick={() => onChangeTone(t.id)}
              className={`rounded-full px-3 py-1 text-xs transition cursor-pointer ${
                tone === t.id ? 'bg-[var(--ae-chip-active)] text-[var(--ae-gold-text)]' : 'text-[var(--ae-muted)] hover:text-[var(--ae-text)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* 模式舞台：切换翻转过渡 */}
      <div key={viewMode} className="aether-flip-in flex min-h-0 flex-1 flex-col">
        {viewMode === 'compare' && <div className="flex min-h-0 flex-1 flex-col">{children}</div>}

        {viewMode === 'immersive' && (
          <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden px-6 py-8 text-center">
            <WaveformLines active={lifecycle === 'recording'} dark={theme === 'dark'} subscribeAudioLevel={subscribeAudioLevel} />
            <div className="relative z-10 flex max-w-3xl flex-col items-center">
              {previousTranslated && (
                <p className="mb-5 line-clamp-2 text-sm leading-relaxed text-[var(--ae-faint)]" style={{ fontFamily: SERIF }}>
                  {previousTranslated}
                </p>
              )}
              {latestTranslated || latestSource ? (
                <>
                  {latestSource && (
                    <p
                      dir={latestSourceRtl ? 'rtl' : 'ltr'}
                      className="mb-4 max-w-2xl text-[15px] leading-relaxed text-[var(--ae-muted)] sm:text-base"
                    >
                      {latestSource}
                    </p>
                  )}
                  <p
                    dir={latestTranslatedRtl ? 'rtl' : 'ltr'}
                    className="break-words text-[clamp(32px,7.5vw,58px)] font-normal leading-[1.28] text-[var(--ae-text)]"
                    style={{ fontFamily: SERIF }}
                  >
                    {latestTranslated || '正在生成译文…'}
                  </p>
                </>
              ) : (
                <p
                  className="text-[clamp(36px,9vw,64px)] font-normal leading-tight text-[var(--ae-text)]"
                  style={{ fontFamily: SERIF }}
                >
                  静候声波
                </p>
              )}
              <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
                {isLive ? (
                  <button
                    type="button"
                    onClick={onStopLive}
                    className="inline-flex h-11 items-center gap-2 rounded-full border border-[var(--ae-border)] bg-[var(--ae-chip)] px-6 text-sm text-[var(--ae-gold-text)] transition hover:bg-[var(--ae-chip-active)] cursor-pointer"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    停止倾听
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onStartLive}
                    className="inline-flex h-11 items-center gap-2 rounded-full border border-[var(--ae-border)] bg-[var(--ae-chip)] px-6 text-sm text-[var(--ae-gold-text)] transition hover:bg-[var(--ae-chip-active)] cursor-pointer"
                  >
                    <Mic className="h-4 w-4" />
                    开始倾听
                  </button>
                )}
                {onReplayLatest && latestTranslated && (
                  <button
                    type="button"
                    onClick={onReplayLatest}
                    className="inline-flex h-11 items-center gap-2 rounded-full border border-[var(--ae-border)] px-5 text-sm text-[var(--ae-muted)] transition hover:text-[var(--ae-text)] cursor-pointer"
                  >
                    <Volume2 className="h-4 w-4" />
                    朗读
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onChangeViewMode('compare')}
                  className="inline-flex h-11 items-center rounded-full border border-[var(--ae-border)] px-6 text-sm text-[var(--ae-muted)] transition hover:text-[var(--ae-text)] cursor-pointer"
                >
                  退出沉浸
                </button>
              </div>
              <p className="mt-6 text-xs tracking-wide text-[var(--ae-faint)]">
                {otherLanguageLabel} ⇄ {myLanguageLabel}
              </p>
            </div>
          </div>
        )}

        {viewMode === 'face' && (
          <div className="flex min-h-0 flex-1 flex-col gap-2 px-3 pb-3 pt-3 sm:px-5 sm:pb-5">
            {/* 对方半屏：180° 翻转 */}
            <div className="flex min-h-0 flex-1 rotate-180 flex-col justify-between rounded-[22px] border border-[var(--ae-border)] bg-[var(--ae-panel)] p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full bg-[var(--ae-chip)] px-4 py-1.5 text-[13px] text-[var(--ae-text)]">
                  {otherLanguageLabel}
                </span>
                <button
                  type="button"
                  onClick={() => onTriggerHalfMic('B')}
                  className="inline-flex h-10 items-center gap-2 rounded-full px-5 text-sm cursor-pointer"
                  style={{
                    background: isLive && activeSpeakerDir === 'B' ? '#B3261E' : 'var(--ae-chip-active)',
                    color: isLive && activeSpeakerDir === 'B' ? '#fff' : 'var(--ae-text)',
                  }}
                >
                  <Mic className="h-4 w-4" />
                  {isLive && activeSpeakerDir === 'B' ? '停止' : '对方说话'}
                </button>
              </div>
              <div className="my-auto overflow-y-auto py-3">
                <p
                  dir={otherRtl ? 'rtl' : 'ltr'}
                  className="break-words text-[clamp(24px,6vw,40px)] leading-snug text-[var(--ae-text)]"
                  style={{ fontFamily: SERIF }}
                >
                  {faceOtherText || '等待译文显示…'}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center justify-center">
              <button
                type="button"
                onClick={onSwapLanguages}
                aria-label="交换语言方向"
                title="交换语言方向"
                className="flex h-12 w-12 items-center justify-center rounded-full border border-[var(--ae-border)] bg-[var(--ae-panel)] text-[var(--ae-gold-text)] transition hover:bg-[var(--ae-chip-active)] cursor-pointer"
              >
                <ArrowUpDown className="h-5 w-5" />
              </button>
            </div>

            {/* 我方半屏 */}
            <div className="flex min-h-0 flex-1 flex-col justify-between rounded-[22px] border border-[var(--ae-border)] bg-[var(--ae-panel)] p-5">
              <div className="my-auto overflow-y-auto py-3">
                <p
                  dir={myRtl ? 'rtl' : 'ltr'}
                  className="break-words text-[clamp(24px,6vw,40px)] leading-snug text-[var(--ae-text)]"
                  style={{ fontFamily: SERIF }}
                >
                  {faceMeText || '点击下方按钮开始说话…'}
                </p>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full bg-[var(--ae-chip)] px-4 py-1.5 text-[13px] text-[var(--ae-text)]">
                  {myLanguageLabel}
                </span>
                <button
                  type="button"
                  onClick={() => onTriggerHalfMic('A')}
                  className="inline-flex h-10 items-center gap-2 rounded-full px-5 text-sm cursor-pointer"
                  style={{
                    background: isLive && activeSpeakerDir === 'A' ? '#B3261E' : 'var(--ae-chip-active)',
                    color: isLive && activeSpeakerDir === 'A' ? '#fff' : 'var(--ae-text)',
                  }}
                >
                  <Mic className="h-4 w-4" />
                  {isLive && activeSpeakerDir === 'A' ? '停止' : '我方说话'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
