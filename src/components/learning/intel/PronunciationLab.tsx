// ONE LANGUAGE INTELLIGENCE —— 发音训练
// 目标句展示 + 示范朗读（谷歌声音）→ 录音识别（复用跟读实验室的浏览器语音识别方式，语言锁定目标语）
// → 识别匹配度结果（诚实标注：这是识别文本与目标文本的匹配度，不是音素级发音评分）
// + 阿拉伯语字母 / 长短元音专项提示 + 本轮进步记录。没听清时诚实提示重说，不给假分。

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, History, Loader2, Mic, MicOff, RotateCcw, Volume2, XCircle } from 'lucide-react';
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

/** 内置练习句（阿拉伯语全标音，方便练长短元音；其他语言给日常句） */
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
  const presets = PRESET_SENTENCES[base] ?? PRESET_SENTENCES.ar;
  const [target, setTarget] = useState(presets[0]);
  const [customTarget, setCustomTarget] = useState('');
  const [recording, setRecording] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [unsupported, setUnsupported] = useState(false);
  const [heardNothing, setHeardNothing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<PronunciationCheckResult | null>(null);
  const [records, setRecords] = useState<SessionRecord[]>([]);
  const [error, setError] = useState('');
  const recognitionRef = useRef<any>(null);

  useEffect(() => () => {
    stopExpressiveSpeech();
    try {
      recognitionRef.current?.stop();
    } catch {}
  }, []);

  const speakDemo = useCallback(() => {
    void speakExpressively({ text: target, lang: targetLang, module: 'language', emotion: 'warm_tutor', voiceName: 'Charon' });
  }, [target, targetLang]);

  const runCheck = useCallback(
    async (recognized: string) => {
      if (!recognized.trim()) return;
      setChecking(true);
      setError('');
      try {
        const res = await languageIntelApi.pronunciationCheck({ targetLang, targetText: target, recognizedText: recognized });
        setResult(res);
        setRecords((prev) => [
          { target, recognized, score: res.matchScore, at: new Date().toISOString() },
          ...prev,
        ].slice(0, 10));
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setChecking(false);
      }
    },
    [target, targetLang]
  );

  // 录音识别：与 ShadowingImmersionLab 同一套方式（浏览器 SpeechRecognition，语言锁定目标语偏好 locale）
  const toggleRecording = () => {
    if (recording) {
      try {
        recognitionRef.current?.stop();
      } catch {}
      setRecording(false);
      return;
    }
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setUnsupported(true);
      return;
    }
    stopExpressiveSpeech();
    setUnsupported(false);
    setHeardNothing(false);
    setTranscript('');
    setResult(null);
    setError('');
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
      setRecording(false);
      if (!heardText.trim()) {
        setHeardNothing(true);
      } else {
        void runCheck(heardText);
      }
    };
    rec.onerror = () => {
      setRecording(false);
      if (!heardText.trim()) setHeardNothing(true);
    };
    recognitionRef.current = rec;
    setRecording(true);
    try {
      rec.start();
    } catch {
      setRecording(false);
    }
  };

  const tp = targetTextProps(targetLang);
  const bestScore = records.length > 0 ? Math.max(...records.map((r) => r.score)) : undefined;

  return (
    <div className="space-y-6">
      <header className="border-b border-[var(--color-one-border)] pb-5">
        <div className="flex items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
          <span>{zh ? '智能学习' : 'Smart Learning'}</span>
          <span aria-hidden="true">·</span>
          <span>{targetLangLabelZh(targetLang)}</span>
        </div>
        <h2 className="mt-1 text-xl font-semibold tracking-tight text-[color:var(--color-one-text)]">
          {zh ? '发音训练' : 'Pronunciation'}
        </h2>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
          {zh
            ? '先听示范，再开口读。系统会把识别到的文字和目标句比对，给出识别匹配度——这是「识别得对不对」，不是音素级发音评分。'
            : 'Listen to the model, then read aloud. You get a recognition match score — how well your speech was recognized, not a phoneme-level pronunciation grade.'}
        </p>
      </header>

      {error && <p className="text-sm text-red-600 dark:text-red-300">{error}</p>}

      {/* 目标句选择 */}
      <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5" aria-label={zh ? '目标句' : 'Target sentence'}>
        <p className="text-xs text-[color:var(--color-one-text-dim)]">{zh ? '选一句来练' : 'Pick a sentence'}</p>
        <div className="mt-2 space-y-2">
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
              className={`${tp.className} block min-h-[44px] w-full rounded-xl border px-3.5 py-2.5 text-[16px] transition cursor-pointer ${
                target === s
                  ? 'border-sky-500 bg-sky-50 text-[color:var(--color-one-text)] dark:bg-sky-500/10'
                  : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:border-sky-400/50'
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
            className={`${tp.className} min-h-[44px] flex-1 rounded-xl border border-[var(--color-one-border)] bg-transparent px-3.5 text-base text-[color:var(--color-one-text)] outline-none focus:border-sky-500`}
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
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--color-one-border)] px-4 text-sm font-medium text-[color:var(--color-one-text)] transition hover:bg-[var(--color-one-surface-soft)] disabled:opacity-60 cursor-pointer"
          >
            {zh ? '用这句' : 'Use this'}
          </button>
        </div>
      </section>

      {/* 示范 + 录音 */}
      <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5" aria-label={zh ? '练习' : 'Practice'}>
        <p className="text-xs text-[color:var(--color-one-text-dim)]">{zh ? '目标句' : 'Target'}</p>
        <p dir={tp.dir} lang={tp.lang} className={`${tp.className} mt-2 text-[22px] text-[color:var(--color-one-text)]`} style={tp.style}>
          {target}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={speakDemo}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--color-one-border)] px-4 text-sm font-medium text-[color:var(--color-one-text)] transition hover:border-sky-400/60 cursor-pointer sm:flex-none"
          >
            <Volume2 className="h-4 w-4 text-sky-500" />
            {zh ? '听示范（谷歌声音）' : 'Model voice'}
          </button>
          <button
            type="button"
            onClick={toggleRecording}
            className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-semibold text-white transition cursor-pointer sm:flex-none ${
              recording ? 'bg-rose-600 hover:bg-rose-500' : 'bg-sky-600 hover:bg-sky-500'
            }`}
          >
            {recording ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            {recording ? (zh ? '停止' : 'Stop') : zh ? '开口读' : 'Read aloud'}
          </button>
        </div>

        {unsupported && (
          <p className="mt-3 text-xs leading-relaxed text-amber-600 dark:text-amber-400">
            {zh ? '当前浏览器不支持实时语音识别，可以用「听示范」多听几遍、自己跟读。' : 'Speech recognition is unavailable in this browser. Use the model voice and shadow along.'}
          </p>
        )}
        {heardNothing && !recording && !transcript && (
          <p className="mt-3 text-xs leading-relaxed text-amber-600 dark:text-amber-400">
            {zh ? '没听清你刚才说的，这次不算分。靠近一点、声音大一点，再点「开口读」说一次吧。' : "I couldn't hear that clearly, so no score this time. Move closer and try again."}
          </p>
        )}
        {transcript && (
          <div className="mt-4 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 p-3.5">
            <p className="text-xs text-[color:var(--color-one-text-dim)]">{zh ? '识别到你说的' : 'Recognized'}</p>
            <p dir={tp.dir} lang={tp.lang} className={`${tp.className} mt-1 text-[16px] text-[color:var(--color-one-text)]`} style={tp.style}>
              {transcript}
            </p>
          </div>
        )}
        {checking && (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-[color:var(--color-one-text-dim)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {zh ? '正在比对…' : 'Comparing…'}
          </p>
        )}
      </section>

      {/* 匹配度结果 */}
      {result && (
        <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5" aria-label={zh ? '结果' : 'Result'}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold text-[color:var(--color-one-text)]">{zh ? '识别匹配度' : 'Recognition match'}</h3>
            <span className="text-3xl font-semibold tabular-nums text-sky-600 dark:text-sky-400">{result.matchScore}%</span>
          </div>
          <p className="mt-1 text-xs text-[color:var(--color-one-text-dim)]">
            {zh ? '识别匹配度，不是音素级发音评分——分数高说明识别到的词和目标句对得上。' : 'Recognition match, not a phoneme-level pronunciation score.'}
          </p>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--color-one-border)]" role="progressbar" aria-valuenow={Math.max(0, Math.min(100, Math.round(result.matchScore)))} aria-valuemin={0} aria-valuemax={100} aria-label={zh ? '识别匹配度' : 'Match'}>
            <div className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-400" style={{ width: `${Math.max(0, Math.min(100, result.matchScore))}%` }} />
          </div>
          {(result.wordResults?.length ?? 0) > 0 && (
            <div dir={tp.dir} className="mt-4 flex flex-wrap gap-1.5">
              {result.wordResults!.map((w, i) => (
                <span
                  key={i}
                  lang={tp.lang}
                  className={`${tp.className} inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-sm ${
                    w.matched
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                  }`}
                  style={tp.style}
                >
                  {w.matched ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                  {w.word}
                </span>
              ))}
            </div>
          )}
          {result.feedback && <p className="mt-3 text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">{result.feedback}</p>}
          {(result.tips?.length ?? 0) > 0 && (
            <ul className="mt-3 space-y-1.5">
              {result.tips!.map((t, i) => (
                <li key={i} className="text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">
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
            className="mt-4 inline-flex min-h-[38px] items-center gap-1.5 text-xs font-medium text-sky-600 hover:underline dark:text-cyan-300 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {zh ? '再读一遍' : 'Try again'}
          </button>
        </section>
      )}

      {/* 阿拉伯语专项提示 */}
      {base === 'ar' && (
        <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5" aria-label={zh ? '发音提示' : 'Tips'}>
          <h3 className="text-sm font-semibold text-[color:var(--color-one-text)]">
            {zh ? '阿拉伯语发音要点' : 'Arabic pronunciation tips'}
          </h3>
          <div className="mt-3 space-y-3">
            {ARABIC_TIPS.map((t) => (
              <div key={t.title}>
                <p className="text-sm font-medium text-[color:var(--color-one-text)]">{t.title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">{t.body}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 进步记录（本轮练习） */}
      {records.length > 0 && (
        <section aria-label={zh ? '进步记录' : 'Progress'}>
          <h3 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
            <History className="h-4 w-4 text-sky-600 dark:text-cyan-300" />
            {zh ? '本轮进步记录' : 'This session'}
            {bestScore !== undefined && (
              <span className="text-xs font-normal text-[color:var(--color-one-text-dim)]">
                {zh ? `最高 ${bestScore}%` : `Best ${bestScore}%`}
              </span>
            )}
          </h3>
          <ul className="space-y-2">
            {records.map((r, i) => (
              <li key={i} className="flex items-center gap-3 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-3.5">
                <span className="shrink-0 text-base font-semibold tabular-nums text-sky-600 dark:text-sky-400">{r.score}%</span>
                <span dir={tp.dir} lang={tp.lang} className={`${tp.className} min-w-0 flex-1 truncate text-sm text-[color:var(--color-one-text)]`} style={tp.style}>
                  {r.target}
                </span>
                <span className="shrink-0 text-[11px] tabular-nums text-[color:var(--color-one-text-dim)]">{formatDateTime(r.at)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-[color:var(--color-one-text-dim)]">
            {zh ? '每次练习都会记进你的学习档案，长期进步在「学习档案」里看。' : 'Every attempt is saved to your learning archive.'}
          </p>
        </section>
      )}
    </div>
  );
};

export default PronunciationLab;
