// ONE LIBRARY INTELLIGENCE —— 学习面板（卡片复习 / 测验 / 掌握度 / 阅读计划 / 复习提醒）
// 接入说明：将来在 LibraryIntelHome 的 onOpenStudy 处或图书馆「学习」页签挂载；
// 卡片由阅读选区「做卡片」或整书生成（makeCards）；评分走 SM-2-lite（服务端计算下次到期）。
// 测验题目与判分全部来自服务端，前端不编造题目、不自判对错（submit 后展示服务端 score 与解析）。
// 复习提醒状态：以 dueCards 与计划展示「待复习」状态；系统级通知走现有 Agent Runtime 通知表，本面板只呈现状态。
// RTL：卡面/题面为阿拉伯语时自动 dir=rtl。

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlarmClock, BookOpen, CalendarClock, CheckCircle2, ClipboardList, GraduationCap, Layers, Loader2, Play, RotateCcw, Target, X, XCircle } from 'lucide-react';
import {
  ARABIC_TEXT_CLASS,
  errorMessage,
  formatCitationLine,
  formatDateTime,
  isRtlText,
  libraryIntelApi,
  type CardGrade,
  type LibCard,
  type LibDocument,
  type LibQuiz,
  type MasterySummary,
  type ReadingPlan,
} from './api.ts';

export interface StudyPanelProps {
  /** 限定某本书的学习（可选，缺省为全库） */
  docId?: string;
  onClose?: () => void;
  onOpenDoc?: (docId: string) => void;
  theme?: 'light' | 'dark';
}

const GRADES: { id: CardGrade; label: string; hint: string; cls: string }[] = [
  { id: 'again', label: '不会', hint: '很快再出现', cls: 'bg-[var(--i2-brand-soft)] text-[var(--i2-brand)] dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5]' },
  { id: 'hard', label: '模糊', hint: '短间隔复习', cls: 'bg-[rgba(176,122,46,0.08)] text-[var(--i2-warning)] dark:bg-[rgba(176,122,46,0.08)]0/10 dark:text-[var(--i2-warning)]' },
  { id: 'good', label: '记得', hint: '正常间隔', cls: 'bg-[var(--i2-brand-soft)] text-[var(--i2-brand)] dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5]' },
  { id: 'easy', label: '熟练', hint: '长间隔', cls: 'bg-[rgba(74,103,65,0.1)] text-[var(--i2-success)]' },
];

function RtlBlock({ text, className = '' }: { text: string; className?: string }) {
  const rtl = isRtlText(text);
  return (
    <p dir={rtl ? 'rtl' : 'ltr'} className={`whitespace-pre-wrap leading-relaxed ${rtl ? ARABIC_TEXT_CLASS : ''} ${className}`}>
      {text}
    </p>
  );
}

export const StudyPanel: React.FC<StudyPanelProps> = ({ docId, onClose, onOpenDoc, theme = 'light' }) => {
  const [tab, setTab] = useState<'cards' | 'quiz' | 'plan'>('cards');
  const [cards, setCards] = useState<LibCard[]>([]);
  const [cardIdx, setCardIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [reviewed, setReviewed] = useState(0);
  const [mastery, setMastery] = useState<MasterySummary | null>(null);
  const [plans, setPlans] = useState<ReadingPlan[]>([]);
  const [docs, setDocs] = useState<LibDocument[]>([]);
  const [quiz, setQuiz] = useState<LibQuiz | null>(null);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [planForm, setPlanForm] = useState({ docId: docId ?? '', dailyMinutes: 20, targetDate: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cardRes, masteryRes, planRes, docRes] = await Promise.all([
        libraryIntelApi.listCards({ docId, dueOnly: true }),
        libraryIntelApi.mastery(docId),
        libraryIntelApi.listPlans(),
        libraryIntelApi.listDocs({ pageSize: 60 }),
      ]);
      setCards(cardRes.items);
      setCardIdx(0);
      setFlipped(false);
      setMastery(masteryRes);
      setPlans(planRes.items);
      setDocs(docRes.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [docId]);

  useEffect(() => {
    void load();
  }, [load]);

  const currentCard = cards[cardIdx] ?? null;
  const dueCount = mastery?.dueCards ?? cards.length;

  const grade = async (g: CardGrade) => {
    if (!currentCard || busy) return;
    setBusy(true);
    try {
      await libraryIntelApi.reviewCard(currentCard.id, g);
      setReviewed((n) => n + 1);
      setFlipped(false);
      setCardIdx((i) => i + 1);
      const m = await libraryIntelApi.mastery(docId);
      setMastery(m);
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const startQuiz = async () => {
    const targetDoc = docId || planForm.docId || docs[0]?.id;
    if (!targetDoc) {
      setNotice('书架里还没有书，先导入一本书再测验。');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const q = await libraryIntelApi.createQuiz(targetDoc, { count: 8 });
      setQuiz(q);
      setAnswers({});
      setSubmitted(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submitQuiz = async () => {
    if (!quiz || busy) return;
    setBusy(true);
    try {
      const result = await libraryIntelApi.submitQuiz(quiz.id, answers);
      setQuiz(result);
      setSubmitted(true);
      const m = await libraryIntelApi.mastery(docId);
      setMastery(m);
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const createPlan = async () => {
    if (!planForm.docId) {
      setNotice('先选一本书。');
      return;
    }
    setBusy(true);
    try {
      await libraryIntelApi.createPlan({
        docId: planForm.docId,
        dailyMinutes: Math.max(5, Math.min(300, planForm.dailyMinutes || 20)),
        targetDate: planForm.targetDate || undefined,
      });
      setNotice('阅读计划已创建。');
      await load();
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const togglePlan = async (plan: ReadingPlan) => {
    try {
      await libraryIntelApi.updatePlan(plan.id, { status: plan.status === 'active' ? 'paused' : 'active' });
      await load();
    } catch (err) {
      setNotice(errorMessage(err));
    }
  };

  const quizProgress = useMemo(() => {
    if (!quiz) return 0;
    const answered = quiz.questions.filter((q) => answers[q.id] !== undefined && answers[q.id] !== '').length;
    return quiz.questions.length ? Math.round((answered / quiz.questions.length) * 100) : 0;
  }, [quiz, answers]);

  const surface = theme === 'dark' ? 'bg-[#14110C] text-[#F5F3EE]' : 'bg-[var(--i2-bg)] text-[var(--i2-text)]';
  const card = 'i2-card';
  const muted = 'text-[var(--i2-text-tertiary)]';

  return (
    <div className={`min-h-full ${surface}`}>
      <div className="mx-auto w-full max-w-4xl px-4 pb-16 pt-6 sm:px-6">
        <header className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight">学习</h1>
            <p className={`mt-0.5 text-[13px] ${muted}`}>卡片复习、测验与阅读计划，把读过的变成记住的。</p>
          </div>
          {onClose && (
            <button type="button" onClick={onClose} aria-label="关闭" className="rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] p-1.5 dark:border-[var(--i2-border)]">
              <X className="h-4 w-4" />
            </button>
          )}
        </header>

        {error && <p className="mb-4 rounded-2xl border border-[var(--i2-warning)]/30 bg-[rgba(176,122,46,0.08)] px-4 py-3 text-[13px] text-[var(--i2-warning)] dark:border-[var(--i2-warning)]/30 dark:bg-[rgba(176,122,46,0.08)]0/10 dark:text-[var(--i2-warning)]">{error}</p>}
        {notice && (
          <p className="mb-4 flex items-center justify-between rounded-2xl border border-[var(--i2-brand)]/25 bg-[var(--i2-brand-soft)] px-4 py-3 text-[13px] text-[var(--i2-brand)] dark:border-[var(--i2-brand)]/20 dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5]">
            {notice}
            <button type="button" aria-label="关闭提示" onClick={() => setNotice(null)}>
              <X className="h-4 w-4" />
            </button>
          </p>
        )}

        {/* 掌握度 + 提醒状态 */}
        <section className="mb-4 grid gap-3 sm:grid-cols-4" aria-label="掌握度">
          <div className={`${card} p-3.5`}>
            <p className="flex items-center gap-1 text-[12px] font-medium"><AlarmClock className="h-3.5 w-3.5 text-[var(--i2-warning)]" /> 待复习</p>
            <p className="mt-1 text-[20px] font-semibold">{dueCount} <span className={`text-[12px] font-normal ${muted}`}>张卡片</span></p>
            <p className={`text-[11px] ${muted}`}>{dueCount > 0 ? '今天有卡片到期，复习完会清零' : '今天没有到期卡片'}</p>
          </div>
          <div className={`${card} p-3.5`}>
            <p className="flex items-center gap-1 text-[12px] font-medium"><Target className="h-3.5 w-3.5 text-[var(--i2-brand)]" /> 已掌握</p>
            <p className="mt-1 text-[20px] font-semibold">{mastery?.masteredCards ?? 0}<span className={`text-[12px] font-normal ${muted}`}> / {mastery?.totalCards ?? 0}</span></p>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--i2-fill)]">
              <div className="h-full rounded-full bg-[var(--i2-success)]" style={{ width: `${mastery && mastery.totalCards > 0 ? Math.round((mastery.masteredCards / mastery.totalCards) * 100) : 0}%` }} />
            </div>
          </div>
          <div className={`${card} p-3.5`}>
            <p className="flex items-center gap-1 text-[12px] font-medium"><ClipboardList className="h-3.5 w-3.5 text-[var(--i2-brand)]" /> 测验</p>
            <p className="mt-1 text-[20px] font-semibold">{mastery && mastery.quizCount > 0 ? Math.round(mastery.averageScore) : '—'}<span className={`text-[12px] font-normal ${muted}`}> 平均分</span></p>
            <p className={`text-[11px] ${muted}`}>共 {mastery?.quizCount ?? 0} 次</p>
          </div>
          <div className={`${card} p-3.5`}>
            <p className="flex items-center gap-1 text-[12px] font-medium"><GraduationCap className="h-3.5 w-3.5 text-[var(--i2-brand)]" /> 坚持</p>
            <p className="mt-1 text-[20px] font-semibold">{mastery?.streakDays ?? 0}<span className={`text-[12px] font-normal ${muted}`}> 天</span></p>
            <p className={`text-[11px] ${muted}`}>连续阅读天数</p>
          </div>
        </section>

        <div className="mb-4 flex gap-1.5" role="tablist" aria-label="学习功能">
          {(
            [
              { id: 'cards', label: '卡片复习', icon: Layers },
              { id: 'quiz', label: '测验', icon: ClipboardList },
              { id: 'plan', label: '阅读计划', icon: CalendarClock },
            ] as const
          ).map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={`flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-medium ${tab === t.id ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]' : 'bg-[var(--i2-fill)] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-tertiary)]'}`}>
              <t.icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          ))}
        </div>

        {loading ? (
          <p className="flex items-center justify-center py-16 text-[var(--i2-text-tertiary)]">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" /> 加载学习数据…
          </p>
        ) : tab === 'cards' ? (
          <section aria-label="卡片复习">
            {!currentCard ? (
              <div className={`${card} px-4 py-12 text-center`}>
                <CheckCircle2 className="mx-auto h-8 w-8 text-[var(--i2-success)]" />
                <p className="mt-3 text-[15px] font-medium">{reviewed > 0 ? '本轮复习完成' : '暂无到期卡片'}</p>
                <p className={`mt-1 text-[13px] ${muted}`}>{reviewed > 0 ? `本轮复习了 ${reviewed} 张，做得很好。` : '在阅读时选中文字「做卡片」，或在整本书上生成卡片后会出现在这里。'}</p>
                <button type="button" onClick={() => void load()} className="mt-4 inline-flex items-center gap-1 rounded-full bg-[var(--i2-fill)] px-4 py-2 text-[13px] font-medium">
                  <RotateCcw className="h-3.5 w-3.5" /> 刷新
                </button>
              </div>
            ) : (
              <div>
                <p className={`mb-2 text-center text-[12px] ${muted}`}>
                  第 {cardIdx + 1} / {cards.length} 张 · 已复习 {reviewed} 张
                </p>
                <button type="button" onClick={() => setFlipped((v) => !v)} className={`${card} block w-full p-6 text-left transition hover:shadow-md sm:p-8`} aria-label={flipped ? '翻回正面' : '翻到背面看答案'}>
                  {!flipped ? (
                    <>
                      <RtlBlock text={currentCard.front} className="text-[17px] font-medium" />
                      <p className={`mt-4 text-[12px] ${muted}`}>先想一想，点卡片看答案</p>
                    </>
                  ) : (
                    <>
                      <p className={`text-[11px] font-medium uppercase tracking-wide ${muted}`}>答案</p>
                      <RtlBlock text={currentCard.back} className="mt-1.5 text-[15px]" />
                    </>
                  )}
                </button>
                {flipped && (
                  <div className="mt-3 grid grid-cols-4 gap-2">
                    {GRADES.map((g) => (
                      <button key={g.id} type="button" disabled={busy} onClick={() => void grade(g.id)} className={`rounded-2xl px-2 py-3 text-center disabled:opacity-40 ${g.cls}`}>
                        <span className="block text-[14px] font-semibold">{g.label}</span>
                        <span className="mt-0.5 block text-[11px] opacity-80">{g.hint}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        ) : tab === 'quiz' ? (
          <section aria-label="测验">
            {!quiz ? (
              <div className={`${card} px-4 py-10 text-center`}>
                <ClipboardList className="mx-auto h-8 w-8 text-[var(--i2-text-tertiary)]" />
                <p className="mt-3 text-[15px] font-medium">用这本书测一测自己</p>
                <p className={`mx-auto mt-1 max-w-sm text-[13px] ${muted}`}>题目由服务端基于书中原文生成，交卷后给出分数与逐题解析。</p>
                <button type="button" disabled={busy} onClick={() => void startQuiz()} className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[var(--i2-brand)] px-5 py-2.5 text-[14px] font-medium text-[var(--i2-on-brand)] disabled:opacity-40">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} 开始测验
                </button>
              </div>
            ) : (
              <div>
                <div className="mb-3 flex items-center justify-between text-[12px]">
                  <span className={muted}>{submitted ? '已交卷' : `已答 ${quizProgress}%`}</span>
                  {submitted && typeof quiz.score === 'number' && <span className="text-[14px] font-semibold text-[var(--i2-brand)] dark:text-[#C6CCD5]">得分 {Math.round(quiz.score)} 分</span>}
                </div>
                <ol className="space-y-3">
                  {quiz.questions.map((q, qi) => {
                    const myAnswer = submitted ? quiz.answers?.[q.id] : answers[q.id];
                    const correct = submitted && q.correctAnswer !== undefined ? String(myAnswer ?? '') === String(q.correctAnswer) : null;
                    return (
                      <li key={q.id} className={`${card} p-4`}>
                        <RtlBlock text={`${qi + 1}. ${q.stem}`} className="text-[14px] font-medium" />
                        {q.options && q.options.length > 0 ? (
                          <div className="mt-2.5 space-y-1.5">
                            {q.options.map((opt) => {
                              const picked = q.type === 'multi' ? Array.isArray(myAnswer) && myAnswer.includes(opt) : myAnswer === opt;
                              return (
                                <button
                                  key={opt}
                                  type="button"
                                  disabled={submitted}
                                  onClick={() =>
                                    setAnswers((prev) => {
                                      if (q.type === 'multi') {
                                        const cur = Array.isArray(prev[q.id]) ? (prev[q.id] as string[]) : [];
                                        return { ...prev, [q.id]: cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt] };
                                      }
                                      return { ...prev, [q.id]: opt };
                                    })
                                  }
                                  className={`block w-full rounded-xl border px-3 py-2 text-left text-[13px] transition ${picked ? 'border-[var(--i2-brand)]/50 bg-[var(--i2-brand-soft)] text-[var(--i2-brand)] dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5]' : 'border-[var(--i2-border)] dark:border-[var(--i2-border)]'}`}
                                >
                                  <RtlBlock text={opt} className="text-[13px]" />
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <input
                            value={typeof myAnswer === 'string' ? myAnswer : ''}
                            disabled={submitted}
                            onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                            placeholder="输入你的答案…"
                            className="mt-2.5 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-3 py-2 text-[14px] outline-none focus:border-[var(--i2-brand)]/50 disabled:opacity-70 dark:border-[var(--i2-border)]"
                          />
                        )}
                        {submitted && (
                          <div className="mt-3 border-t border-[var(--i2-separator)] pt-2.5 dark:border-[var(--i2-border)]">
                            <p className={`flex items-center gap-1 text-[13px] font-medium ${correct ? 'text-[var(--i2-success)]' : 'text-[var(--i2-danger)]'}`}>
                              {correct ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                              {correct ? '答对了' : `正确答案：${Array.isArray(q.correctAnswer) ? q.correctAnswer.join('、') : q.correctAnswer ?? ''}`}
                            </p>
                            {q.explanation && <RtlBlock text={q.explanation} className="mt-1 text-[13px] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-tertiary)]" />}
                            {q.citation && <p className="mt-1.5 text-[11px] text-[var(--i2-brand)] dark:text-[#C6CCD5]">{formatCitationLine(q.citation)}</p>}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
                {!submitted ? (
                  <button type="button" disabled={busy} onClick={() => void submitQuiz()} className="mt-4 w-full rounded-full bg-[var(--i2-brand)] py-3 text-[15px] font-medium text-[var(--i2-on-brand)] disabled:opacity-40">
                    {busy ? '正在判分…' : '交卷'}
                  </button>
                ) : (
                  <button type="button" onClick={() => setQuiz(null)} className="mt-4 w-full rounded-full bg-[var(--i2-fill)] py-3 text-[14px] font-medium">
                    再来一次
                  </button>
                )}
              </div>
            )}
          </section>
        ) : (
          <section aria-label="阅读计划">
            <div className={`${card} mb-4 p-4`}>
              <h2 className="text-[14px] font-semibold">新建计划</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <label className="text-[12px]">
                  <span className={muted}>选择书籍</span>
                  <select value={planForm.docId} onChange={(e) => setPlanForm({ ...planForm, docId: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-2 py-2 text-[13px] dark:border-[var(--i2-border)] dark:bg-[var(--i2-bg-tertiary)]">
                    <option value="">请选择</option>
                    {docs.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-[12px]">
                  <span className={muted}>每天分钟数</span>
                  <input type="number" min={5} max={300} value={planForm.dailyMinutes} onChange={(e) => setPlanForm({ ...planForm, dailyMinutes: Number(e.target.value) })} className="mt-1 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-3 py-2 text-[13px] dark:border-[var(--i2-border)] dark:bg-[var(--i2-bg-tertiary)]" />
                </label>
                <label className="text-[12px]">
                  <span className={muted}>目标日期（可选）</span>
                  <input type="date" value={planForm.targetDate} onChange={(e) => setPlanForm({ ...planForm, targetDate: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-3 py-2 text-[13px] dark:border-[var(--i2-border)] dark:bg-[var(--i2-bg-tertiary)]" />
                </label>
              </div>
              <button type="button" disabled={busy} onClick={() => void createPlan()} className="mt-3 rounded-full bg-[var(--i2-brand)] px-5 py-2 text-[13px] font-medium text-[var(--i2-on-brand)] disabled:opacity-40">
                创建计划
              </button>
            </div>

            {plans.length === 0 ? (
              <p className={`${card} px-4 py-8 text-center text-[13px] ${muted}`}>暂无阅读计划。</p>
            ) : (
              <ul className="space-y-2.5">
                {plans.map((plan) => (
                  <li key={plan.id} className={`${card} flex items-center gap-3 p-3.5`}>
                    <BookOpen className="h-5 w-5 shrink-0 text-[var(--i2-brand)]" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-medium">{plan.docTitle || '一本书'}</p>
                      <p className={`text-[12px] ${muted}`}>
                        每天 {plan.dailyMinutes} 分钟 · 已读 {Math.round(plan.currentPercent)}%
                        {plan.targetDate && ` · 目标 ${formatDateTime(plan.targetDate)}`}
                        {plan.status === 'paused' && ' · 已暂停'}
                        {plan.status === 'done' && ' · 已完成'}
                      </p>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--i2-fill)]">
                        <div className="h-full rounded-full bg-[var(--i2-brand)]" style={{ width: `${Math.max(0, Math.min(100, plan.currentPercent))}%` }} />
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      {onOpenDoc && (
                        <button type="button" onClick={() => onOpenDoc(plan.docId)} className="rounded-full bg-[var(--i2-brand-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--i2-brand)] dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5]">
                          去读
                        </button>
                      )}
                      {plan.status !== 'done' && (
                        <button type="button" onClick={() => void togglePlan(plan)} className="rounded-full bg-[var(--i2-fill)] px-3 py-1.5 text-[12px] font-medium">
                          {plan.status === 'active' ? '暂停' : '恢复'}
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  );
};

export default StudyPanel;
