/**
 * ONE EVOLUTION — Autonomous Observation & Safe Routing Policy Optimizer
 *
 * Confirmed policy:
 * - Automatically observes real production telemetry (error spikes, TTFT regressions,
 *   council revision rates, verified benchmark scores) and AUTOMATICALLY generates & applies
 *   safe routing weight and tier adjustments WITHOUT requiring manual admin approval.
 * - Strict Immutable Safety Guardrails:
 *     - NEVER modifies auth, 001/002 privacy isolation, API keys, paid-model locks,
 *       retry ceilings, or application code.
 *     - Every policy revision is versioned with triggering evidence and supports 1-click rollback.
 * - Open-weight fine-tuning honesty:
 *     - Reads real open-weight SFT/DPO distilled corpus metrics from local Token Refinery when present.
 *     - Never claims to retrain closed third-party API models via API tokens.
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  IMMUTABLE_CORE_INVARIANTS,
  type EvolutionPolicyVersion,
  type EvolutionRoutingWeights,
  type OneCoreTier,
} from './types.ts';
import { DEFAULT_EVOLUTION_WEIGHTS, OneCoreStore } from './store.ts';
import { OneModelPool } from './pool.ts';

function clamp(val: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(max, val)) * 1000) / 1000;
}

export interface EvolutionCycleResult {
  changed: boolean;
  policy: EvolutionPolicyVersion;
  observations: string[];
  modelsFlaggedForRetest: string[];
}

export interface OpenWeightDistillationStatus {
  supportedOnlyForOpenWeights: true;
  closedApiRetrainingBlocked: true;
  openWeightModelsRegistered: number;
  distilledSftSamples: number;
  distilledDpoSamples: number;
  loraReady: boolean;
  note: string;
}

export class OneEvolution {
  private lastCycleAt = 0;

  constructor(
    private readonly store: OneCoreStore,
    private readonly pool: OneModelPool,
  ) {}

  /**
   * Runs one deterministic observation + autonomous policy optimization cycle.
   * Safe to invoke periodically in background or on-demand by 001/002 governors.
   */
  runAutonomousCycle(opts?: { force?: boolean; actor?: string }): EvolutionCycleResult {
    const now = Date.now();
    if (!opts?.force && now - this.lastCycleAt < 30_000) {
      return {
        changed: false,
        policy: this.store.getActiveEvolutionPolicy(),
        observations: ['Skipped duplicate cycle inside 30s debounce window.'],
        modelsFlaggedForRetest: [],
      };
    }
    this.lastCycleAt = now;

    const actor = opts?.actor || 'one_evolution:auto';
    const currentPolicy = this.store.getActiveEvolutionPolicy();
    const models = this.pool.listModels();
    const recentTraces = this.store.listRequestTraces({ limit: 80 });
    const recentCouncil = this.store.listCouncilRuns(40);

    const observations: string[] = [];
    const modelsFlaggedForRetest: string[] = [];
    const tierActions: EvolutionPolicyVersion['tierActions'] = [];
    const nextWeights: EvolutionRoutingWeights = { ...currentPolicy.weights };

    // 1. Evaluate per-model live error rates and latency drift from real traces
    const tracesByModel = new Map<string, typeof recentTraces>();
    for (const tr of recentTraces) {
      const list = tracesByModel.get(tr.selectedModelId) || [];
      list.push(tr);
      tracesByModel.set(tr.selectedModelId, list);
    }

    for (const model of models) {
      const mTraces = tracesByModel.get(model.id) || [];
      if (mTraces.length >= 4) {
        const failCount = mTraces.filter((t) => !t.ok).length;
        const errRate = failCount / mTraces.length;
        const okTraces = mTraces.filter((t) => t.ok && t.ttftMs > 0);
        const avgTtft =
          okTraces.length > 0 ? okTraces.reduce((acc, t) => acc + t.ttftMs, 0) / okTraces.length : model.avgTtftMs;

        // Severe live failure -> auto-isolate to Tier C
        if (errRate >= 0.6 && model.tier !== 'C') {
          const reason = `Autonomous isolation: ${Math.round(errRate * 100)}% failure rate over last ${mTraces.length} real requests.`;
          this.store.setModelTier(model.id, 'C', reason, actor, reason);
          tierActions.push({ modelId: model.id, fromTier: model.tier, toTier: 'C', reason });
          observations.push(`${model.id}: high failure rate (${Math.round(errRate * 100)}%) -> Tier C`);
        }
        // Moderate degradation on Tier A -> demote to Tier B probation & flag for re-benchmark
        else if (errRate >= 0.3 && model.tier === 'A') {
          const reason = `Autonomous probation: ${Math.round(errRate * 100)}% error rate over ${mTraces.length} requests.`;
          this.store.setModelTier(model.id, 'B', reason, actor);
          tierActions.push({ modelId: model.id, fromTier: 'A', toTier: 'B', reason });
          modelsFlaggedForRetest.push(model.id);
          observations.push(`${model.id}: degraded reliability (${Math.round(errRate * 100)}%) -> Tier B`);
        }
        // High TTFT drift -> flag for retest
        else if (avgTtft > 6000 && model.tier === 'A') {
          modelsFlaggedForRetest.push(model.id);
          observations.push(`${model.id}: elevated TTFT (${Math.round(avgTtft)}ms) flagged for evaluation.`);
        }
      }

      // Auto-promote Tier B model to Tier A if its latest verified benchmark passed cleanly & recent error rate is low
      if (model.tier === 'B' && model.enabled && model.lastTestedAt) {
        const latestBench = this.store.listBenchmarkReports(model.id, 1)[0];
        const recentFailRate =
          mTraces.length > 0 ? mTraces.filter((t) => !t.ok).length / mTraces.length : latestBench?.errorRate ?? 1;
        if (
          latestBench &&
          latestBench.recommendedTier === 'A' &&
          latestBench.overallScore >= 72 &&
          recentFailRate <= 0.15
        ) {
          const reason = `Autonomous promotion: verified benchmark ${latestBench.overallScore}/100 and low error rate.`;
          this.store.setModelTier(model.id, 'A', reason, actor);
          tierActions.push({ modelId: model.id, fromTier: 'B', toTier: 'A', reason });
          observations.push(`${model.id}: verified score ${latestBench.overallScore}/100 -> promoted to Tier A`);
        }
      }
    }

    // 2. Adapt routing weights safely within deterministic bounds based on real fleet behavior
    const overallErrRate =
      recentTraces.length >= 6 ? recentTraces.filter((t) => !t.ok).length / recentTraces.length : 0;
    const councilRevisionRate =
      recentCouncil.length >= 4 ? recentCouncil.filter((c) => c.revised).length / recentCouncil.length : 0;
    const okLatencies = recentTraces.filter((t) => t.ok && t.ttftMs > 0).map((t) => t.ttftMs);
    const fleetAvgTtft =
      okLatencies.length >= 6 ? okLatencies.reduce((a, b) => a + b, 0) / okLatencies.length : 0;

    let weightsChanged = false;
    if (overallErrRate > 0.2) {
      const bumped = clamp(nextWeights.reliabilityWeight + 0.04, 0.15, 0.42);
      if (bumped !== nextWeights.reliabilityWeight) {
        nextWeights.reliabilityWeight = bumped;
        weightsChanged = true;
        observations.push(`Fleet error rate ${Math.round(overallErrRate * 100)}% -> increased reliability weight to ${bumped}.`);
      }
    }
    if (councilRevisionRate > 0.35) {
      const bumped = clamp(nextWeights.domainScoreWeight + 0.04, 0.4, 0.68);
      if (bumped !== nextWeights.domainScoreWeight) {
        nextWeights.domainScoreWeight = bumped;
        weightsChanged = true;
        observations.push(`Council revision rate ${Math.round(councilRevisionRate * 100)}% -> prioritized verified domain accuracy (${bumped}).`);
      }
    }
    if (fleetAvgTtft > 3500) {
      const bumped = clamp(nextWeights.latencyWeight + 0.03, 0.1, 0.3);
      if (bumped !== nextWeights.latencyWeight) {
        nextWeights.latencyWeight = bumped;
        weightsChanged = true;
        observations.push(`Fleet avg TTFT ${Math.round(fleetAvgTtft)}ms -> increased latency sensitivity to ${bumped}.`);
      }
    }

    // Enforce bounded normalization so weights stay sane & deterministic
    nextWeights.freeLocalBonus = clamp(nextWeights.freeLocalBonus, 4, 16);
    nextWeights.tierABonus = clamp(nextWeights.tierABonus, 6, 20);
    nextWeights.tierBPenalty = clamp(nextWeights.tierBPenalty, -20, -4);

    const changed = tierActions.length > 0 || weightsChanged;
    if (!changed) {
      return {
        changed: false,
        policy: currentPolicy,
        observations:
          observations.length > 0
            ? observations
            : ['All monitored models operating within nominal thresholds; routing policy unchanged.'],
        modelsFlaggedForRetest,
      };
    }

    const summaryParts: string[] = [];
    if (tierActions.length > 0) summaryParts.push(`${tierActions.length} tier update(s)`);
    if (weightsChanged) summaryParts.push('routing weights rebalanced');
    const summary = `Autonomous Evolution: ${summaryParts.join(', ')}`;
    const triggerEvidence = observations.join(' | ').slice(0, 480);

    const nextPolicy = this.store.saveAndActivateEvolutionPolicy({
      summary,
      triggerEvidence,
      weights: nextWeights,
      tierActions,
      autoApplied: true,
    });

    return {
      changed: true,
      policy: nextPolicy,
      observations,
      modelsFlaggedForRetest,
    };
  }

  rollbackToVersion(version: number): EvolutionPolicyVersion {
    const rolled = this.store.rollbackEvolutionPolicy(version);
    if (!rolled) {
      throw new Error(`Evolution policy version v${version} does not exist.`);
    }
    return rolled;
  }

  getActivePolicy(): EvolutionPolicyVersion {
    return this.store.getActiveEvolutionPolicy();
  }

  listPolicies(limit = 20): EvolutionPolicyVersion[] {
    return this.store.listEvolutionPolicies(limit);
  }

  getImmutableGuardrails(): typeof IMMUTABLE_CORE_INVARIANTS {
    return IMMUTABLE_CORE_INVARIANTS;
  }

  /**
   * Honest open-weight LoRA/QLoRA corpus readiness audit.
   * Reads real SFT/DPO sample counts from ONE's local Token Refinery SQLite DB if present.
   */
  getOpenWeightDistillationStatus(): OpenWeightDistillationStatus {
    const openWeightModelsRegistered = this.pool.listModels().filter((m) => m.isOpenWeight).length;
    let distilledSftSamples = 0;
    let distilledDpoSamples = 0;

    const refineryDbPath = path.resolve(process.cwd(), 'server_data', 'one_token_refinery.db');
    if (fs.existsSync(refineryDbPath)) {
      try {
        const db = new DatabaseSync(refineryDbPath, { readOnly: true });
        const rows = db
          .prepare("SELECT kind, COUNT(*) as c FROM refinery_distilled_corpus GROUP BY kind")
          .all() as Array<{ kind: string; c: number }>;
        for (const r of rows) {
          if (r.kind === 'sft') distilledSftSamples = Number(r.c || 0);
          if (r.kind === 'dpo') distilledDpoSamples = Number(r.c || 0);
        }
        db.close();
      } catch {}
    }

    const totalSamples = distilledSftSamples + distilledDpoSamples;
    const loraReady = openWeightModelsRegistered > 0 && totalSamples >= 200;

    return {
      supportedOnlyForOpenWeights: true,
      closedApiRetrainingBlocked: true,
      openWeightModelsRegistered,
      distilledSftSamples,
      distilledDpoSamples,
      loraReady,
      note: loraReady
        ? 'Open-weight LoRA/QLoRA dataset threshold met for local open-weight models.'
        : 'LoRA/QLoRA fine-tuning applies strictly to legal open-weight models (never closed API tokens); accumulating real verified SFT/DPO samples (>=200 required).',
    };
  }
}

export { DEFAULT_EVOLUTION_WEIGHTS };
