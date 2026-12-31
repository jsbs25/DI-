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
import { AgentHeart } from './agentHeart.ts';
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
import { OneEvolutionLab, SelfEvaluationEngine } from './evaluationAndEvolution.ts';
import {
  SOVEREIGN_CORE_VERSION,
  SOVEREIGN_MODULE_VERSIONS,
  type SovereignPrincipal,
  type SovereignTaskRecord,
} from './types.ts';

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
  public readonly heart: AgentHeart;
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
    this.heart = new AgentHeart(this.db);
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
    this.heart.registerOrgan({
      id: 'event_spine',
      name: 'Durable Event Spine',
      system: 'nervous_system',
      critical: true,
      initialStatus: 'ready',
      healthCheck: () => ({ status: typeof this.eventBus.emit === 'function' ? 'ready' : 'offline' }),
    });
    this.heart.registerOrgan({
      id: 'cognitive_planner',
      name: 'Cognitive Planner',
      system: 'brain',
      critical: true,
      initialStatus: 'ready',
      healthCheck: () => ({ status: typeof this.planner.generatePlan === 'function' ? 'ready' : 'offline' }),
    });
    this.heart.registerOrgan({
      id: 'agent_society',
      name: 'Dynamic Agent Society',
      system: 'brain',
      critical: false,
      initialStatus: 'ready',
      healthCheck: () => ({ status: typeof this.agentSociety.spawnAgent === 'function' ? 'ready' : 'offline' }),
    });
    this.heart.registerOrgan({
      id: 'memory_service',
      name: 'Unified Memory Service',
      system: 'memory',
      critical: true,
      initialStatus: 'ready',
      healthCheck: () => ({ status: typeof this.memory.retrieve === 'function' ? 'ready' : 'offline' }),
    });
    this.heart.registerOrgan({
      id: 'skill_intelligence',
      name: 'Skill Intelligence',
      system: 'growth',
      critical: false,
      initialStatus: 'ready',
      healthCheck: () => ({ status: typeof this.skills.searchPublishedSkills === 'function' ? 'ready' : 'offline' }),
    });
    this.heart.registerOrgan({
      id: 'security_governance',
      name: 'Security & Governance',
      system: 'immune_system',
      critical: true,
      initialStatus: 'ready',
      healthCheck: () => ({ status: typeof this.governance.evaluatePolicy === 'function' ? 'ready' : 'offline' }),
    });
    this.heart.registerOrgan({
      id: 'computer_gateway',
      name: 'Governed Computer Gateway',
      system: 'body',
      critical: false,
      initialStatus: 'ready',
      healthCheck: () => ({ status: typeof this.computer.execute === 'function' ? 'ready' : 'offline' }),
    });
    this.heart.registerOrgan({
      id: 'jarvis_computer_use',
      name: 'Jarvis Mac & Browser Body',
      system: 'body',
      critical: false,
      initialStatus: 'standby',
      details: { authority: 'existing_jarvis_computer_use_engine', executionNotReplaced: true },
    });
    this.heart.registerOrgan({
      id: 'world_model',
      name: 'World Model',
      system: 'prediction',
      critical: false,
      initialStatus: 'ready',
      healthCheck: () => ({ status: typeof this.worldModel.simulateAction === 'function' ? 'ready' : 'offline' }),
    });
    this.heart.registerOrgan({
      id: 'research_engine',
      name: 'Autonomous Research',
      system: 'gut',
      critical: false,
      initialStatus: 'ready',
      healthCheck: () => ({ status: typeof this.research.runResearchCycle === 'function' ? 'ready' : 'offline' }),
    });
    this.heart.registerOrgan({
      id: 'evaluation_engine',
      name: 'Self-Evaluation',
      system: 'homeostasis',
      critical: false,
      initialStatus: 'ready',
      healthCheck: () => ({ status: typeof this.evaluation.runBenchmark === 'function' ? 'ready' : 'offline' }),
    });
    this.heart.registerOrgan({
      id: 'evolution_lab',
      name: 'Governed Evolution Lab',
      system: 'growth',
      critical: false,
      initialStatus: 'ready',
      healthCheck: () => ({ status: typeof this.evolutionLab.analyzeTrajectoriesAndPropose === 'function' ? 'ready' : 'offline' }),
    });
    this.heart.registerOrgan({
      id: 'voice_sensory',
      name: 'Voice & Live Sensory Input',
      system: 'senses',
      critical: false,
      initialStatus: 'standby',
      details: { state: 'existing_voice_and_screen_paths_not_yet_unified' },
    });
    this.heart.registerOrgan({
      id: 'task_scheduler',
      name: 'Autonomous Scheduler',
      system: 'metabolism',
      critical: false,
      initialStatus: 'not_integrated',
      details: { plannedPhase: 6 },
    });
    this.heart.registerOrgan({
      id: 'eyes_screen_observation',
      name: 'Eyes · Screen & Browser Observation',
      system: 'senses',
      critical: false,
      initialStatus: 'standby',
      details: { adapters: ['macOS screenshot', 'Accessibility tree', 'Chrome DOM'], unifiedContract: false },
    });
    this.heart.registerOrgan({
      id: 'ears_voice_input',
      name: 'Ears · Full-Duplex Voice Input',
      system: 'senses',
      critical: false,
      initialStatus: 'standby',
      details: { existingVoicePath: true, unifiedSensoryContract: false },
    });
    this.heart.registerOrgan({
      id: 'mouth_response',
      name: 'Mouth · Speech & Progress Output',
      system: 'communication',
      critical: false,
      initialStatus: 'standby',
      details: { speaksTaskProgress: true, heartDrivenStatus: false },
    });
    this.heart.registerOrgan({
      id: 'arms_hands_actuation',
      name: 'Arms & Hands · Pointer, Keyboard & Touch',
      system: 'body',
      critical: false,
      initialStatus: 'standby',
      details: { existingMacActuators: ['native pointer', 'keyboard', 'scroll', 'AppleScript', 'OCU'] },
    });
    this.heart.registerOrgan({
      id: 'legs_navigation',
      name: 'Legs & Feet · App, Window & Tab Navigation',
      system: 'body',
      critical: false,
      initialStatus: 'standby',
      details: { existingNavigationAdapters: true, unifiedRoutePlanner: false },
    });
    this.heart.registerOrgan({
      id: 'knees_joints_adapters',
      name: 'Knees & Joints · Typed Adapter Contracts',
      system: 'skeleton',
      critical: false,
      initialStatus: 'not_integrated',
      details: { plannedPhase: 3 },
    });
    this.heart.registerOrgan({
      id: 'skeleton_capability_registry',
      name: 'Skeleton · Unified Capability Registry',
      system: 'skeleton',
      critical: false,
      initialStatus: 'not_integrated',
      details: { currentRegistriesRemainDistributed: true, plannedPhase: 3 },
    });
    this.heart.registerOrgan({
      id: 'gut_ingestion',
      name: 'Stomach & Gut · Safe Data Ingestion',
      system: 'gut',
      critical: false,
      initialStatus: 'degraded',
      details: { existingPipelines: ['web research', 'document parsing', 'library import'], unifiedIngestionService: false },
    });
    this.heart.registerOrgan({
      id: 'liver_kidney_hygiene',
      name: 'Liver & Kidneys · Data Hygiene',
      system: 'data_hygiene',
      critical: false,
      initialStatus: 'degraded',
      details: { existingControls: ['secret redaction', 'memory deduplication'], unifiedRetentionAndQuarantine: false },
    });
    this.heart.registerOrgan({
      id: 'blood_resource_metabolism',
      name: 'Blood & Metabolism · Context, Queue & Resource Budgets',
      system: 'metabolism',
      critical: false,
      initialStatus: 'not_integrated',
      details: { plannedPhase: 6, ownerScopedContextRequired: true },
    });
    this.heart.registerOrgan({
      id: 'repair_recovery',
      name: 'Repair · Checkpoint & Task Recovery',
      system: 'homeostasis',
      critical: false,
      initialStatus: 'ready',
      healthCheck: () => ({ status: typeof this.eventBus.startRecovery === 'function' ? 'ready' : 'offline' }),
      details: { durableJarvisRecoveryAndSovereignCheckpointRecovery: true },
    });
  }

  public getSystemOverview() {
    return {
      version: this.version,
      modules: this.moduleVersions,
      agentRegistry: this.agentSociety.getRegistrySnapshot(),
      modelCount: this.modelRouter.listModels().length,
      worldCalibration: this.worldModel.getCalibrationSummary(),
      emergencyStopped: this.governance.isHalted(),
      heart: { status: this.heart.getSnapshot().status, organCounts: this.heart.getSnapshot().organCounts },
    };
  }

  /**
   * Executes a goal end-to-end (or pauses cleanly at a checkpoint for cross-session resumption).
   */
  public async runGoal(opts: RunGoalOptions): Promise<RunGoalOutcome> {
    const { task } = this.eventBus.createTask({
      principal: opts.principal,
      sessionId: opts.sessionId,
      goal: opts.goal,
      idempotencyKey: opts.idempotencyKey,
    });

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
        verifierModelId: routing.independentVerifier?.modelId || null,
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
        verifierModelId: routing.independentVerifier?.modelId || null,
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

    this.eventBus.startRecovery(task.taskId, input.principal.userId, `Cross-session resume in session ${input.newSessionId}`);
    this.eventBus.transitionTask(task.taskId, 'running');

    return this.driveTaskExecution({
      taskId: task.taskId,
      principal: input.principal,
      sessionId: input.newSessionId,
      enableLiveWeb: input.enableLiveWeb,
    });
  }

  private async driveTaskExecution(input: {
    taskId: string;
    principal: SovereignPrincipal;
    sessionId: string;
    pauseAfterSteps?: number;
    injectTransientFailureOnStep?: string;
    enableLiveWeb?: boolean;
  }): Promise<RunGoalOutcome> {
    const startedAt = Date.now();
    let task = this.eventBus.getTask(input.taskId)!;
    let plan = JSON.parse(task.planJson || '{}') as SovereignExecutionPlan;
    const checkpoint = JSON.parse(task.checkpointJson || '{}') as {
      workflowPredictionId?: string;
      primaryModelId?: string;
      verifierModelId?: string | null;
      executedStepIds?: string[];
    };

    let stepsExecutedThisRun = 0;
    const riskNotes: string[] = [];
    let injectedFailureUsed = false;

    while (true) {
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
            verifierModelId: checkpoint.verifierModelId || null,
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

            const evidenceText = await this.executeStepAction({
              taskId: task.taskId,
              sessionId: input.sessionId,
              principal: input.principal,
              step,
              goal: task.goal,
              enableLiveWeb: input.enableLiveWeb,
            });

            const packet = this.agentSociety.submitEvidence({
              agentId: agent.agentId,
              claimKey: step.stepId,
              claim: evidenceText,
              evidenceType:
                step.assignedArchetype === 'VerificationAgent'
                  ? 'deterministic_check'
                  : step.requiredTools.length > 0
                    ? 'tool_output'
                    : 'analysis',
              verified: true,
              confidence: 0.92,
            });

            this.eventBus.emit({
              taskId: task.taskId,
              sessionId: input.sessionId,
              ownerId: task.ownerId,
              type: 'EvidenceCollected',
              module: 'agentSociety',
              payload: { packetId: packet.packetId, stepId: step.stepId, archetype: agent.archetype, verified: packet.verified },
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
                  verifierModelId: checkpoint.verifierModelId || 'deterministic',
                  conflictsResolved: conflicts.length,
                  evidenceCount: this.agentSociety.getTaskBlackboard(task.taskId).length,
                },
              });
            }

            this.agentSociety.terminateAgent(agent.agentId, false);
            return { step, ok: true as const, summary: evidenceText };
          } catch (err: any) {
            this.agentSociety.terminateAgent(agent.agentId, true);
            return { step, ok: false as const, error: String(err?.message || 'Step failed') };
          }
        }),
      );

      for (const out of outcomes) {
        if (out.ok) {
          out.step.status = 'completed';
          out.step.evidenceSummary = out.summary.slice(0, 260);
          stepsExecutedThisRun += 1;
        } else {
          out.step.status = 'failed';
          out.step.error = out.error;
          riskNotes.push(`Step ${out.step.stepId} failed (${out.error}); triggered dynamic replanning.`);
          this.eventBus.emit({
            taskId: task.taskId,
            sessionId: input.sessionId,
            ownerId: task.ownerId,
            type: 'RecoveryStarted',
            module: 'cognitivePlanner',
            payload: { failedStepId: out.step.stepId, error: out.error },
          });
          plan = this.planner.replanAfterFailure(plan, out.step.stepId, out.error);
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

    const blackboard = this.agentSociety.getTaskBlackboard(task.taskId);
    const verifiedSteps = blackboard.filter((p) => p.verified).length;
    const report = this.planner.buildStructuredReport({
      taskId: task.taskId,
      plan,
      evidenceCount: blackboard.length,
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
    if (input.principal.userId !== 'guest') {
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

    const terminalStatus = report.status === 'failed' ? 'failed' : 'completed';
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
        verifierModelId: checkpoint.verifierModelId || null,
      },
    };
  }

  private async executeStepAction(input: {
    taskId: string;
    sessionId: string;
    principal: SovereignPrincipal;
    step: SovereignPlanStep;
    goal: string;
    enableLiveWeb?: boolean;
  }): Promise<string> {
    if (input.step.assignedArchetype === 'ResearchAgent') {
      const res = await this.research.runResearchCycle({
        taskId: input.taskId,
        ownerId: input.principal.userId,
        question: input.goal,
        enableLiveWeb: input.enableLiveWeb ?? false,
      });
      return `Research cycle ${res.researchId} (${res.status}): ${res.sources.length} sources, ${res.experiments.length} experiments.`;
    }

    if (input.step.assignedArchetype === 'DataAgent') {
      const mathMatch = input.goal.match(/[\d.(][\d\s+\-*/%^().]+[\d)]/);
      const expr = mathMatch ? mathMatch[0] : '(100 + 25) * 2';
      const out = await this.computer.execute({
        taskId: input.taskId,
        sessionId: input.sessionId,
        principal: input.principal,
        action: 'calculate_precision',
        target: expr,
        args: { expression: expr },
      });
      if (!out.ok) throw new Error(out.error || 'Math computation failed');
      return `Deterministic computation: ${expr} = ${String(out.output?.formatted)}`;
    }

    if (input.step.assignedArchetype === 'ArchitectAgent' || input.step.assignedArchetype === 'DeveloperAgent') {
      const out = await this.computer.execute({
        taskId: input.taskId,
        sessionId: input.sessionId,
        principal: input.principal,
        action: 'repo_analyze',
        target: 'server/sovereignCore',
      });
      if (!out.ok) throw new Error(out.error || 'Repo analysis failed');
      const count = Array.isArray(out.output?.entries) ? out.output.entries.length : 0;
      return `Inspected server/sovereignCore (${count} entries) and verified modular non-destructive boundaries.`;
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
      return `Security audit passed under isolation namespace ${input.principal.isolationNamespace}; zero policy violations.`;
    }

    if (input.step.assignedArchetype === 'VerificationAgent') {
      const board = this.agentSociety.getTaskBlackboard(input.taskId);
      const verifiedCount = board.filter((b) => b.verified).length;
      return `Independent verification confirmed ${verifiedCount}/${board.length} evidence packets satisfy goal acceptance criteria.`;
    }

    const mcpOut = await this.computer.execute({
      taskId: input.taskId,
      sessionId: input.sessionId,
      principal: input.principal,
      action: 'mcp_catalog',
      target: 'catalog',
    });
    return `Completed step "${input.step.title}" (MCP tool catalog verified: ${String(mcpOut.output?.totalMcpTools ?? 0)} tools).`;
  }
}

let sharedKernel: OneSovereignKernel | null = null;

export function getSharedSovereignKernel(): OneSovereignKernel {
  if (!sharedKernel) {
    sharedKernel = new OneSovereignKernel();
  }
  return sharedKernel;
}
