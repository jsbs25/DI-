// ONE LANGUAGE INTELLIGENCE —— 发音训练（含实时声波波形 + 录音 A/B 对比）
// 目标句展示 + 示范朗读（谷歌声音）→ WebAudio AnalyserNode 实时声波 + MediaRecorder 录音 + 浏览器语音识别
// → 「播放我的录音 vs 听标准示范」A/B 对比 + 识别匹配度结果（诚实标注：识别匹配度而非音素级评分）
// + 阿拉伯语字母 / 长短元音专项提示 + 本轮进步记录。

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  History,
  Loader2,
  Mic,
  MicOff,
  Play,
  Repeat,
  RotateCcw,
  Square,
  Volume2,
  XCircle,
} from 'lucide-react';
import { speakExpressively, stopExpressiveSpeech } from '../../../utils/expressiveSpeech.ts';
import { accentVariantsFor, loadTutorAccent } from '../tutorPrefs.ts';
import type { Language } from '../../../types/index.ts';
import {
  errorMessage,
  formatDateTime,
  languageIntelApi,
  targetLangLabelZh,
  targetTextProps,
  type PronunciationCheckResult,
} from './api.ts';

export interface PronunciationLabProps {
  lang: Language;
  targetLang?: string;
}

/** 内置练习句（覆盖 8 门核心语言；阿拉伯语全标音方便练长短元音） */
const PRESET_SENTENCES: Record<string, string[]> = {
  ar: [
    'القِرَاءَةُ غِذَاءُ العَقْلِ وَمِفْتَاحُ العَالَمِ الوَاسِعِ.',
    'كُلُّ يَوْمٍ جَدِيدٍ هُوَ فُرْصَةٌ لِتَعَلُّمِ كَلِمَةٍ جَدِيدَةٍ.',
    'الصَّبْرُ وَالاسْتِمْرَارُ يَصْنَعَانِ الإِتْقَانَ الحَقِيقِيَّ.',
    'أُحِبُّ أَنْ أَتَعَلَّمَ اللُّغَةَ العَرَبِيَّةَ كُلَّ يَوْمٍ.',
  ],
  en: [
    'Reading opens a new window onto the world.',
    'Practice makes progress, one sentence at a time.',
    'Thank you for helping me learn today.',
  ],
  fr: [
    'La lecture ouvre une nouvelle fenêtre sur le monde.',
    'Chaque jour est une occasion d’apprendre quelque chose de nouveau.',
    'Merci beaucoup pour votre aide précieuse aujourd’hui.',
  ],
  es: [
    'La lectura abre una nueva ventana hacia el mundo.',
    'Cada día es una oportunidad para aprender una palabra nueva.',
    'Muchas gracias por ayudarme a practicar hoy.',
  ],
  ja: [
    '読書は世界への新しい窓を開いてくれます。',
    '毎日の小さな積み重ねが、確かな力になります。',
    '今日は一緒に練習してくれてありがとうございます。',
  ],
  ko: [
    '독서는 세상을 향한 새로운 창을 열어 줍니다.',
    '매일 조금씩 연습하면 분명히 실력이 늘어납니다.',
    '오늘 함께 연습해 주셔서 정말 감사합니다.',
  ],
  de: [
    'Lesen öffnet ein neues Fenster zur Welt.',
    'Jeder Tag ist eine Gelegenheit, etwas Neues zu lernen.',
    'Vielen Dank für deine geduldige Hilfe heute.',
  ],
  zh: [
    '阅读为思想打开一扇通往世界的新窗。',
    '每天刻意练习十分钟，日积月累便见成效。',
    '非常感谢你今天耐心陪我练习口语发音。',
  ],
};

/** 阿拉伯语字母与长短元音专项提示（静态学习提示，非评分） */
const ARABIC_TIPS = [
  { title: '长元音要拖够', body: 'ā（ا）、ī（ي）、ū（و）要比短元音长一倍左右：كِتَاب kitāb 的 ā 不能读短。' },
  { title: '短元音别吞掉', body: 'a / i / u 三个短元音（َ ِ ُ）在标音文本里都写出来了，读的时候每个都要出声。' },
  { title: '喉音分清楚', body: 'ح（ḥ，喉咙深处呼气）和 ه（h，轻呵气）不同；ع（ʿ）要从喉咙挤出来，ء（ʾ）是声门一顿。' },
  { title: '重辅音别轻读', body: 'ط（ṭ）、ص（ṣ）、ض（ḍ）、ظ（ẓ）是「重」辅音，舌头压低、声音更厚，和 ت س د ذ 区分开。' },
  { title: '叠音（shadda）读双倍', body: '带 ّ 的字母要读成双倍时长，如 مُحَمَّد 中间的 m 要停顿加倍。' },
];

interface SessionRecord {
  target: string;
  recognized: string;
  score: number;
  at: string;
}

export const PronunciationLab: React.FC<PronunciationLabProps> = ({ lang, targetLang = 'ar' }) => {
  const zh = lang === 'zh';
  const base = targetLang.toLowerCase().split('-')[0];
  const presets = PRESET_SENTENCES[base] ?? PRESET_SENTENCES.en;
  const [target, setTarget] = useState(presets[0]);
  const [customTarget, setCustomTarget] = useState('');
  const [recording, setRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [unsupported, setUnsupported] = useState(false);
  const [micDenied, setMicDenied] = useState(false);
  const [heardNothing, setHeardNothing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<PronunciationCheckResult | null>(null);
  const [records, setRecords] = useState<SessionRecord[]>([]);
  const [error, setError] = useState('');

  // A/B playback state
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const [recordedDurationSec, setRecordedDurationSec] = useState<number>(0);
  const [playingUser, setPlayingUser] = useState(false);
  const [playingAb, setPlayingAb] = useState(false);

  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordStartMsRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);
  const userAudioRef = useRef<HTMLAudioElement | null>(null);
  const recordedUrlRef = useRef<string | null>(null);
  const abCancelRef = useRef<boolean>(false);

  // Sync preset sentence when targetLang switches from the Hub header
  useEffect(() => {
    const nextPresets = PRESET_SENTENCES[base] ?? PRESET_SENTENCES.en;
    setTarget(nextPresets[0]);
    setResult(null);
    setTranscript('');
    setHeardNothing(false);
    setError('');
  }, [base]);

  const stopAudioCapture = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    } catch {}
    mediaRecorderRef.current = null;

    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {}
      }
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
  }, []);

  const stopPlayback = useCallback(() => {
    abCancelRef.current = true;
    setPlayingAb(false);
    stopExpressiveSpeech();
    if (userAudioRef.current) {
      try {
        userAudioRef.current.pause();
        userAudioRef.current.currentTime = 0;
      } catch {}
    }
    setPlayingUser(false);
  }, []);

  useEffect(() => {
    return () => {
      stopPlayback();
      stopAudioCapture();
      try {
        recognitionRef.current?.stop();
      } catch {}
      if (recordedUrlRef.current) {
        URL.revokeObjectURL(recordedUrlRef.current);
        recordedUrlRef.current = null;
      }
    };
  }, [stopAudioCapture, stopPlayback]);

  // Draw live WebAudio waveform on <canvas> while recording
  const startWaveformLoop = useCallback((analyser: AnalyserNode) => {
    const bufferLength = analyser.fftSize;
    const dataArray = new Uint8Array(bufferLength);

    const draw = () => {
      const canvas = canvasRef.current;
      if (!canvas || !analyserRef.current) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(240, Math.floor(rect.width * dpr));
      const targetH = Math.max(72, Math.floor(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      analyser.getByteTimeDomainData(dataArray);

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Subtle center baseline
      ctx.strokeStyle = 'rgba(201, 164, 107, 0.24)';
      ctx.lineWidth = Math.max(1, dpr);
      ctx.beginPath();
      ctx.moveTo(0, canvas.height / 2);
      ctx.lineTo(canvas.width, canvas.height / 2);
      ctx.stroke();

      // Acoustic waveform
      const strokeColor =
        getComputedStyle(canvas).getPropertyValue('--accent-brass').trim() || '#C9A46B';
      ctx.lineWidth = Math.max(2, 2.2 * dpr);
      ctx.strokeStyle = strokeColor;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();

      const sliceWidth = canvas.width / bufferLength;
      let x = 0;
      for (let i = 0; i < bufferLength; i++) {
        const v = (dataArray[i] - 128) / 128;
        const y = canvas.height / 2 + v * (canvas.height * 0.42);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        x += sliceWidth;
      }
      ctx.stroke();

      rafRef.current = requestAnimationFrame(draw);
    };

    rafRef.current = requestAnimationFrame(draw);
  }, []);

  const speakDemo = useCallback(async () => {
    stopPlayback();
    await speakExpressively({
      text: target,
      lang: targetLang,
      module: 'language',
      emotion: 'warm_tutor',
      voiceName: 'Charon',
    });
  }, [stopPlayback, target, targetLang]);

  const playUserRecording = useCallback(async () => {
    if (!recordedAudioUrl) return;
    if (playingUser && userAudioRef.current) {
      userAudioRef.current.pause();
      userAudioRef.current.currentTime = 0;
      setPlayingUser(false);
      return;
    }
    stopExpressiveSpeech();
    const audio = new Audio(recordedAudioUrl);
    userAudioRef.current = audio;
    setPlayingUser(true);
    return new Promise<void>((resolve) => {
      audio.onended = () => {
        setPlayingUser(false);
        resolve();
      };
      audio.onerror = () => {
        setPlayingUser(false);
        resolve();
      };
      void audio.play().catch(() => {
        setPlayingUser(false);
        resolve();
      });
    });
  }, [playingUser, recordedAudioUrl]);

  const runAbCompare = useCallback(async () => {
    if (!recordedAudioUrl) return;
    if (playingAb) {
      stopPlayback();
      return;
    }
    stopPlayback();
    abCancelRef.current = false;
    setPlayingAb(true);
    try {
      await speakExpressively({
        text: target,
        lang: targetLang,
        module: 'language',
        emotion: 'warm_tutor',
        voiceName: 'Charon',
      });
      if (abCancelRef.current) return;
      await new Promise((r) => window.setTimeout(r, 380));
      if (abCancelRef.current) return;
      const audio = new Audio(recordedAudioUrl);
      userAudioRef.current = audio;
      setPlayingUser(true);
      await new Promise<void>((resolve) => {
        audio.onended = () => resolve();
        audio.onerror = () => resolve();
        void audio.play().catch(() => resolve());
      });
      setPlayingUser(false);
    } finally {
      setPlayingAb(false);
    }
  }, [playingAb, recordedAudioUrl, stopPlayback, target, targetLang]);

  const runCheck = useCallback(
    async (recognized: string) => {
      if (!recognized.trim()) return;
      setChecking(true);
      setError('');
      try {
        const res = await languageIntelApi.pronunciationCheck({
          targetLang,
          targetText: target,
          recognizedText: recognized,
        });
        setResult(res);
        setRecords((prev) =>
          [{ target, recognized, score: res.matchScore, at: new Date().toISOString() }, ...prev].slice(0, 10),
        );
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setChecking(false);
      }
    },
    [target, targetLang],
  );

  // Start/Stop synchronized WebAudio Analyser + MediaRecorder + SpeechRecognition
  const toggleRecording = async () => {
    if (recording) {
      try {
        recognitionRef.current?.stop();
      } catch {}
      stopAudioCapture();
      setRecording(false);
      return;
    }

    stopPlayback();
    setUnsupported(false);
    setMicDenied(false);
    setHeardNothing(false);
    setTranscript('');
    setResult(null);
    setError('');
    setRecordingSec(0);

    // 1) Start WebAudio AnalyserNode + MediaRecorder for live acoustic waveform & A/B replay
    let hasMicStream = false;
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        hasMicStream = true;

        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 1024;
          analyser.smoothingTimeConstant = 0.82;
          source.connect(analyser);
          audioCtxRef.current = ctx;
          analyserRef.current = analyser;
          startWaveformLoop(analyser);
        }

        if (typeof MediaRecorder !== 'undefined') {
          chunksRef.current = [];
          const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
          const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported?.(t));
          const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
          };
          recorder.onstop = () => {
            if (chunksRef.current.length > 0) {
              const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
              const nextUrl = URL.createObjectURL(blob);
              if (recordedUrlRef.current) URL.revokeObjectURL(recordedUrlRef.current);
              recordedUrlRef.current = nextUrl;
              setRecordedAudioUrl(nextUrl);
              setRecordedDurationSec(Math.max(0.5, (Date.now() - recordStartMsRef.current) / 1000));
            }
          };
          mediaRecorderRef.current = recorder;
          recorder.start(120);
        }
      } catch {
        setMicDenied(true);
      }
    }

    // 2) Start browser SpeechRecognition for automatic transcript match scoring
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setUnsupported(true);
      if (!hasMicStream) return;
      recordStartMsRef.current = Date.now();
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecordingSec(Math.round((Date.now() - recordStartMsRef.current) / 100) / 10);
      }, 100);
      return;
    }

    const locale = loadTutorAccent(base) || accentVariantsFor(base)[0]?.locale || (base === 'ar' ? 'ar-SA' : 'en-US');
    const rec = new SpeechRec();
    rec.lang = locale;
    rec.interimResults = true;
    rec.continuous = false;
    let heardText = '';

    rec.onresult = (event: any) => {
      const text = Array.from(event.results || [])
        .map((r: any) => r[0]?.transcript || '')
        .join(' ')
        .trim();
      heardText = text;
      setTranscript(text);
    };
    rec.onend = () => {
      stopAudioCapture();
      setRecording(false);
      if (!heardText.trim()) {
        setHeardNothing(true);
      } else {
        void runCheck(heardText);
      }
    };
    rec.onerror = () => {
      stopAudioCapture();
      setRecording(false);
      if (!heardText.trim()) setHeardNothing(true);
    };

    recognitionRef.current = rec;
    recordStartMsRef.current = Date.now();
    setRecording(true);
    timerRef.current = window.setInterval(() => {
      setRecordingSec(Math.round((Date.now() - recordStartMsRef.current) / 100) / 10);
    }, 100);

    try {
      rec.start();
    } catch {
      stopAudioCapture();
      setRecording(false);
    }
  };

  const tp = targetTextProps(targetLang);
  const bestScore = records.length > 0 ? Math.max(...records.map((r) => r.score)) : undefined;

  return (
    <div className="space-y-6">
      <header className="border-b border-[var(--hairline)] pb-5">
        <div className="atelier-mono flex items-center gap-2 text-[11px] text-[var(--ink-archive)]">
          <span className="text-[var(--accent-brass)]">{zh ? '智能学习' : 'STUDY DESK'}</span>
          <span aria-hidden="true">·</span>
          <span>{targetLangLabelZh(targetLang)}</span>
          <span aria-hidden="true">·</span>
          <span>{zh ? '声波波形 & A/B 对比' : 'Acoustic Waveform & A/B Replay'}</span>
        </div>
        <h2 className="atelier-serif-zh mt-1.5 text-xl font-medium tracking-tight text-[var(--ink-primary)]">
          {zh ? '发音训练实验室' : 'Pronunciation Lab'}
        </h2>
        <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-[var(--ink-stone)]">
          {zh
            ? '先听示范，再开口读。实时声波可视化会记录你的真实原声，便于随时与标准示范进行 A/B 对比；系统同时给出语音识别匹配度（非音素级评分）。'
            : 'Listen to the model, then read aloud. Live acoustic waveform captures your voice for instant A/B playback against the model alongside a recognition match score.'}
        </p>
      </header>

      {error && <p className="text-sm text-[var(--accent-vermilion)]">{error}</p>}

      {/* 目标句选择 */}
      <section className="rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-5" aria-label={zh ? '目标句' : 'Target sentence'}>
        <p className="atelier-mono text-[11px] uppercase tracking-[0.12em] text-[var(--ink-archive)]">{zh ? '选一句来练' : 'Pick a sentence'}</p>
        <div className="mt-2.5 space-y-2">
          {presets.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setTarget(s);
                setResult(null);
                setTranscript('');
              }}
              dir={tp.dir}
              lang={tp.lang}
              className={`${tp.className} block min-h-[44px] w-full rounded-[6px] border px-3.5 py-2.5 text-[16px] transition cursor-pointer ${
                target === s
                  ? 'border-[var(--accent-brass)] bg-[var(--accent-brass-soft)] text-[var(--ink-primary)]'
                  : 'border-[var(--hairline)] bg-[var(--bg-console)] text-[var(--ink-stone)] hover:border-[var(--accent-brass)]/50 hover:text-[var(--ink-primary)]'
              }`}
              style={tp.style}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={customTarget}
            onChange={(e) => setCustomTarget(e.target.value)}
            dir={tp.dir}
            lang={tp.lang}
            placeholder={zh ? '或者输入你想练的句子' : 'Or type your own sentence'}
            className={`${tp.className} min-h-[44px] flex-1 rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-3.5 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] outline-none focus:border-[var(--accent-brass)]`}
            style={tp.style}
          />
          <button
            type="button"
            disabled={!customTarget.trim()}
            onClick={() => {
              setTarget(customTarget.trim());
              setResult(null);
              setTranscript('');
            }}
            className="inline-flex min-h-[44px] items-center justify-center rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-4 text-sm font-medium text-[var(--ink-primary)] transition hover:border-[var(--accent-brass)] disabled:opacity-50 cursor-pointer"
          >
            {zh ? '用这句' : 'Use this'}
          </button>
        </div>
      </section>

      {/* 示范 + 实时声波 + 录音 + A/B 对比 */}
      <section className="rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-5" aria-label={zh ? '练习' : 'Practice'}>
        <p className="atelier-mono text-[11px] uppercase tracking-[0.12em] text-[var(--ink-archive)]">{zh ? '目标句' : 'Target'}</p>
        <p
          dir={tp.dir}
          lang={tp.lang}
          className={`${tp.className} mt-2 text-[22px] text-[var(--ink-primary)]`}
          style={tp.style}
        >
          {target}
        </p>

        {/* Live Acoustic Waveform Canvas */}
        <div className="mt-4 overflow-hidden rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-console)] p-3">
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--ink-stone)]">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Activity className={`h-3.5 w-3.5 ${recording ? 'text-[var(--accent-vermilion)] animate-pulse' : 'text-[var(--accent-brass)]'}`} />
              {recording
                ? zh
                  ? '实时声波采集中…'
                  : 'Live Acoustic Waveform…'
                : recordedAudioUrl
                  ? zh
                    ? `已录制原声（${recordedDurationSec.toFixed(1)}s）· 可直接 A/B 对比`
                    : `Voice captured (${recordedDurationSec.toFixed(1)}s) · Ready for A/B replay`
                  : zh
                    ? '点击「开口读」启动实时声波与原声录制'
                    : 'Click Read Aloud to start live waveform & voice recording'}
            </span>
            {recording && (
              <span className="font-mono tabular-nums text-[var(--accent-vermilion)]">
                ● {recordingSec.toFixed(1)}s
              </span>
            )}
          </div>
          <canvas
            ref={canvasRef}
            className="block h-[72px] w-full rounded-[4px] bg-[var(--bg-elevated)]"
            aria-label={zh ? '实时声波波形图' : 'Live acoustic waveform'}
          />
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void speakDemo()}
            className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-4 text-sm font-medium text-[var(--ink-primary)] transition hover:border-[var(--accent-brass)] cursor-pointer sm:flex-none"
          >
            <Volume2 className="h-4 w-4 text-[var(--accent-brass)]" />
            {zh ? '听标准示范' : 'Model Voice'}
          </button>

          <button
            type="button"
            onClick={() => void toggleRecording()}
            className={`inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-[4px] px-4 text-sm font-medium transition cursor-pointer sm:flex-none ${
              recording
                ? 'bg-[var(--accent-vermilion)] text-[var(--ink-primary)] hover:opacity-90'
                : 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)]'
            }`}
          >
            {recording ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            {recording ? (zh ? '停止录音' : 'Stop') : zh ? '开口读（录音）' : 'Read Aloud'}
          </button>

          {recordedAudioUrl && !recording && (
            <>
              <button
                type="button"
                onClick={() => void playUserRecording()}
                className={`inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-[4px] border px-4 text-sm font-medium transition cursor-pointer sm:flex-none ${
                  playingUser
                    ? 'border-[var(--accent-brass)] bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                    : 'border-[var(--hairline-strong)] bg-[var(--bg-console)] text-[var(--ink-primary)] hover:border-[var(--accent-brass)]'
                }`}
              >
                {playingUser ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 text-[var(--accent-brass)]" />}
                {playingUser ? (zh ? '停止播放' : 'Stop') : zh ? '播放我的录音' : 'Play My Voice'}
              </button>

              <button
                type="button"
                onClick={() => void runAbCompare()}
                className={`inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-[4px] border px-4 text-sm font-medium transition cursor-pointer sm:flex-none ${
                  playingAb
                    ? 'border-[var(--accent-brass)] bg-[var(--accent-brass)] text-[var(--i2-on-brand)]'
                    : 'border-[var(--accent-brass)]/45 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] hover:border-[var(--accent-brass)]'
                }`}
              >
                <Repeat className="h-3.5 w-3.5" />
                {playingAb
                  ? zh
                    ? '正在 A/B 对比…'
                    : 'Playing A/B…'
                  : zh
                    ? 'A/B 对比（示范 → 我的录音）'
                    : 'A/B Compare (Model → Mine)'}
              </button>
            </>
          )}
        </div>

        {micDenied && (
          <p className="mt-3 text-xs leading-relaxed text-[var(--accent-vermilion)]">
            {zh
              ? '未获得麦克风权限，无法录制声波回放；请在浏览器地址栏允许麦克风访问后重试。'
              : 'Microphone permission was denied, so waveform capture & A/B replay are paused. Allow mic access and retry.'}
          </p>
        )}
        {unsupported && (
          <p className="mt-3 text-xs leading-relaxed text-[var(--accent-brass)]">
            {zh
              ? '当前浏览器不支持实时语音文字识别，但仍可录制原声并与「标准示范」进行 A/B 对比听辨。'
              : 'Live speech-to-text recognition is unavailable in this browser, though you can still record and A/B compare your voice with the model.'}
          </p>
        )}
        {heardNothing && !recording && !transcript && (
          <p className="mt-3 text-xs leading-relaxed text-[var(--accent-brass)]">
            {zh
              ? '没听清你刚才说的，这次不算分。可以先点「播放我的录音」检查音量，再点「开口读」说一次吧。'
              : "I couldn't hear that clearly, so no score this time. Play back your recording to check volume, then try again."}
          </p>
        )}
        {transcript && (
          <div className="mt-4 rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-console)] p-3.5">
            <p className="text-xs text-[var(--ink-archive)]">{zh ? '识别到你说的' : 'Recognized'}</p>
            <p
              dir={tp.dir}
              lang={tp.lang}
              className={`${tp.className} mt-1 text-[16px] text-[var(--ink-primary)]`}
              style={tp.style}
            >
              {transcript}
            </p>
          </div>
        )}
        {checking && (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-[var(--ink-stone)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-brass)]" />
            {zh ? '正在比对…' : 'Comparing…'}
          </p>
        )}
      </section>

      {/* 匹配度结果 */}
      {result && (
        <section className="rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-5" aria-label={zh ? '结果' : 'Result'}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="atelier-serif-zh text-sm font-medium text-[var(--ink-primary)]">
              {zh ? '识别匹配度' : 'Recognition match'}
            </h3>
            <span className="atelier-serif atelier-clock-numerals text-3xl font-medium text-[var(--accent-brass)]">{result.matchScore}%</span>
          </div>
          <p className="mt-1 text-xs text-[var(--ink-archive)]">
            {zh
              ? '识别匹配度，不是音素级发音评分——分数高说明识别到的词和目标句对得上。'
              : 'Recognition match, not a phoneme-level pronunciation score.'}
          </p>
          <div
            className="mt-3 h-1 overflow-hidden rounded-full bg-[var(--hairline)]"
            role="progressbar"
            aria-valuenow={Math.max(0, Math.min(100, Math.round(result.matchScore)))}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={zh ? '识别匹配度' : 'Match'}
          >
            <div
              className="h-full rounded-full bg-[var(--accent-brass)]"
              style={{ width: `${Math.max(0, Math.min(100, result.matchScore))}%` }}
            />
          </div>
          {(result.wordResults?.length ?? 0) > 0 && (
            <div dir={tp.dir} className="mt-4 flex flex-wrap gap-1.5">
              {result.wordResults!.map((w, i) => (
                <span
                  key={i}
                  lang={tp.lang}
                  className={`${tp.className} inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-sm ${
                    w.matched
                      ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                      : 'bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)]'
                  }`}
                  style={tp.style}
                >
                  {w.matched ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                  {w.word}
                </span>
              ))}
            </div>
          )}
          {result.feedback && (
            <p className="mt-3 text-sm leading-relaxed text-[var(--ink-stone)]">{result.feedback}</p>
          )}
          {(result.tips?.length ?? 0) > 0 && (
            <ul className="mt-3 space-y-1.5">
              {result.tips!.map((t, i) => (
                <li key={i} className="text-xs leading-relaxed text-[var(--ink-stone)]">
                  · {t}
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={() => {
              setTranscript('');
              setResult(null);
            }}
            className="mt-4 inline-flex min-h-[38px] items-center gap-1.5 text-xs font-medium text-[var(--accent-brass)] hover:underline cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {zh ? '再读一遍' : 'Try again'}
          </button>
        </section>
      )}

      {/* 阿拉伯语专项提示 */}
      {base === 'ar' && (
        <section className="rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-5" aria-label={zh ? '发音提示' : 'Tips'}>
          <h3 className="atelier-serif-zh text-sm font-medium text-[var(--ink-primary)]">
            {zh ? '阿拉伯语发音要点' : 'Arabic pronunciation tips'}
          </h3>
          <div className="mt-3 divide-y divide-[var(--hairline)]">
            {ARABIC_TIPS.map((t) => (
              <div key={t.title} className="py-2.5 first:pt-0 last:pb-0">
                <p className="text-sm font-medium text-[var(--ink-primary)]">{t.title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-stone)]">{t.body}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 进步记录（本轮练习） */}
      {records.length > 0 && (
        <section aria-label={zh ? '进步记录' : 'Progress'}>
          <h3 className="atelier-serif-zh mb-3 flex items-center gap-1.5 text-sm font-medium text-[var(--ink-primary)]">
            <History className="h-4 w-4 text-[var(--accent-brass)]" />
            {zh ? '本轮进步记录' : 'This session'}
            {bestScore !== undefined && (
              <span className="atelier-mono text-xs font-normal text-[var(--ink-archive)]">
                {zh ? `最高 ${bestScore}%` : `Best ${bestScore}%`}
              </span>
            )}
          </h3>
          <ul className="divide-y divide-[var(--hairline)] rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)]">
            {records.map((r, i) => (
              <li key={i} className="flex items-center gap-3 px-4 py-3">
                <span className="atelier-mono shrink-0 text-sm font-medium tabular-nums text-[var(--accent-brass)]">{r.score}%</span>
                <span
                  dir={tp.dir}
                  lang={tp.lang}
                  className={`${tp.className} min-w-0 flex-1 truncate text-sm text-[var(--ink-primary)]`}
                  style={tp.style}
                >
                  {r.target}
                </span>
                <span className="atelier-mono shrink-0 text-[11px] tabular-nums text-[var(--ink-archive)]">
                  {formatDateTime(r.at)}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-[var(--ink-archive)]">
            {zh
              ? '每次练习都会记进你的学习档案，长期进步在「学习档案」里看。'
              : 'Every attempt is saved to your learning archive.'}
          </p>
        </section>
      )}
    </div>
  );
};

export default PronunciationLab;
