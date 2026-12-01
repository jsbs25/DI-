/**
 * 点词查词共享链路（2026-12-01 查词提速二轮）。
 *
 * 背景：全站审查包只给 InstantWordCard 加了「9s 硬超时 + partial 退避重取升级 +
 * 会话缓存」，但用户实际阅读的 AppleBookReader 与 PdfDocumentViewer 各自有一份
 * 裸 fetch（无超时、不重取）——服务端竞速返回的空 partial 永远不升级，
 * 用户体感「还是非常慢」。本模块把三件套抽成共享实现，三个阅读器统一走这里。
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

/** 会话内查词缓存：同一词重复点零等待（partial 也缓存，升级后覆盖） */
const sessionCache = new Map<string, unknown>();
const MAX_SESSION_CACHE = 300;

export function wordLookupCacheKey(word: string, contextSentence: string, lang: string): string {
  return `${word.toLowerCase()}::${contextSentence.slice(0, 80)}::${lang}`;
}

export function getCachedWordLookup<TEntry>(key: string): TEntry | null {
  const hit = sessionCache.get(key);
  return (hit as TEntry | undefined) ?? null;
}

export function setCachedWordLookup<TEntry>(key: string, entry: TEntry): void {
  if (sessionCache.size >= MAX_SESSION_CACHE) {
    const first = sessionCache.keys().next().value;
    if (first !== undefined) sessionCache.delete(first);
  }
  sessionCache.set(key, entry);
}

/**
 * 单次查词请求：9s 硬超时（服务端竞速预算 1.8s，超时说明链路异常，
 * 不再让骨架屏无限转）。返回 entry 或错误文案，不抛异常。
 */
export async function fetchWordLookupEntry<TEntry extends { partial?: boolean }>(
  payload: WordLookupPayload,
  timeoutMs = 9000,
): Promise<WordLookupResult<TEntry>> {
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
  }
}

/**
 * partial 升级轮询：服务端先返回快速通道条目（partial），AI 富集在后台跑完写缓存；
 * 客户端退避重取最多 5 次，拿到完整版回调升级。isCancelled 返回 true 时停止
 * （词卡关闭/换词后不再打扰）。
 */
export function pollWordLookupUpgrade<TEntry extends { partial?: boolean }>(
  payload: WordLookupPayload,
  cacheKey: string,
  isCancelled: () => boolean,
  onUpgrade: (entry: TEntry) => void,
  onGiveUp?: () => void,
): void {
  // 富集链最坏耗时：Gemini fast 15s idle/30s hard + 路由 14s ≈ 45s；此前只轮询
  // 约 22s 就放弃，富集还没落地词卡就永远停在 partial（2026-12-01 用户实测
  // 「中文详解加载中一直转圈」）。轮询窗口拉到约 90s 覆盖慢模型；耗尽后回调
  // onGiveUp 让界面停转圈、给诚实提示，不再无限加载。
  // 2026-12-01 查词三轮：前端轮询加密——一阶段速查/全量常在 2–6s 落地，
  // 首轮 0.8s 起步让升级尽快上屏；总窗口仍约 90s 覆盖慢富集。
  const delays = [800, 1500, 2500, 4000, 6000, 9000, 12000, 15000, 15000, 15000];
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
