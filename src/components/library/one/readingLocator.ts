/**
 * ONE 阅读器 · Locator 位置真源（前端，Round 2B P1-1）
 *
 * 打开书籍时优先按 Locator（segmentIndex 为锚点）恢复位置，
 * 旧的 lastReadSegmentIndex / 章节 / 页码进度保留兜底。
 * 保存进度时附带 Locator 供服务端 last-write-wins 同步（见 server/library/readingLocator.ts）。
 */
import type { BookShelfItem, ReadingLocator } from '../../../types/index.ts';

const DEVICE_ID_KEY = 'one-reader-device-id';

/** 本机匿名设备 id（仅用于 Locator 冲突诊断，不含个人信息）。 */
export function getReaderDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const id = `dev_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return 'unknown-device';
  }
}

export function buildLocator(input: {
  bookId: string;
  segmentIndex: number;
  segmentId?: string;
  chapterId?: string;
  offset?: number;
  totalSegments?: number;
  progressPercent?: number;
  updatedAt?: string;
}): ReadingLocator {
  const segmentIndex = Math.max(0, Math.floor(Number(input.segmentIndex) || 0));
  const total = Number(input.totalSegments) || 0;
  const progression =
    total > 0
      ? Math.min(1, Math.max(0, (Math.min(total - 1, segmentIndex) + 1) / total))
      : typeof input.progressPercent === 'number' && Number.isFinite(input.progressPercent)
        ? Math.min(1, Math.max(0, input.progressPercent / 100))
        : 0;
  return {
    bookId: input.bookId,
    segmentId: input.segmentId,
    segmentIndex,
    offset: Math.max(0, Math.floor(Number(input.offset) || 0)),
    progression,
    chapterId: input.chapterId,
    updatedAt: input.updatedAt || new Date().toISOString(),
    deviceId: getReaderDeviceId(),
  };
}

/**
 * 恢复位置时选用的 segment 序号：Locator 优先，其次旧 lastReadSegmentIndex，
 * 都没有返回 undefined（走旧的章节/百分比恢复路径）。
 * totalSegments 已知时把序号钳制到合法范围，避免书内容变化后越界。
 */
export function resolveResumeSegmentIndex(
  item: Pick<BookShelfItem, 'locator' | 'lastReadSegmentIndex'> | null | undefined,
  totalSegments?: number
): number | undefined {
  const fromLocator =
    item?.locator && Number.isFinite(item.locator.segmentIndex) && item.locator.segmentIndex >= 0
      ? Math.floor(item.locator.segmentIndex)
      : undefined;
  const fromLegacy =
    typeof item?.lastReadSegmentIndex === 'number' && Number.isFinite(item.lastReadSegmentIndex) && item.lastReadSegmentIndex >= 0
      ? Math.floor(item.lastReadSegmentIndex)
      : undefined;
  const picked = fromLocator ?? fromLegacy;
  if (picked === undefined) return undefined;
  if (typeof totalSegments === 'number' && totalSegments > 0) {
    return Math.min(picked, totalSegments - 1);
  }
  return picked;
}
