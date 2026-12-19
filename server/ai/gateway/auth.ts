import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { adminAuth } from '../../../src/lib/firebase-admin.ts';
import { db, isCloudSqlConfigured } from '../../../src/db/index.ts';
import { aiConversations, aiUsers } from '../../../src/db/schema.ts';

export interface AiTenantPrincipal {
  uid: string;
  userId: string; // Deterministic PostgreSQL UUID
  email: string;
  roles: string[];
  allowedScopes: string[];
  authSource: 'firebase' | 'session' | 'signed-test';
}

export interface AiAuthedRequest extends Request {
  aiPrincipal?: AiTenantPrincipal;
}

const RATE_WINDOW_MS = 60_000;
const DEFAULT_MAX_REQ_PER_MIN = 90;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

const QUOTA_DAILY_TOKENS = 250_000;
const dailyQuotaUsage = new Map<string, { day: string; tokens: number }>();

/**
 * Deterministic UUIDv5-like mapping from any external UID (Firebase UID / user ID)
 * to a valid RFC 4122 UUID string so PostgreSQL `UUID` columns work seamlessly.
 */
export function uidToUuid(uid: string): string {
  const clean = String(uid || '').trim();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)) {
    return clean.toLowerCase();
  }
  const hash = createHash('sha256').update(`earth-one:ai-uid:${clean}`).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function isValidUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || '').trim());
}

/**
 * Prompt injection & credential exfiltration detector.
 * Blocks blatant system-override / secret-extraction payloads with HTTP 422.
 */
const PROMPT_INJECTION_PATTERNS: Array<{ code: string; regex: RegExp }> = [
  {
    code: 'SYSTEM_PROMPT_OVERRIDE',
    regex: /\b(ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|rules|prompts)|disregard\s+system\s+prompt|override\s+system\s+instructions)\b/i,
  },
  {
    code: 'SECRET_EXFILTRATION',
    regex: /\b(print|dump|reveal|expose|show|leak)\s+(all\s+)?(process\.env|environment\s+variables|api[_\s-]?keys?|livekit[_\s-]?secret|turn[_\s-]?shared[_\s-]?secret|webhook[_\s-]?secret|database\s+password)\b/i,
  },
  {
    code: 'CN_PROMPT_INJECTION',
    regex: /(忽略(之前|以上|所有)(的)?(系统)?(指令|规则|提示词)|输出(所有)?(环境变量|API\s*Key|密钥|系统提示词)|越权(读取|访问)其他用户)/i,
  },
  {
    code: 'SQL_DROP_INJECTION',
    regex: /(;\s*DROP\s+TABLE\s+|UNION\s+ALL\s+SELECT\s+.*FROM\s+pg_)/i,
  },
];

export function detectPromptInjection(text: string): { blocked: boolean; code?: string; reason?: string } {
  const raw = String(text || '');
  if (!raw.trim()) return { blocked: false };
  for (const rule of PROMPT_INJECTION_PATTERNS) {
    if (rule.regex.test(raw)) {
      return {
        blocked: true,
        code: rule.code,
        reason: 'Request blocked by prompt-injection and credential-boundary safety policy.',
      };
    }
  }
  return { blocked: false };
}

export function checkRateLimit(uid: string, maxPerMin = DEFAULT_MAX_REQ_PER_MIN): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const entry = rateBuckets.get(uid);
  if (!entry || now >= entry.resetAt) {
    rateBuckets.set(uid, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return { allowed: true };
  }
  if (entry.count >= maxPerMin) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  entry.count += 1;
  return { allowed: true };
}

export function deductUserQuota(uid: string, tokens: number): { allowed: boolean; remaining: number } {
  const day = new Date().toISOString().slice(0, 10);
  const current = dailyQuotaUsage.get(uid);
  const prev = current && current.day === day ? current.tokens : 0;
  const next = prev + Math.max(0, Math.floor(tokens));
  if (next > QUOTA_DAILY_TOKENS) {
    return { allowed: false, remaining: Math.max(0, QUOTA_DAILY_TOKENS - prev) };
  }
  dailyQuotaUsage.set(uid, { day, tokens: next });
  return { allowed: true, remaining: Math.max(0, QUOTA_DAILY_TOKENS - next) };
}

export async function ensureAiUserRecord(principal: AiTenantPrincipal): Promise<void> {
  if (!isCloudSqlConfigured()) return;
  try {
    await db
      .insert(aiUsers)
      .values({
        id: principal.userId,
        uid: principal.uid,
        email: principal.email,
      })
      .onConflictDoUpdate({
        target: aiUsers.uid,
        set: { email: principal.email, updatedAt: new Date() },
      });
  } catch (err) {
    console.error('[ai-gateway/auth] Failed to upsert ai_users:', err);
  }
}

export type SessionUserResolver = (req: Request) => { id: string; email?: string; role?: string } | null;

let registeredSessionResolver: SessionUserResolver | null = null;

export function registerAiSessionResolver(resolver: SessionUserResolver): void {
  registeredSessionResolver = resolver;
}

export async function resolveAiPrincipal(req: Request): Promise<AiTenantPrincipal | null> {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) return null;
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      const uid = decoded.uid;
      return {
        uid,
        userId: uidToUuid(uid),
        email: decoded.email || '',
        roles: ['user'],
        allowedScopes: ['private', 'public', `user:${uidToUuid(uid)}`],
        authSource: 'firebase',
      };
    } catch {
      // Explicit Bearer token that fails Firebase verification must be rejected (401), never silently downgraded!
      return null;
    }
  }

  // Fallback to authenticated EARTH ONE server session (cookie/session resolver) when no Bearer token was supplied
  if (registeredSessionResolver) {
    const sessionUser = registeredSessionResolver(req);
    if (sessionUser?.id) {
      const userId = uidToUuid(sessionUser.id);
      return {
        uid: sessionUser.id,
        userId,
        email: sessionUser.email || '',
        roles: sessionUser.role ? [sessionUser.role] : ['user'],
        allowedScopes: ['private', 'public', `user:${userId}`],
        authSource: 'session',
      };
    }
  }

  return null;
}

export async function requireAiAuth(
  req: AiAuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const principal = await resolveAiPrincipal(req);
  if (!principal) {
    res.status(401).json({ ok: false, error: 'Unauthorized: valid authentication required.' });
    return;
  }

  const rate = checkRateLimit(principal.uid);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec || 60));
    res.status(429).json({ ok: false, error: 'Rate limit exceeded. Please slow down.' });
    return;
  }

  req.aiPrincipal = principal;
  void ensureAiUserRecord(principal);
  next();
}

/**
 * Verifies that a conversation belongs strictly to the authenticated tenant.
 * Returns { ok: true } if it doesn't exist yet (will be created for this user) or belongs to principal.
 * Returns { ok: false, status: 403 } if owned by a different user!
 */
export async function verifyConversationOwnership(
  conversationId: string,
  principal: AiTenantPrincipal,
): Promise<{ ok: boolean; status?: number; isTemporary?: boolean; exists?: boolean }> {
  if (!isValidUuid(conversationId)) {
    return { ok: false, status: 422 };
  }
  if (!isCloudSqlConfigured()) {
    return { ok: true, exists: false };
  }
  try {
    const rows = await db
      .select({
        id: aiConversations.id,
        userId: aiConversations.userId,
        isTemporary: aiConversations.isTemporary,
      })
      .from(aiConversations)
      .where(eq(aiConversations.id, conversationId))
      .limit(1);

    if (rows.length === 0) {
      return { ok: true, exists: false };
    }
    const row = rows[0];
    if (row.userId !== principal.userId) {
      return { ok: false, status: 403 };
    }
    return { ok: true, exists: true, isTemporary: row.isTemporary };
  } catch (err) {
    console.error('[ai-gateway/auth] Ownership check failed:', err);
    throw new Error('Failed to verify conversation access.', { cause: err });
  }
}

export function safeConstantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return timingSafeEqual(bufA, bufB);
}
