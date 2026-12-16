/**
 * EARTH ONE — Book-Grade Precision Page Translation Engine
 *
 * Delivers scholarly/literary 1-to-1 paragraph-aligned translation for every book
 * (electronic chapters, EPUB sections, selectable PDFs, and scanned PDF pages)
 * backed by Gemini 4 (`gemini-4-hydrogen`) + persistent disk LRU cache.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { runUnifiedAiTurn } from '../ai/unifiedAiCore.ts';
import { normalizeChineseScript } from '../interpreter/chineseScript.ts';

export type TranslationTargetLang = 'zh' | 'en' | 'ar';

export interface TranslatedSegment {
  index: number;
  original: string;
  translation: string;
}

export interface TranslationGlossaryItem {
  term: string;
  translation: string;
  note?: string;
}

export interface PrecisionPageTranslationResult {
  success: true;
  cached: boolean;
  pageNumber?: number;
  targetLang: TranslationTargetLang;
  sourceLanguage: string;
  segments: TranslatedSegment[];
  glossary: TranslationGlossaryItem[];
  fullTranslation: string;
  modelLabel: string;
}

export interface PrecisionPageTranslationInput {
  bookId?: string;
  bookTitle?: string;
  author?: string;
  chapterTitle?: string;
  pageNumber?: number;
  targetLang?: string;
  paragraphs?: string[];
  text?: string;
  imageBase64?: string;
  imageMimeType?: string;
  subjectKey?: string;
}

interface CacheRecord {
  key: string;
  savedAt: number;
  result: Omit<PrecisionPageTranslationResult, 'cached'>;
}

const CACHE_FILE_PATH = path.resolve(process.cwd(), 'data', 'page_translations_cache.json');
const MAX_CACHE_ENTRIES = 600;
const memoryCache = new Map<string, CacheRecord>();
let cacheLoaded = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function ensureCacheLoaded(): void {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    if (!fs.existsSync(CACHE_FILE_PATH)) return;
    const raw = fs.readFileSync(CACHE_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item?.key && item?.result && Array.isArray(item.result.segments)) {
          memoryCache.set(String(item.key), item as CacheRecord);
        }
      }
    }
  } catch {
    // Ignore corrupt cache file; will overwrite cleanly on next save
  }
}

function scheduleCacheFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    try {
      fs.mkdirSync(path.dirname(CACHE_FILE_PATH), { recursive: true });
      const entries = Array.from(memoryCache.values())
        .sort((a, b) => b.savedAt - a.savedAt)
        .slice(0, MAX_CACHE_ENTRIES);
      fs.writeFileSync(CACHE_FILE_PATH, JSON.stringify(entries), 'utf8');
    } catch (err) {
      console.warn('[PrecisionTranslation] failed to persist cache:', err);
    }
  }, 1200);
}

function getCachedTranslation(key: string): PrecisionPageTranslationResult | null {
  ensureCacheLoaded();
  const hit = memoryCache.get(key);
  if (!hit) return null;
  // Refresh LRU recency
  hit.savedAt = Date.now();
  memoryCache.delete(key);
  memoryCache.set(key, hit);
  return { ...hit.result, cached: true };
}

function setCachedTranslation(key: string, result: Omit<PrecisionPageTranslationResult, 'cached'>): void {
  ensureCacheLoaded();
  memoryCache.delete(key);
  memoryCache.set(key, { key, savedAt: Date.now(), result });
  while (memoryCache.size > MAX_CACHE_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (!oldest) break;
    memoryCache.delete(oldest);
  }
  scheduleCacheFlush();
}

export function normalizeTargetLang(raw?: string): TranslationTargetLang {
  const v = String(raw || 'zh').toLowerCase().trim();
  if (v.startsWith('en')) return 'en';
  if (v.startsWith('ar')) return 'ar';
  return 'zh';
}

export function sanitizeTranslationProse(raw: string): string {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/^```[^\n]*\n?/, '').replace(/```$/, '').trim())
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*[-_*=]{3,}[ \t]*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function isGarbledPdfText(text: string): boolean {
  const clean = text.trim();
  if (clean.length < 16) return false;
  if (/(?:\(cid:\d+\)|\bcid:\d+\b)/i.test(clean)) return true;
  const compact = clean.replace(/\s+/g, '');
  if (!compact.length) return false;
  const digits = (compact.match(/[0-9\u0660-\u0669]/g) || []).length;
  const realLetters = (compact.match(/[\u0621-\u064A\u4E00-\u9FFFA-Za-z]/g) || []).length;
  return digits / compact.length >= 0.45 && realLetters / compact.length < 0.35;
}

function detectSourceLanguageHint(paragraphs: string[]): 'classical_zh' | 'zh' | 'ar' | 'en' | 'auto' {
  const sample = paragraphs.join('\n').slice(0, 1200);
  const arCount = (sample.match(/[\u0600-\u06FF]/g) || []).length;
  const zhCount = (sample.match(/[\u4e00-\u9fff]/g) || []).length;
  const latinCount = (sample.match(/[A-Za-z]/g) || []).length;

  if (arCount >= 18 && arCount >= zhCount && arCount >= latinCount * 0.6) return 'ar';
  if (zhCount >= 14 && zhCount >= latinCount * 0.5) {
    // Detect Classical Chinese (文言文) via classical particles & absence of modern 白话文 markers
    const classicalMarkers = (sample.match(/[之乎者也矣焉哉曰於吾汝其弗乃遂既盖夫惟故是以]/g) || []).length;
    const modernMarkers = (sample.match(/[的了着吗呢把被给让和但是因为所以如果已经正在我们你们他们]/g) || []).length;
    if (classicalMarkers >= 4 && classicalMarkers > modernMarkers * 1.1) {
      return 'classical_zh';
    }
    return 'zh';
  }
  if (latinCount >= 24) return 'en';
  return 'auto';
}

function splitParagraphsFromText(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const raw = normalized
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (raw.length > 1) return raw.slice(0, 28);
  const byLine = normalized
    .split('\n')
    .map((p) => p.trim())
    .filter(Boolean);
  if (byLine.length > 1 && byLine.length <= 24) return byLine;
  return [normalized];
}

function extractJsonObject(raw: string): any | null {
  const cleaned = String(raw || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

export async function runPrecisionPageTranslation(
  input: PrecisionPageTranslationInput
): Promise<PrecisionPageTranslationResult> {
  const targetLang = normalizeTargetLang(input.targetLang);
  const hasImage = typeof input.imageBase64 === 'string' && input.imageBase64.length > 200;

  let paragraphs: string[] = [];
  if (Array.isArray(input.paragraphs) && input.paragraphs.length > 0) {
    paragraphs = input.paragraphs
      .map((p) => String(p || '').trim())
      .filter(Boolean)
      .slice(0, 28);
  } else if (typeof input.text === 'string' && input.text.trim()) {
    paragraphs = splitParagraphsFromText(input.text.trim().slice(0, 6500));
  }

  if (!hasImage && paragraphs.length === 0) {
    throw new Error('缺少需要精确翻译的书页正文或书页图像。');
  }

  // Reject garbled numeric-only CID dumps when no page image is supplied
  if (!hasImage && isGarbledPdfText(paragraphs.join('\n'))) {
    throw new Error('检测到该页 PDF 文本层为损坏的字体编码，请使用书页视觉精准翻译模式。');
  }

  // Build deterministic cache key
  const contentDigest = hasImage
    ? crypto
        .createHash('sha1')
        .update(input.imageBase64!.slice(0, 4096))
        .update(String(input.imageBase64!.length))
        .update(input.imageBase64!.slice(-2048))
        .digest('hex')
    : crypto.createHash('sha1').update(paragraphs.join('\n\u241E\n')).digest('hex');

  const cacheKey = crypto
    .createHash('sha1')
    .update(
      `v2|${String(input.bookId || input.bookTitle || 'book').slice(0, 80)}|p${input.pageNumber ?? ''}|${targetLang}|${hasImage ? 'img' : 'txt'}|${contentDigest}`
    )
    .digest('hex');

  const cached = getCachedTranslation(cacheKey);
  if (cached) {
    return cached;
  }

  const sourceHint = hasImage ? 'auto' : detectSourceLanguageHint(paragraphs);
  const targetLangDescription =
    targetLang === 'en'
      ? 'idiomatic, publication-grade Literary/Academic English'
      : targetLang === 'ar'
        ? 'eloquent, faithful Modern Standard Arabic (الفصحى السليمة)'
        : sourceHint === 'classical_zh'
          ? '精准、通达、忠实于原典义理的现代汉语白话精译（严守信达雅，切勿直搬原句敷衍，确保每一句文言皆译为准确流畅的现代汉语）'
          : '精准流畅、富有出版级书卷气的简体中文（严守信达雅，专业术语前后严格统一）';

  const systemInstruction = hasImage
    ? [
        'You are a Chief Scholarly Book Translator & Proofreader (精通汉语、古汉语、阿拉伯语古典/现代典籍与英语出版翻译).',
        `Task: Read the attached book page image carefully in exact reading order (preserving RTL for Arabic or LTR/vertical for CJK/English), transcribe every visible paragraph verbatim, and produce a publication-grade faithful translation into ${targetLangDescription}.`,
        'Strict accuracy rules:',
        '1. Transcribe ALL readable headings, body paragraphs, verse, and footnotes in exact page order. Never output garbled numbers, page-header noise, or placeholder ellipses.',
        '2. Translate every single sentence with publishing-grade "信达雅" authenticity: zero omissions, zero fabrications, zero stiff machine-translation calques ("翻译腔"). Restructure syntax naturally into idiomatic target-language literary prose while preserving the author\'s voice, emotional subtext, dialogue cadence, and exact cultural/historical terminology.',
        '3. Output plain publication prose ONLY — never include markdown syntax (**, ##, ```, bullet dashes) or conversational commentary.',
        '4. Return STRICT valid JSON matching this exact schema:',
        '{"sourceLanguage":"zh|classical_zh|ar|en|other","segments":[{"index":0,"original":"exact transcribed paragraph","translation":"exact faithful translation"}],"glossary":[{"term":"key original term","translation":"exact translation","note":"concise scholarly note (<=28 chars)"}]}',
      ].join('\n')
    : [
        'You are a Chief Scholarly Book Translator & Proofreader (精通汉语、古汉语、阿拉伯语古典/现代典籍与英语出版翻译).',
        `Task: Translate every numbered paragraph below into ${targetLangDescription} with 100% 1-to-1 paragraph alignment.`,
        'Strict accuracy rules:',
        `1. You MUST return EXACTLY ${paragraphs.length} items in "segments", preserving the exact "index" (0 to ${paragraphs.length - 1}) so each translated paragraph maps 1-to-1 to its source paragraph.`,
        '2. Never skip, merge, summarize, or invent sentences. Every clause, quotation, proper noun, date, and emotional nuance must be rendered with publishing-grade "信达雅" authenticity — strictly forbid mechanical literal calques ("翻译腔"); craft natural, living, idiomatic target prose that reads as if originally authored by a master writer in the target language.',
        sourceHint === 'classical_zh' && targetLang === 'zh'
          ? '3. The source text is Classical Chinese (文言文). Translate every paragraph into crystal-clear, accurate Modern Chinese (现代汉语精译), preserving philosophical/historical nuance and poetic cadence.'
          : sourceHint === 'zh' && targetLang === 'zh'
            ? '3. If a paragraph is Classical/archaic Chinese, translate it into accurate Modern Chinese; if it is already Modern Chinese, provide a precise, clarified literary rendering or faithful annotation without omitting meaning.'
            : '3. Keep technical, philosophical, historical, and literary terms consistent across all paragraphs on this page.',
        '4. Output clean publication prose ONLY — NO markdown symbols (**, ##, ```), NO translator preamble.',
        '5. Optionally include up to 4 truly important terms in "glossary" (proper nouns, classical allusions, domain terms).',
        '6. Return STRICT valid JSON matching:',
        '{"sourceLanguage":"zh|classical_zh|ar|en|other","segments":[{"index":0,"translation":"exact translation of paragraph 0"}],"glossary":[{"term":"term","translation":"rendering","note":"brief note"}]}',
      ].join('\n');

  const metaHeader = [
    input.bookTitle ? `Book Title: ${String(input.bookTitle).slice(0, 140)}` : '',
    input.author ? `Author: ${String(input.author).slice(0, 100)}` : '',
    input.chapterTitle ? `Chapter: ${String(input.chapterTitle).slice(0, 120)}` : '',
    input.pageNumber ? `Page: ${Number(input.pageNumber)}` : '',
    `Target Language: ${targetLang}`,
  ]
    .filter(Boolean)
    .join(' | ');

  const prompt = hasImage
    ? `${metaHeader}\n\nPlease transcribe and translate every visible paragraph on this book page with strict publication accuracy.`
    : `${metaHeader}\n\nSource Paragraphs (JSON array, ${paragraphs.length} items — translate ALL ${paragraphs.length} items 1-to-1):\n${JSON.stringify(
        paragraphs.map((text, index) => ({ index, text }))
      )}`;

  const aiRes = await runUnifiedAiTurn({
    prompt,
    systemInstruction,
    imageBase64: hasImage ? input.imageBase64 : undefined,
    imageMimeType: input.imageMimeType,
    maxTokens: 4800,
    speed: 'deep',
    mode: 'library-deep',
    responseMimeType: 'application/json',
    subjectKey: input.subjectKey || 'library:precision-translate',
  });

  if (!aiRes.success || !aiRes.content.trim()) {
    throw new Error(aiRes.errorMessage || '精确翻译服务暂时不可用，请稍后重试。');
  }

  const parsed = extractJsonObject(aiRes.content);
  let segments: TranslatedSegment[] = [];
  let glossary: TranslationGlossaryItem[] = [];
  let sourceLanguage = String(parsed?.sourceLanguage || sourceHint || 'auto').slice(0, 24);

  if (parsed && Array.isArray(parsed.segments) && parsed.segments.length > 0) {
    if (hasImage) {
      segments = parsed.segments
        .map((seg: any, idx: number) => ({
          index: typeof seg?.index === 'number' ? seg.index : idx,
          original: sanitizeTranslationProse(String(seg?.original || '')),
          translation: sanitizeTranslationProse(String(seg?.translation || '')),
        }))
        .filter((s: TranslatedSegment) => s.translation.length > 0 || s.original.length > 0);
    } else {
      // Enforce strict 1-to-1 index alignment with input paragraphs
      const byIndex = new Map<number, string>();
      parsed.segments.forEach((seg: any, arrIdx: number) => {
        const idx = typeof seg?.index === 'number' && seg.index >= 0 && seg.index < paragraphs.length
          ? seg.index
          : arrIdx;
        const tr = sanitizeTranslationProse(String(seg?.translation || ''));
        if (tr) byIndex.set(idx, tr);
      });
      segments = paragraphs.map((orig, idx) => ({
        index: idx,
        original: orig,
        translation: byIndex.get(idx) || '',
      }));
      // Drop fallback if somehow all translations came back empty
      if (segments.every((s) => !s.translation)) {
        segments = [];
      }
    }

    if (Array.isArray(parsed.glossary)) {
      glossary = parsed.glossary
        .slice(0, 6)
        .map((g: any) => ({
          term: sanitizeTranslationProse(String(g?.term || '')).slice(0, 60),
          translation: sanitizeTranslationProse(String(g?.translation || '')).slice(0, 80),
          note: g?.note ? sanitizeTranslationProse(String(g.note)).slice(0, 90) : undefined,
        }))
        .filter((g: TranslationGlossaryItem) => g.term && g.translation);
    }
  }

  // Graceful fallback if model returned plain paragraphs instead of JSON
  if (segments.length === 0) {
    const cleanFallback = sanitizeTranslationProse(aiRes.content);
    const parts = splitParagraphsFromText(cleanFallback);
    if (!hasImage && paragraphs.length > 0) {
      segments = paragraphs.map((orig, idx) => ({
        index: idx,
        original: orig,
        translation: parts[idx] || (idx === 0 ? cleanFallback : ''),
      }));
    } else {
      segments = parts.map((tr, idx) => ({
        index: idx,
        original: '',
        translation: tr,
      }));
    }
  }

  if (targetLang === 'zh') {
    segments = segments.map((s) => ({
      ...s,
      translation: s.translation ? normalizeChineseScript(s.translation) : '',
    }));
    glossary = glossary.map((g) => ({
      ...g,
      translation: g.translation ? normalizeChineseScript(g.translation) : '',
      note: g.note ? normalizeChineseScript(g.note) : undefined,
    }));
  }

  const fullTranslation = segments
    .map((s) => s.translation)
    .filter(Boolean)
    .join('\n\n');

  const resultPayload: Omit<PrecisionPageTranslationResult, 'cached'> = {
    success: true,
    pageNumber: typeof input.pageNumber === 'number' ? input.pageNumber : undefined,
    targetLang,
    sourceLanguage,
    segments,
    glossary,
    fullTranslation,
    modelLabel: aiRes.modelLabel || 'gemini-4-hydrogen',
  };

  if (fullTranslation.trim()) {
    setCachedTranslation(cacheKey, resultPayload);
  }

  return {
    ...resultPayload,
    cached: false,
  };
}
