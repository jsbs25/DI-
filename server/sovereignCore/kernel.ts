/**
 * ONE SOVEREIGN INTELLIGENCE · Unified Autonomous Operating Kernel
 *
 * Orchestrates all 12 modular Sovereign Core engines over the persisted 15-event Event Bus:
 *  1. Cognitive Engine & Goal Understanding  7. Skill Intelligence Engine
 *  2. Autonomous DAG Planner                 8. Adaptive Model Intelligence Router
 *  3. Event-Driven Event Bus                 9. World Model Simulator
 *  4. Dynamic Agent Society                 10. Autonomous Research Engine
 *  5. Unified Long-Term MemoryService       11. Computer Intelligence Broker
 *  6. Security & Governance Engine          12. Self-Evaluation Engine & ONE Evolution Lab
 *
 * Supports:
 *  - Parallel DAG execution & dependency ordering
 *  - Pause / Checkpoint / Cross-Session Resumption
 *  - Deterministic fault detection, dynamic replanning & recovery
 *  - Independent multi-model / deterministic verification
 */
import type { DatabaseSync } from 'node:sqlite';
import { createSovereignCoreDb, getSharedSovereignCoreDb } from './db.ts';
import { SovereignEventBus } from './eventBus.ts';
import { SecurityGovernanceEngine } from './securityGovernance.ts';
import {
  CognitivePlannerEngine,
  type SovereignExecutionPlan,
  type SovereignPlanStep,
  type StructuredTaskReport,
} from './cognitivePlanner.ts';
import { DynamicAgentSociety } from './agentSociety.ts';
import { UnifiedMemoryService } from './memoryService.ts';
import { SkillIntelligenceEngine } from './skillIntelligence.ts';
import { ModelIntelligenceRouter } from './modelRouter.ts';
import { WorldModelEngine } from './worldModel.ts';
import { AutonomousResearchEngine } from './researchEngine.ts';
import { ComputerIntelligenceEngine } from './computerIntelligence.ts';
import { fetchAndExtract } from '../webFetcher.ts';
import { runSovereignAgentSubtask } from './agentExecutionBridge.ts';
import { OneEvolutionLab, SelfEvaluationEngine } from './evaluationAndEvolution.ts';
import {
  SOVEREIGN_CORE_VERSION,
  SOVEREIGN_MODULE_VERSIONS,
  type SovereignPrincipal,
  type SovereignTaskRecord,
} from './types.ts';

type SovereignEvidenceType = 'agent_output' | 'tool_output' | 'source_citation' | 'deterministic_check' | 'security_veto';

interface SovereignStepEvidence {
  summary: string;
  evidenceType: SovereignEvidenceType;
  verified: boolean;
  artifacts: string[];
  confidence?: number;
}

const MAX_REPLANS_PER_TASK = 2;

export interface RunGoalOptions {
  principal: SovereignPrincipal;
  sessionId: string;
  goal: string;
  idempotencyKey?: string;
  /** Pause after N steps to prove cross-session checkpoint/resume */
  pauseAfterSteps?: number;
  /** Optional simulated transient step failure for deterministic recovery testing */
  injectTransientFailureOnStep?: string;
  /** Optional live web search toggle (default false in offline/deterministic runs unless explicitly enabled) */
  enableLiveWeb?: boolean;
  /** Internal route mode: delegate research/analysis/architecture/development sub-goals to the real governed AgentExecutor. */
  agentExecutionMode?: 'agent' | 'deterministic';
  lang?: 'zh' | 'en';
  /** Runtime cancellation / graceful shutdown signal. */
  signal?: AbortSignal;
}

export interface RunGoalOutcome {
  task: SovereignTaskRecord;
  plan: SovereignExecutionPlan;
  report: StructuredTaskReport | null;
  paused: boolean;
  eventsCount: number;
  routingDecision: {
    primaryModelId: string;
    verifierModelId: string | null;
  };
}

export class OneSovereignKernel {
  public readonly version = SOVEREIGN_CORE_VERSION;
  public readonly moduleVersions = SOVEREIGN_MODULE_VERSIONS;
  public readonly db: DatabaseSync;
  public readonly eventBus: SovereignEventBus;
  public readonly governance: SecurityGovernanceEngine;
  public readonly planner: CognitivePlannerEngine;
  public readonly agentSociety: DynamicAgentSociety;
  public readonly memory: UnifiedMemoryService;
  public readonly skills: SkillIntelligenceEngine;
  public readonly modelRouter: ModelIntelligenceRouter;
  public readonly worldModel: WorldModelEngine;
  public readonly research: AutonomousResearchEngine;
  public readonly computer: ComputerIntelligenceEngine;
  public readonly evaluation: SelfEvaluationEngine;
  public readonly evolutionLab: OneEvolutionLab;

  constructor(opts?: { dbPath?: string; includeLegacyMemoryBridge?: boolean; hydrateOneAiModels?: boolean }) {
    this.db = opts?.dbPath ? createSovereignCoreDb(opts.dbPath) : getSharedSovereignCoreDb();
    this.eventBus = new SovereignEventBus(this.db);
    this.governance = new SecurityGovernanceEngine(this.db);
    this.planner = new CognitivePlannerEngine();
    this.agentSociety = new DynamicAgentSociety(4);
    this.memory = new UnifiedMemoryService(this.db, { includeLegacyBridge: opts?.includeLegacyMemoryBridge ?? true });
    this.skills = new SkillIntelligenceEngine(this.governance, this.db);
    this.modelRouter = new ModelIntelligenceRouter({ hydrateFromOneAiDb: opts?.hydrateOneAiModels ?? true });
    this.worldModel = new WorldModelEngine(this.db);
    this.research = new AutonomousResearchEngine(this.db);
    this.computer = new ComputerIntelligenceEngine(this.eventBus, this.governance, this.worldModel);
    this.evaluation = new SelfEvaluationEngine(this.modelRouter, this.db);
    this.evolutionLab = new OneEvolutionLab(this.eventBus, this.governance, this.db);
  }

  public getSystemOverview() {
    return {
      version: this.version,
      modules: this.moduleVersions,
      agentRegistry: this.agentSociety.getRegistrySnapshot(),
      modelCount: this.modelRouter.listModels().length,
      worldCalibration: this.worldModel.getCalibrationSummary(),
      emergencyStopped: this.governance.isHalted(),
    };
  }

  /**
   * Executes a goal end-to-end (or pauses cleanly at a checkpoint for cross-session resumption).
   */
  public async runGoal(opts: RunGoalOptions): Promise<RunGoalOutcome> {
    const created = this.eventBus.createTask({
      principal: opts.principal,
      sessionId: opts.sessionId,
      goal: opts.goal,
      idempotencyKey: opts.idempotencyKey,
    });
    let task = created.task;

    // An idempotent retry after a worker/process restart must resume the existing
    // durable task rather than trying to create a second plan over a running task.
    if (created.deduplicated) {
      if (task.status === 'completed' || task.status === 'cancelled') {
        const plan = task.planJson
          ? (JSON.parse(task.planJson) as SovereignExecutionPlan)
          : this.planner.generatePlan(this.planner.understandGoal({
              goal: task.goal,
              availableTools: [],
              availableSkills: [],
              recalledMemories: [],
            }));
        const report = task.reportJson ? (JSON.parse(task.reportJson) as StructuredTaskReport) : null;
        return {
          task,
          plan,
          report,
          paused: false,
          eventsCount: this.eventBus.getTaskEvents(task.taskId).length,
          routingDecision: { primaryModelId: 'cached', verifierModelId: null },
        };
      }
      if (task.planJson && ['running', 'recovering', 'paused', 'failed'].includes(task.status)) {
        return this.resumeTask({
          taskId: task.taskId,
          principal: opts.principal,
          newSessionId: opts.sessionId,
          enableLiveWeb: opts.enableLiveWeb,
          agentExecutionMode: opts.agentExecutionMode,
          lang: opts.lang,
          signal: opts.signal,
        });
      }
      if (task.status === 'waiting_approval') {
        throw new Error('This Sovereign task is waiting for an approval decision and cannot be silently restarted.');
      }
      if (task.status !== 'created' && task.status !== 'planning') {
        throw new Error(`Cannot safely resume idempotent Sovereign task in status ${task.status}.`);
      }
    }

    this.eventBus.transitionTask(task.taskId, 'planning');

    // 1. Recall long-term memories & inspect available tools/skills
    const recalledMemories = this.memory.retrieve({
      principal: opts.principal,
      query: opts.goal,
      limit: 6,
    });
    const publishedSkills = this.skills.searchPublishedSkills('').map((s) => s.slug);

    // 2. Goal Understanding + Event
    const understanding = this.planner.understandGoal({
      goal: opts.goal,
      availableTools: ['calculate_precision', 'world_clock', 'repo_analyze', 'file_read', 'mcp_catalog'],
      availableSkills: publishedSkills,
      recalledMemories,
    });

    this.eventBus.emit({
      taskId: task.taskId,
      sessionId: task.sessionId,
      ownerId: task.ownerId,
      type: 'GoalUnderstood',
      module: 'cognitivePlanner',
      payload: {
        coreObjective: understanding.coreObjective,
        complexity: understanding.complexity,
        riskLevel: understanding.riskLevel,
        domainTags: understanding.domainTags,
        capabilityGaps: understanding.detectedCapabilityGaps,
        recalledMemoryCount: recalledMemories.length,
      },
    });

    // 3. Adaptive Model Selection (complexity-tiered + independent verifier)
    const routing = this.modelRouter.route({
      complexity: understanding.complexity,
      requiredCapabilities: understanding.needsCodeWork ? ['coding', 'reasoning'] : ['reasoning'],
      maxCostPer1mUsd: 0,
    });

    // 4. Generate Dependency DAG Plan + Pre-execution World Model simulation
    const plan = this.planner.generatePlan(understanding);
    const workflowSim = this.worldModel.simulateAction({
      taskId: task.taskId,
      actionType: 'workflow_run',
      target: understanding.coreObjective,
      stepCount: plan.steps.length,
    });

    this.eventBus.transitionTask(task.taskId, 'running', {
      plan,
      checkpoint: {
        planVersion: plan.version,
        workflowPredictionId: workflowSim.predictionId,
        primaryModelId: routing.primary.modelId,
        candidateVerifierModelId: routing.independentVerifier?.modelId || null,
        executedStepIds: [],
      },
    });

    this.eventBus.emit({
      taskId: task.taskId,
      sessionId: task.sessionId,
      ownerId: task.ownerId,
      type: 'PlanGenerated',
      module: 'cognitivePlanner',
      payload: {
        planId: plan.planId,
        stepCount: plan.steps.length,
        primaryModelId: routing.primary.modelId,
        candidateVerifierModelId: routing.independentVerifier?.modelId || null,
        worldRiskScore: workflowSim.riskScore,
        isPrediction: workflowSim.isPrediction,
      },
    });

    // If capability gaps detected, propose governed candidate skill event
    for (const gap of understanding.detectedCapabilityGaps) {
      this.eventBus.emit({
        taskId: task.taskId,
        sessionId: task.sessionId,
        ownerId: task.ownerId,
        type: 'SkillProposed',
        module: 'skillIntelligence',
        payload: { slug: gap, reason: 'Detected capability gap during goal understanding' },
      });
    }

    return this.driveTaskExecution({
      taskId: task.taskId,
      principal: opts.principal,
      sessionId: opts.sessionId,
      pauseAfterSteps: opts.pauseAfterSteps,
      injectTransientFailureOnStep: opts.injectTransientFailureOnStep,
      enableLiveWeb: opts.enableLiveWeb,
      agentExecutionMode: opts.agentExecutionMode,
      lang: opts.lang,
      signal: opts.signal,
    });
  }

  /**
   * Resumes a paused, failed, or interrupted task in a brand-new session directly from persisted checkpoint!
   */
  public async resumeTask(input: {
    taskId: string;
    principal: SovereignPrincipal;
    newSessionId: string;
    enableLiveWeb?: boolean;
    agentExecutionMode?: 'agent' | 'deterministic';
    lang?: 'zh' | 'en';
    signal?: AbortSignal;
  }): Promise<RunGoalOutcome> {
    const task = this.eventBus.getTaskForOwner(input.taskId, input.principal.userId);
    if (!task) throw new Error('Task not found or cross-tenant access denied.');
    if (task.status === 'completed' || task.status === 'cancelled') {
      const plan = task.planJson ? (JSON.parse(task.planJson) as SovereignExecutionPlan) : this.planner.generatePlan(this.planner.understandGoal({ goal: task.goal, availableTools: [], availableSkills: [], recalledMemories: [] }));
      const report = task.reportJson ? (JSON.parse(task.reportJson) as StructuredTaskReport) : null;
      return {
        task,
        plan,
        report,
        paused: false,
        eventsCount: this.eventBus.getTaskEvents(task.taskId).length,
        routingDecision: { primaryModelId: 'cached', verifierModelId: null },
      };
    }

    const resumePlan = task.planJson ? (JSON.parse(task.planJson) as SovereignExecutionPlan) : null;
    if (!resumePlan) throw new Error('Task checkpoint has no persisted execution plan; refusing an unverifiable resume.');
    const durableReceipts = new Map<string, Record<string, unknown>>();
    for (const event of this.eventBus.getTaskEvents(task.taskId)) {
      if (event.type !== 'EvidenceCollected') continue;
      const stepId = String(event.payload.stepId || '');
      if (
        stepId &&
        event.payload.verified === true &&
        Array.isArray(event.payload.artifacts) &&
        event.payload.artifacts.length > 0
      ) {
        durableReceipts.set(stepId, event.payload);
      }
    }

    let changedCheckpoint = false;
    for (const step of resumePlan.steps) {
      const receipt = durableReceipts.get(step.stepId);
      if (receipt) {
        // The action may have completed just before the process stopped. Reconcile
        // its durable receipt even if the last plan checkpoint still says "pending".
        if (step.status !== 'completed') changedCheckpoint = true;
        step.status = 'completed';
        step.evidenceSummary = String(receipt.summary || 'Recovered from durable evidence receipt').slice(0, 260);
        step.error = undefined;
        continue;
      }
      // A completion marker without a durable receipt is not accepted. Re-run only
      // this step; downstream work remains blocked by its dependency graph.
      if (step.status === 'completed' || step.status === 'running' || step.status === 'failed') {
        step.status = 'pending';
        step.error = undefined;
        changedCheckpoint = true;
      }
    }
    if (changedCheckpoint) resumePlan.updatedAt = Date.now();

    this.eventBus.startRecovery(task.taskId, input.principal.userId, `Cross-session resume in session ${input.newSessionId}`);
    this.eventBus.transitionTask(task.taskId, 'running', { plan: resumePlan });

    return this.driveTaskExecution({
      taskId: task.taskId,
      principal: input.principal,
      sessionId: input.newSessionId,
      enableLiveWeb: input.enableLiveWeb,
      agentExecutionMode: input.agentExecutionMode,
      lang: input.lang,
      signal: input.signal,
    });
  }

  private async driveTaskExecution(input: {
    taskId: string;
    principal: SovereignPrincipal;
    sessionId: string;
    pauseAfterSteps?: number;
    injectTransientFailureOnStep?: string;
    enableLiveWeb?: boolean;
    agentExecutionMode?: 'agent' | 'deterministic';
    lang?: 'zh' | 'en';
    signal?: AbortSignal;
  }): Promise<RunGoalOutcome> {
    const startedAt = Date.now();
    let task = this.eventBus.getTask(input.taskId)!;
    let plan = JSON.parse(task.planJson || '{}') as SovereignExecutionPlan;
    const checkpoint = JSON.parse(task.checkpointJson || '{}') as {
      workflowPredictionId?: string;
      primaryModelId?: string;
      candidateVerifierModelId?: string | null;
      executedStepIds?: string[];
    };

    let stepsExecutedThisRun = 0;
    const riskNotes: string[] = [];
    let injectedFailureUsed = false;

    const stopFromSignal = (): RunGoalOutcome => {
      const current = this.eventBus.getTask(task.taskId) || task;
      if (input.signal?.reason === 'worker_shutdown' && !['cancelled', 'completed', 'failed'].includes(current.status)) {
        const receipts = new Map<string, Record<string, unknown>>();
        for (const event of this.eventBus.getTaskEvents(task.taskId)) {
          if (
            event.type === 'EvidenceCollected' &&
            event.payload.verified === true &&
            Array.isArray(event.payload.artifacts) &&
            event.payload.artifacts.length > 0
          ) {
            receipts.set(String(event.payload.stepId || ''), event.payload);
          }
        }
        for (const step of plan.steps) {
          if (step.status !== 'running') continue;
          const receipt = receipts.get(step.stepId);
          if (receipt) {
            step.status = 'completed';
            step.evidenceSummary = String(receipt.summary || 'Recovered from durable evidence receipt').slice(0, 260);
            step.error = undefined;
          } else {
            step.status = 'pending';
            step.error = undefined;
          }
        }
        const pausedTask = this.eventBus.transitionTask(task.taskId, 'paused', {
          plan,
          checkpoint: {
            ...checkpoint,
            executedStepIds: plan.steps.filter((step) => step.status === 'completed').map((step) => step.stepId),
          },
          stepsCompleted: plan.steps.filter((step) => step.status === 'completed').length,
          lastError: 'Worker shutdown; checkpoint saved for lease-based restart recovery.',
        });
        this.eventBus.emit({
          taskId: task.taskId,
          sessionId: input.sessionId,
          ownerId: task.ownerId,
          type: 'RecoveryStarted',
          module: 'kernel',
          payload: { reason: 'worker_shutdown', resumable: true },
        });
        return {
          task: pausedTask,
          plan,
          report: null,
          paused: true,
          eventsCount: this.eventBus.getTaskEvents(task.taskId).length,
          routingDecision: { primaryModelId: checkpoint.primaryModelId || 'unknown', verifierModelId: null },
        };
      }

      const cancelledTask = current.status === 'cancelled'
        ? current
        : this.eventBus.cancelTask(task.taskId, task.ownerId, 'Cancelled by the background runtime owner.');
      return {
        task: cancelledTask,
        plan,
        report: null,
        paused: false,
        eventsCount: this.eventBus.getTaskEvents(task.taskId).length,
        routingDecision: { primaryModelId: checkpoint.primaryModelId || 'unknown', verifierModelId: null },
      };
    };

    while (true) {
      if (input.signal?.aborted) return stopFromSignal();
      if (this.eventBus.isTaskTimedOut(task.taskId)) {
        task = this.eventBus.transitionTask(task.taskId, 'failed', { lastError: 'Task deadline exceeded' });
        this.eventBus.emit({
          taskId: task.taskId,
          sessionId: input.sessionId,
          ownerId: task.ownerId,
          type: 'TaskFailed',
          module: 'kernel',
          payload: { reason: 'Task deadline exceeded' },
        });
        break;
      }

      const runnable = this.planner.getRunnableSteps(plan);
      if (runnable.length === 0) break;

      if (input.pauseAfterSteps && stepsExecutedThisRun >= input.pauseAfterSteps) {
        task = this.eventBus.transitionTask(task.taskId, 'paused', {
          plan,
          checkpoint: {
            ...checkpoint,
            executedStepIds: plan.steps.filter((s) => s.status === 'completed').map((s) => s.stepId),
          },
          stepsCompleted: plan.steps.filter((s) => s.status === 'completed').length,
        });
        return {
          task,
          plan,
          report: null,
          paused: true,
          eventsCount: this.eventBus.getTaskEvents(task.taskId).length,
          routingDecision: {
            primaryModelId: checkpoint.primaryModelId || 'unknown',
            verifierModelId: null,
          },
        };
      }

      // Execute independent DAG frontier steps in parallel (bounded by scheduler cap)
      const batch = runnable.slice(0, 3);
      for (const step of batch) {
        step.status = 'running';
        step.attempts += 1;
      }

      const outcomes = await Promise.all(
        batch.map(async (step) => {
          const agent = this.agentSociety.spawnAgent({
            taskId: task.taskId,
            stepId: step.stepId,
            archetype: step.assignedArchetype,
          });
          this.eventBus.emit({
            taskId: task.taskId,
            sessionId: input.sessionId,
            ownerId: task.ownerId,
            type: 'AgentAssigned',
            module: 'agentSociety',
            payload: { agentId: agent.agentId, archetype: agent.archetype, stepId: step.stepId },
          });
          this.agentSociety.markRunning(agent.agentId);

          try {
            if (!injectedFailureUsed && input.injectTransientFailureOnStep === step.stepId) {
              injectedFailureUsed = true;
              throw new Error(`Simulated transient failure on ${step.stepId}`);
            }

            const evidence = await this.executeStepAction({
              taskId: task.taskId,
              sessionId: input.sessionId,
              principal: input.principal,
              step,
              plan,
              goal: task.goal,
              enableLiveWeb: input.enableLiveWeb,
              agentExecutionMode: input.agentExecutionMode,
              lang: input.lang,
              signal: input.signal,
            });
            if (!evidence.summary.trim() || !evidence.verified || evidence.artifacts.length === 0) {
              throw new Error(`Step did not produce independently checkable evidence: ${step.stepId}`);
            }

            const packet = this.agentSociety.submitEvidence({
              agentId: agent.agentId,
              claimKey: step.stepId,
              claim: evidence.summary,
              evidenceType: evidence.evidenceType,
              verified: evidence.verified,
              confidence: evidence.confidence ?? 0.9,
              artifacts: evidence.artifacts,
            });

            this.eventBus.emit({
              taskId: task.taskId,
              sessionId: input.sessionId,
              ownerId: task.ownerId,
              type: 'EvidenceCollected',
              module: 'agentSociety',
              payload: {
                packetId: packet.packetId,
                stepId: step.stepId,
                archetype: agent.archetype,
                evidenceType: packet.evidenceType,
                verified: packet.verified,
                confidence: packet.confidence,
                artifacts: packet.artifacts,
                summary: packet.claim.slice(0, 600),
              },
            });

            if (step.assignedArchetype === 'VerificationAgent') {
              const conflicts = this.agentSociety.resolveConflicts(task.taskId);
              this.eventBus.emit({
                taskId: task.taskId,
                sessionId: input.sessionId,
                ownerId: task.ownerId,
                type: 'ResultVerified',
                module: 'agentSociety',
                payload: {
                  verifierAgentId: agent.agentId,
                  verifierModelId: null,
                  verificationMode: 'deterministic_durable_receipt_audit',
                  conflictsResolved: conflicts.length,
                  evidenceCount: this.agentSociety.getTaskBlackboard(task.taskId).length,
                },
              });
            }

            this.agentSociety.terminateAgent(agent.agentId, false);
            return { step, ok: true as const, summary: evidence.summary };
          } catch (err: any) {
            this.agentSociety.terminateAgent(agent.agentId, true);
            return { step, ok: false as const, error: String(err?.message || 'Step failed') };
          }
        }),
      );

      if (input.signal?.aborted) return stopFromSignal();

      for (const out of outcomes) {
        if (out.ok) {
          out.step.status = 'completed';
          out.step.evidenceSummary = out.summary.slice(0, 260);
          stepsExecutedThisRun += 1;
        } else {
          out.step.status = 'failed';
          out.step.error = out.error;
          if (plan.replanCount < MAX_REPLANS_PER_TASK) {
            riskNotes.push(`Step ${out.step.stepId} failed (${out.error}); bounded retry scheduled.`);
            this.eventBus.emit({
              taskId: task.taskId,
              sessionId: input.sessionId,
              ownerId: task.ownerId,
              type: 'RecoveryStarted',
              module: 'cognitivePlanner',
              payload: {
                failedStepId: out.step.stepId,
                error: out.error,
                replanCount: plan.replanCount + 1,
                maxReplans: MAX_REPLANS_PER_TASK,
              },
            });
            plan = this.planner.replanAfterFailure(plan, out.step.stepId, out.error);
          } else {
            riskNotes.push(`Step ${out.step.stepId} failed (${out.error}); recovery budget exhausted after ${MAX_REPLANS_PER_TASK} replans.`);
          }
        }
      }

      // Persist durable checkpoint after every DAG wave
      task = this.eventBus.transitionTask(task.taskId, 'running', {
        plan,
        checkpoint: {
          ...checkpoint,
          executedStepIds: plan.steps.filter((s) => s.status === 'completed').map((s) => s.stepId),
        },
        stepsCompleted: plan.steps.filter((s) => s.status === 'completed').length,
      });
    }

    // Read proof from the durable event log, not only the in-memory agent blackboard.
    // This keeps the acceptance gate valid after a process restart or cross-session resume.
    const persistedEvents = this.eventBus.getTaskEvents(task.taskId);
    const evidenceEvents = persistedEvents.filter((event) => event.type === 'EvidenceCollected');
    const verifiedStepIds = new Set(
      evidenceEvents
        .filter((event) =>
          event.payload.verified === true &&
          Array.isArray(event.payload.artifacts) &&
          event.payload.artifacts.length > 0,
        )
        .map((event) => String(event.payload.stepId || '')),
    );
    const completedStepIds = plan.steps.filter((step) => step.status === 'completed').map((step) => step.stepId);
    const verifiedSteps = completedStepIds.filter((stepId) => verifiedStepIds.has(stepId)).length;
    const report = this.planner.buildStructuredReport({
      taskId: task.taskId,
      plan,
      evidenceCount: evidenceEvents.length,
      verifiedSteps,
      riskNotes,
      durationMs: Math.max(1, Date.now() - startedAt),
    });

    // Reconcile World Model prediction against real completion
    if (checkpoint.workflowPredictionId) {
      this.worldModel.reconcileActualOutcome({
        predictionId: checkpoint.workflowPredictionId,
        actualSucceeded: report.status === 'completed',
        observedEffects: [`Completed ${report.completedSteps}/${report.totalSteps} steps with ${report.evidenceCount} verified evidence packets`],
      });
    }

    // Record episodic memory of the completed task (strictly respecting owner & namespace boundary)
    if (input.principal.userId !== 'guest' && report.status === 'completed') {
      const mem = this.memory.store({
        principal: input.principal,
        plane: 'episodic',
        epistemicKind: 'fact',
        content: `Completed task "${plan.understanding.coreObjective}" (${report.completedSteps}/${report.totalSteps} steps verified).`,
        provenance: `task:${task.taskId}`,
        importance: 6,
      });
      this.eventBus.emit({
        taskId: task.taskId,
        sessionId: input.sessionId,
        ownerId: task.ownerId,
        type: 'MemoryUpdated',
        module: 'memoryService',
        payload: { memoryId: mem.memory.id, plane: mem.memory.plane, action: mem.action },
      });
    }

    const terminalStatus = report.status === 'completed' ? 'completed' : 'failed';
    task = this.eventBus.transitionTask(task.taskId, terminalStatus, {
      plan,
      report,
      stepsCompleted: report.completedSteps,
    });

    this.eventBus.emit({
      taskId: task.taskId,
      sessionId: input.sessionId,
      ownerId: task.ownerId,
      type: terminalStatus === 'completed' ? 'TaskCompleted' : 'TaskFailed',
      module: 'kernel',
      payload: { status: report.status, completedSteps: report.completedSteps, verifiedSteps: report.verifiedSteps },
    });

    return {
      task,
      plan,
      report,
      paused: false,
      eventsCount: this.eventBus.getTaskEvents(task.taskId).length,
      routingDecision: {
        primaryModelId: checkpoint.primaryModelId || 'unknown',
        verifierModelId: null,
      },
    };
  }

  private async executeStepAction(input: {
    taskId: string;
    sessionId: string;
    principal: SovereignPrincipal;
    step: SovereignPlanStep;
    plan: SovereignExecutionPlan;
    goal: string;
    enableLiveWeb?: boolean;
    agentExecutionMode?: 'agent' | 'deterministic';
    lang?: 'zh' | 'en';
    signal?: AbortSignal;
  }): Promise<SovereignStepEvidence> {
    if (
      input.agentExecutionMode === 'agent' &&
      ['ResearchAgent', 'AnalystAgent', 'ArchitectAgent', 'DeveloperAgent'].includes(input.step.assignedArchetype)
    ) {
      return runSovereignAgentSubtask({
        taskId: input.taskId,
        sessionId: input.sessionId,
        principal: input.principal,
        step: input.step,
        goal: input.goal,
        enableLiveWeb: input.enableLiveWeb,
        lang: input.lang,
        signal: input.signal,
        onEvent: (event) => {
          this.eventBus.emit({
            taskId: input.taskId,
            sessionId: input.sessionId,
            ownerId: input.principal.userId,
            type: event.status === 'started' ? 'ToolRequested' : 'ToolExecuted',
            module: 'agentSociety',
            payload: {
              stepId: input.step.stepId,
              agentStep: event.step,
              tool: event.tool || '',
              status: event.status,
              label: event.label || '',
            },
          });
        },
      }, {
        skillEngine: this.skills,
      });
    }

    if (input.step.assignedArchetype === 'ResearchAgent' || input.step.assignedArchetype === 'AnalystAgent') {
      const res = await this.research.runResearchCycle({
        taskId: input.taskId,
        ownerId: input.principal.userId,
        question: input.goal,
        enableLiveWeb: input.enableLiveWeb ?? false,
      });
      const sourceUrls = res.sources.slice(0, 3).map((source) => source.url);
      const pages = await Promise.allSettled(sourceUrls.map((url) => fetchAndExtract(url)));
      const verifiedPages = pages
        .filter((result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof fetchAndExtract>>> =>
          result.status === 'fulfilled' && String(result.value.content || '').trim().length >= 80,
        )
        .map((result) => result.value);
      if (verifiedPages.length === 0) {
        throw new Error(
          res.sources.length === 0
            ? 'Live research returned no traceable sources; the research step is unverified.'
            : 'Search results were found, but none could be fetched and independently inspected.',
        );
      }
      const artifacts = verifiedPages.map((page) => page.url);
      const summaries = verifiedPages.map((page) => `${page.title} (${page.wordCount ?? page.content.length} words)`);
      return {
        summary: `Inspected ${verifiedPages.length} live source page(s): ${summaries.join('; ')}.`,
        evidenceType: 'source_citation',
        verified: true,
        artifacts,
        confidence: 0.95,
      };
    }

    if (input.step.assignedArchetype === 'DataAgent') {
      const mathMatch = input.goal.match(/[\d.(][\d\s+\-*/%^().]+[\d)]/);
      const expr = mathMatch?.[0]?.trim();
      if (!expr) throw new Error('No explicit numeric expression was found; refusing to substitute a made-up calculation.');
      const out = await this.computer.execute({
        taskId: input.taskId,
        sessionId: input.sessionId,
        principal: input.principal,
        action: 'calculate_precision',
        target: expr,
        args: { expression: expr },
      });
      if (!out.ok || typeof out.output?.formatted !== 'string') {
        throw new Error(out.error || 'Deterministic calculation returned no usable receipt.');
      }
      return {
        summary: `Deterministic computation receipt: ${expr} = ${String(out.output.formatted)}.`,
        evidenceType: 'tool_output',
        verified: true,
        artifacts: [`computer:calculate_precision:${out.predictionId}`],
        confidence: 1,
      };
    }

    if (input.step.assignedArchetype === 'ArchitectAgent') {
      const out = await this.computer.execute({
        taskId: input.taskId,
        sessionId: input.sessionId,
        principal: input.principal,
        action: 'repo_analyze',
        target: 'server/sovereignCore',
      });
      if (!out.ok || !Array.isArray(out.output?.entries)) {
        throw new Error(out.error || 'Read-only repository inventory returned no entries.');
      }
      const entries = out.output.entries as Array<{ name?: string; kind?: string }>;
      const names = entries.slice(0, 20).map((entry) => String(entry.name || '')).filter(Boolean);
      if (names.length === 0) throw new Error('Read-only repository inventory was empty.');
      return {
        summary: `Read-only architecture inventory captured for server/sovereignCore: ${names.join(', ')}. This is an inventory receipt, not a completed code design or implementation.`,
        evidenceType: 'tool_output',
        verified: true,
        artifacts: names.map((name) => `repo-entry:server/sovereignCore/${name}`),
        confidence: 0.9,
      };
    }

    if (input.step.assignedArchetype === 'DeveloperAgent') {
      throw new Error(
        'Capability gap: the Sovereign Kernel does not yet have a governed code-write executor connected. Repository inspection is not code implementation.',
      );
    }

    if (input.step.assignedArchetype === 'ExecutionAgent') {
      const match = input.goal.match(/https?:\/\/[^\s<>"')\]]+/i);
      if (!match) {
        throw new Error(
          'Capability gap: this Sovereign executor can inspect an explicitly supplied public URL, but it is not connected to the live Mac/Chrome control bridge for arbitrary computer actions.',
        );
      }
      const page = await fetchAndExtract(match[0]);
      if (String(page.content || '').trim().length < 80) {
        throw new Error(`The target page was reachable but yielded insufficient extractable content: ${page.url}`);
      }
      return {
        summary: `Fetched and inspected ${page.title} from ${page.url} (${page.wordCount ?? page.content.length} words).`,
        evidenceType: 'source_citation',
        verified: true,
        artifacts: [page.url],
        confidence: 0.95,
      };
    }

    if (input.step.assignedArchetype === 'SecurityAgent') {
      const decision = this.governance.evaluatePolicy({
        principal: input.principal,
        action: 'security_audit_check',
        target: input.taskId,
        requiredTier: 'read',
        sideEffect: 'read',
        taskId: input.taskId,
      });
      if (!decision.allowed) throw new Error(decision.reason);
      return {
        summary: 'The Sentinel governance preflight allowed this read-only scoped operation. This receipt does not claim a full repository static-analysis or penetration audit.',
        evidenceType: 'tool_output',
        verified: true,
        artifacts: [`governance:read-only-preflight:${input.taskId}`],
        confidence: 1,
      };
    }

    if (input.step.assignedArchetype === 'VerificationAgent') {
      const completedPrerequisites = input.plan.steps.filter(
        (step) => step.stepId !== input.step.stepId && step.status === 'completed',
      );
      const durableEvidence = this.eventBus
        .getTaskEvents(input.taskId)
        .filter((event) => event.type === 'EvidenceCollected');
      const evidenceByStep = new Map<string, Record<string, unknown>>();
      for (const event of durableEvidence) {
        const stepId = String(event.payload.stepId || '');
        if (stepId) evidenceByStep.set(stepId, event.payload);
      }
      const missing = completedPrerequisites.filter((step) => {
        const receipt = evidenceByStep.get(step.stepId);
        return !receipt ||
          receipt.verified !== true ||
          !Array.isArray(receipt.artifacts) ||
          receipt.artifacts.length === 0;
      });
      if (completedPrerequisites.length === 0 || missing.length > 0) {
        throw new Error(
          missing.length > 0
            ? `Independent receipt audit failed; missing durable evidence for: ${missing.map((step) => step.stepId).join(', ')}.`
            : 'Independent receipt audit found no completed prerequisite actions to verify.',
        );
      }
      const artifacts = completedPrerequisites.map((step) => `verified-step:${step.stepId}`);
      return {
        summary: `Deterministic independent receipt audit passed: ${completedPrerequisites.length} completed prerequisite step(s) each have a persisted verified evidence event and at least one artifact. This verifier checks execution receipts; it does not claim a separate model-judge run.`,
        evidenceType: 'deterministic_check',
        verified: true,
        artifacts,
        confidence: 1,
      };
    }

    throw new Error(`No governed executor is registered for agent archetype ${input.step.assignedArchetype}.`);
  }
}

let sharedKernel: OneSovereignKernel | null = null;

export function getSharedSovereignKernel(): OneSovereignKernel {
  if (!sharedKernel) {
    sharedKernel = new OneSovereignKernel();
  }
  return sharedKernel;
}
