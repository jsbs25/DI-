import type { BookReadingLocation, BookReadingPosition } from '../../src/types/index.ts';

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function text(value: unknown, max = 8192): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  return normalized && normalized.length <= max ? normalized : undefined;
}

function integer(value: unknown, min = 0): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min
    ? value
    : undefined;
}

function ratio(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : undefined;
}

export function sanitizeBookReadingPosition(
  value: unknown,
  format?: BookReadingLocation['format']
): BookReadingPosition | null {
  const input = record(value);
  if (!input) return null;
  const progression = ratio(input.progression);
  if (progression === undefined) return null;

  if (input.type === 'segment') {
    const segmentId = text(input.segmentId, 256);
    const segmentIndex = input.segmentIndex === undefined ? undefined : integer(input.segmentIndex);
    const chapterId = text(input.chapterId, 256);
    const offset = input.offset === undefined ? 0 : integer(input.offset);
    const scrollRatio = input.scrollRatio === undefined ? undefined : ratio(input.scrollRatio);
    if (
      (!segmentId && segmentIndex === undefined) ||
      (input.segmentIndex !== undefined && segmentIndex === undefined) ||
      offset === undefined ||
      (input.scrollRatio !== undefined && scrollRatio === undefined)
    ) return null;
    return {
      type: 'segment',
      progression,
      ...(chapterId ? { chapterId } : {}),
      ...(segmentId ? { segmentId } : {}),
      ...(segmentIndex !== undefined ? { segmentIndex } : {}),
      offset,
      ...(scrollRatio !== undefined ? { scrollRatio } : {}),
    };
  }

  if (input.type === 'epub-cfi') {
    if (format && format !== 'epub') return null;
    const cfi = text(input.cfi, 8192);
    const href = text(input.href, 2048);
    if (!cfi || !cfi.startsWith('epubcfi(') || !cfi.endsWith(')')) return null;
    return { type: 'epub-cfi', cfi, progression, ...(href ? { href } : {}) };
  }

  if (input.type === 'pdf-page') {
    if (format && format !== 'pdf') return null;
    const page = integer(input.page, 1);
    const pageCount = input.pageCount === undefined ? undefined : integer(input.pageCount, 1);
    const pageOffset = input.pageOffset === undefined ? undefined : ratio(input.pageOffset);
    if (
      page === undefined ||
      (input.pageCount !== undefined && pageCount === undefined) ||
      (pageCount !== undefined && page > pageCount) ||
      (input.pageOffset !== undefined && pageOffset === undefined)
    ) return null;
    return {
      type: 'pdf-page',
      page,
      progression,
      ...(pageCount !== undefined ? { pageCount } : {}),
      ...(pageOffset !== undefined ? { pageOffset } : {}),
    };
  }

  return null;
}

export function sanitizeBookReadingLocation(
  value: unknown,
  expectedBookId: string
): BookReadingLocation | null {
  const input = record(value);
  if (!input || input.schemaVersion !== 1) return null;
  const bookId = text(input.bookId, 256);
  const updatedAt = text(input.updatedAt, 80);
  const format = input.format;
  if (
    !bookId ||
    bookId !== expectedBookId ||
    !updatedAt ||
    !Number.isFinite(Date.parse(updatedAt)) ||
    (format !== 'epub' && format !== 'pdf' && format !== 'text')
  ) return null;
  const locator = sanitizeBookReadingPosition(input.locator, format);
  if (!locator) return null;
  const deviceId = text(input.deviceId, 128);
  return {
    schemaVersion: 1,
    bookId,
    format,
    locator,
    updatedAt: new Date(updatedAt).toISOString(),
    ...(deviceId ? { deviceId } : {}),
  };
}

/** Last-write-wins merge that never discards an existing good record for invalid input. */
export function mergeBookReadingLocation(
  existing: BookReadingLocation | undefined,
  incoming: BookReadingLocation
): BookReadingLocation {
  if (!existing) return incoming;
  const existingTime = Date.parse(existing.updatedAt);
  const incomingTime = Date.parse(incoming.updatedAt);
  if (!Number.isFinite(existingTime)) return incoming;
  return Number.isFinite(incomingTime) && incomingTime >= existingTime ? incoming : existing;
}

export function sanitizeQuoteContext(value: unknown): BookAnnotationQuoteContext | undefined {
  const input = record(value);
  if (!input) return undefined;
  const exact = text(input.exact, 4000);
  if (!exact) return undefined;
  const prefix = text(input.prefix, 64);
  const suffix = text(input.suffix, 64);
  return { exact, ...(prefix ? { prefix } : {}), ...(suffix ? { suffix } : {}) };
}

export interface BookAnnotationQuoteContext {
  exact: string;
  prefix?: string;
  suffix?: string;
}
