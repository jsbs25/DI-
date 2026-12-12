/**
 * Bounded LRU Response Cache for Digital Library AI (explain, translate, summary, QA).
 * Guarantees 0ms instant repeat answers while bounding memory strictly (max 450 entries, 25-min TTL).
 */
import { createHash } from 'node:crypto';

interface CachedAiResponse {
  content: string;
  modelLabel?: string;
  expiresAt: number;
}

export class LibraryAiLruCache {
  private readonly store = new Map<string, CachedAiResponse>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries = 450, ttlMs = 25 * 60_000) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  get(key: string): { content: string; modelLabel?: string } | null {
    const hit = this.store.get(key);
    if (!hit) return null;
    if (Date.now() > hit.expiresAt) {
      this.store.delete(key);
      return null;
    }
    this.store.delete(key);
    this.store.set(key, hit);
    return { content: hit.content, modelLabel: hit.modelLabel };
  }

  set(key: string, content: string, modelLabel?: string): void {
    const trimmed = String(content || '').trim();
    if (!trimmed) return;
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(key, {
      content: trimmed,
      modelLabel,
      expiresAt: Date.now() + this.ttlMs,
    });
  }
}

export function buildLibraryAiCacheKey(parts: Record<string, unknown>): string {
  const stable = Object.keys(parts)
    .sort()
    .map((k) => `${k}:${String(parts[k] ?? '').trim()}`)
    .join('|');
  return createHash('sha256').update(stable).digest('hex').slice(0, 32);
}

export const libraryAiResponseCache = new LibraryAiLruCache(450, 25 * 60_000);
