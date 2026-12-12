// ONE SEARCH 前端类型 — 严格对应 plan-2026-12-12.md API 契约。
// 后端未提供的字段一律可选，前端不编造。

export type SearchCategoryId =
  | 'all'
  | 'images'
  | 'videos'
  | 'news'
  | 'academic'
  | 'books'
  | 'places'
  | 'knowledge'
  | 'one-index';

export interface CategoryInfo {
  id: SearchCategoryId;
  labelZh: string;
  labelEn: string;
  labelAr: string;
  /** 后端 categories 接口给出的支持状态；null = 尚未拿到后端答复 */
  supported: boolean | null;
  /** 不支持时的原因 / 数据管线说明（后端原样给出） */
  note?: string;
}

export type SearchMode = 'standard' | 'research' | 'index';
export type SearchLanguage = 'auto' | 'zh' | 'ar' | 'en';

export interface ScoreBreakdown {
  bm25?: number;
  semantic?: number;
  freshness?: number;
  quality?: number;
  language?: number;
  exact?: number;
  [key: string]: number | undefined;
}

export interface SearchResultItem {
  documentId: string;
  title: string;
  url: string;
  domain: string;
  description?: string;
  /** 高亮段落，可能含 <mark>…</mark>，前端安全解析后渲染 */
  snippet?: string;
  language?: string;
  publishedAt?: string;
  lastVerifiedAt?: string;
  sourceType?: string;
  /** one-index | one-crawler-live | external:<name> — 绝不混淆来源 */
  discoverySource: string;
  category?: string;
  score?: number;
  scoreBreakdown?: ScoreBreakdown;
  whySelected?: string;
  freshness?: string | number;
  /** 来源可靠性：只有后端给出证据时才有，前端不自行评级 */
  reliability?: string;
  reliabilityEvidence?: string;
  /** AI 摘要（与原文视觉区分）；后端未提供则不显示 */
  aiSummary?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
}

export interface SearchStats {
  total?: number;
  tookMs?: number;
  firstResultMs?: number;
  candidates?: number;
  fetched?: number;
  indexed?: number;
  [key: string]: unknown;
}

export type SearchEventType =
  | 'search.started'
  | 'discovery.started'
  | 'discovery.candidates_found'
  | 'crawler.started'
  | 'fetch.started'
  | 'fetch.completed'
  | 'extraction.completed'
  | 'index.updated'
  | 'results.partial'
  | 'results.final'
  | 'search.completed'
  | 'search.failed';

export interface SearchStreamEvent {
  type: SearchEventType | string;
  /** 后端 payload 原样保留，只读真实计数/URL/耗时 */
  payload: Record<string, unknown>;
  receivedAt: number;
}

export interface SearchHealth {
  ok: boolean;
  version?: string;
  index?: { documents?: number; domains?: number };
  crawler?: { queued?: number; active?: number; paused?: boolean };
  [key: string]: unknown;
}

export type HealthState =
  | { kind: 'checking' }
  | { kind: 'ready'; health: SearchHealth }
  | { kind: 'disabled'; detail: string }
  | { kind: 'unreachable'; detail: string };

export type SearchPhase =
  | 'idle'
  | 'submitting'
  | 'streaming'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface RecentSearch {
  query: string;
  category: SearchCategoryId;
  at: number;
}

// ---- ONE ORIGIN 体验层（2026-12-12） ----

/** ONE READER 四模式：默认 ORIGINAL，用户主动切换，绝不自动切阅读模式 */
export type ReaderMode = 'original' | 'reader' | 'translate' | 'understand';

/** 存书库种类：网站/文章/PDF/研究材料/书签/译文/AI 笔记 */
export type SaveKind =
  | 'website'
  | 'article'
  | 'pdf'
  | 'research'
  | 'bookmark'
  | 'translation'
  | 'ai-note';

export interface SaveToLibraryInput {
  url: string;
  title: string;
  author?: string;
  publishedAt?: string;
  /** 出处来源（域名/发现源），不可丢 */
  source: string;
  content?: string;
  kind: SaveKind;
}

/** 后端 GET /api/search/v1/document/:id 的归一化形态。
 *  注意：后端目前只回 mainContentPreview（前 2000 字）+ contentLength，
 *  不是全文；truncated 标记如实告诉界面。 */
export interface DocumentDetail {
  documentId: string;
  url: string;
  domain: string;
  title: string;
  description?: string;
  /** 抽取正文（可能只是预览段） */
  content: string;
  contentLength?: number;
  truncated: boolean;
  headings: string[];
  language?: string;
  author?: string;
  publishedAt?: string;
  lastVerifiedAt?: string;
  sourceType?: string;
  discoverySource: string;
}

export interface ResultsSession {
  searchId: string;
  query: string;
  category?: string;
  status?: string;
  results: SearchResultItem[];
  stats?: SearchStats;
}

/** ONE WEB 标签（本机状态） */
export interface WebTab {
  id: string;
  url: string;
  title: string;
  documentId?: string;
  history: string[];
  historyIndex: number;
}

export interface WebBookmark {
  url: string;
  title: string;
  at: number;
}
