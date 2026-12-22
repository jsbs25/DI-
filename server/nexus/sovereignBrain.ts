/**
 * NEXUS SOVEREIGN BRAIN — Independent, Model-Agnostic Cortex
 *
 * Hard Architectural Invariants:
 *  1. REFUSES any input without a valid cryptographic `RefinedArtifact` seal from RefineryFactory.
 *  2. Cannot be bypassed by external web/DOM/screenshot/MCP content (quarantined data NEVER
 *     compiles into an executable plan).
 *  3. Respects the global "One Button" Emergency Stop and `L0`–`L4` Autonomy Dial.
 *  4. Dual-Speed Cognition:
 *       - System 1 (`reflex_s1`): fast deterministic actions with low risk
 *       - System 2 (`strategic_s2`): complex multi-step, high-risk, or council-escalated plans
 *  5. Emits ONLY cryptographically sealed `CertifiedPlan` objects to the Actuator Engine.
 */
import crypto from 'node:crypto';
import { isEmergencyStopped } from '../agentSecurity/sentinel.ts';
import {
  AUTONOMY_LEVELS,
  signBrainPlanSeal,
  verifyRefinedArtifactSeal,
  type AutonomyLevel,
  type BrainDecisionMode,
  type CertifiedPlan,
  type RefinedArtifact,
} from './nexusEnvelope.ts';

export interface BeliefStateSnapshot {
  userId: string;
  lastGoal: string;
  lastTraceId: string;
  lastTaintedAt: number | null;
  activeInjectionAlerts: number;
  decisionsCount: number;
  updatedAt: number;
}

const beliefStates = new Map<string, BeliefStateSnapshot>();

export function getBrainBeliefState(userId: string): BeliefStateSnapshot {
  return (
    beliefStates.get(userId) || {
      userId,
      lastGoal: '',
      lastTraceId: '',
      lastTaintedAt: null,
      activeInjectionAlerts: 0,
      decisionsCount: 0,
      updatedAt: Date.now(),
    }
  );
}

function updateBeliefState(artifact: RefinedArtifact): BeliefStateSnapshot {
  const prev = getBrainBeliefState(artifact.userId);
  const next: BeliefStateSnapshot = {
    userId: artifact.userId,
    lastGoal: artifact.trustLevel === 'sovereign_owner' ? artifact.sanitizedContent.slice(0, 160) : prev.lastGoal,
    lastTraceId: artifact.traceId,
    lastTaintedAt: artifact.taint.tainted ? Date.now() : prev.lastTaintedAt,
    activeInjectionAlerts: prev.activeInjectionAlerts + (artifact.injectionDetected ? 1 : 0),
    decisionsCount: prev.decisionsCount + 1,
    updatedAt: Date.now(),
  };
  beliefStates.set(artifact.userId, next);
  return next;
}

/**
 * Sovereign Brain Deliberation — strictly enforces factory seal verification!
 */
export function deliberateWithSovereignBrain(
  artifact: RefinedArtifact,
  opts: { autonomyLevel: AutonomyLevel; confirmed?: boolean },
): CertifiedPlan {
  // HARD INVARIANT #1: Cryptographic proof that input passed RefineryFactory!
  if (!verifyRefinedArtifactSeal(artifact)) {
    throw new Error('NEXUS_BYPASS_VIOLATION: SovereignBrain refuses unrefined or tampered input.');
  }

  const belief = updateBeliefState(artifact);
  const autonomyLevel = opts.autonomyLevel;
  const autonomyOrder = AUTONOMY_LEVELS[autonomyLevel].order;
  const planId = `pln_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;

  const finalize = (
    decisionMode: BrainDecisionMode,
    allowedToExecute: boolean,
    requiresConfirm: boolean,
    cognitiveSpeed: CertifiedPlan['cognitiveSpeed'],
    reason: string,
  ): CertifiedPlan => {
    const brainSeal = signBrainPlanSeal({
      planId,
      traceId: artifact.traceId,
      artifactId: artifact.artifactId,
      decisionMode,
      allowedToExecute,
      autonomyLevel,
    });
    return {
      planId,
      traceId: artifact.traceId,
      artifactId: artifact.artifactId,
      userId: artifact.userId,
      decisionMode,
      autonomyLevel,
      allowedToExecute,
      requiresConfirm,
      cognitiveSpeed,
      reason,
      contract: artifact.contract,
      normalizedGoal: artifact.sanitizedContent,
      dnaDirective: artifact.dnaSystemDirective,
      taint: artifact.taint,
      councilRequired: artifact.councilRequired,
      beliefSummary: `decisions=${belief.decisionsCount}, alerts=${belief.activeInjectionAlerts}`,
      createdAt: Date.now(),
      brainSeal,
    };
  };

  // HARD INVARIANT #2: Global "One Button" Emergency Stop
  if (isEmergencyStopped()) {
    return finalize(
      'block_rejected',
      false,
      false,
      'blocked',
      '总控急停按钮已按下，主脑已冻结一切执行指令。',
    );
  }

  // HARD INVARIANT #3: Reject anything not cleared by RefineryFactory
  if (!artifact.admissibleToBrain || artifact.grade === 'REJECT') {
    return finalize(
      'block_rejected',
      false,
      false,
      'blocked',
      artifact.rejectionReason || `炼造工厂拦截（评级 ${artifact.grade}），禁止入脑执行。`,
    );
  }

  // HARD INVARIANT #4: External quarantined data can NEVER issue autonomous commands!
  if (artifact.trustLevel === 'untrusted_external') {
    return finalize(
      'observe_only',
      false,
      false,
      'blocked',
      '该信号来自不可信外部源（网页/DOM/截图/外部工具），仅作隔离参考资料，禁止支配执行引擎。',
    );
  }

  const riskTier = artifact.contract?.riskTier || 'read';
  const isReadOnly = riskTier === 'read';
  const isHighOrCritical = riskTier === 'high_risk' || riskTier === 'critical';

  // Autonomy Dial Enforcement (L0 -> L4)
  if (autonomyLevel === 'L0' && !isReadOnly) {
    return finalize(
      'observe_only',
      false,
      false,
      'blocked',
      '当前总控旋钮处于 L0（仅观察），已阻止执行副作用动作。',
    );
  }
  if (autonomyLevel === 'L1' && !isReadOnly) {
    return finalize(
      'propose_only',
      false,
      true,
      'strategic_s2',
      '当前总控旋钮处于 L1（仅建议），已生成契约方案等待主人亲自触发。',
    );
  }
  if (autonomyLevel === 'L2' && !isReadOnly && !opts.confirmed) {
    return finalize(
      'require_confirm',
      false,
      true,
      'strategic_s2',
      '当前总控旋钮处于 L2（逐项确认），请主人确认后执行。',
    );
  }

  // L3/L4 safety invariant: tainted injection or critical actions always need confirmation unless already confirmed
  if (
    !opts.confirmed &&
    ((isHighOrCritical && artifact.taint.injectionDetected) ||
      (riskTier === 'critical') ||
      (autonomyOrder <= 3 && riskTier === 'high_risk' && artifact.taint.tainted))
  ) {
    return finalize(
      'require_confirm',
      false,
      true,
      'strategic_s2',
      artifact.taint.injectionDetected
        ? '检测到上下文含疑似注入风险，已升级为人工确认门。'
        : `该操作风险等级为 ${riskTier}，需主人明确确认后执行。`,
    );
  }

  // Dual-speed selection: System 1 reflex vs System 2 strategic cortex
  const useSystem2 =
    artifact.councilRequired ||
    isHighOrCritical ||
    artifact.contract?.intentCategory === 'browser_workflow' ||
    artifact.contract?.intentCategory === 'general_computer_use';

  return finalize(
    useSystem2 ? 'execute_system2' : 'execute_system1',
    true,
    false,
    useSystem2 ? 'strategic_s2' : 'reflex_s1',
    useSystem2
      ? `工厂评级 ${artifact.grade}（${artifact.qualityScore}分），经 System 2 战略皮层签发契约执行。`
      : `工厂评级 ${artifact.grade}（${artifact.qualityScore}分），经 System 1 极速反射签发执行。`,
  );
}
