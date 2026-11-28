// ONE LANGUAGE INTELLIGENCE —— 语法系统
// 主题列表（阿拉伯语专项严格标注 MSA 现代标准语 / 方言）→ 讲解页 → 练习（生成 + 批改）→ 掌握进度。
// 所有数据走 api.ts；目标语例句一律 RTL + 真字体 + 行高 1.9。

import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, GraduationCap, Loader2, PenLine, Sparkles, XCircle } from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import {
  errorMessage,
  languageIntelApi,
  targetLangLabelZh,
  targetTextProps,
  type GrammarExerciseResult,
  type GrammarExplainResult,
  type GrammarTopic,
} from './api.ts';

export interface GrammarStudioProps {
  lang: Language;
  targetLang?: string;
}

const REGISTER_LABEL: Record<string, { zh: string; en: string }> = {
  MSA: { zh: '标准语 MSA', en: 'MSA' },
  dialect: { zh: '方言', en: 'Dialect' },
  general: { zh: '通用', en: 'General' },
};

function registerLabel(register: string, zh: boolean): string {
  return REGISTER_LABEL[register]?.[zh ? 'zh' : 'en'] || register;
}

export const GrammarStudio: React.FC<GrammarStudioProps> = ({ lang, targetLang = 'ar' }) => {
  const zh = lang === 'zh';
  const [topics, setTopics] = useState<GrammarTopic[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<GrammarTopic | null>(null);
  const [explain, setExplain] = useState<GrammarExplainResult | null>(null);
  const [explainLoading, setExplainLoading] = useState(false);
  const [exercise, setExercise] = useState<GrammarExerciseResult | null>(null);
  const [exerciseLoading, setExerciseLoading] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [grading, setGrading] = useState(false);
  const [registerFilter, setRegisterFilter] = useState<'all' | 'MSA' | 'dialect' | 'general'>('all');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await languageIntelApi.listGrammarTopics(targetLang);
      setTopics(list);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [targetLang]);

  useEffect(() => {
    void load();
  }, [load]);

  const openTopic = async (topic: GrammarTopic) => {
    setSelected(topic);
    setExplain(null);
    setExercise(null);
    setAnswers({});
    setExplainLoading(true);
    setError('');
    try {
      const res = await languageIntelApi.explainGrammar({ targetLang, topicId: topic.id });
      setExplain(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setExplainLoading(false);
    }
  };

  const generateExercise = async () => {
    if (!selected || exerciseLoading) return;
    setExerciseLoading(true);
    setError('');
    try {
      const res = await languageIntelApi.grammarExercise({ targetLang, topicId: selected.id, mode: 'generate' });
      setExercise(res);
      setAnswers({});
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setExerciseLoading(false);
    }
  };

  const gradeExercise = async () => {
    if (!selected || grading) return;
    setGrading(true);
    setError('');
    try {
      const res = await languageIntelApi.grammarExercise({ targetLang, topicId: selected.id, mode: 'grade', answers });
      setExercise((prev) => ({ ...(prev ?? {}), ...res, questions: res.questions ?? prev?.questions }));
      void load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setGrading(false);
    }
  };

  const tp = targetTextProps(targetLang);
  const filtered = topics.filter((t) => registerFilter === 'all' || t.register === registerFilter);
  const masteredCount = topics.filter((t) => t.status === 'mastered' || (t.score ?? 0) >= 80).length;
  const progressPct = topics.length > 0 ? Math.round((masteredCount / topics.length) * 100) : 0;

  /* ---------------- 讲解 + 练习页 ---------------- */
  if (selected) {
    const gradedMap = new Map((exercise?.graded ?? []).map((g) => [g.id, g]));
    return (
      <div className="space-y-5">
        <button
          type="button"
          onClick={() => setSelected(null)}
          className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{zh ? '返回语法主题' : 'Back to topics'}</span>
        </button>

        <header className="border-b border-[var(--color-one-border)] pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight text-[color:var(--color-one-text)]">{selected.title}</h2>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                selected.register === 'dialect'
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
              }`}
            >
              {registerLabel(selected.register, zh)}
            </span>
            {selected.level && (
              <span className="rounded-full bg-[var(--color-one-surface-soft)] px-2.5 py-0.5 text-[11px] text-[color:var(--color-one-text-dim)]">
                {selected.level}
              </span>
            )}
          </div>
          {selected.titleTarget && (
            <p dir={tp.dir} lang={tp.lang} className={`${tp.className} mt-1 text-lg text-[color:var(--color-one-text-muted)]`} style={tp.style}>
              {selected.titleTarget}
            </p>
          )}
          {selected.register === 'dialect' && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
              {zh ? '注意：这是方言用法，和现代标准阿拉伯语（MSA）不同，考试与正式场合请用标准语。' : 'Note: dialect usage — different from MSA. Use MSA in exams and formal settings.'}
            </p>
          )}
        </header>

        {error && <p className="text-sm text-red-600 dark:text-red-300">{error}</p>}

        <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5" aria-label={zh ? '讲解' : 'Explanation'}>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
            <GraduationCap className="h-4 w-4 text-sky-600 dark:text-cyan-300" />
            {zh ? '讲解' : 'Explanation'}
          </h3>
          {explainLoading ? (
            <div className="mt-4 flex items-center text-sm text-[color:var(--color-one-text-muted)]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              {zh ? '正在讲解…' : 'Explaining…'}
            </div>
          ) : explain ? (
            <>
              <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[color:var(--color-one-text)]">{explain.explanation}</p>
              {(explain.examples?.length ?? 0) > 0 && (
                <div className="mt-4 space-y-2">
                  <p className="text-xs text-[color:var(--color-one-text-dim)]">{zh ? '例句' : 'Examples'}</p>
                  {explain.examples!.map((ex, i) => (
                    <div key={i} className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 p-3.5">
                      <p dir={tp.dir} lang={tp.lang} className={`${tp.className} text-[17px] text-[color:var(--color-one-text)]`} style={tp.style}>
                        {ex.target}
                      </p>
                      {ex.translation && <p className="mt-1 text-xs text-[color:var(--color-one-text-muted)]">{ex.translation}</p>}
                      {ex.note && <p className="mt-1 text-xs leading-relaxed text-[color:var(--color-one-text-dim)]">{ex.note}</p>}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <p className="mt-3 text-sm text-[color:var(--color-one-text-muted)]">
              {zh ? '讲解没加载出来，返回再点一次试试。' : 'Explanation failed to load. Go back and try again.'}
            </p>
          )}
        </section>

        <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5" aria-label={zh ? '练习' : 'Practice'}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
              <PenLine className="h-4 w-4 text-sky-600 dark:text-cyan-300" />
              {zh ? '练习' : 'Practice'}
            </h3>
            <button
              type="button"
              disabled={exerciseLoading}
              onClick={() => void generateExercise()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-sky-600 px-4 text-xs font-medium text-white transition hover:bg-sky-500 disabled:opacity-60 cursor-pointer"
            >
              {exerciseLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              {exercise ? (zh ? '再来一组' : 'New set') : zh ? '生成练习' : 'Generate'}
            </button>
          </div>

          {exercise?.questions && exercise.questions.length > 0 && (
            <div className="mt-4 space-y-4">
              {exercise.questions.map((q, qi) => {
                const g = gradedMap.get(q.id);
                return (
                  <div key={q.id} className="rounded-xl border border-[var(--color-one-border)] p-4">
                    <p className="text-sm font-medium text-[color:var(--color-one-text)]">
                      {qi + 1}. {q.promptZh}
                    </p>
                    {q.promptTarget && (
                      <p dir={tp.dir} lang={tp.lang} className={`${tp.className} mt-2 text-[17px] text-[color:var(--color-one-text)]`} style={tp.style}>
                        {q.promptTarget}
                      </p>
                    )}
                    {q.options && q.options.length > 0 ? (
                      <div className="mt-3 grid gap-2">
                        {q.options.map((opt, oi) => {
                          const isSelected = answers[q.id] === String(oi);
                          return (
                            <button
                              key={oi}
                              type="button"
                              onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: String(oi) }))}
                              dir={tp.dir}
                              lang={tp.lang}
                              className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-sm transition cursor-pointer ${tp.className} ${
                                isSelected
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
                    ) : (
                      <input
                        type="text"
                        value={answers[q.id] || ''}
                        onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                        placeholder={zh ? '输入你的答案' : 'Your answer'}
                        dir={tp.dir}
                        lang={tp.lang}
                        className={`${tp.className} mt-3 min-h-[48px] w-full rounded-xl border border-[var(--color-one-border)] bg-transparent px-3.5 text-base text-[color:var(--color-one-text)] outline-none focus:border-sky-500`}
                        style={tp.style}
                      />
                    )}
                    {g && (
                      <div className="mt-3 space-y-1.5">
                        <p className={`flex items-start gap-1.5 text-sm ${g.correct ? 'text-emerald-600 dark:text-emerald-300' : 'text-red-600 dark:text-red-300'}`}>
                          {g.correct ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
                          <span>
                            {g.correct ? (zh ? '答对了' : 'Correct') : zh ? `正确答案：${g.correctAnswer ?? ''}` : `Correct answer: ${g.correctAnswer ?? ''}`}
                          </span>
                        </p>
                        {g.explanation && <p className="text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">{g.explanation}</p>}
                      </div>
                    )}
                  </div>
                );
              })}
              {exercise.score !== undefined && (
                <p className="text-sm font-medium text-[color:var(--color-one-text)]">
                  {zh ? `本组得分：${exercise.score}` : `Score: ${exercise.score}`}
                </p>
              )}
              <button
                type="button"
                disabled={grading}
                onClick={() => void gradeExercise()}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-sky-600 px-5 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:opacity-60 cursor-pointer sm:w-auto"
              >
                {grading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                {grading ? (zh ? '批改中…' : 'Grading…') : zh ? '交卷批改' : 'Grade'}
              </button>
            </div>
          )}
        </section>
      </div>
    );
  }

  /* ---------------- 主题列表 ---------------- */
  return (
    <div className="space-y-6">
      <header className="border-b border-[var(--color-one-border)] pb-5">
        <div className="flex items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
          <span>{zh ? '智能学习' : 'Smart Learning'}</span>
          <span aria-hidden="true">·</span>
          <span>{targetLangLabelZh(targetLang)}</span>
        </div>
        <h2 className="mt-1 text-xl font-semibold tracking-tight text-[color:var(--color-one-text)]">
          {zh ? '语法系统' : 'Grammar'}
        </h2>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
          {zh
            ? '按主题学语法：点开看讲解、做练习，掌握进度会记在你的学习档案里。阿拉伯语主题严格区分标准语（MSA）和方言。'
            : 'Learn grammar by topic: explanations, practice, and tracked mastery. Arabic topics clearly mark MSA vs dialect.'}
        </p>
      </header>

      {error && <p className="text-sm text-red-600 dark:text-red-300">{error}</p>}

      {/* 掌握进度 */}
      <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5" aria-label={zh ? '掌握进度' : 'Mastery'}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-[color:var(--color-one-text)]">{zh ? '掌握进度' : 'Mastery'}</h3>
          <span className="text-xs tabular-nums text-[color:var(--color-one-text-dim)]">
            {zh ? `已掌握 ${masteredCount} / ${topics.length} 个主题 · ${progressPct}%` : `${masteredCount} / ${topics.length} · ${progressPct}%`}
          </span>
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--color-one-border)]" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100} aria-label={zh ? '掌握进度' : 'Mastery'}>
          <div className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-400 transition-all" style={{ width: `${progressPct}%` }} />
        </div>
      </section>

      {/* 语体筛选 */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label={zh ? '语体筛选' : 'Register filter'}>
        {([
          { id: 'all' as const, zh: '全部', en: 'All' },
          { id: 'MSA' as const, zh: '标准语 MSA', en: 'MSA' },
          { id: 'dialect' as const, zh: '方言', en: 'Dialect' },
          { id: 'general' as const, zh: '通用', en: 'General' },
        ]).map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={registerFilter === f.id}
            onClick={() => setRegisterFilter(f.id)}
            className={`min-h-[38px] rounded-xl border px-3.5 text-xs font-medium transition cursor-pointer ${
              registerFilter === f.id
                ? 'border-sky-500 bg-sky-600 text-white'
                : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:border-sky-400/50'
            }`}
          >
            {zh ? f.zh : f.en}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center py-10 text-sm text-[color:var(--color-one-text-muted)]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          {zh ? '加载中…' : 'Loading…'}
        </div>
      ) : filtered.length === 0 ? (
        <p className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5 text-sm text-[color:var(--color-one-text-muted)]">
          {zh ? '这个分类下还没有语法主题。' : 'No topics in this category yet.'}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {filtered.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => void openTopic(t)}
              className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4 text-left transition hover:border-sky-400/50 cursor-pointer"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[color:var(--color-one-text)]">{t.title}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    t.register === 'dialect'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                  }`}
                >
                  {registerLabel(t.register, zh)}
                </span>
                {t.level && <span className="text-[11px] text-[color:var(--color-one-text-dim)]">{t.level}</span>}
              </div>
              {t.titleTarget && (
                <p dir={tp.dir} lang={tp.lang} className={`${tp.className} mt-1 text-[15px] text-[color:var(--color-one-text-muted)]`} style={tp.style}>
                  {t.titleTarget}
                </p>
              )}
              {t.summary && <p className="mt-1.5 text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">{t.summary}</p>}
              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="text-[11px] text-[color:var(--color-one-text-dim)]">
                  {t.status === 'mastered' || (t.score ?? 0) >= 80
                    ? zh ? '已掌握' : 'Mastered'
                    : t.score !== undefined
                      ? zh ? `练习得分 ${t.score}` : `Score ${t.score}`
                      : zh ? '未开始' : 'Not started'}
                </span>
                {t.score !== undefined && (
                  <span className="text-[11px] tabular-nums text-[color:var(--color-one-text-dim)]">{t.score}</span>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default GrammarStudio;
