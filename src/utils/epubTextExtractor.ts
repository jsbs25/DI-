/**
 * Lightweight browser-side EPUB text + illustration extractor.
 * Unzips an EPUB (ZIP) archive via fflate, reads META-INF/container.xml and the
 * OPF spine + NCX/NAV table of contents, and extracts clean chapter text AND
 * embedded illustrations (<img>, <figure>/<figcaption>, <svg>) in exact reading
 * order for OneBookReader's Apple Books pagination engine.
 */

import { strFromU8, unzipSync } from 'fflate';
import { sanitizeImportedBookText, sanitizeImportedChapterTitle } from './bookTextCleaner.ts';
import { encodeEpubFigureToken } from './epubFigureUtils.ts';

export interface ExtractedEpubChapter {
  id: string;
  title: string;
  content: string;
}

export interface EpubExtractionResult {
  chapters: ExtractedEpubChapter[];
  language: 'ar' | 'zh' | 'en';
  title?: string;
  figureCount?: number;
}

const MAX_EPUB_BYTES = 120 * 1024 * 1024;
const MAX_SINGLE_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BUDGET_BYTES = 18 * 1024 * 1024;
const COMPRESS_THRESHOLD_BYTES = 260 * 1024;
const MAX_EMBEDDED_IMAGE_EDGE = 1440;

function normalizeZipPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '');
}

function resolveRelative(baseDir: string, rel: string): string {
  const cleanRel = rel.split('#')[0].split('?')[0];
  let decoded = cleanRel;
  try {
    decoded = decodeURIComponent(cleanRel);
  } catch {
    decoded = cleanRel;
  }
  if (!baseDir) return normalizeZipPath(decoded);
  const parts = `${baseDir}/${decoded}`.split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

function findFile(files: Record<string, Uint8Array>, path: string): Uint8Array | undefined {
  if (files[path]) return files[path];
  const lower = path.toLowerCase();
  for (const key of Object.keys(files)) {
    if (key.toLowerCase() === lower) return files[key];
  }
  const base = lower.split('/').pop() || lower;
  for (const key of Object.keys(files)) {
    if ((key.toLowerCase().split('/').pop() || '') === base) return files[key];
  }
  return undefined;
}

function parseXml(text: string): Document {
  return new DOMParser().parseFromString(text, 'application/xml');
}

function firstTagText(doc: Document, localName: string): string {
  const els = doc.getElementsByTagNameNS('*', localName);
  if (els.length > 0) return (els[0].textContent || '').trim();
  const byTag = doc.getElementsByTagName(localName);
  return byTag.length > 0 ? (byTag[0].textContent || '').trim() : '';
}

function detectImageMime(path: string, bytes: Uint8Array): string {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  const lower = path.toLowerCase();
  if (lower.endsWith('.svg') || lower.endsWith('.svgz')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function readImageDimensionsFromBytes(bytes: Uint8Array, mime: string): { width?: number; height?: number } {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (mime === 'image/png' && bytes.length >= 24) {
      const width = view.getUint32(16, false);
      const height = view.getUint32(20, false);
      if (width > 0 && height > 0) return { width, height };
    }
    if (mime === 'image/gif' && bytes.length >= 10) {
      const width = view.getUint16(6, true);
      const height = view.getUint16(8, true);
      if (width > 0 && height > 0) return { width, height };
    }
    if (mime === 'image/jpeg' && bytes.length >= 16) {
      let offset = 2;
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) { offset += 1; continue; }
        const marker = bytes[offset + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
        if (marker === 0xd9 || marker === 0xda) break;
        const len = view.getUint16(offset + 2, false);
        if (len < 2) break;
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2 || marker === 0xc3 || marker === 0xc5 || marker === 0xc6 || marker === 0xc7) {
          const height = view.getUint16(offset + 5, false);
          const width = view.getUint16(offset + 7, false);
          if (width > 0 && height > 0) return { width, height };
          break;
        }
        offset += 2 + len;
      }
    }
    if (mime === 'image/webp' && bytes.length >= 30) {
      const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
      if (chunk === 'VP8X') {
        const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
        const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
        if (width > 0 && height > 0) return { width, height };
      } else if (chunk === 'VP8 ' && bytes.length >= 30) {
        const width = view.getUint16(26, true) & 0x3fff;
        const height = view.getUint16(28, true) & 0x3fff;
        if (width > 0 && height > 0) return { width, height };
      }
    }
  } catch {}
  return {};
}

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

async function encodeImageBytesToDataUrl(
  bytes: Uint8Array,
  mime: string,
  dims: { width?: number; height?: number }
): Promise<{ src: string; width?: number; height?: number; approxBytes: number } | null> {
  if (bytes.byteLength < 120 || bytes.byteLength > MAX_SINGLE_IMAGE_BYTES) return null;
  if (dims.width && dims.height && (dims.width < 24 || dims.height < 24)) return null;

  if (
    typeof document !== 'undefined' &&
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    mime !== 'image/svg+xml' &&
    mime !== 'image/gif' &&
    bytes.byteLength > COMPRESS_THRESHOLD_BYTES
  ) {
    try {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: mime });
      const blobUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('img decode failed'));
          el.src = blobUrl;
        });
        const natW = img.naturalWidth || dims.width || 0;
        const natH = img.naturalHeight || dims.height || 0;
        if (natW < 24 || natH < 24) return null;
        const maxEdge = Math.max(natW, natH);
        const ratio = maxEdge > MAX_EMBEDDED_IMAGE_EDGE ? MAX_EMBEDDED_IMAGE_EDGE / maxEdge : 1;
        const outW = Math.max(1, Math.round(natW * ratio));
        const outH = Math.max(1, Math.round(natH * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, outW, outH);
          const outMime = mime === 'image/png' ? 'image/webp' : 'image/jpeg';
          const compressed = canvas.toDataURL(outMime, 0.84);
          if (compressed && compressed.startsWith('data:image/')) {
            return {
              src: compressed,
              width: outW,
              height: outH,
              approxBytes: Math.round((compressed.length * 3) / 4),
            };
          }
        }
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
    } catch {}
  }

  const b64 = uint8ToBase64(bytes);
  return {
    src: `data:${mime};base64,${b64}`,
    width: dims.width,
    height: dims.height,
    approxBytes: bytes.byteLength,
  };
}

const BLOCK_TAGS = new Set([
  'P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'PRE',
  'TR', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'FIGCAPTION', 'DT', 'DD', 'FIGURE',
]);

interface PendingFigure {
  placeholder: string;
  resolvedPath?: string;
  inlineDataUrl?: string;
  alt: string;
  caption: string;
  width?: number;
  height?: number;
}

interface ImageBudgetState {
  usedBytes: number;
  figureCount: number;
  cache: Map<string, { src: string; width?: number; height?: number } | null>;
}

async function xhtmlToTextAndFigures(
  html: string,
  chapterPath: string,
  files: Record<string, Uint8Array>,
  budget: ImageBudgetState
): Promise<{ text: string; heading: string; figureCount: number }> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, nav, header, footer').forEach((el) => el.remove());
  const headingEl = doc.querySelector('h1, h2, h3');
  const heading = (headingEl?.textContent || '').replace(/\s+/g, ' ').trim();
  const body = doc.body;
  if (!body) return { text: '', heading, figureCount: 0 };

  const chapterDir = chapterPath.split('/').slice(0, -1).join('/');
  const chunks: string[] = [];
  const pendingFigures: PendingFigure[] = [];
  const consumedFigcaptions = new WeakSet<Element>();

  const parseDimAttr = (val: string | null): number | undefined => {
    if (!val) return undefined;
    const n = Number.parseFloat(val);
    return Number.isFinite(n) && n >= 24 && n <= 12000 ? Math.round(n) : undefined;
  };

  const enqueueResolvedImage = (rawSrc: string, alt: string, caption: string, width?: number, height?: number) => {
    const src = (rawSrc || '').trim();
    if (!src) return;
    const placeholder = `__EPUB_FIG_SLOT_${pendingFigures.length}__`;
    if (src.startsWith('data:image/') || /^https?:\/\//i.test(src)) {
      pendingFigures.push({ placeholder, inlineDataUrl: src, alt, caption, width, height });
    } else {
      pendingFigures.push({ placeholder, resolvedPath: resolveRelative(chapterDir, src), alt, caption, width, height });
    }
    chunks.push(`\n\n${placeholder}\n\n`);
  };

  const findCaptionForElement = (el: Element): string => {
    const figParent = el.closest('figure');
    if (figParent) {
      const capEl = figParent.querySelector('figcaption');
      if (capEl && !consumedFigcaptions.has(capEl)) {
        consumedFigcaptions.add(capEl);
        return (capEl.textContent || '').replace(/\s+/g, ' ').trim();
      }
    }
    return '';
  };

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = (node.textContent || '').replace(/\s+/g, ' ');
      if (t.trim()) chunks.push(t);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (tag === 'FIGCAPTION' && consumedFigcaptions.has(el)) return;
    if (tag === 'BR') { chunks.push('\n'); return; }
    if (tag === 'MATH') return;

    if (tag === 'IMG') {
      const rawSrc = el.getAttribute('src') || el.getAttribute('data-src') || '';
      const alt = (el.getAttribute('alt') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
      const caption = findCaptionForElement(el);
      enqueueResolvedImage(rawSrc, alt, caption, parseDimAttr(el.getAttribute('width')), parseDimAttr(el.getAttribute('height')));
      return;
    }

    if (tag === 'SVG') {
      const svgImage = el.querySelector('image');
      if (svgImage) {
        const href =
          svgImage.getAttribute('href') ||
          svgImage.getAttribute('xlink:href') ||
          svgImage.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
          '';
        if (href) {
          const caption = findCaptionForElement(el);
          enqueueResolvedImage(
            href,
            '',
            caption,
            parseDimAttr(svgImage.getAttribute('width') || el.getAttribute('width')),
            parseDimAttr(svgImage.getAttribute('height') || el.getAttribute('height'))
          );
          return;
        }
      }
      try {
        const serialized = new XMLSerializer().serializeToString(el);
        if (serialized.length >= 120 && serialized.length <= 240_000) {
          const vb = (el.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
          const w = (vb.length === 4 && vb[2] > 0 ? vb[2] : parseDimAttr(el.getAttribute('width'))) || 600;
          const h = (vb.length === 4 && vb[3] > 0 ? vb[3] : parseDimAttr(el.getAttribute('height'))) || 400;
          const caption = findCaptionForElement(el);
          const svgB64 = uint8ToBase64(new TextEncoder().encode(serialized));
          enqueueResolvedImage(`data:image/svg+xml;base64,${svgB64}`, '', caption, w, h);
        }
      } catch {}
      return;
    }

    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock) chunks.push('\n\n');
    for (const child of Array.from(el.childNodes)) walk(child);
    if (isBlock) chunks.push('\n\n');
  };

  walk(body);

  let text = chunks
    .join(' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  let chapterFigureCount = 0;
  for (const fig of pendingFigures) {
    let token = '';
    if (fig.inlineDataUrl) {
      token = encodeEpubFigureToken({
        src: fig.inlineDataUrl,
        alt: fig.alt || undefined,
        caption: fig.caption || undefined,
        width: fig.width,
        height: fig.height,
      });
      if (token) chapterFigureCount += 1;
    } else if (fig.resolvedPath && budget.usedBytes < MAX_TOTAL_IMAGE_BUDGET_BYTES) {
      let cached = budget.cache.get(fig.resolvedPath);
      if (cached === undefined) {
        const imgBytes = findFile(files, fig.resolvedPath);
        if (imgBytes && imgBytes.byteLength >= 120) {
          const mime = detectImageMime(fig.resolvedPath, imgBytes);
          const headerDims = readImageDimensionsFromBytes(imgBytes, mime);
          const encoded = await encodeImageBytesToDataUrl(imgBytes, mime, {
            width: fig.width || headerDims.width,
            height: fig.height || headerDims.height,
          });
          if (encoded && budget.usedBytes + encoded.approxBytes <= MAX_TOTAL_IMAGE_BUDGET_BYTES) {
            budget.usedBytes += encoded.approxBytes;
            cached = { src: encoded.src, width: encoded.width, height: encoded.height };
          } else {
            cached = null;
          }
        } else {
          cached = null;
        }
        budget.cache.set(fig.resolvedPath, cached);
      }
      if (cached) {
        token = encodeEpubFigureToken({
          src: cached.src,
          alt: fig.alt || undefined,
          caption: fig.caption || undefined,
          width: cached.width || fig.width,
          height: cached.height || fig.height,
        });
        if (token) chapterFigureCount += 1;
      }
    }
    text = text.replace(fig.placeholder, token);
  }

  budget.figureCount += chapterFigureCount;
  return {
    text: text.replace(/\n{3,}/g, '\n\n').trim(),
    heading,
    figureCount: chapterFigureCount,
  };
}

function detectLanguage(sample: string, fallbackTitle: string): 'ar' | 'zh' | 'en' {
  const ar = (sample.match(/[\u0600-\u06FF]/g) || []).length;
  const zh = (sample.match(/[\u4E00-\u9FFF]/g) || []).length;
  const en = (sample.match(/[A-Za-z]/g) || []).length;
  if (ar >= Math.max(zh, en) && (ar > 20 || /[\u0600-\u06FF]/.test(fallbackTitle))) return 'ar';
  if (zh >= en && (zh > 20 || /[\u4E00-\u9FFF]/.test(fallbackTitle))) return 'zh';
  return 'en';
}

export async function extractEpubArrayBufferToChapters(
  buf: ArrayBuffer,
  fallbackTitle: string,
  onProgress?: (message: string) => void
): Promise<EpubExtractionResult> {
  if (buf.byteLength === 0 || buf.byteLength > MAX_EPUB_BYTES) {
    throw new Error('EPUB 文件为空或过大，无法在本地提取内容。');
  }
  onProgress?.('正在解开这本 EPUB…');
  const unzipped = unzipSync(new Uint8Array(buf));
  const files: Record<string, Uint8Array> = {};
  for (const [key, value] of Object.entries(unzipped)) {
    files[normalizeZipPath(key)] = value;
  }

  const containerBytes = findFile(files, 'META-INF/container.xml');
  if (!containerBytes) throw new Error('不是有效的 EPUB（缺少 container.xml）。');
  const containerDoc = parseXml(strFromU8(containerBytes));
  const rootfile = containerDoc.getElementsByTagNameNS('*', 'rootfile')[0]
    || containerDoc.getElementsByTagName('rootfile')[0];
  const opfPath = normalizeZipPath(rootfile?.getAttribute('full-path') || '');
  const opfBytes = opfPath ? findFile(files, opfPath) : undefined;
  if (!opfBytes) throw new Error('EPUB 目录文件（OPF）缺失。');

  const opfDir = opfPath.split('/').slice(0, -1).join('/');
  const opfDoc = parseXml(strFromU8(opfBytes));
  const metaTitle = firstTagText(opfDoc, 'title');

  const manifest = new Map<string, string>();
  const items = opfDoc.getElementsByTagNameNS('*', 'item');
  const itemList = items.length > 0 ? items : opfDoc.getElementsByTagName('item');
  for (const item of Array.from(itemList)) {
    const id = item.getAttribute('id') || '';
    const href = item.getAttribute('href') || '';
    if (id && href) manifest.set(id, resolveRelative(opfDir, href));
  }

  const tocTitles = new Map<string, string>();
  const spineEl = opfDoc.getElementsByTagNameNS('*', 'spine')[0]
    || opfDoc.getElementsByTagName('spine')[0];
  const ncxId = spineEl?.getAttribute('toc') || '';
  const ncxPath = ncxId ? manifest.get(ncxId) : undefined;
  if (ncxPath) {
    const ncxBytes = findFile(files, ncxPath);
    if (ncxBytes) {
      const ncxDir = ncxPath.split('/').slice(0, -1).join('/');
      const ncxDoc = parseXml(strFromU8(ncxBytes));
      const points = ncxDoc.getElementsByTagNameNS('*', 'navPoint');
      const pointList = points.length > 0 ? points : ncxDoc.getElementsByTagName('navPoint');
      for (const point of Array.from(pointList)) {
        const label = point.getElementsByTagNameNS('*', 'text')[0]?.textContent?.trim()
          || point.getElementsByTagName('text')[0]?.textContent?.trim() || '';
        const src = point.getElementsByTagNameNS('*', 'content')[0]?.getAttribute('src')
          || point.getElementsByTagName('content')[0]?.getAttribute('src') || '';
        if (label && src) tocTitles.set(resolveRelative(ncxDir, src), label);
      }
    }
  }

  const itemrefs = opfDoc.getElementsByTagNameNS('*', 'itemref');
  const refList = itemrefs.length > 0 ? itemrefs : opfDoc.getElementsByTagName('itemref');
  const spinePaths: string[] = [];
  for (const ref of Array.from(refList)) {
    const idref = ref.getAttribute('idref') || '';
    const p = manifest.get(idref);
    if (p) spinePaths.push(p);
  }
  if (spinePaths.length === 0) throw new Error('EPUB 没有可读的正文顺序（spine 为空）。');

  const chapters: ExtractedEpubChapter[] = [];
  const budget: ImageBudgetState = { usedBytes: 0, figureCount: 0, cache: new Map() };
  let sample = '';
  for (let i = 0; i < spinePaths.length; i++) {
    const p = spinePaths[i];
    onProgress?.(`正在提取 EPUB 图文：第 ${i + 1} / ${spinePaths.length} 节…`);
    const bytes = findFile(files, p);
    if (!bytes) continue;
    const { text, heading, figureCount } = await xhtmlToTextAndFigures(strFromU8(bytes), p, files, budget);
    const clean = sanitizeImportedBookText(text, { preserveBlankLines: true }).trim();
    if (clean.length < 10 && figureCount === 0) continue;
    if (sample.length < 4000) {
      const plainSample = clean.replace(/\[\[ONE_FIG:[^\n]+?\]\]/g, ' ');
      sample += plainSample.slice(0, 2000);
    }
    const tocTitle = tocTitles.get(p) || tocTitles.get(p.split('#')[0]);
    const title = sanitizeImportedChapterTitle(
      (tocTitle || heading || '').slice(0, 140),
      `第 ${chapters.length + 1} 章`
    );
    chapters.push({ id: `ch_${chapters.length + 1}`, title, content: clean });
    if (i % 6 === 5) await new Promise((r) => setTimeout(r, 0));
  }

  const totalTextChars = chapters.reduce(
    (acc, c) => acc + c.content.replace(/\[\[ONE_FIG:[^\n]+?\]\]/g, '').trim().length,
    0
  );
  if (chapters.length === 0 || (totalTextChars < 120 && budget.figureCount === 0)) {
    throw new Error('这本 EPUB 没能提取出可读图文内容。');
  }
  return {
    chapters,
    language: detectLanguage(sample, fallbackTitle),
    title: metaTitle || undefined,
    figureCount: budget.figureCount,
  };
}

export async function extractEpubUrlToChapters(
  rawUrl: string,
  opts: { bookId?: string; fallbackTitle: string; onProgress?: (message: string) => void }
): Promise<EpubExtractionResult> {
  const isDirectSameOrigin =
    rawUrl.startsWith('blob:') ||
    /^\/api\/library\/local-epubs\/[a-zA-Z0-9_-]+\.epub$/.test(rawUrl) ||
    (rawUrl.startsWith('/') && rawUrl.toLowerCase().endsWith('.epub'));
  const fetchUrl = isDirectSameOrigin
    ? rawUrl
    : opts.bookId
      ? `/api/library/epub-proxy?bookId=${encodeURIComponent(opts.bookId)}`
      : rawUrl;
  opts.onProgress?.('正在下载这本 EPUB…');
  const resp = await fetch(fetchUrl, { credentials: 'include' });
  if (!resp.ok) throw new Error(`EPUB 下载失败（${resp.status}）。`);
  const buf = await resp.arrayBuffer();
  return extractEpubArrayBufferToChapters(buf, opts.fallbackTitle, opts.onProgress);
}
