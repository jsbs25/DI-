import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Mic, Play, Square, Volume2, XCircle } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { speakExpressively, stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';
import {
  ARABIC_MINIMAL_PAIRS,
  ENGLISH_CONNECTED_DRILLS,
} from './arabicMorphology.ts';

const SPEAKING_SEC_KEY = 'earth_one_speaking_seconds_v1';

export function getSpeakingSecondsToday(): number {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const raw = window.localStorage.getItem(SPEAKING_SEC_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed?.day === today && typeof parsed.seconds === 'number') return parsed.seconds;
    return 0;
  } catch {
    return 0;
  }
}

function addSpeakingSeconds(deltaSec: number) {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const cur = getSpeakingSecondsToday();
    window.localStorage.setItem(SPEAKING_SEC_KEY, JSON.stringify({ day: today, seconds: cur + Math.max(1, Math.round(deltaSec)) }));
  } catch {}
}

function drawEnvelope(canvas: HTMLCanvasElement | null, samples: number[], color: string) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = color;
  const barCount = samples.length;
  if (!barCount) return;
  const step = w / barCount;
  const barW = Math.max(2, step * 0.62);
  for (let i = 0; i < barCount; i++) {
    const amp = Math.max(0.06, Math.min(1, samples[i]));
    const bh = amp * (h * 0.82);
    const x = i * step + (step - barW) / 2;
    const y = (h - bh) / 2;
    ctx.fillRect(x, y, barW, bh);
  }
}

function buildReferenceCadence(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < 48; i++) {
    const ch = text.charCodeAt(i % Math.max(1, text.length)) || 64;
    const wave = Math.sin(i * 0.42) * 0.25 + 0.55;
    const mod = ((ch % 11) / 11) * 0.4;
    out.push(Math.min(0.95, Math.max(0.14, wave * 0.65 + mod * 0.55)));
  }
  return out;
}

export interface DualWaveformShadowStudioProps {
  lang: Language;
  targetLang: 'ar' | 'en';
  dialectLocale: string;
  onSpeakingUpdated?: () => void;
}

export const DualWaveformShadowStudio: React.FC<DualWaveformShadowStudioProps> = ({
  lang,
  targetLang,
  dialectLocale,
  onSpeakingUpdated,
}) => {
  const isZh = lang === 'zh';
  const [speed, setSpeed] = useState<0.75 | 1.0 | 1.15>(1.0);
  const [pairIdx, setPairIdx] = useState(0);
  const [enDrillIdx, setEnDrillIdx] = useState(0);

  // Blind listening quiz for Arabic minimal pairs
  const [blindTarget, setBlindTarget] = useState<'A' | 'B'>('A');
  const [quizAnswer, setQuizAnswer] = useState<'A' | 'B' | null>(null);

  // Local microphone recording (privacy-first: stays 100% in browser memory)
  const [recording, setRecording] = useState(false);
  const [micError, setMicError] = useState('');
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [recordDurationSec, setRecordDurationSec] = useState(0);

  const refCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const userCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const recordedUrlRef = useRef<string | null>(null);

  const activePair = ARABIC_MINIMAL_PAIRS[pairIdx % ARABIC_MINIMAL_PAIRS.length];
  const activeEnDrill = ENGLISH_CONNECTED_DRILLS[enDrillIdx % ENGLISH_CONNECTED_DRILLS.length];
  const activeTargetText = targetLang === 'ar' ? `${activePair.wordA} · ${activePair.wordB}` : activeEnDrill.sentence;

  useEffect(() => {
    drawEnvelope(refCanvasRef.current, buildReferenceCadence(activeTargetText), '#0284c7');
  }, [activeTargetText]);

  const cleanupRecording = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    try {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    } catch {}
    streamRef.current = null;
    try {
      void audioCtxRef.current?.close();
    } catch {}
    audioCtxRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      cleanupRecording();
      stopExpressiveSpeech();
      if (recordedUrlRef.current) URL.revokeObjectURL(recordedUrlRef.current);
    };
  }, [cleanupRecording]);

  const startRecording = async () => {
    setMicError('');
    stopExpressiveSpeech();
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMicError(isZh ? '当前浏览器不支持本地麦克风录音。' : 'Local microphone recording is unavailable in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const chunks: Blob[] = [];
      const mr = new MediaRecorder(stream);
      mediaRecorderRef.current = mr;
      startedAtRef.current = Date.now();

      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      mr.onstop = () => {
        const dur = Math.max(0.5, (Date.now() - startedAtRef.current) / 1000);
        setRecordDurationSec(Number(dur.toFixed(1)));
        addSpeakingSeconds(dur);
        onSpeakingUpdated?.();
        const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
        if (recordedUrlRef.current) URL.revokeObjectURL(recordedUrlRef.current);
        const url = URL.createObjectURL(blob);
        recordedUrlRef.current = url;
        setRecordedUrl(url);

        // Decode real recorded waveform amplitudes
        void blob.arrayBuffer().then(async (buf) => {
          try {
            const ctx = new AudioContext();
            const audioBuf = await ctx.decodeAudioData(buf);
            const raw = audioBuf.getChannelData(0);
            const bars = 48;
            const block = Math.max(1, Math.floor(raw.length / bars));
            const amps: number[] = [];
            for (let i = 0; i < bars; i++) {
              let peak = 0;
              for (let j = 0; j < block; j++) {
                const v = Math.abs(raw[i * block + j] || 0);
                if (v > peak) peak = v;
              }
              amps.push(Math.min(1, peak * 2.2));
            }
            drawEnvelope(userCanvasRef.current, amps, '#059669');
            void ctx.close();
          } catch {}
        });
        cleanupRecording();
      };

      // Live microphone waveform preview
      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const liveTick = () => {
        analyser.getByteTimeDomainData(data);
        const samples: number[] = [];
        const stride = Math.max(1, Math.floor(data.length / 48));
        for (let i = 0; i < 48; i++) {
          const val = Math.abs((data[i * stride] ?? 128) - 128) / 128;
          samples.push(Math.min(1, val * 2.8));
        }
        drawEnvelope(userCanvasRef.current, samples, '#059669');
        rafRef.current = requestAnimationFrame(liveTick);
      };
      liveTick();

      mr.start();
      setRecording(true);
    } catch {
      setMicError(isZh ? '未获得麦克风权限，请在浏览器设置中允许录音。' : 'Microphone permission denied.');
    }
  };

  const stopRecording = () => {
    try {
      mediaRecorderRef.current?.stop();
    } catch {}
    setRecording(false);
  };

  const playUserRecording = () => {
    if (!recordedUrl) return;
    const audio = new Audio(recordedUrl);
    audio.playbackRate = speed;
    void audio.play().catch(() => {});
  };

  const playDemo = (text: string) => {
    void speakExpressively({
      text,
      lang: targetLang === 'ar' ? (dialectLocale || 'ar-SA') : (dialectLocale || 'en-US'),
      module: 'language',
      emotion: 'warm_tutor',
    });
  };

  const triggerBlindTest = () => {
    const pick: 'A' | 'B' = Math.random() < 0.5 ? 'A' : 'B';
    setBlindTarget(pick);
    setQuizAnswer(null);
    playDemo(pick === 'A' ? activePair.wordA : activePair.wordB);
  };

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
      {/* Left 65% Dual-Waveform Stage */}
      <div className="lg:col-span-8 pa-surface rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-one-border)] pb-3.5">
          <div>
            <div className="text-[11px] text-[color:var(--color-one-text-dim)]">
              {targetLang === 'ar' ? (isZh ? '双波形对比 · 咽喉音与重辅音训练' : 'Dual-Waveform Shadowing · Arabic Phonetics') : (isZh ? '双波形对比 · 连读弱读与重音' : 'Dual-Waveform Shadowing · Connected Speech')}
            </div>
            <h2 className="mt-0.5 text-base font-semibold text-[color:var(--color-one-text)]">
              {targetLang === 'ar' ? activePair.contrastLabel : activeEnDrill.titleZh}
            </h2>
          </div>
          <div className="flex items-center border border-[var(--color-one-border)] rounded-lg p-0.5 text-[11px] font-mono tabular-nums">
            {([0.75, 1.0, 1.15] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setSpeed(r)}
                className={`min-h-[28px] px-2.5 rounded-md cursor-pointer ${
                  speed === r
                    ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                    : 'text-[color:var(--color-one-text-muted)]'
                }`}
              >
                {r}×
              </button>
            ))}
          </div>
        </div>

        {/* Target text display */}
        {targetLang === 'ar' ? (
          <div className="grid grid-cols-2 gap-4 text-center">
            {(['A', 'B'] as const).map((side) => {
              const word = side === 'A' ? activePair.wordA : activePair.wordB;
              const tr = side === 'A' ? activePair.translitA : activePair.translitB;
              const mean = side === 'A' ? activePair.meaningA : activePair.meaningB;
              return (
                <button
                  key={side}
                  type="button"
                  onClick={() => playDemo(word)}
                  className="rounded-xl border border-[var(--color-one-border)] p-4 hover:border-[var(--i2-brand)] transition cursor-pointer"
                >
                  <div dir="rtl" className="text-3xl font-semibold text-[color:var(--color-one-text)]" style={{ fontFamily: "'Amiri', serif" }}>
                    {word}
                  </div>
                  <div className="mt-1 font-mono text-xs text-[color:var(--color-one-text-dim)]">{tr}</div>
                  <div className="mt-0.5 text-xs text-[color:var(--color-one-text-muted)]">{mean}</div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--color-one-border)] p-4 space-y-2">
            <div className="text-lg font-medium text-[color:var(--color-one-text)]">{activeEnDrill.sentence}</div>
            <div className="font-mono text-xs text-[var(--i2-brand)]">{activeEnDrill.linkedGuide}</div>
            <div className="text-xs text-[color:var(--color-one-text-muted)]">{activeEnDrill.zh}</div>
          </div>
        )}

        {/* Dual Waveform Canvases */}
        <div className="space-y-3">
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-[color:var(--color-one-text-dim)]">
              <span>{isZh ? '示范节奏参考波形' : 'Reference cadence envelope'}</span>
              <span className="font-mono tabular-nums">{dialectLocale}</span>
            </div>
            <canvas ref={refCanvasRef} width={640} height={56} className="w-full h-14 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface)]/40" />
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-[color:var(--color-one-text-dim)]">
              <span>{isZh ? '我的真实录音波形（仅留本地设备，不上传云端）' : 'Your local recording waveform (stays on device)'}</span>
              <span className="font-mono tabular-nums">{recordDurationSec > 0 ? `${recordDurationSec}s` : '—'}</span>
            </div>
            <canvas ref={userCanvasRef} width={640} height={56} className="w-full h-14 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface)]/40" />
          </div>
        </div>

        {micError && (
          <div className="rounded-lg border border-rose-300 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {micError}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => playDemo(targetLang === 'ar' ? `${activePair.wordA}، ${activePair.wordB}` : activeEnDrill.sentence)}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-[var(--color-one-border)] px-4 text-xs font-medium cursor-pointer"
          >
            <Volume2 className="h-4 w-4" />
            <span>{isZh ? '听示范' : 'Play Model'}</span>
          </button>

          {!recording ? (
            <button
              type="button"
              onClick={() => void startRecording()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[var(--i2-brand)] px-4 text-xs font-medium text-[var(--i2-on-brand)] cursor-pointer"
            >
              <Mic className="h-4 w-4" />
              <span>{isZh ? '录制跟读' : 'Record'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={stopRecording}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-xs font-medium text-white cursor-pointer"
            >
              <Square className="h-3.5 w-3.5" />
              <span>{isZh ? '停止录音' : 'Stop'}</span>
            </button>
          )}

          {recordedUrl && (
            <button
              type="button"
              onClick={playUserRecording}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-emerald-600/50 px-4 text-xs font-medium text-emerald-700 dark:text-emerald-400 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{isZh ? `回放我的录音 (${speed}×)` : `Replay Mine (${speed}×)`}</span>
            </button>
          )}
        </div>
      </div>

      {/* Right 35% Coaching & Blind Minimal-Pair Drill Deck */}
      <div className="lg:col-span-4 pa-surface rounded-xl p-5 space-y-4">
        {targetLang === 'ar' ? (
          <>
            <div className="border-b border-[var(--color-one-border)] pb-3">
              <div className="text-[11px] text-[color:var(--color-one-text-dim)]">{activePair.categoryZh}</div>
              <h3 className="mt-0.5 text-sm font-semibold">{isZh ? '发音位置口诀' : 'Articulation Tip'}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">
                {isZh ? activePair.tipZh : activePair.tipEn}
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-semibold">{isZh ? '盲听最小对立辨音' : 'Blind Minimal-Pair Quiz'}</div>
              <button
                type="button"
                onClick={triggerBlindTest}
                className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--color-one-border)] text-xs font-medium hover:border-[var(--i2-brand)] cursor-pointer"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>{isZh ? '播放随机测试音' : 'Play Random Sound'}</span>
              </button>
              <div className="grid grid-cols-2 gap-2">
                {(['A', 'B'] as const).map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    onClick={() => setQuizAnswer(choice)}
                    className="min-h-[40px] rounded-lg border border-[var(--color-one-border)] text-sm font-semibold cursor-pointer hover:border-[var(--i2-brand)]"
                    style={{ fontFamily: "'Amiri', serif" }}
                  >
                    {choice === 'A' ? activePair.wordA : activePair.wordB}
                  </button>
                ))}
              </div>
              {quizAnswer && (
                <div className={`flex items-center gap-1.5 text-xs ${quizAnswer === blindTarget ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                  {quizAnswer === blindTarget ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                  <span>
                    {quizAnswer === blindTarget
                      ? (isZh ? '听辨正确！注意继续分辨咽音厚度。' : 'Correct! Keep noting throat resonance.')
                      : (isZh ? `正确答案是 ${blindTarget === 'A' ? activePair.wordA : activePair.wordB}，再点一次对照听。` : `Answer: ${blindTarget === 'A' ? activePair.wordA : activePair.wordB}`)}
                  </span>
                </div>
              )}
            </div>

            <div className="border-t border-[var(--color-one-border)] pt-3 space-y-1.5">
              <div className="text-[11px] text-[color:var(--color-one-text-dim)]">{isZh ? '切换对立音组' : 'Switch Pair'}</div>
              <div className="flex flex-wrap gap-1.5">
                {ARABIC_MINIMAL_PAIRS.map((p, idx) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => { setPairIdx(idx); setQuizAnswer(null); }}
                    className={`rounded-md border px-2 py-1 text-[11px] cursor-pointer ${
                      idx === pairIdx
                        ? 'border-[var(--i2-brand)] bg-[var(--i2-brand)]/10 text-[color:var(--color-one-text)]'
                        : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)]'
                    }`}
                  >
                    {p.contrastLabel}
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="border-b border-[var(--color-one-border)] pb-3">
              <div className="text-[11px] text-[color:var(--color-one-text-dim)]">{activeEnDrill.pattern}</div>
              <h3 className="mt-0.5 text-sm font-semibold">{isZh ? '连读与节奏提示' : 'Rhythm Coaching'}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">
                {activeEnDrill.tipZh}
              </p>
            </div>
            <div className="space-y-2">
              {ENGLISH_CONNECTED_DRILLS.map((d, idx) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setEnDrillIdx(idx)}
                  className={`w-full rounded-lg border p-3 text-left text-xs cursor-pointer ${
                    idx === enDrillIdx
                      ? 'border-[var(--i2-brand)] bg-[var(--i2-brand)]/10 text-[color:var(--color-one-text)]'
                      : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)]'
                  }`}
                >
                  <div className="font-medium">{d.titleZh}</div>
                  <div className="mt-0.5 font-mono text-[11px] opacity-80">{d.pattern}</div>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
