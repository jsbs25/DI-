export function computeRms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

export function detectYinPitchHz(frame: Float32Array, sampleRate: number): number {
  const half = Math.floor(frame.length / 2);
  const minLag = Math.max(2, Math.floor(sampleRate / 420));
  const maxLag = Math.min(half - 1, Math.floor(sampleRate / 70));
  if (maxLag <= minLag) return 0;

  if (computeRms(frame) < 0.012) return 0;

  const diff = new Float32Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0;
    for (let i = 0; i < half; i++) {
      const d = frame[i] - frame[i + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmndf = new Float32Array(maxLag + 1);
  cmndf[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    running += diff[tau];
    cmndf[tau] = running > 0 ? (diff[tau] * tau) / running : 1;
  }

  let bestTau = -1;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmndf[tau] < 0.16) {
      while (tau + 1 <= maxLag && cmndf[tau + 1] < cmndf[tau]) tau++;
      bestTau = tau;
      break;
    }
  }
  if (bestTau <= 0) return 0;
  const hz = sampleRate / bestTau;
  return hz >= 70 && hz <= 420 ? Math.round(hz * 10) / 10 : 0;
}

export function downsampleToContour(values: number[], bins = 64): number[] {
  if (!values.length) return [];
  const out: number[] = [];
  for (let b = 0; b < bins; b++) {
    const start = Math.floor((b / bins) * values.length);
    const end = Math.max(start + 1, Math.floor(((b + 1) / bins) * values.length));
    const slice = values.slice(start, end).filter((v) => v > 0);
    if (!slice.length) {
      out.push(0);
    } else {
      out.push(Math.round(slice.reduce((a, x) => a + x, 0) / slice.length));
    }
  }
  return out;
}

export function encodeMonoWavBase64(chunks: Float32Array[], sampleRate: number): string {
  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const buffer = new ArrayBuffer(44 + totalLen * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalLen * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, totalLen * 2, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const clamped = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      offset += 2;
    }
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export function base64WavToUint8Array(b64: string): ArrayBuffer {
  const clean = b64.replace(/^data:audio\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}
