// ONE LANGUAGE INTELLIGENCE —— 词汇记忆（服务端 SRS，SM-2 间隔重复）
// 今日待复习卡片（翻卡 + 自评质量 0–5）/ 收藏新词（服务端自动富化：释义/词性/发音/例句/同反义词/词根/词形/搭配）
// / 掌握状态统计（已掌握 / 正在学习 / 容易遗忘 / 经常答错 / 长期未复习）。卡片与调度都在服务端，不存本地。

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Layers, Loader2, Plus, RotateCcw, Volume2 } from 'lucide-react';
import { speakExpressively, stopExpressiveSpeech } from '../../../utils/expressiveSpeech.ts';
import type { Language } from '../../../types/index.ts';
import {
  MASTERY_LABEL_ZH,
  errorMessage,
  languageIntelApi,
  targetLangLabelZh,
  targetTextProps,
  type VocabCard,
  type VocabularyStats,
} from './api.ts';

export interface VocabularyStudioProps {
  lang: Language;
  targetLang?: string;
}

/** SM-2 自评质量 0–5 的中文说明 */
const QUALITY_META: { value: number; zh: string; en: string }[] = [
  { value: 0, zh: '完全不会', en: 'Blank' },
  { value: 1, zh: '想不起来', en: 'Forgot' },
  { value: 2, zh: '想起一点', en: 'Faint' },
  { value: 3, zh: '勉强想起', en: 'Hard' },
  { value: 4, zh: '想起来了', en: 'Good' },
  { value: 5, zh: '很熟练', en: 'Easy' },
];

function exampleText(ex: { target: string; translation?: string } | string): { target: string; translation?: string } {
  return typeof ex === 'string' ? { target: ex } : ex;
}

export const VocabularyStudio: React.FC<VocabularyStudioProps> = ({ lang, targetLang = 'ar' }) => {
  const zh = lang === 'zh';
  const [queue, setQueue] = useState<VocabCard[]>([]);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [reviewed, setReviewed] = useState(0);
  const [stats, setStats] = useState<VocabularyStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [reviewing, setReviewing] = useState(false);
  const [newWord, setNewWord] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedCard, setSavedCard] = useState<VocabCard | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [due, ov] = await Promise.all([
        languageIntelApi.getDueVocabulary(targetLang),
        languageIntelApi.getAssessmentOverview(targetLang).catch(() => null),
      ]);
      setQueue(due.cards);
      setIndex(0);
      setFlipped(false);
      setReviewed(0);
      setStats(due.stats ?? ov?.vocabularyStats ?? null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [targetLang]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => () => stopExpressiveSpeech(), []);

  const card = queue[index] ?? null;
  const done = !loading && queue.length > 0 && index >= queue.length;

  const speakWord = (word: string) => {
    void speakExpressively({ text: word, lang: targetLang, module: 'language', emotion: 'warm_tutor', voiceName: 'Charon' });
  };

  const review = async (quality: number) => {
    if (!card || reviewing) return;
    setReviewing(true);
    setError('');
    try {
      await languageIntelApi.reviewVocabulary({ cardId: card.id, quality });
      setReviewed((n) => n + 1);
      setFlipped(false);
      setIndex((i) => i + 1);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setReviewing(false);
    }
  };

  const saveWord = async () => {
    const word = newWord.trim();
    if (!word || saving) return;
    setSaving(true);
    setError('');
    setSavedCard(null);
    try {
      const saved = await languageIntelApi.saveVocabulary({ targetLang, word });
      setSavedCard(saved);
      setNewWord('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const tp = targetTextProps(targetLang);
  const statItems: { label: string; value?: number }[] = [
    { label: zh ? '已掌握' : 'Mastered', value: stats?.mastered },
    { label: zh ? '正在学习' : 'Learning', value: stats?.learning },
    { label: zh ? '容易遗忘' : 'Forgetting', value: stats?.forgetting },
    { label: zh ? '经常答错' : 'Error-prone', value: stats?.errorProne },
    { label: zh ? '长期未复习' : 'Stale', value: stats?.stale },
  ];

  const renderCardBack = (c: VocabCard) => (
    <div className="mt-5 space-y-3 text-left">
      <div className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
        {c.pos && <span className="rounded-full bg-sky-500/15 px-2 py-0.5 font-medium text-sky-700 dark:text-sky-300">{c.pos}</span>}
        {c.pronunciation && <span className="italic">{c.pronunciation}</span>}
        <span>{MASTERY_LABEL_ZH[c.masteryState] || c.masteryState}</span>
      </div>
      {c.definition && <p className="text-sm leading-relaxed text-[color:var(--color-one-text)]">{c.definition}</p>}
      {(c.examples?.length ?? 0) > 0 && (
        <div className="space-y-1.5">
          {c.examples!.slice(0, 2).map((ex, i) => {
            const e = exampleText(ex);
            return (
              <div key={i} className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 p-3">
                <p dir={tp.dir} lang={tp.lang} className={`${tp.className} text-[16px] text-[color:var(--color-one-text)]`} style={tp.style}>
                  {e.target}
                </p>
                {e.translation && <p className="mt-0.5 text-xs text-[color:var(--color-one-text-muted)]">{e.translation}</p>}
              </div>
            );
          })}
        </div>
      )}
      {(c.synonyms?.length || c.antonyms?.length) ? (
        <p className="text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">
          {c.synonyms?.length ? `${zh ? '同义词：' : 'Synonyms: '}${c.synonyms.join('、')}` : ''}
          {c.synonyms?.length && c.antonyms?.length ? ' · ' : ''}
          {c.antonyms?.length ? `${zh ? '反义词：' : 'Antonyms: '}${c.antonyms.join('、')}` : ''}
        </p>
      ) : null}
      {c.root && (
        <p className="text-xs text-[color:var(--color-one-text-muted)]">
          {zh ? '词根：' : 'Root: '}
          <span dir={tp.dir} lang={tp.lang} className={tp.className} style={tp.style}>{c.root}</span>
        </p>
      )}
      {c.forms && (
        <p className="text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">
          {zh ? '词形：' : 'Forms: '}
          {Array.isArray(c.forms) ? c.forms.join('、') : Object.entries(c.forms).map(([k, v]) => `${k}: ${v}`).join(' · ')}
        </p>
      )}
      {(c.collocations?.length ?? 0) > 0 && (
        <p className="text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">
          {zh ? '搭配：' : 'Collocations: '}{c.collocations!.join('、')}
        </p>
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
          {zh ? '词汇记忆' : 'Vocabulary'}
        </h2>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
          {zh
            ? '按记忆曲线安排复习：看词想意思，翻卡自评，答得越熟下次隔得越久。卡片存在你的账号里，换设备也不丢。'
            : 'Spaced repetition on the server: recall, flip, self-rate — the better you know it, the later it comes back.'}
        </p>
      </header>

      {error && <p className="text-sm text-red-600 dark:text-red-300">{error}</p>}

      {/* 掌握状态统计 */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-5" aria-label={zh ? '掌握状态' : 'Mastery stats'}>
        {statItems.map((s) => (
          <div key={s.label} className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4">
            <p className="text-xs text-[color:var(--color-one-text-dim)]">{s.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[color:var(--color-one-text)]">{s.value ?? '—'}</p>
          </div>
        ))}
      </section>

      {/* 复习卡 */}
      {loading ? (
        <div className="flex items-center justify-center py-16 text-sm text-[color:var(--color-one-text-muted)]">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          {zh ? '正在加载今日卡片…' : 'Loading today’s cards…'}
        </div>
      ) : queue.length === 0 ? (
        <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-6 text-center sm:p-8">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-500" />
          <h3 className="mt-3 text-base font-semibold text-[color:var(--color-one-text)]">{zh ? '今天没有待复习的词' : 'Nothing due today'}</h3>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
            {zh ? '可以在下面收藏新词，明天会按记忆曲线排进复习。' : 'Save a new word below; it will be scheduled for review.'}
          </p>
        </section>
      ) : done ? (
        <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-6 text-center sm:p-8">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-500" />
          <h3 className="mt-3 text-base font-semibold text-[color:var(--color-one-text)]">{zh ? '本轮复习完成' : 'Review complete'}</h3>
          <p className="mt-2 text-sm text-[color:var(--color-one-text-muted)]">
            {zh ? `这一轮复习了 ${reviewed} 个词，下次复习时间已按你的自评排好。` : `You reviewed ${reviewed} words. Next reviews are scheduled.`}
          </p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-5 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--color-one-border)] px-4 text-sm font-medium text-[color:var(--color-one-text)] transition hover:bg-[var(--color-one-surface-soft)] cursor-pointer"
          >
            <RotateCcw className="h-4 w-4" />
            {zh ? '再检查一次' : 'Check again'}
          </button>
        </section>
      ) : card ? (
        <section className="mx-auto max-w-xl rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)]" aria-label={zh ? '复习卡片' : 'Flashcard'}>
          <div className="flex items-center justify-between border-b border-[var(--color-one-border)] px-5 py-3.5">
            <span className="flex items-center gap-1.5 text-xs font-medium text-[color:var(--color-one-text-muted)]">
              <Layers className="h-3.5 w-3.5" />
              {zh ? '今日待复习' : 'Due today'}
            </span>
            <span className="text-xs tabular-nums text-[color:var(--color-one-text-dim)]">
              {index + 1} / {queue.length}
            </span>
          </div>
          <div className="px-5 py-8 text-center sm:px-8">
            <p className="text-xs text-[color:var(--color-one-text-dim)]">{zh ? '还记得这个词吗？' : 'Do you remember this word?'}</p>
            <div className="mt-4 flex items-center justify-center gap-3">
              <span dir={tp.dir} lang={tp.lang} className={`${tp.className} text-4xl font-semibold text-[color:var(--color-one-text)] sm:text-5xl`} style={tp.style}>
                {card.word}
              </span>
              <button
                type="button"
                onClick={() => speakWord(card.word)}
                aria-label={zh ? '听发音' : 'Listen'}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] transition hover:border-sky-400/60 hover:text-[color:var(--color-one-text)] cursor-pointer"
              >
                <Volume2 className="h-4 w-4" />
              </button>
            </div>
            {card.pronunciation && <p className="mt-2 text-sm italic text-[color:var(--color-one-text-dim)]">{card.pronunciation}</p>}

            {!flipped ? (
              <button
                type="button"
                onClick={() => setFlipped(true)}
                className="mt-7 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-500 cursor-pointer"
              >
                {zh ? '翻卡看意思' : 'Flip to reveal'}
              </button>
            ) : (
              <>
                {renderCardBack(card)}
                <p className="mt-6 text-xs text-[color:var(--color-one-text-dim)]">
                  {zh ? '自评一下：记得多牢？（0 完全不会 — 5 很熟练）' : 'How well did you recall it? (0 blank — 5 easy)'}
                </p>
                <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {QUALITY_META.map((q) => (
                    <button
                      key={q.value}
                      type="button"
                      disabled={reviewing}
                      onClick={() => void review(q.value)}
                      className={`min-h-11 rounded-xl border px-1 py-2 text-xs font-medium transition hover:opacity-90 disabled:opacity-60 cursor-pointer ${
                        q.value <= 1
                          ? 'border-rose-300/60 bg-rose-500/10 text-rose-700 dark:border-rose-400/30 dark:text-rose-300'
                          : q.value <= 3
                            ? 'border-sky-300/60 bg-sky-500/10 text-sky-700 dark:border-sky-400/30 dark:text-sky-300'
                            : 'border-teal-300/60 bg-teal-500/10 text-teal-700 dark:border-teal-400/30 dark:text-teal-300'
                      }`}
                    >
                      <span className="block text-sm font-semibold tabular-nums">{q.value}</span>
                      <span className="block text-[10px]">{zh ? q.zh : q.en}</span>
                    </button>
                  ))}
                </div>
                {reviewing && (
                  <p className="mt-3 flex items-center justify-center gap-1.5 text-xs text-[color:var(--color-one-text-dim)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {zh ? '保存中…' : 'Saving…'}
                  </p>
                )}
              </>
            )}
          </div>
        </section>
      ) : null}

      {/* 收藏新词 */}
      <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5" aria-label={zh ? '收藏新词' : 'Save a word'}>
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
          <Plus className="h-4 w-4 text-sky-600 dark:text-cyan-300" />
          {zh ? '收藏新词' : 'Save a new word'}
        </h3>
        <p className="mt-1.5 text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">
          {zh ? '输入一个词，ONE AI 会自动补上释义、词性、发音、例句、同反义词、词根词形和搭配，并排进复习。' : 'Type a word; ONE AI fills in meaning, part of speech, pronunciation, examples, synonyms, root, forms, and collocations.'}
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={newWord}
            onChange={(e) => setNewWord(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void saveWord();
            }}
            dir={tp.dir}
            lang={tp.lang}
            placeholder={zh ? '输入要收藏的词' : 'Word to save'}
            className={`${tp.className} min-h-[44px] flex-1 rounded-xl border border-[var(--color-one-border)] bg-transparent px-3.5 text-base text-[color:var(--color-one-text)] outline-none focus:border-sky-500`}
            style={tp.style}
          />
          <button
            type="button"
            disabled={saving || !newWord.trim()}
            onClick={() => void saveWord()}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-4 text-sm font-medium text-white transition hover:bg-sky-500 disabled:opacity-60 cursor-pointer"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            {saving ? (zh ? '收藏中…' : 'Saving…') : zh ? '收藏' : 'Save'}
          </button>
        </div>
        {savedCard && (
          <div className="mt-4 rounded-xl border border-emerald-400/40 bg-emerald-500/5 p-4">
            <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4" />
              {zh ? '已收藏，已排进复习' : 'Saved and scheduled'}
            </p>
            <div className="mt-2 flex items-center gap-3">
              <span dir={tp.dir} lang={tp.lang} className={`${tp.className} text-2xl font-semibold text-[color:var(--color-one-text)]`} style={tp.style}>
                {savedCard.word}
              </span>
              <button
                type="button"
                onClick={() => speakWord(savedCard.word)}
                aria-label={zh ? '听发音' : 'Listen'}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] cursor-pointer"
              >
                <Volume2 className="h-3.5 w-3.5" />
              </button>
            </div>
            {renderCardBack(savedCard)}
          </div>
        )}
      </section>
    </div>
  );
};

export default VocabularyStudio;
