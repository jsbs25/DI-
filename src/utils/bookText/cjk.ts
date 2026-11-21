/**
 * Some PDF generators (e.g. Chromium "print to PDF" with certain CJK fonts) map ordinary hanzi
 * glyphs to Kangxi Radical code points (U+2F00–U+2FD5), so "林毓生" is extracted as "林毓⽣".
 * Those code points never occur in running prose; fold them to the unified ideograph they are
 * canonically equivalent to under NFKC. No other character is touched.
 */
export function foldKangxiRadicals(text: string): string {
  if (!text) return '';
  return text.replace(/[\u2F00-\u2FD5]/g, (ch) => ch.normalize('NFKC'));
}

export function countKangxiRadicals(text: string): number {
  return (String(text || '').match(/[\u2F00-\u2FD5]/g) || []).length;
}
