/**
 * ONE World-Class Real-Time Interpretation Engine (V3) — Core Types
 *
 * Canonical types shared across the unified ASR router, 3-state subtitle engine,
 * bounded Arabic classroom context engine, adaptive audio queue, Shadow Mode
 * comparator, and dual-track (synthetic vs real-audio) evaluation harness.
 */

export type EngineRolloutMode = 'legacy' | 'shadow' | 'v3';

export type SubtitleLifecycleState = 'PROVISIONAL' | 'STABLE' | 'FINAL';

export type ArabicDialectTag =
  | 'ar-JO'
  | 'ar-LEV'
  | 'ar-MSA'
  | 'ar-EG'
  | 'ar-GULF'
  | 'ar-MIXED'
  | 'zh'
  | 'en'
  | 'mixed'
  | 'other';

export interface GlossaryEntryV3 {
  source: string;
  target: string;
  /** Optional Arabic root or learner note */
  note?: string;
  /** Optional origin: user custom, preset, or extracted from course material */
  origin?: 'user' | 'preset' | 'extracted';
}

export interface ClassroomTurnRecord {
  segmentId: string;
  sequenceNumber: number;
  speakerLabel: string;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  dialect: ArabicDialectTag;
  finalizedAtMs: number;
}

export interface ClassroomContextSnapshot {
  classroomTopic: string;
  dialectHint: ArabicDialectTag;
  recentTurns: ClassroomTurnRecord[];
  glossary: GlossaryEntryV3[];
  confirmedEntities: string[];
  totalContextChars: number;
}

export interface AsrStreamEventV3 {
  sessionId: string;
  sessionEpoch: number;
  channel: 'A' | 'B';
  providerId: string;
  providerSegmentId?: string;
  text: string;
  isDelta: boolean;
  isFinal: boolean;
  isCorrection?: boolean;
  sourceLanguage: string;
  confidence?: number;
  speakerId?: string;
  speakerLabel?: string;
  timestampMs: number;
  audioOffsetMs?: number;
}

export type AsrProviderKind = 'gemini_live' | 'gemini_transcribe_live' | 'sherpa_onnx' | 'qwen3_asr';

export interface AsrProviderHealth {
  providerId: AsrProviderKind;
  label: string;
  locality: 'cloud' | 'local' | 'sidecar';
  available: boolean;
  streamingSupported: boolean;
  arabicDialectSupport: 'high' | 'medium' | 'experimental' | 'none';
  license: string;
  avgLatencyMs: number | null;
  consecutiveErrors: number;
  lastError?: string;
  reason?: string;
}

export interface AsrProviderAdapter {
  readonly id: AsrProviderKind;
  readonly label: string;
  readonly locality: 'cloud' | 'local' | 'sidecar';
  readonly streamingSupported: boolean;
  readonly arabicDialectSupport: 'high' | 'medium' | 'experimental' | 'none';
  readonly license: string;
  checkAvailability(): Promise<AsrProviderHealth>;
  supportsLanguage(languageCode: string): boolean;
  /** Optional offline/chunk transcription hook for audio evaluation or fallback */
  transcribePcm16?(opts: {
    pcm16: Buffer;
    sampleRate: number;
    sourceLanguage: string;
    signal?: AbortSignal;
  }): Promise<{ ok: boolean; text: string; confidence: number; latencyMs: number; error?: string }>;
}

export type TranslationModelTier = 'fast_draft' | 'standard_refine' | 'cache_hit' | 'fallback_free';

export interface TranslationRouteDecision {
  tier: TranslationModelTier;
  modelId: string;
  reason: string;
  estimatedCostUsd: number;
  preserveArabicTerms: boolean;
}

export interface TranslationCallInput {
  segmentId: string;
  sourceText: string;
  sourceLanguage: string;
  targetLanguage: string;
  subtitleState: SubtitleLifecycleState;
  dialect: ArabicDialectTag;
  confidence: number;
  classroomTopic: string;
  contextPrompt: string;
  glossary: GlossaryEntryV3[];
  glossaryHits: GlossaryEntryV3[];
  isRevision: boolean;
  signal?: AbortSignal;
}

export interface TranslationCallOutput {
  ok: boolean;
  translatedText: string;
  detectedSourceLanguage: string;
  provider: string;
  modelId: string;
  tier: TranslationModelTier;
  latencyMs: number;
  estimatedCostUsd: number;
  error?: string;
}

export type TranslationExecutorFn = (input: TranslationCallInput) => Promise<TranslationCallOutput>;

export interface SubtitleSegmentV3 {
  segmentId: string;
  sessionEpoch: number;
  sequenceNumber: number;
  version: number;
  channel: 'A' | 'B';
  speakerId: string;
  speakerLabel: string;
  sourceLanguage: string;
  targetLanguage: string;
  detectedDialect: ArabicDialectTag;
  subtitleState: SubtitleLifecycleState;
  sourceText: string;
  stableSourcePrefix: string;
  provisionalSourceSuffix: string;
  translatedText: string;
  stableTranslatedPrefix: string;
  provisionalTranslatedSuffix: string;
  glossaryHits: GlossaryEntryV3[];
  confidence: number;
  isFinalized: boolean;
  isRevision: boolean;
  provider: string;
  modelTier: TranslationModelTier;
  startMs: number;
  endMs: number;
  firstSourceAtMs: number | null;
  firstTranslatedAtMs: number | null;
  firstStableAtMs: number | null;
  finalizedAtMs: number | null;
  revisionCount: number;
  flickerCount: number;
}

export interface SubtitleWireEventV3 {
  type: 'session.segment.update';
  pipelineVersion: 'v3';
  sessionEpoch: number;
  channel: 'A' | 'B';
  segmentId: string;
  sequenceNumber: number;
  version: number;
  speakerId: string;
  speakerLabel: string;
  sourceLanguage: string;
  targetLanguage: string;
  detectedDialect: ArabicDialectTag;
  subtitleState: SubtitleLifecycleState;
  /** Legacy compatibility mapping for existing transcriptStore */
  state: 'listening' | 'recognizing' | 'translating' | 'finalized';
  sourceText: string;
  stableSourcePrefix: string;
  translatedText: string;
  stableTranslatedPrefix: string;
  glossaryHits: Array<{ source: string; target: string }>;
  isFinalized: boolean;
  isRevision: boolean;
  startMs: number;
  endMs: number;
  confidence: number;
  provider: string;
  modelTier: TranslationModelTier;
}

export type AudioChunkDurationMs = 20 | 40 | 60 | 100;

export interface AdaptiveAudioPolicyConfig {
  defaultChunkMs: AudioChunkDurationMs;
  minChunkMs: AudioChunkDurationMs;
  maxChunkMs: AudioChunkDurationMs;
  maxQueueFrames: number;
  maxFrameAgeMs: number;
  congestionRttMs: number;
  recoveryRttMs: number;
}

export interface AdaptiveQueueStats {
  currentChunkMs: AudioChunkDurationMs;
  enqueuedFrames: number;
  flushedPackets: number;
  droppedStaleFrames: number;
  droppedOverflowFrames: number;
  reconnectDrops: number;
  currentQueueDepth: number;
  lastRttMs: number;
  totalBytesDropped: number;
}

export interface ShadowComparisonSnapshot {
  sessionId: string;
  mode: EngineRolloutMode;
  capturedAtIso: string;
  legacyFinalCount: number;
  v3FinalCount: number;
  v3ProvisionalUpdates: number;
  v3StableUpdates: number;
  v3DuplicateBlocked: number;
  v3StaleEpochBlocked: number;
  v3LateAfterFinalBlocked: number;
  v3FlickerEvents: number;
  v3GlossaryMatches: number;
  v3DialectCounts: Record<string, number>;
  v3AvgFirstSourceMs: number | null;
  v3AvgFirstTranslatedMs: number | null;
  v3AvgStableMs: number | null;
  v3AvgFinalMs: number | null;
  v3EstimatedCostUsd: number;
  adaptiveQueue: AdaptiveQueueStats;
  lastLegacyFinal?: { source: string; translated: string };
  lastV3Final?: { source: string; translated: string; dialect: ArabicDialectTag; state: SubtitleLifecycleState };
}

export type EvaluationDatasetKind = 'synthetic_simulation' | 'real_audio_recording';

export type EvaluationDirection =
  | 'ar->zh'
  | 'zh->ar'
  | 'ar-JO->zh'
  | 'ar-LEV->zh'
  | 'ar-MSA->zh'
  | 'en->zh'
  | 'en->ar'
  | 'mixed';

export type EvaluationScenarioCategory =
  | 'slow_speech'
  | 'normal_classroom'
  | 'fast_speech'
  | 'continuous_monologue'
  | 'long_sentence'
  | 'domain_terminology'
  | 'background_noise'
  | 'network_jitter'
  | 'long_soak';

export interface LatencyDistribution {
  p50: number;
  p90: number;
  p95: number;
  mean: number;
  samples: number;
}

export interface ScenarioEvalResult {
  id: string;
  title: string;
  direction: EvaluationDirection;
  category: EvaluationScenarioCategory;
  passed: boolean;
  firstSourceLatencyMs: number;
  firstTranslationLatencyMs: number;
  stableSubtitleLatencyMs: number;
  finalLatencyMs: number;
  wer: number;
  cer: number;
  translationAccuracy: number;
  omissionRate: number;
  duplicateSubtitleRate: number;
  terminologyAccuracy: number;
  networkRecoverySuccessRate: number;
  flickerCount: number;
  estimatedCostPerHourUsd: number;
  notes: string[];
}

export interface EvaluationReport {
  reportId: string;
  generatedAtIso: string;
  datasetKind: EvaluationDatasetKind;
  realAudioVerified: boolean;
  honestDisclosure: string;
  engineVersion: string;
  scenarioCount: number;
  passedCount: number;
  directionsCovered: EvaluationDirection[];
  categoriesCovered: EvaluationScenarioCategory[];
  latencies: {
    firstSourceMs: LatencyDistribution;
    firstTranslationMs: LatencyDistribution;
    stableSubtitleMs: LatencyDistribution;
    finalResultMs: LatencyDistribution;
  };
  quality: {
    avgWer: number;
    avgCer: number;
    avgTranslationAccuracy: number;
    avgOmissionRate: number;
    avgDuplicateSubtitleRate: number;
    avgTerminologyAccuracy: number;
    avgNetworkRecoverySuccessRate: number;
  };
  resources: {
    heapUsedMb: number;
    rssMb: number;
    cpuUserMs: number;
    cpuSystemMs: number;
    estimatedCostPerClassroomHourUsd: number;
  };
  shadowDeltaVsLegacy?: {
    legacyDuplicateRate: number;
    v3DuplicateRate: number;
    legacyFlickerEvents: number;
    v3FlickerEvents: number;
    legacyTerminologyAccuracy: number;
    v3TerminologyAccuracy: number;
  };
  scenarios: ScenarioEvalResult[];
}
