/**
 * ONE LANGUAGE INTELLIGENCE · 服务端核心 db.ts
 * 职责：language.db 连接 + 建表（architecture.md 全部 13 张表）+ 类型导出 + 开关判定。
 *
 * 口径与现有仓库一致：
 * - 用 node:sqlite 的 DatabaseSync（同 server/libraryIntel/db.ts、server/oneAi/db.ts），零新依赖。
 * - 数据库文件：EARTH_ONE_LANGUAGE_DB_FILE 环境变量优先，否则
 *   <EARTH_ONE_DATA_DIR 或 ./server_data>/language.db。
 * - 开关 ONE_LANGUAGE_INTEL 走 server/ai/oneAiSwitches.ts 的 isOneAiSwitchOn：
 *   未登记默认关、env=1 开、env=0 关回滚（apply 阶段在 SWITCH_DEFAULTS 登记 false）。
 * - 所有业务表带 user_id，查询层强制带 user_id 过滤（见 profile.ts 等），未登录由路由层拒绝。
 */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';

/* ---------------- 开关与路径 ---------------- */

/** 总开关：ONE_LANGUAGE_INTEL，默认关（env=1 开、env=0 关回滚）。 */
export function isLanguageIntelEnabled(): boolean {
  return isOneAiSwitchOn('ONE_LANGUAGE_INTEL');
}

const DATA_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
export const LANGUAGE_DB_PATH =
  process.env.EARTH_ONE_LANGUAGE_DB_FILE || path.join(DATA_DIR, 'language.db');

/* ---------------- 类型导出（与 architecture.md 表清单一一对应） ---------------- */

/** 内部分级（学习参考分级，不是官方考试成绩）。 */
export type InternalLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1';

/** 七项技能分，0-100。 */
export interface SkillScores {
  listening: number;
  speaking: number;
  reading: number;
  writing: number;
  vocabulary: number;
  grammar: number;
  pronunciation: number;
}

export const SKILL_KEYS: Array<keyof SkillScores> = [
  'listening',
  'speaking',
  'reading',
  'writing',
  'vocabulary',
  'grammar',
  'pronunciation',
];

export function emptySkillScores(): SkillScores {
  return { listening: 0, speaking: 0, reading: 0, writing: 0, vocabulary: 0, grammar: 0, pronunciation: 0 };
}

/** 词汇卡掌握状态（见 srs.ts masteryStateOf）。 */
export type MasteryState = 'new' | 'learning' | 'mastered' | 'forgetting' | 'error_prone' | 'stale';

export interface LangLearnerProfileRow {
  user_id: string;
  target_lang: string;
  native_lang: string;
  goal: string;
  internal_level: string;
  skill_scores_json: string;
  mastered_json: string;
  weak_points_json: string;
  created_at: string;
  updated_at: string;
}

export interface LangLearningPathRow {
  id: string;
  user_id: string;
  target_lang: string;
  goal: string;
  internal_level: string;
  stages_json: string;
  status: string; // active / archived
  created_at: string;
  updated_at: string;
}

export interface LangDailyTaskRow {
  id: string;
  user_id: string;
  path_id: string;
  task_date: string; // YYYY-MM-DD
  kind: string; // listening / speaking / reading / writing / vocabulary / grammar / pronunciation / review
  title: string;
  payload_json: string;
  status: string; // pending / done / skipped
  result_json: string;
  created_at: string;
  done_at: string | null;
}

export interface LangVocabCardRow {
  id: string;
  user_id: string;
  target_lang: string;
  word: string;
  pos: string;
  definition: string;
  pronunciation: string;
  examples_json: string;
  synonyms_json: string;
  antonyms_json: string;
  root: string;
  forms_json: string;
  collocations_json: string;
  repetitions: number;
  interval_days: number;
  ease_factor: number;
  due_at: string;
  mastery_state: MasteryState;
  correct_count: number;
  wrong_count: number;
  last_reviewed_at: string | null;
  created_at: string;
  /** FSRS 状态 JSON（v2 增量列，见 fsrs.ts）；空串 = 尚未迁移，走 SM-2 转换。 */
  fsrs_json?: string;
  /** 当前调度器：'sm2' | 'fsrs'（v2 增量列）。 */
  scheduler?: string;
}

export interface LangErrorLogRow {
  id: string;
  user_id: string;
  target_lang: string;
  skill: string;
  original: string;
  corrected: string;
  explanation: string;
  category: string;
  occurred_at: string;
  resolved: number; // 0 未解决 / 1 已解决
  /** FSRS 状态 JSON（v2 增量列，错题复习调度用，见 reviewQueue.ts）。 */
  fsrs_json?: string;
  /** 错题下次复习到期时间（v2 增量列）；NULL = 尚未排期，未解决时视为立即到期。 */
  due_at?: string | null;
}

export interface LangWritingRecordRow {
  id: string;
  user_id: string;
  target_lang: string;
  kind: string;
  original_text: string;
  revised_text: string;
  feedback_json: string;
  score_json: string;
  created_at: string;
}

export interface LangListeningSessionRow {
  id: string;
  user_id: string;
  target_lang: string;
  material_id: string;
  dictation_json: string;
  score: number | null;
  errors_json: string;
  created_at: string;
}

export interface LangListeningMaterialRow {
  id: string;
  user_id: string;
  target_lang: string;
  level: string;
  kind: string;
  title: string;
  sentences_json: string;
  source: string;
  created_at: string;
}

export interface LangSpeakingReportRow {
  id: string;
  user_id: string;
  target_lang: string;
  scenario: string;
  transcript_json: string;
  report_json: string;
  created_at: string;
}

export interface LangPronunciationRecordRow {
  id: string;
  user_id: string;
  target_lang: string;
  target_text: string;
  recognized_text: string;
  match_score: number | null; // 识别匹配度（非音素级发音分，诚实标注）
  feedback_json: string;
  created_at: string;
}

export type AssessmentKind = 'placement' | 'stage' | 'single' | 'comprehensive' | 'mock';

export interface LangAssessmentRecordRow {
  id: string;
  user_id: string;
  target_lang: string;
  kind: AssessmentKind;
  skill_scores_json: string;
  detail_json: string;
  created_at: string;
}

export interface LangGrammarProgressRow {
  user_id: string;
  target_lang: string;
  topic_id: string;
  status: string; // not_started / learning / mastered
  score: number | null;
  updated_at: string;
}

export interface LangStudyEventRow {
  id: string;
  user_id: string;
  target_lang: string;
  kind: string;
  ref_id: string;
  summary: string;
  created_at: string;
}

/* ---------------- ID 与时间工具 ---------------- */

export function newLangId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(9).toString('hex')}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** 今天日期（YYYY-MM-DD，本地时区）。 */
export function todayStr(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/* ---------------- 连接单例 ---------------- */

let dbSingleton: DatabaseSync | null = null;

/**
 * 打开（或复用）language.db 连接并完成建表。
 * customPath 供测试脚本传临时库路径（真实临时 DB，非 mock）；传 customPath 时不覆盖单例。
 */
export function getLanguageDb(customPath?: string): DatabaseSync {
  if (dbSingleton && !customPath) return dbSingleton;

  const finalPath = customPath || LANGUAGE_DB_PATH;
  const dir = path.dirname(finalPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const db = new DatabaseSync(finalPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  initTables(db);
  migrate(db);

  if (!customPath) dbSingleton = db;
  return db;
}

/** 关闭单例（测试收尾/进程退出用）。 */
export function closeLanguageDb(): void {
  try {
    dbSingleton?.close();
  } catch {
    // 已关闭则忽略
  }
  dbSingleton = null;
}

/* ---------------- 建表（architecture.md 13 张表） ---------------- */

const SCHEMA_VERSION = 2;

function initTables(db: DatabaseSync): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS lang_schema_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lang_learner_profile (
  user_id TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  native_lang TEXT NOT NULL DEFAULT 'zh',
  goal TEXT NOT NULL DEFAULT '',
  internal_level TEXT NOT NULL DEFAULT 'A1',
  skill_scores_json TEXT NOT NULL DEFAULT '{}',
  mastered_json TEXT NOT NULL DEFAULT '[]',
  weak_points_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, target_lang)
);

CREATE TABLE IF NOT EXISTS lang_learning_path (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  goal TEXT NOT NULL DEFAULT '',
  internal_level TEXT NOT NULL DEFAULT 'A1',
  stages_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lang_path_user ON lang_learning_path(user_id, target_lang, status);

CREATE TABLE IF NOT EXISTS lang_daily_task (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  path_id TEXT NOT NULL DEFAULT '',
  task_date TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','skipped')),
  result_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  done_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_lang_task_user_date ON lang_daily_task(user_id, task_date, status);

CREATE TABLE IF NOT EXISTS lang_vocab_card (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  word TEXT NOT NULL,
  pos TEXT NOT NULL DEFAULT '',
  definition TEXT NOT NULL DEFAULT '',
  pronunciation TEXT NOT NULL DEFAULT '',
  examples_json TEXT NOT NULL DEFAULT '[]',
  synonyms_json TEXT NOT NULL DEFAULT '[]',
  antonyms_json TEXT NOT NULL DEFAULT '[]',
  root TEXT NOT NULL DEFAULT '',
  forms_json TEXT NOT NULL DEFAULT '[]',
  collocations_json TEXT NOT NULL DEFAULT '[]',
  repetitions INTEGER NOT NULL DEFAULT 0,
  interval_days REAL NOT NULL DEFAULT 0,
  ease_factor REAL NOT NULL DEFAULT 2.5,
  due_at TEXT NOT NULL,
  mastery_state TEXT NOT NULL DEFAULT 'new'
    CHECK (mastery_state IN ('new','learning','mastered','forgetting','error_prone','stale')),
  correct_count INTEGER NOT NULL DEFAULT 0,
  wrong_count INTEGER NOT NULL DEFAULT 0,
  last_reviewed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lang_vocab_due ON lang_vocab_card(user_id, target_lang, due_at);
CREATE INDEX IF NOT EXISTS idx_lang_vocab_word ON lang_vocab_card(user_id, target_lang, word);

CREATE TABLE IF NOT EXISTS lang_error_log (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  skill TEXT NOT NULL DEFAULT '',
  original TEXT NOT NULL DEFAULT '',
  corrected TEXT NOT NULL DEFAULT '',
  explanation TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'other',
  occurred_at TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_lang_error_user ON lang_error_log(user_id, target_lang, occurred_at);
CREATE INDEX IF NOT EXISTS idx_lang_error_cat ON lang_error_log(user_id, target_lang, category);

CREATE TABLE IF NOT EXISTS lang_writing_record (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT '',
  original_text TEXT NOT NULL DEFAULT '',
  revised_text TEXT NOT NULL DEFAULT '',
  feedback_json TEXT NOT NULL DEFAULT '{}',
  score_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lang_writing_user ON lang_writing_record(user_id, target_lang, created_at);

CREATE TABLE IF NOT EXISTS lang_listening_session (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  material_id TEXT NOT NULL DEFAULT '',
  dictation_json TEXT NOT NULL DEFAULT '{}',
  score REAL,
  errors_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lang_listen_sess_user ON lang_listening_session(user_id, target_lang, created_at);

CREATE TABLE IF NOT EXISTS lang_listening_material (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'A1',
  kind TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  sentences_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'ai',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lang_listen_mat_user ON lang_listening_material(user_id, target_lang, level);

CREATE TABLE IF NOT EXISTS lang_speaking_report (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  scenario TEXT NOT NULL DEFAULT '',
  transcript_json TEXT NOT NULL DEFAULT '[]',
  report_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lang_speaking_user ON lang_speaking_report(user_id, target_lang, created_at);

CREATE TABLE IF NOT EXISTS lang_pronunciation_record (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  target_text TEXT NOT NULL DEFAULT '',
  recognized_text TEXT NOT NULL DEFAULT '',
  match_score REAL,
  feedback_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lang_pron_user ON lang_pronunciation_record(user_id, target_lang, created_at);

CREATE TABLE IF NOT EXISTS lang_assessment_record (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'single'
    CHECK (kind IN ('placement','stage','single','comprehensive','mock')),
  skill_scores_json TEXT NOT NULL DEFAULT '{}',
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lang_assess_user ON lang_assessment_record(user_id, target_lang, created_at);

CREATE TABLE IF NOT EXISTS lang_grammar_progress (
  user_id TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_started'
    CHECK (status IN ('not_started','learning','mastered')),
  score REAL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, target_lang, topic_id)
);

CREATE TABLE IF NOT EXISTS lang_study_event (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT '',
  ref_id TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lang_event_user ON lang_study_event(user_id, target_lang, created_at);

CREATE TABLE IF NOT EXISTS lang_library_practice_pack (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  source_book_id TEXT NOT NULL,
  book_title TEXT NOT NULL DEFAULT '',
  chapter_id TEXT NOT NULL DEFAULT '',
  chapter_title TEXT NOT NULL DEFAULT '',
  pack_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, target_lang, source_book_id, chapter_id)
);
CREATE INDEX IF NOT EXISTS idx_lang_library_pack_user
  ON lang_library_practice_pack(user_id, target_lang, updated_at);

`);
}

/* ---------------- 迁移（只加不删，幂等） ---------------- */

/** 表是否已有某列（增量迁移幂等判定用）。 */
function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((r) => r.name === column);
}

function migrate(db: DatabaseSync): void {
  const row = db
    .prepare("SELECT value FROM lang_schema_meta WHERE key = 'schema_version'")
    .get() as { value?: string } | undefined;
  const current = row?.value ? Number(row.value) : 0;
  if (current < 2) {
    // v2（Round 1B）：FSRS 调度增量列，只加列不改旧列、不删数据。
    // - lang_vocab_card.fsrs_json / scheduler：生词卡 FSRS 状态与当前调度器；
    // - lang_error_log.fsrs_json / due_at：错题 FSRS 复习排期。
    // 旧卡 fsrs_json 为空串，首次复习时由 fsrsFromSm2 近似转换（保留 due_at）。
    if (!hasColumn(db, 'lang_vocab_card', 'fsrs_json')) {
      db.exec("ALTER TABLE lang_vocab_card ADD COLUMN fsrs_json TEXT NOT NULL DEFAULT ''");
    }
    if (!hasColumn(db, 'lang_vocab_card', 'scheduler')) {
      db.exec("ALTER TABLE lang_vocab_card ADD COLUMN scheduler TEXT NOT NULL DEFAULT 'sm2'");
    }
    if (!hasColumn(db, 'lang_error_log', 'fsrs_json')) {
      db.exec("ALTER TABLE lang_error_log ADD COLUMN fsrs_json TEXT NOT NULL DEFAULT ''");
    }
    if (!hasColumn(db, 'lang_error_log', 'due_at')) {
      db.exec('ALTER TABLE lang_error_log ADD COLUMN due_at TEXT');
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_lang_error_due ON lang_error_log(user_id, target_lang, resolved, due_at)');
    db.prepare(
      "INSERT INTO lang_schema_meta(key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(String(SCHEMA_VERSION));
  }
}


export interface LangLibraryPracticePackRecord {
  id: string;
  sourceBookId: string;
  bookTitle: string;
  chapterId: string | null;
  chapterTitle: string;
  targetLang: string;
  createdAt: string;
  updatedAt: string;
  pack: Record<string, unknown>;
}

/** Upsert the latest derived study pack for one learner/book/chapter/language. */
export function upsertLibraryPracticePack(
  db: DatabaseSync,
  input: {
    userId: string;
    targetLang: string;
    sourceBookId: string;
    bookTitle: string;
    chapterId?: string | null;
    chapterTitle?: string;
    pack: Record<string, unknown>;
  },
): { id: string; createdAt: string; updatedAt: string } {
  const userId = String(input.userId || '').trim();
  const targetLang = String(input.targetLang || '').trim().toLowerCase();
  const sourceBookId = String(input.sourceBookId || '').trim().slice(0, 160);
  const chapterId = String(input.chapterId || '').trim();
  const bookTitle = String(input.bookTitle || '').trim().slice(0, 240);
  if (!userId || !targetLang || !sourceBookId || !bookTitle) {
    throw new TypeError('userId, targetLang, sourceBookId and bookTitle are required');
  }
  const now = new Date().toISOString();
  const existing = db.prepare(
    'SELECT id, created_at FROM lang_library_practice_pack WHERE user_id = ? AND target_lang = ? AND source_book_id = ? AND chapter_id = ?',
  ).get(userId, targetLang, sourceBookId, chapterId) as { id: string; created_at: string } | undefined;
  const id = existing?.id || `lpack_${crypto.randomUUID()}`;
  db.prepare(`
    INSERT INTO lang_library_practice_pack
      (id, user_id, target_lang, source_book_id, book_title, chapter_id, chapter_title, pack_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, target_lang, source_book_id, chapter_id) DO UPDATE SET
      book_title = excluded.book_title,
      chapter_title = excluded.chapter_title,
      pack_json = excluded.pack_json,
      updated_at = excluded.updated_at
  `).run(
    id,
    userId,
    targetLang,
    sourceBookId,
    bookTitle,
    chapterId,
    String(input.chapterTitle || '').trim().slice(0, 240),
    JSON.stringify(input.pack),
    existing?.created_at || now,
    now,
  );
  return { id, createdAt: existing?.created_at || now, updatedAt: now };
}

/** User-scoped archive query; no cross-account fallback is allowed. */
export function listLibraryPracticePacks(
  db: DatabaseSync,
  userId: string,
  targetLang?: string,
  limit = 30,
): LangLibraryPracticePackRecord[] {
  const uid = String(userId || '').trim();
  if (!uid) return [];
  const lang = String(targetLang || '').trim().toLowerCase();
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 30)));
  const rows = lang
    ? db.prepare(
        'SELECT * FROM lang_library_practice_pack WHERE user_id = ? AND target_lang = ? ORDER BY updated_at DESC LIMIT ?',
      ).all(uid, lang, safeLimit)
    : db.prepare(
        'SELECT * FROM lang_library_practice_pack WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?',
      ).all(uid, safeLimit);
  const result: LangLibraryPracticePackRecord[] = [];
  for (const raw of rows as Array<Record<string, unknown>>) {
    let pack: Record<string, unknown>;
    try {
      const parsed = JSON.parse(String(raw.pack_json || '{}'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      pack = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    result.push({
      id: String(raw.id),
      sourceBookId: String(raw.source_book_id),
      bookTitle: String(raw.book_title),
      chapterId: String(raw.chapter_id || '') || null,
      chapterTitle: String(raw.chapter_title || ''),
      targetLang: String(raw.target_lang),
      createdAt: String(raw.created_at),
      updatedAt: String(raw.updated_at),
      pack,
    });
  }
  return result;
}
