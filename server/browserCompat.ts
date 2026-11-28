/**
 * 内置小浏览器站点兼容记忆（第三轮升级新增，暂存未应用）
 *
 * 作用：记住每个站点上次「用哪种 UA / 哪种模式打开成功」，下次直接走成功路线，
 * 少一轮 Tier2 失败重试（知乎/微博类站点每次都要先吃 403 再换手机 UA 的问题）。
 *
 * 设计约束：
 * - 纯内存（进程重启清零，可接受）；不落库、不存用户数据、不存完整 URL（只存 host）。
 * - 上限 300 条，超限淘汰最久未更新；失败记录带衰减，偶发失败不永久拉黑某 UA。
 * - 只给「偏好建议」，调用方显式指定 ua 参数时以显式为准，记忆不覆盖用户/AI 的明确选择。
 */

export type CompatUaMode = 'desktop' | 'mobile';
export type CompatViewMode = 'live' | 'reader';

interface HostCompatRecord {
  host: string;
  lastGoodUa: CompatUaMode | null;
  lastGoodMode: CompatViewMode | null;
  okCount: number;
  failCount: number;
  challengeCount: number;
  updatedAt: number;
}

const COMPAT_MAX_HOSTS = 300;
/** 失败记忆有效期：超过 24 小时未更新的失败记录不再影响偏好（站点可能已改版） */
const COMPAT_FAIL_TTL_MS = 24 * 60 * 60 * 1000;

const compatStore = new Map<string, HostCompatRecord>();

function normalizeHost(host: string): string {
  return String(host || '')
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
}

function recordFor(host: string): HostCompatRecord {
  const key = normalizeHost(host);
  let rec = compatStore.get(key);
  if (!rec) {
    if (compatStore.size >= COMPAT_MAX_HOSTS) {
      // 淘汰最久未更新的一条（Map 保持插入顺序，更新时 delete+set 刷新位置）
      const oldest = compatStore.keys().next().value;
      if (oldest !== undefined) compatStore.delete(oldest);
    }
    rec = {
      host: key,
      lastGoodUa: null,
      lastGoodMode: null,
      okCount: 0,
      failCount: 0,
      challengeCount: 0,
      updatedAt: Date.now(),
    };
    compatStore.set(key, rec);
  }
  return rec;
}

function touch(rec: HostCompatRecord): void {
  rec.updatedAt = Date.now();
  // 刷新 LRU 位置
  compatStore.delete(rec.host);
  compatStore.set(rec.host, rec);
}

export interface BrowserOutcome {
  ok: boolean;
  /** 失败分类（与 browserProxy 的 ProxyFailureKind 对齐，blocked 记挑战计数） */
  failureKind?: string;
}

/**
 * 记录一次主文档打开结果。
 * - ok=true：记 lastGoodUa/lastGoodMode，失败计数清零。
 * - ok=false：failCount+1；failureKind==='blocked' 时 challengeCount+1。
 */
export function recordBrowserOutcome(
  host: string,
  ua: CompatUaMode,
  mode: CompatViewMode,
  outcome: BrowserOutcome,
): void {
  if (!host) return;
  const rec = recordFor(host);
  if (outcome.ok) {
    rec.lastGoodUa = ua;
    rec.lastGoodMode = mode;
    rec.okCount += 1;
    rec.failCount = 0;
  } else {
    rec.failCount += 1;
    if (outcome.failureKind === 'blocked') rec.challengeCount += 1;
  }
  touch(rec);
}

/**
 * 建议 UA：有成功记忆且失败记忆未过期主导时用记忆值，否则用 fallback。
 * 规则：lastGoodUa 存在且 failCount < 3 → 用 lastGoodUa；
 * 连续失败 >=3 且在 TTL 内 → 换另一 UA 试（站点可能改了策略）。
 */
export function preferredUaFor(host: string, fallback: CompatUaMode): CompatUaMode {
  const rec = compatStore.get(normalizeHost(host));
  if (!rec || !rec.lastGoodUa) return fallback;
  const fresh = Date.now() - rec.updatedAt <= COMPAT_FAIL_TTL_MS;
  if (fresh && rec.failCount >= 3) {
    return rec.lastGoodUa === 'desktop' ? 'mobile' : 'desktop';
  }
  return rec.lastGoodUa;
}

/**
 * 建议模式：挑战频繁（challengeCount>=2 且 TTL 内）→ 建议 reader；
 * 有成功记忆 → 用 lastGoodMode；否则 fallback。
 */
export function preferredModeFor(host: string, fallback: CompatViewMode): CompatViewMode {
  const rec = compatStore.get(normalizeHost(host));
  if (!rec) return fallback;
  const fresh = Date.now() - rec.updatedAt <= COMPAT_FAIL_TTL_MS;
  if (fresh && rec.challengeCount >= 2 && rec.failCount >= 2) return 'reader';
  return rec.lastGoodMode || fallback;
}

/** 调试/后台观测用：当前记忆条数与挑战最频繁的站点（不含用户数据） */
export function browserCompatStats(): {
  hosts: number;
  topChallenged: Array<{ host: string; challengeCount: number; lastGoodUa: CompatUaMode | null }>;
} {
  const all = Array.from(compatStore.values());
  all.sort((a, b) => b.challengeCount - a.challengeCount);
  return {
    hosts: compatStore.size,
    topChallenged: all.slice(0, 10).map((r) => ({
      host: r.host,
      challengeCount: r.challengeCount,
      lastGoodUa: r.lastGoodUa,
    })),
  };
}
