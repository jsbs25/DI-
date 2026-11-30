/**
 * 验证：服务端 PDF 页渲染对 JBIG2 扫描页可解码（2026-11-30 OCR 兜底修复）。
 *
 * 背景：856 页阿拉伯语扫描书《تقريرات الرافعي》每页都是 JBIG2 压缩图。
 * pdf.js 在 Node 侧不带 wasmUrl 时 JBIG2 解码失败、整页空白；
 * pdfRender.ts 补上 wasm/cMap/字体路径后应能渲染出真实内容。
 *
 * 用法：OCR_TEST_PDF=/path/to/book.pdf npx tsx scripts/test-ocr-server-render-fallback.ts
 * 未提供样本时用内置生成的最小 PDF 走通渲染管线（不验证 JBIG2）。
 */
import fs from 'fs';
import { renderPdfPages } from '../server/libraryIntel/pdfRender.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAIL: ${msg}`);
}

async function main() {
  const samplePath = process.env.OCR_TEST_PDF || '';
  let buffer: Buffer;
  let pages: number[];
  if (samplePath && fs.existsSync(samplePath)) {
    buffer = fs.readFileSync(samplePath);
    pages = [8];
    console.log(`[sample] ${samplePath} (${buffer.length} bytes), rendering page 8`);
  } else {
    // Minimal 1-page PDF with text (no JBIG2) — pipeline smoke test only.
    const pdf = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 44>>stream
BT /F1 24 Tf 72 720 Td (ONE OCR fallback test) Tj ET
endstream
endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>`;
    buffer = Buffer.from(pdf, 'latin1');
    pages = [1];
    console.log('[sample] built-in minimal PDF, rendering page 1');
  }

  const t0 = Date.now();
  const { pageImages, pageCount } = await renderPdfPages(buffer, pages, 2);
  const elapsed = Date.now() - t0;
  console.log(`pageCount=${pageCount}, rendered=${pageImages.size}, elapsed=${elapsed}ms`);
  assert(pageCount >= 1, 'pageCount >= 1');
  assert(pageImages.size === pages.length, 'all requested pages rendered');

  for (const [pn, png] of pageImages) {
    assert(png.length > 1024, `page ${pn} PNG non-trivial (${png.length} bytes)`);
    // PNG signature
    assert(
      png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47,
      `page ${pn} is a PNG`
    );
    // Non-blank check: a blank white page compresses to a tiny PNG;
    // real scanned text pages are tens/hundreds of KB.
    assert(png.length > 8000, `page ${pn} looks non-blank (PNG ${png.length} bytes)`);
    console.log(`  page ${pn}: PNG ${png.length} bytes OK`);
  }
  console.log('PASS test-ocr-server-render-fallback');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
