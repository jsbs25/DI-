// 去重（M2-F）：SHA-256 精确 + SimHash-64 近重复（汉明距离）
import { createHash } from 'node:crypto';
import { tokenize } from '../multilingual/normalize.ts';

export function contentHash(text: string): string {
  return createHash('sha256').update(text.replace(/\s+/g, ' ').trim()).digest('hex');
}

function fnv1a64(str: string): bigint {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = (1n << 64n) - 1n;
  for (let i = 0; i < str.length; i++) {
    hash ^= BigInt(str.charCodeAt(i));
    hash = (hash * prime) & mask;
  }
  return hash;
}

/** SimHash-64：token 词频加权。返回 16 位 hex。 */
export function simHash(text: string): string {
  const weights = new Array<number>(64).fill(0);
  const freq = new Map<string, number>();
  for (const t of tokenize(text).slice(0, 5000)) freq.set(t, (freq.get(t) || 0) + 1);
  for (const [tok, count] of freq) {
    const h = fnv1a64(tok);
    const w = Math.min(count, 10);
    for (let i = 0; i < 64; i++) {
      weights[i] += ((h >> BigInt(i)) & 1n) === 1n ? w : -w;
    }
  }
  let result = 0n;
  for (let i = 0; i < 64; i++) if (weights[i] > 0) result |= 1n << BigInt(i);
  return result.toString(16).padStart(16, '0');
}

export function hammingDistance(aHex: string, bHex: string): number {
  let x = BigInt('0x' + (aHex || '0')) ^ BigInt('0x' + (bHex || '0'));
  let dist = 0;
  while (x) { dist += Number(x & 1n); x >>= 1n; }
  return dist;
}

/** 近重复阈值：64 位中 ≤3 位不同视为近重复 */
export const NEAR_DUP_THRESHOLD = 3;
export function isNearDuplicate(aHex: string, bHex: string): boolean {
  if (!aHex || !bHex) return false;
  return hammingDistance(aHex, bHex) <= NEAR_DUP_THRESHOLD;
}
