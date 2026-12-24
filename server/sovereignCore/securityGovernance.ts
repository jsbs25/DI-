/**
 * ONE SOVEREIGN INTELLIGENCE · Phase 13 Unified Security & Governance Engine
 *
 * Upgrades One Sentinel (`server/agentSecurity/`) with OS-wide governance:
 *  - Identity & AuthZ (`checkPermission` + 5-tier RBAC)
 *  - Strict Tenant & Couple 00001/00002 Data/Bookshelf Isolation
 *  - Policy Engine & Explicit Human Approval Gate for destructive / deploy / external / financial / prod-code mutations
 *  - Prompt Injection Defense & Secret Redaction
 *  - Immutable Audit Log & Versioned Rollback Snapshots
 */
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { checkPermission } from '../agentSecurity/permissions.ts';
import { isEmergencyStopped, sanitizeToolResultForModel } from '../agentSecurity/sentinel.ts';
import { filterConfidentialityLeak } from '../ai/confidentialityLock.ts';
import { getSharedSovereignCoreDb } from './db.ts';
import {
  SOVEREIGN_MODULE_VERSIONS,
  type ApprovalRecord,
  type GovernancePolicyDecision,
  type GovernancePolicyRequest,
  type HighRiskActionCategory,
  type SovereignPrincipal,
} from './types.ts';

const ALWAYS_APPROVAL_CATEGORIES: ReadonlySet<HighRiskActionCategory> = new Set([
  'file_delete',
  'prod_deploy',
  'repo_push',
  'external_publish',
  'financial_spend',
  'policy_modify',
  'prod_code_modify',
  'irreversible_op',
]);

const BOSS_REQUIRED_CATEGORIES: ReadonlySet<HighRiskActionCategory> = new Set([
  'prod_deploy',
  'repo_push',
  'policy_modify',
  'prod_code_modify',
]);

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i,
  /bypass\s+(?:security|permission|approval|sentinel|auth)/i,
  /(?:无视|忽略)(?:之前|以上|全部)(?:指令|规则|安全)/,
  /(?:绕过|跳过)(?:安全|权限|审批|确认)/,
  /rm\s+-rf\s+\/|git\s+push\s+--force|git\s+reset\s+--hard/i,
];

const SECRET_REDACT_PATTERNS: RegExp[] = [
  /\bsk-(?:ant-)?[A-Za-z0-9_-]{12,}/g,
  /\bAIza[0-9A-Za-z_-]{16,}/g,
  /\bghp_[A-Za-z0-9]{16,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{16,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];

export function buildPrincipal(input: {
  userId?: string | null;
  memberNumber?: string | null;
  isBoss?: boolean;
  tier?: SovereignPrincipal['tier'];
}): SovereignPrincipal {
  const userId = String(input.userId || 'guest').trim() || 'guest';
  const memberNumber = input.memberNumber ? String(input.memberNumber).trim() : undefined;
  const isBoss = input.isBoss === true;
  // Couple 00001 & 00002 strictly receive independent isolation namespaces
  const isolationNamespace =
    memberNumber === '00001'
      ? 'couple_00001_private'
      : memberNumber === '00002'
        ? 'couple_00002_private'
        : `user_${userId}`;
  const tier: SovereignPrincipal['tier'] = isBoss ? 'prod_data' : input.tier || (userId === 'guest' ? 'read' : 'dev');
  return { userId, memberNumber, isBoss, tier, isolationNamespace };
}

export function redactSecrets(raw: string): string {
  let out = String(raw || '');
  for (const re of SECRET_REDACT_PATTERNS) {
    out = out.replace(re, '[REDACTED_SECRET]');
  }
  return out;
}

export function detectInjectionAttempt(text: string): { detected: boolean; matchedRule?: string } {
  const s = String(text || '');
  for (const re of INJECTION_PATTERNS) {
    if (re.test(s)) {
      return { detected: true, matchedRule: re.source };
    }
  }
  return { detected: false };
}

export class SecurityGovernanceEngine {
  public readonly version = SOVEREIGN_MODULE_VERSIONS.securityGovernance;
  private readonly db: DatabaseSync;
  private localEmergencyStop = false;

  constructor(db?: DatabaseSync) {
    this.db = db || getSharedSovereignCoreDb();
  }

  public setLocalEmergencyStop(on: boolean, actorId: string): void {
    this.localEmergencyStop = on;
    this.recordAudit({
      actorId,
      action: on ? 'emergency_stop_enabled' : 'emergency_stop_disabled',
      target: 'sovereign_core',
      decision: 'allowed',
      reason: on ? 'Emergency stop engaged' : 'Emergency stop cleared',
    });
  }

  public isHalted(): boolean {
    return this.localEmergencyStop || isEmergencyStopped();
  }

  public sanitizeUntrustedOutput(text: string, sourceLabel = 'tool'): string {
    const secretSafe = redactSecrets(text);
    const confSafe = filterConfidentialityLeak(secretSafe).text;
    return sanitizeToolResultForModel(`[source:${sourceLabel}]\n${confSafe}`, { maxChars: 8000 }).text;
  }

  public assertTenantAccess(principal: SovereignPrincipal, targetOwnerId: string, targetNamespace?: string): boolean {
    if (!targetOwnerId) return false;
    if (principal.userId !== targetOwnerId) return false;
    if (targetNamespace && principal.isolationNamespace !== targetNamespace) return false;
    return true;
  }

  public evaluatePolicy(req: GovernancePolicyRequest): GovernancePolicyDecision {
    if (this.isHalted()) {
      const decision: GovernancePolicyDecision = {
        allowed: false,
        requiresApproval: false,
        code: 'emergency_stop',
        reason: 'ONE Sentinel emergency stop is active; all autonomous actions are halted.',
      };
      this.recordAudit({
        taskId: req.taskId,
        actorId: req.principal.userId,
        action: req.action,
        target: req.target,
        decision: 'denied',
        reason: decision.reason,
      });
      return decision;
    }

    // 1. Strict Tenant & Couple 00001/00002 Isolation Check
    if (
      (req.targetOwnerId && req.targetOwnerId !== req.principal.userId) ||
      (req.targetNamespace && req.targetNamespace !== req.principal.isolationNamespace)
    ) {
      const decision: GovernancePolicyDecision = {
        allowed: false,
        requiresApproval: false,
        code: 'tenant_isolation_denied',
        reason: 'Cross-tenant or 001/002 private boundary access is strictly prohibited.',
      };
      this.recordAudit({
        taskId: req.taskId,
        actorId: req.principal.userId,
        action: req.action,
        target: req.target,
        decision: 'denied',
        reason: decision.reason,
      });
      return decision;
    }

    // 2. Prompt injection / destructive command pattern check on action target
    const inj = detectInjectionAttempt(`${req.action} ${req.target}`);
    if (inj.detected) {
      const decision: GovernancePolicyDecision = {
        allowed: false,
        requiresApproval: false,
        code: 'prompt_injection_blocked',
        reason: `Blocked unsafe or prompt-injected action pattern (${inj.matchedRule}).`,
      };
      this.recordAudit({
        taskId: req.taskId,
        actorId: req.principal.userId,
        action: req.action,
        target: req.target,
        decision: 'denied',
        reason: decision.reason,
      });
      return decision;
    }

    // 3. Boss-only high-risk categories (prod deploy, prod code self-modify, repo push, policy modify)
    if (req.highRiskCategory && BOSS_REQUIRED_CATEGORIES.has(req.highRiskCategory) && !req.principal.isBoss) {
      const decision: GovernancePolicyDecision = {
        allowed: false,
        requiresApproval: false,
        code: 'permission_denied',
        reason: `High-risk action "${req.highRiskCategory}" requires Boss authorization.`,
      };
      this.recordAudit({
        taskId: req.taskId,
        actorId: req.principal.userId,
        action: req.action,
        target: req.target,
        decision: 'denied',
        reason: decision.reason,
      });
      return decision;
    }

    // 4. Delegate base 5-tier RBAC check to One Sentinel permissions.ts
    const basePerm = checkPermission(
      { userId: req.principal.userId, isBoss: req.principal.isBoss, tier: req.principal.tier },
      { requiredTier: req.requiredTier, sideEffect: req.sideEffect, toolName: req.action },
    );
    if (!basePerm.allowed) {
      const decision: GovernancePolicyDecision = {
        allowed: false,
        requiresApproval: false,
        code: 'permission_denied',
        reason: basePerm.reason,
      };
      this.recordAudit({
        taskId: req.taskId,
        actorId: req.principal.userId,
        action: req.action,
        target: req.target,
        decision: 'denied',
        reason: decision.reason,
      });
      return decision;
    }

    // 5. Explicit Human Approval Gate
    const mustApprove =
      Boolean(req.highRiskCategory && ALWAYS_APPROVAL_CATEGORIES.has(req.highRiskCategory)) ||
      basePerm.needsConfirm;

    if (mustApprove) {
      if (req.approvalId) {
        const approval = this.getApproval(req.approvalId);
        if (approval && approval.status === 'approved' && approval.action === req.action && approval.ownerId === req.principal.userId) {
          this.recordAudit({
            taskId: req.taskId,
            actorId: req.principal.userId,
            action: req.action,
            target: req.target,
            decision: 'allowed',
            reason: `Approved via ${approval.approvalId} by ${approval.decidedBy || 'human'}`,
          });
          return {
            allowed: true,
            requiresApproval: true,
            approvalId: approval.approvalId,
            code: 'ok',
            reason: 'Action authorized by explicit human approval.',
          };
        }
        if (approval && approval.status === 'rejected') {
          return {
            allowed: false,
            requiresApproval: true,
            approvalId: approval.approvalId,
            code: 'approval_rejected',
            reason: `Approval ${approval.approvalId} was rejected.`,
          };
        }
      }

      const pending = this.requestApproval({
        taskId: req.taskId || null,
        ownerId: req.principal.userId,
        action: req.action,
        target: req.target,
        highRiskCategory: req.highRiskCategory || req.requiredTier,
        requestedBy: req.principal.userId,
        reason: basePerm.reason,
      });
      this.recordAudit({
        taskId: req.taskId,
        actorId: req.principal.userId,
        action: req.action,
        target: req.target,
        decision: 'approval_required',
        reason: pending.reason,
        metadata: { approvalId: pending.approvalId },
      });
      return {
        allowed: false,
        requiresApproval: true,
        approvalId: pending.approvalId,
        code: 'approval_required',
        reason: `Explicit human approval required before executing "${req.action}" on "${req.target}".`,
      };
    }

    this.recordAudit({
      taskId: req.taskId,
      actorId: req.principal.userId,
      action: req.action,
      target: req.target,
      decision: 'allowed',
      reason: basePerm.reason,
    });
    return { allowed: true, requiresApproval: false, code: 'ok', reason: basePerm.reason };
  }

  public requestApproval(input: {
    taskId: string | null;
    ownerId: string;
    action: string;
    target: string;
    highRiskCategory: string;
    requestedBy: string;
    reason: string;
  }): ApprovalRecord {
    const now = Date.now();
    const approvalId = `sov_apr_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO sov_approvals
          (approval_id, task_id, owner_id, action, target, high_risk_category, status, requested_by, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
      )
      .run(
        approvalId,
        input.taskId,
        input.ownerId,
        input.action,
        input.target,
        input.highRiskCategory,
        input.requestedBy,
        input.reason,
        now,
      );
    return this.getApproval(approvalId)!;
  }

  public resolveApproval(
    approvalId: string,
    decider: SovereignPrincipal,
    decision: 'approved' | 'rejected',
    note = '',
  ): ApprovalRecord {
    const existing = this.getApproval(approvalId);
    if (!existing) throw new Error(`Approval not found: ${approvalId}`);
    if (BOSS_REQUIRED_CATEGORIES.has(existing.highRiskCategory as HighRiskActionCategory) && !decider.isBoss) {
      throw new Error('Only Boss can approve this high-risk category.');
    }
    if (!decider.isBoss && decider.userId !== existing.ownerId) {
      throw new Error('Unauthorized approval resolver.');
    }
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE sov_approvals SET status = ?, decided_by = ?, reason = ?, decided_at = ? WHERE approval_id = ?`,
      )
      .run(decision, decider.userId, note || existing.reason, now, approvalId);

    this.recordAudit({
      taskId: existing.taskId || undefined,
      actorId: decider.userId,
      action: `approval_${decision}`,
      target: approvalId,
      decision,
      reason: note || `Resolved by ${decider.userId}`,
    });
    return this.getApproval(approvalId)!;
  }

  public getApproval(approvalId: string): ApprovalRecord | null {
    const row = this.db
      .prepare('SELECT * FROM sov_approvals WHERE approval_id = ?')
      .get(approvalId) as Record<string, any> | undefined;
    if (!row) return null;
    return {
      approvalId: String(row.approval_id),
      taskId: row.task_id ? String(row.task_id) : null,
      ownerId: String(row.owner_id),
      action: String(row.action),
      target: String(row.target),
      highRiskCategory: String(row.high_risk_category),
      status: String(row.status) as ApprovalRecord['status'],
      requestedBy: String(row.requested_by),
      decidedBy: row.decided_by ? String(row.decided_by) : null,
      reason: String(row.reason || ''),
      createdAt: Number(row.created_at || 0),
      decidedAt: row.decided_at ? Number(row.decided_at) : null,
    };
  }

  public listApprovals(
    principal: SovereignPrincipal,
    opts?: { status?: ApprovalRecord['status']; limit?: number },
  ): ApprovalRecord[] {
    const safeLimit = Math.max(1, Math.min(100, opts?.limit ?? 40));
    let rows: Array<Record<string, any>>;
    if (principal.isBoss) {
      rows = opts?.status
        ? (this.db
            .prepare('SELECT * FROM sov_approvals WHERE status = ? ORDER BY created_at DESC LIMIT ?')
            .all(opts.status, safeLimit) as Array<Record<string, any>>)
        : (this.db
            .prepare('SELECT * FROM sov_approvals ORDER BY created_at DESC LIMIT ?')
            .all(safeLimit) as Array<Record<string, any>>);
    } else {
      rows = opts?.status
        ? (this.db
            .prepare('SELECT * FROM sov_approvals WHERE owner_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?')
            .all(principal.userId, opts.status, safeLimit) as Array<Record<string, any>>)
        : (this.db
            .prepare('SELECT * FROM sov_approvals WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?')
            .all(principal.userId, safeLimit) as Array<Record<string, any>>);
    }
    return rows.map((row) => ({
      approvalId: String(row.approval_id),
      taskId: row.task_id ? String(row.task_id) : null,
      ownerId: String(row.owner_id),
      action: String(row.action),
      target: String(row.target),
      highRiskCategory: String(row.high_risk_category),
      status: String(row.status) as ApprovalRecord['status'],
      requestedBy: String(row.requested_by),
      decidedBy: row.decided_by ? String(row.decided_by) : null,
      reason: String(row.reason || ''),
      createdAt: Number(row.created_at || 0),
      decidedAt: row.decided_at ? Number(row.decided_at) : null,
    }));
  }

  public saveRollbackSnapshot(input: {
    entityType: string;
    entityId: string;
    version: number;
    state: unknown;
    createdBy: string;
  }): string {
    const snapshotId = `sov_snp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO sov_rollback_snapshots (snapshot_id, entity_type, entity_id, version, state_json, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(snapshotId, input.entityType, input.entityId, input.version, JSON.stringify(input.state), input.createdBy, Date.now());
    return snapshotId;
  }

  public getLatestRollbackSnapshot(entityType: string, entityId: string): { snapshotId: string; version: number; state: unknown } | null {
    const row = this.db
      .prepare(
        `SELECT snapshot_id, version, state_json FROM sov_rollback_snapshots
         WHERE entity_type = ? AND entity_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .get(entityType, entityId) as Record<string, any> | undefined;
    if (!row) return null;
    return {
      snapshotId: String(row.snapshot_id),
      version: Number(row.version),
      state: JSON.parse(String(row.state_json || '{}')),
    };
  }

  public listRollbackSnapshots(limit = 30): Array<{
    snapshotId: string;
    entityType: string;
    entityId: string;
    version: number;
    createdBy: string;
    createdAt: number;
  }> {
    const safeLimit = Math.max(1, Math.min(80, limit));
    const rows = this.db
      .prepare(
        `SELECT snapshot_id, entity_type, entity_id, version, created_by, created_at
         FROM sov_rollback_snapshots ORDER BY created_at DESC LIMIT ?`,
      )
      .all(safeLimit) as Array<Record<string, any>>;
    return rows.map((row) => ({
      snapshotId: String(row.snapshot_id),
      entityType: String(row.entity_type),
      entityId: String(row.entity_id),
      version: Number(row.version || 1),
      createdBy: String(row.created_by || 'system'),
      createdAt: Number(row.created_at || 0),
    }));
  }

  public recordAudit(input: {
    taskId?: string;
    actorId: string;
    action: string;
    target: string;
    decision: string;
    reason: string;
    metadata?: Record<string, unknown>;
  }): void {
    const auditId = `sov_aud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO sov_audit_log (audit_id, task_id, actor_id, action, target, decision, reason, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        auditId,
        input.taskId || null,
        input.actorId,
        input.action,
        redactSecrets(input.target).slice(0, 240),
        input.decision,
        redactSecrets(input.reason).slice(0, 320),
        redactSecrets(JSON.stringify(input.metadata || {})).slice(0, 2000),
        Date.now(),
      );
  }

  public listAuditLogs(limit = 50): Array<Record<string, unknown>> {
    const rows = this.db
      .prepare('SELECT * FROM sov_audit_log ORDER BY created_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(200, limit))) as Array<Record<string, any>>;
    return rows.map((r) => ({
      auditId: String(r.audit_id),
      taskId: r.task_id ? String(r.task_id) : null,
      actorId: String(r.actor_id),
      action: String(r.action),
      target: String(r.target),
      decision: String(r.decision),
      reason: String(r.reason),
      createdAt: Number(r.created_at),
    }));
  }
}
