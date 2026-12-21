/**
 * ONE SOVEREIGN INTELLIGENCE · Phase 8 World Model Engine
 *
 * Pre-execution causal simulator for code modifications, file operations, production deployments,
 * and multi-step workflows.
 *
 * Core Invariants:
 *  - Every prediction explicitly carries `isPrediction: true` and `epistemicLabel: 'simulated_prediction'`.
 *  - Predictions MUST NEVER be reported as observed facts.
 *  - After real execution completes, `reconcileActualOutcome()` computes calibration error between
 *    predicted risk/state and observed ground truth to continuously improve risk accuracy.
 */
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSharedSovereignCoreDb } from './db.ts';
import { SOVEREIGN_MODULE_VERSIONS } from './types.ts';

export type WorldActionType =
  | 'code_modify'
  | 'file_write'
  | 'file_delete'
  | 'prod_deploy'
  | 'workflow_run'
  | 'browser_submit'
  | 'read_only';

export interface EnvironmentStateSnapshot {
  branch?: string;
  dirtyFiles?: number;
  testsPassing?: boolean;
  protectedDataTouched?: boolean;
  externalSideEffects?: boolean;
  activeTasksCount?: number;
  custom?: Record<string, unknown>;
}

export interface WorldSimulationResult {
  predictionId: string;
  isPrediction: true;
  epistemicLabel: 'simulated_prediction';
  actionType: WorldActionType;
  target: string;
  stateBefore: EnvironmentStateSnapshot;
  predictedStateAfter: EnvironmentStateSnapshot & { expectedOutcome: string };
  causalEffects: string[];
  riskScore: number; // 0.0 (safe) .. 1.0 (critical)
  uncertainty: number; // 0.0 (deterministic) .. 1.0 (highly uncertain)
  reversible: boolean;
  recommendedMitigations: string[];
  requiresHumanApproval: boolean;
  createdAt: number;
}

export interface WorldReconciliationResult {
  predictionId: string;
  predictedRisk: number;
  actualSucceeded: boolean;
  unexpectedSideEffects: string[];
  calibrationError: number;
  reconciledAt: number;
}

export class WorldModelEngine {
  public readonly version = SOVEREIGN_MODULE_VERSIONS.worldModel;
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = db || getSharedSovereignCoreDb();
  }

  public simulateAction(input: {
    taskId?: string;
    actionType: WorldActionType;
    target: string;
    stateBefore?: EnvironmentStateSnapshot;
    stepCount?: number;
  }): WorldSimulationResult {
    const stateBefore: EnvironmentStateSnapshot = {
      branch: 'main',
      dirtyFiles: 0,
      testsPassing: true,
      protectedDataTouched: false,
      externalSideEffects: false,
      activeTasksCount: 1,
      ...(input.stateBefore || {}),
    };

    const targetLower = String(input.target || '').toLowerCase();
    const touchesProtected =
      /(server_data|\.env|one_ai\.db|ai_memory\.db|auth|permission|sentinel|00001|00002)/i.test(targetLower);

    let riskScore = 0.08;
    let uncertainty = 0.12;
    let reversible = true;
    const causalEffects: string[] = [];
    const recommendedMitigations: string[] = [];

    switch (input.actionType) {
      case 'read_only':
        riskScore = 0.04;
        uncertainty = 0.08;
        reversible = true;
        causalEffects.push('No persistent state mutation expected.');
        break;
      case 'code_modify':
        riskScore = touchesProtected ? 0.72 : 0.34;
        uncertainty = 0.32;
        reversible = true;
        causalEffects.push(`Modifies source module "${input.target}"; may affect dependent imports or runtime behavior.`);
        recommendedMitigations.push('Work on isolated feature branch', 'Run full lint & regression tests before merge');
        break;
      case 'file_write':
        riskScore = touchesProtected ? 0.78 : 0.25;
        uncertainty = 0.22;
        reversible = true;
        causalEffects.push(`Creates or updates file "${input.target}" on disk.`);
        recommendedMitigations.push('Save rollback snapshot before overwrite');
        break;
      case 'file_delete':
        riskScore = touchesProtected ? 0.96 : 0.82;
        uncertainty = 0.28;
        reversible = false;
        causalEffects.push(`Irreversibly removes "${input.target}"; dependent references may fail.`);
        recommendedMitigations.push('Require explicit human approval', 'Create archive backup prior to deletion');
        break;
      case 'prod_deploy':
        riskScore = 0.91;
        uncertainty = 0.45;
        reversible = false;
        causalEffects.push('Replaces live production assets and restarts server process; affects all active users.');
        recommendedMitigations.push('Require Boss explicit approval', 'Verify staging build, lint, and healthcheck rollback plan');
        break;
      case 'browser_submit':
        riskScore = 0.74;
        uncertainty = 0.52;
        reversible = false;
        causalEffects.push(`Submits external payload to "${input.target}"; side effect outside local sandbox.`);
        recommendedMitigations.push('Require explicit human confirmation before submit');
        break;
      case 'workflow_run': {
        const steps = Math.max(1, input.stepCount || 3);
        riskScore = Math.min(0.85, 0.18 + steps * 0.06 + (touchesProtected ? 0.3 : 0));
        uncertainty = Math.min(0.85, 0.2 + steps * 0.05);
        reversible = !touchesProtected;
        causalEffects.push(`Multi-step DAG execution across ${steps} steps; compound failure probability scales with depth.`);
        recommendedMitigations.push('Checkpoint after every step on Event Bus', 'Verify critical outputs before downstream transition');
        break;
      }
    }

    if (touchesProtected) {
      causalEffects.push('Target touches protected user data, credentials, or security policy surface.');
      recommendedMitigations.push('Enforce strict tenant/001-002 isolation & Sentinel audit');
    }

    const requiresHumanApproval = riskScore >= 0.7 || !reversible;
    const predictedStateAfter = {
      ...stateBefore,
      dirtyFiles:
        input.actionType === 'code_modify' || input.actionType === 'file_write'
          ? (stateBefore.dirtyFiles || 0) + 1
          : stateBefore.dirtyFiles || 0,
      protectedDataTouched: Boolean(stateBefore.protectedDataTouched || touchesProtected),
      externalSideEffects: Boolean(
        stateBefore.externalSideEffects || input.actionType === 'prod_deploy' || input.actionType === 'browser_submit',
      ),
      expectedOutcome:
        riskScore >= 0.7
          ? `High-risk transition (${Math.round(riskScore * 100)}% risk); must obtain human approval prior to execution.`
          : `Controlled transition (${Math.round(riskScore * 100)}% risk, uncertainty ${Math.round(uncertainty * 100)}%).`,
    };

    const now = Date.now();
    const predictionId = `sov_wmp_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

    this.db
      .prepare(
        `INSERT INTO sov_world_predictions
          (prediction_id, task_id, action_type, target, state_before_json, predicted_after_json, risk_score, uncertainty, reversible, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        predictionId,
        input.taskId || null,
        input.actionType,
        input.target.slice(0, 260),
        JSON.stringify(stateBefore),
        JSON.stringify(predictedStateAfter),
        Number(riskScore.toFixed(3)),
        Number(uncertainty.toFixed(3)),
        reversible ? 1 : 0,
        now,
      );

    return {
      predictionId,
      isPrediction: true,
      epistemicLabel: 'simulated_prediction',
      actionType: input.actionType,
      target: input.target,
      stateBefore,
      predictedStateAfter,
      causalEffects,
      riskScore: Number(riskScore.toFixed(3)),
      uncertainty: Number(uncertainty.toFixed(3)),
      reversible,
      recommendedMitigations,
      requiresHumanApproval,
      createdAt: now,
    };
  }

  /**
   * Reconciles a pre-execution prediction against observed execution reality.
   */
  public reconcileActualOutcome(input: {
    predictionId: string;
    actualSucceeded: boolean;
    observedEffects: string[];
    unexpectedSideEffects?: string[];
  }): WorldReconciliationResult {
    const row = this.db
      .prepare('SELECT risk_score FROM sov_world_predictions WHERE prediction_id = ?')
      .get(input.predictionId) as { risk_score?: number } | undefined;
    if (!row) throw new Error(`World prediction not found: ${input.predictionId}`);

    const predictedRisk = Number(row.risk_score || 0);
    const unexpected = input.unexpectedSideEffects || [];
    const actualRiskSignal = !input.actualSucceeded ? 0.9 : unexpected.length > 0 ? 0.65 : 0.1;
    const calibrationError = Number(Math.abs(predictedRisk - actualRiskSignal).toFixed(3));
    const now = Date.now();

    this.db
      .prepare(
        `UPDATE sov_world_predictions
         SET actual_outcome_json = ?, calibration_error = ?, reconciled_at = ?
         WHERE prediction_id = ?`,
      )
      .run(
        JSON.stringify({
          actualSucceeded: input.actualSucceeded,
          observedEffects: input.observedEffects,
          unexpectedSideEffects: unexpected,
        }),
        calibrationError,
        now,
        input.predictionId,
      );

    return {
      predictionId: input.predictionId,
      predictedRisk,
      actualSucceeded: input.actualSucceeded,
      unexpectedSideEffects: unexpected,
      calibrationError,
      reconciledAt: now,
    };
  }

  public getCalibrationSummary(): { totalPredictions: number; reconciledCount: number; avgCalibrationError: number } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN reconciled_at IS NOT NULL THEN 1 ELSE 0 END) AS reconciled,
                AVG(calibration_error) AS avg_err
         FROM sov_world_predictions`,
      )
      .get() as Record<string, any> | undefined;
    return {
      totalPredictions: Number(row?.total || 0),
      reconciledCount: Number(row?.reconciled || 0),
      avgCalibrationError: Number(Number(row?.avg_err || 0).toFixed(3)),
    };
  }
}
