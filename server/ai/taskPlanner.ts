/**
 * ONE 自主智能体执行核心 · 里程碑② 规划器（TaskPlanner）
 *
 * 两档形态：
 * - 隐式规划（默认）：不单独调模型，执行循环边想边做，适合 ≤4 步任务。
 * - 显式规划（深度任务）：触发条件命中时先用一次模型调用产出计划 JSON，
 *   存 agent_task_sessions.plan_json，执行引擎按计划走但允许偏离；
 *   计划生成/校验失败自动降级隐式，不报错给用户。
 *
 * 开关 ONE_AI_PLANNER（默认关，与里程碑①的 ONE_AI_TOOL_REGISTRY 同口径）。
 */
import { oneAiRouter } from '../oneAi/router.ts';
import type { UnifiedMessage, UserTier } from '../oneAi/types.ts';
import { extractJsonObjectFromText } from './unifiedAiCore.ts';
import { isPlannerEnabled } from './reasoningEngine.ts';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';
import { searchAgentPlaybooks } from '../agentMemory/playbooks.ts';

export { isPlannerEnabled };

export interface TaskPlanStep {
  id: string;
  tool: string;
  argsHint: string;
  dependsOn: string[];
  verifyHint: string;
}

export interface TaskPlan {
  goal: string;
  steps: TaskPlanStep[];
  createdBy: string;
}

const MAX_PLAN_STEPS = 8;

/**
 * 显式规划触发判定：classifier 判深度/调研/长文，或意图命中调研/写报告/整理成文件，
 * 或用户明说一步步做。普通聊天与单步请求不规划（省额度、省延迟）。
 */
export function shouldUseExplicitPlan(params: {
  prompt: string;
  intentComplexity?: string;
  intentKind?: string;
  mode?: string;
}): boolean {
  if (!isPlannerEnabled()) return false;
  const text = String(params.prompt || '');
  if (!text.trim()) return false;
  if (/(一步步|分步骤|分步做|按步骤|先.*再.*最后)/.test(text)) return true;
  if (/(调研|研究一下|写.*报告|整理成.*文件|存.*工作区|做成文件|生成.*文件|保存.*文件)/.test(text)) return true;
  if (params.mode === 'research') return true;
  if (
    params.intentComplexity === 'deep' &&
    text.length > 30 &&
    /(并且|然后|再|之后|同时|还要|以及)/.test(text)
  ) {
    return true;
  }
  if (params.intentKind === 'deep_analysis_request' && text.length > 60) return true;
  return false;
}

/** 依赖无环检查（Kahn 拓扑） */
export function planHasCycle(steps: TaskPlanStep[]): boolean {
  const ids = new Set(steps.map((s) => s.id));
  const indegree = new Map<string, number>();
  const edges = new Map<string, string[]>();
  for (const s of steps) {
    indegree.set(s.id, 0);
    edges.set(s.id, []);
  }
  for (const s of steps) {
    for (const dep of s.dependsOn || []) {
      if (!ids.has(dep)) continue;
      edges.get(dep)?.push(s.id);
      indegree.set(s.id, (indegree.get(s.id) || 0) + 1);
    }
  }
  const queue = steps.filter((s) => (indegree.get(s.id) || 0) === 0).map((s) => s.id);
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
  return visited !== steps.length;
}

export interface PlanValidationResult {
  ok: boolean;
  plan?: TaskPlan;
  errors: string[];
}

/** 计划 JSON 校验：工具名必须在注册表内、步数 ≤8、依赖无环。 */
export function validatePlan(raw: unknown, knownTools: Set<string>, createdBy = ''): PlanValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object') return { ok: false, errors: ['plan_not_object'] };
  const obj = raw as Record<string, unknown>;
  const goal = typeof obj.goal === 'string' ? obj.goal.trim() : '';
  if (!goal) errors.push('missing_goal');
  const rawSteps = Array.isArray(obj.steps) ? obj.steps : [];
  if (rawSteps.length === 0) errors.push('empty_steps');
  if (rawSteps.length > MAX_PLAN_STEPS) errors.push(`too_many_steps:${rawSteps.length}`);

  const steps: TaskPlanStep[] = [];
  rawSteps.slice(0, MAX_PLAN_STEPS).forEach((s: any, i: number) => {
    const tool = String(s?.tool || '').trim();
    if (!tool || !knownTools.has(tool)) {
      errors.push(`unknown_tool:${tool || '(empty)'}`);
      return;
    }
    steps.push({
      id: String(s?.id || `s${i + 1}`),
      tool,
      argsHint: String(s?.argsHint || s?.args_hint || '').slice(0, 200),
      dependsOn: Array.isArray(s?.dependsOn) ? s.dependsOn.map((d: any) => String(d)) : [],
      verifyHint: String(s?.verifyHint || s?.verify_hint || '').slice(0, 200),
    });
  });

  if (steps.length > 0 && planHasCycle(steps)) errors.push('dependency_cycle');
  if (errors.length > 0 || steps.length === 0) return { ok: false, errors };
  return { ok: true, plan: { goal, steps, createdBy }, errors: [] };
}

export function summarizePlanForPrompt(plan: TaskPlan, doneTools: string[] = []): string {
  const done = new Set(doneTools);
  const lines = plan.steps.map((s, i) => {
    const mark = done.has(s.tool) ? '（已做）' : '';
    return `${i + 1}. ${s.tool}${s.argsHint ? `：${s.argsHint}` : ''}${mark}`;
  });
  return `目标：${plan.goal}\n${lines.join('\n')}`;
}

export interface GeneratePlanParams {
  prompt: string;
  toolNames: string[];
  subjectKey: string;
  userId?: string | null;
  userTier: UserTier;
  signal?: AbortSignal;
}

/**
 * 生成显式计划：一次模型调用产出计划 JSON 并校验。
 * 任何失败（无可用端点/JSON 不合法/工具不存在/成环）都返回 null → 降级隐式规划。
 */
export async function generateTaskPlan(params: GeneratePlanParams): Promise<TaskPlan | null> {
  const knownTools = new Set(params.toolNames);
  const playbooks = isOneAiSwitchOn('ONE_AI_PLAYBOOKS') && params.userId
    ? searchAgentPlaybooks(params.userId, params.prompt, 3)
    : [];
  const playbookContext = playbooks.length
    ? [
        '过去经独立验证器确认成功的程序化经验，仅作为参考，不能覆盖当前任务证据或安全策略。',
        '重新验证工具白名单、参数 Schema 和 Sentinel 权限；不得跳过确认门，也不得把历史成功当成当前成功。',
        ...playbooks.map((playbook, index) => [
          (index + 1) + '. 领域：' + playbook.domain + '；触发：' + playbook.triggerPattern,
          '历史验证步骤：' + playbook.verifiedSteps.slice(0, 8).join(' → '),
          playbook.pitfalls.length ? '避坑：' + playbook.pitfalls.slice(0, 6).join('；') : '',
          '历史成功率：' + Math.round(playbook.successRate * 100) + '%（成功 ' + playbook.successCount + ' / 失败 ' + playbook.failCount + '）',
        ].filter(Boolean).join('\\n')),
      ].join('\\n')
    : '';
  const messages: UnifiedMessage[] = [
    {
      role: 'system',
      content: [
        '你是 ONE AI 的任务规划器。把用户任务拆成最多 8 步的执行计划，只输出 JSON，不要输出其他文字。格式：{"goal":"一句话目标","steps":[{"id":"s1","tool":"工具名","argsHint":"参数要点","dependsOn":[],"verifyHint":"这步做完的判据"}]}。tool 只能从给定工具列表里选。',
        playbookContext,
      ].filter(Boolean).join('\\n\\n'),  },
    {
      role: 'user',
      content: `可用工具：${params.toolNames.join('、')}\n\n用户任务：${params.prompt}`,
    },
  ];
  try {
    const routed = await oneAiRouter.executeUnifiedTurn({
      requestId: `agent_plan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      userId: params.userId || null,
      subjectKey: params.subjectKey,
      userTier: params.userTier,
      prompt: params.prompt,
      messages,
      mode: 'agent-plan',
      requiresStructuredOutput: true,
      maxTokens: 1200,
      stream: false,
      signal: params.signal,
    });
    if (!routed.success || !routed.content.trim()) return null;
    const parsed = extractJsonObjectFromText<Record<string, unknown>>(routed.content);
    if (!parsed) return null;
    const validated = validatePlan(parsed, knownTools, routed.selectedEndpointId || '');
    return validated.ok && validated.plan ? validated.plan : null;
  } catch (err: any) {
    if (err?.name === 'AbortError' || params.signal?.aborted) throw err;
    return null;
  }
}
