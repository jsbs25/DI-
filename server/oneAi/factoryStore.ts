import type { DatabaseSync } from 'node:sqlite';
import type {
  CapabilityPipelineTraceRecord,
  FactorySystemControls,
  ModelCapabilityTag,
  OfflineEvalReport,
  PromotionStage,
  RoutingDecisionRecord,
} from './factoryTypes.ts';
import type { EndpointPoolExtra } from './modelPool.ts';
import { OneCreditsLedger } from './creditsLedger.ts';

const DEFAULT_CONTROLS: Omit<FactorySystemControls, 'updatedAt'> = {
  maintenanceMode: false,
  maxConcurrentExperts: 3,
  liveEvalEnabled: false,
  liveEvalDailyCap: 10,
  strictCapabilityFallback: true,
  allowPaidOverflowGlobal: false,
  updatedBy: 'system-seed',
};

export class OneAiFactoryStore {
  private db: DatabaseSync;
  public readonly credits: OneCreditsLedger;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.initSchema();
    this.credits = new OneCreditsLedger(db);
  }

  private addColumnIfMissing(table: string, col: string, definition: string): void {
    try {
      const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as any[];
      const names = new Set(cols.map((c) => String(c.name)));
      if (!names.has(col)) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition}`);
      }
    } catch {
      // Table may not exist in isolated unit tests
    }
  }

  private initSchema(): void {
    this.addColumnIfMissing('model_endpoints', 'promotion_stage', "TEXT NOT NULL DEFAULT ''");
    this.addColumnIfMissing('model_endpoints', 'capability_tags_json', "TEXT NOT NULL DEFAULT '[]'");
    this.addColumnIfMissing('model_endpoints', 'rpm_limit', 'INTEGER');
    this.addColumnIfMissing('model_endpoints', 'tpm_limit', 'INTEGER');
    this.addColumnIfMissing('model_endpoints', 'rpd_limit', 'INTEGER');
    this.addColumnIfMissing('model_endpoints', 'quota_verified_at', 'TEXT');
    this.addColumnIfMissing('model_endpoints', 'quota_source', 'TEXT');

    this.addColumnIfMissing('ai_usage_ledger', 'cached_tokens', 'INTEGER NOT NULL DEFAULT 0');
    this.addColumnIfMissing('ai_usage_ledger', 'credits_charged', 'REAL NOT NULL DEFAULT 0');
    this.addColumnIfMissing('ai_usage_ledger', 'credit_transaction_id', 'TEXT');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ai_routing_decisions (
        decision_id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        task_type TEXT NOT NULL,
        privacy_mode TEXT NOT NULL,
        selected_endpoint_id TEXT,
        selected_provider_id TEXT,
        selected_model_id TEXT,
        fallback_endpoint_ids_json TEXT NOT NULL DEFAULT '[]',
        requires_tools INTEGER NOT NULL DEFAULT 0,
        requires_vision INTEGER NOT NULL DEFAULT 0,
        requires_structured_output INTEGER NOT NULL DEFAULT 0,
        estimated_input_tokens INTEGER NOT NULL DEFAULT 0,
        multi_expert_planned INTEGER NOT NULL DEFAULT 0,
        cross_check_planned INTEGER NOT NULL DEFAULT 0,
        failover_count INTEGER NOT NULL DEFAULT 0,
        total_ms INTEGER NOT NULL DEFAULT 0,
        reason TEXT NOT NULL DEFAULT '',
        candidates_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_routing_decisions_time ON ai_routing_decisions(created_at DESC);

      CREATE TABLE IF NOT EXISTS ai_factory_traces (
        trace_id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        task_type TEXT NOT NULL,
        mode TEXT NOT NULL,
        concurrency_used INTEGER NOT NULL DEFAULT 1,
        max_concurrency_allowed INTEGER NOT NULL DEFAULT 3,
        selected_endpoint_id TEXT,
        fallback_count INTEGER NOT NULL DEFAULT 0,
        overall_status TEXT NOT NULL,
        total_ms INTEGER NOT NULL DEFAULT 0,
        stages_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_factory_traces_time ON ai_factory_traces(created_at DESC);

      CREATE TABLE IF NOT EXISTS ai_factory_controls (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        maintenance_mode INTEGER NOT NULL DEFAULT 0,
        max_concurrent_experts INTEGER NOT NULL DEFAULT 3,
        live_eval_enabled INTEGER NOT NULL DEFAULT 0,
        live_eval_daily_cap INTEGER NOT NULL DEFAULT 10,
        strict_capability_fallback INTEGER NOT NULL DEFAULT 1,
        allow_paid_overflow_global INTEGER NOT NULL DEFAULT 0,
        updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_factory_eval_runs (
        run_id TEXT PRIMARY KEY,
        suite_version TEXT NOT NULL,
        mode TEXT NOT NULL,
        generated_at TEXT NOT NULL,
        report_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_factory_eval_runs_time ON ai_factory_eval_runs(generated_at DESC);
    `);

    const ctrl = this.db.prepare('SELECT id FROM ai_factory_controls WHERE id = 1').get();
    if (!ctrl) {
      this.db
        .prepare(
          `INSERT INTO ai_factory_controls (
            id, maintenance_mode, max_concurrent_experts, live_eval_enabled,
            live_eval_daily_cap, strict_capability_fallback, allow_paid_overflow_global,
            updated_by, updated_at
          ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          DEFAULT_CONTROLS.maintenanceMode ? 1 : 0,
          DEFAULT_CONTROLS.maxConcurrentExperts,
          DEFAULT_CONTROLS.liveEvalEnabled ? 1 : 0,
          DEFAULT_CONTROLS.liveEvalDailyCap,
          DEFAULT_CONTROLS.strictCapabilityFallback ? 1 : 0,
          DEFAULT_CONTROLS.allowPaidOverflowGlobal ? 1 : 0,
          DEFAULT_CONTROLS.updatedBy,
          new Date().toISOString()
        );
    }
  }

  public getEndpointPoolExtrasMap(): Map<string, EndpointPoolExtra> {
    const out = new Map<string, EndpointPoolExtra>();
    try {
      const rows = this.db
        .prepare(
          `SELECT endpoint_id, promotion_stage, capability_tags_json,
                  rpm_limit, tpm_limit, rpd_limit, quota_verified_at, quota_source
           FROM model_endpoints`
        )
        .all() as any[];
      for (const r of rows) {
        let tags: ModelCapabilityTag[] | undefined;
        try {
          const parsed = JSON.parse(r.capability_tags_json || '[]');
          if (Array.isArray(parsed) && parsed.length > 0) tags = parsed;
        } catch {}
        const stageRaw = String(r.promotion_stage || '').trim();
        out.set(String(r.endpoint_id), {
          promotionStage: stageRaw ? (stageRaw as PromotionStage) : undefined,
          capabilityTags: tags,
          rpmLimit: r.rpm_limit !== null && r.rpm_limit !== undefined ? Number(r.rpm_limit) : null,
          tpmLimit: r.tpm_limit !== null && r.tpm_limit !== undefined ? Number(r.tpm_limit) : null,
          rpdLimit: r.rpd_limit !== null && r.rpd_limit !== undefined ? Number(r.rpd_limit) : null,
          quotaVerifiedAt: r.quota_verified_at ? String(r.quota_verified_at) : null,
          quotaSource: r.quota_source ? String(r.quota_source) : null,
        });
      }
    } catch {}
    return out;
  }

  public setEndpointPromotionStage(endpointId: string, stage: PromotionStage): void {
    this.db
      .prepare('UPDATE model_endpoints SET promotion_stage = ?, updated_at = ? WHERE endpoint_id = ?')
      .run(stage, new Date().toISOString(), endpointId);
  }

  public setEndpointRateMetadata(
    endpointId: string,
    meta: { rpmLimit?: number | null; tpmLimit?: number | null; rpdLimit?: number | null; quotaSource?: string | null }
  ): void {
    this.db
      .prepare(
        `UPDATE model_endpoints
         SET rpm_limit = ?, tpm_limit = ?, rpd_limit = ?, quota_source = ?, quota_verified_at = ?, updated_at = ?
         WHERE endpoint_id = ?`
      )
      .run(
        meta.rpmLimit ?? null,
        meta.tpmLimit ?? null,
        meta.rpdLimit ?? null,
        meta.quotaSource ?? null,
        new Date().toISOString(),
        new Date().toISOString(),
        endpointId
      );
  }

  public recordRoutingDecision(decision: RoutingDecisionRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO ai_routing_decisions (
          decision_id, request_id, task_type, privacy_mode,
          selected_endpoint_id, selected_provider_id, selected_model_id,
          fallback_endpoint_ids_json, requires_tools, requires_vision, requires_structured_output,
          estimated_input_tokens, multi_expert_planned, cross_check_planned,
          failover_count, total_ms, reason, candidates_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        decision.decisionId,
        decision.requestId,
        decision.taskType,
        decision.privacyMode,
        decision.selectedEndpointId,
        decision.selectedProviderId,
        decision.selectedModelId,
        JSON.stringify(decision.fallbackEndpointIds || []),
        decision.requiresTools ? 1 : 0,
        decision.requiresVision ? 1 : 0,
        decision.requiresStructuredOutput ? 1 : 0,
        decision.estimatedInputTokens,
        decision.multiExpertPlanned ? 1 : 0,
        decision.crossCheckPlanned ? 1 : 0,
        decision.failoverCount,
        decision.totalMs,
        String(decision.reason || '').slice(0, 300),
        JSON.stringify((decision.candidates || []).slice(0, 8)),
        decision.createdAt
      );
  }

  public listRoutingDecisions(limit = 40): RoutingDecisionRecord[] {
    const safeLimit = Math.max(1, Math.min(200, limit));
    const rows = this.db
      .prepare('SELECT * FROM ai_routing_decisions ORDER BY created_at DESC LIMIT ?')
      .all(safeLimit) as any[];
    return rows.map((r) => ({
      decisionId: String(r.decision_id),
      requestId: String(r.request_id),
      taskType: String(r.task_type),
      privacyMode: String(r.privacy_mode),
      selectedEndpointId: r.selected_endpoint_id ? String(r.selected_endpoint_id) : null,
      selectedProviderId: r.selected_provider_id ? String(r.selected_provider_id) : null,
      selectedModelId: r.selected_model_id ? String(r.selected_model_id) : null,
      fallbackEndpointIds: JSON.parse(r.fallback_endpoint_ids_json || '[]'),
      requiresTools: Boolean(r.requires_tools),
      requiresVision: Boolean(r.requires_vision),
      requiresStructuredOutput: Boolean(r.requires_structured_output),
      estimatedInputTokens: Number(r.estimated_input_tokens || 0),
      multiExpertPlanned: Boolean(r.multi_expert_planned),
      crossCheckPlanned: Boolean(r.cross_check_planned),
      failoverCount: Number(r.failover_count || 0),
      totalMs: Number(r.total_ms || 0),
      reason: String(r.reason || ''),
      candidates: JSON.parse(r.candidates_json || '[]'),
      createdAt: String(r.created_at),
    }));
  }

  public recordPipelineTrace(trace: CapabilityPipelineTraceRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO ai_factory_traces (
          trace_id, request_id, task_type, mode,
          concurrency_used, max_concurrency_allowed, selected_endpoint_id,
          fallback_count, overall_status, total_ms, stages_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        trace.traceId,
        trace.requestId,
        trace.taskType,
        trace.mode,
        trace.concurrencyUsed,
        trace.maxConcurrencyAllowed,
        trace.selectedEndpointId,
        trace.fallbackCount,
        trace.overallStatus,
        trace.totalMs,
        JSON.stringify(trace.stages || []),
        trace.createdAt
      );
  }

  public listPipelineTraces(limit = 40): CapabilityPipelineTraceRecord[] {
    const safeLimit = Math.max(1, Math.min(200, limit));
    const rows = this.db
      .prepare('SELECT * FROM ai_factory_traces ORDER BY created_at DESC LIMIT ?')
      .all(safeLimit) as any[];
    return rows.map((r) => ({
      traceId: String(r.trace_id),
      requestId: String(r.request_id),
      taskType: String(r.task_type),
      mode: String(r.mode),
      concurrencyUsed: Number(r.concurrency_used || 1),
      maxConcurrencyAllowed: Number(r.max_concurrency_allowed || 3),
      selectedEndpointId: r.selected_endpoint_id ? String(r.selected_endpoint_id) : null,
      fallbackCount: Number(r.fallback_count || 0),
      overallStatus: String(r.overall_status) as 'success' | 'degraded' | 'failed',
      totalMs: Number(r.total_ms || 0),
      stages: JSON.parse(r.stages_json || '[]'),
      createdAt: String(r.created_at),
    }));
  }

  public getControls(): FactorySystemControls {
    const r: any = this.db.prepare('SELECT * FROM ai_factory_controls WHERE id = 1').get();
    if (!r) return { ...DEFAULT_CONTROLS, updatedAt: new Date().toISOString() };
    return {
      maintenanceMode: Boolean(r.maintenance_mode),
      maxConcurrentExperts: Math.max(1, Math.min(3, Number(r.max_concurrent_experts || 3))),
      liveEvalEnabled: Boolean(r.live_eval_enabled),
      liveEvalDailyCap: Math.max(0, Math.min(200, Number(r.live_eval_daily_cap || 0))),
      strictCapabilityFallback: Boolean(r.strict_capability_fallback),
      allowPaidOverflowGlobal: Boolean(r.allow_paid_overflow_global),
      updatedBy: String(r.updated_by || 'system'),
      updatedAt: String(r.updated_at),
    };
  }

  public updateControls(patch: Partial<Omit<FactorySystemControls, 'updatedAt'>>, updatedBy: string): FactorySystemControls {
    const cur = this.getControls();
    const next: FactorySystemControls = {
      maintenanceMode: patch.maintenanceMode ?? cur.maintenanceMode,
      maxConcurrentExperts: Math.max(1, Math.min(3, Math.floor(patch.maxConcurrentExperts ?? cur.maxConcurrentExperts))),
      liveEvalEnabled: patch.liveEvalEnabled ?? cur.liveEvalEnabled,
      liveEvalDailyCap: Math.max(0, Math.min(200, Math.floor(patch.liveEvalDailyCap ?? cur.liveEvalDailyCap))),
      strictCapabilityFallback: patch.strictCapabilityFallback ?? cur.strictCapabilityFallback,
      allowPaidOverflowGlobal: patch.allowPaidOverflowGlobal ?? cur.allowPaidOverflowGlobal,
      updatedBy,
      updatedAt: new Date().toISOString(),
    };
    this.db
      .prepare(
        `UPDATE ai_factory_controls
         SET maintenance_mode = ?, max_concurrent_experts = ?, live_eval_enabled = ?,
             live_eval_daily_cap = ?, strict_capability_fallback = ?, allow_paid_overflow_global = ?,
             updated_by = ?, updated_at = ?
         WHERE id = 1`
      )
      .run(
        next.maintenanceMode ? 1 : 0,
        next.maxConcurrentExperts,
        next.liveEvalEnabled ? 1 : 0,
        next.liveEvalDailyCap,
        next.strictCapabilityFallback ? 1 : 0,
        next.allowPaidOverflowGlobal ? 1 : 0,
        next.updatedBy,
        next.updatedAt
      );
    return next;
  }

  public recordOfflineEvalRun(report: OfflineEvalReport): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO ai_factory_eval_runs (run_id, suite_version, mode, generated_at, report_json) VALUES (?, ?, ?, ?, ?)'
      )
      .run(report.runId, report.suiteVersion, report.mode, report.generatedAt, JSON.stringify(report));
  }

  public listOfflineEvalRuns(limit = 15): OfflineEvalReport[] {
    const rows = this.db
      .prepare('SELECT report_json FROM ai_factory_eval_runs ORDER BY generated_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(50, limit))) as any[];
    return rows.map((r) => JSON.parse(String(r.report_json)));
  }

  public getLatencyAndFailoverSummary(windowHours = 24): {
    sampleCount: number;
    successRate: number;
    failoverRate: number;
    p50Ms: number;
    p95Ms: number;
    recentFailures: Array<{ requestId: string; taskType: string; endpointId: string | null; errorCategory: string | null; createdAt: string }>;
  } {
    const since = new Date(Date.now() - Math.max(1, windowHours) * 3_600_000).toISOString();
    const rows = this.db
      .prepare(
        `SELECT request_id, task_type, selected_endpoint_id, failover_count, total_ms, status, error_category, created_at
         FROM ai_usage_ledger
         WHERE created_at >= ?
         ORDER BY created_at DESC
         LIMIT 500`
      )
      .all(since) as any[];
    if (!rows.length) {
      return { sampleCount: 0, successRate: 0, failoverRate: 0, p50Ms: 0, p95Ms: 0, recentFailures: [] };
    }
    const okCount = rows.filter((r) => r.status === 'success' || r.status === 'degraded').length;
    const failoverCount = rows.filter((r) => Number(r.failover_count || 0) > 0).length;
    const latencies = rows
      .map((r) => Number(r.total_ms || 0))
      .filter((v) => Number.isFinite(v) && v > 0)
      .sort((a, b) => a - b);
    const p = (pct: number) => {
      if (!latencies.length) return 0;
      return Math.round(latencies[Math.min(latencies.length - 1, Math.max(0, Math.ceil((pct / 100) * latencies.length) - 1))]);
    };
    const recentFailures = rows
      .filter((r) => r.status === 'failed')
      .slice(0, 12)
      .map((r) => ({
        requestId: String(r.request_id),
        taskType: String(r.task_type),
        endpointId: r.selected_endpoint_id ? String(r.selected_endpoint_id) : null,
        errorCategory: r.error_category ? String(r.error_category) : null,
        createdAt: String(r.created_at),
      }));
    return {
      sampleCount: rows.length,
      successRate: Number((okCount / rows.length).toFixed(4)),
      failoverRate: Number((failoverCount / rows.length).toFixed(4)),
      p50Ms: p(50),
      p95Ms: p(95),
      recentFailures,
    };
  }
}
