// 主页今日单词 × FSRS 调度（2026-12-01 接入）
// 服务端已有完整 FSRS（ts-fsrs，server/languageIntel/fsrs.ts + lang_vocab_card.fsrs_json），
// 本模块只把主页单词卡接到现有接口上，不新表、不改界面：
// - 今日 20 词队列 = 到期复习词优先（FSRS due，最多 12）+ 当日主题新词补齐（至少 8）；
// - 主题词被展示时自动入生词卡（带中文义，不走 AI 富化），进入 FSRS 排期；
// - 用户手动点按跳过到期词 = 复习评分 good(4)，自动轮播不评分；
// - 未登录/接口不可用时静默回退纯主题轮播（原行为）。
// 数据走同源 Cookie 会话，与语言中心 api.ts 同口径；本文件不引入 ts-fsrs 前端包，
// 调度权威在服务端（与闪卡/今日复习队列共用同一套卡与状态）。

import type { DailyThemeWord, DailyWordLang } from './dailyWordsData.ts';

const BASE = '/api/language-intel';

/** 每日队列总数（与定版 20 词一致）。 */
export const DAILY_QUEUE_TOTAL = 20;
/** 到期复习词上限：保证新词至少 8 个，复习再多也不淹没当日主题。 */
export const DAILY_REVIEW_CAP = 12;

export interface DailyQueueItem {
  /** 阿语文本（wordLang='ar' 时展示）；复习卡为卡面原词 */
  ar: string;
  /** 英语文本（wordLang='en' 时展示）；复习卡为卡面原词 */
  en: string;
  /** 中文义（复习卡释义过长时截断展示，保护版式） */
  zh: string;
  /** 生词卡 id（复习词才有；主题新词入卡后由服务端建卡，前端不持有 id） */
  cardId?: string;
  /** true = FSRS 到期复习词，false = 当日主题新词 */
  isReview: boolean;
}

interface DueCardLike {
  id?: unknown;
  word?: unknown;
  definition?: unknown;
}

async function api(path: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(`${BASE}${path}`, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json().catch(() => null)) as { success?: boolean } | null;
  if (!data || data.success === false) throw new Error('API failed');
  return data;
}

/** 拉到期复习卡（失败返回空数组，调用方回退纯主题队列）。 */
export async function fetchDueCards(lang: DailyWordLang, limit = DAILY_REVIEW_CAP): Promise<DueCardLike[]> {
  try {
    const data = (await api(`/vocabulary/due?lang=${encodeURIComponent(lang)}&limit=${limit}`)) as {
      cards?: unknown;
    };
    return Array.isArray(data.cards) ? (data.cards as DueCardLike[]) : [];
  } catch {
    return [];
  }
}

/** 主题词入生词卡（带中文义，服务端去重；失败静默）。 */
export async function enrollDailyWord(lang: DailyWordLang, word: string, zh: string): Promise<void> {
  try {
    await api('/vocabulary/save', {
      method: 'POST',
      body: JSON.stringify({ lang, word, definition: zh, source: 'daily-words' }),
    });
  } catch {
    /* 未登录/限流时静默：单词卡展示不受影响 */
  }
}

/** 复习评分（quality 0-5，服务端 FSRS 排下次到期；失败静默）。 */
export async function gradeDailyCard(cardId: string, quality = 4): Promise<void> {
  try {
    await api('/vocabulary/review', {
      method: 'POST',
      body: JSON.stringify({ cardId, quality }),
    });
  } catch {
    /* 静默：下次打开仍会到期出现，不丢词 */
  }
}

function clipZh(text: string, max = 28): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/**
 * 组今日 20 词队列：到期复习词优先（上限 DAILY_REVIEW_CAP），
 * 当日主题词补齐到 DAILY_QUEUE_TOTAL；与复习词同词的主题词去重。
 * 纯函数，便于单测。
 */
export function buildDailyQueue(
  themeWords: DailyThemeWord[],
  dueCards: DueCardLike[],
  lang: DailyWordLang,
): DailyQueueItem[] {
  const review: DailyQueueItem[] = [];
  const seen = new Set<string>();
  for (const card of dueCards) {
    const word = String(card?.word || '').trim();
    const id = String(card?.id || '').trim();
    if (!word || !id || seen.has(word)) continue;
    seen.add(word);
    review.push({
      ar: lang === 'ar' ? word : '',
      en: lang === 'en' ? word : '',
      zh: clipZh(String(card?.definition || '')),
      cardId: id,
      isReview: true,
    });
    if (review.length >= DAILY_REVIEW_CAP) break;
  }
  const fresh: DailyQueueItem[] = [];
  for (const w of themeWords) {
    const text = lang === 'ar' ? w.ar : w.en;
    if (seen.has(text)) continue;
    seen.add(text);
    fresh.push({ ar: w.ar, en: w.en, zh: w.zh, isReview: false });
    if (review.length + fresh.length >= DAILY_QUEUE_TOTAL) break;
  }
  return [...review, ...fresh];
}

/** 纯主题队列（接口不可用/未登录时的回退，与接入前行为一致）。 */
export function themeOnlyQueue(themeWords: DailyThemeWord[]): DailyQueueItem[] {
  return themeWords
    .slice(0, DAILY_QUEUE_TOTAL)
    .map((w) => ({ ar: w.ar, en: w.en, zh: w.zh, isReview: false }));
}
