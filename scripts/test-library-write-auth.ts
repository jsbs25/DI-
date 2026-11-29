/**
 * 旧图书馆写接口登录校验路由测试（每小时检查 2026-11-29 17:28 轮，图书馆深查发现）：
 * 此前访客可直接 POST 上传文件注入全站公开书单、改写任意书章节、触发目录刷新、
 * 白嫖 AI 接口、往共享 guest 生词桶写数据。修复后这些写接口未登录一律 401，
 * 登录用户行为不变。
 * 运行：npx tsx scripts/test-library-write-auth.ts
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'library-write-auth-test-'));
process.env.EARTH_ONE_DATA_DIR = tmpDir;

const express = (await import('express')).default;
const { registerNoorIslamicLibraryRoutes } = await import('../server/noorIslamicPdfService.ts');

// 最小 store 桩：本测试只验登录门，登录后仅走生词落盘（文件型，不碰 store 业务方法）。
const stubStore: any = {
  books: [{ id: 'book_test_1', title: '测试书', author: '作者', chapters: [] }],
  addToBookShelf: (userId: string, bookId: string) => ({ userId, bookId }),
  saveToDisk: () => {},
};

const app = express();
app.use(express.json({ limit: '60mb' }));
registerNoorIslamicLibraryRoutes(app, stubStore, (req: any) => {
  const id = String(req.headers['x-test-user'] || '');
  return id ? ({ id } as any) : undefined;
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

const tinyTxtB64 = Buffer.from('hello library', 'utf8').toString('base64');

// 访客：全部写接口 401，且不落盘、不注入书单
const guestUpload = await call('POST', '/api/library/upload-pdf', '', {
  title: '访客注入书', filename: 'evil.txt', fileBase64: tinyTxtB64,
});
check('访客 upload-pdf 被拒 401', guestUpload.status === 401, `status=${guestUpload.status}`);
check('访客上传未注入全站书单', stubStore.books.length === 1);

const guestChapters = await call('POST', '/api/library/books/book_test_1/ebook-chapters', '', {
  chapters: [{ title: '篡改章', content: '篡改内容' }],
});
check('访客 ebook-chapters 被拒 401', guestChapters.status === 401, `status=${guestChapters.status}`);
check('访客改写未生效（章节仍为空）', stubStore.books[0].chapters.length === 0);

const guestSave = await call('POST', '/api/library/islamic/save-to-shelf', '', { title: 'x', pdfUrl: 'https://example.com/a.pdf' });
check('访客 save-to-shelf 被拒 401', guestSave.status === 401, `status=${guestSave.status}`);

const guestRefresh = await call('POST', '/api/library/daily-catalog/refresh', '', {});
check('访客 daily-catalog/refresh 被拒 401', guestRefresh.status === 401, `status=${guestRefresh.status}`);

const guestLookup = await call('POST', '/api/library/ai/lookup-word', '', { word: 'hello' });
check('访客 ai/lookup-word 被拒 401', guestLookup.status === 401, `status=${guestLookup.status}`);

const guestVocab = await call('POST', '/api/library/vocabulary', '', { word: 'hello', meaning: '你好' });
check('访客 vocabulary 写入被拒 401', guestVocab.status === 401, `status=${guestVocab.status}`);

const guestVocabDel = await call('DELETE', '/api/library/vocabulary/voc_x', '');
check('访客 vocabulary 删除被拒 401', guestVocabDel.status === 401, `status=${guestVocabDel.status}`);

// 登录用户：生词写入照常可用，且归属本人
const userVocab = await call('POST', '/api/library/vocabulary', 'user_a', { word: 'hello', meaning: '你好' });
check('登录用户 vocabulary 写入 200', userVocab.status === 200 && userVocab.json?.success === true, `status=${userVocab.status}`);
check('生词归属登录账号', userVocab.json?.item?.userId === 'user_a');

const userList = await call('GET', '/api/library/vocabulary', 'user_a');
check('登录用户能读到自己的生词', userList.status === 200 && (userList.json?.items || []).some((v: any) => v.word === 'hello'));

server.close();
console.log(`\ntest-library-write-auth: ${passed} 项全部通过`);
process.exit(0);
