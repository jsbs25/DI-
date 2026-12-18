/**
 * 客户端 IndexedDB PDF 页级识字持久化缓存（支持数百页阿拉伯语经典无配额上限秒开）。
 *
 * 存储结构：{ key: `${bookKey}::p${page}`, bookKey, page, text, stage: 'draft' | 'refined', updatedAt }
 * 同时提供内存镜像 Map，确保翻页命中严格 0ms 同步可读。
 */

export interface CachedPdfPageOcrRecord {
  key: string;
  bookKey: string;
  page: number;
  text: string;
  stage: 'draft' | 'refined';
  updatedAt: number;
}

const DB_NAME = 'earth_one_pdf_ocr_pages_v1';
const STORE_NAME = 'pages';
const MAX_MEM_PAGES = 240;

const memCache = new Map<string, CachedPdfPageOcrRecord>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function makePageKey(bookKey: string, page: number): string {
  return `${bookKey}::p${page}`;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('by_book', 'bookKey', { unique: false });
          store.createIndex('by_updated', 'updatedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function touchMem(rec: CachedPdfPageOcrRecord): void {
  memCache.delete(rec.key);
  memCache.set(rec.key, rec);
  while (memCache.size > MAX_MEM_PAGES) {
    const oldest = memCache.keys().next().value;
    if (!oldest) break;
    memCache.delete(oldest);
  }
}

/** 0ms 同步读取内存镜像 */
export function getMemoryCachedPdfPage(bookKey: string, page: number): CachedPdfPageOcrRecord | null {
  if (!bookKey || !page) return null;
  const hit = memCache.get(makePageKey(bookKey, page));
  if (!hit) return null;
  touchMem(hit);
  return hit;
}

/** 异步从 IndexedDB 读取单页缓存（首次打开书时几毫秒命中） */
export async function loadCachedPdfPage(bookKey: string, page: number): Promise<CachedPdfPageOcrRecord | null> {
  const mem = getMemoryCachedPdfPage(bookKey, page);
  if (mem) return mem;
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(makePageKey(bookKey, page));
      req.onsuccess = () => {
        const rec = req.result as CachedPdfPageOcrRecord | undefined;
        if (rec && rec.text) {
          touchMem(rec);
          resolve(rec);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** 整本批量预加载已缓存页进内存（打开书瞬间异步调用，让所有读过的页 0ms 瞬开） */
export async function hydrateBookCachedPages(bookKey: string): Promise<Map<number, CachedPdfPageOcrRecord>> {
  const out = new Map<number, CachedPdfPageOcrRecord>();
  if (!bookKey) return out;
  const db = await openDb();
  if (!db) return out;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const idx = tx.objectStore(STORE_NAME).index('by_book');
      const req = idx.getAll(bookKey);
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as CachedPdfPageOcrRecord[]) : [];
        for (const r of rows) {
          if (r && typeof r.page === 'number' && r.text) {
            touchMem(r);
            out.set(r.page, r);
          }
        }
        resolve(out);
      };
      req.onerror = () => resolve(out);
    } catch {
      resolve(out);
    }
  });
}

/** 写入单页识字结果（若已有 refined 版本，不让旧 draft 覆盖） */
export async function saveCachedPdfPage(
  bookKey: string,
  page: number,
  text: string,
  stage: 'draft' | 'refined',
): Promise<void> {
  const clean = String(text || '').trim();
  if (!bookKey || !page || !clean) return;
  const key = makePageKey(bookKey, page);
  const existing = memCache.get(key);
  if (existing && existing.stage === 'refined' && stage === 'draft') {
    return;
  }
  const rec: CachedPdfPageOcrRecord = {
    key,
    bookKey,
    page,
    text: clean,
    stage,
    updatedAt: Date.now(),
  };
  touchMem(rec);
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(rec);
  } catch {
    // Non-fatal quota error
  }
}
