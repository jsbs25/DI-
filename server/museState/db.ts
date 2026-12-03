/**
 * ONE AI CENTER · Muse Spaces & Multi-Thread 服务端持久化层 (muse_state.db)
 *
 * 解决原本 Muse Spaces（生成式微应用）与 Muse 多线程对话仅存前端 localStorage、
 * 换设备/清缓存即丢失的问题：
 * 1. muse_spaces  — 服务端持久化每个用户的专属微应用 HTML、源码修改、置顶状态与快捷工作流
 * 2. muse_threads — 服务端持久化每个用户的多线程对话列表、标题、置顶与消息记录
 *
 * 所有 SQL 查询均严格使用参数化查询并按 user_id 隔离。
 */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
export const MUSE_STATE_DB_PATH =
  process.env.EARTH_ONE_MUSE_STATE_DB_FILE || path.join(DATA_DIR, 'muse_state.db');

export type MuseMode = 'general' | 'deep' | 'research' | 'code' | 'translate';

export interface StoredMuseSpace {
  id: string;
  userId: string;
  title: string;
  subtitle: string;
  prompt: string;
  mode: MuseMode;
  kind: 'app' | 'routine';
  html?: string;
  pinned: boolean;
  builtIn: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface StoredMuseThread {
  id: string;
  userId: string;
  title: string;
  preview: string;
  mode: MuseMode;
  pinned: boolean;
  messageCount: number;
  messages: unknown[];
  createdAt: number;
  updatedAt: number;
}

const VALID_MODES = new Set<MuseMode>(['general', 'deep', 'research', 'code', 'translate']);
const MAX_HTML_BYTES = 260_000;
const MAX_MESSAGES_JSON_BYTES = 450_000;
const MAX_THREADS_PER_USER = 50;
const MAX_SPACES_PER_USER = 40;

let dbSingleton: DatabaseSync | null = null;

export function newMuseId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function getMuseStateDb(): DatabaseSync {
  if (dbSingleton) return dbSingleton;
  fs.mkdirSync(path.dirname(MUSE_STATE_DB_PATH), { recursive: true });
  const db = new DatabaseSync(MUSE_STATE_DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS muse_spaces (
      id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      prompt TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'code',
      kind TEXT NOT NULL DEFAULT 'app',
      html TEXT NOT NULL DEFAULT '',
      pinned INTEGER NOT NULL DEFAULT 0,
      built_in INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, id)
    );
    CREATE INDEX IF NOT EXISTS idx_muse_spaces_user_sort
      ON muse_spaces(user_id, pinned DESC, updated_at DESC);

    CREATE TABLE IF NOT EXISTS muse_threads (
      id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      preview TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'general',
      pinned INTEGER NOT NULL DEFAULT 0,
      message_count INTEGER NOT NULL DEFAULT 0,
      messages_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, id)
    );
    CREATE INDEX IF NOT EXISTS idx_muse_threads_user_sort
      ON muse_threads(user_id, pinned DESC, updated_at DESC);
  `);
  dbSingleton = db;
  return db;
}

function normalizeMode(raw: unknown, fallback: MuseMode): MuseMode {
  const s = String(raw || '').trim() as MuseMode;
  return VALID_MODES.has(s) ? s : fallback;
}

function rowToSpace(r: any): StoredMuseSpace {
  const htmlStr = String(r.html || '');
  return {
    id: String(r.id),
    userId: String(r.user_id),
    title: String(r.title || ''),
    subtitle: String(r.subtitle || ''),
    prompt: String(r.prompt || ''),
    mode: normalizeMode(r.mode, 'code'),
    kind: r.kind === 'routine' ? 'routine' : 'app',
    html: htmlStr ? htmlStr : undefined,
    pinned: Number(r.pinned) === 1,
    builtIn: Number(r.built_in) === 1,
    createdAt: Number(r.created_at) || 0,
    updatedAt: Number(r.updated_at) || 0,
  };
}

function rowToThread(r: any): StoredMuseThread {
  let messages: unknown[] = [];
  try {
    const parsed = JSON.parse(String(r.messages_json || '[]'));
    if (Array.isArray(parsed)) messages = parsed;
  } catch {
    messages = [];
  }
  return {
    id: String(r.id),
    userId: String(r.user_id),
    title: String(r.title || '新对话'),
    preview: String(r.preview || ''),
    mode: normalizeMode(r.mode, 'general'),
    pinned: Number(r.pinned) === 1,
    messageCount: Number(r.message_count) || messages.length,
    messages,
    createdAt: Number(r.created_at) || 0,
    updatedAt: Number(r.updated_at) || 0,
  };
}

export function listUserMuseSpaces(userId: string): StoredMuseSpace[] {
  const db = getMuseStateDb();
  const rows = db
    .prepare(
      `SELECT * FROM muse_spaces
       WHERE user_id = ?
       ORDER BY pinned DESC, updated_at DESC
       LIMIT ?`,
    )
    .all(userId, MAX_SPACES_PER_USER) as any[];
  return rows.map(rowToSpace);
}

export function getUserMuseSpace(userId: string, spaceId: string): StoredMuseSpace | null {
  const db = getMuseStateDb();
  const row = db
    .prepare('SELECT * FROM muse_spaces WHERE user_id = ? AND id = ?')
    .get(userId, spaceId) as any;
  return row ? rowToSpace(row) : null;
}

export function upsertUserMuseSpace(input: {
  userId: string;
  id?: string;
  title: string;
  subtitle?: string;
  prompt?: string;
  mode?: MuseMode;
  kind?: 'app' | 'routine';
  html?: string;
  pinned?: boolean;
  builtIn?: boolean;
}): StoredMuseSpace {
  const db = getMuseStateDb();
  const now = Date.now();
  const id = String(input.id || '').trim().slice(0, 80) || newMuseId('space');
  const existing = getUserMuseSpace(input.userId, id);
  const title = String(input.title || existing?.title || '我的专属空间').trim().slice(0, 120);
  const subtitle = String(input.subtitle ?? existing?.subtitle ?? '').trim().slice(0, 240);
  const prompt = String(input.prompt ?? existing?.prompt ?? '').trim().slice(0, 4000);
  const mode = normalizeMode(input.mode ?? existing?.mode, 'code');
  const htmlRaw = input.html !== undefined ? String(input.html || '') : existing?.html || '';
  const html = htmlRaw.slice(0, MAX_HTML_BYTES);
  const kind: 'app' | 'routine' =
    input.kind === 'routine' ? 'routine' : html ? 'app' : existing?.kind || 'routine';
  const pinned = typeof input.pinned === 'boolean' ? input.pinned : existing?.pinned ?? true;
  const builtIn = typeof input.builtIn === 'boolean' ? input.builtIn : existing?.builtIn ?? false;
  const createdAt = existing?.createdAt || now;

  db.prepare(
    `INSERT INTO muse_spaces
     (id, user_id, title, subtitle, prompt, mode, kind, html, pinned, built_in, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, id) DO UPDATE SET
       title = excluded.title,
       subtitle = excluded.subtitle,
       prompt = excluded.prompt,
       mode = excluded.mode,
       kind = excluded.kind,
       html = excluded.html,
       pinned = excluded.pinned,
       built_in = excluded.built_in,
       updated_at = excluded.updated_at`,
  ).run(
    id,
    input.userId,
    title,
    subtitle,
    prompt,
    mode,
    kind,
    html,
    pinned ? 1 : 0,
    builtIn ? 1 : 0,
    createdAt,
    now,
  );

  // Enforce per-user cap (preserve pinned & newest)
  db.prepare(
    `DELETE FROM muse_spaces
     WHERE user_id = ? AND id NOT IN (
       SELECT id FROM muse_spaces
       WHERE user_id = ?
       ORDER BY pinned DESC, updated_at DESC
       LIMIT ?
     )`,
  ).run(input.userId, input.userId, MAX_SPACES_PER_USER);

  return {
    id,
    userId: input.userId,
    title,
    subtitle,
    prompt,
    mode,
    kind,
    html: html || undefined,
    pinned,
    builtIn,
    createdAt,
    updatedAt: now,
  };
}

export function deleteUserMuseSpace(userId: string, spaceId: string): boolean {
  const db = getMuseStateDb();
  const res = db
    .prepare('DELETE FROM muse_spaces WHERE user_id = ? AND id = ?')
    .run(userId, spaceId);
  return Number(res.changes) > 0;
}

function sanitizeMessagesForDb(rawMessages: unknown[]): { messages: unknown[]; json: string } {
  const capped = rawMessages.slice(-50).map((m: any) => {
    if (!m || typeof m !== 'object') return null;
    const role = m.role === 'user' || m.role === 'assistant' ? m.role : 'assistant';
    const content = typeof m.content === 'string' ? m.content.slice(0, 32_000) : '';
    const safeImages = Array.isArray(m.images)
      ? m.images
          .filter((src: unknown) => typeof src === 'string' && !src.startsWith('data:image/') && src.length < 2048)
          .slice(0, 6)
      : undefined;
    const safeFiles = Array.isArray(m.files)
      ? m.files
          .filter((f: any) => f && typeof f.name === 'string')
          .slice(0, 8)
          .map((f: any) => ({ name: String(f.name).slice(0, 160), size: Number(f.size) || 0 }))
      : undefined;
    return {
      id: typeof m.id === 'string' ? m.id.slice(0, 80) : newMuseId('msg'),
      role,
      content,
      images: safeImages && safeImages.length > 0 ? safeImages : undefined,
      files: safeFiles && safeFiles.length > 0 ? safeFiles : undefined,
      model: typeof m.model === 'string' ? m.model.slice(0, 80) : undefined,
      mode: m.mode ? normalizeMode(m.mode, 'general') : undefined,
      timestamp: typeof m.timestamp === 'string' ? m.timestamp.slice(0, 60) : new Date().toISOString(),
      tokens: typeof m.tokens === 'number' && Number.isFinite(m.tokens) ? Math.trunc(m.tokens) : undefined,
      sources: Array.isArray(m.sources) ? m.sources.slice(0, 12) : undefined,
      createdFile: m.createdFile && typeof m.createdFile === 'object' ? m.createdFile : undefined,
      savedCount: typeof m.savedCount === 'number' ? m.savedCount : undefined,
      orchestratorSubtasks: Array.isArray(m.orchestratorSubtasks) ? m.orchestratorSubtasks.slice(0, 12) : undefined,
    };
  }).filter(Boolean);

  let json = JSON.stringify(capped);
  let slice = capped;
  while (json.length > MAX_MESSAGES_JSON_BYTES && slice.length > 2) {
    slice = slice.slice(Math.ceil(slice.length / 4));
    json = JSON.stringify(slice);
  }
  return { messages: slice, json };
}

export function listUserMuseThreads(userId: string): StoredMuseThread[] {
  const db = getMuseStateDb();
  const rows = db
    .prepare(
      `SELECT * FROM muse_threads
       WHERE user_id = ?
       ORDER BY pinned DESC, updated_at DESC
       LIMIT ?`,
    )
    .all(userId, MAX_THREADS_PER_USER) as any[];
  return rows.map(rowToThread);
}

export function getUserMuseThread(userId: string, threadId: string): StoredMuseThread | null {
  const db = getMuseStateDb();
  const row = db
    .prepare('SELECT * FROM muse_threads WHERE user_id = ? AND id = ?')
    .get(userId, threadId) as any;
  return row ? rowToThread(row) : null;
}

export function upsertUserMuseThread(input: {
  userId: string;
  id: string;
  title?: string;
  preview?: string;
  mode?: MuseMode;
  pinned?: boolean;
  messages?: unknown[];
  createdAt?: number;
  updatedAt?: number;
}): StoredMuseThread {
  const db = getMuseStateDb();
  const now = Date.now();
  const id = String(input.id || '').trim().slice(0, 100) || newMuseId('muse');
  const existing = getUserMuseThread(input.userId, id);

  const sanitized =
    Array.isArray(input.messages)
      ? sanitizeMessagesForDb(input.messages)
      : { messages: existing?.messages ?? [], json: JSON.stringify(existing?.messages ?? []) };

  const title = String(input.title ?? existing?.title ?? '新对话').trim().slice(0, 120) || '新对话';
  const preview = String(input.preview ?? existing?.preview ?? '').trim().slice(0, 240);
  const mode = normalizeMode(input.mode ?? existing?.mode, 'general');
  const pinned = typeof input.pinned === 'boolean' ? input.pinned : existing?.pinned ?? false;
  const createdAt =
    existing?.createdAt ||
    (typeof input.createdAt === 'number' && Number.isFinite(input.createdAt) ? input.createdAt : now);
  const updatedAt =
    typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt) ? input.updatedAt : now;

  db.prepare(
    `INSERT INTO muse_threads
     (id, user_id, title, preview, mode, pinned, message_count, messages_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, id) DO UPDATE SET
       title = excluded.title,
       preview = excluded.preview,
       mode = excluded.mode,
       pinned = excluded.pinned,
       message_count = excluded.message_count,
       messages_json = excluded.messages_json,
       updated_at = excluded.updated_at`,
  ).run(
    id,
    input.userId,
    title,
    preview,
    mode,
    pinned ? 1 : 0,
    sanitized.messages.length,
    sanitized.json,
    createdAt,
    updatedAt,
  );

  // Enforce per-user thread cap (preserve pinned & newest)
  db.prepare(
    `DELETE FROM muse_threads
     WHERE user_id = ? AND id NOT IN (
       SELECT id FROM muse_threads
       WHERE user_id = ?
       ORDER BY pinned DESC, updated_at DESC
       LIMIT ?
     )`,
  ).run(input.userId, input.userId, MAX_THREADS_PER_USER);

  return {
    id,
    userId: input.userId,
    title,
    preview,
    mode,
    pinned,
    messageCount: sanitized.messages.length,
    messages: sanitized.messages,
    createdAt,
    updatedAt,
  };
}

export function deleteUserMuseThread(userId: string, threadId: string): boolean {
  const db = getMuseStateDb();
  const res = db
    .prepare('DELETE FROM muse_threads WHERE user_id = ? AND id = ?')
    .run(userId, threadId);
  return Number(res.changes) > 0;
}
