// 逐音口型来源（用户定版 2026-11-28）：按 Pip 的原理实时逐帧判定嘴型。
// 优先级：① 朗读/TTS 文字已知 → 按文字时间轴逐字对（最准，念什么字什么口型）；
// ② 稳声播放频谱 → 逐音判定主要元音；③ 实时语音频谱 → 同②。
// 都没有时返回 null，头像退回原有电平开合驱动。

import {
  buildVisemeTimeline,
  createSpectrumVisemeClassifier,
  spectrumFeaturesFromFreqData,
  visemeAtProgress,
  type VisemeState,
  type VisemeTimeline,
} from './visemeMotion.ts';
import { getSteadyVoiceFreqData, getSteadyVoiceLevel, getSteadyVoicePlayback } from '../../utils/steadyVoicePlayer.ts';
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
  // 频谱路径用带状态分类器：特征平滑 + 口型驻留 + 开合度自适应，
  // 避免逐帧硬判定一帧一个口型乱跳（用户实测「嘴型还是不对」的来源之一）
  const spectrumClassifier = createSpectrumVisemeClassifier();
  return () => {
    // ① 文字已知：稳声朗读 / expressive 朗读 → 逐字对口型
    const steady = getSteadyVoicePlayback();
    if (steady && steady.text) {
      const st = visemeAtProgress(timelineFor(steady.text), steady.progress);
      // 电平门控：口型形状按文字走，开合跟真实声音走——
      // 音频里的停顿处嘴必须闭上（时间轴漂移时也不会无声张嘴），
      // 弱音节开合自动变小，强音节张满，像真人一样。
      const lvl = getSteadyVoiceLevel();
      if (lvl <= 0.03) return { viseme: 'closed', openness: 0 };
      const blend = 0.4 + 0.6 * Math.min(1, lvl / 0.45);
      return { viseme: st.viseme, openness: st.openness * blend };
    }
    const expressive = getExpressiveSpeechPlayback();
    if (expressive && expressive.text) {
      // 进度门控：音频还没真正开始（progress<0）或已播完（>1）时闭嘴，
      // 不让时间轴在无声处驱动嘴动（与稳声路径电平门控同一目的）
      if (expressive.progress < 0 || expressive.progress > 1) {
        return { viseme: 'closed', openness: 0 };
      }
      return visemeAtProgress(timelineFor(expressive.text), expressive.progress);
    }
    // ② 稳声频谱（文字没登记时）：逐音判元音
    const sf = getSteadyVoiceFreqData();
    if (sf && sf.level > 0.03) {
      return spectrumClassifier(spectrumFeaturesFromFreqData(sf.freqDb, sf.sampleRate, sf.level));
    }
    // ③ 实时语音频谱：逐音判元音，无声闭嘴
    const lf = getLiveFreqData?.() ?? null;
    if (lf) {
      return spectrumClassifier(spectrumFeaturesFromFreqData(lf.freqDb, lf.sampleRate, lf.level));
    }
    return null;
  };
}
