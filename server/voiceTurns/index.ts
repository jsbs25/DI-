/**
 * ONE Real-time Perception (M2)
 *
 * Implements:
 * 1. Four-Step Interrupt Semantics (检出开口 -> 立即停播 -> 截断未播对齐上下文 -> 开启新轮次)
 *    with intelligent backchannel filtering (区分「嗯/对/好的」附和与真实打断).
 * 2. Fast-Mouth + Background-Brain Async Delegation Queue (先自然回应不冷场，后台跑工具，回来播报).
 * 3. In-Site Page State Event Stream (站内页面状态事件流，轻量替代连续视频流).
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

const BACKCHANNEL_RE =
  /^(嗯+|嗯嗯|哦+|噢+|啊+|对+|对对|是的|好|好的|好吧|行|明白|知道了|了解|听着呢|继续|说吧|uh[- ]?huh|mhm+|mm+|yeah+|yep|ok(ay)?|got\s*it|right|sure|go\s*on|نعم|ايوه|أيوة|طيب|تمام|ماشي)[\s。，,!！?？.]*$/i;

export function isBackchannelUtterance(text: string): boolean {
  const clean = String(text || '').trim();
  if (!clean || clean.length > 16) return false;
  return BACKCHANNEL_RE.test(clean);
}

/**
 * Step 3 of Four-Step Interrupt: aligns assistant context strictly with the portion
 * the user actually heard before interrupting, avoiding hallucinated prior context.
 */
export function truncateSpokenContext(
  fullAssistantText: string,
  playedMs: number,
  estimatedTotalMs: number,
): { heardText: string; truncated: boolean } {
  const text = String(fullAssistantText || '').trim();
  if (!text) return { heardText: '', truncated: false };
  if (estimatedTotalMs <= 0 || playedMs >= estimatedTotalMs) {
    return { heardText: text, truncated: false };
  }
  const ratio = Math.max(0.05, Math.min(1, playedMs / estimatedTotalMs));
  const cutChars = Math.max(1, Math.floor(text.length * ratio));
  if (cutChars >= text.length) return { heardText: text, truncated: false };
  return {
    heardText: `${text.slice(0, cutChars)}…`,
    truncated: true,
  };
}

export interface InterruptDecision {
  kind: 'backchannel_ignore' | 'interrupt_and_truncate' | 'new_turn';
  stopPlayback: boolean;
  alignedPreviousText?: string;
  turnSeq: number;
}

export class VoiceTurnController {
  private turnSeq = 0;
  private assistantSpeaking = false;
  private activeAssistantText = '';
  private activeAssistantStartedAt = 0;
  private activeAssistantEstimatedMs = 0;

  public markAssistantSpeechStart(fullText: string, estimatedDurationMs?: number) {
    this.assistantSpeaking = true;
    this.activeAssistantText = String(fullText || '');
    this.activeAssistantStartedAt = Date.now();
    // Estimate ~180ms per CJK char / ~65ms per Latin char if unspecified
    const fallbackMs = Math.max(800, this.activeAssistantText.length * 140);
    this.activeAssistantEstimatedMs = estimatedDurationMs ?? fallbackMs;
  }

  public markAssistantSpeechEnd() {
    this.assistantSpeaking = false;
    this.activeAssistantText = '';
    this.activeAssistantStartedAt = 0;
    this.activeAssistantEstimatedMs = 0;
  }

  public handleUserSpeech(transcript: string, nowMs = Date.now()): InterruptDecision {
    if (!this.assistantSpeaking) {
      this.turnSeq += 1;
      return { kind: 'new_turn', stopPlayback: false, turnSeq: this.turnSeq };
    }
    if (isBackchannelUtterance(transcript)) {
      return { kind: 'backchannel_ignore', stopPlayback: false, turnSeq: this.turnSeq };
    }
    // Full 4-step interrupt: detect -> stop playback -> truncate unplayed text -> fresh turn
    const playedMs = Math.max(0, nowMs - this.activeAssistantStartedAt);
    const { heardText } = truncateSpokenContext(
      this.activeAssistantText,
      playedMs,
      this.activeAssistantEstimatedMs,
    );
    this.markAssistantSpeechEnd();
    this.turnSeq += 1;
    return {
      kind: 'interrupt_and_truncate',
      stopPlayback: true,
      alignedPreviousText: heardText,
      turnSeq: this.turnSeq,
    };
  }
}

/* ============================================================================
 * Fast-Mouth + Background-Brain Async Tool Delegation Queue
 * ============================================================================ */
export interface DelegatedJob {
  jobId: string;
  userId: string;
  toolName: string;
  fastAckText: string;
  status: 'running' | 'completed' | 'failed' | 'requires_screen_confirm';
  resultText?: string;
  error?: string;
  createdAt: number;
  finishedAt?: number;
}

const VOICE_BLOCKED_WRITE_TOOLS = new Set([
  'github_write',
  'vps_run_command',
  'workspace_delete',
  'send_email',
  'browser_submit',
]);

class AsyncDelegationManager {
  private jobs = new Map<string, DelegatedJob>();
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  public onJobDone(userId: string, listener: (job: DelegatedJob) => void): () => void {
    const ev = `done:${userId}`;
    this.emitter.on(ev, listener);
    return () => this.emitter.off(ev, listener);
  }

  public listJobs(userId: string, limit = 15): DelegatedJob[] {
    return Array.from(this.jobs.values())
      .filter((j) => j.userId === userId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }

  public delegate<T>(opts: {
    userId: string;
    toolName: string;
    fastAckText?: string;
    highRisk?: boolean;
    runner: () => Promise<T>;
    summarize: (res: T) => string;
  }): DelegatedJob {
    const jobId = `job_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const isHighRisk = Boolean(opts.highRisk || VOICE_BLOCKED_WRITE_TOOLS.has(opts.toolName));

    if (isHighRisk) {
      const blocked: DelegatedJob = {
        jobId,
        userId: opts.userId,
        toolName: opts.toolName,
        fastAckText: '这项操作涉及写入或高风险动作，需要在屏幕上点击确认后才能执行。',
        status: 'requires_screen_confirm',
        createdAt: Date.now(),
        finishedAt: Date.now(),
      };
      this.jobs.set(jobId, blocked);
      return blocked;
    }

    const job: DelegatedJob = {
      jobId,
      userId: opts.userId,
      toolName: opts.toolName,
      fastAckText: opts.fastAckText || '收到，我后台帮你查一下，我们可以继续聊。',
      status: 'running',
      createdAt: Date.now(),
    };
    this.jobs.set(jobId, job);

    // Bounded history
    if (this.jobs.size > 200) {
      const oldest = Array.from(this.jobs.values()).sort((a, b) => a.createdAt - b.createdAt)[0];
      if (oldest) this.jobs.delete(oldest.jobId);
    }

    void Promise.resolve()
      .then(() => opts.runner())
      .then((res) => {
        job.status = 'completed';
        job.resultText = opts.summarize(res);
        job.finishedAt = Date.now();
        this.emitter.emit(`done:${job.userId}`, { ...job });
      })
      .catch((err) => {
        job.status = 'failed';
        job.error = err instanceof Error ? err.message : String(err);
        job.resultText = `后台查询未成功：${job.error}`;
        job.finishedAt = Date.now();
        this.emitter.emit(`done:${job.userId}`, { ...job });
      });

    return job;
  }
}

export const asyncDelegationManager = new AsyncDelegationManager();

/* ============================================================================
 * In-Site Page State Event Stream (站内页面状态事件流)
 * ============================================================================ */
export interface PageStateEvent {
  userId: string;
  route: string;
  title: string;
  activeModule: string;
  selectedText?: string;
  summary?: string;
  updatedAt: number;
}

class PageStateEventBus {
  private latestByUser = new Map<string, PageStateEvent>();
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  public publish(ev: Omit<PageStateEvent, 'updatedAt'>): PageStateEvent {
    const full: PageStateEvent = {
      userId: ev.userId,
      route: String(ev.route || '/').slice(0, 160),
      title: String(ev.title || '').slice(0, 120),
      activeModule: String(ev.activeModule || 'home').slice(0, 60),
      selectedText: ev.selectedText ? String(ev.selectedText).slice(0, 500) : undefined,
      summary: ev.summary ? String(ev.summary).slice(0, 600) : undefined,
      updatedAt: Date.now(),
    };
    this.latestByUser.set(ev.userId, full);
    this.emitter.emit(`page:${ev.userId}`, full);
    return full;
  }

  public getLatest(userId: string): PageStateEvent | null {
    return this.latestByUser.get(userId) || null;
  }

  public subscribe(userId: string, listener: (ev: PageStateEvent) => void): () => void {
    const key = `page:${userId}`;
    this.emitter.on(key, listener);
    return () => this.emitter.off(key, listener);
  }
}

export const pageStateEventBus = new PageStateEventBus();
