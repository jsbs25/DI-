/**
 * ONE LEARNING LOOP · 服务端持久化层 (learning_loop.db)
 *
 * 打通「图书馆 ↔ 语言中心 ↔ AI 中心」学习闭环：
 * 1. learning_reading_events — 记录用户在图书馆阅读的书目、章节、页码、段落摘录、高亮笔记与查词/入词事件
 * 2. learning_review_papers — 存储 AI 中心定时或手动生成的多套交互式复习卷与批改记录
 * 3. learning_quiz_schedule — 存储用户的定时出卷计划（每天 / 每2天 / 每3天 / 每周、推送小时、每批套数）
 *
 * 所有业务查询严格带 user_id 隔离，全部使用参数化 SQL。
 */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
export const LEARNING_LOOP_DB_PATH =
  process.env.EARTH_ONE_LEARNING_LOOP_DB_FILE || path.join(DATA_DIR, 'learning_loop.db');

export type ReadingEventKind = 'read' | 'highlight' | 'note' | 'lookup' | 'vocab_sent';
export type ReviewPaperType = 'vocab' | 'reading' | 'mixed';
export type ReviewPaperStatus = 'unread' | 'in_progress' | 'completed';
export type ReviewCadence = 'daily' | 'every_2_days' | 'every_3_days' | 'weekly';

export interface LearningReadingEvent {
  id: string;
  userId: string;
  bookId: string;
  bookTitle: string;
  author: string;
  chapterTitle: string;
  pageNumber: number | null;
  percent: number | null;
  excerpt: string;
  note: string;
  word: string;
  targetLang: string;
  eventKind: ReadingEventKind;
  createdAt: number;
}

export interface ReviewQuestion {
  id: string;
  type: 'choice' | 'fill' | 'short';
  prompt: string;
  context?: string;
  options?: string[];
  answer: string;
  explanation: string;
  sourceLabel?: string;
  vocabCardId?: string;
  vocabWord?: string;
  vocabLang?: string;
  points: number;
}

export interface ReviewQuestionFeedback {
  questionId: string;
  userAnswer: string;
  correct: boolean;
  earnedPoints: number;
  maxPoints: number;
  correctAnswer: string;
  explanation: string;
  feedback: string;
}

export interface LearningReviewPaper {
  id: string;
  userId: string;
  batchId: string;
  paperIndex: number;
  paperType: ReviewPaperType;
  title: string;
  subtitle: string;
  sourceSummary: string;
  questions: ReviewQuestion[];
  answers: Record<string, string>;
  feedback: ReviewQuestionFeedback[];
  score: number | null;
  maxScore: number;
  status: ReviewPaperStatus;
  triggerKind: 'scheduled' | 'manual';
  createdAt: number;
  completedAt: number | null;
}

export interface LearningQuizSchedule {
  userId: string;
  enabled: boolean;
  cadence: ReviewCadence;
  hourOfDay: number;
  papersPerBatch: number;
  nextRunAt: number | null;
  lastRunAt: number | null;
  updatedAt: number;
}

let dbSingleton: DatabaseSync | null = null;

export function newLoopId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function getLearningLoopDb(): DatabaseSync {
  if (dbSingleton) return dbSingleton;
  fs.mkdirSync(path.dirname(LEARNING_LOOP_DB_PATH), { recursive: true });
  const db = new DatabaseSync(LEARNING_LOOP_DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS learning_reading_events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      book_id TEXT NOT NULL DEFAULT '',
      book_title TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL DEFAULT '',
      chapter_title TEXT NOT NULL DEFAULT '',
      page_number INTEGER,
      percent REAL,
      excerpt TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      word TEXT NOT NULL DEFAULT '',
      target_lang TEXT NOT NULL DEFAULT '',
      event_kind TEXT NOT NULL DEFAULT 'read',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lre_user_time ON learning_reading_events(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_lre_user_book ON learning_reading_events(user_id, book_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_lre_user_kind ON learning_reading_events(user_id, event_kind, created_at DESC);

    CREATE TABLE IF NOT EXISTS learning_review_papers (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      batch_id TEXT NOT NULL,
      paper_index INTEGER NOT NULL DEFAULT 1,
      paper_type TEXT NOT NULL DEFAULT 'mixed',
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      source_summary TEXT NOT NULL DEFAULT '',
      questions_json TEXT NOT NULL DEFAULT '[]',
      answers_json TEXT NOT NULL DEFAULT '{}',
      feedback_json TEXT NOT NULL DEFAULT '[]',
      score INTEGER,
      max_score INTEGER NOT NULL DEFAULT 100,
      status TEXT NOT NULL DEFAULT 'unread',
      trigger_kind TEXT NOT NULL DEFAULT 'manual',
      created_at INTEGER NOT NULL,
      completed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_lrp_user_time ON learning_review_papers(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_lrp_user_status ON learning_review_papers(user_id, status, created_at DESC);

    CREATE TABLE IF NOT EXISTS learning_quiz_schedule (
      user_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1,
      cadence TEXT NOT NULL DEFAULT 'every_3_days',
      hour_of_day INTEGER NOT NULL DEFAULT 20,
      papers_per_batch INTEGER NOT NULL DEFAULT 3,
      next_run_at INTEGER,
      last_run_at INTEGER,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lqs_due ON learning_quiz_schedule(enabled, next_run_at);
  `);
  dbSingleton = db;
  return db;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function computeNextQuizRunAt(
  cadence: ReviewCadence,
  hourOfDay: number,
  fromMs: number = Date.now(),
): number {
  const days =
    cadence === 'daily' ? 1 : cadence === 'every_2_days' ? 2 : cadence === 'weekly' ? 7 : 3;
  const clampedHour = Math.max(0, Math.min(23, Math.trunc(hourOfDay)));
  const d = new Date(fromMs);
  d.setMinutes(0, 0, 0);
  d.setHours(clampedHour);
  if (d.getTime() <= fromMs + 60_000) {
    d.setDate(d.getDate() + days);
  } else if (days > 1) {
    d.setDate(d.getDate() + (days - 1));
  }
  return d.getTime();
}

export function recordReadingEvent(input: {
  userId: string;
  bookId?: string;
  bookTitle: string;
  author?: string;
  chapterTitle?: string;
  pageNumber?: number | null;
  percent?: number | null;
  excerpt?: string;
  note?: string;
  word?: string;
  targetLang?: string;
  eventKind?: ReadingEventKind;
}): LearningReadingEvent {
  const db = getLearningLoopDb();
  const now = Date.now();
  const userId = String(input.userId).trim();
  const bookId = String(input.bookId || '').trim().slice(0, 160);
  const bookTitle = String(input.bookTitle || '').trim().slice(0, 240);
  const author = String(input.author || '').trim().slice(0, 140);
  const chapterTitle = String(input.chapterTitle || '').trim().slice(0, 240);
  const excerpt = String(input.excerpt || '').trim().slice(0, 1400);
  const note = String(input.note || '').trim().slice(0, 1000);
  const word = String(input.word || '').trim().slice(0, 120);
  const targetLang = String(input.targetLang || '').trim().slice(0, 16);
  const eventKind: ReadingEventKind = input.eventKind || 'read';
  const pageNumber =
    input.pageNumber != null && Number.isFinite(Number(input.pageNumber))
      ? Math.max(0, Math.trunc(Number(input.pageNumber)))
      : null;
  const percent =
    input.percent != null && Number.isFinite(Number(input.percent))
      ? Math.max(0, Math.min(100, Number(input.percent)))
      : null;

  // Deduplicate rapid 'read' heartbeats on the same book+chapter within 10 minutes
  if (eventKind === 'read' && bookTitle) {
    const recent = db
      .prepare(
        `SELECT id FROM learning_reading_events
         WHERE user_id = ? AND event_kind = 'read' AND book_title = ? AND chapter_title = ? AND created_at > ?
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(userId, bookTitle, chapterTitle, now - 10 * 60_000) as { id: string } | undefined;
    if (recent) {
      db.prepare(
        `UPDATE learning_reading_events
         SET page_number = COALESCE(?, page_number),
             percent = COALESCE(?, percent),
             excerpt = CASE WHEN length(?) > 0 THEN ? ELSE excerpt END,
             created_at = ?
         WHERE id = ? AND user_id = ?`,
      ).run(pageNumber, percent, excerpt, excerpt, now, recent.id, userId);
      return {
        id: recent.id,
        userId,
        bookId,
        bookTitle,
        author,
        chapterTitle,
        pageNumber,
        percent,
        excerpt,
        note,
        word,
        targetLang,
        eventKind,
        createdAt: now,
      };
    }
  }

  const id = newLoopId('lre');
  db.prepare(
    `INSERT INTO learning_reading_events
     (id, user_id, book_id, book_title, author, chapter_title, page_number, percent, excerpt, note, word, target_lang, event_kind, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    bookId,
    bookTitle,
    author,
    chapterTitle,
    pageNumber,
    percent,
    excerpt,
    note,
    word,
    targetLang,
    eventKind,
    now,
  );

  // Auto-provision default recurring review schedule on first learning activity
  ensureDefaultSchedule(userId);

  return {
    id,
    userId,
    bookId,
    bookTitle,
    author,
    chapterTitle,
    pageNumber,
    percent,
    excerpt,
    note,
    word,
    targetLang,
    eventKind,
    createdAt: now,
  };
}

export function listReadingEvents(
  userId: string,
  opts?: { limit?: number; eventKind?: ReadingEventKind },
): LearningReadingEvent[] {
  const db = getLearningLoopDb();
  const limit = Math.max(1, Math.min(200, Math.trunc(opts?.limit ?? 40)));
  const rows = (
    opts?.eventKind
      ? db
          .prepare(
            `SELECT * FROM learning_reading_events
             WHERE user_id = ? AND event_kind = ?
             ORDER BY created_at DESC LIMIT ?`,
          )
          .all(userId, opts.eventKind, limit)
      : db
          .prepare(
            `SELECT * FROM learning_reading_events
             WHERE user_id = ?
             ORDER BY created_at DESC LIMIT ?`,
          )
          .all(userId, limit)
  ) as any[];
  return rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    bookId: String(r.book_id || ''),
    bookTitle: String(r.book_title || ''),
    author: String(r.author || ''),
    chapterTitle: String(r.chapter_title || ''),
    pageNumber: r.page_number == null ? null : Number(r.page_number),
    percent: r.percent == null ? null : Number(r.percent),
    excerpt: String(r.excerpt || ''),
    note: String(r.note || ''),
    word: String(r.word || ''),
    targetLang: String(r.target_lang || ''),
    eventKind: (r.event_kind || 'read') as ReadingEventKind,
    createdAt: Number(r.created_at) || 0,
  }));
}

function rowToPaper(r: any): LearningReviewPaper {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    batchId: String(r.batch_id || ''),
    paperIndex: Number(r.paper_index) || 1,
    paperType: (r.paper_type || 'mixed') as ReviewPaperType,
    title: String(r.title || ''),
    subtitle: String(r.subtitle || ''),
    sourceSummary: String(r.source_summary || ''),
    questions: safeJsonParse<ReviewQuestion[]>(r.questions_json, []),
    answers: safeJsonParse<Record<string, string>>(r.answers_json, {}),
    feedback: safeJsonParse<ReviewQuestionFeedback[]>(r.feedback_json, []),
    score: r.score == null ? null : Number(r.score),
    maxScore: Number(r.max_score) || 100,
    status: (r.status || 'unread') as ReviewPaperStatus,
    triggerKind: r.trigger_kind === 'scheduled' ? 'scheduled' : 'manual',
    createdAt: Number(r.created_at) || 0,
    completedAt: r.completed_at == null ? null : Number(r.completed_at),
  };
}

export function saveReviewPaper(paper: Omit<LearningReviewPaper, 'id'> & { id?: string }): LearningReviewPaper {
  const db = getLearningLoopDb();
  const id = paper.id || newLoopId('pap');
  db.prepare(
    `INSERT INTO learning_review_papers
     (id, user_id, batch_id, paper_index, paper_type, title, subtitle, source_summary,
      questions_json, answers_json, feedback_json, score, max_score, status, trigger_kind, created_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    paper.userId,
    paper.batchId,
    paper.paperIndex,
    paper.paperType,
    paper.title,
    paper.subtitle,
    paper.sourceSummary,
    JSON.stringify(paper.questions),
    JSON.stringify(paper.answers),
    JSON.stringify(paper.feedback),
    paper.score,
    paper.maxScore,
    paper.status,
    paper.triggerKind,
    paper.createdAt,
    paper.completedAt,
  );
  return { ...paper, id };
}

export function listReviewPapers(userId: string, limit = 30): LearningReviewPaper[] {
  const db = getLearningLoopDb();
  const cap = Math.max(1, Math.min(100, Math.trunc(limit)));
  const rows = db
    .prepare(
      `SELECT * FROM learning_review_papers
       WHERE user_id = ?
       ORDER BY created_at DESC, paper_index ASC LIMIT ?`,
    )
    .all(userId, cap) as any[];
  return rows.map(rowToPaper);
}

export function getReviewPaper(userId: string, paperId: string): LearningReviewPaper | null {
  const db = getLearningLoopDb();
  const row = db
    .prepare('SELECT * FROM learning_review_papers WHERE id = ? AND user_id = ?')
    .get(paperId, userId) as any;
  return row ? rowToPaper(row) : null;
}

export function updateReviewPaperSubmission(input: {
  userId: string;
  paperId: string;
  answers: Record<string, string>;
  feedback: ReviewQuestionFeedback[];
  score: number;
  maxScore: number;
}): LearningReviewPaper | null {
  const db = getLearningLoopDb();
  const now = Date.now();
  const res = db
    .prepare(
      `UPDATE learning_review_papers
       SET answers_json = ?, feedback_json = ?, score = ?, max_score = ?, status = 'completed', completed_at = ?
       WHERE id = ? AND user_id = ?`,
    )
    .run(
      JSON.stringify(input.answers),
      JSON.stringify(input.feedback),
      input.score,
      input.maxScore,
      now,
      input.paperId,
      input.userId,
    );
  if (Number(res.changes) === 0) return null;
  return getReviewPaper(input.userId, input.paperId);
}

export function getQuizSchedule(userId: string): LearningQuizSchedule {
  const db = getLearningLoopDb();
  const row = db
    .prepare('SELECT * FROM learning_quiz_schedule WHERE user_id = ?')
    .get(userId) as any;
  if (!row) {
    return ensureDefaultSchedule(userId);
  }
  return {
    userId: String(row.user_id),
    enabled: Number(row.enabled) === 1,
    cadence: (row.cadence || 'every_3_days') as ReviewCadence,
    hourOfDay: Number(row.hour_of_day) ?? 20,
    papersPerBatch: Math.max(1, Math.min(3, Number(row.papers_per_batch) || 3)),
    nextRunAt: row.next_run_at == null ? null : Number(row.next_run_at),
    lastRunAt: row.last_run_at == null ? null : Number(row.last_run_at),
    updatedAt: Number(row.updated_at) || Date.now(),
  };
}

export function ensureDefaultSchedule(userId: string): LearningQuizSchedule {
  const db = getLearningLoopDb();
  const existing = db
    .prepare('SELECT * FROM learning_quiz_schedule WHERE user_id = ?')
    .get(userId) as any;
  if (existing) {
    return {
      userId: String(existing.user_id),
      enabled: Number(existing.enabled) === 1,
      cadence: (existing.cadence || 'every_3_days') as ReviewCadence,
      hourOfDay: Number(existing.hour_of_day) ?? 20,
      papersPerBatch: Math.max(1, Math.min(3, Number(existing.papers_per_batch) || 3)),
      nextRunAt: existing.next_run_at == null ? null : Number(existing.next_run_at),
      lastRunAt: existing.last_run_at == null ? null : Number(existing.last_run_at),
      updatedAt: Number(existing.updated_at) || Date.now(),
    };
  }
  const now = Date.now();
  const nextRunAt = computeNextQuizRunAt('every_3_days', 20, now);
  db.prepare(
    `INSERT OR IGNORE INTO learning_quiz_schedule
     (user_id, enabled, cadence, hour_of_day, papers_per_batch, next_run_at, last_run_at, updated_at)
     VALUES (?, 1, 'every_3_days', 20, 3, ?, NULL, ?)`,
  ).run(userId, nextRunAt, now);
  return {
    userId,
    enabled: true,
    cadence: 'every_3_days',
    hourOfDay: 20,
    papersPerBatch: 3,
    nextRunAt,
    lastRunAt: null,
    updatedAt: now,
  };
}

export function upsertQuizSchedule(input: {
  userId: string;
  enabled?: boolean;
  cadence?: ReviewCadence;
  hourOfDay?: number;
  papersPerBatch?: number;
}): LearningQuizSchedule {
  const current = getQuizSchedule(input.userId);
  const enabled = typeof input.enabled === 'boolean' ? input.enabled : current.enabled;
  const validCadences: ReviewCadence[] = ['daily', 'every_2_days', 'every_3_days', 'weekly'];
  const cadence: ReviewCadence =
    input.cadence && validCadences.includes(input.cadence) ? input.cadence : current.cadence;
  const hourOfDay =
    typeof input.hourOfDay === 'number' && Number.isFinite(input.hourOfDay)
      ? Math.max(0, Math.min(23, Math.trunc(input.hourOfDay)))
      : current.hourOfDay;
  const papersPerBatch =
    typeof input.papersPerBatch === 'number' && Number.isFinite(input.papersPerBatch)
      ? Math.max(1, Math.min(3, Math.trunc(input.papersPerBatch)))
      : current.papersPerBatch;
  const now = Date.now();
  const nextRunAt = enabled ? computeNextQuizRunAt(cadence, hourOfDay, now) : null;

  const db = getLearningLoopDb();
  db.prepare(
    `INSERT INTO learning_quiz_schedule
     (user_id, enabled, cadence, hour_of_day, papers_per_batch, next_run_at, last_run_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       enabled = excluded.enabled,
       cadence = excluded.cadence,
       hour_of_day = excluded.hour_of_day,
       papers_per_batch = excluded.papers_per_batch,
       next_run_at = excluded.next_run_at,
       updated_at = excluded.updated_at`,
  ).run(
    input.userId,
    enabled ? 1 : 0,
    cadence,
    hourOfDay,
    papersPerBatch,
    nextRunAt,
    current.lastRunAt,
    now,
  );

  return {
    userId: input.userId,
    enabled,
    cadence,
    hourOfDay,
    papersPerBatch,
    nextRunAt,
    lastRunAt: current.lastRunAt,
    updatedAt: now,
  };
}

export function listDueQuizSchedules(nowMs: number = Date.now(), limit = 20): LearningQuizSchedule[] {
  const db = getLearningLoopDb();
  const rows = db
    .prepare(
      `SELECT * FROM learning_quiz_schedule
       WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
       ORDER BY next_run_at ASC LIMIT ?`,
    )
    .all(nowMs, limit) as any[];
  return rows.map((row) => ({
    userId: String(row.user_id),
    enabled: Number(row.enabled) === 1,
    cadence: (row.cadence || 'every_3_days') as ReviewCadence,
    hourOfDay: Number(row.hour_of_day) ?? 20,
    papersPerBatch: Math.max(1, Math.min(3, Number(row.papers_per_batch) || 3)),
    nextRunAt: row.next_run_at == null ? null : Number(row.next_run_at),
    lastRunAt: row.last_run_at == null ? null : Number(row.last_run_at),
    updatedAt: Number(row.updated_at) || nowMs,
  }));
}

export function markScheduleRan(userId: string, schedule: LearningQuizSchedule, nowMs: number = Date.now()): void {
  const db = getLearningLoopDb();
  const nextRunAt = computeNextQuizRunAt(schedule.cadence, schedule.hourOfDay, nowMs);
  db.prepare(
    `UPDATE learning_quiz_schedule
     SET last_run_at = ?, next_run_at = ?, updated_at = ?
     WHERE user_id = ?`,
  ).run(nowMs, nextRunAt, nowMs, userId);
}
