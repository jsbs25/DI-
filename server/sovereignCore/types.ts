/**
 * ONE SOVEREIGN INTELLIGENCE · Core Types, 15-Event Protocol & Module Version Registry
 */
import type { PermissionTier } from '../agentSecurity/permissions.ts';
import type { ToolSideEffect } from '../ai/toolRegistry.ts';

export const SOVEREIGN_CORE_VERSION = '1.0.0';

export const SOVEREIGN_MODULE_VERSIONS = {
  eventBus: '1.0.0',
  cognitivePlanner: '1.0.0',
  agentSociety: '1.0.0',
  memoryService: '1.0.0',
  skillIntelligence: '1.0.0',
  modelRouter: '1.0.0',
  worldModel: '1.0.0',
  researchEngine: '1.0.0',
  computerIntelligence: '1.0.0',
  evaluationEngine: '1.0.0',
  securityGovernance: '1.0.0',
  evolutionLab: '1.0.0',
} as const;

export type SovereignEventType =
  | 'TaskCreated'
  | 'GoalUnderstood'
  | 'PlanGenerated'
  | 'AgentAssigned'
  | 'ToolRequested'
  | 'PermissionGranted'
  | 'ToolExecuted'
  | 'EvidenceCollected'
  | 'ResultVerified'
  | 'MemoryUpdated'
  | 'SkillProposed'
  | 'SkillValidated'
  | 'TaskCompleted'
  | 'TaskFailed'
  | 'RecoveryStarted';

export const ALL_SOVEREIGN_EVENT_TYPES: readonly SovereignEventType[] = [
  'TaskCreated',
  'GoalUnderstood',
  'PlanGenerated',
  'AgentAssigned',
  'ToolRequested',
  'PermissionGranted',
  'ToolExecuted',
  'EvidenceCollected',
  'ResultVerified',
  'MemoryUpdated',
  'SkillProposed',
  'SkillValidated',
  'TaskCompleted',
  'TaskFailed',
  'RecoveryStarted',
] as const;

export type SovereignTaskStatus =
  | 'created'
  | 'planning'
  | 'running'
  | 'waiting_approval'
  | 'paused'
  | 'recovering'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface SovereignPrincipal {
  userId: string;
  memberNumber?: string;
  isBoss: boolean;
  tier: PermissionTier;
  /** Couple 00001/00002 strict bookshelf & private data isolation tag */
  isolationNamespace: string;
}

export interface SovereignEventEnvelope<T = Record<string, unknown>> {
  eventId: string;
  seq: number;
  taskId: string;
  sessionId: string;
  ownerId: string;
  type: SovereignEventType;
  idempotencyKey: string | null;
  module: keyof typeof SOVEREIGN_MODULE_VERSIONS | 'kernel';
  payload: T;
  createdAt: number;
}

export interface SovereignTaskRecord {
  taskId: string;
  sessionId: string;
  ownerId: string;
  isolationNamespace: string;
  idempotencyKey: string | null;
  goal: string;
  status: SovereignTaskStatus;
  priority: number;
  maxSteps: number;
  stepsCompleted: number;
  deadlineAt: number;
  planJson: string | null;
  checkpointJson: string | null;
  reportJson: string | null;
  lastError: string | null;
  recoveryCount: number;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
}

export type HighRiskActionCategory =
  | 'file_delete'
  | 'prod_deploy'
  | 'repo_push'
  | 'external_publish'
  | 'financial_spend'
  | 'policy_modify'
  | 'prod_code_modify'
  | 'irreversible_op';

export interface GovernancePolicyRequest {
  principal: SovereignPrincipal;
  action: string;
  target: string;
  requiredTier: PermissionTier;
  sideEffect: ToolSideEffect;
  highRiskCategory?: HighRiskActionCategory;
  targetOwnerId?: string;
  targetNamespace?: string;
  approvalId?: string;
  taskId?: string;
}

export interface GovernancePolicyDecision {
  allowed: boolean;
  requiresApproval: boolean;
  approvalId?: string;
  code:
    | 'ok'
    | 'emergency_stop'
    | 'tenant_isolation_denied'
    | 'permission_denied'
    | 'approval_required'
    | 'approval_pending'
    | 'approval_rejected'
    | 'prompt_injection_blocked';
  reason: string;
}

export interface ApprovalRecord {
  approvalId: string;
  taskId: string | null;
  ownerId: string;
  action: string;
  target: string;
  highRiskCategory: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  requestedBy: string;
  decidedBy: string | null;
  reason: string;
  createdAt: number;
  decidedAt: number | null;
}

export type CognitiveMemoryPlane =
  | 'working'
  | 'episodic'
  | 'semantic'
  | 'procedural'
  | 'project'
  | 'user_preference'
  | 'organizational'
  | 'reflection';

export const ALL_MEMORY_PLANES: readonly CognitiveMemoryPlane[] = [
  'working',
  'episodic',
  'semantic',
  'procedural',
  'project',
  'user_preference',
  'organizational',
  'reflection',
] as const;

export type EpistemicKind = 'fact' | 'inference' | 'preference' | 'model_generated';

export type PrivacyBoundary = 'private_owner' | 'couple_isolated' | 'project_shared';

export interface UnifiedMemoryRecord {
  id: string;
  ownerId: string;
  isolationNamespace: string;
  plane: CognitiveMemoryPlane;
  epistemicKind: EpistemicKind;
  privacyBoundary: PrivacyBoundary;
  allowTraining: boolean;
  content: string;
  canonicalKey: string;
  keywords: string;
  provenance: string;
  confidence: number;
  importance: number;
  decayFactor: number;
  recallCount: number;
  version: number;
  supersedesId: string | null;
  status: 'active' | 'superseded' | 'archived';
  createdAt: number;
  updatedAt: number;
  lastRecalledAt: number;
}
