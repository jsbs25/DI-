/**
 * 小浏览器第三轮升级 E2E（真 Chromium）：拦截器命令通道全套动作实测。
 * 背景：拦截器脚本此前因模板字面量反斜杠未转义带 SyntaxError、从未真正执行；
 * 本测试在真浏览器里验证修复后命令通道真回执（fill 回读/click 自动等待/新动作）。
 */
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright-core';
import { rewriteProxiedHtml } from '../server/browserProxy.ts';

const TEST_PAGE = `<!DOCTYPE html><html lang="zh-CN"><head><title>表单测试页</title></head><body>
<h1>测试标题</h1>
<form id="f1" onsubmit="event.preventDefault(); document.title='submitted-ok';">
  <label for="name">姓名</label><input id="name" name="name" type="text">
  <label for="pw">密码</label><input id="pw" name="pw" type="password">
  <label for="reject">拒绝框</label><input id="reject" name="reject" type="text" oninput="this.value=''">
  <label for="sel">城市</label>
  <select id="sel" name="city"><option value="">请选择</option><option value="amman">安曼</option><option value="beijing">北京</option></select>
  <label><input id="chk" name="agree" type="checkbox"> 同意条款</label>
  <button type="submit" id="submitBtn">提交表单</button>
</form>
<button id="plainBtn" onclick="document.title='plain-clicked'">普通按钮</button>
<img src="https://img.example.com/pic.png" alt="测试图">
<video src="https://vid.example.com/movie.mp4" poster="https://img.example.com/poster.png"></video>
<div id="late"></div>
<script>
  setTimeout(function () {
    var d = document.createElement('div');
    d.id = 'lateContent';
    d.textContent = '迟到内容出现了';
    document.getElementById('late').appendChild(d);
    var b = document.createElement('button');
    b.id = 'lateBtn';
    b.textContent = '迟到按钮';
    b.onclick = function () { document.title = 'late-clicked'; };
    document.body.appendChild(b);
  }, 1200);
  if (navigator.serviceWorker) { navigator.serviceWorker.register('/sw.js').then(function(){ document.title = document.title; }); }
</script>
</body></html>`;

const PARENT_PAGE = `<!DOCTYPE html><html><head><title>parent</title></head><body>
<iframe id="fr" sandbox="allow-scripts allow-forms allow-popups allow-presentation" src="/proxied-test" style="width:800px;height:600px"></iframe>
<script>
  window.__receipts = {};
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (d && d.type === 'one-ai-browser-cmd-result' && d.requestId) window.__receipts[d.requestId] = d;
    if (d && d.type === 'one-ai-browser-ws') window.__wsHost = d.host;
  });
  window.__send = function (action, params) {
    var id = 'r_' + Math.random().toString(36).slice(2, 9);
    document.getElementById('fr').contentWindow.postMessage(Object.assign({ type: 'one-ai-browser-cmd', requestId: id, action: action }, params || {}), '*');
    return id;
  };
</script>
</body></html>`;

const app = express();
app.get('/parent', (_req, res) => res.type('text/html').send(PARENT_PAGE));
app.get('/proxied-test', (_req, res) => {
  res.type('text/html').send(rewriteProxiedHtml(TEST_PAGE, 'https://example.com/test', '/api/browser/page', 'tok', 'desktop'));
});
const server = app.listen(0);
const port = (server.address() as AddressInfo).port;

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
page.on('pageerror', (err) => console.log('  [pageerror]', String(err).slice(0, 160)));
await page.goto(`http://127.0.0.1:${port}/parent`);
await page.waitForTimeout(800);

let passed = 0;
async function cmd(action: string, params: Record<string, unknown> = {}, timeoutMs = 6000): Promise<any> {
  const id = await page.evaluate(([a, p]) => (window as any).__send(a, p), [action, params] as const);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = await page.evaluate((rid) => (window as any).__receipts[rid] || null, id);
    if (r) return r;
    await page.waitForTimeout(150);
  }
  throw new Error(`命令 ${action} 超时无回执`);
}
function ok(name: string, cond: boolean, extra?: string) {
  assert.ok(cond, `${name}${extra ? ` — ${extra}` : ''}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const snap = await cmd('snapshot');
ok('snapshot 回执 ok', snap.ok === true);
ok('snapshot 含表单详情', Array.isArray(snap.data.forms) && snap.data.forms[0].fieldCount >= 5, JSON.stringify(snap.data.forms).slice(0, 120));
ok('snapshot 含媒体清单', snap.data.media && snap.data.media.videos.length >= 1 && snap.data.media.images.length >= 1);
ok('snapshot 含 truncated/lang/scrollY', snap.data.truncated && snap.data.lang === 'zh-CN' && typeof snap.data.scrollY === 'number');

const nameIdx = snap.data.inputs.findIndex((i: any) => i.name === 'name');
const fill1 = await cmd('fill', { index: nameIdx, value: '张三' });
ok('fill 普通框回读一致 ok', fill1.ok === true && fill1.data.readback === '张三', JSON.stringify(fill1.data));

const rejectIdx = snap.data.inputs.findIndex((i: any) => i.name === 'reject');
const fill2 = await cmd('fill', { index: rejectIdx, value: 'abc' });
ok('fill 拒绝框回读不一致 → 如实报失败', fill2.ok === false, JSON.stringify(fill2.data));

const pwIdx = snap.data.inputs.findIndex((i: any) => i.name === 'pw');
const fill3 = await cmd('fill', { index: pwIdx, value: 'secret123' });
ok('fill 密码框只回读长度不回传值', fill3.ok === true && fill3.data.length === 9 && !JSON.stringify(fill3.data).includes('secret123'), JSON.stringify(fill3.data));

const selIdx = snap.data.inputs.findIndex((i: any) => i.name === 'city');
const sel1 = await cmd('selectOption', { index: selIdx, optionText: '安曼' });
ok('selectOption 按文字选并回读', sel1.ok === true && sel1.data.value === 'amman', JSON.stringify(sel1.data));

const chkIdx = snap.data.inputs.findIndex((i: any) => i.name === 'agree');
const chk1 = await cmd('toggleCheck', { index: chkIdx });
ok('toggleCheck 勾选回读', chk1.ok === true && chk1.data.checked === true, JSON.stringify(chk1.data));

const clickLate = await cmd('click', { text: '迟到按钮' }, 6000);
ok('click 自动等待迟到元素并点击', clickLate.ok === true, JSON.stringify(clickLate));

const wait1 = await cmd('waitFor', { text: '迟到内容出现了', timeoutMs: 5000 }, 8000);
ok('waitFor 等到迟到文字', wait1.ok === true && String(wait1.data.matched).includes('迟到内容'), JSON.stringify(wait1.data));

const media = await cmd('getMedia');
ok('getMedia 列出视频与图片', media.ok === true && media.data.videos.length >= 1 && media.data.images.length >= 1);

const save = await cmd('savePage');
ok('savePage 拿到正文与标题', save.ok === true && String(save.data.text).includes('测试标题') && typeof save.data.title === 'string' && save.data.title.length > 0, JSON.stringify({ title: save.data?.title, textLen: String(save.data?.text || '').length }));

const hover = await cmd('hover', { text: '普通按钮' });
ok('hover 回执 ok', hover.ok === true);

const scrollTo = await cmd('scrollTo', { text: '测试标题' });
ok('scrollTo 回执 ok', scrollTo.ok === true);

const key = await cmd('pressKey', { key: 'Escape' });
ok('pressKey Escape 回执 ok', key.ok === true);

const badKey = await cmd('pressKey', { key: 'F5' });
ok('pressKey 非白名单按键如实拒绝', badKey.ok === false);

// SW 垫片：页面注册 SW 不应抛错白屏（页面能正常出 snapshot 已证明脚本没崩；再确认无 pageerror 致命）
const alive = await cmd('getText');
ok('页面在 SW 注册尝试后仍可操控（垫片生效）', alive.ok === true);

await browser.close();
server.close();
console.log(`\nE2E 全部通过：${passed} 项断言`);
