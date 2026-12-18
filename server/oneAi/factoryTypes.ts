export type ModelCapabilityTag =
  | 'reasoning'
  | 'coding'
  | 'research'
  | 'chinese'
  | 'arabic_multilingual'
  | 'fast'
  | 'long_context'
  | 'vision'
  | 'audio'
  | 'general';

export const ALL_CAPABILITY_TAGS: readonly ModelCapabilityTag[] = [
  'reasoning',
  'coding',
  'research',
  'chinese',
  'arabic_multilingual',
  'fast',
  'long_context',
  'vision',
  'audio',
  'general',
] as const;

export const CAPABILITY_TAG_LABELS: Record<ModelCapabilityTag, { zh: string; en: string }> = {
  reasoning: { zh: '逻辑推理', en: 'Reasoning' },
  coding: { zh: '代码工程', en: 'Coding' },
  research: { zh: '搜索与研究', en: 'Research' },
  chinese: { zh: '中文', en: 'Chinese' },
  arabic_multilingual: { zh: '阿语与多语', en: 'Arabic & Multilingual' },
  fast: { zh: '快速响应', en: 'Fast Response' },
  long_context: { zh: '长文本分析', en: 'Long Context' },
  vision: { zh: '视觉理解', en: 'Vision' },
  audio: { zh: '音频与语音', en: 'Audio & Speech' },
  general: { zh: '通用任务', en: 'General' },
};

export type PromotionStage =
  | 'candidate'
  | 'basic_tested'
  | 'specialized_tested'
  | 'canary'
  | 'stable'
  | 'review_due';

export const PROMOTION_STAGE_ORDER: readonly PromotionStage[] = [
  'candidate',
  'basic_tested',
  'specialized_tested',
  'canary',
  'stable',
  'review_due',
] as const;

export const PROMOTION_STAGE_LABELS: Record<PromotionStage, { zh: string; en: string }> = {
  candidate: { zh: '候选接入', en: 'Candidate' },
  basic_tested: { zh: '基础测试', en: 'Basic Tested' },
  specialized_tested: { zh: '专项测试', en: 'Specialized Tested' },
  canary: { zh: '小流量验证', en: 'Canary' },
  stable: { zh: '稳定使用', en: 'Stable' },
  review_due: { zh: '待复核', en: 'Review Due' },
};

export interface ModelRateMetadata {
  rpmLimit: number | null;
  tpmLimit: number | null;
  rpdLimit: number | null;
  quotaVerifiedAt: string | null;
  quotaSource: string | null;
  verified: boolean;
}

export interface ModelPoolEntry {
  endpointId: string;
  canonicalId: string;
  providerId: string;
  upstreamModelId: string;
  displayName: string;
  family: string;
  isFreeTier: boolean;
  approvalStatus: string;
  enabled: boolean;
  healthStatus: string;
  cooldownUntil: number;
  consecutiveFailures: number;
  avgTtftMs: number;
  avgTps: number;
  qualityScore: number;
  toolReliabilityScore: number;
  contextLength: number;
  maxOutputTokens: number;
  supportsStreaming: boolean;
  supportsTools: boolean;
  supportsStructuredOutput: boolean;
  supportsImages: boolean;
  supportsAudio: boolean;
  supportsVideo: boolean;
  supportedLanguages: string[];
  capabilityTags: ModelCapabilityTag[];
  promotionStage: PromotionStage;
  promotionEligibleNext: PromotionStage | null;
  promotionBlockers: string[];
  rateMetadata: ModelRateMetadata;
  lastTestedAt: string | null;
  lastErrorCategory: string | null;
  lastErrorMessage: string | null;
  updatedAt: string;
}

export interface RoutingFactorBreakdown {
  taskCapabilityFit: number;
  healthReliability: number;
  quotaHeadroom: number;
  rateConcurrencyFit: number;
  historicalQuality: number;
  latencyScore: number;
  contextFit: number;
  tokenCostScore: number;
  toolSupportFit: number;
  privacyFit: number;
  policyPreferenceBonus: number;
}

export interface RoutingCandidateExplain {
  endpointId: string;
  providerId: string;
  upstreamModelId: string;
  totalScore: number;
  compatible: boolean;
  compatibilityNotes: string[];
  promotionStage: PromotionStage;
  capabilityTags: ModelCapabilityTag[];
  factors: RoutingFactorBreakdown;
}

export interface RoutingDecisionRecord {
  decisionId: string;
  requestId: string;
  taskType: string;
  privacyMode: string;
  selectedEndpointId: string | null;
  selectedProviderId: string | null;
  selectedModelId: string | null;
  fallbackEndpointIds: string[];
  requiresTools: boolean;
  requiresVision: boolean;
  requiresStructuredOutput: boolean;
  estimatedInputTokens: number;
  multiExpertPlanned: boolean;
  crossCheckPlanned: boolean;
  failoverCount: number;
  totalMs: number;
  reason: string;
  candidates: RoutingCandidateExplain[];
  createdAt: string;
}

export type PipelineStageKey =
  | 'intake'
  | 'context_enrichment'
  | 'task_planning'
  | 'model_selection'
  | 'specialist_execution'
  | 'tool_verification'
  | 'cross_verification'
  | 'result_integration';

export type PipelineStageStatus = 'completed' | 'degraded' | 'skipped' | 'retried' | 'failed';

export interface PipelineStageTrace {
  stage: PipelineStageKey;
  labelZh: string;
  labelEn: string;
  status: PipelineStageStatus;
  durationMs: number;
  detail: string;
  expertCount?: number;
}

export interface CapabilityPipelineTraceRecord {
  traceId: string;
  requestId: string;
  taskType: string;
  mode: string;
  concurrencyUsed: number;
  maxConcurrencyAllowed: number;
  selectedEndpointId: string | null;
  fallbackCount: number;
  overallStatus: 'success' | 'degraded' | 'failed';
  totalMs: number;
  stages: PipelineStageTrace[];
  createdAt: string;
}

export interface CreditPolicyRecord {
  policyVersion: string;
  inputPer1kTokens: number;
  outputPer1kTokens: number;
  cachedPer1kTokens: number;
  toolCallFlatCredits: number;
  freeTierMultiplier: number;
  defaultGrantCredits: number;
  allowNegativeBalance: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface CreditAccountRecord {
  userId: string;
  userTier: string;
  balanceCredits: number;
  lifetimeGranted: number;
  lifetimeSpent: number;
  lifetimeRefunded: number;
  updatedAt: string;
}

export type CreditTxType = 'charge' | 'refund' | 'grant' | 'adjust';

export interface CreditTransactionRecord {
  txId: string;
  idempotencyKey: string | null;
  requestId: string | null;
  userId: string;
  txType: CreditTxType;
  creditsDelta: number;
  balanceAfter: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  upstreamCostUsd: number;
  policyVersion: string;
  taskType: string | null;
  providerId: string | null;
  endpointId: string | null;
  refTxId: string | null;
  note: string;
  status: 'settled' | 'refunded';
  createdAt: string;
}

export interface FactorySystemControls {
  maintenanceMode: boolean;
  maxConcurrentExperts: number;
  liveEvalEnabled: boolean;
  liveEvalDailyCap: number;
  strictCapabilityFallback: boolean;
  allowPaidOverflowGlobal: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface OfflineEvalMetrics {
  mode: 'mock-cassette';
  suiteVersion: string;
  totalCases: number;
  passedCases: number;
  successRate: number;
  accuracyRate: number;
  groundednessRate: number;
  toolSuccessRate: number;
  completionRate: number;
  p50Ms: number;
  p95Ms: number;
  avgTokens: number;
  recoveryRate: number;
  paidCalls: number;
}

export interface OfflineEvalCategoryBreakdown {
  category: 'coding' | 'reasoning' | 'arabic_zh_ar' | 'research' | 'tool_verify' | 'general';
  labelZh: string;
  labelEn: string;
  total: number;
  passed: number;
  baselineScore: number;
  pipelineScore: number;
  avgTokens: number;
  avgMs: number;
}

export interface OfflineEvalReport {
  runId: string;
  suiteVersion: string;
  mode: 'mock-cassette';
  generatedAt: string;
  baseline: OfflineEvalMetrics;
  pipeline: OfflineEvalMetrics;
  categories: OfflineEvalCategoryBreakdown[];
  liveEvalStatus: 'pending_live_eval' | 'disabled_by_policy';
  cases: Array<{
    id: string;
    category: OfflineEvalCategoryBreakdown['category'];
    title: string;
    baselinePassed: boolean;
    pipelinePassed: boolean;
    baselineMs: number;
    pipelineMs: number;
    baselineTokens: number;
    pipelineTokens: number;
    recoveredViaPipeline: boolean;
    groundedEvidence: string;
    paidCalls: number;
  }>;
}
