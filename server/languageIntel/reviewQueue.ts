/**
 * ONE LANGUAGE INTELLIGENCE · reviewQueue.ts（Round 1B）
 * 「今日复习」队列：生词卡（lang_vocab_card）+ 错题（lang_error_log）合并排期。
 *
 * 调度统一走 FSRS（fsrs.ts，ts-fsrs MIT）：
 * - 生词卡复用 vocabulary.ts 的 getDueCards / reviewCard（不在此重复实现）；
 * - 错题此前只有 resolved 标记、无排期：本模块给未解决错题补 FSRS 排期
 *   （lang_error_log 新增列 fsrs_json / due_at，见 db.ts v2 迁移）。
 *   复习错题 = 重看原句与改正后自评四档；排定间隔 >= 21 天视为已掌握，
 *   自动标 resolved=1（学习事件如实记录）。
 * - FSRS 开关关（env ONE_FSRS_SCHEDULER=0）时错题退化为「未解决即到期」
 *   的旧行为，不写 fsrs_json。
 *
 * 全部查询带 user_id 隔离；未登录由路由层拒绝。
 */
import { normalizeStudyLang, type SupportedStudyLang } from '../languageCoach.ts';
import { getLanguageDb, nowIso } from './db.ts';
import { logStudyEvent } from './profile.ts';
import { getDueCards, type VocabCard } from './vocabulary.ts';
import {
  isFsrsEnabled,
  newFsrsState,
  parseFsrsState,
  previewFsrs,
  scheduleFsrs,
  serializeFsrsState,
  type FsrsCardState,
  type FsrsPreview,
} from './fsrs.ts';
import { recordFsrsShadowDiff } from './fsrsShadow.ts';
import { invalidInput, type AiFail } from './aiJson.ts';

export interface ErrorReviewItem {
  id: string;
  lang: SupportedStudyLang;
  skill: string;
  original: string;
  corrected: string;
  explanation: string;
  category: string;
  occurredAt: string;
  resolved: boolean;
  /** 下次复习到期时间；未排期时为 occurredAt（立即到期） */
  dueAt: string;
  fsrs: FsrsCardState | null;
  preview: FsrsPreview | null;
}

export interface TodayReviewQueue {
  ok: true;
  /** 到期生词卡（带 FSRS 四档预览） */
  vocab: VocabCard[];
  /** 到期错题（未解决且到期/未排期） */
  errors: ErrorReviewItem[];
  counts: { vocabDue: number; errorDue: number; total: number };
  scheduler: 'fsrs' | 'sm2';
  generatedAt: string;
}

/** 错题掌握门槛：FSRS 排定间隔达到此天数自动标已解决。 */
export const ERROR_MASTERED_INTERVAL_DAYS = 21;

function rowToErrorItem(row: any, now: Date): ErrorReviewItem {
  const fsrs = parseFsrsState(row.fsrs_json);
  const dueAt = row.due_at ? String(row.due_at) : String(row.occurred_at || now.toISOString());
  let preview: FsrsPreview | null = null;
  if (isFsrsEnabled()) {
    try {
      preview = previewFsrs(fsrs ?? newFsrsState(now), now);
    } catch {
      preview = null;
    }
  }
  return {
    id: String(row.id),
    lang: normalizeStudyLang(String(row.target_lang || 'ar')),
    skill: String(row.skill || ''),
    original: String(row.original || ''),
    corrected: String(row.corrected || ''),
    explanation: String(row.explanation || ''),
    category: String(row.category || 'other'),
    occurredAt: String(row.occurred_at || ''),
    resolved: Number(row.resolved) === 1,
    dueAt,
    fsrs,
    preview,
  };
}

/** 到期错题：未解决且（未排期或已到期），按到期时间升序。 */
export function getDueErrors(userId: string, lang?: string, limit = 50): ErrorReviewItem[] {
  const cap = Math.max(1, Math.min(200, Math.round(Number(limit) || 50)));
  const now = nowIso();
  const db = getLanguageDb();
  const rows = (
    lang
      ? db
          .prepare(
            `SELECT * FROM lang_error_log
             WHERE user_id = ? AND target_lang = ? AND resolved = 0 AND (due_at IS NULL OR due_at <= ?)
             ORDER BY COALESCE(due_at, occurred_at) ASC LIMIT ?`,
          )
          .all(userId, normalizeStudyLang(lang), now, cap)
      : db
          .prepare(
            `SELECT * FROM lang_error_log
             WHERE user_id = ? AND resolved = 0 AND (due_at IS NULL OR due_at <= ?)
             ORDER BY COALESCE(due_at, occurred_at) ASC LIMIT ?`,
          )
          .all(userId, now, cap)
  ) as any[];
  const nowDate = new Date(now);
  return rows.map((r) => rowToErrorItem(r, nowDate));
}

/** 今日复习队列：生词 + 错题合并（各自按到期升序，计数为队列内数量）。 */
export function getTodayReviewQueue(userId: string, lang?: string, limit = 50): TodayReviewQueue {
  const vocab = getDueCards(userId, lang, limit);
  const errors = getDueErrors(userId, lang, limit);
  return {
    ok: true,
    vocab,
    errors,
    counts: { vocabDue: vocab.length, errorDue: errors.length, total: vocab.length + errors.length },
    scheduler: isFsrsEnabled() ? 'fsrs' : 'sm2',
    generatedAt: nowIso(),
  };
}

/** 今日待复习计数（轻量版，供首页入口徽标用，不拉全量卡片）。 */
export function todayReviewCounts(
  userId: string,
  lang?: string,
): { ok: true; vocabDue: number; errorDue: number; total: number } {
  const now = nowIso();
  const db = getLanguageDb();
  const vocabWhere = lang ? 'user_id = ? AND target_lang = ? AND due_at <= ?' : 'user_id = ? AND due_at <= ?';
  const vocabParams: any[] = lang ? [userId, normalizeStudyLang(lang), now] : [userId, now];
  const vocabRow = db.prepare(`SELECT COUNT(*) AS c FROM lang_vocab_card WHERE ${vocabWhere}`).get(...vocabParams) as { c: number };
  const errWhere = lang
    ? 'user_id = ? AND target_lang = ? AND resolved = 0 AND (due_at IS NULL OR due_at <= ?)'
    : 'user_id = ? AND resolved = 0 AND (due_at IS NULL OR due_at <= ?)';
  const errParams: any[] = lang ? [userId, normalizeStudyLang(lang), now] : [userId, now];
  const errRow = db.prepare(`SELECT COUNT(*) AS c FROM lang_error_log WHERE ${errWhere}`).get(...errParams) as { c: number };
  const vocabDue = Number(vocabRow?.c) || 0;
  const errorDue = Number(errRow?.c) || 0;
  return { ok: true, vocabDue, errorDue, total: vocabDue + errorDue };
}

/**
 * 复习一条错题：quality 0-5（与生词同口径）。
 * FSRS 开：按 FSRS 排下次到期；间隔 >= 21 天自动标已解决。
 * FSRS 关：只记录事件，不改排期（保持旧行为：未解决即在队列里）。
 */
export async function reviewErrorItem(
  userId: string,
  errorId: string,
  quality: number,
): Promise<{ ok: true; item: ErrorReviewItem } | AiFail> {
  if (!userId) return invalidInput('未登录，不能复习错题。');
  const q = Math.max(0, Math.min(5, Math.round(Number(quality) || 0)));
  const db = getLanguageDb();
  const row = db
    .prepare('SELECT * FROM lang_error_log WHERE id = ? AND user_id = ?')
    .get(String(errorId || ''), userId) as any;
  if (!row) return invalidInput('错题不存在或不属于当前账号。');

  const nowDate = new Date();
  let resolvedNow = Number(row.resolved) === 1;
  const fsrsBefore = parseFsrsState(row.fsrs_json) ?? newFsrsState(nowDate);
  const fsrsAuthoritative = isFsrsEnabled();

  if (fsrsAuthoritative) {
    try {
      const current = fsrsBefore;
      const r = scheduleFsrs(current, q, nowDate);
      if (r.intervalDays >= ERROR_MASTERED_INTERVAL_DAYS) resolvedNow = true;
      db.prepare('UPDATE lang_error_log SET fsrs_json = ?, due_at = ?, resolved = ? WHERE id = ? AND user_id = ?').run(
        serializeFsrsState(r.state),
        r.dueAt,
        resolvedNow ? 1 : 0,
        String(row.id),
        userId,
      );
    } catch (err) {
      console.warn('[LanguageIntel:reviewQueue] scheduleFsrs failed:', String((err as any)?.message || err).slice(0, 180));
      return { ok: false, reason: 'srs_unavailable', messageZh: '复习调度暂时不可用，本次复习没有保存，请稍后再试。' };
    }
  }

  // FSRS 影子调度：错题旧基线为「未解决即到期」（间隔 0）。FSRS 关时
  // 影子只算不写 fsrs_json/due_at；开时只记与旧基线的差异。零排期变化。
  recordFsrsShadowDiff({
    kind: 'error',
    authoritative: fsrsAuthoritative ? 'fsrs' : 'legacy',
    sm2: null,
    fsrs: fsrsBefore,
    quality: q,
    now: nowDate,
  });

  const updated = db.prepare('SELECT * FROM lang_error_log WHERE id = ? AND user_id = ?').get(String(row.id), userId) as any;
  const item = rowToErrorItem(updated, nowDate);
  try {
    await logStudyEvent({
      userId,
      targetLang: item.lang,
      kind: 'error_review',
      refId: item.id,
      summary: `复习错题（${item.category}，质量 ${q}${resolvedNow ? '，已掌握标已解决' : ''}）`,
    });
  } catch (err) {
    console.warn('[LanguageIntel:reviewQueue] profile write failed:', String((err as any)?.message || err).slice(0, 180));
  }
  return { ok: true, item };
}
