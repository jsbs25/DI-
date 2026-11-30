/**
 * OCR 速度实测（2026-11-30）：真书 856 页阿拉伯语扫描书，量服务端渲染耗时与图体积。
 * 沙箱无视觉模型凭据，模型 OCR 秒数测不了（生产 Boss 实测）；这里量渲染+缓存段。
 * 用法：OCR_TEST_PDF=/tmp/ocr-cmp/book-856.pdf npx tsx scripts/bench-ocr-render.ts
 */
import fs from 'node:fs';
import { renderPdfPages } from '../server/libraryIntel/pdfRender.ts';
import { renderServerPdfPageImage } from '../server/library/serverPdfPageRenderer.ts';

const pdfPath = process.env.OCR_TEST_PDF || '';
if (!pdfPath || !fs.existsSync(pdfPath)) {
  console.error('OCR_TEST_PDF not set or missing');
  process.exit(1);
}
const buffer = fs.readFileSync(pdfPath);
console.log(`book: ${pdfPath} (${buffer.length} bytes)`);

async function timeit(label: string, fn: () => Promise<any>) {
  const t0 = Date.now();
  const r = await fn();
  const ms = Date.now() - t0;
  console.log(`${label}: ${ms}ms`);
  return { r, ms };
}

// 1) pdfRender.ts (5150103 wasm fix), scale 2, pages 8/9/10 cold
const r1 = await timeit('renderPdfPages scale2 pages[8,9,10] cold', () => renderPdfPages(buffer, [8, 9, 10], 2));
for (const [p, img] of r1.r.pageImages) {
  console.log(`  page ${p}: ${img.length} bytes PNG`);
}

// 2) serverPdfPageRenderer (main), maxEdge 1100, page 8 cold then cached
const r2 = await timeit('renderServerPdfPageImage p8 maxEdge1100 cold', () =>
  renderServerPdfPageImage(pdfPath, 8, { maxEdge: 1100 })
);
console.log(`  p8: ${r2.r ? `${r2.r.buffer?.length ?? r2.r.dataUrl?.length} bytes ${r2.r.mimeType}` : 'NULL (render failed)'}`);
const r3 = await timeit('renderServerPdfPageImage p8 maxEdge1100 cached', () =>
  renderServerPdfPageImage(pdfPath, 8, { maxEdge: 1100 })
);
const r4 = await timeit('renderServerPdfPageImage p9 maxEdge1100 cold', () =>
  renderServerPdfPageImage(pdfPath, 9, { maxEdge: 1100 })
);
console.log(`  p9: ${r4.r ? `${r4.r.buffer?.length ?? r4.r.dataUrl?.length} bytes ${r4.r.mimeType}` : 'NULL (render failed)'}`);

// 3) smaller maxEdge for OCR speed comparison (model input size proxy)
const r5 = await timeit('renderServerPdfPageImage p10 maxEdge900 cold', () =>
  renderServerPdfPageImage(pdfPath, 10, { maxEdge: 900 })
);
console.log(`  p10@900: ${r5.r ? `${r5.r.buffer?.length ?? r5.r.dataUrl?.length} bytes ${r5.r.mimeType}` : 'NULL (render failed)'}`);

console.log('done');
process.exit(0);
