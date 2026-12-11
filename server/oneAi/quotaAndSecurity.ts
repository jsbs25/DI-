import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import type { User } from '../../src/types/index.ts';
import type { UserTier } from './types.ts';
import { oneAiDb } from './db.ts';
import { bossAccountId, bossEmail, legacyBossUserId } from '../bossIdentity.ts';

// ---- 内部评测通道（2026-11-28 全零事故修复） ----
// 评测经 loopback 调 /api/ai/chat 时无登录态，被算作 guest:127.0.0.1，
// 一轮评测约 85 次模型调用很快吃满访客每日 120 次/25 万 token 上限，
// 同一天再跑就每题瞬间 429，整轮记成 2 分垃圾记录。
// 解法：进程内随机令牌，只有本进程的 loopback 评测 fetch 知道，外部无法伪造；
// 带此令牌的请求走独立 subjectKey 且不查访客配额，账本仍如实记录（付费核对不变）。
let internalEvalToken: string | null = null;

export function getInternalEvalToken(): string {
  if (!internalEvalToken) internalEvalToken = randomBytes(24).toString('hex');
  return internalEvalToken;
}

export function isInternalEvalHeader(value: unknown): boolean {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) return false;
  const expected = getInternalEvalToken();
  if (v.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(v), Buffer.from(expected));
  } catch {
    return false;
  }
}

export interface QuotaCheckResult {
  allowed: boolean;
  userTier: UserTier;
  subjectKey: string;
  requestsToday: number;
  dailyRequestLimit: number;
  tokensToday: number;
  dailyTokenLimit: number;
  reason?: string;
}

const DEFAULT_ADMIN_EMAILS = new Set(
  [
    'mfc521mfc@gmail.com',
    ...String(process.env.ONE_AI_ADMIN_EMAILS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  ]
);

const DEFAULT_ADMIN_USER_IDS = new Set(
  [
    'user_boss_00001',
    ...String(process.env.ONE_AI_ADMIN_USER_IDS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  ]
);

let firstRegisteredAdminResolver: (() => string | null | undefined) | null = null;

export function configureFirstRegisteredAdminResolver(resolver: (() => string | null | undefined) | null) {
  firstRegisteredAdminResolver = resolver;
}

const SELF_DEV_ALLOWED_IDS = new Set(
  [
    'user_boss_00001',
    'mfc521mfc@gmail.com',
    ...String(process.env.ONE_AI_SELF_DEV_USER_IDS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  ]
);

export function isSelfDevAllowed(user: User | undefined | null): boolean {
  if (!user) return false;
  if (user.isBoss === true || user.role === 'boss') return true;
  const uid = String(user.id || '').trim();
  if (DEFAULT_ADMIN_USER_IDS.has(uid)) return true;
  const legacyId = legacyBossUserId();
  if (legacyId && uid === legacyId) return true;
  const verifiedEmail = typeof (user as any).email === 'string' ? (user as any).email.trim().toLowerCase() : '';
  if (verifiedEmail && SELF_DEV_ALLOWED_IDS.has(verifiedEmail)) return true;
  const be = bossEmail();
  if (be && verifiedEmail === be) return true;
  const ba = bossAccountId();
  if (ba && verifiedEmail === ba.toLowerCase()) return true;
  return false;
}

export function isOneAiAdmin(user: User | undefined | null): boolean {
  if (!user) return false;
  if (user.isBoss === true || user.role === 'boss') return true;
  if (isSelfDevAllowed(user)) return true;
  if ((user as any).role === 'admin') return true;
  if (user.email && DEFAULT_ADMIN_EMAILS.has(user.email.toLowerCase())) return true;
  if (DEFAULT_ADMIN_USER_IDS.has(user.id)) return true;
  // Local dev owner account when explicitly running non-production dev mode
  if (process.env.NODE_ENV !== 'production' && user.id === 'user_cn_1') return true;
  return false;
}

export function resolveUserTier(user: User | undefined | null): UserTier {
  if (!user) return 'guest';
  if (isOneAiAdmin(user)) return 'admin';
  if ((user as any).aiTier === 'pro') return 'pro';
  return 'free';
}

// 费用防线（里程碑①）：付费端点默认硬过滤；仅 Boss 显式开启（服务器环境变量 ONE_AI_ALLOW_PAID=1）才放行，
// 且仍受路由策略 allow_paid_endpoints 与供应商预算上限双重约束。
// 本地评测可用环境变量临时抬高 guest 配额（默认不变，生产不设即原值）：
// ONE_AI_GUEST_DAILY_REQUESTS / ONE_AI_GUEST_DAILY_TOKENS / ONE_AI_GUEST_RPM。
function envPositiveInt(name: string, fallback: number): number {
  const raw = Number(process.env[name] || '');
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}
// 2026-12-01 Boss 定版：不要设上限——用户侧永不出现额度墙。日上限抬到正常
// 使用碰不到的程度（只留账本记账 + RPM 突发保护防滥用），付费恒关不变。
// 2026-12-11 新令取代其中 AI 聊天一条：AI 聊天另按用户消息轮次计，每天 200 个
// 来回（001/002 不限），超了只对 AI 聊天回额度提示；其余面的“不设额度墙”不变。
const TIER_LIMITS: Record<UserTier, { dailyRequests: number; dailyTokens: number; rpm: number; allowPaid: boolean }> = {
  guest: {
    dailyRequests: envPositiveInt('ONE_AI_GUEST_DAILY_REQUESTS', 1000),
    dailyTokens: envPositiveInt('ONE_AI_GUEST_DAILY_TOKENS', 2_000_000),
    rpm: envPositiveInt('ONE_AI_GUEST_RPM', 30),
    allowPaid: false,
  },
  free: { dailyRequests: 5000, dailyTokens: 10_000_000, rpm: 60, allowPaid: false },
  pro: { dailyRequests: 20_000, dailyTokens: 50_000_000, rpm: 120, allowPaid: false },
  admin: { dailyRequests: 100_000, dailyTokens: 100_000_000, rpm: 300, allowPaid: false },
};

export function isBossPaidEndpointsEnabled(): boolean {
  return process.env.ONE_AI_ALLOW_PAID === '1';
}

export function getTierPolicy(tier: UserTier) {
  const base = TIER_LIMITS[tier];
  return { ...base, allowPaid: base.allowPaid || isBossPaidEndpointsEnabled() };
}

// ---- AI 聊天每日轮次上限（2026-12-11 Boss 定版） ----
// 按用户消息轮次计（一次来回 = 用户发一条消息并得到回复），UTC 日；与上面按模型
// 调用次数的日额度分开算（一次来回常触发多次模型调用，直接改 1000 会远不到 200 回）。
// 001/002（admin 档，或会员编号 00001/00002）不限；其余每天 200 来回。
// 计数持久化在 one_ai.db 的 ai_chat_rounds 表，重启不丢。
export const AI_CHAT_DAILY_ROUNDS_LIMIT = 200;
export const AI_CHAT_ROUNDS_EXCEEDED_MESSAGE = '今天 AI 聊天次数已用完，明天再来';

export function isAiChatRoundLimitExempt(user: User | undefined | null, userTier: UserTier): boolean {
  if (userTier === 'admin') return true;
  const mn = String((user as any)?.memberNumber || (user as any)?.earthId || '').trim();
  return mn === '00001' || mn === '00002';
}

export function checkAiChatRoundLimit(
  user: User | undefined | null,
  subjectKey: string,
  userTier: UserTier
): { allowed: boolean; roundsToday: number; limit: number } {
  if (isAiChatRoundLimitExempt(user, userTier)) {
    return { allowed: true, roundsToday: 0, limit: AI_CHAT_DAILY_ROUNDS_LIMIT };
  }
  const roundsToday = oneAiDb.getChatRoundsToday(subjectKey);
  return {
    allowed: roundsToday < AI_CHAT_DAILY_ROUNDS_LIMIT,
    roundsToday,
    limit: AI_CHAT_DAILY_ROUNDS_LIMIT,
  };
}

export function recordAiChatRound(subjectKey: string): number {
  return oneAiDb.incrementChatRounds(subjectKey);
}

// ---- AI 查词每日上限（2026-12-11 Boss 定版） ----
// 仅词典查不到、走 AI 兜底生成的那次查词才记数（一次请求记 1 次）；词典命中、
// 批量预热（纯词典）与 AI 识字（OCR）不限。001/002 不限；其余每天 40 次。
// 计数持久化在 one_ai.db 的 ai_lookup_rounds 表，重启不丢；与 AI 聊天轮次同口径。
export const AI_LOOKUP_DAILY_LIMIT = 40;
export const AI_LOOKUP_EXCEEDED_MESSAGE = '今天 AI 查词次数已用完，明天再来';

export function checkAiLookupLimit(
  user: User | undefined | null,
  subjectKey: string,
  userTier: UserTier
): { allowed: boolean; roundsToday: number; limit: number } {
  if (isAiChatRoundLimitExempt(user, userTier)) {
    return { allowed: true, roundsToday: 0, limit: AI_LOOKUP_DAILY_LIMIT };
  }
  const roundsToday = oneAiDb.getAiLookupRoundsToday(subjectKey);
  return {
    allowed: roundsToday < AI_LOOKUP_DAILY_LIMIT,
    roundsToday,
    limit: AI_LOOKUP_DAILY_LIMIT,
  };
}

export function recordAiLookup(subjectKey: string): number {
  return oneAiDb.incrementAiLookupRounds(subjectKey);
}

// Sliding 60s RPM window + Active concurrent stream lock per user/IP
const rpmWindow = new Map<string, number[]>();
// 流锁槽位存获取时间戳数组（2026-11-29 流锁泄漏修复）：
// 挂死/异常请求若没走到 release，槽位靠 TTL 惰性回收 + 周期清扫自动释放，
// 不再把用户锁死到进程重启。TTL 约 10 分钟，远超单轮正常回复时长。
const STREAM_LOCK_TTL_MS = 10 * 60 * 1000;
const activeStreams = new Map<string, number[]>();

function pruneExpiredStreamSlots(subjectKey: string, now: number): number[] {
  const slots = activeStreams.get(subjectKey);
  if (!slots || slots.length === 0) return [];
  const alive = slots.filter((ts) => now - ts < STREAM_LOCK_TTL_MS);
  if (alive.length === 0) activeStreams.delete(subjectKey);
  else if (alive.length !== slots.length) activeStreams.set(subjectKey, alive);
  return alive;
}

// 周期清扫过期槽位（unref，不阻止进程退出）
const streamLockSweepTimer = setInterval(() => {
  const now = Date.now();
  for (const key of [...activeStreams.keys()]) pruneExpiredStreamSlots(key, now);
  // 审查第 5 批⑤：rpmWindow 的 key 只增不删会缓慢泄漏——清掉窗口内已无时间戳的 key
  for (const [key, timestamps] of rpmWindow) {
    const alive = timestamps.filter((ts) => now - ts < 60_000);
    if (alive.length === 0) rpmWindow.delete(key);
    else if (alive.length !== timestamps.length) rpmWindow.set(key, alive);
  }
}, 60 * 1000);
streamLockSweepTimer.unref?.();

// 启动时显式清全部残留（锁只在内存里，新进程本为空，此处为显式兜底）
export function resetStreamLocks(): void {
  activeStreams.clear();
}

export function acquireStreamLock(subjectKey: string, tier: UserTier): { ok: boolean; release: () => void } {
  const maxConcurrent = tier === 'admin' ? 10 : tier === 'pro' ? 5 : 3;
  const now = Date.now();
  const alive = pruneExpiredStreamSlots(subjectKey, now);
  if (alive.length >= maxConcurrent) {
    return { ok: false, release: () => {} };
  }
  alive.push(now);
  activeStreams.set(subjectKey, alive);
  let released = false;
  return {
    ok: true,
    release: () => {
      if (released) return;
      released = true;
      const slots = activeStreams.get(subjectKey);
      if (!slots) return;
      const idx = slots.indexOf(now);
      if (idx >= 0) slots.splice(idx, 1);
      if (slots.length === 0) activeStreams.delete(subjectKey);
    },
  };
}

export function checkUserQuota(
  user: User | undefined | null,
  clientIp: string,
  options?: { consumeRpm?: boolean }
): QuotaCheckResult {
  const userTier = resolveUserTier(user);
  const subjectKey = user ? `user:${user.id}` : `guest:${clientIp || 'unknown'}`;
  const limits = TIER_LIMITS[userTier];
  // 审查第 6 批⑥：查额度本身不消耗 RPM（/api/ai/quota 等状态查询传 consumeRpm:false，
  // 只读当前用量、不往 60s 窗口记账；真实 AI 请求不传该选项，行为与改动前一致）。
  const consumeRpm = options?.consumeRpm !== false;

  // Check 60s RPM burst
  const now = Date.now();
  const timestamps = (rpmWindow.get(subjectKey) || []).filter((ts) => now - ts < 60_000);
  if (timestamps.length >= limits.rpm) {
    rpmWindow.set(subjectKey, timestamps);
    if (consumeRpm) {
      return {
        allowed: false,
        userTier,
        subjectKey,
        requestsToday: 0,
        dailyRequestLimit: limits.dailyRequests,
        tokensToday: 0,
        dailyTokenLimit: limits.dailyTokens,
        reason: '请求过于频繁，请稍等几秒再试。',
      };
    }
    // 只读查询：RPM 已满也如实回报真实用量（allowed 仍按下方日额度口径判定，
    // 状态页只展示计数、不据此拦截，拦截仍发生在真实请求路径）。
  } else if (consumeRpm) {
    timestamps.push(now);
    rpmWindow.set(subjectKey, timestamps);
  } else {
    rpmWindow.set(subjectKey, timestamps);
  }

  const usage = oneAiDb.getUserDailyUsageCount(subjectKey);
  if (usage.requestsToday >= limits.dailyRequests || usage.tokensToday >= limits.dailyTokens) {
    return {
      allowed: false,
      userTier,
      subjectKey,
      requestsToday: usage.requestsToday,
      dailyRequestLimit: limits.dailyRequests,
      tokensToday: usage.tokensToday,
      dailyTokenLimit: limits.dailyTokens,
      reason:
        userTier === 'guest'
          ? '今天的访客体验次数用完了，登录后可以继续畅聊。'
          : '今天的免费次数用完了，明天会自动恢复。',
    };
  }

  return {
    allowed: true,
    userTier,
    subjectKey,
    requestsToday: usage.requestsToday,
    dailyRequestLimit: limits.dailyRequests,
    tokensToday: usage.tokensToday,
    dailyTokenLimit: limits.dailyTokens,
  };
}

// 5-minute idempotency response cache to avoid duplicate upstream billing
interface CachedIdemEntry {
  expiresAt: number;
  inFlight: boolean;
  result?: { reply: string; tokens: number; intent: string; emotion?: string };
}
const idempotencyStore = new Map<string, CachedIdemEntry>();
const IDEMPOTENCY_MAX = 1000;
// 每小时检查 2026-11-30 稳定性深查：idempotencyStore 此前无硬上限（仅 size>500
// 时顺手清过期），值含完整回复文本，高请求率下可无限增长。写入新键前淘汰最旧
// 的非 inFlight 条目（inFlight 是正在处理的请求，不能误杀其去重标记）。
function setIdempotencyEntry(fullKey: string, entry: CachedIdemEntry): void {
  if (!idempotencyStore.has(fullKey)) {
    while (idempotencyStore.size >= IDEMPOTENCY_MAX) {
      let victim: string | undefined;
      for (const [k, v] of idempotencyStore) {
        if (!v.inFlight) { victim = k; break; }
      }
      if (victim === undefined) victim = idempotencyStore.keys().next().value;
      if (victim === undefined) break;
      idempotencyStore.delete(victim);
    }
  }
  idempotencyStore.set(fullKey, entry);
}

export function checkIdempotency(subjectKey: string, key?: string | null): CachedIdemEntry | null {
  if (!key) return null;
  const fullKey = `${subjectKey}:${key}`;
  const now = Date.now();
  // Opportunistic prune
  if (idempotencyStore.size > 500) {
    for (const [k, v] of idempotencyStore) {
      if (v.expiresAt <= now) idempotencyStore.delete(k);
    }
  }
  const existing = idempotencyStore.get(fullKey);
  if (existing && existing.expiresAt > now) {
    return existing;
  }
  return null;
}

export function markIdempotencyStarted(subjectKey: string, key?: string | null) {
  if (!key) return;
  setIdempotencyEntry(`${subjectKey}:${key}`, {
    expiresAt: Date.now() + 5 * 60 * 1000,
    inFlight: true,
  });
}

export function markIdempotencyFinished(
  subjectKey: string,
  key: string | null | undefined,
  result?: { reply: string; tokens: number; intent: string; emotion?: string }
) {
  if (!key) return;
  if (!result) {
    idempotencyStore.delete(`${subjectKey}:${key}`);
    return;
  }
  setIdempotencyEntry(`${subjectKey}:${key}`, {
    expiresAt: Date.now() + 5 * 60 * 1000,
    inFlight: false,
    result,
  });
}

export function clearIdempotencyInFlight(subjectKey: string, key?: string | null) {
  if (!key) return;
  const fullKey = `${subjectKey}:${key}`;
  const existing = idempotencyStore.get(fullKey);
  if (existing && existing.inFlight) {
    idempotencyStore.delete(fullKey);
  }
}

export function requireAdminMiddleware(
  resolveSessionUser: (req: Request) => User | undefined,
  req: Request,
  res: Response
): User | null {
  const user = resolveSessionUser(req);
  if (!user) {
    res.status(401).json({ success: false, error: '需要管理员登录后才可访问 ONE AI 控制台。' });
    return null;
  }
  if (!isOneAiAdmin(user)) {
    res.status(403).json({ success: false, error: '权限不足：仅管理员账号允许修改或查看后台模型调度配置。' });
    return null;
  }
  return user;
}
