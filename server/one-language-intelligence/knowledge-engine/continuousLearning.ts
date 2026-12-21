/**
 * ONE-ULI Phase 5/8: Continuous Language Improvement System
 *
 * Implements the mandatory 12-stage safe learning governance pipeline:
 * 1. collect -> 2. clean -> 3. anonymize -> 4. review -> 5. classify_error ->
 * 6. build_sample -> 7. offline_eval -> 8. candidate_model -> 9. human_approval ->
 * 10. canary_verify -> 11. release -> 12. rollback
 *
 * Hard safety invariant:
 * - AI NEVER autonomously mutates production models or accumulates bloated prompts to fake learning.
 * - Private user data CANNOT enter without explicit verified consent in TranslationSecurityBoundary.
 * - Every release candidate must record fixed errors, improved dialects, regression check,
 *   test dataset ID, and measurable delta vs prior version.
 */
import crypto from 'node:crypto';
import type { ArabicDialectVariant } from '../types.ts';
import {
  redactSensitiveText,
  type TranslationSecurityBoundary,
} from '../security/securityBoundary.ts';

export type ImprovementErrorCategory =
  | 'asr_misrecognition'
  | 'dialect_mistranslation'
  | 'negation_polarity_error'
  | 'terminology_inconsistency'
  | 'coreference_or_context_loss'
  | 'homograph_ambiguity'
  | 'subtitle_flicker_instability'
  | 'other';

export type ImprovementItemStage =
  | 'collected'
  | 'cleaned'
  | 'anonymized'
  | 'reviewed'
  | 'sample_generated'
  | 'rejected';

export interface ImprovementSampleItem {
  id: string;
  stage: ImprovementItemStage;
  sourceText: string;
  previousOutput: string;
  correctedOutput: string;
  msaEquivalent?: string;
  sourceLanguage: string;
  targetLanguage: string;
  dialect: ArabicDialectVariant;
  errorCategory: ImprovementErrorCategory;
  provenance: string;
  license: string;
  reviewedBy?: string;
  createdAtIso: string;
}

export interface ModelReleaseCandidate {
  candidateId: string;
  baseModelVersion: string;
  targetModelVersion: string;
  status: 'offline_evaluated' | 'human_approved' | 'canary_verified' | 'released' | 'rolled_back';
  sampleIds: string[];
  fixedErrorCategories: ImprovementErrorCategory[];
  improvedDialects: ArabicDialectVariant[];
  potentialRegressionAreas: string[];
  benchmarkDatasetId: string;
  metricsBefore: { chrF: number; semanticFidelity: number; dialectAccuracy: number };
  metricsAfter: { chrF: number; semanticFidelity: number; dialectAccuracy: number };
  approvedBy?: string;
  approvedAtIso?: string;
  canaryPassRate?: number;
  releasedAtIso?: string;
  rolledBackAtIso?: string;
  rollbackReason?: string;
}

export class ContinuousLanguageImprovementPipeline {
  private readonly security: TranslationSecurityBoundary;
  private readonly items = new Map<string, ImprovementSampleItem>();
  private readonly candidates = new Map<string, ModelReleaseCandidate>();
  private activeReleasedVersion = 'one-uli-core-1.0.0';

  constructor(security: TranslationSecurityBoundary) {
    this.security = security;
  }

  /**
   * Stages 1–3: Collect, Clean, and PII-Anonymize (strictly gated by explicit user training consent!).
   */
  collectAuthorizedCorrection(opts: {
    userId: string;
    sessionId: string;
    sourceText: string;
    previousOutput: string;
    correctedOutput: string;
    msaEquivalent?: string;
    sourceLanguage: string;
    targetLanguage: string;
    dialect: ArabicDialectVariant;
    errorCategory: ImprovementErrorCategory;
    provenance: string;
    license: string;
  }): ImprovementSampleItem {
    // Hard consent gate — throws CONSENT_REQUIRED if user has not opted in
    this.security.assertTrainingAuthorized(opts.userId, opts.sessionId, opts.provenance);

    const cleanedSource = redactSensitiveText(opts.sourceText).replace(/\s+/g, ' ').trim();
    const cleanedPrev = redactSensitiveText(opts.previousOutput).replace(/\s+/g, ' ').trim();
    const cleanedCorr = redactSensitiveText(opts.correctedOutput).replace(/\s+/g, ' ').trim();

    const id = `imp_${crypto.randomBytes(5).toString('hex')}`;
    const item: ImprovementSampleItem = {
      id,
      stage: 'anonymized',
      sourceText: cleanedSource,
      previousOutput: cleanedPrev,
      correctedOutput: cleanedCorr,
      msaEquivalent: opts.msaEquivalent ? redactSensitiveText(opts.msaEquivalent).trim() : undefined,
      sourceLanguage: opts.sourceLanguage,
      targetLanguage: opts.targetLanguage,
      dialect: opts.dialect,
      errorCategory: opts.errorCategory,
      provenance: opts.provenance,
      license: opts.license,
      createdAtIso: new Date().toISOString(),
    };
    this.items.set(id, item);
    return item;
  }

  /**
   * Stages 4–6: Human review & structured training sample generation (LoRA / JSONL ready).
   */
  reviewAndGenerateSample(itemId: string, reviewerId: string, accept: boolean): {
    ok: boolean;
    trainingJsonlRow?: Record<string, unknown>;
    reason: string;
  } {
    const item = this.items.get(itemId);
    if (!item) return { ok: false, reason: 'Sample item not found.' };
    item.reviewedBy = reviewerId;
    if (!accept) {
      item.stage = 'rejected';
      return { ok: true, reason: `Item ${itemId} rejected by ${reviewerId}.` };
    }
    item.stage = 'sample_generated';
    return {
      ok: true,
      trainingJsonlRow: {
        id: item.id,
        source: item.sourceText,
        msa: item.msaEquivalent || null,
        target: item.correctedOutput,
        dialect: item.dialect,
        errorCategory: item.errorCategory,
        license: item.license,
        reviewedBy: reviewerId,
      },
      reason: `Item ${itemId} reviewed and converted to verifiable training sample.`,
    };
  }

  /**
   * Stages 7–8: Register offline-evaluated candidate model version with measurable before/after delta.
   */
  registerEvaluatedCandidate(opts: {
    targetModelVersion: string;
    sampleIds: string[];
    potentialRegressionAreas: string[];
    benchmarkDatasetId: string;
    metricsBefore: ModelReleaseCandidate['metricsBefore'];
    metricsAfter: ModelReleaseCandidate['metricsAfter'];
  }): ModelReleaseCandidate {
    const approvedItems = opts.sampleIds
      .map((id) => this.items.get(id))
      .filter((x): x is ImprovementSampleItem => Boolean(x && x.stage === 'sample_generated'));

    const fixedErrorCategories = Array.from(new Set(approvedItems.map((i) => i.errorCategory)));
    const improvedDialects = Array.from(new Set(approvedItems.map((i) => i.dialect)));

    const candidate: ModelReleaseCandidate = {
      candidateId: `cand_${crypto.randomBytes(4).toString('hex')}`,
      baseModelVersion: this.activeReleasedVersion,
      targetModelVersion: opts.targetModelVersion,
      status: 'offline_evaluated',
      sampleIds: approvedItems.map((i) => i.id),
      fixedErrorCategories,
      improvedDialects,
      potentialRegressionAreas: opts.potentialRegressionAreas,
      benchmarkDatasetId: opts.benchmarkDatasetId,
      metricsBefore: opts.metricsBefore,
      metricsAfter: opts.metricsAfter,
    };
    this.candidates.set(candidate.candidateId, candidate);
    return candidate;
  }

  /**
   * Stage 9: Mandatory human approval gate (blocks regression candidates).
   */
  approveCandidate(candidateId: string, approverId: string): { ok: boolean; reason: string } {
    const cand = this.candidates.get(candidateId);
    if (!cand) return { ok: false, reason: 'Candidate not found.' };
    if (cand.metricsAfter.semanticFidelity < cand.metricsBefore.semanticFidelity) {
      return {
        ok: false,
        reason: 'Blocked approval: candidate degraded semanticFidelity vs baseline.',
      };
    }
    cand.status = 'human_approved';
    cand.approvedBy = approverId;
    cand.approvedAtIso = new Date().toISOString();
    return { ok: true, reason: `Candidate ${cand.targetModelVersion} approved by ${approverId}.` };
  }

  /**
   * Stage 10–11: Canary verification and release.
   */
  verifyCanaryAndRelease(candidateId: string, canaryPassRate: number): { ok: boolean; reason: string } {
    const cand = this.candidates.get(candidateId);
    if (!cand) return { ok: false, reason: 'Candidate not found.' };
    if (cand.status !== 'human_approved') {
      return { ok: false, reason: 'Cannot run canary release before human approval.' };
    }
    cand.canaryPassRate = canaryPassRate;
    if (canaryPassRate < 0.95) {
      return { ok: false, reason: `Canary pass rate ${canaryPassRate} below 0.95 release gate.` };
    }
    cand.status = 'released';
    cand.releasedAtIso = new Date().toISOString();
    this.activeReleasedVersion = cand.targetModelVersion;
    return { ok: true, reason: `Released ${cand.targetModelVersion} (canary=${canaryPassRate}).` };
  }

  /**
   * Stage 12: Instant rollback to base version.
   */
  rollbackCandidate(candidateId: string, reason: string): { ok: boolean; activeVersion: string; reason: string } {
    const cand = this.candidates.get(candidateId);
    if (!cand) {
      return { ok: false, activeVersion: this.activeReleasedVersion, reason: 'Candidate not found.' };
    }
    cand.status = 'rolled_back';
    cand.rolledBackAtIso = new Date().toISOString();
    cand.rollbackReason = reason;
    this.activeReleasedVersion = cand.baseModelVersion;
    return {
      ok: true,
      activeVersion: this.activeReleasedVersion,
      reason: `Rolled back to ${this.activeReleasedVersion}: ${reason}`,
    };
  }

  getActiveModelVersion(): string {
    return this.activeReleasedVersion;
  }

  getStatusSummary() {
    return {
      activeReleasedVersion: this.activeReleasedVersion,
      totalItems: this.items.size,
      generatedSamples: Array.from(this.items.values()).filter((i) => i.stage === 'sample_generated').length,
      candidates: Array.from(this.candidates.values()),
    };
  }
}
