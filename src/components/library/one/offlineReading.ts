/**
 * ONE 阅读器 · 离线阅读缓存（Round 2B P1-2）
 *
 * 只缓存用户已打开过的书的 segments（IndexedDB），不预下载全库。
 * 阅读进度离线队列沿用既有 readerPreferences.queuePendingProgressSync
 * （localStorage 队列 + online 事件自动 flush），本模块只补 segments 缓存：
 * 在线拉到 segments 后写入缓存，离线/请求失败时回退读缓存继续阅读。
 *
 * IndexedDB 不可用（隐私模式/旧浏览器）时静默降级为无缓存，不报错、不阻塞阅读。
 */
import type { BookSegmentItem } from '../../../types/index.ts';

const DB_NAME = 'one-offline-reading';
const DB_VERSION = 1;
const STORE = 'segments';
/** 单书最多缓存的 segment 条数（防 IndexedDB 膨胀；只存已打开过的窗口） */
export const MAX_CACHED_SEGMENTS_PER_BOOK = 600;

interface CachedChunk {
  key: string;
  bookId: string;
  offset: number;
  segments: BookSegmentItem[];
  totalSegments: number;
  savedAt: number;
}

export function chunkKey(bookId: string, offset: number): string {
  return `${bookId}@${Math.max(0, Math.floor(offset) || 0)}`;
}

/** 纯函数：把新拉到的 segments 合并进已缓存集合（按 index 去重、排序、截断）。 */
export function mergeSegments(
  existing: BookSegmentItem[],
  incoming: BookSegmentItem[],
  maxPerBook: number = MAX_CACHED_SEGMENTS_PER_BOOK
): BookSegmentItem[] {
  const byIndex = new Map<number, BookSegmentItem>();
  for (const s of Array.isArray(existing) ? existing : []) {
    if (s && Number.isFinite(s.index)) byIndex.set(s.index, s);
  }
  for (const s of Array.isArray(incoming) ? incoming : []) {
    if (s && Number.isFinite(s.index)) byIndex.set(s.index, s);
  }
  const sorted = [...byIndex.values()].sort((a, b) => a.index - b.index);
  return sorted.slice(0, Math.max(0, maxPerBook));
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** 写入一窗 segments 到离线缓存（失败静默）。 */
export async function cacheSegmentsChunk(
  bookId: string,
  offset: number,
  segments: BookSegmentItem[],
  totalSegments: number
): Promise<void> {
  if (!bookId || !Array.isArray(segments) || segments.length === 0) return;
  const db = await openDb();
  if (!db) return;
  try {
    const chunk: CachedChunk = {
      key: chunkKey(bookId, offset),
      bookId,
      offset: Math.max(0, Math.floor(offset) || 0),
      segments: segments.slice(0, MAX_CACHED_SEGMENTS_PER_BOOK),
      totalSegments: Number(totalSegments) || segments.length,
      savedAt: Date.now(),
    };
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(chunk);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // 缓存失败不影响阅读
  } finally {
    try { db.close(); } catch {}
  }
}

/** 读取离线缓存的一窗 segments；无缓存返回 null。 */
export async function readCachedSegmentsChunk(
  bookId: string,
  offset: number
): Promise<{ segments: BookSegmentItem[]; totalSegments: number } | null> {
  if (!bookId) return null;
  const db = await openDb();
  if (!db) return null;
  try {
    const chunk = await new Promise<CachedChunk | undefined>((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(chunkKey(bookId, offset));
      req.onsuccess = () => resolve(req.result as CachedChunk | undefined);
      req.onerror = () => resolve(undefined);
    });
    if (!chunk || !Array.isArray(chunk.segments) || chunk.segments.length === 0) return null;
    return { segments: chunk.segments, totalSegments: chunk.totalSegments || chunk.segments.length };
  } catch {
    return null;
  } finally {
    try { db.close(); } catch {}
  }
}
