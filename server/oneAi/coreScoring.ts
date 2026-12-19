import type { AiTaskType, EvaluationRunRecord } from './types.ts';

export type CoreCapabilityKey = 'reasoning' | 'coding' | 'multilingual' | 'structured' | 'general';

/**
 * Maps an actual endpoint evaluation to the task family it can inform.
 * A missing evaluation is null (never a fabricated zero score).
 */
export function getTaskEvaluationScore(
  evaluation: EvaluationRunRecord | null | undefined,
  taskType: AiTaskType
): number | null {
  // The current endpoint baseline is only five cases. Show those results in the
  // dashboard, but do not let such a small sample change production routing.
  if (!evaluation || evaluation.totalCases < 12) return null;

  let value: number;
  switch (taskType) {
    case 'C':
    case 'M':
      value = evaluation.reasoningScore;
      break;
    case 'D':
      value = evaluation.codingScore;
      break;
    case 'E':
    case 'F':
      value = evaluation.multilingualScore;
      break;
    case 'K':
      value = evaluation.jsonSchemaScore;
      break;
    default:
      value = evaluation.overallScore;
      break;
  }

  if (!Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, value));
}

export function getCapabilityScore(
  evaluation: EvaluationRunRecord | null | undefined,
  capability: CoreCapabilityKey
): number | null {
  if (!evaluation) return null;
  const value = capability === 'general'
    ? evaluation.overallScore
    : capability === 'reasoning'
      ? evaluation.reasoningScore
      : capability === 'coding'
        ? evaluation.codingScore
        : capability === 'multilingual'
          ? evaluation.multilingualScore
          : evaluation.jsonSchemaScore;
  if (!Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, value));
}
