// 逐音口型 + Web Audio API 实时音频流口型分析源：
// 融合实时音频输出流（AudioLiveClient / steadyVoicePlayer / expressiveSpeech）的
// Web Audio API 频谱共振峰 + AGC 电平分析与文字音素时间轴，确保嘴型严格贴合真实人声。

import {
  buildVisemeTimeline,
  createSpectrumVisemeClassifier,
  spectrumFeaturesFromFreqData,
  visemeAtProgress,
  visemeMouthParams,
  type VisemeState,
  type VisemeTimeline,
} from './visemeMotion.ts';
import {
  getSteadyVoiceFreqData,
  getSteadyVoiceLevel,
  getSteadyVoiceLipSyncFrame,
  getSteadyVoicePlayback,
} from '../../utils/steadyVoicePlayer.ts';
import {
  getExpressiveSpeechLipSyncFrame,
  getExpressiveSpeechPlayback,
} from '../../utils/expressiveSpeech.ts';
import {
  CLOSED_LIP_SYNC_FRAME,
  type LiveLipSyncFrame,
} from './webAudioLipSyncAnalyzer.ts';

type FreqData = { freqDb: Float32Array; sampleRate: number; level: number } | null;

/**
 * 统一 Web Audio API 实时口型采样器：
 * 优先直接采样正在播放的 Web Audio 输出流（Gemini Live 24kHz PCM / Steady Voice Bus / Expressive Audio），
 * 并在已知朗读文字时融合音素唇形（圆唇/扁嘴/闭唇），以真实音频能量与共振峰门控开合，
 * 保证有声必张嘴、停顿必闭嘴、元音口型精准匹配。
 */
export function createCompanionLipSyncSource(
  getLiveLipSync?: () => LiveLipSyncFrame | null,
): () => LiveLipSyncFrame {
  let cachedText = '';
  let cachedTimeline: VisemeTimeline | null = null;
  const timelineFor = (text: string): VisemeTimeline => {
    if (text !== cachedText || !cachedTimeline) {
      cachedText = text;
      cachedTimeline = buildVisemeTimeline(text);
    }
    return cachedTimeline;
  };

  const out: LiveLipSyncFrame = { ...CLOSED_LIP_SYNC_FRAME };

  const fuseWithTimeline = (audioFrame: LiveLipSyncFrame, text: string, progress: number): LiveLipSyncFrame => {
    if (!audioFrame.active || !text || progress < 0 || progress >= 1) {
      return audioFrame;
    }
    const phon = visemeAtProgress(timelineFor(text), progress);
    const mp = visemeMouthParams(phon);
    const phonPucker = phon.viseme === 'round' ? 0.82 : 0;
    const phonTeeth = phon.viseme === 'flat' ? 0.85 : phon.viseme === 'round' ? 0.12 : 0.55;

    // 真实 Web Audio 能量主控开合度（杜绝声音响但嘴不动），音素时间轴精细修正宽窄与圆唇
    out.active = audioFrame.active;
    out.level = audioFrame.level;
    out.viseme = phon.viseme === 'closed' && audioFrame.level > 0.22 ? audioFrame.viseme : phon.viseme;
    out.openness = Math.max(audioFrame.openness * 0.72, Math.min(1, audioFrame.openness * 0.58 + mp.openness * audioFrame.level * 0.62));
    out.width = audioFrame.width * 0.45 + mp.width * 0.55;
    out.pucker = audioFrame.pucker * 0.45 + phonPucker * 0.55;
    out.teeth = audioFrame.teeth * 0.5 + phonTeeth * 0.5;
    out.jawDrop = Math.min(1, out.openness * (1 - out.pucker * 0.16));
    out.ts = audioFrame.ts;
    return out;
  };

  return () => {
    // 1. Real-time Gemini Live 24kHz PCM stream (highest priority during duplex calls)
    const live = getLiveLipSync?.() ?? null;
    if (live && live.active) {
      return live;
    }

    // 2. Steady Broadcast Voice Bus (Gemini TTS / Server TTS)
    const steadyFrame = getSteadyVoiceLipSyncFrame();
    if (steadyFrame.active) {
      const steadyMeta = getSteadyVoicePlayback();
      if (steadyMeta && steadyMeta.text) {
        return fuseWithTimeline(steadyFrame, steadyMeta.text, steadyMeta.progress);
      }
      return steadyFrame;
    }

    // 3. Expressive Speech Engine (Language Center / Reader narration)
    const exprFrame = getExpressiveSpeechLipSyncFrame();
    if (exprFrame.active) {
      const exprMeta = getExpressiveSpeechPlayback();
      if (exprMeta && exprMeta.text) {
        return fuseWithTimeline(exprFrame, exprMeta.text, exprMeta.progress);
      }
      return exprFrame;
    }

    // 4. Fallback if HTMLAudio couldn't attach MediaElementSource (rare Safari edge case)
    const steadyMeta = getSteadyVoicePlayback();
    if (steadyMeta && steadyMeta.text) {
      const lvl = getSteadyVoiceLevel();
      if (lvl > 0.03) {
        const st = visemeAtProgress(timelineFor(steadyMeta.text), steadyMeta.progress);
        const mp = visemeMouthParams(st);
        const o = Math.min(1, Math.max(lvl * 0.9, mp.openness * (0.45 + 0.55 * lvl)));
        out.active = o > 0.03;
        out.level = lvl;
        out.viseme = st.viseme;
        out.openness = o;
        out.width = mp.width;
        out.pucker = st.viseme === 'round' ? 0.78 : 0;
        out.teeth = st.viseme === 'flat' ? 0.85 : st.viseme === 'round' ? 0.1 : 0.55;
        out.jawDrop = o;
        out.ts = typeof performance !== 'undefined' ? performance.now() : Date.now();
        return out;
      }
    }

    const exprMeta = getExpressiveSpeechPlayback();
    if (exprMeta && exprMeta.text && exprMeta.progress >= 0 && exprMeta.progress <= 1) {
      const st = visemeAtProgress(timelineFor(exprMeta.text), exprMeta.progress);
      const mp = visemeMouthParams(st);
      out.active = mp.openness > 0.03;
      out.level = mp.openness;
      out.viseme = st.viseme;
      out.openness = mp.openness;
      out.width = mp.width;
      out.pucker = st.viseme === 'round' ? 0.78 : 0;
      out.teeth = st.viseme === 'flat' ? 0.85 : st.viseme === 'round' ? 0.1 : 0.55;
      out.jawDrop = mp.openness;
      out.ts = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return out;
    }

    return CLOSED_LIP_SYNC_FRAME;
  };
}

/**
 * 兼容旧调用的 visemeSource：保留给分层回退渲染路径使用。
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
  const spectrumClassifier = createSpectrumVisemeClassifier();
  return () => {
    const steady = getSteadyVoicePlayback();
    if (steady && steady.text) {
      const st = visemeAtProgress(timelineFor(steady.text), steady.progress);
      const lvl = getSteadyVoiceLevel();
      if (lvl <= 0.03) return { viseme: 'closed', openness: 0 };
      const blend = 0.4 + 0.6 * Math.min(1, lvl / 0.45);
      return { viseme: st.viseme, openness: st.openness * blend };
    }
    const expressive = getExpressiveSpeechPlayback();
    if (expressive && expressive.text) {
      if (expressive.progress < 0 || expressive.progress > 1) {
        return { viseme: 'closed', openness: 0 };
      }
      return visemeAtProgress(timelineFor(expressive.text), expressive.progress);
    }
    const sf = getSteadyVoiceFreqData();
    if (sf && sf.level > 0.03) {
      return spectrumClassifier(spectrumFeaturesFromFreqData(sf.freqDb, sf.sampleRate, sf.level));
    }
    const lf = getLiveFreqData?.() ?? null;
    if (lf) {
      return spectrumClassifier(spectrumFeaturesFromFreqData(lf.freqDb, lf.sampleRate, lf.level));
    }
    return null;
  };
}
