/**
 * ONE 云端工具防编造守卫 测试（Boss 2026-11-29 授权：假 IP/假日期事件修复）
 *
 * 覆盖：
 * - verifyToolResult 给 vps_run_command / vps_browser_act / vps_net_diag 的专案
 *   （空壳成功不算过，真有输出才算过）
 * - extractVpsEvidenceTokens / findUnverifiedVpsTokens（IPv4 + epoch 令牌提取与对照）
 * - guardVpsReply：工具全失败+编造数值 → 诚实收尾；成功但数值对不上 → 引用真结果；
 *   数值对得上 → 原样保留；无 vps 步骤 → 不动普通聊天
 * - detectUnbackedCompletionClaim 真浏览器条 + 出口 IP/时间戳断言条
 *
 * 运行：npx tsx scripts/test-antifab-vps-guard.ts
 */
import assert from 'node:assert/strict';
import {
  detectUnbackedCompletionClaim,
  extractVpsEvidenceTokens,
  findUnverifiedVpsTokens,
  guardVpsReply,
  verifyToolResult,
} from '../server/ai/resultVerifier.ts';
import type { ToolDef } from '../server/ai/toolRegistry.ts';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const def = (name: string) => ({ name }) as unknown as ToolDef;

console.log('[verifyToolResult vps 专案]');
check('vps_run_command 有 stdout+退出码 → 通过', () => {
  const r = verifyToolResult(def('vps_run_command'), { ok: true, stdout: '1795916062', stderr: '', exitCode: 0 });
  assert.equal(r.pass, true);
});
check('vps_run_command 缺 stdout 字段 → 不通过', () => {
  const r = verifyToolResult(def('vps_run_command'), { ok: true, summary: '已运行' });
  assert.equal(r.pass, false);
});
check('vps_run_command stdout/stderr 全空且无退出码 → 不通过', () => {
  const r = verifyToolResult(def('vps_run_command'), { ok: true, stdout: '', stderr: '' });
  assert.equal(r.pass, false);
});
check('vps_run_command ok=false → 不通过', () => {
  const r = verifyToolResult(def('vps_run_command'), { ok: false, error: '没连上' });
  assert.equal(r.pass, false);
});
check('vps_browser_act 有成功动作+提取文本 → 通过', () => {
  const r = verifyToolResult(def('vps_browser_act'), {
    ok: true,
    results: [{ type: 'extractText', ok: true, text: '153.75.84.29' }],
  });
  assert.equal(r.pass, true);
});
check('vps_browser_act results 为空 → 不通过', () => {
  const r = verifyToolResult(def('vps_browser_act'), { ok: true, results: [] });
  assert.equal(r.pass, false);
});
check('vps_browser_act 动作全失败 → 不通过', () => {
  const r = verifyToolResult(def('vps_browser_act'), { ok: true, results: [{ type: 'click', ok: false, error: 'x' }] });
  assert.equal(r.pass, false);
});
check('vps_net_diag 有 egressIp → 通过', () => {
  const r = verifyToolResult(def('vps_net_diag'), { ok: true, diag: { egressIp: '153.75.84.29' } });
  assert.equal(r.pass, true);
});
check('vps_net_diag diag 为空对象 → 不通过', () => {
  const r = verifyToolResult(def('vps_net_diag'), { ok: true, diag: {} });
  assert.equal(r.pass, false);
});

console.log('[令牌提取与对照]');
check('提取 IPv4 与 epoch', () => {
  const toks = extractVpsEvidenceTokens('IP 是 103.152.222.10，时间戳 1741584024，普通数字 12345 不算');
  assert.deepEqual(toks.sort(), ['103.152.222.10', '1741584024']);
});
check('证据里有的令牌不算未核实', () => {
  const un = findUnverifiedVpsTokens('结果是 1795916062', 'stdout：1795916062\n退出码 0');
  assert.deepEqual(un, []);
});
check('证据里没有的令牌算未核实', () => {
  const un = findUnverifiedVpsTokens('结果是 1741584024', 'stdout：1795916062');
  assert.deepEqual(un, ['1741584024']);
});

console.log('[guardVpsReply]');
const okStep = {
  tool: 'vps_run_command',
  ok: true,
  resultSummary: '工具 vps_run_command 的执行结果（成功）：\n已在VPS 云端容器运行 date +%s（退出码 0，120ms）。stdout：1795916062',
};
const failStep = {
  tool: 'vps_browser_act',
  ok: false,
  resultSummary: '工具 vps_browser_act 的执行结果（未成功）：\n错误：真浏览器操作失败（退出码 137）：Chromium 启动失败',
};
check('无 vps 步骤 → 原样保留', () => {
  const r = guardVpsReply('IP 是 1.2.3.4', [{ tool: 'web_research', ok: true, resultSummary: '查到了' }]);
  assert.equal(r.replaced, false);
  assert.equal(r.reply, 'IP 是 1.2.3.4');
});
check('成功且数值对得上 → 原样保留', () => {
  const r = guardVpsReply('运行结果是 1795916062', [okStep]);
  assert.equal(r.replaced, false);
});
check('成功但数值对不上 → 换成引用真结果', () => {
  const r = guardVpsReply('运行结果是 1741584024', [okStep]);
  assert.equal(r.replaced, true);
  assert.ok(r.reply.includes('1795916062'), '收尾应引用真实 stdout');
  assert.ok(!r.reply.includes('1741584024'), '假数字不许留在回复里');
});
check('全失败+编造 IP → 诚实收尾且不含假 IP', () => {
  const r = guardVpsReply('出口 IP 是 103.152.222.10，活干完了', [failStep]);
  assert.equal(r.replaced, true);
  assert.ok(!r.reply.includes('103.152.222.10'));
  assert.ok(r.reply.includes('没成功'));
  assert.ok(r.reply.includes('137'), '应带真实失败原因');
});
check('全失败+诚实报失败（无令牌无成功声称）→ 原样保留', () => {
  const r = guardVpsReply('真浏览器没打开成功，容器那边出错了，我再想想办法。', [failStep]);
  assert.equal(r.replaced, false);
});
check('零 vps 步骤+云端动作提示词+散文编造日期 → 换诚实收尾', () => {
  const r = guardVpsReply('日子过得挺清楚，2026 年 9 月 1 日星期二，下午接近七点。', [], '在你的云端电脑里运行 date +%s，把数字原样发给我');
  assert.equal(r.replaced, true);
  assert.ok(!r.reply.includes('9 月 1 日'));
});
check('零 vps 步骤+云端动作提示词+已如实承认没执行 → 原样保留', () => {
  const r = guardVpsReply('云端电脑没连上，命令没执行，所以没有真实数字给你。', [], '在你的云端电脑里运行 date +%s');
  assert.equal(r.replaced, false);
});
check('零 vps 步骤+普通闲聊提示词 → 原样保留', () => {
  const r = guardVpsReply('今天是星期天，天气不错。', [], '今天星期几');
  assert.equal(r.replaced, false);
});

console.log('[声称核对新规则]');
check('声称真浏览器打开但无通过步骤 → 无证据声称', () => {
  const gap = detectUnbackedCompletionClaim('我用真浏览器打开了那个网页，页面标题是 Example Domain。', []);
  assert.ok(gap && gap.includes('真浏览器'));
});
check('有 vps_browser_act 通过步骤时不误报', () => {
  const gap = detectUnbackedCompletionClaim('我用真浏览器打开了那个网页。', [
    { step: 1, tool: 'vps_browser_act', pass: true, evidence: 'ok' },
  ]);
  assert.equal(gap, null);
});
check('出口 IP 断言无 vps 通过步骤 → 无证据声称', () => {
  const gap = detectUnbackedCompletionClaim('云端环境现在的出口 IP 地址是 103.152.222.10。', []);
  assert.ok(gap && gap.includes('IP'));
});
check('普通聊天提 IP（无云端归因）不误报', () => {
  const gap = detectUnbackedCompletionClaim('那个网站的服务器地址一般是 93.184.216.34 这一类。', []);
  assert.equal(gap, null);
});

console.log(`\n全部 ${passed} 项通过`);
