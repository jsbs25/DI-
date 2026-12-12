// ONE SEARCH API 客户端 — 严格按 plan-2026-12-12.md 契约。
// 所有请求走站内 fetch（main.tsx 已注入 Authorization / credentials）。
// 后端开关关闭（404/503）或不可达时如实抛错，绝不返回假数据。
import { apiUrl } from '../../../apiBase';
import type {
  CategoryInfo,
  RecentSearch,
  SearchCategoryId,
  SearchHealth,
  SearchLanguage,
  SearchMode,
  SearchResultItem,
  SearchStats,
  SearchStreamEvent,
} from '../types';

export class SearchApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text().catch(() => '');
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function errorMessage(data: Record<string, unknown>, fallback: string): string {
  const msg = data.error ?? data.message;
  return typeof msg === 'string' && msg.trim() ? msg : fallback;
}

export async function fetchHealth(signal?: AbortSignal): Promise<SearchHealth> {
  let res: Response;
  try {
    res = await fetch(apiUrl('/api/search/v1/health'), { signal });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new SearchApiError('无法连接搜索服务', 0);
  }
  const data = await readJson(res);
  if (!res.ok) {
    throw new SearchApiError(errorMessage(data, `搜索服务未开启（${res.status}）`), res.status);
  }
  return data as SearchHealth;
}

const CATEGORY_LABELS: Record<SearchCategoryId, { zh: string; en: string; ar: string }> = {
  all: { zh: '全部', en: 'All', ar: 'الكل' },
  images: { zh: '图片', en: 'Images', ar: 'صور' },
  videos: { zh: '视频', en: 'Videos', ar: 'فيديو' },
  news: { zh: '新闻', en: 'News', ar: 'أخبار' },
  academic: { zh: '学术', en: 'Academic', ar: 'أكاديمي' },
  books: { zh: '图书', en: 'Books', ar: 'كتب' },
  places: { zh: '地点', en: 'Places', ar: 'أماكن' },
  knowledge: { zh: '知识', en: 'Knowledge', ar: 'معرفة' },
  'one-index': { zh: 'ONE 索引', en: 'ONE Index', ar: 'فهرس ONE' },
};

export const CATEGORY_ORDER: SearchCategoryId[] = [
  'all', 'images', 'videos', 'news', 'academic', 'books', 'places', 'knowledge', 'one-index',
];

export function defaultCategories(): CategoryInfo[] {
  return CATEGORY_ORDER.map((id) => ({
    id,
    labelZh: CATEGORY_LABELS[id].zh,
    labelEn: CATEGORY_LABELS[id].en,
    labelAr: CATEGORY_LABELS[id].ar,
    supported: null,
  }));
}

/** 把后端 categories 的多种可能形态归一化；拿不到的类保持 supported=null（未知，不假装）。 */
export async function fetchCategories(signal?: AbortSignal): Promise<CategoryInfo[]> {
  const res = await fetch(apiUrl('/api/search/v1/categories'), { signal });
  const data = await readJson(res);
  if (!res.ok) throw new SearchApiError(errorMessage(data, `分类接口不可用（${res.status}）`), res.status);
  const rawList: unknown[] = Array.isArray(data)
    ? data
    : Array.isArray(data.categories)
      ? (data.categories as unknown[])
      : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const item of rawList) {
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const id = String(rec.id ?? rec.category ?? rec.key ?? '').toLowerCase();
      if (id) byId.set(id, rec);
    } else if (typeof item === 'string') {
      byId.set(item.toLowerCase(), {});
    }
  }
  // 对象形态 { all: {supported:true}, images: {...} }
  if (rawList.length === 0 && data && typeof data === 'object') {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object') byId.set(k.toLowerCase(), v as Record<string, unknown>);
    }
  }
  return CATEGORY_ORDER.map((id) => {
    const rec = byId.get(id) ?? (id === 'one-index' ? byId.get('one_index') ?? byId.get('index') : undefined);
    const base: CategoryInfo = {
      id,
      labelZh: CATEGORY_LABELS[id].zh,
      labelEn: CATEGORY_LABELS[id].en,
      labelAr: CATEGORY_LABELS[id].ar,
      supported: null,
    };
    if (!rec) return base;
    const supported =
      typeof rec.supported === 'boolean' ? rec.supported
      : typeof rec.enabled === 'boolean' ? rec.enabled
      : typeof rec.available === 'boolean' ? rec.available
      : null;
    const noteRaw = rec.reason ?? rec.note ?? rec.description ?? rec.pipeline;
    return { ...base, supported, note: typeof noteRaw === 'string' ? noteRaw : undefined };
  });
}

export interface SubmitQueryInput {
  query: string;
  category: SearchCategoryId;
  language: SearchLanguage;
  mode: SearchMode;
}

export async function submitQuery(input: SubmitQueryInput): Promise<{ searchId: string; status?: string }> {
  const body: Record<string, unknown> = { query: input.query, category: input.category };
  if (input.language !== 'auto') body.language = input.language;
  if (input.mode !== 'standard') body.mode = input.mode;
  let res: Response;
  try {
    res = await fetch(apiUrl('/api/search/v1/query'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new SearchApiError('无法连接搜索服务，请检查网络后重试', 0);
  }
  const data = await readJson(res);
  if (!res.ok) throw new SearchApiError(errorMessage(data, `搜索提交失败（${res.status}）`), res.status);
  const searchId = String(data.searchId ?? data.id ?? '');
  if (!searchId) throw new SearchApiError('搜索服务未返回 searchId', res.status);
  return { searchId, status: typeof data.status === 'string' ? data.status : undefined };
}

export async function cancelSearch(searchId: string): Promise<void> {
  const res = await fetch(apiUrl(`/api/search/v1/cancel/${encodeURIComponent(searchId)}`), { method: 'POST' });
  if (!res.ok) {
    const data = await readJson(res);
    throw new SearchApiError(errorMessage(data, `取消失败（${res.status}）`), res.status);
  }
}

export function normalizeResult(raw: unknown): SearchResultItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const url = typeof r.url === 'string' ? r.url : '';
  const title = typeof r.title === 'string' && r.title.trim() ? r.title : url;
  if (!url && !title) return null;
  let domain = typeof r.domain === 'string' ? r.domain : '';
  if (!domain && url) {
    try { domain = new URL(url).hostname; } catch { domain = ''; }
  }
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
  return {
    documentId: String(r.documentId ?? r.id ?? url),
    title,
    url,
    domain,
    description: str(r.description),
    snippet: str(r.snippet),
    language: str(r.language),
    publishedAt: str(r.publishedAt),
    lastVerifiedAt: str(r.lastVerifiedAt),
    sourceType: str(r.sourceType),
    discoverySource: str(r.discoverySource) ?? 'unknown',
    category: str(r.category),
    score: typeof r.score === 'number' ? r.score : undefined,
    scoreBreakdown:
      r.scoreBreakdown && typeof r.scoreBreakdown === 'object'
        ? (r.scoreBreakdown as SearchResultItem['scoreBreakdown'])
        : undefined,
    whySelected: str(r.whySelected),
    freshness: typeof r.freshness === 'string' || typeof r.freshness === 'number' ? r.freshness : undefined,
    reliability: str(r.reliability),
    reliabilityEvidence: str(r.reliabilityEvidence),
    aiSummary: str(r.aiSummary),
    imageUrl: str(r.imageUrl),
    thumbnailUrl: str(r.thumbnailUrl),
  };
}

export function extractResults(payload: Record<string, unknown>): SearchResultItem[] {
  const list = Array.isArray(payload.results)
    ? payload.results
    : Array.isArray(payload.items)
      ? payload.items
      : [];
  return list.map(normalizeResult).filter((x): x is SearchResultItem => x !== null);
}

export async function fetchResults(
  searchId: string,
): Promise<{ results: SearchResultItem[]; stats?: SearchStats }> {
  const res = await fetch(apiUrl(`/api/search/v1/results/${encodeURIComponent(searchId)}`));
  const data = await readJson(res);
  if (!res.ok) throw new SearchApiError(errorMessage(data, `结果读取失败（${res.status}）`), res.status);
  return {
    results: extractResults(data),
    stats: data.stats && typeof data.stats === 'object' ? (data.stats as SearchStats) : undefined,
  };
}

/**
 * SSE 订阅（fetch 流式读取，可带站内鉴权头、可 Abort 取消）。
 * 只转发后端真实事件；连接失败如实抛错，不合成任何事件。
 */
export async function streamSearch(
  searchId: string,
  onEvent: (event: SearchStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch(apiUrl(`/api/search/v1/stream/${encodeURIComponent(searchId)}`), {
    headers: { Accept: 'text/event-stream' },
    signal,
  });
  if (!res.ok || !res.body) {
    const data = await readJson(res).catch(() => ({}));
    throw new SearchApiError(errorMessage(data, `实时搜索连接失败（${res.status}）`), res.status);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const dispatch = (block: string) => {
    let eventType = 'message';
    const dataLines: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) eventType = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length === 0) return;
    let payload: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(dataLines.join('\n'));
      if (parsed && typeof parsed === 'object') payload = parsed as Record<string, unknown>;
    } catch {
      payload = { raw: dataLines.join('\n') };
    }
    const type = typeof payload.type === 'string' ? payload.type : eventType;
    onEvent({ type, payload, receivedAt: Date.now() });
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) >= 0 || (idx = buffer.indexOf('\r\n\r\n')) >= 0) {
      const sepLen = buffer.startsWith('\r\n\r\n', idx) ? 4 : 2;
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + sepLen);
      if (block.trim()) dispatch(block);
    }
  }
  if (buffer.trim()) dispatch(buffer);
}

// ---- 最近搜索（本机 localStorage，不上传） ----
const RECENT_KEY = 'one-search-recent-v1';
const RECENT_MAX = 12;

export function loadRecentSearches(): RecentSearch[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x) => x && typeof x.query === 'string')
      .slice(0, RECENT_MAX) as RecentSearch[];
  } catch {
    return [];
  }
}

export function saveRecentSearch(query: string, category: SearchCategoryId): RecentSearch[] {
  const q = query.trim();
  if (!q) return loadRecentSearches();
  const next = [
    { query: q, category, at: Date.now() },
    ...loadRecentSearches().filter((x) => x.query !== q),
  ].slice(0, RECENT_MAX);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* 本机存储不可用则静默 */ }
  return next;
}

export function clearRecentSearches(): void {
  try { localStorage.removeItem(RECENT_KEY); } catch { /* ignore */ }
}

// ---- 生态集成：存词汇走现有真实接口（与同声传译同一路） ----
export async function saveVocabulary(input: {
  term: string;
  translation: string;
  language: string;
  context?: string;
}): Promise<void> {
  const res = await fetch(apiUrl('/api/interpreter/save-vocab'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(input),
  });
  const data = await readJson(res);
  if (!res.ok || data.ok === false) {
    if (res.status === 401 || res.status === 403) {
      throw new SearchApiError('存词汇需要先登录', res.status);
    }
    throw new SearchApiError(errorMessage(data, `存词汇失败（${res.status}）`), res.status);
  }
}

// ---- 管理监控（Boss only，后端内部端点；401/403 如实抛错） ----
export async function fetchCrawlerStatus(): Promise<Record<string, unknown>> {
  const res = await fetch(apiUrl('/api/internal/crawler/status'));
  const data = await readJson(res);
  if (!res.ok) throw new SearchApiError(errorMessage(data, `状态接口不可用（${res.status}）`), res.status);
  return data;
}

export async function fetchCrawlerMetrics(): Promise<Record<string, unknown>> {
  const res = await fetch(apiUrl('/api/internal/crawler/metrics'));
  const data = await readJson(res);
  if (!res.ok) throw new SearchApiError(errorMessage(data, `指标接口不可用（${res.status}）`), res.status);
  return data;
}

export async function crawlerControl(action: 'pause' | 'resume'): Promise<void> {
  const res = await fetch(apiUrl(`/api/internal/crawler/${action}`), { method: 'POST' });
  if (!res.ok) {
    const data = await readJson(res);
    throw new SearchApiError(errorMessage(data, `操作失败（${res.status}）`), res.status);
  }
}

async function postCrawlerDiscovery(payload: { urls?: string[]; sitemap?: string; priority?: number }): Promise<Record<string, unknown>> {
  const res = await fetch(apiUrl('/api/internal/crawler/discover'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await readJson(res);
  if (!res.ok) throw new SearchApiError(errorMessage(data, `提交发现失败（${res.status}）`), res.status);
  return data;
}

export function crawlerDiscover(urls: string[], priority = 1): Promise<Record<string, unknown>> {
  return postCrawlerDiscovery({ urls, priority });
}

export function crawlerDiscoverSitemap(sitemap: string, priority = 1): Promise<Record<string, unknown>> {
  return postCrawlerDiscovery({ sitemap, priority });
}

export async function fetchCrawlerAdapters(): Promise<Record<string, unknown>> {
  const res = await fetch(apiUrl('/api/internal/crawler/adapters'));
  const data = await readJson(res);
  if (!res.ok) throw new SearchApiError(errorMessage(data, `适配器清单不可用（${res.status}）`), res.status);
  return data;
}

export async function crawlerSchedule(): Promise<Record<string, unknown>> {
  const res = await fetch(apiUrl('/api/internal/crawler/schedule'), { method: 'POST' });
  const data = await readJson(res);
  if (!res.ok) throw new SearchApiError(errorMessage(data, `调度触发失败（${res.status}）`), res.status);
  return data;
}
