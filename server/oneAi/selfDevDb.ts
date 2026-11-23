import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export type SelfDevRunMode = 'plan' | 'autonomous';
export type SelfDevRunStatus =
  | 'running'
  | 'proposed'
  | 'applied_verified'
  | 'verification_failed'
  | 'rolled_back'
  | 'failed';

export interface SelfDevStepRecord {
  id: string;
  phase: 'scan' | 'inspect' | 'reason' | 'patch' | 'verify' | 'repair' | 'rollback' | 'complete';
  label: string;
  status: 'running' | 'completed' | 'failed';
  detail?: string;
  timestamp: string;
}

export interface SelfDevFileOperation {
  path: string;
  action: 'replace' | 'create' | 'overwrite';
  rationale?: string;
  searchBlock?: string;
  replaceBlock?: string;
  content?: string;
  diffPreview?: string;
  additions?: number;
  deletions?: number;
}

export interface SelfDevVerificationCommandResult {
  name: string;
  command: string;
  ok: boolean;
  exitCode: number;
  durationMs: number;
  output: string;
  diagnostics?: Array<{
    file: string;
    line: number;
    col: number;
    code: string;
    message: string;
  }>;
}

export interface SelfDevRunRecord {
  runId: string;
  userId: string;
  goal: string;
  mode: SelfDevRunMode;
  status: SelfDevRunStatus;
  providerUsed: string;
  diagnosis: string;
  plan: string[];
  inspectedFiles: string[];
  operations: SelfDevFileOperation[];
  steps: SelfDevStepRecord[];
  verification: {
    passed: boolean;
    checks: SelfDevVerificationCommandResult[];
    ranAt: string;
  } | null;
  repairAttempts: number;
  snapshotId: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SelfDevSnapshotFileEntry {
  path: string;
  existedBefore: boolean;
  beforeSha256: string | null;
  afterSha256: string | null;
  backupRelPath: string | null;
}

export interface SelfDevSnapshotRecord {
  snapshotId: string;
  runId: string | null;
  userId: string;
  summary: string;
  files: SelfDevSnapshotFileEntry[];
  status: 'active' | 'restored';
  createdAt: string;
  restoredAt: string | null;
}

export interface SelfDevBacklogItem {
  proposalId: string;
  title: string;
  category: 'architecture' | 'type_safety' | 'testing' | 'security' | 'performance' | 'ai_capability';
  severity: 'high' | 'medium' | 'low';
  evidence: string;
  targetFiles: string[];
  suggestedGoal: string;
  status: 'open' | 'in_progress' | 'completed' | 'dismissed';
  createdAt: string;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
const SELF_DEV_DB_PATH = process.env.EARTH_ONE_SELF_DEV_DB_FILE || path.join(DATA_DIR, 'self_dev.db');

export class SelfDevDatabase {
  private db: DatabaseSync;

  constructor(customPath?: string) {
    const finalPath = customPath || SELF_DEV_DB_PATH;
    const dir = path.dirname(finalPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(finalPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.initTables();
  }

  private initTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS self_dev_runs (
        run_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        goal TEXT NOT NULL,
        mode TEXT NOT NULL,
        status TEXT NOT NULL,
        provider_used TEXT NOT NULL DEFAULT 'none',
        diagnosis TEXT NOT NULL DEFAULT '',
        plan_json TEXT NOT NULL DEFAULT '[]',
        inspected_files_json TEXT NOT NULL DEFAULT '[]',
        operations_json TEXT NOT NULL DEFAULT '[]',
        steps_json TEXT NOT NULL DEFAULT '[]',
        verification_json TEXT,
        repair_attempts INTEGER NOT NULL DEFAULT 0,
        snapshot_id TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_self_dev_runs_time ON self_dev_runs(updated_at DESC);

      CREATE TABLE IF NOT EXISTS self_dev_snapshots (
        snapshot_id TEXT PRIMARY KEY,
        run_id TEXT,
        user_id TEXT NOT NULL,
        summary TEXT NOT NULL,
        files_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        restored_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_self_dev_snapshots_time ON self_dev_snapshots(created_at DESC);

      CREATE TABLE IF NOT EXISTS self_dev_backlog (
        proposal_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        severity TEXT NOT NULL,
        evidence TEXT NOT NULL,
        target_files_json TEXT NOT NULL DEFAULT '[]',
        suggested_goal TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  private mapRun(row: any): SelfDevRunRecord {
    const safeJson = <T>(raw: any, fallback: T): T => {
      if (!raw || typeof raw !== 'string') return fallback;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return fallback;
      }
    };
    return {
      runId: row.run_id,
      userId: row.user_id,
      goal: row.goal,
      mode: row.mode as SelfDevRunMode,
      status: row.status as SelfDevRunStatus,
      providerUsed: row.provider_used || 'none',
      diagnosis: row.diagnosis || '',
      plan: safeJson<string[]>(row.plan_json, []),
      inspectedFiles: safeJson<string[]>(row.inspected_files_json, []),
      operations: safeJson<SelfDevFileOperation[]>(row.operations_json, []),
      steps: safeJson<SelfDevStepRecord[]>(row.steps_json, []),
      verification: safeJson<SelfDevRunRecord['verification']>(row.verification_json, null),
      repairAttempts: Number(row.repair_attempts || 0),
      snapshotId: row.snapshot_id || null,
      errorMessage: row.error_message || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public upsertRun(run: SelfDevRunRecord) {
    this.db
      .prepare(
        `INSERT INTO self_dev_runs (
          run_id, user_id, goal, mode, status, provider_used, diagnosis,
          plan_json, inspected_files_json, operations_json, steps_json,
          verification_json, repair_attempts, snapshot_id, error_message,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET
          status = excluded.status,
          provider_used = excluded.provider_used,
          diagnosis = excluded.diagnosis,
          plan_json = excluded.plan_json,
          inspected_files_json = excluded.inspected_files_json,
          operations_json = excluded.operations_json,
          steps_json = excluded.steps_json,
          verification_json = excluded.verification_json,
          repair_attempts = excluded.repair_attempts,
          snapshot_id = excluded.snapshot_id,
          error_message = excluded.error_message,
          updated_at = excluded.updated_at`
      )
      .run(
        run.runId,
        run.userId,
        run.goal,
        run.mode,
        run.status,
        run.providerUsed,
        run.diagnosis,
        JSON.stringify(run.plan),
        JSON.stringify(run.inspectedFiles),
        JSON.stringify(run.operations),
        JSON.stringify(run.steps),
        run.verification ? JSON.stringify(run.verification) : null,
        run.repairAttempts,
        run.snapshotId,
        run.errorMessage,
        run.createdAt,
        run.updatedAt
      );
  }

  public getRun(runId: string): SelfDevRunRecord | null {
    const row = this.db.prepare('SELECT * FROM self_dev_runs WHERE run_id = ?').get(runId);
    return row ? this.mapRun(row) : null;
  }

  public listRuns(limit = 25): SelfDevRunRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM self_dev_runs ORDER BY updated_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(100, limit)));
    return rows.map((r) => this.mapRun(r));
  }

  public saveSnapshot(snap: SelfDevSnapshotRecord) {
    this.db
      .prepare(
        `INSERT INTO self_dev_snapshots (
          snapshot_id, run_id, user_id, summary, files_json, status, created_at, restored_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(snapshot_id) DO UPDATE SET
          files_json = excluded.files_json,
          status = excluded.status,
          restored_at = excluded.restored_at`
      )
      .run(
        snap.snapshotId,
        snap.runId,
        snap.userId,
        snap.summary,
        JSON.stringify(snap.files),
        snap.status,
        snap.createdAt,
        snap.restoredAt
      );
  }

  public getSnapshot(snapshotId: string): SelfDevSnapshotRecord | null {
    const row = this.db
      .prepare('SELECT * FROM self_dev_snapshots WHERE snapshot_id = ?')
      .get(snapshotId) as any;
    if (!row) return null;
    let files: SelfDevSnapshotFileEntry[] = [];
    try {
      files = JSON.parse(row.files_json || '[]');
    } catch {}
    return {
      snapshotId: row.snapshot_id,
      runId: row.run_id || null,
      userId: row.user_id,
      summary: row.summary,
      files,
      status: row.status === 'restored' ? 'restored' : 'active',
      createdAt: row.created_at,
      restoredAt: row.restored_at || null,
    };
  }

  public listSnapshots(limit = 25): SelfDevSnapshotRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM self_dev_snapshots ORDER BY created_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(100, limit))) as any[];
    return rows.map((row) => {
      let files: SelfDevSnapshotFileEntry[] = [];
      try {
        files = JSON.parse(row.files_json || '[]');
      } catch {}
      return {
        snapshotId: row.snapshot_id,
        runId: row.run_id || null,
        userId: row.user_id,
        summary: row.summary,
        files,
        status: row.status === 'restored' ? 'restored' : 'active',
        createdAt: row.created_at,
        restoredAt: row.restored_at || null,
      };
    });
  }

  public replaceOpenAuditBacklog(items: SelfDevBacklogItem[]) {
    this.db.prepare(`DELETE FROM self_dev_backlog WHERE status = 'open'`).run();
    const stmt = this.db.prepare(
      `INSERT INTO self_dev_backlog (
        proposal_id, title, category, severity, evidence, target_files_json,
        suggested_goal, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(proposal_id) DO UPDATE SET
        title = excluded.title,
        severity = excluded.severity,
        evidence = excluded.evidence,
        target_files_json = excluded.target_files_json,
        suggested_goal = excluded.suggested_goal,
        updated_at = excluded.updated_at`
    );
    for (const item of items) {
      stmt.run(
        item.proposalId,
        item.title,
        item.category,
        item.severity,
        item.evidence,
        JSON.stringify(item.targetFiles),
        item.suggestedGoal,
        item.status,
        item.createdAt,
        item.updatedAt
      );
    }
  }

  public updateBacklogStatus(proposalId: string, status: SelfDevBacklogItem['status']) {
    this.db
      .prepare(`UPDATE self_dev_backlog SET status = ?, updated_at = ? WHERE proposal_id = ?`)
      .run(status, new Date().toISOString(), proposalId);
  }

  public listBacklog(limit = 40): SelfDevBacklogItem[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM self_dev_backlog
         ORDER BY CASE status WHEN 'in_progress' THEN 0 WHEN 'open' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END,
                  CASE severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
                  updated_at DESC
         LIMIT ?`
      )
      .all(Math.max(1, Math.min(100, limit))) as any[];
    return rows.map((r) => {
      let targetFiles: string[] = [];
      try {
        targetFiles = JSON.parse(r.target_files_json || '[]');
      } catch {}
      return {
        proposalId: r.proposal_id,
        title: r.title,
        category: r.category,
        severity: r.severity,
        evidence: r.evidence,
        targetFiles,
        suggestedGoal: r.suggested_goal,
        status: r.status,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
    });
  }
}

export const selfDevDb = new SelfDevDatabase();
