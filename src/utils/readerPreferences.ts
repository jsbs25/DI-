export type ReaderBgPresetId = 'white' | 'warm' | 'cream' | 'dark' | 'black' | 'night' | 'custom';
export type ReaderFontGroupId = 'original' | 'zh' | 'ar' | 'en' | 'a11y';
export type ReaderFontFamilyId =
  | 'original'
  | 'system'
  | 'serif_zh'
  | 'kai_zh'
  | 'fangsong_zh'
  | 'xiaowei_zh'
  | 'sans_zh'
  | 'one_zh'
  | 'amiri_ar'
  | 'scheherazade_ar'
  | 'tajawal_ar'
  | 'plex_ar'
  | 'one_ar'
  | 'georgia_en'
  | 'baskerville_en'
  | 'playfair_en'
  | 'sf_en'
  | 'one_en'
  | 'atkinson_a11y'
  | 'lexend_a11y'
  | 'custom';
export type ReaderAlignMode = 'left' | 'justify';
export type ReaderMarginMode = 'compact' | 'standard' | 'generous';
export type ReaderWidthMode = 'narrow' | 'standard' | 'wide';
export type ReaderLayoutMode = 'scroll' | 'paged' | 'single' | 'spread';
export type ReaderDirectionMode = 'auto' | 'ltr' | 'rtl';
export type ReaderWritingMode = 'horizontal' | 'vertical';

export interface ReaderPreferences {
  fontSize: number; // 14..36
  fontFamily: ReaderFontFamilyId;
  customFontFamily: string;
  boldText: boolean;
  textColor: string; // '' means preset default
  bgPreset: ReaderBgPresetId;
  customBgColor: string;
  lineHeight: number; // 1.35..2.4
  letterSpacing: number; // -0.02..0.14 (em; auto-forced to 0 for Arabic/RTL)
  wordSpacing: number; // -0.05..0.35 (em)
  paragraphSpacing: number; // 0.4..2.2 (em)
  marginMode: ReaderMarginMode;
  widthMode: ReaderWidthMode;
  align: ReaderAlignMode;
  hyphenation: boolean;
  layoutMode: ReaderLayoutMode;
  readingDirection: ReaderDirectionMode;
  writingMode: ReaderWritingMode;
}

export interface BookBookmarkItem {
  id: string;
  pageNumber: number;
  cfi?: string;
  label: string;
  excerpt: string;
  note?: string;
  createdAt: string;
}

export interface BookProgressRecord {
  bookKey: string;
  /** Browser-local owner namespace; server progress remains independently user-scoped. */
  accountId?: string;
  title: string;
  sourceUrl?: string;
  pageNumber: number;
  totalPages: number;
  chapterId?: string;
  chapterTitle?: string;
  cfi?: string;
  scrollRatio: number; // 0..1 within current section/document
  progressPct: number; // 0..100
  bookmarks: BookBookmarkItem[];
  updatedAt: string;
}

export interface PendingProgressSyncItem {
  bookId: string;
  /** Required for account-scoped retries; absent only on legacy items. */
  accountId?: string;
  kind: 'book' | 'epub';
  endpoint: string;
  body: Record<string, unknown>;
  clientUpdatedAt: string;
}

export const READER_BG_PRESETS: Record<
  Exclude<ReaderBgPresetId, 'custom' | 'night'>,
  { label: string; bg: string; paper: string; surface: string; ink: string; muted: string; border: string; isDark: boolean }
> = {
  white: {
    label: '纯白',
    bg: '#F6F3EC',
    paper: '#FCF9F2',
    surface: '#F8F4EA',
    ink: '#211D17',
    muted: '#7B7263',
    border: 'rgba(33, 29, 23, 0.10)',
    isDark: false,
  },
  warm: {
    label: '米色',
    bg: '#EFECE4',
    paper: '#FAF7F0',
    surface: '#F2ECE0',
    ink: '#211C16',
    muted: '#7B6E5B',
    border: '#DFD7C6',
    isDark: false,
  },
  cream: {
    label: '羊皮纸',
    bg: '#E6DBC5',
    paper: '#F3E9D2',
    surface: '#E9DDC2',
    ink: '#2C2318',
    muted: '#7E6A4E',
    border: '#D4C3A3',
    isDark: false,
  },
  dark: {
    label: '沉静深灰',
    bg: '#14110C',
    paper: '#1B1812',
    surface: '#26211A',
    ink: '#EDE6D6',
    muted: '#A79B83',
    border: 'rgba(237, 230, 214, 0.12)',
    isDark: true,
  },
  black: {
    label: '深邃纯黑',
    bg: '#0B0906',
    paper: '#100E0A',
    surface: '#1A1712',
    ink: '#E8E0D0',
    muted: '#948A76',
    border: 'rgba(232, 224, 208, 0.12)',
    isDark: true,
  },
};

export const READER_FONT_GROUPS: Array<{
  id: ReaderFontGroupId;
  zh: string;
  en: string;
  ar: string;
}> = [
  { id: 'original', zh: '原版与系统', en: 'Original & System', ar: 'الأصل والنظام' },
  { id: 'zh', zh: '中文书体', en: 'Chinese', ar: 'الصينية' },
  { id: 'ar', zh: '阿拉伯语 · العربية', en: 'Arabic · العربية', ar: 'العربية' },
  { id: 'en', zh: '西文书体', en: 'Latin Serif & Sans', ar: 'اللاتينية' },
  { id: 'a11y', zh: '清晰易读辅助', en: 'Accessibility', ar: 'سهولة القراءة' },
];

export const READER_FONT_FAMILIES: Array<{
  id: ReaderFontFamilyId;
  label: string;
  script: ReaderFontGroupId;
  langTag: string;
  sample: string;
  css: string;
}> = [
  {
    id: 'original',
    label: '出版商原版',
    script: 'original',
    langTag: '原版',
    sample: 'Orig',
    css: '',
  },
  {
    id: 'system',
    label: '系统清朗',
    script: 'original',
    langTag: '系统',
    sample: 'Aa',
    css: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Noto Sans CJK SC", "Segoe UI", system-ui, sans-serif',
  },
  {
    id: 'serif_zh',
    label: '思源典雅宋',
    script: 'zh',
    langTag: '中文',
    sample: '典雅',
    css: '"Noto Serif SC", "Songti SC", "Source Han Serif SC", "STSong", "Lora", Georgia, serif',
  },
  {
    id: 'kai_zh',
    label: '文雅楷体',
    script: 'zh',
    langTag: '中文',
    sample: '楷韵',
    css: '"LXGW WenKai", "Kaiti SC", STKaiti, "ZCOOL XiaoWei", "Noto Serif SC", serif',
  },
  {
    id: 'fangsong_zh',
    label: '古籍仿宋',
    script: 'zh',
    langTag: '中文',
    sample: '刻本',
    css: '"STFangsong", "FangSong", "FangSong_GB2312", "Noto Serif SC", "Songti SC", serif',
  },
  {
    id: 'xiaowei_zh',
    label: '小薇明朝',
    script: 'zh',
    langTag: '中文',
    sample: '书韵',
    css: '"ZCOOL XiaoWei", "Noto Serif SC", "Songti SC", "Lora", serif',
  },
  {
    id: 'sans_zh',
    label: '苹方雅黑',
    script: 'zh',
    langTag: '中文',
    sample: '清雅',
    css: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans CJK SC", "Hiragino Sans GB", sans-serif',
  },
  {
    id: 'one_zh',
    label: 'ONE 毛笔',
    script: 'zh',
    langTag: '中文',
    sample: '独一',
    css: '"ONE UI CJK", "Ma Shan Zheng", "Long Cang", "Noto Serif SC", "Songti SC", serif',
  },
  {
    id: 'amiri_ar',
    label: 'Amiri 皇家古典',
    script: 'ar',
    langTag: 'العربية',
    sample: 'أبجد',
    css: '"Amiri", "Scheherazade New", "Traditional Arabic", serif',
  },
  {
    id: 'scheherazade_ar',
    label: 'Scheherazade 典籍',
    script: 'ar',
    langTag: 'العربية',
    sample: 'أبجد',
    css: '"Scheherazade New", "Amiri", "Traditional Arabic", serif',
  },
  {
    id: 'tajawal_ar',
    label: 'Noto Naskh 纳斯赫',
    script: 'ar',
    langTag: 'العربية',
    sample: 'أبجد',
    css: '"Noto Naskh Arabic", "Amiri", "Geeza Pro", serif',
  },
  {
    id: 'plex_ar',
    label: 'IBM Plex 现代阿语',
    script: 'ar',
    langTag: 'العربية',
    sample: 'أبجد',
    css: '"IBM Plex Sans Arabic", "Noto Naskh Arabic", "Geeza Pro", sans-serif',
  },
  {
    id: 'one_ar',
    label: 'ONE Ruqaa',
    script: 'ar',
    langTag: 'العربية',
    sample: 'أبجد',
    css: '"ONE UI AR", "Aref Ruqaa", "Amiri", "Noto Naskh Arabic", serif',
  },
  {
    id: 'georgia_en',
    label: 'Lora / Iowan 衬线',
    script: 'en',
    langTag: 'EN',
    sample: 'Aa',
    css: '"Lora", "Iowan Old Style", "Cormorant Garamond", Georgia, "Times New Roman", serif',
  },
  {
    id: 'baskerville_en',
    label: 'Baskerville 典藏',
    script: 'en',
    langTag: 'EN',
    sample: 'Bb',
    css: '"Libre Baskerville", "Baskerville", "Charter", Georgia, serif',
  },
  {
    id: 'playfair_en',
    label: 'Playfair 书卷',
    script: 'en',
    langTag: 'EN',
    sample: 'Gg',
    css: '"Playfair Display", "Cormorant Garamond", Georgia, "Times New Roman", serif',
  },
  {
    id: 'sf_en',
    label: 'Jakarta / SF 无衬线',
    script: 'en',
    langTag: 'EN',
    sample: 'Sf',
    css: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif',
  },
  {
    id: 'one_en',
    label: 'ONE 专属',
    script: 'en',
    langTag: 'EN',
    sample: 'On',
    css: '"ONE UI CJK", "Ma Shan Zheng", "Playfair Display", Georgia, serif',
  },
  {
    id: 'atkinson_a11y',
    label: 'Atkinson 防混易读',
    script: 'a11y',
    langTag: 'A11y',
    sample: 'Il1',
    css: '"Atkinson Hyperlegible", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
  },
  {
    id: 'lexend_a11y',
    label: 'Lexend 流畅宽距',
    script: 'a11y',
    langTag: 'A11y',
    sample: 'Abc',
    css: '"Lexend", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
  },
];

export function sanitizeCustomFontName(raw: string): string {
  return String(raw || '')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fff\u0600-\u06ff\s\-_]/g, '')
    .trim()
    .slice(0, 64);
}

export function isArabicReaderFont(fontId: ReaderFontFamilyId): boolean {
  return (
    fontId === 'amiri_ar' ||
    fontId === 'scheherazade_ar' ||
    fontId === 'tajawal_ar' ||
    fontId === 'plex_ar' ||
    fontId === 'one_ar'
  );
}

export const TEXT_COLOR_PRESETS: Array<{ label: string; value: string }> = [
  { label: '默认', value: '' },
  { label: '墨黑', value: '#1B1D20' },
  { label: '深褐', value: '#382B1E' },
  { label: '松墨', value: '#1E352B' },
  { label: '柔白', value: '#EAE7DF' },
  { label: '暖沙', value: '#D8C7A8' },
];

export const DEFAULT_READER_PREFS: ReaderPreferences = {
  fontSize: 20,
  fontFamily: 'serif_zh',
  customFontFamily: '',
  boldText: false,
  textColor: '',
  bgPreset: 'warm',
  customBgColor: '#FAF7F0',
  lineHeight: 1.9,
  letterSpacing: 0,
  wordSpacing: 0,
  paragraphSpacing: 1.1,
  marginMode: 'standard',
  widthMode: 'standard',
  align: 'justify',
  hyphenation: true,
  layoutMode: 'single',
  readingDirection: 'auto',
  writingMode: 'horizontal',
};

const PREFS_KEY = 'earth_one_reader_prefs:v2';
const PROGRESS_KEY = 'earth_one_reader_progress:v2';
const PENDING_SYNC_KEY = 'earth_one_reader_pending_sync:v1';

export function normalizeLayoutMode(mode: ReaderLayoutMode | string | undefined): 'single' | 'spread' | 'scroll' {
  if (mode === 'scroll') return 'scroll';
  if (mode === 'spread') return 'spread';
  return 'single';
}

export function normalizeBgPreset(preset: ReaderBgPresetId | string | undefined): Exclude<ReaderBgPresetId, 'night'> {
  if (preset === 'night') return 'dark';
  if (preset === 'white' || preset === 'warm' || preset === 'cream' || preset === 'dark' || preset === 'black' || preset === 'custom') {
    return preset;
  }
  return 'warm';
}

export function loadReaderPreferences(): ReaderPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_READER_PREFS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_READER_PREFS,
      ...parsed,
      bgPreset: normalizeBgPreset(parsed?.bgPreset),
      layoutMode: normalizeLayoutMode(parsed?.layoutMode),
      readingDirection:
        parsed?.readingDirection === 'ltr' || parsed?.readingDirection === 'rtl'
          ? parsed.readingDirection
          : 'auto',
      writingMode: parsed?.writingMode === 'vertical' ? 'vertical' : 'horizontal',
      boldText: Boolean(parsed?.boldText),
      hyphenation: parsed?.hyphenation !== false,
      customFontFamily: sanitizeCustomFontName(parsed?.customFontFamily || ''),
      fontSize: Math.min(36, Math.max(14, Number(parsed?.fontSize || DEFAULT_READER_PREFS.fontSize))),
      lineHeight: Math.min(2.4, Math.max(1.35, Number(parsed?.lineHeight || DEFAULT_READER_PREFS.lineHeight))),
      letterSpacing: Math.min(0.14, Math.max(-0.02, Number(parsed?.letterSpacing ?? 0))),
      wordSpacing: Math.min(0.35, Math.max(-0.05, Number(parsed?.wordSpacing ?? 0))),
      paragraphSpacing: Math.min(2.2, Math.max(0.4, Number(parsed?.paragraphSpacing || DEFAULT_READER_PREFS.paragraphSpacing))),
    };
  } catch {
    return { ...DEFAULT_READER_PREFS };
  }
}

export function saveReaderPreferences(prefs: ReaderPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function isHexColorDark(hex: string): boolean {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum < 0.45;
}

export function resolveReaderPalette(prefs: ReaderPreferences) {
  const normalized = normalizeBgPreset(prefs.bgPreset);
  if (normalized === 'custom') {
    const paper = /^#[0-9a-fA-F]{6}$/.test(prefs.customBgColor) ? prefs.customBgColor : '#FAF7F0';
    const isDark = isHexColorDark(paper);
    return {
      bg: isDark ? '#0E1117' : '#EDE6D8',
      paper,
      surface: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.045)',
      ink: prefs.textColor || (isDark ? '#ECEAE2' : '#1B1713'),
      muted: isDark ? '#A0A7B0' : '#8B7557',
      border: isDark ? 'rgba(255,255,255,0.12)' : '#DDD4C0',
      isDark,
    };
  }
  const base = READER_BG_PRESETS[normalized] || READER_BG_PRESETS.warm;
  return {
    ...base,
    ink: prefs.textColor || base.ink,
  };
}

export function resolveFontCss(fontId: ReaderFontFamilyId, customFontFamily?: string): string {
  if (fontId === 'original') {
    return '';
  }
  if (fontId === 'custom') {
    const clean = sanitizeCustomFontName(customFontFamily || '');
    if (clean) {
      return `"${clean}", "Songti SC", "Noto Naskh Arabic", Georgia, serif`;
    }
  }
  return READER_FONT_FAMILIES.find((f) => f.id === fontId)?.css || READER_FONT_FAMILIES[2].css;
}

/**
 * Single Apple-Books-grade EPUB CSS compiler shared across FoliateReader and EpubNativeFallback.
 * Ensures Publisher Original skips font-family override, Arabic protects Kashida/ligatures
 * with letter-spacing: 0 and hyphens: none, and CJK supports vertical-rl classic mode.
 */
export function buildEpubInjectedCss(
  prefs: ReaderPreferences,
  rtlBook: boolean,
  isChineseBook = false,
): string {
  const palette = resolveReaderPalette(prefs);
  const fontCss = resolveFontCss(prefs.fontFamily, prefs.customFontFamily);
  const isOriginal = prefs.fontFamily === 'original' || !fontCss;
  const letterSpacing = rtlBook ? 0 : prefs.letterSpacing;
  const wordSpacing = prefs.wordSpacing || 0;
  const allowHyphens = prefs.hyphenation && !rtlBook && !isChineseBook;
  const verticalCjk = !rtlBook && isChineseBook && prefs.writingMode === 'vertical';
  const weightCss = prefs.boldText ? 'font-weight: 600 !important;' : '';
  const fontRule = isOriginal ? '' : `font-family: ${fontCss} !important;`;
  return `
    html {
      font-size: ${prefs.fontSize}px !important;
      ${verticalCjk ? 'writing-mode: vertical-rl !important; text-orientation: mixed !important;' : ''}
    }
    body {
      ${fontRule}
      ${weightCss}
      line-height: ${prefs.lineHeight} !important;
      letter-spacing: ${letterSpacing}em !important;
      word-spacing: ${wordSpacing}em !important;
      color: ${palette.ink} !important;
      background: ${palette.paper} !important;
      text-align: ${prefs.align === 'justify' ? 'justify' : 'start'} !important;
      hyphens: ${allowHyphens ? 'auto' : 'none'} !important;
      -webkit-hyphens: ${allowHyphens ? 'auto' : 'none'} !important;
      overflow-wrap: break-word;
    }
    p, li, blockquote {
      ${fontRule}
      ${weightCss}
      margin-block: ${prefs.paragraphSpacing * 0.5}em !important;
      line-height: ${prefs.lineHeight} !important;
    }
    a { color: inherit; }
    img, svg { max-width: 100%; height: auto; }
  `;
}

export function resolveColumnMaxWidth(mode: ReaderWidthMode): string {
  switch (mode) {
    case 'narrow':
      return '600px';
    case 'wide':
      return '860px';
    default:
      return '720px';
  }
}

export function resolveHorizontalPadding(mode: ReaderMarginMode): string {
  switch (mode) {
    case 'compact':
      return 'clamp(14px, 3vw, 24px)';
    case 'generous':
      return 'clamp(28px, 7vw, 68px)';
    default:
      return 'clamp(20px, 5vw, 44px)';
  }
}

export function isTimestampNewer(candidateIso?: string | null, baselineIso?: string | null): boolean {
  const cMs = candidateIso ? Date.parse(candidateIso) : NaN;
  const bMs = baselineIso ? Date.parse(baselineIso) : NaN;
  if (!Number.isFinite(cMs)) return false;
  if (!Number.isFinite(bMs)) return true;
  return cMs > bMs;
}

function progressStorageKey(accountId?: string): string {
  return accountId ? `${PROGRESS_KEY}:${encodeURIComponent(accountId)}` : PROGRESS_KEY;
}

function readAllProgressMap(accountId?: string): Record<string, BookProgressRecord> {
  try {
    const raw = localStorage.getItem(progressStorageKey(accountId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function loadBookProgress(bookKey: string, accountId?: string): BookProgressRecord | null {
  const map = readAllProgressMap(accountId);
  return map[bookKey] || null;
}

/**
 * Saves reading progress locally while guaranteeing that an older timestamp
 * can never overwrite a newer reading position.
 */
export function saveBookProgress(record: BookProgressRecord): void {
  try {
    const map = readAllProgressMap(record.accountId);
    const existing = map[record.bookKey];
    if (existing?.updatedAt && record.updatedAt && !isTimestampNewer(record.updatedAt, existing.updatedAt)) {
      const existingMs = Date.parse(existing.updatedAt);
      const nextMs = Date.parse(record.updatedAt);
      if (Number.isFinite(existingMs) && Number.isFinite(nextMs) && nextMs + 1000 < existingMs) {
        return;
      }
    }
    map[record.bookKey] = record;
    const entries = Object.entries(map)
      .sort((a, b) => (b[1].updatedAt || '').localeCompare(a[1].updatedAt || ''))
      .slice(0, 120);
    localStorage.setItem(progressStorageKey(record.accountId), JSON.stringify(Object.fromEntries(entries)));
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        window.dispatchEvent(new Event('earthone:reading-progress-updated'));
      }, 0);
    }
  } catch {
    // ignore storage errors
  }
}

export function listRecentReadingHistory(limit = 12, accountId?: string): BookProgressRecord[] {
  const map = readAllProgressMap(accountId);
  return Object.values(map)
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
    .slice(0, limit);
}

// ============================================================================
// Offline-Resilient Cross-Device Reading Progress Sync Queue
// ============================================================================

function readPendingSyncMap(): Record<string, PendingProgressSyncItem> {
  try {
    const raw = localStorage.getItem(PENDING_SYNC_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writePendingSyncMap(map: Record<string, PendingProgressSyncItem>): void {
  try {
    localStorage.setItem(PENDING_SYNC_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function filterPendingProgressSyncItems(
  items: PendingProgressSyncItem[],
  accountId?: string
): PendingProgressSyncItem[] {
  return items.filter((item) => item.accountId === accountId);
}

function pendingProgressSyncKey(item: PendingProgressSyncItem): string {
  const owner = item.accountId ? `account:${encodeURIComponent(item.accountId)}` : 'legacy';
  return `${owner}:${item.kind}:${item.bookId}`;
}

export function queuePendingProgressSync(item: PendingProgressSyncItem): void {
  const map = readPendingSyncMap();
  const key = pendingProgressSyncKey(item);
  const existing = map[key];
  if (existing && !isTimestampNewer(item.clientUpdatedAt, existing.clientUpdatedAt)) {
    return;
  }
  map[key] = item;
  writePendingSyncMap(map);
}

export function shouldDiscardPendingProgressSyncResponse(status: number): boolean {
  if (status >= 200 && status < 300) return true;
  // Keep authorization/account-switch, timeout, and throttling failures queued.
  return status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status);
}

export async function flushPendingProgressSync(accountId?: string, authHeaders?: Record<string, string>): Promise<number> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
  const map = readPendingSyncMap();
  // Never post another account's pending progress with the currently active
  // browser session. Legacy items are only processed by callers without an ID.
  const entries = Object.entries(map).filter(([, item]) => item.accountId === accountId);
  if (entries.length === 0) return 0;

  let synced = 0;
  for (const [key, item] of entries) {
    try {
      const res = await fetch(item.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(authHeaders || {}) },
        body: JSON.stringify({ ...item.body, clientUpdatedAt: item.clientUpdatedAt }),
      });
      if (shouldDiscardPendingProgressSyncResponse(res.status)) {
        delete map[key];
        synced += 1;
      }
    } catch {
      // Keep queued for next reconnect
    }
  }
  writePendingSyncMap(map);
  return synced;
}

let onlineSyncListenerBound = false;
let activeProgressSyncAccountId: string | undefined;
export function ensureOfflineProgressSyncListener(accountId?: string): void {
  activeProgressSyncAccountId = accountId;
  if (onlineSyncListenerBound || typeof window === 'undefined') return;
  onlineSyncListenerBound = true;
  window.addEventListener('online', () => {
    void flushPendingProgressSync(activeProgressSyncAccountId);
  });
}
