import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LIVE_TRANSLATE_CHUNK_BYTES,
  LiveTranslatePcmChunker,
  normalizePcm16MonoTo16k,
} from './liveAudioChunker.ts';

test('five 20 ms 16 kHz frames become one exact 100 ms provider chunk', () => {
  const chunker = new LiveTranslatePcmChunker();
  const frame = new Uint8Array(640);
  frame.fill(0x2a);

  const batches = Array.from({ length: 5 }, () => chunker.push(frame)).flat();

  assert.equal(batches.length, 1);
  assert.equal(batches[0].byteLength, LIVE_TRANSLATE_CHUNK_BYTES);
  assert.deepEqual(batches[0], new Uint8Array(3200).fill(0x2a));
  assert.equal(chunker.bufferedBytes, 0);
});

test('arbitrary network frame boundaries are joined without losing or reordering samples', () => {
  const chunker = new LiveTranslatePcmChunker();
  const first = new Uint8Array(700).map((_, index) => index % 251);
  const second = new Uint8Array(2_500).map((_, index) => (index + 17) % 251);

  assert.equal(chunker.push(first).length, 0);
  const batches = chunker.push(second);

  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0], new Uint8Array([...first, ...second]));
});

test('24 kHz PCM is resampled to 16 kHz before provider packetization', () => {
  const input = new Uint8Array(960);
  const view = new DataView(input.buffer);
  for (let i = 0; i < 480; i += 1) view.setInt16(i * 2, Math.round(Math.sin(i / 9) * 12_000), true);

  const normalized = normalizePcm16MonoTo16k(input, 24_000);
  assert.equal(normalized.byteLength, 640);

  const chunker = new LiveTranslatePcmChunker();
  const batches = Array.from({ length: 5 }, () => chunker.push(input, 24_000)).flat();
  assert.equal(batches.length, 1);
  assert.equal(batches[0].byteLength, LIVE_TRANSLATE_CHUNK_BYTES);
});

test('odd trailing bytes are ignored and reset clears an incomplete chunk', () => {
  const chunker = new LiveTranslatePcmChunker();
  chunker.push(new Uint8Array(643));
  assert.equal(chunker.bufferedBytes, 642);
  chunker.reset();
  assert.equal(chunker.bufferedBytes, 0);
  assert.equal(chunker.push(new Uint8Array(2)).length, 0);
});
