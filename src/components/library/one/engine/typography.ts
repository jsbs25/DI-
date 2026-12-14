export type ReadingScript = 'cjk' | 'arabic' | 'latin' | 'mixed' | 'unknown';

export interface ReadingTypographyProfile {
  script: ReadingScript;
  direction: 'ltr' | 'rtl' | 'auto';
  language?: string;
  lineHeight: number;
  textAlign: 'start' | 'justify';
  textIndent: string | 'none';
  textJustify?: 'inter-character' | 'inter-word';
  letterSpacing: string;
}

const CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/u;
const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/u;
const LATIN_RE = /[A-Za-z\u00C0-\u024F]/u;

export function detectReadingScript(text: string): ReadingScript {
  const value = String(text || '');
  const cjk = CJK_RE.test(value);
  const arabic = ARABIC_RE.test(value);
  const latin = LATIN_RE.test(value);
  const scripts = Number(cjk) + Number(arabic) + Number(latin);
  if (scripts > 1) return 'mixed';
  if (cjk) return 'cjk';
  if (arabic) return 'arabic';
  if (latin) return 'latin';
  return 'unknown';
}

export function normalizeReadingLanguage(language?: string): string | undefined {
  const value = String(language || '').trim().toLowerCase().replace(/_/g, '-');
  return value || undefined;
}

export function createTypographyProfile(input: {
  text: string;
  language?: string;
  bookRtl?: boolean;
  lineHeight?: number;
  paragraphIndent?: boolean;
}): ReadingTypographyProfile {
  const language = normalizeReadingLanguage(input.language);
  const script = detectReadingScript(input.text);
  const arabic = input.bookRtl === true || language?.startsWith('ar') ||
    language?.startsWith('fa') || language?.startsWith('ur') || language?.startsWith('he') ||
    script === 'arabic';
  const cjk = script === 'cjk' || (script === 'mixed' && !!language?.startsWith('zh'));
  const lineHeight = Number.isFinite(input.lineHeight) ? Number(input.lineHeight) : 1.8;
  return {
    script,
    direction: arabic ? 'rtl' : script === 'mixed' ? 'auto' : 'ltr',
    language,
    lineHeight: arabic ? Math.max(1.95, lineHeight) : Math.max(1.55, lineHeight),
    textAlign: cjk ? 'justify' : 'start',
    textIndent: input.paragraphIndent !== false && cjk ? '2em' : 'none',
    textJustify: cjk ? 'inter-character' : 'inter-word',
    letterSpacing: arabic ? '0' : 'normal',
  };
}

/**
 * Shared CSS for HTML-based EPUB renderers and the native segmented reader.
 * Scoped to the book body so publisher UI, covers and navigation are not restyled.
 */
export function buildReadingTypographyCss(): string {
  return `
    :root { text-size-adjust: 100%; -webkit-text-size-adjust: 100%; }
    body, article, .one-reading-content {
      overflow-wrap: anywhere;
      word-break: normal;
      font-kerning: normal;
      font-synthesis: none;
    }
    .one-reading-content p {
      line-height: 1.78;
      margin-block: 0 0.82em;
    }
    p:lang(zh), p:lang(ja), p:lang(ko),
    .one-reading-content p[data-script="cjk"] {
      text-align: justify;
      text-align-last: start;
      text-justify: inter-character;
      line-height: 1.78;
      margin-block: 0 0.82em;
      line-break: strict;
      word-break: normal;
      text-indent: 2em;
      orphans: 2;
      widows: 2;
    }
    p:lang(ar), p:lang(fa), p:lang(ur), [dir="rtl"] p,
    .one-reading-content p[data-script="arabic"] {
      direction: rtl;
      text-align: start;
      line-height: max(1.95, 1.95em);
      letter-spacing: 0;
      word-break: normal;
      text-indent: 0;
    }
    bdi, [dir="auto"], .one-bidi-isolate {
      unicode-bidi: isolate;
    }
    bdi[dir="rtl"], .one-bidi-isolate[dir="rtl"] {
      margin-inline: 3px;
      padding-inline: 3px;
    }
    ruby { ruby-position: over; }
    rt { font-size: 0.52em; }
    img, svg, video, canvas { max-inline-size: 100%; }
  `;
}

export interface BidiRun {
  text: string;
  direction: 'rtl' | 'ltr';
}

/** Splits a passage into directional runs; consumers should render each run in <bdi>. */
export function splitBidiRuns(text: string): BidiRun[] {
  const value = String(text || '');
  if (!value) return [];
  const strongRtl = /[\u0590-\u08FF]/u;
  const strongLtr = /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/u;
  const runs: BidiRun[] = [];
  let current = '';
  let direction: 'rtl' | 'ltr' = 'ltr';
  const flush = () => {
    if (current) runs.push({ text: current, direction });
    current = '';
  };
  for (const char of value) {
    const nextDirection: 'rtl' | 'ltr' = strongRtl.test(char) ? 'rtl' : strongLtr.test(char) ? 'ltr' : direction;
    if (current && nextDirection !== direction && (strongRtl.test(char) || strongLtr.test(char))) flush();
    direction = nextDirection;
    current += char;
  }
  flush();
  return runs;
}
