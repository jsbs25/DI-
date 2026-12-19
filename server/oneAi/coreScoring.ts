import type { AiTaskType, CanonicalModelRecord, EvaluationRunRecord } from './types.ts';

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
  // Narrow nullable records explicitly, then require sufficient evidence in this task dimension.
  if (!evaluation) return null;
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


export type CoreModelCapabilityInput = Pick<
  CanonicalModelRecord,
  | 'supportsImages'
  | 'supportsAudio'
  | 'supportsVideo'
  | 'supportsStreaming'
  | 'supportsTools'
  | 'supportsStructuredOutput'
  | 'supportsCode'
  | 'contextLength'
  | 'supportedLanguages'
>;

export interface CoreModelCapabilities {
  images: boolean;
  audio: boolean;
  video: boolean;
  streaming: boolean;
  tools: boolean;
  structuredOutput: boolean;
  code: boolean;
  contextLength: number;
  languages: string[];
}

/** Normalize catalog metadata; unknown capabilities remain false rather than being inferred. */
export function getModelCapabilities(
  model: CoreModelCapabilityInput | null | undefined
): CoreModelCapabilities {
  return {
    images: model?.supportsImages === true,
    audio: model?.supportsAudio === true,
    video: model?.supportsVideo === true,
    streaming: model?.supportsStreaming === true,
    tools: model?.supportsTools === true,
    structuredOutput: model?.supportsStructuredOutput === true,
    code: model?.supportsCode === true,
    contextLength: Number.isFinite(model?.contextLength) ? Math.max(0, model!.contextLength) : 0,
    languages: Array.isArray(model?.supportedLanguages)
      ? model!.supportedLanguages.filter((item) => typeof item === 'string' && item.trim()).slice(0, 8)
      : [],
  };
}
