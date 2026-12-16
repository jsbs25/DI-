/**
 * F6 游客付费总额熔断（2026-12-12）。
 *
 * 背景：同传对游客免登录不限次，付费路 Gemini Live $0.012/分钟、
 * OpenAI Realtime $0.034/分钟、兜底转写 $0.006/分钟，此前游客用量
 * 不记账、Boss 成本数字对游客消费完全失明，一天可烧的上限是无限。
 *
 * 本模块只管「付费音频路」的成本敞口。2026-12-16 用户定版游客不限次：
 *  - 每日游客付费总额默认不限（INTERPRETER_GUEST_DAILY_CAP_USD 可显式设上限）
 *  - 单会话游客付费分钟默认不限（0=不限，INTERPRETER_GUEST_SESSION_MINUTES）
 *  - 单 IP 每日游客付费分钟默认不限（0=不限，INTERPRETER_GUEST_IP_DAILY_MINUTES）
 * Boss 手动熔断与改上限功能保留；旧的 DB 上限覆盖由 db.ts 一次性清除。
 * 超限只降级到免费文字翻译（gtx + dict-chrome-ex 竞速路，不限次），
 * 不切断打字翻译、不给游客建档案：IP 与会话计数只放进程内存、当日清零，
 * 落盘的只有当日聚合（日期/分钟/美元，无用户 id、无 IP、无会话 id）。
 *
 * 计量点在 db.recordUsage（WS 桥每 60 秒 flush 与关闭时必经，游客此前
 * 在该处直接 return）；执法点在 db.getUserUsageSummary（WS openChannel
 * 与 60 秒 quotaTimer 都查它）与 routes 的 client-secret 签发。
 * 这样不动 wsBridge 接线层（A4 正在改），熔断照样真实生效：
 * 已触发时新通道开不起来、进行中的会话在下一次 60 秒检查时被关，
 * 前端收到 quota_exceeded + 中文降级文案后切到免费文字翻译并常驻明示。
 */

export type GuestBreakerReason = 'daily_cap' | 'session_cap' | 'ip_cap' | 'manual' | 'cap_zero';

/** 付费路计价（与 routes.ts capabilities 的 pricingReferenceUsdPerMin 一致，勿另写一份）。 */
export const GUEST_PAID_RATES_USD_PER_MIN = {
  geminiLiveTranslate: 0.012,
  openaiRealtimeTranslate: 0.034,
  universalFallback: 0.006,
} as const;

export function guestDegradedMessage(reason: GuestBreakerReason, sessionMinutes = 10): string {
  switch (reason) {
    case 'session_cap':
      return `本次免费实时语音体验已达 ${sessionMinutes} 分钟，已切换到免费文字翻译。打字翻译不限次，可继续使用；稍后可重新开始语音同传。`;
    case 'ip_cap':
      return '今日该网络的免费实时语音体验额度已用完，已切换到免费文字翻译，语音实时翻译明天恢复。打字翻译不限次，可继续使用。';
    case 'manual':
    case 'cap_zero':
      return '免费实时语音体验暂时关闭，已切换到免费文字翻译。打字翻译不限次，可继续使用。';
    case 'daily_cap':
    default:
      return '今日免费体验额度已用完，已切换到免费文字翻译，语音实时翻译明天恢复。打字翻译不限次，可继续使用。';
  }
}

export interface GuestBreakerCheck {
  allowed: boolean;
  reason?: GuestBreakerReason;
  message?: string;
}

export interface GuestBreakerSnapshot {
  date: string;
  /** null = 不限次（2026-12-16 定版默认）。 */
  capUsd: number | null;
  bonusUsd: number;
  effectiveCapUsd: number | null;
  todayMinutes: number;
  todayCostUsd: number;
  remainingUsd: number | null;
  tripped: boolean;
  tripReason: GuestBreakerReason | null;
  manualTripped: boolean;
  sessionMinutesLimit: number;
  ipDailyMinutesLimit: number;
  guestSessionsToday: number;
  degradedSessionsToday: number;
}

interface SessionUsage {
  minutes: number;
  ip: string;
  lastUsageAt: number;
}

function envNumber(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}

function utcDateKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export class GuestBreaker {
  private readonly now: () => number;
  private readonly envCapUsd: number;
  readonly sessionMinutesLimit: number;
  readonly ipDailyMinutesLimit: number;

  private date: string;
  private capUsdOverride: number | null = null;
  private bonusUsd = 0;
  private manualTripped = false;
  private todayMinutes = 0;
  private todayCostUsd = 0;
  private readonly ipMinutes = new Map<string, number>();
  private readonly sessionUsage = new Map<string, SessionUsage>();
  private readonly sessionCapTrips = new Map<string, { sessionId: string; lastUsageAt: number }>();
  private readonly guestSessions = new Set<string>();
  private readonly degradedSessions = new Set<string>();

  constructor(opts?: {
    capUsd?: number;
    sessionMinutes?: number;
    ipDailyMinutes?: number;
    now?: () => number;
  }) {
    this.now = opts?.now ?? (() => Date.now());
    this.envCapUsd = opts?.capUsd ?? envNumber('INTERPRETER_GUEST_DAILY_CAP_USD', Number.POSITIVE_INFINITY);
    this.sessionMinutesLimit =
      opts?.sessionMinutes ?? envNumber('INTERPRETER_GUEST_SESSION_MINUTES', 0);
    this.ipDailyMinutesLimit =
      opts?.ipDailyMinutes ?? envNumber('INTERPRETER_GUEST_IP_DAILY_MINUTES', 0);
    this.date = utcDateKey(this.now());
  }

  private rolloverIfNewDay(): void {
    const today = utcDateKey(this.now());
    if (today === this.date) return;
    this.date = today;
    this.bonusUsd = 0;
    this.manualTripped = false;
    this.todayMinutes = 0;
    this.todayCostUsd = 0;
    this.ipMinutes.clear();
    this.sessionUsage.clear();
    this.sessionCapTrips.clear();
    this.guestSessions.clear();
    this.degradedSessions.clear();
  }

  get capUsd(): number {
    return this.capUsdOverride ?? this.envCapUsd;
  }

  private effectiveCapUsd(): number {
    return this.capUsd + this.bonusUsd;
  }

  /** Boss 改上限即时生效（0 = 游客付费路全关）。范围校验在 routes 层做二次确认。 */
  setCapUsd(value: number): void {
    this.rolloverIfNewDay();
    if (!Number.isFinite(value) || value < 0) return;
    this.capUsdOverride = Math.min(500, value);
  }

  get capUsdOverrideValue(): number | null {
    return this.capUsdOverride;
  }

  /** Boss 立即熔断：暂停游客付费路（免费文字路不受影响）。 */
  trip(): void {
    this.rolloverIfNewDay();
    this.manualTripped = true;
  }

  /**
   * Boss 提前恢复：清手动熔断，并给今日额度再加一份上限（bonus），
   * 这样「额度已用完」时恢复是真的能再用，而不是清个标志又立刻触发。
   */
  restore(): void {
    this.rolloverIfNewDay();
    this.manualTripped = false;
    if (this.capUsd > 0) this.bonusUsd += this.capUsd;
    this.sessionCapTrips.clear();
  }

  /**
   * 记录一笔游客付费音频用量（db.recordUsage 游客分支调用）。
   * minutes 做合理性钳制，防客户端上报的 audioMinutes 灌爆计数。
   */
  recordPaidUsage(input: {
    ip: string;
    sessionId: string;
    minutes: number;
    rateUsdPerMin: number;
  }): GuestBreakerCheck {
    this.rolloverIfNewDay();
    const minutes = Math.min(120, Math.max(0, Number(input.minutes) || 0));
    const rate = Math.max(0, Number(input.rateUsdPerMin) || 0);
    if (minutes <= 0 || rate <= 0) return this.checkGuest(input.ip);

    const ip = String(input.ip || '');
    const sessionId = String(input.sessionId || '');
    this.todayMinutes += minutes;
    this.todayCostUsd += minutes * rate;
    if (ip) this.ipMinutes.set(ip, (this.ipMinutes.get(ip) || 0) + minutes);
    if (sessionId) {
      this.guestSessions.add(sessionId);
      const prev = this.sessionUsage.get(sessionId);
      const next: SessionUsage = {
        minutes: (prev?.minutes || 0) + minutes,
        ip,
        lastUsageAt: this.now(),
      };
      this.sessionUsage.set(sessionId, next);
      if (this.sessionMinutesLimit > 0 && next.minutes >= this.sessionMinutesLimit && ip) {
        this.sessionCapTrips.set(ip, { sessionId, lastUsageAt: this.now() });
      }
    }

    const check = this.checkGuest(ip);
    if (!check.allowed && sessionId) this.degradedSessions.add(sessionId);
    return check;
  }

  /**
   * 某游客（按 IP）现在还能不能走付费音频路。
   * 单会话上限的执法形态：会话超限后该 IP 的付费路立即降级；
   * 通道被关后不再有用量 flush，90 秒无新用量则自动放行新会话
   * （仍受单 IP 30 分钟/天与总额上限约束）——不误伤后续新会话。
   */
  checkGuest(ip?: string): GuestBreakerCheck {
    this.rolloverIfNewDay();
    if (this.manualTripped) {
      return { allowed: false, reason: 'manual', message: guestDegradedMessage('manual') };
    }
    // 上限设为 $0 = 游客付费路全关，bonus 也不得抵消
    if (this.capUsd <= 0) {
      return { allowed: false, reason: 'cap_zero', message: guestDegradedMessage('cap_zero') };
    }
    if (this.todayCostUsd >= this.effectiveCapUsd()) {
      return { allowed: false, reason: 'daily_cap', message: guestDegradedMessage('daily_cap') };
    }
    const cleanIp = String(ip || '');
    if (cleanIp && this.ipDailyMinutesLimit > 0) {
      if ((this.ipMinutes.get(cleanIp) || 0) >= this.ipDailyMinutesLimit) {
        return { allowed: false, reason: 'ip_cap', message: guestDegradedMessage('ip_cap') };
      }
      const sessionTrip = this.sessionCapTrips.get(cleanIp);
      if (sessionTrip && this.now() - sessionTrip.lastUsageAt < 90_000) {
        return {
          allowed: false,
          reason: 'session_cap',
          message: guestDegradedMessage('session_cap', this.sessionMinutesLimit),
        };
      }
    }
    return { allowed: true };
  }

  /** 全局是否已熔断（不带 IP 维度，供 capabilities / Boss 展示）。 */
  isTripped(): boolean {
    return !this.checkGuest().allowed;
  }

  remainingUsd(): number {
    this.rolloverIfNewDay();
    return Math.max(0, Number((this.effectiveCapUsd() - this.todayCostUsd).toFixed(6)));
  }

  ipMinutesToday(ip: string): number {
    this.rolloverIfNewDay();
    return Number((this.ipMinutes.get(String(ip || '')) || 0).toFixed(4));
  }

  snapshot(): GuestBreakerSnapshot {
    this.rolloverIfNewDay();
    const globalCheck = this.checkGuest();
    return {
      date: this.date,
      capUsd: Number.isFinite(this.capUsd) ? this.capUsd : null,
      bonusUsd: Number(this.bonusUsd.toFixed(6)),
      effectiveCapUsd: Number.isFinite(this.effectiveCapUsd())
        ? Number(this.effectiveCapUsd().toFixed(6))
        : null,
      todayMinutes: Number(this.todayMinutes.toFixed(4)),
      todayCostUsd: Number(this.todayCostUsd.toFixed(6)),
      remainingUsd: Number.isFinite(this.remainingUsd()) ? this.remainingUsd() : null,
      tripped: !globalCheck.allowed,
      tripReason: globalCheck.reason ?? null,
      manualTripped: this.manualTripped,
      sessionMinutesLimit: this.sessionMinutesLimit,
      ipDailyMinutesLimit: this.ipDailyMinutesLimit,
      guestSessionsToday: this.guestSessions.size,
      degradedSessionsToday: this.degradedSessions.size,
    };
  }

  /** 重启恢复：从当日聚合表灌回（只有聚合数字，无 IP/会话明细）。 */
  hydrate(input: {
    date: string;
    minutes: number;
    costUsd: number;
    bonusUsd?: number;
    manualTripped?: boolean;
    degradedSessions?: number;
    capUsdOverride?: number | null;
  }): void {
    if (typeof input.capUsdOverride === 'number' && Number.isFinite(input.capUsdOverride)) {
      this.capUsdOverride = Math.min(500, Math.max(0, input.capUsdOverride));
    }
    if (input.date !== utcDateKey(this.now())) return;
    this.date = input.date;
    this.todayMinutes = Math.max(0, Number(input.minutes) || 0);
    this.todayCostUsd = Math.max(0, Number(input.costUsd) || 0);
    this.bonusUsd = Math.max(0, Number(input.bonusUsd) || 0);
    this.manualTripped = Boolean(input.manualTripped);
    const degraded = Math.max(0, Math.floor(Number(input.degradedSessions) || 0));
    for (let i = 0; i < degraded; i++) this.degradedSessions.add(`restored_${i}`);
  }
}

/** 进程内单例（db.ts 负责落盘当日聚合与重启恢复）。 */
export const guestBreaker = new GuestBreaker();
