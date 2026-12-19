import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { db, isCloudSqlConfigured } from '../../../src/db/index.ts';
import { aiMemories } from '../../../src/db/schema.ts';

export interface MemoryRecord {
  id: string;
  userId: string;
  scope: string;
  keyOrSummary: string;
  embeddingRef: string | null;
  updatedAt: string;
}

const fallbackMemories: MemoryRecord[] = [];

/**
 * Redacts PII and secrets (API keys, emails, phone numbers, JWTs) before persisting to long-term memory.
 */
export function sanitizeMemoryText(raw: string): string {
  return String(raw || '')
    .replace(/\b(AIza[0-9A-Za-z\-_]{20,}|sk-[0-9A-Za-z\-_]{16,}|ghp_[0-9A-Za-z]{20,})\b/g, '[REDACTED_SECRET]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_TOKEN]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/\b(?:\+?\d{1,3}[\s-]?)?(?:\d{3}[\s-]?){2}\d{4}\b/g, '[REDACTED_PHONE]')
    .trim()
    .slice(0, 500);
}

export async function listUserMemories(userId: string, scope?: string, limit = 16): Promise<MemoryRecord[]> {
  if (!isCloudSqlConfigured()) {
    return fallbackMemories
      .filter((m) => m.userId === userId && (!scope || m.scope === scope))
      .slice(0, limit);
  }
  try {
    const cond = scope
      ? and(eq(aiMemories.userId, userId), eq(aiMemories.scope, scope))
      : eq(aiMemories.userId, userId);

    const rows = await db
      .select()
      .from(aiMemories)
      .where(cond)
      .orderBy(desc(aiMemories.updatedAt))
      .limit(limit);

    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      scope: r.scope,
      keyOrSummary: r.keyOrSummary,
      embeddingRef: r.embeddingRef,
      updatedAt: r.updatedAt.toISOString(),
    }));
  } catch (err) {
    console.error('[ai-memory/store] Failed to list memories:', err);
    return [];
  }
}

export async function saveUserMemory(params: {
  userId: string;
  scope: string;
  keyOrSummary: string;
  embeddingRef?: string | null;
  isTemporary?: boolean;
}): Promise<MemoryRecord | null> {
  // Hard privacy rule: temporary sessions NEVER write to long-term memory
  if (params.isTemporary) return null;

  const cleanSummary = sanitizeMemoryText(params.keyOrSummary);
  if (cleanSummary.length < 4) return null;

  const id = randomUUID();
  const now = new Date();
  const record: MemoryRecord = {
    id,
    userId: params.userId,
    scope: params.scope || 'preference',
    keyOrSummary: cleanSummary,
    embeddingRef: params.embeddingRef ?? null,
    updatedAt: now.toISOString(),
  };

  if (!isCloudSqlConfigured()) {
    fallbackMemories.unshift(record);
    return record;
  }

  try {
    await db.insert(aiMemories).values({
      id: record.id,
      userId: record.userId,
      scope: record.scope,
      keyOrSummary: record.keyOrSummary,
      embeddingRef: record.embeddingRef,
      updatedAt: now,
    });
    return record;
  } catch (err) {
    console.error('[ai-memory/store] Failed to persist memory:', err);
    return null;
  }
}

export async function deleteUserMemory(userId: string, memoryId: string): Promise<boolean> {
  if (!isCloudSqlConfigured()) {
    const idx = fallbackMemories.findIndex((m) => m.id === memoryId && m.userId === userId);
    if (idx < 0) return false;
    fallbackMemories.splice(idx, 1);
    return true;
  }
  try {
    const deleted = await db
      .delete(aiMemories)
      .where(and(eq(aiMemories.id, memoryId), eq(aiMemories.userId, userId)))
      .returning({ id: aiMemories.id });
    return deleted.length > 0;
  } catch (err) {
    console.error('[ai-memory/store] Failed to delete memory:', err);
    return false;
  }
}

/**
 * Extracts explicit stable user preferences ("以后请用中文回复", "I prefer concise bullets")
 * so long-term memory stays compact and high-signal.
 */
export function extractMemoryCandidateFromMessage(userMessage: string): string | null {
  const text = String(userMessage || '').trim();
  if (text.length < 8 || text.length > 260) return null;
  if (/(记住|以后请|我偏好|我喜欢用|我的母语是|请一直用|remember that|i prefer|my goal is|always reply in)/i.test(text)) {
    return sanitizeMemoryText(text);
  }
  return null;
}
