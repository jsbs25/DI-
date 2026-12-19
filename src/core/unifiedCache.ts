/**
 * ONE 3.0 — Client-Side LRU Cache & Content Deduplication
 * Speeds up Library dictionary lookups, prevents repeated full-text searches,
 * and computes SHA-256 file hashes to prevent duplicate PDF/EPUB imports.
 */

import { recordPerfMetric } from './unifiedCore.ts';

interface LruItem<T> {
  value: T;
  expiresAt: number;
}

class MemoryLruCache<T> {
  private map = new Map<string, LruItem<T>>();
  private readonly maxSize: number;

  constructor(maxSize: number) {
    this.maxSize = maxSize;
  }

  get(key: string): T | null {
    const hit = this.map.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= Date.now()) {
      this.map.delete(key);
      return null;
    }
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.value;
  }

  set(key: string, value: T, ttlMs: number): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, { value, expiresAt: Date.now() + ttlMs });
    while (this.map.size > this.maxSize) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  clear(): void {
    this.map.clear();
  }
}

const DICT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DICT_STORAGE_KEY = 'one-v3-dict-lru';
const DICT_MAX_STORAGE = 200;
const dictMemoryCache = new MemoryLruCache<any>(500);
const searchMemoryCache = new MemoryLruCache<any>(120);

function normalizeLookupKey(word: string, contextSentence?: string): string {
  const w = word.trim().toLowerCase().replace(/[\u064B-\u065F\u0670]/g, '');
  const ctx = (contextSentence || '').trim().slice(0, 64).toLowerCase();
  return `${w}::${ctx}`;
}

function readPersistentDictEntry(key: string): any | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DICT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, LruItem<any>>;
    const hit = parsed[key];
    if (!hit || hit.expiresAt <= Date.now()) return null;
    return hit.value;
  } catch {
    return null;
  }
}

function writePersistentDictEntry(key: string, value: any): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(DICT_STORAGE_KEY);
    const parsed: Record<string, LruItem<any>> = raw ? JSON.parse(raw) : {};
    const now = Date.now();
    parsed[key] = { value, expiresAt: now + DICT_CACHE_TTL_MS };
    const entries = Object.entries(parsed)
      .filter(([, v]) => v && v.expiresAt > now)
      .sort((a, b) => b[1].expiresAt - a[1].expiresAt)
      .slice(0, DICT_MAX_STORAGE);
    window.localStorage.setItem(DICT_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore quota errors
  }
}

export async function cachedDictionaryLookup(
  word: string,
  contextSentence?: string,
): Promise<{ entry: any; cached: boolean; elapsedMs: number } | null> {
  const started = performance.now();
  const cleanWord = word.trim();
  if (!cleanWord) return null;

  const key = normalizeLookupKey(cleanWord, contextSentence);
  const memHit = dictMemoryCache.get(key);
  if (memHit) {
    const elapsedMs = Math.max(0.1, performance.now() - started);
    recordPerfMetric('library.dict.lookup', elapsedMs, true);
    return { entry: memHit, cached: true, elapsedMs };
  }

  const diskHit = readPersistentDictEntry(key);
  if (diskHit) {
    dictMemoryCache.set(key, diskHit, DICT_CACHE_TTL_MS);
    const elapsedMs = Math.max(0.2, performance.now() - started);
    recordPerfMetric('library.dict.lookup', elapsedMs, true);
    return { entry: diskHit, cached: true, elapsedMs };
  }

  try {
    const res = await fetch('/api/unified/dictionary/lookup', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ word: cleanWord, contextSentence: contextSentence || '' }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.success || !data.entry) return null;
    const elapsedMs = performance.now() - started;
    dictMemoryCache.set(key, data.entry, DICT_CACHE_TTL_MS);
    writePersistentDictEntry(key, data.entry);
    recordPerfMetric('library.dict.lookup', elapsedMs, Boolean(data.cached));
    return { entry: data.entry, cached: Boolean(data.cached), elapsedMs };
  } catch {
    return null;
  }
}

export function getCachedClientSearch<T>(scope: string, query: string): T | null {
  return searchMemoryCache.get(`${scope}::${query.trim().toLowerCase()}`) as T | null;
}

export function setCachedClientSearch<T>(scope: string, query: string, value: T, ttlMs = 90_000): void {
  searchMemoryCache.set(`${scope}::${query.trim().toLowerCase()}`, value, ttlMs);
}

/**
 * Computes a deterministic SHA-256 fingerprint for an uploaded File/Blob
 * (fast chunked prefix + tail + byteLength fallback for huge files > 40MB
 * so deduplication completes in < 30ms without freezing the UI thread).
 */
export async function computeFileFingerprint(file: File): Promise<string> {
  const MAX_FULL_HASH_BYTES = 40 * 1024 * 1024;
  let buffer: ArrayBuffer;
  if (file.size <= MAX_FULL_HASH_BYTES) {
    buffer = await file.arrayBuffer();
  } else {
    const head = await file.slice(0, 2 * 1024 * 1024).arrayBuffer();
    const tail = await file.slice(Math.max(0, file.size - 2 * 1024 * 1024)).arrayBuffer();
    const sizeBytes = new TextEncoder().encode(`|${file.size}|${file.type}|`);
    const combined = new Uint8Array(head.byteLength + sizeBytes.byteLength + tail.byteLength);
    combined.set(new Uint8Array(head), 0);
    combined.set(sizeBytes, head.byteLength);
    combined.set(new Uint8Array(tail), head.byteLength + sizeBytes.byteLength);
    buffer = combined.buffer;
  }

  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic signature when subtle crypto is unavailable (non-HTTPS LAN)
  const view = new Uint8Array(buffer);
  let hash = 2166136261;
  const step = Math.max(1, Math.floor(view.length / 4096));
  for (let i = 0; i < view.length; i += step) {
    hash ^= view[i];
    hash = Math.imul(hash, 16777619);
  }
  return `fnv_${file.size}_${(hash >>> 0).toString(16)}`;
}

const IMPORT_HASH_REGISTRY_KEY = 'one-v3-book-fingerprints';

export interface ImportedBookFingerprint {
  hash: string;
  bookId: string;
  title: string;
  fileName: string;
  fileSize: number;
  importedAt: string;
}

export function findDuplicateBookFingerprint(hash: string): ImportedBookFingerprint | null {
  if (typeof window === 'undefined' || !hash) return null;
  try {
    const raw = window.localStorage.getItem(IMPORT_HASH_REGISTRY_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, ImportedBookFingerprint>;
    return map[hash] || null;
  } catch {
    return null;
  }
}

export function registerBookFingerprint(entry: ImportedBookFingerprint): void {
  if (typeof window === 'undefined' || !entry.hash) return;
  try {
    const raw = window.localStorage.getItem(IMPORT_HASH_REGISTRY_KEY);
    const map: Record<string, ImportedBookFingerprint> = raw ? JSON.parse(raw) : {};
    map[entry.hash] = entry;
    window.localStorage.setItem(IMPORT_HASH_REGISTRY_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota errors
  }
}
