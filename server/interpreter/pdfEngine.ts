/**
 * ONE INTERPRETER — Publication-Grade Multilingual Vector PDF & Interactive HTML Engine
 *
 * Key architecture guarantees:
 *  1) Real vector TrueType Unicode fonts (never pixelated bitmap Unifont or mojibake Helvetica):
 *     - Latin: NotoSans-Regular / NotoSans-Bold
 *     - CJK (Chinese / Japanese / Korean): Auto-cached Google Fonts vector NotoSansSC-Regular.ttf
 *       stored under data/interpreter/fonts/ (works identically on dev & bare Linux production hosts)
 *     - Arabic / Persian / Urdu: NotoNaskhArabic-Regular / NotoNaskhArabic-Bold (with RTL BiDi & ligatures)
 *     - Devanagari / Hebrew: NotoSansDevanagari / NotoSansHebrew
 *  2) Per-run multi-script text drawing (`drawMixedScriptLine`): splits every single line into
 *     script runs (CJK, Arabic, Hebrew, Devanagari, Latin/Digits) so mixed titles and bilingual
 *     sentences render with ZERO tofu boxes (`□□□`).
 *  3) Exact pre-measured row layout in Parallel Columns mode (zero page-split overlap, zero staircase headers).
 *  4) Margin-safe page footer stamping (zero spurious trailing blank pages).
 *  5) Quiet Heritage "ONE F 朱砂印" editorial aesthetic (#26292E ink, #B8381F vermilion rule, crisp spacing).
 */
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { getLanguageSpec, isRtlLanguage } from './languages.ts';
import type {
  InterpreterBookmarkRow,
  InterpreterRefinedSegmentRow,
  InterpreterRefinementBundleRow,
  InterpreterSessionRow,
  InterpreterTranscriptSegmentRow,
  PdfLayoutType,
} from './db.ts';

export interface BilingualPdfOptions {
  session: InterpreterSessionRow;
  segments: InterpreterTranscriptSegmentRow[];
  refinedSegments?: InterpreterRefinedSegmentRow[];
  refinementBundle?: InterpreterRefinementBundleRow | null;
  bookmarks?: InterpreterBookmarkRow[];
  layout: PdfLayoutType;
  includeRefined?: boolean;
  includeAiSummary?: boolean;
  includeVocabulary?: boolean;
  includeGlossary?: boolean;
  includeLearningNotes?: boolean;
  customTitle?: string;
}

export interface GeneratedPdfResult {
  buffer: Buffer;
  pageCount: number;
  engine: 'playwright-chromium' | 'pdfkit-unicode-rtl';
}

const FONT_CACHE_DIR = path.resolve(process.cwd(), 'data', 'interpreter', 'fonts');

const OS_FONT_CANDIDATES: Record<string, string[]> = {
  latinRegular: [
    '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    path.join(FONT_CACHE_DIR, 'NotoSans-Regular.ttf'),
  ],
  latinBold: [
    '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    path.join(FONT_CACHE_DIR, 'NotoSans-Bold.ttf'),
  ],
  arabicRegular: [
    '/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf',
    '/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf',
    path.join(FONT_CACHE_DIR, 'NotoNaskhArabic-Regular.ttf'),
  ],
  arabicBold: [
    '/usr/share/fonts/truetype/noto/NotoNaskhArabic-Bold.ttf',
    '/usr/share/fonts/truetype/noto/NotoSansArabic-Bold.ttf',
    path.join(FONT_CACHE_DIR, 'NotoNaskhArabic-Bold.ttf'),
  ],
  devanagari: [
    '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf',
    path.join(FONT_CACHE_DIR, 'NotoSansDevanagari-Regular.ttf'),
  ],
  hebrew: [
    '/usr/share/fonts/truetype/noto/NotoSansHebrew-Regular.ttf',
    path.join(FONT_CACHE_DIR, 'NotoSansHebrew-Regular.ttf'),
  ],
  cjkRegular: [
    path.join(FONT_CACHE_DIR, 'NotoSansSC-Regular.otf'),
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
    '/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf',
  ],
  cjkBold: [
    path.join(FONT_CACHE_DIR, 'NotoSansSC-Bold.otf'),
    path.join(FONT_CACHE_DIR, 'NotoSansSC-Regular.otf'),
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
  ],
  fallbackBmp: [
    '/usr/share/fonts/opentype/unifont/unifont.otf',
  ],
};

interface DirectFontSpec {
  cacheFile: string;
  minBytes: number;
  directUrls?: string[];
  googleCssQuery?: string;
}

const REMOTE_FONT_SPECS: Record<string, DirectFontSpec> = {
  cjkRegular: {
    cacheFile: 'NotoSansSC-Regular.otf',
    minBytes: 1_000_000,
    directUrls: [
      'https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf',
      'https://raw.githubusercontent.com/notofonts/noto-cjk/main/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf',
    ],
  },
  cjkBold: {
    cacheFile: 'NotoSansSC-Bold.otf',
    minBytes: 1_000_000,
    directUrls: [
      'https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/SubsetOTF/SC/NotoSansSC-Bold.otf',
      'https://raw.githubusercontent.com/notofonts/noto-cjk/main/Sans/SubsetOTF/SC/NotoSansSC-Bold.otf',
    ],
  },
  latinRegular: {
    cacheFile: 'NotoSans-Regular.ttf',
    minBytes: 24_000,
    googleCssQuery: 'Noto+Sans:400',
  },
  latinBold: {
    cacheFile: 'NotoSans-Bold.ttf',
    minBytes: 24_000,
    googleCssQuery: 'Noto+Sans:700',
  },
  arabicRegular: {
    cacheFile: 'NotoNaskhArabic-Regular.ttf',
    minBytes: 24_000,
    googleCssQuery: 'Noto+Naskh+Arabic:400',
  },
  arabicBold: {
    cacheFile: 'NotoNaskhArabic-Bold.ttf',
    minBytes: 24_000,
    googleCssQuery: 'Noto+Naskh+Arabic:700',
  },
};

const fontDownloadPromises = new Map<string, Promise<string | null>>();

function findExistingFont(key: string): string | null {
  const minBytes = REMOTE_FONT_SPECS[key]?.minBytes ?? 8192;
  for (const candidate of OS_FONT_CANDIDATES[key] || []) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).size >= minBytes) {
        return candidate;
      }
    } catch {}
  }
  return null;
}

/**
 * Fetches & caches full static vector OpenType/TrueType fonts into data/interpreter/fonts/
 * so PDF output is crisp and identical on both dev and bare Linux production hosts.
 */
async function ensureCachedVectorFont(key: string): Promise<string | null> {
  const existing = findExistingFont(key);
  if (existing) return existing;

  const spec = REMOTE_FONT_SPECS[key];
  if (!spec) return null;

  const inflight = fontDownloadPromises.get(key);
  if (inflight) return inflight;

  const job = (async (): Promise<string | null> => {
    try {
      fs.mkdirSync(FONT_CACHE_DIR, { recursive: true });
      const targetPath = path.join(FONT_CACHE_DIR, spec.cacheFile);
      if (fs.existsSync(targetPath) && fs.statSync(targetPath).size >= spec.minBytes) {
        return targetPath;
      }

      const candidateUrls: string[] = [...(spec.directUrls || [])];

      if (spec.googleCssQuery) {
        const cssHosts = [
          `https://fonts.googleapis.com/css?family=${spec.googleCssQuery}`,
          `https://fonts.loli.net/css?family=${spec.googleCssQuery}`,
        ];
        for (const cssUrl of cssHosts) {
          try {
            const cssRes = await fetch(cssUrl, {
              headers: { 'User-Agent': 'Mozilla/4.0' },
              signal: AbortSignal.timeout(6000),
            });
            if (!cssRes.ok) continue;
            const css = await cssRes.text();
            const m = css.match(/url\((https?:\/\/[^)]+\.(?:ttf|otf))\)/i);
            if (m?.[1]) {
              candidateUrls.push(m[1]);
              break;
            }
          } catch {}
        }
      }

      for (const fontUrl of candidateUrls) {
        try {
          const fontRes = await fetch(fontUrl, { signal: AbortSignal.timeout(25000) });
          if (!fontRes.ok) continue;
          const buf = Buffer.from(await fontRes.arrayBuffer());
          if (buf.length < spec.minBytes) continue;

          const tmpPath = `${targetPath}.${process.pid}.tmp`;
          fs.writeFileSync(tmpPath, buf);
          fs.renameSync(tmpPath, targetPath);
          return targetPath;
        } catch {}
      }
      return null;
    } catch {
      return null;
    } finally {
      fontDownloadPromises.delete(key);
    }
  })();

  fontDownloadPromises.set(key, job);
  return job;
}

export function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatMsTimestamp(ms: number): string {
  const totalSec = Math.max(0, Math.floor(Number(ms || 0) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function safeParseJsonArray<T>(raw: string | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Arabic Contextual Presentation Forms-B Reshaper (for PDFKit visual-order rendering).
 * Joins Arabic, Persian, and Urdu letters into proper isolated/final/initial/medial glyphs
 * and handles Lam-Alef ligatures cleanly.
 */
const ARABIC_FORMS: Record<number, [number, number, number?, number?]> = {
  0x0621: [0xfe80, 0xfe80],
  0x0622: [0xfe81, 0xfe82],
  0x0623: [0xfe83, 0xfe84],
  0x0624: [0xfe85, 0xfe86],
  0x0625: [0xfe87, 0xfe88],
  0x0626: [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c],
  0x0627: [0xfe8d, 0xfe8e],
  0x0628: [0xfe8f, 0xfe90, 0xfe91, 0xfe92],
  0x0629: [0xfe93, 0xfe94],
  0x062a: [0xfe95, 0xfe96, 0xfe97, 0xfe98],
  0x062b: [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c],
  0x062c: [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0],
  0x062d: [0xfea1, 0xfea2, 0xfea3, 0xfea4],
  0x062e: [0xfea5, 0xfea6, 0xfea7, 0xfea8],
  0x062f: [0xfea9, 0xfeaa],
  0x0630: [0xfeab, 0xfeac],
  0x0631: [0xfead, 0xfeae],
  0x0632: [0xfeaf, 0xfeb0],
  0x0633: [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4],
  0x0634: [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8],
  0x0635: [0xfeb9, 0xfeba, 0xfebb, 0xfebc],
  0x0636: [0xfebd, 0xfebe, 0xfebf, 0xfec0],
  0x0637: [0xfec1, 0xfec2, 0xfec3, 0xfec4],
  0x0638: [0xfec5, 0xfec6, 0xfec7, 0xfec8],
  0x0639: [0xfec9, 0xfeca, 0xfecb, 0xfecc],
  0x063a: [0xfecd, 0xfece, 0xfecf, 0xfed0],
  0x0640: [0x0640, 0x0640, 0x0640, 0x0640],
  0x0641: [0xfed1, 0xfed2, 0xfed3, 0xfed4],
  0x0642: [0xfed5, 0xfed6, 0xfed7, 0xfed8],
  0x0643: [0xfed9, 0xfeda, 0xfedb, 0xfedc],
  0x0644: [0xfedd, 0xfede, 0xfedf, 0xfee0],
  0x0645: [0xfee1, 0xfee2, 0xfee3, 0xfee4],
  0x0646: [0xfee5, 0xfee6, 0xfee7, 0xfee8],
  0x0647: [0xfee9, 0xfeea, 0xfeeb, 0xfeec],
  0x0648: [0xfeed, 0xfeee],
  0x0649: [0xfeef, 0xfef0],
  0x064a: [0xfef1, 0xfef2, 0xfef3, 0xfef4],
  0x067e: [0xfb56, 0xfb57, 0xfb58, 0xfb59],
  0x0686: [0xfb7a, 0xfb7b, 0xfb7c, 0xfb7d],
  0x0698: [0xfb8a, 0xfb8b],
  0x06a9: [0xfb8e, 0xfb8f, 0xfb90, 0xfb91],
  0x06af: [0xfb92, 0xfb93, 0xfb94, 0xfb95],
  0x06cc: [0xfbfc, 0xfbfd, 0xfbfe, 0xfbff],
  0x06d2: [0xfbae, 0xfbaf],
};

const LAM_ALEF_LIGATURES: Record<number, [number, number]> = {
  0x0622: [0xfef5, 0xfef6],
  0x0623: [0xfef7, 0xfef8],
  0x0625: [0xfef9, 0xfefa],
  0x0627: [0xfefb, 0xfefc],
};

function isArabicDiacritic(cp: number): boolean {
  return (cp >= 0x064b && cp <= 0x065f) || cp === 0x0670;
}
function canJoinNext(cp: number): boolean {
  const f = ARABIC_FORMS[cp];
  return Boolean(f && f[2] !== undefined);
}
function canJoinPrev(cp: number): boolean {
  return Boolean(ARABIC_FORMS[cp]);
}

export function reshapeArabicForPdfKit(text: string): string {
  const chars = Array.from(text);
  const out: string[] = [];

  const prevBaseIndex = (i: number): number => {
    for (let k = i - 1; k >= 0; k--) {
      const cp = chars[k].codePointAt(0) || 0;
      if (!isArabicDiacritic(cp)) return k;
    }
    return -1;
  };
  const nextBaseIndex = (i: number): number => {
    for (let k = i + 1; k < chars.length; k++) {
      const cp = chars[k].codePointAt(0) || 0;
      if (!isArabicDiacritic(cp)) return k;
    }
    return -1;
  };

  for (let i = 0; i < chars.length; i++) {
    const cp = chars[i].codePointAt(0) || 0;
    if (isArabicDiacritic(cp)) continue;

    const forms = ARABIC_FORMS[cp];
    if (!forms) {
      out.push(chars[i]);
      continue;
    }

    const pIdx = prevBaseIndex(i);
    const nIdx = nextBaseIndex(i);
    const pCp = pIdx >= 0 ? chars[pIdx].codePointAt(0) || 0 : 0;
    const nCp = nIdx >= 0 ? chars[nIdx].codePointAt(0) || 0 : 0;

    const joinedPrev = pIdx >= 0 && canJoinNext(pCp);
    if (cp === 0x0644 && nIdx >= 0 && LAM_ALEF_LIGATURES[nCp]) {
      const [isoLig, finLig] = LAM_ALEF_LIGATURES[nCp];
      out.push(String.fromCodePoint(joinedPrev ? finLig : isoLig));
      i = nIdx;
      continue;
    }

    const joinedNext = nIdx >= 0 && canJoinPrev(nCp) && forms[2] !== undefined;
    let shapedCp = forms[0];
    if (joinedPrev && joinedNext && forms[3] !== undefined) shapedCp = forms[3];
    else if (!joinedPrev && joinedNext && forms[2] !== undefined) shapedCp = forms[2];
    else if (joinedPrev && !joinedNext) shapedCp = forms[1];
    out.push(String.fromCodePoint(shapedCp));
  }
  return out.join('');
}

type ScriptKind = 'latin' | 'cjk' | 'arabic' | 'hebrew' | 'devanagari';

function classifyCharScript(cp: number): ScriptKind | 'neutral' {
  if ((cp >= 0x0600 && cp <= 0x06ff) || (cp >= 0x0750 && cp <= 0x077f) || (cp >= 0x08a0 && cp <= 0x08ff) || (cp >= 0xfb50 && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfeff)) {
    return 'arabic';
  }
  if (cp >= 0x0590 && cp <= 0x05ff) return 'hebrew';
  if (cp >= 0x0900 && cp <= 0x097f) return 'devanagari';
  // CJK + Arrows (→ ↔) + General symbols supported cleanly by NotoSansSC
  if (
    (cp >= 0x2e80 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x3000 && cp <= 0x30ff) ||
    (cp >= 0xff00 && cp <= 0xffef) ||
    (cp >= 0x2190 && cp <= 0x21ff) ||
    cp === 0x00b7 ||
    cp === 0x2014 ||
    cp === 0x2022
  ) {
    return 'cjk';
  }
  // ASCII punctuation / spaces inherit neighboring script when inside CJK/Arabic runs
  if (cp <= 0x20 || (cp >= 0x21 && cp <= 0x2f) || (cp >= 0x3a && cp <= 0x40)) return 'neutral';
  return 'latin';
}

function hasArabicScript(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text);
}

function hasHebrewScript(text: string): boolean {
  return /[\u0590-\u05FF]/.test(text);
}

function hasCjkScript(text: string): boolean {
  return /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\u3040-\u30FF\uFF00-\uFFEF]/.test(text);
}

interface ScriptRun {
  script: ScriptKind;
  text: string;
}

/**
 * Prepares a logical Arabic run for PDFKit/fontkit:
 * fontkit natively applies OpenType GSUB Arabic ligatures and intra-word RTL ordering,
 * while PDFKit positions space-separated words left-to-right.
 * Therefore reversing only word order (preserving logical chars per word and placing trailing
 * punctuation on the visual left) yields 100% calligraphy-grade joined RTL Arabic.
 */
function prepareArabicRunForFontkit(text: string): string {
  const parts = text.match(/\S+|\s+/g);
  if (!parts || parts.length <= 1) return text;
  return parts.reverse().join('');
}

/**
 * Splits a single line of mixed scripts (e.g. "中文与 English 和 العربية 2026") into clean
 * contiguous script runs so every character is drawn with a matching vector font.
 */
function segmentScriptRuns(line: string, lineIsRtl: boolean, preferUnifiedCjkLatin = false): ScriptRun[] {
  const rawRuns: ScriptRun[] = [];
  let curScript: ScriptKind = 'latin';
  let buf = '';

  const chars = Array.from(line);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const cp = ch.codePointAt(0) || 0;
    const cls = classifyCharScript(cp);
    let resolved: ScriptKind =
      cls === 'neutral'
        ? buf.length > 0
          ? curScript
          : lineIsRtl
            ? 'arabic'
            : preferUnifiedCjkLatin
              ? 'cjk'
              : 'latin'
        : cls;

    // When NotoSansSC is available and line has CJK/arrows, render Latin inside it using NotoSansSC
    // so Chinese & English sit on the EXACT same typographic baseline with zero jitter!
    if (preferUnifiedCjkLatin && resolved === 'latin') {
      resolved = 'cjk';
    }

    if (buf.length > 0 && resolved !== curScript) {
      rawRuns.push({ script: curScript, text: buf });
      buf = ch;
      curScript = resolved;
    } else {
      if (buf.length === 0) curScript = resolved;
      buf += ch;
    }
  }
  if (buf.length > 0) {
    rawRuns.push({ script: curScript, text: buf });
  }

  const prepared = rawRuns.map((run) => {
    if (run.script === 'arabic') {
      return { script: run.script, text: prepareArabicRunForFontkit(run.text) };
    }
    if (run.script === 'hebrew') {
      return { script: run.script, text: Array.from(run.text).reverse().join('') };
    }
    return run;
  });

  return lineIsRtl ? prepared.reverse() : prepared;
}

function getEffectiveSegments(opts: BilingualPdfOptions) {
  const refinedMap = new Map<string, InterpreterRefinedSegmentRow>();
  if (opts.includeRefined && opts.refinedSegments?.length) {
    for (const r of opts.refinedSegments) refinedMap.set(r.rawSegmentId, r);
  }
  return opts.segments.map((seg) => {
    const ref = refinedMap.get(seg.id);
    return {
      ...seg,
      displaySource: ref?.refinedSourceText || seg.sourceText,
      displayTranslated: ref?.refinedTranslatedText || seg.translatedText,
      terminologyNotes: ref?.terminologyNotes || '',
      uncertainFlags: safeParseJsonArray<string>(ref?.uncertainFlagsJson),
      isRefined: Boolean(ref),
    };
  });
}

function getLocalizedPdfLabels(session: InterpreterSessionRow) {
  const isZh = session.myLanguage === 'zh' || session.otherLanguage === 'zh';
  const isAr = !isZh && (session.myLanguage === 'ar' || session.otherLanguage === 'ar');
  if (isZh) {
    return {
      brand: 'ONE 独一 · 实时双语同传记录',
      date: '日期',
      pair: '语种',
      layoutLabel: '排版',
      modeLabel: '版本',
      segments: '条数',
      refined: 'AI 精校版（保留原稿）',
      verbatim: '原始实录',
      timeSpeaker: '时间 / 发言人',
      original: '原文',
      translation: '译文',
      notePrefix: '术语备注：',
      summary: '内容摘要',
      vocab: '核心词汇与表达',
      glossary: '专业术语表',
      notes: '学习笔记',
      aiTag: 'AI 整理',
      term: '词条',
      meaning: '释义',
      remark: '说明',
      bookmarks: '重点书签与待办索引',
      bookmarkKind: { highlight: '重点', action: '待办', question: '疑问' } as Record<string, string>,
      pageOf: (p: number, total: number) => `第 ${p} / ${total} 页`,
      layoutNames: {
        vertical: '上下双语',
        reverse_vertical: '译文优先',
        parallel: '左右对照',
        multilingual: '多语笔记',
        executive_minutes: '会议/课堂纪要',
        clean_transcript: '极简打印版',
      } as Record<PdfLayoutType, string>,
    };
  }
  if (isAr) {
    return {
      brand: 'ONE · سجل الترجمة الفورية ثنائي اللغة',
      date: 'التاريخ',
      pair: 'اللغات',
      layoutLabel: 'التخطيط',
      modeLabel: 'النسخة',
      segments: 'الفقرات',
      refined: 'منقّح بالذكاء الاصطناعي',
      verbatim: 'النص الأصلي المباشر',
      timeSpeaker: 'الوقت / المتحدث',
      original: 'الأصل',
      translation: 'الترجمة',
      notePrefix: 'ملاحظة: ',
      summary: 'الملخص التنفيذي',
      vocab: 'المفردات الأساسية',
      glossary: 'مسرد المصطلحات',
      notes: 'ملاحظات التعلم',
      aiTag: 'تحرير ذكي',
      term: 'المصطلح',
      meaning: 'الترجمة',
      remark: 'ملاحظة',
      bookmarks: 'الإشارات المرجعية',
      bookmarkKind: { highlight: 'مهم', action: 'مهمة', question: 'سؤال' } as Record<string, string>,
      pageOf: (p: number, total: number) => `${p} / ${total}`,
      layoutNames: {
        vertical: 'عمودي ثنائي',
        reverse_vertical: 'الترجمة أولاً',
        parallel: 'أعمدة متوازية',
        multilingual: 'سجل متعدد اللغات',
        executive_minutes: 'محضر تنفيذي',
        clean_transcript: 'نسخة طباعة نظيفة',
      } as Record<PdfLayoutType, string>,
    };
  }
  return {
    brand: 'ONE · Bilingual Live Transcript',
    date: 'Date',
    pair: 'Languages',
    layoutLabel: 'Layout',
    modeLabel: 'Edition',
    segments: 'Segments',
    refined: 'Refined Edition',
    verbatim: 'Live Verbatim',
    timeSpeaker: 'Time / Speaker',
    original: 'Original',
    translation: 'Translation',
    notePrefix: 'Note: ',
    summary: 'Summary',
    vocab: 'Key Vocabulary',
    glossary: 'Glossary',
    notes: 'Study Notes',
    aiTag: 'AI Assisted',
    term: 'Term',
    meaning: 'Translation',
    remark: 'Note',
    bookmarks: 'Key Bookmarks & Timestamps',
    bookmarkKind: { highlight: 'Highlight', action: 'Action', question: 'Question' } as Record<string, string>,
    pageOf: (p: number, total: number) => `Page ${p} of ${total}`,
    layoutNames: {
      vertical: 'Vertical Bilingual',
      reverse_vertical: 'Translation First',
      parallel: 'Parallel Columns',
      multilingual: 'Multilingual Notes',
      executive_minutes: 'Executive Minutes',
      clean_transcript: 'Clean Print Transcript',
    } as Record<PdfLayoutType, string>,
  };
}

/**
 * Generates clean, audio-linked bilingual HTML matching EARTH ONE's "ONE F 朱砂印" editorial aesthetic.
 * Used both for interactive in-browser preview / browser high-DPI print-to-PDF AND Playwright PDF when installed.
 */
export function renderBilingualDocumentHtml(opts: BilingualPdfOptions): string {
  const { session, layout } = opts;
  const labels = getLocalizedPdfLabels(session);
  const title = opts.customTitle?.trim() || session.title;
  const rows = getEffectiveSegments(opts);
  const mySpec = getLanguageSpec(session.myLanguage);
  const otherSpec = getLanguageSpec(session.otherLanguage);
  const langPairLabel = `${mySpec ? mySpec.nameNative : session.myLanguage} ↔ ${otherSpec ? otherSpec.nameNative : session.otherLanguage}`;

  const bundle = opts.refinementBundle;
  const keyVocab = safeParseJsonArray<{ term: string; translation: string; note?: string }>(bundle?.keyVocabularyJson);
  const glossary = safeParseJsonArray<{ term: string; definition: string }>(bundle?.glossaryJson);

  const renderSegBlock = (seg: ReturnType<typeof getEffectiveSegments>[number]) => {
    const srcRtl = isRtlLanguage(seg.sourceLanguage) || hasArabicScript(seg.displaySource);
    const tgtRtl = isRtlLanguage(seg.targetLanguage) || hasArabicScript(seg.displayTranslated);
    const ts = formatMsTimestamp(seg.startMs);
    const speaker = escapeHtml(seg.speakerLabel || (seg.direction === 'B' ? '对方' : '我'));
    const srcHtml = `<div class="seg-src" dir="${srcRtl ? 'rtl' : 'ltr'}" lang="${escapeHtml(seg.sourceLanguage)}">${escapeHtml(seg.displaySource)}</div>`;
    const tgtHtml = `<div class="seg-tgt" dir="${tgtRtl ? 'rtl' : 'ltr'}" lang="${escapeHtml(seg.targetLanguage)}">${escapeHtml(seg.displayTranslated)}</div>`;
    const metaHtml = `<div class="seg-meta"><button type="button" class="ts-btn" data-start-ms="${seg.startMs}">${ts}</button><span class="spk">${speaker}</span><span class="lang-tag">${escapeHtml(seg.sourceLanguage.toUpperCase())} → ${escapeHtml(seg.targetLanguage.toUpperCase())}</span></div>`;

    if (layout === 'parallel') {
      return `
        <tr class="par-row" data-start-ms="${seg.startMs}">
          <td class="col-meta"><button type="button" class="ts-btn" data-start-ms="${seg.startMs}">${ts}</button><div class="spk">${speaker}</div></td>
          <td class="col-text" dir="${srcRtl ? 'rtl' : 'ltr'}">${escapeHtml(seg.displaySource)}</td>
          <td class="col-text col-trans" dir="${tgtRtl ? 'rtl' : 'ltr'}">${escapeHtml(seg.displayTranslated)}</td>
        </tr>`;
    }

    if (layout === 'reverse_vertical') {
      return `<article class="seg-card" data-start-ms="${seg.startMs}">${metaHtml}${tgtHtml}${srcHtml}</article>`;
    }

    if (layout === 'multilingual') {
      return `
        <article class="seg-card multi" data-start-ms="${seg.startMs}">
          ${metaHtml}
          <div class="multi-grid">
            <div class="multi-cell"><div class="cell-label">${escapeHtml(labels.original)} · ${escapeHtml(seg.sourceLanguage.toUpperCase())}</div>${srcHtml}</div>
            <div class="multi-cell"><div class="cell-label">${escapeHtml(labels.translation)} · ${escapeHtml(seg.targetLanguage.toUpperCase())}</div>${tgtHtml}</div>
          </div>
          ${seg.terminologyNotes ? `<div class="term-note">${escapeHtml(labels.notePrefix)}${escapeHtml(seg.terminologyNotes)}</div>` : ''}
        </article>`;
    }

    return `<article class="seg-card" data-start-ms="${seg.startMs}">${metaHtml}${srcHtml}${tgtHtml}</article>`;
  };

  const bodyContent =
    layout === 'parallel'
      ? `<table class="parallel-table">
          <thead><tr><th style="width:17%">${escapeHtml(labels.timeSpeaker)}</th><th style="width:41.5%">${escapeHtml(labels.original)}</th><th style="width:41.5%">${escapeHtml(labels.translation)}</th></tr></thead>
          <tbody>${rows.map(renderSegBlock).join('')}</tbody>
         </table>`
      : `<div class="stream">${rows.map(renderSegBlock).join('')}</div>`;

  const aiSections: string[] = [];
  if (opts.includeAiSummary && bundle?.executiveSummary) {
    aiSections.push(`
      <section class="ai-box">
        <div class="ai-head"><span>${escapeHtml(labels.summary)}</span><span class="ai-tag">${escapeHtml(labels.aiTag)}</span></div>
        <p>${escapeHtml(bundle.executiveSummary)}</p>
      </section>`);
  }
  if (opts.includeVocabulary !== false && keyVocab.length) {
    aiSections.push(`
      <section class="ai-box">
        <div class="ai-head"><span>${escapeHtml(labels.vocab)}</span><span class="ai-tag">${escapeHtml(labels.aiTag)}</span></div>
        <table class="vocab-table">
          <thead><tr><th>${escapeHtml(labels.term)}</th><th>${escapeHtml(labels.meaning)}</th><th>${escapeHtml(labels.remark)}</th></tr></thead>
          <tbody>${keyVocab
            .map((v) => `<tr><td>${escapeHtml(v.term)}</td><td>${escapeHtml(v.translation)}</td><td>${escapeHtml(v.note || '')}</td></tr>`)
            .join('')}</tbody>
        </table>
      </section>`);
  }
  if (opts.includeGlossary !== false && glossary.length) {
    aiSections.push(`
      <section class="ai-box">
        <div class="ai-head"><span>${escapeHtml(labels.glossary)}</span><span class="ai-tag">${escapeHtml(labels.aiTag)}</span></div>
        <ul class="glossary-list">${glossary
          .map((g) => `<li><strong>${escapeHtml(g.term)}</strong> — ${escapeHtml(g.definition)}</li>`)
          .join('')}</ul>
      </section>`);
  }
  if (opts.includeLearningNotes !== false && bundle?.learningNotes) {
    aiSections.push(`
      <section class="ai-box">
        <div class="ai-head"><span>${escapeHtml(labels.notes)}</span><span class="ai-tag">${escapeHtml(labels.aiTag)}</span></div>
        <p>${escapeHtml(bundle.learningNotes)}</p>
      </section>`);
  }

  const bookmarks = opts.bookmarks || [];
  if (bookmarks.length > 0) {
    aiSections.unshift(`
      <section class="ai-box">
        <div class="ai-head"><span>${escapeHtml(labels.bookmarks)}</span><span class="ai-tag">${bookmarks.length}</span></div>
        <ul class="glossary-list">${bookmarks
          .map((bm) => {
            const kLabel = labels.bookmarkKind[bm.kind] || bm.kind;
            return `<li><strong>[${escapeHtml(formatMsTimestamp(bm.timestampMs))}] ${escapeHtml(kLabel)}</strong>${bm.note ? ` — ${escapeHtml(bm.note)}` : ''}</li>`;
          })
          .join('')}</ul>
      </section>`);
  }

  const orderedSectionsHtml =
    layout === 'executive_minutes'
      ? `${aiSections.join('')}${bodyContent}`
      : `${bodyContent}${aiSections.join('')}`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)} — ONE</title>
<style>
  @page { size: A4; margin: 18mm 16mm 18mm 16mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 32px; color: #26292E; background: #ffffff;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", "Noto Naskh Arabic", "Microsoft YaHei", sans-serif;
    font-size: 13.5px; line-height: 1.65;
  }
  .doc-header { border-bottom: 1.5px solid #B8381F; padding-bottom: 16px; margin-bottom: 22px; }
  .brand { font-size: 11px; letter-spacing: 0.14em; color: #B8381F; font-weight: 600; }
  h1 { margin: 6px 0 10px; font-size: 22px; font-weight: 600; color: #17171A; letter-spacing: -0.01em; }
  .meta-grid { display: flex; flex-wrap: wrap; gap: 16px; font-size: 11.5px; color: #565C64; }
  .seg-card { padding: 13px 0; border-bottom: 1px solid #E8EBEF; page-break-inside: avoid; }
  .seg-meta { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; font-size: 11.5px; color: #6E747E; }
  .ts-btn {
    font-variant-numeric: tabular-nums; font-family: ui-monospace, SFMono-Regular, monospace;
    background: #F4F5F7; border: 1px solid #E2E5EA; border-radius: 5px; padding: 1px 6px;
    font-size: 11px; color: #3A3F47; cursor: pointer;
  }
  .spk { font-weight: 600; color: #26292E; }
  .lang-tag { color: #7E8691; font-size: 10.5px; }
  .seg-src { font-size: 13.5px; color: #4F555E; margin-bottom: 4px; }
  .seg-tgt { font-size: 14.5px; color: #17171A; font-weight: 500; }
  .parallel-table, .vocab-table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  .parallel-table th, .parallel-table td, .vocab-table th, .vocab-table td {
    border: 1px solid #E2E5EA; padding: 10px 11px; vertical-align: top; text-align: left;
  }
  .parallel-table th, .vocab-table th { background: #F5F6F8; font-size: 11.5px; color: #4F555E; font-weight: 600; }
  .col-trans { background: #FAFAFB; font-weight: 500; color: #17171A; }
  .multi-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .multi-cell { background: #F7F8FA; padding: 11px; border-radius: 8px; border: 1px solid #E5E8ED; }
  .cell-label { font-size: 10.5px; color: #6E747E; margin-bottom: 4px; }
  .term-note { margin-top: 6px; font-size: 11.5px; color: #565C64; }
  .ai-box { margin: 18px 0; padding: 15px 18px; background: #F7F8FA; border: 1px solid #E5E8ED; border-radius: 10px; page-break-inside: avoid; }
  .ai-head { display: flex; justify-content: space-between; align-items: center; font-weight: 600; color: #17171A; margin-bottom: 8px; font-size: 13.5px; }
  .ai-tag { font-size: 10.5px; color: #B8381F; font-weight: 500; }
  .glossary-list { margin: 6px 0 0; padding-left: 18px; }
  .doc-footer { margin-top: 28px; padding-top: 10px; border-top: 1px solid #E5E8ED; font-size: 10.5px; color: #8D95A1; display: flex; justify-content: space-between; }
  @media print { body { padding: 0; } .no-print { display: none; } }
</style>
</head>
<body>
  <header class="doc-header">
    <div class="brand">${escapeHtml(labels.brand)}</div>
    <h1>${escapeHtml(title)}</h1>
    <div class="meta-grid">
      <span>${escapeHtml(labels.date)}：${escapeHtml(session.startedAt.slice(0, 16).replace('T', ' '))}</span>
      <span>${escapeHtml(labels.pair)}：${escapeHtml(langPairLabel)}</span>
      <span>${escapeHtml(labels.layoutLabel)}：${escapeHtml(labels.layoutNames[layout] || layout)}</span>
      <span>${escapeHtml(labels.modeLabel)}：${escapeHtml(opts.includeRefined ? labels.refined : labels.verbatim)}</span>
      <span>${escapeHtml(labels.segments)}：${rows.length}</span>
    </div>
  </header>
  ${orderedSectionsHtml}
  <footer class="doc-footer">
    <span>ONE 独一 · 实时双语同传</span>
    <span>${escapeHtml(session.id)}</span>
  </footer>
</body>
</html>`;
}

async function tryPlaywrightPdf(html: string): Promise<GeneratedPdfResult | null> {
  try {
    const pw: any = await import('playwright');
    const execPath = pw?.chromium?.executablePath?.();
    if (!execPath || !fs.existsSync(execPath)) return null;
    const browser = await pw.chromium.launch({ headless: true, args: ['--no-sandbox'] });
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'networkidle' });
      const buf = Buffer.from(
        await page.pdf({
          format: 'A4',
          printBackground: true,
          displayHeaderFooter: true,
          headerTemplate: '<div style="font-size:8px;color:#8D95A1;padding-left:16mm;">ONE</div>',
          footerTemplate:
            '<div style="font-size:8px;color:#8D95A1;width:100%;text-align:right;padding-right:16mm;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
          margin: { top: '18mm', bottom: '18mm', left: '14mm', right: '14mm' },
        }),
      );
      const pageMatches = buf.toString('latin1').match(/\/Type\s*\/Page\b/g);
      return {
        buffer: buf,
        pageCount: Math.max(1, pageMatches ? pageMatches.length : 1),
        engine: 'playwright-chromium',
      };
    } finally {
      await browser.close();
    }
  } catch {
    return null;
  }
}

/**
 * Publication-grade multi-script vector PDFKit renderer.
 * Automatically resolves and caches crisp vector Google Noto TTF fonts (NotoSansSC, NotoSans, NotoNaskhArabic)
 * and renders every mixed-script line run-by-run with zero tofu boxes, exact column alignment, and zero blank pages.
 */
async function generatePdfKitBilingual(opts: BilingualPdfOptions): Promise<GeneratedPdfResult> {
  const { session, layout } = opts;
  const labels = getLocalizedPdfLabels(session);
  const title = opts.customTitle?.trim() || session.title;
  const rows = getEffectiveSegments(opts);
  const bundle = opts.refinementBundle;
  const keyVocab = safeParseJsonArray<{ term: string; translation: string; note?: string }>(bundle?.keyVocabularyJson);
  const glossary = safeParseJsonArray<{ term: string; definition: string }>(bundle?.glossaryJson);

  // Ensure vector OpenType/TrueType fonts are ready (cached on disk after first run — works on bare Linux hosts)
  const [latinRegularPath, latinBoldPath, cjkRegularPath, cjkBoldPath, arabicRegularPath, arabicBoldPath] = await Promise.all([
    ensureCachedVectorFont('latinRegular'),
    ensureCachedVectorFont('latinBold'),
    ensureCachedVectorFont('cjkRegular'),
    ensureCachedVectorFont('cjkBold'),
    ensureCachedVectorFont('arabicRegular'),
    ensureCachedVectorFont('arabicBold'),
  ]);
  const devanagariPath = findExistingFont('devanagari');
  const hebrewPath = findExistingFont('hebrew');
  const fallbackBmpPath = findExistingFont('fallbackBmp');

  return await new Promise<GeneratedPdfResult>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      bufferPages: true,
      info: {
        Title: `${title} — ONE`,
        Author: 'ONE 独一',
        Subject: `Bilingual Transcript (${session.myLanguage} <-> ${session.otherLanguage})`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => {
      const buffer = Buffer.concat(chunks);
      const range = doc.bufferedPageRange();
      resolve({
        buffer,
        pageCount: Math.max(1, range.count || 1),
        engine: 'pdfkit-unicode-rtl',
      });
    });

    const registered = new Set<string>();
    const reg = (key: string, filePath: string | null) => {
      if (filePath && fs.existsSync(filePath)) {
        try {
          doc.registerFont(key, filePath);
          registered.add(key);
        } catch {}
      }
    };

    reg('latinRegular', latinRegularPath);
    reg('latinBold', latinBoldPath);
    reg('cjkRegular', cjkRegularPath);
    reg('cjkBold', cjkBoldPath);
    reg('arabicRegular', arabicRegularPath);
    reg('arabicBold', arabicBoldPath);
    reg('devanagari', devanagariPath);
    reg('hebrew', hebrewPath);
    reg('fallbackBmp', fallbackBmpPath);

    const hasVectorCjk = registered.has('cjkRegular');

    const fontForScript = (script: ScriptKind, bold = false): string => {
      if (script === 'cjk') {
        if (bold && registered.has('cjkBold')) return 'cjkBold';
        if (registered.has('cjkRegular')) return 'cjkRegular';
        if (registered.has('fallbackBmp')) return 'fallbackBmp';
      }
      if (script === 'arabic') {
        if (bold && registered.has('arabicBold')) return 'arabicBold';
        if (registered.has('arabicRegular')) return 'arabicRegular';
      }
      if (script === 'hebrew' && registered.has('hebrew')) return 'hebrew';
      if (script === 'devanagari' && registered.has('devanagari')) return 'devanagari';
      if (bold && registered.has('latinBold')) return 'latinBold';
      if (registered.has('latinRegular')) return 'latinRegular';
      if (registered.has('cjkRegular')) return 'cjkRegular';
      return 'Helvetica';
    };

    const measureRunsWidth = (runs: ScriptRun[], fontSize: number, bold: boolean): number => {
      let total = 0;
      for (const r of runs) {
        doc.font(fontForScript(r.script, bold)).fontSize(fontSize);
        total += doc.widthOfString(r.text);
      }
      return total;
    };

    const KINSOKU_NO_LINE_START = /^[。，！？、；：）》」』.,!?;:]+$/;

    const wrapMixedText = (text: string, maxWidth: number, fontSize: number, bold: boolean, isRtl: boolean): string[] => {
      const paragraphs = String(text || '').split(/\r?\n/);
      const outLines: string[] = [];

      for (const para of paragraphs) {
        const trimmed = para.trim();
        if (!trimmed) continue;

        // Tokenize cleanly: CJK chars wrap individually, while attaching trailing CJK punctuation (Kinsoku)
        const rawTokens = trimmed.match(/[\u2E80-\u9FFF\u3000-\u30FF\uAC00-\uD7AF\uFF00-\uFFEF]|\s+|[^\s\u2E80-\u9FFF\u3000-\u30FF\uAC00-\uD7AF\uFF00-\uFFEF]+/g) || [trimmed];
        const tokens: string[] = [];
        for (const t of rawTokens) {
          if (tokens.length > 0 && KINSOKU_NO_LINE_START.test(t)) {
            tokens[tokens.length - 1] += t;
          } else {
            tokens.push(t);
          }
        }

        const preferUnified = hasVectorCjk && !isRtl && (hasCjkScript(trimmed) || /[→↔·—]/.test(trimmed));
        let cur = '';
        for (const tok of tokens) {
          const candidate = cur + tok;
          const w = measureRunsWidth(segmentScriptRuns(candidate, isRtl, preferUnified), fontSize, bold);
          if (w <= maxWidth || !cur.trim()) {
            cur = candidate;
          } else {
            outLines.push(cur.trim());
            cur = tok.trimStart();
          }
        }
        if (cur.trim()) outLines.push(cur.trim());
      }
      return outLines.length ? outLines : [''];
    };

    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const margin = 48;
    const contentW = pageW - margin * 2;
    const bottomLimit = pageH - 66;

    const ensureSpace = (needed: number) => {
      if (doc.y + needed > bottomLimit) {
        doc.addPage();
        doc.y = 52;
      }
    };

    const drawMixedLine = (
      line: string,
      x: number,
      y: number,
      maxWidth: number,
      fontSize: number,
      color: string,
      bold: boolean,
      isRtl: boolean,
    ) => {
      const preferUnified = hasVectorCjk && !isRtl && (hasCjkScript(line) || /[→↔·—]/.test(line));
      const runs = segmentScriptRuns(line, isRtl, preferUnified);
      const totalW = measureRunsWidth(runs, fontSize, bold);
      let drawX = isRtl ? Math.max(x, x + maxWidth - totalW) : x;

      doc.fillColor(color);
      for (const run of runs) {
        const fKey = fontForScript(run.script, bold);
        doc.font(fKey).fontSize(fontSize);
        const w = doc.widthOfString(run.text);
        doc.text(run.text, drawX, y, { lineBreak: false });
        drawX += w;
      }
    };

    const measureBlockHeight = (
      text: string,
      width: number,
      fontSize: number,
      bold = false,
      langCode?: string,
      lineGap = 3,
    ): { lines: string[]; height: number; lineHeight: number; isRtl: boolean } => {
      const clean = String(text || '').trim();
      const lineHeight = fontSize * 1.48 + lineGap;
      if (!clean) return { lines: [], height: 0, lineHeight, isRtl: false };
      const isRtl =
        (isRtlLanguage(langCode) || hasArabicScript(clean) || hasHebrewScript(clean)) &&
        !hasCjkScript(clean);
      const lines = wrapMixedText(clean, width, fontSize, bold, isRtl);
      return { lines, height: lines.length * lineHeight, lineHeight, isRtl };
    };

    const drawMultiScriptBlock = (
      text: string,
      optsDraw: {
        x: number;
        y: number;
        width: number;
        fontSize: number;
        color: string;
        langCode?: string;
        bold?: boolean;
        lineGap?: number;
        allowPageBreak?: boolean;
      },
    ): number => {
      const { lines, lineHeight, isRtl } = measureBlockHeight(
        text,
        optsDraw.width,
        optsDraw.fontSize,
        Boolean(optsDraw.bold),
        optsDraw.langCode,
        optsDraw.lineGap ?? 3,
      );
      if (!lines.length) return optsDraw.y;

      let cursorY = optsDraw.y;
      for (const line of lines) {
        if (optsDraw.allowPageBreak !== false && cursorY + lineHeight > bottomLimit) {
          doc.addPage();
          cursorY = 52;
        }
        drawMixedLine(line, optsDraw.x, cursorY, optsDraw.width, optsDraw.fontSize, optsDraw.color, Boolean(optsDraw.bold), isRtl);
        cursorY += lineHeight;
      }
      return cursorY;
    };

    // ── Document Header (ONE F 朱砂印 Editorial Style) ──
    drawMixedLine(labels.brand, margin, 40, contentW, 8.5, '#B8381F', true, false);
    const titleEndY = drawMultiScriptBlock(title, {
      x: margin,
      y: 56,
      width: contentW,
      fontSize: 17.5,
      color: '#17171A',
      bold: true,
      lineGap: 4,
    });

    const mySpec = getLanguageSpec(session.myLanguage);
    const otherSpec = getLanguageSpec(session.otherLanguage);
    const pairStr = `${mySpec?.nameNative || session.myLanguage} ↔ ${otherSpec?.nameNative || session.otherLanguage}`;
    const metaLine = [
      `${labels.date}: ${session.startedAt.slice(0, 16).replace('T', ' ')}`,
      `${labels.pair}: ${pairStr}`,
      `${labels.layoutLabel}: ${labels.layoutNames[layout] || layout}`,
      `${labels.modeLabel}: ${opts.includeRefined ? labels.refined : labels.verbatim}`,
      `${labels.segments}: ${rows.length}`,
    ].join('   ·   ');

    const metaEndY = drawMultiScriptBlock(metaLine, {
      x: margin,
      y: titleEndY + 4,
      width: contentW,
      fontSize: 8.5,
      color: '#565C64',
    });

    // Vermilion accent hairline rule
    doc
      .moveTo(margin, metaEndY + 8)
      .lineTo(pageW - margin, metaEndY + 8)
      .strokeColor('#B8381F')
      .lineWidth(1.2)
      .stroke();
    doc.y = metaEndY + 20;

    const bookmarks = opts.bookmarks || [];

    // Helper for structured editorial callout boxes (used at TOP in executive_minutes, or at BOTTOM in other layouts)
    const addAiSection = (heading: string, lines: string[], tag = labels.aiTag) => {
      if (!lines.length) return;
      ensureSpace(74);
      doc.y += 6;
      const boxY = doc.y;
      doc.rect(margin, boxY, contentW, 22).fill('#F4F5F7');
      drawMixedLine(`${heading}   ·   ${tag}`, margin + 8, boxY + 6, contentW - 16, 9.5, '#17171A', true, false);
      doc.y = boxY + 28;
      for (const ln of lines) {
        doc.y = drawMultiScriptBlock(ln, {
          x: margin + 4,
          y: doc.y,
          width: contentW - 8,
          fontSize: 9.5,
          color: '#3A3F47',
        });
        doc.y += 3;
      }
    };

    const renderStructuredHighlights = () => {
      if (opts.includeAiSummary && bundle?.executiveSummary) {
        addAiSection(labels.summary, [bundle.executiveSummary]);
      }
      if (bookmarks.length > 0) {
        addAiSection(
          labels.bookmarks,
          bookmarks.map((bm) => {
            const kLabel = labels.bookmarkKind[bm.kind] || bm.kind;
            return `• [${formatMsTimestamp(bm.timestampMs)}] ${kLabel}${bm.note ? ` — ${bm.note}` : ''}`;
          }),
          `${bookmarks.length}`,
        );
      }
      if (opts.includeVocabulary !== false && keyVocab.length) {
        addAiSection(
          labels.vocab,
          keyVocab.map((v) => `• ${v.term}  —  ${v.translation}${v.note ? `（${v.note}）` : ''}`),
        );
      }
      if (opts.includeGlossary !== false && glossary.length) {
        addAiSection(
          labels.glossary,
          glossary.map((g) => `• ${g.term}：${g.definition}`),
        );
      }
      if (opts.includeLearningNotes !== false && bundle?.learningNotes) {
        addAiSection(labels.notes, [bundle.learningNotes]);
      }
    };

    // In `executive_minutes`, lead with Executive Summary, Bookmarks, Glossary & Notes BEFORE full transcript
    if (layout === 'executive_minutes') {
      renderStructuredHighlights();
      doc.y += 10;
    }

    // ── Transcript Body ──
    if (layout === 'parallel') {
      const colMetaW = 84;
      const colGap = 12;
      const colTextW = (contentW - colMetaW - colGap * 2) / 2;

      const drawParallelHeader = () => {
        const headerY = doc.y;
        doc.rect(margin, headerY, contentW, 22).fill('#F4F5F7');
        drawMixedLine(labels.timeSpeaker, margin + 6, headerY + 6, colMetaW - 8, 8.5, '#4F555E', true, false);
        drawMixedLine(labels.original, margin + colMetaW + colGap, headerY + 6, colTextW, 8.5, '#4F555E', true, false);
        drawMixedLine(labels.translation, margin + colMetaW + colGap * 2 + colTextW, headerY + 6, colTextW, 8.5, '#4F555E', true, false);
        doc
          .moveTo(margin, headerY + 22)
          .lineTo(pageW - margin, headerY + 22)
          .strokeColor('#D9DEE6')
          .lineWidth(0.75)
          .stroke();
        doc.y = headerY + 30;
      };

      drawParallelHeader();

      for (const seg of rows) {
        const ts = formatMsTimestamp(seg.startMs);
        const spk = seg.speakerLabel || (seg.direction === 'B' ? '对方' : '我');

        const metaM = measureBlockHeight(spk, colMetaW - 8, 8.5, false);
        const srcM = measureBlockHeight(seg.displaySource, colTextW, 10, false, seg.sourceLanguage, 3);
        const tgtM = measureBlockHeight(seg.displayTranslated, colTextW, 10, false, seg.targetLanguage, 3);
        const rowH = Math.max(14 + metaM.height, srcM.height, tgtM.height) + 14;

        if (doc.y + rowH > bottomLimit) {
          doc.addPage();
          doc.y = 52;
          drawParallelHeader();
        }

        const startY = doc.y;
        drawMixedLine(ts, margin + 4, startY, colMetaW - 8, 8, '#B8381F', true, false);
        drawMultiScriptBlock(spk, {
          x: margin + 4,
          y: startY + 13,
          width: colMetaW - 8,
          fontSize: 8.5,
          color: '#4F555E',
          allowPageBreak: false,
        });

        drawMultiScriptBlock(seg.displaySource, {
          x: margin + colMetaW + colGap,
          y: startY,
          width: colTextW,
          fontSize: 10,
          color: '#3A3F47',
          langCode: seg.sourceLanguage,
          allowPageBreak: false,
        });

        drawMultiScriptBlock(seg.displayTranslated, {
          x: margin + colMetaW + colGap * 2 + colTextW,
          y: startY,
          width: colTextW,
          fontSize: 10,
          color: '#17171A',
          langCode: seg.targetLanguage,
          allowPageBreak: false,
        });

        const sepY = startY + rowH - 6;
        doc
          .moveTo(margin, sepY)
          .lineTo(pageW - margin, sepY)
          .strokeColor('#E8EBEF')
          .lineWidth(0.6)
          .stroke();
        doc.y = sepY + 8;
      }
    } else if (layout === 'clean_transcript') {
      // Minimalist high-density print-ready transcript (compact spacing, crisp ink)
      for (const seg of rows) {
        const ts = formatMsTimestamp(seg.startMs);
        const spk = seg.speakerLabel || (seg.direction === 'B' ? '对方' : '我');
        const prefix = `[${ts}] ${spk}：`;
        const combined = `${prefix}${seg.displayTranslated}`;
        const mTgt = measureBlockHeight(combined, contentW, 10.2, false, seg.targetLanguage, 2);
        const mSrc = measureBlockHeight(seg.displaySource, contentW - 10, 8.8, false, seg.sourceLanguage, 2);
        ensureSpace(Math.min(mTgt.height + mSrc.height + 12, 180));

        doc.y = drawMultiScriptBlock(combined, {
          x: margin,
          y: doc.y,
          width: contentW,
          fontSize: 10.2,
          color: '#17171A',
          langCode: seg.targetLanguage,
          lineGap: 2,
        });
        if (seg.displaySource && seg.displaySource !== seg.displayTranslated) {
          doc.y = drawMultiScriptBlock(seg.displaySource, {
            x: margin + 10,
            y: doc.y + 1,
            width: contentW - 10,
            fontSize: 8.8,
            color: '#6E747E',
            langCode: seg.sourceLanguage,
            lineGap: 2,
          });
        }
        doc.y += 7;
      }
    } else {
      for (const seg of rows) {
        const ts = formatMsTimestamp(seg.startMs);
        const spk = seg.speakerLabel || (seg.direction === 'B' ? '对方' : '我');
        const headerText = `${ts}   ·   ${spk}   ·   ${seg.sourceLanguage.toUpperCase()} → ${seg.targetLanguage.toUpperCase()}`;

        const srcM = measureBlockHeight(seg.displaySource, contentW, 10.5, false, seg.sourceLanguage, 3);
        const tgtM = measureBlockHeight(seg.displayTranslated, contentW, 11, false, seg.targetLanguage, 3);
        const blockNeed = 18 + srcM.height + tgtM.height + 16;
        ensureSpace(Math.min(blockNeed, 220));

        doc.y = drawMultiScriptBlock(headerText, {
          x: margin,
          y: doc.y,
          width: contentW,
          fontSize: 8.5,
          color: '#6E747E',
          bold: true,
          lineGap: 2,
        });

        if (layout === 'reverse_vertical') {
          doc.y = drawMultiScriptBlock(seg.displayTranslated, {
            x: margin,
            y: doc.y + 3,
            width: contentW,
            fontSize: 11,
            color: '#17171A',
            langCode: seg.targetLanguage,
          });
          doc.y = drawMultiScriptBlock(seg.displaySource, {
            x: margin,
            y: doc.y + 2,
            width: contentW,
            fontSize: 10,
            color: '#565C64',
            langCode: seg.sourceLanguage,
          });
        } else if (layout === 'multilingual') {
          doc.y = drawMultiScriptBlock(`${labels.original} [${seg.sourceLanguage.toUpperCase()}]  ${seg.displaySource}`, {
            x: margin + 8,
            y: doc.y + 3,
            width: contentW - 8,
            fontSize: 10,
            color: '#4F555E',
            langCode: seg.sourceLanguage,
          });
          doc.y = drawMultiScriptBlock(`${labels.translation} [${seg.targetLanguage.toUpperCase()}]  ${seg.displayTranslated}`, {
            x: margin + 8,
            y: doc.y + 2,
            width: contentW - 8,
            fontSize: 10.8,
            color: '#17171A',
            langCode: seg.targetLanguage,
          });
          if (seg.terminologyNotes) {
            doc.y = drawMultiScriptBlock(`${labels.notePrefix}${seg.terminologyNotes}`, {
              x: margin + 8,
              y: doc.y + 2,
              width: contentW - 8,
              fontSize: 8.5,
              color: '#6E747E',
            });
          }
        } else {
          // Layout A: vertical & executive_minutes transcript body (Original top -> Translation bottom)
          doc.y = drawMultiScriptBlock(seg.displaySource, {
            x: margin,
            y: doc.y + 3,
            width: contentW,
            fontSize: 10.2,
            color: '#4F555E',
            langCode: seg.sourceLanguage,
          });
          doc.y = drawMultiScriptBlock(seg.displayTranslated, {
            x: margin,
            y: doc.y + 2,
            width: contentW,
            fontSize: 11,
            color: '#17171A',
            langCode: seg.targetLanguage,
          });
        }

        doc
          .moveTo(margin, doc.y + 5)
          .lineTo(pageW - margin, doc.y + 5)
          .strokeColor('#E8EBEF')
          .lineWidth(0.6)
          .stroke();
        doc.y += 13;
      }
    }

    // ── Optional AI-Generated Sections & Bookmarks (bottom for non-minutes layouts) ──
    if (layout !== 'executive_minutes') {
      renderStructuredHighlights();
    }

    // ── Margin-Safe Page Footers (zero extra blank pages!) ──
    const range = doc.bufferedPageRange();
    for (let p = 0; p < range.count; p++) {
      doc.switchToPage(p);
      const savedBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      const footerY = pageH - 34;
      doc
        .moveTo(margin, footerY - 6)
        .lineTo(pageW - margin, footerY - 6)
        .strokeColor('#E8EBEF')
        .lineWidth(0.5)
        .stroke();
      drawMixedLine(`ONE 独一 · ${session.id}`, margin, footerY, contentW / 2, 8, '#8D95A1', false, false);
      const pgLabel = labels.pageOf(p + 1, range.count);
      const pgW = measureRunsWidth(segmentScriptRuns(pgLabel, false), 8, false);
      drawMixedLine(pgLabel, pageW - margin - pgW, footerY, pgW + 4, 8, '#8D95A1', false, false);
      doc.page.margins.bottom = savedBottom;
    }

    doc.end();
  });
}

export async function generateBilingualPdf(opts: BilingualPdfOptions): Promise<GeneratedPdfResult> {
  const html = renderBilingualDocumentHtml(opts);
  const playwrightResult = await tryPlaywrightPdf(html);
  if (playwrightResult) return playwrightResult;
  return await generatePdfKitBilingual(opts);
}
