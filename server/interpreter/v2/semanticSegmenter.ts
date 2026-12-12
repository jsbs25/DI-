/**
 * ONE LIVE TRANSLATION v2 — Intelligent Multi-Signal Semantic Segmenter (Phase 3)
 *
 * Replaces simplistic fixed-duration timers (150ms VAD / 260ms / 280ms legacy cuts)
 * with a 6-signal decision engine combining:
 *  1. Acoustic Voice Activity Detection (adaptive noise-floor RMS envelope)
 *  2. Language-specific silence thresholds (Arabic, Chinese, English, default)
 *  3. Acoustic endpoint detection (speech -> sustained silence transition)
 *  4. Semantic completion probability (strong/weak punctuation + trailing incomplete connector guard)
 *  5. ASR recognition stability (common-prefix stability streak & confidence)
 *  6. Long-speech clause-boundary lookback (splits continuous monologues cleanly at natural clauses
 *     without waiting for the entire speech session to finish and without mid-word chopping)
 */
import type {
  AsrInputEvent,
  LanguageSilenceProfile,
  LedgerSegmentRecord,
  SegmentDecisionReason,
  SemanticSegmentEmission,
  TranscriptEventStatus,
  V2SegmentationConfig,
} from './types.ts';
import { StreamingSegmentLedger } from './segmentLedger.ts';

export const DEFAULT_SILENCE_PROFILES: Record<string, LanguageSilenceProfile> = {
  // Arabic natural prosody has longer rhetorical & breath pauses; never cut on silence alone unless hard cap
  ar: {
    shortPauseMs: 650,
    semanticPauseMs: 1150,
    endpointPauseMs: 1850,
    allowSilenceOnlyFinal: false,
    earlyMinChars: 16,
    revisionMinGrowthChars: 10,
  },
  // Mandarin Chinese has high information density per character
  zh: {
    shortPauseMs: 380,
    semanticPauseMs: 680,
    endpointPauseMs: 1150,
    allowSilenceOnlyFinal: true,
    earlyMinChars: 8,
    revisionMinGrowthChars: 6,
  },
  // English natural inter-word / breath rhythm
  en: {
    shortPauseMs: 420,
    semanticPauseMs: 740,
    endpointPauseMs: 1200,
    allowSilenceOnlyFinal: true,
    earlyMinChars: 20,
    revisionMinGrowthChars: 12,
  },
  default: {
    shortPauseMs: 420,
    semanticPauseMs: 740,
    endpointPauseMs: 1250,
    allowSilenceOnlyFinal: true,
    earlyMinChars: 16,
    revisionMinGrowthChars: 10,
  },
};

/** Strong terminal punctuation across ZH / EN / AR / UR. */
const STRONG_TERMINAL_RE = /[。！？.!?؟۔]\s*$/u;
/** Weak clause boundary punctuation (comma, semicolon, enumeration comma, Arabic comma). */
const CLAUSE_BOUNDARY_RE = /[，,；;、…،؛:]\s*$/u;

/** Trailing incomplete discourse connectors / prepositions that strongly indicate the speaker is mid-sentence. */
const TRAILING_INCOMPLETE_PATTERNS: RegExp[] = [
  // Arabic MSA + Levantine / Gulf / Egyptian connectors
  /(?:^|[\s،؛])(و|ثم|لكن|ولكن|بس|يعني|أو|لأن|عشان|كمان|إذا|لو|عندما|بينما|حيث|الذي|التي|الذين|في|من|إلى|على|عن|مع|أن|إن|حتى)\s*$/u,
  // Mandarin Chinese trailing connectors
  /(但是|不过|然后|而且|并且|所以|因为|如果|虽然|接着|还有|或者|以及|就是|那个|为了|关于|通过|在|把|被|向|对)\s*$/u,
  // English trailing conjunctions, prepositions, articles, and hesitations
  /\b(and|but|so|then|because|or|well|if|although|however|that|which|when|while|since|with|for|to|of|in|on|at|from|the|a|an|um|uh|you know)\s*$/iu,
];

export function hasStrongTerminal(text: string): boolean {
  return STRONG_TERMINAL_RE.test(text.trim());
}

export function hasClauseBoundary(text: string): boolean {
  return CLAUSE_BOUNDARY_RE.test(text.trim());
}

export function endsWithIncompleteConnector(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return TRAILING_INCOMPLETE_PATTERNS.some((re) => re.test(t));
}

/**
 * Estimates the probability [0..1] that `text` represents a semantically complete sentence/utterance.
 */
export function estimateSentenceEndProbability(
  text: string,
  status: TranscriptEventStatus,
  confidence?: number | null,
): number {
  const t = String(text || '').trim();
  if (!t) return 0;

  let prob = 0.32; // Default bias toward "speaker may still continue"
  if (hasStrongTerminal(t)) {
    prob += 0.52;
  } else if (hasClauseBoundary(t)) {
    prob += 0.16;
  }

  if (endsWithIncompleteConnector(t)) {
    prob -= 0.45;
  }

  if (status === 'FINAL') {
    prob += 0.24;
  }

  // Very short fragments (< 3 non-space chars) are usually filler or opening syllables
  const compactLen = t.replace(/\s+/g, '').length;
  if (compactLen < 3) prob -= 0.18;
  else if (compactLen >= 10) prob += 0.08;
  if (compactLen >= 110 && !hasStrongTerminal(t)) prob += 0.1;

  // Low ASR confidence holds back premature finalization
  if (typeof confidence === 'number' && confidence < 0.55) {
    prob -= 0.15;
  }

  return Math.max(0, Math.min(1, Number(prob.toFixed(3))));
}

/**
 * Finds the best natural clause split index inside a long continuous utterance so we can
 * emit a coherent finished clause and carry the trailing words forward cleanly.
 */
export function findNaturalClauseSplitIndex(text: string, minHeadRatio = 0.45): number {
  const t = text.trim();
  if (t.length < 24) return -1;
  const minIdx = Math.floor(t.length * minHeadRatio);
  const maxIdx = t.length - 4;

  // 1) Prefer strong terminal punctuation
  for (let i = maxIdx; i >= minIdx; i--) {
    if (/[。！？.!?؟۔]/.test(t[i])) {
      return i + 1;
    }
  }
  // 2) Next prefer weak clause punctuation (comma, semicolon, Arabic comma)
  for (let i = maxIdx; i >= minIdx; i--) {
    if (/[，,；;、،؛]/.test(t[i])) {
      return i + 1;
    }
  }
  // 3) Fallback: clean word boundary for spaced scripts (EN/AR) near ~70% mark without splitting after a connector
  for (let i = Math.floor(t.length * 0.78); i >= minIdx; i--) {
    if (t[i] === ' ') {
      const head = t.slice(0, i).trim();
      if (!endsWithIncompleteConnector(head)) {
        return i + 1;
      }
    }
  }
  return -1;
}

interface ChannelAcousticState {
  speechActive: boolean;
  noiseFloorRms: number;
  lastSpeechAtMs: number;
  lastAudioAtMs: number;
  lastAudioOffsetMs: number;
  lastL2EmitAtMs: number;
  lastL2EmitLen: number;
  lastL2SegmentId: string;
}

export class SemanticSegmenter {
  private readonly sessionId: string;
  private readonly ledger: StreamingSegmentLedger;
  private readonly config: Required<Omit<V2SegmentationConfig, 'profileOverrides'>> & {
    profileOverrides: Record<string, Partial<LanguageSilenceProfile>>;
  };
  private readonly onEmission: (emission: SemanticSegmentEmission) => void;
  private readonly acousticByChannel = new Map<'A' | 'B', ChannelAcousticState>();

  constructor(opts: {
    sessionId: string;
    ledger: StreamingSegmentLedger;
    config?: V2SegmentationConfig;
    onEmission: (emission: SemanticSegmentEmission) => void;
  }) {
    this.sessionId = opts.sessionId;
    this.ledger = opts.ledger;
    this.onEmission = opts.onEmission;
    this.config = {
      profileOverrides: opts.config?.profileOverrides ?? {},
      softClauseMaxMs: opts.config?.softClauseMaxMs ?? 8500,
      hardMaxSegmentMs: opts.config?.hardMaxSegmentMs ?? 18000,
      maxCharsPerSegment: opts.config?.maxCharsPerSegment ?? 340,
      level2MinProbability: opts.config?.level2MinProbability ?? 0.44,
      level3MinProbability: opts.config?.level3MinProbability ?? 0.66,
      minStabilityStreak: opts.config?.minStabilityStreak ?? 2,
      minAgeForProvisionalMs: opts.config?.minAgeForProvisionalMs ?? 600,
      provisionalRevisionThrottleMs: opts.config?.provisionalRevisionThrottleMs ?? 850,
    };
  }

  getProfile(langCode: string): LanguageSilenceProfile {
    const key = String(langCode || 'default').toLowerCase().split('-')[0];
    const base = DEFAULT_SILENCE_PROFILES[key] ?? DEFAULT_SILENCE_PROFILES.default;
    const override = this.config.profileOverrides[key] ?? this.config.profileOverrides[langCode] ?? {};
    return { ...base, ...override };
  }

  private getAcoustic(channel: 'A' | 'B', nowMs: number): ChannelAcousticState {
    let st = this.acousticByChannel.get(channel);
    if (!st) {
      st = {
        speechActive: false,
        noiseFloorRms: 0.008,
        lastSpeechAtMs: nowMs,
        lastAudioAtMs: nowMs,
        lastAudioOffsetMs: 0,
        lastL2EmitAtMs: 0,
        lastL2EmitLen: 0,
        lastL2SegmentId: '',
      };
      this.acousticByChannel.set(channel, st);
    }
    return st;
  }

  /**
   * Feeds 20ms acoustic RMS telemetry from the audio pipeline into the adaptive VAD state.
   */
  observeAudioEnergy(channel: 'A' | 'B', rms: number, nowMs: number, audioOffsetMs?: number): { speechActive: boolean } {
    const st = this.getAcoustic(channel, nowMs);
    st.lastAudioAtMs = nowMs;
    if (typeof audioOffsetMs === 'number') {
      st.lastAudioOffsetMs = audioOffsetMs;
    }

    // Adaptive speech energy threshold (resilient against steady fan/cafe/street noise)
    const speechOnThreshold = Math.max(0.032, st.noiseFloorRms * 2.6);
    const speechOffThreshold = Math.max(0.018, st.noiseFloorRms * 1.8);

    if (rms >= speechOnThreshold) {
      st.speechActive = true;
      st.lastSpeechAtMs = nowMs;
    } else if (st.speechActive && rms >= speechOffThreshold) {
      st.lastSpeechAtMs = nowMs;
    } else {
      // Update slow noise-floor tracker only during quiet frames
      st.noiseFloorRms = st.noiseFloorRms * 0.96 + Math.min(rms, 0.06) * 0.04;
      if (nowMs - st.lastSpeechAtMs >= 180) {
        st.speechActive = false;
      }
    }

    return { speechActive: st.speechActive };
  }

  /**
   * Ingest an ASR transcript update (partial, final, or correction), reconcile through ledger,
   * and emit L1 / L2 / L3 semantic segment decisions.
   */
  handleAsrEvent(ev: AsrInputEvent): void {
    const nowMs = ev.timestampMs;
    const acoustic = this.getAcoustic(ev.channel, nowMs);

    // If a different speaker begins speaking on the same channel, finalize the previous speaker's turn cleanly first
    const currentActive = this.ledger.getActiveSegment(ev.channel);
    if (
      currentActive &&
      !ev.isCorrection &&
      ev.speakerId &&
      currentActive.speakerId &&
      ev.speakerId !== currentActive.speakerId
    ) {
      this.finalizeRecord(currentActive, nowMs, 'speaker-change', acoustic);
    }

    const applied = this.ledger.ingest(ev);
    if (!applied.accepted || !applied.record) return;

    const rec = applied.record;
    // Update acoustic timestamps whenever fresh ASR tokens arrive
    if (applied.changed) {
      acoustic.lastSpeechAtMs = Math.max(acoustic.lastSpeechAtMs, nowMs);
    }

    // Case 1: Post-final correction -> emit Level 3 CORRECTION immediately
    if (ev.isCorrection || (rec.status === 'CORRECTION' && rec.isFinalized)) {
      this.emit(rec, 3, 'correction', 0, nowMs, true);
      return;
    }

    // Case 2: Provider explicitly signaled FINAL
    if (ev.isFinal || rec.isFinalized) {
      this.emit(rec, 3, 'provider-final', 0, nowMs, applied.isRevision);
      return;
    }

    // Case 3: Active partial utterance — evaluate long-speech clause split / hard cap / L2 provisional promotion
    const profile = this.getProfile(rec.sourceLanguage);
    const ageMs = Math.max(0, nowMs - rec.createdAtMs);
    const silenceMs = Math.max(0, nowMs - acoustic.lastSpeechAtMs);
    const prob = estimateSentenceEndProbability(rec.sourceText, rec.status, rec.confidence);

    // 3a) Hard cap or long continuous speech with a natural clause boundary
    if (
      rec.sourceText.length >= this.config.maxCharsPerSegment ||
      ageMs >= this.config.hardMaxSegmentMs
    ) {
      const splitIdx = findNaturalClauseSplitIndex(rec.sourceText, 0.5);
      const reason: SegmentDecisionReason =
        rec.sourceText.length >= this.config.maxCharsPerSegment ? 'max-chars' : 'max-duration';
      this.finalizeRecord(rec, nowMs, reason, acoustic, splitIdx > 0 ? splitIdx : undefined);
      return;
    }

    if (ageMs >= this.config.softClauseMaxMs && rec.sourceText.length >= profile.earlyMinChars * 2) {
      const splitIdx = findNaturalClauseSplitIndex(rec.sourceText, 0.55);
      if (splitIdx > 0) {
        this.finalizeRecord(rec, nowMs, 'long-speech-clause', acoustic, splitIdx);
        return;
      }
    }

    // 3b) Always emit L1 Recognizing update immediately so source captions stay live & synchronized
    this.emit(rec, 1, 'partial', silenceMs, nowMs, applied.isRevision);

    // 3c) Evaluate L2 Stabilized Provisional Translation (never translate unstable gibberish!)
    const isSameL2Seg = acoustic.lastL2SegmentId === rec.segmentId;
    const growthSinceL2 = isSameL2Seg ? rec.sourceText.length - acoustic.lastL2EmitLen : rec.sourceText.length;
    const timeSinceL2 = isSameL2Seg ? nowMs - acoustic.lastL2EmitAtMs : Infinity;

    const stableEnough =
      rec.stabilityStreak >= this.config.minStabilityStreak ||
      hasStrongTerminal(rec.sourceText) ||
      (hasClauseBoundary(rec.sourceText) && rec.stabilityStreak >= 1);

    const readyForInitialL2 =
      !isSameL2Seg &&
      ageMs >= this.config.minAgeForProvisionalMs &&
      rec.sourceText.length >= profile.earlyMinChars &&
      stableEnough &&
      !endsWithIncompleteConnector(rec.sourceText) &&
      (prob >= this.config.level2MinProbability || rec.stabilityStreak >= this.config.minStabilityStreak);

    const readyForRevisedL2 =
      isSameL2Seg &&
      timeSinceL2 >= this.config.provisionalRevisionThrottleMs &&
      growthSinceL2 >= profile.revisionMinGrowthChars &&
      stableEnough &&
      !endsWithIncompleteConnector(rec.sourceText);

    if (readyForInitialL2 || readyForRevisedL2) {
      const stabilized = this.ledger.markStabilized(rec.segmentId, nowMs) || rec;
      acoustic.lastL2SegmentId = stabilized.segmentId;
      acoustic.lastL2EmitAtMs = nowMs;
      acoustic.lastL2EmitLen = stabilized.sourceText.length;
      this.emit(stabilized, 2, 'stability-clause', silenceMs, nowMs, isSameL2Seg);
    }
  }

  /**
   * Periodic clock tick (e.g. every 100ms in live runtime or driven deterministically in tests)
   * evaluating acoustic silence + semantic endpointing without relying on fixed blind timeouts.
   */
  tick(nowMs: number): void {
    for (const channel of ['A', 'B'] as const) {
      const active = this.ledger.getActiveSegment(channel);
      if (!active) continue;

      const acoustic = this.getAcoustic(channel, nowMs);
      const profile = this.getProfile(active.sourceLanguage);
      const silenceMs = Math.max(0, nowMs - Math.max(acoustic.lastSpeechAtMs, active.updatedAtMs));
      const ageMs = Math.max(0, nowMs - active.createdAtMs);
      const prob = estimateSentenceEndProbability(active.sourceText, active.status, active.confidence);

      // Hard duration cap even if silence never arrived
      if (ageMs >= this.config.hardMaxSegmentMs) {
        const splitIdx = findNaturalClauseSplitIndex(active.sourceText, 0.5);
        this.finalizeRecord(active, nowMs, 'max-duration', acoustic, splitIdx > 0 ? splitIdx : undefined);
        continue;
      }

      // Below language short-pause floor -> speaker is just breathing or pausing between words
      if (silenceMs < profile.shortPauseMs) continue;

      // Semantic endpoint: sustained pause + strong punctuation / high semantic completion + not trailing a connector
      if (
        silenceMs >= profile.semanticPauseMs &&
        !endsWithIncompleteConnector(active.sourceText) &&
        (hasStrongTerminal(active.sourceText) || prob >= this.config.level3MinProbability)
      ) {
        this.finalizeRecord(active, nowMs, 'semantic-endpoint', acoustic);
        continue;
      }

      // Acoustic endpoint: prolonged silence
      if (silenceMs >= profile.endpointPauseMs) {
        if (profile.allowSilenceOnlyFinal && !endsWithIncompleteConnector(active.sourceText)) {
          this.finalizeRecord(active, nowMs, 'silence-endpoint', acoustic);
          continue;
        }
        // For languages where silence alone shouldn't chop incomplete thoughts (e.g. Arabic):
        // promote to L2 provisional if not yet translated, and finalize only once extended silence (1.6x endpoint) elapses
        if (silenceMs >= Math.round(profile.endpointPauseMs * 1.65)) {
          this.finalizeRecord(active, nowMs, 'silence-endpoint', acoustic);
          continue;
        }
        if (
          acoustic.lastL2SegmentId !== active.segmentId &&
          active.sourceText.length >= Math.min(profile.earlyMinChars, 6)
        ) {
          const stabilized = this.ledger.markStabilized(active.segmentId, nowMs) || active;
          acoustic.lastL2SegmentId = stabilized.segmentId;
          acoustic.lastL2EmitAtMs = nowMs;
          acoustic.lastL2EmitLen = stabilized.sourceText.length;
          this.emit(stabilized, 2, 'stability-clause', silenceMs, nowMs, false);
        }
        continue;
      }

      // Mid-pause L2 promotion: silence reached semanticPauseMs and utterance is reasonably complete
      if (
        silenceMs >= profile.semanticPauseMs &&
        acoustic.lastL2SegmentId !== active.segmentId &&
        active.sourceText.length >= Math.min(profile.earlyMinChars, 8) &&
        !endsWithIncompleteConnector(active.sourceText)
      ) {
        const stabilized = this.ledger.markStabilized(active.segmentId, nowMs) || active;
        acoustic.lastL2SegmentId = stabilized.segmentId;
        acoustic.lastL2EmitAtMs = nowMs;
        acoustic.lastL2EmitLen = stabilized.sourceText.length;
        this.emit(stabilized, 2, 'stability-clause', silenceMs, nowMs, false);
      }
    }
  }

  /**
   * Flushes any active utterances cleanly on session close or explicit turn end.
   */
  flushChannel(channel: 'A' | 'B', nowMs: number, reason: SegmentDecisionReason = 'session-close'): void {
    const active = this.ledger.getActiveSegment(channel);
    if (!active) return;
    const acoustic = this.getAcoustic(channel, nowMs);
    this.finalizeRecord(active, nowMs, reason, acoustic);
  }

  private finalizeRecord(
    rec: LedgerSegmentRecord,
    nowMs: number,
    reason: SegmentDecisionReason,
    acoustic: ChannelAcousticState,
    splitAtIndex?: number,
  ): void {
    const silenceMs = Math.max(0, nowMs - Math.max(acoustic.lastSpeechAtMs, rec.updatedAtMs));
    const endOffsetMs = Math.max(rec.endMs, acoustic.lastAudioOffsetMs || rec.startMs + Math.max(0, nowMs - rec.createdAtMs));
    const { finalized, remainder } = this.ledger.finalizeSegment(rec.segmentId, nowMs, endOffsetMs, splitAtIndex);
    if (finalized) {
      this.emit(finalized, 3, reason, silenceMs, nowMs, false);
    }
    if (remainder) {
      this.emit(remainder, 1, 'partial', 0, nowMs, false);
    }
  }

  private emit(
    rec: LedgerSegmentRecord,
    level: 1 | 2 | 3,
    reason: SegmentDecisionReason,
    silenceMs: number,
    nowMs: number,
    isRevision: boolean,
  ): void {
    const prob = estimateSentenceEndProbability(rec.sourceText, rec.status, rec.confidence);
    this.onEmission({
      sessionId: this.sessionId,
      segmentId: rec.segmentId,
      sequenceNumber: rec.sequenceNumber,
      version: rec.version,
      channel: rec.channel,
      speakerId: rec.speakerId,
      speakerLabel: rec.speakerLabel,
      sourceLanguage: rec.sourceLanguage,
      sourceText: rec.sourceText,
      level,
      status: rec.status,
      reason,
      sentenceEndProbability: prob,
      silenceMs,
      confidence: rec.confidence,
      startMs: rec.startMs,
      endMs: rec.endMs,
      isRevision,
      emittedAtMs: nowMs,
    });
  }
}
