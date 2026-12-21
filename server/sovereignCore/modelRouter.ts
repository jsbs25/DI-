/**
 * ONE SOVEREIGN INTELLIGENCE · Phase 7 Adaptive Model Intelligence Router & Unified Model Registry
 *
 * Bridges existing `server/oneAi/db.ts` + `server/oneAi/router.ts` + local runtimes without replacing them.
 * Guarantees:
 *  - Complete per-model metadata (capabilities, context, modalities, latency, quality, availability,
 *    resource consumption, license, local-run capability, safety constraints).
 *  - Complexity-tiered selection: lightweight for simple tasks, strong for complex tasks,
 *    and STRICTLY DISTINCT independent model for verification (generator !== judge).
 *  - Zero vendor lock-in, zero forced paid endpoints, hard cost budget caps, and automatic failover.
 */
import { oneAiDb } from '../oneAi/db.ts';
import { SOVEREIGN_MODULE_VERSIONS } from './types.ts';

export interface SovereignModelProfile {
  modelId: string;
  provider: string;
  upstreamModelId: string;
  family: string;
  tier: 'lightweight' | 'balanced' | 'strong' | 'local';
  capabilities: {
    reasoning: boolean;
    coding: boolean;
    research: boolean;
    tools: boolean;
    structuredOutput: boolean;
    multilingual: boolean;
  };
  contextLength: number;
  modalities: Array<'text' | 'image' | 'audio' | 'video'>;
  avgLatencyMs: number;
  qualityScore: number;
  availability: 'healthy' | 'degraded' | 'cooldown' | 'offline';
  cooldownUntil: number;
  costPer1mTokensUsd: number;
  resourceProfile: 'low' | 'medium' | 'high';
  license: string;
  localCapable: boolean;
  safetyConstraints: {
    zdrSupported: boolean;
    noTraining: boolean;
  };
}

export interface ModelRoutingRequest {
  complexity: 'simple' | 'standard' | 'complex';
  requiredCapabilities?: Array<keyof SovereignModelProfile['capabilities']>;
  requiredModalities?: Array<'text' | 'image' | 'audio' | 'video'>;
  estimatedInputTokens?: number;
  requireZdr?: boolean;
  preferLocal?: boolean;
  maxCostPer1mUsd?: number;
  excludeModelIds?: string[];
  excludeProviders?: string[];
}

export interface ModelRoutingDecision {
  primary: SovereignModelProfile;
  fallbacks: SovereignModelProfile[];
  independentVerifier: SovereignModelProfile | null;
  rationale: string;
}

const DEFAULT_SOVEREIGN_MODELS: SovereignModelProfile[] = [
  {
    modelId: 'gemini-3.5-flash-lite',
    provider: 'gemini',
    upstreamModelId: 'gemini-3.5-flash-lite',
    family: 'gemini',
    tier: 'lightweight',
    capabilities: { reasoning: true, coding: true, research: true, tools: true, structuredOutput: true, multilingual: true },
    contextLength: 1_000_000,
    modalities: ['text', 'image'],
    avgLatencyMs: 620,
    qualityScore: 81,
    availability: 'healthy',
    cooldownUntil: 0,
    costPer1mTokensUsd: 0,
    resourceProfile: 'low',
    license: 'Proprietary (Free Tier)',
    localCapable: false,
    safetyConstraints: { zdrSupported: true, noTraining: true },
  },
  {
    modelId: 'gemini-helium',
    provider: 'gemini',
    upstreamModelId: 'gemini-helium',
    family: 'gemini',
    tier: 'strong',
    capabilities: { reasoning: true, coding: true, research: true, tools: true, structuredOutput: true, multilingual: true },
    contextLength: 1_000_000,
    modalities: ['text', 'image', 'audio', 'video'],
    avgLatencyMs: 1150,
    qualityScore: 94,
    availability: 'healthy',
    cooldownUntil: 0,
    costPer1mTokensUsd: 0,
    resourceProfile: 'high',
    license: 'Proprietary (Free Tier)',
    localCapable: false,
    safetyConstraints: { zdrSupported: true, noTraining: true },
  },
  {
    modelId: 'groq/llama-3.1-8b-instant',
    provider: 'groq',
    upstreamModelId: 'llama-3.1-8b-instant',
    family: 'llama',
    tier: 'lightweight',
    capabilities: { reasoning: false, coding: true, research: false, tools: true, structuredOutput: true, multilingual: true },
    contextLength: 128_000,
    modalities: ['text'],
    avgLatencyMs: 280,
    qualityScore: 76,
    availability: 'healthy',
    cooldownUntil: 0,
    costPer1mTokensUsd: 0,
    resourceProfile: 'low',
    license: 'Llama 3.1 Community License',
    localCapable: true,
    safetyConstraints: { zdrSupported: true, noTraining: true },
  },
  {
    modelId: 'cerebras/qwen-3-32b',
    provider: 'cerebras',
    upstreamModelId: 'qwen-3-32b',
    family: 'qwen',
    tier: 'balanced',
    capabilities: { reasoning: true, coding: true, research: true, tools: true, structuredOutput: true, multilingual: true },
    contextLength: 128_000,
    modalities: ['text'],
    avgLatencyMs: 490,
    qualityScore: 87,
    availability: 'healthy',
    cooldownUntil: 0,
    costPer1mTokensUsd: 0,
    resourceProfile: 'medium',
    license: 'Apache-2.0',
    localCapable: true,
    safetyConstraints: { zdrSupported: true, noTraining: true },
  },
  {
    modelId: 'deepseek/deepseek-r1',
    provider: 'deepseek',
    upstreamModelId: 'deepseek-reasoner',
    family: 'deepseek',
    tier: 'strong',
    capabilities: { reasoning: true, coding: true, research: true, tools: false, structuredOutput: false, multilingual: true },
    contextLength: 64_000,
    modalities: ['text'],
    avgLatencyMs: 1850,
    qualityScore: 93,
    availability: 'healthy',
    cooldownUntil: 0,
    costPer1mTokensUsd: 0.55,
    resourceProfile: 'high',
    license: 'MIT',
    localCapable: true,
    safetyConstraints: { zdrSupported: false, noTraining: true },
  },
  {
    modelId: 'local/ollama-qwen3',
    provider: 'ollama_local',
    upstreamModelId: 'qwen3:8b',
    family: 'qwen',
    tier: 'local',
    capabilities: { reasoning: true, coding: true, research: false, tools: true, structuredOutput: true, multilingual: true },
    contextLength: 32_768,
    modalities: ['text'],
    avgLatencyMs: 950,
    qualityScore: 80,
    availability: 'healthy',
    cooldownUntil: 0,
    costPer1mTokensUsd: 0,
    resourceProfile: 'low',
    license: 'Apache-2.0',
    localCapable: true,
    safetyConstraints: { zdrSupported: true, noTraining: true },
  },
];

export class ModelIntelligenceRouter {
  public readonly version = SOVEREIGN_MODULE_VERSIONS.modelRouter;
  private readonly registry = new Map<string, SovereignModelProfile>();

  constructor(opts?: { hydrateFromOneAiDb?: boolean }) {
    for (const m of DEFAULT_SOVEREIGN_MODELS) {
      this.registry.set(m.modelId, { ...m, capabilities: { ...m.capabilities }, safetyConstraints: { ...m.safetyConstraints } });
    }
    if (opts?.hydrateFromOneAiDb !== false) {
      this.syncFromOneAiDb();
    }
  }

  public syncFromOneAiDb(): void {
    try {
      const endpoints = oneAiDb.listEndpoints({ approvalStatus: 'approved' });
      const canonMap = new Map(oneAiDb.listCanonicalModels().map((c) => [c.canonicalId, c]));
      for (const ep of endpoints) {
        if (!ep.enabled) continue;
        const canon = canonMap.get(ep.canonicalId);
        if (!canon) continue;
        const id = `${ep.providerId}/${ep.upstreamModelId}`;
        if (this.registry.has(id)) continue;
        this.registry.set(id, {
          modelId: id,
          provider: ep.providerId,
          upstreamModelId: ep.upstreamModelId,
          family: canon.family,
          tier: ep.qualityScore >= 88 ? 'strong' : ep.avgTtftMs <= 650 ? 'lightweight' : 'balanced',
          capabilities: {
            reasoning: canon.category === 'reasoning' || ep.qualityScore >= 82,
            coding: canon.supportsCode,
            research: canon.contextLength >= 32_768,
            tools: canon.supportsTools,
            structuredOutput: canon.supportsStructuredOutput,
            multilingual: true,
          },
          contextLength: canon.contextLength,
          modalities: [
            'text',
            ...(canon.supportsImages ? (['image'] as const) : []),
            ...(canon.supportsAudio ? (['audio'] as const) : []),
            ...(canon.supportsVideo ? (['video'] as const) : []),
          ],
          avgLatencyMs: ep.avgTtftMs || 900,
          qualityScore: ep.qualityScore || 75,
          availability: ep.healthStatus === 'offline' ? 'offline' : ep.cooldownUntil > Date.now() ? 'cooldown' : 'healthy',
          cooldownUntil: ep.cooldownUntil || 0,
          costPer1mTokensUsd: ep.isFreeTier ? 0 : ep.inputPricePer1m * 0.3 + ep.outputPricePer1m * 0.7,
          resourceProfile: ep.qualityScore >= 88 ? 'high' : ep.avgTtftMs <= 600 ? 'low' : 'medium',
          license: canon.licenseType || 'unknown',
          localCapable: ep.providerId === 'ollama' || ep.providerId === 'local',
          safetyConstraints: {
            zdrSupported: ep.dataRetentionPolicy === 'zdr',
            noTraining: !ep.mayTrainOnPrompts,
          },
        });
      }
    } catch {
      // non-fatal sync
    }
  }

  public registerModel(profile: SovereignModelProfile): void {
    this.registry.set(profile.modelId, profile);
  }

  public listModels(): SovereignModelProfile[] {
    const now = Date.now();
    return [...this.registry.values()].map((m) =>
      m.availability === 'cooldown' && m.cooldownUntil <= now ? { ...m, availability: 'healthy' } : m,
    );
  }

  public markFailure(modelId: string, cooldownMs = 30_000): void {
    const m = this.registry.get(modelId);
    if (!m) return;
    m.availability = 'cooldown';
    m.cooldownUntil = Date.now() + cooldownMs;
  }

  public markSuccess(modelId: string, latencyMs?: number): void {
    const m = this.registry.get(modelId);
    if (!m) return;
    m.availability = 'healthy';
    m.cooldownUntil = 0;
    if (latencyMs && latencyMs > 0) {
      m.avgLatencyMs = Math.round(m.avgLatencyMs * 0.7 + latencyMs * 0.3);
    }
  }

  /**
   * Selects primary model + fallback chain + independent verifier (strictly distinct model & preferred distinct provider).
   * Enforces: lightweight for simple tasks, strong for complex tasks, hard budget cap (default $0.00 free-first).
   */
  public route(req: ModelRoutingRequest): ModelRoutingDecision {
    const now = Date.now();
    const maxCost = req.maxCostPer1mUsd ?? 0;
    const minCtx = (req.estimatedInputTokens ?? 1024) + 1024;
    const exclModels = new Set(req.excludeModelIds || []);
    const exclProvs = new Set(req.excludeProviders || []);

    const eligible = this.listModels().filter((m) => {
      if (m.availability === 'offline') return false;
      if (m.availability === 'cooldown' && m.cooldownUntil > now) return false;
      if (exclModels.has(m.modelId) || exclProvs.has(m.provider)) return false;
      if (m.costPer1mTokensUsd > maxCost) return false;
      if (m.contextLength < minCtx) return false;
      if (req.requireZdr && !m.safetyConstraints.zdrSupported) return false;
      for (const cap of req.requiredCapabilities || []) {
        if (!m.capabilities[cap]) return false;
      }
      for (const mod of req.requiredModalities || []) {
        if (!m.modalities.includes(mod)) return false;
      }
      return true;
    });

    if (eligible.length === 0) {
      throw new Error('No healthy models satisfy routing constraints and budget cap.');
    }

    const scoreCandidate = (m: SovereignModelProfile): number => {
      const latencyScore = Math.max(5, 100 - (m.avgLatencyMs / 2500) * 100);
      const costScore = m.costPer1mTokensUsd === 0 ? 100 : Math.max(10, 100 - m.costPer1mTokensUsd * 25);
      let s = 0;
      if (req.complexity === 'simple') {
        // Lightweight models strongly favored for simple tasks; penalize heavy expensive models
        s = latencyScore * 0.45 + costScore * 0.30 + m.qualityScore * 0.25;
        if (m.tier === 'lightweight' || m.tier === 'local') s += 22;
        if (m.tier === 'strong') s -= 18;
      } else if (req.complexity === 'complex') {
        s = m.qualityScore * 0.60 + costScore * 0.20 + latencyScore * 0.20;
        if (m.tier === 'strong') s += 20;
        if (m.tier === 'lightweight') s -= 10;
      } else {
        s = m.qualityScore * 0.42 + latencyScore * 0.33 + costScore * 0.25;
        if (m.tier === 'balanced') s += 10;
      }
      if (req.preferLocal && m.localCapable) s += 25;
      return s;
    };

    const ranked = [...eligible].sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
    const primary = ranked[0];
    const fallbacks = ranked.slice(1, 4);
    const independentVerifier = this.selectIndependentVerifier(primary.modelId, maxCost);

    return {
      primary,
      fallbacks,
      independentVerifier,
      rationale: `complexity=${req.complexity}, budget<=$${maxCost}/1M, selected ${primary.modelId} (${primary.tier}), verifier=${independentVerifier?.modelId || 'deterministic-only'}`,
    };
  }

  /**
   * Anti-self-judge invariant: strictly excludes `generatorModelId` and prefers a different provider/family.
   */
  public selectIndependentVerifier(generatorModelId: string, maxCostPer1mUsd = 0): SovereignModelProfile | null {
    const gen = this.registry.get(generatorModelId);
    const candidates = this.listModels().filter(
      (m) =>
        m.modelId !== generatorModelId &&
        m.availability === 'healthy' &&
        m.costPer1mTokensUsd <= maxCostPer1mUsd,
    );
    if (candidates.length === 0) return null;

    // Prefer distinct provider AND distinct model family
    candidates.sort((a, b) => {
      const aDiffProv = gen && a.provider !== gen.provider ? 20 : 0;
      const bDiffProv = gen && b.provider !== gen.provider ? 20 : 0;
      const aDiffFam = gen && a.family !== gen.family ? 15 : 0;
      const bDiffFam = gen && b.family !== gen.family ? 15 : 0;
      return b.qualityScore + bDiffProv + bDiffFam - (a.qualityScore + aDiffProv + aDiffFam);
    });
    return candidates[0];
  }
}
