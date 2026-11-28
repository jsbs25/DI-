// ONE LANGUAGE INTELLIGENCE —— 阅读训练
// 分级材料生成 → 点词/点句弹出分析（翻译 / 释义 / 语法 / 保存词汇 / 朗读）→ 理解题 → 阅读计时与速度。
// 朗读走现有 expressiveSpeech（谷歌声音）；保存词汇走 api.ts 的 vocabulary/save（服务端 SRS）。

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, CheckCircle2, Clock3, Loader2, Plus, Sparkles, Volume2, X, XCircle } from 'lucide-react';
import { speakExpressively, stopExpressiveSpeech } from '../../../utils/expressiveSpeech.ts';
import type { Language } from '../../../types/index.ts';
import {
  errorMessage,
  languageIntelApi,
  targetLangLabelZh,
  targetTextProps,
  type ReadingAnalyzeResult,
  type ReadingMaterial,
} from './api.ts';

export interface ReadingTrainerProps {
  lang: Language;
  targetLang?: string;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export const ReadingTrainer: React.FC<ReadingTrainerProps> = ({ lang, targetLang = 'ar' }) => {
  const zh = lang === 'zh';
  const [material, setMaterial] = useState<ReadingMaterial | null>(null);
  const [generating, setGenerating] = useState(false);
  const [topic, setTopic] = useState('');
  const [error, setError] = useState('');

  // 阅读计时
  const [elapsedSec, setElapsedSec] = useState(0);
  const [finished, setFinished] = useState(false);
  const timerRef = useRef<number | null>(null);

  // 选词分析
  const [analysis, setAnalysis] = useState<ReadingAnalyzeResult | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [savedWord, setSavedWord] = useState('');
  const [savingWord, setSavingWord] = useState(false);

  // 理解题
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [graded, setGraded] = useState(false);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      stopTimer();
      stopExpressiveSpeech();
    },
    [stopTimer]
  );

  const generate = async () => {
    if (generating) return;
    setGenerating(true);
    setError('');
    stopTimer();
    try {
      const m = await languageIntelApi.generateReading({ targetLang, topic: topic.trim() || undefined });
      setMaterial(m);
      setAnalysis(null);
      setSavedWord('');
      setAnswers({});
      setGraded(false);
      setElapsedSec(0);
      setFinished(false);
      timerRef.current = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setGenerating(false);
    }
  };

  const finishReading = () => {
    stopTimer();
    setFinished(true);
  };

  const analyze = async (text: string, context?: string) => {
    const cleaned = text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').trim();
    if (!cleaned || analyzing) return;
    setAnalyzing(true);
    setSavedWord('');
    setAnalysis(null);
    setError('');
    try {
      const res = await languageIntelApi.analyzeReading({ targetLang, text: cleaned, context });
      setAnalysis(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setAnalyzing(false);
    }
  };

  const saveWord = async (word: string) => {
    if (savingWord) return;
    setSavingWord(true);
    setError('');
    try {
      await languageIntelApi.saveVocabulary({ targetLang, word });
      setSavedWord(word);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingWord(false);
    }
  };

  const speak = (text: string) => {
    void speakExpressively({ text, lang: targetLang, module: 'language', emotion: 'warm_tutor', voiceName: 'Charon' });
  };

  const tp = targetTextProps(targetLang);
  const wordCount = material
    ? material.sentences.reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0)
    : 0;
  const wpm = elapsedSec > 0 ? Math.round(wordCount / (elapsedSec / 60)) : 0;
  const questions = material?.questions ?? [];
  const correctCount = questions.filter((q) => {
    const picked = answers[q.id];
    return picked !== undefined && Number(picked) === q.answerIndex;
  }).length;

  return (
    <div className="space-y-6">
      <header className="border-b border-[var(--color-one-border)] pb-5">
        <div className="flex items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
          <span>{zh ? '智能学习' : 'Smart Learning'}</span>
          <span aria-hidden="true">·</span>
          <span>{targetLangLabelZh(targetLang)}</span>
        </div>
        <h2 className="mt-1 text-xl font-semibold tracking-tight text-[color:var(--color-one-text)]">
          {zh ? '阅读训练' : 'Reading'}
        </h2>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
          {zh
            ? '生成一篇适合你水平的短文：点任意词或句子看翻译、释义和语法，顺手存进词汇复习；读完做理解题，看你的阅读速度。'
            : 'Generate a passage at your level. Tap any word or sentence for translation, meaning, and grammar; save words; then answer comprehension questions.'}
        </p>
      </header>

      {error && <p className="text-sm text-red-600 dark:text-red-300">{error}</p>}

      {/* 生成材料 */}
      <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5" aria-label={zh ? '生成阅读材料' : 'Generate'}>
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
          <Sparkles className="h-4 w-4 text-sky-600 dark:text-cyan-300" />
          {zh ? '生成阅读材料' : 'New passage'}
        </h3>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder={zh ? '想读什么主题？例如：一天的生活（可留空）' : 'Topic, e.g. a day in my life (optional)'}
            className="min-h-[44px] flex-1 rounded-xl border border-[var(--color-one-border)] bg-transparent px-3.5 text-sm text-[color:var(--color-one-text)] outline-none focus:border-sky-500"
          />
          <button
            type="button"
            disabled={generating}
            onClick={() => void generate()}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-4 text-sm font-medium text-white transition hover:bg-sky-500 disabled:opacity-60 cursor-pointer"
          >
            {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookOpen className="h-4 w-4" />}
            {generating ? (zh ? '生成中…' : 'Generating…') : zh ? '生成短文' : 'Generate'}
          </button>
        </div>
      </section>

      {material && (
        <>
          {/* 计时条 */}
          <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-4 py-3">
            <span className="flex items-center gap-1.5 text-sm font-medium text-[color:var(--color-one-text)]">
              <Clock3 className="h-4 w-4" />
              <span className="tabular-nums">{formatClock(elapsedSec)}</span>
              <span className="text-xs font-normal text-[color:var(--color-one-text-dim)]">
                {zh ? `· 共 ${wordCount} 词` : `· ${wordCount} words`}
                {finished && elapsedSec > 0 ? (zh ? ` · 约 ${wpm} 词/分钟` : ` · ~${wpm} wpm`) : ''}
              </span>
            </span>
            {!finished ? (
              <button
                type="button"
                onClick={finishReading}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-sky-600 px-4 text-sm font-medium text-white hover:bg-sky-500 cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4" />
                {zh ? '读完了' : 'Finished'}
              </button>
            ) : (
              <span className="text-xs text-emerald-600 dark:text-emerald-300">
                {zh ? `阅读速度约 ${wpm} 词/分钟` : `About ${wpm} words per minute`}
              </span>
            )}
          </div>

          {/* 正文：点词分析 */}
          <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5 sm:p-6" aria-label={material.title}>
            <h3 dir={tp.dir} lang={tp.lang} className={`${tp.className} text-lg font-semibold text-[color:var(--color-one-text)]`} style={tp.style}>
              {material.title}
            </h3>
            <p className="mt-1 text-xs text-[color:var(--color-one-text-dim)]">
              {zh ? '点任意词看分析；点句子右侧喇叭听朗读。' : 'Tap a word to analyze it; tap the speaker to hear a sentence.'}
            </p>
            <div className="mt-4 space-y-3">
              {material.sentences.map((s, si) => (
                <div key={si} className="flex items-start gap-2">
                  <p dir={tp.dir} lang={tp.lang} className={`${tp.className} flex-1 text-[18px] text-[color:var(--color-one-text)]`} style={tp.style}>
                    {s.text.split(/(\s+)/).map((tok, ti) => {
                      if (/^\s+$/.test(tok)) return <React.Fragment key={ti}>{tok}</React.Fragment>;
                      return (
                        <span
                          key={ti}
                          onClick={() => void analyze(tok, s.text)}
                          className="cursor-pointer rounded px-0.5 transition-colors hover:bg-sky-500/15"
                        >
                          {tok}
                        </span>
                      );
                    })}
                  </p>
                  <button
                    type="button"
                    onClick={() => speak(s.text)}
                    aria-label={zh ? `朗读第 ${si + 1} 句` : `Read sentence ${si + 1}`}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] transition hover:border-sky-400/60 hover:text-[color:var(--color-one-text)] cursor-pointer"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* 分析弹层 */}
          {(analyzing || analysis) && (
            <section className="rounded-2xl border border-sky-400/50 bg-[var(--color-one-surface)] p-5" aria-label={zh ? '词句分析' : 'Analysis'}>
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-sm font-semibold text-[color:var(--color-one-text)]">{zh ? '分析' : 'Analysis'}</h3>
                <button
                  type="button"
                  onClick={() => setAnalysis(null)}
                  aria-label={zh ? '关闭分析' : 'Close'}
                  className="p-0.5 text-[color:var(--color-one-text-dim)] hover:text-[color:var(--color-one-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {analyzing ? (
                <div className="mt-3 flex items-center text-sm text-[color:var(--color-one-text-muted)]">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {zh ? '正在分析…' : 'Analyzing…'}
                </div>
              ) : analysis ? (
                <div className="mt-3 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-3">
                    <span dir={tp.dir} lang={tp.lang} className={`${tp.className} text-2xl font-semibold text-[color:var(--color-one-text)]`} style={tp.style}>
                      {analysis.text}
                    </span>
                    <button
                      type="button"
                      onClick={() => speak(analysis.text)}
                      aria-label={zh ? '朗读' : 'Listen'}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] cursor-pointer"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                    </button>
                    {analysis.partOfSpeech && (
                      <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">{analysis.partOfSpeech}</span>
                    )}
                    {analysis.pronunciation && <span className="text-sm italic text-[color:var(--color-one-text-dim)]">{analysis.pronunciation}</span>}
                  </div>
                  {analysis.translation && (
                    <p className="text-sm text-[color:var(--color-one-text)]">
                      <span className="mr-2 text-xs text-[color:var(--color-one-text-dim)]">{zh ? '翻译' : 'Translation'}</span>
                      {analysis.translation}
                    </p>
                  )}
                  {analysis.definition && (
                    <p className="text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
                      <span className="mr-2 text-xs text-[color:var(--color-one-text-dim)]">{zh ? '释义' : 'Meaning'}</span>
                      {analysis.definition}
                    </p>
                  )}
                  {analysis.grammar && (
                    <p className="text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
                      <span className="mr-2 text-xs text-[color:var(--color-one-text-dim)]">{zh ? '语法' : 'Grammar'}</span>
                      {analysis.grammar}
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={savingWord || savedWord === analysis.text}
                    onClick={() => void saveWord(analysis.text)}
                    className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-medium transition cursor-pointer ${
                      savedWord === analysis.text
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-sky-500/50 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15 dark:text-sky-300'
                    }`}
                  >
                    {savingWord ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : savedWord === analysis.text ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                    {savedWord === analysis.text ? (zh ? '已存进词汇复习' : 'Saved') : zh ? '保存到词汇复习' : 'Save word'}
                  </button>
                </div>
              ) : null}
            </section>
          )}

          {/* 理解题 */}
          {questions.length > 0 && (
            <section className="space-y-3" aria-label={zh ? '理解题' : 'Comprehension'}>
              <h3 className="text-sm font-semibold text-[color:var(--color-one-text)]">
                {zh ? '理解题' : 'Comprehension'}
                {graded && (
                  <span className="ml-2 text-xs font-normal tabular-nums text-[color:var(--color-one-text-dim)]">
                    {zh ? `答对 ${correctCount} / ${questions.length}` : `${correctCount} / ${questions.length} correct`}
                  </span>
                )}
              </h3>
              {questions.map((q, qi) => {
                const picked = answers[q.id];
                const isCorrect = picked !== undefined && Number(picked) === q.answerIndex;
                return (
                  <div key={q.id} className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4">
                    <p className="text-sm font-medium text-[color:var(--color-one-text)]">
                      {qi + 1}. {q.promptZh}
                    </p>
                    {q.options && (
                      <div className="mt-3 grid gap-2">
                        {q.options.map((opt, oi) => {
                          const selected = picked === String(oi);
                          const showCorrect = graded && oi === q.answerIndex;
                          const showWrong = graded && selected && !isCorrect;
                          return (
                            <button
                              key={oi}
                              type="button"
                              disabled={graded}
                              onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: String(oi) }))}
                              dir={tp.dir}
                              lang={tp.lang}
                              className={`${tp.className} min-h-[44px] rounded-xl border px-3.5 py-2 text-sm transition cursor-pointer disabled:cursor-default ${
                                showCorrect
                                  ? 'border-emerald-500 bg-emerald-500/10 font-medium text-[color:var(--color-one-text)]'
                                  : showWrong
                                    ? 'border-rose-400 bg-rose-500/10 text-[color:var(--color-one-text)]'
                                    : selected
                                      ? 'border-sky-500 bg-sky-50 font-medium text-[color:var(--color-one-text)] dark:bg-sky-500/10'
                                      : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:border-sky-300'
                              }`}
                              style={tp.style}
                            >
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {graded && (
                      <p className={`mt-2.5 flex items-start gap-1.5 text-sm ${isCorrect ? 'text-emerald-600 dark:text-emerald-300' : 'text-red-600 dark:text-red-300'}`}>
                        {isCorrect ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
                        <span>
                          {isCorrect ? (zh ? '答对了' : 'Correct') : zh ? '再看看原文' : 'Check the passage again'}
                          {q.explanation ? ` — ${q.explanation}` : ''}
                        </span>
                      </p>
                    )}
                  </div>
                );
              })}
              {!graded && (
                <button
                  type="button"
                  onClick={() => setGraded(true)}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-sky-600 px-5 text-sm font-semibold text-white transition hover:bg-sky-500 cursor-pointer sm:w-auto"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {zh ? '看答案' : 'Check answers'}
                </button>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
};

export default ReadingTrainer;
