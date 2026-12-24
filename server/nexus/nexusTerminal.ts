/**
 * NEXUS TERMINAL — The Single Gate, "One Button" Kill-Switch, Autonomy Dial & Trace Ledger
 *
 * All modules, voice sessions, HTTP APIs, computer-use flows, and external signals route through:
 *   `submitToNexus(rawInput, executor?)`
 *
 * Lifecycle:
 *   1. Wrap into canonical `NexusEnvelope` (never trust external claims of owner privilege)
 *   2. Pass through mandatory 6-stage `refineThroughFactory()` (produces HMAC-sealed `RefinedArtifact`)
 *   3. Enter independent `deliberateWithSovereignBrain()` (refuses unsealed artifacts; checks L0-L4 & kill switch)
 *   4. Dispatch ONLY valid sealed `CertifiedPlan` to the executor engine
 *   5. Persist full audit trail (`nexus_traces`) in `one_ai.db` (zero extra DB silos!)
 */
import crypto from 'node:crypto';
import { getRuntimeDb } from '../agentRuntime/runtimeDb.ts';
import { isEmergencyStopped, setEmergencyStop } from '../agentSecurity/sentinel.ts';
import { recordAudit } from '../agentSecurity/audit.ts';
import {
  AUTONOMY_LEVELS,
  createNexusEnvelope,
  hashPayload,
  verifyBrainPlanSeal,
  type AutonomyLevel,
  type CertifiedPlan,
  type NexusEnvelope,
  type NexusOriginKind,
  type NexusTraceRecord,
  type NexusTrustLevel,
  type RefinedArtifact,
  type SignedReceipt,
} from './nexusEnvelope.ts';
import { refineThroughFactory, type RefineOptions } from './refineryFactory.ts';
import { deliberateWithSovereignBrain, getBrainBeliefState } from './sovereignBrain.ts';

let nexusSchemaReady = false;

function ensureNexusSchema() {
  if (nexusSchemaReady) return;
  const db = getRuntimeDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS nexus_runtime_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_by TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS nexus_traces (
      trace_id TEXT PRIMARY KEY,
      envelope_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      origin_kind TEXT NOT NULL,
      trust_level TEXT NOT NULL,
      raw_preview TEXT NOT NULL,
      refined_preview TEXT NOT NULL,
      grade TEXT NOT NULL,
      quality_score INTEGER NOT NULL,
      injection_detected INTEGER NOT NULL DEFAULT 0,
      risk_score REAL NOT NULL DEFAULT 0,
      decision_mode TEXT NOT NULL,
      autonomy_level TEXT NOT NULL,
      executed INTEGER NOT NULL DEFAULT 0,
      ok INTEGER NOT NULL DEFAULT 0,
      verified INTEGER NOT NULL DEFAULT 0,
      terminal_status TEXT NOT NULL,
      summary TEXT NOT NULL,
      stages_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_nexus_traces_user ON nexus_traces(user_id, created_at DESC);
  `);
  nexusSchemaReady = true;
}

export function resetNexusSchemaForTests(): void {
  nexusSchemaReady = false;
}

export function getNexusAutonomyLevel(): AutonomyLevel {
  ensureNexusSchema();
  const db = getRuntimeDb();
  const row = db
    .prepare('SELECT value FROM nexus_runtime_state WHERE key = ?')
    .get('autonomy_level') as { value?: string } | undefined;
  const v = String(row?.value || 'L3').toUpperCase() as AutonomyLevel;
  return v in AUTONOMY_LEVELS ? v : 'L3';
}

export function setNexusAutonomyLevel(level: AutonomyLevel, byUserId?: string | null): AutonomyLevel {
  if (!(level in AUTONOMY_LEVELS)) {
    throw new Error(`Invalid autonomy level: ${level}`);
  }
  ensureNexusSchema();
  const db = getRuntimeDb();
  db.prepare(
    `INSERT INTO nexus_runtime_state (key, value, updated_by, updated_at)
     VALUES ('autonomy_level', ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  ).run(level, byUserId ?? null, Date.now());
  recordAudit({
    userId: byUserId ?? null,
    action: 'nexus:autonomy_level',
    target: level,
    detail: { level },
    result: 'ok',
  });
  return level;
}

export function toggleNexusEmergencyStop(on: boolean, byUserId?: string | null): boolean {
  return setEmergencyStop(on, byUserId ?? null);
}

export function getNexusStatus(userId?: string) {
  ensureNexusSchema();
  const db = getRuntimeDb();
  const autonomyLevel = getNexusAutonomyLevel();
  const emergencyStopped = isEmergencyStopped();
  const statsRow = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN injection_detected = 1 THEN 1 ELSE 0 END) AS injectionsBlocked,
              SUM(CASE WHEN grade = 'REJECT' THEN 1 ELSE 0 END) AS rejectedCount,
              SUM(CASE WHEN verified = 1 THEN 1 ELSE 0 END) AS verifiedCount
       FROM nexus_traces`,
    )
    .get() as Record<string, number> | undefined;

  return {
    version: '1.0.0-nexus-gen1',
    autonomyLevel,
    autonomyMeta: AUTONOMY_LEVELS[autonomyLevel],
    emergencyStopped,
    metrics: {
      totalEnvelopes: Number(statsRow?.total || 0),
      injectionsDetected: Number(statsRow?.injectionsBlocked || 0),
      rejectedAtFactory: Number(statsRow?.rejectedCount || 0),
      verifiedExecutions: Number(statsRow?.verifiedCount || 0),
    },
    ...(userId ? { beliefState: getBrainBeliefState(userId) } : {}),
  };
}

function persistTrace(record: NexusTraceRecord): void {
  try {
    ensureNexusSchema();
    const db = getRuntimeDb();
    db.prepare(
      `INSERT OR REPLACE INTO nexus_traces
        (trace_id, envelope_id, user_id, origin_kind, trust_level, raw_preview, refined_preview,
         grade, quality_score, injection_detected, risk_score, decision_mode, autonomy_level,
         executed, ok, verified, terminal_status, summary, stages_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      record.traceId,
      record.envelopeId,
      record.userId,
      record.originKind,
      record.trustLevel,
      record.rawPreview,
      record.refinedPreview,
      record.grade,
      record.qualityScore,
      record.injectionDetected ? 1 : 0,
      record.riskScore,
      record.decisionMode,
      record.autonomyLevel,
      record.executed ? 1 : 0,
      record.ok ? 1 : 0,
      record.verified ? 1 : 0,
      record.terminalStatus,
      record.summary,
      JSON.stringify(record.stageReports),
      record.createdAt,
    );
  } catch {
    // Trace write failure must not break caller safety return
  }
}

export function listNexusTraces(opts: { userId?: string; isBoss?: boolean; limit?: number } = {}): NexusTraceRecord[] {
  ensureNexusSchema();
  const db = getRuntimeDb();
  const limit = Math.max(1, Math.min(100, Math.floor(opts.limit ?? 30)));
  const rows =
    opts.isBoss || !opts.userId
      ? db.prepare('SELECT * FROM nexus_traces ORDER BY created_at DESC LIMIT ?').all(limit)
      : db
          .prepare('SELECT * FROM nexus_traces WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(opts.userId, limit);
  return rows.map((r: any) => ({
    traceId: String(r.trace_id),
    envelopeId: String(r.envelope_id),
    userId: String(r.user_id),
    originKind: String(r.origin_kind) as NexusOriginKind,
    trustLevel: String(r.trust_level) as NexusTrustLevel,
    rawPreview: String(r.raw_preview),
    refinedPreview: String(r.refined_preview),
    grade: String(r.grade) as NexusTraceRecord['grade'],
    qualityScore: Number(r.quality_score) || 0,
    injectionDetected: Boolean(r.injection_detected),
    riskScore: Number(r.risk_score) || 0,
    decisionMode: String(r.decision_mode) as NexusTraceRecord['decisionMode'],
    autonomyLevel: String(r.autonomy_level) as AutonomyLevel,
    executed: Boolean(r.executed),
    ok: Boolean(r.ok),
    verified: Boolean(r.verified),
    terminalStatus: String(r.terminal_status),
    summary: String(r.summary),
    stageReports: JSON.parse(String(r.stages_json || '[]')),
    createdAt: Number(r.created_at) || 0,
  }));
}

export interface NexusSubmitInput {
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
  confirmed?: boolean;
  autonomyOverride?: AutonomyLevel;
  refineOptions?: RefineOptions;
}

export interface NexusSubmitResult {
  envelope: NexusEnvelope;
  artifact: RefinedArtifact;
  plan: CertifiedPlan;
  receipt: SignedReceipt;
}

export type NexusExecutorFn = (
  plan: CertifiedPlan,
  artifact: RefinedArtifact,
) => Promise<{
  ok: boolean;
  verified?: boolean;
  terminalStatus?: SignedReceipt['terminalStatus'];
  summary: string;
  data?: Record<string, unknown>;
}>;

/**
 * The Single Entry Gate for the entire JARVIS Sovereign Ecosystem.
 */
export async function submitToNexus(
  input: NexusSubmitInput,
  executor?: NexusExecutorFn,
): Promise<NexusSubmitResult> {
  // 1) Wrap into canonical zero-trust NexusEnvelope
  const envelope = createNexusEnvelope({
    userId: input.userId,
    isBoss: input.isBoss,
    originKind: input.originKind,
    trustLevel: input.trustLevel,
    authProof: input.authProof,
    moduleSource: input.moduleSource,
    content: input.content,
    metadata: input.metadata,
    taintTags: input.taintTags,
    idempotencyKey: input.idempotencyKey,
  });

  // 2) Mandatory 6-Stage Pre-Brain Refinery Factory
  const artifact = refineThroughFactory(envelope, input.refineOptions);

  // 3) Independent Sovereign Brain Deliberation
  const autonomyLevel = input.autonomyOverride || getNexusAutonomyLevel();
  const plan = deliberateWithSovereignBrain(artifact, {
    autonomyLevel,
    confirmed: input.confirmed,
  });

  // 4) Engine Dispatch (ONLY if Brain issued an allowed, cryptographically sealed plan)
  let receipt: SignedReceipt;
  if (!plan.allowedToExecute || !verifyBrainPlanSeal(plan)) {
    const statusMap: Record<CertifiedPlan['decisionMode'], SignedReceipt['terminalStatus']> = {
      block_rejected: 'blocked',
      observe_only: 'observed',
      propose_only: 'proposed',
      require_confirm: 'awaiting_confirm',
      execute_system1: 'blocked',
      execute_system2: 'blocked',
    };
    const termStatus = statusMap[plan.decisionMode] || 'blocked';
    receipt = {
      receiptId: `rcpt_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      planId: plan.planId,
      traceId: envelope.traceId,
      executed: false,
      ok: plan.decisionMode === 'observe_only',
      verified: false,
      terminalStatus: termStatus,
      summary: plan.reason,
      evidenceHash: hashPayload(`${plan.planId}:${termStatus}:${plan.reason}`),
      executedAt: Date.now(),
    };
  } else if (executor) {
    try {
      const execOut = await executor(plan, artifact);
      const termStatus = execOut.terminalStatus || (execOut.ok ? (execOut.verified ? 'completed_verified' : 'completed_unverified') : 'failed');
      receipt = {
        receiptId: `rcpt_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
        planId: plan.planId,
        traceId: envelope.traceId,
        executed: true,
        ok: Boolean(execOut.ok),
        verified: Boolean(execOut.verified),
        terminalStatus: termStatus,
        summary: execOut.summary,
        evidenceHash: hashPayload(`${plan.planId}:${termStatus}:${execOut.summary}`),
        data: execOut.data,
        executedAt: Date.now(),
      };
    } catch (err: any) {
      const msg = String(err?.message || err).slice(0, 180);
      receipt = {
        receiptId: `rcpt_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
        planId: plan.planId,
        traceId: envelope.traceId,
        executed: true,
        ok: false,
        verified: false,
        terminalStatus: 'failed',
        summary: `执行引擎异常：${msg}`,
        evidenceHash: hashPayload(`${plan.planId}:error:${msg}`),
        executedAt: Date.now(),
      };
    }
  } else {
    // Certified dry-run / gate-only mode (caller performs the gated execution next)
    receipt = {
      receiptId: `rcpt_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      planId: plan.planId,
      traceId: envelope.traceId,
      executed: false,
      ok: true,
      verified: true,
      terminalStatus: 'queued',
      summary: plan.reason,
      evidenceHash: hashPayload(`${plan.planId}:queued:${artifact.artifactId}`),
      executedAt: Date.now(),
    };
  }

  // 5) Persist full audit trace (原始 -> 工厂改造 -> 大脑裁决 -> 引擎回执)
  persistTrace({
    traceId: envelope.traceId,
    envelopeId: envelope.envelopeId,
    userId: envelope.userId,
    originKind: envelope.originKind,
    trustLevel: envelope.trustLevel,
    rawPreview: envelope.content.slice(0, 220),
    refinedPreview: artifact.sanitizedContent.slice(0, 220),
    grade: artifact.grade,
    qualityScore: artifact.qualityScore,
    injectionDetected: artifact.injectionDetected,
    riskScore: artifact.riskScore,
    decisionMode: plan.decisionMode,
    autonomyLevel: plan.autonomyLevel,
    executed: receipt.executed,
    ok: receipt.ok,
    verified: receipt.verified,
    terminalStatus: receipt.terminalStatus,
    summary: receipt.summary.slice(0, 280),
    stageReports: artifact.stageReports,
    createdAt: envelope.createdAt,
  });

  return { envelope, artifact, plan, receipt };
}
