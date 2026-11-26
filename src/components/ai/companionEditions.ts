// 定制款 AI 伴侣（限量两份，绑定会员编号，其他会员没有）
// No.1（会员编号 00001，用户本人）= 晓晓；No.2（会员编号 00002，用户妻子）= 成成。
// 形象用设计图（用户确认的调皮版），以 base64 文本存放并以 data URL 内嵌；
// 活体动画（呼吸/蹦跳/走路摇晃/说话弹跳）在 CompanionAvatar 里，换装图在 companionLife 里懒加载。
import xiaoxiaoB64 from '../../assets/companions/xiaoxiao.b64.txt?raw';
import chengchengB64 from '../../assets/companions/chengcheng.b64.txt?raw';
import xiaoxiaoNeutralB64 from '../../assets/companions/xiaoxiao-neutral.b64.txt?raw';
import xiaoxiaoBlinkB64 from '../../assets/companions/xiaoxiao-blink.b64.txt?raw';
import xiaoxiaoTalkB64 from '../../assets/companions/xiaoxiao-talk.b64.txt?raw';
import xiaoxiaoWaveB64 from '../../assets/companions/xiaoxiao-wave.b64.txt?raw';
import chengchengNeutralB64 from '../../assets/companions/chengcheng-neutral.b64.txt?raw';
import chengchengBlinkB64 from '../../assets/companions/chengcheng-blink.b64.txt?raw';
import chengchengTalkB64 from '../../assets/companions/chengcheng-talk.b64.txt?raw';
import chengchengWaveB64 from '../../assets/companions/chengcheng-wave.b64.txt?raw';

const png = (b64: string) => `data:image/png;base64,${b64.trim()}`;

export interface CompanionEdition {
  id: 'xiaoxiao' | 'chengcheng';
  editionNo: 1 | 2;
  memberNumber: string;
  name: string;
  nameEn: string;
  taglineZh: string;
  taglineEn: string;
  voiceName: string;
  avatarSrc: string;
  // 分层活体动画用的表情/动作帧（常态脸、眨眼、说话、挥手），调皮眨眼吐舌帧就是 avatarSrc 本身
  faceSrcs: {
    neutral: string;
    blink: string;
    talk: string;
    wave: string;
  };
  theme: {
    from: string;
    to: string;
    ring: string;
    text: string;
  };
  // 学习时定时逗开心的话（悬浮 AI 里轮播）
  cheerPhrasesZh: string[];
  cheerPhrasesEn: string[];
}

export const COMPANION_EDITIONS: CompanionEdition[] = [
  {
    id: 'xiaoxiao',
    editionNo: 1,
    memberNumber: '00001',
    name: '晓晓',
    nameEn: 'Xiaoxiao',
    taglineZh: '沙金色头发的小女孩，陪你读书学语言',
    taglineEn: 'Sandy-gold hair, here to read and learn with you',
    voiceName: 'Zephyr',
    avatarSrc: png(xiaoxiaoB64),
    faceSrcs: {
      neutral: png(xiaoxiaoNeutralB64),
      blink: png(xiaoxiaoBlinkB64),
      talk: png(xiaoxiaoTalkB64),
      wave: png(xiaoxiaoWaveB64),
    },
    theme: {
      from: '#E8C88A',
      to: '#F6C6D8',
      ring: 'rgba(232, 200, 138, 0.65)',
      text: '#7A5A1E',
    },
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
    editionNo: 2,
    memberNumber: '00002',
    name: '成成',
    nameEn: 'Chengcheng',
    taglineZh: '胖胖的小男孩，陪你打卡、听音乐、玩游戏',
    taglineEn: 'Chubby and cheerful, here for check-ins, music and games',
    voiceName: 'Puck',
    avatarSrc: png(chengchengB64),
    faceSrcs: {
      neutral: png(chengchengNeutralB64),
      blink: png(chengchengBlinkB64),
      talk: png(chengchengTalkB64),
      wave: png(chengchengWaveB64),
    },
    theme: {
      from: '#F2C14E',
      to: '#8FC97F',
      ring: 'rgba(242, 193, 78, 0.65)',
      text: '#6B4E00',
    },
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
  // Boss 不占编号、没有定制款；定制款只属于固定账号 00001（晓晓）与 00002（成成）。
  const normalized = (memberNumber || '').trim();
  if (!normalized) return null;
  return COMPANION_EDITIONS.find((e) => e.memberNumber === normalized) || null;
}
