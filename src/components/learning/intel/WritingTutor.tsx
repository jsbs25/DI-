// ONE LANGUAGE INTELLIGENCE —— 写作训练（ONE AI 写作导师）
// 选类型（造句 / 改写 / 段落 / 日记 / 邮件 / 作文）→ 输入 → 提交检查 → 分项反馈卡（拼写 / 语法 / 词汇 / 结构 / 自然度）
// + 原文与修改版对照 + 历史记录。导师只引导改错，不替用户写完整篇作业。

import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, History, Loader2, PenLine, Sparkles, XCircle } from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import {
  WRITING_KIND_LABEL_ZH,
  errorMessage,
  formatDateTime,
  languageIntelApi,
  targetLangLabelZh,
  targetTextProps,
  type WritingCheckResult,
  type WritingKind,
  type WritingRecord,
  type WritingScores,
} from './api.ts';

export interface WritingTutorProps {
  lang: Language;
  targetLang?: string;
}

const KINDS: WritingKind[] = ['sentence', 'rewrite', 'paragraph', 'diary', 'email', 'essay'];

const SCORE_META: { key: keyof WritingScores; zh: string; en: string }[] = [
  { key: 'spelling', zh: '拼写', en: 'Spelling' },
  { key: 'grammar', zh: '语法', en: 'Grammar' },
  { key: 'vocabulary', zh: '词汇', en: 'Vocabulary' },
  { key: 'structure', zh: '结构', en: 'Structure' },
  { key: 'naturalness', zh: '自然度', en: 'Naturalness' },
];

function ScoreBar({ label, value }: { label: string; value?: number }) {
  const pct = Math.max(0, Math.min(100, Math.round(value ?? 0)));
  return (
    <div className="flex items-center gap-3">
      <span className="w-14 shrink-0 text-xs text-[color:var(--color-one-text-muted)]">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--color-one-border)]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-400 transition-all" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-8 shrink-0 text-right text-xs tabular-nums text-[color:var(--color-one-text-dim)]">{value === undefined ? '—' : pct}</span>
    </div>
  );
}

export const WritingTutor: React.FC<WritingTutorProps> = ({ lang, targetLang = 'ar' }) => {
  const zh = lang === 'zh';
  const [kind, setKind] = useState<WritingKind>('sentence');
  const [text, setText] = useState('');
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<WritingCheckResult | null>(null);
  const [checkedText, setCheckedText] = useState('');
  const [records, setRecords] = useState<WritingRecord[]>([]);
  const [openRecordId, setOpenRecordId] = useState('');
  const [error, setError] = useState('');

  const loadRecords = useCallback(async () => {
    try {
      const list = await languageIntelApi.listWritingRecords(targetLang);
      setRecords(list);
    } catch {
      // 历史加载失败不挡主流程，检查功能仍可用
    }
  }, [targetLang]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  const check = async () => {
    if (checking || !text.trim()) return;
    setChecking(true);
    setError('');
    setResult(null);
    try {
      const res = await languageIntelApi.checkWriting({ targetLang, kind, text: text.trim() });
      setResult(res);
      setCheckedText(text.trim());
      void loadRecords();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setChecking(false);
    }
  };

  const tp = targetTextProps(targetLang);

  const renderFeedback = (fb: WritingCheckResult, original: string) => (
    <div className="space-y-4">
      <div className="grid gap-2.5">
        {SCORE_META.map((m) => (
          <ScoreBar key={m.key} label={zh ? m.zh : m.en} value={fb.scores?.[m.key]} />
        ))}
      </div>
      {fb.summary && <p className="text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">{fb.summary}</p>}
      {(fb.issues?.length ?? 0) > 0 && (
        <div className="space-y-2.5">
          <p className="text-xs text-[color:var(--color-one-text-dim)]">{zh ? '逐处修改' : 'Corrections'}</p>
          {fb.issues.map((issue, i) => (
            <div key={i} className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 p-3.5">
              {issue.category && (
                <span className="mb-1.5 inline-block rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">
                  {issue.category}
                </span>
              )}
              <p className="flex items-start gap-1.5 text-sm text-red-600 dark:text-red-300">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span dir={tp.dir} lang={tp.lang} className={tp.className} style={tp.style}>{issue.original}</span>
              </p>
              {issue.corrected && (
                <p className="mt-1 flex items-start gap-1.5 text-sm text-emerald-600 dark:text-emerald-300">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span dir={tp.dir} lang={tp.lang} className={tp.className} style={tp.style}>{issue.corrected}</span>
                </p>
              )}
              {issue.reason && <p className="mt-1.5 text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">{issue.reason}</p>}
            </div>
          ))}
        </div>
      )}
      {fb.revisedText && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[var(--color-one-border)] p-3.5">
            <p className="mb-2 text-xs text-[color:var(--color-one-text-dim)]">{zh ? '你的原文' : 'Your original'}</p>
            <p dir={tp.dir} lang={tp.lang} className={`${tp.className} whitespace-pre-wrap text-[15px] text-[color:var(--color-one-text-muted)]`} style={tp.style}>
              {original}
            </p>
          </div>
          <div className="rounded-xl border border-emerald-400/40 bg-emerald-500/5 p-3.5">
            <p className="mb-2 text-xs text-emerald-700 dark:text-emerald-300">{zh ? '修改版' : 'Revised'}</p>
            <p dir={tp.dir} lang={tp.lang} className={`${tp.className} whitespace-pre-wrap text-[15px] text-[color:var(--color-one-text)]`} style={tp.style}>
              {fb.revisedText}
            </p>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      <header className="border-b border-[var(--color-one-border)] pb-5">
        <div className="flex items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
          <span>{zh ? '智能学习' : 'Smart Learning'}</span>
          <span aria-hidden="true">·</span>
          <span>{targetLangLabelZh(targetLang)}</span>
        </div>
        <h2 className="mt-1 text-xl font-semibold tracking-tight text-[color:var(--color-one-text)]">
          {zh ? '写作训练' : 'Writing'}
        </h2>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
          {zh
            ? '写完交给 ONE AI 导师检查：拼写、语法、词汇、结构、自然度五项分开评，逐处告诉你错在哪、怎么改。导师只帮你改错，不替你写。'
            : 'Write, then let the ONE AI tutor check spelling, grammar, vocabulary, structure, and naturalness — with reasons for every fix.'}
        </p>
      </header>

      {error && <p className="text-sm text-red-600 dark:text-red-300">{error}</p>}

      <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5" aria-label={zh ? '写作区' : 'Write'}>
        <p className="text-xs text-[color:var(--color-one-text-dim)]">{zh ? '写作类型' : 'Type'}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={`min-h-[38px] rounded-xl border px-3.5 text-xs font-medium transition cursor-pointer ${
                kind === k
                  ? 'border-sky-500 bg-sky-600 text-white'
                  : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:border-sky-400/50'
              }`}
            >
              {WRITING_KIND_LABEL_ZH[k]}
            </button>
          ))}
        </div>

        <label className="mt-4 block">
          <span className="text-xs text-[color:var(--color-one-text-dim)]">
            {zh ? `用${targetLangLabelZh(targetLang)}写` : 'Write here'}
          </span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={kind === 'sentence' ? 3 : 6}
            dir={tp.dir}
            lang={tp.lang}
            placeholder={zh ? '在这里输入你写的…' : 'Type your writing…'}
            className={`${tp.className} mt-2 w-full rounded-xl border border-[var(--color-one-border)] bg-transparent px-3.5 py-3 text-base text-[color:var(--color-one-text)] outline-none focus:border-sky-500`}
            style={tp.style}
          />
        </label>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs tabular-nums text-[color:var(--color-one-text-dim)]">
            {text.trim().length} {zh ? '字' : 'chars'}
          </span>
          <button
            type="button"
            disabled={checking || !text.trim()}
            onClick={() => void check()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-sky-600 px-4 text-sm font-medium text-white transition hover:bg-sky-500 disabled:opacity-60 cursor-pointer"
          >
            {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <PenLine className="h-4 w-4" />}
            {checking ? (zh ? '检查中…' : 'Checking…') : zh ? '提交检查' : 'Check'}
          </button>
        </div>
      </section>

      {result && (
        <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5" aria-label={zh ? '检查结果' : 'Feedback'}>
          <h3 className="mb-4 flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
            <Sparkles className="h-4 w-4 text-sky-600 dark:text-cyan-300" />
            {zh ? '分项反馈' : 'Feedback'}
          </h3>
          {renderFeedback(result, checkedText)}
        </section>
      )}

      {records.length > 0 && (
        <section aria-label={zh ? '写作历史' : 'History'}>
          <h3 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
            <History className="h-4 w-4 text-sky-600 dark:text-cyan-300" />
            {zh ? '历史记录' : 'History'}
            <span className="text-xs font-normal tabular-nums text-[color:var(--color-one-text-dim)]">{records.length}</span>
          </h3>
          <div className="space-y-2.5">
            {records.slice(0, 10).map((r) => {
              const open = openRecordId === r.id;
              const avg = r.score
                ? Math.round(
                    SCORE_META.map((m) => r.score?.[m.key] ?? 0).reduce((a, b) => a + b, 0) / SCORE_META.length
                  )
                : undefined;
              return (
                <div key={r.id} className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4">
                  <button
                    type="button"
                    onClick={() => setOpenRecordId(open ? '' : r.id)}
                    className="flex min-h-[44px] w-full items-center gap-3 text-left cursor-pointer"
                    aria-expanded={open}
                  >
                    <span className="shrink-0 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">
                      {WRITING_KIND_LABEL_ZH[r.kind as WritingKind] || r.kind}
                    </span>
                    <span dir={tp.dir} lang={tp.lang} className={`${tp.className} min-w-0 flex-1 truncate text-sm text-[color:var(--color-one-text)]`} style={tp.style}>
                      {r.originalText}
                    </span>
                    {avg !== undefined && <span className="shrink-0 text-sm font-semibold tabular-nums text-[color:var(--color-one-text)]">{avg}</span>}
                    <span className="shrink-0 text-[11px] tabular-nums text-[color:var(--color-one-text-dim)]">{formatDateTime(r.createdAt)}</span>
                    <ArrowRight className={`h-4 w-4 shrink-0 text-[color:var(--color-one-text-dim)] transition-transform ${open ? 'rotate-90' : ''}`} />
                  </button>
                  {open && r.feedback && (
                    <div className="mt-4 border-t border-[var(--color-one-border)] pt-4">
                      {renderFeedback(r.feedback, r.originalText)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};

export default WritingTutor;
