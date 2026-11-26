// 定制款 AI 伴侣（限量两份，绑定会员编号，其他会员没有）
// No.1（会员编号 00001，Boss 本人）= 晓晓；No.2（会员编号 00002）= 成成。
// 形象图放到 public/assets/companions/ 下即可生效（缺图时头像组件会显示占位）。

export interface CompanionEdition {
  id: 'xiaoxiao' | 'chengcheng';
  editionNo: 1 | 2;
  memberNumber: string;
  name: string;
  nameEn: string;
  taglineZh: string;
  taglineEn: string;
  avatarSrc: string;
  voiceName: string;
  theme: {
    from: string;
    to: string;
    ring: string;
    text: string;
  };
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
    avatarSrc: '/assets/companions/xiaoxiao.png',
    voiceName: 'Zephyr',
    theme: {
      from: '#E8C88A',
      to: '#F6C6D8',
      ring: 'rgba(232, 200, 138, 0.65)',
      text: '#7A5A1E',
    },
  },
  {
    id: 'chengcheng',
    editionNo: 2,
    memberNumber: '00002',
    name: '成成',
    nameEn: 'Chengcheng',
    taglineZh: '胖胖的小男孩，陪你打卡、听音乐、玩游戏',
    taglineEn: 'Chubby and cheerful, here for check-ins, music and games',
    avatarSrc: '/assets/companions/chengcheng.png',
    voiceName: 'Puck',
    theme: {
      from: '#F2C14E',
      to: '#8FC97F',
      ring: 'rgba(242, 193, 78, 0.65)',
      text: '#6B4E00',
    },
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
