/**
 * Shared text cleaner for all imported books (PDF, TXT, Markdown, Wikisource, Gutenberg, Archive).
 *
 * Fidelity rule: the cleaner only removes extraction/markup artifacts that are never part of
 * the author's text (NUL/control bytes, PDF `(cid:N)` glyph ids, Markdown/wiki markup, a
 * leading BOM, redundant whitespace). Digits, superscripts, citation markers, symbols,
 * emoji, punctuation runs, bidi marks and U+FFFD are preserved; problems are reported by
 * `assessBookTextQuality` instead of being silently deleted. Every applied operation is
 * counted so changes stay traceable.
 */

export const BOOK_TEXT_CLEANER_VERSION = 2;

export type BookTextCleanOperation =
  | 'normalize_newlines'
  | 'strip_bom'
  | 'strip_control_chars'
  | 'strip_cid_tokens'
  | 'strip_markdown_markup'
  | 'strip_wiki_markers'
  | 'collapse_whitespace'
  | 'collapse_blank_lines';

export interface BookTextCleanResult {
  text: string;
  operations: { op: BookTextCleanOperation; count: number }[];
}

export interface BookTextCleanOptions {
  preserveBlankLines?: boolean;
  /** Strip Markdown/wiki markup (default true; disable for raw PDF text). */
  stripMarkup?: boolean;
}

export function cleanBookTextWithReport(raw: string, options?: BookTextCleanOptions): BookTextCleanResult {
  const counts = new Map<BookTextCleanOperation, number>();
  if (!raw) return { text: '', operations: [] };
  const preserveBlankLines = options?.preserveBlankLines !== false;
  const stripMarkup = options?.stripMarkup !== false;

  const apply = (input: string, op: BookTextCleanOperation, re: RegExp, replacement: string | ((...args: any[]) => string)) => {
    let n = 0;
    const out = input.replace(re, (...args: any[]) => {
      n += 1;
      return typeof replacement === 'function' ? replacement(...args) : replacement.replace(/\$(\d)/g, (_m, d) => args[Number(d)] ?? '');
    });
    if (n) counts.set(op, (counts.get(op) || 0) + n);
    return out;
  };

  let text = String(raw);
  text = apply(text, 'normalize_newlines', /\r\n?/g, '\n');
  text = apply(text, 'strip_bom', /^\uFEFF/, '');
  text = apply(text, 'strip_control_chars', /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  // Unmapped PDF glyph ids: keep the word boundary (counted in operations for traceability).
  text = apply(text, 'strip_cid_tokens', /\(cid:\d+\)/gi, ' ');

  if (stripMarkup) {
    text = apply(text, 'strip_markdown_markup', /\{\{[^}\n]*\}\}/g, '');
    text = apply(text, 'strip_markdown_markup', /!\[([^\]\n]*)\]\([^)\s]+\)/g, '$1');
    text = apply(text, 'strip_markdown_markup', /\[([^\]\n]+)\]\((?:https?:\/\/|\/|#|\.\/)[^)\s]*\)/g, '$1');
    text = apply(text, 'strip_markdown_markup', /\*\*\*([^*\n]+)\*\*\*/g, '$1');
    text = apply(text, 'strip_markdown_markup', /\*\*([^*\n]+)\*\*/g, '$1');
    text = apply(text, 'strip_markdown_markup', /__([^_\n]+)__/g, '$1');
    text = apply(text, 'strip_markdown_markup', /^[ \t]{0,3}#{1,6}[ \t]+/gm, '');
    text = apply(text, 'strip_markdown_markup', /^[ \t]{0,3}>[ \t]?/gm, '');
    text = apply(text, 'strip_wiki_markers', /\[(?:edit|编辑|تعديل|citation needed)\]/gi, '');
  }

  const lines = text.split('\n');
  const out: string[] = [];
  let whitespaceChanges = 0;
  for (const rawLine of lines) {
    const line = rawLine.replace(/[ \t]+$/g, '').replace(/^[ \t]+/g, '').replace(/[ \t]{2,}/g, ' ');
    if (line !== rawLine) whitespaceChanges += 1;
    if (!line && !preserveBlankLines) continue;
    out.push(line);
  }
  if (whitespaceChanges) counts.set('collapse_whitespace', whitespaceChanges);

  let joined = out.join('\n');
  joined = apply(joined, 'collapse_blank_lines', /\n{3,}/g, '\n\n');

  return {
    text: joined.trim(),
    operations: Array.from(counts.entries()).map(([op, count]) => ({ op, count })),
  };
}

export function sanitizeImportedBookText(raw: string, options?: BookTextCleanOptions): string {
  return cleanBookTextWithReport(raw, options).text;
}

export function sanitizeImportedChapterTitle(rawTitle: string, fallback: string): string {
  let cleaned = sanitizeImportedBookText(rawTitle || '', { preserveBlankLines: false })
    .replace(/\s+/g, ' ')
    .trim();
  // Table-of-contents entries often carry dot leaders and the target page number.
  cleaned = cleaned.replace(/\s*(?:\.{3,}|·{3,}|…{2,}|_{3,})\s*[\d٠-٩ivxlcdmIVXLCDM]{1,5}\s*$/, '').trim();
  return cleaned || fallback;
}
