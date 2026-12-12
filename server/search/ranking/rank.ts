// ONE RANK（M5）：BM25 + 精确匹配 + 语义(词面向量余弦) + 新鲜度 + 来源质量
// + 语言兼容 + 重复惩罚 + 意图适配；scoreBreakdown/whySelected 可解释；RRF 融合。
import type { ScoreBreakdown, SearchResultItem } from '../types.ts';
import { normalizeUnicode, tokenize } from '../multilingual/normalize.ts';
import { cosine, textVector, type FtsHit } from '../indexing/indexer.ts';

export type QueryIntent = 'general' | 'question' | 'academic' | 'book' | 'news' | 'navigational' | 'knowledge';

export function classifyIntent(query: string): QueryIntent {
  const q = query.trim().toLowerCase();
  if (/^https?:\/\//.test(q) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(q)) return 'navigational';
  if (/(论文|paper|journal|research|study|arxiv|doi|学术|بحث|دراسه|دراسة)/i.test(q)) return 'academic';
  if (/(书|book|novel|isbn|作者|كتاب|روايه|رواية)/i.test(q)) return 'book';
  if (/(新闻|news|today|最新|breaking|اخبار|أخبار|اليوم)/i.test(q)) return 'news';
  if (/(什么是|what is|who is|define|meaning|ما هو|ما هي|معنى)/i.test(q)) return 'knowledge';
  if (/[?？]$/.test(q) || /^(how|why|when|where|怎么|为什么|如何|كيف|لماذا|متى|أين)/i.test(q)) return 'question';
  return 'general';
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

function freshnessScore(publishedAt: string | null, lastVerifiedAt: string | null, intent: QueryIntent): number {
  const ref = publishedAt || lastVerifiedAt;
  if (!ref) return 0.3;
  const ageDays = Math.max(0, (Date.now() - Date.parse(ref)) / 86400_000);
  const halfLife = intent === 'news' ? 3 : intent === 'academic' || intent === 'book' ? 720 : 180;
  return clamp01(Math.pow(0.5, ageDays / halfLife));
}

function qualityScore(doc: FtsHit['document']): number {
  const q = doc.quality_signals as Record<string, unknown>;
  let s = 0.3;
  const len = Number(q.contentLength || doc.main_content.length);
  if (len > 2000) s += 0.25; else if (len > 500) s += 0.15; else if (len < 100) s -= 0.15;
  if (q.hasAuthor) s += 0.1;
  if (q.hasDate) s += 0.1;
  if (q.structuredData) s += 0.1;
  if (Number(q.headingCount || 0) >= 2) s += 0.05;
  if (doc.canonical_document_id) s -= 0.3; // 重复惩罚
  return clamp01(s);
}

function exactScore(query: string, title: string, content: string): number {
  const q = normalizeUnicode(query).trim();
  if (!q) return 0;
  const t = normalizeUnicode(title);
  if (t.includes(q)) return 1;
  const qTokens = tokenize(query);
  if (!qTokens.length) return 0;
  const titleTokens = new Set(tokenize(title));
  const hitRatio = qTokens.filter((tok) => titleTokens.has(tok)).length / qTokens.length;
  const inContent = normalizeUnicode(content.slice(0, 3000)).includes(q) ? 0.3 : 0;
  return clamp01(hitRatio * 0.8 + inContent);
}

function snippetFor(query: string, content: string, description: string): string {
  const tokens = tokenize(query).filter((t) => t.length >= 2);
  const lower = normalizeUnicode(content);
  let bestIdx = -1;
  for (const tok of tokens) {
    const idx = lower.indexOf(tok);
    if (idx >= 0 && (bestIdx < 0 || idx < bestIdx)) bestIdx = idx;
  }
  if (bestIdx < 0) return (description || content.replace(/\s+/g, ' ')).slice(0, 280);
  const start = Math.max(0, bestIdx - 80);
  return (start > 0 ? '…' : '') + content.slice(start, start + 280).replace(/\s+/g, ' ') + '…';
}

export interface RankOptions {
  query: string;
  queryLanguage: string;
  intent: QueryIntent;
  category: SearchResultItem['category'];
}

/** 对自有索引命中排序，产出契约 Result[] */
export function rankIndexHits(hits: FtsHit[], opts: RankOptions): SearchResultItem[] {
  if (!hits.length) return [];
  const qVec = textVector(opts.query);
  // BM25 归一化：raw 越小越好，映射到 0..1
  const raws = hits.map((h) => h.bm25Raw);
  const min = Math.min(...raws), max = Math.max(...raws);
  const span = max - min || 1;

  const weights = opts.intent === 'news'
    ? { bm25: 0.3, semantic: 0.1, freshness: 0.3, quality: 0.1, language: 0.05, exact: 0.15 }
    : opts.intent === 'academic'
      ? { bm25: 0.35, semantic: 0.15, freshness: 0.05, quality: 0.2, language: 0.05, exact: 0.2 }
      : { bm25: 0.35, semantic: 0.15, freshness: 0.1, quality: 0.15, language: 0.05, exact: 0.2 };

  const results = hits.map((hit) => {
    const doc = hit.document;
    const breakdown: ScoreBreakdown = {
      bm25: clamp01(1 - (hit.bm25Raw - min) / span) * 0.9 + 0.1,
      semantic: clamp01(cosine(qVec, hit.vector)),
      freshness: freshnessScore(doc.publication_date, doc.last_verified_at, opts.intent),
      quality: qualityScore(doc),
      language: doc.language === opts.queryLanguage ? 1 : doc.language === 'und' ? 0.5 : 0.35,
      exact: exactScore(opts.query, doc.title, doc.main_content),
    };
    let score =
      breakdown.bm25 * weights.bm25 + breakdown.semantic * weights.semantic +
      breakdown.freshness * weights.freshness + breakdown.quality * weights.quality +
      breakdown.language * weights.language + breakdown.exact * weights.exact;
    // 意图适配
    if (opts.intent === 'academic' && doc.source_type === 'academic') score += 0.08;
    if (opts.intent === 'book' && doc.source_type === 'book') score += 0.08;
    if (opts.intent === 'navigational' && doc.domain.includes(opts.query.trim().toLowerCase())) score += 0.15;

    const reasons: string[] = [];
    if (breakdown.exact >= 0.8) reasons.push('标题精确匹配查询');
    else if (breakdown.bm25 >= 0.7) reasons.push('全文相关性高(BM25)');
    if (breakdown.semantic >= 0.4) reasons.push('语义接近(词面向量)');
    if (breakdown.freshness >= 0.8) reasons.push('内容新鲜');
    if (breakdown.quality >= 0.7) reasons.push('来源完整度高');
    if (breakdown.language === 1) reasons.push('语言与查询一致');
    if (doc.canonical_document_id) reasons.push('与已索引文档近重复，已降权');
    if (!reasons.length) reasons.push('与查询词相关');

    const item: SearchResultItem = {
      documentId: doc.document_id,
      title: doc.title || doc.canonical_url,
      url: doc.canonical_url,
      domain: doc.domain,
      description: doc.description,
      snippet: snippetFor(opts.query, doc.main_content, doc.description),
      language: doc.language,
      publishedAt: doc.publication_date,
      lastVerifiedAt: doc.last_verified_at,
      sourceType: doc.source_type,
      discoverySource: 'one-index',
      category: opts.category,
      score: Math.round(score * 10000) / 10000,
      scoreBreakdown: Object.fromEntries(
        Object.entries(breakdown).map(([k, v]) => [k, Math.round(v * 10000) / 10000]),
      ) as unknown as ScoreBreakdown,
      whySelected: reasons.join('；'),
      freshness: doc.last_verified_at,
    };
    return item;
  });
  return results.sort((a, b) => b.score - a.score);
}

/** RRF 融合多路排序（自有索引路 + 外部发现路），k=60 */
export function reciprocalRankFusion(lists: SearchResultItem[][], k = 60): SearchResultItem[] {
  const fused = new Map<string, { item: SearchResultItem; rrf: number }>();
  for (const list of lists) {
    list.forEach((item, idx) => {
      const key = item.url;
      const add = 1 / (k + idx + 1);
      const prev = fused.get(key);
      if (prev) {
        prev.rrf += add;
        // 同 URL 保留自有索引/实时抓取版本（出处更强）
        if (prev.item.discoverySource.startsWith('external:') && !item.discoverySource.startsWith('external:')) {
          prev.item = item;
        }
      } else {
        fused.set(key, { item, rrf: add });
      }
    });
  }
  return [...fused.values()]
    .sort((a, b) => b.rrf - a.rrf)
    .map(({ item, rrf }) => ({ ...item, score: Math.round((item.score * 0.7 + rrf * 10 * 0.3) * 10000) / 10000 }));
}
