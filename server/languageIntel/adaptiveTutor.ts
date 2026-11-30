/**
 * ONE 语言中心 · 陪练规则版自适应（Round 2B P1-3）
 *
 * 按学员最近 20 题正确率分三档，动态调整陪练的语速档、用词难度档、等待时长档。
 * 纯规则、零 AI 调用、付费 0；学员在设置里手动选的语速/熟练度优先于自适应
 * （overrides 覆盖）。数据攒够后再升级 IRT 校准（见研究 P1-3），本轮不做。
 *
 * 题目/练习的 CEFR/难度标签为增量字段：无标签时走默认档（按学员当前档匹配），
 * 不改既有考试整卷逻辑（languageExam.ts 仅增可选字段）。
 */

export type AccuracyTier = 'support' | 'steady' | 'challenge';
export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';

export interface AdaptiveTutorParams {
  tier: AccuracyTier;
  /** 最近样本正确率 0-1；无样本时为 null（走默认档） */
  accuracy: number | null;
  sampleSize: number;
  /** 语速倍率（与前端 SPEED_RATES 同尺：慢 0.85 / 正常 1.0 / 快 1.15） */
  speechRate: number;
  /** 用词难度档：1 基础高频词 / 2 日常进阶 / 3 复杂表达 */
  vocabLevel: 1 | 2 | 3;
  /** 学员开口前陪练等待时长（毫秒）：正确率低时多等一会，不抢话 */
  waitMs: number;
  /** 目标 CEFR 档（题目标签匹配用） */
  cefr: CefrLevel;
}

export interface AdaptiveOverrides {
  /** 学员手动选的语速倍率（既有设置 eo-tutor-speed），有则覆盖自适应语速 */
  speechRate?: number;
  /** 学员手动选的熟练度（beginner/intermediate/advanced），有则覆盖用词档与 CEFR */
  level?: 'beginner' | 'intermediate' | 'advanced';
}

export const ADAPTIVE_WINDOW = 20;
export const ADAPTIVE_MIN_SAMPLES = 5;

const TIER_PARAMS: Record<AccuracyTier, { speechRate: number; vocabLevel: 1 | 2 | 3; waitMs: number; cefr: CefrLevel }> = {
  // 正确率 < 60%：放慢、基础词、多等
  support: { speechRate: 0.85, vocabLevel: 1, waitMs: 6000, cefr: 'A2' },
  // 60%–85%：正常语速、日常进阶
  steady: { speechRate: 1.0, vocabLevel: 2, waitMs: 4000, cefr: 'B1' },
  // > 85%：稍快、复杂表达、少等
  challenge: { speechRate: 1.15, vocabLevel: 3, waitMs: 2500, cefr: 'B2' },
};

const LEVEL_TO_VOCAB: Record<NonNullable<AdaptiveOverrides['level']>, { vocabLevel: 1 | 2 | 3; cefr: CefrLevel }> = {
  beginner: { vocabLevel: 1, cefr: 'A2' },
  intermediate: { vocabLevel: 2, cefr: 'B1' },
  advanced: { vocabLevel: 3, cefr: 'B2' },
};

/** 最近结果正确率：只取最后 window 条；样本不足 minSamples 时返回 null（走默认档）。 */
export function recentAccuracy(
  results: boolean[],
  window: number = ADAPTIVE_WINDOW,
  minSamples: number = ADAPTIVE_MIN_SAMPLES
): { accuracy: number | null; sampleSize: number } {
  const arr = Array.isArray(results) ? results.filter((r) => typeof r === 'boolean') : [];
  const recent = arr.slice(-Math.max(1, window));
  if (recent.length < Math.max(1, minSamples)) return { accuracy: null, sampleSize: recent.length };
  const correct = recent.filter(Boolean).length;
  return { accuracy: correct / recent.length, sampleSize: recent.length };
}

export function tierForAccuracy(accuracy: number | null): AccuracyTier {
  if (accuracy === null || !Number.isFinite(accuracy)) return 'steady';
  if (accuracy < 0.6) return 'support';
  if (accuracy > 0.85) return 'challenge';
  return 'steady';
}

/**
 * 计算陪练自适应参数。overrides（学员既有手动设置）优先：
 * 手动语速覆盖 speechRate；手动熟练度覆盖 vocabLevel 与 cefr。
 * waitMs 始终由正确率档决定（等待时长没有手动设置项）。
 */
export function adaptiveTutorParams(
  results: boolean[],
  overrides: AdaptiveOverrides = {}
): AdaptiveTutorParams {
  const { accuracy, sampleSize } = recentAccuracy(results);
  const tier = tierForAccuracy(accuracy);
  const base = TIER_PARAMS[tier];
  const manual = overrides.level ? LEVEL_TO_VOCAB[overrides.level] : null;
  const speechRate =
    typeof overrides.speechRate === 'number' && Number.isFinite(overrides.speechRate)
      ? Math.max(0.65, Math.min(1.5, overrides.speechRate))
      : base.speechRate;
  return {
    tier,
    accuracy,
    sampleSize,
    speechRate,
    vocabLevel: manual ? manual.vocabLevel : base.vocabLevel,
    waitMs: base.waitMs,
    cefr: manual ? manual.cefr : base.cefr,
  };
}

/** CEFR 顺序值（A1=1 … C2=6），非法返回 0。 */
export function cefrRank(level: string | null | undefined): number {
  const order: CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
  const idx = order.indexOf(String(level || '').toUpperCase() as CefrLevel);
  return idx >= 0 ? idx + 1 : 0;
}

/**
 * 题目难度标签与学员档的匹配分（增量逻辑，无标签题目返回 0.5 中性分走默认档）：
 * 同档 1、差一档 0.7、差两档 0.4、更远 0.1。供练习选题排序用，不改考试组卷。
 */
export function questionMatchScore(
  questionCefr: string | null | undefined,
  learnerCefr: CefrLevel
): number {
  const q = cefrRank(questionCefr);
  if (q === 0) return 0.5;
  const diff = Math.abs(q - cefrRank(learnerCefr));
  if (diff === 0) return 1;
  if (diff === 1) return 0.7;
  if (diff === 2) return 0.4;
  return 0.1;
}
