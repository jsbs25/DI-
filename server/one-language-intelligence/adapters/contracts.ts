/**
 * ONE-ULI Unified Adapter Contracts (7 Core Pluggable Interfaces)
 *
 * Every model (local, self-hosted sidecar, or optional cloud) enters ONE-ULI strictly
 * through these adapters so no vendor lock-in can form and every component can be
 * benchmarked, replaced, or rolled back independently.
 */
import type {
  ArabicDialectVariant,
  ConnectivityTier,
  GlossaryTerm,
  UliExecutionContext,
  UliLanguageCode,
  UniversalSemanticRepresentation,
} from '../types.ts';

export interface AdapterLicenseMetadata {
  spdxId: string;
  commercialAllowed: boolean;
  modificationAllowed: boolean;
  attributionRequired: boolean;
  notes?: string;
}

export interface AdapterDescriptor {
  id: string;
  name: string;
  kind: 'llm' | 'asr' | 'translation' | 'tts' | 'streaming_s2s' | 'semantic' | 'knowledge';
  provider: string;
  version: string;
  connectivityTier: ConnectivityTier;
  supportedLanguages: string[];
  supportedDialects?: ArabicDialectVariant[];
  license: AdapterLicenseMetadata;
  estimatedCostUsdPer1kUnits: number;
  maxConcurrency: number;
}

export interface AdapterHealthStatus {
  adapterId: string;
  healthy: boolean;
  connectivityTier: ConnectivityTier;
  checkedAtMs: number;
  latencyMs: number | null;
  consecutiveFailures: number;
  reason: string;
}

// 1. LanguageModelAdapter
export interface LanguageModelRequest {
  systemPrompt?: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  context: UliExecutionContext;
}

export interface LanguageModelResponse {
  text: string;
  adapterId: string;
  modelName: string;
  inferenceMs: number;
  estimatedCostUsd: number;
  tokensUsed?: { input: number; output: number };
}

export interface LanguageModelAdapter {
  readonly descriptor: AdapterDescriptor;
  checkHealth(): Promise<AdapterHealthStatus>;
  generate(req: LanguageModelRequest): Promise<LanguageModelResponse>;
}

// 2. SpeechRecognitionAdapter
export interface SpeechRecognitionRequest {
  pcm16: Buffer;
  sampleRate: number;
  languageHint?: UliLanguageCode;
  dialectHint?: ArabicDialectVariant;
  promptBiasTerms?: string[];
  isFinalChunk?: boolean;
  context: UliExecutionContext;
}

export interface SpeechRecognitionResponse {
  text: string;
  detectedLanguage: UliLanguageCode;
  detectedDialect?: ArabicDialectVariant;
  confidence: number;
  isFinal: boolean;
  inferenceMs: number;
  adapterId: string;
  words?: Array<{ word: string; startMs: number; endMs: number; confidence: number }>;
}

export interface SpeechRecognitionAdapter {
  readonly descriptor: AdapterDescriptor;
  readonly supportsNativeStreaming: boolean;
  checkHealth(): Promise<AdapterHealthStatus>;
  transcribe(req: SpeechRecognitionRequest): Promise<SpeechRecognitionResponse>;
}

// 3. TranslationAdapter
export interface TranslationAdapterRequest {
  sourceText: string;
  sourceLanguage: UliLanguageCode;
  targetLanguage: UliLanguageCode;
  detectedDialect?: ArabicDialectVariant;
  usir?: UniversalSemanticRepresentation;
  glossary?: GlossaryTerm[];
  recentContext?: Array<{ source: string; target: string; speaker?: string }>;
  multimodalContext?: string;
  register?: 'natural' | 'formal' | 'colloquial' | 'academic';
  preserveKeyArabicTerms?: boolean;
  avoidHallucinationFiller?: boolean;
  context: UliExecutionContext;
}

export interface TranslationAdapterResponse {
  translatedText: string;
  detectedSourceLanguage: UliLanguageCode;
  msaEquivalent?: string;
  adapterId: string;
  modelName: string;
  inferenceMs: number;
  estimatedCostUsd: number;
  confidence: number;
  appliedGlossaryTerms: string[];
}

export interface TranslationAdapter {
  readonly descriptor: AdapterDescriptor;
  checkHealth(): Promise<AdapterHealthStatus>;
  translate(req: TranslationAdapterRequest): Promise<TranslationAdapterResponse>;
}

// 4. SpeechSynthesisAdapter
export interface SpeechSynthesisRequest {
  text: string;
  language: UliLanguageCode;
  dialect?: ArabicDialectVariant;
  diacritizedText?: string;
  phoneticG2P?: string;
  speakingRate?: number; // 0.7..1.4
  pitchSemitones?: number;
  voiceId?: string;
  /** Strictly false by default; cloning requires explicit documented biometric consent. */
  allowVoiceCloning?: boolean;
  context: UliExecutionContext;
}

export interface SpeechSynthesisResponse {
  audioBuffer: Buffer;
  mimeType: string;
  sampleRate: number;
  durationMs: number;
  inferenceMs: number;
  adapterId: string;
}

export interface SpeechSynthesisAdapter {
  readonly descriptor: AdapterDescriptor;
  readonly supportsChunkStreaming: boolean;
  checkHealth(): Promise<AdapterHealthStatus>;
  synthesize(req: SpeechSynthesisRequest): Promise<SpeechSynthesisResponse>;
}

// 5. StreamingAdapter (for incremental pipelines AND direct S2S experimental branches)
export interface StreamingSessionConfig {
  sessionId: string;
  sourceLanguage: UliLanguageCode;
  targetLanguage: UliLanguageCode;
  dialectHint?: ArabicDialectVariant;
  mode: 'modular_cascade' | 'direct_s2s_experiment';
  context: UliExecutionContext;
}

export interface StreamingEvent {
  type: 'asr_partial' | 'asr_final' | 'tx_partial' | 'tx_stable' | 'tx_final' | 'audio_chunk' | 'error';
  segmentId: string;
  timestampMs: number;
  sourceText?: string;
  translatedText?: string;
  audioPcm16?: Buffer;
  confidence?: number;
  errorMessage?: string;
}

export interface StreamingAdapter {
  readonly descriptor: AdapterDescriptor;
  checkHealth(): Promise<AdapterHealthStatus>;
  openStream(
    config: StreamingSessionConfig,
    onEvent: (event: StreamingEvent) => void,
  ): Promise<{
    pushAudio(pcm16: Buffer, sampleRate: number, capturedAtMs: number): Promise<void>;
    flush(): Promise<void>;
    close(): Promise<void>;
  }>;
}

// 6. SemanticAdapter
export interface SemanticAnalysisRequest {
  text: string;
  sourceLanguage?: UliLanguageCode;
  dialectHint?: ArabicDialectVariant;
  recentTurns?: Array<{ sourceText: string; translatedText?: string; speakerId?: string }>;
  multimodalAnchors?: Array<{ sourceType: string; text: string; terms: string[] }>;
  audioSnrDb?: number;
  asrConfidence?: number;
  context?: UliExecutionContext;
}

export interface SemanticAdapter {
  readonly descriptor: AdapterDescriptor;
  analyze(req: SemanticAnalysisRequest): Promise<UniversalSemanticRepresentation>;
}

// 7. KnowledgeAdapter
export interface KnowledgeQuery {
  queryText: string;
  sourceLanguage?: UliLanguageCode;
  targetLanguage?: UliLanguageCode;
  dialect?: ArabicDialectVariant;
  domain?: string;
  onlyApproved?: boolean;
  limit?: number;
}

export interface KnowledgeRecord {
  id: string;
  kind:
    | 'arabic_root'
    | 'morphology_pattern'
    | 'verb_conjugation'
    | 'nominal_inflection'
    | 'grammar_rule'
    | 'pronunciation_rule'
    | 'dialect_lexicon'
    | 'domain_term'
    | 'parallel_corpus'
    | 'verified_correction'
    | 'user_glossary';
  sourceTerm: string;
  targetTerm: string;
  msaEquivalent?: string;
  root?: string;
  language: UliLanguageCode;
  targetLanguage: UliLanguageCode;
  dialect?: ArabicDialectVariant;
  domain?: string;
  sourceProvenance: string;
  license: string;
  qualityScore: number; // 0..1
  version: number;
  approved: boolean;
  approvedBy?: string;
  createdAtIso: string;
  updatedAtIso: string;
  ownerScope: 'global_curated' | `user:${string}`;
  notes?: string;
}

export interface KnowledgeAdapter {
  readonly descriptor: AdapterDescriptor;
  lookup(query: KnowledgeQuery): Promise<KnowledgeRecord[]>;
  propose(record: Omit<KnowledgeRecord, 'id' | 'version' | 'approved' | 'createdAtIso' | 'updatedAtIso'>): Promise<{
    accepted: boolean;
    recordId?: string;
    conflictWithIds?: string[];
    reason: string;
  }>;
}
