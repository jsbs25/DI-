/**
 * ONE-ULI Layer 4: Translation Intelligence Engine
 *
 * Orchestrates the complete autonomous translation intelligence pipeline:
 * 1. Security boundary verification & audit
 * 2. Multimodal classroom grounding + Cross-lingual semantic memory + Knowledge store lookup
 * 3. Universal Semantic Representation (USIR) + Arabic Morphology & Dialect analysis
 * 4. Adaptive Model Routing (benchmark-driven, license-gated, failover-capable, compute-tiered)
 * 5. Uncertainty-Aware & Glossary-First translation execution
 * 6. Cross-lingual Semantic Fidelity verification (+ optional secondary verification pass on Tier 2)
 * 7. Contrastive `Arabic -> MSA -> Chinese` analysis output
 * 8. Stage-separated latency telemetry recording
 */
import type { TranslationAdapter } from '../adapters/contracts.ts';
import { UniversalSemanticEngine } from '../semantic-engine/usirBuilder.ts';
import { checkSemanticFidelity } from '../semantic-engine/fidelityChecker.ts';
import { AdaptiveModelRouter, type RoutingDecision } from '../model-router/adaptiveRouter.ts';
import { LanguageKnowledgeStore } from '../knowledge-engine/knowledgeStore.ts';
import { CrossLingualSemanticMemory } from '../memory/semanticMemory.ts';
import { MultimodalContextEngine } from '../multimodal-context/multimodalContext.ts';
import { TranslationSecurityBoundary } from '../security/securityBoundary.ts';
import { UliTelemetryCollector } from '../telemetry/metrics.ts';
import { ARABIC_CHINESE_CLASSROOM_GLOSSARY } from '../arabic-lab/jordanianNormalizer.ts';
import {
  UliError,
  type ArabicDialectVariant,
  type GlossaryTerm,
  type SemanticFidelityReport,
  type StageLatencyBreakdown,
  type UliExecutionContext,
  type UliLanguageCode,
  type UliTaskType,
  type UniversalSemanticRepresentation,
} from '../types.ts';

export interface UliTranslateRequest {
  text: string;
  sourceLanguage?: UliLanguageCode;
  targetLanguage: UliLanguageCode;
  dialectHint?: ArabicDialectVariant;
  taskType?: UliTaskType;
  courseOrDomain?: string;
  register?: 'natural' | 'formal' | 'colloquial' | 'academic';
  glossary?: GlossaryTerm[];
  recentTurns?: Array<{ sourceText: string; translatedText?: string; speakerId?: string }>;
  audioSnrDb?: number;
  asrConfidence?: number;
  includeContrastiveAnalysis?: boolean;
  preferOffline?: boolean;
  context: UliExecutionContext;
}

export interface UliTranslateResponse {
  translatedText: string;
  detectedSourceLanguage: UliLanguageCode;
  detectedDialect: ArabicDialectVariant;
  msaEquivalent?: string;
  contrastiveTriple?: {
    originalArabic: string;
    modernStandardArabic: string;
    chineseTranslation: string;
    dialectTag: ArabicDialectVariant;
    morphologyHighlights: Array<{ surface: string; root: string | null; patternWazn: string | null; msa?: string }>;
  };
  usir: UniversalSemanticRepresentation;
  fidelity: SemanticFidelityReport;
  routing: RoutingDecision;
  adapterUsed: string;
  modelUsed: string;
  failoverAttempted: boolean;
  secondaryVerified: boolean;
  stageLatencies: StageLatencyBreakdown;
}

export class UliTranslationIntelligenceEngine {
  private readonly semanticEngine: UniversalSemanticEngine;
  private readonly router: AdaptiveModelRouter;
  private readonly knowledgeStore: LanguageKnowledgeStore;
  private readonly memory: CrossLingualSemanticMemory;
  private readonly multimodal: MultimodalContextEngine;
  private readonly security: TranslationSecurityBoundary;
  private readonly telemetry: UliTelemetryCollector;
  private readonly adapters = new Map<string, TranslationAdapter>();

  constructor(deps: {
    semanticEngine: UniversalSemanticEngine;
    router: AdaptiveModelRouter;
    knowledgeStore: LanguageKnowledgeStore;
    memory: CrossLingualSemanticMemory;
    multimodal: MultimodalContextEngine;
    security: TranslationSecurityBoundary;
    telemetry: UliTelemetryCollector;
  }) {
    this.semanticEngine = deps.semanticEngine;
    this.router = deps.router;
    this.knowledgeStore = deps.knowledgeStore;
    this.memory = deps.memory;
    this.multimodal = deps.multimodal;
    this.security = deps.security;
    this.telemetry = deps.telemetry;
  }

  registerTranslationAdapter(adapter: TranslationAdapter, supportedPairs?: string[]): void {
    this.adapters.set(adapter.descriptor.id, adapter);
    this.router.registerModel(adapter.descriptor, supportedPairs);
  }

  async translate(req: UliTranslateRequest): Promise<UliTranslateResponse> {
    const cleanText = String(req.text || '').trim();
    if (!cleanText) {
      throw new UliError('INVALID_INPUT', 'Translation source text cannot be empty.');
    }

    // 1. Gather privacy-scoped multimodal grounding + personal semantic memory + curated knowledge
    const mmContext = this.multimodal.getGroundingContext(req.context);
    const memoryGlossary = this.memory.recallGlossaryForUser(
      req.context,
      req.context.userId,
      req.courseOrDomain,
    );
    const knowledgeHits = await this.knowledgeStore.lookup({
      queryText: cleanText,
      targetLanguage: req.targetLanguage,
      onlyApproved: true,
      limit: 12,
    });
    const knowledgeGlossary: GlossaryTerm[] = knowledgeHits
      .filter((k) => k.kind === 'domain_term' || k.kind === 'dialect_lexicon' || k.kind === 'user_glossary')
      .map((k) => ({
        source: k.sourceTerm,
        target: k.targetTerm,
        domain: k.domain,
        dialect: k.dialect,
        mandatory: k.kind === 'domain_term',
      }));

    const mergedGlossary = this.mergeGlossaries([
      ...(req.glossary || []),
      ...memoryGlossary,
      ...mmContext.inferredGlossary,
      ...knowledgeGlossary,
      ...ARABIC_CHINESE_CLASSROOM_GLOSSARY,
    ]);

    // 2. Build USIR Semantic Representation (strictly timed separately!)
    const semStart = performance.now();
    const usir = await this.semanticEngine.analyze({
      text: cleanText,
      sourceLanguage: req.sourceLanguage,
      dialectHint: req.dialectHint,
      recentTurns: req.recentTurns,
      multimodalAnchors: mmContext.anchors.map((a) => ({
        sourceType: a.sourceType,
        text: a.text,
        terms: a.extractedArabicTerms,
      })),
      audioSnrDb: req.audioSnrDb,
      asrConfidence: req.asrConfidence,
      context: req.context,
    });
    const semanticAnalysisMs = Number((performance.now() - semStart).toFixed(3));
    this.telemetry.recordStage('semanticAnalysisMs', semanticAnalysisMs);

    // 3. Autonomous Adaptive Model Routing
    const routing = this.router.route({
      kind: 'translation',
      sourceLanguage: usir.sourceLanguage,
      targetLanguage: req.targetLanguage,
      dialect: usir.detectedDialect,
      taskType: req.taskType || 'conversational',
      usir,
      allowExternalCloud: req.context.allowExternalCloud,
      allowNonCommercialResearch: req.context.allowNonCommercialResearch,
      preferOffline: req.preferOffline,
    });

    const orderedAdapterIds = [
      ...(routing.selectedModelId ? [routing.selectedModelId] : []),
      ...routing.fallbackChain,
    ];
    if (orderedAdapterIds.length === 0) {
      throw new UliError('ADAPTER_UNAVAILABLE', routing.reason, { retryable: false });
    }

    // 4. Execute with automatic failover + stage latency tracking
    let selectedResp = null;
    let failoverAttempted = false;
    let lastErr: unknown = null;
    const txStart = performance.now();

    for (let i = 0; i < orderedAdapterIds.length; i++) {
      const adapterId = orderedAdapterIds[i];
      const adapter = this.adapters.get(adapterId);
      if (!adapter) continue;
      if (i > 0) failoverAttempted = true;

      const attemptStart = performance.now();
      try {
        const resp = await adapter.translate({
          sourceText: cleanText,
          sourceLanguage: usir.sourceLanguage,
          targetLanguage: req.targetLanguage,
          detectedDialect: usir.detectedDialect,
          usir,
          glossary: mergedGlossary,
          recentContext: req.recentTurns?.map((t) => ({
            source: t.sourceText,
            target: t.translatedText || '',
            speaker: t.speakerId,
          })),
          multimodalContext: mmContext.promptSummary || undefined,
          register: req.register || 'natural',
          preserveKeyArabicTerms: req.targetLanguage.startsWith('zh') && usir.detectedDialect.startsWith('ar'),
          avoidHallucinationFiller: usir.uncertaintyScore >= 0.25,
          context: req.context,
        });
        const attemptMs = Number((performance.now() - attemptStart).toFixed(3));
        this.router.recordExecutionOutcome({
          modelId: adapterId,
          ok: true,
          latencyMs: attemptMs,
          estimatedCostUsd: resp.estimatedCostUsd,
        });
        selectedResp = resp;
        break;
      } catch (err) {
        const attemptMs = Number((performance.now() - attemptStart).toFixed(3));
        this.router.recordExecutionOutcome({
          modelId: adapterId,
          ok: false,
          latencyMs: attemptMs,
        });
        lastErr = err;
      }
    }

    if (!selectedResp) {
      throw new UliError(
        'UPSTREAM_ERROR',
        `All eligible translation adapters failed: ${String((lastErr as any)?.message || lastErr)}`,
        { retryable: true, cause: lastErr },
      );
    }

    // 5. Semantic Fidelity Check (+ optional Tier-2 secondary verification failover when fidelity fails)
    let fidelity = checkSemanticFidelity({
      usir,
      translatedText: selectedResp.translatedText,
      targetLanguage: req.targetLanguage,
      glossary: mergedGlossary,
    });
    let secondaryVerified = routing.requiresSecondaryVerification;

    if (routing.requiresSecondaryVerification && !fidelity.passed && orderedAdapterIds.length > 1) {
      const backupId = orderedAdapterIds.find((id) => id !== selectedResp!.adapterId);
      const backupAdapter = backupId ? this.adapters.get(backupId) : undefined;
      if (backupAdapter) {
        try {
          const second = await backupAdapter.translate({
            sourceText: cleanText,
            sourceLanguage: usir.sourceLanguage,
            targetLanguage: req.targetLanguage,
            detectedDialect: usir.detectedDialect,
            usir,
            glossary: mergedGlossary,
            multimodalContext: mmContext.promptSummary || undefined,
            avoidHallucinationFiller: true,
            context: req.context,
          });
          const secondFidelity = checkSemanticFidelity({
            usir,
            translatedText: second.translatedText,
            targetLanguage: req.targetLanguage,
            glossary: mergedGlossary,
          });
          if (secondFidelity.score > fidelity.score) {
            selectedResp = second;
            fidelity = secondFidelity;
            failoverAttempted = true;
          }
        } catch {
          // Keep primary output if secondary verifier fails
        }
      }
    }

    const translationInferenceMs = Number((performance.now() - txStart).toFixed(3));
    const stageLatencies: StageLatencyBreakdown = {
      semanticAnalysisMs,
      translationInferenceMs,
      finalTxMs: Number((semanticAnalysisMs + translationInferenceMs).toFixed(3)),
    };
    this.telemetry.recordBreakdown(stageLatencies);

    this.security.recordModelExecutionAudit({
      userId: req.context.userId,
      sessionId: req.context.sessionId,
      modelVersion: `${selectedResp.adapterId}@${selectedResp.modelName}`,
      detail: `tier=${routing.computeTier}, dialect=${usir.detectedDialect}, fidelity=${fidelity.score}`,
    });

    const contrastiveTriple =
      (req.includeContrastiveAnalysis || usir.detectedDialect.startsWith('ar-')) &&
      usir.sourceLanguage === 'ar'
        ? {
            originalArabic: cleanText,
            modernStandardArabic: usir.msaNormalizedText || cleanText,
            chineseTranslation: selectedResp.translatedText,
            dialectTag: usir.detectedDialect,
            morphologyHighlights: usir.arabicMorphology.slice(0, 12).map((m) => ({
              surface: m.surface,
              root: m.root,
              patternWazn: m.patternWazn,
              msa: m.msaEquivalent,
            })),
          }
        : undefined;

    return {
      translatedText: selectedResp.translatedText,
      detectedSourceLanguage: selectedResp.detectedSourceLanguage,
      detectedDialect: usir.detectedDialect,
      msaEquivalent: selectedResp.msaEquivalent || usir.msaNormalizedText,
      contrastiveTriple,
      usir,
      fidelity,
      routing,
      adapterUsed: selectedResp.adapterId,
      modelUsed: selectedResp.modelName,
      failoverAttempted,
      secondaryVerified,
      stageLatencies,
    };
  }

  private mergeGlossaries(list: GlossaryTerm[]): GlossaryTerm[] {
    const out: GlossaryTerm[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      const key = item.source.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }
}
