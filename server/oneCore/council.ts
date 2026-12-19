/**
 * ONE COUNCIL — Multi-Model Cross-Review Committee
 *
 * Confirmed policy:
 * - Automatically triggers dual-model cross-review BY DEFAULT on `coding`, `research`, and `reasoning`
 *   tasks whenever >= 2 distinct healthy models are available within free quota.
 * - Ordinary/lightweight chat bypasses ONE COUNCIL to protect free quotas and keep latency low.
 * - Models in ONE COUNCIL can critique and refine task answers ONLY; they have ZERO authority
 *   to alter permissions, keys, pool eligibility, or ONE CORE control rules.
 */

import crypto from 'node:crypto';
import {
  IMMUTABLE_CORE_INVARIANTS,
  type CouncilReviewRecord,
  type OneCoreDomain,
  type OneCoreModelProfile,
} from './types.ts';
import { OneCoreStore } from './store.ts';
import { OneGate } from './gate.ts';

export interface CouncilReviewInput {
  requestId: string;
  callerUserId: string;
  callerRole: 'user' | 'governor';
  domain: OneCoreDomain;
  userPrompt: string;
  systemInstruction?: string;
  primaryModel: OneCoreModelProfile;
  primaryOutput: string;
  reviewerCandidates: OneCoreModelProfile[];
  signal?: AbortSignal;
}

export interface CouncilReviewOutcome {
  triggered: boolean;
  finalContent: string;
  reviewerModelId?: string;
  approvedWithoutChange: boolean;
  severity: 'none' | 'minor' | 'major';
  issuesFound: string[];
  revised: boolean;
  extraLatencyMs: number;
  extraTokens: number;
}

export function shouldTriggerCouncilByDefault(
  domain: OneCoreDomain,
  complexity: 'simple' | 'standard' | 'complex',
  explicitOverride?: boolean,
): boolean {
  if (typeof explicitOverride === 'boolean') return explicitOverride;
  if (complexity === 'simple' && domain === 'speed_lightweight') return false;
  return (IMMUTABLE_CORE_INVARIANTS.COUNCIL_DEFAULT_DOMAINS as readonly string[]).includes(domain);
}

function parseCriticJson(raw: string): {
  approved: boolean;
  severity: 'none' | 'minor' | 'major';
  issues: string[];
  correctedAnswer?: string;
} | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const candidates = [s];
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.unshift(fenced[1].trim());
  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i !== -1 && j > i) candidates.push(s.slice(i, j + 1));

  for (const c of candidates) {
    try {
      const obj = JSON.parse(c);
      if (obj && typeof obj === 'object') {
        const sev = obj.severity === 'major' || obj.severity === 'minor' ? obj.severity : 'none';
        const issues = Array.isArray(obj.issues) ? obj.issues.map((x: unknown) => String(x).slice(0, 220)).filter(Boolean) : [];
        const approved = typeof obj.approved === 'boolean' ? obj.approved : sev === 'none' && issues.length === 0;
        const correctedAnswer =
          typeof obj.correctedAnswer === 'string' && obj.correctedAnswer.trim().length > 20
            ? obj.correctedAnswer.trim()
            : undefined;
        return { approved, severity: sev, issues, correctedAnswer };
      }
    } catch {}
  }
  return null;
}

export class OneCouncil {
  constructor(
    private readonly store: OneCoreStore,
    private readonly gate: OneGate,
  ) {}

  /**
   * Picks an independent reviewer model distinct from `primaryModel` (preferring a different
   * model/provider when available, never picking Tier C / disabled / circuit-open models).
   */
  pickReviewer(primaryModel: OneCoreModelProfile, candidates: OneCoreModelProfile[]): OneCoreModelProfile | null {
    const eligible = candidates.filter(
      (m) =>
        m.id !== primaryModel.id &&
        m.enabled &&
        m.tier !== 'C' &&
        !this.gate.isCircuitOpen(m.id).open,
    );
    if (eligible.length === 0) return null;
    // Prefer a different provider first for genuine cross-model diversity
    const diffProvider = eligible.find((m) => m.provider !== primaryModel.provider);
    return diffProvider || eligible[0];
  }

  async runCrossReview(input: CouncilReviewInput): Promise<CouncilReviewOutcome> {
    const reviewer = this.pickReviewer(input.primaryModel, input.reviewerCandidates);
    if (!reviewer) {
      return {
        triggered: false,
        finalContent: input.primaryOutput,
        approvedWithoutChange: true,
        severity: 'none',
        issuesFound: [],
        revised: false,
        extraLatencyMs: 0,
        extraTokens: 0,
      };
    }

    const reviewSystem =
      'You are an independent technical & factual reviewer in ONE COUNCIL. ' +
      'Audit the Draft Answer strictly for factual errors, fabricated citations, false premises, logical flaws, or code bugs/missing edge cases. ' +
      'Return ONLY a JSON object: {"approved": boolean, "severity": "none"|"minor"|"major", "issues": string[], "correctedAnswer": string}. ' +
      'If the draft is accurate and complete, set approved=true, severity="none", issues=[], correctedAnswer="". ' +
      'If you find real defects, set approved=false, list concise concrete issues, and provide the complete improved answer in correctedAnswer preserving the user language.';

    const reviewPrompt = [
      `Domain: ${input.domain}`,
      `User Request:\n${input.userPrompt.slice(0, 3500)}`,
      `Draft Answer (from primary specialist):\n${input.primaryOutput.slice(0, 5500)}`,
    ].join('\n\n');

    const startedAt = Date.now();
    const critiqueRes = await this.gate.invokeModel({
      requestId: `${input.requestId}_critic`,
      callerUserId: input.callerUserId,
      callerRole: input.callerRole,
      modelId: reviewer.id,
      domain: input.domain,
      taskLabel: `council_review:${input.domain}`,
      systemInstruction: reviewSystem,
      messages: [{ role: 'user', content: reviewPrompt }],
      responseMimeType: 'application/json',
      maxTokens: 2048,
      stream: false,
      timeoutMs: 25_000,
      signal: input.signal,
    });

    const extraLatencyMs = Math.max(1, Date.now() - startedAt);
    const extraTokens = critiqueRes.tokensIn + critiqueRes.tokensOut;

    if (!critiqueRes.ok) {
      // Reviewer failure degrades safely to primary verified output without losing the user's answer
      return {
        triggered: true,
        finalContent: input.primaryOutput,
        reviewerModelId: reviewer.id,
        approvedWithoutChange: true,
        severity: 'none',
        issuesFound: [`Reviewer unavailable (${critiqueRes.errorCode || 'error'}); retained primary answer.`],
        revised: false,
        extraLatencyMs,
        extraTokens,
      };
    }

    const parsed = parseCriticJson(critiqueRes.content);
    const approved = parsed ? parsed.approved && parsed.severity === 'none' : true;
    const severity = parsed?.severity || 'none';
    const issuesFound = parsed?.issues || [];
    const revised = Boolean(!approved && parsed?.correctedAnswer);
    const finalContent = revised && parsed?.correctedAnswer ? parsed.correctedAnswer : input.primaryOutput;

    const record: CouncilReviewRecord = {
      id: `cncl_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      requestId: input.requestId,
      callerUserId: input.callerUserId,
      domain: input.domain,
      primaryModelId: input.primaryModel.id,
      reviewerModelId: reviewer.id,
      approvedWithoutChange: approved,
      severity,
      issuesFound,
      revised,
      extraLatencyMs,
      extraTokens,
      createdAt: new Date().toISOString(),
    };
    this.store.recordCouncilRun(record);

    // Real feedback loop: if reviewer caught a major defect, slightly reflect that in primary model's domain score
    if (!approved && severity === 'major') {
      const prevScore = this.store.getDomainScore(input.primaryModel.id, input.domain);
      if (prevScore) {
        this.store.upsertDomainScore({
          modelId: input.primaryModel.id,
          domain: input.domain,
          score: Math.max(25, prevScore.score - 6),
          ttftMs: prevScore.avgTtftMs,
          latencyMs: prevScore.avgLatencyMs,
          errorRate: Math.min(1, prevScore.errorRate + 0.05),
          incrementVerified: false,
        });
      }
    }

    return {
      triggered: true,
      finalContent,
      reviewerModelId: reviewer.id,
      approvedWithoutChange: approved,
      severity,
      issuesFound,
      revised,
      extraLatencyMs,
      extraTokens,
    };
  }
}
