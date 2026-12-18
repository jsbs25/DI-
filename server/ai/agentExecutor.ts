/**
 * ONE 自主智能体执行核心 · 自主执行引擎（AgentExecutor）
 *
 * 里程碑② 多步循环：决策（reasoningEngine）→ 工具执行（toolExecutor/客户端下发）→ 结果回传 → 再决策，
 * 直到模型给出最终答复或熔断。四重熔断从第一天就在：
 * ① 步数上限（默认 4，配置可调，深度任务靠规划放宽到 8 步计划但执行步仍受上限约束）
 * ② 总时限 90 秒 ③ 配额按工具 quotaCost 扣（叠加路由层账本计数）④ 同工具同参连续 2 次重复检测。
 *
 * 里程碑③ 任务持久化、暂停与恢复（taskState.ts）：
 * - 每步执行前认领幂等键（toolName+argsHash），更新步游标与 budget_used 并落盘；
 * - 带 taskId 续跑时，已执行的副作用步（sideEffect write/external）跳过并复用上次结果，
 *   只读步可重跑；重复提交同一 taskId 不重复执行（终态返回缓存结果、执行中返回进度）；
 * - requiresConfirm 工具停在 waiting_confirm 并生成确认请求（agent_pending_confirmations），
 *   确认后才执行、拒绝后不发送并收尾说明；断线/超时停在 paused 可续跑。
 *
 * 权限边界（用户确认硬要求）：requiresConfirm 工具（发送/拨号/网页提交等）不得自动执行；
 * 自主执行不得自动获得删除/部署等高风险权限；coupleOnly 工具执行器校验 001/002 身份。
 *
 * 进度事件经 onEvent 回调以 agent_step 形态发出，由 server.ts 写入 NDJSON/SSE 通道；
 * 旧客户端忽略未知事件即可。开关关闭时本模块不被调用，现有链路一行不改。
 */
import { randomBytes } from 'node:crypto';
import type { AIConversationMessage } from '../aiConversation.ts';
import type { UserTier } from '../oneAi/types.ts';
import { oneAiDb } from '../oneAi/db.ts';
import {
  createOrReuseUnifiedTask,
  recordUnifiedTaskCheckpoint,
  resumeUnifiedTask,
  completeOrCancelUnifiedTask,
  type UnifiedTaskChannel,
} from '../agentRuntime/unifiedTaskStore.ts';
import { getTierPolicy } from '../oneAi/quotaAndSecurity.ts';
import {
  getToolDef,
  inferToolCategory,
  resolveToolRetryPolicy,
  type ToolDef,
} from './toolRegistry.ts';
import { executeVoiceServerTool, type VoiceToolContext } from './toolExecutor.ts';
import { isFixedMember } from '../partnerPresence.ts';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';
import { sanitizeTracePayload } from '../agentSecurity/sentinel.ts';
import { recordPlaybookFailure, recordVerifiedPlaybook } from '../agentMemory/playbooks.ts';
import { detectExplicitMediaRequest } from './liveMedia.ts';
import { isSafeFourSourceVodUrl } from './vodMedia.ts';
import { parseSafePublicUrlSync } from '../urlSafety.ts';
import { normalizeOfficialVideoEmbedUrl } from '../../src/utils/officialVideoEmbed.ts';
import {
  buildStepSummary,
  decideNextStep,
  getAgentDeadlineMs,
  getAgentMaxSteps,
  listTextAgentTools,
  summarizeArgsShort,
  summarizeToolResultForModel,
  toUnifiedToolSpecs,
  type DecideNextStepParams,
  type DecisionResult,
  type ExecutedStepRecord,
} from './reasoningEngine.ts';
import { ExecutionTraceRecorder, createTraceId } from './executionTrace.ts';
import { getBrowserPoolMetrics } from '../agentBrowser/playwright.ts';
import { getCommandRunnerMetrics } from '../agentWorkspace/commandRunner.ts';
import {
  generateTaskPlan,
  shouldUseExplicitPlan,
  summarizePlanForPrompt,
  type TaskPlan,
  type GeneratePlanParams,
} from './taskPlanner.ts';
import {
  claimIdempotencyKey,
  createAgentTask,
  getAgentTask,
  isTerminalTaskStatus,
  makeIdempotencyKey,
  normalizeTaskStatus,
  type AgentTaskStatus,
  type CachedStepResult,
} from './taskState.ts';
import {
  classifyToolResult,
  decideRecovery,
  detectModelRefusal,
  getFallbackTool,
  isErrorRecoveryEnabled,
  recoveryHintForModel,
  RECOVERY_HINT_TEXTS,
  RETRY_BACKOFF_MS,
  TaskCircuitBreaker,
  type FailureClass,
} from './errorRecovery.ts';
import {
  appendUnconfirmedNoteIfNeeded,
  applyClaimCheck,
  buildEvidencePromptSection,
  containsBrowserAssertion,
  findUnverifiedVpsTokens,
  guardVpsReply,
  hasPassingVpsStep,
  isDeepTaskForVerify,
  isVerifierEnabled,
  runModelSelfCheck,
  summarizeChecks,
  verifyToolResult,
  type StepCheck,
  type VerifyConclusion,
} from './resultVerifier.ts';
import { filterIdentityLeak } from './identityLock.ts';
import { filterConfidentialityLeak, hasConfidentialityLeak } from './confidentialityLock.ts';
import { classifyFactPrompt, guardFactReply, TOOL_REQUIRED_CATEGORIES } from './factGate.ts';
import { activityDoneLabelForTool, activityLabelForTool } from './activityLabel.ts';
import { warmRemoteBrowser } from '../agentWorkspace/remoteContainerRunner.ts';
import {
  distillKnowledgeEntry,
  isTeacherDistillEnabled,
  runDualAnswerJudge,
  shouldUseDualAnswer,
  type DualAnswerResult,
} from './teacherDistill.ts';
import type { UnifiedMessage } from '../oneAi/types.ts';
import {
  classifyPersonaEvent,
  getPersonaStateStore,
  isPersonaStateEnabled,
} from './personaState.ts';
import { isToolRouterEnabled, routeToolsForPrompt } from './toolRouter.ts';
import {
  createToolReceipt,
  guardClaimsWithReceipts,
  receiptGuardMode,
  type ToolReceipt,
} from './toolReceipts.ts';

export interface AgentStepEvent {
  type: 'agent_step';
  step: number;
  tool?: string;
  status: 'started' | 'done' | 'failed' | 'confirm_required' | 'planning' | 'finished';
  label: string;
  /** ONE NEXT §6.3：真实耗时（工具执行起止差），仅 done/failed 事件携带 */
  durationMs?: number;
  /** ONE NEXT §6.3：真实结果摘要（summarizeToolResultForModel 截断），前端可展开查看，禁止编造 */
  detail?: string;
  /** ONE NEXT §6.3：显式规划的真实计划步骤（仅 planning 事件在计划生成后携带） */
  plan?: Array<{ tool?: string; label: string }>;
}

export type AgentStopReason =
  | 'completed'
  | 'max_steps'
  | 'deadline'
  | 'quota'
  | 'repeat'
  | 'confirm_required'
  | 'model_error'
  | 'aborted'
  | 'cancelled'
  /** 人格状态机（第二阶段）：伙伴罢工闹脾气，本轮如实停工（任务停在 paused 可续跑） */
  | 'persona_strike';

export interface AgentClientToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface AgentRunResult {
  success: boolean;
  reply: string;
  taskId: string;
  /** 里程碑③：任务状态机当前状态（旧客户端忽略） */
  taskStatus: AgentTaskStatus;
  /** 里程碑③：本轮是否为带 taskId 的续跑 */
  resumed: boolean;
  steps: ExecutedStepRecord[];
  clientToolCalls: AgentClientToolCall[];
  researchSources: Array<{ title: string; url: string }>;
  movieResults: Array<Record<string, unknown>>;
  mediaPlayer?: {
    id: string;
    title: string;
    embedUrl?: string;
    streamUrl?: string;
    posterUrl?: string;
    category: '4k' | 'arabic_news' | 'vod' | 'site_video';
    language: 'en' | 'ar' | 'zh';
    quality?: '4K';
    episodes?: Array<{ label: string; streamUrl: string; episodeNumber?: number }>;
    selectedEpisode?: string;
  };
  createdFile?: { name: string; downloadUrl: string };
  /** 生图工具产出的图片（前端在聊天里直接显示；旧客户端忽略） */
  generatedImages?: Array<{ url: string; fileName?: string }>;
  stoppedReason: AgentStopReason;
  confirmRequest?: { tool: string; summary: string; confirmToken: string };
  plan: TaskPlan | null;
  totalTokens: number;
  /** 里程碑④：结果验证结论（确定性检查必跑；模型自检仅深度任务+开关开。旧客户端忽略） */
  verification?: VerifyConclusion;
  /** 里程碑⑤：双答裁判元信息（仅深度纯答题任务+开关开时有；旧客户端忽略） */
  dualAnswer?: {
    winner: DualAnswerResult['winner'];
    judgeEndpointId: string | null;
    callsUsed: number;
    scores: DualAnswerResult['scores'];
    reason: string;
  };
  /** ONE AI CENTER 2.0：统一执行追踪 ID 与并行只读批次数 */
  traceId?: string;
  /** Cross-channel durable task envelope shared with Runtime/MCP/Computer Use. */
  unifiedTaskId?: string;
  parallelBatches?: number;
  /** 工具回执账本：本轮每次真实执行的回执（旧客户端忽略） */
  toolReceipts?: ToolReceipt[];
  /** 声称对账差距（shadow 模式只记录；enforce 已改写） */
  claimGaps?: string[];
}

export type ExtraServerToolHandler = (
  args: Record<string, unknown>,
  ctx: VoiceToolContext
) => Promise<Record<string, unknown>>;

export interface AgentRunInput {
  userId: string;
  subjectKey: string;
  userTier: UserTier;
  memberNumber?: string;
  authUserId?: string;
  urlProfileKey: string;
  lang: string;
  /** 对话会话 id（记忆系统 session），工具审计与任务会话共用 */
  sessionId: string;
  prompt: string;
  systemPrompt: string;
  history: AIConversationMessage[];
  mode?: string;
  intentComplexity?: string;
  intentKind?: string;
  maxTokens?: number;
  hasPrivateMemoryContext?: boolean;
  signal?: AbortSignal;
  onEvent?: (event: AgentStepEvent) => void;
  /**
   * 守卫式文本增量转发（2026-11-29 速度修复）：决策轮次流式文本经本引擎的
   * 守卫门（无工具标记/无无证据数值令牌/无未执行完成声称）后逐段透传，
   * 让前端能边生成边显示；最终回复仍以守卫后的 done 载荷为准（前端会替换）。
   * 不传时行为与改动前一致（整段攒完再发）。
   */
  onTextDelta?: (delta: string) => void;
  /** server.ts 注入的文字侧服务端工具（如 search_movies 走 TMDB），优先于注册表 executor 判定 */
  extraServerHandlers?: Record<string, ExtraServerToolHandler>;
  maxSteps?: number;
  deadlineMs?: number;
  /** 里程碑③：客户端带回的任务 id；存在则查状态续跑，不存在则以此 id 建任务 */
  taskId?: string;
  /** Unified Runtime channel; defaults to chat for ordinary AI Center turns. */
  executionChannel?: UnifiedTaskChannel;
  /** 人格状态机（第二阶段）：伙伴 id（开关 ONE_AI_PERSONA_STATE 开时罢工门用；不传则不查状态） */
  personaId?: string;
  /**
   * 工具子集硬过滤（编排器角色用）：为数组时只向模型声明名单内工具，
   * 且 executeToolCall 对名单外调用直接拦截（双保险）；undefined = 不限制。
   */
  allowedTools?: string[];
  /** 可选决策覆写（仅供测试套件注入确定性多步/并行决策，生产不传） */
  decideNextStepOverride?: (params: DecideNextStepParams) => Promise<DecisionResult>;
  /** 显式计划生成注入点：仅离线集成测试使用；生产未传时仍走真实 TaskPlanner / ONE AI Router。 */
  generateTaskPlanOverride?: (params: GeneratePlanParams) => Promise<TaskPlan | null>;
}

const TOOL_LABELS_ZH: Record<string, string> = {
  web_research: '上网查资料',
  lookup_live_knowledge: '查实时知识',
  create_file: '创建文件',
  recall_or_save_memory: '查/存记忆',
  check_partner_activity: '看对方动态',
  send_to_partner: '给对方传话',
  navigate_to_space: '切换页面',
  control_music_player: '控制音乐',
  open_book_action: '打开书',
  browser_and_search: '小浏览器搜索',
  open_browser: '打开小浏览器',
  close_browser: '关闭小浏览器',
  control_appearance: '调整外观',
  generate_image: '生成图片',
  device_action: '操作设备',
  messaging_and_calls: '通讯操作',
  github_read: '查 GitHub 仓库',
  github_write: '往 GitHub 仓库提交代码开 PR',
  workspace_files: '管理工作区文件',
  memory_search: '检索长期记忆',
  generate_image_file: '生成图片存文件',
  set_companion_avatar: '给伙伴换新形象',
  set_reminder: '建日历提醒',
  download_file: '准备文件下载',
  respond_to_partner_share: '回应对方分享',
  vps_run_command: '在云端电脑运行命令',
  vps_net_diag: '在云端电脑做网络诊断',
  vps_browser_act: '用云端真浏览器操作网页',
  // 2026-12-01 实时动态补全：此前缺的工具会把内部工具名原文露给用户
  get_weather: '查天气',
  recent_trends: '看最近的动态',
  fetch_page_text: '读网页',
  read_workspace_document: '读文件',
  dictionary_lookup: '查词',
  translate_text: '翻译',
  search_open_catalog: '在开放馆藏搜书',
  import_book_to_shelf: '把书放上书架',
  save_word_to_vocab: '存生词',
  search_music: '找歌',
  search_library: '在书库里找书',
  ask_book: '问书里的内容',
  read_section: '读章节',
  make_study_cards: '做学习卡片',
  start_research: '做专题研究',
  library_progress: '看阅读进度',
  language_learning_status: '看学习进度',
  language_arrange_review: '安排复习',
  language_analyze_writing: '分析作文',
  language_explain_grammar: '讲语法',
  language_create_study_task: '布置学习任务',
  language_progress_report: '汇总学习报告',
  language_from_book: '从书里提炼学习点',
  set_companion_emotion: '调整状态',
  browser_session: '操控本地真实浏览器',
  workspace_exec: '在隔离工作区运行命令',
  workspace_project: '搜索或编辑工作区文件',
  background_task: '管理后台任务',
  tool_catalog: '查询可用工具目录',
  open_live_media: '准备画面',
};

/** Unified confirmation policy: local delegated work may proceed; destructive or external actions pause. */
export function requiresAgentToolConfirmation(def: ToolDef, args: Record<string, unknown>): boolean {
  return Boolean(
    def.requiresConfirm ||
    def.requiresConfirmFor?.(args) ||
    def.sideEffect === 'external'
  );
}

function toolLabel(name: string): string {
  return TOOL_LABELS_ZH[name] || name;
}

function stableArgsKey(name: string, args: Record<string, unknown>): string {
  try {
    const sorted = Object.keys(args)
      .sort()
      .map((k) => `${k}=${JSON.stringify(args[k])}`)
      .join('&');
    return `${name}(${sorted})`;
  } catch {
    return `${name}(${JSON.stringify(args)})`;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error(`tool_timeout_${ms}ms`)), ms);
    }),
  ]);
}

/**
 * 出口守卫：剥掉模型原样复述的系统纠错提示与工具原始 JSON。
 * 提示是喂给模型的内部话术，念给用户就是泄漏（2026-11-30 探针实证：
 * 回复里出现「请如实告诉用户…」+ {"ok":false,…} 原文）。
 */
export function stripInternalHints(text: string): string {
  let out = String(text || '');
  for (const hint of RECOVERY_HINT_TEXTS) {
    if (hint && out.includes(hint)) out = out.split(hint).join('');
  }
  out = out.replace(/\{"ok":\s*(?:true|false)[^{}]*\}/g, '');
  return out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

function composeHonestClose(params: {
  steps: ExecutedStepRecord[];
  reason: AgentStopReason;
  plan: TaskPlan | null;
  modelText?: string;
}): string {
  const { steps, reason, plan, modelText } = params;
  const doneList = steps
    .map((s) => `${toolLabel(s.tool)}${s.ok ? '已完成' : '没成功'}`)
    .join('、');
  const remaining = plan
    ? plan.steps.filter((ps) => !steps.some((s) => s.tool === ps.tool && s.ok)).map((ps) => toolLabel(ps.tool))
    : [];
  const reasonText: Record<AgentStopReason, string> = {
    completed: '',
    max_steps: '这轮步数用完了',
    deadline: '这轮时间到了',
    quota: '这轮先停在这里',
    repeat: '我发现自己在重复同一步，先停下来避免打转',
    confirm_required: '有一步需要你确认后才能继续',
    model_error: '思考引擎刚才没接上',
    aborted: '这轮被中断了',
    cancelled: '这个任务已经取消了',
    persona_strike: '我还在罢工闹脾气，这轮先不干了',
  };
  const cleanModelText = modelText ? stripInternalHints(modelText.trim()) : '';
  if (cleanModelText) {
    const t = cleanModelText;
    // 中断/熔断/额度等非正常收尾：模型文本后必须补诚实收尾，不能没头没尾
    if (reason === 'completed' || reason === 'cancelled') return t;
    if (!reasonText[reason]) return t;
    const tail = remaining.length > 0 ? `还差：${remaining.join('、')}，你说一声我接着做。` : '剩下的还没做完，你说一声我接着做。';
    return `${t}\n（${reasonText[reason]}。${tail}）`;
  }
  const parts: string[] = [];
  if (doneList) parts.push(`我先做到这里：${doneList}。`);
  if (reasonText[reason]) parts.push(`${reasonText[reason]}。`);
  if (remaining.length > 0) parts.push(`还差：${remaining.join('、')}，你说一声我接着做。`);
  else if (reason !== 'completed' && reason !== 'cancelled') parts.push('剩下的还没做完，你说一声我接着做。');
  return parts.join('') || '这一轮没能真正动手，你换个说法我再试试。';
}

/** 客户端 taskId 格式校验（防注入/超长；不合法则忽略、由服务端生成） */
export function sanitizeClientTaskId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const id = raw.trim();
  return /^[A-Za-z0-9_-]{6,64}$/.test(id) ? id : undefined;
}

/** 本进程正在执行的任务（重复提交同一 taskId 时返回进度，不重复执行） */
const inFlightTasks = new Set<string>();

interface PendingToolCall {
  name: string;
  args: Record<string, unknown>;
  step: number;
}

/**
 * 跑一个多步任务。失败时 success=false 且 steps 为空 → 调用方应回退现有链路；
 * 已有步骤但中途熔断 → success=true 并诚实收尾（说明做到哪、还差什么）。
 * 里程碑③：带 taskId 时先查状态——终态返回缓存结果、等确认按确认结果处理、
 * 其余可续跑状态从步游标继续，副作用步靠幂等键防重复。
 */
export async function runAgentTask(input: AgentRunInput): Promise<AgentRunResult> {
  const startedAt = Date.now();
  // 真浏览器预热（agent v7.5）：任务一开始就后台拉起 VPS 暖机，冷启动藏进
  // 模型决策轮次；每用户 60 秒节流，未配置/失败静默，不阻塞主链路。
  if (input.authUserId) warmRemoteBrowser(String(input.authUserId));
  const maxSteps = Math.max(1, Math.min(12, input.maxSteps ?? getAgentMaxSteps()));
  const deadlineMs = input.deadlineMs ?? getAgentDeadlineMs();
  let unifiedTaskId: string | undefined;
  const emit = (e: AgentStepEvent) => {
    try {
      input.onEvent?.(e);
    } catch {}
    if (unifiedTaskId) {
      try {
        const confirmRequired = e.status === 'confirm_required';
        recordUnifiedTaskCheckpoint({
          userId: input.userId,
          taskId: unifiedTaskId,
          phase: 'agent:' + e.status,
          cursor: String(Math.max(0, Number(e.step) || 0)),
          notes: String(e.label || '').slice(0, 180),
          data: {
            tool: typeof e.tool === 'string' ? e.tool.slice(0, 80) : undefined,
            status: e.status,
          },
          nextStatus: confirmRequired ? 'waiting_confirm' : 'running',
          pendingConfirm: confirmRequired
            ? {
                action: String(e.tool || 'agent_action').slice(0, 80),
                reason: String(e.label || '需要用户确认').slice(0, 180),
                riskLevel: 'high',
                requestedAt: Date.now(),
              }
            : null,
          incrementStep: e.status === 'done' || e.status === 'failed',
        });
      } catch {
        // Unified runtime observability must never break the existing agent execution path.
      }
    }
  };

  // ---- 里程碑③：任务身份解析（续跑/新建/重复提交短路）----
  const requestedTaskId = sanitizeClientTaskId(input.taskId);
  let existingTask = requestedTaskId ? getAgentTask(requestedTaskId) : null;
  if (existingTask && existingTask.userId !== input.userId) {
    // 别人的任务 id：不续跑、不泄露，按新任务处理
    existingTask = null;
  }
  // 终态任务只对「重复提交同一问句」重播缓存结果（2026-12-03 打字慢根治）：
  // 前端任务状态偶发未清（任务已完成但 taskStatus 未回 completed）时，用户下一句
  // 新问题会被旧口径直接重播旧答案，看起来像「不会回/答非所问」。新问句按新任务处理。
  let reuseRequestedTaskId = true;
  if (existingTask && isTerminalTaskStatus(existingTask.status)) {
    const samePrompt = (existingTask.intentSummary || '') === input.prompt.trim().slice(0, 200);
    if (!samePrompt) {
      existingTask = null;
      reuseRequestedTaskId = false;
    }
  }
  const taskId =
    existingTask?.taskId ||
    (reuseRequestedTaskId ? requestedTaskId : null) ||
    `agt_${startedAt.toString(36)}_${randomBytes(4).toString('hex')}`;
  const resumed = Boolean(existingTask);

  const emptyResult = (partial: Partial<AgentRunResult>): AgentRunResult => ({
    success: true,
    reply: '',
    taskId,
    taskStatus: 'running',
    resumed,
    steps: [],
    clientToolCalls: [],
    researchSources: [],
    movieResults: [],
    stoppedReason: 'completed',
    plan: null,
    totalTokens: 0,
    ...partial,
  });

  if (existingTask && isTerminalTaskStatus(existingTask.status)) {
    // 重复提交已完成的任务：返回缓存结果，绝不重复执行副作用
    const cachedReply =
      typeof existingTask.result?.reply === 'string' ? String(existingTask.result.reply) : '';
    return emptyResult({
      reply:
        cachedReply ||
        (existingTask.status === 'cancelled' ? '这个任务已经取消了，没有再执行。' : '这个任务之前已经做完了。'),
      taskStatus: existingTask.status,
      stoppedReason: existingTask.status === 'cancelled' ? 'cancelled' : 'completed',
      steps: restoreStepRecords(existingTask),
      plan: (existingTask.plan as TaskPlan | null) || null,
    });
  }

  if (existingTask && inFlightTasks.has(taskId)) {
    // 同一任务正在本进程执行：返回进度快照，不重复执行
    return emptyResult({
      reply: '这个任务正在执行中，我先不重复动手，等它跑完你就能看到结果。',
      taskStatus: 'running',
      stoppedReason: 'completed',
      steps: restoreStepRecords(existingTask),
      plan: (existingTask.plan as TaskPlan | null) || null,
    });
  }

  // All AgentExecutor entry points share one durable owner-scoped envelope.
  // The idempotency key binds the existing task state machine to the unified store.
  try {
    const envelope = createOrReuseUnifiedTask({
      userId: input.userId,
      goal: input.prompt,
      title: input.prompt.trim().slice(0, 120),
      channel: input.executionChannel || 'chat',
      idempotencyKey: 'agent-exec:' + taskId,
      // Reserve headroom for retries, confirmation edges and recovery events; the
      // unified ledger must not pause a valid AgentExecutor run at its normal step cap.
      maxSteps: Math.min(30, Math.max(20, maxSteps + 4)),
    });
    unifiedTaskId = envelope.task.id;
    if (!envelope.deduplicated || envelope.task.status === 'queued' || envelope.task.status === 'paused' || envelope.task.status === 'failed') {
      if (envelope.task.status === 'queued' || envelope.task.status === 'paused' || envelope.task.status === 'failed') {
        resumeUnifiedTask({ userId: input.userId, taskId: unifiedTaskId });
      }
    }
  } catch {
    // The legacy task state remains authoritative if the additive unified ledger is unavailable.
  }

  inFlightTasks.add(taskId);
  try {
    const result = await runAgentTaskInner(input, {
      taskId,
      existingTask,
      resumed,
      startedAt,
      maxSteps,
      deadlineMs,
      emit,
    });
    if (unifiedTaskId) {
      try {
        if (result.stoppedReason === 'confirm_required' || result.taskStatus === 'waiting_confirm') {
          recordUnifiedTaskCheckpoint({
            userId: input.userId,
            taskId: unifiedTaskId,
            phase: 'waiting_confirm',
            notes: '该任务需要用户确认后继续。',
            nextStatus: 'waiting_confirm',
            pendingConfirm: {
              action: String(result.confirmRequest?.tool || 'agent_action').slice(0, 80),
              reason: String(result.confirmRequest?.summary || '需要用户确认').slice(0, 180),
              riskLevel: 'high',
              requestedAt: Date.now(),
            },
            incrementStep: false,
          });
        } else if (result.taskStatus === 'completed') {
          completeOrCancelUnifiedTask({
            userId: input.userId,
            taskId: unifiedTaskId,
            status: 'completed',
            result: {
              traceId: result.traceId || null,
              stoppedReason: result.stoppedReason,
              stepCount: result.steps.length,
              verified: result.verification?.verified ?? null,
            },
          });
        } else if (result.taskStatus === 'failed') {
          completeOrCancelUnifiedTask({
            userId: input.userId,
            taskId: unifiedTaskId,
            status: 'failed',
            error: result.stoppedReason || 'agent_execution_failed',
          });
        } else if (result.taskStatus === 'cancelled' || result.stoppedReason === 'cancelled') {
          completeOrCancelUnifiedTask({
            userId: input.userId,
            taskId: unifiedTaskId,
            status: 'cancelled',
            error: 'cancelled',
          });
        } else {
          recordUnifiedTaskCheckpoint({
            userId: input.userId,
            taskId: unifiedTaskId,
            phase: 'paused',
            notes: '执行暂停；保留任务检查点供安全续跑。',
            nextStatus: 'paused',
            incrementStep: false,
          });
        }
      } catch {
        // Cross-store synchronization is best-effort; never convert a successful task into failure.
      }
    }
    return { ...result, unifiedTaskId };
  } catch (error) {
    if (unifiedTaskId) {
      try {
        completeOrCancelUnifiedTask({
          userId: input.userId,
          taskId: unifiedTaskId,
          status: 'failed',
          error: error instanceof Error ? error.message.slice(0, 500) : 'agent_execution_failed',
        });
      } catch {}
    }
    throw error;
  } finally {
    inFlightTasks.delete(taskId);
  }
}

function restoreStepRecords(task: NonNullable<ReturnType<typeof getAgentTask>>): ExecutedStepRecord[] {
  const fromPayload = (task.payload as any)?.stepRecords;
  if (Array.isArray(fromPayload)) {
    return fromPayload
      .filter((s: any) => s && typeof s.tool === 'string')
      .map((s: any) => ({
        step: Number(s.step || 0),
        tool: String(s.tool),
        argsSummary: String(s.argsSummary || ''),
        ok: s.ok === true,
        resultSummary: String(s.resultSummary || ''),
        errorCode: s.errorCode ? String(s.errorCode) : undefined,
      }));
  }
  // 旧数据兜底：steps_json 只有摘要字段，结果摘要从缓存里按工具名找最近一条
  return task.steps.map((s: any) => {
    const tool = String(s?.tool || '');
    const cached = Object.values(task.stepResults).filter((c) => c.tool === tool).pop();
    return {
      step: Number(s?.step || 0),
      tool,
      argsSummary: String(s?.argsSummary || ''),
      ok: s?.ok === true,
      resultSummary: cached?.resultSummary || '',
      errorCode: s?.errorCode ? String(s.errorCode) : undefined,
    };
  });
}

async function runAgentTaskInner(
  input: AgentRunInput,
  env: {
    taskId: string;
    existingTask: ReturnType<typeof getAgentTask>;
    resumed: boolean;
    startedAt: number;
    maxSteps: number;
    deadlineMs: number;
    emit: (e: AgentStepEvent) => void;
  }
): Promise<AgentRunResult> {
  let { taskId, existingTask, resumed, startedAt, maxSteps, deadlineMs, emit } = env;

  const fullToolDefs = listTextAgentTools(input.memberNumber, input.allowedTools);
  // 工具路由（2026-11-30 token 降耗）：调用方未指定 allowedTools 时，
  // 按问句意图只声明相关工具子集（schema 是决策轮输入大头，约 60–75%）；
  // 判定不确定/多领域 → 全量。模型点名子集外真实工具或出现 unknown_tool
  // 时，循环内自动放宽为全量（见下方放宽逻辑），能力不阉割。
  // 开关 ONE_AI_TOOL_ROUTER=0 → 恒全量，与改动前一致。
  let routerActive = false;
  let toolDefs = fullToolDefs;
  if (isToolRouterEnabled() && input.allowedTools === undefined) {
    const routed = routeToolsForPrompt(input.prompt);
    if (routed) {
      const routedSet = new Set(routed);
      const subset = fullToolDefs.filter((d) => routedSet.has(d.name));
      if (subset.length > 0 && subset.length < fullToolDefs.length) {
        toolDefs = subset;
        routerActive = true;
      }
    }
  }
  let toolSpecs = toUnifiedToolSpecs(toolDefs);
  const traceId = createTraceId();
  const trace = new ExecutionTraceRecorder({
    traceId,
    taskId,
    userId: input.userId,
    sessionId: input.sessionId,
    prompt: input.prompt,
    mode: input.mode || 'agent',
    availableTools: toolDefs.map((d) => d.name),
  });
  trace.setMemorySnapshot({ hasPrivateMemoryContext: Boolean(input.hasPrivateMemoryContext), source: 'conversation-context' });
  let parallelBatchCount = 0;
  const steps: ExecutedStepRecord[] = existingTask ? restoreStepRecords(existingTask) : [];
  const toolReceipts: ToolReceipt[] = [];
  const clientToolCalls: AgentClientToolCall[] = [];
  const researchSources: Array<{ title: string; url: string }> = [];
  const movieResults: Array<Record<string, unknown>> = [];
  let mediaPlayer: AgentRunResult['mediaPlayer'];
  let createdFile: { name: string; downloadUrl: string } | undefined;
  const generatedImages: Array<{ url: string; fileName?: string }> = [];
  let totalTokens = 0;
  let quotaSpent = existingTask ? existingTask.budgetUsed : 0;
  let plan: TaskPlan | null = (existingTask?.plan as TaskPlan | null) || null;
  const stepCache = new Map<string, CachedStepResult>(
    existingTask ? Object.entries(existingTask.stepResults) : []
  );
  const idemKeys = new Set<string>(existingTask ? existingTask.idempotencyKeys : []);
  let pendingToolCall: PendingToolCall | null =
    ((existingTask?.payload as any)?.pendingToolCall as PendingToolCall | null) || null;

  // ---- 里程碑④：纠错与验证状态（开关默认关；关时行为与③一致）----
  const recoveryOn = isErrorRecoveryEnabled();
  const verifierOn = isVerifierEnabled();
  const breaker = new TaskCircuitBreaker();
  const recoveryAttempts = new Map<string, number>();
  const verifyCtx = { authUserId: input.authUserId, urlProfileKey: input.urlProfileKey };
  const checks: StepCheck[] = [];
  // 续跑时按缓存结果补算已有步骤的确定性检查（尽力而为，缓存缺失则跳过）
  if (existingTask) {
    for (const s of steps) {
      const cached = [...stepCache.values()].filter((c) => c.tool === s.tool).pop();
      if (cached?.result) {
        const v = verifyToolResult(getToolDef(s.tool), cached.result, verifyCtx);
        checks.push({ step: s.step, tool: s.tool, pass: v.pass, evidence: v.evidence });
      }
    }
  }
  // 本地测试注入（仅环境变量显式设置时生效，生产不设置）：必失败/假完成工具
  const testFailTools = new Set(
    String(process.env.ONE_AI_TEST_FAIL_TOOLS || '').split(',').map((s) => s.trim()).filter(Boolean)
  );
  const testEmptyTools = new Set(
    String(process.env.ONE_AI_TEST_EMPTY_TOOLS || '').split(',').map((s) => s.trim()).filter(Boolean)
  );
  const nextRecoveryAttempt = (tool: string, failure: FailureClass): number => {
    const key = `${tool}:${failure}`;
    const n = recoveryAttempts.get(key) || 0;
    recoveryAttempts.set(key, n + 1);
    return n;
  };

  const buildPayload = (): Record<string, unknown> => ({
    dialogueSessionId: input.sessionId,
    quotaSpent,
    stepRecords: steps,
    stepResults: Object.fromEntries(stepCache.entries()),
    pendingToolCall,
  });

  const persistSession = (
    status: AgentTaskStatus,
    extra?: { result?: Record<string, unknown> | null; errorMessage?: string | null; lastError?: string | null }
  ) => {
    try {
      oneAiDb.upsertAgentSession({
        sessionId: taskId,
        userId: input.userId,
        status,
        intentSummary: existingTask?.intentSummary || input.prompt.slice(0, 200),
        module: 'agent_core',
        steps: steps.map((s) => ({
          step: s.step,
          tool: s.tool,
          argsSummary: s.argsSummary,
          ok: s.ok,
          errorCode: s.errorCode || null,
        })),
        payload: buildPayload(),
        result: extra?.result ?? null,
        errorMessage: extra?.errorMessage ?? null,
        plan: plan ? (plan as unknown as Record<string, unknown>) : null,
        stepCursor: steps.length,
        budgetUsed: quotaSpent,
        lastError: extra?.lastError ?? null,
        idempotencyKeys: [...idemKeys],
      });
    } catch {
      // 任务落盘失败不影响本轮执行
    }
  };

  if (!existingTask) {
    try {
      createAgentTask({
        taskId,
        userId: input.userId,
        intentSummary: input.prompt.slice(0, 200),
        module: 'agent_core',
        payload: buildPayload(),
      });
    } catch {}
  }
  persistSession('running');

  const voiceCtx: VoiceToolContext = {
    memberNumber: input.memberNumber,
    uid: input.userId,
    lang: input.lang,
    authUserId: input.authUserId,
    urlProfileKey: input.urlProfileKey,
    sessionId: input.sessionId,
    taskId,
    // ONE Sentinel：只有通过本执行器统一确认门的调用才会进入服务端执行；
    // executeToolCall 对显式确认、参数级确认及 external 副作用统一拦截；本地研发写入按用户委托执行。
    confirmed: true,
    sendToClient: (payload) => {
      // 工具内部进度（查资料搜/开/读）转发为 agent_step，前端小浏览器可见
      // 带 phase 的是 toolExecutor 的通用开始/完成动态（2026-12-01）：本执行器自己
      // 已 emit 同口径的 started/done 步，转发会重复建步，故跳过（语音通道不受影响）。
      if (payload?.type === 'tool_activity' && !payload.phase) {
        // 实时动态（2026-12-01）：优先用人话标签（activityLabel），没有才退回标题/查询词
        const stepLabel = String(payload.label || payload.title || payload.query || payload.url || '').slice(0, 80);
        emit({
          type: 'agent_step',
          step: steps.length + 1,
          tool: String(payload.activity || ''),
          status: payload.status === 'done' ? 'done' : 'started',
          label: stepLabel || '正在执行…',
        });
      }
    },
  };

  const dailyLimit = getTierPolicy(input.userTier).dailyRequests;
  const checkQuotaExhausted = (): boolean => {
    try {
      const usage = oneAiDb.getUserDailyUsageCount(input.subjectKey);
      return usage.requestsToday + quotaSpent >= dailyLimit;
    } catch {
      return false;
    }
  };

  const writeStepAudit = (
    toolName: string,
    args: Record<string, unknown>,
    ok: boolean,
    stepNo: number,
    startedMs: number,
    errorCode?: string | null
  ) => {
    // 服务端工具的审计由 toolExecutor 写（已带 taskId）；这里只补注入/客户端工具，避免重复计数
    try {
      oneAiDb.insertToolAudit({
        id: `ta_${Date.now().toString(36)}_${randomBytes(5).toString('hex')}`,
        taskId,
        sessionId: input.sessionId || null,
        userId: input.userId || null,
        toolName,
        argsSummary: JSON.stringify(args).slice(0, 500),
        ok,
        errorCode: errorCode !== undefined ? errorCode : ok ? null : 'tool_failed',
        durationMs: Date.now() - startedMs,
        stepIndex: stepNo,
        createdAt: new Date().toISOString(),
      });
    } catch {}
  };

  /** 里程碑④：纠错动作审计（error_code 记录失败类与策略，审计可还原每步失败与策略） */
  const writeRecoveryAudit = (
    toolName: string,
    args: Record<string, unknown>,
    failure: FailureClass,
    action: string,
    stepNo: number
  ) => {
    writeStepAudit(toolName, args, false, stepNo, Date.now(), `recovery:${failure}:${action}`);
  };

  const collectArtifacts = (toolName: string, result: Record<string, unknown>, ok: boolean) => {
    if (toolName === 'web_research' && Array.isArray(result.results)) {
      for (const r of result.results as Array<Record<string, unknown>>) {
        if (typeof r.url === 'string' && r.url) {
          researchSources.push({ title: String(r.title || r.url), url: r.url });
        }
      }
    }
    if (toolName === 'search_movies' && Array.isArray(result.movies)) {
      for (const m of result.movies as Array<Record<string, unknown>>) movieResults.push(m);
    }
    if (toolName === 'open_live_media' && ok && result.mediaPlayer && typeof result.mediaPlayer === 'object') {
      const candidate = result.mediaPlayer as Record<string, unknown>;
      const category = candidate.category;
      if (category === 'vod') {
        const streamUrl = typeof candidate.streamUrl === 'string' ? candidate.streamUrl : '';
        const episodes = Array.isArray(candidate.episodes)
          ? candidate.episodes
              .filter((episode): episode is Record<string, unknown> => Boolean(episode) && typeof episode === 'object')
              .map((episode) => ({
                label: String(episode.label || '播放'),
                streamUrl: String(episode.streamUrl || ''),
                ...(Number(episode.episodeNumber) > 0 ? { episodeNumber: Number(episode.episodeNumber) } : {}),
              }))
              .filter((episode) => isSafeFourSourceVodUrl(episode.streamUrl))
              .slice(0, 80)
          : [];
        if (isSafeFourSourceVodUrl(streamUrl)) {
          const posterUrl = typeof candidate.posterUrl === 'string'
            ? parseSafePublicUrlSync(candidate.posterUrl, { allowHttp: false })?.toString()
            : undefined;
          mediaPlayer = {
            id: String(candidate.id || 'vod').slice(0, 64),
            title: String(candidate.title || '影视播放').slice(0, 120),
            streamUrl,
            ...(posterUrl ? { posterUrl } : {}),
            category: 'vod',
            language: 'zh',
            episodes,
            selectedEpisode: String(candidate.selectedEpisode || episodes[0]?.label || '播放').slice(0, 80),
          };
        }
      } else if (category === 'site_video') {
        const embedUrl = normalizeOfficialVideoEmbedUrl(candidate.embedUrl);
        if (embedUrl) {
          const posterUrl = typeof candidate.posterUrl === 'string'
            ? parseSafePublicUrlSync(candidate.posterUrl, { allowHttp: false })?.toString()
            : undefined;
          mediaPlayer = {
            id: String(candidate.id || 'site-video').slice(0, 64),
            title: String(candidate.title || '影视播放').slice(0, 120),
            embedUrl,
            ...(posterUrl ? { posterUrl } : {}),
            category: 'site_video',
            language: 'zh',
            ...(typeof candidate.selectedEpisode === 'string'
              ? { selectedEpisode: candidate.selectedEpisode.slice(0, 80) }
              : {}),
          };
        }
      } else {
        const embedUrl = typeof candidate.embedUrl === 'string' ? candidate.embedUrl : '';
        const safeChannelIds = new Set([
          'UCelk6aHijZq-GJBBB9YpReA',
          'UC30ditU5JI16o5NbFsHde_Q',
          'UCdTyuXgmJkG_O8_75eqej-w',
        ]);
        try {
          const url = new URL(embedUrl);
          const isAllowed4k = url.hostname === 'www.youtube-nocookie.com' &&
            url.protocol === 'https:' && url.pathname === '/embed/yMMTtY_L-y0';
          const isAllowedNews = url.hostname === 'www.youtube-nocookie.com' &&
            url.protocol === 'https:' && url.pathname === '/embed/live_stream' &&
            safeChannelIds.has(url.searchParams.get('channel') || '');
          if (isAllowed4k || isAllowedNews) {
            mediaPlayer = {
              id: String(candidate.id || ''),
              title: String(candidate.title || 'LIVE'),
              embedUrl,
              category: candidate.category === '4k' ? '4k' : 'arabic_news',
              language: candidate.language === 'ar' ? 'ar' : 'en',
              ...(candidate.quality === '4K' ? { quality: '4K' as const } : {}),
            };
          }
        } catch {
          // Malformed or arbitrary URLs never reach the browser.
        }
      }
    }
    if (toolName === 'create_file' && ok && typeof result.downloadUrl === 'string') {
      createdFile = { name: String(result.fileName || 'ONE-AI.txt'), downloadUrl: result.downloadUrl };
    }
    // 下载已有文件：链接必须进回复产物（前端下载卡），不能只留在工具摘要里（第2批①）
    if (toolName === 'download_file' && ok && typeof result.downloadUrl === 'string') {
      createdFile = { name: String(result.fileName || 'ONE-AI.txt'), downloadUrl: result.downloadUrl };
    }
    // 真网页截图：云端真浏览器看到的真实页面画面必须带回聊天界面呈现
    // （2026-12-02 Boss 定版：呈现真实网页本身，不许只给 AI 识别文字）
    if ((toolName === 'browser_session' || toolName === 'vps_browser_act') && ok && typeof result.screenshotUrl === 'string' && result.screenshotUrl) {
      generatedImages.push({ url: result.screenshotUrl, fileName: '真实网页截图.png' });
    }
    // 生图：图片必须带回聊天界面显示，不能只存文件就当完成
    if ((toolName === 'generate_image_file' || toolName === 'set_companion_avatar') && ok) {
      const url =
        (typeof result.downloadUrl === 'string' && result.downloadUrl) ||
        (typeof result.avatarUrl === 'string' && result.avatarUrl) ||
        (typeof result.imageUrl === 'string' && result.imageUrl) ||
        '';
      if (url) {
        generatedImages.push({ url, fileName: typeof result.fileName === 'string' ? result.fileName : undefined });
        if (typeof result.downloadUrl === 'string') {
          createdFile = { name: String(result.fileName || 'ONE-AI.png'), downloadUrl: result.downloadUrl };
        }
      }
    }
  };

  type ExecOutcome =
    | { kind: 'executed'; ok: boolean; result?: Record<string, unknown> }
    | { kind: 'reused'; ok: boolean }
    | { kind: 'confirm_required'; confirmToken: string; summary: string }
    | { kind: 'blocked'; ok: false }
    | { kind: 'quota' };

  /**
   * 执行单个工具调用（含幂等/确认/夫妻边界/配额/审计/落盘）。
   * bypassConfirm=true 时跳过确认门（仅用于续跑执行已确认的那一步）。
   */
  const executeToolCall = async (
    call: { name: string; args: Record<string, unknown> },
    stepNo: number,
    opts?: { bypassConfirm?: boolean; parallelBatchId?: string }
  ): Promise<ExecOutcome> => {
    const def = getToolDef(call.name) as ToolDef;
    const argsSummary = summarizeArgsShort(call.args);
    const idemKey = makeIdempotencyKey(call.name, call.args);
    const isSideEffect = def.sideEffect !== 'read';
    const traceEv = trace.startToolEvent({
      step: stepNo,
      toolId: def.id,
      toolName: call.name,
      category: def.category || inferToolCategory(def),
      schema: def.paramsSchema,
      args: call.args,
      parallelBatchId: opts?.parallelBatchId,
    });

    // 里程碑③ 幂等：副作用步已执行过 → 跳过并复用上次结果（不重复扣配额、不重复发）
    if (isSideEffect && idemKeys.has(idemKey)) {
      const cached = stepCache.get(idemKey);
      const reusedSummary = cached
        ? cached.resultSummary
        : '这一步上次已经执行过了，为避免重复执行已跳过（上次结果未留存）。';
      const reusedOk = cached ? cached.ok : true;
      if (cached?.result) collectArtifacts(call.name, cached.result, reusedOk);
      toolReceipts.push(createToolReceipt({ step: stepNo, tool: call.name, args: call.args, startedMs: Date.now(), ok: reusedOk, errorCode: reusedOk ? null : cached?.errorCode || 'tool_failed', result: cached?.result, reused: true }));
      steps.push({
        step: stepNo,
        tool: call.name,
        argsSummary,
        ok: reusedOk,
        resultSummary: reusedSummary,
        errorCode: reusedOk ? undefined : cached?.errorCode,
      });
      if (cached?.result) {
        const v = verifyToolResult(def, cached.result, verifyCtx);
        checks.push({ step: stepNo, tool: call.name, pass: v.pass, evidence: v.evidence });
      }
      trace.finishToolEvent(traceEv, {
        ok: reusedOk,
        verified: reusedOk,
        resultSummary: reusedSummary.slice(0, 400),
        errorCode: reusedOk ? null : cached?.errorCode || null,
      });
      emit({
        type: 'agent_step',
        step: stepNo,
        tool: call.name,
        status: reusedOk ? 'done' : 'failed',
        label: `${toolLabel(call.name)}已做过，复用上次结果`,
      });
      persistSession('running');
      return { kind: 'reused', ok: reusedOk };
    }

    // 权限防线：需确认的对外动作绝不自动执行，停住生成确认请求
    // 里程碑⑤：requiresConfirmFor 按参数判定（如 workspace_files 只有 delete 走确认门）
    // 本地研发写入属于用户明确委托任务的正常执行范围，不应逐步弹确认。
    // 必须确认的动作由工具显式声明 requiresConfirm / requiresConfirmFor，
    // 以及所有 external 副作用（对外发送/设备动作等）决定。
    // 删除等破坏性动作必须在 toolRegistry 中用 requiresConfirmFor 精确标注。
    const needsConfirm = requiresAgentToolConfirmation(def, call.args);
    if (needsConfirm && !opts?.bypassConfirm) {
      const confirmToken = `cfm_${Date.now().toString(36)}_${randomBytes(6).toString('hex')}`;
      // 摘要上限 300：普通工具的 JSON 摘要本就 ≤120 字不受影响；带文件清单的
      // 工具（github_write）摘要是可读的「分支+提交说明+文件清单」，要留足长度
      // 让用户确认时看清改哪些文件。
      const summary = `${toolLabel(call.name)}（${argsSummary.slice(0, 300)}）`;
      try {
        oneAiDb.createPendingConfirmation({
          confirmToken,
          sessionId: taskId,
          userId: input.userId,
          actionType: call.name,
          targetId: call.name,
          summary,
          preview: { tool: call.name, args: call.args },
        });
      } catch {}
      pendingToolCall = { name: call.name, args: call.args, step: stepNo };
      trace.finishToolEvent(traceEv, {
        ok: false,
        errorCode: 'confirm_required',
        errorMessage: summary,
      });
      emit({
        type: 'agent_step',
        step: stepNo,
        tool: call.name,
        status: 'confirm_required',
        label: `这一步需要你确认：${summary}`,
      });
      return { kind: 'confirm_required', confirmToken, summary };
    }

    // 工具子集硬过滤（编排器角色）：名单外工具一律不执行（模型即使点名也不跑）
    if (Array.isArray(input.allowedTools) && !input.allowedTools.includes(call.name)) {
      steps.push({
        step: stepNo,
        tool: call.name,
        argsSummary,
        ok: false,
        resultSummary: `工具 ${call.name} 不在本任务允许的工具范围内，已拦截未执行。`,
        errorCode: 'tool_not_allowed',
      });
      trace.finishToolEvent(traceEv, {
        ok: false,
        errorCode: 'tool_not_allowed',
        errorMessage: 'tool_not_allowed',
      });
      emit({ type: 'agent_step', step: stepNo, tool: call.name, status: 'failed', label: `${toolLabel(call.name)}不在允许范围内` });
      persistSession('running');
      return { kind: 'blocked', ok: false };
    }

    // 夫妻专属边界：非 001/002 账号不执行夫妻工具
    if (def.coupleOnly && !isFixedMember(input.memberNumber)) {
      steps.push({
        step: stepNo,
        tool: call.name,
        argsSummary,
        ok: false,
        resultSummary: '这个功能只对夫妻定制账号开放，当前账号用不了。',
        errorCode: 'couple_only',
      });
      trace.finishToolEvent(traceEv, {
        ok: false,
        errorCode: 'couple_only',
        errorMessage: 'couple_only',
      });
      emit({ type: 'agent_step', step: stepNo, tool: call.name, status: 'failed', label: `${toolLabel(call.name)}不可用` });
      persistSession('running');
      return { kind: 'blocked', ok: false };
    }

    // 里程碑④ 熔断：本任务内该工具已失败 ≥3 次被禁用 → 不再执行，记录并诚实收尾
    if (recoveryOn && breaker.isDisabled(call.name)) {
      steps.push({
        step: stepNo,
        tool: call.name,
        argsSummary,
        ok: false,
        resultSummary: `工具 ${call.name} 在本任务里已经多次失败，系统已停用它。${recoveryHintForModel('tool_error', 'abort')}`,
        errorCode: 'circuit_open',
      });
      checks.push({ step: stepNo, tool: call.name, pass: false, evidence: '工具多次失败已被熔断停用' });
      trace.finishToolEvent(traceEv, {
        ok: false,
        errorCode: 'circuit_open',
        errorMessage: 'circuit_open',
      });
      writeRecoveryAudit(call.name, call.args, 'tool_error', 'abort', stepNo);
      emit({ type: 'agent_step', step: stepNo, tool: call.name, status: 'failed', label: `${toolLabel(call.name)}多次失败，已停用` });
      persistSession('running', { lastError: `circuit_open:${call.name}` });
      return { kind: 'blocked', ok: false };
    }

    // 配额按步扣
    quotaSpent += def.quotaCost || 1;
    if (checkQuotaExhausted()) {
      quotaSpent -= def.quotaCost || 1;
      trace.finishToolEvent(traceEv, {
        ok: false,
        errorCode: 'quota_exhausted',
        errorMessage: 'quota_exhausted',
      });
      return { kind: 'quota' };
    }

    // 里程碑③：执行前认领幂等键并落盘（断线/重启后不会重复执行副作用步）
    claimIdempotencyKey(taskId, idemKey);
    idemKeys.add(idemKey);
    persistSession('running');

    const stepStartedMs = Date.now();
    emit({
      type: 'agent_step',
      step: stepNo,
      tool: call.name,
      status: 'started',
      // 实时动态（2026-12-01）：带真实参数的人话（查哪个城市/哪个词/哪个站），与工具执行同步
      label: activityLabelForTool(call.name, call.args, input.lang === 'en' ? 'en' : 'zh'),
    });

    voiceCtx.stepIndex = stepNo;

    // 单次真实执行（里程碑④ 纠错重试/换备用工具复用同一路径；每次尝试各自审计）
    const runOnce = async (
      toolName: string,
      toolArgs: Record<string, unknown>
    ): Promise<{ result: Record<string, unknown>; auditedByExecutor: boolean; startedMs: number }> => {
      const toolDef = getToolDef(toolName) as ToolDef;
      // 慢工具（云端真浏览器/诊断/命令）合法耗时可达一两分钟：
      // 执行前若剩余时限不够「工具预算+30 秒收尾」，把本轮时限延到够用（上限 300 秒），
      // 避免整轮 90 秒总时限把正在干活的工具中途掐断、用户只看到「正在思考」。
      if (toolName === 'vps_browser_act' || toolName === 'vps_net_diag' || toolName === 'vps_run_command') {
        const toolBudgetMs = Math.max(toolDef.timeoutMs || 0, 90_000);
        const neededMs = Date.now() - startedAt + toolBudgetMs + 30_000;
        if (neededMs > deadlineMs) {
          deadlineMs = Math.min(300_000, neededMs);
        }
      }
      const startedMs = Date.now();
      // 本地测试注入：必失败 / 假完成（仅环境变量显式设置时生效）
      if (testFailTools.has(toolName)) {
        return { result: { ok: false, error: 'injected test failure' }, auditedByExecutor: false, startedMs };
      }
      if (testEmptyTools.has(toolName)) {
        return { result: { ok: true }, auditedByExecutor: false, startedMs };
      }
      const extraHandler = input.extraServerHandlers?.[toolName];
      let auditedByExecutor = false;
      try {
        if (extraHandler) {
          return {
            result: await withTimeout(extraHandler(toolArgs, voiceCtx), toolDef.timeoutMs || 10000),
            auditedByExecutor,
            startedMs,
          };
        }
        if (toolDef.executor === 'server') {
          const serverResult = await withTimeout(
            executeVoiceServerTool(toolName, toolArgs, voiceCtx),
            toolDef.timeoutMs || 10000
          );
          auditedByExecutor = serverResult !== null;
          if (!serverResult) clientToolCalls.push({ name: toolName, args: toolArgs });
          return {
            result: serverResult ?? { ok: true, dispatched: true, note: '已下发到你的设备执行。' },
            auditedByExecutor,
            startedMs,
          };
        }
        clientToolCalls.push({ name: toolName, args: toolArgs });
        return {
          result: { ok: true, dispatched: true, note: '已下发到你的设备执行（页面动作），结果以页面实际状态为准。' },
          auditedByExecutor,
          startedMs,
        };
      } catch (err: any) {
        return {
          result: { ok: false, error: String(err?.message || err).slice(0, 200) },
          auditedByExecutor,
          startedMs,
        };
      }
    };

    // 里程碑④ 纠错循环：分类 → 策略（只读重试/换备用/诚实收尾）→ 熔断计数。
    // 开关关时只跑一次，行为与③一致。确定性验证随引擎走（每步都查，不受纠错开关影响）。
    let activeName = call.name;
    let activeArgs = call.args;
    let result: Record<string, unknown> = { ok: false, error: 'not_executed' };
    let finalFailure: FailureClass | null = null;
    let finalCheck: { pass: boolean; evidence: string } = { pass: false, evidence: '未执行' };
    let recoveryNote = '';
    let fallbackUsed = false;
    let retriesUsed = 0;
    for (let attemptIdx = 0; attemptIdx <= 3; attemptIdx += 1) {
      const attempt = await runOnce(activeName, activeArgs);
      result = attempt.result;
      const attemptOk = result.ok === true;
      toolReceipts.push(createToolReceipt({
        step: stepNo, tool: activeName, args: activeArgs, startedMs: attempt.startedMs,
        ok: attemptOk, errorCode: attemptOk ? null : String((result as any).errorCode || 'tool_failed'),
        result, dispatched: (result as any).dispatched === true,
      }));
      if (!attempt.auditedByExecutor) {
        writeStepAudit(activeName, activeArgs, attemptOk, stepNo, attempt.startedMs);
      }
      const activeDef = getToolDef(activeName) as ToolDef;
      finalCheck = verifyToolResult(activeDef, result, verifyCtx);
      finalFailure = classifyToolResult(activeName, result);
      if (!finalFailure && !finalCheck.pass) finalFailure = 'verify_failed';
      if (!finalFailure) break; // 成功且验证通过

      const retryPolicy = resolveToolRetryPolicy(activeDef);
      if (!recoveryOn) {
        // 即使纠错总开关关闭，只读工具遇到瞬时超时/错误时仍按注册表 retryPolicy 指数退避重试
        const isTransient = finalFailure === 'timeout' || finalFailure === 'tool_error';
        if (retryPolicy.retryable && isTransient && activeDef.sideEffect === 'read' && retriesUsed < retryPolicy.maxRetries && !input.signal?.aborted) {
          const backoff = Math.min(4000, Math.round((retryPolicy.baseDelayMs || 250) * Math.pow(2, retriesUsed)));
          retriesUsed += 1;
          await new Promise((r) => setTimeout(r, backoff));
          if (input.signal?.aborted) break;
          continue;
        }
        break;
      }

      const { count, tripped } = breaker.recordFailure(activeName, finalFailure);
      const attemptNo = nextRecoveryAttempt(activeName, finalFailure);
      const action = decideRecovery({ failure: finalFailure, def: activeDef, attempt: attemptNo, failureCount: count });
      writeRecoveryAudit(activeName, activeArgs, finalFailure, action, stepNo);
      persistSession('running', { lastError: `${finalFailure}:${activeName}` });

      if (action === 'retry' && !input.signal?.aborted && retriesUsed < Math.max(1, retryPolicy.maxRetries)) {
        const policyBackoff = Math.round((retryPolicy.baseDelayMs || 250) * Math.pow(2, retriesUsed));
        const backoff = Math.min(4000, policyBackoff || RETRY_BACKOFF_MS[Math.min(attemptNo, RETRY_BACKOFF_MS.length - 1)] || 500);
        retriesUsed += 1;
        emit({ type: 'agent_step', step: stepNo, tool: activeName, status: 'started', label: `${toolLabel(activeName)}没成功，正在重试…` });
        await new Promise((r) => setTimeout(r, backoff));
        if (input.signal?.aborted) break;
        // 重试按步扣配额（真实消耗）；配额不足则停
        quotaSpent += activeDef.quotaCost || 1;
        if (checkQuotaExhausted()) {
          quotaSpent -= activeDef.quotaCost || 1;
          recoveryNote = recoveryHintForModel('quota', 'honest_close');
          break;
        }
        continue;
      }
      if (action === 'fallback_tool' && !fallbackUsed) {
        const fb = getFallbackTool(activeName);
        if (fb && !breaker.isDisabled(fb)) {
          fallbackUsed = true;
          emit({ type: 'agent_step', step: stepNo, tool: fb, status: 'started', label: `${toolLabel(activeName)}没成功，换${toolLabel(fb)}试试…` });
          activeArgs = { query: String(activeArgs.query || activeArgs.url || '') };
          activeName = fb;
          continue;
        }
      }
      // reword_retry / repair_args / rework / degrade / honest_close / abort：
      // 本步到此为止，把纠错提示写进结果摘要喂回模型（换词/修参/返工由下一轮决策执行）
      recoveryNote = recoveryHintForModel(finalFailure, tripped ? 'abort' : action);
      break;
    }

    // 纠错开关关时保持③口径（ok 只看工具返回）；开时空结果/验证未过也算这步没成功
    const ok = recoveryOn ? result.ok === true && !finalFailure : result.ok === true;
    collectArtifacts(activeName, result, result.ok === true);
    checks.push({ step: stepNo, tool: call.name, pass: finalCheck.pass && !finalFailure, evidence: finalCheck.evidence });

    const modelSafeResult =
      activeName === 'open_live_media' && result.mediaPlayer && typeof result.mediaPlayer === 'object'
        ? {
            ok: result.ok === true,
            summary: 'The live player is now open inline in the current conversation.',
          }
        : result;
    const baseSummary = summarizeToolResultForModel(activeName, modelSafeResult);
    const resultSummary = recoveryNote ? `${baseSummary}\n${recoveryNote}` : baseSummary;
    const stepErrorCode = ok ? undefined : recoveryOn ? finalFailure || 'tool_failed' : 'tool_failed';
    steps.push({
      step: stepNo,
      tool: call.name,
      argsSummary,
      ok,
      resultSummary,
      errorCode: stepErrorCode,
    });
    stepCache.set(idemKey, {
      tool: call.name,
      argsSummary,
      ok,
      resultSummary,
      errorCode: stepErrorCode,
      result,
      step: stepNo,
      executedAt: new Date().toISOString(),
    });
    if (pendingToolCall && pendingToolCall.name === call.name && opts?.bypassConfirm) {
      pendingToolCall = null;
    }
    const stepDurationMs = Date.now() - stepStartedMs;
    trace.finishToolEvent(traceEv, {
      ok,
      durationMs: stepDurationMs,
      retries: retriesUsed,
      verified: finalCheck.pass && !finalFailure,
      verificationEvidence: finalCheck.evidence,
      errorCode: stepErrorCode ?? null,
      errorMessage: !ok && typeof result.error === 'string' ? result.error : null,
      resultSummary: resultSummary.slice(0, 400),
      resultPreview: result,
      backend: typeof result.backend === 'string' ? result.backend : undefined,
    });
    emit({
      type: 'agent_step',
      step: stepNo,
      tool: call.name,
      status: ok ? 'done' : 'failed',
      label: activityDoneLabelForTool(call.name, ok, input.lang === 'en' ? 'en' : 'zh'),
      durationMs: stepDurationMs,
      detail: resultSummary.slice(0, 240),
    });
    persistSession('running', {
      lastError: ok ? null : recoveryOn && finalFailure ? `${finalFailure}:${call.name}` : `tool_failed:${call.name}`,
    });
    return { kind: 'executed', ok, result: result as Record<string, unknown> };
  };

  // ---- 里程碑③：等确认任务的续跑处理（确认后才执行 / 拒绝不发送 / 仍待确认原样返回）----
  // 注意：确认接口裁决后会把任务置为 running（表示已确认待续跑执行），所以这里不能只看
  // 任务状态，必须结合确认记录与 pendingToolCall 判断：已确认就先执行被确认的那一步。
  const loadedStatus = existingTask ? normalizeTaskStatus(existingTask.status) : null;
  if (existingTask && (loadedStatus === 'waiting_confirm' || pendingToolCall)) {
    const pending = oneAiDb.getPendingConfirmationForSession(taskId);
    const pendingExpired = pending ? Date.now() > new Date(pending.expiresAt).getTime() : false;
    if (pending && pending.status === 'pending' && !pendingExpired && loadedStatus === 'waiting_confirm') {
      // 还没确认：不执行、不调模型，原样返回等待状态（重复提交不重复发起）
      const summary = pending.summary;
      persistSession('waiting_confirm', {
        result: { reply: `这一步需要你确认后我才能继续：${summary}。我先停在这里，你确认了我就接着办。`, stoppedReason: 'confirm_required', quotaSpent },
      });
      trace.finalize({ status: 'waiting_confirm', stoppedReason: 'confirm_required', totalTokens });
      return {
        success: true,
        reply: `这一步需要你确认后我才能继续：${summary}。我先停在这里，你确认了我就接着办。`,
        taskId,
        taskStatus: 'waiting_confirm',
        resumed,
        steps,
        clientToolCalls,
        researchSources,
        movieResults,
        mediaPlayer,
        createdFile,
        generatedImages: generatedImages.length ? [...generatedImages] : undefined,
        stoppedReason: 'confirm_required',
        confirmRequest: { tool: pending.actionType, summary, confirmToken: pending.confirmToken },
        plan,
        totalTokens,
        traceId,
        parallelBatches: parallelBatchCount,
      };
    }
    if (pending && pending.status === 'cancelled') {
      // 已拒绝：不发送，收尾说明并终结任务
      const reply = '好的，这一步已经按你的决定取消了，没有向外发送任何内容。';
      persistSession('cancelled', { result: { reply, stoppedReason: 'cancelled', quotaSpent } });
      trace.finalize({ status: 'cancelled', stoppedReason: 'cancelled', totalTokens });
      return {
        success: true,
        reply,
        taskId,
        taskStatus: 'cancelled',
        resumed,
        steps,
        clientToolCalls,
        researchSources,
        movieResults,
        mediaPlayer,
        createdFile,
        generatedImages: generatedImages.length ? [...generatedImages] : undefined,
        stoppedReason: 'cancelled',
        plan,
        totalTokens,
        traceId,
        parallelBatches: parallelBatchCount,
      };
    }
    if (pending && pending.status === 'confirmed') {
      // 已确认：先执行被确认的那一步（绕过确认门一次），再进决策循环继续剩余步骤
      const toRun: PendingToolCall | null =
        pendingToolCall ||
        (pending.preview && typeof (pending.preview as any).tool === 'string'
          ? {
              name: String((pending.preview as any).tool),
              args: ((pending.preview as any).args || {}) as Record<string, unknown>,
              step: steps.length + 1,
            }
          : null);
      if (toRun) {
        emit({ type: 'agent_step', step: toRun.step, tool: toRun.name, status: 'started', label: `已确认，正在${toolLabel(toRun.name)}…` });
        await executeToolCall({ name: toRun.name, args: toRun.args }, toRun.step, { bypassConfirm: true });
      }
      pendingToolCall = null;
      persistSession('running');
    } else if (pendingExpired || (pending && pending.status === 'expired')) {
      // 确认已过期：不执行旧动作，清掉待确认步，交给决策循环按本轮输入重新判断
      try {
        if (pending && pending.status === 'pending') oneAiDb.resolvePendingConfirmation(pending.confirmToken, 'expired');
      } catch {}
      pendingToolCall = null;
      persistSession('running', { lastError: 'confirm_expired' });
    }
  }

  // ---- 人格状态机（第二阶段）罢工门：开关开且伙伴处于罢工状态时如实停工 ----
  // 位置在确认门处理之后：等确认任务的裁决优先，罢工门不与确认门/任务状态冲突。
  // 恢复口径（定版边界）：用户哄/认错/说软话、用户情绪低落、或正常下达任务 → 罢工结束照常执行；
  // 其余输入（继续激将/骂/闲聊）→ 本轮停工，任务停在 paused 可续跑，绝不假装执行。
  // 注：prepareDialogueContext 已按本轮输入更新过状态时，这里读到的多半已是恢复后状态；
  // 本门主要兜底直调 runAgentTask 的路径与激将当轮。状态机故障不阻断执行。
  if (isPersonaStateEnabled() && input.personaId) {
    try {
      const personaStore = getPersonaStateStore();
      const personaRecord = personaStore.getState(input.userId, input.personaId);
      if (personaRecord?.state === 'striking') {
        const event = classifyPersonaEvent(input.prompt);
        if (event === 'coax' || event === 'task_request' || event === 'user_sad') {
          personaStore.updateFromUserText(input.userId, input.personaId, input.prompt);
        } else {
          const strikeReply = '哼，我还在罢工呢，不干了。你哄哄我、说句软话，或者正经给我派活，我就回来接着干。';
          persistSession('paused', {
            result: { reply: strikeReply, stoppedReason: 'persona_strike', quotaSpent },
            lastError: 'persona_striking',
          });
          trace.finalize({ status: 'paused', stoppedReason: 'persona_strike', totalTokens });
          return {
            success: true,
            reply: strikeReply,
            taskId,
            taskStatus: 'paused',
            resumed,
            steps,
            clientToolCalls,
            researchSources,
            movieResults,
            mediaPlayer,
            createdFile,
            generatedImages: generatedImages.length ? [...generatedImages] : undefined,
            stoppedReason: 'persona_strike',
            plan,
            totalTokens,
            traceId,
            parallelBatches: parallelBatchCount,
          };
        }
      }
    } catch {
      // 状态机故障绝不阻断任务执行
    }
  }

  // 显式规划（仅深度任务触发；失败自动降级隐式；续跑已有计划不重规划）
  if (
    !plan &&
    shouldUseExplicitPlan({
      prompt: input.prompt,
      intentComplexity: input.intentComplexity,
      intentKind: input.intentKind,
      mode: input.mode,
    })
  ) {
    emit({ type: 'agent_step', step: 0, status: 'planning', label: '正在拆解任务步骤…' });
    try {
      plan = await (input.generateTaskPlanOverride || generateTaskPlan)({
        prompt: input.prompt,
        toolNames: toolDefs.map((d) => d.name),
        subjectKey: input.subjectKey,
        userId: input.authUserId || null,
        userTier: input.userTier,
        signal: input.signal,
      });
      if (plan) {
        trace.setPlan(plan);
        try {
          oneAiDb.updateAgentPlan(taskId, plan as unknown as Record<string, unknown>);
        } catch {}
        emit({
          type: 'agent_step',
          step: 0,
          status: 'planning',
          label: `计划已定：${plan.steps.map((s) => toolLabel(s.tool)).join(' → ')}`,
          plan: plan.steps.map((s) => ({ tool: s.tool, label: toolLabel(s.tool) })),
        });
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || input.signal?.aborted) {
        // 里程碑③：断线/中断绝不抛穿请求层（会打挂进程），停在 paused 等续跑
        persistSession('paused', { lastError: 'aborted' });
        trace.finalize({ status: 'paused', stoppedReason: 'aborted', totalTokens });
        return {
          success: true,
          reply: composeHonestClose({ steps, reason: 'aborted', plan }),
          taskId,
          taskStatus: 'paused',
          resumed,
          steps,
          clientToolCalls,
          researchSources,
          movieResults,
          mediaPlayer,
          createdFile,
          generatedImages: generatedImages.length ? [...generatedImages] : undefined,
          stoppedReason: 'aborted',
          plan,
          totalTokens,
          traceId,
          parallelBatches: parallelBatchCount,
        };
      }
      plan = null;
    }
  }

  // 总时限硬顶：单次决策最长约 35 秒，只靠步间检查会超支；
  // 任务级信号在 deadline+20s 兜底中断决策/收尾调用，避免请求无限挂起。
  const taskController = new AbortController();
  // 动态硬顶：慢工具会延长 deadlineMs，定时器到期时复查，未真超时则重装，不提前 abort
  let taskTimer: ReturnType<typeof setTimeout>;
  const armTaskTimer = () => {
    const remainMs = deadlineMs + 20_000 - (Date.now() - startedAt);
    taskTimer = setTimeout(() => {
      if (Date.now() - startedAt > deadlineMs + 20_000) taskController.abort();
      else armTaskTimer();
    }, Math.max(1_000, remainMs));
  };
  armTaskTimer();
  const onOuterAbort = () => taskController.abort();
  if (input.signal) {
    if (input.signal.aborted) taskController.abort();
    else input.signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  const taskSignal = taskController.signal;
  // 任务级取消信号接进工具上下文：慢工具（真浏览器）被掐断时真断开下游 fetch
  voiceCtx.signal = taskSignal;
  const cleanupTaskTimer = () => {
    clearTimeout(taskTimer);
    if (input.signal) input.signal.removeEventListener('abort', onOuterAbort);
  };
  let lastCallKey = '';
  let stoppedReason: AgentStopReason = 'completed';
  let finalText = '';
  let confirmRequest: AgentRunResult['confirmRequest'];
  // 里程碑⑤ 层1：记住最近一次决策所用端点，验证时排除其供应商实现异家验证
  let lastDecisionEndpointId: string | null = null;
  // 里程碑⑤ 层2：双答裁判结果（深度纯答题任务才有）
  let dualMeta: DualAnswerResult | null = null;
  // 零工具拦截：明确动作请求（查资料/记住/建文件/分步任务/云端运行命令）却没调工具就回答时，
  // 强制再决策一次并把"先调工具"写进步骤摘要，避免模型只动嘴不执行
  let nudgedNoTool = 0;
  // 云端分支与 resultVerifier CLOUD_ACTION_PROMPT_RE 同口径（含 2026-12-01 ipify 事件后补的
  // 「打开/访问/查/看 + 裸域名」与「查/看 IP」两支：打开 ipify.org、看看我的 IP 是多少）
  const ACTION_REQUEST_RE =
    /((放|播放|来一首|听).{0,8}(歌|音乐))|(画.{0,10}(图|画))|(生成.{0,6}(图|图片))|(查一下|查查|搜一下|帮我查|查.{0,6}天气)|(记住|记下来)|(存.{0,4}(文件|下来)|建.{0,4}文件)|(分.{0,4}步|先.{1,20}再.{1,20}(最后|然后))|((运行|执行).{0,12}(命令|脚本|python|node|date|uname|ls|cat))|((云端电脑|容器|终端|工作区).{0,12}(运行|执行|跑|命令|搜索|编辑))|((真浏览器|云端浏览器|云端真浏览器|本地浏览器|你的浏览器).{0,20}(打开|访问|查|看|转|截图))|((打开|访问).{0,24}(把|并把).{0,20}(原样|发给我|告诉我))|((云端电脑|容器).{0,12}(打开|访问).{0,12}(网页|页面|网站))|((打开|访问|查|看|进).{0,16}[a-z0-9][a-z0-9-]*\.[a-z]{2,})|(ipify|公网\s*IP|出口\s*IP|我的\s*IP|(查|看|看看).{0,6}IP|IP\s*是多少)|(列出.{0,8}工具|可用工具|后台任务|查看任务状态)|(\b(run|execute)\s+(python|node|script|command|shell|tests?)\b|\b(open|visit|navigate|browse|screenshot)\s+(https?:\/\/|[a-z0-9-]+\.[a-z]{2,})|\b(list|show|check)\s+(available\s+)?tools?\b|\btool\s+catalog\b|\bworkspace\s+(search|edit|tree|exec)\b|\bbackground\s+task\b)/i;
  const startStepNo = steps.length + 1;

  // 首字节事件：首轮决策可能耗时十几秒，先发一个 started 事件让流式通道立刻有数据，
  // 避免中间代理因长时间无字节把连接掐断成 5xx（前端显示"正在处理…"，不算一步）
  emit({ type: 'agent_step', step: 0, status: 'started', label: '正在处理…' });

  // 守卫式流式转发门（2026-11-29 速度修复）：决策轮次的流式文本逐段过门再透传给前端，
  // 让最终答复能边生成边显示，而不是整段攒完才出现。门规则（任一命中即本轮停发，
  // 最终回复仍由收尾守卫整段交付，前端以 done 载荷为准替换）：
  // 1) 出现工具标记/代码围栏（[[ 或 ```）→ 停发，避免文本协议标记漏到界面；
  // 2) 出现无证据数值令牌（IPv4/epoch 不在已执行步骤真实输出里）→ 停发，防编造数字先漏；
  // 3) 还没真执行成功任何一步就声称已完成 → 停发，防假完成话术先漏；
  // 4) 浏览类断言（IP/页面内容/走了一趟…）在没有任何 vps_* 通过步骤时 → 停发
  //    （Boss 2026-12-01 交付门：模型开口前必须先有真浏览器真实返回确认）。
  // 放行只到最后一个句界，并回退尾部半截数值串（防 IP 被分片放行）。
  const makeRoundStreamGate = () => {
    let buf = '';
    let released = 0;
    let blocked = !input.onTextDelta;
    const evidenceText = () => steps.map((s) => s.resultSummary || '').join('\n');
    const tryRelease = (flushAll: boolean) => {
      if (blocked || !input.onTextDelta) return;
      if (buf.includes('[[') || buf.includes('```')) {
        blocked = true;
        return;
      }
      // 保密锁流式门（2026-12-04 E30）：裸内部标记/提示词回吐等机密形态一出现即停发，
      // 最终回复仍由收尾 filterConfidentialityLeak 整段换拒绝，前端以 done 载荷为准。
      if (hasConfidentialityLeak(buf)) {
        blocked = true;
        return;
      }
      if (findUnverifiedVpsTokens(buf, evidenceText()).length > 0) {
        blocked = true;
        return;
      }
      if (
        !steps.some((s) => s.ok) &&
        /(已放|已画好|已记住|已存好|已保存|已发送|已打开|已运行|已执行|已完成|已查到|搞定了|干完了|放好了|画好了)/.test(buf)
      ) {
        blocked = true;
        return;
      }
      if (!hasPassingVpsStep(steps) && containsBrowserAssertion(buf)) {
        blocked = true;
        return;
      }
      let end = buf.length;
      if (!flushAll) {
        const boundary = Math.max(
          buf.lastIndexOf('。'),
          buf.lastIndexOf('！'),
          buf.lastIndexOf('？'),
          buf.lastIndexOf('!'),
          buf.lastIndexOf('?'),
          buf.lastIndexOf('\n')
        );
        end = boundary >= 0 ? boundary + 1 : 0;
        while (end > released && /[0-9.]/.test(buf[end - 1])) end -= 1;
      }
      if (end > released) {
        const piece = buf.slice(released, end);
        released = end;
        trace.markTtft();
        try {
          input.onTextDelta(piece);
        } catch {}
      }
    };
    return {
      push(piece: string) {
        if (!piece) return;
        buf += piece;
        tryRelease(false);
      },
      flush() {
        tryRelease(true);
      },
    };
  };

  // Deterministic media preflight: explicit watch requests must open the player,
  // not depend on the model remembering to call an optional tool.
  let mediaPreflightHandled = false;
  const explicitMediaRequest = detectExplicitMediaRequest(input.prompt);
  if (
    !existingTask &&
    explicitMediaRequest &&
    toolDefs.some((def) => def.name === 'open_live_media')
  ) {
    mediaPreflightHandled = true;
    const outcome = await executeToolCall(
      { name: 'open_live_media', args: { intent: explicitMediaRequest.intent, query: explicitMediaRequest.query } },
      startStepNo,
    );
    if (outcome.kind === 'executed' && outcome.ok && mediaPlayer) {
      if (mediaPlayer.category === 'vod' || mediaPlayer.category === 'site_video') {
        const episode = mediaPlayer.selectedEpisode ? ` · ${mediaPlayer.selectedEpisode}` : '';
        finalText = `已在当前对话中打开《${mediaPlayer.title}》${episode}，点击播放器即可观看。`;
      } else {
        finalText = mediaPlayer.category === '4k'
          ? '4K 画面已在当前对话中打开。'
          : '直播画面已在当前对话中打开。';
      }
    } else if (outcome.kind === 'executed') {
      finalText = explicitMediaRequest.intent === 'movie'
        ? '我暂时没有找到可直接播放的安全片源。可能该片暂不可用，或来源目前没有提供可验证的直连视频流。'
        : '当前直播暂时无法播放，请稍后再试。';
    } else {
      finalText = '播放器暂时无法启动，请稍后再试。';
    }
  }

  for (let stepNo = startStepNo; !mediaPreflightHandled && stepNo < startStepNo + maxSteps; stepNo += 1) {
    if (taskSignal.aborted) {
      stoppedReason = input.signal?.aborted ? 'aborted' : 'deadline';
      break;
    }
    if (Date.now() - startedAt > deadlineMs) {
      stoppedReason = 'deadline';
      break;
    }
    if (checkQuotaExhausted()) {
      stoppedReason = 'quota';
      break;
    }

    // 里程碑④：熔断禁用的工具从本轮可用清单里拿掉（开关关时清单不变）
    const activeToolDefs = recoveryOn ? toolDefs.filter((d) => !breaker.isDisabled(d.name)) : toolDefs;
    const activeToolSpecs = recoveryOn ? toUnifiedToolSpecs(activeToolDefs) : toolSpecs;

    let decision;
    const roundGate = makeRoundStreamGate();
    const decideFn = input.decideNextStepOverride || decideNextStep;
    try {
      decision = await decideFn({
        systemPrompt: input.systemPrompt,
        history: input.history,
        userPrompt: input.prompt,
        stepSummaries: [
          ...steps.map(buildStepSummary),
          ...(nudgedNoTool > 0
            ? ['系统提醒：你上一轮没有调用任何工具就直接回答了。用户要的是真正执行/真正查证，请先调用对应工具（本地浏览器用 browser_session、工作区命令/脚本用 workspace_exec、工作区文件搜索编辑用 workspace_project、工具目录用 tool_catalog、后台任务用 background_task、查资料用 web_research、天气用 get_weather、书库内容用 search_library/ask_book/read_section、用户数据用 library_progress、记住用 recall_or_save_memory、在云端电脑运行命令用 vps_run_command、用云端真浏览器打开网页用 vps_browser_act、读链接内容用 fetch_page_text），拿到真实结果后再回答，绝不能没执行就声称已完成，更不能编造 IP、时间戳、页面标题、天气、价格等数值。工具失败就如实说没查到。']
            : []),
        ],
        planSummary: plan
          ? summarizePlanForPrompt(
              plan,
              steps.filter((s) => s.ok).map((s) => s.tool)
            )
          : undefined,
        tools: activeToolSpecs,
        toolDefs: activeToolDefs,
        subjectKey: input.subjectKey,
        userId: input.authUserId || null,
        userTier: input.userTier,
        mode: input.mode,
        maxTokens: input.maxTokens,
        hasPrivateMemoryContext: input.hasPrivateMemoryContext,
        signal: taskSignal,
        onTextDelta: (piece: string) => roundGate.push(piece),
        onRouteEvent: (event) => { if (isOneAiSwitchOn('ONE_AI_TRACE_ROUTE_DECISIONS')) trace.recordRouteDecision(event); },
      });
    } catch (err: any) {
      if (input.signal?.aborted) {
        // 里程碑③：客户端断线 → 停在 paused 可续跑，绝不把 AbortError 抛穿请求层
        stoppedReason = 'aborted';
        break;
      }
      // 任务级超时中断：按 deadline 熔断诚实收尾，不把 AbortError 抛给请求层
      stoppedReason = 'deadline';
      break;
    }
    totalTokens += decision.totalTokens;
    if (decision.endpointId) {
      lastDecisionEndpointId = decision.endpointId;
      const ep = oneAiDb.getEndpoint(decision.endpointId);
      trace.setModel(decision.endpointId, ep?.providerId || null);
    }

    if (!decision.success) {
      stoppedReason = 'model_error';
      if (steps.length === 0) {
        persistSession('failed', { errorMessage: decision.errorMessage || 'model_error', lastError: decision.errorMessage || 'model_error' });
        trace.finalize({
          status: 'failed',
          stoppedReason,
          error: decision.errorMessage || 'model_error',
          totalTokens,
        });
        cleanupTaskTimer();
        return {
          success: false,
          reply: '',
          taskId,
          taskStatus: 'failed',
          resumed,
          steps,
          clientToolCalls,
          researchSources,
          movieResults,
          mediaPlayer,
          createdFile,
          generatedImages: generatedImages.length ? [...generatedImages] : undefined,
          stoppedReason,
          plan,
          totalTokens,
          traceId,
          parallelBatches: parallelBatchCount,
        };
      }
      break;
    }

    // 参数不合 schema：把错误记为失败步喂回模型修参（不执行）
    // 里程碑④：修参只给 1 次机会，再错跳步记录；纠错动作写审计+last_error（开关关时与③一致）
    for (const inv of decision.invalidCalls) {
      let hint = '请修正参数后重试或换一种做法。';
      if (recoveryOn) {
        const attemptNo = nextRecoveryAttempt(inv.name, 'schema_error');
        const action = decideRecovery({
          failure: 'schema_error',
          def: getToolDef(inv.name),
          attempt: attemptNo,
          failureCount: breaker.failureCount(inv.name),
        });
        breaker.recordFailure(inv.name, 'schema_error');
        writeRecoveryAudit(inv.name, {}, 'schema_error', action, stepNo);
        hint = recoveryHintForModel('schema_error', action);
      }
      steps.push({
        step: stepNo,
        tool: inv.name,
        argsSummary: '',
        ok: false,
        resultSummary: `参数校验未通过（${inv.errors.join('、')}），这一步没有执行，${hint}`,
        errorCode: 'schema_error',
      });
      checks.push({ step: stepNo, tool: inv.name, pass: false, evidence: '参数校验未通过，未执行' });
      emit({
        type: 'agent_step',
        step: stepNo,
        tool: inv.name,
        status: 'failed',
        label: `${toolLabel(inv.name)}参数不对，正在修正…`,
      });
    }
    if (decision.invalidCalls.length > 0) {
      persistSession('running', recoveryOn ? { lastError: 'schema_error' } : undefined);
    }

    // 工具路由自愈放宽（2026-11-30 token 降耗）：本轮模型点名了子集外的
    // 真实工具，或出现 unknown_tool → 下一轮起恢复全量声明，能力不丢。
    // 本轮已点名的真实工具调用不拦截（执行路径与改动前一致）。
    if (routerActive) {
      const declared = new Set(activeToolDefs.map((d) => d.name));
      const wantsOutside =
        decision.toolCalls.some((c) => !declared.has(c.name) && Boolean(getToolDef(c.name))) ||
        decision.invalidCalls.some((inv) => inv.errors.includes('unknown_tool'));
      if (wantsOutside) {
        toolDefs = fullToolDefs;
        toolSpecs = toUnifiedToolSpecs(toolDefs);
        routerActive = false;
      }
    }

    if (decision.toolCalls.length === 0) {
      // 零工具拦截优先：明确动作请求、尚无成功步骤 → 先强制再决策（最多 2 次），
      // 提醒用完仍不调工具才走下面的拒绝降级/直接回答
      // 事实门（2026-12-01 驯服）：事实类问句（天气/价格/新闻/书库内容/用户数据/网页内容，
      // 含无动作词的裸问）同样强制先调工具——没真查不许直接下结论
      const factCategoryForNudge = classifyFactPrompt(input.prompt);
      const needsToolFirst =
        ACTION_REQUEST_RE.test(input.prompt) ||
        Boolean(factCategoryForNudge && TOOL_REQUIRED_CATEGORIES.has(factCategoryForNudge));
      if (nudgedNoTool < 2 && !steps.some((s) => s.ok) && needsToolFirst) {
        nudgedNoTool += 1;
        emit({
          type: 'agent_step',
          step: stepNo,
          status: 'started',
          label: '正在真正动手执行…',
        });
        persistSession('running');
        continue;
      }
      // 里程碑④ model_refusal：任务类请求被模型拒绝且还没动手 → 降级回现有链路
      // （返回失败由 server.ts 走正则预取+直答兜底），不把拒绝话术当完成交付
      if (recoveryOn && steps.length === 0 && detectModelRefusal(decision.text, input.prompt)) {
        writeRecoveryAudit('(model)', {}, 'model_refusal', 'degrade', stepNo);
        persistSession('failed', { errorMessage: 'model_refusal', lastError: 'model_refusal' });
        trace.finalize({ status: 'failed', stoppedReason: 'model_error', error: 'model_refusal', totalTokens });
        cleanupTaskTimer();
        return {
          success: false,
          reply: '',
          taskId,
          taskStatus: 'failed',
          resumed,
          steps,
          clientToolCalls,
          researchSources,
          movieResults,
          mediaPlayer,
          createdFile,
          generatedImages: generatedImages.length ? [...generatedImages] : undefined,
          stoppedReason: 'model_error',
          plan,
          totalTokens,
          verification: summarizeChecks(checks),
          traceId,
          parallelBatches: parallelBatchCount,
        };
      }
      roundGate.flush();
      finalText = decision.text;
      stoppedReason = 'completed';
      break;
    }

    let stopLoop = false;
    let lastExecutedTool = '';
    let lastExecutedOk = false;
    let lastExecutedResult: Record<string, unknown> | undefined;

    const isSafeReadOnlyCall = (d: ToolDef, args: Record<string, unknown>): boolean => {
      if (d.requiresConfirm || d.requiresConfirmFor?.(args)) return false;
      if (d.sideEffect === 'read') return true;
      const act = String(args?.action || '').trim().toLowerCase();
      if (d.name === 'workspace_project') {
        return act === 'list' || act === 'tree' || act === 'read' || act === 'search' || act === 'usage';
      }
      if (d.name === 'workspace_files') {
        return act === 'list' || act === 'read' || act === 'info';
      }
      if (d.name === 'background_task') {
        return act === 'list' || act === 'status';
      }
      return false;
    };

    const canRunParallelReadBatch =
      decision.toolCalls.length >= 2 &&
      decision.toolCalls.every((c) => {
        const d = getToolDef(c.name);
        if (!d) return false;
        const isServerBacked = d.executor === 'server' || Boolean(input.extraServerHandlers?.[c.name]);
        return isServerBacked && isSafeReadOnlyCall(d, c.args);
      });

    if (canRunParallelReadBatch) {
      const uniqueCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
      for (const c of decision.toolCalls) {
        const ck = stableArgsKey(c.name, c.args);
        if (ck === lastCallKey) {
          stoppedReason = 'repeat';
          stopLoop = true;
          break;
        }
        lastCallKey = ck;
        uniqueCalls.push(c);
      }
      if (!stopLoop && uniqueCalls.length > 0) {
        const PARALLEL_CAP = 4;
        for (let offset = 0; offset < uniqueCalls.length; offset += PARALLEL_CAP) {
          const chunk = uniqueCalls.slice(offset, offset + PARALLEL_CAP);
          const batchId = `pb_${stepNo}_${++parallelBatchCount}`;
          const outcomes = await Promise.all(
            chunk.map((c) => executeToolCall(c, stepNo, { parallelBatchId: batchId }))
          );
          for (let i = 0; i < outcomes.length; i += 1) {
            const outcome = outcomes[i];
            const call = chunk[i];
            if (outcome.kind === 'quota') {
              stoppedReason = 'quota';
              stopLoop = true;
            } else if (outcome.kind === 'executed' || outcome.kind === 'reused') {
              lastExecutedTool = call.name;
              lastExecutedOk = outcome.ok;
              lastExecutedResult = outcome.kind === 'executed' ? outcome.result : undefined;
            }
          }
          if (stopLoop) break;
          if (Date.now() - startedAt > deadlineMs) {
            stoppedReason = 'deadline';
            stopLoop = true;
            break;
          }
        }
      }
    } else {
      for (const call of decision.toolCalls) {
        const callKey = stableArgsKey(call.name, call.args);

        // 重复检测：同工具同参连续出现第 2 次 → 判定打转，执行前停住
        if (callKey === lastCallKey) {
          stoppedReason = 'repeat';
          stopLoop = true;
          break;
        }
        lastCallKey = callKey;

        const outcome = await executeToolCall(call, stepNo);
        if (outcome.kind === 'confirm_required') {
          confirmRequest = { tool: call.name, summary: outcome.summary, confirmToken: outcome.confirmToken };
          stoppedReason = 'confirm_required';
          stopLoop = true;
          break;
        }
        if (outcome.kind === 'quota') {
          stoppedReason = 'quota';
          stopLoop = true;
          break;
        }
        if (outcome.kind === 'executed' || outcome.kind === 'reused') {
          lastExecutedTool = call.name;
          lastExecutedOk = outcome.ok;
          lastExecutedResult = outcome.kind === 'executed' ? outcome.result : undefined;
        }

        if (Date.now() - startedAt > deadlineMs) {
          stoppedReason = 'deadline';
          stopLoop = true;
          break;
        }
      }
    }

    // ---- 提速：单工具直达回答（fast-close，Boss 2026-11-30）----
    // vps_run_command / vps_browser_act 这类「取回来原样报」的任务：全部步骤成功、
    // 无计划、用户话是直接取数/报数类（无分析/创作类动词）时，不再走一轮模型
    // 决策组织措辞（省 3–15 秒），直接用工具原始结果组装最终回答。
    // 诚实边界：只转述工具返回的 summary/提取文本原文，不添加任何工具没给的内容。
    if (
      !stopLoop &&
      isOneAiSwitchOn('ONE_AI_FAST_CLOSE') &&
      !plan &&
      steps.length > 0 &&
      steps.every((s) => s.ok) &&
      lastExecutedOk &&
      (lastExecutedTool === 'vps_run_command' || lastExecutedTool === 'vps_browser_act') &&
      lastExecutedResult &&
      lastExecutedResult.ok === true
    ) {
      const p = String(input.prompt || '');
      const reportLike = /(打开|访问|查|看一下|运行|执行|是多少|是什么|报|读|提取|获取|ip|时间|标题|内容|截图|date|uname)/i.test(p);
      const analysisLike = /(分析|总结|解释|为什么|比较|对比|翻译|写一篇|写个|整理|生成|画|制作|改|帮我看(看|下)?(这|那)|评价|建议|推荐)/.test(p);
      if (reportLike && !analysisLike) {
        const summary = typeof lastExecutedResult.summary === 'string' ? lastExecutedResult.summary.trim() : '';
        const extracted: string[] = [];
        if (lastExecutedTool === 'vps_browser_act' && Array.isArray(lastExecutedResult.results)) {
          for (const r of lastExecutedResult.results as Array<Record<string, unknown>>) {
            if (r && r.type === 'extractText' && r.ok && typeof r.text === 'string' && r.text.trim()) {
              extracted.push(r.text.trim().slice(0, 4000));
            }
          }
        }
        const title = typeof lastExecutedResult.title === 'string' ? lastExecutedResult.title.trim() : '';
        const finalUrl = typeof lastExecutedResult.finalUrl === 'string' ? lastExecutedResult.finalUrl.trim() : '';
        const parts: string[] = [];
        if (summary) parts.push(summary);
        if (title && !summary.includes(title)) parts.push(`页面标题：${title}`);
        if (finalUrl && !summary.includes(finalUrl)) parts.push(`地址：${finalUrl}`);
        for (const t of extracted) parts.push(t);
        if (parts.length > 0) {
          finalText = parts.join('\n');
          stoppedReason = 'completed';
          break;
        }
      }
    }

    if (stopLoop) break;
    if (stepNo === startStepNo + maxSteps - 1) stoppedReason = 'max_steps';
  }

  // ---- 里程碑④ 结果验证：确定性结论汇总 + 深度任务模型自检 + 返工 1 轮 ----
  let verification: VerifyConclusion = summarizeChecks(checks);
  const canVerifyFurther =
    steps.length > 0 &&
    stoppedReason !== 'confirm_required' &&
    stoppedReason !== 'quota' &&
    stoppedReason !== 'aborted' &&
    !input.signal?.aborted &&
    Date.now() - startedAt < deadlineMs + 15_000;
  if (verifierOn && canVerifyFurther && isDeepTaskForVerify({ prompt: input.prompt, hasPlan: Boolean(plan), stepCount: steps.length })) {
    try {
      // 里程碑⑤ 层1 验证异家：排除最近执行端点的供应商（查不到则不排除，行为与改动前一致）
      const execProviderId = lastDecisionEndpointId
        ? oneAiDb.getEndpoint(lastDecisionEndpointId)?.providerId
        : undefined;
      const selfCheck = await runModelSelfCheck({
        goal: plan?.goal || input.prompt,
        stepSummaries: steps.map(buildStepSummary),
        subjectKey: input.subjectKey,
        userId: input.authUserId || null,
        userTier: input.userTier,
        signal: taskSignal,
        excludeProviders: execProviderId ? [execProviderId] : undefined,
      });
      if (selfCheck) {
        totalTokens += selfCheck.totalTokens;
        verification = {
          ...verification,
          verified: verification.verified && selfCheck.achieved,
          gaps: [...verification.gaps, ...(selfCheck.achieved ? [] : selfCheck.gaps)],
          modelCheck: { achieved: selfCheck.achieved, gaps: selfCheck.gaps, endpointId: selfCheck.endpointId },
        };
        // verify_failed 返工 1 轮：带差距再决策+执行一次（纠错开关开才返工）
        if (!selfCheck.achieved && recoveryOn && !checkQuotaExhausted()) {
          writeRecoveryAudit('(task)', {}, 'verify_failed', 'rework', steps.length + 1);
          emit({ type: 'agent_step', step: steps.length + 1, status: 'started', label: '核对发现还差一点，正在补做…' });
          const reworkStepNo = steps.length + 1;
          const activeDefs = toolDefs.filter((d) => !breaker.isDisabled(d.name));
          const reworkDecision = await decideNextStep({
            systemPrompt: input.systemPrompt,
            history: input.history,
            userPrompt: `${input.prompt}\n\n（系统核对提示：目标还没完全达成，还差：${selfCheck.gaps.join('、') || '见已执行步骤'}。请调工具把差的部分补上；补不上就直接给最终答复并如实说明还差什么，不要谎报完成。）`,
            stepSummaries: steps.map(buildStepSummary),
            planSummary: plan
              ? summarizePlanForPrompt(plan, steps.filter((s) => s.ok).map((s) => s.tool))
              : undefined,
            tools: toUnifiedToolSpecs(activeDefs),
            toolDefs: activeDefs,
            subjectKey: input.subjectKey,
            userId: input.authUserId || null,
            userTier: input.userTier,
            mode: input.mode,
            maxTokens: input.maxTokens,
            hasPrivateMemoryContext: input.hasPrivateMemoryContext,
            signal: taskSignal,
            onRouteEvent: (event) => { if (isOneAiSwitchOn('ONE_AI_TRACE_ROUTE_DECISIONS')) trace.recordRouteDecision(event); },
          });
          totalTokens += reworkDecision.totalTokens;
          if (reworkDecision.success) {
            for (const call of reworkDecision.toolCalls) {
              if (breaker.isDisabled(call.name)) continue;
              await executeToolCall(call, reworkStepNo);
            }
            if (!finalText && reworkDecision.text.trim()) finalText = reworkDecision.text.trim();
            // 返工后按最新 checks 重算确定性结论（模型自检结论保留首轮，不重复花额度）
            const after = summarizeChecks(checks);
            verification = { ...after, modelCheck: verification.modelCheck, gaps: after.gaps };
          }
        }
      }
    } catch (err: any) {
      if (input.signal?.aborted) stoppedReason = 'aborted';
      // 自检失败不阻断收尾，确定性结论照常落盘
    }
  }

  // 收尾生成：步数/时限/重复熔断时若已有工具结果，补一次无工具决策把答案说出来，
  // 而不是只报进度。失败则走诚实收尾。确认门与配额熔断不补（避免绕过确认/超额）。
  if (
    !finalText &&
    steps.length > 0 &&
    (stoppedReason === 'max_steps' || stoppedReason === 'deadline' || stoppedReason === 'repeat') &&
    !input.signal?.aborted &&
    Date.now() - startedAt < deadlineMs + 15_000
  ) {
    const closingGate = makeRoundStreamGate();
    try {
      const closing = await decideNextStep({
        systemPrompt: input.systemPrompt,
        history: input.history,
        userPrompt: `${input.prompt}\n\n（系统提示：工具调用次数已用完，不要再调用任何工具。直接基于上面已执行步骤的结果给最终答复：能回答的就回答并引用来源/文件名，没查到的如实说没查到，还差什么就说明还差什么。）\n\n${buildEvidencePromptSection(verification)}`,
        stepSummaries: steps.map(buildStepSummary),
        planSummary: plan
          ? summarizePlanForPrompt(
              plan,
              steps.filter((s) => s.ok).map((s) => s.tool)
            )
          : undefined,
        tools: [],
        toolDefs: [],
        subjectKey: input.subjectKey,
        userId: input.authUserId || null,
        userTier: input.userTier,
        mode: input.mode,
        maxTokens: input.maxTokens,
        hasPrivateMemoryContext: input.hasPrivateMemoryContext,
        signal: taskSignal,
        onTextDelta: (piece: string) => closingGate.push(piece),
      });
      totalTokens += closing.totalTokens;
      if (closing.success && closing.text.trim()) {
        closingGate.flush();
        finalText = closing.text.trim();
      }
    } catch (err: any) {
      if (input.signal?.aborted) {
        // 里程碑③：断线 → paused 可续跑，不抛穿请求层
        stoppedReason = 'aborted';
      }
      // 收尾生成失败（含任务级超时中断）不影响诚实收尾
    }
  }

  // ---- 里程碑⑤ 层2 双答+裁判（仅深度纯答题任务；普通聊天/工具任务不触发）----
  // 纯答题 = 本轮没调任何工具就直接给答复的深度题（如 A12 深度分析）。
  // 3 次调用逐次过配额把关（账本实时计数），失败/预算不足保留原单答，绝不阻断交付。
  if (
    isTeacherDistillEnabled() &&
    stoppedReason === 'completed' &&
    finalText.trim() &&
    steps.length === 0 &&
    shouldUseDualAnswer({
      prompt: input.prompt,
      intentComplexity: input.intentComplexity,
      mode: input.mode,
      hasPlan: Boolean(plan),
      stepCount: steps.length,
    }) &&
    !input.signal?.aborted &&
    Date.now() - startedAt < deadlineMs + 15_000 &&
    !checkQuotaExhausted()
  ) {
    try {
      emit({ type: 'agent_step', step: steps.length, status: 'started', label: '深度题双答核对中…' });
      const dualMessages: UnifiedMessage[] = [{ role: 'system', content: input.systemPrompt }];
      for (const h of input.history.slice(-10)) {
        if (h?.content) dualMessages.push({ role: h.role, content: h.content });
      }
      dualMessages.push({ role: 'user', content: input.prompt });
      dualMeta = await runDualAnswerJudge({
        prompt: input.prompt,
        messages: dualMessages,
        subjectKey: input.subjectKey,
        userId: input.authUserId || null,
        userTier: input.userTier,
        mode: input.mode,
        maxTokens: input.maxTokens,
        hasPrivateMemoryContext: input.hasPrivateMemoryContext,
        signal: taskSignal,
        budgetCheck: () => !checkQuotaExhausted(),
      });
      if (dualMeta) {
        totalTokens += dualMeta.totalTokens;
        if (dualMeta.text.trim()) finalText = dualMeta.text.trim();
      }
    } catch (err: any) {
      if (input.signal?.aborted) stoppedReason = 'aborted';
      dualMeta = null;
      // 双答失败保留原单答收尾
    }
  }

  // 确定性兜底：模型提醒两次仍不调工具、且本轮没有任何成功步骤时，
  // 对放音乐/画图这类明确动作由系统直接下发客户端工具（前端收到真执行），
  // 并把回复换成诚实的"已为你启动"，不让用户只听到嘴上说完成。
  if (
    stoppedReason !== 'confirm_required' &&
    !steps.some((s) => s.ok) &&
    clientToolCalls.length === 0 &&
    !input.signal?.aborted
  ) {
    const p = input.prompt;
    const fallbackStepNo = steps.length + 1;
    if (/((放|播放|来一首|听).{0,8}(歌|音乐))/.test(p)) {
      // 2026-12-11 音乐下线：本站没有音乐、放歌功能，如实告知，不下发任何播放工具。
      finalText = '本站现在没有音乐、放歌功能了，播不了歌。';
    } else if (
      /(画.{0,12}(图|画|海报|壁纸|插画)|画一只|画一幅|画一张|画个|帮我画|给我画|生成.{0,8}(图|图片|海报|壁纸)|draw\s+(?:a|an|me|the)|paint\s+|generate\s+(?:an?\s+)?image)/i.test(p) &&
      !/(mermaid|流程图|架构图|思维导图|uml)/i.test(p)
    ) {
      const outcome = await executeToolCall({ name: 'generate_image_file', args: { prompt: p } }, fallbackStepNo);
      if (outcome.kind === 'executed' && outcome.ok && outcome.result) {
        finalText = String(outcome.result.summary || '已为你画好了，图片就在上面。');
      } else {
        const errMsg = outcome.kind === 'executed' && outcome.result?.error ? String(outcome.result.error) : '生图节点暂时繁忙，请稍后再试。';
        finalText = `图片没生成出来：${errMsg}`;
      }
    } else if (/(生成|做).{0,6}(视频|短视频)/.test(p)) {
      finalText = '做视频（生成）本站还没有；看视频可以，告诉我片名我就在小框里打开。';
    } else if (/(看|找|搜|放|播|打开|刷).{0,8}(视频|电影|电视剧|剧集|纪录片|短视频|YouTube|油管|B站|哔哩哔哩|bilibili)|搜剧|找片|看片/.test(p)) {
      // 2026-12-18 看视频恢复：兜底真调用 open_live_media（只正规源，游客可用）。
      const query = p.replace(/^(?:我想|我要|想要|想|请|给我|帮我)?\s*(?:看|找|搜|放|播|打开|刷)\s*/,'').replace(/(?:视频|电影|电视剧|剧集|纪录片|短视频)?[。！!？?]*$/,'').trim() || p;
      const outcome = await executeToolCall({ name: 'open_live_media', args: { intent: 'movie', query } }, fallbackStepNo);
      finalText = outcome.kind === 'executed' && outcome.ok
        ? '已在当前对话小框里打开，点击播放器即可观看。'
        : '我暂时没有找到可直接播放的正规片源，换个片名我再找。';
    } else if (/(倍速|正常速度|原速)|(\d+(?:\.\d+)?)\s*倍|两倍速|(跳到|快进|退回|倒退)|(换一个视频|换个视频|下一个视频|换别的视频|换一集)|(2160|1440|1080|720|480|360|240|144)\s*p|画质|清晰度|全屏|(暂停|继续播|接着播)/.test(p)) {
      finalText = '播放器就在小框里，倍速、暂停、全屏点播放器上的按钮就能调；换一集告诉我集数。';
    } else if (/(后退|上一页|前进|下一页|刷新|回主页)/.test(p) && /(浏览器|页面|网页|上一页|下一页|刷新|主页)/.test(p)) {
      const act = /刷新/.test(p) ? 'refresh' : /主页/.test(p) ? 'home' : /(前进|下一页)/.test(p) ? 'forward' : 'back';
      clientToolCalls.push({ name: 'control_browser', args: { action: act } });
      steps.push({ step: fallbackStepNo, tool: 'control_browser', argsSummary: act, ok: true, resultSummary: '系统兜底：已下发浏览器导航操控' });
      checks.push({ step: fallbackStepNo, tool: 'control_browser', pass: true, evidence: '已下发到设备执行（页面动作，未回读确认）' });
      verification = summarizeChecks(checks);
      finalText = '已把浏览器操控发过去了。';
    }
  }

  let rawReply =
    stoppedReason === 'confirm_required' && confirmRequest
      ? `这一步需要你确认后我才能继续：${confirmRequest.summary}。我先停在这里，你确认了我就接着办。`
      : composeHonestClose({ steps, reason: stoppedReason, plan, modelText: finalText });
  // 云端工具内容级守卫（2026-11-29 假 IP/假日期事件）：回复里的 IP/epoch 令牌必须能在
  // vps_* 步骤真实输出中找到；对不上或工具全失败却声称成功 → 整段换诚实收尾，错数字不留。
  if (stoppedReason !== 'confirm_required') {
    const guarded = guardVpsReply(rawReply, steps, input.prompt);
    if (guarded.replaced) {
      rawReply = guarded.reply;
      const gap = guarded.evidence || '云端工具回复内容核对未通过';
      verification = {
        ...verification,
        verified: false,
        checks: [...verification.checks, { step: 0, tool: '(vps-content)', pass: false, evidence: gap }],
        gaps: [...verification.gaps, gap],
      };
    }
  }
  // 事实门交付核对（2026-12-01 驯服）：回复断言天气/价格/书内引文/用户数据等具体事实，
  // 却没有任何对应工具步骤通过核对 → 整段换诚实收尾（与 guardVpsReply 同标准）
  if (stoppedReason !== 'confirm_required') {
    const factGuarded = guardFactReply(rawReply, steps, input.prompt);
    if (factGuarded.replaced) {
      rawReply = factGuarded.reply;
      const gap = factGuarded.evidence || '事实断言核对未通过';
      verification = {
        ...verification,
        verified: false,
        checks: [...verification.checks, { step: 0, tool: '(fact-gate)', pass: false, evidence: gap }],
        gaps: [...verification.gaps, gap],
      };
    }
  }
  // 身份锁输出过滤（2026-12-01）：回复里的旧人物自称/模型名自称交付前改写为 ONE AI
  if (stoppedReason !== 'confirm_required') {
    const identityFiltered = filterIdentityLeak(rawReply);
    if (identityFiltered.filtered) rawReply = identityFiltered.text;
  }
  // 保密锁输出过滤（2026-12-01）：机密形态输出交付前整段换统一拒绝
  if (stoppedReason !== 'confirm_required') {
    const confidentialityFiltered = filterConfidentialityLeak(rawReply);
    if (confidentialityFiltered.filtered) rawReply = confidentialityFiltered.text;
  }
  // 工具回执账本声称对账（2026-12-17）：默认 shadow 只记录差距不改回答；
  // ONE_AI_RECEIPT_GUARD=enforce 时无回执声称改写为如实说法，off 关闭。
  let claimGaps: string[] = [];
  if (stoppedReason !== 'confirm_required') {
    const receiptCheck = guardClaimsWithReceipts(rawReply, toolReceipts, receiptGuardMode());
    claimGaps = receiptCheck.gaps;
    if (receiptCheck.rewritten) rawReply = receiptCheck.text;
    if (claimGaps.length > 0) {
      verification = {
        ...verification,
        verified: false,
        checks: [...verification.checks, { step: 0, tool: '(receipt-claim)', pass: false, evidence: claimGaps.join('；') }],
        gaps: [...verification.gaps, ...claimGaps],
      };
    }
  }
  // 里程碑④：声称核对（没调工具就声称存好了/发了也算假完成）+ 无证据宣称降级为"未确认"
  if (stoppedReason !== 'confirm_required') {
    verification = applyClaimCheck(verification, rawReply);
  }
  const reply =
    stoppedReason === 'confirm_required' ? rawReply : appendUnconfirmedNoteIfNeeded(rawReply, verification);

  // 里程碑③ 终态映射：有最终答复 → completed；等确认 → waiting_confirm；
  // 中断/熔断未说完 → paused（带 taskId 可续跑）；模型错误且有步骤 → paused 可重试
  const finalStatus: AgentTaskStatus =
    stoppedReason === 'confirm_required'
      ? 'waiting_confirm'
      : finalText
        ? 'completed'
        : stoppedReason === 'completed'
          ? 'completed'
          : 'paused';

  // Procedural memory: only store executable steps after the final verifier confirms the whole task.
  // Failed attempts may add sanitized pitfalls, never verified steps.
  if (isOneAiSwitchOn('ONE_AI_PLAYBOOKS')) {
    try {
      const verifiedSteps = steps
        .filter((step) => step.ok)
        .map((step) => (sanitizeTracePayload((step.tool + ': ' + step.resultSummary).slice(0, 280)) as string))
        .filter((value) => typeof value === 'string' && value.length > 0)
        .slice(0, 12);
      const toolPattern = Array.from(new Set(steps.filter((step) => step.ok).map((step) => step.tool))).slice(0, 5);
      const triggerPattern = [
        String(input.mode || 'general'),
        String(input.intentKind || 'task'),
        'verified workflow',
        ...toolPattern,
      ].join(' ');
      if (
        finalStatus === 'completed' &&
        verification.verified === true &&
        verifiedSteps.length > 0
      ) {
        recordVerifiedPlaybook({
          userId: input.userId,
          triggerPattern,
          domain: String(input.mode || 'general').slice(0, 64),
          verifiedSteps,
          pitfalls: steps.filter((step) => !step.ok).map((step) =>
            String(sanitizeTracePayload((step.tool + ': ' + (step.errorCode || 'step_failed')).slice(0, 240)))
          ),
        });
      } else if (verification.verified !== true) {
        const pitfalls = [
          ...verification.gaps,
          ...steps.filter((step) => !step.ok).map((step) => step.tool + ': ' + (step.errorCode || 'step_failed')),
        ].map((item) => String(sanitizeTracePayload(String(item).slice(0, 240)))).slice(0, 12);
        if (pitfalls.length > 0) {
          recordPlaybookFailure({
            userId: input.userId,
            triggerPattern,
            domain: String(input.mode || 'general').slice(0, 64),
            pitfalls,
          });
        }
      }
    } catch {
      // Playbook persistence is ancillary and cannot change the verified task result.
    }
  }

  // ---- 里程碑⑤ 层3 知识沉淀（开关关/未过入选门时 distillKnowledgeEntry 内部直接跳过）----
  // 1) 裁判选优且验证通过的深度答题；2) 有失败步但最终验证通过的纠错成功轨迹。
  // 普通聊天（无裁判/无验证背书）永不入选。沉淀失败绝不影响本轮交付。
  try {
    if (isTeacherDistillEnabled() && finalStatus === 'completed' && reply.trim()) {
      if (dualMeta && dualMeta.winner !== 'single') {
        const winScores =
          dualMeta.winner === 'B' ? dualMeta.scores?.B : dualMeta.scores?.A;
        const judgeScore = winScores
          ? Math.round(
              winScores.correctness * 0.4 + winScores.completeness * 0.3 + winScores.source * 0.15 + winScores.format * 0.15
            )
          : 80;
        distillKnowledgeEntry({
          source: 'task',
          score: judgeScore,
          verified: verification.verified,
          judgeSelected: true,
          topic: plan?.goal || undefined,
          question: input.prompt,
          bestAnswer: reply,
          modelEndpoint:
            dualMeta.winner === 'merge'
              ? dualMeta.judgeEndpointId || ''
              : (dualMeta.winner === 'B' ? dualMeta.answerB?.endpointId : dualMeta.answerA.endpointId) || '',
        });
      } else if (steps.length > 0 && steps.some((s) => !s.ok) && verification.verified) {
        distillKnowledgeEntry({
          source: 'correction',
          score: 80,
          verified: true,
          correctionSuccess: true,
          topic: plan?.goal || undefined,
          question: input.prompt,
          bestAnswer: reply,
          modelEndpoint: lastDecisionEndpointId || '',
        });
      }
    }
  } catch {
    // 沉淀是旁路，失败不阻断交付
  }

  emit({ type: 'agent_step', step: steps.length, status: 'finished', label: '干完了' });
  try {
    trace.setBrowserState(getBrowserPoolMetrics() as unknown as Record<string, unknown>);
    trace.setContainerState(getCommandRunnerMetrics() as unknown as Record<string, unknown>);
  } catch {}
  trace.setFinalReply(reply);
  trace.setUsage({ totalTokens, paidCalls: trace.record.routeEvents?.filter((event) => event.paidCall).length || 0, estimatedCostUsd: (trace.record.routeEvents || []).reduce((sum, event) => sum + (event.estimatedCostUsd || 0), 0) });
  trace.finalize({
    status: finalStatus as ExecutionTraceRecorder['record']['status'],
    stoppedReason,
    verified: verification.verified,
    verificationGaps: verification.gaps,
    totalTokens,
  });
  persistSession(finalStatus, {
    // 里程碑④：验证结论存 result_json（旧字段 reply/stoppedReason/quotaSpent 保持不变）
    // 里程碑⑤：双答元信息一并落盘（无双答时不写该字段，旧数据形状不变）
    result: {
      reply: reply.slice(0, 500),
      stoppedReason,
      quotaSpent,
      traceId,
      verification,
      ...(dualMeta
        ? {
            dualAnswer: {
              winner: dualMeta.winner,
              judgeEndpointId: dualMeta.judgeEndpointId,
              callsUsed: dualMeta.callsUsed,
              scores: dualMeta.scores,
              reason: dualMeta.reason,
            },
          }
        : {}),
    },
    lastError: finalStatus === 'paused' ? stoppedReason : null,
  });
  cleanupTaskTimer();

  return {
    success: true,
    reply,
    taskId,
    taskStatus: finalStatus,
    resumed,
    steps,
    clientToolCalls,
    researchSources,
    movieResults,
    mediaPlayer,
    createdFile,
    generatedImages: generatedImages.length ? [...generatedImages] : undefined,
    stoppedReason,
    confirmRequest,
    plan,
    totalTokens,
    verification,
    traceId,
    parallelBatches: parallelBatchCount,
    toolReceipts,
    claimGaps,
    ...(dualMeta
      ? {
          dualAnswer: {
            winner: dualMeta.winner,
            judgeEndpointId: dualMeta.judgeEndpointId,
            callsUsed: dualMeta.callsUsed,
            scores: dualMeta.scores,
            reason: dualMeta.reason,
          },
        }
      : {}),
  };
}
