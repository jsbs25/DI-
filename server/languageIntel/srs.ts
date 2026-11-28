/**
 * ONE LANGUAGE INTELLIGENCE · srs.ts
 * SM-2 间隔重复纯函数（服务端权威版，与前端 SmartSrsFlashcards 同算法口径）。
 *
 * 前端是四档评分（again/hard/good/easy），本文件按任务契约用经典 SM-2 的
 * quality 0-5 接口，映射关系与前端 scheduleSm2 保持一致：
 * - quality 0-2 → again：repetitions 清零、间隔 0、10 分钟后重练、ease -0.2（下限 1.3）
 * - quality 3   → hard ：间隔 ×1.2（至少 1 天）、ease -0.15（下限 1.3）
 * - quality 4   → good ：repetitions+1；第 1 次 1 天、第 2 次 4 天、之后 间隔×ease
 * - quality 5   → easy ：repetitions+1；第 1 次 4 天、之后 间隔×ease×1.3、ease +0.15（上限 2.8）
 *
 * 纯函数：不读库、不读系统时钟（now 可注入，默认当前时间），便于单测与回放。
 */
import type { MasteryState } from './db.ts';

export interface SrsCardState {
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  /** 下次到期时间，ISO 字符串（与 lang_vocab_card.due_at 同格式）。 */
  dueAt: string;
}

export interface SrsScheduleResult extends SrsCardState {
  /** 本次复习时间，ISO 字符串。 */
  lastReviewedAt: string;
  /** quality >= 3 视为答对。 */
  correct: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const AGAIN_DELAY_MS = 10 * 60 * 1000;
const MIN_EASE = 1.3;
const MAX_EASE = 2.8;
export const DEFAULT_EASE_FACTOR = 2.5;

/** 新卡初始状态：立即到期。 */
export function newCardState(now: Date = new Date()): SrsCardState {
  return { repetitions: 0, intervalDays: 0, easeFactor: DEFAULT_EASE_FACTOR, dueAt: now.toISOString() };
}

/**
 * SM-2 调度：给定当前卡状态与本次答题质量 quality（0-5），返回新状态。
 * quality 会被钳制到 0-5 整数。
 */
export function scheduleReview(card: SrsCardState, quality: number, now: Date = new Date()): SrsScheduleResult {
  const q = Math.max(0, Math.min(5, Math.round(Number(quality) || 0)));
  const nowMs = now.getTime();
  const lastReviewedAt = now.toISOString();
  let repetitions = Math.max(0, Math.floor(card.repetitions || 0));
  let intervalDays = Math.max(0, Number(card.intervalDays) || 0);
  let easeFactor = Number(card.easeFactor) || DEFAULT_EASE_FACTOR;

  if (q < 3) {
    // again：忘记了，回到起点，10 分钟后重练
    repetitions = 0;
    intervalDays = 0;
    easeFactor = Math.max(MIN_EASE, easeFactor - 0.2);
    return {
      repetitions,
      intervalDays,
      easeFactor,
      dueAt: new Date(nowMs + AGAIN_DELAY_MS).toISOString(),
      lastReviewedAt,
      correct: false,
    };
  }

  if (q === 3) {
    // hard：勉强想起，间隔小步前进
    repetitions = Math.max(1, repetitions);
    intervalDays = intervalDays <= 0 ? 1 : Math.max(1, Math.round(intervalDays * 1.2));
    easeFactor = Math.max(MIN_EASE, easeFactor - 0.15);
  } else if (q === 4) {
    // good：正常记住
    repetitions += 1;
    if (repetitions === 1) intervalDays = 1;
    else if (repetitions === 2) intervalDays = 4;
    else intervalDays = Math.max(2, Math.round(intervalDays * easeFactor));
  } else {
    // easy：非常熟练，间隔大步前进
    repetitions += 1;
    if (repetitions === 1) intervalDays = 4;
    else intervalDays = Math.max(4, Math.round(intervalDays * easeFactor * 1.3));
    easeFactor = Math.min(MAX_EASE, easeFactor + 0.15);
  }

  return {
    repetitions,
    intervalDays,
    easeFactor,
    dueAt: new Date(nowMs + intervalDays * DAY_MS).toISOString(),
    lastReviewedAt,
    correct: true,
  };
}

export interface MasteryCardInput extends SrsCardState {
  correctCount: number;
  wrongCount: number;
  lastReviewedAt: string | null;
  createdAt: string;
}

/**
 * 掌握状态判定（new / learning / mastered / forgetting / error_prone / stale）。
 * 判定顺序（先命中先返回）：
 * 1. new：从未复习过（答对/答错计数都为 0 且 repetitions 为 0）。
 * 2. error_prone：经常答错（答错 >= 3 次且答错多于答对，或答错率 >= 50% 且总次数 >= 4）。
 * 3. stale：长期未复习（距上次复习 > 30 天；从未复习的按创建时间算，但 new 已先命中）。
 * 4. forgetting：已逾期且逾期天数超过当前间隔（记忆正在流失），或 ease 已降到下限且有答错记录。
 * 5. mastered：连续答对次数多且间隔拉长（repetitions >= 5 且 intervalDays >= 21）。
 * 6. learning：其余情况（正在学习中）。
 */
export function masteryStateOf(card: MasteryCardInput, now: Date | number = new Date()): MasteryState {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const correct = Math.max(0, Math.floor(card.correctCount || 0));
  const wrong = Math.max(0, Math.floor(card.wrongCount || 0));
  const total = correct + wrong;

  if (total === 0 && (card.repetitions || 0) === 0) return 'new';

  if (wrong >= 3 && wrong > correct) return 'error_prone';
  if (total >= 4 && wrong / total >= 0.5) return 'error_prone';

  const lastMs = card.lastReviewedAt ? Date.parse(card.lastReviewedAt) : NaN;
  if (Number.isFinite(lastMs) && nowMs - lastMs > 30 * DAY_MS) return 'stale';

  const dueMs = Date.parse(card.dueAt);
  const intervalDays = Math.max(0, Number(card.intervalDays) || 0);
  if (Number.isFinite(dueMs) && nowMs > dueMs) {
    const overdueDays = (nowMs - dueMs) / DAY_MS;
    if (overdueDays > Math.max(1, intervalDays)) return 'forgetting';
  }
  if ((Number(card.easeFactor) || DEFAULT_EASE_FACTOR) <= MIN_EASE && wrong > 0) return 'forgetting';

  if ((card.repetitions || 0) >= 5 && intervalDays >= 21) return 'mastered';

  return 'learning';
}
