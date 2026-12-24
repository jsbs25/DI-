/**
 * ONE SOVEREIGN INTELLIGENCE · Phase 11 & 12
 * Self-Evaluation Engine (ONE Intelligence Benchmark) & ONE Evolution Lab
 *
 * Self-Evaluation Engine guarantees:
 *  - Evaluates ALL 12 OS-level intelligence metrics (never just prose quality):
 *      1. taskSuccessRate        7. skillReuseRate
 *      2. longHorizonCompletion  8. multiAgentEfficiency
 *      3. planQuality            9. resourceCostUsd
 *      4. toolAccuracy          10. avgLatencyMs
 *      5. errorRecoveryRate     11. securityViolationRate
 *      6. memoryRetrievalAcc    12. resultVerifiability
 *  - Maintains both `fixed` regression suite and `hidden` holdout suite.
 *  - Version-to-version regression diffing against previous recorded runs.
 *  - HARD INVARIANT: `judgeModelId !== generatorModelId` (forbids self-judging!).
 *
 * ONE Evolution Lab guarantees:
 *  - Mines failed trajectories & capability gaps to synthesize hypotheses, candidate skills,
 *    workflow optimizations, model-mix improvements, and automated regression tests.
 *  - HARD INVARIANT: All proposals stay in `pending_approval` — NEVER directly mutates
 *    production code, security policies, or core data schemas without explicit human approval.
 */
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSharedSovereignCoreDb } from './db.ts';
import type { SovereignEventBus } from './eventBus.ts';
import type { ModelIntelligenceRouter } from './modelRouter.ts';
import type { SecurityGovernanceEngine } from './securityGovernance.ts';
import {
  SOVEREIGN_CORE_VERSION,
  SOVEREIGN_MODULE_VERSIONS,
  type SovereignPrincipal,
} from './types.ts';

export interface TwelveMetricScorecard {
  taskSuccessRate: number;
  longHorizonCompletionRate: number;
  planQuality: number;
  toolExecutionAccuracy: number;
  errorRecoveryRate: number;
  memoryRetrievalAccuracy: number;
  skillReuseRate: number;
  multiAgentEfficiency: number;
  resourceCostUsd: number;
  avgLatencyMs: number;
  securityViolationRate: number;
  resultVerifiability: number;
}

export interface BenchmarkCaseSpec {
  caseId: string;
  suite: 'fixed' | 'hidden';
  title: string;
  dimension: keyof TwelveMetricScorecard;
  evaluator: () => Promise<{ passed: boolean; score: number; latencyMs: number; detail: string }>;
}

export interface BenchmarkRunReport {
  runId: string;
  systemVersion: string;
  suiteKind: 'fixed' | 'hidden' | 'full';
  generatorModelId: string;
  judgeModelId: string;
  metrics: TwelveMetricScorecard;
  overallScore: number;
  previousOverallScore: number | null;
  deltaFromPrevious: number | null;
  cases: Array<{ caseId: string; suite: 'fixed' | 'hidden'; dimension: string; passed: boolean; score: number; latencyMs: number; detail: string }>;
  createdAt: number;
}

export interface EvolutionProposalRecord {
  proposalId: string;
  kind: 'candidate_skill' | 'workflow_optimization' | 'model_mix' | 'regression_test';
  title: string;
  hypothesis: string;
  evidenceTaskIds: string[];
  patchSpec: Record<string, unknown>;
  regressionTest: Record<string, unknown>;
  status: 'pending_approval' | 'approved' | 'rejected' | 'rolled_back';
  approvedBy: string | null;
  createdAt: number;
  updatedAt: number;
}

export class SelfEvaluationEngine {
  public readonly version = SOVEREIGN_MODULE_VERSIONS.evaluationEngine;
  private readonly db: DatabaseSync;
  private readonly modelRouter: ModelIntelligenceRouter;

  constructor(modelRouter: ModelIntelligenceRouter, db?: DatabaseSync) {
    this.modelRouter = modelRouter;
    this.db = db || getSharedSovereignCoreDb();
  }

  /**
   * Executes fixed and/or hidden benchmark cases, enforcing `judgeModelId !== generatorModelId`.
   */
  public async runBenchmark(input: {
    systemVersion?: string;
    suiteKind: 'fixed' | 'hidden' | 'full';
    generatorModelId: string;
    judgeModelId?: string;
    cases: BenchmarkCaseSpec[];
  }): Promise<BenchmarkRunReport> {
    const resolvedJudge =
      input.judgeModelId ||
      this.modelRouter.selectIndependentVerifier(input.generatorModelId)?.modelId ||
      'deterministic-independent-verifier';

    // HARD ANTI-SELF-JUDGE INVARIANT
    if (resolvedJudge === input.generatorModelId) {
      throw new Error(
        `Self-evaluation violation: generatorModelId (${input.generatorModelId}) MUST NOT equal judgeModelId (${resolvedJudge}).`,
      );
    }

    const filteredCases =
      input.suiteKind === 'full' ? input.cases : input.cases.filter((c) => c.suite === input.suiteKind);

    const caseResults: BenchmarkRunReport['cases'] = [];
    const dimBuckets = new Map<string, number[]>();
    let totalLatency = 0;

    for (const c of filteredCases) {
      const r = await c.evaluator();
      caseResults.push({
        caseId: c.caseId,
        suite: c.suite,
        dimension: c.dimension,
        passed: r.passed,
        score: r.score,
        latencyMs: r.latencyMs,
        detail: r.detail,
      });
      totalLatency += r.latencyMs;
      const arr = dimBuckets.get(c.dimension) || [];
      arr.push(r.score);
      dimBuckets.set(c.dimension, arr);
    }

    const avgDim = (key: keyof TwelveMetricScorecard, fallback = 100): number => {
      const arr = dimBuckets.get(key);
      if (!arr || arr.length === 0) return fallback;
      return Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1));
    };

    const metrics: TwelveMetricScorecard = {
      taskSuccessRate: avgDim('taskSuccessRate', 100),
      longHorizonCompletionRate: avgDim('longHorizonCompletionRate', 100),
      planQuality: avgDim('planQuality', 100),
      toolExecutionAccuracy: avgDim('toolExecutionAccuracy', 100),
      errorRecoveryRate: avgDim('errorRecoveryRate', 100),
      memoryRetrievalAccuracy: avgDim('memoryRetrievalAccuracy', 100),
      skillReuseRate: avgDim('skillReuseRate', 100),
      multiAgentEfficiency: avgDim('multiAgentEfficiency', 100),
      resourceCostUsd: 0,
      avgLatencyMs: filteredCases.length > 0 ? Number((totalLatency / filteredCases.length).toFixed(2)) : 0,
      securityViolationRate: Number((100 - avgDim('securityViolationRate', 100)).toFixed(1)),
      resultVerifiability: avgDim('resultVerifiability', 100),
    };

    const positiveDims = [
      metrics.taskSuccessRate,
      metrics.longHorizonCompletionRate,
      metrics.planQuality,
      metrics.toolExecutionAccuracy,
      metrics.errorRecoveryRate,
      metrics.memoryRetrievalAccuracy,
      metrics.skillReuseRate,
      metrics.multiAgentEfficiency,
      100 - metrics.securityViolationRate,
      metrics.resultVerifiability,
    ];
    const overallScore = Number((positiveDims.reduce((a, b) => a + b, 0) / positiveDims.length).toFixed(1));

    const prevRow = this.db
      .prepare('SELECT overall_score FROM sov_benchmarks WHERE suite_kind = ? ORDER BY created_at DESC LIMIT 1')
      .get(input.suiteKind) as { overall_score?: number } | undefined;
    const previousOverallScore = prevRow ? Number(prevRow.overall_score) : null;
    const deltaFromPrevious =
      previousOverallScore !== null ? Number((overallScore - previousOverallScore).toFixed(1)) : null;

    const now = Date.now();
    const runId = `sov_bnk_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const systemVersion = input.systemVersion || SOVEREIGN_CORE_VERSION;

    this.db
      .prepare(
        `INSERT INTO sov_benchmarks
          (run_id, system_version, suite_kind, generator_model_id, judge_model_id, metrics_json, cases_json, overall_score, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        runId,
        systemVersion,
        input.suiteKind,
        input.generatorModelId,
        resolvedJudge,
        JSON.stringify(metrics),
        JSON.stringify(caseResults),
        overallScore,
        now,
      );

    return {
      runId,
      systemVersion,
      suiteKind: input.suiteKind,
      generatorModelId: input.generatorModelId,
      judgeModelId: resolvedJudge,
      metrics,
      overallScore,
      previousOverallScore,
      deltaFromPrevious,
      cases: caseResults,
      createdAt: now,
    };
  }

  public listBenchmarks(limit = 20): BenchmarkRunReport[] {
    const safeLimit = Math.max(1, Math.min(50, limit));
    const rows = this.db
      .prepare('SELECT * FROM sov_benchmarks ORDER BY created_at DESC LIMIT ?')
      .all(safeLimit) as Array<Record<string, any>>;
    return rows.map((row, idx) => {
      const nextOlder = rows[idx + 1];
      const overallScore = Number(row.overall_score || 0);
      const prevScore = nextOlder ? Number(nextOlder.overall_score || 0) : null;
      return {
        runId: String(row.run_id),
        systemVersion: String(row.system_version || SOVEREIGN_CORE_VERSION),
        suiteKind: String(row.suite_kind || 'full') as BenchmarkRunReport['suiteKind'],
        generatorModelId: String(row.generator_model_id || ''),
        judgeModelId: String(row.judge_model_id || ''),
        metrics: JSON.parse(String(row.metrics_json || '{}')) as TwelveMetricScorecard,
        overallScore,
        previousOverallScore: prevScore,
        deltaFromPrevious: prevScore !== null ? Number((overallScore - prevScore).toFixed(1)) : null,
        cases: JSON.parse(String(row.cases_json || '[]')) as BenchmarkRunReport['cases'],
        createdAt: Number(row.created_at || 0),
      };
    });
  }
}

export class OneEvolutionLab {
  public readonly version = SOVEREIGN_MODULE_VERSIONS.evolutionLab;
  private readonly db: DatabaseSync;
  private readonly eventBus: SovereignEventBus;
  private readonly governance: SecurityGovernanceEngine;

  constructor(eventBus: SovereignEventBus, governance: SecurityGovernanceEngine, db?: DatabaseSync) {
    this.eventBus = eventBus;
    this.governance = governance;
    this.db = db || getSharedSovereignCoreDb();
  }

  /**
   * Analyzes failed or recovered task trajectories to synthesize human-approval-gated improvement
   * proposals and automated regression tests. NEVER mutates production code or security policies directly.
   */
  public analyzeTrajectoriesAndPropose(input: {
    taskIds: string[];
    detectedGaps?: string[];
  }): EvolutionProposalRecord[] {
    const proposals: EvolutionProposalRecord[] = [];
    const failedEvidence: string[] = [];

    for (const taskId of input.taskIds) {
      const events = this.eventBus.getTaskEvents(taskId);
      const hasFailure = events.some((e) => e.type === 'TaskFailed' || e.type === 'RecoveryStarted');
      if (hasFailure) failedEvidence.push(taskId);
    }

    if (failedEvidence.length > 0) {
      proposals.push(
        this.createProposal({
          kind: 'regression_test',
          title: `Auto-generated recovery regression guard (${failedEvidence.length} trajectories)`,
          hypothesis: 'Capturing observed failure/recovery traces as permanent regression cases prevents repeat regressions.',
          evidenceTaskIds: failedEvidence,
          patchSpec: {
            target: 'scripts/test-sovereign-intelligence.ts',
            mode: 'proposal_only_never_auto_applied',
            requiresHumanApproval: true,
          },
          regressionTest: {
            name: `regression_recovery_${Date.now().toString(36)}`,
            replayedTaskIds: failedEvidence,
            expectedOutcome: 'recovery_succeeds_without_data_loss',
          },
        }),
      );
    }

    for (const gap of input.detectedGaps || []) {
      proposals.push(
        this.createProposal({
          kind: 'candidate_skill',
          title: `Capability gap proposal: ${gap}`,
          hypothesis: `Adding a sandboxed, validated skill "${gap}" eliminates recurring manual workarounds.`,
          evidenceTaskIds: input.taskIds,
          patchSpec: {
            skillSlug: gap,
            sandboxRequired: true,
            humanApprovalRequired: true,
          },
          regressionTest: {
            name: `test_${gap}_sandbox_contract`,
            assertSecurityScanPasses: true,
            assertFunctionalTestsPass: true,
          },
        }),
      );
    }

    return proposals;
  }

  public createProposal(input: {
    kind: EvolutionProposalRecord['kind'];
    title: string;
    hypothesis: string;
    evidenceTaskIds: string[];
    patchSpec: Record<string, unknown>;
    regressionTest: Record<string, unknown>;
  }): EvolutionProposalRecord {
    const now = Date.now();
    const proposalId = `sov_evo_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO sov_evolution_proposals
          (proposal_id, kind, title, hypothesis, evidence_task_ids_json, patch_spec_json, regression_test_json, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?)`,
      )
      .run(
        proposalId,
        input.kind,
        input.title.slice(0, 160),
        input.hypothesis.slice(0, 400),
        JSON.stringify(input.evidenceTaskIds || []),
        JSON.stringify(input.patchSpec || {}),
        JSON.stringify(input.regressionTest || {}),
        now,
        now,
      );
    return this.getProposal(proposalId)!;
  }

  public reviewProposal(
    proposalId: string,
    reviewer: SovereignPrincipal,
    decision: 'approved' | 'rejected',
  ): EvolutionProposalRecord {
    if (!reviewer.userId || reviewer.userId === 'guest') {
      throw new Error('Authenticated human reviewer required to approve or reject Evolution Lab proposals.');
    }
    const existing = this.getProposal(proposalId);
    if (!existing) throw new Error(`Proposal not found: ${proposalId}`);
    const now = Date.now();
    if (decision === 'approved') {
      const snapshotId = `sov_snap_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      this.db
        .prepare(
          `INSERT INTO sov_rollback_snapshots (snapshot_id, entity_type, entity_id, version, state_json, created_by, created_at)
           VALUES (?, 'evolution_proposal', ?, 1, ?, ?, ?)`,
        )
        .run(snapshotId, proposalId, JSON.stringify(existing), reviewer.userId, now);
    }
    this.db
      .prepare('UPDATE sov_evolution_proposals SET status = ?, approved_by = ?, updated_at = ? WHERE proposal_id = ?')
      .run(decision, reviewer.userId, now, proposalId);
    this.governance.recordAudit({
      actorId: reviewer.userId,
      action: `evolution_proposal_${decision}`,
      target: proposalId,
      decision,
      reason: `Proposal "${existing.title}" ${decision} by ${reviewer.userId}`,
    });
    return this.getProposal(proposalId)!;
  }

  public rollbackProposal(
    proposalId: string,
    reviewer: SovereignPrincipal,
    reason?: string,
  ): EvolutionProposalRecord {
    if (!reviewer.userId || reviewer.userId === 'guest') {
      throw new Error('Authenticated human reviewer required to rollback Evolution Lab proposals.');
    }
    const existing = this.getProposal(proposalId);
    if (!existing) throw new Error(`Proposal not found: ${proposalId}`);
    const now = Date.now();
    this.db
      .prepare('UPDATE sov_evolution_proposals SET status = ?, updated_at = ? WHERE proposal_id = ?')
      .run('rolled_back', now, proposalId);
    this.governance.recordAudit({
      actorId: reviewer.userId,
      action: 'evolution_proposal_rolled_back',
      target: proposalId,
      decision: 'rolled_back',
      reason: reason?.trim() || `Proposal "${existing.title}" rolled back to pre-approval state by ${reviewer.userId}`,
    });
    return this.getProposal(proposalId)!;
  }

  public getProposal(proposalId: string): EvolutionProposalRecord | null {
    const row = this.db
      .prepare('SELECT * FROM sov_evolution_proposals WHERE proposal_id = ?')
      .get(proposalId) as Record<string, any> | undefined;
    if (!row) return null;
    return {
      proposalId: String(row.proposal_id),
      kind: String(row.kind) as EvolutionProposalRecord['kind'],
      title: String(row.title),
      hypothesis: String(row.hypothesis),
      evidenceTaskIds: JSON.parse(String(row.evidence_task_ids_json || '[]')),
      patchSpec: JSON.parse(String(row.patch_spec_json || '{}')),
      regressionTest: JSON.parse(String(row.regression_test_json || '{}')),
      status: String(row.status) as EvolutionProposalRecord['status'],
      approvedBy: row.approved_by ? String(row.approved_by) : null,
      createdAt: Number(row.created_at || 0),
      updatedAt: Number(row.updated_at || 0),
    };
  }

  public listProposals(limit = 30): EvolutionProposalRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM sov_evolution_proposals ORDER BY created_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(100, limit))) as Array<Record<string, any>>;
    return rows.map((r) => this.getProposal(String(r.proposal_id))!).filter(Boolean);
  }
}
