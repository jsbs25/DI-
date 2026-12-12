// 独立索引（M3）：增量索引、版本历史、FTS5 BM25 检索。
// 证明点：爬到的文档不靠任何外部源即可从自有索引搜到（ONE_INDEX 类别）。
import { createHash } from 'node:crypto';
import type { SearchDb } from '../storage/db.ts';
import type { ExtractedPage, IndexedDocument } from '../types.ts';
import { contentHash, simHash, isNearDuplicate } from '../deduplication/dedupe.ts';
import { detectLanguage, indexText, tokenize, expandCrossLanguage } from '../multilingual/normalize.ts';
import { domainOf, normalizeUrl } from '../discovery/urlNormalize.ts';

/** 轻量语义向量：256 维哈希 TF（词面语义，边界如实标注：非神经嵌入）。
 *  sqlite-vec 已有依赖但需加载原生扩展且无嵌入模型时无增益，1G 下用纯 JS 余弦。 */
export const VECTOR_DIM = 256;
export function textVector(text: string): number[] {
  const vec = new Array<number>(VECTOR_DIM).fill(0);
  for (const tok of tokenize(text).slice(0, 3000)) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) { h ^= tok.charCodeAt(i); h = Math.imul(h, 16777619); }
    vec[Math.abs(h) % VECTOR_DIM] += 1;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => Math.round((v / norm) * 10000) / 10000);
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) dot += a[i] * b[i];
  return dot;
}

export interface IndexInput {
  url: string;               // 抓取最终 URL
  extracted: ExtractedPage;
  discoverySource: string;
  sourceType?: string;
  etag?: string | null;
  lastModifiedHeader?: string | null;
  sitemapLastmod?: string | null;
}

export interface IndexOutcome {
  documentId: string;
  canonicalUrl: string;
  created: boolean;
  changed: boolean;
  duplicateOf: string | null;
  version: number;
}

function docIdFor(canonicalUrl: string): string {
  return 'doc_' + createHash('sha256').update(canonicalUrl).digest('hex').slice(0, 24);
}

/** 新鲜度调度（M2-G）：按来源类型/变化历史估复爬间隔 */
export function estimateRecrawlMs(opts: {
  sourceType: string; changed: boolean; version: number; ageDays: number;
}): number {
  const HOUR = 3600_000, DAY = 24 * HOUR;
  if (opts.sourceType === 'news') return 6 * HOUR;
  if (opts.changed) return Math.max(6 * HOUR, DAY / Math.min(opts.version, 4));
  // 未变化越久越少复爬，上限 30 天
  return Math.min(30 * DAY, DAY * (1 + Math.floor(opts.ageDays / 7)));
}

export class Indexer {
  constructor(private db: SearchDb) {}

  indexDocument(input: IndexInput): IndexOutcome {
    const canonicalUrl = normalizeUrl(input.extracted.canonicalUrl || input.url) || input.url;
    const documentId = docIdFor(canonicalUrl);
    const now = new Date().toISOString();
    const hash = contentHash(input.extracted.mainContent);
    const sim = simHash(input.extracted.mainContent);
    const language = input.extracted.language || detectLanguage(
      input.extracted.title + ' ' + input.extracted.mainContent.slice(0, 2000));

    const existing = this.db.prepare(
      'SELECT document_id,content_hash,version,first_discovered_at FROM documents WHERE canonical_url=?',
    ).get(canonicalUrl) as { document_id: string; content_hash: string; version: number; first_discovered_at: string } | undefined;

    // 近重复检测：同域名外 SimHash 接近且非自身 → 标 canonical_document_id（不删，保留出处）
    let duplicateOf: string | null = null;
    if (!existing) {
      const candidates = this.db.prepare(
        'SELECT document_id,simhash FROM documents WHERE domain!=? ORDER BY last_fetched_at DESC LIMIT 500',
      ).all(domainOf(canonicalUrl)) as Array<{ document_id: string; simhash: string }>;
      for (const c of candidates) {
        if (isNearDuplicate(sim, c.simhash)) { duplicateOf = c.document_id; break; }
      }
    }

    const changed = !existing || existing.content_hash !== hash;
    const version = existing ? (changed ? existing.version + 1 : existing.version) : 1;
    const ageDays = existing
      ? (Date.now() - Date.parse(existing.first_discovered_at)) / 86400_000 : 0;
    const recrawlMs = estimateRecrawlMs({
      sourceType: input.sourceType || 'web', changed, version, ageDays,
    });
    const quality = {
      contentLength: input.extracted.mainContent.length,
      hasAuthor: Boolean(input.extracted.author),
      hasDate: Boolean(input.extracted.publishedAt),
      headingCount: input.extracted.headings.length,
      structuredData: input.extracted.structuredData.length > 0,
    };
    const freshness = {
      sitemapLastmod: input.sitemapLastmod ?? null,
      recrawlIntervalMs: recrawlMs,
      changedOnLastFetch: changed,
    };
    const vector = textVector(input.extracted.title + ' ' + input.extracted.description + ' ' +
      input.extracted.mainContent.slice(0, 4000));

    this.db.exec('BEGIN');
    try {
      this.db.prepare(`
        INSERT INTO documents(document_id,canonical_url,original_url,domain,title,description,
          main_content,headings,language,publication_date,modified_date,first_discovered_at,
          last_fetched_at,last_verified_at,content_hash,simhash,canonical_document_id,source_type,
          discovery_source,crawl_status,index_status,quality_signals,freshness_signals,
          link_information,permissions_and_usage_metadata,author,etag,last_modified_header,
          next_recrawl_at,version,vector)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(canonical_url) DO UPDATE SET
          original_url=excluded.original_url, title=excluded.title,
          description=excluded.description, main_content=excluded.main_content,
          headings=excluded.headings, language=excluded.language,
          publication_date=COALESCE(excluded.publication_date, documents.publication_date),
          modified_date=COALESCE(excluded.modified_date, documents.modified_date),
          last_fetched_at=excluded.last_fetched_at, last_verified_at=excluded.last_verified_at,
          content_hash=excluded.content_hash, simhash=excluded.simhash,
          source_type=excluded.source_type, quality_signals=excluded.quality_signals,
          freshness_signals=excluded.freshness_signals, link_information=excluded.link_information,
          author=COALESCE(excluded.author, documents.author),
          etag=excluded.etag, last_modified_header=excluded.last_modified_header,
          next_recrawl_at=excluded.next_recrawl_at, version=excluded.version, vector=excluded.vector
      `).run(
        documentId, canonicalUrl, input.url, domainOf(canonicalUrl),
        input.extracted.title, input.extracted.description, input.extracted.mainContent,
        JSON.stringify(input.extracted.headings), language,
        input.extracted.publishedAt, input.extracted.modifiedAt,
        existing?.first_discovered_at || now, now, now, hash, sim, duplicateOf,
        input.sourceType || 'web', input.discoverySource, 'fetched', 'indexed',
        JSON.stringify(quality), JSON.stringify(freshness),
        JSON.stringify({
          internal: input.extracted.internalLinks.slice(0, 100),
          external: input.extracted.externalLinks.slice(0, 100),
          images: input.extracted.images.slice(0, 50),
        }),
        JSON.stringify({ robotsRespected: true, usage: 'index-and-link-back', fullTextStored: true }),
        input.extracted.author, input.etag ?? null, input.lastModifiedHeader ?? null,
        new Date(Date.now() + recrawlMs).toISOString(), version, JSON.stringify(vector),
      );
      // FTS 增量更新：删旧行插新行（规范化 token 流）
      this.db.prepare('DELETE FROM documents_fts WHERE document_id=?').run(documentId);
      this.db.prepare('INSERT INTO documents_fts(document_id,title,description,content) VALUES(?,?,?,?)')
        .run(documentId, indexText(input.extracted.title), indexText(input.extracted.description),
          indexText(input.extracted.mainContent.slice(0, 30000)));
      if (changed) {
        this.db.prepare(
          'INSERT INTO document_versions(document_id,version,content_hash,title,changed_at,change_kind) VALUES(?,?,?,?,?,?)',
        ).run(documentId, version, hash, input.extracted.title, now, existing ? 'update' : 'create');
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { documentId, canonicalUrl, created: !existing, changed, duplicateOf, version };
  }

  /** 304 未变化：只刷新核验时间与复爬计划 */
  touchVerified(canonicalUrl: string): void {
    const now = new Date().toISOString();
    this.db.prepare(
      'UPDATE documents SET last_verified_at=?, last_fetched_at=? WHERE canonical_url=?',
    ).run(now, now, canonicalUrl);
  }

  getDocument(documentId: string): IndexedDocument | null {
    const row = this.db.prepare('SELECT * FROM documents WHERE document_id=?').get(documentId) as
      Record<string, unknown> | undefined;
    if (!row) return null;
    return rowToDocument(row);
  }

  getByUrl(url: string): IndexedDocument | null {
    const norm = normalizeUrl(url) || url;
    const row = this.db.prepare('SELECT * FROM documents WHERE canonical_url=? OR original_url=?')
      .get(norm, norm) as Record<string, unknown> | undefined;
    return row ? rowToDocument(row) : null;
  }

  stats(): { documents: number; domains: number; duplicates: number; versions: number } {
    const one = (sql: string) => (this.db.prepare(sql).get() as { c: number }).c;
    return {
      documents: one('SELECT COUNT(*) c FROM documents'),
      domains: one('SELECT COUNT(DISTINCT domain) c FROM documents'),
      duplicates: one('SELECT COUNT(*) c FROM documents WHERE canonical_document_id IS NOT NULL'),
      versions: one('SELECT COUNT(*) c FROM document_versions'),
    };
  }

  /** 到期复爬文档（M8 智能复爬） */
  dueForRecrawl(limit: number): Array<{ canonical_url: string; etag: string | null; last_modified_header: string | null; source_type: string }> {
    return this.db.prepare(
      `SELECT canonical_url,etag,last_modified_header,source_type FROM documents
       WHERE next_recrawl_at IS NOT NULL AND next_recrawl_at<=? ORDER BY next_recrawl_at ASC LIMIT ?`,
    ).all(new Date().toISOString(), limit) as Array<{
      canonical_url: string; etag: string | null; last_modified_header: string | null; source_type: string;
    }>;
  }
}

export function rowToDocument(row: Record<string, unknown>): IndexedDocument {
  const parse = (v: unknown, fallback: unknown) => {
    try { return JSON.parse(String(v)); } catch { return fallback; }
  };
  return {
    document_id: String(row.document_id),
    canonical_url: String(row.canonical_url),
    original_url: String(row.original_url),
    domain: String(row.domain),
    title: String(row.title || ''),
    description: String(row.description || ''),
    main_content: String(row.main_content || ''),
    headings: parse(row.headings, []) as string[],
    language: String(row.language || 'und'),
    publication_date: (row.publication_date as string) || null,
    modified_date: (row.modified_date as string) || null,
    first_discovered_at: String(row.first_discovered_at),
    last_fetched_at: String(row.last_fetched_at),
    last_verified_at: String(row.last_verified_at),
    content_hash: String(row.content_hash),
    simhash: String(row.simhash || ''),
    canonical_document_id: (row.canonical_document_id as string) || null,
    source_type: String(row.source_type || 'web'),
    discovery_source: String(row.discovery_source || ''),
    crawl_status: String(row.crawl_status || ''),
    index_status: String(row.index_status || ''),
    quality_signals: parse(row.quality_signals, {}) as Record<string, unknown>,
    freshness_signals: parse(row.freshness_signals, {}) as Record<string, unknown>,
    link_information: parse(row.link_information, { internal: [], external: [], images: [] }) as IndexedDocument['link_information'],
    permissions_and_usage_metadata: parse(row.permissions_and_usage_metadata, {}) as Record<string, unknown>,
    author: (row.author as string) || null,
    etag: (row.etag as string) || null,
    last_modified_header: (row.last_modified_header as string) || null,
    next_recrawl_at: (row.next_recrawl_at as string) || null,
    version: Number(row.version || 1),
  };
}

export interface FtsHit {
  document: IndexedDocument;
  bm25Raw: number;   // FTS5 bm25()：越小越相关（负值）
  vector: number[];
}

/** FTS5 检索：查询 token 化 + 跨语言扩展，OR 召回后由 ONE RANK 重排 */
export function searchIndex(
  db: SearchDb, query: string, opts: { limit?: number; language?: string; sourceTypes?: string[] } = {},
): FtsHit[] {
  const tokens = [...new Set([...tokenize(query), ...expandCrossLanguage(query)])]
    .filter((t) => t.length >= 1)
    .slice(0, 24);
  if (!tokens.length) return [];
  const match = tokens.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
  const limit = Math.min(opts.limit ?? 50, 200);
  let rows: Array<Record<string, unknown>>;
  try {
    rows = db.prepare(`
      SELECT d.*, bm25(documents_fts, 0, 10.0, 5.0, 1.0) AS bm25_raw
      FROM documents_fts JOIN documents d ON d.document_id = documents_fts.document_id
      WHERE documents_fts MATCH ?
      ORDER BY bm25_raw ASC LIMIT ?
    `).all(match, limit * 2) as Array<Record<string, unknown>>;
  } catch {
    return [];
  }
  let hits = rows.map((r) => ({
    document: rowToDocument(r),
    bm25Raw: Number(r.bm25_raw ?? 0),
    vector: (() => { try { return JSON.parse(String(r.vector || '[]')) as number[]; } catch { return []; } })(),
  }));
  if (opts.sourceTypes?.length) {
    hits = hits.filter((h) => opts.sourceTypes!.includes(h.document.source_type));
  }
  return hits.slice(0, limit);
}
