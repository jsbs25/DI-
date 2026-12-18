/**
 * EARTH ONE — Persistent AI Long-Term Memory & Multi-Turn Context Store
 * Uses Node native `node:sqlite` (DatabaseSync) with WAL mode and FTS5 hybrid search.
 * Scoped cleanly per user_id, with contradiction resolution & anti-pollution hygiene guards.
 */
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { categoryIntentBoost, isSemanticMemoryEnabled, semanticLexicalScore } from './semanticMemory.ts';
import { isMem0Enabled, mem0Add, mem0DeleteByRef, mem0Search } from './mem0Client.ts';

export type MemoryCategory =
  | 'goal'
  | 'project'
  | 'habit'
  | 'preference'
  | 'decision'
  | 'fact'
  | 'relationship';

export type MemoryStatus = 'active' | 'superseded' | 'archived';

export interface AIMemoryRecord {
  id: string;
  userId: string;
  category: MemoryCategory;
  summary: string;
  canonicalKey: string;
  keywords: string;
  confidence: number;
  importance: number;
  status: MemoryStatus;
  supersededBy: string | null;
  sourceSessionId: string;
  sourceQuote: string;
  timesRecalled: number;
  lastRecalledAt: number;
  createdAt: number;
  updatedAt: number;
  score?: number;
}

export interface AISessionRecord {
  id: string;
  userId: string;
  channel: 'hub' | 'voice' | 'api';
  title: string;
  activeTopic: string;
  activeGoal: string;
  constraints: string[];
  decisions: string[];
  rollingSummary: string;
  turnCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface AIMessageRecord {
  id: string;
  sessionId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  intent: string;
  model: string;
  createdAt: number;
}

export interface UpsertMemoryInput {
  userId: string;
  category: MemoryCategory;
  summary: string;
  canonicalKey?: string;
  keywords?: string;
  confidence?: number;
  importance?: number;
  sourceSessionId?: string;
  sourceQuote?: string;
  replacesConflictingKey?: boolean;
}

const DB_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
const DB_PATH = process.env.EARTH_ONE_AI_MEMORY_DB_FILE || path.join(DB_DIR, 'ai_memory.db');

function safeParseJsonArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function buildTextBigrams(text: string): Set<string> {
  const clean = text.toLowerCase().replace(/[\s，。！？、,.!?;；:"'“”‘’()（）\[\]【】]/g, '');
  const tokens = new Set<string>();
  const words = text.toLowerCase().match(/[a-z0-9_+-]{2,}/g) || [];
  for (const w of words) tokens.add(w);
  for (let i = 0; i < clean.length - 1; i++) {
    tokens.add(clean.slice(i, i + 2));
  }
  return tokens;
}

function jaccardSimilarity(a: string, b: string): number {
  const sa = buildTextBigrams(a);
  const sb = buildTextBigrams(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const item of sa) {
    if (sb.has(item)) inter++;
  }
  return inter / (sa.size + sb.size - inter);
}

/**
 * Ephemeral chatter / calculations / single-use commands should never pollute long-term memory.
 */
export function isTransientOrPollutingSummary(summary: string): boolean {
  const s = summary.trim();
  if (s.length < 5 || s.length > 260) return true;
  if (/^(你好|在吗|干嘛|吃饭了吗|早安|晚安|谢谢|好的|ok|yes|no|hello|hi)[。！!]?$/i.test(s)) return true;
  if (/^(用户)?(问了|询问|查询|计算)?\s*(\d+\s*[+\-*/]|今天几号|现在几点|天气|放首歌|下一首|停止播放)/i.test(s)) {
    return true;
  }
  if (/(可能只是随便聊聊|或许|大概|猜想|不确定用户)/i.test(s)) return true;
  return false;
}

export class AIMemoryDatabase {
  private db: DatabaseSync;

  constructor(customPath?: string) {
    const finalPath = customPath || DB_PATH;
    const dir = path.dirname(finalPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(finalPath);
    this.initPragmas();
    this.initTables();
  }

  /**
   * 共享 guest 桶隔离（审查第 6 批①续，每小时检查记忆深查 2026-11-30）：
   * 语义记忆开时落到 'guest' = 无有效身份（未登录且无签名令牌）。长期记忆的
   * 写/召回/列表已在第 6 批守卫；会话（列表/全文/删除）、用户画像此前漏网——
   * 无令牌访客可枚举 guest 会话并读全文（生产 /api/ai/sessions 实测可列 32 条）、
   * 共享画像。开关开时 guest 一律不读不写持久层；开关关时保持旧行为（回滚演练依据）。
   */
  private isGuestBlocked(uid: string): boolean {
    return uid === 'guest' && isSemanticMemoryEnabled();
  }

  private initPragmas() {
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
  }

  private initTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ai_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        channel TEXT NOT NULL DEFAULT 'hub',
        title TEXT NOT NULL DEFAULT '新对话',
        active_topic TEXT NOT NULL DEFAULT '',
        active_goal TEXT NOT NULL DEFAULT '',
        constraints_json TEXT NOT NULL DEFAULT '[]',
        decisions_json TEXT NOT NULL DEFAULT '[]',
        rolling_summary TEXT NOT NULL DEFAULT '',
        turn_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ai_sessions_user_updated
        ON ai_sessions (user_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS ai_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        intent TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ai_messages_session_time
        ON ai_messages (session_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS ai_memories (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        category TEXT NOT NULL,
        summary TEXT NOT NULL,
        canonical_key TEXT NOT NULL DEFAULT '',
        keywords TEXT NOT NULL DEFAULT '',
        confidence REAL NOT NULL DEFAULT 0.85,
        importance INTEGER NOT NULL DEFAULT 5,
        status TEXT NOT NULL DEFAULT 'active',
        superseded_by TEXT DEFAULT NULL,
        source_session_id TEXT NOT NULL DEFAULT '',
        source_quote TEXT NOT NULL DEFAULT '',
        times_recalled INTEGER NOT NULL DEFAULT 0,
        last_recalled_at INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ai_memories_user_status
        ON ai_memories (user_id, status, importance DESC, updated_at DESC);

      CREATE INDEX IF NOT EXISTS idx_ai_memories_canonical
        ON ai_memories (user_id, canonical_key, status);

      CREATE VIRTUAL TABLE IF NOT EXISTS ai_memories_fts USING fts5(
        memory_id UNINDEXED,
        user_id UNINDEXED,
        summary,
        keywords,
        category
      );

      -- 语义记忆（第二阶段）：用户画像蒸馏表（只加表；开关关时不写不读，旧链路不变）
      CREATE TABLE IF NOT EXISTS ai_user_profiles (
        user_id TEXT PRIMARY KEY,
        preferences_json TEXT NOT NULL DEFAULT '[]',
        active_projects_json TEXT NOT NULL DEFAULT '[]',
        important_people_json TEXT NOT NULL DEFAULT '[]',
        habits_json TEXT NOT NULL DEFAULT '[]',
        summary_text TEXT NOT NULL DEFAULT '',
        source_memory_ids_json TEXT NOT NULL DEFAULT '[]',
        source_memory_count INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  private mapSession(row: any): AISessionRecord {
    return {
      id: String(row.id),
      userId: String(row.user_id),
      channel: (row.channel as any) || 'hub',
      title: String(row.title || '新对话'),
      activeTopic: String(row.active_topic || ''),
      activeGoal: String(row.active_goal || ''),
      constraints: safeParseJsonArray(row.constraints_json),
      decisions: safeParseJsonArray(row.decisions_json),
      rollingSummary: String(row.rolling_summary || ''),
      turnCount: Number(row.turn_count || 0),
      createdAt: Number(row.created_at || 0),
      updatedAt: Number(row.updated_at || 0),
    };
  }

  private mapMemory(row: any, score?: number): AIMemoryRecord {
    return {
      id: String(row.id),
      userId: String(row.user_id),
      category: (row.category as MemoryCategory) || 'fact',
      summary: String(row.summary),
      canonicalKey: String(row.canonical_key || ''),
      keywords: String(row.keywords || ''),
      confidence: Number(row.confidence ?? 0.85),
      importance: Number(row.importance ?? 5),
      status: (row.status as MemoryStatus) || 'active',
      supersededBy: row.superseded_by ? String(row.superseded_by) : null,
      sourceSessionId: String(row.source_session_id || ''),
      sourceQuote: String(row.source_quote || ''),
      timesRecalled: Number(row.times_recalled || 0),
      lastRecalledAt: Number(row.last_recalled_at || 0),
      createdAt: Number(row.created_at || 0),
      updatedAt: Number(row.updated_at || 0),
      ...(score !== undefined ? { score } : {}),
    };
  }

  public getOrCreateSession(
    userId: string,
    sessionId?: string,
    channel: 'hub' | 'voice' | 'api' = 'hub'
  ): AISessionRecord {
    const uid = (userId || 'guest').trim() || 'guest';
    const cleanId = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim().slice(0, 96) : '';
    if (this.isGuestBlocked(uid)) {
      // 无身份访客：只给本轮用的临时会话对象，不落库、不读历史共享桶；
      // 多轮上下文靠前端随请求带来的 clientHistory（与长期记忆 guest 禁写同口径）。
      const ephemeralNow = Date.now();
      return {
        id: cleanId || `aisess_${crypto.randomUUID().slice(0, 12)}`,
        userId: uid,
        channel,
        title: channel === 'voice' ? '语音实时对话' : '新对话',
        activeTopic: '',
        activeGoal: '',
        constraints: [],
        decisions: [],
        rollingSummary: '',
        turnCount: 0,
        createdAt: ephemeralNow,
        updatedAt: ephemeralNow,
      };
    }
    if (cleanId) {
      const existing = this.db
        .prepare('SELECT * FROM ai_sessions WHERE id = ? AND user_id = ? LIMIT 1')
        .get(cleanId, uid);
      if (existing) return this.mapSession(existing);
    }

    const now = Date.now();
    const id = cleanId || `aisess_${crypto.randomUUID().slice(0, 12)}`;
    const defaultTitle = channel === 'voice' ? '语音实时对话' : '新对话';
    this.db
      .prepare(
        `INSERT INTO ai_sessions (id, user_id, channel, title, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, uid, channel, defaultTitle, now, now);

    const created = this.db.prepare('SELECT * FROM ai_sessions WHERE id = ? LIMIT 1').get(id);
    return this.mapSession(created);
  }

  public getSession(userId: string, sessionId: string): AISessionRecord | null {
    const uid = (userId || 'guest').trim() || 'guest';
    if (this.isGuestBlocked(uid)) return null;
    const row = this.db
      .prepare('SELECT * FROM ai_sessions WHERE id = ? AND user_id = ? LIMIT 1')
      .get(sessionId, uid);
    return row ? this.mapSession(row) : null;
  }

  public listSessions(userId: string, channel?: 'hub' | 'voice' | 'api', limit = 30): AISessionRecord[] {
    const uid = (userId || 'guest').trim() || 'guest';
    if (this.isGuestBlocked(uid)) return [];
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = channel
      ? this.db
          .prepare(
            'SELECT * FROM ai_sessions WHERE user_id = ? AND channel = ? ORDER BY updated_at DESC LIMIT ?'
          )
          .all(uid, channel, safeLimit)
      : this.db
          .prepare('SELECT * FROM ai_sessions WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?')
          .all(uid, safeLimit);
    return rows.map((r) => this.mapSession(r));
  }

  public deleteSession(userId: string, sessionId: string): boolean {
    const uid = (userId || 'guest').trim() || 'guest';
    if (this.isGuestBlocked(uid)) return false;
    const info = this.db
      .prepare('DELETE FROM ai_sessions WHERE id = ? AND user_id = ?')
      .run(sessionId, uid);
    return Number(info.changes || 0) > 0;
  }

  public updateSessionState(
    userId: string,
    sessionId: string,
    patch: {
      title?: string;
      activeTopic?: string;
      activeGoal?: string;
      constraints?: string[];
      decisions?: string[];
      rollingSummary?: string;
    }
  ): AISessionRecord | null {
    if (this.isGuestBlocked((userId || 'guest').trim() || 'guest')) return null;
    const cur = this.getSession(userId, sessionId);
    if (!cur) return null;

    const dedupeCap = (arr: string[], cap = 12) => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const item of arr) {
        const clean = item.trim();
        if (!clean || seen.has(clean)) continue;
        seen.add(clean);
        out.push(clean);
      }
      return out.slice(-cap);
    };

    const nextTitle = patch.title !== undefined ? patch.title.trim().slice(0, 80) : cur.title;
    const nextTopic = patch.activeTopic !== undefined ? patch.activeTopic.trim().slice(0, 140) : cur.activeTopic;
    const nextGoal = patch.activeGoal !== undefined ? patch.activeGoal.trim().slice(0, 220) : cur.activeGoal;
    const nextConstraints = patch.constraints ? dedupeCap(patch.constraints, 10) : cur.constraints;
    const nextDecisions = patch.decisions ? dedupeCap(patch.decisions, 12) : cur.decisions;
    const nextSummary = patch.rollingSummary !== undefined ? patch.rollingSummary.trim().slice(0, 1200) : cur.rollingSummary;
    const now = Date.now();

    this.db
      .prepare(
        `UPDATE ai_sessions
         SET title = ?, active_topic = ?, active_goal = ?, constraints_json = ?, decisions_json = ?, rolling_summary = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      )
      .run(
        nextTitle || cur.title,
        nextTopic,
        nextGoal,
        JSON.stringify(nextConstraints),
        JSON.stringify(nextDecisions),
        nextSummary,
        now,
        sessionId,
        userId
      );

    return this.getSession(userId, sessionId);
  }

  public getSessionMessages(userId: string, sessionId: string, limit = 40): AIMessageRecord[] {
    const uid = (userId || 'guest').trim() || 'guest';
    if (this.isGuestBlocked(uid)) return [];
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT * FROM ai_messages WHERE session_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT ?
         ) ORDER BY created_at ASC`
      )
      .all(sessionId, uid, safeLimit);

    return rows.map((r: any) => ({
      id: String(r.id),
      sessionId: String(r.session_id),
      userId: String(r.user_id),
      role: r.role === 'assistant' ? 'assistant' : 'user',
      content: String(r.content),
      intent: String(r.intent || ''),
      model: String(r.model || ''),
      createdAt: Number(r.created_at || 0),
    }));
  }

  public appendMessage(input: {
    sessionId: string;
    userId: string;
    role: 'user' | 'assistant';
    content: string;
    intent?: string;
    model?: string;
  }): AIMessageRecord {
    const id = `aimsg_${crypto.randomUUID().slice(0, 12)}`;
    const now = Date.now();
    const content = input.content.trim().slice(0, 12000);

    // 无身份访客不落库（会话为临时对象、无 ai_sessions 行，外键也会拒绝）；
    // 只回本轮记录对象，调用方不依赖持久化结果。
    if (this.isGuestBlocked((input.userId || 'guest').trim() || 'guest')) {
      return {
        id,
        sessionId: input.sessionId,
        userId: input.userId,
        role: input.role,
        content,
        intent: input.intent || '',
        model: input.model || '',
        createdAt: now,
      };
    }

    this.db
      .prepare(
        `INSERT INTO ai_messages (id, session_id, user_id, role, content, intent, model, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.sessionId,
        input.userId,
        input.role,
        content,
        input.intent || '',
        input.model || '',
        now
      );

    this.db
      .prepare('UPDATE ai_sessions SET turn_count = turn_count + 1, updated_at = ? WHERE id = ? AND user_id = ?')
      .run(now, input.sessionId, input.userId);

    return {
      id,
      sessionId: input.sessionId,
      userId: input.userId,
      role: input.role,
      content,
      intent: input.intent || '',
      model: input.model || '',
      createdAt: now,
    };
  }

  /**
   * mem0 同步（2026-12-01 Boss 批准）：upsert/update 成功后 fire-and-forget 把
   * summary 同步到 VPS one-mem0 做真向量嵌入（infer:false，提取仍走现有链）。
   * 不 await、不阻塞回复；开关 ONE_AI_MEM0 关或服务不可达时静默跳过，
   * 召回自动回落词面分。guest 桶由 mem0Client 拒绝（与语义隔离同口径）。
   * 服务端 /add 按 ref 先删后加（幂等），merged 改摘要不会在 mem0 里留旧向量。
   */
  private syncMemoryToMem0(memory: AIMemoryRecord): void {
    if (!isMem0Enabled()) return;
    if (memory.status !== 'active') {
      void mem0DeleteByRef({ userId: memory.userId, ref: memory.id }).catch(() => false);
      return;
    }
    void mem0Add({
      userId: memory.userId,
      text: memory.summary,
      ref: memory.id,
      category: memory.category,
    }).catch(() => false);
  }

  private deleteMemoryFromMem0(userId: string, memoryId: string): void {
    if (!isMem0Enabled()) return;
    void mem0DeleteByRef({ userId, ref: memoryId }).catch(() => false);
  }

  private syncMemoryFts(memory: {
    id: string;
    userId: string;
    summary: string;
    keywords: string;
    category: string;
    status: string;
  }) {
    this.db.prepare('DELETE FROM ai_memories_fts WHERE memory_id = ?').run(memory.id);
    if (memory.status === 'active') {
      this.db
        .prepare(
          'INSERT INTO ai_memories_fts (memory_id, user_id, summary, keywords, category) VALUES (?, ?, ?, ?, ?)'
        )
        .run(memory.id, memory.userId, memory.summary, memory.keywords, memory.category);
    }
  }

  /**
   * Inserts or merges a long-term memory with contradiction detection and deduplication.
   */
  public upsertMemory(input: UpsertMemoryInput): { action: 'inserted' | 'merged' | 'superseded' | 'rejected'; memory?: AIMemoryRecord } {
    const uid = (input.userId || 'guest').trim() || 'guest';
    // 共享 guest 桶隔离（审查第6批①）：语义记忆开时，身份解析已只认登录会话或
    // 服务端签名令牌，落到 'guest' 说明无有效身份（新访客首请求未带令牌/令牌领取
    // 失败）。此类写入若进共享桶会被其他访客召回串话，故直接拒绝；有令牌的匿名
    // 用户走各自 anon_<id> 空间不受影响。开关关时保持旧行为（回滚演练依据）。
    if (uid === 'guest' && isSemanticMemoryEnabled()) {
      return { action: 'rejected' };
    }
    const summary = input.summary.trim().slice(0, 300);
    const confidence = Math.max(0.1, Math.min(1, input.confidence ?? 0.85));
    const importance = Math.max(1, Math.min(10, Math.round(input.importance ?? 5)));
    const canonicalKey = (input.canonicalKey || '').trim().slice(0, 96);
    const keywords = (input.keywords || '').trim().slice(0, 220);

    // Hygiene Gate 1: Reject low-confidence speculation & transient chatter
    if (confidence < 0.6 || isTransientOrPollutingSummary(summary)) {
      return { action: 'rejected' };
    }

    const now = Date.now();
    const activeRows = this.db
      .prepare(`SELECT * FROM ai_memories WHERE user_id = ? AND status = 'active'`)
      .all(uid)
      .map((r) => this.mapMemory(r));

    // Check near-duplicate active memories (same idea phrased slightly differently)
    for (const existing of activeRows) {
      const sim = jaccardSimilarity(existing.summary, summary);
      const exactSameKeyAndSimilar =
        canonicalKey &&
        existing.canonicalKey === canonicalKey &&
        sim >= 0.45 &&
        !input.replacesConflictingKey;

      if (sim >= 0.72 || exactSameKeyAndSimilar) {
        const nextSummary = summary.length > existing.summary.length ? summary : existing.summary;
        const nextConf = Math.min(1, Math.max(existing.confidence, confidence) + 0.05);
        const nextImp = Math.max(existing.importance, importance);
        const nextKeywords = Array.from(
          new Set(`${existing.keywords} ${keywords}`.split(/[\s,，]+/).filter(Boolean))
        )
          .slice(0, 18)
          .join(' ');

        this.db
          .prepare(
            `UPDATE ai_memories
             SET summary = ?, keywords = ?, confidence = ?, importance = ?, updated_at = ?
             WHERE id = ? AND user_id = ?`
          )
          .run(nextSummary, nextKeywords, nextConf, nextImp, now, existing.id, uid);

        const updatedRow = this.db.prepare('SELECT * FROM ai_memories WHERE id = ?').get(existing.id);
        const updated = this.mapMemory(updatedRow);
        this.syncMemoryFts(updated);
        this.syncMemoryToMem0(updated);
        return { action: 'merged', memory: updated };
      }
    }

    const newId = `aimem_${crypto.randomUUID().slice(0, 12)}`;
    let supersededAny = false;

    // Contradiction Guard: supersede old conflicting memory sharing the same canonicalKey
    if (canonicalKey && input.replacesConflictingKey !== false) {
      const conflicting = activeRows.filter(
        (m) => m.canonicalKey === canonicalKey && m.canonicalKey !== 'general:fact'
      );
      for (const oldMem of conflicting) {
        this.db
          .prepare(`UPDATE ai_memories SET status = 'superseded', superseded_by = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
          .run(newId, now, oldMem.id, uid);
        this.db.prepare('DELETE FROM ai_memories_fts WHERE memory_id = ?').run(oldMem.id);
        this.deleteMemoryFromMem0(uid, oldMem.id);
        supersededAny = true;
      }
    }

    this.db
      .prepare(
        `INSERT INTO ai_memories (
          id, user_id, category, summary, canonical_key, keywords, confidence, importance,
          status, superseded_by, source_session_id, source_quote, times_recalled, last_recalled_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?, 0, 0, ?, ?)`
      )
      .run(
        newId,
        uid,
        input.category,
        summary,
        canonicalKey,
        keywords,
        confidence,
        importance,
        input.sourceSessionId || '',
        (input.sourceQuote || '').trim().slice(0, 240),
        now,
        now
      );

    const createdRow = this.db.prepare('SELECT * FROM ai_memories WHERE id = ?').get(newId);
    const created = this.mapMemory(createdRow);
    this.syncMemoryFts(created);
    this.syncMemoryToMem0(created);

    // Prevent unbounded growth per user: archive lowest-importance stale memories past 180 active records
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM ai_memories WHERE user_id = ? AND status = 'active'`)
      .get(uid) as { cnt: number };
    if ((countRow?.cnt || 0) > 180) {
      const pruneRows = this.db
        .prepare(
          `SELECT id FROM ai_memories
           WHERE user_id = ? AND status = 'active' AND importance <= 5
           ORDER BY times_recalled ASC, updated_at ASC
           LIMIT ?`
        )
        .all(uid, countRow.cnt - 180) as Array<{ id: string }>;
      for (const p of pruneRows) {
        this.db.prepare(`UPDATE ai_memories SET status = 'archived', updated_at = ? WHERE id = ?`).run(now, p.id);
        this.db.prepare('DELETE FROM ai_memories_fts WHERE memory_id = ?').run(p.id);
        this.deleteMemoryFromMem0(uid, p.id);
      }
    }

    return { action: supersededAny ? 'superseded' : 'inserted', memory: created };
  }

  /**
   * Hybrid retrieval: combines FTS5 match, CJK bigram & keyword overlap, category importance, confidence, and recency.
   * 语义记忆（第二阶段）：options.semantic=true 且开关 ONE_AI_SEMANTIC_MEMORY 开时，
   * 词面分改走 semanticLexicalScore（同义词扩展+trigram+类别意图），其余加权不变；
   * 开关关或未传 semantic 时与改动前逐字一致（回滚演练依据）。
   */
  public recallMemories(
    userId: string,
    query: string,
    options: { limit?: number; includeCorePreferences?: boolean; bumpRecallStats?: boolean; semantic?: boolean } = {}
  ): AIMemoryRecord[] {
    const uid = (userId || 'guest').trim() || 'guest';
    // 共享 guest 桶隔离（审查第6批①）：语义记忆开时无有效身份不召回共享桶，
    // 防止历史 guest 记忆被任意无令牌访客读到串话。开关关时保持旧行为。
    if (uid === 'guest' && isSemanticMemoryEnabled()) return [];
    const limit = Math.max(1, Math.min(20, options.limit ?? 6));
    const includeCore = options.includeCorePreferences !== false;
    const rows = this.db
      .prepare(
        `SELECT * FROM ai_memories
         WHERE user_id = ? AND status = 'active' AND confidence >= 0.6
         ORDER BY importance DESC, updated_at DESC
         LIMIT 120`
      )
      .all(uid)
      .map((r) => this.mapMemory(r));

    if (rows.length === 0) return [];

    // Optional FTS5 boost for Latin/tokenized keywords
    const ftsMatchIds = new Set<string>();
    const latinWords = (query.match(/[a-zA-Z0-9_\u4e00-\u9fff]{2,}/g) || [])
      .map((w) => `"${w.replace(/"/g, '')}"`)
      .slice(0, 6);
    if (latinWords.length > 0) {
      try {
        const ftsRows = this.db
          .prepare(`SELECT memory_id FROM ai_memories_fts WHERE ai_memories_fts MATCH ? AND user_id = ? LIMIT 30`)
          .all(latinWords.join(' OR '), uid) as Array<{ memory_id: string }>;
        for (const r of ftsRows) ftsMatchIds.add(r.memory_id);
      } catch {
        // Ignore FTS syntax edge cases
      }
    }

    const queryBigrams = buildTextBigrams(query);
    const useSemantic = options.semantic === true && isSemanticMemoryEnabled();
    const now = Date.now();
    const scored: AIMemoryRecord[] = [];

    for (const mem of rows) {
      const memText = `${mem.summary} ${mem.keywords}`;
      const memBigrams = buildTextBigrams(memText);
      let overlap = 0;
      for (const bg of queryBigrams) {
        if (memBigrams.has(bg)) overlap++;
      }
      const baseLexical =
        queryBigrams.size > 0 ? Math.min(1, overlap / Math.max(2, Math.min(queryBigrams.size, 8))) : 0;
      // 语义路径：本地混合分与原词面分取高（同义改写靠同义词命中补分），再加类别意图
      const lexicalScore = useSemantic
        ? Math.min(1, Math.max(baseLexical, semanticLexicalScore(query, memText)) + categoryIntentBoost(query, mem.category))
        : baseLexical;
      const ftsBoost = ftsMatchIds.has(mem.id) ? 0.35 : 0;
      const isCorePreference =
        includeCore &&
        (mem.category === 'preference' ||
          mem.category === 'habit' ||
          (mem.category === 'goal' && mem.importance >= 7) ||
          (mem.category === 'project' && mem.importance >= 7) ||
          mem.importance >= 8);
      const coreFloor = isCorePreference ? 0.28 : 0;

      const ageDays = Math.max(0, (now - mem.updatedAt) / (1000 * 60 * 60 * 24));
      const recencyScore = Math.exp(-ageDays / 45);
      const importanceScore = mem.importance / 10;

      const totalScore =
        Math.max(lexicalScore + ftsBoost, coreFloor) * 0.56 +
        importanceScore * 0.24 +
        mem.confidence * 0.12 +
        recencyScore * 0.08;

      if (lexicalScore > 0.08 || ftsBoost > 0 || isCorePreference) {
        scored.push({ ...mem, score: Number(totalScore.toFixed(4)) });
      }
    }

    scored.sort((a, b) => (b.score || 0) - (a.score || 0));
    const selected = scored.slice(0, limit);

    if (options.bumpRecallStats !== false && selected.length > 0) {
      const stmt = this.db.prepare(
        'UPDATE ai_memories SET times_recalled = times_recalled + 1, last_recalled_at = ? WHERE id = ?'
      );
      for (const item of selected) {
        stmt.run(now, item.id);
      }
    }

    return selected;
  }

  /**
   * mem0 语义车道召回（2026-12-01 Boss 批准）：先走现有 recallMemories 词面链，
   * 再合并 VPS one-mem0 的真向量语义命中（按 metadata.ref 对齐本站 memory id）：
   * - 已在词面结果里的：按向量分加权提分；
   * - 词面没召回但向量命中的：回库核验（同 user_id + active + 置信门）后补入，
   *   按与 recallMemories 相同的加权口径估分；
   * - mem0 关/不可达/超时：原样返回词面结果（与改动前一致，绝不冒充向量结果）。
   * 同步链 prepareDialogueContext 保持词面（语音时延纪律），本方法供异步工具链使用。
   */
  public async recallMemoriesWithMem0(
    userId: string,
    query: string,
    options: {
      limit?: number;
      includeCorePreferences?: boolean;
      bumpRecallStats?: boolean;
      semantic?: boolean;
      mem0TimeoutMs?: number;
    } = {}
  ): Promise<AIMemoryRecord[]> {
    const base = this.recallMemories(userId, query, options);
    if (!isMem0Enabled()) return base;
    const uid = (userId || 'guest').trim() || 'guest';
    if (uid === 'guest' || !String(query || '').trim()) return base;

    const limit = Math.max(1, Math.min(20, options.limit ?? 6));
    const hits = await mem0Search({
      userId: uid,
      query,
      topK: Math.min(20, limit * 2),
      timeoutMs: options.mem0TimeoutMs ?? 2500,
    }).catch(() => null);
    if (!hits || hits.length === 0) return base;

    const byId = new Map<string, AIMemoryRecord>();
    for (const m of base) byId.set(m.id, m);
    const now = Date.now();
    const added: AIMemoryRecord[] = [];

    for (const hit of hits) {
      if (!hit.ref) continue;
      const mem0Score = Math.max(0, Math.min(1, hit.score));
      const existing = byId.get(hit.ref);
      if (existing) {
        existing.score = Number(Math.min(1, (existing.score || 0) + 0.25 * mem0Score).toFixed(4));
        continue;
      }
      const row = this.db
        .prepare(`SELECT * FROM ai_memories WHERE id = ? AND user_id = ? AND status = 'active' AND confidence >= 0.6`)
        .get(hit.ref, uid);
      if (!row) continue;
      const mem = this.mapMemory(row);
      const ageDays = Math.max(0, (now - mem.updatedAt) / (1000 * 60 * 60 * 24));
      const totalScore =
        mem0Score * 0.56 + (mem.importance / 10) * 0.24 + mem.confidence * 0.12 + Math.exp(-ageDays / 45) * 0.08;
      const withScore = { ...mem, score: Number(totalScore.toFixed(4)) };
      byId.set(mem.id, withScore);
      added.push(withScore);
    }

    const merged = Array.from(byId.values());
    merged.sort((a, b) => (b.score || 0) - (a.score || 0));
    const selected = merged.slice(0, limit);

    if (options.bumpRecallStats !== false && added.length > 0) {
      const selectedIds = new Set(selected.map((m) => m.id));
      const stmt = this.db.prepare(
        'UPDATE ai_memories SET times_recalled = times_recalled + 1, last_recalled_at = ? WHERE id = ?'
      );
      for (const item of added) {
        if (selectedIds.has(item.id)) stmt.run(now, item.id);
      }
    }

    return selected;
  }

  public listMemories(
    userId: string,
    options: { status?: MemoryStatus | 'all'; category?: MemoryCategory; limit?: number } = {}
  ): AIMemoryRecord[] {
    const uid = (userId || 'guest').trim() || 'guest';
    // 共享 guest 桶隔离（审查第6批①）：同 recallMemories，语义记忆开时
    // 无有效身份不列共享桶。开关关时保持旧行为。
    if (uid === 'guest' && isSemanticMemoryEnabled()) return [];
    const limit = Math.max(1, Math.min(200, options.limit ?? 100));
    const conditions: string[] = ['user_id = ?'];
    const params: any[] = [uid];

    if (options.status && options.status !== 'all') {
      conditions.push('status = ?');
      params.push(options.status);
    } else if (!options.status) {
      conditions.push(`status = 'active'`);
    }
    if (options.category) {
      conditions.push('category = ?');
      params.push(options.category);
    }
    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT * FROM ai_memories
         WHERE ${conditions.join(' AND ')}
         ORDER BY importance DESC, updated_at DESC
         LIMIT ?`
      )
      .all(...params);
    return rows.map((r) => this.mapMemory(r));
  }

  public updateMemory(
    userId: string,
    memoryId: string,
    patch: {
      summary?: string;
      category?: MemoryCategory;
      importance?: number;
      confidence?: number;
      status?: MemoryStatus;
    }
  ): AIMemoryRecord | null {
    if (this.isGuestBlocked((userId || 'guest').trim() || 'guest')) return null;
    const row = this.db
      .prepare('SELECT * FROM ai_memories WHERE id = ? AND user_id = ? LIMIT 1')
      .get(memoryId, userId);
    if (!row) return null;
    const cur = this.mapMemory(row);

    const nextSummary =
      patch.summary !== undefined ? patch.summary.trim().slice(0, 300) || cur.summary : cur.summary;
    const nextCategory = patch.category || cur.category;
    const nextImportance =
      patch.importance !== undefined ? Math.max(1, Math.min(10, Math.round(patch.importance))) : cur.importance;
    const nextConfidence =
      patch.confidence !== undefined ? Math.max(0.1, Math.min(1, patch.confidence)) : cur.confidence;
    const nextStatus = patch.status || cur.status;
    const now = Date.now();

    if (patch.summary !== undefined && isTransientOrPollutingSummary(nextSummary)) {
      return null;
    }

    this.db
      .prepare(
        `UPDATE ai_memories
         SET summary = ?, category = ?, importance = ?, confidence = ?, status = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      )
      .run(nextSummary, nextCategory, nextImportance, nextConfidence, nextStatus, now, memoryId, userId);

    const updatedRow = this.db.prepare('SELECT * FROM ai_memories WHERE id = ?').get(memoryId);
    const updated = this.mapMemory(updatedRow);
    this.syncMemoryFts(updated);
    this.syncMemoryToMem0(updated);
    return updated;
  }

  /** Move a migrated/corrected fact out of the active legacy recall set. */
  public supersedeMemory(userId: string, memoryId: string, supersededBy: string): boolean {
    const uid = (userId || 'guest').trim() || 'guest';
    if (this.isGuestBlocked(uid)) return false;
    const now = Date.now();
    const result = this.db.prepare(
      `UPDATE ai_memories
       SET status = 'superseded', superseded_by = ?, updated_at = ?
       WHERE id = ? AND user_id = ? AND status = 'active'`
    ).run(String(supersededBy || '').slice(0, 96), now, memoryId, uid);
    if (Number(result.changes || 0) <= 0) return false;
    this.db.prepare('DELETE FROM ai_memories_fts WHERE memory_id = ? AND user_id = ?').run(memoryId, uid);
    this.deleteMemoryFromMem0(uid, memoryId);
    return true;
  }

  public deleteMemory(userId: string, memoryId: string): boolean {
    if (this.isGuestBlocked((userId || 'guest').trim() || 'guest')) return false;
    this.db.prepare('DELETE FROM ai_memories_fts WHERE memory_id = ? AND user_id = ?').run(memoryId, userId);
    const info = this.db
      .prepare('DELETE FROM ai_memories WHERE id = ? AND user_id = ?')
      .run(memoryId, userId);
    const deleted = Number(info.changes || 0) > 0;
    if (deleted) this.deleteMemoryFromMem0(userId, memoryId);
    return deleted;
  }

  public deleteMemoriesMatching(userId: string, keyword: string): number {
    const clean = keyword.trim();
    if (!clean) return 0;
    const all = this.listMemories(userId, { status: 'active', limit: 200 });
    const bg = buildTextBigrams(clean);
    let removed = 0;
    for (const m of all) {
      if (
        m.summary.toLowerCase().includes(clean.toLowerCase()) ||
        (bg.size >= 2 && jaccardSimilarity(m.summary, clean) >= 0.28)
      ) {
        if (this.deleteMemory(userId, m.id)) removed++;
      }
    }
    return removed;
  }

  // ---------- 语义记忆 · 用户画像（第二阶段，只加方法；开关关时调用方不触发） ----------

  private mapProfile(row: any): AIUserProfileRecord {
    return {
      userId: String(row.user_id),
      preferences: safeParseJsonArray(row.preferences_json),
      activeProjects: safeParseJsonArray(row.active_projects_json),
      importantPeople: safeParseJsonArray(row.important_people_json),
      habits: safeParseJsonArray(row.habits_json),
      summaryText: String(row.summary_text || ''),
      sourceMemoryIds: safeParseJsonArray(row.source_memory_ids_json),
      sourceMemoryCount: Number(row.source_memory_count || 0),
      version: Number(row.version || 1),
      updatedAt: Number(row.updated_at || 0),
    };
  }

  public getUserProfile(userId: string): AIUserProfileRecord | null {
    const uid = (userId || 'guest').trim() || 'guest';
    if (this.isGuestBlocked(uid)) return null;
    const row = this.db.prepare('SELECT * FROM ai_user_profiles WHERE user_id = ? LIMIT 1').get(uid);
    return row ? this.mapProfile(row) : null;
  }

  public listUserProfiles(limit = 100): AIUserProfileRecord[] {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = this.db
      .prepare('SELECT * FROM ai_user_profiles ORDER BY updated_at DESC LIMIT ?')
      .all(safeLimit);
    return rows.map((r) => this.mapProfile(r));
  }

  public deleteUserProfile(userId: string): boolean {
    const info = this.db.prepare('DELETE FROM ai_user_profiles WHERE user_id = ?').run(userId);
    return Number(info.changes || 0) > 0;
  }

  /**
   * 从长期记忆蒸馏结构化画像（规则蒸馏，零模型成本）：
   * - 只取高可信记忆（confidence>=0.75 且 importance>=6），普通闲聊抽取的低分记忆不进画像（防污染，沿用既有门槛思路）；
   * - 至少 3 条合格记忆才生成，否则返回 null 且不写库；
   * - 按类别归类：preference→偏好、goal/project→正在做的事、relationship→重要人物、habit→习惯；
   * - summaryText 为注入上下文用的一段摘要（每类最多 3 条）。
   */
  public distillUserProfile(userId: string): AIUserProfileRecord | null {
    const uid = (userId || 'guest').trim() || 'guest';
    if (this.isGuestBlocked(uid)) return null;
    const active = this.listMemories(uid, { status: 'active', limit: 200 });
    const qualified = active.filter((m) => m.confidence >= 0.75 && m.importance >= 6);
    if (qualified.length < 3) return null;
    const pick = (cats: MemoryCategory[], cap = 5) =>
      qualified
        .filter((m) => cats.includes(m.category))
        .sort((a, b) => b.importance - a.importance || b.updatedAt - a.updatedAt)
        .slice(0, cap);
    const pref = pick(['preference']);
    const proj = pick(['goal', 'project']);
    const people = pick(['relationship']);
    const habits = pick(['habit']);
    const used = [...pref, ...proj, ...people, ...habits];
    const lines: string[] = [];
    if (pref.length) lines.push(`偏好：${pref.slice(0, 3).map((m) => m.summary).join('；')}`);
    if (proj.length) lines.push(`正在做的事：${proj.slice(0, 3).map((m) => m.summary).join('；')}`);
    if (people.length) lines.push(`重要人物：${people.slice(0, 3).map((m) => m.summary).join('；')}`);
    if (habits.length) lines.push(`习惯：${habits.slice(0, 3).map((m) => m.summary).join('；')}`);
    const now = Date.now();
    const existing = this.getUserProfile(uid);
    this.db
      .prepare(
        `INSERT INTO ai_user_profiles
          (user_id, preferences_json, active_projects_json, important_people_json, habits_json,
           summary_text, source_memory_ids_json, source_memory_count, version, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           preferences_json = excluded.preferences_json,
           active_projects_json = excluded.active_projects_json,
           important_people_json = excluded.important_people_json,
           habits_json = excluded.habits_json,
           summary_text = excluded.summary_text,
           source_memory_ids_json = excluded.source_memory_ids_json,
           source_memory_count = excluded.source_memory_count,
           version = excluded.version,
           updated_at = excluded.updated_at`
      )
      .run(
        uid,
        JSON.stringify(pref.map((m) => m.summary)),
        JSON.stringify(proj.map((m) => m.summary)),
        JSON.stringify(people.map((m) => m.summary)),
        JSON.stringify(habits.map((m) => m.summary)),
        lines.join('\n').slice(0, 1200),
        JSON.stringify(used.map((m) => m.id)),
        qualified.length,
        (existing?.version || 0) + 1,
        now
      );
    return this.getUserProfile(uid);
  }

  /** 画像懒刷新：不存在或来源记忆数变化/过期（>1 小时）时重蒸馏；开关关时调用方不调用 */
  public getOrRefreshUserProfile(userId: string): AIUserProfileRecord | null {
    const uid = (userId || 'guest').trim() || 'guest';
    if (this.isGuestBlocked(uid)) return null;
    const existing = this.getUserProfile(uid);
    const activeCount = this.listMemories(uid, { status: 'active', limit: 200 }).filter(
      (m) => m.confidence >= 0.75 && m.importance >= 6
    ).length;
    const stale = !existing || existing.sourceMemoryCount !== activeCount || Date.now() - existing.updatedAt > 3600_000;
    if (!stale) return existing;
    return this.distillUserProfile(uid) || existing;
  }
}

export interface AIUserProfileRecord {
  userId: string;
  preferences: string[];
  activeProjects: string[];
  importantPeople: string[];
  habits: string[];
  summaryText: string;
  sourceMemoryIds: string[];
  sourceMemoryCount: number;
  version: number;
  updatedAt: number;
}

export const aiMemoryStore = new AIMemoryDatabase();
