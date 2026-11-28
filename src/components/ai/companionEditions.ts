// 定制款 AI 伴侣（限量两份，绑定会员编号，其他会员没有）
// No.1（会员编号 00001，用户本人）= 成成（小男孩）；No.2（会员编号 00002，用户妻子）= 晓晓（小女孩）。
// 形象用设计图（用户确认的调皮版），图片以静态文件 /companions/*.png 提供（见下方 png 函数说明）；
// 活体动画（呼吸/蹦跳/走路摇晃/说话弹跳）在 CompanionAvatar 里，换装图在 companionLife 里懒加载。
// 伙伴图片走静态文件（public/companions/*.png，prebuild 从 src/assets/companions/*.b64.txt 解码生成），
// 不再以 base64 内嵌进主 JS 包（主包 17.5MB 的主要来源）；浏览器按需加载，PWA 运行时缓存。
const png = (name: string) => `/companions/${name}.png?v=20261128d`; // 版本号破 CDN/浏览器长缓存，换形象时递增

export interface CompanionEdition {
  id: 'xiaoxiao' | 'chengcheng' | 'member-girl' | 'member-panda';
  editionNo: number;
  memberNumber: string;
  name: string;
  nameEn: string;
  taglineZh: string;
  taglineEn: string;
  voiceName: string;
  avatarSrc: string;
  // 十套日常衣服：outfits[0] 是基准套（= avatarSrc，同步可用）；
  // 其余九套用 outfitLoaders 懒加载（避免主包过大），companionLife 加载后拼成完整十套
  outfits: string[];
  outfitLoaders: Array<(() => Promise<{ default: string }>) | null>;
  // outfits 里雨天/冷天专用套的下标（定制款有，大众款没有则雨天冷天仍穿当日日常套）
  rainOutfitIndex?: number;
  coldOutfitIndex?: number;
  // 分层活体动画用的表情/动作帧（常态脸、眨眼、说话、挥手），调皮眨眼吐舌帧就是 avatarSrc 本身
  faceSrcs: {
    neutral: string;
    blink: string;
    talk: string;
    // 口型四档（像 Pip 头像那样跟声音大小走）：微张 / 大张，缺省时退回 talk
    talkSmall?: string;
    talkWide?: string;
    // 逐音口型帧（用户定版 2026-11-28）：圆唇（哦/呜）/ 扁嘴（衣/咦），缺省时退回 talk
    talkRound?: string;
    talkFlat?: string;
    wave: string;
    // 目光自由游走：不用一直盯着屏幕，可以看左/看右/看上
    lookLeft: string;
    lookRight: string;
    lookUp: string;
  };
  // 像真人一样生活的活动帧：真走路（两帧迈步）、坐着用笔记本电脑学习、跳舞（两帧）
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
  // 圆圈框里的取景缩放（按各自头部实际位置定，避免头太大/被裁/耳机压脸）
  frameScale?: number;
  frameOriginY?: string;
  // 嘴部连续形变区（用户定版 2026-11-28 17:06：实时逐帧算口型，不要静态帧叠加）：
  // cx/cy 是嘴中心、rx/ry 是羽化椭圆半径，单位都是源图边长的百分比（源图 512×512，
  // 由常态帧与大张帧逐像素差异定位）。渲染层把大张帧的嘴部贴图按逐帧口型参数
  // 连续缩放（纵向张合 + 横向宽窄），其余脸部像素完全不动。
  mouthBox?: { cx: number; cy: number; rx: number; ry: number };
  // 实时面部微表情与连续生成口型绑定坐标（0..1 源图归一化坐标，由 512×512 原图逐像素校准）
  faceRig?: CompanionFaceRig;
  // 五张夫妻卡通图形象池（用户定版 2026-11-28）：女伙伴在女图池、男伙伴在男图池
  // 每天随机轮换一张；解析器返回的 edition 已套上当日形象（见 applyDailyLook）。
  looks?: CompanionLook[];
  // 学习时定时逗开心的话（悬浮 AI 里轮播）
  cheerPhrasesZh: string[];
  cheerPhrasesEn: string[];
}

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
}


// ---- 五张夫妻卡通图形象池（用户定版 2026-11-28） ----
// 女1 白花纹头巾 / 女2 棕头巾 / 女3 黑头巾（=现有 xiaoxiao-* 帧）；
// 男1 白帽眼镜 / 男2 深色包头帽。每张图有自己的眨眼/五档口型帧
// （只动眼/嘴区域、其余像素与常态帧逐像素一致，像素差自检 outside=0），
// 以及按该图五官实测校准的嘴框与面部骨骼。名字/声音/人设不随形象变。
export interface CompanionLook {
  key: string;
  neutral: string;
  blink: string;
  talk: string;
  talkSmall: string;
  talkWide: string;
  talkRound: string;
  talkFlat: string;
  mouthBox: { cx: number; cy: number; rx: number; ry: number };
  faceRig: CompanionFaceRig;
  frameScale: number;
  frameOriginY: string;
}

const LOOK_PALETTE = {
  lipLineColor: '#7a3f38',
  upperLipColor: '#e28880',
  cavityColor: '#8d3640',
  tongueColor: '#ee8d98',
  blushColor: 'rgba(244, 114, 132, 0.34)',
} as const;

export const LOOK_WOMAN1: CompanionLook = {
  key: 'woman1',
  neutral: png('look-woman1-neutral'),
  blink: png('look-woman1-blink'),
  talk: png('look-woman1-talk'),
  talkSmall: png('look-woman1-talk-small'),
  talkWide: png('look-woman1-talk-wide'),
  talkRound: png('look-woman1-talk-round'),
  talkFlat: png('look-woman1-talk-flat'),
  mouthBox: { cx: 50.1, cy: 44.4, rx: 8.7, ry: 4.1 },
  faceRig: {
    headCx: 0.496, headCy: 0.463, headRx: 0.279, headRy: 0.306, neckY: 0.657,
    leftEye: { cx: 0.406, cy: 0.366, rx: 0.031, ry: 0.018 },
    rightEye: { cx: 0.586, cy: 0.362, rx: 0.031, ry: 0.018 },
    browY: 0.303,
    leftCheek: { cx: 0.361, cy: 0.483, r: 0.058 },
    rightCheek: { cx: 0.631, cy: 0.483, r: 0.058 },
    mouth: { cx: 0.501, cy: 0.444, rx: 0.041, ry: 0.017 },
    chinY: 0.597, mouthStyle: 'human', patchMinY: 0.420, ...LOOK_PALETTE,
  },
  frameScale: 1.25, frameOriginY: '10%',
};

export const LOOK_WOMAN2: CompanionLook = {
  key: 'woman2',
  neutral: png('look-woman2-neutral'),
  blink: png('look-woman2-blink'),
  talk: png('look-woman2-talk'),
  talkSmall: png('look-woman2-talk-small'),
  talkWide: png('look-woman2-talk-wide'),
  talkRound: png('look-woman2-talk-round'),
  talkFlat: png('look-woman2-talk-flat'),
  mouthBox: { cx: 49.8, cy: 57.2, rx: 11.2, ry: 5.2 },
  faceRig: {
    headCx: 0.495, headCy: 0.575, headRx: 0.358, headRy: 0.392, neckY: 0.828,
    leftEye: { cx: 0.380, cy: 0.458, rx: 0.039, ry: 0.024 },
    rightEye: { cx: 0.610, cy: 0.438, rx: 0.039, ry: 0.024 },
    browY: 0.370,
    leftCheek: { cx: 0.322, cy: 0.600, r: 0.074 },
    rightCheek: { cx: 0.668, cy: 0.600, r: 0.074 },
    mouth: { cx: 0.498, cy: 0.572, rx: 0.053, ry: 0.022 },
    chinY: 0.768, mouthStyle: 'human', patchMinY: 0.535, ...LOOK_PALETTE,
  },
  frameScale: 1.25, frameOriginY: '18%',
};

// 女3 = PR #204 已装的黑头巾图，沿用现有 xiaoxiao-* 帧与已校准参数
export const LOOK_WOMAN3: CompanionLook = {
  key: 'woman3',
  neutral: png('xiaoxiao-neutral'),
  blink: png('xiaoxiao-blink'),
  talk: png('xiaoxiao-talk'),
  talkSmall: png('xiaoxiao-talk-small'),
  talkWide: png('xiaoxiao-talk-wide'),
  talkRound: png('xiaoxiao-talk-round'),
  talkFlat: png('xiaoxiao-talk-flat'),
  mouthBox: { cx: 50.1, cy: 44.4, rx: 7.5, ry: 1.8 },
  faceRig: {
    headCx: 0.50, headCy: 0.33, headRx: 0.21, headRy: 0.21, neckY: 0.52,
    leftEye: { cx: 0.396, cy: 0.356, rx: 0.046, ry: 0.038 },
    rightEye: { cx: 0.592, cy: 0.341, rx: 0.052, ry: 0.040 },
    browY: 0.285,
    leftCheek: { cx: 0.395, cy: 0.415, r: 0.050 },
    rightCheek: { cx: 0.605, cy: 0.415, r: 0.050 },
    mouth: { cx: 0.501, cy: 0.444, rx: 0.045, ry: 0.018 },
    chinY: 0.50, mouthStyle: 'human', ...LOOK_PALETTE,
  },
  frameScale: 1.25, frameOriginY: '12%',
};

export const LOOK_MAN1: CompanionLook = {
  key: 'man1',
  neutral: png('look-man1-neutral'),
  blink: png('look-man1-blink'),
  talk: png('look-man1-talk'),
  talkSmall: png('look-man1-talk-small'),
  talkWide: png('look-man1-talk-wide'),
  talkRound: png('look-man1-talk-round'),
  talkFlat: png('look-man1-talk-flat'),
  mouthBox: { cx: 50.5, cy: 48.2, rx: 9.2, ry: 4.3 },
  faceRig: {
    headCx: 0.498, headCy: 0.500, headRx: 0.296, headRy: 0.324, neckY: 0.704,
    leftEye: { cx: 0.403, cy: 0.403, rx: 0.032, ry: 0.019 },
    rightEye: { cx: 0.593, cy: 0.387, rx: 0.032, ry: 0.019 },
    browY: 0.330,
    leftCheek: { cx: 0.355, cy: 0.521, r: 0.061 },
    rightCheek: { cx: 0.641, cy: 0.521, r: 0.061 },
    mouth: { cx: 0.505, cy: 0.482, rx: 0.044, ry: 0.018 },
    chinY: 0.644, mouthStyle: 'human', patchMinY: 0.458, ...LOOK_PALETTE,
  },
  frameScale: 1.25, frameOriginY: '12%',
};

export const LOOK_MAN2: CompanionLook = {
  key: 'man2',
  neutral: png('look-man2-neutral'),
  blink: png('look-man2-blink'),
  talk: png('look-man2-talk'),
  talkSmall: png('look-man2-talk-small'),
  talkWide: png('look-man2-talk-wide'),
  talkRound: png('look-man2-talk-round'),
  talkFlat: png('look-man2-talk-flat'),
  mouthBox: { cx: 52.6, cy: 54.1, rx: 10.6, ry: 5.0 },
  faceRig: {
    headCx: 0.533, headCy: 0.565, headRx: 0.340, headRy: 0.373, neckY: 0.788,
    leftEye: { cx: 0.424, cy: 0.452, rx: 0.037, ry: 0.022 },
    rightEye: { cx: 0.643, cy: 0.437, rx: 0.037, ry: 0.022 },
    browY: 0.370,
    leftCheek: { cx: 0.369, cy: 0.589, r: 0.070 },
    rightCheek: { cx: 0.698, cy: 0.589, r: 0.070 },
    mouth: { cx: 0.526, cy: 0.541, rx: 0.050, ry: 0.021 },
    chinY: 0.728, mouthStyle: 'human', patchMinY: 0.512, ...LOOK_PALETTE,
  },
  frameScale: 1.25, frameOriginY: '16%',
};

export const FEMALE_LOOKS: CompanionLook[] = [LOOK_WOMAN1, LOOK_WOMAN2, LOOK_WOMAN3];
export const MALE_LOOKS: CompanionLook[] = [LOOK_MAN1, LOOK_MAN2];

// 按「日期 + 伙伴 id」种子随机选当日形象：同一天内全站一致、每天随机换一张，
// 男女池严格分开（女伙伴只出女图、男伙伴只出男图）。
function seededLookIndex(seedText: string, count: number): number {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return Math.abs(h) % Math.max(1, count);
}

export function getDailyLook(edition: CompanionEdition, date = new Date()): CompanionLook | null {
  const pool = edition.looks;
  if (!pool?.length) return null;
  const dayKey = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  return pool[seededLookIndex(`${edition.id}:${dayKey}`, pool.length)];
}

// 把当日形象套到 edition 上：所有表面（AI 中心/悬浮/陪练/阅读/个人中心头像）
// 都经解析器拿 edition，因此全站同一天看到的是同一张图；旧形象图不再出现。
export function applyDailyLook(edition: CompanionEdition, date = new Date()): CompanionEdition {
  const look = getDailyLook(edition, date);
  if (!look) return edition;
  const pool = edition.looks!;
  return {
    ...edition,
    avatarSrc: look.neutral,
    outfits: pool.map((l) => l.neutral),
    outfitLoaders: pool.map(() => null),
    rainOutfitIndex: undefined,
    coldOutfitIndex: undefined,
    faceSrcs: {
      neutral: look.neutral,
      blink: look.blink,
      talk: look.talk,
      talkSmall: look.talkSmall,
      talkWide: look.talkWide,
      talkRound: look.talkRound,
      talkFlat: look.talkFlat,
      wave: look.neutral,
      lookLeft: look.neutral,
      lookRight: look.neutral,
      lookUp: look.neutral,
    },
    activitySrcs: {
      walkA: look.neutral,
      walkMid: look.neutral,
      walkB: look.neutral,
      study: look.neutral,
      danceA: look.neutral,
      danceB: look.neutral,
    },
    mouthBox: look.mouthBox,
    faceRig: look.faceRig,
    frameScale: look.frameScale,
    frameOriginY: look.frameOriginY,
  };
}

export const COMPANION_EDITIONS: CompanionEdition[] = [
  {
    id: 'xiaoxiao',
    editionNo: 2,
    memberNumber: '00002',
    name: '晓晓',
    nameEn: 'Xiaoxiao',
    looks: FEMALE_LOOKS,
    taglineZh: '戴耳机的小女孩，陪你读书学语言',
    taglineEn: 'A girl with headphones, here to read and learn with you',
    voiceName: 'Zephyr',
    avatarSrc: png('xiaoxiao'),
    outfits: [png('xiaoxiao')],
    outfitLoaders: [null],
    faceSrcs: {
      neutral: png('xiaoxiao-neutral'),
      blink: png('xiaoxiao-blink'),
      talk: png('xiaoxiao-talk'),
      talkSmall: png('xiaoxiao-talk-small'),
      talkWide: png('xiaoxiao-talk-wide'),
      talkRound: png('xiaoxiao-talk-round'),
      talkFlat: png('xiaoxiao-talk-flat'),
      wave: png('xiaoxiao-wave'),
      lookLeft: png('xiaoxiao-look-left'),
      lookRight: png('xiaoxiao-look-right'),
      lookUp: png('xiaoxiao-look-up'),
    },
    activitySrcs: {
      walkA: png('xiaoxiao-walk-a'),
      walkMid: png('xiaoxiao-walk-mid'),
      walkB: png('xiaoxiao-walk-b'),
      study: png('xiaoxiao-study'),
      danceA: png('xiaoxiao-dance-a'),
      danceB: png('xiaoxiao-dance-b'),
    },
    theme: {
      from: '#E8C88A',
      to: '#F6C6D8',
      ring: 'rgba(232, 200, 138, 0.65)',
      text: '#7A5A1E',
    },
    frameScale: 1.25,
    frameOriginY: '12%',
    // 嘴部形变遮罩（2026-11-28 新形象校准）：只罩住嘴，羽化上沿必须在鼻子下方，
    // 否则形变缩放会把鼻子像素拉偏成「两个鼻子」重影（逐帧量化验证过）
    mouthBox: { cx: 50.1, cy: 44.4, rx: 7.5, ry: 1.8 },
    faceRig: {
      headCx: 0.50,
      headCy: 0.33,
      headRx: 0.21,
      headRy: 0.21,
      neckY: 0.52,
      leftEye: { cx: 0.396, cy: 0.356, rx: 0.046, ry: 0.038 },
      rightEye: { cx: 0.592, cy: 0.341, rx: 0.052, ry: 0.040 },
      browY: 0.285,
      leftCheek: { cx: 0.395, cy: 0.415, r: 0.050 },
      rightCheek: { cx: 0.605, cy: 0.415, r: 0.050 },
      mouth: { cx: 0.501, cy: 0.444, rx: 0.045, ry: 0.018 },
      chinY: 0.50,
      mouthStyle: 'human',
      lipLineColor: '#7a3f38',
      upperLipColor: '#e28880',
      cavityColor: '#8d3640',
      tongueColor: '#ee8d98',
      blushColor: 'rgba(244, 114, 132, 0.34)',
    },
    cheerPhrasesZh: [
      '学累了吧？伸个懒腰，晓晓给你加油！',
      '哇，你认真学习的样子最帅了，继续冲呀！',
      '喝口水休息一下眼睛，我陪着你呢，不许偷懒哦。',
      '刚才那一页学得真棒，给你一个大拇指！',
      '别皱眉啦，笑一个嘛，晓晓最喜欢看你笑。',
      '学完这一段我们就放松一下，好不好？说好了不许耍赖。',
    ],
    cheerPhrasesEn: [
      'Tired? Stretch a little, Xiaoxiao is cheering for you!',
      'Wow, you look great when you focus. Keep going!',
      'Take a sip of water and rest your eyes. I am right here, no slacking!',
      'That page was awesome. Thumbs up for you!',
      'No frowning! Smile for me, please?',
      'Finish this part and we take a little break, okay? No take-backs!',
    ],
  },
  {
    id: 'chengcheng',
    editionNo: 1,
    memberNumber: '00001',
    name: '成成',
    nameEn: 'Chengcheng',
    looks: MALE_LOOKS,
    taglineZh: '戴耳机的小伙伴，陪你打卡、听音乐、玩游戏',
    taglineEn: 'A buddy with headphones, here for check-ins, music and games',
    voiceName: 'Puck',
    avatarSrc: png('look-man1-neutral'),
    outfits: [png('look-man1-neutral')],
    outfitLoaders: [null],
    faceSrcs: {
      neutral: png('look-man1-neutral'),
      blink: png('look-man1-blink'),
      talk: png('look-man1-talk'),
      talkSmall: png('look-man1-talk-small'),
      talkWide: png('look-man1-talk-wide'),
      talkRound: png('look-man1-talk-round'),
      talkFlat: png('look-man1-talk-flat'),
      wave: png('look-man1-neutral'),
      lookLeft: png('look-man1-neutral'),
      lookRight: png('look-man1-neutral'),
      lookUp: png('look-man1-neutral'),
    },
    activitySrcs: {
      walkA: png('look-man1-neutral'),
      walkMid: png('look-man1-neutral'),
      walkB: png('look-man1-neutral'),
      study: png('look-man1-neutral'),
      danceA: png('look-man1-neutral'),
      danceB: png('look-man1-neutral'),
    },
    theme: {
      from: '#F2C14E',
      to: '#8FC97F',
      ring: 'rgba(242, 193, 78, 0.65)',
      text: '#6B4E00',
    },
    frameScale: 1.25,
    frameOriginY: '12%',
    mouthBox: { cx: 50.5, cy: 48.2, rx: 9.2, ry: 4.3 },
    faceRig: {
      headCx: 0.498, headCy: 0.500, headRx: 0.296, headRy: 0.324, neckY: 0.704,
      leftEye: { cx: 0.403, cy: 0.403, rx: 0.032, ry: 0.019 },
      rightEye: { cx: 0.593, cy: 0.387, rx: 0.032, ry: 0.019 },
      browY: 0.330,
      leftCheek: { cx: 0.355, cy: 0.521, r: 0.061 },
      rightCheek: { cx: 0.641, cy: 0.521, r: 0.061 },
      mouth: { cx: 0.505, cy: 0.482, rx: 0.044, ry: 0.018 },
      chinY: 0.644, mouthStyle: 'human', patchMinY: 0.458,
      lipLineColor: '#7a3f38', upperLipColor: '#e28880', cavityColor: '#8d3640',
      tongueColor: '#ee8d98', blushColor: 'rgba(244, 114, 132, 0.34)',
    },
    cheerPhrasesZh: [
      '嘿，学累了没？别硬撑，我可看见你打哈欠了。',
      '哟，这都能学会？行吧，算你厉害。',
      '休息一下吃点好吃的，学不动了别怪我没提醒你。',
      '你笑起来的样子最好看啦，再笑一个，赶紧的。',
      '冲冲冲！学完这一段，我陪你听歌，输了你请客。',
      '别太累哦，累坏了还得我伺候你，哼。',
    ],
    cheerPhrasesEn: [
      'Hey, tired yet? I saw that yawn, do not pretend!',
      'Oh, you learned that too? Fine, you are pretty good.',
      'Take a break and have a snack. Do not blame me later!',
      'Your smile is the best. One more, hurry up!',
      'Go go go! Finish this and we listen to music. Loser treats!',
      'Do not overwork. If you crash, I have to take care of you. Hmph.',
    ],
  },
];

export function getCompanionEdition(
  memberNumber?: string | null,
  _isBoss?: boolean,
): CompanionEdition | null {
  // Boss 不占编号、没有定制款；定制款只属于固定账号 00001（成成）与 00002（晓晓）。
  const normalized = (memberNumber || '').trim();
  if (!normalized) return null;
  const found = COMPANION_EDITIONS.find((e) => e.memberNumber === normalized) || null;
  return found ? applyDailyLook(found) : null;
}

// 大众款伴侣：全体普通会员共用，进来可选男生/女生（存 localStorage）。
// 女生款=奶团（奶油白圆身子+浅蓝卫衣），男生款=胖达（黑白大熊猫）。
// 只有常态/眨眼/说话/挥手/学习/跳舞帧，缺的帧（目光/走路）用常态/基准图兜底；
// 十套衣服每天自动轮换一套（见 companionLife）。
export const MEMBER_COMPANION_EDITIONS: CompanionEdition[] = [
  {
    id: 'member-girl',
    editionNo: 0,
    memberNumber: '',
    name: '奶团',
    nameEn: 'Naituan',
    looks: FEMALE_LOOKS,
    taglineZh: '圆滚滚的小伙伴，陪你读书学语言',
    taglineEn: 'A round little buddy, here to read and learn with you',
    voiceName: 'Zephyr',
    avatarSrc: png('look-woman1-neutral'),
    outfits: [png('look-woman1-neutral')],
    outfitLoaders: [null],
    faceSrcs: {
      neutral: png('look-woman1-neutral'),
      blink: png('look-woman1-blink'),
      talk: png('look-woman1-talk'),
      talkSmall: png('look-woman1-talk-small'),
      talkWide: png('look-woman1-talk-wide'),
      talkRound: png('look-woman1-talk-round'),
      talkFlat: png('look-woman1-talk-flat'),
      wave: png('look-woman1-neutral'),
      lookLeft: png('look-woman1-neutral'),
      lookRight: png('look-woman1-neutral'),
      lookUp: png('look-woman1-neutral'),
    },
    activitySrcs: {
      // 不说话一律闭嘴（2026-11-27 定版）：走路帧用闭嘴常态图，不用吐舌设计图
      walkA: png('look-woman1-neutral'),
      walkMid: png('look-woman1-neutral'),
      walkB: png('look-woman1-neutral'),
      study: png('look-woman1-neutral'),
      danceA: png('look-woman1-neutral'),
      danceB: png('look-woman1-neutral'),
    },
    theme: {
      from: '#A8D8F0',
      to: '#F6C6D8',
      ring: 'rgba(168, 216, 240, 0.65)',
      text: '#2E5A78',
    },
    frameScale: 1.25,
    frameOriginY: '10%',
    mouthBox: { cx: 50.1, cy: 44.4, rx: 8.7, ry: 4.1 },
    faceRig: {
      headCx: 0.496, headCy: 0.463, headRx: 0.279, headRy: 0.306, neckY: 0.657,
      leftEye: { cx: 0.406, cy: 0.366, rx: 0.031, ry: 0.018 },
      rightEye: { cx: 0.586, cy: 0.362, rx: 0.031, ry: 0.018 },
      browY: 0.303,
      leftCheek: { cx: 0.361, cy: 0.483, r: 0.058 },
      rightCheek: { cx: 0.631, cy: 0.483, r: 0.058 },
      mouth: { cx: 0.501, cy: 0.444, rx: 0.041, ry: 0.017 },
      chinY: 0.597, mouthStyle: 'human', patchMinY: 0.420,
      lipLineColor: '#7a3f38', upperLipColor: '#e28880', cavityColor: '#8d3640',
      tongueColor: '#ee8d98', blushColor: 'rgba(244, 114, 132, 0.34)',
    },
    cheerPhrasesZh: [
      '学累了吧？伸个懒腰，奶团给你加油！',
      '你认真学习的样子最棒了，继续冲呀！',
      '喝口水休息一下眼睛，我陪着你呢。',
      '刚才那一页学得真棒，给你一个大拇指！',
      '别皱眉啦，笑一个，奶团最喜欢看你笑。',
      '学完这一段我们就放松一下，好不好？不许说不要哦。',
    ],
    cheerPhrasesEn: [
      'Tired? Stretch a little, Naituan is cheering for you!',
      'You look great when you focus. Keep going!',
      'Take a sip of water and rest your eyes. I am right here.',
      'That page was awesome. Thumbs up for you!',
      'No frowning! Smile for me, please?',
      'Finish this part and we take a little break, okay? No saying no!',
    ],
  },
  {
    id: 'member-panda',
    editionNo: 0,
    memberNumber: '',
    name: '胖达',
    nameEn: 'Pangda',
    looks: MALE_LOOKS,
    taglineZh: '圆滚滚的大熊猫，陪你读书学语言',
    taglineEn: 'A chubby panda buddy, here to read and learn with you',
    voiceName: 'Puck',
    avatarSrc: png('look-man1-neutral'),
    outfits: [png('look-man1-neutral')],
    outfitLoaders: [null],
    faceSrcs: {
      neutral: png('look-man1-neutral'),
      blink: png('look-man1-blink'),
      talk: png('look-man1-talk'),
      talkSmall: png('look-man1-talk-small'),
      talkWide: png('look-man1-talk-wide'),
      talkRound: png('look-man1-talk-round'),
      talkFlat: png('look-man1-talk-flat'),
      wave: png('look-man1-neutral'),
      lookLeft: png('look-man1-neutral'),
      lookRight: png('look-man1-neutral'),
      lookUp: png('look-man1-neutral'),
    },
    activitySrcs: {
      // 不说话一律闭嘴（2026-11-27 定版）：走路帧用闭嘴常态图，不用吐舌设计图
      walkA: png('look-man1-neutral'),
      walkMid: png('look-man1-neutral'),
      walkB: png('look-man1-neutral'),
      study: png('look-man1-neutral'),
      danceA: png('look-man1-neutral'),
      danceB: png('look-man1-neutral'),
    },
    theme: {
      from: '#8FC97F',
      to: '#A8D8F0',
      ring: 'rgba(143, 201, 127, 0.65)',
      text: '#2E5A2E',
    },
    frameScale: 1.25,
    frameOriginY: '12%',
    mouthBox: { cx: 50.5, cy: 48.2, rx: 9.2, ry: 4.3 },
    faceRig: {
      headCx: 0.498, headCy: 0.500, headRx: 0.296, headRy: 0.324, neckY: 0.704,
      leftEye: { cx: 0.403, cy: 0.403, rx: 0.032, ry: 0.019 },
      rightEye: { cx: 0.593, cy: 0.387, rx: 0.032, ry: 0.019 },
      browY: 0.330,
      leftCheek: { cx: 0.355, cy: 0.521, r: 0.061 },
      rightCheek: { cx: 0.641, cy: 0.521, r: 0.061 },
      mouth: { cx: 0.505, cy: 0.482, rx: 0.044, ry: 0.018 },
      chinY: 0.644, mouthStyle: 'human', patchMinY: 0.458,
      lipLineColor: '#7a3f38', upperLipColor: '#e28880', cavityColor: '#8d3640',
      tongueColor: '#ee8d98', blushColor: 'rgba(244, 114, 132, 0.34)',
    },
    cheerPhrasesZh: [
      '学累了吧？伸个懒腰，胖达陪你歇会儿。',
      '你认真学习的样子最棒了，继续冲，学完吃好吃的！',
      '喝口水休息一下眼睛，学习也要细嚼慢咽嘛。',
      '刚才那一页学得真棒，给你一个大拇指，外加一根竹子！',
      '别皱眉啦，笑一个，胖达最喜欢看你笑。',
      '学完这一段我们就放松一下，躺平五分钟，好不好？',
    ],
    cheerPhrasesEn: [
      'Tired? Stretch a little, Pangda will rest with you.',
      'You look great when you focus. Keep going, snacks after!',
      'Take a sip of water and rest your eyes. Learning is best chewed slowly.',
      'That page was awesome. Thumbs up, plus one bamboo stick!',
      'No frowning! Smile for me, please?',
      'Finish this part and we flop down for five minutes, okay?',
    ],
  },
];

export type MemberCompanionGender = 'girl' | 'boy';

export function getMemberCompanionEdition(gender?: MemberCompanionGender | null): CompanionEdition {
  return applyDailyLook(gender === 'boy' ? MEMBER_COMPANION_EDITIONS[1] : MEMBER_COMPANION_EDITIONS[0]);
}

/**
 * 统一伴侣解析器：保证导航栏、悬浮入口、AI 中心、语言中心实时对话、图书馆
 * 始终拿到完全一致的同一个角色，绝不会出现「点进去是一个，说话变成另一个熊」的割裂。
 */
export function resolveConsistentCompanionEdition(
  memberNumber?: string | null,
  isBoss?: boolean,
): CompanionEdition {
  const exclusive = getCompanionEdition(memberNumber, isBoss);
  if (exclusive) return exclusive;
  try {
    const saved =
      localStorage.getItem('eo-member-companion-gender') ??
      localStorage.getItem('eo_companion_gender');
    if (saved === 'boy') return getMemberCompanionEdition('boy');
    if (saved === 'girl') return getMemberCompanionEdition('girl');
  } catch {}
  return getMemberCompanionEdition('girl');
}
