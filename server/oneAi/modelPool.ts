import type { CanonicalModelRecord, ModelEndpointRecord } from './types.ts';
import type {
  ModelCapabilityTag,
  ModelPoolEntry,
  ModelRateMetadata,
  PromotionStage,
} from './factoryTypes.ts';

export const ALLOWED_PROMOTION_TRANSITIONS: Record<PromotionStage, readonly PromotionStage[]> = {
  candidate: ['basic_tested', 'review_due'],
  basic_tested: ['specialized_tested', 'review_due'],
  specialized_tested: ['canary', 'review_due'],
  canary: ['stable', 'review_due'],
  stable: ['review_due'],
  review_due: ['candidate', 'basic_tested', 'specialized_tested'],
};

export interface EndpointPoolExtra {
  promotionStage?: PromotionStage;
  capabilityTags?: ModelCapabilityTag[];
  rpmLimit?: number | null;
  tpmLimit?: number | null;
  rpdLimit?: number | null;
  quotaVerifiedAt?: string | null;
  quotaSource?: string | null;
}

export interface EvalEvidenceSummary {
  hasBasicEval: boolean;
  hasSpecializedEval: boolean;
  latestOverallScore: number | null;
  latestCodingScore: number | null;
  latestReasoningScore: number | null;
  latestMultilingualScore: number | null;
  lastEvalAt: string | null;
}

export function deriveCapabilityTags(
  canonical: CanonicalModelRecord,
  endpoint: ModelEndpointRecord,
  evidence?: EvalEvidenceSummary
): ModelCapabilityTag[] {
  const tags = new Set<ModelCapabilityTag>();
  const modelKey = (canonical.canonicalId + ' ' + canonical.family + ' ' + endpoint.upstreamModelId).toLowerCase();
  const langs = (canonical.supportedLanguages || []).map((l) => l.toLowerCase());

  tags.add('general');

  if (
    canonical.category === 'reasoning' ||
    /(r1|reason|think|o1|o3|qwq|deepseek-r)/i.test(modelKey) ||
    (evidence?.latestReasoningScore ?? 0) >= 75
  ) {
    tags.add('reasoning');
  }
  if (
    canonical.category === 'code' ||
    canonical.supportsCode ||
    /(coder|code|devstral|qwen3-coder|deepseek-v3|sonnet)/i.test(modelKey) ||
    (evidence?.latestCodingScore ?? 0) >= 75
  ) {
    tags.add('coding');
  }
  if (canonical.supportsTools && canonical.contextLength >= 32_768) {
    tags.add('research');
  }
  if (
    langs.some((l) => l.startsWith('zh')) ||
    /(qwen|deepseek|glm|zhipu|ernie|yi|moonshot|kimi|doubao|baichuan)/i.test(modelKey)
  ) {
    tags.add('chinese');
  }
  if (
    langs.some((l) => l.startsWith('ar')) ||
    /(jais|acegpt|command-r|qwen|gemini|llama-3|gemma|aya|mistral|gpt)/i.test(modelKey) ||
    (evidence?.latestMultilingualScore ?? 0) >= 75
  ) {
    tags.add('arabic_multilingual');
  }
  if (
    endpoint.avgTtftMs <= 900 ||
    endpoint.avgTps >= 80 ||
    /(flash|mini|instant|nano|lite|8b|fast|lightning|turbo)/i.test(modelKey)
  ) {
    tags.add('fast');
  }
  if (canonical.contextLength >= 65_536) {
    tags.add('long_context');
  }
  if (canonical.supportsImages || canonical.category === 'vision') {
    tags.add('vision');
  }
  if (canonical.supportsAudio || canonical.category === 'audio' || canonical.category === 'tts') {
    tags.add('audio');
  }

  return [...tags];
}

export function computePromotionEligibility(
  currentStage: PromotionStage,
  endpoint: ModelEndpointRecord,
  evidence?: EvalEvidenceSummary
): { next: PromotionStage | null; blockers: string[] } {
  const blockers: string[] = [];
  if (!endpoint.enabled) {
    blockers.push('endpoint_disabled');
  }
  if (endpoint.healthStatus === 'offline' || endpoint.healthStatus === 'cooldown') {
    blockers.push('health_' + endpoint.healthStatus);
  }
  if (endpoint.consecutiveFailures >= 3) {
    blockers.push('consecutive_failures_high');
  }

  if (currentStage === 'review_due') {
    return { next: blockers.length === 0 && endpoint.lastTestedAt ? 'basic_tested' : 'candidate', blockers };
  }
  if (currentStage === 'candidate') {
    if (!endpoint.lastTestedAt) blockers.push('probe_not_run');
    return { next: blockers.length === 0 ? 'basic_tested' : null, blockers };
  }
  if (currentStage === 'basic_tested') {
    if (!evidence?.hasSpecializedEval) blockers.push('specialized_eval_required');
    if ((evidence?.latestOverallScore ?? endpoint.qualityScore) < 65) blockers.push('eval_score_below_65');
    return { next: blockers.length === 0 ? 'specialized_tested' : null, blockers };
  }
  if (currentStage === 'specialized_tested') {
    if (endpoint.healthStatus !== 'healthy') blockers.push('requires_healthy_status');
    if ((evidence?.latestOverallScore ?? endpoint.qualityScore) < 72) blockers.push('eval_score_below_72');
    return { next: blockers.length === 0 ? 'canary' : null, blockers };
  }
  if (currentStage === 'canary') {
    if (endpoint.approvalStatus !== 'approved') blockers.push('approval_not_active');
    if (endpoint.healthStatus !== 'healthy') blockers.push('requires_healthy_status');
    if (endpoint.consecutiveFailures > 0) blockers.push('zero_consecutive_failures_required');
    if ((evidence?.latestOverallScore ?? endpoint.qualityScore) < 75) blockers.push('eval_score_below_75');
    return { next: blockers.length === 0 ? 'stable' : null, blockers };
  }
  return { next: null, blockers };
}

export function validatePromotionTransition(
  fromStage: PromotionStage,
  toStage: PromotionStage,
  endpoint: ModelEndpointRecord,
  evidence?: EvalEvidenceSummary
): { ok: boolean; reason?: string } {
  const allowed = ALLOWED_PROMOTION_TRANSITIONS[fromStage] || [];
  if (!allowed.includes(toStage)) {
    return { ok: false, reason: `Transition ${fromStage} -> ${toStage} is not allowed.` };
  }
  if (toStage === 'review_due' || toStage === 'candidate') {
    return { ok: true };
  }
  if (toStage === 'basic_tested' && !endpoint.lastTestedAt) {
    return { ok: false, reason: 'Probe health check must run before promoting to basic_tested.' };
  }
  if (toStage === 'specialized_tested' && !evidence?.hasSpecializedEval) {
    return { ok: false, reason: 'Specialized evaluation evidence is required before promoting to specialized_tested.' };
  }
  if (toStage === 'canary') {
    if (endpoint.healthStatus !== 'healthy') {
      return { ok: false, reason: 'Endpoint must be healthy before entering canary.' };
    }
    if ((evidence?.latestOverallScore ?? endpoint.qualityScore) < 70) {
      return { ok: false, reason: 'Evaluation score must be at least 70 before entering canary.' };
    }
  }
  if (toStage === 'stable') {
    if (endpoint.approvalStatus !== 'approved' || endpoint.healthStatus !== 'healthy') {
      return { ok: false, reason: 'Endpoint must be approved active and healthy before promoting to stable.' };
    }
    if (!evidence?.hasSpecializedEval || (evidence?.latestOverallScore ?? endpoint.qualityScore) < 75) {
      return { ok: false, reason: 'Verified eval score >= 75 is required before promoting to stable.' };
    }
  }
  return { ok: true };
}

export function buildModelPoolEntry(
  canonical: CanonicalModelRecord,
  endpoint: ModelEndpointRecord,
  extra?: EndpointPoolExtra,
  evidence?: EvalEvidenceSummary
): ModelPoolEntry {
  const capabilityTags =
    extra?.capabilityTags && extra.capabilityTags.length > 0
      ? [...new Set(extra.capabilityTags)]
      : deriveCapabilityTags(canonical, endpoint, evidence);

  const promotionStage: PromotionStage = extra?.promotionStage || (
    endpoint.healthStatus === 'offline' || endpoint.consecutiveFailures >= 3
      ? 'review_due'
      : endpoint.approvalStatus === 'approved' && endpoint.lastTestedAt && evidence?.hasSpecializedEval && (evidence.latestOverallScore ?? 0) >= 75
        ? 'stable'
        : endpoint.lastTestedAt && evidence?.hasSpecializedEval
          ? 'specialized_tested'
          : endpoint.lastTestedAt
            ? 'basic_tested'
            : 'candidate'
  );

  const eligibility = computePromotionEligibility(promotionStage, endpoint, evidence);

  const quotaVerifiedAt = extra?.quotaVerifiedAt || endpoint.freeQuotaUpdatedAt || null;
  const rateMetadata: ModelRateMetadata = {
    rpmLimit: extra?.rpmLimit ?? null,
    tpmLimit: extra?.tpmLimit ?? null,
    rpdLimit: extra?.rpdLimit ?? null,
    quotaVerifiedAt: quotaVerifiedAt || null,
    quotaSource: extra?.quotaSource || (endpoint.freeQuotaNote ? 'endpoint_metadata' : null),
    verified: Boolean(quotaVerifiedAt && (extra?.rpmLimit || extra?.tpmLimit || extra?.rpdLimit)),
  };

  return {
    endpointId: endpoint.endpointId,
    canonicalId: endpoint.canonicalId,
    providerId: endpoint.providerId,
    upstreamModelId: endpoint.upstreamModelId,
    displayName: canonical.displayName,
    family: canonical.family,
    isFreeTier: endpoint.isFreeTier,
    approvalStatus: endpoint.approvalStatus,
    enabled: endpoint.enabled,
    healthStatus: endpoint.healthStatus,
    cooldownUntil: endpoint.cooldownUntil,
    consecutiveFailures: endpoint.consecutiveFailures,
    avgTtftMs: endpoint.avgTtftMs,
    avgTps: endpoint.avgTps,
    qualityScore: endpoint.qualityScore,
    toolReliabilityScore: endpoint.toolReliabilityScore,
    contextLength: canonical.contextLength,
    maxOutputTokens: canonical.maxOutputTokens,
    supportsStreaming: canonical.supportsStreaming,
    supportsTools: canonical.supportsTools,
    supportsStructuredOutput: canonical.supportsStructuredOutput,
    supportsImages: canonical.supportsImages,
    supportsAudio: canonical.supportsAudio,
    supportsVideo: canonical.supportsVideo,
    supportedLanguages: canonical.supportedLanguages || [],
    capabilityTags,
    promotionStage,
    promotionEligibleNext: eligibility.next,
    promotionBlockers: eligibility.blockers,
    rateMetadata,
    lastTestedAt: endpoint.lastTestedAt,
    lastErrorCategory: endpoint.lastErrorCategory,
    lastErrorMessage: endpoint.lastErrorMessage,
    updatedAt: endpoint.updatedAt,
  };
}

export interface CapabilityRequirement {
  minContextLength?: number;
  requiresVision?: boolean;
  requiresTools?: boolean;
  requiresStructuredOutput?: boolean;
  requiresStreaming?: boolean;
  requiresAudio?: boolean;
}

export function isFallbackCompatible(
  canonical: CanonicalModelRecord,
  req: CapabilityRequirement
): { compatible: boolean; notes: string[] } {
  const notes: string[] = [];
  if (req.requiresVision && !canonical.supportsImages) notes.push('missing_vision');
  if (req.requiresTools && !canonical.supportsTools) notes.push('missing_tools');
  if (req.requiresStructuredOutput && !canonical.supportsStructuredOutput) notes.push('missing_structured_output');
  if (req.requiresStreaming && !canonical.supportsStreaming) notes.push('missing_streaming');
  if (req.requiresAudio && !canonical.supportsAudio) notes.push('missing_audio');
  if (typeof req.minContextLength === 'number' && canonical.contextLength < req.minContextLength) {
    notes.push(`context_too_small_${canonical.contextLength}<${req.minContextLength}`);
  }
  return { compatible: notes.length === 0, notes };
}
