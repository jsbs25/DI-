/**
 * ONE-ULI Audio Stream Backpressure Ring Buffer
 *
 * Enforces hard limits on frame count, byte memory, and frame TTL so weak-network
 * stalls never cause memory leaks or stale-audio latency avalanches on reconnect.
 */
import type { AudioFramePacket } from '../types.ts';

export interface RingBufferConfig {
  maxFrames: number;
  maxBytes: number;
  frameTtlMs: number;
  reconnectPurgeMs: number;
}

export interface RingBufferStats {
  currentFrames: number;
  currentBytes: number;
  enqueuedFrames: number;
  drainedFrames: number;
  droppedByOverflow: number;
  droppedByTtl: number;
  droppedByReconnectPurge: number;
}

export class AudioBackpressureRingBuffer {
  private readonly cfg: RingBufferConfig;
  private readonly queue: AudioFramePacket[] = [];
  private currentBytes = 0;
  private stats = {
    enqueuedFrames: 0,
    drainedFrames: 0,
    droppedByOverflow: 0,
    droppedByTtl: 0,
    droppedByReconnectPurge: 0,
  };

  constructor(config?: Partial<RingBufferConfig>) {
    this.cfg = {
      maxFrames: config?.maxFrames ?? 120,
      maxBytes: config?.maxBytes ?? 512 * 1024,
      frameTtlMs: config?.frameTtlMs ?? 1200,
      reconnectPurgeMs: config?.reconnectPurgeMs ?? 300,
    };
  }

  push(frame: AudioFramePacket, nowMs = Date.now()): { accepted: boolean; evicted: number } {
    let evicted = this.evictExpired(nowMs, this.cfg.frameTtlMs, 'ttl');
    this.queue.push(frame);
    this.currentBytes += frame.pcm16.length;
    this.stats.enqueuedFrames += 1;

    while (this.queue.length > this.cfg.maxFrames || this.currentBytes > this.cfg.maxBytes) {
      const oldest = this.queue.shift();
      if (!oldest) break;
      this.currentBytes -= oldest.pcm16.length;
      this.stats.droppedByOverflow += 1;
      evicted += 1;
    }

    return { accepted: true, evicted };
  }

  drainFresh(nowMs = Date.now(), maxItems?: number): AudioFramePacket[] {
    this.evictExpired(nowMs, this.cfg.frameTtlMs, 'ttl');
    const takeCount = maxItems ? Math.min(maxItems, this.queue.length) : this.queue.length;
    const out = this.queue.splice(0, takeCount);
    for (const item of out) {
      this.currentBytes -= item.pcm16.length;
    }
    this.stats.drainedFrames += out.length;
    return out;
  }

  purgeStaleOnReconnect(nowMs = Date.now()): number {
    return this.evictExpired(nowMs, this.cfg.reconnectPurgeMs, 'reconnect');
  }

  clear(): void {
    this.queue.length = 0;
    this.currentBytes = 0;
  }

  getStats(): RingBufferStats {
    return {
      currentFrames: this.queue.length,
      currentBytes: this.currentBytes,
      ...this.stats,
    };
  }

  private evictExpired(nowMs: number, maxAgeMs: number, reason: 'ttl' | 'reconnect'): number {
    let dropped = 0;
    while (this.queue.length > 0 && nowMs - this.queue[0].capturedAtMs > maxAgeMs) {
      const expired = this.queue.shift()!;
      this.currentBytes -= expired.pcm16.length;
      if (reason === 'reconnect') {
        this.stats.droppedByReconnectPurge += 1;
      } else {
        this.stats.droppedByTtl += 1;
      }
      dropped += 1;
    }
    return dropped;
  }
}
