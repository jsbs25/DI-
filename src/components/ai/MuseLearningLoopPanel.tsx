import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  GraduationCap,
  Loader2,
  MessageSquare,
  RefreshCw,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import {
  generateLearningReviewPapers,
  getLearningLoopSummary,
  submitLearningReviewPaper,
  updateLearningQuizSchedule,
} from './agentWorkspaceApi.ts';
import type { MuseMode } from '../../utils/museThreads.ts';

interface ReviewQuestion {
  id: string;
  type: 'choice' | 'fill' | 'short';
  prompt: string;
  context?: string;
  options?: string[];
  answer: string;
  explanation: string;
  sourceLabel?: string;
  vocabWord?: string;
  points: number;
}

interface ReviewFeedback {
  questionId: string;
  userAnswer: string;
  correct: boolean;
  earnedPoints: number;
  maxPoints: number;
  correctAnswer: string;
  explanation: string;
  feedback: string;
}

interface ReviewPaper {
  id: string;
  batchId: string;
  paperIndex: number;
  paperType: 'vocab' | 'reading' | 'mixed';
  title: string;
  subtitle: string;
  sourceSummary: string;
  questions: ReviewQuestion[];
  answers: Record<string, string>;
  feedback: ReviewFeedback[];
  score: number | null;
  maxScore: number;
  status: 'unread' | 'in_progress' | 'completed';
  triggerKind: 'scheduled' | 'manual';
  createdAt: number;
  completedAt: number | null;
}

interface QuizSchedule {
  enabled: boolean;
  cadence: 'daily' | 'every_2_days' | 'every_3_days' | 'weekly';
  hourOfDay: number;
  papersPerBatch: number;
  nextRunAt: number | null;
  lastRunAt: number | null;
}

interface LearningSnapshot {
  recentBooks: Array<{
    bookTitle: string;
    author: string;
    chapterTitle: string;
    percent: number | null;
    lastExcerpt: string;
    updatedAt: number;
  }>;
  librarySentWords: Array<{
    word: string;
    targetLang: string;
    bookTitle: string;
    excerpt: string;
  }>;
  vocabStats: { total: number; dueNow: number; weakCount: number };
  unreadPaperCount: number;
  totalPaperCount: number;
}

interface MuseLearningLoopPanelProps {
  isZh: boolean;
  onStartChat: (prompt: string, mode?: MuseMode) => void;
  onNavigateTab?: (tab: string) => void;
  onPapersChanged?: () => void;
}

const PAPER_TYPE_LABELS: Record<ReviewPaper['paperType'], { zh: string; en: string }> = {
  vocab: { zh: '词汇精测卷', en: 'Vocab Drill' },
  reading: { zh: '书库阅读卷', en: 'Reading Check' },
  mixed: { zh: '综合实战卷', en: 'Mixed Mastery' },
};

function formatDateTime(ts: number | null, isZh: boolean): string {
  if (!ts) return isZh ? '未排期' : 'Unscheduled';
  try {
    return new Date(ts).toLocaleString([], {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const MuseLearningLoopPanel: React.FC<MuseLearningLoopPanelProps> = ({
  isZh,
  onStartChat,
  onNavigateTab,
  onPapersChanged,
}) => {
  const [loading, setLoading] = useState(true);
  const [authNeeded, setAuthNeeded] = useState(false);
  const [snapshot, setSnapshot] = useState<LearningSnapshot | null>(null);
  const [schedule, setSchedule] = useState<QuizSchedule | null>(null);
  const [papers, setPapers] = useState<ReviewPaper[]>([]);
  const [generating, setGenerating] = useState(false);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Active exam sheet state
  const [activePaper, setActivePaper] = useState<ReviewPaper | null>(null);
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [syncedVocabCount, setSyncedVocabCount] = useState<number | null>(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getLearningLoopSummary();
      if (res.status === 401) {
        setAuthNeeded(true);
        return;
      }
      setAuthNeeded(false);
      if (res.ok && res.data) {
        setSnapshot(res.data.snapshot ?? null);
        setSchedule(res.data.schedule ?? null);
        setPapers(Array.isArray(res.data.papers) ? res.data.papers : []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const handleGenerateNow = async () => {
    if (generating) return;
    setGenerating(true);
    setStatusNotice(null);
    try {
      const count = schedule?.papersPerBatch || 3;
      const res = await generateLearningReviewPapers(count, isZh ? 'zh' : 'en');
      if (res.ok && Array.isArray(res.data?.papers)) {
        const created: ReviewPaper[] = res.data.papers;
        setPapers((prev) => [...created, ...prev]);
        setStatusNotice(
          isZh
            ? `已结合图书馆阅读与语言中心生词，生成 ${created.length} 套新复习卷。`
            : `Generated ${created.length} tailored review papers.`,
        );
        onPapersChanged?.();
        void loadSummary();
      } else {
        setStatusNotice(res.error || (isZh ? '生成复习卷失败，请稍后重试。' : 'Failed to generate review papers.'));
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleUpdateSchedule = async (patch: Partial<QuizSchedule>) => {
    setSavingSchedule(true);
    setStatusNotice(null);
    try {
      const res = await updateLearningQuizSchedule(patch);
      if (res.ok && res.data?.schedule) {
        setSchedule(res.data.schedule);
        setStatusNotice(isZh ? '定时出卷计划已更新。' : 'Review schedule updated.');
      }
    } finally {
      setSavingSchedule(false);
    }
  };

  const openPaper = (p: ReviewPaper) => {
    setActivePaper(p);
    setDraftAnswers({ ...(p.answers || {}) });
    setSyncedVocabCount(null);
  };

  const handleSubmitPaper = async () => {
    if (!activePaper || submitting) return;
    setSubmitting(true);
    try {
      const res = await submitLearningReviewPaper(activePaper.id, draftAnswers);
      if (res.ok && res.data?.paper) {
        const graded: ReviewPaper = res.data.paper;
        setActivePaper(graded);
        setSyncedVocabCount(typeof res.data.syncedVocabCount === 'number' ? res.data.syncedVocabCount : 0);
        setPapers((prev) => prev.map((p) => (p.id === graded.id ? graded : p)));
        onPapersChanged?.();
      } else {
        setStatusNotice(res.error || (isZh ? '提交批改失败' : 'Submission failed'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDiscussWrongInChat = (paper: ReviewPaper) => {
    const wrong = (paper.feedback || []).filter((f) => !f.correct);
    const items = wrong
      .map((f) => {
        const q = paper.questions.find((qq) => qq.id === f.questionId);
        return q
          ? `- 题目：${q.prompt}\n  我的作答：${f.userAnswer || '未作答'}\n  标准答案：${f.correctAnswer}`
          : '';
      })
      .filter(Boolean)
      .join('\n');
    const prompt = isZh
      ? `我刚做完复习卷《${paper.title}》（得分 ${paper.score ?? 0}/${paper.maxScore}）。请帮我针对下面这几道错题/薄弱点做一次透彻精讲，并给我举一反三的记忆方法：\n${items || '请结合本卷帮我总结核心知识点。'}`
      : `I just completed "${paper.title}" (${paper.score ?? 0}/${paper.maxScore}). Please tutor me on these weak items:\n${items || 'Summarize the key takeaways.'}`;
    onStartChat(prompt, 'deep');
  };

  if (authNeeded) {
    return (
      <section className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-5">
        <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--i2-text)]">
          <ClipboardCheck className="h-4 w-4 text-[var(--i2-brand)]" />
          <span>{isZh ? '学习闭环 · 图书馆 × 语言中心 × AI 定时复习卷' : 'Learning Loop · Library × Language × Review Papers'}</span>
        </div>
        <p className="mt-1.5 text-[12.5px] text-[var(--i2-text-secondary)]">
          {isZh
            ? '登录后即可自动打通图书馆阅读同步、生词一键进语言中心 FSRS 复习，以及 AI 中心定时发送多套复习卷。'
            : 'Sign in to connect Library reading sync, Language Center FSRS review, and scheduled AI review papers.'}
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-4 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--i2-border)] pb-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--i2-brand)]">
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isZh ? '三方学习闭环 · 图书馆 ↔ 语言中心 ↔ AI 中心' : 'Unified Learning Loop · Library ↔ Language ↔ AI'}</span>
          </div>
          <h2 className="mt-1 text-[16px] font-semibold tracking-tight text-[var(--i2-text)]">
            {isZh ? '定时复习卷与学习感知中心' : 'Scheduled Review Papers & Study Sync'}
          </h2>
          <p className="mt-0.5 text-[12.5px] text-[var(--i2-text-secondary)]">
            {isZh
              ? 'AI 中心自动感知你在图书馆看过的书、笔记和送入语言中心的生词，并按计划定时为你出多套复习卷、批改并回流记忆曲线。'
              : 'AI Center stays synced with your Library reading and Language Center words, periodically delivering interactive review papers.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadSummary()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 text-[12px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{isZh ? '同步状态' : 'Sync'}</span>
          </button>
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerateNow()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--i2-gray-900)] px-3.5 text-[12px] font-medium text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ClipboardCheck className="h-3.5 w-3.5" />}
            <span>
              {generating
                ? isZh ? '正在出卷…' : 'Generating…'
                : isZh
                  ? `立即生成 ${schedule?.papersPerBatch || 3} 套复习卷`
                  : `Generate ${schedule?.papersPerBatch || 3} Papers`}
            </span>
          </button>
        </div>
      </div>

      {/* 3-Module Connected Snapshot */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] p-3.5">
          <div className="flex items-center justify-between text-[11.5px] text-[var(--i2-text-tertiary)]">
            <span className="inline-flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
              <span>{isZh ? '图书馆感知书目' : 'Library Synced'}</span>
            </span>
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('library')}
                className="text-[11px] text-[var(--i2-brand)] hover:underline cursor-pointer"
              >
                {isZh ? '去图书馆' : 'Open'}
              </button>
            )}
          </div>
          <div className="mt-1.5 font-mono text-[20px] font-semibold tabular-nums text-[var(--i2-text)]">
            {snapshot?.recentBooks.length ?? 0}
            <span className="ml-1 font-sans text-[11.5px] font-normal text-[var(--i2-text-tertiary)]">
              {isZh ? '本近期阅读' : 'recent books'}
            </span>
          </div>
          {snapshot?.recentBooks[0] && (
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px] text-[var(--i2-text-secondary)]">
              <span className="truncate">《{snapshot.recentBooks[0].bookTitle}》</span>
              <button
                type="button"
                onClick={() =>
                  onStartChat(
                    isZh
                      ? `结合我刚才在图书馆读到的《${snapshot.recentBooks[0].bookTitle}》${snapshot.recentBooks[0].chapterTitle ? `（${snapshot.recentBooks[0].chapterTitle}）` : ''}，帮我梳理重点并出 2 道随堂提问。`
                      : `Based on my recent reading of "${snapshot.recentBooks[0].bookTitle}", summarize key points and quiz me.`,
                    'deep',
                  )
                }
                className="shrink-0 text-[11px] font-medium text-[var(--i2-brand)] hover:underline cursor-pointer"
              >
                {isZh ? '问 AI' : 'Ask AI'}
              </button>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] p-3.5">
          <div className="flex items-center justify-between text-[11.5px] text-[var(--i2-text-tertiary)]">
            <span className="inline-flex items-center gap-1.5">
              <GraduationCap className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
              <span>{isZh ? '语言中心生词复习' : 'Language Center'}</span>
            </span>
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('arabic-learning')}
                className="text-[11px] text-[var(--i2-brand)] hover:underline cursor-pointer"
              >
                {isZh ? '去复习' : 'Review'}
              </button>
            )}
          </div>
          <div className="mt-1.5 font-mono text-[20px] font-semibold tabular-nums text-[var(--i2-text)]">
            {snapshot?.vocabStats.dueNow ?? 0}
            <span className="ml-1 font-sans text-[11.5px] font-normal text-[var(--i2-text-tertiary)]">
              {isZh ? `待复习 / 共 ${snapshot?.vocabStats.total ?? 0} 词` : `due / ${snapshot?.vocabStats.total ?? 0} total`}
            </span>
          </div>
          <div className="mt-1.5 truncate text-[11.5px] text-[var(--i2-text-secondary)]">
            {snapshot?.librarySentWords.length
              ? isZh
                ? `其中 ${snapshot.librarySentWords.length} 个词来自图书馆阅读`
                : `${snapshot.librarySentWords.length} captured from Library`
              : isZh
                ? '阅读时点陌生词即可一键送入复习'
                : 'Tap any word while reading to send here'}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] p-3.5">
          <div className="flex items-center justify-between text-[11.5px] text-[var(--i2-text-tertiary)]">
            <span className="inline-flex items-center gap-1.5">
              <CalendarClock className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
              <span>{isZh ? '定时复习卷' : 'Scheduled Papers'}</span>
            </span>
            <span className="font-mono text-[10.5px]">
              {schedule?.enabled ? (isZh ? '自动运行中' : 'Active') : isZh ? '已暂停' : 'Paused'}
            </span>
          </div>
          <div className="mt-1.5 font-mono text-[20px] font-semibold tabular-nums text-[var(--i2-text)]">
            {snapshot?.unreadPaperCount ?? 0}
            <span className="ml-1 font-sans text-[11.5px] font-normal text-[var(--i2-text-tertiary)]">
              {isZh ? `套待作答 / 共 ${snapshot?.totalPaperCount ?? 0} 套` : `to do / ${snapshot?.totalPaperCount ?? 0} total`}
            </span>
          </div>
          <div className="mt-1.5 truncate text-[11.5px] text-[var(--i2-text-secondary)]">
            {schedule?.enabled && schedule.nextRunAt
              ? `${isZh ? '下次自动送达：' : 'Next auto push: '}${formatDateTime(schedule.nextRunAt, isZh)}`
              : isZh ? '开启下方定时计划即可自动发卷' : 'Enable schedule below for auto delivery'}
          </div>
        </div>
      </div>

      {/* Recurring Schedule Controls */}
      {schedule && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)]/80 px-3.5 py-2.5 text-[12px]">
          <label className="inline-flex items-center gap-2 font-medium text-[var(--i2-text)] cursor-pointer">
            <input
              type="checkbox"
              checked={schedule.enabled}
              disabled={savingSchedule}
              onChange={(e) => void handleUpdateSchedule({ enabled: e.target.checked })}
              className="h-4 w-4 rounded accent-[var(--i2-brand)] cursor-pointer"
            />
            <span>{isZh ? '定时自动出卷并推送给我' : 'Auto-send scheduled review papers'}</span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={schedule.cadence}
              disabled={savingSchedule}
              onChange={(e) => void handleUpdateSchedule({ cadence: e.target.value as QuizSchedule['cadence'] })}
              className="h-8 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2 text-[12px] text-[var(--i2-text)] outline-none"
            >
              <option value="daily">{isZh ? '每天一次' : 'Daily'}</option>
              <option value="every_2_days">{isZh ? '每 2 天一次' : 'Every 2 days'}</option>
              <option value="every_3_days">{isZh ? '每 3 天一次' : 'Every 3 days'}</option>
              <option value="weekly">{isZh ? '每周一次' : 'Weekly'}</option>
            </select>
            <select
              value={schedule.hourOfDay}
              disabled={savingSchedule}
              onChange={(e) => void handleUpdateSchedule({ hourOfDay: Number(e.target.value) })}
              className="h-8 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2 text-[12px] text-[var(--i2-text)] outline-none"
            >
              {[8, 12, 18, 20, 21, 22].map((h) => (
                <option key={h} value={h}>
                  {`${String(h).padStart(2, '0')}:00`}
                </option>
              ))}
            </select>
            <select
              value={schedule.papersPerBatch}
              disabled={savingSchedule}
              onChange={(e) => void handleUpdateSchedule({ papersPerBatch: Number(e.target.value) })}
              className="h-8 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2 text-[12px] text-[var(--i2-text)] outline-none"
            >
              <option value={1}>{isZh ? '每次 1 套卷' : '1 paper/batch'}</option>
              <option value={2}>{isZh ? '每次 2 套卷' : '2 papers/batch'}</option>
              <option value={3}>{isZh ? '每次 3 套卷' : '3 papers/batch'}</option>
            </select>
          </div>
        </div>
      )}

      {statusNotice && (
        <div className="rounded-xl bg-[var(--i2-brand-soft)] px-3.5 py-2 text-[12px] text-[var(--i2-brand)]">
          {statusNotice}
        </div>
      )}

      {/* Interactive Exam Sheet View */}
      {activePaper ? (
        <div className="space-y-4 rounded-2xl border border-[var(--i2-border-strong)] bg-[var(--i2-bg)] p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--i2-border)] pb-3">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="rounded-md bg-[var(--i2-brand-soft)] px-2 py-0.5 font-medium text-[var(--i2-brand)]">
                  {isZh ? PAPER_TYPE_LABELS[activePaper.paperType].zh : PAPER_TYPE_LABELS[activePaper.paperType].en}
                </span>
                <span className="text-[var(--i2-text-tertiary)]">
                  {activePaper.sourceSummary}
                </span>
              </div>
              <h3 className="mt-1.5 text-[16px] font-semibold text-[var(--i2-text)]">{activePaper.title}</h3>
              {activePaper.subtitle && (
                <p className="mt-0.5 text-[12.5px] text-[var(--i2-text-secondary)]">{activePaper.subtitle}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setActivePaper(null)}
              aria-label={isZh ? '关闭试卷' : 'Close paper'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--i2-border)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {activePaper.status === 'completed' && activePaper.score != null && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--i2-success)]/40 bg-[var(--i2-success)]/5 px-4 py-3">
              <div>
                <div className="text-[13.5px] font-semibold text-[var(--i2-text)]">
                  {isZh
                    ? `批改完成：${activePaper.score} / ${activePaper.maxScore} 分`
                    : `Graded: ${activePaper.score} / ${activePaper.maxScore}`}
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--i2-text-secondary)]">
                  {syncedVocabCount && syncedVocabCount > 0
                    ? isZh
                      ? `已自动同步 ${syncedVocabCount} 个生词的掌握情况回语言中心 FSRS 复习队列，并更新 AI 中心学习记忆。`
                      : `Synced ${syncedVocabCount} vocabulary cards back to Language Center FSRS and updated AI memory.`
                    : isZh
                      ? '本卷结果与薄弱点已同步给 AI 中心长期记忆。'
                      : 'Results and weak areas have been synced to AI Center memory.'}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDiscussWrongInChat(activePaper)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--i2-gray-900)] px-3 text-[12px] font-medium text-white hover:opacity-90 cursor-pointer"
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>{isZh ? '把错题带去 AI 精讲' : 'Tutor Mistakes in Chat'}</span>
                </button>
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('arabic-learning')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 text-[12px] font-medium text-[var(--i2-text)] hover:border-[var(--i2-border-strong)] cursor-pointer"
                  >
                    <GraduationCap className="h-3.5 w-3.5" />
                    <span>{isZh ? '去语言中心巩固' : 'Open Language Center'}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="space-y-4">
            {activePaper.questions.map((q, idx) => {
              const fb = (activePaper.feedback || []).find((f) => f.questionId === q.id);
              const val = draftAnswers[q.id] ?? '';
              const isCompleted = activePaper.status === 'completed';

              return (
                <div
                  key={q.id}
                  className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-[13.5px] font-medium leading-relaxed text-[var(--i2-text)]">
                      <span className="mr-1.5 font-mono text-[12px] text-[var(--i2-brand)]">
                        {idx + 1}.
                      </span>
                      <span className="whitespace-pre-wrap">{q.prompt}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-[var(--i2-text-tertiary)]">
                      {q.points}分
                    </span>
                  </div>

                  {q.sourceLabel && (
                    <div className="text-[11px] text-[var(--i2-text-tertiary)]">{q.sourceLabel}</div>
                  )}

                  {q.context && (
                    <div className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-2 text-[12px] leading-relaxed text-[var(--i2-text-secondary)]">
                      {q.context}
                    </div>
                  )}

                  {q.type === 'choice' && Array.isArray(q.options) && q.options.length > 0 ? (
                    <div className="space-y-1.5 pt-1">
                      {q.options.map((opt, oi) => {
                        const selected = val === opt;
                        return (
                          <button
                            key={oi}
                            type="button"
                            disabled={isCompleted}
                            onClick={() => setDraftAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                            className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-[13px] transition-colors ${
                              selected
                                ? 'border-[var(--i2-brand)] bg-[var(--i2-brand-soft)] text-[var(--i2-text)] font-medium'
                                : 'border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text-secondary)] hover:border-[var(--i2-border-strong)]'
                            } ${isCompleted ? 'cursor-default' : 'cursor-pointer'}`}
                          >
                            <span className="font-mono text-[11px] opacity-65">
                              {String.fromCharCode(65 + oi)}.
                            </span>
                            <span className="flex-1">{opt}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : q.type === 'fill' ? (
                    <input
                      type="text"
                      disabled={isCompleted}
                      value={val}
                      onChange={(e) => setDraftAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                      placeholder={isZh ? '输入你的答案…' : 'Type your answer…'}
                      className="h-10 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 text-[13px] text-[var(--i2-text)] outline-none focus:border-[var(--i2-brand)] disabled:opacity-75"
                    />
                  ) : (
                    <textarea
                      rows={3}
                      disabled={isCompleted}
                      value={val}
                      onChange={(e) => setDraftAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                      placeholder={isZh ? '写下你的理解、翻译或例句…' : 'Write your response…'}
                      className="w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] p-3 text-[13px] text-[var(--i2-text)] outline-none focus:border-[var(--i2-brand)] disabled:opacity-75"
                    />
                  )}

                  {fb && (
                    <div
                      className={`rounded-xl border px-3.5 py-2.5 text-[12px] leading-relaxed ${
                        fb.correct
                          ? 'border-[var(--i2-success)]/40 bg-[var(--i2-success)]/5 text-[var(--i2-text)]'
                          : 'border-rose-500/35 bg-rose-500/5 text-[var(--i2-text)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-medium">
                        <span className="inline-flex items-center gap-1.5">
                          {fb.correct ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--i2-success)]" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5 text-rose-600" />
                          )}
                          <span>{fb.feedback}</span>
                        </span>
                        <span className="font-mono text-[11px] tabular-nums">
                          +{fb.earnedPoints}/{fb.maxPoints}
                        </span>
                      </div>
                      {!fb.correct && (
                        <div className="mt-1 text-[var(--i2-text-secondary)]">
                          {isZh ? '参考答案：' : 'Answer: '}
                          <span className="font-medium text-[var(--i2-text)]">{fb.correctAnswer}</span>
                        </div>
                      )}
                      {fb.explanation && (
                        <div className="mt-1 text-[var(--i2-text-secondary)]">
                          {isZh ? '解析：' : 'Explanation: '}
                          {fb.explanation}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {activePaper.status !== 'completed' && (
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setActivePaper(null)}
                className="h-9 rounded-xl border border-[var(--i2-border)] px-3.5 text-[12.5px] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
              >
                {isZh ? '先收起' : 'Close'}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmitPaper()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--i2-brand)] px-4 text-[12.5px] font-medium text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                <span>{submitting ? (isZh ? 'AI 批改中…' : 'Grading…') : isZh ? '交卷自动批改并同步复习曲线' : 'Submit & Sync FSRS'}</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        /* Papers Grid */
        <div>
          {papers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--i2-border)] px-4 py-6 text-center">
              <p className="text-[13px] font-medium text-[var(--i2-text)]">
                {isZh ? '还没有生成复习卷' : 'No review papers yet'}
              </p>
              <p className="mt-1 text-[12px] text-[var(--i2-text-secondary)]">
                {isZh
                  ? '点击右上角「立即生成 3 套复习卷」体验，或者保持定时计划开启，系统会自动把复习卷送到这里。'
                  : 'Click Generate above to create your first tailored review papers, or let the schedule deliver them automatically.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {papers.slice(0, 9).map((p) => {
                const isDone = p.status === 'completed';
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => openPaper(p)}
                    className="group flex flex-col justify-between rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] p-3.5 text-left transition-all hover:border-[var(--i2-border-strong)] hover:shadow-[var(--i2-shadow-xs)] cursor-pointer"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-[10.5px]">
                        <span className="rounded bg-[var(--i2-brand-soft)] px-1.5 py-0.5 font-medium text-[var(--i2-brand)]">
                          {isZh ? PAPER_TYPE_LABELS[p.paperType].zh : PAPER_TYPE_LABELS[p.paperType].en}
                        </span>
                        <span className="font-mono text-[var(--i2-text-tertiary)]">
                          {p.triggerKind === 'scheduled' ? (isZh ? '定时送达' : 'Scheduled') : isZh ? '即时生成' : 'Manual'}
                        </span>
                      </div>
                      <div className="mt-2 line-clamp-2 text-[13.5px] font-semibold text-[var(--i2-text)]">
                        {p.title}
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[var(--i2-text-secondary)]">
                        {p.sourceSummary || p.subtitle}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-[var(--i2-border)] pt-2 text-[11.5px]">
                      {isDone ? (
                        <span className="font-mono font-semibold text-[var(--i2-success)]">
                          {p.score ?? 0}/{p.maxScore}分
                        </span>
                      ) : (
                        <span className="font-medium text-[var(--i2-brand)]">
                          {isZh ? `待作答 · ${p.questions.length} 题` : `${p.questions.length} Qs`}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-0.5 text-[var(--i2-text-secondary)] group-hover:text-[var(--i2-text)]">
                        <span>{isDone ? (isZh ? '看批改' : 'Review') : isZh ? '去做卷' : 'Start'}</span>
                        <ArrowRight className="h-3 w-3" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default MuseLearningLoopPanel;
