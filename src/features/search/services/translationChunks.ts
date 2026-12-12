/**
 * Split long extracted text into bounded translation requests without dropping text.
 * Prefer paragraph and sentence boundaries, then whitespace, and only hard-split
 * when a single unbroken token exceeds the request limit.
 */
export function splitTextIntoTranslationChunks(
  rawText: string,
  maxChars = 4500,
): string[] {
  const text = String(rawText ?? '').replace(/\r\n?/g, '\n').trim();
  if (!text) return [];
  if (!Number.isInteger(maxChars) || maxChars < 1) {
    throw new RangeError('maxChars must be a positive integer');
  }

  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maxChars) {
    const window = remaining.slice(0, maxChars);
    const minBoundary = Math.floor(maxChars * 0.55);
    const candidates = [
      window.lastIndexOf('\n\n') >= 0 ? window.lastIndexOf('\n\n') + 2 : -1,
      window.lastIndexOf('\n') >= 0 ? window.lastIndexOf('\n') + 1 : -1,
    ];

    const sentencePattern = /[.!?。！？؟؛][\s]+/g;
    let sentenceMatch: RegExpExecArray | null;
    let sentenceCut = -1;
    while ((sentenceMatch = sentencePattern.exec(window)) !== null) {
      sentenceCut = sentenceMatch.index + sentenceMatch[0].length;
    }
    candidates.push(sentenceCut, window.lastIndexOf(' ') + 1);

    const cutAt = candidates.find((candidate) => candidate >= minBoundary) ?? maxChars;
    chunks.push(remaining.slice(0, cutAt));
    remaining = remaining.slice(cutAt);
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}
