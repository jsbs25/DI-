/**
 * ONE UNIVERSAL LANGUAGE INTELLIGENCE (ONE-ULI)
 * Unified Data Protocol, Error Protocol, Timeout & Cancellation Protocol, and Core Domain Types.
 *
 * Design invariants:
 * - Zero vendor lock-in: every external or local model is addressed via normalized contracts.
 * - Explicit separation of offline vs weak-network vs online-enhanced capabilities.
 * - Strict stage-separated telemetry so audio capture, queue wait, network, and inference are never conflated.
 */

export type UliLanguageCode =
  | 'ar'
  | 'zh'
  | 'en'
  | 'fr'
  | 'es'
  | 'de'
  | 'ja'
  | 'ko'
  | 'ru'
  | 'tr'
  | 'auto'
  | string;

export type ArabicDialectVariant =
  | 'ar-MSA'
  | 'ar-JO-urban'
  | 'ar-JO-rural'
  | 'ar-PS'
  | 'ar-LEV'
  | 'ar-SY'
  | 'ar-LB'
  | 'ar-GULF'
  | 'ar-EG'
  | 'ar-MA'
  | 'zh-CN'
  | 'en'
  | 'mixed'
  | 'unknown';

export type ConnectivityTier = 'full_offline' | 'weak_network' | 'online_enhanced';

/**
 * Four-state subtitle lifecycle strictly distinguishing tentative ASR,
 * provisional draft translation, frozen stable prefix, and authoritative final output.
 */
export type UliSubtitleState =
  | 'tentative_asr'
  | 'provisional_tx'
  | 'stable_prefix'
  | 'final';

export type UliTaskType =
  | 'realtime_simultaneous'
  | 'classroom_lecture'
  | 'conversational'
  | 'document_translation'
  | 'contrastive_arabic_analysis'
  | 'speech_to_speech_experiment';

export type UliComputeTier = 'tier0_light' | 'tier1_balanced' | 'tier2_deep_verified';

export type UliErrorCode =
  | 'INVALID_INPUT'
  | 'UNAUTHORIZED'
  | 'PRIVACY_BOUNDARY_VIOLATION'
  | 'CONSENT_REQUIRED'
  | 'LICENSE_BLOCKED'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'ADAPTER_UNAVAILABLE'
  | 'BACKPRESSURE_DROPPED'
  | 'UPSTREAM_ERROR'
  | 'INTERNAL_ERROR';

export class UliError extends Error {
  readonly code: UliErrorCode;
  readonly retryable: boolean;
  readonly detail?: Record<string, unknown>;

  constructor(
    code: UliErrorCode,
    message: string,
    opts?: { retryable?: boolean; detail?: Record<string, unknown>; cause?: unknown },
  ) {
    super(message);
    this.name = 'UliError';
    this.code = code;
    this.retryable = Boolean(opts?.retryable);
    this.detail = opts?.detail;
    if (opts?.cause !== undefined) {
      (this as { cause?: unknown }).cause = opts.cause;
    }
  }
}

export interface UliResult<T> {
  ok: boolean;
  data?: T;
  error?: {
    code: UliErrorCode;
    message: string;
    retryable: boolean;
    detail?: Record<string, unknown>;
  };
}

export interface UliExecutionContext {
  requestId: string;
  userId: string;
  sessionId: string;
  /** Optional member number (e.g., '00001'/'00002') used strictly for privacy isolation enforcement. */
  memberNumber?: string;
  isBoss?: boolean;
  allowExternalCloud: boolean;
  /** Must be explicitly true for research-only non-commercial models; production defaults to false. */
  allowNonCommercialResearch?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * Unified timeout & cancellation combinator used across all ONE-ULI adapters.
 */
export async function withTimeoutAndAbort<T>(
  work: (signal: AbortSignal) => Promise<T>,
  opts: { timeoutMs?: number; parentSignal?: AbortSignal; label?: string },
): Promise<T> {
  const timeoutMs = Math.max(50, opts.timeoutMs ?? 8000);
  const controller = new AbortController();

  if (opts.parentSignal?.aborted) {
    throw new UliError('CANCELLED', `${opts.label || 'operation'} cancelled before start`, {
      retryable: false,
    });
  }

  let timedOut = false;
  const onParentAbort = () => controller.abort();
  opts.parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await Promise.race<T>([
      work(controller.signal).catch((err) => {
        if (timedOut) {
          throw new UliError('TIMEOUT', `${opts.label || 'operation'} timed out after ${timeoutMs}ms`, {
            retryable: true,
            detail: { timeoutMs },
            cause: err,
          });
        }
        if (controller.signal.aborted) {
          throw new UliError('CANCELLED', `${opts.label || 'operation'} aborted by caller`, {
            retryable: false,
            cause: err,
          });
        }
        throw err;
      }),
      new Promise<T>((_, reject) => {
        controller.signal.addEventListener(
          'abort',
          () => {
            if (timedOut) {
              reject(
                new UliError('TIMEOUT', `${opts.label || 'operation'} timed out after ${timeoutMs}ms`, {
                  retryable: true,
                  detail: { timeoutMs },
                }),
              );
            } else {
              reject(
                new UliError('CANCELLED', `${opts.label || 'operation'} aborted by caller`, {
                  retryable: false,
                }),
              );
            }
          },
          { once: true },
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    opts.parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

export interface GlossaryTerm {
  source: string;
  target: string;
  domain?: string;
  dialect?: ArabicDialectVariant;
  mandatory?: boolean;
  note?: string;
}

export interface AudioFramePacket {
  seq: number;
  capturedAtMs: number;
  receivedAtMs: number;
  sampleRate: number;
  channels: number;
  pcm16: Buffer;
}

export interface AudioQualityReport {
  rms: number;
  peak: number;
  dcOffset: number;
  zeroCrossingRate: number;
  estimatedNoiseFloorRms: number;
  estimatedSnrDb: number;
  clippingRatio: number;
  speechDetected: boolean;
  qualityGrade: 'excellent' | 'good' | 'noisy' | 'very_quiet' | 'clipped' | 'silence';
}

export interface ArabicMorphemeAnalysis {
  surface: string;
  normalized: string;
  proclitics: string[];
  stem: string;
  enclitics: string[];
  root: string | null;
  patternWazn: string | null;
  pos: 'verb' | 'noun' | 'adjective' | 'particle' | 'pronoun' | 'dialect_marker' | 'number' | 'unknown';
  tenseAspect?: 'past' | 'present_indicative' | 'progressive_b' | 'future' | 'imperative' | 'pseudo_verb';
  personNumberGender?: string;
  negated?: boolean;
  msaEquivalent?: string;
  diacritizedHint?: string;
  g2pPhonetic?: string;
  homographCandidates?: Array<{ diacritized: string; glossZh: string; pos: string }>;
}

export interface SemanticRoleFrame {
  predicate: string;
  predicateType: 'action' | 'state' | 'modal_want' | 'existential' | 'copula' | 'discourse';
  agent?: string;
  patient?: string;
  targetOrLocation?: string;
  tense: 'past' | 'present' | 'progressive' | 'future' | 'imperative' | 'unspecified';
  modality: 'indicative' | 'conditional' | 'interrogative' | 'imperative' | 'desiderative' | 'uncertain';
  negated: boolean;
  negationMarkers: string[];
}

export interface UncertaintyMarker {
  span: string;
  reason:
    | 'low_audio_snr'
    | 'low_asr_confidence'
    | 'arabic_homograph_ambiguity'
    | 'unregistered_dialect_token'
    | 'unresolved_deictic_reference'
    | 'incomplete_clause'
    | 'cross_lingual_information_loss';
  severity: 'low' | 'medium' | 'high';
  candidates?: string[];
  guidance: string;
}

/**
 * Universal Semantic Intermediate Representation (USIR).
 * Decouples source linguistic understanding from target translation adapters.
 */
export interface UniversalSemanticRepresentation {
  id: string;
  sourceText: string;
  sourceLanguage: UliLanguageCode;
  detectedDialect: ArabicDialectVariant;
  dialectConfidence: number;
  codeSwitchedLanguages: string[];
  msaNormalizedText?: string;
  frames: SemanticRoleFrame[];
  negation: {
    hasNegation: boolean;
    isDoubleNegation: boolean;
    effectivePolarity: 'affirmative' | 'negative';
    markers: string[];
  };
  conditional: {
    isConditional: boolean;
    markers: string[];
  };
  discourseIncomplete: boolean;
  incompleteReason?: string;
  entities: Array<{ text: string; kind: 'number' | 'date' | 'proper_or_term' | 'deictic' | 'arabic_term' }>;
  coreferenceLinks: Array<{ anaphor: string; resolvedText: string; source: 'recent_turn' | 'multimodal_grounding' }>;
  arabicMorphology: ArabicMorphemeAnalysis[];
  uncertaintyScore: number; // 0..1
  uncertaintyMarkers: UncertaintyMarker[];
  complexityScore: number; // 0..1
  traceMap: Array<{ sourceSpan: string; semanticTag: string }>;
}

export interface SemanticFidelityReport {
  passed: boolean;
  score: number; // 0..1
  negationPreserved: boolean;
  numbersPreserved: boolean;
  glossaryComplianceRate: number; // 0..1
  missingMandatoryTerms: string[];
  informationLossFlags: string[];
  hallucinationRiskFlags: string[];
}

export interface StageLatencyBreakdown {
  captureToIngestMs?: number;
  networkMs?: number;
  queueWaitMs?: number;
  asrInferenceMs?: number;
  semanticAnalysisMs?: number;
  translationInferenceMs?: number;
  stabilizationMs?: number;
  firstAsrMs?: number;
  firstMeaningfulTxMs?: number;
  stableTxMs?: number;
  finalTxMs?: number;
}

export interface PercentileStats {
  count: number;
  minMs: number;
  meanMs: number;
  p50Ms: number;
  p90Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}
