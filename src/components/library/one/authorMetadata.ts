/**
 * Conservative author display normalization for ONE Library.
 *
 * Only names with a verified canonical mapping are rewritten. Unknown
 * "Surname, Given" strings remain untouched rather than guessing a Chinese
 * transliteration or changing the author's identity.
 */

const VERIFIED_AUTHOR_ALIASES: Record<string, string> = {
  'zeng, pu': '曾朴',
  'pu zeng': '曾朴',
};

export function normalizeLibraryAuthor(rawAuthor?: string | null): string {
  const author = String(rawAuthor || '').replace(/\s+/g, ' ').trim();
  if (!author) return '';
  const key = author.toLocaleLowerCase().replace(/[，、]/g, ',').replace(/\s*,\s*/g, ', ');
  return VERIFIED_AUTHOR_ALIASES[key] || VERIFIED_AUTHOR_ALIASES[author.toLocaleLowerCase()] || author;
}
