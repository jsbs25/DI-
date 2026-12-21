/**
 * ONE INTERPRETER — SQLite Persistence, Secure Storage & Cost/Quota Engine (Parts 6, 11, 12, 14, 15, 17)
 *
 * Uses Node's built-in node:sqlite (DatabaseSync, WAL mode) matching existing One services
 * (server/learningLoop/db.ts, server/museState/db.ts, server/oneAi/db.ts).
 * All queries are strictly parameterized. All file paths are strictly confined to server_data/interpreter_storage.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { guestBreaker, type GuestBreakerSnapshot } from './guestBreaker.ts';
import { GUEST_TEMP_RECORDING_CAP_BYTES, isGuestTempUserId } from '../guestTemp.ts';

export type InterpreterMode =
  | 'face_to_face'
  | 'classroom'
  | 'meeting'
  | 'live_call'
  | 'language_learning';

export type InterpreterSessionStatus = 'created' | 'active' | 'paused' | 'ended' | 'error';

export type PdfLayoutType =
  | 'vertical'
  | 'reverse_vertical'
  | 'parallel'
  | 'multilingual'
  | 'executive_minutes'
  | 'clean_transcript';

export type InterpreterBookmarkKind = 'highlight' | 'action' | 'question';

export interface InterpreterBookmarkRow {
  id: string;
  sessionId: string;
  segmentId: string | null;
  timestampMs: number;
  kind: InterpreterBookmarkKind;
  note: string;
  createdAt: string;
}

export interface InterpreterSessionRow {
  id: string;
  ownerUserId: string;
  title: string;
  folderName: string;
  mode: InterpreterMode;
  myLanguage: string;
  otherLanguage: string;
  sourceLanguage: string;
  targetLanguage: string;
  bidirectional: boolean;
  provider: string;
  modelId: string;
  isFallbackProvider: boolean;
  status: InterpreterSessionStatus;
  recordingConsentConfirmed: boolean;
  livekitRoomName: string | null;
  startedAt: string;
  endedAt: string | null;
  durationSec: number;
  audioMinutes: number;
  estimatedCostUsd: number;
  createdAt: string;
  updatedAt: string;
}

export interface InterpreterParticipantRow {
  id: string;
  sessionId: string;
  label: string;
  role: 'self' | 'other' | 'remote' | 'speaker';
  language: string;
  livekitIdentity: string | null;
  createdAt: string;
}

export interface InterpreterTranscriptSegmentRow {
  id: string;
  sessionId: string;
  seq: number;
  direction: 'A' | 'B';
  speakerId: string;
  speakerLabel: string;
  speakerUncertain: boolean;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  startMs: number;
  endMs: number;
  status: 'partial' | 'finalized' | 'error';
  provider: string;
  confidence: number | null;
  recordingId: string | null;
  createdAt: string;
}

export interface InterpreterRefinedSegmentRow {
  id: string;
  sessionId: string;
  rawSegmentId: string;
  refinedSourceText: string;
  refinedTranslatedText: string;
  terminologyNotes: string;
  uncertainFlagsJson: string;
  provider: string;
  createdAt: string;
}

export interface InterpreterRefinementBundleRow {
  sessionId: string;
  executiveSummary: string;
  keyVocabularyJson: string;
  glossaryJson: string;
  learningNotes: string;
  provider: string;
  createdAt: string;
}

export interface InterpreterRecordingRow {
  id: string;
  sessionId: string;
  ownerUserId: string;
  mimeType: string;
  totalBytes: number;
  chunkCount: number;
  durationSec: number;
  sha256: string;
  storageRelPath: string;
  status: 'recording' | 'ready' | 'failed';
  createdAt: string;
  updatedAt: string;
}

export interface InterpreterDocumentRow {
  id: string;
  sessionId: string;
  ownerUserId: string;
  title: string;
  layout: PdfLayoutType;
  includeRefined: boolean;
  includeAiSummary: boolean;
  engine: string;
  byteSize: number;
  pageCount: number;
  storageRelPath: string;
  createdAt: string;
}

export interface InterpreterQualityReportRow {
  id: string;
  sessionId: string;
  segmentId: string | null;
  reviewerUserId: string;
  accuracyScore: number;
  fluencyScore: number;
  terminologyNotes: string;
  createdAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'server_data');
const STORAGE_ROOT = path.join(DATA_DIR, 'interpreter_storage');
const AUDIO_ROOT = path.join(STORAGE_ROOT, 'audio');
const DOCS_ROOT = path.join(STORAGE_ROOT, 'docs');
const DB_PATH = path.join(DATA_DIR, 'one_interpreter.db');

// Signed download token HMAC secret (server-side only; ephemeral random fallback if env unset)
const DOWNLOAD_SIGNING_SECRET =
  (process.env.INTERPRETER_SIGNING_SECRET || process.env.SESSION_SECRET || '').trim() ||
  crypto.randomBytes(32).toString('hex');

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{6,80}$/;

/** 2026-12-11 23:51 同声传译对游客开放：游客科目为 `guest:<ip>`。 */
export function isGuestInterpreterUser(userId: string | null | undefined): boolean {
  return typeof userId === 'string' && userId.startsWith('guest:');
}

function assertSafeId(id: string, label = 'id'): string {
  const clean = String(id || '').trim();
  if (!SAFE_ID_RE.test(clean)) {
    throw new Error(`Invalid ${label}`);
  }
  return clean;
}

export function resolveSafeStoragePath(rootDir: string, ...parts: string[]): string {
  const base = path.resolve(rootDir);
  const resolved = path.resolve(base, ...parts);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw new Error('Storage path escapes sandbox directory');
  }
  return resolved;
}

export function createCompanionShareToken(opts: {
  sessionId: string;
  userId: string;
  ttlSec?: number;
}): { token: string; expiresAt: number } {
  const expiresAt = Math.floor(Date.now() / 1000) + Math.min(14400, Math.max(300, opts.ttlSec ?? 7200));
  const payload = JSON.stringify({
    t: 'companion',
    id: opts.sessionId,
    u: opts.userId,
    exp: expiresAt,
  });
  const sig = crypto.createHmac('sha256', DOWNLOAD_SIGNING_SECRET).update(payload).digest('base64url');
  return {
    token: `${Buffer.from(payload, 'utf8').toString('base64url')}.${sig}`,
    expiresAt,
  };
}

export function verifyCompanionShareToken(token: string): {
  valid: boolean;
  sessionId?: string;
  userId?: string;
  expiresAt?: number;
} {
  try {
    const [b64, sig] = String(token || '').split('.');
    if (!b64 || !sig) return { valid: false };
    const payload = Buffer.from(b64, 'base64url').toString('utf8');
    const expectedSig = crypto
      .createHmac('sha256', DOWNLOAD_SIGNING_SECRET)
      .update(payload)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { valid: false };
    const parsed = JSON.parse(payload) as { t?: string; id?: string; u?: string; exp?: number };
    const nowSec = Math.floor(Date.now() / 1000);
    if (parsed.t !== 'companion' || !parsed.id || !Number.isFinite(parsed.exp) || Number(parsed.exp) < nowSec) {
      return { valid: false };
    }
    return {
      valid: true,
      sessionId: String(parsed.id),
      userId: String(parsed.u || ''),
      expiresAt: Number(parsed.exp),
    };
  } catch {
    return { valid: false };
  }
}

export function createSignedDownloadToken(opts: {
  resourceType: 'recording' | 'document';
  resourceId: string;
  userId: string;
  isBoss?: boolean;
  ttlSec?: number;
}): { token: string; expiresAt: number } {
  const expiresAt = Math.floor(Date.now() / 1000) + Math.min(3600, Math.max(60, opts.ttlSec ?? 600));
  const payload = JSON.stringify({
    t: opts.resourceType,
    id: opts.resourceId,
    u: opts.userId,
    b: opts.isBoss ? 1 : 0,
    exp: expiresAt,
  });

  const sig = crypto.createHmac('sha256', DOWNLOAD_SIGNING_SECRET).update(payload).digest('base64url');
  return {
    token: `${Buffer.from(payload, 'utf8').toString('base64url')}.${sig}`,
    expiresAt,
  };
}

export function verifySignedDownloadToken(
  token: string,
  expectedType: 'recording' | 'document',
  expectedResourceId: string,
): { valid: boolean; userId?: string; isBoss?: boolean } {
  try {
    const [b64, sig] = String(token || '').split('.');
    if (!b64 || !sig) return { valid: false };
    const payload = Buffer.from(b64, 'base64url').toString('utf8');
    const expectedSig = crypto
      .createHmac('sha256', DOWNLOAD_SIGNING_SECRET)
      .update(payload)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { valid: false };

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.startsWith('{')) {
      const parsed = JSON.parse(payload) as { t?: string; id?: string; u?: string; b?: number; exp?: number };
      if (parsed.t !== expectedType || parsed.id !== expectedResourceId) return { valid: false };
      if (!Number.isFinite(parsed.exp) || Number(parsed.exp) < nowSec) return { valid: false };
      return { valid: true, userId: String(parsed.u || ''), isBoss: Boolean(parsed.b) };
    }

    // Backwards-compatible support for colon-delimited and base64url-encoded userId tokens
    const [rType, rId, userIdRaw, expStr] = payload.split(':');
    const exp = Number(expStr || 0);
    if (rType !== expectedType || rId !== expectedResourceId) return { valid: false };
    if (!Number.isFinite(exp) || exp < nowSec) return { valid: false };
    let userId: string;
    try {
      const decoded = Buffer.from(String(userIdRaw || ''), 'base64url').toString('utf8');
      userId =
        decoded && Buffer.from(decoded, 'utf8').toString('base64url') === userIdRaw
          ? decoded
          : String(userIdRaw || '');
    } catch {
      userId = String(userIdRaw || '');
    }
    return { valid: true, userId, isBoss: false };
  } catch {
    return { valid: false };
  }
}

class InterpreterDatabase {
  private db: DatabaseSync;

  /* 2026-12-11 23:51 游客内存档：游客会话/片段/精校/PDF 只放内存，不写库、不写盘。
   * 进程内有效（4 小时过期、最多 500 会话、游客 PDF 总量 100MB 上限），重启即失——游客无档案。 */
  private guestSessions = new Map<string, InterpreterSessionRow>();
  private guestSessionCreatedAt = new Map<string, number>();
  private guestParticipants = new Map<string, InterpreterParticipantRow[]>();
  private guestSegments = new Map<string, InterpreterTranscriptSegmentRow[]>();
  private guestRefinements = new Map<
    string,
    { bundle: InterpreterRefinementBundleRow | null; segments: InterpreterRefinedSegmentRow[] }
  >();
  private guestDocuments = new Map<string, { row: InterpreterDocumentRow; buffer: Buffer }>();
  private guestBookmarks = new Map<string, InterpreterBookmarkRow[]>();

  private dropGuestSession(sessionId: string): void {
    this.guestSessions.delete(sessionId);
    this.guestSessionCreatedAt.delete(sessionId);
    this.guestParticipants.delete(sessionId);
    this.guestSegments.delete(sessionId);
    this.guestRefinements.delete(sessionId);
    this.guestBookmarks.delete(sessionId);
    for (const [docId, doc] of this.guestDocuments) {
      if (doc.row.sessionId === sessionId) this.guestDocuments.delete(docId);
    }
  }

  private pruneGuestStore(): void {
    const cutoff = Date.now() - 4 * 60 * 60 * 1000;
    for (const [id, ts] of this.guestSessionCreatedAt) {
      if (ts < cutoff) this.dropGuestSession(id);
    }
    if (this.guestSessions.size > 500) {
      const sorted = [...this.guestSessionCreatedAt.entries()].sort((a, b) => a[1] - b[1]);
      for (const [id] of sorted.slice(0, this.guestSessions.size - 500)) this.dropGuestSession(id);
    }
    let docBytes = 0;
    for (const d of this.guestDocuments.values()) docBytes += d.buffer.length;
    if (docBytes > 100 * 1024 * 1024) {
      const docs = [...this.guestDocuments.entries()].sort(
        (a, b) => Date.parse(a[1].row.createdAt) - Date.parse(b[1].row.createdAt),
      );
      for (const [docId, d] of docs) {
        if (docBytes <= 100 * 1024 * 1024) break;
        docBytes -= d.buffer.length;
        this.guestDocuments.delete(docId);
      }
    }
  }

  constructor() {
    fs.mkdirSync(AUDIO_ROOT, { recursive: true });
    fs.mkdirSync(DOCS_ROOT, { recursive: true });
    this.db = new DatabaseSync(DB_PATH);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
    this.loadGuestBreakerState();
  }

  private retentionSweepTimer: ReturnType<typeof setInterval> | null = null;

  private getAdminSetting(key: string): string | null {
    try {
      const row = this.db
        .prepare(`SELECT value FROM interpreter_admin_settings WHERE key = ?`)
        .get(key) as { value?: string } | undefined;
      return row?.value ?? null;
    } catch {
      return null;
    }
  }

  private setAdminSetting(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO interpreter_admin_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, value, new Date().toISOString());
  }

  /** F6：重启恢复当日游客聚合 + Boss 上限覆盖（聚合表无 IP/会话明细）。 */
  private loadGuestBreakerState(): void {
    try {
      const capRaw = this.getAdminSetting('guest_breaker_cap_usd');
      const today = new Date().toISOString().slice(0, 10);
      const row = this.db
        .prepare(`SELECT * FROM interpreter_guest_daily_cost WHERE date = ?`)
        .get(today) as any;
      guestBreaker.hydrate({
        date: today,
        minutes: Number(row?.minutes || 0),
        costUsd: Number(row?.cost_usd || 0),
        bonusUsd: Number(row?.bonus_usd || 0),
        manualTripped: Boolean(row?.manual_tripped),
        degradedSessions: Number(row?.degraded_sessions || 0),
        capUsdOverride: capRaw === null ? null : Number(capRaw),
      });
    } catch {}
  }

  /** F6：把当日聚合落盘（每笔游客用量与 Boss 操作后调用，量小可同步写）。 */
  private persistGuestDailyCost(): void {
    try {
      const snap = guestBreaker.snapshot();
      this.db
        .prepare(
          `INSERT INTO interpreter_guest_daily_cost
             (date, minutes, cost_usd, bonus_usd, manual_tripped, degraded_sessions, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(date) DO UPDATE SET
             minutes = excluded.minutes, cost_usd = excluded.cost_usd,
             bonus_usd = excluded.bonus_usd, manual_tripped = excluded.manual_tripped,
             degraded_sessions = excluded.degraded_sessions, updated_at = excluded.updated_at`,
        )
        .run(
          snap.date,
          snap.todayMinutes,
          snap.todayCostUsd,
          snap.bonusUsd,
          snap.manualTripped ? 1 : 0,
          snap.degradedSessionsToday,
          new Date().toISOString(),
        );
    } catch {}
  }

  /** F6 Boss 可见状态：熔断快照 + 保留期状态。 */
  public getGuestBreakerAdminState(): {
    guestBreaker: GuestBreakerSnapshot;
    retention: {
      retentionDays: number;
      lastPurgeAt: string | null;
      lastPurgedSessions: number;
      lastDryRunAt: string | null;
      lastDryRunSessions: number;
    };
  } {
    return {
      guestBreaker: guestBreaker.snapshot(),
      retention: {
        retentionDays: this.getRetentionDays(),
        lastPurgeAt: this.getAdminSetting('retention_last_purge_at'),
        lastPurgedSessions: Number(this.getAdminSetting('retention_last_purged_sessions') || 0),
        lastDryRunAt: this.getAdminSetting('retention_last_dry_run_at'),
        lastDryRunSessions: Number(this.getAdminSetting('retention_last_dry_run_sessions') || 0),
      },
    };
  }

  /** F6 Boss 操作：改上限 / 立即熔断 / 提前恢复 / 改保留期，全部即时生效并落盘。 */
  public applyGuestBreakerAdmin(input: {
    capUsd?: number;
    action?: 'trip' | 'restore' | 'reset';
    retentionDays?: number;
  }): ReturnType<InterpreterDatabase['getGuestBreakerAdminState']> {
    if (typeof input.capUsd === 'number' && Number.isFinite(input.capUsd) && input.capUsd >= 0) {
      guestBreaker.setCapUsd(input.capUsd);
      this.setAdminSetting('guest_breaker_cap_usd', String(guestBreaker.capUsd));
    }
    if (input.action === 'trip') guestBreaker.trip();
    if (input.action === 'restore' || input.action === 'reset') guestBreaker.restore();
    if (typeof input.retentionDays === 'number' && [0, 30, 90, 180].includes(input.retentionDays)) {
      this.setAdminSetting('retention_days', String(input.retentionDays));
    }
    this.persistGuestDailyCost();
    return this.getGuestBreakerAdminState();
  }

  /** C9 保留期：默认 90 天，0 = 永不过期；Boss 可选 30/90/180/0。 */
  public getRetentionDays(): number {
    const saved = this.getAdminSetting('retention_days');
    if (saved !== null && [0, 30, 90, 180].includes(Number(saved))) return Number(saved);
    const env = Number(process.env.INTERPRETER_LOGIN_RETENTION_DAYS);
    return Number.isFinite(env) && env >= 0 ? env : 90;
  }

  /**
   * C9/C10 批量清理已结束会话：只删 status='ended' 且 updated_at 早于
   * olderThanDays 天的登录会话（active 永不删），走 deleteSession 的删盘
   * 逻辑并清关联 usage/events/quality 行。dryRun 只计数不删。
   * 严禁扩大范围：不删其他用户档案、不动 server_data 整体。
   */
  public purgeEndedSessionsOlderThan(
    olderThanDays: number,
    opts?: { dryRun?: boolean },
  ): { dryRun: boolean; olderThanDays: number; matchedSessions: number; deletedSessions: number } {
    const days = Math.max(0, Math.min(3650, Number(olderThanDays) || 0));
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const rows = this.db
      .prepare(
        `SELECT id FROM interpreter_sessions WHERE status = 'ended' AND updated_at < ?`,
      )
      .all(cutoff) as Array<{ id: string }>;
    const dryRun = opts?.dryRun !== false;
    if (dryRun) {
      this.setAdminSetting('retention_last_dry_run_at', new Date().toISOString());
      this.setAdminSetting('retention_last_dry_run_sessions', String(rows.length));
      return { dryRun: true, olderThanDays: days, matchedSessions: rows.length, deletedSessions: 0 };
    }
    let deleted = 0;
    for (const row of rows) {
      if (this.deleteSessionWithRelations(row.id)) deleted++;
    }
    this.setAdminSetting('retention_last_purge_at', new Date().toISOString());
    this.setAdminSetting('retention_last_purged_sessions', String(deleted));
    try {
      this.recordProviderEvent({
        sessionId: 'global',
        userId: 'system',
        provider: 'retention',
        eventType: 'retention_purge',
        detail: { olderThanDays: days, deletedSessions: deleted },
      });
    } catch {}
    return { dryRun: false, olderThanDays: days, matchedSessions: rows.length, deletedSessions: deleted };
  }

  /** 删一个登录会话及其关联行（片段/精校/录音/文档靠 FK 级联 + deleteSession 删盘）。 */
  private deleteSessionWithRelations(sessionId: string): boolean {
    const clean = assertSafeId(sessionId, 'sessionId');
    for (const table of ['interpreter_usage', 'interpreter_provider_events', 'interpreter_quality_reports']) {
      try {
        this.db.prepare(`DELETE FROM ${table} WHERE session_id = ?`).run(clean);
      } catch {}
    }
    return this.deleteSession(clean);
  }

  /**
   * C10 用户删自己全部同传记录（routes 层须带 confirm 字面值）。
   * 游客只清自己 IP 的内存会话；登录用户删自己全部会话+录音+文档+片段。
   */
  public deleteAllSessionsForUser(userId: string): {
    deletedSessions: number;
    deletedRecordings: number;
    deletedDocuments: number;
  } {
    if (isGuestInterpreterUser(userId)) {
      const mine = [...this.guestSessions.values()].filter((s) => s.ownerUserId === userId);
      let docs = 0;
      for (const s of mine) {
        docs += [...this.guestDocuments.values()].filter((d) => d.row.sessionId === s.id).length;
        this.dropGuestSession(s.id);
      }
      return { deletedSessions: mine.length, deletedRecordings: 0, deletedDocuments: docs };
    }
    const rows = this.db
      .prepare(`SELECT id FROM interpreter_sessions WHERE owner_user_id = ?`)
      .all(userId) as Array<{ id: string }>;
    const recCount = Number(
      (this.db
        .prepare(`SELECT COUNT(*) AS c FROM interpreter_recordings WHERE owner_user_id = ?`)
        .get(userId) as any)?.c || 0,
    );
    const docCount = Number(
      (this.db
        .prepare(`SELECT COUNT(*) AS c FROM interpreter_documents WHERE owner_user_id = ?`)
        .get(userId) as any)?.c || 0,
    );
    let deleted = 0;
    for (const row of rows) {
      if (this.deleteSessionWithRelations(row.id)) deleted++;
    }
    return { deletedSessions: deleted, deletedRecordings: recCount, deletedDocuments: docCount };
  }

  /**
   * C9 自动过期 sweep：每小时一次。首次上线先 dry-run 计数（Boss 在后台
   * 能看到将删数量），之后才真删；保留期为 0 时不删。只删已结束且超期。
   */
  public startRetentionSweep(): void {
    if (this.retentionSweepTimer) return;
    if (process.env.INTERPRETER_RETENTION_SWEEP === 'off') return;
    const run = () => {
      try {
        const days = this.getRetentionDays();
        if (days <= 0) return;
        if (this.getAdminSetting('retention_first_dry_run_done') !== '1') {
          this.purgeEndedSessionsOlderThan(days, { dryRun: true });
          this.setAdminSetting('retention_first_dry_run_done', '1');
          return;
        }
        this.purgeEndedSessionsOlderThan(days, { dryRun: false });
      } catch {}
    };
    const first = setTimeout(run, 5 * 60 * 1000);
    if (typeof first.unref === 'function') first.unref();
    this.retentionSweepTimer = setInterval(run, 60 * 60 * 1000);
    if (typeof this.retentionSweepTimer.unref === 'function') this.retentionSweepTimer.unref();
  }

  private migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS interpreter_sessions (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'face_to_face',
        my_language TEXT NOT NULL DEFAULT 'zh',
        other_language TEXT NOT NULL DEFAULT 'en',
        source_language TEXT NOT NULL DEFAULT 'auto',
        target_language TEXT NOT NULL DEFAULT 'zh',
        bidirectional INTEGER NOT NULL DEFAULT 1,
        provider TEXT NOT NULL DEFAULT 'gemini-4-live-translate',
        model_id TEXT NOT NULL DEFAULT 'gemini-4-live-translate',
        is_fallback_provider INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'created',
        recording_consent_confirmed INTEGER NOT NULL DEFAULT 0,
        livekit_room_name TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        duration_sec REAL NOT NULL DEFAULT 0,
        audio_minutes REAL NOT NULL DEFAULT 0,
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_interp_sessions_owner ON interpreter_sessions(owner_user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS interpreter_participants (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES interpreter_sessions(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'speaker',
        language TEXT NOT NULL DEFAULT 'auto',
        livekit_identity TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_interp_participants_session ON interpreter_participants(session_id);

      CREATE TABLE IF NOT EXISTS interpreter_recordings (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES interpreter_sessions(id) ON DELETE CASCADE,
        owner_user_id TEXT NOT NULL,
        mime_type TEXT NOT NULL DEFAULT 'audio/webm',
        total_bytes INTEGER NOT NULL DEFAULT 0,
        chunk_count INTEGER NOT NULL DEFAULT 0,
        duration_sec REAL NOT NULL DEFAULT 0,
        sha256 TEXT NOT NULL DEFAULT '',
        storage_rel_path TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'recording',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_interp_recordings_session ON interpreter_recordings(session_id);

      CREATE TABLE IF NOT EXISTS interpreter_audio_segments (
        id TEXT PRIMARY KEY,
        recording_id TEXT NOT NULL REFERENCES interpreter_recordings(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL REFERENCES interpreter_sessions(id) ON DELETE CASCADE,
        chunk_index INTEGER NOT NULL,
        byte_size INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        sha256 TEXT NOT NULL,
        storage_rel_path TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(recording_id, chunk_index)
      );

      CREATE TABLE IF NOT EXISTS interpreter_transcript_segments (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES interpreter_sessions(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        direction TEXT NOT NULL DEFAULT 'A',
        speaker_id TEXT NOT NULL DEFAULT 'spk_a',
        speaker_label TEXT NOT NULL DEFAULT 'Speaker A',
        speaker_uncertain INTEGER NOT NULL DEFAULT 0,
        source_language TEXT NOT NULL DEFAULT 'auto',
        target_language TEXT NOT NULL DEFAULT 'zh',
        source_text TEXT NOT NULL DEFAULT '',
        translated_text TEXT NOT NULL DEFAULT '',
        start_ms INTEGER NOT NULL DEFAULT 0,
        end_ms INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'finalized',
        provider TEXT NOT NULL DEFAULT '',
        confidence REAL,
        recording_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_interp_segments_session ON interpreter_transcript_segments(session_id, seq ASC);

      CREATE TABLE IF NOT EXISTS interpreter_refined_segments (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES interpreter_sessions(id) ON DELETE CASCADE,
        raw_segment_id TEXT NOT NULL REFERENCES interpreter_transcript_segments(id) ON DELETE CASCADE,
        refined_source_text TEXT NOT NULL,
        refined_translated_text TEXT NOT NULL,
        terminology_notes TEXT NOT NULL DEFAULT '',
        uncertain_flags_json TEXT NOT NULL DEFAULT '[]',
        provider TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        UNIQUE(session_id, raw_segment_id)
      );

      CREATE TABLE IF NOT EXISTS interpreter_refinement_bundles (
        session_id TEXT PRIMARY KEY REFERENCES interpreter_sessions(id) ON DELETE CASCADE,
        executive_summary TEXT NOT NULL DEFAULT '',
        key_vocabulary_json TEXT NOT NULL DEFAULT '[]',
        glossary_json TEXT NOT NULL DEFAULT '[]',
        learning_notes TEXT NOT NULL DEFAULT '',
        provider TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS interpreter_documents (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES interpreter_sessions(id) ON DELETE CASCADE,
        owner_user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        layout TEXT NOT NULL DEFAULT 'vertical',
        include_refined INTEGER NOT NULL DEFAULT 0,
        include_ai_summary INTEGER NOT NULL DEFAULT 1,
        engine TEXT NOT NULL DEFAULT 'pdfkit',
        byte_size INTEGER NOT NULL DEFAULT 0,
        page_count INTEGER NOT NULL DEFAULT 1,
        storage_rel_path TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_interp_docs_session ON interpreter_documents(session_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS interpreter_bookmarks (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES interpreter_sessions(id) ON DELETE CASCADE,
        segment_id TEXT,
        timestamp_ms INTEGER NOT NULL DEFAULT 0,
        kind TEXT NOT NULL DEFAULT 'highlight',
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_interp_bookmarks_session ON interpreter_bookmarks(session_id, timestamp_ms ASC);

      CREATE TABLE IF NOT EXISTS interpreter_usage (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        audio_minutes REAL NOT NULL DEFAULT 0,
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        target_language TEXT NOT NULL DEFAULT 'zh',
        source_language TEXT NOT NULL DEFAULT 'auto',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_interp_usage_user_date ON interpreter_usage(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS interpreter_provider_events (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        event_type TEXT NOT NULL,
        metric_name TEXT,
        latency_ms REAL,
        detail_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_interp_events_created ON interpreter_provider_events(created_at DESC);

      -- F6 游客付费总额熔断：当日聚合（只有日期/分钟/美元，无用户 id、无 IP、无会话 id）
      CREATE TABLE IF NOT EXISTS interpreter_guest_daily_cost (
        date TEXT PRIMARY KEY,
        minutes REAL NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        bonus_usd REAL NOT NULL DEFAULT 0,
        manual_tripped INTEGER NOT NULL DEFAULT 0,
        degraded_sessions INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      -- Boss 可调设置（熔断上限覆盖、保留期、上次清理数字等键值）
      CREATE TABLE IF NOT EXISTS interpreter_admin_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS interpreter_quality_reports (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES interpreter_sessions(id) ON DELETE CASCADE,
        segment_id TEXT,
        reviewer_user_id TEXT NOT NULL,
        accuracy_score INTEGER NOT NULL,
        fluency_score INTEGER NOT NULL,
        terminology_notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
    `);
    try {
      this.db.exec(`ALTER TABLE interpreter_sessions ADD COLUMN folder_name TEXT NOT NULL DEFAULT '未分类'`);
    } catch {
      // Column already exists
    }
  }

  private mapSession(r: any): InterpreterSessionRow {
    return {
      id: r.id,
      ownerUserId: r.owner_user_id,
      title: r.title,
      folderName: String(r.folder_name || '未分类').trim() || '未分类',
      mode: r.mode,
      myLanguage: r.my_language,
      otherLanguage: r.other_language,
      sourceLanguage: r.source_language,
      targetLanguage: r.target_language,
      bidirectional: Boolean(r.bidirectional),
      provider: r.provider,
      modelId: r.model_id,
      isFallbackProvider: Boolean(r.is_fallback_provider),
      status: r.status,
      recordingConsentConfirmed: Boolean(r.recording_consent_confirmed),
      livekitRoomName: r.livekit_room_name || null,
      startedAt: r.started_at,
      endedAt: r.ended_at || null,
      durationSec: Number(r.duration_sec || 0),
      audioMinutes: Number(r.audio_minutes || 0),
      estimatedCostUsd: Number(r.estimated_cost_usd || 0),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  public createSession(input: {
    ownerUserId: string;
    title?: string;
    folderName?: string;
    mode?: InterpreterMode;
    myLanguage: string;
    otherLanguage: string;
    sourceLanguage?: string;
    targetLanguage: string;
    bidirectional?: boolean;
    provider: string;
    modelId: string;
    isFallbackProvider: boolean;
    recordingConsentConfirmed?: boolean;
    livekitRoomName?: string | null;
  }): InterpreterSessionRow {
    // 2026-12-11 23:51：游客会话只放内存，不写库。
    if (isGuestInterpreterUser(input.ownerUserId)) {
      this.pruneGuestStore();
      const id = `int_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
      const now = new Date().toISOString();
      const row: InterpreterSessionRow = {
        id,
        ownerUserId: input.ownerUserId,
        title:
          (input.title || '').trim().slice(0, 120) ||
          `Interpreter Session ${now.slice(0, 16).replace('T', ' ')}`,
        folderName: String(input.folderName || '未分类').trim().slice(0, 48) || '未分类',
        mode: input.mode || 'face_to_face',
        myLanguage: input.myLanguage,
        otherLanguage: input.otherLanguage,
        sourceLanguage: input.sourceLanguage || 'auto',
        targetLanguage: input.targetLanguage,
        bidirectional: input.bidirectional !== false,
        provider: input.provider,
        modelId: input.modelId,
        isFallbackProvider: input.isFallbackProvider,
        status: 'active',
        recordingConsentConfirmed: Boolean(input.recordingConsentConfirmed),
        livekitRoomName: input.livekitRoomName || null,
        startedAt: now,
        endedAt: null,
        durationSec: 0,
        audioMinutes: 0,
        estimatedCostUsd: 0,
        createdAt: now,
        updatedAt: now,
      };
      this.guestSessions.set(id, row);
      this.guestSessionCreatedAt.set(id, Date.now());
      this.guestParticipants.set(id, [
        {
          id: `part_${crypto.randomBytes(5).toString('hex')}`,
          sessionId: id,
          label: 'Me',
          role: 'self',
          language: input.myLanguage,
          livekitIdentity: null,
          createdAt: now,
        },
        {
          id: `part_${crypto.randomBytes(5).toString('hex')}`,
          sessionId: id,
          label: 'Participant B',
          role: 'other',
          language: input.otherLanguage,
          livekitIdentity: null,
          createdAt: now,
        },
      ]);
      this.guestSegments.set(id, []);
      return { ...row };
    }
    const id = `int_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
    const now = new Date().toISOString();
    const title = (input.title || '').trim().slice(0, 120) || `Interpreter Session ${now.slice(0, 16).replace('T', ' ')}`;
    const mode: InterpreterMode = input.mode || 'face_to_face';

    this.db
      .prepare(
        `INSERT INTO interpreter_sessions (
          id, owner_user_id, title, folder_name, mode, my_language, other_language,
          source_language, target_language, bidirectional, provider, model_id,
          is_fallback_provider, status, recording_consent_confirmed, livekit_room_name,
          started_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.ownerUserId,
        title,
        String(input.folderName || '未分类').trim().slice(0, 48) || '未分类',
        mode,
        input.myLanguage,
        input.otherLanguage,
        input.sourceLanguage || 'auto',
        input.targetLanguage,
        input.bidirectional === false ? 0 : 1,
        input.provider,
        input.modelId,
        input.isFallbackProvider ? 1 : 0,
        input.recordingConsentConfirmed ? 1 : 0,
        input.livekitRoomName || null,
        now,
        now,
        now,
      );

    // Seed default participants A (self) and B (other)
    const pA = `part_${crypto.randomBytes(5).toString('hex')}`;
    const pB = `part_${crypto.randomBytes(5).toString('hex')}`;
    const insertPart = this.db.prepare(
      `INSERT INTO interpreter_participants (id, session_id, label, role, language, created_at) VALUES (?, ?, ?, ?, ?, ?)`
    );
    insertPart.run(pA, id, 'Me', 'self', input.myLanguage, now);
    insertPart.run(pB, id, 'Participant B', 'other', input.otherLanguage, now);

    return this.getSessionById(id)!;
  }

  public ensureSessionPersistedForRecording(session: InterpreterSessionRow): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO interpreter_sessions (
          id, owner_user_id, title, folder_name, mode, my_language, other_language,
          source_language, target_language, bidirectional, provider, model_id,
          is_fallback_provider, status, recording_consent_confirmed, livekit_room_name,
          started_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`
      )
      .run(
        session.id,
        session.ownerUserId,
        session.title || 'Interpreter Session',
        session.folderName || '未分类',
        session.mode || 'face_to_face',
        session.myLanguage || 'zh',
        session.otherLanguage || 'en',
        session.sourceLanguage || 'auto',
        session.targetLanguage || 'en',
        session.bidirectional === false ? 0 : 1,
        session.provider || 'Google Gemini Live',
        session.modelId || 'gemini-4-live-translate',
        session.isFallbackProvider ? 1 : 0,
        session.recordingConsentConfirmed ? 1 : 0,
        session.livekitRoomName || null,
        session.startedAt || now,
        session.createdAt || now,
        now,
      );
  }

  public getSessionById(sessionId: string): InterpreterSessionRow | null {
    // 2026-12-11 23:51：游客会话先查内存。
    const guest = this.guestSessions.get(String(sessionId || '').trim());
    if (guest) return { ...guest };
    try {
      const clean = assertSafeId(sessionId, 'sessionId');
      const row = this.db.prepare(`SELECT * FROM interpreter_sessions WHERE id = ?`).get(clean);
      return row ? this.mapSession(row) : null;
    } catch {
      return null;
    }
  }

  public listFoldersForUser(userId: string): string[] {
    const defaults = ['未分类', '上课', '会议'];
    const set = new Set<string>(defaults);
    if (isGuestInterpreterUser(userId)) {
      for (const s of this.guestSessions.values()) {
        if (s.ownerUserId === userId && s.folderName) set.add(s.folderName);
      }
      return [...set];
    }
    try {
      const rows = this.db
        .prepare(`SELECT DISTINCT folder_name FROM interpreter_sessions WHERE owner_user_id = ? AND folder_name != ''`)
        .all(userId) as Array<{ folder_name: string }>;
      for (const r of rows) {
        const clean = String(r.folder_name || '').trim();
        if (clean) set.add(clean);
      }
    } catch {}
    return [...set];
  }

  public listSessionsForUser(
    userId: string,
    opts?: { search?: string; mode?: string; folder?: string; limit?: number; offset?: number },
  ): Array<
    InterpreterSessionRow & {
      segmentCount: number;
      hasRecording: boolean;
      hasRefined: boolean;
      documentCount: number;
    }
  > {
    // 2026-12-11 23:51：游客只列自己内存里的会话，不读库。
    if (isGuestInterpreterUser(userId)) {
      this.pruneGuestStore();
      const limit = Math.min(100, Math.max(1, Number(opts?.limit || 40)));
      const offset = Math.max(0, Number(opts?.offset || 0));
      const search = String(opts?.search || '').trim().toLowerCase();
      const mode = String(opts?.mode || '').trim();
      const folder = String(opts?.folder || '').trim();
      let list = [...this.guestSessions.values()].filter((s) => s.ownerUserId === userId);
      if (mode && mode !== 'all') list = list.filter((s) => s.mode === mode);
      if (folder && folder !== 'all') list = list.filter((s) => (s.folderName || '未分类') === folder);
      if (search) {
        list = list.filter((s) => {
          if (s.title.toLowerCase().includes(search)) return true;
          const segs = this.guestSegments.get(s.id) || [];
          return segs.some(
            (g) =>
              g.sourceText.toLowerCase().includes(search) ||
              g.translatedText.toLowerCase().includes(search),
          );
        });
      }
      list.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
      return list.slice(offset, offset + limit).map((s) => {
        const segs = this.guestSegments.get(s.id) || [];
        const docs = [...this.guestDocuments.values()].filter((d) => d.row.sessionId === s.id);
        const ref = this.guestRefinements.get(s.id);
        return {
          ...s,
          segmentCount: segs.length,
          hasRecording: false,
          hasRefined: (ref?.segments.length || 0) > 0,
          documentCount: docs.length,
        };
      });
    }
    const limit = Math.min(100, Math.max(1, Number(opts?.limit || 40)));
    const offset = Math.max(0, Number(opts?.offset || 0));
    const search = String(opts?.search || '').trim();
    const mode = String(opts?.mode || '').trim();
    const folder = String(opts?.folder || '').trim();

    let sql = `
      SELECT s.*,
        (SELECT COUNT(*) FROM interpreter_transcript_segments t WHERE t.session_id = s.id) AS segment_count,
        (SELECT COUNT(*) FROM interpreter_recordings r WHERE r.session_id = s.id AND r.total_bytes > 0) AS rec_count,
        (SELECT COUNT(*) FROM interpreter_refined_segments rf WHERE rf.session_id = s.id) AS ref_count,
        (SELECT COUNT(*) FROM interpreter_documents d WHERE d.session_id = s.id) AS doc_count
      FROM interpreter_sessions s
      WHERE s.owner_user_id = ?
    `;
    const params: any[] = [userId];
    if (mode && mode !== 'all') {
      sql += ` AND s.mode = ?`;
      params.push(mode);
    }
    if (folder && folder !== 'all') {
      sql += ` AND COALESCE(NULLIF(s.folder_name, ''), '未分类') = ?`;
      params.push(folder);
    }
    if (search) {
      sql += ` AND (s.title LIKE ? OR EXISTS (SELECT 1 FROM interpreter_transcript_segments ts WHERE ts.session_id = s.id AND (ts.source_text LIKE ? OR ts.translated_text LIKE ?)))`;
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    sql += ` ORDER BY s.updated_at DESC LIMIT ? OFFSET ?`;
    params.push(limit, offset);

    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => ({
      ...this.mapSession(r),
      segmentCount: Number(r.segment_count || 0),
      hasRecording: Number(r.rec_count || 0) > 0,
      hasRefined: Number(r.ref_count || 0) > 0,
      documentCount: Number(r.doc_count || 0),
    }));
  }

  public updateSession(
    sessionId: string,
    patch: Partial<{
      title: string;
      folderName: string;
      mode: InterpreterMode;
      myLanguage: string;
      otherLanguage: string;
      sourceLanguage: string;
      targetLanguage: string;
      bidirectional: boolean;
      provider: string;
      modelId: string;
      isFallbackProvider: boolean;
      status: InterpreterSessionStatus;
      recordingConsentConfirmed: boolean;
      durationSec: number;
      endedAt: string | null;
    }>,
  ): InterpreterSessionRow | null {
    const clean = assertSafeId(sessionId, 'sessionId');
    // 2026-12-11 23:51：游客会话只改内存。
    if (this.guestSessions.has(clean)) {
      const cur = this.guestSessions.get(clean)!;
      const next: InterpreterSessionRow = { ...cur };
      if (patch.title !== undefined) next.title = String(patch.title).trim().slice(0, 120);
      if (patch.folderName !== undefined) next.folderName = String(patch.folderName).trim().slice(0, 48) || '未分类';
      if (patch.mode !== undefined) next.mode = patch.mode;
      if (patch.myLanguage !== undefined) next.myLanguage = patch.myLanguage;
      if (patch.otherLanguage !== undefined) next.otherLanguage = patch.otherLanguage;
      if (patch.sourceLanguage !== undefined) next.sourceLanguage = patch.sourceLanguage;
      if (patch.targetLanguage !== undefined) next.targetLanguage = patch.targetLanguage;
      if (patch.bidirectional !== undefined) next.bidirectional = patch.bidirectional;
      if (patch.provider !== undefined) next.provider = patch.provider;
      if (patch.modelId !== undefined) next.modelId = patch.modelId;
      if (patch.isFallbackProvider !== undefined) next.isFallbackProvider = patch.isFallbackProvider;
      if (patch.status !== undefined) next.status = patch.status;
      if (patch.recordingConsentConfirmed !== undefined)
        next.recordingConsentConfirmed = patch.recordingConsentConfirmed;
      if (patch.durationSec !== undefined)
        next.durationSec = Math.max(0, Number(patch.durationSec) || 0);
      if (patch.endedAt !== undefined) next.endedAt = patch.endedAt;
      next.updatedAt = new Date().toISOString();
      this.guestSessions.set(clean, next);
      return { ...next };
    }
    const sets: string[] = [];
    const vals: any[] = [];
    const mapField = (col: string, val: any) => {
      sets.push(`${col} = ?`);
      vals.push(val);
    };
    if (patch.title !== undefined) mapField('title', String(patch.title).trim().slice(0, 120));
    if (patch.folderName !== undefined) mapField('folder_name', String(patch.folderName).trim().slice(0, 48) || '未分类');
    if (patch.mode !== undefined) mapField('mode', patch.mode);
    if (patch.myLanguage !== undefined) mapField('my_language', patch.myLanguage);
    if (patch.otherLanguage !== undefined) mapField('other_language', patch.otherLanguage);
    if (patch.sourceLanguage !== undefined) mapField('source_language', patch.sourceLanguage);
    if (patch.targetLanguage !== undefined) mapField('target_language', patch.targetLanguage);
    if (patch.bidirectional !== undefined) mapField('bidirectional', patch.bidirectional ? 1 : 0);
    if (patch.provider !== undefined) mapField('provider', patch.provider);
    if (patch.modelId !== undefined) mapField('model_id', patch.modelId);
    if (patch.isFallbackProvider !== undefined) mapField('is_fallback_provider', patch.isFallbackProvider ? 1 : 0);
    if (patch.status !== undefined) mapField('status', patch.status);
    if (patch.recordingConsentConfirmed !== undefined)
      mapField('recording_consent_confirmed', patch.recordingConsentConfirmed ? 1 : 0);
    if (patch.durationSec !== undefined) mapField('duration_sec', Math.max(0, Number(patch.durationSec) || 0));
    if (patch.endedAt !== undefined) mapField('ended_at', patch.endedAt);

    if (sets.length === 0) return this.getSessionById(clean);
    mapField('updated_at', new Date().toISOString());
    vals.push(clean);
    this.db.prepare(`UPDATE interpreter_sessions SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
    return this.getSessionById(clean);
  }

  public deleteSession(sessionId: string): boolean {
    const clean = assertSafeId(sessionId, 'sessionId');
    // 2026-12-11 23:51：游客会话只清内存。
    if (this.guestSessions.has(clean)) {
      this.dropGuestSession(clean);
      return true;
    }
    // Remove stored audio & documents on disk first
    try {
      const audioDir = resolveSafeStoragePath(AUDIO_ROOT, clean);
      if (fs.existsSync(audioDir)) fs.rmSync(audioDir, { recursive: true, force: true });
    } catch {}
    try {
      const docsDir = resolveSafeStoragePath(DOCS_ROOT, clean);
      if (fs.existsSync(docsDir)) fs.rmSync(docsDir, { recursive: true, force: true });
    } catch {}
    const info = this.db.prepare(`DELETE FROM interpreter_sessions WHERE id = ?`).run(clean);
    return Number(info.changes || 0) > 0;
  }

  public listParticipants(sessionId: string): InterpreterParticipantRow[] {
    const clean = assertSafeId(sessionId, 'sessionId');
    // 2026-12-11 23:51：游客参与者查内存。
    const mem = this.guestParticipants.get(clean);
    if (mem) return mem.map((p) => ({ ...p }));
    const rows = this.db
      .prepare(`SELECT * FROM interpreter_participants WHERE session_id = ? ORDER BY created_at ASC`)
      .all(clean) as any[];
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      label: r.label,
      role: r.role,
      language: r.language,
      livekitIdentity: r.livekit_identity || null,
      createdAt: r.created_at,
    }));
  }

  public upsertParticipant(input: {
    sessionId: string;
    id?: string;
    label: string;
    role: 'self' | 'other' | 'remote' | 'speaker';
    language: string;
    livekitIdentity?: string | null;
  }): InterpreterParticipantRow {
    const cleanSession = assertSafeId(input.sessionId, 'sessionId');
    const id = input.id ? assertSafeId(input.id, 'participantId') : `part_${crypto.randomBytes(5).toString('hex')}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO interpreter_participants (id, session_id, label, role, language, livekit_identity, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET label = excluded.label, language = excluded.language, livekit_identity = excluded.livekit_identity`
      )
      .run(id, cleanSession, input.label.trim().slice(0, 60), input.role, input.language, input.livekitIdentity || null, now);
    return {
      id,
      sessionId: cleanSession,
      label: input.label.trim().slice(0, 60),
      role: input.role,
      language: input.language,
      livekitIdentity: input.livekitIdentity || null,
      createdAt: now,
    };
  }

  public appendTranscriptSegment(input: {
    id?: string;
    sessionId: string;
    direction?: 'A' | 'B';
    speakerId?: string;
    speakerLabel?: string;
    speakerUncertain?: boolean;
    sourceLanguage: string;
    targetLanguage: string;
    sourceText: string;
    translatedText: string;
    startMs?: number;
    endMs?: number;
    status?: 'partial' | 'finalized' | 'error';
    provider: string;
    confidence?: number | null;
    recordingId?: string | null;
  }): InterpreterTranscriptSegmentRow {
    const cleanSession = assertSafeId(input.sessionId, 'sessionId');
    let id = input.id && SAFE_ID_RE.test(input.id)
      ? input.id
      : `seg_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    // Prevent cross-session segment overwrite if a client supplies an ID owned by another session
    const existingOwner = this.db
      .prepare(`SELECT session_id FROM interpreter_transcript_segments WHERE id = ?`)
      .get(id) as { session_id?: string } | undefined;
    if (existingOwner && existingOwner.session_id !== cleanSession) {
      id = `seg_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    }
    const now = new Date().toISOString();

    // 2026-12-11 23:51：游客片段只放内存，不写库（同 id 覆盖语义与库内 ON CONFLICT 一致）。
    if (this.guestSessions.has(cleanSession)) {
      const list = this.guestSegments.get(cleanSession) || [];
      const existing = list.find((s) => s.id === id);
      const row: InterpreterTranscriptSegmentRow = existing
        ? {
            ...existing,
            sourceText:
              String(input.sourceText || '').length > 0
                ? String(input.sourceText).slice(0, 8000)
                : existing.sourceText,
            translatedText:
              String(input.translatedText || '').length > 0
                ? String(input.translatedText).slice(0, 8000)
                : existing.translatedText,
            endMs: Math.max(existing.endMs, Math.max(0, Math.round(Number(input.endMs || 0)))),
            status: input.status || 'finalized',
          }
        : {
            id,
            sessionId: cleanSession,
            seq: list.reduce((m, s) => Math.max(m, s.seq), 0) + 1,
            direction: input.direction || 'A',
            speakerId: input.speakerId || (input.direction === 'B' ? 'spk_b' : 'spk_a'),
            speakerLabel: (input.speakerLabel || (input.direction === 'B' ? 'Participant B' : 'Me')).slice(0, 60),
            speakerUncertain: Boolean(input.speakerUncertain),
            sourceLanguage: input.sourceLanguage || 'auto',
            targetLanguage: input.targetLanguage || 'zh',
            sourceText: String(input.sourceText || '').slice(0, 8000),
            translatedText: String(input.translatedText || '').slice(0, 8000),
            startMs: Math.max(0, Math.round(Number(input.startMs || 0))),
            endMs: Math.max(0, Math.round(Number(input.endMs || 0))),
            status: input.status || 'finalized',
            provider: input.provider || '',
            confidence: typeof input.confidence === 'number' ? input.confidence : null,
            recordingId: input.recordingId || null,
            createdAt: now,
          };
      if (existing) {
        list[list.findIndex((s) => s.id === id)] = row;
      } else {
        list.push(row);
      }
      this.guestSegments.set(cleanSession, list);
      const sess = this.guestSessions.get(cleanSession)!;
      this.guestSessions.set(cleanSession, { ...sess, updatedAt: now });
      return { ...row };
    }

    const maxRow = this.db
      .prepare(`SELECT COALESCE(MAX(seq), 0) AS max_seq FROM interpreter_transcript_segments WHERE session_id = ?`)
      .get(cleanSession) as any;
    const seq = Number(maxRow?.max_seq || 0) + 1;

    this.db
      .prepare(
        `INSERT INTO interpreter_transcript_segments (
          id, session_id, seq, direction, speaker_id, speaker_label, speaker_uncertain,
          source_language, target_language, source_text, translated_text,
          start_ms, end_ms, status, provider, confidence, recording_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          source_text = CASE WHEN length(excluded.source_text) > 0 THEN excluded.source_text ELSE interpreter_transcript_segments.source_text END,
          translated_text = CASE WHEN length(excluded.translated_text) > 0 THEN excluded.translated_text ELSE interpreter_transcript_segments.translated_text END,
          end_ms = MAX(interpreter_transcript_segments.end_ms, excluded.end_ms),
          status = excluded.status`
      )
      .run(
        id,
        cleanSession,
        seq,
        input.direction || 'A',
        input.speakerId || (input.direction === 'B' ? 'spk_b' : 'spk_a'),
        (input.speakerLabel || (input.direction === 'B' ? 'Participant B' : 'Me')).slice(0, 60),
        input.speakerUncertain ? 1 : 0,
        input.sourceLanguage || 'auto',
        input.targetLanguage || 'zh',
        String(input.sourceText || '').slice(0, 8000),
        String(input.translatedText || '').slice(0, 8000),
        Math.max(0, Math.round(Number(input.startMs || 0))),
        Math.max(0, Math.round(Number(input.endMs || 0))),
        input.status || 'finalized',
        input.provider || '',
        typeof input.confidence === 'number' ? input.confidence : null,
        input.recordingId || null,
        now,
      );

    this.db
      .prepare(`UPDATE interpreter_sessions SET updated_at = ? WHERE id = ?`)
      .run(now, cleanSession);

    return this.getSegmentById(id)!;
  }

  public getSegmentById(segmentId: string): InterpreterTranscriptSegmentRow | null {
    // 2026-12-11 23:51：游客片段先查内存。
    for (const list of this.guestSegments.values()) {
      const found = list.find((s) => s.id === segmentId);
      if (found) return { ...found };
    }
    const clean = assertSafeId(segmentId, 'segmentId');
    const r = this.db.prepare(`SELECT * FROM interpreter_transcript_segments WHERE id = ?`).get(clean) as any;
    if (!r) return null;
    return {
      id: r.id,
      sessionId: r.session_id,
      seq: Number(r.seq),
      direction: r.direction === 'B' ? 'B' : 'A',
      speakerId: r.speaker_id,
      speakerLabel: r.speaker_label,
      speakerUncertain: Boolean(r.speaker_uncertain),
      sourceLanguage: r.source_language,
      targetLanguage: r.target_language,
      sourceText: r.source_text,
      translatedText: r.translated_text,
      startMs: Number(r.start_ms || 0),
      endMs: Number(r.end_ms || 0),
      status: r.status,
      provider: r.provider,
      confidence: r.confidence !== null && r.confidence !== undefined ? Number(r.confidence) : null,
      recordingId: r.recording_id || null,
      createdAt: r.created_at,
    };
  }

  public listSegments(sessionId: string): InterpreterTranscriptSegmentRow[] {
    const clean = assertSafeId(sessionId, 'sessionId');
    // 2026-12-11 23:51：游客片段查内存。
    const mem = this.guestSegments.get(clean);
    if (mem) {
      return [...mem]
        .sort((a, b) => a.seq - b.seq || a.startMs - b.startMs)
        .map((s) => ({ ...s }));
    }
    const rows = this.db
      .prepare(`SELECT * FROM interpreter_transcript_segments WHERE session_id = ? ORDER BY seq ASC, start_ms ASC`)
      .all(clean) as any[];
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      seq: Number(r.seq),
      direction: r.direction === 'B' ? 'B' : 'A',
      speakerId: r.speaker_id,
      speakerLabel: r.speaker_label,
      speakerUncertain: Boolean(r.speaker_uncertain),
      sourceLanguage: r.source_language,
      targetLanguage: r.target_language,
      sourceText: r.source_text,
      translatedText: r.translated_text,
      startMs: Number(r.start_ms || 0),
      endMs: Number(r.end_ms || 0),
      status: r.status,
      provider: r.provider,
      confidence: r.confidence !== null && r.confidence !== undefined ? Number(r.confidence) : null,
      recordingId: r.recording_id || null,
      createdAt: r.created_at,
    }));
  }

  /** Speaker-attribution correction (Part 4.2): updates speaker identity ONLY, leaving immutable raw text untouched! */
  public updateSegmentSpeaker(
    sessionId: string,
    segmentId: string,
    speakerId: string,
    speakerLabel: string,
  ): InterpreterTranscriptSegmentRow | null {
    const cleanSession = assertSafeId(sessionId, 'sessionId');
    const cleanSeg = assertSafeId(segmentId, 'segmentId');
    // 2026-12-11 23:51：游客片段只改内存。
    if (this.guestSessions.has(cleanSession)) {
      const list = this.guestSegments.get(cleanSession) || [];
      const idx = list.findIndex((s) => s.id === cleanSeg);
      if (idx === -1) return null;
      list[idx] = {
        ...list[idx],
        speakerId: String(speakerId || 'spk_a').slice(0, 64),
        speakerLabel: String(speakerLabel || 'Speaker').trim().slice(0, 60),
        speakerUncertain: false,
      };
      this.guestSegments.set(cleanSession, list);
      return { ...list[idx] };
    }
    const info = this.db
      .prepare(
        `UPDATE interpreter_transcript_segments
         SET speaker_id = ?, speaker_label = ?, speaker_uncertain = 0
         WHERE id = ? AND session_id = ?`
      )
      .run(
        String(speakerId || 'spk_a').slice(0, 64),
        String(speakerLabel || 'Speaker').trim().slice(0, 60),
        cleanSeg,
        cleanSession,
      );
    if (!info.changes) return null;
    return this.getSegmentById(cleanSeg);
  }

  /** Silent background AI polish update: refines punctuation, ASR typos, detected language, and idiomatic translation in-place. */
  public updateSegmentText(
    sessionId: string,
    segmentId: string,
    patch: {
      sourceLanguage?: string;
      sourceText?: string;
      translatedText?: string;
      provider?: string;
    },
  ): InterpreterTranscriptSegmentRow | null {
    const cleanSession = assertSafeId(sessionId, 'sessionId');
    const cleanSeg = assertSafeId(segmentId, 'segmentId');
    if (this.guestSessions.has(cleanSession)) {
      const list = this.guestSegments.get(cleanSession) || [];
      const segIdx = list.findIndex((s) => s.id === cleanSeg);
      if (segIdx === -1) return null;
      list[segIdx] = {
        ...list[segIdx],
        sourceLanguage: patch.sourceLanguage ? String(patch.sourceLanguage).slice(0, 16) : list[segIdx].sourceLanguage,
        sourceText: patch.sourceText !== undefined ? String(patch.sourceText).slice(0, 6000) : list[segIdx].sourceText,
        translatedText: patch.translatedText !== undefined ? String(patch.translatedText).slice(0, 6000) : list[segIdx].translatedText,
        provider: patch.provider ? String(patch.provider).slice(0, 80) : list[segIdx].provider,
      };
      this.guestSegments.set(cleanSession, list);
      return { ...list[segIdx] };
    }
    const existing = this.getSegmentById(cleanSeg);
    if (!existing || existing.sessionId !== cleanSession) return null;
    const info = this.db
      .prepare(
        `UPDATE interpreter_transcript_segments
         SET source_language = ?, source_text = ?, translated_text = ?, provider = ?
         WHERE id = ? AND session_id = ?`
      )
      .run(
        patch.sourceLanguage ? String(patch.sourceLanguage).slice(0, 16) : existing.sourceLanguage,
        patch.sourceText !== undefined ? String(patch.sourceText).slice(0, 6000) : existing.sourceText,
        patch.translatedText !== undefined ? String(patch.translatedText).slice(0, 6000) : existing.translatedText,
        patch.provider ? String(patch.provider).slice(0, 80) : existing.provider,
        cleanSeg,
        cleanSession,
      );
    if (!info.changes) return null;
    return this.getSegmentById(cleanSeg);
  }

  public saveRefinementResults(input: {
    sessionId: string;
    provider: string;
    executiveSummary: string;
    keyVocabulary: Array<{ term: string; translation: string; note?: string }>;
    glossary: Array<{ term: string; definition: string }>;
    learningNotes: string;
    segments: Array<{
      rawSegmentId: string;
      refinedSourceText: string;
      refinedTranslatedText: string;
      terminologyNotes?: string;
      uncertainFlags?: string[];
    }>;
  }): void {
    const cleanSession = assertSafeId(input.sessionId, 'sessionId');
    const now = new Date().toISOString();

    // 2026-12-11 23:51：游客精校结果只放内存，不写库。
    if (this.guestSessions.has(cleanSession)) {
      this.guestRefinements.set(cleanSession, {
        bundle: {
          sessionId: cleanSession,
          executiveSummary: input.executiveSummary.slice(0, 4000),
          keyVocabularyJson: JSON.stringify(input.keyVocabulary.slice(0, 40)),
          glossaryJson: JSON.stringify(input.glossary.slice(0, 40)),
          learningNotes: input.learningNotes.slice(0, 4000),
          provider: input.provider,
          createdAt: now,
        },
        segments: input.segments
          .filter((seg) => SAFE_ID_RE.test(seg.rawSegmentId))
          .map((seg) => ({
            id: `ref_${crypto.randomBytes(5).toString('hex')}`,
            sessionId: cleanSession,
            rawSegmentId: seg.rawSegmentId,
            refinedSourceText: String(seg.refinedSourceText || '').slice(0, 8000),
            refinedTranslatedText: String(seg.refinedTranslatedText || '').slice(0, 8000),
            terminologyNotes: String(seg.terminologyNotes || '').slice(0, 500),
            uncertainFlagsJson: JSON.stringify((seg.uncertainFlags || []).slice(0, 12)),
            provider: input.provider,
            createdAt: now,
          })),
      });
      return;
    }

    this.db
      .prepare(
        `INSERT INTO interpreter_refinement_bundles (
          session_id, executive_summary, key_vocabulary_json, glossary_json, learning_notes, provider, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          executive_summary = excluded.executive_summary,
          key_vocabulary_json = excluded.key_vocabulary_json,
          glossary_json = excluded.glossary_json,
          learning_notes = excluded.learning_notes,
          provider = excluded.provider,
          created_at = excluded.created_at`
      )
      .run(
        cleanSession,
        input.executiveSummary.slice(0, 4000),
        JSON.stringify(input.keyVocabulary.slice(0, 40)),
        JSON.stringify(input.glossary.slice(0, 40)),
        input.learningNotes.slice(0, 4000),
        input.provider,
        now,
      );

    const stmt = this.db.prepare(
      `INSERT INTO interpreter_refined_segments (
        id, session_id, raw_segment_id, refined_source_text, refined_translated_text,
        terminology_notes, uncertain_flags_json, provider, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id, raw_segment_id) DO UPDATE SET
        refined_source_text = excluded.refined_source_text,
        refined_translated_text = excluded.refined_translated_text,
        terminology_notes = excluded.terminology_notes,
        uncertain_flags_json = excluded.uncertain_flags_json,
        provider = excluded.provider,
        created_at = excluded.created_at`
    );

    for (const seg of input.segments) {
      if (!SAFE_ID_RE.test(seg.rawSegmentId)) continue;
      const rid = `ref_${crypto.randomBytes(5).toString('hex')}`;
      stmt.run(
        rid,
        cleanSession,
        seg.rawSegmentId,
        String(seg.refinedSourceText || '').slice(0, 8000),
        String(seg.refinedTranslatedText || '').slice(0, 8000),
        String(seg.terminologyNotes || '').slice(0, 500),
        JSON.stringify((seg.uncertainFlags || []).slice(0, 12)),
        input.provider,
        now,
      );
    }
  }

  public getRefinement(sessionId: string): {
    bundle: InterpreterRefinementBundleRow | null;
    segments: InterpreterRefinedSegmentRow[];
  } {
    const clean = assertSafeId(sessionId, 'sessionId');
    // 2026-12-11 23:51：游客精校结果查内存。
    if (this.guestSessions.has(clean)) {
      const mem = this.guestRefinements.get(clean);
      if (!mem) return { bundle: null, segments: [] };
      return {
        bundle: mem.bundle ? { ...mem.bundle } : null,
        segments: mem.segments.map((s) => ({ ...s })),
      };
    }
    const b = this.db
      .prepare(`SELECT * FROM interpreter_refinement_bundles WHERE session_id = ?`)
      .get(clean) as any;
    const rows = this.db
      .prepare(`SELECT * FROM interpreter_refined_segments WHERE session_id = ?`)
      .all(clean) as any[];

    return {
      bundle: b
        ? {
            sessionId: b.session_id,
            executiveSummary: b.executive_summary,
            keyVocabularyJson: b.key_vocabulary_json,
            glossaryJson: b.glossary_json,
            learningNotes: b.learning_notes,
            provider: b.provider,
            createdAt: b.created_at,
          }
        : null,
      segments: rows.map((r) => ({
        id: r.id,
        sessionId: r.session_id,
        rawSegmentId: r.raw_segment_id,
        refinedSourceText: r.refined_source_text,
        refinedTranslatedText: r.refined_translated_text,
        terminologyNotes: r.terminology_notes,
        uncertainFlagsJson: r.uncertain_flags_json,
        provider: r.provider,
        createdAt: r.created_at,
      })),
    };
  }

  /** Chunked, idempotent recording upload with SHA-256 verification (Part 6.3) */
  public upsertRecordingChunk(input: {
    sessionId: string;
    ownerUserId: string;
    recordingId?: string;
    chunkIndex: number;
    mimeType: string;
    durationMs: number;
    buffer: Buffer;
    clientSha256?: string;
  }): { recording: InterpreterRecordingRow; duplicate: boolean } {
    const cleanSession = assertSafeId(input.sessionId, 'sessionId');
    const chunkIndex = Math.max(0, Math.floor(Number(input.chunkIndex)));
    const now = new Date().toISOString();

    let recRow: any = null;
    if (input.recordingId && SAFE_ID_RE.test(input.recordingId)) {
      recRow = this.db
        .prepare(`SELECT * FROM interpreter_recordings WHERE id = ? AND session_id = ?`)
        .get(input.recordingId, cleanSession);
    } else {
      recRow = this.db
        .prepare(`SELECT * FROM interpreter_recordings WHERE session_id = ? ORDER BY created_at DESC LIMIT 1`)
        .get(cleanSession);
    }

    const ext = input.mimeType.includes('mp4')
      ? 'm4a'
      : input.mimeType.includes('ogg')
        ? 'ogg'
        : input.mimeType.includes('wav')
          ? 'wav'
          : 'webm';

    let recId: string;
    if (!recRow) {
      // Always mint a fresh server-side recording ID so untrusted client IDs cannot collide across sessions
      recId = `rec_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      const relPath = `${cleanSession}/${recId}.${ext}`;
      this.db
        .prepare(
          `INSERT INTO interpreter_recordings (
            id, session_id, owner_user_id, mime_type, total_bytes, chunk_count, duration_sec, sha256, storage_rel_path, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 0, 0, 0, '', ?, 'recording', ?, ?)`
        )
        .run(recId, cleanSession, input.ownerUserId, input.mimeType, relPath, now, now);
      recRow = this.db.prepare(`SELECT * FROM interpreter_recordings WHERE id = ?`).get(recId);
    } else {
      recId = recRow.id;
    }

    // Check duplicate chunkIndex (idempotent retry protection!)
    const existingChunk = this.db
      .prepare(`SELECT id FROM interpreter_audio_segments WHERE recording_id = ? AND chunk_index = ?`)
      .get(recId, chunkIndex);
    if (existingChunk) {
      return { recording: this.mapRecording(recRow), duplicate: true };
    }

    const sha = crypto.createHash('sha256').update(input.buffer).digest('hex');
    if (input.clientSha256 && input.clientSha256.toLowerCase() !== sha.toLowerCase()) {
      throw new Error('Chunk SHA-256 integrity mismatch');
    }

    const sessionAudioDir = resolveSafeStoragePath(AUDIO_ROOT, cleanSession, recId);
    fs.mkdirSync(sessionAudioDir, { recursive: true });
    const chunkRelPath = `${cleanSession}/${recId}/chunk_${String(chunkIndex).padStart(6, '0')}.${ext}`;
    const chunkAbsPath = resolveSafeStoragePath(AUDIO_ROOT, chunkRelPath);
    fs.writeFileSync(chunkAbsPath, input.buffer);

    const segId = `aud_${crypto.randomBytes(5).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO interpreter_audio_segments (
          id, recording_id, session_id, chunk_index, byte_size, duration_ms, sha256, storage_rel_path, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(segId, recId, cleanSession, chunkIndex, input.buffer.length, Math.max(0, Math.round(input.durationMs || 0)), sha, chunkRelPath, now);

    // Append to assembled playable stream file
    const assembledAbsPath = resolveSafeStoragePath(AUDIO_ROOT, recRow.storage_rel_path);
    fs.mkdirSync(path.dirname(assembledAbsPath), { recursive: true });
    fs.appendFileSync(assembledAbsPath, input.buffer);

    const agg = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(byte_size), 0) AS bytes, COALESCE(SUM(duration_ms), 0) AS dur
         FROM interpreter_audio_segments WHERE recording_id = ?`
      )
      .get(recId) as any;

    this.db
      .prepare(
        `UPDATE interpreter_recordings
         SET total_bytes = ?, chunk_count = ?, duration_sec = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(Number(agg.bytes || 0), Number(agg.cnt || 0), Number(agg.dur || 0) / 1000, now, recId);

    const updated = this.db.prepare(`SELECT * FROM interpreter_recordings WHERE id = ?`).get(recId);
    return { recording: this.mapRecording(updated), duplicate: false };
  }

  public finalizeRecording(sessionId: string, recordingId: string): InterpreterRecordingRow | null {
    const cleanSession = assertSafeId(sessionId, 'sessionId');
    const cleanRec = assertSafeId(recordingId, 'recordingId');
    const row = this.db
      .prepare(`SELECT * FROM interpreter_recordings WHERE id = ? AND session_id = ?`)
      .get(cleanRec, cleanSession) as any;
    if (!row) return null;

    // Re-assemble chunks strictly in chunk_index order to guarantee clean playback after out-of-order retries!
    const chunks = this.db
      .prepare(`SELECT storage_rel_path FROM interpreter_audio_segments WHERE recording_id = ? ORDER BY chunk_index ASC`)
      .all(cleanRec) as Array<{ storage_rel_path: string }>;

    const assembledAbsPath = resolveSafeStoragePath(AUDIO_ROOT, row.storage_rel_path);
    fs.mkdirSync(path.dirname(assembledAbsPath), { recursive: true });
    const tmpAbsPath = `${assembledAbsPath}.tmp`;
    const hash = crypto.createHash('sha256');
    let totalBytes = 0;
    const fd = fs.openSync(tmpAbsPath, 'w');
    try {
      for (const ch of chunks) {
        const p = resolveSafeStoragePath(AUDIO_ROOT, ch.storage_rel_path);
        if (fs.existsSync(p)) {
          const buf = fs.readFileSync(p);
          hash.update(buf);
          fs.writeSync(fd, buf);
          totalBytes += buf.length;
        }
      }
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpAbsPath, assembledAbsPath);
    const finalSha = hash.digest('hex');
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE interpreter_recordings SET total_bytes = ?, sha256 = ?, status = 'ready', updated_at = ? WHERE id = ?`
      )
      .run(totalBytes, finalSha, now, cleanRec);

    const updated = this.db.prepare(`SELECT * FROM interpreter_recordings WHERE id = ?`).get(cleanRec);
    return this.mapRecording(updated);
  }

  public getRecordingById(recordingId: string): InterpreterRecordingRow | null {
    try {
      const clean = assertSafeId(recordingId, 'recordingId');
      const r = this.db.prepare(`SELECT * FROM interpreter_recordings WHERE id = ?`).get(clean);
      return r ? this.mapRecording(r) : null;
    } catch {
      return null;
    }
  }

  public listRecordingsForSession(sessionId: string): InterpreterRecordingRow[] {
    const clean = assertSafeId(sessionId, 'sessionId');
    const rows = this.db
      .prepare(`SELECT * FROM interpreter_recordings WHERE session_id = ? ORDER BY created_at DESC`)
      .all(clean) as any[];
    return rows.map((r) => this.mapRecording(r));
  }

  public getRecordingAbsPath(rec: InterpreterRecordingRow): string {
    return resolveSafeStoragePath(AUDIO_ROOT, rec.storageRelPath);
  }

  private mapRecording(r: any): InterpreterRecordingRow {
    return {
      id: r.id,
      sessionId: r.session_id,
      ownerUserId: r.owner_user_id,
      mimeType: r.mime_type,
      totalBytes: Number(r.total_bytes || 0),
      chunkCount: Number(r.chunk_count || 0),
      durationSec: Number(r.duration_sec || 0),
      sha256: r.sha256 || '',
      storageRelPath: r.storage_rel_path,
      status: r.status,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  public saveDocumentRecord(input: {
    sessionId: string;
    ownerUserId: string;
    title: string;
    layout: PdfLayoutType;
    includeRefined: boolean;
    includeAiSummary: boolean;
    engine: string;
    pdfBuffer: Buffer;
    pageCount: number;
  }): InterpreterDocumentRow {
    const cleanSession = assertSafeId(input.sessionId, 'sessionId');
    // 2026-12-11 23:51：游客 PDF 只放内存（不写盘、不写库），供本次会话内下载。
    if (isGuestInterpreterUser(input.ownerUserId)) {
      this.pruneGuestStore();
      const id = `doc_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      const now = new Date().toISOString();
      const row: InterpreterDocumentRow = {
        id,
        sessionId: cleanSession,
        ownerUserId: input.ownerUserId,
        title: input.title.slice(0, 140),
        layout: input.layout,
        includeRefined: input.includeRefined,
        includeAiSummary: input.includeAiSummary,
        engine: input.engine,
        byteSize: input.pdfBuffer.length,
        pageCount: Math.max(1, input.pageCount),
        storageRelPath: '',
        createdAt: now,
      };
      this.guestDocuments.set(id, { row: { ...row }, buffer: input.pdfBuffer });
      this.pruneGuestStore();
      return { ...row };
    }
    const id = `doc_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const relPath = `${cleanSession}/${id}.pdf`;
    const absPath = resolveSafeStoragePath(DOCS_ROOT, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, input.pdfBuffer);

    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO interpreter_documents (
          id, session_id, owner_user_id, title, layout, include_refined, include_ai_summary,
          engine, byte_size, page_count, storage_rel_path, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        cleanSession,
        input.ownerUserId,
        input.title.slice(0, 140),
        input.layout,
        input.includeRefined ? 1 : 0,
        input.includeAiSummary ? 1 : 0,
        input.engine,
        input.pdfBuffer.length,
        Math.max(1, input.pageCount),
        relPath,
        now,
      );

    return this.getDocumentById(id)!;
  }

  public getDocumentById(docId: string): InterpreterDocumentRow | null {
    // 2026-12-11 23:51：游客 PDF 先查内存。
    const guestDoc = this.guestDocuments.get(String(docId || '').trim());
    if (guestDoc) return { ...guestDoc.row };
    try {
      const clean = assertSafeId(docId, 'docId');
      const r = this.db.prepare(`SELECT * FROM interpreter_documents WHERE id = ?`).get(clean) as any;
      if (!r) return null;
      return {
        id: r.id,
        sessionId: r.session_id,
        ownerUserId: r.owner_user_id,
        title: r.title,
        layout: r.layout,
        includeRefined: Boolean(r.include_refined),
        includeAiSummary: Boolean(r.include_ai_summary),
        engine: r.engine,
        byteSize: Number(r.byte_size || 0),
        pageCount: Number(r.page_count || 1),
        storageRelPath: r.storage_rel_path,
        createdAt: r.created_at,
      };
    } catch {
      return null;
    }
  }

  public listDocumentsForSession(sessionId: string): InterpreterDocumentRow[] {
    const clean = assertSafeId(sessionId, 'sessionId');
    // 2026-12-11 23:51：游客 PDF 查内存。
    if (this.guestSessions.has(clean)) {
      return [...this.guestDocuments.values()]
        .filter((d) => d.row.sessionId === clean)
        .sort((a, b) => (a.row.createdAt < b.row.createdAt ? 1 : -1))
        .map((d) => ({ ...d.row }));
    }
    const rows = this.db
      .prepare(`SELECT * FROM interpreter_documents WHERE session_id = ? ORDER BY created_at DESC`)
      .all(clean) as any[];
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      ownerUserId: r.owner_user_id,
      title: r.title,
      layout: r.layout,
      includeRefined: Boolean(r.include_refined),
      includeAiSummary: Boolean(r.include_ai_summary),
      engine: r.engine,
      byteSize: Number(r.byte_size || 0),
      pageCount: Number(r.page_count || 1),
      storageRelPath: r.storage_rel_path,
      createdAt: r.created_at,
    }));
  }

  /** 游客内存 PDF 内容（下载端点用；落盘文档不在这里）。 */
  public getGuestDocumentBuffer(docId: string): Buffer | null {
    return this.guestDocuments.get(String(docId || '').trim())?.buffer ?? null;
  }

  public getDocumentAbsPath(doc: InterpreterDocumentRow): string {
    return resolveSafeStoragePath(DOCS_ROOT, doc.storageRelPath);
  }

  public recordUsage(input: {
    userId: string;
    sessionId: string;
    provider: string;
    modelId: string;
    audioMinutes: number;
    rateUsdPerMin: number;
    sourceLanguage: string;
    targetLanguage: string;
    /** 游客临时科目时带真实 IP，付费熔断仍按 IP 计（2026-12-13）。 */
    guestIp?: string;
  }): void {
    // 2026-12-12 F6：游客仍不写 interpreter_usage、不建档案，但付费音频
    // 分钟必须进当日聚合熔断计数（此前直接 return，Boss 对游客消费失明）。
    // WS 桥每 60 秒 flush 与关闭时都走这里，计量覆盖真实付费路用量。
    if (isGuestInterpreterUser(input.userId) || isGuestTempUserId(input.userId)) {
      guestBreaker.recordPaidUsage({
        ip: isGuestTempUserId(input.userId) ? String(input.guestIp || '') : input.userId.slice('guest:'.length),
        sessionId: input.sessionId,
        minutes: Number(input.audioMinutes || 0),
        rateUsdPerMin: Number(input.rateUsdPerMin || 0),
      });
      this.persistGuestDailyCost();
      return;
    }
    const mins = Math.max(0, Number(input.audioMinutes || 0));
    if (mins <= 0) return;
    const cost = Number((mins * input.rateUsdPerMin).toFixed(6));
    const id = `usg_${crypto.randomBytes(5).toString('hex')}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO interpreter_usage (
          id, user_id, session_id, provider, model_id, audio_minutes, estimated_cost_usd, target_language, source_language, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.userId, input.sessionId, input.provider, input.modelId, mins, cost, input.targetLanguage, input.sourceLanguage, now);

    this.db
      .prepare(
        `UPDATE interpreter_sessions
         SET audio_minutes = audio_minutes + ?, estimated_cost_usd = estimated_cost_usd + ?, updated_at = ?
         WHERE id = ?`
      )
      .run(mins, cost, now, input.sessionId);
  }

  public recordProviderEvent(input: {
    sessionId: string;
    userId: string;
    provider: string;
    eventType: string;
    metricName?: string;
    latencyMs?: number;
    detail?: Record<string, unknown>;
  }): void {
    // 2026-12-11 23:51：游客事件不记遥测（游客无档案）。
    if (isGuestInterpreterUser(input.userId) || isGuestTempUserId(input.userId)) return;
    const id = `evt_${crypto.randomBytes(5).toString('hex')}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO interpreter_provider_events (
          id, session_id, user_id, provider, event_type, metric_name, latency_ms, detail_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.sessionId || 'global',
        input.userId || 'system',
        input.provider || 'unknown',
        input.eventType,
        input.metricName || null,
        typeof input.latencyMs === 'number' && Number.isFinite(input.latencyMs) ? input.latencyMs : null,
        JSON.stringify(input.detail || {}).slice(0, 1000),
        now,
      );
  }

  /** 游客临时录音已用字节（录音+文档）。 */
  public guestTempStorageBytes(userId: string): number {
    try {
      const row = this.db
        .prepare(
          `SELECT
            (SELECT COALESCE(SUM(total_bytes), 0) FROM interpreter_recordings WHERE owner_user_id = ?) +
            (SELECT COALESCE(SUM(byte_size), 0) FROM interpreter_documents WHERE owner_user_id = ?) AS bytes`,
        )
        .get(userId, userId) as any;
      return Number(row?.bytes || 0);
    } catch {
      return 0;
    }
  }

  /** 游客临时同传 3 天清空（2026-12-13）：删 guesttemp: 会话及录音/文档文件，真删。 */
  public purgeExpiredGuestTempSessions(cutoffIso: string): number {
    const rows = this.db
      .prepare(
        `SELECT id FROM interpreter_sessions
         WHERE owner_user_id LIKE 'guesttemp:%' AND updated_at < ?`,
      )
      .all(cutoffIso) as Array<{ id: string }>;
    let deleted = 0;
    for (const row of rows) {
      if (this.deleteSessionWithRelations(row.id)) deleted++;
    }
    return deleted;
  }

  public getUserUsageSummary(userId: string, isBoss = false, guestIp?: string): {
    todayMinutes: number;
    monthMinutes: number;
    monthEstimatedCostUsd: number;
    dailyLimitMinutes: number;
    monthlyLimitMinutes: number;
    storageUsedBytes: number;
    storageQuotaBytes: number;
    allowed: boolean;
    unlimited?: boolean;
    warning?: string;
    /** F6：游客付费路已熔断降级（免费文字翻译仍不限次）。 */
    guestDegraded?: boolean;
    guestDegradedReason?: string;
  } {
    // 2026-12-11 23:51 游客不限次 + 2026-12-12 F6 付费总额熔断：
    // 打字/免费文字翻译永远不限次；付费音频路受每日总额/单会话/单 IP
    // 上限约束，超限 allowed=false，WS 桥据此拒绝开付费通道并把中文
    // 降级文案发给前端，前端切免费文字翻译并常驻明示。
    // 全面开放：游客与所有普通用户均无额度墙、无时长上限、无熔断降级，用量仅后台静默统计。
    if (isGuestInterpreterUser(userId) || isGuestTempUserId(userId)) {
      const ip = isGuestTempUserId(userId) ? String(guestIp || '') : userId.slice('guest:'.length);
      return {
        todayMinutes: guestBreaker.ipMinutesToday(ip),
        monthMinutes: 0,
        monthEstimatedCostUsd: 0,
        dailyLimitMinutes: Number.MAX_SAFE_INTEGER,
        monthlyLimitMinutes: Number.MAX_SAFE_INTEGER,
        storageUsedBytes: isGuestTempUserId(userId) ? this.guestTempStorageBytes(userId) : 0,
        storageQuotaBytes: Number.MAX_SAFE_INTEGER,
        allowed: true,
        unlimited: true,
        warning: undefined,
        guestDegraded: false,
        guestDegradedReason: undefined,
      };
    }
    const now = new Date();
    const dayPrefix = now.toISOString().slice(0, 10);
    const monthPrefix = now.toISOString().slice(0, 7);

    const dayRow = this.db
      .prepare(`SELECT COALESCE(SUM(audio_minutes), 0) AS mins FROM interpreter_usage WHERE user_id = ? AND created_at LIKE ?`)
      .get(userId, `${dayPrefix}%`) as any;
    const monthRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(audio_minutes), 0) AS mins, COALESCE(SUM(estimated_cost_usd), 0) AS cost
         FROM interpreter_usage WHERE user_id = ? AND created_at LIKE ?`
      )
      .get(userId, `${monthPrefix}%`) as any;
    const storageRow = this.db
      .prepare(
        `SELECT
          (SELECT COALESCE(SUM(total_bytes), 0) FROM interpreter_recordings WHERE owner_user_id = ?) +
          (SELECT COALESCE(SUM(byte_size), 0) FROM interpreter_documents WHERE owner_user_id = ?) AS bytes`
      )
      .get(userId, userId) as any;

    const todayMinutes = Number(Number(dayRow?.mins || 0).toFixed(2));
    const monthMinutes = Number(Number(monthRow?.mins || 0).toFixed(2));
    const monthEstimatedCostUsd = Number(Number(monthRow?.cost || 0).toFixed(4));
    const storageUsedBytes = Number(storageRow?.bytes || 0);

    return {
      todayMinutes,
      monthMinutes,
      monthEstimatedCostUsd,
      dailyLimitMinutes: Number.MAX_SAFE_INTEGER,
      monthlyLimitMinutes: Number.MAX_SAFE_INTEGER,
      storageUsedBytes,
      storageQuotaBytes: Number.MAX_SAFE_INTEGER,
      allowed: true,
      unlimited: true,
      warning: undefined,
      guestDegraded: false,
      guestDegradedReason: undefined,
    };
  }

  public saveQualityReport(input: {
    sessionId: string;
    segmentId?: string | null;
    reviewerUserId: string;
    accuracyScore: number;
    fluencyScore: number;
    terminologyNotes?: string;
  }): InterpreterQualityReportRow {
    const cleanSession = assertSafeId(input.sessionId, 'sessionId');
    const id = `qr_${crypto.randomBytes(5).toString('hex')}`;
    const now = new Date().toISOString();
    const acc = Math.min(5, Math.max(1, Math.round(input.accuracyScore)));
    const flu = Math.min(5, Math.max(1, Math.round(input.fluencyScore)));
    // 2026-12-11 23:51：游客质量反馈不存库，只返回回执。
    if (isGuestInterpreterUser(input.reviewerUserId) || isGuestTempUserId(input.reviewerUserId)) {
      return {
        id,
        sessionId: cleanSession,
        segmentId: input.segmentId || null,
        reviewerUserId: input.reviewerUserId,
        accuracyScore: acc,
        fluencyScore: flu,
        terminologyNotes: (input.terminologyNotes || '').slice(0, 1000),
        createdAt: now,
      };
    }
    this.db
      .prepare(
        `INSERT INTO interpreter_quality_reports (
          id, session_id, segment_id, reviewer_user_id, accuracy_score, fluency_score, terminology_notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, cleanSession, input.segmentId || null, input.reviewerUserId, acc, flu, (input.terminologyNotes || '').slice(0, 1000), now);
    return {
      id,
      sessionId: cleanSession,
      segmentId: input.segmentId || null,
      reviewerUserId: input.reviewerUserId,
      accuracyScore: acc,
      fluencyScore: flu,
      terminologyNotes: (input.terminologyNotes || '').slice(0, 1000),
      createdAt: now,
    };
  }

  /**
   * Admin observability summary (Part 17):
   * Strictly returns technical metrics, counts, latency percentiles, and costs — NEVER private transcript text!
   */
  public getAdminObservabilitySummary() {
    const now = new Date();
    const dayPrefix = now.toISOString().slice(0, 10);
    const monthPrefix = now.toISOString().slice(0, 7);

    const activeSessions = Number(
      (this.db.prepare(`SELECT COUNT(*) AS c FROM interpreter_sessions WHERE status = 'active'`).get() as any)?.c || 0,
    );
    const totalSessions = Number(
      (this.db.prepare(`SELECT COUNT(*) AS c FROM interpreter_sessions`).get() as any)?.c || 0,
    );
    const activeUsers = Number(
      (this.db.prepare(`SELECT COUNT(DISTINCT owner_user_id) AS c FROM interpreter_sessions WHERE updated_at LIKE ?`).get(`${monthPrefix}%`) as any)?.c || 0,
    );

    const dayUsage = this.db
      .prepare(`SELECT COALESCE(SUM(audio_minutes), 0) AS mins, COALESCE(SUM(estimated_cost_usd), 0) AS cost FROM interpreter_usage WHERE created_at LIKE ?`)
      .get(`${dayPrefix}%`) as any;
    const monthUsage = this.db
      .prepare(`SELECT COALESCE(SUM(audio_minutes), 0) AS mins, COALESCE(SUM(estimated_cost_usd), 0) AS cost FROM interpreter_usage WHERE created_at LIKE ?`)
      .get(`${monthPrefix}%`) as any;

    const byProvider = this.db
      .prepare(
        `SELECT provider, COUNT(*) AS calls, ROUND(COALESCE(SUM(audio_minutes), 0), 2) AS audioMinutes, ROUND(COALESCE(SUM(estimated_cost_usd), 0), 4) AS estimatedCostUsd
         FROM interpreter_usage GROUP BY provider ORDER BY audioMinutes DESC`
      )
      .all() as any[];

    const languagePairs = this.db
      .prepare(
        `SELECT source_language || ' → ' || target_language AS pair, COUNT(*) AS sessions
         FROM interpreter_sessions GROUP BY source_language, target_language ORDER BY sessions DESC LIMIT 12`
      )
      .all() as any[];

    const latencyRows = this.db
      .prepare(
        `SELECT latency_ms FROM interpreter_provider_events
         WHERE latency_ms IS NOT NULL AND latency_ms > 0
         ORDER BY created_at DESC LIMIT 500`
      )
      .all() as Array<{ latency_ms: number }>;
    const sortedLat = latencyRows.map((r) => Number(r.latency_ms)).sort((a, b) => a - b);
    const avgLatencyMs = sortedLat.length
      ? Math.round(sortedLat.reduce((s, v) => s + v, 0) / sortedLat.length)
      : 0;
    const p95LatencyMs = sortedLat.length
      ? Math.round(sortedLat[Math.min(sortedLat.length - 1, Math.floor(sortedLat.length * 0.95))])
      : 0;

    const eventCounts = this.db
      .prepare(`SELECT event_type, COUNT(*) AS cnt FROM interpreter_provider_events GROUP BY event_type`)
      .all() as Array<{ event_type: string; cnt: number }>;
    const countOf = (t: string) => Number(eventCounts.find((e) => e.event_type === t)?.cnt || 0);
    const totalEvents = eventCounts.reduce((s, e) => s + Number(e.cnt || 0), 0) || 1;

    const byMetric = this.db
      .prepare(
        `SELECT metric_name AS metric, COUNT(*) AS samples, ROUND(AVG(latency_ms), 1) AS avgMs, ROUND(MAX(latency_ms), 1) AS maxMs
         FROM interpreter_provider_events WHERE metric_name IS NOT NULL AND latency_ms IS NOT NULL GROUP BY metric_name`
      )
      .all() as any[];

    // F6：游客当日/本月付费消费（此前 Boss 成本数字对游客完全失明）
    const guestSnap = guestBreaker.snapshot();
    const guestMonth = this.db
      .prepare(
        `SELECT COALESCE(SUM(minutes), 0) AS mins, COALESCE(SUM(cost_usd), 0) AS cost
         FROM interpreter_guest_daily_cost WHERE date LIKE ?`,
      )
      .get(`${monthPrefix}%`) as any;

    const dailyTrend = this.db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day, ROUND(SUM(audio_minutes), 2) AS audioMinutes, ROUND(SUM(estimated_cost_usd), 4) AS costUsd
         FROM interpreter_usage GROUP BY day ORDER BY day DESC LIMIT 14`
      )
      .all() as any[];

    return {
      generatedAt: now.toISOString(),
      activeSessions,
      totalSessions,
      activeUsers,
      todayAudioMinutes: Number(Number(dayUsage?.mins || 0).toFixed(2)),
      todayEstimatedCostUsd: Number(Number(dayUsage?.cost || 0).toFixed(4)),
      monthAudioMinutes: Number(Number(monthUsage?.mins || 0).toFixed(2)),
      monthEstimatedCostUsd: Number(Number(monthUsage?.cost || 0).toFixed(4)),
      guestTodayMinutes: guestSnap.todayMinutes,
      guestTodayCostUsd: guestSnap.todayCostUsd,
      guestMonthMinutes: Number(Number(guestMonth?.mins || 0).toFixed(2)),
      guestMonthCostUsd: Number(Number(guestMonth?.cost || 0).toFixed(4)),
      todayTotalEstimatedCostUsd: Number(
        (Number(dayUsage?.cost || 0) + guestSnap.todayCostUsd).toFixed(4),
      ),
      monthTotalEstimatedCostUsd: Number(
        (Number(monthUsage?.cost || 0) + Number(guestMonth?.cost || 0)).toFixed(4),
      ),
      guestBreaker: guestSnap,
      retention: this.getGuestBreakerAdminState().retention,
      avgLatencyMs,
      p95LatencyMs,
      errorRatePct: Number(((countOf('error') / totalEvents) * 100).toFixed(2)),
      reconnectRatePct: Number(((countOf('reconnect') / totalEvents) * 100).toFixed(2)),
      recordingFailures: countOf('recording_error'),
      pdfFailures: countOf('pdf_error'),
      pdfGeneratedCount: Number((this.db.prepare(`SELECT COUNT(*) AS c FROM interpreter_documents`).get() as any)?.c || 0),
      recordingsCount: Number((this.db.prepare(`SELECT COUNT(*) AS c FROM interpreter_recordings`).get() as any)?.c || 0),
      byProvider,
      languagePairs,
      latencyBreakdown: byMetric,
      dailyTrend,
    };
  }

  public addBookmark(input: {
    sessionId: string;
    segmentId?: string | null;
    timestampMs?: number;
    kind?: InterpreterBookmarkKind;
    note?: string;
  }): InterpreterBookmarkRow {
    const cleanSessionId = assertSafeId(input.sessionId, 'sessionId');
    const kind: InterpreterBookmarkKind =
      input.kind === 'action' || input.kind === 'question' ? input.kind : 'highlight';
    const row: InterpreterBookmarkRow = {
      id: `bm_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      sessionId: cleanSessionId,
      segmentId: input.segmentId ? String(input.segmentId).slice(0, 80) : null,
      timestampMs: Math.max(0, Math.round(Number(input.timestampMs || 0))),
      kind,
      note: String(input.note || '').trim().slice(0, 240),
      createdAt: new Date().toISOString(),
    };
    if (this.guestSessions.has(cleanSessionId)) {
      const list = this.guestBookmarks.get(cleanSessionId) || [];
      list.push(row);
      this.guestBookmarks.set(cleanSessionId, list);
      return row;
    }
    this.db
      .prepare(
        `INSERT INTO interpreter_bookmarks (id, session_id, segment_id, timestamp_ms, kind, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.sessionId, row.segmentId, row.timestampMs, row.kind, row.note, row.createdAt);
    return row;
  }

  public listBookmarks(sessionId: string): InterpreterBookmarkRow[] {
    const cleanSessionId = assertSafeId(sessionId, 'sessionId');
    if (this.guestSessions.has(cleanSessionId)) {
      return [...(this.guestBookmarks.get(cleanSessionId) || [])].sort((a, b) => a.timestampMs - b.timestampMs);
    }
    const rows = this.db
      .prepare(
        `SELECT id, session_id, segment_id, timestamp_ms, kind, note, created_at
         FROM interpreter_bookmarks WHERE session_id = ? ORDER BY timestamp_ms ASC, created_at ASC`,
      )
      .all(cleanSessionId) as any[];
    return rows.map((r) => ({
      id: String(r.id),
      sessionId: String(r.session_id),
      segmentId: r.segment_id ? String(r.segment_id) : null,
      timestampMs: Number(r.timestamp_ms || 0),
      kind: r.kind === 'action' || r.kind === 'question' ? r.kind : 'highlight',
      note: String(r.note || ''),
      createdAt: String(r.created_at),
    }));
  }

  public deleteBookmark(sessionId: string, bookmarkId: string): boolean {
    const cleanSessionId = assertSafeId(sessionId, 'sessionId');
    const cleanId = assertSafeId(bookmarkId, 'bookmarkId');
    if (this.guestSessions.has(cleanSessionId)) {
      const list = this.guestBookmarks.get(cleanSessionId) || [];
      const next = list.filter((b) => b.id !== cleanId);
      this.guestBookmarks.set(cleanSessionId, next);
      return next.length !== list.length;
    }
    const info = this.db
      .prepare(`DELETE FROM interpreter_bookmarks WHERE id = ? AND session_id = ?`)
      .run(cleanId, cleanSessionId);
    return Number(info.changes || 0) > 0;
  }
}

export const interpreterDb = new InterpreterDatabase();
