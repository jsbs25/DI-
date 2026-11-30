/**
 * ONE 图书馆 · Locator 化阅读进度同步（Round 2B P1-1）
 *
 * 借鉴 Readium Locator 思想自研（不引入 toolkit）：同步单元为
 * bookId + segmentId + segmentIndex + offset + progression + updatedAt + deviceId，
 * 冲突按 updatedAt 做 last-write-wins。页码不作真源（随设备/字号变化），
 * 旧的 lastReadPage / lastReadSegmentIndex / progress 字段保留兜底，不改语义。
 *
 * 本模块为纯逻辑：校验、清洗、比较、由旧字段推导。存取仍走 BookShelfItem
 * （按登录 userId 隔离，见 server/store.ts saveBookReadingProgress）。
 */
import type { ReadingLocator } from '../../src/types/index.ts';

export type { ReadingLocator };

const MAX_DEVICE_ID_LEN = 64;
const MAX_SEGMENT_ID_LEN = 200;
const MAX_CHAPTER_ID_LEN = 200;

/** 全书进度比例（0-1）：由全局 segment 序号归一化，非法输入钳制到 [0,1]。 */
export function progressionFromSegment(segmentIndex: number, totalSegments: number): number {
  if (!Number.isFinite(segmentIndex) || !Number.isFinite(totalSegments) || totalSegments <= 0) return 0;
  const clamped = Math.max(0, Math.min(totalSegments - 1, Math.floor(segmentIndex)));
  return Math.min(1, Math.max(0, (clamped + 1) / totalSegments));
}

function cleanString(v: unknown, maxLen: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim().slice(0, maxLen);
  return s ? s : undefined;
}

/**
 * 清洗客户端传入的 Locator：字段缺失/非法时返回 null（调用方回退旧进度字段），
 * 绝不因 Locator 非法而拒绝整次进度保存（向后兼容旧客户端）。
 * updatedAt 缺失时用服务端当前时间；未来时间超过 60 秒视为不可信，钳制为当前时间，
 * 避免某台时钟错乱的设备永久压制其他设备的进度。
 */
export function sanitizeLocator(raw: unknown, bookId: string, now: Date = new Date()): ReadingLocator | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const segmentIndex = Number(r.segmentIndex);
  if (!Number.isFinite(segmentIndex) || segmentIndex < 0) return null;
  const offsetRaw = Number(r.offset ?? 0);
  const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? Math.floor(offsetRaw) : 0;
  const progressionRaw = Number(r.progression ?? 0);
  const progression = Number.isFinite(progressionRaw)
    ? Math.min(1, Math.max(0, progressionRaw))
    : 0;
  const nowMs = now.getTime();
  let updatedAt = now.toISOString();
  if (typeof r.updatedAt === 'string') {
    const ms = Date.parse(r.updatedAt);
    if (Number.isFinite(ms)) {
      updatedAt = new Date(Math.min(ms, nowMs + 60_000)).toISOString();
    }
  }
  return {
    bookId,
    segmentId: cleanString(r.segmentId, MAX_SEGMENT_ID_LEN),
    segmentIndex: Math.floor(segmentIndex),
    offset,
    progression,
    chapterId: cleanString(r.chapterId, MAX_CHAPTER_ID_LEN),
    updatedAt,
    deviceId: cleanString(r.deviceId, MAX_DEVICE_ID_LEN) || 'unknown-device',
  };
}

export function locatorTimeMs(loc: ReadingLocator | null | undefined): number {
  if (!loc) return NaN;
  const ms = Date.parse(loc.updatedAt || '');
  return Number.isFinite(ms) ? ms : NaN;
}

/**
 * last-write-wins 比较：incoming 的 updatedAt 严格晚于 existing 才算更新。
 * 时间相等或任一不可解析时保留 existing（稳定、不抖动）；existing 缺失时 incoming 胜。
 */
export function isLocatorNewer(
  incoming: ReadingLocator | null | undefined,
  existing: ReadingLocator | null | undefined
): boolean {
  if (!incoming) return false;
  if (!existing) return true;
  const inMs = locatorTimeMs(incoming);
  const exMs = locatorTimeMs(existing);
  if (!Number.isFinite(inMs)) return false;
  if (!Number.isFinite(exMs)) return true;
  return inMs > exMs;
}

/** 合并两份 Locator，返回胜者（不修改入参）。 */
export function mergeLocator(
  existing: ReadingLocator | null | undefined,
  incoming: ReadingLocator | null | undefined
): ReadingLocator | null {
  if (!incoming) return existing ?? null;
  if (!existing) return incoming;
  return isLocatorNewer(incoming, existing) ? incoming : existing;
}

/**
 * 由旧进度字段推导 Locator（老数据/旧客户端兜底）：
 * 优先 lastReadSegmentIndex；只有 progress 百分比时无法定位到 segment，返回 null，
 * 由前端继续走旧的章节/页码恢复路径。
 */
export function locatorFromLegacy(item: {
  bookId: string;
  lastReadSegmentIndex?: number;
  lastReadChapterId?: string;
  progress?: number;
  updatedAt?: string;
} | null | undefined): ReadingLocator | null {
  if (!item || typeof item.lastReadSegmentIndex !== 'number' || !Number.isFinite(item.lastReadSegmentIndex)) {
    return null;
  }
  const updatedAt =
    typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt))
      ? item.updatedAt
      : new Date(0).toISOString();
  return {
    bookId: item.bookId,
    segmentIndex: Math.max(0, Math.floor(item.lastReadSegmentIndex)),
    offset: 0,
    progression:
      typeof item.progress === 'number' && Number.isFinite(item.progress)
        ? Math.min(1, Math.max(0, item.progress / 100))
        : 0,
    chapterId: item.lastReadChapterId,
    updatedAt,
    deviceId: 'legacy',
  };
}
