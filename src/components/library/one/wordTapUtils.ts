export interface InteractiveToken {
  text: string;
  isWord: boolean;
}

// Matches Arabic words (including diacritics/tashkeel & tatweel), Latin/European words (with internal ' or -),
// Cyrillic, Greek, Hebrew, or CJK runs (grouped cleanly so individual words/compounds are tappable).
const WORD_TOKEN_REGEX =
  /([\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+|[A-Za-z\u00C0-\u024F\u0400-\u04FF\u0370-\u03FF]+(?:['’-][A-Za-z\u00C0-\u024F\u0400-\u04FF\u0370-\u03FF]+)*|[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]{1,4})/g;

const WORD_CHAR_REGEX =
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF A-Za-z\u00C0-\u024F\u0400-\u04FF\u0370-\u03FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF'-]/;

const SINGLE_WORD_CHAR_REGEX =
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF A-Za-z\u00C0-\u024F\u0400-\u04FF\u0370-\u03FF'-]/;

const CJK_CHAR_REGEX = /[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/;

/**
 * Split any line or paragraph into clickable word tokens while keeping
 * exact original spacing and punctuation untouched.
 */
export function tokenizeInteractiveWords(input: string): InteractiveToken[] {
  if (!input) return [];
  const tokens: InteractiveToken[] = [];
  let lastIndex = 0;
  WORD_TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WORD_TOKEN_REGEX.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ text: input.slice(lastIndex, match.index), isWord: false });
    }
    const word = match[0];
    // Treat 1-char Latin punctuation-like noise carefully, allow single CJK or >=2 char words
    const isMeaningful = CJK_CHAR_REGEX.test(word) ? word.length >= 1 : word.length >= 2;
    tokens.push({ text: word, isWord: isMeaningful });
    lastIndex = match.index + word.length;
  }
  if (lastIndex < input.length) {
    tokens.push({ text: input.slice(lastIndex), isWord: false });
  }
  return tokens;
}

/**
 * Clean a tapped word by stripping outer punctuation while preserving Arabic harakat.
 */
export function cleanTappedWord(raw: string): string {
  return raw
    .trim()
    .replace(/^[\s"'“”‘’()[\]{}<>.,;:!?،؛؟—–\-•·«»「」『』《》【】]+/, '')
    .replace(/[\s"'“”‘’()[\]{}<>.,;:!?،؛؟—–\-•·«»「」『』《》【】]+$/, '')
    .slice(0, 80);
}

/**
 * Extract the surrounding sentence (~160-280 chars) around a tapped word
 * so dictionary lookup and AI deep-dive understand the exact context.
 */
export function extractContextSentence(fullText: string, word: string): string {
  const cleanFull = (fullText || '').replace(/\s+/g, ' ').trim();
  const target = cleanTappedWord(word);
  if (!cleanFull) return target;
  if (!target) return cleanFull.slice(0, 260);

  const lowerFull = cleanFull.toLowerCase();
  const idx = lowerFull.indexOf(target.toLowerCase());
  if (idx < 0) return cleanFull.slice(0, 260);

  const sentenceBreak = /[.!?。！？؛\n]/;
  let start = idx;
  let steps = 0;
  while (start > 0 && steps < 140) {
    if (sentenceBreak.test(cleanFull[start - 1])) break;
    start -= 1;
    steps += 1;
  }

  let end = idx + target.length;
  steps = 0;
  while (end < cleanFull.length && steps < 180) {
    if (sentenceBreak.test(cleanFull[end])) {
      end += 1;
      break;
    }
    end += 1;
    steps += 1;
  }

  return cleanFull.slice(start, end).trim() || cleanFull.slice(Math.max(0, idx - 80), idx + 140).trim();
}

/**
 * Detect the exact word tapped at (clientX, clientY) inside reflowable prose
 * using browser caret hit-testing — zero extra DOM nodes required!
 */
export function extractWordAtPoint(
  clientX: number,
  clientY: number
): { word: string; contextSentence: string } | null {
  if (typeof document === 'undefined') return null;

  let node: Node | null = null;
  let offset = 0;

  const docAny = document as any;
  if (typeof docAny.caretPositionFromPoint === 'function') {
    const pos = docAny.caretPositionFromPoint(clientX, clientY);
    if (pos?.offsetNode) {
      node = pos.offsetNode;
      offset = pos.offset || 0;
    }
  } else if (typeof docAny.caretRangeFromPoint === 'function') {
    const range = docAny.caretRangeFromPoint(clientX, clientY);
    if (range?.startContainer) {
      node = range.startContainer;
      offset = range.startOffset || 0;
    }
  }

  if (!node || node.nodeType !== Node.TEXT_NODE) return null;
  const text = node.textContent || '';
  if (!text.trim()) return null;

  const safeOffset = Math.min(Math.max(0, offset), Math.max(0, text.length - 1));
  const ch = text[safeOffset];
  if (!ch || !WORD_CHAR_REGEX.test(ch) || /\s/.test(ch)) {
    // Also check 1 char to the left (clicking right edge of a word)
    const prevCh = safeOffset > 0 ? text[safeOffset - 1] : '';
    if (!prevCh || !WORD_CHAR_REGEX.test(prevCh) || /\s/.test(prevCh)) return null;
    offset = safeOffset - 1;
  } else {
    offset = safeOffset;
  }

  let word = '';
  if (CJK_CHAR_REGEX.test(text[offset])) {
    // Grab a compact 2-character CJK word/phrase around tap
    const start = Math.max(0, offset);
    let end = Math.min(text.length, start + 2);
    while (end > start + 1 && !CJK_CHAR_REGEX.test(text[end - 1])) end -= 1;
    word = text.slice(start, end);
  } else {
    let start = offset;
    let end = offset;
    while (start > 0 && SINGLE_WORD_CHAR_REGEX.test(text[start - 1]) && !/\s/.test(text[start - 1])) {
      start -= 1;
    }
    while (end < text.length && SINGLE_WORD_CHAR_REGEX.test(text[end]) && !/\s/.test(text[end])) {
      end += 1;
    }
    word = cleanTappedWord(text.slice(start, end));
  }

  if (!word || (!CJK_CHAR_REGEX.test(word) && word.length < 2)) return null;
  const paragraphText = node.parentElement?.textContent || text;
  const contextSentence = extractContextSentence(paragraphText, word);
  return { word, contextSentence };
}
