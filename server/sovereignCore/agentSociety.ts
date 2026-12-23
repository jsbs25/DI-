/**
 * ONE SOVEREIGN INTELLIGENCE · Phase 4 Dynamic Agent Society
 *
 * Preserves 100% of existing 7-role `server/agentOrchestrator/roles.ts` definitions while
 * introducing capability-scoped dynamic agents:
 *   ResearchAgent, ArchitectAgent, DeveloperAgent, DataAgent, AnalystAgent,
 *   SecurityAgent, QualityAgent, ExecutionAgent, VerificationAgent.
 *
 * Implements:
 *  - Agent Registry & Capability Registry
 *  - Explicit Agent Lifecycle (`registered` -> `assigned` -> `running` -> `evidence_submitted` -> `terminated`)
 *  - Shared Task Blackboard & Structured Evidence Exchange (zero useless conversational chatter)
 *  - Deterministic Conflict Resolution (Security veto > Verified deterministic tool evidence > Independent verifier)
 *  - Resource Scheduler with concurrency caps & clean termination
 */
import crypto from 'node:crypto';
import type { PermissionTier } from '../agentSecurity/permissions.ts';
import { listOrchRoles, type OrchRoleId } from '../agentOrchestrator/roles.ts';
import type { DynamicAgentArchetype } from './cognitivePlanner.ts';
import { SOVEREIGN_MODULE_VERSIONS } from './types.ts';

export type AgentLifecycleState = 'registered' | 'assigned' | 'running' | 'evidence_submitted' | 'terminated' | 'failed';

export interface AgentCapabilityDescriptor {
  archetype: DynamicAgentArchetype;
  legacyRoleBridge: OrchRoleId;
  capabilities: string[];
  defaultTools: string[];
  maxTier: PermissionTier;
  canVetoSafety: boolean;
}

export interface DynamicAgentInstance {
  agentId: string;
  taskId: string;
  stepId: string;
  archetype: DynamicAgentArchetype;
  legacyRoleBridge: OrchRoleId;
  capabilities: string[];
  allowedTools: string[];
  maxTier: PermissionTier;
  state: AgentLifecycleState;
  contributionScore: number;
  createdAt: number;
  terminatedAt: number | null;
}

export interface EvidencePacket {
  packetId: string;
  taskId: string;
  stepId: string;
  agentId: string;
  archetype: DynamicAgentArchetype;
  claimKey: string;
  claim: string;
  evidenceType: 'agent_output' | 'tool_output' | 'source_citation' | 'deterministic_check' | 'analysis' | 'security_veto';
  verified: boolean;
  confidence: number;
  artifacts: string[];
  createdAt: number;
}

export interface ConflictResolutionOutcome {
  claimKey: string;
  resolved: boolean;
  winningPacketId: string;
  winningArchetype: DynamicAgentArchetype;
  reason: string;
  rejectedPacketIds: string[];
}

const ARCHETYPE_CATALOG: Record<DynamicAgentArchetype, AgentCapabilityDescriptor> = {
  ResearchAgent: {
    archetype: 'ResearchAgent',
    legacyRoleBridge: 'researcher',
    capabilities: ['web_search', 'paper_analysis', 'evidence_synthesis'],
    defaultTools: ['web_search', 'fetch_webpage', 'search_earth_knowledge'],
    maxTier: 'read',
    canVetoSafety: false,
  },
  ArchitectAgent: {
    archetype: 'ArchitectAgent',
    legacyRoleBridge: 'developer',
    capabilities: ['architecture', 'repo_analysis', 'interface_design'],
    defaultTools: ['search_earth_knowledge', 'workspace_read'],
    maxTier: 'read',
    canVetoSafety: false,
  },
  DeveloperAgent: {
    archetype: 'DeveloperAgent',
    legacyRoleBridge: 'developer',
    capabilities: ['workspace_code', 'repo_analysis', 'refactoring'],
    defaultTools: ['workspace_read', 'workspace_write'],
    maxTier: 'dev',
    canVetoSafety: false,
  },
  DataAgent: {
    archetype: 'DataAgent',
    legacyRoleBridge: 'ops',
    capabilities: ['data_transform', 'precision_math', 'metrics'],
    defaultTools: ['calculate_precision'],
    maxTier: 'read',
    canVetoSafety: false,
  },
  AnalystAgent: {
    archetype: 'AnalystAgent',
    legacyRoleBridge: 'master',
    capabilities: ['evidence_synthesis', 'planning', 'tradeoff_analysis'],
    defaultTools: ['search_earth_knowledge'],
    maxTier: 'read',
    canVetoSafety: false,
  },
  SecurityAgent: {
    archetype: 'SecurityAgent',
    legacyRoleBridge: 'security',
    capabilities: ['policy_audit', 'static_scan', 'injection_check', 'privacy_audit'],
    defaultTools: ['search_earth_knowledge'],
    maxTier: 'read',
    canVetoSafety: true,
  },
  QualityAgent: {
    archetype: 'QualityAgent',
    legacyRoleBridge: 'tester',
    capabilities: ['test_execution', 'benchmarking', 'regression_check'],
    defaultTools: ['workspace_read'],
    maxTier: 'dev',
    canVetoSafety: false,
  },
  ExecutionAgent: {
    archetype: 'ExecutionAgent',
    legacyRoleBridge: 'browser',
    capabilities: ['browser_read', 'workspace_read', 'tool_execution'],
    defaultTools: ['fetch_webpage', 'live_weather', 'world_clock', 'translate_precision'],
    maxTier: 'dev',
    canVetoSafety: false,
  },
  VerificationAgent: {
    archetype: 'VerificationAgent',
    legacyRoleBridge: 'tester',
    capabilities: ['independent_verification', 'fact_audit', 'citation_audit'],
    defaultTools: ['search_earth_knowledge'],
    maxTier: 'read',
    canVetoSafety: false,
  },
};

export class DynamicAgentSociety {
  public readonly version = SOVEREIGN_MODULE_VERSIONS.agentSociety;
  private readonly maxConcurrentPerTask: number;
  private readonly instances = new Map<string, DynamicAgentInstance>();
  private readonly blackboards = new Map<string, EvidencePacket[]>();

  constructor(maxConcurrentPerTask = 4) {
    this.maxConcurrentPerTask = Math.max(1, Math.min(8, maxConcurrentPerTask));
  }

  /** Preserves and exposes all 7 legacy roles alongside the 9 dynamic capability archetypes */
  public getRegistrySnapshot() {
    return {
      legacyRolesCount: listOrchRoles().length,
      legacyRoleIds: listOrchRoles().map((r) => r.id),
      dynamicArchetypes: Object.values(ARCHETYPE_CATALOG),
      activeAgents: [...this.instances.values()].filter((a) => a.state !== 'terminated' && a.state !== 'failed').length,
      maxConcurrentPerTask: this.maxConcurrentPerTask,
    };
  }

  public findArchetypesByCapability(capability: string): AgentCapabilityDescriptor[] {
    return Object.values(ARCHETYPE_CATALOG).filter((d) => d.capabilities.includes(capability));
  }

  public spawnAgent(input: {
    taskId: string;
    stepId: string;
    archetype: DynamicAgentArchetype;
    scopedTools?: string[];
  }): DynamicAgentInstance {
    const activeForTask = [...this.instances.values()].filter(
      (a) => a.taskId === input.taskId && (a.state === 'assigned' || a.state === 'running'),
    ).length;
    if (activeForTask >= this.maxConcurrentPerTask) {
      throw new Error(`Resource scheduler cap reached for task ${input.taskId} (max=${this.maxConcurrentPerTask})`);
    }

    const spec = ARCHETYPE_CATALOG[input.archetype];
    const allowedTools = input.scopedTools
      ? input.scopedTools.filter((t) => spec.defaultTools.includes(t) || spec.maxTier !== 'read')
      : [...spec.defaultTools];

    const instance: DynamicAgentInstance = {
      agentId: `agt_${input.archetype.toLowerCase()}_${crypto.randomBytes(3).toString('hex')}`,
      taskId: input.taskId,
      stepId: input.stepId,
      archetype: input.archetype,
      legacyRoleBridge: spec.legacyRoleBridge,
      capabilities: [...spec.capabilities],
      allowedTools,
      maxTier: spec.maxTier,
      state: 'assigned',
      contributionScore: 0,
      createdAt: Date.now(),
      terminatedAt: null,
    };

    this.instances.set(instance.agentId, instance);
    return instance;
  }

  public markRunning(agentId: string): DynamicAgentInstance {
    const a = this.instances.get(agentId);
    if (!a) throw new Error(`Agent not found: ${agentId}`);
    a.state = 'running';
    return a;
  }

  /**
   * Anti-chatter structured evidence exchange: agents post typed evidence packets to the shared blackboard.
   */
  public submitEvidence(input: {
    agentId: string;
    claimKey: string;
    claim: string;
    evidenceType: EvidencePacket['evidenceType'];
    verified: boolean;
    confidence: number;
    artifacts?: string[];
  }): EvidencePacket {
    const agent = this.instances.get(input.agentId);
    if (!agent) throw new Error(`Agent not found: ${input.agentId}`);

    const packet: EvidencePacket = {
      packetId: `evp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      taskId: agent.taskId,
      stepId: agent.stepId,
      agentId: agent.agentId,
      archetype: agent.archetype,
      claimKey: input.claimKey.trim().toLowerCase(),
      claim: input.claim.trim(),
      evidenceType: input.evidenceType,
      verified: input.verified,
      confidence: Math.max(0, Math.min(1, input.confidence)),
      artifacts: input.artifacts || [],
      createdAt: Date.now(),
    };

    const list = this.blackboards.get(agent.taskId) || [];
    list.push(packet);
    this.blackboards.set(agent.taskId, list);

    agent.state = 'evidence_submitted';
    agent.contributionScore += packet.verified ? 1.0 : 0.4;
    return packet;
  }

  public getTaskBlackboard(taskId: string): EvidencePacket[] {
    return [...(this.blackboards.get(taskId) || [])];
  }

  /**
   * Deterministic conflict resolution across agents contesting the same `claimKey`.
   * Priority: SecurityAgent veto > Verified deterministic/tool evidence > VerificationAgent > highest confidence.
   */
  public resolveConflicts(taskId: string): ConflictResolutionOutcome[] {
    const packets = this.blackboards.get(taskId) || [];
    const byKey = new Map<string, EvidencePacket[]>();
    for (const p of packets) {
      const group = byKey.get(p.claimKey) || [];
      group.push(p);
      byKey.set(p.claimKey, group);
    }

    const outcomes: ConflictResolutionOutcome[] = [];
    for (const [claimKey, group] of byKey.entries()) {
      if (group.length < 2) continue;
      const distinctClaims = new Set(group.map((g) => g.claim));
      if (distinctClaims.size < 2) continue;

      const scorePacket = (p: EvidencePacket): number => {
        let s = p.confidence;
        if (p.evidenceType === 'security_veto' && p.archetype === 'SecurityAgent') s += 100;
        if (p.verified && (p.evidenceType === 'deterministic_check' || p.evidenceType === 'tool_output')) s += 40;
        if (p.archetype === 'VerificationAgent' && p.verified) s += 25;
        if (p.verified) s += 10;
        return s;
      };

      const ranked = [...group].sort((a, b) => scorePacket(b) - scorePacket(a));
      const winner = ranked[0];
      outcomes.push({
        claimKey,
        resolved: true,
        winningPacketId: winner.packetId,
        winningArchetype: winner.archetype,
        reason:
          winner.evidenceType === 'security_veto'
            ? 'SecurityAgent safety veto takes absolute precedence.'
            : winner.verified
              ? `Verified ${winner.evidenceType} from ${winner.archetype} outranks unverified claims.`
              : `Highest confidence evidence from ${winner.archetype}.`,
        rejectedPacketIds: ranked.slice(1).map((r) => r.packetId),
      });
    }
    return outcomes;
  }

  public terminateAgent(agentId: string, failed = false): DynamicAgentInstance | null {
    const agent = this.instances.get(agentId);
    if (!agent) return null;
    agent.state = failed ? 'failed' : 'terminated';
    agent.terminatedAt = Date.now();
    return agent;
  }

  public listTaskAgents(taskId: string): DynamicAgentInstance[] {
    return [...this.instances.values()].filter((a) => a.taskId === taskId);
  }
}
