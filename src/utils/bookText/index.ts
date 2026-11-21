/**
 * Unified book text pipeline helpers:
 * bytes → encoding detection → cleaning (artifact-only, counted) → quality report.
 * The resulting record is stored on the book so every text change stays traceable.
 */
import { BOOK_TEXT_CLEANER_VERSION, cleanBookTextWithReport, type BookTextCleanOptions } from '../bookTextCleaner.ts';
import { decodeBookTextBytes, type DecodedBookText } from './encoding.ts';
import { assessBookTextQuality } from './quality.ts';
import type { BookTextProcessingRecord } from '../../types/index.ts';

export * from './encoding.ts';
export * from './quality.ts';

export function buildTextProcessingRecord(input: {
  sourceFormat: BookTextProcessingRecord['sourceFormat'];
  text: string;
  decoded?: Pick<DecodedBookText, 'encoding' | 'confidence' | 'method' | 'replacementCount'> | null;
  cleanOperations?: BookTextProcessingRecord['cleanOperations'];
  originalFile?: BookTextProcessingRecord['originalFile'];
}): BookTextProcessingRecord {
  return {
    pipelineVersion: BOOK_TEXT_CLEANER_VERSION,
    processedAt: new Date().toISOString(),
    sourceFormat: input.sourceFormat,
    ...(input.decoded
      ? {
          encoding: input.decoded.encoding,
          encodingConfidence: Math.round(input.decoded.confidence * 100) / 100,
          encodingMethod: input.decoded.method,
          decodeReplacementCount: input.decoded.replacementCount,
        }
      : {}),
    cleanOperations: input.cleanOperations || [],
    ...(input.originalFile ? { originalFile: input.originalFile } : {}),
    quality: assessBookTextQuality(input.text),
  };
}

/** Decode raw bytes and clean them, returning text plus the traceable processing record. */
export function processBookTextBytes(
  bytes: ArrayBuffer | ArrayBufferView,
  options: {
    sourceFormat: BookTextProcessingRecord['sourceFormat'];
    declaredCharset?: string | null;
    clean?: BookTextCleanOptions;
    originalFile?: BookTextProcessingRecord['originalFile'];
  }
): { text: string; decoded: DecodedBookText; record: BookTextProcessingRecord } {
  const decoded = decodeBookTextBytes(bytes, { declaredCharset: options.declaredCharset });
  const cleaned = cleanBookTextWithReport(decoded.text, { preserveBlankLines: true, ...options.clean });
  const record = buildTextProcessingRecord({
    sourceFormat: options.sourceFormat,
    text: cleaned.text,
    decoded,
    cleanOperations: cleaned.operations,
    originalFile: options.originalFile,
  });
  return { text: cleaned.text, decoded, record };
}

/** Merge cleaner operation counts from several chapters into one list. */
export function mergeCleanOperations(
  lists: Array<BookTextProcessingRecord['cleanOperations'] | undefined>
): BookTextProcessingRecord['cleanOperations'] {
  const totals = new Map<string, number>();
  for (const list of lists) for (const item of list || []) totals.set(item.op, (totals.get(item.op) || 0) + item.count);
  return Array.from(totals.entries()).map(([op, count]) => ({ op: op as any, count }));
}
