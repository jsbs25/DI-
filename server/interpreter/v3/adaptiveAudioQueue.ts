/**
 * ONE V3 — Adaptive Audio Packetizer & Dual-Bounded (Size + TTL) Audio Queue
 *
 * Key engineering invariants:
 * 1. Supports 20ms, 40ms, 60ms, and 100ms audio packetization strategies.
 * 2. Never blindly increases buffer latency just to reduce WebSocket message count:
 *    defaults to 20ms (or 40ms on mobile/moderate RTT) and only steps up during
 *    sustained congestion / high RTT, stepping back down once network stabilizes.
 * 3. Enforces BOTH capacity (maxQueueFrames) AND time (maxFrameAgeMs TTL <= 1500ms)
 *    bounds so stale audio is dropped rather than building multi-second lag.
 * 4. On network reconnect (`purgeStaleOnReconnect`), immediately discards expired
 *    buffered audio so old lecture audio is never replayed in a delayed burst.
 */
import type {
  AdaptiveAudioPolicyConfig,
  AdaptiveQueueStats,
  AudioChunkDurationMs,
} from './types.ts';

export interface QueuedAudioFrame {
  pcm16: Buffer;
  sampleRate: number;
  capturedAtMs: number;
  seq: number;
  rms: number;
}

const VALID_CHUNK_STEPS: ReadonlyArray<AudioChunkDurationMs> = [20, 40, 60, 100];

export const DEFAULT_ADAPTIVE_AUDIO_POLICY: Readonly<AdaptiveAudioPolicyConfig> = Object.freeze({
  defaultChunkMs: 20,
  minChunkMs: 20,
  maxChunkMs: 60,
  maxQueueFrames: 25, // 25 * 20ms = 500ms hard frame cap
  maxFrameAgeMs: 1200, // hard TTL <= 1.2s
  congestionRttMs: 280,
  recoveryRttMs: 120,
});

export class AdaptiveAudioQueue {
  private readonly cfg: AdaptiveAudioPolicyConfig;
  private currentChunkMs: AudioChunkDurationMs;
  private readonly queue: QueuedAudioFrame[] = [];
  private readonly packetAccum: QueuedAudioFrame[] = [];
  private accumDurationMs = 0;

  private highRttStreak = 0;
  private lowRttStreak = 0;
  private lastRttMs = 40;

  private enqueuedFrames = 0;
  private flushedPackets = 0;
  private droppedStaleFrames = 0;
  private droppedOverflowFrames = 0;
  private reconnectDrops = 0;
  private totalBytesDropped = 0;

  constructor(config?: Partial<AdaptiveAudioPolicyConfig>) {
    this.cfg = { ...DEFAULT_ADAPTIVE_AUDIO_POLICY, ...(config || {}) };
    this.currentChunkMs = this.cfg.defaultChunkMs;
  }

  getCurrentChunkMs(): AudioChunkDurationMs {
    return this.currentChunkMs;
  }

  /**
   * Adapts target chunk duration (20ms -> 40ms -> 60ms -> 100ms within configured min/max)
   * using hysteresis so brief jitter spikes do not cause oscillation.
   */
  observeNetworkRtt(rttMs: number, bufferedAmountBytes = 0): AudioChunkDurationMs {
    if (!Number.isFinite(rttMs) || rttMs < 0) return this.currentChunkMs;
    this.lastRttMs = Math.round(rttMs);

    const congested = rttMs >= this.cfg.congestionRttMs || bufferedAmountBytes >= 32 * 1024;
    const healthy = rttMs <= this.cfg.recoveryRttMs && bufferedAmountBytes < 8 * 1024;

    if (congested) {
      this.highRttStreak += 1;
      this.lowRttStreak = 0;
      if (this.highRttStreak >= 3) {
        this.stepChunkUp();
        this.highRttStreak = 0;
      }
    } else if (healthy) {
      this.lowRttStreak += 1;
      this.highRttStreak = 0;
      if (this.lowRttStreak >= 5) {
        this.stepChunkDown();
        this.lowRttStreak = 0;
      }
    } else {
      this.highRttStreak = 0;
      this.lowRttStreak = 0;
    }

    return this.currentChunkMs;
  }

  private stepChunkUp(): void {
    const allowed = VALID_CHUNK_STEPS.filter(
      (ms) => ms >= this.cfg.minChunkMs && ms <= this.cfg.maxChunkMs,
    );
    const idx = allowed.indexOf(this.currentChunkMs);
    if (idx >= 0 && idx < allowed.length - 1) {
      this.currentChunkMs = allowed[idx + 1];
    }
  }

  private stepChunkDown(): void {
    const allowed = VALID_CHUNK_STEPS.filter(
      (ms) => ms >= this.cfg.minChunkMs && ms <= this.cfg.maxChunkMs,
    );
    const idx = allowed.indexOf(this.currentChunkMs);
    if (idx > 0) {
      this.currentChunkMs = allowed[idx - 1];
    }
  }

  /**
   * Enqueues a newly captured PCM16 frame and enforces BOTH TTL and capacity limits.
   */
  pushFrame(frame: QueuedAudioFrame, nowMs = Date.now()): void {
    this.enqueuedFrames += 1;
    this.evictStaleFrames(nowMs, this.cfg.maxFrameAgeMs, false);

    // Drop incoming frame if already stale on arrival
    if (nowMs - frame.capturedAtMs > this.cfg.maxFrameAgeMs) {
      this.droppedStaleFrames += 1;
      this.totalBytesDropped += frame.pcm16.byteLength;
      return;
    }

    this.queue.push(frame);
    while (this.queue.length > this.cfg.maxQueueFrames) {
      const oldest = this.queue.shift();
      if (oldest) {
        this.droppedOverflowFrames += 1;
        this.totalBytesDropped += oldest.pcm16.byteLength;
      }
    }
  }

  /**
   * Drains ready aggregated packets matching `currentChunkMs`, dropping any frame that
   * exceeded `maxFrameAgeMs` before dispatch.
   */
  drainReadyPackets(nowMs = Date.now()): Array<{
    pcm16: Buffer;
    sampleRate: number;
    durationMs: number;
    firstSeq: number;
    frameCount: number;
    avgRms: number;
  }> {
    this.evictStaleFrames(nowMs, this.cfg.maxFrameAgeMs, false);
    const emitted: Array<{
      pcm16: Buffer;
      sampleRate: number;
      durationMs: number;
      firstSeq: number;
      frameCount: number;
      avgRms: number;
    }> = [];

    while (this.queue.length > 0) {
      const next = this.queue.shift()!;
      const frameMs = Math.max(
        1,
        Math.round(((next.pcm16.byteLength / 2) / Math.max(8000, next.sampleRate)) * 1000),
      );

      // Flush accumulator if sample rate changes
      if (this.packetAccum.length > 0 && this.packetAccum[0].sampleRate !== next.sampleRate) {
        emitted.push(this.mergeAccumulator());
      }

      this.packetAccum.push(next);
      this.accumDurationMs += frameMs;

      if (this.accumDurationMs >= this.currentChunkMs) {
        emitted.push(this.mergeAccumulator());
      }
    }

    return emitted;
  }

  /**
   * Called immediately when WebSocket/upstream reconnects: drops all stale audio older than
   * `reconnectMaxAgeMs` (default 300ms) so live speech resumes at real-time edge.
   */
  purgeStaleOnReconnect(nowMs = Date.now(), reconnectMaxAgeMs = 300): number {
    let dropped = 0;
    dropped += this.evictStaleFrames(nowMs, reconnectMaxAgeMs, true);
    if (this.packetAccum.length > 0) {
      const oldestAccum = this.packetAccum[0].capturedAtMs;
      if (nowMs - oldestAccum > reconnectMaxAgeMs) {
        for (const f of this.packetAccum) {
          dropped += 1;
          this.reconnectDrops += 1;
          this.totalBytesDropped += f.pcm16.byteLength;
        }
        this.packetAccum.length = 0;
        this.accumDurationMs = 0;
      }
    }
    return dropped;
  }

  private evictStaleFrames(nowMs: number, maxAgeMs: number, isReconnect: boolean): number {
    let removed = 0;
    while (this.queue.length > 0 && nowMs - this.queue[0].capturedAtMs > maxAgeMs) {
      const stale = this.queue.shift()!;
      removed += 1;
      this.totalBytesDropped += stale.pcm16.byteLength;
      if (isReconnect) {
        this.reconnectDrops += 1;
      } else {
        this.droppedStaleFrames += 1;
      }
    }
    return removed;
  }

  private mergeAccumulator() {
    const frames = this.packetAccum.splice(0, this.packetAccum.length);
    const durationMs = this.accumDurationMs;
    this.accumDurationMs = 0;
    this.flushedPackets += 1;

    const pcm16 = frames.length === 1 ? frames[0].pcm16 : Buffer.concat(frames.map((f) => f.pcm16));
    const avgRms =
      frames.reduce((acc, f) => acc + f.rms, 0) / Math.max(1, frames.length);

    return {
      pcm16,
      sampleRate: frames[0].sampleRate,
      durationMs,
      firstSeq: frames[0].seq,
      frameCount: frames.length,
      avgRms,
    };
  }

  getStats(): AdaptiveQueueStats {
    return {
      currentChunkMs: this.currentChunkMs,
      enqueuedFrames: this.enqueuedFrames,
      flushedPackets: this.flushedPackets,
      droppedStaleFrames: this.droppedStaleFrames,
      droppedOverflowFrames: this.droppedOverflowFrames,
      reconnectDrops: this.reconnectDrops,
      currentQueueDepth: this.queue.length + this.packetAccum.length,
      lastRttMs: this.lastRttMs,
      totalBytesDropped: this.totalBytesDropped,
    };
  }

  clear(): void {
    this.queue.length = 0;
    this.packetAccum.length = 0;
    this.accumDurationMs = 0;
  }
}

/**
 * Evaluates theoretical latency vs WebSocket packet overhead across 20/40/60/100ms strategies.
 */
export function compareAudioFrameStrategies(sampleRate = 16_000): Array<{
  chunkMs: AudioChunkDurationMs;
  packetsPerSec: number;
  bytesPerPacket: number;
  addedBufferLatencyMs: number;
  recommendedFor: string;
}> {
  return VALID_CHUNK_STEPS.map((chunkMs) => ({
    chunkMs,
    packetsPerSec: Number((1000 / chunkMs).toFixed(2)),
    bytesPerPacket: Math.round((sampleRate * chunkMs) / 1000) * 2,
    addedBufferLatencyMs: chunkMs - 20,
    recommendedFor:
      chunkMs === 20
        ? 'Healthy Wi-Fi / LAN classroom (minimum latency, Gemini Live native ideal)'
        : chunkMs === 40
          ? 'Mobile 4G/5G / iPhone Safari PWA (50% fewer WS frames, only +20ms)'
          : chunkMs === 60
            ? 'Congested campus Wi-Fi fallback (66% fewer WS frames, +40ms)'
            : 'Severe packet loss ceiling only (never default due to +80ms buffer lag)',
  }));
}
