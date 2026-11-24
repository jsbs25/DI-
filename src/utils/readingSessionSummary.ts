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
    const day = (item.createdAt || '').slice(0, 10);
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
