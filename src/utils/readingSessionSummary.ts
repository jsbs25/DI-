import {
  listRecentReadingHistory,
  type BookProgressRecord,
} from './readerPreferences.ts';

export interface ReadingSessionExitPayload {
  bookId?: string;
  bookTitle: string;
  author?: string;
  coverImage?: string;
  formatType: 'pdf' | 'epub' | 'ebook';
  startPage: number;
  endPage: number;
  pagesRead: number;
  totalPages?: number;
  progressPct?: number;
  excerpt: string;
}

export interface ReadingSessionSummaryRecord {
  id: string;
  bookId?: string;
  bookTitle: string;
  author?: string;
  coverImage?: string;
  formatType: 'pdf' | 'epub' | 'ebook';
  startPage: number;
  endPage: number;
  pagesRead: number;
  totalPages?: number;
  progressPct?: number;
  summary: string;
  status: 'generating' | 'ready' | 'error';
  createdAt: string;
}

const STORAGE_KEY = 'earth_one_reading_session_summaries_v1';
export const READING_SUMMARY_UPDATED_EVENT = 'earthone:reading-summary-updated';

export function getLocalDayKey(input?: Date | string): string {
  const d =
    input instanceof Date
      ? input
      : typeof input === 'string' && input
        ? new Date(input)
        : new Date();
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function notifyReadingSummaryUpdated(): void {
  if (typeof window !== 'undefined') {
    window.setTimeout(() => {
      window.dispatchEvent(new Event(READING_SUMMARY_UPDATED_EVENT));
    }, 0);
  }
}

export function loadLocalSessionSummaries(): ReadingSessionSummaryRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.bookTitle === 'string')
      .slice(0, 12);
  } catch {
    return [];
  }
}

export function saveLocalSessionSummaries(items: ReadingSessionSummaryRecord[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, 12)));
    notifyReadingSummaryUpdated();
  } catch {
    // Ignore storage quota issues
  }
}

export interface DailyStudyBookBrief {
  bookId?: string;
  title: string;
  pages: number;
  progressPct?: number;
}

export interface DailyKnowledgeLamp {
  id: 'open' | 'depth' | 'synthesis' | 'mastery';
  labelZh: string;
  labelEn: string;
  detailZh: string;
  detailEn: string;
  lit: boolean;
}

export interface StudyRhythmDay {
  dayKey: string;
  weekdayZh: string;
  weekdayEn: string;
  pages: number;
  hasSummary: boolean;
  isToday: boolean;
}

export interface DailyStudySnapshot {
  dayKey: string;
  dateLabelZh: string;
  dateLabelEn: string;
  score: number;
  grade: string;
  labelZh: string;
  labelEn: string;
  realmTitleZh: string;
  realmTitleEn: string;
  realmVerseZh: string;
  realmVerseEn: string;
  nextMilestoneScore: number;
  nextMilestoneLabelZh: string;
  nextMilestoneLabelEn: string;
  pagesRead: number;
  bookCount: number;
  summaryCount: number;
  focusMinutes: number;
  streakDays: number;
  lamps: DailyKnowledgeLamp[];
  litLampCount: number;
  rhythm7Days: StudyRhythmDay[];
  latestBookTitle?: string;
  latestBookAuthor?: string;
  latestBookRange?: string;
  latestSummaryText?: string;
  todayBooks: DailyStudyBookBrief[];
}

export function extractBookIdFromProgressKey(bookKey: string): string | undefined {
  const raw = String(bookKey || '').trim();
  if (!raw) return undefined;
  const cleaned = raw.replace(/^(ebook|epub|pdf):/i, '').trim();
  if (!cleaned || /^https?:\/\//i.test(cleaned) || cleaned.startsWith('/')) return undefined;
  return cleaned;
}

export function computeDailyStudyScore(pages: number, books: number, summaries: number): {
  score: number;
  grade: string;
  labelZh: string;
  labelEn: string;
  realmTitleZh: string;
  realmTitleEn: string;
  realmVerseZh: string;
  realmVerseEn: string;
  nextMilestoneScore: number;
  nextMilestoneLabelZh: string;
  nextMilestoneLabelEn: string;
} {
  if (pages <= 0 && books <= 0 && summaries <= 0) {
    return {
      score: 0,
      grade: '—',
      labelZh: '待开启',
      labelEn: 'Ready',
      realmTitleZh: '燃灯启卷',
      realmTitleEn: 'First Spark',
      realmVerseZh: '静候今日第一卷书香，展卷即点亮星灯',
      realmVerseEn: 'Open your first book today to ignite your knowledge lamp',
      nextMilestoneScore: 30,
      nextMilestoneLabelZh: '点亮初萤映案',
      nextMilestoneLabelEn: 'Light First Lantern',
    };
  }
  const raw = Math.min(100, Math.round(pages * 4 + books * 14 + summaries * 20));
  const score = Math.max(12, raw);
  if (score >= 90) {
    return {
      score,
      grade: 'S',
      labelZh: '卓越',
      labelEn: 'Mastery',
      realmTitleZh: '朗月通明',
      realmTitleEn: 'Luminous Mastery',
      realmVerseZh: '今日学思贯通，四灯齐明，如朗月照卷',
      realmVerseEn: 'Deep mastery achieved — all four ceremonial lamps shine bright',
      nextMilestoneScore: 100,
      nextMilestoneLabelZh: '已达今日满境',
      nextMilestoneLabelEn: 'Daily pinnacle reached',
    };
  }
  if (score >= 75) {
    return {
      score,
      grade: 'A+',
      labelZh: '优秀',
      labelEn: 'Excellent',
      realmTitleZh: '青云致远',
      realmTitleEn: 'Radiant Beacon',
      realmVerseZh: '积学渐深，思辨澄明，距朗月满境仅一步之遥',
      realmVerseEn: 'Steady scholarly momentum, one step from Luminous Mastery',
      nextMilestoneScore: 90,
      nextMilestoneLabelZh: '迈向朗月通明',
      nextMilestoneLabelEn: 'Reach Luminous Mastery',
    };
  }
  if (score >= 55) {
    return {
      score,
      grade: 'A',
      labelZh: '良好',
      labelEn: 'Great',
      realmTitleZh: '明灯照卷',
      realmTitleEn: 'Steady Lantern',
      realmVerseZh: '温故知新，字句入心，知识脉络渐次清晰',
      realmVerseEn: 'Consistent reading rhythm — insights are taking clear shape',
      nextMilestoneScore: 75,
      nextMilestoneLabelZh: '点亮青云致远',
      nextMilestoneLabelEn: 'Reach Radiant Beacon',
    };
  }
  return {
    score,
    grade: 'B',
    labelZh: '精进中',
    labelEn: 'Growing',
    realmTitleZh: '初萤映案',
    realmTitleEn: 'Kindled Lamp',
    realmVerseZh: '已启今日学礼，再读数页或留一篇总结更进一境',
    realmVerseEn: 'Today’s study ritual has begun — read a few more pages to ascend',
    nextMilestoneScore: 55,
    nextMilestoneLabelZh: '点亮明灯照卷',
    nextMilestoneLabelEn: 'Reach Steady Lantern',
  };
}

function cleanPlainSummaryExcerpt(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*_>`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'];
const WEEKDAY_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function buildDailyStudySnapshot(
  summaries: ReadingSessionSummaryRecord[],
  history: BookProgressRecord[]
): DailyStudySnapshot {
  const now = new Date();
  const dayKey = getLocalDayKey(now);
  const dateLabelZh = `${now.getMonth() + 1}月${now.getDate()}日`;
  const dateLabelEn = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  const todaySummaries = summaries.filter((item) => getLocalDayKey(item.createdAt) === dayKey);
  const bookKeys = new Set<string>();
  const todayBooks: DailyStudyBookBrief[] = [];
  let pagesRead = 0;

  for (const s of todaySummaries) {
    const key = (s.bookId || s.bookTitle || '').trim().toLowerCase();
    const pages = Math.max(1, Number(s.pagesRead || 0));
    pagesRead += pages;
    if (key && !bookKeys.has(key)) {
      bookKeys.add(key);
      todayBooks.push({
        bookId: s.bookId,
        title: s.bookTitle,
        pages,
        progressPct: s.progressPct,
      });
    }
  }

  for (const h of history) {
    if (getLocalDayKey(h.updatedAt) !== dayKey || !h.title) continue;
    const bid = extractBookIdFromProgressKey(h.bookKey);
    const keyA = (bid || '').toLowerCase();
    const keyB = h.title.trim().toLowerCase();
    if ((keyA && bookKeys.has(keyA)) || bookKeys.has(keyB)) continue;
    bookKeys.add(keyA || keyB);
    const estPages = Math.max(1, Math.min(20, Number(h.pageNumber || 1)));
    pagesRead += estPages;
    todayBooks.push({
      bookId: bid,
      title: h.title,
      pages: estPages,
      progressPct: Math.round(h.progressPct || 0),
    });
  }

  const readySummaries = todaySummaries.filter((s) => s.status !== 'error');
  const perf = computeDailyStudyScore(pagesRead, bookKeys.size, readySummaries.length);

  // Build authentic 7-day study rhythm and streak strictly from recorded summaries & reading history
  const dayPagesMap = new Map<string, number>();
  const daySummarySet = new Set<string>();
  for (const s of summaries) {
    const dk = getLocalDayKey(s.createdAt);
    dayPagesMap.set(dk, (dayPagesMap.get(dk) || 0) + Math.max(1, Number(s.pagesRead || 1)));
    if (s.status !== 'error') daySummarySet.add(dk);
  }
  for (const h of history) {
    if (!h.updatedAt || !h.title) continue;
    const dk = getLocalDayKey(h.updatedAt);
    if (!dayPagesMap.has(dk)) {
      dayPagesMap.set(dk, Math.max(1, Math.min(18, Number(h.pageNumber || 1))));
    }
  }
  if (pagesRead > 0) {
    dayPagesMap.set(dayKey, Math.max(pagesRead, dayPagesMap.get(dayKey) || 0));
  }

  const rhythm7Days: StudyRhythmDay[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const dk = getLocalDayKey(d);
    rhythm7Days.push({
      dayKey: dk,
      weekdayZh: offset === 0 ? '今' : WEEKDAY_ZH[d.getDay()],
      weekdayEn: offset === 0 ? 'Today' : WEEKDAY_EN[d.getDay()],
      pages: dayPagesMap.get(dk) || 0,
      hasSummary: daySummarySet.has(dk),
      isToday: offset === 0,
    });
  }

  let streakDays = 0;
  for (let offset = 0; offset < 30; offset += 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const dk = getLocalDayKey(d);
    if ((dayPagesMap.get(dk) || 0) > 0 || daySummarySet.has(dk)) {
      streakDays += 1;
    } else if (offset === 0) {
      // Allow checking yesterday if user hasn't started reading yet today
      continue;
    } else {
      break;
    }
  }

  const focusMinutes = pagesRead > 0 ? Math.max(3, Math.round(pagesRead * 2.2)) : 0;

  const lamps: DailyKnowledgeLamp[] = [
    {
      id: 'open',
      labelZh: '启卷',
      labelEn: 'Open',
      detailZh: '开启今日第一卷',
      detailEn: 'Open 1st book today',
      lit: bookKeys.size >= 1,
    },
    {
      id: 'depth',
      labelZh: '深读',
      labelEn: 'Depth',
      detailZh: '今日精读满 5 页',
      detailEn: 'Read 5+ pages today',
      lit: pagesRead >= 5,
    },
    {
      id: 'synthesis',
      labelZh: '成章',
      labelEn: 'Distill',
      detailZh: '沉淀 1 篇今日总结',
      detailEn: 'Save 1 study summary',
      lit: readySummaries.length >= 1,
    },
    {
      id: 'mastery',
      labelZh: '满灯',
      labelEn: 'Mastery',
      detailZh: '成就评分达 75 分',
      detailEn: 'Reach score 75+',
      lit: perf.score >= 75,
    },
  ];
  const litLampCount = lamps.filter((l) => l.lit).length;

  const latestReady = readySummaries.find((s) => s.status === 'ready' && s.summary) || readySummaries[0];
  let latestBookTitle = latestReady?.bookTitle;
  let latestBookAuthor = latestReady?.author;
  let latestBookRange = latestReady
    ? latestReady.startPage === latestReady.endPage
      ? `第 ${latestReady.startPage} 页`
      : `第 ${latestReady.startPage}–${latestReady.endPage} 页`
    : undefined;
  let latestSummaryText = cleanPlainSummaryExcerpt(latestReady?.summary);

  if (!latestBookTitle && todayBooks.length > 0) {
    latestBookTitle = todayBooks[0].title;
    latestBookRange = `读至第 ${todayBooks[0].pages} 页`;
  }

  return {
    dayKey,
    dateLabelZh,
    dateLabelEn,
    ...perf,
    pagesRead,
    bookCount: bookKeys.size,
    summaryCount: readySummaries.length,
    focusMinutes,
    streakDays,
    lamps,
    litLampCount,
    rhythm7Days,
    latestBookTitle,
    latestBookAuthor,
    latestBookRange,
    latestSummaryText,
    todayBooks: todayBooks.slice(0, 4),
  };
}

export function getLocalDailyStudySnapshot(): DailyStudySnapshot {
  return buildDailyStudySnapshot(loadLocalSessionSummaries(), listRecentReadingHistory(10));
}

export function mergeSessionSummaryLists(
  remoteItems: ReadingSessionSummaryRecord[],
  localItems: ReadingSessionSummaryRecord[]
): ReadingSessionSummaryRecord[] {
  const byKey = new Map<string, ReadingSessionSummaryRecord>();
  for (const item of [...remoteItems, ...localItems]) {
    const day = getLocalDayKey(item.createdAt);
    const key = `${day}:${item.bookId || item.bookTitle}`;
    const existing = byKey.get(key);
    if (!existing || (item.createdAt || '') > (existing.createdAt || '')) {
      byKey.set(key, item);
    }
  }
  return Array.from(byKey.values())
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    .slice(0, 12);
}
