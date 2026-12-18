/**
 * ONE Sovereign AI — Persistent SQLite Store (node:sqlite)
 * Stores user-scoped Agent Sessions, Messages, Versioned Artifacts,
 * Long-Term Memory Ledger, Self-Evolved Skills, External MCP Servers,
 * and Human-in-the-Loop (HITL) Approval Records.
 */
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { decryptSecret, encryptSecret } from '../oneAi/crypto.ts';

export type SovereignMode = 'auto' | 'think' | 'research' | 'sandbox' | 'ecosystem';
export type EnginePreference = 'auto' | 'gemini' | 'own_gateway';
export type ArtifactKind = 'html' | 'svg' | 'mermaid' | 'code' | 'markdown_report' | 'quiz';
export type MemoryCategory = 'preference' | 'fact' | 'project' | 'learning' | 'workflow';
export type SkillStatus = 'active' | 'proposed' | 'disabled';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface ExecutionStepRecord {
  id: string;
  kind: 'route' | 'thought' | 'search' | 'url_read' | 'code' | 'tool' | 'mcp' | 'research' | 'approval' | 'evolution';
  title: string;
  status: 'running' | 'done' | 'waiting_approval' | 'error';
  detail?: string;
  inputPreview?: string;
  outputPreview?: string;
  startedAt: number;
  endedAt?: number;
}

export interface CitationSource {
  index: number;
  title: string;
  url: string;
  domain: string;
  snippet?: string;
}

export interface ResearchPlan {
  id: string;
  topic: string;
  objective: string;
  angles: string[];
  deliverableFormat: string;
  approved: boolean;
  executed?: boolean;
}

export interface PendingApprovalRecord {
  id: string;
  ownerId: string;
  sessionId: string;
  messageId: string;
  callId: string;
  toolName: string;
  args: Record<string, unknown>;
  riskLevel: 'medium' | 'high';
  reason: string;
  status: ApprovalStatus;
  interactionId: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface SovereignSession {
  id: string;
  ownerId: string;
  title: string;
  mode: SovereignMode;
  enginePref: EnginePreference;
  previousInteractionId: string | null;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SovereignMessage {
  id: string;
  sessionId: string;
  ownerId: string;
  role: 'user' | 'assistant';
  content: string;
  thoughtSummary: string;
  steps: ExecutionStepRecord[];
  sources: CitationSource[];
  artifactIds: string[];
  pendingApproval: PendingApprovalRecord | null;
  researchPlan: ResearchPlan | null;
  routeMeta: {
    mode?: string;
    engine?: string;
    model?: string;
    thinkingLevel?: string;
    durationMs?: number;
    matchedSkills?: string[];
    recalledMemoriesCount?: number;
  } | null;
  createdAt: number;
}

export interface SovereignArtifact {
  id: string;
  sessionId: string;
  ownerId: string;
  groupId: string;
  version: number;
  kind: ArtifactKind;
  title: string;
  language: string;
  content: string;
  createdAt: number;
}

export interface SovereignMemory {
  id: string;
  ownerId: string;
  category: MemoryCategory;
  summary: string;
  keywords: string;
  confidence: number;
  enabled: boolean;
  timesRecalled: number;
  sourceSessionId: string;
  createdAt: number;
  updatedAt: number;
}

export interface SovereignSkill {
  id: string;
  ownerId: string;
  slug: string;
  name: string;
  description: string;
  triggerHint: string;
  systemDirective: string;
  tools: string[];
  requiresApproval: boolean;
  status: SkillStatus;
  usageCount: number;
  isBuiltin: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SovereignMcpServer {
  id: string;
  ownerId: string;
  name: string;
  url: string;
  authHeaderName: string;
  hasAuthSecret: boolean;
  enabled: boolean;
  tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>;
  createdAt: number;
}

const DB_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
const DB_PATH = process.env.EARTH_ONE_SOVEREIGN_AI_DB_FILE || path.join(DB_DIR, 'sovereign_ai.db');

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function tokenizeText(text: string): Set<string> {
  const out = new Set<string>();
  const lower = String(text || '').toLowerCase();
  const latin = lower.match(/[a-z0-9_+-]{2,}/g) || [];
  for (const w of latin) out.add(w);
  const cjk = lower.replace(/[\s，。！？、,.!?;；:"'“”‘’()（）\[\]【】]/g, '');
  for (let i = 0; i < cjk.length - 1; i += 1) {
    out.add(cjk.slice(i, i + 2));
  }
  return out;
}

function overlapScore(a: string, b: string): number {
  const sa = tokenizeText(a);
  const sb = tokenizeText(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) {
    if (sb.has(t)) inter += 1;
  }
  return inter / Math.sqrt(sa.size * sb.size);
}

const STARTER_SKILLS: Array<{
  slug: string;
  name: string;
  description: string;
  triggerHint: string;
  systemDirective: string;
  tools: string[];
  requiresApproval: boolean;
}> = [
  {
    slug: 'brief',
    name: '深度研报与信源溯源',
    description: '联网检索多方一手资料，输出带 [1][2] 角标引用与结构化对比表的研究简报并发布到右侧画布。',
    triggerHint: '深度调研、行业对比、趋势报告、事实核查',
    systemDirective:
      '执行多角度事实核查与最新网络检索，优先采信权威一手来源；最终将完整 Markdown 研报（含执行摘要、对比表、风险与结论及引用角标）通过 publish_artifact(kind="markdown_report") 发布到右侧画布。',
    tools: ['google_search', 'url_context', 'publish_artifact'],
    requiresApproval: false,
  },
  {
    slug: 'prototype',
    name: '交互式画布原型工坊',
    description: '将构想直接编译为可即时运行的单文件 HTML/SVG 交互应用或数据可视化面板。',
    triggerHint: '做个网页、交互原型、可视化图表、仪表盘、SVG 图形',
    systemDirective:
      '构建完整、精致、零外部依赖崩溃风险的单文件交互式 HTML/CSS/JS（或 SVG）原型，具备现代陶土/黑曜石精密排版与真实交互逻辑，并通过 publish_artifact(kind="html" 或 "svg") 直接发布到画布供实时运行。',
    tools: ['code_execution', 'publish_artifact'],
    requiresApproval: false,
  },
  {
    slug: 'flashcards',
    name: '跨库精读与 FSRS 生词入卡',
    description: '从站内图书馆或当前对话提炼核心术语与外语地道表达，生成互动测验并按确认写入 FSRS 词卡。',
    triggerHint: '生词入卡、语言精讲、出复习卷、图书馆查书学习',
    systemDirective:
      '先检索站内图书馆或分析上下文中的高价值词汇与句型；可用 publish_artifact(kind="quiz") 生成交互式自测卷，如需批量写入用户 FSRS 生词本，调用 save_vocab_cards_batch 并由用户一键确认。',
    tools: ['search_library', 'list_due_vocab_cards', 'save_vocab_cards_batch', 'publish_artifact'],
    requiresApproval: false,
  },
  {
    slug: 'audit',
    name: '精密推演与代码验证',
    description: '开启极限深度思考与代码执行验证，拆解复杂架构、算法与量化计算问题。',
    triggerHint: '复杂算法、架构评审、代码调试、数学建模与数值验证',
    systemDirective:
      '先列出假设与边界条件，再使用代码执行环境做数值或逻辑验证，禁止臆测结果；输出清晰结论、可复用代码与改进清单，并将核心实现通过 publish_artifact(kind="code") 沉淀。',
    tools: ['code_execution', 'publish_artifact'],
    requiresApproval: false,
  },
];

class SovereignAiDatabase {
  private db: DatabaseSync;

  constructor(customPath?: string) {
    const finalPath = customPath || DB_PATH;
    const dir = path.dirname(finalPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(finalPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initTables();
  }

  private initTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sov_sessions (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        title TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'auto',
        engine_pref TEXT NOT NULL DEFAULT 'auto',
        previous_interaction_id TEXT,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sov_sessions_owner ON sov_sessions(owner_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS sov_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        thought_summary TEXT NOT NULL DEFAULT '',
        steps_json TEXT NOT NULL DEFAULT '[]',
        sources_json TEXT NOT NULL DEFAULT '[]',
        artifact_ids_json TEXT NOT NULL DEFAULT '[]',
        pending_approval_json TEXT,
        research_plan_json TEXT,
        route_meta_json TEXT,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sov_sessions(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_sov_messages_session ON sov_messages(session_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS sov_artifacts (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        group_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sov_sessions(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_sov_artifacts_owner ON sov_artifacts(owner_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sov_artifacts_session ON sov_artifacts(session_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS sov_memories (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        category TEXT NOT NULL,
        summary TEXT NOT NULL,
        keywords TEXT NOT NULL DEFAULT '',
        confidence REAL NOT NULL DEFAULT 0.85,
        enabled INTEGER NOT NULL DEFAULT 1,
        times_recalled INTEGER NOT NULL DEFAULT 0,
        source_session_id TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sov_memories_owner ON sov_memories(owner_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS sov_skills (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        trigger_hint TEXT NOT NULL DEFAULT '',
        system_directive TEXT NOT NULL,
        tools_json TEXT NOT NULL DEFAULT '[]',
        requires_approval INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        usage_count INTEGER NOT NULL DEFAULT 0,
        is_builtin INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(owner_id, slug)
      );
      CREATE INDEX IF NOT EXISTS idx_sov_skills_owner ON sov_skills(owner_id, status, usage_count DESC);

      CREATE TABLE IF NOT EXISTS sov_mcp_servers (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        auth_header_name TEXT NOT NULL DEFAULT 'Authorization',
        auth_secret_enc TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        tools_cache_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sov_mcp_owner ON sov_mcp_servers(owner_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS sov_approvals (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        call_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        args_json TEXT NOT NULL DEFAULT '{}',
        risk_level TEXT NOT NULL DEFAULT 'medium',
        reason TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        interaction_id TEXT,
        created_at INTEGER NOT NULL,
        resolved_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_sov_approvals_owner ON sov_approvals(owner_id, status, created_at DESC);
    `);
  }

  ensureStarterSkills(ownerId: string) {
    const existing = this.db
      .prepare('SELECT COUNT(*) AS c FROM sov_skills WHERE owner_id = ?')
      .get(ownerId) as { c: number };
    if (Number(existing?.c || 0) > 0) return;
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO sov_skills
      (id, owner_id, slug, name, description, trigger_hint, system_directive, tools_json, requires_approval, status, usage_count, is_builtin, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, 1, ?, ?)
    `);
    for (const s of STARTER_SKILLS) {
      stmt.run(
        makeId('skl'),
        ownerId,
        s.slug,
        s.name,
        s.description,
        s.triggerHint,
        s.systemDirective,
        JSON.stringify(s.tools),
        s.requiresApproval ? 1 : 0,
        now,
        now,
      );
    }
  }

  // ---------------- Sessions ----------------

  listSessions(ownerId: string, limit = 50): SovereignSession[] {
    const rows = this.db
      .prepare('SELECT * FROM sov_sessions WHERE owner_id = ? ORDER BY pinned DESC, updated_at DESC LIMIT ?')
      .all(ownerId, Math.max(1, Math.min(100, limit))) as any[];
    return rows.map((r) => this.rowToSession(r));
  }

  getSession(ownerId: string, sessionId: string): SovereignSession | null {
    const row = this.db
      .prepare('SELECT * FROM sov_sessions WHERE id = ? AND owner_id = ?')
      .get(sessionId, ownerId) as any;
    return row ? this.rowToSession(row) : null;
  }

  createSession(
    ownerId: string,
    opts?: { title?: string; mode?: SovereignMode; enginePref?: EnginePreference },
  ): SovereignSession {
    const now = Date.now();
    const id = makeId('ses');
    const title = (opts?.title || '新对话').trim().slice(0, 80) || '新对话';
    const mode: SovereignMode = opts?.mode || 'auto';
    const enginePref: EnginePreference = opts?.enginePref || 'auto';
    this.db
      .prepare(
        `INSERT INTO sov_sessions (id, owner_id, title, mode, engine_pref, previous_interaction_id, pinned, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, 0, ?, ?)`,
      )
      .run(id, ownerId, title, mode, enginePref, now, now);
    return this.getSession(ownerId, id)!;
  }

  updateSession(
    ownerId: string,
    sessionId: string,
    patch: {
      title?: string;
      mode?: SovereignMode;
      enginePref?: EnginePreference;
      previousInteractionId?: string | null;
      pinned?: boolean;
    },
  ): SovereignSession | null {
    const current = this.getSession(ownerId, sessionId);
    if (!current) return null;
    const nextTitle = patch.title !== undefined ? patch.title.trim().slice(0, 80) || current.title : current.title;
    const nextMode = patch.mode ?? current.mode;
    const nextEngine = patch.enginePref ?? current.enginePref;
    const nextPrevId =
      patch.previousInteractionId !== undefined ? patch.previousInteractionId : current.previousInteractionId;
    const nextPinned = patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : current.pinned ? 1 : 0;
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE sov_sessions
         SET title = ?, mode = ?, engine_pref = ?, previous_interaction_id = ?, pinned = ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`,
      )
      .run(nextTitle, nextMode, nextEngine, nextPrevId, nextPinned, now, sessionId, ownerId);
    return this.getSession(ownerId, sessionId);
  }

  deleteSession(ownerId: string, sessionId: string): boolean {
    const res = this.db.prepare('DELETE FROM sov_sessions WHERE id = ? AND owner_id = ?').run(sessionId, ownerId);
    return Number(res.changes) > 0;
  }

  private rowToSession(r: any): SovereignSession {
    return {
      id: String(r.id),
      ownerId: String(r.owner_id),
      title: String(r.title || '新对话'),
      mode: (r.mode as SovereignMode) || 'auto',
      enginePref: (r.engine_pref as EnginePreference) || 'auto',
      previousInteractionId: r.previous_interaction_id ? String(r.previous_interaction_id) : null,
      pinned: Number(r.pinned) === 1,
      createdAt: Number(r.created_at) || Date.now(),
      updatedAt: Number(r.updated_at) || Date.now(),
    };
  }

  // ---------------- Messages ----------------

  listMessages(ownerId: string, sessionId: string, limit = 120): SovereignMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM sov_messages WHERE session_id = ? AND owner_id = ? ORDER BY created_at ASC LIMIT ?')
      .all(sessionId, ownerId, Math.max(1, Math.min(300, limit))) as any[];
    return rows.map((r) => this.rowToMessage(r));
  }

  addMessage(input: {
    sessionId: string;
    ownerId: string;
    role: 'user' | 'assistant';
    content: string;
    thoughtSummary?: string;
    steps?: ExecutionStepRecord[];
    sources?: CitationSource[];
    artifactIds?: string[];
    pendingApproval?: PendingApprovalRecord | null;
    researchPlan?: ResearchPlan | null;
    routeMeta?: SovereignMessage['routeMeta'];
  }): SovereignMessage {
    const id = makeId('msg');
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO sov_messages
         (id, session_id, owner_id, role, content, thought_summary, steps_json, sources_json, artifact_ids_json, pending_approval_json, research_plan_json, route_meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.sessionId,
        input.ownerId,
        input.role,
        input.content,
        input.thoughtSummary || '',
        JSON.stringify(input.steps || []),
        JSON.stringify(input.sources || []),
        JSON.stringify(input.artifactIds || []),
        input.pendingApproval ? JSON.stringify(input.pendingApproval) : null,
        input.researchPlan ? JSON.stringify(input.researchPlan) : null,
        input.routeMeta ? JSON.stringify(input.routeMeta) : null,
        now,
      );
    this.db.prepare('UPDATE sov_sessions SET updated_at = ? WHERE id = ? AND owner_id = ?').run(
      now,
      input.sessionId,
      input.ownerId,
    );
    const row = this.db.prepare('SELECT * FROM sov_messages WHERE id = ? AND owner_id = ?').get(id, input.ownerId) as any;
    return this.rowToMessage(row);
  }

  updateMessage(
    ownerId: string,
    messageId: string,
    patch: Partial<{
      content: string;
      thoughtSummary: string;
      steps: ExecutionStepRecord[];
      sources: CitationSource[];
      artifactIds: string[];
      pendingApproval: PendingApprovalRecord | null;
      researchPlan: ResearchPlan | null;
      routeMeta: SovereignMessage['routeMeta'];
    }>,
  ): SovereignMessage | null {
    const row = this.db.prepare('SELECT * FROM sov_messages WHERE id = ? AND owner_id = ?').get(messageId, ownerId) as any;
    if (!row) return null;
    const cur = this.rowToMessage(row);
    const next = {
      content: patch.content !== undefined ? patch.content : cur.content,
      thoughtSummary: patch.thoughtSummary !== undefined ? patch.thoughtSummary : cur.thoughtSummary,
      steps: patch.steps !== undefined ? patch.steps : cur.steps,
      sources: patch.sources !== undefined ? patch.sources : cur.sources,
      artifactIds: patch.artifactIds !== undefined ? patch.artifactIds : cur.artifactIds,
      pendingApproval: patch.pendingApproval !== undefined ? patch.pendingApproval : cur.pendingApproval,
      researchPlan: patch.researchPlan !== undefined ? patch.researchPlan : cur.researchPlan,
      routeMeta: patch.routeMeta !== undefined ? patch.routeMeta : cur.routeMeta,
    };
    this.db
      .prepare(
        `UPDATE sov_messages
         SET content = ?, thought_summary = ?, steps_json = ?, sources_json = ?, artifact_ids_json = ?, pending_approval_json = ?, research_plan_json = ?, route_meta_json = ?
         WHERE id = ? AND owner_id = ?`,
      )
      .run(
        next.content,
        next.thoughtSummary,
        JSON.stringify(next.steps),
        JSON.stringify(next.sources),
        JSON.stringify(next.artifactIds),
        next.pendingApproval ? JSON.stringify(next.pendingApproval) : null,
        next.researchPlan ? JSON.stringify(next.researchPlan) : null,
        next.routeMeta ? JSON.stringify(next.routeMeta) : null,
        messageId,
        ownerId,
      );
    const updated = this.db.prepare('SELECT * FROM sov_messages WHERE id = ? AND owner_id = ?').get(messageId, ownerId) as any;
    return updated ? this.rowToMessage(updated) : null;
  }

  private rowToMessage(r: any): SovereignMessage {
    return {
      id: String(r.id),
      sessionId: String(r.session_id),
      ownerId: String(r.owner_id),
      role: r.role === 'user' ? 'user' : 'assistant',
      content: String(r.content || ''),
      thoughtSummary: String(r.thought_summary || ''),
      steps: safeJsonParse<ExecutionStepRecord[]>(r.steps_json, []),
      sources: safeJsonParse<CitationSource[]>(r.sources_json, []),
      artifactIds: safeJsonParse<string[]>(r.artifact_ids_json, []),
      pendingApproval: safeJsonParse<PendingApprovalRecord | null>(r.pending_approval_json, null),
      researchPlan: safeJsonParse<ResearchPlan | null>(r.research_plan_json, null),
      routeMeta: safeJsonParse<SovereignMessage['routeMeta']>(r.route_meta_json, null),
      createdAt: Number(r.created_at) || Date.now(),
    };
  }

  // ---------------- Artifacts ----------------

  createArtifact(input: {
    sessionId: string;
    ownerId: string;
    kind: ArtifactKind;
    title: string;
    language?: string;
    content: string;
    groupId?: string;
  }): SovereignArtifact {
    const id = makeId('art');
    const now = Date.now();
    const cleanTitle = input.title.trim().slice(0, 120) || '未命名产物';
    let groupId = (input.groupId || '').trim();
    let version = 1;
    if (groupId) {
      const latest = this.db
        .prepare('SELECT MAX(version) AS v FROM sov_artifacts WHERE owner_id = ? AND group_id = ?')
        .get(input.ownerId, groupId) as { v: number | null };
      version = Number(latest?.v || 0) + 1;
    } else {
      // Check if an artifact in the same session has identical title + kind -> version it automatically
      const sameTitle = this.db
        .prepare(
          'SELECT group_id, MAX(version) AS v FROM sov_artifacts WHERE owner_id = ? AND session_id = ? AND title = ? AND kind = ? GROUP BY group_id LIMIT 1',
        )
        .get(input.ownerId, input.sessionId, cleanTitle, input.kind) as { group_id: string; v: number } | undefined;
      if (sameTitle?.group_id) {
        groupId = sameTitle.group_id;
        version = Number(sameTitle.v || 0) + 1;
      } else {
        groupId = makeId('grp');
      }
    }
    this.db
      .prepare(
        `INSERT INTO sov_artifacts (id, session_id, owner_id, group_id, version, kind, title, language, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.sessionId,
        input.ownerId,
        groupId,
        version,
        input.kind,
        cleanTitle,
        (input.language || '').trim().slice(0, 32),
        input.content,
        now,
      );
    const row = this.db.prepare('SELECT * FROM sov_artifacts WHERE id = ? AND owner_id = ?').get(id, input.ownerId) as any;
    return this.rowToArtifact(row);
  }

  listArtifacts(ownerId: string, opts?: { sessionId?: string; limit?: number }): SovereignArtifact[] {
    const cap = Math.max(1, Math.min(120, opts?.limit ?? 60));
    const rows = opts?.sessionId
      ? (this.db
          .prepare('SELECT * FROM sov_artifacts WHERE owner_id = ? AND session_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(ownerId, opts.sessionId, cap) as any[])
      : (this.db
          .prepare('SELECT * FROM sov_artifacts WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(ownerId, cap) as any[]);
    return rows.map((r) => this.rowToArtifact(r));
  }

  getArtifact(ownerId: string, artifactId: string): SovereignArtifact | null {
    const row = this.db
      .prepare('SELECT * FROM sov_artifacts WHERE id = ? AND owner_id = ?')
      .get(artifactId, ownerId) as any;
    return row ? this.rowToArtifact(row) : null;
  }

  deleteArtifact(ownerId: string, artifactId: string): boolean {
    const res = this.db.prepare('DELETE FROM sov_artifacts WHERE id = ? AND owner_id = ?').run(artifactId, ownerId);
    return Number(res.changes) > 0;
  }

  private rowToArtifact(r: any): SovereignArtifact {
    return {
      id: String(r.id),
      sessionId: String(r.session_id),
      ownerId: String(r.owner_id),
      groupId: String(r.group_id),
      version: Number(r.version) || 1,
      kind: (r.kind as ArtifactKind) || 'code',
      title: String(r.title || '产物'),
      language: String(r.language || ''),
      content: String(r.content || ''),
      createdAt: Number(r.created_at) || Date.now(),
    };
  }

  // ---------------- Long-Term Memories ----------------

  listMemories(ownerId: string, opts?: { onlyEnabled?: boolean; limit?: number }): SovereignMemory[] {
    const cap = Math.max(1, Math.min(200, opts?.limit ?? 100));
    const rows = opts?.onlyEnabled
      ? (this.db
          .prepare('SELECT * FROM sov_memories WHERE owner_id = ? AND enabled = 1 ORDER BY updated_at DESC LIMIT ?')
          .all(ownerId, cap) as any[])
      : (this.db
          .prepare('SELECT * FROM sov_memories WHERE owner_id = ? ORDER BY updated_at DESC LIMIT ?')
          .all(ownerId, cap) as any[]);
    return rows.map((r) => this.rowToMemory(r));
  }

  recallMemories(ownerId: string, query: string, limit = 6): SovereignMemory[] {
    const all = this.listMemories(ownerId, { onlyEnabled: true, limit: 150 });
    if (all.length === 0) return [];
    const scored = all
      .map((m) => ({
        mem: m,
        score: overlapScore(`${m.summary} ${m.keywords}`, query) + (m.category === 'preference' ? 0.14 : 0),
      }))
      .filter((x) => x.score >= 0.08)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
    const chosen = scored.length > 0 ? scored.map((x) => x.mem) : all.filter((m) => m.category === 'preference').slice(0, 3);
    if (chosen.length > 0) {
      const stmt = this.db.prepare('UPDATE sov_memories SET times_recalled = times_recalled + 1 WHERE id = ? AND owner_id = ?');
      for (const m of chosen) stmt.run(m.id, ownerId);
    }
    return chosen;
  }

  upsertMemory(input: {
    ownerId: string;
    category: MemoryCategory;
    summary: string;
    keywords?: string;
    confidence?: number;
    sourceSessionId?: string;
  }): { record: SovereignMemory; created: boolean } {
    const clean = input.summary.trim().slice(0, 280);
    const existing = this.listMemories(input.ownerId, { limit: 150 });
    const dup = existing.find((m) => overlapScore(m.summary, clean) >= 0.72);
    const now = Date.now();
    if (dup) {
      this.db
        .prepare('UPDATE sov_memories SET summary = ?, keywords = ?, confidence = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
        .run(
          clean,
          (input.keywords || dup.keywords).slice(0, 160),
          Math.max(dup.confidence, input.confidence ?? 0.85),
          now,
          dup.id,
          input.ownerId,
        );
      const row = this.db.prepare('SELECT * FROM sov_memories WHERE id = ? AND owner_id = ?').get(dup.id, input.ownerId) as any;
      return { record: this.rowToMemory(row), created: false };
    }
    const id = makeId('mem');
    this.db
      .prepare(
        `INSERT INTO sov_memories (id, owner_id, category, summary, keywords, confidence, enabled, times_recalled, source_session_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`,
      )
      .run(
        id,
        input.ownerId,
        input.category,
        clean,
        (input.keywords || '').slice(0, 160),
        Math.max(0.2, Math.min(1, input.confidence ?? 0.85)),
        input.sourceSessionId || '',
        now,
        now,
      );
    const row = this.db.prepare('SELECT * FROM sov_memories WHERE id = ? AND owner_id = ?').get(id, input.ownerId) as any;
    return { record: this.rowToMemory(row), created: true };
  }

  updateMemory(
    ownerId: string,
    memoryId: string,
    patch: { summary?: string; category?: MemoryCategory; enabled?: boolean },
  ): SovereignMemory | null {
    const row = this.db.prepare('SELECT * FROM sov_memories WHERE id = ? AND owner_id = ?').get(memoryId, ownerId) as any;
    if (!row) return null;
    const cur = this.rowToMemory(row);
    const now = Date.now();
    this.db
      .prepare('UPDATE sov_memories SET summary = ?, category = ?, enabled = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
      .run(
        patch.summary !== undefined ? patch.summary.trim().slice(0, 280) || cur.summary : cur.summary,
        patch.category ?? cur.category,
        patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : cur.enabled ? 1 : 0,
        now,
        memoryId,
        ownerId,
      );
    const updated = this.db.prepare('SELECT * FROM sov_memories WHERE id = ? AND owner_id = ?').get(memoryId, ownerId) as any;
    return updated ? this.rowToMemory(updated) : null;
  }

  deleteMemory(ownerId: string, memoryId: string): boolean {
    const res = this.db.prepare('DELETE FROM sov_memories WHERE id = ? AND owner_id = ?').run(memoryId, ownerId);
    return Number(res.changes) > 0;
  }

  private rowToMemory(r: any): SovereignMemory {
    return {
      id: String(r.id),
      ownerId: String(r.owner_id),
      category: (r.category as MemoryCategory) || 'fact',
      summary: String(r.summary || ''),
      keywords: String(r.keywords || ''),
      confidence: Number(r.confidence) || 0.85,
      enabled: Number(r.enabled) === 1,
      timesRecalled: Number(r.times_recalled) || 0,
      sourceSessionId: String(r.source_session_id || ''),
      createdAt: Number(r.created_at) || Date.now(),
      updatedAt: Number(r.updated_at) || Date.now(),
    };
  }

  // ---------------- Self-Evolved Skills ----------------

  listSkills(ownerId: string): SovereignSkill[] {
    this.ensureStarterSkills(ownerId);
    const rows = this.db
      .prepare('SELECT * FROM sov_skills WHERE owner_id = ? ORDER BY status ASC, usage_count DESC, updated_at DESC')
      .all(ownerId) as any[];
    return rows.map((r) => this.rowToSkill(r));
  }

  upsertSkill(input: {
    ownerId: string;
    slug: string;
    name: string;
    description: string;
    triggerHint?: string;
    systemDirective: string;
    tools?: string[];
    requiresApproval?: boolean;
    status?: SkillStatus;
  }): SovereignSkill {
    this.ensureStarterSkills(input.ownerId);
    const cleanSlug =
      input.slug
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 32) || `skill-${Date.now().toString(36).slice(-4)}`;
    const now = Date.now();
    const existing = this.db
      .prepare('SELECT * FROM sov_skills WHERE owner_id = ? AND slug = ?')
      .get(input.ownerId, cleanSlug) as any;
    if (existing) {
      this.db
        .prepare(
          `UPDATE sov_skills
           SET name = ?, description = ?, trigger_hint = ?, system_directive = ?, tools_json = ?, requires_approval = ?, status = ?, updated_at = ?
           WHERE id = ? AND owner_id = ?`,
        )
        .run(
          input.name.trim().slice(0, 60),
          input.description.trim().slice(0, 220),
          (input.triggerHint || '').trim().slice(0, 140),
          input.systemDirective.trim().slice(0, 1600),
          JSON.stringify(input.tools || []),
          input.requiresApproval ? 1 : 0,
          input.status || existing.status,
          now,
          existing.id,
          input.ownerId,
        );
      const updated = this.db.prepare('SELECT * FROM sov_skills WHERE id = ? AND owner_id = ?').get(existing.id, input.ownerId) as any;
      return this.rowToSkill(updated);
    }
    const id = makeId('skl');
    this.db
      .prepare(
        `INSERT INTO sov_skills
         (id, owner_id, slug, name, description, trigger_hint, system_directive, tools_json, requires_approval, status, usage_count, is_builtin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
      )
      .run(
        id,
        input.ownerId,
        cleanSlug,
        input.name.trim().slice(0, 60),
        input.description.trim().slice(0, 220),
        (input.triggerHint || '').trim().slice(0, 140),
        input.systemDirective.trim().slice(0, 1600),
        JSON.stringify(input.tools || []),
        input.requiresApproval ? 1 : 0,
        input.status || 'active',
        now,
        now,
      );
    const row = this.db.prepare('SELECT * FROM sov_skills WHERE id = ? AND owner_id = ?').get(id, input.ownerId) as any;
    return this.rowToSkill(row);
  }

  updateSkillStatus(ownerId: string, skillId: string, status: SkillStatus): SovereignSkill | null {
    const res = this.db
      .prepare('UPDATE sov_skills SET status = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
      .run(status, Date.now(), skillId, ownerId);
    if (!Number(res.changes)) return null;
    const row = this.db.prepare('SELECT * FROM sov_skills WHERE id = ? AND owner_id = ?').get(skillId, ownerId) as any;
    return row ? this.rowToSkill(row) : null;
  }

  incrementSkillUsage(ownerId: string, skillId: string): void {
    this.db
      .prepare('UPDATE sov_skills SET usage_count = usage_count + 1, updated_at = ? WHERE id = ? AND owner_id = ?')
      .run(Date.now(), skillId, ownerId);
  }

  deleteSkill(ownerId: string, skillId: string): boolean {
    const res = this.db.prepare('DELETE FROM sov_skills WHERE id = ? AND owner_id = ?').run(skillId, ownerId);
    return Number(res.changes) > 0;
  }

  matchSkillsForPrompt(ownerId: string, prompt: string): SovereignSkill[] {
    const all = this.listSkills(ownerId).filter((s) => s.status === 'active');
    const explicit = prompt.match(/\/([a-z0-9_-]{2,32})/i);
    if (explicit) {
      const slug = explicit[1].toLowerCase();
      const hit = all.find((s) => s.slug === slug);
      if (hit) return [hit];
    }
    return all
      .map((s) => ({
        skill: s,
        score: overlapScore(`${s.name} ${s.description} ${s.triggerHint}`, prompt),
      }))
      .filter((x) => x.score >= 0.16)
      .sort((a, b) => b.score - a.score)
      .slice(0, 2)
      .map((x) => x.skill);
  }

  private rowToSkill(r: any): SovereignSkill {
    return {
      id: String(r.id),
      ownerId: String(r.owner_id),
      slug: String(r.slug),
      name: String(r.name),
      description: String(r.description),
      triggerHint: String(r.trigger_hint || ''),
      systemDirective: String(r.system_directive || ''),
      tools: safeJsonParse<string[]>(r.tools_json, []),
      requiresApproval: Number(r.requires_approval) === 1,
      status: (r.status as SkillStatus) || 'active',
      usageCount: Number(r.usage_count) || 0,
      isBuiltin: Number(r.is_builtin) === 1,
      createdAt: Number(r.created_at) || Date.now(),
      updatedAt: Number(r.updated_at) || Date.now(),
    };
  }

  // ---------------- External MCP Servers ----------------

  listMcpServers(ownerId: string): SovereignMcpServer[] {
    const rows = this.db
      .prepare('SELECT * FROM sov_mcp_servers WHERE owner_id = ? ORDER BY created_at DESC')
      .all(ownerId) as any[];
    return rows.map((r) => this.rowToMcp(r));
  }

  getMcpServerWithSecret(
    ownerId: string,
    serverId: string,
  ): (SovereignMcpServer & { authSecret: string }) | null {
    const row = this.db
      .prepare('SELECT * FROM sov_mcp_servers WHERE id = ? AND owner_id = ?')
      .get(serverId, ownerId) as any;
    if (!row) return null;
    let secret = '';
    if (row.auth_secret_enc) {
      try {
        secret = decryptSecret(String(row.auth_secret_enc));
      } catch {
        secret = '';
      }
    }
    return { ...this.rowToMcp(row), authSecret: secret };
  }

  createMcpServer(input: {
    ownerId: string;
    name: string;
    url: string;
    authHeaderName?: string;
    authSecret?: string;
    tools?: SovereignMcpServer['tools'];
  }): SovereignMcpServer {
    const id = makeId('mcp');
    const now = Date.now();
    const enc = input.authSecret?.trim() ? encryptSecret(input.authSecret.trim()) : '';
    this.db
      .prepare(
        `INSERT INTO sov_mcp_servers (id, owner_id, name, url, auth_header_name, auth_secret_enc, enabled, tools_cache_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        id,
        input.ownerId,
        input.name.trim().slice(0, 64),
        input.url.trim().slice(0, 400),
        (input.authHeaderName || 'Authorization').trim().slice(0, 48),
        enc,
        JSON.stringify(input.tools || []),
        now,
      );
    const row = this.db.prepare('SELECT * FROM sov_mcp_servers WHERE id = ? AND owner_id = ?').get(id, input.ownerId) as any;
    return this.rowToMcp(row);
  }

  updateMcpServer(
    ownerId: string,
    serverId: string,
    patch: { enabled?: boolean; tools?: SovereignMcpServer['tools'] },
  ): SovereignMcpServer | null {
    const row = this.db.prepare('SELECT * FROM sov_mcp_servers WHERE id = ? AND owner_id = ?').get(serverId, ownerId) as any;
    if (!row) return null;
    const enabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : Number(row.enabled);
    const toolsJson = patch.tools !== undefined ? JSON.stringify(patch.tools) : String(row.tools_cache_json || '[]');
    this.db
      .prepare('UPDATE sov_mcp_servers SET enabled = ?, tools_cache_json = ? WHERE id = ? AND owner_id = ?')
      .run(enabled, toolsJson, serverId, ownerId);
    const updated = this.db.prepare('SELECT * FROM sov_mcp_servers WHERE id = ? AND owner_id = ?').get(serverId, ownerId) as any;
    return updated ? this.rowToMcp(updated) : null;
  }

  deleteMcpServer(ownerId: string, serverId: string): boolean {
    const res = this.db.prepare('DELETE FROM sov_mcp_servers WHERE id = ? AND owner_id = ?').run(serverId, ownerId);
    return Number(res.changes) > 0;
  }

  private rowToMcp(r: any): SovereignMcpServer {
    return {
      id: String(r.id),
      ownerId: String(r.owner_id),
      name: String(r.name),
      url: String(r.url),
      authHeaderName: String(r.auth_header_name || 'Authorization'),
      hasAuthSecret: Boolean(r.auth_secret_enc),
      enabled: Number(r.enabled) === 1,
      tools: safeJsonParse<SovereignMcpServer['tools']>(r.tools_cache_json, []),
      createdAt: Number(r.created_at) || Date.now(),
    };
  }

  // ---------------- HITL Approvals ----------------

  createApproval(input: {
    ownerId: string;
    sessionId: string;
    messageId: string;
    callId: string;
    toolName: string;
    args: Record<string, unknown>;
    riskLevel: 'medium' | 'high';
    reason: string;
    interactionId: string | null;
  }): PendingApprovalRecord {
    const id = makeId('apr');
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO sov_approvals
         (id, owner_id, session_id, message_id, call_id, tool_name, args_json, risk_level, reason, status, interaction_id, created_at, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL)`,
      )
      .run(
        id,
        input.ownerId,
        input.sessionId,
        input.messageId,
        input.callId,
        input.toolName,
        JSON.stringify(input.args || {}),
        input.riskLevel,
        input.reason,
        input.interactionId,
        now,
      );
    return this.getApproval(input.ownerId, id)!;
  }

  getApproval(ownerId: string, approvalId: string): PendingApprovalRecord | null {
    const row = this.db
      .prepare('SELECT * FROM sov_approvals WHERE id = ? AND owner_id = ?')
      .get(approvalId, ownerId) as any;
    if (!row) return null;
    return {
      id: String(row.id),
      ownerId: String(row.owner_id),
      sessionId: String(row.session_id),
      messageId: String(row.message_id),
      callId: String(row.call_id),
      toolName: String(row.tool_name),
      args: safeJsonParse<Record<string, unknown>>(row.args_json, {}),
      riskLevel: row.risk_level === 'high' ? 'high' : 'medium',
      reason: String(row.reason || ''),
      status: (row.status as ApprovalStatus) || 'pending',
      interactionId: row.interaction_id ? String(row.interaction_id) : null,
      createdAt: Number(row.created_at) || Date.now(),
      resolvedAt: row.resolved_at ? Number(row.resolved_at) : null,
    };
  }

  resolveApproval(ownerId: string, approvalId: string, status: 'approved' | 'rejected'): PendingApprovalRecord | null {
    const now = Date.now();
    const res = this.db
      .prepare('UPDATE sov_approvals SET status = ?, resolved_at = ? WHERE id = ? AND owner_id = ? AND status = ?')
      .run(status, now, approvalId, ownerId, 'pending');
    if (!Number(res.changes)) return this.getApproval(ownerId, approvalId);
    return this.getApproval(ownerId, approvalId);
  }
}

export const sovereignDb = new SovereignAiDatabase();
