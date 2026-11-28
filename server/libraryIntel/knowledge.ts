/**
 * ONE LIBRARY INTELLIGENCE · 知识条目与图谱（子任务 B）
 *
 * 职责：lib_knowledge / lib_edges CRUD（强制 user_id 隔离）、
 * extractFromBook（AI 生成 verified=0，用户核对后才可标 verified=1）、
 * 用户修正/删除/导出（JSON / Markdown）。
 *
 * 隔离铁律：所有查询带 user_id 过滤；跨用户访问一律 404 语义（不泄露存在性）。
 * 来源追踪：AI 提取的条目必须带 source_doc_id + source_chunk_id，
 * 且 chunk 必须真实存在于该文档（readingAi 已校验，落库前再验一次）。
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  newLibId,
  nowIso,
  type LibEdge,
  type LibKnowledge,
  type KnowledgeKind,
} from './db.ts';
import {
  libFail,
  loadReadableDocument,
  type LibResult,
  type ReadingAi,
} from './readingAi.ts';

export interface KnowledgeDeps {
  db: DatabaseSync;
  readingAi: ReadingAi;
}

const KINDS: KnowledgeKind[] = ['concept', 'person', 'claim', 'note', 'card'];
const MAX_TITLE = 300;
const MAX_BODY = 8000;

function clampText(v: unknown, max: number): string {
  return String(v ?? '').trim().slice(0, max);
}

export function createKnowledge(deps: KnowledgeDeps) {
  const { db, readingAi } = deps;

  function getOwnedKnowledge(userId: string, id: string): LibKnowledge | null {
    const row = db
      .prepare('SELECT * FROM lib_knowledge WHERE id = ? AND user_id = ?')
      .get(String(id || ''), userId) as LibKnowledge | undefined;
    return row ?? null;
  }

  function getOwnedEdge(userId: string, id: string): LibEdge | null {
    const row = db
      .prepare('SELECT * FROM lib_edges WHERE id = ? AND user_id = ?')
      .get(String(id || ''), userId) as LibEdge | undefined;
    return row ?? null;
  }

  /** 列表：按 kind / 来源文档过滤，默认只看自己的。 */
  function listKnowledge(
    userId: string,
    opts?: { kind?: string; sourceDocId?: string; limit?: number; offset?: number },
  ): { items: LibKnowledge[]; total: number } {
    const where: string[] = ['user_id = ?'];
    const params: Array<string | number> = [userId];
    if (opts?.kind && (KINDS as string[]).includes(opts.kind)) {
      where.push('kind = ?');
      params.push(opts.kind);
    }
    if (opts?.sourceDocId) {
      where.push('source_doc_id = ?');
      params.push(opts.sourceDocId);
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const limit = Math.max(1, Math.min(200, opts?.limit ?? 50));
    const offset = Math.max(0, opts?.offset ?? 0);
    const totalRow = db
      .prepare(`SELECT COUNT(*) AS c FROM lib_knowledge ${whereSql}`)
      .get(...params) as { c: number };
    const items = db
      .prepare(
        `SELECT * FROM lib_knowledge ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as unknown as LibKnowledge[];
    return { items, total: Number(totalRow.c) };
  }

  function getKnowledge(userId: string, id: string): LibResult<LibKnowledge> {
    const row = getOwnedKnowledge(userId, id);
    if (!row) return libFail(404, 'KNOWLEDGE_NOT_FOUND', '知识条目不存在。');
    return { ok: true, value: row };
  }

  /** 手动新建（用户自己的笔记/概念）：verified 直接按用户确认处理（source=user 语义）。 */
  function createKnowledgeItem(
    userId: string,
    input: {
      kind?: string;
      title: string;
      body?: string;
      sourceDocId?: string | null;
      sourceChunkId?: string | null;
    },
  ): LibResult<LibKnowledge> {
    const title = clampText(input.title, MAX_TITLE);
    if (!title) return libFail(400, 'TITLE_REQUIRED', '标题不能为空。');
    const kind = (KINDS as string[]).includes(String(input.kind || ''))
      ? (input.kind as KnowledgeKind)
      : 'note';
    // 来源校验：给了 chunk 就必须真实存在且属于所给文档，防止伪造来源
    let sourceDocId: string | null = null;
    let sourceChunkId: string | null = null;
    if (input.sourceChunkId) {
      const chunk = db
        .prepare('SELECT id, doc_id FROM lib_chunks WHERE id = ?')
        .get(String(input.sourceChunkId)) as { id: string; doc_id: string } | undefined;
      if (!chunk) return libFail(400, 'SOURCE_CHUNK_INVALID', '来源段落不存在，不能挂这个来源。');
      const docRes = loadReadableDocument(db, userId, chunk.doc_id);
      if (!docRes.ok) return docRes;
      sourceChunkId = chunk.id;
      sourceDocId = chunk.doc_id;
    } else if (input.sourceDocId) {
      const docRes = loadReadableDocument(db, userId, String(input.sourceDocId));
      if (!docRes.ok) return docRes;
      sourceDocId = docRes.value.id;
    }
    const row: LibKnowledge = {
      id: newLibId('know'),
      user_id: userId,
      kind,
      title,
      body: clampText(input.body, MAX_BODY),
      source_doc_id: sourceDocId,
      source_chunk_id: sourceChunkId,
      verified: 1, // 用户亲手建的，视为已确认
      created_at: nowIso(),
    };
    db.prepare(
      `INSERT INTO lib_knowledge (id, user_id, kind, title, body, source_doc_id, source_chunk_id, verified, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(row.id, row.user_id, row.kind, row.title, row.body, row.source_doc_id, row.source_chunk_id, row.verified, row.created_at);
    return { ok: true, value: row };
  }

  /** 用户修正：可改标题/正文/类型，可把 verified 标为已核验（1）或退回未核验（0）。 */
  function updateKnowledgeItem(
    userId: string,
    id: string,
    patch: { kind?: string; title?: string; body?: string; verified?: boolean },
  ): LibResult<LibKnowledge> {
    const cur = getOwnedKnowledge(userId, id);
    if (!cur) return libFail(404, 'KNOWLEDGE_NOT_FOUND', '知识条目不存在。');
    const next: LibKnowledge = {
      ...cur,
      kind:
        patch.kind && (KINDS as string[]).includes(patch.kind)
          ? (patch.kind as KnowledgeKind)
          : cur.kind,
      title: patch.title !== undefined ? clampText(patch.title, MAX_TITLE) || cur.title : cur.title,
      body: patch.body !== undefined ? clampText(patch.body, MAX_BODY) : cur.body,
      verified: patch.verified === undefined ? cur.verified : patch.verified ? 1 : 0,
    };
    db.prepare(
      'UPDATE lib_knowledge SET kind = ?, title = ?, body = ?, verified = ? WHERE id = ? AND user_id = ?',
    ).run(next.kind, next.title, next.body, next.verified, next.id, userId);
    return { ok: true, value: next };
  }

  /** 删除条目，并连带删除以它为端点的自己的边（不留悬空边）。 */
  function deleteKnowledgeItem(userId: string, id: string): LibResult<{ deleted: boolean }> {
    const cur = getOwnedKnowledge(userId, id);
    if (!cur) return libFail(404, 'KNOWLEDGE_NOT_FOUND', '知识条目不存在。');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM lib_edges WHERE user_id = ? AND (from_id = ? OR to_id = ?)').run(
        userId,
        cur.id,
        cur.id,
      );
      db.prepare('DELETE FROM lib_knowledge WHERE id = ? AND user_id = ?').run(cur.id, userId);
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {}
      throw err;
    }
    return { ok: true, value: { deleted: true } };
  }

  /* ---------------- 图谱边 ---------------- */

  function listEdges(
    userId: string,
    opts?: { knowledgeId?: string; limit?: number },
  ): LibEdge[] {
    const limit = Math.max(1, Math.min(500, opts?.limit ?? 200));
    if (opts?.knowledgeId) {
      return db
        .prepare(
          'SELECT * FROM lib_edges WHERE user_id = ? AND (from_id = ? OR to_id = ?) LIMIT ?',
        )
        .all(userId, opts.knowledgeId, opts.knowledgeId, limit) as unknown as LibEdge[];
    }
    return db
      .prepare('SELECT * FROM lib_edges WHERE user_id = ? LIMIT ?')
      .all(userId, limit) as unknown as LibEdge[];
  }

  /** 建边：两端必须都是自己的知识条目；source=user 的边视为已确认。 */
  function createEdge(
    userId: string,
    input: { fromId: string; toId: string; rel: string; source?: 'ai' | 'user' },
  ): LibResult<LibEdge> {
    const from = getOwnedKnowledge(userId, input.fromId);
    const to = getOwnedKnowledge(userId, input.toId);
    if (!from || !to) return libFail(404, 'KNOWLEDGE_NOT_FOUND', '知识条目不存在。');
    if (from.id === to.id) return libFail(400, 'EDGE_SELF', '不能把条目连到它自己。');
    const rel = clampText(input.rel, 120);
    if (!rel) return libFail(400, 'REL_REQUIRED', '关系名称不能为空。');
    const source = input.source === 'ai' ? 'ai' : 'user';
    // 去重：同一对 + 同一关系只保留一条
    const existing = db
      .prepare('SELECT * FROM lib_edges WHERE user_id = ? AND from_id = ? AND to_id = ? AND rel = ?')
      .get(userId, from.id, to.id, rel) as LibEdge | undefined;
    if (existing) return { ok: true, value: existing };
    const row: LibEdge = {
      id: newLibId('edge'),
      user_id: userId,
      from_id: from.id,
      to_id: to.id,
      rel,
      source,
      verified: source === 'user' ? 1 : 0,
    };
    db.prepare(
      'INSERT INTO lib_edges (id, user_id, from_id, to_id, rel, source, verified) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(row.id, row.user_id, row.from_id, row.to_id, row.rel, row.source, row.verified);
    return { ok: true, value: row };
  }

  function updateEdge(
    userId: string,
    id: string,
    patch: { rel?: string; verified?: boolean },
  ): LibResult<LibEdge> {
    const cur = getOwnedEdge(userId, id);
    if (!cur) return libFail(404, 'EDGE_NOT_FOUND', '关系不存在。');
    const next: LibEdge = {
      ...cur,
      rel: patch.rel !== undefined ? clampText(patch.rel, 120) || cur.rel : cur.rel,
      verified: patch.verified === undefined ? cur.verified : patch.verified ? 1 : 0,
    };
    db.prepare('UPDATE lib_edges SET rel = ?, verified = ? WHERE id = ? AND user_id = ?').run(
      next.rel,
      next.verified,
      next.id,
      userId,
    );
    return { ok: true, value: next };
  }

  function deleteEdge(userId: string, id: string): LibResult<{ deleted: boolean }> {
    const cur = getOwnedEdge(userId, id);
    if (!cur) return libFail(404, 'EDGE_NOT_FOUND', '关系不存在。');
    db.prepare('DELETE FROM lib_edges WHERE id = ? AND user_id = ?').run(cur.id, userId);
    return { ok: true, value: { deleted: true } };
  }

  /* ---------------- AI 提取落库 ---------------- */

  /**
   * 从一本书提取概念/论点并落库：verified=0（未核验），带真实 source_chunk_id。
   * 同名条目（同 user+kind+title）已存在则跳过，避免反复提取刷屏。
   */
  async function extractFromBook(
    userId: string,
    docId: string,
    opts?: { focus?: string },
  ): Promise<LibResult<{ created: LibKnowledge[]; skipped: number; notice: string }>> {
    const ext = await readingAi.extractConceptsAndClaims(userId, docId, opts);
    if (!ext.ok) return ext;
    const created: LibKnowledge[] = [];
    let skipped = 0;
    const insert = (
      kind: KnowledgeKind,
      item: { title: string; body: string; chunkId: string },
    ) => {
      const dup = db
        .prepare(
          'SELECT id FROM lib_knowledge WHERE user_id = ? AND kind = ? AND title = ? LIMIT 1',
        )
        .get(userId, kind, item.title) as { id: string } | undefined;
      if (dup) {
        skipped += 1;
        return;
      }
      const row: LibKnowledge = {
        id: newLibId('know'),
        user_id: userId,
        kind,
        title: item.title.slice(0, MAX_TITLE),
        body: item.body.slice(0, MAX_BODY),
        source_doc_id: docId,
        source_chunk_id: item.chunkId,
        verified: 0,
        created_at: nowIso(),
      };
      db.prepare(
        `INSERT INTO lib_knowledge (id, user_id, kind, title, body, source_doc_id, source_chunk_id, verified, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(row.id, row.user_id, row.kind, row.title, row.body, row.source_doc_id, row.source_chunk_id, row.verified, row.created_at);
      created.push(row);
    };
    for (const c of ext.value.concepts) insert('concept', c);
    for (const c of ext.value.claims) insert('claim', c);
    return {
      ok: true,
      value: { created, skipped, notice: ext.value.notice },
    };
  }

  /* ---------------- 导出 ---------------- */

  /** 导出自己的知识库（条目+边+来源文档标题），JSON 或 Markdown。 */
  function exportKnowledge(
    userId: string,
    format: 'json' | 'markdown',
  ): { contentType: string; filename: string; content: string } {
    const items = db
      .prepare('SELECT * FROM lib_knowledge WHERE user_id = ? ORDER BY created_at ASC')
      .all(userId) as unknown as LibKnowledge[];
    const edges = listEdges(userId, { limit: 500 });
    const docTitles = new Map<string, string>();
    for (const it of items) {
      if (it.source_doc_id && !docTitles.has(it.source_doc_id)) {
        const d = db
          .prepare('SELECT title FROM lib_documents WHERE id = ?')
          .get(it.source_doc_id) as { title: string } | undefined;
        docTitles.set(it.source_doc_id, d?.title || '');
      }
    }
    const titleById = new Map(items.map((i) => [i.id, i.title]));
    if (format === 'json') {
      const payload = {
        exportedAt: nowIso(),
        knowledge: items.map((i) => ({
          ...i,
          source_doc_title: i.source_doc_id ? docTitles.get(i.source_doc_id) || null : null,
        })),
        edges: edges.map((e) => ({
          ...e,
          from_title: titleById.get(e.from_id) || null,
          to_title: titleById.get(e.to_id) || null,
        })),
      };
      return {
        contentType: 'application/json; charset=utf-8',
        filename: 'one-library-knowledge.json',
        content: JSON.stringify(payload, null, 2),
      };
    }
    const lines: string[] = ['# 我的知识库（ONE 图书馆）', '', `导出时间：${nowIso()}`, ''];
    for (const i of items) {
      lines.push(`## ${i.title}`);
      lines.push('');
      lines.push(`- 类型：${i.kind} · ${i.verified ? '已核验' : '未核验（AI 生成）'}`);
      if (i.source_doc_id) {
        lines.push(`- 来源：《${docTitles.get(i.source_doc_id) || i.source_doc_id}》`);
      }
      lines.push('');
      if (i.body) lines.push(i.body, '');
    }
    if (edges.length > 0) {
      lines.push('## 关系', '');
      for (const e of edges) {
        lines.push(
          `- ${titleById.get(e.from_id) || e.from_id} —[${e.rel}]→ ${titleById.get(e.to_id) || e.to_id}`,
        );
      }
      lines.push('');
    }
    return {
      contentType: 'text/markdown; charset=utf-8',
      filename: 'one-library-knowledge.md',
      content: lines.join('\n'),
    };
  }

  return {
    listKnowledge,
    getKnowledge,
    createKnowledgeItem,
    updateKnowledgeItem,
    deleteKnowledgeItem,
    listEdges,
    createEdge,
    updateEdge,
    deleteEdge,
    extractFromBook,
    exportKnowledge,
  };
}

export type Knowledge = ReturnType<typeof createKnowledge>;
