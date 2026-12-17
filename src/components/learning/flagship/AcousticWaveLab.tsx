import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Square,
  Volume2,
} from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import { speakExpressively } from '../../../utils/expressiveSpeech.ts';
import {
  flagshipApi,
  type AcousticAttemptRecord,
  type FlagshipLang,
  type ShadowAlignResponse,
  type WordTimingCue,
} from '../flagshipApi.ts';
import {
  base64WavToUint8Array,
  computeRms,
  detectYinPitchHz,
  downsampleToContour,
  encodeMonoWavBase64,
} from '../yinPitchTracker.ts';

interface AcousticWaveLabProps {
  lang: Language;
  studyLang: FlagshipLang;
  initialSentence?: string;
  prompts: Array<{
    id: string;
    level: string;
    text: string;
    unvocalized?: string;
    zh: string;
    focusPhonemes: string[];
  }>;
  history: AcousticAttemptRecord[];
  onAttemptRecorded: () => void;
  onContinueNextStep?: () => void;
}

const SPEED_OPTIONS = [0.65, 0.85, 1.0, 1.25] as const;

export const AcousticWaveLab: React.FC<AcousticWaveLabProps> = ({
  lang,
  studyLang,
  initialSentence,
  prompts,
  history,
  onAttemptRecorded,
  onContinueNextStep,
}) => {
  const isZh = lang === 'zh';
  const [targetText, setTargetText] = useState(
    initialSentence || prompts[0]?.text || 'الْبَلَاغَةُ هِيَ مُطَابَقَةُ الْكَلَامِ لِمُقْتَضَى الْحَالِ.'
  );
  const [selectedPromptZh, setSelectedPromptZh] = useState(prompts[0]?.zh || '');
  const [alignData, setAlignData] = useState<ShadowAlignResponse | null>(null);
  const [alignLoading, setAlignLoading] = useState(false);

  const [playbackRate, setPlaybackRate] = useState<number>(1.0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);
  const [abLoop, setAbLoop] = useState<{ startIdx: number; endIdx: number } | null>(null);
  const [activeCueIdx, setActiveCueIdx] = useState<number>(-1);
  const [showUnvocalized, setShowUnvocalized] = useState(false);

  const [recState, setRecState] = useState<'idle' | 'recording' | 'analyzing'>('idle');
  const [micError, setMicError] = useState<string | null>(null);
  const [liveF0Hz, setLiveF0Hz] = useState(0);
  const [liveDb, setLiveDb] = useState(0);
  const [liveContour, setLiveContour] = useState<number[]>([]);
  const [latestAttempt, setLatestAttempt] = useState<AcousticAttemptRecord | null>(history[0] || null);
  const [selectedPhonemeIdx, setSelectedPhonemeIdx] = useState(0);
  const [savedWordFeedback, setSavedWordFeedback] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const decodedBufferRef = useRef<AudioBuffer | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const playRafRef = useRef<number | null>(null);

  const recStreamRef = useRef<MediaStream | null>(null);
  const recCtxRef = useRef<AudioContext | null>(null);
  const recProcRef = useRef<ScriptProcessorNode | null>(null);
  const recChunksRef = useRef<Float32Array[]>([]);
  const recPitchHistoryRef = useRef<number[]>([]);
  const recRmsPeakRef = useRef<number>(0);
  const recVoicedCountRef = useRef<number>(0);
  const recTotalFramesRef = useRef<number>(0);
  const recStartedAtRef = useRef<number>(0);

  useEffect(() => {
    if (initialSentence && initialSentence.trim()) {
      setTargetText(initialSentence.trim());
    }
  }, [initialSentence]);

  const stopNativePlayback = useCallback(() => {
    if (playRafRef.current) {
      cancelAnimationFrame(playRafRef.current);
      playRafRef.current = null;
    }
    try {
      sourceNodeRef.current?.stop();
      sourceNodeRef.current?.disconnect();
    } catch {}
    sourceNodeRef.current = null;
    setIsPlaying(false);
  }, []);

  const loadReferenceAlignment = useCallback(
    async (textToLoad: string) => {
      stopNativePlayback();
      setAlignLoading(true);
      decodedBufferRef.current = null;
      setCurrentMs(0);
      setActiveCueIdx(-1);
      setAbLoop(null);

      try {
        const res = await flagshipApi.shadowAlign(textToLoad, studyLang);
        setAlignData(res);
        if (res.audioBase64) {
          const ctx = audioCtxRef.current || new AudioContext();
          audioCtxRef.current = ctx;
          const ab = base64WavToUint8Array(res.audioBase64);
          decodedBufferRef.current = await ctx.decodeAudioData(ab);
        }
      } catch (err: any) {
        setMicError(err?.message || (isZh ? '参考音轨加载失败' : 'Failed to load reference audio'));
      } finally {
        setAlignLoading(false);
      }
    },
    [isZh, stopNativePlayback, studyLang]
  );

  useEffect(() => {
    loadReferenceAlignment(targetText);
    return () => {
      stopNativePlayback();
    };
  }, [targetText, studyLang, loadReferenceAlignment, stopNativePlayback]);

  const playFromMs = useCallback(
    async (startMs = 0, endMsOverride?: number) => {
      const buffer = decodedBufferRef.current;
      if (!buffer) {
        void speakExpressively({
          text: targetText,
          lang: studyLang === 'ar' ? 'ar' : studyLang === 'zh' ? 'zh' : 'en',
          locale: studyLang === 'ar' ? 'ar-SA' : 'en-US',
          module: 'language',
          rate: playbackRate,
        });
        return;
      }
      stopNativePlayback();
      const ctx = audioCtxRef.current || new AudioContext();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') await ctx.resume();

      const durationMs = buffer.duration * 1000;
      const safeStart = Math.max(0, Math.min(durationMs - 80, startMs));
      const loopBounds =
        abLoop && alignData?.cues
          ? {
              startMs: alignData.cues[abLoop.startIdx]?.startMs ?? safeStart,
              endMs: alignData.cues[abLoop.endIdx]?.endMs ?? durationMs,
            }
          : null;

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = playbackRate;
      src.connect(ctx.destination);
      sourceNodeRef.current = src;

      const offsetSec = safeStart / 1000;
      const clipDurationSec = endMsOverride ? Math.max(0.15, (endMsOverride - safeStart) / 1000) : undefined;
      if (clipDurationSec) {
        src.start(0, offsetSec, clipDurationSec);
      } else {
        src.start(0, offsetSec);
      }
      setIsPlaying(true);

      const startedCtxAt = ctx.currentTime;
      const cues = alignData?.cues || [];

      const tick = () => {
        const elapsedMs = (ctx.currentTime - startedCtxAt) * 1000 * playbackRate;
        const posMs = safeStart + elapsedMs;
        setCurrentMs(posMs);

        const idx = cues.findIndex((c) => posMs >= c.startMs && posMs <= c.endMs);
        setActiveCueIdx(idx);

        if (loopBounds && posMs >= loopBounds.endMs && !endMsOverride) {
          playFromMs(loopBounds.startMs);
          return;
        }
        if (posMs >= (endMsOverride ?? durationMs)) {
          stopNativePlayback();
          setActiveCueIdx(-1);
          return;
        }
        playRafRef.current = requestAnimationFrame(tick);
      };
      playRafRef.current = requestAnimationFrame(tick);

      src.onended = () => {
        if (playRafRef.current) cancelAnimationFrame(playRafRef.current);
        setIsPlaying(false);
      };
    },
    [abLoop, alignData?.cues, playbackRate, stopNativePlayback, studyLang, targetText]
  );

  const handleCueClick = (cue: WordTimingCue, idx: number, shiftLoop: boolean) => {
    if (shiftLoop) {
      if (!abLoop) {
        setAbLoop({ startIdx: idx, endIdx: idx });
      } else {
        const s = Math.min(abLoop.startIdx, idx);
        const e = Math.max(abLoop.startIdx, idx);
        setAbLoop({ startIdx: s, endIdx: e });
      }
      return;
    }
    setActiveCueIdx(idx);
    playFromMs(cue.startMs, cue.endMs);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(320, rect.width || 680);
    const height = Math.max(180, rect.height || 200);
    canvas.width = width * dpr;
    canvas.height = height * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const isDark = document.documentElement.classList.contains('dark');
    ctx.fillStyle = isDark ? '#0F0F10' : '#FBF9F5';
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = isDark ? 'rgba(234,234,234,0.08)' : '#E6E4DF';
    ctx.lineWidth = 1;
    [80, 140, 200, 280, 360].forEach((hz) => {
      const y = height - ((hz - 65) / 360) * (height - 28) - 14;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();

      ctx.fillStyle = isDark ? '#A39E93' : '#736C62';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillText(`${hz}Hz`, 6, Math.max(11, y - 3));
    });

    const refContour = alignData?.pitchContourHz || [];
    const rmsContour = alignData?.rmsContour || [];
    if (rmsContour.length > 0) {
      const barW = width / rmsContour.length;
      ctx.fillStyle = isDark ? 'rgba(2,132,199,0.16)' : 'rgba(2,132,199,0.12)';
      rmsContour.forEach((r, i) => {
        const barH = Math.min(height * 0.45, r * height * 1.4);
        ctx.fillRect(i * barW, height - barH, Math.max(1, barW - 1), barH);
      });
    }

    const drawContour = (arr: number[], stroke: string, lineWidth: number) => {
      if (!arr.length) return;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      let drawing = false;
      ctx.beginPath();
      arr.forEach((hz, i) => {
        if (hz <= 0) {
          if (drawing) {
            ctx.stroke();
            ctx.beginPath();
            drawing = false;
          }
          return;
        }
        const x = (i / Math.max(1, arr.length - 1)) * (width - 42) + 36;
        const y = height - ((hz - 65) / 360) * (height - 28) - 14;
        if (!drawing) {
          ctx.moveTo(x, y);
          drawing = true;
        } else {
          ctx.lineTo(x, y);
        }
      });
      if (drawing) ctx.stroke();
    };

    drawContour(refContour, '#0284C7', 2.25);

    const userContour =
      recState === 'recording'
        ? downsampleToContour(liveContour, 64)
        : latestAttempt?.pitchContourHz || [];
    drawContour(userContour, '#059669', 2.25);

    if (alignData?.durationMs && currentMs > 0) {
      const ratio = Math.min(1, currentMs / alignData.durationMs);
      const px = ratio * (width - 42) + 36;
      ctx.strokeStyle = '#FF4F00';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
      ctx.stroke();
    }
  }, [alignData, currentMs, latestAttempt, liveContour, recState]);

  const stopRecordingAndDiagnose = useCallback(async () => {
    if (recState !== 'recording') return;
    setRecState('analyzing');

    try {
      recProcRef.current?.disconnect();
    } catch {}
    recStreamRef.current?.getTracks().forEach((tr) => tr.stop());

    const sampleRate = recCtxRef.current?.sampleRate || 16000;
    try {
      await recCtxRef.current?.close();
    } catch {}
    recCtxRef.current = null;

    const durationMs = Math.max(0, Date.now() - recStartedAtRef.current);
    const totalFrames = Math.max(1, recTotalFramesRef.current);
    const voicedRatio = recVoicedCountRef.current / totalFrames;
    const rmsPeak = recRmsPeakRef.current;
    const contour = downsampleToContour(recPitchHistoryRef.current, 64);
    const voicedHz = contour.filter((h) => h > 0);
    const learnerF0AvgHz = voicedHz.length
      ? Math.round(voicedHz.reduce((a, b) => a + b, 0) / voicedHz.length)
      : 0;
    const wordEstSyllables = Math.max(1, targetText.trim().split(/\s+/).length * 2.3);
    const learnerSps =
      durationMs > 300 && voicedRatio > 0.08
        ? Math.round((wordEstSyllables / (durationMs / 1000)) * 10) / 10
        : 0;

    const audioBase64 = encodeMonoWavBase64(recChunksRef.current, sampleRate);

    try {
      const res = await flagshipApi.acousticDiagnose({
        lang: studyLang,
        targetText,
        audioBase64,
        audioMimeType: 'audio/wav',
        durationMs,
        voicedRatio,
        rmsPeak,
        learnerF0AvgHz,
        referenceF0AvgHz: alignData?.avgF0Hz || 0,
        learnerSps,
        pitchContourHz: contour,
        referenceContourHz: alignData?.pitchContourHz || [],
      });
      setLatestAttempt(res.attempt);
      setSelectedPhonemeIdx(0);
      onAttemptRecorded();
    } catch (err: any) {
      setMicError(err?.message || (isZh ? '声学诊断请求失败' : 'Acoustic diagnosis failed'));
    } finally {
      setRecState('idle');
      setLiveF0Hz(0);
      setLiveDb(0);
    }
  }, [alignData, isZh, onAttemptRecorded, recState, studyLang, targetText]);

  const startRecording = async () => {
    if (recState !== 'idle') return;
    stopNativePlayback();
    setMicError(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
      });
      recStreamRef.current = stream;

      const ctx = new AudioContext();
      recCtxRef.current = ctx;
      if (ctx.state === 'suspended') await ctx.resume();

      const source = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(2048, 1, 1);
      recProcRef.current = proc;

      recChunksRef.current = [];
      recPitchHistoryRef.current = [];
      recRmsPeakRef.current = 0;
      recVoicedCountRef.current = 0;
      recTotalFramesRef.current = 0;
      recStartedAtRef.current = Date.now();
      setLiveContour([]);

      proc.onaudioprocess = (ev) => {
        const input = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        copy.set(input);
        recChunksRef.current.push(copy);

        const rms = computeRms(copy);
        if (rms > recRmsPeakRef.current) recRmsPeakRef.current = rms;
        const db = rms > 1e-6 ? Math.max(0, Math.min(100, Math.round(100 + 20 * Math.log10(rms)))) : 0;
        setLiveDb(db);

        const hz = detectYinPitchHz(copy, ctx.sampleRate);
        recTotalFramesRef.current += 1;
        if (hz > 0) recVoicedCountRef.current += 1;
        recPitchHistoryRef.current.push(hz);
        setLiveF0Hz(hz);
        setLiveContour([...recPitchHistoryRef.current]);
      };

      source.connect(proc);
      proc.connect(ctx.destination);
      setRecState('recording');
    } catch (err: any) {
      setMicError(err?.message || (isZh ? '无法访问麦克风，请授权浏览器录音权限' : 'Microphone access denied'));
    }
  };

  useEffect(() => {
    return () => {
      try {
        recProcRef.current?.disconnect();
      } catch {}
      recStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      try {
        recCtxRef.current?.close();
      } catch {}
    };
  }, []);

  const addProblemWordToFsrs = async (word: string, cue: string) => {
    try {
      await flagshipApi.addFsrsCard({
        lang: studyLang,
        word,
        vocalizedText: word,
        meaning: cue,
        contextSentence: targetText,
        sourceType: 'acoustic',
        sourceBookTitle: '声学实验室易错纠偏',
      });
      setSavedWordFeedback(isZh ? `已将「${word}」送入 FSRS-5 复习队列` : `Added "${word}" to FSRS-5`);
      setTimeout(() => setSavedWordFeedback(null), 3500);
    } catch {}
  };

  const activeIssues = latestAttempt?.phonemeIssues || [];
  const selectedIssue = activeIssues[selectedPhonemeIdx] || activeIssues[0] || null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E6E4DF] dark:border-white/15 pb-4">
        <div>
          <p className="text-xs text-[#736C62] dark:text-[#A39E93] font-tabular">
            {isZh ? 'STEP 02 / 逐词高光声学对齐 · REAL-TIME YIN F0 PITCH & PHONEME LAB' : 'STEP 02 / ALIGNED SHADOWING & ACOUSTIC WAVE LAB'}
          </p>
          <h2 className="mt-1 text-xl font-semibold text-[#1C1917] dark:text-[#EAEAEA]">
            {isZh ? '真实声学音高波形对比 & 音素纠偏' : 'Real Acoustic Pitch Contour & Phoneme Coach'}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {prompts.slice(0, 3).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setTargetText(p.text);
                setSelectedPromptZh(p.zh);
              }}
              className={`min-h-[40px] border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                targetText === p.text
                  ? 'border-[#FF4F00] bg-[#FF4F00]/10 text-[#FF4F00]'
                  : 'border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] text-[#736C62] dark:text-[#A39E93]'
              }`}
            >
              {p.level} · {p.focusPhonemes[0] || p.id}
            </button>
          ))}
        </div>
      </div>

      <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-xs text-[#736C62] dark:text-[#A39E93]">
            <span>{isZh ? '点击任意词语单点定位发音；Shift+点击设定 A-B 复读区间' : 'Click word to hear; Shift+Click for A-B loop'}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {studyLang === 'ar' && (
              <button
                type="button"
                onClick={() => setShowUnvocalized((v) => !v)}
                className="min-h-[38px] border border-[#E6E4DF] dark:border-white/15 px-3 text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00] cursor-pointer"
              >
                {showUnvocalized ? (isZh ? '恢复全标音 (التشكيل)' : 'Show Tashkeel') : isZh ? '无标音盲读测试' : 'Hide Tashkeel'}
              </button>
            )}
            <input
              type="text"
              value={targetText}
              onChange={(e) => {
                setTargetText(e.target.value);
                setSelectedPromptZh('');
              }}
              placeholder={isZh ? '输入自定义句子...' : 'Custom target sentence...'}
              className="min-h-[38px] w-60 border border-[#E6E4DF] dark:border-white/15 bg-[#FBF9F5] dark:bg-[#0F0F10] px-3 text-xs text-[#1C1917] dark:text-[#EAEAEA] focus:outline-none focus:border-[#FF4F00]"
            />
          </div>
        </div>

        <div
          dir={studyLang === 'ar' ? 'rtl' : 'ltr'}
          lang={studyLang}
          className="flex flex-wrap gap-2 py-2"
        >
          {(alignData?.cues || targetText.split(/\s+/).map((w, i) => ({ index: i, word: w, startMs: 0, endMs: 0, stressed: false, syllables: 1 }))).map(
            (cue, idx) => {
              const displayWord =
                studyLang === 'ar' && showUnvocalized
                  ? cue.word.replace(/[\u064B-\u065F\u0670\u0640]/g, '')
                  : cue.word;
              const isActive = activeCueIdx === idx;
              const inLoop = abLoop ? idx >= abLoop.startIdx && idx <= abLoop.endIdx : false;
              return (
                <button
                  key={`${cue.word}_${idx}`}
                  type="button"
                  onClick={(e) => handleCueClick(cue, idx, e.shiftKey)}
                  className={`min-h-[44px] border px-3 py-1.5 transition-colors cursor-pointer ${
                    isActive
                      ? 'border-[#FF4F00] bg-[#FF4F00] text-white'
                      : inLoop
                        ? 'border-[#0284C7] bg-[#0284C7]/10 text-[#0284C7]'
                        : 'border-[#E6E4DF] dark:border-white/15 bg-[#FBF9F5] dark:bg-[#0F0F10] text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00]'
                  }`}
                >
                  <span
                    className={
                      studyLang === 'ar' ? 'font-calligraphy text-2xl sm:text-3xl leading-normal' : 'text-lg sm:text-xl font-medium'
                    }
                  >
                    {displayWord}
                  </span>
                </button>
              );
            }
          )}
        </div>

        {selectedPromptZh && (
          <p className="text-xs text-[#736C62] dark:text-[#A39E93]">{selectedPromptZh}</p>
        )}

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#736C62] dark:text-[#A39E93] font-tabular">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2 w-4 bg-[#0284C7]" />
                <span>{isZh ? `母语参考 F0 (${alignData?.avgF0Hz || 0} Hz)` : `Reference F0 (${alignData?.avgF0Hz || 0} Hz)`}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2 w-4 bg-[#059669]" />
                <span>
                  {recState === 'recording'
                    ? isZh
                      ? `实时录音 F0: ${liveF0Hz || '--'} Hz`
                      : `Live F0: ${liveF0Hz || '--'} Hz`
                    : isZh
                      ? `你的发音 F0 (${latestAttempt?.learnerF0AvgHz || '--'} Hz)`
                      : `Your F0 (${latestAttempt?.learnerF0AvgHz || '--'} Hz)`}
                </span>
              </span>
            </div>
            <span>{alignLoading ? (isZh ? '加载 24kHz 原声...' : 'Loading WAV...') : `${Math.round((alignData?.durationMs || 0) / 100) / 10}s`}</span>
          </div>

          <div className="relative border border-[#E6E4DF] dark:border-white/15">
            <canvas ref={canvasRef} className="block h-[200px] w-full" />
            {recState === 'recording' && (
              <div className="absolute top-2.5 right-3 flex items-center gap-2 text-xs font-semibold font-tabular text-[#FF4F00]">
                <span>REC · {liveDb} dB · {liveF0Hz ? `${liveF0Hz} Hz` : '...'}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E6E4DF] dark:border-white/10 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => (isPlaying ? stopNativePlayback() : playFromMs(abLoop && alignData?.cues ? alignData.cues[abLoop.startIdx]?.startMs || 0 : 0))}
              className="inline-flex min-h-[44px] items-center gap-2 border border-[#1C1917] dark:border-white/25 bg-[#1C1917] dark:bg-[#EAEAEA] px-4 py-2 text-xs font-semibold text-white dark:text-[#0F0F10] hover:bg-[#FF4F00] dark:hover:bg-[#FF4F00] dark:hover:text-white transition-colors cursor-pointer"
            >
              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              <span>{isPlaying ? (isZh ? '停止示范' : 'Stop') : isZh ? '播放原生对比音轨' : 'Play Reference'}</span>
            </button>

            <div className="flex items-center border border-[#E6E4DF] dark:border-white/15">
              {SPEED_OPTIONS.map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => setPlaybackRate(rate)}
                  className={`min-h-[42px] px-2.5 text-xs font-tabular cursor-pointer ${
                    playbackRate === rate
                      ? 'bg-[#FF4F00] text-white font-semibold'
                      : 'bg-white dark:bg-[#171719] text-[#736C62] dark:text-[#A39E93] hover:text-[#1C1917] dark:hover:text-[#EAEAEA]'
                  }`}
                >
                  {rate}×
                </button>
              ))}
            </div>

            {abLoop && (
              <button
                type="button"
                onClick={() => setAbLoop(null)}
                className="inline-flex min-h-[42px] items-center gap-1.5 border border-[#0284C7] px-3 text-xs font-medium text-[#0284C7] cursor-pointer"
              >
                <Repeat className="h-3.5 w-3.5" />
                <span>{isZh ? '清除 A-B 复读' : 'Clear A-B Loop'}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {recState === 'recording' ? (
              <button
                type="button"
                onClick={stopRecordingAndDiagnose}
                className="inline-flex min-h-[46px] items-center gap-2 bg-[#FF4F00] px-6 text-xs font-semibold text-white cursor-pointer"
              >
                <Square className="h-4 w-4" />
                <span>{isZh ? '结束录音并执行声学评测' : 'Stop & Analyze Audio'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={recState === 'analyzing'}
                onClick={startRecording}
                className="inline-flex min-h-[46px] items-center gap-2 bg-[#FF4F00] px-6 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <Mic className="h-4 w-4" />
                <span>
                  {recState === 'analyzing'
                    ? isZh
                      ? '多模态原音频解析中...'
                      : 'Analyzing Audio...'
                    : isZh
                      ? '按此录制跟读（真原音频分析）'
                      : 'Record Pronunciation'}
                </span>
              </button>
            )}
          </div>
        </div>

        {micError && (
          <div className="border border-[#DC2626] bg-[#DC2626]/5 px-4 py-2.5 text-xs text-[#DC2626]">
            {micError}
          </div>
        )}
      </div>

      {latestAttempt && (
        <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] p-5 space-y-4">
            {latestAttempt.heardNothing ? (
              <div className="border border-[#D97706] bg-[#D97706]/5 p-4 text-xs leading-relaxed text-[#1C1917] dark:text-[#EAEAEA]">
                <div className="font-semibold text-[#D97706]">
                  {isZh ? '诚实音频校验：未检测到有效人声 (0 分不虚假鼓励)' : 'Honest Audio Check: No clear speech detected'}
                </div>
                <p className="mt-1">{latestAttempt.honestNotice}</p>
                <p className="mt-1 text-[#736C62] dark:text-[#A39E93]">{latestAttempt.coachingNote}</p>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E6E4DF] dark:border-white/10 pb-4">
                  <div className="flex items-baseline gap-3">
                    <span className="text-3xl font-semibold font-tabular text-[#1C1917] dark:text-[#EAEAEA]">
                      {latestAttempt.overallScore}
                    </span>
                    <span className="text-xs text-[#736C62] dark:text-[#A39E93]">
                      {isZh ? '声学综合分' : 'Acoustic Score'}
                    </span>
                  </div>
                  <div className="flex gap-4 text-xs font-tabular text-[#736C62] dark:text-[#A39E93]">
                    <span>{isZh ? `音素清晰度 ${latestAttempt.phoneticClarityScore}` : `Clarity ${latestAttempt.phoneticClarityScore}`}</span>
                    <span>{isZh ? `韵律贴合 ${latestAttempt.prosodyScore}` : `Prosody ${latestAttempt.prosodyScore}`}</span>
                    <span>{isZh ? `语速 ${latestAttempt.learnerSps} syl/s` : `${latestAttempt.learnerSps} syl/s`}</span>
                  </div>
                </div>

                {latestAttempt.transcript && (
                  <div className="text-xs text-[#736C62] dark:text-[#A39E93]">
                    <span>{isZh ? '模型原音听写结果：' : 'Heard Verbatim: '}</span>
                    <span className="font-medium text-[#1C1917] dark:text-[#EAEAEA]">{latestAttempt.transcript}</span>
                  </div>
                )}

                <p className="text-sm leading-relaxed text-[#1C1917] dark:text-[#EAEAEA]">
                  {latestAttempt.coachingNote}
                </p>

                {activeIssues.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <div className="text-xs font-medium text-[#736C62] dark:text-[#A39E93]">
                      {isZh ? '点击词语查看音素与口腔发音动作纠正：' : 'Phoneme Articulatory Drill:'}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {activeIssues.map((iss, i) => {
                        const color =
                          iss.status === 'accurate'
                            ? 'border-[#059669] text-[#059669]'
                            : iss.status === 'shift'
                              ? 'border-[#D97706] text-[#D97706]'
                              : 'border-[#DC2626] text-[#DC2626]';
                        return (
                          <button
                            key={`${iss.word}_${i}`}
                            type="button"
                            onClick={() => setSelectedPhonemeIdx(i)}
                            className={`min-h-[38px] border px-3 text-xs font-medium cursor-pointer ${color} ${
                              selectedPhonemeIdx === i ? 'bg-[#F3EFE7] dark:bg-white/10' : 'bg-white dark:bg-[#0F0F10]'
                            }`}
                          >
                            {iss.word} · {iss.targetPhoneme}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] p-5 flex flex-col justify-between space-y-4">
            {selectedIssue ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-[#E6E4DF] dark:border-white/10 pb-2">
                  <span className="text-xs font-medium text-[#736C62] dark:text-[#A39E93]">
                    {isZh ? '口腔声道发音微调指引' : 'Articulatory Coaching'}
                  </span>
                  <span className="text-xs font-tabular font-semibold text-[#FF4F00]">
                    {selectedIssue.targetPhoneme}
                  </span>
                </div>
                <div className="text-base font-semibold text-[#1C1917] dark:text-[#EAEAEA]">{selectedIssue.word}</div>
                <div className="text-xs text-[#736C62] dark:text-[#A39E93]">{selectedIssue.detectedIssue}</div>
                <div className="border border-[#E6E4DF] dark:border-white/10 bg-[#FBF9F5] dark:bg-[#0F0F10] p-3 text-xs leading-relaxed text-[#1C1917] dark:text-[#EAEAEA]">
                  {selectedIssue.articulatoryCue}
                </div>
                <button
                  type="button"
                  onClick={() => addProblemWordToFsrs(selectedIssue.word, `${selectedIssue.targetPhoneme}: ${selectedIssue.articulatoryCue}`)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 border border-[#E6E4DF] dark:border-white/15 px-3 text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5 text-[#FF4F00]" />
                  <span>{isZh ? '将此薄弱词加入 FSRS 5.0 复习' : 'Save weak word to FSRS-5'}</span>
                </button>
                {savedWordFeedback && (
                  <div className="text-[11px] text-[#059669]">{savedWordFeedback}</div>
                )}
              </div>
            ) : (
              <div className="text-xs text-[#736C62] dark:text-[#A39E93]">
                {isZh
                  ? '完成录音对比后，此处将显示喉音/重读/清浊辅音的逐音口腔部位纠正提示。'
                  : 'Phoneme-level tongue, lip & pharyngeal coaching appears here after recording.'}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={startRecording}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 border border-[#E6E4DF] dark:border-white/15 px-3 text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{isZh ? '再试一遍' : 'Retry'}</span>
              </button>
              {onContinueNextStep && (
                <button
                  type="button"
                  onClick={onContinueNextStep}
                  className="min-h-[44px] flex-1 border border-[#1C1917] dark:border-white/30 px-3 text-xs font-semibold text-[#1C1917] dark:text-[#EAEAEA] hover:bg-[#1C1917] hover:text-white dark:hover:bg-[#EAEAEA] dark:hover:text-[#0F0F10] cursor-pointer"
                >
                  {isZh ? 'Step 03 · 词根与精读 →' : 'Step 03 · Morphology →'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
