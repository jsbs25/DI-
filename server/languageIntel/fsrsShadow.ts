/**
 * ONE LANGUAGE INTELLIGENCE · fsrsShadow.ts
 * FSRS 影子调度：新旧调度差异日志 + 进程内指标（只观测，不改排期）。
 *
 * 背景：FSRS（fsrs.ts，ts-fsrs MIT）已是默认权威调度（ONE_FSRS_SCHEDULER
 * 默认开，=0 回滚 SM-2），但此前没有任何新旧差异观测——切换/回滚决策
 * 只能凭感觉。本模块在每次生词卡 / 错题复习时，用同一张卡的复习前状态
 * 同时算 SM-2 与 FSRS 两个结果，记录间隔/到期差异：
 * - 权威结果由调用方原路径决定并落库，本模块的结果永不写回 due_at /
 *   fsrs_json / SM-2 列，用户看到的复习顺序零变化；
 * - 影子计算任何异常都吞掉（返回 null），绝不影响复习本身；
 * - 日志只含调度数字（kind/quality/间隔/差异分桶），不含单词、句子、
 *   user_id 等内容或身份信息；
 * - 指标为进程内聚合（重启清零），供后续判断 FSRS 相对 SM-2 是系统性
 *   拉长还是缩短间隔；持久化分析看结构化日志行 [FSRS:shadow]。
 *
 * 注意口径：FSRS 权威期间 SM-2 列（repetitions/interval_days）同步写回
 * 的是 FSRS 结果（见 vocabulary.reviewCard），故 SM-2 影子是从该近似
 * 状态出发的反事实估计，不是「若一直用 SM-2」的精确回放；差异趋势
 * 仍可比，绝对值解读时需知此近似。错题无 SM-2 状态，旧行为是
 * 「未解决即到期」（间隔 0），影子对比以此为旧基线。
 *
 * 开关 ONE_FSRS_SHADOW 默认开，env=0 完全停用（零日志零指标）。
 */
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import { gradeFromQuality, scheduleFsrs, type FsrsCardState, type FsrsGrade } from './fsrs.ts';
import { scheduleReview, type SrsCardState } from './srs.ts';

export function isFsrsShadowEnabled(): boolean {
  return isOneAiSwitchOn('ONE_FSRS_SHADOW');
}

export type ShadowKind = 'vocab' | 'error';
export type ShadowBucket = 'agree' | 'fsrs_longer' | 'fsrs_shorter';

export interface FsrsShadowDiff {
  kind: ShadowKind;
  /** 本次复习实际落库的权威调度器。 */
  authoritative: 'fsrs' | 'sm2' | 'legacy';
  quality: number;
  grade: FsrsGrade;
  sm2IntervalDays: number;
  fsrsIntervalDays: number;
  /** fsrs - sm2（天）；正数 = FSRS 排得更晚。 */
  intervalDeltaDays: number;
  sm2DueAt: string;
  fsrsDueAt: string;
  /** fsrsDue - sm2Due（小时，保留 1 位小数）。 */
  dueDeltaHours: number;
  /** |intervalDelta| <= 1 天视为 agree。 */
  bucket: ShadowBucket;
  /** FSRS 预计记忆保持相关状态（观测用）。 */
  fsrsStability: number;
  fsrsDifficulty: number;
  at: string;
}

const HOUR_MS = 60 * 60 * 1000;

function bucketOf(deltaDays: number): ShadowBucket {
  if (Math.abs(deltaDays) <= 1) return 'agree';
  return deltaDays > 0 ? 'fsrs_longer' : 'fsrs_shorter';
}

/**
 * 纯函数：同一复习前状态 + 同一 quality，算 SM-2 与 FSRS 两路结果的差异。
 * sm2 为 null 表示旧基线无排期（错题 legacy：立即到期、间隔 0）。
 */
export function compareSchedulers(input: {
  kind: ShadowKind;
  authoritative: FsrsShadowDiff['authoritative'];
  sm2: SrsCardState | null;
  fsrs: FsrsCardState;
  quality: number;
  now?: Date;
}): FsrsShadowDiff {
  const now = input.now ?? new Date();
  const q = Math.max(0, Math.min(5, Math.round(Number(input.quality) || 0)));
  const fsrsResult = scheduleFsrs(input.fsrs, q, now);
  const sm2Result = input.sm2
    ? scheduleReview(input.sm2, q, now)
    : { intervalDays: 0, dueAt: now.toISOString() };
  const intervalDeltaDays = fsrsResult.intervalDays - sm2Result.intervalDays;
  const dueDeltaHours =
    Math.round(((Date.parse(fsrsResult.dueAt) - Date.parse(sm2Result.dueAt)) / HOUR_MS) * 10) / 10;
  return {
    kind: input.kind,
    authoritative: input.authoritative,
    quality: q,
    grade: gradeFromQuality(q),
    sm2IntervalDays: sm2Result.intervalDays,
    fsrsIntervalDays: fsrsResult.intervalDays,
    intervalDeltaDays,
    sm2DueAt: sm2Result.dueAt,
    fsrsDueAt: fsrsResult.dueAt,
    dueDeltaHours,
    bucket: bucketOf(intervalDeltaDays),
    fsrsStability: Math.round(fsrsResult.state.stability * 1000) / 1000,
    fsrsDifficulty: Math.round(fsrsResult.state.difficulty * 1000) / 1000,
    at: now.toISOString(),
  };
}

export interface FsrsShadowMetrics {
  total: number;
  byKind: Record<ShadowKind, number>;
  byBucket: Record<ShadowBucket, number>;
  byGrade: Record<FsrsGrade, number>;
  /** intervalDeltaDays 均值（天）；无样本为 0。 */
  meanIntervalDeltaDays: number;
  /** |intervalDeltaDays| 均值（天）；无样本为 0。 */
  meanAbsIntervalDeltaDays: number;
  maxAbsIntervalDeltaDays: number;
  /** 最近一条差异（无则 null）。 */
  last: FsrsShadowDiff | null;
}

const metrics = {
  total: 0,
  byKind: { vocab: 0, error: 0 } as Record<ShadowKind, number>,
  byBucket: { agree: 0, fsrs_longer: 0, fsrs_shorter: 0 } as Record<ShadowBucket, number>,
  byGrade: { again: 0, hard: 0, good: 0, easy: 0 } as Record<FsrsGrade, number>,
  sumDelta: 0,
  sumAbsDelta: 0,
  maxAbsDelta: 0,
  last: null as FsrsShadowDiff | null,
};

export function getFsrsShadowMetrics(): FsrsShadowMetrics {
  const n = metrics.total;
  return {
    total: n,
    byKind: { ...metrics.byKind },
    byBucket: { ...metrics.byBucket },
    byGrade: { ...metrics.byGrade },
    meanIntervalDeltaDays: n ? Math.round((metrics.sumDelta / n) * 1000) / 1000 : 0,
    meanAbsIntervalDeltaDays: n ? Math.round((metrics.sumAbsDelta / n) * 1000) / 1000 : 0,
    maxAbsIntervalDeltaDays: metrics.maxAbsDelta,
    last: metrics.last,
  };
}

/** 仅供单测重置进程内指标。 */
export function resetFsrsShadowMetrics(): void {
  metrics.total = 0;
  metrics.byKind = { vocab: 0, error: 0 };
  metrics.byBucket = { agree: 0, fsrs_longer: 0, fsrs_shorter: 0 };
  metrics.byGrade = { again: 0, hard: 0, good: 0, easy: 0 };
  metrics.sumDelta = 0;
  metrics.sumAbsDelta = 0;
  metrics.maxAbsDelta = 0;
  metrics.last = null;
}

/**
 * 记录一次影子差异：聚合指标 + 结构化日志。开关关或任何异常都静默
 * 返回 null；本函数永不抛错、永不改排期，调用方无需 try/catch。
 */
export function recordFsrsShadowDiff(input: Parameters<typeof compareSchedulers>[0]): FsrsShadowDiff | null {
  try {
    if (!isFsrsShadowEnabled()) return null;
    const diff = compareSchedulers(input);
    metrics.total += 1;
    metrics.byKind[diff.kind] += 1;
    metrics.byBucket[diff.bucket] += 1;
    metrics.byGrade[diff.grade] += 1;
    metrics.sumDelta += diff.intervalDeltaDays;
    metrics.sumAbsDelta += Math.abs(diff.intervalDeltaDays);
    metrics.maxAbsDelta = Math.max(metrics.maxAbsDelta, Math.abs(diff.intervalDeltaDays));
    metrics.last = diff;
    console.info(`[FSRS:shadow] ${JSON.stringify(diff)}`);
    return diff;
  } catch {
    return null;
  }
}
