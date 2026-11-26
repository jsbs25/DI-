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
    window.dispatchEvent(new Event(READING_SUMMARY_UPDATED_EVENT));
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
