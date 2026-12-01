/**
* ONE LIBRARY INTELLIGENCE · 服务端核心 ingest.ts
* 职责：格式探测 → 解析（EPUB/PDF/DOCX/MD/TXT/HTML）→ 章节识别 → 切分 →
* 写库（documents/chapters/chunks）→ FTS（触发器同步）→ 可选向量 → 状态机推进；
* sha256 去重；大文件由 lib_jobs 镜像进度（后台任务桥接见后续 routes/research）。
*
*
* - EPUB：自研薄层 fflate 解 ZIP + @xmldom/xmldom 解析 container/OPF/NCX/Nav，
* 按 spine 顺序抽 XHTML 纯文本；防 zip-slip（路径穿越）/解压炸弹（条目数+总解压量上限）/
* 超大文件（64MB，与 server/libraryEpubSecurity.ts 同口径）。
* - PDF：pdfjs-dist legacy build getTextContent 按页抽文本层；无文本层（扫描件）
* 返回空页标记 → 文档置 needs_ocr，交 ocr.ts 串行处理（不在本文件假装识别）。
* - DOCX：mammoth extractRawText（纯文本入库检索；HTML 视图需过净化，本文件只取文本）。
* - MD/TXT/HTML：轻量剥离（不引渲染链）；HTML 去 script/style 后抽文本。
*
*
* - fflate/@xmldom/xmldom/mammoth 未安装 → 对应格式解析抛 IngestError('PARSER_UNAVAILABLE')
* 并如实写进文档 error 字段，不静默产出空书。pdfjs-dist 已在 package.json，可直接用。
* - 嵌入不可用（embed.ts 返回 null）→ 跳过向量写入，文档仍 ready（FTS 可检索）。
* - 章节识别失败 → 整书单章「正文」，不编造章节。
*
* （package.json 现未装，动态导入）
* - fflate（MIT，EPUB 解 ZIP）
* - @xmldom/xmldom（MIT，OPF/NCX/Nav XML 解析）
* - mammoth（BSD-2-Clause，DOCX 文本抽取）
* 已有依赖直接用：pdfjs-dist ^6.5.438。
*
* 目标 800–1200 字符/块、重叠约 150 字符（tech-selection），
* 优先在段落/句末边界切；每块带 page（PDF）/char 偏移锚点，支撑引用回跳。
*/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { DatabaseSync} from 'node:sqlite';
import {
createLibJob,
findDocumentBySha256,
getDocument,
hasVector,
newLibId,
nowIso,
setDocumentStatus,
updateLibJob,
type DocFormat,
type LibDocument,
} from './db.ts';
import { embedTexts, vectorToBlob} from './embed.ts';
import { pdfjsAssetParams} from './pdfRender.ts';
import { convertWithMarkitdown} from './markitdownClient.ts';

/* ---------------- 常量与错误 ---------------- */

export const MAX_INGEST_BYTES = 64 * 1024 * 1024; // 与 libraryEpubSecurity 64MB 同口径
const MAX_ZIP_ENTRIES = 5000;
const MAX_ZIP_UNCOMPRESSED_BYTES = 256 * 1024 * 1024; // 解压炸弹上限（总解压量）
const MAX_PDF_PAGES = 2000;
const CHUNK_TARGET_CHARS = 1000;
const CHUNK_MAX_CHARS = 1200;
const CHUNK_OVERLAP_CHARS = 150;

export type IngestErrorCode =
| 'FILE_TOO_LARGE'
| 'UNSUPPORTED_FORMAT'
| 'PARSER_UNAVAILABLE'
| 'INVALID_ARCHIVE'
| 'ZIP_SLIP_BLOCKED'
| 'ZIP_BOMB_BLOCKED'
| 'EMPTY_CONTENT'
| 'PARSE_FAILED';

export class IngestError extends Error {
constructor(public readonly code: IngestErrorCode, message: string) {
super(message);
this.name = 'IngestError';
}
}

/* ---------------- 解析结果类型 ---------------- */

export interface ParsedChapter {
title: string;
text: string;
pageStart: number | null;
pageEnd: number | null;
}

export interface ParsedDocument {
title: string;
author: string;
chapters: ParsedChapter[];
/** PDF 无文本层的页码（1 起）；非空表示需要 OCR（交 ocr.ts） */
emptyPages: number[];
pageCount: number | null;
}

export interface ChunkDraft {
chapterIdx: number;
text: string;
page: number | null;
charStart: number;
charEnd: number;
}

export interface IngestInput {
userId: string;
/** 文件字节（二选一：buffer 或 filePath）；filePath 仅限服务端已落盘的上传文件 */
buffer?: Buffer;
filePath?: string;
fileName?: string;
fileRef?: string; // 存入 lib_documents.file_ref 的引用名（默认取 fileName）
title?: string; // 调用方给定的标题（优先于解析元数据）
author?: string;
source?: string; // 默认 'upload'
visibility?: 'private' | 'shared' | 'public';
/** 是否尝试向量嵌入（默认 true；模型不可用自动跳过） */
embed?: boolean;
onProgress?: (p: { stage: string; progress: number}) => void;
}

export interface IngestResult {
docId: string;
deduped: boolean;
status: LibDocument['status'];
chapterCount: number;
chunkCount: number;
needsOcrPages: number[];
vectorizedChunks: number;
}

/* ---------------- 格式探测 ---------------- */

const EXT_FORMAT: Record<string, DocFormat> = {
'.epub': 'epub',
'.pdf': 'pdf',
'.docx': 'docx',
'.md': 'md',
'.markdown': 'md',
'.txt': 'txt',
'.html': 'html',
'.htm': 'html',
// 2026-12-01 markitdown 兜底格式（原生解析器不覆盖，走 VPS one-markitdown 转 Markdown）
'.xlsx': 'xlsx',
'.xls': 'xls',
'.pptx': 'pptx',
'.csv': 'csv',
'.json': 'json',
'.xml': 'xml',
};

/**
* 格式探测：扩展名优先，魔数兜底（EPUB/DOCX 同为 ZIP PK 头，需再看内部条目区分，
* 故魔数只判 PDF/ZIP 两类，ZIP 子类由解析阶段按条目判定并在 detectZipKind 处理）。
*/
export function detectFormat(fileName: string, buffer?: Buffer): DocFormat {
const ext = path.extname(String(fileName || '')).toLowerCase();
if (EXT_FORMAT[ext]) return EXT_FORMAT[ext];
if (buffer && buffer.length >= 5) {
if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
if (buffer[0] === 0x50 && buffer[1] === 0x4b) return 'epub'; // ZIP：默认按 epub 试，解析时按条目纠正
}
return 'unknown';
}

export function sha256Hex(buffer: Buffer): string {
return crypto.createHash('sha256').update(buffer).digest('hex');
}

/* ---------------- 通用文本工具 ---------------- */

/** HTML/XHTML → 纯文本：去 script/style、块级标签换行、实体解码、空白规整。 */
export function htmlToText(html: string): string {
let s = String(html || '');
s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ');
s = s.replace(/<style[\s\S]*?<\/style>/gi, ' ');
s = s.replace(/<!--[\s\S]*?-->/g, ' ');
s = s.replace(/<\s*(br|hr)\s*\/?\s*>/gi, '\n');
s = s.replace(/<\/(p|div|section|article|h[1-6]|li|tr|blockquote|pre)\s*>/gi, '\n\n');
s = s.replace(/<[^>]+>/g, ' ');
s = decodeEntities(s);
return normalizeWhitespace(s);
}

function decodeEntities(s: string): string {
return s
.replace(/&nbsp;/gi, ' ')
.replace(/&amp;/gi, '&')
.replace(/&lt;/gi, '<')
.replace(/&gt;/gi, '>')
.replace(/&quot;/gi, '"')
.replace(/&#0?39;/gi, "'")
.replace(/&apos;/gi, "'")
.replace(/&#x([0-9a-fA-F]+);/g, (_, h) => safeCodePoint(parseInt(h, 16)))
.replace(/&#(\d+);/g, (_, d) => safeCodePoint(Number(d)));
}

function safeCodePoint(n: number): string {
try {
return Number.isFinite(n) && n > 0 && n <= 0x10ffff? String.fromCodePoint(n): '';
} catch {
return '';
}
}

export function normalizeWhitespace(s: string): string {
return String(s || '')
.replace(/\r\n?/g, '\n')
.replace(/[ \t\u00a0]+/g, ' ')
.replace(/\n{3,}/g, '\n\n')
.replace(/[]+\n/g, '\n')
.trim();
}

/* ---------------- 章节启发式 ---------------- */

const CHAPTER_HEADING_RE =
/^(第\s*[0-9一二三四五六七八九十百千零两]+\s*[章节回卷部篇集].{0,40}|chapter\s+\d+.{0,60}|part\s+\d+.{0,60}|prologue|epilogue|序章|序言|前言|后记|附录.{0,30})$/i;

/**
* 纯文本章节识别（标题启发式）：按行扫描，命中章节标题行则切新章；
* 无命中时整篇单章。EPUB/PDF 有结构信息时不走此路（结构优先）。
*/
export function chapterDetect(fullText: string): ParsedChapter[] {
const text = normalizeWhitespace(fullText);
if (!text) return [];
const lines = text.split('\n');
const chapters: ParsedChapter[] = [];
let curTitle = '正文';
let curLines: string[] = [];
const flush = () => {
const body = normalizeWhitespace(curLines.join('\n'));
if (body) chapters.push({ title: curTitle, text: body, pageStart: null, pageEnd: null});
curLines = [];
};
for (const line of lines) {
const t = line.trim();
if (t.length > 0 && t.length <= 80 && CHAPTER_HEADING_RE.test(t)) {
flush();
curTitle = t;
} else {
curLines.push(line);
}
}
flush();
return chapters.length > 0? chapters: [{ title: '正文', text, pageStart: null, pageEnd: null}];
}

/* ---------------- 切分 ---------------- */

/**
* 切分单章文本为 chunk 草稿：目标 ~1000 字、上限 1200、重叠 ~150，
* 优先在段落边界（\n\n）→句末（。！？.!?）→硬切。char 偏移相对整书拼接文本，
* 由调用方传入 baseOffset 累计（保证全书偏移单调，引用可回跳）。
*/
export function chunkText(
chapterText: string,
opts: { chapterIdx: number; baseOffset: number; pageOf?: (charPos: number) => number | null},
): ChunkDraft[] {
const text = String(chapterText || '');
const drafts: ChunkDraft[] = [];
if (!text.trim()) return drafts;

let start = 0;
while (start < text.length) {
let end = Math.min(text.length, start + CHUNK_TARGET_CHARS);
if (end < text.length) {
// 在 [start+600, start+1200] 窗口内找最近的自然边界
const windowEnd = Math.min(text.length, start + CHUNK_MAX_CHARS);
const slice = text.slice(start, windowEnd);
const paraIdx = slice.lastIndexOf('\n\n');
const sentIdx = Math.max(
slice.lastIndexOf('。'),
slice.lastIndexOf('！'),
slice.lastIndexOf('？'),
slice.lastIndexOf('. '),
slice.lastIndexOf('! '),
slice.lastIndexOf('? '),
);
if (paraIdx > 600) end = start + paraIdx + 2;
else if (sentIdx > 600) end = start + sentIdx + 1;
else end = windowEnd;
}
const piece = text.slice(start, end);
if (piece.trim()) {
drafts.push({
chapterIdx: opts.chapterIdx,
text: piece,
page: opts.pageOf? opts.pageOf(start): null,
charStart: opts.baseOffset + start,
charEnd: opts.baseOffset + end,
});
}
if (end >= text.length) break;
start = Math.max(end - CHUNK_OVERLAP_CHARS, start + 1);
}
return drafts;
}

/* ---------------- EPUB 解析（fflate + @xmldom/xmldom 薄层） ---------------- */

interface ZipEntryInfo {
name: string;
size: number;
}

/** zip-slip 防护：拒绝绝对路径、盘符、.. 穿越、反斜杠穿越、空段异常。 */
function assertSafeZipPath(name: string): void {
const n = String(name || '');
if (!n || n.startsWith('/') || n.startsWith('\\') || /^[a-zA-Z]:/.test(n)) {
throw new IngestError('ZIP_SLIP_BLOCKED', `EPUB 条目路径不安全：${n.slice(0, 80)}`);
}
const parts = n.replace(/\\/g, '/').split('/');
if (parts.some((p) => p === '..')) {
throw new IngestError('ZIP_SLIP_BLOCKED', `EPUB 条目含路径穿越：${n.slice(0, 80)}`);
}
}

function resolveZipPath(baseDir: string, href: string): string {
const clean = decodeURIComponent(String(href || '').split('#')[0]).replace(/\\/g, '/');
const joined = baseDir? `${baseDir.replace(/\/$/, '')}/${clean}`: clean;
const out: string[] = [];
for (const part of joined.split('/')) {
if (part === '' || part === '.') continue;
if (part === '..') out.pop();
else out.push(part);
}
return out.join('/');
}

async function loadFflate(): Promise<any> {
const mod: any = await import('fflate').catch(() => null);
if (!mod || typeof mod.unzipSync!== 'function') {
throw new IngestError('PARSER_UNAVAILABLE', 'fflate 未安装（待 Boss 批准安装），EPUB 解析不可用');
}
return mod;
}

async function loadXmlDom(): Promise<any> {
const mod: any = await import('@xmldom/xmldom').catch(() => null);
if (!mod || typeof mod.DOMParser!== 'function') {
throw new IngestError('PARSER_UNAVAILABLE', '@xmldom/xmldom 未安装（待 Boss 批准安装），EPUB 解析不可用');
}
return mod;
}

function xmlText(doc: any, tagLocal: string): string {
// 按 localName 查找（兼容 dc:title 等带命名空间标签）
const all = doc.getElementsByTagName('*');
for (let i = 0; i < all.length; i += 1) {
const el = all[i];
const local = String(el.localName || el.tagName || '').split(':').pop();
if (local === tagLocal) return String(el.textContent || '').trim();
}
return '';
}

function xmlAll(doc: any, tagLocal: string): any[] {
const out: any[] = [];
const all = doc.getElementsByTagName('*');
for (let i = 0; i < all.length; i += 1) {
const el = all[i];
const local = String(el.localName || el.tagName || '').split(':').pop();
if (local === tagLocal) out.push(el);
}
return out;
}

/**
* EPUB 解析：container.xml → OPF（元数据+manifest+spine）→ NCX/Nav（章节标题）→
* 按 spine 顺序抽 XHTML 文本。安全：ZIP 头校验、条目数/总解压量上限、路径穿越拦截。
*/
export async function parseEpub(buffer: Buffer): Promise<ParsedDocument> {
if (buffer.length < 4 || buffer[0]!== 0x50 || buffer[1]!== 0x4b || buffer[2]!== 0x03 || buffer[3]!== 0x04) {
throw new IngestError('INVALID_ARCHIVE', 'EPUB 不以 ZIP 本地文件头开头');
}
const fflate = await loadFflate();
const xmldom = await loadXmlDom();

let files: Record<string, Uint8Array>;
try {
files = fflate.unzipSync(new Uint8Array(buffer));
} catch (err) {
throw new IngestError('INVALID_ARCHIVE', `EPUB 解压失败：${err instanceof Error? err.message: String(err)}`);
}
const names = Object.keys(files);
if (names.length > MAX_ZIP_ENTRIES) {
throw new IngestError('ZIP_BOMB_BLOCKED', `EPUB 条目数 ${names.length} 超过上限 ${MAX_ZIP_ENTRIES}`);
}
let totalUncompressed = 0;
for (const name of names) {
assertSafeZipPath(name);
totalUncompressed += files[name].byteLength;
if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
throw new IngestError('ZIP_BOMB_BLOCKED', 'EPUB 总解压量超过上限（疑似解压炸弹）');
}
}

const decoder = new TextDecoder('utf-8');
const readText = (name: string): string | null => {
const data = files[name];
return data? decoder.decode(data): null;
};

const parseXml = (xml: string) => new xmldom.DOMParser().parseFromString(xml, 'text/xml');

// 1) container.xml → OPF 路径
const containerXml = readText('META-INF/container.xml');
if (!containerXml) throw new IngestError('INVALID_ARCHIVE', 'EPUB 缺少 META-INF/container.xml');
const containerDoc = parseXml(containerXml);
const rootfile = xmlAll(containerDoc, 'rootfile')[0];
const opfPath = String(rootfile?.getAttribute?.('full-path') || '');
if (!opfPath ||!files[opfPath]) throw new IngestError('INVALID_ARCHIVE', 'EPUB 找不到 OPF 包文档');
const opfDir = opfPath.includes('/')? opfPath.slice(0, opfPath.lastIndexOf('/')): '';

// 2) OPF：元数据 + manifest + spine
const opfDoc = parseXml(readText(opfPath)!);
const title = xmlText(opfDoc, 'title') || '未命名';
const author = xmlText(opfDoc, 'creator');
const manifest = new Map<string, { href: string; mediaType: string; properties: string}>();
for (const item of xmlAll(opfDoc, 'item')) {
const id = String(item.getAttribute?.('id') || '');
if (!id) continue;
manifest.set(id, {
href: String(item.getAttribute?.('href') || ''),
mediaType: String(item.getAttribute?.('media-type') || ''),
properties: String(item.getAttribute?.('properties') || ''),
});
}
const spineIds: string[] = xmlAll(opfDoc, 'itemref')
.map((r: any) => String(r.getAttribute?.('idref') || ''))
.filter(Boolean);
if (spineIds.length === 0) throw new IngestError('INVALID_ARCHIVE', 'EPUB spine 为空');

// 3) 章节标题：优先 EPUB3 Nav，其次 NCX；映射 href→标题
const tocTitles = new Map<string, string>();
const navItem = [...manifest.values()].find((m) => m.properties.split(/\s+/).includes('nav'));
const ncxItem = [...manifest.values()].find((m) => m.mediaType === 'application/x-dtbncx+xml');
const tocHref = navItem?.href || ncxItem?.href;
if (tocHref) {
const tocPath = resolveZipPath(opfDir, tocHref);
const tocXml = readText(tocPath);
if (tocXml) {
const tocDoc = parseXml(tocXml);
// Nav: <a href="...">标题</a>；NCX: <navPoint><navLabel><text>标题</text><content src="...">
for (const a of xmlAll(tocDoc, 'a')) {
const href = String(a.getAttribute?.('href') || '');
const label = String(a.textContent || '').trim();
if (href && label) tocTitles.set(resolveZipPath(opfDir, href), label);
}
for (const np of xmlAll(tocDoc, 'navPoint')) {
const label = xmlText(np, 'text');
const content = xmlAll(np, 'content')[0];
const src = String(content?.getAttribute?.('src') || '');
if (src && label) tocTitles.set(resolveZipPath(opfDir, src), label);
}
}
}

// 4) 按 spine 抽文本；每 spine 文档为一章（标题取 TOC，取不到用文档内首个标题或序号）
const chapters: ParsedChapter[] = [];
for (const idref of spineIds) {
const item = manifest.get(idref);
if (!item ||!/xhtml|html/i.test(item.mediaType)) continue;
const docPath = resolveZipPath(opfDir, item.href);
const html = readText(docPath);
if (!html) continue;
const text = htmlToText(html);
if (!text) continue;
const headingMatch = html.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
const heading = headingMatch? htmlToText(headingMatch[1]).slice(0, 80): '';
chapters.push({
title: tocTitles.get(docPath) || heading || `第 ${chapters.length + 1} 章`,
text,
pageStart: null,
pageEnd: null,
});
}
if (chapters.length === 0) throw new IngestError('EMPTY_CONTENT', 'EPUB 未抽出任何正文');
return { title, author, chapters, emptyPages: [], pageCount: null};
}

/* ---------------- PDF 解析（pdfjs-dist legacy，按页） ---------------- */

/**
* PDF 文本层抽取：逐页 getTextContent，按坐标分行重组；
* 空文本页记入 emptyPages（扫描件 → needs_ocr）。
* 章节：优先 PDF 大纲（outline）分章，无大纲时按页合并为单章但保留页锚点。
*/
export async function parsePdf(buffer: Buffer): Promise<ParsedDocument> {
let pdfjs: any;
try {
// pdfjs-dist 已在 package.json；服务端走 legacy build（Node 兼容）
pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
} catch (err) {
throw new IngestError('PARSER_UNAVAILABLE', `pdfjs-dist 加载失败：${err instanceof Error? err.message: String(err)}`);
}
let pdf: any;
try {
pdf = await pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: false, ...pdfjsAssetParams()}).promise;
} catch (err) {
throw new IngestError('PARSE_FAILED', `PDF 打开失败：${err instanceof Error? err.message: String(err)}`);
}

const pageCount = Math.min(Number(pdf.numPages) || 0, MAX_PDF_PAGES);
const meta = await pdf.getMetadata().catch(() => null);
const title = String(meta?.info?.Title || '').trim() || '未命名';
const author = String(meta?.info?.Author || '').trim();

const pageTexts: string[] = [];
const emptyPages: number[] = [];
for (let p = 1; p <= pageCount; p += 1) {
const page = await pdf.getPage(p);
const content = await page.getTextContent();
// 按 y 坐标分行、x 坐标排序重组（pdfjs items 带 transform）
const lines = new Map<number, Array<{ x: number; str: string}>>();
for (const item of content.items as any[]) {
const str = String(item.str || '');
if (!str) continue;
const y = Math.round(Number(item.transform?.[5] || 0));
const x = Number(item.transform?.[4] || 0);
if (!lines.has(y)) lines.set(y, []);
lines.get(y)!.push({ x, str});
}
const sorted = [...lines.entries()].sort((a, b) => b[0] - a[0]); // PDF y 轴向上，降序为阅读序
const text = normalizeWhitespace(
sorted.map(([, parts]) => parts.sort((a, b) => a.x - b.x).map((p2) => p2.str).join(' ')).join('\n'),
);
pageTexts.push(text);
if (text.replace(/\s/g, '').length < 10) emptyPages.push(p);
}

// 大纲分章（有则用，无则整书单章；页锚点由 chunkText 的 pageOf 按偏移映射）
const outline = await pdf.getOutline().catch(() => null);
const chapters: ParsedChapter[] = [];
if (Array.isArray(outline) && outline.length > 0) {
const starts: Array<{ title: string; page: number}> = [];
for (const entry of outline) {
try {
const dest = typeof entry.dest === 'string'? await pdf.getDestination(entry.dest): entry.dest;
const ref = Array.isArray(dest)? dest[0]: null;
if (!ref) continue;
const pageIdx = await pdf.getPageIndex(ref);
starts.push({ title: String(entry.title || '').trim() || '章节', page: pageIdx + 1});
} catch {
// 单条大纲解析失败跳过，不拖垮整书
}
}
starts.sort((a, b) => a.page - b.page);
for (let i = 0; i < starts.length; i += 1) {
const from = starts[i].page;
const to = (starts[i + 1]?.page?? pageCount + 1) - 1;
const text = normalizeWhitespace(pageTexts.slice(from - 1, to).join('\n\n'));
if (text) chapters.push({ title: starts[i].title, text, pageStart: from, pageEnd: to});
}
}
if (chapters.length === 0) {
const all = normalizeWhitespace(pageTexts.join('\n\n'));
if (all) chapters.push({ title: '正文', text: all, pageStart: 1, pageEnd: pageCount});
}
if (chapters.length === 0 && emptyPages.length === 0) {
throw new IngestError('EMPTY_CONTENT', 'PDF 未抽出任何文本');
}
// 全扫描件：chapters 为空但 emptyPages 非空 → 上层置 needs_ocr（不算失败）
return { title, author, chapters, emptyPages, pageCount};
}

/* ---------------- DOCX / MD / TXT / HTML 解析 ---------------- */

export async function parseDocx(buffer: Buffer): Promise<ParsedDocument> {
const mammoth: any = await import('mammoth').catch(() => null);
if (!mammoth || typeof mammoth.extractRawText!== 'function') {
throw new IngestError('PARSER_UNAVAILABLE', 'mammoth 未安装（待 Boss 批准安装），DOCX 解析不可用');
}
let raw = '';
try {
const res = await mammoth.extractRawText({ buffer});
raw = String(res?.value || '');
} catch (err) {
throw new IngestError('PARSE_FAILED', `DOCX 解析失败：${err instanceof Error? err.message: String(err)}`);
}
const chapters = chapterDetect(raw);
if (chapters.length === 0) throw new IngestError('EMPTY_CONTENT', 'DOCX 未抽出任何正文');
return { title: '未命名', author: '', chapters, emptyPages: [], pageCount: null};
}

export function parseMd(buffer: Buffer): ParsedDocument {
let s = buffer.toString('utf-8');
// 轻量剥离 Markdown 标记（服务端只抽纯文本，不引渲染链）
s = s.replace(/```[\s\S]*?```/g, (m) => m.replace(/```[a-z]*\n?/g, '').replace(/```/g, ''));
s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
s = s.replace(/^#{1,6}\s+/gm, '');
s = s.replace(/(\*\*|__|\*|_|~~|`)/g, '');
s = s.replace(/^\s*[-*+]\s+/gm, '');
s = s.replace(/^\s*\d+\.\s+/gm, '');
const chapters = chapterDetect(s);
if (chapters.length === 0) throw new IngestError('EMPTY_CONTENT', 'Markdown 未抽出任何正文');
const firstHeading = chapters[0].title!== '正文'? chapters[0].title: '未命名';
return { title: firstHeading, author: '', chapters, emptyPages: [], pageCount: null};
}

export function parseTxt(buffer: Buffer): ParsedDocument {
const chapters = chapterDetect(buffer.toString('utf-8'));
if (chapters.length === 0) throw new IngestError('EMPTY_CONTENT', '文本文件为空');
return { title: '未命名', author: '', chapters, emptyPages: [], pageCount: null};
}

export function parseHtml(buffer: Buffer): ParsedDocument {
const html = buffer.toString('utf-8');
const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
const chapters = chapterDetect(htmlToText(html));
if (chapters.length === 0) throw new IngestError('EMPTY_CONTENT', 'HTML 未抽出任何正文');
return {
title: titleMatch? htmlToText(titleMatch[1]).slice(0, 120) || '未命名': '未命名',
author: '',
chapters,
emptyPages: [],
pageCount: null,
};
}

/**
* markitdown 兜底解析（2026-12-01 Boss 批准）：xlsx/xls/pptx/csv/json/xml 等
* 原生解析器覆盖不了的格式，调 VPS one-markitdown 服务转 Markdown 再按 MD 口径
* 章节化。服务不可达/开关关/转换失败 → 抛 UNSUPPORTED_FORMAT（与改动前一致，
* 不静默产出空书）。fileName 供服务端按扩展名选转换器。
*/
export async function parseMarkitdown(buffer: Buffer, fileName: string): Promise<ParsedDocument> {
const markdown = await convertWithMarkitdown({ buffer, fileName, timeoutMs: 100000});
if (!markdown) {
throw new IngestError('UNSUPPORTED_FORMAT', '不支持的文件格式（仅 epub/pdf/docx/md/txt/html，markitdown 兜底未转换成功）');
}
const chapters = chapterDetect(markdown);
if (chapters.length === 0) throw new IngestError('EMPTY_CONTENT', 'markitdown 未抽出任何正文');
const firstHeading = chapters[0].title!== '正文'? chapters[0].title: '未命名';
return { title: firstHeading, author: '', chapters, emptyPages: [], pageCount: null};
}

/** 按格式分发解析（ZIP 魔数但扩展名不明时，先试 EPUB 再试 DOCX 纠正）。 */
export async function parseByFormat(format: DocFormat, buffer: Buffer, fileName = ''): Promise<ParsedDocument> {
switch (format) {
case 'epub':
try {
return await parseEpub(buffer);
} catch (err) {
// 扩展名缺失时 ZIP 可能是 DOCX：EPUB 结构校验失败则转 DOCX 试一次
if (err instanceof IngestError && err.code === 'INVALID_ARCHIVE') return parseDocx(buffer);
throw err;
}
case 'pdf':
return parsePdf(buffer);
case 'docx':
return parseDocx(buffer);
case 'md':
return parseMd(buffer);
case 'txt':
return parseTxt(buffer);
case 'html':
return parseHtml(buffer);
case 'xlsx':
case 'xls':
case 'pptx':
case 'csv':
case 'json':
case 'xml':
return parseMarkitdown(buffer, fileName || `upload.${format}`);
default:
throw new IngestError('UNSUPPORTED_FORMAT', '不支持的文件格式（仅 epub/pdf/docx/md/txt/html，及 markitdown 兜底的 xlsx/pptx/csv/json/xml）');
}
}

/* ---------------- 入库全流程 ---------------- */

/**
* ingestDocument：去重 → 建文档行 → 解析 → 章节/chunk 写库 → FTS（触发器）→
* 可选向量 → 状态机 ready / needs_ocr / failed。lib_jobs 全程镜像进度。
* 事务纪律：章节+chunk 在单事务内写入，失败整批回滚并置 failed（不留半本书）。
*/
export async function ingestDocument(db: DatabaseSync, input: IngestInput): Promise<IngestResult> {
const userId = String(input.userId || '').trim();
if (!userId) throw new IngestError('PARSE_FAILED', '缺少 userId（隔离纪律：入库必须带 owner）');

let buffer: Buffer;
if (input.buffer) buffer = input.buffer;
else if (input.filePath) buffer = fs.readFileSync(input.filePath);
else throw new IngestError('PARSE_FAILED', '缺少文件内容（buffer 或 filePath 二选一）');

if (buffer.length > MAX_INGEST_BYTES) {
throw new IngestError('FILE_TOO_LARGE', `文件超过 ${MAX_INGEST_BYTES} 字节上限`);
}

const fileName = input.fileName || (input.filePath? path.basename(input.filePath): 'upload');
const format = detectFormat(fileName, buffer);
if (format === 'unknown') {
throw new IngestError('UNSUPPORTED_FORMAT', '无法识别文件格式（仅 epub/pdf/docx/md/txt/html，及 markitdown 兜底的 xlsx/pptx/csv/json/xml）');
}
const sha = sha256Hex(buffer);

// 去重：同 owner 同内容已入库（非 failed）直接返回既有文档
const existing = findDocumentBySha256(db, userId, sha);
if (existing) {
const counts = db
.prepare(
'SELECT (SELECT COUNT(*) FROM lib_chapters WHERE doc_id =?) AS ch, (SELECT COUNT(*) FROM lib_chunks WHERE doc_id =?) AS ck',
)
.get(existing.id, existing.id) as { ch: number; ck: number};
return {
docId: existing.id,
deduped: true,
status: existing.status,
chapterCount: Number(counts.ch),
chunkCount: Number(counts.ck),
needsOcrPages: [],
vectorizedChunks: 0,
};
}

const docId = newLibId('doc');
const now = nowIso();
db.prepare(
`INSERT INTO lib_documents
(id, owner_id, title, author, format, source, visibility, file_ref, sha256, status, error, created_at, updated_at)
VALUES (?,?,?,?,?,?,?,?,?, 'pending', NULL,?,?)`,
).run(
docId,
userId,
String(input.title || '').slice(0, 200),
String(input.author || '').slice(0, 200),
format,
String(input.source || 'upload').slice(0, 64),
input.visibility || 'private',
String(input.fileRef || fileName).slice(0, 256),
sha,
now,
now,
);
const job = createLibJob(db, { userId, kind: 'ingest', refId: docId});
const progress = (stage: string, p: number) => {
updateLibJob(db, job.id, { status: 'running', progress: p});
input.onProgress?.({ stage, progress: p});
};

try {
setDocumentStatus(db, docId, 'parsing');
progress('parsing', 0.1);
const parsed = await parseByFormat(format, buffer, fileName);

// 元数据回填（调用方标题优先，解析元数据兜底）
db.prepare('UPDATE lib_documents SET title =?, author =?, updated_at =? WHERE id =?').run(
String(input.title || parsed.title || '未命名').slice(0, 200),
String(input.author || parsed.author || '').slice(0, 200),
nowIso(),
docId,
);

// 全扫描件（无章节但有空页）：置 needs_ocr 等待 ocr.ts，不算失败
if (parsed.chapters.length === 0 && parsed.emptyPages.length > 0) {
setDocumentStatus(db, docId, 'needs_ocr');
updateLibJob(db, job.id, { status: 'succeeded', progress: 1});
return {
docId,
deduped: false,
status: 'needs_ocr',
chapterCount: 0,
chunkCount: 0,
needsOcrPages: parsed.emptyPages,
vectorizedChunks: 0,
};
}

setDocumentStatus(db, docId, 'chunking');
progress('chunking', 0.4);

// 全书偏移累计 + PDF 页映射（按章 pageStart/pageEnd 与章内偏移比例估页，
// 有大纲时页范围准确；单章整书时按字符比例映射到页，引用页为近似值并如实标注来源）
const totalChars = parsed.chapters.reduce((s, c) => s + c.text.length, 0);
let baseOffset = 0;
const allDrafts: ChunkDraft[] = [];
parsed.chapters.forEach((ch, idx) => {
const pageOf =
ch.pageStart!== null && ch.pageEnd!== null && ch.text.length > 0
? (pos: number) =>
ch.pageStart! + Math.min(ch.pageEnd! - ch.pageStart!, Math.floor((pos / ch.text.length) * (ch.pageEnd! - ch.pageStart! + 1)))
: undefined;
allDrafts.push(...chunkText(ch.text, { chapterIdx: idx, baseOffset, pageOf}));
baseOffset += ch.text.length;
});
void totalChars;

setDocumentStatus(db, docId, 'indexing');
progress('indexing', 0.6);

const chapterIds: string[] = [];
db.exec('BEGIN IMMEDIATE');
try {
let chBase = 0;
parsed.chapters.forEach((ch, idx) => {
const chId = newLibId('ch');
chapterIds.push(chId);
db.prepare(
`INSERT INTO lib_chapters (id, doc_id, idx, title, page_start, page_end, char_start, char_end)
VALUES (?,?,?,?,?,?,?,?)`,
).run(chId, docId, idx, ch.title.slice(0, 200), ch.pageStart, ch.pageEnd, chBase, chBase + ch.text.length);
chBase += ch.text.length;
});
const insertChunk = db.prepare(
`INSERT INTO lib_chunks (id, doc_id, chapter_id, idx, text, page, char_start, char_end, ocr_confidence)
VALUES (?,?,?,?,?,?,?,?, NULL)`,
);
allDrafts.forEach((d, i) => {
insertChunk.run(
newLibId('ck'),
docId,
chapterIds[d.chapterIdx] || null,
i,
d.text,
d.page,
d.charStart,
d.charEnd,
);
});
db.exec('COMMIT');
} catch (err) {
try {
db.exec('ROLLBACK');
} catch {}
throw err;
}

// 向量嵌入转后台（2026-11-30 提速轮）：此前串行嵌入全部 chunk 后才置 ready，
// 大书（1400+ chunk × ~0.35s）要等数分钟才能读；现在 FTS 落库即置 ready 可读，
// 嵌入在后台分片跑（kind=embed job 记进度），向量路随嵌入进度逐步可用。
const shouldEmbed = input.embed !== false && hasVector() && allDrafts.length > 0;

const finalStatus = parsed.emptyPages.length > 0? 'needs_ocr': 'ready';
setDocumentStatus(db, docId, finalStatus);
updateLibJob(db, job.id, { status: 'succeeded', progress: 1});
progress('done', 1);

if (shouldEmbed) {
void embedDocumentInBackground(db, docId, userId).catch(() => {});
}

return {
docId,
deduped: false,
status: finalStatus,
chapterCount: parsed.chapters.length,
chunkCount: allDrafts.length,
needsOcrPages: parsed.emptyPages,
vectorizedChunks: 0,
};
} catch (err) {
const message = err instanceof Error? err.message: String(err);
setDocumentStatus(db, docId, 'failed', message.slice(0, 1000));
updateLibJob(db, job.id, { status: 'failed', error: message.slice(0, 1000)});
throw err;
}
}

/** 便捷读：取文档（隔离校验由调用方用 canReadDocument 完成，本函数不做权限判断）。 */
export function readDocument(db: DatabaseSync, docId: string): LibDocument | null {
return getDocument(db, docId);
}

/**
 * 后台向量嵌入：分片（128 条/片）嵌入+落库，job(kind=embed) 记进度。
 * 失败只记 job failed，不改文档状态（FTS 全文路不受影响）。
 */
export async function embedDocumentInBackground(
db: DatabaseSync,
docId: string,
userId: string,
): Promise<{ vectorized: number }> {
const job = createLibJob(db, { userId, kind: 'embed', refId: docId });
updateLibJob(db, job.id, { status: 'running', progress: 0});
try {
const rows = db
.prepare('SELECT rowid, id, text FROM lib_chunks WHERE doc_id =? ORDER BY idx ASC')
.all(docId) as Array<{ rowid: number; id: string; text: string}>;
if (rows.length === 0) {
updateLibJob(db, job.id, { status: 'succeeded', progress: 1});
return { vectorized: 0 };
}
const insertVec = db.prepare('INSERT OR REPLACE INTO lib_chunk_vec (chunk_rowid, embedding, chunk_id) VALUES (?,?,?)');
let vectorized = 0;
const SLICE = 32;
for (let s = 0; s < rows.length; s += SLICE) {
const slice = rows.slice(s, s + SLICE);
const vectors = await embedTexts(slice.map((r) => r.text));
db.exec('BEGIN IMMEDIATE');
try {
slice.forEach((r, i) => {
const vec = vectors[i];
if (vec) {
insertVec.run(r.rowid, vectorToBlob(vec), r.id);
vectorized += 1;
}
});
db.exec('COMMIT');
} catch (err) {
try {
db.exec('ROLLBACK');
} catch {}
throw err;
}
updateLibJob(db, job.id, { status: 'running', progress: Math.min(1, (s + slice.length) / rows.length)});
// 提速二轮（2026-12-01）：每片让出事件循环；近 2 秒内有站内搜索时主动让路，
// 避免后台嵌入在单核生产机上抢搜索/开书的 CPU（此前争抢时搜索 2.1–2.8s）。
await new Promise((resolve) => setImmediate(resolve));
const lastSearchAt = (globalThis as any).__oneLastLibSearchAt as number | undefined;
if (lastSearchAt && Date.now() - lastSearchAt < 2000) {
await new Promise((resolve) => setTimeout(resolve, 300));
}
}
updateLibJob(db, job.id, { status: 'succeeded', progress: 1});
return { vectorized };
} catch (err) {
const message = err instanceof Error? err.message: String(err);
updateLibJob(db, job.id, { status: 'failed', error: message.slice(0, 1000)});
throw err;
}
}
