// 定制款 AI 伴侣（限量两份，绑定会员编号，其他会员没有）
// No.1（会员编号 00001，用户本人）= 成成（小男孩）；No.2（会员编号 00002，用户妻子）= 晓晓（小女孩）。
// 形象用设计图（用户确认的调皮版），图片以静态文件 /companions/*.png 提供（见下方 png 函数说明）；
// 活体动画（呼吸/蹦跳/走路摇晃/说话弹跳）在 CompanionAvatar 里，换装图在 companionLife 里懒加载。
// 伙伴图片走静态文件（public/companions/*.png，prebuild 从 src/assets/companions/*.b64.txt 解码生成），
// 不再以 base64 内嵌进主 JS 包（主包 17.5MB 的主要来源）；浏览器按需加载，PWA 运行时缓存。
const png = (name: string) => `/companions/${name}.png?v=20261128b`; // 版本号破 CDN/浏览器长缓存，换形象时递增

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

export const COMPANION_EDITIONS: CompanionEdition[] = [
  {
    id: 'xiaoxiao',
    editionNo: 2,
    memberNumber: '00002',
    name: '晓晓',
    nameEn: 'Xiaoxiao',
    taglineZh: '戴耳机的小女孩，陪你读书学语言',
    taglineEn: 'A girl with headphones, here to read and learn with you',
    voiceName: 'Zephyr',
    avatarSrc: png('xiaoxiao'),
    outfits: [png('xiaoxiao')],
    outfitLoaders: [
      null,
      () => Promise.resolve({ default: '/companions/xiaoxiao-alt.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/xiaoxiao-outfit3.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/xiaoxiao-outfit4.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/xiaoxiao-outfit5.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/xiaoxiao-outfit6.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/xiaoxiao-outfit7.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/xiaoxiao-outfit8.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/xiaoxiao-rain.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/xiaoxiao-cold.png?v=20261128b' }),
    ],
    rainOutfitIndex: 8,
    coldOutfitIndex: 9,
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
    taglineZh: '戴耳机的小伙伴，陪你打卡、听音乐、玩游戏',
    taglineEn: 'A buddy with headphones, here for check-ins, music and games',
    voiceName: 'Puck',
    avatarSrc: png('chengcheng'),
    outfits: [png('chengcheng')],
    outfitLoaders: [
      null,
      () => Promise.resolve({ default: '/companions/chengcheng-alt.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/chengcheng-outfit3.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/chengcheng-outfit4.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/chengcheng-outfit5.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/chengcheng-outfit6.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/chengcheng-outfit7.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/chengcheng-outfit8.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/chengcheng-rain.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/chengcheng-cold.png?v=20261128b' }),
    ],
    rainOutfitIndex: 8,
    coldOutfitIndex: 9,
    faceSrcs: {
      neutral: png('chengcheng-neutral'),
      blink: png('chengcheng-blink'),
      talk: png('chengcheng-talk'),
      talkSmall: png('chengcheng-talk-small'),
      talkWide: png('chengcheng-talk-wide'),
      talkRound: png('chengcheng-talk-round'),
      talkFlat: png('chengcheng-talk-flat'),
      wave: png('chengcheng-wave'),
      lookLeft: png('chengcheng-look-left'),
      lookRight: png('chengcheng-look-right'),
      lookUp: png('chengcheng-look-up'),
    },
    activitySrcs: {
      walkA: png('chengcheng-walk-a'),
      walkMid: png('chengcheng-walk-mid'),
      walkB: png('chengcheng-walk-b'),
      study: png('chengcheng-study'),
      danceA: png('chengcheng-dance-a'),
      danceB: png('chengcheng-dance-b'),
    },
    theme: {
      from: '#F2C14E',
      to: '#8FC97F',
      ring: 'rgba(242, 193, 78, 0.65)',
      text: '#6B4E00',
    },
    frameScale: 1.25,
    frameOriginY: '12%',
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
      lipLineColor: '#6f3a32',
      upperLipColor: '#df8578',
      cavityColor: '#88343d',
      tongueColor: '#ee8c96',
      blushColor: 'rgba(242, 118, 120, 0.32)',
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
  return COMPANION_EDITIONS.find((e) => e.memberNumber === normalized) || null;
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
    taglineZh: '圆滚滚的小伙伴，陪你读书学语言',
    taglineEn: 'A round little buddy, here to read and learn with you',
    voiceName: 'Zephyr',
    avatarSrc: png('member-girl'),
    outfits: [png('member-girl')],
    outfitLoaders: [
      null,
      () => Promise.resolve({ default: '/companions/member-girl-outfit-b.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-girl-outfit-c.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-girl-outfit-d.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-girl-outfit-e.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-girl-outfit-f.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-girl-outfit-g.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-girl-outfit-h.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-girl-outfit-i.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-girl-outfit-j.png?v=20261128b' }),
    ],
    faceSrcs: {
      neutral: png('member-girl-neutral'),
      blink: png('member-girl-blink'),
      talk: png('member-girl-talk'),
      talkSmall: png('member-girl-talk-small'),
      talkWide: png('member-girl-talk-wide'),
      talkRound: png('member-girl-talk-round'),
      talkFlat: png('member-girl-talk-flat'),
      wave: png('member-girl-wave'),
      lookLeft: png('member-girl-neutral'),
      lookRight: png('member-girl-neutral'),
      lookUp: png('member-girl-neutral'),
    },
    activitySrcs: {
      // 不说话一律闭嘴（2026-11-27 定版）：走路帧用闭嘴常态图，不用吐舌设计图
      walkA: png('member-girl-neutral'),
      walkMid: png('member-girl-neutral'),
      walkB: png('member-girl-neutral'),
      study: png('member-girl-study'),
      danceA: png('member-girl-dance'),
      danceB: png('member-girl-dance'),
    },
    theme: {
      from: '#A8D8F0',
      to: '#F6C6D8',
      ring: 'rgba(168, 216, 240, 0.65)',
      text: '#2E5A78',
    },
    frameScale: 1.05,
    frameOriginY: '12%',
    mouthBox: { cx: 49.4, cy: 48.4, rx: 10, ry: 6.0 },
    faceRig: {
      headCx: 0.498,
      headCy: 0.39,
      headRx: 0.27,
      headRy: 0.25,
      neckY: 0.56,
      leftEye: { cx: 0.392, cy: 0.434, rx: 0.068, ry: 0.052 },
      rightEye: { cx: 0.596, cy: 0.426, rx: 0.068, ry: 0.052 },
      browY: 0.375,
      leftCheek: { cx: 0.350, cy: 0.482, r: 0.048 },
      rightCheek: { cx: 0.642, cy: 0.478, r: 0.048 },
      mouth: { cx: 0.497, cy: 0.483, rx: 0.046, ry: 0.032 },
      chinY: 0.555,
      mouthStyle: 'mascot',
      lipLineColor: '#4c3228',
      upperLipColor: '#5c3c31',
      cavityColor: '#5e2c32',
      tongueColor: '#f29aa5',
      blushColor: 'rgba(248, 134, 146, 0.32)',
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
    taglineZh: '圆滚滚的大熊猫，陪你读书学语言',
    taglineEn: 'A chubby panda buddy, here to read and learn with you',
    voiceName: 'Puck',
    avatarSrc: png('member-panda-outfit-a'),
    outfits: [png('member-panda-outfit-a')],
    outfitLoaders: [
      null,
      () => Promise.resolve({ default: '/companions/member-panda-outfit-b.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-panda-outfit-c.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-panda-outfit-d.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-panda-outfit-e.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-panda-outfit-f.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-panda-outfit-g.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-panda-outfit-h.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-panda-outfit-i.png?v=20261128b' }),
      () => Promise.resolve({ default: '/companions/member-panda.png?v=20261128b' }),
    ],
    faceSrcs: {
      neutral: png('member-panda-neutral'),
      blink: png('member-panda-blink'),
      talk: png('member-panda-talk'),
      talkSmall: png('member-panda-talk-small'),
      talkWide: png('member-panda-talk-wide'),
      talkRound: png('member-panda-talk-round'),
      talkFlat: png('member-panda-talk-flat'),
      wave: png('member-panda-wave'),
      lookLeft: png('member-panda-neutral'),
      lookRight: png('member-panda-neutral'),
      lookUp: png('member-panda-neutral'),
    },
    activitySrcs: {
      // 不说话一律闭嘴（2026-11-27 定版）：走路帧用闭嘴常态图，不用吐舌设计图
      walkA: png('member-panda-neutral'),
      walkMid: png('member-panda-neutral'),
      walkB: png('member-panda-neutral'),
      study: png('member-panda-study'),
      danceA: png('member-panda-dance-a'),
      danceB: png('member-panda-dance-b'),
    },
    theme: {
      from: '#8FC97F',
      to: '#A8D8F0',
      ring: 'rgba(143, 201, 127, 0.65)',
      text: '#2E5A2E',
    },
    frameScale: 1.28,
    frameOriginY: '10%',
    mouthBox: { cx: 49.6, cy: 41.8, rx: 9.5, ry: 4.6 },
    faceRig: {
      headCx: 0.50,
      headCy: 0.34,
      headRx: 0.25,
      headRy: 0.22,
      neckY: 0.485,
      leftEye: { cx: 0.425, cy: 0.359, rx: 0.072, ry: 0.056 },
      rightEye: { cx: 0.570, cy: 0.352, rx: 0.072, ry: 0.056 },
      browY: 0.255,
      leftCheek: { cx: 0.365, cy: 0.404, r: 0.048 },
      rightCheek: { cx: 0.630, cy: 0.398, r: 0.048 },
      mouth: { cx: 0.500, cy: 0.402, rx: 0.046, ry: 0.028 },
      chinY: 0.472,
      patchMinY: 0.385,
      mouthStyle: 'mascot',
      lipLineColor: '#2d2424',
      upperLipColor: '#3b2d2d',
      cavityColor: '#692a34',
      tongueColor: '#f294a2',
      blushColor: 'rgba(246, 130, 140, 0.30)',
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
  return gender === 'boy' ? MEMBER_COMPANION_EDITIONS[1] : MEMBER_COMPANION_EDITIONS[0];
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
