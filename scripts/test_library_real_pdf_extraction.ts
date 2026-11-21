/**
 * Real-book extraction check for the Library text pipeline (no network, no user data).
 * Point LIBRARY_FIXTURE_DIR at a folder of real PDFs (not committed — copyright/size) and run:
 *   LIBRARY_FIXTURE_DIR=~/fixtures npx tsx scripts/test_library_real_pdf_extraction.ts [utilsDir]
 * Prints per-book page coverage, scanned/garbled pages and quality issues.
 */
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { assessBookTextQuality } from '../src/utils/bookText/quality.ts';

const dir = process.env.LIBRARY_FIXTURE_DIR;
if (!dir || !fs.existsSync(dir)) {
  console.log('test_library_real_pdf_extraction: SKIPPED (set LIBRARY_FIXTURE_DIR to a folder of real PDFs)');
  process.exit(0);
}
const utilsDir = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve('src/utils');
const { extractStructuredPdfPage } = await import(pathToFileURL(path.join(utilsDir, 'pdfEbookExtractor.ts')).href);
const maxPages = Number(process.env.LIBRARY_FIXTURE_MAX_PAGES || 40);

for (const name of fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.pdf')).sort()) {
  const data = new Uint8Array(fs.readFileSync(path.join(dir, name)));
  const task = getDocument({ data, useSystemFonts: false });
  const pdf = await task.promise;
  const pages = Math.min(pdf.numPages, maxPages);
  const texts: string[] = [];
  const scanned: number[] = [];
  const started = Date.now();
  for (let p = 1; p <= pages; p += 1) {
    const ep = await extractStructuredPdfPage(pdf as any, p);
    if (ep.isLikelyScanned || ep.plainText.trim().length < 24) scanned.push(p);
    else texts.push(ep.blocks.map((b: { text: string }) => b.text).join('\n\n'));
  }
  const all = texts.join('\n\n');
  const q = assessBookTextQuality(all);
  const digits = (all.match(/[0-9٠-٩]/g) || []).length;
  console.log(
    JSON.stringify({
      file: name,
      pages: `${pages}/${pdf.numPages}`,
      textPages: texts.length,
      scannedOrGarbled: scanned.length,
      chars: all.length,
      digits,
      script: q.dominantScript,
      grade: q.grade,
      issues: q.issues.map((i) => `${i.code}:${i.count}`),
      ms: Date.now() - started,
    })
  );
  if (process.env.LIBRARY_FIXTURE_DUMP) fs.writeFileSync(path.join(process.env.LIBRARY_FIXTURE_DUMP, `${name}.txt`), all);
  await task.destroy();
}
