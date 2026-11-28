/**
 * 内置小浏览器第三轮升级回归测试（本地，无付费调用）
 * 覆盖：CSS @import url() 改写+防重复代理、图片懒加载、preconnect 注入、
 * 拦截器新动作存在性与语法、站点兼容记忆、代理 401 鉴权、真页面抓取（有网时）。
 */
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { rewriteProxiedHtml, createBrowserProxyHandler } from '../server/browserProxy.ts';
import { recordBrowserOutcome, preferredUaFor, preferredModeFor, browserCompatStats } from '../server/browserCompat.ts';

const PROXY = '/api/browser/page';
let passed = 0;
function ok(name: string, cond: boolean, extra?: string) {
  assert.ok(cond, `${name}${extra ? ` — ${extra}` : ''}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
}

// ---------- 1. rewriteProxiedHtml ----------
console.log('[1] rewriteProxiedHtml');
const sampleHtml = `<!DOCTYPE html><html><head><title>测试页</title>
<style>@import url("https://cdn.example.com/a.css"); @import 'https://cdn.example.com/b.css'; .x{background:url(https://img.example.com/bg.png)}</style>
</head><body>
<img src="https://img.example.com/1.png"><img src="https://img.example.com/2.png">
<img src="https://img.example.com/3.png"><img src="https://img.example.com/4.png" loading="eager">
<a href="https://example.com/next">下一页</a>
</body></html>`;
const rewritten = rewriteProxiedHtml(sampleHtml, 'https://example.com/page', PROXY, 'tok123', 'desktop');

ok('@import url() 改写走代理', rewritten.includes(`@import url("${PROXY}?url=${encodeURIComponent('https://cdn.example.com/a.css')}`));
ok('@import 引号形式改写走代理', rewritten.includes(`@import '/api/browser/page?url=${encodeURIComponent('https://cdn.example.com/b.css')}`) || rewritten.includes(`@import "/api/browser/page?url=${encodeURIComponent('https://cdn.example.com/b.css')}`));
ok('无重复代理（url= 参数只出现一次/条）', !rewritten.includes(encodeURIComponent(`${PROXY}?url=`)));
ok('第 3 张图补 loading=lazy', /<img loading="lazy" src="[^"]*3\.png/.test(rewritten) || rewritten.includes('loading="lazy"'));
const lazyCount = (rewritten.match(/loading="lazy"/g) || []).length;
ok('只有第 3 张图被补懒加载（第 4 张已有 eager 不动）', lazyCount === 1, `lazyCount=${lazyCount}`);
ok('preconnect 注入内层 host', rewritten.includes('rel="preconnect" href="https://img.example.com"') || rewritten.includes('rel="preconnect" href="https://cdn.example.com"'));
ok('拦截器已注入', rewritten.includes('data-eo-runtime="1"'));

// 拦截器内容与语法
for (const token of ['pressKey', 'waitFor', 'selectOption', 'toggleCheck', 'hover', 'getMedia', 'savePage', 'scrollTo', 'serviceWorker', 'one-ai-browser-ws', '回读', 'eoMediaList', 'eoDoClick', 'truncated', 'scrollY']) {
  ok(`拦截器含 ${token}`, rewritten.includes(token));
}
const scriptMatch = rewritten.match(/<script data-eo-runtime="1">([\s\S]*?)<\/script>/);
assert.ok(scriptMatch, '拦截器脚本应存在');
try {
  // 只做语法解析，不执行
  new Function(scriptMatch[1]);
  ok('拦截器脚本语法合法', true);
} catch (e) {
  ok('拦截器脚本语法合法', false, String(e));
}

// ---------- 2. 站点兼容记忆 ----------
console.log('[2] browserCompat');
recordBrowserOutcome('zhihu.com', 'mobile', 'live', { ok: true });
ok('成功记忆 → 偏好手机 UA', preferredUaFor('zhihu.com', 'desktop') === 'mobile');
ok('www 前缀归一', preferredUaFor('www.zhihu.com', 'desktop') === 'mobile');
recordBrowserOutcome('zhihu.com', 'mobile', 'live', { ok: false, failureKind: 'blocked' });
recordBrowserOutcome('zhihu.com', 'mobile', 'live', { ok: false, failureKind: 'blocked' });
recordBrowserOutcome('zhihu.com', 'mobile', 'live', { ok: false, failureKind: 'blocked' });
ok('连续失败 3 次 → 换另一 UA 试', preferredUaFor('zhihu.com', 'desktop') === 'desktop');
ok('挑战频繁 → 建议阅读模式', preferredModeFor('zhihu.com', 'live') === 'reader');
ok('无记忆站点用 fallback', preferredUaFor('never-seen.example', 'desktop') === 'desktop');
const stats = browserCompatStats();
ok('统计条数正确', stats.hosts >= 1 && stats.topChallenged[0]?.host === 'zhihu.com');

// ---------- 3. 代理处理（真起服务） ----------
console.log('[3] proxy handler');
const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.all(PROXY, createBrowserProxyHandler({ resolveUser: () => undefined, proxyPath: PROXY }));
const server = app.listen(0);
const port = (server.address() as AddressInfo).port;
const base = `http://127.0.0.1:${port}`;

const unauth = await fetch(`${base}${PROXY}?url=${encodeURIComponent('https://example.com/')}`);
ok('未登录访问代理 → 401', unauth.status === 401, `status=${unauth.status}`);
server.close();

// 带登录态真抓取（沙箱有网才跑，无网如实跳过）
const app2 = express();
app2.use(express.json());
app2.use(express.urlencoded({ extended: true }));
app2.all(PROXY, createBrowserProxyHandler({ resolveUser: () => ({ sessionKey: 'test-user' }), proxyPath: PROXY }));
const server2 = app2.listen(0);
const port2 = (server2.address() as AddressInfo).port;
const base2 = `http://127.0.0.1:${port2}`;
try {
  const r = await fetch(`${base2}${PROXY}?url=${encodeURIComponent('https://example.com/')}`);
  const text = await r.text();
  if (r.status === 200 && text.includes('Example Domain')) {
    ok('真抓取 example.com 并改写（含拦截器）', text.includes('data-eo-runtime="1"'));
  } else {
    console.log(`  ~ 真抓取未通过（status=${r.status}），沙箱网络受限，跳过此项`);
  }
  const r2 = await fetch(`${base2}${PROXY}?url=${encodeURIComponent('https://en.wikipedia.org/wiki/Cat')}`);
  const text2 = await r2.text();
  if (r2.status === 200 && text2.length > 5000) {
    ok('真抓取 Wikipedia 长页成功', text2.includes('data-eo-runtime="1"'));
  } else {
    console.log(`  ~ Wikipedia 抓取未通过（status=${r2.status}, len=${text2.length}），沙箱网络受限，跳过此项`);
  }
} catch (e) {
  console.log(`  ~ 真抓取异常（${String(e).slice(0, 120)}），沙箱网络受限，跳过此项`);
} finally {
  server2.close();
}

console.log(`\n全部通过：${passed} 项断言`);
