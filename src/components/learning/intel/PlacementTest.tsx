// ONE LANGUAGE INTELLIGENCE —— 入学水平测试
// 开始 → 答题（选择 / 填空 / 听力朗读）→ 交卷 → 结果页（ONE 内部学习分级 + 七项技能初评）。
// 诚实边界：结果是 ONE 内部学习分级（A1–C1 映射），是学习参考分级，不是官方考试成绩。
// 听力题朗读走现有 expressiveSpeech（谷歌声音，Charon 低沉男声，与语言中心陪练定版一致）。

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, GraduationCap, Loader2, Play, Square, Trophy } from 'lucide-react';
import { speakExpressively, stopExpressiveSpeech } from '../../../utils/expressiveSpeech.ts';
import type { Language } from '../../../types/index.ts';
import {
  SKILL_KEYS,
  SKILL_LABEL_ZH,
  errorMessage,
  isRtlText,
  languageIntelApi,
  targetLangLabelZh,
  targetTextProps,
  type PlacementQuestion,
  type PlacementSubmitResult,
  type SkillKey,
} from './api.ts';

export interface PlacementTestProps {
  lang: Language;
  targetLang?: string;
  /** 测完后回首页（可选） */
  onDone?: () => void;
}

type Phase = 'setup' | 'loading' | 'exam' | 'submitting' | 'result';

/** 目标语文本：阿拉伯语一律 RTL + 真字体 + 行高 1.9 */
const TargetText: React.FC<{ text?: string; targetLang: string; className?: string }> = ({ text, targetLang, className }) => {
  if (!text) return null;
  const p = targetTextProps(targetLang);
  return (
    <p dir={p.dir} lang={p.lang} className={`${p.className} ${className || ''}`} style={p.style}>
      {text}
    </p>
  );
};

export const PlacementTest: React.FC<PlacementTestProps> = ({ lang, targetLang = 'ar', onDone }) => {
  const zh = lang === 'zh';
  const [phase, setPhase] = useState<Phase>('setup');
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [questions, setQuestions] = useState<PlacementQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [result, setResult] = useState<PlacementSubmitResult | null>(null);
  const [error, setError] = useState('');
  const [playingId, setPlayingId] = useState('');
  const submittedRef = useRef(false);

  useEffect(() => () => stopExpressiveSpeech(), []);

  const answeredCount = useMemo(
    () => Object.values(answers).filter((v) => String(v).trim() !== '').length,
    [answers]
  );

  const start = async () => {
    if (phase === 'loading') return;
    setError('');
    setPhase('loading');
    try {
      const res = await languageIntelApi.startPlacement({ targetLang });
      setSessionId(res.sessionId);
      setQuestions(res.questions);
      setAnswers({});
      submittedRef.current = false;
      setPhase('exam');
    } catch (err) {
      setError(errorMessage(err));
      setPhase('setup');
    }
  };

  const submit = async () => {
    if (submittedRef.current || questions.length === 0) return;
    submittedRef.current = true;
    stopExpressiveSpeech();
    setPlayingId('');
    setPhase('submitting');
    try {
      const res = await languageIntelApi.submitPlacement({ targetLang, sessionId, answers });
      setResult(res);
      setPhase('result');
    } catch (err) {
      submittedRef.current = false;
      setError(errorMessage(err));
      setPhase('exam');
    }
  };

  const playAudio = (q: PlacementQuestion) => {
    if (!q.audioText) return;
    if (playingId === q.id) {
      stopExpressiveSpeech();
      setPlayingId('');
      return;
    }
    setPlayingId(q.id);
    void speakExpressively({
      text: q.audioText,
      lang: targetLang,
      module: 'language',
      emotion: 'warm_tutor',
      voiceName: 'Charon',
      onEnd: () => setPlayingId(''),
      onError: () => setPlayingId(''),
    });
  };

  /* ---------------- 设置页 ---------------- */
  if (phase === 'setup' || phase === 'loading') {
    return (
      <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-6 sm:p-8">
        <div className="flex items-center gap-2">
          <GraduationCap className="h-5 w-5 text-sky-600 dark:text-cyan-300" />
          <h2 className="text-lg font-semibold text-[color:var(--color-one-text)]">
            {zh ? '入学水平测试' : 'Placement Test'}
          </h2>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
          {zh
            ? `测一测你现在的${targetLangLabelZh(targetLang)}水平：选择题、填空题和听力朗读题，答完会得到 ONE 内部学习分级（A1–C1）和听、说、读、写、词汇、语法、发音七项技能的初评。之后的学习路线和每日任务会按这个水平来安排。`
            : `Find out where you stand in ${targetLangLabelZh(targetLang)}: multiple choice, fill-in, and listening questions. You will get a ONE internal level (A1–C1) and a first read on seven skills.`}
        </p>
        <p className="mt-2 text-xs text-[color:var(--color-one-text-dim)]">
          {zh ? '这是学习参考分级，不是官方考试成绩。凭感觉答就行，不用查词典。' : 'This is a study reference level, not an official exam score. Just answer as best you can.'}
        </p>
        {error && <p className="mt-4 text-sm text-red-600 dark:text-red-300">{error}</p>}
        <button
          type="button"
          disabled={phase === 'loading'}
          onClick={() => void start()}
          className="mt-5 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-sky-600 px-5 text-base font-semibold text-white transition hover:bg-sky-500 disabled:opacity-60 cursor-pointer sm:w-auto"
        >
          {phase === 'loading' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Play className="h-5 w-5" />}
          {phase === 'loading' ? (zh ? '正在出题…' : 'Preparing…') : zh ? '开始测试' : 'Start test'}
        </button>
      </div>
    );
  }

  /* ---------------- 结果页 ---------------- */
  if (phase === 'result' && result) {
    return (
      <div className="space-y-5">
        <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-6 text-center sm:p-8">
          <Trophy className="mx-auto h-8 w-8 text-amber-500" />
          <p className="mt-3 text-4xl font-bold tracking-tight text-[color:var(--color-one-text)]">
            {result.internalLevel || '—'}
          </p>
          <p className="mt-1 text-xs text-[color:var(--color-one-text-dim)]">
            {zh ? 'ONE 内部学习分级，非官方成绩' : 'ONE internal level, not an official score'}
          </p>
          {result.summaryZh && (
            <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
              {result.summaryZh}
            </p>
          )}
          <div className="mx-auto mt-6 max-w-md space-y-2.5 text-left">
            {SKILL_KEYS.map((k: SkillKey) => {
              const v = result.skillScores[k];
              const pct = Math.max(0, Math.min(100, Math.round(v ?? 0)));
              return (
                <div key={k} className="flex items-center gap-3">
                  <span className="w-10 shrink-0 text-xs text-[color:var(--color-one-text-muted)]">{SKILL_LABEL_ZH[k]}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--color-one-border)]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={SKILL_LABEL_ZH[k]}>
                    <div className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-400" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="w-8 shrink-0 text-right text-xs tabular-nums text-[color:var(--color-one-text-dim)]">
                    {v === undefined ? '—' : pct}
                  </span>
                </div>
              );
            })}
          </div>
          <p className="mt-4 text-xs text-[color:var(--color-one-text-dim)]">
            {zh ? '七项技能初评已存进你的学习档案，学习路线会按这个水平生成。' : 'Your seven-skill profile is saved; your learning path will be built from it.'}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={onDone}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-sky-600 px-5 text-sm font-semibold text-white transition hover:bg-sky-500 cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" />
              {zh ? '去学习首页' : 'Go to learning home'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  /* ---------------- 答题中 ---------------- */
  return (
    <div className="space-y-5">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-4 py-3">
        <span className="text-sm font-medium text-[color:var(--color-one-text)]">
          {zh ? '入学测试' : 'Placement'}
        </span>
        <span className="text-xs tabular-nums text-[color:var(--color-one-text-dim)]">
          {zh ? `已答 ${answeredCount} / ${questions.length} 题` : `${answeredCount} / ${questions.length} answered`}
        </span>
        <button
          type="button"
          disabled={phase === 'submitting'}
          onClick={() => void submit()}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-sky-600 px-4 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-60 cursor-pointer"
        >
          {phase === 'submitting' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
          {zh ? '交卷' : 'Submit'}
        </button>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-300">{error}</p>}

      {questions.map((q, qi) => (
        <div key={q.id} className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4 sm:p-5">
          <p className="text-sm font-medium text-[color:var(--color-one-text)]">
            {qi + 1}. {q.promptZh}
            <span className="ml-2 text-xs font-normal text-[color:var(--color-one-text-dim)]">
              {SKILL_LABEL_ZH[q.skill as SkillKey] || q.skill}
            </span>
          </p>

          {q.promptTarget && (
            <TargetText text={q.promptTarget} targetLang={targetLang} className="mt-2 text-[17px] text-[color:var(--color-one-text)]" />
          )}

          {q.type === 'listening_read' && q.audioText && (
            <button
              type="button"
              onClick={() => playAudio(q)}
              className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-sky-600 px-4 text-sm font-medium text-white hover:bg-sky-500 cursor-pointer"
            >
              {playingId === q.id ? <Square className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              {playingId === q.id ? (zh ? '停止' : 'Stop') : zh ? '听一听（谷歌声音）' : 'Listen'}
            </button>
          )}

          {q.type === 'choice' && q.options && (
            <div className="mt-3 grid gap-2">
              {q.options.map((opt, oi) => {
                const selected = answers[q.id] === String(oi);
                const rtl = isRtlText(opt);
                const p = targetTextProps(targetLang);
                return (
                  <button
                    key={oi}
                    type="button"
                    onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: String(oi) }))}
                    dir={rtl ? 'rtl' : 'ltr'}
                    className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-sm transition cursor-pointer ${
                      selected
                        ? 'border-sky-500 bg-sky-50 font-medium text-[color:var(--color-one-text)] dark:bg-sky-500/10'
                        : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:border-sky-300'
                    } ${rtl ? `${p.className} text-right` : 'text-left'}`}
                    style={rtl ? p.style : undefined}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          )}

          {(q.type === 'fill' || (q.type === 'listening_read' && !q.options)) && (
            <input
              type="text"
              value={answers[q.id] || ''}
              onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
              placeholder={zh ? '在这里输入答案' : 'Type your answer'}
              className="mt-3 min-h-[48px] w-full rounded-xl border border-[var(--color-one-border)] bg-transparent px-3.5 text-base text-[color:var(--color-one-text)] outline-none focus:border-sky-500"
            />
          )}
        </div>
      ))}

      <button
        type="button"
        disabled={phase === 'submitting'}
        onClick={() => void submit()}
        className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-sky-600 px-5 text-base font-semibold text-white hover:bg-sky-500 disabled:opacity-60 cursor-pointer"
      >
        {phase === 'submitting' ? <Loader2 className="h-5 w-5 animate-spin" /> : <ArrowRight className="h-5 w-5" />}
        {phase === 'submitting' ? (zh ? '正在评分…' : 'Scoring…') : zh ? '交卷看结果' : 'Submit & see result'}
      </button>
    </div>
  );
};

export default PlacementTest;
