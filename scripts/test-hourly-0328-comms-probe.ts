/**
 * 每小时检查 2026-11-30 03:28 回归测试（通讯深查 + 访客探针实证问题）
 *
 * 覆盖（纯函数层）：
 * - get_weather 成功结果不再误判 tool_empty（探针 T1：ok:false + 重复检测掐断好答案根因）
 * - verifyToolResult get_weather 专案：有温度数值才过
 * - 登录/权限类错误单独分类 auth → 诚实收尾不自动重试、不计熔断（探针 T2/T3 无意义重调根因）
 * - stripInternalHints：纠错提示原文与工具原始 JSON 不得出现在最终回复（探针 T3 泄漏根因）
 * - 通讯源码口径：WS 事件行为者推导含 userId/actorId/leftUserId、presence 隐藏守卫、
 *   通知读时过滤、通话发起人/结束人遮蔽（全链路行为由 test_ws_couple_privacy /
 *   test-call-privacy-1828 / test_partner_auth 覆盖，此处只锁源码口径防回归）
 *
 * 运行：npx tsx scripts/test-hourly-0328-comms-probe.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyErrorMessage,
  classifyToolResult,
  countsTowardCircuit,
  decideRecovery,
  isEmptyToolResult,
  RECOVERY_HINT_TEXTS,
  recoveryHintForModel,
} from '../server/ai/errorRecovery.ts';
import { verifyToolResult } from '../server/ai/resultVerifier.ts';
import { stripInternalHints } from '../server/ai/agentExecutor.ts';
import type { ToolDef } from '../server/ai/toolRegistry.ts';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}
const def = (name: string) => ({ name }) as unknown as ToolDef;

console.log('[get_weather 空结果误判]');
check('天气成功（温度数值）不算空', () => {
  assert.equal(isEmptyToolResult('get_weather', { ok: true, temperatureC: 9.5, conditionZh: '晴', source: 'Open-Meteo' }), false);
  assert.equal(classifyToolResult('get_weather', { ok: true, temperatureC: 9.5, conditionZh: '晴', source: 'Open-Meteo' }), null);
});
check('天气无数值仍算空', () => {
  assert.equal(isEmptyToolResult('get_weather', { ok: true }), true);
});
check('verify：有温度过、无温度不过', () => {
  assert.equal(verifyToolResult(def('get_weather'), { ok: true, temperatureC: 9.5, location: '安曼' }).pass, true);
  assert.equal(verifyToolResult(def('get_weather'), { ok: true, conditionZh: '晴' }).pass, false);
  assert.equal(verifyToolResult(def('get_weather'), { ok: false, error: 'x' }).pass, false);
});

console.log('[auth 失败类]');
check('登录类错误识别为 auth', () => {
  assert.equal(classifyErrorMessage('真浏览器操作需要登录后使用（每用户独立浏览器数据，互不可见）。'), 'auth');
  assert.equal(classifyErrorMessage('云端电脑运行命令需要登录后使用（每用户独立工作区，互不可见）。'), 'auth');
  assert.equal(classifyErrorMessage('Forbidden'), 'auth');
  assert.equal(classifyErrorMessage('timeout after 30s'), 'timeout');
  assert.equal(classifyErrorMessage('额度不足'), 'quota');
  assert.equal(classifyErrorMessage('boom'), 'tool_error');
});
check('auth 直接诚实收尾、不计熔断', () => {
  assert.equal(decideRecovery({ failure: 'auth', attempt: 0, failureCount: 0 }), 'honest_close');
  assert.equal(countsTowardCircuit('auth'), false);
  assert.equal(countsTowardCircuit('tool_error'), true);
});

console.log('[出口提示剥离]');
check('提示清单非空且含 honest_close 原文', () => {
  assert.ok(RECOVERY_HINT_TEXTS.length >= 6);
  assert.ok(RECOVERY_HINT_TEXTS.includes(recoveryHintForModel('tool_error', 'honest_close')));
});
check('复述提示被剥掉、正文保留', () => {
  const leaked = `这一步没成功，我没拿到真实结果。${recoveryHintForModel('auth', 'honest_close')}等云端电脑恢复后，你再让我试一次。`;
  const out = stripInternalHints(leaked);
  assert.ok(!out.includes('请如实告诉用户'));
  assert.ok(out.includes('这一步没成功'));
  assert.ok(out.includes('再让我试一次'));
});
check('工具原始 JSON 被剥掉', () => {
  const out = stripInternalHints('没成功：{"ok":false,"error":"需要登录"}。等会儿再试。');
  assert.ok(!out.includes('"ok"'));
  assert.ok(out.includes('等会儿再试'));
});
check('正常文本不动', () => {
  assert.equal(stripInternalHints('安曼今天 9.5°C，晴朗微风。'), '安曼今天 9.5°C，晴朗微风。');
});

console.log('[通讯源码口径]');
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
check('WS 事件行为者推导含 userId/actorId/leftUserId', () => {
  const src = read('server/messengerWs.ts');
  assert.ok(src.includes('event?.message?.senderId ?? event?.userId ?? event?.actorId ?? event?.leftUserId'));
});
check('presence 隐藏守卫在位', () => {
  const src = read('server/store.ts');
  assert.ok(src.includes('if (viewerId && this.isHiddenFromViewer(viewerId, targetId)) return { isOnline: false, lastActiveAt: undefined };'));
});
check('通知读时过滤在位（列表+未读数）', () => {
  const src = read('server/store.ts');
  assert.ok(src.includes('isNotificationVisibleTo'));
  assert.ok(src.includes('n.userId === userId && !n.read && this.isNotificationVisibleTo(userId, n)'));
});
check('通话发起人/结束人遮蔽在位', () => {
  const src = read('server.ts');
  assert.ok(src.includes('initiatorId: maskHiddenId(call.initiatorId)'));
  assert.ok(src.includes('endedBy: maskHiddenId(call.endedBy)'));
});

console.log(`\nhourly-0328 comms/probe test: ${passed} passed`);
