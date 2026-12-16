/**
 * Deterministic Traditional-to-Simplified Chinese normalization for EARTH ONE.
 *
 * Guarantees that all Chinese ASR transcripts, real-time translations, polished notes,
 * summaries, and tutor responses strictly output Mainland Simplified Chinese (zh-Hans),
 * while safely preserving Japanese text containing Kana.
 */
import * as OpenCC from 'opencc-js';

const HAN_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
const KANA_RE = /[\u3040-\u309F\u30A0-\u30FF]/;

let twpToCn: ((input: string) => string) | null = null;
let hkToCn: ((input: string) => string) | null = null;
let tToCn: ((input: string) => string) | null = null;

function ensureConverters() {
  if (!twpToCn) {
    twpToCn = OpenCC.Converter({ from: 'twp', to: 'cn' });
    hkToCn = OpenCC.Converter({ from: 'hk', to: 'cn' });
    tToCn = OpenCC.Converter({ from: 't', to: 'cn' });
  }
}

/**
 * Converts Traditional Chinese characters & Taiwan/HK regional idioms to standard
 * Mainland Simplified Chinese (zh-Hans).
 * Fast no-op when input contains no Han characters.
 */
export function toSimplifiedChinese(input: string): string {
  const raw = String(input ?? '');
  if (!raw || !HAN_RE.test(raw)) return raw;
  ensureConverters();
  let out = twpToCn!(raw);
  out = hkToCn!(out);
  out = tToCn!(out);
  out = out.replace(/语音辨识/g, '语音识别');
  return out;
}

/**
 * Normalizes text to Simplified Chinese unless the language is explicitly Japanese
 * or the text contains Japanese Kana.
 */
export function normalizeChineseScript(input: string, lang?: string | null): string {
  const raw = String(input ?? '');
  if (!raw || !HAN_RE.test(raw)) return raw;
  const base = String(lang || '').trim().toLowerCase().split(/[-_]/)[0];
  if (base === 'ja') return raw;
  if (base !== 'zh' && base !== 'yue' && KANA_RE.test(raw)) return raw;
  return toSimplifiedChinese(raw);
}
