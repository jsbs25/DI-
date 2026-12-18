/**
 * 伙伴 Agent 后台脱钩执行 + 主动完成汇报（2026-12-01 用户定版）
 *
 * 定位：AI 中心是能一起干活的伙伴，不是问一句答一句的机器。
 * - 后台脱钩：agent 任务不再被 HTTP 请求的生命周期绑架。请求还活着时
 *   行为与改动前一致（流式 agent_step 事件照旧透传）；客户端断开/切页/
 *   超过响应窗口后，任务继续在服务器后台跑完（taskState 持续落盘），
 *   绝不因请求 abort 被杀。只有用户主动调 cancel 接口才真停。
 * - 主动汇报：任务 completed/failed 且请求已脱钩（用户没在界面上看到
 *   内联回复）时，生成一条主动汇报消息：先落盘 ai_proactive_messages
 *   （重启不丢、按用户隔离、带 delivered_at 标记），再 wsBroadcastToUser
 *   实时推送加速，语音通道有空闲会话时口头汇报一句。请求还活着时不
 *   生成主动消息——内联回复已经交付，再发一条就是双回复（#349 铁律）。
 * - 汇报文案同样过保密锁/身份锁/事实门：没真做完不许说做完，
 *   失败如实说失败。
 *
 * 开关：ONE_AI_PARTNER_BACKGROUND（默认开；env=0 回旧同步行为，
 * 请求 signal 原样透传、断开即中断、任务停在 paused 可续跑）。
 * 与 main 已上线的 ONE_AI_PROACTIVE_REPORT（伙伴流式通道的后台+通知汇报）
 * 对齐：该总开关 =0 时本模块同样回滚，避免两套开关口径打架。
 * 本模块只包裹文字聊天与伙伴非流式两个调用点；伙伴流式通道的后台与
 * 通知汇报由 main 既有实现负责，两条汇报通道互不重复（同一请求只走
 * 一个调用点）。
 * 免费模型 only、付费恒 0 的口径不变——本模块不调任何模型。
 */
import { randomBytes } from 'node:crypto';
import {
  runAgentTask,
  sanitizeClientTaskId,
  type AgentRunInput,
  type AgentRunResult,
} from './agentExecutor.ts';
import { oneAiDb } from '../oneAi/db.ts';
import { getAgentTask, transitionAgentTask } from './taskState.ts';
import { wsBroadcastToUser } from '../messengerWs.ts';
import { filterConfidentialityLeak } from './confidentialityLock.ts';
import { filterIdentityLeak } from './identityLock.ts';
import { guardFactReply } from './factGate.ts';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';

export function isPartnerBackgroundEnabled(): boolean {
  if (process.env.ONE_AI_PARTNER_BACKGROUND === '0') return false;
  // 与 main 伙伴流式通道的后台/汇报总开关对齐：=0 时全站回滚断线即停
  return isOneAiSwitchOn('ONE_AI_PROACTIVE_REPORT');
}

/** 本进程后台任务的取消控制器（只有用户主动 cancel 接口能触发 abort） */
const partnerCancelControllers = new Map<string, AbortController>();

/** 用户主动取消：真停后台任务。返回是否命中正在跑的后台任务。 */
export function cancelPartnerTask(taskId: string): boolean {
  const id = String(taskId || '').trim();
  const controller = partnerCancelControllers.get(id);
  if (!controller) return false;
  try {
    controller.abort();
  } catch {}
  return true;
}

export function isPartnerTaskRunning(taskId: string): boolean {
  return partnerCancelControllers.has(String(taskId || '').trim());
}

/**
 * 是否该生成主动汇报（纯函数，可测）：
 * - 只有终态 completed/failed 才汇报（paused/waiting_confirm 不是「办完了」）；
 * - 请求已脱钩才汇报（还活着时内联回复已交付，汇报会造成双回复）；
 * - 用户主动取消的不汇报。
 */
export function shouldCreateProactive(params: {
  taskStatus: string;
  detached: boolean;
  cancelledByUser: boolean;
}): boolean {
  if (params.cancelledByUser) return false;
  if (!params.detached) return false;
  return params.taskStatus === 'completed' || params.taskStatus === 'failed';
}

/** 主动汇报文案（纯函数，可测）：交账式，失败如实说失败。 */
export function composeProactiveText(params: {
  kind: 'completed' | 'failed';
  reply: string;
  intentSummary?: string;
}): string {
  const reply = String(params.reply || '').trim().slice(0, 1500);
  const goal = String(params.intentSummary || '').trim().slice(0, 80);
  if (params.kind === 'completed') {
    const head = goal ? `你让我办的事，我在后台办完了（${goal}），跟你交个账：` : '你让我办的事，我在后台办完了，跟你交个账：';
    return reply ? `${head}\n${reply}` : `${head}\n已经做完了，你回来看看。`;
  }
  const head = goal ? `你让我办的事没办成（${goal}），我如实跟你说：` : '你让我办的事没办成，我如实跟你说：';
  return reply ? `${head}\n${reply}` : `${head}\n这次没跑通，你再说一声我重试。`;
}

/** 汇报文案过锁：保密锁 → 身份锁 → 事实门（与 agentExecutor 出口同标准）。 */
export function guardProactiveText(
  text: string,
  steps: Array<{ tool: string; ok?: boolean }>,
  prompt?: string
): string {
  let out = String(text || '');
  const confidentiality = filterConfidentialityLeak(out);
  if (confidentiality.filtered) out = confidentiality.text;
  const identity = filterIdentityLeak(out);
  if (identity.filtered) out = identity.text;
  const fact = guardFactReply(out, steps, prompt);
  if (fact.replaced) out = fact.reply;
  return out;
}

function deliverProactiveReport(params: {
  userId: string;
  taskId: string;
  kind: 'completed' | 'failed';
  text: string;
}): void {
  const id = `pm_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
  const saved = oneAiDb.insertProactiveMessage({
    id,
    userId: params.userId,
    taskId: params.taskId,
    kind: params.kind,
    text: params.text,
  });
  if (!saved) return;
  // 实时推送只是加速通道（通讯 WS 在线时即时呈现）；落盘才是可靠交付
  try {
    wsBroadcastToUser(params.userId, {
      type: 'one_ai_proactive',
      id,
      taskId: params.taskId,
      kind: params.kind,
      text: params.text,
    });
  } catch {}
  // 语音：有空闲语音会话时口头汇报一句（动态导入避免模块环；失败静默，
  // 完成信息仍在落盘消息里，下一轮语音上下文也会注入，见 aiLiveWs）
  try {
    const shortText = params.text.replace(/\s+/g, ' ').slice(0, 160);
    void import('../aiLiveWs.ts')
      .then((m) => {
        try {
          (m as any).pushVoiceProactiveLine?.(params.userId, shortText);
        } catch {}
      })
      .catch(() => {});
  } catch {}
}

/**
 * 后台脱钩地跑一个 agent 任务。签名与 runAgentTask 对齐，调用点只换函数名
 * 并多传 isDetached 探针；开关关时与改动前逐字一致（请求 signal 原样透传）。
 */
export async function runPartnerAgentTask(
  input: AgentRunInput,
  opts?: { isDetached?: () => boolean }
): Promise<AgentRunResult> {
  if (!isPartnerBackgroundEnabled()) {
    return runAgentTask(input);
  }

  const taskId =
    sanitizeClientTaskId(input.taskId) ||
    `agt_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
  const cancelController = new AbortController();
  partnerCancelControllers.set(taskId, cancelController);

  const isDetached = (): boolean => {
    try {
      return opts?.isDetached?.() === true;
    } catch {
      return false;
    }
  };

  let result: AgentRunResult;
  try {
    result = await runAgentTask({
      ...input,
      taskId,
      executionChannel: 'background',
      // 关键：任务只听用户主动取消，不听请求断开——断开后继续在后台跑完
      signal: cancelController.signal,
    });
  } catch (err) {
    partnerCancelControllers.delete(taskId);
    // 引擎抛穿且用户已不在界面上：落一条如实失败汇报，别让任务无声消失；
    // 异常仍原样上抛，调用点既有回退链路（res 已断开时写出有守卫）不变
    if (isDetached() && !cancelController.signal.aborted) {
      try {
        const task = getAgentTask(taskId);
        const text = guardProactiveText(
          composeProactiveText({
            kind: 'failed',
            reply: '',
            intentSummary: task?.intentSummary || input.prompt,
          }),
          [],
          input.prompt
        );
        deliverProactiveReport({ userId: input.userId, taskId, kind: 'failed', text });
      } catch {}
    }
    throw err;
  }
  partnerCancelControllers.delete(taskId);

  if (cancelController.signal.aborted) {
    // 用户主动取消：引擎 abort 收尾会把状态写成 paused，这里把终态钉回
    // cancelled（cancel 接口已写过则幂等跳过），且绝不发主动汇报
    try {
      const task = getAgentTask(taskId);
      if (task && task.status !== 'cancelled' && task.status !== 'completed') {
        transitionAgentTask(taskId, 'cancelled', {
          result: { reply: '这个任务已经取消了，没有再执行。', stoppedReason: 'cancelled' },
        });
      }
    } catch {}
    return result;
  }

  const kind: 'completed' | 'failed' | null =
    result.taskStatus === 'completed' ? 'completed' : result.taskStatus === 'failed' ? 'failed' : null;
  if (
    kind &&
    shouldCreateProactive({ taskStatus: result.taskStatus, detached: isDetached(), cancelledByUser: false })
  ) {
    try {
      const task = getAgentTask(result.taskId);
      const text = guardProactiveText(
        composeProactiveText({
          kind,
          reply: result.reply,
          intentSummary: task?.intentSummary || input.prompt,
        }),
        result.steps,
        input.prompt
      );
      deliverProactiveReport({ userId: input.userId, taskId: result.taskId, kind, text });
    } catch {
      // 汇报失败绝不影响任务结果交付
    }
  }
  return result;
}

/**
 * 下一轮上下文注入位：未投递的主动汇报摘要（语音/文字下一轮先自然汇报一句，
 * 不要重复念全文）。无未投递消息时返回空串，调用方输出与改动前一致。
 */
export function buildProactiveContextNote(userId: string): string {
  try {
    const pending = oneAiDb.listUndeliveredProactiveMessages(userId, 3);
    if (pending.length === 0) return '';
    const lines = pending.map((p) => {
      const label = p.kind === 'failed' ? '没办成' : '办完了';
      return `- 后台任务${label}：${p.text.replace(/\s+/g, ' ').slice(0, 200)}`;
    });
    return [
      '后台任务汇报（用户还没在界面上看到完整汇报；下一轮先自然地口头汇报一句结果，不要重复念全文，没真做完的不许说做完）：',
      ...lines,
    ].join('\n');
  } catch {
    return '';
  }
}
