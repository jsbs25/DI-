/**
 * Isolated research utility for evaluating PCM16 uplink packet aggregation.
 *
 * The production capture pipeline currently emits 20 ms V2 frames. This helper
 * is deliberately not wired into the live path: it allows deterministic tests
 * of byte integrity, ordering, channel boundaries, and the buffering/throughput
 * trade-off before any real-device/provider A/B experiment changes defaults.
 */
export const V2_AUDIO_FRAME_HEADER_BYTES = 8;
const V2_AUDIO_CHANNEL_TAGS = new Set([0x21, 0x22, 0x23]);

interface ParsedV2Frame {
  frame: Uint8Array;
  tag: number;
  flags: number;
  sequence: number;
  rmsQ15: number;
  pcm: Uint8Array;
}

function parseFrame(frame: Uint8Array): ParsedV2Frame {
  if (!(frame instanceof Uint8Array) || frame.byteLength < V2_AUDIO_FRAME_HEADER_BYTES + 2) {
    throw new TypeError('Invalid V2 PCM frame: header and at least one sample are required.');
  }
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const tag = view.getUint8(0);
  if (!V2_AUDIO_CHANNEL_TAGS.has(tag)) {
    throw new TypeError(`Invalid V2 PCM frame channel tag: ${tag}.`);
  }
  const pcm = frame.subarray(V2_AUDIO_FRAME_HEADER_BYTES);
  if (pcm.byteLength % 2 !== 0) {
    throw new TypeError('Invalid V2 PCM frame: PCM16 payload must contain complete samples.');
  }

  return {
    frame,
    tag,
    flags: view.getUint8(1),
    sequence: view.getUint32(2, true),
    rmsQ15: view.getUint16(6, true),
    pcm,
  };
}

function isContiguous(previous: ParsedV2Frame, next: ParsedV2Frame): boolean {
  return previous.tag === next.tag &&
    previous.flags === next.flags &&
    previous.pcm.byteLength === next.pcm.byteLength &&
    (((previous.sequence + 1) >>> 0) === next.sequence);
}

function encodeBatch(frames: ParsedV2Frame[]): Uint8Array {
  if (frames.length === 0) return new Uint8Array(0);
  if (frames.length === 1) return frames[0].frame;

  const first = frames[0];
  const totalPcmBytes = frames.reduce((sum, item) => sum + item.pcm.byteLength, 0);
  const output = new Uint8Array(V2_AUDIO_FRAME_HEADER_BYTES + totalPcmBytes);
  const view = new DataView(output.buffer);
  view.setUint8(0, first.tag);
  view.setUint8(1, first.flags);
  // Preserve the first frame's sequence so the batch marks its starting point.
  view.setUint32(2, first.sequence, true);

  let weightedRmsSquared = 0;
  let totalSamples = 0;
  let pcmOffset = V2_AUDIO_FRAME_HEADER_BYTES;
  for (const item of frames) {
    const samples = item.pcm.byteLength / 2;
    const rms = item.rmsQ15 / 32767;
    weightedRmsSquared += rms * rms * samples;
    totalSamples += samples;
    output.set(item.pcm, pcmOffset);
    pcmOffset += item.pcm.byteLength;
  }

  const aggregateRms = totalSamples > 0 ? Math.sqrt(weightedRmsSquared / totalSamples) : 0;
  view.setUint16(6, Math.max(0, Math.min(32767, Math.round(aggregateRms * 32767))), true);
  return output;
}

export class V2Pcm16UplinkBatcher {
  private readonly targetFrameCount: number;
  private pending: ParsedV2Frame[] = [];

  constructor(targetFrameCount: number) {
    if (!Number.isInteger(targetFrameCount) || targetFrameCount < 1 || targetFrameCount > 100) {
      throw new RangeError('targetFrameCount must be an integer between 1 and 100.');
    }
    this.targetFrameCount = targetFrameCount;
  }

  push(frame: Uint8Array): Uint8Array[] {
    const parsed = parseFrame(frame);
    if (this.targetFrameCount === 1) return [frame];

    const emitted: Uint8Array[] = [];
    const previous = this.pending[this.pending.length - 1];
    if (previous && !isContiguous(previous, parsed)) {
      emitted.push(encodeBatch(this.pending));
      this.pending = [];
    }

    this.pending.push(parsed);
    if (this.pending.length >= this.targetFrameCount) {
      emitted.push(encodeBatch(this.pending));
      this.pending = [];
    }
    return emitted;
  }

  flush(): Uint8Array | null {
    if (this.pending.length === 0) return null;
    const result = encodeBatch(this.pending);
    this.pending = [];
    return result;
  }

  get pendingFrameCount(): number {
    return this.pending.length;
  }
}

export interface AudioPacketizationPlan {
  captureFrameMs: number;
  targetChunkMs: number;
  framesPerPacket: number;
  effectiveChunkMs: number;
  packetsPerSecond: number;
  payloadBytesPerPacket: number;
  maxAddedBufferMs: number;
  averageAddedBufferMs: number;
  messageReductionPercent: number;
}

export function describeAudioPacketizationPlan(options: {
  captureFrameMs?: number;
  targetChunkMs: number;
  sampleRate?: number;
  channels?: number;
  bytesPerSample?: number;
}): AudioPacketizationPlan {
  const captureFrameMs = options.captureFrameMs ?? 20;
  const sampleRate = options.sampleRate ?? 16_000;
  const channels = options.channels ?? 1;
  const bytesPerSample = options.bytesPerSample ?? 2;
  if (![captureFrameMs, options.targetChunkMs, sampleRate, channels, bytesPerSample].every(Number.isFinite) ||
      captureFrameMs <= 0 || options.targetChunkMs <= 0 || sampleRate <= 0 || channels <= 0 || bytesPerSample <= 0) {
    throw new RangeError('Packetization inputs must be finite positive numbers.');
  }

  const framesPerPacket = Math.max(1, Math.round(options.targetChunkMs / captureFrameMs));
  const effectiveChunkMs = framesPerPacket * captureFrameMs;
  const maxAddedBufferMs = effectiveChunkMs - captureFrameMs;
  const packetsPerSecond = 1_000 / effectiveChunkMs;
  const payloadBytesPerPacket = Math.round(sampleRate * effectiveChunkMs / 1_000) * channels * bytesPerSample;

  return {
    captureFrameMs,
    targetChunkMs: options.targetChunkMs,
    framesPerPacket,
    effectiveChunkMs,
    packetsPerSecond,
    payloadBytesPerPacket,
    maxAddedBufferMs,
    averageAddedBufferMs: maxAddedBufferMs / 2,
    messageReductionPercent: (1 - captureFrameMs / effectiveChunkMs) * 100,
  };
}
