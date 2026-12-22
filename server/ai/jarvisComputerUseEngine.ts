/**
 * J.A.R.V.I.S. v4.0 — Server-Side Streaming Sovereign Computer-Use Engine
 *
 * Operator-class single-sentence computer automation with ZERO wasted browser round-trips:
 *  - Stage 0 (0ms, Zero-LLM): Deterministic Mac/WeChat/Chrome/System fast-path executes directly
 *    over the open WSS relay in 1 hop (~0.5s–1.5s total!).
 *  - Stage 1 (Multi-Action Observe -> Plan -> Batch-Execute Loop): Server directly observes the
 *    Mac (screenshot + native Swift AXUIElement UI tree + Chrome DOM) over WSS, plans up to 5
 *    atomic chained actions per LLM turn, executes them locally on Mac via `batch_actions` with
 *    0ms inter-step network delay, and streams every step live over SSE!
 *  - Ironclad Honesty: NEVER claims done/sent unless the Mac daemon returns verified `ok: true`.
 */
import { execDesktopRelayAction, getDesktopRelayStatus } from './jarvisDesktopRelay.ts';
import { planNextAutonomousStep } from './jarvisAutonomousPlanner.ts';
import { matchDeterministicJarvisTool } from './jarvisSuperBrain.ts';
import { validateAutonomousActionItem } from './jarvisActionPolicy.ts';
import { buildJarvisTaskContract, canSubmitWeChatArticle, isPublicSubmissionAction, shouldReplanAfterTransientFailure, verifyJarvisTaskCompletion } from './jarvisTaskContract.ts';

export interface ComputerUseStreamEvent {
  type: 'progress' | 'action' | 'vision' | 'book_payload' | 'done';
  step?: number;
  ok?: boolean;
  sent?: boolean;
  desktopOffline?: boolean;
  needsHumanVerification?: boolean;
  text?: string;
  action?: string;
  summary?: string;
  screenshotBase64?: string;
  bookPayload?: Record<string, unknown>;
}

export async function runServerComputerUseStream(opts: {
  goal: string;
  contextText?: string;
  candidateTokens: Array<string | undefined | null>;
  onEvent: (ev: ComputerUseStreamEvent) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const goal = String(opts.goal || '').trim();
  if (!goal) {
    opts.onEvent({ type: 'done', ok: false, summary: '请输入您想让我执行的电脑指令。' });
    return;
  }

  const taskContract = buildJarvisTaskContract(goal);
  const relayStatus = getDesktopRelayStatus(opts.candidateTokens);
  if (!relayStatus.connected) {
    opts.onEvent({
      type: 'done',
      ok: false,
      desktopOffline: true,
      summary: '未检测到本机电脑控制通道在线，请先在右上角「贾维斯 → 控制我的电脑」确认已连接。',
    });
    return;
  }

  // ---------- Stage 0 (0ms Zero-LLM Fast-Path for Single-Shot Mac/WeChat/Chrome/System Commands) ----------
  const fastMatch = matchDeterministicJarvisTool(goal);
  if (fastMatch && (fastMatch.toolName === 'desktop_control' || fastMatch.toolName === 'real_browser_book_import')) {
    const desktopAction =
      fastMatch.toolName === 'real_browser_book_import'
        ? 'real_browser_book_import'
        : String(fastMatch.args.action || '').trim();
    if (desktopAction) {
      opts.onEvent({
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
      const res = await execDesktopRelayAction(opts.candidateTokens, desktopAction, fastMatch.args, 28_000);
      if (!res) {
        opts.onEvent({
          type: 'done',
          ok: false,
          desktopOffline: true,
          summary: '本机电脑控制通道已断开，未能执行。',
        });
        return;
      }
      if (res.ok && typeof res.fileBase64 === 'string' && res.filename) {
        opts.onEvent({ type: 'book_payload', bookPayload: res });
      }
      opts.onEvent({
        type: 'done',
        ok: Boolean(res.ok),
        sent: typeof res.sent === 'boolean' ? res.sent : undefined,
        needsHumanVerification: Boolean(res.needsHumanVerification || res.needsWeChatLogin),
        summary: String(res.summary || res.error || (res.ok ? '已完成' : '未能完成')),
      });
      return;
    }
  }

  // ---------- Stage 1: Server-Side Multimodal Observe -> Plan(Batch) -> Execute Loop ----------
  const MAX_TURNS = 16;
  const history: Array<{ step: number; action: string; args?: Record<string, unknown>; ok: boolean; summary: string }> = [];
  let recoveryAttempts = 0;
  let previewObserved = false;

  for (let step = 1; step <= MAX_TURNS; step++) {
    if (opts.signal?.aborted) {
      opts.onEvent({ type: 'done', ok: false, summary: '已停止执行。' });
      return;
    }

    opts.onEvent({
      type: 'progress',
      step,
      text: step === 1 ? '正在观察屏幕并规划步骤…' : `第 ${step} 步：核对画面与下一步…`,
    });

    const obs = await execDesktopRelayAction(
      opts.candidateTokens,
      'observe_computer',
      { includeScreenshot: true, includeAx: true, maxWidth: 720 },
      12_000,
    );

    if (!obs || !obs.ok) {
      opts.onEvent({
        type: 'done',
        ok: false,
        desktopOffline: !obs,
        summary: String(obs?.error || '暂时无法读取电脑屏幕，已停止执行。'),
      });
      return;
    }

    if (taskContract.domain === 'wechat_official_account') {
      const observedPage = (obs.playwrightPage && typeof obs.playwrightPage === 'object')
        ? obs.playwrightPage as { url?: string; title?: string; textSnippet?: string }
        : {};
      const previewSignals = [
        observedPage.url || '',
        observedPage.title || '',
        observedPage.textSnippet || '',
        typeof obs.frontmostWindowTitle === 'string' ? obs.frontmostWindowTitle : '',
      ].join(' ');
      const successfulEditCount = history.reduce((count, item) => {
        if (!item.ok) return count;
        const matches = String(item.action || '').match(/\b(?:browser_type|mac_type)\b/g);
        return count + (matches?.length || 0);
      }, 0);
      const successfulInteractionCount = history.reduce((count, item) => {
        if (!item.ok) return count;
        const matches = String(item.action || '').match(/\b(?:browser_click|mac_click|mac_hotkey|browser_press_key|browser_type|mac_type)\b/g);
        return count + (matches?.length || 0);
      }, 0);
      const previewPrerequisitesMet = taskContract.requiresTitleAndBodyWrite
        ? successfulEditCount >= 2
        : successfulInteractionCount >= 2;
      if (
        previewPrerequisitesMet &&
        /(?:\bpreview\b|文章预览|预览效果|手机预览|预览页面|二维码预览|扫描.{0,8}预览)/i.test(previewSignals)
      ) {
        previewObserved = true;
      }
    }

    if (typeof obs.screenshotBase64 === 'string' && obs.screenshotBase64.length > 200) {
      opts.onEvent({ type: 'vision', step, screenshotBase64: obs.screenshotBase64 });
    }

    const plan = await planNextAutonomousStep({
      goal,
      contextText: opts.contextText,
      taskContract,
      stepIndex: step,
      history,
      observation: {
        frontmostApp: typeof obs.frontmostApp === 'string' ? obs.frontmostApp : '',
        frontmostWindowTitle: typeof obs.frontmostWindowTitle === 'string' ? obs.frontmostWindowTitle : '',
        chromeActiveTab: (obs.chromeActiveTab as { url?: string; title?: string } | null) || null,
        axElements: Array.isArray(obs.axElements) ? (obs.axElements as any[]) : [],
        playwrightPage: (obs.playwrightPage as any) || null,
        screenshotBase64: typeof obs.screenshotBase64 === 'string' ? obs.screenshotBase64 : null,
      },
    });

    if (plan.speakProgress) {
      opts.onEvent({ type: 'progress', step, text: plan.speakProgress });
    }

    const proposedBatch = Array.isArray(plan.actions) && plan.actions.length > 0 ? plan.actions : plan.nextAction ? [plan.nextAction] : [];
    const validatedBatch = proposedBatch.slice(0, 5).map(validateAutonomousActionItem);
    const rejectedAction = validatedBatch.find((item) => !item.ok);
    if (rejectedAction && !rejectedAction.ok) {
      opts.onEvent({
        type: 'done',
        ok: false,
        needsHumanVerification: true,
        summary: `规划动作未通过安全校验，已暂停：${rejectedAction.reason}`,
      });
      return;
    }
    const batch = validatedBatch.flatMap((item) => item.ok ? [item.value] : []);

    if (taskContract.domain === 'wechat_official_account') {
      const unsupportedDesktopAction = batch.find((item) =>
        ['mac_shell', 'mac_applescript', 'send_wechat_message'].includes(item.action),
      );
      if (unsupportedDesktopAction) {
        opts.onEvent({
          type: 'done',
          ok: false,
          needsHumanVerification: true,
          summary: '公众号文章任务只允许在官方编辑器中操作；已阻止无关的本机脚本或消息发送动作。',
        });
        return;
      }
      const unrequestedPublishAction = !taskContract.publishRequested
        ? batch.find((item) => isPublicSubmissionAction(item, {
            frontmostWindowTitle: typeof obs.frontmostWindowTitle === 'string' ? obs.frontmostWindowTitle : '',
            axElements: Array.isArray(obs.axElements) ? obs.axElements as Array<{ role?: string; label?: string; xPct?: number; yPct?: number }> : [],
            playwrightPage: (obs.playwrightPage as {
              textSnippet?: string;
              elements?: Array<{ ref: string; tag?: string; text?: string; placeholder?: string }>;
            } | null) || null,
          }))
        : undefined;
      if (unrequestedPublishAction) {
        opts.onEvent({
          type: 'done',
          ok: false,
          needsHumanVerification: true,
          summary: '当前任务只要求编辑/保存草稿，已阻止点击发表、群发或提交发布。',
        });
        return;
      }
      const publishBeforePreview = !canSubmitWeChatArticle(taskContract, previewObserved)
        ? batch.find((item) => isPublicSubmissionAction(item, {
            frontmostWindowTitle: typeof obs.frontmostWindowTitle === 'string' ? obs.frontmostWindowTitle : '',
            axElements: Array.isArray(obs.axElements) ? obs.axElements as Array<{ role?: string; label?: string; xPct?: number; yPct?: number }> : [],
            playwrightPage: (obs.playwrightPage as {
              textSnippet?: string;
              elements?: Array<{ ref: string; tag?: string; text?: string; placeholder?: string }>;
            } | null) || null,
          }))
        : undefined;
      if (publishBeforePreview) {
        opts.onEvent({
          type: 'done',
          ok: false,
          needsHumanVerification: true,
          summary: '尚未观察到本轮文章预览；已阻止提前发表或群发。',
        });
        return;
      }
    }

    if (plan.status === 'done' || plan.status === 'need_user_action' || batch.length === 0) {
      if (plan.status === 'done' && taskContract.domain === 'wechat_official_account') {
        const verification = verifyJarvisTaskCompletion(taskContract, {
          frontmostWindowTitle: typeof obs.frontmostWindowTitle === 'string' ? obs.frontmostWindowTitle : '',
          chromeActiveTab: (obs.chromeActiveTab as { url?: string; title?: string } | null) || null,
          playwrightPage: (obs.playwrightPage as {
            url?: string;
            title?: string;
            textSnippet?: string;
            needsLoginOrCaptcha?: boolean;
          } | null) || null,
          actionHistory: history.map((item) => ({
            action: item.action,
            ok: item.ok,
            summary: item.summary,
          })),
          previewObserved,
        });
        if (!verification.verified) {
          opts.onEvent({
            type: 'done',
            ok: false,
            needsHumanVerification: true,
            summary: verification.reason,
          });
          return;
        }
      }
      opts.onEvent({
        type: 'done',
        ok: plan.status === 'done',
        needsHumanVerification: plan.status === 'need_user_action',
        summary: String(plan.finalReport || plan.speakProgress || (plan.status === 'done' ? '已完成。' : '需要您确认一下屏幕。')),
      });
      return;
    }

    let execRes: Record<string, unknown> | null;
    let actionLabel: string;
    if (batch.length > 1) {
      actionLabel = batch.map((a) => a.action).filter((a) => a !== 'wait').join(' → ');
      execRes = await execDesktopRelayAction(
        opts.candidateTokens,
        'batch_actions',
        { actions: batch },
        28_000,
      );
    } else {
      actionLabel = batch[0].action;
      execRes = await execDesktopRelayAction(
        opts.candidateTokens,
        batch[0].action,
        batch[0].args,
        28_000,
      );
    }

    if (execRes?.ok && typeof execRes.fileBase64 === 'string' && execRes.filename) {
      opts.onEvent({ type: 'book_payload', bookPayload: execRes });
    }

    const stepSummary = String(execRes?.summary || execRes?.error || actionLabel);
    const stepOk = execRes?.ok === true;
    history.push({
      step,
      action: actionLabel,
      args: batch.length === 1 ? batch[0].args : { count: batch.length },
      ok: stepOk,
      summary: stepSummary.slice(0, 260),
    });

    opts.onEvent({
      type: 'action',
      step,
      action: actionLabel,
      ok: stepOk,
      summary: stepSummary,
    });

    // Fail closed on non-recoverable failures. Only a single whitelisted navigation/readiness
    // action with a clearly transient error may be replanned; no side-effect action is retried.
    if (!stepOk) {
      if (
        batch.length === 1 &&
        !execRes?.desktopOffline &&
        !execRes?.needsHumanVerification &&
        shouldReplanAfterTransientFailure(batch[0].action, stepSummary, recoveryAttempts)
      ) {
        recoveryAttempts += 1;
        opts.onEvent({
          type: 'progress',
          step,
          text: `第 ${step} 步遇到暂时性问题，正在重新观察并调整方案（${recoveryAttempts}/2）…`,
        });
        continue;
      }
      opts.onEvent({
        type: 'done',
        ok: false,
        needsHumanVerification: Boolean(execRes?.needsHumanVerification),
        desktopOffline: Boolean(execRes?.desktopOffline),
        summary: `第 ${step} 步未完成，已停止后续操作：${stepSummary.slice(0, 180)}`,
      });
      return;
    }
    recoveryAttempts = 0;
    if (opts.signal?.aborted) {
      opts.onEvent({ type: 'done', ok: false, summary: '已收到停止请求，后续操作已终止。' });
      return;
    }
  }

  const last = history[history.length - 1];
  opts.onEvent({
    type: 'done',
    ok: false,
    needsHumanVerification: true,
    summary: last?.summary
      ? `已达到自动操作步数上限（${MAX_TURNS} 步），尚未核验最终目标是否完成。最后一步：${last.summary.slice(0, 140)}`
      : `已达到自动操作步数上限（${MAX_TURNS} 步），尚未核验最终目标是否完成。`,
  });
}
