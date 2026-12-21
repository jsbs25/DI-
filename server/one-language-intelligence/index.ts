/**
 * ONE UNIVERSAL LANGUAGE INTELLIGENCE (ONE-ULI) — Unified Engine Facade
 *
 * Composes all 8 architectural layers + Security Boundary + Benchmark/Telemetry
 * into a single modular, testable, zero-vendor-lock-in subsystem that coexists
 * alongside ONE's existing interpreter without breaking or replacing production pipelines.
 */
import { UniversalSemanticEngine } from './semantic-engine/usirBuilder.ts';
import { AdaptiveModelRouter } from './model-router/adaptiveRouter.ts';
import { LanguageKnowledgeStore } from './knowledge-engine/knowledgeStore.ts';
import { ContinuousLanguageImprovementPipeline } from './knowledge-engine/continuousLearning.ts';
import { CrossLingualSemanticMemory } from './memory/semanticMemory.ts';
import { MultimodalContextEngine } from './multimodal-context/multimodalContext.ts';
import { TranslationSecurityBoundary } from './security/securityBoundary.ts';
import { UliTelemetryCollector } from './telemetry/metrics.ts';
import { UliTranslationIntelligenceEngine } from './translation-engine/translationEngine.ts';
import { DirectS2SExperimentBranch, SpeechGenerationOrchestrator } from './speech-generation/speechOrchestrator.ts';
import {
  ExistingOneUniversalTranslationAdapter,
  OfflineContrastiveLexicalAdapter,
  OllamaLocalTranslationAdapter,
  RESEARCH_ONLY_NLLB_DESCRIPTOR,
} from './adapters/builtinAdapters.ts';
import { probeLocalIntelligenceCapabilities } from './local-inference/capabilityProbe.ts';

export class OneUniversalLanguageIntelligence {
  readonly security: TranslationSecurityBoundary;
  readonly telemetry: UliTelemetryCollector;
  readonly semanticEngine: UniversalSemanticEngine;
  readonly router: AdaptiveModelRouter;
  readonly knowledgeStore: LanguageKnowledgeStore;
  readonly improvementPipeline: ContinuousLanguageImprovementPipeline;
  readonly memory: CrossLingualSemanticMemory;
  readonly multimodal: MultimodalContextEngine;
  readonly speechOrchestrator: SpeechGenerationOrchestrator;
  readonly directS2SBranch: DirectS2SExperimentBranch;
  readonly translationEngine: UliTranslationIntelligenceEngine;

  private readonly ollamaAdapter: OllamaLocalTranslationAdapter;

  constructor() {
    this.security = new TranslationSecurityBoundary();
    this.telemetry = new UliTelemetryCollector();
    this.semanticEngine = new UniversalSemanticEngine();
    this.router = new AdaptiveModelRouter();
    this.knowledgeStore = new LanguageKnowledgeStore(true);
    this.improvementPipeline = new ContinuousLanguageImprovementPipeline(this.security);
    this.memory = new CrossLingualSemanticMemory(this.security);
    this.multimodal = new MultimodalContextEngine(this.security);
    this.speechOrchestrator = new SpeechGenerationOrchestrator();
    this.directS2SBranch = new DirectS2SExperimentBranch();

    this.translationEngine = new UliTranslationIntelligenceEngine({
      semanticEngine: this.semanticEngine,
      router: this.router,
      knowledgeStore: this.knowledgeStore,
      memory: this.memory,
      multimodal: this.multimodal,
      security: this.security,
      telemetry: this.telemetry,
    });

    // Register pluggable adapters with explicit commercial license metadata
    const offlineLexical = new OfflineContrastiveLexicalAdapter();
    this.ollamaAdapter = new OllamaLocalTranslationAdapter();
    const existingOneChain = new ExistingOneUniversalTranslationAdapter();

    this.translationEngine.registerTranslationAdapter(offlineLexical, ['ar->zh', 'zh->ar', 'ar->en', 'en->zh']);
    this.translationEngine.registerTranslationAdapter(this.ollamaAdapter, ['ar->zh', 'zh->ar', 'ar->en', 'en->ar', 'en->zh', 'zh->en']);
    this.translationEngine.registerTranslationAdapter(existingOneChain, ['ar->zh', 'zh->ar', 'en->zh', 'zh->en']);

    // Register non-commercial reference model strictly to enforce commercial license blocking in production
    this.router.registerModel(RESEARCH_ONLY_NLLB_DESCRIPTOR, ['ar->zh', 'zh->ar']);

    // Seed conservative initial benchmark priors (updated whenever ONE Benchmark runs)
    const nowIso = new Date().toISOString();
    this.router.recordBenchmarkQuality({
      modelId: offlineLexical.descriptor.id,
      languagePair: 'ar->zh',
      qualityScore: 0.45,
      evaluatedAtIso: nowIso,
      benchmarkVersion: 'seed-v1',
      sampleCount: 12,
    });
    this.router.recordBenchmarkQuality({
      modelId: this.ollamaAdapter.descriptor.id,
      languagePair: 'ar->zh',
      qualityScore: 0.84,
      evaluatedAtIso: nowIso,
      benchmarkVersion: 'seed-v1',
      sampleCount: 4,
    });
    this.router.recordBenchmarkQuality({
      modelId: existingOneChain.descriptor.id,
      languagePair: 'ar->zh',
      qualityScore: 0.82,
      evaluatedAtIso: nowIso,
      benchmarkVersion: 'seed-v1',
      sampleCount: 12,
    });
  }

  async refreshLocalRuntimeHealth() {
    const localReport = await probeLocalIntelligenceCapabilities();
    const ollamaHealth = await this.ollamaAdapter.checkHealth();
    this.router.setModelAvailability(this.ollamaAdapter.descriptor.id, ollamaHealth.healthy);
    return { localReport, ollamaHealth };
  }
}

export const oneUli = new OneUniversalLanguageIntelligence();
