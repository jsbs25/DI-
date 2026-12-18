/**
 * ONE LIVE TRANSLATION v2 — Core Pipeline Types & Wire Contracts
 *
 * Designed in isolation behind opt-in `v2` mode so existing legacy sessions,
 * database history, and production defaults remain 100% untouched.
 */

export type PipelineVersion = 'legacy' | 'v2' | 'v3';

export type SegmentProcessingState =
  | 'listening'
  | 'recognizing'
  | 'translating'
  | 'finalized';

export type TranscriptEventStatus =
  | 'PARTIAL'
  | 'STABILIZED'
  | 'FINAL'
  | 'CORRECTION';

export type SegmentDecisionReason =
  | 'partial'
  | 'stability-clause'
  | 'semantic-endpoint'
  | 'silence-endpoint'
  | 'provider-final'
  | 'long-speech-clause'
  | 'max-duration'
  | 'max-chars'
  | 'speaker-change'
  | 'session-close'
  | 'correction';

export type SegmentationLevel = 1 | 2 | 3;

export interface LanguageSilenceProfile {
  /** Minimum pause before considering any segmentation; shorter pauses stay in active speech. */
  shortPauseMs: number;
  /** Pause duration where semantic completion + stability can advance to L2/L3. */
  semanticPauseMs: number;
  /** Acoustic endpoint silence duration for finalizing a complete utterance. */
  endpointPauseMs: number;
  /** Whether silence alone (without strong punctuation or provider FINAL) may finalize L3. */
  allowSilenceOnlyFinal: boolean;
  /** Minimum characters before early L2 provisional translation is permitted. */
  earlyMinChars: number;
  /** Minimum character growth before triggering a subsequent L2 provisional revision. */
  revisionMinGrowthChars: number;
}

export interface V2SegmentationConfig {
  /** Optional per-language threshold overrides (e.g. `{ ar: { endpointPauseMs: 2100 } }`). */
  profileOverrides?: Record<string, Partial<LanguageSilenceProfile>>;
  /** Soft duration cap (ms) after which a natural clause boundary triggers streaming L3 finalization. */
  softClauseMaxMs?: number;
  /** Hard duration cap (ms) for unbroken speech without pauses or clauses. */
  hardMaxSegmentMs?: number;
  /** Hard character cap per segment. */
  maxCharsPerSegment?: number;
  /** Minimum sentence-end probability [0..1] required to promote to L2 provisional translation. */
  level2MinProbability?: number;
  /** Minimum sentence-end probability [0..1] required to finalize L3 on semantic endpoint. */
  level3MinProbability?: number;
  /** Consecutive stable prefix updates required before L2 provisional translation. */
  minStabilityStreak?: number;
  /** Minimum segment age (ms) before L2 provisional translation fires. */
  minAgeForProvisionalMs?: number;
  /** Minimum interval (ms) between consecutive L2 provisional translation emissions. */
  provisionalRevisionThrottleMs?: number;
}

export interface AsrInputEvent {
  sessionId: string;
  channel: 'A' | 'B';
  /** Optional provider-local utterance key; ledger maps to stable global segmentId. */
  providerSegmentId?: string;
  text: string;
  /** Whether text is an incremental token delta or full hypothesis for the active utterance. */
  isDelta: boolean;
  isFinal: boolean;
  isCorrection?: boolean;
  /** Target segmentId when isCorrection === true. */
  targetSegmentId?: string;
  sourceLanguage: string;
  speakerId: string;
  speakerLabel: string;
  confidence?: number | null;
  timestampMs: number;
  audioOffsetMs?: number;
}

export interface LedgerSegmentRecord {
  segmentId: string;
  sequenceNumber: number;
  version: number;
  channel: 'A' | 'B';
  speakerId: string;
  speakerLabel: string;
  sourceLanguage: string;
  sourceText: string;
  status: TranscriptEventStatus;
  confidence: number | null;
  startMs: number;
  endMs: number;
  createdAtMs: number;
  updatedAtMs: number;
  stabilityStreak: number;
  stablePrefixLen: number;
  isFinalized: boolean;
  revisionCount: number;
}

export interface SemanticSegmentEmission {
  sessionId: string;
  segmentId: string;
  sequenceNumber: number;
  version: number;
  channel: 'A' | 'B';
  speakerId: string;
  speakerLabel: string;
  sourceLanguage: string;
  sourceText: string;
  level: SegmentationLevel;
  status: TranscriptEventStatus;
  reason: SegmentDecisionReason;
  sentenceEndProbability: number;
  silenceMs: number;
  confidence: number | null;
  startMs: number;
  endMs: number;
  isRevision: boolean;
  emittedAtMs: number;
}

export interface ConversationTurnContext {
  segmentId: string;
  sequenceNumber: number;
  speakerId: string;
  speakerLabel: string;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  finalizedAtMs: number;
}

export interface TranslationOutputEvent {
  segmentId: string;
  sequenceNumber: number;
  version: number;
  channel: 'A' | 'B';
  speakerId: string;
  speakerLabel: string;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  state: SegmentProcessingState;
  isFinalized: boolean;
  isRevision: boolean;
  startMs: number;
  endMs: number;
  confidence: number | null;
  provider: string;
  latencyMs: number;
  promotedFromCache: boolean;
  reason: SegmentDecisionReason;
}

export interface V2SegmentWirePayload {
  type: 'session.segment.update';
  pipelineVersion: 'v2';
  channel: 'A' | 'B';
  segmentId: string;
  sequenceNumber: number;
  version: number;
  speakerId: string;
  speakerLabel: string;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  state: SegmentProcessingState;
  isFinalized: boolean;
  isRevision: boolean;
  startMs: number;
  endMs: number;
  confidence: number | null;
  provider?: string;
  reason?: SegmentDecisionReason;
}

export interface V2AudioHeader {
  channel: 'AUTO' | 'A' | 'B';
  flags: number;
  seq: number;
  rms: number;
}

export interface V2TelemetrySnapshot {
  pipelineVersion: PipelineVersion;
  framesReceived: number;
  framesDropped: number;
  outOfOrderFrames: number;
  audioCaptureLatencyMs: number[];
  firstTranscriptionLatencyMs: number[];
  firstTranslationLatencyMs: number[];
  finalSentenceLatencyMs: number[];
  duplicatesPrevented: number;
  staleVersionsRejected: number;
  provisionalAborts: number;
  cachePromotions: number;
  finalizedSegments: number;
  revisionsApplied: number;
  cpuUserMs: number;
  cpuSystemMs: number;
  rssMb: number;
  heapUsedMb: number;
}

export const BIN_V2_UP_AUTO = 0x21;
export const BIN_V2_UP_A = 0x22;
export const BIN_V2_UP_B = 0x23;
export const BIN_V2_HEADER_BYTES = 8;

export function parseV2AudioFrame(buf: Buffer): { header: V2AudioHeader; pcm: Buffer } | null {
  if (buf.length < BIN_V2_HEADER_BYTES + 2) return null;
  const tag = buf[0];
  let channel: 'AUTO' | 'A' | 'B';
  if (tag === BIN_V2_UP_AUTO) channel = 'AUTO';
  else if (tag === BIN_V2_UP_A) channel = 'A';
  else if (tag === BIN_V2_UP_B) channel = 'B';
  else return null;

  const flags = buf[1];
  const seq = buf.readUInt32LE(2);
  const rmsQ15 = buf.readUInt16LE(6);
  const rms = rmsQ15 / 32767;
  return {
    header: { channel, flags, seq, rms },
    pcm: buf.subarray(BIN_V2_HEADER_BYTES),
  };
}
