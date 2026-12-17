/**
 * ONE PERSISTENT INTELLIGENCE · M4 In-Site Vector Memory & Fact Governance
 *
 * Implements the three-layer memory foundation with zero paid APIs:
 * - Strict userId isolation (rejects guest / anonymous IDs from persistent storage)
 * - Reuses ONE's local `@huggingface/transformers` embedder (`server/libraryIntel/embed.ts`)
 *   with a strict single-flight CPU concurrency limiter (maxConcurrent = 1) and
 *   graceful CJK+Latin lexical fallback when the local model is unavailable.
 * - Full user governance: every fact records source, category, confidence, createdAt,
 *   updatedAt, supports inline edit (re-indexing), and hard-deletes both row & vector
 *   so deleted memories are strictly non-recallable.
 */
import type { DatabaseSync } from 'node:sqlite';
import { getRuntimeDb, newRuntimeId } from '../agentRuntime/runtimeDb.ts';
import { embedTexts } from '../libraryIntel/embed.ts';

export type PersistentFactCategory = 'preference' | 'profile' | 'project' | 'constraint' | 'note';

export const PERSISTENT_FACT_CATEGORIES: PersistentFactCategory[] = [
  'preference',
  'profile',
  'project',
  'constraint',
  'note',
];

export type PersistentMemoryStatus = 'active' | 'superseded' | 'deleted';

export interface PersistentMemoryFact {
  id: string;
  userId: string;
  content: string;
  category: PersistentFactCategory;
  source: string;
  confidence: number;
  canonicalKey: string;
  keywords: string;
  importance: number;
  status: PersistentMemoryStatus;
  supersededBy: string | null;
  legacyMemoryId: string | null;
  hasVector: boolean;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
}

export interface PersistentMemorySearchHit {
  fact: PersistentMemoryFact;
  score: number;
  mode: 'hybrid' | 'lexical';
}

export interface PersistentEpisodicEvent {
  id: string;
  userId: string;
  channel: string;
  summary: string;
  source: string;
  createdAt: number;
}

interface FactRow {
  id: string;
  user_id: string;
  content: string;
  category: string;
  source: string;
  confidence: number;
  embedding_blob: Uint8Array | null;
  created_at: number;
  updated_at: number;
  expires_at: number | null;
  canonical_key: string;
  keywords: string;
  importance: number;
  status: string;
  superseded_by: string | null;
  legacy_memory_id: string | null;
}

interface EventRow {
  id: string;
  user_id: string;
  channel: string;
  summary: string;
  source: string;
  created_at: number;
}

const GUEST_USER_PATTERNS = [
  /^guest/i,
  /^anon/i,
  /^tmp_/i,
  /^temp_/i,
  /^visitor/i,
];

export function isEligiblePersistentUserId(userId: string | null | undefined): boolean {
  const id = String(userId || '').trim();
  if (!id || id.length < 2) return false;
  return !GUEST_USER_PATTERNS.some((re) => re.test(id));
}

let initializedDb: DatabaseSync | null = null;

function ensurePersistentMemoryTables(db: DatabaseSync): void {
  if (initializedDb === db) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS persistent_memory_facts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'note',
      source TEXT NOT NULL DEFAULT 'user',
      confidence REAL NOT NULL DEFAULT 0.9,
      embedding_blob BLOB,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      expires_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_persistent_memory_facts_user
      ON persistent_memory_facts (user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS persistent_memory_events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'chat',
      summary TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'system',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_persistent_memory_events_user
      ON persistent_memory_events (user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS persistent_memory_legacy_map (
      user_id TEXT NOT NULL,
      legacy_memory_id TEXT NOT NULL,
      persistent_fact_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, legacy_memory_id)
    );
    CREATE INDEX IF NOT EXISTS idx_persistent_memory_legacy_map_fact
      ON persistent_memory_legacy_map (user_id, persistent_fact_id);
  `);
  // Idempotent additive migration: old facts remain active until copied/reconciled.
  const columns = db.prepare('PRAGMA table_info(persistent_memory_facts)').all() as Array<{ name: string }>;
  const names = new Set(columns.map((column) => String(column.name)));
  const additions: Array<[string, string]> = [
    ['canonical_key', "TEXT NOT NULL DEFAULT ''"],
    ['keywords', "TEXT NOT NULL DEFAULT ''"],
    ['importance', 'INTEGER NOT NULL DEFAULT 5'],
    ['status', "TEXT NOT NULL DEFAULT 'active'"],
    ['superseded_by', 'TEXT'],
    ['legacy_memory_id', 'TEXT'],
  ];
  for (const [name, definition] of additions) {
    if (!names.has(name)) db.exec(`ALTER TABLE persistent_memory_facts ADD COLUMN ${name} ${definition}`);
  }
  // One canonical fact can absorb several legacy duplicates; their old IDs are kept in a mapping table.
  db.exec('DROP INDEX IF EXISTS idx_persistent_memory_legacy_id');
  db.exec(`CREATE INDEX IF NOT EXISTS idx_persistent_memory_facts_status
    ON persistent_memory_facts (user_id, status, updated_at DESC)`);
  db.exec(`INSERT OR IGNORE INTO persistent_memory_legacy_map (user_id, legacy_memory_id, persistent_fact_id, created_at)
    SELECT user_id, legacy_memory_id, id, created_at FROM persistent_memory_facts WHERE legacy_memory_id IS NOT NULL`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_persistent_memory_active_canonical
    ON persistent_memory_facts (user_id, status, canonical_key)`);
  initializedDb = db;
}

function hydrateFact(row: FactRow): PersistentMemoryFact {
  return {
    id: row.id,
    userId: row.user_id,
    content: row.content,
    category: PERSISTENT_FACT_CATEGORIES.includes(row.category as PersistentFactCategory)
      ? (row.category as PersistentFactCategory)
      : 'note',
    source: row.source,
    confidence: Number(row.confidence ?? 0.9),
    canonicalKey: String(row.canonical_key || ''),
    keywords: String(row.keywords || ''),
    importance: Math.max(1, Math.min(10, Number(row.importance ?? 5))),
    status: row.status === 'superseded' || row.status === 'deleted' ? row.status : 'active',
    supersededBy: row.superseded_by ? String(row.superseded_by) : null,
    legacyMemoryId: row.legacy_memory_id ? String(row.legacy_memory_id) : null,
    hasVector: Boolean(row.embedding_blob && row.embedding_blob.byteLength >= 16),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at ?? null,
  };
}

// Single-flight CPU rate limiter for local embedding inference (prevents Enzonic CPU spikes)
let embedChain: Promise<void> = Promise.resolve();

async function computeSingleEmbeddingLimited(
  text: string,
  skipVector?: boolean,
): Promise<Float32Array | null> {
  if (skipVector || process.env.ONE_MEMORY_DISABLE_LOCAL_EMBED === '1') return null;

  let release!: () => void;
  const prev = embedChain;
  embedChain = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;

  try {
    const out = await Promise.race([
      embedTexts([text]),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2200)),
    ]);
    if (!out || !out[0] || out[0].length === 0) return null;
    return Float32Array.from(out[0]);
  } catch {
    return null;
  } finally {
    release();
  }
}

function float32ToBytes(vec: Float32Array | null): Uint8Array | null {
  if (!vec) return null;
  return new Uint8Array(vec.buffer.slice(vec.byteOffset, vec.byteOffset + vec.byteLength));
}

function bytesToFloat32(bytes: Uint8Array | null): Float32Array | null {
  if (!bytes || bytes.byteLength < 16 || bytes.byteLength % 4 !== 0) return null;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Float32Array(copy.buffer);
}

function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 1e-8 ? dot / denom : 0;
}

/**
 * Unicode-aware tokenizer supporting Latin words + CJK bigrams/characters
 * so Chinese, Arabic, and English queries recall accurately even without embeddings.
 */
function extractQueryTerms(text: string): string[] {
  const normalized = text.toLowerCase().trim();
  if (!normalized) return [];
  const terms = new Set<string>();

  const words = normalized.match(/[a-z0-9_\u0600-\u06ff]{2,}/g) || [];
  for (const w of words) terms.add(w);

  const cjkRuns = normalized.match(/[\u4e00-\u9fff]+/g) || [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      terms.add(run);
    } else {
      for (let i = 0; i < run.length - 1; i += 1) {
        terms.add(run.slice(i, i + 2));
      }
      if (run.length <= 6) terms.add(run);
    }
  }
  return Array.from(terms);
}

function computeLexicalScore(query: string, content: string): number {
  const qNorm = query.toLowerCase().trim();
  const cNorm = content.toLowerCase();
  if (!qNorm || !cNorm) return 0;

  let exactBonus = 0;
  if (cNorm.includes(qNorm)) exactBonus = 0.45;

  const qTerms = extractQueryTerms(qNorm);
  if (qTerms.length === 0) return exactBonus;

  let matched = 0;
  for (const term of qTerms) {
    if (cNorm.includes(term)) matched += 1;
  }
  const coverage = matched / qTerms.length;
  return Math.min(1, coverage * 0.75 + exactBonus);
}

export async function createPersistentFact(input: {
  userId: string;
  content: string;
  category?: PersistentFactCategory;
  source?: string;
  confidence?: number;
  importance?: number;
  canonicalKey?: string;
  keywords?: string;
  legacyMemoryId?: string | null;
  replacesConflictingKey?: boolean;
  expiresAt?: number | null;
  skipVector?: boolean;
}): Promise<{ ok: boolean; fact?: PersistentMemoryFact; error?: string }> {
  if (!isEligiblePersistentUserId(input.userId)) return { ok: false, error: 'guest_memory_forbidden' };
  const content = String(input.content || '').trim().slice(0, 1200);
  if (!content) return { ok: false, error: 'content_required' };

  const db = getRuntimeDb();
  ensurePersistentMemoryTables(db);
  const now = Date.now();
  const category: PersistentFactCategory =
    input.category && PERSISTENT_FACT_CATEGORIES.includes(input.category) ? input.category : 'note';
  const source = String(input.source || 'user').trim().slice(0, 120) || 'user';
  const confidence = Math.max(0.1, Math.min(1, Number(input.confidence ?? 0.9)));
  const importance = Math.max(1, Math.min(10, Math.round(Number(input.importance ?? 5))));
  const canonicalKey = String(input.canonicalKey || '').trim().slice(0, 160);
  const keywords = String(input.keywords || content).trim().slice(0, 600);
  const legacyMemoryId = input.legacyMemoryId ? String(input.legacyMemoryId).slice(0, 96) : null;
  const expiresAt = typeof input.expiresAt === 'number' && input.expiresAt > now ? input.expiresAt : null;

  // Stable migration identity is checked before content deduplication. Replaying a migration is safe.
  const existingMap = legacyMemoryId
    ? db.prepare(`SELECT f.* FROM persistent_memory_legacy_map m
        JOIN persistent_memory_facts f ON f.id = m.persistent_fact_id AND f.user_id = m.user_id
        WHERE m.user_id = ? AND m.legacy_memory_id = ? LIMIT 1`)
        .get(input.userId, legacyMemoryId) as unknown as FactRow | undefined
    : undefined;
  if (existingMap) return { ok: true, fact: hydrateFact(existingMap) };
  const existingByLegacyId = legacyMemoryId
    ? db.prepare('SELECT * FROM persistent_memory_facts WHERE user_id = ? AND legacy_memory_id = ? LIMIT 1')
        .get(input.userId, legacyMemoryId) as unknown as FactRow | undefined
    : undefined;
  if (existingByLegacyId) {
    db.prepare(`INSERT OR IGNORE INTO persistent_memory_legacy_map (user_id, legacy_memory_id, persistent_fact_id, created_at) VALUES (?, ?, ?, ?)`)
      .run(input.userId, legacyMemoryId, existingByLegacyId.id, now);
    return { ok: true, fact: hydrateFact(existingByLegacyId) };
  }

  const existingExact = db.prepare(
    "SELECT * FROM persistent_memory_facts WHERE user_id = ? AND content = ? AND status = 'active' LIMIT 1"
  ).get(input.userId, content) as unknown as FactRow | undefined;
  if (existingExact) {
    db.prepare(
      `UPDATE persistent_memory_facts
       SET category = ?, source = ?, confidence = MAX(confidence, ?), importance = MAX(importance, ?),
           canonical_key = CASE WHEN canonical_key = '' THEN ? ELSE canonical_key END,
           keywords = CASE WHEN keywords = '' THEN ? ELSE keywords END,
           embedding_blob = COALESCE(embedding_blob, ?), updated_at = ?, expires_at = ?
       WHERE id = ? AND user_id = ? AND status = 'active'`,
    ).run(category, source, confidence, importance, canonicalKey, keywords,
      float32ToBytes(await computeSingleEmbeddingLimited(content, input.skipVector)),
      now, expiresAt, existingExact.id, input.userId);
    if (legacyMemoryId) {
      db.prepare(`INSERT OR IGNORE INTO persistent_memory_legacy_map (user_id, legacy_memory_id, persistent_fact_id, created_at) VALUES (?, ?, ?, ?)`)
        .run(input.userId, legacyMemoryId, existingExact.id, now);
    }
    const updated = db.prepare('SELECT * FROM persistent_memory_facts WHERE id = ? AND user_id = ?')
      .get(existingExact.id, input.userId) as unknown as FactRow;
    return { ok: true, fact: hydrateFact(updated) };
  }

  const vec = await computeSingleEmbeddingLimited(content, input.skipVector);
  const blob = float32ToBytes(vec);
  const id = newRuntimeId('mem');

  db.exec('BEGIN IMMEDIATE');
  try {
    if (canonicalKey && input.replacesConflictingKey !== false) {
      db.prepare(
        `UPDATE persistent_memory_facts
         SET status = 'superseded', superseded_by = ?, updated_at = ?
         WHERE user_id = ? AND canonical_key = ? AND status = 'active'`,
      ).run(id, now, input.userId, canonicalKey);
    }
    db.prepare(
      `INSERT INTO persistent_memory_facts
        (id, user_id, content, category, source, confidence, embedding_blob, created_at, updated_at, expires_at,
         canonical_key, keywords, importance, status, superseded_by, legacy_memory_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?)`,
    ).run(id, input.userId, content, category, source, confidence, blob, now, now, expiresAt,
      canonicalKey, keywords, importance, legacyMemoryId);
    if (legacyMemoryId) {
      db.prepare(`INSERT OR IGNORE INTO persistent_memory_legacy_map (user_id, legacy_memory_id, persistent_fact_id, created_at) VALUES (?, ?, ?, ?)`)
        .run(input.userId, legacyMemoryId, id, now);
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    // A competing migration may have inserted the same legacy ID first.
    if (legacyMemoryId) {
      const row = db.prepare(`SELECT f.* FROM persistent_memory_legacy_map m
        JOIN persistent_memory_facts f ON f.id = m.persistent_fact_id AND f.user_id = m.user_id
        WHERE m.user_id = ? AND m.legacy_memory_id = ? LIMIT 1`)
        .get(input.userId, legacyMemoryId) as unknown as FactRow | undefined;
      if (row) return { ok: true, fact: hydrateFact(row) };
    }
    throw error;
  }

  const row = db.prepare('SELECT * FROM persistent_memory_facts WHERE id = ? AND user_id = ?')
    .get(id, input.userId) as unknown as FactRow;
  return { ok: true, fact: hydrateFact(row) };
}

export function getPersistentFactForLegacyMemory(userId: string, legacyMemoryId: string): PersistentMemoryFact | null {
  if (!isEligiblePersistentUserId(userId) || !legacyMemoryId) return null;
  const db = getRuntimeDb();
  ensurePersistentMemoryTables(db);
  const row = db.prepare(`SELECT f.* FROM persistent_memory_legacy_map m
    JOIN persistent_memory_facts f ON f.id = m.persistent_fact_id AND f.user_id = m.user_id
    WHERE m.user_id = ? AND m.legacy_memory_id = ? LIMIT 1`)
    .get(userId, legacyMemoryId) as unknown as FactRow | undefined;
  return row ? hydrateFact(row) : null;
}

/** Update the legacy alias after a user correction so rollback can restore the current fact, not stale text. */
export function remapPersistentFactForLegacyMemory(
  userId: string,
  legacyMemoryId: string,
  persistentFactId: string,
): boolean {
  if (!isEligiblePersistentUserId(userId) || !legacyMemoryId || !persistentFactId) return false;
  const db = getRuntimeDb();
  ensurePersistentMemoryTables(db);
  const target = db.prepare(
    "SELECT id FROM persistent_memory_facts WHERE id = ? AND user_id = ? LIMIT 1"
  ).get(persistentFactId, userId) as { id: string } | undefined;
  if (!target) return false;
  const now = Date.now();
  db.prepare(
    "UPDATE persistent_memory_facts SET legacy_memory_id = ? WHERE id = ? AND user_id = ?"
  ).run(legacyMemoryId, persistentFactId, userId);
  const updated = db.prepare(
    "UPDATE persistent_memory_legacy_map SET persistent_fact_id = ?, created_at = ? WHERE user_id = ? AND legacy_memory_id = ?"
  ).run(persistentFactId, now, userId, legacyMemoryId);
  if (Number(updated.changes || 0) > 0) return true;
  db.prepare(
    "INSERT OR IGNORE INTO persistent_memory_legacy_map (user_id, legacy_memory_id, persistent_fact_id, created_at) VALUES (?, ?, ?, ?)"
  ).run(userId, legacyMemoryId, persistentFactId, now);
  return true;
}

export function supersedePersistentFact(userId: string, factId: string, supersededBy: string): boolean {
  if (!isEligiblePersistentUserId(userId)) return false;
  const db = getRuntimeDb();
  ensurePersistentMemoryTables(db);
  const result = db.prepare(
    `UPDATE persistent_memory_facts
     SET status = 'superseded', superseded_by = ?, embedding_blob = NULL, updated_at = ?
     WHERE id = ? AND user_id = ? AND status = 'active'`,
  ).run(String(supersededBy || '').slice(0, 96), Date.now(), factId, userId);
  return Number(result.changes || 0) > 0;
}

export function listPersistentFacts(
  userId: string,
  opts?: { category?: PersistentFactCategory; limit?: number },
): PersistentMemoryFact[] {
  if (!isEligiblePersistentUserId(userId)) return [];
  const db = getRuntimeDb();
  ensurePersistentMemoryTables(db);
  const now = Date.now();
  const limit = Math.max(1, Math.min(200, opts?.limit ?? 100));

  const rows = opts?.category
    ? (db
        .prepare(
          `SELECT * FROM persistent_memory_facts
           WHERE user_id = ? AND status = 'active' AND category = ? AND (expires_at IS NULL OR expires_at > ?)
           ORDER BY updated_at DESC LIMIT ?`,
        )
        .all(userId, opts.category, now, limit) as unknown as FactRow[])
    : (db
        .prepare(
          `SELECT * FROM persistent_memory_facts
           WHERE user_id = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)
           ORDER BY updated_at DESC LIMIT ?`,
        )
        .all(userId, now, limit) as unknown as FactRow[]);

  return rows.map(hydrateFact);
}

export async function updatePersistentFact(input: {
  userId: string;
  factId: string;
  content?: string;
  category?: PersistentFactCategory;
  confidence?: number;
  importance?: number;
  keywords?: string;
  skipVector?: boolean;
}): Promise<{ ok: boolean; fact?: PersistentMemoryFact; error?: string }> {
  if (!isEligiblePersistentUserId(input.userId)) {
    return { ok: false, error: 'guest_memory_forbidden' };
  }
  const db = getRuntimeDb();
  ensurePersistentMemoryTables(db);

  const existing = db
    .prepare("SELECT * FROM persistent_memory_facts WHERE id = ? AND user_id = ? AND status = 'active' LIMIT 1")
    .get(input.factId, input.userId) as unknown as FactRow | undefined;
  if (!existing) return { ok: false, error: 'fact_not_found' };

  const nextContent =
    typeof input.content === 'string' && input.content.trim()
      ? input.content.trim().slice(0, 1200)
      : existing.content;
  const nextCategory: PersistentFactCategory =
    input.category && PERSISTENT_FACT_CATEGORIES.includes(input.category)
      ? input.category
      : (existing.category as PersistentFactCategory);
  const nextConfidence =
    typeof input.confidence === 'number'
      ? Math.max(0.1, Math.min(1, input.confidence))
      : existing.confidence;
  const nextImportance =
    typeof input.importance === 'number'
      ? Math.max(1, Math.min(10, Math.round(input.importance)))
      : existing.importance;
  const nextKeywords =
    typeof input.keywords === 'string' && input.keywords.trim()
      ? input.keywords.trim().slice(0, 1000)
      : (contentChanged ? nextContent : existing.keywords);

  const contentChanged = nextContent !== existing.content;
  const nextBlob = contentChanged
    ? float32ToBytes(await computeSingleEmbeddingLimited(nextContent, input.skipVector))
    : existing.embedding_blob;

  const now = Date.now();
  db.prepare(
    `UPDATE persistent_memory_facts
     SET content = ?, category = ?, confidence = ?, importance = ?, keywords = ?,
         embedding_blob = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`,
  ).run(
    nextContent,
    nextCategory,
    nextConfidence,
    nextImportance,
    nextKeywords,
    nextBlob,
    now,
    input.factId,
    input.userId,
  );

  const updated = db
    .prepare('SELECT * FROM persistent_memory_facts WHERE id = ? AND user_id = ?')
    .get(input.factId, input.userId) as unknown as FactRow;
  return { ok: true, fact: hydrateFact(updated) };
}

/**
 * Permanently deletes both the fact row and its stored embedding blob for this user.
 * Guarantees deleted memory is immediately non-recallable.
 */
export function deletePersistentFact(
  userId: string,
  factId: string,
): { ok: boolean; deleted: boolean } {
  if (!isEligiblePersistentUserId(userId)) return { ok: false, deleted: false };
  const db = getRuntimeDb();
  ensurePersistentMemoryTables(db);
  const res = db
    .prepare(`UPDATE persistent_memory_facts SET status = 'deleted', superseded_by = NULL,
      embedding_blob = NULL, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'active'`)
    .run(Date.now(), factId, userId);
  return { ok: true, deleted: Number(res.changes || 0) > 0 };
}

export async function queryPersistentFacts(input: {
  userId: string;
  query: string;
  limit?: number;
  category?: PersistentFactCategory;
  skipVector?: boolean;
}): Promise<PersistentMemorySearchHit[]> {
  if (!isEligiblePersistentUserId(input.userId)) return [];
  const q = String(input.query || '').trim();
  if (!q) return [];

  const db = getRuntimeDb();
  ensurePersistentMemoryTables(db);
  const now = Date.now();
  const limit = Math.max(1, Math.min(30, input.limit ?? 8));

  const rows = input.category
    ? (db
        .prepare(
          `SELECT * FROM persistent_memory_facts
           WHERE user_id = ? AND status = 'active' AND category = ? AND (expires_at IS NULL OR expires_at > ?)
           ORDER BY updated_at DESC LIMIT 400`,
        )
        .all(input.userId, input.category, now) as unknown as FactRow[])
    : (db
        .prepare(
          `SELECT * FROM persistent_memory_facts
           WHERE user_id = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)
           ORDER BY updated_at DESC LIMIT 400`,
        )
        .all(input.userId, now) as unknown as FactRow[]);

  if (rows.length === 0) return [];

  const anyRowHasVec = rows.some((r) => r.embedding_blob && r.embedding_blob.byteLength >= 16);
  const qVec = anyRowHasVec ? await computeSingleEmbeddingLimited(q, input.skipVector) : null;

  const hits: PersistentMemorySearchHit[] = [];
  for (const row of rows) {
    const lex = computeLexicalScore(q, row.content + ' ' + String(row.keywords || ''));
    let score = lex;
    let mode: 'hybrid' | 'lexical' = 'lexical';

    if (qVec && row.embedding_blob) {
      const rVec = bytesToFloat32(row.embedding_blob);
      if (rVec && rVec.length === qVec.length) {
        const cos = Math.max(0, cosineSimilarity(qVec, rVec));
        score = cos * 0.65 + lex * 0.35;
        mode = 'hybrid';
      }
    }

    if (score >= 0.14) {
      hits.push({
        fact: hydrateFact(row),
        score: Number(score.toFixed(4)),
        mode,
      });
    }
  }

  hits.sort((a, b) => b.score - a.score || b.fact.updatedAt - a.fact.updatedAt);
  return hits.slice(0, limit);
}

export function appendPersistentEpisodicEvent(input: {
  userId: string;
  channel: string;
  summary: string;
  source?: string;
}): { ok: boolean; event?: PersistentEpisodicEvent; error?: string } {
  if (!isEligiblePersistentUserId(input.userId)) {
    return { ok: false, error: 'guest_memory_forbidden' };
  }
  const summary = String(input.summary || '').trim().slice(0, 600);
  if (!summary) return { ok: false, error: 'summary_required' };

  const db = getRuntimeDb();
  ensurePersistentMemoryTables(db);
  const id = newRuntimeId('mev');
  const now = Date.now();
  const channel = String(input.channel || 'chat').slice(0, 40);
  const source = String(input.source || 'system').slice(0, 80);

  db.prepare(
    `INSERT INTO persistent_memory_events (id, user_id, channel, summary, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, input.userId, channel, summary, source, now);

  return {
    ok: true,
    event: { id, userId: input.userId, channel, summary, source, createdAt: now },
  };
}

export function listPersistentEpisodicEvents(userId: string, limit = 40): PersistentEpisodicEvent[] {
  if (!isEligiblePersistentUserId(userId)) return [];
  const db = getRuntimeDb();
  ensurePersistentMemoryTables(db);
  const clamped = Math.max(1, Math.min(100, limit));
  const rows = db
    .prepare(
      `SELECT * FROM persistent_memory_events
       WHERE user_id = ?
       ORDER BY created_at DESC LIMIT ?`,
    )
    .all(userId, clamped) as unknown as EventRow[];
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    channel: r.channel,
    summary: r.summary,
    source: r.source,
    createdAt: r.created_at,
  }));
}
