// ONE LANGUAGE INTELLIGENCE —— 今日复习队列（Round 1B：FSRS 排期）
// 生词到期卡 + 错题到期条目合并展示：
// - 生词卡在闪卡页复习（四档评分走服务端 FSRS），这里列清单并给入口；
// - 错题在这里直接复习：看原句与改正，自评四档，服务端 FSRS 排下次到期，
//   间隔拉长到掌握门槛后自动标已解决。全部数据走服务端，不直连 localStorage。

import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, CalendarCheck, CheckCircle2, Layers, Loader2, NotebookPen, Volume2 } from 'lucide-react';
import { speakExpressively } from '../../../utils/expressiveSpeech.ts';
import type { Language } from '../../../types/index.ts';
import {
  ARABIC_FONT_STYLE,
  errorMessage,
  isRtlText,
  languageIntelApi,
  type ErrorReviewItem,
  type TodayReviewQueue as TodayReviewQueueData,
} from './api.ts';

export interface TodayReviewQueueProps {
  lang: Language;
  /** 正在学习的语言（默认阿拉伯语，与语言中心现状一致） */
  targetLang?: string;
  /** 跳到闪卡页复习生词（上层 ArabicLearningHub 注入） */
  onOpenFlashcards?: () => void;
}

type Grade = 'again' | 'hard' | 'good' | 'easy';

const GRADE_TO_QUALITY: Record<Grade, number> = { again: 1, hard: 3, good: 4, easy: 5 };
const GRADES: Array<{ id: Grade; zh: string; en: string }> = [
  { id: 'again', zh: '忘了', en: 'Again' },
  { id: 'hard', zh: '勉强', en: 'Hard' },
  { id: 'good', zh: '记得', en: 'Good' },
  { id: 'easy', zh: '熟练', en: 'Easy' },
];

export const TodayReviewQueue: React.FC<TodayReviewQueueProps> = ({ lang, targetLang = 'ar', onOpenFlashcards }) => {
  const zh = lang === 'zh';
  const [queue, setQueue] = useState<TodayReviewQueueData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [doneIds, setDoneIds] = useState<Set<string>>(new Set());
  const [masteredIds, setMasteredIds] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const q = await languageIntelApi.getTodayReviewQueue(targetLang, 50);
      setQueue(q);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [targetLang]);

  useEffect(() => {
    void load();
  }, [load]);

  const speakText = useCallback(
    (text: string, langCode?: string) => {
      if (!text.trim()) return;
      void speakExpressively({
        text,
        lang: langCode || targetLang || 'ar',
        module: 'language',
        emotion: 'warm_tutor',
        rate: 0.92,
      });
    },
    [targetLang],
  );

  const gradeError = useCallback(
    async (item: ErrorReviewItem, grade: Grade) => {
      if (busyId) return;
      setBusyId(item.id);
      try {
        const updated = await languageIntelApi.reviewErrorItem({
          errorId: item.id,
          quality: GRADE_TO_QUALITY[grade],
        });
        setDoneIds((prev) => new Set(prev).add(item.id));
        if (updated.resolved) {
          setMasteredIds((prev) => new Set(prev).add(item.id));
        }
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setBusyId(null);
      }
    },
    [busyId],
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-[color:var(--color-one-text-muted)]">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        {zh ? '正在整理今日复习…' : 'Preparing today’s review…'}
      </div>
    );
  }

  const vocab = queue?.vocab ?? [];
  const errors = (queue?.errors ?? []).filter((e) => !doneIds.has(e.id));
  const masteredCount = masteredIds.size;
  const total = queue?.counts.total ?? vocab.length + errors.length;

  return (
    <div className="space-y-6">
      <header className="border-b border-[var(--color-one-border)] pb-5">
        <div className="flex items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
          <span>{zh ? '智能学习' : 'Smart Learning'}</span>
          <span aria-hidden="true">·</span>
          <span>FSRS</span>
        </div>
        <h2 className="qh-serif mt-1 text-xl font-semibold tracking-tight text-[color:var(--color-one-text)]">
          {zh ? '今日复习' : 'Today’s Review'}
        </h2>
        <p className="mt-2 text-sm text-[color:var(--color-one-text-muted)]">
          {zh
            ? `今天到期 ${total} 项（生词 ${queue?.counts.vocabDue ?? vocab.length} · 错题 ${queue?.counts.errorDue ?? errors.length}）。按记忆规律排期，复习完的会自动排到下次。`
            : `${total} items due today. Scheduled by FSRS; reviewed items move to their next due date.`}
        </p>
      </header>

      {error && <p className="text-sm text-[var(--i2-danger)]">{error}</p>}

      {total === 0 && (
        <section className="i2-card p-6 text-center sm:p-8">
          <CheckCircle2 className="mx-auto h-8 w-8 text-[var(--i2-brand)]" />
          <h3 className="qh-serif mt-3 text-base font-semibold text-[color:var(--color-one-text)]">
            {zh ? '今天没有到期复习' : 'Nothing due today'}
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
            {zh ? '都复习完了。去学点新的，明天再回来清队列。' : 'All caught up. Learn something new and come back tomorrow.'}
          </p>
        </section>
      )}

      {/* 生词到期 */}
      {vocab.length > 0 && (
        <section className="i2-card p-5" aria-label={zh ? '到期生词' : 'Due words'}>
          <div className="mb-4 flex items-center justify-between gap-3">
            <h3 className="qh-serif flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
              <Layers className="h-4 w-4 text-[var(--i2-brand)]" />
              {zh ? `到期生词（${vocab.length}）` : `Due words (${vocab.length})`}
            </h3>
            {onOpenFlashcards && (
              <button
                type="button"
                onClick={onOpenFlashcards}
                className="inline-flex min-h-[38px] items-center gap-1 text-xs font-medium text-[var(--i2-brand)] hover:underline cursor-pointer"
              >
                {zh ? '去闪卡复习' : 'Review in flashcards'}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <ul className="divide-y divide-[var(--color-one-border)]">
            {vocab.slice(0, 20).map((card) => {
              const rtl = isRtlText(card.word);
              return (
                <li key={card.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => speakText(card.word, card.targetLang || targetLang)}
                      aria-label={zh ? `朗读 ${card.word}` : `Listen to ${card.word}`}
                      title={zh ? '朗读发音' : 'Listen'}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] transition hover:border-[var(--i2-brand)] hover:text-[var(--i2-brand)] cursor-pointer"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                    </button>
                    <div className="min-w-0">
                      <p
                        dir={rtl ? 'rtl' : 'ltr'}
                        style={rtl ? ARABIC_FONT_STYLE : undefined}
                        className="truncate text-sm font-medium text-[color:var(--color-one-text)]"
                      >
                        {card.word}
                      </p>
                      <p className="truncate text-xs text-[color:var(--color-one-text-muted)]">
                        {card.definition || (zh ? '（释义待补）' : '(definition pending)')}
                      </p>
                    </div>
                  </div>
                  {card.preview?.good && (
                    <span className="shrink-0 text-xs tabular-nums text-[color:var(--color-one-text-dim)]">
                      {zh ? '记得 → ' : 'Good → '}
                      {card.preview.good.label}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {vocab.length > 20 && (
            <p className="mt-3 text-xs text-[color:var(--color-one-text-dim)]">
              {zh ? `还有 ${vocab.length - 20} 个在闪卡页里。` : `${vocab.length - 20} more in flashcards.`}
            </p>
          )}
        </section>
      )}

      {/* 错题到期 */}
      {(errors.length > 0 || masteredCount > 0) && (
        <section className="space-y-3" aria-label={zh ? '到期错题' : 'Due mistakes'}>
          <h3 className="qh-serif flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
            <NotebookPen className="h-4 w-4 text-[var(--i2-brand)]" />
            {zh ? `到期错题（${errors.length}）` : `Due mistakes (${errors.length})`}
            {masteredCount > 0 && (
              <span className="ml-2 inline-flex items-center gap-1 text-xs font-normal text-[var(--i2-brand)]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {zh ? `已掌握 ${masteredCount} 条` : `${masteredCount} mastered`}
              </span>
            )}
          </h3>
          {errors.map((item) => {
            const rtlOriginal = isRtlText(item.original);
            const rtlCorrected = isRtlText(item.corrected);
            const busy = busyId === item.id;
            return (
              <article key={item.id} className="i2-card p-5">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-xs text-[color:var(--color-one-text-dim)]">
                    <CalendarCheck className="h-3.5 w-3.5" />
                    {item.category || (zh ? '错题' : 'Mistake')}
                    {item.skill ? ` · ${item.skill}` : ''}
                  </p>
                  <button
                    type="button"
                    onClick={() => speakText(item.corrected, item.lang || targetLang)}
                    aria-label={zh ? '朗读正确表达' : 'Listen to corrected sentence'}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--color-one-border)] px-2.5 text-[11px] font-medium text-[color:var(--color-one-text-muted)] transition hover:border-[var(--i2-brand)] hover:text-[var(--i2-brand)] cursor-pointer"
                  >
                    <Volume2 className="h-3 w-3" />
                    <span>{zh ? '朗读正确句' : 'Listen'}</span>
                  </button>
                </div>
                <p
                  dir={rtlOriginal ? 'rtl' : 'ltr'}
                  style={rtlOriginal ? ARABIC_FONT_STYLE : undefined}
                  className="mt-2 text-sm leading-relaxed text-[color:var(--color-one-text-muted)] line-through decoration-[var(--i2-danger)]/50"
                >
                  {item.original}
                </p>
                <p
                  dir={rtlCorrected ? 'rtl' : 'ltr'}
                  style={rtlCorrected ? ARABIC_FONT_STYLE : undefined}
                  className="mt-1.5 text-sm font-medium leading-relaxed text-[color:var(--color-one-text)]"
                >
                  {item.corrected}
                </p>
                {item.explanation && (
                  <p className="mt-2 text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">{item.explanation}</p>
                )}
                <div className="mt-4 grid grid-cols-4 gap-2">
                  {GRADES.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      disabled={busy}
                      onClick={() => void gradeError(item, g.id)}
                      className="flex min-h-[48px] flex-col items-center justify-center rounded-xl border border-[var(--color-one-border)] px-1 text-xs font-medium text-[color:var(--color-one-text)] transition hover:border-[var(--i2-brand)] disabled:opacity-50 cursor-pointer"
                    >
                      <span>{zh ? g.zh : g.en}</span>
                      {item.preview?.[g.id] && (
                        <span className="mt-0.5 text-[10px] tabular-nums text-[color:var(--color-one-text-dim)]">
                          {item.preview[g.id].label}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </article>
            );
          })}
          {errors.length === 0 && masteredCount > 0 && (
            <p className="text-sm text-[color:var(--color-one-text-muted)]">
              {zh ? '错题都复习完了。' : 'All mistakes reviewed.'}
            </p>
          )}
        </section>
      )}
    </div>
  );
};

export default TodayReviewQueue;
