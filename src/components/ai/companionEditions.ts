// 定制款 AI 伴侣（限量两份，绑定会员编号，其他会员没有）
// No.1（会员编号 00001，用户本人）= 成成（小男孩）；No.2（会员编号 00002，用户妻子）= 晓晓（小女孩）。
// 形象用设计图（用户确认的调皮版），以 base64 文本存放并以 data URL 内嵌；
// 活体动画（呼吸/蹦跳/走路摇晃/说话弹跳）在 CompanionAvatar 里，换装图在 companionLife 里懒加载。
import xiaoxiaoB64 from '../../assets/companions/xiaoxiao.b64.txt?raw';
import chengchengB64 from '../../assets/companions/chengcheng.b64.txt?raw';
import xiaoxiaoNeutralB64 from '../../assets/companions/xiaoxiao-neutral.b64.txt?raw';
import xiaoxiaoBlinkB64 from '../../assets/companions/xiaoxiao-blink.b64.txt?raw';
import xiaoxiaoTalkB64 from '../../assets/companions/xiaoxiao-talk.b64.txt?raw';
import xiaoxiaoTalkSmallB64 from '../../assets/companions/xiaoxiao-talk-small.b64.txt?raw';
import xiaoxiaoTalkWideB64 from '../../assets/companions/xiaoxiao-talk-wide.b64.txt?raw';
import xiaoxiaoWaveB64 from '../../assets/companions/xiaoxiao-wave.b64.txt?raw';
import chengchengNeutralB64 from '../../assets/companions/chengcheng-neutral.b64.txt?raw';
import chengchengBlinkB64 from '../../assets/companions/chengcheng-blink.b64.txt?raw';
import chengchengTalkB64 from '../../assets/companions/chengcheng-talk.b64.txt?raw';
import chengchengTalkSmallB64 from '../../assets/companions/chengcheng-talk-small.b64.txt?raw';
import chengchengTalkWideB64 from '../../assets/companions/chengcheng-talk-wide.b64.txt?raw';
import chengchengWaveB64 from '../../assets/companions/chengcheng-wave.b64.txt?raw';
import xiaoxiaoWalkMidB64 from '../../assets/companions/xiaoxiao-walk-mid.b64.txt?raw';
import chengchengWalkMidB64 from '../../assets/companions/chengcheng-walk-mid.b64.txt?raw';
import xiaoxiaoWalkAB64 from '../../assets/companions/xiaoxiao-walk-a.b64.txt?raw';
import xiaoxiaoWalkBB64 from '../../assets/companions/xiaoxiao-walk-b.b64.txt?raw';
import xiaoxiaoStudyB64 from '../../assets/companions/xiaoxiao-study.b64.txt?raw';
import xiaoxiaoDanceAB64 from '../../assets/companions/xiaoxiao-dance-a.b64.txt?raw';
import xiaoxiaoDanceBB64 from '../../assets/companions/xiaoxiao-dance-b.b64.txt?raw';
import xiaoxiaoLookLeftB64 from '../../assets/companions/xiaoxiao-look-left.b64.txt?raw';
import xiaoxiaoLookRightB64 from '../../assets/companions/xiaoxiao-look-right.b64.txt?raw';
import xiaoxiaoLookUpB64 from '../../assets/companions/xiaoxiao-look-up.b64.txt?raw';
import chengchengLookLeftB64 from '../../assets/companions/chengcheng-look-left.b64.txt?raw';
import chengchengLookRightB64 from '../../assets/companions/chengcheng-look-right.b64.txt?raw';
import chengchengLookUpB64 from '../../assets/companions/chengcheng-look-up.b64.txt?raw';
import chengchengWalkAB64 from '../../assets/companions/chengcheng-walk-a.b64.txt?raw';
import chengchengWalkBB64 from '../../assets/companions/chengcheng-walk-b.b64.txt?raw';
import chengchengStudyB64 from '../../assets/companions/chengcheng-study.b64.txt?raw';
import chengchengDanceAB64 from '../../assets/companions/chengcheng-dance-a.b64.txt?raw';
import chengchengDanceBB64 from '../../assets/companions/chengcheng-dance-b.b64.txt?raw';
import memberGirlNeutralB64 from '../../assets/companions/member-girl-neutral.b64.txt?raw';
import memberGirlBlinkB64 from '../../assets/companions/member-girl-blink.b64.txt?raw';
import memberGirlTalkB64 from '../../assets/companions/member-girl-talk.b64.txt?raw';
import memberGirlTalkSmallB64 from '../../assets/companions/member-girl-talk-small.b64.txt?raw';
import memberGirlTalkWideB64 from '../../assets/companions/member-girl-talk-wide.b64.txt?raw';
import memberGirlWaveB64 from '../../assets/companions/member-girl-wave.b64.txt?raw';
import memberGirlStudyB64 from '../../assets/companions/member-girl-study.b64.txt?raw';
import memberGirlDanceB64 from '../../assets/companions/member-girl-dance.b64.txt?raw';
import memberGirlB64 from '../../assets/companions/member-girl.b64.txt?raw';
import memberPandaNeutralB64 from '../../assets/companions/member-panda-neutral.b64.txt?raw';
import memberPandaBlinkB64 from '../../assets/companions/member-panda-blink.b64.txt?raw';
import memberPandaTalkB64 from '../../assets/companions/member-panda-talk.b64.txt?raw';
import memberPandaTalkSmallB64 from '../../assets/companions/member-panda-talk-small.b64.txt?raw';
import memberPandaTalkWideB64 from '../../assets/companions/member-panda-talk-wide.b64.txt?raw';
import memberPandaWaveB64 from '../../assets/companions/member-panda-wave.b64.txt?raw';
import memberPandaStudyB64 from '../../assets/companions/member-panda-study.b64.txt?raw';
import memberPandaOutfitAB64 from '../../assets/companions/member-panda-outfit-a.b64.txt?raw';
import memberPandaDanceAB64 from '../../assets/companions/member-panda-dance-a.b64.txt?raw';
import memberPandaDanceBB64 from '../../assets/companions/member-panda-dance-b.b64.txt?raw';
const png = (b64: string) => `data:image/png;base64,${b64.trim()}`;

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
  // 学习时定时逗开心的话（悬浮 AI 里轮播）
  cheerPhrasesZh: string[];
  cheerPhrasesEn: string[];
}

export const COMPANION_EDITIONS: CompanionEdition[] = [
  {
    id: 'xiaoxiao',
    editionNo: 2,
    memberNumber: '00002',
    name: '晓晓',
    nameEn: 'Xiaoxiao',
    taglineZh: '沙金色头发的小女孩，陪你读书学语言',
    taglineEn: 'Sandy-gold hair, here to read and learn with you',
    voiceName: 'Zephyr',
    avatarSrc: png(xiaoxiaoB64),
    outfits: [png(xiaoxiaoB64)],
    outfitLoaders: [
      null,
      () => import('../../assets/companions/xiaoxiao-alt.b64.txt?raw'),
      () => import('../../assets/companions/xiaoxiao-outfit3.b64.txt?raw'),
      () => import('../../assets/companions/xiaoxiao-outfit4.b64.txt?raw'),
      () => import('../../assets/companions/xiaoxiao-outfit5.b64.txt?raw'),
      () => import('../../assets/companions/xiaoxiao-outfit6.b64.txt?raw'),
      () => import('../../assets/companions/xiaoxiao-outfit7.b64.txt?raw'),
      () => import('../../assets/companions/xiaoxiao-outfit8.b64.txt?raw'),
      () => import('../../assets/companions/xiaoxiao-rain.b64.txt?raw'),
      () => import('../../assets/companions/xiaoxiao-cold.b64.txt?raw'),
    ],
    rainOutfitIndex: 8,
    coldOutfitIndex: 9,
    faceSrcs: {
      neutral: png(xiaoxiaoNeutralB64),
      blink: png(xiaoxiaoBlinkB64),
      talk: png(xiaoxiaoTalkB64),
      talkSmall: png(xiaoxiaoTalkSmallB64),
      talkWide: png(xiaoxiaoTalkWideB64),
      wave: png(xiaoxiaoWaveB64),
      lookLeft: png(xiaoxiaoLookLeftB64),
      lookRight: png(xiaoxiaoLookRightB64),
      lookUp: png(xiaoxiaoLookUpB64),
    },
    activitySrcs: {
      walkA: png(xiaoxiaoWalkAB64),
      walkMid: png(xiaoxiaoWalkMidB64),
      walkB: png(xiaoxiaoWalkBB64),
      study: png(xiaoxiaoStudyB64),
      danceA: png(xiaoxiaoDanceAB64),
      danceB: png(xiaoxiaoDanceBB64),
    },
    theme: {
      from: '#E8C88A',
      to: '#F6C6D8',
      ring: 'rgba(232, 200, 138, 0.65)',
      text: '#7A5A1E',
    },
    frameScale: 1.3,
    frameOriginY: '10%',
    cheerPhrasesZh: [
      '学累了吧？伸个懒腰，晓晓给你加油！',
      '你认真学习的样子最帅了，继续冲呀！',
      '喝口水休息一下眼睛，我陪着你呢。',
      '刚才那一页学得真棒，给你一个大拇指！',
      '别皱眉啦，笑一个，晓晓最喜欢看你笑。',
      '学完这一段我们就放松一下，好不好？',
    ],
    cheerPhrasesEn: [
      'Tired? Stretch a little, Xiaoxiao is cheering for you!',
      'You look great when you focus. Keep going!',
      'Take a sip of water and rest your eyes. I am right here.',
      'That page was awesome. Thumbs up for you!',
      'No frowning! Smile for me, please?',
      'Finish this part and we take a little break, okay?',
    ],
  },
  {
    id: 'chengcheng',
    editionNo: 1,
    memberNumber: '00001',
    name: '成成',
    nameEn: 'Chengcheng',
    taglineZh: '胖胖的小男孩，陪你打卡、听音乐、玩游戏',
    taglineEn: 'Chubby and cheerful, here for check-ins, music and games',
    voiceName: 'Puck',
    avatarSrc: png(chengchengB64),
    outfits: [png(chengchengB64)],
    outfitLoaders: [
      null,
      () => import('../../assets/companions/chengcheng-alt.b64.txt?raw'),
      () => import('../../assets/companions/chengcheng-outfit3.b64.txt?raw'),
      () => import('../../assets/companions/chengcheng-outfit4.b64.txt?raw'),
      () => import('../../assets/companions/chengcheng-outfit5.b64.txt?raw'),
      () => import('../../assets/companions/chengcheng-outfit6.b64.txt?raw'),
      () => import('../../assets/companions/chengcheng-outfit7.b64.txt?raw'),
      () => import('../../assets/companions/chengcheng-outfit8.b64.txt?raw'),
      () => import('../../assets/companions/chengcheng-rain.b64.txt?raw'),
      () => import('../../assets/companions/chengcheng-cold.b64.txt?raw'),
    ],
    rainOutfitIndex: 8,
    coldOutfitIndex: 9,
    faceSrcs: {
      neutral: png(chengchengNeutralB64),
      blink: png(chengchengBlinkB64),
      talk: png(chengchengTalkB64),
      talkSmall: png(chengchengTalkSmallB64),
      talkWide: png(chengchengTalkWideB64),
      wave: png(chengchengWaveB64),
      lookLeft: png(chengchengLookLeftB64),
      lookRight: png(chengchengLookRightB64),
      lookUp: png(chengchengLookUpB64),
    },
    activitySrcs: {
      walkA: png(chengchengWalkAB64),
      walkMid: png(chengchengWalkMidB64),
      walkB: png(chengchengWalkBB64),
      study: png(chengchengStudyB64),
      danceA: png(chengchengDanceAB64),
      danceB: png(chengchengDanceBB64),
    },
    theme: {
      from: '#F2C14E',
      to: '#8FC97F',
      ring: 'rgba(242, 193, 78, 0.65)',
      text: '#6B4E00',
    },
    frameScale: 1.22,
    frameOriginY: '10%',
    cheerPhrasesZh: [
      '嘿！学累了没？成成给你表演个鬼脸！',
      '哇，你也太厉害了吧，这都能学会！',
      '休息一下吃点好吃的，学习更有劲！',
      '你笑起来的样子最好看啦，再笑一个！',
      '冲冲冲！学完这一段，成成陪你听歌！',
      '别太累哦，你可是我最喜欢的人！',
    ],
    cheerPhrasesEn: [
      'Hey! Tired yet? Chengcheng will make a funny face for you!',
      'Wow, you are amazing, you learned that too!',
      'Take a break and have a snack. Learning needs energy!',
      'Your smile is the best. One more, please!',
      'Go go go! Finish this and we listen to music together!',
      'Do not overwork. You are my favorite person!',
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
    avatarSrc: png(memberGirlB64),
    outfits: [png(memberGirlB64)],
    outfitLoaders: [
      null,
      () => import('../../assets/companions/member-girl-outfit-b.b64.txt?raw'),
      () => import('../../assets/companions/member-girl-outfit-c.b64.txt?raw'),
      () => import('../../assets/companions/member-girl-outfit-d.b64.txt?raw'),
      () => import('../../assets/companions/member-girl-outfit-e.b64.txt?raw'),
      () => import('../../assets/companions/member-girl-outfit-f.b64.txt?raw'),
      () => import('../../assets/companions/member-girl-outfit-g.b64.txt?raw'),
      () => import('../../assets/companions/member-girl-outfit-h.b64.txt?raw'),
      () => import('../../assets/companions/member-girl-outfit-i.b64.txt?raw'),
      () => import('../../assets/companions/member-girl-outfit-j.b64.txt?raw'),
    ],
    faceSrcs: {
      neutral: png(memberGirlNeutralB64),
      blink: png(memberGirlBlinkB64),
      talk: png(memberGirlTalkB64),
      talkSmall: png(memberGirlTalkSmallB64),
      talkWide: png(memberGirlTalkWideB64),
      wave: png(memberGirlWaveB64),
      lookLeft: png(memberGirlNeutralB64),
      lookRight: png(memberGirlNeutralB64),
      lookUp: png(memberGirlNeutralB64),
    },
    activitySrcs: {
      walkA: png(memberGirlB64),
      walkMid: png(memberGirlB64),
      walkB: png(memberGirlB64),
      study: png(memberGirlStudyB64),
      danceA: png(memberGirlDanceB64),
      danceB: png(memberGirlDanceB64),
    },
    theme: {
      from: '#A8D8F0',
      to: '#F6C6D8',
      ring: 'rgba(168, 216, 240, 0.65)',
      text: '#2E5A78',
    },
    frameScale: 1.05,
    frameOriginY: '12%',
    cheerPhrasesZh: [
      '学累了吧？伸个懒腰，奶团给你加油！',
      '你认真学习的样子最棒了，继续冲呀！',
      '喝口水休息一下眼睛，我陪着你呢。',
      '刚才那一页学得真棒，给你一个大拇指！',
      '别皱眉啦，笑一个，奶团最喜欢看你笑。',
      '学完这一段我们就放松一下，好不好？',
    ],
    cheerPhrasesEn: [
      'Tired? Stretch a little, Naituan is cheering for you!',
      'You look great when you focus. Keep going!',
      'Take a sip of water and rest your eyes. I am right here.',
      'That page was awesome. Thumbs up for you!',
      'No frowning! Smile for me, please?',
      'Finish this part and we take a little break, okay?',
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
    avatarSrc: png(memberPandaOutfitAB64),
    outfits: [png(memberPandaOutfitAB64)],
    outfitLoaders: [
      null,
      () => import('../../assets/companions/member-panda-outfit-b.b64.txt?raw'),
      () => import('../../assets/companions/member-panda-outfit-c.b64.txt?raw'),
      () => import('../../assets/companions/member-panda-outfit-d.b64.txt?raw'),
      () => import('../../assets/companions/member-panda-outfit-e.b64.txt?raw'),
      () => import('../../assets/companions/member-panda-outfit-f.b64.txt?raw'),
      () => import('../../assets/companions/member-panda-outfit-g.b64.txt?raw'),
      () => import('../../assets/companions/member-panda-outfit-h.b64.txt?raw'),
      () => import('../../assets/companions/member-panda-outfit-i.b64.txt?raw'),
      () => import('../../assets/companions/member-panda.b64.txt?raw'),
    ],
    faceSrcs: {
      neutral: png(memberPandaNeutralB64),
      blink: png(memberPandaBlinkB64),
      talk: png(memberPandaTalkB64),
      talkSmall: png(memberPandaTalkSmallB64),
      talkWide: png(memberPandaTalkWideB64),
      wave: png(memberPandaWaveB64),
      lookLeft: png(memberPandaNeutralB64),
      lookRight: png(memberPandaNeutralB64),
      lookUp: png(memberPandaNeutralB64),
    },
    activitySrcs: {
      walkA: png(memberPandaOutfitAB64),
      walkMid: png(memberPandaOutfitAB64),
      walkB: png(memberPandaOutfitAB64),
      study: png(memberPandaStudyB64),
      danceA: png(memberPandaDanceAB64),
      danceB: png(memberPandaDanceBB64),
    },
    theme: {
      from: '#8FC97F',
      to: '#A8D8F0',
      ring: 'rgba(143, 201, 127, 0.65)',
      text: '#2E5A2E',
    },
    frameScale: 1.28,
    frameOriginY: '10%',
    cheerPhrasesZh: [
      '学累了吧？伸个懒腰，胖达给你加油！',
      '你认真学习的样子最棒了，继续冲呀！',
      '喝口水休息一下眼睛，我陪着你呢。',
      '刚才那一页学得真棒，给你一个大拇指！',
      '别皱眉啦，笑一个，胖达最喜欢看你笑。',
      '学完这一段我们就放松一下，好不好？',
    ],
    cheerPhrasesEn: [
      'Tired? Stretch a little, Pangda is cheering for you!',
      'You look great when you focus. Keep going!',
      'Take a sip of water and rest your eyes. I am right here.',
      'That page was awesome. Thumbs up for you!',
      'No frowning! Smile for me, please?',
      'Finish this part and we take a little break, okay?',
    ],
  },
];

export type MemberCompanionGender = 'girl' | 'boy';

export function getMemberCompanionEdition(gender?: MemberCompanionGender | null): CompanionEdition {
  return gender === 'boy' ? MEMBER_COMPANION_EDITIONS[1] : MEMBER_COMPANION_EDITIONS[0];
}
