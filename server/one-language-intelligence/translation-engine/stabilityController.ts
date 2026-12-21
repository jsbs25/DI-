/**
 * ONE-ULI Translation Stability Intelligence & Semantic-First Read/Write Controller
 *
 * Implements:
 * - Four explicit subtitle states: `tentative_asr` -> `provisional_tx` -> `stable_prefix` -> `final`
 * - Semantic-First READ/WRITE Policy driven by USIR completeness, negation stability, and latency cap
 * - LocalAgreement-2 boundary-safe prefix locking (word boundary for Arabic/Latin, char for CJK)
 * - Revision Budget: freezes stable prefixes against cosmetic flicker while permitting controlled
 *   revisions when a genuine semantic polarity or entity reversal occurs.
 */
import type {
  UliSubtitleState,
  UniversalSemanticRepresentation,
} from '../types.ts';

const CJK_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/;

function isBoundary(ch: string): boolean {
  return /[\s.,!?;:，。！？；：、؟،\-—()\[\]«»"']/u.test(ch);
}

export function longestSafePrefix(aRaw: string, bRaw: string): string {
  const a = String(aRaw || '').trim();
  const b = String(bRaw || '').trim();
  if (!a || !b) return '';
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a[i] === b[i]) i++;
  if (i === 0) return '';
  const prefix = b.slice(0, i);
  if (CJK_RE.test(prefix)) return prefix.trimEnd();
  if (i === max && (a.length === b.length || isBoundary(a[i] || b[i] || ' '))) {
    return prefix.trimEnd();
  }
  let cut = i;
  while (cut > 0 && !isBoundary(b[cut - 1])) cut--;
  return b.slice(0, cut).trimEnd();
}

export type ReadWriteAction = 'READ_WAIT' | 'WRITE_PROVISIONAL' | 'COMMIT_STABLE' | 'FINALIZE';

export interface ReadWriteDecision {
  action: ReadWriteAction;
  reason: string;
}

export interface StabilityPolicyConfig {
  minSourceCharsForDraft: number;
  maxWaitBeforeForceWriteMs: number;
  /** Maximum number of non-semantic prefix revisions permitted once stable_prefix is locked. */
  maxCosmeticRevisions: number;
}

export interface ManagedSubtitleSegment {
  segmentId: string;
  state: UliSubtitleState;
  version: number;
  createdAtMs: number;
  updatedAtMs: number;
  sourceStablePrefix: string;
  sourceTentativeSuffix: string;
  sourceFullText: string;
  translatedStablePrefix: string;
  translatedProvisionalSuffix: string;
  translatedFullText: string;
  lastPolarity: 'affirmative' | 'negative';
  cosmeticRevisionsUsed: number;
  semanticOverrideRevisions: number;
  erasedStableChars: number;
  emittedStableChars: number;
  revisionHistory: Array<{
    version: number;
    state: UliSubtitleState;
    reason: string;
    erasedChars: number;
  }>;
}

export class TranslationStabilityController {
  private readonly cfg: StabilityPolicyConfig;
  private readonly segments = new Map<string, ManagedSubtitleSegment>();

  constructor(config?: Partial<StabilityPolicyConfig>) {
    this.cfg = {
      minSourceCharsForDraft: config?.minSourceCharsForDraft ?? 5,
      maxWaitBeforeForceWriteMs: config?.maxWaitBeforeForceWriteMs ?? 1100,
      maxCosmeticRevisions: config?.maxCosmeticRevisions ?? 1,
    };
  }

  /**
   * Semantic-First READ/WRITE policy:
   * - Waits (`READ_WAIT`) when USIR flags hanging negation/conjunction/unclosed conditional
   *   and elapsed wait is still under `maxWaitBeforeForceWriteMs`.
   * - Commits stable prefix when LocalAgreement confirms prefix and polarity is consistent.
   */
  decideReadWrite(opts: {
    segmentId: string;
    usir: UniversalSemanticRepresentation;
    isFinalAsr: boolean;
    elapsedSinceStartMs: number;
  }): ReadWriteDecision {
    if (opts.isFinalAsr) {
      return { action: 'FINALIZE', reason: 'asr_endpoint_finalized' };
    }
    const existing = this.segments.get(opts.segmentId);
    const textLen = opts.usir.sourceText.trim().length;

    if (textLen < this.cfg.minSourceCharsForDraft && opts.elapsedSinceStartMs < this.cfg.maxWaitBeforeForceWriteMs) {
      return { action: 'READ_WAIT', reason: 'below_min_semantic_unit' };
    }

    if (opts.usir.discourseIncomplete && opts.elapsedSinceStartMs < this.cfg.maxWaitBeforeForceWriteMs) {
      return {
        action: 'READ_WAIT',
        reason: `semantic_wait:${opts.usir.incompleteReason || 'incomplete_clause'}`,
      };
    }

    if (existing && existing.sourceStablePrefix.length >= this.cfg.minSourceCharsForDraft) {
      return { action: 'COMMIT_STABLE', reason: 'stable_source_prefix_agreed' };
    }

    return { action: 'WRITE_PROVISIONAL', reason: 'semantic_unit_ready_for_draft' };
  }

  /**
   * Ingests an incremental ASR text update -> updates source prefix stability (`tentative_asr`).
   */
  ingestSourceHypothesis(opts: {
    segmentId: string;
    sourceText: string;
    isFinal: boolean;
    usir: UniversalSemanticRepresentation;
    nowMs?: number;
  }): ManagedSubtitleSegment {
    const now = opts.nowMs ?? Date.now();
    const clean = String(opts.sourceText || '').trim();
    const prev = this.segments.get(opts.segmentId);

    if (!prev) {
      const seg: ManagedSubtitleSegment = {
        segmentId: opts.segmentId,
        state: opts.isFinal ? 'final' : 'tentative_asr',
        version: 1,
        createdAtMs: now,
        updatedAtMs: now,
        sourceStablePrefix: opts.isFinal ? clean : '',
        sourceTentativeSuffix: opts.isFinal ? '' : clean,
        sourceFullText: clean,
        translatedStablePrefix: '',
        translatedProvisionalSuffix: '',
        translatedFullText: '',
        lastPolarity: opts.usir.negation.effectivePolarity,
        cosmeticRevisionsUsed: 0,
        semanticOverrideRevisions: 0,
        erasedStableChars: 0,
        emittedStableChars: 0,
        revisionHistory: [{ version: 1, state: opts.isFinal ? 'final' : 'tentative_asr', reason: 'init', erasedChars: 0 }],
      };
      this.segments.set(opts.segmentId, seg);
      return seg;
    }

    const agreed = opts.isFinal
      ? clean
      : longestSafePrefix(prev.sourceFullText, clean);
    const nextStableSource =
      opts.isFinal
        ? clean
        : agreed.length > prev.sourceStablePrefix.length && clean.startsWith(agreed)
          ? agreed
          : clean.startsWith(prev.sourceStablePrefix)
            ? prev.sourceStablePrefix
            : agreed;

    prev.sourceStablePrefix = nextStableSource;
    prev.sourceTentativeSuffix = nextStableSource ? clean.slice(nextStableSource.length).trimStart() : clean;
    prev.sourceFullText = clean;
    prev.updatedAtMs = now;
    if (opts.isFinal && prev.state !== 'final') {
      prev.state = 'final';
    }
    prev.version += 1;
    return prev;
  }

  /**
   * Applies a candidate translation output under Revision Budget & Semantic Polarity protection.
   */
  applyTranslationUpdate(opts: {
    segmentId: string;
    candidateTranslation: string;
    usir: UniversalSemanticRepresentation;
    isFinal: boolean;
    nowMs?: number;
  }): {
    segment: ManagedSubtitleSegment;
    prefixFrozenApplied: boolean;
    semanticPolarityOverride: boolean;
  } {
    const now = opts.nowMs ?? Date.now();
    const candidate = String(opts.candidateTranslation || '').trim();
    const seg =
      this.segments.get(opts.segmentId) ??
      this.ingestSourceHypothesis({
        segmentId: opts.segmentId,
        sourceText: opts.usir.sourceText,
        isFinal: opts.isFinal,
        usir: opts.usir,
        nowMs: now,
      });

    const polarityChanged = seg.lastPolarity !== opts.usir.negation.effectivePolarity;
    seg.lastPolarity = opts.usir.negation.effectivePolarity;

    let prefixFrozenApplied = false;
    let semanticPolarityOverride = false;
    let erasedChars = 0;

    if (opts.isFinal) {
      if (seg.translatedStablePrefix && !candidate.startsWith(seg.translatedStablePrefix)) {
        const common = longestSafePrefix(seg.translatedStablePrefix, candidate);
        erasedChars = Math.max(0, seg.translatedStablePrefix.length - common.length);
        if (polarityChanged) {
          seg.semanticOverrideRevisions += 1;
          semanticPolarityOverride = true;
        }
      }
      seg.translatedStablePrefix = candidate;
      seg.translatedProvisionalSuffix = '';
      seg.translatedFullText = candidate;
      seg.state = 'final';
      seg.erasedStableChars += erasedChars;
      seg.emittedStableChars += candidate.length;
      seg.version += 1;
      seg.updatedAtMs = now;
      seg.revisionHistory.push({
        version: seg.version,
        state: 'final',
        reason: semanticPolarityOverride ? 'final_polarity_override' : 'final_commit',
        erasedChars,
      });
      return { segment: seg, prefixFrozenApplied, semanticPolarityOverride };
    }

    // Non-final incremental translation update
    if (!seg.translatedFullText) {
      seg.translatedStablePrefix = '';
      seg.translatedProvisionalSuffix = candidate;
      seg.translatedFullText = candidate;
      seg.state = 'provisional_tx';
      seg.version += 1;
      seg.updatedAtMs = now;
      seg.revisionHistory.push({ version: seg.version, state: 'provisional_tx', reason: 'first_draft', erasedChars: 0 });
      return { segment: seg, prefixFrozenApplied, semanticPolarityOverride };
    }

    const agreed = longestSafePrefix(seg.translatedFullText, candidate);
    if (seg.translatedStablePrefix && !candidate.startsWith(seg.translatedStablePrefix)) {
      // Candidate wants to rewrite an already-frozen stable prefix!
      if (polarityChanged) {
        // Genuine semantic polarity reversal overrides budget so meaning is never wrong
        const common = longestSafePrefix(seg.translatedStablePrefix, candidate);
        erasedChars = Math.max(0, seg.translatedStablePrefix.length - common.length);
        seg.erasedStableChars += erasedChars;
        seg.semanticOverrideRevisions += 1;
        semanticPolarityOverride = true;
        seg.translatedStablePrefix = common;
        seg.translatedProvisionalSuffix = candidate.slice(common.length).trimStart();
        seg.translatedFullText = candidate;
        seg.state = common.length >= 2 ? 'stable_prefix' : 'provisional_tx';
      } else if (seg.cosmeticRevisionsUsed < this.cfg.maxCosmeticRevisions) {
        const common = longestSafePrefix(seg.translatedStablePrefix, candidate);
        erasedChars = Math.max(0, seg.translatedStablePrefix.length - common.length);
        seg.erasedStableChars += erasedChars;
        seg.cosmeticRevisionsUsed += 1;
        seg.translatedStablePrefix = common;
        seg.translatedProvisionalSuffix = candidate.slice(common.length).trimStart();
        seg.translatedFullText = candidate;
        seg.state = common.length >= 2 ? 'stable_prefix' : 'provisional_tx';
      } else {
        // Revision budget exhausted: freeze stable prefix and only append unseen tail if longer
        prefixFrozenApplied = true;
        if (candidate.length > seg.translatedStablePrefix.length) {
          const tail = candidate.slice(seg.translatedStablePrefix.length).trimStart();
          seg.translatedProvisionalSuffix = tail;
          seg.translatedFullText = `${seg.translatedStablePrefix}${tail ? (CJK_RE.test(seg.translatedStablePrefix) ? '' : ' ') + tail : ''}`;
        }
        seg.state = 'stable_prefix';
      }
    } else {
      // Monotonic extension: advance stable prefix when agreed grows
      const nextStable =
        agreed.length > seg.translatedStablePrefix.length && candidate.startsWith(agreed)
          ? agreed
          : seg.translatedStablePrefix;
      if (nextStable.length > seg.translatedStablePrefix.length) {
        seg.emittedStableChars += nextStable.length - seg.translatedStablePrefix.length;
      }
      seg.translatedStablePrefix = nextStable;
      seg.translatedProvisionalSuffix = candidate.slice(nextStable.length).trimStart();
      seg.translatedFullText = candidate;
      seg.state = nextStable.length >= 2 ? 'stable_prefix' : 'provisional_tx';
    }

    seg.version += 1;
    seg.updatedAtMs = now;
    seg.revisionHistory.push({
      version: seg.version,
      state: seg.state,
      reason: semanticPolarityOverride
        ? 'semantic_polarity_override'
        : prefixFrozenApplied
          ? 'budget_prefix_frozen'
          : 'monotonic_update',
      erasedChars,
    });
    return { segment: seg, prefixFrozenApplied, semanticPolarityOverride };
  }

  getSegment(segmentId: string): ManagedSubtitleSegment | undefined {
    return this.segments.get(segmentId);
  }

  getAggregateFlickerStats(): {
    segmentsTracked: number;
    totalErasedStableChars: number;
    totalEmittedStableChars: number;
    normalizedErasureRate: number;
    semanticOverrideCount: number;
  } {
    let erased = 0;
    let emitted = 0;
    let overrides = 0;
    for (const seg of this.segments.values()) {
      erased += seg.erasedStableChars;
      emitted += seg.emittedStableChars;
      overrides += seg.semanticOverrideRevisions;
    }
    return {
      segmentsTracked: this.segments.size,
      totalErasedStableChars: erased,
      totalEmittedStableChars: emitted,
      normalizedErasureRate: emitted > 0 ? Number((erased / emitted).toFixed(4)) : 0,
      semanticOverrideCount: overrides,
    };
  }
}
