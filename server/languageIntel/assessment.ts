/**
 * ONE LANGUAGE INTELLIGENCE · assessment.ts
 * 能力评估：七项技能总览（档案技能分 + lang_assessment_record 历史 + 真实考试记录聚合）、
 * 进步报告（近 30 天事件统计、技能分变化）、评估记录写入。
 *
 * 考试记录经现有模块 languageExam 的 listExamRecords 读取（不改考试模块）；
 * 考试分项映射：listening→听力、reading→阅读、vocab_grammar→词汇+语法（各取该项得分率）、
 * writing→写作；口语/发音考试未测，不编造。
 * 所有查询带 user_id；内部分级为学习参考，非官方成绩。
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  getLanguageDb,
  newLangId,
  nowIso,
  emptySkillScores,
  SKILL_KEYS,
  type AssessmentKind,
  type LangAssessmentRecordRow,
  type SkillScores,
} from './db.ts';
import { getOrCreateProfile, updateSkillScores, logStudyEvent } from './profile.ts';
import { listExamRecords, type ExamRecord } from '../languageExam.ts';

export interface AssessmentRecordView {
  id: string;
  kind: AssessmentKind;
  skillScores: Partial<SkillScores>;
  detail: Record<string, unknown>;
  createdAt: string;
}

function parsePartialScores(raw: string): Partial<SkillScores> {
  const out: Partial<SkillScores> = {};
  try {
    const obj = JSON.parse(raw || '{}') as Record<string, unknown>;
    for (const key of SKILL_KEYS) {
      const v = Number(obj[key]);
      if (Number.isFinite(v)) out[key] = Math.max(0, Math.min(100, Math.round(v)));
    }
  } catch {
    // 坏 JSON 返回空
  }
  return out;
}

function rowToView(row: LangAssessmentRecordRow): AssessmentRecordView {
  let detail: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.detail_json || '{}');
    if (parsed && typeof parsed === 'object') detail = parsed as Record<string, unknown>;
  } catch {
    detail = {};
  }
  return {
    id: row.id,
    kind: row.kind,
    skillScores: parsePartialScores(row.skill_scores_json),
    detail,
    createdAt: row.created_at,
  };
}

/** 考试记录 → 七项技能映射（只映射实测项，口语/发音不编造）。 */
function examToSkillPercents(rec: ExamRecord): Partial<SkillScores> {
  const pct = (got: number, max: number) => (max > 0 ? Math.round((got / max) * 100) : undefined);
  const out: Partial<SkillScores> = {};
  const listening = pct(rec.sectionScores.listening.got, rec.sectionScores.listening.max);
  const reading = pct(rec.sectionScores.reading.got, rec.sectionScores.reading.max);
  const vocabGrammar = pct(rec.sectionScores.vocab_grammar.got, rec.sectionScores.vocab_grammar.max);
  const writing = pct(rec.sectionScores.writing.got, rec.sectionScores.writing.max);
  if (listening !== undefined) out.listening = listening;
  if (reading !== undefined) out.reading = reading;
  if (vocabGrammar !== undefined) {
    out.vocabulary = vocabGrammar;
    out.grammar = vocabGrammar;
  }
  if (writing !== undefined) out.writing = writing;
  return out;
}

export interface SkillOverview {
  targetLang: string;
  internalLevel: string;
  /** 档案中的当前七项技能分。 */
  profileScores: SkillScores;
  /** 最近一条评估记录的技能分（无则 null）。 */
  latestAssessment: AssessmentRecordView | null;
  /** 评估历史（时间倒序，最多 20 条）。 */
  assessmentHistory: AssessmentRecordView[];
  /** 真实考试聚合（最近一次考试的映射分 + 考试次数/平均分）。 */
  examSummary: {
    count: number;
    averagePercent: number | null;
    latestSkillPercents: Partial<SkillScores> | null;
    latestAt: string | null;
  };
}

/** 七项技能总览：档案技能分 + 评估历史 + 考试聚合。 */
export function getSkillOverview(
  userId: string,
  targetLang: string,
  db: DatabaseSync = getLanguageDb(),
): SkillOverview {
  const profile = getOrCreateProfile(userId, targetLang, {}, db);
  const rows = db
    .prepare(
      'SELECT * FROM lang_assessment_record WHERE user_id = ? AND target_lang = ? ORDER BY created_at DESC LIMIT 20',
    )
    .all(userId, targetLang) as unknown as LangAssessmentRecordRow[];
  const history = rows.map(rowToView);

  const exams = listExamRecords(userId).filter((r) => r.language === targetLang);
  const examSummary: SkillOverview['examSummary'] = {
    count: exams.length,
    averagePercent:
      exams.length > 0
        ? Math.round(
            exams.reduce((s, r) => s + (r.total > 0 ? (r.score / r.total) * 100 : 0), 0) / exams.length,
          )
        : null,
    latestSkillPercents: exams.length > 0 ? examToSkillPercents(exams[0]) : null,
    latestAt: exams.length > 0 ? new Date(exams[0].createdAt).toISOString() : null,
  };

  return {
    targetLang,
    internalLevel: profile.internalLevel,
    profileScores: profile.skillScores,
    latestAssessment: history[0] ?? null,
    assessmentHistory: history,
    examSummary,
  };
}

/** 别名导出：供 index.ts 动态加载器按 getAssessmentOverview 名字兜底命中。 */
export const getAssessmentOverview = getSkillOverview;
export const getOverview = getSkillOverview;

export interface ProgressReport {
  targetLang: string;
  days: number;
  /** 区间内学习事件总数与按 kind 统计。 */
  eventTotal: number;
  eventsByKind: Record<string, number>;
  /** 区间内每日事件数（YYYY-MM-DD → 次数）。 */
  eventsByDay: Record<string, number>;
  /** 技能分变化：区间内最早评估 vs 最新评估（无评估时为当前档案分，变化为 0 并注明）。 */
  skillChange: Record<keyof SkillScores, { from: number; to: number; delta: number }>;
  skillChangeBasis: 'assessments' | 'profile_only';
  /** 词汇掌握分布（按 mastery_state）。 */
  vocabByMastery: Record<string, number>;
  /** 区间内新增常犯错误条数与 Top 类别。 */
  errorCount: number;
  topErrorCategories: Array<{ category: string; count: number }>;
}

/** 进步报告：近 N 天（默认 30）事件统计、技能分变化、词汇分布、错误趋势。 */
export function getProgressReport(
  userId: string,
  targetLang: string,
  days: number = 30,
  db: DatabaseSync = getLanguageDb(),
): ProgressReport {
  const span = Math.max(1, Math.min(365, Math.floor(days) || 30));
  const since = new Date(Date.now() - span * 24 * 60 * 60 * 1000).toISOString();

  const events = db
    .prepare(
      'SELECT kind, created_at FROM lang_study_event WHERE user_id = ? AND target_lang = ? AND created_at >= ? ORDER BY created_at ASC',
    )
    .all(userId, targetLang, since) as Array<{ kind: string; created_at: string }>;
  const eventsByKind: Record<string, number> = {};
  const eventsByDay: Record<string, number> = {};
  for (const e of events) {
    eventsByKind[e.kind] = (eventsByKind[e.kind] || 0) + 1;
    const day = e.created_at.slice(0, 10);
    eventsByDay[day] = (eventsByDay[day] || 0) + 1;
  }

  const assessRows = db
    .prepare(
      'SELECT * FROM lang_assessment_record WHERE user_id = ? AND target_lang = ? AND created_at >= ? ORDER BY created_at ASC',
    )
    .all(userId, targetLang, since) as unknown as LangAssessmentRecordRow[];
  const profile = getOrCreateProfile(userId, targetLang, {}, db);
  const skillChange = {} as ProgressReport['skillChange'];
  let basis: ProgressReport['skillChangeBasis'] = 'profile_only';
  if (assessRows.length >= 2) {
    basis = 'assessments';
    const first = parsePartialScores(assessRows[0].skill_scores_json);
    const last = parsePartialScores(assessRows[assessRows.length - 1].skill_scores_json);
    for (const key of SKILL_KEYS) {
      const from = first[key] ?? profile.skillScores[key];
      const to = last[key] ?? profile.skillScores[key];
      skillChange[key] = { from, to, delta: to - from };
    }
  } else {
    for (const key of SKILL_KEYS) {
      const v = profile.skillScores[key];
      skillChange[key] = { from: v, to: v, delta: 0 };
    }
  }

  const vocabRows = db
    .prepare(
      'SELECT mastery_state, COUNT(*) AS cnt FROM lang_vocab_card WHERE user_id = ? AND target_lang = ? GROUP BY mastery_state',
    )
    .all(userId, targetLang) as Array<{ mastery_state: string; cnt: number }>;
  const vocabByMastery: Record<string, number> = {};
  for (const r of vocabRows) vocabByMastery[r.mastery_state] = Number(r.cnt) || 0;

  const errorRows = db
    .prepare(
      `SELECT category, COUNT(*) AS cnt FROM lang_error_log
       WHERE user_id = ? AND target_lang = ? AND occurred_at >= ?
       GROUP BY category ORDER BY cnt DESC LIMIT 5`,
    )
    .all(userId, targetLang, since) as Array<{ category: string; cnt: number }>;
  const errorCountRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM lang_error_log WHERE user_id = ? AND target_lang = ? AND occurred_at >= ?')
    .get(userId, targetLang, since) as { cnt: number } | undefined;

  return {
    targetLang,
    days: span,
    eventTotal: events.length,
    eventsByKind,
    eventsByDay,
    skillChange,
    skillChangeBasis: basis,
    vocabByMastery,
    errorCount: Number(errorCountRow?.cnt) || 0,
    topErrorCategories: errorRows.map((r) => ({ category: r.category, count: Number(r.cnt) || 0 })),
  };
}

/**
 * 写入一条评估记录，并把其中技能分同步进档案（部分更新）。
 * 返回记录 id。
 */
export function recordAssessment(
  userId: string,
  targetLang: string,
  kind: AssessmentKind,
  skillScores: Partial<SkillScores>,
  detail: Record<string, unknown> = {},
  db: DatabaseSync = getLanguageDb(),
): string {
  const clean: Partial<SkillScores> = {};
  for (const key of SKILL_KEYS) {
    const v = skillScores[key];
    if (v !== undefined && Number.isFinite(Number(v))) {
      clean[key] = Math.max(0, Math.min(100, Math.round(Number(v))));
    }
  }
  const id = newLangId('assess');
  db.prepare(
    `INSERT INTO lang_assessment_record
     (id, user_id, target_lang, kind, skill_scores_json, detail_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, targetLang, kind, JSON.stringify(clean), JSON.stringify(detail ?? {}), nowIso());
  if (Object.keys(clean).length > 0) updateSkillScores(userId, targetLang, clean, db);
  logStudyEvent(userId, targetLang, 'assessment', id, `完成${kind}评估`, db);
  return id;
}
