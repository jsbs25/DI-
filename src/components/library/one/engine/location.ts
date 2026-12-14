import type { BookShelfItem, ReadingLocator } from '../../../../types/index.ts';
import type { ReaderFormat, ReaderLocationRecord, ReaderLocator } from './types.ts';

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  return normalized ? normalized : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nonNegativeInteger(value: unknown): number | null {
  const number = finiteNumber(value);
  return number !== null && Number.isInteger(number) && number >= 0 ? number : null;
}

function positiveInteger(value: unknown): number | null {
  const number = finiteNumber(value);
  return number !== null && Number.isInteger(number) && number > 0 ? number : null;
}

export function clampProgression(value: unknown, fallback = 0): number {
  const number = finiteNumber(value);
  const safeFallback = finiteNumber(fallback);
  const resolved = number === null ? (safeFallback ?? 0) : number;
  return Math.min(1, Math.max(0, resolved));
}

function normalizeIsoDate(value: unknown): string | null {
  const raw = nonEmptyString(value);
  if (!raw || !Number.isFinite(Date.parse(raw))) return null;
  return new Date(raw).toISOString();
}

/**
 * Validates and canonicalizes a persisted location at an untrusted-data boundary.
 * Invalid or mismatched positions return null instead of sending a renderer to a bad location.
 */
export function normalizeReaderLocationRecord(
  input: unknown,
  expectedBookId?: string
): ReaderLocationRecord | null {
  if (!isRecord(input) || input.schemaVersion !== 1) return null;

  const bookId = nonEmptyString(input.bookId);
  const updatedAt = normalizeIsoDate(input.updatedAt);
  const format = input.format;
  if (!bookId || !updatedAt || (expectedBookId && bookId !== expectedBookId)) return null;
  if (format !== 'epub' && format !== 'pdf' && format !== 'text') return null;
  if (!isRecord(input.locator)) return null;

  const raw = input.locator;
  const progression = clampProgression(raw.progression);
  let locator: ReaderLocator;

  if (raw.type === 'segment') {
    const segmentId = nonEmptyString(raw.segmentId) || undefined;
    const parsedSegmentIndex = raw.segmentIndex === undefined ? undefined : nonNegativeInteger(raw.segmentIndex);
    if (raw.segmentIndex !== undefined && parsedSegmentIndex === null) return null;
    const segmentIndex: number | undefined = parsedSegmentIndex ?? undefined;
    const chapterId = nonEmptyString(raw.chapterId) || undefined;
    const offset = raw.offset === undefined ? 0 : nonNegativeInteger(raw.offset);
    const rawScrollRatio = raw.scrollRatio === undefined ? undefined : finiteNumber(raw.scrollRatio);

    if (
      (!segmentId && segmentIndex === undefined) ||
      offset === null ||
      rawScrollRatio === null
    ) return null;

    const scrollRatio = rawScrollRatio === undefined ? undefined : clampProgression(rawScrollRatio);
    locator = {
      type: 'segment',
      progression,
      chapterId,
      segmentId,
      segmentIndex,
      offset,
      scrollRatio,
    };
  } else if (raw.type === 'epub-cfi') {
    const cfi = nonEmptyString(raw.cfi);
    const href = nonEmptyString(raw.href) || undefined;
    if (!cfi || cfi.length > 8192 || format !== 'epub') return null;
    locator = { type: 'epub-cfi', cfi, href, progression };
  } else if (raw.type === 'pdf-page') {
    const page = positiveInteger(raw.page);
    const parsedPageCount = raw.pageCount === undefined ? undefined : positiveInteger(raw.pageCount);
    const rawPageOffset = raw.pageOffset === undefined ? undefined : finiteNumber(raw.pageOffset);

    if (parsedPageCount === null || rawPageOffset === null) return null;
    const pageCount = parsedPageCount;
    const pageOffset = rawPageOffset === undefined ? undefined : clampProgression(rawPageOffset);

    if (
      page === null ||
      (pageCount !== undefined && page > pageCount) ||
      format !== 'pdf'
    ) return null;

    locator = { type: 'pdf-page', page, pageCount, pageOffset, progression };
  } else {
    return null;
  }

  return {
    schemaVersion: 1,
    bookId,
    format,
    locator,
    updatedAt,
    deviceId: nonEmptyString(input.deviceId) || undefined,
  };
}

/** Creates a validated, versioned location at a renderer event boundary. */
export function createReaderLocationRecord(
  bookId: string,
  format: ReaderFormat,
  locator: ReaderLocator,
  updatedAt = new Date().toISOString(),
  deviceId?: string
): ReaderLocationRecord | null {
  return normalizeReaderLocationRecord({
    schemaVersion: 1,
    bookId,
    format,
    locator,
    updatedAt,
    deviceId,
  }, bookId);
}

export type LegacyReadingShelfFields = Pick<
  BookShelfItem,
  | 'bookId'
  | 'progress'
  | 'locator'
  | 'lastReadChapterId'
  | 'lastReadPage'
  | 'totalPages'
  | 'lastReadScrollRatio'
  | 'lastReadSegmentIndex'
  | 'lastReadEpubCfi'
  | 'readerLocation'
  | 'savedAt'
  | 'updatedAt'
>;

/** Reads legacy shelf fields without mutating them. */
export function fromLegacyShelfProgress(
  bookId: string,
  format: ReaderFormat,
  shelf: LegacyReadingShelfFields
): ReaderLocationRecord | null {
  const timestamp =
    normalizeIsoDate(shelf.updatedAt) ||
    normalizeIsoDate(shelf.savedAt) ||
    '1970-01-01T00:00:00.000Z';
  const progression = clampProgression((finiteNumber(shelf.progress) ?? 0) / 100);

  const canonical = normalizeReaderLocationRecord(shelf.readerLocation, bookId);
  if (canonical && canonical.format === format) return canonical;

  if (format === 'epub') {
    const cfi = nonEmptyString(shelf.lastReadEpubCfi);
    if (cfi) {
      return normalizeReaderLocationRecord({
        schemaVersion: 1,
        bookId,
        format,
        updatedAt: timestamp,
        locator: { type: 'epub-cfi', cfi, progression },
      }, bookId);
    }
  }

  if (format === 'pdf') {
    const page = positiveInteger(shelf.lastReadPage);
    const pageCount = positiveInteger(shelf.totalPages) ?? undefined;
    if (page !== null) {
      const derivedProgress = pageCount && pageCount > 1 ? (page - 1) / (pageCount - 1) : progression;
      const normalizedPage = pageCount && page > pageCount ? pageCount : page;
      return normalizeReaderLocationRecord({
        schemaVersion: 1,
        bookId,
        format,
        updatedAt: timestamp,
        locator: {
          type: 'pdf-page',
          page: normalizedPage,
          pageCount,
          progression: derivedProgress,
        },
      }, bookId);
    }
  }

  const legacyLocator: ReadingLocator | undefined = shelf.locator;
  const segmentIndex = nonNegativeInteger(legacyLocator?.segmentIndex) ??
    nonNegativeInteger(shelf.lastReadSegmentIndex) ??
    undefined;
  const segmentId = nonEmptyString(legacyLocator?.segmentId) || undefined;
  const chapterId = nonEmptyString(legacyLocator?.chapterId) ||
    nonEmptyString(shelf.lastReadChapterId) ||
    undefined;
  const offset = nonNegativeInteger(legacyLocator?.offset) ?? 0;
  const scrollRatio = finiteNumber(shelf.lastReadScrollRatio);

  if (segmentId || segmentIndex !== undefined || scrollRatio !== null) {
    return normalizeReaderLocationRecord({
      schemaVersion: 1,
      bookId,
      format,
      updatedAt: timestamp,
      deviceId: nonEmptyString(legacyLocator?.deviceId) || undefined,
      locator: {
        type: 'segment',
        chapterId,
        segmentId,
        segmentIndex,
        offset,
        scrollRatio: scrollRatio === null ? undefined : scrollRatio,
        progression: legacyLocator ? clampProgression(legacyLocator.progression) : progression,
      },
    }, bookId);
  }

  return null;
}

export type LegacyReadingProgressPatch = Partial<
  Pick<
    BookShelfItem,
    | 'locator'
    | 'lastReadChapterId'
    | 'lastReadPage'
    | 'totalPages'
    | 'lastReadScrollRatio'
    | 'lastReadSegmentIndex'
    | 'lastReadEpubCfi'
  >
>;

/** Produces additive legacy fields for old clients and existing server endpoints. */
export function toLegacyShelfProgressPatch(
  record: ReaderLocationRecord,
  deviceId: string
): LegacyReadingProgressPatch {
  const locator = record.locator;

  if (locator.type === 'epub-cfi') {
    return { lastReadEpubCfi: locator.cfi };
  }

  if (locator.type === 'pdf-page') {
    return {
      lastReadPage: locator.page,
      totalPages: locator.pageCount,
    };
  }

  const patch: LegacyReadingProgressPatch = {
    lastReadChapterId: locator.chapterId,
    lastReadSegmentIndex: locator.segmentIndex,
    lastReadScrollRatio: locator.scrollRatio,
  };

  if (locator.segmentIndex !== undefined) {
    patch.locator = {
      bookId: record.bookId,
      segmentId: locator.segmentId,
      segmentIndex: locator.segmentIndex,
      offset: locator.offset,
      progression: locator.progression,
      chapterId: locator.chapterId,
      updatedAt: record.updatedAt,
      deviceId,
    } satisfies ReadingLocator;
  }

  return patch;
}
