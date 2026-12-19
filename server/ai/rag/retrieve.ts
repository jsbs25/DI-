import { eq, or } from 'drizzle-orm';
import { db, isCloudSqlConfigured } from '../../../src/db/index.ts';
import { aiRagChunks } from '../../../src/db/schema.ts';
import {
  computeDeterministicEmbedding,
  embedText,
  memoryRagFallbackStore,
  tokenizeForSearch,
  type StoredRagChunk,
} from './ingest.ts';

export interface RagCitation {
  id: string;
  index: number;
  docId: string;
  title: string;
  sourceUrl: string;
  snippet: string;
  score: number;
  permissionScope: string;
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 0 ? dot / denom : 0;
}

function keywordOverlapScore(queryTokens: string[], docTokens: string[], content: string): number {
  if (queryTokens.length === 0) return 0;
  const docSet = new Set(docTokens);
  const lowerContent = content.toLowerCase();
  let matched = 0;
  for (const tok of queryTokens) {
    if (docSet.has(tok) || lowerContent.includes(tok)) {
      matched += 1;
    }
  }
  return matched / queryTokens.length;
}

export async function retrieveHybridRag(params: {
  userId: string;
  allowedScopes: string[];
  query: string;
  topK?: number;
}): Promise<RagCitation[]> {
  const topK = Math.max(1, Math.min(10, params.topK ?? 4));
  const query = String(params.query || '').trim();
  if (!query) return [];

  let candidates: StoredRagChunk[] = [];

  if (isCloudSqlConfigured()) {
    try {
      // Strict tenant + permission filter: only caller's own records OR explicitly public records
      const rows = await db
        .select()
        .from(aiRagChunks)
        .where(or(eq(aiRagChunks.userId, params.userId), eq(aiRagChunks.permissionScope, 'public')))
        .limit(200);

      candidates = rows.map((r) => ({
        id: r.id,
        userId: r.userId,
        docId: r.docId,
        title: r.title,
        sourceUrl: r.sourceUrl,
        permissionScope: r.permissionScope,
        content: r.content,
        keywords: Array.isArray(r.keywordsJson) ? r.keywordsJson : [],
        embedding: Array.isArray(r.embeddingJson) ? r.embeddingJson : [],
        metadata: (r.metadataJson && typeof r.metadataJson === 'object' ? r.metadataJson : {}) as Record<string, unknown>,
      }));
    } catch (err) {
      console.error('[ai-rag/retrieve] PostgreSQL query failed:', err);
      return [];
    }
  } else {
    candidates = memoryRagFallbackStore.filter(
      (c) => c.userId === params.userId || c.permissionScope === 'public',
    );
  }

  // Enforce allowed permission scopes strictly
  const scopeSet = new Set(params.allowedScopes);
  const authorized = candidates.filter((c) => {
    if (c.userId === params.userId) return true;
    return c.permissionScope === 'public' && scopeSet.has('public');
  });

  if (authorized.length === 0) return [];

  const queryTokens = tokenizeForSearch(query);
  const queryVec = await embedText(query);
  const detQueryVec = computeDeterministicEmbedding(query);

  // Hybrid scoring: keyword rank + vector cosine rank fused via Reciprocal Rank Fusion (RRF) + weighted rerank
  const scored = authorized.map((chunk) => {
    const kwScore = keywordOverlapScore(queryTokens, chunk.keywords, chunk.content);
    const vecTarget = chunk.embedding.length === queryVec.length ? queryVec : detQueryVec;
    const vecScore = Math.max(0, cosineSimilarity(vecTarget, chunk.embedding));
    return { chunk, kwScore, vecScore };
  });

  const byKw = [...scored].sort((a, b) => b.kwScore - a.kwScore);
  const byVec = [...scored].sort((a, b) => b.vecScore - a.vecScore);
  const kwRank = new Map(byKw.map((item, idx) => [item.chunk.id, idx + 1]));
  const vecRank = new Map(byVec.map((item, idx) => [item.chunk.id, idx + 1]));

  const reranked = scored
    .map((item) => {
      const rrf = 1 / (30 + (kwRank.get(item.chunk.id) || 99)) + 1 / (30 + (vecRank.get(item.chunk.id) || 99));
      const combined = item.kwScore * 0.55 + item.vecScore * 0.35 + rrf * 2.5;
      return { ...item, combined };
    })
    .filter((item) => item.kwScore > 0.05 || item.vecScore > 0.15)
    .sort((a, b) => b.combined - a.combined)
    .slice(0, topK);

  return reranked.map((item, idx) => ({
    id: item.chunk.id,
    index: idx + 1,
    docId: item.chunk.docId,
    title: item.chunk.title || `Document ${item.chunk.docId}`,
    sourceUrl: item.chunk.sourceUrl,
    snippet: item.chunk.content.slice(0, 260),
    score: Number(item.combined.toFixed(4)),
    permissionScope: item.chunk.permissionScope,
  }));
}
