import { useEffect, useState } from 'react';

// ONE AI 活体形态（Boss 2026-11-30 定版 + 2026-12-01 删旧定版）：
// 原来的五个虚拟人物（晓晓/念念/成成/阿泽/辰辰）已全部删除，不再保留、不得叠加。
// 全站只剩一个 AI 存在体：与新 logo 书法骨同源的白笔笔触活体形态（环心朱砂点为核），
// 由 OneLiveForm Canvas 实时逐帧绘制，状态由真实事件驱动。
// 本文件只保留类型与单一出口，兼容既有调用点；名字统一为 ONE AI。

export type CompanionGender = 'girl' | 'boy';
export type MemberCompanionGender = CompanionGender;

export type FixedCompanionId = 'one-ai';

export interface TeethMeshRig {
  enabled: boolean;
  upperArchHeight: number;
  lowerArchHeight: number;
  widthRatio: number;
  occlusionDepth: number;
  incisorHighlight: number;
  minOpenVisibility: number;
  enamelTopColor: string;
  enamelMidColor: string;
  enamelBottomColor: string;
}

export const DEFAULT_TEETH_MESH_RIG: TeethMeshRig = {
  enabled: true,
  upperArchHeight: 0.42,
  lowerArchHeight: 0.19,
  widthRatio: 0.86,
  occlusionDepth: 0.26,
  incisorHighlight: 0.72,
  minOpenVisibility: 0.03,
  enamelTopColor: 'rgba(232, 229, 226, 0.98)',
  enamelMidColor: 'rgba(255, 255, 255, 1)',
  enamelBottomColor: 'rgba(245, 243, 240, 0.98)',
};

export interface CompanionFaceRig {
  headCx: number;
  headCy: number;
  headRx: number;
  headRy: number;
  neckY: number;
  leftEye: { cx: number; cy: number; rx: number; ry: number };
  rightEye: { cx: number; cy: number; rx: number; ry: number };
  browY: number;
  leftCheek: { cx: number; cy: number; r: number };
  rightCheek: { cx: number; cy: number; r: number };
  mouth: { cx: number; cy: number; rx: number; ry: number };
  chinY: number;
  mouthStyle: 'photo' | 'human' | 'mascot';
  lipLineColor: string;
  upperLipColor: string;
  cavityColor: string;
  tongueColor: string;
  blushColor: string;
  patchMinY?: number;
  teethRig?: TeethMeshRig;
}

export interface CompanionEdition {
  id: FixedCompanionId;
  gender: CompanionGender;
  editionNo: number;
  memberNumber: string;
  name: string;
  nameEn: string;
  taglineZh: string;
  taglineEn: string;
  voiceName: string;
  avatarSrc: string;
  outfits: string[];
  outfitLoaders: Array<(() => Promise<{ default: string }>) | null>;
  rainOutfitIndex?: number;
  coldOutfitIndex?: number;
  faceSrcs: {
    neutral: string;
    blink: string;
    talk: string;
    talkSmall?: string;
    talkWide?: string;
    talkRound?: string;
    talkFlat?: string;
    wave: string;
    lookLeft: string;
    lookRight: string;
    lookUp: string;
  };
  activitySrcs: {
    walkA: string;
    walkMid: string;
    walkB: string;
    study: string;
    danceA: string;
    danceB: string;
  };
  theme: {
    from: string;
    to: string;
    ring: string;
    text: string;
  };
  frameScale?: number;
  frameOriginY?: string;
  mouthBox?: { cx: number; cy: number; rx: number; ry: number };
  faceRig?: CompanionFaceRig;
  cheerPhrasesZh: string[];
  cheerPhrasesEn: string[];
}

// 活体形态由 Canvas 实时绘制，不再使用任何人物图片；图片字段保留空串兼容旧调用点。
const EMPTY_FRAMES = {
  outfits: [] as string[],
  outfitLoaders: [] as Array<(() => Promise<{ default: string }>) | null>,
  faceSrcs: {
    neutral: '',
    blink: '',
    talk: '',
    talkSmall: '',
    talkWide: '',
    talkRound: '',
    talkFlat: '',
    wave: '',
    lookLeft: '',
    lookRight: '',
    lookUp: '',
  },
  activitySrcs: {
    walkA: '',
    walkMid: '',
    walkB: '',
    study: '',
    danceA: '',
    danceB: '',
  },
};

export const ONE_AI_EDITION: CompanionEdition = {
  id: 'one-ai',
  gender: 'boy',
  editionNo: 1,
  memberNumber: '',
  name: 'ONE AI',
  nameEn: 'ONE AI',
  taglineZh: '说一句话，剩下的交给我。',
  taglineEn: 'Say one sentence, leave the rest to me.',
  voiceName: 'Charon',
  avatarSrc: '',
  ...EMPTY_FRAMES,
  theme: {
    from: '#F1F2F3',
    to: '#D8DDE2',
    ring: '#B8381F',
    text: '#2B2F33',
  },
  cheerPhrasesZh: ['随时叫我，我一直都在。'],
  cheerPhrasesEn: ['Call me anytime, I am always here.'],
};

// 兼容旧导出名：全部指向同一个 ONE AI 活体形态，不再有五位虚拟人物。
export const FIXED_GIRL_COMPANIONS: CompanionEdition[] = [ONE_AI_EDITION];
export const FIXED_BOY_COMPANIONS: CompanionEdition[] = [ONE_AI_EDITION];
export const ALL_FIXED_COMPANIONS: CompanionEdition[] = [ONE_AI_EDITION];
export const COMPANION_EDITIONS: CompanionEdition[] = [ONE_AI_EDITION];
export const MEMBER_COMPANION_EDITIONS: CompanionEdition[] = [ONE_AI_EDITION];

export function getCompanionById(_id?: string | null): CompanionEdition | null {
  return ONE_AI_EDITION;
}

export function getSavedCompanionId(): FixedCompanionId | null {
  return null;
}

export function setSavedCompanionId(_id: FixedCompanionId): void {
  // 五位虚拟人物已删除，无可选伙伴；保留空实现兼容旧调用点。
}

export function getCompanionEdition(
  memberNumber?: string | null,
  _isBoss?: boolean,
): CompanionEdition | null {
  // 保留原有语义：只有固定账号 00001/00002 返回专属（爱情主页/夫妻互叫靠此判断），
  // 形象已统一为 ONE AI 活体形态，不再区分成成/晓晓。
  const normalized = (memberNumber || '').trim();
  if (normalized === '00001' || normalized === '00002') return ONE_AI_EDITION;
  return null;
}

export function getMemberCompanionEdition(_gender?: MemberCompanionGender | null): CompanionEdition {
  return ONE_AI_EDITION;
}

export function resolveConsistentCompanionEdition(
  _memberNumber?: string | null,
  _isBoss?: boolean,
): CompanionEdition {
  return ONE_AI_EDITION;
}

export function useConsistentCompanionEdition(
  _memberNumber?: string | null,
  _isBoss?: boolean,
): [CompanionEdition, (id: FixedCompanionId) => void] {
  const [edition] = useState<CompanionEdition>(ONE_AI_EDITION);
  useEffect(() => {}, []);
  return [edition, setSavedCompanionId];
}
