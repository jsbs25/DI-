/**
 * ONE SOVEREIGN INTELLIGENCE · Phase 6 Skill Intelligence Engine
 *
 * Implements the full governed skill evolution lifecycle:
 *   1. Detect capability gap           7. Functional test suite in isolated `node:vm` sandbox
 *   2. Search existing published skills 8. Performance/latency benchmark
 *   3. Research / specify candidate    9. Least-privilege permission scope audit
 *   4. Register versioned candidate   10. Submit for human approval (`pending_approval`)
 *   5. Isolated sandbox execution     11. Publish ONLY after explicit human approval (`published`)
 *   6. Static security scan           12. Live telemetry monitoring & instant version rollback
 *
 * Hard Security Invariant:
 *   NO unverified or unapproved candidate skill may EVER execute in production!
 */
import crypto from 'node:crypto';
import vm from 'node:vm';
import type { DatabaseSync } from 'node:sqlite';
import type { PermissionTier } from '../agentSecurity/permissions.ts';
import { getSharedSovereignCoreDb } from './db.ts';
import type { SecurityGovernanceEngine } from './securityGovernance.ts';
import { SOVEREIGN_MODULE_VERSIONS, type SovereignPrincipal } from './types.ts';

export type SkillStatus = 'candidate' | 'validated' | 'pending_approval' | 'published' | 'rejected' | 'rolled_back';

export interface SkillTestCase {
  name: string;
  input: Record<string, unknown>;
  expectedContains?: string;
  expectedKey?: string;
  /** Optional deterministic scope assertion: every output array item must reference an input allowlist value. */
  allowedArrayItems?: {
    outputKey: string;
    itemKey?: string;
    inputKey: string;
    minItems?: number;
    maxItems?: number;
  };
}

export interface SkillValidationReport {
  passed: boolean;
  securityPassed: boolean;
  securityFindings: string[];
  permissionPassed: boolean;
  functionalPassed: boolean;
  passedTests: number;
  totalTests: number;
  avgLatencyMs: number;
  perfPassed: boolean;
  checkedAt: number;
}

export interface SovereignSkillRecord {
  skillId: string;
  slug: string;
  version: number;
  name: string;
  description: string;
  source: string;
  permissions: { requiredTier: PermissionTier; allowNetwork: boolean; allowFilesystem: boolean };
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  dependencies: string[];
  codeBody: string;
  tests: SkillTestCase[];
  riskLevel: 'low' | 'medium' | 'high';
  status: SkillStatus;
  validationReport: SkillValidationReport | null;
  usageCount: number;
  successCount: number;
  avgLatencyMs: number;
  approvedBy: string | null;
  createdAt: number;
  updatedAt: number;
}

const FORBIDDEN_SKILL_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /\b(?:require|import\s*\(|process\.|child_process|fs\.|eval\s*\(|Function\s*\(|globalThis\b)/, reason: 'Forbidden host runtime or dynamic code execution access' },
  { re: /\b(?:fetch\s*\(|XMLHttpRequest|WebSocket|http\.|https\.|net\.|dgram\.)/, reason: 'Direct network call disallowed inside pure sandboxed skill' },
  { re: /constructor\s*\.\s*constructor|__proto__|prototype\s*\[/, reason: 'Prototype pollution / sandbox escape attempt' },
  { re: /env\.|GEMINI_API_KEY|DEEPSEEK_API_KEY|BOSS_PASSWORD/, reason: 'Secret or environment access attempt' },
];

function hydrateSkill(row: Record<string, any>): SovereignSkillRecord {
  const parse = (raw: unknown, fallback: any) => {
    try {
      return raw ? JSON.parse(String(raw)) : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    skillId: String(row.skill_id),
    slug: String(row.slug),
    version: Number(row.version || 1),
    name: String(row.name),
    description: String(row.description),
    source: String(row.source),
    permissions: parse(row.permissions_json, { requiredTier: 'read', allowNetwork: false, allowFilesystem: false }),
    inputSchema: parse(row.input_schema_json, {}),
    outputSchema: parse(row.output_schema_json, {}),
    dependencies: parse(row.dependencies_json, []),
    codeBody: String(row.code_body),
    tests: parse(row.tests_json, []),
    riskLevel: (row.risk_level || 'low') as SovereignSkillRecord['riskLevel'],
    status: String(row.status) as SkillStatus,
    validationReport: row.validation_report_json ? parse(row.validation_report_json, null) : null,
    usageCount: Number(row.usage_count || 0),
    successCount: Number(row.success_count || 0),
    avgLatencyMs: Number(row.avg_latency_ms || 0),
    approvedBy: row.approved_by ? String(row.approved_by) : null,
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

function runSkillInZeroPrivilegeSandbox(codeBody: string, input: Record<string, unknown>, timeoutMs = 400): unknown {
  // Null-prototype context with zero Node globals (no process, fs, require, fetch, Buffer)
  const sandbox = Object.create(null);
  sandbox.INPUT = JSON.parse(JSON.stringify(input || {}));
  sandbox.Math = Math;
  sandbox.JSON = JSON;
  sandbox.Number = Number;
  sandbox.String = String;
  sandbox.Boolean = Boolean;
  sandbox.Array = Array;
  sandbox.Object = Object;
  sandbox.Date = Date;
  sandbox.RegExp = RegExp;
  sandbox.RESULT = null;

  const wrapped = `"use strict";\nconst run = (input) => {\n${codeBody}\n};\nRESULT = run(INPUT);`;
  const script = new vm.Script(wrapped);
  const ctx = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  script.runInContext(ctx, { timeout: timeoutMs });
  return JSON.parse(JSON.stringify(sandbox.RESULT ?? null));
}

export class SkillIntelligenceEngine {
  public readonly version = SOVEREIGN_MODULE_VERSIONS.skillIntelligence;
  private readonly db: DatabaseSync;
  private readonly governance: SecurityGovernanceEngine;

  constructor(governance: SecurityGovernanceEngine, db?: DatabaseSync) {
    this.governance = governance;
    this.db = db || getSharedSovereignCoreDb();
  }

  public searchPublishedSkills(query: string): SovereignSkillRecord[] {
    const q = String(query || '').trim().toLowerCase();
    const rows = this.db
      .prepare("SELECT * FROM sov_skills WHERE status = 'published' ORDER BY usage_count DESC, version DESC")
      .all() as Array<Record<string, any>>;
    const all = rows.map(hydrateSkill);
    if (!q) return all;
    return all.filter(
      (s) =>
        s.slug.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q),
    );
  }

  public proposeCandidateSkill(input: {
    slug: string;
    name: string;
    description: string;
    source: string;
    permissions?: { requiredTier: PermissionTier; allowNetwork: boolean; allowFilesystem: boolean };
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    dependencies?: string[];
    codeBody: string;
    tests: SkillTestCase[];
    riskLevel?: 'low' | 'medium' | 'high';
  }): SovereignSkillRecord {
    const slug = input.slug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    if (!slug || !input.codeBody.trim()) throw new Error('Skill slug and codeBody are required.');

    const maxVerRow = this.db
      .prepare('SELECT COALESCE(MAX(version), 0) AS max_ver FROM sov_skills WHERE slug = ?')
      .get(slug) as { max_ver?: number } | undefined;
    const version = Number(maxVerRow?.max_ver || 0) + 1;
    const skillId = `sov_skl_${slug}_v${version}_${crypto.randomBytes(3).toString('hex')}`;
    const now = Date.now();
    const perms = input.permissions || { requiredTier: 'read', allowNetwork: false, allowFilesystem: false };

    this.db
      .prepare(
        `INSERT INTO sov_skills
          (skill_id, slug, version, name, description, source, permissions_json, input_schema_json, output_schema_json,
           dependencies_json, code_body, tests_json, risk_level, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'candidate', ?, ?)`,
      )
      .run(
        skillId,
        slug,
        version,
        input.name.trim(),
        input.description.trim(),
        input.source.trim(),
        JSON.stringify(perms),
        JSON.stringify(input.inputSchema || {}),
        JSON.stringify(input.outputSchema || {}),
        JSON.stringify(input.dependencies || []),
        input.codeBody,
        JSON.stringify(input.tests || []),
        input.riskLevel || 'low',
        now,
        now,
      );

    return this.getSkillById(skillId)!;
  }

  public getSkillById(skillId: string): SovereignSkillRecord | null {
    const row = this.db.prepare('SELECT * FROM sov_skills WHERE skill_id = ?').get(skillId) as Record<string, any> | undefined;
    return row ? hydrateSkill(row) : null;
  }

  /** Finds the latest version of a deterministic task-scoped skill slug for retry recovery. */
  public findLatestSkillBySlug(slug: string): SovereignSkillRecord | null {
    const cleanSlug = String(slug || '').trim().toLowerCase();
    if (!cleanSlug) return null;
    const row = this.db
      .prepare('SELECT * FROM sov_skills WHERE slug = ? ORDER BY version DESC LIMIT 1')
      .get(cleanSlug) as Record<string, any> | undefined;
    return row ? hydrateSkill(row) : null;
  }

  /**
   * 4-gate isolated validation gauntlet: Static Security -> Permission Scope -> Functional Tests -> Performance Benchmark.
   */
  public validateCandidateSkill(skillId: string): { skill: SovereignSkillRecord; report: SkillValidationReport } {
    const skill = this.getSkillById(skillId);
    if (!skill) throw new Error(`Skill not found: ${skillId}`);

    // Gate 1: Static security scan
    const securityFindings: string[] = [];
    for (const rule of FORBIDDEN_SKILL_PATTERNS) {
      if (rule.re.test(skill.codeBody)) {
        securityFindings.push(rule.reason);
      }
    }
    const securityPassed = securityFindings.length === 0;

    // Gate 2: Least-privilege permission scope check
    const permissionPassed =
      !skill.permissions.allowNetwork &&
      !skill.permissions.allowFilesystem &&
      (skill.permissions.requiredTier === 'read' || skill.permissions.requiredTier === 'dev');

    // Gate 3 & 4: Isolated functional tests + latency benchmark
    let passedTests = 0;
    const latencies: number[] = [];
    const totalTests = skill.tests.length;

    if (securityPassed && totalTests > 0) {
      for (const tc of skill.tests) {
        const t0 = Date.now();
        try {
          const out = runSkillInZeroPrivilegeSandbox(skill.codeBody, tc.input, 400);
          const dt = Math.max(1, Date.now() - t0);
          latencies.push(dt);
          const serialized = JSON.stringify(out);
          const containsOk = !tc.expectedContains || serialized.includes(tc.expectedContains);
          const keyOk = !tc.expectedKey || (out && typeof out === 'object' && tc.expectedKey in (out as Record<string, unknown>));
          let scopeOk = true;
          if (tc.allowedArrayItems) {
            const spec = tc.allowedArrayItems;
            const outputObject = out && typeof out === 'object' ? out as Record<string, unknown> : {};
            const outputItems = outputObject[spec.outputKey];
            const allowedValues = tc.input[spec.inputKey];
            scopeOk =
              Array.isArray(outputItems) &&
              outputItems.length >= (spec.minItems ?? 1) &&
              outputItems.length <= (spec.maxItems ?? 12) &&
              Array.isArray(allowedValues) &&
              outputItems.every((item) => {
                const candidate = spec.itemKey
                  ? item && typeof item === 'object'
                    ? (item as Record<string, unknown>)[spec.itemKey]
                    : undefined
                  : item;
                return typeof candidate === 'string' && allowedValues.includes(candidate);
              });
          }
          if (containsOk && keyOk && scopeOk) passedTests += 1;
        } catch {
          latencies.push(Math.max(1, Date.now() - t0));
        }
      }
    }

    const functionalPassed = totalTests > 0 && passedTests === totalTests;
    const avgLatencyMs =
      latencies.length > 0 ? Number((latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(2)) : 0;
    const perfPassed = avgLatencyMs <= 250;
    const passed = securityPassed && permissionPassed && functionalPassed && perfPassed;

    const report: SkillValidationReport = {
      passed,
      securityPassed,
      securityFindings,
      permissionPassed,
      functionalPassed,
      passedTests,
      totalTests,
      avgLatencyMs,
      perfPassed,
      checkedAt: Date.now(),
    };

    const nextStatus: SkillStatus = passed ? 'pending_approval' : 'rejected';
    this.db
      .prepare('UPDATE sov_skills SET status = ?, validation_report_json = ?, avg_latency_ms = ?, updated_at = ? WHERE skill_id = ?')
      .run(nextStatus, JSON.stringify(report), avgLatencyMs, Date.now(), skillId);

    this.governance.recordAudit({
      actorId: 'skill_intelligence',
      action: 'skill_validated',
      target: skillId,
      decision: passed ? 'pending_approval' : 'rejected',
      reason: passed ? 'Passed security, permission, functional, and latency checks' : `Failed validation: ${securityFindings.join('; ') || `${passedTests}/${totalTests} tests`}`,
    });

    return { skill: this.getSkillById(skillId)!, report };
  }

  /**
   * Publishes a validated skill ONLY with explicit human approval + saves rollback snapshot.
   */
  public approveAndPublishSkill(skillId: string, approver: SovereignPrincipal): SovereignSkillRecord {
    const skill = this.getSkillById(skillId);
    if (!skill) throw new Error(`Skill not found: ${skillId}`);
    if (skill.status !== 'pending_approval' || !skill.validationReport?.passed) {
      throw new Error('Only validated skills in pending_approval status may be published.');
    }
    if (!approver.isBoss) {
      throw new Error('Boss authorization is required to publish skills.');
    }

    this.governance.saveRollbackSnapshot({
      entityType: 'skill',
      entityId: skill.slug,
      version: skill.version,
      state: { previousPublished: this.searchPublishedSkills(skill.slug).map((s) => s.skillId) },
      createdBy: approver.userId,
    });

    const now = Date.now();
    this.db
      .prepare("UPDATE sov_skills SET status = 'published', approved_by = ?, updated_at = ? WHERE skill_id = ?")
      .run(approver.userId, now, skillId);

    this.governance.recordAudit({
      actorId: approver.userId,
      action: 'skill_published',
      target: skillId,
      decision: 'allowed',
      reason: `Published ${skill.slug}@v${skill.version}`,
    });

    return this.getSkillById(skillId)!;
  }

  public rollbackSkill(skillId: string, actor: SovereignPrincipal, reason = 'Manual rollback'): SovereignSkillRecord {
    const skill = this.getSkillById(skillId);
    if (!skill) throw new Error(`Skill not found: ${skillId}`);
    if (!actor.isBoss) {
      throw new Error('Boss authorization is required to roll back skills.');
    }
    this.db
      .prepare("UPDATE sov_skills SET status = 'rolled_back', updated_at = ? WHERE skill_id = ?")
      .run(Date.now(), skillId);
    this.governance.recordAudit({
      actorId: actor.userId,
      action: 'skill_rollback',
      target: skillId,
      decision: 'allowed',
      reason,
    });
    return this.getSkillById(skillId)!;
  }

  /**
   * Executes ONLY `published` skills inside the zero-privilege sandbox; rejects any unverified/candidate skill.
   */
  public executePublishedSkill(
    skillId: string,
    input: Record<string, unknown>,
  ): { ok: boolean; output?: unknown; latencyMs: number; error?: string } {
    const skill = this.getSkillById(skillId);
    if (!skill) return { ok: false, latencyMs: 0, error: 'Skill not found' };
    if (skill.status !== 'published' || !skill.validationReport?.passed) {
      return {
        ok: false,
        latencyMs: 0,
        error: `Blocked execution of unverified/unapproved skill (status=${skill.status}).`,
      };
    }

    const t0 = Date.now();
    try {
      const output = runSkillInZeroPrivilegeSandbox(skill.codeBody, input, 500);
      const latencyMs = Math.max(1, Date.now() - t0);

      // Re-check the current invocation's scope, not only the test fixture used
      // at approval time. A published playbook can never emit a tool outside the
      // allowlist supplied by the caller for this exact execution.
      if (skill.tests.some((testCase) => {
        const spec = testCase.allowedArrayItems;
        if (!spec) return false;
        const outputObject = output && typeof output === 'object' ? output as Record<string, unknown> : {};
        const outputItems = outputObject[spec.outputKey];
        const allowedValues = input[spec.inputKey];
        return !(
          Array.isArray(outputItems) &&
          outputItems.length >= (spec.minItems ?? 1) &&
          outputItems.length <= (spec.maxItems ?? 12) &&
          Array.isArray(allowedValues) &&
          outputItems.every((item) => {
            const candidate = spec.itemKey
              ? item && typeof item === 'object'
                ? (item as Record<string, unknown>)[spec.itemKey]
                : undefined
              : item;
            return typeof candidate === 'string' && allowedValues.includes(candidate);
          })
        );
      })) {
        this.db
          .prepare('UPDATE sov_skills SET usage_count = usage_count + 1, updated_at = ? WHERE skill_id = ?')
          .run(Date.now(), skillId);
        this.governance.recordAudit({
          actorId: 'skill_intelligence',
          action: 'skill_runtime_scope_rejected',
          target: skillId,
          decision: 'blocked',
          reason: 'Published skill output referenced a tool outside the current invocation allowlist.',
        });
        return {
          ok: false,
          latencyMs,
          error: 'Skill output violated the current tool allowlist and was blocked at runtime.',
        };
      }

      const nextUsage = skill.usageCount + 1;
      const nextAvg = Number(((skill.avgLatencyMs * skill.usageCount + latencyMs) / nextUsage).toFixed(2));
      this.db
        .prepare('UPDATE sov_skills SET usage_count = ?, success_count = success_count + 1, avg_latency_ms = ?, updated_at = ? WHERE skill_id = ?')
        .run(nextUsage, nextAvg, Date.now(), skillId);
      return { ok: true, output, latencyMs };
    } catch (err: any) {
      const latencyMs = Math.max(1, Date.now() - t0);
      this.db
        .prepare('UPDATE sov_skills SET usage_count = usage_count + 1, updated_at = ? WHERE skill_id = ?')
        .run(Date.now(), skillId);
      return { ok: false, latencyMs, error: String(err?.message || 'Sandbox execution error') };
    }
  }
}
