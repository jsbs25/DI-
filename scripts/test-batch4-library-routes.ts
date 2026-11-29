/**
 * 第 4 批（语言中心与图书馆断点）路由层测试：
 * - fileRef 文件上传打通（注入 resolveFilePath 后不再 501；他人文件区拒绝）
 * - reader-content 直读（章节+chunk 原文）
 * - OCR 触发接口（LIBRARY_TEST_OCR=1 时真跑扫描 PDF 全链路：202 → ready → 可检索）
 * - 图书馆桥听力落库（saveListeningMaterial → listMaterials 可见）
 * - 服务端 SRS：saveWord 自带释义 / listCards / deleteCard
 *
 * 运行：npx tsx scripts/test-batch4-library-routes.ts
 * 真 OCR：LIBRARY_TEST_OCR=1 npx tsx scripts/test-batch4-library-routes.ts
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch4-test-'));
process.env.EARTH_ONE_DATA_DIR = tmpDir;
process.env.ONE_LIBRARY_INTEL = '1';
process.env.ONE_LANGUAGE_INTEL = '1';

const { getLibraryDb, closeLibraryDb } = await import('../server/libraryIntel/db.ts');
const { ingestDocument } = await import('../server/libraryIntel/ingest.ts');
const { hybridSearch } = await import('../server/libraryIntel/search.ts');
const { createReadingAi } = await import('../server/libraryIntel/readingAi.ts');
const { createKnowledge } = await import('../server/libraryIntel/knowledge.ts');
const { createLearning } = await import('../server/libraryIntel/learning.ts');
const { createResearch } = await import('../server/libraryIntel/research.ts');
const { registerLibraryIntelRoutes } = await import('../server/libraryIntel/routes.ts');
const { renderPdfPages } = await import('../server/libraryIntel/pdfRender.ts');

let passed = 0;
function check(name: string, cond: boolean, detail = ''): void {
  assert.ok(cond, `${name}${detail ? ` —— ${detail}` : ''}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
}

/* ---------- 夹具：文本 PDF 与扫描（图片）PDF ---------- */

function buildTextPdf(text: string): Buffer {
  const content = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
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

async function buildScannedPdf(text: string): Promise<Buffer> {
  const rendered = await renderPdfPages(buildTextPdf(text), [1]);
  const png = rendered.pageImages.get(1)!;
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const img = await loadImage(png);
  const cnv = createCanvas(img.width, img.height);
  const cx = cnv.getContext('2d');
  cx.drawImage(img, 0, 0);
  const rgba = cx.getImageData(0, 0, img.width, img.height).data;
  const rgb = Buffer.alloc(img.width * img.height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2];
  }
  const imgStream = zlib.deflateSync(rgb);
  const contentStream = 'q 612 0 0 792 0 0 cm /Im1 Do Q';
  const objects: Array<Buffer | string> = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> >> >>',
    `<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream`,
    Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${imgStream.length} >>\nstream\n`, 'latin1'),
      imgStream,
      Buffer.from('\nendstream', 'latin1'),
    ]),
  ];
  let pdf = Buffer.from('%PDF-1.4\n', 'latin1');
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf = Buffer.concat([pdf, Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), typeof body === 'string' ? Buffer.from(body, 'latin1') : body, Buffer.from('\nendobj\n', 'latin1')]);
  });
  const xrefPos = pdf.length;
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) tail += `${String(off).padStart(10, '0')} 00000 n \n`;
  tail += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.concat([pdf, Buffer.from(tail, 'latin1')]);
}

/* ---------- 假上传区（模拟 server.ts 的 UPLOAD_DIR/<userId>/ 约定） ---------- */

const uploadRoot = path.join(tmpDir, 'uploads');
function saveUpload(userId: string, name: string, buf: Buffer): string {
  const dir = path.join(uploadRoot, userId);
  fs.mkdirSync(dir, { recursive: true });
  const attId = `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const filePath = path.join(dir, `${attId}_${name}`);
  fs.writeFileSync(filePath, buf);
  fs.writeFileSync(path.join(dir, `${attId}.json`), JSON.stringify({ id: attId, ownerId: userId, path: filePath, name }));
  return attId;
}
// 与 server.ts resolveLibraryFilePath 同口径的测试替身（att id + 归属校验 + 目录内校验）
function testResolveFilePath(fileRef: string, userId?: string): string | null {
  const ref = String(fileRef || '').trim();
  const uid = String(userId || '').trim();
  if (!ref || !uid) return null;
  if (/^att_[a-zA-Z0-9_-]{6,80}$/.test(ref)) {
    for (const owner of fs.readdirSync(uploadRoot)) {
      const metaPath = path.join(uploadRoot, owner, `${ref}.json`);
      if (!fs.existsSync(metaPath)) continue;
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
      if (meta.ownerId !== uid) return null;
      const resolved = path.resolve(String(meta.path || ''));
      const ownerDir = path.resolve(uploadRoot, owner);
      if (!resolved.startsWith(ownerDir + path.sep)) return null;
      return fs.existsSync(resolved) ? resolved : null;
    }
    return null;
  }
  if (ref.includes('/') || ref.includes('\\') || ref.includes('..')) return null;
  const direct = path.resolve(uploadRoot, uid, ref);
  return direct.startsWith(path.resolve(uploadRoot, uid) + path.sep) && fs.existsSync(direct) ? direct : null;
}

/* ---------- 起 HTTP 层 ---------- */

const db = await getLibraryDb();
const stubModel = async () => ({ success: true, content: '{}' });
const search = async (userId: string, q: string, opts?: object) => hybridSearch(db, userId, q, opts as never);
const readingAi = createReadingAi({ db, search, runModel: stubModel as never });
const knowledge = createKnowledge({ db, readingAi });
const learning = createLearning({ db, search, runModel: stubModel as never });
const research = createResearch({ db, search, runModel: stubModel as never });

const express = (await import('express')).default;
const app = express();
app.use(express.json({ limit: '20mb' }));
registerLibraryIntelRoutes(app, {
  getSessionUser: (req) => {
    const uid = String(req.headers['x-test-user'] || '');
    return uid ? { id: uid } : null;
  },
  db,
  search,
  services: { readingAi, knowledge, learning, research },
  ingest: async (input) => {
    const r = await ingestDocument(db, { ...input, embed: false } as never);
    return { docId: r.docId, deduped: r.deduped, status: r.status };
  },
  resolveFilePath: testResolveFilePath,
});
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const H = (uid: string) => ({ 'x-test-user': uid, 'Content-Type': 'application/json' });

const userA = 'batch4-user-a';
const userB = 'batch4-user-b';

try {
  console.log('[fileRef] 文件上传打通');
  const attA = saveUpload(userA, 'book-a.pdf', buildTextPdf('BatchFourKeywordAlpha page one'));
  const postA = await fetch(`${base}/api/library-intel/documents`, {
    method: 'POST',
    headers: H(userA),
    body: JSON.stringify({ title: '批次四测试书', format: 'pdf', fileRef: attA, fileName: 'book-a.pdf' }),
  });
  const postAJson = (await postA.json()) as { success?: boolean; document?: { id: string; status: string }; error?: string };
  check('fileRef 上传不再 501（201 入库）', postA.status === 201 && postAJson.success === true, `status=${postA.status} err=${postAJson.error || ''}`);
  check('文本 PDF 入库 ready', postAJson.document?.status === 'ready');
  const docA = postAJson.document!.id;

  const postB = await fetch(`${base}/api/library-intel/documents`, {
    method: 'POST',
    headers: H(userB),
    body: JSON.stringify({ title: '偷书', format: 'pdf', fileRef: attA, fileName: 'book-a.pdf' }),
  });
  check('他人 fileRef 被拒（501 定位不到）', postB.status === 501, `status=${postB.status}`);

  const postTraversal = await fetch(`${base}/api/library-intel/documents`, {
    method: 'POST',
    headers: H(userA),
    body: JSON.stringify({ title: '穿越', format: 'pdf', fileRef: '../../etc/passwd', fileName: 'x.pdf' }),
  });
  check('目录穿越 fileRef 被拒', postTraversal.status === 501, `status=${postTraversal.status}`);

  console.log('[reader-content] 阅读器直读');
  const rc = await fetch(`${base}/api/library-intel/documents/${docA}/reader-content`, { headers: H(userA) });
  const rcJson = (await rc.json()) as { chapters?: Array<{ text: string }> };
  check('reader-content 返回章节原文', rc.status === 200 && (rcJson.chapters?.[0]?.text || '').includes('BatchFourKeywordAlpha'));
  const rcB = await fetch(`${base}/api/library-intel/documents/${docA}/reader-content`, { headers: H(userB) });
  check('他人 reader-content → 404', rcB.status === 404);

  console.log('[OCR] 扫描件触发接口');
  const scanPdf = await buildScannedPdf('BatchFourScanKeyword page one');
  const attScan = saveUpload(userA, 'scan.pdf', scanPdf);
  const postScan = await fetch(`${base}/api/library-intel/documents`, {
    method: 'POST',
    headers: H(userA),
    body: JSON.stringify({ title: '扫描测试书', format: 'pdf', fileRef: attScan, fileName: 'scan.pdf' }),
  });
  const postScanJson = (await postScan.json()) as { document?: { id: string; status: string } };
  check('扫描 PDF 入库置 needs_ocr', postScanJson.document?.status === 'needs_ocr', `status=${postScanJson.document?.status}`);
  const scanDoc = postScanJson.document!.id;

  if (process.env.LIBRARY_TEST_OCR === '1') {
    const ocrRes = await fetch(`${base}/api/library-intel/documents/${scanDoc}/ocr`, {
      method: 'POST',
      headers: H(userA),
      body: JSON.stringify({ languages: ['eng'] }),
    });
    check('OCR 触发返回 202', ocrRes.status === 202, `status=${ocrRes.status}`);
    let finalStatus = '';
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const d = await fetch(`${base}/api/library-intel/documents/${scanDoc}`, { headers: H(userA) });
      const dj = (await d.json()) as { document?: { status: string } };
      finalStatus = dj.document?.status || '';
      if (finalStatus === 'ready' || finalStatus === 'failed' || finalStatus === 'needs_ocr') break;
    }
    check('OCR 跑完变 ready', finalStatus === 'ready', `final=${finalStatus}`);
    const hits = await hybridSearch(db, userA, 'BatchFourScanKeyword', { limit: 5, docIds: [scanDoc] });
    check('OCR 文本可检索', hits.length >= 1 && hits[0].citation.page === 1);
  } else {
    console.log('  SKIP 真 OCR（设 LIBRARY_TEST_OCR=1 跑）');
  }

  console.log('[听力落库] saveListeningMaterial');
  const { saveListeningMaterial, listMaterials } = await import('../server/languageIntel/listening.ts');
  const mat = saveListeningMaterial({
    userId: userA,
    lang: 'ar',
    kind: 'book',
    title: '《测试书》听力',
    sentences: ['أنا طالب في الجامعة.', 'أذهب إلى المكتبة في الصباح.'],
  });
  check('听力材料落库返回 id', Boolean(mat?.id));
  const mats = listMaterials(userA, 'ar');
  check('听力材料列表可见且 source=library', mats.some((m) => m.id === mat!.id && m.source === 'library'));

  console.log('[服务端 SRS] 自带释义/列表/删除');
  const vocab = await import('../server/languageIntel/vocabulary.ts');
  const saved = await vocab.saveWord(userA, 'en', 'serendipity', {
    definition: 'n. 意外发现珍宝的运气',
    pronunciation: '/ˌser.ənˈdɪp.ə.ti/',
    example: 'Finding that book was pure serendipity.',
  });
  check('saveWord 自带释义落库', saved.ok === true && saved.card.definition.includes('意外发现'));
  const listed = vocab.listCards(userA, 'en');
  check('listCards 能列出', listed.some((c) => c.word === 'serendipity'));
  check('deleteCard 本人可删', vocab.deleteCard(userA, saved.ok ? saved.card.id : '') === true);
  check('deleteCard 他人删不掉', vocab.deleteCard(userB, saved.ok ? saved.card.id : '') === false);

  console.log(`\n全部通过：${passed} 项`);
} finally {
  server.close();
  try {
    const { terminateOcrWorker } = await import('../server/libraryIntel/ocr.ts');
    await terminateOcrWorker(); // 不终止 worker 进程退不出来
  } catch {}
  closeLibraryDb();
  try {
    const { closeLanguageDb } = await import('../server/languageIntel/db.ts');
    closeLanguageDb?.();
  } catch {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
