// ONE ORIGIN 体验层 API：结果会话恢复、文档抽取、存书库、翻译。
// 全部走真实后端接口；接口未就绪/未登录如实抛错，绝不假装成功。
import { apiUrl } from '../../../apiBase';
import { extractResults, SearchApiError } from './searchApi';
import type {
  DocumentDetail,
  ResultsSession,
  SaveToLibraryInput,
  SearchStats,
  WebBookmark,
} from '../types';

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

const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v : undefined;

/** GET /api/search/v1/results/:searchId — 结果页直达/恢复（含 query/category/status）。 */
export async function fetchResultsSession(searchId: string): Promise<ResultsSession> {
  let res: Response;
  try {
    res = await fetch(apiUrl(`/api/search/v1/results/${encodeURIComponent(searchId)}`));
  } catch {
    throw new SearchApiError('无法连接搜索服务，请检查网络后重试', 0);
  }
  const data = await readJson(res);
  if (!res.ok) {
    throw new SearchApiError(
      res.status === 404
        ? '这次搜索会话不存在或已过期（后端只保留有限时间的会话）。重新搜索即可。'
        : errorMessage(data, `结果读取失败（${res.status}）`),
      res.status,
    );
  }
  return {
    searchId: str(data.searchId) ?? searchId,
    query: str(data.query) ?? '',
    category: str(data.category),
    status: str(data.status),
    results: extractResults(data),
    stats: data.stats && typeof data.stats === 'object' ? (data.stats as SearchStats) : undefined,
  };
}

/** GET /api/search/v1/document/:documentId — 后端抽取正文。
 *  现后端只回 mainContentPreview（前 2000 字）+ contentLength，truncated 如实标注。 */
export async function fetchDocument(documentId: string): Promise<DocumentDetail> {
  let res: Response;
  try {
    res = await fetch(apiUrl(`/api/search/v1/document/${encodeURIComponent(documentId)}`));
  } catch {
    throw new SearchApiError('无法连接搜索服务，请检查网络后重试', 0);
  }
  const data = await readJson(res);
  if (!res.ok) {
    throw new SearchApiError(
      res.status === 404
        ? 'ONE 索引里没有这篇文档的抽取正文。'
        : errorMessage(data, `文档读取失败（${res.status}）`),
      res.status,
    );
  }
  const content = str(data.mainContentPreview) ?? str(data.mainContent) ?? str(data.main_content) ?? '';
  const contentLength = typeof data.contentLength === 'number' ? data.contentLength : undefined;
  const url = str(data.canonical_url) ?? str(data.original_url) ?? str(data.url) ?? '';
  return {
    documentId: str(data.document_id) ?? str(data.documentId) ?? documentId,
    url,
    domain: str(data.domain) ?? '',
    title: str(data.title) ?? url,
    description: str(data.description),
    content,
    contentLength,
    truncated: contentLength !== undefined && contentLength > content.length,
    headings: Array.isArray(data.headings)
      ? (data.headings.filter((h) => typeof h === 'string') as string[])
      : [],
    language: str(data.language),
    author: str(data.author),
    publishedAt: str(data.publication_date) ?? str(data.publishedAt),
    lastVerifiedAt: str(data.last_verified_at) ?? str(data.lastVerifiedAt),
    sourceType: str(data.source_type) ?? str(data.sourceType),
    discoverySource: str(data.discovery_source) ?? str(data.discoverySource) ?? 'unknown',
  };
}

/** POST /api/search/v1/save-to-library（E 路并行开发，契约见任务单）。
 *  需登录：401 明示；接口未就绪（404/501）如实报错，绝不假装存好。 */
export async function saveToLibrary(input: SaveToLibraryInput): Promise<void> {
  let res: Response;
  try {
    res = await fetch(apiUrl('/api/search/v1/save-to-library'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(input),
    });
  } catch {
    throw new SearchApiError('无法连接服务器，没有存上。请检查网络后重试。', 0);
  }
  const data = await readJson(res);
  if (!res.ok || data.ok === false || data.success === false) {
    if (res.status === 401 || res.status === 403) {
      throw new SearchApiError('存书库需要先登录。登录后再保存，内容不会丢。', res.status);
    }
    if (res.status === 404 || res.status === 501) {
      throw new SearchApiError('存书库接口尚未就绪（后端并行开发中），这次没有存上。', res.status);
    }
    throw new SearchApiError(errorMessage(data, `存书库失败（${res.status}），没有存上。`), res.status);
  }
}

export interface TranslateResult {
  translatedText: string;
  detectedSourceLanguage?: string;
  provider?: string;
}

/** 现有翻译路：POST /api/interpreter/translate-text（无会话也可，游客可用）。
 *  单次上限 5000 字，调用方分块。失败如实抛错。 */
export async function translateText(input: {
  text: string;
  sourceLanguage?: string;
  targetLanguage: string;
  signal?: AbortSignal;
}): Promise<TranslateResult> {
  let res: Response;
  try {
    res = await fetch(apiUrl('/api/interpreter/translate-text'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      signal: input.signal,
      body: JSON.stringify({
        text: input.text,
        sourceLanguage: input.sourceLanguage ?? 'auto',
        targetLanguage: input.targetLanguage,
      }),
    });
  } catch (error) {
    if (input.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
      throw error;
    }
    throw new SearchApiError('无法连接翻译服务', 0);
  }
  const data = await readJson(res);
  if (!res.ok || data.ok === false) {
    throw new SearchApiError(errorMessage(data, `翻译失败（${res.status}）`), res.status);
  }
  const translatedText = str(data.translatedText) ?? str(data.translation) ?? '';
  if (!translatedText) throw new SearchApiError('翻译服务没有返回译文', res.status);
  return {
    translatedText,
    detectedSourceLanguage: str(data.detectedSourceLanguage),
    provider: str(data.provider),
  };
}

// ---- ONE WEB 收藏（本机 localStorage；存书库走后端接口，两者分开如实标注） ----
const BOOKMARK_KEY = 'one-web-bookmarks-v1';

export function loadBookmarks(): WebBookmark[] {
  try {
    const raw = localStorage.getItem(BOOKMARK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x) => x && typeof x.url === 'string' && typeof x.title === 'string',
    ) as WebBookmark[];
  } catch {
    return [];
  }
}

export function saveBookmarks(list: WebBookmark[]): void {
  try { localStorage.setItem(BOOKMARK_KEY, JSON.stringify(list.slice(0, 100))); } catch { /* 静默 */ }
}
