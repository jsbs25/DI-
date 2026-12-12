import assert from 'node:assert/strict';
import test from 'node:test';
import {
  describeAudioPacketizationPlan,
  V2_AUDIO_FRAME_HEADER_BYTES,
  V2Pcm16UplinkBatcher,
} from './audioPacketization.ts';

function makeFrame(tag: number, sequence: number, rms: number, seed: number, payloadBytes = 640): Uint8Array {
  const frame = new Uint8Array(V2_AUDIO_FRAME_HEADER_BYTES + payloadBytes);
  const view = new DataView(frame.buffer);
  view.setUint8(0, tag);
  view.setUint8(1, 0);
  view.setUint32(2, sequence >>> 0, true);
  view.setUint16(6, Math.round(rms * 32767), true);
  for (let i = V2_AUDIO_FRAME_HEADER_BYTES; i < frame.length; i++) frame[i] = (seed + i) & 0xff;
  return frame;
}

function header(frame: Uint8Array) {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  return {
    tag: view.getUint8(0),
    flags: view.getUint8(1),
    sequence: view.getUint32(2, true),
    rmsQ15: view.getUint16(6, true),
  };
}

test('five 20ms frames combine into one 100ms V2 packet without changing PCM bytes', () => {
  const frames = Array.from({ length: 5 }, (_, i) => makeFrame(0x21, i, 0.2 + i * 0.1, i));
  const batcher = new V2Pcm16UplinkBatcher(5);
  let outputs: Uint8Array[] = [];
  for (const frame of frames) outputs = outputs.concat(batcher.push(frame));

  assert.equal(outputs.length, 1);
  assert.equal(batcher.pendingFrameCount, 0);
  assert.equal(outputs[0].byteLength, V2_AUDIO_FRAME_HEADER_BYTES + 5 * 640);
  assert.deepEqual(header(outputs[0]).tag, 0x21);
  assert.deepEqual(header(outputs[0]).sequence, 0);

  const combined = new Uint8Array(5 * 640);
  frames.forEach((frame, i) => combined.set(frame.subarray(V2_AUDIO_FRAME_HEADER_BYTES), i * 640));
  assert.deepEqual(outputs[0].subarray(V2_AUDIO_FRAME_HEADER_BYTES), combined);
});

test('target size one is a zero-buffering pass-through', () => {
  const frame = makeFrame(0x22, 42, 0.4, 7);
  const batcher = new V2Pcm16UplinkBatcher(1);
  const out = batcher.push(frame);
  assert.equal(out.length, 1);
  assert.equal(out[0], frame);
  assert.equal(batcher.pendingFrameCount, 0);
});

test('channel changes flush the old channel instead of mixing directions', () => {
  const batcher = new V2Pcm16UplinkBatcher(5);
  const first = makeFrame(0x22, 10, 0.3, 1);
  const nextChannel = makeFrame(0x23, 11, 0.6, 2);

  assert.equal(batcher.push(first).length, 0);
  const emitted = batcher.push(nextChannel);
  assert.equal(emitted.length, 1);
  assert.equal(header(emitted[0]).tag, 0x22);
  assert.equal(header(emitted[0]).sequence, 10);
  assert.equal(batcher.pendingFrameCount, 1);
  const tail = batcher.flush();
  assert.ok(tail);
  assert.equal(header(tail).tag, 0x23);
});

test('sequence gaps flush the prior batch and never hide dropped frames', () => {
  const batcher = new V2Pcm16UplinkBatcher(3);
  batcher.push(makeFrame(0x21, 100, 0.3, 1));
  const emitted = batcher.push(makeFrame(0x21, 102, 0.3, 2));
  assert.equal(emitted.length, 1);
  assert.equal(header(emitted[0]).sequence, 100);
  assert.equal(batcher.pendingFrameCount, 1);
});

test('flush emits an incomplete final batch so stop/reconnect cannot discard trailing speech', () => {
  const batcher = new V2Pcm16UplinkBatcher(5);
  batcher.push(makeFrame(0x21, 1, 0.2, 1));
  batcher.push(makeFrame(0x21, 2, 0.4, 2));
  const finalFrame = batcher.flush();
  assert.ok(finalFrame);
  assert.equal(header(finalFrame).sequence, 1);
  assert.equal(finalFrame.byteLength, V2_AUDIO_FRAME_HEADER_BYTES + 2 * 640);
  assert.equal(batcher.flush(), null);
});

test('packetization profiles quantify throughput and added buffering at 16kHz PCM16', () => {
  const twenty = describeAudioPacketizationPlan({ targetChunkMs: 20 });
  const forty = describeAudioPacketizationPlan({ targetChunkMs: 40 });
  const sixty = describeAudioPacketizationPlan({ targetChunkMs: 60 });
  const hundred = describeAudioPacketizationPlan({ targetChunkMs: 100 });

  assert.deepEqual(
    [twenty.packetsPerSecond, forty.packetsPerSecond, sixty.packetsPerSecond, hundred.packetsPerSecond],
    [50, 25, 1000 / 60, 10],
  );
  assert.deepEqual(
    [twenty.payloadBytesPerPacket, forty.payloadBytesPerPacket, sixty.payloadBytesPerPacket, hundred.payloadBytesPerPacket],
    [640, 1280, 1920, 3200],
  );
  assert.deepEqual(
    [twenty.maxAddedBufferMs, forty.maxAddedBufferMs, sixty.maxAddedBufferMs, hundred.maxAddedBufferMs],
    [0, 20, 40, 80],
  );
  assert.equal(hundred.averageAddedBufferMs, 40);
  assert.equal(hundred.messageReductionPercent, 80);
});

test('invalid packet durations and malformed audio frames are rejected', () => {
  assert.throws(() => new V2Pcm16UplinkBatcher(0), RangeError);
  assert.throws(() => describeAudioPacketizationPlan({ targetChunkMs: Number.NaN }), RangeError);
  const batcher = new V2Pcm16UplinkBatcher(2);
  assert.throws(() => batcher.push(new Uint8Array(8)), TypeError);
  assert.throws(() => batcher.push(makeFrame(0x21, 1, 0.2, 1, 639)), TypeError);
});
