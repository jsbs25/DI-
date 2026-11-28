// 逐音口型来源（用户定版 2026-11-28）：按 Pip 的原理实时逐帧判定嘴型。
// 优先级：① 朗读/TTS 文字已知 → 按文字时间轴逐字对（最准，念什么字什么口型）；
// ② 稳声播放频谱 → 逐音判定主要元音；③ 实时语音频谱 → 同②。
// 都没有时返回 null，头像退回原有电平开合驱动。

import {
  buildVisemeTimeline,
  classifyVisemeFromSpectrum,
  spectrumFeaturesFromFreqData,
  visemeAtProgress,
  type VisemeState,
  type VisemeTimeline,
} from './visemeMotion.ts';
import { getSteadyVoiceFreqData, getSteadyVoicePlayback } from '../../utils/steadyVoicePlayer.ts';
import { getExpressiveSpeechPlayback } from '../../utils/expressiveSpeech.ts';

type FreqData = { freqDb: Float32Array; sampleRate: number; level: number } | null;

/**
 * 造一个给 CompanionAvatar 的 visemeSource。
 * getLiveFreqData：实时语音客户端的输出频谱读取（没有就传 undefined）。
 */
export function createCompanionVisemeSource(
  getLiveFreqData?: () => FreqData,
): () => VisemeState | null {
  let cachedText = '';
  let cachedTimeline: VisemeTimeline | null = null;
  const timelineFor = (text: string): VisemeTimeline => {
    if (text !== cachedText || !cachedTimeline) {
      cachedText = text;
      cachedTimeline = buildVisemeTimeline(text);
    }
    return cachedTimeline;
  };
  return () => {
    // ① 文字已知：稳声朗读 / expressive 朗读 → 逐字对口型
    const steady = getSteadyVoicePlayback();
    if (steady && steady.text) {
      return visemeAtProgress(timelineFor(steady.text), steady.progress);
    }
    const expressive = getExpressiveSpeechPlayback();
    if (expressive && expressive.text) {
      return visemeAtProgress(timelineFor(expressive.text), expressive.progress);
    }
    // ② 稳声频谱（文字没登记时）：逐音判元音
    const sf = getSteadyVoiceFreqData();
    if (sf && sf.level > 0.035) {
      return classifyVisemeFromSpectrum(spectrumFeaturesFromFreqData(sf.freqDb, sf.sampleRate, sf.level));
    }
    // ③ 实时语音频谱：逐音判元音，无声闭嘴
    const lf = getLiveFreqData?.() ?? null;
    if (lf) {
      return classifyVisemeFromSpectrum(spectrumFeaturesFromFreqData(lf.freqDb, lf.sampleRate, lf.level));
    }
    return null;
  };
}
