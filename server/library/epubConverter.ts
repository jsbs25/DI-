import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { zipSync, strToU8 } from "fflate";
import { renderServerPdfPageImage } from "./serverPdfPageRenderer.ts";

const EPUB_CACHE_VERSION = "v2";
const DATA_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), "server_data"));
const EPUB_CACHE_DIR = path.join(DATA_DIR, "epubs");

export interface EpubBookMeta {
  id: string;
  title: string;
  author?: string;
  language?: string;
  description?: string;
}

export interface EpubChapterInput {
  id?: string;
  title: string;
  content?: string;
  imageBytes?: Uint8Array;
  imageMime?: "image/jpeg" | "image/png";
}

function escapeXml(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function detectLanguage(meta: EpubBookMeta, sampleText = ""): "zh" | "ar" | "en" {
  const raw = String(meta.language || "").toLowerCase();
  if (raw.startsWith("ar")) return "ar";
  if (raw.startsWith("zh") || raw.startsWith("chi")) return "zh";
  const blob = `${meta.title || ""} ${sampleText.slice(0, 600)}`;
  const arMatches = (blob.match(/[\u0600-\u06FF]/g) || []).length;
  const zhMatches = (blob.match(/[\u4E00-\u9FFF]/g) || []).length;
  if (arMatches > 12 && arMatches >= zhMatches) return "ar";
  if (zhMatches > 6) return "zh";
  return raw.startsWith("en") ? "en" : "zh";
}

function normalizeParagraphs(text: string): string[] {
  const normalized = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = normalized
    .split(/\n{2,}/)
    .map((p) => p.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean);
  if (blocks.length > 1) return blocks;
  return normalized
    .split("\n")
    .map((p) => p.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean);
}

/**
 * 构建 100% 符合 EPUB 3.3 规范的二进制 `.epub` 归档：
 * - `mimetype` 必须作为首个未压缩条目写入（OCF 规范）
 * - 所有标题、作者与正文均执行严格 XML 转义，杜绝标签注入
 * - 自动按语言设置 RTL / LTR 翻页方向与中阿英典籍排版 CSS
 */
export function buildEpub3Buffer(meta: EpubBookMeta, chapters: EpubChapterInput[]): Uint8Array {
  const safeChapters: EpubChapterInput[] =
    chapters.length > 0
      ? chapters
      : [{ title: meta.title || "Untitled", content: meta.description || meta.title || "" }];

  const sampleText = safeChapters
    .slice(0, 3)
    .map((c) => c.content || "")
    .join(" ");
  const lang = detectLanguage(meta, sampleText);
  const isRtl = lang === "ar";
  const dirAttr = isRtl ? "rtl" : "ltr";
  const title = (meta.title || "Untitled").trim();
  const author = (meta.author || "").trim() || (lang === "ar" ? "غير معروف" : lang === "en" ? "Unknown" : "佚名");
  const bookUid = `urn:one-library:${createHash("sha256").update(meta.id || title).digest("hex").slice(0, 24)}`;
  const modifiedIso = new Date().toISOString().replace(/\.\d+Z$/, "Z");

  const stylesheet = [
    `html, body { margin: 0; padding: 0; direction: ${dirAttr}; line-height: ${isRtl ? "2.0" : "1.85"}; }`,
    `body { padding: 1.2em 1em; font-family: ${
      isRtl
        ? '"Amiri", "Noto Naskh Arabic", "Geeza Pro", serif'
        : lang === "zh"
          ? '"Songti SC", "Noto Serif CJK SC", "PingFang SC", serif'
          : '"Iowan Old Style", "Palatino", Georgia, serif'
    }; }`,
    `h1.chapter-title { font-size: 1.38em; font-weight: 700; line-height: 1.4; margin: 0.4em 0 1.15em 0; text-align: ${isRtl ? "right" : "left"}; }`,
    `p { margin: 0 0 0.85em 0; ${lang === "zh" ? "text-indent: 2em;" : ""} text-align: ${isRtl ? "right" : "justify"}; overflow-wrap: break-word; }`,
    `figure.scanned-page { margin: 0; padding: 0; text-align: center; page-break-inside: avoid; }`,
    `figure.scanned-page img { max-width: 100%; height: auto; display: block; margin: 0 auto; border-radius: 3px; }`,
    `figcaption.page-caption { font-size: 0.78em; opacity: 0.58; margin-top: 0.6em; text-align: center; }`,
  ].join("\n");

  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {};
  // EPUB OCF spec requires `mimetype` as the very first entry, uncompressed.
  files["mimetype"] = [strToU8("application/epub+zip"), { level: 0 }];

  files["META-INF/container.xml"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`);

  files["OEBPS/style.css"] = strToU8(stylesheet);

  const manifestItems: string[] = [
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="css" href="style.css" media-type="text/css"/>`,
  ];
  const spineItems: string[] = [];
  const navLinks: string[] = [];

  safeChapters.forEach((ch, idx) => {
    const num = String(idx + 1).padStart(4, "0");
    const itemId = `ch_${num}`;
    const href = `${itemId}.xhtml`;
    const chTitle = (ch.title || (lang === "ar" ? `الفصل ${idx + 1}` : lang === "en" ? `Chapter ${idx + 1}` : `第 ${idx + 1} 节`)).trim();

    let bodyHtml = "";
    if (ch.imageBytes && ch.imageBytes.byteLength > 0) {
      const ext = ch.imageMime === "image/png" ? "png" : "jpg";
      const imgId = `img_${num}`;
      const imgHref = `images/${imgId}.${ext}`;
      files[`OEBPS/${imgHref}`] = ch.imageBytes;
      manifestItems.push(`<item id="${imgId}" href="${imgHref}" media-type="${ch.imageMime || "image/jpeg"}"/>`);
      bodyHtml = `<figure class="scanned-page"><img src="${imgHref}" alt="${escapeXml(chTitle)}"/><figcaption class="page-caption">${escapeXml(chTitle)}</figcaption></figure>`;
    } else {
      const paras = normalizeParagraphs(ch.content || "");
      const paraHtml = paras.map((p) => `<p>${escapeXml(p)}</p>`).join("\n    ");
      bodyHtml = `<h1 class="chapter-title">${escapeXml(chTitle)}</h1>\n    ${paraHtml || "<p>&#160;</p>"}`;
    }

    const xhtml = `<?xml version="1.0" encoding="UTF-8"?>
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
</html>`;

    files[`OEBPS/${href}`] = strToU8(xhtml);
    manifestItems.push(`<item id="${itemId}" href="${href}" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="${itemId}"/>`);
    navLinks.push(`      <li><a href="${href}">${escapeXml(chTitle)}</a></li>`);
  });

  const navTitle = lang === "ar" ? "الفهرس" : lang === "en" ? "Contents" : "目录";
  files["OEBPS/nav.xhtml"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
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
${navLinks.join("\n")}
    </ol>
  </nav>
</body>
</html>`);

  files["OEBPS/content.opf"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="${lang}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">${escapeXml(bookUid)}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <dc:language>${lang}</dc:language>
    ${meta.description ? `<dc:description>${escapeXml(meta.description.slice(0, 600))}</dc:description>` : ""}
    <meta property="dcterms:modified">${modifiedIso}</meta>
  </metadata>
  <manifest>
    ${manifestItems.join("\n    ")}
  </manifest>
  <spine page-progression-direction="${dirAttr}">
    ${spineItems.join("\n    ")}
  </spine>
</package>`);

  return zipSync(files, { level: 6 });
}

function getSafeCachePath(bookId: string): string {
  const hash = createHash("sha256").update(`${EPUB_CACHE_VERSION}:${bookId}`).digest("hex").slice(0, 32);
  fs.mkdirSync(EPUB_CACHE_DIR, { recursive: true });
  const resolved = path.resolve(EPUB_CACHE_DIR, `${hash}.epub`);
  if (!resolved.startsWith(EPUB_CACHE_DIR + path.sep)) {
    throw new Error("Unsafe EPUB cache path");
  }
  return resolved;
}

export function readCachedEpub(bookId: string): Buffer | null {
  try {
    const cachePath = getSafeCachePath(bookId);
    if (fs.existsSync(cachePath)) {
      const buf = fs.readFileSync(cachePath);
      if (buf.byteLength > 128 && buf[0] === 0x50 && buf[1] === 0x4b) {
        return buf;
      }
    }
  } catch {
    // ignore cache miss
  }
  return null;
}

export function writeCachedEpub(bookId: string, data: Uint8Array | Buffer): Buffer {
  const cachePath = getSafeCachePath(bookId);
  const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  fs.writeFileSync(tmpPath, buf);
  fs.renameSync(tmpPath, cachePath);
  return buf;
}

/** 从 PDF 二进制自动提取文字层（含章节智能分段）；纯扫描图片型 PDF 自动回退高清页面图文封装为标准 EPUB 3 */
export async function convertPdfBufferToEpub3(
  meta: EpubBookMeta,
  pdfBytes: Uint8Array | Buffer,
  options?: { pdfFilePath?: string; maxScannedPages?: number }
): Promise<Buffer> {
  const pdfjsLib: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdfjsRoot = path.resolve(process.cwd(), "node_modules", "pdfjs-dist");
  const cMapUrl = path.join(pdfjsRoot, "cmaps") + path.sep;
  const standardFontDataUrl = path.join(pdfjsRoot, "standard_fonts") + path.sep;

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(pdfBytes),
    cMapUrl,
    cMapPacked: true,
    standardFontDataUrl,
    useSystemFonts: false,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0,
  });

  const doc = await loadingTask.promise;
  const numPages = Math.max(1, Number(doc.numPages) || 1);
  const pageTexts: string[] = [];
  let totalChars = 0;

  try {
    const maxTextPages = Math.min(numPages, 600);
    for (let p = 1; p <= maxTextPages; p += 1) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const lines: string[] = [];
      let currentLine = "";
      let lastY: number | null = null;
      for (const item of tc.items || []) {
        const str = typeof item?.str === "string" ? item.str : "";
        if (!str) continue;
        const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 5) {
          if (currentLine.trim()) lines.push(currentLine.trim());
          currentLine = str;
        } else {
          currentLine += (currentLine && !currentLine.endsWith(" ") && !str.startsWith(" ") ? " " : "") + str;
        }
        if (item.hasEOL) {
          if (currentLine.trim()) lines.push(currentLine.trim());
          currentLine = "";
          lastY = null;
        } else {
          lastY = y;
        }
      }
      if (currentLine.trim()) lines.push(currentLine.trim());
      const cleaned = lines.join("\n").replace(/\u0000/g, "").trim();
      pageTexts.push(cleaned);
      totalChars += cleaned.replace(/\s+/g, "").length;
      try { page.cleanup?.(); } catch {}
    }
  } finally {
    try { await doc.destroy(); } catch {}
  }

  const avgCharsPerPage = totalChars / Math.max(1, pageTexts.length);
  const lang = detectLanguage(meta, pageTexts.slice(0, 5).join(" "));
  const chapters: EpubChapterInput[] = [];

  if (avgCharsPerPage >= 35) {
    // 含真实文字层 PDF -> 合并为流式 EPUB 3 精排章节（每 12 页或遇到章节标题自动切分）
    const headingRe = /^(第[一二三四五六七八九十百千万零\d]+[章节回卷篇部]|Chapter\s+\d+|Part\s+\d+|الفصل\s+|الباب\s+)/i;
    let chunkTitle = lang === "ar" ? "القسم ١" : lang === "en" ? "Section 1" : "第 1 部分";
    let chunkParas: string[] = [];
    let chunkPages = 0;

    const flush = () => {
      const content = chunkParas.join("\n\n").trim();
      if (content) {
        chapters.push({ title: chunkTitle, content });
      }
      chunkParas = [];
      chunkPages = 0;
    };

    for (let i = 0; i < pageTexts.length; i += 1) {
      const txt = pageTexts[i];
      if (!txt) continue;
      const firstLine = txt.split("\n")[0]?.trim() || "";
      const isHeading = firstLine.length > 0 && firstLine.length <= 48 && headingRe.test(firstLine);
      if ((isHeading && chunkPages >= 2) || chunkPages >= 12) {
        flush();
        chunkTitle = isHeading
          ? firstLine
          : lang === "ar"
            ? `الصفحات ${i + 1}–${Math.min(pageTexts.length, i + 12)}`
            : lang === "en"
              ? `Pages ${i + 1}–${Math.min(pageTexts.length, i + 12)}`
              : `第 ${i + 1}–${Math.min(pageTexts.length, i + 12)} 页`;
      } else if (chapters.length === 0 && chunkPages === 0 && isHeading) {
        chunkTitle = firstLine;
      }
      chunkParas.push(txt);
      chunkPages += 1;
    }
    flush();
  } else {
    // 纯扫描图片型 PDF -> 借助服务端高清页面渲染器封装为标准图文分页 EPUB 3（本地与远端 PDF 均支持）
    let renderPdfPath = options?.pdfFilePath && fs.existsSync(options.pdfFilePath) ? options.pdfFilePath : "";
    let tempPdfPath = "";
    if (!renderPdfPath) {
      fs.mkdirSync(EPUB_CACHE_DIR, { recursive: true });
      const tmpHash = createHash("sha256").update(`${meta.id}:${Date.now()}`).digest("hex").slice(0, 20);
      tempPdfPath = path.resolve(EPUB_CACHE_DIR, `tmp_scan_${tmpHash}.pdf`);
      if (tempPdfPath.startsWith(EPUB_CACHE_DIR + path.sep)) {
        fs.writeFileSync(tempPdfPath, Buffer.isBuffer(pdfBytes) ? pdfBytes : Buffer.from(pdfBytes));
        renderPdfPath = tempPdfPath;
      }
    }
    try {
      const maxPages = Math.min(numPages, options?.maxScannedPages || 80);
      for (let p = 1; p <= maxPages; p += 1) {
        try {
          if (!renderPdfPath) break;
          const rendered = await renderServerPdfPageImage(renderPdfPath, p, { maxEdge: 1400 });
          if (rendered?.buffer && rendered.buffer.byteLength > 200) {
            chapters.push({
              title: lang === "ar" ? `صفحة ${p}` : lang === "en" ? `Page ${p}` : `第 ${p} 页`,
              imageBytes: new Uint8Array(rendered.buffer),
              imageMime: rendered.mimeType === "image/png" ? "image/png" : "image/jpeg",
            });
          }
        } catch {
          // skip unreadable scanned page
        }
      }
    } finally {
      if (tempPdfPath && fs.existsSync(tempPdfPath)) {
        try { fs.unlinkSync(tempPdfPath); } catch {}
      }
    }
  }

  // 若扫描版无本地路径可渲染但有少量提取文字，至少保留文字兜底避免空书
  if (chapters.length === 0) {
    const fallbackText = pageTexts.filter(Boolean).join("\n\n").trim() || meta.description || meta.title;
    chapters.push({
      title: meta.title || "Untitled",
      content: fallbackText,
    });
  }

  const epubU8 = buildEpub3Buffer(meta, chapters);
  return writeCachedEpub(meta.id, epubU8);
}

export function ensureBookEpubFromChapters(
  meta: EpubBookMeta,
  chapters: Array<{ id?: string; title?: string; content?: string }>
): Buffer {
  const cached = readCachedEpub(meta.id);
  if (cached) return cached;
  const cleanChapters: EpubChapterInput[] = (chapters || [])
    .filter((c) => (c.content || "").trim().length > 0)
    .map((c, idx) => ({
      id: c.id,
      title: (c.title || `第 ${idx + 1} 章`).trim(),
      content: String(c.content || ""),
    }));
  const epubU8 = buildEpub3Buffer(meta, cleanChapters);
  return writeCachedEpub(meta.id, epubU8);
}
