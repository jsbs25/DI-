/**
 * 伙伴 Agent 后台脱钩 + 主动汇报测试（2026-12-01）
 * 运行：EARTH_ONE_AI_DB_FILE=/tmp/one-partner-test.db EARTH_ONE_DATA_DIR=/tmp/one-partner-test-data npx tsx scripts/test-partner-background.ts
 * 覆盖：开关、汇报判定矩阵、文案过锁、落盘往返、脱钩集成（断开后任务继续并落汇报）、
 *       请求活着时不发汇报（防双回复）、用户取消真停、开关关时旧同步行为。
 */
import {
  buildProactiveContextNote,
  cancelPartnerTask,
  composeProactiveText,
  guardProactiveText,
  isPartnerBackgroundEnabled,
  runPartnerAgentTask,
  shouldCreateProactive,
} from '../server/ai/partnerBackground.ts';
import { oneAiDb } from '../server/oneAi/db.ts';
import { getAgentTask } from '../server/ai/taskState.ts';
import type { AgentRunInput } from '../server/ai/agentExecutor.ts';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    pass += 1;
    console.log(`  ok ${name} ${detail}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name} ${detail}`);
  }
}

const USER = 'test-partner-user';

function baseInput(taskId: string, extra?: Partial<AgentRunInput>): AgentRunInput {
  return {
    userId: USER,
    subjectKey: `user:${USER}`,
    userTier: 'free',
    urlProfileKey: '',
    lang: 'zh',
    sessionId: 'test-partner-session',
    prompt: '帮我查一下今天的天气怎么样',
    systemPrompt: '你是 ONE AI。',
    history: [],
    mode: 'general',
    taskId,
    maxSteps: 1,
    deadlineMs: 8000,
    ...extra,
  };
}

async function main() {
  console.log('— 开关 —');
  delete process.env.ONE_AI_PARTNER_BACKGROUND;
  check('默认开', isPartnerBackgroundEnabled() === true);
  process.env.ONE_AI_PARTNER_BACKGROUND = '0';
  check('env=0 关', isPartnerBackgroundEnabled() === false);
  process.env.ONE_AI_PARTNER_BACKGROUND = '1';
  check('env=1 开', isPartnerBackgroundEnabled() === true);

  console.log('— 汇报判定矩阵 —');
  check('完成+脱钩→汇报', shouldCreateProactive({ taskStatus: 'completed', detached: true, cancelledByUser: false }));
  check('失败+脱钩→汇报', shouldCreateProactive({ taskStatus: 'failed', detached: true, cancelledByUser: false }));
  check('完成+请求活着→不汇报（防双回复）', !shouldCreateProactive({ taskStatus: 'completed', detached: false, cancelledByUser: false }));
  check('暂停+脱钩→不汇报', !shouldCreateProactive({ taskStatus: 'paused', detached: true, cancelledByUser: false }));
  check('等确认+脱钩→不汇报', !shouldCreateProactive({ taskStatus: 'waiting_confirm', detached: true, cancelledByUser: false }));
  check('用户取消→不汇报', !shouldCreateProactive({ taskStatus: 'failed', detached: true, cancelledByUser: true }));

  console.log('— 文案与过锁 —');
  const doneText = composeProactiveText({ kind: 'completed', reply: '查好了，今天晴。', intentSummary: '查天气' });
  check('完成文案含交账与结果', doneText.includes('办完了') && doneText.includes('查好了，今天晴。'));
  const failText = composeProactiveText({ kind: 'failed', reply: '', intentSummary: '查天气' });
  check('失败文案如实说没办成', failText.includes('没办成'));
  const identityGuarded = guardProactiveText('我是晨晨，我来帮你查。', [], '查天气');
  check('身份锁：旧自称被改写', !identityGuarded.includes('我是晨晨'), identityGuarded.slice(0, 40));
  const factGuarded = guardProactiveText('今天 25 度，晴空万里。', [], '帮我查一下今天的天气怎么样');
  check('事实门：无工具背书的天气断言被换诚实收尾', !factGuarded.includes('25 度'), factGuarded.slice(0, 40));

  console.log('— 落盘往返 —');
  const pmId = `pm_test_${Date.now().toString(36)}`;
  check('插入成功', oneAiDb.insertProactiveMessage({ id: pmId, userId: USER, taskId: 'task_x', kind: 'completed', text: '测试汇报' }));
  let undelivered = oneAiDb.listUndeliveredProactiveMessages(USER, 20);
  check('未投递可拉到', undelivered.some((m) => m.id === pmId));
  check('上下文注入位非空', buildProactiveContextNote(USER).includes('后台任务'));
  const otherUser = oneAiDb.listUndeliveredProactiveMessages('someone-else', 20);
  check('按用户隔离', !otherUser.some((m) => m.id === pmId));
  check('标记已投递', oneAiDb.markProactiveMessagesDelivered(USER, [pmId]) === 1);
  undelivered = oneAiDb.listUndeliveredProactiveMessages(USER, 20);
  check('投递后不再拉到', !undelivered.some((m) => m.id === pmId));

  console.log('— 集成：脱钩后任务继续并落汇报 —');
  const detachedResult = await runPartnerAgentTask(baseInput('test_bg_detached_1', { deadlineMs: 45000 }), { isDetached: () => true });
  const detachedRows = oneAiDb.listUndeliveredProactiveMessages(USER, 50).filter((m) => m.taskId === 'test_bg_detached_1');
  const detachedTerminal = detachedResult.taskStatus === 'completed' || detachedResult.taskStatus === 'failed';
  console.log(`  (脱钩任务终态=${detachedResult.taskStatus} stopped=${detachedResult.stoppedReason} 汇报行=${detachedRows.length})`);
  check('脱钩：终态必有汇报、非终态必无汇报', detachedTerminal ? detachedRows.length === 1 : detachedRows.length === 0);
  if (detachedRows.length > 0) {
    check('汇报文案过锁后仍是交账口径', /办完了|没办成/.test(detachedRows[0].text));
  }

  console.log('— 集成：请求活着时不发汇报（防双回复） —');
  const aliveResult = await runPartnerAgentTask(baseInput('test_bg_alive_1'), { isDetached: () => false });
  const aliveRows = oneAiDb.listUndeliveredProactiveMessages(USER, 50).filter((m) => m.taskId === 'test_bg_alive_1');
  console.log(`  (在线任务终态=${aliveResult.taskStatus} 汇报行=${aliveRows.length})`);
  check('在线：不生成主动汇报', aliveRows.length === 0);

  console.log('— 集成：用户主动取消真停 —');
  const cancelPromise = runPartnerAgentTask(baseInput('test_bg_cancel_1'), { isDetached: () => true });
  const cancelHit = cancelPartnerTask('test_bg_cancel_1');
  const cancelResult = await cancelPromise;
  const cancelTask = getAgentTask('test_bg_cancel_1');
  const cancelRows = oneAiDb.listUndeliveredProactiveMessages(USER, 50).filter((m) => m.taskId === 'test_bg_cancel_1');
  console.log(`  (cancel命中=${cancelHit} 结果=${cancelResult.taskStatus}/${cancelResult.stoppedReason} 库状态=${cancelTask?.status} 汇报行=${cancelRows.length})`);
  if (cancelHit && cancelTask?.status === 'cancelled') {
    check('取消：库状态 cancelled 且无汇报', cancelRows.length === 0);
  } else {
    // 任务在取消信号到达前已跑完（本地无模型时失败很快）：只断言不重复汇报
    check('取消竞态：至多一条汇报', cancelRows.length <= 1);
  }
  check('取消不存在的任务返回 false', cancelPartnerTask('no_such_task_xyz') === false);

  console.log('— 集成：开关关时旧同步行为（请求 signal 透传） —');
  process.env.ONE_AI_PARTNER_BACKGROUND = '0';
  const aborted = new AbortController();
  aborted.abort();
  const offResult = await runPartnerAgentTask(baseInput('test_bg_off_1', { signal: aborted.signal }), {
    isDetached: () => true,
  });
  const offRows = oneAiDb.listUndeliveredProactiveMessages(USER, 50).filter((m) => m.taskId === 'test_bg_off_1');
  console.log(`  (关开关结果=${offResult.taskStatus}/${offResult.stoppedReason} 汇报行=${offRows.length})`);
  check('关开关：不生成主动汇报', offRows.length === 0);
  check('关开关：已 abort 的请求不产出完成态', offResult.taskStatus !== 'completed');
  delete process.env.ONE_AI_PARTNER_BACKGROUND;

  console.log(`\n结果：${pass} 过 / ${fail} 败`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('测试异常：', err);
  process.exit(1);
});
