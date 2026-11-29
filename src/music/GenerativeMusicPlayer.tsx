import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, RefreshCw, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { Language } from '../types/index.ts';
import {
  GENERATIVE_STYLES,
  GenerativeMusicEngine,
  type GenerativeStyleId,
} from './generativeEngine.ts';

interface GenerativeMusicPlayerProps {
  lang: Language;
  /** 生成音乐开始播放时回调（父组件停掉嵌入播放器，避免重叠） */
  onPlaybackStart?: () => void;
  /** 父组件递增此值时停止生成音乐（如嵌入曲目开始播放） */
  externalStopKey?: number;
}

const STYLE_KEY = 'one-gen-music-style';
const VOLUME_KEY = 'one-gen-music-volume';

function readStoredStyle(): GenerativeStyleId {
  try {
    const v = localStorage.getItem(STYLE_KEY);
    if (v === 'calm' || v === 'focus' || v === 'sleep' || v === 'energy') return v;
  } catch {
    /* ignore */
  }
  return 'calm';
}

function readStoredVolume(): number {
  try {
    const v = Number(localStorage.getItem(VOLUME_KEY));
    if (Number.isFinite(v) && v >= 0 && v <= 1) return v;
  } catch {
    /* ignore */
  }
  return 0.8;
}

export const GenerativeMusicPlayer: React.FC<GenerativeMusicPlayerProps> = ({
  lang,
  onPlaybackStart,
  externalStopKey = 0,
}) => {
  const isZh = lang === 'zh';
  const engineRef = useRef<GenerativeMusicEngine | null>(null);
  const [playing, setPlaying] = useState(false);
  const [style, setStyle] = useState<GenerativeStyleId>(() => readStoredStyle());
  const [volume, setVolume] = useState<number>(() => readStoredVolume());
  const [trackNo, setTrackNo] = useState(0);
  const [starting, setStarting] = useState(false);
  const styleRef = useRef(style);
  styleRef.current = style;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;

  const getEngine = (): GenerativeMusicEngine => {
    if (!engineRef.current) {
      const engine = new GenerativeMusicEngine();
      engine.setVolume(volumeRef.current);
      engine.onStateChange = (s) => setPlaying(s === 'playing');
      engineRef.current = engine;
    }
    return engineRef.current;
  };

  // 组件卸载时彻底停止并释放 AudioContext
  useEffect(() => {
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  // 父组件要求停止（如嵌入曲目开始播放）
  const firstStopKeyRef = useRef(true);
  useEffect(() => {
    if (firstStopKeyRef.current) {
      firstStopKeyRef.current = false;
      return;
    }
    engineRef.current?.stop();
  }, [externalStopKey]);

  const startNewTrack = async (nextStyle: GenerativeStyleId) => {
    const engine = getEngine();
    setStarting(true);
    try {
      onPlaybackStart?.();
      await engine.next(nextStyle);
      setTrackNo((n) => n + 1);
    } finally {
      setStarting(false);
    }
  };

  const handleTogglePlay = async () => {
    const engine = getEngine();
    if (playing) {
      engine.pause();
      return;
    }
    if (engine.state === 'paused') {
      onPlaybackStart?.();
      await engine.resume();
      return;
    }
    await startNewTrack(styleRef.current);
  };

  const handleNext = async () => {
    await startNewTrack(styleRef.current);
  };

  const handleStyleChange = async (next: GenerativeStyleId) => {
    setStyle(next);
    styleRef.current = next;
    try {
      localStorage.setItem(STYLE_KEY, next);
    } catch {
      /* ignore */
    }
    if (playing) {
      await startNewTrack(next);
    }
  };

  const handleVolume = (v: number) => {
    setVolume(v);
    volumeRef.current = v;
    getEngine().setVolume(v);
    try {
      localStorage.setItem(VOLUME_KEY, String(v));
    } catch {
      /* ignore */
    }
  };

  const activeMeta = GENERATIVE_STYLES.find((s) => s.id === style);

  return (
    <div className="i2-card mb-4 rounded-2xl border border-sky-300/30 bg-gradient-to-br from-sky-50/90 via-white/70 to-cyan-50/60 p-3.5 shadow-2xs dark:border-sky-300/20 dark:from-sky-500/10 dark:via-white/[0.04] dark:to-cyan-500/10 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-600/10 text-sky-600 dark:bg-sky-400/15 dark:text-sky-300">
            <Sparkles className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="whitespace-nowrap text-sm font-semibold text-slate-900 dark:text-white">
                {isZh ? '随机生成音乐' : 'Generative Music'}
              </h3>
              {playing && (
                <span className="flex items-end gap-[2px]" aria-hidden>
                  {[0, 1, 2, 3].map((i) => (
                    <span
                      key={i}
                      className="w-[3px] animate-pulse rounded-full bg-sky-500 dark:bg-sky-400"
                      style={{ height: `${6 + (i % 3) * 4}px`, animationDelay: `${i * 0.14}s` }}
                    />
                  ))}
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              {isZh
                ? `每次都不一样 · 无限播放${trackNo > 0 ? ` · 第 ${trackNo} 首` : ''}`
                : `Different every time · endless${trackNo > 0 ? ` · track ${trackNo}` : ''}`}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleTogglePlay()}
            disabled={starting}
            title={playing ? (isZh ? '暂停' : 'Pause') : isZh ? '播放' : 'Play'}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-sky-600 text-white shadow-xs transition hover:bg-sky-500 disabled:opacity-50 dark:bg-white dark:text-slate-900"
          >
            {playing ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>
          <button
            type="button"
            onClick={() => void handleNext()}
            disabled={starting}
            title={isZh ? '换一首（重新随机生成）' : 'New random track'}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white/70 px-3 text-xs font-medium text-slate-700 transition hover:border-sky-300 hover:text-sky-700 disabled:opacity-50 dark:border-white/12 dark:bg-white/5 dark:text-slate-200 dark:hover:border-sky-400/40 dark:hover:text-sky-300"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${starting ? 'animate-spin' : ''}`} />
            <span>{isZh ? '换一首' : 'New'}</span>
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {GENERATIVE_STYLES.map((s) => {
          const active = style === s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => void handleStyleChange(s.id)}
              title={isZh ? s.descZh : s.descEn}
              className={`min-h-[34px] whitespace-nowrap rounded-lg px-3 text-xs font-medium transition ${
                active
                  ? 'bg-slate-900 text-white dark:bg-sky-500/25 dark:text-sky-200'
                  : 'bg-white/60 text-slate-600 hover:bg-white hover:text-slate-900 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white'
              }`}
            >
              {isZh ? s.zh : s.en}
            </button>
          );
        })}

        <div className="ml-auto flex min-w-[130px] flex-1 items-center gap-2 sm:max-w-[190px]">
          {volume <= 0.01 ? (
            <VolumeX className="h-4 w-4 shrink-0 text-slate-400" />
          ) : (
            <Volume2 className="h-4 w-4 shrink-0 text-slate-400" />
          )}
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(e) => handleVolume(Number(e.target.value))}
            aria-label={isZh ? '生成音乐音量' : 'Generative music volume'}
            className="h-1.5 w-full cursor-pointer accent-sky-600"
          />
        </div>
      </div>

      <p className="mt-2 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
        {isZh
          ? `${activeMeta?.descZh || ''} · 浏览器实时生成，不占流量；锁屏会自动暂停，回到页面继续。`
          : `${activeMeta?.descEn || ''} · Generated live in your browser; pauses on lock screen and resumes on return.`}
      </p>
    </div>
  );
};

export default GenerativeMusicPlayer;
