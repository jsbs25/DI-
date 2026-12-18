/**
 * 点词查词共享链路（2026-12-04 查词极速升级版）。
 *
 * 覆盖全站所有阅读器（InstantWordCard / PdfReader2 / AppleBookReader / PdfDocumentViewer）：
 * 1. 阿语去元音/统一字母变体 + 英语小写归一化缓存键，带标音/不带标音共用命中；
 * 2. 内存 + localStorage 双层持久化 LRU 缓存（最多 600 词，30 天有效），重开书/刷新零等待；
 * 3. 精确语境键 + 基础词键双级命中：页面预热词点开即 0ms 上屏，同时后台静默补全本句语境义；
 * 4. 客户端并发去重（in-flight dedup），避免预取/点词/轮询重复打同一词；
 * 5. 单次批量预热接口 `prefetchWordsBatch`（走 `/api/library/ai/lookup-batch`），
 *    把原先 8 次串行请求合并为 1 次批量预热，支持阿语 + 英语双语。
 */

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

const PERSIST_STORAGE_KEY = 'earth-one-word-lookup:v2';
const MAX_SESSION_CACHE = 600;
const PERSIST_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** 内存级查词缓存（按 LRU 顺序维护，最新命中置尾） */
const sessionCache = new Map<string, PersistedCacheRecord>();
/** 客户端并发去重：同一请求键共享同一个 Promise */
const inFlightRequests = new Map<string, Promise<WordLookupResult<any>>>();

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
  'من', 'في', 'على', 'إلى', 'الى', 'عن', 'مع', 'هذا', 'هذه', 'ذلك', 'تلك',
  'الذي', 'التي', 'الذين', 'كان', 'كانت', 'يكون', 'ليس', 'كما', 'بين', 'عند',
  'بعد', 'قبل', 'حتى', 'وقد', 'فإن', 'فان', 'لأن', 'لان', 'وهو', 'وهي', 'وهم',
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
 * Extract likely Arabic/English vocabulary from the visible reading surface.
 * This powers silent batch prewarming and never sends the passage itself.
 */
export function extractWordPrefetchCandidates(rawText: string, limit = 12): string[] {
  const max = Math.max(0, Math.min(24, Math.floor(Number(limit) || 12)));
  if (!max) return [];
  const tokens = String(rawText || '').match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]{2,}|[A-Za-z][A-Za-z'-]{3,}/gu) || [];
  const ranked = new Map<string, { word: string; count: number; firstIndex: number }>();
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
    const existing = ranked.get(normalized);
    if (existing) existing.count += 1;
    else ranked.set(normalized, { word: token, count: 1, firstIndex: index });
  });
  return Array.from(ranked.values())
    .sort((a, b) => b.count - a.count || a.firstIndex - b.firstIndex)
    .slice(0, max)
    .map((item) => item.word);
}

function hydratePersistentCacheOnce(): void {
  if (hydratedFromStorage) return;
  hydratedFromStorage = true;
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(PERSIST_STORAGE_KEY);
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
      // 只把最近 400 条且非纯空占位的词条落盘，控制 localStorage 体积
      const entries = Array.from(sessionCache.entries());
      const slice = entries.slice(Math.max(0, entries.length - 400));
      for (const [k, rec] of slice) {
        const entryAny = rec.entry as { meaning?: string; partial?: boolean } | null;
        if (!entryAny || (!entryAny.meaning && entryAny.partial)) continue;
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
  // LRU refresh
  sessionCache.delete(key);
  sessionCache.set(key, hit);
  return (hit.entry as TEntry | undefined) ?? null;
}

/**
 * 双级缓存命中：先查精确语境键，再查基础词键（由页面批量预热或跨句查词写入）。
 * - `isExact === true`：完全匹配当前语境（可直接展示，若 partial 再轮询）
 * - `isExact === false`：命中基础词条（0ms 立即展示，后台可按需补全本句语境义）
 */
export function getCachedWordLookupWithBaseFallback<TEntry>(
  word: string,
  contextSentence: string,
  lang: string,
): { entry: TEntry; isExact: boolean } | null {
  const exactKey = wordLookupCacheKey(word, contextSentence, lang);
  const exact = getCachedWordLookup<TEntry>(exactKey);
  if (exact) return { entry: exact, isExact: true };
  if (contextSentence && contextSentence.trim()) {
    const baseKey = wordLookupCacheKey(word, '', lang);
    const base = getCachedWordLookup<TEntry>(baseKey);
    if (base) return { entry: base, isExact: false };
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

  // 同步写入基础词键（不含 contextSentence），让同一词在同书其他句子/页也能 0ms 首屏命中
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
 * 单次查词请求：9s 硬超时 + 并发去重（服务端竞速预算 1.5s，超时说明链路异常，
 * 不再让骨架屏无限转）。返回 entry 或错误文案，不抛异常。
 */
export async function fetchWordLookupEntry<TEntry extends { partial?: boolean }>(
  payload: WordLookupPayload,
  timeoutMs = 9000,
): Promise<WordLookupResult<TEntry>> {
  // Complete entries are served from the shared local cache before any fetch.
  // Partial entries deliberately revalidate so background enrichment can finish.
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
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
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
      window.clearTimeout(timer);
      inFlightRequests.delete(dedupKey);
    }
  })();

  inFlightRequests.set(dedupKey, promise);
  return promise;
}

/**
 * 批量静默预热一页高频词（单次 HTTP 请求最多 12 词）：
 * 自动跳过本地/持久化缓存已命中的词；返回的所有词条写入基础词键 + localStorage，
 * 用户后续点击任意预热词直接 0ms 出卡。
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
    const baseKey = wordLookupCacheKey(clean, '', lang);
    const cached = getCachedWordLookup<TEntry>(baseKey);
    if (cached && !cached.partial) continue;
    toFetch.push(clean);
    if (toFetch.length >= 12) break;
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
 * partial 升级轮询：服务端先返回快速通道条目（partial），AI 富集在后台跑完写缓存；
 * 客户端加密退避重取，拿到完整版回调升级。isCancelled 返回 true 时停止。
 */
export function pollWordLookupUpgrade<TEntry extends { partial?: boolean }>(
  payload: WordLookupPayload,
  cacheKey: string,
  isCancelled: () => boolean,
  onUpgrade: (entry: TEntry) => void,
  onGiveUp?: () => void,
): void {
  // 2026-12-04 查词四轮：服务端首轮竞速已压缩至 1.5s 内，富集常在 1–4s 落地，
  // 首轮 450ms 起步让中文/词根/搭配升级几乎无感秒换；总窗口约 65s 兜底慢模型。
  const delays = [180, 420, 820, 1500, 2800, 4800, 8000, 12000, 15000];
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
        if (!entry.partial) {
          setCachedWordLookup(cacheKey, entry);
          onUpgrade(entry);
        } else {
          // 仍是 partial：若比当前缓存内容更完整也先更新（如基础释义已补）
          setCachedWordLookup(cacheKey, entry);
          onUpgrade(entry);
          retry(idx + 1);
        }
      });
    }, delays[idx]);
  };
  retry(0);
}
