/**
 * 图书馆 AI 接口登录门 + ebook-chapters 归属校验测试（每小时检查 2026-11-30 02:28 轮发现）：
 * 7 个 noor 侧耗 AI 接口（translate-page/translate/deep-explain/book-qa/summarize/stream/search ai-answer）
 * 未登录一律 401；ebook-chapters 已有实质正文时非 Boss 409 拒覆盖，无正文书首次保存仍可。
 * 运行：npx tsx scripts/test-library-ai-auth-0228.ts
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'library-ai-auth-test-'));
process.env.EARTH_ONE_DATA_DIR = tmpDir;

const express = (await import('express')).default;
const { registerNoorIslamicLibraryRoutes } = await import('../server/noorIslamicPdfService.ts');

const longText = '正'.repeat(3000);
const stubStore: any = {
  books: [
    { id: 'book_empty', title: '无正文书', author: '作者', chapters: [] },
    { id: 'book_full', title: '已有正文书', author: '作者', chapters: [{ id: 'ch_1', title: '第一章', content: longText }] },
  ],
  saveToDisk: () => {},
};

const app = express();
app.use(express.json({ limit: '60mb' }));
registerNoorIslamicLibraryRoutes(app, stubStore, (req: any) => {
  const id = String(req.headers['x-test-user'] || '');
  return id ? ({ id, role: id === 'boss-1' ? 'boss' : 'member' } as any) : undefined;
});

const server = app.listen(0);
const port = (server.address() as any).port;
const base = `http://127.0.0.1:${port}`;

async function post(pathname: string, body: any, userId?: string) {
  const res = await fetch(`${base}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(userId ? { 'x-test-user': userId } : {}) },
    body: JSON.stringify(body),
  });
  return res.status;
}

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const aiRoutes = [
  '/api/library/ai/translate-page',
  '/api/library/ai/translate',
  '/api/library/ai/deep-explain',
  '/api/library/ai/book-qa',
  '/api/library/ai/summarize',
  '/api/library/ai/stream',
  '/api/search/ai-answer',
];
for (const route of aiRoutes) {
  const status = await post(route, { text: '测试', query: '测试' });
  check(`访客 ${route} 被拒 401`, status === 401);
}

// ebook-chapters：已有实质正文 + 非 Boss → 409，且正文未被覆盖
const conflict = await post('/api/library/books/book_full/ebook-chapters', { chapters: [{ content: '篡改内容' }] }, 'member-1');
check('非 Boss 覆盖已有正文书被拒 409', conflict === 409);
check('已有正文未被覆盖', stubStore.books[1].chapters[0].content === longText);

// 无正文书首次保存 → 200
const ok = await post('/api/library/books/book_empty/ebook-chapters', { chapters: [{ title: '第一章', content: '首次转换正文' }] }, 'member-1');
check('无正文书首次保存 200', ok === 200);
check('首次保存正文已写入', stubStore.books[0].chapters[0].content === '首次转换正文');

server.close();
console.log(`\ntest-library-ai-auth-0228: ${passed} 项全部通过`);
