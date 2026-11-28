// ONE LANGUAGE INTELLIGENCE —— 听力训练中心
// 材料列表 / 生成新材料 / 播放器（逐句播放、单句循环、语速、字幕显示隐藏）/ 听写输入与评分 / 错误分析展示。
// 朗读走现有 expressiveSpeech（谷歌声音链路，Charon 低沉男声），语速沿用 tutorPrefs 的慢/正常/快口径。

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Headphones, Loader2, Pause, Play, Repeat, Sparkles, Volume2, XCircle } from 'lucide-react';
import { speakExpressively, stopExpressiveSpeech } from '../../../utils/expressiveSpeech.ts';
import { SPEED_OPTIONS, SPEED_RATES, loadTutorSpeed, saveTutorSpeed, type TutorSpeed } from '../tutorPrefs.ts';
import type { Language } from '../../../types/index.ts';
import {
  errorMessage,
  formatDateTime,
  languageIntelApi,
  targetLangLabelZh,
  targetTextProps,
  type DictationResult,
  type ListeningMaterial,
} from './api.ts';

export interface ListeningCenterProps {
  lang: Language;
  targetLang?: string;
}

const KIND_OPTIONS = [
  { id: 'sentences', zh: '句子', en: 'Sentences' },
  { id: 'dialogue', zh: '对话', en: 'Dialogue' },
  { id: 'passage', zh: '短文', en: 'Passage' },
  { id: 'news', zh: '新闻', en: 'News' },
];

export const ListeningCenter: React.FC<ListeningCenterProps> = ({ lang, targetLang = 'ar' }) => {
  const zh = lang === 'zh';
  const [materials, setMaterials] = useState<ListeningMaterial[]>([]);
  const [active, setActive] = useState<ListeningMaterial | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [kind, setKind] = useState('sentences');
  const [topic, setTopic] = useState('');
  const [error, setError] = useState('');

  // 播放器状态
  const [speed, setSpeed] = useState<TutorSpeed>(() => loadTutorSpeed());
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [loopSentence, setLoopSentence] = useState(false);
  const [playingAll, setPlayingAll] = useState(false);
  const [speakingIdx, setSpeakingIdx] = useState<number | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const loopRef = useRef(loopSentence);
  loopRef.current = loopSentence;

  // 听写状态
  const [dictation, setDictation] = useState<Record<string, string>>({});
  const [dictResult, setDictResult] = useState<DictationResult | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await languageIntelApi.listListeningMaterials(targetLang);
      setMaterials(list);
      if (list.length > 0) setActive((prev) => prev ?? list[0]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [targetLang]);

  useEffect(() => {
    void load();
  }, [load]);

  const stopAudio = useCallback(() => {
    setPlayingAll(false);
    setSpeakingIdx(null);
    stopExpressiveSpeech();
  }, []);

  useEffect(() => () => stopAudio(), [stopAudio]);

  useEffect(() => {
    stopAudio();
    setActiveIdx(0);
    setDictation({});
    setDictResult(null);
  }, [active?.id, stopAudio]);

  const generate = async () => {
    if (generating) return;
    setGenerating(true);
    setError('');
    try {
      const m = await languageIntelApi.generateListening({
        targetLang,
        kind,
        topic: topic.trim() || undefined,
      });
      setMaterials((prev) => [m, ...prev]);
      setActive(m);
      setTopic('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setGenerating(false);
    }
  };

  const speakSentenceAt = useCallback(
    (index: number, continueSequence: boolean) => {
      const target = active?.sentences[index];
      if (!target) {
        setPlayingAll(false);
        setSpeakingIdx(null);
        return;
      }
      setActiveIdx(index);
      setSpeakingIdx(index);
      void speakExpressively({
        text: target.text,
        lang: targetLang,
        module: 'language',
        emotion: 'warm_tutor',
        voiceName: 'Charon',
        rate: SPEED_RATES[speed],
        onEnd: () => {
          if (loopRef.current && !continueSequence) {
            window.setTimeout(() => speakSentenceAt(index, false), 550);
            return;
          }
          if (continueSequence && active && index + 1 < active.sentences.length) {
            window.setTimeout(() => speakSentenceAt(index + 1, true), 450);
            return;
          }
          setPlayingAll(false);
          setSpeakingIdx(null);
        },
        onError: () => {
          setPlayingAll(false);
          setSpeakingIdx(null);
        },
      });
    },
    [active, speed, targetLang]
  );

  const togglePlayAll = () => {
    if (playingAll) {
      stopAudio();
    } else {
      setPlayingAll(true);
      speakSentenceAt(activeIdx, true);
    }
  };

  const submitDictation = async () => {
    if (!active || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const answers: Record<string, string> = {};
      active.sentences.forEach((_, i) => {
        answers[String(i)] = dictation[String(i)] || '';
      });
      const res = await languageIntelApi.submitDictation({ materialId: active.id, answers });
      setDictResult(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const tp = targetTextProps(targetLang);

  return (
    <div className="space-y-6">
      <header className="border-b border-[var(--color-one-border)] pb-5">
        <div className="flex items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
          <span>{zh ? '智能学习' : 'Smart Learning'}</span>
          <span aria-hidden="true">·</span>
          <span>{targetLangLabelZh(targetLang)}</span>
        </div>
        <h2 className="mt-1 text-xl font-semibold tracking-tight text-[color:var(--color-one-text)]">
          {zh ? '听力训练' : 'Listening'}
        </h2>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
          {zh
            ? '逐句听、单句循环、调语速，听完写下你听到的内容，ONE AI 会评分并指出错在哪里。'
            : 'Listen sentence by sentence, loop, adjust speed, then write what you heard for scoring and error analysis.'}
        </p>
      </header>

      {error && <p className="text-sm text-red-600 dark:text-red-300">{error}</p>}

      {/* 生成新材料 */}
      <section className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5" aria-label={zh ? '生成新材料' : 'Generate'}>
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
          <Sparkles className="h-4 w-4 text-sky-600 dark:text-cyan-300" />
          {zh ? '生成新材料' : 'New material'}
        </h3>
        <div className="mt-3 flex flex-wrap gap-2">
          {KIND_OPTIONS.map((k) => (
            <button
              key={k.id}
              type="button"
              onClick={() => setKind(k.id)}
              className={`min-h-[38px] rounded-xl border px-3.5 text-xs font-medium transition cursor-pointer ${
                kind === k.id
                  ? 'border-sky-500 bg-sky-600 text-white'
                  : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:border-sky-400/50'
              }`}
            >
              {zh ? k.zh : k.en}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder={zh ? '想听什么主题？例如：在市场买东西（可留空）' : 'Topic, e.g. shopping at a market (optional)'}
            className="min-h-[44px] flex-1 rounded-xl border border-[var(--color-one-border)] bg-transparent px-3.5 text-sm text-[color:var(--color-one-text)] outline-none focus:border-sky-500"
          />
          <button
            type="button"
            disabled={generating}
            onClick={() => void generate()}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-4 text-sm font-medium text-white transition hover:bg-sky-500 disabled:opacity-60 cursor-pointer"
          >
            {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {generating ? (zh ? '生成中…' : 'Generating…') : zh ? '生成材料' : 'Generate'}
          </button>
        </div>
      </section>

      {/* 材料列表 */}
      <section aria-label={zh ? '听力材料' : 'Materials'}>
        <h3 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-[color:var(--color-one-text)]">
          <Headphones className="h-4 w-4 text-sky-600 dark:text-cyan-300" />
          {zh ? '听力材料' : 'Materials'}
          <span className="text-xs font-normal tabular-nums text-[color:var(--color-one-text-dim)]">{materials.length}</span>
        </h3>
        {loading ? (
          <div className="flex items-center py-8 text-sm text-[color:var(--color-one-text-muted)]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            {zh ? '加载中…' : 'Loading…'}
          </div>
        ) : materials.length === 0 ? (
          <p className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5 text-sm text-[color:var(--color-one-text-muted)]">
            {zh ? '还没有听力材料，先在上面生成一篇。' : 'No materials yet. Generate one above.'}
          </p>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {materials.map((m) => {
              const isActive = active?.id === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setActive(m)}
                  className={`min-h-[44px] shrink-0 rounded-xl border px-3.5 text-left text-xs font-medium transition cursor-pointer ${
                    isActive
                      ? 'border-sky-500 bg-sky-600 text-white'
                      : 'border-[var(--color-one-border)] bg-[var(--color-one-surface)] text-[color:var(--color-one-text)] hover:border-sky-400/50'
                  }`}
                >
                  <span className="block max-w-[180px] truncate">{m.title}</span>
                  <span className={`mt-0.5 block text-[11px] ${isActive ? 'text-sky-100' : 'text-[color:var(--color-one-text-dim)]'}`}>
                    {m.sentences.length} {zh ? '句' : 'sentences'}
                    {m.createdAt && ` · ${formatDateTime(m.createdAt)}`}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 播放器 + 逐句 + 听写 */}
      {active && (
        <section className="space-y-4" aria-label={active.title}>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={togglePlayAll}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-sky-600 px-4 text-xs font-semibold text-white transition hover:bg-sky-500 cursor-pointer"
              >
                {playingAll ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                <span>{playingAll ? (zh ? '暂停连播' : 'Pause') : zh ? '整篇听' : 'Play all'}</span>
              </button>
              <div className="inline-flex items-center rounded-xl border border-[var(--color-one-border)] p-0.5 text-[11px]">
                {SPEED_OPTIONS.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => {
                      setSpeed(o.id);
                      saveTutorSpeed(o.id);
                    }}
                    className={`rounded-lg px-2.5 py-1.5 font-medium transition cursor-pointer ${
                      speed === o.id
                        ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                        : 'text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                    }`}
                  >
                    {zh ? o.labelZh : o.labelEn}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setLoopSentence((v) => !v)}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition cursor-pointer ${
                  loopSentence
                    ? 'border-sky-500 bg-sky-500/15 text-sky-600 dark:text-sky-300'
                    : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                }`}
                aria-pressed={loopSentence}
              >
                <Repeat className="h-3.5 w-3.5" />
                <span>{zh ? '单句循环' : 'Loop'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowSubtitles((v) => !v)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--color-one-border)] px-3 text-xs font-medium text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)] cursor-pointer"
                aria-pressed={showSubtitles}
              >
                {showSubtitles ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                <span>{zh ? '字幕' : 'Subtitles'}</span>
              </button>
            </div>
            <span className="text-xs tabular-nums text-[color:var(--color-one-text-dim)]">
              {zh ? `第 ${activeIdx + 1} / ${active.sentences.length} 句` : `${activeIdx + 1} / ${active.sentences.length}`}
            </span>
          </div>

          <div className="space-y-3">
            {active.sentences.map((s, i) => {
              const isPlayingThis = speakingIdx === i;
              const isSelected = i === activeIdx;
              return (
                <div
                  key={`${active.id}-${i}`}
                  className={`rounded-2xl border p-4 transition ${
                    isSelected ? 'border-sky-500/60 bg-[var(--color-one-surface)]' : 'border-[var(--color-one-border)] bg-[var(--color-one-surface)]'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => (isPlayingThis ? stopAudio() : speakSentenceAt(i, false))}
                      aria-label={zh ? `播放第 ${i + 1} 句` : `Play sentence ${i + 1}`}
                      className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition cursor-pointer ${
                        isPlayingThis
                          ? 'border-sky-500 bg-sky-600 text-white'
                          : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:border-sky-400/60 hover:text-[color:var(--color-one-text)]'
                      }`}
                    >
                      {isPlayingThis ? <Pause className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      {showSubtitles ? (
                        <>
                          <p dir={tp.dir} lang={tp.lang} className={`${tp.className} text-[17px] text-[color:var(--color-one-text)]`} style={tp.style}>
                            {s.text}
                          </p>
                          {s.transliteration && <p className="mt-1 text-xs italic text-[color:var(--color-one-text-dim)]">{s.transliteration}</p>}
                          {s.translation && <p className="mt-1 text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">{s.translation}</p>}
                        </>
                      ) : (
                        <p className="text-sm text-[color:var(--color-one-text-dim)]">
                          {zh ? `第 ${i + 1} 句（字幕已隐藏，先听再写）` : `Sentence ${i + 1} (subtitles hidden)`}
                        </p>
                      )}
                      <input
                        type="text"
                        value={dictation[String(i)] || ''}
                        onChange={(e) => setDictation((prev) => ({ ...prev, [String(i)]: e.target.value }))}
                        onFocus={() => setActiveIdx(i)}
                        placeholder={zh ? '听写：把这句写下来' : 'Dictation: write what you hear'}
                        className="mt-3 min-h-[44px] w-full rounded-xl border border-[var(--color-one-border)] bg-transparent px-3.5 text-sm text-[color:var(--color-one-text)] outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitDictation()}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-sky-600 px-5 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:opacity-60 cursor-pointer sm:w-auto"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            {submitting ? (zh ? '批改中…' : 'Grading…') : zh ? '交听写看评分' : 'Submit dictation'}
          </button>

          {dictResult && (
            <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5" aria-label={zh ? '听写评分' : 'Dictation result'}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-[color:var(--color-one-text)]">{zh ? '听写评分' : 'Score'}</h3>
                <span className="text-2xl font-semibold tabular-nums text-sky-600 dark:text-sky-400">{dictResult.score}</span>
              </div>
              {dictResult.feedback && (
                <p className="mt-2 text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">{dictResult.feedback}</p>
              )}
              {(dictResult.errors?.length ?? 0) > 0 && (
                <div className="mt-4 space-y-2.5">
                  <p className="text-xs text-[color:var(--color-one-text-dim)]">{zh ? '错误分析' : 'Error analysis'}</p>
                  {dictResult.errors!.map((e, i) => (
                    <div key={i} className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 p-3.5">
                      <p className="flex items-start gap-1.5 text-sm text-red-600 dark:text-red-300">
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{zh ? '你写的：' : 'You wrote: '}{e.got || (zh ? '（没写）' : '(blank)')}</span>
                      </p>
                      <p className="mt-1 flex items-start gap-1.5 text-sm text-emerald-600 dark:text-emerald-300">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                        <span dir={tp.dir} lang={tp.lang} className={tp.className} style={tp.style}>
                          {e.expected}
                        </span>
                      </p>
                      {e.explanation && (
                        <p className="mt-1.5 text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">{e.explanation}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export default ListeningCenter;
