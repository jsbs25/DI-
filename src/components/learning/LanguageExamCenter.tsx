import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpenCheck,
  CheckCircle2,
  Clock3,
  GraduationCap,
  Headphones,
  History,
  Loader2,
  NotebookPen,
  PenLine,
  Play,
  RotateCcw,
  Square,
  Trophy,
  Volume2,
  XCircle,
} from 'lucide-react';
import { speakExpressively, stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';
import type { Language } from '../../types/index.ts';

/**
 * 语言中心 · 真实考试模式（2026-11-28 用户定版）
 * 随机组卷（听力/阅读/词汇语法/写作）、计时、交卷出成绩单与错题本。
 * 题目按大学阿拉伯语课程大纲模拟原创，不是任何大学官方真题。
 */

type ExamLevel = 'beginner' | 'intermediate' | 'advanced';
type ExamSection = 'listening' | 'reading' | 'vocab_grammar' | 'writing';

interface ExamQuestion {
  id: string;
  section: ExamSection;
  type: 'choice' | 'true_false' | 'fill' | 'correction' | 'translation' | 'essay';
  promptZh: string;
  promptAr?: string;
  passageAr?: string;
  passageTranslit?: string;
  passageZh?: string;
  audioTextAr?: string;
  options?: string[];
  translit?: string;
  meaningZh?: string;
  points: number;
}

interface ExamPaper {
  id: string;
  language: string;
  level: ExamLevel;
  timeLimitSec: number;
  totalPoints: number;
  source: string;
  questions: ExamQuestion[];
}

interface WrongItem {
  question: ExamQuestion & { answerIndex?: number; answerText?: string; explanationZh?: string };
  userAnswer: string;
  got: number;
  commentZh?: string;
  correctedAr?: string;
}

interface ExamRecord {
  id: string;
  level: ExamLevel;
  score: number;
  total: number;
  sectionScores: Record<ExamSection, { got: number; max: number }>;
  durationSec: number;
  createdAt: number;
  wrong?: WrongItem[];
  wrongCount?: number;
}

const LEVELS: Array<{ id: ExamLevel; zh: string; syllabus: string }> = [
  { id: 'beginner', zh: '初级', syllabus: '大学一年级：字母发音、代词、现在时、定冠词、阴阳性、数字与日常词汇' },
  { id: 'intermediate', zh: '中级', syllabus: '大学二年级：过去/将来时、双数、破碎复数、所有格、比较级、关系代词' },
  { id: 'advanced', zh: '高级', syllabus: '高级课程：虚拟式与切格、被动语态、分词、状态状语、长阅读与议论写作' },
];

const SECTION_ZH: Record<ExamSection, string> = {
  listening: '听力',
  reading: '阅读理解',
  vocab_grammar: '词汇与语法',
  writing: '写作',
};

const SECTION_ORDER: ExamSection[] = ['listening', 'reading', 'vocab_grammar', 'writing'];

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

const ArabicText: React.FC<{ text?: string; className?: string }> = ({ text, className }) => {
  if (!text) return null;
  return (
    <p dir="rtl" lang="ar" className={`font-arabic-ui text-right ${className || ''}`} style={{ lineHeight: 1.9 }}>
      {text}
    </p>
  );
};

export const LanguageExamCenter: React.FC<{ lang: Language; memberNumber?: string }> = ({ lang, memberNumber }) => {
  const zh = lang === 'zh';
  const [phase, setPhase] = useState<'setup' | 'generating' | 'exam' | 'submitting' | 'report'>('setup');
  const [level, setLevel] = useState<ExamLevel>('beginner');
  const [paper, setPaper] = useState<ExamPaper | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [remainSec, setRemainSec] = useState(0);
  const [startedAt, setStartedAt] = useState(0);
  const [record, setRecord] = useState<ExamRecord | null>(null);
  const [history, setHistory] = useState<ExamRecord[]>([]);
  const [wrongBook, setWrongBook] = useState<WrongItem[] | null>(null);
  const [error, setError] = useState('');
  const [playingId, setPlayingId] = useState('');
  const [explanations, setExplanations] = useState<Record<string, string>>({});
  const [explainingId, setExplainingId] = useState('');
  const submittedRef = useRef(false);

  const loadHistory = async () => {
    try {
      const res = await fetch('/api/language-exam/history');
      const data = await res.json();
      if (data?.success) setHistory(data.records || []);
    } catch {}
  };

  useEffect(() => {
    void loadHistory();
    return () => stopExpressiveSpeech();
  }, []);

  useEffect(() => {
    if (phase !== 'exam') return;
    const timer = window.setInterval(() => {
      setRemainSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          void submitExam();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const startExam = async () => {
    if (phase === 'generating') return;
    setError('');
    setPhase('generating');
    try {
      // 前端超时兜底：40 秒没回来就停转圈报错（服务端 AI 出题 20 秒内降级题库，正常不会走到这里）
      const res = await fetch('/api/language-exam/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: 'ar', level }),
        signal: AbortSignal.timeout(40_000),
      });
      const data = await res.json();
      if (!data?.success) throw new Error(data?.error || '出题失败');
      setPaper(data.paper);
      setAnswers({});
      setRemainSec(data.paper.timeLimitSec);
      setStartedAt(Date.now());
      submittedRef.current = false;
      setPhase('exam');
    } catch (e: any) {
      const isTimeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      setError(isTimeout ? '出卷超时了，请再点一次开始（会自动用题库卷，不会一直等）。' : e?.message || '出题失败，请重试。');
      setPhase('setup');
    }
  };

  const submitExam = async () => {
    if (!paper || submittedRef.current) return;
    submittedRef.current = true;
    stopExpressiveSpeech();
    setPhase('submitting');
    try {
      const res = await fetch('/api/language-exam/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paperId: paper.id,
          answers,
          durationSec: Math.round((Date.now() - startedAt) / 1000),
        }),
      });
      const data = await res.json();
      if (!data?.success) throw new Error(data?.error || '交卷失败');
      setRecord(data.record);
      setPhase('report');
      void loadHistory();
    } catch (e: any) {
      submittedRef.current = false;
      setError(e?.message || '交卷失败，请重试。');
      setPhase('exam');
    }
  };

  const playListening = (q: ExamQuestion) => {
    if (!q.audioTextAr) return;
    if (playingId === q.id) {
      stopExpressiveSpeech();
      setPlayingId('');
      return;
    }
    setPlayingId(q.id);
    void speakExpressively({
      text: q.audioTextAr,
      lang: 'ar',
      module: 'language',
      emotion: 'warm_tutor',
      voiceName: 'Charon',
      onEnd: () => setPlayingId(''),
      onError: () => setPlayingId(''),
    });
  };

  const explainWrong = async (item: WrongItem, key: string) => {
    setExplainingId(key);
    try {
      const res = await fetch('/api/language-exam/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: item.question, userAnswer: item.userAnswer }),
      });
      const data = await res.json();
      if (data?.success) setExplanations((prev) => ({ ...prev, [key]: data.explanation }));
    } catch {}
    setExplainingId('');
  };

  const speakText = (text: string) => {
    void speakExpressively({ text, lang: 'ar', module: 'language', emotion: 'warm_tutor', voiceName: 'Charon' });
  };

  const answeredCount = useMemo(() => Object.values(answers).filter((v) => String(v).trim() !== '').length, [answers]);

  const renderWrongItem = (item: WrongItem, key: string) => {
    const q = item.question;
    const correctText =
      typeof q.answerIndex === 'number' && q.options ? q.options[q.answerIndex] : q.answerText || '';
    const userText =
      (q.type === 'choice' || q.type === 'true_false') && q.options && item.userAnswer !== ''
        ? q.options[Number(item.userAnswer)] ?? item.userAnswer
        : item.userAnswer;
    return (
      <div key={key} className="rounded-lg border border-[var(--i2-separator-opaque)] bg-[var(--i2-bg-secondary)] shadow-[var(--i2-shadow-xs)] p-4">
        <div className="flex items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
          <span>{SECTION_ZH[q.section]}</span>
          <span aria-hidden="true">·</span>
          <span>{zh ? `得 ${item.got} / ${q.points} 分` : `${item.got} / ${q.points}`}</span>
        </div>
        <p className="mt-2 text-sm font-medium text-[color:var(--color-one-text)]">{q.promptZh}</p>
        {q.passageAr && <ArabicText text={q.passageAr} className="mt-2 text-[15px] text-[color:var(--color-one-text-muted)]" />}
        {q.audioTextAr && (
          <div className="mt-2 flex items-start gap-2">
            <ArabicText text={q.audioTextAr} className="flex-1 text-[15px] text-[color:var(--color-one-text-muted)]" />
            <button type="button" onClick={() => speakText(q.audioTextAr!)} className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-[var(--color-one-border)] px-2.5 text-xs text-[color:var(--color-one-text)] cursor-pointer">
              <Volume2 className="h-3.5 w-3.5" />{zh ? '听原文' : 'Listen'}
            </button>
          </div>
        )}
        {q.promptAr && <ArabicText text={q.promptAr} className="mt-2 text-[15px] text-[color:var(--color-one-text-muted)]" />}
        {q.translit && <p className="mt-1 text-xs italic text-[color:var(--color-one-text-dim)]">{q.translit}</p>}
        {q.meaningZh && <p className="mt-1 text-xs text-[color:var(--color-one-text-dim)]">{q.meaningZh}</p>}
        <div className="mt-3 space-y-1.5 text-sm">
          <p className="flex items-start gap-1.5 text-[var(--i2-danger)]">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{zh ? '你的答案：' : 'Your answer: '}{userText || (zh ? '（未作答）' : '(blank)')}</span>
          </p>
          <p className="flex items-start gap-1.5 text-[var(--i2-success)]">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{zh ? '正确答案：' : 'Correct: '}{correctText}</span>
          </p>
        </div>
        {item.correctedAr && <ArabicText text={item.correctedAr} className="mt-2 text-[15px] text-[var(--i2-success)]" />}
        {item.commentZh && <p className="mt-2 text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">{item.commentZh}</p>}
        {q.explanationZh && <p className="mt-2 text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">{q.explanationZh}</p>}
        <button
          type="button"
          disabled={explainingId === key}
          onClick={() => void explainWrong(item, key)}
          className="mt-3 inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--i2-brand)] px-3.5 text-xs font-medium text-[var(--i2-on-brand)] transition hover:bg-[var(--i2-brand-hover)] disabled:opacity-60 cursor-pointer"
        >
          {explainingId === key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GraduationCap className="h-3.5 w-3.5" />}
          {zh ? '让陪练讲解这道题' : 'Ask tutor to explain'}
        </button>
        {explanations[key] && (
          <div className="mt-3 whitespace-pre-wrap rounded-lg border border-[var(--i2-separator)] bg-[var(--i2-fill-secondary)] p-3 text-sm leading-relaxed text-[color:var(--color-one-text)]">
            {explanations[key]}
          </div>
        )}
      </div>
    );
  };

  /* ---------------- 设置页 ---------------- */
  if (phase === 'setup' || phase === 'generating') {
    return (
      <div className="space-y-6">
        <div className="i2-card p-5 sm:p-6">
          <div className="flex items-center gap-2">
            <BookOpenCheck className="h-5 w-5 text-[var(--i2-brand)]" />
            <h2 className="qh-serif text-lg font-semibold text-[color:var(--color-one-text)]">{zh ? '真实考试' : 'Real Exam'}</h2>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
            {zh
              ? '按大学阿拉伯语课程大纲模拟出题（原创模拟题，不是任何大学的官方真题）。每次随机生成一张完整卷子：听力、阅读理解、词汇与语法、写作，带计时，交卷后出成绩单和错题解析。'
              : 'Simulated papers based on university Arabic syllabi (original questions, not official papers). Random each time: listening, reading, vocabulary & grammar, writing — timed, with a graded report.'}
          </p>

          <div className="mt-5">
            <p className="qh-label">{zh ? '考试语言' : 'Language'}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <span className="inline-flex min-h-[40px] items-center rounded-xl bg-[var(--i2-brand)] px-4 text-sm font-medium text-[var(--i2-on-brand)]">{zh ? '阿拉伯语' : 'Arabic'}</span>
              <span className="inline-flex min-h-[40px] items-center rounded-xl border border-dashed border-[var(--color-one-border)] px-4 text-sm text-[color:var(--color-one-text-dim)]">{zh ? '英语（即将推出）' : 'English (soon)'}</span>
              <span className="inline-flex min-h-[40px] items-center rounded-xl border border-dashed border-[var(--color-one-border)] px-4 text-sm text-[color:var(--color-one-text-dim)]">{zh ? '法语（即将推出）' : 'French (soon)'}</span>
            </div>
          </div>

          <div className="mt-5">
            <p className="qh-label">{zh ? '难度级别' : 'Level'}</p>
            <div className="mt-2 grid gap-3 sm:grid-cols-3">
              {LEVELS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setLevel(l.id)}
                  className={`rounded-2xl border p-4 text-left transition cursor-pointer ${
                    level === l.id
                      ? 'border-[var(--i2-brand)] bg-[var(--i2-brand-soft)]'
                      : 'border-[var(--color-one-border)] bg-[var(--color-one-surface)] hover:border-[var(--i2-brand)]'
                  }`}
                >
                  <span className="qh-serif text-sm font-semibold text-[color:var(--color-one-text)]">{zh ? l.zh : l.id}</span>
                  <span className="mt-1 block text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">{l.syllabus}</span>
                </button>
              ))}
            </div>
          </div>

          {error && <p className="mt-4 text-sm text-[var(--i2-danger)]">{error}</p>}

          <button
            type="button"
            disabled={phase === 'generating'}
            onClick={() => void startExam()}
            className="mt-5 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[var(--i2-brand)] px-5 text-base font-semibold text-[var(--i2-on-brand)] transition hover:bg-[var(--i2-brand-hover)] disabled:opacity-60 cursor-pointer sm:w-auto"
          >
            {phase === 'generating' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Play className="h-5 w-5" />}
            {phase === 'generating' ? (zh ? '正在出卷…' : 'Generating…') : zh ? '开始考试（随机出卷）' : 'Start exam'}
          </button>
          <p className="mt-2 text-xs text-[color:var(--color-one-text-dim)]">
            {zh ? '听力用谷歌声音朗读；成绩和错题保存在你的账号下。' : 'Listening uses Google voice. Scores are saved to your account.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await fetch('/api/language-exam/wrong-book');
                const data = await res.json();
                if (data?.success) setWrongBook(data.items || []);
              } catch {}
            }}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-4 text-sm font-medium text-[color:var(--color-one-text)] cursor-pointer"
          >
            <NotebookPen className="h-4 w-4" />
            {zh ? '我的错题本' : 'Wrong-answer book'}
          </button>
        </div>

        {wrongBook !== null && (
          <div className="space-y-3">
            <h3 className="qh-serif text-sm font-semibold text-[color:var(--color-one-text)]">{zh ? `错题本（${wrongBook.length} 题）` : `Wrong book (${wrongBook.length})`}</h3>
            {wrongBook.length === 0 ? (
              <p className="text-sm text-[color:var(--color-one-text-muted)]">{zh ? '还没有错题，先考一次试试。' : 'No wrong answers yet.'}</p>
            ) : (
              wrongBook.map((item, i) => renderWrongItem(item, `wb-${i}`))
            )}
          </div>
        )}

        {history.length > 0 && (
          <div className="i2-card p-5">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-[color:var(--color-one-text-dim)]" />
              <h3 className="qh-serif text-sm font-semibold text-[color:var(--color-one-text)]">{zh ? '历史成绩' : 'History'}</h3>
            </div>
            <ul className="mt-3 divide-y divide-[var(--i2-separator)]">
              {history.slice(0, 10).map((r) => (
                <li key={r.id} className="flex items-center justify-between py-2.5 text-sm">
                  <span className="text-[color:var(--color-one-text-muted)]">
                    {new Date(r.createdAt).toLocaleString(zh ? 'zh-CN' : 'en-US')} · {LEVELS.find((l) => l.id === r.level)?.zh || r.level}
                  </span>
                  <span className="font-semibold tabular-nums text-[color:var(--color-one-text)]">
                    {r.score} / {r.total}
                    <span className="ml-2 text-xs font-normal text-[color:var(--color-one-text-dim)]">{zh ? `错 ${r.wrongCount ?? 0} 题` : `${r.wrongCount ?? 0} wrong`}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  /* ---------------- 成绩单 ---------------- */
  if (phase === 'report' && record) {
    const pct = record.total > 0 ? Math.round((record.score / record.total) * 100) : 0;
    return (
      <div className="space-y-5">
        <div className="rounded-lg border border-[var(--i2-separator-opaque)] bg-[var(--i2-bg-secondary)] shadow-[var(--i2-shadow-xs)] p-6 text-center">
          <Trophy className="mx-auto h-8 w-8 text-[var(--i2-warning)]" />
          <p className="qh-serif mt-2 text-3xl font-bold tabular-nums text-[color:var(--color-one-text)]">{record.score} / {record.total}</p>
          <p className="mt-1 text-sm text-[color:var(--color-one-text-muted)]">
            {zh ? `阿拉伯语 · ${LEVELS.find((l) => l.id === record.level)?.zh} · 用时 ${formatClock(record.durationSec)} · 得分率 ${pct}%` : `Arabic · ${record.level} · ${formatClock(record.durationSec)} · ${pct}%`}
          </p>
          <div className="mx-auto mt-4 grid max-w-md grid-cols-2 gap-3 text-left sm:grid-cols-4">
            {SECTION_ORDER.map((s) => (
              <div key={s} className="rounded-lg border border-[var(--i2-separator)] bg-[var(--i2-fill-secondary)] p-3">
                <p className="text-xs text-[color:var(--color-one-text-dim)]">{SECTION_ZH[s]}</p>
                <p className="mt-0.5 text-base font-semibold tabular-nums text-[color:var(--color-one-text)]">
                  {record.sectionScores[s].got} / {record.sectionScores[s].max}
                </p>
              </div>
            ))}
          </div>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button type="button" onClick={() => { setPhase('setup'); setRecord(null); }} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--i2-brand)] px-4 text-sm font-medium text-[var(--i2-on-brand)] hover:bg-[var(--i2-brand-hover)] cursor-pointer">
              <RotateCcw className="h-4 w-4" />{zh ? '再考一次' : 'Retake'}
            </button>
          </div>
        </div>

        {(record.wrong?.length || 0) > 0 && (
          <div className="space-y-3">
            <h3 className="qh-serif text-sm font-semibold text-[color:var(--color-one-text)]">{zh ? `错题解析（${record.wrong!.length} 题，已存入错题本）` : 'Review'}</h3>
            {record.wrong!.map((item, i) => renderWrongItem(item, `rep-${i}`))}
          </div>
        )}
      </div>
    );
  }

  /* ---------------- 考试中 ---------------- */
  if (!paper) return null;
  return (
    <div className="space-y-5">
      <div className="i2-glass sticky top-0 z-10 flex items-center justify-between gap-3 rounded-lg px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-medium text-[color:var(--color-one-text)]">
          <Clock3 className="h-4 w-4" />
          <span className={`tabular-nums ${remainSec < 300 ? 'text-[var(--i2-danger)]' : ''}`}>{formatClock(remainSec)}</span>
        </div>
        <span className="text-xs text-[color:var(--color-one-text-dim)]">
          {zh ? `已答 ${answeredCount} / ${paper.questions.length} 题 · 满分 ${paper.totalPoints}` : `${answeredCount} / ${paper.questions.length} answered`}
        </span>
        <button
          type="button"
          disabled={phase === 'submitting'}
          onClick={() => void submitExam()}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--i2-brand)] px-4 text-sm font-medium text-[var(--i2-on-brand)] hover:bg-[var(--i2-brand-hover)] disabled:opacity-60 cursor-pointer"
        >
          {phase === 'submitting' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PenLine className="h-4 w-4" />}
          {zh ? '交卷' : 'Submit'}
        </button>
      </div>

      {error && <p className="text-sm text-[var(--i2-danger)]">{error}</p>}

      {SECTION_ORDER.map((section) => {
        const qs = paper.questions.filter((q) => q.section === section);
        if (qs.length === 0) return null;
        return (
          <section key={section} className="space-y-3">
            <h3 className="qh-serif flex items-center gap-2 border-b border-[var(--i2-separator)] pb-2 text-base font-semibold text-[color:var(--color-one-text)]">
              {section === 'listening' ? <Headphones className="h-4 w-4" /> : section === 'writing' ? <PenLine className="h-4 w-4" /> : <BookOpenCheck className="h-4 w-4" />}
              {SECTION_ZH[section]}
              <span className="text-xs font-normal text-[color:var(--color-one-text-dim)]">{zh ? `共 ${qs.reduce((s, q) => s + q.points, 0)} 分` : ''}</span>
            </h3>
            {qs.map((q, qi) => {
              const globalIdx = paper.questions.indexOf(q) + 1;
              return (
                <div key={q.id} className="rounded-lg border border-[var(--i2-separator-opaque)] bg-[var(--i2-bg-secondary)] shadow-[var(--i2-shadow-xs)] p-4 sm:p-5">
                  <p className="text-sm font-medium text-[color:var(--color-one-text)]">
                    <span className="qh-index-no">{globalIdx}.</span> {q.promptZh}
                    <span className="ml-2 text-xs font-normal text-[color:var(--color-one-text-dim)]">{q.points} {zh ? '分' : 'pts'}</span>
                  </p>

                  {q.section === 'listening' && q.audioTextAr && (
                    <button
                      type="button"
                      onClick={() => playListening(q)}
                      className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--i2-brand)] px-4 text-sm font-medium text-[var(--i2-on-brand)] hover:bg-[var(--i2-brand-hover)] cursor-pointer"
                    >
                      {playingId === q.id ? <Square className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                      {playingId === q.id ? (zh ? '停止' : 'Stop') : zh ? '播放听力（谷歌声音）' : 'Play audio'}
                    </button>
                  )}

                  {q.passageAr && (
                    <div className="mt-3 rounded-lg border border-[var(--i2-separator)] bg-[var(--i2-fill-secondary)] p-3">
                      <ArabicText text={q.passageAr} className="text-[16px] text-[color:var(--color-one-text)]" />
                    </div>
                  )}
                  {q.promptAr && <ArabicText text={q.promptAr} className="mt-2 text-[16px] text-[color:var(--color-one-text)]" />}

                  {(q.type === 'choice' || q.type === 'true_false') && q.options && (
                    <div className="mt-3 grid gap-2">
                      {q.options.map((opt, oi) => {
                        const selected = answers[q.id] === String(oi);
                        const isArabicOpt = /[\u0600-\u06FF]/.test(opt);
                        return (
                          <button
                            key={oi}
                            type="button"
                            onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: String(oi) }))}
                            className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-sm transition cursor-pointer ${
                              selected
                                ? 'border-[var(--i2-brand)] bg-[var(--i2-brand-soft)] font-medium text-[color:var(--color-one-text)]'
                                : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:border-[var(--i2-brand)]'
                            } ${isArabicOpt ? 'font-arabic-ui text-right' : 'text-left'}`}
                            dir={isArabicOpt ? 'rtl' : 'ltr'}
                            style={isArabicOpt ? { lineHeight: 1.9 } : undefined}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {(q.type === 'fill' || q.type === 'correction' || q.type === 'translation') && (
                    <input
                      type="text"
                      value={answers[q.id] || ''}
                      onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                      placeholder={zh ? '在这里输入答案' : 'Type your answer'}
                      className="mt-3 min-h-[48px] w-full rounded-xl border border-[var(--color-one-border)] bg-transparent px-3.5 text-base text-[color:var(--color-one-text)] outline-none focus:border-[var(--i2-brand)]"
                    />
                  )}

                  {q.type === 'essay' && (
                    <textarea
                      value={answers[q.id] || ''}
                      onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                      placeholder={zh ? '在这里用阿拉伯语作答' : 'Write in Arabic'}
                      rows={5}
                      className="font-arabic-ui mt-3 w-full rounded-xl border border-[var(--color-one-border)] bg-transparent px-3.5 py-3 text-base text-[color:var(--color-one-text)] outline-none focus:border-[var(--i2-brand)]"
                      style={{ lineHeight: 1.9 }}
                    />
                  )}
                </div>
              );
            })}
          </section>
        );
      })}

      <button
        type="button"
        disabled={phase === 'submitting'}
        onClick={() => void submitExam()}
        className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[var(--i2-brand)] px-5 text-base font-semibold text-[var(--i2-on-brand)] hover:bg-[var(--i2-brand-hover)] disabled:opacity-60 cursor-pointer"
      >
        {phase === 'submitting' ? <Loader2 className="h-5 w-5 animate-spin" /> : <ArrowLeft className="hidden h-5 w-5" />}
        {phase === 'submitting' ? (zh ? '正在批改…' : 'Grading…') : zh ? '交卷看成绩' : 'Submit & see score'}
      </button>
    </div>
  );
};
