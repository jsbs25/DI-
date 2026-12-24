/**
 * ONE SOVEREIGN INTELLIGENCE · Persistent SQLite WAL Storage Layer
 *
 * Non-destructive isolated database (`server_data/one_sovereign_core.db`) with
 * support for in-memory `:memory:` instances in unit/security/acceptance tests.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_DATA_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
const DEFAULT_DB_PATH = process.env.ONE_SOVEREIGN_CORE_DB_FILE || path.join(DEFAULT_DATA_DIR, 'one_sovereign_core.db');

let sharedDb: DatabaseSync | null = null;

export function createSovereignCoreDb(customPath?: string): DatabaseSync {
  const target = customPath || DEFAULT_DB_PATH;
  if (target !== ':memory:') {
    const dir = path.dirname(target);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  const db = new DatabaseSync(target);
  if (target !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  initSovereignCoreSchema(db);
  return db;
}

export function getSharedSovereignCoreDb(): DatabaseSync {
  if (!sharedDb) {
    sharedDb = createSovereignCoreDb();
  }
  return sharedDb;
}

function initSovereignCoreSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sov_tasks (
      task_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      isolation_namespace TEXT NOT NULL,
      idempotency_key TEXT,
      goal TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'created',
      priority INTEGER NOT NULL DEFAULT 5,
      max_steps INTEGER NOT NULL DEFAULT 20,
      steps_completed INTEGER NOT NULL DEFAULT 0,
      deadline_at INTEGER NOT NULL,
      plan_json TEXT,
      checkpoint_json TEXT,
      report_json TEXT,
      last_error TEXT,
      recovery_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      finished_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sov_tasks_idem
      ON sov_tasks (owner_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_sov_tasks_owner_status
      ON sov_tasks (owner_id, status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS sov_events (
      event_id TEXT PRIMARY KEY,
      seq INTEGER NOT NULL,
      task_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      idempotency_key TEXT,
      module TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sov_events_task_seq
      ON sov_events (task_id, seq);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sov_events_idem
      ON sov_events (task_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_sov_events_type
      ON sov_events (event_type, created_at DESC);

    CREATE TABLE IF NOT EXISTS sov_approvals (
      approval_id TEXT PRIMARY KEY,
      task_id TEXT,
      owner_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL,
      high_risk_category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      requested_by TEXT NOT NULL,
      decided_by TEXT,
      reason TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      decided_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS sov_audit_log (
      audit_id TEXT PRIMARY KEY,
      task_id TEXT,
      actor_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL,
      decision TEXT NOT NULL,
      reason TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sov_audit_created
      ON sov_audit_log (created_at DESC);

    CREATE TABLE IF NOT EXISTS sov_rollback_snapshots (
      snapshot_id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      state_json TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sov_memories (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      isolation_namespace TEXT NOT NULL,
      plane TEXT NOT NULL,
      epistemic_kind TEXT NOT NULL,
      privacy_boundary TEXT NOT NULL DEFAULT 'private_owner',
      allow_training INTEGER NOT NULL DEFAULT 0,
      content TEXT NOT NULL,
      canonical_key TEXT NOT NULL,
      keywords TEXT NOT NULL DEFAULT '',
      provenance TEXT NOT NULL DEFAULT 'user',
      confidence REAL NOT NULL DEFAULT 0.85,
      importance REAL NOT NULL DEFAULT 5.0,
      decay_factor REAL NOT NULL DEFAULT 1.0,
      recall_count INTEGER NOT NULL DEFAULT 0,
      version INTEGER NOT NULL DEFAULT 1,
      supersedes_id TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_recalled_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sov_memories_owner_plane
      ON sov_memories (owner_id, isolation_namespace, plane, status);

    CREATE TABLE IF NOT EXISTS sov_skills (
      skill_id TEXT PRIMARY KEY,
      slug TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      source TEXT NOT NULL,
      permissions_json TEXT NOT NULL,
      input_schema_json TEXT NOT NULL,
      output_schema_json TEXT NOT NULL,
      dependencies_json TEXT NOT NULL DEFAULT '[]',
      code_body TEXT NOT NULL,
      tests_json TEXT NOT NULL DEFAULT '[]',
      risk_level TEXT NOT NULL DEFAULT 'low',
      status TEXT NOT NULL DEFAULT 'candidate',
      validation_report_json TEXT,
      usage_count INTEGER NOT NULL DEFAULT 0,
      success_count INTEGER NOT NULL DEFAULT 0,
      avg_latency_ms REAL NOT NULL DEFAULT 0,
      approved_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(slug, version)
    );

    CREATE TABLE IF NOT EXISTS sov_world_predictions (
      prediction_id TEXT PRIMARY KEY,
      task_id TEXT,
      action_type TEXT NOT NULL,
      target TEXT NOT NULL,
      state_before_json TEXT NOT NULL,
      predicted_after_json TEXT NOT NULL,
      risk_score REAL NOT NULL,
      uncertainty REAL NOT NULL,
      reversible INTEGER NOT NULL DEFAULT 1,
      actual_outcome_json TEXT,
      calibration_error REAL,
      created_at INTEGER NOT NULL,
      reconciled_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS sov_research_runs (
      research_id TEXT PRIMARY KEY,
      task_id TEXT,
      owner_id TEXT NOT NULL,
      question TEXT NOT NULL,
      hypotheses_json TEXT NOT NULL,
      sources_json TEXT NOT NULL,
      experiments_json TEXT NOT NULL,
      failures_json TEXT NOT NULL,
      report_markdown TEXT NOT NULL,
      proposals_json TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sov_benchmarks (
      run_id TEXT PRIMARY KEY,
      system_version TEXT NOT NULL,
      suite_kind TEXT NOT NULL,
      generator_model_id TEXT NOT NULL,
      judge_model_id TEXT NOT NULL,
      metrics_json TEXT NOT NULL,
      cases_json TEXT NOT NULL,
      overall_score REAL NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sov_evolution_proposals (
      proposal_id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      hypothesis TEXT NOT NULL,
      evidence_task_ids_json TEXT NOT NULL,
      patch_spec_json TEXT NOT NULL,
      regression_test_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_approval',
      approved_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS one_agent_factory_agents (
      agent_id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      team_id TEXT,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      archetype TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      capabilities_json TEXT NOT NULL DEFAULT '[]',
      allowed_tools_json TEXT NOT NULL DEFAULT '[]',
      permission_tier TEXT NOT NULL DEFAULT 'read',
      version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'testing',
      sandbox_score REAL NOT NULL DEFAULT 0,
      sandbox_report_json TEXT NOT NULL DEFAULT '{}',
      tasks_completed INTEGER NOT NULL DEFAULT 0,
      tasks_failed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_one_factory_agents_owner
      ON one_agent_factory_agents (owner_id, status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS one_agent_factory_teams (
      team_id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL,
      mission TEXT NOT NULL,
      supervisor_agent_id TEXT,
      member_ids_json TEXT NOT NULL DEFAULT '[]',
      schedule_id TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      runs_count INTEGER NOT NULL DEFAULT 0,
      last_summary TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_one_factory_teams_owner
      ON one_agent_factory_teams (owner_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS one_kg_entities (
      entity_id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL,
      entity_type TEXT NOT NULL DEFAULT 'concept',
      description TEXT NOT NULL DEFAULT '',
      provenance TEXT NOT NULL DEFAULT 'control_plane',
      confidence REAL NOT NULL DEFAULT 0.85,
      tags_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_one_kg_entities_owner
      ON one_kg_entities (owner_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS one_kg_relations (
      relation_id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      source_entity_id TEXT NOT NULL,
      target_entity_id TEXT NOT NULL,
      relation_type TEXT NOT NULL,
      evidence TEXT NOT NULL DEFAULT '',
      confidence REAL NOT NULL DEFAULT 0.85,
      conflict_flag INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_one_kg_relations_owner
      ON one_kg_relations (owner_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS one_control_plane_comm_events (
      event_id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      from_agent TEXT NOT NULL,
      to_agent TEXT NOT NULL,
      event_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_one_comm_events_owner
      ON one_control_plane_comm_events (owner_id, created_at DESC);
  `);
}
