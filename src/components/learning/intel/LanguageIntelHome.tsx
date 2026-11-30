// ONE LANGUAGE INTELLIGENCE —— 学习首页（Quiet Futurism：安静、简洁、留白、内容为中心）
// 聚合视图：当前语言 / ONE 内部学习分级（非官方成绩）/ 今日目标 / 学习进度 / 最近练习 / 待复习数量 / ONE AI 教师建议。
// 无学习档案时引导先做入学测试；所有数据走 api.ts（服务端档案），不直连 localStorage。

import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CalendarCheck,
  GraduationCap,
  Headphones,
  Layers,
  Loader2,
  Mic,
  PenLine,
  Sparkles,
  Target,
} from 'lucide-react';
import type { Language } from '../../../types/index.ts';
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

/** 智能学习子视图标识（供上层 ArabicLearningHub 接线切换用） */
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
  /** 正在学习的语言（默认阿拉伯语，与语言中心现状一致） */
  targetLang?: string;
  onNavigate?: (view: IntelView) => void;
}

function SkillBar({ label, value }: { label: string; value?: number }) {
  const pct = Math.max(0, Math.min(100, Math.round(value ?? 0)));
  return (
    <div className="flex items-center gap-3">
      <span className="w-10 shrink-0 text-xs text-[color:var(--color-one-text-muted)]">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--color-one-border)]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="h-full w-full origin-left rounded-full bg-[var(--i2-brand)] transition-transform duration-300" style={{ transform: `scaleX(${pct / 100})` }} />
      </div>
      <span className="w-8 shrink-0 text-right text-xs tabular-nums text-[color:var(--color-one-text-dim)]">{value === undefined ? '—' : pct}</span>
    </div>
  );
}

export const LanguageIntelHome: React.FC<LanguageIntelHomeProps> = ({ lang, targetLang = 'ar', onNavigate }) => {
  const zh = lang === 'zh';
  const [profile, setProfile] = useState<LearnerProfile | null>(null);
  const [path, setPath] = useState<LearningPath | null>(null);
  const [tasks, setTasks] = useState<DailyTask[]>([]);
  const [dueCount, setDueCount] = useState<number | null>(null);
  const [errorDueCount, setErrorDueCount] = useState<number | null>(null);
  const [overview, setOverview] = useState<AssessmentOverview | null>(null);
  const [suggestion, setSuggestion] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [p, pa, t, due, ov, reviewCounts] = await Promise.all([
        languageIntelApi.getProfile(targetLang).catch(() => null),
        languageIntelApi.getPath(targetLang).catch(() => null),
        languageIntelApi.getTodayTasks(targetLang).catch(() => [] as DailyTask[]),
        languageIntelApi.getDueVocabulary(targetLang).catch(() => ({ cards: [] })),
        languageIntelApi.getAssessmentOverview(targetLang).catch(() => null),
        languageIntelApi.getReviewCounts(targetLang).catch(() => null),
      ]);
      setProfile(p);
      setPath(pa);
      setTasks(t);
      setDueCount(reviewCounts ? reviewCounts.vocabDue : due.cards.length);
      setErrorDueCount(reviewCounts ? reviewCounts.errorDue : null);
      setOverview(ov);

      // ONE AI 教师建议：把档案薄弱项交给教师生成一句今日建议；失败时用档案数据本身兜底，不编造
      if (p) {
        try {
          const weak = (p.weakPoints ?? []).slice(0, 3).join('、');
          const res = await languageIntelApi.teacherExplain({
            targetLang,
            question: zh
              ? `请根据我的学习档案，用一两句话给我今天的学习建议。当前内部分级：${p.internalLevel || '未定'}；薄弱项：${weak || '暂无记录'}；今日待复习词汇：${due.cards.length} 个。`
              : `Give me a one-to-two sentence study suggestion for today. Level: ${p.internalLevel || 'unknown'}; weak points: ${weak || 'none'}; due words: ${due.cards.length}.`,
          });
          setSuggestion(res.explanation || '');
        } catch {
          setSuggestion('');
        }
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [targetLang, zh]);

  useEffect(() => {
    void load();
  }, [load]);

  const go = (view: IntelView) => onNavigate?.(view);
  const doneTasks = tasks.filter((t) => t.status === 'done').length;
  const currentStage = path?.stages.find((s) => s.status === 'current') || path?.stages[0];
  const recentHistory = [...(overview?.history ?? [])]
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 3);
  const skillScores = profile?.skillScores ?? overview?.skillScores ?? {};

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-[color:var(--color-one-text-muted)]">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        {zh ? '正在加载你的学习档案…' : 'Loading your study profile…'}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 头部：当前语言 + 内部分级 */}
      <header className="border-b border-[var(--color-one-border)] pb-5">
        <div className="flex items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
          <span>{zh ? '智能学习' : 'Smart Learning'}</span>
          <span aria-hidden="true">·</span>
          <span>{targetLangLabelZh(targetLang)}</span>
        </div>
        <h2 className="qh-serif mt-1 text-xl font-semibold tracking-tight text-[color:var(--color-one-text)]">
          {zh ? '学习首页' : 'Learning Home'}
        </h2>
        {profile?.internalLevel && (
          <p className="mt-2 text-sm text-[color:var(--color-one-text-muted)]">
            {zh ? '当前阶段：' : 'Current level: '}
            <span className="font-semibold text-[color:var(--color-one-text)]">{profile.internalLevel}</span>
            <span className="ml-2 text-xs text-[color:var(--color-one-text-dim)]">
              {zh ? '（ONE 内部学习分级，非官方成绩）' : '(ONE internal level, not an official score)'}
            </span>
          </p>
        )}
      </header>

      {error && <p className="text-sm text-[var(--i2-danger)]">{error}</p>}

      {/* 无档案：引导入学测试 */}
      {!profile && (
        <section className="i2-card p-6 text-center sm:p-8">
          <GraduationCap className="mx-auto h-8 w-8 text-[var(--i2-brand)]" />
          <h3 className="qh-serif mt-3 text-base font-semibold text-[color:var(--color-one-text)]">
            {zh ? '先做一次入学测试' : 'Start with a placement test'}
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
            {zh
              ? '大约十分钟，测完会得到你的 ONE 内部学习分级和七项技能初评，学习路线和每日任务会按你的水平来安排。'
              : 'About ten minutes. You will get your ONE internal level and a first read on seven skills, and your path will be built around you.'}
          </p>
          <button
            type="button"
            onClick={() => go('placement')}
            className="mt-5 inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-[var(--i2-brand)] px-5 text-sm font-semibold text-[var(--i2-on-brand)] transition hover:bg-[var(--i2-brand-hover)] cursor-pointer"
          >
            {zh ? '开始入学测试' : 'Start placement test'}
            <ArrowRight className="h-4 w-4" />
          </button>
        </section>
      )}

      {profile && (
        <>
          {/* 今日目标 + 待复习 */}
          <section className="grid gap-3 sm:grid-cols-2" aria-label={zh ? '今日目标' : 'Today'}>
            <div className="i2-card p-5">
              <p className="flex items-center gap-1.5 text-xs text-[color:var(--color-one-text-dim)]">
                <Target className="h-3.5 w-3.5" />
                {zh ? '今日目标' : "Today's goal"}
              </p>
              <p className="mt-2 text-sm leading-relaxed text-[color:var(--color-one-text)]">
                {currentStage?.goal || profile.goal || (zh ? '完成今天的学习任务。' : "Finish today's study tasks.")}
              </p>
              <p className="mt-2 text-xs tabular-nums text-[color:var(--color-one-text-muted)]">
                {zh ? `任务 ${doneTasks} / ${tasks.length} 已完成` : `${doneTasks} / ${tasks.length} tasks done`}
              </p>
              <button
                type="button"
                onClick={() => go('path')}
                className="mt-3 inline-flex min-h-[38px] items-center gap-1 text-xs font-medium text-[var(--i2-brand)] hover:underline cursor-pointer"
              >
                {zh ? '看学习路线' : 'View learning path'}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="i2-card p-5">
              <p className="flex items-center gap-1.5 text-xs text-[color:var(--color-one-text-dim)]">
                <Layers className="h-3.5 w-3.5" />
                {zh ? '今日复习（FSRS）' : 'Review due (FSRS)'}
              </p>
              <p className="mt-2 text-3xl font-semibold tabular-nums text-[color:var(--color-one-text)]">
                {dueCount === null && errorDueCount === null ? '—' : (dueCount ?? 0) + (errorDueCount ?? 0)}
                <span className="ml-1 text-sm font-normal text-[color:var(--color-one-text-muted)]">{zh ? '项' : ''}</span>
              </p>
              <p className="mt-1 text-xs tabular-nums text-[color:var(--color-one-text-muted)]">
                {zh
                  ? `生词 ${dueCount ?? '—'} · 错题 ${errorDueCount ?? '—'}`
                  : `Words ${dueCount ?? '—'} · Mistakes ${errorDueCount ?? '—'}`}
              </p>
              <button
                type="button"
                onClick={() => go('review')}
                className="mt-2 inline-flex min-h-[38px] items-center gap-1 text-xs font-medium text-[var(--i2-brand)] hover:underline cursor-pointer"
              >
                {zh ? '开始复习' : 'Start review'}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </section>

          {/* 学习进度：七项技能 */}
          <section className="i2-card p-5" aria-label={zh ? '学习进度' : 'Progress'}>
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="qh-serif flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
                <CalendarCheck className="h-4 w-4 text-[var(--i2-brand)]" />
                {zh ? '学习进度' : 'Progress'}
              </h3>
              <button
                type="button"
                onClick={() => go('archive')}
                className="inline-flex min-h-[36px] items-center gap-1 text-xs font-medium text-[var(--i2-brand)] hover:underline cursor-pointer"
              >
                {zh ? '学习档案' : 'Archive'}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-2.5">
              {SKILL_KEYS.map((k) => (
                <SkillBar key={k} label={SKILL_LABEL_ZH[k]} value={skillScores[k]} />
              ))}
            </div>
            {recentHistory.length > 0 && (
              <div className="mt-5 border-t border-[var(--color-one-border)] pt-4">
                <p className="mb-2 text-xs text-[color:var(--color-one-text-dim)]">{zh ? '最近练习' : 'Recent practice'}</p>
                <ul className="space-y-1.5">
                  {recentHistory.map((h) => (
                    <li key={h.id} className="flex items-center justify-between text-xs text-[color:var(--color-one-text-muted)]">
                      <span>{h.kind}</span>
                      <span className="tabular-nums">{formatDateTime(h.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* ONE AI 教师建议 */}
          <section className="i2-card p-5" aria-label={zh ? '教师建议' : 'Teacher advice'}>
            <h3 className="qh-serif flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
              <Sparkles className="h-4 w-4 text-[var(--i2-brand)]" />
              {zh ? 'ONE AI 教师建议' : 'ONE AI teacher advice'}
            </h3>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
              {suggestion ||
                ((profile.weakPoints?.length ?? 0) > 0
                  ? zh
                    ? `今天先补薄弱项：${profile.weakPoints!.slice(0, 3).join('、')}，再把待复习词汇清掉。`
                    : `Today, work on: ${profile.weakPoints!.slice(0, 3).join(', ')}, then clear your due words.`
                  : zh
                    ? '先把今天的任务做完，练完再来看进步。'
                    : "Finish today's tasks first, then check your progress.")}
            </p>
          </section>

          {/* 快捷入口 */}
          <nav className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label={zh ? '训练入口' : 'Training'}>
            {([
              { view: 'listening' as const, icon: Headphones, zh: '听力训练', en: 'Listening' },
              { view: 'reading' as const, icon: BookOpen, zh: '阅读训练', en: 'Reading' },
              { view: 'writing' as const, icon: PenLine, zh: '写作训练', en: 'Writing' },
              { view: 'pronunciation' as const, icon: Mic, zh: '发音训练', en: 'Pronunciation' },
              { view: 'grammar' as const, icon: GraduationCap, zh: '语法系统', en: 'Grammar' },
              { view: 'vocabulary' as const, icon: Layers, zh: '词汇记忆', en: 'Vocabulary' },
              { view: 'review' as const, icon: CalendarCheck, zh: '今日复习', en: 'Today’s Review' },
            ]).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.view}
                  type="button"
                  onClick={() => go(item.view)}
                  className="flex min-h-[64px] items-center gap-2.5 i2-card px-4 text-left text-sm font-medium text-[color:var(--color-one-text)] transition hover:border-[var(--i2-brand)] cursor-pointer"
                >
                  <Icon className="h-4 w-4 shrink-0 text-[var(--i2-brand)]" />
                  <span>{zh ? item.zh : item.en}</span>
                </button>
              );
            })}
          </nav>
        </>
      )}
    </div>
  );
};

export default LanguageIntelHome;
