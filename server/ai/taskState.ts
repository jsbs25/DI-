/**
 * ONE 自主智能体执行核心 · 里程碑③ 任务状态管理（TaskState）
 *
 * agent_task_sessions 的读写封装：状态机、步游标、预算、幂等键与步骤结果缓存。
 * 与现有代码的衔接：agentOrchestrator.ts 已有任务会话的暂停/恢复/确认逻辑，
 * 本模块在其上加游标与幂等，不另起一张表；新引擎用同一张表、module='agent_core' 区分。
 *
 * 状态机（规范名；库里历史值 awaiting_confirmation 读取时归一为 waiting_confirm）：
 *   pending → running → completed
 *               │  ├→ waiting_confirm → running（确认后）/ cancelled（拒绝）
 *               │  ├→ paused（用户离开/超时/断线）→ running（续跑）
 *               │  └→ failed（纠错耗尽/模型错误）→ running（用户重试）
 *               └→ cancelled（用户主动停）
 *
 * 幂等：每步执行前把 (toolName + argsHash) 记入 idempotency_keys_json；
 * 续跑时已执行的副作用步（sideEffect write/external）直接跳过并复用上次结果，
 * 只读步可重跑。步骤结果缓存存 payload_json.stepResults（key → 缓存条目），
 * 结果原文截断保存，防止 payload 膨胀。
 *
 * 开关与回滚：状态管理随 ONE_AI_TEXT_TOOLS 走；新列只加不删，
 * 关引擎后任务表残留数据无害，旧代码读旧列不受影响。
 */
import { createHash } from 'node:crypto';
import { oneAiDb } from '../oneAi/db.ts';

export type AgentTaskStatus =
  | 'pending'
  | 'running'
  | 'waiting_confirm'
  | 'paused'
  | 'failed'
  | 'completed'
  | 'cancelled';

export const AGENT_TASK_STATUSES: AgentTaskStatus[] = [
  'pending',
  'running',
  'waiting_confirm',
  'paused',
  'failed',
  'completed',
  'cancelled',
];

/** 合法迁移表（终态 completed/cancelled 不可再迁移；failed 可重试回 running） */
const ALLOWED_TRANSITIONS: Record<AgentTaskStatus, AgentTaskStatus[]> = {
  pending: ['running', 'cancelled', 'failed'],
  running: ['waiting_confirm', 'paused', 'completed', 'failed', 'cancelled'],
  waiting_confirm: ['running', 'cancelled', 'failed', 'paused'],
  paused: ['running', 'cancelled', 'failed'],
  failed: ['running', 'cancelled'],
  completed: [],
  cancelled: [],
};

/** 库里历史状态值 → 规范状态（旧数据兼容读取） */
export function normalizeTaskStatus(raw: string | null | undefined): AgentTaskStatus {
  const s = String(raw || '').trim();
  if (s === 'awaiting_confirmation') return 'waiting_confirm';
  if ((AGENT_TASK_STATUSES as string[]).includes(s)) return s as AgentTaskStatus;
  return 'pending';
}

export function canTransitionTask(from: AgentTaskStatus, to: AgentTaskStatus): boolean {
  if (from === to) return true;
  return (ALLOWED_TRANSITIONS[from] || []).includes(to);
}

/** 可续跑状态：断线/暂停/等确认/失败重试都可带 taskId 继续；终态返回缓存结果 */
export function isResumableTaskStatus(status: AgentTaskStatus): boolean {
  return status === 'running' || status === 'paused' || status === 'waiting_confirm' || status === 'failed' || status === 'pending';
}

export function isTerminalTaskStatus(status: AgentTaskStatus): boolean {
  return status === 'completed' || status === 'cancelled';
}

/** 参数稳定序列化（键排序，嵌套对象递归），幂等键哈希输入 */
export function stableStringifyArgs(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map((v) => stableStringifyArgs(v)).join(',')}]`;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringifyArgs(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** 幂等键：toolName + argsHash（同工具同参数视为同一步副作用） */
export function makeIdempotencyKey(toolName: string, args: Record<string, unknown>): string {
  const hash = createHash('sha256').update(stableStringifyArgs(args || {})).digest('hex').slice(0, 16);
  return `${toolName}:${hash}`;
}

export interface CachedStepResult {
  tool: string;
  argsSummary: string;
  ok: boolean;
  resultSummary: string;
  errorCode?: string;
  /** 工具原始结果（截断保存，供续跑复用展示产物：来源/文件/影视卡片） */
  result?: Record<string, unknown>;
  step: number;
  executedAt: string;
}

export interface AgentTaskRecord {
  taskId: string;
  userId: string;
  status: AgentTaskStatus;
  rawStatus: string;
  intentSummary: string;
  module: string;
  steps: Array<Record<string, unknown>>;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  errorMessage: string | null;
  plan: Record<string, unknown> | null;
  replanCount: number;
  stepCursor: number;
  budgetUsed: number;
  lastError: string | null;
  idempotencyKeys: string[];
  stepResults: Record<string, CachedStepResult>;
  createdAt: string;
  updatedAt: string;
}

const STEP_RESULT_MAX_CHARS = 6000;

function truncateResultForCache(result: Record<string, unknown>): Record<string, unknown> {
  try {
    const text = JSON.stringify(result);
    if (text.length <= STEP_RESULT_MAX_CHARS) return result;
    // 超长结果只留可展示字段，避免 payload 膨胀；正文类字段截断
    const slim: Record<string, unknown> = { ok: result.ok === true };
    for (const key of ['fileName', 'downloadUrl', 'summary', 'answer', 'error', 'note', 'status', 'partnerLabel', 'partnerOnline']) {
      if (result[key] !== undefined) slim[key] = result[key];
    }
    if (Array.isArray(result.results)) slim.results = (result.results as unknown[]).slice(0, 4);
    if (Array.isArray(result.movies)) slim.movies = (result.movies as unknown[]).slice(0, 6);
    if (typeof result.pageText === 'string') slim.pageText = result.pageText.slice(0, 900);
    return slim;
  } catch {
    return { ok: result?.ok === true };
  }
}

function toTaskRecord(row: NonNullable<ReturnType<typeof oneAiDb.getAgentSession>>): AgentTaskRecord {
  const payload = (row.payload || {}) as Record<string, unknown>;
  const rawCache = payload.stepResults;
  const stepResults: Record<string, CachedStepResult> =
    rawCache && typeof rawCache === 'object' && !Array.isArray(rawCache)
      ? (rawCache as Record<string, CachedStepResult>)
      : {};
  return {
    taskId: row.sessionId,
    userId: row.userId,
    status: normalizeTaskStatus(row.status),
    rawStatus: row.status,
    intentSummary: row.intentSummary,
    module: row.module,
    steps: Array.isArray(row.steps) ? (row.steps as Array<Record<string, unknown>>) : [],
    payload,
    result: row.result,
    errorMessage: row.errorMessage,
    plan: row.plan,
    replanCount: row.replanCount,
    stepCursor: row.stepCursor,
    budgetUsed: row.budgetUsed,
    lastError: row.lastError,
    idempotencyKeys: row.idempotencyKeys || [],
    stepResults,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** 读任务（不存在返回 null）；状态已归一，旧 awaiting_confirmation 读作 waiting_confirm */
export function getAgentTask(taskId: string): AgentTaskRecord | null {
  const id = String(taskId || '').trim();
  if (!id) return null;
  try {
    const row = oneAiDb.getAgentSession(id);
    return row ? toTaskRecord(row) : null;
  } catch {
    return null;
  }
}

/**
 * 建任务（幂等）：同 taskId 已存在时直接返回已有记录（重复提交不重建、不清进度）。
 * 新建时状态 pending，调用方随后 transition 到 running。
 */
export function createAgentTask(params: {
  taskId: string;
  userId: string;
  intentSummary: string;
  module?: string;
  payload?: Record<string, unknown>;
}): AgentTaskRecord {
  const existing = getAgentTask(params.taskId);
  if (existing) return existing;
  oneAiDb.upsertAgentSession({
    sessionId: params.taskId,
    userId: params.userId,
    status: 'pending',
    intentSummary: params.intentSummary.slice(0, 200),
    module: params.module || 'agent_core',
    steps: [],
    payload: params.payload || {},
    result: null,
    errorMessage: null,
    stepCursor: 0,
    budgetUsed: 0,
    lastError: null,
    idempotencyKeys: [],
  });
  const created = getAgentTask(params.taskId);
  if (!created) throw new Error('agent task create failed');
  return created;
}

/**
 * 状态迁移（带合法性校验）。非法迁移返回 false 且不写库；
 * 同状态重复写入视为成功（幂等）。patch 里的其余字段一并落盘。
 */
export function transitionAgentTask(
  taskId: string,
  to: AgentTaskStatus,
  patch?: {
    steps?: Array<Record<string, unknown>>;
    payload?: Record<string, unknown>;
    result?: Record<string, unknown> | null;
    errorMessage?: string | null;
    plan?: Record<string, unknown> | null;
    replanCount?: number;
    stepCursor?: number;
    budgetUsed?: number;
    lastError?: string | null;
    idempotencyKeys?: string[];
  }
): boolean {
  const current = getAgentTask(taskId);
  if (!current) return false;
  if (!canTransitionTask(current.status, to)) return false;
  try {
    return oneAiDb.updateAgentTaskState(taskId, { status: to, ...(patch || {}) });
  } catch {
    return false;
  }
}

/** 局部更新（不改状态）：步游标/预算/步骤/结果缓存等高频写入 */
export function updateAgentTask(
  taskId: string,
  patch: {
    steps?: Array<Record<string, unknown>>;
    payload?: Record<string, unknown>;
    result?: Record<string, unknown> | null;
    errorMessage?: string | null;
    plan?: Record<string, unknown> | null;
    replanCount?: number;
    stepCursor?: number;
    budgetUsed?: number;
    lastError?: string | null;
    idempotencyKeys?: string[];
  }
): boolean {
  try {
    return oneAiDb.updateAgentTaskState(taskId, patch);
  } catch {
    return false;
  }
}

/**
 * 认领幂等键（执行前调用）：首次认领返回 true 并落盘；
 * 已认领过返回 false（续跑时据此跳过副作用步）。
 */
export function claimIdempotencyKey(taskId: string, key: string): boolean {
  const task = getAgentTask(taskId);
  if (!task) return true;
  if (task.idempotencyKeys.includes(key)) return false;
  updateAgentTask(taskId, { idempotencyKeys: [...task.idempotencyKeys, key] });
  return true;
}

export function hasIdempotencyKey(task: AgentTaskRecord, key: string): boolean {
  return task.idempotencyKeys.includes(key);
}

/** 记录一步结果到缓存（与幂等键同 key），续跑时复用 */
export function recordStepResult(
  taskId: string,
  key: string,
  cached: Omit<CachedStepResult, 'executedAt'>
): void {
  const task = getAgentTask(taskId);
  if (!task) return;
  const entry: CachedStepResult = {
    ...cached,
    result: cached.result ? truncateResultForCache(cached.result) : undefined,
    executedAt: new Date().toISOString(),
  };
  const payload = { ...task.payload, stepResults: { ...task.stepResults, [key]: entry } };
  updateAgentTask(taskId, { payload });
}

export function getCachedStepResult(task: AgentTaskRecord, key: string): CachedStepResult | null {
  return task.stepResults[key] || null;
}

/** 任务状态摘要（喂给 contextOrchestrator.appendTaskStateSummary，续跑轮次带任务状态） */
export function buildTaskStateSummary(task: AgentTaskRecord): string {
  const lines: string[] = [];
  lines.push(`任务目标：${task.intentSummary || '（未记录）'}`);
  lines.push(`任务状态：${task.status}，已执行到第 ${task.stepCursor} 步，已用预算 ${task.budgetUsed}。`);
  const doneSteps = task.steps
    .map((s) => {
      const tool = String((s as any)?.tool || '');
      const ok = (s as any)?.ok === true;
      return tool ? `${tool}${ok ? '已完成' : '未成功'}` : '';
    })
    .filter(Boolean);
  if (doneSteps.length > 0) lines.push(`已完成步骤：${doneSteps.join('、')}。`);
  const planSteps = (task.plan as any)?.steps;
  if (Array.isArray(planSteps) && planSteps.length > 0) {
    const remaining = planSteps
      .map((ps: any) => String(ps?.tool || ''))
      .filter((t: string) => t && !task.steps.some((s) => String((s as any)?.tool || '') === t && (s as any)?.ok === true));
    if (remaining.length > 0) lines.push(`计划中还差：${remaining.join('、')}。`);
  }
  if (task.status === 'waiting_confirm') {
    lines.push('当前有一步对外动作正在等用户确认，确认前不要重复发起、不要谎称已执行。');
  }
  if (task.lastError) lines.push(`上次中断原因：${task.lastError}。`);
  lines.push('续跑规则：已经成功执行的副作用步骤不要重复执行，直接复用已有结果继续往下做。');
  return lines.join('\n');
}

/** 任务进度视图（GET /api/ai/agent/task/:id 出参；不暴露内部缓存原文） */
export function toTaskProgressView(task: AgentTaskRecord): Record<string, unknown> {
  const pending = task.status === 'waiting_confirm' ? oneAiDb.getPendingConfirmationForSession(task.taskId) : null;
  return {
    taskId: task.taskId,
    status: task.status,
    intentSummary: task.intentSummary,
    module: task.module,
    stepCursor: task.stepCursor,
    budgetUsed: task.budgetUsed,
    lastError: task.lastError,
    steps: task.steps.map((s) => ({
      step: (s as any)?.step ?? null,
      tool: String((s as any)?.tool || ''),
      ok: (s as any)?.ok === true,
      errorCode: (s as any)?.errorCode ?? null,
    })),
    plan: task.plan,
    result: task.result,
    errorMessage: task.errorMessage,
    pendingConfirmation:
      pending && pending.status === 'pending'
        ? {
            confirmToken: pending.confirmToken,
            tool: pending.actionType,
            summary: pending.summary,
            expiresAt: pending.expiresAt,
          }
        : null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}
