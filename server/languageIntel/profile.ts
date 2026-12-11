/**
 * ONE LANGUAGE INTELLIGENCE · profile.ts
 * 学习档案 CRUD + 技能分更新 + 常犯错误日志 + 学习事件流水。
 *
 * 隔离纪律：所有查询带 user_id（+ target_lang）过滤；调用方（routes.ts）须先完成
 * 登录鉴权，未登录一律拒绝。本文件不做鉴权，只做数据层。
 *
 * 函数签名：db 为可选尾参，缺省用 getLanguageDb() 单例；测试可传临时库。
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  getLanguageDb,
  newLangId,
  nowIso,
  emptySkillScores,
  SKILL_KEYS,
  type InternalLevel,
  type LangErrorLogRow,
  type LangLearnerProfileRow,
  type LangStudyEventRow,
  type SkillScores,
} from './db.ts';

/* ---------------- 档案类型（解析后形态） ---------------- */

export interface LearnerProfile {
  userId: string;
  targetLang: string;
  nativeLang: string;
  goal: string;
  internalLevel: InternalLevel;
  skillScores: SkillScores;
  mastered: string[];
  weakPoints: string[];
  createdAt: string;
  updatedAt: string;
}

function parseSkillScores(raw: string): SkillScores {
  const base = emptySkillScores();
  try {
    const obj = JSON.parse(raw || '{}');
    if (obj && typeof obj === 'object') {
      for (const key of SKILL_KEYS) {
        const v = Number((obj as Record<string, unknown>)[key]);
        if (Number.isFinite(v)) base[key] = clampScore(v);
      }
    }
  } catch {
    // 坏 JSON 按全 0 处理，不抛错
  }
  return base;
}

function parseStringArray(raw: string): string[] {
  try {
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) ? arr.map((x) => String(x)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function clampScore(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)));
}

function rowToProfile(row: LangLearnerProfileRow): LearnerProfile {
  return {
    userId: row.user_id,
    targetLang: row.target_lang,
    nativeLang: row.native_lang,
    goal: row.goal,
    internalLevel: (['A1', 'A2', 'B1', 'B2', 'C1'].includes(row.internal_level) ? row.internal_level : 'A1') as InternalLevel,
    skillScores: parseSkillScores(row.skill_scores_json),
    mastered: parseStringArray(row.mastered_json),
    weakPoints: parseStringArray(row.weak_points_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/* ---------------- 学习档案 CRUD ---------------- */

export interface CreateProfileOptions {
  nativeLang?: string;
  goal?: string;
  internalLevel?: InternalLevel;
}

/* ---------------- 游客主体 ---------------- */

/** 游客主体 id 前缀（guest:<ip>）：游客可用 AI 功能，但不写任何档案。 */
export function isGuestSubject(userId: string | null | undefined): boolean {
  return typeof userId === 'string' && userId.startsWith('guest:');
}

/** 游客默认档案（内存对象，不落库）：母语 zh、内部分级 A1、技能分全 0。 */
function defaultGuestProfile(userId: string, targetLang: string): LearnerProfile {
  return rowToProfile({
    user_id: userId,
    target_lang: targetLang,
    native_lang: 'zh',
    goal: '',
    internal_level: 'A1',
    skill_scores_json: JSON.stringify(emptySkillScores()),
    mastered_json: '[]',
    weak_points_json: '[]',
    created_at: nowIso(),
    updated_at: nowIso(),
  });
}

/** 取档案；不存在则按默认（母语 zh、内部分级 A1、技能分全 0）创建后返回。 */
export function getOrCreateProfile(
  userId: string,
  targetLang: string,
  opts: CreateProfileOptions = {},
  db: DatabaseSync = getLanguageDb(),
): LearnerProfile {
  // 2026-12-11 AI 全开放：游客不写档案，返回内存默认档案，不 INSERT。
  if (isGuestSubject(userId)) return defaultGuestProfile(userId, targetLang);
  const existing = db
    .prepare('SELECT * FROM lang_learner_profile WHERE user_id = ? AND target_lang = ?')
    .get(userId, targetLang) as LangLearnerProfileRow | undefined;
  if (existing) return rowToProfile(existing);

  const now = nowIso();
  const row: LangLearnerProfileRow = {
    user_id: userId,
    target_lang: targetLang,
    native_lang: (opts.nativeLang || 'zh').slice(0, 16),
    goal: (opts.goal || '').slice(0, 200),
    internal_level: opts.internalLevel || 'A1',
    skill_scores_json: JSON.stringify(emptySkillScores()),
    mastered_json: '[]',
    weak_points_json: '[]',
    created_at: now,
    updated_at: now,
  };
  db.prepare(
    `INSERT INTO lang_learner_profile
     (user_id, target_lang, native_lang, goal, internal_level, skill_scores_json, mastered_json, weak_points_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.user_id, row.target_lang, row.native_lang, row.goal, row.internal_level,
    row.skill_scores_json, row.mastered_json, row.weak_points_json, row.created_at, row.updated_at,
  );
  return rowToProfile(row);
}

/** 只读档案（不存在返回 null，不自动创建）。 */
export function getProfile(
  userId: string,
  targetLang: string,
  db: DatabaseSync = getLanguageDb(),
): LearnerProfile | null {
  const row = db
    .prepare('SELECT * FROM lang_learner_profile WHERE user_id = ? AND target_lang = ?')
    .get(userId, targetLang) as LangLearnerProfileRow | undefined;
  return row ? rowToProfile(row) : null;
}

export interface UpdateProfilePatch {
  nativeLang?: string;
  goal?: string;
  internalLevel?: InternalLevel;
  mastered?: string[];
  weakPoints?: string[];
}

/** 更新档案（部分更新；不存在则先按默认创建再更新）。返回更新后的档案。 */
export function updateProfile(
  userId: string,
  targetLang: string,
  patch: UpdateProfilePatch,
  db: DatabaseSync = getLanguageDb(),
): LearnerProfile {
  const cur = getOrCreateProfile(userId, targetLang, {}, db);
  const next: LearnerProfile = {
    ...cur,
    nativeLang: patch.nativeLang !== undefined ? String(patch.nativeLang).slice(0, 16) : cur.nativeLang,
    goal: patch.goal !== undefined ? String(patch.goal).slice(0, 200) : cur.goal,
    internalLevel: patch.internalLevel !== undefined ? patch.internalLevel : cur.internalLevel,
    mastered: patch.mastered !== undefined ? patch.mastered.map(String).slice(0, 200) : cur.mastered,
    weakPoints: patch.weakPoints !== undefined ? patch.weakPoints.map(String).slice(0, 200) : cur.weakPoints,
    updatedAt: nowIso(),
  };
  // 2026-12-11 AI 全开放：游客不写档案，只返回合并后的档案，不 UPDATE。
  if (isGuestSubject(userId)) return next;
  db.prepare(
    `UPDATE lang_learner_profile
     SET native_lang = ?, goal = ?, internal_level = ?, mastered_json = ?, weak_points_json = ?, updated_at = ?
     WHERE user_id = ? AND target_lang = ?`,
  ).run(
    next.nativeLang, next.goal, next.internalLevel,
    JSON.stringify(next.mastered), JSON.stringify(next.weakPoints), next.updatedAt,
    userId, targetLang,
  );
  return next;
}

/**
 * 技能分部分更新：只改传入的技能键（0-100 钳制），其余保持不变。
 * 档案不存在时先创建。返回更新后的完整技能分。
 */
export function updateSkillScores(
  userId: string,
  targetLang: string,
  partial: Partial<SkillScores>,
  db: DatabaseSync = getLanguageDb(),
): SkillScores {
  const cur = getOrCreateProfile(userId, targetLang, {}, db);
  const next: SkillScores = { ...cur.skillScores };
  for (const key of SKILL_KEYS) {
    const v = partial[key];
    if (v !== undefined && Number.isFinite(Number(v))) next[key] = clampScore(Number(v));
  }
  // 2026-12-11 AI 全开放：游客不写档案，只返回合并后的分数，不 UPDATE。
  if (isGuestSubject(userId)) return next;
  db.prepare(
    'UPDATE lang_learner_profile SET skill_scores_json = ?, updated_at = ? WHERE user_id = ? AND target_lang = ?',
  ).run(JSON.stringify(next), nowIso(), userId, targetLang);
  return next;
}

/* ---------------- 常犯错误日志 ---------------- */

export interface LogErrorInput {
  skill: string; // listening / speaking / reading / writing / vocabulary / grammar / pronunciation
  original: string;
  corrected: string;
  explanation?: string;
  category?: string; // 如 verb_conjugation / word_order / article / pronunciation / spelling / other
}

/** 对象参数形态（跨路线调用兼容：teacher/speaking 等以单对象调用）。 */
export interface LogErrorObjectInput extends LogErrorInput {
  userId: string;
  targetLang: string;
}

/** 记一条错误（纠错结果落库，供间隔复习与教师讲解读取）。支持位置参数与单对象两种调用形态。 */
export function logError(
  userId: string,
  targetLang: string,
  input: LogErrorInput,
  db?: DatabaseSync,
): LangErrorLogRow;
export function logError(input: LogErrorObjectInput, db?: DatabaseSync): LangErrorLogRow;
export function logError(
  a: string | LogErrorObjectInput,
  b?: string | DatabaseSync,
  c?: LogErrorInput | DatabaseSync,
  d?: DatabaseSync,
): LangErrorLogRow {
  let userId: string;
  let targetLang: string;
  let input: LogErrorInput;
  let db: DatabaseSync;
  if (typeof a === 'object') {
    userId = a.userId;
    targetLang = a.targetLang;
    input = a;
    db = (b as DatabaseSync | undefined) ?? getLanguageDb();
  } else {
    userId = a;
    targetLang = b as string;
    input = c as LogErrorInput;
    db = d ?? getLanguageDb();
  }
  const row: LangErrorLogRow = {
    id: newLangId('err'),
    user_id: userId,
    target_lang: targetLang,
    skill: String(input.skill || '').slice(0, 32),
    original: String(input.original || '').slice(0, 1000),
    corrected: String(input.corrected || '').slice(0, 1000),
    explanation: String(input.explanation || '').slice(0, 1000),
    category: String(input.category || 'other').slice(0, 64),
    occurred_at: nowIso(),
    resolved: 0,
  };
  // 2026-12-11 AI 全开放：游客不写档案，只返回行对象，不 INSERT。
  if (isGuestSubject(userId)) return row;
  db.prepare(
    `INSERT INTO lang_error_log
     (id, user_id, target_lang, skill, original, corrected, explanation, category, occurred_at, resolved)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(row.id, row.user_id, row.target_lang, row.skill, row.original, row.corrected, row.explanation, row.category, row.occurred_at, row.resolved);
  return row;
}

export interface FrequentErrorGroup {
  category: string;
  count: number;
  lastOccurredAt: string;
  /** 该类别最近的几条示例（原句/改正/讲解）。 */
  examples: Array<{ original: string; corrected: string; explanation: string; occurredAt: string }>;
}

/** 常犯错误按 category 聚合（次数降序），每类带最近示例。只统计未解决（resolved=0）。 */
export function listFrequentErrors(
  userId: string,
  targetLang: string,
  limit: number = 10,
  db: DatabaseSync = getLanguageDb(),
): FrequentErrorGroup[] {
  const groups = db
    .prepare(
      `SELECT category, COUNT(*) AS cnt, MAX(occurred_at) AS last_at
       FROM lang_error_log
       WHERE user_id = ? AND target_lang = ? AND resolved = 0
       GROUP BY category
       ORDER BY cnt DESC, last_at DESC
       LIMIT ?`,
    )
    .all(userId, targetLang, Math.max(1, Math.min(50, Math.floor(limit) || 10))) as Array<{
      category: string; cnt: number; last_at: string;
    }>;
  return groups.map((g) => {
    const examples = db
      .prepare(
        `SELECT original, corrected, explanation, occurred_at FROM lang_error_log
         WHERE user_id = ? AND target_lang = ? AND category = ? AND resolved = 0
         ORDER BY occurred_at DESC LIMIT 3`,
      )
      .all(userId, targetLang, g.category) as Array<{
        original: string; corrected: string; explanation: string; occurred_at: string;
      }>;
    return {
      category: g.category,
      count: Number(g.cnt) || 0,
      lastOccurredAt: g.last_at,
      examples: examples.map((e) => ({
        original: e.original,
        corrected: e.corrected,
        explanation: e.explanation,
        occurredAt: e.occurred_at,
      })),
    };
  });
}

/** 标记某类别错误为已解决（用户已掌握该类错误时调用）。返回受影响行数。 */
export function resolveErrorsByCategory(
  userId: string,
  targetLang: string,
  category: string,
  db: DatabaseSync = getLanguageDb(),
): number {
  const res = db
    .prepare('UPDATE lang_error_log SET resolved = 1 WHERE user_id = ? AND target_lang = ? AND category = ? AND resolved = 0')
    .run(userId, targetLang, category);
  return Number(res.changes) || 0;
}

/* ---------------- 学习事件流水 ---------------- */

/** 对象参数形态（跨路线调用兼容：teacher/speaking/listening 等以单对象调用，refId 可省）。 */
export interface LogStudyEventObjectInput {
  userId: string;
  targetLang: string;
  kind: string;
  refId?: string;
  summary: string;
}

/** 记一条学习事件（统一流水，AI 中心与进步报告的查询入口）。支持位置参数与单对象两种调用形态。 */
export function logStudyEvent(
  userId: string,
  targetLang: string,
  kind: string,
  refId: string,
  summary: string,
  db?: DatabaseSync,
): LangStudyEventRow;
export function logStudyEvent(input: LogStudyEventObjectInput, db?: DatabaseSync): LangStudyEventRow;
export function logStudyEvent(
  a: string | LogStudyEventObjectInput,
  b?: string | DatabaseSync,
  c?: string,
  d?: string,
  e?: string,
  f?: DatabaseSync,
): LangStudyEventRow {
  let userId: string;
  let targetLang: string;
  let kind: string;
  let refId: string;
  let summary: string;
  let db: DatabaseSync;
  if (typeof a === 'object') {
    userId = a.userId;
    targetLang = a.targetLang;
    kind = a.kind;
    refId = a.refId || '';
    summary = a.summary;
    db = (b as DatabaseSync | undefined) ?? getLanguageDb();
  } else {
    userId = a;
    targetLang = b as string;
    kind = c as string;
    refId = d as string;
    summary = e as string;
    db = f ?? getLanguageDb();
  }
  const row: LangStudyEventRow = {
    id: newLangId('evt'),
    user_id: userId,
    target_lang: targetLang,
    kind: String(kind || '').slice(0, 64),
    ref_id: String(refId || '').slice(0, 128),
    summary: String(summary || '').slice(0, 500),
    created_at: nowIso(),
  };
  // 2026-12-11 AI 全开放：游客不写档案，只返回行对象，不 INSERT。
  if (isGuestSubject(userId)) return row;
  db.prepare(
    'INSERT INTO lang_study_event (id, user_id, target_lang, kind, ref_id, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(row.id, row.user_id, row.target_lang, row.kind, row.ref_id, row.summary, row.created_at);
  return row;
}

export interface ListStudyEventsOptions {
  kind?: string;
  /** 只取该 ISO 时间之后的事件。 */
  since?: string;
  limit?: number;
}

/** 查询学习事件（时间倒序）。 */
export function listStudyEvents(
  userId: string,
  targetLang: string,
  opts: ListStudyEventsOptions = {},
  db: DatabaseSync = getLanguageDb(),
): LangStudyEventRow[] {
  const clauses = ['user_id = ?', 'target_lang = ?'];
  const params: Array<string | number> = [userId, targetLang];
  if (opts.kind) {
    clauses.push('kind = ?');
    params.push(String(opts.kind).slice(0, 64));
  }
  if (opts.since) {
    clauses.push('created_at >= ?');
    params.push(String(opts.since));
  }
  const limit = Math.max(1, Math.min(500, Math.floor(opts.limit || 100)));
  return db
    .prepare(
      `SELECT * FROM lang_study_event WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`,
    )
    .all(...params, limit) as unknown as LangStudyEventRow[];
}
