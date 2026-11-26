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

export interface DailyStudySnapshot {
  dayKey: string;
  dateLabelZh: string;
  dateLabelEn: string;
  score: number;
  grade: string;
  labelZh: string;
  labelEn: string;
  pagesRead: number;
  bookCount: number;
  summaryCount: number;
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
} {
  if (pages <= 0 && books <= 0 && summaries <= 0) {
    return { score: 0, grade: '—', labelZh: '待开启', labelEn: 'Ready' };
  }
  const raw = Math.min(100, Math.round(pages * 4 + books * 14 + summaries * 20));
  const score = Math.max(12, raw);
  if (score >= 90) return { score, grade: 'S', labelZh: '卓越', labelEn: 'Mastery' };
  if (score >= 75) return { score, grade: 'A+', labelZh: '优秀', labelEn: 'Excellent' };
  if (score >= 55) return { score, grade: 'A', labelZh: '良好', labelEn: 'Great' };
  return { score, grade: 'B', labelZh: '精进中', labelEn: 'Growing' };
}

function cleanPlainSummaryExcerpt(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*_>`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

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
