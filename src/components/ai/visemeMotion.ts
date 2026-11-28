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
    if (SENTENCE_END.has(ch)) { push('closed', 1.1, ch); continue; }
    if (CLAUSE_PAUSE.has(ch)) { push('closed', 0.55, ch); continue; }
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

/** 频谱特征：电平 + 频谱重心 + 低/中/高频段能量占比 */
export interface SpectrumFeatures {
  level: number; // 0~1 时域电平
  centroidHz: number; // 频谱重心
  lowRatio: number; // 100~500Hz 能量占比
  midRatio: number; // 500~1500Hz
  highRatio: number; // 1500~4500Hz
}

/** 由 AnalyserNode 频域数据（dB）算频谱特征；纯函数可测 */
export function spectrumFeaturesFromFreqData(
  freqDb: Float32Array,
  sampleRate: number,
  level: number,
): SpectrumFeatures {
  const binHz = sampleRate / 2 / Math.max(1, freqDb.length);
  let sum = 0;
  let weighted = 0;
  let low = 0;
  let mid = 0;
  let high = 0;
  for (let i = 0; i < freqDb.length; i++) {
    const hz = i * binHz;
    if (hz < 60 || hz > 6000) continue;
    // dB → 线性能量（-100dB 以下视为 0）
    const mag = Math.pow(10, Math.max(-100, freqDb[i]) / 20);
    sum += mag;
    weighted += mag * hz;
    if (hz < 500) low += mag;
    else if (hz < 1500) mid += mag;
    else if (hz < 4500) high += mag;
  }
  const total = Math.max(1e-9, low + mid + high);
  return {
    level,
    centroidHz: sum > 0 ? weighted / sum : 0,
    lowRatio: low / total,
    midRatio: mid / total,
    highRatio: high / total,
  };
}

/**
 * 实时语音逐帧口型判定：按频谱区分主要元音——
 * 圆唇（哦/呜）能量压在低频、重心低；扁嘴（衣）重心高、高频多；
 * 大张（啊）低中频都强且电平大；张嘴中（饿）居中；擦音/弱音微张；无声闭嘴。
 */
export function classifyVisemeFromSpectrum(f: SpectrumFeatures): VisemeState {
  if (f.level <= 0.035) return { viseme: 'closed', openness: 0 };
  const openness = Math.min(1, Math.pow(Math.max(0, (f.level - 0.035) / 0.965), 0.62));
  // 擦音（s/sh/f）：重心极高、电平不高 → 微张
  if (f.centroidHz > 3200 && f.level < 0.35) return { viseme: 'small', openness: Math.min(openness, 0.4) };
  // 圆唇：低频占主导
  if (f.lowRatio > 0.52 && f.centroidHz < 850) return { viseme: 'round', openness: Math.max(openness, 0.55) };
  // 扁嘴：重心高、高频多
  if (f.centroidHz > 1650 && f.highRatio > 0.3) return { viseme: 'flat', openness: Math.max(openness, 0.45) };
  // 大张：电平大且低中频饱满
  if (f.level > 0.55 && f.lowRatio + f.midRatio > 0.72) return { viseme: 'wide', openness };
  // 张嘴中
  if (f.level > 0.22) return { viseme: 'open', openness };
  return { viseme: 'small', openness };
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
