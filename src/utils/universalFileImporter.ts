import type { Book, Chapter } from '../types/index.ts';
import { sanitizeImportedChapterTitle } from './bookTextCleaner.ts';

export type InstantImportKind = 'pdf' | 'epub' | 'ebook_text';

export interface InstantImportResult {
  kind: InstantImportKind;
  book: Book;
  blobUrl?: string;
  detectedLanguage: 'zh' | 'en' | 'ar';
  fileExt: string;
  formatLabel: string;
  mimeType: string;
  chapters: Chapter[];
  uploadBase64Promise: Promise<string>;
}

interface ZipEntryMeta {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'rst', 'adoc', 'org', 'log', 'csv', 'tsv',
  'json', 'jsonl', 'yaml', 'yml', 'toml', 'ini', 'conf', 'cfg', 'properties',
  'xml', 'svg', 'html', 'htm', 'xhtml', 'fb2', 'rtf', 'tex', 'srt', 'vtt',
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rb', 'php', 'go', 'rs',
  'java', 'kt', 'kts', 'swift', 'c', 'cc', 'cpp', 'cxx', 'h', 'hpp', 'cs',
  'sql', 'sh', 'bash', 'zsh', 'ps1', 'bat', 'cmd', 'css', 'scss', 'less',
  'vue', 'svelte', 'astro', 'dockerfile', 'makefile', 'gradle', 'plist',
]);

const CODE_EXTENSIONS = new Set([
  'json', 'jsonl', 'yaml', 'yml', 'toml', 'ini', 'conf', 'cfg', 'properties', 'xml',
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rb', 'php', 'go', 'rs',
  'java', 'kt', 'kts', 'swift', 'c', 'cc', 'cpp', 'cxx', 'h', 'hpp', 'cs',
  'sql', 'sh', 'bash', 'zsh', 'ps1', 'bat', 'cmd', 'css', 'scss', 'less',
  'vue', 'svelte', 'astro', 'dockerfile', 'makefile', 'gradle', 'plist',
]);

export function detectLanguageFromText(sample: string): 'zh' | 'en' | 'ar' {
  const s = sample.slice(0, 8000);
  const arCount = (s.match(/[\u0600-\u06FF]/g) || []).length;
  const zhCount = (s.match(/[\u4E00-\u9FFF]/g) || []).length;
  if (arCount >= 24 && arCount >= zhCount) return 'ar';
  if (zhCount >= 16) return 'zh';
  return 'en';
}

function getExtension(filename: string): string {
  const base = filename.split('/').pop() || filename;
  const idx = base.lastIndexOf('.');
  if (idx <= 0) return '';
  return base.slice(idx + 1).toLowerCase();
}

function cleanDisplayTitle(filename: string): string {
  const base = (filename.split('/').pop() || filename).trim();
  const stripped = base.replace(/\.[a-z0-9]{1,12}$/i, '').replace(/[_]+/g, ' ').trim();
  return sanitizeImportedChapterTitle(stripped || base || '未命名文档', base || '未命名文档').slice(0, 140);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function decodeTextSmart(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Fallback for GBK / GB18030 / Windows-1252 Chinese or Latin text files
    for (const enc of ['gb18030', 'gbk', 'windows-1252']) {
      try {
        return new TextDecoder(enc).decode(bytes);
      } catch {
        // continue
      }
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
}

// ---------------------------------------------------------------------------
// Zero-Dependency Browser ZIP Reader (supports Store + Deflate-Raw via Web Streams)
// ---------------------------------------------------------------------------
function readZipDirectory(bytes: Uint8Array): ZipEntryMeta[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Find End of Central Directory (0x06054b50) scanning from end (up to 65KB comment)
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return [];

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const entries: ZipEntryMeta[] = [];

  let cursor = cdOffset;
  for (let i = 0; i < totalEntries && cursor + 46 <= bytes.length; i++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const nameStart = cursor + 46;
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLen));
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    cursor = nameStart + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function extractZipEntryBytes(bytes: Uint8Array, entry: ZipEntryMeta): Promise<Uint8Array | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const off = entry.localHeaderOffset;
  if (off + 30 > bytes.length || view.getUint32(off, true) !== 0x04034b50) return null;
  const nameLen = view.getUint16(off + 26, true);
  const extraLen = view.getUint16(off + 28, true);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = Math.min(bytes.length, dataStart + entry.compressedSize);
  const payload = bytes.subarray(dataStart, dataEnd);

  if (entry.method === 0) {
    return payload;
  }
  if (entry.method === 8 && typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      void writer.write(new Uint8Array(payload));
      void writer.close();
      const outBuf = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(outBuf);
    } catch {
      return null;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Format-Specific Clean Extractors (DOCX / ODT / HTML / FB2 / RTF / CSV / Code / Binary)
// ---------------------------------------------------------------------------
function extractDocxChapters(xmlString: string, fallbackTitle: string): Chapter[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'application/xml');
  const paragraphs = Array.from(doc.getElementsByTagNameNS('*', 'p'));
  const lines: string[] = [];

  for (const p of paragraphs) {
    const pStyle = p.getElementsByTagNameNS('*', 'pStyle')[0]?.getAttribute('w:val') || '';
    const texts: string[] = [];
    const runs = Array.from(p.getElementsByTagNameNS('*', 't'));
    for (const t of runs) {
      if (t.textContent) texts.push(t.textContent);
    }
    const line = texts.join('').replace(/\s+/g, ' ').trim();
    if (!line) continue;

    if (/^(Heading|Title|Subtitle|标题)/i.test(pStyle)) {
      lines.push(`## ${line}`);
    } else if (p.getElementsByTagNameNS('*', 'numPr').length > 0) {
      lines.push(`- ${line}`);
    } else {
      lines.push(line);
    }
  }

  return splitLinesIntoChapters(lines.join('\n\n'), fallbackTitle);
}

function extractOdtChapters(xmlString: string, fallbackTitle: string): Chapter[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'application/xml');
  const nodes = Array.from(doc.querySelectorAll('*'));
  const lines: string[] = [];

  for (const node of nodes) {
    const local = node.localName;
    if (local === 'h') {
      const txt = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt) lines.push(`## ${txt}`);
    } else if (local === 'p') {
      const txt = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt) lines.push(txt);
    }
  }
  return splitLinesIntoChapters(lines.join('\n\n'), fallbackTitle);
}

function extractHtmlChapters(htmlString: string, fallbackTitle: string): { title: string; chapters: Chapter[] } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlString, 'text/html');
  doc.querySelectorAll('script, style, noscript, svg, template').forEach((el) => el.remove());

  const docTitle = doc.title?.trim() || doc.querySelector('h1')?.textContent?.trim() || fallbackTitle;
  const blocks: string[] = [];
  const root = doc.body || doc.documentElement;

  const walk = (el: Element) => {
    const tag = el.tagName.toLowerCase();
    if (['h1', 'h2', 'h3', 'h4'].includes(tag)) {
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (t) blocks.push(`## ${t}`);
      return;
    }
    if (tag === 'pre') {
      const code = (el.textContent || '').trimEnd();
      if (code) blocks.push(`\`\`\`\n${code}\n\`\`\``);
      return;
    }
    if (tag === 'blockquote') {
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (t) blocks.push(`> ${t}`);
      return;
    }
    if (tag === 'li') {
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (t) blocks.push(`- ${t}`);
      return;
    }
    if (['p', 'figcaption'].includes(tag)) {
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (t) blocks.push(t);
      return;
    }
    if (tag === 'tr') {
      const cells = Array.from(el.querySelectorAll('th, td'))
        .map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      if (cells.length) blocks.push(cells.join('  |  '));
      return;
    }
    if (el.children.length === 0) {
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (t && t.length > 2) blocks.push(t);
      return;
    }
    Array.from(el.children).forEach(walk);
  };

  if (root) Array.from(root.children).forEach(walk);
  const rawJoined = blocks.join('\n\n') || (doc.body?.textContent || '').trim();
  return {
    title: cleanDisplayTitle(docTitle),
    chapters: splitLinesIntoChapters(rawJoined, docTitle),
  };
}

function extractFb2Chapters(xmlString: string, fallbackTitle: string): { title: string; author: string; chapters: Chapter[] } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'application/xml');
  const bookTitle = doc.querySelector('book-title')?.textContent?.trim() || fallbackTitle;
  const firstName = doc.querySelector('author > first-name')?.textContent?.trim() || '';
  const lastName = doc.querySelector('author > last-name')?.textContent?.trim() || '';
  const author = [firstName, lastName].filter(Boolean).join(' ') || 'FB2 导入';

  const sections = Array.from(doc.querySelectorAll('body > section'));
  const chapters: Chapter[] = [];
  sections.forEach((sec, idx) => {
    const titleEl = sec.querySelector(':scope > title');
    const chTitle = (titleEl?.textContent || '').replace(/\s+/g, ' ').trim() || `第 ${idx + 1} 章`;
    const paras = Array.from(sec.querySelectorAll('p, subtitle, cite'))
      .map((el) => {
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!txt) return '';
        return el.localName === 'subtitle' ? `## ${txt}` : txt;
      })
      .filter(Boolean);
    if (paras.length > 0) {
      chapters.push({ id: `ch_${chapters.length + 1}`, title: chTitle, content: paras.join('\n\n') });
    }
  });

  if (chapters.length === 0) {
    const allP = Array.from(doc.querySelectorAll('p'))
      .map((p) => (p.textContent || '').trim())
      .filter(Boolean);
    return { title: bookTitle, author, chapters: splitLinesIntoChapters(allP.join('\n\n'), bookTitle) };
  }
  return { title: bookTitle, author, chapters };
}

function extractRtfText(rtf: string): string {
  // Strip header font/color/stylesheet groups while preserving Unicode \uN and paragraphs
  let clean = rtf
    .replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object|\*\\[^}]+)[\s\S]*?\}/g, '')
    .replace(/\\par\b\s?/g, '\n\n')
    .replace(/\\line\b\s?/g, '\n')
    .replace(/\\tab\b\s?/g, '  ')
    .replace(/\\u(-?\d+)\??/g, (_m, code) => {
      const n = Number(code);
      const cp = n < 0 ? 65536 + n : n;
      return Number.isFinite(cp) ? String.fromCharCode(cp) : '';
    })
    .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex) => {
      try {
        return decodeURIComponent(`%${hex}`);
      } catch {
        return '';
      }
    })
    .replace(/\\[a-zA-Z]+-?\d*\s?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clean;
}

function formatCsvAsChapters(csvText: string, delimiter: ',' | '\t', title: string): Chapter[] {
  const lines = csvText.replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [{ id: 'ch_1', title, content: '空表格文件' }];

  const splitRow = (line: string) => {
    if (delimiter === '\t') return line.split('\t').map((c) => c.trim());
    const cells: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  };

  const header = splitRow(lines[0]);
  const rows = lines.slice(1);
  const chapters: Chapter[] = [];
  const chunkSize = 40;

  for (let start = 0; start < Math.max(1, rows.length); start += chunkSize) {
    const slice = rows.slice(start, start + chunkSize);
    const formatted = slice.map((r, idx) => {
      const cols = splitRow(r);
      const pairs = header
        .map((h, ci) => `${h || `列${ci + 1}`}: ${cols[ci] ?? ''}`)
        .join('  ·  ');
      return `- #${start + idx + 1}  ${pairs}`;
    });
    const partNo = Math.floor(start / chunkSize) + 1;
    chapters.push({
      id: `ch_${partNo}`,
      title: rows.length > chunkSize ? `数据记录 ${start + 1}–${start + slice.length}` : title,
      content: [
        `## 字段表头（共 ${rows.length} 条记录）`,
        header.join('  |  '),
        '## 记录明细',
        ...formatted,
      ].join('\n\n'),
    });
  }
  return chapters;
}

function formatCodeOrConfigAsChapters(rawText: string, ext: string, title: string): Chapter[] {
  let formatted = rawText.replace(/\r\n/g, '\n').trim();
  if (ext === 'json') {
    try {
      formatted = JSON.stringify(JSON.parse(formatted), null, 2);
    } catch {
      // Keep raw JSONL/malformed JSON
    }
  }
  const lines = formatted.split('\n');
  const linesPerChapter = 140;
  const chapters: Chapter[] = [];
  for (let i = 0; i < lines.length; i += linesPerChapter) {
    const chunkLines = lines.slice(i, i + linesPerChapter);
    const chIdx = chapters.length + 1;
    chapters.push({
      id: `ch_${chIdx}`,
      title: lines.length > linesPerChapter ? `${title} · 第 ${chIdx} 段（L${i + 1}–${i + chunkLines.length}）` : title,
      content: `\`\`\`${ext || 'txt'}\n${chunkLines.join('\n')}\n\`\`\``,
    });
  }
  return chapters.length > 0 ? chapters : [{ id: 'ch_1', title, content: '空文件' }];
}

function splitLinesIntoChapters(rawContent: string, fallbackTitle: string): Chapter[] {
  const normalized = rawContent.replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim();
  if (!normalized) {
    return [{ id: 'ch_1', title: fallbackTitle, content: '文档内容为空。' }];
  }

  // Split by Markdown H1/H2 or explicit Chapter headings
  const sections = normalized.split(/\n(?=#{1,2}\s+|第\s*[一二三四五六七八九十百千万0-9]+\s*[章节回篇]\b|Chapter\s+\d+\b)/i).filter((s) => s.trim().length > 0);
  const chapters: Chapter[] = [];

  if (sections.length >= 2) {
    for (const sec of sections.slice(0, 240)) {
      const secLines = sec.trim().split('\n');
      const headingRaw = secLines[0].replace(/^#{1,3}\s+/, '').trim();
      const chTitle = sanitizeImportedChapterTitle(headingRaw, `第 ${chapters.length + 1} 节`).slice(0, 120);
      const body = secLines.slice(1).join('\n').trim() || headingRaw;
      if (body.length > 3600) {
        // Sub-split very long chapters cleanly
        const subChunks = splitLargeTextCleanly(body, 2800);
        subChunks.forEach((sub, si) => {
          chapters.push({
            id: `ch_${chapters.length + 1}`,
            title: subChunks.length > 1 ? `${chTitle} (${si + 1})` : chTitle,
            content: sub,
          });
        });
      } else {
        chapters.push({ id: `ch_${chapters.length + 1}`, title: chTitle, content: body });
      }
    }
  } else {
    const chunks = splitLargeTextCleanly(normalized, 2800);
    chunks.forEach((chunk, idx) => {
      chapters.push({
        id: `ch_${idx + 1}`,
        title: chunks.length === 1 ? fallbackTitle : `第 ${idx + 1} 节`,
        content: chunk,
      });
    });
  }

  return chapters.length > 0 ? chapters : [{ id: 'ch_1', title: fallbackTitle, content: normalized }];
}

function splitLargeTextCleanly(text: string, maxChars = 2800): string[] {
  const blocks = text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  const units = blocks.length >= 2 ? blocks : text.split('\n').map((b) => b.trim()).filter(Boolean);
  const out: string[] = [];
  let buf = '';
  for (const u of units) {
    if (buf.length > 0 && buf.length + u.length > maxChars) {
      out.push(buf.trim());
      buf = u;
    } else {
      buf = buf ? `${buf}\n\n${u}` : u;
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

function inspectBinarySignature(bytes: Uint8Array, ext: string): string {
  if (bytes.length >= 4) {
    if (bytes[0] === 0x4d && bytes[1] === 0x5a) return 'Windows 可执行程序 / 动态库 (PE / MZ)';
    if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return 'Linux 可执行程序 / ELF 二进制';
    if (
      (bytes[0] === 0xcf && bytes[1] === 0xfa && bytes[2] === 0xed && bytes[3] === 0xfe) ||
      (bytes[0] === 0xfe && bytes[1] === 0xed && bytes[2] === 0xfa && bytes[3] === 0xcf) ||
      (bytes[0] === 0xca && bytes[1] === 0xfe && bytes[2] === 0xba && bytes[3] === 0xbe)
    ) {
      return 'macOS Mach-O / Universal Binary';
    }
    if (bytes[0] === 0x00 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d) return 'WebAssembly 模块 (.wasm)';
    if (bytes[0] === 0x64 && bytes[1] === 0x65 && bytes[2] === 0x78 && bytes[3] === 0x0a) return 'Android Dalvik 字节码 (.dex)';
    if (bytes[0] === 0x53 && bytes[1] === 0x51 && bytes[2] === 0x4c && bytes[3] === 0x69) return 'SQLite 数据库文件';
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) return 'GZIP 压缩归档 (.gz)';
    if (bytes[0] === 0x37 && bytes[1] === 0x7a && bytes[2] === 0xbc && bytes[3] === 0xaf) return '7-Zip 压缩归档 (.7z)';
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return 'Microsoft 复合文档 (.doc / .xls / .msi)';
  }
  return ext ? `${ext.toUpperCase()} 二进制 / 软件包文件` : '通用二进制文件';
}

function extractReadableStringsFromBinary(bytes: Uint8Array, limitChars = 24000): string[] {
  const sample = bytes.subarray(0, Math.min(bytes.length, 4 * 1024 * 1024));
  const out: string[] = [];
  let total = 0;
  let current = '';

  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if ((b >= 32 && b <= 126) || b === 9) {
      current += String.fromCharCode(b);
    } else {
      if (current.length >= 6 && /[A-Za-z0-9\u4E00-\u9FFF]/.test(current)) {
        const cleaned = current.trim();
        if (cleaned.length >= 6 && !out.includes(cleaned)) {
          out.push(cleaned);
          total += cleaned.length;
          if (total >= limitChars) break;
        }
      }
      current = '';
    }
  }
  if (current.length >= 6 && total < limitChars) {
    out.push(current.trim());
  }
  return out;
}

// ---------------------------------------------------------------------------
// Public Universal Instant Importer
// ---------------------------------------------------------------------------
export async function parseFileForInstantLibrary(file: File): Promise<InstantImportResult> {
  const rawName = file.name || '未命名文件';
  const ext = getExtension(rawName);
  const title = cleanDisplayTitle(rawName);
  const bytes = new Uint8Array(await file.arrayBuffer());

  const uploadBase64Promise = new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.readAsDataURL(file);
  });

  const isPdfHeader =
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46;

  // 1. PDF -> Immediate Blob URL launch (zero blocking!)
  if (ext === 'pdf' || file.type === 'application/pdf' || isPdfHeader) {
    const blobUrl = URL.createObjectURL(file);
    const detectedLanguage = detectLanguageFromText(title);
    const tempBook: Book = {
      id: `local_instant_${Date.now().toString(36)}`,
      title,
      author: '本地导入 · PDF 原版',
      category: detectedLanguage === 'ar' ? 'islamic_studies' : 'literature',
      language: detectedLanguage,
      year: new Date().getFullYear().toString(),
      source: 'Open Access',
      externalReadUrl: blobUrl,
      formatType: 'pdf',
      textAvailability: 'full_text',
      description: `本地导入 PDF（${formatBytes(file.size)}），秒开原版高清逐页阅读并支持 ONE AI 讲解、翻译与查词。`,
      readProgress: 0,
      chapters: [],
    };
    return {
      kind: 'pdf',
      book: tempBook,
      blobUrl,
      detectedLanguage,
      fileExt: 'pdf',
      formatLabel: 'PDF',
      mimeType: 'application/pdf',
      chapters: [],
      uploadBase64Promise,
    };
  }

  const isZipHeader =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;

  // 2. ZIP-container formats: EPUB / DOCX / ODT / APK / JAR / ZIP software packages
  if (isZipHeader || ext === 'epub' || ext === 'docx' || ext === 'odt' || ext === 'zip' || ext === 'apk' || ext === 'jar') {
    const entries = isZipHeader ? readZipDirectory(bytes) : [];
    const hasEpubStructure =
      ext === 'epub' ||
      file.type === 'application/epub+zip' ||
      entries.some((e) => e.name === 'META-INF/container.xml' || e.name === 'mimetype');

    if (hasEpubStructure && ext !== 'docx' && ext !== 'apk' && ext !== 'jar') {
      const blobUrl = URL.createObjectURL(file);
      const detectedLanguage = detectLanguageFromText(title);
      const tempBook: Book = {
        id: `local_epub_${Date.now().toString(36)}`,
        title,
        author: '本地导入 · EPUB 电子书',
        category: detectedLanguage === 'ar' ? 'islamic_studies' : 'literature',
        language: detectedLanguage,
        year: new Date().getFullYear().toString(),
        source: 'Open Access',
        externalReadUrl: blobUrl,
        epubUrl: blobUrl,
        formatType: 'epub',
        textAvailability: 'full_text',
        description: `本地导入 EPUB（${formatBytes(file.size)}），支持目录跳转、批注笔记与 ONE AI 伴读翻译。`,
        readProgress: 0,
        chapters: [],
      };
      return {
        kind: 'epub',
        book: tempBook,
        blobUrl,
        detectedLanguage,
        fileExt: 'epub',
        formatLabel: 'EPUB',
        mimeType: 'application/epub+zip',
        chapters: [],
        uploadBase64Promise,
      };
    }

    // DOCX
    const docxEntry = entries.find((e) => e.name === 'word/document.xml');
    if (docxEntry) {
      const xmlBytes = await extractZipEntryBytes(bytes, docxEntry);
      const coreEntry = entries.find((e) => e.name === 'docProps/core.xml');
      let docTitle = title;
      let docAuthor = '本地导入 · Word 文档';
      if (coreEntry) {
        const coreBytes = await extractZipEntryBytes(bytes, coreEntry);
        if (coreBytes) {
          const coreXml = new TextDecoder('utf-8', { fatal: false }).decode(coreBytes);
          const coreDoc = new DOMParser().parseFromString(coreXml, 'application/xml');
          const t = coreDoc.querySelector('title')?.textContent?.trim();
          const a = coreDoc.querySelector('creator')?.textContent?.trim();
          if (t) docTitle = t;
          if (a) docAuthor = a;
        }
      }
      const chapters = xmlBytes
        ? extractDocxChapters(new TextDecoder('utf-8', { fatal: false }).decode(xmlBytes), docTitle)
        : [{ id: 'ch_1', title: docTitle, content: '未能解压 DOCX 正文，请检查文件完整性。' }];
      const sample = chapters.slice(0, 2).map((c) => c.content).join('\n');
      const detectedLanguage = detectLanguageFromText(`${docTitle}\n${sample}`);
      const book: Book = {
        id: `local_docx_${Date.now().toString(36)}`,
        title: docTitle,
        author: docAuthor,
        category: detectedLanguage === 'ar' ? 'islamic_studies' : 'literature',
        language: detectedLanguage,
        year: new Date().getFullYear().toString(),
        source: 'Open Access',
        formatType: 'text',
        textAvailability: 'full_text',
        description: `Word 文档整本精排（共 ${chapters.length} 节 · ${formatBytes(file.size)}），支持 ONE AI 精讲、总结与多语翻译。`,
        readProgress: 0,
        chapters,
      };
      return {
        kind: 'ebook_text',
        book,
        detectedLanguage,
        fileExt: 'docx',
        formatLabel: 'DOCX',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        chapters,
        uploadBase64Promise,
      };
    }

    // ODT
    const odtEntry = entries.find((e) => e.name === 'content.xml');
    if (odtEntry && ext === 'odt') {
      const xmlBytes = await extractZipEntryBytes(bytes, odtEntry);
      const chapters = xmlBytes
        ? extractOdtChapters(new TextDecoder('utf-8', { fatal: false }).decode(xmlBytes), title)
        : [{ id: 'ch_1', title, content: '未能解压 ODT 正文。' }];
      const detectedLanguage = detectLanguageFromText(chapters[0]?.content || title);
      const book: Book = {
        id: `local_odt_${Date.now().toString(36)}`,
        title,
        author: '本地导入 · ODT 文档',
        category: 'literature',
        language: detectedLanguage,
        year: new Date().getFullYear().toString(),
        source: 'Open Access',
        formatType: 'text',
        textAvailability: 'full_text',
        description: `开放文档整本精排（共 ${chapters.length} 节），支持 ONE AI 智能伴读。`,
        readProgress: 0,
        chapters,
      };
      return {
        kind: 'ebook_text',
        book,
        detectedLanguage,
        fileExt: 'odt',
        formatLabel: 'ODT',
        mimeType: 'application/vnd.oasis.opendocument.text',
        chapters,
        uploadBase64Promise,
      };
    }

    // General ZIP / APK / JAR / Software Archive
    const fileEntries = entries.filter((e) => !e.name.endsWith('/'));
    const treeLines = fileEntries.slice(0, 120).map(
      (e) => `- ${e.name}  (${formatBytes(e.uncompressedSize)})`
    );
    const chapters: Chapter[] = [
      {
        id: 'ch_overview',
        title: '软件包概览与文件目录',
        content: [
          `## 基本档案信息`,
          `- 文件名称：${rawName}`,
          `- 文件体积：${formatBytes(file.size)}`,
          `- 归档条目：共 ${fileEntries.length} 个文件`,
          `## 内部文件清单${fileEntries.length > 120 ? '（前 120 项）' : ''}`,
          ...treeLines,
        ].join('\n\n'),
      },
    ];

    const priorityRe = /(readme|changelog|license|package\.json|cargo\.toml|pyproject\.toml|go\.mod|manifest\.json|androidmanifest|info\.plist|index\.(ts|tsx|js|html|py))/i;
    const readableEntries = fileEntries
      .filter((e) => {
        const subExt = getExtension(e.name);
        return (
          e.uncompressedSize > 0 &&
          e.uncompressedSize <= 220 * 1024 &&
          (TEXT_EXTENSIONS.has(subExt) || priorityRe.test(e.name))
        );
      })
      .sort((a, b) => Number(priorityRe.test(b.name)) - Number(priorityRe.test(a.name)))
      .slice(0, 12);

    for (const entry of readableEntries) {
      const extracted = await extractZipEntryBytes(bytes, entry);
      if (!extracted) continue;
      const decoded = decodeTextSmart(extracted).trim();
      if (!decoded || decoded.includes('\u0000')) continue;
      const subExt = getExtension(entry.name);
      const formatted =
        CODE_EXTENSIONS.has(subExt) || entry.name.endsWith('.json')
          ? `\`\`\`${subExt || 'txt'}\n${decoded.slice(0, 8000)}\n\`\`\``
          : decoded.slice(0, 8000);
      chapters.push({
        id: `ch_pkg_${chapters.length + 1}`,
        title: entry.name.split('/').slice(-2).join('/'),
        content: formatted,
      });
    }

    const detectedLanguage = detectLanguageFromText(`${title}\n${chapters.map((c) => c.content).join('\n')}`);
    const book: Book = {
      id: `local_pkg_${Date.now().toString(36)}`,
      title,
      author: `软件包解析 · ${(ext || 'ARCHIVE').toUpperCase()}`,
      category: 'computer_science',
      language: detectedLanguage,
      year: new Date().getFullYear().toString(),
      source: 'Open Access',
      formatType: 'text',
      textAvailability: 'full_text',
      description: `已瞬时解析归档/软件包（共 ${fileEntries.length} 个内部文件，已提取 ${chapters.length} 个可读章节），可直接启用 ONE AI 分析架构与源码。`,
      readProgress: 0,
      chapters,
    };
    return {
      kind: 'ebook_text',
      book,
      detectedLanguage,
      fileExt: ext || 'zip',
      formatLabel: (ext || 'ZIP').toUpperCase(),
      mimeType: file.type || 'application/zip',
      chapters,
      uploadBase64Promise,
    };
  }

  // 3. Check whether file is readable text / markup / code / structured data vs binary executable
  const probe = bytes.subarray(0, Math.min(bytes.length, 8192));
  let zeroCount = 0;
  let ctrlCount = 0;
  for (let i = 0; i < probe.length; i++) {
    const b = probe[i];
    if (b === 0) zeroCount++;
    else if (b < 32 && b !== 9 && b !== 10 && b !== 13) ctrlCount++;
  }
  const hasUtf16Bom =
    (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) ||
    (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff);
  const looksBinary =
    !hasUtf16Bom &&
    !TEXT_EXTENSIONS.has(ext) &&
    (zeroCount > 4 || ctrlCount / Math.max(1, probe.length) > 0.08);

  if (looksBinary) {
    const sig = inspectBinarySignature(bytes, ext);
    const strings = extractReadableStringsFromBinary(bytes, 18000);
    const chapters: Chapter[] = [
      {
        id: 'ch_bin_meta',
        title: '文件档案与结构识别',
        content: [
          `## 软件 / 二进制文件概况`,
          `- 文件名称：${rawName}`,
          `- 检测类型：${sig}`,
          `- 文件大小：${formatBytes(file.size)}`,
          `- MIME 类型：${file.type || 'application/octet-stream'}`,
          `## 可读文本与内部标识摘要`,
          strings.length > 0
            ? `已从二进制镜像中提取 ${strings.length} 条可读字符串、路径与符号标识（可直接点击右上角「ONE AI」让 AI 解读该软件/文件的用途与组成）：`
            : '该文件为纯加密或压缩二进制镜像，可切换至 ONE AI 询问相关文件格式信息。',
          ...strings.slice(0, 60).map((s) => `- ${s}`),
        ].join('\n\n'),
      },
    ];
    if (strings.length > 60) {
      const restChunks: string[] = [];
      for (let i = 60; i < strings.length; i += 80) {
        restChunks.push(strings.slice(i, i + 80).map((s) => `- ${s}`).join('\n'));
      }
      restChunks.forEach((c, idx) => {
        chapters.push({
          id: `ch_bin_str_${idx + 1}`,
          title: `提取符号片段 (${idx + 2})`,
          content: c,
        });
      });
    }
    const detectedLanguage = detectLanguageFromText(`${title}\n${chapters[0].content}`);
    const book: Book = {
      id: `local_bin_${Date.now().toString(36)}`,
      title,
      author: `本地导入 · ${sig}`,
      category: 'computer_science',
      language: detectedLanguage,
      year: new Date().getFullYear().toString(),
      source: 'Open Access',
      formatType: 'text',
      textAvailability: 'full_text',
      description: `已瞬时解析「${rawName}」（${sig}，${formatBytes(file.size)}），支持浏览结构清单与 ONE AI 分析解读。`,
      readProgress: 0,
      chapters,
    };
    return {
      kind: 'ebook_text',
      book,
      detectedLanguage,
      fileExt: ext || 'bin',
      formatLabel: (ext || 'BIN').toUpperCase(),
      mimeType: file.type || 'application/octet-stream',
      chapters,
      uploadBase64Promise,
    };
  }

  // 4. Text / HTML / FB2 / RTF / CSV / JSON / Code / Markdown
  const decoded = decodeTextSmart(bytes);
  let resolvedTitle = title;
  let resolvedAuthor = '本地导入';
  let chapters: Chapter[];

  if (ext === 'html' || ext === 'htm' || ext === 'xhtml' || /^\s*<!doctype\s+html|^\s*<html/i.test(decoded)) {
    const htmlParsed = extractHtmlChapters(decoded, title);
    resolvedTitle = htmlParsed.title;
    resolvedAuthor = '本地导入 · 网页文档';
    chapters = htmlParsed.chapters;
  } else if (ext === 'fb2' || /<FictionBook/i.test(decoded.slice(0, 600))) {
    const fb2Parsed = extractFb2Chapters(decoded, title);
    resolvedTitle = fb2Parsed.title;
    resolvedAuthor = fb2Parsed.author;
    chapters = fb2Parsed.chapters;
  } else if (ext === 'rtf' || decoded.trimStart().startsWith('{\\rtf')) {
    const rtfText = extractRtfText(decoded);
    resolvedAuthor = '本地导入 · RTF 文档';
    chapters = splitLinesIntoChapters(rtfText, title);
  } else if (ext === 'csv' || ext === 'tsv') {
    resolvedAuthor = `本地导入 · ${ext.toUpperCase()} 表格`;
    chapters = formatCsvAsChapters(decoded, ext === 'tsv' ? '\t' : ',', title);
  } else if (CODE_EXTENSIONS.has(ext)) {
    resolvedAuthor = `本地导入 · ${ext.toUpperCase()} 源码/配置`;
    chapters = formatCodeOrConfigAsChapters(decoded, ext, title);
  } else {
    resolvedAuthor = ext === 'md' || ext === 'markdown' ? '本地导入 · Markdown' : '本地导入 · 电子文档';
    chapters = splitLinesIntoChapters(decoded, title);
  }

  const sampleText = `${resolvedTitle}\n${chapters.slice(0, 2).map((c) => c.content).join('\n')}`;
  const detectedLanguage = detectLanguageFromText(sampleText);

  const book: Book = {
    id: `local_doc_${Date.now().toString(36)}`,
    title: resolvedTitle,
    author: resolvedAuthor,
    category: CODE_EXTENSIONS.has(ext)
      ? 'computer_science'
      : detectedLanguage === 'ar'
        ? 'islamic_studies'
        : 'literature',
    language: detectedLanguage,
    year: new Date().getFullYear().toString(),
    source: 'Open Access',
    formatType: 'text',
    textAvailability: 'full_text',
    description: `已瞬时整本精排「${resolvedTitle}」（共 ${chapters.length} 节 · ${formatBytes(file.size)}），支持整齐阅读排版、划词翻译与 ONE AI 伴读。`,
    readProgress: 0,
    chapters,
  };

  return {
    kind: 'ebook_text',
    book,
    detectedLanguage,
    fileExt: ext || 'txt',
    formatLabel: (ext || 'TXT').toUpperCase(),
    mimeType: file.type || 'text/plain',
    chapters,
    uploadBase64Promise,
  };
}
