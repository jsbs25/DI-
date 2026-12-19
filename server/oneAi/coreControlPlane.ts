import type {
  CanonicalModelRecord,
  EvaluationRunRecord,
  ModelEndpointRecord,
  ProviderRecord,
} from './types.ts';
import { oneAiDb } from './db.ts';
import { getCapabilityScore, getModelCapabilities, getTaskEvaluationScore, hasSufficientTaskEvidence, type CoreCapabilityKey } from './coreScoring.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';

const EVALUATION_CACHE_TTL_MS = 15_000;
const PROVIDER_SWITCH_NAMES: Record<string, string> = {
  groq: 'ONE_AI_PROVIDER_GROQ',
  cerebras: 'ONE_AI_PROVIDER_CEREBRAS',
  openrouter: 'ONE_AI_PROVIDER_OPENROUTER',
  nvidia: 'ONE_AI_PROVIDER_NVIDIA',
  mistral: 'ONE_AI_PROVIDER_MISTRAL',
  workers_ai: 'ONE_AI_PROVIDER_WORKERS_AI',
};

function providerSwitchEnabled(providerId: string): boolean {
  const switchName = PROVIDER_SWITCH_NAMES[providerId];
  return !switchName || isOneAiSwitchOn(switchName);
}
let evaluationCacheExpiresAt = 0;
let latestEvaluationCache = new Map<string, EvaluationRunRecord>();

function latestEvaluationsByEndpoint(): Map<string, EvaluationRunRecord> {
  if (Date.now() < evaluationCacheExpiresAt) return latestEvaluationCache;

  const runs = oneAiDb.listEvaluations(500);
  const next = new Map<string, EvaluationRunRecord>();
  // listEvaluations is newest-first; retain exactly one real, latest run per endpoint.
  for (const run of runs) {
    if (run?.endpointId && !next.has(run.endpointId)) next.set(run.endpointId, run);
  }
  latestEvaluationCache = next;
  evaluationCacheExpiresAt = Date.now() + EVALUATION_CACHE_TTL_MS;
  return next;
}

/**
 * Returns a measured specialist score when one exists. The router blends this
 * conservatively with the existing endpoint quality score; untested endpoints
 * retain the existing routing behavior.
 */
export function getTaskSpecificEvaluationScore(endpointId: string, taskType: import('./types.ts').AiTaskType): number | null {
  const evaluation = latestEvaluationsByEndpoint().get(endpointId);
  return getTaskEvaluationScore(evaluation, taskType);
}

const CAPABILITY_DEFINITIONS: Array<{
  key: CoreCapabilityKey;
  taskType: import('./types.ts').AiTaskType;
  titleZh: string;
  titleEn: string;
  descriptionZh: string;
  descriptionEn: string;
}> = [
  {
    key: 'reasoning',
    taskType: 'C',
    titleZh: '推理与复杂分析',
    titleEn: 'Reasoning & Analysis',
    descriptionZh: '依据模型最近一次真实黄金基准中的推理分项成绩。',
    descriptionEn: 'Based on the latest saved reasoning benchmark score.',
  },
  {
    key: 'coding',
    taskType: 'D',
    titleZh: '代码与开发',
    titleEn: 'Coding & Development',
    descriptionZh: '依据模型最近一次真实黄金基准中的代码分项成绩。',
    descriptionEn: 'Based on the latest saved coding benchmark score.',
  },
  {
    key: 'multilingual',
    taskType: 'E',
    titleZh: '多语言与翻译',
    titleEn: 'Multilingual & Translation',
    descriptionZh: '依据模型最近一次真实黄金基准中的多语言分项成绩。',
    descriptionEn: 'Based on the latest saved multilingual benchmark score.',
  },
  {
    key: 'structured',
    taskType: 'K',
    titleZh: '结构化输出',
    titleEn: 'Structured Output',
    descriptionZh: '依据模型最近一次真实黄金基准中的 JSON 分项成绩。',
    descriptionEn: 'Based on the latest saved JSON benchmark score.',
  },
  {
    key: 'general',
    taskType: 'B',
    titleZh: '通用能力',
    titleEn: 'General Capability',
    descriptionZh: '依据模型最近一次真实黄金基准总分。',
    descriptionEn: 'Based on the latest saved overall benchmark score.',
  },
];

function recommendationFor(
  endpoint: ModelEndpointRecord,
  evaluation: EvaluationRunRecord | undefined,
  routable: boolean
): 'unbenchmarked' | 'insufficient_evidence' | 'primary_candidate' | 'watch' | 'review' | 'not_routable' {
  if (!evaluation) return 'unbenchmarked';
  if (!routable) return 'not_routable';
  if (evaluation.totalCases < 12) return 'insufficient_evidence';
  if (evaluation.overallScore >= 80 && endpoint.healthStatus === 'healthy') return 'primary_candidate';
  if (evaluation.overallScore >= 60 && endpoint.healthStatus !== 'offline') return 'watch';
  return 'review';
}

export function buildOneCoreSnapshot() {
  const providers = oneAiDb.listProviders();
  const endpoints = oneAiDb.listEndpoints();
  const canonicalModels = oneAiDb.listCanonicalModels();
  const latestByEndpoint = latestEvaluationsByEndpoint();

  const providerById = new Map<string, ProviderRecord>(providers.map((provider) => [provider.id, provider] as const));
  const canonicalById = new Map<string, CanonicalModelRecord>(
    canonicalModels.map((canonical) => [canonical.canonicalId, canonical] as const)
  );
  const now = Date.now();

  const models = endpoints.map((endpoint) => {
    const provider = providerById.get(endpoint.providerId);
    const canonical = canonicalById.get(endpoint.canonicalId);
    const evaluation = latestByEndpoint.get(endpoint.endpointId);
    const credentialsReady = Boolean(provider && (provider.hasApiKey || (provider.id === 'kilo' && endpoint.isFreeTier)));
    const routable = Boolean(
      provider &&
      provider.status === 'active' &&
      providerSwitchEnabled(provider.id) &&
      oneAiDb.isProviderWithinBudget(provider.id).ok &&
      credentialsReady &&
      endpoint.enabled &&
      endpoint.approvalStatus === 'approved' &&
      endpoint.healthStatus !== 'offline' &&
      endpoint.cooldownUntil <= now
    );
    return {
      endpointId: endpoint.endpointId,
      providerId: endpoint.providerId,
      providerName: provider?.name || endpoint.providerId,
      modelName: canonical?.displayName || endpoint.upstreamModelId,
      canonicalId: endpoint.canonicalId,
      upstreamModelId: endpoint.upstreamModelId,
      approvalStatus: endpoint.approvalStatus,
      healthStatus: endpoint.healthStatus,
      enabled: endpoint.enabled,
      isFreeTier: endpoint.isFreeTier,
      routable,
      capabilities: getModelCapabilities(canonical),
      latestEvaluation: evaluation ? {
        suiteVersion: evaluation.suiteVersion,
        overallScore: evaluation.overallScore,
        reasoningScore: evaluation.reasoningScore,
        codingScore: evaluation.codingScore,
        multilingualScore: evaluation.multilingualScore,
        jsonSchemaScore: evaluation.jsonSchemaScore,
        avgTtftMs: evaluation.avgTtftMs,
        passedCases: evaluation.passedCases,
        totalCases: evaluation.totalCases,
        runAt: evaluation.runAt,
      } : null,
      recommendation: recommendationFor(endpoint, evaluation, routable),
    };
  });

  const routableEndpointIds = new Set(models.filter((model) => model.routable).map((model) => model.endpointId));

  const capabilityBoards = CAPABILITY_DEFINITIONS.map((definition) => {
    const ranked = endpoints.flatMap((endpoint) => {
      const evaluation = latestByEndpoint.get(endpoint.endpointId);
      const score = getCapabilityScore(evaluation, definition.key);
      if (score === null) return [];
      const provider = providerById.get(endpoint.providerId);
      const canonical = canonicalById.get(endpoint.canonicalId);
      return [{
        endpointId: endpoint.endpointId,
        providerName: provider?.name || endpoint.providerId,
        modelName: canonical?.displayName || endpoint.upstreamModelId,
        score,
        avgTtftMs: evaluation?.avgTtftMs ?? endpoint.avgTtftMs,
        evaluatedAt: evaluation?.runAt || null,
        suiteVersion: evaluation?.suiteVersion || null,
        routingQualified: hasSufficientTaskEvidence(evaluation, definition.taskType),
        routable: routableEndpointIds.has(endpoint.endpointId),
      }];
    }).sort((a, b) => b.score - a.score || a.avgTtftMs - b.avgTtftMs);

    return {
      key: definition.key,
      titleZh: definition.titleZh,
      titleEn: definition.titleEn,
      descriptionZh: definition.descriptionZh,
      descriptionEn: definition.descriptionEn,
      models: ranked.slice(0, 10),
    };
  });

  const benchmarked = models.filter((model) => model.latestEvaluation).length;
  const routable = models.filter((model) => model.routable).length;
  const modalityCoverage = {
    images: models.filter((model) => model.capabilities.images).length,
    audio: models.filter((model) => model.capabilities.audio).length,
    video: models.filter((model) => model.capabilities.video).length,
    streaming: models.filter((model) => model.capabilities.streaming).length,
    tools: models.filter((model) => model.capabilities.tools).length,
    structuredOutput: models.filter((model) => model.capabilities.structuredOutput).length,
    code: models.filter((model) => model.capabilities.code).length,
  };
  return {
    generatedAt: new Date().toISOString(),
    evaluationSource: 'saved-endpoint-benchmarks',
    policy: {
      routingUsesSpecialistScores: true,
      specialistScoreBlend: 0.25,
      minEvaluationCasesForRouting: 12,
      minDimensionCasesForRouting: 3,
      noteZh: '专业榜单展示真实保存的评测成绩；生产路由要求至少 12 道总题，且对应专业维度至少 3 题。当前 5 题基准只用于初步展示，不会左右正式调度。达到样本门槛后，专业成绩才以 25% 权重辅助路由；实际选模仍受用户等级、任务策略、模态能力与预算锁限制；不自动停用或删除模型。',
      noteEn: 'Boards show saved benchmark results. Production routing requires at least 12 total cases and at least 3 cases in the matching capability dimension. The current 5-case baseline is display-only. Qualified specialist scores then influence routing at 25%; actual selection still respects user tier, task policy, modality support and budget locks. No endpoint is auto-disabled or deleted.',
    },
    metrics: {
      providers: providers.length,
      activeProviders: providers.filter((provider) => provider.status === 'active').length,
      endpoints: endpoints.length,
      approved: endpoints.filter((endpoint) => endpoint.approvalStatus === 'approved').length,
      routable,
      benchmarked,
      unbenchmarked: Math.max(0, endpoints.length - benchmarked),
      modalityCoverage,
    },
    models: models.sort((a, b) => {
      const scoreA = a.latestEvaluation?.overallScore ?? -1;
      const scoreB = b.latestEvaluation?.overallScore ?? -1;
      return scoreB - scoreA;
    }),
    capabilityBoards,
  };
}
