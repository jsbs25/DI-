/**
 * ONE LIVE INTELLIGENCE — Milestone 11：网络与性能优化
 * server/live-audio/perfMonitor.ts
 *
 * 规格第十一部分落地：
 * - 延迟分项统计：采集 / ASR 首 partial / ASR 最终 / 翻译首出 / 翻译完成 /
 *   TTS 首音频 / 端到端 / 网络 RTT / 缓冲队列长度
 * - WebSocket 长连接：心跳检测、自动重连、请求序号管理、超时处理、
 *   取消过期请求、音频缓冲区上限、并发控制
 * - 禁止因模型处理慢而无限积累音频任务：无法及时处理时明确显示状态，
 *   不静默丢数据（丢弃必计数、必上报、必让调用方知道）
 *
 * 本模块纯 TypeScript、零依赖、零 Node API：不做网络调用、不碰音频硬件，
 * 只做计时、统计与状态机。宿主（wsBridge / Audio Engine 集成层）把真实
 * 事件喂进来，本模块输出指标与健康状态。
 *
 * 与审计报告的对应关系（audit-2026-12-12.md §3 问题 7、§4 F7/F8）：
 * - 旧实现只有 ws_live_connect_ms / first_source_transcript_ms /
 *   first_translated_transcript_ms / first_translated_audio_ms 四个首字指标，
 *   无 ASR final、无端到端、无缓冲队列长度、无丢帧计数；
 * - 客户端 bufferedAmount > 128KB 时静默丢帧、服务端 pendingAudioQueue
 *   满 50 帧丢最旧，均无可见性；WS 重连后会话上下文全丢。
 * 本模块补齐指标口径与丢弃可见性；真正的重连恢复与背压接线由集成层做。
 */

// ---------------------------------------------------------------------------
// 延迟分项
// ---------------------------------------------------------------------------

/** 规格第十一部分要求的 9 个延迟/队列分项（命名与规格原文一一对应）。 */
export type LatencyStage =
  | 'audioCapture' // 采集延迟：麦克风帧到达 → 引擎收到
  | 'asrFirstPartial' // ASR 首 partial 延迟
  | 'asrFinal' // ASR 最终确认延迟
  | 'translationFirstOutput' // 翻译首出延迟
  | 'translationCompletion' // 翻译完成延迟
  | 'ttsFirstAudio' // TTS 首音频延迟
  | 'endToEnd' // 端到端延迟：用户开口 → 译文首音/首字
  | 'networkRtt' // 网络 RTT（WS ping/pong 往返）
  | 'bufferQueueLength'; // 缓冲队列长度（帧数，非毫秒；单独用 observeQueueLength 上报）

/** 单次观测：某一段在某个时刻花了多少毫秒（bufferQueueLength 用帧数）。 */
export interface LatencySample {
  stage: LatencyStage;
  valueMs: number; // bufferQueueLength 时为帧数
  segmentId?: string;
  sessionId?: string;
  at: number; // ms epoch
}

/** 分项统计摘要。p50/p95 只在样本数 ≥ 5 时给出，否则为 null（不编造）。 */
export interface StageStats {
  stage: LatencyStage;
  count: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  p50: number | null;
  p95: number | null;
  last: number | null;
  /** 最近一次超过预算的样本（超预算才记，见 PerfMonitorOptions.budgets）。 */
  overBudgetCount: number;
}

export interface PerfMonitorOptions {
  /** 每分项保留的最大样本数（默认 300，防内存无限增长）。 */
  maxSamplesPerStage?: number;
  /** 各分项的延迟预算（毫秒）。超预算只计数与标记，不丢数据。 */
  budgets?: Partial<Record<LatencyStage, number>>;
}

/** 规格第十五部分验收目标对应的默认预算（目标值，不是实测承诺）。 */
export const DEFAULT_LATENCY_BUDGETS_MS: Record<LatencyStage, number> = {
  audioCapture: 100,
  asrFirstPartial: 500,
  asrFinal: 3000,
  translationFirstOutput: 2500, // 验收目标 P50 ≤ 2.5s
  translationCompletion: 5000, // 验收目标 P95 ≤ 5s（首翻）
  ttsFirstAudio: 2000,
  endToEnd: 5000,
  networkRtt: 300,
  bufferQueueLength: 50, // 帧数；与旧 pendingAudioQueue 上限 50 帧对齐
};

/** 延迟分项统计器：只记数字，不做任何网络/音频操作。 */
export class PerfMonitor {
  private readonly maxSamples: number;
  private readonly budgets: Record<LatencyStage, number>;
  private readonly samples = new Map<LatencyStage, number[]>();
  private readonly overBudget = new Map<LatencyStage, number>();
  private readonly lastAt = new Map<LatencyStage, number>();

  constructor(options: PerfMonitorOptions = {}) {
    this.maxSamples = options.maxSamplesPerStage ?? 300;
    this.budgets = { ...DEFAULT_LATENCY_BUDGETS_MS, ...(options.budgets ?? {}) };
  }

  /** 记录一次观测。valueMs < 0 的样本直接拒绝（不记入统计）。 */
  record(stage: LatencyStage, valueMs: number, meta?: { segmentId?: string; sessionId?: string }): void {
    if (!Number.isFinite(valueMs) || valueMs < 0) return;
    const list = this.samples.get(stage) ?? [];
    list.push(valueMs);
    if (list.length > this.maxSamples) list.shift();
    this.samples.set(stage, list);
    this.lastAt.set(stage, Date.now());
    if (valueMs > this.budgets[stage]) {
      this.overBudget.set(stage, (this.overBudget.get(stage) ?? 0) + 1);
    }
  }

  /** 便捷方法：从 performance.now() 式起点算耗时并记录。 */
  recordSince(stage: LatencyStage, startedAtMs: number): void {
    this.record(stage, Date.now() - startedAtMs);
  }

  /** 缓冲队列长度观测（帧数）。超过预算时同样计入 overBudget。 */
  observeQueueLength(frames: number): void {
    this.record('bufferQueueLength', frames);
  }

  stats(stage: LatencyStage): StageStats {
    const list = [...(this.samples.get(stage) ?? [])].sort((a, b) => a - b);
    const n = list.length;
    const percentile = (p: number): number | null => {
      if (n < 5) return null;
      return list[Math.min(n - 1, Math.floor(p * n))];
    };
    return {
      stage,
      count: n,
      min: n ? list[0] : null,
      max: n ? list[n - 1] : null,
      mean: n ? list.reduce((a, b) => a + b, 0) / n : null,
      p50: percentile(0.5),
      p95: percentile(0.95),
      last: n ? list[n - 1] : null,
      overBudgetCount: this.overBudget.get(stage) ?? 0,
    };
  }

  /** 全部 9 个分项的摘要（无样本的分项 count 为 0，指标为 null，不编造）。 */
  allStats(): StageStats[] {
    const stages: LatencyStage[] = [
      'audioCapture',
      'asrFirstPartial',
      'asrFinal',
      'translationFirstOutput',
      'translationCompletion',
      'ttsFirstAudio',
      'endToEnd',
      'networkRtt',
      'bufferQueueLength',
    ];
    return stages.map((s) => this.stats(s));
  }

  /** 对照规格第十五部分验收目标的逐项判定（只看已有样本，不足 5 个判未验证）。 */
  acceptanceCheck(): Array<{
    stage: LatencyStage;
    target: string;
    verdict: 'pass' | 'fail' | 'unverified';
    detail: string;
  }> {
    const t = (s: LatencyStage) => this.stats(s);
    const check = (
      stage: LatencyStage,
      target: string,
      ok: boolean | null,
      detail: string,
    ): { stage: LatencyStage; target: string; verdict: 'pass' | 'fail' | 'unverified'; detail: string } => ({
      stage,
      target,
      verdict: ok === null ? 'unverified' : ok ? 'pass' : 'fail',
      detail,
    });
    const first = t('translationFirstOutput');
    const e2e = t('endToEnd');
    return [
      check(
        'translationFirstOutput',
        '首翻 P50 ≤ 2500ms',
        first.p50 === null ? null : first.p50 <= 2500,
        first.p50 === null ? `样本不足（${first.count} 个，需 ≥5 个）` : `P50=${first.p50}ms（${first.count} 个样本）`,
      ),
      check(
        'translationFirstOutput',
        '首翻 P95 ≤ 5000ms',
        first.p95 === null ? null : first.p95 <= 5000,
        first.p95 === null ? `样本不足（${first.count} 个，需 ≥5 个）` : `P95=${first.p95}ms（${first.count} 个样本）`,
      ),
      check(
        'endToEnd',
        '端到端 P95 ≤ 5000ms（参考）',
        e2e.p95 === null ? null : e2e.p95 <= 5000,
        e2e.p95 === null ? `样本不足（${e2e.count} 个，需 ≥5 个）` : `P95=${e2e.p95}ms（${e2e.count} 个样本）`,
      ),
    ];
  }

  reset(): void {
    this.samples.clear();
    this.overBudget.clear();
    this.lastAt.clear();
  }
}

// ---------------------------------------------------------------------------
// 有界音频缓冲（带丢弃可见性，替代“静默丢帧”）
// ---------------------------------------------------------------------------

export interface BoundedBufferOptions {
  /** 最大帧数。默认 50，与旧 pendingAudioQueue 上限对齐。 */
  maxFrames?: number;
}

/** 丢弃原因：只记三种，全部上报给调用方，绝不静默。 */
export type DropReason = 'overflow' | 'expired' | 'echo-gated';

export interface DropRecord {
  reason: DropReason;
  frames: number;
  at: number;
}

/**
 * 有界音频帧缓冲。满了丢最旧并计数（与旧行为一致），但每一次丢弃都记
 * 入 dropLog 并可通过 onDrop 回调立即通知宿主，由宿主决定是否向用户
 * 显示“音频积压，正在丢弃”状态。队列长度随时可读，供 PerfMonitor 上报。
 */
export class BoundedAudioBuffer<T> {
  private readonly maxFrames: number;
  private readonly frames: T[] = [];
  private readonly drops: DropRecord[] = [];
  private droppedTotal = 0;
  private readonly onDrop?: (record: DropRecord) => void;

  constructor(options: BoundedBufferOptions = {}, onDrop?: (record: DropRecord) => void) {
    this.maxFrames = options.maxFrames ?? 50;
    this.onDrop = onDrop;
  }

  push(frame: T): { accepted: boolean; dropped: number } {
    let dropped = 0;
    if (this.frames.length >= this.maxFrames) {
      this.frames.shift();
      dropped = 1;
      this.droppedTotal += 1;
      const record: DropRecord = { reason: 'overflow', frames: 1, at: Date.now() };
      this.drops.push(record);
      if (this.drops.length > 100) this.drops.shift();
      this.onDrop?.(record);
    }
    this.frames.push(frame);
    return { accepted: true, dropped };
  }

  /** 按过期规则批量丢弃（宿主按帧时间戳判断过期后调此方法）。 */
  dropExpired(count: number): void {
    if (count <= 0) return;
    const n = Math.min(count, this.frames.length);
    this.frames.splice(0, n);
    this.droppedTotal += n;
    const record: DropRecord = { reason: 'expired', frames: n, at: Date.now() };
    this.drops.push(record);
    if (this.drops.length > 100) this.drops.shift();
    this.onDrop?.(record);
  }

  shift(): T | undefined {
    return this.frames.shift();
  }

  drain(): T[] {
    return this.frames.splice(0, this.frames.length);
  }

  get length(): number {
    return this.frames.length;
  }

  get capacity(): number {
    return this.maxFrames;
  }

  /** 是否已满（宿主据此显示“缓冲积压”状态，而不是等丢帧才发现）。 */
  get isFull(): boolean {
    return this.frames.length >= this.maxFrames;
  }

  /** 积压比例 0–1，供 UI 显示缓冲压力条。 */
  get pressure(): number {
    return this.frames.length / this.maxFrames;
  }

  get droppedFramesTotal(): number {
    return this.droppedTotal;
  }

  get dropLog(): readonly DropRecord[] {
    return this.drops;
  }
}

// ---------------------------------------------------------------------------
// 请求序号 / 超时 / 取消（翻译与推测请求的并发控制）
// ---------------------------------------------------------------------------

export interface PendingRequest {
  seq: number;
  kind: 'translate' | 'transcribe' | 'tts' | 'speculative';
  segmentId?: string;
  startedAt: number;
  timeoutMs: number;
  status: 'pending' | 'done' | 'timeout' | 'cancelled' | 'expired';
}

/**
 * 请求登记表：每个外发请求一个单调递增序号；超时未回即标记 timeout；
 * 旧版本请求在新版本到达时显式取消（cancel），取消的请求即使之后返回
 * 也被拒绝落库（调用方以 status 为准）。解决审计问题 8/9 的并发乱序。
 */
export class RequestRegistry {
  private nextSeq = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  private timedOut = 0;
  private cancelled = 0;

  register(kind: PendingRequest['kind'], timeoutMs: number, segmentId?: string): PendingRequest {
    const req: PendingRequest = {
      seq: this.nextSeq++,
      kind,
      segmentId,
      startedAt: Date.now(),
      timeoutMs,
      status: 'pending',
    };
    this.pending.set(req.seq, req);
    const timer = setTimeout(() => {
      const r = this.pending.get(req.seq);
      if (r && r.status === 'pending') {
        r.status = 'timeout';
        this.timedOut += 1;
        this.pending.delete(req.seq);
        this.timers.delete(req.seq);
      }
    }, timeoutMs);
    // 超时回调不应拖住进程退出（服务端常驻场景下无害，测试场景下必需）。
    if (typeof (timer as unknown as { unref?: unknown }).unref === 'function') {
      (timer as unknown as { unref: () => void }).unref();
    }
    this.timers.set(req.seq, timer);
    return req;
  }

  /** 请求正常返回：只有仍为 pending 的才算完成，超时/取消后返回的一律拒绝。 */
  complete(seq: number): { ok: boolean; reason?: string } {
    const r = this.pending.get(seq);
    if (!r) return { ok: false, reason: 'unknown-or-already-settled' };
    if (r.status !== 'pending') return { ok: false, reason: r.status };
    r.status = 'done';
    this.clearTimer(seq);
    this.pending.delete(seq);
    return { ok: true };
  }

  /** 取消过期请求（新版本到达、会话结束、用户暂停时调用）。 */
  cancel(seq: number, reason: 'superseded' | 'session-ended' | 'user-paused' = 'superseded'): boolean {
    const r = this.pending.get(seq);
    if (!r || r.status !== 'pending') return false;
    r.status = 'cancelled';
    this.cancelled += 1;
    this.clearTimer(seq);
    this.pending.delete(seq);
    void reason;
    return true;
  }

  /** 取消某一段的全部在途请求（段被修正/重翻时调用）。 */
  cancelSegment(segmentId: string): number {
    let n = 0;
    for (const [seq, r] of [...this.pending.entries()]) {
      if (r.segmentId === segmentId && r.status === 'pending') {
        this.cancel(seq);
        n += 1;
      }
    }
    return n;
  }

  /** 取消全部在途请求（会话结束 / 断线时调用），返回被取消的请求。 */
  cancelAll(): PendingRequest[] {
    const out: PendingRequest[] = [];
    for (const [seq, r] of [...this.pending.entries()]) {
      if (r.status === 'pending') {
        this.cancel(seq, 'session-ended');
        out.push(r);
      }
    }
    return out;
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  get timedOutCount(): number {
    return this.timedOut;
  }

  get cancelledCount(): number {
    return this.cancelled;
  }

  private clearTimer(seq: number): void {
    const t = this.timers.get(seq);
    if (t) clearTimeout(t);
    this.timers.delete(seq);
  }
}

// ---------------------------------------------------------------------------
// WebSocket 长连接：心跳、重连、健康状态
// ---------------------------------------------------------------------------

export type LinkState = 'connecting' | 'open' | 'degraded' | 'reconnecting' | 'closed';

export interface LinkHealth {
  state: LinkState;
  /** 自上次收到 pong 以来的毫秒数（null 表示从未收到）。 */
  msSinceLastPong: number | null;
  /** 最近一次 RTT（ping→pong），毫秒；未测过为 null。 */
  lastRttMs: number | null;
  reconnectAttempts: number;
  /** 连续心跳失败次数。 */
  missedHeartbeats: number;
  /** 是否应向用户显示“连接不稳定”状态。 */
  showDegraded: boolean;
}

export interface WsLinkOptions {
  /** 心跳间隔，默认 20000ms（与现有客户端 keepalive 对齐）。 */
  heartbeatIntervalMs?: number;
  /** 连续几次心跳无回应即判 degraded，默认 2 次。 */
  missedHeartbeatLimit?: number;
  /** 重连退避基数，默认 700ms（与现有 700×1.65^n 对齐）。 */
  reconnectBaseMs?: number;
  /** 重连退避倍率，默认 1.65。 */
  reconnectFactor?: number;
  /** 重连间隔上限，默认 8000ms（与现有上限对齐）。 */
  reconnectMaxMs?: number;
  /** 最大重连次数；达到后状态置 closed 并通知宿主（不无限重试）。默认 10。 */
  maxReconnectAttempts?: number;
}

/**
 * WS 长连接状态机（纯逻辑，不持有真实 socket，由宿主注入收发函数）。
 * 宿主职责：定时调 tick() 发 ping；收到 pong 调 onPong()；断线调
 * onDisconnected()；重连成功调 onReconnected()。本模块只算状态与退避，
 * 不直接操作网络——避免与现有 wsBridge 的重连逻辑抢控制权。
 */
export class WsLinkManager {
  private readonly opts: Required<WsLinkOptions>;
  private state: LinkState = 'connecting';
  private lastPongAt: number | null = null;
  private lastPingAt: number | null = null;
  private lastRttMs: number | null = null;
  private missed = 0;
  private reconnectAttempts = 0;
  private readonly onStateChange?: (state: LinkState) => void;

  constructor(options: WsLinkOptions = {}, onStateChange?: (state: LinkState) => void) {
    this.opts = {
      heartbeatIntervalMs: options.heartbeatIntervalMs ?? 20000,
      missedHeartbeatLimit: options.missedHeartbeatLimit ?? 2,
      reconnectBaseMs: options.reconnectBaseMs ?? 700,
      reconnectFactor: options.reconnectFactor ?? 1.65,
      reconnectMaxMs: options.reconnectMaxMs ?? 8000,
      maxReconnectAttempts: options.maxReconnectAttempts ?? 10,
    };
    this.onStateChange = onStateChange;
  }

  private setState(s: LinkState): void {
    if (this.state !== s) {
      this.state = s;
      this.onStateChange?.(s);
    }
  }

  /** 连接已建立（握手完成）。 */
  onConnected(): void {
    this.reconnectAttempts = 0;
    this.missed = 0;
    this.setState('open');
  }

  /** 宿主发 ping 时调用（记录发出时间，供 RTT 计算）。 */
  onPingSent(at = Date.now()): void {
    this.lastPingAt = at;
  }

  /** 收到 pong：算 RTT，清零 missed，degraded 时恢复 open。 */
  onPong(at = Date.now()): void {
    if (this.lastPingAt !== null) this.lastRttMs = at - this.lastPingAt;
    this.lastPongAt = at;
    this.missed = 0;
    if (this.state === 'degraded') this.setState('open');
  }

  /**
   * 宿主心跳定时器每次触发时调用：距上次 pong 超过一个心跳间隔即记一次
   * missed；连续 missed 达上限即判 degraded（UI 应显示“连接不稳定”）。
   * 返回 true 表示本次心跳应发 ping。
   */
  tick(now = Date.now()): boolean {
    if (this.state === 'closed' || this.state === 'reconnecting') return false;
    if (this.lastPongAt !== null && now - this.lastPongAt > this.opts.heartbeatIntervalMs) {
      this.missed += 1;
      if (this.missed >= this.opts.missedHeartbeatLimit && this.state === 'open') {
        this.setState('degraded');
      }
    }
    return true;
  }

  /** 断线：进入重连态，返回本次应等待的退避毫秒数；超最大次数则 closed。 */
  onDisconnected(): { shouldRetry: boolean; backoffMs: number } {
    this.reconnectAttempts += 1;
    if (this.reconnectAttempts > this.opts.maxReconnectAttempts) {
      this.setState('closed');
      return { shouldRetry: false, backoffMs: 0 };
    }
    this.setState('reconnecting');
    const backoff = Math.min(
      this.opts.reconnectMaxMs,
      Math.round(this.opts.reconnectBaseMs * Math.pow(this.opts.reconnectFactor, this.reconnectAttempts - 1)),
    );
    return { shouldRetry: true, backoffMs: backoff };
  }

  /** 重连成功后由宿主调用（恢复 open；注意：会话上下文恢复本身是集成层的事，本模块只管连接态）。 */
  onReconnected(): void {
    this.onConnected();
  }

  /** 宿主主动关闭。 */
  close(): void {
    this.setState('closed');
  }

  health(now = Date.now()): LinkHealth {
    return {
      state: this.state,
      msSinceLastPong: this.lastPongAt === null ? null : now - this.lastPongAt,
      lastRttMs: this.lastRttMs,
      reconnectAttempts: this.reconnectAttempts,
      missedHeartbeats: this.missed,
      showDegraded: this.state === 'degraded' || this.state === 'reconnecting',
    };
  }

  get currentState(): LinkState {
    return this.state;
  }
}

// ---------------------------------------------------------------------------
// 会话健康总览：把指标 + 链路 + 丢弃汇总成一个可向用户显示的状态
// ---------------------------------------------------------------------------

export type SessionHealthStatus =
  | 'healthy' // 一切正常
  | 'slow' // 某分项持续超预算，但数据完整
  | 'backpressured' // 缓冲积压 / 丢帧发生，数据可能缺失
  | 'degraded-link' // 链路不稳定（心跳丢失 / 重连中）
  | 'offline'; // 链路已断且不再重试

export interface SessionHealthSnapshot {
  status: SessionHealthStatus;
  /** 面向用户的状态文案（中文），由 UI 直接显示，禁止静默。 */
  message: string;
  latency: StageStats[];
  link: LinkHealth;
  droppedFrames: number;
  pendingRequests: number;
  timedOutRequests: number;
}

/**
 * 健康总览：宿主每 1–2 秒调一次 snapshot()，把结果推给前端状态条。
 * 判定顺序：offline > degraded-link > backpressured > slow > healthy。
 * 注意：本模块只做判定与文案，不决定降级策略（降级由集成层按 Boss 配置做）。
 */
export function summarizeHealth(input: {
  monitor: PerfMonitor;
  link: WsLinkManager;
  audioBuffer: BoundedAudioBuffer<unknown>;
  requests: RequestRegistry;
}): SessionHealthSnapshot {
  const link = input.link.health();
  const latency = input.monitor.allStats();
  const dropped = input.audioBuffer.droppedFramesTotal;
  const slowStages = latency.filter((s) => s.overBudgetCount > 0).map((s) => s.stage);

  let status: SessionHealthStatus = 'healthy';
  let message = '运行正常';
  if (link.state === 'closed') {
    status = 'offline';
    message = '连接已断开，请检查网络后重新开始';
  } else if (link.showDegraded) {
    status = 'degraded-link';
    message = '网络连接不稳定，正在尝试恢复，翻译可能延迟';
  } else if (dropped > 0 || input.audioBuffer.pressure > 0.8) {
    status = 'backpressured';
    message = `音频处理跟不上，已丢弃 ${dropped} 帧音频，译文可能缺字`;
  } else if (slowStages.length > 0) {
    status = 'slow';
    message = `响应变慢（${slowStages.join('、')} 超出预算），翻译仍在进行`;
  }

  return {
    status,
    message,
    latency,
    link,
    droppedFrames: dropped,
    pendingRequests: input.requests.pendingCount,
    timedOutRequests: input.requests.timedOutCount,
  };
}
