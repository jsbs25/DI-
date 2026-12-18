import crypto from 'node:crypto';
import type {
  AiTaskType,
  CanonicalModelRecord,
  ModelEndpointRecord,
  PrivacyMode,
  ProviderRecord,
  RoutingPolicyRecord,
} from './types.ts';
import type {
  ModelCapabilityTag,
  PromotionStage,
  RoutingCandidateExplain,
  RoutingDecisionRecord,
  RoutingFactorBreakdown,
} from './factoryTypes.ts';
import { deriveCapabilityTags, isFallbackCompatible } from './modelPool.ts';
import { shouldEnableCrossCheck } from './capabilityEngine.ts';

const TASK_TO_CAPABILITY_TAG: Record<AiTaskType, ModelCapabilityTag> = {
  A: 'general',
  B: 'fast',
  C: 'reasoning',
  D: 'coding',
  E: 'arabic_multilingual',
  F: 'arabic_multilingual',
  G: 'research',
  H: 'long_context',
  I: 'vision',
  J: 'audio',
  K: 'general',
  L: 'chinese',
  M: 'reasoning',
  N: 'fast',
  O: 'long_context',
};

export interface ScoredCandidateInput {
  endpoint: ModelEndpointRecord;
  canonical: CanonicalModelRecord;
  provider: ProviderRecord;
  score: number;
  promotionStage?: PromotionStage;
  capabilityTags?: ModelCapabilityTag[];
  rpmLimit?: number | null;
}

export function buildRoutingDecisionRecord(input: {
  requestId: string;
  taskType: AiTaskType;
  privacyMode: PrivacyMode;
  policy: RoutingPolicyRecord;
  candidates: ScoredCandidateInput[];
  selectedEndpointId: string | null;
  estimatedInputTokens: number;
  hasImages: boolean;
  requiresTools: boolean;
  requiresStructuredOutput: boolean;
  failoverCount: number;
  totalMs: number;
  reason?: string;
}): RoutingDecisionRecord {
  const desiredTag = TASK_TO_CAPABILITY_TAG[input.taskType] || 'general';
  const explained: RoutingCandidateExplain[] = input.candidates.map((c) => {
    const tags =
      c.capabilityTags && c.capabilityTags.length > 0
        ? c.capabilityTags
        : deriveCapabilityTags(c.canonical, c.endpoint);
    const compat = isFallbackCompatible(c.canonical, {
      minContextLength: Math.max(input.estimatedInputTokens + 512, 1024),
      requiresVision: input.hasImages,
      requiresTools: input.requiresTools,
      requiresStructuredOutput: input.requiresStructuredOutput,
    });

    const stage: PromotionStage = c.promotionStage || (
      c.endpoint.healthStatus === 'offline' || c.endpoint.consecutiveFailures >= 3
        ? 'review_due'
        : c.endpoint.approvalStatus === 'approved' && c.endpoint.lastTestedAt
          ? 'basic_tested'
          : 'candidate'
    );

    const factors: RoutingFactorBreakdown = {
      taskCapabilityFit: tags.includes(desiredTag) ? 100 : tags.includes('general') ? 65 : 40,
      healthReliability:
        c.endpoint.healthStatus === 'healthy'
          ? Math.max(40, 100 - c.endpoint.consecutiveFailures * 15)
          : c.endpoint.healthStatus === 'degraded'
            ? 35
            : 15,
      quotaHeadroom: c.endpoint.isFreeTier ? (c.endpoint.consecutiveFailures > 0 ? 55 : 90) : 70,
      rateConcurrencyFit: c.rpmLimit ? Math.min(100, Math.round(Math.log10(Math.max(10, c.rpmLimit)) * 45)) : 70,
      historicalQuality: Math.round(Math.min(100, Math.max(10, c.endpoint.qualityScore))),
      latencyScore: Math.round(Math.max(5, 100 - Math.min(95, (c.endpoint.avgTtftMs / 3500) * 100))),
      contextFit: c.canonical.contextLength >= input.estimatedInputTokens * 2 ? 100 : c.canonical.contextLength >= input.estimatedInputTokens ? 75 : 10,
      tokenCostScore: c.endpoint.isFreeTier ? 100 : Math.max(5, Math.round(100 - (c.endpoint.inputPricePer1m * 0.3 + c.endpoint.outputPricePer1m * 0.7) * 10)),
      toolSupportFit: input.requiresTools ? (c.canonical.supportsTools ? Math.round(c.endpoint.toolReliabilityScore) : 0) : 80,
      privacyFit:
        input.privacyMode === 'strict_zdr'
          ? c.endpoint.dataRetentionPolicy === 'zdr'
            ? 100
            : 25
          : !c.endpoint.mayTrainOnPrompts
            ? 90
            : 50,
      policyPreferenceBonus: input.policy.preferredFamilies.includes(c.canonical.family) ? 8 : 0,
    };

    return {
      endpointId: c.endpoint.endpointId,
      providerId: c.provider.id,
      upstreamModelId: c.endpoint.upstreamModelId,
      totalScore: Number(c.score.toFixed(2)),
      compatible: compat.compatible,
      compatibilityNotes: compat.notes,
      promotionStage: stage,
      capabilityTags: tags,
      factors,
    };
  });

  const selected = explained.find((e) => e.endpointId === input.selectedEndpointId) || explained[0] || null;
  const fallbackEndpointIds = explained
    .filter((e) => e.endpointId !== selected?.endpointId && e.compatible)
    .map((e) => e.endpointId);

  const multiExpertPlanned = ['C', 'D', 'G', 'H', 'M'].includes(input.taskType) && input.requiresTools;
  const crossCheck = shouldEnableCrossCheck({
    taskType: input.taskType,
    requiresTools: input.requiresTools,
    hasObjectiveEvidence: input.requiresTools || input.taskType === 'G' || input.taskType === 'M',
  });

  const defaultReason = selected
    ? `Selected ${selected.providerId}/${selected.upstreamModelId} for task ${input.taskType} (${desiredTag}); score=${selected.totalScore}; compatibleFallbacks=${fallbackEndpointIds.length}; failoverCount=${input.failoverCount}.`
    : `No compatible healthy endpoint found for task ${input.taskType} (${desiredTag}).`;

  return {
    decisionId: `rdec_${crypto.randomBytes(6).toString('hex')}`,
    requestId: input.requestId,
    taskType: input.taskType,
    privacyMode: input.privacyMode,
    selectedEndpointId: selected?.endpointId || null,
    selectedProviderId: selected?.providerId || null,
    selectedModelId: selected?.upstreamModelId || null,
    fallbackEndpointIds,
    requiresTools: input.requiresTools,
    requiresVision: input.hasImages,
    requiresStructuredOutput: input.requiresStructuredOutput,
    estimatedInputTokens: input.estimatedInputTokens,
    multiExpertPlanned,
    crossCheckPlanned: crossCheck.enabled,
    failoverCount: input.failoverCount,
    totalMs: Math.max(0, Math.round(input.totalMs)),
    reason: input.reason || defaultReason,
    candidates: explained,
    createdAt: new Date().toISOString(),
  };
}
