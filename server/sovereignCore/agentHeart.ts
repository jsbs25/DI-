/**
 * ONE Agent OS · The Heart
 *
 * The central runtime supervisor for the agent's organs:
 * - one durable pulse and health state
 * - organ registry with criticality and health probes
 * - activity/failure journal
 * - watchdog health aggregation
 *
 * This is not a model and does not execute tools. It keeps the body coordinated,
 * detects degraded organs, and exposes truthful system health.
 */
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSharedSovereignCoreDb } from './db.ts';

export type AgentOrganStatus =
  | 'booting'
  | 'ready'
  | 'standby'
  | 'degraded'
  | 'offline'
  | 'blocked'
  | 'not_integrated';

export type AgentHeartStatus = 'starting' | 'healthy' | 'degraded' | 'critical' | 'stopped';

export interface AgentOrganDefinition {
  id: string;
  name: string;
  system: string;
  critical?: boolean;
  initialStatus?: AgentOrganStatus;
  details?: Record<string, unknown>;
  healthCheck?: () => AgentOrganHealth;
}

export interface AgentOrganHealth {
  status: AgentOrganStatus;
  detail?: string;
}

export interface AgentOrganSnapshot {
  id: string;
  name: string;
  system: string;
  critical: boolean;
  status: AgentOrganStatus;
  pulseCount: number;
  lastActivityAt: number | null;
  lastActivityType: string | null;
  lastError: string | null;
  details: Record<string, unknown>;
  updatedAt: number;
}

export interface AgentHeartSnapshot {
  status: AgentHeartStatus;
  runtimeId: string;
  pulseCount: number;
  lastPulseAt: number;
  startedAt: number;
  organs: AgentOrganSnapshot[];
  organCounts: Record<AgentOrganStatus, number>;
  taskCounts: Record<string, number>;
  pendingApprovals: number;
}

const ORGAN_STATUSES: readonly AgentOrganStatus[] = [
  'booting', 'ready', 'standby', 'degraded', 'offline', 'blocked', 'not_integrated',
];

function parseObject(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export class AgentHeart {
  private readonly db: DatabaseSync;
  private readonly runtimeId: string;
  private readonly probes = new Map<string, () => AgentOrganHealth>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly intervalMs: number;
  private pulsesSinceTrim = 0;

  constructor(db: DatabaseSync, opts?: { runtimeId?: string; intervalMs?: number }) {
    this.db = db;
    this.runtimeId = opts?.runtimeId || `one_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
    this.intervalMs = Math.max(1_000, Math.min(60_000, opts?.intervalMs ?? 5_000));
    this.ensureSchema();
  }

  private ensureSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sov_agent_heart (
        singleton_id INTEGER PRIMARY KEY CHECK(singleton_id = 1),
        runtime_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'stopped',
        pulse_count INTEGER NOT NULL DEFAULT 0,
        last_pulse_at INTEGER NOT NULL DEFAULT 0,
        started_at INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sov_agent_organs (
        organ_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        system TEXT NOT NULL,
        critical INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        pulse_count INTEGER NOT NULL DEFAULT 0,
        last_activity_at INTEGER,
        last_activity_type TEXT,
        last_error TEXT,
        details_json TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sov_agent_heart_pulses (
        pulse_id TEXT PRIMARY KEY,
        runtime_id TEXT NOT NULL,
        organ_id TEXT,
        pulse_type TEXT NOT NULL,
        detail_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sov_agent_heart_pulses_created
        ON sov_agent_heart_pulses(created_at DESC);
    `);
  }

  public registerOrgan(organ: AgentOrganDefinition): void {
    const id = String(organ.id || '').trim();
    if (!id) throw new Error('Organ id is required.');
    const status = organ.initialStatus || 'booting';
    if (!ORGAN_STATUSES.includes(status)) throw new Error(`Invalid organ status: ${status}`);
    const now = Date.now();
    this.probes.set(id, organ.healthCheck || (() => ({ status })));
    this.db.prepare(`
      INSERT INTO sov_agent_organs
        (organ_id, name, system, critical, status, details_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(organ_id) DO UPDATE SET
        name = excluded.name,
        system = excluded.system,
        critical = excluded.critical,
        details_json = excluded.details_json,
        updated_at = excluded.updated_at
    `).run(
      id,
      String(organ.name || id).slice(0, 100),
      String(organ.system || 'core').slice(0, 80),
      organ.critical ? 1 : 0,
      status,
      JSON.stringify(organ.details || {}),
      now,
    );
    this.recordPulse(id, 'organ_registered', { status, critical: Boolean(organ.critical) });
  }

  public setOrganStatus(
    organId: string,
    status: AgentOrganStatus,
    detail?: string,
    details?: Record<string, unknown>,
  ): boolean {
    if (!ORGAN_STATUSES.includes(status)) return false;
    const current = this.db.prepare(
      'SELECT status, last_error FROM sov_agent_organs WHERE organ_id = ?',
    ).get(organId) as { status?: string; last_error?: string | null } | undefined;
    if (!current) return false;
    const nextError =
      status === 'degraded' || status === 'offline' || status === 'blocked'
        ? String(detail || status).slice(0, 500)
        : null;
    const changed = current.status !== status || (current.last_error || null) !== nextError || Boolean(details);
    const now = Date.now();
    this.db.prepare(`
      UPDATE sov_agent_organs
      SET status = ?,
          last_error = ?,
          details_json = CASE WHEN ? IS NULL THEN details_json ELSE ? END,
          updated_at = ?
      WHERE organ_id = ?
    `).run(
      status,
      nextError,
      details ? 1 : null,
      details ? JSON.stringify(details) : null,
      now,
      organId,
    );
    if (changed) this.recordPulse(organId, 'status_changed', { status, detail: nextError });
    return true;
  }

  public recordActivity(
    organId: string,
    activityType: string,
    details: Record<string, unknown> = {},
  ): boolean {
    const now = Date.now();
    const result = this.db.prepare(`
      UPDATE sov_agent_organs
      SET pulse_count = pulse_count + 1,
          last_activity_at = ?,
          last_activity_type = ?,
          updated_at = ?
      WHERE organ_id = ?
    `).run(now, String(activityType || 'activity').slice(0, 80), now, organId);
    if (Number(result.changes || 0) < 1) return false;
    this.recordPulse(organId, activityType, details);
    return true;
  }

  private recordPulse(organId: string | null, pulseType: string, details: Record<string, unknown>): void {
    this.db.prepare(`
      INSERT INTO sov_agent_heart_pulses (pulse_id, runtime_id, organ_id, pulse_type, detail_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      `hp_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      this.runtimeId,
      organId,
      String(pulseType || 'pulse').slice(0, 80),
      JSON.stringify(details).slice(0, 4000),
      Date.now(),
    );
    this.pulsesSinceTrim += 1;
    if (this.pulsesSinceTrim >= 256) {
      this.pulsesSinceTrim = 0;
      this.db.exec(`
        DELETE FROM sov_agent_heart_pulses
        WHERE pulse_id NOT IN (
          SELECT pulse_id FROM sov_agent_heart_pulses
          ORDER BY created_at DESC
          LIMIT 20000
        )
      `);
    }
  }

  private aggregateStatus(): AgentHeartStatus {
    const organs = this.db.prepare(
      'SELECT critical, status FROM sov_agent_organs',
    ).all() as Array<{ critical: number; status: string }>;
    const criticalFailure = organs.some((o) =>
      Number(o.critical) === 1 && ['offline', 'blocked', 'not_integrated'].includes(o.status),
    );
    if (criticalFailure) return 'critical';
    const degraded = organs.some((o) =>
      ['booting', 'degraded', 'offline', 'blocked', 'not_integrated'].includes(o.status),
    );
    return degraded ? 'degraded' : 'healthy';
  }

  public pulse(): AgentHeartStatus {
    const now = Date.now();
    this.db.prepare(`
      INSERT INTO sov_agent_heart
        (singleton_id, runtime_id, status, pulse_count, last_pulse_at, started_at, updated_at)
      VALUES (1, ?, 'starting', 0, 0, ?, ?)
      ON CONFLICT(singleton_id) DO NOTHING
    `).run(this.runtimeId, now, now);

    // Probe only components that have registered a real local health check.
    for (const [organId, probe] of this.probes.entries()) {
      try {
        const outcome = probe();
        if (!outcome || !ORGAN_STATUSES.includes(outcome.status)) {
          this.setOrganStatus(organId, 'degraded', 'Health probe returned an invalid status.');
        } else {
          this.setOrganStatus(organId, outcome.status, outcome.detail);
        }
      } catch (err) {
        this.setOrganStatus(organId, 'degraded', String((err as Error)?.message || err));
      }
    }

    const status = this.aggregateStatus();
    this.db.prepare(`
      UPDATE sov_agent_heart
      SET runtime_id = ?,
          status = ?,
          pulse_count = pulse_count + 1,
          last_pulse_at = ?,
          started_at = CASE WHEN started_at = 0 THEN ? ELSE started_at END,
          updated_at = ?
      WHERE singleton_id = 1
    `).run(this.runtimeId, status, now, now, now);
    this.recordPulse(null, 'heart_pulse', { status });
    return status;
  }

  public start(): void {
    if (this.timer) return;
    this.pulse();
    this.timer = setInterval(() => {
      try {
        this.pulse();
      } catch (err) {
        this.db.prepare(`
          UPDATE sov_agent_heart
          SET status = 'critical', updated_at = ?
          WHERE singleton_id = 1
        `).run(Date.now());
        this.recordPulse(null, 'heart_failure', {
          error: String((err as Error)?.message || err).slice(0, 500),
        });
      }
    }, this.intervalMs);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.db.prepare(
      "UPDATE sov_agent_heart SET status = 'stopped', updated_at = ? WHERE singleton_id = 1",
    ).run(Date.now());
  }

  public getSnapshot(): AgentHeartSnapshot {
    const row = this.db.prepare(
      'SELECT * FROM sov_agent_heart WHERE singleton_id = 1',
    ).get() as Record<string, unknown> | undefined;

    const organs = (this.db.prepare(
      'SELECT * FROM sov_agent_organs ORDER BY critical DESC, system ASC, organ_id ASC',
    ).all() as Array<Record<string, unknown>>).map((r): AgentOrganSnapshot => ({
      id: String(r.organ_id),
      name: String(r.name),
      system: String(r.system),
      critical: Boolean(r.critical),
      status: String(r.status) as AgentOrganStatus,
      pulseCount: Number(r.pulse_count) || 0,
      lastActivityAt: r.last_activity_at == null ? null : Number(r.last_activity_at),
      lastActivityType: r.last_activity_type == null ? null : String(r.last_activity_type),
      lastError: r.last_error == null ? null : String(r.last_error),
      details: parseObject(r.details_json),
      updatedAt: Number(r.updated_at) || 0,
    }));

    const organCounts = Object.fromEntries(ORGAN_STATUSES.map((s) => [s, 0])) as Record<AgentOrganStatus, number>;
    for (const organ of organs) organCounts[organ.status] += 1;

    const taskRows = this.db.prepare(
      'SELECT status, COUNT(*) AS count FROM sov_tasks GROUP BY status',
    ).all() as Array<{ status: string; count: number }>;
    const taskCounts: Record<string, number> = {};
    for (const task of taskRows) taskCounts[String(task.status)] = Number(task.count) || 0;

    const approvalRow = this.db.prepare(
      "SELECT COUNT(*) AS count FROM sov_approvals WHERE status = 'pending'",
    ).get() as { count?: number } | undefined;

    return {
      status: String(row?.status || 'stopped') as AgentHeartStatus,
      runtimeId: String(row?.runtime_id || this.runtimeId),
      pulseCount: Number(row?.pulse_count) || 0,
      lastPulseAt: Number(row?.last_pulse_at) || 0,
      startedAt: Number(row?.started_at) || 0,
      organs,
      organCounts,
      taskCounts,
      pendingApprovals: Number(approvalRow?.count) || 0,
    };
  }
}


let sharedAgentHeart: AgentHeart | null = null;

export function getSharedAgentHeart(): AgentHeart {
  if (!sharedAgentHeart) {
    sharedAgentHeart = new AgentHeart(getSharedSovereignCoreDb());
  }
  return sharedAgentHeart;
}
