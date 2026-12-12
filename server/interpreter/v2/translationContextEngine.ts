/**
 * ONE LIVE TRANSLATION v2 — Dedicated Translation Context Engine (Phase 4)
 *
 * Wraps ONLY existing approved translation providers (`translateTextUniversal` from
 * `server/interpreter/translationEngine.ts`, or an injected provider for isolated testing).
 *
 * Guarantees:
 * 1. Maintains per-conversation rolling context:
 *    - Previous finalized sentences (last N=4 turns)
 *    - Current active utterance
 *    - Source & target languages (with Arabic dialect variant detection: MSA/Levantine/Egyptian/Gulf)
 *    - Terminology / glossary memory (consistent terms across turns)
 *    - Speaker identity & turn continuity
 * 2. Never translates unstable L1 ASR partials independently.
 * 3. L2 stabilized clauses produce provisional translations with per-segment cancellation &
 *    version monotonicity so stale provisional requests never overwrite newer revisions or finals.
 * 4. L3 finalized sentences use cache promotion when source text is unchanged from L2,
 *    or run context-aware final translation, committing strictly in `sequenceNumber` order
 *    so translations are never duplicated, dropped, or reordered.
 */
import { translateTextUniversal } from '../translationEngine.ts';
import type {
  ConversationTurnContext,
  SemanticSegmentEmission,
  TranslationOutputEvent,
} from './types.ts';

export type ArabicVariant = 'ar-MSA' | 'ar-JO' | 'ar-EG' | 'ar-SA';

const LEVANTINE_RE = /(شو|بدي|بدنا|هيك|عشان|كمان|يعني|منيح|هسا|هلق|لسا|قديش|وين)/u;
const EGYPTIAN_RE = /(إزيك|عايز|عاوز|كده|علشان|بتاع|دلوقتي|مفيش|إيه|فين)/u;
const GULF_RE = /(وش|شخبارك|أبغى|ودي|زين|الحين|هذولا|ياخي|ترى|عساك)/u;

export function detectArabicVariant(text: string, sourceLang: string): ArabicVariant | null {
  if (!String(sourceLang || '').toLowerCase().startsWith('ar')) return null;
  if (LEVANTINE_RE.test(text)) return 'ar-JO';
  if (EGYPTIAN_RE.test(text)) return 'ar-EG';
  if (GULF_RE.test(text)) return 'ar-SA';
  return 'ar-MSA';
}

export interface TranslationProviderRequest {
  text: string;
  sourceLanguage: string;
  targetLanguage: string;
  contextHint: string;
  isProvisional: boolean;
  signal?: AbortSignal;
}

export interface TranslationProviderResponse {
  ok: boolean;
  translatedText: string;
  detectedSourceLanguage: string;
  provider: string;
  latencyMs: number;
  error?: string;
}

export type TranslationProviderFn = (req: TranslationProviderRequest) => Promise<TranslationProviderResponse>;

const defaultProviderAdapter: TranslationProviderFn = async (req) => {
  if (req.signal?.aborted) {
    return {
      ok: false,
      translatedText: '',
      detectedSourceLanguage: req.sourceLanguage,
      provider: 'aborted',
      latencyMs: 0,
      error: 'Aborted',
    };
  }
  const res = await translateTextUniversal({
    text: req.text,
    sourceLanguage: req.sourceLanguage,
    targetLanguage: req.targetLanguage,
    contextHint: req.contextHint,
  });
  return res;
};

function normalizeForCacheCompare(text: string): string {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[，,；;、…،؛]+$/u, '');
}

export interface ContextEngineStats {
  provisionalRequests: number;
  provisionalAborts: number;
  finalRequests: number;
  cachePromotions: number;
  revisionsTranslated: number;
  outOfOrderBuffered: number;
  errors: number;
}

interface PendingCommitEntry {
  emission: SemanticSegmentEmission;
  output: TranslationOutputEvent;
}

export class TranslationContextEngine {
  private readonly targetByChannel: Record<'A' | 'B', string>;
  private readonly provider: TranslationProviderFn;
  private readonly maxContextTurns: number;
  private readonly onOutput: (event: TranslationOutputEvent) => void;
  private readonly history: ConversationTurnContext[] = [];
  private readonly glossary = new Map<string, string>();

  // Per-segment active provisional abort controller & cached last provisional translation
  private readonly provisionalAbortBySegment = new Map<string, AbortController>();
  private readonly provisionalCacheBySegment = new Map<
    string,
    { normSource: string; translatedText: string; provider: string; sourceLanguage: string }
  >();
  private readonly latestVersionBySegment = new Map<string, number>();
  private readonly finalizedSegments = new Set<string>();

  // Ordered commit queue for L3 finals so earlier segments always finalize before later segments
  private readonly inFlightFinals = new Set<number>();
  private readonly pendingFinalCommits = new Map<number, PendingCommitEntry>();

  private stats: ContextEngineStats = {
    provisionalRequests: 0,
    provisionalAborts: 0,
    finalRequests: 0,
    cachePromotions: 0,
    revisionsTranslated: 0,
    outOfOrderBuffered: 0,
    errors: 0,
  };

  constructor(opts: {
    targetLanguageA: string;
    targetLanguageB?: string;
    glossary?: Record<string, string>;
    maxContextTurns?: number;
    provider?: TranslationProviderFn;
    onOutput: (event: TranslationOutputEvent) => void;
  }) {
    this.targetByChannel = {
      A: opts.targetLanguageA,
      B: opts.targetLanguageB || opts.targetLanguageA,
    };
    this.maxContextTurns = opts.maxContextTurns ?? 4;
    this.provider = opts.provider ?? defaultProviderAdapter;
    this.onOutput = opts.onOutput;
    if (opts.glossary) {
      for (const [k, v] of Object.entries(opts.glossary)) {
        if (k.trim() && v.trim()) this.glossary.set(k.trim(), v.trim());
      }
    }
  }

  setTargetLanguage(channel: 'A' | 'B', targetLanguage: string): void {
    this.targetByChannel[channel] = targetLanguage;
  }

  addGlossaryTerm(sourceTerm: string, targetTerm: string): void {
    const k = sourceTerm.trim();
    const v = targetTerm.trim();
    if (k && v) this.glossary.set(k, v);
  }

  getGlossary(): Record<string, string> {
    return Object.fromEntries(this.glossary.entries());
  }

  getRecentHistory(): ConversationTurnContext[] {
    return this.history.map((h) => ({ ...h }));
  }

  getStats(): ContextEngineStats {
    return { ...this.stats };
  }

  /**
   * Builds a compact, high-signal context hint for the translator containing:
   * - Arabic dialect hint (when applicable)
   * - Active speaker identity
   * - Previous finalized sentence(s)
   * - Relevant session glossary terms that appear in the utterance or recent history
   */
  buildContextHint(ev: SemanticSegmentEmission, targetLanguage: string): string {
    const parts: string[] = [];
    const arVariant = detectArabicVariant(ev.sourceText, ev.sourceLanguage);
    if (arVariant) {
      parts.push(`Arabic variant: ${arVariant}`);
    }
    if (ev.speakerLabel) {
      parts.push(`Speaker: ${ev.speakerLabel} (${ev.speakerId})`);
    }
    parts.push(`Direction: ${ev.sourceLanguage} -> ${targetLanguage}`);

    // Include last N finalized utterances for pronoun & register continuity
    const recent = this.history.slice(-this.maxContextTurns);
    if (recent.length > 0) {
      const prevLines = recent.map(
        (t) => `[${t.speakerLabel}] "${t.sourceText.slice(0, 120)}" => "${t.translatedText.slice(0, 120)}"`,
      );
      parts.push(`Previous finalized context:\n${prevLines.join('\n')}`);
    }

    // Include matching terminology glossary entries (and up to 6 session terms)
    if (this.glossary.size > 0) {
      const relevant: string[] = [];
      const lowerSrc = ev.sourceText.toLowerCase();
      for (const [term, mapped] of this.glossary.entries()) {
        if (lowerSrc.includes(term.toLowerCase()) || relevant.length < 6) {
          relevant.push(`${term}=${mapped}`);
        }
        if (relevant.length >= 10) break;
      }
      if (relevant.length > 0) {
        parts.push(`Terminology glossary (must keep consistent): ${relevant.join('; ')}`);
      }
    }

    return parts.join(' | ').slice(0, 1100);
  }

  /**
   * Enforces exact glossary mappings on translated output when a source term appears in the input.
   */
  private applyGlossaryGuard(sourceText: string, translatedText: string): string {
    let out = translatedText;
    if (this.glossary.size === 0 || !out) return out;
    const lowerSrc = sourceText.toLowerCase();
    for (const [srcTerm, tgtTerm] of this.glossary.entries()) {
      if (!lowerSrc.includes(srcTerm.toLowerCase())) continue;
      // If the translation left the untranslated source term intact, replace with canonical target term
      if (srcTerm.length >= 3 && out.includes(srcTerm) && !out.includes(tgtTerm)) {
        out = out.split(srcTerm).join(tgtTerm);
      }
    }
    return out;
  }

  /**
   * Main entry point called by SemanticSegmenter on every L1 / L2 / L3 emission.
   */
  async handleSegmentEmission(ev: SemanticSegmentEmission): Promise<TranslationOutputEvent | null> {
    const targetLanguage = this.targetByChannel[ev.channel] || this.targetByChannel.A;
    const prevVer = this.latestVersionBySegment.get(ev.segmentId) ?? 0;
    if (ev.version < prevVer) {
      return null; // Reject stale version
    }
    this.latestVersionBySegment.set(ev.segmentId, ev.version);

    // L1: Unstable partial ASR — NEVER call translation provider; emit immediately in 'recognizing' state
    // (preserving any existing provisional translation if already present for this segment)
    if (ev.level === 1) {
      if (this.finalizedSegments.has(ev.segmentId)) return null;
      const cached = this.provisionalCacheBySegment.get(ev.segmentId);
      const out: TranslationOutputEvent = {
        segmentId: ev.segmentId,
        sequenceNumber: ev.sequenceNumber,
        version: ev.version,
        channel: ev.channel,
        speakerId: ev.speakerId,
        speakerLabel: ev.speakerLabel,
        sourceLanguage: ev.sourceLanguage,
        targetLanguage,
        sourceText: ev.sourceText,
        translatedText: cached?.translatedText || '',
        state: 'recognizing',
        isFinalized: false,
        isRevision: ev.isRevision,
        startMs: ev.startMs,
        endMs: ev.endMs,
        confidence: ev.confidence,
        provider: cached?.provider || 'asr-stream',
        latencyMs: 0,
        promotedFromCache: false,
        reason: ev.reason,
      };
      this.onOutput(out);
      return out;
    }

    // L2: Stabilized provisional clause — cancel any older in-flight provisional for this segment and translate
    if (ev.level === 2) {
      if (this.finalizedSegments.has(ev.segmentId)) return null;

      // Cancel older in-flight provisional request for the same segment
      const existingAbort = this.provisionalAbortBySegment.get(ev.segmentId);
      if (existingAbort) {
        existingAbort.abort();
        this.stats.provisionalAborts++;
      }
      const controller = new AbortController();
      this.provisionalAbortBySegment.set(ev.segmentId, controller);
      this.stats.provisionalRequests++;

      // Emit immediate 'translating' state transition so frontend reflects active translation cleanly
      this.onOutput({
        segmentId: ev.segmentId,
        sequenceNumber: ev.sequenceNumber,
        version: ev.version,
        channel: ev.channel,
        speakerId: ev.speakerId,
        speakerLabel: ev.speakerLabel,
        sourceLanguage: ev.sourceLanguage,
        targetLanguage,
        sourceText: ev.sourceText,
        translatedText: this.provisionalCacheBySegment.get(ev.segmentId)?.translatedText || '',
        state: 'translating',
        isFinalized: false,
        isRevision: ev.isRevision,
        startMs: ev.startMs,
        endMs: ev.endMs,
        confidence: ev.confidence,
        provider: 'pending',
        latencyMs: 0,
        promotedFromCache: false,
        reason: ev.reason,
      });

      const contextHint = this.buildContextHint(ev, targetLanguage);
      const started = Date.now();
      let resp: TranslationProviderResponse;
      try {
        resp = await this.provider({
          text: ev.sourceText,
          sourceLanguage: ev.sourceLanguage,
          targetLanguage,
          contextHint,
          isProvisional: true,
          signal: controller.signal,
        });
      } catch {
        this.stats.errors++;
        return null;
      } finally {
        if (this.provisionalAbortBySegment.get(ev.segmentId) === controller) {
          this.provisionalAbortBySegment.delete(ev.segmentId);
        }
      }

      // Discard if aborted, superseded by newer version, or segment already finalized
      if (
        controller.signal.aborted ||
        this.finalizedSegments.has(ev.segmentId) ||
        (this.latestVersionBySegment.get(ev.segmentId) ?? 0) > ev.version
      ) {
        this.stats.provisionalAborts++;
        return null;
      }

      if (!resp.ok || !resp.translatedText.trim()) {
        this.stats.errors++;
        return null;
      }

      const translatedText = this.applyGlossaryGuard(ev.sourceText, resp.translatedText.trim());
      this.provisionalCacheBySegment.set(ev.segmentId, {
        normSource: normalizeForCacheCompare(ev.sourceText),
        translatedText,
        provider: resp.provider,
        sourceLanguage: resp.detectedSourceLanguage || ev.sourceLanguage,
      });

      const out: TranslationOutputEvent = {
        segmentId: ev.segmentId,
        sequenceNumber: ev.sequenceNumber,
        version: ev.version,
        channel: ev.channel,
        speakerId: ev.speakerId,
        speakerLabel: ev.speakerLabel,
        sourceLanguage: resp.detectedSourceLanguage || ev.sourceLanguage,
        targetLanguage,
        sourceText: ev.sourceText,
        translatedText,
        state: 'translating',
        isFinalized: false,
        isRevision: ev.isRevision,
        startMs: ev.startMs,
        endMs: ev.endMs,
        confidence: ev.confidence,
        provider: resp.provider,
        latencyMs: resp.latencyMs || Date.now() - started,
        promotedFromCache: false,
        reason: ev.reason,
      };
      this.onOutput(out);
      return out;
    }

    // L3: Finalized sentence (or post-final CORRECTION)
    const isCorrection = ev.status === 'CORRECTION' || ev.reason === 'correction';
    if (!isCorrection && this.finalizedSegments.has(ev.segmentId)) {
      return null; // Already finalized; prevent duplicate finalization
    }

    // Abort any running provisional request for this segment
    const runningProv = this.provisionalAbortBySegment.get(ev.segmentId);
    if (runningProv) {
      runningProv.abort();
      this.provisionalAbortBySegment.delete(ev.segmentId);
      this.stats.provisionalAborts++;
    }

    if (!isCorrection) {
      this.finalizedSegments.add(ev.segmentId);
      this.inFlightFinals.add(ev.sequenceNumber);
    } else {
      this.stats.revisionsTranslated++;
    }

    // Check cache promotion: if stabilized L2 source matches final L3 source identically, promote immediately!
    const cached = !isCorrection ? this.provisionalCacheBySegment.get(ev.segmentId) : undefined;
    const normFinal = normalizeForCacheCompare(ev.sourceText);
    if (cached && cached.normSource === normFinal && cached.translatedText) {
      this.stats.cachePromotions++;
      this.provisionalCacheBySegment.delete(ev.segmentId);
      const out: TranslationOutputEvent = {
        segmentId: ev.segmentId,
        sequenceNumber: ev.sequenceNumber,
        version: ev.version,
        channel: ev.channel,
        speakerId: ev.speakerId,
        speakerLabel: ev.speakerLabel,
        sourceLanguage: cached.sourceLanguage || ev.sourceLanguage,
        targetLanguage,
        sourceText: ev.sourceText,
        translatedText: cached.translatedText,
        state: 'finalized',
        isFinalized: true,
        isRevision: false,
        startMs: ev.startMs,
        endMs: ev.endMs,
        confidence: ev.confidence,
        provider: `${cached.provider} (cache-promoted)`,
        latencyMs: 0,
        promotedFromCache: true,
        reason: ev.reason,
      };
      this.commitFinalInOrder(ev, out);
      return out;
    }

    // Notify UI that final translation is in progress if not already finalized
    if (!isCorrection) {
      this.onOutput({
        segmentId: ev.segmentId,
        sequenceNumber: ev.sequenceNumber,
        version: ev.version,
        channel: ev.channel,
        speakerId: ev.speakerId,
        speakerLabel: ev.speakerLabel,
        sourceLanguage: ev.sourceLanguage,
        targetLanguage,
        sourceText: ev.sourceText,
        translatedText: cached?.translatedText || '',
        state: 'translating',
        isFinalized: false,
        isRevision: false,
        startMs: ev.startMs,
        endMs: ev.endMs,
        confidence: ev.confidence,
        provider: 'pending',
        latencyMs: 0,
        promotedFromCache: false,
        reason: ev.reason,
      });
    }

    this.stats.finalRequests++;
    const contextHint = this.buildContextHint(ev, targetLanguage);
    const started = Date.now();
    let resp: TranslationProviderResponse;
    try {
      resp = await this.provider({
        text: ev.sourceText,
        sourceLanguage: ev.sourceLanguage,
        targetLanguage,
        contextHint,
        isProvisional: false,
      });
    } catch {
      this.stats.errors++;
      if (!isCorrection) this.inFlightFinals.delete(ev.sequenceNumber);
      this.drainPendingFinals();
      return null;
    }

    this.provisionalCacheBySegment.delete(ev.segmentId);

    const translatedText =
      resp.ok && resp.translatedText.trim()
        ? this.applyGlossaryGuard(ev.sourceText, resp.translatedText.trim())
        : cached?.translatedText || ev.sourceText;

    if (!resp.ok) this.stats.errors++;

    const out: TranslationOutputEvent = {
      segmentId: ev.segmentId,
      sequenceNumber: ev.sequenceNumber,
      version: ev.version,
      channel: ev.channel,
      speakerId: ev.speakerId,
      speakerLabel: ev.speakerLabel,
      sourceLanguage: resp.detectedSourceLanguage || ev.sourceLanguage,
      targetLanguage,
      sourceText: ev.sourceText,
      translatedText,
      state: 'finalized',
      isFinalized: true,
      isRevision: isCorrection,
      startMs: ev.startMs,
      endMs: ev.endMs,
      confidence: ev.confidence,
      provider: resp.provider || 'fallback',
      latencyMs: resp.latencyMs || Date.now() - started,
      promotedFromCache: false,
      reason: ev.reason,
    };

    if (isCorrection) {
      // Update existing history entry in place and emit immediately
      const histIdx = this.history.findIndex((h) => h.segmentId === ev.segmentId);
      if (histIdx >= 0) {
        this.history[histIdx] = {
          ...this.history[histIdx],
          sourceText: out.sourceText,
          translatedText: out.translatedText,
          sourceLanguage: out.sourceLanguage,
        };
      }
      this.onOutput(out);
      return out;
    }

    this.commitFinalInOrder(ev, out);
    return out;
  }

  /**
   * Ensures finalized segments commit strictly in ascending `sequenceNumber` order
   * so an earlier slow translation never lands out-of-order after a later fast one.
   */
  private commitFinalInOrder(ev: SemanticSegmentEmission, out: TranslationOutputEvent): void {
    this.inFlightFinals.delete(ev.sequenceNumber);
    this.pendingFinalCommits.set(ev.sequenceNumber, { emission: ev, output: out });
    this.drainPendingFinals();
  }

  private drainPendingFinals(): void {
    const earliestInFlight =
      this.inFlightFinals.size > 0 ? Math.min(...Array.from(this.inFlightFinals)) : Infinity;

    const readySeqs = Array.from(this.pendingFinalCommits.keys())
      .filter((seq) => seq < earliestInFlight)
      .sort((a, b) => a - b);

    if (this.pendingFinalCommits.size > readySeqs.length) {
      this.stats.outOfOrderBuffered++;
    }

    for (const seq of readySeqs) {
      const entry = this.pendingFinalCommits.get(seq);
      if (!entry) continue;
      this.pendingFinalCommits.delete(seq);
      this.pushToHistory(entry.output);
      this.onOutput(entry.output);
    }
  }

  private pushToHistory(out: TranslationOutputEvent): void {
    const existingIdx = this.history.findIndex((h) => h.segmentId === out.segmentId);
    const turn: ConversationTurnContext = {
      segmentId: out.segmentId,
      sequenceNumber: out.sequenceNumber,
      speakerId: out.speakerId,
      speakerLabel: out.speakerLabel,
      sourceLanguage: out.sourceLanguage,
      targetLanguage: out.targetLanguage,
      sourceText: out.sourceText,
      translatedText: out.translatedText,
      finalizedAtMs: Date.now(),
    };
    if (existingIdx >= 0) {
      this.history[existingIdx] = turn;
    } else {
      this.history.push(turn);
      if (this.history.length > Math.max(12, this.maxContextTurns * 3)) {
        this.history.shift();
      }
    }
  }

  /**
   * Cancels any active provisional requests (e.g. on session teardown).
   */
  dispose(): void {
    for (const ctrl of this.provisionalAbortBySegment.values()) {
      try {
        ctrl.abort();
      } catch {}
    }
    this.provisionalAbortBySegment.clear();
    this.provisionalCacheBySegment.clear();
    this.inFlightFinals.clear();
    this.drainPendingFinals();
  }
}
