import { zipSync, strToU8 } from 'fflate';
import type { Book } from '../types/index.ts';

const convertedCache = new Map<string, Blob>();

function escapeXml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function detectLang(book: Book, sample = ''): 'zh' | 'ar' | 'en' {
  const raw = String(book.language || '').toLowerCase();
  if (raw.startsWith('ar')) return 'ar';
  if (raw.startsWith('zh') || raw.startsWith('chi')) return 'zh';
  const blob = `${book.title || ''} ${sample.slice(0, 500)}`;
  const ar = (blob.match(/[\u0600-\u06FF]/g) || []).length;
  const zh = (blob.match(/[\u4E00-\u9FFF]/g) || []).length;
  if (ar > 10 && ar >= zh) return 'ar';
  if (zh > 5) return 'zh';
  return raw.startsWith('en') ? 'en' : 'zh';
}

function isPdfHeader(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

export function isPdfBinary(bytes: Uint8Array, mimeType?: string): boolean {
  if (mimeType && /pdf/i.test(mimeType)) return true;
  return isPdfHeader(bytes);
}

interface LocalEpubChapter {
  title: string;
  content?: string;
  imageBytes?: Uint8Array;
}

function packageClientEpub3(book: Book, chapters: LocalEpubChapter[]): Blob {
  const safeChapters: LocalEpubChapter[] =
    chapters.length > 0
      ? chapters
      : [{ title: book.title || 'Untitled', content: book.description || book.title || '' }];
  const sample = safeChapters.slice(0, 3).map((c) => c.content || '').join(' ');
  const lang = detectLang(book, sample);
  const isRtl = lang === 'ar';
  const dirAttr = isRtl ? 'rtl' : 'ltr';
  const title = (book.title || 'Untitled').trim();
  const author = (book.author || '').trim() || (lang === 'ar' ? 'غير معروف' : lang === 'en' ? 'Unknown' : '佚名');
  const modifiedIso = new Date().toISOString().replace(/\.\d+Z$/, 'Z');

  const css = [
    `html, body { margin: 0; padding: 0; direction: ${dirAttr}; line-height: ${isRtl ? '2.0' : '1.85'}; }`,
    `body { padding: 1.2em 1em; font-family: ${
      isRtl
        ? '"Amiri", "Noto Naskh Arabic", serif'
        : lang === 'zh'
          ? '"Songti SC", "Noto Serif CJK SC", "PingFang SC", serif'
          : '"Iowan Old Style", Georgia, serif'
    }; }`,
    `h1.chapter-title { font-size: 1.36em; font-weight: 700; margin: 0.4em 0 1.1em 0; text-align: ${isRtl ? 'right' : 'left'}; }`,
    `p { margin: 0 0 0.85em 0; ${lang === 'zh' ? 'text-indent: 2em;' : ''} text-align: ${isRtl ? 'right' : 'justify'}; overflow-wrap: break-word; }`,
    `figure.scanned-page { margin: 0; padding: 0; text-align: center; }`,
    `figure.scanned-page img { max-width: 100%; height: auto; display: block; margin: 0 auto; border-radius: 3px; }`,
    `figcaption.page-caption { font-size: 0.78em; opacity: 0.58; margin-top: 0.6em; text-align: center; }`,
  ].join('\n');

  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {};
  files['mimetype'] = [strToU8('application/epub+zip'), { level: 0 }];
  files['META-INF/container.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`);
  files['OEBPS/style.css'] = strToU8(css);

  const manifest: string[] = [
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="css" href="style.css" media-type="text/css"/>`,
  ];
  const spine: string[] = [];
  const navItems: string[] = [];

  safeChapters.forEach((ch, idx) => {
    const num = String(idx + 1).padStart(4, '0');
    const id = `ch_${num}`;
    const href = `${id}.xhtml`;
    const chTitle = (ch.title || `第 ${idx + 1} 节`).trim();

    let bodyHtml = '';
    if (ch.imageBytes && ch.imageBytes.byteLength > 0) {
      const imgId = `img_${num}`;
      const imgHref = `images/${imgId}.jpg`;
      files[`OEBPS/${imgHref}`] = ch.imageBytes;
      manifest.push(`<item id="${imgId}" href="${imgHref}" media-type="image/jpeg"/>`);
      bodyHtml = `<figure class="scanned-page"><img src="${imgHref}" alt="${escapeXml(chTitle)}"/><figcaption class="page-caption">${escapeXml(chTitle)}</figcaption></figure>`;
    } else {
      const paras = String(ch.content || '')
        .replace(/\r\n/g, '\n')
        .split(/\n{2,}|\n/)
        .map((p) => p.trim())
        .filter(Boolean);
      const pHtml = paras.map((p) => `<p>${escapeXml(p)}</p>`).join('\n    ');
      bodyHtml = `<h1 class="chapter-title">${escapeXml(chTitle)}</h1>\n    ${pHtml || '<p>&#160;</p>'}`;
    }

    files[`OEBPS/${href}`] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${lang}" lang="${lang}" dir="${dirAttr}">
<head>
  <meta charset="utf-8"/>
  <title>${escapeXml(chTitle)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <section>
    ${bodyHtml}
  </section>
</body>
</html>`);
    manifest.push(`<item id="${id}" href="${href}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="${id}"/>`);
    navItems.push(`      <li><a href="${href}">${escapeXml(chTitle)}</a></li>`);
  });

  const navTitle = lang === 'ar' ? 'الفهرس' : lang === 'en' ? 'Contents' : '目录';
  files['OEBPS/nav.xhtml'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}" dir="${dirAttr}">
<head>
  <meta charset="utf-8"/>
  <title>${escapeXml(navTitle)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>${escapeXml(navTitle)}</h1>
    <ol>
${navItems.join('\n')}
    </ol>
  </nav>
</body>
</html>`);

  files['OEBPS/content.opf'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/opf" version="3.0" unique-identifier="pub-id" xml:lang="${lang}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">urn:one-local:${escapeXml(book.id)}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <dc:language>${lang}</dc:language>
    <meta property="dcterms:modified">${modifiedIso}</meta>
  </metadata>
  <manifest>
    ${manifest.join('\n    ')}
  </manifest>
  <spine page-progression-direction="${dirAttr}">
    ${spine.join('\n    ')}
  </spine>
</package>`);

  const zipped = zipSync(files, { level: 5 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  return new Blob([copy.buffer], { type: 'application/epub+zip' });
}

export function buildLocalChaptersEpubBlob(book: Book): Blob {
  const key = `chapters:${book.id}`;
  const hit = convertedCache.get(key);
  if (hit) return hit;
  const chapters: LocalEpubChapter[] = Array.isArray(book.chapters)
    ? book.chapters
        .filter((c) => (c.content || '').trim().length > 0)
        .map((c, idx) => ({ title: c.title || `第 ${idx + 1} 章`, content: c.content }))
    : [];
  const blob = packageClientEpub3(book, chapters);
  convertedCache.set(key, blob);
  return blob;
}

/** 将本地浏览器保存的 PDF 自动转换为标准 EPUB 3 Blob（文字提取优先，纯扫描 PDF 自动转高清图文分页 EPUB），不改动原始 PDF */
export async function convertLocalPdfBytesToEpubBlob(
  book: Book,
  pdfBytes: Uint8Array,
  onProgress?: (msg: string) => void
): Promise<Blob> {
  const key = `pdf:${book.id}:${pdfBytes.byteLength}`;
  const hit = convertedCache.get(key);
  if (hit) return hit;

  onProgress?.('正在解析 PDF 并转换为 EPUB 精排…');
  const pdfjsLib: any = await import('pdfjs-dist');
  if (pdfjsLib.GlobalWorkerOptions && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
    try {
      const workerUrl = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
    } catch {}
  }

  const loadingTask = pdfjsLib.getDocument({
    data: pdfBytes.slice(0),
    cMapUrl: '/pdfjs-assets/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs-assets/standard_fonts/',
  });
  const doc = await loadingTask.promise;
  const numPages = Math.max(1, Number(doc.numPages) || 1);
  const pageTexts: string[] = [];
  let totalChars = 0;

  try {
    const maxPages = Math.min(numPages, 400);
    for (let p = 1; p <= maxPages; p += 1) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const lines: string[] = [];
      let line = '';
      let lastY: number | null = null;
      for (const item of tc.items || []) {
        const str = typeof item?.str === 'string' ? item.str : '';
        if (!str) continue;
        const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 5) {
          if (line.trim()) lines.push(line.trim());
          line = str;
        } else {
          line += (line && !line.endsWith(' ') && !str.startsWith(' ') ? ' ' : '') + str;
        }
        if (item.hasEOL) {
          if (line.trim()) lines.push(line.trim());
          line = '';
          lastY = null;
        } else {
          lastY = y;
        }
      }
      if (line.trim()) lines.push(line.trim());
      const cleaned = lines.join('\n').trim();
      pageTexts.push(cleaned);
      totalChars += cleaned.replace(/\s+/g, '').length;
    }

    const avgChars = totalChars / Math.max(1, pageTexts.length);
    const chapters: LocalEpubChapter[] = [];

    if (avgChars >= 35) {
      const headingRe = /^(第[一二三四五六七八九十百千万零\d]+[章节回卷篇部]|Chapter\s+\d+|Part\s+\d+|الفصل\s+|الباب\s+)/i;
      let chunkTitle = '第 1 部分';
      let chunkParas: string[] = [];
      let chunkPages = 0;
      const flush = () => {
        const content = chunkParas.join('\n\n').trim();
        if (content) chapters.push({ title: chunkTitle, content });
        chunkParas = [];
        chunkPages = 0;
      };
      for (let i = 0; i < pageTexts.length; i += 1) {
        const txt = pageTexts[i];
        if (!txt) continue;
        const firstLine = txt.split('\n')[0]?.trim() || '';
        const isHeading = firstLine.length > 0 && firstLine.length <= 48 && headingRe.test(firstLine);
        if ((isHeading && chunkPages >= 2) || chunkPages >= 12) {
          flush();
          chunkTitle = isHeading ? firstLine : `第 ${i + 1}–${Math.min(pageTexts.length, i + 12)} 页`;
        } else if (chapters.length === 0 && chunkPages === 0 && isHeading) {
          chunkTitle = firstLine;
        }
        chunkParas.push(txt);
        chunkPages += 1;
      }
      flush();
    } else {
      // 扫描版 PDF：将页面渲染为高清 JPEG 并封装为图文 EPUB 3
      const scanLimit = Math.min(numPages, 60);
      for (let p = 1; p <= scanLimit; p += 1) {
        if (p % 5 === 1) onProgress?.(`正在封装扫描页为 EPUB（${p}/${scanLimit}）…`);
        const page = await doc.getPage(p);
        const vp = page.getViewport({ scale: 1.3 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(vp.width));
        canvas.height = Math.max(1, Math.floor(vp.height));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          const imgBlob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.84)
          );
          if (imgBlob) {
            const bytes = new Uint8Array(await imgBlob.arrayBuffer());
            chapters.push({ title: `第 ${p} 页`, imageBytes: bytes });
          }
        }
      }
    }

    const epubBlob = packageClientEpub3(book, chapters);
    convertedCache.set(key, epubBlob);
    return epubBlob;
  } finally {
    try { await doc.destroy(); } catch {}
  }
}
