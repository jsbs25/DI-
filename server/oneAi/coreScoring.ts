import type { AiTaskType, EvaluationRunRecord } from './types.ts';

export type CoreCapabilityKey = 'reasoning' | 'coding' | 'multilingual' | 'structured' | 'general';

/**
 * Maps an actual endpoint evaluation to the task family it can inform.
 * A missing evaluation is null (never a fabricated zero score).
 */
export function hasSufficientTaskEvidence(
  evaluation: EvaluationRunRecord | null | undefined,
  taskType: AiTaskType
): boolean {
  if (!evaluation || evaluation.totalCases < 12) return false;
  const requiredDimension = taskType === 'C' || taskType === 'M'
    ? 'reasoning'
    : taskType === 'D'
      ? 'coding'
      : taskType === 'E' || taskType === 'F'
        ? 'multilingual'
        : taskType === 'K'
          ? 'json'
          : null;
  if (!requiredDimension) return true;
  try {
    const report = JSON.parse(evaluation.reportJson) as Array<{ dimension?: string }>;
    return Array.isArray(report) && report.filter((item) => item?.dimension === requiredDimension).length >= 3;
  } catch {
    return false;
  }
}

export function getTaskEvaluationScore(
  evaluation: EvaluationRunRecord | null | undefined,
  taskType: AiTaskType
): number | null {
  // Require at least 12 total cases and at least 3 cases for the task's own
  // benchmark dimension. Small or malformed samples never affect production routing.
  if (!hasSufficientTaskEvidence(evaluation, taskType)) return null;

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
