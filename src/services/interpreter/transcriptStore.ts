/**
 * ONE LIVE TRANSLATION — Segment-Identity Transcript Reconciliation Store (Phase 6)
 *
 * Replaces the error-prone split `livePartials` + `segments` state with a single
 * deterministic, segment-ID-keyed store enforcing hard ordering and deduplication invariants:
 *
 * 1. Every utterance has a stable `segmentId`, monotonic `sequenceNumber`, and `version`.
 * 2. Partial updates replace existing provisional content in-place for the same `segmentId`.
 * 3. Stale versions (`version < existing.version` or equal version with no state advance) are rejected.
 * 4. Once `existing.isFinalized === true`, late non-revision partials can NEVER resurrect or duplicate it.
 * 5. Controlled post-final revisions (`isRevision: true`) update the finalized row in-place.
 * 6. Chronological ordering is strictly maintained by `(sequenceNumber, startMs)`.
 * 7. Distinct processing states: `listening` | `recognizing` | `translating` | `finalized`.
 */
import type {
  InterpreterSegment,
  LivePartialState,
  ReconciledTranscriptSegment,
  SegmentProcessingState,
} from './types';

export interface TranscriptStoreState {
  byId: Record<string, ReconciledTranscriptSegment>;
  orderedIds: string[];
  nextLocalSeq: number;
  duplicatesBlocked: number;
  staleUpdatesBlocked: number;
}

export function createInitialTranscriptStore(): TranscriptStoreState {
  return {
    byId: {},
    orderedIds: [],
    nextLocalSeq: 1,
    duplicatesBlocked: 0,
    staleUpdatesBlocked: 0,
  };
}

function sortIds(byId: Record<string, ReconciledTranscriptSegment>): string[] {
  return Object.values(byId)
    .sort((a, b) => {
      if (a.sequenceNumber !== b.sequenceNumber) return a.sequenceNumber - b.sequenceNumber;
      if (a.startMs !== b.startMs) return a.startMs - b.startMs;
      return a.segmentId.localeCompare(b.segmentId);
    })
    .map((s) => s.segmentId);
}

function inferStateFromPartial(partial: LivePartialState): SegmentProcessingState {
  if (partial.state) return partial.state;
  if (partial.isFinalized) return 'finalized';
  if (partial.translatedText && partial.translatedText.trim().length > 0) return 'translating';
  if (partial.sourceText && partial.sourceText.trim().length > 0) return 'recognizing';
  return 'listening';
}

export function hydrateFromHistorySegments(
  segments: InterpreterSegment[],
): TranscriptStoreState {
  const byId: Record<string, ReconciledTranscriptSegment> = {};
  let maxSeq = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const seq = typeof seg.seq === 'number' && seg.seq > 0 ? seg.seq : i + 1;
    if (seq > maxSeq) maxSeq = seq;
    byId[seg.id] = {
      segmentId: seg.id,
      sequenceNumber: seq,
      version: 1,
      channel: seg.direction === 'B' ? 'B' : 'A',
      speakerId: seg.speakerId,
      speakerLabel: seg.speakerLabel,
      speakerUncertain: Boolean(seg.speakerUncertain),
      sourceLanguage: seg.sourceLanguage,
      targetLanguage: seg.targetLanguage,
      sourceText: seg.sourceText,
      translatedText: seg.translatedText,
      state: 'finalized',
      startMs: seg.startMs,
      endMs: seg.endMs,
      isFinalized: true,
      isRevision: false,
      confidence: seg.confidence ?? null,
      provider: seg.provider || '',
      recordingId: seg.recordingId ?? null,
      createdAt: seg.createdAt,
    };
  }
  return {
    byId,
    orderedIds: sortIds(byId),
    nextLocalSeq: maxSeq + 1,
    duplicatesBlocked: 0,
    staleUpdatesBlocked: 0,
  };
}

/**
 * Reconciles a live partial or v2 `session.segment.update` event into the store.
 */
export function applyPartialUpdate(
  state: TranscriptStoreState,
  partial: LivePartialState,
  defaultSourceLang = 'auto',
): TranscriptStoreState {
  const segId = String(partial.segmentId || '').trim();
  if (!segId) return state;

  const isSpeculative = segId === 'spec_live' || segId === 'speculative_live';
  const existing = state.byId[segId];
  const incomingState = inferStateFromPartial(partial);
  const incomingIsFinal = Boolean(partial.isFinalized || incomingState === 'finalized');
  const incomingIsRevision = Boolean(partial.isRevision);

  // HARD INVARIANT 1: Never let a late non-revision partial overwrite or resurrect a finalized segment!
  if (existing?.isFinalized && !incomingIsRevision) {
    return {
      ...state,
      duplicatesBlocked: state.duplicatesBlocked + 1,
    };
  }

  // HARD INVARIANT 2: Reject out-of-order / stale versions for the same segmentId
  if (
    existing &&
    typeof partial.version === 'number' &&
    partial.version < existing.version
  ) {
    return {
      ...state,
      staleUpdatesBlocked: state.staleUpdatesBlocked + 1,
    };
  }
  if (
    existing &&
    typeof partial.version === 'number' &&
    partial.version === existing.version &&
    existing.state === incomingState &&
    existing.sourceText === (partial.sourceText || existing.sourceText) &&
    existing.translatedText === (partial.translatedText || existing.translatedText)
  ) {
    return {
      ...state,
      duplicatesBlocked: state.duplicatesBlocked + 1,
    };
  }

  const nextById = { ...state.byId };
  let nextLocalSeq = state.nextLocalSeq;

  // When an authoritative non-speculative segment arrives, cleanly drop any legacy spec_live placeholder
  if (!isSpeculative) {
    delete nextById['spec_live'];
    delete nextById['speculative_live'];
  }

  const assignedSeq =
    typeof partial.sequenceNumber === 'number' && partial.sequenceNumber > 0
      ? partial.sequenceNumber
      : existing?.sequenceNumber ?? nextLocalSeq++;
  if (assignedSeq >= nextLocalSeq) {
    nextLocalSeq = assignedSeq + 1;
  }

  const nextVersion =
    typeof partial.version === 'number'
      ? Math.max(partial.version, existing?.version ?? 0)
      : (existing?.version ?? 0) + 1;

  nextById[segId] = {
    segmentId: segId,
    sequenceNumber: assignedSeq,
    version: nextVersion,
    channel: partial.channel === 'B' ? 'B' : 'A',
    speakerId: partial.speakerId || existing?.speakerId || 'spk_a',
    speakerLabel: partial.speakerLabel || existing?.speakerLabel || 'Speaker',
    speakerUncertain: existing?.speakerUncertain ?? false,
    sourceLanguage: partial.sourceLanguage || existing?.sourceLanguage || defaultSourceLang,
    targetLanguage: partial.targetLanguage || existing?.targetLanguage || 'zh',
    sourceText: partial.sourceText || existing?.sourceText || '',
    translatedText:
      partial.translatedText !== undefined && partial.translatedText !== ''
        ? partial.translatedText
        : existing?.translatedText || '',
    state: incomingState,
    startMs: typeof partial.startMs === 'number' ? partial.startMs : existing?.startMs ?? 0,
    endMs: typeof partial.endMs === 'number' ? partial.endMs : existing?.endMs ?? 0,
    isFinalized: incomingIsFinal,
    isRevision: incomingIsRevision || Boolean(existing?.isRevision && incomingIsFinal),
    confidence:
      typeof partial.confidence === 'number' ? partial.confidence : existing?.confidence ?? null,
    provider: partial.provider || existing?.provider || '',
    recordingId: existing?.recordingId ?? null,
    createdAt: existing?.createdAt || new Date().toISOString(),
  };

  return {
    byId: nextById,
    orderedIds: sortIds(nextById),
    nextLocalSeq,
    duplicatesBlocked: state.duplicatesBlocked,
    staleUpdatesBlocked: state.staleUpdatesBlocked,
  };
}

/**
 * Reconciles a finalized persisted `InterpreterSegment` into the store (idempotent by segmentId).
 */
export function applyFinalizedSegment(
  state: TranscriptStoreState,
  seg: InterpreterSegment,
  meta?: { sequenceNumber?: number; version?: number; isRevision?: boolean },
): TranscriptStoreState {
  const segId = String(seg.id || '').trim();
  if (!segId) return state;

  const existing = state.byId[segId];

  // If an identical finalized record arrives twice (e.g. WS reconnect replay), ignore cleanly
  if (
    existing?.isFinalized &&
    !meta?.isRevision &&
    existing.sourceText === seg.sourceText &&
    existing.translatedText === seg.translatedText
  ) {
    return {
      ...state,
      duplicatesBlocked: state.duplicatesBlocked + 1,
    };
  }

  const nextById = { ...state.byId };
  delete nextById['spec_live'];
  delete nextById['speculative_live'];

  let nextLocalSeq = state.nextLocalSeq;
  const metaSeq = typeof meta?.sequenceNumber === 'number' && meta.sequenceNumber > 0 ? meta.sequenceNumber : undefined;
  const existingSeq = existing?.sequenceNumber;
  const segSeq = typeof seg.seq === 'number' && seg.seq > 0 ? seg.seq : undefined;
  const seq = metaSeq ?? existingSeq ?? segSeq ?? nextLocalSeq++;
  if (seq >= nextLocalSeq) {
    nextLocalSeq = seq + 1;
  }

  const nextVersion =
    typeof meta?.version === 'number'
      ? Math.max(meta.version, (existing?.version ?? 0) + 1)
      : (existing?.version ?? 0) + 1;

  nextById[segId] = {
    segmentId: segId,
    sequenceNumber: seq,
    version: nextVersion,
    channel: seg.direction === 'B' ? 'B' : 'A',
    speakerId: seg.speakerId,
    speakerLabel: seg.speakerLabel,
    speakerUncertain: Boolean(seg.speakerUncertain),
    sourceLanguage: seg.sourceLanguage,
    targetLanguage: seg.targetLanguage,
    sourceText: seg.sourceText,
    translatedText: seg.translatedText,
    state: 'finalized',
    startMs: seg.startMs,
    endMs: seg.endMs,
    isFinalized: true,
    isRevision: Boolean(meta?.isRevision || (existing?.isFinalized && existing.sourceText !== seg.sourceText)),
    confidence: seg.confidence ?? existing?.confidence ?? null,
    provider: seg.provider || existing?.provider || '',
    recordingId: seg.recordingId ?? existing?.recordingId ?? null,
    createdAt: seg.createdAt || existing?.createdAt || new Date().toISOString(),
  };

  return {
    byId: nextById,
    orderedIds: sortIds(nextById),
    nextLocalSeq,
    duplicatesBlocked: state.duplicatesBlocked,
    staleUpdatesBlocked: state.staleUpdatesBlocked,
  };
}

/**
 * Updates speaker label on a finalized segment (e.g. inline speaker correction).
 */
export function updateSegmentSpeaker(
  state: TranscriptStoreState,
  segmentId: string,
  speakerLabel: string,
  speakerUncertain = false,
): TranscriptStoreState {
  const existing = state.byId[segmentId];
  if (!existing) return state;
  return {
    ...state,
    byId: {
      ...state.byId,
      [segmentId]: {
        ...existing,
        speakerLabel,
        speakerUncertain,
      },
    },
  };
}

/**
 * Converts a reconciled segment back to `InterpreterSegment` shape for legacy callers (replay, refine, PDF).
 */
export function toInterpreterSegment(seg: ReconciledTranscriptSegment, sessionId: string): InterpreterSegment {
  return {
    id: seg.segmentId,
    sessionId,
    seq: seg.sequenceNumber,
    direction: seg.channel,
    speakerId: seg.speakerId,
    speakerLabel: seg.speakerLabel,
    speakerUncertain: seg.speakerUncertain,
    sourceLanguage: seg.sourceLanguage,
    targetLanguage: seg.targetLanguage,
    sourceText: seg.sourceText,
    translatedText: seg.translatedText,
    startMs: seg.startMs,
    endMs: seg.endMs,
    status: seg.isFinalized ? 'finalized' : 'partial',
    provider: seg.provider,
    confidence: seg.confidence,
    recordingId: seg.recordingId,
    createdAt: seg.createdAt,
  };
}
