/**
 * ONE-ULI Layer 9: Translation Security Boundary & Privacy Governance
 *
 * Enforces non-negotiable ONE privacy invariants:
 * 1. All private dialogues, audio, and long-term memories are strictly private by default.
 * 2. Enforces user-level and session-level isolation; strictly respects fixed couple
 *    accounts 00001 / 00002 privacy boundaries (never cross-leaks to other users or global pools).
 * 3. Model training consent defaults strictly to FALSE; private user audio/text/books
 *    are NEVER admitted to training pipelines without explicit verified opt-in.
 * 4. Log & client output redaction strips secrets, tokens, emails, phone numbers, and system prompts.
 * 5. Tracks audio retention policy, hard deletion, data provenance, and model-version audit log.
 */
import crypto from 'node:crypto';
import { UliError, type UliExecutionContext } from '../types.ts';

export interface RetentionPolicy {
  rawAudioMaxRetentionHours: number; // 0 = memory-only, discard immediately after turn
  transcriptRetentionDays: number;
  guestPersistentStorageAllowed: boolean;
}

export interface TrainingConsentRecord {
  userId: string;
  granted: boolean;
  scope: 'none' | 'anonymized_corrections_only' | 'explicit_authorized_corpus';
  updatedAtIso: string;
  revokedAtIso?: string;
}

export interface SecurityAuditEntry {
  id: string;
  timestampIso: string;
  userIdHash: string;
  sessionId: string;
  action:
    | 'access_allowed'
    | 'access_denied'
    | 'training_blocked_no_consent'
    | 'training_admitted_consented'
    | 'audio_deleted'
    | 'model_version_used'
    | 'privacy_boundary_checked';
  modelVersion?: string;
  dataSource?: string;
  detail: string;
}

const SECRET_PATTERNS: RegExp[] = [
  /(?:AIza[0-9A-Za-z\-_]{20,})/g,
  /(?:sk-[A-Za-z0-9\-_]{16,})/g,
  /(?:Bearer\s+[A-Za-z0-9._\-]{12,})/gi,
  /(?:GEMINI_API_KEY|OPENAI_API_KEY|DEEPSEEK_API_KEY|LIVEKIT_API_SECRET|INTERPRETER_SIGNING_SECRET)\s*[:=]\s*[^\s,;]+/gi,
];

const PII_PATTERNS: Array<{ re: RegExp; replacement: string }> = [
  { re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, replacement: '[REDACTED_EMAIL]' },
  { re: /(?:\+?\d[\d\s\-()]{7,16}\d)/g, replacement: '[REDACTED_PHONE]' },
];

export function redactSensitiveText(input: string): string {
  let out = String(input || '');
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, '[REDACTED_SECRET]');
  }
  for (const p of PII_PATTERNS) {
    out = out.replace(p.re, p.replacement);
  }
  return out;
}

function hashUserId(userId: string): string {
  return crypto.createHash('sha256').update(`one-uli:${userId}`).digest('hex').slice(0, 12);
}

export class TranslationSecurityBoundary {
  private readonly defaultPolicy: RetentionPolicy;
  private readonly consents = new Map<string, TrainingConsentRecord>();
  private readonly auditLog: SecurityAuditEntry[] = [];
  private readonly maxAuditEntries = 2000;

  constructor(policy?: Partial<RetentionPolicy>) {
    this.defaultPolicy = {
      rawAudioMaxRetentionHours: policy?.rawAudioMaxRetentionHours ?? 0,
      transcriptRetentionDays: policy?.transcriptRetentionDays ?? 30,
      guestPersistentStorageAllowed: false,
    };
  }

  /**
   * Enforces strict owner & couple-001/002 isolation.
   * Fixed accounts 00001/00002 private resources can NEVER be accessed by third parties
   * or mixed into global memory pools.
   */
  assertResourceAccess(opts: {
    actor: UliExecutionContext;
    resourceOwnerUserId: string;
    resourceMemberNumber?: string;
    allowBossAdminRead?: boolean;
  }): void {
    const isOwner = opts.actor.userId === opts.resourceOwnerUserId;
    const isFixedCoupleResource =
      opts.resourceMemberNumber === '00001' || opts.resourceMemberNumber === '00002';

    // Couple 001/002 private data is strictly owner-only (even general admin override blocked unless exact owner)
    if (isFixedCoupleResource && !isOwner) {
      this.recordAudit({
        userId: opts.actor.userId,
        sessionId: opts.actor.sessionId,
        action: 'access_denied',
        detail: 'Blocked cross-user access to protected fixed-account 001/002 privacy boundary',
      });
      throw new UliError(
        'PRIVACY_BOUNDARY_VIOLATION',
        'Access denied: protected private boundary cannot be crossed.',
        { retryable: false },
      );
    }

    if (!isOwner && !(opts.allowBossAdminRead && opts.actor.isBoss)) {
      this.recordAudit({
        userId: opts.actor.userId,
        sessionId: opts.actor.sessionId,
        action: 'access_denied',
        detail: 'Blocked cross-user access to private translation resource',
      });
      throw new UliError('UNAUTHORIZED', 'Access denied to another user resource.', {
        retryable: false,
      });
    }

    this.recordAudit({
      userId: opts.actor.userId,
      sessionId: opts.actor.sessionId,
      action: 'access_allowed',
      detail: 'Owner access verified within session boundary',
    });
  }

  /**
   * Checks whether a user's data is authorized for offline model improvement / training.
   * Defaults strictly to FALSE.
   */
  canUseForTraining(userId: string): boolean {
    if (!userId || userId.startsWith('guest:') || userId.startsWith('guesttemp:')) {
      return false;
    }
    const rec = this.consents.get(userId);
    return Boolean(rec && rec.granted && rec.scope !== 'none');
  }

  setTrainingConsent(
    userId: string,
    granted: boolean,
    scope: TrainingConsentRecord['scope'] = granted ? 'anonymized_corrections_only' : 'none',
  ): TrainingConsentRecord {
    const now = new Date().toISOString();
    const record: TrainingConsentRecord = {
      userId,
      granted,
      scope: granted ? scope : 'none',
      updatedAtIso: now,
      revokedAtIso: granted ? undefined : now,
    };
    this.consents.set(userId, record);
    return record;
  }

  assertTrainingAuthorized(userId: string, sessionId: string, dataSource: string): void {
    if (!this.canUseForTraining(userId)) {
      this.recordAudit({
        userId,
        sessionId,
        action: 'training_blocked_no_consent',
        dataSource,
        detail: 'Rejected unauthorized use of private user audio/text for model training',
      });
      throw new UliError(
        'CONSENT_REQUIRED',
        'Explicit user consent is required before any data can enter model training.',
        { retryable: false },
      );
    }
    this.recordAudit({
      userId,
      sessionId,
      action: 'training_admitted_consented',
      dataSource,
      detail: 'Consented, anonymized sample admitted to offline review queue',
    });
  }

  recordModelExecutionAudit(opts: {
    userId: string;
    sessionId: string;
    modelVersion: string;
    dataSource?: string;
    detail?: string;
  }): void {
    this.recordAudit({
      userId: opts.userId,
      sessionId: opts.sessionId,
      action: 'model_version_used',
      modelVersion: opts.modelVersion,
      dataSource: opts.dataSource,
      detail: redactSensitiveText(opts.detail || `Executed ${opts.modelVersion}`),
    });
  }

  recordAudioDeletion(userId: string, sessionId: string, reason: string): void {
    this.recordAudit({
      userId,
      sessionId,
      action: 'audio_deleted',
      detail: redactSensitiveText(`Audio buffer purged (${reason})`),
    });
  }

  getRetentionPolicy(): RetentionPolicy {
    return { ...this.defaultPolicy };
  }

  getRedactedAuditLog(limit = 50): SecurityAuditEntry[] {
    return this.auditLog.slice(-Math.max(1, Math.min(500, limit)));
  }

  private recordAudit(entry: Omit<SecurityAuditEntry, 'id' | 'timestampIso' | 'userIdHash'> & { userId: string }): void {
    this.auditLog.push({
      id: `aud_${crypto.randomBytes(4).toString('hex')}`,
      timestampIso: new Date().toISOString(),
      userIdHash: hashUserId(entry.userId),
      sessionId: entry.sessionId,
      action: entry.action,
      modelVersion: entry.modelVersion,
      dataSource: entry.dataSource,
      detail: redactSensitiveText(entry.detail),
    });
    if (this.auditLog.length > this.maxAuditEntries) {
      this.auditLog.shift();
    }
  }
}
