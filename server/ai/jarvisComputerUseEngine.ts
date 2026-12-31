/**
 * J.A.R.V.I.S. v5.0 — Durable, Policy-Gated, Grounded-Verification Computer-Use Engine
 *
 * Key upgrades over v4.0:
 *  1. Detached Background Execution: client SSE disconnect ONLY unsubscribes — the task
 *     keeps running and persists every step, checkpoint, taint state & sequenced event in SQLite!
 *  2. Lossless Disconnect/Reconnect Replay: `subscribeToDurableTask(taskId, afterSeq, listener)`
 *     replays missed events from `jarvis_task_events` and streams live updates thereafter.
 *  3. Typed Task Contract & Grounded Independent Verifier: NEVER returns `ok: true` on max-steps
 *     exhaustion or unverified LLM self-report; emits honest 5-state terminal verdicts.
 *  4. Single Policy Gate & Taint Tracking: every desktop action (including fast-path & batches)
 *     passes through `authorizeJarvisAction()`; high-risk/tainted actions suspend cleanly into
 *     `awaiting_confirm` until explicitly approved or rejected!
 *  5. Idempotency Keys: every Mac action sends a deterministic `idempotencyKey` to `daemon.mjs`.
 *  6. Episodic Memory & Playbooks: recalls similar past tasks before planning and records
 *     outcomes & reusable procedures upon completion.
 */
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import {
  clearEphemeralDesktopFrame,
  execDesktopRelayAction,
  getDesktopRelayStatus,
  getFreshDesktopFrame,
  onDesktopHumanTakeover,
  resolveCandidateChannelIds,
  setDesktopFrameStreaming,
} from './jarvisDesktopRelay.ts';
import { planNextAutonomousStep } from './jarvisAutonomousPlanner.ts';
import { matchDeterministicJarvisTool } from './jarvisSuperBrain.ts';
import {
  authorizeJarvisAction,
  recordTaint,
  sanitizeUntrustedContent,
  type TaintState,
} from './jarvisSecurity.ts';
import {
  compileTaskContract,
  verifyTaskOutcome,
  type TaskStepReceipt,
  type TaskTerminalStatus,
} from './jarvisTaskContract.ts';
import {
  appendTaskEvent,
  clearDurableTaskPendingConfirm,
  createDurableTask,
  finalizeDurableTask,
  getDurableTask,
  getTaskEventsAfter,
  listDurableTasks,
  makeActionIdempotencyKey,
  recallMatchingPlaybooks,
  recallRelevantEpisodes,
  recordEpisodicOutcome,
  recordProceduralPlaybook,
  setDurableTaskPendingConfirm,
  updateDurableTaskCheckpoint,
  type JarvisDurableTaskRecord,
} from './jarvisDurableStore.ts';
import { submitToNexus } from '../nexus/nexusTerminal.ts';
import { mirrorJarvisEventToSovereignCore } from './sovereignJarvisBridge.ts';

export type JarvisSpeedMode = 'fast' | 'default' | 'careful';

export interface ComputerUseStreamEvent {
  type: 'task_started' | 'progress' | 'action' | 'vision' | 'book_payload' | 'confirm_required' | 'human_takeover' | 'steered' | 'done';
  taskId?: string;
  seq?: number;
  step?: number;
  ok?: boolean;
  verified?: boolean;
  terminalStatus?: TaskTerminalStatus | 'awaiting_confirm' | 'cancelled' | 'paused';
  speedMode?: JarvisSpeedMode;
  sent?: boolean;
  desktopOffline?: boolean;
  needsHumanVerification?: boolean;
  blockedByPolicy?: boolean;
  confirmPayload?: {
    step: number;
    action: string;
    reason: string;
    riskTier: string;
  };
  text?: string;
  action?: string;
  summary?: string;
  screenshotBase64?: string;
  bookPayload?: Record<string, unknown>;
}

const taskBus = new EventEmitter();
taskBus.setMaxListeners(100);

const activeControllers = new Map<string, AbortController>();
const activeTokensMap = new Map<string, Array<string | undefined | null>>();
const completionListeners = new Map<string, Array<(task: JarvisDurableTaskRecord) => void>>();
const steeringQueues = new Map<string, string[]>();
const taskSpeedModes = new Map<string, JarvisSpeedMode>();

/**
 * Mid-Flight Steering: inject a live user correction/instruction into a running task
 * without killing or restarting it. Picked up immediately on the next planning step!
 */
export function steerDurableTask(
  taskId: string,
  instruction: string,
  userId?: string,
  isBoss?: boolean,
): { ok: boolean; error?: string; queued?: number } {
  const clean = sanitizeUntrustedContent(String(instruction || '').trim().slice(0, 400), {
    source: 'user_steer',
    maxChars: 400,
    wrap: false,
  }).rawFilteredText;
  if (!clean) return { ok: false, error: '调整指令不能为空。' };
  const task = getDurableTask(taskId);
  if (!task || (userId && task.userId !== userId && !isBoss)) {
    return { ok: false, error: '未找到该任务或无权操作。' };
  }
  if (!activeControllers.has(taskId)) {
    return { ok: false, error: '该任务当前未在运行中。' };
  }
  const q = steeringQueues.get(taskId) || [];
  q.push(clean);
  if (q.length > 5) q.splice(0, q.length - 5);
  steeringQueues.set(taskId, q);
  emitDurableEvent(taskId, {
    type: 'steered',
    text: `已收到中途新指示：${clean}`,
    summary: clean,
  });
  return { ok: true, queued: q.length };
}

function emitDurableEvent(taskId: string, ev: ComputerUseStreamEvent): ComputerUseStreamEvent {
  const shouldPersist = ev.type !== 'vision'; // keep SQLite lean (don't persist raw JPEG blobs)
  let seq: number | undefined;
  if (shouldPersist) {
    try {
      const rec = appendTaskEvent(taskId, ev.type, ev as unknown as Record<string, unknown>);
      seq = rec.seq;
    } catch {
      // non-fatal event journal error
    }
  }
  const enriched: ComputerUseStreamEvent = { ...ev, taskId, ...(seq ? { seq } : {}) };
  taskBus.emit(`task:${taskId}`, enriched);
  // Sovereign Core receives the durable lifecycle facts, but never takes over Mac execution.
  try {
    mirrorJarvisEventToSovereignCore(enriched);
  } catch {
    // The bridge is additive: its failure must never interrupt an existing Jarvis task.
  }
  return enriched;
}

export function subscribeToDurableTask(
  taskId: string,
  afterSeq: number,
  onEvent: (ev: ComputerUseStreamEvent) => void,
): () => void {
  // 1) Replay missed durable events in order
  const missed = getTaskEventsAfter(taskId, afterSeq);
  for (const m of missed) {
    onEvent({ ...(m.payload as unknown as ComputerUseStreamEvent), taskId, seq: m.seq });
  }
  // 2) Subscribe to live events
  const channel = `task:${taskId}`;
  const handler = (ev: ComputerUseStreamEvent) => {
    if (typeof ev.seq === 'number' && ev.seq <= afterSeq) return;
    onEvent(ev);
  };
  taskBus.on(channel, handler);
  return () => {
    taskBus.off(channel, handler);
  };
}

export function cancelDurableTask(taskId: string, userId?: string): boolean {
  const task = getDurableTask(taskId);
  if (!task) return false;
  if (userId && task.userId !== userId && task.userId !== 'bridge_paired') return false;
  const ctrl = activeControllers.get(taskId);
  if (ctrl) {
    ctrl.abort();
    activeControllers.delete(taskId);
  }
  finalizeDurableTask({
    taskId,
    status: 'cancelled',
    ok: false,
    verified: false,
    needsHuman: false,
    summary: '任务已被用户手动取消。',
    error: 'cancelled_by_user',
  });
  emitDurableEvent(taskId, {
    type: 'done',
    ok: false,
    verified: false,
    terminalStatus: 'cancelled',
    summary: '任务已被手动取消。',
  });
  return true;
}

function notifyCompletion(taskId: string) {
  const cbs = completionListeners.get(taskId);
  if (!cbs?.length) return;
  completionListeners.delete(taskId);
  const task = getDurableTask(taskId);
  if (!task) return;
  for (const cb of cbs) {
    try {
      cb(task);
    } catch {}
  }
}

/**
 * Zero-wait speculative opening step for multi-step goals ("边听边动手"):
 * Immediately launches the target app or searches the target site (reusing existing tab) at t=0ms
 * WITHOUT waiting 4-5s for an LLM vision turn just to open YouTube/Bilibili/App first!
 */
function deriveSpeculativeOpeningAction(
  goal: string,
): { action: string; args: Record<string, unknown>; label: string; settleMs: number } | null {
  const s = String(goal || '').trim();
  if (!s) return null;

  // 1) Site search + follow-up (e.g. "在浏览器中打开YouTube并搜索8K自然风光视频，找到相关视频并点击播放")
  const siteSearchMatch = s.match(
    /(youtube|油管|b站|bilibili|谷歌|google|百度|baidu)[^，,。！？]{0,12}?(?:搜索|搜一下|搜|查找|找)\s*([^，,。！？\n]{1,40})/i,
  );
  if (siteSearchMatch && siteSearchMatch[2]) {
    const rawSite = siteSearchMatch[1].toLowerCase();
    const cleanedQuery = siteSearchMatch[2]
      .replace(/(?:并|然后|再|后)?(?:点击|点开|播放|打开|选择|看).*$/i, '')
      .replace(/(?:相关)?(?:视频|歌曲|内容)?$/i, '')
      .trim() || siteSearchMatch[2].trim();
    if (cleanedQuery.length >= 1) {
      const engine =
        rawSite.includes('b站') || rawSite.includes('bili')
          ? 'bilibili'
          : rawSite.includes('百度') || rawSite.includes('baidu')
            ? 'baidu'
            : rawSite.includes('谷歌') || rawSite.includes('google')
              ? 'google'
              : 'youtube';
      return {
        action: 'real_browser_search',
        args: { query: cleanedQuery, engine },
        label: `极速直达 ${engine} 搜索「${cleanedQuery}」…`,
        settleMs: 1100,
      };
    }
  }

  // 2) App open + follow-up (e.g. "打开备忘录写今日待办" / "打开小红书搜美食")
  const appOpenMatch = s.match(
    /(?:打开|启动|切到)(?:一下|我的)?\s*(youtube|油管|微信|wechat|小红书|rednote|b站|bilibili|网易云音乐|网易云|备忘录|notes|照片|访达|finder|safari|谷歌浏览器|chrome|chatgpt|claude|gemini|剪映|capcut)/i,
  );
  if (appOpenMatch && appOpenMatch[1]) {
    const appName = appOpenMatch[1].trim();
    return {
      action: 'open_app',
      args: { appName },
      label: `秒开「${appName}」，准备下一步鼠标操作…`,
      settleMs: 650,
    };
  }
  return null;
}

async function runDurableLoop(opts: {
  taskId: string;
  candidateTokens: Array<string | undefined | null>;
  isBoss?: boolean;
  speedMode?: JarvisSpeedMode;
  preApprovedStep?: number;
  startFromAction?: {
    batch: Array<{ action: string; args: Record<string, unknown> }>;
    step: number;
  };
}): Promise<void> {
  const task = getDurableTask(opts.taskId);
  if (!task) return;
  const ctrl = new AbortController();
  activeControllers.set(task.id, ctrl);
  const speedMode: JarvisSpeedMode = opts.speedMode || taskSpeedModes.get(task.id) || 'default';
  taskSpeedModes.set(task.id, speedMode);
  const frameIntervalMs = speedMode === 'fast' ? 500 : speedMode === 'careful' ? 1200 : 800;
  const frameMaxWidth = speedMode === 'fast' ? 640 : speedMode === 'careful' ? 960 : 760;
  const channelIds = new Set(resolveCandidateChannelIds(opts.candidateTokens));
  let humanTakeoverTriggered = false;

  // Start continuous background frame stream on paired Mac (memory-only, zero disk persistence!)
  setDesktopFrameStreaming(opts.candidateTokens, true, {
    intervalMs: frameIntervalMs,
    maxWidth: frameMaxWidth,
    taskId: task.id,
  });

  // Zero-Latency Human Takeover: if user moves mouse on Mac, immediately pause task with checkpoint intact!
  const unsubTakeover = onDesktopHumanTakeover((ev) => {
    if (!channelIds.has(ev.channelId) || humanTakeoverTriggered) return;
    humanTakeoverTriggered = true;
    ctrl.abort();
    updateDurableTaskCheckpoint({
      taskId: task.id,
      checkpoint: { nextStep: Math.max(1, history.length + 1), history, lastFrontmostApp },
      taint,
      stepsExecuted: history.length,
      summary: ev.reason,
      status: 'paused',
    });
    emitDurableEvent(task.id, {
      type: 'human_takeover',
      terminalStatus: 'paused',
      ok: false,
      needsHumanVerification: true,
      summary: ev.reason,
      text: ev.reason,
    });
    activeControllers.delete(task.id);
  });
  activeTokensMap.set(task.id, opts.candidateTokens);

  const startedAt = task.createdAt || Date.now();
  const { contract } = task;
  const history: TaskStepReceipt[] = [...(task.checkpoint.history || [])];
  let taint: TaintState = task.taint;
  let lastFrontmostApp = task.checkpoint.lastFrontmostApp || '';
  const appsUsed = new Set<string>(lastFrontmostApp ? [lastFrontmostApp] : []);

  const finishWithVerdict = (
    plannerStatus: 'continue' | 'done' | 'need_user_action' | 'failed',
    hitMaxSteps: boolean,
    plannerReport?: string,
    extraFlags?: { desktopOffline?: boolean; blockedByPolicy?: boolean },
  ) => {
    const verdict = verifyTaskOutcome({
      contract,
      history,
      plannerStatus,
      hitMaxSteps,
      plannerReport,
      lastFrontmostApp,
    });

    finalizeDurableTask({
      taskId: task.id,
      status: verdict.terminalStatus === 'needs_user_action' ? 'awaiting_human' : verdict.terminalStatus,
      ok: verdict.ok,
      verified: verdict.verified,
      needsHuman: verdict.needsHumanVerification,
      summary: verdict.finalReport,
      error: verdict.ok ? null : verdict.evidenceSummary,
    });

    recordEpisodicOutcome({
      userId: task.userId,
      taskId: task.id,
      goal: task.goal,
      intentCategory: contract.intentCategory,
      terminalStatus: verdict.terminalStatus,
      summary: verdict.finalReport,
      lessons: verdict.missingConditions.join('; '),
      appsUsed: [...appsUsed],
      riskScore: taint.maxRiskScore,
      durationMs: Date.now() - startedAt,
    });

    if (history.length > 0 && verdict.terminalStatus !== 'needs_user_action') {
      recordProceduralPlaybook({
        userId: task.userId,
        intentCategory: contract.intentCategory,
        goal: task.goal,
        history,
        succeeded: verdict.ok,
        lastStatus: verdict.terminalStatus,
      });
    }

    emitDurableEvent(task.id, {
      type: 'done',
      ok: verdict.ok,
      verified: verdict.verified,
      terminalStatus: verdict.terminalStatus,
      needsHumanVerification: verdict.needsHumanVerification,
      desktopOffline: extraFlags?.desktopOffline,
      blockedByPolicy: extraFlags?.blockedByPolicy,
      summary: verdict.finalReport,
    });

    activeControllers.delete(task.id);
    notifyCompletion(task.id);
  };

  try {
    // Mandatory Nexus Terminal & 6-Stage Refinery Factory Gate before touching the physical Mac!
    if (history.length === 0 && !opts.startFromAction) {
      const nexusGate = await submitToNexus({
        userId: task.userId,
        isBoss: Boolean(opts.isBoss),
        originKind: 'owner_text',
        moduleSource: 'computer_use_engine',
        content: task.goal,
        confirmed: opts.preApprovedStep === 1,
        authProof: { authenticated: task.userId !== 'guest', method: 'computer_use' },
        refineOptions: { maxSteps: contract.maxSteps },
      });
      if (nexusGate.artifact.taint.tainted) {
        taint = nexusGate.artifact.taint;
      }
      if (!nexusGate.plan.allowedToExecute) {
        if (nexusGate.plan.requiresConfirm) {
          setDurableTaskPendingConfirm(
            task.id,
            {
              step: 1,
              action: 'start_computer_use',
              args: { goal: task.goal },
              reason: nexusGate.plan.reason,
              riskTier: contract.riskTier,
              requestedAt: Date.now(),
            },
            nexusGate.plan.reason,
          );
          emitDurableEvent(task.id, {
            type: 'confirm_required',
            step: 1,
            terminalStatus: 'awaiting_confirm',
            confirmPayload: {
              step: 1,
              action: 'start_computer_use',
              reason: nexusGate.plan.reason,
              riskTier: contract.riskTier,
            },
            summary: nexusGate.plan.reason,
          });
          activeControllers.delete(task.id);
          return;
        }
        finishWithVerdict('failed', false, nexusGate.plan.reason, { blockedByPolicy: true });
        return;
      }
      emitDurableEvent(task.id, {
        type: 'progress',
        step: 0,
        text: `炼造工厂评级 ${nexusGate.artifact.grade}（${nexusGate.artifact.qualityScore}分），主脑已签发契约…`,
      });
    }

    const relayStatus = getDesktopRelayStatus(opts.candidateTokens);
    if (!relayStatus.connected) {
      finishWithVerdict('failed', false, '未检测到本机电脑控制通道在线，请先在右上角「贾维斯 → 控制我的电脑」确认已连接。', {
        desktopOffline: true,
      });
      return;
    }

    // ---------- Stage 0: Fast-path for first step single-shot deterministic commands ----------
    if (history.length === 0 && !opts.startFromAction) {
      const fastMatch = matchDeterministicJarvisTool(task.goal);
      if (fastMatch && (fastMatch.toolName === 'desktop_control' || fastMatch.toolName === 'real_browser_book_import')) {
        const desktopAction =
          fastMatch.toolName === 'real_browser_book_import'
            ? 'real_browser_book_import'
            : String(fastMatch.args.action || '').trim();
        if (desktopAction) {
          const decision = authorizeJarvisAction({
            entrypoint: 'computer_use',
            userId: task.userId,
            isBoss: opts.isBoss,
            toolName: fastMatch.toolName,
            action: desktopAction,
            args: fastMatch.args,
            taint,
            confirmed: opts.preApprovedStep === 1,
          });
          if (!decision.allowed) {
            if (decision.requiresConfirm) {
              setDurableTaskPendingConfirm(
                task.id,
                {
                  step: 1,
                  action: desktopAction,
                  args: fastMatch.args,
                  batch: [{ action: desktopAction, args: fastMatch.args }],
                  reason: decision.reason,
                  riskTier: decision.riskTier,
                  requestedAt: Date.now(),
                },
                decision.reason,
              );
              emitDurableEvent(task.id, {
                type: 'confirm_required',
                step: 1,
                terminalStatus: 'awaiting_confirm',
                confirmPayload: {
                  step: 1,
                  action: desktopAction,
                  reason: decision.reason,
                  riskTier: decision.riskTier,
                },
                summary: decision.reason,
              });
              activeControllers.delete(task.id);
              return;
            }
            history.push({
              step: 1,
              action: desktopAction,
              args: fastMatch.args,
              ok: false,
              blockedByPolicy: true,
              summary: decision.reason,
              error: decision.reason,
            });
            updateDurableTaskCheckpoint({
              taskId: task.id,
              checkpoint: { nextStep: 2, history, lastFrontmostApp },
              taint,
              stepsExecuted: 1,
              summary: decision.reason,
            });
            finishWithVerdict('failed', false, decision.reason, { blockedByPolicy: true });
            return;
          }

          emitDurableEvent(task.id, {
            type: 'progress',
            step: 1,
            text:
              desktopAction === 'send_wechat_message'
                ? `正在微信处理「${String(fastMatch.args.contact || '')}」…`
                : desktopAction === 'open_app'
                  ? `正在秒开「${String(fastMatch.args.appName || '')}」…`
                  : desktopAction === 'real_browser_search'
                    ? `正在谷歌浏览器搜索「${String(fastMatch.args.query || '')}」…`
                    : desktopAction === 'system_diagnostics'
                      ? '正在检测本机电脑状态…'
                      : desktopAction === 'cleanup_background_apps'
                        ? '正在安全清理后台应用…'
                        : '正在本机极速执行…',
          });

          const idempotencyKey = makeActionIdempotencyKey(task.id, 1, desktopAction, fastMatch.args);
          const res = await execDesktopRelayAction(opts.candidateTokens, desktopAction, fastMatch.args, 28_000, {
            idempotencyKey,
            taskId: task.id,
          });
          if (!res) {
            finishWithVerdict('failed', false, '本机电脑控制通道已断开，未能执行。', { desktopOffline: true });
            return;
          }
          const hasBook = Boolean(res.ok && typeof res.fileBase64 === 'string' && res.filename);
          if (hasBook) {
            emitDurableEvent(task.id, { type: 'book_payload', bookPayload: res });
          }

          const stepSummary = sanitizeUntrustedContent(
            String(res.summary || res.error || (res.ok ? '已执行' : '未能完成')),
            { source: `daemon:${desktopAction}`, maxChars: 280, wrap: false },
          ).rawFilteredText;

          history.push({
            step: 1,
            action: desktopAction,
            args: fastMatch.args,
            ok: Boolean(res.ok),
            sent: typeof res.sent === 'boolean' ? res.sent : undefined,
            verified: typeof res.verified === 'boolean' ? res.verified : undefined,
            localPath: typeof res.localPath === 'string' ? res.localPath : undefined,
            fileImported: hasBook,
            needsHumanVerification: Boolean(res.needsHumanVerification || res.needsWeChatLogin),
            summary: stepSummary,
            error: res.ok ? undefined : stepSummary,
          });
          updateDurableTaskCheckpoint({
            taskId: task.id,
            checkpoint: { nextStep: 2, history, lastFrontmostApp },
            taint,
            stepsExecuted: 1,
            summary: stepSummary,
          });
          emitDurableEvent(task.id, {
            type: 'action',
            step: 1,
            action: desktopAction,
            ok: Boolean(res.ok),
            sent: typeof res.sent === 'boolean' ? res.sent : undefined,
            verified: typeof res.verified === 'boolean' ? res.verified : undefined,
            summary: stepSummary,
          });

          const nextStatus =
            res.needsHumanVerification || res.needsWeChatLogin
              ? 'need_user_action'
              : res.ok
                ? 'done'
                : 'failed';
          finishWithVerdict(nextStatus, false, stepSummary);
          return;
        }
      }
    }

    // ---------- Recall Episodic Memory & Verified Playbooks ----------
    const episodicHints = recallRelevantEpisodes(task.userId, task.goal, 3).map(
      (ep) => `[${ep.terminalStatus}] ${ep.goal.slice(0, 50)} -> ${ep.summary.slice(0, 80)}`,
    );
    const playbookHints = recallMatchingPlaybooks(task.userId, contract.intentCategory, task.goal, 2).map(
      (pb) => `${pb.title}: ${pb.stepsSummary.join(' -> ')} (ok=${pb.successCount}/fail=${pb.failCount})`,
    );

    // Helper to execute an approved batch with policy check + idempotency key + receipt capture
    const executeBatch = async (
      step: number,
      batch: Array<{ action: string; args: Record<string, unknown> }>,
      stepApproved: boolean,
    ): Promise<'continue' | 'paused_confirm' | 'failed'> => {
      const actionLabel = batch.map((a) => a.action).filter((a) => a !== 'wait').join(' → ') || batch[0]?.action || 'batch';
      const policyArgs = batch.length === 1 ? batch[0].args : { actions: batch };
      const policyAction = batch.length === 1 ? batch[0].action : 'batch_actions';

      const decision = authorizeJarvisAction({
        entrypoint: 'computer_use',
        userId: task.userId,
        isBoss: opts.isBoss,
        toolName: 'desktop_control',
        action: policyAction,
        args: policyArgs,
        taint,
        confirmed: stepApproved,
      });

      if (!decision.allowed) {
        if (decision.requiresConfirm) {
          setDurableTaskPendingConfirm(
            task.id,
            {
              step,
              action: policyAction,
              args: policyArgs,
              batch,
              reason: decision.reason,
              riskTier: decision.riskTier,
              requestedAt: Date.now(),
            },
            decision.reason,
          );
          emitDurableEvent(task.id, {
            type: 'confirm_required',
            step,
            terminalStatus: 'awaiting_confirm',
            confirmPayload: {
              step,
              action: actionLabel,
              reason: decision.reason,
              riskTier: decision.riskTier,
            },
            summary: decision.reason,
          });
          activeControllers.delete(task.id);
          return 'paused_confirm';
        }

        history.push({
          step,
          action: actionLabel,
          args: batch.length === 1 ? batch[0].args : { count: batch.length },
          ok: false,
          blockedByPolicy: true,
          summary: decision.reason,
          error: decision.reason,
        });
        updateDurableTaskCheckpoint({
          taskId: task.id,
          checkpoint: { nextStep: step + 1, history, lastFrontmostApp },
          taint,
          stepsExecuted: step,
          summary: decision.reason,
        });
        emitDurableEvent(task.id, {
          type: 'action',
          step,
          action: actionLabel,
          ok: false,
          blockedByPolicy: true,
          summary: decision.reason,
        });
        return 'continue';
      }

      const idempotencyKey = makeActionIdempotencyKey(task.id, step, policyAction, policyArgs);
      const execRes = await execDesktopRelayAction(
        opts.candidateTokens,
        batch.length > 1 ? 'batch_actions' : batch[0].action,
        batch.length > 1 ? { actions: batch } : batch[0].args,
        28_000,
        { idempotencyKey, taskId: task.id },
      );

      if (!execRes) {
        finishWithVerdict('failed', false, '执行期间本机控制通道断开，已保存断点。', { desktopOffline: true });
        return 'failed';
      }

      const hasBook = Boolean(execRes.ok && typeof execRes.fileBase64 === 'string' && execRes.filename);
      if (hasBook) {
        emitDurableEvent(task.id, { type: 'book_payload', bookPayload: execRes });
      }

      // Check if daemon returned embedded untrusted webpage snapshot -> mark taint immediately
      if (execRes.playwrightPage) {
        taint = recordTaint(taint, 'daemon_browser_snapshot', 0.15, []);
      }

      const stepSummary = sanitizeUntrustedContent(
        String(execRes.summary || execRes.error || actionLabel),
        { source: `daemon:${actionLabel}`, maxChars: 260, wrap: false },
      ).rawFilteredText;
      const stepOk = Boolean(execRes.ok);

      history.push({
        step,
        action: actionLabel,
        args: batch.length === 1 ? batch[0].args : { count: batch.length },
        ok: stepOk,
        sent: typeof execRes.sent === 'boolean' ? execRes.sent : undefined,
        verified: typeof execRes.verified === 'boolean' ? execRes.verified : undefined,
        localPath: typeof execRes.localPath === 'string' ? execRes.localPath : undefined,
        fileImported: hasBook,
        needsHumanVerification: Boolean(execRes.needsHumanVerification || execRes.needsWeChatLogin),
        summary: stepSummary,
        error: stepOk ? undefined : stepSummary,
      });

      updateDurableTaskCheckpoint({
        taskId: task.id,
        checkpoint: { nextStep: step + 1, history, lastFrontmostApp },
        taint,
        stepsExecuted: step,
        summary: stepSummary,
      });

      emitDurableEvent(task.id, {
        type: 'action',
        step,
        action: actionLabel,
        ok: stepOk,
        sent: typeof execRes.sent === 'boolean' ? execRes.sent : undefined,
        verified: typeof execRes.verified === 'boolean' ? execRes.verified : undefined,
        summary: stepSummary,
      });

      return 'continue';
    };

    // ---------- Resume from approved pending step if present ----------
    let startStep = task.checkpoint.nextStep || 1;
    if (opts.startFromAction) {
      const outcome = await executeBatch(opts.startFromAction.step, opts.startFromAction.batch, opts.preApprovedStep === opts.startFromAction.step);
      if (outcome !== 'continue') return;
      startStep = opts.startFromAction.step + 1;
    } else if (history.length === 0) {
      // Stage 0.5: Zero-wait speculative opening action (starts moving the Mac in <0.4s before Step 2 vision click!)
      const specOpen = deriveSpeculativeOpeningAction(task.goal);
      if (specOpen) {
        emitDurableEvent(task.id, { type: 'progress', step: 1, text: specOpen.label });
        const outcome = await executeBatch(1, [{ action: specOpen.action, args: specOpen.args }], false);
        if (outcome !== 'continue') return;
        startStep = 2;
        await new Promise((r) => setTimeout(r, specOpen.settleMs));
      }
    }

    // ---------- Stage 1: Durable Observe -> Plan(Batch) -> Policy -> Execute -> Checkpoint Loop ----------
    let lastObsFingerprint = '';
    let consecutiveStuckSteps = 0;
    const liveSteerings: string[] = [];

    for (let step = startStep; step <= contract.maxSteps; step++) {
      // Drain any live mid-flight user steering instructions immediately
      const pendingSteers = steeringQueues.get(task.id);
      if (pendingSteers && pendingSteers.length > 0) {
        liveSteerings.push(...pendingSteers.splice(0, pendingSteers.length));
      }
      if (ctrl.signal.aborted) {
        return;
      }
      if (Date.now() - startedAt > contract.maxDurationMs) {
        finishWithVerdict('continue', true, '任务超出最大允许执行时长，已停止并保存断点。');
        return;
      }

      emitDurableEvent(task.id, {
        type: 'progress',
        step,
        text: step === 1 ? '正在观察屏幕并规划步骤…' : `第 ${step} 步：核对画面与下一步…`,
      });

      const freshFrame = speedMode !== 'careful' ? getFreshDesktopFrame(opts.candidateTokens, 1500) : null;
      const obs = await execDesktopRelayAction(
        opts.candidateTokens,
        'observe_computer',
        { includeScreenshot: !freshFrame, includeAx: true, maxWidth: frameMaxWidth },
        20_000,
        { taskId: task.id },
      );
      if (obs && obs.ok && !obs.screenshotBase64 && freshFrame) {
        obs.screenshotBase64 = freshFrame.data;
        obs.screenshotMimeType = freshFrame.mimeType;
      }

      if (!obs || !obs.ok) {
        finishWithVerdict(
          'failed',
          false,
          String(obs?.error || '暂时无法读取电脑屏幕，已保存断点并停止执行。'),
          { desktopOffline: !obs },
        );
        return;
      }
      if (obs.needsScreenRecordingPermission && !obs.screenshotBase64) {
        finishWithVerdict(
          'need_user_action',
          false,
          'macOS「屏幕录制」权限未开启，贾维斯目前看不到微信和窗口画面！请打开「系统设置 → 隐私与安全性 → 屏幕录制」，把 node（/opt/homebrew/bin/node）勾选开启后再试。',
        );
        return;
      }

      if (typeof obs.frontmostApp === 'string' && obs.frontmostApp) {
        lastFrontmostApp = obs.frontmostApp;
        appsUsed.add(lastFrontmostApp);
      }

      if (typeof obs.screenshotBase64 === 'string' && obs.screenshotBase64.length > 200) {
        emitDurableEvent(task.id, {
          type: 'vision',
          step,
          screenshotBase64: obs.screenshotBase64,
          ...(typeof obs.screenshotMimeType === 'string' ? { screenshotMimeType: obs.screenshotMimeType } : {}),
        } as any);
      }

      // Stuck Detector: hash current screen + active app/window to catch silent no-op loops
      const shotStr = typeof obs.screenshotBase64 === 'string' ? obs.screenshotBase64 : '';
      const obsFp = crypto
        .createHash('sha1')
        .update(`${String(obs.frontmostApp || '')}|${String(obs.frontmostWindowTitle || '')}|${shotStr.slice(0, 6000)}`)
        .digest('hex')
        .slice(0, 16);
      if (obsFp && obsFp === lastObsFingerprint && history.length > 0) {
        consecutiveStuckSteps += 1;
      } else {
        consecutiveStuckSteps = 0;
        lastObsFingerprint = obsFp;
      }

      if (consecutiveStuckSteps >= 3) {
        updateDurableTaskCheckpoint({
          taskId: task.id,
          checkpoint: { nextStep: step, history, lastFrontmostApp },
          taint,
          stepsExecuted: history.length,
          summary: '连续 3 步屏幕画面无变化，已自动暂停并保存断点，请您手动处理当前界面后点击继续。',
          status: 'paused',
        });
        finishWithVerdict('need_user_action', false, '连续 3 步屏幕画面无变化，已自动暂停以避免无效重复操作，请您检查当前窗口后继续。');
        return;
      }

      const dynamicHints = [...episodicHints];
      if (speedMode === 'fast') {
        dynamicHints.unshift('[速度档位=极速] 尽量合并 2-5 个确定性连续动作到单轮 actions 数组中，减少等待轮次。');
      } else if (speedMode === 'careful') {
        dynamicHints.unshift('[速度档位=稳健] 每步优先核对精确 AX/DOM 元素后再操作，避免激进批处理。');
      }
      if (consecutiveStuckSteps >= 2) {
        dynamicHints.unshift('[自检纠错告警] 连续 2 步画面与窗口未发生变化！禁止重复上一步的坐标点击，请立即切换策略（改用键盘快捷键 mac_hotkey、mac_applescript 或更明确的可见目标）。');
      }
      for (const s of liveSteerings.slice(-3)) {
        dynamicHints.unshift(`[用户中途新指示 - 最高优先级] ${s}`);
      }

      const plan = await planNextAutonomousStep({
        goal: liveSteerings.length > 0 ? `${task.goal}（最新补充指示：${liveSteerings[liveSteerings.length - 1]}）` : task.goal,
        stepIndex: step,
        contract,
        taint,
        episodicHints: dynamicHints,
        playbookHints,
        history: history.map((h) => ({
          step: h.step,
          action: h.action,
          args: h.args,
          ok: h.ok,
          sent: h.sent,
          verified: h.verified,
          summary: h.summary,
        })),
        observation: {
          frontmostApp: typeof obs.frontmostApp === 'string' ? obs.frontmostApp : '',
          frontmostWindowTitle: typeof obs.frontmostWindowTitle === 'string' ? obs.frontmostWindowTitle : '',
          chromeActiveTab: (obs.chromeActiveTab as { url?: string; title?: string } | null) || null,
          axElements: Array.isArray(obs.axElements) ? (obs.axElements as any[]) : [],
          accessibilityText: typeof obs.accessibilityText === 'string' ? obs.accessibilityText : undefined,
          displaySize: (obs.displaySize as { width: number; height: number } | null) || null,
          playwrightPage: (obs.playwrightPage as any) || null,
          screenshotBase64: typeof obs.screenshotBase64 === 'string' ? obs.screenshotBase64 : null,
          screenshotMimeType: typeof obs.screenshotMimeType === 'string' ? obs.screenshotMimeType : 'image/jpeg',
        },
      });

      // Accumulate taint from untrusted computer observation
      if (plan.taintDelta) {
        for (const src of plan.taintDelta.sources) {
          taint = recordTaint(taint, src, plan.taintDelta.maxRiskScore, plan.taintDelta.signals);
        }
      }

      if (plan.speakProgress) {
        emitDurableEvent(task.id, { type: 'progress', step, text: plan.speakProgress });
      }

      const batch =
        Array.isArray(plan.actions) && plan.actions.length > 0
          ? plan.actions
          : plan.nextAction
            ? [plan.nextAction]
            : [];

      if (plan.status === 'need_user_action' || batch.length === 0) {
        updateDurableTaskCheckpoint({
          taskId: task.id,
          checkpoint: { nextStep: step, history, lastFrontmostApp },
          taint,
          stepsExecuted: history.length,
          summary: plan.finalReport || plan.speakProgress,
        });
        finishWithVerdict(plan.status === 'need_user_action' ? 'need_user_action' : 'done', false, plan.finalReport);
        return;
      }

      const outcome = await executeBatch(step, batch, false);
      if (outcome !== 'continue') return;

      if (plan.status === 'done') {
        updateDurableTaskCheckpoint({
          taskId: task.id,
          checkpoint: { nextStep: step + 1, history, lastFrontmostApp },
          taint,
          stepsExecuted: history.length,
          summary: plan.finalReport || plan.speakProgress,
        });
        finishWithVerdict('done', false, plan.finalReport);
        return;
      }
    }

    // Reached contract.maxSteps WITHOUT verified completion -> NEVER fake ok:true!
    finishWithVerdict('continue', true);
  } catch (err: any) {
    if (!humanTakeoverTriggered) {
      const errMsg = String(err?.message || err).slice(0, 180);
      finishWithVerdict('failed', false, `执行引擎异常：${errMsg}`);
    }
  } finally {
    unsubTakeover();
    setDesktopFrameStreaming(opts.candidateTokens, false, { taskId: task.id });
    clearEphemeralDesktopFrame(opts.candidateTokens);
    steeringQueues.delete(task.id);
  }
}

export function startDurableComputerUseTask(opts: {
  userId: string;
  goal: string;
  candidateTokens: Array<string | undefined | null>;
  isBoss?: boolean;
  maxSteps?: number;
  speedMode?: JarvisSpeedMode;
  onComplete?: (task: JarvisDurableTaskRecord) => void;
}): JarvisDurableTaskRecord {
  const contract = compileTaskContract(opts.goal, { maxSteps: opts.maxSteps });
  const task = createDurableTask({
    userId: opts.userId,
    goal: contract.goal,
    contract,
  });
  if (opts.onComplete) {
    const arr = completionListeners.get(task.id) || [];
    arr.push(opts.onComplete);
    completionListeners.set(task.id, arr);
  }
  emitDurableEvent(task.id, {
    type: 'task_started',
    step: 0,
    text: `已创建任务契约（${contract.intentCategory}，风险等级：${contract.riskTier}，上限 ${contract.maxSteps} 步）`,
    summary: task.goal,
  });

  // Fire detached in background so HTTP/SSE disconnects NEVER kill running tasks!
  setImmediate(() => {
    void runDurableLoop({
      taskId: task.id,
      candidateTokens: opts.candidateTokens,
      isBoss: opts.isBoss,
      speedMode: opts.speedMode,
    });
  });

  return task;
}

export function resumeDurableComputerUseTask(opts: {
  taskId: string;
  candidateTokens: Array<string | undefined | null>;
  isBoss?: boolean;
}): JarvisDurableTaskRecord | null {
  const task = getDurableTask(opts.taskId);
  if (!task) return null;
  if (activeControllers.has(task.id)) return task;
  if (task.status === 'completed_verified' || task.status === 'cancelled') return task;

  clearDurableTaskPendingConfirm(task.id);
  emitDurableEvent(task.id, {
    type: 'progress',
    step: task.checkpoint.nextStep,
    text: `正在从第 ${task.checkpoint.nextStep} 步断点续跑…`,
  });
  setImmediate(() => {
    void runDurableLoop({
      taskId: task.id,
      candidateTokens: opts.candidateTokens.length > 0 ? opts.candidateTokens : activeTokensMap.get(task.id) || [],
      isBoss: opts.isBoss,
    });
  });
  return getDurableTask(task.id);
}

export function confirmDurableTaskStep(opts: {
  taskId: string;
  approved: boolean;
  candidateTokens: Array<string | undefined | null>;
  isBoss?: boolean;
}): JarvisDurableTaskRecord | null {
  const task = getDurableTask(opts.taskId);
  if (!task || !task.pendingConfirm) return null;
  const pending = task.pendingConfirm;

  if (!opts.approved) {
    finalizeDurableTask({
      taskId: task.id,
      status: 'cancelled',
      ok: false,
      verified: false,
      needsHuman: false,
      summary: `已按您的决定拒绝执行高风险动作「${pending.action}」，任务已停止。`,
      error: 'rejected_by_user',
    });
    emitDurableEvent(task.id, {
      type: 'done',
      ok: false,
      verified: false,
      terminalStatus: 'cancelled',
      summary: `已拒绝执行「${pending.action}」，任务已安全停止。`,
    });
    return getDurableTask(task.id);
  }

  clearDurableTaskPendingConfirm(task.id);
  const batch = pending.batch && pending.batch.length > 0 ? pending.batch : [{ action: pending.action, args: pending.args }];
  emitDurableEvent(task.id, {
    type: 'progress',
    step: pending.step,
    text: `已收到您的授权确认，继续执行「${pending.action}」…`,
  });
  setImmediate(() => {
    void runDurableLoop({
      taskId: task.id,
      candidateTokens: opts.candidateTokens.length > 0 ? opts.candidateTokens : activeTokensMap.get(task.id) || [],
      isBoss: opts.isBoss,
      preApprovedStep: pending.step,
      startFromAction: { batch, step: pending.step },
    });
  });
  return getDurableTask(task.id);
}

/**
 * Compatibility wrapper for SSE streaming callers — starts a durable background task and
 * subscribes to its events. Aborting `opts.signal` ONLY unsubscribes the caller and NEVER
 * aborts the underlying durable task!
 */
export async function runServerComputerUseStream(opts: {
  goal: string;
  userId?: string;
  isBoss?: boolean;
  speedMode?: JarvisSpeedMode;
  candidateTokens: Array<string | undefined | null>;
  onEvent: (ev: ComputerUseStreamEvent) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const goal = String(opts.goal || '').trim();
  if (!goal) {
    opts.onEvent({
      type: 'done',
      ok: false,
      verified: false,
      terminalStatus: 'failed',
      summary: '请输入您想让我执行的电脑指令。',
    });
    return '';
  }

  // Smart "继续" auto-resume: if user says "继续" / "接着做" / "continue", resume their latest paused/awaiting_human task!
  let task: JarvisDurableTaskRecord | null = null;
  if (/^(?:继续|接着做|继续执行|继续刚才的|继续吧|continue|resume)[。！？!\s]*$/i.test(goal)) {
    const recent = listDurableTasks(opts.userId || 'bridge_paired', 8);
    const resumable = recent.find((t) => t.status === 'paused' || t.status === 'awaiting_human');
    if (resumable) {
      task = resumeDurableComputerUseTask({
        taskId: resumable.id,
        candidateTokens: opts.candidateTokens,
        isBoss: opts.isBoss,
      });
    }
  }
  if (!task) {
    task = startDurableComputerUseTask({
      userId: opts.userId || 'bridge_paired',
      goal,
      candidateTokens: opts.candidateTokens,
      isBoss: opts.isBoss,
      speedMode: opts.speedMode,
    });
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      unsub();
      resolve();
    };
    const unsub = subscribeToDurableTask(task.id, 0, (ev) => {
      opts.onEvent(ev);
      if (ev.type === 'done' || ev.type === 'confirm_required' || ev.type === 'human_takeover') {
        finish();
      }
    });
    if (opts.signal) {
      if (opts.signal.aborted) {
        finish();
      } else {
        opts.signal.addEventListener('abort', () => finish(), { once: true });
      }
    }
  });

  return task.id;
}
