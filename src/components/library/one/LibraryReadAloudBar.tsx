import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Languages,
  Moon,
  Pause,
  Play,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import {
  prefetchExpressiveSpeech,
  speakExpressively,
  stopExpressiveSpeech,
  type SpeechEngineUsed,
} from '../../../utils/expressiveSpeech.ts';
import { carryPhraseToAi, openInterpreterWithText } from '../../../services/oneStudyBridge.ts';

export interface LibraryReadAloudBarProps {
  open: boolean;
  bookId: string;
  bookTitle: string;
  chunks: string[];
  lang?: string;
  locale?: string;
  rate: number;
  onRateChange: (rate: number) => void;
  isDark?: boolean;
  uiLocale?: 'zh' | 'en' | 'ar';
  /** Triggered whenever the active chunk changes so the reader can highlight / scroll. */
  onActiveChunkChange?: (chunkIndex: number, chunkText: string) => void;
  /** Triggered when the final chunk on the current page/chapter finishes naturally (auto-page-turn). */
  onChunksFinished?: () => void;
  /** Changing this key while continuous playback is active auto-starts chunk 0 of the new page. */
  pageKey?: string | number;
  /** Optional honest message when the current page has no readable text layer yet. */
  emptyNotice?: string;
  onClose: () => void;
}

const SPEED_STEPS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0];
const SLEEP_STEPS: Array<0 | 15 | 30 | 60> = [0, 15, 30, 60];
const FALLBACK_PREF_KEY = 'one_library_tts_offline_fb_v1';
const ANCHOR_KEY_PREFIX = 'one_library_tts_anchor_v1:';

function readOfflinePref(): boolean {
  try {
    const v = window.localStorage.getItem(FALLBACK_PREF_KEY);
    return v === null ? true : v === '1';
  } catch {
    return true;
  }
}

function saveAnchor(bookId: string, pageKey: string | number | undefined, chunkIndex: number) {
  try {
    window.localStorage.setItem(
      `${ANCHOR_KEY_PREFIX}${bookId}`,
      JSON.stringify({ pageKey: String(pageKey ?? ''), chunkIndex, updatedAt: Date.now() }),
    );
  } catch {}
}

function engineLabel(engine: SpeechEngineUsed | null, uiLocale: 'zh' | 'en' | 'ar'): string {
  if (!engine || engine === 'gemini') return '';
  if (engine === 'piper') {
    return uiLocale === 'en' ? 'Backup neural voice' : uiLocale === 'ar' ? 'صوت بديل' : '已切换备用人声';
  }
  if (engine === 'proxy') {
    return uiLocale === 'en' ? 'Proxy voice' : uiLocale === 'ar' ? 'صوت احتياطي' : '已切换代理语音';
  }
  return uiLocale === 'en' ? 'Offline device voice' : uiLocale === 'ar' ? 'صوت الجهاز' : '已切换离线保底语音';
}

export const LibraryReadAloudBar: React.FC<LibraryReadAloudBarProps> = ({
  open,
  bookId,
  bookTitle,
  chunks,
  lang,
  locale,
  rate,
  onRateChange,
  isDark = false,
  uiLocale = 'zh',
  onActiveChunkChange,
  onChunksFinished,
  pageKey,
  emptyNotice,
  onClose,
}) => {
  const isZh = uiLocale === 'zh';
  const isArUi = uiLocale === 'ar';
  const [playing, setPlaying] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [engineUsed, setEngineUsed] = useState<SpeechEngineUsed | null>(null);
  const [offlineFallback, setOfflineFallback] = useState<boolean>(readOfflinePref);
  const [sleepMinutes, setSleepMinutes] = useState<0 | 15 | 30 | 60>(0);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number>(0);
  const [errorNote, setErrorNote] = useState<string>('');

  const playingRef = useRef(false);
  const continuousRef = useRef(false);
  const idxRef = useRef(0);
  const chunksRef = useRef<string[]>(chunks);
  const pageKeyRef = useRef<string | number | undefined>(pageKey);
  const prevPageKeyRef = useRef<string | number | undefined>(pageKey);
  const onChunksFinishedRef = useRef(onChunksFinished);
  const onActiveChunkChangeRef = useRef(onActiveChunkChange);

  chunksRef.current = chunks;
  onChunksFinishedRef.current = onChunksFinished;
  onActiveChunkChangeRef.current = onActiveChunkChange;

  const stopPlayback = useCallback((resetContinuous = true) => {
    playingRef.current = false;
    if (resetContinuous) continuousRef.current = false;
    setPlaying(false);
    stopExpressiveSpeech();
  }, []);

  const playChunkAt = useCallback(
    (idx: number) => {
      const list = chunksRef.current;
      if (list.length === 0) {
        stopPlayback(false);
        return;
      }
      if (idx < 0) idx = 0;
      if (idx >= list.length) {
        if (onChunksFinishedRef.current && continuousRef.current) {
          setErrorNote('');
          onChunksFinishedRef.current();
          return;
        }
        stopPlayback(true);
        return;
      }
      idxRef.current = idx;
      setActiveIdx(idx);
      setErrorNote('');
      playingRef.current = true;
      continuousRef.current = true;
      setPlaying(true);
      const currentText = list[idx];
      saveAnchor(bookId, pageKeyRef.current, idx);
      onActiveChunkChangeRef.current?.(idx, currentText);

      // Exact cache-key prefetch for next chunk
      if (idx + 1 < list.length) {
        void prefetchExpressiveSpeech({
          text: list[idx + 1],
          lang,
          module: 'library',
          emotion: 'storyteller',
          locale,
        });
      }

      void speakExpressively({
        text: currentText,
        lang,
        module: 'library',
        emotion: 'storyteller',
        rate,
        locale,
        allowBrowserFallback: offlineFallback,
        onEngineUsed: (eng) => setEngineUsed(eng),
        onEnd: () => {
          if (!playingRef.current) return;
          if (idxRef.current === idx) {
            playChunkAt(idx + 1);
          }
        },
        onError: () => {
          if (!playingRef.current) return;
          setErrorNote(
            isZh
              ? '当前段语音暂不可用，可开启离线保底或切换下一句。'
              : isArUi
                ? 'تعذّر تشغيل هذا المقطع حاليًا.'
                : 'Audio unavailable for this sentence. Try offline fallback or skip.',
          );
          stopPlayback(true);
        },
      });
    },
    [bookId, isArUi, isZh, lang, locale, offlineFallback, rate, stopPlayback],
  );

  // Start playing automatically when opened with readable chunks
  const didAutoStartRef = useRef(false);
  useEffect(() => {
    if (!open) {
      didAutoStartRef.current = false;
      stopPlayback(true);
      setErrorNote('');
      setEngineUsed(null);
      return;
    }
    if (!didAutoStartRef.current && chunks.length > 0) {
      didAutoStartRef.current = true;
      playChunkAt(0);
    }
  }, [chunks.length, open, playChunkAt, stopPlayback]);

  // Auto-resume smoothly when the reader flips to the next page while continuous-reading
  useEffect(() => {
    const changed = pageKey !== undefined && prevPageKeyRef.current !== pageKey;
    if (changed) {
      prevPageKeyRef.current = pageKey;
      pageKeyRef.current = pageKey;
      setActiveIdx(0);
      idxRef.current = 0;
      if (open && continuousRef.current && chunks.length > 0) {
        playChunkAt(0);
      }
    }
  }, [chunks.length, open, pageKey, playChunkAt]);

  // Stop speech cleanly on unmount
  useEffect(() => {
    return () => {
      playingRef.current = false;
      continuousRef.current = false;
      stopExpressiveSpeech();
    };
  }, []);

  // Sleep timer countdown
  useEffect(() => {
    if (sleepMinutes === 0 || !playing) {
      setSleepRemainingSec(sleepMinutes * 60);
      return;
    }
    const tick = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev <= 1) {
          stopPlayback(true);
          setSleepMinutes(0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(tick);
  }, [playing, sleepMinutes, stopPlayback]);

  // OS / Lock-screen MediaSession integration
  useEffect(() => {
    if (!open || typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      if (typeof MediaMetadata !== 'undefined') {
        ms.metadata = new MediaMetadata({
          title: bookTitle,
          artist: chunks[activeIdx]?.slice(0, 48) || (isZh ? 'ONE 图书馆听读' : 'ONE Library Audio'),
        });
      }
      ms.playbackState = playing ? 'playing' : 'paused';
      ms.setActionHandler('play', () => playChunkAt(idxRef.current));
      ms.setActionHandler('pause', () => stopPlayback(true));
      ms.setActionHandler('previoustrack', () => playChunkAt(Math.max(0, idxRef.current - 1)));
      ms.setActionHandler('nexttrack', () => playChunkAt(idxRef.current + 1));
    } catch {}
    return () => {
      try {
        ms.setActionHandler('play', null);
        ms.setActionHandler('pause', null);
        ms.setActionHandler('previoustrack', null);
        ms.setActionHandler('nexttrack', null);
      } catch {}
    };
  }, [activeIdx, bookTitle, chunks, isZh, open, playChunkAt, playing, stopPlayback]);

  if (!open) return null;

  const surfaceBg = isDark ? 'rgba(24, 24, 28, 0.92)' : 'rgba(250, 247, 241, 0.94)';
  const borderCol = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(42,32,20,0.14)';
  const inkCol = isDark ? '#F5F2EC' : '#1E1B16';
  const mutedCol = isDark ? 'rgba(245,242,236,0.62)' : 'rgba(30,27,22,0.58)';
  const currentPreview = chunks[activeIdx] || '';
  const isArabicText = /[\u0600-\u06FF]/.test(currentPreview);
  const fallbackCaption = engineLabel(engineUsed, uiLocale);

  const cycleRate = () => {
    const idx = SPEED_STEPS.findIndex((s) => Math.abs(s - rate) < 0.05);
    const next = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
    onRateChange(next);
  };

  const cycleSleep = () => {
    const idx = SLEEP_STEPS.indexOf(sleepMinutes);
    const next = SLEEP_STEPS[(idx + 1) % SLEEP_STEPS.length];
    setSleepMinutes(next);
    setSleepRemainingSec(next * 60);
  };

  const toggleOfflineFallback = () => {
    setOfflineFallback((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(FALLBACK_PREF_KEY, next ? '1' : '0');
      } catch {}
      return next;
    });
  };

  return (
    <div
      dir={isArUi ? 'rtl' : 'ltr'}
      role="region"
      aria-label={isZh ? '图书馆听读播放器' : 'Library Read Aloud Player'}
      className="fixed bottom-[max(14px,var(--one-safe-bottom))] left-1/2 -translate-x-1/2 z-[230] w-[min(680px,calc(100vw-24px))] rounded-2xl border px-3.5 py-2.5 shadow-[0_18px_48px_rgba(0,0,0,0.18)] backdrop-blur-2xl"
      style={{ backgroundColor: surfaceBg, borderColor: borderCol, color: inkCol }}
    >
      <div className="flex items-center gap-2">
        {/* Transport controls */}
        <button
          type="button"
          onClick={() => playChunkAt(Math.max(0, activeIdx - 1))}
          disabled={chunks.length === 0 || activeIdx <= 0}
          aria-label={isZh ? '上一句' : 'Previous sentence'}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border disabled:opacity-30 cursor-pointer"
          style={{ borderColor: borderCol }}
        >
          <ChevronLeft className={`h-4 w-4 ${isArUi ? 'rotate-180' : ''}`} />
        </button>

        <button
          type="button"
          onClick={() => {
            if (playing) stopPlayback(true);
            else playChunkAt(activeIdx);
          }}
          disabled={chunks.length === 0}
          aria-label={playing ? (isZh ? '暂停朗读' : 'Pause') : isZh ? '继续朗读' : 'Play'}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#9B5B2E] text-white transition active:scale-95 disabled:opacity-35 cursor-pointer"
        >
          {playing ? <Pause className="h-4.5 w-4.5" /> : <Play className="h-4.5 w-4.5 ms-0.5" />}
        </button>

        <button
          type="button"
          onClick={() => playChunkAt(activeIdx + 1)}
          disabled={chunks.length === 0}
          aria-label={isZh ? '下一句' : 'Next sentence'}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border disabled:opacity-30 cursor-pointer"
          style={{ borderColor: borderCol }}
        >
          <ChevronRight className={`h-4 w-4 ${isArUi ? 'rotate-180' : ''}`} />
        </button>

        {/* Current sentence preview */}
        <div className="min-w-0 flex-1 px-1.5">
          <div className="flex items-center gap-2 text-[11px]" style={{ color: mutedCol }}>
            <Volume2 className="h-3.5 w-3.5 shrink-0" />
            <span className="tabular-nums font-mono">
              {chunks.length > 0 ? `${Math.min(activeIdx + 1, chunks.length)} / ${chunks.length}` : '0 / 0'}
            </span>
            {fallbackCaption && (
              <span className="truncate opacity-85">· {fallbackCaption}</span>
            )}
          </div>
          <p
            dir={isArabicText ? 'rtl' : 'ltr'}
            className="mt-0.5 truncate text-[12.5px] leading-snug"
            style={{ fontFamily: isArabicText ? "'Noto Naskh Arabic', 'Amiri', serif" : undefined }}
          >
            {chunks.length === 0
              ? emptyNotice || (isZh ? '本页暂无可朗读文字，请先运行 OCR 识别。' : 'No readable text on this page yet.')
              : currentPreview}
          </p>
        </div>

        {/* Speed / Sleep / Offline / Close */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={cycleRate}
            aria-label={isZh ? '切换朗读倍速' : 'Playback speed'}
            className="min-h-[36px] min-w-[44px] rounded-lg border px-2 text-[11.5px] font-mono tabular-nums cursor-pointer"
            style={{ borderColor: borderCol }}
          >
            {rate.toFixed(rate % 1 === 0 ? 1 : 2)}×
          </button>

          <button
            type="button"
            onClick={cycleSleep}
            aria-label={isZh ? '睡眠定时' : 'Sleep timer'}
            className="hidden sm:inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2 text-[11px] font-mono tabular-nums cursor-pointer"
            style={{
              borderColor: sleepMinutes > 0 ? '#9B5B2E' : borderCol,
              color: sleepMinutes > 0 ? '#9B5B2E' : mutedCol,
            }}
          >
            <Moon className="h-3.5 w-3.5" />
            <span>
              {sleepMinutes > 0 ? `${Math.ceil(sleepRemainingSec / 60)}m` : isZh ? '定时' : 'Timer'}
            </span>
          </button>

          <button
            type="button"
            onClick={toggleOfflineFallback}
            title={
              isZh
                ? '在线语音故障时允许使用设备离线语音保底'
                : 'Allow device offline voice if online engines fail'
            }
            className="hidden md:inline-flex min-h-[36px] items-center rounded-lg border px-2 text-[11px] cursor-pointer whitespace-nowrap"
            style={{
              borderColor: offlineFallback ? '#9B5B2E' : borderCol,
              color: offlineFallback ? '#9B5B2E' : mutedCol,
            }}
          >
            {isZh ? (offlineFallback ? '离线保底开' : '仅在线声') : offlineFallback ? 'Offline OK' : 'Online'}
          </button>

          {chunks[activeIdx] && (
            <>
              <button
                type="button"
                onClick={() => {
                  stopPlayback(true);
                  openInterpreterWithText({
                    origin: 'library',
                    text: chunks[activeIdx].slice(0, 600),
                    sourceLanguage: isArabicText ? 'ar' : lang === 'en' ? 'en' : 'zh',
                    targetLanguage: isArabicText ? 'zh' : 'en',
                  });
                }}
                title={isZh ? '送到实时翻译' : 'Send to Live Translate'}
                className="hidden sm:inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2 text-[11px] cursor-pointer whitespace-nowrap"
                style={{ borderColor: borderCol, color: mutedCol }}
              >
                <Languages className="h-3.5 w-3.5" />
                <span>{isZh ? '翻译' : 'Translate'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  stopPlayback(true);
                  carryPhraseToAi({
                    origin: 'library',
                    sourceText: chunks[activeIdx].slice(0, 800),
                    sourceLanguage: isArabicText ? 'ar' : lang,
                    note: bookTitle,
                    isZh,
                  });
                }}
                title={isZh ? '请 ONE AI 精讲当前段落' : 'Explain current passage with ONE AI'}
                className="hidden sm:inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2 text-[11px] cursor-pointer whitespace-nowrap"
                style={{ borderColor: borderCol, color: mutedCol }}
              >
                <Sparkles className="h-3.5 w-3.5 text-[#9B5B2E]" />
                <span>{isZh ? 'AI 精讲' : 'Ask AI'}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              stopPlayback(true);
              onClose();
            }}
            aria-label={isZh ? '关闭听读' : 'Close reader audio'}
            className="flex h-9 w-9 items-center justify-center rounded-full border cursor-pointer"
            style={{ borderColor: borderCol }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {errorNote && (
        <div className="mt-1.5 text-[11.5px] text-[#B45309] dark:text-[#F59E0B]">{errorNote}</div>
      )}
    </div>
  );
};
