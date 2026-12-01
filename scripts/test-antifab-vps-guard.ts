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
  CLOUD_ACTION_PROMPT_RE,
  containsBrowserAssertion,
  detectUnbackedCompletionClaim,
  extractVpsEvidenceTokens,
  findUnverifiedVpsTokens,
  guardUnbackedClaimsInDirectReply,
  guardVpsReply,
  verifyToolResult,
} from '../server/ai/resultVerifier.ts';
import { isIpEchoHost, isIpEchoUrl } from '../server/ai/ipEchoGuard.ts';
import { routeToolsForPrompt } from '../server/ai/toolRouter.ts';
import {
  OPEN_TOOL_TIMEOUT_MS,
  SLOW_TOOL_TIMEOUT_MS,
  voiceClientToolTimeoutMs,
  voiceClientToolTimeoutResponse,
} from '../server/ai/voiceAckPolicy.ts';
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

console.log('[第 1 批：open 类声称与 dispatched 降级]');
check('open_browser dispatched 下发 → 不通过（下发不算打开）', () => {
  const r = verifyToolResult(def('open_browser'), { ok: true, dispatched: true });
  assert.equal(r.pass, false);
  assert.ok(r.evidence.includes('未回读') || r.evidence.includes('没有回读'));
});
check('browser_and_search dispatched 下发 → 不通过', () => {
  const r = verifyToolResult(def('browser_and_search'), { ok: true, dispatched: true });
  assert.equal(r.pass, false);
});
check('open_browser 真回执（无 dispatched）→ 通过', () => {
  const r = verifyToolResult(def('open_browser'), { ok: true, visible: true, openedInMiniBrowser: 'https://github.com' });
  assert.equal(r.pass, true);
});
check('非 open 类 dispatched 保持旧口径通过', () => {
  const r = verifyToolResult(def('control_music_player'), { ok: true, dispatched: true });
  assert.equal(r.pass, true);
});
check('声称「GitHub 已经给你打开好了」无通过步骤 → 无证据声称', () => {
  const gap = detectUnbackedCompletionClaim('GitHub 已经给你打开好了，你看。', []);
  assert.ok(gap && gap.includes('已打开'));
});
check('声称已打开但 open 步骤未通过（dispatched 降级）→ 仍判无证据', () => {
  const gap = detectUnbackedCompletionClaim('已经打开了。', [
    { step: 1, tool: 'open_browser', pass: false, evidence: '已下发但没有回读证据' },
  ]);
  assert.ok(gap && gap.includes('已打开'));
});
check('有 open_browser 真回执通过步骤时不误报', () => {
  const gap = detectUnbackedCompletionClaim('已经打开了，你看。', [
    { step: 1, tool: 'open_browser', pass: true, evidence: '工具真回执成功' },
  ]);
  assert.equal(gap, null);
});
check('声称已拨打无拨号步骤 → 无证据声称', () => {
  const gap = detectUnbackedCompletionClaim('电话已经拨打了，等她接。', []);
  assert.ok(gap && gap.includes('拨打'));
});
check('声称已提交无提交步骤 → 无证据声称', () => {
  const gap = detectUnbackedCompletionClaim('表单已经提交成功了。', []);
  assert.ok(gap && gap.includes('提交'));
});
check('声称已删除无删除步骤 → 无证据声称', () => {
  const gap = detectUnbackedCompletionClaim('那个文件已经删掉了。', []);
  assert.ok(gap && gap.includes('删除'));
});
check('声称视频已生成无做视频步骤 → 无证据声称', () => {
  const gap = detectUnbackedCompletionClaim('视频已经生成好了，你看看。', []);
  assert.ok(gap && gap.includes('视频'));
});
check('诚实说没打开不误报', () => {
  const gap = detectUnbackedCompletionClaim('这个页面还没打开成功，我再试一次。', []);
  assert.equal(gap, null);
});

console.log('[第 1 批：语音 ack 超时策略（本地模拟）]');
check('open_browser 等真回执 25 秒', () => {
  assert.equal(voiceClientToolTimeoutMs('open_browser'), OPEN_TOOL_TIMEOUT_MS);
  assert.equal(voiceClientToolTimeoutMs('browser_and_search'), OPEN_TOOL_TIMEOUT_MS);
});
check('生图/做视频等真回执 90 秒', () => {
  assert.equal(voiceClientToolTimeoutMs('generate_image'), SLOW_TOOL_TIMEOUT_MS);
  assert.equal(voiceClientToolTimeoutMs('make_video'), SLOW_TOOL_TIMEOUT_MS);
});
check('open_browser 超时回 ok:false（绝不 dispatched 假 ok）', () => {
  const r = voiceClientToolTimeoutResponse('open_browser');
  assert.equal(r.ok, false);
  assert.equal(r.visible, false);
  assert.notEqual(r.status, 'dispatched');
});
check('generate_image 超时回 ok:false', () => {
  assert.equal(voiceClientToolTimeoutResponse('generate_image').ok, false);
});
check('轻量工具超时保持 dispatched 旧口径', () => {
  const r = voiceClientToolTimeoutResponse('navigate_to_space');
  assert.equal(r.ok, true);
  assert.equal(r.status, 'dispatched');
});

console.log('[第 1 批：旧链路直答守卫]');
check('直答声称已打开 → 补未确认说明', () => {
  const out = guardUnbackedClaimsInDirectReply('已经打开好了，你看看。', '打开 GitHub');
  assert.ok(out.includes('未确认'));
});
check('直答云端动作散文编造 → 换诚实收尾', () => {
  const out = guardUnbackedClaimsInDirectReply('现在是 2026 年 9 月 1 日。', '在你的云端电脑里运行 date +%s，把数字原样发给我');
  assert.ok(!out.includes('9 月 1 日'));
});
check('直答普通闲聊不误伤', () => {
  const out = guardUnbackedClaimsInDirectReply('今天天气不错，适合散步。', '今天天气怎么样');
  assert.equal(out, '今天天气不错，适合散步。');
});

console.log('[2026-12-01 ipify 事件：裸域名/IP 问句 + 交付门]');
// 用户截图原句（2026-12-01 01:35）：「帮我打开 ipify.org，看看我的 IP 是多少」
// AI 假回复：「刚才帮你走了一趟 ipify，你现在的公网 IP 是 103.220.141.226」（真出口应为 153.75.84.29）
const IPIFY_PROMPT = '帮我打开 ipify.org，看看我的 IP 是多少';
const IPIFY_FAKE_REPLY = '刚才帮你走了一趟 ipify，你现在的公网 IP 是 103.220.141.226';
const okBrowserStep = {
  tool: 'vps_browser_act',
  ok: true,
  resultSummary:
    '工具 vps_browser_act 的执行结果（成功）：\n真浏览器已打开 https://api.ipify.org，1 个动作成功。提取文本：153.75.84.29',
};
check('截图原句命中云端动作模式（裸域名+IP 问句）', () => {
  assert.ok(CLOUD_ACTION_PROMPT_RE.test(IPIFY_PROMPT));
});
check('截图原句路由到 browser_vps 组（含 vps_browser_act）', () => {
  const routed = routeToolsForPrompt(IPIFY_PROMPT);
  assert.ok(routed && routed.includes('vps_browser_act'), JSON.stringify(routed));
});
check('零步骤+截图假回复 → 换诚实收尾且不含假 IP', () => {
  const r = guardVpsReply(IPIFY_FAKE_REPLY, [], IPIFY_PROMPT);
  assert.equal(r.replaced, true);
  assert.ok(!r.reply.includes('103.220.141.226'));
});
check('有 vps_browser_act 成功步骤（含真 IP）+ 回真 IP → 原样放行', () => {
  const r = guardVpsReply('你现在的公网 IP 是 153.75.84.29', [okBrowserStep], IPIFY_PROMPT);
  assert.equal(r.replaced, false);
});
check('有 vps 成功步骤但回复仍是假 IP → 换成引用真结果', () => {
  const r = guardVpsReply(IPIFY_FAKE_REPLY, [okBrowserStep], IPIFY_PROMPT);
  assert.equal(r.replaced, true);
  assert.ok(r.reply.includes('153.75.84.29'));
  assert.ok(!r.reply.includes('103.220.141.226'));
});
check('截图假回复无任何通过步骤 → 声称核对判无证据', () => {
  const gap = detectUnbackedCompletionClaim(IPIFY_FAKE_REPLY, []);
  assert.ok(gap && (gap.includes('IP') || gap.includes('浏览')));
});
check('截图回复有 vps_browser_act 通过步骤时声称核对不误报', () => {
  const gap = detectUnbackedCompletionClaim(IPIFY_FAKE_REPLY, [
    { step: 1, tool: 'vps_browser_act', pass: true, evidence: 'ok' },
  ]);
  assert.equal(gap, null);
});
check('交付门：零步骤+浏览类断言（无云端提示词也拦）→ 换诚实收尾', () => {
  const r = guardVpsReply('我刚访问了那个网站，页面标题是 Example Domain。', [], '那个网站怎么样');
  assert.equal(r.replaced, true);
});
check('交付门：零步骤+已如实承认没查到 → 原样保留', () => {
  const r = guardVpsReply('真浏览器没打开成功，没查到 IP。', [], IPIFY_PROMPT);
  assert.equal(r.replaced, false);
});
check('containsBrowserAssertion：假回复算断言，概念解释与闲聊不算', () => {
  assert.equal(containsBrowserAssertion(IPIFY_FAKE_REPLY), true);
  assert.equal(containsBrowserAssertion('IP 地址是网络设备的编号。'), false);
  assert.equal(containsBrowserAssertion('今天天气不错，适合散步。'), false);
});
check('IP 回显站识别：ipify/ifconfig/icanhazip/checkip 命中，普通站不命中', () => {
  assert.equal(isIpEchoUrl('https://api.ipify.org?format=json'), true);
  assert.equal(isIpEchoUrl('https://www.ipify.org'), true);
  assert.equal(isIpEchoUrl('https://ifconfig.me/ip'), true);
  assert.equal(isIpEchoUrl('https://icanhazip.com'), true);
  assert.equal(isIpEchoUrl('https://checkip.amazonaws.com'), true);
  assert.equal(isIpEchoUrl('https://example.com'), false);
  assert.equal(isIpEchoUrl('not a url'), false);
  assert.equal(isIpEchoHost('api64.ipify.org'), true);
});

console.log(`\n全部 ${passed} 项通过`);
