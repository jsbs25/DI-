/**
* ONE AUTONOMOUS INTELLIGENCE · One Orchestrator 验收脚本
* 运行：npx tsx scripts/test_oai_orchestrator.ts
*
* 覆盖：角色工具子集真实性、拆解清洗/分层、并行上限、失败隔离、
* planner 坏 JSON 降级单任务、合并与确定性兜底、总时限熔断、
* 确定性核对、记录落库、路由 401/隔离/404、Runtime executor。
* 全程 stub runTask/planner，绝不真调模型，付费调用 0。
*/
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir} from 'node:os';

// 必须在导入被测模块前把 DB 指到临时文件，避免碰真实 server_data
const testDir = fs.mkdtempSync(path.join(tmpdir(), 'oai-orch-test-'));
process.env.EARTH_ONE_AI_DB_FILE = path.join(testDir, 'one_ai.db');
process.env.ONE_AGENT_ORCHESTRATOR = '1';

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
console.log(`${ok? 'PASS': 'FAIL'} ${label}${detail? ` — ${detail}`: ''}`);
if (!ok) failures += 1;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
const orch = await import('../server/agentOrchestrator/index.ts');
const { OrchDb} = await import('../server/agentOrchestrator/db.ts');
const expressMod = await import('express');
const express = expressMod.default;
const { getUnifiedTaskForUser } = await import('../server/agentRuntime/unifiedTaskStore.ts');

type AgentRunResult = import('../server/ai/agentExecutor.ts').AgentRunResult;
const fakeResult = (reply: string, extra: Partial<AgentRunResult> = {}): AgentRunResult => ({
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
...extra,
});

// ---------- 1) 角色定义 ----------
const roles = orch.listOrchRoles();
check('七个角色齐全', roles.length === 7, roles.map((r) => r.id).join(','));
check(
'角色 id 与定版一致',
['master', 'researcher', 'browser', 'developer', 'tester', 'security', 'ops'].every((id) =>
roles.some((r) => r.id === id)
)
);
const toolCheck = orch.validateRoleToolAllowlists();
check('全部角色工具子集都是真实工具', toolCheck.ok, JSON.stringify(toolCheck.invalid));
check(
'角色提示词只自称 ONE AI 且不提其他模型名',
roles.every(
(r) =>
r.systemPrompt.includes('ONE AI') &&
!/(ChatGPT|Claude|Gemini|DeepSeek|GPT-)/i.test(r.systemPrompt)
)
);
check('每个角色都有步数建议', roles.every((r) => r.maxSteps >= 1 && r.maxSteps <= 8));

// ---------- 2) 拆解清洗与分层 ----------
const cleaned = orch.sanitizePlannedSubtasks(
[
{ id: 'a', role: 'researcher', title: '查资料', prompt: '查一下', dependsOn: []},
{ id: 'b', role: 'not_a_role', title: '坏角色', prompt: 'x', dependsOn: []},
{ id: 'c', role: 'tester', title: '验收', prompt: '验收一下', dependsOn: ['a', 'ghost']},
{ id: 'd', role: 'ops', title: '无指令', prompt: '', dependsOn: []},
],
6
);
check('清洗：坏角色与空指令被剔除', cleaned!== null && cleaned.length === 2, `len=${cleaned?.length}`);
check('清洗：悬空依赖被过滤', cleaned!== null && cleaned[1].dependsOn.join(',') === 'a');
const cyc = orch.sanitizePlannedSubtasks(
[
{ id: 'x', role: 'researcher', title: 'x', prompt: 'x', dependsOn: ['y']},
{ id: 'y', role: 'tester', title: 'y', prompt: 'y', dependsOn: ['x']},
],
6
);
check('清洗：成环依赖被清空（不丢任务）', cyc!== null && cyc.every((s) => s.dependsOn.length === 0));
check('清洗：非数组返回 null', orch.sanitizePlannedSubtasks('nope', 6) === null);
const layers = orch.layerSubtasks([
{ id: 's1', role: 'researcher', title: '1', prompt: 'p', dependsOn: []},
{ id: 's2', role: 'browser', title: '2', prompt: 'p', dependsOn: ['s1']},
{ id: 's3', role: 'tester', title: '3', prompt: 'p', dependsOn: ['s1']},
{ id: 's4', role: 'ops', title: '4', prompt: 'p', dependsOn: []},
]);
check(
'分层：无依赖同层、依赖者后一层',
layers.length === 2 && layers[0].map((s) => s.id).join(',') === 's1,s4' && layers[1].map((s) => s.id).join(',') === 's2,s3',
JSON.stringify(layers.map((l) => l.map((s) => s.id)))
);
check('降级角色启发式：代码→开发', orch.pickFallbackRole('帮我改这段代码') === 'developer');
check('降级角色启发式：安全→安全', orch.pickFallbackRole('审查一下隐私风险') === 'security');
check('降级角色启发式：默认→研究', orch.pickFallbackRole('安曼天气怎么样') === 'researcher');

// ---------- 3) 全流程：拆解+分层并行+失败隔离+合并+落库 ----------
const db1 = new OrchDb(path.join(testDir, 't1.db'));
const callLog: Array<{ role: string; title: string; phase: 'start' | 'end'; at: number}> = [];
let active = 0;
let maxActive = 0;
let runTaskCalls = 0;
const stubRunTask = async (input: any): Promise<AgentRunResult> => {
runTaskCalls += 1;
const roleMatch = /\[ONE-ORCH-ROLE:([a-z]+)\]/.exec(String(input.systemPrompt || ''));
const role = roleMatch? roleMatch[1]: '?';
const prompt = String(input.prompt || '');
if (role === 'master' && prompt.includes('合并')) {
return fakeResult('MERGE-REPORT 研究与浏览器结果已整合；验收子任务没成功，已注明。');
}
const titleMatch = /你负责的子任务：([^\n]+)/.exec(prompt);
const title = titleMatch? titleMatch[1].trim(): '?';
active += 1;
maxActive = Math.max(maxActive, active);
callLog.push({ role, title, phase: 'start', at: Date.now()});
await sleep(30);
callLog.push({ role, title, phase: 'end', at: Date.now()});
active -= 1;
if (role === 'tester') {
return fakeResult('', { success: false, stoppedReason: 'model_error', taskStatus: 'failed'});
}
return fakeResult(`${role} 完成了「${title}」，依据：stub 结果。`);
};
const stubPlanner = async () => [
{ id: 's1', role: 'researcher' as const, title: '查背景资料', prompt: '查背景', dependsOn: []},
{ id: 's2', role: 'browser' as const, title: '打开官网核对', prompt: '打开官网', dependsOn: ['s1']},
{ id: 's3', role: 'tester' as const, title: '验收结果', prompt: '验收', dependsOn: ['s1']},
];
const events: string[] = [];
const res1 = await orch.runOrchestratedTask(
{
userId: 'userA',
sessionId: 'sess1',
goal: '调研并核对某主题',
deadlineMs: 60_000,
onEvent: (e) => events.push(e.phase),
},
{ runTask: stubRunTask, planner: stubPlanner, db: db1, enabled: true}
);
check('全流程：状态 partial（一个子任务失败不拖垮全程）', res1.status === 'partial', res1.status);
check('全流程：报告用上主控合并结果', res1.report.includes('MERGE-REPORT'));
check(
'全流程：子任务状态正确',
res1.subtasks.map((s) => `${s.id}:${s.status}`).join(',') === 's1:completed,s2:completed,s3:failed',
JSON.stringify(res1.subtasks.map((s) => `${s.id}:${s.status}`))
);
const s1End = callLog.find((c) => c.title === '查背景资料' && c.phase === 'end');
const s2Start = callLog.find((c) => c.title === '打开官网核对' && c.phase === 'start');
const s3Start = callLog.find((c) => c.title === '验收结果' && c.phase === 'start');
check(
'全流程：依赖层在上游完成后才启动',
Boolean(s1End && s2Start && s3Start && s2Start.at >= s1End.at && s3Start.at >= s1End.at)
);
check('全流程：同层确实并行（峰值并发≥2）', maxActive >= 2, `maxActive=${maxActive}`);
check(
'全流程：事件齐全',
['planning', 'planned', 'subtask_started', 'subtask_done', 'subtask_failed', 'merging', 'finished'].every((p) =>
events.includes(p)
),
events.join(',')
);
const stored1 = db1.getRun('userA', res1.runId);
check('落库：run 记录存在且状态 partial', stored1!== null && stored1.run.status === 'partial');
check('落库：3 条子任务记录', stored1!== null && stored1.subtasks.length === 3);
check('落库：报告已存', stored1!== null && stored1.run.report.includes('MERGE-REPORT'));
check('隔离：别人查不到这条记录', db1.getRun('userB', res1.runId) === null);
check('隔离：列表按用户过滤', db1.listRuns('userB').length === 0 && db1.listRuns('userA').length === 1);
check('统一运行时：编排父任务有统一 ID', Boolean(res1.unifiedTaskId), String(res1.unifiedTaskId || 'missing'));
const unifiedRes1 = res1.unifiedTaskId ? getUnifiedTaskForUser('userA', res1.unifiedTaskId) : null;
check('统一运行时：部分完成父任务保持 paused', unifiedRes1?.status === 'paused', unifiedRes1?.status || 'missing');
check('统一运行时：其他账号不能读取父任务', res1.unifiedTaskId ? getUnifiedTaskForUser('userB', res1.unifiedTaskId) === null : false);


// ---------- 4) planner 返回 null → 单任务直跑 ----------
const db2 = new OrchDb(path.join(testDir, 't2.db'));
const res2 = await orch.runOrchestratedTask(
{ userId: 'userA', sessionId: 'sess2', goal: '帮我查一下安曼天气', deadlineMs: 60_000},
{ runTask: stubRunTask, planner: async () => null, db: db2, enabled: true}
);
check('降级：单子任务', res2.subtasks.length === 1, JSON.stringify(res2.subtasks));
check('降级：状态 completed', res2.status === 'completed', res2.status);
check('降级：报告即子任务结果（不额外合并）', res2.report.includes('researcher 完成了'));

// ---------- 5) 默认 planner 坏 JSON → 降级；好 JSON → 拆解 ----------
const db3 = new OrchDb(path.join(testDir, 't3.db'));
const badJsonRunTask = async (input: any): Promise<AgentRunResult> => {
const prompt = String(input.prompt || '');
if (prompt.includes('拆成最多')) return fakeResult('这不是 JSON，随便说说');
return fakeResult('单任务直跑完成，依据：stub。');
};
const res3 = await orch.runOrchestratedTask(
{ userId: 'userA', sessionId: 'sess3', goal: '随便做点什么', deadlineMs: 60_000},
{ runTask: badJsonRunTask, db: db3, enabled: true}
);
check('默认 planner 坏 JSON：降级单任务且完成', res3.subtasks.length === 1 && res3.status === 'completed', res3.status);

const db4 = new OrchDb(path.join(testDir, 't4.db'));
const goodJsonRunTask = async (input: any): Promise<AgentRunResult> => {
const prompt = String(input.prompt || '');
if (prompt.includes('拆成最多')) {
return fakeResult(
JSON.stringify({
subtasks: [
{ id: 'a', role: 'researcher', title: '查资料', prompt: '查', dependsOn: []},
{ id: 'b', role: 'developer', title: '写产物', prompt: '写', dependsOn: ['a']},
],
})
);
}
if (prompt.includes('合并')) return fakeResult('合并完成：两步都好。');
return fakeResult('子任务完成，依据：stub。');
};
const res4 = await orch.runOrchestratedTask(
{ userId: 'userA', sessionId: 'sess4', goal: '查完再写成文件', deadlineMs: 60_000},
{ runTask: goodJsonRunTask, db: db4, enabled: true}
);
check('默认 planner 好 JSON：拆成 2 个子任务', res4.subtasks.length === 2, JSON.stringify(res4.subtasks.map((s) => s.id)));
check('默认 planner 好 JSON：全部完成', res4.status === 'completed', res4.status);

// ---------- 6) 合并失败 → 确定性兜底 ----------
const db5 = new OrchDb(path.join(testDir, 't5.db'));
const mergeFailRunTask = async (input: any): Promise<AgentRunResult> => {
const prompt = String(input.prompt || '');
if (prompt.includes('合并')) throw new Error('merge boom');
return fakeResult('子任务结果文本。');
};
const res5 = await orch.runOrchestratedTask(
{ userId: 'userA', sessionId: 'sess5', goal: '两步任务', deadlineMs: 60_000},
{
runTask: mergeFailRunTask,
planner: async () => [
{ id: 'a', role: 'researcher' as const, title: '第一步', prompt: '做一', dependsOn: []},
{ id: 'b', role: 'tester' as const, title: '第二步', prompt: '做二', dependsOn: ['a']},
],
db: db5,
enabled: true,
}
);
check('合并失败：确定性报告兜底', res5.report.includes('研究 · 第一步') && res5.report.includes('子任务结果文本'));
check('合并失败：状态仍 completed', res5.status === 'completed', res5.status);

// ---------- 7) 开关关闭：不调模型 ----------
const beforeCalls = runTaskCalls;
const res6 = await orch.runOrchestratedTask(
{ userId: 'userA', sessionId: 'sess6', goal: '不该执行', deadlineMs: 60_000},
{ runTask: stubRunTask, planner: stubPlanner, db: db5, enabled: false}
);
check('开关关：状态 failed 且说明未启用', res6.status === 'failed' && res6.report.includes('还没启用'));
check('开关关：runTask 一次都没调', runTaskCalls === beforeCalls);

// ---------- 8) 总时限熔断：第二层被跳过 ----------
const db7 = new OrchDb(path.join(testDir, 't7.db'));
const slowRunTask = async (): Promise<AgentRunResult> => {
await sleep(160);
return fakeResult('慢子任务完成。');
};
const t0 = Date.now();
const res7 = await orch.runOrchestratedTask(
{ userId: 'userA', sessionId: 'sess7', goal: '慢任务', deadlineMs: 100},
{
runTask: slowRunTask,
planner: async () => [
{ id: 'a', role: 'researcher' as const, title: '慢的第一步', prompt: '慢', dependsOn: []},
{ id: 'b', role: 'tester' as const, title: '第二步', prompt: '二', dependsOn: ['a']},
],
db: db7,
enabled: true,
}
);
check('时限熔断：状态 timeout', res7.status === 'timeout', res7.status);
check('时限熔断：第二层子任务被跳过', res7.subtasks[1].status === 'skipped', JSON.stringify(res7.subtasks));
check('时限熔断：没有无限挂起', Date.now() - t0 < 5_000, `${Date.now() - t0}ms`);

// ---------- 9) 并发上限 3 ----------
const db8 = new OrchDb(path.join(testDir, 't8.db'));
let active8 = 0;
let maxActive8 = 0;
const concRunTask = async (): Promise<AgentRunResult> => {
active8 += 1;
maxActive8 = Math.max(maxActive8, active8);
await sleep(40);
active8 -= 1;
return fakeResult('完成。');
};
const res8 = await orch.runOrchestratedTask(
{ userId: 'userA', sessionId: 'sess8', goal: '六件并行的事', deadlineMs: 60_000},
{
runTask: concRunTask,
planner: async () =>
[1, 2, 3, 4, 5, 6].map((n) => ({
id: `s${n}`,
role: 'researcher' as const,
title: `并行 ${n}`,
prompt: '做',
dependsOn: [],
})),
db: db8,
enabled: true,
mergeWithModel: false,
}
);
check('并发上限：峰值 ≤3', maxActive8 <= 3, `maxActive=${maxActive8}`);
check('并发上限：6 个子任务全部完成', res8.status === 'completed' && res8.subtasks.length === 6, res8.status);

// ---------- 10) 确定性核对：无证据声称被拦 ----------
const db9 = new OrchDb(path.join(testDir, 't9.db'));
const lieRunTask = async (): Promise<AgentRunResult> =>
fakeResult('文件已保存好了，放心。', {
steps: [
{ step: 1, tool: 'create_file', argsSummary: '', ok: false, resultSummary: '建文件失败'} as any,
],
});
const res9 = await orch.runOrchestratedTask(
{ userId: 'userA', sessionId: 'sess9', goal: '把结果存成文件', deadlineMs: 60_000},
{ runTask: lieRunTask, planner: async () => null, db: db9, enabled: true}
);
check('核对：无证据声称被判未通过', res9.verification!== undefined && res9.verification.verified === false);
check('核对：报告带核对提示', res9.report.includes('核对提示'));

// ---------- 10A) 汇总文本核验失败时，父任务不得误报 completed ----------
const db10ClaimGuard = new OrchDb(path.join(testDir, 't10-claim-guard.db'));
const unsupportedFinalClaimTask = async (): Promise<AgentRunResult> => fakeResult(
  '文件已保存好了，放心。',
  {
    steps: [
      { step: 1, tool: 'memory_search', argsSummary: '', ok: true, resultSummary: '已检索到记录' } as any,
    ],
    verification: {
      verified: true,
      checks: [{ step: 1, tool: 'memory_search', pass: true, evidence: '已检索到记录' }],
      gaps: [],
      modelCheck: null,
    } as any,
  },
);
const res10 = await orch.runOrchestratedTask(
  { userId: 'userA', sessionId: 'sess10', goal: '把结果存成文件', deadlineMs: 60_000 },
  { runTask: unsupportedFinalClaimTask, planner: async () => null, db: db10ClaimGuard, enabled: true },
);
check('最终核验门：无工具证据的完成声称不能标记 completed',
  res10.status === 'partial' && res10.verification?.verified === false,
  `status=${res10.status}; verified=${String(res10.verification?.verified)}`);


// ---------- 10B) 不把 AgentExecutor 的 paused/max_steps 误报为子任务完成 ----------
const db11 = new OrchDb(path.join(testDir, 't11.db'));
const misleadingRunTask = async (): Promise<AgentRunResult> =>
fakeResult('任务还没全部做完。', { taskStatus: 'paused', stoppedReason: 'max_steps' });
const res11 = await orch.runOrchestratedTask(
{ userId: 'userA', sessionId: 'sess11', goal: '必须完整完成的任务', deadlineMs: 60_000},
{ runTask: misleadingRunTask, planner: async () => null, db: db11, enabled: true}
);
check('验收门：paused / max_steps 不能标记子任务完成', res11.status === 'failed' && res11.subtasks[0]?.status === 'failed', JSON.stringify(res11.subtasks));

// ---------- 11) 路由：401 / 503 / 隔离 / 404 / roles ----------
const routeDb = new OrchDb(path.join(testDir, 'routes.db'));
const getSessionUser = (req: any) => {
const id = String(req.headers['x-test-user'] || '').trim();
return id? { id}: undefined;
};
const app = express();
app.use(express.json());
orch.registerAgentOrchestratorRoutes(app, {
getSessionUser,
runTask: stubRunTask,
planner: stubPlanner,
db: routeDb,
enabled: true,
});
const server = app.listen(0, '127.0.0.1');
await new Promise<void>((resolve) => server.once('listening', resolve));
const port = (server.address() as any).port;
const base = `http://127.0.0.1:${port}`;
try {
const noAuth = await fetch(`${base}/api/agent-orchestrator/run`, {
method: 'POST',
headers: { 'content-type': 'application/json'},
body: JSON.stringify({ goal: 'x'}),
});
check('路由：未登录 401', noAuth.status === 401, String(noAuth.status));

const noGoal = await fetch(`${base}/api/agent-orchestrator/run`, {
method: 'POST',
headers: { 'content-type': 'application/json', 'x-test-user': 'userA'},
body: JSON.stringify({}),
});
check('路由：缺 goal 400', noGoal.status === 400, String(noGoal.status));

const runRes = await fetch(`${base}/api/agent-orchestrator/run`, {
method: 'POST',
headers: { 'content-type': 'application/json', 'x-test-user': 'userA'},
body: JSON.stringify({ goal: '调研并核对某主题', deadlineMs: 60_000}),
});
const runJson: any = await runRes.json();
check('路由：同步跑通并返回 runId', runRes.status === 200 && runJson.success === true && Boolean(runJson.runId), JSON.stringify(runJson).slice(0, 200));
check('路由：返回子任务与报告', Array.isArray(runJson.subtasks) && runJson.subtasks.length === 3 && String(runJson.report).includes('MERGE-REPORT'));

const listA: any = await (await fetch(`${base}/api/agent-orchestrator/runs`, { headers: { 'x-test-user': 'userA'}})).json();
const listB: any = await (await fetch(`${base}/api/agent-orchestrator/runs`, { headers: { 'x-test-user': 'userB'}})).json();
check('路由隔离：A 能看到自己的记录', listA.runs?.length === 1);
check('路由隔离：B 看不到 A 的记录', listB.runs?.length === 0);

const getB = await fetch(`${base}/api/agent-orchestrator/runs/${runJson.runId}`, { headers: { 'x-test-user': 'userB'}});
check('路由隔离：B 取 A 的记录 404', getB.status === 404, String(getB.status));
const getA: any = await (await fetch(`${base}/api/agent-orchestrator/runs/${runJson.runId}`, { headers: { 'x-test-user': 'userA'}})).json();
check('路由：A 取自己的记录含子任务', getA.success === true && getA.subtasks?.length === 3);

const rolesRes: any = await (await fetch(`${base}/api/agent-orchestrator/roles`, { headers: { 'x-test-user': 'userA'}})).json();
check('路由：roles 返回 7 个角色', rolesRes.roles?.length === 7);
} finally {
server.close();
}

const appOff = express();
appOff.use(express.json());
orch.registerAgentOrchestratorRoutes(appOff, { getSessionUser, db: routeDb, enabled: false});
const serverOff = appOff.listen(0, '127.0.0.1');
await new Promise<void>((resolve) => serverOff.once('listening', resolve));
try {
const portOff = (serverOff.address() as any).port;
const offRes = await fetch(`http://127.0.0.1:${portOff}/api/agent-orchestrator/run`, {
method: 'POST',
headers: { 'content-type': 'application/json', 'x-test-user': 'userA'},
body: JSON.stringify({ goal: 'x'}),
});
check('路由：开关关返回 503', offRes.status === 503, String(offRes.status));
} finally {
serverOff.close();
}

// ---------- 12) Runtime executor ----------
const db10 = new OrchDb(path.join(testDir, 't10.db'));
const executor = orch.createOrchestratedExecutor({
runTask: stubRunTask,
planner: async () => null,
db: db10,
enabled: true,
});
const execOut = await executor({ prompt: '帮我查一下安曼天气', userId: 'userA', sessionId: 'rt1'});
check('Runtime executor：返回 {result, runId, status}', Boolean(execOut.result) && Boolean(execOut.runId) && execOut.status === 'completed', JSON.stringify(execOut).slice(0, 160));

for (const d of [db1, db2, db3, db4, db5, db7, db8, db9, db10, db11, routeDb]) d.close();
const { closeRuntimeDb } = await import('../server/agentRuntime/runtimeDb.ts');
closeRuntimeDb();
fs.rmSync(testDir, { recursive: true, force: true});

console.log(failures === 0? '\n全部通过': `\n${failures} 项失败`);
process.exit(failures === 0? 0: 1);
}

main().catch((err) => {
console.error('测试脚本异常：', err);
process.exit(1);
});
