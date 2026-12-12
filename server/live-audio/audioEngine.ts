/**
 * ONE LIVE INTELLIGENCE — Milestone 2: One Audio Engine (server side).
 *
 * 规格第二部分：持续采集、不因短暂停顿重建会话、统一 PCM16@16kHz、
 * 重采样、缓冲管理、丢音检测、网络中断与会话恢复、设备切换、输入状态监控。
 *
 * 定位（与审计结论一致）：
 * - 客户端采集底座继续复用 `src/services/interpreter/audioEngine.ts`
 *   （getUserMedia 约束、DSP 链、AudioWorklet 20ms/320 采样 PCM16@16kHz、
 *   ScriptProcessor 兜底），本文件不重写它、不改它。
 * - 本引擎是服务端对应层：消费客户端已按线协议发来的帧
 *   `[0x01=AUTO | 0x02=A | 0x03=B][PCM16 LE @ 16kHz]`（见 `pushWireFrame`），
 *   以及 LiveKit 边车等其它来源的 PCM（见 `pushPcm16`，任意采样率进来都
 *   在这里统一重采样到 16kHz）。
 * - 重活（ASR 解码）不在本引擎里做：ASR 跑在独立 sidecar 进程
 *   （`server/live-audio/asr/`），相当于“采集放独立工作线程”思想在
 *   服务端的对应实现——本引擎每帧只做 O(帧长) 的轻量工作，绝不阻塞
 *   事件循环。
 *
 * 审计对应修复（见 audit-2026-12-12.md）：
 * - 问题 7（缓冲积压静默丢帧）：队列长度、丢帧计数、缺口事件全部上报，
 *   不再静默丢。
 * - 问题 10（TTS 回声回路）：播放窗口内上行进入回声门（`setPlaybackActive`），
 *   门内帧不进 ASR，按 `echoGatedFrames` 计数；不悄悄把回声喂给模型。
 * - F8（无会话恢复）：网络中断后保留恢复缓冲，恢复时按原序号续接，
 *   `sessionId` 不变、不断句、不丢已确认段。
 * - 问题 6（150ms 静默误切句）：本引擎不做断句——断句是 M4
 *   Semantic Segment Manager 的事；这里只提供 VAD/能量输入状态，
 *   绝不因短暂停顿重建会话或切段。
 */

export const TARGET_SAMPLE_RATE = 16000;
export const FRAME_SAMPLES = 320; // 20ms @ 16kHz
export const FRAME_MS = 20;

export const WIRE_CHANNEL_AUTO = 0x01;
export const WIRE_CHANNEL_A = 0x02;
export const WIRE_CHANNEL_B = 0x03;

export type AudioChannel = 'AUTO' | 'A' | 'B';
export type EngineState = 'idle' | 'capturing' | 'interrupted' | 'recovering' | 'closed';
export type InputActivity = 'unknown' | 'silent' | 'speech';

export interface AudioFrame {
  /** 全局递增序号：恢复续接时保持连续，ASR 层用它排重/排序。 */
  sequenceNumber: number;
  /** 20ms PCM16 @ 16kHz 单声道。 */
  pcm: Int16Array;
  /** 通道字节来源（客户端线协议 0x01/0x02/0x03）。 */
  channel: AudioChannel;
  /** 客户端时间戳（ms epoch），缺失时用服务端收到时间。 */
  timestampMs: number;
  /** 采集设备标识（用于设备切换追踪；无则为 'default'）。 */
  deviceId: string;
  /** 帧内 RMS（0..1），供输入状态监控与回声门使用。 */
  rms: number;
  /** true = 播放窗口内被回声门拦下的帧（未进 ASR）。 */
  echoGated: boolean;
}

export interface PushMeta {
  sampleRate?: number;
  timestampMs?: number;
  deviceId?: string;
  channel?: AudioChannel;
}

export interface EngineOptions {
  channel?: AudioChannel;
  /** 恢复缓冲：网络中断期间最多保留多少毫秒音频（默认 2000ms）。 */
  recoveryBufferMs?: number;
  /** 主队列最多帧数；超限丢最旧并计数（默认 250 帧 = 5 秒）。 */
  maxQueueFrames?: number;
  /** 回声门缓冲上限（默认 500ms）；超限的门内帧按 stale 丢弃并计数。 */
  echoGateBufferMs?: number;
  /** 判定“缺口”的时间阈值（默认 100ms）：两帧时间戳差超过它即记一次 gap。 */
  gapThresholdMs?: number;
  /** 能量门限：RMS 低于它判静音（默认 0.02）。 */
  silenceRms?: number;
}

export type EngineEvent =
  | { type: 'frame'; frame: AudioFrame }
  | { type: 'state'; state: EngineState; previous: EngineState }
  | { type: 'gap'; missingMs: number; atSequenceNumber: number }
  | { type: 'dropped'; count: number; reason: 'queue-overflow' | 'echo-gate-stale' | 'interrupted-overflow' }
  | { type: 'device-switch'; deviceId: string; previousDeviceId: string }
  | { type: 'input'; activity: InputActivity; rms: number; clipping: boolean };

export interface EngineStats {
  sessionId: string;
  state: EngineState;
  deviceId: string;
  sequenceNumber: number;
  queuedFrames: number;
  queueCapacityFrames: number;
  /** 自会话开始丢弃的帧总数（含原因明细）。 */
  droppedFrames: number;
  droppedByReason: Record<string, number>;
  /** 检测到的时间缺口次数与累计缺失毫秒。 */
  gaps: number;
  missingMsTotal: number;
  /** 回声门拦下的帧数。 */
  echoGatedFrames: number;
  framesReceived: number;
  lastFrameAtMs: number | null;
  inputRms: number;
  inputActivity: InputActivity;
  clipping: boolean;
  /** 恢复缓冲内待续接的帧数。 */
  recoveryBufferedFrames: number;
}

/** 有状态线性重采样器：任意采样率 -> 16kHz PCM16。16kHz 输入直接透传。 */
export class Pcm16Resampler {
  private readonly ratio: number;
  private carry: number[] = [];
  private pos = 0;

  constructor(
    public readonly inputRate: number,
    public readonly targetRate: number = TARGET_SAMPLE_RATE,
  ) {
    this.ratio = inputRate / targetRate;
  }

  get passthrough(): boolean {
    return this.inputRate === this.targetRate;
  }

  /** 输入 Int16 采样，输出 16kHz Int16 采样（内部保留小数位置，跨调用连续）。 */
  process(input: Int16Array): Int16Array {
    if (this.passthrough) return input.slice();
    const merged = new Float32Array(this.carry.length + input.length);
    for (let i = 0; i < this.carry.length; i++) merged[i] = this.carry[i];
    for (let i = 0; i < input.length; i++) merged[this.carry.length + i] = input[i];
    const outLen = Math.max(0, Math.floor((merged.length - 1 - this.pos) / this.ratio) + 1);
    const out = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const srcPos = this.pos + i * this.ratio;
      const idx = Math.floor(srcPos);
      const frac = srcPos - idx;
      const a = merged[idx] ?? 0;
      const b = merged[Math.min(idx + 1, merged.length - 1)] ?? 0;
      out[i] = Math.max(-32768, Math.min(32767, Math.round(a + (b - a) * frac)));
    }
    const consumed = this.pos + outLen * this.ratio;
    const remainStart = Math.floor(consumed);
    this.carry = Array.from(merged.slice(remainStart));
    this.pos = consumed - remainStart;
    return out;
  }

  reset(): void {
    this.carry = [];
    this.pos = 0;
  }
}

/** 固定容量帧环：满了丢最旧并计数，绝不无界增长（审计问题 7）。 */
export class AudioRingBuffer {
  private readonly frames: AudioFrame[] = [];

  constructor(public readonly capacityFrames: number) {}

  get length(): number {
    return this.frames.length;
  }

  push(frame: AudioFrame): AudioFrame | null {
    let dropped: AudioFrame | null = null;
    if (this.frames.length >= this.capacityFrames) dropped = this.frames.shift() ?? null;
    this.frames.push(frame);
    return dropped;
  }

  drain(): AudioFrame[] {
    return this.frames.splice(0, this.frames.length);
  }

  peekAll(): readonly AudioFrame[] {
    return this.frames;
  }

  clear(): void {
    this.frames.length = 0;
  }
}

/** 输入状态监控：RMS / 削波 / 静音-说话能量判断（不做断句，只报状态）。 */
export class InputStateMonitor {
  activity: InputActivity = 'unknown';
  rms = 0;
  clipping = false;
  lastActivityAtMs: number | null = null;

  constructor(private readonly silenceRms: number = 0.02) {}

  observe(pcm: Int16Array, nowMs: number): { activity: InputActivity; rms: number; clipping: boolean } {
    let sum = 0;
    let clip = false;
    for (let i = 0; i < pcm.length; i++) {
      const v = pcm[i] / 32768;
      sum += v * v;
      if (pcm[i] >= 32760 || pcm[i] <= -32760) clip = true;
    }
    this.rms = pcm.length > 0 ? Math.sqrt(sum / pcm.length) : 0;
    this.clipping = clip;
    const next: InputActivity = this.rms < this.silenceRms ? 'silent' : 'speech';
    if (next === 'speech') this.lastActivityAtMs = nowMs;
    this.activity = next;
    return { activity: next, rms: this.rms, clipping: clip };
  }
}

const CHANNEL_BY_BYTE: Record<number, AudioChannel> = {
  [WIRE_CHANNEL_AUTO]: 'AUTO',
  [WIRE_CHANNEL_A]: 'A',
  [WIRE_CHANNEL_B]: 'B',
};

/**
 * One Audio Engine（服务端）。
 *
 * 一个实例 = 一个采集会话。会话由 `sessionId` 标识，贯穿网络中断与设备
 * 切换全程：短暂停顿、换麦克风、断线重连都不会重建会话、不会重置序号。
 */
export class OneAudioEngine {
  readonly sessionId: string;
  readonly channel: AudioChannel;
  private state: EngineState = 'idle';
  private readonly queue: AudioRingBuffer;
  private readonly recovery: AudioFrame[] = [];
  private readonly recoveryMaxFrames: number;
  private readonly echoGateMaxFrames: number;
  private readonly gapThresholdMs: number;
  private readonly monitor: InputStateMonitor;
  private resampler: Pcm16Resampler | null = null;
  private resamplerRate = 0;
  private deviceId = 'default';
  private sequenceNumber = 0;
  private lastTimestampMs: number | null = null;
  private playbackActive = false;
  private playbackChannel: AudioChannel | null = null;
  private echoGateHeld: AudioFrame[] = [];
  private readonly listeners = new Set<(event: EngineEvent) => void>();
  private readonly stats: Omit<EngineStats, 'sessionId' | 'state' | 'deviceId' | 'sequenceNumber' | 'queuedFrames' | 'queueCapacityFrames' | 'lastFrameAtMs' | 'inputRms' | 'inputActivity' | 'clipping' | 'recoveryBufferedFrames'> & {
    droppedFrames: number;
    droppedByReason: Record<string, number>;
    gaps: number;
    missingMsTotal: number;
    echoGatedFrames: number;
    framesReceived: number;
  } = {
    droppedFrames: 0,
    droppedByReason: {},
    gaps: 0,
    missingMsTotal: 0,
    echoGatedFrames: 0,
    framesReceived: 0,
  };
  private lastFrameAtMs: number | null = null;
  private pendingPcm = new Int16Array(0);

  constructor(sessionId: string, options: EngineOptions = {}) {
    this.sessionId = sessionId;
    this.channel = options.channel ?? 'AUTO';
    this.queue = new AudioRingBuffer(options.maxQueueFrames ?? 250);
    this.recoveryMaxFrames = Math.max(1, Math.floor((options.recoveryBufferMs ?? 2000) / FRAME_MS));
    this.echoGateMaxFrames = Math.max(1, Math.floor((options.echoGateBufferMs ?? 500) / FRAME_MS));
    this.gapThresholdMs = options.gapThresholdMs ?? 100;
    this.monitor = new InputStateMonitor(options.silenceRms ?? 0.02);
  }

  on(listener: (event: EngineEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: EngineEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // 监听器异常不得打断采集链路。
      }
    }
  }

  private setState(next: EngineState): void {
    if (next === this.state) return;
    const previous = this.state;
    this.state = next;
    this.emit({ type: 'state', state: next, previous });
  }

  getState(): EngineState {
    return this.state;
  }

  start(): void {
    if (this.state === 'closed') return;
    this.setState('capturing');
  }

  /**
   * 消费客户端线协议帧：[1B channel][PCM16 LE @ 16kHz]。
   * 这就是 `src/services/interpreter/audioEngine.ts` 发出的帧格式——
   * 复用它，不重写、不改协议。
   */
  pushWireFrame(bytes: Uint8Array, timestampMs = Date.now()): AudioFrame[] {
    if (bytes.length < 1 + FRAME_SAMPLES * 2) {
      // 不足一帧：审计要求不静默丢——记一次缺口事件并返回空。
      this.noteGap(FRAME_MS);
      return [];
    }
    const channel = CHANNEL_BY_BYTE[bytes[0]] ?? this.channel;
    // 注意：payload 从偏移 1 开始，Int16Array 要求 2 字节对齐——先复制
    // 到新缓冲再建视图（每帧一次小复制，20ms 帧仅 640 字节，可忽略）。
    const payload = bytes.slice(1);
    const pcm = new Int16Array(payload.buffer, payload.byteOffset, Math.floor(payload.length / 2));
    return this.ingestPcm(pcm, { sampleRate: TARGET_SAMPLE_RATE, timestampMs, channel });
  }

  /**
   * 消费原始 PCM（任意采样率，如 LiveKit 边车或其它采集源）。
   * 在这里统一重采样到 16kHz、切成 20ms 帧。
   */
  pushPcm16(samples: Int16Array, meta: PushMeta = {}): AudioFrame[] {
    const rate = meta.sampleRate ?? TARGET_SAMPLE_RATE;
    if (!this.resampler || this.resamplerRate !== rate) {
      this.resampler = new Pcm16Resampler(rate);
      this.resamplerRate = rate;
    }
    const resampled = this.resampler.process(samples);
    return this.ingestPcm(resampled, { ...meta, sampleRate: TARGET_SAMPLE_RATE });
  }

  private ingestPcm(pcm16k: Int16Array, meta: PushMeta): AudioFrame[] {
    if (this.state === 'closed' || this.state === 'idle') return [];
    if (meta.deviceId && meta.deviceId !== this.deviceId) {
      // 调用方换了设备但没走 switchDevice：同样不断会话，只记一次切换。
      this.switchDevice(meta.deviceId, meta.sampleRate);
    }
    // 拼成整 20ms 帧；不足一帧的尾巴留到下次（不丢、不垫零出声）。
    const merged = new Int16Array(this.pendingPcm.length + pcm16k.length);
    merged.set(this.pendingPcm, 0);
    merged.set(pcm16k, this.pendingPcm.length);
    const wholeFrames = Math.floor(merged.length / FRAME_SAMPLES);
    this.pendingPcm = merged.slice(wholeFrames * FRAME_SAMPLES);
    const out: AudioFrame[] = [];
    const nowMs = meta.timestampMs ?? Date.now();
    for (let i = 0; i < wholeFrames; i++) {
      const pcm = merged.slice(i * FRAME_SAMPLES, (i + 1) * FRAME_SAMPLES);
      out.push(this.acceptFrame(pcm, meta, nowMs));
    }
    return out;
  }

  private acceptFrame(pcm: Int16Array, meta: PushMeta, nowMs: number): AudioFrame {
    this.stats.framesReceived += 1;
    this.lastFrameAtMs = nowMs;
    if (this.lastTimestampMs !== null) {
      const delta = nowMs - this.lastTimestampMs;
      if (delta > this.gapThresholdMs + FRAME_MS) {
        this.noteGap(delta - FRAME_MS);
      }
    }
    this.lastTimestampMs = nowMs;
    const observed = this.monitor.observe(pcm, nowMs);
    this.emit({ type: 'input', activity: observed.activity, rms: observed.rms, clipping: observed.clipping });
    const frame: AudioFrame = {
      sequenceNumber: this.sequenceNumber++,
      pcm,
      channel: meta.channel ?? this.channel,
      timestampMs: nowMs,
      deviceId: this.deviceId,
      rms: observed.rms,
      echoGated: false,
    };
    if (this.playbackActive) {
      // 回声门：播放窗口内的上行不进 ASR。先扣在门缓冲里；播放结束
      // 时门内帧按 stale 丢弃（基本是扬声器回声），并计数上报。
      frame.echoGated = true;
      this.stats.echoGatedFrames += 1;
      this.echoGateHeld.push(frame);
      if (this.echoGateHeld.length > this.echoGateMaxFrames) {
        const dropped = this.echoGateHeld.splice(0, this.echoGateHeld.length - this.echoGateMaxFrames);
        this.noteDropped(dropped.length, 'echo-gate-stale');
      }
      return frame;
    }
    this.enqueue(frame);
    this.emit({ type: 'frame', frame });
    return frame;
  }

  private enqueue(frame: AudioFrame): void {
    if (this.state === 'interrupted') {
      this.recovery.push(frame);
      if (this.recovery.length > this.recoveryMaxFrames) {
        const dropped = this.recovery.splice(0, this.recovery.length - this.recoveryMaxFrames);
        this.noteDropped(dropped.length, 'interrupted-overflow');
      }
      return;
    }
    const dropped = this.queue.push(frame);
    if (dropped) this.noteDropped(1, 'queue-overflow');
  }

  private noteGap(missingMs: number): void {
    this.stats.gaps += 1;
    this.stats.missingMsTotal += missingMs;
    this.emit({ type: 'gap', missingMs, atSequenceNumber: this.sequenceNumber });
  }

  private noteDropped(count: number, reason: 'queue-overflow' | 'echo-gate-stale' | 'interrupted-overflow'): void {
    this.stats.droppedFrames += count;
    this.stats.droppedByReason[reason] = (this.stats.droppedByReason[reason] ?? 0) + count;
    this.emit({ type: 'dropped', count, reason });
  }

  /** 取出主队列全部帧（ASR 消费端调用；按序号有序）。 */
  drain(): AudioFrame[] {
    return this.queue.drain();
  }

  /** 播放状态变化：true = 开始播译文（上行进回声门），false = 播完。 */
  setPlaybackActive(active: boolean, channel: AudioChannel | null = null): void {
    const was = this.playbackActive;
    this.playbackActive = active;
    this.playbackChannel = active ? channel : null;
    if (was && !active && this.echoGateHeld.length > 0) {
      // 播放结束：门内扣留的帧是回声嫌疑帧，按 stale 丢弃并计数。
      this.noteDropped(this.echoGateHeld.length, 'echo-gate-stale');
      this.echoGateHeld = [];
    }
  }

  isPlaybackActive(): boolean {
    return this.playbackActive;
  }

  /**
   * 设备切换：不断会话、不重置序号、不丢恢复缓冲。
   * 采样率可能变 → 重采样器状态重置（新设备的第一帧不带旧设备的残留）。
   */
  switchDevice(deviceId: string, sampleRate?: number): void {
    if (deviceId === this.deviceId) return;
    const previous = this.deviceId;
    this.deviceId = deviceId;
    this.resampler?.reset();
    this.pendingPcm = new Int16Array(0);
    if (sampleRate) {
      this.resampler = new Pcm16Resampler(sampleRate);
      this.resamplerRate = sampleRate;
    }
    this.emit({ type: 'device-switch', deviceId, previousDeviceId: previous });
  }

  /** 网络中断：进入 interrupted 态，继续收帧进恢复缓冲（上限内不丢）。 */
  onNetworkInterrupted(): void {
    if (this.state === 'closed') return;
    this.setState('interrupted');
  }

  /**
   * 网络恢复：返回中断期间缓冲的帧（按原序号有序），供 ASR 续接；
   * 会话 ID 与序号都不变——恢复不是新会话。
   */
  onNetworkRestored(): AudioFrame[] {
    if (this.state === 'closed') return [];
    this.setState('recovering');
    const buffered = this.recovery.splice(0, this.recovery.length);
    for (const frame of buffered) {
      const dropped = this.queue.push(frame);
      if (dropped) this.noteDropped(1, 'queue-overflow');
      this.emit({ type: 'frame', frame });
    }
    this.setState('capturing');
    return buffered;
  }

  getStats(): EngineStats {
    return {
      sessionId: this.sessionId,
      state: this.state,
      deviceId: this.deviceId,
      sequenceNumber: this.sequenceNumber,
      queuedFrames: this.queue.length,
      queueCapacityFrames: this.queue.capacityFrames,
      droppedFrames: this.stats.droppedFrames,
      droppedByReason: { ...this.stats.droppedByReason },
      gaps: this.stats.gaps,
      missingMsTotal: this.stats.missingMsTotal,
      echoGatedFrames: this.stats.echoGatedFrames,
      framesReceived: this.stats.framesReceived,
      lastFrameAtMs: this.lastFrameAtMs,
      inputRms: this.monitor.rms,
      inputActivity: this.monitor.activity,
      clipping: this.monitor.clipping,
      recoveryBufferedFrames: this.recovery.length,
    };
  }

  close(): void {
    this.setState('closed');
    this.queue.clear();
    this.recovery.length = 0;
    this.echoGateHeld = [];
    this.listeners.clear();
  }
}
