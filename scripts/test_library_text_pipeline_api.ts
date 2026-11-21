/**
 * Library 2.0 text-pipeline API regression (isolated temp data file + temp PDF vault; no network,
 * no user data). Covers encoding-aware TXT import, original-file preservation, traceable
 * textProcessing records, the OCR text layer, and original-PDF retention after conversion.
 * Run: npx tsx scripts/test_library_text_pipeline_api.ts
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

async function getAvailablePort(): Promise<number> {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

function gbkEncode(text: string): Buffer {
  const dec = new TextDecoder('gb18030');
  const map = new Map<string, number[]>();
  for (let hi = 0xa1; hi <= 0xf7; hi += 1)
    for (let lo = 0xa1; lo <= 0xfe; lo += 1) {
      const ch = dec.decode(new Uint8Array([hi, lo]));
      if (!map.has(ch)) map.set(ch, [hi, lo]);
    }
  const out: number[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) out.push(cp);
    else out.push(...(map.get(ch) || (() => { throw new Error(`cannot encode ${ch}`); })()));
  }
  return Buffer.from(out);
}

function minimalPdf(): Buffer {
  const body = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
  return Buffer.from(body + '%'.repeat(600) + '\n');
}

async function main() {
  const testDir = fs.mkdtempSync(path.join(tmpdir(), 'earth-one-text-pipeline-'));
  const vaultDir = path.join(testDir, 'vault');
  const port = await getAvailablePort();
  const base = `http://127.0.0.1:${port}`;
  let output = '';
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      EARTH_ONE_DATA_FILE: path.join(testDir, 'server_data.json'),
      EARTH_ONE_PDF_VAULT_DIR: vaultDir,
      EARTH_ONE_SKIP_BOOK_HARVEST: 'true',
      GEMINI_API_KEY: '',
      OPENAI_API_KEY: '',
      ANTHROPIC_API_KEY: '',
      DEEPSEEK_API_KEY: '',
      CUSTOM_API_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (c) => { output = (output + c).slice(-8000); });
  child.stderr?.on('data', (c) => { output = (output + c).slice(-8000); });

  let passed = 0;
  const check = (cond: unknown, name: string) => { assert.ok(cond, name); passed += 1; };
  const post = async (p: string, body: unknown, token?: string) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = await fetch(base + p, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    return { status: r.status, body: await r.json().catch(() => ({})) as any };
  };
  const get = async (p: string) => {
    const r = await fetch(base + p, { signal: AbortSignal.timeout(20000) });
    return { status: r.status, body: await r.json().catch(() => ({})) as any };
  };

  try {
    for (let i = 0; i < 240; i += 1) {
      try { if ((await fetch(`${base}/api/library/connectors`)).ok) break; } catch {}
      await sleep(500);
    }

    // 1. GBK TXT import: decoded correctly, author text untouched, original kept byte-for-byte.
    const zh = '第一章 天下大势\n\n话说天下大势，分久必合，合久必分。公元184年（甲子）起事。\n\n12\n\n注①：见第3页。';
    const gbk = gbkEncode(zh);
    const txt = await post('/api/library/islamic/upload-pdf', { fileBase64: gbk.toString('base64'), filename: 'sanguo.txt', title: '三国测试' });
    check(txt.status === 200 && txt.body.success, 'TXT upload succeeds');
    const tp = txt.body.book.textProcessing;
    check(tp?.encoding === 'gb18030' && tp.decodeReplacementCount === 0, 'GBK detected without replacement chars');
    const content = txt.body.book.chapters.map((c: any) => c.content).join('\n\n');
    check(content.includes('公元184年（甲子）') && content.includes('注①：见第3页。') && /(^|\n)12(\n|$)/.test(content), 'digits, circled numbers, full-width punctuation and numeric lines preserved');
    const original = path.join(vaultDir, tp.originalFile.filename);
    check(fs.existsSync(original) && fs.readFileSync(original).equals(gbk), 'original TXT bytes preserved');
    check(tp.originalFile.sha1 === crypto.createHash('sha1').update(gbk).digest('hex'), 'original sha1 recorded');
    check(tp.quality?.grade === 'good' && Array.isArray(tp.cleanOperations), 'quality report + clean operations recorded');

    // 2. PDF upload with pre-converted chapters: original PDF kept, record attached.
    const fixture = process.env.LIBRARY_FIXTURE_DIR && fs.existsSync(path.join(process.env.LIBRARY_FIXTURE_DIR, 'en.pdf'))
      ? fs.readFileSync(path.join(process.env.LIBRARY_FIXTURE_DIR, 'en.pdf'))
      : minimalPdf();
    const pdfUp = await post('/api/library/islamic/upload-pdf', {
      fileBase64: fixture.toString('base64'),
      filename: 'paper.pdf',
      title: 'PDF Test',
      pageCount: 1,
      cleanPages: 1,
      chapters: [{ id: 'ch_1', title: 'Intro', content: 'Attention (Vaswani 2017) uses E=mc² style notation [12].' }],
    });
    check(pdfUp.status === 200 && pdfUp.body.success, 'PDF upload succeeds');
    const pdfBook = pdfUp.body.book;
    check(pdfBook.chapters[0].content.includes('E=mc²') && pdfBook.chapters[0].content.includes('[12]'), 'PDF chapter text preserved');
    const storedPdf = path.join(vaultDir, pdfBook.textProcessing.originalFile.filename);
    check(fs.readFileSync(storedPdf).equals(fixture), 'original PDF bytes preserved');
    check(/\/api\/library\/local-pdfs\/.+\.pdf$/.test(pdfBook.externalReadUrl), 'original PDF URL kept on the book');

    // 3. OCR text layer persistence.
    check((await post(`/api/library/books/${pdfBook.id}/ocr-layer`, { pageNumber: 1, text: 'x' })).status === 401, 'anonymous OCR write rejected');
    // Registration verifies the e-mail domain's MX record (DNS only); the account lives in the temp store.
    const account = await post('/api/auth/register', {
      email: `earthone.ocr.layer.test.${Date.now()}@gmail.com`,
      password: 'ocr-layer-test-password',
      displayName: 'Synthetic OCR Reader',
    });
    const token = account.body.token as string | undefined;
    if (!token) {
      console.log(`OCR layer authenticated checks SKIPPED (registration unavailable: ${account.status} ${account.body.error || ''})`);
    } else {
      check((await post(`/api/library/books/${pdfBook.id}/ocr-layer`, { pageNumber: 0, text: 'x' }, token)).status === 400, 'invalid OCR page rejected');
      check((await post('/api/library/books/does-not-exist/ocr-layer', { pageNumber: 1, text: 'x' }, token)).status === 404, 'unknown book rejected');
      const ocrText = '## باب العلم\n\nقال رسول الله ﷺ: طلب العلم فريضة (١).';
      const saved = await post(`/api/library/books/${pdfBook.id}/ocr-layer`, { pageNumber: 1, text: ocrText }, token);
      check(saved.status === 200 && saved.body.success, 'OCR page saved');
      const layer = await get(`/api/library/books/${pdfBook.id}/ocr-layer`);
      check(layer.body.pages?.['1']?.text === ocrText && layer.body.pages['1'].engine, 'OCR text stored verbatim with provenance');
      check(!('savedBy' in layer.body.pages['1']), 'OCR layer GET does not expose reader identity');
    }
    check(fs.readFileSync(storedPdf).equals(fixture), 'OCR layer does not touch the original PDF');

    // 4. Whole-book conversion keeps the original PDF reachable.
    const conv = await post(`/api/library/books/${pdfBook.id}/ebook-chapters`, { chapters: [{ title: 'One', content: 'Converted text 2024 (٣).' }] });
    check(conv.status === 200 && conv.body.success !== false, 'ebook conversion saved');
    const after = await get(`/api/library/books/${pdfBook.id}`);
    const afterBook = after.body.book || after.body;
    check(afterBook.externalReadUrl === pdfBook.externalReadUrl && afterBook.textProcessing?.sourceFormat === 'pdf', 'original PDF URL and record survive conversion');
    check(afterBook.textProcessing?.originalFile?.sha1 === pdfBook.textProcessing.originalFile.sha1, 'original-file provenance survives conversion');
    check(fs.readFileSync(storedPdf).equals(fixture), 'original PDF still intact after conversion');

    console.log(`test_library_text_pipeline_api: ${passed} passed, 0 failed (isolated temp data + vault)`);
  } catch (err) {
    console.error('test_library_text_pipeline_api failed:', err);
    console.error(output.slice(-3000));
    process.exitCode = 1;
  } finally {
    child.kill('SIGTERM');
    await Promise.race([once(child, 'exit'), sleep(3000)]);
    if (child.exitCode === null) child.kill('SIGKILL');
    fs.rmSync(testDir, { recursive: true, force: true });
  }
}

void main();
