/**
 * ONE SOVEREIGN INTELLIGENCE · Phase 3 Cognitive Engine, Goal Understanding & Autonomous DAG Planner
 *
 * Implements the full 14-step Goal-to-Execution cognitive cycle:
 *   1. True goal extraction           8. Risk assessment
 *   2. Constraints & acceptance       9. Cost & duration estimation
 *   3. Capability gap check          10. Executable dependency DAG plan
 *   4. Available tool audit          11. Execution & observation tracking
 *   5. Relevant memory inspection    12. Per-step verification criteria
 *   6. Research necessity decision   13. Dynamic replanning on step failure
 *   7. Parallel/dependent task split 14. Structured completion report
 */
import crypto from 'node:crypto';
import { SOVEREIGN_MODULE_VERSIONS, type UnifiedMemoryRecord } from './types.ts';

export type DynamicAgentArchetype =
  | 'ResearchAgent'
  | 'ArchitectAgent'
  | 'DeveloperAgent'
  | 'DataAgent'
  | 'AnalystAgent'
  | 'SecurityAgent'
  | 'QualityAgent'
  | 'ExecutionAgent'
  | 'VerificationAgent';

export interface GoalUnderstanding {
  rawGoal: string;
  coreObjective: string;
  domainTags: string[];
  constraints: string[];
  acceptanceCriteria: string[];
  needsResearch: boolean;
  needsCodeWork: boolean;
  needsDataAnalysis: boolean;
  needsSecurityAudit: boolean;
  needsBrowserOrComputerUse: boolean;
  complexity: 'simple' | 'standard' | 'complex';
  detectedCapabilityGaps: string[];
  riskLevel: 'low' | 'medium' | 'high';
  estimatedCostUsd: number;
  estimatedDurationSec: number;
}

export interface SovereignPlanStep {
  stepId: string;
  title: string;
  description: string;
  assignedArchetype: DynamicAgentArchetype;
  requiredCapabilities: string[];
  requiredTools: string[];
  dependsOn: string[];
  verificationCriterion: string;
  riskLevel: 'low' | 'medium' | 'high';
  estimatedDurationSec: number;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  attempts: number;
  evidenceSummary?: string;
  error?: string;
}

export interface SovereignExecutionPlan {
  planId: string;
  version: number;
  understanding: GoalUnderstanding;
  steps: SovereignPlanStep[];
  replanCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface StructuredTaskReport {
  taskId: string;
  goal: string;
  status: 'completed' | 'partial' | 'failed';
  summary: string;
  completedSteps: number;
  totalSteps: number;
  verifiedSteps: number;
  evidenceCount: number;
  capabilityGapsDetected: string[];
  riskNotes: string[];
  durationMs: number;
  generatedAt: number;
}

export class CognitivePlannerEngine {
  public readonly version = SOVEREIGN_MODULE_VERSIONS.cognitivePlanner;

  public understandGoal(input: {
    goal: string;
    availableTools: string[];
    availableSkills: string[];
    recalledMemories: UnifiedMemoryRecord[];
  }): GoalUnderstanding {
    const rawGoal = String(input.goal || '').trim();
    const lower = rawGoal.toLowerCase();

    const needsResearch =
      /(研究|调研|论文|搜索|查证|最新|对比|基准|源码|research|paper|benchmark|compare|investigate|latest|web)/i.test(
        rawGoal,
      );
    const needsCodeWork =
      /(代码|架构|实现|开发|重构|修复|测试|脚本|引擎|模块|接口|code|implement|architect|refactor|debug|build|api|typescript|python)/i.test(
        rawGoal,
      );
    const needsDataAnalysis =
      /(数据|统计|计算|指标|分析|报表|sql|csv|json|data|analytics|metrics|calculate|evaluate)/i.test(rawGoal);
    const needsSecurityAudit =
      /(安全|权限|隐私|隔离|漏洞|审计|沙箱|注入|security|permission|privacy|audit|sandbox|injection|isolation)/i.test(
        rawGoal,
      );
    const needsBrowserOrComputerUse =
      /(浏览器|网页|打开|点击|表单|部署|工作区|文件|browser|webpage|url|http|file|workspace|deploy)/i.test(rawGoal);

    const domainTags: string[] = [];
    if (needsResearch) domainTags.push('research');
    if (needsCodeWork) domainTags.push('engineering');
    if (needsDataAnalysis) domainTags.push('data');
    if (needsSecurityAudit) domainTags.push('security');
    if (needsBrowserOrComputerUse) domainTags.push('computer_use');
    if (domainTags.length === 0) domainTags.push('general');

    const constraints: string[] = [
      'Preserve existing user privacy and tenant/001-002 isolation boundaries',
      'Never fabricate tool outputs, citations, or test results',
      'Require explicit human approval before any destructive, external, or production deployment action',
    ];
    if (/不能|不得|禁止|不要|must not|never|without/i.test(rawGoal)) {
      constraints.push('Honor explicit negative constraints stated in user goal');
    }
    if (input.recalledMemories.length > 0) {
      constraints.push(`Align with ${input.recalledMemories.length} recalled long-term user/project memories`);
    }

    const acceptanceCriteria: string[] = [
      'All planned DAG steps either succeed with verifiable evidence or explicitly report failure cause',
      'A deterministic receipt audit checks every completed step against persisted execution evidence',
    ];
    if (needsCodeWork) acceptanceCriteria.push('Generated artifacts/code pass deterministic structural & test checks');
    if (needsResearch) acceptanceCriteria.push('Research findings retain traceable sources and distinguish facts from hypotheses');
    if (needsSecurityAudit) acceptanceCriteria.push('Zero unauthorized privilege escalation or privacy boundary violations');

    // Capability gap detection: check if goal requests specialized skill not present in tools or published skills
    const detectedCapabilityGaps: string[] = [];
    const skillPool = new Set([...input.availableTools, ...input.availableSkills].map((s) => s.toLowerCase()));
    const gapChecks: Array<{ re: RegExp; capability: string }> = [
      { re: /(csv|表格清洗|数据透视|csv_transform)/i, capability: 'skill_csv_profiler' },
      { re: /(pdf|合同提取|ocr_extract)/i, capability: 'skill_document_extractor' },
      { re: /(cron|定时巡检|scheduled_monitor)/i, capability: 'skill_schedule_monitor' },
      { re: /(回归测试生成|regression_gen)/i, capability: 'skill_regression_synthesizer' },
    ];
    for (const check of gapChecks) {
      if (check.re.test(lower) && !skillPool.has(check.capability)) {
        detectedCapabilityGaps.push(check.capability);
      }
    }

    const activeDomains = domainTags.length;
    const complexity: GoalUnderstanding['complexity'] =
      activeDomains >= 2 || rawGoal.length > 100 || needsCodeWork || needsSecurityAudit
        ? 'complex'
        : needsResearch || needsDataAnalysis || rawGoal.length > 36
          ? 'standard'
          : 'simple';

    const riskLevel: GoalUnderstanding['riskLevel'] =
      /(删除|部署|生产|转账|付款|覆盖|rm\s+-rf|deploy|delete|prod|payment|publish)/i.test(rawGoal)
        ? 'high'
        : needsCodeWork || needsBrowserOrComputerUse || needsSecurityAudit
          ? 'medium'
          : 'low';

    const estimatedDurationSec = complexity === 'complex' ? 45 : complexity === 'standard' ? 18 : 5;
    // Free-first multi-model pool target cost is $0.00 unless paid overflow is explicitly opted in
    const estimatedCostUsd = 0;

    return {
      rawGoal,
      coreObjective: rawGoal.split(/\n/)[0].trim().slice(0, 220),
      domainTags,
      constraints,
      acceptanceCriteria,
      needsResearch,
      needsCodeWork,
      needsDataAnalysis,
      needsSecurityAudit,
      needsBrowserOrComputerUse,
      complexity,
      detectedCapabilityGaps,
      riskLevel,
      estimatedCostUsd,
      estimatedDurationSec,
    };
  }

  public generatePlan(understanding: GoalUnderstanding): SovereignExecutionPlan {
    const steps: SovereignPlanStep[] = [];
    const parallelFoundationIds: string[] = [];

    if (understanding.needsResearch) {
      const id = 'step_research';
      parallelFoundationIds.push(id);
      steps.push({
        stepId: id,
        title: 'Gather grounded evidence & source comparison',
        description: `Investigate authoritative sources and compare existing implementations for: ${understanding.coreObjective}`,
        assignedArchetype: 'ResearchAgent',
        requiredCapabilities: ['web_search', 'evidence_synthesis'],
        requiredTools: ['web_search', 'search_earth_knowledge'],
        dependsOn: [],
        verificationCriterion: 'At least 1 traceable source or explicit gap report recorded',
        riskLevel: 'low',
        estimatedDurationSec: 12,
        status: 'pending',
        attempts: 0,
      });
    }

    if (understanding.needsDataAnalysis) {
      const id = 'step_data';
      parallelFoundationIds.push(id);
      steps.push({
        stepId: id,
        title: 'Run deterministic data & quantitative analysis',
        description: `Compute exact metrics and structured insights for: ${understanding.coreObjective}`,
        assignedArchetype: 'DataAgent',
        requiredCapabilities: ['data_transform', 'precision_math'],
        requiredTools: ['calculate_precision'],
        dependsOn: [],
        verificationCriterion: 'All quantitative values computed deterministically without estimation',
        riskLevel: 'low',
        estimatedDurationSec: 6,
        status: 'pending',
        attempts: 0,
      });
    }

    if (understanding.needsCodeWork) {
      const archId = 'step_architect';
      steps.push({
        stepId: archId,
        title: 'Inspect existing architecture and module boundaries',
        description: `Collect a read-only repository inventory and identify existing module boundaries for: ${understanding.coreObjective}`,
        assignedArchetype: 'ArchitectAgent',
        requiredCapabilities: ['architecture', 'repo_analysis'],
        requiredTools: ['search_earth_knowledge'],
        dependsOn: [...parallelFoundationIds],
        verificationCriterion: 'A real repository inventory receipt is captured; do not claim code design or implementation from directory inspection alone',
        riskLevel: 'low',
        estimatedDurationSec: 10,
        status: 'pending',
        attempts: 0,
      });

      const devId = 'step_develop';
      steps.push({
        stepId: devId,
        title: 'Implement scoped engineering deliverable',
        description: `Produce concrete implementation artifact or workspace patch for: ${understanding.coreObjective}`,
        assignedArchetype: 'DeveloperAgent',
        requiredCapabilities: ['workspace_code', 'repo_analysis'],
        requiredTools: ['workspace_read'],
        dependsOn: [archId],
        verificationCriterion: 'Zero placeholder code and complete interface conformance',
        riskLevel: 'medium',
        estimatedDurationSec: 15,
        status: 'pending',
        attempts: 0,
      });
    } else if (understanding.needsBrowserOrComputerUse) {
      steps.push({
        stepId: 'step_execute_env',
        title: 'Execute governed environment / computer action',
        description: `Run least-privilege computer or browser operation for: ${understanding.coreObjective}`,
        assignedArchetype: 'ExecutionAgent',
        requiredCapabilities: ['browser_read', 'workspace_read'],
        requiredTools: ['fetch_webpage'],
        dependsOn: [...parallelFoundationIds],
        verificationCriterion: 'Real tool execution recorded with observed state evidence',
        riskLevel: understanding.riskLevel,
        estimatedDurationSec: 10,
        status: 'pending',
        attempts: 0,
      });
    } else if (steps.length === 0) {
      steps.push({
        stepId: 'step_analyze',
        title: 'Synthesize structured analytical solution',
        description: `Analyze goal constraints and build actionable solution for: ${understanding.coreObjective}`,
        assignedArchetype: 'AnalystAgent',
        requiredCapabilities: ['evidence_synthesis'],
        requiredTools: ['search_earth_knowledge'],
        dependsOn: [],
        verificationCriterion: 'Addresses core objective with clear actionable deliverables',
        riskLevel: 'low',
        estimatedDurationSec: 6,
        status: 'pending',
        attempts: 0,
      });
    }

    const workStepIds = steps.map((s) => s.stepId);

    if (understanding.needsSecurityAudit || understanding.riskLevel === 'high') {
      steps.push({
        stepId: 'step_security',
        title: 'Run scoped Sentinel governance preflight',
        description: 'Evaluate the current task against Sentinel identity, emergency-stop, tenant isolation, prompt-injection, and permission policy gates.',
        assignedArchetype: 'SecurityAgent',
        requiredCapabilities: ['policy_audit', 'static_scan'],
        requiredTools: [],
        dependsOn: [...workStepIds],
        verificationCriterion: 'The requested scoped governance preflight is allowed; this is not a full repository static-analysis or penetration audit',
        riskLevel: 'low',
        estimatedDurationSec: 5,
        status: 'pending',
        attempts: 0,
      });
    }

    const preVerifyIds = steps.map((s) => s.stepId);
    steps.push({
      stepId: 'step_verify',
      title: 'Verify durable execution receipts',
      description: 'Independently inspect the persisted evidence events for every completed prerequisite step and reject missing or unverifiable receipts.',
      assignedArchetype: 'VerificationAgent',
      requiredCapabilities: ['independent_verification'],
      requiredTools: [],
      dependsOn: preVerifyIds,
      verificationCriterion: 'Every completed prerequisite has a persisted verified evidence event with at least one inspectable artifact',
      riskLevel: 'low',
      estimatedDurationSec: 5,
      status: 'pending',
      attempts: 0,
    });

    const now = Date.now();
    return {
      planId: `sov_pln_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      version: 1,
      understanding,
      steps,
      replanCount: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * Returns steps whose dependencies are all completed and which are currently pending (eligible for parallel execution).
   */
  public getRunnableSteps(plan: SovereignExecutionPlan): SovereignPlanStep[] {
    const completedIds = new Set(plan.steps.filter((s) => s.status === 'completed').map((s) => s.stepId));
    return plan.steps.filter(
      (s) => s.status === 'pending' && s.dependsOn.every((dep) => completedIds.has(dep)),
    );
  }

  /**
   * Dynamic replanning when a step fails: injects a scoped fallback recovery step instead of crashing the whole DAG.
   */
  public replanAfterFailure(
    plan: SovereignExecutionPlan,
    failedStepId: string,
    errorReason: string,
  ): SovereignExecutionPlan {
    const failed = plan.steps.find((s) => s.stepId === failedStepId);
    if (!failed) return plan;

    const recoveryStepId = `${failedStepId}_recovery_${plan.replanCount + 1}`;
    const recoveryStep: SovereignPlanStep = {
      stepId: recoveryStepId,
      title: `Bounded retry for ${failed.title}`,
      description: `Retry the same governed executor after failure (${errorReason.slice(0, 140)}); do not substitute an unrelated tool and claim success.`,
      assignedArchetype: failed.assignedArchetype,
      requiredCapabilities: [...failed.requiredCapabilities],
      requiredTools: [...failed.requiredTools],
      dependsOn: [...failed.dependsOn],
      verificationCriterion: 'The same executor must produce its own durable evidence receipt or the retry remains failed',
      riskLevel: failed.riskLevel,
      estimatedDurationSec: failed.estimatedDurationSec,
      status: 'pending',
      attempts: 0,
    };

    const updatedSteps = plan.steps.map((s) => {
      if (s.stepId === failedStepId) {
        return { ...s, status: 'skipped' as const, error: errorReason };
      }
      if (s.dependsOn.includes(failedStepId)) {
        return {
          ...s,
          dependsOn: s.dependsOn.map((d) => (d === failedStepId ? recoveryStepId : d)),
        };
      }
      return s;
    });

    const insertIdx = Math.max(0, updatedSteps.findIndex((s) => s.stepId === failedStepId) + 1);
    updatedSteps.splice(insertIdx, 0, recoveryStep);

    return {
      ...plan,
      version: plan.version + 1,
      replanCount: plan.replanCount + 1,
      steps: updatedSteps,
      updatedAt: Date.now(),
    };
  }

  public buildStructuredReport(input: {
    taskId: string;
    plan: SovereignExecutionPlan;
    evidenceCount: number;
    verifiedSteps: number;
    riskNotes: string[];
    durationMs: number;
  }): StructuredTaskReport {
    const completedSteps = input.plan.steps.filter((s) => s.status === 'completed').length;
    const failedSteps = input.plan.steps.filter((s) => s.status === 'failed').length;
    const totalSteps = input.plan.steps.length;
    const requiredSteps = input.plan.steps.filter((s) => s.status !== 'skipped').length;
    const everyRequiredStepCompleted = requiredSteps > 0 && failedSteps === 0 && completedSteps === requiredSteps;
    const everyCompletedStepVerified = input.verifiedSteps === completedSteps;
    const status: StructuredTaskReport['status'] =
      everyRequiredStepCompleted && everyCompletedStepVerified
        ? 'completed'
        : completedSteps > 0
          ? 'partial'
          : 'failed';

    const summary = `Goal "${input.plan.understanding.coreObjective}" finished with status=${status} (${completedSteps}/${totalSteps} steps completed, ${input.verifiedSteps} verified, ${input.evidenceCount} evidence packets, ${input.plan.replanCount} replans).`;

    return {
      taskId: input.taskId,
      goal: input.plan.understanding.rawGoal,
      status,
      summary,
      completedSteps,
      totalSteps,
      verifiedSteps: input.verifiedSteps,
      evidenceCount: input.evidenceCount,
      capabilityGapsDetected: input.plan.understanding.detectedCapabilityGaps,
      riskNotes: input.riskNotes,
      durationMs: input.durationMs,
      generatedAt: Date.now(),
    };
  }
}
