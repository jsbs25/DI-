/**
 * 验证：OCR 接口在「浏览器没截到页图」时走服务端渲染兜底（2026-11-30）。
 *
 * - 已知 bookId + 空图 → 不再返回 400「缺少待识别的页面图像」：
 *   服务端从书库 PDF 渲染该页并送 OCR（沙箱无模型凭据时应为 503 可重试，
 *   有凭据时 200 出字；两种都证明渲染兜底已接通）。
 * - 未知 bookId + 空图 → 仍 400（无书可渲染，如实报错）。
 * - 流式接口同理：已知书应返回 SSE（text/event-stream），不是 400 JSON。
 *
 * 用法：OCR_TEST_PDF=/path/to/book.pdf npx tsx scripts/test-ocr-endpoint-server-fallback.ts
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAIL: ${msg}`);
}

const MINIMAL_PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 44>>stream
BT /F1 24 Tf 72 720 Td (ONE OCR fallback test) Tj ET
endstream
endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>`;

async function main() {
  // Temp cwd BEFORE importing the service (PDF_VAULT_DIR resolves from cwd).
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'one-ocr-test-'));
  const vault = path.join(tmp, 'data', 'pdfs');
  fs.mkdirSync(vault, { recursive: true });
  const samplePath = process.env.OCR_TEST_PDF || '';
  const pdfBytes =
    samplePath && fs.existsSync(samplePath)
      ? fs.readFileSync(samplePath)
      : Buffer.from(MINIMAL_PDF, 'latin1');
  fs.writeFileSync(path.join(vault, 'upload_testbook.pdf'), pdfBytes);
  process.chdir(tmp);
  console.log(`[setup] vault=${vault} pdf=${pdfBytes.length} bytes`);

  const express = (await import('express')).default;
  const { registerNoorIslamicLibraryRoutes } = await import(
    '../server/noorIslamicPdfService.ts'
  );

  const fakeStore: any = {
    books: [
      {
        id: 'book_pdf_testbook',
        title: 'OCR fallback test book',
        externalReadUrl: '/api/library/local-pdfs/upload_testbook.pdf',
        formatType: 'pdf',
      },
    ],
    addToBookShelf: () => ({}),
    saveToDisk: () => {},
  };
  const fakeUser: any = { id: 'test-user', username: 'tester' };

  const app = express();
  app.use(express.json({ limit: '32mb' }));
  registerNoorIslamicLibraryRoutes(app, fakeStore, () => fakeUser);

  const server = app.listen(0);
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}`;
  console.log(`[setup] listening on ${base}`);

  try {
    // 1) Known book, no image -> server render fallback must engage (not 400/401).
    const r1 = await fetch(`${base}/api/library/ai/ocr-page`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pageNumber: 1,
        bookId: 'book_pdf_testbook',
        fileHash: 'book_pdf_testbook',
        language: 'ar',
        bookTitle: 'OCR fallback test book',
      }),
    });
    const b1: any = await r1.json().catch(() => null);
    console.log(`[ocr-page known book] status=${r1.status} body=${JSON.stringify(b1)?.slice(0, 200)}`);
    assert(r1.status !== 400, 'known book + empty image must NOT 400 (server render fallback)');
    assert(r1.status !== 401, 'session user must pass auth');
    assert(
      r1.status === 200 || r1.status === 503,
      `expected 200 (AI ok) or 503 (AI unavailable in sandbox), got ${r1.status}`
    );
    if (r1.status === 200) {
      assert(typeof b1?.text === 'string' && b1.text.trim().length > 0, 'OCR returned text');
    }

    // 2) Unknown book, no image -> honest 400.
    const r2 = await fetch(`${base}/api/library/ai/ocr-page`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pageNumber: 1, bookId: 'book_pdf_unknown', fileHash: 'book_pdf_unknown' }),
    });
    console.log(`[ocr-page unknown book] status=${r2.status}`);
    assert(r2.status === 400, `unknown book + empty image must 400, got ${r2.status}`);

    // 3) Streaming endpoint, known book, no image -> SSE, not 400 JSON.
    const r3 = await fetch(`${base}/api/library/ai/ocr-page-stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pageNumber: 1,
        bookId: 'book_pdf_testbook',
        fileHash: 'book_pdf_testbook',
        language: 'ar',
        bookTitle: 'OCR fallback test book',
      }),
    });
    const ct3 = r3.headers.get('content-type') || '';
    const t3 = await r3.text();
    console.log(`[ocr-page-stream known book] status=${r3.status} ct=${ct3} body=${t3.slice(0, 200)}`);
    assert(r3.status === 200, `stream status 200, got ${r3.status}`);
    assert(ct3.includes('text/event-stream'), 'stream returns SSE');
    assert(t3.includes('data:'), 'stream emits SSE events');

    console.log('PASS test-ocr-endpoint-server-fallback');
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
