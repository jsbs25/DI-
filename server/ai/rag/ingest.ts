import { createHash, randomUUID } from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { db, isCloudSqlConfigured } from '../../../src/db/index.ts';
import { aiRagChunks } from '../../../src/db/schema.ts';

export interface RagIngestInput {
  userId: string;
  docId?: string;
  title: string;
  content: string;
  sourceUrl?: string;
  permissionScope?: 'private' | 'shared' | 'public';
  metadata?: Record<string, unknown>;
}

export interface StoredRagChunk {
  id: string;
  userId: string;
  docId: string;
  title: string;
  sourceUrl: string;
  permissionScope: string;
  content: string;
  keywords: string[];
  embedding: number[];
  metadata: Record<string, unknown>;
}

// Lightweight fallback buffer used only when running isolated unit tests without Cloud SQL env
export const memoryRagFallbackStore: StoredRagChunk[] = [];

export function tokenizeForSearch(text: string): string[] {
  const clean = String(text || '').toLowerCase();
  const latin = clean.match(/[a-z0-9_]{2,}/g) || [];
  const arabic = clean.match(/[\u0600-\u06FF]{2,}/g) || [];
  const cjkChars = clean.match(/[\u4E00-\u9FFF]/g) || [];
  const cjkBigrams: string[] = [];
  for (let i = 0; i < cjkChars.length - 1; i += 1) {
    cjkBigrams.push(cjkChars[i] + cjkChars[i + 1]);
  }
  return Array.from(new Set([...latin, ...arabic, ...cjkBigrams, ...cjkChars])).slice(0, 120);
}

/**
 * Deterministic 64-dim hashed feature embedding fallback so hybrid vector + keyword retrieval
 * works even without external embedding calls or during offline unit tests.
 */
export function computeDeterministicEmbedding(text: string, dims = 64): number[] {
  const tokens = tokenizeForSearch(text);
  const vec = new Float64Array(dims);
  for (const tok of tokens) {
    const digest = createHash('sha256').update(tok).digest();
    const bucket = digest[0] % dims;
    const sign = (digest[1] & 1) === 0 ? 1 : -1;
    vec[bucket] += sign;
  }
  let norm = 0;
  for (let i = 0; i < dims; i += 1) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  return Array.from(vec, (v) => Number((v / norm).toFixed(5)));
}

let embedClient: GoogleGenAI | null = null;

export async function embedText(text: string): Promise<number[]> {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey || text.length < 3) {
    return computeDeterministicEmbedding(text);
  }
  try {
    if (!embedClient) {
      embedClient = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
    }
    const result = await embedClient.models.embedContent({
      model: 'gemini-embedding-2',
      contents: [text.slice(0, 2000)],
    });
    const values = result.embeddings?.[0]?.values;
    if (Array.isArray(values) && values.length > 0) {
      return values.slice(0, 128).map((n) => Number(Number(n).toFixed(5)));
    }
  } catch {
    // Graceful fallback to deterministic embedding
  }
  return computeDeterministicEmbedding(text);
}

export function splitIntoChunks(content: string, maxChars = 480, overlapChars = 80): string[] {
  const normalized = String(content || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const chunks: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    let end = Math.min(normalized.length, start + maxChars);
    if (end < normalized.length) {
      const boundary = Math.max(
        normalized.lastIndexOf('\n', end),
        normalized.lastIndexOf('。', end),
        normalized.lastIndexOf('. ', end),
        normalized.lastIndexOf('؟', end),
      );
      if (boundary > start + maxChars * 0.45) {
        end = boundary + 1;
      }
    }
    const piece = normalized.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= normalized.length) break;
    start = Math.max(start + 1, end - overlapChars);
  }
  return chunks;
}

export async function ingestRagDocument(input: RagIngestInput): Promise<{
  docId: string;
  chunkCount: number;
  chunkIds: string[];
}> {
  const docId = input.docId || `doc_${randomUUID().slice(0, 12)}`;
  const permissionScope = input.permissionScope || 'private';
  const rawChunks = splitIntoChunks(input.content);
  const chunkIds: string[] = [];

  for (let i = 0; i < rawChunks.length; i += 1) {
    const piece = rawChunks[i];
    const id = randomUUID();
    chunkIds.push(id);
    const keywords = tokenizeForSearch(`${input.title} ${piece}`);
    const embedding = await embedText(piece);
    const record: StoredRagChunk = {
      id,
      userId: input.userId,
      docId,
      title: input.title,
      sourceUrl: input.sourceUrl || '',
      permissionScope,
      content: piece,
      keywords,
      embedding,
      metadata: { ...(input.metadata || {}), chunkIndex: i, totalChunks: rawChunks.length },
    };

    if (isCloudSqlConfigured()) {
      await db.insert(aiRagChunks).values({
        id: record.id,
        userId: record.userId,
        docId: record.docId,
        title: record.title,
        sourceUrl: record.sourceUrl,
        permissionScope: record.permissionScope,
        content: record.content,
        keywordsJson: record.keywords,
        embeddingJson: record.embedding,
        metadataJson: record.metadata,
      });
    } else {
      memoryRagFallbackStore.push(record);
    }
  }

  return { docId, chunkCount: chunkIds.length, chunkIds };
}
