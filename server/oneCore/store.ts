/**
 * ONE CORE — SQLite WAL Ledger & Encrypted Credential Vault
 *
 * Security & Persistence:
 * - Uses Node's native `node:sqlite` (zero external cost, zero paid services).
 * - Strictly parameterized SQL queries across all reads and writes.
 * - Encrypts any user-registered provider API keys with AES-256-GCM at rest;
 *   plaintext keys are NEVER returned by any read API.
 * - Preserves full model version and benchmark history (retired/isolated models are never deleted).
 * - Enforces strict per-user quota and usage ledger isolation.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ONE_CORE_DOMAINS,
  type BenchmarkDimension,
  type BenchmarkRunReport,
  type CouncilReviewRecord,
  type DomainLeaderboardEntry,
  type DomainScoreRecord,
  type EvolutionPolicyVersion,
  type EvolutionRoutingWeights,
  type OneCoreAdapterType,
  type OneCoreDomain,
  type OneCoreModelProfile,
  type OneCoreModelRegistrationInput,
  type OneCoreRequestTrace,
  type OneCoreTier,
} from './types.ts';

export const DEFAULT_EVOLUTION_WEIGHTS: EvolutionRoutingWeights = {
  domainScoreWeight: 0.52,
  reliabilityWeight: 0.24,
  latencyWeight: 0.14,
  freeLocalBonus: 8,
  tierABonus: 12,
  tierBPenalty: -10,
};

function deriveVaultKey(): Buffer {
  const seed =
    process.env.ONE_CORE_KEY_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.ONE_AI_MASTER_KEY ||
    'one-core-local-ephemeral-vault';
  return crypto.createHash('sha256').update(seed).digest();
}

export function encryptVaultSecret(plain: string | undefined): string | null {
  const clean = String(plain || '').trim();
  if (!clean) return null;
  const key = deriveVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

export function decryptVaultSecret(blob: string | null | undefined): string | null {
  if (!blob || !blob.startsWith('v1:')) return null;
  const parts = blob.split(':');
  if (parts.length !== 4) return null;
  try {
    const key = deriveVaultKey();
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const enc = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function maskSecret(plain: string | null | undefined): string {
  const clean = String(plain || '').trim();
  if (!clean) return '';
  if (clean.length <= 8) return '****';
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

export class OneCoreStore {
  private readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    const targetPath = dbPath || path.resolve(process.cwd(), 'server_data', 'one_core.db');
    if (targetPath !== ':memory:') {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    }
    this.db = new DatabaseSync(targetPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
    this.ensureInitialEvolutionPolicy();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS one_core_models (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        provider TEXT NOT NULL,
        adapter_type TEXT NOT NULL,
        upstream_model TEXT NOT NULL,
        base_url TEXT,
        api_key_enc TEXT,
        api_key_masked TEXT NOT NULL DEFAULT '',
        is_free INTEGER NOT NULL DEFAULT 1,
        is_open_weight INTEGER NOT NULL DEFAULT 0,
        is_local INTEGER NOT NULL DEFAULT 0,
        context_window INTEGER NOT NULL DEFAULT 32768,
        supports_streaming INTEGER NOT NULL DEFAULT 1,
        supports_tools INTEGER NOT NULL DEFAULT 0,
        tier TEXT NOT NULL DEFAULT 'B',
        enabled INTEGER NOT NULL DEFAULT 1,
        isolated_reason TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        allowed_roles_json TEXT NOT NULL DEFAULT '["all"]',
        total_calls INTEGER NOT NULL DEFAULT 0,
        total_errors INTEGER NOT NULL DEFAULT 0,
        total_tokens_in INTEGER NOT NULL DEFAULT 0,
        total_tokens_out INTEGER NOT NULL DEFAULT 0,
        avg_ttft_ms REAL NOT NULL DEFAULT 0,
        avg_latency_ms REAL NOT NULL DEFAULT 0,
        last_tested_at TEXT,
        last_status TEXT NOT NULL DEFAULT 'untested',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS one_core_model_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        model_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        from_tier TEXT,
        to_tier TEXT,
        reason TEXT NOT NULL,
        actor TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS one_core_domain_scores (
        model_id TEXT NOT NULL,
        domain TEXT NOT NULL,
        score REAL NOT NULL DEFAULT 0,
        sample_count INTEGER NOT NULL DEFAULT 0,
        verified_runs INTEGER NOT NULL DEFAULT 0,
        avg_ttft_ms REAL NOT NULL DEFAULT 0,
        avg_latency_ms REAL NOT NULL DEFAULT 0,
        error_rate REAL NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (model_id, domain)
      );

      CREATE TABLE IF NOT EXISTS one_core_benchmark_runs (
        run_id TEXT PRIMARY KEY,
        model_id TEXT NOT NULL,
        triggered_by TEXT NOT NULL,
        started_at TEXT NOT NULL,
        completed_at TEXT NOT NULL,
        cases_total INTEGER NOT NULL,
        cases_passed INTEGER NOT NULL,
        overall_score REAL NOT NULL,
        dimension_scores_json TEXT NOT NULL,
        domain_scores_json TEXT NOT NULL,
        avg_ttft_ms REAL NOT NULL,
        avg_latency_ms REAL NOT NULL,
        error_rate REAL NOT NULL,
        recommended_tier TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS one_core_benchmark_evidence (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL,
        case_id TEXT NOT NULL,
        dimension TEXT NOT NULL,
        title TEXT NOT NULL,
        passed INTEGER NOT NULL,
        score REAL NOT NULL,
        ttft_ms REAL NOT NULL,
        total_ms REAL NOT NULL,
        reason TEXT NOT NULL,
        output_excerpt TEXT NOT NULL,
        error_message TEXT
      );

      CREATE TABLE IF NOT EXISTS one_core_request_traces (
        id TEXT PRIMARY KEY,
        caller_user_id TEXT NOT NULL,
        domain TEXT NOT NULL,
        task_label TEXT NOT NULL,
        selected_model_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        tier TEXT NOT NULL,
        ok INTEGER NOT NULL,
        ttft_ms REAL NOT NULL,
        total_ms REAL NOT NULL,
        tokens_in INTEGER NOT NULL,
        tokens_out INTEGER NOT NULL,
        retries_used INTEGER NOT NULL DEFAULT 0,
        failover_count INTEGER NOT NULL DEFAULT 0,
        council_used INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS one_core_user_quotas (
        user_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        day_key TEXT NOT NULL,
        calls_today INTEGER NOT NULL DEFAULT 0,
        tokens_today INTEGER NOT NULL DEFAULT 0,
        minute_key TEXT NOT NULL,
        calls_this_minute INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, model_id, day_key)
      );

      CREATE TABLE IF NOT EXISTS one_core_council_runs (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        caller_user_id TEXT NOT NULL,
        domain TEXT NOT NULL,
        primary_model_id TEXT NOT NULL,
        reviewer_model_id TEXT NOT NULL,
        approved_without_change INTEGER NOT NULL,
        severity TEXT NOT NULL,
        issues_json TEXT NOT NULL,
        revised INTEGER NOT NULL,
        extra_latency_ms REAL NOT NULL,
        extra_tokens INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS one_core_evolution_policies (
        version INTEGER PRIMARY KEY AUTOINCREMENT,
        active INTEGER NOT NULL DEFAULT 0,
        auto_applied INTEGER NOT NULL DEFAULT 1,
        summary TEXT NOT NULL,
        trigger_evidence TEXT NOT NULL,
        weights_json TEXT NOT NULL,
        tier_actions_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_one_core_traces_created ON one_core_request_traces(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_one_core_traces_user ON one_core_request_traces(caller_user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_one_core_bench_model ON one_core_benchmark_runs(model_id, completed_at DESC);
      CREATE INDEX IF NOT EXISTS idx_one_core_council_created ON one_core_council_runs(created_at DESC);
    `);
  }

  private ensureInitialEvolutionPolicy(): void {
    const existing = this.db
      .prepare('SELECT COUNT(*) as c FROM one_core_evolution_policies')
      .get() as { c: number };
    if (!existing || existing.c === 0) {
      this.db
        .prepare(
          `INSERT INTO one_core_evolution_policies
           (active, auto_applied, summary, trigger_evidence, weights_json, tier_actions_json, created_at)
           VALUES (1, 1, ?, ?, ?, '[]', ?)`,
        )
        .run(
          'Initial deterministic ONE CORE routing baseline',
          'Bootstrap policy initialized with zero-cost safety invariants.',
          JSON.stringify(DEFAULT_EVOLUTION_WEIGHTS),
          new Date().toISOString(),
        );
    }
  }

  private mapModelRow(row: any): OneCoreModelProfile {
    let allowedRoles: Array<'all' | 'governor'> = ['all'];
    try {
      const parsed = JSON.parse(String(row.allowed_roles_json || '["all"]'));
      if (Array.isArray(parsed) && parsed.length > 0) allowedRoles = parsed;
    } catch {}
    return {
      id: String(row.id),
      displayName: String(row.display_name),
      provider: String(row.provider),
      adapterType: String(row.adapter_type) as OneCoreAdapterType,
      upstreamModel: String(row.upstream_model),
      baseUrl: row.base_url ? String(row.base_url) : undefined,
      hasApiKey: Boolean(row.api_key_enc) || Boolean(row.api_key_masked),
      apiKeyMasked: String(row.api_key_masked || ''),
      isFree: Boolean(row.is_free),
      isOpenWeight: Boolean(row.is_open_weight),
      isLocal: Boolean(row.is_local),
      contextWindow: Number(row.context_window || 32768),
      supportsStreaming: Boolean(row.supports_streaming),
      supportsTools: Boolean(row.supports_tools),
      tier: (row.tier === 'A' || row.tier === 'C' ? row.tier : 'B') as OneCoreTier,
      enabled: Boolean(row.enabled),
      isolatedReason: row.isolated_reason ? String(row.isolated_reason) : undefined,
      version: Number(row.version || 1),
      allowedRoles,
      totalCalls: Number(row.total_calls || 0),
      totalErrors: Number(row.total_errors || 0),
      totalTokensIn: Number(row.total_tokens_in || 0),
      totalTokensOut: Number(row.total_tokens_out || 0),
      avgTtftMs: Number(row.avg_ttft_ms || 0),
      avgLatencyMs: Number(row.avg_latency_ms || 0),
      lastTestedAt: row.last_tested_at ? String(row.last_tested_at) : null,
      lastStatus: (row.last_status || 'untested') as OneCoreModelProfile['lastStatus'],
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  // ---- Model Registry & Version History ----

  registerOrUpdateModel(
    input: OneCoreModelRegistrationInput,
    actor = 'system',
    initialTier: OneCoreTier = 'B',
  ): OneCoreModelProfile {
    const now = new Date().toISOString();
    const id =
      (input.id && input.id.trim().replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, 80)) ||
      `${input.provider.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${crypto.randomBytes(4).toString('hex')}`;
    const existing = this.db.prepare('SELECT * FROM one_core_models WHERE id = ?').get(id) as any;

    const apiKeyEnc = input.apiKey ? encryptVaultSecret(input.apiKey) : existing?.api_key_enc || null;
    const apiKeyMasked = input.apiKey
      ? maskSecret(input.apiKey)
      : existing?.api_key_masked || (input.adapterType === 'gemini' && process.env.GEMINI_API_KEY ? 'env:GEMINI' : '');

    if (existing) {
      const nextVersion = Number(existing.version || 1) + 1;
      this.db
        .prepare(
          `UPDATE one_core_models SET
            display_name = ?, provider = ?, adapter_type = ?, upstream_model = ?,
            base_url = ?, api_key_enc = ?, api_key_masked = ?,
            is_free = ?, is_open_weight = ?, is_local = ?,
            context_window = ?, supports_streaming = ?, supports_tools = ?,
            allowed_roles_json = ?, version = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.displayName.trim().slice(0, 120),
          input.provider.trim().slice(0, 60),
          input.adapterType,
          input.upstreamModel.trim().slice(0, 120),
          input.baseUrl ? input.baseUrl.trim().slice(0, 300) : existing.base_url || null,
          apiKeyEnc,
          apiKeyMasked,
          input.isFree === false ? 0 : 1,
          input.isOpenWeight ? 1 : 0,
          input.isLocal ? 1 : 0,
          Math.max(2048, Number(input.contextWindow || existing.context_window || 32768)),
          input.supportsStreaming === false ? 0 : 1,
          input.supportsTools ? 1 : 0,
          JSON.stringify(input.allowedRoles && input.allowedRoles.length ? input.allowedRoles : ['all']),
          nextVersion,
          now,
          id,
        );
      this.recordModelVersionEvent(id, nextVersion, 'updated', existing.tier, existing.tier, 'Model profile updated', actor);
    } else {
      this.db
        .prepare(
          `INSERT INTO one_core_models (
            id, display_name, provider, adapter_type, upstream_model, base_url,
            api_key_enc, api_key_masked, is_free, is_open_weight, is_local,
            context_window, supports_streaming, supports_tools, tier, enabled,
            version, allowed_roles_json, last_status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, 'untested', ?, ?)`,
        )
        .run(
          id,
          input.displayName.trim().slice(0, 120),
          input.provider.trim().slice(0, 60),
          input.adapterType,
          input.upstreamModel.trim().slice(0, 120),
          input.baseUrl ? input.baseUrl.trim().slice(0, 300) : null,
          apiKeyEnc,
          apiKeyMasked,
          input.isFree === false ? 0 : 1,
          input.isOpenWeight ? 1 : 0,
          input.isLocal ? 1 : 0,
          Math.max(2048, Number(input.contextWindow || 32768)),
          input.supportsStreaming === false ? 0 : 1,
          input.supportsTools ? 1 : 0,
          initialTier,
          JSON.stringify(input.allowedRoles && input.allowedRoles.length ? input.allowedRoles : ['all']),
          now,
          now,
        );
      this.recordModelVersionEvent(id, 1, 'registered', null, initialTier, 'Model registered into ONE CORE pool', actor);
    }

    return this.getModel(id)!;
  }

  getModel(id: string): OneCoreModelProfile | null {
    const row = this.db.prepare('SELECT * FROM one_core_models WHERE id = ?').get(id);
    return row ? this.mapModelRow(row) : null;
  }

  getDecryptedModelApiKey(id: string): string | null {
    const row = this.db.prepare('SELECT api_key_enc FROM one_core_models WHERE id = ?').get(id) as any;
    if (!row?.api_key_enc) return null;
    return decryptVaultSecret(String(row.api_key_enc));
  }

  listModels(): OneCoreModelProfile[] {
    const rows = this.db
      .prepare(`SELECT * FROM one_core_models ORDER BY CASE tier WHEN 'A' THEN 0 WHEN 'B' THEN 1 ELSE 2 END, display_name ASC`)
      .all();
    return rows.map((r) => this.mapModelRow(r));
  }

  setModelTier(
    modelId: string,
    toTier: OneCoreTier,
    reason: string,
    actor: string,
    isolatedReason?: string,
  ): OneCoreModelProfile | null {
    const existing = this.getModel(modelId);
    if (!existing) return null;
    const now = new Date().toISOString();
    const nextVersion = existing.version + 1;
    const nextStatus: OneCoreModelProfile['lastStatus'] =
      toTier === 'C' ? 'isolated' : existing.lastStatus === 'isolated' ? 'degraded' : existing.lastStatus;
    this.db
      .prepare(
        `UPDATE one_core_models
         SET tier = ?, isolated_reason = ?, last_status = ?, version = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        toTier,
        toTier === 'C' ? (isolatedReason || reason).slice(0, 300) : null,
        nextStatus,
        nextVersion,
        now,
        modelId,
      );
    this.recordModelVersionEvent(modelId, nextVersion, 'tier_change', existing.tier, toTier, reason, actor);
    return this.getModel(modelId);
  }

  setModelEnabled(modelId: string, enabled: boolean, reason: string, actor: string): OneCoreModelProfile | null {
    const existing = this.getModel(modelId);
    if (!existing) return null;
    const now = new Date().toISOString();
    const nextVersion = existing.version + 1;
    this.db
      .prepare('UPDATE one_core_models SET enabled = ?, version = ?, updated_at = ? WHERE id = ?')
      .run(enabled ? 1 : 0, nextVersion, now, modelId);
    this.recordModelVersionEvent(
      modelId,
      nextVersion,
      enabled ? 'enabled' : 'disabled',
      existing.tier,
      existing.tier,
      reason,
      actor,
    );
    return this.getModel(modelId);
  }

  setModelStatus(modelId: string, status: OneCoreModelProfile['lastStatus']): void {
    this.db
      .prepare('UPDATE one_core_models SET last_status = ?, updated_at = ? WHERE id = ?')
      .run(status, new Date().toISOString(), modelId);
  }

  recordModelVersionEvent(
    modelId: string,
    version: number,
    eventType: string,
    fromTier: string | null,
    toTier: string | null,
    reason: string,
    actor: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO one_core_model_versions
         (model_id, version, event_type, from_tier, to_tier, reason, actor, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(modelId, version, eventType, fromTier, toTier, reason.slice(0, 300), actor.slice(0, 80), new Date().toISOString());
  }

  listModelHistory(modelId?: string, limit = 50): Array<Record<string, unknown>> {
    if (modelId) {
      return this.db
        .prepare('SELECT * FROM one_core_model_versions WHERE model_id = ? ORDER BY id DESC LIMIT ?')
        .all(modelId, Math.min(200, Math.max(1, limit))) as Array<Record<string, unknown>>;
    }
    return this.db
      .prepare('SELECT * FROM one_core_model_versions ORDER BY id DESC LIMIT ?')
      .all(Math.min(200, Math.max(1, limit))) as Array<Record<string, unknown>>;
  }

  // ---- Real Telemetry & Per-User Quota Ledger ----

  recordModelCallTelemetry(params: {
    modelId: string;
    ok: boolean;
    ttftMs: number;
    totalMs: number;
    tokensIn: number;
    tokensOut: number;
  }): void {
    const existing = this.getModel(params.modelId);
    if (!existing) return;
    const nextCalls = existing.totalCalls + 1;
    const nextErrors = existing.totalErrors + (params.ok ? 0 : 1);
    const nextAvgTtft =
      params.ok && params.ttftMs > 0
        ? existing.avgTtftMs > 0
          ? Math.round((existing.avgTtftMs * 0.75 + params.ttftMs * 0.25) * 10) / 10
          : Math.round(params.ttftMs * 10) / 10
        : existing.avgTtftMs;
    const nextAvgLat =
      params.ok && params.totalMs > 0
        ? existing.avgLatencyMs > 0
          ? Math.round((existing.avgLatencyMs * 0.75 + params.totalMs * 0.25) * 10) / 10
          : Math.round(params.totalMs * 10) / 10
        : existing.avgLatencyMs;
    const nextStatus: OneCoreModelProfile['lastStatus'] =
      existing.tier === 'C'
        ? 'isolated'
        : params.ok
          ? 'healthy'
          : nextErrors / Math.max(1, nextCalls) > 0.35
            ? 'degraded'
            : existing.lastStatus === 'untested'
              ? 'degraded'
              : existing.lastStatus;

    this.db
      .prepare(
        `UPDATE one_core_models SET
          total_calls = ?, total_errors = ?,
          total_tokens_in = total_tokens_in + ?, total_tokens_out = total_tokens_out + ?,
          avg_ttft_ms = ?, avg_latency_ms = ?, last_status = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextCalls,
        nextErrors,
        Math.max(0, Math.round(params.tokensIn)),
        Math.max(0, Math.round(params.tokensOut)),
        nextAvgTtft,
        nextAvgLat,
        nextStatus,
        new Date().toISOString(),
        params.modelId,
      );
  }

  checkAndConsumeUserQuota(
    userId: string,
    modelId: string,
    dailyCap: number,
    minuteCap: number,
  ): { allowed: boolean; callsToday: number; callsThisMinute: number; reason?: string } {
    const now = new Date();
    const dayKey = now.toISOString().slice(0, 10);
    const minuteKey = now.toISOString().slice(0, 16);
    const row = this.db
      .prepare('SELECT * FROM one_core_user_quotas WHERE user_id = ? AND model_id = ? AND day_key = ?')
      .get(userId, modelId, dayKey) as any;

    const prevToday = row ? Number(row.calls_today || 0) : 0;
    const prevMin = row && row.minute_key === minuteKey ? Number(row.calls_this_minute || 0) : 0;

    if (prevToday >= dailyCap) {
      return {
        allowed: false,
        callsToday: prevToday,
        callsThisMinute: prevMin,
        reason: `Daily free quota limit reached (${dailyCap} calls/day for this model).`,
      };
    }
    if (prevMin >= minuteCap) {
      return {
        allowed: false,
        callsToday: prevToday,
        callsThisMinute: prevMin,
        reason: `Per-minute rate limit reached (${minuteCap} calls/min).`,
      };
    }

    const nextToday = prevToday + 1;
    const nextMin = prevMin + 1;
    if (row) {
      this.db
        .prepare(
          `UPDATE one_core_user_quotas
           SET calls_today = ?, minute_key = ?, calls_this_minute = ?, updated_at = ?
           WHERE user_id = ? AND model_id = ? AND day_key = ?`,
        )
        .run(nextToday, minuteKey, nextMin, now.toISOString(), userId, modelId, dayKey);
    } else {
      this.db
        .prepare(
          `INSERT INTO one_core_user_quotas
           (user_id, model_id, day_key, calls_today, tokens_today, minute_key, calls_this_minute, updated_at)
           VALUES (?, ?, ?, 1, 0, ?, 1, ?)`,
        )
        .run(userId, modelId, dayKey, minuteKey, now.toISOString());
    }

    return { allowed: true, callsToday: nextToday, callsThisMinute: nextMin };
  }

  addUserQuotaTokens(userId: string, modelId: string, tokens: number): void {
    const dayKey = new Date().toISOString().slice(0, 10);
    this.db
      .prepare(
        `UPDATE one_core_user_quotas
         SET tokens_today = tokens_today + ?, updated_at = ?
         WHERE user_id = ? AND model_id = ? AND day_key = ?`,
      )
      .run(Math.max(0, Math.round(tokens)), new Date().toISOString(), userId, modelId, dayKey);
  }

  getUserQuotaSummary(userId: string): Array<{
    modelId: string;
    dayKey: string;
    callsToday: number;
    tokensToday: number;
  }> {
    const dayKey = new Date().toISOString().slice(0, 10);
    const rows = this.db
      .prepare('SELECT model_id, day_key, calls_today, tokens_today FROM one_core_user_quotas WHERE user_id = ? AND day_key = ?')
      .all(userId, dayKey) as any[];
    return rows.map((r) => ({
      modelId: String(r.model_id),
      dayKey: String(r.day_key),
      callsToday: Number(r.calls_today || 0),
      tokensToday: Number(r.tokens_today || 0),
    }));
  }

  getAggregateTodayUsage(): { callsToday: number; tokensToday: number; activeUsersToday: number } {
    const dayKey = new Date().toISOString().slice(0, 10);
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(calls_today),0) as calls, COALESCE(SUM(tokens_today),0) as tokens, COUNT(DISTINCT user_id) as users
         FROM one_core_user_quotas WHERE day_key = ?`,
      )
      .get(dayKey) as any;
    return {
      callsToday: Number(row?.calls || 0),
      tokensToday: Number(row?.tokens || 0),
      activeUsersToday: Number(row?.users || 0),
    };
  }

  // ---- Domain Scores & Leaderboards ----

  upsertDomainScore(params: {
    modelId: string;
    domain: OneCoreDomain;
    score: number;
    ttftMs: number;
    latencyMs: number;
    errorRate: number;
    incrementVerified?: boolean;
  }): DomainScoreRecord {
    const now = new Date().toISOString();
    const prev = this.db
      .prepare('SELECT * FROM one_core_domain_scores WHERE model_id = ? AND domain = ?')
      .get(params.modelId, params.domain) as any;

    const clamped = Math.max(0, Math.min(100, Math.round(params.score * 10) / 10));
    if (prev) {
      const nextSamples = Number(prev.sample_count || 0) + 1;
      const nextVerified = Number(prev.verified_runs || 0) + (params.incrementVerified ? 1 : 0);
      const blendedScore = params.incrementVerified
        ? Math.round((Number(prev.score || 0) * 0.35 + clamped * 0.65) * 10) / 10
        : Math.round((Number(prev.score || 0) * 0.8 + clamped * 0.2) * 10) / 10;
      const nextTtft =
        params.ttftMs > 0
          ? Number(prev.avg_ttft_ms || 0) > 0
            ? Math.round((Number(prev.avg_ttft_ms) * 0.7 + params.ttftMs * 0.3) * 10) / 10
            : Math.round(params.ttftMs * 10) / 10
          : Number(prev.avg_ttft_ms || 0);
      const nextLat =
        params.latencyMs > 0
          ? Number(prev.avg_latency_ms || 0) > 0
            ? Math.round((Number(prev.avg_latency_ms) * 0.7 + params.latencyMs * 0.3) * 10) / 10
            : Math.round(params.latencyMs * 10) / 10
          : Number(prev.avg_latency_ms || 0);
      const nextErr = Math.round((Number(prev.error_rate || 0) * 0.7 + params.errorRate * 0.3) * 1000) / 1000;

      this.db
        .prepare(
          `UPDATE one_core_domain_scores
           SET score = ?, sample_count = ?, verified_runs = ?, avg_ttft_ms = ?, avg_latency_ms = ?, error_rate = ?, updated_at = ?
           WHERE model_id = ? AND domain = ?`,
        )
        .run(blendedScore, nextSamples, nextVerified, nextTtft, nextLat, nextErr, now, params.modelId, params.domain);
    } else {
      this.db
        .prepare(
          `INSERT INTO one_core_domain_scores
           (model_id, domain, score, sample_count, verified_runs, avg_ttft_ms, avg_latency_ms, error_rate, updated_at)
           VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)`,
        )
        .run(
          params.modelId,
          params.domain,
          clamped,
          params.incrementVerified ? 1 : 0,
          Math.max(0, Math.round(params.ttftMs * 10) / 10),
          Math.max(0, Math.round(params.latencyMs * 10) / 10),
          Math.max(0, Math.min(1, params.errorRate)),
          now,
        );
    }

    const row = this.db
      .prepare('SELECT * FROM one_core_domain_scores WHERE model_id = ? AND domain = ?')
      .get(params.modelId, params.domain) as any;
    return {
      modelId: String(row.model_id),
      domain: String(row.domain) as OneCoreDomain,
      score: Number(row.score),
      sampleCount: Number(row.sample_count),
      verifiedRuns: Number(row.verified_runs),
      avgTtftMs: Number(row.avg_ttft_ms),
      avgLatencyMs: Number(row.avg_latency_ms),
      errorRate: Number(row.error_rate),
      updatedAt: String(row.updated_at),
    };
  }

  getDomainScore(modelId: string, domain: OneCoreDomain): DomainScoreRecord | null {
    const row = this.db
      .prepare('SELECT * FROM one_core_domain_scores WHERE model_id = ? AND domain = ?')
      .get(modelId, domain) as any;
    if (!row) return null;
    return {
      modelId: String(row.model_id),
      domain: String(row.domain) as OneCoreDomain,
      score: Number(row.score),
      sampleCount: Number(row.sample_count),
      verifiedRuns: Number(row.verified_runs),
      avgTtftMs: Number(row.avg_ttft_ms),
      avgLatencyMs: Number(row.avg_latency_ms),
      errorRate: Number(row.error_rate),
      updatedAt: String(row.updated_at),
    };
  }

  getDomainLeaderboard(domain: OneCoreDomain): DomainLeaderboardEntry[] {
    const rows = this.db
      .prepare(
        `SELECT s.*, m.display_name, m.provider, m.tier, m.is_free, m.is_local, m.is_open_weight, m.last_status
         FROM one_core_domain_scores s
         JOIN one_core_models m ON m.id = s.model_id
         WHERE s.domain = ?
         ORDER BY
           CASE m.tier WHEN 'A' THEN 0 WHEN 'B' THEN 1 ELSE 2 END,
           s.score DESC,
           s.avg_ttft_ms ASC`,
      )
      .all(domain) as any[];

    return rows.map((r, idx) => ({
      modelId: String(r.model_id),
      domain,
      score: Number(r.score),
      sampleCount: Number(r.sample_count),
      verifiedRuns: Number(r.verified_runs),
      avgTtftMs: Number(r.avg_ttft_ms),
      avgLatencyMs: Number(r.avg_latency_ms),
      errorRate: Number(r.error_rate),
      updatedAt: String(r.updated_at),
      displayName: String(r.display_name),
      provider: String(r.provider),
      tier: r.tier as OneCoreTier,
      isFree: Boolean(r.is_free),
      isLocal: Boolean(r.is_local),
      isOpenWeight: Boolean(r.is_open_weight),
      lastStatus: r.last_status as OneCoreModelProfile['lastStatus'],
      rank: idx + 1,
      isChampion: idx === 0 && r.tier !== 'C' && Number(r.verified_runs) > 0,
    }));
  }

  getAllDomainLeaderboards(): Record<OneCoreDomain, DomainLeaderboardEntry[]> {
    const out = {} as Record<OneCoreDomain, DomainLeaderboardEntry[]>;
    for (const d of ONE_CORE_DOMAINS) {
      out[d] = this.getDomainLeaderboard(d);
    }
    return out;
  }

  // ---- Benchmark Runs & Traceable Evidence ----

  saveBenchmarkReport(report: BenchmarkRunReport): void {
    this.db
      .prepare(
        `INSERT INTO one_core_benchmark_runs (
          run_id, model_id, triggered_by, started_at, completed_at,
          cases_total, cases_passed, overall_score,
          dimension_scores_json, domain_scores_json,
          avg_ttft_ms, avg_latency_ms, error_rate, recommended_tier
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        report.runId,
        report.modelId,
        report.triggeredBy,
        report.startedAt,
        report.completedAt,
        report.casesTotal,
        report.casesPassed,
        report.overallScore,
        JSON.stringify(report.dimensionScores),
        JSON.stringify(report.domainScores),
        report.avgTtftMs,
        report.avgLatencyMs,
        report.errorRate,
        report.recommendedTier,
      );

    const insertEv = this.db.prepare(
      `INSERT INTO one_core_benchmark_evidence
       (run_id, case_id, dimension, title, passed, score, ttft_ms, total_ms, reason, output_excerpt, error_message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const ev of report.evidence) {
      insertEv.run(
        report.runId,
        ev.caseId,
        ev.dimension,
        ev.title,
        ev.passed ? 1 : 0,
        ev.score,
        ev.ttftMs,
        ev.totalMs,
        ev.reason.slice(0, 300),
        ev.outputExcerpt.slice(0, 500),
        ev.errorMessage ? ev.errorMessage.slice(0, 300) : null,
      );
    }

    this.db
      .prepare('UPDATE one_core_models SET last_tested_at = ?, updated_at = ? WHERE id = ?')
      .run(report.completedAt, report.completedAt, report.modelId);
  }

  listBenchmarkReports(modelId?: string, limit = 20): BenchmarkRunReport[] {
    const rows = (
      modelId
        ? this.db
            .prepare('SELECT * FROM one_core_benchmark_runs WHERE model_id = ? ORDER BY completed_at DESC LIMIT ?')
            .all(modelId, Math.min(100, Math.max(1, limit)))
        : this.db
            .prepare('SELECT * FROM one_core_benchmark_runs ORDER BY completed_at DESC LIMIT ?')
            .all(Math.min(100, Math.max(1, limit)))
    ) as any[];

    const evStmt = this.db.prepare('SELECT * FROM one_core_benchmark_evidence WHERE run_id = ? ORDER BY id ASC');
    return rows.map((r) => {
      const evRows = evStmt.all(String(r.run_id)) as any[];
      return {
        runId: String(r.run_id),
        modelId: String(r.model_id),
        triggeredBy: String(r.triggered_by),
        startedAt: String(r.started_at),
        completedAt: String(r.completed_at),
        casesTotal: Number(r.cases_total),
        casesPassed: Number(r.cases_passed),
        overallScore: Number(r.overall_score),
        dimensionScores: JSON.parse(String(r.dimension_scores_json || '{}')) as Record<BenchmarkDimension, number>,
        domainScores: JSON.parse(String(r.domain_scores_json || '{}')) as Partial<Record<OneCoreDomain, number>>,
        avgTtftMs: Number(r.avg_ttft_ms),
        avgLatencyMs: Number(r.avg_latency_ms),
        errorRate: Number(r.error_rate),
        recommendedTier: r.recommended_tier as OneCoreTier,
        evidence: evRows.map((e) => ({
          caseId: String(e.case_id),
          dimension: String(e.dimension) as BenchmarkDimension,
          title: String(e.title),
          passed: Boolean(e.passed),
          score: Number(e.score),
          ttftMs: Number(e.ttft_ms),
          totalMs: Number(e.total_ms),
          reason: String(e.reason),
          outputExcerpt: String(e.output_excerpt),
          errorMessage: e.error_message ? String(e.error_message) : undefined,
        })),
      };
    });
  }

  // ---- Real Request Stream & Council Ledger ----

  recordRequestTrace(trace: OneCoreRequestTrace): void {
    this.db
      .prepare(
        `INSERT INTO one_core_request_traces (
          id, caller_user_id, domain, task_label, selected_model_id, provider, tier,
          ok, ttft_ms, total_ms, tokens_in, tokens_out, retries_used, failover_count,
          council_used, error_code, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        trace.id,
        trace.callerUserId,
        trace.domain,
        trace.taskLabel.slice(0, 120),
        trace.selectedModelId,
        trace.provider,
        trace.tier,
        trace.ok ? 1 : 0,
        trace.ttftMs,
        trace.totalMs,
        trace.tokensIn,
        trace.tokensOut,
        trace.retriesUsed,
        trace.failoverCount,
        trace.councilUsed ? 1 : 0,
        trace.errorCode || null,
        trace.errorMessage ? trace.errorMessage.slice(0, 300) : null,
        trace.createdAt,
      );
  }

  listRequestTraces(opts?: { userId?: string; onlyErrors?: boolean; limit?: number }): OneCoreRequestTrace[] {
    const limit = Math.min(200, Math.max(1, opts?.limit || 40));
    let rows: any[];
    if (opts?.userId && opts?.onlyErrors) {
      rows = this.db
        .prepare('SELECT * FROM one_core_request_traces WHERE caller_user_id = ? AND ok = 0 ORDER BY created_at DESC LIMIT ?')
        .all(opts.userId, limit);
    } else if (opts?.userId) {
      rows = this.db
        .prepare('SELECT * FROM one_core_request_traces WHERE caller_user_id = ? ORDER BY created_at DESC LIMIT ?')
        .all(opts.userId, limit);
    } else if (opts?.onlyErrors) {
      rows = this.db
        .prepare('SELECT * FROM one_core_request_traces WHERE ok = 0 ORDER BY created_at DESC LIMIT ?')
        .all(limit);
    } else {
      rows = this.db.prepare('SELECT * FROM one_core_request_traces ORDER BY created_at DESC LIMIT ?').all(limit);
    }

    return rows.map((r) => ({
      id: String(r.id),
      callerUserId: String(r.caller_user_id),
      domain: String(r.domain) as OneCoreDomain,
      taskLabel: String(r.task_label),
      selectedModelId: String(r.selected_model_id),
      provider: String(r.provider),
      tier: r.tier as OneCoreTier,
      ok: Boolean(r.ok),
      ttftMs: Number(r.ttft_ms),
      totalMs: Number(r.total_ms),
      tokensIn: Number(r.tokens_in),
      tokensOut: Number(r.tokens_out),
      retriesUsed: Number(r.retries_used),
      failoverCount: Number(r.failover_count),
      councilUsed: Boolean(r.council_used),
      errorCode: r.error_code ? String(r.error_code) : undefined,
      errorMessage: r.error_message ? String(r.error_message) : undefined,
      createdAt: String(r.created_at),
    }));
  }

  recordCouncilRun(run: CouncilReviewRecord): void {
    this.db
      .prepare(
        `INSERT INTO one_core_council_runs (
          id, request_id, caller_user_id, domain, primary_model_id, reviewer_model_id,
          approved_without_change, severity, issues_json, revised, extra_latency_ms, extra_tokens, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.id,
        run.requestId,
        run.callerUserId,
        run.domain,
        run.primaryModelId,
        run.reviewerModelId,
        run.approvedWithoutChange ? 1 : 0,
        run.severity,
        JSON.stringify(run.issuesFound.slice(0, 12)),
        run.revised ? 1 : 0,
        run.extraLatencyMs,
        run.extraTokens,
        run.createdAt,
      );
  }

  listCouncilRuns(limit = 30): CouncilReviewRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM one_core_council_runs ORDER BY created_at DESC LIMIT ?')
      .all(Math.min(100, Math.max(1, limit))) as any[];
    return rows.map((r) => ({
      id: String(r.id),
      requestId: String(r.request_id),
      callerUserId: String(r.caller_user_id),
      domain: String(r.domain) as OneCoreDomain,
      primaryModelId: String(r.primary_model_id),
      reviewerModelId: String(r.reviewer_model_id),
      approvedWithoutChange: Boolean(r.approved_without_change),
      severity: (r.severity || 'none') as CouncilReviewRecord['severity'],
      issuesFound: JSON.parse(String(r.issues_json || '[]')),
      revised: Boolean(r.revised),
      extraLatencyMs: Number(r.extra_latency_ms),
      extraTokens: Number(r.extra_tokens),
      createdAt: String(r.created_at),
    }));
  }

  // ---- Evolution Versioned Policies ----

  getActiveEvolutionPolicy(): EvolutionPolicyVersion {
    const row = this.db
      .prepare('SELECT * FROM one_core_evolution_policies WHERE active = 1 ORDER BY version DESC LIMIT 1')
      .get() as any;
    if (!row) {
      this.ensureInitialEvolutionPolicy();
      return this.getActiveEvolutionPolicy();
    }
    return this.mapPolicyRow(row);
  }

  saveAndActivateEvolutionPolicy(input: {
    summary: string;
    triggerEvidence: string;
    weights: EvolutionRoutingWeights;
    tierActions: EvolutionPolicyVersion['tierActions'];
    autoApplied?: boolean;
  }): EvolutionPolicyVersion {
    const now = new Date().toISOString();
    this.db.prepare('UPDATE one_core_evolution_policies SET active = 0 WHERE active = 1').run();
    const res = this.db
      .prepare(
        `INSERT INTO one_core_evolution_policies
         (active, auto_applied, summary, trigger_evidence, weights_json, tier_actions_json, created_at)
         VALUES (1, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.autoApplied === false ? 0 : 1,
        input.summary.slice(0, 240),
        input.triggerEvidence.slice(0, 500),
        JSON.stringify(input.weights),
        JSON.stringify(input.tierActions),
        now,
      );
    const ver = Number(res.lastInsertRowid);
    const row = this.db.prepare('SELECT * FROM one_core_evolution_policies WHERE version = ?').get(ver);
    return this.mapPolicyRow(row);
  }

  rollbackEvolutionPolicy(targetVersion: number): EvolutionPolicyVersion | null {
    const row = this.db.prepare('SELECT * FROM one_core_evolution_policies WHERE version = ?').get(targetVersion);
    if (!row) return null;
    this.db.prepare('UPDATE one_core_evolution_policies SET active = 0 WHERE active = 1').run();
    this.db.prepare('UPDATE one_core_evolution_policies SET active = 1 WHERE version = ?').run(targetVersion);
    return this.mapPolicyRow(
      this.db.prepare('SELECT * FROM one_core_evolution_policies WHERE version = ?').get(targetVersion),
    );
  }

  listEvolutionPolicies(limit = 25): EvolutionPolicyVersion[] {
    const rows = this.db
      .prepare('SELECT * FROM one_core_evolution_policies ORDER BY version DESC LIMIT ?')
      .all(Math.min(100, Math.max(1, limit))) as any[];
    return rows.map((r) => this.mapPolicyRow(r));
  }

  private mapPolicyRow(row: any): EvolutionPolicyVersion {
    return {
      version: Number(row.version),
      active: Boolean(row.active),
      autoApplied: Boolean(row.auto_applied),
      summary: String(row.summary),
      triggerEvidence: String(row.trigger_evidence),
      weights: JSON.parse(String(row.weights_json || JSON.stringify(DEFAULT_EVOLUTION_WEIGHTS))),
      tierActions: JSON.parse(String(row.tier_actions_json || '[]')),
      createdAt: String(row.created_at),
    };
  }

  close(): void {
    try {
      this.db.close();
    } catch {}
  }
}

let sharedStore: OneCoreStore | null = null;
export function getSharedOneCoreStore(): OneCoreStore {
  if (!sharedStore) {
    sharedStore = new OneCoreStore();
  }
  return sharedStore;
}
