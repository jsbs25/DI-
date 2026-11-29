/**
* ONE 自主智能体执行核心 · 里程碑⑤ 多模型协作（TeacherDistill，架构模块 7）
*
* 三层形态（全部受免费额度约束，定版不动）：
* - 层 1 角色分工（零额外成本）：规划强档 / 执行快档 / 验证异家，靠调用时传对
* mode/taskType 走现有路由（classifier + router 候选评分）实现；验证异家靠
* router 已有的 excludeProviders 把执行端点的供应商排除掉。本文件提供
* roleMode 映射与核对结论，现有调用点（taskPlanner / reasoningEngine /
* resultVerifier）已分别传 agent-plan / agent / agent-verify，本步补齐验证异家。
* - 层 2 双答+裁判（仅深度任务，开关控制）：两个不同供应商的免费端点各答一遍，
* 裁判在第三个端点上按正确性/完整性/来源/格式选优或合并；3 次调用全部计入
* 任务预算熔断（调用方以 budgetCheck 逐次把关）。普通聊天绝不触发。
* - 层 3 知识沉淀管线：入选门只有三类——评测满分、裁判选优且验证通过、
* 纠错成功轨迹；普通聊天不自动入选（防污染）。条目存 ai_knowledge_entries，
* 回答前按关键词检索与长期记忆合并注入（contextOrchestrator 注入位）。
*
* 开关 ONE_AI_TEACHER_DISTILL（默认关）：关掉后双答不触发、知识表只读不写
* （Boss 后台仍可查可删）、注入停止，回到纯记忆召回。沉淀的是文本知识条目，
* 不是改模型权重；对外仍只自称 ONE AI，裁判提示词不出现其他模型名。
*/
import { oneAiRouter} from '../oneAi/router.ts';
import { oneAiDb, type KnowledgeEntryRecord, type KnowledgeEntrySource} from '../oneAi/db.ts';
import type { UnifiedMessage, UserTier} from '../oneAi/types.ts';
import { EVAL_CATEGORY_LABELS, type EvalSuiteResult} from '../oneAi/evalSuite.ts';
import { extractJsonObjectFromText} from './unifiedAiCore.ts';
import { isOneAiSwitchOn} from './oneAiSwitches.ts';
import { isDeepTaskForVerify} from './resultVerifier.ts';

/** 开关：2026-11-28 起默认开（见 oneAiSwitches.ts），环境变量 =0 可关。开 → 双答裁判 + 知识沉淀写入 + 知识注入；关 → 全部停用（知识表只读）。 */
export function isTeacherDistillEnabled(): boolean {
return isOneAiSwitchOn('ONE_AI_TEACHER_DISTILL');
}

// ---------- 层 1：角色分工（随路由走，零额外成本） ----------

export type AgentRole = 'plan' | 'execute' | 'verify' | 'judge' | 'answer';

/**
* 角色 → 路由 mode 映射（classifier 据此分 taskType，router 按策略权重选端点）：
* - plan：agent-plan + 结构化输出 → K 类（质量权重高，强档规划）
* - execute：agent + tools → N 类（质量/延迟均衡，快档执行）
* - verify：agent-verify + 结构化输出 → K 类；异家靠 excludeProviders 排除执行供应商
* - judge：agent-judge + 结构化输出 → K 类；异家靠 excludeProviders 排除两位答题者
* - answer：透传调用方 mode（深度题多落 C 类深度推理）
*/
export function roleMode(role: AgentRole, fallbackMode?: string): string {
switch (role) {
case 'plan':
return 'agent-plan';
case 'execute':
return 'agent';
case 'verify':
return 'agent-verify';
case 'judge':
return 'agent-judge';
case 'answer':
return fallbackMode || 'general';
}
}

/** 普通闲聊判定（双答硬门：闲聊/问候/超短句永不触发，延迟门禁） */
export function isOrdinaryChat(prompt: string): boolean {
const t = String(prompt || '').trim();
if (!t) return true;
if (t.length <= 12) return true;
if (/^(你好|嗨|在吗|早安|晚安|谢谢|好的|嗯|哈哈|ok|hi|hello)[。！!？?~]*$/i.test(t)) return true;
if (/^(你好|嗨|在吗|早安|晚安|谢谢)/.test(t) && t.length <= 20) return true;
return false;
}

/**
* 双答触发判定（仅深度任务）：与验证层深度判定同口径，再加深度意图/模式条件。
* 普通聊天、单步工具任务不触发（工具任务的「答题环节」是收尾合成，不在此列）。
*/
export function shouldUseDualAnswer(params: {
prompt: string;
intentComplexity?: string;
mode?: string;
hasPlan?: boolean;
stepCount?: number;
}): boolean {
if (isOrdinaryChat(params.prompt)) return false;
if (params.intentComplexity === 'deep') return true;
const mode = String(params.mode || '').toLowerCase();
if (mode === 'research' || mode === 'deep' || mode === 'reasoning') return true;
return isDeepTaskForVerify({
prompt: params.prompt,
hasPlan: Boolean(params.hasPlan),
stepCount: params.stepCount || 0,
});
}

// ---------- 层 2：双答 + 裁判 ----------

export interface JudgeDimensionScores {
correctness: number;
completeness: number;
source: number;
format: number;
}

export interface DualAnswerSide {
text: string;
endpointId: string | null;
providerId: string | null;
}

export interface DualAnswerResult {
/** 选优/合并后的最终文本 */
text: string;
winner: 'A' | 'B' | 'merge' | 'single';
answerA: DualAnswerSide;
answerB: DualAnswerSide | null;
judgeEndpointId: string | null;
judgeProviderId: string | null;
scores: { A: JudgeDimensionScores; B: JudgeDimensionScores} | null;
reason: string;
totalTokens: number;
/** 本轮真实模型调用次数（预算熔断核对用） */
callsUsed: number;
}

export interface DualAnswerParams {
prompt: string;
messages: UnifiedMessage[];
subjectKey: string;
userId?: string | null;
userTier: UserTier;
mode?: string;
maxTokens?: number;
hasPrivateMemoryContext?: boolean;
signal?: AbortSignal;
/** 预算把关：每次调用前问一次，返回 false 即停（计入任务预算熔断） */
budgetCheck?: () => boolean;
}

function clampScore(v: unknown): number {
const n = Number(v);
if (!Number.isFinite(n)) return 0;
return Math.max(0, Math.min(100, Math.round(n)));
}

function parseJudgeScores(raw: any): { A: JudgeDimensionScores; B: JudgeDimensionScores} | null {
const pick = (o: any): JudgeDimensionScores => ({
correctness: clampScore(o?.correctness),
completeness: clampScore(o?.completeness),
source: clampScore(o?.source),
format: clampScore(o?.format),
});
if (!raw || typeof raw!== 'object' ||!raw.A ||!raw.B) return null;
return { A: pick(raw.A), B: pick(raw.B)};
}

function totalJudgeScore(s: JudgeDimensionScores): number {
return s.correctness * 0.4 + s.completeness * 0.3 + s.source * 0.15 + s.format * 0.15;
}

/** 裁判不可用时的启发式兜底分（只比完整性代理指标，不冒充正确性判断） */
export function heuristicAnswerScore(text: string): number {
const t = String(text || '');
if (!t.trim()) return 0;
let score = Math.min(40, t.length / 25);
if (/(1\.|一是|首先|第一|·|、)/.test(t)) score += 20;
if (/https?:\/\//.test(t)) score += 20;
if (t.length >= 120) score += 20;
return Math.round(Math.min(100, score));
}

/**
* 双答+裁判：A 正常路由，B 排除 A 的供应商，裁判排除 A、B 两家。
* 任一步失败都降级为已有最优单答，绝不把失败抛给用户；每次调用前过预算把关。
*/
export async function runDualAnswerJudge(params: DualAnswerParams): Promise<DualAnswerResult | null> {
const budgetOk = () => {
try {
return params.budgetCheck? params.budgetCheck(): true;
} catch {
return true;
}
};
if (!budgetOk()) return null;

const ask = async (excludeProviders?: string[]) =>
oneAiRouter.executeUnifiedTurn({
requestId: `agent_dual_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
userId: params.userId || null,
subjectKey: params.subjectKey,
userTier: params.userTier,
prompt: params.prompt,
messages: params.messages,
mode: roleMode('answer', params.mode),
hasPrivateMemoryContext: params.hasPrivateMemoryContext,
maxTokens: params.maxTokens,
stream: false,
signal: params.signal,
excludeProviders: excludeProviders && excludeProviders.length > 0? excludeProviders: undefined,
});

let totalTokens = 0;
let callsUsed = 0;

const routedA = await ask();
callsUsed += 1;
totalTokens += routedA.totalTokens || 0;
if (!routedA.success ||!routedA.content.trim()) return null;
const answerA: DualAnswerSide = {
text: routedA.content.trim(),
endpointId: routedA.selectedEndpointId,
providerId: routedA.selectedProviderId,
};

if (!budgetOk()) {
return {
text: answerA.text,
winner: 'single',
answerA,
answerB: null,
judgeEndpointId: null,
judgeProviderId: null,
scores: null,
reason: '预算不足，只跑了单答',
totalTokens,
callsUsed,
};
}

const routedB = await ask(answerA.providerId? [answerA.providerId]: undefined);
callsUsed += 1;
totalTokens += routedB.totalTokens || 0;
if (!routedB.success ||!routedB.content.trim() || routedB.selectedProviderId === answerA.providerId) {
// 找不到第二家供应商（免费池只剩一家）→ 单答交付，不假装双答
return {
text: answerA.text,
winner: 'single',
answerA,
answerB: null,
judgeEndpointId: null,
judgeProviderId: null,
scores: null,
reason: '没有第二家可用供应商，单答交付',
totalTokens,
callsUsed,
};
}
const answerB: DualAnswerSide = {
text: routedB.content.trim(),
endpointId: routedB.selectedEndpointId,
providerId: routedB.selectedProviderId,
};

if (!budgetOk()) {
const pickB = heuristicAnswerScore(answerB.text) > heuristicAnswerScore(answerA.text);
return {
text: pickB? answerB.text: answerA.text,
winner: pickB? 'B': 'A',
answerA,
answerB,
judgeEndpointId: null,
judgeProviderId: null,
scores: null,
reason: '预算不足跳过裁判，按完整性启发式选优',
totalTokens,
callsUsed,
};
}

const judgeMessages: UnifiedMessage[] = [
{
role: 'system',
content:
'你是 ONE AI 的答题裁判。下面有同一个问题的两个回答（甲和乙），请按正确性、完整性、来源、格式四项各打 0-100 分，选出更好的一个；如果两个各有可取之处且合并明显更好，可以给出合并后的完整回答。只输出 JSON，不要输出其他文字。格式：{"winner":"A"或"B"或"merge","mergedText":"合并后的完整回答（winner 为 merge 时必填，否则空字符串）","scores":{"A":{"correctness":0,"completeness":0,"source":0,"format":0},"B":{"correctness":0,"completeness":0,"source":0,"format":0}},"reason":"一句话理由"}。',
},
{
role: 'user',
content: `问题：${params.prompt}\n\n\n${answerA.text.slice(0, 3000)}\n\n\n${answerB.text.slice(0, 3000)}`,
},
];

let judgeEndpointId: string | null = null;
let judgeProviderId: string | null = null;
let winner: 'A' | 'B' | 'merge' = 'A';
let mergedText = '';
let scores: { A: JudgeDimensionScores; B: JudgeDimensionScores} | null = null;
let reason = '';
try {
const routedJudge = await oneAiRouter.executeUnifiedTurn({
requestId: `agent_judge_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
userId: params.userId || null,
subjectKey: params.subjectKey,
userTier: params.userTier,
prompt: params.prompt,
messages: judgeMessages,
mode: roleMode('judge'),
requiresStructuredOutput: true,
temperature: 0.1,
maxTokens: 1800,
stream: false,
signal: params.signal,
excludeProviders: [answerA.providerId, answerB.providerId].filter((p): p is string => Boolean(p)),
});
callsUsed += 1;
totalTokens += routedJudge.totalTokens || 0;
judgeEndpointId = routedJudge.selectedEndpointId;
judgeProviderId = routedJudge.selectedProviderId;
if (routedJudge.success && routedJudge.content.trim()) {
const parsed = extractJsonObjectFromText<Record<string, unknown>>(routedJudge.content);
if (parsed) {
scores = parseJudgeScores(parsed.scores);
mergedText = typeof parsed.mergedText === 'string'? parsed.mergedText.trim(): '';
reason = typeof parsed.reason === 'string'? parsed.reason.slice(0, 200): '';
const w = String(parsed.winner || '').trim();
if (w === 'B') winner = 'B';
else if (w === 'merge' && mergedText) winner = 'merge';
else winner = 'A';
// 裁判选了 merge 但没给合并文 → 按分数选优
if (w === 'merge' &&!mergedText && scores) {
winner = totalJudgeScore(scores.B) > totalJudgeScore(scores.A)? 'B': 'A';
}
}
}
} catch (err: any) {
if (err?.name === 'AbortError' || params.signal?.aborted) throw err;
// 裁判失败走启发式兜底，不阻断交付
}

if (!scores) {
const pickB = heuristicAnswerScore(answerB.text) > heuristicAnswerScore(answerA.text);
winner = pickB? 'B': 'A';
reason = reason || '裁判未给出可用评分，按完整性启发式选优';
}

// 质量分回写：胜者端点 +2、败者 -1（钳制在 db 层；merge 时两位答题者都不奖不罚，裁判不计）
try {
if (winner === 'A' && answerA.endpointId) oneAiDb.adjustEndpointQualityScore(answerA.endpointId, 2);
if (winner === 'A' && answerB.endpointId) oneAiDb.adjustEndpointQualityScore(answerB.endpointId, -1);
if (winner === 'B' && answerB.endpointId) oneAiDb.adjustEndpointQualityScore(answerB.endpointId, 2);
if (winner === 'B' && answerA.endpointId) oneAiDb.adjustEndpointQualityScore(answerA.endpointId, -1);
} catch {
// 回写失败不影响本轮交付
}

return {
text: winner === 'merge'? mergedText: winner === 'B'? answerB.text: answerA.text,
winner,
answerA,
answerB,
judgeEndpointId,
judgeProviderId,
scores,
reason,
totalTokens,
callsUsed,
};
}

// ---------- 层 3：知识沉淀管线 ----------

export interface DistillGateInput {
source: KnowledgeEntrySource;
/** 评测/裁判分数 0..100 */
score?: number;
/** 结果验证是否通过 */
verified?: boolean;
/** 是否经双答裁判选优 */
judgeSelected?: boolean;
/** 纠错轨迹是否最终成功（失败→修正成功） */
correctionSuccess?: boolean;
/** 普通聊天（无评测/裁判/验证背书） */
isOrdinaryChat?: boolean;
}

export interface DistillGateResult {
eligible: boolean;
reason: string;
}

/**
* 隐私过滤（审查第 6 批③，问题 #35）：知识条目是全局共享、会注入所有人的提示词，
* 深度答案/纠错轨迹若回显了私密上下文（个人身份、亲属信息、账号凭证、联系方式、
* 「根据你之前说的」类记忆回显），一旦入选就等于把某人的私密信息广播给所有人。
* 命中任一模式即整条不入选（不做脱敏后入选，避免脱敏不净的残留风险）。
* 只用通用模式，不写任何具体人名/地名（仓库公开）。返回命中的类别标签（不含原文），
* 未命中返回 null。纯函数，可定向测。
*/
const PRIVATE_CONTEXT_PATTERNS: Array<{ re: RegExp; label: string }> = [
{ re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, label: '邮箱地址'},
{ re: /(?<!\d)1[3-9]\d{9}(?!\d)/, label: '手机号'},
{ re: /(?<!\d)\d{17}[\dXx](?![\dXx])/, label: '身份证号'},
{ re: /(?<!\d)\d{15,}(?!\d)/, label: '长数字串（疑似账号/卡号）'},
{ re: /(密码|钥匙码|解锁码|验证码|口令|密钥|api[_-]?key|access[_-]?token|secret)\s*[:：是为]\s*[^\s，。；,;]{4,}/i, label: '凭证类信息'},
{ re: /(会员编号|用户编号|账号|账户|帐号)\s*[:：是为]\s*[A-Za-z0-9_-]{3,}/, label: '账号信息'},
{ re: /(你|您|我)(的)?(账号|密码|邮箱|手机号|电话号码|住址|家庭住址|钥匙码|解锁码|会员编号|身份证)/, label: '个人账号/联系方式回显'},
{ re: /(你|您|我)(住在|出生在|出生于|家住|老家在|老家是|来自)/, label: '个人背景回显'},
{ re: /(你|您|我)(的)?(妻子|老婆|丈夫|老公|家人|父母|妈妈|爸爸|孩子|儿子|女儿)(叫|名叫|是叫|的名字|的生日|的电话|的邮箱|的账号)/, label: '亲属私密信息回显'},
{ re: /(根据|按照|按)(你|您)(的)?(记忆|之前|上次|刚才|先前)(说|告诉|提到|讲)/, label: '记忆回显'},
{ re: /(你|您)(之前|上次|刚才|先前)(说过|告诉我|提到过|讲过)/, label: '记忆回显'},
{ re: /记得(你|您)(说|是|的|住|叫)/, label: '记忆回显'},
];

export function detectPrivateContextEcho(text: string): string | null {
const raw = String(text || '');
if (!raw) return null;
for (const { re, label} of PRIVATE_CONTEXT_PATTERNS) {
if (re.test(raw)) return label;
}
return null;
}

/**
* 入选门（纯函数，可定向测）：只有三类能入选——
* 1) 评测满分（source=eval 且 score>=100）
* 2) 裁判选优且验证通过（source=task 且 judgeSelected 且 verified）
* 3) 纠错成功轨迹（source=correction 且 correctionSuccess 且 verified）
* 普通聊天一律不入选，防污染。
*/
export function shouldDistillKnowledge(input: DistillGateInput): DistillGateResult {
if (input.isOrdinaryChat) return { eligible: false, reason: '普通聊天不自动入选'};
if (input.source === 'eval') {
return Number(input.score || 0) >= 100
? { eligible: true, reason: '评测满分'}
: { eligible: false, reason: '评测未满分'};
}
if (input.source === 'task') {
return input.judgeSelected && input.verified
? { eligible: true, reason: '裁判选优且验证通过'}
: { eligible: false, reason: '未经裁判选优或验证未通过'};
}
if (input.source === 'correction') {
return input.correctionSuccess && input.verified
? { eligible: true, reason: '纠错成功轨迹'}
: { eligible: false, reason: '纠错未成功或验证未通过'};
}
return { eligible: false, reason: '未知来源'};
}

export interface DistillEntryInput extends DistillGateInput {
topic?: string;
question: string;
bestAnswer: string;
modelEndpoint?: string;
}

export interface DistillEntryResult {
stored: boolean;
reason: string;
entry?: KnowledgeEntryRecord;
}

/**
* 沉淀一条知识：开关关/未过入选门/答案太短都不写；同题已有条目时只保留更高分
* （新分更高则旧条目退役再写入）。写入失败不抛错，返回 stored=false。
*/
export function distillKnowledgeEntry(input: DistillEntryInput): DistillEntryResult {
if (!isTeacherDistillEnabled()) return { stored: false, reason: 'ONE_AI_TEACHER_DISTILL 未开启，知识表只读不写'};
const gate = shouldDistillKnowledge(input);
if (!gate.eligible) return { stored: false, reason: gate.reason};
const question = String(input.question || '').trim();
const bestAnswer = String(input.bestAnswer || '').trim();
if (!question || bestAnswer.length < 20) return { stored: false, reason: '问题为空或答案太短，不沉淀'};
const topic = String(input.topic || '').trim() || question.slice(0, 40);
// 隐私过滤（审查第 6 批③）：题目/答案/主题任一含私密上下文回显 → 整条不入选，
// 防全局知识表把某人的私密信息注入所有人的提示词。
const privacyHit = detectPrivateContextEcho(`${topic}\n${question}\n${bestAnswer}`);
if (privacyHit) return { stored: false, reason: `含私密上下文（${privacyHit}），不沉淀（隐私过滤）`};
try {
const score = Math.max(0, Math.min(100, Number(input.score) || 0));
const existing = oneAiDb.findKnowledgeByQuestion(question);
if (existing && score <= existing.score) {
return { stored: false, reason: '同题已有不低于本次分数的条目，跳过'};
}
if (existing) oneAiDb.retireKnowledgeEntry(existing.id);
const entry = oneAiDb.insertKnowledgeEntry({
topic,
question,
bestAnswer,
source: input.source,
score,
modelEndpoint: input.modelEndpoint || '',
});
return { stored: true, reason: gate.reason, entry};
} catch (err: any) {
return { stored: false, reason: `沉淀写入失败：${String(err?.message || err).slice(0, 120)}`};
}
}

/**
* 评测满分沉淀：系统评测逐题通过（该题满分）且输出非空的条目入选。
* 注意 outputSample 为截断样本（600 字），只沉淀能完整呈现的短答；开关关时直接返回 0。
*/
export function distillFromEvalResult(result: EvalSuiteResult): number {
if (!isTeacherDistillEnabled()) return 0;
let stored = 0;
for (const r of result.results) {
if (!r.pass || r.status!== 'passed') continue;
const out = String(r.outputSample || '').trim();
if (out.length < 20 || out.length >= 600) continue;
const res = distillKnowledgeEntry({
source: 'eval',
score: 100,
topic: `${EVAL_CATEGORY_LABELS[r.category] || r.category}·${r.title}`,
question: r.prompt,
bestAnswer: out,
modelEndpoint: 'eval-suite',
});
if (res.stored) stored += 1;
}
return stored;
}

/** 注入位检索：开关关返回空（注入停止，上下文与改动前一致）。
 * 语义记忆（第二阶段）：ONE_AI_SEMANTIC_MEMORY 开时知识条目走同一语义混合检索
 * （searchKnowledgeEntriesSemantic 内部再查开关，关时回退关键词）；注入仍受
 * ONE_AI_TEACHER_DISTILL 门控，定版不变。纠错成功轨迹入选门已在 agentExecutor 接上。 */
export function searchKnowledgeForContext(query: string, limit = 3): KnowledgeEntryRecord[] {
if (!isTeacherDistillEnabled()) return [];
try {
const entries = oneAiDb.searchKnowledgeEntriesSemantic(query, limit);
// 隐私过滤兜底（审查第 6 批③）：过滤上线前已沉淀的条目若含私密上下文回显，
// 注入时直接剔除，不进任何人的提示词。
return entries.filter(
(e) => !detectPrivateContextEcho(`${e.topic || ''}\n${e.question || ''}\n${e.bestAnswer || ''}`)
);
} catch {
return [];
}
}

/** 知识注入段文本（与长期记忆段并列；无条目返回空字符串，拼装结果不变） */
export function formatKnowledgeSection(entries: KnowledgeEntryRecord[]): string {
if (!entries || entries.length === 0) return '';
const lines = entries.map(
(e) => `- 问：${e.question.slice(0, 120)} 答：${e.bestAnswer.slice(0, 500)}`
);
return [
'ONE 自有知识库沉淀（经评测/裁判筛选的高质量答案，可优先参考；与用户当前说法或长期记忆冲突时，以用户当前说法为准）：',
...lines,
].join('\n');
}
