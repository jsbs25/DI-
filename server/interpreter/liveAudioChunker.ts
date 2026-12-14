/**
 * Gemini 4 Live Translate accepts mono, little-endian PCM16 at 16 kHz.
 * Its model-specific streaming guidance recommends 100 ms chunks. Keep the
 * browser's 20 ms capture cadence for responsive metering, then packetize here
 * so the provider receives fewer, correctly-sized audio messages.
 */
export const LIVE_TRANSLATE_SAMPLE_RATE = 16_000;
export const LIVE_TRANSLATE_CHUNK_MS = 100;
export const LIVE_TRANSLATE_CHUNK_SAMPLES =
  (LIVE_TRANSLATE_SAMPLE_RATE * LIVE_TRANSLATE_CHUNK_MS) / 1_000;
export const LIVE_TRANSLATE_CHUNK_BYTES = LIVE_TRANSLATE_CHUNK_SAMPLES * 2;

export function normalizePcm16MonoTo16k(
  input: Uint8Array,
  sampleRate: number,
): Uint8Array {
  const byteLength = input.byteLength - (input.byteLength % 2);
  if (byteLength === 0) return new Uint8Array(0);
  if (!Number.isFinite(sampleRate) || sampleRate < 8_000 || sampleRate > 96_000) {
    throw new RangeError(`Unsupported PCM sample rate: ${sampleRate}`);
  }

  const aligned = input.subarray(0, byteLength);
  if (sampleRate === LIVE_TRANSLATE_SAMPLE_RATE) return aligned;

  const inputSamples = byteLength / 2;
  const outputSamples = Math.max(
    1,
    Math.floor((inputSamples * LIVE_TRANSLATE_SAMPLE_RATE) / sampleRate),
  );
  const source = new DataView(aligned.buffer, aligned.byteOffset, aligned.byteLength);
  const output = new Uint8Array(outputSamples * 2);
  const target = new DataView(output.buffer);
  const step = sampleRate / LIVE_TRANSLATE_SAMPLE_RATE;

  for (let index = 0; index < outputSamples; index += 1) {
    const position = index * step;
    const leftIndex = Math.min(inputSamples - 1, Math.floor(position));
    const rightIndex = Math.min(inputSamples - 1, leftIndex + 1);
    const fraction = Math.min(1, Math.max(0, position - leftIndex));
    const left = source.getInt16(leftIndex * 2, true);
    const right = source.getInt16(rightIndex * 2, true);
    const sample = Math.max(-32768, Math.min(32767, Math.round(left + (right - left) * fraction)));
    target.setInt16(index * 2, sample, true);
  }

  return output;
}

export class LiveTranslatePcmChunker {
  private pending = new Uint8Array(LIVE_TRANSLATE_CHUNK_BYTES);
  private pendingBytes = 0;

  push(input: Uint8Array, sampleRate = LIVE_TRANSLATE_SAMPLE_RATE): Uint8Array[] {
    const normalized = normalizePcm16MonoTo16k(input, sampleRate);
    const chunks: Uint8Array[] = [];
    let offset = 0;

    while (offset < normalized.byteLength) {
      const count = Math.min(
        LIVE_TRANSLATE_CHUNK_BYTES - this.pendingBytes,
        normalized.byteLength - offset,
      );
      this.pending.set(normalized.subarray(offset, offset + count), this.pendingBytes);
      this.pendingBytes += count;
      offset += count;

      if (this.pendingBytes === LIVE_TRANSLATE_CHUNK_BYTES) {
        chunks.push(this.pending);
        this.pending = new Uint8Array(LIVE_TRANSLATE_CHUNK_BYTES);
        this.pendingBytes = 0;
      }
    }

    return chunks;
  }

  get bufferedBytes(): number {
    return this.pendingBytes;
  }

  reset(): void {
    this.pending.fill(0);
    this.pendingBytes = 0;
  }
}
