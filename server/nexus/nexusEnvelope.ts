/**
 * NEXUS PROTOCOL — Canonical Envelope, Refinery Seal & Sovereign Architecture Types
 *
 * Single protocol contract designed to survive 20 years of model, device, and module churn:
 *   External World -> NexusEnvelope -> RefineryFactory (6 stages) -> RefinedArtifact (HMAC-sealed)
 *                  -> SovereignBrain (refuses unsealed input!) -> CertifiedPlan
 *                  -> Durable Actuator Engine -> SignedReceipt -> Feedback Loop
 */
import crypto from 'node:crypto';
import { getJarvisDerivedSecret, type FirewallSignal, type TaintState } from '../ai/jarvisSecurity.ts';
import type { TaskContract, TaskTerminalStatus } from '../ai/jarvisTaskContract.ts';
import type { RefineryLane, RefineryExecutionTrack } from '../ai/tokenRefinery.ts';

export type NexusOriginKind =
  | 'owner_voice'
  | 'owner_text'
  | 'web_dom'
  | 'os_ax'
  | 'screenshot'
  | 'module_event'
  | 'mcp_tool'
  | 'daemon_receipt'
  | 'background_cron';

export type NexusTrustLevel = 'sovereign_owner' | 'verified_system' | 'untrusted_external';

export type AutonomyLevel = 'L0' | 'L1' | 'L2' | 'L3' | 'L4';

export const AUTONOMY_LEVELS: Record<AutonomyLevel, { order: number; labelZh: string; descriptionZh: string }> = {
  L0: { order: 0, labelZh: 'L0 仅观察', descriptionZh: '只读取、分析、记录，严禁触发任何写入或外部动作' },
  L1: { order: 1, labelZh: 'L1 仅建议', descriptionZh: '给出规划与方案，所有动作均需主人亲自手动触发' },
  L2: { order: 2, labelZh: 'L2 逐项确认', descriptionZh: '除只读外，任何写操作或跨端动作均需主人确认' },
  L3: { order: 3, labelZh: 'L3 契约自治', descriptionZh: '契约内常规动作自主完成，高危/受污染动作必须确认' },
  L4: { order: 4, labelZh: 'L4 全托管', descriptionZh: '最高自治（仍强制受急停、硬危险命令拦截与注入污点门约束）' },
};

export type EpistemicTrust = 'verified_fact' | 'owner_directive' | 'unverified_claim' | 'opinion' | 'hypothesis' | 'quarantined_data';

export type RefineryGrade = 'S' | 'A' | 'B' | 'C' | 'REJECT';

export interface NexusEnvelope {
  envelopeId: string;
  traceId: string;
  userId: string;
  isBoss?: boolean;
  originKind: NexusOriginKind;
  trustLevel: NexusTrustLevel;
  authProof?: {
    authenticated: boolean;
    voiceprintVerified?: boolean;
    bridgePaired?: boolean;
    method?: string;
  };
  moduleSource?: string;
  content: string;
  metadata?: Record<string, unknown>;
  taintTags: string[];
  idempotencyKey?: string;
  createdAt: number;
}

export interface RefineryStageReport {
  stage: number;
  name: string;
  status: 'passed' | 'sanitized' | 'escalated' | 'rejected';
  durationMs: number;
  detail: string;
}

export interface RefinedArtifact {
  readonly __brand: 'NEXUS_REFINED_ARTIFACT_V1';
  artifactId: string;
  envelopeId: string;
  traceId: string;
  userId: string;
  isBoss: boolean;
  originKind: NexusOriginKind;
  trustLevel: NexusTrustLevel;
  epistemicTrust: EpistemicTrust;
  grade: RefineryGrade;
  qualityScore: number; // 0-100
  admissibleToBrain: boolean;
  rejectionReason?: string;
  sanitizedContent: string;
  wrappedContent: string;
  injectionDetected: boolean;
  riskScore: number;
  firewallSignals: FirewallSignal[];
  taint: TaintState;
  sourceHash: string;
  refineryLane: RefineryLane;
  refineryTrack: RefineryExecutionTrack;
  dnaRecipeIds: string[];
  dnaSystemDirective: string;
  councilRequired: boolean;
  councilReason?: string;
  contract: TaskContract | null;
  contractHash: string | null;
  stageReports: RefineryStageReport[];
  createdAt: number;
  /** Cryptographic seal proving this artifact passed through RefineryFactory. */
  refinerySeal: string;
}

export type BrainDecisionMode =
  | 'block_rejected'
  | 'observe_only'
  | 'propose_only'
  | 'require_confirm'
  | 'execute_system1'
  | 'execute_system2';

export interface CertifiedPlan {
  planId: string;
  traceId: string;
  artifactId: string;
  userId: string;
  decisionMode: BrainDecisionMode;
  autonomyLevel: AutonomyLevel;
  allowedToExecute: boolean;
  requiresConfirm: boolean;
  cognitiveSpeed: 'reflex_s1' | 'strategic_s2' | 'blocked';
  reason: string;
  contract: TaskContract | null;
  normalizedGoal: string;
  dnaDirective: string;
  taint: TaintState;
  councilRequired: boolean;
  beliefSummary: string;
  createdAt: number;
  brainSeal: string;
}

export interface SignedReceipt {
  receiptId: string;
  planId: string;
  traceId: string;
  executed: boolean;
  ok: boolean;
  verified: boolean;
  terminalStatus: TaskTerminalStatus | 'blocked' | 'queued' | 'proposed' | 'observed' | 'awaiting_confirm';
  summary: string;
  evidenceHash: string;
  data?: Record<string, unknown>;
  executedAt: number;
}

export interface NexusTraceRecord {
  traceId: string;
  envelopeId: string;
  userId: string;
  originKind: NexusOriginKind;
  trustLevel: NexusTrustLevel;
  rawPreview: string;
  refinedPreview: string;
  grade: RefineryGrade;
  qualityScore: number;
  injectionDetected: boolean;
  riskScore: number;
  decisionMode: BrainDecisionMode;
  autonomyLevel: AutonomyLevel;
  executed: boolean;
  ok: boolean;
  verified: boolean;
  terminalStatus: string;
  summary: string;
  stageReports: RefineryStageReport[];
  createdAt: number;
}

export function normalizeOriginTrust(originKind: NexusOriginKind, explicit?: NexusTrustLevel): NexusTrustLevel {
  // Hard invariant: external web/OS/screenshot/MCP data can NEVER claim sovereign_owner trust!
  if (
    originKind === 'web_dom' ||
    originKind === 'os_ax' ||
    originKind === 'screenshot' ||
    originKind === 'mcp_tool'
  ) {
    return 'untrusted_external';
  }
  if (originKind === 'module_event' || originKind === 'daemon_receipt' || originKind === 'background_cron') {
    return explicit === 'untrusted_external' ? 'untrusted_external' : 'verified_system';
  }
  return explicit || 'sovereign_owner';
}

export function createNexusEnvelope(input: {
  userId: string;
  isBoss?: boolean;
  originKind: NexusOriginKind;
  trustLevel?: NexusTrustLevel;
  authProof?: NexusEnvelope['authProof'];
  moduleSource?: string;
  content: string;
  metadata?: Record<string, unknown>;
  taintTags?: string[];
  idempotencyKey?: string;
  traceId?: string;
}): NexusEnvelope {
  const now = Date.now();
  const envelopeId = `env_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const traceId = input.traceId || `tr_${now.toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
  const trustLevel = normalizeOriginTrust(input.originKind, input.trustLevel);
  return {
    envelopeId,
    traceId,
    userId: String(input.userId || 'guest').trim().slice(0, 120),
    isBoss: Boolean(input.isBoss),
    originKind: input.originKind,
    trustLevel,
    authProof: input.authProof,
    moduleSource: input.moduleSource ? String(input.moduleSource).slice(0, 64) : undefined,
    content: String(input.content ?? ''),
    metadata: input.metadata,
    taintTags: Array.isArray(input.taintTags) ? [...new Set(input.taintTags.map(String))].slice(0, 16) : [],
    idempotencyKey: input.idempotencyKey,
    createdAt: now,
  };
}

function sha256Short(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 20);
}

export function hashPayload(text: string): string {
  return sha256Short(text);
}

export function signRefinedArtifactSeal(fields: {
  artifactId: string;
  envelopeId: string;
  traceId: string;
  grade: RefineryGrade;
  qualityScore: number;
  admissibleToBrain: boolean;
  sourceHash: string;
  contractHash: string | null;
}): string {
  const key = getJarvisDerivedSecret('nexus-refinery-seal');
  const canonical = JSON.stringify([
    fields.artifactId,
    fields.envelopeId,
    fields.traceId,
    fields.grade,
    fields.qualityScore,
    fields.admissibleToBrain,
    fields.sourceHash,
    fields.contractHash || '',
  ]);
  return crypto.createHmac('sha256', key).update(canonical).digest('hex').slice(0, 32);
}

export function verifyRefinedArtifactSeal(artifact: unknown): artifact is RefinedArtifact {
  if (!artifact || typeof artifact !== 'object') return false;
  const a = artifact as Partial<RefinedArtifact>;
  if (a.__brand !== 'NEXUS_REFINED_ARTIFACT_V1') return false;
  if (!a.artifactId || !a.envelopeId || !a.traceId || !a.grade || !a.sourceHash || !a.refinerySeal) return false;
  const expected = signRefinedArtifactSeal({
    artifactId: a.artifactId,
    envelopeId: a.envelopeId,
    traceId: a.traceId,
    grade: a.grade,
    qualityScore: Number(a.qualityScore ?? 0),
    admissibleToBrain: Boolean(a.admissibleToBrain),
    sourceHash: a.sourceHash,
    contractHash: a.contractHash ?? null,
  });
  try {
    const bufA = Buffer.from(String(a.refinerySeal), 'utf8');
    const bufB = Buffer.from(expected, 'utf8');
    return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

export function signBrainPlanSeal(fields: {
  planId: string;
  traceId: string;
  artifactId: string;
  decisionMode: BrainDecisionMode;
  allowedToExecute: boolean;
  autonomyLevel: AutonomyLevel;
}): string {
  const key = getJarvisDerivedSecret('nexus-brain-seal');
  const canonical = JSON.stringify([
    fields.planId,
    fields.traceId,
    fields.artifactId,
    fields.decisionMode,
    fields.allowedToExecute,
    fields.autonomyLevel,
  ]);
  return crypto.createHmac('sha256', key).update(canonical).digest('hex').slice(0, 32);
}

export function verifyBrainPlanSeal(plan: unknown): plan is CertifiedPlan {
  if (!plan || typeof plan !== 'object') return false;
  const p = plan as Partial<CertifiedPlan>;
  if (!p.planId || !p.traceId || !p.artifactId || !p.decisionMode || !p.autonomyLevel || !p.brainSeal) return false;
  const expected = signBrainPlanSeal({
    planId: p.planId,
    traceId: p.traceId,
    artifactId: p.artifactId,
    decisionMode: p.decisionMode,
    allowedToExecute: Boolean(p.allowedToExecute),
    autonomyLevel: p.autonomyLevel,
  });
  try {
    const bufA = Buffer.from(String(p.brainSeal), 'utf8');
    const bufB = Buffer.from(expected, 'utf8');
    return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}
