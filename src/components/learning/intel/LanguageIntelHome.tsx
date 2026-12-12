// ONE LANGUAGE INTELLIGENCE —— 学习首页（Quiet Heritage 出版级编辑部排版，秒开无阻塞）
// 聚合视图：当前语言 / ONE 内部学习分级（非官方成绩）/ 今日目标 / 导师寄语 / 七维进展 / 专项训练目录。
// 无学习档案时引导先做入学测试；导师寄语后台异步加载不阻塞首屏。

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import { PulseDots, Skeleton, StepTrack } from '../../ui/interactions.tsx';
import {
  SKILL_KEYS,
  SKILL_LABEL_ZH,
  errorMessage,
  formatDateTime,
  languageIntelApi,
  targetLangLabelZh,
  type AssessmentOverview,
  type DailyTask,
  type LearnerProfile,
  type LearningPath,
} from './api.ts';

export type IntelView =
  | 'home'
  | 'placement'
  | 'path'
  | 'listening'
  | 'writing'
  | 'grammar'
  | 'vocabulary'
  | 'pronunciation'
  | 'reading'
  | 'review'
  | 'archive';

export interface LanguageIntelHomeProps {
  lang: Language;
  targetLang?: string;
  onNavigate?: (view: IntelView) => void;
}

function SkillBar({ label, value }: { label: string; value?: number }) {
  const pct = Math.max(0, Math.min(100, Math.round(value ?? 0)));
  return (
    <div className="flex items-center gap-4">
      <span className="w-11 shrink-0 text-xs tracking-wide text-[color:var(--color-one-text-muted)]">{label}</span>
      <div
        className="h-[3px] flex-1 overflow-hidden rounded-full bg-[var(--color-one-border)]"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div
          className="h-full w-full origin-left rounded-full bg-[var(--i2-brand)] transition-transform duration-500"
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </div>
      <span className="w-8 shrink-0 text-right text-xs tabular-nums text-[color:var(--color-one-text-dim)]">
        {value === undefined ? '—' : pct}
      </span>
    </div>
  );
}

const TRAINING_CURRICULUM: Array<{
  no: string;
  view: IntelView;
  zh: string;
  zhSub: string;
  en: string;
  enSub: string;
}> = [
  { no: '01', view: 'listening', zh: '听力训练', zhSub: '精听辨音与语境理解', en: 'Listening', enSub: 'Comprehension & audio drills' },
  { no: '02', view: 'reading', zh: '阅读训练', zhSub: '分层短文与精读问答', en: 'Reading', enSub: 'Graded passages & analysis' },
  { no: '03', view: 'writing', zh: '写作训练', zhSub: '成段表达与逐句批改', en: 'Writing', enSub: 'Composition & feedback' },
  { no: '04', view: 'pronunciation', zh: '发音训练', zhSub: '重音节奏与跟读校音', en: 'Pronunciation', enSub: 'Cadence & model audio' },
  { no: '05', view: 'grammar', zh: '语法系统', zhSub: '词法结构与句型推演', en: 'Grammar', enSub: 'Structure & usage drills' },
  { no: '06', view: 'vocabulary', zh: '词汇记忆', zhSub: '语境词卡与间隔复现', en: 'Vocabulary', enSub: 'Contextual retention' },
  { no: '07', view: 'review', zh: '今日复习', zhSub: '生词与错题统一清零', en: 'Today’s Review', enSub: 'Due words & mistakes' },
];

export const LanguageIntelHome: React.FC<LanguageIntelHomeProps> = ({ lang, targetLang = 'ar', onNavigate }) => {
  const zh = lang === 'zh';
  const [profile, setProfile] = useState<LearnerProfile | null>(null);
  const [path, setPath] = useState<LearningPath | null>(null);
  const [tasks, setTasks] = useState<DailyTask[]>([]);
  const [dueCount, setDueCount] = useState<number | null>(null);
  const [errorDueCount, setErrorDueCount] = useState<number | null>(null);
  const [overview, setOverview] = useState<AssessmentOverview | null>(null);
  const [suggestion, setSuggestion] = useState('');
  const [suggestionLoading, setSuggestionLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [dataWarning, setDataWarning] = useState('');
  const loadEpochRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++loadEpochRef.current;
    setLoading(true);
    setError('');
    setDataWarning('');
    setSuggestion('');
    // Clear the previous language's learner data while the new profile is loading.
    setProfile(null);
    setPath(null);
    setTasks([]);
    setDueCount(null);
    setErrorDueCount(null);
    setOverview(null);
    try {
      const [profileResult, pathResult, tasksResult, dueResult, overviewResult, countsResult] =
        await Promise.allSettled([
          languageIntelApi.getProfile(targetLang),
          languageIntelApi.getPath(targetLang),
          languageIntelApi.getTodayTasks(targetLang),
          languageIntelApi.getDueVocabulary(targetLang),
          languageIntelApi.getAssessmentOverview(targetLang),
          languageIntelApi.getReviewCounts(targetLang),
        ]);

      if (requestId !== loadEpochRef.current) return;

      // A real empty profile differs from an unavailable API; do not mislabel a failure as a new learner.
      if (profileResult.status === 'rejected') throw profileResult.reason;

      setProfile(profileResult.value);
      setPath(pathResult.status === 'fulfilled' ? pathResult.value : null);
      setTasks(tasksResult.status === 'fulfilled' ? tasksResult.value : []);
      setOverview(overviewResult.status === 'fulfilled' ? overviewResult.value : null);

      const due = dueResult.status === 'fulfilled' ? dueResult.value : null;
      const counts = countsResult.status === 'fulfilled' ? countsResult.value : null;
      setDueCount(counts ? counts.vocabDue : due ? due.cards.length : null);
      setErrorDueCount(counts ? counts.errorDue : null);

      const optionalFailures = [pathResult, tasksResult, dueResult, overviewResult, countsResult]
        .filter((result) => result.status === 'rejected').length;
      if (optionalFailures > 0) {
        setDataWarning(zh
          ? `${optionalFailures} 项学习数据暂时无法读取；已保留可用内容，请稍后刷新。`
          : `${optionalFailures} learning data source(s) are temporarily unavailable. Available content is preserved.`);
      }
    } catch (err) {
      if (requestId === loadEpochRef.current) setError(errorMessage(err));
    } finally {
      if (requestId === loadEpochRef.current) setLoading(false);
    }
  }, [targetLang, zh]);

  useEffect(() => {
    void load();
    return () => {
      loadEpochRef.current += 1;
    };
  }, [load]);

  useEffect(() => {
    if (!profile) {
      setSuggestion('');
      setSuggestionLoading(false);
      return;
    }
    let alive = true;
    setSuggestionLoading(true);
    const weak = (profile.weakPoints ?? []).slice(0, 3).join('、');
    const vocabDue = dueCount === null
      ? (zh ? '暂时无法读取' : 'unavailable')
      : String(dueCount);
    languageIntelApi
      .teacherExplain({
        targetLang,
        question: zh
          ? `请根据我的学习档案，用一两句话给我今天的学习建议。当前内部分级：${profile.internalLevel || '未定'}；薄弱项：${weak || '暂无记录'}；今日待复习词汇：${vocabDue}。`
          : `Give me a one-to-two sentence study suggestion for today. Level: ${profile.internalLevel || 'unknown'}; weak points: ${weak || 'none'}; due words: ${vocabDue}.`,
      })
      .then((res) => {
        if (alive) setSuggestion(res.explanation || '');
      })
      .catch(() => {
        if (alive) setSuggestion('');
      })
      .finally(() => {
        if (alive) setSuggestionLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [profile, targetLang, dueCount, zh]);

  const go = (view: IntelView) => onNavigate?.(view);
  const doneTasks = tasks.filter((t) => t.status === 'done').length;
  const currentStage = path?.stages.find((s) => s.status === 'current') || path?.stages[0];
  const recentHistory = [...(overview?.history ?? [])]
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 3);
  const skillScores = profile?.skillScores ?? overview?.skillScores ?? {};

  if (loading) {
    return (
      <div className="space-y-8" aria-busy="true" aria-label={zh ? '正在加载学习档案' : 'Loading study profile'}>
        <header className="border-b border-[var(--color-one-border)] pb-5 space-y-2.5">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-4 w-56" />
        </header>
        <div className="grid gap-6 sm:grid-cols-2">
          <div className="space-y-3">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
          <div className="space-y-3">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-8 w-16" />
            <Skeleton className="h-3 w-2/5" />
          </div>
        </div>
        <div className="space-y-3 pt-4 border-t border-[var(--color-one-border)]">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-2 w-full" />
          <Skeleton className="h-2 w-5/6" />
          <Skeleton className="h-2 w-4/5" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 i2-enter">
      <header className="flex flex-col gap-2 border-b border-[var(--color-one-border)] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="qh-meta">
            <span>{zh ? '学习档案' : 'STUDY DESK'}</span>
            <span>{targetLangLabelZh(targetLang)}</span>
          </p>
          <h2 className="qh-serif mt-1.5 text-[22px] font-medium tracking-[0.04em] text-[color:var(--color-one-text)]">
            {zh ? '个人研修概览' : 'Study Overview'}
          </h2>
        </div>
        {profile?.internalLevel && (
          <div className="text-xs text-[color:var(--color-one-text-muted)] sm:text-right">
            <span>{zh ? '当前阶段 ' : 'Level '}</span>
            <span className="font-semibold text-[color:var(--color-one-text)]">{profile.internalLevel}</span>
            <span className="ml-1.5 text-[color:var(--color-one-text-dim)]">
              {zh ? '· 内部参考分级' : '· internal scale'}
            </span>
          </div>
        )}
      </header>

      {error && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-[var(--i2-danger)]" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => void load()} className="font-medium underline underline-offset-4">
            {zh ? '重试' : 'Retry'}
          </button>
        </div>
      )}
      {dataWarning && <p className="text-xs text-[color:var(--color-one-text-muted)]" role="status">{dataWarning}</p>}

      {!profile && !error && (
        <section className="py-10 text-center">
          <p className="qh-meta justify-center">{zh ? '初次入座' : 'FIRST SESSION'}</p>
          <h3 className="qh-serif mt-2 text-lg font-medium text-[color:var(--color-one-text)]">
            {zh ? '先完成一次十分钟分级自测' : 'Start with a ten-minute placement check'}
          </h3>
          <p className="mx-auto mt-2.5 max-w-md text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
            {zh
              ? '测完即可生成你的七项能力基线与每日学习路线。'
              : 'Establishes your seven-skill baseline and builds your daily curriculum.'}
          </p>
          <button
            type="button"
            onClick={() => go('placement')}
            className="i2-pressable mt-6 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--i2-brand)] px-6 text-sm font-medium text-[var(--i2-on-brand)] transition hover:bg-[var(--i2-brand-hover)] cursor-pointer"
          >
            <span>{zh ? '开始分级测试' : 'Start placement'}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </section>
      )}

      {profile && (
        <>
          <section aria-label={zh ? '今日焦点' : 'Today'}>
            <div className="mb-3 flex items-baseline gap-2.5">
              <span className="qh-index-no">01</span>
              <h3 className="qh-serif text-[15px] font-medium tracking-[0.08em] text-[color:var(--color-one-text)]">
                {zh ? '今日焦点' : 'Daily Focus'}
              </h3>
              <span className="qh-en-label ml-auto">Today</span>
            </div>
            <hr className="qh-brush-rule mb-5" style={{ color: 'var(--i2-brand)' }} aria-hidden="true" />

            <div className="grid gap-6 sm:grid-cols-[1.35fr_1fr] sm:gap-8 sm:divide-x sm:divide-[var(--color-one-border)]">
              <div className="flex flex-col justify-between">
                <div>
                  <p className="text-xs tracking-wide text-[color:var(--color-one-text-dim)]">
                    {zh ? '当前目标' : 'Current goal'}
                  </p>
                  <p className="mt-2 text-[15px] leading-relaxed text-[color:var(--color-one-text)]">
                    {currentStage?.goal || profile.goal || (zh ? '按计划完成今日学习任务。' : "Complete today's planned tasks.")}
                  </p>
                  <div className="mt-3.5 flex items-center gap-3">
                    {tasks.length > 0 && (
                      <StepTrack total={Math.min(tasks.length, 6)} current={Math.min(doneTasks, 6)} />
                    )}
                    <span className="text-xs tabular-nums text-[color:var(--color-one-text-muted)]">
                      {zh ? `已完成 ${doneTasks} / ${tasks.length}` : `${doneTasks} / ${tasks.length} done`}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => go('path')}
                  className="mt-4 inline-flex w-fit items-center gap-1.5 text-xs font-medium text-[var(--i2-brand)] hover:underline cursor-pointer"
                >
                  <span>{zh ? '查看学习路线' : 'View learning path'}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex flex-col justify-between sm:pl-8">
                <div>
                  <p className="text-xs tracking-wide text-[color:var(--color-one-text-dim)]">
                    {zh ? '待复习队列 · FSRS' : 'Review queue · FSRS'}
                  </p>
                  <p className="qh-serif mt-1.5 text-4xl font-medium tabular-nums tracking-tight text-[color:var(--color-one-text)]">
                    {dueCount === null && errorDueCount === null ? '—' : (dueCount ?? 0) + (errorDueCount ?? 0)}
                    <span className="ml-1.5 font-sans text-xs font-normal text-[color:var(--color-one-text-muted)]">
                      {zh ? '项' : 'items'}
                    </span>
                  </p>
                  <p className="mt-1 text-xs tabular-nums text-[color:var(--color-one-text-muted)]">
                    {zh
                      ? `生词 ${dueCount ?? '—'} · 错题 ${errorDueCount ?? '—'}`
                      : `Words ${dueCount ?? '—'} · Mistakes ${errorDueCount ?? '—'}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => go('review')}
                  className="mt-4 inline-flex w-fit items-center gap-1.5 text-xs font-medium text-[var(--i2-brand)] hover:underline cursor-pointer"
                >
                  <span>{zh ? '开始今日复习' : 'Start review'}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-6 border-t border-[var(--color-one-border)] pt-4" aria-label={zh ? '导师寄语' : 'Tutor note'}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] uppercase tracking-[0.12em] text-[color:var(--color-one-text-dim)]">
                  {zh ? '导师寄语' : 'Tutor Note'}
                </span>
                {suggestionLoading && <PulseDots />}
              </div>
              {suggestionLoading && !suggestion ? (
                <div className="mt-2.5 space-y-2 max-w-2xl">
                  <Skeleton className="h-3.5 w-11/12" />
                  <Skeleton className="h-3.5 w-2/3" />
                </div>
              ) : (
                <p className="mt-2 max-w-3xl whitespace-pre-wrap text-sm leading-[1.8] text-[color:var(--color-one-text-muted)]">
                  {suggestion ||
                    ((profile.weakPoints?.length ?? 0) > 0
                      ? zh
                        ? `今天优先巩固 ${profile.weakPoints!.slice(0, 3).join('、')}，再将待复习生词清零。`
                        : `Focus on ${profile.weakPoints!.slice(0, 3).join(', ')} first, then clear your due queue.`
                      : zh
                        ? '先按顺序完成今日任务，再回看七项能力曲线。'
                        : 'Work through today’s sequence first, then review your progress curve.')}
                </p>
              )}
            </div>
          </section>

          <section aria-label={zh ? '七维进展' : 'Progress'}>
            <div className="mb-3 flex items-baseline gap-2.5">
              <span className="qh-index-no">02</span>
              <h3 className="qh-serif text-[15px] font-medium tracking-[0.08em] text-[color:var(--color-one-text)]">
                {zh ? '七维进展' : 'Skill Profile'}
              </h3>
              <button
                type="button"
                onClick={() => go('archive')}
                className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-[var(--i2-brand)] hover:underline cursor-pointer"
              >
                <span>{zh ? '完整档案' : 'Archive'}</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
            <hr className="qh-brush-rule mb-5" style={{ color: 'var(--i2-brand)' }} aria-hidden="true" />

            <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr] lg:items-start">
              <div className="space-y-3">
                {SKILL_KEYS.map((k) => (
                  <SkillBar key={k} label={SKILL_LABEL_ZH[k]} value={skillScores[k]} />
                ))}
              </div>
              {recentHistory.length > 0 && (
                <div className="border-t border-[var(--color-one-border)] pt-4 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
                  <p className="mb-2.5 text-[11px] uppercase tracking-[0.12em] text-[color:var(--color-one-text-dim)]">
                    {zh ? '最近记录' : 'Recent Log'}
                  </p>
                  <ul className="divide-y divide-[var(--color-one-border)]/70">
                    {recentHistory.map((h) => (
                      <li
                        key={h.id}
                        className="flex items-center justify-between py-2 text-xs text-[color:var(--color-one-text-muted)] first:pt-0 last:pb-0"
                      >
                        <span>{h.kind}</span>
                        <span className="tabular-nums text-[color:var(--color-one-text-dim)]">{formatDateTime(h.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>

          <section aria-label={zh ? '专项训练' : 'Curriculum'}>
            <div className="mb-3 flex items-baseline gap-2.5">
              <span className="qh-index-no">03</span>
              <h3 className="qh-serif text-[15px] font-medium tracking-[0.08em] text-[color:var(--color-one-text)]">
                {zh ? '专项训练' : 'Training Index'}
              </h3>
              <span className="qh-en-label ml-auto">Curriculum</span>
            </div>
            <hr className="qh-brush-rule mb-2" style={{ color: 'var(--i2-brand)' }} aria-hidden="true" />

            <nav className="grid sm:grid-cols-2 sm:gap-x-10" aria-label={zh ? '训练入口' : 'Training'}>
              {TRAINING_CURRICULUM.map((item) => (
                <button
                  key={item.view}
                  type="button"
                  onClick={() => go(item.view)}
                  className="group flex items-baseline justify-between gap-4 border-b border-[var(--color-one-border)] py-3.5 text-left transition-colors hover:border-[var(--i2-brand)] cursor-pointer"
                >
                  <div className="flex items-baseline gap-3.5 min-w-0">
                    <span className="font-mono text-[11px] tabular-nums text-[color:var(--color-one-text-dim)]">
                      {item.no}
                    </span>
                    <div className="min-w-0">
                      <span className="text-sm font-medium text-[color:var(--color-one-text)] group-hover:text-[var(--i2-brand)] transition-colors">
                        {zh ? item.zh : item.en}
                      </span>
                      <span className="ml-2.5 text-xs text-[color:var(--color-one-text-dim)]">
                        {zh ? item.zhSub : item.enSub}
                      </span>
                    </div>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[color:var(--color-one-text-dim)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--i2-brand)]" />
                </button>
              ))}
            </nav>
          </section>
        </>
      )}
    </div>
  );
};

export default LanguageIntelHome;
