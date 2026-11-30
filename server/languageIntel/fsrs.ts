/**
 * ONE LANGUAGE INTELLIGENCE · fsrs.ts
 * FSRS 间隔重复调度（ts-fsrs，MIT；其依赖 @open-spaced-repetition/srs-kit 为 BSD-3-Clause）。
 *
 * 背景：现有调度是 SM-2（srs.ts，服务端权威 + 前端镜像）。本文件把 FSRS 接到
 * 同一套卡片数据上（lang_vocab_card / lang_error_log），不破坏旧数据：
 * - FSRS 状态序列化进新增列 fsrs_json（JSON），旧 SM-2 列（repetitions /
 *   interval_days / ease_factor）继续同步写回，随时可回滚到 SM-2；
 * - 旧卡首次走 FSRS 时由 fsrsFromSm2 按旧状态近似转换（保留 due_at 不跳变）；
 * - 对外评分口径不变：quality 0-5（0-2 again / 3 hard / 4 good / 5 easy），
 *   与前端四档按钮、既有 API 完全兼容。
 *
 * 纯函数：不读库、now 可注入，便于单测。开关 ONE_FSRS_SCHEDULER（默认开，
 * env=0 回滚 SM-2）由调用方判定，本文件只提供算法。
 */
import { fsrs, createEmptyCard, Rating, State, type Card, type Grade } from 'ts-fsrs';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';

/** FSRS 调度开关：默认开；env ONE_FSRS_SCHEDULER=0 回滚 SM-2。 */
export function isFsrsEnabled(): boolean {
  return isOneAiSwitchOn('ONE_FSRS_SCHEDULER');
}

/** 可序列化落库的 FSRS 卡片状态（与 ts-fsrs Card 一一对应，时间用 ISO 字符串）。 */
export interface FsrsCardState {
  dueAt: string;
  stability: number;
  difficulty: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  learningSteps: number;
  /** ts-fsrs State：0 New / 1 Learning / 2 Review / 3 Relearning */
  state: number;
  lastReviewAt: string | null;
}

export type FsrsGrade = 'again' | 'hard' | 'good' | 'easy';

export interface FsrsScheduleResult {
  state: FsrsCardState;
  /** quality >= 3 视为答对（与 SM-2 口径一致）。 */
  correct: boolean;
  /** 本次排定的间隔天数（学习步内为 0）。 */
  intervalDays: number;
  dueAt: string;
  lastReviewedAt: string;
}

export interface FsrsPreviewItem {
  dueAt: string;
  scheduledDays: number;
  /** 中文间隔标签，如「10 分钟」「3 天」。 */
  label: string;
}

export type FsrsPreview = Record<FsrsGrade, FsrsPreviewItem>;

const DAY_MS = 24 * 60 * 60 * 1000;

const scheduler = fsrs({ request_retention: 0.9, enable_fuzz: false });

/** quality 0-5 → FSRS 四档（与 srs.ts SM-2 映射口径一致）。 */
export function gradeFromQuality(quality: number): FsrsGrade {
  const q = Math.max(0, Math.min(5, Math.round(Number(quality) || 0)));
  if (q < 3) return 'again';
  if (q === 3) return 'hard';
  if (q === 4) return 'good';
  return 'easy';
}

const GRADE_TO_RATING: Record<FsrsGrade, Grade> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

function cardToState(card: Card): FsrsCardState {
  return {
    dueAt: card.due.toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    scheduledDays: card.scheduled_days,
    reps: card.reps,
    lapses: card.lapses,
    learningSteps: card.learning_steps,
    state: card.state,
    lastReviewAt: card.last_review ? card.last_review.toISOString() : null,
  };
}

function stateToCard(s: FsrsCardState): Card {
  const due = new Date(s.dueAt);
  const lastReview = s.lastReviewAt ? new Date(s.lastReviewAt) : undefined;
  return {
    due: Number.isFinite(due.getTime()) ? due : new Date(),
    stability: Number(s.stability) || 0,
    difficulty: Number(s.difficulty) || 0,
    scheduled_days: Math.max(0, Number(s.scheduledDays) || 0),
    reps: Math.max(0, Math.floor(Number(s.reps) || 0)),
    lapses: Math.max(0, Math.floor(Number(s.lapses) || 0)),
    learning_steps: Math.max(0, Math.floor(Number(s.learningSteps) || 0)),
    state: (Number(s.state) || 0) as State,
    last_review: lastReview && Number.isFinite(lastReview.getTime()) ? lastReview : undefined,
  };
}

/** 新卡 FSRS 初始状态：立即到期。 */
export function newFsrsState(now: Date = new Date()): FsrsCardState {
  return cardToState(createEmptyCard(now));
}

/** 解析落库的 fsrs_json；非法/为空返回 null（调用方走 SM-2 转换或新卡）。 */
export function parseFsrsState(raw: unknown): FsrsCardState | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const dueAt = String(obj.dueAt || '');
    if (!dueAt || !Number.isFinite(Date.parse(dueAt))) return null;
    return {
      dueAt,
      stability: Number(obj.stability) || 0,
      difficulty: Number(obj.difficulty) || 0,
      scheduledDays: Math.max(0, Number(obj.scheduledDays) || 0),
      reps: Math.max(0, Math.floor(Number(obj.reps) || 0)),
      lapses: Math.max(0, Math.floor(Number(obj.lapses) || 0)),
      learningSteps: Math.max(0, Math.floor(Number(obj.learningSteps) || 0)),
      state: Math.max(0, Math.min(3, Math.floor(Number(obj.state) || 0))),
      lastReviewAt: obj.lastReviewAt ? String(obj.lastReviewAt) : null,
    };
  } catch {
    return null;
  }
}

export function serializeFsrsState(s: FsrsCardState): string {
  return JSON.stringify(s);
}

export interface Sm2CardLike {
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  dueAt: string;
  lastReviewedAt: string | null;
  wrongCount?: number;
}

/**
 * 旧 SM-2 状态 → FSRS 状态（一次性近似迁移）：
 * - 从未复习过的卡直接是 FSRS 新卡；
 * - 已复习的卡：stability 取当前间隔天数（下限 0.5），difficulty 由 ease 线性映射
 *   （ease 2.8→约 4.8，2.5→5.5，1.3→约 8.1，钳制 1-10），due_at 原样保留，
 *   迁移当下不改变任何卡的到期时间；reps/lapses 沿用旧计数。
 */
export function fsrsFromSm2(sm2: Sm2CardLike, now: Date = new Date()): FsrsCardState {
  const reps = Math.max(0, Math.floor(Number(sm2.repetitions) || 0));
  if (reps === 0 && !sm2.lastReviewedAt) return newFsrsState(now);
  const intervalDays = Math.max(0, Number(sm2.intervalDays) || 0);
  const ease = Number(sm2.easeFactor) || 2.5;
  const difficulty = Math.max(1, Math.min(10, 11 - ease * 2.2));
  const dueMs = Date.parse(String(sm2.dueAt || ''));
  return {
    dueAt: Number.isFinite(dueMs) ? new Date(dueMs).toISOString() : now.toISOString(),
    stability: Math.max(0.5, intervalDays || 1),
    difficulty,
    scheduledDays: intervalDays,
    reps,
    lapses: Math.max(0, Math.floor(Number(sm2.wrongCount) || 0)),
    learningSteps: 0,
    state: State.Review,
    lastReviewAt: sm2.lastReviewedAt || null,
  };
}

/** FSRS 调度：给定当前状态与 quality（0-5），返回新状态。 */
export function scheduleFsrs(
  current: FsrsCardState,
  quality: number,
  now: Date = new Date(),
): FsrsScheduleResult {
  const grade = gradeFromQuality(quality);
  const { card } = scheduler.next(stateToCard(current), now, GRADE_TO_RATING[grade]);
  const state = cardToState(card);
  return {
    state,
    correct: grade !== 'again',
    intervalDays: state.scheduledDays,
    dueAt: state.dueAt,
    lastReviewedAt: now.toISOString(),
  };
}

function intervalLabel(dueAt: string, now: Date, scheduledDays: number): string {
  if (scheduledDays >= 1) return `${scheduledDays} 天`;
  const diffMs = Date.parse(dueAt) - now.getTime();
  const minutes = Math.max(1, Math.round(diffMs / 60000));
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.round((minutes / 60) * 10) / 10;
  return `${hours} 小时`;
}

/** 四档预览：每档选了之后下次到期时间与间隔标签（前端按钮文案用）。 */
export function previewFsrs(current: FsrsCardState, now: Date = new Date()): FsrsPreview {
  const preview = scheduler.repeat(stateToCard(current), now);
  const item = (grade: FsrsGrade): FsrsPreviewItem => {
    const s = cardToState(preview[GRADE_TO_RATING[grade]].card);
    return { dueAt: s.dueAt, scheduledDays: s.scheduledDays, label: intervalLabel(s.dueAt, now, s.scheduledDays) };
  };
  return { again: item('again'), hard: item('hard'), good: item('good'), easy: item('easy') };
}

/** 距上次复习的预计记忆保持率（0-1）；新卡返回 1。供队列排序/展示参考。 */
export function retrievabilityOf(current: FsrsCardState, now: Date = new Date()): number {
  try {
    const r = scheduler.retrievability(stateToCard(current), now);
    return Number.isFinite(r) ? Math.max(0, Math.min(1, r)) : 1;
  } catch {
    return 1;
  }
}

export { DAY_MS as FSRS_DAY_MS };
