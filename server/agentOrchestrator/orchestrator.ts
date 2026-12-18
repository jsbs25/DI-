/**
* ONE AUTONOMOUS INTELLIGENCE · One Orchestrator 多智能体协作 — 编排核心
*
* 流程：主控拆解（注入 planner，默认一次 runAgentTask 产出结构化子任务 JSON）
* → 子任务按 dependsOn 分层、同层并行（并发上限 3）
* → 每个子任务按角色调 runTask（默认现有 runAgentTask，带角色提示词与工具子集）
* → 主控合并（一次 runTask 汇总，失败降级确定性拼接）
* → resultVerifier 确定性核对（步骤核对 + 无证据声称拦截）
* → 写 agent_orch_runs / agent_orch_subtasks 记录 → 返回报告。
*
* 失败处理：子任务失败不拖垮全程（记录、继续其他、报告注明）；总时限熔断；
* 子任务数上限默认 6。开关 ONE_AGENT_ORCHESTRATOR==='1' 才启用。
*
* 诚实边界：角色是提示词+工具子集分工，不是独立模型进程；工具子集已是
* 代码级硬过滤（allowedTools 声明过滤+执行拦截），确认门仍由 agentExecutor 把守。
* 测试绝不真调模型：runTask 与 planner 均可经 deps 注入 stub。
*/
import { randomBytes} from 'node:crypto';
import { runAgentTask, type AgentRunInput, type AgentRunResult} from '../ai/agentExecutor.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import { extractJsonObjectFromText} from '../ai/unifiedAiCore.ts';
import {
applyClaimCheck,
summarizeChecks,
type StepCheck,
type VerifyConclusion,
} from '../ai/resultVerifier.ts';
import type { AIConversationMessage} from '../aiConversation.ts';
import type { UserTier} from '../oneAi/types.ts';
import { getOrchDb, type OrchDb, type OrchRunStatus} from './db.ts';
import {
  createOrReuseUnifiedTask,
  recordUnifiedTaskCheckpoint,
  completeOrCancelUnifiedTask,
  type UnifiedTaskChannel,
} from '../agentRuntime/unifiedTaskStore.ts';
import {
buildRoleSystemPrompt,
getOrchRole,
isOrchRoleId,
listOrchRoles,
type OrchRoleId,
} from './roles.ts';

/** 开关：走集中开关表（默认开，env '0' 可关回滚） */
export function isAgentOrchestratorEnabled(): boolean {
return isOneAiSwitchOn('ONE_AGENT_ORCHESTRATOR');
}

export const ORCH_DEFAULT_MAX_SUBTASKS = 6;
export const ORCH_HARD_MAX_SUBTASKS = 8;
export const ORCH_CONCURRENCY_LIMIT = 3;
export const ORCH_DEFAULT_DEADLINE_MS = 300_000;

export interface PlannedSubtask {
id: string;
role: OrchRoleId;
title: string;
prompt: string;
dependsOn: string[];
}

export interface OrchPlannerInput {
goal: string;
lang: string;
maxSubtasks: number;
roles: Array<{ id: OrchRoleId; nameZh: string; dutyZh: string}>;
}

/** 主控拆解函数：返回子任务数组；返回 null/抛错 → 降级单任务直跑 */
export type OrchPlannerFn = (input: OrchPlannerInput) => Promise<PlannedSubtask[] | null>;

/** 子任务执行函数：默认 runAgentTask，测试注入 stub（绝不真调模型） */
export type OrchRunTaskFn = (input: AgentRunInput) => Promise<AgentRunResult>;

export interface OrchEvent {
type: 'orch_step';
phase:
| 'planning'
| 'planned'
| 'subtask_started'
| 'subtask_done'
| 'subtask_failed'
| 'merging'
| 'finished';
runId: string;
subtaskId?: string;
role?: OrchRoleId;
title?: string;
message: string;
}

export interface OrchestratedInput {
userId: string;
sessionId: string;
goal: string;
/** 调用方预生成 runId（前端进度轮询用）：合法格式才采用，否则服务端生成 */
runId?: string;
executionChannel?: UnifiedTaskChannel;
lang?: string;
userTier?: UserTier;
maxSubtasks?: number;
deadlineMs?: number;
onEvent?: (event: OrchEvent) => void;
/** 以下为透传给 runAgentTask 的可选上下文（不传用安全默认值） */
subjectKey?: string;
memberNumber?: string;
authUserId?: string;
urlProfileKey?: string;
history?: AIConversationMessage[];
signal?: AbortSignal;
}

export interface OrchestratedDeps {
runTask?: OrchRunTaskFn;
planner?: OrchPlannerFn;
db?: OrchDb;
/** 显式覆盖开关（测试用）；不传则读环境变量 ONE_AGENT_ORCHESTRATOR */
enabled?: boolean;
/** 是否用一次 runTask 做主控合并（默认 true；单子任务不合并） */
mergeWithModel?: boolean;
/** 同层并发上限（默认 3） */
concurrency?: number;
}

export interface OrchSubtaskOutcome {
id: string;
role: OrchRoleId;
title: string;
status: 'completed' | 'failed' | 'skipped';
summary: string;
}

export interface OrchestratedResult {
runId: string;
unifiedTaskId?: string;
childUnifiedTaskIds?: string[];
status: OrchRunStatus;
report: string;
subtasks: OrchSubtaskOutcome[];
verification?: VerifyConclusion;
}

function newRunId(): string {
return `orch_${Date.now().toString(36)}_${randomBytes(5).toString('hex')}`;
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
const n = Number(v);
if (!Number.isFinite(n)) return fallback;
return Math.max(min, Math.min(max, Math.floor(n)));
}

/** 单任务降级时的角色启发式（确定性，不调模型） */
export function pickFallbackRole(goal: string): OrchRoleId {
const t = String(goal || '');
if (/(安全|隐私|权限|风险|密钥|审查)/.test(t)) return 'security';
if (/(测试|验收|核对|检查.*(对不对|是否)|验证)/.test(t)) return 'tester';
if (/(运维|部署|服务器|状态|监控|提醒)/.test(t)) return 'ops';
if (/(代码|开发|仓库|文件|写.*(程序|脚本|文档)|实现)/.test(t)) return 'developer';
if (/(打开|网页|网站|浏览器|视频|页面)/.test(t)) return 'browser';
return 'researcher';
}

/** 校验并清洗 planner 产出：角色合法、id 唯一、依赖只指向已有 id、去环、限量 */
export function sanitizePlannedSubtasks(raw: unknown, maxSubtasks: number): PlannedSubtask[] | null {
if (!Array.isArray(raw) || raw.length === 0) return null;
const capped = clampInt(maxSubtasks, 1, ORCH_HARD_MAX_SUBTASKS, ORCH_DEFAULT_MAX_SUBTASKS);
const seen = new Set<string>();
const cleaned: PlannedSubtask[] = [];
for (const item of raw.slice(0, capped)) {
if (!item || typeof item!== 'object') continue;
const obj = item as Record<string, unknown>;
const roleRaw = String(obj.role || '').trim();
if (!isOrchRoleId(roleRaw)) continue;
let id = String(obj.id || '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
if (!id) id = `s${cleaned.length + 1}`;
if (seen.has(id)) id = `${id}_${cleaned.length + 1}`;
seen.add(id);
const title = String(obj.title || '').trim().slice(0, 80) || `子任务 ${cleaned.length + 1}`;
const prompt = String(obj.prompt || obj.task || '').trim().slice(0, 2000);
if (!prompt) continue;
const dependsOn = Array.isArray(obj.dependsOn)
? [...new Set(obj.dependsOn.map((d) => String(d).trim()).filter(Boolean))]
: [];
cleaned.push({ id, role: roleRaw, title, prompt, dependsOn});
}
if (cleaned.length === 0) return null;
const ids = new Set(cleaned.map((s) => s.id));
for (const s of cleaned) {
s.dependsOn = s.dependsOn.filter((d) => ids.has(d) && d!== s.id);
}
// 去环：拓扑分层时若发现环，把环上节点的依赖清空（降级为同层并行，不丢任务）
if (hasCycle(cleaned)) {
for (const s of cleaned) s.dependsOn = [];
}
return cleaned;
}

function hasCycle(subtasks: PlannedSubtask[]): boolean {
const indegree = new Map<string, number>();
const edges = new Map<string, string[]>();
for (const s of subtasks) {
indegree.set(s.id, 0);
edges.set(s.id, []);
}
for (const s of subtasks) {
for (const dep of s.dependsOn) {
edges.get(dep)?.push(s.id);
indegree.set(s.id, (indegree.get(s.id) || 0) + 1);
}
}
const queue = subtasks.filter((s) => (indegree.get(s.id) || 0) === 0).map((s) => s.id);
let visited = 0;
while (queue.length > 0) {
const cur = queue.shift() as string;
visited += 1;
for (const next of edges.get(cur) || []) {
const d = (indegree.get(next) || 0) - 1;
indegree.set(next, d);
if (d === 0) queue.push(next);
}
}
return visited!== subtasks.length;
}

/** 按 dependsOn 拓扑分层：同层互不依赖可并行，层间串行 */
export function layerSubtasks(subtasks: PlannedSubtask[]): PlannedSubtask[][] {
const done = new Set<string>();
const layers: PlannedSubtask[][] = [];
let remaining = [...subtasks];
while (remaining.length > 0) {
const layer = remaining.filter((s) => s.dependsOn.every((d) => done.has(d)));
if (layer.length === 0) {
// 理论上 sanitize 已去环；兜底整层并行，避免死循环
layers.push(remaining);
break;
}
layers.push(layer);
for (const s of layer) done.add(s.id);
remaining = remaining.filter((s) =>!done.has(s.id));
}
return layers;
}

async function runWithConcurrency<T>(
items: T[],
limit: number,
worker: (item: T) => Promise<void>
): Promise<void> {
const cap = Math.max(1, Math.min(ORCH_CONCURRENCY_LIMIT, limit || ORCH_CONCURRENCY_LIMIT));
let index = 0;
const runners: Array<Promise<void>> = [];
const next = async (): Promise<void> => {
while (index < items.length) {
const current = items[index];
index += 1;
await worker(current);
}
};
for (let i = 0; i < Math.min(cap, items.length); i += 1) runners.push(next());
await Promise.all(runners);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
if (!Number.isFinite(ms) || ms <= 0) return promise;
return Promise.race([
promise,
new Promise<never>((_resolve, reject) => {
setTimeout(() => reject(new Error(`orch_subtask_timeout_${ms}ms`)), ms);
}),
]);
}

/**
* 默认主控拆解：一次 runTask（master 角色）产出结构化子任务 JSON。
* 解析/校验失败返回 null，由上层降级单任务直跑（不报错给用户）。
*/
export function createDefaultPlanner(runTask: OrchRunTaskFn, base: {
userId: string;
sessionId: string;
subjectKey: string;
userTier: UserTier;
urlProfileKey: string;
memberNumber?: string;
authUserId?: string;
signal?: AbortSignal;
deadlineMs: number;
}): OrchPlannerFn {
return async (input) => {
const roleList = input.roles.map((r) => `${r.id}（${r.nameZh}：${r.dutyZh}）`).join('\n');
const prompt = [
'请把下面目标拆成最多 ' + input.maxSubtasks + ' 个子任务并分配角色，只输出 JSON，不要输出其他文字。',
'格式：{"subtasks":[{"id":"s1","role":"researcher","title":"子任务标题","prompt":"给该角色的具体指令","dependsOn":[]}]}',
'规则：role 只能从角色列表里选；dependsOn 填必须先完成的子任务 id，没有就填 []；能并行的不要乱加依赖；简单目标只拆 1 个子任务。',
'',
'可用角色：',
roleList,
'',
'目标：' + input.goal,
].join('\n');
try {
const result = await runTask({
userId: base.userId,
subjectKey: base.subjectKey,
userTier: base.userTier,
memberNumber: base.memberNumber,
authUserId: base.authUserId,
urlProfileKey: base.urlProfileKey,
lang: input.lang,
sessionId: base.sessionId,
prompt,
systemPrompt: buildRoleSystemPrompt(getOrchRole('master')),
history: [],
maxSteps: 1,
allowedTools: getOrchRole('master').toolAllowlist,
deadlineMs: Math.min(60_000, Math.max(5_000, base.deadlineMs)),
signal: base.signal,
});
if (!result.success ||!result.reply.trim()) return null;
const parsed = extractJsonObjectFromText<Record<string, unknown>>(result.reply);
if (!parsed) return null;
return sanitizePlannedSubtasks(parsed.subtasks, input.maxSubtasks);
} catch {
return null;
}
};
}

/** 确定性合并报告（模型合并失败/关闭时的兜底，绝不把失败说成完成） */
export function buildDeterministicReport(goal: string, outcomes: OrchSubtaskOutcome[]): string {
const okCount = outcomes.filter((o) => o.status === 'completed').length;
const lines: string[] = [`目标：${goal}`, `编排结果：${okCount}/${outcomes.length} 个子任务完成。`];
for (const o of outcomes) {
const roleName = getOrchRole(o.role).nameZh;
const mark = o.status === 'completed'? '已完成': o.status === 'failed'? '没成功': '已跳过';
lines.push(`\n[${roleName} · ${o.title}] ${mark}\n${o.summary || '（无结果摘要）'}`);
}
const failed = outcomes.filter((o) => o.status!== 'completed');
if (failed.length > 0) {
lines.push(`\n注意：${failed.map((o) => `「${o.title}」`).join('、')}没有完成，上面报告不含这部分结果，你说一声我可以重试。`);
}
return lines.join('\n');
}

export async function runOrchestratedTask(
input: OrchestratedInput,
deps: OrchestratedDeps = {}
): Promise<OrchestratedResult> {
const runId =
typeof input.runId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(input.runId)
? input.runId
: newRunId();
const enabled = deps.enabled?? isAgentOrchestratorEnabled();
const goal = String(input.goal || '').trim();
const lang = input.lang || 'zh';
const userTier: UserTier = input.userTier || 'free';
const maxSubtasks = clampInt(input.maxSubtasks, 1, ORCH_HARD_MAX_SUBTASKS, ORCH_DEFAULT_MAX_SUBTASKS);
const deadlineMs = clampInt(input.deadlineMs, 10, 900_000, ORCH_DEFAULT_DEADLINE_MS);
const startedAt = Date.now();
let unifiedTaskId: string | undefined;
const childUnifiedTaskIds = new Set<string>();
const emit = (e: Omit<OrchEvent, 'type' | 'runId'>) => {
try {
input.onEvent?.({ type: 'orch_step', runId,...e});
} catch {}
if (unifiedTaskId) {
  try {
    recordUnifiedTaskCheckpoint({
      userId: input.userId,
      taskId: unifiedTaskId,
      phase: 'orchestrator:' + e.phase,
      cursor: e.subtaskId || undefined,
      notes: String(e.message || '').slice(0, 180),
      data: {
        subtaskId: e.subtaskId,
        role: e.role,
        title: e.title,
        childUnifiedTaskIds: Array.from(childUnifiedTaskIds).slice(-8),
      },
      nextStatus: 'running',
      incrementStep: e.phase === 'subtask_done' || e.phase === 'subtask_failed',
    });
  } catch {
    // Unified task journaling is additive and must not break orchestration.
  }
}
};

if (!enabled) {
return {
runId,
status: 'failed',
report: '多智能体编排功能还没启用（开关未开），这次没有执行。你可以先用普通对话让我直接做。',
subtasks: [],
};
}
if (!goal) {
return { runId, status: 'failed', report: '目标是空的，没有可编排的任务。', subtasks: []};
}

const db = deps.db || getOrchDb();
const runTask: OrchRunTaskFn = deps.runTask || runAgentTask;

// The parent orchestration and its AgentExecutor children share one owner-scoped ledger.
try {
  const envelope = createOrReuseUnifiedTask({
    userId: input.userId,
    goal,
    title: goal.slice(0, 120),
    channel: input.executionChannel || 'chat',
    idempotencyKey: 'orchestrator:' + runId,
    maxSteps: Math.min(30, maxSubtasks + 4),
  });
  if (envelope.deduplicated) {
    return {
      runId,
      unifiedTaskId: envelope.task.id,
      status: envelope.task.status === 'completed' ? 'completed' : 'partial',
      report: '这个编排任务已经受理过；为避免重复执行副作用，本次没有再次启动。请查看统一任务记录中的原任务状态。',
      subtasks: [],
    };
  }
  unifiedTaskId = envelope.task.id;
  recordUnifiedTaskCheckpoint({
    userId: input.userId,
    taskId: unifiedTaskId,
    phase: 'orchestrator:accepted',
    notes: '主控任务已受理，准备规划子任务。',
    nextStatus: 'running',
    incrementStep: false,
  });
} catch {
  // Existing orchestrator DB and execution path remain authoritative on ledger errors.
}
const baseCtx = {
userId: input.userId,
sessionId: input.sessionId,
subjectKey: input.subjectKey || input.userId,
userTier,
urlProfileKey: input.urlProfileKey || '',
memberNumber: input.memberNumber,
authUserId: input.authUserId,
signal: input.signal,
};

try {
db.insertRun({
id: runId,
userId: input.userId,
sessionId: input.sessionId,
goal: goal.slice(0, 2000),
status: 'running',
report: '',
subtaskCount: 0,
});
} catch {}

const remainingMs = () => deadlineMs - (Date.now() - startedAt);

// ---- 1) 主控拆解 ----
emit({ phase: 'planning', message: '主控正在拆解目标…'});
let planned: PlannedSubtask[] | null = null;
const planner: OrchPlannerFn =
deps.planner || createDefaultPlanner(runTask, {...baseCtx, deadlineMs});
try {
const rawPlan = await planner({
goal,
lang,
maxSubtasks,
roles: listOrchRoles().map((r) => ({ id: r.id, nameZh: r.nameZh, dutyZh: r.dutyZh})),
});
planned = sanitizePlannedSubtasks(rawPlan, maxSubtasks);
} catch {
planned = null;
}
if (!planned || planned.length === 0) {
// 解析失败/无计划 → 降级单任务直跑（启发式选角色，不报错）
const role = pickFallbackRole(goal);
planned = [{ id: 's1', role, title: '直接执行', prompt: goal, dependsOn: []}];
emit({ phase: 'planned', message: `未拆出子任务，降级为单任务由「${getOrchRole(role).nameZh}」直接执行`});
} else {
emit({
phase: 'planned',
message: `已拆成 ${planned.length} 个子任务：${planned.map((s) => `${getOrchRole(s.role).nameZh}·${s.title}`).join('、')}`,
});
}

try {
db.updateRun(runId, { subtaskCount: planned.length});
for (const s of planned) {
db.insertSubtask({
id: `${runId}:${s.id}`,
runId,
userId: input.userId,
role: s.role,
title: s.title,
prompt: s.prompt.slice(0, 2000),
dependsOn: s.dependsOn,
status: 'pending',
summary: '',
error: '',
});
}
} catch {}

// ---- 2) 分层并行执行 ----
const outcomes = new Map<string, OrchSubtaskOutcome>();
const stepChecks: StepCheck[] = [];
let stepCounter = 0;
let timedOut = false;

const runOneSubtask = async (sub: PlannedSubtask): Promise<void> => {
const role = getOrchRole(sub.role);
const recordId = `${runId}:${sub.id}`;
if (remainingMs() <= 0 || input.signal?.aborted) {
timedOut = true;
const summary = '总时限已到，这个子任务没有执行。';
outcomes.set(sub.id, { id: sub.id, role: sub.role, title: sub.title, status: 'skipped', summary});
try {
db.updateSubtask(recordId, { status: 'skipped', summary});
} catch {}
emit({ phase: 'subtask_failed', subtaskId: sub.id, role: sub.role, title: sub.title, message: `「${sub.title}」因时限未执行`});
return;
}

try {
db.updateSubtask(recordId, { status: 'running'});
} catch {}
emit({ phase: 'subtask_started', subtaskId: sub.id, role: sub.role, title: sub.title, message: `${role.nameZh}正在做「${sub.title}」…`});

const upstreamNotes = sub.dependsOn
.map((depId) => {
const dep = outcomes.get(depId);
if (!dep) return '';
return dep.status === 'completed'
? `上游子任务「${dep.title}」结果：${dep.summary.slice(0, 800)}`
: `注意：上游子任务「${dep.title}」没有成功（${dep.summary.slice(0, 200)}），请在缺这部分信息的情况下尽力完成，并如实说明影响。`;
})
.filter(Boolean)
.join('\n');

const prompt = [
`总目标：${goal}`,
'',
`你负责的子任务：${sub.title}`,
sub.prompt,
upstreamNotes? `\n${upstreamNotes}`: '',
'',
'只做你这部分，做完用简洁中文汇报结果与依据；做不完如实说明卡在哪。',
]
.filter(Boolean)
.join('\n');

try {
const budget = Math.max(1_000, remainingMs());
const result = await withTimeout(
runTask({
userId: baseCtx.userId,
subjectKey: baseCtx.subjectKey,
userTier: baseCtx.userTier,
memberNumber: baseCtx.memberNumber,
authUserId: baseCtx.authUserId,
urlProfileKey: baseCtx.urlProfileKey,
lang,
sessionId: baseCtx.sessionId,
prompt,
systemPrompt: buildRoleSystemPrompt(role),
history: input.history || [],
executionChannel: 'chat',
maxSteps: role.maxSteps,
allowedTools: role.toolAllowlist,
deadlineMs: budget,
signal: input.signal,
}),
budget + 5_000
);
for (const step of result.steps || []) {
stepCounter += 1;
stepChecks.push({
step: stepCounter,
tool: step.tool,
pass: step.ok === true,
evidence: String(step.resultSummary || '').slice(0, 160) || (step.ok? '步骤完成': '步骤未成功'),
});
}
const summary = String(result.reply || '').trim().slice(0, 4000);
if (result.unifiedTaskId) childUnifiedTaskIds.add(result.unifiedTaskId);
const stepsVerified =
  (result.steps || []).length === 0 ||
  (result.verification?.verified === true && result.steps.every((step) => step.ok === true));
const fullyCompleted =
  result.success === true &&
  result.taskStatus === 'completed' &&
  result.stoppedReason === 'completed' &&
  stepsVerified &&
  Boolean(summary);
if (fullyCompleted) {
outcomes.set(sub.id, { id: sub.id, role: sub.role, title: sub.title, status: 'completed', summary});
try {
db.updateSubtask(recordId, { status: 'completed', summary});
} catch {}
emit({ phase: 'subtask_done', subtaskId: sub.id, role: sub.role, title: sub.title, message: `「${sub.title}」完成`});
} else {
const errSummary = summary || '这个子任务没有产出结果（执行引擎未成功）。';
outcomes.set(sub.id, { id: sub.id, role: sub.role, title: sub.title, status: 'failed', summary: errSummary});
try {
db.updateSubtask(recordId, { status: 'failed', summary: errSummary, error: String(result.stoppedReason || 'task_failed')});
} catch {}
emit({ phase: 'subtask_failed', subtaskId: sub.id, role: sub.role, title: sub.title, message: `「${sub.title}」没成功，继续其他子任务`});
}
} catch (err: any) {
const message = String(err?.message || err).slice(0, 300);
if (message.startsWith('orch_subtask_timeout')) timedOut = true;
const summary = `这个子任务执行出错：${message}`;
outcomes.set(sub.id, { id: sub.id, role: sub.role, title: sub.title, status: 'failed', summary});
try {
db.updateSubtask(recordId, { status: 'failed', summary, error: message});
} catch {}
emit({ phase: 'subtask_failed', subtaskId: sub.id, role: sub.role, title: sub.title, message: `「${sub.title}」出错，继续其他子任务`});
}
};

const layers = layerSubtasks(planned);
for (const layer of layers) {
await runWithConcurrency(layer, deps.concurrency || ORCH_CONCURRENCY_LIMIT, runOneSubtask);
}

const orderedOutcomes = planned.map(
(s) => outcomes.get(s.id) || { id: s.id, role: s.role, title: s.title, status: 'skipped' as const, summary: '未执行。'}
);

// ---- 3) 主控合并 ----
let report = '';
const mergeWithModel = deps.mergeWithModel!== false;
if (orderedOutcomes.length === 1 && orderedOutcomes[0].status === 'completed') {
report = orderedOutcomes[0].summary;
} else if (mergeWithModel && remainingMs() > 3_000 &&!input.signal?.aborted) {
emit({ phase: 'merging', message: '主控正在合并各子任务结果…'});
try {
const mergePrompt = [
`总目标：${goal}`,
'',
'以下是各角色子任务的结果，请合并成一份完整、连贯的中文报告：',
'要求：成功的部分整合呈现并保留依据（链接/文件名）；失败或跳过的子任务必须单独点明没完成，绝不把失败说成完成；不要编造子任务里没有的内容。',
'',
...orderedOutcomes.map(
(o) =>
`[${getOrchRole(o.role).nameZh} · ${o.title}] 状态：${o.status === 'completed'? '已完成': o.status === 'failed'? '没成功': '已跳过'}\n${o.summary || '（无摘要）'}`
),
].join('\n');
const merged = await withTimeout(
runTask({
userId: baseCtx.userId,
subjectKey: baseCtx.subjectKey,
userTier: baseCtx.userTier,
memberNumber: baseCtx.memberNumber,
authUserId: baseCtx.authUserId,
urlProfileKey: baseCtx.urlProfileKey,
lang,
sessionId: baseCtx.sessionId,
prompt: mergePrompt,
systemPrompt: buildRoleSystemPrompt(getOrchRole('master')),
history: [],
maxSteps: 1,
allowedTools: getOrchRole('master').toolAllowlist,
deadlineMs: Math.max(1_000, remainingMs()),
signal: input.signal,
}),
Math.max(1_000, remainingMs()) + 5_000
);
if (merged.success && merged.reply.trim()) report = merged.reply.trim();
} catch {
report = '';
}
}
if (!report) report = buildDeterministicReport(goal, orderedOutcomes);

// ---- 4) 确定性核对（resultVerifier：步骤核对 + 无证据声称拦截）----
let verification: VerifyConclusion | undefined;
try {
verification = applyClaimCheck(summarizeChecks(stepChecks), report);
if (!verification.verified && verification.gaps.length > 0) {
report += `\n（核对提示：${verification.gaps.join('；')}。以上部分按未确认处理。）`;
}
} catch {
verification = undefined;
}

// ---- 5) 定状态、落库、返回 ----
const completedCount = orderedOutcomes.filter((o) => o.status === 'completed').length;
let status: OrchRunStatus;
if (timedOut && completedCount < orderedOutcomes.length) status = 'timeout';
else if (completedCount === orderedOutcomes.length && verification?.verified === true) status = 'completed';
else if (completedCount > 0) status = 'partial';
else status = 'failed';

try {
db.updateRun(runId, { status, report: report.slice(0, 20000), finished: true});
} catch {}
emit({
phase: 'finished',
message:
status === 'completed'
? '编排完成，全部子任务已完成'
: status === 'partial'
? '编排结束，部分子任务没完成（报告里已注明）'
: status === 'timeout'
? '编排因时限结束（报告里已注明未完成部分）'
: '编排结束，子任务均未成功',
});

if (unifiedTaskId) {
  try {
    if (status === 'completed') {
      completeOrCancelUnifiedTask({
        userId: input.userId,
        taskId: unifiedTaskId,
        status: 'completed',
        result: {
          runId,
          subtaskCount: orderedOutcomes.length,
          completedCount,
          childUnifiedTaskIds: Array.from(childUnifiedTaskIds).slice(0, 8),
          verified: verification?.verified ?? null,
        },
      });
    } else if (status === 'failed') {
      completeOrCancelUnifiedTask({
        userId: input.userId,
        taskId: unifiedTaskId,
        status: 'failed',
        error: 'all_orchestrated_subtasks_failed',
      });
    } else {
      recordUnifiedTaskCheckpoint({
        userId: input.userId,
        taskId: unifiedTaskId,
        phase: 'orchestrator:partial',
        notes: '编排任务部分完成或超时；保留检查点供后续恢复。',
        data: {
          runId,
          completedCount,
          subtaskCount: orderedOutcomes.length,
          childUnifiedTaskIds: Array.from(childUnifiedTaskIds).slice(0, 8),
        },
        nextStatus: 'paused',
        incrementStep: false,
      });
    }
  } catch {
    // Never let secondary task-ledger persistence change the orchestrator report.
  }
}
return {
  runId,
  status,
  report,
  subtasks: orderedOutcomes,
  verification,
  unifiedTaskId,
  childUnifiedTaskIds: Array.from(childUnifiedTaskIds),
};
}

/**
* 给 Runtime worker 用的 executor：把 task.prompt 当 goal 跑一次编排，
* 返回 {result}（报告文本）+ runId/status 供 worker 记录。
*/
export function createOrchestratedExecutor(deps: OrchestratedDeps = {}) {
return async (
task: { prompt: string; userId?: string; sessionId?: string; lang?: string; userTier?: UserTier; deadlineMs?: number; maxSubtasks?: number},
ctx?: { userId?: string; sessionId?: string; onEvent?: (event: OrchEvent) => void; signal?: AbortSignal}
): Promise<{ result: string; runId: string; status: OrchRunStatus}> => {
const result = await runOrchestratedTask(
{
userId: task.userId || ctx?.userId || 'runtime',
sessionId: task.sessionId || ctx?.sessionId || 'runtime',
goal: task.prompt,
lang: task.lang,
userTier: task.userTier,
deadlineMs: task.deadlineMs,
maxSubtasks: task.maxSubtasks,
onEvent: ctx?.onEvent,
signal: ctx?.signal,
},
deps
);
return { result: result.report, runId: result.runId, status: result.status};
};
}
