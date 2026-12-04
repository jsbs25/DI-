import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  prefetchExpressiveSpeech,
  speakExpressively,
  splitTextForExpressiveSpeech,
  stopExpressiveSpeech,
} from '../../utils/expressiveSpeech.ts';
import {
  BookOpen,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  List,
  Search,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Maximize2,
  Minimize2,
  StickyNote,
  ExternalLink,
  Check,
  GraduationCap,
  Languages,
  Loader2,
  Send,
  CheckCircle2,
  Copy,
  RotateCcw,
  Focus,
  Play,
  Pause,
  Square,
} from 'lucide-react';
import type { Book, BookAnnotation, BookChapterOutline, BookSegmentItem, Language } from '../../types/index.ts';
import { isRtlLanguage } from './bookEmbedUrl.ts';
import { CleanReadingProse, stripReadingSymbols } from './CleanReadingProse.tsx';
import { ReadingCompanion } from './ReadingCompanion.tsx';
import type { CompanionEdition } from '../ai/companionEditions.ts';
import {
  PrecisionTranslationPanel,
  type PrecisionPageTranslationState,
  type PrecisionTargetLang,
} from './PrecisionTranslationPanel.tsx';
import { speakSpiritReply, stopSpiritSpeech } from '../../agent/agentClient.ts';
import { streamLibraryAi } from '../../utils/libraryAiStream.ts';
import {
  fetchWordLookupEntry,
  getCachedWordLookupWithBaseFallback,
  pollWordLookupUpgrade,
  setCachedWordLookup,
  wordLookupCacheKey,
} from '../../utils/wordLookup.ts';

import {
  loadBookProgress,
  sanitizeCustomFontName,
  saveBookProgress,
  TEXT_COLOR_PRESETS,
  type ReaderDirectionMode,
} from '../../utils/readerPreferences.ts';
import { containsArabic, isArabicHeavyText, normalizeArabicProse } from '../../utils/arabicTextNormalize.ts';

export type AppleThemeId = 'glass' | 'original' | 'quiet' | 'paper' | 'calm' | 'midnight' | 'custom';
export type AppleFontId =
  | 'system'
  | 'serif'
  | 'sans'
  | 'kai'
  | 'one_zh'
  | 'georgia'
  | 'playfair'
  | 'jakarta'
  | 'one_en'
  | 'amiri'
  | 'scheherazade'
  | 'naskh'
  | 'plex_ar'
  | 'one_ar'
  | 'custom';
export type AppleLayoutMode = 'spread' | 'single' | 'scroll';
export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink' | 'purple';

interface AppleReaderPrefs {
  theme: AppleThemeId;
  font: AppleFontId;
  customFontFamily: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  paragraphSpacing: number;
  pageMargin: number;
  maxWidth: number;
  textAlign: 'justify' | 'left';
  customTextColor: string | null;
  customBgColor: string;
  layout: AppleLayoutMode;
  readingDirection: ReaderDirectionMode;
  focusRuler: boolean;
  readAloudRate: number;
  autoScrollSpeed: number;
}

const PREFS_STORAGE_KEY = 'one_apple_books_prefs_v2';

const DEFAULT_PREFS: AppleReaderPrefs = {
  theme: 'glass',
  font: 'serif',
  customFontFamily: '',
  fontSize: 19,
  lineHeight: 1.9,
  letterSpacing: 0,
  paragraphSpacing: 20,
  pageMargin: 36,
  maxWidth: 740,
  textAlign: 'justify',
  customTextColor: null,
  customBgColor: '#FCF9F2',
  layout: 'spread',
  readingDirection: 'auto',
  focusRuler: false,
  readAloudRate: 1.0,
  autoScrollSpeed: 1.0,
};

/* 真纸质感：CSS 噪点纸纹 + 轻微暗角（不引外部图片）。浅色纸用 multiply 压暗纹，深色纸用 screen 提亮纹 */
const PAPER_NOISE_LIGHT =
  'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'180\' height=\'180\'%3E%3Cfilter id=\'n\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.85\' numOctaves=\'2\' stitchTiles=\'stitch\'/%3E%3CfeColorMatrix type=\'matrix\' values=\'0 0 0 0 0.38 0 0 0 0 0.30 0 0 0 0 0.17 0 0 0 0.055 0\'/%3E%3C/filter%3E%3Crect width=\'180\' height=\'180\' filter=\'url(%23n)\'/%3E%3C/svg%3E")';
const PAPER_NOISE_DARK =
  'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'180\' height=\'180\'%3E%3Cfilter id=\'n\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.85\' numOctaves=\'2\' stitchTiles=\'stitch\'/%3E%3CfeColorMatrix type=\'matrix\' values=\'0 0 0 0 0.85 0 0 0 0 0.88 0 0 0 0 0.95 0 0 0 0.045 0\'/%3E%3C/filter%3E%3Crect width=\'180\' height=\'180\' filter=\'url(%23n)\'/%3E%3C/svg%3E")';
const PAPER_VIGNETTE_LIGHT =
  'radial-gradient(125% 95% at 50% 38%, rgba(255,255,255,0) 55%, rgba(93,64,28,0.055) 100%)';
const PAPER_VIGNETTE_DARK =
  'radial-gradient(125% 95% at 50% 38%, rgba(255,255,255,0.03) 40%, rgba(0,0,0,0.28) 100%)';
const PAPER_TEXTURE_LIGHT = `${PAPER_VIGNETTE_LIGHT}, ${PAPER_NOISE_LIGHT}`;
const PAPER_TEXTURE_DARK = `${PAPER_VIGNETTE_DARK}, ${PAPER_NOISE_DARK}`;

const THEME_TOKENS: Record<
  AppleThemeId,
  {
    label: string;
    bg: string;
    pageBg: string;
    chromeBg: string;
    popoverBg: string;
    ink: string;
    muted: string;
    border: string;
    accent: string;
    swatch: string;
    swatchRing: string;
    isDark: boolean;
    isGlass?: boolean;
    paperTexture?: string;
    paperBlend?: string;
  }
> = {
  glass: {
    label: '冰晶玻璃',
    bg: '#14110C',
    pageBg: 'rgba(33, 29, 23, 0.82)',
    chromeBg: 'rgba(20, 17, 12, 0.78)',
    popoverBg: 'rgba(28, 24, 18, 0.9)',
    ink: '#F5F3EE',
    muted: '#B8AE97',
    border: 'rgba(255, 255, 255, 0.14)',
    accent: '#C6CCD5',
    swatch: '#211D17',
    swatchRing: '#C6CCD5',
    isDark: true,
    isGlass: true,
    paperTexture: PAPER_TEXTURE_DARK,
    paperBlend: 'screen',
  },
  original: {
    label: '原始白',
    bg: '#F3EDE0',
    pageBg: '#FCF9F2',
    chromeBg: 'rgba(251, 248, 241, 0.82)',
    popoverBg: 'rgba(253, 251, 246, 0.92)',
    ink: '#211D17',
    muted: '#6E6552',
    border: 'rgba(33, 29, 23, 0.12)',
    accent: '#2B2B2E',
    swatch: '#FCF9F2',
    swatchRing: '#DDD3BC',
    isDark: false,
    paperTexture: PAPER_TEXTURE_LIGHT,
    paperBlend: 'multiply',
  },
  quiet: {
    label: '典籍纸张',
    bg: '#EDE6D8',
    pageBg: '#FCF9F2',
    chromeBg: 'rgba(251, 248, 241, 0.82)',
    popoverBg: 'rgba(253, 251, 246, 0.92)',
    ink: '#211D17',
    muted: '#6E6552',
    border: 'rgba(33, 29, 23, 0.12)',
    accent: '#2B2B2E',
    swatch: '#FCF9F2',
    swatchRing: '#D4C7AF',
    isDark: false,
    paperTexture: PAPER_TEXTURE_LIGHT,
    paperBlend: 'multiply',
  },
  paper: {
    label: '纸韵暖',
    bg: '#E8DEC8',
    pageBg: '#F1E9D6',
    chromeBg: 'rgba(248, 244, 234, 0.82)',
    popoverBg: 'rgba(252, 249, 242, 0.92)',
    ink: '#2E261C',
    muted: '#6F6558',
    border: 'rgba(46, 38, 28, 0.14)',
    accent: '#2B2B2E',
    swatch: '#F1E9D6',
    swatchRing: '#C6B496',
    isDark: false,
    paperTexture: PAPER_TEXTURE_LIGHT,
    paperBlend: 'multiply',
  },
  calm: {
    label: '沉静灰',
    bg: '#1B1812',
    pageBg: '#28241D',
    chromeBg: 'rgba(27, 24, 18, 0.8)',
    popoverBg: 'rgba(35, 31, 24, 0.9)',
    ink: '#F0EBE0',
    muted: '#A99E83',
    border: 'rgba(255, 255, 255, 0.12)',
    accent: '#C6CCD5',
    swatch: '#332E24',
    swatchRing: '#6E6552',
    isDark: true,
    paperTexture: PAPER_TEXTURE_DARK,
    paperBlend: 'screen',
  },
  midnight: {
    label: '深邃夜',
    bg: '#100E0A',
    pageBg: '#1B1812',
    chromeBg: 'rgba(16, 14, 10, 0.82)',
    popoverBg: 'rgba(24, 21, 15, 0.92)',
    ink: '#EDE8DC',
    muted: '#9C9178',
    border: 'rgba(255, 255, 255, 0.12)',
    accent: '#C6CCD5',
    swatch: '#1B1812',
    swatchRing: '#4A4436',
    isDark: true,
    paperTexture: PAPER_TEXTURE_DARK,
    paperBlend: 'screen',
  },
  custom: {
    label: '自定义',
    bg: '#F3EDE0',
    pageBg: '#FCF9F2',
    chromeBg: 'rgba(251, 248, 241, 0.82)',
    popoverBg: 'rgba(253, 251, 246, 0.92)',
    ink: '#211D17',
    muted: '#6E6552',
    border: 'rgba(33, 29, 23, 0.12)',
    accent: '#2B2B2E',
    swatch: '#F1E9D6',
    swatchRing: '#AAB1BC',
    isDark: false,
    paperTexture: PAPER_TEXTURE_LIGHT,
    paperBlend: 'multiply',
  },
};

const FONT_STACKS: Record<
  Exclude<AppleFontId, 'custom'>,
  { label: string; sample: string; script: 'system' | 'zh' | 'ar' | 'en'; family: string }
> = {
  system: {
    label: '系统默认',
    sample: 'Aa',
    script: 'system',
    family: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Noto Sans CJK SC", system-ui, sans-serif',
  },
  serif: {
    label: '典雅宋体',
    sample: '宋',
    script: 'zh',
    family: '"Noto Serif SC", "Songti SC", "Source Han Serif SC", "STSong", "Lora", Georgia, serif',
  },
  sans: {
    label: '黑体无衬线',
    sample: '黑',
    script: 'zh',
    family: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif',
  },
  kai: {
    label: '书卷楷体',
    sample: '楷',
    script: 'zh',
    family: '"ZCOOL XiaoWei", "LXGW WenKai", "Kaiti SC", STKaiti, "Noto Serif SC", serif',
  },
  one_zh: {
    label: 'ONE 专属毛笔',
    sample: '独一',
    script: 'zh',
    family: '"ONE UI CJK", "Ma Shan Zheng", "Long Cang", "Noto Serif SC", "Songti SC", serif',
  },
  amiri: {
    label: 'Amiri 古典',
    sample: 'أبجد',
    script: 'ar',
    family: '"Amiri", "Traditional Arabic", serif',
  },
  scheherazade: {
    label: 'Scheherazade 典籍',
    sample: 'أبجد',
    script: 'ar',
    family: '"Scheherazade New", "Traditional Arabic", serif',
  },
  naskh: {
    label: 'Noto Naskh 纳斯赫',
    sample: 'أبجد',
    script: 'ar',
    family: '"Noto Naskh Arabic", "Geeza Pro", serif',
  },
  plex_ar: {
    label: 'IBM Plex 现代阿语',
    sample: 'أبجد',
    script: 'ar',
    family: '"IBM Plex Sans Arabic", "Cairo", sans-serif',
  },
  one_ar: {
    label: 'ONE 专属 Ruqaa',
    sample: 'أبجد',
    script: 'ar',
    family: '"ONE UI AR", "Aref Ruqaa", "Amiri", "Noto Naskh Arabic", serif',
  },
  georgia: {
    label: 'Lora 典藏衬线',
    sample: 'Aa',
    script: 'en',
    family: '"Lora", "Cormorant Garamond", Georgia, "Iowan Old Style", "Noto Serif SC", serif',
  },
  playfair: {
    label: 'Playfair 典雅',
    sample: 'Aa',
    script: 'en',
    family: '"Playfair Display", "Cormorant Garamond", Georgia, "Times New Roman", serif',
  },
  jakarta: {
    label: 'Plus Jakarta',
    sample: 'Aa',
    script: 'en',
    family: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif',
  },
  one_en: {
    label: 'ONE 专属',
    sample: 'Aa',
    script: 'en',
    family: '"ONE UI CJK", "Ma Shan Zheng", "Playfair Display", Georgia, serif',
  },
};

function isArabicAppleFont(font: AppleFontId): boolean {
  return font === 'amiri' || font === 'scheherazade' || font === 'naskh' || font === 'plex_ar' || font === 'one_ar';
}

const HIGHLIGHT_SWATCHES: Array<{ id: HighlightColor; label: string; dot: string; lightBg: string; darkBg: string }> = [
  { id: 'yellow', label: '琥珀黄', dot: '#F7C948', lightBg: 'rgba(252, 224, 120, 0.48)', darkBg: 'rgba(234, 179, 8, 0.30)' },
  { id: 'green', label: '青苔绿', dot: '#7FA372', lightBg: 'rgba(163, 188, 140, 0.42)', darkBg: 'rgba(127, 163, 114, 0.3)' },
  { id: 'blue', label: '晴空蓝', dot: '#7A9BB5', lightBg: 'rgba(167, 190, 205, 0.42)', darkBg: 'rgba(138,129,114, 0.30)' },
  { id: 'pink', label: '樱花粉', dot: '#E39BB4', lightBg: 'rgba(240, 191, 210, 0.45)', darkBg: 'rgba(227, 155, 180, 0.3)' },
  { id: 'purple', label: '暮霞紫', dot: '#A08BB5', lightBg: 'rgba(201, 184, 215, 0.42)', darkBg: 'rgba(160, 139, 181, 0.3)' },
];

interface PaginatedPage {
  index: number;
  isChapterStart: boolean;
  paragraphs: string[];
}

function splitContentPreservingCodeBlocks(content: string): string[] {
  const lines = (content || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: string[] = [];
  let current: string[] = [];
  let inFence = false;

  const flush = () => {
    const joined = current.join('\n').trim();
    if (joined) blocks.push(joined);
    current = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      if (!inFence) {
        flush();
        inFence = true;
        current.push(line);
      } else {
        current.push(line);
        flush();
        inFence = false;
      }
      continue;
    }

    if (inFence) {
      current.push(line);
      continue;
    }

    if (!trimmed) {
      flush();
      continue;
    }

    // Separate markdown headings onto their own clean block so they render neatly
    if (/^#{1,4}\s+/.test(trimmed)) {
      flush();
      blocks.push(trimmed);
      continue;
    }

    current.push(line);
  }

  flush();
  return blocks;
}

function paginateChapter(
  content: string,
  fontSize: number,
  lineHeight: number,
  compact: boolean,
  viewportHeight = 760,
  measureWidth = 604
): PaginatedPage[] {
  const rawParagraphs = splitContentPreservingCodeBlocks(content);

  if (rawParagraphs.length === 0) {
    return [{ index: 0, isChapterStart: true, paragraphs: [''] }];
  }

  // Dynamically calibrate page capacity from typography settings AND available viewport height
  // Slightly conservative factor prevents vertical clipping/scrollbars on paginated sheets
  const heightScale = Math.min(1.36, Math.max(0.64, (viewportHeight - 196) / 600));
  // 整页铺满后按实际版心宽度缩放容量（基准：旧卡片单页版心≈604px、双页单栏≈444px）
  const widthScale = Math.min(1.65, Math.max(0.55, measureWidth / (compact ? 444 : 604)));
  const sizeScale = (19 / fontSize) * (1.85 / lineHeight) * heightScale * widthScale;
  const baseCapacity = compact ? 350 : 448;
  const maxUnits = Math.max(155, Math.round(baseCapacity * sizeScale));

  const measureUnits = (para: string): number => {
    // CJK chars count ~1.35 units, Latin chars ~0.68 units, plus line/block gap cost
    let units = para.startsWith('```') ? 52 : 30;
    const newlines = (para.match(/\n/g) || []).length;
    units += newlines * 16;
    for (let i = 0; i < para.length; i++) {
      units += para.charCodeAt(i) > 255 ? 1.35 : 0.68;
    }
    return units;
  };

  // Split overly long blocks cleanly (preserving fenced code syntax and list lines)
  const normalizedParagraphs: string[] = [];
  for (const para of rawParagraphs) {
    if (measureUnits(para) <= maxUnits * 0.9) {
      normalizedParagraphs.push(para);
      continue;
    }

    if (para.startsWith('```')) {
      const codeLines = para.split('\n');
      const openFence = codeLines[0] || '```';
      const innerLines = codeLines[codeLines.length - 1]?.trim().startsWith('```')
        ? codeLines.slice(1, -1)
        : codeLines.slice(1);
      let chunk: string[] = [];
      for (const cl of innerLines) {
        chunk.push(cl);
        if (measureUnits(`${openFence}\n${chunk.join('\n')}\n\`\`\``) > maxUnits * 0.82) {
          normalizedParagraphs.push(`${openFence}\n${chunk.join('\n')}\n\`\`\``);
          chunk = [];
        }
      }
      if (chunk.length > 0) {
        normalizedParagraphs.push(`${openFence}\n${chunk.join('\n')}\n\`\`\``);
      }
      continue;
    }

    const rawLines = para.split('\n').map((l) => l.trim()).filter(Boolean);
    const isListBlock = rawLines.length > 1 && rawLines.every((l) => /^(?:[-*•]|(?:\d{1,3}[.、)）]))\s+/.test(l));
    if (isListBlock) {
      let bufLines: string[] = [];
      for (const l of rawLines) {
        const cand = [...bufLines, l].join('\n');
        if (bufLines.length > 0 && measureUnits(cand) > maxUnits * 0.84) {
          normalizedParagraphs.push(bufLines.join('\n'));
          bufLines = [l];
        } else {
          bufLines.push(l);
        }
      }
      if (bufLines.length > 0) normalizedParagraphs.push(bufLines.join('\n'));
      continue;
    }

    const sentences = para
      .split(/(?<=[。！？.!؟؛\n])\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (sentences.length <= 1) {
      const chunkLen = Math.max(135, Math.round(maxUnits * 0.6));
      for (let i = 0; i < para.length; i += chunkLen) {
        normalizedParagraphs.push(para.slice(i, i + chunkLen));
      }
      continue;
    }
    let buf = '';
    for (const sent of sentences) {
      const candidate = buf ? `${buf} ${sent}` : sent;
      if (buf && measureUnits(candidate) > maxUnits * 0.84) {
        normalizedParagraphs.push(buf);
        buf = sent;
      } else {
        buf = candidate;
      }
    }
    if (buf) normalizedParagraphs.push(buf);
  }

  const pages: PaginatedPage[] = [];
  let current: string[] = [];
  let used = 0;
  let isFirst = true;

  for (let i = 0; i < normalizedParagraphs.length; i++) {
    const para = normalizedParagraphs[i];
    const cap = isFirst ? Math.round(maxUnits * 0.76) : maxUnits;
    const cost = measureUnits(para);
    const isHeading = /^#{1,4}\s+/.test(para.trim());
    const nextPara = normalizedParagraphs[i + 1];
    // Prevent orphan headings stranded at the bottom of a page without their following paragraph
    const orphanHeadingOverflow =
      isHeading && nextPara && current.length > 0 && used + cost + Math.min(measureUnits(nextPara), maxUnits * 0.35) > cap;

    if (current.length > 0 && (used + cost > cap || orphanHeadingOverflow)) {
      pages.push({ index: pages.length, isChapterStart: isFirst, paragraphs: current });
      current = [para];
      used = cost;
      isFirst = false;
    } else {
      current.push(para);
      used += cost;
    }
  }

  if (current.length > 0) {
    pages.push({ index: pages.length, isChapterStart: isFirst, paragraphs: current });
  }

  return pages;
}

function loadPrefs(): AppleReaderPrefs {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY) || localStorage.getItem('one_apple_books_prefs_v1');
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw);
    return {
      theme: parsed.theme in THEME_TOKENS ? parsed.theme : DEFAULT_PREFS.theme,
      font: parsed.font === 'custom' || parsed.font in FONT_STACKS ? parsed.font : DEFAULT_PREFS.font,
      customFontFamily: sanitizeCustomFontName(parsed.customFontFamily || ''),
      fontSize: typeof parsed.fontSize === 'number' ? Math.min(30, Math.max(13, parsed.fontSize)) : DEFAULT_PREFS.fontSize,
      lineHeight: typeof parsed.lineHeight === 'number' ? Math.min(2.5, Math.max(1.4, parsed.lineHeight)) : DEFAULT_PREFS.lineHeight,
      letterSpacing: typeof parsed.letterSpacing === 'number' ? Math.min(0.14, Math.max(0, parsed.letterSpacing)) : DEFAULT_PREFS.letterSpacing,
      paragraphSpacing: typeof parsed.paragraphSpacing === 'number' ? Math.min(40, Math.max(8, parsed.paragraphSpacing)) : DEFAULT_PREFS.paragraphSpacing,
      pageMargin: typeof parsed.pageMargin === 'number' ? Math.min(72, Math.max(16, parsed.pageMargin)) : DEFAULT_PREFS.pageMargin,
      maxWidth: typeof parsed.maxWidth === 'number' ? Math.min(980, Math.max(540, parsed.maxWidth)) : DEFAULT_PREFS.maxWidth,
      textAlign: parsed.textAlign === 'left' ? 'left' : 'justify',
      customTextColor: typeof parsed.customTextColor === 'string' ? parsed.customTextColor : null,
      customBgColor: typeof parsed.customBgColor === 'string' ? parsed.customBgColor : DEFAULT_PREFS.customBgColor,
      layout: ['spread', 'single', 'scroll'].includes(parsed.layout) ? parsed.layout : DEFAULT_PREFS.layout,
      readingDirection:
        parsed.readingDirection === 'ltr' || parsed.readingDirection === 'rtl' ? parsed.readingDirection : 'auto',
      focusRuler: Boolean(parsed.focusRuler),
      readAloudRate:
        typeof parsed.readAloudRate === 'number'
          ? Math.min(1.75, Math.max(0.75, parsed.readAloudRate))
          : DEFAULT_PREFS.readAloudRate,
      autoScrollSpeed:
        typeof parsed.autoScrollSpeed === 'number'
          ? Math.min(2.0, Math.max(0.5, parsed.autoScrollSpeed))
          : DEFAULT_PREFS.autoScrollSpeed,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function renderParagraphWithHighlights(
  text: string,
  highlights: BookAnnotation[],
  isDark: boolean
): React.ReactNode {
  if (!highlights.length || !text) return text;
  // Find first matching highlight phrase cleanly (non-overlapping simple pass)
  let match: { start: number; end: number; ann: BookAnnotation } | null = null;
  for (const ann of highlights) {
    if (ann.kind === 'bookmark') continue;
    const needle = ann.selectedText?.trim();
    if (!needle || needle.length < 2) continue;
    const pos = text.indexOf(needle);
    if (pos !== -1 && (!match || pos < match.start)) {
      match = { start: pos, end: pos + needle.length, ann };
    }
  }
  if (!match) return text;

  const swatch = HIGHLIGHT_SWATCHES.find((s) => s.id === (match!.ann.color || 'yellow')) || HIGHLIGHT_SWATCHES[0];
  const bg = isDark ? swatch.darkBg : swatch.lightBg;
  const before = text.slice(0, match.start);
  const hit = text.slice(match.start, match.end);
  const after = text.slice(match.end);

  return (
    <>
      {before}
      <mark
        style={{ backgroundColor: bg, color: 'inherit' }}
        className="rounded-[3px] px-0.5 py-0.5"
        title={match.ann.note || undefined}
      >
        {hit}
      </mark>
      {after ? renderParagraphWithHighlights(after, highlights, isDark) : null}
    </>
  );
}

export interface ReadingProgressDetail {
  pageNumber?: number;
  totalPages?: number;
  scrollRatio?: number;
  segmentIndex?: number;
  keepalive?: boolean;
}

export interface AppleBookReaderProps {
  book: Book;
  lang: Language;
  initialChapterIndex?: number;
  initialSegmentIndex?: number;
  initialScrollRatio?: number;
  initialPageNumber?: number;
  initialAnnotations?: BookAnnotation[];
  segmentOutline?: BookChapterOutline[];
  initialSegments?: BookSegmentItem[];
  totalSegments?: number;
  onLoadSegments?: (
    offset: number,
    limit: number
  ) => Promise<{ segments: BookSegmentItem[]; totalSegments: number; hasMore: boolean } | null>;
  onClose: () => void;
  onSessionExitSummary?: (payload: {
    bookId?: string;
    bookTitle: string;
    author?: string;
    coverImage?: string;
    formatType: 'pdf' | 'epub' | 'ebook';
    startPage: number;
    endPage: number;
    pagesRead: number;
    totalPages?: number;
    progressPct?: number;
    excerpt: string;
  }) => void;
  onSaveProgress: (
    progressPercent: number,
    chapterId?: string,
    chapterTitle?: string,
    detail?: ReadingProgressDetail
  ) => void;
  onAnnotationsChange?: (annotations: BookAnnotation[]) => void;
  companionEdition?: CompanionEdition;
  /** Round 1B：引用跳转请求（点 AI 回答的引用卡 → 跳回原文段）；nonce 变化触发 */
  citationJumpRequest?: { chapterId?: string; quote: string; nonce: number } | null;
}

export const AppleBookReader: React.FC<AppleBookReaderProps> = ({
  book,
  lang,
  initialChapterIndex = 0,
  initialSegmentIndex,
  initialScrollRatio,
  initialPageNumber,
  initialAnnotations = [],
  segmentOutline,
  initialSegments,
  totalSegments: totalSegmentsProp,
  onLoadSegments,
  onClose,
  onSessionExitSummary,
  onSaveProgress,
  onAnnotationsChange,
  companionEdition,
  citationJumpRequest,
}) => {
  const isZh = lang === 'zh';
  const [prefs, setPrefs] = useState<AppleReaderPrefs>(loadPrefs);
  const [chapterIndex, setChapterIndex] = useState<number>(
    Math.min(
      Math.max(0, initialChapterIndex),
      Math.max(0, ((segmentOutline?.length || book.chapters?.length || 1) - 1))
    )
  );
  const [pageIndex, setPageIndex] = useState<number>(
    typeof initialPageNumber === 'number' && initialPageNumber > 0 ? Math.max(0, initialPageNumber - 1) : 0
  );
  const [isDesktopWide, setIsDesktopWide] = useState<boolean>(
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [viewportHeight, setViewportHeight] = useState<number>(
    typeof window !== 'undefined' ? window.innerHeight : 760
  );
  const [viewportWidth, setViewportWidth] = useState<number>(
    typeof window !== 'undefined' ? window.innerWidth : 1024
  );
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Apple Books Enhanced Navigation & Focus Controls
  const [jumpBackPoint, setJumpBackPoint] = useState<{
    chapterIndex: number;
    pageIndex: number;
    segmentIndex: number;
    label: string;
  } | null>(null);
  const [scrubberPreview, setScrubberPreview] = useState<{
    active: boolean;
    value: number;
    chapterTitle: string;
    detailLabel: string;
    pct: number;
  } | null>(null);
  const [pageTurnAnim, setPageTurnAnim] = useState<{ dir: 1 | -1; seq: number }>({ dir: 1, seq: 0 });
  // 仿真翻页（Apple Books 式进度驱动）：drag 跟手 / settle 松手收尾 / auto 点击固定动画
  const [curl, setCurl] = useState<{
    dir: 1 | -1;
    progress: number;
    cornerTilt: number;
    phase: 'drag' | 'settle' | 'auto';
    target: 0 | 1;
  } | null>(null);
  const curlRef = useRef<typeof curl>(null);
  curlRef.current = curl;
  const curlFinalizeTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const paperDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastT: number;
    velocity: number;
    started: boolean;
    dir: 1 | -1;
    cornerTilt: number;
  } | null>(null);
  const reducedMotionRef = useRef<boolean>(
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );
  const [focusRulerY, setFocusRulerY] = useState<number>(320);
  const [autoScrolling, setAutoScrolling] = useState<boolean>(false);

  // Panels & Popovers
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'toc' | 'bookmarks' | 'notes'>('toc');
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');

  // Annotations, Bookmarks & AI Companion
  const [annotations, setAnnotations] = useState<BookAnnotation[]>(initialAnnotations);
  const [selectedText, setSelectedText] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [showNoteComposer, setShowNoteComposer] = useState(false);
  const [activeHighlightColor, setActiveHighlightColor] = useState<HighlightColor>('yellow');
  const [aiOpen, setAiOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [companionQuestion, setCompanionQuestion] = useState('');
  const [aiCitation, setAiCitation] = useState<BookAnnotation['citation'] | null>(null);
  const [statusToast, setStatusToast] = useState<string | null>(null);

  // Unified ONE AI Reading Studio ("精讲 / 问答 / 总结 / 金句 / 考测" — real-time SSE streaming)
  const [pageAiOpen, setPageAiOpen] = useState(false);
  const [pageAiTab, setPageAiTab] = useState<'explain' | 'qa' | 'summary' | 'quotes' | 'quiz'>('explain');
  const [pageAiLoading, setPageAiLoading] = useState(false);
  const [pageAiAnswer, setPageAiAnswer] = useState('');
  const [pageAiError, setPageAiError] = useState('');
  const [pageAiQuestion, setPageAiQuestion] = useState('');
  const [pageAiKey, setPageAiKey] = useState('');
  const [pageAiLens, setPageAiLens] = useState<'standard' | 'simple' | 'metaphor' | 'background'>('standard');
  const [bookQaHistory, setBookQaHistory] = useState<Array<{ q: string; a: string; citedSections?: string[] }>>([]);
  const [summaryText, setSummaryText] = useState('');
  const [quotesText, setQuotesText] = useState('');
  const [quizHistory, setQuizHistory] = useState<Array<{ role: 'assistant' | 'user'; text: string }>>([]);
  const [inlineTranslation, setInlineTranslation] = useState<{ loading: boolean; text: string } | null>(null);
  const [vocabSavedWord, setVocabSavedWord] = useState<string | null>(null);
  const pageAiAbortRef = useRef<AbortController | null>(null);

  // Tap-Any-Word AI Dictionary Card ("点一个不会的单词点开自动查")
  const [lookupWord, setLookupWord] = useState<string | null>(null);
  const lookupRunRef = useRef(0);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [lookupEntry, setLookupEntry] = useState<{
    word: string;
    lemma?: string;
    reading: string;
    ukPhonetic?: string;
    usPhonetic?: string;
    audioUrl?: string;
    ukAudioUrl?: string;
    usAudioUrl?: string;
    cefrLevel?: string;
    partOfSpeech: string;
    root: string;
    meaning: string;
    usage?: string;
    contextMeaning: string;
    example: string;
    partial?: boolean;
  } | null>(null);

  // Read-Aloud
  const [isSpeaking, setIsSpeaking] = useState(false);
  const readAloudRunIdRef = useRef(0);

  const rootRef = useRef<HTMLDivElement | null>(null);

  // ---- Segmented Loading & Virtual Scrolling State ----
  const [segmentsByIndex, setSegmentsByIndex] = useState<Record<number, BookSegmentItem>>(() => {
    const map: Record<number, BookSegmentItem> = {};
    if (Array.isArray(initialSegments) && initialSegments.length > 0) {
      for (const seg of initialSegments) {
        map[seg.index] = seg;
      }
    }
    return map;
  });
  const [knownTotalSegments, setKnownTotalSegments] = useState<number>(() =>
    typeof totalSegmentsProp === 'number' && totalSegmentsProp > 0
      ? totalSegmentsProp
      : Array.isArray(initialSegments)
        ? initialSegments.length
        : 0
  );
  const [loadingSegmentChunks, setLoadingSegmentChunks] = useState<boolean>(false);
  const [activeSegmentIndex, setActiveSegmentIndex] = useState<number>(
    typeof initialSegmentIndex === 'number' && initialSegmentIndex >= 0 ? initialSegmentIndex : 0
  );
  const [scrollRatioState, setScrollRatioState] = useState<number>(
    typeof initialScrollRatio === 'number' && Number.isFinite(initialScrollRatio)
      ? Math.min(1, Math.max(0, initialScrollRatio))
      : 0
  );
  const [syncState, setSyncState] = useState<'idle' | 'saving' | 'saved'>('idle');

  const inFlightChunkStartsRef = useRef<Set<number>>(new Set());
  const virtualScrollRef = useRef<HTMLDivElement | null>(null);
  const segmentHeightsRef = useRef<Map<number, number>>(new Map());
  const [virtualScrollTop, setVirtualScrollTop] = useState(0);
  const [virtualViewportHeight, setVirtualViewportHeight] = useState(640);
  const [heightCacheVersion, setHeightCacheVersion] = useState(0);
  const restoredInitialScrollRef = useRef(false);

  // Build local fallback segments from book.chapters when server segments were not provided
  const fallbackLocalSegments = useMemo(() => {
    if (onLoadSegments && ((segmentOutline && segmentOutline.length > 0) || knownTotalSegments > 0)) {
      return null;
    }
    const rawChapters =
      book.chapters && book.chapters.length > 0
        ? book.chapters
        : [{ id: 'ch1', title: book.title, content: book.description || '' }];
    const items: BookSegmentItem[] = [];
    const outlineList: BookChapterOutline[] = [];
    rawChapters.forEach((ch, cIdx) => {
      const startSegmentIndex = items.length;
      const paras = splitContentPreservingCodeBlocks(ch.content || '');
      const list = paras.length > 0 ? paras : [''];
      list.forEach((pText, pIdx) => {
        const idx = items.length;
        items.push({
          index: idx,
          id: `${ch.id}_seg_${pIdx}`,
          chapterIndex: cIdx,
          chapterId: ch.id,
          chapterTitle: ch.title,
          paragraphIndex: pIdx,
          isChapterStart: pIdx === 0,
          text: pText,
        });
      });
      outlineList.push({
        id: ch.id,
        title: ch.title,
        index: cIdx,
        charCount: (ch.content || '').length,
        segmentCount: items.length - startSegmentIndex,
        startSegmentIndex,
      });
    });
    return { items, outlineList };
  }, [book.chapters, book.title, book.description, onLoadSegments, segmentOutline, knownTotalSegments]);

  const effectiveOutline: BookChapterOutline[] = useMemo(() => {
    if (segmentOutline && segmentOutline.length > 0) return segmentOutline;
    if (fallbackLocalSegments) return fallbackLocalSegments.outlineList;
    return (book.chapters || []).map((ch, idx) => ({
      id: ch.id,
      title: ch.title,
      index: idx,
      charCount: (ch.content || '').length,
      segmentCount: 1,
      startSegmentIndex: idx,
    }));
  }, [segmentOutline, fallbackLocalSegments, book.chapters]);

  const totalSegmentCount = useMemo(() => {
    if (fallbackLocalSegments) return Math.max(1, fallbackLocalSegments.items.length);
    if (knownTotalSegments > 0) return knownTotalSegments;
    const outlineSum = effectiveOutline.reduce((acc, ch) => acc + Math.max(1, ch.segmentCount), 0);
    return Math.max(1, outlineSum);
  }, [fallbackLocalSegments, knownTotalSegments, effectiveOutline]);

  const getSegmentAt = useCallback(
    (index: number): BookSegmentItem | undefined => {
      if (fallbackLocalSegments) return fallbackLocalSegments.items[index];
      return segmentsByIndex[index];
    },
    [fallbackLocalSegments, segmentsByIndex]
  );

  // Hydrate chapters from fetched segments so paged / spread / TOC / AI always see loaded text
  const chapters = useMemo(() => {
    const baseChapters =
      book.chapters && book.chapters.length > 0
        ? book.chapters
        : effectiveOutline.map((o) => ({ id: o.id, title: o.title, content: '' }));

    if (!onLoadSegments || Object.keys(segmentsByIndex).length === 0) {
      return baseChapters.length > 0 ? baseChapters : [{ id: 'ch1', title: book.title, content: book.description || '' }];
    }

    const byChapter = new Map<number, BookSegmentItem[]>();
    Object.values(segmentsByIndex).forEach((seg) => {
      const arr = byChapter.get(seg.chapterIndex) || [];
      arr.push(seg);
      byChapter.set(seg.chapterIndex, arr);
    });

    return baseChapters.map((ch, idx) => {
      if (ch.content && ch.content.trim().length > 0) return ch;
      const segs = byChapter.get(idx);
      if (!segs || segs.length === 0) return ch;
      segs.sort((a, b) => a.index - b.index);
      return {
        ...ch,
        content: segs.map((s) => s.text).filter(Boolean).join('\n\n'),
      };
    });
  }, [book.chapters, book.title, book.description, effectiveOutline, onLoadSegments, segmentsByIndex]);

  const activeChapter = chapters[chapterIndex] || chapters[0];

  // Segmented chunk loader (requests chunks of 40 segments cleanly with de-duplication)
  const requestSegmentsAround = useCallback(
    async (startIndex: number, limit = 40) => {
      if (!onLoadSegments || fallbackLocalSegments) return;
      const clampedStart = Math.max(0, Math.min(Math.max(0, totalSegmentCount - 1), startIndex));
      const alignedStart = Math.floor(clampedStart / 40) * 40;
      const endCheck = Math.min(totalSegmentCount, alignedStart + limit);

      // Skip if every segment in this window is already cached
      let missingAny = false;
      for (let i = alignedStart; i < endCheck; i++) {
        if (!segmentsByIndex[i]) {
          missingAny = true;
          break;
        }
      }
      if (!missingAny || inFlightChunkStartsRef.current.has(alignedStart)) return;

      inFlightChunkStartsRef.current.add(alignedStart);
      setLoadingSegmentChunks(true);
      try {
        const res = await onLoadSegments(alignedStart, limit);
        if (res && Array.isArray(res.segments) && res.segments.length > 0) {
          setSegmentsByIndex((prev) => {
            const next = { ...prev };
            for (const s of res.segments) {
              next[s.index] = s;
            }
            return next;
          });
          if (typeof res.totalSegments === 'number' && res.totalSegments > 0) {
            setKnownTotalSegments(res.totalSegments);
          }
        }
      } finally {
        inFlightChunkStartsRef.current.delete(alignedStart);
        if (inFlightChunkStartsRef.current.size === 0) {
          setLoadingSegmentChunks(false);
        }
      }
    },
    [onLoadSegments, fallbackLocalSegments, totalSegmentCount, segmentsByIndex]
  );

  // Ensure active chapter segments are loaded in paged/spread mode as well
  useEffect(() => {
    if (!onLoadSegments || fallbackLocalSegments) return;
    const outlineEntry = effectiveOutline[chapterIndex];
    if (!outlineEntry) return;
    const ch = chapters[chapterIndex];
    if (!ch?.content?.trim()) {
      void requestSegmentsAround(outlineEntry.startSegmentIndex, Math.max(40, outlineEntry.segmentCount));
    }
    // Prefetch upcoming chapter smoothly in the background
    const nextOutline = effectiveOutline[chapterIndex + 1];
    if (nextOutline && !segmentsByIndex[nextOutline.startSegmentIndex]) {
      void requestSegmentsAround(nextOutline.startSegmentIndex, 40);
    }
  }, [chapterIndex, chapters, effectiveOutline, onLoadSegments, fallbackLocalSegments, requestSegmentsAround, segmentsByIndex]);
  const baseTheme = THEME_TOKENS[prefs.theme];
  const theme = useMemo(() => {
    const resolvedBg = prefs.theme === 'custom' ? prefs.customBgColor : baseTheme.bg;
    const resolvedPageBg = prefs.theme === 'custom' ? prefs.customBgColor : baseTheme.pageBg;
    const resolvedInk = prefs.customTextColor || baseTheme.ink;
    return {
      ...baseTheme,
      bg: resolvedBg,
      pageBg: resolvedPageBg,
      ink: resolvedInk,
    };
  }, [baseTheme, prefs.theme, prefs.customBgColor, prefs.customTextColor]);
  const [chromeVisible, setChromeVisible] = useState(true);
  const fontMeta = useMemo(() => {
    if (prefs.font === 'custom') {
      const clean = sanitizeCustomFontName(prefs.customFontFamily || '');
      if (clean) {
        return {
          label: clean,
          sample: 'Aa',
          script: 'system' as const,
          family: `"${clean}", "Noto Serif SC", "Songti SC", "Noto Naskh Arabic", Georgia, serif`,
        };
      }
    }
    const chosen = FONT_STACKS[prefs.font === 'custom' ? 'serif' : prefs.font] || FONT_STACKS.serif;
    // Automatically pair English books with literary Lora/Georgia serif when default Chinese serif is active
    const isEnOnlyBook =
      prefs.font === 'serif' &&
      String(book.language || '').toLowerCase().startsWith('en') &&
      !/[\u4e00-\u9fff\u0600-\u06FF]/.test((activeChapter?.content || '').slice(0, 180));
    if (isEnOnlyBook) {
      return FONT_STACKS.georgia;
    }
    return chosen;
  }, [prefs.font, prefs.customFontFamily, book.language, activeChapter?.content]);
  const autoDetectedRtl = useMemo(
    () =>
      isRtlLanguage(book.language) ||
      isArabicHeavyText(activeChapter.content || '') ||
      isArabicHeavyText(book.title || ''),
    [activeChapter.content, book.language, book.title]
  );
  const rtl = useMemo(() => {
    if (prefs.readingDirection === 'rtl') return true;
    if (prefs.readingDirection === 'ltr') return false;
    return autoDetectedRtl;
  }, [prefs.readingDirection, autoDetectedRtl]);

  const effectiveLayout: AppleLayoutMode =
    prefs.layout === 'spread' && !isDesktopWide ? 'single' : prefs.layout;

  // Persist user typography preferences
  useEffect(() => {
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    } catch {}
  }, [prefs]);

  useEffect(() => {
    const onResize = () => {
      setIsDesktopWide(window.innerWidth >= 1024);
      setViewportHeight(window.innerHeight);
      setViewportWidth(window.innerWidth);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Load fresh annotations from backend when book opens
  useEffect(() => {
    if (book.id.startsWith('local_')) return;
    let cancelled = false;
    fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations`)
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d?.success && Array.isArray(d.annotations)) {
          setAnnotations(d.annotations);
          onAnnotationsChange?.(d.annotations);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [book.id]);

  // 实际版心宽度：整页铺满后 = 容器宽 − 2×页边距（双页减半），上限为 prefs.maxWidth
  const pageMeasureWidth = useMemo(() => {
    const perPage = effectiveLayout === 'spread' ? viewportWidth / 2 : viewportWidth;
    return Math.max(220, Math.min(prefs.maxWidth, perPage - prefs.pageMargin * 2));
  }, [effectiveLayout, viewportWidth, prefs.maxWidth, prefs.pageMargin]);

  // Paginate ALL chapters into a unified whole-book page map calibrated to typography + viewport height
  const allChaptersPages = useMemo(
    () =>
      chapters.map((ch) =>
        paginateChapter(
          ch.content || '',
          prefs.fontSize,
          prefs.lineHeight,
          effectiveLayout === 'spread',
          viewportHeight,
          pageMeasureWidth
        )
      ),
    [chapters, prefs.fontSize, prefs.lineHeight, effectiveLayout, viewportHeight, pageMeasureWidth]
  );

  const flatBookPages = useMemo(() => {
    const flat: Array<{ chapterIndex: number; pageIndex: number }> = [];
    allChaptersPages.forEach((chPages, cIdx) => {
      chPages.forEach((_, pIdx) => {
        flat.push({ chapterIndex: cIdx, pageIndex: pIdx });
      });
    });
    return flat.length > 0 ? flat : [{ chapterIndex: 0, pageIndex: 0 }];
  }, [allChaptersPages]);

  const pages = allChaptersPages[chapterIndex] || [{ index: 0, isChapterStart: true, paragraphs: [''] }];

  // Clamp page index when chapter or font changes
  useEffect(() => {
    if (pageIndex >= pages.length) {
      setPageIndex(Math.max(0, pages.length - 1));
    }
  }, [pages.length, pageIndex]);

  // Snap spread index to even page number
  const spreadLeftIdx = effectiveLayout === 'spread' ? pageIndex - (pageIndex % 2) : pageIndex;
  const spreadRightIdx = effectiveLayout === 'spread' ? spreadLeftIdx + 1 : -1;
  const leftPage = pages[spreadLeftIdx] || pages[0];
  const rightPage = spreadRightIdx >= 0 && spreadRightIdx < pages.length ? pages[spreadRightIdx] : null;

  const globalPageIndex = useMemo(() => {
    const idx = flatBookPages.findIndex(
      (entry) => entry.chapterIndex === chapterIndex && entry.pageIndex === spreadLeftIdx
    );
    return idx >= 0 ? idx : 0;
  }, [flatBookPages, chapterIndex, spreadLeftIdx]);

  const jumpToGlobalPage = useCallback(
    (gIdx: number) => {
      const clamped = Math.max(0, Math.min(flatBookPages.length - 1, gIdx));
      const target = flatBookPages[clamped];
      if (!target) return;
      setChapterIndex(target.chapterIndex);
      setPageIndex(target.pageIndex);
    },
    [flatBookPages]
  );

  // ---- Virtual Scroll Height Layout & Window Calculation ----
  const estimatedSegmentHeight = useMemo(() => {
    const baseFont = rtl ? Math.max(prefs.fontSize + 4, 22) : prefs.fontSize;
    const baseLine = rtl ? Math.max(prefs.lineHeight, 2.3) : prefs.lineHeight;
    return Math.round(baseFont * baseLine * 3.1 + prefs.paragraphSpacing + 18);
  }, [rtl, prefs.fontSize, prefs.lineHeight, prefs.paragraphSpacing]);

  // Reset cached measurements whenever typography or width changes
  useEffect(() => {
    segmentHeightsRef.current.clear();
    setHeightCacheVersion((v) => v + 1);
  }, [prefs.fontSize, prefs.lineHeight, prefs.paragraphSpacing, prefs.maxWidth, prefs.pageMargin, prefs.font]);

  const virtualLayout = useMemo(() => {
    // Depend on heightCacheVersion so prefix sums refresh as items report measured heights
    void heightCacheVersion;
    const offsets = new Float64Array(totalSegmentCount + 1);
    let y = 0;
    for (let i = 0; i < totalSegmentCount; i++) {
      offsets[i] = y;
      const measured = segmentHeightsRef.current.get(i);
      if (measured !== undefined) {
        y += measured;
      } else {
        const seg = getSegmentAt(i);
        const charLen = seg?.text?.length || 140;
        const linesEst = Math.max(1, Math.ceil(charLen / Math.max(20, Math.floor(pageMeasureWidth / (prefs.fontSize * 0.92)))));
        const headerExtra = seg?.isChapterStart ? 116 : 0;
        const baseFont = rtl ? Math.max(prefs.fontSize + 4, 22) : prefs.fontSize;
        const baseLine = rtl ? Math.max(prefs.lineHeight, 2.3) : prefs.lineHeight;
        y += Math.max(48, Math.round(linesEst * baseFont * baseLine + prefs.paragraphSpacing + headerExtra));
      }
    }
    offsets[totalSegmentCount] = y;
    return { offsets, totalHeight: y };
  }, [
    totalSegmentCount,
    heightCacheVersion,
    getSegmentAt,
    estimatedSegmentHeight,
    pageMeasureWidth,
    prefs.fontSize,
    prefs.lineHeight,
    prefs.paragraphSpacing,
    rtl,
  ]);

  const findSegmentIndexForScrollTop = useCallback(
    (scrollTop: number): number => {
      const { offsets } = virtualLayout;
      let lo = 0;
      let hi = Math.max(0, totalSegmentCount - 1);
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (offsets[mid] <= scrollTop) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      return lo;
    },
    [virtualLayout, totalSegmentCount]
  );

  const virtualWindow = useMemo(() => {
    const startIdx = findSegmentIndexForScrollTop(Math.max(0, virtualScrollTop));
    const endY = virtualScrollTop + Math.max(360, virtualViewportHeight);
    let endIdx = startIdx;
    while (endIdx < totalSegmentCount - 1 && virtualLayout.offsets[endIdx] < endY) {
      endIdx++;
    }
    const overscanAbove = 6;
    const overscanBelow = 8;
    const renderStart = Math.max(0, startIdx - overscanAbove);
    const renderEnd = Math.min(totalSegmentCount - 1, endIdx + overscanBelow);
    const topSpacerHeight = virtualLayout.offsets[renderStart] || 0;
    const bottomSpacerHeight = Math.max(
      0,
      virtualLayout.totalHeight - (virtualLayout.offsets[renderEnd + 1] ?? virtualLayout.totalHeight)
    );
    return {
      visibleStart: startIdx,
      visibleEnd: endIdx,
      renderStart,
      renderEnd,
      topSpacerHeight,
      bottomSpacerHeight,
    };
  }, [findSegmentIndexForScrollTop, virtualScrollTop, virtualViewportHeight, totalSegmentCount, virtualLayout]);

  // Trigger segmented prefetch whenever virtual viewport nears unloaded segments
  useEffect(() => {
    if (effectiveLayout !== 'scroll' || !onLoadSegments || fallbackLocalSegments) return;
    const checkStart = Math.max(0, virtualWindow.renderStart);
    const checkEnd = Math.min(totalSegmentCount - 1, virtualWindow.renderEnd + 16);
    for (let i = checkStart; i <= checkEnd; i += 10) {
      if (!segmentsByIndex[i]) {
        void requestSegmentsAround(i, 40);
        break;
      }
    }
    if (!segmentsByIndex[checkEnd]) {
      void requestSegmentsAround(checkEnd, 40);
    }
  }, [
    effectiveLayout,
    onLoadSegments,
    fallbackLocalSegments,
    virtualWindow.renderStart,
    virtualWindow.renderEnd,
    totalSegmentCount,
    segmentsByIndex,
    requestSegmentsAround,
  ]);

  // Measure virtual scroll viewport resize
  useEffect(() => {
    if (effectiveLayout !== 'scroll') return;
    const el = virtualScrollRef.current;
    if (!el) return;
    const updateSize = () => setVirtualViewportHeight(el.clientHeight || 640);
    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [effectiveLayout]);

  // Jump cleanly to any segment index in virtual scroll mode
  const scrollToSegmentIndex = useCallback(
    (targetIdx: number, behavior: ScrollBehavior = 'auto') => {
      const clamped = Math.max(0, Math.min(totalSegmentCount - 1, targetIdx));
      setActiveSegmentIndex(clamped);
      const seg = getSegmentAt(clamped);
      if (seg) {
        setChapterIndex(seg.chapterIndex);
      } else {
        const matchOutline = effectiveOutline.find(
          (o) => clamped >= o.startSegmentIndex && clamped < o.startSegmentIndex + Math.max(1, o.segmentCount)
        );
        if (matchOutline) setChapterIndex(matchOutline.index);
        void requestSegmentsAround(clamped, 40);
      }
      const el = virtualScrollRef.current;
      if (el) {
        const y = virtualLayout.offsets[clamped] || 0;
        el.scrollTo({ top: y, behavior });
        setVirtualScrollTop(y);
      }
    },
    [totalSegmentCount, getSegmentAt, effectiveOutline, requestSegmentsAround, virtualLayout.offsets]
  );

  const jumpToChapter = useCallback(
    (targetChapterIdx: number) => {
      const clamped = Math.max(0, Math.min(chapters.length - 1, targetChapterIdx));
      setChapterIndex(clamped);
      setPageIndex(0);
      const outlineEntry = effectiveOutline[clamped];
      if (outlineEntry) {
        void requestSegmentsAround(outlineEntry.startSegmentIndex, Math.max(40, outlineEntry.segmentCount));
        if (effectiveLayout === 'scroll') {
          window.requestAnimationFrame(() => {
            scrollToSegmentIndex(outlineEntry.startSegmentIndex, 'smooth');
          });
        }
      }
    },
    [chapters.length, effectiveOutline, requestSegmentsAround, effectiveLayout, scrollToSegmentIndex]
  );

  // Restore exact saved segment/scroll position once when entering virtual scroll mode
  useEffect(() => {
    if (effectiveLayout !== 'scroll' || restoredInitialScrollRef.current) return;
    const el = virtualScrollRef.current;
    if (!el) return;
    restoredInitialScrollRef.current = true;

    let targetSeg = 0;
    if (typeof initialSegmentIndex === 'number' && initialSegmentIndex > 0) {
      targetSeg = Math.min(totalSegmentCount - 1, initialSegmentIndex);
    } else if (initialChapterIndex > 0 && effectiveOutline[initialChapterIndex]) {
      targetSeg = effectiveOutline[initialChapterIndex].startSegmentIndex;
    } else if (typeof initialScrollRatio === 'number' && initialScrollRatio > 0.01) {
      targetSeg = Math.min(totalSegmentCount - 1, Math.floor(initialScrollRatio * totalSegmentCount));
    }

    if (targetSeg > 0) {
      void requestSegmentsAround(targetSeg, 40);
      window.requestAnimationFrame(() => {
        const y = virtualLayout.offsets[targetSeg] || 0;
        el.scrollTo({ top: y, behavior: 'auto' });
        setVirtualScrollTop(y);
        setActiveSegmentIndex(targetSeg);
      });
    }
  }, [
    effectiveLayout,
    initialSegmentIndex,
    initialChapterIndex,
    initialScrollRatio,
    totalSegmentCount,
    effectiveOutline,
    requestSegmentsAround,
    virtualLayout.offsets,
  ]);

  const handleVirtualScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const target = e.currentTarget;
      const top = target.scrollTop;
      const maxScroll = Math.max(1, target.scrollHeight - target.clientHeight);
      const ratio = Math.min(1, Math.max(0, top / maxScroll));
      setVirtualScrollTop(top);
      setScrollRatioState(ratio);

      const visIdx = findSegmentIndexForScrollTop(top + 24);
      setActiveSegmentIndex(visIdx);
      const seg = getSegmentAt(visIdx);
      if (seg && seg.chapterIndex !== chapterIndex) {
        setChapterIndex(seg.chapterIndex);
      } else if (!seg) {
        const outlineMatch = effectiveOutline.find(
          (o) => visIdx >= o.startSegmentIndex && visIdx < o.startSegmentIndex + Math.max(1, o.segmentCount)
        );
        if (outlineMatch && outlineMatch.index !== chapterIndex) {
          setChapterIndex(outlineMatch.index);
        }
      }
    },
    [findSegmentIndexForScrollTop, getSegmentAt, chapterIndex, effectiveOutline]
  );

  const measureSegmentNode = useCallback((index: number, node: HTMLElement | null) => {
    if (!node) return;
    const h = Math.ceil(node.getBoundingClientRect().height);
    if (h > 0) {
      const prev = segmentHeightsRef.current.get(index);
      if (prev === undefined || Math.abs(prev - h) > 3) {
        segmentHeightsRef.current.set(index, h);
        setHeightCacheVersion((v) => v + 1);
      }
    }
  }, []);

  // Overall reading progress percentage across entire book (works accurately in BOTH scroll & paged modes)
  const progressPercent = useMemo(() => {
    if (effectiveLayout === 'scroll') {
      if (totalSegmentCount <= 1) return Math.max(1, Math.round(scrollRatioState * 100));
      const segPct = ((activeSegmentIndex + 1) / totalSegmentCount) * 100;
      const combined = Math.max(segPct, scrollRatioState * 100);
      return Math.min(100, Math.max(1, Math.round(combined)));
    }
    const total = ((globalPageIndex + 1) / Math.max(1, flatBookPages.length)) * 100;
    return Math.min(100, Math.max(1, Math.round(total)));
  }, [effectiveLayout, totalSegmentCount, activeSegmentIndex, scrollRatioState, globalPageIndex, flatBookPages.length]);

  const minutesLeftInChapter = useMemo(() => {
    const remainingPages = Math.max(0, pages.length - (effectiveLayout === 'spread' ? spreadLeftIdx + 2 : pageIndex + 1));
    const remainingChars = pages
      .slice(pages.length - remainingPages)
      .reduce((acc, p) => acc + p.paragraphs.join('').length, 0);
    return Math.max(1, Math.ceil(remainingChars / 380));
  }, [pages, pageIndex, spreadLeftIdx, effectiveLayout]);

  // Keep latest progress payload in a ref so pagehide/visibilitychange/unmount always flush exact position
  const latestProgressPayloadRef = useRef({
    progressPercent: 1,
    chapterId: activeChapter?.id || '',
    chapterTitle: activeChapter?.title || '',
    pageNumber: 1,
    totalPages: 1,
    scrollRatio: 0,
    segmentIndex: 0,
  });

  useEffect(() => {
    latestProgressPayloadRef.current = {
      progressPercent,
      chapterId: activeChapter?.id || '',
      chapterTitle: activeChapter?.title || '',
      pageNumber: effectiveLayout === 'scroll' ? chapterIndex + 1 : globalPageIndex + 1,
      totalPages: effectiveLayout === 'scroll' ? chapters.length : flatBookPages.length,
      scrollRatio: effectiveLayout === 'scroll' ? scrollRatioState : Math.max(0, Math.min(1, progressPercent / 100)),
      segmentIndex: activeSegmentIndex,
    };
  }, [
    progressPercent,
    activeChapter?.id,
    activeChapter?.title,
    effectiveLayout,
    chapterIndex,
    globalPageIndex,
    chapters.length,
    flatBookPages.length,
    scrollRatioState,
    activeSegmentIndex,
  ]);

  // ONE LEARNING LOOP：阅读同步到 AI 中心（2.5s 防抖，静默上报正在看的书、章节与当前页片段）
  useEffect(() => {
    if (!book?.title) return;
    const timer = window.setTimeout(() => {
      const payload = latestProgressPayloadRef.current;
      const pageSnippet = (currentVisiblePageText || activeChapter?.content || '').trim().slice(0, 650);
      void fetch('/api/learning-loop/reading-event', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId: book.id,
          bookTitle: book.title,
          author: book.author || '',
          chapterTitle: payload.chapterTitle || activeChapter?.title || '',
          pageNumber: payload.pageNumber,
          percent: payload.progressPercent,
          excerpt: pageSnippet,
          eventKind: 'read',
        }),
      }).catch(() => {});
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [book?.id, book?.title, book?.author, activeChapter?.id, activeChapter?.title, globalPageIndex, chapterIndex]);

  const sessionStartPageRef = useRef<number | null>(null);
  const visitedExcerptsRef = useRef<Map<number, { title: string; text: string }>>(new Map());

  useEffect(() => {
    const p = latestProgressPayloadRef.current;
    if (sessionStartPageRef.current === null && p.pageNumber >= 1) {
      sessionStartPageRef.current = p.pageNumber;
    }
    const ch = chapters[chapterIndex];
    const chContent = String(ch?.content || '').trim();
    if (p.pageNumber >= 1 && chContent.length >= 20) {
      if (visitedExcerptsRef.current.size >= 40 && !visitedExcerptsRef.current.has(p.pageNumber)) {
        const firstKey = visitedExcerptsRef.current.keys().next().value;
        if (firstKey !== undefined) visitedExcerptsRef.current.delete(firstKey);
      }
      visitedExcerptsRef.current.set(p.pageNumber, {
        title: ch?.title || `第 ${p.pageNumber} 页`,
        text: chContent.slice(0, 1400),
      });
    }
  }, [chapterIndex, globalPageIndex, activeSegmentIndex, chapters]);

  const flushProgressToServer = useCallback(
    (keepalive = false) => {
      const p = latestProgressPayloadRef.current;
      onSaveProgress(p.progressPercent, p.chapterId, p.chapterTitle, {
        pageNumber: p.pageNumber,
        totalPages: p.totalPages,
        scrollRatio: p.scrollRatio,
        segmentIndex: p.segmentIndex,
        keepalive,
      });
      const existing = loadBookProgress(book.id);
      saveBookProgress({
        bookKey: book.id,
        title: book.title,
        pageNumber: p.pageNumber,
        totalPages: p.totalPages,
        scrollRatio: p.scrollRatio,
        progressPct: p.progressPercent,
        bookmarks: existing?.bookmarks || [],
        updatedAt: new Date().toISOString(),
      });
    },
    [onSaveProgress, book.id, book.title]
  );

  const handleCloseWithSummary = useCallback(() => {
    flushProgressToServer(true);
    stopSpiritSpeech();
    if (onSessionExitSummary) {
      const p = latestProgressPayloadRef.current;
      const startPage = Math.max(1, sessionStartPageRef.current ?? p.pageNumber);
      const endPage = Math.max(startPage, p.pageNumber);
      const pagesRead = Math.max(visitedExcerptsRef.current.size, endPage - startPage + 1);
      if (pagesRead >= 2 || endPage !== startPage) {
        const entries = Array.from(visitedExcerptsRef.current.entries())
          .sort((a, b) => a[0] - b[0])
          .slice(0, 7)
          .map(([pg, v]) => `【${v.title} · 第 ${pg} 节/页】\n${v.text}`);
        onSessionExitSummary({
          bookId: book.id,
          bookTitle: book.title,
          author: book.author,
          coverImage: book.coverImage,
          formatType: 'ebook',
          startPage,
          endPage,
          pagesRead,
          totalPages: p.totalPages,
          progressPct: p.progressPercent,
          excerpt: entries.join('\n\n').slice(0, 8000),
        });
      }
    }
    onClose();
  }, [flushProgressToServer, onSessionExitSummary, onClose, book.id, book.title, book.author, book.coverImage]);

  // Debounced automatic progress persistence to server + local history
  useEffect(() => {
    setSyncState('saving');
    const timer = window.setTimeout(() => {
      flushProgressToServer(false);
      setSyncState('saved');
    }, 900);
    return () => clearTimeout(timer);
  }, [
    progressPercent,
    activeChapter?.id,
    activeSegmentIndex,
    globalPageIndex,
    flushProgressToServer,
  ]);

  // Guaranteed flush on pagehide, tab hidden, or reader unmount
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushProgressToServer(true);
      }
    };
    const onPageHide = () => {
      flushProgressToServer(true);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      flushProgressToServer(true);
    };
  }, [flushProgressToServer]);

  // Stop voice on unmount
  useEffect(() => {
    return () => {
      stopSpiritSpeech();
    };
  }, []);

  const flashToast = useCallback((msg: string) => {
    setStatusToast(msg);
    window.setTimeout(() => {
      setStatusToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  const recordJumpBack = useCallback(() => {
    const label =
      effectiveLayout === 'scroll'
        ? isZh
          ? `第 ${chapterIndex + 1} 章`
          : `Ch ${chapterIndex + 1}`
        : isZh
          ? `第 ${globalPageIndex + 1} 页`
          : `p. ${globalPageIndex + 1}`;
    setJumpBackPoint({
      chapterIndex,
      pageIndex: spreadLeftIdx,
      segmentIndex: activeSegmentIndex,
      label,
    });
  }, [effectiveLayout, isZh, chapterIndex, globalPageIndex, spreadLeftIdx, activeSegmentIndex]);

  const handleJumpBack = useCallback(() => {
    if (!jumpBackPoint) return;
    setChapterIndex(jumpBackPoint.chapterIndex);
    setPageIndex(jumpBackPoint.pageIndex);
    if (effectiveLayout === 'scroll') {
      scrollToSegmentIndex(jumpBackPoint.segmentIndex, 'smooth');
    }
    setJumpBackPoint(null);
    flashToast(isZh ? '已返回跳转前位置' : 'Returned to previous spot');
  }, [jumpBackPoint, effectiveLayout, scrollToSegmentIndex, flashToast, isZh]);

  // Round 1B：引用跳转——点 AI 回答的引用卡，跳回原文段。
  // 两段式：先在已加载段里按引文找；找不到则拉取引文所在章节的段，加载后重试；
  // 章节段全加载仍找不到时退到跳章节。跳转前记返回点（复用 jumpBackPoint）。
  const citationJumpStateRef = useRef<{ nonce: number; stage: 'init' | 'loading' | 'done' }>({ nonce: 0, stage: 'done' });
  useEffect(() => {
    if (!citationJumpRequest) return;
    const state = citationJumpStateRef.current;
    if (state.nonce !== citationJumpRequest.nonce) {
      state.nonce = citationJumpRequest.nonce;
      state.stage = 'init';
    }
    if (state.stage === 'done') return;

    const needle = String(citationJumpRequest.quote || '').replace(/\s+/g, '').slice(0, 40);
    const findInRange = (start: number, end: number): number => {
      if (!needle) return -1;
      for (let i = start; i < end; i++) {
        const seg = getSegmentAt(i);
        if (seg && seg.text.replace(/\s+/g, '').includes(needle)) return i;
      }
      return -1;
    };
    const scrollToFound = (idx: number) => {
      if (effectiveLayout === 'scroll') {
        scrollToSegmentIndex(idx, 'smooth');
      } else {
        const seg = getSegmentAt(idx);
        if (seg) setChapterIndex(seg.chapterIndex);
        scrollToSegmentIndex(idx, 'auto');
      }
      flashToast(isZh ? '已跳到引用原文' : 'Jumped to the cited passage');
      state.stage = 'done';
    };

    if (state.stage === 'init') {
      recordJumpBack();
      const found = findInRange(0, totalSegmentCount);
      if (found >= 0) {
        scrollToFound(found);
        return;
      }
      const entry = citationJumpRequest.chapterId
        ? effectiveOutline.find((o) => o.id === citationJumpRequest.chapterId)
        : undefined;
      if (entry) {
        state.stage = 'loading';
        void requestSegmentsAround(entry.startSegmentIndex, Math.max(40, entry.segmentCount));
        return;
      }
      flashToast(isZh ? '没找到引用位置' : 'Cited passage not found');
      state.stage = 'done';
      return;
    }

    // stage === 'loading'：章节段陆续到达后重试
    const entry = citationJumpRequest.chapterId
      ? effectiveOutline.find((o) => o.id === citationJumpRequest.chapterId)
      : undefined;
    if (!entry) {
      state.stage = 'done';
      return;
    }
    const start = entry.startSegmentIndex;
    const end = start + Math.max(1, entry.segmentCount);
    const found = findInRange(start, end);
    if (found >= 0) {
      scrollToFound(found);
      return;
    }
    let allLoaded = true;
    for (let i = start; i < end; i++) {
      if (!getSegmentAt(i)) {
        allLoaded = false;
        break;
      }
    }
    if (allLoaded) {
      jumpToChapter(entry.index);
      flashToast(isZh ? '已跳到引用所在章节' : 'Jumped to the cited chapter');
      state.stage = 'done';
    }
  }, [
    citationJumpRequest,
    segmentsByIndex,
    getSegmentAt,
    effectiveOutline,
    totalSegmentCount,
    requestSegmentsAround,
    scrollToSegmentIndex,
    jumpToChapter,
    recordJumpBack,
    flashToast,
    effectiveLayout,
    isZh,
  ]);

  const handleCopyQuoteWithCitation = useCallback(async () => {
    const clean = selectedText.trim();
    if (!clean) return;
    const formatted = isZh
      ? `“${clean}”\n——《${book.title}》· ${activeChapter.title}`
      : `“${clean}”\n— ${book.title} · ${activeChapter.title}`;
    try {
      await navigator.clipboard.writeText(formatted);
      flashToast(isZh ? '已复制引文及书目出处' : 'Copied quote with citation');
    } catch {
      flashToast(isZh ? '复制失败，请手动选择复制' : 'Copy unavailable');
    }
  }, [selectedText, isZh, book.title, activeChapter.title, flashToast]);

  // Auto-Scroll Cruise RAF loop (Scroll Mode)
  useEffect(() => {
    if (!autoScrolling || effectiveLayout !== 'scroll') return;
    const el = virtualScrollRef.current;
    if (!el) return;
    let rafId = 0;
    let lastTs = performance.now();
    const step = (now: number) => {
      const dt = Math.min(64, now - lastTs);
      lastTs = now;
      const pxPerSec = 34 * (prefs.autoScrollSpeed || 1.0);
      const nextTop = el.scrollTop + (pxPerSec * dt) / 1000;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      if (nextTop >= maxScroll - 1) {
        el.scrollTop = maxScroll;
        setAutoScrolling(false);
        return;
      }
      el.scrollTop = nextTop;
      rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [autoScrolling, effectiveLayout, prefs.autoScrollSpeed]);

  useEffect(() => {
    if (effectiveLayout !== 'scroll' && autoScrolling) {
      setAutoScrolling(false);
    }
  }, [effectiveLayout, autoScrolling]);

  const pageStep = effectiveLayout === 'spread' ? 2 : 1;
  const canGoNext = spreadLeftIdx + pageStep < pages.length || chapterIndex < chapters.length - 1;
  const canGoPrev = spreadLeftIdx - pageStep >= 0 || chapterIndex > 0;

  // 真正落页（viaCurl 时不再叠加旧的淡入动画，卷页本身就是动画）
  const commitNext = useCallback(
    (viaCurl = false) => {
      const step = effectiveLayout === 'spread' ? 2 : 1;
      if (spreadLeftIdx + step < pages.length) {
        if (!viaCurl) setPageTurnAnim((prev) => ({ dir: 1, seq: prev.seq + 1 }));
        setPageIndex(spreadLeftIdx + step);
      } else if (chapterIndex < chapters.length - 1) {
        if (!viaCurl) setPageTurnAnim((prev) => ({ dir: 1, seq: prev.seq + 1 }));
        setChapterIndex((c) => c + 1);
        setPageIndex(0);
      }
    },
    [effectiveLayout, spreadLeftIdx, pages.length, chapterIndex, chapters.length]
  );

  const commitPrev = useCallback(
    (viaCurl = false) => {
      const step = effectiveLayout === 'spread' ? 2 : 1;
      if (spreadLeftIdx - step >= 0) {
        if (!viaCurl) setPageTurnAnim((prev) => ({ dir: -1, seq: prev.seq + 1 }));
        setPageIndex(spreadLeftIdx - step);
      } else if (chapterIndex > 0) {
        const prevChPages = allChaptersPages[chapterIndex - 1] || [];
        if (!viaCurl) setPageTurnAnim((prev) => ({ dir: -1, seq: prev.seq + 1 }));
        setChapterIndex((c) => c - 1);
        setPageIndex(Math.max(0, prevChPages.length - 1));
      }
    },
    [effectiveLayout, spreadLeftIdx, chapterIndex, allChaptersPages]
  );

  const finalizeCurl = useCallback(() => {
    const c = curlRef.current;
    if (!c) return;
    if (curlFinalizeTimerRef.current !== null) {
      window.clearTimeout(curlFinalizeTimerRef.current);
      curlFinalizeTimerRef.current = null;
    }
    setCurl(null);
    if (c.target === 1) {
      if (c.dir === 1) commitNext(true);
      else commitPrev(true);
    }
  }, [commitNext, commitPrev]);

  const armCurlFinalizeFallback = useCallback(
    (ms: number) => {
      if (curlFinalizeTimerRef.current !== null) window.clearTimeout(curlFinalizeTimerRef.current);
      curlFinalizeTimerRef.current = window.setTimeout(() => finalizeCurl(), ms);
    },
    [finalizeCurl]
  );

  // 点击/键盘/底栏翻页：跑一遍固定时长的卷页动画（reduced-motion 时直接落页）
  const turnPage = useCallback(
    (dir: 1 | -1) => {
      if (effectiveLayout === 'scroll' || curlRef.current) return;
      if (dir === 1 ? !canGoNext : !canGoPrev) return;
      if (reducedMotionRef.current) {
        if (dir === 1) commitNext();
        else commitPrev();
        return;
      }
      setCurl({ dir, progress: 0, cornerTilt: 0, phase: 'auto', target: 1 });
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setCurl((c) => (c && c.phase === 'auto' ? { ...c, progress: 1 } : c));
          armCurlFinalizeFallback(900);
        });
      });
    },
    [effectiveLayout, canGoNext, canGoPrev, commitNext, commitPrev, armCurlFinalizeFallback]
  );

  const goNextPage = useCallback(() => turnPage(1), [turnPage]);
  const goPrevPage = useCallback(() => turnPage(-1), [turnPage]);

  // ---- 仿真翻页场景计算（按全书页序取当前/目标页，跨章也成立） ----
  const pageAtGlobal = useCallback(
    (gIdx: number) => {
      if (gIdx < 0 || gIdx >= flatBookPages.length) return null;
      const entry = flatBookPages[gIdx];
      const page = allChaptersPages[entry.chapterIndex]?.[entry.pageIndex];
      if (!page) return null;
      return { chIdx: entry.chapterIndex, pgIdx: entry.pageIndex, page, label: gIdx + 1 };
    },
    [flatBookPages, allChaptersPages]
  );

  type CurlPageRef = NonNullable<ReturnType<typeof pageAtGlobal>>;
  const getCurlScene = useCallback(
    (dir: 1 | -1) => {
      const step = effectiveLayout === 'spread' ? 2 : 1;
      const g = globalPageIndex;
      const A = pageAtGlobal(g);
      const B = pageAtGlobal(g + 1);
      const TA = pageAtGlobal(g + dir * step);
      const TB = pageAtGlobal(g + dir * step + 1);
      if (!A || !TA) return null;
      const spread = effectiveLayout === 'spread';
      // 视觉左右页（RTL 时 A 在右、B 在左）
      const curVisualLeft: CurlPageRef | null = rtl ? B : A;
      const curVisualRight: CurlPageRef | null = rtl ? A : B;
      const tgtVisualLeft: CurlPageRef | null = rtl ? TB : TA;
      const tgtVisualRight: CurlPageRef | null = rtl ? TA : TB;
      if (!spread) {
        const origin = rtl ? 'right center' : 'left center';
        const nextFrom = 0;
        const nextTo = rtl ? 180 : -180;
        return {
          spread: false as const,
          under: dir === 1 ? TA : A,
          leaf: dir === 1 ? A : TA,
          backPage: null as CurlPageRef | null,
          backGhost: (dir === 1 ? A : TA) as CurlPageRef | null,
          leafSide: 'full' as const,
          origin,
          angleFrom: dir === 1 ? nextFrom : nextTo,
          angleTo: dir === 1 ? nextTo : nextFrom,
        };
      }
      if (dir === 1) {
        // 下一页：翻阅读序靠后的那一页（视觉上 LTR 右页 / RTL 左页）
        return {
          spread: true as const,
          underLeft: rtl ? tgtVisualLeft : curVisualLeft,
          underRight: rtl ? curVisualRight : tgtVisualRight,
          leaf: (rtl ? curVisualLeft : curVisualRight) as CurlPageRef | null,
          backPage: (rtl ? tgtVisualRight : tgtVisualLeft) as CurlPageRef | null,
          backGhost: null as CurlPageRef | null,
          leafSide: (rtl ? 'left' : 'right') as 'left' | 'right',
          origin: rtl ? 'right center' : 'left center',
          angleFrom: 0,
          angleTo: rtl ? 180 : -180,
        };
      }
      // 上一页：翻阅读序靠前的那一页（视觉上 LTR 左页 / RTL 右页）
      return {
        spread: true as const,
        underLeft: rtl ? curVisualLeft : tgtVisualLeft,
        underRight: rtl ? tgtVisualRight : curVisualRight,
        leaf: (rtl ? curVisualRight : curVisualLeft) as CurlPageRef | null,
        backPage: (rtl ? tgtVisualLeft : tgtVisualRight) as CurlPageRef | null,
        backGhost: null as CurlPageRef | null,
        leafSide: (rtl ? 'right' : 'left') as 'left' | 'right',
        origin: rtl ? 'left center' : 'right center',
        angleFrom: 0,
        angleTo: rtl ? -180 : 180,
      };
    },
    [effectiveLayout, globalPageIndex, pageAtGlobal, rtl]
  );

  // ---- 拖拽翻页指针处理：折痕跟手、角部倾斜、过中线/速度判定、边缘点按翻页 ----
  const handlePaperPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (effectiveLayout === 'scroll' || curlRef.current) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea, [role="dialog"]')) return;
    paperDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastT: performance.now(),
      velocity: 0,
      started: false,
      dir: 1,
      cornerTilt: 0,
    };
  };

  const handlePaperPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = paperDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      paperDragRef.current = null;
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const leafWidth = Math.max(80, rect.width * (effectiveLayout === 'spread' ? 0.5 : 1));
    const progressOf = (dir: 1 | -1) => {
      const turnDx = dir === 1 ? (rtl ? dx : -dx) : rtl ? -dx : dx;
      return Math.min(1, Math.max(0, turnDx / leafWidth));
    };
    if (!drag.started) {
      const relStartX = (drag.startX - rect.left) / Math.max(1, rect.width);
      const startInEdge = relStartX < 0.18 || relStartX > 0.82;
      // 鼠标拖拽要留给选字：只有从边缘起拖才翻页；触摸/笔全屏可拖
      if (e.pointerType === 'mouse' && !startInEdge) return;
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      const dir: 1 | -1 = dx < 0 ? (rtl ? -1 : 1) : rtl ? 1 : -1;
      if (dir === 1 ? !canGoNext : !canGoPrev) {
        paperDragRef.current = null;
        return;
      }
      const relStartY = (drag.startY - rect.top) / Math.max(1, rect.height);
      drag.started = true;
      drag.dir = dir;
      drag.cornerTilt = relStartY < 0.33 ? -1 : relStartY > 0.67 ? 1 : 0;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {}
      suppressClickRef.current = true;
      setCurl({ dir, progress: progressOf(dir), cornerTilt: drag.cornerTilt, phase: 'drag', target: 0 });
      return;
    }
    const now = performance.now();
    const dt = Math.max(1, now - drag.lastT);
    drag.velocity = drag.velocity * 0.6 + ((e.clientX - drag.lastX) / dt) * 0.4;
    drag.lastX = e.clientX;
    drag.lastT = now;
    setCurl((c) => (c && c.phase === 'drag' ? { ...c, progress: progressOf(c.dir) } : c));
  };

  const handlePaperPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = paperDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    paperDragRef.current = null;
    const rect = e.currentTarget.getBoundingClientRect();
    if (drag.started) {
      const c = curlRef.current;
      if (!c) return;
      const turnVel = c.dir === 1 ? (rtl ? drag.velocity : -drag.velocity) : rtl ? -drag.velocity : drag.velocity;
      const complete = c.progress > 0.5 || turnVel > 0.45;
      setCurl({ ...c, phase: 'settle', target: complete ? 1 : 0, progress: complete ? 1 : 0 });
      armCurlFinalizeFallback(650);
      return;
    }
    // 轻点：边缘 12% 翻页（中央留给点词查词/显隐控件）
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) return;
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (relX < 0.12 || relX > 0.88) {
      const dir: 1 | -1 = relX < 0.12 ? (rtl ? 1 : -1) : rtl ? -1 : 1;
      suppressClickRef.current = true;
      turnPage(dir);
    }
  };

  const handlePaperPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = paperDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    paperDragRef.current = null;
    const c = curlRef.current;
    if (drag.started && c) {
      setCurl({ ...c, phase: 'settle', target: 0, progress: 0 });
      armCurlFinalizeFallback(650);
    }
  };

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        if (lookupWord || pageAiOpen || appearanceOpen || drawerOpen || searchOpen || aiOpen || selectedText) {
          setLookupWord(null);
          setPageAiOpen(false);
          setAppearanceOpen(false);
          setDrawerOpen(false);
          setSearchOpen(false);
          setAiOpen(false);
          setSelectedText('');
          setShowNoteComposer(false);
        } else {
          handleCloseWithSummary();
        }
      } else if (effectiveLayout !== 'scroll') {
        if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') {
          e.preventDefault();
          if (rtl) goPrevPage();
          else goNextPage();
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          if (rtl) goNextPage();
          else goPrevPage();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lookupWord, pageAiOpen, appearanceOpen, drawerOpen, searchOpen, aiOpen, selectedText, effectiveLayout, rtl, goNextPage, goPrevPage, onClose]);

  const currentChapterAnnotations = useMemo(
    () => annotations.filter((a) => a.chapterId === activeChapter.id),
    [annotations, activeChapter.id]
  );

  const bookmarks = useMemo(
    () => annotations.filter((a) => a.kind === 'bookmark' || a.selectedText?.startsWith('书签：')),
    [annotations]
  );

  const highlightsAndNotes = useMemo(
    () => annotations.filter((a) => a.kind !== 'bookmark' && !a.selectedText?.startsWith('书签：')),
    [annotations]
  );

  const activeBookmark = useMemo(
    () =>
      bookmarks.find(
        (b) =>
          b.chapterId === activeChapter.id &&
          (typeof b.pageIndex !== 'number' || b.pageIndex === spreadLeftIdx)
      ) || null,
    [bookmarks, activeChapter.id, spreadLeftIdx]
  );

  const toggleBookmark = async () => {
    if (activeBookmark) {
      try {
        await fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations/${encodeURIComponent(activeBookmark.id)}`, {
          method: 'DELETE',
        });
      } catch {}
      const next = annotations.filter((a) => a.id !== activeBookmark.id);
      setAnnotations(next);
      onAnnotationsChange?.(next);
      flashToast(isZh ? '已移除本页书签' : 'Bookmark removed');
      return;
    }

    const snippet = leftPage?.paragraphs[0]?.slice(0, 42) || activeChapter.title;
    try {
      const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chapterId: activeChapter.id,
          selectedText: `书签：${activeChapter.title}`,
          note: `第 ${spreadLeftIdx + 1} 页 · ${snippet}…`,
          kind: 'bookmark',
          pageIndex: spreadLeftIdx,
        }),
      });
      const data = await res.json();
      if (data?.success && data.annotation) {
        const next = [data.annotation, ...annotations];
        setAnnotations(next);
        onAnnotationsChange?.(next);
        flashToast(isZh ? '已添加 Apple 书签' : 'Bookmark added');
      }
    } catch {
      flashToast(isZh ? '书签保存失败' : 'Failed to save bookmark');
    }
  };

  const handleSaveHighlight = async (color: HighlightColor, customNote = '', explanation?: string) => {
    const clean = selectedText.trim();
    if (!clean) return;
    try {
      const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chapterId: activeChapter.id,
          selectedText: clean,
          note: customNote.trim(),
          aiExplanation: explanation,
          color,
          kind: customNote.trim() ? 'note' : 'highlight',
          pageIndex: spreadLeftIdx,
        }),
      });
      const data = await res.json();
      if (data?.success && data.annotation) {
        const next = [data.annotation, ...annotations];
        setAnnotations(next);
        onAnnotationsChange?.(next);
        setNoteDraft('');
        setShowNoteComposer(false);
        if (!aiOpen) setSelectedText('');
        window.getSelection()?.removeAllRanges();
        flashToast(customNote.trim() ? (isZh ? '已保存笔记与高亮' : 'Note & highlight saved') : isZh ? '已高亮标注' : 'Highlighted');
        // 同步高亮与读书笔记到学习闭环，供 AI 中心感知与出复习卷
        void fetch('/api/learning-loop/reading-event', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookId: book.id,
            bookTitle: book.title,
            author: book.author || '',
            chapterTitle: activeChapter.title,
            pageNumber: globalPageIndex + 1,
            percent: progressPercent,
            excerpt: clean,
            note: customNote.trim(),
            eventKind: customNote.trim() ? 'note' : 'highlight',
          }),
        }).catch(() => {});
      }
    } catch {
      flashToast(isZh ? '标注保存失败' : 'Failed to save highlight');
    }
  };

  const handleDeleteAnnotation = async (annId: string) => {
    try {
      await fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations/${encodeURIComponent(annId)}`, {
        method: 'DELETE',
      });
    } catch {}
    const next = annotations.filter((a) => a.id !== annId);
    setAnnotations(next);
    onAnnotationsChange?.(next);
  };

  // 阅读器打开时伙伴改坐书页上，悬浮入口先藏起来（关阅读器恢复）
  useEffect(() => {
    window.dispatchEvent(new Event('one-reader-open'));
    window.dispatchEvent(new CustomEvent('one-activity-detail', { detail: { detail: `在书库看《${book.title}》` } }));
    return () => {
      window.dispatchEvent(new Event('one-reader-close'));
    };
  }, []);

  const handleAiExplain = async () => {
    const passage = selectedText.trim() || leftPage?.paragraphs[0] || activeChapter.title;
    if (!passage) return;
    await runAiExplain(passage);
  };

  // 点书页上坐着的伙伴：分析当前这一页（整页正文）
  const currentPageText = () =>
    [...(leftPage?.paragraphs || []), ...(rightPage?.paragraphs || [])]
      .join('\n\n')
      .trim()
      .slice(0, 4000);

  const handleAnalyzeCurrentPage = async () => {
    const passage = currentPageText() || leftPage?.paragraphs[0] || activeChapter.title;
    if (!passage) return;
    await runAiExplain(passage);
  };

  // 问伙伴：拿着当前这一页的内容，直接向伙伴提问（走 deep-explain 的 question 参数）
  const handleAskCompanion = async () => {
    const question = companionQuestion.trim();
    if (!question || aiLoading) return;
    const passage = currentPageText() || (activeChapter.content || '').slice(0, 4000) || activeChapter.title;
    setAiOpen(true);
    setAiLoading(true);
    setAiAnswer(null);
    setAiCitation(null);
    try {
      const res = await fetch('/api/library/ai/deep-explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId: book.id,
          title: `${book.title} · ${activeChapter.title}`,
          chapterTitle: activeChapter.title,
          chapterIndex,
          passage,
          question,
          pageNumber: spreadLeftIdx + 1,
          lang: isZh ? 'zh' : 'en',
        }),
      });
      const data = await res.json();
      if (data?.success && data.explanation) {
        setAiAnswer(data.explanation);
        setCompanionQuestion('');
      } else {
        setAiAnswer(data?.error || (isZh ? '暂时没能回答，请稍后再试。' : 'Could not answer right now.'));
      }
    } catch {
      setAiAnswer(isZh ? '网络暂时波动，请稍后重试。' : 'Network error, please retry.');
    } finally {
      setAiLoading(false);
    }
  };

  const runAiExplain = async (passage: string) => {
    setAiOpen(true);
    setAiLoading(true);
    setAiAnswer(null);
    setAiCitation(null);
    try {
      if (!book.id.startsWith('local_')) {
        const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/ai-reading`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chapterId: activeChapter.id,
            selectedText: passage,
            mode: 'explain',
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.success && data.answer) {
            setAiAnswer(data.answer);
            setAiCitation(data.citation || null);
            return;
          }
        }
      }

      // Direct stateless fallback (works instantaneously on local files, code, docs, and archives)
      const fallbackRes = await fetch('/api/library/ai/deep-explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId: book.id,
          title: `${book.title} · ${activeChapter.title}`,
          chapterTitle: activeChapter.title,
          chapterIndex,
          passage,
          pageNumber: spreadLeftIdx + 1,
          lang: isZh ? 'zh' : 'en',
        }),
      });
      const fallbackData = await fallbackRes.json();
      if (fallbackData?.success && fallbackData.explanation) {
        setAiAnswer(fallbackData.explanation);
      } else {
        setAiAnswer(fallbackData?.error || (isZh ? '暂时未能生成 AI 伴读解析，请稍后再试。' : 'Could not generate AI insight right now.'));
      }
    } catch {
      setAiAnswer(isZh ? '网络暂时波动，请稍后重试。' : 'Network error, please retry.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleToggleReadAloud = async (overrideText?: string) => {
    if (isSpeaking && !overrideText) {
      readAloudRunIdRef.current += 1;
      stopSpiritSpeech();
      stopExpressiveSpeech();
      setIsSpeaking(false);
      return;
    }
    const rawPageText =
      overrideText?.trim() ||
      (effectiveLayout === 'scroll'
        ? (activeChapter.content || '').slice(0, 3200)
        : [
            ...(leftPage?.paragraphs || []),
            ...(rightPage?.paragraphs || []),
          ]
            .join('\n')
            .slice(0, 3200));
    const chunks = splitTextForExpressiveSpeech(rawPageText, 420);
    if (chunks.length === 0) return;

    const runId = ++readAloudRunIdRef.current;
    setIsSpeaking(true);
    const rate = prefs.readAloudRate || 1.0;
    const speechLang = rtl ? 'ar' : book.language || lang;

    try {
      for (let i = 0; i < chunks.length; i++) {
        if (readAloudRunIdRef.current !== runId) break;
        const chunk = chunks[i];
        const nextChunk = chunks[i + 1];
        if (nextChunk) {
          void prefetchExpressiveSpeech({
            text: nextChunk,
            lang: speechLang,
            module: 'library',
            emotion: 'storyteller',
          });
        }
        await new Promise<void>((resolve) => {
          void speakExpressively({
            text: chunk,
            lang: speechLang,
            module: 'library',
            emotion: 'storyteller',
            rate,
            onEnd: () => resolve(),
            onError: () => resolve(),
          });
        });
      }
    } finally {
      if (readAloudRunIdRef.current === runId) {
        setIsSpeaking(false);
      }
    }
  };

  const currentVisiblePageText = useMemo(() => {
    if (effectiveLayout === 'scroll') {
      return (activeChapter.content || '').slice(0, 5200);
    }
    return [...(leftPage?.paragraphs || []), ...(rightPage?.paragraphs || [])].join('\n\n');
  }, [effectiveLayout, activeChapter.content, leftPage, rightPage]);

  const currentPageKey = `${chapterIndex}_${spreadLeftIdx}`;
  const isAtEndOfBook =
    chapterIndex >= chapters.length - 1 &&
    (effectiveLayout === 'scroll' || spreadLeftIdx + (effectiveLayout === 'spread' ? 2 : 1) >= pages.length);

  const handleStopPageAi = useCallback(() => {
    pageAiAbortRef.current?.abort();
    pageAiAbortRef.current = null;
    setPageAiLoading(false);
  }, []);

  const beginPageAiStream = useCallback(() => {
    pageAiAbortRef.current?.abort();
    const controller = new AbortController();
    pageAiAbortRef.current = controller;
    setPageAiLoading(true);
    setPageAiError('');
    return controller;
  }, []);

  useEffect(() => {
    return () => {
      pageAiAbortRef.current?.abort();
    };
  }, []);

  const handleSaveAiNote = useCallback(
    async (aiContent: string, label: string) => {
      const cleanAi = stripReadingSymbols(aiContent).trim();
      if (!cleanAi) return;
      const excerpt = (selectedText.trim() || currentVisiblePageText.trim() || activeChapter.title).slice(0, 260);
      try {
        const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chapterId: activeChapter.id,
            selectedText: excerpt,
            note: `${label} · ${activeChapter.title}`,
            aiExplanation: cleanAi.slice(0, 4000),
            color: 'blue',
            kind: 'note',
            pageIndex: spreadLeftIdx,
          }),
        });
        const data = await res.json();
        if (data?.success && data.annotation) {
          const next = [data.annotation, ...annotations];
          setAnnotations(next);
          onAnnotationsChange?.(next);
          flashToast(isZh ? '已将 AI 研读笔记存入本书笔记库' : 'Saved AI insight to notes');
        } else {
          flashToast(isZh ? '笔记保存失败，请稍后重试' : 'Failed to save note');
        }
      } catch {
        flashToast(isZh ? '笔记保存失败，请稍后重试' : 'Failed to save note');
      }
    },
    [activeChapter.id, activeChapter.title, annotations, book.id, currentVisiblePageText, flashToast, isZh, onAnnotationsChange, selectedText, spreadLeftIdx]
  );

  const handleCopyAiText = useCallback(
    (text: string) => {
      const clean = stripReadingSymbols(text).trim();
      if (!clean) return;
      navigator.clipboard?.writeText(clean).then(
        () => flashToast(isZh ? '已复制纯净文本' : 'Copied'),
        () => flashToast(isZh ? '复制失败' : 'Copy failed')
      );
    },
    [flashToast, isZh]
  );

  const handleExplainCurrentPage = useCallback(
    async (
      customQuestion?: string,
      overridePassage?: string,
      lensOverride?: 'standard' | 'simple' | 'metaphor' | 'background'
    ) => {
      const pageContent = (overridePassage || currentVisiblePageText).trim() || activeChapter.title;
      const activeLens = lensOverride || pageAiLens;
      if (lensOverride) setPageAiLens(lensOverride);
      setPageAiOpen(true);
      setPageAiTab('explain');
      setPageAiAnswer('');
      const controller = beginPageAiStream();
      const q = typeof customQuestion === 'string' ? customQuestion.trim() : '';

      await streamLibraryAi(
        {
          action: 'explain',
          bookId: book.id,
          bookTitle: book.title,
          author: book.author,
          chapterTitle: activeChapter.title,
          chapterIndex,
          pageNumber: spreadLeftIdx + 1,
          passage: pageContent,
          question: q || undefined,
          lens: activeLens,
          lang: isZh ? 'zh' : 'en',
        },
        {
          signal: controller.signal,
          onDelta: (_d, acc) => setPageAiAnswer(acc),
          onDone: (res) => {
            setPageAiAnswer(res.text);
            setPageAiKey(currentPageKey);
            if (q) setPageAiQuestion('');
          },
          onError: (err) => setPageAiError(err),
        }
      );
      if (pageAiAbortRef.current === controller) {
        pageAiAbortRef.current = null;
        setPageAiLoading(false);
      }
    },
    [activeChapter.title, beginPageAiStream, book.author, book.id, book.title, chapterIndex, currentPageKey, currentVisiblePageText, isZh, pageAiLens, spreadLeftIdx]
  );

  const handleBookQa = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q) return;
      setPageAiOpen(true);
      setPageAiTab('qa');
      setPageAiQuestion('');
      const controller = beginPageAiStream();

      const priorHistory = bookQaHistory.slice(-4).flatMap((turn) => [
        { role: 'user' as const, content: turn.q },
        { role: 'assistant' as const, content: turn.a },
      ]);
      const turnIdx = bookQaHistory.length;
      setBookQaHistory((prev) => [...prev, { q, a: '' }]);

      const allChunks = chapters.map((ch, idx) => ({
        label: ch.title || `第 ${idx + 1} 章`,
        page: idx + 1,
        text: `${ch.title}\n${(ch.content || '').slice(0, 2600)}`,
      }));

      await streamLibraryAi(
        {
          action: 'qa',
          bookId: book.id,
          bookTitle: book.title,
          author: book.author,
          chapterTitle: activeChapter.title,
          chapterIndex,
          question: q,
          currentSectionText: currentVisiblePageText,
          fullBookChunks: allChunks,
          history: priorHistory,
          lang: isZh ? 'zh' : 'en',
        },
        {
          signal: controller.signal,
          onMeta: (meta) => {
            if (meta.citedSections?.length) {
              setBookQaHistory((prev) =>
                prev.map((item, idx) => (idx === turnIdx ? { ...item, citedSections: meta.citedSections } : item))
              );
            }
          },
          onDelta: (_d, acc) => {
            setBookQaHistory((prev) =>
              prev.map((item, idx) => (idx === turnIdx ? { ...item, a: acc } : item))
            );
          },
          onDone: (res) => {
            setBookQaHistory((prev) =>
              prev.map((item, idx) =>
                idx === turnIdx
                  ? { ...item, a: res.text, citedSections: res.citedSections.length ? res.citedSections : item.citedSections }
                  : item
              )
            );
          },
          onError: (err) => {
            setPageAiError(err);
            setBookQaHistory((prev) => prev.filter((_, idx) => idx !== turnIdx || Boolean(prev[idx]?.a)));
          },
        }
      );
      if (pageAiAbortRef.current === controller) {
        pageAiAbortRef.current = null;
        setPageAiLoading(false);
      }
    },
    [activeChapter.title, beginPageAiStream, book.author, book.id, book.title, bookQaHistory, chapterIndex, chapters, currentVisiblePageText, isZh]
  );

  const handleSummarize = useCallback(
    async (scope: 'paragraph' | 'chapter' | 'book') => {
      setPageAiOpen(true);
      setPageAiTab('summary');
      setSummaryText('');
      const controller = beginPageAiStream();
      const content =
        scope === 'paragraph'
          ? (selectedText.trim() || currentVisiblePageText)
          : scope === 'chapter'
            ? `${activeChapter.title}\n${activeChapter.content || ''}`
            : chapters.map((ch) => `【${ch.title}】\n${(ch.content || '').slice(0, 1000)}`).join('\n\n');

      await streamLibraryAi(
        {
          action: 'summarize',
          bookId: book.id,
          bookTitle: book.title,
          author: book.author,
          chapterTitle: activeChapter.title,
          chapterIndex,
          scope,
          passage: content.slice(0, 14000),
          lang: isZh ? 'zh' : 'en',
        },
        {
          signal: controller.signal,
          onDelta: (_d, acc) => setSummaryText(acc),
          onDone: (res) => setSummaryText(res.text),
          onError: (err) => setPageAiError(err),
        }
      );
      if (pageAiAbortRef.current === controller) {
        pageAiAbortRef.current = null;
        setPageAiLoading(false);
      }
    },
    [activeChapter.content, activeChapter.title, beginPageAiStream, book.author, book.id, book.title, chapterIndex, chapters, currentVisiblePageText, isZh, selectedText]
  );

  const handleExtractQuotes = useCallback(
    async (wholeBook = false) => {
      setPageAiOpen(true);
      setPageAiTab('quotes');
      setQuotesText('');
      const controller = beginPageAiStream();
      const source = wholeBook
        ? chapters.map((ch) => `【${ch.title}】\n${(ch.content || '').slice(0, 1200)}`).join('\n\n')
        : `${activeChapter.title}\n${activeChapter.content || currentVisiblePageText}`;

      await streamLibraryAi(
        {
          action: 'quotes',
          bookId: book.id,
          bookTitle: book.title,
          author: book.author,
          chapterTitle: wholeBook ? (isZh ? '全书精选' : 'Whole Book') : activeChapter.title,
          chapterIndex,
          passage: source.slice(0, 11000),
          lang: isZh ? 'zh' : 'en',
        },
        {
          signal: controller.signal,
          onDelta: (_d, acc) => setQuotesText(acc),
          onDone: (res) => setQuotesText(res.text),
          onError: (err) => setPageAiError(err),
        }
      );
      if (pageAiAbortRef.current === controller) {
        pageAiAbortRef.current = null;
        setPageAiLoading(false);
      }
    },
    [activeChapter.content, activeChapter.title, beginPageAiStream, book.author, book.id, book.title, chapterIndex, chapters, currentVisiblePageText, isZh]
  );

  const handleQuizAction = useCallback(
    async (userAnswer?: string) => {
      setPageAiOpen(true);
      setPageAiTab('quiz');
      const controller = beginPageAiStream();
      const cleanAns = typeof userAnswer === 'string' ? userAnswer.trim() : '';
      if (cleanAns) setPageAiQuestion('');

      const priorHistory = quizHistory.slice(-6).map((item) => ({
        role: item.role,
        content: item.text,
      }));

      let assistantIdx = 0;
      if (cleanAns) {
        assistantIdx = quizHistory.length + 1;
        setQuizHistory((prev) => [...prev, { role: 'user', text: cleanAns }, { role: 'assistant', text: '' }]);
      } else {
        assistantIdx = 0;
        setQuizHistory([{ role: 'assistant', text: '' }]);
      }

      await streamLibraryAi(
        {
          action: 'quiz',
          bookId: book.id,
          bookTitle: book.title,
          author: book.author,
          chapterTitle: activeChapter.title,
          chapterIndex,
          passage: (currentVisiblePageText || activeChapter.content || '').slice(0, 8000),
          question: cleanAns || undefined,
          history: cleanAns ? priorHistory : [],
          lang: isZh ? 'zh' : 'en',
        },
        {
          signal: controller.signal,
          onDelta: (_d, acc) => {
            setQuizHistory((prev) =>
              prev.map((item, idx) => (idx === assistantIdx ? { ...item, text: acc } : item))
            );
          },
          onDone: (res) => {
            setQuizHistory((prev) =>
              prev.map((item, idx) => (idx === assistantIdx ? { ...item, text: res.text } : item))
            );
          },
          onError: (err) => {
            setPageAiError(err);
            setQuizHistory((prev) => prev.filter((_, idx) => idx !== assistantIdx || Boolean(prev[idx]?.text)));
          },
        }
      );
      if (pageAiAbortRef.current === controller) {
        pageAiAbortRef.current = null;
        setPageAiLoading(false);
      }
    },
    [activeChapter.content, activeChapter.title, beginPageAiStream, book.author, book.id, book.title, chapterIndex, currentVisiblePageText, isZh, quizHistory]
  );

  // Precision Page-by-Page 1-to-1 Aligned Translation (cached per page + target language)
  const [precisionTranslateActive, setPrecisionTranslateActive] = useState(false);
  const [precisionTargetLang, setPrecisionTargetLang] = useState<PrecisionTargetLang>(() => (isZh ? 'zh' : 'en'));
  const [precisionPageMap, setPrecisionPageMap] = useState<Record<string, PrecisionPageTranslationState>>({});
  const precisionInFlightRef = useRef<Set<string>>(new Set());

  const fetchPrecisionPageTranslation = useCallback(
    async (
      chIdx: number,
      pgIdx: number,
      paragraphs: string[],
      pageNum: number,
      targetLangOverride?: PrecisionTargetLang,
      forceRefresh = false
    ) => {
      const cleanParas = paragraphs.map((p) => p.trim()).filter(Boolean);
      if (cleanParas.length === 0) return;
      const tLang = targetLangOverride || precisionTargetLang;
      const cacheKey = `${chIdx}_${pgIdx}_${tLang}`;
      if (!forceRefresh && precisionInFlightRef.current.has(cacheKey)) return;

      precisionInFlightRef.current.add(cacheKey);
      setPrecisionPageMap((prev) => ({
        ...prev,
        [cacheKey]: {
          loading: true,
          targetLang: tLang,
          pageNumber: pageNum,
          segments: prev[cacheKey]?.segments || [],
          glossary: prev[cacheKey]?.glossary || [],
        },
      }));

      try {
        const res = await fetch('/api/library/ai/translate-page', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookId: book.id,
            bookTitle: book.title,
            author: book.author,
            chapterTitle: chapters[chIdx]?.title || activeChapter.title,
            pageNumber: pageNum,
            targetLang: tLang,
            paragraphs: cleanParas,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success) {
          throw new Error(data?.error || '本页精确翻译暂时不可用');
        }
        setPrecisionPageMap((prev) => ({
          ...prev,
          [cacheKey]: {
            loading: false,
            cached: Boolean(data.cached),
            pageNumber: pageNum,
            targetLang: tLang,
            sourceLanguage: data.sourceLanguage,
            segments: Array.isArray(data.segments) ? data.segments : [],
            glossary: Array.isArray(data.glossary) ? data.glossary : [],
            fullTranslation: data.fullTranslation || '',
          },
        }));
      } catch (err: any) {
        setPrecisionPageMap((prev) => ({
          ...prev,
          [cacheKey]: {
            loading: false,
            error: err?.message || '精确翻译请求失败，请稍后重试。',
            pageNumber: pageNum,
            targetLang: tLang,
            segments: [],
            glossary: [],
          },
        }));
      } finally {
        precisionInFlightRef.current.delete(cacheKey);
      }
    },
    [activeChapter.title, book.author, book.id, book.title, chapters, precisionTargetLang]
  );

  // Auto-sync precision translation whenever the reader flips pages or switches language while active
  useEffect(() => {
    if (!precisionTranslateActive) return;
    if (effectiveLayout === 'scroll') {
      const chParas = splitContentPreservingCodeBlocks(activeChapter.content || '').slice(0, 22);
      const key = `${chapterIndex}_-1_${precisionTargetLang}`;
      if (!precisionPageMap[key] && chParas.length > 0) {
        void fetchPrecisionPageTranslation(chapterIndex, -1, chParas, globalPageIndex + 1, precisionTargetLang);
      }
      return;
    }
    const leftKey = `${chapterIndex}_${leftPage.index}_${precisionTargetLang}`;
    if (!precisionPageMap[leftKey] && leftPage.paragraphs.some((p) => p.trim())) {
      void fetchPrecisionPageTranslation(chapterIndex, leftPage.index, leftPage.paragraphs, globalPageIndex + 1, precisionTargetLang);
    }
    if (effectiveLayout === 'spread' && rightPage) {
      const rightKey = `${chapterIndex}_${rightPage.index}_${precisionTargetLang}`;
      if (!precisionPageMap[rightKey] && rightPage.paragraphs.some((p) => p.trim())) {
        void fetchPrecisionPageTranslation(chapterIndex, rightPage.index, rightPage.paragraphs, globalPageIndex + 2, precisionTargetLang);
      }
    }
  }, [
    precisionTranslateActive,
    precisionTargetLang,
    effectiveLayout,
    chapterIndex,
    leftPage,
    rightPage,
    globalPageIndex,
    activeChapter.content,
    precisionPageMap,
    fetchPrecisionPageTranslation,
  ]);

  const handleInlineTranslate = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      setInlineTranslation({ loading: true, text: '' });
      try {
        const res = await fetch('/api/library/ai/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookId: book.id,
            text: clean,
            targetLang: precisionTargetLang,
            bookTitle: book.title,
            author: book.author,
            chapterTitle: activeChapter.title,
            pageNumber: globalPageIndex + 1,
          }),
        });
        const data = await res.json();
        setInlineTranslation({
          loading: false,
          text: data?.success && data.translation ? data.translation : data?.error || '翻译失败，请重试。',
        });
      } catch {
        setInlineTranslation({ loading: false, text: '网络波动，请稍后重试。' });
      }
    },
    [activeChapter.title, book.author, book.id, book.title, globalPageIndex, precisionTargetLang]
  );

  const handleSendWordToLanguageCenter = useCallback(
    async (opts: {
      word: string;
      definition?: string;
      pronunciation?: string;
      example?: string;
      context?: string;
    }) => {
      const cleanWord = String(opts.word || '')
        .replace(/^[\s.,;:!?()[\]{}"'«»„“”‘’—–\-_/\\•·،؛؟。，、！？（）【】《》]+/, '')
        .replace(/[\s.,;:!?()[\]{}"'«»„“”‘’—–\-_/\\•·،؛؟。，、！？（）【】《》]+$/, '')
        .trim()
        .slice(0, 120);
      if (!cleanWord) return;
      try {
        const res = await fetch('/api/learning-loop/send-word-to-language', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            word: cleanWord,
            definition: opts.definition,
            pronunciation: opts.pronunciation,
            example: opts.example,
            context: opts.context || currentVisiblePageText.slice(0, 320),
            bookId: book.id,
            bookTitle: book.title,
            chapterTitle: activeChapter?.title || '',
          }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success) {
          setVocabSavedWord(cleanWord);
          flashToast(
            isZh
              ? data.message || `已将「${cleanWord}」加入语言中心，已排入间隔复习`
              : `Added "${cleanWord}" to Language Center for spaced review`
          );
          return true;
        }
        if (res.status === 401) {
          flashToast(isZh ? '请先登录后再将生词加入语言中心复习' : 'Sign in to add words to Language Center');
          return false;
        }
      } catch {}
      return false;
    },
    [activeChapter?.title, book.id, book.title, currentVisiblePageText, flashToast, isZh]
  );

  const handleSaveToVocabulary = useCallback(async () => {
    if (!lookupEntry) return;
    const synced = await handleSendWordToLanguageCenter({
      word: lookupEntry.word,
      definition: lookupEntry.meaning || lookupEntry.contextMeaning || '',
      pronunciation: lookupEntry.reading || '',
      example: lookupEntry.example || '',
      context: currentVisiblePageText.slice(0, 320),
    });
    // 兼容旧书库生词表（静默双写）
    void fetch('/api/library/vocabulary', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...lookupEntry,
        bookTitle: book.title,
      }),
    })
      .then((r) => r.json())
      .then((data) => {
        if (!synced && data?.success) {
          setVocabSavedWord(lookupEntry.word);
          flashToast(isZh ? `已将「${lookupEntry.word}」收入生词本` : `Saved "${lookupEntry.word}"`);
        }
      })
      .catch(() => {});
  }, [book.title, currentVisiblePageText, flashToast, handleSendWordToLanguageCenter, isZh, lookupEntry]);

  const handleLookupWord = useCallback(
    async (rawWord: string, contextSentence?: string) => {
      const cleaned = rawWord
        .replace(/^[\s.,;:!?()[\]{}"'«»„“”‘’—–\-_/\\•·،؛؟。，、！？（）【】《》]+/, '')
        .replace(/[\s.,;:!?()[\]{}"'«»„“”‘’—–\-_/\\•·،؛؟。，、！？（）【】《》]+$/, '')
        .trim();
      if (!cleaned) return;
      setLookupWord(cleaned);
      setLookupError('');

      // 查词提速二轮（2026-12-01）：与 InstantWordCard 同链路——会话缓存零等待、
      // 9s 硬超时、partial 退避重取升级（此前裸 fetch 无超时不重取，
      // 服务端竞速返回的空 partial 永远不升级，用户体感「还是非常慢」）。
      const ctx = (contextSentence || currentVisiblePageText).slice(0, 320);
      const lang = isZh ? 'zh' : 'en';
      const cacheKey = wordLookupCacheKey(cleaned, ctx, lang);
      type Entry = NonNullable<typeof lookupEntry>;
      const cachedHit = getCachedWordLookupWithBaseFallback<Entry>(cleaned, ctx, lang);
      if (cachedHit && cachedHit.isExact && !cachedHit.entry.partial) {
        setLookupEntry(cachedHit.entry);
        setLookupLoading(false);
        return;
      }
      // 命中基础词缓存或本地持久化缓存：0ms 立即展示，不转骨架屏，后台静默补全本句语境义
      setLookupLoading(!cachedHit);
      setLookupEntry(cachedHit ? cachedHit.entry : null);

      const payload = { word: cleaned, contextSentence: ctx, bookTitle: book.title, lang };
      const runId = ++lookupRunRef.current;
      const { entry, error } = await fetchWordLookupEntry<Entry>(payload);
      if (lookupRunRef.current !== runId) return;
      if (entry) {
        const merged = cachedHit ? { ...cachedHit.entry, ...entry, meaning: entry.meaning || cachedHit.entry.meaning } : entry;
        setCachedWordLookup(cacheKey, merged);
        setLookupEntry(merged);
        setLookupLoading(false);
        if (merged.partial) {
          pollWordLookupUpgrade<Entry>(
            payload,
            cacheKey,
            () => lookupRunRef.current !== runId,
            (upgraded) => setLookupEntry(upgraded),
            // 轮询耗尽：停 partial 态，不再无限等
            () => setLookupEntry((prev) => (prev ? { ...prev, partial: false } : prev)),
          );
        }
      } else if (!cachedHit) {
        setLookupError(error || (isZh ? '暂时未能查出该词释义。' : 'Could not look up word.'));
        setLookupLoading(false);
      } else {
        setLookupLoading(false);
      }
    },
    [book.title, currentVisiblePageText, isZh]
  );

  const handleTapWordLookup = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      // 拖拽翻页/边缘点按翻页刚发生时，吞掉随后的 click，避免误触发查词
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        return;
      }
      const activeSel = window.getSelection()?.toString().trim() || '';
      if (activeSel.length >= 2) return; // Let drag-selection toolbar handle multi-char selection

      let textNode: Node | null = null;
      let offset = 0;

      const docAny = document as Document & {
        caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
        caretRangeFromPoint?: (x: number, y: number) => Range | null;
      };

      if (typeof docAny.caretPositionFromPoint === 'function') {
        const pos = docAny.caretPositionFromPoint(e.clientX, e.clientY);
        if (pos) {
          textNode = pos.offsetNode;
          offset = pos.offset;
        }
      } else if (typeof docAny.caretRangeFromPoint === 'function') {
        const range = docAny.caretRangeFromPoint(e.clientX, e.clientY);
        if (range) {
          textNode = range.startContainer;
          offset = range.startOffset;
        }
      }

      if (!textNode || textNode.nodeType !== Node.TEXT_NODE) return;
      const content = textNode.textContent || '';
      if (!content.trim() || offset < 0 || offset > content.length) return;

      const idx = Math.min(offset, Math.max(0, content.length - 1));
      const ch = content[idx] || '';
      const wordCharRe = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFFA-Za-z0-9'-]/;
      const cjkRe = /[\u4e00-\u9fff]/;

      let picked = '';
      if (wordCharRe.test(ch)) {
        let start = idx;
        let end = idx + 1;
        while (start > 0 && wordCharRe.test(content[start - 1])) start -= 1;
        while (end < content.length && wordCharRe.test(content[end])) end += 1;
        picked = content.slice(start, end);
      } else if (cjkRe.test(ch)) {
        // Grab a natural 2-char Chinese word around tap
        const start = idx > 0 && cjkRe.test(content[idx - 1]) && (idx + 1 >= content.length || !cjkRe.test(content[idx + 1])) ? idx - 1 : idx;
        const end = Math.min(content.length, start + 2);
        picked = content.slice(start, end).replace(/[^\u4e00-\u9fff]/g, '');
      }

      if (picked.length >= 1) {
        const snippet = content.slice(Math.max(0, idx - 80), Math.min(content.length, idx + 120));
        void handleLookupWord(picked, snippet);
      }
    },
    [handleLookupWord]
  );

  const handleTextSelection = () => {
    const sel = window.getSelection()?.toString().trim() || '';
    if (sel.length >= 2) {
      setSelectedText(sel.slice(0, 800));
      setAppearanceOpen(false);
    } else if (!showNoteComposer && !aiOpen) {
      setSelectedText('');
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      rootRef.current?.requestFullscreen?.().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen?.().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  // Search across all chapters
  const searchMatches = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (q.length < 1) return [];
    const hits: Array<{ chapterIdx: number; chapterTitle: string; snippet: string }> = [];
    chapters.forEach((ch, idx) => {
      const content = ch.content || '';
      const pos = content.toLowerCase().indexOf(q);
      if (pos !== -1) {
        const start = Math.max(0, pos - 24);
        const end = Math.min(content.length, pos + q.length + 52);
        hits.push({
          chapterIdx: idx,
          chapterTitle: ch.title,
          snippet: `${start > 0 ? '…' : ''}${content.slice(start, end)}${end < content.length ? '…' : ''}`,
        });
      }
    });
    return hits.slice(0, 12);
  }, [searchTerm, chapters]);

  const renderEditorialBlock = (
    rawPara: string,
    blockKey: string,
    chapterAnnotations: BookAnnotation[]
  ) => {
    const trimmed = rawPara.trim();
    if (!trimmed) return null;

    // 1. Fenced Code / Tabular / Config Block
    if (trimmed.startsWith('```')) {
      const lines = trimmed.split('\n');
      const langTag = lines[0].replace(/^```/, '').trim();
      const bodyLines = lines[lines.length - 1]?.trim().startsWith('```')
        ? lines.slice(1, -1)
        : lines.slice(1);
      const codeBody = bodyLines.join('\n');
      return (
        <div
          key={blockKey}
          dir="ltr"
          className="my-1 overflow-hidden rounded-xl border text-left font-sans"
          style={{
            borderColor: theme.border,
            backgroundColor: theme.isDark ? 'rgba(16, 14, 10, 0.55)' : 'rgba(33, 29, 23, 0.05)',
          }}
        >
          {langTag && (
            <div
              className="flex items-center justify-between border-b px-3.5 py-1.5 text-[10px] font-mono uppercase tracking-[0.14em]"
              style={{ borderColor: theme.border, color: theme.muted }}
            >
              <span>{langTag}</span>
            </div>
          )}
          <pre
            className="overflow-x-auto px-4 py-3 font-mono text-[12.5px] leading-[1.68] whitespace-pre"
            style={{ color: theme.ink }}
          >
            <code>{codeBody}</code>
          </pre>
        </div>
      );
    }

    const normalized = rtl || containsArabic(trimmed) ? normalizeArabicProse(trimmed) : trimmed;
    const paraIsArabic = rtl || isArabicHeavyText(normalized);

    // 2. Editorial Subheading (# / ## / ### / ####)
    const headingMatch = normalized.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch && !normalized.includes('\n')) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].trim();
      return (
        <h2
          key={blockKey}
          dir={paraIsArabic ? 'rtl' : 'ltr'}
          className={`font-semibold tracking-tight ${
            level <= 2 ? 'mt-3 text-[1.16em] leading-snug' : 'mt-2 text-[1.04em] leading-snug'
          } ${paraIsArabic ? 'text-right' : 'text-left'}`}
          style={{ color: theme.ink }}
        >
          {headingText}
        </h2>
      );
    }

    // 3. Blockquote (> ...)
    if (normalized.startsWith('> ')) {
      const quoteBody = normalized
        .split('\n')
        .map((l) => l.replace(/^\s*>\s?/, ''))
        .join(' ')
        .trim();
      return (
        <blockquote
          key={blockKey}
          dir={paraIsArabic ? 'rtl' : 'ltr'}
          className={`py-1 italic ${paraIsArabic ? 'pr-4 text-right' : 'pl-4 text-left'}`}
          style={{
            borderLeft: paraIsArabic ? undefined : `1px solid ${theme.accent}`,
            borderRight: paraIsArabic ? `1px solid ${theme.accent}` : undefined,
            color: theme.muted,
          }}
        >
          {renderParagraphWithHighlights(quoteBody, chapterAnnotations, theme.isDark)}
        </blockquote>
      );
    }

    // 4. Structured List Block (- / * / • / 1.)
    const lines = normalized.split('\n').map((l) => l.trim()).filter(Boolean);
    const listItemRe = /^(?:[-*•·]|(\d{1,3})[.、)）])\s+(.+)$/;
    if (lines.length > 0 && lines.every((l) => listItemRe.test(l))) {
      return (
        <ul
          key={blockKey}
          dir={paraIsArabic ? 'rtl' : 'ltr'}
          className="space-y-1.5 text-left"
        >
          {lines.map((line, lIdx) => {
            const m = line.match(listItemRe);
            const numMarker = m?.[1];
            const itemText = m?.[2] || line;
            return (
              <li
                key={`${blockKey}_li_${lIdx}`}
                className={`flex items-start gap-2.5 ${paraIsArabic ? 'text-right' : 'text-left'}`}
              >
                <span
                  aria-hidden="true"
                  className="shrink-0 font-mono text-[0.78em] tabular-nums select-none"
                  style={{ color: theme.accent, marginTop: '0.28em' }}
                >
                  {numMarker ? `${numMarker}.` : '—'}
                </span>
                <span className="min-w-0 flex-1 break-words">
                  {renderParagraphWithHighlights(itemText, chapterAnnotations, theme.isDark)}
                </span>
              </li>
            );
          })}
        </ul>
      );
    }

    // 5. Standard Editorial Book Prose & Poetic Stanza Formatting
    const hasMarkdownInlineBreak = lines.length > 1;
    const isCodeOrAsciiLead = /^([A-Za-z0-9_./\\<\[{("-]|【)/.test(normalized);
    const avgLineLen = hasMarkdownInlineBreak
      ? lines.reduce((acc, l) => acc + l.length, 0) / Math.max(1, lines.length)
      : normalized.length;
    const isPoeticVerse =
      !paraIsArabic &&
      /[\u4e00-\u9fff]/.test(normalized) &&
      ((hasMarkdownInlineBreak && avgLineLen <= 26) ||
        (!hasMarkdownInlineBreak &&
          normalized.length <= 28 &&
          /[，。！？；]$/.test(normalized) &&
          !/[“”"：]/.test(normalized)));

    return (
      <p
        key={blockKey}
        dir={paraIsArabic ? 'rtl' : 'ltr'}
        lang={paraIsArabic ? 'ar' : undefined}
        className={`${
          isPoeticVerse
            ? 'text-left tracking-[0.04em] pl-[1em]'
            : prefs.textAlign === 'justify' && !hasMarkdownInlineBreak
              ? 'text-justify'
              : paraIsArabic
                ? 'text-right'
                : 'text-left'
        } ${paraIsArabic || isPoeticVerse ? '' : 'tracking-[0.015em]'} ${hasMarkdownInlineBreak ? 'whitespace-pre-line' : ''} break-words`}
        style={{
          textIndent: !paraIsArabic && !isCodeOrAsciiLead && !hasMarkdownInlineBreak && !isPoeticVerse ? '2em' : undefined,
          // 带标音阿拉伯语行高下限 2.1，避免标音挤行（Apple Books/EPUB 实践）
          lineHeight: paraIsArabic ? Math.max(prefs.lineHeight, 2.1) : undefined,
          unicodeBidi: paraIsArabic ? 'plaintext' : undefined,
          fontFeatureSettings: paraIsArabic ? '"liga" 1, "calt" 1, "mark" 1, "mkmk" 1' : '"kern" 1, "liga" 1',
          lineBreak: !paraIsArabic ? 'strict' : undefined,
          hangingPunctuation: !paraIsArabic ? 'allow-end' : undefined,
        }}
      >
        {renderParagraphWithHighlights(normalized, chapterAnnotations, theme.isDark)}
      </p>
    );
  };


  // 翻页动画层的静态页渲染（无交互、无译文对照；静止时仍用 renderPageColumn 的活 DOM）
  const renderStaticPageColumn = (ref: { chIdx: number; pgIdx: number; page: PaginatedPage; label: number } | null) => {
    if (!ref) {
      return <div className="h-full w-full" style={{ backgroundColor: theme.pageBg }} aria-hidden="true" />;
    }
    const { chIdx, pgIdx, page, label } = ref;
    const ch = chapters[chIdx];
    const chAnnotations = annotations.filter((a) => a.chapterId === ch?.id);
    return (
      <div
        className="flex h-full flex-col justify-between overflow-hidden py-7 sm:py-9 lg:py-10"
        style={{ paddingLeft: `${prefs.pageMargin}px`, paddingRight: `${prefs.pageMargin}px` }}
        dir={rtl ? 'rtl' : 'ltr'}
        lang={rtl ? 'ar' : book.language || undefined}
        aria-hidden="true"
      >
        <div
          className="mx-auto flex w-full flex-1 min-h-0 flex-col"
          style={{ maxWidth: `${prefs.maxWidth}px` }}
        >
          <div
            className="mb-5 flex items-center justify-between gap-3 text-[11px] tracking-wide select-none"
            style={{ color: theme.muted }}
          >
            <span className="truncate text-start">{book.title}</span>
            <span className="truncate text-end">{ch?.title || ''}</span>
          </div>
          <div
            className="flex-1 overflow-hidden"
            style={{
              fontFamily:
                rtl && !isArabicAppleFont(prefs.font)
                  ? '"Amiri", "Noto Naskh Arabic", "Scheherazade New", "Traditional Arabic", serif'
                  : fontMeta.family,
              fontSize: `${rtl ? Math.max(prefs.fontSize + 4, 22) : prefs.fontSize}px`,
              lineHeight: rtl ? Math.max(prefs.lineHeight, 2.3) : prefs.lineHeight,
              wordSpacing: rtl ? '0.05em' : undefined,
              letterSpacing: rtl ? '0' : prefs.letterSpacing ? `${prefs.letterSpacing}em` : undefined,
              fontFeatureSettings: rtl ? '"liga" 1, "calt" 1, "mark" 1, "mkmk" 1' : '"kern" 1, "liga" 1',
              unicodeBidi: rtl ? 'plaintext' : undefined,
              color: theme.ink,
            }}
          >
            {page.isChapterStart && (
              <header className="mb-7 pb-5" style={{ borderBottom: `1px solid ${theme.border}` }}>
                <div className="mb-1.5 text-[11px] uppercase tracking-[0.16em]" style={{ color: theme.muted }}>
                  {isZh ? `第 ${chIdx + 1} 章` : `Chapter ${chIdx + 1}`}
                </div>
                <h1
                  className={`font-semibold ${
                    rtl || containsArabic(ch?.title || '')
                      ? 'text-2xl sm:text-[28px] leading-[1.85]'
                      : 'text-2xl sm:text-[26px] tracking-tight leading-snug'
                  }`}
                  style={{ color: theme.ink, textWrap: 'balance' }}
                >
                  {containsArabic(ch?.title || '') ? normalizeArabicProse(ch?.title || '') : ch?.title || ''}
                </h1>
              </header>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: `${prefs.paragraphSpacing}px` }}>
              {page.paragraphs.map((rawPara, idx) =>
                renderEditorialBlock(rawPara, `static_${chIdx}_${pgIdx}_${idx}`, chAnnotations)
              )}
            </div>
          </div>
          <div className="mt-5 text-center text-[11px] font-medium tabular-nums select-none" style={{ color: theme.muted }}>
            {label}
          </div>
        </div>
      </div>
    );
  };

  const renderPageColumn = (page: PaginatedPage, pageNumLabel: number, runningHeader: string) => {
    const pageTrKey = `${chapterIndex}_${page.index}_${precisionTargetLang}`;
    const pageTr = precisionTranslateActive ? precisionPageMap[pageTrKey] : undefined;
    const nonEmptyIndexMap = new Map<number, number>();
    let nonEmptyCursor = 0;
    page.paragraphs.forEach((rawP, rawI) => {
      if (rawP.trim()) {
        nonEmptyIndexMap.set(rawI, nonEmptyCursor++);
      }
    });
    const isTargetRtl = precisionTargetLang === 'ar';
    const exactProgressPct = Math.min(100, Math.max(1, Math.round((pageNumLabel / Math.max(1, flatBookPages.length)) * 100)));

    return (
      <div
        className={`flex h-full flex-col py-7 sm:py-9 lg:py-10 ${rtl ? 'notranslate' : ''}`}
        style={{ paddingLeft: `${prefs.pageMargin}px`, paddingRight: `${prefs.pageMargin}px` }}
        dir={rtl ? 'rtl' : 'ltr'}
        lang={rtl ? 'ar' : book.language || undefined}
        translate={rtl ? 'no' : undefined}
      >
        <div className="mx-auto flex w-full flex-1 min-h-0 flex-col justify-between" style={{ maxWidth: `${prefs.maxWidth}px` }}>
        {/* 真书页眉：只留书名与章节名小字（Apple Books 式极淡页眉） */}
        <div
          className="mb-5 flex items-center justify-between gap-3 text-[11px] tracking-wide select-none"
          style={{ color: theme.muted }}
        >
          <span className="truncate text-start">{runningHeader}</span>
          <span className="truncate text-end">
            {isZh ? `第 ${chapterIndex + 1} 章` : `Ch. ${chapterIndex + 1}`}
          </span>
        </div>

        {/* Inline Precision Translation Status Bar when active */}
        {precisionTranslateActive && (
          <div
            dir="ltr"
            onClick={(e) => e.stopPropagation()}
            className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b pb-2 text-[11px] font-sans select-none"
            style={{ borderColor: theme.border, color: theme.muted }}
          >
            <div className="flex items-center gap-1.5">
              {pageTr?.loading ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin text-[var(--i2-brand)]" />
                  <span>{isZh ? `正在逐段精确翻译第 ${pageNumLabel} 页…` : `Translating page ${pageNumLabel}…`}</span>
                </>
              ) : pageTr?.error ? (
                <span className="text-[var(--i2-danger)]">{pageTr.error}</span>
              ) : (
                <span className="tabular-nums">
                  {isZh
                    ? `逐段精确对照 · 第 ${pageNumLabel} 页${pageTr?.cached ? ' · 已缓存' : ''}`
                    : `Exact 1:1 Translation · P.${pageNumLabel}`}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {(['zh', 'en', 'ar'] as PrecisionTargetLang[]).map((tl) => (
                <button
                  key={tl}
                  type="button"
                  onClick={() => setPrecisionTargetLang(tl)}
                  className="rounded px-1.5 py-0.5 text-[10.5px] font-medium transition cursor-pointer whitespace-nowrap"
                  style={
                    precisionTargetLang === tl
                      ? { backgroundColor: theme.accent, color: '#FFF8F0' }
                      : { color: theme.muted }
                  }
                >
                  {tl === 'zh' ? '中文' : tl === 'en' ? 'EN' : 'العربية'}
                </button>
              ))}
              {pageTr?.error && (
                <button
                  type="button"
                  onClick={() =>
                    void fetchPrecisionPageTranslation(
                      chapterIndex,
                      page.index,
                      page.paragraphs,
                      pageNumLabel,
                      precisionTargetLang,
                      true
                    )
                  }
                  className="underline underline-offset-2 cursor-pointer"
                  style={{ color: theme.accent }}
                >
                  {isZh ? '重试' : 'Retry'}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Main Book Prose (single-click any word for instant AI dictionary lookup) */}
        <div
          onMouseUp={handleTextSelection}
          onTouchEnd={handleTextSelection}
          onClick={handleTapWordLookup}
          className="flex-1 overflow-y-auto pr-1 cursor-text"
          style={{
            fontFamily:
              rtl && !isArabicAppleFont(prefs.font)
                ? '"Amiri", "Noto Naskh Arabic", "Scheherazade New", "Traditional Arabic", serif'
                : fontMeta.family,
            fontSize: `${rtl ? Math.max(prefs.fontSize + 4, 22) : prefs.fontSize}px`,
            lineHeight: rtl ? Math.max(prefs.lineHeight, 2.3) : prefs.lineHeight,
            wordSpacing: rtl ? '0.05em' : undefined,
            letterSpacing: rtl ? '0' : prefs.letterSpacing ? `${prefs.letterSpacing}em` : undefined,
            fontFeatureSettings: rtl ? '"liga" 1, "calt" 1, "mark" 1, "mkmk" 1' : '"kern" 1, "liga" 1',
            unicodeBidi: rtl ? 'plaintext' : undefined,
            color: theme.ink,
          }}
        >
          {page.isChapterStart && (
            <header className="mb-7 pb-5 break-inside-avoid" style={{ borderBottom: `1px solid ${theme.border}` }}>
              <div
                className="mb-1.5 flex items-center justify-between text-[11px] uppercase tracking-[0.16em]"
                style={{ color: theme.muted }}
              >
                <span>{isZh ? `第 ${chapterIndex + 1} 章` : `Chapter ${chapterIndex + 1}`}</span>
                {chapterIndex === 0 && book.author && (
                  <span className="truncate max-w-[60%] normal-case tracking-normal opacity-85">{book.author}</span>
                )}
              </div>
              <h1
                className={`font-semibold ${
                  rtl || containsArabic(activeChapter.title)
                    ? 'text-2xl sm:text-[28px] leading-[1.85]'
                    : 'text-2xl sm:text-[26px] tracking-tight leading-snug'
                }`}
                style={{ color: theme.ink, textWrap: 'balance' }}
              >
                {containsArabic(activeChapter.title) ? normalizeArabicProse(activeChapter.title) : activeChapter.title}
              </h1>
            </header>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: `${prefs.paragraphSpacing}px` }}>
            {page.paragraphs.map((rawPara, idx) => {
              const blockEl = renderEditorialBlock(rawPara, `${activeChapter.id}_${page.index}_${idx}`, currentChapterAnnotations);
              if (!blockEl) return null;
              const segIdx = nonEmptyIndexMap.get(idx);
              const matchedSeg =
                precisionTranslateActive && pageTr && !pageTr.loading && segIdx !== undefined
                  ? pageTr.segments[segIdx]
                  : undefined;

              if (!precisionTranslateActive || !matchedSeg?.translation) {
                return blockEl;
              }

              return (
                <div key={`bi_${activeChapter.id}_${page.index}_${idx}`} className="space-y-1.5">
                  {blockEl}
                  <p
                    dir={isTargetRtl ? 'rtl' : 'ltr'}
                    lang={isTargetRtl ? 'ar' : precisionTargetLang === 'zh' ? 'zh-Hans' : 'en'}
                    onClick={(e) => e.stopPropagation()}
                    className="m-0 break-words whitespace-pre-line"
                    style={{
                      color: theme.muted,
                      fontSize: `${Math.max(13.5, Math.round(prefs.fontSize * 0.86))}px`,
                      lineHeight: isTargetRtl ? 2.1 : 1.78,
                      fontFamily: isTargetRtl
                        ? '"Amiri", "Noto Naskh Arabic", serif'
                        : precisionTargetLang === 'zh'
                          ? '"Noto Serif SC", "PingFang SC", serif'
                          : '"Lora", Georgia, serif',
                    }}
                  >
                    {matchedSeg.translation}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Concise Terminology Notes at Page Foot when Precision Translation is Active */}
          {precisionTranslateActive && pageTr && !pageTr.loading && pageTr.glossary.length > 0 && (
            <div
              dir="ltr"
              onClick={(e) => e.stopPropagation()}
              className="mt-6 pt-3 border-t font-sans text-[11.5px] space-y-1"
              style={{ borderColor: theme.border, color: theme.muted }}
            >
              <div className="font-semibold text-[10.5px] uppercase tracking-wider opacity-85">
                {isZh ? '本页校注' : 'Page Notes'}
              </div>
              {pageTr.glossary.map((g, gi) => (
                <div key={gi} className="leading-relaxed">
                  <span className="font-medium" style={{ color: theme.ink }}>{g.term}</span>
                  <span className="mx-1.5 opacity-60">→</span>
                  <span style={{ color: theme.ink }}>{g.translation}</span>
                  {g.note ? <span className="ml-1 opacity-80">· {g.note}</span> : null}
                </div>
              ))}
            </div>
          )}

          {/* End-of-book return banner in single-page mode on final page of final chapter */}
          {effectiveLayout === 'single' && chapterIndex >= chapters.length - 1 && page.index >= pages.length - 1 && (
            <div
              className="mt-8 rounded-2xl p-5 text-center select-none"
              style={{ backgroundColor: theme.bg, border: `1px solid ${theme.border}` }}
              onClick={(e) => e.stopPropagation()}
            >
              <CheckCircle2 className="mx-auto mb-2 h-7 w-7 text-[var(--i2-brand)]" />
              <div className="text-sm font-semibold">{isZh ? '全书已读完' : 'Finished Reading'}</div>
              <button
                type="button"
                onClick={() => {
                  handleCloseWithSummary();
                }}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold text-[var(--i2-on-brand)] cursor-pointer"
                style={{ backgroundColor: theme.accent }}
              >
                <ChevronLeft className="h-4 w-4" />
                <span>{isZh ? '返回书架' : 'Back to Library'}</span>
              </button>
            </div>
          )}
        </div>

        {/* 真书页脚：页码居中（百分比在底部进度条里已有） */}
        <div
          className="mt-5 text-center text-[11px] font-medium tabular-nums select-none"
          style={{ color: theme.muted }}
        >
          <span className="sr-only">{exactProgressPct}%</span>
          {pageNumLabel}
        </div>
        </div>
      </div>
    );
  };

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={book.title}
      className="fixed inset-0 z-[70] flex flex-col overflow-hidden transition-colors duration-300 select-text"
      style={{
        backgroundColor: theme.bg,
        backgroundImage: theme.isGlass
          ? 'radial-gradient(ellipse 80% 55% at 20% 0%, rgba(198,204,213, 0.16), transparent 60%), radial-gradient(ellipse 70% 50% at 85% 100%, rgba(138,129,114, 0.14), transparent 60%)'
          : undefined,
        color: theme.ink,
      }}
    >
      {/* ================================================================= */}
      {/* APPLE BOOKS TOP NAVIGATION BAR (Frosted Glass · Auto-hides)       */}
      {/* ================================================================= */}
      <header
        className={`absolute inset-x-0 top-0 z-30 flex min-h-[56px] items-center justify-between gap-2 px-3 sm:px-6 backdrop-blur-2xl select-none transition-[opacity,transform] duration-200 ${
          chromeVisible || appearanceOpen || drawerOpen || searchOpen || aiOpen
            ? 'translate-y-0 opacity-100'
            : '-translate-y-full opacity-0 pointer-events-none'
        }`}
        style={{
          backgroundColor: theme.chromeBg,
          borderBottom: `1px solid ${theme.border}`,
          paddingTop: 'max(0.35rem, env(safe-area-inset-top))',
          paddingBottom: '0.35rem',
        }}
      >
        {/* Left: Back to Bookshelf + Contents Drawer */}
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => {
              handleCloseWithSummary();
            }}
            className="inline-flex h-9 items-center gap-1 rounded-xl px-3 text-xs font-semibold transition-opacity hover:opacity-80 cursor-pointer"
            style={{
              backgroundColor: theme.isDark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.06)',
              color: theme.ink,
            }}
          >
            <ChevronLeft className="h-4 w-4" />
            <span>{isZh ? '返回' : 'Back'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setDrawerOpen((v) => !v);
              setAppearanceOpen(false);
              setSearchOpen(false);
            }}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl transition-opacity hover:opacity-75 cursor-pointer"
            style={{
              backgroundColor: drawerOpen ? (theme.isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.06)') : 'transparent',
              color: theme.ink,
            }}
            title={isZh ? '目录、书签与笔记' : 'Contents & Bookmarks'}
          >
            <List className="h-4 w-4" />
          </button>
        </div>

        {/* Center: Clean Book Title */}
        <div className="min-w-0 flex-1 text-center px-2">
          <div
            dir={rtl || containsArabic(book.title) ? 'rtl' : 'auto'}
            lang={rtl || containsArabic(book.title) ? 'ar' : undefined}
            className={`truncate font-semibold ${
              rtl || containsArabic(book.title) ? 'font-arabic-ui text-sm' : 'text-xs sm:text-[13px] tracking-tight'
            }`}
          >
            {book.title}
          </div>
          <div className="truncate text-[10px]" style={{ color: theme.muted }}>
            {activeChapter.title} · {isZh ? '点任意单词可查词' : 'Tap any word to look up'}
          </div>
        </div>

        {/* Right: Precision Page Translation, AI Explain Page, Read Aloud, Auto-Scroll (when in scroll), Search, aA Typography, Bookmark Ribbon, Fullscreen */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setPrecisionTranslateActive((v) => !v)}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 sm:px-3 text-xs font-semibold transition cursor-pointer"
            style={
              precisionTranslateActive
                ? {
                    backgroundColor: theme.accent,
                    borderColor: theme.accent,
                    color: '#FFF8F0',
                  }
                : {
                    backgroundColor: theme.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.04)',
                    borderColor: theme.border,
                    color: theme.ink,
                  }
            }
            title={isZh ? '开启逐段精确双语对照翻译' : 'Toggle precision page translation'}
          >
            <Languages className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{isZh ? '精确译文' : 'Translate'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (pageAiOpen && pageAiKey === currentPageKey && pageAiAnswer) {
                setPageAiOpen(false);
              } else {
                void handleExplainCurrentPage();
              }
            }}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--i2-brand)] px-3 text-xs font-semibold text-[var(--i2-on-brand)] shadow-sm transition hover:bg-[var(--i2-brand-hover)] cursor-pointer"
            title={isZh ? 'AI 分析本页大意与讲解思路' : 'AI explain current page'}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{isZh ? 'ONE AI 讲解' : 'AI Explain'}</span>
            <span className="sm:hidden">AI</span>
          </button>

          {effectiveLayout === 'scroll' && (
            <button
              type="button"
              onClick={() => setAutoScrolling((v) => !v)}
              className="inline-flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-medium transition cursor-pointer"
              style={{
                backgroundColor: autoScrolling ? `${theme.accent}24` : 'transparent',
                color: autoScrolling ? theme.accent : theme.ink,
                border: autoScrolling ? `1px solid ${theme.accent}` : '1px solid transparent',
              }}
              title={autoScrolling ? (isZh ? '暂停自动滚屏' : 'Pause auto-scroll') : isZh ? '开启自动滚屏' : 'Start auto-scroll'}
            >
              {autoScrolling ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span className="hidden lg:inline">{autoScrolling ? (isZh ? '暂停' : 'Pause') : isZh ? '巡航' : 'Cruise'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleToggleReadAloud()}
            className="inline-flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-medium transition-opacity hover:opacity-80 cursor-pointer"
            style={{
              backgroundColor: isSpeaking ? theme.accent : 'transparent',
              color: isSpeaking ? '#FFF8F0' : theme.ink,
            }}
            title={isSpeaking ? (isZh ? '停止朗读' : 'Stop listening') : isZh ? '真人语音朗读本页' : 'Read aloud'}
          >
            {isSpeaking ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            <span className="hidden lg:inline">
              {isSpeaking
                ? `${isZh ? '停止' : 'Stop'} ${prefs.readAloudRate.toFixed(1)}x`
                : isZh
                  ? '朗读'
                  : 'Listen'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              setAppearanceOpen(false);
            }}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl transition-opacity hover:opacity-75 cursor-pointer"
            style={{
              backgroundColor: searchOpen ? (theme.isDark ? 'rgba(198,204,213,0.16)' : 'rgba(178,58,38,0.10)') : 'transparent',
              color: theme.ink,
            }}
            title={isZh ? '书内搜索' : 'Search in book'}
          >
            <Search className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              setAppearanceOpen((v) => !v);
              setSearchOpen(false);
            }}
            className="inline-flex h-9 items-center justify-center rounded-xl px-2.5 text-sm font-serif font-semibold tracking-tight transition-opacity hover:opacity-75 cursor-pointer"
            style={{
              backgroundColor: appearanceOpen ? (theme.isDark ? 'rgba(198,204,213,0.16)' : 'rgba(178,58,38,0.10)') : 'transparent',
              color: theme.ink,
            }}
            title={isZh ? '字体、主题与排版' : 'Themes & Settings'}
          >
            aA
          </button>

          <button
            type="button"
            onClick={() => void toggleBookmark()}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl transition-transform active:scale-[0.96] cursor-pointer"
            style={{ color: activeBookmark ? theme.accent : theme.ink }}
            title={activeBookmark ? (isZh ? '取消本页书签' : 'Remove bookmark') : isZh ? '添加书签' : 'Bookmark page'}
          >
            <Bookmark className="h-4 w-4" fill={activeBookmark ? theme.accent : 'none'} />
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-xl transition-opacity hover:opacity-75 cursor-pointer"
            style={{ color: theme.muted }}
            title={isFullscreen ? (isZh ? '退出全屏' : 'Exit fullscreen') : isZh ? '全屏阅读' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>

        {/* =============================================================== */}
        {/* APPLE BOOKS "aA" THEMES & TYPOGRAPHY POPOVER (Frosted Glass)    */}
        {/* =============================================================== */}
        {appearanceOpen && (
          <div
            className="absolute right-3 sm:right-6 top-16 z-50 max-h-[82vh] w-[min(92vw,364px)] overflow-y-auto rounded-2xl p-4 shadow-2xl backdrop-blur-2xl"
            style={{
              backgroundColor: theme.popoverBg,
              border: `1px solid ${theme.border}`,
              color: theme.ink,
            }}
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold tracking-tight">{isZh ? 'Apple Books 阅读与排版' : 'Themes & Typography'}</span>
              <button
                type="button"
                onClick={() => setAppearanceOpen(false)}
                className="inline-flex h-6 w-6 items-center justify-center rounded-lg cursor-pointer opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Reading Background Presets + Custom Background */}
            <div className="grid grid-cols-4 gap-2 pb-4" style={{ borderBottom: `1px solid ${theme.border}` }}>
              {(Object.keys(THEME_TOKENS) as AppleThemeId[]).map((tid) => {
                const t = THEME_TOKENS[tid];
                const active = prefs.theme === tid;
                return (
                  <button
                    key={tid}
                    type="button"
                    onClick={() => setPrefs((p) => ({ ...p, theme: tid }))}
                    className="flex flex-col items-center gap-1 cursor-pointer group"
                  >
                    <span
                      className="flex h-9 w-9 items-center justify-center rounded-full text-[11px] font-serif font-semibold transition-transform group-hover:scale-105"
                      style={{
                        backgroundColor: tid === 'custom' ? prefs.customBgColor : t.swatch,
                        color: t.ink,
                        border: active ? `2.5px solid ${theme.accent}` : `1.5px solid ${t.swatchRing}`,
                        boxShadow: active ? `0 0 12px ${theme.accent}44` : undefined,
                      }}
                    >
                      Aa
                    </span>
                    <span className="text-[10px] truncate max-w-full" style={{ color: active ? theme.accent : theme.muted }}>
                      {t.label}
                    </span>
                  </button>
                );
              })}
            </div>

            {prefs.theme === 'custom' && (
              <div className="flex items-center justify-between py-2.5 text-[11px]" style={{ borderBottom: `1px solid ${theme.border}` }}>
                <span style={{ color: theme.muted }}>自定义背景色</span>
                <input
                  type="color"
                  value={prefs.customBgColor}
                  onChange={(e) => setPrefs((p) => ({ ...p, customBgColor: e.target.value }))}
                  className="h-7 w-10 cursor-pointer rounded border-0 bg-transparent"
                />
              </div>
            )}

            {/* Font Size Stepper */}
            <div className="py-3" style={{ borderBottom: `1px solid ${theme.border}` }}>
              <div className="mb-2 flex items-center justify-between text-[11px]" style={{ color: theme.muted }}>
                <span>{isZh ? '字号大小' : 'Font Size'}</span>
                <span className="font-mono">{prefs.fontSize} px</span>
              </div>
              <div className="grid grid-cols-2 overflow-hidden rounded-xl" style={{ border: `1px solid ${theme.border}` }}>
                <button
                  type="button"
                  onClick={() => setPrefs((p) => ({ ...p, fontSize: Math.max(13, p.fontSize - 1) }))}
                  className="py-2 text-xs font-medium hover:opacity-75 cursor-pointer"
                  style={{ borderRight: `1px solid ${theme.border}` }}
                >
                  A-
                </button>
                <button
                  type="button"
                  onClick={() => setPrefs((p) => ({ ...p, fontSize: Math.min(30, p.fontSize + 1) }))}
                  className="py-2 text-base font-medium hover:opacity-75 cursor-pointer"
                >
                  A+
                </button>
              </div>
            </div>

            {/* Font Family — Cleanly Grouped by Script (System / Chinese / Arabic / English / Custom) */}
            <div className="py-3 space-y-3" style={{ borderBottom: `1px solid ${theme.border}` }}>
              {([
                { script: 'system' as const, title: isZh ? '系统字体' : 'System' },
                { script: 'zh' as const, title: isZh ? '中文字体' : 'Chinese' },
                { script: 'ar' as const, title: isZh ? '阿拉伯语字体 · العربية' : 'Arabic · العربية' },
                { script: 'en' as const, title: isZh ? '英文字体' : 'English' },
              ]).map((group) => (
                <div key={group.script}>
                  <div className="mb-1.5 text-[11px] font-medium" style={{ color: theme.muted }}>
                    {group.title}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(Object.keys(FONT_STACKS) as Array<Exclude<AppleFontId, 'custom'>>)
                      .filter((fid) => FONT_STACKS[fid].script === group.script)
                      .map((fid) => {
                        const f = FONT_STACKS[fid];
                        const active = prefs.font === fid;
                        return (
                          <button
                            key={fid}
                            type="button"
                            onClick={() => setPrefs((p) => ({ ...p, font: fid }))}
                            className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs transition-colors cursor-pointer"
                            style={{
                              border: `1px solid ${active ? theme.accent : theme.border}`,
                              backgroundColor: active ? `${theme.accent}18` : 'transparent',
                              color: active ? theme.accent : theme.ink,
                            }}
                          >
                            <span className="truncate font-sans text-[11px]">{f.label}</span>
                            <span
                              dir={group.script === 'ar' ? 'rtl' : 'ltr'}
                              lang={group.script === 'ar' ? 'ar' : undefined}
                              className="shrink-0 text-sm leading-none"
                              style={{ fontFamily: f.family }}
                            >
                              {f.sample}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              ))}
              <div>
                <div className="mb-1 text-[11px] font-medium" style={{ color: theme.muted }}>
                  {isZh ? '自定义本地字体' : 'Custom Font'}
                </div>
                <input
                  type="text"
                  value={prefs.customFontFamily || ''}
                  onChange={(e) => {
                    const clean = sanitizeCustomFontName(e.target.value);
                    setPrefs((p) => ({ ...p, customFontFamily: clean, font: clean ? 'custom' : p.font }));
                  }}
                  placeholder={isZh ? '例如：LXGW WenKai / Traditional Arabic' : 'e.g. Palatino / Amiri'}
                  className="w-full rounded-xl px-2.5 py-1.5 text-xs bg-transparent outline-none"
                  style={{ border: `1px solid ${theme.border}` }}
                />
              </div>
            </div>

            {/* Custom Text Color + Reset */}
            <div className="py-3" style={{ borderBottom: `1px solid ${theme.border}` }}>
              <div className="mb-2 flex items-center justify-between text-[11px]" style={{ color: theme.muted }}>
                <span>{isZh ? '文字颜色' : 'Text Color'}</span>
                {prefs.customTextColor && (
                  <button
                    type="button"
                    onClick={() => setPrefs((p) => ({ ...p, customTextColor: null }))}
                    className="cursor-pointer text-[11px] font-medium hover:underline"
                    style={{ color: theme.accent }}
                  >
                    恢复默认
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {TEXT_COLOR_PRESETS.map((c) => (
                  <button
                    key={c.label}
                    type="button"
                    onClick={() => setPrefs((p) => ({ ...p, customTextColor: c.value || null }))}
                    className="h-6 w-6 cursor-pointer rounded-full border transition hover:scale-110"
                    style={{
                      backgroundColor: c.value || baseTheme.ink,
                      borderColor: (prefs.customTextColor || '') === c.value ? theme.accent : theme.border,
                      borderWidth: (prefs.customTextColor || '') === c.value ? 2 : 1,
                    }}
                    title={c.label}
                  />
                ))}
                <input
                  type="color"
                  value={prefs.customTextColor || baseTheme.ink}
                  onChange={(e) => setPrefs((p) => ({ ...p, customTextColor: e.target.value }))}
                  className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent"
                  title="自定义文字色"
                />
              </div>
            </div>

            {/* Spacing, Tracking, Margins, Direction, Alignment & Layout */}
            <div className="pt-3 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[11px]" style={{ color: theme.muted }}>
                  <span className="flex justify-between"><span>行距</span><span className="font-mono">{prefs.lineHeight.toFixed(1)}</span></span>
                  <input type="range" min={1.4} max={2.4} step={0.1} value={prefs.lineHeight} onChange={(e) => setPrefs((p) => ({ ...p, lineHeight: Number(e.target.value) }))} className="mt-1 w-full" style={{ accentColor: theme.accent }} />
                </label>
                <label className="text-[11px]" style={{ color: theme.muted }}>
                  <span className="flex justify-between">
                    <span>字间距</span>
                    <span className="font-mono">{rtl ? '0(阿语)' : `${(prefs.letterSpacing || 0).toFixed(2)}em`}</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={0.12}
                    step={0.01}
                    disabled={rtl}
                    value={rtl ? 0 : prefs.letterSpacing || 0}
                    onChange={(e) => setPrefs((p) => ({ ...p, letterSpacing: Number(e.target.value) }))}
                    className="mt-1 w-full disabled:opacity-40"
                    style={{ accentColor: theme.accent }}
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="text-[11px]" style={{ color: theme.muted }}>
                  <span className="flex justify-between"><span>页边距</span><span className="font-mono">{prefs.pageMargin}px</span></span>
                  <input type="range" min={16} max={64} step={4} value={prefs.pageMargin} onChange={(e) => setPrefs((p) => ({ ...p, pageMargin: Number(e.target.value) }))} className="mt-1 w-full" style={{ accentColor: theme.accent }} />
                </label>
                <label className="text-[11px]" style={{ color: theme.muted }}>
                  <span className="flex justify-between"><span>版心宽度</span><span className="font-mono">{prefs.maxWidth}px</span></span>
                  <input type="range" min={560} max={940} step={20} value={prefs.maxWidth} onChange={(e) => setPrefs((p) => ({ ...p, maxWidth: Number(e.target.value) }))} className="mt-1 w-full" style={{ accentColor: theme.accent }} />
                </label>
              </div>

              <div>
                <div className="mb-1 text-[11px]" style={{ color: theme.muted }}>{isZh ? '阅读方向' : 'Direction'}</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {([
                    { id: 'auto' as ReaderDirectionMode, label: isZh ? `自动${autoDetectedRtl ? '(RTL)' : '(LTR)'}` : 'Auto' },
                    { id: 'ltr' as ReaderDirectionMode, label: 'LTR →' },
                    { id: 'rtl' as ReaderDirectionMode, label: '← RTL' },
                  ]).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPrefs((p) => ({ ...p, readingDirection: opt.id }))}
                      className="rounded-xl py-1.5 text-[11px] font-medium cursor-pointer"
                      style={{
                        border: `1px solid ${(prefs.readingDirection || 'auto') === opt.id ? theme.accent : theme.border}`,
                        color: (prefs.readingDirection || 'auto') === opt.id ? theme.accent : theme.ink,
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {(['justify', 'left'] as const).map((al) => (
                  <button
                    key={al}
                    type="button"
                    onClick={() => setPrefs((p) => ({ ...p, textAlign: al }))}
                    className="rounded-xl py-1.5 text-xs font-medium cursor-pointer"
                    style={{
                      border: `1px solid ${prefs.textAlign === al ? theme.accent : theme.border}`,
                      color: prefs.textAlign === al ? theme.accent : theme.ink,
                    }}
                  >
                    {al === 'justify' ? '两端对齐' : '左对齐'}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: 'spread' as AppleLayoutMode, label: '双页摊开' },
                  { id: 'single' as AppleLayoutMode, label: '单页翻阅' },
                  { id: 'scroll' as AppleLayoutMode, label: '连续滚动' },
                ].map((opt) => {
                  const active = prefs.layout === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPrefs((p) => ({ ...p, layout: opt.id }))}
                      className="rounded-xl py-1.5 text-xs font-medium cursor-pointer"
                      style={{
                        border: `1px solid ${active ? theme.accent : theme.border}`,
                        backgroundColor: active ? `${theme.accent}18` : 'transparent',
                        color: active ? theme.accent : theme.ink,
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {/* Apple Books Enhanced Assist: Focus Ruler, Auto-Scroll Cruise & Read-Aloud Speed */}
              <div className="pt-3 space-y-2.5" style={{ borderTop: `1px solid ${theme.border}` }}>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: theme.muted }}>
                    <Focus className="h-3.5 w-3.5" />
                    <span>{isZh ? '专注阅读尺' : 'Focus Reading Guide'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setPrefs((p) => ({ ...p, focusRuler: !p.focusRuler }))}
                    className="rounded-lg px-2.5 py-1 text-[11px] font-medium transition cursor-pointer"
                    style={{
                      border: `1px solid ${prefs.focusRuler ? theme.accent : theme.border}`,
                      backgroundColor: prefs.focusRuler ? `${theme.accent}22` : 'transparent',
                      color: prefs.focusRuler ? theme.accent : theme.ink,
                    }}
                  >
                    {prefs.focusRuler ? (isZh ? '已开启' : 'On') : isZh ? '关闭' : 'Off'}
                  </button>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]" style={{ color: theme.muted }}>
                    <span>{isZh ? '朗读语速' : 'Read-Aloud Speed'}</span>
                    <span className="font-mono tabular-nums">{(prefs.readAloudRate || 1).toFixed(2)}x</span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[0.8, 1.0, 1.25, 1.5].map((rate) => {
                      const active = Math.abs((prefs.readAloudRate || 1) - rate) < 0.04;
                      return (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => setPrefs((p) => ({ ...p, readAloudRate: rate }))}
                          className="rounded-lg py-1 text-[11px] font-mono tabular-nums cursor-pointer"
                          style={{
                            border: `1px solid ${active ? theme.accent : theme.border}`,
                            backgroundColor: active ? `${theme.accent}18` : 'transparent',
                            color: active ? theme.accent : theme.ink,
                          }}
                        >
                          {rate}x
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]" style={{ color: theme.muted }}>
                    <span>{isZh ? '自动巡航滚屏' : 'Auto-Scroll Cruise'}</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (prefs.layout !== 'scroll') {
                          setPrefs((p) => ({ ...p, layout: 'scroll' }));
                          setAutoScrolling(true);
                        } else {
                          setAutoScrolling((v) => !v);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium cursor-pointer"
                      style={{
                        border: `1px solid ${autoScrolling ? theme.accent : theme.border}`,
                        backgroundColor: autoScrolling ? `${theme.accent}22` : 'transparent',
                        color: autoScrolling ? theme.accent : theme.ink,
                      }}
                    >
                      {autoScrolling ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      <span>{autoScrolling ? (isZh ? '暂停' : 'Pause') : isZh ? '开始' : 'Start'}</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      { speed: 0.65, label: isZh ? '慢速' : 'Slow' },
                      { speed: 1.0, label: isZh ? '标准' : 'Normal' },
                      { speed: 1.5, label: isZh ? '快速' : 'Fast' },
                    ].map((s) => {
                      const active = Math.abs((prefs.autoScrollSpeed || 1) - s.speed) < 0.1;
                      return (
                        <button
                          key={s.speed}
                          type="button"
                          onClick={() => setPrefs((p) => ({ ...p, autoScrollSpeed: s.speed }))}
                          className="rounded-lg py-1 text-[11px] cursor-pointer"
                          style={{
                            border: `1px solid ${active ? theme.accent : theme.border}`,
                            backgroundColor: active ? `${theme.accent}18` : 'transparent',
                            color: active ? theme.accent : theme.ink,
                          }}
                        >
                          {s.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* =============================================================== */}
        {/* IN-BOOK SEARCH POPOVER (Frosted Glass)                          */}
        {/* =============================================================== */}
        {searchOpen && (
          <div
            className="absolute right-3 sm:right-6 top-16 z-50 w-[min(92vw,348px)] rounded-2xl p-3.5 shadow-2xl backdrop-blur-2xl"
            style={{
              backgroundColor: theme.popoverBg,
              border: `1px solid ${theme.border}`,
              color: theme.ink,
            }}
          >
            <div className="flex items-center gap-2 rounded-xl px-2.5 py-2" style={{ border: `1px solid ${theme.border}` }}>
              <Search className="h-3.5 w-3.5 shrink-0 opacity-60" />
              <input
                type="text"
                autoFocus
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={isZh ? '在全书章节中搜索关键词…' : 'Search inside this book…'}
                className="w-full bg-transparent text-xs focus:outline-none"
                style={{ color: theme.ink }}
              />
              {searchTerm && (
                <button type="button" onClick={() => setSearchTerm('')} className="cursor-pointer opacity-60 hover:opacity-100">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="mt-2.5 max-h-64 overflow-y-auto space-y-1.5">
              {searchTerm.trim() && searchMatches.length === 0 && (
                <div className="py-5 text-center text-xs" style={{ color: theme.muted }}>
                  {isZh ? '未找到匹配片段' : 'No matches found'}
                </div>
              )}
              {searchMatches.map((m, idx) => (
                <button
                  key={`${m.chapterIdx}_${idx}`}
                  type="button"
                  onClick={() => {
                    recordJumpBack();
                    setChapterIndex(m.chapterIdx);
                    setPageIndex(0);
                    setSearchOpen(false);
                  }}
                  className="w-full rounded-xl p-2.5 text-left transition-opacity hover:opacity-80 cursor-pointer"
                  style={{ border: `1px solid ${theme.border}` }}
                >
                  <div className="text-[11px] font-semibold" style={{ color: theme.accent }}>
                    {m.chapterTitle}
                  </div>
                  <div className="mt-1 text-xs leading-relaxed line-clamp-2" style={{ color: theme.muted }}>
                    {m.snippet}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </header>

      {/* ================================================================= */}
      {/* MAIN READING STAGE                                                */}
      {/* ================================================================= */}
      <div
        className="relative flex flex-1 min-h-0 overflow-hidden"
        style={{
          paddingTop: chromeVisible || appearanceOpen || drawerOpen || searchOpen || aiOpen ? '56px' : '0px',
          paddingBottom: chromeVisible || appearanceOpen || drawerOpen || searchOpen || aiOpen ? '78px' : '0px',
          transition: 'padding 220ms ease',
        }}
      >
        {/* Slide-Over Left Contents / Bookmarks / Highlights Drawer */}
        {drawerOpen && (
          <aside
            className="absolute inset-y-0 left-0 z-40 flex w-[min(86vw,328px)] flex-col shadow-2xl backdrop-blur-2xl"
            style={{
              backgroundColor: theme.popoverBg,
              borderRight: `1px solid ${theme.border}`,
              color: theme.ink,
            }}
          >
            {/* Book mini header */}
            <div className="flex items-center gap-3 p-4" style={{ borderBottom: `1px solid ${theme.border}` }}>
              {book.coverImage ? (
                <img
                  src={book.coverImage}
                  alt={book.title}
                  className="h-14 w-10 shrink-0 rounded-md object-cover shadow-sm"
                />
              ) : (
                <div
                  className="flex h-14 w-10 shrink-0 items-center justify-center rounded-md"
                  style={{ backgroundColor: theme.border }}
                >
                  <BookOpen className="h-4 w-4" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-semibold">{book.title}</div>
                <div className="truncate text-[11px] mt-0.5" style={{ color: theme.muted }}>
                  {book.author}
                </div>
                <div className="mt-1 text-[10px] font-medium" style={{ color: theme.accent }}>
                  {isZh ? `已读 ${progressPercent}% · 共 ${chapters.length} 章` : `${progressPercent}% · ${chapters.length} chapters`}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer opacity-70 hover:opacity-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Segmented Tab Control */}
            <div className="grid grid-cols-3 gap-1 p-2.5" style={{ borderBottom: `1px solid ${theme.border}` }}>
              {[
                { id: 'toc' as const, label: `目录 (${chapters.length})` },
                { id: 'bookmarks' as const, label: `书签 (${bookmarks.length})` },
                { id: 'notes' as const, label: `笔记 (${highlightsAndNotes.length})` },
              ].map((t) => {
                const active = drawerTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setDrawerTab(t.id)}
                    className="rounded-lg py-1.5 text-[11px] font-medium transition-colors cursor-pointer"
                    style={{
                      backgroundColor: active
                        ? theme.isDark
                          ? 'rgba(255,255,255,0.14)'
                          : 'rgba(0,0,0,0.07)'
                        : 'transparent',
                      color: active ? theme.ink : theme.muted,
                    }}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-3 space-y-1">
              {drawerTab === 'toc' &&
                chapters.map((ch, idx) => {
                  const active = idx === chapterIndex;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        recordJumpBack();
                        jumpToChapter(idx);
                        setDrawerOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-xs transition-colors cursor-pointer"
                      style={{
                        backgroundColor: active
                          ? theme.isDark
                            ? 'rgba(198,204,213,0.16)'
                            : 'rgba(178,58,38,0.10)'
                          : 'transparent',
                        color: active ? theme.accent : theme.ink,
                        fontWeight: active ? 600 : 400,
                      }}
                    >
                      <span className="line-clamp-2">{ch.title}</span>
                      <span className="shrink-0 font-mono text-[10px] opacity-60">{idx + 1}</span>
                    </button>
                  );
                })}

              {drawerTab === 'bookmarks' &&
                (bookmarks.length === 0 ? (
                  <div className="py-12 text-center text-xs" style={{ color: theme.muted }}>
                    {isZh ? '点击右上角书签图标，随时收藏当前页。' : 'Tap the top-right bookmark icon to save any page.'}
                  </div>
                ) : (
                  bookmarks.map((bm) => {
                    const chIdx = Math.max(0, chapters.findIndex((c) => c.id === bm.chapterId));
                    return (
                      <div
                        key={bm.id}
                        className="flex items-start justify-between gap-2 rounded-xl p-2.5"
                        style={{ border: `1px solid ${theme.border}` }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            recordJumpBack();
                            setChapterIndex(chIdx);
                            setPageIndex(typeof bm.pageIndex === 'number' ? bm.pageIndex : 0);
                            setDrawerOpen(false);
                          }}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5 text-xs font-semibold">
                            <Bookmark className="h-3 w-3 shrink-0 text-[var(--i2-brand)]" fill="currentColor" />
                            <span className="truncate">{bm.selectedText.replace(/^书签：/, '')}</span>
                          </div>
                          {bm.note && (
                            <div className="mt-1 text-[11px] line-clamp-2" style={{ color: theme.muted }}>
                              {bm.note}
                            </div>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteAnnotation(bm.id)}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg cursor-pointer opacity-50 hover:opacity-100"
                          title={isZh ? '删除书签' : 'Delete bookmark'}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })
                ))}

              {drawerTab === 'notes' &&
                (highlightsAndNotes.length === 0 ? (
                  <div className="py-12 text-center text-xs" style={{ color: theme.muted }}>
                    {isZh ? '划选书中任意句子，即可高亮标注、写下感悟或呼唤 AI 伴读。' : 'Select any text to highlight, add a note, or ask AI.'}
                  </div>
                ) : (
                  highlightsAndNotes.map((ann) => {
                    const chIdx = Math.max(0, chapters.findIndex((c) => c.id === ann.chapterId));
                    const swatch = HIGHLIGHT_SWATCHES.find((s) => s.id === (ann.color || 'yellow')) || HIGHLIGHT_SWATCHES[0];
                    return (
                      <div
                        key={ann.id}
                        className="rounded-xl p-3 space-y-1.5"
                        style={{ border: `1px solid ${theme.border}` }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              recordJumpBack();
                              setChapterIndex(chIdx);
                              setPageIndex(typeof ann.pageIndex === 'number' ? ann.pageIndex : 0);
                              setDrawerOpen(false);
                            }}
                            className="flex-1 text-left cursor-pointer"
                          >
                            <div
                              className="border-l-2 pl-2 text-xs italic leading-relaxed line-clamp-3"
                              style={{ borderColor: swatch.dot }}
                            >
                              “{ann.selectedText}”
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteAnnotation(ann.id)}
                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg cursor-pointer opacity-50 hover:opacity-100"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                        {ann.note && <div className="text-xs leading-relaxed">{ann.note}</div>}
                        {ann.aiExplanation && (
                          <div className="text-[11px] leading-relaxed line-clamp-3" style={{ color: theme.muted }}>
                            AI 伴读：{stripReadingSymbols(ann.aiExplanation)}
                          </div>
                        )}
                      </div>
                    );
                  })
                ))}
            </div>
          </aside>
        )}

        {/* =============================================================== */}
        {/* BOOK PAGES CANVAS (SPREAD / SINGLE / CONTINUOUS SCROLL)         */}
        {/* =============================================================== */}
        <main
          className="relative flex flex-1 min-h-0 items-center justify-center overflow-hidden"
          onPointerMove={(e) => {
            if (!prefs.focusRuler) return;
            const rect = e.currentTarget.getBoundingClientRect();
            setFocusRulerY(Math.max(40, Math.min(rect.height - 40, e.clientY - rect.top)));
          }}
          onClick={(e) => {
            if (suppressClickRef.current) {
              suppressClickRef.current = false;
              return;
            }
            if (appearanceOpen) {
              setAppearanceOpen(false);
              return;
            }
            if (searchOpen) {
              setSearchOpen(false);
              return;
            }
            const target = e.target as HTMLElement | null;
            if (target?.closest('button, a, input, p, h1, h2, h3, [role="dialog"]')) return;
            const sel = window.getSelection()?.toString().trim() || '';
            if (!sel) setChromeVisible((v) => !v);
          }}
        >
          {/* Optional Apple Books Focus Reading Guide Overlay */}
          {prefs.focusRuler && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 z-20 transition-transform duration-75"
              style={{
                top: 0,
                transform: `translateY(${Math.round(focusRulerY - 34)}px)`,
                height: '68px',
                borderTop: `1px solid ${theme.accent}55`,
                borderBottom: `1px solid ${theme.accent}55`,
                background: theme.isDark
                  ? 'linear-gradient(180deg, rgba(198,204,213,0.08), rgba(198,204,213,0.03), rgba(198,204,213,0.08))'
                  : 'linear-gradient(180deg, rgba(178,58,38,0.08), rgba(178,58,38,0.02), rgba(178,58,38,0.08))',
              }}
            />
          )}

          {effectiveLayout === 'scroll' ? (
            <div
              ref={virtualScrollRef}
              onScroll={handleVirtualScroll}
              onWheel={() => {
                if (autoScrolling) setAutoScrolling(false);
              }}
              onTouchStart={() => {
                if (autoScrolling) setAutoScrolling(false);
              }}
              className={`h-full w-full overflow-y-auto overflow-x-hidden py-8 sm:py-12 ${
                theme.isGlass ? 'backdrop-blur-2xl' : ''
              }`}
              style={{
                backgroundColor: theme.pageBg,
                backgroundImage: theme.paperTexture,
                backgroundBlendMode: theme.paperBlend as React.CSSProperties['backgroundBlendMode'],
              }}
              dir={rtl ? 'rtl' : 'ltr'}
              onMouseUp={handleTextSelection}
              onTouchEnd={handleTextSelection}
              onClick={handleTapWordLookup}
            >
              {/* Virtualized Whole-Book Continuous Segment Stream */}
              <div
                style={{
                  maxWidth: `${prefs.maxWidth}px`,
                  marginInline: 'auto',
                  paddingLeft: `${prefs.pageMargin}px`,
                  paddingRight: `${prefs.pageMargin}px`,
                  fontFamily:
                    rtl && !isArabicAppleFont(prefs.font)
                      ? '"Amiri", "Noto Naskh Arabic", "Scheherazade New", "Traditional Arabic", serif'
                      : fontMeta.family,
                  fontSize: `${rtl ? Math.max(prefs.fontSize + 4, 22) : prefs.fontSize}px`,
                  lineHeight: rtl ? Math.max(prefs.lineHeight, 2.3) : prefs.lineHeight,
                  wordSpacing: rtl ? '0.05em' : undefined,
                  letterSpacing: rtl ? '0' : undefined,
                  fontFeatureSettings: rtl ? '"liga" 1, "calt" 1, "mark" 1, "mkmk" 1' : undefined,
                  unicodeBidi: rtl ? 'plaintext' : undefined,
                  color: theme.ink,
                }}
              >
                {virtualWindow.topSpacerHeight > 0 && (
                  <div style={{ height: `${virtualWindow.topSpacerHeight}px` }} aria-hidden="true" />
                )}

                {Array.from(
                  { length: Math.max(0, virtualWindow.renderEnd - virtualWindow.renderStart + 1) },
                  (_, offset) => {
                    const segIdx = virtualWindow.renderStart + offset;
                    const seg = getSegmentAt(segIdx);
                    if (!seg) {
                      return (
                        <div
                          key={`seg_loading_${segIdx}`}
                          ref={(node) => measureSegmentNode(segIdx, node)}
                          className="py-4"
                          style={{ paddingBottom: `${prefs.paragraphSpacing}px` }}
                        >
                          <div className="space-y-2.5 animate-pulse opacity-40">
                            <div className="h-4 w-11/12 rounded" style={{ backgroundColor: theme.border }} />
                            <div className="h-4 w-4/5 rounded" style={{ backgroundColor: theme.border }} />
                            <div className="h-4 w-3/4 rounded" style={{ backgroundColor: theme.border }} />
                          </div>
                        </div>
                      );
                    }

                    const rawPara = seg.text;
                    const para = rtl || containsArabic(rawPara) ? normalizeArabicProse(rawPara) : rawPara;
                    const paraIsArabic = rtl || isArabicHeavyText(para);
                    const segChapterAnnotations = annotations.filter((a) => a.chapterId === seg.chapterId);

                    return (
                      <div
                        key={seg.id}
                        data-segment-index={segIdx}
                        ref={(node) => measureSegmentNode(segIdx, node)}
                        style={{ paddingBottom: `${prefs.paragraphSpacing}px` }}
                      >
                        {seg.isChapterStart && (
                          <header
                            className={`${segIdx > 0 ? 'mt-8 pt-8' : ''} mb-6 pb-5`}
                            style={{
                              borderTop: segIdx > 0 ? `1px dashed ${theme.border}` : undefined,
                              borderBottom: `1px solid ${theme.border}`,
                            }}
                          >
                            <div className="text-[11px] uppercase tracking-[0.16em] font-sans" style={{ color: theme.muted }}>
                              {isZh
                                ? `第 ${seg.chapterIndex + 1} 章 / 共 ${chapters.length} 章`
                                : `Chapter ${seg.chapterIndex + 1} of ${chapters.length}`}
                            </div>
                            <h1
                              className={`mt-1.5 text-2xl sm:text-3xl font-semibold ${
                                rtl || containsArabic(seg.chapterTitle) ? 'leading-[1.85]' : 'tracking-tight'
                              }`}
                            >
                              {seg.chapterTitle}
                            </h1>
                          </header>
                        )}
                        {rawPara ? renderEditorialBlock(rawPara, `${seg.id}_blk`, segChapterAnnotations) : null}
                      </div>
                    );
                  }
                )}

                {virtualWindow.bottomSpacerHeight > 0 && (
                  <div style={{ height: `${virtualWindow.bottomSpacerHeight}px` }} aria-hidden="true" />
                )}
              </div>

              {loadingSegmentChunks && (
                <div
                  className="mt-4 flex items-center justify-center gap-2 py-2 text-xs font-sans"
                  style={{ color: theme.muted }}
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{isZh ? '正在分段加载后续章节…' : 'Loading next segments…'}</span>
                </div>
              )}

              <div
                className="mt-10 pt-6 flex items-center justify-between text-xs font-sans"
                style={{ borderTop: `1px solid ${theme.border}` }}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  disabled={chapterIndex === 0}
                  onClick={() => jumpToChapter(chapterIndex - 1)}
                  className="inline-flex items-center gap-1 rounded-xl px-3 py-2 font-medium disabled:opacity-30 cursor-pointer"
                  style={{ color: theme.accent }}
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>{isZh ? '上一章' : 'Previous'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleCloseWithSummary();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full px-5 py-2 font-semibold text-[var(--i2-on-brand)] cursor-pointer"
                  style={{ backgroundColor: theme.accent }}
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>{isZh ? '保存进度并返回书架' : 'Save & Back to Library'}</span>
                </button>
                <button
                  type="button"
                  disabled={chapterIndex >= chapters.length - 1}
                  onClick={() => jumpToChapter(chapterIndex + 1)}
                  className="inline-flex items-center gap-1 rounded-xl px-3 py-2 font-medium disabled:opacity-30 cursor-pointer"
                  style={{ color: theme.accent }}
                >
                  <span>{isZh ? '下一章' : 'Next'}</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : (
            <div className="relative flex h-full w-full items-center justify-center">
              {/* 整页铺满的书页（无卡片边框/圆角/堆叠阴影）+ 仿真卷页层 */}
              {/* In RTL Arabic books, dir="rtl" puts Page N on the RIGHT column and Page N+1 on the LEFT column — matching physical Arabic books */}
              <div
                key={`spread_${pageTurnAnim.seq}`}
                dir={effectiveLayout === 'spread' && rtl ? 'rtl' : 'ltr'}
                className={`reader-curl-scene relative flex h-full w-full overflow-hidden transition-colors duration-300 ${
                  effectiveLayout === 'spread' ? 'grid grid-cols-2' : 'flex-col'
                } ${theme.isGlass ? 'backdrop-blur-2xl' : ''} ${curl ? 'select-none' : ''} ${
                  !curl && pageTurnAnim.seq > 0
                    ? pageTurnAnim.dir > 0
                      ? 'apple-page-enter-next'
                      : 'apple-page-enter-prev'
                    : ''
                }`}
                style={{
                  backgroundColor: theme.pageBg,
                  backgroundImage: theme.paperTexture,
                  backgroundBlendMode: theme.paperBlend as React.CSSProperties['backgroundBlendMode'],
                  touchAction: 'pan-y',
                }}
                onPointerDown={handlePaperPointerDown}
                onPointerMove={handlePaperPointerMove}
                onPointerUp={handlePaperPointerUp}
                onPointerCancel={handlePaperPointerCancel}
              >
                {curl ? (
                  (() => {
                    const scene = getCurlScene(curl.dir);
                    if (!scene) return null;
                    const p = curl.progress;
                    const angle = scene.angleFrom + (scene.angleTo - scene.angleFrom) * p;
                    const tilt = curl.cornerTilt * Math.sin(p * Math.PI) * 5 * (rtl ? -1 : 1);
                    const shadeAmt = Math.sin(p * Math.PI);
                    const paperStyle: React.CSSProperties = {
                      backgroundColor: theme.pageBg,
                      backgroundImage: theme.paperTexture,
                      backgroundBlendMode: theme.paperBlend as React.CSSProperties['backgroundBlendMode'],
                    };
                    const foldFromLeft = scene.origin.startsWith('left');
                    const leafTransition =
                      curl.phase === 'drag'
                        ? 'none'
                        : curl.phase === 'auto'
                          ? 'transform 580ms cubic-bezier(0.3,0.7,0.3,1)'
                          : 'transform 340ms cubic-bezier(0.22,0.61,0.36,1)';
                    return (
                      <>
                        {/* 底下露出的目标页 */}
                        <div className="absolute inset-0" dir="ltr" style={paperStyle}>
                          {scene.spread ? (
                            <div className="grid h-full grid-cols-2">
                              <div className="h-full min-h-0 overflow-hidden">{renderStaticPageColumn(scene.underLeft)}</div>
                              <div className="h-full min-h-0 overflow-hidden">{renderStaticPageColumn(scene.underRight)}</div>
                            </div>
                          ) : (
                            renderStaticPageColumn(scene.under)
                          )}
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0"
                            style={{
                              background: `linear-gradient(${foldFromLeft ? '90deg' : '270deg'}, rgba(0,0,0,${(0.3 * shadeAmt).toFixed(3)}) 0%, rgba(0,0,0,0) 55%)`,
                            }}
                          />
                        </div>
                        {/* 翻起的页：正面当前页，背面为下一页（双页）或墨迹透印（单页） */}
                        <div
                          className="reader-curl-leaf absolute top-0 h-full"
                          style={{
                            width: scene.leafSide === 'full' ? '100%' : '50%',
                            left: scene.leafSide === 'right' ? '50%' : '0%',
                            transformOrigin: scene.origin,
                            transform: `rotateY(${angle}deg) rotateZ(${tilt}deg)`,
                            transition: leafTransition,
                          }}
                          onTransitionEnd={() => {
                            if (curl.phase !== 'drag') finalizeCurl();
                          }}
                        >
                          <div className="reader-curl-face absolute inset-0" style={paperStyle}>
                            {renderStaticPageColumn(scene.leaf)}
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-0"
                              style={{
                                background: `linear-gradient(${foldFromLeft ? '270deg' : '90deg'}, rgba(0,0,0,${(0.22 * shadeAmt).toFixed(3)}) 0%, rgba(0,0,0,0) 45%)`,
                              }}
                            />
                          </div>
                          <div className="reader-curl-face reader-curl-back absolute inset-0" style={paperStyle}>
                            {scene.backPage ? (
                              renderStaticPageColumn(scene.backPage)
                            ) : scene.backGhost ? (
                              <div className="h-full w-full" style={{ transform: 'scaleX(-1)', opacity: 0.16 }}>
                                {renderStaticPageColumn(scene.backGhost)}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </>
                    );
                  })()
                ) : (
                  <>
                {/* Primary Page (Left in LTR, Right in RTL Arabic open book) */}
                <div className="h-full min-h-0 overflow-y-auto">
                  {renderPageColumn(leftPage, globalPageIndex + 1, book.title)}
                </div>

                {/* Center Spine Shadow + Next Page in Two-Page Spread */}
                {effectiveLayout === 'spread' && (
                  <>
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-1/2 w-8 -translate-x-1/2 z-10"
                      style={{
                        background: theme.isDark
                          ? 'linear-gradient(90deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.30) 48%, rgba(255,255,255,0.04) 52%, rgba(0,0,0,0) 100%)'
                          : 'linear-gradient(90deg, rgba(64,48,26,0) 0%, rgba(64,48,26,0.06) 46%, rgba(42,30,16,0.10) 50%, rgba(255,252,244,0.22) 53%, rgba(64,48,26,0) 100%)',
                      }}
                    />
                    <div
                      className="h-full min-h-0 overflow-y-auto"
                      style={rtl ? { borderRight: `1px solid ${theme.border}` } : { borderLeft: `1px solid ${theme.border}` }}
                    >
                      {rightPage ? (
                        renderPageColumn(rightPage, globalPageIndex + 2, activeChapter.title)
                      ) : (
                        <div className="flex h-full flex-col items-center justify-center px-10 text-center select-none" style={{ color: theme.muted }}>
                          <BookOpen className="h-7 w-7 mb-3 opacity-35" />
                          <div className="text-xs font-medium">
                            {chapterIndex < chapters.length - 1
                              ? isZh
                                ? `本章阅读完毕`
                                : 'End of Chapter'
                              : isZh
                                ? '全书阅读完毕'
                                : 'End of Book'}
                          </div>
                          {chapterIndex < chapters.length - 1 ? (
                            <button
                              type="button"
                              onClick={() => {
                                setChapterIndex((c) => c + 1);
                                setPageIndex(0);
                              }}
                              className="mt-4 inline-flex items-center gap-1 rounded-full px-4 py-2 text-xs font-medium cursor-pointer"
                              style={{ backgroundColor: theme.accent, color: '#FFF8F0' }}
                            >
                              <span>{isZh ? '进入下一章' : 'Next Chapter'}</span>
                              <ChevronRight className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                handleCloseWithSummary();
                              }}
                              className="mt-4 inline-flex items-center gap-1.5 rounded-full px-5 py-2.5 text-xs font-semibold cursor-pointer"
                              style={{ backgroundColor: theme.accent, color: '#FFF8F0' }}
                            >
                              <ChevronLeft className="h-4 w-4" />
                              <span>{isZh ? '返回书架' : 'Back to Library'}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </>
                )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* Scroll Mode Side Precision Translation Panel */}
          {precisionTranslateActive && effectiveLayout === 'scroll' && (
            <div className="fixed inset-y-14 right-0 z-30 w-[min(92vw,440px)] shadow-2xl">
              <PrecisionTranslationPanel
                title={book.title}
                pageLabel={activeChapter.title || (isZh ? `第 ${chapterIndex + 1} 章` : `Ch. ${chapterIndex + 1}`)}
                state={precisionPageMap[`${chapterIndex}_-1_${precisionTargetLang}`] || null}
                targetLang={precisionTargetLang}
                onChangeTargetLang={(tl) => setPrecisionTargetLang(tl)}
                onRetry={() => {
                  const chParas = splitContentPreservingCodeBlocks(activeChapter.content || '').slice(0, 22);
                  void fetchPrecisionPageTranslation(chapterIndex, -1, chParas, globalPageIndex + 1, precisionTargetLang, true);
                }}
                onClose={() => setPrecisionTranslateActive(false)}
                isZh={isZh}
                palette={{
                  bg: theme.bg,
                  paper: theme.pageBg,
                  surface: theme.popoverBg,
                  ink: theme.ink,
                  muted: theme.muted,
                  border: theme.border,
                  isDark: theme.isDark,
                }}
                fontSize={prefs.fontSize}
              />
            </div>
          )}

          {/* =============================================================== */}
          {/* FLOATING APPLE TEXT-SELECTION TOOLBAR (HIGHLIGHT / COPY / AI)   */}
          {/* =============================================================== */}
          {selectedText && (
            <div
              className="absolute bottom-5 left-1/2 z-40 w-[min(94vw,510px)] -translate-x-1/2 rounded-2xl p-3 shadow-2xl backdrop-blur-2xl"
              style={{
                backgroundColor: theme.popoverBg,
                border: `1px solid ${theme.border}`,
                color: theme.ink,
              }}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="truncate text-[11px] italic" style={{ color: theme.muted }}>
                  “{selectedText}”
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedText('');
                    setShowNoteComposer(false);
                    setAiOpen(false);
                  }}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg cursor-pointer opacity-60 hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                {/* 5 Apple Highlight Color Dots */}
                <div className="flex items-center gap-1.5">
                  {HIGHLIGHT_SWATCHES.map((sw) => (
                    <button
                      key={sw.id}
                      type="button"
                      onClick={() => {
                        setActiveHighlightColor(sw.id);
                        void handleSaveHighlight(sw.id);
                      }}
                      className="h-6 w-6 rounded-full transition-transform hover:scale-110 cursor-pointer"
                      style={{
                        backgroundColor: sw.dot,
                        border: activeHighlightColor === sw.id ? `2px solid ${theme.ink}` : '1.5px solid rgba(0,0,0,0.12)',
                      }}
                      title={`${isZh ? '高亮：' : 'Highlight: '}${sw.label}`}
                    />
                  ))}
                </div>

                {/* Action buttons */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyQuoteWithCitation()}
                    className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer transition hover:opacity-80"
                    style={{ border: `1px solid ${theme.border}` }}
                    title={isZh ? '复制引文并附带书名与章节出处' : 'Copy quote with book citation'}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    <span>{isZh ? '复制引文' : 'Cite'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleInlineTranslate(selectedText)}
                    className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                    style={{ border: `1px solid ${theme.border}` }}
                  >
                    <Languages className="h-3.5 w-3.5" />
                    <span>{isZh ? '翻译段落' : 'Translate'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLookupWord(selectedText.slice(0, 60))}
                    className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                    style={{ border: `1px solid ${theme.border}` }}
                  >
                    <span>{isZh ? '查词' : 'Lookup'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedText.trim().slice(0, 80);
                      if (target) {
                        void handleSendWordToLanguageCenter({
                          word: target,
                          context: currentVisiblePageText.slice(0, 320),
                        });
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer transition hover:opacity-85"
                    style={{
                      border: `1px solid ${theme.accent}`,
                      color: theme.accent,
                    }}
                    title={isZh ? '将不认识的词语一键加入语言中心，持续间隔复习' : 'Add unfamiliar word to Language Center for spaced review'}
                  >
                    <GraduationCap className="h-3.5 w-3.5" />
                    <span>
                      {vocabSavedWord === selectedText.trim().slice(0, 80)
                        ? isZh ? '已加入语言中心' : 'In Language Center'
                        : isZh ? '加入语言中心' : 'Add to Language'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNoteComposer((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                    style={{ border: `1px solid ${theme.border}` }}
                  >
                    <StickyNote className="h-3.5 w-3.5" />
                    <span>{isZh ? '笔记' : 'Note'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExplainCurrentPage(undefined, selectedText)}
                    className="inline-flex items-center gap-1 rounded-xl bg-[var(--i2-brand)] px-2.5 py-1.5 text-xs font-semibold text-[var(--i2-on-brand)] cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{isZh ? 'AI 精讲' : 'Deep Explain'}</span>
                  </button>
                </div>
              </div>

              {inlineTranslation && (
                <div className="mt-2.5 rounded-xl p-2.5 text-xs leading-relaxed" style={{ backgroundColor: theme.bg, border: `1px solid ${theme.border}` }}>
                  <div className="mb-1 flex items-center justify-between text-[11px] font-semibold" style={{ color: theme.accent }}>
                    <span>段落翻译</span>
                    <button type="button" onClick={() => setInlineTranslation(null)} className="cursor-pointer opacity-70 hover:opacity-100"><X className="h-3 w-3" /></button>
                  </div>
                  {inlineTranslation.loading ? (
                    <div className="flex items-center gap-1.5 py-1 opacity-75"><Loader2 className="h-3.5 w-3.5 animate-spin" /><span>正在翻译…</span></div>
                  ) : (
                    <CleanReadingProse text={inlineTranslation.text} compact mutedColor={theme.muted} accentColor={theme.accent} />
                  )}
                </div>
              )}

              {showNoteComposer && (
                <div className="mt-2.5 space-y-2 pt-2.5" style={{ borderTop: `1px solid ${theme.border}` }}>
                  <textarea
                    rows={2}
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    placeholder={isZh ? '写下你的读书想法与批注…' : 'Write your reading note…'}
                    className="w-full rounded-xl p-2 text-xs focus:outline-none"
                    style={{
                      backgroundColor: theme.bg,
                      border: `1px solid ${theme.border}`,
                      color: theme.ink,
                    }}
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleSaveHighlight(activeHighlightColor, noteDraft, aiAnswer || undefined)}
                      className="rounded-xl px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                      style={{ backgroundColor: theme.accent, color: '#FFF8F0' }}
                    >
                      {isZh ? '保存批注' : 'Save Note'}
                    </button>
                  </div>
                </div>
              )}

              {aiOpen && (
                <div className="mt-2.5 max-h-48 overflow-y-auto rounded-xl p-3 text-xs leading-relaxed" style={{ backgroundColor: theme.bg, border: `1px solid ${theme.border}` }}>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 font-semibold" style={{ color: theme.accent }}>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{isZh ? 'AI 伴读解读' : 'AI Reading Companion'}</span>
                    </span>
                    {aiAnswer && (
                      <button
                        type="button"
                        onClick={() => void handleSaveHighlight(activeHighlightColor, noteDraft || 'AI 伴读笔记', aiAnswer)}
                        className="text-[11px] font-medium underline cursor-pointer"
                        style={{ color: theme.accent }}
                      >
                        {isZh ? '存入笔记' : 'Save to Notes'}
                      </button>
                    )}
                  </div>
                  {aiLoading ? (
                    <div className="py-2 opacity-75">{isZh ? '正在精读解析这段文字…' : 'Analyzing passage…'}</div>
                  ) : (
                    <CleanReadingProse text={aiAnswer} compact mutedColor={theme.muted} accentColor={theme.accent} />
                  )}
                  {aiCitation?.sourceUrl && (
                    <a
                      href={aiCitation.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-2 inline-flex items-center gap-1 text-[10px] opacity-75 hover:opacity-100"
                    >
                      <span>{aiCitation.location}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 陪读伙伴独立面板：点书页上的伙伴分析/提问时，结果在这里直接显示（不依赖选中文字） */}
          {aiOpen && !selectedText && (
            <div
              className="absolute bottom-5 left-1/2 z-40 w-[min(94vw,510px)] -translate-x-1/2 rounded-2xl p-3 shadow-2xl backdrop-blur-2xl"
              style={{
                backgroundColor: theme.popoverBg,
                border: `1px solid ${theme.border}`,
                color: theme.ink,
              }}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-xs font-semibold" style={{ color: theme.accent }}>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{isZh ? 'AI 伴读解读' : 'AI Reading Companion'}</span>
                </span>
                <div className="flex items-center gap-2">
                  {aiAnswer && (
                    <button
                      type="button"
                      onClick={() => void handleSaveHighlight(activeHighlightColor, noteDraft || 'AI 伴读笔记', aiAnswer)}
                      className="text-[11px] font-medium underline cursor-pointer"
                      style={{ color: theme.accent }}
                    >
                      {isZh ? '存入笔记' : 'Save to Notes'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setAiOpen(false)}
                    aria-label={isZh ? '关闭' : 'Close'}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-lg cursor-pointer opacity-60 hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="max-h-56 overflow-y-auto text-xs leading-relaxed">
                {aiLoading ? (
                  <div className="py-2 opacity-75">{isZh ? '伙伴正在精读这一页…' : 'Reading this page for you…'}</div>
                ) : aiAnswer ? (
                  <CleanReadingProse text={aiAnswer} compact mutedColor={theme.muted} accentColor={theme.accent} />
                ) : (
                  <div className="py-2 opacity-75">
                    {isZh ? '想问这一页的什么？打字问我，或者点伙伴选「分析这一页」。' : 'Ask me anything about this page.'}
                  </div>
                )}
                {aiCitation?.sourceUrl && (
                  <a
                    href={aiCitation.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-flex items-center gap-1 text-[10px] opacity-75 hover:opacity-100"
                  >
                    <span>{aiCitation.location}</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <div className="mt-2 flex items-center gap-1.5">
                <input
                  value={companionQuestion}
                  onChange={(e) => setCompanionQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleAskCompanion();
                  }}
                  placeholder={isZh ? '问伙伴这一页的问题…' : 'Ask about this page…'}
                  className="min-w-0 flex-1 rounded-xl px-3 py-2 text-base outline-none"
                  style={{ backgroundColor: theme.bg, border: `1px solid ${theme.border}`, color: theme.ink }}
                />
                <button
                  type="button"
                  onClick={() => void handleAskCompanion()}
                  disabled={aiLoading || !companionQuestion.trim()}
                  className="shrink-0 rounded-xl px-3 py-2 text-xs font-semibold cursor-pointer transition hover:opacity-85 disabled:opacity-40"
                  style={{ backgroundColor: theme.accent, color: '#FFF8F0' }}
                >
                  {isZh ? '问伙伴' : 'Ask'}
                </button>
              </div>
            </div>
          )}

          {/* Tap-Any-Word Floating AI Dictionary Card (Frosted Glass) */}
          {lookupWord && (
            <div
              role="dialog"
              aria-label="AI 查词卡"
              className="absolute bottom-5 left-4 right-4 z-50 mx-auto max-w-md rounded-2xl p-4 shadow-2xl backdrop-blur-2xl sm:left-6 sm:right-auto sm:mx-0 sm:w-[376px]"
              style={{
                backgroundColor: theme.popoverBg,
                border: `1px solid ${theme.border}`,
                color: theme.ink,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold">{lookupEntry?.word || lookupWord}</span>
                    {lookupEntry?.cefrLevel && (
                      <span className="rounded-md bg-[var(--i2-brand-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--i2-brand)] dark:text-[#C6CCD5]">
                        {lookupEntry.cefrLevel}
                      </span>
                    )}
                    {lookupEntry?.partOfSpeech && (
                      <span className="rounded-md bg-[rgba(176,122,46,0.12)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--i2-warning)] dark:text-[var(--i2-warning)]">
                        {lookupEntry.partOfSpeech}
                      </span>
                    )}
                  </div>
                  {lookupEntry?.reading && (
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <span className="text-xs font-mono font-medium" style={{ color: theme.muted }}>
                        {lookupEntry.reading}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const url = lookupEntry.usAudioUrl || lookupEntry.ukAudioUrl || lookupEntry.audioUrl;
                          if (url) {
                            const audio = new Audio(url);
                            void audio.play().catch(() => {});
                            return;
                          }
                          void speakExpressively({
                            text: lookupEntry.word,
                            lang: /[\u0600-\u06FF]/.test(lookupEntry.word) ? 'ar' : 'en',
                            module: 'library',
                            emotion: 'warm_tutor',
                          });
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium cursor-pointer"
                        style={{ backgroundColor: theme.bg, color: theme.accent }}
                        title={isZh ? '朗读发音' : 'Pronounce'}
                      >
                        <Volume2 className="h-3 w-3" />
                        <span>{isZh ? '发音' : 'Listen'}</span>
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setLookupWord(null)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg cursor-pointer opacity-65 hover:opacity-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-2.5 text-xs leading-relaxed">
                {lookupLoading ? (
                  <div className="flex items-center gap-2 py-3" style={{ color: theme.muted }}>
                    <Loader2 className="h-4 w-4 animate-spin text-[var(--i2-brand)]" />
                    <span>{isZh ? `AI 正在查询「${lookupWord}」…` : `Looking up "${lookupWord}"…`}</span>
                  </div>
                ) : lookupError ? (
                  <div className="text-[var(--i2-danger)]">{lookupError}</div>
                ) : lookupEntry ? (
                  <div className="space-y-2">
                    {lookupEntry.lemma && lookupEntry.lemma !== lookupEntry.word && (
                      <div className="text-[11px]" style={{ color: theme.muted }}>
                        <span className="font-semibold">原形：</span>
                        <span>{lookupEntry.lemma}</span>
                      </div>
                    )}
                    <div>
                      <span className="font-semibold text-[var(--i2-brand)] dark:text-[var(--i2-brand)]">
                        {isZh ? '释义：' : 'Meaning: '}
                      </span>
                      <span>{lookupEntry.meaning}</span>
                    </div>
                    {lookupEntry.usage && (
                      <div className="text-[11px]" style={{ color: theme.muted }}>
                        <span className="font-semibold">常见用法：</span>
                        <span>{lookupEntry.usage}</span>
                      </div>
                    )}
                    {lookupEntry.root && (
                      <div className="text-[11px]" style={{ color: theme.muted }}>
                        <span className="font-semibold">{isZh ? '词根 / 词源：' : 'Root: '}</span>
                        <span>{lookupEntry.root}</span>
                      </div>
                    )}
                    {lookupEntry.contextMeaning && (
                      <div className="rounded-xl p-2 text-[11px]" style={{ backgroundColor: theme.bg }}>
                        <span className="font-semibold">{isZh ? '本页语境：' : 'Context: '}</span>
                        <span>{lookupEntry.contextMeaning}</span>
                      </div>
                    )}
                    {lookupEntry.example && (
                      <div className="text-[11px] italic" style={{ color: theme.muted }}>
                        {isZh ? '例句：' : 'Example: '}
                        {lookupEntry.example}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>

              <div className="mt-3 flex items-center justify-between gap-2 pt-2.5 text-[11px]" style={{ borderTop: `1px solid ${theme.border}` }}>
                {lookupEntry ? (
                  <button
                    type="button"
                    onClick={() => void handleSaveToVocabulary()}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 font-medium"
                    style={{ border: `1px solid ${theme.border}`, color: vocabSavedWord === lookupEntry.word ? theme.accent : theme.ink }}
                  >
                    <Check className="h-3 w-3" />
                    <span>
                      {vocabSavedWord === lookupEntry.word
                        ? isZh ? '已加入语言中心' : 'In Language Center'
                        : isZh ? '加入语言中心复习' : 'Add to Language Center'}
                    </span>
                  </button>
                ) : (
                  <span style={{ color: theme.muted }}>{isZh ? '轻点任意单词即查' : 'Tap any word'}</span>
                )}
                <button
                  type="button"
                  onClick={() => void handleExplainCurrentPage(`请结合本页讲解词条「${lookupWord}」以及所在段落的含义。`)}
                  className="inline-flex items-center gap-1 font-semibold text-[var(--i2-brand)] hover:underline dark:text-[var(--i2-brand)] cursor-pointer"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>{isZh ? 'AI 精讲本页' : 'Explain page'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Apple Books Jump-Back History Pill */}
          {jumpBackPoint && !selectedText && !lookupWord && (
            <div
              className="absolute bottom-4 left-4 z-30 flex items-center gap-1 rounded-full px-3 py-1.5 text-xs shadow-xl backdrop-blur-2xl"
              style={{
                backgroundColor: theme.popoverBg,
                border: `1px solid ${theme.border}`,
                color: theme.ink,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={handleJumpBack}
                className="inline-flex items-center gap-1.5 font-medium cursor-pointer transition hover:opacity-80"
                style={{ color: theme.accent }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{isZh ? `返回 ${jumpBackPoint.label}` : `Back to ${jumpBackPoint.label}`}</span>
              </button>
              <button
                type="button"
                onClick={() => setJumpBackPoint(null)}
                className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-full opacity-55 hover:opacity-100 cursor-pointer"
                aria-label={isZh ? '关闭返回提示' : 'Dismiss'}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {/* Subtle Frosted Toast */}
          {statusToast && (
            <div
              className="pointer-events-none absolute top-4 left-1/2 z-50 -translate-x-1/2 rounded-full border border-[var(--i2-brand)]/30 px-4 py-1.5 text-xs font-medium text-[var(--i2-text)] shadow-xl backdrop-blur-2xl"
              style={{
                backgroundColor: 'rgba(28, 24, 18, 0.9)',
              }}
            >
              {statusToast}
            </div>
          )}
        </main>

        {/* Right-Side Unified ONE AI Reading Studio (精讲 / 问答 / 总结 / 金句 / 考测 — Streaming SSE) */}
        {pageAiOpen && (() => {
          const activeSaveText =
            pageAiTab === 'explain'
              ? pageAiAnswer
              : pageAiTab === 'summary'
                ? summaryText
                : pageAiTab === 'quotes'
                  ? quotesText
                  : pageAiTab === 'qa'
                    ? bookQaHistory[bookQaHistory.length - 1]?.a || ''
                    : quizHistory.filter((m) => m.role === 'assistant').slice(-1)[0]?.text || '';
          const activeSaveLabel =
            pageAiTab === 'explain'
              ? 'AI 精讲'
              : pageAiTab === 'summary'
                ? 'AI 提要'
                : pageAiTab === 'quotes'
                  ? '金句摘录'
                  : pageAiTab === 'qa'
                    ? '全书问答'
                    : '精读考测';

          return (
            <aside
              className="absolute inset-y-0 right-0 z-40 flex w-[min(94vw,420px)] flex-col shadow-2xl backdrop-blur-2xl lg:static lg:w-[408px] lg:shadow-none"
              style={{
                backgroundColor: theme.popoverBg,
                borderLeft: `1px solid ${theme.border}`,
                color: theme.ink,
              }}
            >
              <div className="flex items-center justify-between gap-2 px-4 py-3" style={{ borderBottom: `1px solid ${theme.border}` }}>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" style={{ color: theme.accent }} />
                    <span className="truncate">{isZh ? 'ONE AI 伴读工作室' : 'ONE AI Reading Studio'}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px]" style={{ color: theme.muted }}>
                    {activeChapter.title}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {pageAiLoading && (
                    <button
                      type="button"
                      onClick={handleStopPageAi}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium whitespace-nowrap cursor-pointer transition hover:opacity-80"
                      style={{ border: `1px solid ${theme.border}`, color: theme.ink }}
                    >
                      <Square className="h-2.5 w-2.5 fill-current" />
                      <span>{isZh ? '停止' : 'Stop'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      handleStopPageAi();
                      setPageAiOpen(false);
                    }}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer opacity-70 hover:opacity-100"
                    aria-label={isZh ? '关闭伴读面板' : 'Close AI Studio'}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* 5-Tab Editorial Switcher */}
              <div className="grid grid-cols-5 gap-1 px-3 py-2" style={{ borderBottom: `1px solid ${theme.border}` }}>
                {[
                  { id: 'explain' as const, label: isZh ? '精讲' : 'Explain' },
                  { id: 'qa' as const, label: isZh ? '问答' : 'Q&A' },
                  { id: 'summary' as const, label: isZh ? '总结' : 'Summary' },
                  { id: 'quotes' as const, label: isZh ? '金句' : 'Quotes' },
                  { id: 'quiz' as const, label: isZh ? '考测' : 'Quiz' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setPageAiTab(t.id);
                      setPageAiError('');
                    }}
                    className="cursor-pointer rounded-lg py-1.5 text-[11px] font-medium whitespace-nowrap transition"
                    style={{
                      backgroundColor: pageAiTab === t.id ? theme.accent : 'transparent',
                      color: pageAiTab === t.id ? '#FFF8F0' : theme.muted,
                    }}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex-1 overflow-y-auto px-4 py-3.5 text-xs leading-relaxed">
                {/* Tab-specific quick controls */}
                {pageAiTab === 'explain' && (
                  <div className="mb-3.5 grid grid-cols-4 gap-1.5">
                    {[
                      { id: 'standard' as const, label: isZh ? '精讲本页' : 'Deep' },
                      { id: 'simple' as const, label: isZh ? '通俗重讲' : 'Simple' },
                      { id: 'metaphor' as const, label: isZh ? '拆解隐喻' : 'Subtext' },
                      { id: 'background' as const, label: isZh ? '背景考据' : 'Context' },
                    ].map((lensItem) => (
                      <button
                        key={lensItem.id}
                        type="button"
                        disabled={pageAiLoading}
                        onClick={() => void handleExplainCurrentPage(undefined, undefined, lensItem.id)}
                        className="cursor-pointer rounded-lg py-1.5 text-[11px] font-medium whitespace-nowrap transition disabled:opacity-40"
                        style={{
                          border: `1px solid ${pageAiLens === lensItem.id ? theme.accent : theme.border}`,
                          color: pageAiLens === lensItem.id ? theme.accent : theme.ink,
                        }}
                      >
                        {lensItem.label}
                      </button>
                    ))}
                  </div>
                )}

                {pageAiTab === 'summary' && (
                  <div className="mb-3.5 grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      disabled={pageAiLoading}
                      onClick={() => void handleSummarize('paragraph')}
                      className="cursor-pointer rounded-lg py-1.5 text-[11px] font-medium whitespace-nowrap disabled:opacity-40"
                      style={{ border: `1px solid ${theme.border}` }}
                    >
                      {isZh ? '本段提要' : 'Passage'}
                    </button>
                    <button
                      type="button"
                      disabled={pageAiLoading}
                      onClick={() => void handleSummarize('chapter')}
                      className="cursor-pointer rounded-lg py-1.5 text-[11px] font-medium whitespace-nowrap disabled:opacity-40"
                      style={{ border: `1px solid ${theme.border}` }}
                    >
                      {isZh ? '本章提要' : 'Chapter'}
                    </button>
                    <button
                      type="button"
                      disabled={pageAiLoading}
                      onClick={() => void handleSummarize('book')}
                      className="cursor-pointer rounded-lg py-1.5 text-[11px] font-medium whitespace-nowrap disabled:opacity-40"
                      style={{ border: `1px solid ${theme.border}` }}
                    >
                      {isZh ? '全书脉络' : 'Whole Book'}
                    </button>
                  </div>
                )}

                {pageAiTab === 'quotes' && (
                  <div className="mb-3.5 grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={pageAiLoading}
                      onClick={() => void handleExtractQuotes(false)}
                      className="cursor-pointer rounded-lg py-1.5 text-[11px] font-medium whitespace-nowrap disabled:opacity-40"
                      style={{ border: `1px solid ${theme.border}` }}
                    >
                      {isZh ? '提炼本章金句' : 'Chapter Quotes'}
                    </button>
                    <button
                      type="button"
                      disabled={pageAiLoading}
                      onClick={() => void handleExtractQuotes(true)}
                      className="cursor-pointer rounded-lg py-1.5 text-[11px] font-medium whitespace-nowrap disabled:opacity-40"
                      style={{ border: `1px solid ${theme.border}` }}
                    >
                      {isZh ? '全书精选金句' : 'Book Highlights'}
                    </button>
                  </div>
                )}

                {pageAiTab === 'quiz' && (
                  <div className="mb-3.5 flex items-center justify-between gap-2">
                    <span className="text-[11px]" style={{ color: theme.muted }}>
                      {isZh ? '苏格拉底式精读思辨' : 'Socratic Comprehension Check'}
                    </span>
                    <button
                      type="button"
                      disabled={pageAiLoading}
                      onClick={() => void handleQuizAction()}
                      className="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-medium whitespace-nowrap disabled:opacity-40"
                      style={{ border: `1px solid ${theme.border}`, color: theme.accent }}
                    >
                      {isZh ? '生成 3 道精读考题' : 'Generate 3 Questions'}
                    </button>
                  </div>
                )}

                {/* Error Notice */}
                {pageAiError && (
                  <div className="mb-3 rounded-xl border border-[var(--i2-danger)]/30 bg-[var(--i2-brand-soft)] p-3 text-[var(--i2-danger)]">
                    <div>{pageAiError}</div>
                  </div>
                )}

                {/* Tab Content */}
                {pageAiTab === 'explain' ? (
                  pageAiAnswer ? (
                    <CleanReadingProse text={pageAiAnswer} mutedColor={theme.muted} accentColor={theme.accent} />
                  ) : pageAiLoading ? (
                    <div className="flex items-center gap-2 py-8" style={{ color: theme.muted }}>
                      <Loader2 className="h-4 w-4 animate-spin" style={{ color: theme.accent }} />
                      <span>{isZh ? 'ONE AI 正在精读当前书页并流式输出…' : 'Reading page and streaming analysis…'}</span>
                    </div>
                  ) : (
                    <p className="leading-7" style={{ color: theme.muted }}>
                      {isZh
                        ? '选择上方任意视角（精讲本页、通俗重讲、拆解隐喻、背景考据），或在正文中划选任意段落，即可获得实时流式精讲。'
                        : 'Pick a reading lens above or highlight any passage to stream a grounded explanation.'}
                    </p>
                  )
                ) : pageAiTab === 'qa' ? (
                  <div className="space-y-4">
                    {bookQaHistory.length === 0 && (
                      <div className="space-y-3">
                        <p className="leading-7" style={{ color: theme.muted }}>
                          {isZh
                            ? '基于全书所有章节实时检索作答，并自动标注引用的章节出处。'
                            : 'Ask anything about the whole book with chapter-grounded citations.'}
                        </p>
                        <div className="flex flex-col gap-1.5">
                          {(isZh
                            ? [
                                '这本书最核心的思想是什么？',
                                '当前这一章在全书中起到什么转折作用？',
                                '作者想反驳或反思什么观念？',
                              ]
                            : [
                                'What is the central thesis of this book?',
                                'How does this chapter fit into the book arc?',
                                'What assumptions is the author challenging?',
                              ]
                          ).map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              disabled={pageAiLoading}
                              onClick={() => void handleBookQa(preset)}
                              className="cursor-pointer rounded-lg px-3 py-2 text-left text-[11px] transition hover:opacity-85 disabled:opacity-40"
                              style={{ border: `1px solid ${theme.border}`, color: theme.ink }}
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {bookQaHistory.map((turn, i) => (
                      <div key={i} className="space-y-2">
                        <div className="rounded-xl px-3 py-2 font-medium" style={{ backgroundColor: theme.bg }}>
                          {isZh ? '问：' : 'Q: '}
                          {turn.q}
                        </div>
                        {turn.citedSections && turn.citedSections.length > 0 && (
                          <div className="px-1 text-[11px]" style={{ color: theme.muted }}>
                            {isZh ? '参考章节：' : 'Grounded in: '}
                            {turn.citedSections.slice(0, 4).join(' · ')}
                          </div>
                        )}
                        <div className="px-1">
                          {turn.a ? (
                            <CleanReadingProse text={turn.a} compact mutedColor={theme.muted} accentColor={theme.accent} />
                          ) : (
                            <div className="flex items-center gap-2 py-2" style={{ color: theme.muted }}>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: theme.accent }} />
                              <span>{isZh ? '正在检索全书章节并组织回答…' : 'Searching whole book…'}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : pageAiTab === 'summary' ? (
                  summaryText ? (
                    <CleanReadingProse text={summaryText} mutedColor={theme.muted} accentColor={theme.accent} />
                  ) : pageAiLoading ? (
                    <div className="flex items-center gap-2 py-8" style={{ color: theme.muted }}>
                      <Loader2 className="h-4 w-4 animate-spin" style={{ color: theme.accent }} />
                      <span>{isZh ? '正在凝练脉络提要…' : 'Summarizing…'}</span>
                    </div>
                  ) : (
                    <p className="leading-7" style={{ color: theme.muted }}>
                      {isZh
                        ? '点击上方「本段提要 / 本章提要 / 全书脉络」，实时提炼核心观点与逻辑主线。'
                        : 'Choose Passage, Chapter, or Whole Book above to generate a structured summary.'}
                    </p>
                  )
                ) : pageAiTab === 'quotes' ? (
                  quotesText ? (
                    <CleanReadingProse text={quotesText} mutedColor={theme.muted} accentColor={theme.accent} />
                  ) : pageAiLoading ? (
                    <div className="flex items-center gap-2 py-8" style={{ color: theme.muted }}>
                      <Loader2 className="h-4 w-4 animate-spin" style={{ color: theme.accent }} />
                      <span>{isZh ? '正在甄选值得收藏的原著金句…' : 'Curating key quotes…'}</span>
                    </div>
                  ) : (
                    <p className="leading-7" style={{ color: theme.muted }}>
                      {isZh
                        ? '点击上方按钮，自动摘录本章或全书最耐人寻味的原句，并附简明赏析。'
                        : 'Extract authentic memorable quotes and commentary from this chapter or the whole book.'}
                    </p>
                  )
                ) : (
                  <div className="space-y-3.5">
                    {quizHistory.length === 0 ? (
                      <p className="leading-7" style={{ color: theme.muted }}>
                        {isZh
                          ? '点击上方「生成 3 道精读考题」，检验刚读完的章节理解；你可以在下方输入框写下想法，ONE AI 导师将结合原文即时点评。'
                          : 'Click Generate 3 Questions above, then reply below for Socratic mentor feedback.'}
                      </p>
                    ) : (
                      quizHistory.map((turn, idx) => (
                        <div key={idx}>
                          {turn.role === 'user' ? (
                            <div className="rounded-xl px-3 py-2 font-medium" style={{ backgroundColor: theme.bg }}>
                              {isZh ? '我的思考：' : 'My answer: '}
                              {turn.text}
                            </div>
                          ) : turn.text ? (
                            <div className="px-1">
                              <CleanReadingProse text={turn.text} compact mutedColor={theme.muted} accentColor={theme.accent} />
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 py-2" style={{ color: theme.muted }}>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: theme.accent }} />
                              <span>{isZh ? '导师正在阅读你的思路…' : 'Reviewing your thoughts…'}</span>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {/* Streaming indicator when text has already begun arriving */}
                {pageAiLoading && Boolean(activeSaveText) && (
                  <div className="mt-3 flex items-center gap-1.5 text-[11px]" style={{ color: theme.muted }}>
                    <Loader2 className="h-3 w-3 animate-spin" style={{ color: theme.accent }} />
                    <span>{isZh ? '正在流式生成中…' : 'Streaming…'}</span>
                  </div>
                )}

                {/* Clean Action Strip when output is ready */}
                {!pageAiLoading && Boolean(activeSaveText) && (
                  <div
                    className="mt-4 flex items-center gap-2 pt-3"
                    style={{ borderTop: `1px solid ${theme.border}` }}
                  >
                    <button
                      type="button"
                      onClick={() => void handleSaveAiNote(activeSaveText, activeSaveLabel)}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap cursor-pointer transition hover:opacity-80"
                      style={{ border: `1px solid ${theme.border}`, color: theme.ink }}
                    >
                      <StickyNote className="h-3 w-3" />
                      <span>{isZh ? '存入笔记' : 'Save Note'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleReadAloud(stripReadingSymbols(activeSaveText).slice(0, 900))}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap cursor-pointer transition hover:opacity-80"
                      style={{ border: `1px solid ${theme.border}`, color: theme.ink }}
                    >
                      {isSpeaking ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                      <span>{isSpeaking ? (isZh ? '停止朗读' : 'Stop') : isZh ? '朗读解析' : 'Read Aloud'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyAiText(activeSaveText)}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap cursor-pointer transition hover:opacity-80"
                      style={{ border: `1px solid ${theme.border}`, color: theme.muted }}
                    >
                      <Copy className="h-3 w-3" />
                      <span>{isZh ? '复制' : 'Copy'}</span>
                    </button>
                  </div>
                )}
              </div>

              {(pageAiTab === 'explain' || pageAiTab === 'qa' || pageAiTab === 'quiz') && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (pageAiLoading) return;
                    if (pageAiTab === 'qa') void handleBookQa(pageAiQuestion);
                    else if (pageAiTab === 'quiz') void handleQuizAction(pageAiQuestion);
                    else void handleExplainCurrentPage(pageAiQuestion);
                  }}
                  className="p-3"
                  style={{ borderTop: `1px solid ${theme.border}` }}
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={pageAiQuestion}
                      onChange={(e) => setPageAiQuestion(e.target.value)}
                      placeholder={
                        pageAiTab === 'qa'
                          ? isZh
                            ? '结合全书向 ONE AI 提问…'
                            : 'Ask anything about the whole book…'
                          : pageAiTab === 'quiz'
                            ? isZh
                              ? '写下你对考题的思考，导师即时点评…'
                              : 'Write your answer for mentor feedback…'
                            : isZh
                              ? '针对当前书页继续追问…'
                              : 'Ask a follow-up about this page…'
                      }
                      className="h-9 flex-1 rounded-xl bg-transparent px-3 text-xs focus:outline-none"
                      style={{ border: `1px solid ${theme.border}`, color: theme.ink }}
                    />
                    <button
                      type="submit"
                      disabled={pageAiLoading || !pageAiQuestion.trim()}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--i2-brand)] text-[var(--i2-on-brand)] cursor-pointer hover:bg-[var(--i2-brand-hover)] disabled:opacity-40"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </form>
              )}
            </aside>
          );
        })()}
      </div>

      {/* ================================================================= */}
      {/* APPLE BOOKS BOTTOM SCRUBBER & PROGRESS BAR (Frosted Glass)        */}
      {/* ================================================================= */}
      <footer
        className={`absolute inset-x-0 bottom-0 z-30 select-none px-4 py-2.5 sm:px-8 backdrop-blur-2xl transition-[opacity,transform] duration-200 ${
          chromeVisible || appearanceOpen || drawerOpen || searchOpen || aiOpen
            ? 'translate-y-0 opacity-100'
            : 'translate-y-full opacity-0 pointer-events-none'
        }`}
        style={{
          backgroundColor: theme.chromeBg,
          borderTop: `1px solid ${theme.border}`,
          paddingBottom: 'max(0.625rem, env(safe-area-inset-bottom))',
        }}
      >
        {/* Interactive Scrubber Live Preview Capsule */}
        {scrubberPreview?.active && (
          <div
            className="pointer-events-none absolute -top-14 left-1/2 z-40 -translate-x-1/2 rounded-2xl px-4 py-2 text-center shadow-2xl backdrop-blur-2xl"
            style={{
              backgroundColor: theme.popoverBg,
              border: `1px solid ${theme.border}`,
              color: theme.ink,
            }}
          >
            <div className="max-w-[260px] truncate text-xs font-semibold">{scrubberPreview.chapterTitle}</div>
            <div className="mt-0.5 text-[10px] font-mono tabular-nums" style={{ color: theme.accent }}>
              {scrubberPreview.detailLabel} · {scrubberPreview.pct}%
            </div>
          </div>
        )}

        <div className="mx-auto flex max-w-[1060px] flex-col gap-1.5">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              disabled={effectiveLayout === 'scroll' ? chapterIndex === 0 : globalPageIndex <= 0}
              onClick={() => {
                if (effectiveLayout === 'scroll') {
                  jumpToChapter(chapterIndex - 1);
                } else {
                  goPrevPage();
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium disabled:opacity-30 cursor-pointer shrink-0 transition hover:opacity-80"
              style={{ color: theme.ink }}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>{effectiveLayout === 'scroll' ? (isZh ? '上一章' : 'Prev Ch') : isZh ? '上一页' : 'Prev'}</span>
            </button>

            <input
              type="range"
              min={0}
              max={
                effectiveLayout === 'scroll'
                  ? Math.max(0, totalSegmentCount - 1)
                  : Math.max(0, flatBookPages.length - 1)
              }
              value={
                effectiveLayout === 'scroll'
                  ? Math.min(activeSegmentIndex, Math.max(0, totalSegmentCount - 1))
                  : Math.min(globalPageIndex, Math.max(0, flatBookPages.length - 1))
              }
              onPointerDown={() => {
                recordJumpBack();
              }}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (effectiveLayout === 'scroll') {
                  scrollToSegmentIndex(val, 'auto');
                  const seg = getSegmentAt(val);
                  const outlineMatch =
                    effectiveOutline.find(
                      (o) => val >= o.startSegmentIndex && val < o.startSegmentIndex + Math.max(1, o.segmentCount)
                    ) || effectiveOutline[0];
                  const pct = Math.min(100, Math.max(1, Math.round(((val + 1) / Math.max(1, totalSegmentCount)) * 100)));
                  setScrubberPreview({
                    active: true,
                    value: val,
                    chapterTitle: seg?.chapterTitle || outlineMatch?.title || activeChapter.title,
                    detailLabel: isZh ? `第 ${val + 1} / ${totalSegmentCount} 段` : `Seg ${val + 1}/${totalSegmentCount}`,
                    pct,
                  });
                } else {
                  jumpToGlobalPage(val);
                  const entry = flatBookPages[val];
                  const chTitle = entry ? chapters[entry.chapterIndex]?.title || activeChapter.title : activeChapter.title;
                  const pct = Math.min(100, Math.max(1, Math.round(((val + 1) / Math.max(1, flatBookPages.length)) * 100)));
                  setScrubberPreview({
                    active: true,
                    value: val,
                    chapterTitle: chTitle,
                    detailLabel: isZh ? `第 ${val + 1} / ${flatBookPages.length} 页` : `Page ${val + 1}/${flatBookPages.length}`,
                    pct,
                  });
                }
              }}
              onPointerUp={() => setScrubberPreview(null)}
              onBlur={() => setScrubberPreview(null)}
              aria-label={isZh ? '全书阅读进度条' : 'Book reading scrubber'}
              className="h-1 flex-1 cursor-pointer appearance-none rounded-full"
              style={{
                accentColor: theme.accent,
                backgroundColor: theme.border,
              }}
            />

            {isAtEndOfBook ? (
              <button
                type="button"
                onClick={() => {
                  handleCloseWithSummary();
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--i2-brand)] px-3 py-1 text-[11px] font-semibold text-[var(--i2-on-brand)] cursor-pointer shrink-0 hover:bg-[var(--i2-brand-hover)]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>{isZh ? '读完返回' : 'Finish'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={effectiveLayout === 'scroll' ? chapterIndex >= chapters.length - 1 : globalPageIndex >= flatBookPages.length - 1}
                onClick={() => {
                  if (effectiveLayout === 'scroll') {
                    jumpToChapter(chapterIndex + 1);
                  } else {
                    goNextPage();
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium disabled:opacity-30 cursor-pointer shrink-0 transition hover:opacity-80"
                style={{ color: theme.ink }}
              >
                <span>{effectiveLayout === 'scroll' ? (isZh ? '下一章' : 'Next Ch') : isZh ? '下一页' : 'Next'}</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div
            className="flex items-center justify-between text-[11px] tabular-nums"
            style={{ color: theme.muted }}
          >
            <span>
              {effectiveLayout === 'scroll'
                ? isZh
                  ? `第 ${chapterIndex + 1} / ${chapters.length} 章 · 第 ${activeSegmentIndex + 1}/${totalSegmentCount} 段`
                  : `Ch ${chapterIndex + 1}/${chapters.length} · Seg ${activeSegmentIndex + 1}/${totalSegmentCount}`
                : isZh
                  ? `全书第 ${globalPageIndex + 1}${rightPage ? `–${Math.min(flatBookPages.length, globalPageIndex + 2)}` : ''} / ${flatBookPages.length} 页 · 第 ${chapterIndex + 1}/${chapters.length} 章`
                  : `Page ${globalPageIndex + 1}${rightPage ? `–${Math.min(flatBookPages.length, globalPageIndex + 2)}` : ''} of ${flatBookPages.length} · Ch ${chapterIndex + 1}/${chapters.length}`}
            </span>
            <span className="hidden sm:inline">
              {syncState === 'saving'
                ? isZh
                  ? '进度同步中…'
                  : 'Syncing progress…'
                : isZh
                  ? `本章约剩 ${minutesLeftInChapter} 分钟`
                  : `~${minutesLeftInChapter} min left`}
            </span>
            <span className="font-mono">{progressPercent}%</span>
          </div>
        </div>
      </footer>

      {/* 伙伴坐在书页上边缘：点它弹出真功能菜单（分析/朗读/翻译/问伙伴） */}
      {companionEdition && (
        <ReadingCompanion
          edition={companionEdition}
          lang={lang}
          busy={aiLoading}
          speaking={isSpeaking}
          onAnalyze={() => void handleAnalyzeCurrentPage()}
          onReadAloud={() => void handleToggleReadAloud()}
          onTranslatePage={() => setPrecisionTranslateActive(true)}
          onAsk={() => setAiOpen(true)}
        />
      )}
    </div>
  );
};

export default AppleBookReader;
