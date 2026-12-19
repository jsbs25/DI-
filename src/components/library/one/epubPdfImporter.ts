import { unzipSync, strFromU8 } from 'fflate';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractEpubArrayBufferToChapters } from '../../../utils/epubTextExtractor.ts';
import {
  computeFileHash,
  renderPdfPageToJpegDataUrl,
} from '../../../utils/pdfEbookExtractor.ts';
import { sanitizeImportedBookText, sanitizeImportedChapterTitle } from '../../../utils/bookTextCleaner.ts';
import type { Book, Chapter } from '../../../types/index.ts';
import { canUsePdfWebWorker, inspectPdfInWorker } from './pdfWorkerClient.ts';
import { normalizeLibraryAuthor } from './authorMetadata.ts';

if (typeof window !== 'undefined' && !GlobalWorkerOptions.workerSrc) {
  GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
}

export interface ParsedImportBook {
  file: File;
  arrayBuffer: ArrayBuffer;
  fileHash: string;
  format: 'epub' | 'pdf' | 'text';
  title: string;
  author: string;
  language: 'zh' | 'en' | 'ar';
  publisher?: string;
  year?: string;
  description?: string;
  coverImageBase64?: string;
  pageCount?: number;
  cleanPages?: number;
  isScannedPdf?: boolean;
  isRtl?: boolean;
  preEncodedBase64?: string;
  chapters: Chapter[];
}

function uint8ToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Native browser C++ Base64 encoder via FileReader — avoids blocking the main
 * thread or allocating giant temporary strings on 10–48 MB PDFs.
 */
export function arrayBufferToBase64Async(buf: ArrayBuffer): Promise<string> {
  if (typeof FileReader === 'undefined' || typeof Blob === 'undefined') {
    return Promise.resolve(arrayBufferToBase64(buf));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('Base64 encode failed'));
    reader.readAsDataURL(new Blob([buf], { type: 'application/octet-stream' }));
  });
}

function detectScriptLang(text: string): 'zh' | 'en' | 'ar' {
  const ar = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const zh = (text.match(/[\u4E00-\u9FFF]/g) || []).length;
  if (ar > 10 && ar >= zh) return 'ar';
  if (zh > 5) return 'zh';
  return 'en';
}

function normalizeZipPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

function resolveRelative(baseDir: string, href: string): string {
  const clean = href.split('#')[0].split('?')[0];
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {}
  if (!baseDir) return normalizeZipPath(decoded);
  const parts = `${baseDir}/${decoded}`.split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

/**
 * Extract rich OPF metadata + embedded cover image from an EPUB binary.
 */
function extractEpubMetadataAndCover(buf: ArrayBuffer): {
  title?: string;
  author?: string;
  language?: string;
  publisher?: string;
  year?: string;
  description?: string;
  coverImageBase64?: string;
  isRtl?: boolean;
} {
  if (typeof DOMParser === 'undefined') return {};
  try {
    const unzipped = unzipSync(new Uint8Array(buf));
    const files: Record<string, Uint8Array> = {};
    for (const [k, v] of Object.entries(unzipped)) files[normalizeZipPath(k)] = v;

    const find = (p: string): Uint8Array | undefined => {
      if (files[p]) return files[p];
      const lower = p.toLowerCase();
      for (const k of Object.keys(files)) {
        if (k.toLowerCase() === lower) return files[k];
      }
      return undefined;
    };

    const containerBytes = find('META-INF/container.xml');
    if (!containerBytes) return {};
    const containerDoc = new DOMParser().parseFromString(strFromU8(containerBytes), 'application/xml');
    const rootfile = containerDoc.getElementsByTagNameNS('*', 'rootfile')[0] || containerDoc.getElementsByTagName('rootfile')[0];
    const opfPath = normalizeZipPath(rootfile?.getAttribute('full-path') || '');
    const opfBytes = opfPath ? find(opfPath) : undefined;
    if (!opfBytes) return {};
    const opfDir = opfPath.split('/').slice(0, -1).join('/');
    const opfDoc = new DOMParser().parseFromString(strFromU8(opfBytes), 'application/xml');

    const getTag = (name: string): string => {
      const els = opfDoc.getElementsByTagNameNS('*', name);
      if (els.length > 0) return (els[0].textContent || '').trim();
      const byTag = opfDoc.getElementsByTagName(name);
      return byTag.length > 0 ? (byTag[0].textContent || '').trim() : '';
    };

    const title = getTag('title') || undefined;
    const author = getTag('creator') || undefined;
    const language = getTag('language') || undefined;
    const publisher = getTag('publisher') || undefined;
    const dateRaw = getTag('date');
    const yearMatch = dateRaw.match(/\d{4}/);
    const year = yearMatch ? yearMatch[0] : undefined;
    const description = getTag('description')
      ? getTag('description').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 260)
      : undefined;

    const spineEl = opfDoc.getElementsByTagNameNS('*', 'spine')[0] || opfDoc.getElementsByTagName('spine')[0];
    const ppd = (spineEl?.getAttribute('page-progression-direction') || '').toLowerCase();
    const isRtl = ppd === 'rtl' || Boolean(language && /^ar|fa|ur|he/i.test(language));

    // Locate cover image via EPUB 3 properties="cover-image" or EPUB 2 <meta name="cover" content="..."/>
    let coverId = '';
    const metas = Array.from(opfDoc.getElementsByTagNameNS('*', 'meta'));
    for (const m of metas) {
      if ((m.getAttribute('name') || '').toLowerCase() === 'cover') {
        coverId = m.getAttribute('content') || '';
        break;
      }
    }
    const items = Array.from(opfDoc.getElementsByTagNameNS('*', 'item'));
    let coverHref = '';
    let coverMime = 'image/jpeg';
    for (const it of items) {
      const id = it.getAttribute('id') || '';
      const props = (it.getAttribute('properties') || '').toLowerCase();
      const media = (it.getAttribute('media-type') || '').toLowerCase();
      if (props.includes('cover-image') || (coverId && id === coverId)) {
        coverHref = it.getAttribute('href') || '';
        if (media.startsWith('image/')) coverMime = media;
        break;
      }
    }
    if (!coverHref) {
      for (const it of items) {
        const href = (it.getAttribute('href') || '').toLowerCase();
        const media = (it.getAttribute('media-type') || '').toLowerCase();
        if (media.startsWith('image/') && /cover/.test(href)) {
          coverHref = it.getAttribute('href') || '';
          coverMime = media;
          break;
        }
      }
    }

    let coverImageBase64: string | undefined;
    if (coverHref) {
      const coverBytes = find(resolveRelative(opfDir, coverHref));
      if (coverBytes && coverBytes.byteLength > 200 && coverBytes.byteLength < 1.8 * 1024 * 1024) {
        coverImageBase64 = uint8ToDataUrl(coverBytes, coverMime);
      }
    }

    return { title, author, language, publisher, year, description, coverImageBase64, isRtl };
  } catch {
    return {};
  }
}

export async function parseImportFile(
  file: File,
  onProgress?: (pct: number, stage: string) => void
): Promise<ParsedImportBook> {
  const lower = file.name.toLowerCase();
  const baseTitle = file.name.replace(/\.[a-z0-9]{1,12}$/i, '').trim() || 'Untitled Book';

  onProgress?.(8, 'Reading file…');
  const arrayBuffer = await file.arrayBuffer();

  // 2a. Fast off-main-thread Web Worker path for PDFs (hashing, parsing, cover render, Base64 all off main thread)
  if (lower.endsWith('.pdf') || file.type.includes('pdf')) {
    if (canUsePdfWebWorker()) {
      try {
        onProgress?.(14, 'Inspecting PDF in background worker…');
        const workerRes = await inspectPdfInWorker({
          arrayBuffer,
          baseTitle,
          wantBase64: true,
          onProgress,
        });
        return {
          file,
          arrayBuffer: workerRes.arrayBuffer,
          fileHash: workerRes.fileHash || (await computeFileHash(workerRes.arrayBuffer)).slice(0, 12),
          format: 'pdf',
          title: sanitizeImportedChapterTitle(workerRes.title, baseTitle),
          author:
            workerRes.author ||
            (workerRes.language === 'ar'
              ? 'ملف PDF محلي'
              : workerRes.language === 'zh'
                ? '本地 PDF'
                : 'PDF Document'),
          language: workerRes.language,
          description: workerRes.description,
          coverImageBase64: workerRes.coverImageBase64,
          pageCount: workerRes.pageCount,
          cleanPages: workerRes.cleanPages,
          isScannedPdf: workerRes.isScannedPdf,
          isRtl: workerRes.isRtl,
          preEncodedBase64: workerRes.fileBase64,
          chapters: [],
        };
      } catch {
        // Automatic graceful fallback to main-thread PDF inspection below
      }
    }
  }

  const fileHash = (await computeFileHash(arrayBuffer)).slice(0, 12);

  // 1. EPUB
  if (lower.endsWith('.epub') || file.type.includes('epub')) {
    onProgress?.(25, 'Extracting EPUB metadata & cover…');
    const meta = extractEpubMetadataAndCover(arrayBuffer);
    onProgress?.(55, 'Extracting EPUB chapters…');
    let extractedChapters: Chapter[] = [];
    let extractedLang: 'zh' | 'en' | 'ar' = 'en';
    let extractedTitle = meta.title;
    try {
      const res = await extractEpubArrayBufferToChapters(arrayBuffer, meta.title || baseTitle);
      extractedChapters = res.chapters;
      extractedLang = res.language;
      if (!extractedTitle && res.title) extractedTitle = res.title;
    } catch {
      // Fixed-layout or image-only EPUB; keep chapters empty and let native fallback handle it
    }
    const langFromMeta = meta.language?.toLowerCase() || '';
    const language: 'zh' | 'en' | 'ar' = langFromMeta.startsWith('ar')
      ? 'ar'
      : langFromMeta.startsWith('zh')
        ? 'zh'
        : langFromMeta.startsWith('en')
          ? 'en'
          : extractedLang;

    onProgress?.(95, 'Ready');
    return {
      file,
      arrayBuffer,
      fileHash,
      format: 'epub',
      title: sanitizeImportedChapterTitle(extractedTitle || baseTitle, baseTitle),
      author: normalizeLibraryAuthor(meta.author) || (language === 'ar' ? 'مؤلف محلي' : language === 'zh' ? '本地导入' : 'Imported Author'),
      language,
      publisher: meta.publisher,
      year: meta.year,
      description: meta.description,
      coverImageBase64: meta.coverImageBase64,
      isRtl: meta.isRtl || language === 'ar',
      chapters: extractedChapters,
    };
  }

  // 2. PDF (Main-thread fallback when Web Worker is unavailable)
  if (lower.endsWith('.pdf') || file.type.includes('pdf')) {
    onProgress?.(22, 'Inspecting PDF document…');
    const loadingTask = getDocument({
      data: new Uint8Array(arrayBuffer.slice(0)),
      cMapUrl: '/pdfjs-assets/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs-assets/standard_fonts/',
      wasmUrl: '/pdfjs-assets/wasm/',
      iccUrl: '/pdfjs-assets/iccs/',
      disableFontFace: true,
    });
    const pdfDoc = await loadingTask.promise;
    try {
      const pageCount = pdfDoc.numPages || 1;
      let pdfTitle = baseTitle;
      let pdfAuthor = '';
      let pdfDescription = '';

      onProgress?.(48, 'Extracting cover & metadata…');
      const sampleCount = Math.min(pageCount, 2);
      const [metaResult, coverResult, sampleTexts] = await Promise.all([
        pdfDoc.getMetadata().catch(() => null),
        renderPdfPageToJpegDataUrl(pdfDoc, 1, 0.72, { maxEdge: 420, quality: 0.72 }).catch(() => undefined),
        Promise.all(
          Array.from({ length: sampleCount }, (_, idx) => idx + 1).map(async (p) => {
            try {
              const page = await pdfDoc.getPage(p);
              const tc = await page.getTextContent();
              const str = tc.items
                .map((it: any) => (typeof it?.str === 'string' ? it.str : ''))
                .join(' ')
                .replace(/\s+/g, ' ')
                .trim();
              page.cleanup();
              return str;
            } catch {
              return '';
            }
          })
        ),
      ]);

      const info = (metaResult?.info || {}) as Record<string, unknown>;
      if (typeof info.Title === 'string' && info.Title.trim().length > 1) pdfTitle = info.Title.trim();
      if (typeof info.Author === 'string' && info.Author.trim().length > 1) pdfAuthor = info.Author.trim();
      if (typeof info.Subject === 'string' && info.Subject.trim().length > 1) pdfDescription = info.Subject.trim();

      const coverImageBase64 = coverResult;
      const pagesWithText = sampleTexts.filter((s) => s.length >= 40).length;
      const sampleText = sampleTexts.join(' ');
      const isScannedPdf = pagesWithText === 0;

      const language = detectScriptLang(`${pdfTitle} ${sampleText.slice(0, 800)}`);
      onProgress?.(92, 'Ready');

      return {
        file,
        arrayBuffer,
        fileHash,
        format: 'pdf',
        title: sanitizeImportedChapterTitle(pdfTitle, baseTitle),
        author: normalizeLibraryAuthor(pdfAuthor) || (language === 'ar' ? 'ملف PDF محلي' : language === 'zh' ? '本地 PDF' : 'PDF Document'),
        language,
        description: pdfDescription || undefined,
        coverImageBase64,
        pageCount,
        cleanPages: isScannedPdf ? 0 : pageCount,
        isScannedPdf,
        isRtl: language === 'ar',
        chapters: [],
      };
    } finally {
      try {
        await (pdfDoc as any).destroy?.();
      } catch {}
    }
  }

  // 3. TXT / Markdown
  onProgress?.(45, 'Parsing text document…');
  const rawText = new TextDecoder('utf-8').decode(new Uint8Array(arrayBuffer)).trim();
  const cleanText = sanitizeImportedBookText(rawText, { preserveBlankLines: true });
  const language = detectScriptLang(`${baseTitle} ${cleanText.slice(0, 1200)}`);
  const sections = cleanText.split(/\n(?=#{1,2}\s+)/).filter((s) => s.trim().length > 0);
  const chapters: Chapter[] =
    sections.length >= 2
      ? sections.slice(0, 200).map((sec, i) => ({
          id: `ch_${i + 1}`,
          title: sanitizeImportedChapterTitle(sec.split('\n')[0].replace(/^#+\s*/, '').trim(), `Section ${i + 1}`),
          content: sec.replace(/^#+\s*[^\n]*\n?/, '').trim() || sec.trim(),
        }))
      : [{ id: 'ch_1', title: baseTitle, content: cleanText }];

  onProgress?.(95, 'Ready');
  return {
    file,
    arrayBuffer,
    fileHash,
    format: 'text',
    title: sanitizeImportedChapterTitle(baseTitle, baseTitle),
    author: language === 'ar' ? 'مستورد محلياً' : language === 'zh' ? '本地导入' : 'Local Import',
    language,
    description: cleanText.slice(0, 200),
    isRtl: language === 'ar',
    chapters,
  };
}

export function buildLocalFallbackBook(parsed: ParsedImportBook, copySuffix?: string): Book {
  const prefix = parsed.format === 'epub' ? 'book_epub_' : parsed.format === 'pdf' ? 'book_pdf_' : 'book_upload_txt_';
  const id = `${prefix}${parsed.fileHash}${copySuffix ? `_${copySuffix}` : ''}`;
  return {
    id,
    title: parsed.title,
    author: parsed.author,
    category: parsed.language === 'ar' ? 'islamic_studies' : 'literature',
    language: parsed.language,
    publisher: parsed.publisher,
    year: parsed.year || String(new Date().getFullYear()),
    pageCount: parsed.pageCount,
    importedAt: new Date().toISOString(),
    source: 'Open Access',
    formatType: parsed.format === 'pdf' ? 'pdf' : parsed.chapters.length > 0 ? 'text' : 'epub',
    textAvailability: parsed.chapters.length > 0 ? 'full_text' : 'metadata_only',
    coverImage: parsed.coverImageBase64,
    description: parsed.description || '',
    readProgress: 0,
    chapters: parsed.chapters,
  };
}
