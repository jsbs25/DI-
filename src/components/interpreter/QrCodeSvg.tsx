import React, { useMemo } from 'react';

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

const VERSION_L_SPECS: Record<
  number,
  { totalData: number; ecPerBlock: number; blocks: Array<[number, number]>; align: number[] }
> = {
  1: { totalData: 19, ecPerBlock: 7, blocks: [[1, 19]], align: [] },
  2: { totalData: 34, ecPerBlock: 10, blocks: [[1, 34]], align: [6, 18] },
  3: { totalData: 55, ecPerBlock: 15, blocks: [[1, 55]], align: [6, 22] },
  4: { totalData: 80, ecPerBlock: 20, blocks: [[1, 80]], align: [6, 26] },
  5: { totalData: 108, ecPerBlock: 26, blocks: [[1, 108]], align: [6, 30] },
  6: { totalData: 136, ecPerBlock: 18, blocks: [[2, 68]], align: [6, 34] },
  7: { totalData: 156, ecPerBlock: 20, blocks: [[2, 78]], align: [6, 22, 38] },
  8: { totalData: 194, ecPerBlock: 24, blocks: [[2, 97]], align: [6, 24, 42] },
  9: { totalData: 232, ecPerBlock: 30, blocks: [[2, 116]], align: [6, 26, 46] },
  10: { totalData: 274, ecPerBlock: 18, blocks: [[2, 68], [2, 69]], align: [6, 28, 50] },
  11: { totalData: 324, ecPerBlock: 20, blocks: [[4, 81]], align: [6, 30, 54] },
  12: { totalData: 370, ecPerBlock: 24, blocks: [[2, 92], [2, 93]], align: [6, 32, 58] },
};

function computeBch15_5(data5: number): number {
  let d = data5 << 10;
  const gen = 0x537;
  for (let i = 14; i >= 10; i--) {
    if ((d >>> i) & 1) d ^= gen << (i - 10);
  }
  return ((data5 << 10) | d) ^ 0x5412;
}

function computeBch18_6(version: number): number {
  let d = version << 12;
  const gen = 0x1f25;
  for (let i = 17; i >= 12; i--) {
    if ((d >>> i) & 1) d ^= gen << (i - 12);
  }
  return (version << 12) | d;
}

export function encodeQrMatrix(text: string): { size: number; modules: boolean[][] } | null {
  const utf8 = new TextEncoder().encode(text);
  let version = 0;
  for (let v = 1; v <= 12; v++) {
    const countBits = v <= 9 ? 8 : 16;
    const overheadBits = 4 + countBits;
    if (overheadBits + utf8.length * 8 <= VERSION_L_SPECS[v].totalData * 8) {
      version = v;
      break;
    }
  }
  if (version === 0) return null;

  const spec = VERSION_L_SPECS[version];
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4);
  pushBits(utf8.length, version <= 9 ? 8 : 16);
  for (const b of utf8) pushBits(b, 8);

  const totalDataBits = spec.totalData * 8;
  pushBits(0, Math.min(4, totalDataBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = new Uint8Array(spec.totalData);
  let idx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    dataBytes[idx++] = byte;
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (idx < spec.totalData) {
    dataBytes[idx++] = padBytes[padIdx % 2];
    padIdx++;
  }

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (const [count, len] of spec.blocks) {
    for (let b = 0; b < count; b++) {
      const slice = dataBytes.slice(offset, offset + len);
      offset += len;
      dataBlocks.push(slice);
      ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
    }
  }

  const interleaved: number[] = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) if (i < blk.length) interleaved.push(blk[i]);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) interleaved.push(ec[i]);
  }

  const size = version * 4 + 17;
  const modules: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const isFunc: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    modules[r][c] = dark;
    isFunc[r][c] = true;
  };

  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const dark =
          dr >= 0 &&
          dr <= 6 &&
          dc >= 0 &&
          dc <= 6 &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  for (const cr of spec.align) {
    for (const cc of spec.align) {
      // Only the three finder-pattern overlaps are skipped. Alignment patterns
      // that cross timing row/column 6 are still required (especially v7+).
      const overlapsFinder =
        (cr === 6 && cc === 6) ||
        (cr === 6 && cc === size - 7) ||
        (cr === size - 7 && cc === 6);
      if (overlapsFinder) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFunc(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  setFunc(size - 8, 8, true);

  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunc[8][i] = true;
      isFunc[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    isFunc[8][size - 1 - i] = true;
    isFunc[size - 1 - i][8] = true;
  }

  if (version >= 7) {
    const vBits = computeBch18_6(version);
    for (let i = 0; i < 18; i++) {
      const dark = Boolean((vBits >>> i) & 1);
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, dark);
      setFunc(b, a, dark);
    }
  }

  const maskId = 0;
  let bitIndex = 0;
  const totalBits = interleaved.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r][c]) continue;
        let dark = false;
        if (bitIndex < totalBits) {
          const byte = interleaved[bitIndex >>> 3];
          dark = Boolean((byte >>> (7 - (bitIndex & 7))) & 1);
          bitIndex++;
        }
        if ((r + c) % 2 === 0) dark = !dark;
        modules[r][c] = dark;
      }
    }
  }

  const fmt = computeBch15_5((0b01 << 3) | maskId);
  for (let i = 0; i <= 5; i++) modules[8][i] = Boolean((fmt >>> (14 - i)) & 1);
  modules[8][7] = Boolean((fmt >>> 8) & 1);
  modules[8][8] = Boolean((fmt >>> 7) & 1);
  modules[7][8] = Boolean((fmt >>> 6) & 1);
  for (let i = 0; i <= 5; i++) modules[5 - i][8] = Boolean((fmt >>> (5 - i)) & 1);
  for (let i = 0; i < 8; i++) modules[8][size - 1 - i] = Boolean((fmt >>> i) & 1);
  for (let i = 0; i < 7; i++) modules[size - 7 + i][8] = Boolean((fmt >>> (14 - i)) & 1);

  return { size, modules };
}

export const QrCodeSvg: React.FC<{ value: string; size?: number; className?: string }> = ({
  value,
  size = 200,
  className = '',
}) => {
  const qr = useMemo(() => encodeQrMatrix(value), [value]);
  if (!qr) return null;
  const quiet = 4;
  const viewSize = qr.size + quiet * 2;
  const rects: string[] = [];
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r][c]) rects.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
    }
  }
  return (
    <svg width={size} height={size} viewBox={`0 0 ${viewSize} ${viewSize}`} shapeRendering="crispEdges" className={className} role="img" aria-label="QR Code">
      <rect width={viewSize} height={viewSize} fill="#FFFFFF" />
      <path d={rects.join('')} fill="#111111" />
    </svg>
  );
};
