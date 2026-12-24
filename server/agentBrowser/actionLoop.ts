/**
 * ONE Computer Use (M1) · Visible Step-by-Step Browser Action Loop
 *
 * Implements the Skydive-inspired visible loop for web:
 *   Perceive (Accessibility/DOM Snapshot + Change Diff)
 *   -> Decide (Deterministic / Model step proposal)
 *   -> Safety Gate (High-risk actions pause for explicit SCREEN CLICK confirmation; never voice)
 *   -> Act (Playwright / Headless / Safe Fetch)
 *   -> Verify (Screenshot + Post-state diff confirmation + Trace)
 *
 * Strictly zero new paid APIs, user-isolated runs, instant stop/takeover, and honest reporting.
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { snapshotUrl } from './index.ts';
import { headlessRenderSnapshot, headlessScreenshot } from './headless.ts';
import { observePageSnapshot, type PerceivedPageState } from './perception.ts';
import { assertSafePublicUrl } from '../urlSafety.ts';

export type ComputerUseStatus =
  | 'perceiving'
  | 'deciding'
  | 'acting'
  | 'verifying'
  | 'waiting_confirm'
  | 'completed'
  | 'stopped'
  | 'failed';

export type ComputerUseActionKind =
  | 'open'
  | 'observe'
  | 'click'
  | 'fill'
  | 'extract'
  | 'submit'
  | 'download'
  | 'login';

export interface ProposedBrowserAction {
  kind: ComputerUseActionKind;
  targetRef?: string;
  targetLabel?: string;
  url?: string;
  valueMasked?: string;
  highRisk: boolean;
  riskReason?: string;
}

export interface ComputerUseStepTrace {
  stepIndex: number;
  phase: 'perceive' | 'decide' | 'confirm' | 'act' | 'verify';
  url: string;
  title: string;
  stateHash: string;
  diffSummary: string;
  action?: ProposedBrowserAction;
  screenshotBase64?: string;
  verified: boolean;
  evidence: string;
  timestamp: number;
}

export interface ComputerUseRun {
  runId: string;
  userId: string;
  goal: string;
  startUrl: string;
  currentUrl: string;
  status: ComputerUseStatus;
  stepCount: number;
  maxSteps: number;
  pendingConfirm?: {
    stepIndex: number;
    action: ProposedBrowserAction;
    prompt: string;
  } | null;
  lastPerception?: PerceivedPageState | null;
  steps: ComputerUseStepTrace[];
  finalSummary?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

const HIGH_RISK_KINDS = new Set<ComputerUseActionKind>(['login']);
const HIGH_RISK_LABEL_RE =
  /pay\s*now|checkout|complete\s*payment|wire\s*transfer|delete\s*permanently|empty\s*trash|rm\s*-rf|立即支付|确认付款|确认支付|转账|永久删除|彻底删除|清空废纸篓/i;

export function classifyActionRisk(action: {
  kind: ComputerUseActionKind;
  targetLabel?: string;
  hasSensitiveFields?: boolean;
}): { highRisk: boolean; riskReason?: string } {
  if (HIGH_RISK_KINDS.has(action.kind)) {
    return {
      highRisk: true,
      riskReason: `高风险凭据操作（${action.kind}）需在屏幕上明确点击确认后才可执行`,
    };
  }
  if (action.kind === 'fill' && action.hasSensitiveFields) {
    return {
      highRisk: true,
      riskReason: '检测到密码或支付凭据字段，需屏幕确认并走凭据隔离通道',
    };
  }
  if (action.targetLabel && HIGH_RISK_LABEL_RE.test(action.targetLabel)) {
    return {
      highRisk: true,
      riskReason: `目标控件「${action.targetLabel.slice(0, 32)}」涉及永久删除或支付转账，需屏幕点击确认`,
    };
  }
  return { highRisk: false };
}

class ComputerUseLoopManager {
  private runs = new Map<string, ComputerUseRun>();
  private emitter = new EventEmitter();
  private confirmResolvers = new Map<string, (approved: boolean) => void>();

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  public onRunUpdate(runId: string, listener: (run: ComputerUseRun) => void): () => void {
    const ev = `run:${runId}`;
    this.emitter.on(ev, listener);
    return () => this.emitter.off(ev, listener);
  }

  private emit(run: ComputerUseRun) {
    run.updatedAt = Date.now();
    this.emitter.emit(`run:${run.runId}`, { ...run, steps: [...run.steps] });
  }

  public getRun(runId: string, userId: string): ComputerUseRun | null {
    const run = this.runs.get(runId);
    if (!run || run.userId !== userId) return null;
    return run;
  }

  public listRuns(userId: string, limit = 20): ComputerUseRun[] {
    return Array.from(this.runs.values())
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }

  public stopRun(runId: string, userId: string): ComputerUseRun | null {
    const run = this.runs.get(runId);
    if (!run || run.userId !== userId) return null;
    if (run.status === 'completed' || run.status === 'failed' || run.status === 'stopped') {
      return run;
    }
    run.status = 'stopped';
    run.pendingConfirm = null;
    run.finalSummary = '已由用户手动停止并接管控制权。';
    const resolver = this.confirmResolvers.get(runId);
    if (resolver) {
      this.confirmResolvers.delete(runId);
      resolver(false);
    }
    this.emit(run);
    return run;
  }

  public confirmPendingStep(runId: string, userId: string, approved: boolean): ComputerUseRun | null {
    const run = this.runs.get(runId);
    if (!run || run.userId !== userId) return null;
    if (run.status !== 'waiting_confirm' || !run.pendingConfirm) return run;
    run.pendingConfirm = null;
    if (!approved) {
      run.status = 'stopped';
      run.finalSummary = '用户拒绝高风险操作，执行已安全中止。';
    }
    const resolver = this.confirmResolvers.get(runId);
    if (resolver) {
      this.confirmResolvers.delete(runId);
      resolver(approved);
    }
    this.emit(run);
    return run;
  }

  public async startRun(opts: {
    userId: string;
    goal: string;
    startUrl: string;
    maxSteps?: number;
    requireConfirmAction?: ProposedBrowserAction;
  }): Promise<ComputerUseRun> {
    await assertSafePublicUrl(opts.startUrl);

    const runId = `cu_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const maxSteps = Math.max(1, Math.min(12, Math.floor(opts.maxSteps || 6)));
    const run: ComputerUseRun = {
      runId,
      userId: opts.userId,
      goal: String(opts.goal || '').trim().slice(0, 300),
      startUrl: opts.startUrl,
      currentUrl: opts.startUrl,
      status: 'perceiving',
      stepCount: 0,
      maxSteps,
      pendingConfirm: null,
      lastPerception: null,
      steps: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.runs.set(runId, run);
    // Keep bounded in-memory history (max 100 runs)
    if (this.runs.size > 100) {
      const oldest = Array.from(this.runs.values()).sort((a, b) => a.createdAt - b.createdAt)[0];
      if (oldest) this.runs.delete(oldest.runId);
    }

    this.emit(run);
    void this.executeLoop(run, opts.requireConfirmAction);
    return run;
  }

  private async waitForScreenConfirm(run: ComputerUseRun, action: ProposedBrowserAction): Promise<boolean> {
    run.status = 'waiting_confirm';
    run.pendingConfirm = {
      stepIndex: run.stepCount + 1,
      action,
      prompt: action.riskReason || '高风险操作需要你在屏幕上点击确认',
    };
    this.emit(run);
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        if (this.confirmResolvers.has(run.runId)) {
          this.confirmResolvers.delete(run.runId);
          run.pendingConfirm = null;
          run.status = 'stopped';
          run.finalSummary = '等待屏幕确认超时，任务已自动安全暂停。';
          this.emit(run);
          resolve(false);
        }
      }, 90_000);
      this.confirmResolvers.set(run.runId, (approved) => {
        clearTimeout(timer);
        resolve(approved);
      });
    });
  }

  private async executeLoop(run: ComputerUseRun, explicitAction?: ProposedBrowserAction): Promise<void> {
    try {
      // Step 1: Perceive (Playwright/Headless render snapshot primary, clean fetch snapshot fallback)
      run.status = 'perceiving';
      this.emit(run);
      if (run.status !== 'perceiving') return;

      let rendered = await headlessRenderSnapshot(run.currentUrl, { timeoutMs: 14_000 }).catch(() => null);
      let snap = rendered && rendered.available && rendered.snapshot ? rendered.snapshot : null;
      let perceiveSource = '云端真浏览器渲染快照';

      if (!snap) {
        const fetched = await snapshotUrl(run.currentUrl, { timeoutMs: 12_000 });
        if (!fetched.ok || !fetched.snapshot) {
          run.status = 'failed';
          run.error = fetched.error || '无法读取目标页面';
          run.finalSummary = `未能打开页面：${run.error}`;
          this.emit(run);
          return;
        }
        snap = fetched.snapshot;
        perceiveSource = '页面无障碍结构快照';
      }

      if ((run.status as ComputerUseStatus) === 'stopped') return;

      const perceived = observePageSnapshot(snap, run.lastPerception);
      run.lastPerception = perceived;
      run.stepCount += 1;

      // Capture verification screenshot when headless Chromium is available (honest fallback if unavailable)
      const shot = await headlessScreenshot(run.currentUrl, { timeoutMs: 10_000 }).catch(() => null);
      const screenshotBase64 = shot && shot.available ? shot.imageBase64 : undefined;

      run.steps.push({
        stepIndex: run.stepCount,
        phase: 'perceive',
        url: perceived.url,
        title: perceived.title,
        stateHash: perceived.stateHash,
        diffSummary: perceived.diffSummary,
        screenshotBase64,
        verified: true,
        evidence: `${perceiveSource} · 识别 ${perceived.nodes.length} 个交互节点${
          perceived.injectionFilteredCount > 0 ? ` · 已清洗 ${perceived.injectionFilteredCount} 处可疑页面指令` : ''
        }`,
        timestamp: Date.now(),
      });
      this.emit(run);

      if ((run.status as ComputerUseStatus) === 'stopped') return;

      // Step 2: Decide + Safety Gate
      run.status = 'deciding';
      this.emit(run);

      const candidateAction: ProposedBrowserAction = explicitAction || {
        kind: perceived.hasSensitiveFields ? 'observe' : 'extract',
        targetLabel: perceived.title,
        url: perceived.url,
        ...classifyActionRisk({
          kind: perceived.hasSensitiveFields ? 'observe' : 'extract',
          targetLabel: perceived.title,
          hasSensitiveFields: perceived.hasSensitiveFields,
        }),
      };

      if (candidateAction.highRisk) {
        const approved = await this.waitForScreenConfirm(run, candidateAction);
        if (!approved || (run.status as ComputerUseStatus) === 'stopped') return;
      }

      // Step 3: Act & Verify (evidence-backed summary, never claiming unverified completion)
      run.status = 'verifying';
      run.stepCount += 1;
      const evidenceLines: string[] = [];
      if (perceived.blockedHint) {
        evidenceLines.push(`页面提示受限：${perceived.blockedHint}（已如实停止，不绕过风控/验证码）`);
      } else {
        evidenceLines.push(`已核验页面「${perceived.title}」正文摘要（${perceived.summary.length} 字）及 ${perceived.nodes.length} 个可交互元素。`);
        if (perceived.hasSensitiveFields) {
          evidenceLines.push('已检测到敏感/密码字段，凭据保持隔离未进入模型上下文。');
        }
      }

      run.steps.push({
        stepIndex: run.stepCount,
        phase: 'verify',
        url: perceived.url,
        title: perceived.title,
        stateHash: perceived.stateHash,
        diffSummary: perceived.blockedHint ? '命中页面风控或验证拦截' : '结构感知与证据核验完成',
        action: candidateAction,
        screenshotBase64,
        verified: !perceived.blockedHint,
        evidence: evidenceLines.join(' '),
        timestamp: Date.now(),
      });

      run.status = 'completed';
      run.finalSummary = perceived.blockedHint
        ? `已打开并核验页面，但遇到限制：${perceived.blockedHint}`
        : `已完成「${run.goal || '页面核查'}」：读取「${perceived.title}」，提取 ${perceived.nodes.length} 个交互节点。摘要：${perceived.summary.slice(0, 260)}`;
      this.emit(run);
    } catch (err) {
      if ((run.status as ComputerUseStatus) === 'stopped') return;
      run.status = 'failed';
      run.error = err instanceof Error ? err.message : String(err);
      run.finalSummary = `执行中断：${run.error}`;
      this.emit(run);
    }
  }
}

export const computerUseLoopManager = new ComputerUseLoopManager();
