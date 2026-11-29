/**
 * 语言中心考试 · 试卷归属隔离路由测试（每小时检查 2026-11-29 16:28 轮发现）：
 * 交卷必须同账号；他人拿 paperId 交卷应 404 且不消费试卷、不产生他人成绩。
 * 运行：npx tsx scripts/test-exam-paper-owner.ts
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exam-owner-test-'));
process.env.EARTH_ONE_DATA_DIR = tmpDir;

const express = (await import('express')).default;
const { registerLanguageExamRoutes, listExamRecords } = await import('../server/languageExam.ts');

const app = express();
app.use(express.json());
registerLanguageExamRoutes(app, {
  getSessionUser: (req) => {
    const id = String(req.headers['x-test-user'] || '');
    return id ? { id } : null;
  },
  verifyMutationOrigin: () => true,
});

const server = app.listen(0);
await new Promise<void>((resolve) => server.once('listening', resolve));
const addr = server.address();
assert.ok(addr && typeof addr === 'object');
const base = `http://127.0.0.1:${addr.port}`;

async function call(method: string, url: string, user: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-test-user': user },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as any };
}

let passed = 0;
function check(name: string, cond: boolean, detail = ''): void {
  assert.ok(cond, `${name}${detail ? ` —— ${detail}` : ''}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
}

try {
  // A 生成试卷（本地无模型密钥时降级题库，仍应 200）
  const gen = await call('POST', '/api/language-exam/generate', 'userA', { language: 'ar', level: 'beginner' });
  check('A 生成试卷 200', gen.status === 200 && gen.json?.success === true, JSON.stringify(gen.json).slice(0, 200));
  const paperId = String(gen.json.paper.id);
  check('下发题目不带答案', gen.json.paper.questions.every((q: any) => q.answerIndex === undefined && q.answerText === undefined));

  // B 拿 A 的 paperId 交卷 → 404，不消费、不留 B 的成绩
  const steal = await call('POST', '/api/language-exam/submit', 'userB', { paperId, answers: {}, durationSec: 10 });
  check('B 交 A 的卷被拒 404', steal.status === 404 && steal.json?.success === false);
  check('B 无成绩记录', listExamRecords('userB').length === 0);

  // A 本人交卷 → 200，成绩记在 A 名下（证明 B 的尝试没把卷消费掉）
  const own = await call('POST', '/api/language-exam/submit', 'userA', { paperId, answers: {}, durationSec: 10 });
  check('A 本人交卷 200', own.status === 200 && own.json?.success === true, JSON.stringify(own.json).slice(0, 200));
  check('成绩记在 A 名下', listExamRecords('userA').length === 1 && own.json.record.userId === 'userA');

  // 交过后重复交 → 404
  const again = await call('POST', '/api/language-exam/submit', 'userA', { paperId, answers: {}, durationSec: 10 });
  check('重复交卷 404', again.status === 404);

  console.log(`\n全部 ${passed} 项通过`);
} finally {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
