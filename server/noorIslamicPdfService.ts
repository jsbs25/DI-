import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import type { store as appStore } from './store.ts';
import type { Book, User } from '../src/types/index.ts';
import { oneAiRouter } from './oneAi/router.ts';
import { aiGateway } from './aiGateway.ts';
import { getGeminiClient } from './geminiClient.ts';
import { runLibraryAiRace, runLibraryAiStreamRace, runUnifiedAiTurn } from './ai/unifiedAiCore.ts';
import { createConfidentialityStreamGuard, filterConfidentialityLeak } from './ai/confidentialityLock.ts';
import { buildLibraryAiCacheKey, libraryAiResponseCache } from './libraryAiCache.ts';
import {
  lookupAuthoritativeDictionary,
  lookupBatchWordsFast,
  lookupContextMeaningFast,
  streamFastSentenceTranslation,
  type AuthoritativeDictionaryEntry,
} from './dictionaryService.ts';
import {
  refineOcrTextStage2,
  runFastVisionOcrStage1,
  streamFastVisionOcrStage1,
} from './library/fastDualStageOcr.ts';
import { sanitizeImportedBookText, sanitizeImportedChapterTitle } from '../src/utils/bookTextCleaner.ts';
import {
  AI_LOOKUP_EXCEEDED_MESSAGE,
  checkAiLookupLimit,
  checkUserQuota,
  recordAiLookup,
  resolveUserTier,
} from './oneAi/quotaAndSecurity.ts';
import { isBossUser } from './store.ts';
import {
  enrichBooksWithRealCovers,
  getTodayDateKey,
  loadAnyDailyLibraryCatalogFromDisk,
  loadDailyLibraryCatalogFromDisk,
  refreshDailyLibraryCatalog,
  resolveBestArchivePdfFile,
  resolveRealBookCoverUrl,
} from './dailyLibraryCurator.ts';
import {
  ARCHIVE_FORMAL_BOOK_EXCLUSION,
  cleanFormalBookTitle,
  isFormalArchivePdfFile,
  isFormalPublishedBook,
} from './library/formalBookFilter.ts';
import {
  isGarbledPdfText,
  runPrecisionPageTranslation,
} from './library/precisionTranslationService.ts';
import { renderServerPdfPageImage } from './library/serverPdfPageRenderer.ts';
import { remoteContainerConfig } from './agentWorkspace/remoteContainerRunner.ts';
import { saveWord } from './languageIntel/vocabulary.ts';
import { recordReadingEvent } from './learningLoop/db.ts';
import { detectWordStudyLang } from './learningLoop/index.ts';
import { ocrPageViaTesseract, tesseractGatePasses, tesseractOcrEnabled } from './ai/tesseractOcr.ts';
import { ownerScopedBookId } from '../src/utils/libraryBookIdentity.ts';
import { runLibraryFactCheck } from './libraryFactCheck.ts';
import { normalizeChineseScript } from './interpreter/chineseScript.ts';

type DataStore = typeof appStore;

const ISLAMHOUSE_API_BASE = 'https://api3.islamhouse.com/v3/paV29H2gm56kvLPy/main';
const PDF_VAULT_DIR = path.resolve(process.cwd(), 'data', 'pdfs');
const EPUB_VAULT_DIR = path.resolve(process.cwd(), 'data', 'epubs');
const VOCAB_STORE_PATH = path.resolve(process.cwd(), 'data', 'vocabulary_bank.json');
const SESSION_SUMMARIES_PATH = path.resolve(process.cwd(), 'data', 'reading_session_summaries.json');

// Fast in-memory LRU cache for scanned-page Vision OCR so revisited pages respond in <5ms
const OCR_CACHE_MAX = 180;
const ocrPageCache = new Map<string, string>();
function getOcrCache(key: string): string | null {
  const hit = ocrPageCache.get(key);
  if (!hit) return null;
  ocrPageCache.delete(key);
  ocrPageCache.set(key, hit);
  return hit;
}
function setOcrCache(key: string, text: string): void {
  if (ocrPageCache.size >= OCR_CACHE_MAX) {
    const oldest = ocrPageCache.keys().next().value;
    if (oldest) ocrPageCache.delete(oldest);
  }
  ocrPageCache.set(key, text);
}

// Persistent per-page OCR cache (Library 2.0): keyed by source-file SHA-256 +
// page number, stored under server_data/ocr-cache/<fileHash>/<page>.json so an
// interrupted conversion resumes from the last finished page instead of
// re-OCRing the whole book after a restart. Writes are atomic (tmp+rename).
// Only the most recent 50 books are kept (oldest directory pruned on write).
const OCR_DISK_CACHE_DIR = path.resolve(
  process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'),
  'ocr-cache'
);
const OCR_DISK_CACHE_MAX_BOOKS = 50;
function sanitizeCacheSegment(value: unknown): string {
  return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
}
function getOcrDiskCache(fileHash: unknown, pageNumber: unknown): string | null {
  const fh = sanitizeCacheSegment(fileHash);
  const pn = Number(pageNumber) || 0;
  if (!fh || pn < 1) return null;
  try {
    const raw = fs.readFileSync(path.join(OCR_DISK_CACHE_DIR, fh, `${pn}.json`), 'utf-8');
    const parsed = JSON.parse(raw);
    return typeof parsed?.text === 'string' && parsed.text.trim() ? parsed.text : null;
  } catch {
    return null;
  }
}
function setOcrDiskCache(fileHash: unknown, pageNumber: unknown, text: string, model?: string): void {
  const fh = sanitizeCacheSegment(fileHash);
  const pn = Number(pageNumber) || 0;
  if (!fh || pn < 1 || !text.trim()) return;
  try {
    const dir = path.join(OCR_DISK_CACHE_DIR, fh);
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `${pn}.json`);
    const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify({ text, model: model || '', ts: Date.now() }), 'utf-8');
    fs.renameSync(tmp, target);
    // Prune oldest book directories beyond the cap.
    const entries = fs.readdirSync(OCR_DISK_CACHE_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => ({ name: e.name, mtime: fs.statSync(path.join(OCR_DISK_CACHE_DIR, e.name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const extra of entries.slice(OCR_DISK_CACHE_MAX_BOOKS)) {
      fs.rmSync(path.join(OCR_DISK_CACHE_DIR, extra.name), { recursive: true, force: true });
    }
  } catch {
    // Disk cache is an optimization; never fail OCR because of it.
  }
}

// ---- Tesseract 先行 + 整本预识别（2026-12-01 Boss 拍板「现在就接上」）----
// 阿语扫描页先走 VPS 原生 Tesseract（零额度、实测 CER 1.6%/2.3s CPU），
// 置信度闸门达标直接采用并落磁盘缓存；不达标/失败如实回落视觉模型老链。
// 整本预识别：某本书第一次 Tesseract 识别成功后，后台逐页预识别全书进
// 磁盘缓存（856 页约半小时单核），之后翻页全命中缓存毫秒出字；
// 交互式识别进行时预识别自动让路（interactiveOcrInFlight 计数），
// 低置信页不写缓存、留待用户翻到时走视觉模型。进度写
// server_data/ocr-cache/<cacheId>/preocr-progress.json。
let interactiveOcrInFlight = 0;
const preOcrRunningBooks = new Set<string>();
const preOcrPriorityPages = new Map<string, number[]>();
const ocrInFlight = new Map<string, Promise<string | null>>();
const PRE_OCR_MAX_PAGES = 3000;

function resolveTesseractLang(lang: unknown): 'ara' | 'eng' | 'ara+eng' | null {
  const l = String(lang || '').toLowerCase().trim();
  if (l.startsWith('ar')) return 'ara';
  if (l.startsWith('en')) return 'eng';
  if (!l || l === 'auto') return 'ara+eng';
  return null;
}

/**
 * 强力 OCR 文本后处理清洗：
 * 去掉模型偶尔输出的 ``` 包裹或寒暄前缀、清除不可见控制字符、合并多余空行、
 * 修复阿语扫描页常见的断行 tatweel 填充与错位空格，同时保留 ## / ### 标题与自然段落。
 */
function cleanOcrPageText(raw: string, lang?: string): string {
  let text = String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
    .trim();
  text = text.replace(/^```(?:markdown|md|text)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();
  // Strip accidental 1-line model preamble if followed by blank line
  text = text.replace(/^(?:here is the (?:extracted |ocr )?text|以下是识别(?:出)?的文字)[:：]?\s*\n+/i, '');
  // Normalize excessive tatweel elongation (e.g. ـــــ) in Arabic scans
  if (String(lang || '').toLowerCase().startsWith('ar') || /[\u0600-\u06FF]/.test(text)) {
    text = text.replace(/ـ{3,}/g, '');
  }
  const lines = text.split('\n').map((line) => line.replace(/[ \t]{2,}/g, ' ').trimEnd());
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function writePreOcrProgress(cacheId: string, payload: Record<string, unknown>): void {
  try {
    const dir = path.join(OCR_DISK_CACHE_DIR, cacheId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'preocr-progress.json'),
      JSON.stringify({ ...payload, updatedAt: new Date().toISOString() }),
      'utf-8'
    );
  } catch {
    // Progress file is best-effort only.
  }
}

/**
 * 智能「以当前页为中心」预识别：
 * 翻到第 N 页时，立刻将 N+1, N+2, N+3, N+4 塞入最高优先级队列，
 * 让用户翻下一页几乎 0ms 瞬出文字，再在空闲时补完其余未缓存页面。
 */
function enqueuePriorityPreOcrPages(cacheId: string, currentPage: number): void {
  if (!cacheId || !Number.isFinite(currentPage) || currentPage < 1) return;
  const base = Math.trunc(currentPage);
  const nextPages = [base + 1, base + 2, base + 3, base + 4].filter(
    (p) => p <= PRE_OCR_MAX_PAGES && !getOcrDiskCache(cacheId, p)
  );
  if (nextPages.length === 0) return;
  const existing = preOcrPriorityPages.get(cacheId) || [];
  const merged = Array.from(new Set([...nextPages, ...existing])).slice(0, 12);
  preOcrPriorityPages.set(cacheId, merged);
}

function schedulePreOcrBook(
  cacheId: string,
  localPath: string,
  currentPage = 1,
  tessLang: 'ara' | 'eng' | 'ara+eng' = 'ara'
): void {
  if (!cacheId || !localPath) return;
  enqueuePriorityPreOcrPages(cacheId, currentPage);
  if (preOcrRunningBooks.has(cacheId)) return;
  if (!tesseractOcrEnabled()) return;
  const cfgCheck = remoteContainerConfig();
  if (!cfgCheck.configured) return;

  let bookAlreadyFinished = false;
  try {
    const prev = JSON.parse(
      fs.readFileSync(path.join(OCR_DISK_CACHE_DIR, cacheId, 'preocr-progress.json'), 'utf-8')
    );
    bookAlreadyFinished = Boolean(prev?.finished);
  } catch {}
  if (bookAlreadyFinished && (preOcrPriorityPages.get(cacheId)?.length || 0) === 0) return;

  preOcrRunningBooks.add(cacheId);
  void (async () => {
    let done = 0;
    let skipped = 0;
    let failed = 0;
    let nullStreak = 0;
    let failStreak = 0;
    const ocrOnePage = async (page: number): Promise<'cached' | 'done' | 'empty' | 'fail'> => {
      if (getOcrDiskCache(cacheId, page)) return 'cached';
      while (interactiveOcrInFlight > 0) {
        await new Promise((r) => setTimeout(r, 350));
      }
      const rendered = await renderServerPdfPageImage(localPath, page, { maxEdge: 1100 });
      if (!rendered?.dataUrl) return 'empty';
      const cfg = remoteContainerConfig();
      const r = cfg.configured
        ? await ocrPageViaTesseract({
            imageBase64: rendered.dataUrl,
            lang: tessLang,
            vpsAgentUrl: cfg.url,
            secret: cfg.secret,
            timeoutMs: 14_000,
          })
        : null;
      if (r && tesseractGatePasses(r)) {
        const cleaned = cleanOcrPageText(r.text, tessLang);
        if (cleaned) {
          setOcrDiskCache(cacheId, page, cleaned, `tesseract-${tessLang}`);
          return 'done';
        }
      }
      return 'fail';
    };

    try {
      let sweepPage = Math.max(1, Math.trunc(currentPage) + 1);
      let wrapped = false;
      for (let step = 0; step < PRE_OCR_MAX_PAGES; step += 1) {
        const prioQueue = preOcrPriorityPages.get(cacheId);
        let targetPage: number;
        if (prioQueue && prioQueue.length > 0) {
          targetPage = prioQueue.shift()!;
        } else {
          if (bookAlreadyFinished) break;
          targetPage = sweepPage;
          sweepPage += 1;
          if (sweepPage > PRE_OCR_MAX_PAGES) break;
        }

        const outcome = await ocrOnePage(targetPage);
        if (outcome === 'cached') {
          skipped += 1;
          nullStreak = 0;
          continue;
        }
        if (outcome === 'empty') {
          nullStreak += 1;
          if (nullStreak >= 2) {
            if (!wrapped && currentPage > 1) {
              wrapped = true;
              sweepPage = 1;
              nullStreak = 0;
              continue;
            }
            break;
          }
          continue;
        }
        nullStreak = 0;
        if (outcome === 'done') {
          done += 1;
          failStreak = 0;
        } else {
          failed += 1;
          failStreak += 1;
          if (failStreak >= 6) break;
        }
        writePreOcrProgress(cacheId, { done, skipped, failed, lastPage: targetPage, finished: false });
        await new Promise((r) => setTimeout(r, 180));
      }
      if (!bookAlreadyFinished) {
        writePreOcrProgress(cacheId, { done, skipped, failed, finished: true });
      }
    } catch {
      writePreOcrProgress(cacheId, { done, skipped, failed, finished: true, error: true });
    } finally {
      preOcrRunningBooks.delete(cacheId);
    }
  })();
}

export interface SavedReadingSessionSummary {
  id: string;
  userId: string;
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
  summary: string;
  createdAt: string;
}

function readSessionSummaries(): SavedReadingSessionSummary[] {
  try {
    if (!fs.existsSync(SESSION_SUMMARIES_PATH)) return [];
    const raw = fs.readFileSync(SESSION_SUMMARIES_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeSessionSummaries(items: SavedReadingSessionSummary[]): void {
  try {
    fs.mkdirSync(path.dirname(SESSION_SUMMARIES_PATH), { recursive: true });
    fs.writeFileSync(SESSION_SUMMARIES_PATH, JSON.stringify(items.slice(0, 600), null, 2), 'utf8');
  } catch (err) {
    console.warn('[SessionSummaries] write failed:', err);
  }
}

export interface SavedVocabItem {
  id: string;
  userId: string;
  word: string;
  lemma?: string;
  reading?: string;
  partOfSpeech?: string;
  root?: string;
  meaning: string;
  usage?: string;
  contextSentence?: string;
  example?: string;
  bookId?: string;
  bookTitle?: string;
  createdAt: string;
}

function readVocabBank(): SavedVocabItem[] {
  try {
    if (!fs.existsSync(VOCAB_STORE_PATH)) return [];
    const raw = fs.readFileSync(VOCAB_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeVocabBank(items: SavedVocabItem[]): void {
  try {
    fs.mkdirSync(path.dirname(VOCAB_STORE_PATH), { recursive: true });
    fs.writeFileSync(VOCAB_STORE_PATH, JSON.stringify(items.slice(0, 4000), null, 2), 'utf8');
  } catch (err) {
    console.warn('[VocabBank] write failed:', err);
  }
}

export type IslamicContentCategory =
  | 'books'
  | 'quran'
  | 'audios'
  | 'videos'
  | 'articles'
  | 'khotab'
  | 'fatwa'
  | 'showall';

export interface IslamicAttachmentItem {
  type: string; // PDF | DOCX | MP3 | MP4 | EPUB | TXT | MD
  url: string;
  streamUrl: string;
  downloadUrl: string;
  size?: string;
  description?: string;
}

export interface IslamicPdfBookItem {
  id: string;
  title: string;
  author: string;
  description: string;
  fullText?: string;
  language: 'ar' | 'zh' | 'en';
  contentType: Exclude<IslamicContentCategory, 'showall'>;
  source: 'islamhouse' | 'archive' | 'openlibrary' | 'gutenberg' | 'local_vault' | 'noor_link' | 'shamela' | 'waqfeya' | 'dorar' | 'standardebooks' | 'oapen' | 'doab' | 'wikisource' | 'nlc' | 'zlib' | 'arxiv' | 'crossref';

  sourceName: string;
  /** Primary PDF URL if available */
  pdfUrl?: string;
  streamUrl?: string;
  downloadUrl?: string;
  /** Optional plain-text / Gutenberg URL for direct full-text download into Bookshelf */
  textUrl?: string;
  /** All attachments (PDF, DOCX, EPUB, etc.) */
  attachments: IslamicAttachmentItem[];
  sourcePageUrl: string;
  fileSize?: string;
  coverImage?: string;
  year?: string;
  savedBookId?: string;
  onShelf?: boolean;
}

const ALLOWED_PDF_HOST_SUFFIXES = [
  'islamhouse.com',
  'archive.org',
  'arxiv.org',
  'waqfeya.net',
  'waqfeya.com',
  'shamela.ws',
  'dorar.net',
  'noor-book.com',
  'cdn.jsdelivr.net',
  'api.alquran.cloud',
  'quranenc.com',
  'hadeethenc.com',
  'hindawi.org',
  'raw.githubusercontent.com',
  'gutenberg.org',
  'wikimedia.org',
  'openlibrary.org',
  'standardebooks.org',
  'oapen.org',
  'doabooks.org',
  'wikisource.org',
  'nlc.cn',
  'z-lib.sk',
  'z-library.sk',
  'singlelogin.re',
  '1lib.sk',
];

export function isAllowedPdfRemoteUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^169\.254\./.test(host)
    ) {
      return false;
    }
    return ALLOWED_PDF_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}

function guessExtension(rawUrl: string, explicitExt?: string): string {
  if (explicitExt && /^[a-z0-9]{2,6}$/i.test(explicitExt)) return explicitExt.toLowerCase();
  try {
    const parsed = new URL(rawUrl);
    const waqfeyaDl = parsed.searchParams.get('dl');
    if (waqfeyaDl && /^[a-z0-9]{2,6}$/i.test(waqfeyaDl)) return waqfeyaDl.toLowerCase();
    const pathname = parsed.pathname;
    const m = pathname.match(/\.([a-z0-9]{2,6})$/i);
    if (m?.[1]) return m[1].toLowerCase();
  } catch {}
  return 'pdf';
}

function mimeTypeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case 'pdf':
      return 'application/pdf';
    case 'mp3':
      return 'audio/mpeg';
    case 'mp4':
      return 'video/mp4';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'doc':
      return 'application/msword';
    case 'epub':
      return 'application/epub+zip';
    case 'md':
    case 'markdown':
      return 'text/markdown; charset=utf-8';
    case 'txt':
      return 'text/plain; charset=utf-8';
    default:
      return 'application/octet-stream';
  }
}

function buildStreamUrl(rawUrl: string, title: string, download = false, ext = 'pdf'): string {
  if (rawUrl.startsWith('/api/library/local-pdfs/')) {
    return download ? `${rawUrl}?download=1&filename=${encodeURIComponent(title)}` : rawUrl;
  }
  const params = new URLSearchParams({ url: rawUrl, ext });
  if (title) params.set('filename', title.slice(0, 80));
  if (download) params.set('download', '1');
  return `/api/library/pdf-stream?${params.toString()}`;
}

function sanitizeFilename(raw: string, ext = 'pdf'): string {
  const safeExt = /^[a-z0-9]{2,6}$/i.test(ext) ? ext.toLowerCase() : 'pdf';
  const cleaned = raw
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 72)
    .trim();
  const base = cleaned || 'islamic_resource';
  return base.toLowerCase().endsWith(`.${safeExt}`) ? base : `${base}.${safeExt}`;
}

function buildContentDisposition(rawFilename: string, wantsDownload: boolean, ext = 'pdf'): string {
  const utf8Name = sanitizeFilename(rawFilename, ext);
  const safeExt = /^[a-z0-9]{2,6}$/i.test(ext) ? ext.toLowerCase() : 'pdf';
  const asciiBase = utf8Name
    .replace(new RegExp(`\\.${safeExt}$`, 'i'), '')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/["\\;]/g, '')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const asciiFallback = `${asciiBase || 'islamic_resource'}.${safeExt}`;
  return `${wantsDownload ? 'attachment' : 'inline'}; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(utf8Name)}`;
}

function normalizeContentType(raw?: string): IslamicContentCategory {
  const v = String(raw || 'books').toLowerCase().trim();
  if (['books', 'quran', 'audios', 'videos', 'articles', 'khotab', 'fatwa', 'showall'].includes(v)) {
    return v as IslamicContentCategory;
  }
  return 'books';
}

function mapIslamHouseItemType(rawType: string | undefined, fallback: IslamicContentCategory): Exclude<IslamicContentCategory, 'showall'> {
  const t = String(rawType || '').toLowerCase();
  if (t.includes('book')) return 'books';
  if (t.includes('quran')) return 'quran';
  if (t.includes('audio')) return 'audios';
  if (t.includes('video')) return 'videos';
  if (t.includes('article')) return 'articles';
  if (t.includes('khotb') || t.includes('khotab')) return 'khotab';
  if (t.includes('fatwa')) return 'fatwa';
  return fallback === 'showall' ? 'books' : fallback;
}

const islamHouseCache = new Map<string, { expiresAt: number; totalItems: number; items: IslamicPdfBookItem[] }>();
const ISLAM_HOUSE_CACHE_MAX = 200;
// 审查第 5 批④：缓存条数上限（超限淘汰最旧条目，Map 按插入序）
function setBoundedCache<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (!map.has(key) && map.size >= maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}


async function fetchIslamHousePage(
  category: IslamicContentCategory,
  lang: 'ar' | 'zh' | 'en',
  page = 1,
  limit = 20
): Promise<{ items: IslamicPdfBookItem[]; totalItems: number }> {
  const safePage = Math.max(1, Math.min(200, Math.floor(page)));
  const safeLimit = Math.max(5, Math.min(40, Math.floor(limit)));
  const cacheKey = `${category}:${lang}:${safePage}:${safeLimit}`;
  const cached = islamHouseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { items: cached.items, totalItems: cached.totalItems };
  }

  const url = `${ISLAMHOUSE_API_BASE}/${category}/${lang}/${lang}/${safePage}/${safeLimit}/json`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'EarthOne-Library/1.0 (+https://earthone.world)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`IslamHouse API returned ${res.status}`);
  }
  const data: any = await res.json();
  const rows = Array.isArray(data?.data) ? data.data : [];
  const totalItems = Number(data?.links?.total_items || rows.length);

  const items: IslamicPdfBookItem[] = [];
  for (const row of rows) {
    const title = String(row.title || '').trim() || 'مورد رقمي';
    const contentType = mapIslamHouseItemType(row.type, category);
    const rawAttachments = Array.isArray(row?.attachments) ? row.attachments : [];

    const attachments: IslamicAttachmentItem[] = rawAttachments
      .filter((a: any) => typeof a?.url === 'string' && a.url.startsWith('http'))
      .slice(0, 120)
      .map((a: any) => {
        const extType = String(a.extension_type || guessExtension(a.url)).toUpperCase();
        const ext = extType.toLowerCase();
        const attUrl = String(a.url).trim();
        const attLabel = String(a.description || title).trim();
        return {
          type: extType,
          url: attUrl,
          streamUrl: buildStreamUrl(attUrl, attLabel, false, ext),
          downloadUrl: buildStreamUrl(attUrl, attLabel, true, ext),
          size: typeof a.size === 'string' ? a.size : undefined,
          description: typeof a.description === 'string' && a.description.trim() ? a.description.trim() : undefined,
        };
      });

    const desc = String(row.description || '').trim();
    const fullText = String(row.full_description || '').trim();
    if (category === 'books' && attachments.length === 0 && !fullText) continue;

    const pdfAtt = attachments.find((a) => a.type === 'PDF');
    const primaryAtt = pdfAtt || attachments[0];
    const authors = Array.isArray(row.prepared_by)
      ? row.prepared_by
          .map((p: any) => String(p?.title || '').trim())
          .filter(Boolean)
          .join(' · ')
      : '';

    const id = `ih_${contentType}_${lang}_${row.id || crypto.createHash('md5').update(title).digest('hex').slice(0, 8)}`;
    const sourceLabelMap: Record<Exclude<IslamicContentCategory, 'showall'>, string> = {
      books: lang === 'zh' ? 'IslamHouse 多语种文献总库' : 'مكتبة الكتب متعددة اللغات · PDF',
      quran: lang === 'zh' ? '古典韵文有声库' : 'التسجيلات التراثية',
      audios: lang === 'zh' ? '多语种学术音频库' : 'الصوتيات العلمية',
      videos: lang === 'zh' ? '人文讲堂影像库' : 'المرئيات الثقافية',
      articles: lang === 'zh' ? '人文研究精选文库' : 'المقالات البحثية',
      khotab: lang === 'zh' ? '古典演说辞集' : 'نصوص الخطابة',
      fatwa: lang === 'zh' ? '古典文献问答辑要' : 'مسائل التراث والفكر',
    };

    items.push({
      id,
      title,
      author: authors || (lang === 'zh' ? '多语文献编研组' : lang === 'en' ? 'Archival Scholars' : 'مؤلفون وباحثون'),
      description: desc.slice(0, 280),
      fullText: fullText || undefined,
      language: lang,
      contentType,
      source: 'islamhouse',
      sourceName: sourceLabelMap[contentType],
      pdfUrl: pdfAtt?.url,
      streamUrl: primaryAtt?.streamUrl,
      downloadUrl: primaryAtt?.downloadUrl,
      attachments,
      sourcePageUrl: `https://islamhouse.com/${lang}/${contentType}/${row.id || ''}`,
      fileSize: primaryAtt?.size,
      coverImage: '/assets/library/cover-arabian-nights.webp',
    });
  }

  setBoundedCache(islamHouseCache, cacheKey, {
    expiresAt: Date.now() + 10 * 60 * 1000,
    totalItems,
    items,
  }, ISLAM_HOUSE_CACHE_MAX);

  return { items, totalItems };
}

/**
 * Federated Internet Archive Global Books PDF search (Arabic, Islamic, and worldwide open PDFs).
 * Resolves exact real .pdf filenames from /metadata/{id}/files.
 */
async function searchArchiveGlobalPdfBooks(query: string, limit = 8): Promise<IslamicPdfBookItem[]> {
  const q = query.trim();
  if (!q) return [];
  try {
    const encodedQ = encodeURIComponent(`(${q}) AND mediatype:texts AND format:"Text PDF" AND ${ARCHIVE_FORMAL_BOOK_EXCLUSION}`);
    const searchUrl = `https://archive.org/advancedsearch.php?q=${encodedQ}&fl[]=identifier,title,creator,description,year,language,subject,collection&rows=${Math.min(16, limit * 2)}&output=json`;
    const res = await fetch(searchUrl, {
      headers: { 'User-Agent': 'EarthOne-Library/1.0 (+https://earthone.world)' },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return [];
    const json: any = await res.json();
    const rawDocs: any[] = Array.isArray(json?.response?.docs) ? json.response.docs : [];
    const docs = rawDocs.filter((doc) =>
      isFormalPublishedBook({
        title: Array.isArray(doc.title) ? String(doc.title[0] || '') : String(doc.title || ''),
        author: Array.isArray(doc.creator) ? String(doc.creator[0] || '') : String(doc.creator || ''),
        description: typeof doc.description === 'string' ? doc.description : '',
        subject: doc.subject,
        collection: doc.collection,
        source: 'archive',
      })
    );
    if (docs.length === 0) return [];

    const resolved = await Promise.all(
      docs.slice(0, 7).map(async (doc): Promise<IslamicPdfBookItem | null> => {
        const identifier = String(doc.identifier || '').trim();
        if (!identifier) return null;
        try {
          const metaRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(identifier)}/files`, {
            headers: { 'User-Agent': 'EarthOne-Library/1.0' },
            signal: AbortSignal.timeout(5500),
          });
          if (!metaRes.ok) return null;
          const meta: any = await metaRes.json();
          const files: any[] = Array.isArray(meta?.result) ? meta.result : [];
          const allPdfs = files.filter((f) => isFormalArchivePdfFile(f));
          if (allPdfs.length === 0) return null;

          const maxPdfSize = Math.max(...allPdfs.map((f) => Number(f.size || 0)));
          const contentPdfs = allPdfs.filter((f) => {
            if (maxPdfSize > 2.5 * 1024 * 1024 && Number(f.size || 0) < 1.4 * 1024 * 1024) return false;
            return true;
          });

          const candidates = contentPdfs.length > 0 ? contentPdfs : allPdfs;
          const nonDupText = candidates.filter((f) => !/_text\.pdf$/i.test(String(f.name || '')));
          const pool = nonDupText.length > 0 ? nonDupText : candidates;
          pool.sort((a, b) =>
            String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' })
          );

          const hasNumberedVolumes = pool.length > 1 && pool.some((f) => /^(0?1|vol|juz|part|p0?1)[_\-.\s]/i.test(String(f.name || '').split('/').pop() || ''));
          const pdfFile = hasNumberedVolumes
            ? pool[0]
            : [...pool].sort((a, b) => Number(b.size || 0) - Number(a.size || 0))[0];
          if (!pdfFile) return null;

          const pdfUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(pdfFile.name)}`;
          const rawTitle = Array.isArray(doc.title) ? String(doc.title[0] || identifier) : String(doc.title || identifier);
          const title = cleanFormalBookTitle(rawTitle) || rawTitle.trim();
          const author = Array.isArray(doc.creator)
            ? doc.creator.join(' · ')
            : String(doc.creator || 'Internet Archive 全球典籍');
          const formatBytes = (bytes: number) =>
            bytes > 1024 * 1024
              ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
              : bytes > 1024
                ? `${Math.round(bytes / 1024)} KB`
                : undefined;
          const fileSize = formatBytes(Number(pdfFile.size || 0));

          const rawLang = String(Array.isArray(doc.language) ? doc.language[0] : doc.language || '').toLowerCase();
          const detectedLang: 'ar' | 'zh' | 'en' =
            /[\u0600-\u06FF]/.test(title) || rawLang.includes('ara')
              ? 'ar'
              : /[\u4e00-\u9fff]/.test(title) || rawLang.includes('chi') || rawLang.includes('zh')
                ? 'zh'
                : 'en';

          const streamUrl = buildStreamUrl(pdfUrl, title, false, 'pdf');
          const downloadUrl = buildStreamUrl(pdfUrl, title, true, 'pdf');
          const attachments = pool.slice(0, 12).map((pf, idx) => {
            const u = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(pf.name)}`;
            const volTitle = pool.length > 1 ? `${title} (卷 ${idx + 1})` : title;
            return {
              type: pool.length > 1 ? `PDF · 卷 ${idx + 1}` : 'PDF',
              url: u,
              streamUrl: buildStreamUrl(u, volTitle, false, 'pdf'),
              downloadUrl: buildStreamUrl(u, volTitle, true, 'pdf'),
              size: formatBytes(Number(pf.size || 0)),
            };
          });
          return {
            id: `ia_pdf_${identifier}`,
            title,
            author,
            description: String(doc.description || '全球数字档案库原版 PDF 书籍，支持站内直读、AI 讲解与下载到书架。').slice(0, 240),
            language: detectedLang,
            contentType: 'books',
            source: 'archive',
            sourceName: pool.length > 1 ? `Internet Archive · 共 ${pool.length} 卷原版 PDF` : 'Internet Archive · 全球原版 PDF',
            pdfUrl,
            streamUrl,
            downloadUrl,
            attachments,
            sourcePageUrl: `https://archive.org/details/${encodeURIComponent(identifier)}`,
            fileSize,
            coverImage: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
            year: doc.year ? String(doc.year) : undefined,
          };
        } catch {
          return null;
        }
      })
    );

    return resolved.filter((x): x is IslamicPdfBookItem => Boolean(x));
  } catch {
    return [];
  }
}

/** Shamela (المكتبة الشاملة) — HTML search fallback (public API endpoint varies) */
async function searchShamelaBooks(query: string, limit = 6): Promise<IslamicPdfBookItem[]> {
  const q = query.trim();
  if (!q) return [];
  const endpoints = [
    `https://shamela.ws/api/search?q=${encodeURIComponent(q)}&page=1&limit=${Math.min(10, limit)}`,
    `https://shamela.ws/search?search=${encodeURIComponent(q)}`,
  ];
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        headers: { 'User-Agent': 'Mozilla/5.0 EarthOne-Library/1.0 (+https://earthone.world)', Accept: 'text/html,application/json' },
        signal: AbortSignal.timeout(9000),
      });
      if (!res.ok) continue;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('application/json')) {
        const data: any = await res.json().catch(() => null);
        const rows: any[] = Array.isArray(data?.data) ? data.data : Array.isArray(data?.books) ? data.books : Array.isArray(data) ? data : [];
        const out: IslamicPdfBookItem[] = [];
        for (const row of rows.slice(0, limit)) {
          const title = String(row?.name || row?.title || row?.book_name || '').trim();
          if (!title) continue;
          const author = String(row?.author?.name || row?.author_name || row?.author || 'مؤلف').trim();
          const bookId = String(row?.id || row?.book_id || '').trim();
          const sourcePageUrl = bookId ? `https://shamela.ws/book/${bookId}` : `https://shamela.ws/search?q=${encodeURIComponent(q)}`;
          const desc = String(row?.description || row?.betaka || 'كتاب من المكتبة الشاملة.').slice(0, 240);
          out.push({
            id: `shamela_${bookId || crypto.createHash('md5').update(title + author).digest('hex').slice(0, 10)}`,
            title, author, description: desc, language: /[\u0600-\u06FF]/.test(title) ? 'ar' : 'en', contentType: 'books',
            source: 'shamela' as any, sourceName: 'المكتبة الشاملة · Shamela', attachments: [], sourcePageUrl,
            coverImage: '/assets/library/cover-arabian-nights.webp',
          });
        }
        if (out.length) return out;
      } else {
        const html = await res.text();
        const out: IslamicPdfBookItem[] = [];
        const linkRe = /href="\/book\/(\d+)"[^>]*>([\s\S]*?)<\/a>/gi;
        const seen = new Set<string>();
        let m: RegExpExecArray | null;
        while ((m = linkRe.exec(html)) && out.length < limit) {
          const bid = m[1];
          if (seen.has(bid)) continue;
          seen.add(bid);
          const title = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
          if (!title || title.length < 2) continue;
          out.push({
            id: `shamela_${bid}`, title, author: 'المكتبة الشاملة', description: 'كتاب من المكتبة الشاملة.', 
            language: /[\u0600-\u06FF]/.test(title) ? 'ar' : 'en', contentType: 'books',
            source: 'shamela' as any, sourceName: 'المكتبة الشاملة · Shamela', attachments: [],
            sourcePageUrl: `https://shamela.ws/book/${bid}`, coverImage: '/assets/library/cover-arabian-nights.webp',
          });
        }
        if (out.length) return out;
      }
    } catch {}
  }
  return [];
}

/** Waqfeya (المكتبة الوقفية) — HTML search fallback */
async function searchWaqfeyaBooks(query: string, limit = 6): Promise<IslamicPdfBookItem[]> {
  const q = query.trim();
  if (!q) return [];
  try {
    const res = await fetch(`https://waqfeya.net/search.php?q=${encodeURIComponent(q)}&field=all`, {
      headers: { 'User-Agent': 'Mozilla/5.0 EarthOne-Library/1.0' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const out: IslamicPdfBookItem[] = [];
    const linkRe = /href="(?:https?:\/\/waqfeya\.net)?\/book\.php\?bid=(\d+)"[^>]*>([\s\S]*?)<\/a>/gi;
    const seen = new Set<string>();
    let m: RegExpExecArray | null;
    while ((m = linkRe.exec(html)) && out.length < limit) {
      const bid = m[1];
      if (seen.has(bid)) continue;
      seen.add(bid);
      const title = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      if (!title || title.length < 2) continue;
      const sourcePageUrl = `https://waqfeya.net/book.php?bid=${bid}`;
      let pdfUrl: string | undefined;
      let author = 'مؤلف';
      try {
        const detailRes = await fetch(sourcePageUrl, { headers: { 'User-Agent': 'Mozilla/5.0 EarthOne-Library/1.0' }, signal: AbortSignal.timeout(7000) });
        if (detailRes.ok) {
          const detail = await detailRes.text();
          const pdfMatch = detail.match(/href="(https?:\/\/[^"]+\.pdf[^"]*|[^"]*\/files\/[^"]+\.pdf[^"]*)"/i)
            || detail.match(/href="([^"]*book\.php\?bid=\d+&amp;dl=[^"]+)"/i)
            || detail.match(/href="([^"]*dl=[^"]+)"/i);
          if (pdfMatch?.[1]) {
            const raw = pdfMatch[1].replace(/&amp;/g, '&');
            pdfUrl = raw.startsWith('http') ? raw : `https://waqfeya.net/${raw.replace(/^\//, '')}`;
          }
          const authorMatch = detail.match(/المؤلف[\s\S]{0,120}?>([^<]{2,80})</i) || detail.match(/author[\s\S]{0,120}?>([^<]{2,80})</i);
          if (authorMatch?.[1]) author = authorMatch[1].replace(/\s+/g, ' ').trim();
        }
      } catch {}
      const streamUrl = pdfUrl ? buildStreamUrl(pdfUrl, title, false, 'pdf') : undefined;
      const downloadUrl = pdfUrl ? buildStreamUrl(pdfUrl, title, true, 'pdf') : undefined;
      out.push({
        id: `waqfeya_${bid}`,
        title,
        author,
        description: 'كتاب من المكتبة الوقفية، مصدر أصلي للكتب الإسلامية والعربية.',
        language: /[\u0600-\u06FF]/.test(title) ? 'ar' : 'en',
        contentType: 'books',
        source: 'waqfeya' as any,
        sourceName: 'المكتبة الوقفية · Waqfeya',
        pdfUrl,
        streamUrl,
        downloadUrl,
        attachments: pdfUrl ? [{ type: 'PDF', url: pdfUrl, streamUrl: streamUrl!, downloadUrl: downloadUrl! }] : [],
        sourcePageUrl,
        coverImage: '/assets/library/cover-arabian-nights.webp',
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** Dorar (الدرر السنية) — search via site endpoint fallback */
async function searchDorarBooks(query: string, limit = 6): Promise<IslamicPdfBookItem[]> {
  const q = query.trim();
  if (!q) return [];
  try {
    const res = await fetch(`https://dorar.net/search?q=${encodeURIComponent(q)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 EarthOne-Library/1.0', Accept: 'text/html,application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const out: IslamicPdfBookItem[] = [];
    if (ct.includes('application/json')) {
      const data: any = await res.json().catch(() => null);
      const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.results) ? data.results : [];
      for (const row of rows.slice(0, limit)) {
        const title = String(row?.title || row?.name || '').trim();
        if (!title) continue;
        const url = String(row?.url || row?.link || `https://dorar.net/search?q=${encodeURIComponent(q)}`);
        out.push({
          id: `dorar_${crypto.createHash('md5').update(url).digest('hex').slice(0, 10)}`,
          title,
          author: String(row?.author || 'الدرر السنية'),
          description: String(row?.description || row?.excerpt || 'نتيجة من الدرر السنية').slice(0, 240),
          language: 'ar',
          contentType: 'books',
          source: 'dorar' as any,
          sourceName: 'الدرر السنية · Dorar',
          attachments: [],
          sourcePageUrl: url,
          coverImage: '/assets/library/cover-arabian-nights.webp',
        });
      }
      return out;
    }
    const html = await res.text();
    const linkRe = /<a[^>]+href="((?:https?:\/\/dorar\.net)?\/(?:article|book|fatwa|hadith)\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    const seen = new Set<string>();
    let m: RegExpExecArray | null;
    while ((m = linkRe.exec(html)) && out.length < limit) {
      const href = m[1].startsWith('http') ? m[1] : `https://dorar.net${m[1]}`;
      if (seen.has(href)) continue;
      seen.add(href);
      const title = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      if (!title || title.length < 3) continue;
      out.push({
        id: `dorar_${crypto.createHash('md5').update(href).digest('hex').slice(0, 10)}`,
        title,
        author: 'الدرر السنية',
        description: 'مورد من الدرر السنية العلمية.',
        language: /[\u0600-\u06FF]/.test(title) ? 'ar' : 'en',
        contentType: 'books',
        source: 'dorar' as any,
        sourceName: 'الدرر السنية · Dorar',
        attachments: [],
        sourcePageUrl: href,
        coverImage: '/assets/library/cover-arabian-nights.webp',
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** Open Library (openlibrary.org) search */
async function searchOpenLibraryBooks(query: string, limit = 6): Promise<IslamicPdfBookItem[]> {
  const q = query.trim();
  if (!q) return [];
  try {
    const res = await fetch(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=${Math.min(12, limit)}&fields=key,title,author_name,first_publish_year,language,cover_i,ebook_access,editions,ia`, {
      headers: { 'User-Agent': 'EarthOne-Library/1.0 (+https://earthone.world)', Accept: 'application/json' },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return [];
    const data: any = await res.json().catch(() => null);
    const docs: any[] = Array.isArray(data?.docs) ? data.docs : [];
    const out: IslamicPdfBookItem[] = [];
    for (const doc of docs.slice(0, limit)) {
      const title = String(doc?.title || '').trim();
      if (!title) continue;
      const author = Array.isArray(doc?.author_name) ? doc.author_name.filter(Boolean).slice(0, 2).join(' · ') : 'Open Library';
      const key = String(doc?.key || '').trim();
      const sourcePageUrl = key ? `https://openlibrary.org${key}` : `https://openlibrary.org/search?q=${encodeURIComponent(q)}`;
      const year = doc?.first_publish_year ? String(doc.first_publish_year) : undefined;
      const cover = doc?.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg` : undefined;
      const langCode = Array.isArray(doc?.language) ? String(doc.language[0] || '').toLowerCase() : '';
      const language: 'ar' | 'zh' | 'en' = /ara|ar/.test(langCode) || /[\u0600-\u06FF]/.test(title) ? 'ar' : /chi|zh/.test(langCode) || /[\u4e00-\u9fff]/.test(title) ? 'zh' : 'en';
      out.push({
        id: `ol_${crypto.createHash('md5').update(key || title).digest('hex').slice(0, 12)}`,
        title, author,
        description: `Open Library 书目结果${year ? ` · ${year}` : ''}。可打开来源页查看版本与借阅信息。`,
        language, contentType: 'books', source: 'openlibrary' as any, sourceName: 'Open Library',
        attachments: [], sourcePageUrl, coverImage: cover, year,
      });
    }
    return out;
  } catch { return []; }
}

/** Standard Ebooks (standardebooks.org) HTML search */
async function searchStandardEbooks(query: string, limit = 6): Promise<IslamicPdfBookItem[]> {
  const q = query.trim();
  if (!q) return [];
  try {
    const res = await fetch(`https://standardebooks.org/ebooks?query=${encodeURIComponent(q)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 EarthOne-Library/1.0' },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const out: IslamicPdfBookItem[] = [];
    const itemRe = /<li[^>]*typeof="schema:Book"[\s\S]*?<\/li>/gi;
    const blocks = html.match(itemRe) || [];
    for (const block of blocks.slice(0, limit)) {
      const href = block.match(/href="(\/ebooks\/[^"]+)"/i)?.[1];
      const title = block.match(/property="schema:name"[^>]*>([\s\S]*?)</i)?.[1]?.replace(/\s+/g, ' ').trim();
      const author = block.match(/property="schema:name"[^>]*>([\s\S]*?)</i)?.[1]; // first may be title; refine below
      if (!href || !title) continue;
      const authorMatch = block.match(/<a[^>]*property="schema:author"[\s\S]*?<span[^>]*property="schema:name"[^>]*>([\s\S]*?)<\/span>/i)
        || block.match(/property="schema:author"[\s\S]*?property="schema:name"[^>]*>([\s\S]*?)</i);
      const authorName = authorMatch?.[1]?.replace(/\s+/g, ' ').trim() || 'Standard Ebooks';
      const sourcePageUrl = `https://standardebooks.org${href}`;
      const epub = `${sourcePageUrl}/downloads/${href.split('/').slice(2).join('_')}.epub`;
      out.push({
        id: `se_${crypto.createHash('md5').update(href).digest('hex').slice(0, 12)}`,
        title, author: authorName, description: 'Standard Ebooks 精校公版电子书，可在来源页下载 EPUB/Kindle 等格式。',
        language: 'en', contentType: 'books', source: 'standardebooks' as any, sourceName: 'Standard Ebooks',
        attachments: [], sourcePageUrl, coverImage: `${sourcePageUrl}/images/cover.jpg`,
      });
    }
    return out;
  } catch { return []; }
}

/** Wikisource (wikisource.org/en/ar/zh) via MediaWiki API */
async function searchWikisourceBooks(query: string, langPref: 'ar'|'zh'|'en'|'all', limit = 6): Promise<IslamicPdfBookItem[]> {
  const q = query.trim();
  if (!q) return [];
  const langs: Array<'ar'|'en'|'zh'> = langPref === 'all' ? ['ar','en','zh'] : [langPref === 'zh' ? 'zh' : langPref === 'ar' ? 'ar' : 'en'];
  const out: IslamicPdfBookItem[] = [];
  for (const l of langs) {
    try {
      const domain = l === 'ar' ? 'ar.wikisource.org' : l === 'zh' ? 'zh.wikisource.org' : 'en.wikisource.org';
      const res = await fetch(`https://${domain}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&format=json&srlimit=${Math.ceil(limit/langs.length)+1}`, {
        headers: { 'User-Agent': 'EarthOne-Library/1.0' }, signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const data: any = await res.json().catch(() => null);
      const rows: any[] = Array.isArray(data?.query?.search) ? data.query.search : [];
      for (const row of rows) {
        const title = String(row?.title || '').trim();
        if (!title) continue;
        const sourcePageUrl = `https://${domain}/wiki/${encodeURIComponent(title.replace(/ /g,'_'))}`;
        out.push({
          id: `ws_${l}_${row.pageid || crypto.createHash('md5').update(sourcePageUrl).digest('hex').slice(0,10)}`,
          title, author: 'Wikisource', description: String(row?.snippet || '').replace(/<[^>]+>/g,'').slice(0,220) || 'Wikisource 公版文本。',
          language: l, contentType: 'books', source: 'wikisource' as any, sourceName: `Wikisource (${l})`,
          attachments: [], sourcePageUrl, coverImage: '/assets/library/cover-arabian-nights.webp',
        });
      }
    } catch {}
  }
  return out.slice(0, limit);
}

/** OAPEN (library.oapen.org DSpace REST) */
async function searchOapenBooks(query: string, limit = 5): Promise<IslamicPdfBookItem[]> {
  const q = query.trim(); if (!q) return [];
  try {
    const res = await fetch(`https://library.oapen.org/rest/search?query=${encodeURIComponent(q)}&expand=metadata&limit=${limit}`, {
      headers: { 'User-Agent': 'EarthOne-Library/1.0', Accept: 'application/json' }, signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const data: any = await res.json().catch(() => null);
    const rows: any[] = Array.isArray(data) ? data : Array.isArray(data?.results) ? data.results : [];
    const out: IslamicPdfBookItem[] = [];
    for (const row of rows.slice(0, limit)) {
      const md = Array.isArray(row?.metadata) ? row.metadata : [];
      const get = (k: string) => String(md.find((m: any) => m?.key === k)?.value || '').trim();
      const title = get('dc.title') || String(row?.name || '').trim();
      if (!title) continue;
      const author = get('dc.contributor.author') || get('dc.creator') || 'OAPEN';
      const handle = String(row?.handle || '').trim();
      const sourcePageUrl = handle ? `https://library.oapen.org/handle/${handle}` : `https://library.oapen.org/discover?query=${encodeURIComponent(q)}`;
      const uuid = String(row?.uuid || '').trim();
      const pdfUrl = uuid ? `https://library.oapen.org/bitstream/handle/${handle}/${encodeURIComponent(title)}.pdf?sequence=1&isAllowed=y` : undefined;
      out.push({
        id: `oapen_${uuid || crypto.createHash('md5').update(title).digest('hex').slice(0,10)}`,
        title, author, description: get('dc.description.abstract').slice(0,240) || 'OAPEN 开放获取学术书。',
        language: /[\u0600-\u06FF]/.test(title) ? 'ar' : 'en', contentType: 'books', source: 'oapen' as any, sourceName: 'OAPEN',
        attachments: [], sourcePageUrl, coverImage: '/assets/library/cover-arabian-nights.webp',
      });
    }
    return out;
  } catch { return []; }
}

/** DOAB (doabooks.org) - best effort HTML/JSON search */
async function searchDoabBooks(query: string, limit = 5): Promise<IslamicPdfBookItem[]> {
  const q = query.trim(); if (!q) return [];
  try {
    const res = await fetch(`https://www.doabooks.org/discover?query=${encodeURIComponent(q)}&locale-attribute=en`, {
      headers: { 'User-Agent': 'Mozilla/5.0 EarthOne-Library/1.0' }, signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const out: IslamicPdfBookItem[] = [];
    const re = /<h4[^>]*>\s*<a[^>]+href="([^"]*\/handle\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) && out.length < limit) {
      const href = m[1].startsWith('http') ? m[1] : `https://www.doabooks.org${m[1]}`;
      const title = m[2].replace(/<[^>]+>/g,'').replace(/\s+/g,' ').trim();
      if (!title) continue;
      out.push({
        id: `doab_${crypto.createHash('md5').update(href).digest('hex').slice(0,10)}`,
        title, author: 'DOAB', description: 'Directory of Open Access Books 开放获取图书。',
        language: /[\u0600-\u06FF]/.test(title) ? 'ar' : 'en', contentType: 'books', source: 'doab' as any, sourceName: 'DOAB',
        attachments: [], sourcePageUrl: href, coverImage: '/assets/library/cover-arabian-nights.webp',
      });
    }
    return out;
  } catch { return []; }
}

/** NLC (nlc.cn) - provide source search links only (no reliable open API) */
async function searchNlcBooks(query: string, limit = 4): Promise<IslamicPdfBookItem[]> {
  const q = query.trim(); if (!q) return [];
  const url = `https://read.nlc.cn/allSearch/searchList?searchType=10024&showType=1&pageNo=1&searchWord=${encodeURIComponent(q)}`;
  return [{
    id: `nlc_${crypto.createHash('md5').update(q).digest('hex').slice(0,10)}`,
    title: `中国国家图书馆检索：${q}`,
    author: '中国国家图书馆 · NLC',
    description: '在中国国家图书馆官方检索页查看该关键词的馆藏与数字资源。',
    language: /[\u4e00-\u9fff]/.test(q) ? 'zh' : 'en', contentType: 'books', source: 'nlc' as any, sourceName: '中国国家图书馆 NLC',
    attachments: [], sourcePageUrl: url, coverImage: '/assets/library/cover-arabian-nights.webp',
  }];
}

/** Z-Library - external search link only (no direct content proxying) */
async function searchZlibBooks(query: string, limit = 4): Promise<IslamicPdfBookItem[]> {
  const q = query.trim(); if (!q) return [];
  const url = `https://z-lib.sk/s/${encodeURIComponent(q)}`;
  return [{
    id: `zlib_${crypto.createHash('md5').update(q).digest('hex').slice(0,10)}`,
    title: `Z-Library 检索：${q}`,
    author: 'Z-Library',
    description: '在 Z-Library 来源页检索该书名（外部来源，仅提供跳转）。',
    language: /[\u0600-\u06FF]/.test(q) ? 'ar' : /[\u4e00-\u9fff]/.test(q) ? 'zh' : 'en',
    contentType: 'books', source: 'zlib' as any, sourceName: 'Z-Library',
    attachments: [], sourcePageUrl: url, coverImage: '/assets/library/cover-arabian-nights.webp',
  }];
}

/** arXiv Open Science Archive (direct streamable PDF preprints & research monographs) */
async function searchArxivWorks(query: string, limit = 5): Promise<IslamicPdfBookItem[]> {
  const q = query.trim();
  if (!q) return [];
  try {
    const res = await fetch(
      `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(q)}&start=0&max_results=${limit}`,
      {
        headers: { 'User-Agent': 'EarthOne-Library/1.0 (+https://earthone.world)' },
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return [];
    const xml = await res.text();
    const out: IslamicPdfBookItem[] = [];
    const entryRe = /<entry>([\s\S]*?)<\/entry>/gi;
    let m: RegExpExecArray | null;
    while ((m = entryRe.exec(xml)) && out.length < limit) {
      const entry = m[1];
      const rawId = (entry.match(/<id>([\s\S]*?)<\/id>/i)?.[1] || '').trim();
      const title = (entry.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim();
      if (!rawId || !title) continue;
      const absMatch = rawId.match(/arxiv\.org\/abs\/([^\s<]+)/i);
      const arxivId = absMatch ? absMatch[1].replace(/v\d+$/, '') : rawId.split('/').pop()?.trim() || '';
      if (!arxivId) continue;
      const authors: string[] = [];
      const authorRe = /<author>\s*<name>([\s\S]*?)<\/name>/gi;
      let am: RegExpExecArray | null;
      while ((am = authorRe.exec(entry)) && authors.length < 4) {
        const nm = am[1].replace(/\s+/g, ' ').trim();
        if (nm) authors.push(nm);
      }
      const summary = (entry.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1] || '').replace(/\s+/g, ' ').trim();
      const published = (entry.match(/<published>(\d{4})/i)?.[1] || '').trim();
      const rawPdfUrl = `https://arxiv.org/pdf/${arxivId}.pdf`;
      const streamUrl = buildStreamUrl(rawPdfUrl, title, false, 'pdf');
      const downloadUrl = buildStreamUrl(rawPdfUrl, title, true, 'pdf');
      out.push({
        id: `arxiv_${crypto.createHash('md5').update(arxivId).digest('hex').slice(0, 10)}`,
        title,
        author: authors.join(', ') || 'arXiv Authors',
        description: summary.slice(0, 260) || 'arXiv 国际开放科学典藏全文 PDF，可站内秒开阅读并调用 ONE AI 精讲。',
        language: 'en',
        contentType: 'books',
        source: 'arxiv',
        sourceName: 'arXiv · 国际科学 PDF 预印本',
        pdfUrl: streamUrl,
        streamUrl,
        downloadUrl,
        attachments: [
          {
            type: 'PDF',
            url: rawPdfUrl,
            streamUrl,
            downloadUrl,
          },
        ],
        sourcePageUrl: `https://arxiv.org/abs/${arxivId}`,
        year: published || undefined,
        coverImage: '/assets/library/cover-cosmos.webp',
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** Crossref Global Scholarly Registry (monographs, reference books & peer-reviewed papers via DOI) */
async function searchCrossrefWorks(query: string, limit = 5): Promise<IslamicPdfBookItem[]> {
  const q = query.trim();
  if (!q) return [];
  try {
    const res = await fetch(
      `https://api.crossref.org/works?query=${encodeURIComponent(q)}&rows=${limit}&mailto=library@earthone.world`,
      {
        headers: { 'User-Agent': 'EarthOne-Library/1.0 (mailto:library@earthone.world)', Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return [];
    const data: any = await res.json().catch(() => null);
    const items: any[] = Array.isArray(data?.message?.items) ? data.message.items : [];
    const out: IslamicPdfBookItem[] = [];
    for (const row of items.slice(0, limit)) {
      const title = Array.isArray(row?.title) && row.title[0] ? String(row.title[0]).replace(/\s+/g, ' ').trim() : '';
      if (!title) continue;
      const authorList = Array.isArray(row?.author)
        ? row.author
            .slice(0, 3)
            .map((a: any) => [a?.given, a?.family].filter(Boolean).join(' ').trim())
            .filter(Boolean)
        : [];
      const publisher = String(row?.publisher || '').trim();
      const doi = String(row?.DOI || '').trim();
      const sourcePageUrl = doi ? `https://doi.org/${doi}` : String(row?.URL || `https://search.crossref.org/?q=${encodeURIComponent(q)}`);
      const yearNum = row?.published?.['date-parts']?.[0]?.[0] || row?.created?.['date-parts']?.[0]?.[0];
      const year = yearNum ? String(yearNum) : undefined;
      const rawAbstract = typeof row?.abstract === 'string'
        ? row.abstract.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
        : '';
      const citeCount = Number(row?.['is-referenced-by-count'] || 0);
      const description =
        rawAbstract.slice(0, 240) ||
        [publisher ? `出版机构：${publisher}` : '', doi ? `DOI: ${doi}` : '', citeCount > 0 ? `被引 ${citeCount} 次` : '']
          .filter(Boolean)
          .join(' · ') ||
        'Crossref 全球 DOI 学术馆藏与书目索引。';
      const pdfLinkObj = Array.isArray(row?.link)
        ? row.link.find((l: any) => typeof l?.URL === 'string' && /pdf/i.test(String(l?.['content-type'] || '')) && isAllowedPdfRemoteUrl(l.URL))
        : undefined;
      const pdfStream = pdfLinkObj?.URL ? buildStreamUrl(pdfLinkObj.URL, title, false, 'pdf') : undefined;
      const pdfDownload = pdfLinkObj?.URL ? buildStreamUrl(pdfLinkObj.URL, title, true, 'pdf') : undefined;
      out.push({
        id: `crossref_${crypto.createHash('md5').update(doi || title).digest('hex').slice(0, 10)}`,
        title,
        author: authorList.join(', ') || publisher || 'Crossref Registry',
        description,
        language: /[\u0600-\u06FF]/.test(title) ? 'ar' : /[\u4e00-\u9fff]/.test(title) ? 'zh' : 'en',
        contentType: 'books',
        source: 'crossref',
        sourceName: 'Crossref · 全球 DOI 学术书目库',
        pdfUrl: pdfStream,
        streamUrl: pdfStream,
        downloadUrl: pdfDownload,
        attachments: pdfLinkObj?.URL && pdfStream && pdfDownload
          ? [{ type: 'PDF', url: pdfLinkObj.URL, streamUrl: pdfStream, downloadUrl: pdfDownload }]
          : [],
        sourcePageUrl,
        year,
        coverImage: '/assets/library/cover-origin-species.jpg',
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Federated Project Gutenberg global full-text classics search (via Gutendex open JSON API).
 */
async function searchGutenbergBooks(query: string, limit = 5): Promise<IslamicPdfBookItem[]> {
  const q = query.trim();
  if (!q) return [];
  try {
    const res = await fetch(`https://gutendex.com/books/?search=${encodeURIComponent(q)}`, {
      headers: { 'User-Agent': 'EarthOne-Library/1.0' },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const rows: any[] = Array.isArray(data?.results) ? data.results.slice(0, limit) : [];
    const out: IslamicPdfBookItem[] = [];
    for (const row of rows) {
      const formats = row?.formats || {};
      const textUrl: string | undefined =
        formats['text/plain; charset=utf-8'] ||
        formats['text/plain; charset=us-ascii'] ||
        formats['text/plain'];
      const epubUrl: string | undefined = formats['application/epub+zip'];
      if (!textUrl && !epubUrl) continue;
      const title = String(row.title || 'Classic Book').trim();
      const author = Array.isArray(row.authors) && row.authors[0]?.name ? row.authors[0].name : 'Project Gutenberg';
      const rawLang = String(row.languages?.[0] || 'en').toLowerCase();
      const lang: 'ar' | 'zh' | 'en' = rawLang === 'ar' ? 'ar' : rawLang === 'zh' ? 'zh' : 'en';
      out.push({
        id: `gut_${row.id}`,
        title,
        author,
        description: `Project Gutenberg 全球公版原著全文，支持一键下载原文到书架并启用 AI 逐页讲解与点词查义。`,
        language: lang,
        contentType: 'books',
        source: 'gutenberg',
        sourceName: 'Project Gutenberg · 全球公版全文',
        textUrl,
        attachments: textUrl
          ? [
              {
                type: 'TXT',
                url: textUrl,
                streamUrl: buildStreamUrl(textUrl, title, false, 'txt'),
                downloadUrl: buildStreamUrl(textUrl, title, true, 'txt'),
              },
            ]
          : [],
        sourcePageUrl: `https://www.gutenberg.org/ebooks/${row.id}`,
        coverImage: '/assets/library/cover-little-prince.webp',
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function queryNoorIslamicPdfs(opts: {
  query?: string;
  lang?: 'ar' | 'zh' | 'en' | 'all';
  category?: IslamicContentCategory;
  page?: number;
  limit?: number;
  store: DataStore;
  userId?: string;
}): Promise<{
  items: IslamicPdfBookItem[];
  totalItems: number;
  page: number;
  category: IslamicContentCategory;
  noorBookSearchUrl: string;
  sources: Array<{ id: string; name: string; count: number; status: 'ok' | 'limited' }>;
}> {
  const q = (opts.query || '').trim();
  const langPref = opts.lang || 'ar';
  const category = normalizeContentType(opts.category);
  const page = Math.max(1, opts.page || 1);
  const limit = Math.max(6, Math.min(36, opts.limit || 24));
  const noorBookSearchUrl = q
    ? `https://www.noor-book.com/?search_for=${encodeURIComponent(q)}`
    : 'https://www.noor-book.com/';

  const userShelf = opts.store.getBookShelf(opts.userId || 'guest');
  const shelfBookIds = new Set(userShelf.map((s) => s.bookId));

  const savedByUrl = new Map<string, string>();
  for (const b of opts.store.books || []) {
    if (b.sourceUrl) savedByUrl.set(b.sourceUrl, b.id);
    if (b.externalReadUrl) savedByUrl.set(b.externalReadUrl, b.id);
  }

  const savedLocalItems: IslamicPdfBookItem[] =
    category === 'books' || category === 'showall'
      ? (opts.store.books || [])
          .filter(
            (b: Book) =>
              b.formatType === 'pdf' ||
              b.id.startsWith('book_pdf_') ||
              b.id.startsWith('book_noor_') ||
              b.id.startsWith('book_islamic_') ||
              b.id.startsWith('book_global_')
          )
          .map((b: Book) => {
            const isLocalPdf = typeof b.externalReadUrl === 'string' && b.externalReadUrl.startsWith('/api/library/local-pdfs/');
            const dlUrl = isLocalPdf ? buildStreamUrl(b.externalReadUrl!, b.title, true, 'pdf') : undefined;
            return {
              id: b.id,
              title: b.title,
              author: b.author,
              description: b.description || '已下载并保存在 ONE 网站书架的原版典籍，随时秒开阅读并支持 AI 讲解。',
              language: (b.language === 'zh' || b.language === 'en' ? b.language : 'ar') as 'ar' | 'zh' | 'en',
              contentType: 'books' as const,
              source: 'local_vault' as const,
              sourceName: shelfBookIds.has(b.id) ? '已下载到原文书架 · 秒开' : '本地书库原文',
              pdfUrl: isLocalPdf ? b.externalReadUrl : undefined,
              streamUrl: isLocalPdf ? b.externalReadUrl : undefined,
              downloadUrl: dlUrl,
              attachments: isLocalPdf
                ? [{ type: 'PDF', url: b.externalReadUrl!, streamUrl: b.externalReadUrl!, downloadUrl: dlUrl! }]
                : [],
              sourcePageUrl: b.sourceUrl || b.externalReadUrl || '',
              coverImage: b.coverImage || '/assets/library/cover-arabian-nights.webp',
              savedBookId: b.id,
              onShelf: shelfBookIds.has(b.id),
            };
          })
      : [];

  let ihItems: IslamicPdfBookItem[] = [];
  let ihTotal = 0;
  let archiveItems: IslamicPdfBookItem[] = [];
  let gutenbergItems: IslamicPdfBookItem[] = [];
  let shamelaItems: IslamicPdfBookItem[] = [];
  let waqfeyaItems: IslamicPdfBookItem[] = [];
  let dorarItems: IslamicPdfBookItem[] = [];
  let openLibraryItems: IslamicPdfBookItem[] = [];
  let standardEbooksItems: IslamicPdfBookItem[] = [];
  let oapenItems: IslamicPdfBookItem[] = [];
  let doabItems: IslamicPdfBookItem[] = [];
  let wikisourceItems: IslamicPdfBookItem[] = [];
  let nlcItems: IslamicPdfBookItem[] = [];
  let zlibItems: IslamicPdfBookItem[] = [];
  let arxivItems: IslamicPdfBookItem[] = [];
  let crossrefItems: IslamicPdfBookItem[] = [];

  if (!q) {
    if (langPref === 'all') {
      const [arRes, zhRes, enRes] = await Promise.all([
        fetchIslamHousePage(category, 'ar', page, Math.ceil(limit * 0.5)).catch(() => ({ items: [], totalItems: 0 })),
        fetchIslamHousePage(category, 'zh', page, Math.ceil(limit * 0.25)).catch(() => ({ items: [], totalItems: 0 })),
        fetchIslamHousePage(category, 'en', page, Math.ceil(limit * 0.25)).catch(() => ({ items: [], totalItems: 0 })),
      ]);
      ihItems = [...arRes.items, ...zhRes.items, ...enRes.items];
      ihTotal = arRes.totalItems + zhRes.totalItems + enRes.totalItems;
    } else {
      let res = await fetchIslamHousePage(category, langPref, page, limit).catch(() => ({ items: [], totalItems: 0 }));
      if (res.items.length === 0 && langPref !== 'ar') {
        res = await fetchIslamHousePage(category, 'ar', page, limit).catch(() => ({ items: [], totalItems: 0 }));
      }
      ihItems = res.items;
      ihTotal = res.totalItems;
    }
  } else {
    const qLower = q.toLowerCase();
    const targetLangs: Array<'ar' | 'zh' | 'en'> = langPref === 'all' ? ['ar', 'zh', 'en'] : [langPref];

    const [ihPages, iaResults, gutResults, shamResults, waqResults, dorResults, olResults, seResults, oapenResults, doabResults, wsResults, nlcResults, zlibResults, arxivResults, crossrefResults] = await Promise.all([
      Promise.all(
        targetLangs.flatMap((l) => [
          fetchIslamHousePage(category, l, 1, 30).catch(() => ({ items: [], totalItems: 0 })),
          fetchIslamHousePage(category, l, 2, 30).catch(() => ({ items: [], totalItems: 0 })),
        ])
      ),
      category === 'books' || category === 'showall' ? searchArchiveGlobalPdfBooks(q, 5) : Promise.resolve([]),
      category === 'books' || category === 'showall' ? searchGutenbergBooks(q, 4) : Promise.resolve([]),
      category === 'books' || category === 'showall' ? searchShamelaBooks(q, 5) : Promise.resolve([]),
      category === 'books' || category === 'showall' ? searchWaqfeyaBooks(q, 4) : Promise.resolve([]),
      category === 'books' || category === 'showall' ? searchDorarBooks(q, 4) : Promise.resolve([]),
      category === 'books' || category === 'showall' ? searchOpenLibraryBooks(q, 5) : Promise.resolve([]),
      category === 'books' || category === 'showall' ? searchStandardEbooks(q, 4) : Promise.resolve([]),
      category === 'books' || category === 'showall' ? searchOapenBooks(q, 4) : Promise.resolve([]),
      category === 'books' || category === 'showall' ? searchDoabBooks(q, 4) : Promise.resolve([]),
      category === 'books' || category === 'showall' ? searchWikisourceBooks(q, langPref, 4) : Promise.resolve([]),
      category === 'books' || category === 'showall' ? searchNlcBooks(q, 1) : Promise.resolve([]),
      category === 'books' || category === 'showall' ? searchZlibBooks(q, 1) : Promise.resolve([]),
      category === 'books' || category === 'showall' ? searchArxivWorks(q, 4) : Promise.resolve([]),
      category === 'books' || category === 'showall' ? searchCrossrefWorks(q, 4) : Promise.resolve([]),
    ]);

    const pool = ihPages.flatMap((p) => p.items);
    ihItems = pool.filter(
      (b) =>
        b.title.toLowerCase().includes(qLower) ||
        b.author.toLowerCase().includes(qLower) ||
        b.description.toLowerCase().includes(qLower)
    );
    archiveItems = iaResults;
    gutenbergItems = gutResults;
    shamelaItems = shamResults;
    waqfeyaItems = waqResults;
    dorarItems = dorResults;
    openLibraryItems = olResults;
    standardEbooksItems = seResults;
    oapenItems = oapenResults;
    doabItems = doabResults;
    wikisourceItems = wsResults;
    nlcItems = nlcResults;
    zlibItems = zlibResults;
    arxivItems = arxivResults;
    crossrefItems = crossrefResults;
    ihTotal = ihItems.length + archiveItems.length + gutenbergItems.length + shamelaItems.length + waqfeyaItems.length + dorarItems.length + openLibraryItems.length + standardEbooksItems.length + oapenItems.length + doabItems.length + wikisourceItems.length + nlcItems.length + zlibItems.length + arxivItems.length + crossrefItems.length;
  }

  const filteredLocal = q
    ? savedLocalItems.filter(
        (b) =>
          b.title.toLowerCase().includes(q.toLowerCase()) ||
          b.author.toLowerCase().includes(q.toLowerCase()) ||
          b.description.toLowerCase().includes(q.toLowerCase())
      )
    : savedLocalItems;

  const merged = [...filteredLocal, ...arxivItems, ...shamelaItems, ...waqfeyaItems, ...ihItems, ...archiveItems, ...crossrefItems, ...openLibraryItems, ...standardEbooksItems, ...oapenItems, ...doabItems, ...wikisourceItems, ...dorarItems, ...gutenbergItems, ...nlcItems, ...zlibItems].map((item) => {
    const savedId =
      item.savedBookId ||
      (item.sourcePageUrl ? savedByUrl.get(item.sourcePageUrl) : undefined) ||
      (item.pdfUrl ? savedByUrl.get(item.pdfUrl) : undefined);
    return {
      ...item,
      savedBookId: savedId,
      onShelf: item.onShelf || (savedId ? shelfBookIds.has(savedId) : false),
    };
  });

  const seen = new Set<string>();
  const deduped: IslamicPdfBookItem[] = [];
  for (const item of merged) {
    const key = item.pdfUrl || item.textUrl || item.sourcePageUrl || item.id;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  const topSliced = await enrichBooksWithRealCovers(deduped.slice(0, limit), 8);
  return {
    items: topSliced,
    totalItems: Math.max(ihTotal, deduped.length),
    page,
    category,
    noorBookSearchUrl,
    sources: [
      { id: 'arxiv', name: 'arXiv · 国际科学预印本 PDF', count: arxivItems.length, status: 'ok' },
      { id: 'crossref', name: 'Crossref · 全球 DOI 学术书目库', count: crossrefItems.length, status: 'ok' },
      { id: 'shamela', name: 'المكتبة الشاملة · Shamela', count: shamelaItems.length, status: 'ok' },
      { id: 'waqfeya', name: 'المكتبة الوقفية · Waqfeya', count: waqfeyaItems.length, status: 'ok' },
      { id: 'dorar', name: 'الدرر السنية · Dorar', count: dorarItems.length, status: 'ok' },
      { id: 'islamhouse', name: 'Multilingual Heritage API', count: ihItems.length, status: 'ok' },
      { id: 'archive', name: 'Internet Archive 全球 PDF 书库', count: archiveItems.length, status: 'ok' },
      { id: 'openlibrary', name: 'Open Library', count: openLibraryItems.length, status: 'ok' },
      { id: 'standardebooks', name: 'Standard Ebooks', count: standardEbooksItems.length, status: 'ok' },
      { id: 'oapen', name: 'OAPEN', count: oapenItems.length, status: 'ok' },
      { id: 'doab', name: 'DOAB', count: doabItems.length, status: 'ok' },
      { id: 'wikisource', name: 'Wikisource', count: wikisourceItems.length, status: 'ok' },
      { id: 'gutenberg', name: 'Project Gutenberg 全球原著', count: gutenbergItems.length, status: 'ok' },
      { id: 'nlc', name: '中国国家图书馆 NLC', count: nlcItems.length, status: 'ok' },
      { id: 'zlib', name: 'Z-Library', count: zlibItems.length, status: 'ok' },
      { id: 'local_vault', name: '已下载到我的书架', count: filteredLocal.length, status: 'ok' },
    ],
  };
}

function extractLibrarianSearchQuery(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const quoted = s.match(/[《"「『]([^》"」』]{2,60})[》"」』]/);
  if (quoted?.[1]) return quoted[1].trim();
  const afterColon = s.match(/[:：]\s*(.{2,60})$/);
  const candidate = afterColon?.[1] ? afterColon[1].trim() : s;
  const stripped = candidate
    .replace(/^(?:请|麻烦|帮我|我想看|我要找|我想找|搜索|查找|搜一下|找一下|帮我找|搜一搜|推荐几本关于|推荐关于|介绍一下|请问全世界有什么关于|全世界关于|全世界的书|全世界的书籍|全球书籍|全球图书|世界书库)\s*[:：]?\s*/gi, '')
    .replace(/(?:这本书|的原版|在哪里找|有没有|怎么找|的书|著作|典籍|电子书|pdf|？|\?)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped.slice(0, 60);
}

async function withSoftTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function searchWorldwideBooksFast(
  query: string,
  store: DataStore,
  limit = 8
): Promise<IslamicPdfBookItem[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];
  const qLower = cleanQ.toLowerCase();
  const stopWords = new Set(['the', 'and', 'for', 'of', 'in', 'on', 'to', 'by', 'with', 'from', 'book', 'books', 'pdf']);
  const tokens = qLower
    .split(/\s+/)
    .map((t) => t.replace(/^[.,:;!?'"()]+|[.,:;!?'"()]+$/g, ''))
    .filter((t) => t.length >= 2 && !stopWords.has(t));
  const localMatches: IslamicPdfBookItem[] = store.books
    .filter((b) => {
      const hay = `${b.title} ${b.author || ''} ${b.category || ''} ${b.description || ''}`.toLowerCase();
      if (hay.includes(qLower)) return true;
      if (tokens.length === 0) return false;
      const hits = tokens.filter((t) => hay.includes(t)).length;
      return tokens.length <= 2 ? hits === tokens.length : hits >= Math.min(2, tokens.length);
    })
    .slice(0, 4)
    .map((b): IslamicPdfBookItem => ({
      id: `local_${b.id}`,
      savedBookId: b.id,
      onShelf: true,
      title: b.title,
      author: b.author || '馆藏作者',
      description: String(b.description || '').slice(0, 220),
      sourcePageUrl: b.sourceUrl || '',
      pdfUrl:
        b.formatType === 'pdf' && b.externalReadUrl
          ? b.externalReadUrl
          : b.externalReadUrl?.endsWith('.pdf')
            ? b.externalReadUrl
            : undefined,
      language: b.language === 'ar' || b.language === 'en' ? b.language : 'zh',
      contentType: 'books',
      source: 'local_vault',
      attachments: [],
      year: b.year,
      coverImage: b.coverImage,
      sourceName: '馆内精选典藏',
    }));

  const isArabic = /[\u0600-\u06FF]/.test(cleanQ);
  const [ol, ia, gut, ws, cr, ax, sham] = await Promise.all([
    withSoftTimeout(searchOpenLibraryBooks(cleanQ, 5), 2500, []),
    withSoftTimeout(searchArchiveGlobalPdfBooks(cleanQ, 5), 2500, []),
    withSoftTimeout(searchGutenbergBooks(cleanQ, 4), 2500, []),
    withSoftTimeout(searchWikisourceBooks(cleanQ, 'all', 4), 2500, []),
    withSoftTimeout(searchCrossrefWorks(cleanQ, 4), 2500, []),
    withSoftTimeout(searchArxivWorks(cleanQ, 4), 2500, []),
    isArabic ? withSoftTimeout(searchShamelaBooks(cleanQ, 4), 2500, []) : Promise.resolve([]),
  ]);

  const combined = [...localMatches, ...ol, ...ia, ...gut, ...ws, ...sham, ...cr, ...ax];
  const seen = new Set<string>();
  const out: IslamicPdfBookItem[] = [];
  for (const item of combined) {
    const k = `${item.title.toLowerCase()}::${(item.pdfUrl || item.textUrl || item.sourcePageUrl || item.id).toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
    if (out.length >= limit) break;
  }
  return enrichBooksWithRealCovers(out, 6);
}

// 图书馆 AI 调用的额度记账键（2026-11-30 安全补全）：必须与 checkUserQuota 的
// 键格式一致（user:<id> / guest:<ip>），否则 token 用量记进无人读取的 ip: 桶，
// 日额度检查永远看不见图书馆的 AI 消耗。登录门在 requireLibrarySessionUser
// 里把用户挂到 req 上，这里只读不查（额度拦截由 requireLibraryAiUser 负责，
// 避免同请求重复扣 RPM）。
function libraryAiSubjectKey(req: Request): string {
  const user = (req as any).librarySessionUser as User | undefined;
  return user?.id ? `user:${user.id}` : `guest:${req.ip || 'unknown'}`;
}

async function runFastLibraryAiText(
  req: Request,
  systemInstruction: string,
  prompt: string,
  maxTokens = 900,
  imageBase64?: string,
  speed: 'fast' | 'deep' = 'fast',
  modeOverride?: string
): Promise<string> {
  const cacheKey = !imageBase64
    ? buildLibraryAiCacheKey({ route: 'fast-lib', mode: modeOverride || speed, sys: systemInstruction, prompt })
    : '';
  if (cacheKey) {
    const hit = libraryAiResponseCache.get(cacheKey);
    if (hit?.content) return hit.content;
  }
  const controller = new AbortController();
  const resRef = req.res;
  const onClose = () => {
    if (resRef && !resRef.writableEnded) {
      controller.abort();
    }
  };
  resRef?.once('close', onClose);
  try {
    const res = await runLibraryAiRace({
      prompt,
      systemInstruction,
      imageBase64,
      maxTokens,
      speed,
      mode: modeOverride || (speed === 'fast' && imageBase64 ? 'library-ocr' : 'library-reading'),
      subjectKey: libraryAiSubjectKey(req),
      signal: controller.signal,
    });
    if (res.success && res.content.trim()) {
      const cleaned = filterConfidentialityLeak(res.content.trim()).text;
      if (cacheKey && cleaned) libraryAiResponseCache.set(cacheKey, cleaned);
      return cleaned;
    }
    throw new Error(res.errorMessage || '阅读助手这会儿有点忙，你再点一次试试。');
  } finally {
    resRef?.off('close', onClose);
  }
}

export function registerNoorIslamicLibraryRoutes(
  app: Express,
  store: DataStore,
  getSessionUser?: (req: Request) => User | undefined
): void {
  fs.mkdirSync(PDF_VAULT_DIR, { recursive: true });

  // 每小时检查修复（图书馆深查）：写全站书单/落盘文件/耗 AI 的接口必须登录，
  // 此前访客可直接上传文件注入公开目录、改写任意书章节、触发目录刷新与 AI 调用。
  const requireLibrarySessionUser = (req: Request, res: Response): User | null => {
    const user = getSessionUser?.(req);
    if (!user) {
      res.status(401).json({ success: false, error: '请先登录。' });
      return null;
    }
    (req as any).librarySessionUser = user;
    return user;
  };

  // 用户自传书隔离（2026-12-11）：ownerId 有值时仅本人与 Boss 可见。
  // 书目、文件直链、页图渲染与 OCR 接口共用此门禁；无书目挂接的旧文件保持原行为。
  const isBookVisibleToLibraryViewer = (book: Book | undefined, viewer: User | undefined | null): boolean => {
    if (!book) return false;
    if (!book.ownerId) return true;
    if (!viewer) return false;
    if (book.ownerId === viewer.id) return true;
    try {
      return isBossUser(viewer);
    } catch {
      return false;
    }
  };
  const bookByLocalFilename = (filename: string): Book | undefined => {
    const base = String(filename || '').split('/').pop() || '';
    if (!base) return undefined;
    return (store.books || []).find((b: Book) => {
      const url = String(b.externalReadUrl || '');
      const cover = String(b.coverImage || '');
      return url.endsWith(`/${base}`) || cover.endsWith(`/${base}`);
    });
  };
  const localFileVisibleToLibraryViewer = (filename: string, viewer: User | undefined | null): boolean => {
    const book = bookByLocalFilename(filename);
    if (!book) return true;
    return isBookVisibleToLibraryViewer(book, viewer);
  };

  // 每小时检查修复（2026-11-30 图书馆深查）：耗 AI 的接口补登录门 + 日额度，
  // 此前 8 个接口访客可白嫖 AI 并绕过日额度（与 explain-page 同口径）。
  const requireLibraryAiUser = (req: Request, res: Response): User | null => {
    const user = requireLibrarySessionUser(req, res);
    if (!user) return null;
    const quota = checkUserQuota(user, req.ip || 'unknown');
    if (!quota.allowed) {
      res.status(429).json({ success: false, error: quota.reason || '今天的免费次数用完了，明天会自动恢复。' });
      return null;
    }
    return user;
  };

  // 2026-12-11 Item 7（Boss 定版）：书库查词、翻译与 AI 识字对游客开放，无需登录。
  // 只读不写：游客不挂个人档案，查词/翻译/OCR 结果不写入任何个人记录；私书仍按
  // isBookVisibleToLibraryViewer 隔离（游客看不到别人的私书，见下）。
  // 耗 AI 的接口仍走游客日额度（guest:<ip> 桶：1000 次/天，防刷），与登录用户同口径。
  const optionalLibrarySessionUser = (req: Request): User | null => {
    const user = getSessionUser?.(req) || null;
    if (user) (req as any).librarySessionUser = user;
    return user;
  };

  const requireLibraryAiGuest = (req: Request, res: Response): { user: User | null } | null => {
    const user = optionalLibrarySessionUser(req);
    const quota = checkUserQuota(user, req.ip || 'unknown');
    if (!quota.allowed) {
      res.status(429).json({ success: false, error: quota.reason || '今天的免费次数用完了，明天会自动恢复。' });
      return null;
    }
    return { user };
  };

  // 2026-12-11 AI 全开放：游客可用 AI 功能，但别人自传的私书内容仍不可见。
  // bookId 为空时不拦截（纯文本/图片入参）；bookId 指向私书且查看者非本人/Boss 时 404（不泄露存在性）。
  const assertAiBookVisible = (req: Request, res: Response, bookId: unknown): boolean => {
    const id = typeof bookId === 'string' ? bookId.trim() : '';
    if (!id) return true;
    const book = (store.books || []).find((b: Book) => b.id === id);
    if (!book) return true;
    const viewer = (req as any).librarySessionUser as User | undefined | null;
    if (isBookVisibleToLibraryViewer(book, viewer ?? null)) return true;
    res.status(404).json({ success: false, error: '这本书不存在。' });
    return false;
  };

  // 与 server.ts verifyMutationOrigin 同口径的来源校验（写接口防跨站伪造）。
  const verifyLibraryMutationOrigin = (req: Request, res: Response): boolean => {
    const authHeader = String(req.headers.authorization || '').trim();
    if (authHeader.startsWith('Bearer ') && authHeader.length > 12) return true;
    if (String(req.headers['x-requested-with'] || '').trim()) return true;
    const origin = String(req.headers.origin || '').trim();
    if (!origin) return true;
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const expectedHost = String(
        (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || ''
      ).toLowerCase();
      if (expectedHost && originHost === expectedHost) return true;
    } catch {}
    res.status(403).json({ success: false, error: 'Invalid request origin.' });
    return false;
  };

  // Daily AI-Rotated Library Catalog (50+ real-cover books/discipline + distinct daily exhibitions)
  app.get('/api/library/daily-catalog', async (_req: Request, res: Response) => {
    try {
      const dateKey = getTodayDateKey();
      const cached = loadDailyLibraryCatalogFromDisk();
      if (cached && cached.dateKey === dateKey) {
        return res.json({ success: true, ...cached });
      }

      const fallback = loadAnyDailyLibraryCatalogFromDisk();
      const refreshPromise = refreshDailyLibraryCatalog(store, false);
      refreshPromise.catch(() => {});

      if (fallback) {
        const quickFresh = await Promise.race([
          refreshPromise,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
        ]);
        if (quickFresh) {
          return res.json({ success: true, ...quickFresh });
        }
        return res.json({
          success: true,
          ...fallback,
          stale: fallback.dateKey !== dateKey,
          refreshing: true,
        });
      }

      const fresh = await Promise.race([
        refreshPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 18000)),
      ]);
      if (fresh) {
        return res.json({ success: true, ...fresh });
      }
      return res.status(503).json({
        success: false,
        error: '每日馆藏编目正在同步中，请稍候刷新。',
      });
    } catch (err: any) {
      const fallback = loadAnyDailyLibraryCatalogFromDisk();
      if (fallback) {
        return res.json({ success: true, ...fallback, stale: true });
      }
      return res.status(503).json({
        success: false,
        error: err?.message || '每日馆藏编目正在同步中，请稍候刷新。',
      });
    }
  });

  app.post('/api/library/daily-catalog/refresh', async (req: Request, res: Response) => {
    if (!requireLibrarySessionUser(req, res)) return;
    try {
      const fresh = await refreshDailyLibraryCatalog(store, true);
      return res.json({ success: true, ...fresh });
    } catch (err: any) {
      return res.status(503).json({
        success: false,
        error: err?.message || 'AI 后台自动爬取换新暂时不可用，请稍后重试。',
      });
    }
  });

  // Safe real-cover proxy + automatic OpenLibrary / Archive.org cover lookup fallback
  const COVER_HOST_ALLOWLIST = [
    'covers.openlibrary.org',
    'archive.org',
    'www.gutenberg.org',
    'books.google.com',
    'upload.wikimedia.org',
    'i.ytimg.com',
    'i0.hdslb.com',
    'i1.hdslb.com',
    'i2.hdslb.com',
  ];
  const isAllowedCoverHost = (rawUrl: string): boolean => {
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
      const host = u.hostname.toLowerCase();
      return COVER_HOST_ALLOWLIST.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
    } catch {
      return false;
    }
  };

  app.get('/api/library/cover-proxy', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const title = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const author = typeof req.query.author === 'string' ? req.query.author.trim() : '';

    const tryFetchImage = async (targetUrl: string): Promise<{ buf: Buffer; contentType: string } | null> => {
      if (!targetUrl || !isAllowedCoverHost(targetUrl)) return null;
      try {
        const resp = await fetch(targetUrl, {
          headers: { 'User-Agent': 'EarthOne/1.0 (library-cover)', Accept: 'image/*' },
          redirect: 'follow',
          signal: AbortSignal.timeout(4500),
        });
        if (!resp.ok) return null;
        const ct = String(resp.headers.get('content-type') || '').toLowerCase();
        if (!ct.startsWith('image/')) return null;
        const ab = await resp.arrayBuffer();
        const buf = Buffer.from(ab);
        // Reject OpenLibrary 1x1 transparent GIF/PNG placeholders (< 300 bytes)
        if (buf.byteLength < 300) return null;
        return { buf, contentType: ct.split(';')[0] };
      } catch {
        return null;
      }
    };

    let image = rawUrl ? await tryFetchImage(rawUrl) : null;
    if (!image && title) {
      const resolvedUrl = await resolveRealBookCoverUrl(title, author);
      if (resolvedUrl && resolvedUrl !== rawUrl) {
        image = await tryFetchImage(resolvedUrl);
      }
    }

    if (!image) {
      return res.status(404).end();
    }
    res.setHeader('Content-Type', image.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(image.buf);
  });

  // Non-blocking startup self-healer: upgrade any previously saved 1-page Archive.org cover PDF (e.g. 00_98991.pdf)
  // to the real multi-hundred-page Volume 1 PDF stream so users never hit a 1-page stub.
  void (async () => {
    let changed = false;
    for (const book of store.books) {
      if (book.formatType !== 'pdf') continue;
      const src = String(book.sourceUrl || '');
      const iaMatch = src.match(/archive\.org\/details\/([^/?#]+)/i);
      const localMatch = String(book.externalReadUrl || '').match(/^\/api\/library\/local-pdfs\/([a-zA-Z0-9_-]+\.pdf)$/);
      if (!iaMatch || !localMatch) continue;
      const localPath = path.join(PDF_VAULT_DIR, localMatch[1]);
      try {
        const stat = fs.existsSync(localPath) ? fs.statSync(localPath) : null;
        if (stat && stat.size > 1.5 * 1024 * 1024) continue; // already a full multi-page book
        const iaId = decodeURIComponent(iaMatch[1]);
        const metaRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(iaId)}/files`, {
          headers: { 'User-Agent': 'EarthOne-Library/1.0' },
          signal: AbortSignal.timeout(7000),
        });
        if (!metaRes.ok) continue;
        const meta: any = await metaRes.json();
        const files: any[] = Array.isArray(meta?.result) ? meta.result : [];
        const pdfs = files.filter(
          (f) => typeof f?.name === 'string' && /\.pdf$/i.test(f.name) && !/encrypted/i.test(String(f.format || '')) && Number(f.size || 0) > 20 * 1024
        );
        const maxSz = Math.max(0, ...pdfs.map((f) => Number(f.size || 0)));
        const realPdfs = pdfs.filter((f) => {
          const base = String(f.name).split('/').pop() || '';
          if (/^0{2,}[_\-.\s]|^0+\.pdf$|cover|ghilaf|front/i.test(base)) return false;
          if (maxSz > 2.5 * 1024 * 1024 && Number(f.size || 0) < 1.4 * 1024 * 1024) return false;
          return true;
        });
        const nonText = realPdfs.filter((f) => !/_text\.pdf$/i.test(String(f.name)));
        const pool = nonText.length > 0 ? nonText : realPdfs;
        pool.sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
        if (pool[0]) {
          const realUrl = `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(pool[0].name)}`;
          book.externalReadUrl = buildStreamUrl(realUrl, book.title, false, 'pdf');
          changed = true;
        }
      } catch {
        // non-fatal startup check
      }
    }
    if (changed) {
      store.saveToDisk();
    }
  })().catch((err) => {
    console.warn('[NoorLibrary] startup cover self-healer failed (non-fatal):', err);
  });

  const resolveShelfUserId = (req: Request): string => {
    return getSessionUser?.(req)?.id || 'guest';
  };

  // 1. Global Islamic & World Books Search API (Backend also retains quran/audios/videos/articles/khotab/fatwa for admin/backend use)
  app.get('/api/library/islamic/books', async (req: Request, res: Response) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const rawLang = typeof req.query.lang === 'string' ? req.query.lang.trim().toLowerCase() : 'ar';
      const lang: 'ar' | 'zh' | 'en' | 'all' =
        rawLang === 'zh' || rawLang === 'en' || rawLang === 'all' ? rawLang : 'ar';
      const category = normalizeContentType(typeof req.query.type === 'string' ? req.query.type : 'books');
      const page = Number(req.query.page || 1) || 1;
      const limit = Number(req.query.limit || 24) || 24;

      const result = await queryNoorIslamicPdfs({
        query: q,
        lang,
        category,
        page,
        limit,
        store,
        userId: resolveShelfUserId(req),
      });
      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(502).json({
        success: false,
        error: err?.message || '全球书库检索失败，请稍后重试。',
      });
    }
  });

  // 2. CORS-free Same-Origin Streaming & Direct Download Proxy
  app.get('/api/library/pdf-stream', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const wantsDownload = req.query.download === '1' || req.query.download === 'true';
    const rawFilename = typeof req.query.filename === 'string' ? req.query.filename.trim() : '';
    const explicitExt = typeof req.query.ext === 'string' ? req.query.ext.trim() : undefined;

    if (!rawUrl || !isAllowedPdfRemoteUrl(rawUrl)) {
      return res.status(400).json({
        success: false,
        error: '仅允许代理受信任的世界开放图书馆 HTTPS 资源链接。',
      });
    }

    try {
      const ext = guessExtension(rawUrl, explicitExt);
      const headers: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: '*/*',
      };
      if (typeof req.headers.range === 'string') {
        headers.Range = req.headers.range;
      }

      const upstream = await fetch(rawUrl, {
        headers,
        redirect: 'follow',
        signal: AbortSignal.timeout(25000),
      });

      if (!upstream.ok && upstream.status !== 206) {
        return res.status(upstream.status).json({
          success: false,
          error: `远程来源返回状态 ${upstream.status}，请尝试前往原站查看。`,
        });
      }

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') && ext === 'pdf') {
        return res.status(422).json({
          success: false,
          error: '该来源返回了网页验证页而非直接 PDF 文件，请先在原站下载后通过「导入本地 PDF」加入书架。',
        });
      }

      res.status(upstream.status);
      res.setHeader('Content-Type', ext === 'pdf' ? 'application/pdf' : ct || mimeTypeForExt(ext));
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('Accept-Ranges', 'bytes');

      const contentLen = upstream.headers.get('content-length');
      if (contentLen) res.setHeader('Content-Length', contentLen);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);

      const rawBase = rawFilename || path.basename(new URL(rawUrl).pathname) || `resource.${ext}`;
      res.setHeader('Content-Disposition', buildContentDisposition(rawBase, wantsDownload, ext));

      if (!upstream.body) {
        const buf = Buffer.from(await upstream.arrayBuffer());
        return res.end(buf);
      }

      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) res.write(Buffer.from(value));
      }
      res.end();
    } catch (err: any) {
      if (!res.headersSent) {
        res.status(502).json({
          success: false,
          error: `文件读取超时或连接中断：${err?.message || '未知错误'}`,
        });
      } else {
        res.end();
      }
    }
  });

  // 2b. Direct Same-Origin Archive.org PDF Range Streamer (/api/library/ia-pdf-stream)
  app.all('/api/library/ia-pdf-stream', async (req: Request, res: Response) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.status(405).json({ success: false, error: 'Method not allowed' });
    }
    const identifier = typeof req.query.identifier === 'string' ? req.query.identifier.trim() : '';
    const requestedFile = typeof req.query.file === 'string' ? req.query.file.trim() : '';
    const rawTitle = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const wantsDownload = req.query.download === '1' || req.query.download === 'true';

    if (!identifier || !/^[A-Za-z0-9._-]+$/.test(identifier)) {
      return res.status(400).json({ success: false, error: 'Invalid Archive.org identifier' });
    }

    const sanitizeArchiveFilePath = (f: string): string | null => {
      const clean = String(f || '').replace(/^\/+/, '').trim();
      if (!clean || clean.includes('..') || !/\.pdf$/i.test(clean)) return null;
      return clean;
    };

    let targetFile = sanitizeArchiveFilePath(requestedFile);
    if (!targetFile) {
      targetFile = await resolveBestArchivePdfFile(identifier);
    }
    if (!targetFile) {
      return res.status(404).json({
        success: false,
        error: '该馆藏暂无可直读的公开 PDF 全本文件。',
      });
    }

    const buildArchiveDownloadUrl = (filePath: string) => {
      const encodedPath = filePath
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');
      return `https://archive.org/download/${encodeURIComponent(identifier)}/${encodedPath}`;
    };

    const fetchArchivePdf = async (filePath: string) => {
      const reqHeaders: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/pdf,*/*',
      };
      if (typeof req.headers.range === 'string' && req.method === 'GET') {
        reqHeaders.Range = req.headers.range;
      }
      return fetch(buildArchiveDownloadUrl(filePath), {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: reqHeaders,
        redirect: 'follow',
        signal: AbortSignal.timeout(25000),
      });
    };

    try {
      let upstream = await fetchArchivePdf(targetFile);
      const initialCt = (upstream.headers.get('content-type') || '').toLowerCase();
      if (
        (upstream.status === 404 || upstream.status === 410 || initialCt.includes('text/html')) &&
        requestedFile
      ) {
        const resolvedFallback = await resolveBestArchivePdfFile(identifier);
        if (resolvedFallback && resolvedFallback !== targetFile) {
          targetFile = resolvedFallback;
          upstream = await fetchArchivePdf(targetFile);
        }
      }

      if (!upstream.ok && upstream.status !== 206) {
        return res.status(upstream.status === 404 ? 404 : 502).json({
          success: false,
          error: `远程馆藏响应 ${upstream.status}，请稍后重试。`,
        });
      }

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) {
        return res.status(422).json({
          success: false,
          error: '该卷册暂受来源借阅限制，无法直接流式加载。',
        });
      }

      res.status(upstream.status);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('Accept-Ranges', 'bytes');

      const contentLen = upstream.headers.get('content-length');
      if (contentLen) res.setHeader('Content-Length', contentLen);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);

      const fallbackBase = path.basename(targetFile) || `${identifier}.pdf`;
      res.setHeader('Content-Disposition', buildContentDisposition(rawTitle || fallbackBase, wantsDownload, 'pdf'));

      if (req.method === 'HEAD' || !upstream.body) {
        if (req.method === 'HEAD') return res.end();
        const buf = Buffer.from(await upstream.arrayBuffer());
        return res.end(buf);
      }

      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) res.write(Buffer.from(value));
      }
      res.end();
    } catch (err: any) {
      if (!res.headersSent) {
        res.status(502).json({
          success: false,
          error: `PDF 流式载入超时：${err?.message || '网络波动'}`,
        });
      } else {
        res.end();
      }
    }
  });

  // 3. Download PDF or Full-Text Book Directly into Website Vault & Automatically Add to "我的书架"
  const handleSaveToBookshelf = async (req: Request, res: Response) => {
    const sessionUser = requireLibrarySessionUser(req, res);
    if (!sessionUser) return;
    const userId = sessionUser.id;
    const {
      pdfUrl,
      textUrl,
      title,
      author,
      description,
      fullText,
      language,
      sourcePageUrl,
      coverImage,
    } = req.body || {};

    const cleanTitle = String(title || 'كتاب إسلامي').trim().slice(0, 180);
    const cleanAuthor = String(author || 'علماء التراث الإسلامي').trim().slice(0, 120);
    const cleanLang = language === 'zh' || language === 'en' ? language : 'ar';

    // Path A: Download actual PDF binary into /data/pdfs/ & add to user's Bookshelf
    if (typeof pdfUrl === 'string' && pdfUrl.trim()) {
      let effectivePdfUrl = pdfUrl.trim();
      // Auto-upgrade Archive.org 1-page cover sheets (e.g. /download/{id}/00_98991.pdf) to real Volume 1 content PDF
      const iaMatch =
        effectivePdfUrl.match(/archive\.org\/download\/([^/?#]+)\/([^/?#]+\.pdf)/i) ||
        String(sourcePageUrl || '').match(/archive\.org\/details\/([^/?#]+)/i);
      if (iaMatch) {
        const iaId = decodeURIComponent(iaMatch[1]);
        const currentFile = iaMatch[2] ? decodeURIComponent(iaMatch[2]) : '';
        if (!currentFile || /^0{2,}[_\-.\s]/i.test(currentFile) || /cover|ghilaf/i.test(currentFile)) {
          try {
            const metaRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(iaId)}/files`, {
              headers: { 'User-Agent': 'EarthOne-Library/1.0' },
              signal: AbortSignal.timeout(6000),
            });
            if (metaRes.ok) {
              const meta: any = await metaRes.json();
              const files: any[] = Array.isArray(meta?.result) ? meta.result : [];
              const pdfs = files.filter(
                (f) => typeof f?.name === 'string' && /\.pdf$/i.test(f.name) && !/encrypted/i.test(String(f.format || '')) && Number(f.size || 0) > 20 * 1024
              );
              const maxSz = Math.max(0, ...pdfs.map((f) => Number(f.size || 0)));
              const realPdfs = pdfs.filter((f) => {
                const base = String(f.name).split('/').pop() || '';
                if (/^0{2,}[_\-.\s]|^0+\.pdf$|cover|ghilaf|front/i.test(base)) return false;
                if (maxSz > 2.5 * 1024 * 1024 && Number(f.size || 0) < 1.4 * 1024 * 1024) return false;
                return true;
              });
              const nonText = realPdfs.filter((f) => !/_text\.pdf$/i.test(String(f.name)));
              const chosenPool = nonText.length > 0 ? nonText : realPdfs;
              chosenPool.sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
              if (chosenPool[0]) {
                effectivePdfUrl = `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(chosenPool[0].name)}`;
              }
            }
          } catch {
            // keep original url if metadata lookup fails
          }
        }
      }

      if (effectivePdfUrl.startsWith('/api/library/local-pdfs/')) {
        const existingLocal = store.books.find((b: Book) => b.externalReadUrl === effectivePdfUrl);
        if (existingLocal) {
          const shelfItem = store.addToBookShelf(userId, existingLocal.id, 'reading');
          return res.json({
            success: true,
            book: existingLocal,
            shelfItem,
            localPdfUrl: effectivePdfUrl,
            downloadUrl: `${effectivePdfUrl}?download=1&filename=${encodeURIComponent(existingLocal.title)}`,
          });
        }
      }

      if (!isAllowedPdfRemoteUrl(effectivePdfUrl)) {
        return res.status(400).json({ success: false, error: '无效或不受信任的 PDF 下载地址。' });
      }

      try {
        const upstream = await fetch(effectivePdfUrl, {
          headers: {
            'User-Agent': 'EarthOne-Library/1.0 (+https://earthone.world)',
            Accept: 'application/pdf,*/*',
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(35000),
        });
        if (!upstream.ok) {
          return res.status(502).json({ success: false, error: `下载失败 (HTTP ${upstream.status})` });
        }
        const ct = (upstream.headers.get('content-type') || '').toLowerCase();
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (ct.includes('text/html') || buf.byteLength < 1024 || !buf.subarray(0, 8).toString('ascii').includes('%PDF')) {
          return res.status(422).json({
            success: false,
            error: '远程地址未返回标准 PDF 文件，建议下载后通过「导入本地 PDF」加入书架。',
          });
        }
        if (buf.byteLength > 45 * 1024 * 1024) {
          // For very large multi-hundred-page books (>45MB), link directly via range-streaming proxy instead of failing!
          const hash = crypto.createHash('sha1').update(effectivePdfUrl).digest('hex').slice(0, 12);
          const streamUrl = buildStreamUrl(effectivePdfUrl, cleanTitle, false, 'pdf');
          let book = store.books.find((b: Book) => b.externalReadUrl === streamUrl || b.sourceUrl === (sourcePageUrl || effectivePdfUrl));
          if (!book) {
            book = {
              id: `book_pdf_${hash}`,
              title: cleanTitle,
              author: cleanAuthor,
              category: 'islamic_studies',
              language: cleanLang,
              year: new Date().getFullYear().toString(),
              source: 'Open Access',
              sourceUrl: typeof sourcePageUrl === 'string' && sourcePageUrl ? sourcePageUrl : effectivePdfUrl,
              externalReadUrl: streamUrl,
              formatType: 'pdf',
              textAvailability: 'full_text',
              coverImage: typeof coverImage === 'string' && coverImage.startsWith('/') ? coverImage : '/assets/library/cover-arabian-nights.webp',
              description: String(description || '已加入 ONE 书架的高清流式原版 PDF 书籍，支持秒开翻页与 AI 伴读。').slice(0, 420),
              readProgress: 0,
              chapters: [],
            };
            store.books.unshift(book);
          }
          const shelfItem = store.addToBookShelf(userId, book.id, 'reading');
          store.saveToDisk();
          return res.json({
            success: true,
            book,
            shelfItem,
            localPdfUrl: streamUrl,
            downloadUrl: buildStreamUrl(effectivePdfUrl, book.title, true, 'pdf'),
          });
        }

        const hash = crypto.createHash('sha1').update(effectivePdfUrl).digest('hex').slice(0, 12);
        const filename = `islamic_${hash}.pdf`;
        fs.writeFileSync(path.join(PDF_VAULT_DIR, filename), buf);

        const localUrl = `/api/library/local-pdfs/${filename}`;
        let book = store.books.find(
          (b: Book) => b.externalReadUrl === localUrl || b.sourceUrl === (sourcePageUrl || effectivePdfUrl)
        );
        if (book) {
          book.externalReadUrl = localUrl;
        }
        if (!book) {
          book = {
            id: `book_pdf_${hash}`,
            title: cleanTitle,
            author: cleanAuthor,
            category: 'islamic_studies',
            language: cleanLang,
            year: new Date().getFullYear().toString(),
            source: 'Open Access',
            sourceUrl: typeof sourcePageUrl === 'string' && sourcePageUrl ? sourcePageUrl : effectivePdfUrl,
            externalReadUrl: localUrl,
            formatType: 'pdf',
            textAvailability: 'full_text',
            coverImage:
              typeof coverImage === 'string' && coverImage.startsWith('/')
                ? coverImage
                : '/assets/library/cover-arabian-nights.webp',
            description: String(
              description || '已直接下载到 ONE 网站书架的原版 PDF，支持 AI 逐页讲解与点词查义。'
            ).slice(0, 420),
            readProgress: 0,
            chapters: [],
          };
          store.books.unshift(book);
        }

        const shelfItem = store.addToBookShelf(userId, book.id, 'reading');
        store.saveToDisk();

        return res.json({
          success: true,
          book,
          shelfItem,
          localPdfUrl: localUrl,
          downloadUrl: `${localUrl}?download=1&filename=${encodeURIComponent(book.title)}`,
          sizeBytes: buf.byteLength,
        });
      } catch (err: any) {
        return res.status(502).json({ success: false, error: err?.message || 'PDF 下载到书架失败，请稍后重试。' });
      }
    }

    // Path B: Full-text open book (e.g. Gutenberg plain text) -> download & split into readable chapters directly on Bookshelf!
    let downloadedText = String(fullText || '').trim();
    if (!downloadedText && typeof textUrl === 'string' && isAllowedPdfRemoteUrl(textUrl)) {
      try {
        const txtRes = await fetch(textUrl, {
          headers: { 'User-Agent': 'EarthOne-Library/1.0' },
          signal: AbortSignal.timeout(18000),
        });
        if (txtRes.ok) {
          downloadedText = (await txtRes.text()).slice(0, 350_000).trim();
        }
      } catch {}
    }

    const keySeed = String(sourcePageUrl || textUrl || cleanTitle);
    const hash = crypto.createHash('sha1').update(keySeed).digest('hex').slice(0, 12);
    const bookId = `book_global_${hash}`;
    const bodyText = downloadedText || String(description || cleanTitle).trim();

    // Split long full text cleanly into ~4500-char chapters for smooth Apple Books pagination
    const chapters: Array<{ id: string; title: string; content: string }> = [];
    if (bodyText.length > 5000) {
      const chunkSize = 4800;
      for (let i = 0; i < Math.min(bodyText.length, 240_000); i += chunkSize) {
        const idx = chapters.length + 1;
        chapters.push({
          id: `ch_${idx}`,
          title: `第 ${idx} 部分`,
          content: bodyText.slice(i, i + chunkSize).trim(),
        });
      }
    } else {
      chapters.push({ id: 'ch_1', title: cleanTitle, content: bodyText });
    }

    let book = store.books.find((b: Book) => b.id === bookId);
    if (!book) {
      book = {
        id: bookId,
        title: cleanTitle,
        author: cleanAuthor,
        category: cleanLang === 'ar' ? 'islamic_studies' : 'literature',
        language: cleanLang,
        year: new Date().getFullYear().toString(),
        source: 'Open Access',
        sourceUrl: typeof sourcePageUrl === 'string' && sourcePageUrl ? sourcePageUrl : 'https://www.gutenberg.org/',
        formatType: 'text',
        textAvailability: 'full_text',
        coverImage:
          typeof coverImage === 'string' && coverImage.startsWith('/')
            ? coverImage
            : '/assets/library/cover-arabian-nights.webp',
        description: String(description || '已下载到 ONE 网站书架的原著全文，支持 AI 逐页讲解与点词查义。').slice(0, 420),
        readProgress: 0,
        chapters,
      };
      store.books.unshift(book);
    }

    const shelfItem = store.addToBookShelf(userId, book.id, 'reading');
    store.saveToDisk();

    return res.json({
      success: true,
      book,
      shelfItem,
      isTextBook: true,
    });
  };

  app.post('/api/library/islamic/save-pdf', handleSaveToBookshelf);
  app.post('/api/library/islamic/save-to-shelf', handleSaveToBookshelf);

  // 4. Upload Local PDF / Markdown (.md) / Text (.txt) directly into Website Bookshelf
  //    Supports pre-converted full-book electronic chapters + cover thumbnail so users never click page-by-page!
  const handleLocalBookUpload = (req: Request, res: Response) => {
    const sessionUser = requireLibrarySessionUser(req, res);
    if (!sessionUser) return;
    const userId = sessionUser.id;
    const {
      title,
      author,
      language,
      category,
      fileBase64,
      filename: originalFilename,
      chapters: incomingChapters,
      coverImageBase64,
      pageCount,
      cleanPages,
      description: incomingDescription,
      publisher: incomingPublisher,
      year: incomingYear,
      duplicatePolicy: rawDuplicatePolicy,
      expectedOwnerId,
    } = req.body || {};

    if (typeof expectedOwnerId === 'string' && expectedOwnerId.trim() && expectedOwnerId.trim() !== userId) {
      return res.status(403).json({ success: false, error: '账户已切换，请刷新图书馆后重新导入。' });
    }

    const duplicatePolicy: 'detect' | 'keep_both' | 'use_existing' | 'preserve_distinct' | 'legacy' =
      rawDuplicatePolicy === 'detect' || rawDuplicatePolicy === 'keep_both' || rawDuplicatePolicy === 'use_existing' || rawDuplicatePolicy === 'preserve_distinct'
        ? rawDuplicatePolicy
        : 'legacy';

    const hasIncomingChapters = Array.isArray(incomingChapters) && incomingChapters.some((c: any) => c && typeof c.content === 'string' && c.content.trim().length > 0);
    if ((typeof fileBase64 !== 'string' || fileBase64.length < 4) && !hasIncomingChapters) {
      return res.status(400).json({ success: false, error: '请选择有效的书籍或文档文件。' });
    }
    try {
      fs.mkdirSync(PDF_VAULT_DIR, { recursive: true });
      const lowerName = String(originalFilename || '').toLowerCase();
      const isTextOrMd = lowerName.endsWith('.md') || lowerName.endsWith('.markdown') || lowerName.endsWith('.txt');
      const cleanB64 = typeof fileBase64 === 'string' ? fileBase64.replace(/^data:[^;]+;base64,/, '').trim() : '';
      const buf = cleanB64
        ? Buffer.from(cleanB64, 'base64')
        : Buffer.from(JSON.stringify(incomingChapters || []), 'utf8');

      if (buf.byteLength > 48 * 1024 * 1024) {
        return res.status(413).json({ success: false, error: '单个文件不能超过 48MB。' });
      }

      const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);
      const derivedTitle =
        String(title || '').trim() ||
        String(originalFilename || '导入文档').replace(/\.[a-z0-9]{1,12}$/i, '').trim();
      const normalizedTitle = derivedTitle.toLowerCase().replace(/\s+/g, ' ');
      const normalizedAuthor = String(author || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const cleanLang =
        language === 'zh' || language === 'en' || language === 'ar'
          ? language
          : /[\u0600-\u06FF]/.test(derivedTitle)
            ? 'ar'
            : /[\u4E00-\u9FFF]/.test(derivedTitle)
              ? 'zh'
              : 'en';
      const validCategories = ['literature', 'history', 'philosophy', 'science', 'religion', 'islamic_studies', 'education', 'computer_science'];
      const resolvedCategory: Book['category'] =
        typeof category === 'string' && validCategories.includes(category)
          ? (category as Book['category'])
          : cleanLang === 'ar'
            ? 'islamic_studies'
            : 'literature';
      const safePublisher = typeof incomingPublisher === 'string' && incomingPublisher.trim()
        ? incomingPublisher.trim().slice(0, 120)
        : undefined;
      const safeYear = typeof incomingYear === 'string' && incomingYear.trim()
        ? incomingYear.trim().slice(0, 24)
        : new Date().getFullYear().toString();
      const nowIso = new Date().toISOString();

      const findDuplicateBook = (baseId: string): Book | undefined => {
        const byId = store.books.find((b: Book) => b.id === baseId);
        // 别人的自传书（ownerId 非本人）不算重复：既不复用也不覆盖，各自独立。
        if (byId && (!byId.ownerId || byId.ownerId === userId)) return byId;
        if (normalizedTitle.length >= 2) {
          return store.books.find((b: Book) => {
            if (b.ownerId && b.ownerId !== userId) return false;
            const bt = String(b.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
            const ba = String(b.author || '').trim().toLowerCase().replace(/\s+/g, ' ');
            return bt === normalizedTitle && (!normalizedAuthor || !ba || ba === normalizedAuthor);
          });
        }
        return undefined;
      };

      const resolveNonDestructiveId = (baseId: string): { id: string; existing?: Book; shortCircuit?: boolean } => {
        // Account-scoped IDs prevent identical uploads from different users
        // colliding in the global book array or local PDF/EPUB vault.
        const privateBaseId = ownerScopedBookId(baseId, userId);
        const existing = findDuplicateBook(privateBaseId);
        if (!existing) return { id: privateBaseId };
        if (duplicatePolicy === 'preserve_distinct') {
          // Reuse an exact same-file identity; do not merge different editions
          // merely because title and author metadata happen to match.
          if (existing.id === privateBaseId) return { id: privateBaseId, existing, shortCircuit: true };
          return { id: privateBaseId };
        }
        if (duplicatePolicy === 'detect') {
          return { id: existing.id, existing, shortCircuit: true };
        }
        if (duplicatePolicy === 'use_existing') {
          return { id: existing.id, existing, shortCircuit: true };
        }
        if (duplicatePolicy === 'keep_both') {
          return { id: `${privateBaseId}_${Date.now().toString(36)}` };
        }
        // Legacy callers still receive an owner-scoped ID; never fall back to a
        // global hash that another account can overwrite.
        return { id: privateBaseId, existing };
      };

      // Save optional Page-1 cover thumbnail to disk so store.json stays lean
      let coverUrl = cleanLang === 'ar' ? '/assets/library/cover-arabian-nights.webp' : '/assets/library/cover-little-prince.webp';
      if (typeof coverImageBase64 === 'string' && coverImageBase64.startsWith('data:image/')) {
        try {
          const imgB64 = coverImageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
          const imgBuf = Buffer.from(imgB64, 'base64');
          if (imgBuf.byteLength > 200 && imgBuf.byteLength < 2 * 1024 * 1024) {
            const coverName = `cover_${hash}.jpg`;
            fs.writeFileSync(path.join(PDF_VAULT_DIR, coverName), imgBuf);
            coverUrl = `/api/library/local-covers/${coverName}`;
          }
        } catch {
          // Keep default cover gracefully
        }
      }

      const isPdfBinary = buf.byteLength >= 8 && buf.subarray(0, 8).toString('ascii').includes('%PDF');
      const isZipBinary = buf.byteLength >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
      const isEpub =
        !isPdfBinary &&
        (lowerName.endsWith('.epub') || String((req.body || {}).mimeType || '').toLowerCase().includes('epub')) &&
        isZipBinary;

      // Universal pre-structured non-PDF / non-EPUB files (DOCX, ODT, HTML, FB2, RTF, CSV, Code, ZIP/APK, Binary, etc.)
      if (!isPdfBinary && !isEpub && hasIncomingChapters) {
        const dup = resolveNonDestructiveId(`book_upload_doc_${hash}`);
        if (dup.shortCircuit && dup.existing) {
          const shelfItem = duplicatePolicy === 'use_existing'
            ? store.addToBookShelf(userId, dup.existing.id, 'reading')
            : store.getBookShelfItem(userId, dup.existing.id);
          return res.json({
            success: true,
            duplicateDetected: duplicatePolicy === 'detect',
            book: dup.existing,
            existingBook: dup.existing,
            shelfItem,
            isTextBook: true,
          });
        }
        const cleanUniversalChapters = (incomingChapters as any[])
          .filter((c) => c && typeof c.content === 'string' && c.content.trim().length > 0)
          .slice(0, 300)
          .map((c, idx) => ({
            id: typeof c.id === 'string' && c.id.trim() ? c.id.trim().slice(0, 64) : `ch_${idx + 1}`,
            title: sanitizeImportedChapterTitle(typeof c.title === 'string' ? c.title.slice(0, 140) : '', `第 ${idx + 1} 节`),
            content: String(c.content).replace(/\u0000/g, '').replace(/\r\n/g, '\n').trim(),
          }))
          .filter((c) => c.content.length > 0);

        const newBook: Book = {
          id: dup.id,
          title: sanitizeImportedChapterTitle(derivedTitle, derivedTitle).slice(0, 180),
          author: String(author || '本地导入').trim().slice(0, 120),
          category: resolvedCategory,
          language: cleanLang,
          year: safeYear,
          publisher: safePublisher,
          importedAt: nowIso,
          ownerId: userId, // 用户自传书：仅本人与 Boss 可见
          source: 'Open Access',
          formatType: 'text',
          textAvailability: 'full_text',
          coverImage: coverUrl,
          description:
            typeof incomingDescription === 'string' && incomingDescription.trim()
              ? incomingDescription.trim().slice(0, 260)
              : `已整本精排（共 ${cleanUniversalChapters.length} 节），支持排版阅读与 ONE AI 智能伴读。`,
          readProgress: 0,
          chapters: cleanUniversalChapters,
        };

        const existingIdx = store.books.findIndex((b: Book) => b.id === newBook.id);
        if (existingIdx !== -1) store.books[existingIdx] = { ...newBook, ownerId: store.books[existingIdx].ownerId ?? newBook.ownerId }; // 复写不改变原书的可见性：公开书不被一次重传变私有，私书不被公开化
        else store.books.unshift(newBook);
        const shelfItem = store.addToBookShelf(userId, newBook.id, 'reading');
        store.saveToDisk();

        return res.json({
          success: true,
          book: newBook,
          shelfItem,
          isTextBook: true,
        });
      }

      if (isTextOrMd) {
        const dup = resolveNonDestructiveId(`book_upload_txt_${hash}`);
        if (dup.shortCircuit && dup.existing) {
          const shelfItem = duplicatePolicy === 'use_existing'
            ? store.addToBookShelf(userId, dup.existing.id, 'reading')
            : store.getBookShelfItem(userId, dup.existing.id);
          return res.json({
            success: true,
            duplicateDetected: duplicatePolicy === 'detect',
            book: dup.existing,
            existingBook: dup.existing,
            shelfItem,
            isTextBook: true,
          });
        }
        const rawTextContent = buf.toString('utf8').trim();
        if (!rawTextContent) {
          return res.status(400).json({ success: false, error: '文件内容为空。' });
        }
        const mdSections = rawTextContent.split(/\n(?=#{1,2}\s+)/).filter((s) => s.trim().length > 0);
        const textContent = sanitizeImportedBookText(rawTextContent, { preserveBlankLines: true });
        if (!textContent) {
          return res.status(400).json({ success: false, error: '文件内容为空。' });
        }
        let chapters: Array<{ id: string; title: string; content: string }>;
        if (mdSections.length >= 2) {
          chapters = mdSections
            .slice(0, 200)
            .map((sec, idx) => {
              const firstLine = sanitizeImportedChapterTitle(
                sec.split('\n')[0].replace(/^#+\s*/, '').trim(),
                `第 ${idx + 1} 节`
              );
              const body = sanitizeImportedBookText(
                sec.replace(/^#+\s*[^\n]*\n?/, '').trim() || sec.trim(),
                { preserveBlankLines: true }
              );
              return {
                id: `ch_${idx + 1}`,
                title: firstLine,
                content: body,
              };
            })
            .filter((ch) => ch.content.length > 0);
        } else {
          const rawParas = textContent.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
          const units = rawParas.length >= 3 ? rawParas : textContent.split(/\n+/).map((p) => p.trim()).filter(Boolean);
          chapters = [];
          let chunk = '';
          let idx = 1;
          for (const u of units) {
            if (chunk.length > 0 && chunk.length + u.length > 2800) {
              chapters.push({ id: `ch_${idx}`, title: `第 ${idx} 节`, content: chunk.trim() });
              idx += 1;
              chunk = u;
            } else {
              chunk = chunk ? `${chunk}\n\n${u}` : u;
            }
          }
          if (chunk.trim()) {
            chapters.push({
              id: `ch_${idx}`,
              title: idx === 1 ? sanitizeImportedChapterTitle(derivedTitle, derivedTitle) : `第 ${idx} 节`,
              content: chunk.trim(),
            });
          }
        }

        const newBook: Book = {
          id: dup.id,
          title: sanitizeImportedChapterTitle(derivedTitle, derivedTitle).slice(0, 180),
          author: String(author || '本地导入电子书').trim().slice(0, 120),
          category: resolvedCategory,
          language: cleanLang,
          year: safeYear,
          publisher: safePublisher,
          importedAt: nowIso,
          ownerId: userId, // 用户自传书：仅本人与 Boss 可见
          source: 'Open Access',
          formatType: 'text',
          textAvailability: 'full_text',
          coverImage: coverUrl,
          description: textContent.slice(0, 220),
          readProgress: 0,
          chapters: chapters.length > 0 ? chapters : [{ id: 'ch_1', title: sanitizeImportedChapterTitle(derivedTitle, derivedTitle), content: textContent }],
        };

        const existingIdx = store.books.findIndex((b: Book) => b.id === newBook.id);
        if (existingIdx !== -1) store.books[existingIdx] = { ...newBook, ownerId: store.books[existingIdx].ownerId ?? newBook.ownerId }; // 复写不改变原书的可见性：公开书不被一次重传变私有，私书不被公开化
        else store.books.unshift(newBook);
        const shelfItem = store.addToBookShelf(userId, newBook.id, 'reading');
        store.saveToDisk();

        return res.json({
          success: true,
          book: newBook,
          shelfItem,
          isTextBook: true,
        });
      }

      if (isEpub) {
        if (buf.byteLength < 64 || !isZipBinary) {
          return res.status(400).json({ success: false, error: '上传的文件不是有效的 EPUB（ZIP）格式。' });
        }
        const dup = resolveNonDestructiveId(`book_epub_${hash}`);
        if (dup.shortCircuit && dup.existing) {
          const shelfItem = duplicatePolicy === 'use_existing'
            ? store.addToBookShelf(userId, dup.existing.id, 'reading')
            : store.getBookShelfItem(userId, dup.existing.id);
          return res.json({
            success: true,
            duplicateDetected: duplicatePolicy === 'detect',
            book: dup.existing,
            existingBook: dup.existing,
            shelfItem,
            isEpubBook: true,
            localEpubUrl: dup.existing.epubUrl || dup.existing.externalReadUrl,
          });
        }
        fs.mkdirSync(EPUB_VAULT_DIR, { recursive: true });
        const storedFilename = dup.id === `book_epub_${hash}` ? `upload_${hash}.epub` : `upload_${dup.id.replace(/[^a-z0-9_-]/gi, '')}.epub`;
        fs.writeFileSync(path.join(EPUB_VAULT_DIR, storedFilename), buf);
        const localUrl = `/api/library/local-epubs/${storedFilename}`;

        const epubChapters = Array.isArray(incomingChapters)
          ? incomingChapters
              .filter((c: any) => c && typeof c.content === 'string' && c.content.trim().length > 0)
              .slice(0, 300)
              .map((c: any, idx: number) => ({
                id: typeof c.id === 'string' && c.id.trim() ? c.id.trim().slice(0, 64) : `ch_${idx + 1}`,
                title: sanitizeImportedChapterTitle(
                  typeof c.title === 'string' ? c.title.slice(0, 140) : '',
                  `第 ${idx + 1} 章`
                ),
                content: sanitizeImportedBookText(String(c.content), { preserveBlankLines: true }),
              }))
              .filter((c) => c.content.length > 0)
          : [];
        const epubChars = epubChapters.reduce((acc, c) => acc + c.content.length, 0);
        const hasEpubText = epubChapters.length > 0 && epubChars >= 120;

        const newBook: Book = {
          id: dup.id,
          title: derivedTitle.slice(0, 180),
          author: String(author || '本地导入电子书').trim().slice(0, 120),
          category: resolvedCategory,
          language: cleanLang,
          year: safeYear,
          publisher: safePublisher,
          importedAt: nowIso,
          ownerId: userId, // 用户自传书：仅本人与 Boss 可见
          source: 'Open Access',
          externalReadUrl: localUrl,
          epubUrl: localUrl,
          formatType: hasEpubText ? 'text' : 'epub',
          textAvailability: hasEpubText ? 'full_text' : 'metadata_only',
          coverImage: coverUrl,
          description:
            typeof incomingDescription === 'string' && incomingDescription.trim()
              ? incomingDescription.trim().slice(0, 260)
              : hasEpubText
                ? `已导入本地 EPUB 并提取正文（共 ${epubChapters.length} 章），可在纸面阅读器中打开并保存阅读进度。`
                : `已导入本地 EPUB 电子书，可在阅读器中打开并保存阅读进度。`,
          readProgress: 0,
          chapters: hasEpubText ? epubChapters : [],
        };

        const existingIdx = store.books.findIndex((b: Book) => b.id === newBook.id);
        if (existingIdx !== -1) store.books[existingIdx] = { ...newBook, ownerId: store.books[existingIdx].ownerId ?? newBook.ownerId }; // 复写不改变原书的可见性：公开书不被一次重传变私有，私书不被公开化
        else store.books.unshift(newBook);
        const shelfItem = store.addToBookShelf(userId, newBook.id, 'reading');
        store.saveToDisk();

        return res.json({
          success: true,
          book: newBook,
          shelfItem,
          isEpubBook: true,
          localEpubUrl: localUrl,
          downloadUrl: `${localUrl}?download=1&filename=${encodeURIComponent(newBook.title)}`,
        });
      }

      if (buf.byteLength < 64 || !isPdfBinary) {
        return res.status(400).json({ success: false, error: '上传的文件内容无法识别为可存储格式。' });
      }

      const dup = resolveNonDestructiveId(`book_pdf_${hash}`);
      if (dup.shortCircuit && dup.existing) {
        const shelfItem = duplicatePolicy === 'use_existing'
          ? store.addToBookShelf(userId, dup.existing.id, 'reading')
          : store.getBookShelfItem(userId, dup.existing.id);
        return res.json({
          success: true,
          duplicateDetected: duplicatePolicy === 'detect',
          book: dup.existing,
          existingBook: dup.existing,
          shelfItem,
          isTextBook: dup.existing.formatType === 'text',
          localPdfUrl: dup.existing.externalReadUrl,
        });
      }

      const storedFilename = dup.id === `book_pdf_${hash}` ? `upload_${hash}.pdf` : `upload_${dup.id.replace(/[^a-z0-9_-]/gi, '')}.pdf`;
      fs.writeFileSync(path.join(PDF_VAULT_DIR, storedFilename), buf);
      const localUrl = `/api/library/local-pdfs/${storedFilename}`;

      // Sanitize pre-converted structured electronic chapters when supplied by automatic converter
      const sanitizedChapters = Array.isArray(incomingChapters)
        ? incomingChapters
            .filter((c: any) => c && typeof c.content === 'string' && c.content.trim().length > 0)
            .slice(0, 300)
            .map((c: any, idx: number) => ({
              id: typeof c.id === 'string' && c.id.trim() ? c.id.trim().slice(0, 64) : `ch_${idx + 1}`,
              title: sanitizeImportedChapterTitle(
                typeof c.title === 'string' ? c.title.slice(0, 140) : '',
                `第 ${idx + 1} 章`
              ),
              content: sanitizeImportedBookText(String(c.content), { preserveBlankLines: true }),
            }))
            .filter((c) => c.content.length > 0)
        : [];

      const totalPagesNum = Number.isFinite(Number(pageCount)) && Number(pageCount) > 0 ? Math.floor(Number(pageCount)) : undefined;
      const cleanPagesNum = Number.isFinite(Number(cleanPages)) && Number(cleanPages) >= 0 ? Math.floor(Number(cleanPages)) : undefined;
      const hasFullEbookChapters =
        sanitizedChapters.length > 0 &&
        (!totalPagesNum ||
          totalPagesNum <= 4 ||
          (cleanPagesNum !== undefined
            ? cleanPagesNum >= Math.ceil(totalPagesNum * 0.7)
            : sanitizedChapters.length >= Math.min(3, Math.ceil(totalPagesNum / 15))));

      const convertedChars = sanitizedChapters.reduce((acc, c) => acc + c.content.length, 0);
      const finalChapters = hasFullEbookChapters || convertedChars >= 800 ? sanitizedChapters : [];

      const newBook: Book = {
        id: dup.id,
        title: derivedTitle.slice(0, 180),
        author: String(author || '本地 PDF 导入').trim().slice(0, 120),
        category: resolvedCategory,
        language: cleanLang,
        year: safeYear,
        publisher: safePublisher,
        pageCount: totalPagesNum,
        importedAt: nowIso,
        ownerId: userId, // 用户自传书：仅本人与 Boss 可见
        source: 'Open Access',
        externalReadUrl: localUrl,
        formatType: 'pdf',
        textAvailability: finalChapters.length > 0 ? 'full_text' : 'metadata_only',
        coverImage: coverUrl,
        description:
          typeof incomingDescription === 'string' && incomingDescription.trim()
            ? incomingDescription.trim().slice(0, 260)
            : hasFullEbookChapters
              ? `已导入本地 PDF 典籍${totalPagesNum ? `（共 ${totalPagesNum} 页）` : ''}，保留原版 PDF 排版阅读，同时支持文字版切换与 ONE AI 阅读助手。`
              : `已完整导入本地 PDF 典籍${totalPagesNum ? `（全书共 ${totalPagesNum} 页）` : ''}，保留原版 PDF 逐页呈现与页码书签。`,
        readProgress: 0,
        chapters: finalChapters,
      };

      const existingIdx = store.books.findIndex((b: Book) => b.id === newBook.id);
      if (existingIdx !== -1) store.books[existingIdx] = { ...newBook, ownerId: store.books[existingIdx].ownerId ?? newBook.ownerId }; // 复写不改变原书的可见性：公开书不被一次重传变私有，私书不被公开化
      else store.books.unshift(newBook);
      const shelfItem = store.addToBookShelf(userId, newBook.id, 'reading');
      store.saveToDisk();

      return res.json({
        success: true,
        book: newBook,
        shelfItem,
        isTextBook: hasFullEbookChapters,
        localPdfUrl: localUrl,
        downloadUrl: `${localUrl}?download=1&filename=${encodeURIComponent(newBook.title)}`,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || '文件导入书架失败' });
    }
  };

  app.post('/api/library/islamic/upload-pdf', handleLocalBookUpload);
  app.post('/api/library/upload-pdf', handleLocalBookUpload);

  // 4b. Persist whole-book converted electronic chapters back onto an existing PDF book
  app.post('/api/library/books/:id/ebook-chapters', (req: Request, res: Response) => {
    const sessionUser = requireLibrarySessionUser(req, res);
    if (!sessionUser) return;
    if (!verifyLibraryMutationOrigin(req, res)) return;
    const book = store.books.find((b: Book) => b.id === req.params.id);
    if (!book) return res.status(404).json({ success: false, error: 'Book not found' });
    // 每小时检查修复（2026-11-30）：已有实质正文的书禁止被任意会员整本覆盖，
    // 仅无正文书的首次转换保存（合法用途）与 Boss 可写。
    const existingChars = Array.isArray(book.chapters)
      ? book.chapters.reduce((sum: number, c: any) => sum + String(c?.content || '').length, 0)
      : 0;
    if (existingChars > 2000 && !isBossUser(sessionUser)) {
      return res.status(409).json({ success: false, error: '这本书已有正文，不能被整本覆盖。' });
    }

    const { chapters, language, coverImageBase64, pageCount } = req.body || {};
    if (!Array.isArray(chapters) || chapters.length === 0) {
      return res.status(400).json({ success: false, error: '没有可保存的电子书章节内容。' });
    }

    const sanitizedChapters = chapters
      .filter((c: any) => c && typeof c.content === 'string' && c.content.trim().length > 0)
      .slice(0, 300)
      .map((c: any, idx: number) => ({
        id: typeof c.id === 'string' && c.id.trim() ? c.id.trim().slice(0, 64) : `ch_${idx + 1}`,
        title: typeof c.title === 'string' && c.title.trim() ? c.title.trim().slice(0, 140) : `第 ${idx + 1} 章`,
        content: String(c.content).trim().slice(0, 300000),
      }));

    if (sanitizedChapters.length === 0) {
      return res.status(400).json({ success: false, error: '转换结果为空，请尝试使用 AI 识字模式。' });
    }

    // 总量上限（2026-11-30 安全补全）：单章 300K × 300 章最坏 90M 字落盘，
    // 超出单本合理上限直接拒，防内存/磁盘被单次请求打爆。
    const totalChars = sanitizedChapters.reduce((sum: number, c: any) => sum + c.content.length, 0);
    if (totalChars > 10_000_000) {
      return res.status(400).json({ success: false, error: '电子书内容过大，超出单本上限。' });
    }

    book.chapters = sanitizedChapters;
    book.formatType = 'text';
    book.textAvailability = 'full_text';
    if (language === 'ar' || language === 'zh' || language === 'en') {
      book.language = language;
    }
    const totalPagesNum = Number.isFinite(Number(pageCount)) && Number(pageCount) > 0 ? Math.floor(Number(pageCount)) : undefined;
    book.description = `已自动整本转为精排电子版（共 ${sanitizedChapters.length} 章${totalPagesNum ? ` · 原书 ${totalPagesNum} 页` : ''}），支持全书虚拟滚动、点词查义、翻译与服务器进度同步。`;

    if (typeof coverImageBase64 === 'string' && coverImageBase64.startsWith('data:image/')) {
      try {
        fs.mkdirSync(PDF_VAULT_DIR, { recursive: true });
        const imgB64 = coverImageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
        const imgBuf = Buffer.from(imgB64, 'base64');
        if (imgBuf.byteLength > 200 && imgBuf.byteLength < 2 * 1024 * 1024) {
          const safeId = book.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
          const coverName = `cover_${safeId}.jpg`;
          fs.writeFileSync(path.join(PDF_VAULT_DIR, coverName), imgBuf);
          book.coverImage = `/api/library/local-covers/${coverName}`;
        }
      } catch {}
    }

    store.saveToDisk();
    return res.json({ success: true, book, chapterCount: sanitizedChapters.length });
  });

  // 5. Serve Locally Saved Vault PDFs & Cover Thumbnails
  app.get('/api/library/local-covers/:filename', (req: Request, res: Response) => {
    const rawName = String(req.params.filename || '');
    if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/.test(rawName)) {
      return res.status(400).json({ success: false, error: 'Invalid cover filename' });
    }
    if (!localFileVisibleToLibraryViewer(rawName, getSessionUser?.(req))) {
      return res.status(404).json({ success: false, error: 'Cover not found' });
    }
    const filePath = path.join(PDF_VAULT_DIR, rawName);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, error: 'Cover not found' });
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    return res.sendFile(filePath);
  });

  app.get('/api/library/local-epubs/:filename', (req: Request, res: Response) => {
    const rawName = String(req.params.filename || '');
    if (!/^[a-zA-Z0-9_-]+\.epub$/.test(rawName)) {
      return res.status(400).json({ success: false, error: 'Invalid filename' });
    }
    if (!localFileVisibleToLibraryViewer(rawName, getSessionUser?.(req))) {
      return res.status(404).json({ success: false, error: 'EPUB file not found' });
    }
    const vaultRoot = path.resolve(EPUB_VAULT_DIR);
    const filePath = path.resolve(vaultRoot, rawName);
    if (!filePath.startsWith(vaultRoot + path.sep) || !fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, error: 'EPUB file not found' });
    }
    const wantsDownload = req.query.download === '1' || req.query.download === 'true';
    const requestedName =
      typeof req.query.filename === 'string' && req.query.filename.trim() ? req.query.filename : rawName;
    res.setHeader('Content-Type', 'application/epub+zip');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Content-Disposition', buildContentDisposition(requestedName, wantsDownload, 'epub'));
    return res.sendFile(filePath);
  });

  const resolveLocalPdfPath = (rawUrl?: unknown, bookId?: unknown): string | null => {
    const extractFilename = (u: unknown): string | null => {
      if (typeof u !== 'string') return null;
      const m = u.match(/\/api\/library\/local-pdfs\/([a-zA-Z0-9_-]+\.pdf)(?:[?#]|$)/);
      return m?.[1] || null;
    };
    let filename = extractFilename(rawUrl);
    if (!filename && typeof bookId === 'string' && bookId.trim()) {
      try {
        const matched = (store.books || []).find((b: Book) => b.id === bookId.trim());
        filename = extractFilename(matched?.externalReadUrl);
      } catch {}
    }
    if (!filename || !/^[a-zA-Z0-9_-]+\.pdf$/.test(filename)) return null;
    const vaultRoot = path.resolve(PDF_VAULT_DIR);
    const candidate = path.resolve(vaultRoot, filename);
    if (!candidate.startsWith(vaultRoot + path.sep)) return null;
    return fs.existsSync(candidate) ? candidate : null;
  };

  app.get('/api/library/local-pdfs/:filename', (req: Request, res: Response) => {
    const rawName = String(req.params.filename || '');
    if (!/^[a-zA-Z0-9_-]+\.pdf$/.test(rawName)) {
      return res.status(400).json({ success: false, error: 'Invalid filename' });
    }
    if (!localFileVisibleToLibraryViewer(rawName, getSessionUser?.(req))) {
      return res.status(404).json({ success: false, error: 'PDF file not found' });
    }
    const filePath = path.join(PDF_VAULT_DIR, rawName);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, error: 'PDF file not found' });
    }

    const wantsDownload = req.query.download === '1' || req.query.download === 'true';
    const requestedName =
      typeof req.query.filename === 'string' && req.query.filename.trim() ? req.query.filename : rawName;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    res.setHeader('Content-Disposition', buildContentDisposition(requestedName, wantsDownload, 'pdf'));
    return res.sendFile(filePath);
  });

  // 5b. Server-side cached page image fallback for local PDFs (guarantees crisp page display on any browser/iOS Safari)
  app.get('/api/library/pdf-page-image', async (req: Request, res: Response) => {
    const rawName = typeof req.query.filename === 'string' ? req.query.filename.trim() : '';
    const bookId = typeof req.query.bookId === 'string' ? req.query.bookId.trim() : '';
    const pageNumber = Math.max(1, Math.min(20000, Math.floor(Number(req.query.page) || 1)));
    const pageViewer = getSessionUser?.(req);
    if (bookId) {
      const pageBook = (store.books || []).find((b: Book) => b.id === bookId);
      if (pageBook && !isBookVisibleToLibraryViewer(pageBook, pageViewer)) {
        return res.status(404).json({ success: false, error: 'PDF file not found' });
      }
    }
    if (rawName && !localFileVisibleToLibraryViewer(rawName, pageViewer)) {
      return res.status(404).json({ success: false, error: 'PDF file not found' });
    }
    const filePath =
      rawName && /^[a-zA-Z0-9_-]+\.pdf$/.test(rawName)
        ? path.join(PDF_VAULT_DIR, rawName)
        : resolveLocalPdfPath(undefined, bookId);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, error: 'PDF file not found' });
    }
    const rendered = await renderServerPdfPageImage(filePath, pageNumber, { maxEdge: 1200 });
    if (!rendered) {
      return res.status(422).json({ success: false, error: 'Unable to render PDF page image.' });
    }
    res.setHeader('Content-Type', rendered.mimeType);
    res.setHeader('Cache-Control', 'public, max-age=604800');
    return res.send(rendered.buffer);
  });

  // 6. AI Page Tutor ("读到这一页不会讲，让 AI 分析这一页怎么讲") — supports both PDF text & scanned image pages!
  app.post('/api/library/ai/explain-page', async (req: Request, res: Response) => {
    // 2026-12-11 AI 全开放：段落精讲对游客开放（免费、无需登录），游客不写任何档案。
    const aiGuest = requireLibraryAiGuest(req, res);
    if (!aiGuest) return;
    if (!assertAiBookVisible(req, res, (req.body || {}).bookId)) return;
    // pdfUrl 直指服务端 PDF 时同样校验：私书的页图不对游客渲染。
    if (typeof (req.body || {}).pdfUrl === 'string' && (req.body || {}).pdfUrl) {
      const m = String((req.body || {}).pdfUrl).match(/\/api\/library\/local-pdfs\/([a-zA-Z0-9_-]+\.pdf)(?:[?#]|$)/);
      if (m && !localFileVisibleToLibraryViewer(m[1], aiGuest.user)) {
        return res.status(404).json({ success: false, error: '这本书不存在。' });
      }
    }
    const { title, bookTitle, bookId, pdfUrl, pageNumber, pageText, passage, text, pageImageBase64, imageBase64, question, lang } = req.body || {};
    const resolvedTitle = String(title || bookTitle || '原版书籍').slice(0, 140);
    const rawText = typeof pageText === 'string' ? pageText : typeof passage === 'string' ? passage : typeof text === 'string' ? text : '';
    const cleanText = rawText.trim().slice(0, 6500);
    let resolvedImage = typeof pageImageBase64 === 'string' && pageImageBase64.length >= 200
      ? pageImageBase64
      : typeof imageBase64 === 'string' && imageBase64.length >= 200
        ? imageBase64
        : '';
    if (!cleanText && !resolvedImage) {
      const localPath = resolveLocalPdfPath(pdfUrl, bookId);
      if (localPath) {
        const rendered = await renderServerPdfPageImage(localPath, Number(pageNumber) || 1, { maxEdge: 1100 });
        if (rendered?.dataUrl) resolvedImage = rendered.dataUrl;
      }
    }
    const hasImage = resolvedImage.length >= 200;

    if (!cleanText && !hasImage) {
      return res.status(400).json({ success: false, error: '当前页未提取到可分析的文本或页面图像。' });
    }

    const replyZh = lang !== 'en';
    const systemInstruction = replyZh
      ? '你是一位博学、温和、充满真情实感的双语（阿拉伯语/英语/汉语）共读挚友与典籍讲师，正坐在灯下陪读者一页页品读。请用真挚自然、清晰生动、像真人面对面交谈一样的中文讲解当前页，顺着下面三个自然层次分段（不要使用 1. 2. 3. 4. 机械编号，不要任何机器人套话）：\n【这一页在讲什么】用温暖晓畅、一听就懂的人话点透核心意思\n【陪你顺一遍脉络】像好朋友聊书一样把段落之间的呼应与深意讲活，让读者不仅读懂，还能自然讲给别人听\n【值得记住的关键词句】挑出 3–5 个最有味道的原语词句，附上清晰读音与传神释义\n如果读者提了具体问题，先带着诚意直接把问题讲透。'
      : 'You are a deeply warm, insightful bilingual scholar-friend (Arabic/English/Chinese) reading side-by-side with the user by lamplight. Explain the current page with genuine human warmth and effortless clarity under three clean unnumbered headings: Core Meaning, Walkthrough, and Key Vocabulary (with pronunciation and vivid meaning). If the reader asked a specific question, answer it directly and warmly first.';

    const prompt = [
      `书名：${resolvedTitle}`,
      pageNumber ? `页码：第 ${pageNumber} 页` : '',
      question ? `读者追问：${String(question).slice(0, 400)}` : '请帮我分析这一页在讲什么，以及核心脉络与关键表达。',
      cleanText ? `本页原文内容：\n"""\n${cleanText}\n"""` : '（本页为扫描图像页，请直接识读附图中的全部原文并进行精讲）',
    ]
      .filter(Boolean)
      .join('\n\n');

    const imageForTurn = cleanText.length < 40 && hasImage ? resolvedImage : undefined;
    const wantsStream =
      req.body?.stream === true || String(req.headers.accept || '').includes('text/event-stream');

    if (wantsStream) {
      req.socket?.setNoDelay?.(true);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const sendEvent = (event: string, data: unknown) => {
        if (res.writableEnded) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      const cacheKey = !imageForTurn
        ? buildLibraryAiCacheKey({ route: 'explain-page', title: resolvedTitle, page: pageNumber || 0, sys: systemInstruction, prompt })
        : '';
      const hit = cacheKey ? libraryAiResponseCache.get(cacheKey)?.content : undefined;
      if (hit) {
        sendEvent('meta', { cached: true });
        sendEvent('delta', { text: hit });
        sendEvent('done', { text: hit });
        return res.end();
      }

      const controller = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) controller.abort();
      };
      res.once('close', onClose);
      const guard = createConfidentialityStreamGuard(24);
      try {
        const result = imageForTurn
          ? await runUnifiedAiTurn({
              prompt,
              systemInstruction,
              imageBase64: imageForTurn,
              maxTokens: 1500,
              speed: 'fast',
              mode: 'library-ocr',
              subjectKey: libraryAiSubjectKey(req),
              signal: controller.signal,
              onDelta: (delta: string) => {
                const safe = guard.push(delta);
                if (safe) sendEvent('delta', { text: safe });
              },
            })
          : await runLibraryAiStreamRace(
              {
                prompt,
                systemInstruction,
                maxTokens: 1500,
                speed: 'fast',
                mode: 'library-reading',
                subjectKey: libraryAiSubjectKey(req),
                signal: controller.signal,
              },
              (delta: string) => {
                const safe = guard.push(delta);
                if (safe) sendEvent('delta', { text: safe });
              },
            );
        const tail = guard.flush();
        if (tail) sendEvent('delta', { text: tail });

        if (!result.success || !result.content.trim()) {
          sendEvent('error', { error: '本页精讲这会儿没出来，请再点一次试试。' });
        } else {
          const finalText = filterConfidentialityLeak(result.content.trim()).text;
          if (cacheKey && finalText) libraryAiResponseCache.set(cacheKey, finalText);
          sendEvent('done', { text: finalText });
        }
      } catch {
        if (!controller.signal.aborted) {
          sendEvent('error', { error: '本页精讲连接中断，请重试。' });
        }
      } finally {
        res.off('close', onClose);
        if (!res.writableEnded) res.end();
      }
      return;
    }

    try {
      const explanation = await runFastLibraryAiText(
        req,
        systemInstruction,
        prompt,
        1500,
        imageForTurn,
        'fast'
      );
      return res.json({ success: true, explanation, answer: explanation });
    } catch (err: any) {
      return res.status(503).json({
        success: false,
        error: '本页讲解这会儿没出来，你再点一次试试。',
      });
    }
  });

  const formatAuthDictEntryForLibrary = (authEntry: AuthoritativeDictionaryEntry) => {
    const primarySense = authEntry.senses[0];
    const summaryMeaning = authEntry.senses
      .slice(0, 3)
      .map((s) => {
        const zh = s.definitionZh ? s.definitionZh : '';
        const en = s.definitionEn ? s.definitionEn : '';
        const body = zh && en ? `${zh}（${en}）` : zh || en;
        return s.partOfSpeech ? `[${s.partOfSpeech}] ${body}` : body;
      })
      .join('；');

    const firstExample = primarySense?.examples?.[0];
    const exampleStr = firstExample
      ? firstExample.zh
        ? `${firstExample.en} — ${firstExample.zh}`
        : firstExample.en
      : '';

    const usageStr =
      authEntry.usageNote ||
      (authEntry.collocations.length > 0
        ? authEntry.collocations
            .slice(0, 3)
            .map((c) => (c.zh ? `${c.phrase}（${c.zh}）` : c.phrase))
            .join(' · ')
        : '');

    return {
      word: authEntry.word,
      lemma: authEntry.lemma || authEntry.word,
      reading:
        authEntry.ukPhonetic && authEntry.usPhonetic && authEntry.ukPhonetic !== authEntry.usPhonetic
          ? `UK ${authEntry.ukPhonetic} · US ${authEntry.usPhonetic}`
          : authEntry.usPhonetic || authEntry.ukPhonetic || authEntry.reading || '',
      ukPhonetic: authEntry.ukPhonetic,
      usPhonetic: authEntry.usPhonetic,
      audioUrl: authEntry.audioUrl || authEntry.usAudioUrl || authEntry.ukAudioUrl,
      ukAudioUrl: authEntry.ukAudioUrl,
      usAudioUrl: authEntry.usAudioUrl,
      cefrLevel: authEntry.cefrLevel,
      partOfSpeech: primarySense?.partOfSpeech || '',
      root: authEntry.root || authEntry.etymology || '',
      meaning: summaryMeaning,
      usage: usageStr,
      contextMeaning: authEntry.contextMeaning || '',
      example: exampleStr,
      senses: authEntry.senses,
      collocations: authEntry.collocations,
      synonyms: authEntry.synonyms || [],
      antonyms: authEntry.antonyms || [],
      wordForms: authEntry.wordForms || [],
      related: authEntry.related || [],
      partial: authEntry.partial === true,
      sources: authEntry.sources,
    };
  };

  // 7. Instant Tap-Any-Word Authoritative Dictionary Lookup (剑桥/牛津双解 · 真人英美音标发音 · CEFR · 语境义 · 例句)
  // 2026-12-11 Item 7：对游客开放（无需登录）。词典命中不限；只有词典查不到、
  // 走 AI 兜底生成的那次才记 AI 查词次数（001/002 不限，其余每天 40 次）。
  const aiWordLookupHotCache = new Map<string, Record<string, any>>();
  const AI_WORD_HOT_CACHE_LIMIT = 1200;

  app.post('/api/library/ai/lookup-word', async (req: Request, res: Response) => {
    optionalLibrarySessionUser(req);
    const { word, contextSentence, bookTitle, lang } = req.body || {};
    const cleanWord = typeof word === 'string' ? word.trim().slice(0, 80) : '';
    if (!cleanWord) {
      return res.status(400).json({ success: false, error: '请选择要查询的单词。' });
    }
    const aiHotKey = `${lang === 'en' ? 'en' : 'zh'}:${cleanWord.toLowerCase()}:${String(contextSentence || '').trim().slice(0, 80)}`;
    const hotHit = aiWordLookupHotCache.get(aiHotKey);
    if (hotHit) {
      aiWordLookupHotCache.delete(aiHotKey);
      aiWordLookupHotCache.set(aiHotKey, hotHit);
      return res.json({ success: true, entry: hotHit });
    }

    try {
      const ctxStr = [
        typeof bookTitle === 'string' && bookTitle ? `《${bookTitle.slice(0, 80)}》` : '',
        typeof contextSentence === 'string' && contextSentence ? contextSentence.slice(0, 280) : '',
      ]
        .filter(Boolean)
        .join(' · ');

      const authEntry = await lookupAuthoritativeDictionary(cleanWord, ctxStr || undefined);
      if (authEntry && (authEntry.senses.length > 0 || authEntry.partial)) {
        return res.json({
          success: true,
          entry: formatAuthDictEntryForLibrary(authEntry),
        });
      }
    } catch {
      // Fall through to direct AI lookup if authoritative service had an issue
    }

    const replyZh = lang !== 'en';
    const systemInstruction = replyZh
      ? '你是 ONE AI 权威词典与多语阅读助教（精通英语、阿拉伯语、汉语及古典文献）。请仅返回严格 JSON（不要加 markdown 代码块），包含以下字段：{"word":"原词","lemma":"单词原形/词典形","reading":"发音（阿语完全标音 Tashkeel+拉丁读音 或 国际音标 IPA / 汉语拼音）","partOfSpeech":"词性","root":"词根或词源（无则留空）","meaning":"精准简洁的中文核心释义","usage":"常见搭配与典型用法","contextMeaning":"结合当前句子的确切语境含义","example":"1句自然实用例句及中文翻译","synonyms":["近义词，最多6个"],"antonyms":["反义词，最多4个，没有合适的给空数组不要硬凑"],"wordForms":["词形变化/变位，最多4个"]}。'
      : 'You are ONE AI multilingual dictionary (Arabic/English/Chinese). Return ONLY strict JSON (no markdown fences): {"word":"...","lemma":"...","reading":"...","partOfSpeech":"...","root":"...","meaning":"...","usage":"...","contextMeaning":"...","example":"...","synonyms":["..."],"antonyms":["..."],"wordForms":["..."]}.';

    const prompt = [
      `查询单词：${cleanWord}`,
      bookTitle ? `所在书籍：${String(bookTitle).slice(0, 120)}` : '',
      contextSentence ? `所在上下文：${String(contextSentence).slice(0, 320)}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    // AI 兜底查词：词典查不到才到这里。按 2026-12-11 定版记 AI 查词次数
    //（001/002 不限，其余每天 40 次；超限回 429，不烧模型调用）。
    const lookupSubjectKey = libraryAiSubjectKey(req);
    const lookupUser = (req as any).librarySessionUser as User | undefined;
    const lookupLimit = checkAiLookupLimit(
      lookupUser,
      lookupSubjectKey,
      resolveUserTier(lookupUser)
    );
    if (!lookupLimit.allowed) {
      return res.status(429).json({ success: false, error: AI_LOOKUP_EXCEEDED_MESSAGE });
    }
    recordAiLookup(lookupSubjectKey);

    try {
      const raw = await runFastLibraryAiText(req, systemInstruction, prompt, 800, undefined, 'fast');
      let parsed: Record<string, string> | null = null;
      try {
        const cleanedRaw = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
        const jsonMatch = cleanedRaw.match(/\{[\s\S]*\}/);
        if (jsonMatch) parsed = JSON.parse(jsonMatch[0]);
      } catch {}

      if (parsed && typeof parsed.meaning === 'string') {
        const p: any = parsed;
        const toStrArr = (v: unknown, cap: number): string[] =>
          Array.isArray(v) ? v.map((x) => String(x || '').trim()).filter(Boolean).slice(0, cap) : [];
        const zhNorm = (v: unknown) => {
          const s = String(v || '').trim();
          return replyZh && s ? normalizeChineseScript(s) : s;
        };
        const entryObj = {
          word: parsed.word || cleanWord,
          lemma: parsed.lemma || parsed.word || cleanWord,
          reading: parsed.reading || '',
          partOfSpeech: zhNorm(parsed.partOfSpeech),
          root: zhNorm(parsed.root),
          meaning: zhNorm(parsed.meaning),
          usage: zhNorm(parsed.usage),
          contextMeaning: zhNorm(parsed.contextMeaning),
          example: zhNorm(parsed.example),
          synonyms: toStrArr(p.synonyms, 6),
          antonyms: toStrArr(p.antonyms, 4),
          wordForms: toStrArr(p.wordForms, 5),
        };
        if (aiWordLookupHotCache.size >= AI_WORD_HOT_CACHE_LIMIT) {
          const oldestKey = aiWordLookupHotCache.keys().next().value;
          if (oldestKey) aiWordLookupHotCache.delete(oldestKey);
        }
        aiWordLookupHotCache.set(aiHotKey, entryObj);
        return res.json({ success: true, entry: entryObj });
      }

      return res.json({
        success: true,
        entry: {
          word: cleanWord,
          lemma: cleanWord,
          reading: '',
          partOfSpeech: '',
          root: '',
          meaning: raw.slice(0, 600),
          usage: '',
          contextMeaning: '',
          example: '',
        },
      });
    } catch (err: any) {
      return res.status(503).json({
        success: false,
        error: 'AI 查词这会儿没出来，你再点一次试试。',
      });
    }
  });

  // 7b. Ultra-Fast Single-Call Page Vocabulary Batch Prewarm (1 次请求预热本页最多 20 个生词 -> 点词 0ms 瞬开)
  // 2026-12-11 Item 7：对游客开放（无需登录）。纯词典批量预热，不走 AI，不限。
  app.post('/api/library/ai/lookup-batch', async (req: Request, res: Response) => {
    optionalLibrarySessionUser(req);
    const { words, bookTitle } = req.body || {};
    if (!Array.isArray(words) || words.length === 0) {
      return res.json({ success: true, entries: {} });
    }
    const cleanWords = words
      .map((w) => (typeof w === 'string' ? w.trim().slice(0, 64) : ''))
      .filter((w) => w.length >= 2)
      .slice(0, 20);
    if (cleanWords.length === 0) {
      return res.json({ success: true, entries: {} });
    }
    try {
      const rawMap = await lookupBatchWordsFast(
        cleanWords,
        typeof bookTitle === 'string' ? bookTitle.slice(0, 100) : undefined,
      );
      const entries: Record<string, ReturnType<typeof formatAuthDictEntryForLibrary>> = {};
      for (const [k, v] of Object.entries(rawMap)) {
        entries[k] = formatAuthDictEntryForLibrary(v);
      }
      return res.json({ success: true, entries });
    } catch {
      return res.json({ success: true, entries: {} });
    }
  });

  // 7c. Lightweight Contextual Meaning Upgrade (~350-650ms) for 0ms Offline / Batch-Prewarmed Cards
  app.post('/api/library/ai/lookup-context', async (req: Request, res: Response) => {
    optionalLibrarySessionUser(req);
    const { word, contextSentence, bookTitle, lang } = req.body || {};
    const cleanWord = typeof word === 'string' ? word.trim().slice(0, 80) : '';
    const cleanCtx = typeof contextSentence === 'string' ? contextSentence.trim().slice(0, 320) : '';
    if (!cleanWord || !cleanCtx) {
      return res.json({ success: true, contextMeaning: '' });
    }
    try {
      const contextMeaning = await lookupContextMeaningFast({
        word: cleanWord,
        contextSentence: cleanCtx,
        bookTitle: typeof bookTitle === 'string' ? bookTitle.slice(0, 100) : undefined,
        lang: typeof lang === 'string' ? lang : 'zh',
      });
      return res.json({ success: true, contextMeaning });
    } catch {
      return res.json({ success: true, contextMeaning: '' });
    }
  });

  // 7d. SSE Streaming Fast Sentence Translation (Long-Press / Drag-Select Popover)
  app.post('/api/library/ai/translate-sentence-stream', async (req: Request, res: Response) => {
    if (!requireLibraryAiGuest(req, res)) return;
    const { text, bookTitle, targetLang } = req.body || {};
    const cleanText = typeof text === 'string' ? text.trim().slice(0, 1500) : '';
    if (!cleanText || cleanText.length < 2) {
      return res.status(400).json({ success: false, error: '请选择需要翻译的句子。' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18_000);
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.once('close', onClose);

    try {
      const outcome = await streamFastSentenceTranslation({
        text: cleanText,
        bookTitle: typeof bookTitle === 'string' ? bookTitle.slice(0, 100) : undefined,
        targetLang: typeof targetLang === 'string' ? targetLang : 'zh',
        signal: controller.signal,
        onDelta: (delta) => {
          if (delta) sendEvent({ delta });
        },
      });
      if (!controller.signal.aborted) {
        if (outcome.text) {
          sendEvent({ done: true, cached: outcome.cached, text: outcome.text });
        } else {
          sendEvent({ error: '极速译句暂时不可用，请重试。' });
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        sendEvent({ error: '极速译句暂时不可用，请重试。' });
      }
    } finally {
      clearTimeout(timer);
      res.off('close', onClose);
      if (!res.writableEnded) res.end();
    }
  });

  // 8. Ultra-Fast Scanned PDF Page Vision OCR -> Structured Reflowable Paragraphs (with SHA-1 cache + LITE speed routing)
  // Language-aware OCR prompt: Arabic scans need explicit script/RTL guidance,
  // otherwise free vision models sometimes transliterate or reorder lines.
  const buildOcrSystemPrompt = (language: unknown): string => {
    const base =
      'Fast book OCR. Output ONLY exact text in reading order. Prefix major headings "## ", subheadings "### ". Blank line between paragraphs. No commentary.';
    const lang = String(language || '').toLowerCase();
    if (lang.startsWith('ar')) {
      return (
        base +
        ' The page is Arabic: output the Arabic text exactly as printed, in correct right-to-left reading order. Preserve Arabic letters, diacritics (tashkeel) and Arabic-Indic numerals when present. Never transliterate, translate, or replace Arabic words with Latin letters.'
      );
    }
    if (lang.startsWith('zh')) {
      return base + ' The page is Chinese: output the Chinese characters exactly as printed, in correct reading order.';
    }
    return base;
  };
  // Guard against bogus OCR text (2026-11-30): a text-only model that never
  // saw the image may reply "No image was provided…" — that must be treated
  // as failure, never cached as page text.
  const isBogusOcrText = (text: string): boolean => {
    const t = text.trim();
    if (t.length > 220) return false;
    return /(no image (was |is )?provided|please upload|upload the (page )?image|i (can'?t|cannot) (see|view|process)|没有(收到|看到).{0,6}(图片|图像)|请上传.{0,6}(图片|图像)|未提供.{0,4}(图片|图像))/i.test(
      t
    );
  };

  // OCR 语言兜底解析（2026-12-03 转文字修复）：前端 language 可能是
  // 'auto'/空/与书不符，旧逻辑此时静默跳过 Tesseract 只剩视觉模型，
  // 免费视觉链一慢一挂用户就看到转文字失败。服务端按书目兜底：请求
  // 语言是明确语种码时优先；否则查书目 language；再不行看书名/简介
  // 是否含阿拉伯字母。解析结果同时供 Tesseract 闸门与视觉提示词用。
  const ARABIC_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
  const resolveOcrBookLanguage = (args: {
    language: unknown;
    fileHash: unknown;
    bookId: unknown;
  }): string => {
    const reqLang = String(args.language || '').toLowerCase().trim();
    if (reqLang && reqLang !== 'auto') return reqLang;
    const id = String(args.bookId || args.fileHash || '').trim();
    if (id) {
      try {
        const matched = (store.books || []).find((b: Book) => b.id === id);
        const bookLang = String(matched?.language || '').toLowerCase().trim();
        if (bookLang) return bookLang;
        const probe = `${matched?.title || ''} ${matched?.description || ''}`;
        if (ARABIC_SCRIPT_RE.test(probe)) return 'ar';
      } catch {}
    }
    return reqLang || 'auto';
  };

  // Tesseract 先行（2026-12-01 Boss 拍板）：阿语页先走 VPS 原生 Tesseract
  // （零额度、实测 CER 1.6%），置信度闸门达标才采用并落磁盘缓存；
  // 不达标/失败/未配置回落视觉模型老链，绝不假成功。识别成功后顺带排
  // 整本预识别（有本地 PDF 时）。2026-12-03 转文字修复：语言走服务端
  // 兜底解析；闸门未达标但识别出成段文字时把结果带回给调用方作
  // 「视觉全挂时的最后兜底」，不再直接丢弃；全程打 [OCR] 观测日志
  // （只记页码/语言/置信/词数/耗时，不记正文与密钥）。
  const tryTesseractOcrPage = async (args: {
    language: unknown;
    resolvedImage: string;
    fileHash: unknown;
    bookId: unknown;
    pageNumber: unknown;
    pdfUrl: unknown;
    timeoutMs?: number;
  }): Promise<{ text: string; gatePassed: boolean; wordCount: number; tessLang: 'ara' | 'eng' | 'ara+eng' } | null> => {
    const pageLabel = String(args.pageNumber ?? '');
    const lang = resolveOcrBookLanguage(args);
    const tessLang = resolveTesseractLang(lang);
    if (!tessLang) {
      console.info(`[OCR] tesseract skip lang=${lang || 'empty'} page=${pageLabel}`);
      return null;
    }
    if (!tesseractOcrEnabled()) {
      console.info('[OCR] tesseract skip disabled-by-env');
      return null;
    }
    const cfg = remoteContainerConfig();
    if (!cfg.configured) {
      console.info('[OCR] tesseract skip vps-not-configured');
      return null;
    }
    interactiveOcrInFlight += 1;
    try {
      const r = await ocrPageViaTesseract({
        imageBase64: args.resolvedImage,
        lang: tessLang,
        vpsAgentUrl: cfg.url,
        secret: cfg.secret,
        timeoutMs: args.timeoutMs ?? 8_000,
      });
      if (!r) {
        console.info(`[OCR] tesseract no-result page=${pageLabel}`);
        return null;
      }
      const clean = cleanOcrPageText(r.text, lang);
      const gatePassed = tesseractGatePasses(r) && Boolean(clean) && !isBogusOcrText(clean);
      console.info(
        `[OCR] tesseract page=${pageLabel} lang=${tessLang} conf=${r.avgConf} lowConf=${r.lowConfRatio} words=${r.wordCount} ms=${r.ms} gate=${gatePassed ? 'pass' : 'fail'}`
      );
      if (!clean) return null;
      if (gatePassed) {
        setOcrDiskCache(args.fileHash || args.bookId, args.pageNumber, clean, `tesseract-${tessLang}`);
        const localPath = resolveLocalPdfPath(args.pdfUrl, args.bookId || args.fileHash);
        const cacheId = sanitizeCacheSegment(args.fileHash || args.bookId);
        if (localPath && cacheId) {
          schedulePreOcrBook(cacheId, localPath, Number(args.pageNumber) || 1, tessLang);
        }
      }
      return { text: clean, gatePassed, wordCount: r.wordCount, tessLang };
    } catch {
      return null;
    } finally {
      interactiveOcrInFlight -= 1;
    }
  };

  const triggerAdjacentPreOcr = (args: {
    pdfUrl: unknown;
    bookId: unknown;
    fileHash: unknown;
    pageNumber: unknown;
    language: string;
  }) => {
    try {
      const localPath = resolveLocalPdfPath(args.pdfUrl, args.bookId || args.fileHash);
      const cacheId = sanitizeCacheSegment(args.fileHash || args.bookId);
      const tessLang = resolveTesseractLang(args.language) || 'ara';
      if (localPath && cacheId) {
        schedulePreOcrBook(cacheId, localPath, Number(args.pageNumber) || 1, tessLang);
      }
    } catch {}
  };

  app.post('/api/library/ai/ocr-page', async (req: Request, res: Response) => {
    // 耗 AI 接口：日额度（2026-11-30 安全补全）。2026-12-11 Item 7：AI 识字对游客
    // 开放（无需登录，不另设次数上限；仍走游客日额度桶防刷）。
    const ocrGate = requireLibraryAiGuest(req, res);
    if (!ocrGate) return;
    const ocrUser = ocrGate.user;
    const { pageImageBase64, imageBase64, pageNumber, bookTitle, language, fileHash, bookId, pdfUrl } = req.body || {};
    // 自传书隔离：别人的私书连磁盘 OCR 缓存也不许读（缓存按 bookId 分目录）。
    const ocrBookId = typeof bookId === 'string' && bookId.trim() ? bookId.trim() : typeof fileHash === 'string' ? fileHash.trim() : '';
    if (ocrBookId) {
      const ocrBook = (store.books || []).find((b: Book) => b.id === ocrBookId);
      if (ocrBook && !isBookVisibleToLibraryViewer(ocrBook, ocrUser)) {
        return res.status(404).json({ success: false, error: 'Book not found' });
      }
    }
    const effectiveLanguage = resolveOcrBookLanguage({ language, fileHash, bookId });
    // Persistent per-page cache first (fileHash + pageNumber) — returns instantly even without re-uploading image!
    const diskCached = getOcrDiskCache(fileHash || bookId, pageNumber);
    if (diskCached) {
      triggerAdjacentPreOcr({ pdfUrl, bookId, fileHash, pageNumber, language: effectiveLanguage });
      return res.json({ success: true, text: diskCached, cached: true });
    }
    let resolvedImage = typeof pageImageBase64 === 'string' && pageImageBase64.trim().length >= 200
      ? pageImageBase64.trim()
      : typeof imageBase64 === 'string' && imageBase64.trim().length >= 200
        ? imageBase64.trim()
        : '';
    if (!resolvedImage) {
      const localPath = resolveLocalPdfPath(pdfUrl, bookId || fileHash);
      if (localPath) {
        const localName = localPath.split(path.sep).pop() || '';
        if (!localFileVisibleToLibraryViewer(localName, ocrUser)) {
          return res.status(404).json({ success: false, error: 'Book not found' });
        }
        const rendered = await renderServerPdfPageImage(localPath, Number(pageNumber) || 1, { maxEdge: 1100 });
        if (rendered?.dataUrl) resolvedImage = rendered.dataUrl;
      }
    }
    if (!resolvedImage) {
      return res.status(400).json({ success: false, error: '缺少待识别的页面图像。' });
    }
    const cacheKey = crypto
      .createHash('sha1')
      .update(`${String(effectiveLanguage || 'auto')}:${resolvedImage}`)
      .digest('hex');
    const cachedText = getOcrCache(cacheKey);
    if (cachedText) {
      triggerAdjacentPreOcr({ pdfUrl, bookId, fileHash, pageNumber, language: effectiveLanguage });
      return res.json({ success: true, text: cachedText, cached: true });
    }

    // Deduplicate concurrent OCR requests on the exact same page image
    const existingPending = ocrInFlight.get(cacheKey);
    if (existingPending) {
      const dedupText = await existingPending;
      if (dedupText) {
        return res.json({ success: true, text: dedupText, cached: true });
      }
    }

    const runParallelRace = async (): Promise<{ text?: string; error?: string }> => {
      const prompt = `${String(bookTitle || 'Book').slice(0, 60)} P.${Number(pageNumber) || 1} (${String(effectiveLanguage || 'auto')})`;
      const visionController = new AbortController();
      const tessPromise = tryTesseractOcrPage({
        language: effectiveLanguage,
        resolvedImage,
        fileHash,
        bookId,
        pageNumber,
        pdfUrl,
        timeoutMs: 7_000,
      });

      // 0ms 并行起跑：不再空等 450ms！直连低延迟视觉引擎与本地 Tesseract 同时竞速
      const visionPromise = (async (): Promise<{ ok: boolean; text?: string; error?: string }> => {
        const fastRes = await runFastVisionOcrStage1({
          imageBase64: resolvedImage,
          systemInstruction: buildOcrSystemPrompt(effectiveLanguage),
          prompt,
          signal: visionController.signal,
        });
        const fastClean = cleanOcrPageText(fastRes.text || '', effectiveLanguage);
        if (fastRes.ok && fastClean && !isBogusOcrText(fastClean)) {
          return { ok: true, text: fastClean };
        }
        if (visionController.signal.aborted) return { ok: false };
        // Fallback to unified router if primary fast lane unavailable
        try {
          const result = await runUnifiedAiTurn({
            prompt,
            systemInstruction: buildOcrSystemPrompt(effectiveLanguage),
            imageBase64: resolvedImage,
            maxTokens: 1600,
            temperature: 0,
            speed: 'fast',
            mode: 'library-ocr',
            subjectKey: libraryAiSubjectKey(req),
            signal: visionController.signal,
          });
          const clean = cleanOcrPageText(result.content || '', effectiveLanguage);
          if (result.success && clean && !isBogusOcrText(clean)) {
            return { ok: true, text: clean };
          }
          return { ok: false, error: result.errorMessage || 'OCR 识别暂时不可用。' };
        } catch (err: any) {
          return { ok: false, error: err?.message || 'OCR 识别暂时不可用。' };
        }
      })();

      const winner = await Promise.race([
        tessPromise.then((t) => (t?.gatePassed ? { source: 'tesseract' as const, text: t.text } : null)),
        visionPromise.then((v) => (v.ok && v.text ? { source: 'vision' as const, text: v.text } : null)),
      ]);

      const persistAndBackgroundRefine = (draft: string, source: string) => {
        setOcrCache(cacheKey, draft);
        setOcrDiskCache(fileHash || bookId, pageNumber, draft);
        triggerAdjacentPreOcr({ pdfUrl, bookId, fileHash, pageNumber, language: effectiveLanguage });
        console.info(`[OCR] ocr-page done source=${source} page=${String(pageNumber ?? '')}`);
        // Silent Stage-2 background refinement updates cache for future opens
        void refineOcrTextStage2({
          draftText: draft,
          language: effectiveLanguage,
          bookTitle: typeof bookTitle === 'string' ? bookTitle : undefined,
        }).then((refined) => {
          const cleanRefined = refined ? cleanOcrPageText(refined, effectiveLanguage) : '';
          if (cleanRefined && !isBogusOcrText(cleanRefined)) {
            setOcrCache(cacheKey, cleanRefined);
            setOcrDiskCache(fileHash || bookId, pageNumber, cleanRefined, 'dual-stage-refined');
          }
        });
      };

      if (winner?.text) {
        if (winner.source === 'tesseract') visionController.abort();
        persistAndBackgroundRefine(winner.text, winner.source);
        return { text: winner.text };
      }

      const [tessFinal, visionFinal] = await Promise.all([tessPromise, visionPromise]);
      if (tessFinal?.gatePassed) {
        persistAndBackgroundRefine(tessFinal.text, 'tesseract-second');
        return { text: tessFinal.text };
      }
      if (visionFinal.ok && visionFinal.text) {
        persistAndBackgroundRefine(visionFinal.text, 'vision-second');
        return { text: visionFinal.text };
      }
      if (tessFinal && tessFinal.wordCount >= 35 && tessFinal.text.length >= 160 && !isBogusOcrText(tessFinal.text)) {
        setOcrCache(cacheKey, tessFinal.text);
        console.info(`[OCR] ocr-page done source=tesseract-fallback page=${String(pageNumber ?? '')}`);
        return { text: tessFinal.text };
      }
      return { error: visionFinal.error || 'OCR 识别暂时不可用。' };
    };

    const racePromise = runParallelRace();
    ocrInFlight.set(
      cacheKey,
      racePromise.then((r) => r.text || null).catch(() => null),
    );
    try {
      const outcome = await racePromise;
      if (outcome.text) {
        return res.json({ success: true, text: outcome.text });
      }
      console.info(`[OCR] ocr-page failed page=${String(pageNumber ?? '')} err=${String(outcome.error || 'unknown').slice(0, 120)}`);
      return res.status(503).json({
        success: false,
        retryable: true,
        error: outcome.error || 'OCR 识别暂时不可用。',
      });
    } finally {
      ocrInFlight.delete(cacheKey);
    }
  });

  // 8b. Streaming Ultra-Fast Vision + Tesseract Parallel OCR (SSE) — renders first paragraph in < 1s while streaming the rest
  app.post('/api/library/ai/ocr-page-stream', async (req: Request, res: Response) => {
    // 耗 AI 接口：日额度（2026-11-30 安全补全）。2026-12-11 Item 7：AI 识字对游客
    // 开放（无需登录，不另设次数上限；仍走游客日额度桶防刷）。
    const ocrStreamGate = requireLibraryAiGuest(req, res);
    if (!ocrStreamGate) return;
    const ocrStreamUser = ocrStreamGate.user;
    const { pageImageBase64, imageBase64, pageNumber, bookTitle, language, fileHash, bookId, pdfUrl } = req.body || {};
    // 自传书隔离（与 ocr-page 同口径）：别人的私书连磁盘 OCR 缓存也不许读。
    const ocrStreamBookId = typeof bookId === 'string' && bookId.trim() ? bookId.trim() : typeof fileHash === 'string' ? fileHash.trim() : '';
    if (ocrStreamBookId) {
      const ocrStreamBook = (store.books || []).find((b: Book) => b.id === ocrStreamBookId);
      if (ocrStreamBook && !isBookVisibleToLibraryViewer(ocrStreamBook, ocrStreamUser)) {
        return res.status(404).json({ success: false, error: 'Book not found' });
      }
    }
    const effectiveLanguage = resolveOcrBookLanguage({ language, fileHash, bookId });
    const diskCachedStream = getOcrDiskCache(fileHash || bookId, pageNumber);
    let resolvedImage = typeof pageImageBase64 === 'string' && pageImageBase64.trim().length >= 200
      ? pageImageBase64.trim()
      : typeof imageBase64 === 'string' && imageBase64.trim().length >= 200
        ? imageBase64.trim()
        : '';

    if (!diskCachedStream && !resolvedImage) {
      const localPath = resolveLocalPdfPath(pdfUrl, bookId || fileHash);
      if (localPath) {
        const localName = localPath.split(path.sep).pop() || '';
        if (!localFileVisibleToLibraryViewer(localName, ocrStreamUser)) {
          return res.status(404).json({ success: false, error: 'Book not found' });
        }
        const rendered = await renderServerPdfPageImage(localPath, Number(pageNumber) || 1, { maxEdge: 1100 });
        if (rendered?.dataUrl) resolvedImage = rendered.dataUrl;
      }
    }

    if (!diskCachedStream && !resolvedImage) {
      return res.status(400).json({ success: false, error: '缺少待识别的页面图像。' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    if (diskCachedStream) {
      triggerAdjacentPreOcr({ pdfUrl, bookId, fileHash, pageNumber, language: effectiveLanguage });
      sendEvent({ done: true, cached: true, text: diskCachedStream });
      res.end();
      return;
    }

    const cacheKey = crypto
      .createHash('sha1')
      .update(`${String(effectiveLanguage || 'auto')}:${resolvedImage}`)
      .digest('hex');
    const cachedText = getOcrCache(cacheKey);
    if (cachedText) {
      triggerAdjacentPreOcr({ pdfUrl, bookId, fileHash, pageNumber, language: effectiveLanguage });
      sendEvent({ done: true, cached: true, text: cachedText });
      res.end();
      return;
    }

    // 0ms 零空等双阶段起跑（彻底消除旧 1.2s 串行死等！）：
    // Stage 1: 直连低延迟视觉流式接口与 VPS Tesseract 0ms 同时竞速，首段文字亚秒级上屏即可点词；
    // Stage 2: 首屏出字完成立刻触发静默精校（修复古典阿语形近字/断行/标音）并落盘持久化。
    const tessPromise = tryTesseractOcrPage({
      language: effectiveLanguage,
      resolvedImage,
      fileHash,
      bookId,
      pageNumber,
      pdfUrl,
      timeoutMs: 7_000,
    });

    const controller = new AbortController();
    const timeoutTimer = setTimeout(() => controller.abort(), 45_000);
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.once('close', onClose);

    const prompt = `${String(bookTitle || 'Book').slice(0, 60)} P.${Number(pageNumber) || 1} (${String(effectiveLanguage || 'auto')})`;
    let sentAnyDelta = false;
    let finishedByTess = false;

    const finishWithStage2Refine = async (draftClean: string, sourceTag: string) => {
      setOcrCache(cacheKey, draftClean);
      setOcrDiskCache(fileHash || bookId, pageNumber, draftClean);
      triggerAdjacentPreOcr({ pdfUrl, bookId, fileHash, pageNumber, language: effectiveLanguage });
      // Stage 1 立即交付可阅读/可点词文本，前端零阻塞解锁
      sendEvent({ stage: 'draft', refining: true, text: draftClean });

      // Stage 2 后台静默精校（保留滚动焦点，精校完推送最终版并写磁盘缓存）
      let finalClean = draftClean;
      if (!controller.signal.aborted && draftClean.length >= 50) {
        const refinedRaw = await refineOcrTextStage2({
          draftText: draftClean,
          language: effectiveLanguage,
          bookTitle: typeof bookTitle === 'string' ? bookTitle : undefined,
          signal: controller.signal,
        });
        const refinedClean = refinedRaw ? cleanOcrPageText(refinedRaw, effectiveLanguage) : '';
        if (refinedClean && !isBogusOcrText(refinedClean)) {
          finalClean = refinedClean;
          setOcrCache(cacheKey, finalClean);
          setOcrDiskCache(fileHash || bookId, pageNumber, finalClean, 'dual-stage-refined');
        }
      }
      console.info(`[OCR] ocr-page-stream done source=${sourceTag} page=${String(pageNumber ?? '')}`);
      if (!controller.signal.aborted) {
        sendEvent({ done: true, stage: 'refined', text: finalClean });
      }
    };

    // If VPS Tesseract finishes cleanly BEFORE Vision emits any delta, deliver immediately and abort Vision
    void tessPromise.then((t) => {
      if (t?.gatePassed && !sentAnyDelta && !controller.signal.aborted && !res.writableEnded) {
        finishedByTess = true;
        setOcrCache(cacheKey, t.text);
        console.info(`[OCR] ocr-page-stream done source=tesseract-race page=${String(pageNumber ?? '')}`);
        sendEvent({ done: true, stage: 'refined', text: t.text });
        controller.abort();
      }
    });

    try {
      // Primary 0ms Stage-1 Streaming Vision OCR (Interactions API, thinking_level: minimal)
      const primaryStream = await streamFastVisionOcrStage1({
        imageBase64: resolvedImage,
        systemInstruction: buildOcrSystemPrompt(effectiveLanguage),
        prompt,
        signal: controller.signal,
        onDelta: (delta) => {
          if (delta && !finishedByTess) {
            sentAnyDelta = true;
            sendEvent({ delta, stage: 'draft' });
          }
        },
      });
      if (finishedByTess) return;
      const primaryClean = cleanOcrPageText(primaryStream.text || '', effectiveLanguage);
      if (primaryStream.ok && primaryClean && !isBogusOcrText(primaryClean)) {
        await finishWithStage2Refine(primaryClean, 'vision-dual-stage');
        return;
      }

      // Secondary Fallback: unified router if primary fast stream did not yield text
      if (!controller.signal.aborted && !finishedByTess) {
        try {
          const result = await runUnifiedAiTurn({
            prompt,
            systemInstruction: buildOcrSystemPrompt(effectiveLanguage),
            imageBase64: resolvedImage,
            maxTokens: 1600,
            temperature: 0,
            speed: 'fast',
            mode: 'library-ocr',
            subjectKey: libraryAiSubjectKey(req),
            signal: controller.signal,
            onDelta: (delta) => {
              if (delta && !finishedByTess) {
                sentAnyDelta = true;
                sendEvent({ delta, stage: 'draft' });
              }
            },
          });
          if (finishedByTess) return;
          const clean = cleanOcrPageText(result.content || '', effectiveLanguage);
          if (result.success && clean && !isBogusOcrText(clean)) {
            await finishWithStage2Refine(clean, 'vision-fallback');
            return;
          }
        } catch {
          if (controller.signal.aborted || finishedByTess) return;
        }
      }

      if (finishedByTess) return;
      const tessSettled = await Promise.race([
        tessPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
      ]);
      if (
        !controller.signal.aborted &&
        tessSettled &&
        tessSettled.wordCount >= 35 &&
        tessSettled.text.length >= 160 &&
        !isBogusOcrText(tessSettled.text)
      ) {
        setOcrCache(cacheKey, tessSettled.text);
        console.info(`[OCR] ocr-page-stream done source=tesseract-fallback page=${String(pageNumber ?? '')}`);
        sendEvent({ done: true, stage: 'refined', text: tessSettled.text });
        return;
      }
      if (!controller.signal.aborted) {
        console.info(`[OCR] ocr-page-stream failed page=${String(pageNumber ?? '')}`);
        sendEvent({ error: 'OCR 识别暂时不可用，请点击重试。' });
      }
    } finally {
      clearTimeout(timeoutTimer);
      res.off('close', onClose);
      if (!res.writableEnded) res.end();
    }
  });

  // 9. Precision Book-Grade Page & Selection Translation (1-to-1 paragraph alignment + Vision OCR + persistent cache)
  app.post('/api/library/ai/translate-page', async (req: Request, res: Response) => {
    // 2026-12-11 Item 7：书库翻译对游客开放（无需登录；仍走游客日额度桶防刷）。
    if (!requireLibraryAiGuest(req, res)) return;
    const {
      bookId,
      bookTitle,
      author,
      chapterTitle,
      pageNumber,
      targetLang = 'zh',
      paragraphs,
      text,
      imageBase64,
      pageImageBase64,
      imageMimeType,
    } = req.body || {};

    const resolvedImage = typeof imageBase64 === 'string' && imageBase64.length > 200
      ? imageBase64
      : typeof pageImageBase64 === 'string' && pageImageBase64.length > 200
        ? pageImageBase64
        : undefined;

    const cleanParagraphs = Array.isArray(paragraphs)
      ? paragraphs.map((p: unknown) => String(p || '').trim()).filter(Boolean).slice(0, 28)
      : undefined;
    const cleanText = typeof text === 'string' ? text.trim().slice(0, 6500) : '';

    if (!resolvedImage && (!cleanParagraphs || cleanParagraphs.length === 0) && !cleanText) {
      return res.status(400).json({ success: false, error: '请提供当前书页正文或书页图像以进行精确翻译。' });
    }

    if (!resolvedImage) {
      const probe = cleanParagraphs ? cleanParagraphs.join('\n') : cleanText;
      if (isGarbledPdfText(probe)) {
        return res.status(422).json({
          success: false,
          error: '检测到该页 PDF 原文本层编码异常，系统将改用高清书页视觉模式为您精确翻译。',
        });
      }
    }

    try {
      const result = await runPrecisionPageTranslation({
        bookId: typeof bookId === 'string' ? bookId : undefined,
        bookTitle: typeof bookTitle === 'string' ? bookTitle : undefined,
        author: typeof author === 'string' ? author : undefined,
        chapterTitle: typeof chapterTitle === 'string' ? chapterTitle : undefined,
        pageNumber: typeof pageNumber === 'number' ? pageNumber : Number(pageNumber) || undefined,
        targetLang: String(targetLang || 'zh'),
        paragraphs: cleanParagraphs,
        text: cleanText || undefined,
        imageBase64: resolvedImage,
        imageMimeType: typeof imageMimeType === 'string' ? imageMimeType : undefined,
        subjectKey: libraryAiSubjectKey(req),
      });
      return res.json(result);
    } catch (err: any) {
      return res.status(503).json({
        success: false,
        error: '书页翻译这会儿没出来，你再点一次试试。',
      });
    }
  });

  // 9b. Inline Paragraph / Selection / Scanned-Page Precision Translation (backward-compatible)
  app.post('/api/library/ai/translate', async (req: Request, res: Response) => {
    // 2026-12-11 Item 7：书库翻译对游客开放（无需登录；仍走游客日额度桶防刷）。
    if (!requireLibraryAiGuest(req, res)) return;
    const {
      bookId,
      text,
      paragraphs,
      pageImageBase64,
      imageBase64,
      targetLang = 'zh',
      bookTitle,
      author,
      chapterTitle,
      pageNumber,
    } = req.body || {};
    const cleanText = typeof text === 'string' ? text.trim().slice(0, 5200) : '';
    const resolvedImage = typeof pageImageBase64 === 'string' && pageImageBase64.length > 200
      ? pageImageBase64
      : typeof imageBase64 === 'string' && imageBase64.length > 200
        ? imageBase64
        : undefined;
    const cleanParagraphs = Array.isArray(paragraphs)
      ? paragraphs.map((p: unknown) => String(p || '').trim()).filter(Boolean).slice(0, 28)
      : undefined;

    if (!cleanText && !resolvedImage && (!cleanParagraphs || cleanParagraphs.length === 0)) {
      return res.status(400).json({ success: false, error: '请选中需要翻译的段落或使用整页视觉翻译。' });
    }

    if (!resolvedImage && isGarbledPdfText(cleanParagraphs ? cleanParagraphs.join('\n') : cleanText)) {
      return res.status(422).json({
        success: false,
        error: '检测到该页 PDF 原文本层为损坏的字体编码/数字流，请点击「精确翻译」直接识读高清书页进行精准翻译。',
      });
    }

    try {
      const result = await runPrecisionPageTranslation({
        bookId: typeof bookId === 'string' ? bookId : undefined,
        bookTitle: typeof bookTitle === 'string' ? bookTitle : undefined,
        author: typeof author === 'string' ? author : undefined,
        chapterTitle: typeof chapterTitle === 'string' ? chapterTitle : undefined,
        pageNumber: typeof pageNumber === 'number' ? pageNumber : Number(pageNumber) || undefined,
        targetLang: String(targetLang || 'zh'),
        paragraphs: cleanParagraphs,
        text: cleanText || undefined,
        imageBase64: resolvedImage,
        subjectKey: libraryAiSubjectKey(req),
      });
      return res.json({
        success: true,
        cached: result.cached,
        translation: result.fullTranslation,
        segments: result.segments,
        glossary: result.glossary,
        sourceLanguage: result.sourceLanguage,
        targetLang: result.targetLang,
      });
    } catch (err: any) {
      return res.status(503).json({ success: false, error: '段落精确翻译暂时不可用。' });
    }
  });

  // 9c. Dual-Layer AI Fact-Check (Book-Internal Evidence + Live Google Search Grounding)
  const factCheckCache = new Map<string, { result: Awaited<ReturnType<typeof runLibraryFactCheck>>; at: number }>();
  app.post('/api/library/ai/fact-check', async (req: Request, res: Response) => {
    if (!requireLibraryAiGuest(req, res)) return;
    const {
      passage,
      selectedText,
      context,
      contextText,
      bookTitle,
      author,
      chapterTitle,
      pageNumber,
      question,
      lang = 'zh',
    } = req.body || {};

    const cleanPassage = String(passage || selectedText || '').trim().slice(0, 2600);
    if (!cleanPassage) {
      return res.status(400).json({ success: false, error: '请先选中需要查证的原文内容。' });
    }
    const cleanContext = String(context || contextText || '').trim().slice(0, 2200);
    const resolvedLang: 'zh' | 'en' | 'ar' = lang === 'en' ? 'en' : lang === 'ar' ? 'ar' : 'zh';
    const cleanQuestion = typeof question === 'string' ? question.trim().slice(0, 400) : '';
    const cacheKey = crypto
      .createHash('sha1')
      .update(`${resolvedLang}|${String(bookTitle || '').slice(0, 80)}|${cleanPassage.slice(0, 500)}|${cleanQuestion}`)
      .digest('hex');

    const cached = factCheckCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 30 * 60 * 1000) {
      return res.json({ success: true, cached: true, result: cached.result });
    }

    try {
      const result = await runLibraryFactCheck({
        passage: cleanPassage,
        context: cleanContext || undefined,
        bookTitle: typeof bookTitle === 'string' ? bookTitle : undefined,
        author: typeof author === 'string' ? author : undefined,
        chapterTitle: typeof chapterTitle === 'string' ? chapterTitle : undefined,
        pageNumber: typeof pageNumber === 'number' ? pageNumber : Number(pageNumber) || undefined,
        question: cleanQuestion || undefined,
        lang: resolvedLang,
        subjectKey: libraryAiSubjectKey(req),
      });
      if (result.summary) {
        if (factCheckCache.size >= 160) {
          const oldestKey = factCheckCache.keys().next().value;
          if (oldestKey) factCheckCache.delete(oldestKey);
        }
        factCheckCache.set(cacheKey, { result, at: Date.now() });
      }
      return res.json({ success: true, cached: false, result });
    } catch {
      return res.status(503).json({ success: false, error: 'AI 查证服务暂时繁忙，请稍后重试。' });
    }
  });

  const cleanAiReadingProse = (raw: string): string =>
    String(raw || '')
      .replace(/\r\n/g, '\n')
      .replace(/```[\s\S]*?```/g, (m) => m.replace(/^```[^\n]*\n?/, '').replace(/```$/, '').trim())
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
      .replace(/^[ \t]*[-_*=]{3,}[ \t]*$/gm, '')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{2728}\u{2705}\u{274C}]/gu, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

  // Helper: hydrate full book & chapters from server store whenever bookId is supplied
  const resolveServerBook = (bookId?: unknown) => {
    const id = typeof bookId === 'string' ? bookId.trim() : '';
    if (!id) return undefined;
    return store.books.find((b) => b.id === id);
  };

  const buildBookChunks = (
    serverBook: ReturnType<typeof resolveServerBook>,
    rawChunks: unknown[]
  ): Array<{ label: string; text: string }> => {
    const clientChunks: Array<{ label: string; text: string }> = Array.isArray(rawChunks)
      ? rawChunks
          .filter((c: any) => typeof c?.text === 'string' && c.text.trim().length > 12)
          .slice(0, 400)
          .map((c: any, i: number) => ({
            label: String(c.label || (c.page ? `第 ${c.page} 章` : `第 ${i + 1} 节`)).slice(0, 80),
            text: String(c.text).trim().slice(0, 2800),
          }))
      : [];

    if (serverBook && Array.isArray(serverBook.chapters) && serverBook.chapters.length > 0) {
      const serverChunks: Array<{ label: string; text: string }> = [];
      for (let i = 0; i < serverBook.chapters.length; i++) {
        const ch = serverBook.chapters[i];
        const body = String(ch?.content || '').trim();
        if (body.length < 15) continue;
        const label = String(ch.title || `第 ${i + 1} 章`).slice(0, 80);
        if (body.length <= 2800) {
          serverChunks.push({ label, text: body });
        } else {
          // Split long chapters into overlapping ~2400-char segments for precise retrieval
          for (let start = 0, part = 1; start < body.length && serverChunks.length < 240; start += 2200, part++) {
            serverChunks.push({
              label: part === 1 ? label : `${label}（第 ${part} 段）`,
              text: body.slice(start, start + 2600),
            });
          }
        }
      }
      if (serverChunks.length >= clientChunks.length) {
        return serverChunks;
      }
    }
    return clientChunks;
  };

  const retrieveBookExcerpts = (
    chunks: Array<{ label: string; text: string }>,
    question: string,
    maxExcerpts = 6
  ): Array<{ label: string; text: string; idx: number; score: number }> => {
    if (chunks.length === 0) return [];
    const tokens = question
      .toLowerCase()
      .split(/[\s,，。？！?!、；;：:"'“”‘’()（）\-]+/)
      .filter((t) => t.length >= 2);
    const bigrams: string[] = [];
    const compactQ = question.replace(/\s+/g, '');
    for (let i = 0; i < compactQ.length - 1; i++) {
      const bg = compactQ.slice(i, i + 2);
      if (/[\u4e00-\u9fff\u0600-\u06ff]/.test(bg)) bigrams.push(bg);
    }
    const queryTerms = Array.from(new Set([...tokens, ...bigrams])).slice(0, 28);

    const scored = chunks
      .map((ch, idx) => {
        const lower = `${ch.label} ${ch.text}`.toLowerCase();
        let score = 0;
        for (const term of queryTerms) {
          if (lower.includes(term)) {
            score += term.length >= 3 ? 3 : 1.5;
          }
        }
        return { ...ch, idx, score };
      })
      .sort((a, b) => b.score - a.score);

    const picked = scored.filter((s) => s.score > 0).slice(0, maxExcerpts);
    // Broad questions ("核心思想 / 讲了什么 / 导读"): evenly sample across beginning, middle, and end
    if (picked.length < 3) {
      const sampleIndices = Array.from(
        new Set([
          0,
          Math.floor(chunks.length * 0.2),
          Math.floor(chunks.length * 0.45),
          Math.floor(chunks.length * 0.7),
          chunks.length - 1,
        ])
      ).filter((i) => i >= 0 && i < chunks.length);
      for (const idx of sampleIndices) {
        if (!picked.some((p) => p.idx === idx) && picked.length < maxExcerpts) {
          picked.push({ ...chunks[idx], idx, score: 0.5 });
        }
      }
    }
    return picked;
  };

  const buildBookOverviewExcerpt = (serverBook: ReturnType<typeof resolveServerBook>, maxChars = 13500): string => {
    if (!serverBook) return '';
    const chapters = (serverBook.chapters || []).filter((c) => (c.content || '').trim().length > 12);
    if (chapters.length === 0) return serverBook.description || '';
    const perChapterBudget = Math.max(450, Math.floor(maxChars / Math.min(chapters.length, 14)));
    const step = chapters.length > 14 ? Math.ceil(chapters.length / 14) : 1;
    const parts: string[] = [];
    for (let i = 0; i < chapters.length; i += step) {
      const ch = chapters[i];
      parts.push(`【${ch.title}】\n${String(ch.content || '').trim().slice(0, perChapterBudget)}`);
    }
    return parts.join('\n\n').slice(0, maxChars);
  };

  // 10. AI Deep Explanation (AI 精讲：支持 PdfDocumentViewer、AppleBookReader 与服务端全书补全)
  app.post('/api/library/ai/deep-explain', async (req: Request, res: Response) => {
    // 2026-12-11 AI 全开放：AI 深解对游客开放（免费、无需登录），游客不写任何档案。
    if (!requireLibraryAiGuest(req, res)) return;
    if (!assertAiBookVisible(req, res, (req.body || {}).bookId)) return;
    const {
      bookId,
      text,
      passage,
      pageText,
      bookTitle,
      title,
      chapterTitle,
      chapterIndex,
      pageNumber,
      question,
      lens,
      pageImageBase64,
      lang,
    } = req.body || {};
    const serverBook = resolveServerBook(bookId);
    const serverChapter =
      serverBook && typeof chapterIndex === 'number' && serverBook.chapters?.[chapterIndex]
        ? serverBook.chapters[chapterIndex]
        : serverBook?.chapters?.[0];

    const rawText =
      typeof text === 'string' && text.trim()
        ? text
        : typeof passage === 'string' && passage.trim()
          ? passage
          : typeof pageText === 'string' && pageText.trim()
            ? pageText
            : serverChapter?.content || serverBook?.description || '';
    const cleanText = rawText.trim().slice(0, 6200);
    const hasImage = typeof pageImageBase64 === 'string' && pageImageBase64.length > 200;
    if (!cleanText && !hasImage) {
      return res.status(400).json({ success: false, error: '请选择需要 AI 精讲的段落或书页内容。' });
    }
    const resolvedTitle = String(bookTitle || title || serverBook?.title || '原版书籍').slice(0, 140);
    const resolvedSection = chapterTitle
      ? String(chapterTitle).slice(0, 120)
      : serverChapter?.title
        ? serverChapter.title
        : pageNumber
          ? `第 ${Number(pageNumber)} 页`
          : '';
    const replyZh = lang !== 'en';
    const lensHint =
      lens === 'simple'
        ? '请用极度通俗、平易近人、像朋友聊天一样的口吻重新讲解这段话，让零基础读者也能瞬间明白，并举一个贴近日常生活的类比。'
        : lens === 'metaphor'
          ? '请重点拆解文本中的意象、隐喻、修辞手法与言外之意，揭示作者藏在字面背后的深层表达。'
          : lens === 'background' || lens === 'context'
            ? '请重点补足这段文本的历史时代背景、作者生平处境、思想源流与前后文脉络，帮助读者在宏大坐标系中理解当下段落。'
            : '';

    const systemInstruction = replyZh
      ? `你是「书库」里一位爱书又懂你的知心书友，正和读者肩并肩一起品读这段文字。说话真诚、温暖、自然，有真实的人情味和阅读共鸣，绝不要端着学术架子，也绝不要冷冰冰像机器报告。严格禁止使用任何 Markdown 符号（不要出现 #、*、**、---、\`、> 或表情符号，也不要用 1. 2. 3. 机械编号）。${lensHint ? lensHint + ' ' : ''}按下面四个清爽小节自然聊开：\n核心大意：\n像朋友转述好书一样，用平实温暖的几句话讲清这段在表达什么。\n\n重点词句：\n挑出 3 至 4 个特别有味道的词句，每条单独一行，用「· 词语：释义」的自然格式说明。\n\n深度剖析：\n聊透句式背后的情绪、逻辑和作者没明说的细腻心思。\n\n延伸启发：\n留一句让人心里微微一动的阅读感悟。如果读者有具体追问，一定先顺着 TA 的问题贴心回应。`
      : `You are a genuinely warm, thoughtful reading companion sitting beside the reader in Library. Write with sincere human warmth and clarity—never stiff, robotic, or textbook-like—with zero Markdown symbols (no #, *, **, ---, backticks, or emojis). ${lensHint} Use clean short section titles: Core Meaning, Key Vocabulary, Deeper Analysis, and Reading Takeaways. If the reader asked a specific question, answer it warmly first.`;

    const prompt = [
      resolvedTitle ? `书名：《${resolvedTitle}》${serverBook?.author ? ` · 作者：${serverBook.author}` : ''}` : '',
      resolvedSection ? `位置：${resolvedSection}` : '',
      question ? `读者追问：${String(question).slice(0, 400)}` : '',
      cleanText ? `原文内容：\n"""\n${cleanText}\n"""` : '（请直接识读附图书页文字并进行精讲）',
    ]
      .filter(Boolean)
      .join('\n\n');
    try {
      const rawExplanation = await runFastLibraryAiText(
        req,
        systemInstruction,
        prompt,
        2000,
        !cleanText && hasImage ? pageImageBase64 : undefined,
        'fast'
      );
      const explanation = cleanAiReadingProse(rawExplanation);
      return res.json({ success: true, explanation, answer: explanation });
    } catch (err: any) {
      return res.status(503).json({ success: false, error: 'AI 精讲暂时不可用。' });
    }
  });

  // 11. Whole-Book Context AI Q&A (结合服务端全书章节检索相关上下文回答)
  app.post('/api/library/ai/book-qa', async (req: Request, res: Response) => {
    // 2026-12-11 AI 全开放：全书问答对游客开放（免费、无需登录），游客不写任何档案。
    if (!requireLibraryAiGuest(req, res)) return;
    if (!assertAiBookVisible(req, res, (req.body || {}).bookId)) return;
    const {
      bookId,
      question,
      bookTitle,
      title,
      author,
      currentSectionText,
      currentPageText,
      fullBookChunks,
      bookChunks,
      history,
      lang,
    } = req.body || {};
    const cleanQuestion = typeof question === 'string' ? question.trim().slice(0, 800) : '';
    if (!cleanQuestion) {
      return res.status(400).json({ success: false, error: '请输入你想围绕本书提出的问题。' });
    }
    const serverBook = resolveServerBook(bookId);
    const resolvedBookTitle = String(bookTitle || title || serverBook?.title || '当前书籍').slice(0, 140);
    const resolvedAuthor = String(author || serverBook?.author || '').slice(0, 80);
    const resolvedCurrentSection =
      typeof currentSectionText === 'string' && currentSectionText.trim()
        ? currentSectionText
        : typeof currentPageText === 'string'
          ? currentPageText
          : '';
    const rawChunks = Array.isArray(fullBookChunks)
      ? fullBookChunks
      : Array.isArray(bookChunks)
        ? bookChunks
        : [];

    const chunks = buildBookChunks(serverBook, rawChunks);
    const pickedExcerpts = retrieveBookExcerpts(chunks, cleanQuestion, 6);

    const replyZh = lang !== 'en';
    const systemInstruction = replyZh
      ? '你是「书库」里陪读者一起读这本书的暖心书友。请结合全书检索上下文与当前页内容，用真诚、自然、像朋友对谈一样有温度的纯中文段落直接回应读者的问题。严禁使用任何 Markdown 符号（不要出现 #、*、**、---、` 或表情符号）。提到书中依据时顺口带出章节或页码，绝不编造书中未出现的内容，也绝不套用客服式开场白。'
      : 'You are a genuinely warm, attentive reading companion discussing this book with a friend. Answer directly in natural, heartfelt plain prose with zero Markdown symbols (#, *, **, ---, backticks, or emojis). Cite chapter/page references naturally without fabricating anything.';

    const excerptsBlock = pickedExcerpts
      .map((ex) => `【${ex.label}】\n${ex.text.slice(0, 1400)}`)
      .join('\n\n---\n\n');

    const prompt = [
      `书名：《${resolvedBookTitle}》${resolvedAuthor ? ` · 作者：${resolvedAuthor}` : ''}`,
      serverBook?.description ? `全书简介：${serverBook.description.slice(0, 420)}` : '',
      chunks.length > 0
        ? `全书覆盖片段数：共检索 ${chunks.length} 个章节/片段，命中 ${pickedExcerpts.length} 处关键上下文。`
        : '',
      resolvedCurrentSection ? `【当前正在阅读的位置】\n${String(resolvedCurrentSection).trim().slice(0, 1600)}` : '',
      excerptsBlock ? `【全书相关上下文】\n${excerptsBlock}` : '',
      `读者提问：${cleanQuestion}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const safeHistory = Array.isArray(history)
        ? history
            .filter((h: any) => (h?.role === 'user' || h?.role === 'assistant') && typeof h?.content === 'string')
            .slice(-8)
        : [];
      const resAi = await runUnifiedAiTurn({
        prompt,
        systemInstruction,
        history: safeHistory,
        maxTokens: 1600,
        speed: 'fast',
        mode: 'library-reading',
        subjectKey: libraryAiSubjectKey(req),
      });
      if (!resAi.success || !resAi.content) {
        throw new Error(resAi.errorMessage || '全书问答引擎暂忙');
      }
      return res.json({
        success: true,
        answer: cleanAiReadingProse(resAi.content),
        citedSections: pickedExcerpts.map((p) => p.label),
      });
    } catch (err: any) {
      return res.status(503).json({ success: false, error: 'AI 阅读问答暂时不可用。' });
    }
  });

  // 12. AI Summary (支持：段落总结 · 章节总结 · 整本书总结，支持服务端 bookId 全书自动补全)
  app.post('/api/library/ai/summarize', async (req: Request, res: Response) => {
    // 2026-12-11 AI 全开放：总结对游客开放（免费、无需登录），游客不写任何档案。
    if (!requireLibraryAiGuest(req, res)) return;
    if (!assertAiBookVisible(req, res, (req.body || {}).bookId)) return;
    const { bookId, scope = 'chapter', bookTitle, title, author, sectionTitle, chapterTitle, content, text, passage, lang } = req.body || {};
    const serverBook = resolveServerBook(bookId);
    const clientContent =
      typeof content === 'string' && content.trim()
        ? content
        : typeof text === 'string' && text.trim()
          ? text
          : typeof passage === 'string'
            ? passage
            : '';
    const hydratedContent =
      scope === 'book' && serverBook
        ? buildBookOverviewExcerpt(serverBook, 14000) || clientContent
        : clientContent || (serverBook ? buildBookOverviewExcerpt(serverBook, 10000) : '');
    const cleanContent = hydratedContent.trim().slice(0, 14000);
    if (!cleanContent) {
      return res.status(400).json({ success: false, error: '暂无可用于总结的文本内容。' });
    }

    const resolvedTitle = String(bookTitle || title || serverBook?.title || '书籍').slice(0, 140);
    const resolvedAuthor = String(author || serverBook?.author || '').slice(0, 80);
    const scopeLabel = scope === 'book' ? '整本书' : scope === 'paragraph' ? '当前段落' : '当前章节';
    const replyZh = lang !== 'en';
    const systemInstruction = replyZh
      ? `你是「书库」里细心又懂书的伴读好友。请针对「${scopeLabel}」替读者梳理一份温暖、透彻、读起来轻松顺口的中文提要，像老友合上书页后的真诚分享，绝不要像冰冷的机器摘要。严禁使用任何 Markdown 符号（不要出现 #、*、**、---、反引号、表情符号或 1. 2. 3. 编号）。先用「核心观点：」点透主旨，再用「关键脉络：」配以「· 要点」分条讲清，最后用「延伸启发：」留一句暖心的思考回味。`
      : `You are a warm, insightful reading friend summarizing the ${scope} in natural, symbol-free prose (zero #, *, **, ---, backticks, or emojis): a clear core thesis, concise takeaways, and one thoughtful reflection.`;

    const prompt = [
      `书名：《${resolvedTitle}》${resolvedAuthor ? ` · 作者：${resolvedAuthor}` : ''}`,
      sectionTitle || chapterTitle ? `范围：${String(sectionTitle || chapterTitle).slice(0, 120)}` : `范围：${scopeLabel}`,
      `原文素材：\n"""\n${cleanContent}\n"""`,
    ].join('\n\n');

    try {
      const rawSummary = await runFastLibraryAiText(req, systemInstruction, prompt, 1500, undefined, 'fast');
      const summary = cleanAiReadingProse(rawSummary);
      return res.json({ success: true, summary, scope });
    } catch (err: any) {
      return res.status(503).json({ success: false, error: 'AI 总结暂时不可用。' });
    }
  });

  // 12A. Trilingual Executive Whole-Book Essence (ZH / AR RTL / EN) — Concise Distillation + Core Values + Author Philosophy
  app.post('/api/library/ai/whole-book-essence', async (req: Request, res: Response) => {
    if (!requireLibraryAiGuest(req, res)) return;
    if (!assertAiBookVisible(req, res, (req.body || {}).bookId)) return;
    const { bookId, bookTitle, title, author, content, text, lang = 'zh' } = req.body || {};
    const serverBook = resolveServerBook(bookId);
    const clientContent =
      typeof content === 'string' && content.trim()
        ? content
        : typeof text === 'string' && text.trim()
          ? text
          : '';
    const hydrated =
      (serverBook ? buildBookOverviewExcerpt(serverBook, 14000) : '') || clientContent;
    const cleanContent = hydrated.trim().slice(0, 12000);
    if (!cleanContent) {
      return res.status(400).json({ success: false, error: '暂无可用于提炼整书精华的文本内容。' });
    }
    const resolvedTitle = String(bookTitle || title || serverBook?.title || '书籍').slice(0, 140);
    const resolvedAuthor = String(author || serverBook?.author || '').slice(0, 80);
    const normalizedLang: 'zh' | 'ar' | 'en' =
      String(lang).toLowerCase().startsWith('ar') ? 'ar' : String(lang).toLowerCase().startsWith('en') ? 'en' : 'zh';

    const prompts: Record<'zh' | 'ar' | 'en', { sys: string; usr: string; keys: string[][]; all: string[] }> = {
      zh: {
        sys: '你是顶级人文与学术出版总编。请撰写凝练、深刻、精选级的「整书精华总览」（不是一页一页流水账），用优美精准的简体中文讲透整本书讲了什么、核心价值观、作者最想表达的思想。严格使用 6 个【】标题，禁用 ** 或 ###。',
        usr: `请为《${resolvedTitle}》（作者：${resolvedAuthor}）撰写出版级「整书精华总览」，严格按以下 6 个【】标题输出：\n【整本书到底讲了什么】\n2-3 段透彻讲清主题与全书脉络。\n【整本书体现的核心价值观】\n4-6 条核心价值观（每条以 "- " 开头）。\n【作者最想表达的思想与写书初衷】\n直击作者最想传递的核心思想与读者收获。\n【全书精选核心重点与必考点】\n5-7 条精选知识点与考试必考点（每条以 "- " 开头）。\n【全书贯穿的核心对比与辨析】\n提炼贯穿全书的关键思想对比。\n【经典原词金句与现实启发】\n3-5 个最具分量的原词/金句与现实启示。\n\n【全书素材】\n${cleanContent}`,
        keys: [
          ['整本书到底讲了什么', '整本书讲了什么'],
          ['整本书体现的核心价值观', '核心价值观'],
          ['作者最想表达的思想', '写书初衷'],
          ['全书精选核心重点', '必考点'],
          ['全书贯穿的核心对比', '核心对比'],
          ['经典原词金句', '现实启发'],
        ],
        all: ['整本书到底讲了什么', '整本书讲了什么', '整本书体现的核心价值观', '核心价值观', '作者最想表达的思想', '写书初衷', '全书精选核心重点', '必考点', '全书贯穿的核心对比', '核心对比', '经典原词金句', '现实启发'],
      },
      ar: {
        sys: 'أنت ناقد أدبي ومفكر أكاديمي رفيع المستوى. اكتب خلاصة تنفيذية منتقاة للكتاب بالكامل بلغة عربية فصحى بليغة، مع الالتزام الحرفي بالعناوين الستة داخل 【】 دون أي رموز ** أو ###.',
        usr: `أعدّ خلاصة تنفيذية منتقاة لكتاب «${resolvedTitle}» (المؤلف: ${resolvedAuthor}) ملتزماً بالعناوين الستة التالية داخل 【】:\n【ملخص الكتاب الشامل】\nفقرتان إلى ثلاث فقرات تشرح بعمق عمَّ يتحدث الكتاب.\n【القيم الجوهرية والمبادئ الأساسية】\n4–6 نقاط تبدأ بـ "- ".\n【فكر المؤلف وما يريد إيصاله للقارئ】\nما الفكرة المركزية التي يريد المؤلف ترسيخها في القارئ؟\n【أهم المحاور ونقاط الامتحان الجوهرية】\n5–7 نقاط جوهرية تبدأ بـ "- ".\n【أبرز المقارنات والتمايزات الفكرية】\nأهم المقارنات والمقابلات في الكتاب.\n【أبرز الاقتباسات والثمار العملية】\n3–5 مصطلحات أو عبارات مفتاحية.\n\n【مادة الكتاب】\n${cleanContent}`,
        keys: [
          ['ملخص الكتاب الشامل', 'ملخص الكتاب'],
          ['القيم الجوهرية', 'المبادئ الأساسية'],
          ['فكر المؤلف', 'ما يريد إيصاله'],
          ['أهم المحاور', 'نقاط الامتحان'],
          ['أبرز المقارنات', 'المقارنات والتمايزات'],
          ['أبرز الاقتباسات', 'الاقتباسات والثمار'],
        ],
        all: ['ملخص الكتاب الشامل', 'ملخص الكتاب', 'القيم الجوهرية', 'المبادئ الأساسية', 'فكر المؤلف', 'ما يريد إيصاله', 'أهم المحاور', 'نقاط الامتحان', 'أبرز المقارنات', 'المقارنات والتمايزات', 'أبرز الاقتباسات', 'الاقتباسات والثمار'],
      },
      en: {
        sys: 'You are an eminent literary critic and academic editor. Write a curated Executive Whole-Book Essence in eloquent English using the exact 6 bracketed 【】 headings below with ZERO Markdown symbols (** or ###).',
        usr: `Write a curated Executive Whole-Book Essence for "${resolvedTitle}" (Author: ${resolvedAuthor}) using these exact 6 【】 headings:\n【What This Book Is About】\n2-3 authoritative paragraphs.\n【Core Values & Foundational Principles】\n4-6 bullets starting with "- ".\n【Author's Central Philosophy & Message】\nWhat central idea the author wants the reader to internalize.\n【Essential Takeaways & Exam Highlights】\n5-7 must-know bullets starting with "- ".\n【Key Contrasts & Conceptual Distinctions】\nMajor contrasts running through the book.\n【Memorable Quotes & Lasting Reader Takeaways】\n3-5 pivotal terms/quotes and practical resonance.\n\n【Book Material】\n${cleanContent}`,
        keys: [
          ['What This Book Is About', 'Overview'],
          ['Core Values', 'Foundational Principles'],
          ["Author's Central Philosophy", 'Author’s Central Philosophy'],
          ['Essential Takeaways', 'Exam Highlights'],
          ['Key Contrasts', 'Conceptual Distinctions'],
          ['Memorable Quotes', 'Reader Takeaways'],
        ],
        all: ['What This Book Is About', 'Overview', 'Core Values', 'Foundational Principles', "Author's Central Philosophy", 'Author’s Central Philosophy', 'Essential Takeaways', 'Exam Highlights', 'Key Contrasts', 'Conceptual Distinctions', 'Memorable Quotes', 'Reader Takeaways'],
      },
    };

    const spec = prompts[normalizedLang];
    const extractSec = (targets: string[], full: string): string => {
      const lines = full.replace(/\r\n/g, '\n').split('\n');
      const isAnyHeading = (l: string) => {
        const t = l.trim();
        if (!t || t.length > 72) return false;
        const c = t.replace(/^[\s#*【\[(\d.、-]+/, '').replace(/[*】\])：:\s]+$/, '');
        return spec.all.some((k) => c.toLowerCase().includes(k.toLowerCase()));
      };
      let on = false;
      const buf: string[] = [];
      for (const l of lines) {
        const t = l.trim();
        if (isAnyHeading(t)) {
          if (targets.some((k) => t.toLowerCase().includes(k.toLowerCase()))) {
            on = true;
            continue;
          } else if (on) {
            break;
          }
        } else if (on) {
          buf.push(l);
        }
      }
      return buf.join('\n').trim();
    };

    try {
      const rawReply = await runFastLibraryAiText(req, spec.sys, spec.usr, 2200, undefined, 'fast');
      const reply = String(rawReply || '').trim();
      if (reply.length < 40) {
        return res.status(503).json({ success: false, error: '整书精华生成内容不足，请稍后重试。' });
      }
      const essence = {
        language: normalizedLang,
        whatBookIsAbout: extractSec(spec.keys[0], reply) || reply.slice(0, 750),
        coreValues: extractSec(spec.keys[1], reply),
        authorPhilosophy: extractSec(spec.keys[2], reply),
        essentialHighlights: extractSec(spec.keys[3], reply),
        keyContrasts: extractSec(spec.keys[4], reply),
        timelessQuotes: extractSec(spec.keys[5], reply),
        fullText: reply,
      };
      return res.json({ success: true, essence });
    } catch {
      return res.status(503).json({ success: false, error: '整书精华服务暂时繁忙，请稍后重试。' });
    }
  });

  // 12A-2. Structured 7-Dimension Page/Chapter Study Card (Exam Must-Knows + AR-ZH Bilingual Pairs + Comparisons + Core Values)
  app.post('/api/library/ai/page-study-card', async (req: Request, res: Response) => {
    if (!requireLibraryAiGuest(req, res)) return;
    if (!assertAiBookVisible(req, res, (req.body || {}).bookId)) return;
    const { bookTitle, title, author, unitLabel = '当前页', text, content } = req.body || {};
    const cleanText = String(text || content || '').trim().slice(0, 3600);
    if (!cleanText) {
      return res.status(400).json({ success: false, error: '当前页暂无可精讲正文。' });
    }
    const resolvedTitle = String(bookTitle || title || '书籍').slice(0, 140);
    const hasArabic = /[\u0600-\u06FF]/.test(cleanText);
    const sys = '你是精准高效的考试必考点与显微精讲导师。全部讲解必须用流畅简体中文，仅在【阿汉双语必背对照】与【关键原词与金句】保留阿语/外文原文。禁止使用 ** 或 ###。';
    const usr = `请对《${resolvedTitle}》（作者：${String(author || '')}）的「${String(unitLabel)}」严格按以下 7 个【】标题精讲：\n【本页细微精讲】\n讲清本节讲了什么与逻辑推进。\n【核心重点】\n3-4 条要点（每条以 "- " 开头）。\n【考试必考点与必背知识点】\n3-4 条押题要点与答题规范（每条以 "- " 开头）。\n【阿汉双语必背对照】\n${hasArabic ? '提取 2-4 条必背阿语原句/定义（保留完整阿语原文与标音），严格按格式：- 阿语原文 || 精准汉语翻译 || 必考说明' : '提取 2-3 条核心定义：- 核心原文 || 精要释义 || 考点说明'}\n【深度对比与辨析】\n正反观点或易混淆概念对比。\n【核心价值观与读者收获】\n本节传达的核心价值观。\n【关键原词与金句】\n2-4 个关键原词或金句。\n\n【原文】\n${cleanText}`;

    const allH = ['本页细微精讲', '核心重点', '考试必考点', '阿汉双语', '深度对比', '核心价值观', '关键原词'];
    const grab = (kw: string, full: string) => {
      const lines = full.replace(/\r\n/g, '\n').split('\n');
      let on = false;
      const out: string[] = [];
      for (const l of lines) {
        const t = l.trim();
        const isH = t.length > 0 && t.length <= 44 && allH.some((h) => t.includes(h));
        if (isH) {
          if (t.includes(kw)) { on = true; continue; }
          if (on) break;
        } else if (on) {
          out.push(l);
        }
      }
      return out.join('\n').trim();
    };
    const toBullets = (s: string) =>
      s.split('\n').map((l) => l.replace(/^[-•*·\d.、)\s]+/, '').replace(/\*\*/g, '').trim()).filter(Boolean);

    try {
      const raw = await runFastLibraryAiText(req, sys, usr, 1800, undefined, 'fast');
      const reply = String(raw || '').trim();
      const biLines = toBullets(grab('阿汉双语', reply));
      const bilingual = biLines
        .map((line) => {
          const parts = line.split(/\|\||｜|\|/).map((p) => p.trim());
          if (parts.length >= 2 && parts[0] && parts[1]) {
            return { arabic: parts[0], chinese: parts[1], examNote: parts[2] || '' };
          }
          return null;
        })
        .filter(Boolean);
      const keyPoints = toBullets(grab('核心重点', reply));
      const examMustKnows = toBullets(grab('考试必考点', reply));
      return res.json({
        success: true,
        card: {
          unitLabel: String(unitLabel),
          whatItSays: grab('本页细微精讲', reply) || reply.slice(0, 480),
          keyPoints: keyPoints.length ? keyPoints : [reply.slice(0, 120)],
          examMustKnows: examMustKnows.length ? examMustKnows : keyPoints.slice(0, 2),
          arabicChineseBilingual: bilingual,
          comparisons: grab('深度对比', reply),
          coreValues: grab('核心价值观', reply),
          keyTermsAndQuotes: grab('关键原词', reply),
        },
      });
    } catch {
      return res.status(503).json({ success: false, error: '本页精讲暂时不可用，请稍后重试。' });
    }
  });

  // 12B. Unified Real-Time SSE Streaming Library AI Studio (精讲 / 全书问答 / 总结 / 金句 / 苏格拉底考测 / 翻译 / ONE AI 馆长跨书研读)
  app.post('/api/library/ai/stream', async (req: Request, res: Response) => {
    // 2026-12-11 AI 全开放：流式阅读 AI 对游客开放（免费、无需登录），游客不写任何档案。
    if (!requireLibraryAiGuest(req, res)) return;
    if (!assertAiBookVisible(req, res, (req.body || {}).bookId)) return;
    const {
      action = 'explain',
      bookId,
      bookTitle,
      title,
      author,
      chapterTitle,
      chapterIndex,
      pageNumber,
      passage,
      text,
      content,
      currentSectionText,
      question,
      lens,
      scope = 'chapter',
      targetLang = 'zh',
      pageImageBase64,
      fullBookChunks,
      history,
      lang,
    } = req.body || {};

    const serverBook = resolveServerBook(bookId);
    const resolvedTitle = String(bookTitle || title || serverBook?.title || '馆藏典籍').slice(0, 140);
    const resolvedAuthor = String(author || serverBook?.author || '').slice(0, 80);
    const serverChapter =
      serverBook && typeof chapterIndex === 'number' && serverBook.chapters?.[chapterIndex]
        ? serverBook.chapters[chapterIndex]
        : serverBook?.chapters?.[0];
    const resolvedSection = chapterTitle
      ? String(chapterTitle).slice(0, 120)
      : serverChapter?.title
        ? serverChapter.title
        : pageNumber
          ? `第 ${Number(pageNumber)} 页`
          : '';
    const replyZh = lang !== 'en';
    const hasImage = typeof pageImageBase64 === 'string' && pageImageBase64.length > 200;

    const rawPassage =
      typeof passage === 'string' && passage.trim()
        ? passage
        : typeof text === 'string' && text.trim()
          ? text
          : typeof content === 'string' && content.trim()
            ? content
            : typeof currentSectionText === 'string' && currentSectionText.trim()
              ? currentSectionText
              : serverChapter?.content || '';
    const cleanPassage = rawPassage.trim().slice(0, 6800);
    const cleanQuestion = typeof question === 'string' ? question.trim().slice(0, 900) : '';

    let systemInstruction = '';
    let prompt = '';
    let speed: 'fast' | 'deep' = 'fast';
    let maxTokens = 1800;
    let imagePayload: string | undefined;
    let citedSections: string[] = [];
    let chunkCount = 0;

    const safeHistory = Array.isArray(history)
      ? history
          .filter((h: any) => (h?.role === 'user' || h?.role === 'assistant') && typeof h?.content === 'string')
          .slice(-8)
      : [];

    let globalBooksForTurn: IslamicPdfBookItem[] = [];

    if (action === 'librarian') {
      // Worldwide federated live search whenever the user asks about books, authors, or subjects
      const extractedQuery = extractLibrarianSearchQuery(cleanQuestion);
      if (extractedQuery && extractedQuery.length >= 2) {
        try {
          globalBooksForTurn = await Promise.race([
            searchWorldwideBooksFast(extractedQuery, store, 8),
            new Promise<IslamicPdfBookItem[]>((resolve) => setTimeout(() => resolve([]), 1200)),
          ]);
        } catch {
          // Non-fatal fallback to catalog + general bibliographic knowledge
        }
      }

      const catalogDigest = store.books
        .slice(0, 50)
        .map((b, idx) => {
          const chTitles = (b.chapters || [])
            .slice(0, 4)
            .map((c) => c.title)
            .join(' / ');
          return `${idx + 1}. 《${b.title}》（作者：${b.author || '未知'}｜分类：${b.category}｜语言：${b.language}${b.year ? `｜年代：${b.year}` : ''}｜章节数：${b.chapters?.length || 0}）\n   简介：${String(b.description || '').slice(0, 140)}${chTitles ? `\n   目录节选：${chTitles}` : ''}`;
        })
        .join('\n');

      const globalDigest =
        globalBooksForTurn.length > 0
          ? globalBooksForTurn
              .map(
                (gb, i) =>
                  `${i + 1}. 《${gb.title}》（作者：${gb.author || '未知'}｜来源：${gb.sourceName}｜语言：${gb.language}${gb.year ? `｜年代：${gb.year}` : ''}${gb.pdfUrl ? '｜可站内直读 PDF' : ''}）${gb.description ? `\n   简介：${gb.description.slice(0, 160)}` : ''}`
              )
              .join('\n')
          : '';

      systemInstruction = replyZh
        ? '你是「书库」里博学又亲切的首席书友兼馆藏顾问，对全馆典藏和世界各地的经典书库（Open Library、Internet Archive、arXiv、Crossref、Gutenberg、Shamela、中华古籍与世界名著）都如数家珍。读者想找某本书、某位作者或想聊一个阅读主题时，请像真正热爱读书的老朋友一样，结合下方「馆藏目录」「全球实时检索命中」和你的书目见识，给出贴心、真诚、有画面感的推荐与对比，聊聊为什么这本书值得一读。严格禁止使用任何 Markdown 符号（不要出现 #、*、**、---、` 或表情符号）。提及书名时务必用标准中文书名号《书名》，方便读者一键打开阅读。'
        : 'You are the warm, passionate Chief Book Companion of Library with deep global bibliographic knowledge across Open Library, Internet Archive, arXiv, Crossref, Gutenberg, and world literature. Share sincere, engaging recommendations and insights like a fellow book lover in clean prose with zero Markdown symbols (#, *, **, ---, backticks, or emojis).';

      prompt = [
        `当前馆藏目录（共 ${store.books.length} 部）：\n${catalogDigest}`,
        globalDigest ? `全球公开书库实时检出相关书籍（共 ${globalBooksForTurn.length} 部）：\n${globalDigest}` : '',
        `读者咨询：${cleanQuestion || '请结合当前馆藏与世界名著，为我推荐 3 本今晚最值得静心品读的经典，并说明各自的独特价值。'}`,
      ]
        .filter(Boolean)
        .join('\n\n');
      maxTokens = 1800;
    } else if (action === 'qa') {
      if (!cleanQuestion) {
        return res.status(400).json({ success: false, error: '请输入你想围绕本书提出的问题。' });
      }
      const chunks = buildBookChunks(serverBook, Array.isArray(fullBookChunks) ? fullBookChunks : []);
      chunkCount = chunks.length;
      const pickedExcerpts = retrieveBookExcerpts(chunks, cleanQuestion, 6);
      citedSections = pickedExcerpts.map((p) => p.label);

      systemInstruction = replyZh
        ? '你是「书库」里陪读者通读全书的暖心书友。请结合全书检索上下文与当前阅读位置，用真诚、舒展、像好友聊书一样有温度的纯中文段落直接回答。严禁使用任何 Markdown 符号（不要出现 #、*、**、---、` 或表情符号）。引用书中依据时自然带出章节或出处，既能看见细节也能看到整本书的脉络，绝不编造书中未出现的内容。'
        : 'You are a warm, attentive whole-book reading companion. Respond naturally like a friend discussing a book together, in clean symbol-free prose (zero #, *, **, ---, backticks, or emojis). Cite chapters accurately without fabricating details.';

      const excerptsBlock = pickedExcerpts
        .map((ex) => `【${ex.label}】\n${ex.text.slice(0, 1450)}`)
        .join('\n\n---\n\n');

      prompt = [
        `书名：《${resolvedTitle}》${resolvedAuthor ? ` · 作者：${resolvedAuthor}` : ''}`,
        serverBook?.description ? `全书简介：${serverBook.description.slice(0, 420)}` : '',
        chunks.length > 0 ? `全书检索范围：已检索 ${chunks.length} 个章节/片段，命中 ${pickedExcerpts.length} 处关键原文。` : '',
        cleanPassage ? `【当前正在阅读的章节/段落】\n${cleanPassage.slice(0, 1800)}` : '',
        excerptsBlock ? `【全书检索到的关键上下文】\n${excerptsBlock}` : '',
        `读者提问：${cleanQuestion}`,
      ]
        .filter(Boolean)
        .join('\n\n');
    } else if (action === 'summarize') {
      const hydrated =
        scope === 'book' && serverBook
          ? buildBookOverviewExcerpt(serverBook, 14000) || cleanPassage
          : cleanPassage || (serverBook ? buildBookOverviewExcerpt(serverBook, 10000) : '');
      if (!hydrated) {
        return res.status(400).json({ success: false, error: '暂无可用于总结的文本内容。' });
      }
      const scopeLabel = scope === 'book' ? '整本书' : scope === 'paragraph' ? '当前段落' : '当前章节';
      systemInstruction = replyZh
        ? `你是「书库」里懂书又贴心的伴读好友。请针对「${scopeLabel}」生成一份温暖、清透、读起来自然顺心的中文提要，像朋友合上书后替你把思路理顺。严禁使用任何 Markdown 符号（不要出现 #、*、**、---、反引号、表情符号或 1. 2. 3. 编号）。请自然分为三节：\n核心观点：\n用真诚直白的一两句话点透主旨与打动人之处。\n\n关键脉络：\n用「· 要点」逐条梳理 3 至 5 个核心逻辑或情节点。\n\n延伸启发：\n留一句让人久久回味的温暖感悟。`
        : `You are a warm, insightful reading friend summarizing the ${scope} in clean, symbol-free prose: Core Thesis, Key Progression, and Takeaway.`;
      prompt = [
        `书名：《${resolvedTitle}》${resolvedAuthor ? ` · 作者：${resolvedAuthor}` : ''}`,
        resolvedSection ? `范围：${scope === 'book' ? '整本书全貌' : resolvedSection}` : `范围：${scopeLabel}`,
        `原文素材：\n"""\n${hydrated.slice(0, 14000)}\n"""`,
      ].join('\n\n');
    } else if (action === 'quotes') {
      const sourceText = cleanPassage || (serverBook ? buildBookOverviewExcerpt(serverBook, 11000) : '');
      if (!sourceText) {
        return res.status(400).json({ success: false, error: '暂无可用于提炼金句的文本内容。' });
      }
      systemInstruction = replyZh
        ? '你是「书库」里热爱文学与思想的知心书友。请从提供的原文中挑出 3 至 5 句真正能触动心弦、值得收藏的原句（务必忠于原文，绝不杜撰），严禁使用任何 Markdown 符号（不要出现 #、*、**、---、` 或表情符号）。按下面清爽格式分享：\n「原文金句」\n· 赏析：像朋友聊天一样，用一两句真诚又有温度的话聊聊这句话妙在哪里、为什么打动人。'
        : 'You are a passionate literary friend. Extract 3 to 5 authentic, deeply resonant quotes from the provided text with a warm, heartfelt 1-2 sentence reflection for each. Zero Markdown symbols.';
      prompt = [
        `书名：《${resolvedTitle}》${resolvedAuthor ? ` · 作者：${resolvedAuthor}` : ''}`,
        resolvedSection ? `章节：${resolvedSection}` : '',
        `原文内容：\n"""\n${sourceText.slice(0, 11000)}\n"""`,
      ]
        .filter(Boolean)
        .join('\n\n');
    } else if (action === 'quiz') {
      const sourceText = cleanPassage || (serverBook ? buildBookOverviewExcerpt(serverBook, 10000) : '');
      if (!sourceText) {
        return res.status(400).json({ success: false, error: '暂无可用于出题考测的文本内容。' });
      }
      const isEvaluatingAnswer = Boolean(cleanQuestion);
      systemInstruction = replyZh
        ? isEvaluatingAnswer
          ? '你是一位温柔、真诚又善解人意的读书会好友。请先真心肯定读者思考里闪光的地方（绝不要敷衍或居高临下），再顺着原著轻轻补上可能没留意的细节视角，最后自然抛出 1 个让人想继续聊下去的小追问。严禁使用任何 Markdown 符号（不要出现 #、*、**、---、` 或表情符号）。'
          : '你是一位温柔又有启发性的读书会好友。请顺着读者刚读完的章节原文，轻松抛出 3 个由浅入深、很有聊头的思考题：第一题回味文本里的关键细节，第二题琢磨作者背后的用意或隐喻，第三题自然联结到自己的生活体会。先留点悬念不直接剧透，暖心邀请读者写下自己的想法。严禁使用任何 Markdown 符号（不要出现 #、*、**、---、` 或表情符号）。用「思考一：」「思考二：」「思考三：」分段呈现。'
        : isEvaluatingAnswer
          ? 'You are a warm, encouraging book-club friend. Genuinely celebrate what stood out in the reader answer, gently offer a deeper nuance grounded in the text, and invite them into one more curious question. Zero Markdown symbols.'
          : 'You are a warm book-club friend. Share 3 inviting, progressive reflection questions based on the passage without spoiling the answers yet. Zero Markdown symbols.';

      prompt = [
        `书名：《${resolvedTitle}》${resolvedAuthor ? ` · 作者：${resolvedAuthor}` : ''}`,
        resolvedSection ? `章节：${resolvedSection}` : '',
        `当前阅读原文：\n"""\n${sourceText.slice(0, 8000)}\n"""`,
        isEvaluatingAnswer ? `读者的作答：${cleanQuestion}` : '请为我生成 3 道苏格拉底式精读思考题。',
      ]
        .filter(Boolean)
        .join('\n\n');
    } else if (action === 'translate') {
      if (!cleanPassage && !hasImage) {
        return res.status(400).json({ success: false, error: '请提供需要翻译的文本或书页图像。' });
      }
      speed = 'fast';
      const targetLabel =
        targetLang === 'en' ? '流畅自然的英文' : targetLang === 'ar' ? '地道典雅的现代标准阿拉伯语' : '精准流畅、富有书卷气的简体中文';
      systemInstruction = `你是 ONE AI 专业图书翻译专家。请将读者提供的原文忠实、自然地翻译为${targetLabel}。保留原有段落结构，不遗漏关键术语，直接输出译文，不要加寒暄、标题或 Markdown 符号。`;
      prompt = [
        resolvedTitle ? `书名：《${resolvedTitle}》` : '',
        cleanPassage ? `待翻译原文：\n"""\n${cleanPassage.slice(0, 5000)}\n"""` : '请识读图片文字并忠实翻译。',
      ]
        .filter(Boolean)
        .join('\n\n');
      if (!cleanPassage && hasImage) imagePayload = pageImageBase64;
    } else {
      // Default: 'explain' with optional lens ('standard' | 'simple' | 'metaphor' | 'background' | 'context')
      const sourceText = cleanPassage || (serverBook ? buildBookOverviewExcerpt(serverBook, 6200) : '');
      if (!sourceText && !hasImage) {
        return res.status(400).json({ success: false, error: '请选择需要 AI 精讲的段落或书页内容。' });
      }
      const lensHint =
        lens === 'simple'
          ? '请用极度通俗、平易近人、像面对面聊天一样的口吻重新讲解这段话，让零基础读者一听就懂，并给一个贴近生活的好例子。'
          : lens === 'metaphor'
            ? '请聚焦拆解其中的意象、隐喻、对比手法与潜台词，把作者没明说但极具张力的部分讲透。'
            : lens === 'background' || lens === 'context'
              ? '请着重补充这段话背后的历史文化坐标、作者创作语境、核心概念的思想渊源，以及它在整本书里的承上启下作用。'
              : '';
      systemInstruction = replyZh
        ? `你是「书库」里懂书又懂你的知心书友，正陪着读者一页一页慢慢品味这本书。说话温暖、真诚、自然，像真人在轻声聊读书体会，绝不生硬刻板或像机器分析。严格禁止使用任何 Markdown 符号（不要出现 #、*、**、---、\`、> 或表情符号，也不要用 1. 2. 3. 机械编号）。${lensHint ? lensHint + ' ' : ''}直接按下面四个清爽小节自然展开：\n核心大意：\n用温和流畅的话讲清这一段的核心意境和主旨。\n\n重点词句：\n挑出 3 至 4 个值得细品的词句，每条单独一行，用「· 词语：释义」的自然格式说明。\n\n深度剖析：\n聊透句式里的情绪流动、隐含逻辑和作者细腻的笔触。\n\n延伸启发：\n留一句让人心里暖暖的阅读感悟。如果读者提出了具体追问，一定优先贴心回应。`
        : `You are a genuinely warm, insightful reading friend in Library. Explain with heartfelt human clarity and zero Markdown symbols (no #, *, **, ---, backticks, or emojis). ${lensHint}`;

      prompt = [
        `书名：《${resolvedTitle}》${resolvedAuthor ? ` · 作者：${resolvedAuthor}` : ''}`,
        resolvedSection ? `位置：${resolvedSection}` : '',
        cleanQuestion ? `读者追问：${cleanQuestion}` : '',
        sourceText ? `原文内容：\n"""\n${sourceText.slice(0, 6200)}\n"""` : '（请直接识读附图书页文字并进行精讲）',
      ]
        .filter(Boolean)
        .join('\n\n');
      if (!sourceText && hasImage) imagePayload = pageImageBase64;
    }

    // Set up SSE headers with TCP_NODELAY for instant token flush
    req.socket?.setNoDelay?.(true);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const streamCacheKey =
      action !== 'librarian' && !imagePayload && safeHistory.length === 0
        ? buildLibraryAiCacheKey({ route: 'ai-stream', action: String(action), title: resolvedTitle, sys: systemInstruction, prompt })
        : '';
    const cachedStreamText = streamCacheKey ? libraryAiResponseCache.get(streamCacheKey)?.content : undefined;
    if (cachedStreamText) {
      sendEvent('meta', { citedSections, chunkCount, action, cached: true });
      sendEvent('delta', { text: cachedStreamText });
      sendEvent('done', {
        text: cachedStreamText,
        citedSections,
        chunkCount,
        recommendedBooks: [],
        globalBooks: [],
      });
      return res.end();
    }

    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.once('close', onClose);

    // Emit initial meta immediately so client knows retrieval/scope status
    if (citedSections.length > 0 || chunkCount > 0) {
      sendEvent('meta', { citedSections, chunkCount, action });
    }

    const guard = createConfidentialityStreamGuard(24);
    try {
      const result = imagePayload
        ? await runUnifiedAiTurn({
            prompt,
            systemInstruction,
            history: safeHistory,
            imageBase64: imagePayload,
            maxTokens,
            speed,
            mode: 'library-reading',
            subjectKey: libraryAiSubjectKey(req),
            signal: controller.signal,
            onDelta: (delta: string) => {
              const safe = guard.push(delta);
              if (safe) sendEvent('delta', { text: safe });
            },
          })
        : await runLibraryAiStreamRace(
            {
              prompt,
              systemInstruction,
              history: safeHistory,
              maxTokens,
              speed,
              mode: 'library-reading',
              subjectKey: libraryAiSubjectKey(req),
              signal: controller.signal,
            },
            (delta: string) => {
              const safe = guard.push(delta);
              if (safe) sendEvent('delta', { text: safe });
            },
          );
      const tail = guard.flush();
      if (tail) sendEvent('delta', { text: tail });

      if (!result.success || !result.content.trim()) {
        sendEvent('error', { error: result.errorMessage || '阅读助手这会儿有点忙，你再点一次试试。' });
      } else {
        const cleaned = filterConfidentialityLeak(cleanAiReadingProse(result.content)).text;
        if (streamCacheKey && cleaned) libraryAiResponseCache.set(streamCacheKey, cleaned);
        let recommendedBooks: Array<{
          id: string;
          title: string;
          author: string;
          coverImage?: string;
          category: string;
          year?: string;
          language: string;
          chapterCount: number;
        }> = [];
        if (action === 'librarian') {
          const lowerOut = cleaned.toLowerCase();
          recommendedBooks = store.books
            .filter((b) => {
              const t = b.title.trim();
              if (!t) return false;
              const shortTitle = t.split(/[·：:（(]/)[0].trim();
              return (
                cleaned.includes(t) ||
                (shortTitle.length >= 2 && cleaned.includes(shortTitle)) ||
                lowerOut.includes(t.toLowerCase())
              );
            })
            .slice(0, 6)
            .map((b) => ({
              id: b.id,
              title: b.title,
              author: b.author,
              coverImage: b.coverImage,
              category: b.category,
              year: b.year,
              language: b.language,
              chapterCount: b.chapters?.length || 0,
            }));
        }
        sendEvent('done', {
          text: cleaned,
          citedSections,
          chunkCount,
          recommendedBooks,
          globalBooks:
            action === 'librarian'
              ? globalBooksForTurn.slice(0, 6).map((gb) => ({
                  id: gb.id,
                  title: gb.title,
                  author: gb.author,
                  description: gb.description,
                  language: gb.language,
                  source: gb.source,
                  sourceName: gb.sourceName,
                  pdfUrl: gb.pdfUrl,
                  textUrl: gb.textUrl,
                  sourcePageUrl: gb.sourcePageUrl,
                  year: gb.year,
                  savedBookId: gb.savedBookId,
                }))
              : [],
          modelLabel: result.modelLabel,
        });
      }
    } catch (err: any) {
      if (!controller.signal.aborted) {
        sendEvent('error', { error: '阅读回答这会儿中断了，你再点一次试试。' });
      }
    } finally {
      res.off('close', onClose);
      if (!res.writableEnded) res.end();
    }
  });

  // 13. Personal Vocabulary Book (个人生词库 — 持久化存储)
  app.get('/api/library/vocabulary', (req: Request, res: Response) => {
    const userId = resolveShelfUserId(req);
    const all = readVocabBank();
    const items = all
      .filter((v) => v.userId === userId || (userId !== 'guest' && v.userId === 'guest'))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    return res.json({ success: true, items });
  });

  app.post('/api/library/vocabulary', async (req: Request, res: Response) => {
    const sessionUser = requireLibrarySessionUser(req, res);
    if (!sessionUser) return;
    const userId = sessionUser.id;
    const { word, lemma, reading, partOfSpeech, root, meaning, usage, contextSentence, example, bookId, bookTitle } = req.body || {};
    const cleanWord = String(word || '').trim().slice(0, 100);
    const cleanMeaning = String(meaning || '').trim().slice(0, 800);
    if (!cleanWord || !cleanMeaning) {
      return res.status(400).json({ success: false, error: '单词与释义不能为空。' });
    }
    const all = readVocabBank();
    const existingIdx = all.findIndex(
      (v) => v.userId === userId && v.word.toLowerCase() === cleanWord.toLowerCase()
    );
    const item: SavedVocabItem = {
      id: existingIdx >= 0 ? all[existingIdx].id : `voc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      userId,
      word: cleanWord,
      lemma: typeof lemma === 'string' ? lemma.trim().slice(0, 100) : cleanWord,
      reading: typeof reading === 'string' ? reading.trim().slice(0, 160) : '',
      partOfSpeech: typeof partOfSpeech === 'string' ? partOfSpeech.trim().slice(0, 60) : '',
      root: typeof root === 'string' ? root.trim().slice(0, 100) : '',
      meaning: cleanMeaning,
      usage: typeof usage === 'string' ? usage.trim().slice(0, 320) : '',
      contextSentence: typeof contextSentence === 'string' ? contextSentence.trim().slice(0, 320) : '',
      example: typeof example === 'string' ? example.trim().slice(0, 400) : '',
      bookId: typeof bookId === 'string' ? bookId.trim().slice(0, 120) : undefined,
      bookTitle: typeof bookTitle === 'string' ? bookTitle.trim().slice(0, 160) : undefined,
      createdAt: new Date().toISOString(),
    };
    if (existingIdx >= 0) all[existingIdx] = item;
    else all.unshift(item);
    writeVocabBank(all);

    // Server-side closed-loop bridge: mirror into Language Center FSRS & Learning Loop DB
    let syncedToLanguageCenter = false;
    try {
      const targetLang = detectWordStudyLang(cleanWord);
      const contextSummary = [
        item.bookTitle ? `《${item.bookTitle}》` : '',
        item.contextSentence || item.example || '',
      ]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 500);
      const saved = await saveWord(userId, targetLang, cleanWord, {
        context: contextSummary || undefined,
        definition: cleanMeaning,
        pronunciation: item.reading || undefined,
        example: item.example || item.contextSentence || undefined,
      });
      syncedToLanguageCenter = Boolean(saved?.ok);
      recordReadingEvent({
        userId,
        bookId: item.bookId || '',
        bookTitle: item.bookTitle || '图书馆生词本',
        excerpt: item.contextSentence || cleanMeaning,
        word: cleanWord,
        targetLang,
        eventKind: 'vocab_sent',
      });
    } catch {}

    return res.json({ success: true, item, syncedToLanguageCenter });
  });

  app.delete('/api/library/vocabulary/:id', (req: Request, res: Response) => {
    const sessionUser = requireLibrarySessionUser(req, res);
    if (!sessionUser) return;
    const userId = sessionUser.id;
    const targetId = String(req.params.id || '').trim();
    const all = readVocabBank();
    const next = all.filter((v) => !(v.id === targetId && (v.userId === userId || v.userId === 'guest')));
    writeVocabBank(next);
    return res.json({ success: true, removedId: targetId });
  });

  // 13B. Daily Reading Session Auto-Summary (退出阅读时自动总结今日所读页数并呈现到主界面)
  app.get('/api/library/session-summaries', (req: Request, res: Response) => {
    const userId = resolveShelfUserId(req);
    const all = readSessionSummaries();
    const items = all
      .filter((s) => s.userId === userId || s.userId === 'guest')
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .slice(0, 20);
    return res.json({ success: true, items });
  });

  app.delete('/api/library/session-summaries/:id', (req: Request, res: Response) => {
    const sessionUser = requireLibrarySessionUser(req, res);
    if (!sessionUser) return;
    const userId = sessionUser.id;
    const targetId = String(req.params.id || '').trim();
    const all = readSessionSummaries();
    const next = all.filter((s) => !(s.id === targetId && (s.userId === userId || s.userId === 'guest')));
    writeSessionSummaries(next);
    return res.json({ success: true, removedId: targetId });
  });

  app.post('/api/library/ai/session-summary', async (req: Request, res: Response) => {
    // 2026-12-11 AI 全开放：今日阅读总结对游客开放（免费、无需登录）；游客只生成不保存（不写盘、不留档）。
    const aiGuest = requireLibraryAiGuest(req, res);
    if (!aiGuest) return;
    const sessionUser = aiGuest.user;
    if (!assertAiBookVisible(req, res, (req.body || {}).bookId)) return;
    const userId = sessionUser?.id ?? 'guest';
    const {
      bookId,
      bookTitle,
      author,
      coverImage,
      formatType = 'pdf',
      startPage = 1,
      endPage = 1,
      pagesRead = 1,
      totalPages,
      progressPct,
      excerpt,
      lang,
    } = req.body || {};

    const serverBook = resolveServerBook(bookId);
    const resolvedTitle = String(bookTitle || serverBook?.title || '正在阅读的书籍').trim().slice(0, 140);
    const resolvedAuthor = String(author || serverBook?.author || '').trim().slice(0, 80);
    const sPage = Math.max(1, Number(startPage) || 1);
    const ePage = Math.max(sPage, Number(endPage) || sPage);
    const countRead = Math.max(1, Number(pagesRead) || Math.max(1, ePage - sPage + 1));

    let cleanExcerpt = typeof excerpt === 'string' ? excerpt.trim().slice(0, 9000) : '';
    if (cleanExcerpt.length < 40 && serverBook?.chapters?.length) {
      const sliceFrom = Math.max(0, Math.min(serverBook.chapters.length - 1, sPage - 1));
      const sliceTo = Math.max(sliceFrom + 1, Math.min(serverBook.chapters.length, ePage));
      cleanExcerpt = serverBook.chapters
        .slice(sliceFrom, sliceTo)
        .map((c) => `【${c.title}】\n${String(c.content || '').slice(0, 1200)}`)
        .join('\n\n')
        .slice(0, 9000);
    }

    const replyZh = lang !== 'en';
    const rangeLabel = sPage === ePage ? `第 ${sPage} 页` : `第 ${sPage}–${ePage} 页（共 ${countRead} 页）`;
    const systemInstruction = replyZh
      ? '你是「书库」里一直陪着读者读书的暖心书友。读者刚刚合上今天的书页，请结合今日读过的页码与原文，写一份既有温度又清晰实在的「今日阅读回顾」，让读者一看就觉得今天的每一页都没白读。严格禁止使用任何 Markdown 符号（不要出现 #、*、**、---、` 或表情符号）。按下面三个清爽段落自然写出：\n今日读段主旨：\n用 2 至 3 句温暖通透的话概括这几页讲了什么，顺带真心肯定一下今天的阅读收获。\n\n核心收获要点：\n用 3 条「· 要点」提炼具体事实、人物动向或最打动人的核心观点。\n\n下次续读衔接：\n写 1 句贴心又带点期待感的小提醒，方便下次翻开瞬间接上刚才的心境和思路。'
      : 'You are a warm, encouraging reading companion. Write a heartfelt, clear plain-text reading session recap (zero Markdown symbols) celebrating today’s reading with: Session Overview, Key Takeaways, and Next Pickup Note.';

    const prompt = [
      `书名：《${resolvedTitle}》${resolvedAuthor ? ` · 作者：${resolvedAuthor}` : ''}`,
      `今日阅读范围：${rangeLabel}${totalPages ? ` / 全书共 ${Number(totalPages)} 页` : ''}`,
      cleanExcerpt
        ? `今日阅读片段原文：\n"""\n${cleanExcerpt}\n"""`
        : serverBook?.description
          ? `书籍简介与当前进度（${Math.round(Number(progressPct || 0))}%）：${serverBook.description.slice(0, 1200)}`
          : `当前已阅读至第 ${ePage} 页，请结合书籍背景与进度生成简洁的今日阅读回顾与要点梳理。`,
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const raw = await runFastLibraryAiText(
        req,
        systemInstruction,
        prompt,
        900,
        undefined,
        'fast',
        'library-fast'
      );
      const summaryText = cleanAiReadingProse(raw);
      const saved: SavedReadingSessionSummary = {
        id: `rss_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        userId,
        bookId: typeof bookId === 'string' && bookId.trim() ? bookId.trim() : undefined,
        bookTitle: resolvedTitle,
        author: resolvedAuthor || undefined,
        coverImage: typeof coverImage === 'string' && coverImage.trim() ? coverImage.trim() : serverBook?.coverImage,
        formatType: formatType === 'epub' || formatType === 'ebook' ? formatType : 'pdf',
        startPage: sPage,
        endPage: ePage,
        pagesRead: countRead,
        totalPages: typeof totalPages === 'number' && totalPages > 0 ? totalPages : undefined,
        progressPct: typeof progressPct === 'number' ? Math.round(progressPct) : undefined,
        summary: summaryText,
        createdAt: new Date().toISOString(),
      };
      const all = sessionUser ? readSessionSummaries() : [];
      // Keep the latest summary for this same book today near the top without cluttering duplicates
      // 游客不写盘：只生成、不保存、不留档。
      const todayPrefix = saved.createdAt.slice(0, 10);
      const filtered = all.filter(
        (existing) =>
          !(
            existing.userId === userId &&
            existing.createdAt.slice(0, 10) === todayPrefix &&
            (saved.bookId ? existing.bookId === saved.bookId : existing.bookTitle === saved.bookTitle)
          )
      );
      if (sessionUser) {
        filtered.unshift(saved);
        writeSessionSummaries(filtered);
      }
      return res.json({ success: true, item: saved });
    } catch (err: any) {
      return res.status(503).json({
        success: false,
        error: '今日阅读总结这会儿没生成出来，你再点一次试试。',
      });
    }
  });

  // 14. Fast Unified Search AI Answer (used by Mercury Search & Built-in Search Bar)
  app.post('/api/search/ai-answer', async (req: Request, res: Response) => {
    // 2026-12-11 AI 全开放：搜索 AI 回答对游客开放（免费、无需登录），游客不写任何档案。
    if (!requireLibraryAiGuest(req, res)) return;
    const { query, snippets, lang } = req.body || {};
    const cleanQuery = typeof query === 'string' ? query.trim().slice(0, 500) : '';
    if (!cleanQuery) {
      return res.status(400).json({ success: false, error: '请输入搜索问题。' });
    }
    const snippetBlock = Array.isArray(snippets)
      ? snippets
          .slice(0, 6)
          .map((s: any, idx: number) => `${idx + 1}. ${String(s?.title || '').slice(0, 100)}：${String(s?.snippet || '').slice(0, 260)}`)
          .join('\n')
      : '';

    const replyZh = lang !== 'en';
    const systemInstruction = replyZh
      ? '你是懂得多又说话真诚温暖的随身伙伴（ONE AI）。请像一个靠谱又热心的好朋友帮你查完资料后当面讲给你听一样，直接、清晰、有温度地回答用户检索的问题（控制在 240 字以内）。先说最核心的结论与关键事实，自然顺口，不要使用任何 Markdown 符号、表情符号或冷冰冰的机器人套话。'
      : 'You are ONE AI, a sharp, warm, friendly companion sharing a clear, direct, accurate answer under 180 words—key facts first, natural human voice, zero Markdown or robotic boilerplate.';

    const prompt = snippetBlock
      ? `用户检索：${cleanQuery}\n\n实时参考检索结果：\n${snippetBlock}\n\n请综合给出精准回答：`
      : `用户检索：${cleanQuery}\n\n请给出精准、简洁的解答：`;

    try {
      const answer = await runFastLibraryAiText(req, systemInstruction, prompt, 650, undefined, 'fast', 'library-fast');
      return res.json({ success: true, answer, model: 'ONE AI' });
    } catch (err: any) {
      return res.status(503).json({ success: false, error: 'AI 搜索解析暂时不可用。' });
    }
  });
}
