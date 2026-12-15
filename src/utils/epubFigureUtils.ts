/**
 * Inline EPUB figure token protocol shared across EPUB extraction, text sanitization,
 * pagination measurement, and OneBookReader rendering.
 *
 * Format: [[ONE_FIG:{"src":"data:image/...","alt":"...","caption":"...","width":800,"height":600}]]
 */

export interface EpubFigurePayload {
  src: string;
  alt?: string;
  caption?: string;
  width?: number;
  height?: number;
}

const FIG_PREFIX = '[[ONE_FIG:';
const FIG_SUFFIX = ']]';

export function isSafeFigureSrc(src: unknown): src is string {
  if (typeof src !== 'string') return false;
  const s = src.trim();
  if (!s) return false;
  if (s.startsWith('data:image/')) return true;
  if (s.startsWith('blob:')) return true;
  if (s.startsWith('/api/') || s.startsWith('/')) return !s.startsWith('//');
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function encodeEpubFigureToken(fig: EpubFigurePayload): string {
  if (!isSafeFigureSrc(fig.src)) return '';
  const compact: EpubFigurePayload = { src: fig.src.trim() };
  const cleanAlt = typeof fig.alt === 'string' ? fig.alt.replace(/\s+/g, ' ').trim().slice(0, 240) : '';
  const cleanCaption = typeof fig.caption === 'string' ? fig.caption.replace(/\s+/g, ' ').trim().slice(0, 320) : '';
  if (cleanAlt) compact.alt = cleanAlt;
  if (cleanCaption) compact.caption = cleanCaption;
  if (typeof fig.width === 'number' && Number.isFinite(fig.width) && fig.width > 0) {
    compact.width = Math.round(fig.width);
  }
  if (typeof fig.height === 'number' && Number.isFinite(fig.height) && fig.height > 0) {
    compact.height = Math.round(fig.height);
  }
  return `${FIG_PREFIX}${JSON.stringify(compact)}${FIG_SUFFIX}`;
}

export function isEpubFigureBlock(text: string): boolean {
  const t = String(text || '').trim();
  return t.startsWith(FIG_PREFIX) && t.endsWith(FIG_SUFFIX);
}

export function parseEpubFigureToken(text: string): EpubFigurePayload | null {
  const t = String(text || '').trim();
  if (!t.startsWith(FIG_PREFIX) || !t.endsWith(FIG_SUFFIX)) return null;
  try {
    const parsed = JSON.parse(t.slice(FIG_PREFIX.length, -FIG_SUFFIX.length));
    if (!parsed || !isSafeFigureSrc(parsed.src)) return null;
    return {
      src: parsed.src.trim(),
      alt: typeof parsed.alt === 'string' ? parsed.alt : undefined,
      caption: typeof parsed.caption === 'string' ? parsed.caption : undefined,
      width: typeof parsed.width === 'number' && parsed.width > 0 ? parsed.width : undefined,
      height: typeof parsed.height === 'number' && parsed.height > 0 ? parsed.height : undefined,
    };
  } catch {
    return null;
  }
}

export function hasEpubFigureTokens(text: string): boolean {
  return String(text || '').includes(FIG_PREFIX);
}
