/**
 * One Browser 自测（任务 D）：快照提取 / 密码不泄露 / 拦截检测 / 任务记录生命周期 /
 * 无头降级形状 / snapshotUrl 注入抓取。全部离线，不发真网络请求。
 * 运行：npx tsx scripts/test_oai_browser.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { extractPageSnapshot, detectBlockedHint } from '../server/agentBrowser/snapshot.ts';
import { AgentBrowserTaskStore } from '../server/agentBrowser/browserTasks.ts';
import { detectHeadless, headlessScreenshot, headlessRenderSnapshot } from '../server/agentBrowser/headless.ts';
import { snapshotUrl } from '../server/agentBrowser/index.ts';

let passed = 0;
function ok(cond: unknown, label: string): void {
  assert.ok(cond, label);
  passed += 1;
  console.log(`  ✓ ${label}`);
}

const FIXTURE_HTML = `<!DOCTYPE html>
<html><head><title>示例学习页 &amp; 课程</title><style>.x{color:red}</style></head>
<body>
<h1>欢迎来到示例站</h1>
<p>这是一段正文，介绍课程安排与报名方式。</p>
<script>var secret = "should-not-appear";</script>
<a href="/course/1">第一课：入门</a>
<a href="https://example.org/about">关于我们</a>
<a href="javascript:void(0)">无效链接应跳过</a>
<a href="#top">锚点应跳过</a>
<form action="/login" method="post">
  <label for="u">用户名</label>
  <input id="u" name="username" type="text" required placeholder="请输入用户名">
  <label for="p">密码</label>
  <input id="p" name="password" type="password" required value="my-real-password-123">
  <input type="hidden" name="csrf" value="token-should-skip">
  <button type="submit">登录</button>
</form>
<form action="/search" method="get">
  <input name="q" type="search" aria-label="搜索关键词">
  <input type="submit" value="搜索">
</form>
<button id="more">加载更多</button>
<img src="/img/banner.png" alt="课程横幅">
<img src="data:image/png;base64,AAAA" alt="应跳过的数据图">
</body></html>`;

const BLOCKED_HTML = `<html><head><title>Just a moment...</title></head>
<body><h1>Checking your browser before accessing</h1><p>Please complete the captcha to verify you are human.</p></body></html>`;

async function main(): Promise<void> {
  console.log('[1] 快照结构与 ref 编号');
  const snap = extractPageSnapshot(FIXTURE_HTML, 'https://example.com/home', { status: 200 });
  ok(snap.title === '示例学习页 & 课程', `标题解码正确（${snap.title}）`);
  ok(snap.url === 'https://example.com/home', 'url 回填');
  ok(snap.textSummary.includes('欢迎来到示例站'), '正文摘要含正文');
  ok(!snap.textSummary.includes('should-not-appear'), '脚本内容不进正文');
  ok(snap.links.length === 2, `链接 2 条（实得 ${snap.links.length}）`);
  ok(snap.links[0].href === 'https://example.com/course/1', '相对链接已解析为绝对地址');
  ok(snap.links[0].text === '第一课：入门', '链接文字正确');
  ok(snap.forms.length === 2, `表单 2 个（实得 ${snap.forms.length}）`);
  const login = snap.forms[0];
  ok(login.action === 'https://example.com/login' && login.method === 'post', '登录表单 action/method 正确');
  ok(login.fields.length === 2, `登录表单字段 2 个（hidden 已跳过，实得 ${login.fields.length}）`);
  ok(login.fields[0].name === 'username' && login.fields[0].label === '用户名' && login.fields[0].required === true, '用户名字段名/标签/必填正确');
  ok(login.fields[1].type === 'password' && login.fields[1].isPassword === true, '密码字段标记 isPassword');
  ok(login.hasPassword === true, '表单 hasPassword=true');
  ok(snap.forms[1].fields[0].label === '搜索关键词', 'aria-label 作为字段标签');
  ok(snap.buttons.some((b) => b.text === '登录'), 'button 元素被收录');
  ok(snap.buttons.some((b) => b.text === '搜索'), 'submit input 作为按钮收录');
  ok(snap.buttons.some((b) => b.text === '加载更多'), '普通按钮收录');
  ok(snap.images.length === 1 && snap.images[0].alt === '课程横幅', '图片收录且 data: 图跳过');

  const allRefs = [
    ...snap.links.map((x) => x.ref),
    ...snap.forms.flatMap((f) => [f.ref, ...f.fields.map((x) => x.ref)]),
    ...snap.buttons.map((x) => x.ref),
    ...snap.images.map((x) => x.ref),
  ];
  ok(allRefs.every((r) => /^e\d+$/.test(r)), 'ref 均为 e+数字');
  ok(new Set(allRefs).size === allRefs.length, `ref 全局唯一（共 ${allRefs.length} 个）`);
  const nums = allRefs.map((r) => Number(r.slice(1))).sort((a, b) => a - b);
  ok(nums[0] === 1 && nums[nums.length - 1] === nums.length, 'ref 从 e1 连续编号');

  console.log('[2] 密码不泄露');
  const serialized = JSON.stringify(snap);
  ok(!serialized.includes('my-real-password-123'), '快照 JSON 不含密码值');
  ok(!serialized.includes('token-should-skip'), '快照 JSON 不含 hidden 字段值');
  ok(snap.meta.blockedHint === undefined, '正常页面无 blockedHint');

  console.log('[3] 拦截页检测');
  const blocked = extractPageSnapshot(BLOCKED_HTML, 'https://blocked.example/', { status: 200 });
  ok(typeof blocked.meta.blockedHint === 'string' && blocked.meta.blockedHint.length > 0, `拦截页命中 blockedHint（${blocked.meta.blockedHint}）`);
  ok((detectBlockedHint('<html></html>', 403) || '').includes('403'), '403 状态命中提示');
  ok((detectBlockedHint('<p>请完成人机验证</p>') || '').includes('人机验证'), '中文验证文案命中');
  ok(detectBlockedHint('<html><body>正常内容</body></html>', 200) === undefined, '正常页面不误报');

  console.log('[4] 任务记录生命周期（临时 DB）');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oai-browser-test-'));
  const store = new AgentBrowserTaskStore(path.join(tmpDir, 'test.db'));
  const task = store.createTask({ userId: 'u1', action: 'snapshot', url: 'https://example.com/' });
  ok(task.status === 'running' && task.id.startsWith('abt_'), 'createTask 初始 running');
  const afterStep = store.appendStep(task.id, { action: 'fetch', ok: true, detail: '状态 200', durationMs: 123 });
  ok(afterStep?.steps.length === 1 && afterStep.steps[0].durationMs === 123, 'appendStep 追加回执');
  const finished = store.finishTask(task.id, { ok: true, detail: '已提取快照' });
  ok(finished?.status === 'succeeded' && finished.finishedAt !== null && typeof finished.durationMs === 'number', 'finishTask 成功收尾');
  const task2 = store.createTask({ userId: 'u1', action: 'screenshot', url: 'https://x.example/' });
  const failed = store.finishTask(task2.id, { ok: false, detail: '无头不可用' });
  ok(failed?.status === 'failed', '失败任务状态 failed');
  const mine = store.listTasks({ userId: 'u1' });
  ok(mine.length === 2, `listTasks 按用户过滤（${mine.length} 条）`);
  ok(store.listTasks({ userId: 'nobody' }).length === 0, '他人任务不可见');
  ok(store.getTask(task.id)?.detail === '已提取快照', 'getTask 可查回');
  ok(store.getTask('abt_missing') === undefined, '不存在的任务返回 undefined');
  store.close();

  console.log('[5] 无头层降级形状');
  const cap = detectHeadless();
  ok(typeof cap.available === 'boolean' && typeof cap.reason === 'string' && cap.reason.length > 0, `detectHeadless 形状正确（available=${cap.available}）`);
  if (!cap.available) {
    const shot = await headlessScreenshot('https://example.com/');
    ok(shot.available === false && typeof shot.reason === 'string' && !shot.imageBase64, '截图不可用时诚实降级（无伪造图片）');
    const render = await headlessRenderSnapshot('https://example.com/');
    ok(render.available === false && typeof render.reason === 'string' && !render.snapshot, '真渲染不可用时诚实降级');
  } else {
    console.log('  （本机有无头浏览器，跳过降级断言）');
  }

  console.log('[6] snapshotUrl 纯函数版（注入假 fetch）');
  const fakeFetch = (async () => new Response(FIXTURE_HTML, { status: 200 })) as unknown as typeof fetch;
  const r = await snapshotUrl('https://example.com/home', { fetchImpl: fakeFetch });
  ok(r.ok && r.snapshot?.title === '示例学习页 & 课程', 'snapshotUrl 抓取+提取成功');
  const bad = await snapshotUrl('ftp://example.com/file');
  ok(!bad.ok && typeof bad.error === 'string', '非 http 协议被拒绝');
  const failFetch = (async () => { throw new Error('network down'); }) as unknown as typeof fetch;
  const failed2 = await snapshotUrl('https://example.com/', { fetchImpl: failFetch });
  ok(!failed2.ok && (failed2.error || '').includes('抓取失败'), '网络失败返回 ok:false 不抛异常');

  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log(`\n全部通过：${passed} 项断言`);
}

main().catch((err) => {
  console.error('测试失败：', err);
  process.exit(1);
});
