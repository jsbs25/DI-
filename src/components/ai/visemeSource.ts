// 逐音口型 + Web Audio API 实时音频流 3D Morph Target 口型分析源：
// 融合实时音频输出流（AudioLiveClient / steadyVoicePlayer / expressiveSpeech）的
// 低延迟 512 点 FFT 共振峰 + AGC 电平与文字音素时间轴，直接输出 3D Morph Target 系数，
// 保证零延迟、有声必张嘴、停顿必闭嘴、元音与闭唇音精准匹配。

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
  CLOSED_MORPH_TARGETS,
  type LipMorphTargets,
  type LiveLipSyncFrame,
} from './webAudioLipSyncAnalyzer.ts';

type FreqData = { freqDb: Float32Array; sampleRate: number; level: number } | null;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * 统一 Web Audio API 实时口型采样器：
 * 优先直接采样正在播放的 Web Audio 输出流（Gemini Live 24kHz PCM / Steady Voice Bus / Expressive Audio），
 * 并在已知朗读文字时将音素唇形（圆唇/扁嘴/闭唇）平滑融合进 3D Morph Target 系数，
 * 以真实音频能量与起音瞬态主控开合与下颌，确保零延迟吻合。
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

  const outMorph: LipMorphTargets = { ...CLOSED_MORPH_TARGETS };
  const out: LiveLipSyncFrame = { ...CLOSED_LIP_SYNC_FRAME, morph: outMorph };

  const fillFallbackMorph = (
    viseme: VisemeState['viseme'],
    openness: number,
    width: number,
    level: number,
  ) => {
    const isRound = viseme === 'round';
    const isFlat = viseme === 'flat';
    const isWide = viseme === 'wide';
    const isClosed = viseme === 'closed';
    outMorph.jawOpen = openness;
    outMorph.mouthFunnel = isRound ? clamp(0.55 + openness * 0.42, 0, 1) : 0;
    outMorph.mouthPucker = isRound ? clamp(0.45 + openness * 0.45, 0, 0.95) : 0;
    outMorph.mouthStretch = isFlat ? clamp(0.65 + openness * 0.3, 0, 1) : isWide ? 0.28 : 0;
    outMorph.mouthClose = isClosed ? 0.65 : 0;
    outMorph.mouthUpperUp = isRound ? 0.08 : isFlat ? 0.88 : isWide ? 0.72 : clamp(openness * 0.65, 0, 0.75);
    outMorph.tongueOut = clamp((openness - 0.16) * 1.15 * (isRound ? 0.65 : 1), 0, 1);
    outMorph.cheekPuff = clamp(level * 0.4, 0, 0.7);
    outMorph.onset = clamp(Math.max(0, level - 0.35) * 0.6, 0, 0.5);
    out.width = width;
    out.pucker = Math.max(outMorph.mouthPucker, outMorph.mouthFunnel * 0.72);
    out.teeth = outMorph.mouthUpperUp;
    out.jawDrop = clamp(openness * (1 - outMorph.mouthPucker * 0.16), 0, 1);
    out.morph = outMorph;
  };

  const fuseWithTimeline = (audioFrame: LiveLipSyncFrame, text: string, progress: number): LiveLipSyncFrame => {
    if (!audioFrame.active || !text || progress < 0 || progress >= 1) {
      return audioFrame;
    }
    const phon = visemeAtProgress(timelineFor(text), progress);
    const mp = visemeMouthParams(phon);
    const am = audioFrame.morph;

    const phonFunnel = phon.viseme === 'round' ? 0.86 : 0;
    const phonPucker = phon.viseme === 'round' ? 0.76 : 0;
    const phonStretch = phon.viseme === 'flat' ? 0.85 : phon.viseme === 'wide' ? 0.25 : 0;
    const phonUpperUp = phon.viseme === 'flat' ? 0.88 : phon.viseme === 'round' ? 0.10 : phon.viseme === 'wide' ? 0.74 : 0.52;
    const phonClosed = phon.viseme === 'closed' && audioFrame.level < 0.28 ? 0.72 : 0;

    // 真实 Web Audio 能量主控 jawOpen / onset（零延迟杜绝嘴慢半拍），音素时间轴精细校准圆唇与扁嘴
    const jawOpen = phonClosed > 0.5
      ? am.jawOpen * 0.22
      : Math.max(am.jawOpen * 0.78, clamp(am.jawOpen * 0.62 + mp.openness * audioFrame.level * 0.58, 0, 1));

    outMorph.jawOpen = jawOpen;
    outMorph.mouthFunnel = am.mouthFunnel * 0.42 + phonFunnel * 0.58;
    outMorph.mouthPucker = am.mouthPucker * 0.42 + phonPucker * 0.58;
    outMorph.mouthStretch = am.mouthStretch * 0.42 + phonStretch * 0.58;
    outMorph.mouthClose = Math.max(am.mouthClose, phonClosed);
    outMorph.mouthUpperUp = (am.mouthUpperUp * 0.48 + phonUpperUp * 0.52) * clamp(jawOpen * 2.2, 0, 1);
    outMorph.tongueOut = clamp((jawOpen - 0.14) * 1.12 * (1 - outMorph.mouthPucker * 0.3), 0, 1);
    outMorph.cheekPuff = am.cheekPuff;
    outMorph.onset = am.onset;

    out.active = audioFrame.active;
    out.level = audioFrame.level;
    out.viseme = phon.viseme === 'closed' && audioFrame.level > 0.22 ? audioFrame.viseme : phon.viseme;
    out.openness = jawOpen;
    out.width = audioFrame.width * 0.44 + mp.width * 0.56;
    out.pucker = Math.max(outMorph.mouthPucker, outMorph.mouthFunnel * 0.72);
    out.teeth = outMorph.mouthUpperUp;
    out.jawDrop = clamp(jawOpen * (1 - outMorph.mouthPucker * 0.16), 0, 1);
    out.morph = outMorph;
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
        fillFallbackMorph(st.viseme, o, mp.width, lvl);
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
      fillFallbackMorph(st.viseme, mp.openness, mp.width, mp.openness);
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
