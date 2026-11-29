/**
* ONE LIBRARY INTELLIGENCE · 核心测试脚本 test-library-intel-core.ts
* 覆盖场景一（EPUB 全链路）与场景二（PDF 入库 + FTS 定位），外加去重与双用户隔离断言。
*
*
* npx tsx scripts/test-library-intel-core.ts
* 前置依赖：fflate + @xmldom/xmldom（EPUB 路径）、pdfjs-dist（仓库已有）。
* 缺 fflate/xmldom 时场景一如实报 SKIP（PARSER_UNAVAILABLE），不假装通过。
*
*
* - 沙箱可跑：EPUB/PDF fixture 生成与解析、写库、FTS 定位、去重、隔离（本脚本默认全跑）。
* - 需 Boss 环境：OCR 真识别（需 tesseract.js + 真实扫描页图，经
* LIBRARY_TEST_OCR_IMAGE=<图片路径> 触发）、向量嵌入与 vec KNN（需
* @huggingface/transformers + sqlite-vec，经 LIBRARY_TEST_VECTOR=1 触发）。
* 未设环境变量时这两段打印 SKIP 并说明原因，绝不以 stub 冒充真结果。
*
* fixture 说明：EPUB 用本文件内最小 ZIP 写入器（store 法+CRC32）现场生成，
* PDF 用手写最小 PDF（Helvetica + Tj 文本）现场生成，均不依赖外部样本文件。
*/
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeLibraryDb, getLibraryDb, hasVector} from '../server/libraryIntel/db.ts';
import { ingestDocument} from '../server/libraryIntel/ingest.ts';
import { hybridSearch} from '../server/libraryIntel/search.ts';
import { embedTexts} from '../server/libraryIntel/embed.ts';

/* ---------------- 最小 ZIP 写入器（EPUB fixture 用，store 法） ---------------- */

const CRC_TABLE = (() => {
const table = new Int32Array(256);
for (let n = 0; n < 256; n += 1) {
let c = n;
for (let k = 0; k < 8; k += 1) c = c & 1? 0xedb88320 ^ (c >>> 1): c >>> 1;
table[n] = c;
}
return table;
})();

function crc32(buf: Buffer): number {
let crc = 0xffffffff;
for (let i = 0; i < buf.length; i += 1) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries: Array<{ name: string; data: Buffer}>): Buffer {
const locals: Buffer[] = [];
const centrals: Buffer[] = [];
let offset = 0;
for (const e of entries) {
const nameBuf = Buffer.from(e.name, 'utf-8');
const crc = crc32(e.data);
const local = Buffer.alloc(30);
local.writeUInt32LE(0x04034b50, 0);
local.writeUInt16LE(20, 4);
local.writeUInt16LE(0x0800, 6); // UTF-8 文件名标志
local.writeUInt16LE(0, 8); // store
local.writeUInt32LE(crc, 14);
local.writeUInt32LE(e.data.length, 18);
local.writeUInt32LE(e.data.length, 22);
local.writeUInt16LE(nameBuf.length, 26);
locals.push(local, nameBuf, e.data);

const central = Buffer.alloc(46);
central.writeUInt32LE(0x02014b50, 0);
central.writeUInt16LE(20, 4);
central.writeUInt16LE(20, 6);
central.writeUInt16LE(0x0800, 8);
central.writeUInt32LE(crc, 16);
central.writeUInt32LE(e.data.length, 20);
central.writeUInt32LE(e.data.length, 24);
central.writeUInt16LE(nameBuf.length, 28);
central.writeUInt32LE(offset, 42);
centrals.push(central, nameBuf);
offset += 30 + nameBuf.length + e.data.length;
}
const centralSize = centrals.reduce((s, b) => s + b.length, 0);
const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0);
eocd.writeUInt16LE(entries.length, 8);
eocd.writeUInt16LE(entries.length, 10);
eocd.writeUInt32LE(centralSize, 12);
eocd.writeUInt32LE(offset, 16);
return Buffer.concat([...locals,...centrals, eocd]);
}

function buildEpubFixture(): Buffer {
const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;
const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="3.0">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">urn:uuid:test-library-intel</dc:identifier>
<dc:title>测试之书</dc:title>
<dc:creator>测试作者</dc:creator>
<dc:language>zh</dc:language>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>
<item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/>
</manifest>
<spine><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>`;
const nav = `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>目录</title></head><body>
<nav><ol><li><a href="c1.xhtml">第一章 燃灯</a></li><li><a href="c2.xhtml">第二章 独一</a></li></ol></nav></body></html>`;
const filler = '这是一段用于填充长度的正文，讲述燃灯同学在庭院里读书的故事。'.repeat(20);
const c1 = `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章</title></head><body>
<h1>第一章 燃灯</h1><p>${filler}</p><p>本章关键词：燃灯图书馆关键词 earthonekeyword。</p><p>${filler}</p></body></html>`;
const c2 = `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第二章</title></head><body>
<h1>第二章 独一</h1><p>${filler}</p><p>第二章只有普通内容，没有特殊标记。</p></body></html>`;
return buildZip([
{ name: 'mimetype', data: Buffer.from('application/epub+zip')},
{ name: 'META-INF/container.xml', data: Buffer.from(container)},
{ name: 'OEBPS/content.opf', data: Buffer.from(opf)},
{ name: 'OEBPS/nav.xhtml', data: Buffer.from(nav)},
{ name: 'OEBPS/c1.xhtml', data: Buffer.from(c1)},
{ name: 'OEBPS/c2.xhtml', data: Buffer.from(c2)},
]);
}

/* ---------------- 最小 PDF fixture（手写，pdfjs 可解析） ---------------- */

function buildPdfFixture(): Buffer {
const content = 'BT /F1 14 Tf 72 720 Td (LibraryIntelligenceKeyword page one text for search.) Tj ET';
const objects = [
'<< /Type /Catalog /Pages 2 0 R >>',
'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
`<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
];
let pdf = '%PDF-1.4\n';
const offsets: number[] = [];
objects.forEach((body, i) => {
offsets.push(Buffer.byteLength(pdf, 'latin1'));
pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
});
const xrefPos = Buffer.byteLength(pdf, 'latin1');
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
for (const off of offsets) pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
return Buffer.from(pdf, 'latin1');
}

/* ---------------- 测试主体 ---------------- */

let passed = 0;
let skipped = 0;

async function main(): Promise<void> {
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-intel-test-'));
const dbPath = path.join(tmpDir, 'library-test.db');
const db = await getLibraryDb(dbPath);
console.log(`[test] 临时库：${dbPath}；向量可用：${hasVector()}`);

const USER_A = 'user_test_a';
const USER_B = 'user_test_b';

try {
/* ===== 场景一：EPUB 全链路（解析→章节→chunk→FTS 定位→引用） ===== */
console.log('[场景一] EPUB 全链路');
const epubBuf = buildEpubFixture();
let epubDocId = '';
try {
const r = await ingestDocument(db, {
userId: USER_A,
buffer: epubBuf,
fileName: '测试之书.epub',
embed: false,
});
epubDocId = r.docId;
assert.equal(r.deduped, false);
assert.equal(r.status, 'ready');
assert.equal(r.chapterCount, 2, 'EPUB 应解析出 2 章');
assert.ok(r.chunkCount >= 2, 'EPUB 应产生多个 chunk');
passed += 1;
console.log(` ✓ 入库完成：${r.chapterCount} 章 / ${r.chunkCount} chunk`);
} catch (err) {
const msg = err instanceof Error? err.message: String(err);
if (msg.includes('未安装')) {
skipped += 1;
console.log(` SKIP（需 Boss 环境装包）：${msg}`);
} else throw err;
}

if (epubDocId) {
const hits = await hybridSearch(db, USER_A, '燃灯图书馆关键词', { limit: 5});
assert.ok(hits.length >= 1, 'FTS 应命中关键词');
assert.equal(hits[0].citation.docTitle, '测试之书');
assert.ok(hits[0].citation.chapterTitle.includes('第一章'), '引用章节应为第一章');
assert.ok(hits[0].citation.quote.includes('燃灯图书馆关键词'), '引文须含关键词原文');
assert.ok(hits[0].chunk.text.includes(hits[0].citation.quote), '引文必须是 chunk 原文子串');
passed += 1;
console.log(' ✓ FTS 定位与引用断言通过');

// 去重：同文件再入应 deduped
const again = await ingestDocument(db, { userId: USER_A, buffer: epubBuf, fileName: '测试之书.epub', embed: false});
assert.equal(again.deduped, true);
assert.equal(again.docId, epubDocId);
passed += 1;
console.log(' ✓ sha256 去重通过');

// 隔离：用户 B 搜不到用户 A 的 private 文档
const bHits = await hybridSearch(db, USER_B, '燃灯图书馆关键词', { limit: 5});
assert.equal(bHits.length, 0, 'private 文档对他人必须不可见');
passed += 1;
console.log(' ✓ 双用户隔离通过（private 不可见）');
}

/* ===== 场景二：PDF 入库 + FTS 页定位 ===== */
console.log('[场景二] PDF 入库与页定位');
const pdfBuf = buildPdfFixture();
const pr = await ingestDocument(db, {
userId: USER_A,
buffer: pdfBuf,
fileName: 'fixture.pdf',
title: 'PDF 测试文档',
embed: false,
});
assert.equal(pr.status, 'ready');
assert.ok(pr.chunkCount >= 1);
passed += 1;
console.log(` ✓ PDF 入库完成：${pr.chunkCount} chunk`);

const pHits = await hybridSearch(db, USER_A, 'LibraryIntelligenceKeyword', { limit: 5});
assert.ok(pHits.length >= 1, 'PDF 关键词应可检索');
assert.equal(pHits[0].citation.page, 1, 'PDF 引用页码应为第 1 页');
assert.ok(pHits[0].citation.quote.includes('LibraryIntelligenceKeyword'));
passed += 1;
console.log(' ✓ PDF 页定位与引用断言通过');

/* ===== 嵌入降级诚实性（沙箱可跑：不可用时必须返回 null，不假装） ===== */
console.log('[降级] 嵌入不可用时返回 null');
const vecs = await embedTexts(['测试文本']);
assert.ok(Array.isArray(vecs) && vecs.length === 1);
assert.ok(vecs[0] === null || (Array.isArray(vecs[0]) && vecs[0].length === 384), '要么 null 要么真 384 维');
passed += 1;
console.log(` ✓ 嵌入结果诚实（${vecs[0] === null? '模型不可用→null 降级': '真向量 384 维'}）`);

/* ===== 需 Boss 环境：向量 KNN（LIBRARY_TEST_VECTOR=1 触发） ===== */
if (process.env.LIBRARY_TEST_VECTOR === '1') {
console.log('[Boss 环境] 向量 KNN');
assert.ok(hasVector(), 'sqlite-vec 应已加载（否则请先装包）');
const vHits = await hybridSearch(db, USER_A, '读书的故事', { limit: 5});
assert.ok(vHits.length >= 1);
passed += 1;
console.log(' ✓ 向量路参与融合');
} else {
skipped += 1;
console.log('[Boss 环境] 向量 KNN SKIP（设 LIBRARY_TEST_VECTOR=1 且装 sqlite-vec+transformers 后跑）');
}

/* ===== OCR 全链路（LIBRARY_TEST_OCR=1 触发）：扫描 PDF → needs_ocr → 渲染+识别 → ready 可检索 ===== */
if (process.env.LIBRARY_TEST_OCR === '1') {
console.log('[OCR 全链路] 扫描 PDF 入库与识别回填');
const { renderPdfPages } = await import('../server/libraryIntel/pdfRender.ts');
const { ocrDocumentPages, terminateOcrWorker } = await import('../server/libraryIntel/ocr.ts');
const zlib = await import('node:zlib');
// 1) 先把文本 PDF 渲染成页图，再把页图像素封进只有图片、没有文本层的 PDF（模拟扫描件）
const srcRendered = await renderPdfPages(buildPdfFixture(), [1]);
const srcPng = srcRendered.pageImages.get(1)!;
assert.ok(srcPng && srcPng.length > 0, '页图渲染应产出 PNG');
const { createCanvas, loadImage } = await import('@napi-rs/canvas');
const img = await loadImage(srcPng);
const cnv = createCanvas(img.width, img.height);
const cx = cnv.getContext('2d');
cx.drawImage(img, 0, 0);
const rgba = cx.getImageData(0, 0, img.width, img.height).data;
const rgb = Buffer.alloc(img.width * img.height * 3);
for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2];
}
const imgStream = zlib.deflateSync(rgb);
const scanObjects: Array<Buffer | string> = [
'<< /Type /Catalog /Pages 2 0 R >>',
'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> >> >>',
];
const contentStream = 'q 612 0 0 792 0 0 cm /Im1 Do Q';
scanObjects.push(`<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream`);
scanObjects.push(Buffer.concat([
Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${imgStream.length} >>\nstream\n`, 'latin1'),
imgStream,
Buffer.from('\nendstream', 'latin1'),
]));
let scanPdf = Buffer.from('%PDF-1.4\n', 'latin1');
const scanOffsets: number[] = [];
scanObjects.forEach((body, i) => {
scanOffsets.push(scanPdf.length);
scanPdf = Buffer.concat([scanPdf, Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), typeof body === 'string' ? Buffer.from(body, 'latin1') : body, Buffer.from('\nendobj\n', 'latin1')]);
});
const scanXref = scanPdf.length;
let scanTail = `xref\n0 ${scanObjects.length + 1}\n0000000000 65535 f \n`;
for (const off of scanOffsets) scanTail += `${String(off).padStart(10, '0')} 00000 n \n`;
scanTail += `trailer\n<< /Size ${scanObjects.length + 1} /Root 1 0 R >>\nstartxref\n${scanXref}\n%%EOF`;
scanPdf = Buffer.concat([scanPdf, Buffer.from(scanTail, 'latin1')]);
// 2) 入库：无文本层 → needs_ocr（不算失败）
const sr = await ingestDocument(db, {
userId: USER_A,
buffer: scanPdf,
fileName: 'scan-fixture.pdf',
title: '扫描件测试文档',
embed: false,
});
assert.equal(sr.status, 'needs_ocr', `扫描件应置 needs_ocr，实际 ${sr.status}`);
assert.deepEqual(sr.needsOcrPages, [1]);
passed += 1;
console.log(' ✓ 扫描件入库置 needs_ocr');
// 3) 渲染空页 + OCR 回填 → ready
const rendered = await renderPdfPages(scanPdf, sr.needsOcrPages!);
const ocrRes = await ocrDocumentPages(db, { userId: USER_A, docId: sr.docId, pageImages: rendered.pageImages, languages: ['eng'] });
assert.ok(ocrRes.chunkCount >= 1, 'OCR 应回填至少 1 个 chunk');
const { getDocument } = await import('../server/libraryIntel/db.ts');
assert.equal(getDocument(db, sr.docId)?.status, 'ready', 'OCR 后文档应 ready');
passed += 1;
console.log(` ✓ OCR 回填完成：${ocrRes.chunkCount} chunk，状态 ready`);
// 4) OCR 文本可检索（页定位第 1 页）
const oHits = await hybridSearch(db, USER_A, 'LibraryIntelligenceKeyword', { limit: 5, docIds: [sr.docId] });
assert.ok(oHits.length >= 1, 'OCR 文本应可检索');
assert.equal(oHits[0].citation.page, 1);
passed += 1;
console.log(' ✓ OCR 文本检索与页定位通过');
await terminateOcrWorker(); // 不终止 worker 进程退不出来（tesseract 线程常驻）
} else {
skipped += 1;
console.log('[OCR 全链路] SKIP（设 LIBRARY_TEST_OCR=1 且装 tesseract.js 后跑）');
}

/* ===== 需 Boss 环境：OCR 真识别（LIBRARY_TEST_OCR_IMAGE=<页图> 触发） ===== */
const ocrImage = process.env.LIBRARY_TEST_OCR_IMAGE;
if (ocrImage && fs.existsSync(ocrImage)) {
console.log('[Boss 环境] OCR 真识别');
const { recognizeImage, terminateOcrWorker} = await import('../server/libraryIntel/ocr.ts');
const r = await recognizeImage(fs.readFileSync(ocrImage), ['eng', 'chi_sim']);
assert.ok(r.text.length > 0, 'OCR 应产出文本');
assert.ok(r.confidence >= 0 && r.confidence <= 1);
passed += 1;
console.log(` ✓ OCR 完成：置信度 ${r.confidence.toFixed(2)}`);
await terminateOcrWorker();
} else {
skipped += 1;
console.log('[Boss 环境] OCR SKIP（设 LIBRARY_TEST_OCR_IMAGE=<扫描页图路径> 且装 tesseract.js 后跑）');
}

console.log(`\n[结果] 通过 ${passed} 项，跳过 ${skipped} 项（跳过均为需 Boss 环境项，已如实标注）`);
} finally {
closeLibraryDb();
fs.rmSync(tmpDir, { recursive: true, force: true});
}
}

main().catch((err) => {
console.error('[失败]', err);
process.exitCode = 1;
});
