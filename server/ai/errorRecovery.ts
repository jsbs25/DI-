/**
 * ONE 自主智能体执行核心 · 里程碑④ 自我纠错（ErrorRecovery）
 *
 * 失败分类 + 策略表 + 单任务单工具熔断器，被 agentExecutor 在每步结果处调用。
 * 七类失败（架构模块 6）：tool_error / tool_empty / schema_error / timeout /
 * quota / model_refusal / verify_failed。
 *
 * 策略（开关 ONE_AI_ERROR_RECOVERY 开时才执行；关掉后失败即按现状收尾）：
 * - tool_error：只读工具重试 ≤2 次（退避 500ms/1500ms）；写/对外工具不自动重试，报用户。
 * - tool_empty：换查询词重试 1 次（把空结果+提示回传模型改词）；仍空 → 诚实收尾"没查到"，不编造。
 * - schema_error：把校验错误回传模型修参 1 次；再错 → 跳过该步并记录，不崩溃。
 * - timeout：只读工具换备用工具 1 次；无备用 → 降级收尾。
 * - quota：诚实收尾"ONE AI 这会儿有点忙，马上就好"（2026-12-01 定版：用户侧不出现额度墙）。
 * - model_refusal：降级到现有兜底（执行引擎返回失败，server.ts 回退正则预取+直答链路）。
 * - verify_failed：带差距说明返工 1 轮；仍失败 → 部分成果+差距清单、标"未确认"交付。
 *
 * 熔断器：单任务内同一工具失败 ≥3 次 → 该工具在本任务内禁用（防死循环打转）。
 * 纠错动作由 agentExecutor 写 ai_tool_audit（error_code）+ 任务 last_error，本模块只做判定。
 *
 * 权限边界（用户确认硬要求）：写工具不自动重试；纠错不放宽确认门与夫妻边界；
 * 熔断只禁用工具、不扩大权限。定版不动：ONE AI 自称、只用免费通道、诚实不编造。
 */
import type { ToolDef } from './toolRegistry.ts';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';

export type FailureClass =
  | 'tool_error'
  | 'tool_empty'
  | 'schema_error'
  | 'timeout'
  | 'quota'
  | 'auth'
  | 'model_refusal'
  | 'verify_failed';

export type RecoveryAction =
  | 'retry' // 同参重试（只读工具，退避）
  | 'reword_retry' // 换查询词重试（经模型改词）
  | 'repair_args' // 修参（经模型修正）
  | 'fallback_tool' // 换备用工具
  | 'degrade' // 降级：跳步/回退旧链路
  | 'rework' // 带差距返工一轮
  | 'honest_close' // 诚实收尾（没查到/未确认，不编造）
  | 'abort'; // 熔断停住

/** 开关：2026-11-28 起默认开（见 oneAiSwitches.ts），环境变量 =0 可关。开 → 纠错策略生效；关 → 失败即按现状行为收尾（不重试、不换路）。 */
export function isErrorRecoveryEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AI_ERROR_RECOVERY');
}

/** 只读重试退避（第 1 次 500ms、第 2 次 1500ms） */
export const RETRY_BACKOFF_MS = [500, 1500];

/** 只读工具最大自动重试次数 */
export const MAX_READ_RETRIES = 2;

/** 单任务单工具失败熔断阈值 */
export const CIRCUIT_BREAKER_THRESHOLD = 3;

/**
 * 备用工具表（timeout/tool_error 熔断时换路）：只登记只读互备，
 * 写/对外工具无备用（不自动换路执行副作用）。
 */
export const FALLBACK_TOOLS: Record<string, string> = {
  web_research: 'lookup_live_knowledge',
  lookup_live_knowledge: 'web_research',
};

export function getFallbackTool(toolName: string): string | null {
  return FALLBACK_TOOLS[toolName] || null;
}

function errorTextOf(result: Record<string, unknown>): string {
  const raw = result?.error ?? result?.errorMessage ?? result?.message ?? '';
  return String(raw || '');
}

/** 错误文本 → 失败类（auth/timeout/quota 优先识别，其余 tool_error） */
export function classifyErrorMessage(message: string): FailureClass {
  const text = String(message || '');
  // 登录/权限类失败重试多少次都不会变（访客调需登录的云端工具等）：单独分类，诚实收尾不再自动重试
  if (/需要登录|请先登录|登录后使用|unauthorized|forbidden|无权|not logged in/i.test(text)) return 'auth';
  if (/timeout|timed\s*out|超时/i.test(text)) return 'timeout';
  if (/quota|额度|rate[\s_-]?limit|429|限流|too many requests/i.test(text)) return 'quota';
  return 'tool_error';
}

function hasNonEmptyString(v: unknown): boolean {
  return typeof v === 'string' && v.trim().length > 0;
}

function hasNonEmptyArray(v: unknown): boolean {
  return Array.isArray(v) && v.length > 0;
}

/**
 * 工具"成功但结果为空"判定（tool_empty）：ok:true 却没有实质内容。
 * 客户端下发（dispatched+note）视为有结果，不算空。
 */
export function isEmptyToolResult(toolName: string, result: Record<string, unknown>): boolean {
  if (!result || result.ok !== true) return false;
  if (result.dispatched === true) return false;
  switch (toolName) {
    case 'web_research':
      return !hasNonEmptyArray(result.results) && !hasNonEmptyString(result.pageText);
    case 'lookup_live_knowledge':
      return !hasNonEmptyString(result.answer);
    case 'search_movies':
      return !hasNonEmptyArray(result.movies);
    case 'recall_or_save_memory':
      return result.saved !== true && !hasNonEmptyArray(result.memories) && !hasNonEmptyString(result.content);
    case 'create_file':
      return !hasNonEmptyString(result.fileName) && !hasNonEmptyString(result.downloadUrl);
    case 'get_weather':
      // 天气成功结果是结构化数值（temperatureC 等），不在默认 payloadKeys 里；
      // 不单列会被误判 tool_empty → 纠错提示让模型同参重调 → 重复检测掐断好答案（2026-11-30 探针实证）
      return typeof result.temperatureC !== 'number' && !hasNonEmptyString(result.conditionZh) && !hasNonEmptyString(result.source);
    default: {
      const payloadKeys = ['answer', 'summary', 'pageText', 'note', 'content', 'status', 'fileName', 'downloadUrl'];
      const hasText = payloadKeys.some((k) => hasNonEmptyString(result[k]));
      const hasList = ['results', 'movies', 'memories'].some((k) => hasNonEmptyArray(result[k]));
      // 只有 ok 标记、没有任何内容字段 → 空
      return !hasText && !hasList;
    }
  }
}

/**
 * 工具结果 → 失败类；成功且有内容返回 null。
 * schema_error / model_refusal / verify_failed 由调用方在各自环节分类，不在此判。
 */
export function classifyToolResult(
  toolName: string,
  result: Record<string, unknown>
): FailureClass | null {
  if (!result || typeof result !== 'object') return 'tool_error';
  if (result.ok !== true) return classifyErrorMessage(errorTextOf(result));
  if (isEmptyToolResult(toolName, result)) return 'tool_empty';
  return null;
}

/**
 * 模型拒绝调工具/答非所问的保守判定：无步骤、文本明确拒绝，
 * 且用户请求明显是任务类（查/搜/打开/保存/发/放等）才算 model_refusal。
 * 普通闲聊的正常答复绝不误判。
 */
export function detectModelRefusal(text: string, prompt: string): boolean {
  const t = String(text || '');
  const p = String(prompt || '');
  if (!t.trim()) return false;
  const refusal = /(做不到|无法(帮你|完成|执行|打开|搜索|查找|查询|保存|发送)|不能(帮你|完成|执行|打开|搜索|查找|保存|发送)|我没有(办法|能力)|抱歉.*(无法|不能))/.test(t);
  if (!refusal) return false;
  const taskLike = /(帮我|查一下|搜一下|搜索|查找|打开|保存|存到|发条|发消息|放一首|播放|创建文件|调研)/.test(p);
  return taskLike;
}

export interface RecoveryDecisionInput {
  failure: FailureClass;
  def?: ToolDef;
  /** 本工具在本任务内已发生的同类纠错尝试次数（0 起） */
  attempt: number;
  /** 本工具在本任务内累计失败次数（熔断判定） */
  failureCount: number;
}

/**
 * 策略表：失败类 + 工具分级 + 已尝试次数 → 下一步动作。
 * 写工具（sideEffect write/external）永不自动 retry/fallback 执行副作用。
 */
export function decideRecovery(input: RecoveryDecisionInput): RecoveryAction {
  const { failure, def, attempt, failureCount } = input;
  const isRead = !def || def.sideEffect === 'read';
  const toolName = def?.name || '';

  if (failureCount >= CIRCUIT_BREAKER_THRESHOLD) {
    // 熔断已触发：只读且有备用可换路一次，否则停住诚实收尾
    if (isRead && getFallbackTool(toolName)) return 'fallback_tool';
    return 'abort';
  }

  switch (failure) {
    case 'tool_error':
      if (isRead && attempt < MAX_READ_RETRIES) return 'retry';
      return 'honest_close';
    case 'timeout':
      if (isRead && getFallbackTool(toolName)) return 'fallback_tool';
      if (isRead && attempt < 1) return 'retry';
      return 'degrade';
    case 'tool_empty':
      return attempt < 1 ? 'reword_retry' : 'honest_close';
    case 'schema_error':
      return attempt < 1 ? 'repair_args' : 'degrade';
    case 'quota':
      return 'honest_close';
    case 'auth':
      // 登录/权限不足：重试与换词都无效，直接诚实收尾（省掉无意义的同参重调与重复检测尾巴）
      return 'honest_close';
    case 'model_refusal':
      return 'degrade';
    case 'verify_failed':
      return attempt < 1 ? 'rework' : 'honest_close';
    default:
      return 'honest_close';
  }
}

/** 计入熔断的失败类（quota 是额度问题、auth 是登录/权限问题、model_refusal 是模型问题，不算工具故障） */
export function countsTowardCircuit(failure: FailureClass): boolean {
  return failure !== 'quota' && failure !== 'auth' && failure !== 'model_refusal';
}

/**
 * 单任务熔断器：同一工具失败 ≥3 次在本任务内禁用。
 * 任务级实例（agentExecutor 每任务新建一个），不跨任务、不落盘。
 */
export class TaskCircuitBreaker {
  private failures = new Map<string, number>();
  private disabled = new Set<string>();

  /** 记录一次失败；返回累计次数与是否刚触发熔断 */
  recordFailure(toolName: string, failure: FailureClass): { count: number; tripped: boolean } {
    if (!countsTowardCircuit(failure)) {
      return { count: this.failures.get(toolName) || 0, tripped: this.disabled.has(toolName) };
    }
    const count = (this.failures.get(toolName) || 0) + 1;
    this.failures.set(toolName, count);
    const tripped = count >= CIRCUIT_BREAKER_THRESHOLD;
    if (tripped) this.disabled.add(toolName);
    return { count, tripped };
  }

  failureCount(toolName: string): number {
    return this.failures.get(toolName) || 0;
  }

  isDisabled(toolName: string): boolean {
    return this.disabled.has(toolName);
  }

  disabledTools(): string[] {
    return [...this.disabled];
  }
}

/** 纠错提示（喂回模型的一句话；诚实收尾类明确禁止编造） */
export function recoveryHintForModel(failure: FailureClass, action: RecoveryAction): string {
  switch (action) {
    case 'reword_retry':
      return '上一步结果为空（没查到）。请换一个查询词/说法再试一次；如果换词后还是没有，就如实告诉用户没查到，绝不编造。';
    case 'repair_args':
      return '上一步参数不合要求没有执行。请修正参数后重试，或换一种做法；不要用同样的错误参数重复调用。';
    case 'fallback_tool':
      return '上一步工具没成功，系统已换备用工具重试；以备用工具的结果为准。';
    case 'rework':
      return '上一步结果没通过核对（内容为空或证据不足）。请补做/重做这一步拿到真实结果；实在拿不到就标明未确认，不要谎报完成。';
    case 'degrade':
      return '这一步跳过并已记录。基于已有结果继续；做不到的部分如实说明，不要编造。';
    case 'honest_close':
      return failure === 'quota'
        ? '这一步没能拿到真实结果，按诚实收尾的说法告诉用户（ONE AI 这会儿有点忙，马上就好），不要编造结果。'
        : '这一步没能拿到真实结果。请如实告诉用户没查到/没做成，绝不编造；已有成果可以照常汇报。';
    case 'abort':
      return '同一个工具已经多次失败，系统已停用它。不要再调用它，基于已有结果诚实收尾。';
    default:
      return '';
  }
}

/**
 * 全部纠错提示原文清单（供出口守卫剥离）：提示是喂给模型的系统话术，
 * 模型偶尔会原样念给用户（2026-11-30 探针实证），最终回复里出现即剥掉。
 */
export const RECOVERY_HINT_TEXTS: string[] = Array.from(
  new Set(
    (
      [
        ['tool_empty', 'reword_retry'],
        ['schema_error', 'repair_args'],
        ['timeout', 'fallback_tool'],
        ['verify_failed', 'rework'],
        ['timeout', 'degrade'],
        ['quota', 'honest_close'],
        ['tool_error', 'honest_close'],
        ['auth', 'honest_close'],
        ['tool_error', 'abort'],
      ] as Array<[FailureClass, RecoveryAction]>
    )
      .map(([f, a]) => recoveryHintForModel(f, a))
      .filter(Boolean)
  )
);
