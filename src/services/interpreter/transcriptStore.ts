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
  SubtitleLifecycleState,
} from './types';
import { advanceLocalAgreement } from './localAgreement.ts';

function inferSubtitleLifecycle(
  partial: LivePartialState,
  stableSourcePrefix: string,
  isFinal: boolean,
): SubtitleLifecycleState {
  if (partial.subtitleState) return partial.subtitleState;
  if (isFinal) return 'FINAL';
  if (stableSourcePrefix && stableSourcePrefix.trim().length >= 3) return 'STABLE';
  return 'PROVISIONAL';
}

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
      subtitleState: 'FINAL',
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

  // Reject same-language mirror partials (e.g. zh -> zh "你好。" -> "你好。")
  const baseIso = (c?: string) => String(c || '').trim().toLowerCase().split(/[-_]/)[0];
  const srcIso = baseIso(partial.sourceLanguage);
  const tgtIso = baseIso(partial.targetLanguage);
  if (srcIso && tgtIso && srcIso !== 'auto' && tgtIso !== 'auto' && srcIso === tgtIso && !partial.isRevision) {
    return {
      ...state,
      duplicatesBlocked: state.duplicatesBlocked + 1,
    };
  }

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

  // HARD INVARIANT 2: Reject out-of-order / stale sessionEpoch or stale versions for the same segmentId
  if (
    existing &&
    typeof partial.sessionEpoch === 'number' &&
    typeof existing.sessionEpoch === 'number' &&
    partial.sessionEpoch < existing.sessionEpoch
  ) {
    return {
      ...state,
      staleUpdatesBlocked: state.staleUpdatesBlocked + 1,
    };
  }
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

  // When a brand-new live segment starts streaming, settle any older stale unfinalized partials
  // so two bubbles can never remain stuck in "Translating..." simultaneously.
  if (!existing && !incomingIsFinal && ((partial.sourceText || '').trim() || (partial.translatedText || '').trim())) {
    const nowMs = Date.now();
    for (const [oid, oseg] of Object.entries(nextById)) {
      if (oid === segId || oseg.isFinalized) continue;
      const oUpdated = oseg.lastUpdatedMs ?? Date.parse(oseg.createdAt || '');
      if (!Number.isFinite(oUpdated) || nowMs - oUpdated >= 1500) {
        if (!oseg.sourceText.trim() && !oseg.translatedText.trim()) {
          delete nextById[oid];
        } else {
          nextById[oid] = {
            ...oseg,
            isFinalized: true,
            state: 'finalized',
            stableSourcePrefix: oseg.sourceText,
            stableTranslatedPrefix: oseg.translatedText,
          };
        }
      }
    }
  }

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

  const nextSourceText = partial.sourceText || existing?.sourceText || '';
  const nextTranslatedText =
    partial.translatedText !== undefined && partial.translatedText !== ''
      ? partial.translatedText
      : existing?.translatedText || '';

  const stabilizedSrc = advanceLocalAgreement(
    existing?.sourceText || '',
    existing?.stableSourcePrefix || '',
    nextSourceText,
    incomingIsFinal,
  );
  const stabilizedTr = advanceLocalAgreement(
    existing?.translatedText || '',
    existing?.stableTranslatedPrefix || '',
    nextTranslatedText,
    incomingIsFinal,
  );

  const resolvedStableSrc =
    typeof partial.stableSourcePrefix === 'string' && partial.stableSourcePrefix.length > 0
      ? partial.stableSourcePrefix
      : stabilizedSrc.stable;
  const resolvedStableTr =
    typeof partial.stableTranslatedPrefix === 'string' && partial.stableTranslatedPrefix.length > 0
      ? partial.stableTranslatedPrefix
      : stabilizedTr.stable;
  const resolvedSubtitleState = inferSubtitleLifecycle(partial, resolvedStableSrc, incomingIsFinal);

  nextById[segId] = {
    segmentId: segId,
    sessionEpoch:
      typeof partial.sessionEpoch === 'number' ? partial.sessionEpoch : existing?.sessionEpoch,
    sequenceNumber: assignedSeq,
    version: nextVersion,
    channel: partial.channel === 'B' ? 'B' : 'A',
    speakerId: partial.speakerId || existing?.speakerId || (partial.channel === 'B' ? 'spk_b' : 'spk_a'),
    speakerLabel: partial.speakerLabel || existing?.speakerLabel || 'Speaker',
    speakerUncertain: existing?.speakerUncertain ?? false,
    sourceLanguage: partial.sourceLanguage || existing?.sourceLanguage || defaultSourceLang,
    targetLanguage: partial.targetLanguage || existing?.targetLanguage || 'zh',
    sourceText: nextSourceText,
    translatedText: nextTranslatedText,
    stableSourcePrefix: resolvedStableSrc,
    stableTranslatedPrefix: resolvedStableTr,
    subtitleState: resolvedSubtitleState,
    detectedDialect: partial.detectedDialect || existing?.detectedDialect,
    glossaryHits: Array.isArray(partial.glossaryHits) ? partial.glossaryHits : existing?.glossaryHits,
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
    lastUpdatedMs: Date.now(),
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

  // Block same-channel and cross-channel exact or near-duplicate finalized records within 8.5s
  if (!existing && !meta?.isRevision) {
    const normStr = (v: string) =>
      String(v || '')
        .toLowerCase()
        .replace(/[\s.,!?;:，。！？；：、؟،"'«»()[\]{}\-—…]+/gu, '');
    const inSrc = normStr(seg.sourceText);
    const inTgt = normStr(seg.translatedText);
    const recentIds = state.orderedIds.slice(-5);
    for (const rid of recentIds) {
      const prev = state.byId[rid];
      if (!prev || !prev.isFinalized) continue;
      if (Math.abs((seg.startMs || 0) - (prev.startMs || 0)) > 8500) continue;
      const pSrc = normStr(prev.sourceText);
      const pTgt = normStr(prev.translatedText);
      const exactDup =
        (inSrc.length >= 4 && (pSrc === inSrc || pTgt === inSrc)) ||
        (inTgt.length >= 4 && (pTgt === inTgt || pSrc === inTgt));
      const nearDupSrc =
        inSrc.length >= 5 &&
        ((pSrc.length >= 5 && bigramContainmentRatio(prev.sourceText, seg.sourceText) >= 0.72) ||
          (pTgt.length >= 5 && bigramContainmentRatio(prev.translatedText, seg.sourceText) >= 0.72));
      const nearDupTgt =
        inTgt.length >= 8 &&
        ((pTgt.length >= 8 && bigramContainmentRatio(prev.translatedText, seg.translatedText) >= 0.78) ||
          (pSrc.length >= 8 && bigramContainmentRatio(prev.sourceText, seg.translatedText) >= 0.78));
      if (exactDup || nearDupSrc || nearDupTgt) {
        return {
          ...state,
          duplicatesBlocked: state.duplicatesBlocked + 1,
        };
      }
    }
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
    stableSourcePrefix: seg.sourceText,
    stableTranslatedPrefix: seg.translatedText,
    state: 'finalized',
    startMs: seg.startMs,
    endMs: seg.endMs,
    isFinalized: true,
    isRevision: Boolean(meta?.isRevision || (existing?.isFinalized && existing.sourceText !== seg.sourceText)),
    confidence: seg.confidence ?? existing?.confidence ?? null,
    provider: seg.provider || existing?.provider || '',
    recordingId: seg.recordingId ?? existing?.recordingId ?? null,
    createdAt: seg.createdAt || existing?.createdAt || new Date().toISOString(),
    lastUpdatedMs: Date.now(),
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


export interface ConversationBubble {
  bubbleId: string;
  /** 'right' = Me (myLanguage / channel A); 'left' = Other speaker (otherLanguage / channel B) */
  side: 'right' | 'left';
  channel: 'A' | 'B';
  speakerId: string;
  speakerLabel: string;
  speakerUncertain: boolean;
  sourceLanguage: string;
  targetLanguage: string;
  /** Cleanly merged original speech text for this continuous turn */
  sourceText: string;
  /** Cleanly merged idiomatic translated text for this continuous turn */
  translatedText: string;
  /** Committed Local Agreement-2 stable prefix (never flickers) */
  stableSourceText: string;
  /** Trailing mutable live ASR draft suffix */
  draftSourceText: string;
  /** Committed Local Agreement-2 stable translation prefix */
  stableTranslatedText: string;
  /** Trailing mutable live translation draft suffix */
  draftTranslatedText: string;
  /** True while the active tail utterance in this bubble is still recognizing or streaming translation */
  isLive: boolean;
  liveState: SegmentProcessingState;
  /** True if background AI auto-refinement has polished text in this turn */
  isRefined: boolean;
  startMs: number;
  endMs: number;
  segments: ReconciledTranscriptSegment[];
  lastSegmentId: string;
}

function baseLang(code: string | undefined | null): string {
  const s = String(code || '').trim().toLowerCase();
  if (!s || s === 'auto') return 'auto';
  return s.split(/[-_]/)[0];
}

function isCjkText(text: string): boolean {
  return /[\u4E00-\u9FFF\u3040-\u30FF]/.test(text);
}

/**
 * Joins consecutive phrases in the same continuous speaking turn cleanly without choppy line breaks
 * or redundant overlapping prefixes.
 */
function normalizeForSimilarity(v: string): string {
  return String(v || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\s.,!?;:，。！？；：、؟،"'«»()[\]{}\-—…]+/gu, '');
}

/**
 * Computes character-bigram containment ratio between two normalized strings (0..1).
 * Catches near-duplicate re-transcriptions with minor punctuation or 1-2 character differences.
 */
export function bigramContainmentRatio(aRaw: string, bRaw: string): number {
  const a = normalizeForSimilarity(aRaw);
  const b = normalizeForSimilarity(bRaw);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length > b.length ? a : b;
  if (shorter.length < 4) return longer.includes(shorter) ? 1 : 0;
  if (longer.includes(shorter)) return 1;
  let hits = 0;
  const total = shorter.length - 1;
  for (let i = 0; i < total; i++) {
    if (longer.includes(shorter.slice(i, i + 2))) hits++;
  }
  return total > 0 ? hits / total : 0;
}

/**
 * 3-second stale-partial watchdog: automatically settles any unfinalized segment that
 * stopped receiving updates so no chat bubble can ever get stuck in "Translating..." state.
 */
export function finalizeStalePartials(
  state: TranscriptStoreState,
  nowMs = Date.now(),
  staleMs = 3000,
): TranscriptStoreState {
  let changed = false;
  const nextById: Record<string, ReconciledTranscriptSegment> = { ...state.byId };
  for (const id of state.orderedIds) {
    const seg = nextById[id];
    if (!seg || seg.isFinalized) continue;
    const updatedAt = seg.lastUpdatedMs ?? Date.parse(seg.createdAt || '');
    if (Number.isFinite(updatedAt) && nowMs - updatedAt >= staleMs) {
      if (!seg.sourceText.trim() && !seg.translatedText.trim()) {
        delete nextById[id];
      } else {
        nextById[id] = {
          ...seg,
          isFinalized: true,
          state: 'finalized',
          stableSourcePrefix: seg.sourceText,
          stableTranslatedPrefix: seg.translatedText,
          lastUpdatedMs: nowMs,
        };
      }
      changed = true;
    }
  }
  if (!changed) return state;
  return {
    ...state,
    byId: nextById,
    orderedIds: sortIds(nextById),
  };
}

function joinTurnPhrases(parts: string[]): string {
  let out = '';
  for (const raw of parts) {
    const piece = String(raw || '').trim();
    if (!piece) continue;
    if (!out) {
      out = piece;
      continue;
    }
    // Exact prefix/suffix guard
    if (out.endsWith(piece)) continue;
    if (piece.startsWith(out)) {
      out = piece;
      continue;
    }
    // Fuzzy overlap guard: prevent near-duplicate re-transcriptions from concatenating side-by-side
    const normOut = normalizeForSimilarity(out);
    const normPiece = normalizeForSimilarity(piece);
    if (normPiece.length >= 6 && bigramContainmentRatio(out, piece) >= 0.65) {
      // Keep the richer/longer cleaned phrase instead of duplicating both
      if (normPiece.length > normOut.length + 3) {
        out = piece;
      }
      continue;
    }
    const lastChar = out[out.length - 1] || '';
    const bothCjk = isCjkText(out.slice(-4)) && isCjkText(piece.slice(0, 4));
    const hasTerminal = /[.!?。！？؟،,;；:：]$/.test(lastChar);
    if (bothCjk) {
      out = hasTerminal ? `${out}${piece}` : `${out}，${piece}`;
    } else {
      out = `${out} ${piece}`;
    }
  }
  return out;
}

/**
 * Groups consecutive reconciled segments from the same speaker/direction into ONE unified,
 * well-typeset bilingual chat bubble (Google Translate / Apple Translate conversation style):
 *  - Right side = Me (channel A / speaking myLanguage)
 *  - Left side  = Other (channel B / speaking otherLanguage)
 *  - While speaking, live partials update the active bubble in-place rather than spawning new rows!
 */

function computeBubbleSplit(
  segs: ReconciledTranscriptSegment[],
  field: 'sourceText' | 'translatedText',
): { full: string; stable: string; draft: string } {
  const allParts = segs.map((s) => s[field]);
  const full = joinTurnPhrases(allParts);
  const last = segs[segs.length - 1];
  if (!last || last.isFinalized) {
    return { full, stable: full, draft: '' };
  }
  const finalizedPrefix = joinTurnPhrases(segs.slice(0, -1).map((s) => s[field]));
  const lastStable =
    field === 'sourceText'
      ? (last.stableSourcePrefix || '')
      : (last.stableTranslatedPrefix || '');
  const stableCombined = joinTurnPhrases([finalizedPrefix, lastStable].filter(Boolean));
  if (stableCombined && full.startsWith(stableCombined)) {
    return {
      full,
      stable: stableCombined,
      draft: full.slice(stableCombined.length),
    };
  }
  if (finalizedPrefix && full.startsWith(finalizedPrefix)) {
    return {
      full,
      stable: finalizedPrefix,
      draft: full.slice(finalizedPrefix.length),
    };
  }
  return { full, stable: '', draft: full };
}

export function groupConversationBubbles(
  segments: ReconciledTranscriptSegment[],
  myLanguage: string,
  otherLanguage: string,
): ConversationBubble[] {
  const myBase = baseLang(myLanguage);
  const otherBase = baseLang(otherLanguage);
  const bubbles: ConversationBubble[] = [];

  for (const seg of segments) {
    const srcBase = baseLang(seg.sourceLanguage);
    const tgtBase = baseLang(seg.targetLanguage);

    // Resolve side automatically from detected language first, falling back to channel
    let side: 'right' | 'left';
    if (srcBase !== 'auto' && myBase !== 'auto' && otherBase !== 'auto' && myBase !== otherBase) {
      if (srcBase === myBase || tgtBase === otherBase) {
        side = 'right';
      } else if (srcBase === otherBase || tgtBase === myBase) {
        side = 'left';
      } else {
        side = seg.channel === 'B' ? 'left' : 'right';
      }
    } else {
      side = seg.channel === 'B' ? 'left' : 'right';
    }

    const prev = bubbles[bubbles.length - 1];
    const gapMs =
      prev && seg.startMs > 0 && prev.endMs > 0 ? Math.max(0, seg.startMs - prev.endMs) : 0;

    // Merge into the same continuous chat bubble when:
    //  - Same speaker side (right/left) AND same speakerId
    //  - AND either currently live/streaming OR within a 28-second continuous turn window
    const isGenericSpeaker = (id?: string) =>
      !id || /^(spk_[ab]|speaker_[ab01]|me|other|user|guest|unknown)$/i.test(id);
    const sameSpeaker =
      !seg.isFinalized ||
      prev?.speakerId === seg.speakerId ||
      isGenericSpeaker(prev?.speakerId) ||
      isGenericSpeaker(seg.speakerId);

    const shouldMerge =
      Boolean(prev) &&
      prev.side === side &&
      sameSpeaker &&
      (!seg.isFinalized || gapMs <= 28_000);

    if (shouldMerge && prev) {
      prev.segments.push(seg);
      const srcSplit = computeBubbleSplit(prev.segments, 'sourceText');
      const trSplit = computeBubbleSplit(prev.segments, 'translatedText');
      prev.sourceText = srcSplit.full;
      prev.stableSourceText = srcSplit.stable;
      prev.draftSourceText = srcSplit.draft;
      prev.translatedText = trSplit.full;
      prev.stableTranslatedText = trSplit.stable;
      prev.draftTranslatedText = trSplit.draft;
      prev.isLive = prev.isLive || !seg.isFinalized;
      prev.liveState = !seg.isFinalized ? seg.state : prev.isLive ? prev.liveState : 'finalized';
      prev.isRefined = prev.isRefined || seg.isRevision;
      if (seg.endMs > prev.endMs) prev.endMs = seg.endMs;
      if (seg.sourceLanguage && seg.sourceLanguage !== 'auto') prev.sourceLanguage = seg.sourceLanguage;
      if (seg.targetLanguage && seg.targetLanguage !== 'auto') prev.targetLanguage = seg.targetLanguage;
      prev.lastSegmentId = seg.segmentId;
    } else {
      const srcSplit = computeBubbleSplit([seg], 'sourceText');
      const trSplit = computeBubbleSplit([seg], 'translatedText');
      bubbles.push({
        bubbleId: `turn_${seg.segmentId}`,
        side,
        channel: side === 'left' ? 'B' : 'A',
        speakerId: seg.speakerId,
        speakerLabel: seg.speakerLabel,
        speakerUncertain: seg.speakerUncertain,
        sourceLanguage: seg.sourceLanguage,
        targetLanguage: seg.targetLanguage,
        sourceText: srcSplit.full,
        stableSourceText: srcSplit.stable,
        draftSourceText: srcSplit.draft,
        translatedText: trSplit.full,
        stableTranslatedText: trSplit.stable,
        draftTranslatedText: trSplit.draft,
        isLive: !seg.isFinalized,
        liveState: seg.state,
        isRefined: seg.isRevision,
        startMs: seg.startMs,
        endMs: seg.endMs,
        segments: [seg],
        lastSegmentId: seg.segmentId,
      });
    }
  }

  return bubbles;
}

/**
 * Immediately removes an unfinalized provisional segment cancelled by the server
 * (e.g. opposite-channel same-language mirror, acoustic echo, or out-of-pair hallucination).
 */
export function cancelPartialSegment(
  state: TranscriptStoreState,
  segmentId: string,
): TranscriptStoreState {
  const segId = String(segmentId || '').trim();
  if (!segId) return state;
  const existing = state.byId[segId];
  if (!existing || existing.isFinalized) return state;
  const nextById = { ...state.byId };
  delete nextById[segId];
  return {
    ...state,
    byId: nextById,
    orderedIds: sortIds(nextById),
  };
}
