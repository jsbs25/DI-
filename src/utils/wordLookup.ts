/**
 * 点词查词共享链路（独一四级零等待极速版）。
 *
 * 覆盖全站所有阅读器（InstantWordCard / PdfReader2 / AppleBookReader / PdfDocumentViewer）：
 * 1. L0 内置离线核心词库（0ms 零网络请求，含阿拉伯语冠词/介词/人称后缀形态还原与学术英文词干还原）；
 * 2. L1 内存 + localStorage 双层持久化 LRU 缓存（最多 1200 词，30 天有效），重开书/刷新零等待；
 * 3. L2 翻页静默批量预热 `prefetchWordsBatch`（单次最多 20 个难词，自动跳过离线词库已覆盖词）；
 * 4. L3 精确语境单句极速补全 `fetchWordContextMeaningFast`（~400ms）与单次完整查词 `fetchWordLookupEntry`；
 * 5. 客户端并发去重（in-flight dedup），彻底消除重复请求与无效轮询。
 */

import { hasOfflineCoreLexiconEntry, lookupOfflineCoreLexicon } from './offlineCoreLexicon.ts';

export interface WordLookupPayload {
  word: string;
  contextSentence?: string;
  bookTitle?: string;
  lang?: string;
}

export interface WordLookupResult<TEntry> {
  entry: TEntry | null;
  error: string;
}

interface PersistedCacheRecord {
  entry: unknown;
  savedAt: number;
}

const PERSIST_STORAGE_KEY = 'earth-one-word-lookup:v3';
const LEGACY_STORAGE_KEY = 'earth-one-word-lookup:v2';
const MAX_SESSION_CACHE = 1200;
const MAX_PERSIST_CACHE = 800;
const PERSIST_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** 内存级查词缓存（按 LRU 顺序维护，最新命中置尾） */
const sessionCache = new Map<string, PersistedCacheRecord>();
/** 客户端并发去重：同一请求键共享同一个 Promise */
const inFlightRequests = new Map<string, Promise<WordLookupResult<any>>>();
const inFlightContextRequests = new Map<string, Promise<string>>();

let hydratedFromStorage = false;
let persistTimer: number | null = null;

/**
 * 归一化查词键里的词形：
 * - 去除阿语元音/静音/叠音/拉长符（Tashkeel & Tatweel）
 * - 统一 Alif 变体（أ إ آ ٱ -> ا）和 Ya/Alif Maqsura（ى -> ي）
 * - 去除首尾标点，英文转小写
 */
export function normalizeLookupWordKey(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^[\s"'`“”‘’«»()[\]{}<>,.;:!?؟،؛…—–-]+|[\s"'`“”‘’«»()[\]{}<>,.;:!?؟،؛…—–-]+$/g, '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

const PREFETCH_AR_STOP_WORDS = new Set([
  'من', 'في', 'علي', 'إلي', 'الي', 'عن', 'مع', 'هذا', 'هذه', 'ذلك', 'تلك',
  'الذي', 'التي', 'الذين', 'كان', 'كانت', 'يكون', 'ليس', 'كما', 'بين', 'عند',
  'بعد', 'قبل', 'حتي', 'وقد', 'فان', 'لان', 'وهو', 'وهي', 'وهم', 'قال', 'قول',
]);

const PREFETCH_EN_STOP_WORDS = new Set([
  'that', 'this', 'with', 'from', 'they', 'have', 'were', 'been', 'will',
  'would', 'there', 'their', 'about', 'which', 'when', 'what', 'where',
  'your', 'more', 'also', 'some', 'into', 'than', 'then', 'them', 'these',
  'those', 'only', 'very', 'just', 'like', 'over', 'such', 'most', 'many',
  'much', 'even', 'made', 'make', 'could', 'should', 'after', 'before',
  'other', 'first', 'through', 'because', 'between',
]);

/**
 * Extract top high-frequency difficult Arabic/English vocabulary from the visible page.
 * Automatically skips words already covered by the 0ms built-in offline core lexicon
 * so the 20-word batch budget focuses 100% on specialized/rare classical terms!
 */
export function extractWordPrefetchCandidates(rawText: string, limit = 20): string[] {
  const max = Math.max(0, Math.min(24, Math.floor(Number(limit) || 20)));
  if (!max) return [];
  const tokens = String(rawText || '').match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]{2,}|[A-Za-z][A-Za-z'-]{3,}/gu) || [];
  const ranked = new Map<string, { word: string; count: number; firstIndex: number; score: number }>();
  tokens.forEach((token, index) => {
    const normalized = normalizeLookupWordKey(token);
    if (!normalized) return;
    const isArabic = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/u.test(normalized);
    if (isArabic) {
      const letters = normalized.replace(/[^\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/gu, '');
      if (letters.length < 3 || PREFETCH_AR_STOP_WORDS.has(normalized)) return;
    } else if (!/^[a-z][a-z'-]{3,}$/i.test(normalized) || PREFETCH_EN_STOP_WORDS.has(normalized)) {
      return;
    }
    // Skip words already served in 0ms by built-in offline core lexicon
    if (hasOfflineCoreLexiconEntry(token)) return;
    const existing = ranked.get(normalized);
    if (existing) {
      existing.count += 1;
      existing.score += 1.5;
    } else {
      // Favor slightly longer classical/academic terms alongside frequency
      const lengthBonus = Math.min(2.5, Math.max(0, (normalized.length - 4) * 0.35));
      ranked.set(normalized, { word: token, count: 1, firstIndex: index, score: 1 + lengthBonus });
    }
  });
  return Array.from(ranked.values())
    .sort((a, b) => b.score - a.score || b.count - a.count || a.firstIndex - b.firstIndex)
    .slice(0, max)
    .map((item) => item.word);
}

function hydratePersistentCacheOnce(): void {
  if (hydratedFromStorage) return;
  hydratedFromStorage = true;
  if (typeof window === 'undefined') return;
  try {
    const raw =
      window.localStorage.getItem(PERSIST_STORAGE_KEY) ||
      window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    const now = Date.now();
    for (const [k, rec] of Object.entries(parsed as Record<string, PersistedCacheRecord>)) {
      if (!rec || typeof rec !== 'object' || !rec.entry) continue;
      if (typeof rec.savedAt === 'number' && now - rec.savedAt > PERSIST_TTL_MS) continue;
      sessionCache.set(k, { entry: rec.entry, savedAt: rec.savedAt || now });
    }
    while (sessionCache.size > MAX_SESSION_CACHE) {
      const oldest = sessionCache.keys().next().value;
      if (oldest === undefined) break;
      sessionCache.delete(oldest);
    }
  } catch {
    // 忽略损坏或禁用存储的隐私模式错误
  }
}

function schedulePersistCache(): void {
  if (typeof window === 'undefined') return;
  if (persistTimer !== null) return;
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    try {
      const obj: Record<string, PersistedCacheRecord> = {};
      let count = 0;
      const entries = Array.from(sessionCache.entries());
      const slice = entries.slice(Math.max(0, entries.length - MAX_PERSIST_CACHE));
      for (const [k, rec] of slice) {
        const entryAny = rec.entry as { meaning?: string; partial?: boolean } | null;
        if (!entryAny || !entryAny.meaning) continue;
        obj[k] = rec;
        count += 1;
      }
      if (count > 0) {
        window.localStorage.setItem(PERSIST_STORAGE_KEY, JSON.stringify(obj));
      }
    } catch {
      // 配额满时静默忽略
    }
  }, 600);
}

export function wordLookupCacheKey(word: string, contextSentence: string, lang: string): string {
  const normWord = normalizeLookupWordKey(word) || String(word || '').trim().toLowerCase();
  const normCtx = String(contextSentence || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  return `${normWord}::${normCtx}::${lang || 'zh'}`;
}

export function getCachedWordLookup<TEntry>(key: string): TEntry | null {
  hydratePersistentCacheOnce();
  const hit = sessionCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.savedAt > PERSIST_TTL_MS) {
    sessionCache.delete(key);
    return null;
  }
  sessionCache.delete(key);
  sessionCache.set(key, hit);
  return (hit.entry as TEntry | undefined) ?? null;
}

/**
 * 三级 0ms 本地命中：
 * 1. 精确语境缓存（isExact: true）
 * 2. 基础词条缓存（页面批量预热或跨句查词写入，isExact: false）
 * 3. 内置离线核心词库 + 阿语/英语形态还原（0ms 纯本地，不走网络，isExact: false, fromOffline: true）
 */
export function getCachedWordLookupWithBaseFallback<TEntry>(
  word: string,
  contextSentence: string,
  lang: string,
): { entry: TEntry; isExact: boolean; fromOffline?: boolean } | null {
  const exactKey = wordLookupCacheKey(word, contextSentence, lang);
  const exact = getCachedWordLookup<TEntry>(exactKey);
  if (exact) return { entry: exact, isExact: true };

  if (contextSentence && contextSentence.trim()) {
    const baseKey = wordLookupCacheKey(word, '', lang);
    const base = getCachedWordLookup<TEntry>(baseKey);
    if (base) return { entry: base, isExact: false };
  }

  // L0: Built-in offline core lexicon (0ms zero-network lookup)
  const offlineHit = lookupOfflineCoreLexicon(word, lang);
  if (offlineHit) {
    return {
      entry: offlineHit as unknown as TEntry,
      isExact: !contextSentence || !contextSentence.trim(),
      fromOffline: true,
    };
  }
  return null;
}

export function setCachedWordLookup<TEntry>(key: string, entry: TEntry): void {
  hydratePersistentCacheOnce();
  if (sessionCache.has(key)) {
    sessionCache.delete(key);
  } else if (sessionCache.size >= MAX_SESSION_CACHE) {
    const first = sessionCache.keys().next().value;
    if (first !== undefined) sessionCache.delete(first);
  }
  sessionCache.set(key, { entry, savedAt: Date.now() });

  const parts = key.split('::');
  if (parts.length === 3 && parts[1]) {
    const baseKey = `${parts[0]}::::${parts[2]}`;
    const existingBase = sessionCache.get(baseKey);
    const incomingPartial = Boolean((entry as any)?.partial);
    const existingComplete = Boolean(existingBase && !(existingBase.entry as any)?.partial);
    if (!existingBase || !incomingPartial || !existingComplete) {
      if (sessionCache.has(baseKey)) sessionCache.delete(baseKey);
      sessionCache.set(baseKey, { entry, savedAt: Date.now() });
    }
  }

  schedulePersistCache();
}

/**
 * 单次查词请求（单路极速直出 + 并发去重，不抛异常）。
 */
export async function fetchWordLookupEntry<TEntry extends { partial?: boolean }>(
  payload: WordLookupPayload,
  timeoutMs = 8000,
): Promise<WordLookupResult<TEntry>> {
  // Return complete exact-context cache hits before any request is created.
  // Context-specific queries still revalidate a base-only entry.
  const cachedHit = getCachedWordLookupWithBaseFallback<TEntry>(
    payload.word,
    payload.contextSentence || '',
    payload.lang || 'zh',
  );
  if (
    cachedHit &&
    !cachedHit.entry.partial &&
    (cachedHit.isExact || !payload.contextSentence?.trim())
  ) {
    return { entry: cachedHit.entry, error: '' };
  }

  const dedupKey = `${wordLookupCacheKey(payload.word, payload.contextSentence || '', payload.lang || 'zh')}::${payload.bookTitle || ''}`;
  const existing = inFlightRequests.get(dedupKey);
  if (existing) {
    return existing as Promise<WordLookupResult<TEntry>>;
  }

  const promise = (async (): Promise<WordLookupResult<TEntry>> => {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch('/api/library/ai/lookup-word', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        signal: controller.signal,
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && data?.entry) {
        return { entry: data.entry as TEntry, error: '' };
      }
      return { entry: null, error: typeof data?.error === 'string' ? data.error : '' };
    } catch {
      return { entry: null, error: '' };
    } finally {
      globalThis.clearTimeout(timer);
      inFlightRequests.delete(dedupKey);
    }
  })();

  inFlightRequests.set(dedupKey, promise);
  return promise;
}

/**
 * 极速轻量本句语境义补全（~350-650ms）：
 * 供 0ms 命中的内置离线词条 / 翻页预热词条在后台静默补一句语境精解，不阻塞、不转圈。
 */
export async function fetchWordContextMeaningFast(
  payload: WordLookupPayload,
  timeoutMs = 4200,
): Promise<string> {
  if (!payload.word || !payload.contextSentence?.trim()) return '';
  const dedupKey = `ctx::${wordLookupCacheKey(payload.word, payload.contextSentence, payload.lang || 'zh')}`;
  const existing = inFlightContextRequests.get(dedupKey);
  if (existing) return existing;

  const promise = (async (): Promise<string> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch('/api/library/ai/lookup-context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        signal: controller.signal,
        body: JSON.stringify(payload),
      });
      if (!res.ok) return '';
      const data = await res.json().catch(() => null);
      return typeof data?.contextMeaning === 'string' ? data.contextMeaning.trim() : '';
    } catch {
      return '';
    } finally {
      window.clearTimeout(timer);
      inFlightContextRequests.delete(dedupKey);
    }
  })();

  inFlightContextRequests.set(dedupKey, promise);
  return promise;
}

/**
 * 批量静默预热本页高频难词（单次最多 20 词）：
 * 自动跳过内置离线核心词库与本地缓存已命中的词；
 * 返回的所有词条写入基础词键 + localStorage，用户点词直接 0ms 出卡。
 */
export async function prefetchWordsBatch<TEntry extends { word?: string; partial?: boolean }>(
  rawWords: string[],
  opts: { bookTitle?: string; lang: string; signal?: AbortSignal },
): Promise<number> {
  hydratePersistentCacheOnce();
  const lang = opts.lang || 'zh';
  const seen = new Set<string>();
  const toFetch: string[] = [];

  for (const w of rawWords) {
    const clean = String(w || '').trim();
    if (!clean) continue;
    const norm = normalizeLookupWordKey(clean);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    // Built-in offline lexicon already answers in 0ms
    if (hasOfflineCoreLexiconEntry(clean)) continue;
    const baseKey = wordLookupCacheKey(clean, '', lang);
    const cached = getCachedWordLookup<TEntry>(baseKey);
    if (cached && !cached.partial) continue;
    toFetch.push(clean);
    if (toFetch.length >= 20) break;
  }

  if (toFetch.length === 0) return 0;

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 14000);
  const onExternalAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const res = await fetch('/api/library/ai/lookup-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      signal: controller.signal,
      body: JSON.stringify({
        words: toFetch,
        bookTitle: opts.bookTitle,
        lang,
      }),
    });
    if (!res.ok) return 0;
    const data = await res.json().catch(() => null);
    const entries = data?.entries && typeof data.entries === 'object' ? (data.entries as Record<string, TEntry>) : null;
    if (!entries) return 0;

    let cachedCount = 0;
    for (const [origWord, entry] of Object.entries(entries)) {
      if (!entry) continue;
      const key = wordLookupCacheKey(origWord, '', lang);
      setCachedWordLookup(key, entry);
      if (entry.word && normalizeLookupWordKey(entry.word) !== normalizeLookupWordKey(origWord)) {
        setCachedWordLookup(wordLookupCacheKey(entry.word, '', lang), entry);
      }
      cachedCount += 1;
    }
    return cachedCount;
  } catch {
    return 0;
  } finally {
    window.clearTimeout(timeout);
    opts.signal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * 兼容保留的轻量升级轮询（常规单次直出已直接返回完整条目，仅极端 partial 兜底时最多重试 2 次）。
 */
export function pollWordLookupUpgrade<TEntry extends { partial?: boolean }>(
  payload: WordLookupPayload,
  cacheKey: string,
  isCancelled: () => boolean,
  onUpgrade: (entry: TEntry) => void,
  onGiveUp?: () => void,
): void {
  const delays = [900, 2200];
  const retry = (idx: number) => {
    if (isCancelled()) return;
    if (idx >= delays.length) {
      onGiveUp?.();
      return;
    }
    window.setTimeout(() => {
      if (isCancelled()) return;
      void fetchWordLookupEntry<TEntry>(payload).then(({ entry }) => {
        if (isCancelled() || !entry) {
          retry(idx + 1);
          return;
        }
        setCachedWordLookup(cacheKey, entry);
        onUpgrade(entry);
        if (entry.partial) retry(idx + 1);
      });
    }, delays[idx]);
  };
  retry(0);
}
