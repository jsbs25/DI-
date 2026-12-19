/**
 * ONE V3 — Authoritative 3-State Subtitle State Machine
 *
 * State lifecycle: PROVISIONAL -> STABLE -> FINAL
 *
 * Absorbs proven mechanisms from WhisperLiveKit (LocalAgreement-2) and
 * SimulStreaming (prefix stability gating):
 * 1. Every utterance gets a stable immutable `segmentId`, monotonic `sequenceNumber`,
 *    and strictly monotonic `version`.
 * 2. Source and translated text are bound 1:1 on the same segment object; updates
 *    mutate in-place rather than creating duplicate rows.
 * 3. Protects against late events, duplicate events, out-of-order events, cancelled
 *    provisional translations, and stale `sessionEpoch` traffic after reconnects.
 * 4. Computes clean linguistic boundaries (word boundaries for Arabic/Latin, character
 *    boundaries for CJK) so partial Arabic words never lock mid-morpheme.
 */
import type {
  ArabicDialectTag,
  GlossaryEntryV3,
  SubtitleLifecycleState,
  SubtitleSegmentV3,
  SubtitleWireEventV3,
  TranslationModelTier,
} from './types.ts';

const CJK_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/;

function isWordBoundaryChar(ch: string): boolean {
  return /[\s.,!?;:，。！？；：、؟،\-—()\[\]«»"']/u.test(ch);
}

/**
 * Longest common prefix snapped back to a clean word boundary for Arabic/Latin scripts,
 * or character boundary for CJK scripts.
 */
export function computeStablePrefixBoundary(prevText: string, nextText: string): string {
  const a = String(prevText || '').trim();
  const b = String(nextText || '').trim();
  if (!a || !b) return '';

  const maxLen = Math.min(a.length, b.length);
  let i = 0;
  while (i < maxLen && a[i] === b[i]) {
    i++;
  }
  if (i === 0) return '';

  if (i === maxLen && (a.length === b.length || CJK_RE.test(a[i - 1]) || isWordBoundaryChar(a[i] || b[i] || ' '))) {
    return b.slice(0, i).trimEnd();
  }

  const raw = b.slice(0, i);
  if (CJK_RE.test(raw)) {
    return raw.trimEnd();
  }

  let cut = i;
  while (cut > 0 && !isWordBoundaryChar(b[cut - 1])) {
    cut--;
  }
  return b.slice(0, cut).trimEnd();
}

function advancePrefixAgreement(
  prevFull: string,
  prevStable: string,
  nextFull: string,
  isFinal: boolean,
): { stable: string; provisionalSuffix: string; flickered: boolean } {
  const cleanNext = String(nextFull || '').trim();
  if (!cleanNext) {
    return { stable: '', provisionalSuffix: '', flickered: false };
  }
  if (isFinal) {
    const flickered = Boolean(prevStable && !cleanNext.startsWith(prevStable) && prevStable.length >= 4);
    return { stable: cleanNext, provisionalSuffix: '', flickered };
  }

  const agreed = computeStablePrefixBoundary(prevFull, cleanNext);
  let nextStable = prevStable || '';
  let flickered = false;

  if (nextStable && cleanNext.startsWith(nextStable)) {
    if (agreed.length > nextStable.length && cleanNext.startsWith(agreed)) {
      nextStable = agreed;
    }
  } else if (agreed.length >= 2 && cleanNext.startsWith(agreed)) {
    if (nextStable && nextStable.length >= 4 && !agreed.startsWith(nextStable)) {
      flickered = true;
    }
    nextStable = agreed;
  } else if (nextStable) {
    const overlap = computeStablePrefixBoundary(nextStable, cleanNext);
    if (overlap.length < nextStable.length && nextStable.length >= 4) {
      flickered = true;
    }
    nextStable = overlap;
  }

  const provisionalSuffix = nextStable ? cleanNext.slice(nextStable.length) : cleanNext;
  return { stable: nextStable, provisionalSuffix, flickered };
}

function mapLegacyWireState(
  lifecycle: SubtitleLifecycleState,
  hasTranslation: boolean,
): 'listening' | 'recognizing' | 'translating' | 'finalized' {
  if (lifecycle === 'FINAL') return 'finalized';
  if (lifecycle === 'STABLE' || hasTranslation) return 'translating';
  return 'recognizing';
}

export interface SubtitleStateMachineStats {
  totalSegments: number;
  provisionalUpdates: number;
  stableUpdates: number;
  finalizedSegments: number;
  revisionsApplied: number;
  duplicateBlocked: number;
  staleEpochBlocked: number;
  lateAfterFinalBlocked: number;
  flickerEvents: number;
}

export class SubtitleStateMachineV3 {
  private currentEpoch: number;
  private nextSequenceNumber = 1;
  private readonly segments = new Map<string, SubtitleSegmentV3>();
  private readonly activeSegmentByChannel = new Map<'A' | 'B', string>();
  private readonly lastFinalizedByChannel = new Map<'A' | 'B', { segmentId: string; normalizedSource: string; finalizedAtMs: number }>();
  private readonly providerIdToSegmentId = new Map<string, string>();
  private readonly maxRetainedSegments: number;

  private stats: SubtitleStateMachineStats = {
    totalSegments: 0,
    provisionalUpdates: 0,
    stableUpdates: 0,
    finalizedSegments: 0,
    revisionsApplied: 0,
    duplicateBlocked: 0,
    staleEpochBlocked: 0,
    lateAfterFinalBlocked: 0,
    flickerEvents: 0,
  };

  constructor(initialEpoch = 1, maxRetainedSegments = 600) {
    this.currentEpoch = initialEpoch;
    this.maxRetainedSegments = Math.max(50, maxRetainedSegments);
  }

  advanceEpoch(nextEpoch?: number): number {
    this.currentEpoch = typeof nextEpoch === 'number' && nextEpoch > this.currentEpoch
      ? nextEpoch
      : this.currentEpoch + 1;
    this.activeSegmentByChannel.clear();
    this.lastFinalizedByChannel.clear();
    return this.currentEpoch;
  }

  getEpoch(): number {
    return this.currentEpoch;
  }

  getActiveSegment(channel: 'A' | 'B'): SubtitleSegmentV3 | null {
    const id = this.activeSegmentByChannel.get(channel);
    if (!id) return null;
    return this.segments.get(id) ?? null;
  }

  getSegment(segmentId: string): SubtitleSegmentV3 | null {
    return this.segments.get(segmentId) ?? null;
  }

  getAllSegmentsOrdered(): SubtitleSegmentV3[] {
    return Array.from(this.segments.values()).sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  }

  getStats(): SubtitleStateMachineStats {
    return { ...this.stats };
  }

  /**
   * Ingests a streaming ASR update (delta, full partial, final, or post-final correction).
   * Returns the updated segment if state changed, or `null` if rejected as duplicate/stale/late.
   */
  ingestSourceUpdate(opts: {
    sessionEpoch: number;
    channel: 'A' | 'B';
    providerSegmentId?: string;
    explicitSegmentId?: string;
    text: string;
    isDelta: boolean;
    isFinal: boolean;
    isCorrection?: boolean;
    sourceLanguage: string;
    targetLanguage: string;
    detectedDialect: ArabicDialectTag;
    glossaryHits: GlossaryEntryV3[];
    speakerId: string;
    speakerLabel: string;
    confidence: number;
    provider: string;
    timestampMs: number;
    audioOffsetMs: number;
  }): { segment: SubtitleSegmentV3; shouldTranslate: boolean; transition: SubtitleLifecycleState } | null {
    if (opts.sessionEpoch < this.currentEpoch) {
      this.stats.staleEpochBlocked += 1;
      return null;
    }

    const rawText = String(opts.text || '').trim();
    if (!rawText && !opts.isFinal) {
      return null;
    }

    // Resolve stable segment identity
    let segId = opts.explicitSegmentId;
    if (!segId && opts.providerSegmentId) {
      segId = this.providerIdToSegmentId.get(`${opts.channel}:${opts.providerSegmentId}`);
    }
    if (!segId && !opts.isCorrection) {
      segId = this.activeSegmentByChannel.get(opts.channel);
    }

    let existing = segId ? this.segments.get(segId) : undefined;

    // Guard: reject late non-correction events targeting an already FINAL segment
    if (existing?.isFinalized && !opts.isCorrection) {
      this.stats.lateAfterFinalBlocked += 1;
      return null;
    }

    // Channel-level guard when provider omits providerSegmentId:
    // block duplicate identical FINALs or truncated late partials matching the just-finalized utterance within 4s
    if (!existing && !opts.isCorrection && rawText) {
      const recentFinal = this.lastFinalizedByChannel.get(opts.channel);
      if (recentFinal && opts.timestampMs - recentFinal.finalizedAtMs <= 4000) {
        const cleanNorm = rawText.replace(/\s+/g, ' ').trim();
        if (cleanNorm === recentFinal.normalizedSource) {
          this.stats.duplicateBlocked += 1;
          return null;
        }
        if (!opts.isFinal && recentFinal.normalizedSource.startsWith(cleanNorm) && cleanNorm.length >= 4) {
          this.stats.lateAfterFinalBlocked += 1;
          return null;
        }
      }
    }

    if (!existing) {
      if (!rawText) return null;
      const seq = this.nextSequenceNumber++;
      segId = opts.explicitSegmentId || `v3_${opts.channel.toLowerCase()}_${opts.sessionEpoch}_${seq}`;
      if (opts.providerSegmentId) {
        this.providerIdToSegmentId.set(`${opts.channel}:${opts.providerSegmentId}`, segId);
      }

      const initialState: SubtitleLifecycleState = opts.isFinal ? 'FINAL' : 'PROVISIONAL';
      const seg: SubtitleSegmentV3 = {
        segmentId: segId,
        sessionEpoch: opts.sessionEpoch,
        sequenceNumber: seq,
        version: 1,
        channel: opts.channel,
        speakerId: opts.speakerId,
        speakerLabel: opts.speakerLabel,
        sourceLanguage: opts.sourceLanguage,
        targetLanguage: opts.targetLanguage,
        detectedDialect: opts.detectedDialect,
        subtitleState: initialState,
        sourceText: rawText,
        stableSourcePrefix: opts.isFinal ? rawText : '',
        provisionalSourceSuffix: opts.isFinal ? '' : rawText,
        translatedText: '',
        stableTranslatedPrefix: '',
        provisionalTranslatedSuffix: '',
        glossaryHits: opts.glossaryHits,
        confidence: opts.confidence,
        isFinalized: opts.isFinal,
        isRevision: Boolean(opts.isCorrection),
        provider: opts.provider,
        modelTier: 'fast_draft',
        startMs: opts.audioOffsetMs,
        endMs: opts.audioOffsetMs,
        firstSourceAtMs: opts.timestampMs,
        firstTranslatedAtMs: null,
        firstStableAtMs: opts.isFinal ? opts.timestampMs : null,
        finalizedAtMs: opts.isFinal ? opts.timestampMs : null,
        revisionCount: 0,
        flickerCount: 0,
      };

      this.segments.set(segId, seg);
      this.stats.totalSegments += 1;
      if (opts.isFinal) {
        this.stats.finalizedSegments += 1;
        this.activeSegmentByChannel.delete(opts.channel);
        this.lastFinalizedByChannel.set(opts.channel, {
          segmentId: segId,
          normalizedSource: rawText.replace(/\s+/g, ' ').trim(),
          finalizedAtMs: opts.timestampMs,
        });
      } else {
        this.stats.provisionalUpdates += 1;
        this.activeSegmentByChannel.set(opts.channel, segId);
      }
      this.pruneOldSegmentsIfNeeded();

      return {
        segment: { ...seg },
        shouldTranslate: opts.isFinal,
        transition: initialState,
      };
    }

    // Merge delta or full replacement
    let nextSource = existing.sourceText;
    if (rawText) {
      if (opts.isDelta) {
        const needsSpace =
          existing.sourceText.length > 0 &&
          !CJK_RE.test(existing.sourceText[existing.sourceText.length - 1]) &&
          !CJK_RE.test(rawText[0]) &&
          !/\s$/.test(existing.sourceText);
        nextSource = `${existing.sourceText}${needsSpace ? ' ' : ''}${rawText}`.trim();
      } else {
        nextSource = rawText;
      }
    }

    // Duplicate guard: identical source and no state promotion
    if (
      nextSource === existing.sourceText &&
      !opts.isFinal &&
      !opts.isCorrection &&
      existing.subtitleState !== 'PROVISIONAL'
    ) {
      this.stats.duplicateBlocked += 1;
      return null;
    }

    const nextIsFinal = Boolean(opts.isFinal || existing.isFinalized);
    const agreement = advancePrefixAgreement(
      existing.sourceText,
      existing.stableSourcePrefix,
      nextSource,
      nextIsFinal,
    );

    if (agreement.flickered) {
      existing.flickerCount += 1;
      this.stats.flickerEvents += 1;
    }

    // Determine 3-state transition: PROVISIONAL -> STABLE -> FINAL
    let nextLifecycle: SubtitleLifecycleState = existing.subtitleState;
    const stableWordCount = agreement.stable ? agreement.stable.split(/\s+/).filter(Boolean).length : 0;
    const stableCharCount = agreement.stable.length;
    const reachedStability =
      stableWordCount >= 2 ||
      (CJK_RE.test(agreement.stable) && stableCharCount >= 4) ||
      /[.!?。！？؟،,]\s*$/u.test(agreement.stable);

    if (nextIsFinal) {
      nextLifecycle = 'FINAL';
    } else if (reachedStability && agreement.stable.length > 0) {
      nextLifecycle = 'STABLE';
    } else {
      nextLifecycle = 'PROVISIONAL';
    }

    const stablePrefixGrew = agreement.stable.length > existing.stableSourcePrefix.length;
    const becameFinal = !existing.isFinalized && nextIsFinal;
    const isRevision = Boolean(opts.isCorrection && existing.isFinalized);

    // If completely unchanged and not finalizing/revising, block duplicate
    if (
      nextSource === existing.sourceText &&
      nextLifecycle === existing.subtitleState &&
      agreement.stable === existing.stableSourcePrefix &&
      !becameFinal &&
      !isRevision
    ) {
      this.stats.duplicateBlocked += 1;
      return null;
    }

    existing.version += 1;
    existing.sourceText = nextSource;
    existing.stableSourcePrefix = agreement.stable;
    existing.provisionalSourceSuffix = agreement.provisionalSuffix;
    existing.subtitleState = nextLifecycle;
    existing.detectedDialect = opts.detectedDialect;
    existing.glossaryHits = opts.glossaryHits;
    existing.confidence = opts.confidence;
    existing.provider = opts.provider;
    existing.endMs = Math.max(existing.endMs, opts.audioOffsetMs);

    if (nextLifecycle === 'STABLE' && existing.firstStableAtMs === null) {
      existing.firstStableAtMs = opts.timestampMs;
    }
    if (becameFinal) {
      existing.isFinalized = true;
      existing.finalizedAtMs = opts.timestampMs;
      if (existing.firstStableAtMs === null) {
        existing.firstStableAtMs = opts.timestampMs;
      }
      this.stats.finalizedSegments += 1;
      if (this.activeSegmentByChannel.get(opts.channel) === existing.segmentId) {
        this.activeSegmentByChannel.delete(opts.channel);
      }
      this.lastFinalizedByChannel.set(opts.channel, {
        segmentId: existing.segmentId,
        normalizedSource: nextSource.replace(/\s+/g, ' ').trim(),
        finalizedAtMs: opts.timestampMs,
      });
    } else if (isRevision) {
      existing.isRevision = true;
      existing.revisionCount += 1;
      this.stats.revisionsApplied += 1;
    } else if (nextLifecycle === 'STABLE') {
      this.stats.stableUpdates += 1;
    } else {
      this.stats.provisionalUpdates += 1;
    }

    const shouldTranslate =
      becameFinal ||
      isRevision ||
      (nextLifecycle === 'STABLE' && (stablePrefixGrew || !existing.translatedText));

    return {
      segment: { ...existing },
      shouldTranslate,
      transition: nextLifecycle,
    };
  }

  /**
   * Applies a translation result back onto its authoritative segment in-place.
   * Rejects stale versions or superseded provisional translations if segment is already FINAL.
   */
  applyTranslationResult(opts: {
    segmentId: string;
    sessionEpoch: number;
    expectedVersion: number;
    translatedText: string;
    detectedSourceLanguage?: string;
    provider: string;
    modelTier: TranslationModelTier;
    isFinalTranslation: boolean;
    isRevision: boolean;
    timestampMs: number;
  }): SubtitleSegmentV3 | null {
    if (opts.sessionEpoch < this.currentEpoch) {
      this.stats.staleEpochBlocked += 1;
      return null;
    }

    const existing = this.segments.get(opts.segmentId);
    if (!existing) return null;

    // Reject late provisional translation arriving after the segment has already finalized
    if (existing.isFinalized && !opts.isFinalTranslation && !opts.isRevision) {
      this.stats.lateAfterFinalBlocked += 1;
      return null;
    }

    // Reject stale translation belonging to an older source version unless it's a revision
    if (opts.expectedVersion < existing.version && !opts.isFinalTranslation && !opts.isRevision) {
      this.stats.duplicateBlocked += 1;
      return null;
    }

    const cleanTranslated = String(opts.translatedText || '').trim();
    if (!cleanTranslated) return null;

    const trAgreement = advancePrefixAgreement(
      existing.translatedText,
      existing.stableTranslatedPrefix,
      cleanTranslated,
      opts.isFinalTranslation || existing.isFinalized,
    );

    existing.version += 1;
    existing.translatedText = cleanTranslated;
    existing.stableTranslatedPrefix = trAgreement.stable;
    existing.provisionalTranslatedSuffix = trAgreement.provisionalSuffix;
    existing.provider = opts.provider;
    existing.modelTier = opts.modelTier;
    if (opts.detectedSourceLanguage) {
      existing.sourceLanguage = opts.detectedSourceLanguage;
    }
    if (existing.firstTranslatedAtMs === null) {
      existing.firstTranslatedAtMs = opts.timestampMs;
    }
    if (opts.isRevision) {
      existing.isRevision = true;
    }

    return { ...existing };
  }

  /**
   * Forces the active segment on a channel into FINAL state (e.g., on VAD endpoint / turnComplete / session close).
   */
  finalizeActiveChannel(channel: 'A' | 'B', timestampMs: number): SubtitleSegmentV3 | null {
    const activeId = this.activeSegmentByChannel.get(channel);
    if (!activeId) return null;
    const existing = this.segments.get(activeId);
    if (!existing || existing.isFinalized) {
      this.activeSegmentByChannel.delete(channel);
      return null;
    }

    existing.version += 1;
    existing.subtitleState = 'FINAL';
    existing.isFinalized = true;
    existing.stableSourcePrefix = existing.sourceText;
    existing.provisionalSourceSuffix = '';
    if (existing.translatedText) {
      existing.stableTranslatedPrefix = existing.translatedText;
      existing.provisionalTranslatedSuffix = '';
    }
    if (existing.firstStableAtMs === null) {
      existing.firstStableAtMs = timestampMs;
    }
    existing.finalizedAtMs = timestampMs;
    this.stats.finalizedSegments += 1;
    this.activeSegmentByChannel.delete(channel);
    this.lastFinalizedByChannel.set(channel, {
      segmentId: existing.segmentId,
      normalizedSource: existing.sourceText.replace(/\s+/g, ' ').trim(),
      finalizedAtMs: timestampMs,
    });
    return { ...existing };
  }

  toWireEvent(seg: SubtitleSegmentV3): SubtitleWireEventV3 {
    return {
      type: 'session.segment.update',
      pipelineVersion: 'v3',
      sessionEpoch: seg.sessionEpoch,
      channel: seg.channel,
      segmentId: seg.segmentId,
      sequenceNumber: seg.sequenceNumber,
      version: seg.version,
      speakerId: seg.speakerId,
      speakerLabel: seg.speakerLabel,
      sourceLanguage: seg.sourceLanguage,
      targetLanguage: seg.targetLanguage,
      detectedDialect: seg.detectedDialect,
      subtitleState: seg.subtitleState,
      state: mapLegacyWireState(seg.subtitleState, Boolean(seg.translatedText)),
      sourceText: seg.sourceText,
      stableSourcePrefix: seg.stableSourcePrefix,
      translatedText: seg.translatedText,
      stableTranslatedPrefix: seg.stableTranslatedPrefix,
      glossaryHits: seg.glossaryHits.map((g) => ({ source: g.source, target: g.target })),
      isFinalized: seg.isFinalized,
      isRevision: seg.isRevision,
      startMs: seg.startMs,
      endMs: seg.endMs,
      confidence: seg.confidence,
      provider: seg.provider,
      modelTier: seg.modelTier,
    };
  }

  private pruneOldSegmentsIfNeeded(): void {
    if (this.segments.size <= this.maxRetainedSegments) return;
    const ordered = this.getAllSegmentsOrdered();
    const excess = this.segments.size - this.maxRetainedSegments;
    let removed = 0;
    for (const seg of ordered) {
      if (removed >= excess) break;
      if (!seg.isFinalized) continue;
      this.segments.delete(seg.segmentId);
      removed += 1;
    }
  }
}
