/**
 * ONE READING ENGINE · 阅读知识记忆（§5）
 *
 * 增量新表（不动既有 lib_* 表，无破坏性改动）：
 * - reading_knowledge：按来源类型区分 原文摘录 / 用户笔记 / AI 讲解 /
 *   用户确认知识 / 学习事件；AI 讲解默认未确认，用户确认后才转 user_confirmed。
 * - reading_conversations：每本书的阅读对话落库（问答上下文持久化）。
 *
 * 纪律：全部 user_id 隔离；没真存上不许声称记住（save 返回真实行）；
 * 跨书检索只返回本人可读文档的真实段落（走 libraryIntel hybridSearch 隔离）。
 */
import type { DatabaseSync } from 'node:sqlite';
import { newLibId, nowIso } from '../libraryIntel/db.ts';
import { libFail, type HybridHit, type HybridSearchFn, type LibResult } from '../libraryIntel/readingAi.ts';

export type ReadingKnowledgeSourceType =
  | 'raw_excerpt'
  | 'user_note'
  | 'ai_explanation'
  | 'user_confirmed'
  | 'learning_event';

export interface ReadingKnowledge {
  id: string;
  user_id: string;
  source_type: ReadingKnowledgeSourceType;
  title: string;
  body: string;
  doc_id: string | null;
  chapter_id: string | null;
  chunk_id: string | null;
  quote: string;
  lang: string;
  created_at: string;
  updated_at: string;
}

const SOURCE_TYPES: ReadingKnowledgeSourceType[] = [
  'raw_excerpt',
  'user_note',
  'ai_explanation',
  'user_confirmed',
  'learning_event',
];

export function ensureReadingEngineTables(db: DatabaseSync): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS reading_knowledge (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'user_note',
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  doc_id TEXT,
  chapter_id TEXT,
  chunk_id TEXT,
  quote TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reading_know_user ON reading_knowledge(user_id, source_type);
CREATE INDEX IF NOT EXISTS idx_reading_know_doc ON reading_knowledge(user_id, doc_id);
CREATE TABLE IF NOT EXISTS reading_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reading_conv ON reading_conversations(user_id, doc_id, created_at);
`);
}

function clamp(v: unknown, max: number): string {
  return String(v ?? '').trim().slice(0, max);
}

export function createReadingMemory(deps: { db: DatabaseSync; search: HybridSearchFn }) {
  const { db, search } = deps;
  ensureReadingEngineTables(db);

  function saveKnowledge(
    userId: string,
    input: {
      sourceType?: string;
      title: string;
      body?: string;
      docId?: string | null;
      chapterId?: string | null;
      chunkId?: string | null;
      quote?: string;
      lang?: string;
    },
  ): LibResult<ReadingKnowledge> {
    const title = clamp(input.title, 300);
    if (!title) return libFail(400, 'TITLE_REQUIRED', '标题不能为空。');
    const sourceType = (SOURCE_TYPES as string[]).includes(String(input.sourceType || ''))
      ? (input.sourceType as ReadingKnowledgeSourceType)
      : 'user_note';
    const row: ReadingKnowledge = {
      id: newLibId('rknow'),
      user_id: userId,
      source_type: sourceType,
      title,
      body: clamp(input.body, 8000),
      doc_id: input.docId ? String(input.docId) : null,
      chapter_id: input.chapterId ? String(input.chapterId) : null,
      chunk_id: input.chunkId ? String(input.chunkId) : null,
      quote: clamp(input.quote, 2000),
      lang: clamp(input.lang, 10),
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    db.prepare(
      `INSERT INTO reading_knowledge
       (id, user_id, source_type, title, body, doc_id, chapter_id, chunk_id, quote, lang, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      row.id, row.user_id, row.source_type, row.title, row.body, row.doc_id,
      row.chapter_id, row.chunk_id, row.quote, row.lang, row.created_at, row.updated_at,
    );
    return { ok: true, value: row };
  }

  function listKnowledge(
    userId: string,
    opts?: { sourceType?: string; docId?: string; limit?: number; offset?: number },
  ): { items: ReadingKnowledge[]; total: number } {
    const where: string[] = ['user_id = ?'];
    const params: Array<string | number> = [userId];
    if (opts?.sourceType && (SOURCE_TYPES as string[]).includes(opts.sourceType)) {
      where.push('source_type = ?');
      params.push(opts.sourceType);
    }
    if (opts?.docId) {
      where.push('doc_id = ?');
      params.push(opts.docId);
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const limit = Math.max(1, Math.min(200, opts?.limit ?? 50));
    const offset = Math.max(0, opts?.offset ?? 0);
    const totalRow = db.prepare(`SELECT COUNT(*) AS c FROM reading_knowledge ${whereSql}`).get(...params) as { c: number };
    const items = db
      .prepare(`SELECT * FROM reading_knowledge ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as unknown as ReadingKnowledge[];
    return { items, total: Number(totalRow.c) };
  }

  function getOwned(userId: string, id: string): ReadingKnowledge | null {
    const row = db
      .prepare('SELECT * FROM reading_knowledge WHERE id = ? AND user_id = ?')
      .get(String(id || ''), userId) as ReadingKnowledge | undefined;
    return row ?? null;
  }

  /** 用户确认：AI 讲解/原文摘录 → user_confirmed（用户说了算）。 */
  function confirmKnowledge(userId: string, id: string): LibResult<ReadingKnowledge> {
    const cur = getOwned(userId, id);
    if (!cur) return libFail(404, 'KNOWLEDGE_NOT_FOUND', '知识条目不存在。');
    const next = { ...cur, source_type: 'user_confirmed' as ReadingKnowledgeSourceType, updated_at: nowIso() };
    db.prepare('UPDATE reading_knowledge SET source_type = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
      next.source_type, next.updated_at, next.id, userId,
    );
    return { ok: true, value: next };
  }

  function deleteKnowledge(userId: string, id: string): LibResult<{ deleted: boolean }> {
    const cur = getOwned(userId, id);
    if (!cur) return libFail(404, 'KNOWLEDGE_NOT_FOUND', '知识条目不存在。');
    db.prepare('DELETE FROM reading_knowledge WHERE id = ? AND user_id = ?').run(cur.id, userId);
    return { ok: true, value: { deleted: true } };
  }

  /* ---------------- 阅读对话 ---------------- */

  function appendConversation(userId: string, docId: string, role: 'user' | 'assistant', content: string): void {
    db.prepare(
      'INSERT INTO reading_conversations (id, user_id, doc_id, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(newLibId('rconv'), userId, docId, role, String(content || '').slice(0, 4000), nowIso());
  }

  function getConversation(
    userId: string,
    docId: string,
    limit = 6,
  ): Array<{ role: 'user' | 'assistant'; content: string }> {
    const rows = db
      .prepare(
        'SELECT role, content FROM reading_conversations WHERE user_id = ? AND doc_id = ? ORDER BY created_at DESC LIMIT ?',
      )
      .all(userId, docId, Math.max(1, Math.min(20, limit))) as unknown as Array<{ role: string; content: string }>;
    return rows
      .reverse()
      .map((r) => ({ role: r.role === 'assistant' ? ('assistant' as const) : ('user' as const), content: r.content }));
  }

  /* ---------------- 跨书概念检索 ---------------- */

  /**
   * 同一概念跨书关联：hybridSearch 全库（按 userId 隔离）→ 按书分组真实段落，
   * 并附本人 reading_knowledge 里标题/正文命中的条目。不生成任何新文字，不编造。
   */
  async function searchAcrossBooks(
    userId: string,
    concept: string,
    opts?: { limit?: number },
  ): Promise<LibResult<{
    concept: string;
    byBook: Array<{ docId: string; docTitle: string; hits: HybridHit[] }>;
    knowledge: ReadingKnowledge[];
    notice: string;
  }>> {
    const q = String(concept || '').trim().slice(0, 200);
    if (!q) return libFail(400, 'CONCEPT_REQUIRED', '概念不能为空。');
    const hits = await search(userId, q, { limit: Math.max(4, Math.min(24, opts?.limit ?? 16)) });
    const grouped = new Map<string, { docId: string; docTitle: string; hits: HybridHit[] }>();
    for (const h of hits) {
      const key = h.citation.docId;
      if (!grouped.has(key)) grouped.set(key, { docId: key, docTitle: h.citation.docTitle, hits: [] });
      grouped.get(key)!.hits.push(h);
    }
    const knowledge = db
      .prepare(
        `SELECT * FROM reading_knowledge WHERE user_id = ? AND (title LIKE ? OR body LIKE ?)
         ORDER BY created_at DESC LIMIT 20`,
      )
      .all(userId, `%${q}%`, `%${q}%`) as unknown as ReadingKnowledge[];
    return {
      ok: true,
      value: {
        concept: q,
        byBook: [...grouped.values()],
        knowledge,
        notice:
          hits.length === 0 && knowledge.length === 0
            ? '你的书库与知识库里都没有找到这个概念的依据，未编造任何关联。'
            : `共 ${grouped.size} 本书命中 ${hits.length} 段原文，另有 ${knowledge.length} 条已存知识相关；均为真实检索结果。`,
      },
    };
  }

  return {
    saveKnowledge,
    listKnowledge,
    confirmKnowledge,
    deleteKnowledge,
    appendConversation,
    getConversation,
    searchAcrossBooks,
  };
}

export type ReadingMemory = ReturnType<typeof createReadingMemory>;
