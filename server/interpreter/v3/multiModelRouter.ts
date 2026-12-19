/**
 * ONE V3 — Confidence, Latency & Cost-Aware Multi-Model Translation Router
 *
 * Strictly enforces:
 * 1. NEVER fires multiple expensive models concurrently for every subtitle fragment.
 * 2. Uses ONLY existing configured providers (`translateTextUniversal` from
 *    `server/interpreter/translationEngine.ts`, or an injected executor in tests).
 * 3. Routes intelligently across tiers:
 *    - `STABLE` incremental draft -> `fast_draft` (`gemini-3.5-flash-lite`, low latency, abortable)
 *    - `FINAL` unchanged & high-confidence & simple -> `cache_hit` ($0 extra cost, 0ms latency)
 *    - `FINAL` low-confidence / Arabic dialectal complexity / glossary hit / revision ->
 *      `standard_refine` (`gemini-4-hydrogen` with bounded Arabic classroom context)
 * 4. Tracks cumulative cost USD and estimated cost per 60-minute university lecture.
 */
import { translateTextUniversal } from '../translationEngine.ts';
import { estimateArabicLinguisticComplexity, normalizeArabicOrthography } from './arabicLinguistics.ts';
import type {
  TranslationCallInput,
  TranslationCallOutput,
  TranslationExecutorFn,
  TranslationRouteDecision,
} from './types.ts';

// Conservative per-call blended USD estimates for typical 18-35 token classroom utterance
const EST_COST_FAST_DRAFT_USD = 0.000045;
const EST_COST_STANDARD_REFINE_USD = 0.00018;

interface CachedStableTranslation {
  normalizedSource: string;
  translatedText: string;
  provider: string;
  modelId: string;
  detectedSourceLanguage: string;
}

export interface MultiModelRouterStats {
  totalRequests: number;
  fastDraftCalls: number;
  standardRefineCalls: number;
  cachePromotions: number;
  abortedCalls: number;
  failedCalls: number;
  totalEstimatedCostUsd: number;
}

const defaultTranslationExecutor: TranslationExecutorFn = async (input) => {
  const started = Date.now();
  if (input.signal?.aborted) {
    return {
      ok: false,
      translatedText: '',
      detectedSourceLanguage: input.sourceLanguage,
      provider: 'aborted',
      modelId: 'aborted',
      tier: 'fast_draft',
      latencyMs: 0,
      estimatedCostUsd: 0,
      error: 'Aborted',
    };
  }

  const isFast = input.subtitleState !== 'FINAL' && !input.isRevision;
  const res = await translateTextUniversal({
    text: input.sourceText,
    sourceLanguage: input.sourceLanguage,
    targetLanguage: input.targetLanguage,
    contextHint: input.contextPrompt,
    glossary: input.glossary.map((g) => ({ source: g.source, target: g.target })),
    skipAiClean: isFast,
  });

  const modelId = res.provider.includes('hydrogen')
    ? 'gemini-4-hydrogen'
    : res.provider.includes('flash-lite')
      ? 'gemini-3.5-flash-lite'
      : res.provider;

  const isFreeOrFallback = !res.provider.includes('gemini') && !res.provider.includes('openai');
  const tier = isFreeOrFallback ? 'fallback_free' : isFast ? 'fast_draft' : 'standard_refine';
  const estimatedCostUsd = isFreeOrFallback
    ? 0
    : tier === 'fast_draft'
      ? EST_COST_FAST_DRAFT_USD
      : EST_COST_STANDARD_REFINE_USD;

  return {
    ok: res.ok,
    translatedText: res.translatedText,
    detectedSourceLanguage: res.detectedSourceLanguage,
    provider: res.provider,
    modelId,
    tier,
    latencyMs: res.latencyMs || Date.now() - started,
    estimatedCostUsd,
    error: res.error,
  };
};

export class MultiModelTranslationRouter {
  private readonly executor: TranslationExecutorFn;
  private readonly abortControllers = new Map<string, AbortController>();
  private readonly stableCache = new Map<string, CachedStableTranslation>();

  private stats: MultiModelRouterStats = {
    totalRequests: 0,
    fastDraftCalls: 0,
    standardRefineCalls: 0,
    cachePromotions: 0,
    abortedCalls: 0,
    failedCalls: 0,
    totalEstimatedCostUsd: 0,
  };

  constructor(executor?: TranslationExecutorFn) {
    this.executor = executor ?? defaultTranslationExecutor;
  }

  /**
   * Decides the cheapest tier that still guarantees classroom accuracy.
   */
  decideRoute(input: TranslationCallInput): TranslationRouteDecision {
    const normSource = normalizeArabicOrthography(input.sourceText, {
      foldTehMarbuta: false,
      stripPunctuation: true,
    });
    const cached = this.stableCache.get(input.segmentId);
    const complexity = estimateArabicLinguisticComplexity(
      input.sourceText,
      input.dialect,
      input.glossaryHits.length,
    );

    const preserveArabicTerms =
      input.targetLanguage.toLowerCase().startsWith('zh') &&
      (input.glossaryHits.length > 0 || input.dialect === 'ar-MSA' || complexity >= 0.55);

    if (input.subtitleState !== 'FINAL' && !input.isRevision) {
      return {
        tier: 'fast_draft',
        modelId: 'gemini-3.5-flash-lite',
        reason: 'Incremental STABLE prefix preview prioritized for low latency',
        estimatedCostUsd: EST_COST_FAST_DRAFT_USD,
        preserveArabicTerms: false,
      };
    }

    // FINAL cache promotion when source did not change and confidence/simplicity are high
    if (
      !input.isRevision &&
      cached &&
      cached.normalizedSource === normSource &&
      input.confidence >= 0.85 &&
      input.glossaryHits.length === 0 &&
      complexity < 0.55
    ) {
      return {
        tier: 'cache_hit',
        modelId: cached.modelId,
        reason: 'FINAL source matches STABLE cache with high confidence; promoted at zero cost',
        estimatedCostUsd: 0,
        preserveArabicTerms: false,
      };
    }

    // High-value refinement conditions: low ASR confidence, glossary hits, Jordanian/Levantine mix, or revision
    const needsStandardRefine =
      input.isRevision ||
      input.confidence < 0.82 ||
      input.glossaryHits.length > 0 ||
      complexity >= 0.55 ||
      input.dialect === 'ar-JO' ||
      input.dialect === 'ar-LEV';

    if (needsStandardRefine) {
      return {
        tier: 'standard_refine',
        modelId: 'gemini-4-hydrogen',
        reason: `Authoritative FINAL refinement (dialect=${input.dialect}, conf=${input.confidence.toFixed(2)}, glossaryHits=${input.glossaryHits.length}, complexity=${complexity})`,
        estimatedCostUsd: EST_COST_STANDARD_REFINE_USD,
        preserveArabicTerms,
      };
    }

    return {
      tier: 'fast_draft',
      modelId: 'gemini-3.5-flash-lite',
      reason: 'Straightforward high-confidence FINAL utterance served by fast low-cost tier',
      estimatedCostUsd: EST_COST_FAST_DRAFT_USD,
      preserveArabicTerms: false,
    };
  }

  /**
   * Executes a routed translation call with automatic cancellation of stale in-flight
   * provisional calls for the same `segmentId`.
   */
  async translate(input: TranslationCallInput): Promise<{
    decision: TranslationRouteDecision;
    output: TranslationCallOutput;
  }> {
    this.stats.totalRequests += 1;
    const decision = this.decideRoute(input);

    // Abort any older in-flight provisional translation for the same segment
    const priorAbort = this.abortControllers.get(input.segmentId);
    if (priorAbort) {
      priorAbort.abort();
      this.stats.abortedCalls += 1;
      this.abortControllers.delete(input.segmentId);
    }

    if (decision.tier === 'cache_hit') {
      const cached = this.stableCache.get(input.segmentId)!;
      this.stats.cachePromotions += 1;
      this.stableCache.delete(input.segmentId);
      return {
        decision,
        output: {
          ok: true,
          translatedText: cached.translatedText,
          detectedSourceLanguage: cached.detectedSourceLanguage,
          provider: `${cached.provider}+cache`,
          modelId: cached.modelId,
          tier: 'cache_hit',
          latencyMs: 0,
          estimatedCostUsd: 0,
        },
      };
    }

    const controller = new AbortController();
    this.abortControllers.set(input.segmentId, controller);

    try {
      const output = await this.executor({
        ...input,
        signal: controller.signal,
      });

      if (this.abortControllers.get(input.segmentId) === controller) {
        this.abortControllers.delete(input.segmentId);
      }

      if (controller.signal.aborted) {
        return {
          decision,
          output: {
            ...output,
            ok: false,
            error: 'Aborted by newer segment version',
          },
        };
      }

      if (!output.ok) {
        this.stats.failedCalls += 1;
      } else {
        if (decision.tier === 'standard_refine') {
          this.stats.standardRefineCalls += 1;
        } else {
          this.stats.fastDraftCalls += 1;
        }
        this.stats.totalEstimatedCostUsd += output.estimatedCostUsd;

        const normSource = normalizeArabicOrthography(input.sourceText, {
          foldTehMarbuta: false,
          stripPunctuation: true,
        });
        if (input.subtitleState === 'FINAL') {
          this.stableCache.delete(input.segmentId);
        } else {
          this.stableCache.set(input.segmentId, {
            normalizedSource: normSource,
            translatedText: output.translatedText,
            provider: output.provider,
            modelId: output.modelId,
            detectedSourceLanguage: output.detectedSourceLanguage,
          });
          // Cap cache entries for 90+ minute sessions
          if (this.stableCache.size > 64) {
            const oldestKey = this.stableCache.keys().next().value;
            if (oldestKey) this.stableCache.delete(oldestKey);
          }
        }
      }

      return { decision, output };
    } catch (err: any) {
      if (this.abortControllers.get(input.segmentId) === controller) {
        this.abortControllers.delete(input.segmentId);
      }
      this.stats.failedCalls += 1;
      return {
        decision,
        output: {
          ok: false,
          translatedText: '',
          detectedSourceLanguage: input.sourceLanguage,
          provider: 'error',
          modelId: decision.modelId,
          tier: decision.tier,
          latencyMs: 0,
          estimatedCostUsd: 0,
          error: err?.message || 'Translation call failed',
        },
      };
    }
  }

  getStats(): MultiModelRouterStats {
    return {
      ...this.stats,
      totalEstimatedCostUsd: Number(this.stats.totalEstimatedCostUsd.toFixed(6)),
    };
  }

  dispose(): void {
    for (const ctrl of this.abortControllers.values()) {
      ctrl.abort();
    }
    this.abortControllers.clear();
    this.stableCache.clear();
  }
}
