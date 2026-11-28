// 伙伴面部情绪（用户定版 2026-11-28）：不光嘴型，整个脸的微表情都要实时
// 跟上情绪——高兴时脸上有微笑，不高兴/生气/撒娇也要在脸上呈现出来，
// 跟伙伴人设和当前语气情绪对应，实时随对话变化。
// 这里只放纯函数与参数表：情绪判定（文字→情绪）+ 情绪→面部参数
// （微笑、点头、歪头、摇头、垂头、眨眼频率、嘴宽/开合修正），
// 渲染层（CompanionAvatar）按参数逐帧平滑驱动，不切帧、不闪。

export type CompanionFaceEmotion =
  | 'neutral'
  | 'happy'
  | 'excited'
  | 'playful'
  | 'coy'
  | 'curious'
  | 'empathetic'
  | 'concerned'
  | 'focused'
  | 'angry'
  | 'sad';

export interface FaceEmotionParams {
  /** 微笑强度 0~1：不说话时嘴部微笑贴图、说话时嘴角上扬（加宽） */
  smile: number;
  /** 点头强度 0~1 */
  nod: number;
  /** 歪头强度 0~1（撒娇/好奇） */
  tilt: number;
  /** 摇头强度 0~1（生气/拒绝，间歇小幅） */
  shake: number;
  /** 垂头强度 0~1（难过/关切） */
  droop: number;
  /** 头部动作总幅度倍率 */
  headAmp: number;
  /** 眨眼频率倍率 */
  blinkMul: number;
  /** 说话时嘴宽修正（正=更宽像笑，负=收窄） */
  mouthWidthAdd: number;
  /** 说话开合度倍率 */
  opennessMul: number;
}

export const NEUTRAL_FACE_PARAMS: FaceEmotionParams = {
  smile: 0,
  nod: 0,
  tilt: 0,
  shake: 0,
  droop: 0,
  headAmp: 1,
  blinkMul: 1,
  mouthWidthAdd: 0,
  opennessMul: 1,
};

export const FACE_EMOTION_PARAMS: Record<CompanionFaceEmotion, FaceEmotionParams> = {
  neutral: { ...NEUTRAL_FACE_PARAMS },
  happy: { smile: 0.85, nod: 0.5, tilt: 0, shake: 0, droop: 0, headAmp: 1.1, blinkMul: 1.1, mouthWidthAdd: 0.07, opennessMul: 1.05 },
  excited: { smile: 1, nod: 1, tilt: 0, shake: 0, droop: 0, headAmp: 1.35, blinkMul: 1.3, mouthWidthAdd: 0.09, opennessMul: 1.1 },
  playful: { smile: 0.9, nod: 0.4, tilt: 0.5, shake: 0, droop: 0, headAmp: 1.15, blinkMul: 1.4, mouthWidthAdd: 0.08, opennessMul: 1.05 },
  coy: { smile: 0.75, nod: 0.2, tilt: 1, shake: 0, droop: 0, headAmp: 0.9, blinkMul: 0.8, mouthWidthAdd: 0.05, opennessMul: 0.95 },
  curious: { smile: 0.25, nod: 0.2, tilt: 0.8, shake: 0, droop: 0, headAmp: 1, blinkMul: 1.1, mouthWidthAdd: 0.02, opennessMul: 1 },
  empathetic: { smile: 0.4, nod: 0.35, tilt: 0.2, shake: 0, droop: 0, headAmp: 0.85, blinkMul: 0.8, mouthWidthAdd: 0.03, opennessMul: 0.95 },
  concerned: { smile: 0, nod: 0.1, tilt: 0.4, shake: 0, droop: 0.3, headAmp: 0.8, blinkMul: 1.2, mouthWidthAdd: -0.03, opennessMul: 0.95 },
  focused: { smile: 0, nod: 0, tilt: 0, shake: 0, droop: 0, headAmp: 0.4, blinkMul: 0.7, mouthWidthAdd: 0, opennessMul: 1 },
  angry: { smile: 0, nod: 0, tilt: 0, shake: 1, droop: 0, headAmp: 0.8, blinkMul: 1.5, mouthWidthAdd: -0.06, opennessMul: 1.1 },
  sad: { smile: 0, nod: 0.1, tilt: 0.3, shake: 0, droop: 1, headAmp: 0.6, blinkMul: 0.6, mouthWidthAdd: -0.05, opennessMul: 0.85 },
};

/** 情绪参数按强度缩放（0 = 中性，1 = 满强度），渲染层再做时间平滑 */
export function faceEmotionParams(emotion: CompanionFaceEmotion, intensity: number): FaceEmotionParams {
  const t = FACE_EMOTION_PARAMS[emotion] ?? NEUTRAL_FACE_PARAMS;
  const k = Math.max(0, Math.min(1, intensity));
  const mix = (a: number, b: number) => a + (b - a) * k;
  return {
    smile: mix(0, t.smile),
    nod: mix(0, t.nod),
    tilt: mix(0, t.tilt),
    shake: mix(0, t.shake),
    droop: mix(0, t.droop),
    headAmp: mix(1, t.headAmp),
    blinkMul: mix(1, t.blinkMul),
    mouthWidthAdd: mix(0, t.mouthWidthAdd),
    opennessMul: mix(1, t.opennessMul),
  };
}

/** VoiceEmotion（emotionEngine）→ 面部情绪 */
export function mapVoiceEmotionToFace(v: string | null | undefined): CompanionFaceEmotion {
  switch (v) {
    case 'cheerful':
    case 'affectionate':
      return 'happy';
    case 'excited':
      return 'excited';
    case 'playful':
      return 'playful';
    case 'curious':
      return 'curious';
    case 'empathetic':
      return 'empathetic';
    default:
      return 'neutral';
  }
}

/** CompanionEmotion（悬浮伙伴）→ 面部情绪 */
export function mapCompanionEmotionToFace(c: string | null | undefined): CompanionFaceEmotion {
  switch (c) {
    case 'happy':
      return 'happy';
    case 'excited':
      return 'excited';
    case 'playful':
      return 'playful';
    case 'curious':
      return 'curious';
    case 'empathetic':
      return 'empathetic';
    case 'concerned':
      return 'concerned';
    case 'focused':
    case 'thinking':
      return 'focused';
    default:
      return 'neutral';
  }
}

/**
 * 任意情绪字符串（画布 PortraitEmotion / 悬浮 CompanionEmotion / 本模块
 * CompanionFaceEmotion 三套词表）→ 回退分层路径的面部情绪。
 * 画布路径有自己的情绪目标解析，这里只服务小头像分层回退渲染。
 */
export function mapAnyEmotionToFace(c: string | null | undefined): CompanionFaceEmotion {
  switch (c) {
    case 'happy':
    case 'cheerful':
    case 'affectionate':
      return 'happy';
    case 'excited':
      return 'excited';
    case 'playful':
      return 'playful';
    case 'coy':
      return 'coy';
    case 'curious':
      return 'curious';
    case 'empathetic':
      return 'empathetic';
    case 'concerned':
      return 'concerned';
    case 'focused':
    case 'thinking':
      return 'focused';
    case 'angry':
      return 'angry';
    case 'sad':
      return 'sad';
    default:
      return 'neutral';
  }
}

/**
 * 由伙伴自己说的话判定面部情绪（脸跟着它当前语气走）：
 * 生气回嘴、难过、撒娇、开心、兴奋、俏皮、共情、好奇、关切都认得出，
 * 认不出就中性。强度按命中词的情绪浓度给。
 */
export function faceEmotionFromText(text: string): { emotion: CompanionFaceEmotion; intensity: number } {
  const t = (text || '').trim();
  if (!t) return { emotion: 'neutral', intensity: 0 };
  if (/生气|气死|哼[!！]|讨厌|不干了|罢工|烦死了|笨蛋|滚开|才不|想得美|做梦|angry|furious/i.test(t)) {
    return { emotion: 'angry', intensity: 0.9 };
  }
  if (/难过|伤心|委屈|想哭|孤单|好累|累死了|心累|撑不住|没人懂|sad|lonely|crying/i.test(t)) {
    return { emotion: 'sad', intensity: 0.85 };
  }
  if (/撒娇|人家|不要嘛|陪陪我|想你|贴贴|抱抱我|嘛[!！~～]|啦[!！~～]/i.test(t)) {
    return { emotion: 'coy', intensity: 0.8 };
  }
  if (/哈哈|笑死|逗我|开玩笑|俏皮|haha|lol|joke/i.test(t)) {
    return { emotion: 'playful', intensity: 0.85 };
  }
  if (/太棒|太牛|厉害|兴奋|哇塞|惊喜|冲鸭|amazing|awesome|excited|woohoo|!{2,}|！{2,}/i.test(t)) {
    return { emotion: 'excited', intensity: 0.9 };
  }
  if (/开心|高兴|快乐|好呀|没问题|搞定|顺利|喜欢你|爱你|happy|glad|great|enjoy/i.test(t)) {
    return { emotion: 'happy', intensity: 0.8 };
  }
  if (/抱抱|没事的|心疼|辛苦|陪着你|暖心|别怕|我在呢/i.test(t)) {
    return { emotion: 'empathetic', intensity: 0.85 };
  }
  if (/担心|害怕|不安|焦虑|压力|worried|anxious|afraid/i.test(t)) {
    return { emotion: 'concerned', intensity: 0.8 };
  }
  if (/为什么|怎么|好奇|探索|原理|是什么|curious|wonder|explore|how does|why/i.test(t)) {
    return { emotion: 'curious', intensity: 0.7 };
  }
  return { emotion: 'neutral', intensity: 0 };
}
