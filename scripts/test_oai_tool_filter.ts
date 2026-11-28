/**
 * ONE AUTONOMOUS INTELLIGENCE · 工具子集硬过滤验收脚本（接续轮次，缺口④）
 * 运行：npx tsx scripts/test_oai_tool_filter.ts
 *
 * 覆盖：
 * - listTextAgentTools 的 allowedTools 过滤（undefined 不限制 / 子集 / 空数组 / 未知工具名忽略 / coupleOnly 仍受成员边界约束）
 * - 编排器把角色 toolAllowlist 作为 allowedTools 传给每个子任务与合并调用（stub runTask 捕获）
 * 诚实边界：agentExecutor 内 executeToolCall 的名单外拦截与 coupleOnly 拦截同构，
 * 无模型 stub 可注入 decideNextStep，故不在此脚本做全链路执行级断言；声明层过滤已保证
 * 模型看不到名单外工具，执行层拦截为纵深防御。
 * 全程 stub，绝不真调模型，付费调用 0。
 */
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';

const testDir = fs.mkdtempSync(path.join(tmpdir(), 'oai-toolfilter-test-'));
process.env.EARTH_ONE_AI_DB_FILE = path.join(testDir, 'one_ai.db');
process.env.ONE_AGENT_ORCHESTRATOR = '1';

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function main() {
  const { listTextAgentTools, TEXT_AGENT_TOOL_NAMES } = await import('../server/ai/reasoningEngine.ts');
  const orch = await import('../server/agentOrchestrator/index.ts');
  const { OrchDb } = await import('../server/agentOrchestrator/db.ts');
  const { getOrchRole } = await import('../server/agentOrchestrator/roles.ts');

  // ---------- 1) 声明层过滤 ----------
  const full = listTextAgentTools(undefined);
  check('不限制时清单非空', full.length > 5, `len=${full.length}`);
  const fullNames = new Set(full.map((d) => d.name));

  const subset = listTextAgentTools(undefined, ['web_research', 'create_file']);
  check(
    '子集过滤只保留名单内工具',
    subset.length === 2 && subset.every((d) => ['web_research', 'create_file'].includes(d.name)),
    subset.map((d) => d.name).join(',')
  );

  const empty = listTextAgentTools(undefined, []);
  check('空数组 = 不给任何工具', empty.length === 0, `len=${empty.length}`);

  const withUnknown = listTextAgentTools(undefined, ['web_research', 'no_such_tool_xyz']);
  check(
    '未知工具名被忽略不报错',
    withUnknown.length === 1 && withUnknown[0].name === 'web_research',
    withUnknown.map((d) => d.name).join(',')
  );

  // coupleOnly 工具即使在名单内，非夫妻账号也拿不到（成员边界优先于子集）
  const coupleTools = TEXT_AGENT_TOOL_NAMES.filter((n) => fullNames.has(n) === false);
  const guestWithAll = listTextAgentTools(undefined, [...TEXT_AGENT_TOOL_NAMES]);
  check(
    '全名单对普通账号仍不含夫妻专属工具',
    guestWithAll.every((d) => !d.coupleOnly),
    `guest=${guestWithAll.length} full=${full.length} hidden=${coupleTools.length}`
  );
  const fixedWithAll = listTextAgentTools('00001', [...TEXT_AGENT_TOOL_NAMES]);
  check(
    '夫妻账号全名单可含夫妻工具（若已启用）',
    fixedWithAll.length >= guestWithAll.length,
    `fixed=${fixedWithAll.length} guest=${guestWithAll.length}`
  );

  // ---------- 2) 编排器透传 allowedTools ----------
  type AgentRunResult = import('../server/ai/agentExecutor.ts').AgentRunResult;
  const fakeResult = (reply: string): AgentRunResult => ({
    success: true,
    reply,
    taskId: 'stub_task',
    taskStatus: 'completed',
    resumed: false,
    steps: [],
    clientToolCalls: [],
    researchSources: [],
    movieResults: [],
    stoppedReason: 'completed',
    plan: null,
    totalTokens: 0,
  });
  const captured: Array<{ prompt: string; allowedTools?: string[] }> = [];
  const stubRunTask = async (input: any) => {
    captured.push({ prompt: String(input.prompt || ''), allowedTools: input.allowedTools });
    return fakeResult('stub 完成');
  };
  const stubPlanner = async () => [
    { id: 's1', role: 'researcher' as const, title: '查资料', prompt: 'PROMPT_RESEARCH', dependsOn: [] },
    { id: 's2', role: 'browser' as const, title: '开网页', prompt: 'PROMPT_BROWSER', dependsOn: [] },
  ];
  const db = new OrchDb(path.join(testDir, 'orch.db'));
  const res = await orch.runOrchestratedTask(
    { userId: 'userA', sessionId: 'sess1', goal: '过滤透传测试', deadlineMs: 60_000 },
    { runTask: stubRunTask, planner: stubPlanner, db, enabled: true }
  );
  check('编排完成', res.status === 'completed' || res.status === 'partial', res.status);

  const researchCall = captured.find((c) => c.prompt.includes('PROMPT_RESEARCH'));
  const browserCall = captured.find((c) => c.prompt.includes('PROMPT_BROWSER'));
  const researcherAllow = getOrchRole('researcher').toolAllowlist;
  const browserAllow = getOrchRole('browser').toolAllowlist;
  check(
    'researcher 子任务带自己的工具子集',
    JSON.stringify(researchCall?.allowedTools) === JSON.stringify(researcherAllow),
    JSON.stringify(researchCall?.allowedTools)
  );
  check(
    'browser 子任务带自己的工具子集',
    JSON.stringify(browserCall?.allowedTools) === JSON.stringify(browserAllow),
    JSON.stringify(browserCall?.allowedTools)
  );
  check(
    '两个角色的子集互不相同（确为按角色过滤）',
    JSON.stringify(researcherAllow) !== JSON.stringify(browserAllow)
  );
  const mergeCall = captured.find((c) => c.prompt.includes('合并成一份完整'));
  if (mergeCall) {
    check(
      '合并调用带 master 工具子集',
      JSON.stringify(mergeCall.allowedTools) === JSON.stringify(getOrchRole('master').toolAllowlist),
      JSON.stringify(mergeCall.allowedTools)
    );
  } else {
    check('合并调用存在（单层双任务应触发合并）', false, `calls=${captured.length}`);
  }

  console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('TEST CRASH', err);
  process.exit(1);
});
