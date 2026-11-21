/**
 * Byte-level text encoding detection for imported books (TXT / Markdown / fetched plain text).
 * Decoding is never lossy-silent: the result reports the chosen encoding, confidence and
 * how many U+FFFD replacement characters the decoder had to insert.
 */

export type BookTextEncoding =
  | 'utf-8'
  | 'utf-16le'
  | 'utf-16be'
  | 'gb18030'
  | 'big5'
  | 'shift_jis'
  | 'windows-1256'
  | 'windows-1252';

export interface DecodedBookText {
  text: string;
  encoding: BookTextEncoding;
  /** 0..1 — 1 means unambiguous (BOM or strict UTF-8 validation). */
  confidence: number;
  hadBom: boolean;
  replacementCount: number;
  method: 'bom' | 'utf8-strict' | 'utf16-heuristic' | 'declared' | 'heuristic' | 'fallback';
}

const DECLARED_ALIASES: Record<string, BookTextEncoding> = {
  'utf-8': 'utf-8',
  utf8: 'utf-8',
  'utf-16': 'utf-16le',
  'utf-16le': 'utf-16le',
  'utf-16be': 'utf-16be',
  gb2312: 'gb18030',
  gbk: 'gb18030',
  gb18030: 'gb18030',
  'x-gbk': 'gb18030',
  big5: 'big5',
  'big5-hkscs': 'big5',
  shift_jis: 'shift_jis',
  'shift-jis': 'shift_jis',
  sjis: 'shift_jis',
  'windows-1256': 'windows-1256',
  cp1256: 'windows-1256',
  'iso-8859-6': 'windows-1256',
  'windows-1252': 'windows-1252',
  'iso-8859-1': 'windows-1252',
  latin1: 'windows-1252',
  'us-ascii': 'utf-8',
  ascii: 'utf-8',
};

export function normalizeDeclaredCharset(raw: string | null | undefined): BookTextEncoding | null {
  if (!raw) return null;
  const m = String(raw).match(/charset\s*=\s*["']?([\w.:-]+)/i);
  const name = (m ? m[1] : String(raw)).trim().toLowerCase();
  return DECLARED_ALIASES[name] || null;
}

function toBytes(input: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (input instanceof Uint8Array) return input;
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return new Uint8Array(input);
}

function tryDecode(bytes: Uint8Array, encoding: string, fatal: boolean): string | null {
  try {
    return new TextDecoder(encoding, { fatal }).decode(bytes);
  } catch {
    return null;
  }
}

function countReplacement(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 0xfffd) n += 1;
  return n;
}

function build(
  bytes: Uint8Array,
  encoding: BookTextEncoding,
  confidence: number,
  method: DecodedBookText['method'],
  hadBom = false
): DecodedBookText {
  const body = hadBom ? bytes.subarray(encoding === 'utf-8' ? 3 : 2) : bytes;
  const text = tryDecode(body, encoding, false) ?? '';
  return { text, encoding, confidence, hadBom, replacementCount: countReplacement(text), method };
}

/** Share of non-ASCII characters that are Arabic-block characters when decoded as CP1256. */
function cp1256ArabicRatio(bytes: Uint8Array): number {
  const text = tryDecode(bytes, 'windows-1256', false);
  if (!text) return 0;
  let nonAscii = 0;
  let arabic = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) continue;
    nonAscii += 1;
    if (cp >= 0x0600 && cp <= 0x06ff) arabic += 1;
  }
  return nonAscii ? arabic / nonAscii : 0;
}

/** Share of double-byte pairs lying entirely in the GB2312 block (lead A1–F7, trail A1–FE). */
function gb2312PairRatio(bytes: Uint8Array): number {
  let pairs = 0;
  let inBlock = 0;
  for (let i = 0; i < bytes.length - 1; i += 1) {
    const b = bytes[i];
    if (b < 0x81) continue;
    const t = bytes[i + 1];
    if (t >= 0x40 && t <= 0xfe) {
      pairs += 1;
      if (b >= 0xa1 && b <= 0xf7 && t >= 0xa1) inBlock += 1;
      i += 1;
    }
  }
  return pairs ? inBlock / pairs : 0;
}

// Very frequent hanzi (simplified + traditional forms) and kana, used to judge which legacy CJK
// decoding produced real prose rather than random rare characters.
const FREQUENT_CJK = new Set(
  Array.from(
    '的一是不了在人有我他这這个個们們中来來上大为為和国國地到以说說时時要就出会會可也你对對生能而子那得于於着著下自之年过過发發后後作里裡用道行所然家种種事成方多经經么麼去法学學如都同现現当當没沒动動面起看定天分还還进進好小部其些主样樣理心她本前开開但因只从從想实實日月水山书書长長问問间間见見两兩三十二四五文无無与與民王已者' +
      '、。，「」『』（）：；！？・ー々'
  )
);

function frequentCharRatio(text: string, encoding: 'gb18030' | 'big5' | 'shift_jis'): number {
  let nonAscii = 0;
  let frequent = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) continue;
    nonAscii += 1;
    const isKana = cp >= 0x3040 && cp <= 0x30ff;
    if (FREQUENT_CJK.has(ch) || (encoding === 'shift_jis' && isKana)) frequent += 1;
  }
  return nonAscii ? frequent / nonAscii : 0;
}

function looksUtf16(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const n = Math.min(bytes.length, 4096) & ~1;
  if (n < 8) return null;
  let evenZero = 0;
  let oddZero = 0;
  for (let i = 0; i < n; i += 2) {
    if (bytes[i] === 0) evenZero += 1;
    if (bytes[i + 1] === 0) oddZero += 1;
  }
  const half = n / 2;
  if (oddZero / half > 0.3 && evenZero / half < 0.05) return 'utf-16le';
  if (evenZero / half > 0.3 && oddZero / half < 0.05) return 'utf-16be';
  return null;
}

export function decodeBookTextBytes(
  input: ArrayBuffer | ArrayBufferView,
  options?: { declaredCharset?: string | null }
): DecodedBookText {
  const bytes = toBytes(input);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return build(bytes, 'utf-8', 1, 'bom', true);
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return build(bytes, 'utf-16le', 1, 'bom', true);
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return build(bytes, 'utf-16be', 1, 'bom', true);

  const utf16 = looksUtf16(bytes);
  if (utf16) return build(bytes, utf16, 0.85, 'utf16-heuristic');

  const strictUtf8 = tryDecode(bytes, 'utf-8', true);
  if (strictUtf8 !== null) {
    return { text: strictUtf8, encoding: 'utf-8', confidence: 1, hadBom: false, replacementCount: 0, method: 'utf8-strict' };
  }

  const declared = normalizeDeclaredCharset(options?.declaredCharset);
  if (declared && declared !== 'utf-8') {
    const strict = tryDecode(bytes, declared, true);
    if (strict !== null) return { text: strict, encoding: declared, confidence: 0.9, hadBom: false, replacementCount: 0, method: 'declared' };
  }

  const arabicRatio = cp1256ArabicRatio(bytes);
  if (arabicRatio >= 0.85) return build(bytes, 'windows-1256', Math.min(0.9, arabicRatio), 'heuristic');

  // GB18030 accepts almost any byte sequence, so compare candidates by how much real prose
  // (frequent hanzi / kana) each decoding yields instead of taking the first that decodes.
  const gbRatio = gb2312PairRatio(bytes);
  let best: { encoding: 'gb18030' | 'big5' | 'shift_jis'; score: number } | null = null;
  for (const candidate of ['gb18030', 'big5', 'shift_jis'] as const) {
    const decoded = tryDecode(bytes, candidate, true);
    if (decoded === null) continue;
    // Real GB2312 prose keeps every pair inside the GB2312 block even when its characters are rare;
    // Big5 (trail bytes 40–7E) and Shift_JIS (leads 81–9F) almost never do.
    const gbBonus = candidate === 'gb18030' ? (gbRatio >= 0.98 ? 0.3 : gbRatio * 0.05) : 0;
    const score = frequentCharRatio(decoded, candidate) + gbBonus;
    if (!best || score > best.score) best = { encoding: candidate, score };
  }
  if (best && best.score >= 0.15) return build(bytes, best.encoding, Math.min(0.9, 0.5 + best.score), 'heuristic');
  if (arabicRatio >= 0.6) return build(bytes, 'windows-1256', 0.45, 'heuristic');
  if (best) return build(bytes, best.encoding, 0.35, 'heuristic');

  // UTF-8 with a few corrupt bytes beats a Latin-1 guess only when the file clearly contains
  // valid multi-byte UTF-8 sequences; otherwise sparse accents (café) are Windows-1252.
  const lenientUtf8 = build(bytes, 'utf-8', 0.4, 'fallback');
  let validMultibyte = 0;
  for (const ch of lenientUtf8.text) if (ch.codePointAt(0)! >= 0x80 && ch !== '\uFFFD') validMultibyte += 1;
  if (
    lenientUtf8.replacementCount <= Math.max(2, lenientUtf8.text.length * 0.001) &&
    validMultibyte >= Math.max(1, lenientUtf8.replacementCount * 4)
  ) {
    return lenientUtf8;
  }
  return build(bytes, 'windows-1252', 0.3, 'fallback');
}
