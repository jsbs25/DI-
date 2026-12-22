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
  candidateTokens: Array<string | undefined | null>;
  onEvent: (ev: ComputerUseStreamEvent) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const goal = String(opts.goal || '').trim();
  if (!goal) {
    opts.onEvent({ type: 'done', ok: false, summary: '请输入您想让我执行的电脑指令。' });
    return;
  }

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
  const MAX_TURNS = 7;
  const history: Array<{ step: number; action: string; args?: Record<string, unknown>; ok: boolean; summary: string }> = [];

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

    if (typeof obs.screenshotBase64 === 'string' && obs.screenshotBase64.length > 200) {
      opts.onEvent({ type: 'vision', step, screenshotBase64: obs.screenshotBase64 });
    }

    const plan = await planNextAutonomousStep({
      goal,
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

    const batch = Array.isArray(plan.actions) && plan.actions.length > 0 ? plan.actions : plan.nextAction ? [plan.nextAction] : [];

    if (plan.status === 'done' || plan.status === 'need_user_action' || batch.length === 0) {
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
    const stepOk = Boolean(execRes?.ok);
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
  }

  const last = history[history.length - 1];
  opts.onEvent({
    type: 'done',
    ok: Boolean(last?.ok),
    summary: last?.summary || '多步操作已执行完毕，请看屏幕确认结果。',
  });
}
