// 口型连续运动（用户定版 2026-11-28）：像真人说话一样，嘴随每个音节连续开合，
// 不是开/关两档、不是机械一开一闭。真实播放音频电平 → 连续开合度（0~1）→
// 在四张嘴型帧（闭嘴/微张/张嘴/大张）之间按比例交叉淡化，帧间平滑过渡。
// 这里只放纯函数，便于本地用模拟电平验证开合映射与无声闭嘴。

export const MOUTH_ANCHORS = [0, 0.34, 0.67, 1] as const; // neutral / talkSmall / talk / talkWide

/** 电平(0~1) → 目标开合度(0~1)：噪声门以下闭嘴，软曲线让中音量也有明显开合 */
export function levelToOpenness(level: number): number {
  const l = Math.max(0, Math.min(1, level));
  const gate = 0.035;
  if (l <= gate) return 0;
  const x = (l - gate) / (1 - gate);
  // 软压缩：小声音也看得出微张，大声音才大张
  return Math.pow(x, 0.62);
}

/**
 * 开合度平滑：起音快（跟上每个音节）、收音稍慢（停顿自然闭合不硬切）。
 * dtMs 为距上一帧毫秒数；返回新的开合度。
 */
export function smoothOpenness(prev: number, target: number, dtMs: number): number {
  const dt = Math.max(1, Math.min(100, dtMs));
  // 时间常数：张开 ~50ms 跟上音节；闭合 ~60ms——词间短停顿不硬切，
  // 句间停顿（>150ms 无声）能真正闭合，不残留张嘴
  const tau = target > prev ? 50 : 60;
  const k = 1 - Math.exp(-dt / tau);
  const next = prev + (target - prev) * k;
  // 贴近 0 时直接归零，保证无声时嘴完全闭合、不残留张嘴帧
  return next < 0.01 && target === 0 ? 0 : next;
}

/** 开合度 → 四张嘴型帧的交叉淡化权重（和为 1，连续过渡无跳变） */
export function mouthFrameWeights(openness: number): [number, number, number, number] {
  const o = Math.max(0, Math.min(1, openness));
  const w: [number, number, number, number] = [0, 0, 0, 0];
  for (let i = 0; i < MOUTH_ANCHORS.length - 1; i++) {
    const a = MOUTH_ANCHORS[i];
    const b = MOUTH_ANCHORS[i + 1];
    if (o >= a && o <= b) {
      const t = (o - a) / (b - a);
      w[i] = 1 - t;
      w[i + 1] = t;
      return w;
    }
  }
  w[3] = 1;
  return w;
}

/**
 * 无真实电平时的兜底（朗读等没有分析器的路径）：生成音节感的连续目标电平。
 * 每 110~260ms 换一个新目标（模拟音节），由 smoothOpenness 插值成连续运动，
 * 偶尔回到 0 模拟词间停顿。rand 可注入以便测试。
 */
export function createSyntheticLevelSource(rand: () => number = Math.random) {
  let target = 0;
  let nextChangeAt = 0;
  return (nowMs: number): number => {
    if (nowMs >= nextChangeAt) {
      target = rand() < 0.18 ? 0 : 0.18 + rand() * 0.62;
      nextChangeAt = nowMs + 110 + rand() * 150;
    }
    return target;
  };
}
