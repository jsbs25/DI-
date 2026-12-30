import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { speakExpressively } from '../../utils/expressiveSpeech.ts';
import {
  BookOpen,
  Check,
  CheckCircle2,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { languageIntelApi, type FsrsPreview, type VocabCard as ServerVocabCard } from './intel/api.ts';

export type FlashcardLang = 'ar' | 'en' | 'es' | 'fr' | 'ja' | 'ko' | 'zh' | 'de' | 'ru' | 'it';

const SUPPORTED_FLASHCARD_LANGS: readonly FlashcardLang[] = [
  'ar',
  'en',
  'es',
  'fr',
  'ja',
  'ko',
  'zh',
  'de',
  'ru',
  'it',
] as const;

const FLASHCARD_LANG_LABELS: Record<FlashcardLang, string> = {
  ar: 'العربية 阿拉伯语',
  en: 'English 英语',
  es: 'Español 西班牙语',
  fr: 'Français 法语',
  ja: '日本語 日语',
  ko: '한국어 韩语',
  zh: '中文',
  de: 'Deutsch 德语',
  ru: 'Русский 俄语',
  it: 'Italiano 意大利语',
};

const FLASHCARD_LANG_SHORT: Record<FlashcardLang, string> = {
  ar: 'العربية',
  en: 'English',
  es: 'Español',
  fr: 'Français',
  ja: '日本語',
  ko: '한국어',
  zh: '中文',
  de: 'Deutsch',
  ru: 'Русский',
  it: 'Italiano',
};

export interface SrsFlashcard {
  id: string;
  front: string;
  phonetic?: string;
  back: string;
  example?: string;
  lang: FlashcardLang;
  source: 'starter' | 'library' | 'custom' | 'server';
  bookTitle?: string;
  // SM-2 state
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  dueAt: number;
  lastReviewedAt?: number;
  /** Round 1B：服务端 FSRS 四档间隔预览（服务端卡才有；按钮标签优先用它） */
  preview?: FsrsPreview | null;
}

type SrsRating = 'again' | 'hard' | 'good' | 'easy';

const SRS_STORAGE_KEY = 'earth_one_srs_flashcards_v1';
const SRS_DAILY_STATS_KEY = 'earth_one_srs_daily_v1';
/** 第 4 批双生词合并：登录后以服务端 SRS 为准，localStorage 降级为缓存/访客本地卡组 */
const SRS_MIGRATED_KEY = 'earth_one_srs_migrated_v1';
const SRS_PENDING_REVIEWS_KEY = 'earth_one_srs_pending_reviews_v1';
const RATING_TO_QUALITY: Record<SrsRating, number> = { again: 1, hard: 3, good: 4, easy: 5 };

function isServerCard(card: SrsFlashcard): boolean {
  return card.id.startsWith('voc_');
}

function mapServerCard(c: ServerVocabCard): SrsFlashcard {
  const rawLang = String((c as { targetLang?: string }).targetLang || (c as { lang?: string }).lang || 'en')
    .toLowerCase()
    .split('-')[0];
  const lang: FlashcardLang = (SUPPORTED_FLASHCARD_LANGS as readonly string[]).includes(rawLang)
    ? (rawLang as FlashcardLang)
    : 'en';
  const ex0 = Array.isArray(c.examples) ? c.examples[0] : undefined;
  const example =
    typeof ex0 === 'string'
      ? ex0
      : ex0 && typeof ex0 === 'object'
        ? String((ex0 as { targetText?: string; target?: string }).targetText || (ex0 as { target?: string }).target || '')
        : '';
  const dueMs = c.dueAt ? Date.parse(c.dueAt) : NaN;
  return {
    id: c.id,
    front: c.word,
    phonetic: c.pronunciation || undefined,
    back: c.definition || '（释义待补）',
    example: example || undefined,
    lang,
    source: 'server',
    repetitions: c.repetitions ?? 0,
    intervalDays: c.intervalDays ?? 0,
    easeFactor: c.easeFactor ?? 2.5,
    dueAt: Number.isFinite(dueMs) ? dueMs : Date.now(),
    lastReviewedAt: c.lastReviewedAt ? Date.parse(c.lastReviewedAt) || undefined : undefined,
    preview: c.preview ?? null,
  };
}

function starterFlashcards(): SrsFlashcard[] {
  const now = Date.now();
  return STARTER_CARDS.map((c) => ({
    ...c,
    repetitions: 0,
    intervalDays: 0,
    easeFactor: 2.5,
    dueAt: now,
  }));
}

function loadPendingReviews(): Array<{ cardId: string; quality: number }> {
  try {
    const raw = window.localStorage.getItem(SRS_PENDING_REVIEWS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((p) => p && typeof p.cardId === 'string') : [];
  } catch {
    return [];
  }
}

function queuePendingReview(cardId: string, quality: number): void {
  try {
    const list = loadPendingReviews();
    list.push({ cardId, quality });
    window.localStorage.setItem(SRS_PENDING_REVIEWS_KEY, JSON.stringify(list.slice(-200)));
  } catch {}
}

const STARTER_CARDS: Array<Omit<SrsFlashcard, 'repetitions' | 'intervalDays' | 'easeFactor' | 'dueAt'>> = [
  {
    id: 'starter_en_1',
    front: 'articulate',
    phonetic: '/ɑːrˈtɪk.jə.lət/',
    back: 'v. 清晰地表达；adj. 善于表达的，口齿伶俐的',
    example: 'She was able to articulate her vision with remarkable clarity.',
    lang: 'en',
    source: 'starter',
  },
  {
    id: 'starter_en_2',
    front: 'resilient',
    phonetic: '/rɪˈzɪl.jənt/',
    back: 'adj. 有韧性的，能迅速复原的',
    example: 'Small teams often prove remarkably resilient under pressure.',
    lang: 'en',
    source: 'starter',
  },
  {
    id: 'starter_en_3',
    front: 'nuance',
    phonetic: '/ˈnjuː.ɑːns/',
    back: 'n. 细微差别，微妙的语义或情感层次',
    example: 'A skilled translator preserves the cultural nuance of the original text.',
    lang: 'en',
    source: 'starter',
  },
  {
    id: 'starter_en_4',
    front: 'ubiquitous',
    phonetic: '/juːˈbɪk.wɪ.təs/',
    back: 'adj. 无处不在的，随处可见的',
    example: 'Smartphones have become ubiquitous in modern daily life.',
    lang: 'en',
    source: 'starter',
  },
  {
    id: 'starter_en_5',
    front: 'pragmatic',
    phonetic: '/præɡˈmæt.ɪk/',
    back: 'adj. 务实的，注重实效的',
    example: 'We need a pragmatic approach that works within our current timeline.',
    lang: 'en',
    source: 'starter',
  },
  {
    id: 'starter_ar_1',
    front: 'السَّلَامُ عَلَيْكُمْ',
    phonetic: 'as-salāmu ʿalaykum',
    back: '愿和平降临于你（阿拉伯语最通用的礼貌问候）',
    example: 'السَّلَامُ عَلَيْكُمْ وَرَحْمَةُ اللهِ وَبَرَكَاتُهُ',
    lang: 'ar',
    source: 'starter',
  },
  {
    id: 'starter_ar_2',
    front: 'المَعْرِفَةُ',
    phonetic: 'al-maʿrifa',
    back: 'n. 知识，学识，认知',
    example: 'المَعْرِفَةُ نُورٌ يُضِيءُ الطَّرِيقَ — 知识是照亮前路的光芒。',
    lang: 'ar',
    source: 'starter',
  },
  {
    id: 'starter_ar_3',
    front: 'تَعَلَّمَ',
    phonetic: 'taʿallama',
    back: 'v. 学习，研习（第五式动词，词根 ع-ل-م）',
    example: 'أُحِبُّ أَنْ أَتَعَلَّمَ لُغَاتٍ جَدِيدَةً — 我喜欢学习新语言。',
    lang: 'ar',
    source: 'starter',
  },
  {
    id: 'starter_ar_4',
    front: 'بِالتَّأْكِيدِ',
    phonetic: 'bi-t-taʾkīd',
    back: 'adv. 当然，毫无疑问',
    example: 'هَلْ يُمْكِنُكَ مُسَاعَدَتِي؟ — بِالتَّأْكِيدِ!',
    lang: 'ar',
    source: 'starter',
  },
];

function detectLang(text: string): FlashcardLang {
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  if (/[\u3040-\u30FF]/.test(text)) return 'ja';
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(text)) return 'ko';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh';
  if (/[\u0400-\u04FF]/.test(text)) return 'ru';
  return 'en';
}

function scheduleSm2(card: SrsFlashcard, rating: SrsRating, now: number): SrsFlashcard {
  const dayMs = 24 * 60 * 60 * 1000;
  let { repetitions, intervalDays, easeFactor } = card;

  if (rating === 'again') {
    repetitions = 0;
    intervalDays = 0;
    easeFactor = Math.max(1.3, easeFactor - 0.2);
    return {
      ...card,
      repetitions,
      intervalDays,
      easeFactor,
      dueAt: now + 10 * 60 * 1000, // 10 minutes
      lastReviewedAt: now,
    };
  }

  if (rating === 'hard') {
    repetitions = Math.max(1, repetitions);
    intervalDays = intervalDays <= 0 ? 1 : Math.max(1, Math.round(intervalDays * 1.2));
    easeFactor = Math.max(1.3, easeFactor - 0.15);
  } else if (rating === 'good') {
    repetitions += 1;
    if (repetitions === 1) intervalDays = 1;
    else if (repetitions === 2) intervalDays = 4;
    else intervalDays = Math.max(2, Math.round(intervalDays * easeFactor));
  } else {
    // easy
    repetitions += 1;
    if (repetitions === 1) intervalDays = 4;
    else intervalDays = Math.max(4, Math.round(intervalDays * easeFactor * 1.3));
    easeFactor = Math.min(2.8, easeFactor + 0.15);
  }

  return {
    ...card,
    repetitions,
    intervalDays,
    easeFactor,
    dueAt: now + intervalDays * dayMs,
    lastReviewedAt: now,
  };
}

function previewIntervalLabel(card: SrsFlashcard, rating: SrsRating, isZh: boolean): string {
  // Round 1B：服务端卡优先用 FSRS 预览标签（与服务端调度一致）
  const serverLabel = card.preview?.[rating]?.label;
  if (serverLabel) {
    if (isZh) return serverLabel;
    const num = serverLabel.match(/[\d.]+/)?.[0] ?? '';
    if (serverLabel.includes('分钟')) return `${num}m`;
    if (serverLabel.includes('小时')) return `${num}h`;
    if (serverLabel.includes('天')) return `${num}d`;
    return serverLabel;
  }
  const next = scheduleSm2(card, rating, 0);
  if (next.intervalDays === 0) return isZh ? '10 分钟' : '10m';
  if (next.intervalDays === 1) return isZh ? '1 天' : '1d';
  return isZh ? `${next.intervalDays} 天` : `${next.intervalDays}d`;
}

function loadCards(): SrsFlashcard[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SRS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  const now = Date.now();
  return STARTER_CARDS.map((c) => ({
    ...c,
    repetitions: 0,
    intervalDays: 0,
    easeFactor: 2.5,
    dueAt: now,
  }));
}

function recordTodayReview(): number {
  if (typeof window === 'undefined') return 0;
  const day = new Date().toISOString().slice(0, 10);
  try {
    const raw = window.localStorage.getItem(SRS_DAILY_STATS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const nextCount = parsed?.day === day ? Number(parsed.count || 0) + 1 : 1;
    window.localStorage.setItem(SRS_DAILY_STATS_KEY, JSON.stringify({ day, count: nextCount }));
    window.dispatchEvent(new CustomEvent('earthone-srs-updated'));
    return nextCount;
  } catch {
    return 1;
  }
}

export function getTodaySrsStats(): { reviewedToday: number; dueCount: number; masteredCount: number; totalCount: number } {
  if (typeof window === 'undefined') {
    return { reviewedToday: 0, dueCount: 0, masteredCount: 0, totalCount: 0 };
  }
  const cards = loadCards();
  const now = Date.now();
  const day = new Date().toISOString().slice(0, 10);
  let reviewedToday = 0;
  try {
    const raw = window.localStorage.getItem(SRS_DAILY_STATS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed?.day === day) reviewedToday = Number(parsed.count || 0);
  } catch {}
  return {
    reviewedToday,
    dueCount: cards.filter((c) => c.dueAt <= now).length,
    masteredCount: cards.filter((c) => c.repetitions >= 2).length,
    totalCount: cards.length,
  };
}

export function addCardToGlobalSrsDeck(input: {
  front: string;
  phonetic?: string;
  back: string;
  example?: string;
  lang?: FlashcardLang;
  source?: 'library' | 'custom';
  bookTitle?: string;
}): boolean {
  if (typeof window === 'undefined' || !input.front.trim() || !input.back.trim()) return false;
  const existing = loadCards();
  const norm = input.front.trim().toLowerCase();
  if (existing.some((c) => c.front.trim().toLowerCase() === norm)) return false;
  const card: SrsFlashcard = {
    id: `card_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    front: input.front.trim(),
    phonetic: input.phonetic?.trim() || undefined,
    back: input.back.trim(),
    example: input.example?.trim() || undefined,
    lang: input.lang || detectLang(input.front),
    source: input.source || 'custom',
    bookTitle: input.bookTitle,
    repetitions: 0,
    intervalDays: 0,
    easeFactor: 2.5,
    dueAt: Date.now(),
  };
  try {
    window.localStorage.setItem(SRS_STORAGE_KEY, JSON.stringify([card, ...existing]));
    window.dispatchEvent(new CustomEvent('earthone-srs-updated'));
  } catch {
    return false;
  }
  // 第 4 批：已登录时同步存到服务端 SRS（失败不影响本地卡组，下次打开闪卡会迁移）
  void languageIntelApi
    .saveVocabulary({
      targetLang: card.lang,
      word: card.front,
      definition: card.back,
      pronunciation: card.phonetic,
      example: card.example,
    })
    .catch(() => {});
  return true;
}

export const SmartSrsFlashcards: React.FC<{ lang: Language }> = ({ lang }) => {
  const isZh = lang === 'zh';
  const [cards, setCards] = useState<SrsFlashcard[]>(loadCards);
  // server=已登录且服务端 SRS 已接管（本地为缓存）；local=访客/离线本地卡组
  const [serverMode, setServerMode] = useState<'unknown' | 'server' | 'local'>('unknown');
  const [deckFilter, setDeckFilter] = useState<'all' | 'due' | 'library' | FlashcardLang>('all');
  const [mode, setMode] = useState<'review' | 'browse'>('review');
  const [flipped, setFlipped] = useState(false);
  const [syncingLibrary, setSyncingLibrary] = useState(false);
  const [syncNotice, setSyncNotice] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newFront, setNewFront] = useState('');
  const [newPhonetic, setNewPhonetic] = useState('');
  const [newBack, setNewBack] = useState('');
  const [newExample, setNewExample] = useState('');
  const [newLang, setNewLang] = useState<FlashcardLang>('en');

  const lastWrittenCardsRef = React.useRef('');
  useEffect(() => {
    try {
      const json = JSON.stringify(cards);
      lastWrittenCardsRef.current = json;
      window.localStorage.setItem(SRS_STORAGE_KEY, json);
      window.dispatchEvent(new CustomEvent('earthone-srs-updated'));
    } catch {}
  }, [cards]);

  useEffect(() => {
    const onExternalUpdate = () => {
      // 自己刚写的内容不重复载入（防写入→事件→重载→再写入的死循环）
      try {
        const raw = window.localStorage.getItem(SRS_STORAGE_KEY) || '';
        if (raw && raw === lastWrittenCardsRef.current) return;
      } catch {}
      setCards(loadCards());
    };
    window.addEventListener('earthone-srs-updated', onExternalUpdate);
    return () => window.removeEventListener('earthone-srs-updated', onExternalUpdate);
  }, []);

  // 第 4 批：登录后服务端 SRS 接管。首次接管时把本地非示例卡迁移上服务端（带原释义），
  // 之后服务端为准、本地只作缓存；未登录/离线保持本地卡组（访客模式）。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const serverCards = await languageIntelApi.listVocabulary(undefined, 300);
        if (cancelled) return;
        // 重放离线期间排队的复习评分
        const pending = loadPendingReviews();
        if (pending.length > 0) {
          const remaining: Array<{ cardId: string; quality: number }> = [];
          for (const p of pending) {
            try {
              await languageIntelApi.reviewVocabulary({ cardId: p.cardId, quality: p.quality });
            } catch {
              remaining.push(p);
            }
          }
          try {
            window.localStorage.setItem(SRS_PENDING_REVIEWS_KEY, JSON.stringify(remaining));
          } catch {}
        }
        // 一次性迁移：本地卡（非示例）不在服务端的，带原释义上传
        let migrated = 0;
        try {
          if (!window.localStorage.getItem(SRS_MIGRATED_KEY)) {
            const onServer = new Set(serverCards.map((c) => `${String((c as { targetLang?: string }).targetLang || '')}:${c.word.trim().toLowerCase()}`));
            for (const local of loadCards()) {
              if (local.source === 'starter' || isServerCard(local)) continue;
              if (onServer.has(`${local.lang}:${local.front.trim().toLowerCase()}`)) continue;
              try {
                const saved = await languageIntelApi.saveVocabulary({
                  targetLang: local.lang,
                  word: local.front,
                  definition: local.back,
                  pronunciation: local.phonetic,
                  example: local.example,
                });
                serverCards.push(saved);
                migrated += 1;
              } catch {}
            }
            window.localStorage.setItem(SRS_MIGRATED_KEY, '1');
          }
        } catch {}
        if (cancelled) return;
        const mapped = serverCards.map(mapServerCard);
        const serverFronts = new Set(mapped.map((c) => `${c.lang}:${c.front.trim().toLowerCase()}`));
        const starters = starterFlashcards().filter(
          (c) => !serverFronts.has(`${c.lang}:${c.front.trim().toLowerCase()}`),
        );
        setCards([...mapped, ...starters]);
        setServerMode('server');
        if (migrated > 0) {
          setSyncNotice(
            isZh
              ? `已把这台设备上的 ${migrated} 张生词卡存到你的账号里，换设备也能复习。`
              : `Saved ${migrated} local cards to your account.`,
          );
        }
      } catch {
        if (!cancelled) setServerMode('local');
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 第 4 批：原「同步图书馆生词」接口不存在（/api/library/vocabulary 无此路由）；
  // 改为从服务端 SRS 刷新账号生词（阅读查词收藏的词也在同一服务端卡组里）。
  const syncFromLibraryVocab = useCallback(async () => {
    setSyncingLibrary(true);
    setSyncNotice('');
    try {
      const serverCards = await languageIntelApi.listVocabulary(undefined, 300);
      const mapped = serverCards.map(mapServerCard);
      setCards((prev) => {
        const serverFronts = new Set(mapped.map((c) => `${c.lang}:${c.front.trim().toLowerCase()}`));
        const localOnly = prev.filter(
          (c) => !isServerCard(c) && !serverFronts.has(`${c.lang}:${c.front.trim().toLowerCase()}`),
        );
        return [...mapped, ...localOnly];
      });
      setServerMode('server');
      setSyncNotice(
        isZh ? `已同步账号生词，共 ${mapped.length} 张卡。` : `Synced ${mapped.length} cards from your account.`,
      );
    } catch {
      setSyncNotice(
        isZh
          ? '还没登录或网络不通，生词先存在这台设备上；登录后会自动存到账号。'
          : 'Not signed in or offline — cards stay on this device for now.',
      );
    } finally {
      setSyncingLibrary(false);
    }
  }, [isZh]);

  const now = Date.now();
  const filteredCards = useMemo(() => {
    return cards.filter((c) => {
      if (deckFilter === 'due') return c.dueAt <= now;
      if (deckFilter === 'library') return c.source === 'library' || c.source === 'server';
      if (deckFilter !== 'all') return c.lang === deckFilter;
      return true;
    });
  }, [cards, deckFilter, now]);

  const availableLangFilters = useMemo(() => {
    const present = new Set<FlashcardLang>(['ar', 'en']);
    for (const c of cards) {
      if ((SUPPORTED_FLASHCARD_LANGS as readonly string[]).includes(c.lang)) {
        present.add(c.lang);
      }
    }
    return SUPPORTED_FLASHCARD_LANGS.filter((code) => present.has(code));
  }, [cards]);

  const dueQueue = useMemo(() => {
    const base = filteredCards.filter((c) => c.dueAt <= Date.now());
    return base.sort((a, b) => a.dueAt - b.dueAt);
  }, [filteredCards]);

  const activeCard = dueQueue[0] || null;
  const masteredCount = useMemo(() => cards.filter((c) => c.repetitions >= 2).length, [cards]);
  const totalDue = useMemo(() => cards.filter((c) => c.dueAt <= Date.now()).length, [cards]);

  const speakCard = useCallback((card: SrsFlashcard) => {
    void speakExpressively({
      text: card.front,
      lang: card.lang || 'en',
      module: 'language',
      emotion: 'warm_tutor',
      rate: 0.96,
    });
  }, []);

  const handleRate = useCallback(
    (rating: SrsRating) => {
      if (!activeCard) return;
      const updated = scheduleSm2(activeCard, rating, Date.now());
      setCards((prev) => prev.map((c) => (c.id === activeCard.id ? updated : c)));
      recordTodayReview();
      setFlipped(false);
      // 服务端卡：评分同步到服务端 SRS（服务端调度为准，回来覆盖本地乐观值）；
      // 失败排队，下次打开时重放，不丢复习记录。
      if (isServerCard(activeCard)) {
        const quality = RATING_TO_QUALITY[rating];
        void languageIntelApi
          .reviewVocabulary({ cardId: activeCard.id, quality })
          .then((saved) => {
            const mapped = mapServerCard(saved);
            setCards((prev) => prev.map((c) => (c.id === mapped.id ? mapped : c)));
          })
          .catch(() => queuePendingReview(activeCard.id, quality));
      }
    },
    [activeCard]
  );

  // Keyboard shortcuts: Space to flip, 1-4 to rate, A to listen
  useEffect(() => {
    if (mode !== 'review' || showAddForm) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!activeCard) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((v) => !v);
      } else if (e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        speakCard(activeCard);
      } else if (flipped) {
        if (e.key === '1') handleRate('again');
        else if (e.key === '2') handleRate('hard');
        else if (e.key === '3') handleRate('good');
        else if (e.key === '4') handleRate('easy');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, showAddForm, activeCard, flipped, handleRate, speakCard]);

  const handleCreateCard = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFront.trim() || !newBack.trim()) return;
    const front = newFront.trim();
    const back = newBack.trim();
    const phonetic = newPhonetic.trim() || undefined;
    const example = newExample.trim() || undefined;
    const langChoice = newLang;
    setNewFront('');
    setNewPhonetic('');
    setNewBack('');
    setNewExample('');
    setShowAddForm(false);
    if (serverMode === 'server') {
      // 已登录：建到服务端 SRS（带自己写的释义，不走 AI 富化改写）
      void languageIntelApi
        .saveVocabulary({ targetLang: langChoice, word: front, definition: back, pronunciation: phonetic, example })
        .then((saved) => {
          const mapped = mapServerCard(saved);
          setCards((prev) => [mapped, ...prev.filter((c) => c.id !== mapped.id)]);
        })
        .catch(() => {
          setCards((prev) => [
            {
              id: `custom_${Date.now()}`,
              front,
              phonetic,
              back,
              example,
              lang: langChoice,
              source: 'custom' as const,
              repetitions: 0,
              intervalDays: 0,
              easeFactor: 2.5,
              dueAt: Date.now(),
            },
            ...prev,
          ]);
          setSyncNotice(isZh ? '网络不通，先存在这台设备上，登录同步时再传。' : 'Offline — saved on this device for now.');
        });
      return;
    }
    setCards((prev) => [
      {
        id: `custom_${Date.now()}`,
        front,
        phonetic,
        back,
        example,
        lang: langChoice,
        source: 'custom' as const,
        repetitions: 0,
        intervalDays: 0,
        easeFactor: 2.5,
        dueAt: Date.now(),
      },
      ...prev,
    ]);
  };

  const resetAllDueForPractice = () => {
    const ts = Date.now();
    setCards((prev) => prev.map((c) => ({ ...c, dueAt: ts })));
    setFlipped(false);
  };

  return (
    <div className="space-y-6">
      {/* Top Studio Control Bar */}
      <div className="flex flex-col gap-4 border-b border-[var(--hairline)] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="atelier-mono flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-archive)]">
            <span className="text-[var(--accent-brass)]">{isZh ? 'FSRS 间隔记忆引擎' : 'FSRS SPACED REPETITION'}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {isZh ? `待复习 ${totalDue} · 已掌握 ${masteredCount} / ${cards.length}` : `${totalDue} due · ${masteredCount}/${cards.length} mastered`}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {serverMode === 'server'
                ? isZh ? '云端账号同步' : 'Account synced'
                : serverMode === 'local'
                  ? isZh ? '本机缓存（登录后云端同步）' : 'Local device cache'
                  : isZh ? '连接中…' : 'Connecting…'}
            </span>
          </div>
          <h2 className="atelier-serif-zh mt-1.5 text-xl font-medium tracking-tight text-[var(--ink-primary)]">
            {isZh ? '记忆卡片与生词本' : 'SRS Flashcards & Vocabulary Deck'}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void syncFromLibraryVocab()}
            disabled={syncingLibrary}
            className="inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-3.5 text-xs font-medium text-[var(--ink-primary)] transition hover:border-[var(--accent-brass)] cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {syncingLibrary ? <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-brass)]" /> : <RefreshCw className="h-3.5 w-3.5 text-[var(--accent-brass)]" />}
            <span>{isZh ? '同步账号生词' : 'Sync Account Vocab'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-[var(--accent-brass)] px-3.5 text-xs font-medium text-[var(--i2-on-brand)] transition hover:bg-[var(--accent-brass-hover)] cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isZh ? '新建词卡' : 'Add Card'}</span>
          </button>
        </div>
      </div>

      {syncNotice && (
        <div className="flex items-center justify-between rounded-[6px] border border-[var(--accent-brass)]/35 bg-[var(--accent-brass-soft)] px-3.5 py-2 text-xs text-[var(--accent-brass)]">
          <span>{syncNotice}</span>
          <button type="button" onClick={() => setSyncNotice('')} className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Create New Flashcard Drawer */}
      {showAddForm && (
        <form
          onSubmit={handleCreateCard}
          className="rounded-[8px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="atelier-serif-zh text-sm font-medium text-[var(--ink-primary)]">
              {isZh ? '添加自定义记忆卡片' : 'Create Custom Flashcard'}
            </h3>
            <button type="button" onClick={() => setShowAddForm(false)} className="p-1 text-[var(--ink-archive)] hover:text-[var(--ink-primary)] cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <input
              value={newFront}
              onChange={(e) => {
                setNewFront(e.target.value);
                setNewLang(detectLang(e.target.value));
              }}
              placeholder={isZh ? '正面：单词 / 短语 / 阿语词条 *' : 'Front: word or phrase *'}
              dir="auto"
              required
              className="rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-3 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] outline-none focus:border-[var(--accent-brass)]"
            />
            <input
              value={newPhonetic}
              onChange={(e) => setNewPhonetic(e.target.value)}
              placeholder={isZh ? '音标 / 罗马音注音（可选）' : 'IPA / Phonetic (optional)'}
              className="rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-3 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] outline-none focus:border-[var(--accent-brass)]"
            />
            <select
              value={newLang}
              onChange={(e) => setNewLang(e.target.value as FlashcardLang)}
              className="rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-3 py-2 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent-brass)]"
            >
              {SUPPORTED_FLASHCARD_LANGS.map((code) => (
                <option key={code} value={code}>
                  {FLASHCARD_LANG_LABELS[code]}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              value={newBack}
              onChange={(e) => setNewBack(e.target.value)}
              placeholder={isZh ? '背面：精准释义 *' : 'Back: definition *'}
              required
              className="rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-3 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] outline-none focus:border-[var(--accent-brass)]"
            />
            <input
              value={newExample}
              onChange={(e) => setNewExample(e.target.value)}
              placeholder={isZh ? '地道例句（可选）' : 'Example sentence (optional)'}
              dir="auto"
              className="rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-3 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] outline-none focus:border-[var(--accent-brass)]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="rounded-[4px] border border-[var(--hairline-strong)] px-4 py-2 text-xs font-medium text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              {isZh ? '取消' : 'Cancel'}
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-[4px] bg-[var(--accent-brass)] px-4 py-2 text-xs font-medium text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
              <span>{isZh ? '加入复习队列' : 'Save to Deck'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Filter & Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4 overflow-x-auto text-xs [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {([
            { id: 'all' as const, label: isZh ? `全部 (${cards.length})` : `All (${cards.length})` },
            { id: 'due' as const, label: isZh ? `今日到期 (${totalDue})` : `Due (${totalDue})` },
            { id: 'library' as const, label: isZh ? '图书馆同步' : 'Library' },
            ...availableLangFilters.map((code) => ({
              id: code,
              label: FLASHCARD_LANG_SHORT[code],
            })),
          ]).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setDeckFilter(tab.id);
                setFlipped(false);
              }}
              className={`pb-1.5 font-medium whitespace-nowrap transition-colors cursor-pointer border-b-2 ${
                deckFilter === tab.id
                  ? 'border-[var(--accent-brass)] text-[var(--ink-primary)]'
                  : 'border-transparent text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="inline-flex items-center rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setMode('review')}
            className={`rounded-[3px] px-3 py-1 font-medium transition cursor-pointer whitespace-nowrap ${
              mode === 'review' ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)]' : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {isZh ? '卡片复习' : 'Study Mode'}
          </button>
          <button
            type="button"
            onClick={() => setMode('browse')}
            className={`rounded-[3px] px-3 py-1 font-medium transition cursor-pointer whitespace-nowrap ${
              mode === 'browse' ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)]' : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {isZh ? '词库总览' : 'All Cards'}
          </button>
        </div>
      </div>

      {/* MODE 1: ACTIVE SPACED REPETITION STUDY STAGE */}
      {mode === 'review' && (
        <div className="mx-auto max-w-2xl">
          {!activeCard ? (
            <div className="rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)] px-6 py-12 text-center space-y-4">
              <CheckCircle2 className="mx-auto h-8 w-8 text-[var(--accent-brass)]" />
              <div>
                <h3 className="atelier-serif-zh text-lg font-medium text-[var(--ink-primary)]">
                  {isZh ? '本组记忆卡片已全部完成' : 'All due cards reviewed'}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-stone)]">
                  {isZh
                    ? 'FSRS 自适应间隔算法已安排好下次最佳复习时间。你也可以重刷全组或去图书馆阅读积累新词。'
                    : 'Your next FSRS review intervals are scheduled. You can replay this deck or add more words.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={resetAllDueForPractice}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-[var(--hairline-strong)] px-4 text-xs font-medium text-[var(--ink-primary)] hover:border-[var(--accent-brass)] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{isZh ? '重新巩固全部词卡' : 'Practice All Again'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMode('browse')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-[var(--accent-brass)] px-4 text-xs font-medium text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] cursor-pointer"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>{isZh ? '浏览全部词库' : 'Browse Deck'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Progress Indicator */}
              <div className="flex items-center justify-between text-xs text-[var(--ink-archive)]">
                <span className="atelier-mono tabular-nums">
                  {isZh ? `当前剩余 ${dueQueue.length} 张待复习` : `${dueQueue.length} cards remaining`}
                </span>
                <span className="hidden sm:inline">
                  {isZh ? '快捷键：Space 翻转 · A 发音 · 1–4 评分' : 'Shortcuts: Space flip · A audio · 1–4 rate'}
                </span>
              </div>

              {/* Flashcard Surface */}
              <div
                onClick={() => setFlipped((v) => !v)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setFlipped((v) => !v);
                }}
                className="relative min-h-[300px] rounded-[8px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] p-6 sm:p-8 flex flex-col justify-between transition hover:border-[var(--accent-brass)] cursor-pointer select-none"
              >
                <div className="flex items-center justify-between text-xs text-[var(--ink-archive)]">
                  <span className="atelier-mono uppercase">
                    {activeCard.lang.toUpperCase()}
                    {activeCard.bookTitle ? ` · 《${activeCard.bookTitle}》` : activeCard.source === 'library' ? ' · 图书馆' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      speakCard(activeCard);
                    }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-3 text-xs font-medium text-[var(--ink-primary)] hover:border-[var(--accent-brass)] cursor-pointer"
                  >
                    <Volume2 className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                    <span>{isZh ? '听发音' : 'Listen'}</span>
                  </button>
                </div>

                {/* Front Word */}
                <div className="my-6 text-center space-y-2">
                  <div
                    dir={activeCard.lang === 'ar' ? 'rtl' : 'ltr'}
                    lang={activeCard.lang}
                    className={`font-medium tracking-tight text-[var(--ink-primary)] ${
                      activeCard.lang === 'ar'
                        ? 'atelier-arabic text-4xl sm:text-5xl leading-relaxed'
                        : 'atelier-serif text-3xl sm:text-4xl'
                    }`}
                  >
                    {activeCard.front}
                  </div>
                  {activeCard.phonetic && (
                    <div className="font-mono text-sm text-[var(--accent-brass)]">
                      {activeCard.phonetic}
                    </div>
                  )}
                </div>

                {/* Back Answer Reveal */}
                {flipped ? (
                  <div className="border-t border-[var(--hairline)] pt-5 space-y-3 text-center">
                    <p className="text-base font-medium leading-relaxed text-[var(--ink-primary)]">
                      {activeCard.back}
                    </p>
                    {activeCard.example && (
                      <p
                        dir="auto"
                        className="mx-auto max-w-xl text-sm leading-relaxed text-[var(--ink-stone)]"
                      >
                        {activeCard.example}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="pt-4 text-center text-xs text-[var(--ink-archive)]">
                    {isZh ? '轻点卡片或按空格键查看释义与例句' : 'Tap card or press Space to reveal meaning'}
                  </div>
                )}
              </div>

              {/* Action Footer */}
              {!flipped ? (
                <button
                  type="button"
                  onClick={() => setFlipped(true)}
                  className="w-full min-h-[44px] rounded-[4px] bg-[var(--accent-brass)] text-sm font-medium text-[var(--i2-on-brand)] transition hover:bg-[var(--accent-brass-hover)] cursor-pointer"
                >
                  {isZh ? '显示答案 (Space)' : 'Reveal Answer (Space)'}
                </button>
              ) : (
                <div className="grid grid-cols-4 gap-2">
                  {([
                    {
                      id: 'again' as const,
                      keyHint: '1',
                      label: isZh ? '忘记' : 'Again',
                      cls: 'border-[var(--accent-vermilion)]/40 bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)] hover:border-[var(--accent-vermilion)]',
                    },
                    {
                      id: 'hard' as const,
                      keyHint: '2',
                      label: isZh ? '模糊' : 'Hard',
                      cls: 'border-[var(--hairline-strong)] bg-[var(--bg-elevated)] text-[var(--ink-stone)] hover:border-[var(--accent-brass)] hover:text-[var(--ink-primary)]',
                    },
                    {
                      id: 'good' as const,
                      keyHint: '3',
                      label: isZh ? '记住' : 'Good',
                      cls: 'border-[var(--accent-brass)]/45 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] hover:border-[var(--accent-brass)]',
                    },
                    {
                      id: 'easy' as const,
                      keyHint: '4',
                      label: isZh ? '熟练' : 'Easy',
                      cls: 'border-[var(--i2-success)]/40 bg-[var(--i2-success)]/10 text-[var(--i2-success)] hover:border-[var(--i2-success)]',
                    },
                  ]).map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      onClick={() => handleRate(btn.id)}
                      className={`flex min-h-[54px] flex-col items-center justify-center rounded-[6px] border px-2 py-2 transition cursor-pointer ${btn.cls}`}
                    >
                      <span className="text-xs font-semibold">
                        {btn.label} <span className="opacity-55 font-mono text-[10px]">({btn.keyHint})</span>
                      </span>
                      <span className="mt-0.5 text-[10.5px] opacity-80 tabular-nums">
                        {previewIntervalLabel(activeCard, btn.id, isZh)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* MODE 2: BROWSE ALL VOCABULARY DECK */}
      {mode === 'browse' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filteredCards.map((card) => {
            const isDue = card.dueAt <= now;
            return (
              <div
                key={card.id}
                className="flex flex-col justify-between rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div
                      dir={card.lang === 'ar' ? 'rtl' : 'ltr'}
                      lang={card.lang}
                      className={`${card.lang === 'ar' ? 'atelier-arabic text-lg' : 'text-base'} font-medium text-[var(--ink-primary)] break-words`}
                    >
                      {card.front}
                    </div>
                    {card.phonetic && (
                      <div className="mt-0.5 font-mono text-[11px] text-[var(--accent-brass)]">
                        {card.phonetic}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => speakCard(card)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] hover:bg-[var(--bg-console)] text-[var(--ink-stone)] hover:text-[var(--accent-brass)] cursor-pointer"
                      title={isZh ? '朗读发音' : 'Listen'}
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCards((prev) => prev.filter((c) => c.id !== card.id));
                        if (isServerCard(card)) {
                          void languageIntelApi.deleteVocabulary(card.id).catch(() => {
                            setSyncNotice(isZh ? '这张卡在账号里没删掉，联网后再试。' : 'Could not delete from account.');
                          });
                        }
                      }}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] hover:bg-[var(--accent-vermilion-soft)] text-[var(--ink-archive)] hover:text-[var(--accent-vermilion)] cursor-pointer"
                      title={isZh ? '删除词卡' : 'Delete card'}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-[var(--ink-stone)]">{card.back}</p>

                {card.example && (
                  <p dir="auto" className="text-[11px] leading-relaxed text-[var(--ink-archive)] line-clamp-2">
                    {card.example}
                  </p>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-[var(--hairline)] text-[11px] text-[var(--ink-archive)] tabular-nums">
                  <span className="atelier-mono">
                    {card.lang.toUpperCase()}
                    {card.bookTitle ? ` · ${card.bookTitle}` : ''}
                  </span>
                  <span className={isDue ? 'text-[var(--accent-brass)] font-medium' : ''}>
                    {isDue
                      ? isZh
                        ? '待复习'
                        : 'Due now'
                      : isZh
                        ? `间隔 ${card.intervalDays} 天`
                        : `${card.intervalDays}d interval`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default SmartSrsFlashcards;
