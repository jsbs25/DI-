import React, { useCallback, useEffect, useRef, useState } from 'react';
import { speakExpressively } from '../../utils/expressiveSpeech.ts';
import {
  BookOpen,
  BookmarkPlus,
  Check,
  History,
  Loader2,
  Search,
  Volume2,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { oneCoreBus } from '../../core/unifiedCore.ts';
import { addCardToGlobalSrsDeck, type FlashcardLang } from './SmartSrsFlashcards.tsx';

export interface DictionarySense {
  partOfSpeech: string;
  cefr?: string;
  guideword?: string;
  definitionEn: string;
  definitionZh?: string;
  examples: Array<{ en: string; zh?: string }>;
}

export interface DictionaryEntry {
  word: string;
  lemma: string;
  language: 'en' | 'ar' | 'zh' | 'other';
  cefrLevel?: string;
  ukPhonetic?: string;
  usPhonetic?: string;
  reading?: string;
  ukAudioUrl?: string;
  usAudioUrl?: string;
  audioUrl?: string;
  wordForms: string[];
  root?: string;
  etymology?: string;
  usageNote?: string;
  contextMeaning?: string;
  senses: DictionarySense[];
  collocations: Array<{ phrase: string; zh?: string }>;
  synonyms: string[];
  antonyms: string[];
  related: string[];
  sources: string[];
}

const HISTORY_KEY = 'earth_one_dict_history_v1';

const FEATURED_WORDS = [
  { word: 'serendipity', tag: 'C2 · 英语' },
  { word: 'resilient', tag: 'B2 · 英语' },
  { word: 'articulate', tag: 'C1 · 英语' },
  { word: 'eloquence', tag: 'C1 · 英语' },
  { word: 'حكمة', tag: '阿拉伯语 · 智慧' },
  { word: 'معرفة', tag: '阿拉伯语 · 知识' },
];

export const AuthoritativeDictionaryStudio: React.FC<{ lang: Language }> = ({ lang }) => {
  const isZh = lang === 'zh';
  const [query, setQuery] = useState('serendipity');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [entry, setEntry] = useState<DictionaryEntry | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedWord, setSavedWord] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<{ tone: 'success' | 'info' | 'warning'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
    } catch {
      return [];
    }
  });
  const wrapRef = useRef<HTMLDivElement>(null);

  const lookupWord = useCallback(async (rawTerm: string) => {
    const term = rawTerm.trim();
    if (!term) return;
    setQuery(term);
    setShowSuggestions(false);
    setLoading(true);
    setError(null);
    setSavedWord(null);
    setSaveFeedback(null);
    try {
      const res = await fetch(`/api/dictionary/lookup?word=${encodeURIComponent(term)}`);
      const data = await res.json();
      if (!res.ok || !data?.success || !data.entry) {
        throw new Error(data?.error || (isZh ? '词典查询失败，请重试。' : 'Lookup failed.'));
      }
      setEntry(data.entry as DictionaryEntry);
      setHistory((prev) => {
        const next = [term, ...prev.filter((w) => w.toLowerCase() !== term.toLowerCase())].slice(0, 12);
        try {
          localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
        } catch {}
        return next;
      });
    } catch (err: any) {
      setError(err?.message || (isZh ? '词典暂时无法连接，请稍后重试。' : 'Dictionary unavailable.'));
    } finally {
      setLoading(false);
    }
  }, [isZh]);

  // Initial load for immediate live dictionary richness
  useEffect(() => {
    void lookupWord('serendipity');
  }, [lookupWord]);

  // Instant autocomplete for English inputs
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || trimmed.length < 2 || !/^[a-zA-Z'-]+$/.test(trimmed)) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/dictionary/suggest?q=${encodeURIComponent(trimmed)}`);
        const data = await res.json();
        if (data?.success && Array.isArray(data.suggestions)) {
          setSuggestions(data.suggestions);
        }
      } catch {
        setSuggestions([]);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const onOutside = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('pointerdown', onOutside);
    return () => document.removeEventListener('pointerdown', onOutside);
  }, []);

  const playPronunciation = (text: string, audioUrl?: string, accent: 'en-GB' | 'en-US' | 'ar-SA' = 'en-US') => {
    const fallbackSpeak = () => {
      void speakExpressively({
        text,
        lang: accent.startsWith('ar') ? 'ar' : 'en',
        module: 'language',
        emotion: 'warm_tutor',
        rate: 0.96,
      });
    };
    if (audioUrl) {
      try {
        const audio = new Audio(audioUrl);
        audio.onerror = () => fallbackSpeak();
        void audio.play().catch(() => fallbackSpeak());
        return;
      } catch {}
    }
    fallbackSpeak();
  };

  const saveToVocabBank = async () => {
    if (!entry || saving) return;
    setSaving(true);
    setSaveFeedback(null);
    const topSense = entry.senses[0];
    const meaning = [topSense?.definitionZh, topSense?.definitionEn].filter(Boolean).join(' · ') || entry.word;
    const example = topSense?.examples?.[0]
      ? `${topSense.examples[0].en}${topSense.examples[0].zh ? ` — ${topSense.examples[0].zh}` : ''}`
      : '';
    const cardLang: FlashcardLang =
      entry.language === 'ar' ? 'ar' : entry.language === 'zh' ? 'zh' : 'en';

    // Always capture locally first so guests/offline users never lose saved words
    oneCoreBus.emit('one:vocab:captured', {
      word: entry.word,
      meaning,
      root: entry.root || undefined,
      sourceModule: 'arabic-learning',
    });
    addCardToGlobalSrsDeck({
      front: entry.word,
      phonetic: entry.usPhonetic || entry.ukPhonetic || entry.reading || undefined,
      back: meaning,
      example: example || undefined,
      lang: cardLang,
      source: 'custom',
      bookTitle: isZh ? '权威双解词典' : 'Cambridge Bilingual Dictionary',
    });

    try {
      const res = await fetch('/api/library/vocabulary', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          word: entry.word,
          lemma: entry.lemma,
          reading: entry.usPhonetic || entry.ukPhonetic || entry.reading || '',
          partOfSpeech: topSense?.partOfSpeech || '',
          meaning,
          usage: entry.usageNote || entry.collocations.map((c) => c.phrase).slice(0, 3).join(' / '),
          example,
          bookTitle: isZh ? '权威双解词典' : 'Cambridge Bilingual Dictionary',
        }),
      });
      setSavedWord(entry.word);
      if (res.ok) {
        setSaveFeedback({
          tone: 'success',
          text: isZh
            ? '已同步到云端生词本、生词收件箱与 FSRS 记忆卡。'
            : 'Saved to your account vocabulary bank, Vocab Inbox, and FSRS deck.',
        });
      } else if (res.status === 401) {
        setSaveFeedback({
          tone: 'info',
          text: isZh
            ? '当前为访客模式：已安全保存到本地生词箱与 FSRS 记忆卡，登录后自动同步云端。'
            : 'Guest mode: saved locally to Vocab Inbox & FSRS flashcards. Sign in to sync to cloud.',
        });
      } else {
        setSaveFeedback({
          tone: 'warning',
          text: isZh
            ? `云端生词本暂未写入（${res.status}），但已为您保存到本地生词箱与 FSRS 记忆卡。`
            : `Cloud save returned ${res.status}, but the word is safely stored in your local Vocab Inbox & FSRS deck.`,
        });
      }
    } catch {
      setSavedWord(entry.word);
      setSaveFeedback({
        tone: 'warning',
        text: isZh
          ? '网络暂时离线：已保存到本地生词箱与 FSRS 记忆卡，联网后可继续同步。'
          : 'Offline: saved locally to Vocab Inbox & FSRS flashcards.',
      });
    } finally {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('earthone-srs-updated'));
      }
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Search Bar Section */}
      <section className="rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="atelier-mono text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--accent-brass)]">
              {isZh ? '权威双语词典 · 多语词源检索' : 'AUTHORITATIVE BILINGUAL DICTIONARY'}
            </p>
            <h2 className="atelier-serif-zh mt-1.5 text-xl font-medium text-[var(--ink-primary)]">
              {isZh ? '权威英汉 / 阿汉双解词典（剑桥标准）' : 'Authoritative Cambridge-Standard Dictionary'}
            </h2>
            <p className="mt-1 text-xs text-[var(--ink-stone)]">
              {isZh
                ? '英美发音、CEFR 分级、词形变化、搭配、双语例句和词源，查完可一键收入生词本。'
                : 'Live UK/US audio phonetics, CEFR levels, word forms, collocations, bilingual examples, and etymology.'}
            </p>
          </div>
        </div>

        <div ref={wrapRef} className="relative mt-4">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-archive)]" />
              <input
                type="text"
                value={query}
                onFocus={() => setShowSuggestions(true)}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setShowSuggestions(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void lookupWord(query);
                }}
                placeholder={isZh ? '输入英文单词、短语或阿拉伯语词汇（如 serendipity、eloquent、حكمة）…' : 'Search any English or Arabic word…'}
                className="w-full rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] py-2.5 pl-10 pr-10 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:border-[var(--accent-brass)] focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setSuggestions([]);
                  }}
                  aria-label="Clear"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--ink-archive)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => void lookupWord(query)}
              disabled={loading || !query.trim()}
              className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[6px] bg-[var(--accent-brass)] px-5 text-xs font-medium text-[var(--i2-on-brand)] transition hover:bg-[var(--accent-brass-hover)] disabled:opacity-45"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              <span>{isZh ? '查词' : 'Lookup'}</span>
            </button>
          </div>

          {showSuggestions && suggestions.length > 0 && (
            <div className="atelier-popover absolute left-0 right-0 top-[calc(100%+6px)] z-30 rounded-[6px] p-1">
              {suggestions.map((sug) => (
                <button
                  key={sug}
                  type="button"
                  onClick={() => void lookupWord(sug)}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-[4px] px-3 py-2 text-left text-xs text-[var(--ink-primary)] hover:bg-[var(--bg-console)]"
                >
                  <Search className="h-3.5 w-3.5 text-[var(--ink-archive)]" />
                  <span>{sug}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Quick featured chips & recent history */}
        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-[var(--ink-archive)]">
            {isZh ? '精选词条' : 'Featured'}
          </span>
          {FEATURED_WORDS.map((item) => (
            <button
              key={item.word}
              type="button"
              onClick={() => void lookupWord(item.word)}
              className="cursor-pointer rounded-[4px] border border-[var(--hairline)] bg-[var(--bg-console)] px-2.5 py-1 text-xs text-[var(--ink-primary)] transition hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)]"
            >
              <span className="font-medium">{item.word}</span>
              <span className="ml-1.5 text-[10px] text-[var(--ink-archive)]">{item.tag}</span>
            </button>
          ))}
        </div>

        {history.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-archive)]">
              <History className="h-3 w-3" />
              {isZh ? '最近查询' : 'Recent'}
            </span>
            {history.slice(0, 8).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => void lookupWord(w)}
                className="cursor-pointer rounded-[4px] px-2 py-0.5 text-[11px] text-[var(--ink-stone)] hover:bg-[var(--bg-console)] hover:text-[var(--ink-primary)]"
              >
                {w}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Error / Loading / Rich Dictionary Entry */}
      {error && (
        <div className="rounded-[6px] border border-[var(--accent-vermilion)]/35 bg-[var(--accent-vermilion-soft)] px-4 py-3 text-xs text-[var(--accent-vermilion)]">
          {error}
        </div>
      )}

      {loading && (
        <div className="rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)] flex items-center justify-center gap-2.5 py-14 text-sm text-[var(--ink-stone)]">
          <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brass)]" />
          <span>{isZh ? `正在查询权威词典「${query}」…` : `Looking up "${query}"…`}</span>
        </div>
      )}

      {!loading && entry && (
        <article className="rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)] overflow-hidden">
          {/* Headword & Phonetics Banner */}
          <div className="border-b border-[var(--hairline)] bg-[var(--bg-console)]/65 p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3
                    dir={entry.language === 'ar' ? 'rtl' : 'ltr'}
                    className={`font-medium tracking-tight text-[var(--ink-primary)] ${
                      entry.language === 'ar' ? 'atelier-arabic text-4xl' : 'atelier-serif text-3xl'
                    }`}
                  >
                    {entry.word}
                  </h3>
                  {entry.cefrLevel && (
                    <span className="atelier-mono rounded-[4px] border border-[var(--accent-brass)]/40 bg-[var(--accent-brass-soft)] px-2 py-0.5 text-[11px] font-medium tracking-wider text-[var(--accent-brass)]">
                      CEFR {entry.cefrLevel}
                    </span>
                  )}
                  {entry.root && (
                    <span className="rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-2 py-0.5 text-xs text-[var(--ink-stone)]">
                      {isZh ? `词根 ${entry.root}` : `Root ${entry.root}`}
                    </span>
                  )}
                </div>

                {/* UK / US Pronunciation Controls */}
                <div className="mt-3 flex flex-wrap items-center gap-2.5">
                  {entry.language === 'en' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => playPronunciation(entry.word, entry.ukAudioUrl || entry.audioUrl, 'en-GB')}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--ink-primary)] transition hover:border-[var(--accent-brass)]"
                      >
                        <Volume2 className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                        <span className="atelier-mono font-medium">UK</span>
                        <span className="font-mono text-[var(--ink-stone)]">{entry.ukPhonetic || entry.reading || '/.../'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => playPronunciation(entry.word, entry.usAudioUrl || entry.audioUrl, 'en-US')}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--ink-primary)] transition hover:border-[var(--accent-brass)]"
                      >
                        <Volume2 className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                        <span className="atelier-mono font-medium">US</span>
                        <span className="font-mono text-[var(--ink-stone)]">{entry.usPhonetic || entry.reading || '/.../'}</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => playPronunciation(entry.word, undefined, entry.language === 'ar' ? 'ar-SA' : 'en-US')}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--ink-primary)] transition hover:border-[var(--accent-brass)]"
                    >
                      <Volume2 className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                      <span>{entry.reading || (isZh ? '朗读发音' : 'Listen')}</span>
                    </button>
                  )}
                </div>

                {entry.wordForms.length > 0 && (
                  <p className="mt-2.5 text-xs text-[var(--ink-stone)]">
                    <span className="font-medium text-[var(--ink-archive)]">{isZh ? '词形变化：' : 'Word forms: '}</span>
                    {entry.wordForms.join(' · ')}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => void saveToVocabBank()}
                disabled={saving}
                className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[4px] px-3.5 text-xs font-medium transition ${
                  savedWord === entry.word
                    ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)]'
                    : 'border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)]'
                }`}
              >
                {savedWord === entry.word ? <Check className="h-3.5 w-3.5" /> : <BookmarkPlus className="h-3.5 w-3.5" />}
                <span>{savedWord === entry.word ? (isZh ? '已加入生词本' : 'Saved') : isZh ? '收入个人生词本' : 'Save Word'}</span>
              </button>
            </div>
            {saveFeedback && (
              <p
                role="status"
                className={`mt-3 rounded-[4px] border px-3 py-2 text-xs ${
                  saveFeedback.tone === 'success'
                    ? 'border-[var(--accent-brass)]/40 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                    : saveFeedback.tone === 'info'
                      ? 'border-[var(--hairline-strong)] bg-[var(--bg-elevated)] text-[var(--ink-stone)]'
                      : 'border-[var(--accent-vermilion)]/35 bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)]'
                }`}
              >
                {saveFeedback.text}
              </p>
            )}
          </div>

          {/* Senses + Side Info Grid */}
          <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[1.45fr_0.85fr]">
            {/* Left: Numbered Cambridge-Style Bilingual Senses */}
            <div className="space-y-4">
              <div className="atelier-mono flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--ink-archive)]">
                <BookOpen className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                <span>{isZh ? '双解义项与地道例句' : 'Bilingual Definitions & Examples'}</span>
              </div>

              {entry.senses.length > 0 ? (
                <ol className="divide-y divide-[var(--hairline)] border-t border-[var(--hairline)]">
                  {entry.senses.map((sense, idx) => (
                    <li
                      key={idx}
                      className="py-4 first:pt-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="atelier-mono inline-flex h-5 w-5 items-center justify-center rounded-[4px] bg-[var(--accent-brass-soft)] text-[11px] font-medium text-[var(--accent-brass)]">
                          {idx + 1}
                        </span>
                        <span className="rounded-[4px] bg-[var(--bg-console)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--accent-brass)]">
                          {sense.partOfSpeech}
                        </span>
                        {sense.cefr && (
                          <span className="atelier-mono rounded-[4px] border border-[var(--hairline-strong)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-stone)]">
                            {sense.cefr}
                          </span>
                        )}
                        {sense.guideword && (
                          <span className="text-xs font-medium text-[var(--ink-primary)]">
                            【{sense.guideword}】
                          </span>
                        )}
                      </div>

                      {sense.definitionZh && (
                        <p className="mt-2.5 text-[15px] font-medium leading-relaxed text-[var(--ink-primary)]">
                          {sense.definitionZh}
                        </p>
                      )}
                      {sense.definitionEn && (
                        <p className="mt-1 text-xs leading-relaxed text-[var(--ink-stone)]">
                          {sense.definitionEn}
                        </p>
                      )}

                      {sense.examples.length > 0 && (
                        <div className="mt-3 space-y-2 border-l border-[var(--accent-brass)]/45 pl-3">
                          {sense.examples.map((ex, exIdx) => (
                            <div key={exIdx} className="group flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p
                                  dir={entry.language === 'ar' ? 'rtl' : 'ltr'}
                                  className="text-xs leading-relaxed text-[var(--ink-primary)]"
                                >
                                  {ex.en}
                                </p>
                                {ex.zh && (
                                  <p className="mt-0.5 text-[11px] text-[var(--ink-stone)]">
                                    {ex.zh}
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  playPronunciation(
                                    ex.en,
                                    undefined,
                                    entry.language === 'ar' ? 'ar-SA' : 'en-US'
                                  )
                                }
                                title={isZh ? '朗读例句' : 'Listen to example'}
                                className="shrink-0 cursor-pointer rounded-[4px] p-1 text-[var(--ink-archive)] hover:bg-[var(--bg-console)] hover:text-[var(--accent-brass)]"
                              >
                                <Volume2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-xs text-[var(--ink-stone)]">
                  {isZh ? '未找到精确释义，请检查拼写后重试。' : 'No definitions found.'}
                </p>
              )}
            </div>

            {/* Right: Collocations, Usage Note, Etymology, Synonyms/Antonyms */}
            <div className="space-y-4">
              {entry.collocations.length > 0 && (
                <div className="rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-console)] p-4">
                  <h4 className="atelier-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--accent-brass)]">
                    {isZh ? '高频搭配 Collocations' : 'Collocations'}
                  </h4>
                  <ul className="mt-2.5 divide-y divide-[var(--hairline)] text-xs">
                    {entry.collocations.map((col, idx) => (
                      <li key={idx} className="flex items-start justify-between gap-2 py-2 first:pt-0 last:pb-0">
                        <span className="font-medium text-[var(--ink-primary)]">{col.phrase}</span>
                        {col.zh && <span className="shrink-0 text-[var(--ink-stone)]">{col.zh}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {entry.usageNote && (
                <div className="rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-console)] p-4">
                  <h4 className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-primary)]">
                    <BookOpen className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                    <span>{isZh ? '用法与语域辨析' : 'Usage Note'}</span>
                  </h4>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--ink-stone)]">
                    {entry.usageNote}
                  </p>
                </div>
              )}

              {entry.etymology && (
                <div className="rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-console)] p-4">
                  <h4 className="text-xs font-medium text-[var(--ink-primary)]">
                    {isZh ? '词源解析 Etymology' : 'Etymology'}
                  </h4>
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-stone)]">
                    {entry.etymology}
                  </p>
                </div>
              )}

              {(entry.synonyms.length > 0 || entry.antonyms.length > 0 || entry.related.length > 0) && (
                <div className="rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-console)] p-4 space-y-3">
                  {entry.synonyms.length > 0 && (
                    <div>
                      <p className="text-[11px] font-medium text-[var(--ink-archive)]">
                        {isZh ? '近义词 Synonyms' : 'Synonyms'}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {entry.synonyms.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => void lookupWord(s)}
                            className="cursor-pointer rounded-[4px] border border-[var(--hairline)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--ink-primary)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)]"
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {entry.antonyms.length > 0 && (
                    <div>
                      <p className="text-[11px] font-medium text-[var(--ink-archive)]">
                        {isZh ? '反义词 Antonyms' : 'Antonyms'}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {entry.antonyms.map((a) => (
                          <button
                            key={a}
                            type="button"
                            onClick={() => void lookupWord(a)}
                            className="cursor-pointer rounded-[4px] border border-[var(--hairline)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--ink-stone)] hover:border-[var(--accent-vermilion)] hover:text-[var(--accent-vermilion)]"
                          >
                            {a}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {entry.related.length > 0 && (
                    <div>
                      <p className="text-[11px] font-medium text-[var(--ink-archive)]">
                        {isZh ? '联想拓展词汇' : 'Related Terms'}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {entry.related.map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => void lookupWord(r)}
                            className="cursor-pointer rounded-[4px] border border-[var(--hairline)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--ink-stone)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)]"
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </article>
      )}
    </div>
  );
};
