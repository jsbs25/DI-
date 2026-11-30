/**
 * 每小时检查 2026-11-30 18:28 图书馆深查修复测试（0228 #1/#2）：
 * 1) 9 个耗 AI 接口（translate-page/translate/deep-explain/book-qa/summarize/stream/ai-answer
 *    + ocr-page/ocr-page-stream）访客一律 401，登录用户空请求仍走原有 400 校验（不触发真实 AI 调用）。
 * 2) ebook-chapters 已有实质正文仅管理员可覆盖（409），单章截断 300K、全书总量 >10M 字拒（400），
 *    空书普通会员照常可写。
 * 运行：npx tsx scripts/test-hourly-1828-library-auth.ts
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'library-1828-auth-test-'));
process.env.EARTH_ONE_DATA_DIR = tmpDir;

const express = (await import('express')).default;
const { registerNoorIslamicLibraryRoutes } = await import('../server/noorIslamicPdfService.ts');

const longText = '正'.repeat(6000);
const stubStore: any = {
  books: [
    { id: 'book_empty', title: '空书', author: '作者', chapters: [] },
    { id: 'book_full', title: '有正文的书', author: '作者', chapters: [{ id: 'ch_1', title: '第一章', content: longText }] },
  ],
  addToBookShelf: (userId: string, bookId: string) => ({ userId, bookId }),
  saveToDisk: () => {},
};

const app = express();
app.use(express.json({ limit: '60mb' }));
registerNoorIslamicLibraryRoutes(app, stubStore, (req: any) => {
  const id = String(req.headers['x-test-user'] || '');
  if (!id) return undefined;
  return id === 'boss' ? ({ id, isBoss: true } as any) : ({ id } as any);
});

const server = app.listen(0);
await new Promise<void>((resolve) => server.once('listening', resolve));
const addr = server.address();
assert.ok(addr && typeof addr === 'object');
const base = `http://127.0.0.1:${addr.port}`;

let passed = 0;
function check(name: string, cond: boolean, detail = ''): void {
  assert.ok(cond, `${name}${detail ? ` —— ${detail}` : ''}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
}

async function call(method: string, url: string, user: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(user ? { 'x-test-user': user } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json: any = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json };
}

const AI_ROUTES = [
  '/api/library/ai/translate-page',
  '/api/library/ai/translate',
  '/api/library/ai/deep-explain',
  '/api/library/ai/book-qa',
  '/api/library/ai/summarize',
  '/api/library/ai/stream',
  '/api/search/ai-answer',
  // 2026-11-30 安全补全：OCR 两接口同补登录+日额度门
  '/api/library/ai/ocr-page',
  '/api/library/ai/ocr-page-stream',
];

for (const route of AI_ROUTES) {
  const guest = await call('POST', route, '', {});
  check(`访客 ${route} 被拒 401`, guest.status === 401, `status=${guest.status}`);
}
for (const route of AI_ROUTES) {
  const user = await call('POST', route, 'user_a', {});
  check(`登录用户 ${route} 过登录门（非 401）`, user.status !== 401, `status=${user.status}`);
}

// ebook-chapters：已有正文普通会员 409 且不覆盖；管理员可覆盖；空书普通会员可写；超长单章 400
const overwrite = await call('POST', '/api/library/books/book_full/ebook-chapters', 'user_a', {
  chapters: [{ title: '篡改章', content: '篡改内容' }],
});
check('普通会员覆盖已有正文被拒 409', overwrite.status === 409, `status=${overwrite.status}`);
check('覆盖被拒后原文未变', stubStore.books[1].chapters[0].content === longText);

const bossOverwrite = await call('POST', '/api/library/books/book_full/ebook-chapters', 'boss', {
  chapters: [{ title: '新第一章', content: '管理员重写的正文' }],
});
check('管理员可覆盖已有正文 200', bossOverwrite.status === 200 && bossOverwrite.json?.success === true, `status=${bossOverwrite.status}`);

const emptyWrite = await call('POST', '/api/library/books/book_empty/ebook-chapters', 'user_a', {
  chapters: [{ title: '第一章', content: '普通会员写入的正文' }],
});
check('普通会员写空书 200', emptyWrite.status === 200 && emptyWrite.json?.success === true, `status=${emptyWrite.status}`);

// 单章超长：main 口径为截断到 300K 保存（200），全书总量 >10M 字才拒（400）
const oversize = await call('POST', '/api/library/books/book_empty/ebook-chapters', 'boss', {
  chapters: [{ title: '超长章', content: 'x'.repeat(500_001) }],
});
check('单章超长被截断保存 200', oversize.status === 200 && oversize.json?.success === true, `status=${oversize.status}`);
check('单章截断到 300K', stubStore.books[0].chapters[0].content.length === 300_000, `len=${stubStore.books[0].chapters[0].content.length}`);

const hugeTotal = await call('POST', '/api/library/books/book_empty/ebook-chapters', 'boss', {
  chapters: Array.from({ length: 40 }, (_, i) => ({ title: `章${i + 1}`, content: 'y'.repeat(300_001) })),
});
check('全书总量超 10M 被拒 400', hugeTotal.status === 400, `status=${hugeTotal.status}`);

server.close();
console.log(`\ntest-hourly-1828-library-auth: ${passed} 项全部通过`);
process.exit(0);
