/**
 * ONE · TTS 朗读高亮跟随（前端，Round 2B）
 *
 * 服务端 /api/ai/tts 在请求带 segments 时增量返回 timings（长度比例估算，
 * estimated:true）。前端按 audio.currentTime 找当前 segment 并高亮；
 * 服务端没返回 timings 时，可用音频总时长在前端按同样比例兜底估算。
 * 朗读结束由调用方清除高亮（speakingBlockKey 置 null）。
 */

export interface TtsSegmentTiming {
  segmentId: string;
  startSec: number;
  endSec: number;
  estimated: boolean;
}

/** 给定播放时刻返回当前 segmentId；不在任何区间内返回 null。 */
export function activeSegmentAt(timings: TtsSegmentTiming[], currentTimeSec: number): string | null {
  if (!Array.isArray(timings) || timings.length === 0 || !Number.isFinite(currentTimeSec)) return null;
  for (const t of timings) {
    if (currentTimeSec >= t.startSec && currentTimeSec < t.endSec) return t.segmentId;
  }
  const last = timings[timings.length - 1];
  if (currentTimeSec >= last.endSec && currentTimeSec <= last.endSec + 0.05) return last.segmentId;
  return null;
}

/**
 * 前端兜底估算：已知音频总时长时按文本长度比例分配区间（与服务端同口径）。
 * 总时长未知/非法时返回 []，调用方不启用高亮。
 */
export function estimateTimingsFromDuration(
  segments: Array<{ id: string; text: string }>,
  durationSec: number
): TtsSegmentTiming[] {
  const cleaned = (Array.isArray(segments) ? segments : []).filter(
    (s) => s && typeof s.id === 'string' && s.id && typeof s.text === 'string' && s.text.trim()
  );
  if (cleaned.length === 0 || !Number.isFinite(durationSec) || durationSec <= 0) return [];
  const weights = cleaned.map((s) => Math.max(1, s.text.replace(/\s/g, '').length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const out: TtsSegmentTiming[] = [];
  let cursor = 0;
  cleaned.forEach((s, i) => {
    const span = (weights[i] / totalWeight) * durationSec;
    const endSec = i === cleaned.length - 1 ? durationSec : cursor + span;
    out.push({ segmentId: s.id, startSec: cursor, endSec, estimated: true });
    cursor = endSec;
  });
  return out;
}
