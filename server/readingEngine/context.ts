/**
 * ONE READING ENGINE · AI Reading Core 上下文组装（§2）
 *
 * 统一把「书 / 章 / 阅读位置 / 选中文字 / 周边段落 / 语言 / 旧笔记 / 已存知识 /
 * 对话历史」组装成限长上下文，供 core.ts 各操作共用。
 *
 * 纪律：
 * - 只送必要上下文：选中文字 ≤4000 字、周边段落各 ≤1200 字、笔记 ≤5 条、
 *   知识 ≤5 条、对话 ≤6 轮，绝不整本送模型；
 * - 选中文字先在服务端 chunks 里核验：找到 → verified=true，可带真实页码/章节引用；
 *   找不到 → verified=false，只能当「用户选中的原文摘录」引用，禁止编造页码；
 * - 文档可读性走 libraryIntel 的 canReadDocument，越权 404 语义。
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  canReadDocument,
  getDocument,
  type LibChunk,
  type LibDocument,
} from '../libraryIntel/db.ts';
import { libFail, type LibResult } from '../libraryIntel/readingAi.ts';

export const MAX_SELECTION_CHARS = 4000;
export const MAX_SURROUNDING_CHARS = 1200;
export const MAX_NOTES = 5;
export const MAX_KNOWLEDGE = 5;
export const MAX_HISTORY_TURNS = 6;

export type BookLanguage = 'ar' | 'en' | 'zh' | 'other';

export interface ReadingPositionInput {
  chapterId?: string;
  chapterIndex?: number;
  page?: number;
  percent?: number;
  locator?: Record<string, unknown>;
}

export interface ReadingContextInput {
  selection?: string;
  position?: ReadingPositionInput;
  userLanguage?: string;
  /** 客户端带来的对话历史（服务端落库历史由 memory.ts 另行合并，见 core.ask） */
  history?: Array<{ role: string; content: string }>;
}

export interface ReadingContext {
  doc: LibDocument;
  chapter: { id: string; title: string; idx: number } | null;
  position: {
    percent: number | null;
    page: number | null;
    locator: Record<string, unknown> | null;
  };
  selection: string;
  selectionVerified: boolean;
  selectionChunk: LibChunk | null;
  /** 选中段落前后相邻 chunk 文本（已核验时才有；每段 ≤1200 字） */
  surrounding: string[];
  bookLanguage: BookLanguage;
  userLanguage: string;
  recentNotes: Array<{ quote: string; note: string; created_at: string }>;
  priorKnowledge: Array<{ title: string; body: string; kind: string }>;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}

/** 粗粒度语言判定：按字符块占比（阿拉伯字母 / 汉字 / 拉丁字母）。 */
export function detectBookLanguage(text: string): BookLanguage {
  const sample = String(text || '').slice(0, 4000);
  if (!sample) return 'other';
  let ar = 0;
  let zh = 0;
  let en = 0;
  for (const ch of sample) {
    const code = ch.codePointAt(0) || 0;
    if (code >= 0x0600 && code <= 0x06ff) ar += 1;
    else if (code >= 0x4e00 && code <= 0x9fff) zh += 1;
    else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) en += 1;
  }
  const total = ar + zh + en;
  if (total === 0) return 'other';
  if (ar / total > 0.3) return 'ar';
  if (zh / total > 0.3) return 'zh';
  if (en / total > 0.5) return 'en';
  return 'other';
}

function normalizeWs(s: string): string {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

/**
 * 在文档 chunks 中核验选中文字：归一化空白后做子串匹配。
 * 先查指定章节，再查全书（上限 400 个 chunk 防扫全表太久）。
 */
export function verifySelection(
  db: DatabaseSync,
  docId: string,
  selection: string,
  chapterId?: string,
): { chunk: LibChunk; surrounding: string[] } | null {
  const needle = normalizeWs(selection).slice(0, 600);
  if (needle.length < 4) return null;
  const probe = needle.slice(0, 120);
  const rows = chapterId
    ? (db
        .prepare('SELECT * FROM lib_chunks WHERE doc_id = ? AND chapter_id = ? ORDER BY idx ASC LIMIT 400')
        .all(docId, chapterId) as unknown as LibChunk[])
    : (db
        .prepare('SELECT * FROM lib_chunks WHERE doc_id = ? ORDER BY idx ASC LIMIT 400')
        .all(docId) as unknown as LibChunk[]);
  const hitIdx = rows.findIndex((r) => normalizeWs(r.text).includes(probe));
  if (hitIdx < 0) return null;
  const chunk = rows[hitIdx];
  const surrounding: string[] = [];
  if (hitIdx > 0) surrounding.push(rows[hitIdx - 1].text.slice(0, MAX_SURROUNDING_CHARS));
  if (hitIdx + 1 < rows.length) surrounding.push(rows[hitIdx + 1].text.slice(0, MAX_SURROUNDING_CHARS));
  return { chunk, surrounding };
}

export function buildReadingContext(
  db: DatabaseSync,
  userId: string,
  docId: string,
  input: ReadingContextInput,
): LibResult<ReadingContext> {
  const doc = getDocument(db, String(docId || ''));
  if (!doc || !canReadDocument(doc, userId)) {
    return libFail(404, 'DOCUMENT_NOT_FOUND', '文档不存在。');
  }
  const pos = input.position || {};

  // 章节：优先 chapterId，其次 chapterIndex，再次由选中文字命中的 chunk 反推
  let chapter: { id: string; title: string; idx: number } | null = null;
  if (pos.chapterId) {
    const row = db
      .prepare('SELECT id, title, idx FROM lib_chapters WHERE id = ? AND doc_id = ?')
      .get(String(pos.chapterId), doc.id) as { id: string; title: string; idx: number } | undefined;
    if (row) chapter = row;
  }
  if (!chapter && typeof pos.chapterIndex === 'number') {
    const row = db
      .prepare('SELECT id, title, idx FROM lib_chapters WHERE doc_id = ? AND idx = ?')
      .get(doc.id, pos.chapterIndex) as { id: string; title: string; idx: number } | undefined;
    if (row) chapter = row;
  }

  // 阅读位置：客户端传入优先，缺省读 lib_progress 本人行
  let percent: number | null = typeof pos.percent === 'number' ? pos.percent : null;
  let locator: Record<string, unknown> | null =
    pos.locator && typeof pos.locator === 'object' ? pos.locator : null;
  if (percent === null && !locator) {
    const prog = db
      .prepare('SELECT locator_json, percent FROM lib_progress WHERE user_id = ? AND doc_id = ?')
      .get(userId, doc.id) as { locator_json: string; percent: number } | undefined;
    if (prog) {
      percent = prog.percent;
      try {
        locator = JSON.parse(prog.locator_json || '{}') as Record<string, unknown>;
      } catch {
        locator = null;
      }
    }
  }

  // 选中文字核验
  const selection = String(input.selection || '').slice(0, MAX_SELECTION_CHARS);
  let selectionVerified = false;
  let selectionChunk: LibChunk | null = null;
  let surrounding: string[] = [];
  if (selection.trim()) {
    const verified = verifySelection(db, doc.id, selection, chapter?.id);
    if (verified) {
      selectionVerified = true;
      selectionChunk = verified.chunk;
      surrounding = verified.surrounding;
      if (!chapter && verified.chunk.chapter_id) {
        const row = db
          .prepare('SELECT id, title, idx FROM lib_chapters WHERE id = ? AND doc_id = ?')
          .get(verified.chunk.chapter_id, doc.id) as { id: string; title: string; idx: number } | undefined;
        if (row) chapter = row;
      }
    }
  }

  // 书的语言：取首个 chunk 采样
  const firstChunk = db
    .prepare('SELECT text FROM lib_chunks WHERE doc_id = ? ORDER BY idx ASC LIMIT 1')
    .get(doc.id) as { text: string } | undefined;
  const bookLanguage = detectBookLanguage(firstChunk?.text || selection);

  // 旧笔记（本人批注，最近 5 条）
  const recentNotes = db
    .prepare(
      'SELECT quote, note, created_at FROM lib_annotations WHERE user_id = ? AND doc_id = ? ORDER BY created_at DESC LIMIT ?',
    )
    .all(userId, doc.id, MAX_NOTES) as unknown as Array<{ quote: string; note: string; created_at: string }>;

  // 已存知识（本人、来源为本书，最近 5 条）
  const priorKnowledge = db
    .prepare(
      'SELECT title, body, kind FROM lib_knowledge WHERE user_id = ? AND source_doc_id = ? ORDER BY created_at DESC LIMIT ?',
    )
    .all(userId, doc.id, MAX_KNOWLEDGE) as unknown as Array<{ title: string; body: string; kind: string }>;

  const history = (Array.isArray(input.history) ? input.history : [])
    .filter((h) => h && typeof h.content === 'string' && h.content.trim())
    .slice(-MAX_HISTORY_TURNS)
    .map((h) => ({
      role: h.role === 'assistant' ? ('assistant' as const) : ('user' as const),
      content: String(h.content).slice(0, 600),
    }));

  return {
    ok: true,
    value: {
      doc,
      chapter,
      position: {
        percent,
        page: typeof pos.page === 'number' ? pos.page : selectionChunk?.page ?? null,
        locator,
      },
      selection,
      selectionVerified,
      selectionChunk,
      surrounding,
      bookLanguage,
      userLanguage: String(input.userLanguage || 'zh').slice(0, 10),
      recentNotes: recentNotes.map((n) => ({
        quote: String(n.quote || '').slice(0, 300),
        note: String(n.note || '').slice(0, 300),
        created_at: n.created_at,
      })),
      priorKnowledge: priorKnowledge.map((k) => ({
        title: String(k.title || '').slice(0, 200),
        body: String(k.body || '').slice(0, 400),
        kind: String(k.kind || ''),
      })),
      history,
    },
  };
}

/** 把上下文渲染成提示词片段（原文与解释分开标注，防编造）。 */
export function renderContextBlock(ctx: ReadingContext): string {
  const lines: string[] = [];
  lines.push(`书名：《${ctx.doc.title}》${ctx.doc.author ? ` · 作者：${ctx.doc.author}` : ''}`);
  if (ctx.chapter) lines.push(`章节：「${ctx.chapter.title}」`);
  if (ctx.position.page != null) lines.push(`页码：第 ${ctx.position.page} 页（服务端原文标注）`);
  if (ctx.position.percent != null) lines.push(`阅读进度：约 ${Math.round(ctx.position.percent)}%`);
  if (ctx.selection) {
    lines.push(
      ctx.selectionVerified
        ? '读者选中的原文（已在服务端正文中核验）：'
        : '读者选中的文字（未能在服务端正文中核验，只能当作读者提供的摘录，不得声称其页码/出处）：',
    );
    lines.push(`"""${ctx.selection}"""`);
  }
  if (ctx.surrounding.length > 0) {
    lines.push('选中段落的上下文（服务端原文）：');
    ctx.surrounding.forEach((s, i) => lines.push(`[上下文${i + 1}] ${s}`));
  }
  if (ctx.recentNotes.length > 0) {
    lines.push('读者在此书的旧笔记（供参考，不是原文）：');
    ctx.recentNotes.forEach((n) => lines.push(`· 「${n.quote}」→ ${n.note}`));
  }
  if (ctx.priorKnowledge.length > 0) {
    lines.push('读者已存的相关知识（AI 旧讲解/笔记，未必核验）：');
    ctx.priorKnowledge.forEach((k) => lines.push(`· ${k.title}：${k.body}`));
  }
  if (ctx.history.length > 0) {
    lines.push('此前对话（节选）：');
    ctx.history.forEach((h) => lines.push(`${h.role === 'user' ? '读者' : 'ONE AI'}：${h.content}`));
  }
  return lines.join('\n');
}
