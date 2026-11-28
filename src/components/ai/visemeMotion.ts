// 逐音口型（用户定版 2026-11-28）：按 Pip 头像的原理——实时系统一帧一帧算，
// 嘴型全部对上：念什么音/字就是什么口型，不是只随音量开合。
// 两条路径：
//  ① 朗读/TTS（文字已知）：文字 → 口型时间轴（汉字按韵母分六类，声母 b/p/m 起头闭唇，
//     标点闭嘴停顿），按播放进度逐字走，念到哪个字嘴就是那个字的口型。
//  ② 实时语音（无文字时序）：真实播放音频的频谱特征（电平+频谱重心+频段能量）
//     逐帧判定主要元音口型（大张/圆唇/扁嘴/微张/闭嘴），无声闭嘴。
// 这里只放纯函数，便于本地用模拟文字/频谱逐帧验证。

import { VISEME_CLOSED_INITIAL_CHARS, VISEME_FINAL_CHARS } from './visemeTable.ts';

export type Viseme = 'closed' | 'small' | 'open' | 'wide' | 'round' | 'flat';

export interface VisemeState {
  viseme: Viseme;
  /** 开合度 0~1（同一口型内随音量微调） */
  openness: number;
}

const FINAL_CLASS = new Map<string, Viseme>();
for (const key of ['wide', 'round', 'open', 'flat', 'small'] as const) {
  for (const ch of VISEME_FINAL_CHARS[key]) FINAL_CLASS.set(ch, key);
}
const CLOSED_INITIAL = new Set([...VISEME_CLOSED_INITIAL_CHARS]);

const LATIN_VOWEL: Record<string, Viseme> = {
  a: 'wide', o: 'round', u: 'round', e: 'open', i: 'flat', y: 'flat',
};
const ARABIC_VISEME: Record<string, Viseme> = {
  'ا': 'wide', 'آ': 'wide', 'أ': 'wide', 'إ': 'open', 'و': 'round', 'ؤ': 'round',
  'ي': 'flat', 'ى': 'flat', 'ئ': 'flat', 'م': 'closed', 'ب': 'closed', 'ف': 'small',
};

export interface VisemeSegment {
  /** 在整段文字中的权重区间 [start, end)（按字数权重，不是秒） */
  start: number;
  end: number;
  viseme: Viseme;
  /** 触发这个口型的字（验收抽查用） */
  char: string;
}

export interface VisemeTimeline {
  segments: VisemeSegment[];
  totalWeight: number;
  text: string;
}

const isCjk = (ch: string) => ch >= '一' && ch <= '鿿';
const SENTENCE_END = new Set([...'。！？!?…']);
const CLAUSE_PAUSE = new Set([...'，、；：,;:']);

/**
 * 文字 → 口型时间轴。每个汉字拆成「声母段 + 韵母段」：声母 b/p/m 起头闭唇，
 * 其余声母微张；韵母段是这个字的口型。标点是闭嘴停顿。
 * 权重按字计，播放时按进度比例走——念到哪个字，嘴就是哪个字的口型。
 */
export function buildVisemeTimeline(text: string): VisemeTimeline {
  const segments: VisemeSegment[] = [];
  let w = 0;
  const push = (viseme: Viseme, weight: number, char: string) => {
    if (weight <= 0) return;
    segments.push({ start: w, end: w + weight, viseme, char });
    w += weight;
  };
  for (const ch of text) {
    // 标点停顿权重按 TTS 实际停顿时长校准（句末停顿明显长于一个音节，
    // 旧权重太短会让口型越走越超前于声音）
    if (SENTENCE_END.has(ch)) { push('closed', 1.5, ch); continue; }
    if (CLAUSE_PAUSE.has(ch)) { push('closed', 0.8, ch); continue; }
    if (/\s/.test(ch)) { push('closed', 0.3, ch); continue; }
    if (isCjk(ch)) {
      const finalClass = FINAL_CLASS.get(ch) ?? 'small';
      // 声母段（约 1/4 字时长）：b/p/m 闭唇，其余微张起音
      push(CLOSED_INITIAL.has(ch) ? 'closed' : 'small', 0.26, ch);
      // 韵母段：这个字的口型
      push(finalClass, 0.74, ch);
      continue;
    }
    const lower = ch.toLowerCase();
    if (LATIN_VOWEL[lower]) { push(LATIN_VOWEL[lower], 0.5, ch); continue; }
    if (ARABIC_VISEME[ch]) { push(ARABIC_VISEME[ch], 0.55, ch); continue; }
    if (/[bpm]/.test(lower)) { push('closed', 0.35, ch); continue; }
    if (/[a-z]/.test(lower)) { push('small', 0.35, ch); continue; }
    if (/[0-9]/.test(ch)) { push('small', 0.8, ch); continue; }
    // 其余符号/表情等不发音，跳过不占时
  }
  return { segments, totalWeight: w, text };
}

/** 播放进度（0~1）→ 当前口型。进度之外（还没开始/已播完）闭嘴。 */
export function visemeAtProgress(timeline: VisemeTimeline, progress: number): VisemeState {
  if (timeline.totalWeight <= 0 || progress < 0 || progress >= 1) {
    return { viseme: 'closed', openness: 0 };
  }
  const at = progress * timeline.totalWeight;
  // 二分查找当前段
  let lo = 0;
  let hi = timeline.segments.length - 1;
  let seg = timeline.segments[hi];
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = timeline.segments[mid];
    if (at < s.start) hi = mid - 1;
    else if (at >= s.end) lo = mid + 1;
    else { seg = s; break; }
  }
  const openness =
    seg.viseme === 'wide' ? 1 :
    seg.viseme === 'round' ? 0.8 :
    seg.viseme === 'open' ? 0.72 :
    seg.viseme === 'flat' ? 0.5 :
    seg.viseme === 'small' ? 0.38 : 0;
  return { viseme: seg.viseme, openness };
}

/** 频谱特征：电平 + 频谱重心 + 低/中/高频段能量占比 + 共振峰（F1/F2） */
export interface SpectrumFeatures {
  level: number; // 0~1 时域电平
  centroidHz: number; // 频谱重心
  lowRatio: number; // 100~500Hz 能量占比
  midRatio: number; // 500~1500Hz
  highRatio: number; // 1500~4500Hz
  /** 第一共振峰频率（200~1000Hz 内最强峰）；0 表示没找到 */
  f1Hz: number;
  /** 第二共振峰频率（F1 以上 700~3200Hz 内最强峰）；0 表示没找到 */
  f2Hz: number;
  /** 共振峰突出度 0~1：峰越尖锐越接近 1；擦音/噪声频谱平坦，接近 0 */
  formantStrength: number;
}

/** 抛物线插值求峰值频率（对数幅度），提高低分辨率 FFT 下的峰位精度 */
function peakFreqInterpolated(mags: Float32Array, idx: number, binHz: number): number {
  if (idx <= 0 || idx >= mags.length - 1) return idx * binHz;
  const a = Math.log(Math.max(1e-9, mags[idx - 1]));
  const b = Math.log(Math.max(1e-9, mags[idx]));
  const c = Math.log(Math.max(1e-9, mags[idx + 1]));
  const denom = a - 2 * b + c;
  const delta = denom !== 0 ? 0.5 * (a - c) / denom : 0;
  return (idx + Math.max(-1, Math.min(1, delta))) * binHz;
}

/** 由 AnalyserNode 频域数据（dB）算频谱特征；纯函数可测 */
export function spectrumFeaturesFromFreqData(
  freqDb: Float32Array,
  sampleRate: number,
  level: number,
): SpectrumFeatures {
  const binHz = sampleRate / 2 / Math.max(1, freqDb.length);
  const mags = new Float32Array(freqDb.length);
  let sum = 0;
  let weighted = 0;
  let low = 0;
  let mid = 0;
  let high = 0;
  for (let i = 0; i < freqDb.length; i++) {
    // dB → 线性能量（-100dB 以下视为 0）
    const mag = Math.pow(10, Math.max(-100, freqDb[i]) / 20);
    mags[i] = mag;
    const hz = i * binHz;
    if (hz < 60 || hz > 6000) continue;
    sum += mag;
    weighted += mag * hz;
    if (hz < 500) low += mag;
    else if (hz < 1500) mid += mag;
    else if (hz < 4500) high += mag;
  }
  const total = Math.max(1e-9, low + mid + high);

  // 共振峰峰位：元音的口型由 F1/F2 决定（啊 F1 高、衣 F1 低 F2 高、呜 F1/F2 都低），
  // 只看频段能量占比分不清（旧版 /o/、/i/ 永远判成 open，就是这个原因）。
  const binAt = (hz: number) => Math.max(1, Math.min(freqDb.length - 2, Math.round(hz / binHz)));
  const findPeak = (fromHz: number, toHz: number): { hz: number; mag: number } => {
    let best = -1;
    let bestMag = 0;
    for (let i = binAt(fromHz); i <= binAt(toHz); i++) {
      if (mags[i] > bestMag) { bestMag = mags[i]; best = i; }
    }
    return best < 0 ? { hz: 0, mag: 0 } : { hz: peakFreqInterpolated(mags, best, binHz), mag: bestMag };
  };
  const f1 = findPeak(200, 1000);
  const f2 = findPeak(Math.max(700, f1.hz + 150), 3200);
  // 突出度：峰值相对 200~3200Hz 中位能量的倍数
  const band: number[] = [];
  for (let i = binAt(200); i <= binAt(3200); i++) band.push(mags[i]);
  band.sort((x, y) => x - y);
  const median = band.length ? band[Math.floor(band.length / 2)] : 0;
  const peakMag = Math.max(f1.mag, f2.mag);
  const formantStrength = median > 1e-9
    ? Math.max(0, Math.min(1, (peakMag / median - 1.6) / 5))
    : 0;

  return {
    level,
    centroidHz: sum > 0 ? weighted / sum : 0,
    lowRatio: low / total,
    midRatio: mid / total,
    highRatio: high / total,
    f1Hz: f1.hz,
    f2Hz: f2.hz,
    formantStrength,
  };
}

/**
 * 实时语音逐帧口型判定（单帧纯函数）：按共振峰 F1/F2 区分主要元音——
 * 啊 F1 高（≥600）；衣/鱼 F1 低、F2 高；呜 F1/F2 都低；哦 F1 中、F2 低；
 * 饿 F1 中、F2 高。共振峰不明显时（擦音/辅音过渡）退回频段能量启发式。
 * 无声闭嘴。开合度随电平走，正常说话音量下就能张满。
 */
export function classifyVisemeFromSpectrum(f: SpectrumFeatures): VisemeState {
  if (f.level <= 0.03) return { viseme: 'closed', openness: 0 };
  const openness = Math.min(1, Math.pow(Math.max(0, (f.level - 0.03) / 0.5), 0.8));
  // 擦音（s/sh/f）：重心极高且没有尖锐共振峰 → 微张
  if (f.centroidHz > 3400 && f.formantStrength < 0.35) {
    return { viseme: 'small', openness: Math.min(openness, 0.4) };
  }
  // 共振峰判定（元音主体）
  if (f.formantStrength >= 0.22 && f.f1Hz > 0) {
    if (f.f1Hz >= 600) return { viseme: 'wide', openness: Math.max(openness, 0.6) };
    // 平坦谱「啊」：能量铺满 200~1400Hz 时峰值拾取会落在平台边缘（假低 F1），
    // 误判圆唇。中频能量明显主导且重心在中段时，F1 实际在高位 → 大张。
    if (f.midRatio > 0.55 && f.midRatio > f.lowRatio * 2 && f.centroidHz > 650) {
      return { viseme: 'wide', openness: Math.max(openness, 0.6) };
    }
    if (f.f1Hz <= 430) {
      return f.f2Hz >= 1650
        ? { viseme: 'flat', openness: Math.max(openness, 0.45) }
        : { viseme: 'round', openness: Math.max(openness, 0.5) };
    }
    // F1 中段：F2 高是饿（open），F2 低是哦（round）
    return f.f2Hz >= 1500
      ? { viseme: 'open', openness }
      : { viseme: 'round', openness: Math.max(openness, 0.5) };
  }
  // 共振峰弱（辅音/过渡帧）：频段能量兜底
  if (f.lowRatio > 0.5 && f.centroidHz < 900) return { viseme: 'round', openness: Math.max(openness, 0.5) };
  if (f.centroidHz > 1600 && f.highRatio > 0.3) return { viseme: 'flat', openness: Math.max(openness, 0.45) };
  if (f.level > 0.4 && f.lowRatio + f.midRatio > 0.7) return { viseme: 'wide', openness: Math.max(openness, 0.6) };
  if (f.level > 0.16) return { viseme: 'open', openness };
  return { viseme: 'small', openness: Math.min(openness, 0.45) };
}

/**
 * 带状态的频谱口型分类器（运行时用）：特征先做指数平滑再判定，
 * 口型切换要连续两帧确认（闭嘴↔张嘴除外，立即跟随电平），
 * 开合度按近期峰值电平自适应归一——不管音量大小，正常说话都能张满，
 * 也不会一帧一个口型乱跳。每个头像一条语音路径建一个实例。
 */
export function createSpectrumVisemeClassifier(): (f: SpectrumFeatures, nowMs?: number) => VisemeState {
  let ema: SpectrumFeatures | null = null;
  let peak = 0;
  let lastTs = 0;
  let curClass: Viseme = 'closed';
  let pendingClass: Viseme = 'closed';
  let pendingCount = 0;
  return (f, nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()) => {
    const dt = lastTs ? Math.max(1, Math.min(100, nowMs - lastTs)) : 16;
    lastTs = nowMs;
    peak = Math.max(peak * Math.exp(-dt / 2500), f.level);
    const a = 1 - Math.exp(-dt / 45);
    if (!ema) {
      ema = { ...f };
    } else {
      ema = {
        level: ema.level + (f.level - ema.level) * a,
        centroidHz: ema.centroidHz + (f.centroidHz - ema.centroidHz) * a,
        lowRatio: ema.lowRatio + (f.lowRatio - ema.lowRatio) * a,
        midRatio: ema.midRatio + (f.midRatio - ema.midRatio) * a,
        highRatio: ema.highRatio + (f.highRatio - ema.highRatio) * a,
        f1Hz: ema.f1Hz + (f.f1Hz - ema.f1Hz) * a,
        f2Hz: ema.f2Hz + (f.f2Hz - ema.f2Hz) * a,
        formantStrength: ema.formantStrength + (f.formantStrength - ema.formantStrength) * a,
      };
    }
    // 原始电平立即门控：声音一停嘴立刻闭上，不等平滑电平慢慢衰减
    if (f.level <= 0.03) {
      curClass = 'closed';
      pendingCount = 0;
      return { viseme: 'closed', openness: 0 };
    }
    const raw = classifyVisemeFromSpectrum(ema);
    if (raw.viseme === curClass) {
      pendingCount = 0;
    } else if (raw.viseme === 'closed' || curClass === 'closed') {
      curClass = raw.viseme;
      pendingCount = 0;
    } else if (raw.viseme === pendingClass) {
      pendingCount += 1;
      if (pendingCount >= 2) { curClass = raw.viseme; pendingCount = 0; }
    } else {
      pendingClass = raw.viseme;
      pendingCount = 1;
    }
    if (curClass === 'closed') return { viseme: 'closed', openness: 0 };
    // 开合度用原始电平（响应快）按近期峰值归一
    let openness = Math.min(1, Math.pow(Math.max(0, f.level) / Math.max(peak, 0.28), 0.8));
    if (curClass === 'wide') openness = Math.max(openness, 0.6);
    else if (curClass === 'round') openness = Math.max(openness, 0.5);
    else if (curClass === 'flat') openness = Math.max(openness, 0.45);
    else if (curClass === 'small') openness = Math.min(openness, 0.45);
    return { viseme: curClass, openness };
  };
}

/**
 * 连续口型参数（用户定版 2026-11-28 17:06：不要几张静态帧叠加淡入淡出，
 * 要按 Pip 头像的原理实时逐帧算）：渲染层只保留一张闭嘴常态底图，
 * 嘴部贴图按这里给出的参数做连续形变——openness 控制纵向张合，
 * width 控制横向宽窄（圆唇收窄、扁嘴拉宽）。参数逐帧由音素/频谱算出，
 * 渲染层再做平滑，嘴型是算出来的，不是切帧切出来的。
 */
export interface MouthParams {
  /** 纵向开合度 0~1（0 = 闭嘴，只显示常态脸本身的嘴） */
  openness: number;
  /** 横向宽窄倍率：圆唇 ~0.6，扁嘴 ~1.32，常态 1 */
  width: number;
}

export function visemeMouthParams(state: VisemeState): MouthParams {
  const o = Math.max(0, Math.min(1, state.openness));
  switch (state.viseme) {
    case 'closed': return { openness: 0, width: 1 };
    case 'small': return { openness: o * 0.55, width: 1.0 };
    case 'open': return { openness: o, width: 1.02 };
    case 'wide': return { openness: o, width: 1.14 };
    case 'round': return { openness: o, width: 0.6 };
    case 'flat': return { openness: o * 0.6, width: 1.32 };
  }
}

/** 只有电平、没有逐音信息时的连续参数：张得越大略越宽 */
export function levelMouthParams(openness: number): MouthParams {
  const o = Math.max(0, Math.min(1, openness));
  return { openness: o, width: 1 + 0.14 * o };
}

/** 口型 → 六张嘴帧权重（闭嘴底图恒 1 由渲染层锚定，这里给各张嘴帧的目标权重） */
export interface VisemeFrameWeights {
  talkSmall: number;
  talk: number;
  talkWide: number;
  talkRound: number;
  talkFlat: number;
}

export function visemeFrameWeights(state: VisemeState): VisemeFrameWeights {
  const o = Math.max(0, Math.min(1, state.openness));
  const w: VisemeFrameWeights = { talkSmall: 0, talk: 0, talkWide: 0, talkRound: 0, talkFlat: 0 };
  switch (state.viseme) {
    case 'closed':
      break;
    case 'small':
      w.talkSmall = Math.max(0.35, o);
      break;
    case 'open':
      // 微张 ↔ 张嘴 之间按开合度过渡
      w.talkSmall = Math.max(0, 1 - o * 1.6);
      w.talk = Math.min(1, o * 1.35);
      break;
    case 'wide':
      w.talk = Math.max(0, 1 - o);
      w.talkWide = o;
      break;
    case 'round':
      w.talkRound = Math.max(0.5, o);
      w.talkSmall = Math.max(0, 0.5 - o * 0.5);
      break;
    case 'flat':
      w.talkFlat = Math.max(0.5, o);
      w.talkSmall = Math.max(0, 0.5 - o * 0.5);
      break;
  }
  return w;
}
