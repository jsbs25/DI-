// ONE LANGUAGE INTELLIGENCE —— 学习路线与每日任务
// 阶段列表（目标 / 词汇 / 语法 / 听·说·读·写四项训练要求）+ 今日任务清单（可勾选完成）+ 进度条。
// 路线按 ONE 内部学习分级与目标生成；无路线时可一键生成。所有数据走 api.ts。

import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Check, CheckCircle2, Circle, GraduationCap, Headphones, Loader2, Mic, PenLine, RefreshCw, Sparkles } from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import {
  errorMessage,
  isRtlText,
  languageIntelApi,
  targetLangLabelZh,
  targetTextProps,
  type DailyTask,
  type LearningPath,
  type PathStage,
} from './api.ts';

export interface LearningPathViewProps {
  lang: Language;
  targetLang?: string;
}

const TRAINING_META = [
  { key: 'listening' as const, icon: Headphones, zh: '听力', en: 'Listening' },
  { key: 'speaking' as const, icon: Mic, zh: '口语', en: 'Speaking' },
  { key: 'reading' as const, icon: BookOpen, zh: '阅读', en: 'Reading' },
  { key: 'writing' as const, icon: PenLine, zh: '写作', en: 'Writing' },
];

/** 目标语词汇/例句：阿拉伯语一律 RTL + 真字体 + 行高 1.9 */
const TargetChip: React.FC<{ text: string; targetLang: string }> = ({ text, targetLang }) => {
  const rtl = isRtlText(text);
  const p = targetTextProps(targetLang);
  return (
    <span
      dir={rtl ? 'rtl' : 'ltr'}
      lang={rtl ? p.lang : undefined}
      className={`inline-flex items-center rounded-full border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] px-2.5 py-1 text-xs text-[color:var(--color-one-text)] ${rtl ? p.className : ''}`}
      style={rtl ? p.style : undefined}
    >
      {text}
    </span>
  );
};

function StageCard({ stage, index, targetLang, zh }: { stage: PathStage; index: number; targetLang: string; zh: boolean }) {
  const status = stage.status || (index === 0 ? 'current' : 'upcoming');
  const statusLabel = status === 'done' ? (zh ? '已完成' : 'Done') : status === 'current' ? (zh ? '正在学' : 'Current') : zh ? '接下来' : 'Up next';
  return (
    <section
      className={`p-5 ${status === 'current' ? 'i2-card-elevated' : 'i2-card'}`}
      aria-label={stage.title}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="qh-serif text-base font-semibold text-[color:var(--color-one-text)]">
          <span className="qh-index-no mr-2 tabular-nums">{index + 1}</span>
          {stage.title}
        </h3>
        <span
          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
            status === 'done'
              ? 'bg-[var(--i2-success)]/15 text-[var(--i2-success)]'
              : status === 'current'
                ? 'bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]'
                : 'bg-[var(--color-one-surface-soft)] text-[color:var(--color-one-text-dim)]'
          }`}
        >
          {statusLabel}
        </span>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">{stage.goal}</p>

      {(stage.vocabulary?.length ?? 0) > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-xs text-[color:var(--color-one-text-dim)]">{zh ? '本阶段词汇' : 'Vocabulary'}</p>
          <div className="flex flex-wrap gap-1.5">
            {stage.vocabulary!.map((w, i) => (
              <TargetChip key={`${w}-${i}`} text={w} targetLang={targetLang} />
            ))}
          </div>
        </div>
      )}

      {(stage.grammar?.length ?? 0) > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-xs text-[color:var(--color-one-text-dim)]">{zh ? '本阶段语法' : 'Grammar'}</p>
          <ul className="space-y-1">
            {stage.grammar!.map((g, i) => (
              <li key={`${g}-${i}`} className="text-sm text-[color:var(--color-one-text-muted)]">
                · {g}
              </li>
            ))}
          </ul>
        </div>
      )}

      {stage.training && (
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {TRAINING_META.map((m) => {
            const req = stage.training?.[m.key];
            if (!req) return null;
            const Icon = m.icon;
            return (
              <div key={m.key} className="rounded-lg border border-[var(--i2-separator)] bg-[var(--i2-fill-secondary)] p-3">
                <p className="flex items-center gap-1.5 text-xs font-medium text-[color:var(--color-one-text)]">
                  <Icon className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
                  {zh ? m.zh : m.en}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">{req}</p>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export const LearningPathView: React.FC<LearningPathViewProps> = ({ lang, targetLang = 'ar' }) => {
  const zh = lang === 'zh';
  const [path, setPath] = useState<LearningPath | null>(null);
  const [tasks, setTasks] = useState<DailyTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [completingId, setCompletingId] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [p, t] = await Promise.all([
        languageIntelApi.getPath(targetLang).catch(() => null),
        languageIntelApi.getTodayTasks(targetLang).catch(() => [] as DailyTask[]),
      ]);
      setPath(p);
      setTasks(t);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [targetLang]);

  useEffect(() => {
    void load();
  }, [load]);

  const generate = async () => {
    if (generating) return;
    setGenerating(true);
    setError('');
    try {
      const p = await languageIntelApi.generatePath({ targetLang });
      setPath(p);
      const t = await languageIntelApi.getTodayTasks(targetLang).catch(() => [] as DailyTask[]);
      setTasks(t);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setGenerating(false);
    }
  };

  const toggleTask = async (task: DailyTask) => {
    if (task.status === 'done' || completingId) return;
    setCompletingId(task.id);
    setError('');
    try {
      const updated = await languageIntelApi.completeTask(task.id, { completedVia: 'path_view' });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: updated.status || 'done' } : t)));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCompletingId('');
    }
  };

  const doneCount = tasks.filter((t) => t.status === 'done').length;
  const progressPct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;
  const stageDone = path?.stages.filter((s) => s.status === 'done').length ?? 0;
  const stagePct = path && path.stages.length > 0 ? Math.round((stageDone / path.stages.length) * 100) : 0;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-[color:var(--color-one-text-muted)]">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        {zh ? '正在加载学习路线…' : 'Loading your path…'}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--color-one-border)] pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
            <span>{zh ? '智能学习' : 'Smart Learning'}</span>
            <span aria-hidden="true">·</span>
            <span>{targetLangLabelZh(targetLang)}</span>
            {path?.internalLevel && (
              <>
                <span aria-hidden="true">·</span>
                <span>{path.internalLevel}</span>
              </>
            )}
          </div>
          <h2 className="qh-serif mt-1 text-xl font-semibold tracking-tight text-[color:var(--color-one-text)]">
            {zh ? '学习路线' : 'Learning Path'}
          </h2>
          {path?.goal && <p className="mt-1 text-sm text-[color:var(--color-one-text-muted)]">{path.goal}</p>}
        </div>
        <button
          type="button"
          disabled={generating}
          onClick={() => void generate()}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--color-one-border)] px-3.5 text-xs font-medium text-[color:var(--color-one-text)] transition hover:bg-[var(--color-one-surface-soft)] disabled:opacity-60 cursor-pointer"
        >
          {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          {path ? (zh ? '刷新路线' : 'Refresh path') : zh ? '生成路线' : 'Generate path'}
        </button>
      </header>

      {error && <p className="text-sm text-[var(--i2-danger)]">{error}</p>}

      {/* 今日任务 */}
      <section className="i2-card p-5" aria-label={zh ? '今日任务' : "Today's tasks"}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="qh-serif flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
            <Sparkles className="h-4 w-4 text-[var(--i2-brand)]" />
            {zh ? '今日任务' : "Today's tasks"}
          </h3>
          <span className="text-xs tabular-nums text-[color:var(--color-one-text-dim)]">
            {doneCount} / {tasks.length}
          </span>
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--color-one-border)]" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100} aria-label={zh ? '今日进度' : "Today's progress"}>
          <div className="h-full w-full origin-left rounded-full bg-[var(--i2-brand)] transition-transform duration-300" style={{ transform: `scaleX(${progressPct / 100})` }} />
        </div>
        {tasks.length === 0 ? (
          <p className="mt-4 text-sm text-[color:var(--color-one-text-muted)]">
            {zh ? '今天还没有任务。生成学习路线后，这里会出现每日任务。' : 'No tasks yet today. Generate a path to get daily tasks.'}
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--i2-separator)]">
            {tasks.map((t) => {
              const done = t.status === 'done';
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    disabled={done || completingId === t.id}
                    onClick={() => void toggleTask(t)}
                    className="flex min-h-[48px] w-full items-center gap-3 py-2 text-left cursor-pointer disabled:cursor-default"
                    aria-pressed={done}
                  >
                    {completingId === t.id ? (
                      <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[var(--i2-brand)]" />
                    ) : done ? (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-[var(--i2-success)]" />
                    ) : (
                      <Circle className="h-5 w-5 shrink-0 text-[color:var(--color-one-text-dim)]" />
                    )}
                    <span className={`flex-1 text-sm ${done ? 'text-[color:var(--color-one-text-dim)] line-through' : 'text-[color:var(--color-one-text)]'}`}>
                      {t.title}
                    </span>
                    <span className="shrink-0 text-[11px] text-[color:var(--color-one-text-dim)]">{t.kind}</span>
                    {done && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--i2-success)]" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 阶段列表 */}
      {!path || path.stages.length === 0 ? (
        <section className="i2-card p-6 text-center sm:p-8">
          <GraduationCap className="mx-auto h-8 w-8 text-[var(--i2-brand)]" />
          <h3 className="qh-serif mt-3 text-base font-semibold text-[color:var(--color-one-text)]">
            {zh ? '还没有学习路线' : 'No learning path yet'}
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
            {zh
              ? '先做入学测试拿到内部分级，再生成路线——每个阶段会写清目标、要学的词汇和语法，以及听、说、读、写四项训练要求。'
              : 'Take the placement test first, then generate a path with clear goals, vocabulary, grammar, and listening / speaking / reading / writing requirements per stage.'}
          </p>
          <button
            type="button"
            disabled={generating}
            onClick={() => void generate()}
            className="mt-5 inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-[var(--i2-brand)] px-5 text-sm font-semibold text-[var(--i2-on-brand)] transition hover:bg-[var(--i2-brand-hover)] disabled:opacity-60 cursor-pointer"
          >
            {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {zh ? '生成我的路线' : 'Generate my path'}
          </button>
        </section>
      ) : (
        <section aria-label={zh ? '阶段列表' : 'Stages'}>
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="qh-serif text-sm font-semibold text-[color:var(--color-one-text)]">
              {zh ? `共 ${path.stages.length} 个阶段` : `${path.stages.length} stages`}
            </h3>
            <span className="text-xs tabular-nums text-[color:var(--color-one-text-dim)]">
              {zh ? `已完成 ${stageDone} 个阶段 · ${stagePct}%` : `${stageDone} done · ${stagePct}%`}
            </span>
          </div>
          <div className="mb-5 h-1.5 overflow-hidden rounded-full bg-[var(--color-one-border)]" role="progressbar" aria-valuenow={stagePct} aria-valuemin={0} aria-valuemax={100} aria-label={zh ? '路线进度' : 'Path progress'}>
            <div className="h-full w-full origin-left rounded-full bg-[var(--i2-brand)] transition-transform duration-300" style={{ transform: `scaleX(${stagePct / 100})` }} />
          </div>
          <div className="space-y-4">
            {path.stages.map((s, i) => (
              <StageCard key={s.id || `${s.title}-${i}`} stage={s} index={i} targetLang={targetLang} zh={zh} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

export default LearningPathView;
