/**
 * 游客临时档案（2026-12-13 Boss 定版）：书架 / 生词本 / 同传录音对游客开放，
 * 但都是临时的——3 天后全部清空（真删，不是隐藏）。
 *
 * 身份：前端生成游客 ID 存 localStorage，随请求头 x-one-guest-id 带上；
 * 服务端科目为 guesttemp:<id>。不用 IP 作科目（共享 IP 会串人）。
 * 登录用户永远走真实账号，本模块只在无登录会话时生效。
 * 游客临时数据不进正式用户档案：各存储层以 guesttemp: 前缀隔离，
 * 清理任务只删该前缀且超过 3 天未更新的数据。
 */
import type { Request } from 'express';

export const GUEST_TEMP_PREFIX = 'guesttemp:';
export const GUEST_TEMP_TTL_MS = 3 * 24 * 60 * 60 * 1000;
export const GUEST_TEMP_NOTICE_ZH = '临时保存，3天后清空；登录后永久保存。';
/** 单游客录音容量上限（防磁盘被刷爆），超限明说。 */
export const GUEST_TEMP_RECORDING_CAP_BYTES = 50 * 1024 * 1024;
/** 单游客书架 / 生词本条数上限。 */
export const GUEST_TEMP_SHELF_CAP = 100;
export const GUEST_TEMP_VOCAB_CAP = 500;

const GUEST_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{15,79}$/;

/** 从请求头取游客临时科目；无合法游客 ID 返回 null（不回落 IP，避免串人）。 */
export function guestTempUserId(req: Request): string | null {
  const raw = req.headers['x-one-guest-id'];
  const id = Array.isArray(raw) ? raw[0] : raw;
  if (typeof id !== 'string' || !GUEST_ID_RE.test(id.trim())) return null;
  return GUEST_TEMP_PREFIX + id.trim();
}

/** WS 等无 Express req 场景：从原始游客 ID 构造科目。 */
export function guestTempUserIdFromRaw(raw: unknown): string | null {
  if (typeof raw !== 'string' || !GUEST_ID_RE.test(raw.trim())) return null;
  return GUEST_TEMP_PREFIX + raw.trim();
}

export function isGuestTempUserId(userId: string | null | undefined): boolean {
  return typeof userId === 'string' && userId.startsWith(GUEST_TEMP_PREFIX);
}

/** 3 天前的 ISO 截止时间（清理用）。 */
export function guestTempCutoffIso(now = Date.now()): string {
  return new Date(now - GUEST_TEMP_TTL_MS).toISOString();
}

let sweepTimer: ReturnType<typeof setInterval> | null = null;

/**
 * 启动游客临时数据清理：启动后先跑一次，之后每小时跑一次。
 * 每个清理函数只删 guesttemp: 前缀的过期数据，互不影响；失败不拖垮主服务。
 */
export function startGuestTempSweep(purgers: Array<() => number>): void {
  if (sweepTimer) return;
  const run = () => {
    for (const purge of purgers) {
      try {
        purge();
      } catch (err) {
        console.warn('[guestTemp] 清理失败（不影响主服务）:', String((err as any)?.message || err).slice(0, 200));
      }
    }
  };
  const first = setTimeout(run, 60 * 1000);
  if (typeof first.unref === 'function') first.unref();
  sweepTimer = setInterval(run, 60 * 60 * 1000);
  if (typeof sweepTimer.unref === 'function') sweepTimer.unref();
}
