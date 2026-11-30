/**
 * 语音口头确认门判定 测试（每小时检查 2026-11-29 23:28 语音通道深查修复）
 * 覆盖：
 * - 否定优先：「不行/不对/不好/不可以/不要/不确认」是取消，绝不是确认
 *   （修复前单字「好/行/对」会把这些否定误判为确认）
 * - 日常说法不算确认：「好累/好看/对了/银行/进行」
 * - 真确认仍放行：「确认/好的/可以/行/对/没问题/执行吧」
 * - 待确认 TTL 过期作废；一句确认只放行最近一条
 *
 * 运行：npx tsx scripts/test-voice-confirm-gate-2328.ts
 */
import assert from 'node:assert/strict';
import {
  classifyVoiceConfirmUtterance,
  confirmLatestVoicePending,
  pruneExpiredVoiceConfirms,
  VOICE_CONFIRM_TTL_MS,
  type PendingVoiceConfirm,
} from '../server/ai/voiceConfirmGate.ts';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

// 否定/取消：修复前会误确认的句子
for (const s of ['不行', '不对', '不好', '不可以', '不要', '不要了', '不确认', '取消', '算了', '别提交', '别删', '停下', 'stop', 'cancel']) {
  check(`取消判定: ${s}`, () => assert.equal(classifyVoiceConfirmUtterance(s), 'cancel'));
}

// 日常说法：不得算确认
for (const s of ['我好累啊', '这个好看', '对了，我想起来了', '去银行', '正在进行', '今天天气不错', '']) {
  check(`日常不确认: ${s || '(空)'}`, () => assert.equal(classifyVoiceConfirmUtterance(s), 'none'));
}

// 真确认
for (const s of ['确认', '好的', '好', '可以', '行', '对', '是的', '没问题', '就这样', '执行吧', '提交吧', 'yes', 'ok']) {
  check(`确认判定: ${s}`, () => assert.equal(classifyVoiceConfirmUtterance(s), 'confirm'));
}

// TTL 过期作废
check('TTL 过期清掉旧条目、保留新条目', () => {
  const now = Date.now();
  const pending = new Map<string, PendingVoiceConfirm>([
    ['old', { summary: '旧', userConfirmed: true, at: now - VOICE_CONFIRM_TTL_MS - 1 }],
    ['fresh', { summary: '新', userConfirmed: false, at: now }],
  ]);
  assert.equal(pruneExpiredVoiceConfirms(pending, now), 1);
  assert.equal(pending.has('old'), false);
  assert.equal(pending.has('fresh'), true);
});

// 一句确认只放行最近一条
check('只确认最近一条，其余保持待确认', () => {
  const pending = new Map<string, PendingVoiceConfirm>([
    ['a', { summary: 'A', userConfirmed: false, at: 1000 }],
    ['b', { summary: 'B', userConfirmed: false, at: 2000 }],
  ]);
  assert.equal(confirmLatestVoicePending(pending), 'b');
  assert.equal(pending.get('b')?.userConfirmed, true);
  assert.equal(pending.get('a')?.userConfirmed, false);
  // 再确认一次才放行 A
  assert.equal(confirmLatestVoicePending(pending), 'a');
  assert.equal(pending.get('a')?.userConfirmed, true);
  // 全部已确认后返回 null
  assert.equal(confirmLatestVoicePending(pending), null);
});

console.log(`\n${passed} passed`);
