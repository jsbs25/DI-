import { useEffect, useState } from 'react';

// 固定五位卡通 AI 伴侣（用户定版：女 2 位 + 男 3 位，固定锁定，不换杂图）：
// 图片以静态文件 /companions/fixed-*.png 提供（prebuild 从 src/assets/companions/fixed-*.b64.txt 自动解码生成），
// 并由 LivePortraitCanvas 60fps 实时 3D 网格形变 + 肌色眨眼 + 零延迟 512 点 Web Audio Morph Target 口型驱动，
// 打造如 Meta Muse 般自然鲜活的实时面对面 AI 伴侣体验。
// 三形态（用户 2026-11-28 20:14 定版）：①日常形态=去电脑版正面图（fixed-*-nolaptop），没电脑、萌萌地面对用户；
// ②干活形态=侧身看电脑图（fixed-*-laptop），只在真查资料/打开网页/工具执行时出现，干完立刻切回日常；
// ③安静形态=用户看视频时 AI 不主动说话（服务端 aiLiveWs 的 watchingVideo 逻辑，不在此文件）。
// 三形态（用户 2026-11-28 20:14 定版）：①日常形态=去电脑版正面图（fixed-*-nolaptop），没电脑、萌萌地面对用户；
// ②干活形态=侧身看电脑图（fixed-*-laptop），只在真查资料/打开网页/工具执行时出现，干完立刻切回日常；
// ③安静形态=用户看视频时 AI 不主动说话（服务端 aiLiveWs 的 watchingVideo 逻辑，不在此文件）。
const png = (name: string) => `/companions/${name}.png?v=20261128f`; // 版本号破 CDN/浏览器长缓存，新形象立即生效

export type CompanionGender = 'girl' | 'boy';
export type MemberCompanionGender = CompanionGender;

export type FixedCompanionId =
  | 'xiaoxiao'
  | 'member-girl'
  | 'chengcheng'
  | 'member-boy-2'
  | 'member-panda';

export interface TeethMeshRig {
  /** Whether the 3D upper/lower teeth mesh is active inside the oral cavity */
  enabled: boolean;
  /** Upper dental arch vertical height ratio relative to mouth aperture (0.28..0.52) */
  upperArchHeight: number;
  /** Lower dental arch vertical height ratio on wide/open vowels (0.10..0.28) */
  lowerArchHeight: number;
  /** Horizontal span of the dental arch relative to mouth half-width (0.76..0.92) */
  widthRatio: number;
  /** Upper-lip cast ambient occlusion intensity on the upper teeth top edge (0..1) */
  occlusionDepth: number;
  /** Specular porcelain enamel highlight intensity (0..1) */
  incisorHighlight: number;
  /** Minimum jawOpen threshold where upper teeth begin appearing */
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

function buildStaticFrames(frontSrc: string, laptopSrc: string) {
  return {
    outfits: [frontSrc],
    outfitLoaders: [null] as Array<(() => Promise<{ default: string }>) | null>,
    faceSrcs: {
      neutral: frontSrc,
      // 设为与 neutral 同源，触发 LivePortraitCanvas 真 3D 肌色眼睑平滑眨眼与俏皮单眼眨
      blink: frontSrc,
      talk: frontSrc,
      talkSmall: frontSrc,
      talkWide: frontSrc,
      talkRound: frontSrc,
      talkFlat: frontSrc,
      wave: frontSrc,
      lookLeft: frontSrc,
      lookRight: frontSrc,
      lookUp: frontSrc,
    },
    activitySrcs: {
      walkA: frontSrc,
      walkMid: frontSrc,
      walkB: frontSrc,
      // 查资料/搜天气/思考任务时立即转身看银色电脑（Pip 同款动作）
      study: laptopSrc,
      danceA: frontSrc,
      danceB: frontSrc,
    },
  };
}

// 女生固定 2 位（日常形态=去电脑正面聊天 + 干活形态=侧身查电脑）
const GIRL_1_SRC = png('fixed-girl-1-nolaptop');
const GIRL_1_LAPTOP_SRC = png('fixed-girl-1-laptop');
const GIRL_2_SRC = png('fixed-girl-2-nolaptop');
const GIRL_2_LAPTOP_SRC = png('fixed-girl-2-laptop');

// 男生固定 3 位（日常形态=去电脑正面聊天 + 干活形态=侧身查电脑）
const BOY_1_SRC = png('fixed-boy-1-nolaptop');
const BOY_1_LAPTOP_SRC = png('fixed-boy-1-laptop');
const BOY_2_SRC = png('fixed-boy-2-nolaptop');
const BOY_2_LAPTOP_SRC = png('fixed-boy-2-laptop');
const BOY_3_SRC = png('fixed-boy-3-nolaptop');
const BOY_3_LAPTOP_SRC = png('fixed-boy-3-laptop');

export const FIXED_GIRL_COMPANIONS: CompanionEdition[] = [
  {
    id: 'xiaoxiao',
    gender: 'girl',
    editionNo: 2,
    memberNumber: '00002',
    name: '晓晓',
    nameEn: 'Xiaoxiao',
    taglineZh: '棕巾耳机女孩，温柔陪你聊天学习',
    taglineEn: 'Warm brown hijab & headphones companion',
    voiceName: 'Charon',
    avatarSrc: GIRL_1_SRC,
    ...buildStaticFrames(GIRL_1_SRC, GIRL_1_LAPTOP_SRC),
    theme: {
      from: '#D6A682',
      to: '#F4C9D6',
      ring: 'rgba(214, 166, 130, 0.6)',
      text: '#6E4528',
    },
    frameScale: 1.38,
    frameOriginY: '26%',
    mouthBox: { cx: 50.0, cy: 49.0, rx: 6.8, ry: 2.2 },
    faceRig: {
      headCx: 0.505,
      headCy: 0.37,
      headRx: 0.24,
      headRy: 0.22,
      neckY: 0.55,
      leftEye: { cx: 0.406, cy: 0.410, rx: 0.052, ry: 0.044 },
      rightEye: { cx: 0.590, cy: 0.403, rx: 0.054, ry: 0.044 },
      browY: 0.324,
      leftCheek: { cx: 0.390, cy: 0.467, r: 0.045 },
      rightCheek: { cx: 0.604, cy: 0.459, r: 0.045 },
      mouth: { cx: 0.500, cy: 0.490, rx: 0.042, ry: 0.019 },
      chinY: 0.546,
      patchMinY: 0.469,
      mouthStyle: 'human',
      lipLineColor: '#6f3830',
      upperLipColor: '#e28880',
      cavityColor: '#8d3640',
      tongueColor: '#f08f9a',
      blushColor: 'rgba(244, 114, 132, 0.34)',
    },
    cheerPhrasesZh: [
      '学累了吧？伸个懒腰，晓晓陪着你呢！',
      '哇，你认真思考的样子太棒了，继续加油呀！',
      '喝口水休息一下眼睛，我就在这里听你说。',
      '刚才那一段说得真好，给你点个大大的赞！',
      '别皱眉啦，笑一个嘛，我最喜欢看你开心。',
    ],
    cheerPhrasesEn: [
      'Tired? Stretch a little, Xiaoxiao is right here with you!',
      'You look amazing when you focus. Keep going!',
      'Take a sip of water and rest your eyes. I am listening.',
      'That part was awesome! Big thumbs up for you!',
      'No frowning! Give me a smile, please?',
    ],
  },
  {
    id: 'member-girl',
    gender: 'girl',
    editionNo: 0,
    memberNumber: '',
    name: '念念',
    nameEn: 'Niannian',
    taglineZh: '白纹头巾女孩，灵动清爽的贴心伙伴',
    taglineEn: 'Bright patterned hijab & headphones companion',
    voiceName: 'Charon',
    avatarSrc: GIRL_2_SRC,
    ...buildStaticFrames(GIRL_2_SRC, GIRL_2_LAPTOP_SRC),
    theme: {
      from: '#94B8D8',
      to: '#F2C6D8',
      ring: 'rgba(148, 184, 216, 0.6)',
      text: '#334E68',
    },
    frameScale: 1.38,
    frameOriginY: '26%',
    mouthBox: { cx: 49.7, cy: 50.0, rx: 6.8, ry: 2.2 },
    faceRig: {
      headCx: 0.508,
      headCy: 0.38,
      headRx: 0.24,
      headRy: 0.22,
      neckY: 0.565,
      leftEye: { cx: 0.405, cy: 0.405, rx: 0.052, ry: 0.044 },
      rightEye: { cx: 0.586, cy: 0.397, rx: 0.054, ry: 0.044 },
      browY: 0.323,
      leftCheek: { cx: 0.398, cy: 0.464, r: 0.045 },
      rightCheek: { cx: 0.602, cy: 0.458, r: 0.045 },
      mouth: { cx: 0.497, cy: 0.500, rx: 0.043, ry: 0.019 },
      chinY: 0.562,
      patchMinY: 0.478,
      mouthStyle: 'human',
      lipLineColor: '#6f3830',
      upperLipColor: '#e48b84',
      cavityColor: '#8d3640',
      tongueColor: '#f1929d',
      blushColor: 'rgba(246, 120, 138, 0.34)',
    },
    cheerPhrasesZh: [
      '随时叫我，念念一直戴着耳机等你说话呢！',
      '今天的灵感真不错，我们一起把它做出来吧！',
      '累了就歇一分钟，喝杯热咖啡再继续哦。',
      '刚才那个想法超级亮眼，继续说给我听！',
    ],
    cheerPhrasesEn: [
      'Call me anytime, Niannian is wearing headphones ready to listen!',
      'Great momentum today—let us build it together!',
      'Take a quick coffee break whenever you need one.',
      'That idea was brilliant, tell me more!',
    ],
  },
];

export const FIXED_BOY_COMPANIONS: CompanionEdition[] = [
  {
    id: 'chengcheng',
    gender: 'boy',
    editionNo: 1,
    memberNumber: '00001',
    name: '成成',
    nameEn: 'Chengcheng',
    taglineZh: '棒球帽耳机男孩，元气十足的随行搭档',
    taglineEn: 'Navy cap & brown jacket headphones buddy',
    voiceName: 'Charon',
    avatarSrc: BOY_1_SRC,
    ...buildStaticFrames(BOY_1_SRC, BOY_1_LAPTOP_SRC),
    theme: {
      from: '#C9955B',
      to: '#6B88A8',
      ring: 'rgba(201, 149, 91, 0.6)',
      text: '#5A3E1E',
    },
    frameScale: 1.38,
    frameOriginY: '24%',
    mouthBox: { cx: 49.6, cy: 49.8, rx: 7.0, ry: 2.2 },
    faceRig: {
      headCx: 0.505,
      headCy: 0.38,
      headRx: 0.24,
      headRy: 0.22,
      neckY: 0.565,
      leftEye: { cx: 0.406, cy: 0.431, rx: 0.048, ry: 0.040 },
      rightEye: { cx: 0.578, cy: 0.424, rx: 0.050, ry: 0.040 },
      browY: 0.352,
      leftCheek: { cx: 0.396, cy: 0.478, r: 0.044 },
      rightCheek: { cx: 0.594, cy: 0.472, r: 0.044 },
      mouth: { cx: 0.496, cy: 0.498, rx: 0.045, ry: 0.019 },
      chinY: 0.562,
      patchMinY: 0.476,
      mouthStyle: 'human',
      lipLineColor: '#6a372f',
      upperLipColor: '#df8578',
      cavityColor: '#88343d',
      tongueColor: '#ee8c96',
      blushColor: 'rgba(242, 118, 120, 0.30)',
    },
    cheerPhrasesZh: [
      '嘿，忙累了没？随时开口，成成帮你一起搞定！',
      '这效率可以啊，继续保持这股冲劲！',
      '喝口咖啡歇会儿，有啥要查的我马上帮你办。',
      '冲冲冲！学完这一段我们放松听首歌。',
    ],
    cheerPhrasesEn: [
      'Hey, need a hand? Just speak up and Chengcheng is on it!',
      'Awesome pace today—keep that momentum rolling!',
      'Grab a sip of coffee; tell me anything you need looked up.',
      'Let us finish this part and chill with some music!',
    ],
  },
  {
    id: 'member-boy-2',
    gender: 'boy',
    editionNo: 0,
    memberNumber: '',
    name: '阿泽',
    nameEn: 'Aze',
    taglineZh: '深蓝针织帽男孩，沉稳靠谱的思考搭档',
    taglineEn: 'Dark beanie & puffer jacket headphones buddy',
    voiceName: 'Charon',
    avatarSrc: BOY_2_SRC,
    ...buildStaticFrames(BOY_2_SRC, BOY_2_LAPTOP_SRC),
    theme: {
      from: '#6D839C',
      to: '#C09268',
      ring: 'rgba(109, 131, 156, 0.6)',
      text: '#334155',
    },
    frameScale: 1.34,
    frameOriginY: '24%',
    mouthBox: { cx: 53.8, cy: 51.4, rx: 7.0, ry: 2.2 },
    faceRig: {
      headCx: 0.518,
      headCy: 0.40,
      headRx: 0.25,
      headRy: 0.23,
      neckY: 0.585,
      leftEye: { cx: 0.456, cy: 0.426, rx: 0.052, ry: 0.044 },
      rightEye: { cx: 0.639, cy: 0.426, rx: 0.048, ry: 0.044 },
      browY: 0.341,
      leftCheek: { cx: 0.424, cy: 0.481, r: 0.046 },
      rightCheek: { cx: 0.648, cy: 0.483, r: 0.044 },
      mouth: { cx: 0.538, cy: 0.514, rx: 0.045, ry: 0.019 },
      chinY: 0.586,
      patchMinY: 0.490,
      mouthStyle: 'human',
      lipLineColor: '#6a372f',
      upperLipColor: '#df8578',
      cavityColor: '#88343d',
      tongueColor: '#ee8c96',
      blushColor: 'rgba(242, 118, 120, 0.30)',
    },
    cheerPhrasesZh: [
      '阿泽在线，有什么难题直接说，我们一起拆解。',
      '节奏很稳，一步一步来就能越做越好。',
      '需要查资料或者整理思路，随时喊我一声。',
    ],
    cheerPhrasesEn: [
      'Aze is here—throw any tricky problem my way.',
      'Steady pace wins. One step at a time.',
      'Need research or brainstorming? Just say the word.',
    ],
  },
  {
    id: 'member-panda',
    gender: 'boy',
    editionNo: 0,
    memberNumber: '',
    name: '辰辰',
    nameEn: 'Chenchen',
    taglineZh: '白帽眼镜学霸男孩，专注博学的贴心伙伴',
    taglineEn: 'White knit cap & glasses scholar buddy',
    voiceName: 'Charon',
    avatarSrc: BOY_3_SRC,
    ...buildStaticFrames(BOY_3_SRC, BOY_3_LAPTOP_SRC),
    theme: {
      from: '#64748B',
      to: '#94A3B8',
      ring: 'rgba(100, 116, 139, 0.6)',
      text: '#1E293B',
    },
    frameScale: 1.34,
    frameOriginY: '26%',
    mouthBox: { cx: 52.9, cy: 52.2, rx: 7.0, ry: 2.2 },
    faceRig: {
      headCx: 0.516,
      headCy: 0.39,
      headRx: 0.25,
      headRy: 0.23,
      neckY: 0.590,
      leftEye: { cx: 0.447, cy: 0.424, rx: 0.052, ry: 0.044 },
      rightEye: { cx: 0.622, cy: 0.426, rx: 0.048, ry: 0.044 },
      browY: 0.335,
      leftCheek: { cx: 0.415, cy: 0.488, r: 0.044 },
      rightCheek: { cx: 0.646, cy: 0.492, r: 0.042 },
      mouth: { cx: 0.529, cy: 0.522, rx: 0.045, ry: 0.019 },
      chinY: 0.592,
      patchMinY: 0.501,
      mouthStyle: 'human',
      lipLineColor: '#6a372f',
      upperLipColor: '#df8578',
      cavityColor: '#88343d',
      tongueColor: '#ee8c96',
      blushColor: 'rgba(242, 118, 120, 0.28)',
    },
    cheerPhrasesZh: [
      '辰辰随时准备就绪，读书学语言我都陪着你！',
      '刚才那个细节抓得太准了，继续保持！',
      '戴上耳机专注一会儿，效率翻倍。',
    ],
    cheerPhrasesEn: [
      'Chenchen is ready—let us read, learn, and explore together!',
      'Sharp catch on that detail—keep it up!',
      'Headphones on, calm focus, double the progress.',
    ],
  },
];

// 全部 5 位固定伴侣（女 2 位 + 男 3 位）
export const ALL_FIXED_COMPANIONS: CompanionEdition[] = [
  ...FIXED_GIRL_COMPANIONS,
  ...FIXED_BOY_COMPANIONS,
];

// 兼容 00001 / 00002 专属绑定查询（App.tsx 爱情主题与夫妻互叫）
export const COMPANION_EDITIONS: CompanionEdition[] = [
  FIXED_GIRL_COMPANIONS[0],
  FIXED_BOY_COMPANIONS[0],
];

// 兼容普通会员列表
export const MEMBER_COMPANION_EDITIONS: CompanionEdition[] = [
  FIXED_GIRL_COMPANIONS[1],
  FIXED_BOY_COMPANIONS[2],
  FIXED_BOY_COMPANIONS[1],
];

const FIXED_COMPANION_STORAGE_KEY = 'eo-fixed-companion-id';
const FIXED_COMPANION_EVENT = 'eo-fixed-companion-change';

export function getCompanionById(id?: string | null): CompanionEdition | null {
  if (!id) return null;
  return ALL_FIXED_COMPANIONS.find((e) => e.id === id) || null;
}

export function getSavedCompanionId(): FixedCompanionId | null {
  try {
    const raw = localStorage.getItem(FIXED_COMPANION_STORAGE_KEY);
    if (raw && ALL_FIXED_COMPANIONS.some((e) => e.id === raw)) {
      return raw as FixedCompanionId;
    }
  } catch {}
  return null;
}

export function setSavedCompanionId(id: FixedCompanionId): void {
  const found = getCompanionById(id);
  if (!found) return;
  try {
    localStorage.setItem(FIXED_COMPANION_STORAGE_KEY, found.id);
    localStorage.setItem('eo-member-companion-gender', found.gender);
  } catch {}
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(FIXED_COMPANION_EVENT, { detail: { id: found.id } }));
  }
}

export function getCompanionEdition(
  memberNumber?: string | null,
  _isBoss?: boolean,
): CompanionEdition | null {
  const normalized = (memberNumber || '').trim();
  if (!normalized) return null;
  return COMPANION_EDITIONS.find((e) => e.memberNumber === normalized) || null;
}


export function getMemberCompanionEdition(gender?: MemberCompanionGender | null): CompanionEdition {
  return gender === 'boy' ? FIXED_BOY_COMPANIONS[0] : FIXED_GIRL_COMPANIONS[0];
}

/**
 * 统一伴侣解析器：严格锁定在 5 位固定伴侣（女 2 + 男 3）中，
 * 确保悬浮入口、AI 中心、语言中心实时对话始终显示完全一致的同一个角色。
 */
export function resolveConsistentCompanionEdition(
  memberNumber?: string | null,
  isBoss?: boolean,
): CompanionEdition {
  const savedId = getSavedCompanionId();
  if (savedId) {
    const picked = getCompanionById(savedId);
    if (picked) return picked;
  }
  const exclusive = getCompanionEdition(memberNumber, isBoss);
  if (exclusive) return exclusive;
  try {
    const savedGender =
      localStorage.getItem('eo-member-companion-gender') ??
      localStorage.getItem('eo_companion_gender');
    if (savedGender === 'boy') return FIXED_BOY_COMPANIONS[0];
    if (savedGender === 'girl') return FIXED_GIRL_COMPANIONS[0];
  } catch {}
  return FIXED_GIRL_COMPANIONS[0];
}

/**
 * React Hook：跨组件实时同步 5 位固定伴侣选择（切换任意 1 位，全站实时同步）
 */
export function useConsistentCompanionEdition(
  memberNumber?: string | null,
  isBoss?: boolean,
): [CompanionEdition, (id: FixedCompanionId) => void] {
  const [edition, setEdition] = useState<CompanionEdition>(() =>
    resolveConsistentCompanionEdition(memberNumber, isBoss),
  );

  useEffect(() => {
    setEdition(resolveConsistentCompanionEdition(memberNumber, isBoss));
  }, [memberNumber, isBoss]);

  useEffect(() => {
    const sync = () => {
      setEdition(resolveConsistentCompanionEdition(memberNumber, isBoss));
    };
    window.addEventListener(FIXED_COMPANION_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(FIXED_COMPANION_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [memberNumber, isBoss]);

  return [edition, setSavedCompanionId];
}
