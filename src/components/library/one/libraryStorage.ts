import type { Book, BookAnnotation, BookChapterOutline, BookSegmentItem, BookReadingLocation } from '../../../types/index.ts';
import type { CustomCollection, OfflineBookCacheRecord, ShelfMetaFallback } from './libraryTypes.ts';
import { getVaultBookBlob, putVaultBookBlob, removeVaultBookBlob } from './opfsBookVault.ts';

const DB_NAME = 'one-library-2.0-offline';
const DB_VERSION = 3;
const STORE_OFFLINE_CACHE = 'books_cache';
const STORE_LOCAL_IMPORTS = 'local_imports';
const STORE_LOCAL_BINARIES = 'local_binaries';
const STORE_PENDING_IMPORTS = 'pending_imports';
const STORE_READER_LOCATIONS = 'reader_locations';

const COLLECTIONS_KEY = 'one_library_v2_collections';
const SHELF_META_KEY = 'one_library_v2_shelf_meta';
const LOCAL_ANNOTATIONS_KEY = 'one_library_v2_annotations';
const VIEW_PREFS_KEY = 'one_library_v2_view_prefs';

export interface PendingLocalImportSync {
  bookId: string;
  ownerId: string;
  filename: string;
  mimeType: string;
  title: string;
  author: string;
  language: string;
  publisher?: string;
  year?: string;
  description?: string;
  coverImageBase64?: string;
  pageCount?: number;
  cleanPages?: number;
  chapters: Array<{ id: string; title: string; content: string }>;
  createdAt: string;
}

export function filterPendingLocalImportSyncs(items: PendingLocalImportSync[], ownerId: string): PendingLocalImportSync[] {
  const normalizedOwnerId = String(ownerId || '').trim();
  if (!normalizedOwnerId) return [];
  return items.filter((item) => item.ownerId === normalizedOwnerId);
}

function canUseIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

let sharedDbPromise: Promise<IDBDatabase> | null = null;

function openLibraryDb(): Promise<IDBDatabase> {
  if (sharedDbPromise) return sharedDbPromise;
  sharedDbPromise = new Promise((resolve, reject) => {
    if (!canUseIndexedDb()) {
      sharedDbPromise = null;
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_OFFLINE_CACHE)) {
        db.createObjectStore(STORE_OFFLINE_CACHE, { keyPath: 'bookId' });
      }
      if (!db.objectStoreNames.contains(STORE_LOCAL_IMPORTS)) {
        db.createObjectStore(STORE_LOCAL_IMPORTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_LOCAL_BINARIES)) {
        db.createObjectStore(STORE_LOCAL_BINARIES, { keyPath: 'bookId' });
      }
      if (!db.objectStoreNames.contains(STORE_PENDING_IMPORTS)) {
        db.createObjectStore(STORE_PENDING_IMPORTS, { keyPath: 'bookId' });
      }
      // Additive v3 store: prior book/import/cache stores and their contents remain untouched.
      if (!db.objectStoreNames.contains(STORE_READER_LOCATIONS)) {
        db.createObjectStore(STORE_READER_LOCATIONS, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        sharedDbPromise = null;
      };
      db.onclose = () => {
        sharedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      sharedDbPromise = null;
      reject(req.error || new Error('Failed to open IndexedDB'));
    };
  });
  return sharedDbPromise;
}

interface StoredReaderLocation {
  key: string;
  ownerId: string;
  bookId: string;
  record: BookReadingLocation;
}

function readerLocationKey(bookId: string, ownerId = 'guest'): string {
  return `${String(ownerId || 'guest').trim() || 'guest'}::${String(bookId || '').trim()}`;
}

/** Offline-first mirror of the current account's format-aware reading position. */
export async function saveBookReaderLocation(
  record: BookReadingLocation,
  ownerId = 'guest'
): Promise<boolean> {
  if (!record?.bookId || !canUseIndexedDb()) return false;
  try {
    const db = await openLibraryDb();
    const normalizedOwner = String(ownerId || 'guest').trim() || 'guest';
    const key = readerLocationKey(record.bookId, normalizedOwner);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_READER_LOCATIONS, 'readwrite');
      const store = tx.objectStore(STORE_READER_LOCATIONS);
      const req = store.get(key);
      req.onsuccess = () => {
        const existing = req.result as StoredReaderLocation | undefined;
        const existingTime = Date.parse(existing?.record?.updatedAt || '');
        const incomingTime = Date.parse(record.updatedAt);
        if (!existing || !Number.isFinite(existingTime) || !Number.isFinite(incomingTime) || incomingTime >= existingTime) {
          store.put({ key, ownerId: normalizedOwner, bookId: record.bookId, record } satisfies StoredReaderLocation);
        }
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Reader location transaction aborted'));
    });
    return true;
  } catch {
    return false;
  }
}

export async function loadBookReaderLocation(
  bookId: string,
  ownerId = 'guest'
): Promise<BookReadingLocation | null> {
  if (!bookId || !canUseIndexedDb()) return null;
  try {
    const db = await openLibraryDb();
    const key = readerLocationKey(bookId, ownerId);
    return await new Promise<BookReadingLocation | null>((resolve, reject) => {
      const tx = db.transaction(STORE_READER_LOCATIONS, 'readonly');
      const req = tx.objectStore(STORE_READER_LOCATIONS).get(key);
      req.onsuccess = () => {
        const row = req.result as StoredReaderLocation | undefined;
        resolve(row?.record?.bookId === bookId ? row.record : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

// Fast in-memory LRU cache for recently imported/opened PDF & EPUB binaries (0ms reopen)
const MEMORY_BINARY_MAX_ITEMS = 4;
const MEMORY_BINARY_MAX_BYTES = 80 * 1024 * 1024;
const memoryBinaries = new Map<string, { data: ArrayBuffer; mimeType: string }>();

function putMemoryBookBinary(bookId: string, data: ArrayBuffer, mimeType: string): void {
  if (!bookId || !data || data.byteLength === 0 || data.byteLength > MEMORY_BINARY_MAX_BYTES) return;
  if (memoryBinaries.has(bookId)) memoryBinaries.delete(bookId);
  memoryBinaries.set(bookId, { data, mimeType });
  let totalBytes = 0;
  for (const entry of memoryBinaries.values()) totalBytes += entry.data.byteLength;
  while (memoryBinaries.size > MEMORY_BINARY_MAX_ITEMS || totalBytes > MEMORY_BINARY_MAX_BYTES) {
    const oldestKey = memoryBinaries.keys().next().value;
    if (!oldestKey || oldestKey === bookId) break;
    const removed = memoryBinaries.get(oldestKey);
    memoryBinaries.delete(oldestKey);
    totalBytes -= removed?.data.byteLength || 0;
  }
}

export function getMemoryBookBinary(bookId: string): { data: ArrayBuffer; mimeType: string } | null {
  const hit = memoryBinaries.get(bookId);
  if (!hit) return null;
  // Refresh LRU order
  memoryBinaries.delete(bookId);
  memoryBinaries.set(bookId, hit);
  return hit;
}

export async function saveOfflineBookCache(record: OfflineBookCacheRecord): Promise<boolean> {
  if (!canUseIndexedDb()) return false;
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_OFFLINE_CACHE, 'readwrite');
      tx.objectStore(STORE_OFFLINE_CACHE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

export async function loadOfflineBookCache(bookId: string): Promise<OfflineBookCacheRecord | null> {
  if (!canUseIndexedDb() || !bookId) return null;
  try {
    const db = await openLibraryDb();
    const result = await new Promise<OfflineBookCacheRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_OFFLINE_CACHE, 'readonly');
      const req = tx.objectStore(STORE_OFFLINE_CACHE).get(bookId);
      req.onsuccess = () => resolve((req.result as OfflineBookCacheRecord) || null);
      req.onerror = () => reject(req.error);
    });
    return result;
  } catch {
    return null;
  }
}

export async function removeOfflineBookCache(bookId: string): Promise<boolean> {
  if (!canUseIndexedDb() || !bookId) return false;
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_OFFLINE_CACHE, 'readwrite');
      tx.objectStore(STORE_OFFLINE_CACHE).delete(bookId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

export async function listOfflineCachedBookIds(): Promise<string[]> {
  if (!canUseIndexedDb()) return [];
  try {
    const db = await openLibraryDb();
    const keys = await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(STORE_OFFLINE_CACHE, 'readonly');
      const req = tx.objectStore(STORE_OFFLINE_CACHE).getAllKeys();
      req.onsuccess = () => resolve((req.result || []).map((k) => String(k)));
      req.onerror = () => reject(req.error);
    });
    return keys;
  } catch {
    return [];
  }
}

export function filterLocalImportedBooksByOwner(books: Book[], ownerId: string): Book[] {
  const normalizedOwnerId = String(ownerId || '').trim();
  if (!normalizedOwnerId) return [];
  // Legacy records without ownerId remain stored but are never exposed to an account.
  return books.filter((book) => book.ownerId === normalizedOwnerId);
}

export async function saveLocalImportedBook(book: Book, ownerId: string): Promise<boolean> {
  const normalizedOwnerId = String(ownerId || '').trim();
  if (!canUseIndexedDb() || !normalizedOwnerId) return false;
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_LOCAL_IMPORTS, 'readwrite');
      tx.objectStore(STORE_LOCAL_IMPORTS).put({ ...book, ownerId: normalizedOwnerId });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

export async function loadLocalImportedBooks(ownerId: string): Promise<Book[]> {
  if (!canUseIndexedDb() || !String(ownerId || '').trim()) return [];
  try {
    const db = await openLibraryDb();
    const items = await new Promise<Book[]>((resolve, reject) => {
      const tx = db.transaction(STORE_LOCAL_IMPORTS, 'readonly');
      const req = tx.objectStore(STORE_LOCAL_IMPORTS).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as Book[]) : []);
      req.onerror = () => reject(req.error);
    });
    return filterLocalImportedBooksByOwner(items, ownerId);
  } catch {
    return [];
  }
}

export function canDeleteUserBook(book: Pick<Book, 'id' | 'ownerId'> | null | undefined, ownerId = 'guest'): boolean {
  if (!book) return false;
  if (book.id.startsWith('local_')) return true;
  if (!book.ownerId) return false;
  return book.ownerId === ownerId || (ownerId === 'guest' && book.ownerId === 'guest');
}

export async function removeLocalImportedBook(bookId: string, ownerId?: string): Promise<boolean> {
  if (!bookId) return false;
  memoryBinaries.delete(bookId);
  void removeVaultBookBlob(`bin:${bookId}`);
  if (!canUseIndexedDb()) return true;
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORE_LOCAL_IMPORTS, STORE_LOCAL_BINARIES, STORE_OFFLINE_CACHE, STORE_PENDING_IMPORTS],
        'readwrite'
      );
      const importsStore = tx.objectStore(STORE_LOCAL_IMPORTS);
      if (ownerId) {
        const getReq = importsStore.get(bookId);
        getReq.onsuccess = () => {
          const rec = getReq.result as Book | undefined;
          if (!rec || !rec.ownerId || rec.ownerId === ownerId) {
            importsStore.delete(bookId);
          }
        };
      } else {
        importsStore.delete(bookId);
      }
      tx.objectStore(STORE_LOCAL_BINARIES).delete(bookId);
      tx.objectStore(STORE_OFFLINE_CACHE).delete(bookId);
      tx.objectStore(STORE_PENDING_IMPORTS).delete(bookId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

export async function saveLocalBookBinary(bookId: string, data: ArrayBuffer, mimeType: string): Promise<boolean> {
  if (!bookId) return false;
  putMemoryBookBinary(bookId, data, mimeType);
  void putVaultBookBlob(`bin:${bookId}`, data, mimeType);
  if (!canUseIndexedDb()) return false;
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_LOCAL_BINARIES, 'readwrite');
      tx.objectStore(STORE_LOCAL_BINARIES).put({ bookId, data, mimeType, savedAt: new Date().toISOString() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

export async function loadLocalBookBinary(bookId: string): Promise<{ data: ArrayBuffer; mimeType: string } | null> {
  if (!bookId) return null;
  const memHit = getMemoryBookBinary(bookId);
  if (memHit) return memHit;
  // Check OPFS zero-copy vault before opening IndexedDB blob store
  try {
    const opfsBlob = await getVaultBookBlob(`bin:${bookId}`);
    if (opfsBlob && opfsBlob.size > 0) {
      const data = await opfsBlob.arrayBuffer();
      const mimeType = opfsBlob.type || 'application/octet-stream';
      putMemoryBookBinary(bookId, data, mimeType);
      return { data, mimeType };
    }
  } catch {
    // Fall through to IndexedDB
  }
  if (!canUseIndexedDb()) return null;
  try {
    const db = await openLibraryDb();
    const rec = await new Promise<{ data: ArrayBuffer; mimeType: string } | null>((resolve, reject) => {
      const tx = db.transaction(STORE_LOCAL_BINARIES, 'readonly');
      const req = tx.objectStore(STORE_LOCAL_BINARIES).get(bookId);
      req.onsuccess = () => resolve(req.result ? { data: req.result.data, mimeType: req.result.mimeType } : null);
      req.onerror = () => reject(req.error);
    });
    if (rec?.data) {
      putMemoryBookBinary(bookId, rec.data, rec.mimeType);
      void putVaultBookBlob(`bin:${bookId}`, rec.data, rec.mimeType);
    }
    return rec;
  } catch {
    return null;
  }
}

export async function savePendingLocalImportSync(item: PendingLocalImportSync): Promise<boolean> {
  if (!canUseIndexedDb() || !item.bookId || !item.ownerId || item.ownerId === 'guest') return false;
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PENDING_IMPORTS, 'readwrite');
      tx.objectStore(STORE_PENDING_IMPORTS).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

export async function listPendingLocalImportSyncs(ownerId: string): Promise<PendingLocalImportSync[]> {
  if (!canUseIndexedDb() || !String(ownerId || '').trim() || ownerId === 'guest') return [];
  try {
    const db = await openLibraryDb();
    const items = await new Promise<PendingLocalImportSync[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PENDING_IMPORTS, 'readonly');
      const req = tx.objectStore(STORE_PENDING_IMPORTS).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result as PendingLocalImportSync[] : []);
      req.onerror = () => reject(req.error);
    });
    return filterPendingLocalImportSyncs(items, ownerId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}

export async function removePendingLocalImportSync(bookId: string, ownerId: string): Promise<boolean> {
  if (!canUseIndexedDb() || !bookId || !ownerId || ownerId === 'guest') return false;
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PENDING_IMPORTS, 'readwrite');
      const store = tx.objectStore(STORE_PENDING_IMPORTS);
      const req = store.get(bookId);
      req.onsuccess = () => {
        if (req.result?.ownerId === ownerId) store.delete(bookId);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

export function buildOfflineCachePayload(
  book: Pick<Book, 'id' | 'title' | 'author' | 'language'>,
  outline: BookChapterOutline[],
  segments: BookSegmentItem[]
): OfflineBookCacheRecord {
  const totalChars = segments.reduce((acc, s) => acc + (s.text?.length || 0), 0);
  return {
    bookId: book.id,
    title: book.title,
    author: book.author,
    language: book.language,
    outline,
    segments,
    cachedAt: new Date().toISOString(),
    totalChars,
  };
}

// ---- Collections & Shelf Metadata Fallback (localStorage) ----

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function accountStorageKey(baseKey: string, ownerId = 'guest'): string {
  const owner = String(ownerId || 'guest').trim() || 'guest';
  return `${baseKey}:${encodeURIComponent(owner)}`;
}

export function loadLibraryCollections(ownerId = 'guest'): CustomCollection[] {
  const key = accountStorageKey(COLLECTIONS_KEY, ownerId);
  const fallback = ownerId === 'guest' ? safeReadJson<CustomCollection[]>(COLLECTIONS_KEY, []) : [];
  const list = safeReadJson<CustomCollection[]>(key, fallback);
  return Array.isArray(list) ? list : [];
}

export function saveLibraryCollections(collections: CustomCollection[], ownerId = 'guest'): void {
  safeWriteJson(accountStorageKey(COLLECTIONS_KEY, ownerId), collections.slice(0, 40));
}

export function loadShelfMetaFallbackMap(ownerId = 'guest'): Record<string, ShelfMetaFallback> {
  const key = accountStorageKey(SHELF_META_KEY, ownerId);
  const fallback = ownerId === 'guest' ? safeReadJson<Record<string, ShelfMetaFallback>>(SHELF_META_KEY, {}) : {};
  const map = safeReadJson<Record<string, ShelfMetaFallback>>(key, fallback);
  return map && typeof map === 'object' ? map : {};
}

export function saveShelfMetaFallback(bookId: string, patch: Partial<ShelfMetaFallback>, ownerId = 'guest'): Record<string, ShelfMetaFallback> {
  const map = loadShelfMetaFallbackMap(ownerId);
  const prev = map[bookId] || { updatedAt: new Date().toISOString() };
  map[bookId] = {
    ...prev,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  safeWriteJson(accountStorageKey(SHELF_META_KEY, ownerId), map);
  return map;
}

export function loadLibraryViewPrefs(): { viewMode: 'grid' | 'list' | 'shelf'; sortBy: string } {
  const prefs = safeReadJson<{ viewMode?: 'grid' | 'list' | 'shelf'; sortBy?: string }>(VIEW_PREFS_KEY, {});
  return {
    viewMode: prefs.viewMode === 'list' || prefs.viewMode === 'shelf' ? prefs.viewMode : 'grid',
    sortBy: typeof prefs.sortBy === 'string' ? prefs.sortBy : 'recent',
  };
}

export function saveLibraryViewPrefs(prefs: { viewMode: 'grid' | 'list' | 'shelf'; sortBy: string }): void {
  safeWriteJson(VIEW_PREFS_KEY, prefs);
}

// ---- Local Annotations Mirror (for offline / local-only books) ----

function annotationStorageKey(ownerId = 'shared'): string {
  return `${LOCAL_ANNOTATIONS_KEY}:${encodeURIComponent(String(ownerId || 'shared').trim() || 'shared')}`;
}

export function loadLocalAnnotations(bookId: string, ownerId = 'shared'): BookAnnotation[] {
  const all = safeReadJson<Record<string, BookAnnotation[]>>(
    annotationStorageKey(ownerId),
    ownerId === 'shared' ? safeReadJson<Record<string, BookAnnotation[]>>(LOCAL_ANNOTATIONS_KEY, {}) : {}
  );
  const list = all[bookId];
  return Array.isArray(list) ? list : [];
}

export function loadAllLocalAnnotations(ownerId = 'shared'): Record<string, BookAnnotation[]> {
  const merged: Record<string, BookAnnotation[]> = {};
  const sources: Array<Record<string, BookAnnotation[]>> = [];
  if (ownerId && ownerId !== 'shared') {
    sources.push(safeReadJson<Record<string, BookAnnotation[]>>(annotationStorageKey(ownerId), {}));
  }
  sources.push(safeReadJson<Record<string, BookAnnotation[]>>(annotationStorageKey('shared'), {}));
  sources.push(safeReadJson<Record<string, BookAnnotation[]>>(LOCAL_ANNOTATIONS_KEY, {}));
  for (const map of sources) {
    if (!map || typeof map !== 'object') continue;
    for (const [bookId, list] of Object.entries(map)) {
      if (!Array.isArray(list) || list.length === 0) continue;
      const existing = merged[bookId] || [];
      const seen = new Set(existing.map((a) => a.id));
      for (const ann of list) {
        if (!ann || !ann.id || seen.has(ann.id)) continue;
        seen.add(ann.id);
        existing.push(ann);
      }
      merged[bookId] = existing;
    }
  }
  return merged;
}

export function saveLocalAnnotation(bookId: string, ann: BookAnnotation, ownerId = 'shared'): BookAnnotation[] {
  const key = annotationStorageKey(ownerId);
  const all = safeReadJson<Record<string, BookAnnotation[]>>(
    key,
    ownerId === 'shared' ? safeReadJson<Record<string, BookAnnotation[]>>(LOCAL_ANNOTATIONS_KEY, {}) : {}
  );
  const existing = Array.isArray(all[bookId]) ? all[bookId] : [];
  const next = [ann, ...existing.filter((a) => a.id !== ann.id)].slice(0, 400);
  all[bookId] = next;
  safeWriteJson(key, all);
  return next;
}

export function deleteLocalAnnotation(bookId: string, annId: string, ownerId = 'shared'): BookAnnotation[] {
  const key = annotationStorageKey(ownerId);
  const all = safeReadJson<Record<string, BookAnnotation[]>>(
    key,
    ownerId === 'shared' ? safeReadJson<Record<string, BookAnnotation[]>>(LOCAL_ANNOTATIONS_KEY, {}) : {}
  );
  const existing = Array.isArray(all[bookId]) ? all[bookId] : [];
  const next = existing.filter((a) => a.id !== annId);
  all[bookId] = next;
  safeWriteJson(key, all);
  return next;
}

/**
 * Pure non-destructive duplicate matcher used before importing files.
 */
export function findDuplicateBookMatch(
  existingBooks: Book[],
  candidate: { id?: string; title: string; author?: string; hashPrefix?: string }
): Book | null {
  const normTitle = candidate.title.trim().toLowerCase().replace(/\s+/g, ' ');
  const normAuthor = (candidate.author || '').trim().toLowerCase().replace(/\s+/g, ' ');

  for (const book of existingBooks) {
    if (candidate.id && book.id === candidate.id) return book;
    if (candidate.hashPrefix && book.id.includes(candidate.hashPrefix)) return book;
    const bt = String(book.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const ba = String(book.author || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (normTitle.length >= 2 && bt === normTitle) {
      if (!normAuthor || !ba || ba === normAuthor) return book;
    }
  }
  return null;
}

// ---- Daily Reading Goal Persistence (Account-Scoped) ----

const DAILY_GOAL_KEY = 'one_library_v2_daily_goal';

export interface DailyReadingGoalState {
  dateKey: string;
  secondsToday: number;
  goalMinutes: number;
}

export function getLocalDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const DAILY_READING_LOG_KEY = 'one_library_v2_daily_log';

export interface ReadingHistorySummary {
  streakDays: number;
  weeklyMinutes: number;
  todayMinutes: number;
  dailyLog: Record<string, number>;
}

export function loadDailyReadingGoalState(ownerId = 'guest', now = new Date()): DailyReadingGoalState {
  const today = getLocalDateKey(now);
  const key = accountStorageKey(DAILY_GOAL_KEY, ownerId);
  const saved = safeReadJson<Partial<DailyReadingGoalState>>(key, {});
  const goalMinutes =
    typeof saved.goalMinutes === 'number' && saved.goalMinutes >= 1 && saved.goalMinutes <= 240
      ? Math.round(saved.goalMinutes)
      : 5;
  const secondsToday =
    saved.dateKey === today && typeof saved.secondsToday === 'number' && saved.secondsToday >= 0
      ? Math.round(saved.secondsToday)
      : 0;
  return { dateKey: today, secondsToday, goalMinutes };
}

export function addDailyReadingSeconds(
  ownerId = 'guest',
  deltaSeconds: number,
  now = new Date()
): DailyReadingGoalState {
  const current = loadDailyReadingGoalState(ownerId, now);
  const delta = Math.max(0, Math.round(deltaSeconds));
  const next: DailyReadingGoalState = {
    dateKey: current.dateKey,
    secondsToday: Math.min(86_400, current.secondsToday + delta),
    goalMinutes: current.goalMinutes,
  };
  safeWriteJson(accountStorageKey(DAILY_GOAL_KEY, ownerId), next);

  // Maintain a rolling 45-day daily reading seconds log for streak & weekly stats
  const logKey = accountStorageKey(DAILY_READING_LOG_KEY, ownerId);
  const log = safeReadJson<Record<string, number>>(logKey, {});
  const prevSecs = typeof log[current.dateKey] === 'number' ? log[current.dateKey] : 0;
  log[current.dateKey] = Math.min(86_400, Math.max(prevSecs + delta, next.secondsToday));
  const sortedKeys = Object.keys(log).sort();
  if (sortedKeys.length > 45) {
    for (const k of sortedKeys.slice(0, sortedKeys.length - 45)) delete log[k];
  }
  safeWriteJson(logKey, log);
  return next;
}

export function loadReadingHistorySummary(ownerId = 'guest', now = new Date()): ReadingHistorySummary {
  const goal = loadDailyReadingGoalState(ownerId, now);
  const logKey = accountStorageKey(DAILY_READING_LOG_KEY, ownerId);
  const rawLog = safeReadJson<Record<string, number>>(logKey, {});
  const dailyLog: Record<string, number> = { ...rawLog };
  const todayKey = getLocalDateKey(now);
  if (goal.secondsToday > (dailyLog[todayKey] || 0)) {
    dailyLog[todayKey] = goal.secondsToday;
  }

  // Weekly minutes (last 7 local calendar days including today)
  let weeklySeconds = 0;
  for (let i = 0; i < 7; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    weeklySeconds += Math.max(0, Number(dailyLog[getLocalDateKey(d)] || 0));
  }

  // Streak days: consecutive days with >= 60s reading ending today (or yesterday if today not started yet)
  let streakDays = 0;
  const startOffset = (dailyLog[todayKey] || 0) >= 60 ? 0 : 1;
  for (let i = startOffset; i < 45; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    if ((dailyLog[getLocalDateKey(d)] || 0) >= 60) {
      streakDays += 1;
    } else {
      break;
    }
  }

  return {
    streakDays,
    weeklyMinutes: Math.round(weeklySeconds / 60),
    todayMinutes: Math.round((dailyLog[todayKey] || 0) / 60),
    dailyLog,
  };
}

export function saveDailyReadingGoalMinutes(ownerId = 'guest', goalMinutes: number): DailyReadingGoalState {
  const current = loadDailyReadingGoalState(ownerId);
  const next: DailyReadingGoalState = {
    dateKey: current.dateKey,
    secondsToday: current.secondsToday,
    goalMinutes: Math.max(1, Math.min(240, Math.round(goalMinutes))),
  };
  safeWriteJson(accountStorageKey(DAILY_GOAL_KEY, ownerId), next);
  return next;
}

