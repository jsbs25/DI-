import type { BookAnnotation, BookReadingPosition } from '../../../../types/index.ts';

export interface ReaderQuoteContext {
  exact: string;
  prefix?: string;
  suffix?: string;
}

export function createReaderQuoteContext(
  sourceText: string,
  selectedText: string,
  maxContext = 48
): ReaderQuoteContext | null {
  const source = String(sourceText || '');
  const exact = String(selectedText || '').trim();
  if (!source || !exact || exact.length > 4000) return null;
  const index = source.indexOf(exact);
  if (index < 0) return { exact };
  return {
    exact,
    prefix: source.slice(Math.max(0, index - maxContext), index),
    suffix: source.slice(index + exact.length, index + exact.length + maxContext),
  };
}

export function attachReaderAnchor(
  annotation: BookAnnotation,
  locator: BookReadingPosition,
  quoteContext?: ReaderQuoteContext | null
): BookAnnotation {
  return {
    ...annotation,
    readerLocation: locator,
    ...(quoteContext ? { quoteContext } : {}),
  };
}

/** Best-effort exact-quote re-anchoring after layout changes; never guesses on ambiguity. */
export function findQuoteReanchorOffset(
  sourceText: string,
  quote: ReaderQuoteContext
): number | null {
  const source = String(sourceText || '');
  if (!quote.exact) return null;
  const matches: number[] = [];
  let from = 0;
  while (matches.length < 3) {
    const index = source.indexOf(quote.exact, from);
    if (index < 0) break;
    const prefix = quote.prefix || '';
    const suffix = quote.suffix || '';
    const prefixOk = !prefix || source.slice(Math.max(0, index - prefix.length), index).endsWith(prefix);
    const suffixOk = !suffix || source.slice(index + quote.exact.length, index + quote.exact.length + suffix.length).startsWith(suffix);
    if (prefixOk && suffixOk) matches.push(index);
    from = index + Math.max(1, quote.exact.length);
  }
  return matches.length === 1 ? matches[0] : null;
}
