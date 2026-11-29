/**
 * EPUB -> plain-text chapters extraction (client-side, no server round-trip
 * needed beyond fetching the archive bytes).
 *
 * Why: EPUB books used to be the one format that could never enter the
 * unified AppleBookReader, because neither the upload endpoint nor the
 * segments endpoint ever extracted EPUB text (chapters were always []).
 * This extractor unzips the EPUB with fflate, walks the OPF spine in
 * reading order, and turns each XHTML document into a clean text chapter
 * so EPUBs open in the same paper reader as every other book. Callers
 * fall back to the epub.js EpubReader when extraction yields no text
 * (e.g. image-only / fixed-layout EPUBs).
 */
import { unzipSync, strFromU8 } from 'fflate';
import { sanitizeImportedBookText, sanitizeImportedChapterTitle } from './bookTextCleaner.ts';

export interface ExtractedEpubChapter {
  id: string;
  title: string;
  content: string;
}

export interface EpubExtractionResult {
  chapters: ExtractedEpubChapter[];
  language: 'ar' | 'zh' | 'en';
  title?: string;
}

const MAX_EPUB_BYTES = 80 * 1024 * 1024;

function normalizeZipPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

function resolveRelative(baseDir: string, href: string): string {
  const clean = href.split('#')[0].split('?')[0];
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    // keep raw href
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

const BLOCK_TAGS = new Set([
  'P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'PRE',
  'TR', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'FIGCAPTION', 'DT', 'DD',
]);

function xhtmlToText(html: string): { text: string; heading: string } {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, nav, header, footer').forEach((el) => el.remove());
  const headingEl = doc.querySelector('h1, h2, h3');
  const heading = (headingEl?.textContent || '').replace(/\s+/g, ' ').trim();
  const body = doc.body;
  if (!body) return { text: '', heading };
  const chunks: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = (node.textContent || '').replace(/\s+/g, ' ');
      if (t.trim()) chunks.push(t);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (tag === 'BR') {
      chunks.push('\n');
      return;
    }
    if (tag === 'IMG' || tag === 'SVG' || tag === 'MATH') return;
    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock) chunks.push('\n\n');
    for (const child of Array.from(el.childNodes)) walk(child);
    if (isBlock) chunks.push('\n\n');
  };
  walk(body);
  const text = chunks
    .join(' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { text, heading };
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
    throw new Error('EPUB 文件为空或过大，无法在本地提取文字。');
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
  const opfPath = rootfile?.getAttribute('full-path') || '';
  if (!opfPath) throw new Error('不是有效的 EPUB（缺少 OPF 路径）。');
  const opfBytes = findFile(files, normalizeZipPath(opfPath));
  if (!opfBytes) throw new Error('不是有效的 EPUB（OPF 文件缺失）。');
  const opfDir = normalizeZipPath(opfPath).split('/').slice(0, -1).join('/');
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

  // TOC labels (NCX navPoints / EPUB3 nav) keyed by resolved href.
  const tocTitles = new Map<string, string>();
  const spineEl = opfDoc.getElementsByTagNameNS('*', 'spine')[0] || opfDoc.getElementsByTagName('spine')[0];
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
  let sample = '';
  for (let i = 0; i < spinePaths.length; i++) {
    const p = spinePaths[i];
    onProgress?.(`正在提取 EPUB 正文：第 ${i + 1} / ${spinePaths.length} 节…`);
    const bytes = findFile(files, p);
    if (!bytes) continue;
    const { text, heading } = xhtmlToText(strFromU8(bytes));
    const clean = sanitizeImportedBookText(text, { preserveBlankLines: true }).trim();
    if (clean.length < 10) continue;
    if (sample.length < 4000) sample += clean.slice(0, 2000);
    const tocTitle = tocTitles.get(p) || tocTitles.get(p.split('#')[0]);
    const title = sanitizeImportedChapterTitle(
      (tocTitle || heading || '').slice(0, 140),
      `第 ${chapters.length + 1} 章`
    );
    chapters.push({ id: `ch_${chapters.length + 1}`, title, content: clean });
    // Yield to the UI thread between sections on large books.
    if (i % 8 === 7) await new Promise((r) => setTimeout(r, 0));
  }

  const totalChars = chapters.reduce((acc, c) => acc + c.content.length, 0);
  if (chapters.length === 0 || totalChars < 120) {
    throw new Error('这本 EPUB 没能提取出正文文字（可能是图片版/固定版式）。');
  }
  return {
    chapters,
    language: detectLanguage(sample, fallbackTitle),
    title: metaTitle || undefined,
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
