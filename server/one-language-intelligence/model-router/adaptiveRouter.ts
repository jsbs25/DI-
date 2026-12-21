/**
 * ONE-ULI Layer 6: Adaptive Model Router
 *
 * Autonomous, benchmark-driven model routing core with:
 * - Model Registry, Capability Registry, Language Pair Registry
 * - Strict Commercial License Gate (blocks CC-BY-NC models in production)
 * - Health Monitor & Failover Controller (circuit breaker + cooldown)
 * - Latency Monitor (rolling P50/P90/P95/P99 per model)
 * - Quality Evaluator (scores driven strictly by ONE's own benchmark evaluations — NEVER vendor brand!)
 * - Cost Controller & Local vs Cloud Router
 * - Adaptive Translation Computation tiering (`tier0_light`, `tier1_balanced`, `tier2_deep_verified`)
 */
import type { AdapterDescriptor } from '../adapters/contracts.ts';
import { computePercentiles } from '../telemetry/metrics.ts';
import type {
  ArabicDialectVariant,
  ConnectivityTier,
  PercentileStats,
  UliComputeTier,
  UliLanguageCode,
  UliTaskType,
  UniversalSemanticRepresentation,
} from '../types.ts';

export interface BenchmarkQualityRecord {
  modelId: string;
  languagePair: string; // e.g. 'ar->zh', 'zh->ar', 'ar-JO-urban->zh'
  qualityScore: number; // 0..1 from ONE Benchmark Suite
  dialectBonusScore?: number; // 0..1 specifically for target dialect
  evaluatedAtIso: string;
  benchmarkVersion: string;
  sampleCount: number;
}

export interface ModelRuntimeHealth {
  modelId: string;
  available: boolean;
  consecutiveFailures: number;
  circuitOpenUntilMs: number;
  latenciesMs: number[];
  totalCalls: number;
  totalErrors: number;
  totalEstimatedCostUsd: number;
}

export interface RoutingRequest {
  kind: AdapterDescriptor['kind'];
  sourceLanguage: UliLanguageCode;
  targetLanguage: UliLanguageCode;
  dialect?: ArabicDialectVariant;
  taskType: UliTaskType;
  usir?: UniversalSemanticRepresentation;
  allowExternalCloud: boolean;
  allowNonCommercialResearch?: boolean;
  maxLatencyMs?: number;
  maxCostUsdPer1k?: number;
  preferOffline?: boolean;
}

export interface RoutingCandidateScore {
  modelId: string;
  provider: string;
  connectivityTier: ConnectivityTier;
  eligible: boolean;
  disqualificationReason?: string;
  totalScore: number;
  breakdown: {
    benchmarkQuality: number;
    latencyScore: number;
    costScore: number;
    reliabilityScore: number;
    localityScore: number;
  };
  observedLatencyP95Ms: number | null;
}

export interface RoutingDecision {
  selectedModelId: string | null;
  fallbackChain: string[];
  computeTier: UliComputeTier;
  requiresSecondaryVerification: boolean;
  reason: string;
  candidates: RoutingCandidateScore[];
}

export class AdaptiveModelRouter {
  private readonly modelRegistry = new Map<string, AdapterDescriptor>();
  private readonly languagePairRegistry = new Map<string, Set<string>>(); // pair -> modelIds
  private readonly qualityRegistry = new Map<string, BenchmarkQualityRecord>(); // `${modelId}::${pair}`
  private readonly healthRegistry = new Map<string, ModelRuntimeHealth>();

  registerModel(descriptor: AdapterDescriptor, supportedPairs?: string[]): void {
    this.modelRegistry.set(descriptor.id, descriptor);
    if (!this.healthRegistry.has(descriptor.id)) {
      this.healthRegistry.set(descriptor.id, {
        modelId: descriptor.id,
        available: true,
        consecutiveFailures: 0,
        circuitOpenUntilMs: 0,
        latenciesMs: [],
        totalCalls: 0,
        totalErrors: 0,
        totalEstimatedCostUsd: 0,
      });
    }
    if (supportedPairs) {
      for (const pair of supportedPairs) {
        let set = this.languagePairRegistry.get(pair.toLowerCase());
        if (!set) {
          set = new Set<string>();
          this.languagePairRegistry.set(pair.toLowerCase(), set);
        }
        set.add(descriptor.id);
      }
    }
  }

  /**
   * Records an objective ONE Benchmark quality score for a model on a language pair/dialect.
   * Routing weights depend on these verified scores rather than model marketing names.
   */
  recordBenchmarkQuality(record: BenchmarkQualityRecord): void {
    const key = `${record.modelId}::${record.languagePair.toLowerCase()}`;
    this.qualityRegistry.set(key, record);
  }

  setModelAvailability(modelId: string, available: boolean): void {
    const h = this.healthRegistry.get(modelId);
    if (h) {
      h.available = available;
    }
  }

  recordExecutionOutcome(opts: {
    modelId: string;
    ok: boolean;
    latencyMs: number;
    estimatedCostUsd?: number;
    nowMs?: number;
  }): void {
    const now = opts.nowMs ?? Date.now();
    const h = this.healthRegistry.get(opts.modelId);
    if (!h) return;
    h.totalCalls += 1;
    if (opts.ok) {
      h.consecutiveFailures = 0;
      h.circuitOpenUntilMs = 0;
      h.latenciesMs.push(Math.max(0, opts.latencyMs));
      if (h.latenciesMs.length > 200) h.latenciesMs.shift();
      h.totalEstimatedCostUsd += opts.estimatedCostUsd ?? 0;
    } else {
      h.totalErrors += 1;
      h.consecutiveFailures += 1;
      if (h.consecutiveFailures >= 2) {
        // Exponential backoff cooldown capped at 120s
        const cooldownMs = Math.min(120_000, 15_000 * Math.pow(2, h.consecutiveFailures - 2));
        h.circuitOpenUntilMs = now + cooldownMs;
      }
    }
  }

  /**
   * Adaptive Translation Computation: selects compute tier from semantic complexity & uncertainty.
   * Simple utterances stay lightweight; complex/high-uncertainty/double-negation trigger verification.
   */
  decideComputeTier(req: RoutingRequest): {
    computeTier: UliComputeTier;
    requiresSecondaryVerification: boolean;
  } {
    const u = req.usir;
    if (!u) {
      return {
        computeTier: req.taskType === 'realtime_simultaneous' ? 'tier0_light' : 'tier1_balanced',
        requiresSecondaryVerification: false,
      };
    }

    const highRisk =
      u.negation.isDoubleNegation ||
      u.uncertaintyScore >= 0.45 ||
      u.complexityScore >= 0.68 ||
      req.taskType === 'contrastive_arabic_analysis';

    if (highRisk) {
      return {
        computeTier: 'tier2_deep_verified',
        requiresSecondaryVerification: true,
      };
    }

    if (
      u.complexityScore >= 0.35 ||
      u.dialectConfidence < 0.72 ||
      u.detectedDialect.startsWith('ar-JO') ||
      u.detectedDialect === 'ar-PS'
    ) {
      return {
        computeTier: 'tier1_balanced',
        requiresSecondaryVerification: u.negation.hasNegation && u.uncertaintyScore >= 0.25,
      };
    }

    return {
      computeTier: 'tier0_light',
      requiresSecondaryVerification: false,
    };
  }

  route(req: RoutingRequest, nowMs = Date.now()): RoutingDecision {
    const { computeTier, requiresSecondaryVerification } = this.decideComputeTier(req);
    const srcBase = String(req.sourceLanguage || 'auto').toLowerCase().split('-')[0];
    const tgtBase = String(req.targetLanguage || 'zh').toLowerCase().split('-')[0];
    const pairKey = `${srcBase}->${tgtBase}`;
    const dialectPairKey = req.dialect ? `${req.dialect.toLowerCase()}->${tgtBase}` : '';

    const candidates: RoutingCandidateScore[] = [];

    for (const desc of this.modelRegistry.values()) {
      if (desc.kind !== req.kind) continue;
      const health = this.healthRegistry.get(desc.id);

      let eligible = true;
      let disqualificationReason: string | undefined;

      // 1. Commercial license enforcement (NEVER silently route NC models in production)
      if (!desc.license.commercialAllowed && !req.allowNonCommercialResearch) {
        eligible = false;
        disqualificationReason = `license_blocked:${desc.license.spdxId}`;
      }

      // 2. Cloud / external permission gate
      if (eligible && !req.allowExternalCloud && desc.connectivityTier === 'online_enhanced') {
        eligible = false;
        disqualificationReason = 'external_cloud_disallowed';
      }

      // 3. Health & circuit breaker check
      if (eligible && health && !health.available) {
        eligible = false;
        disqualificationReason = 'model_unavailable';
      }
      if (eligible && health && health.circuitOpenUntilMs > nowMs) {
        eligible = false;
        disqualificationReason = 'circuit_breaker_open';
      }

      // 4. Language & pair support check
      if (eligible) {
        const pairAllowedSet = this.languagePairRegistry.get(pairKey);
        const supportsPair =
          pairAllowedSet?.has(desc.id) ||
          desc.supportedLanguages.includes('*') ||
          (desc.supportedLanguages.includes(srcBase) && desc.supportedLanguages.includes(tgtBase)) ||
          (srcBase === 'auto' && desc.supportedLanguages.includes(tgtBase));
        if (!supportsPair) {
          eligible = false;
          disqualificationReason = `unsupported_language_pair:${pairKey}`;
        }
      }

      // 5. Hard cost ceiling
      if (
        eligible &&
        typeof req.maxCostUsdPer1k === 'number' &&
        desc.estimatedCostUsdPer1kUnits > req.maxCostUsdPer1k
      ) {
        eligible = false;
        disqualificationReason = 'cost_ceiling_exceeded';
      }

      // Score strictly from ONE's benchmark evaluations + observed runtime telemetry
      const dialectBench = dialectPairKey
        ? this.qualityRegistry.get(`${desc.id}::${dialectPairKey}`)
        : undefined;
      const pairBench = this.qualityRegistry.get(`${desc.id}::${pairKey}`);
      const genericBench = this.qualityRegistry.get(`${desc.id}::*`);
      const benchmarkQuality =
        dialectBench?.qualityScore ??
        pairBench?.qualityScore ??
        genericBench?.qualityScore ??
        0.5; // Neutral unbenchmarked prior (never inflated by vendor name!)

      const latStats = health ? computePercentiles(health.latenciesMs) : null;
      const observedP95 = latStats && latStats.count > 0 ? latStats.p95Ms : null;
      const targetLat = req.maxLatencyMs ?? (computeTier === 'tier0_light' ? 600 : 1800);
      const latencyScore =
        observedP95 === null
          ? desc.connectivityTier === 'full_offline'
            ? 0.8
            : 0.65
          : Math.max(0, Math.min(1, 1 - observedP95 / (targetLat * 2)));

      const costScore = Math.max(0, Math.min(1, 1 - desc.estimatedCostUsdPer1kUnits / 0.05));
      const reliabilityScore =
        !health || health.totalCalls === 0
          ? 0.85
          : Math.max(0, 1 - health.totalErrors / Math.max(1, health.totalCalls));
      const localityScore =
        req.preferOffline || !req.allowExternalCloud
          ? desc.connectivityTier === 'full_offline'
            ? 1.0
            : desc.connectivityTier === 'weak_network'
              ? 0.55
              : 0.1
          : desc.connectivityTier === 'full_offline'
            ? 0.82
            : 0.72;

      // Tier-aware weighting: tier0 favors latency/cost; tier2 favors ONE benchmark quality
      const weights =
        computeTier === 'tier2_deep_verified'
          ? { q: 0.52, l: 0.16, c: 0.08, r: 0.14, loc: 0.1 }
          : computeTier === 'tier1_balanced'
            ? { q: 0.42, l: 0.24, c: 0.12, r: 0.12, loc: 0.1 }
            : { q: 0.28, l: 0.34, c: 0.16, r: 0.12, loc: 0.1 };

      const totalScore = eligible
        ? Number(
            (
              benchmarkQuality * weights.q +
              latencyScore * weights.l +
              costScore * weights.c +
              reliabilityScore * weights.r +
              localityScore * weights.loc
            ).toFixed(4),
          )
        : 0;

      candidates.push({
        modelId: desc.id,
        provider: desc.provider,
        connectivityTier: desc.connectivityTier,
        eligible,
        disqualificationReason,
        totalScore,
        breakdown: {
          benchmarkQuality: Number(benchmarkQuality.toFixed(3)),
          latencyScore: Number(latencyScore.toFixed(3)),
          costScore: Number(costScore.toFixed(3)),
          reliabilityScore: Number(reliabilityScore.toFixed(3)),
          localityScore: Number(localityScore.toFixed(3)),
        },
        observedLatencyP95Ms: observedP95,
      });
    }

    candidates.sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.totalScore - a.totalScore);
    const eligibleModels = candidates.filter((c) => c.eligible);
    const selected = eligibleModels[0] ?? null;

    return {
      selectedModelId: selected?.modelId ?? null,
      fallbackChain: eligibleModels.slice(1).map((c) => c.modelId),
      computeTier,
      requiresSecondaryVerification,
      reason: selected
        ? `Selected ${selected.modelId} (score=${selected.totalScore}, tier=${computeTier}, benchQ=${selected.breakdown.benchmarkQuality})`
        : `No eligible ${req.kind} adapter for ${pairKey}`,
      candidates,
    };
  }

  getRegistrySnapshot(): {
    models: Array<{
      descriptor: AdapterDescriptor;
      available: boolean;
      latencyPercentiles: PercentileStats;
      totalCalls: number;
      totalErrors: number;
      totalEstimatedCostUsd: number;
    }>;
    benchmarkRecords: BenchmarkQualityRecord[];
  } {
    const models = Array.from(this.modelRegistry.values()).map((descriptor) => {
      const h = this.healthRegistry.get(descriptor.id);
      return {
        descriptor,
        available: h?.available ?? false,
        latencyPercentiles: computePercentiles(h?.latenciesMs ?? []),
        totalCalls: h?.totalCalls ?? 0,
        totalErrors: h?.totalErrors ?? 0,
        totalEstimatedCostUsd: Number((h?.totalEstimatedCostUsd ?? 0).toFixed(6)),
      };
    });
    return {
      models,
      benchmarkRecords: Array.from(this.qualityRegistry.values()),
    };
  }
}
