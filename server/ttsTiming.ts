/**
 * ONE · TTS 朗读时间区间估算（Round 2B P0-3 / 本轮第 4 项）
 *
 * 借鉴 EPUB 3 Media Overlays 的「文本锚点 + 时间区间」模型：
 * 服务端 TTS 响应增量返回 segment → [startSec, endSec] 映射，前端按
 * audio.currentTime 高亮当前 segment/句。
 *
 * 诚实边界：谷歌 Gemini TTS 不返回词级/句级时间戳，本模块按文本长度比例
 * 估算区间并一律标注 estimated: true，绝不冒充精确时间戳。若调用方能提供
 * 真实音频总时长（durationSec），则按比例分配到该总时长，精度更高；
 * 否则按语言经验语速（字/秒）估算总时长。
 */

export interface TtsTimingSegmentInput {
  id: string;
  text: string;
}

export interface TtsSegmentTiming {
  segmentId: string;
  startSec: number;
  endSec: number;
  /** 恒为 true：区间为长度比例估算，非 TTS 引擎返回的精确时间戳 */
  estimated: true;
}

/** 各语言经验朗读速度（字符/秒，含标点停顿的粗略均值，仅用于估算总时长）。 */
const CHARS_PER_SEC: Record<string, number> = {
  zh: 4.2,
  ar: 9.5,
  en: 13.5,
  fr: 13,
  es: 14,
  ja: 6.5,
  ko: 7.5,
  ru: 11,
  de: 12,
  it: 13,
};

function charsPerSecFor(lang?: string): number {
  const code = String(lang || 'zh').toLowerCase().slice(0, 2);
  return CHARS_PER_SEC[code] || 10;
}

/** 有效朗读字符数：空白不计，标点按半个字符计（停顿折算）。 */
export function speakableLength(text: string): number {
  const s = String(text || '');
  let n = 0;
  for (const ch of s) {
    if (/\s/.test(ch)) continue;
    if (/[。！？.!?؛،,、：:；;…—-]/.test(ch)) n += 0.5;
    else n += 1;
  }
  return n;
}

/**
 * 按长度比例估算每段的时间区间。
 * - segments 为空或全为空文本 → 返回 []（前端不启用高亮，行为与旧版一致）。
 * - durationSec 提供且为正数 → 区间总和对齐该时长；否则按语速估算总时长，
 *   每段至少 0.4 秒，避免零长区间。
 */
export function estimateSegmentTimings(
  segments: TtsTimingSegmentInput[],
  opts: { lang?: string; durationSec?: number } = {}
): TtsSegmentTiming[] {
  const cleaned = (Array.isArray(segments) ? segments : [])
    .filter((s) => s && typeof s.id === 'string' && s.id && typeof s.text === 'string' && s.text.trim())
    .slice(0, 200);
  if (cleaned.length === 0) return [];
  const weights = cleaned.map((s) => Math.max(1, speakableLength(s.text)));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const provided = Number(opts.durationSec);
  const totalSec =
    Number.isFinite(provided) && provided > 0
      ? provided
      : Math.max(cleaned.length * 0.4, totalWeight / charsPerSecFor(opts.lang));
  const timings: TtsSegmentTiming[] = [];
  let cursor = 0;
  cleaned.forEach((s, i) => {
    const span = (weights[i] / totalWeight) * totalSec;
    const startSec = cursor;
    const endSec = i === cleaned.length - 1 ? totalSec : cursor + span;
    timings.push({
      segmentId: s.id,
      startSec: Math.round(startSec * 1000) / 1000,
      endSec: Math.round(endSec * 1000) / 1000,
      estimated: true,
    });
    cursor = endSec;
  });
  return timings;
}

/** 给定播放时刻，返回当前应高亮的 segmentId；不在任何区间内返回 null。 */
export function activeSegmentAt(timings: TtsSegmentTiming[], currentTimeSec: number): string | null {
  if (!Array.isArray(timings) || timings.length === 0 || !Number.isFinite(currentTimeSec)) return null;
  for (const t of timings) {
    if (currentTimeSec >= t.startSec && currentTimeSec < t.endSec) return t.segmentId;
  }
  // 恰好播完最后一帧时保持最后一段高亮，避免结束瞬间闪烁
  const last = timings[timings.length - 1];
  if (currentTimeSec >= last.endSec && currentTimeSec <= last.endSec + 0.05) return last.segmentId;
  return null;
}
