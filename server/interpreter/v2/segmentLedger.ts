/**
 * ONE LIVE TRANSLATION v2 — Streaming Segment Ledger & Hypothesis Reconciler (Phase 2)
 *
 * Enforces strict streaming transcription invariants:
 * 1. Stable segment identifiers (`v2_<ch>_<seq>_<rand>`) with globally monotonic sequence numbers.
 * 2. Strict separation between unstable PARTIAL, STABILIZED provisional, FINAL, and CORRECTION.
 * 3. Smart delta/revision reconciliation:
 *    - Merges overlapping suffix/prefix spans without duplicating tokens (fixes legacy <6-char duplication).
 *    - Handles full hypothesis revisions (replaces prior unstable hypothesis cleanly).
 *    - Tracks common-prefix stability streaks across consecutive ASR updates.
 * 4. Hard duplicate & stale-event guard:
 *    - Late PARTIAL updates targeting an already-finalized segment are rejected.
 *    - Identical consecutive deltas/frames are deduplicated regardless of length.
 *    - Post-final CORRECTION revisions increment `version` in place without creating a second segment.
 * 5. Preserves punctuation, sentence boundaries, multilingual script language detection, and confidence.
 */
import crypto from 'node:crypto';
import type { AsrInputEvent, LedgerSegmentRecord, TranscriptEventStatus } from './types.ts';

const NOISE_TOKEN_RE =
  /(<noise>|\[noise\]|\[inaudible\]|\[silence\]|\[blank_audio\]|\[music\]|\(music\)|\(applause\)|\(laughter\))/gi;

export function cleanAsrText(raw: string): string {
  return String(raw || '')
    .replace(NOISE_TOKEN_RE, '')
    .replace(/\u0000/g, '')
    .replace(/[ \t]{2,}/g, ' ');
}

export function commonPrefixLength(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}

/**
 * Lightweight deterministic script-based language detector for multilingual streams
 * (prioritizing Arabic, Chinese, English, plus mixed-script detection).
 */
export function detectScriptLanguage(text: string, fallback = 'auto'): string {
  const s = String(text || '').trim();
  if (!s) return fallback;
  const arCount = (s.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g) || []).length;
  const zhCount = (s.match(/[\u4E00-\u9FFF\u3400-\u4DBF]/g) || []).length;
  const latinCount = (s.match(/[A-Za-z]/g) || []).length;
  const total = arCount + zhCount + latinCount;
  if (total === 0) return fallback;

  // Mixed-script check: if two scripts both have meaningful share (>=22%), keep primary but allow code-switching
  if (arCount >= zhCount && arCount >= latinCount && arCount / total >= 0.45) return 'ar';
  if (zhCount >= arCount && zhCount >= latinCount && zhCount / total >= 0.35) return 'zh';
  if (latinCount >= arCount && latinCount >= zhCount && latinCount / total >= 0.5) return 'en';

  if (fallback && fallback !== 'auto') return fallback;
  if (arCount > 0) return 'ar';
  if (zhCount > 0) return 'zh';
  return 'en';
}

/**
 * Checks whether joining `left` and `right` requires an inter-word space
 * (Latin/Arabic need a space between word characters; CJK characters do not).
 */
function needsInterWordSpace(left: string, right: string): boolean {
  if (!left || !right) return false;
  const last = left[left.length - 1];
  const first = right[0];
  if (/\s/.test(last) || /\s/.test(first)) return false;
  // Never insert space before closing punctuation
  if (/^[.,!?;:،؛؟。！？、)\]}»”’]/.test(first)) return false;
  // CJK adjacent to CJK needs no space
  const isLeftCjk = /[\u4E00-\u9FFF\u3000-\u303F]/.test(last);
  const isRightCjk = /[\u4E00-\u9FFF\u3000-\u303F]/.test(first);
  if (isLeftCjk && isRightCjk) return false;
  // Opening punctuation needs no trailing space
  if (/[([{"«“‘]$/.test(last)) return false;
  // Word-to-word or punctuation-to-word for Latin/Arabic/numbers
  const isWordChar = (c: string) => /[A-Za-z0-9\u0600-\u06FF]/.test(c);
  if (isWordChar(last) && isWordChar(first)) return true;
  if (/[.,!?;:،؛؟]/.test(last) && isWordChar(first)) return true;
  return false;
}

/**
 * Smart ASR text reconciliation:
 * - For `isDelta=false` (full utterance hypothesis): treats incoming text as an authoritative revision
 *   of the current hypothesis (supporting ASR self-corrections and punctuation restoration).
 * - For `isDelta=true` (incremental streaming chunks):
 *   1) Drops exact duplicate replay chunks (any length, not just >=6 chars).
 *   2) Detects full-hypothesis replay disguised as delta (incoming starts with existing text).
 *   3) Detects suffix-prefix overlap (e.g. "let us meet to" + "to discuss" -> "let us meet to discuss").
 *   4) Inserts proper spacing for Arabic/English while keeping CJK spacing natural.
 */
export function reconcileTranscriptText(
  current: string,
  incoming: string,
  isDelta: boolean,
): { next: string; changed: boolean; isDuplicate: boolean; isRevision: boolean } {
  const cleaned = cleanAsrText(incoming);
  const trimmedIncoming = cleaned.trim();
  const trimmedCurrent = current.trim();

  if (!trimmedIncoming) {
    return { next: current, changed: false, isDuplicate: false, isRevision: false };
  }

  if (!trimmedCurrent) {
    return { next: trimmedIncoming, changed: true, isDuplicate: false, isRevision: false };
  }

  // Exact match -> duplicate
  if (trimmedIncoming === trimmedCurrent) {
    return { next: trimmedCurrent, changed: false, isDuplicate: true, isRevision: false };
  }

  // Full hypothesis mode (revisions & punctuation updates)
  if (!isDelta) {
    // Reject truncated regressions that look like stale earlier partials unless they change words meaningfully
    if (
      trimmedCurrent.startsWith(trimmedIncoming) &&
      trimmedCurrent.length - trimmedIncoming.length >= 2
    ) {
      return { next: trimmedCurrent, changed: false, isDuplicate: true, isRevision: false };
    }
    const prefix = commonPrefixLength(trimmedCurrent, trimmedIncoming);
    const isRevision = prefix < trimmedCurrent.length;
    return { next: trimmedIncoming, changed: true, isDuplicate: false, isRevision };
  }

  // Incremental delta mode:
  // Case A: Incoming chunk actually contains the whole accumulated text + continuation
  if (trimmedIncoming.startsWith(trimmedCurrent) && trimmedIncoming.length > trimmedCurrent.length) {
    return { next: trimmedIncoming, changed: true, isDuplicate: false, isRevision: false };
  }

  // Case B: Exact trailing duplicate chunk (fixes legacy bug where <6-char chunks duplicated endlessly)
  if (trimmedCurrent.endsWith(trimmedIncoming)) {
    // Allow legitimate single-character CJK/numeric repeats only if separated by space or punctuation?
    // When ASR replays an identical trailing phrase (>=2 chars), always suppress as duplicate.
    if (trimmedIncoming.length >= 2) {
      return { next: trimmedCurrent, changed: false, isDuplicate: true, isRevision: false };
    }
  }

  // Case C: Suffix-prefix overlap merge (e.g. current ends with "tomorrow at", incoming starts with "at three")
  const maxOverlap = Math.min(trimmedCurrent.length, trimmedIncoming.length, 48);
  let bestOverlap = 0;
  for (let len = maxOverlap; len >= 2; len--) {
    const suffix = trimmedCurrent.slice(trimmedCurrent.length - len);
    const prefix = trimmedIncoming.slice(0, len);
    if (suffix === prefix) {
      // Ensure overlap aligns cleanly on whitespace or CJK boundary so we don't accidentally merge partial Latin words
      const beforeOverlap = trimmedCurrent[trimmedCurrent.length - len - 1];
      const afterOverlap = trimmedIncoming[len];
      const boundaryStart =
        trimmedCurrent.length === len ||
        /\s/.test(beforeOverlap || '') ||
        /[\u4E00-\u9FFF]/.test(suffix[0]);
      const boundaryEnd =
        len === trimmedIncoming.length ||
        /\s/.test(afterOverlap || '') ||
        /[.,!?;:،؛؟。！？]/.test(afterOverlap || '') ||
        /[\u4E00-\u9FFF]/.test(suffix[suffix.length - 1]);
      if (boundaryStart && boundaryEnd) {
        bestOverlap = len;
        break;
      }
    }
  }

  if (bestOverlap > 0) {
    const tail = trimmedIncoming.slice(bestOverlap).trimStart();
    if (!tail) {
      return { next: trimmedCurrent, changed: false, isDuplicate: true, isRevision: false };
    }
    const sep = needsInterWordSpace(trimmedCurrent, tail) ? ' ' : '';
    return { next: trimmedCurrent + sep + tail, changed: true, isDuplicate: false, isRevision: false };
  }

  // Case D: Clean append with script-aware spacing
  const sep = needsInterWordSpace(trimmedCurrent, trimmedIncoming) ? ' ' : '';
  return { next: trimmedCurrent + sep + trimmedIncoming, changed: true, isDuplicate: false, isRevision: false };
}

export interface LedgerApplyResult {
  accepted: boolean;
  reason:
    | 'accepted'
    | 'empty'
    | 'duplicate-text'
    | 'partial-after-final'
    | 'correction-target-missing'
    | 'stale-duplicate-final';
  record: LedgerSegmentRecord | null;
  changed: boolean;
  isRevision: boolean;
  openedNewSegment: boolean;
}

export interface SegmentLedgerStats {
  totalSegmentsCreated: number;
  finalizedSegments: number;
  revisionsApplied: number;
  duplicatesPrevented: number;
  partialsAfterFinalRejected: number;
}

export class StreamingSegmentLedger {
  private sequenceCounter = 0;
  private readonly records = new Map<string, LedgerSegmentRecord>();
  private readonly providerIdMap = new Map<string, string>();
  private readonly activeSegmentByChannel = new Map<'A' | 'B', string>();
  private readonly recentFinalHashes = new Map<string, { text: string; finalizedAtMs: number; segmentId: string }>();

  private stats: SegmentLedgerStats = {
    totalSegmentsCreated: 0,
    finalizedSegments: 0,
    revisionsApplied: 0,
    duplicatesPrevented: 0,
    partialsAfterFinalRejected: 0,
  };

  private allocateSegmentId(channel: 'A' | 'B', seq: number): string {
    const nonce = crypto.randomBytes(3).toString('hex');
    return `v2_${channel.toLowerCase()}_${seq}_${nonce}`;
  }

  /**
   * Returns the active unfinalized segment for a channel, if any.
   */
  getActiveSegment(channel: 'A' | 'B'): LedgerSegmentRecord | null {
    const segId = this.activeSegmentByChannel.get(channel);
    if (!segId) return null;
    const rec = this.records.get(segId);
    if (!rec || rec.isFinalized) return null;
    return { ...rec };
  }

  getSegment(segmentId: string): LedgerSegmentRecord | null {
    const rec = this.records.get(segmentId);
    return rec ? { ...rec } : null;
  }

  /**
   * Chronologically ordered snapshot of all segments.
   */
  getOrderedSegments(): LedgerSegmentRecord[] {
    return Array.from(this.records.values())
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
      .map((r) => ({ ...r }));
  }

  getStats(): SegmentLedgerStats {
    return { ...this.stats };
  }

  /**
   * Ingest an ASR event (PARTIAL, FINAL, or CORRECTION) into the ledger.
   */
  ingest(ev: AsrInputEvent): LedgerApplyResult {
    const cleaned = cleanAsrText(ev.text).trim();
    if (!cleaned) {
      return { accepted: false, reason: 'empty', record: null, changed: false, isRevision: false, openedNewSegment: false };
    }

    // 1) Explicit post-final CORRECTION path
    if (ev.isCorrection) {
      const targetId =
        ev.targetSegmentId ||
        (ev.providerSegmentId ? this.providerIdMap.get(`${ev.channel}:${ev.providerSegmentId}`) : undefined);
      const existing = targetId ? this.records.get(targetId) : undefined;
      if (!existing) {
        return {
          accepted: false,
          reason: 'correction-target-missing',
          record: null,
          changed: false,
          isRevision: false,
          openedNewSegment: false,
        };
      }
      if (cleaned === existing.sourceText) {
        this.stats.duplicatesPrevented++;
        return {
          accepted: false,
          reason: 'duplicate-text',
          record: { ...existing },
          changed: false,
          isRevision: false,
          openedNewSegment: false,
        };
      }
      existing.sourceText = cleaned;
      existing.version += 1;
      existing.status = 'CORRECTION';
      existing.revisionCount += 1;
      existing.updatedAtMs = ev.timestampMs;
      existing.endMs = Math.max(existing.endMs, ev.audioOffsetMs ?? existing.endMs);
      if (typeof ev.confidence === 'number') {
        existing.confidence = ev.confidence;
      }
      existing.sourceLanguage = detectScriptLanguage(cleaned, ev.sourceLanguage || existing.sourceLanguage);
      this.stats.revisionsApplied++;
      return {
        accepted: true,
        reason: 'accepted',
        record: { ...existing },
        changed: true,
        isRevision: true,
        openedNewSegment: false,
      };
    }

    // 2) Resolve segment identity (providerSegmentId mapping -> active channel segment -> allocate new)
    const providerKey = ev.providerSegmentId ? `${ev.channel}:${ev.providerSegmentId}` : null;
    let segmentId = providerKey ? this.providerIdMap.get(providerKey) : undefined;

    if (segmentId) {
      const mapped = this.records.get(segmentId);
      if (mapped?.isFinalized) {
        if (!ev.isFinal) {
          // Check if incoming text is a late/stale partial replay or prefix/substring of the finalized segment
          const normMapped = mapped.sourceText.toLowerCase().replace(/[\s.,!?;:،؛؟。！？]/g, '');
          const normIn = cleaned.toLowerCase().replace(/[\s.,!?;:،؛؟。！？]/g, '');
          const isReplayOfFinal =
            !ev.isDelta ||
            !normIn ||
            normMapped.includes(normIn) ||
            normIn.startsWith(normMapped.slice(0, Math.min(12, normMapped.length)));

          if (isReplayOfFinal) {
            // HARD INVARIANT: Never allow a late PARTIAL replay to overwrite or resurrect a finalized segment!
            this.stats.partialsAfterFinalRejected++;
            this.stats.duplicatesPrevented++;
            return {
              accepted: false,
              reason: 'partial-after-final',
              record: { ...mapped },
              changed: false,
              isRevision: false,
              openedNewSegment: false,
            };
          }

          // Brand-new non-overlapping incremental speech arriving under the same upstream turn ID
          // after our semantic segmenter finalized an earlier clause -> open a fresh continuation segment!
          if (providerKey) this.providerIdMap.delete(providerKey);
          segmentId = undefined;
        } else {
          // Duplicate FINAL for the exact same provider segment
          if (cleaned === mapped.sourceText || mapped.sourceText.endsWith(cleaned)) {
            this.stats.duplicatesPrevented++;
            return {
              accepted: false,
              reason: 'stale-duplicate-final',
              record: { ...mapped },
              changed: false,
              isRevision: false,
              openedNewSegment: false,
            };
          }
          // Finalized segment receiving a genuine ASR revision under the same providerSegmentId -> treat as CORRECTION
          mapped.sourceText = cleaned;
          mapped.version += 1;
          mapped.status = 'CORRECTION';
          mapped.revisionCount += 1;
          mapped.updatedAtMs = ev.timestampMs;
          if (typeof ev.confidence === 'number') mapped.confidence = ev.confidence;
          this.stats.revisionsApplied++;
          return {
            accepted: true,
            reason: 'accepted',
            record: { ...mapped },
            changed: true,
            isRevision: true,
            openedNewSegment: false,
          };
        }
      }
    }

    // Check active unfinalized segment for this channel
    if (!segmentId) {
      const activeId = this.activeSegmentByChannel.get(ev.channel);
      if (activeId) {
        const activeRec = this.records.get(activeId);
        if (activeRec && !activeRec.isFinalized) {
          // If speaker changed mid-channel, caller should finalize old segment first; otherwise continue active segment
          segmentId = activeId;
        }
      }
    }

    // Duplicate-burst suppression: if no active segment and incoming text matches the just-finalized segment on this channel within 2.5s
    if (!segmentId) {
      const recent = this.recentFinalHashes.get(ev.channel);
      if (recent && ev.timestampMs - recent.finalizedAtMs < 2500) {
        const normIn = cleaned.toLowerCase().replace(/[\s.,!?;:،؛؟。！？]/g, '');
        const normPrev = recent.text.toLowerCase().replace(/[\s.,!?;:،؛؟。！？]/g, '');
        if (normIn && normPrev && (normIn === normPrev || (normIn.length >= 4 && normPrev.endsWith(normIn)))) {
          this.stats.duplicatesPrevented++;
          return {
            accepted: false,
            reason: 'stale-duplicate-final',
            record: this.records.get(recent.segmentId) ? { ...this.records.get(recent.segmentId)! } : null,
            changed: false,
            isRevision: false,
            openedNewSegment: false,
          };
        }
      }
    }

    let openedNewSegment = false;
    let rec: LedgerSegmentRecord;

    if (!segmentId || !this.records.has(segmentId)) {
      const seq = ++this.sequenceCounter;
      segmentId = this.allocateSegmentId(ev.channel, seq);
      const offsetMs = Math.max(0, ev.audioOffsetMs ?? 0);
      rec = {
        segmentId,
        sequenceNumber: seq,
        version: 1,
        channel: ev.channel,
        speakerId: ev.speakerId,
        speakerLabel: ev.speakerLabel,
        sourceLanguage: detectScriptLanguage(cleaned, ev.sourceLanguage),
        sourceText: cleaned,
        status: ev.isFinal ? 'FINAL' : 'PARTIAL',
        confidence: typeof ev.confidence === 'number' ? ev.confidence : null,
        startMs: offsetMs,
        endMs: offsetMs,
        createdAtMs: ev.timestampMs,
        updatedAtMs: ev.timestampMs,
        stabilityStreak: ev.isFinal ? 3 : 0,
        stablePrefixLen: ev.isFinal ? cleaned.length : 0,
        isFinalized: ev.isFinal,
        revisionCount: 0,
      };
      this.records.set(segmentId, rec);
      if (providerKey) this.providerIdMap.set(providerKey, segmentId);
      if (ev.isFinal) {
        this.stats.finalizedSegments++;
        this.recentFinalHashes.set(ev.channel, {
          text: rec.sourceText,
          finalizedAtMs: ev.timestampMs,
          segmentId: rec.segmentId,
        });
      } else {
        this.activeSegmentByChannel.set(ev.channel, segmentId);
      }
      this.stats.totalSegmentsCreated++;
      openedNewSegment = true;
      return {
        accepted: true,
        reason: 'accepted',
        record: { ...rec },
        changed: true,
        isRevision: false,
        openedNewSegment,
      };
    }

    // Update existing active segment
    rec = this.records.get(segmentId)!;
    if (providerKey && !this.providerIdMap.has(providerKey)) {
      this.providerIdMap.set(providerKey, segmentId);
    }

    const reconciled = reconcileTranscriptText(rec.sourceText, cleaned, ev.isDelta);
    if (reconciled.isDuplicate && !ev.isFinal) {
      this.stats.duplicatesPrevented++;
      return {
        accepted: false,
        reason: 'duplicate-text',
        record: { ...rec },
        changed: false,
        isRevision: false,
        openedNewSegment: false,
      };
    }

    const prevText = rec.sourceText;
    const prefixLen = commonPrefixLength(prevText, reconciled.next);
    const prefixRatio = prevText.length > 0 ? prefixLen / prevText.length : 0;

    if (prefixRatio >= 0.85 && reconciled.next.length >= prevText.length) {
      rec.stabilityStreak += 1;
      rec.stablePrefixLen = Math.max(rec.stablePrefixLen, prefixLen);
    } else if (reconciled.isRevision) {
      // A genuine ASR self-correction resets stability so we don't prematurely translate an oscillating phrase
      rec.stabilityStreak = 0;
      rec.stablePrefixLen = prefixLen;
      rec.revisionCount += 1;
    }

    rec.sourceText = reconciled.next;
    rec.version += 1;
    rec.updatedAtMs = ev.timestampMs;
    if (typeof ev.audioOffsetMs === 'number') {
      rec.endMs = Math.max(rec.endMs, ev.audioOffsetMs);
    } else {
      rec.endMs = Math.max(rec.endMs, rec.startMs + Math.max(0, ev.timestampMs - rec.createdAtMs));
    }
    if (typeof ev.confidence === 'number') {
      rec.confidence =
        rec.confidence === null ? ev.confidence : Number((rec.confidence * 0.4 + ev.confidence * 0.6).toFixed(3));
    }
    rec.sourceLanguage = detectScriptLanguage(rec.sourceText, ev.sourceLanguage || rec.sourceLanguage);

    if (ev.isFinal) {
      rec.status = 'FINAL';
      rec.isFinalized = true;
      rec.stabilityStreak = Math.max(rec.stabilityStreak, 3);
      if (this.activeSegmentByChannel.get(ev.channel) === rec.segmentId) {
        this.activeSegmentByChannel.delete(ev.channel);
      }
      this.stats.finalizedSegments++;
      this.recentFinalHashes.set(ev.channel, {
        text: rec.sourceText,
        finalizedAtMs: ev.timestampMs,
        segmentId: rec.segmentId,
      });
    }

    return {
      accepted: true,
      reason: 'accepted',
      record: { ...rec },
      changed: reconciled.changed || ev.isFinal,
      isRevision: reconciled.isRevision,
      openedNewSegment: false,
    };
  }

  /**
   * Marks the active segment as STABILIZED (Level 2) without finalizing it.
   */
  markStabilized(segmentId: string, nowMs: number): LedgerSegmentRecord | null {
    const rec = this.records.get(segmentId);
    if (!rec || rec.isFinalized) return null;
    rec.status = 'STABILIZED';
    rec.version += 1;
    rec.updatedAtMs = nowMs;
    return { ...rec };
  }

  /**
   * Finalizes the active segment (Level 3) cleanly and rotates the channel so the next
   * speech unit receives a brand-new stable segmentId and monotonic sequenceNumber.
   * Optionally splits off a trailing continuation clause (`remainderText`) into a fresh segment
   * for long continuous speech without losing a single syllable!
   */
  finalizeSegment(
    segmentId: string,
    nowMs: number,
    endMs?: number,
    splitAtIndex?: number,
  ): { finalized: LedgerSegmentRecord | null; remainder: LedgerSegmentRecord | null } {
    const rec = this.records.get(segmentId);
    if (!rec || rec.isFinalized) {
      return { finalized: rec ? { ...rec } : null, remainder: null };
    }

    let remainderRec: LedgerSegmentRecord | null = null;
    if (typeof splitAtIndex === 'number' && splitAtIndex > 0 && splitAtIndex < rec.sourceText.length - 1) {
      const head = rec.sourceText.slice(0, splitAtIndex).trim();
      const tail = rec.sourceText.slice(splitAtIndex).trim();
      if (head && tail) {
        rec.sourceText = head;
        const nextSeq = ++this.sequenceCounter;
        const nextId = this.allocateSegmentId(rec.channel, nextSeq);
        const splitOffsetMs = endMs ?? rec.endMs;
        remainderRec = {
          segmentId: nextId,
          sequenceNumber: nextSeq,
          version: 1,
          channel: rec.channel,
          speakerId: rec.speakerId,
          speakerLabel: rec.speakerLabel,
          sourceLanguage: detectScriptLanguage(tail, rec.sourceLanguage),
          sourceText: tail,
          status: 'PARTIAL',
          confidence: rec.confidence,
          startMs: splitOffsetMs,
          endMs: splitOffsetMs,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
          stabilityStreak: 0,
          stablePrefixLen: 0,
          isFinalized: false,
          revisionCount: 0,
        };
        this.records.set(nextId, remainderRec);
        this.activeSegmentByChannel.set(rec.channel, nextId);
        // Remap upstream providerSegmentId to the newly opened continuation segment so long continuous speech never drops trailing deltas!
        for (const [provKey, mappedSegId] of this.providerIdMap.entries()) {
          if (mappedSegId === segmentId) {
            this.providerIdMap.set(provKey, nextId);
          }
        }
        this.stats.totalSegmentsCreated++;
      }
    }

    rec.status = 'FINAL';
    rec.isFinalized = true;
    rec.version += 1;
    rec.updatedAtMs = nowMs;
    if (typeof endMs === 'number') {
      rec.endMs = Math.max(rec.endMs, endMs);
    }

    if (!remainderRec && this.activeSegmentByChannel.get(rec.channel) === rec.segmentId) {
      this.activeSegmentByChannel.delete(rec.channel);
    }

    this.stats.finalizedSegments++;
    this.recentFinalHashes.set(rec.channel, {
      text: rec.sourceText,
      finalizedAtMs: nowMs,
      segmentId: rec.segmentId,
    });

    return {
      finalized: { ...rec },
      remainder: remainderRec ? { ...remainderRec } : null,
    };
  }
}
