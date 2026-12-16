/**
 * F6 游客熔断（2026-12-16 起默认不限次）+ C9 保留期 + C10 批量删除自测。
 * 运行：npx tsx server/interpreter/test/guestBreaker.test.ts
 * 纯本地：db 部分在临时目录建库，不碰真实 server_data、不联网、不调模型。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GuestBreaker, guestDegradedMessage } from '../guestBreaker.ts';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    passed++;
    console.log(`  ok ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name} ${detail}`);
  }
}

async function main() {
  console.log('GuestBreaker 纯逻辑');
  let now = Date.parse('2026-12-12T10:00:00Z');
  const clock = () => now;

  // 2026-12-16 定版：默认不限次（总额/单会话/单 IP 均不限）
  const def = new GuestBreaker({ now: clock });
  check('默认总额不限（null）', def.snapshot().capUsd === null);
  check('默认单会话不限（0）', def.snapshot().sessionMinutesLimit === 0);
  check('默认单 IP 不限（0）', def.snapshot().ipDailyMinutesLimit === 0);
  check('初始未熔断', def.checkGuest('1.2.3.4').allowed === true);
  for (let i = 0; i < 20; i++) {
    def.recordPaidUsage({ ip: '1.2.3.4', sessionId: 'long', minutes: 60, rateUsdPerMin: 0.034 });
  }
  check('不限次：同 IP 长会话大额用量仍放行', def.checkGuest('1.2.3.4').allowed === true);
  check('不限次快照 remaining 为 null', def.snapshot().remainingUsd === null);

  // 每日总额触发：$2 / $0.012 ≈ 166.7 分钟，分多 IP 多会话灌
  const b1 = new GuestBreaker({ now: clock, capUsd: 2, sessionMinutes: 10, ipDailyMinutes: 30 });
  for (let i = 0; i < 17; i++) {
    b1.recordPaidUsage({ ip: `10.0.0.${i}`, sessionId: `s${i}`, minutes: 10, rateUsdPerMin: 0.012 });
  }
  const c1 = b1.checkGuest('9.9.9.9');
  check('总额超 $2 触发 daily_cap', !c1.allowed && c1.reason === 'daily_cap', JSON.stringify(c1));
  check('降级文案明示免费文字翻译', (c1.message || '').includes('免费文字翻译'));
  check('快照今日成本已记账（不失明）', b1.snapshot().todayCostUsd >= 2);
  check('剩余为 0', b1.remainingUsd() === 0);

  // Boss 提前恢复：加一份额度后可再用
  b1.restore();
  check('提前恢复后可再用', b1.checkGuest('9.9.9.9').allowed === true);
  check('恢复后剩余约 $2', Math.abs(b1.remainingUsd() - (4 - b1.snapshot().todayCostUsd)) < 0.001);

  // Boss 立即熔断 + 改上限即时生效
  b1.trip();
  check('手动熔断 manual', b1.checkGuest('9.9.9.9').reason === 'manual');
  b1.restore();
  b1.setCapUsd(0);
  check('$0 全关 cap_zero', b1.checkGuest('9.9.9.9').reason === 'cap_zero');
  b1.setCapUsd(5);
  check('改上限 $5 即时生效', b1.snapshot().capUsd === 5 && b1.checkGuest('9.9.9.9').allowed);

  // 单会话 10 分钟
  const b2 = new GuestBreaker({ now: clock, capUsd: 2, sessionMinutes: 10, ipDailyMinutes: 30 });
  b2.recordPaidUsage({ ip: '5.5.5.5', sessionId: 'sessA', minutes: 6, rateUsdPerMin: 0.012 });
  check('单会话 6 分钟未触发', b2.checkGuest('5.5.5.5').allowed === true);
  b2.recordPaidUsage({ ip: '5.5.5.5', sessionId: 'sessA', minutes: 4, rateUsdPerMin: 0.012 });
  const c2 = b2.checkGuest('5.5.5.5');
  check('单会话满 10 分钟触发 session_cap', !c2.allowed && c2.reason === 'session_cap');
  check('其他 IP 不受单会话影响', b2.checkGuest('6.6.6.6').allowed === true);
  now += 91_000;
  check('通道关闭 90 秒无用量后新会话放行', b2.checkGuest('5.5.5.5').allowed === true);
  now -= 91_000;

  // 单 IP 30 分钟/天（多会话累计）
  const b3 = new GuestBreaker({ now: clock, capUsd: 2, sessionMinutes: 10, ipDailyMinutes: 30 });
  for (let i = 0; i < 3; i++) {
    b3.recordPaidUsage({ ip: '7.7.7.7', sessionId: `ipS${i}`, minutes: 10, rateUsdPerMin: 0.012 });
    now += 91_000; // 避开单会话新鲜窗口
  }
  const c3 = b3.checkGuest('7.7.7.7');
  check('单 IP 累计 30 分钟触发 ip_cap', !c3.allowed && c3.reason === 'ip_cap', JSON.stringify(c3));

  // UTC 跨日恢复
  now = Date.parse('2026-12-13T00:00:01Z');
  check('跨日自动恢复', b3.checkGuest('7.7.7.7').allowed === true);
  check('跨日计数清零', b3.snapshot().todayCostUsd === 0 && b3.snapshot().date === '2026-12-13');
  now = Date.parse('2026-12-12T10:00:00Z');

  // OpenAI 费率计量（$0.034/分钟）
  const b4 = new GuestBreaker({ now: clock, capUsd: 0.034 });
  b4.recordPaidUsage({ ip: '8.8.8.8', sessionId: 'oa1', minutes: 1, rateUsdPerMin: 0.034 });
  check('OpenAI 费率计入总额', b4.isTripped() === true);

  // hydrate 重启恢复
  const b5 = new GuestBreaker({ now: clock });
  b5.hydrate({ date: '2026-12-12', minutes: 100, costUsd: 1.2, capUsdOverride: 3 });
  check('hydrate 恢复当日聚合与上限覆盖', b5.snapshot().todayCostUsd === 1.2 && b5.snapshot().capUsd === 3);
  check('降级文案含不限次说明', guestDegradedMessage('daily_cap').includes('不限次'));

  console.log('db 层（临时目录）');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'one-interp-test-'));
  const prevCwd = process.cwd();
  process.chdir(tmp);
  try {
    const { interpreterDb } = await import('../db.ts');
    const { guestBreaker } = await import('../guestBreaker.ts');

    // 游客计量进聚合、不进 usage 表；Boss 汇总能看到游客数字
    interpreterDb.recordUsage({
      userId: 'guest:203.0.113.9', sessionId: 'int_testguest1', provider: 'Gemini',
      modelId: 'gemini-4-live-translate', audioMinutes: 5, rateUsdPerMin: 0.012,
      sourceLanguage: 'ar', targetLanguage: 'zh',
    });
    const admin = interpreterDb.getAdminObservabilitySummary();
    check('Boss 汇总含游客今日分钟', admin.guestTodayMinutes >= 5, JSON.stringify(admin.guestTodayMinutes));
    check('Boss 汇总含游客今日成本', admin.guestTodayCostUsd >= 0.06);
    check('Boss 今日总成本含游客', admin.todayTotalEstimatedCostUsd >= admin.guestTodayCostUsd);
    const guestQuota = interpreterDb.getUserUsageSummary('guest:203.0.113.9');
    check('游客配额带今日分钟（非恒 0）', guestQuota.todayMinutes >= 5);
    check('未超限游客 allowed', guestQuota.allowed === true && guestQuota.guestDegraded === false);

    // Boss 手动熔断后游客配额降级、登录用户不受影响
    interpreterDb.applyGuestBreakerAdmin({ action: 'trip' });
    const trippedQuota = interpreterDb.getUserUsageSummary('guest:203.0.113.9');
    check('熔断后游客 allowed=false + 中文降级文案',
      trippedQuota.allowed === false && (trippedQuota.warning || '').includes('免费文字翻译'));
    check('熔断状态 Boss 可见', interpreterDb.getGuestBreakerAdminState().guestBreaker.manualTripped === true);
    interpreterDb.applyGuestBreakerAdmin({ action: 'restore' });
    check('恢复后游客 allowed', interpreterDb.getUserUsageSummary('guest:203.0.113.9').allowed === true);
    check('单例与 db 同步', guestBreaker.snapshot().todayMinutes >= 5);

    // C9/C10：建两个登录用户会话
    const mk = (owner: string) =>
      interpreterDb.createSession({
        ownerUserId: owner, myLanguage: 'zh', otherLanguage: 'ar',
        targetLanguage: 'zh', provider: 'test', modelId: 'test', isFallbackProvider: false,
      });
    const a1 = mk('userA');
    const a2 = mk('userA');
    const bSess = mk('userB');
    interpreterDb.updateSession(a1.id, { status: 'ended', endedAt: new Date().toISOString() });
    // a2 保持 active，bSess ended
    interpreterDb.updateSession(bSess.id, { status: 'ended', endedAt: new Date().toISOString() });

    const dry90 = interpreterDb.purgeEndedSessionsOlderThan(90, { dryRun: true });
    check('保留期 90 天 dry-run 不匹配新会话', dry90.matchedSessions === 0 && dry90.deletedSessions === 0);
    await new Promise((r) => setTimeout(r, 15)); // 让 updated_at 严格早于 cutoff
    const dry0 = interpreterDb.purgeEndedSessionsOlderThan(0, { dryRun: true });
    check('purge 0 天 dry-run 只数 ended（2 个）', dry0.matchedSessions === 2, JSON.stringify(dry0));
    check('dry-run 不真删', interpreterDb.getSessionById(a1.id) !== null);
    const real0 = interpreterDb.purgeEndedSessionsOlderThan(0, { dryRun: false });
    check('purge 真删 ended 2 个', real0.deletedSessions === 2);
    check('active 会话永不被过期删', interpreterDb.getSessionById(a2.id) !== null);
    check('ended 会话已删', interpreterDb.getSessionById(a1.id) === null);

    // C10 批量删除只删自己
    const a3 = mk('userA');
    const b2sess = mk('userB');
    const delA = interpreterDb.deleteAllSessionsForUser('userA');
    check('批量删除 userA 全部（2 个）', delA.deletedSessions === 2, JSON.stringify(delA));
    check('userB 会话不受影响', interpreterDb.getSessionById(b2sess.id) !== null);
    check('userA 会话已清空', interpreterDb.listSessionsForUser('userA').length === 0);
    void a3;

    // 游客批量删除只清自己内存
    const g1 = interpreterDb.createSession({
      ownerUserId: 'guest:198.51.100.1', myLanguage: 'zh', otherLanguage: 'ar',
      targetLanguage: 'zh', provider: 'test', modelId: 'test', isFallbackProvider: false,
    });
    const g2 = interpreterDb.createSession({
      ownerUserId: 'guest:198.51.100.2', myLanguage: 'zh', otherLanguage: 'ar',
      targetLanguage: 'zh', provider: 'test', modelId: 'test', isFallbackProvider: false,
    });
    const delG = interpreterDb.deleteAllSessionsForUser('guest:198.51.100.1');
    check('游客批量删除只清自己', delG.deletedSessions === 1
      && interpreterDb.getSessionById(g1.id) === null
      && interpreterDb.getSessionById(g2.id) !== null);

    check('保留期默认 90 天', interpreterDb.getRetentionDays() === 90);
    interpreterDb.applyGuestBreakerAdmin({ retentionDays: 30 });
    check('保留期 Boss 可调 30', interpreterDb.getRetentionDays() === 30);
  } finally {
    process.chdir(prevCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void main();
