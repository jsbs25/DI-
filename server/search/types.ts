// ONE SEARCH 共享类型（API 契约见 plan-2026-12-12.md，严格按此）

export type SearchCategory =
  | 'ALL' | 'IMAGES' | 'VIDEOS' | 'NEWS' | 'ACADEMIC' | 'BOOKS' | 'PLACES' | 'KNOWLEDGE' | 'ONE_INDEX';

export const SEARCH_CATEGORIES: SearchCategory[] = [
  'ALL', 'IMAGES', 'VIDEOS', 'NEWS', 'ACADEMIC', 'BOOKS', 'PLACES', 'KNOWLEDGE', 'ONE_INDEX',
];

export type DiscoverySource = 'one-index' | 'one-crawler-live' | `external:${string}`;

export interface ScoreBreakdown {
  bm25: number;
  semantic: number;
  freshness: number;
  quality: number;
  language: number;
  exact: number;
}

export interface SearchResultItem {
  documentId: string | null;
  title: string;
  url: string;
  domain: string;
  description: string;
  snippet: string;
  language: string;
  publishedAt?: string | null;
  lastVerifiedAt?: string | null;
  sourceType: string;
  discoverySource: DiscoverySource;
  category: SearchCategory;
  score: number;
  scoreBreakdown: ScoreBreakdown;
  whySelected: string;
  freshness: string;
  imageUrl?: string;
}

export type SearchEventType =
  | 'search.started' | 'discovery.started' | 'discovery.candidates_found'
  | 'crawler.started' | 'fetch.started' | 'fetch.completed'
  | 'extraction.completed' | 'index.updated'
  | 'results.partial' | 'results.final' | 'search.completed' | 'search.failed';

export interface SearchEvent {
  type: SearchEventType;
  searchId: string;
  at: string;
  data: Record<string, unknown>;
}

/** 索引文档（规格 Part V 全字段） */
export interface IndexedDocument {
  document_id: string;
  canonical_url: string;
  original_url: string;
  domain: string;
  title: string;
  description: string;
  main_content: string;
  headings: string[];
  language: string;
  publication_date: string | null;
  modified_date: string | null;
  first_discovered_at: string;
  last_fetched_at: string;
  last_verified_at: string;
  content_hash: string;
  simhash: string;
  canonical_document_id: string | null;
  source_type: string;
  discovery_source: string;
  crawl_status: string;
  index_status: string;
  quality_signals: Record<string, unknown>;
  freshness_signals: Record<string, unknown>;
  link_information: { internal: string[]; external: string[]; images: string[] };
  permissions_and_usage_metadata: Record<string, unknown>;
  author: string | null;
  etag: string | null;
  last_modified_header: string | null;
  next_recrawl_at: string | null;
  version: number;
}

export interface ExtractedPage {
  title: string;
  description: string;
  mainContent: string;
  headings: string[];
  author: string | null;
  publishedAt: string | null;
  modifiedAt: string | null;
  canonicalUrl: string | null;
  language: string | null;
  structuredData: Record<string, unknown>[];
  internalLinks: string[];
  externalLinks: string[];
  images: string[];
}
