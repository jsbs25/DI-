import crypto from 'node:crypto';
import type {
  CapabilityPipelineTraceRecord,
  PipelineStageKey,
  PipelineStageStatus,
  PipelineStageTrace,
} from './factoryTypes.ts';

export const MAX_CONCURRENT_EXPERTS = 3;

const STAGE_LABELS: Record<PipelineStageKey, { zh: string; en: string }> = {
  intake: { zh: '请求接收', en: 'Intake' },
  context_enrichment: { zh: '上下文增强', en: 'Context Enrichment' },
  task_planning: { zh: '任务规划', en: 'Task Planning' },
  model_selection: { zh: '模型选择', en: 'Model Selection' },
  specialist_execution: { zh: '专家执行', en: 'Specialist Execution' },
  tool_verification: { zh: '工具实测', en: 'Tool Verification' },
  cross_verification: { zh: '交叉验证', en: 'Cross Verification' },
  result_integration: { zh: '最终交付', en: 'Final Delivery' },
};

export interface PipelineStageInput {
  stage: PipelineStageKey;
  status: PipelineStageStatus;
  durationMs: number;
  detail: string;
  expertCount?: number;
}

export function buildPipelineTrace(input: {
  requestId: string;
  taskType: string;
  mode: string;
  concurrencyUsed: number;
  maxConcurrencyAllowed?: number;
  selectedEndpointId: string | null;
  fallbackCount: number;
  overallStatus: 'success' | 'degraded' | 'failed';
  stages: PipelineStageInput[];
}): CapabilityPipelineTraceRecord {
  const maxCap = Math.max(1, Math.min(MAX_CONCURRENT_EXPERTS, input.maxConcurrencyAllowed ?? MAX_CONCURRENT_EXPERTS));
  const clampedConcurrency = Math.max(1, Math.min(maxCap, Math.floor(input.concurrencyUsed || 1)));
  const byKey = new Map<PipelineStageKey, PipelineStageInput>();
  for (const s of input.stages) {
    byKey.set(s.stage, s);
  }
  const orderedKeys: PipelineStageKey[] = [
    'intake',
    'context_enrichment',
    'task_planning',
    'model_selection',
    'specialist_execution',
    'tool_verification',
    'cross_verification',
    'result_integration',
  ];
  const stages: PipelineStageTrace[] = orderedKeys.map((key) => {
    const found = byKey.get(key);
    if (found) {
      return {
        stage: key,
        labelZh: STAGE_LABELS[key].zh,
        labelEn: STAGE_LABELS[key].en,
        status: found.status,
        durationMs: Math.max(0, Math.round(found.durationMs)),
        detail: String(found.detail || '').slice(0, 220),
        expertCount: found.expertCount,
      };
    }
    return {
      stage: key,
      labelZh: STAGE_LABELS[key].zh,
      labelEn: STAGE_LABELS[key].en,
      status: 'skipped',
      durationMs: 0,
      detail: 'not_required_for_task',
    };
  });
  const totalMs = stages.reduce((sum, s) => sum + s.durationMs, 0);
  return {
    traceId: `ptr_${crypto.randomBytes(6).toString('hex')}`,
    requestId: input.requestId,
    taskType: input.taskType,
    mode: input.mode,
    concurrencyUsed: clampedConcurrency,
    maxConcurrencyAllowed: maxCap,
    selectedEndpointId: input.selectedEndpointId,
    fallbackCount: Math.max(0, Math.floor(input.fallbackCount || 0)),
    overallStatus: input.overallStatus,
    totalMs,
    stages,
    createdAt: new Date().toISOString(),
  };
}

export function shouldEnableCrossCheck(input: {
  taskType: string;
  requiresTools: boolean;
  hasObjectiveEvidence: boolean;
  highStakes?: boolean;
}): { enabled: boolean; reason: string } {
  if (!input.hasObjectiveEvidence) {
    return { enabled: false, reason: 'no_objective_evidence_source' };
  }
  if (input.highStakes || ['C', 'D', 'G', 'M'].includes(input.taskType) || input.requiresTools) {
    return { enabled: true, reason: 'objective_evidence_available_for_complex_task' };
  }
  return { enabled: false, reason: 'fast_lane_simple_task' };
}
