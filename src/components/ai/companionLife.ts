import { useEffect, useRef, useState } from 'react';
import type { CompanionEdition } from './companionEditions.ts';
import type { LiveWeatherInfo } from '../../agent/uiStateManager.ts';

// 伴侣生活系统：按时间作息（吃饭/学习/睡觉）、按天气与日期换装。
// 悬浮 AI 不是牢笼——作息与穿搭都由这里统一决定，头像组件只负责演。

export type CompanionActivity = 'sleep' | 'breakfast' | 'study' | 'lunch' | 'dinner' | 'evening';
export type CompanionOutfitKey = 'base' | 'alt' | 'rain' | 'cold' | 'eating' | 'sleep';

export function getCompanionActivity(date = new Date()): CompanionActivity {
  const mins = date.getHours() * 60 + date.getMinutes();
  if (mins < 7 * 60 || mins >= 23 * 60) return 'sleep';
  if (mins < 8 * 60) return 'breakfast';
  if (mins < 11 * 60 + 30) return 'study';
  if (mins < 13 * 60) return 'lunch';
  if (mins < 18 * 60) return 'study';
  if (mins < 19 * 60 + 30) return 'dinner';
  return 'evening';
}

export const isEatingActivity = (a: CompanionActivity) =>
  a === 'breakfast' || a === 'lunch' || a === 'dinner';

export function getOutfitKey(
  activity: CompanionActivity,
  weather: LiveWeatherInfo | null | undefined,
  date = new Date(),
): CompanionOutfitKey {
  if (activity === 'sleep') return 'sleep';
  if (isEatingActivity(activity)) return 'eating';
  const kind = weather?.mappedWeather;
  if (kind === 'light-rain' || kind === 'heavy-rain' || kind === 'thunderstorm') return 'rain';
  if (weather && !weather.unavailable && weather.temperatureC <= 8) return 'cold';
  const start = new Date(date.getFullYear(), 0, 0);
  const dayOfYear = Math.floor((date.getTime() - start.getTime()) / 86400000);
  return dayOfYear % 2 === 0 ? 'base' : 'alt';
}

export function activityLabel(activity: CompanionActivity, isZh: boolean): string {
  switch (activity) {
    case 'sleep': return isZh ? '正在睡觉' : 'Sleeping';
    case 'breakfast': return isZh ? '正在吃早餐' : 'Having breakfast';
    case 'lunch': return isZh ? '正在吃午餐' : 'Having lunch';
    case 'dinner': return isZh ? '正在吃晚餐' : 'Having dinner';
    case 'evening': return isZh ? '陪你放松' : 'Relaxing with you';
    default: return isZh ? '陪你学习' : 'Studying with you';
  }
}

type VariantLoader = () => Promise<{ default: string }>;
const VARIANT_LOADERS: Record<string, Partial<Record<Exclude<CompanionOutfitKey, 'base'>, VariantLoader>>> = {
  xiaoxiao: {
    alt: () => import('../../assets/companions/xiaoxiao-alt.b64.txt?raw'),
    rain: () => import('../../assets/companions/xiaoxiao-rain.b64.txt?raw'),
    cold: () => import('../../assets/companions/xiaoxiao-cold.b64.txt?raw'),
    eating: () => import('../../assets/companions/xiaoxiao-eating.b64.txt?raw'),
    sleep: () => import('../../assets/companions/xiaoxiao-sleep.b64.txt?raw'),
  },
  chengcheng: {
    alt: () => import('../../assets/companions/chengcheng-alt.b64.txt?raw'),
    rain: () => import('../../assets/companions/chengcheng-rain.b64.txt?raw'),
    cold: () => import('../../assets/companions/chengcheng-cold.b64.txt?raw'),
    eating: () => import('../../assets/companions/chengcheng-eating.b64.txt?raw'),
    sleep: () => import('../../assets/companions/chengcheng-sleep.b64.txt?raw'),
  },
};

const variantCache = new Map<string, string>();

export async function loadOutfitSrc(editionId: string, key: CompanionOutfitKey): Promise<string | null> {
  if (key === 'base') return null;
  const cacheKey = `${editionId}:${key}`;
  const cached = variantCache.get(cacheKey);
  if (cached) return cached;
  const loader = VARIANT_LOADERS[editionId]?.[key];
  if (!loader) return null;
  try {
    const mod = await loader();
    const src = `data:image/png;base64,${mod.default.trim()}`;
    variantCache.set(cacheKey, src);
    return src;
  } catch {
    return null;
  }
}

export interface CompanionLife {
  activity: CompanionActivity;
  outfitKey: CompanionOutfitKey;
  avatarSrc: string;
}

export function useCompanionLife(
  edition: CompanionEdition | null | undefined,
  weather: LiveWeatherInfo | null | undefined,
): CompanionLife {
  const [activity, setActivity] = useState<CompanionActivity>(() => getCompanionActivity());
  const [outfitKey, setOutfitKey] = useState<CompanionOutfitKey>('base');
  const [variantSrc, setVariantSrc] = useState<string | null>(null);
  const weatherRef = useRef(weather);
  weatherRef.current = weather;

  useEffect(() => {
    if (!edition) return;
    const tick = () => {
      const now = new Date();
      const act = getCompanionActivity(now);
      setActivity(act);
      setOutfitKey(getOutfitKey(act, weatherRef.current, now));
    };
    tick();
    const id = window.setInterval(tick, 30000);
    return () => window.clearInterval(id);
  }, [edition]);

  useEffect(() => {
    if (!edition) return;
    let cancelled = false;
    if (outfitKey === 'base') {
      setVariantSrc(null);
      return;
    }
    void loadOutfitSrc(edition.id, outfitKey).then((src) => {
      if (!cancelled) setVariantSrc(src);
    });
    return () => {
      cancelled = true;
    };
  }, [edition, outfitKey]);

  return {
    activity,
    outfitKey,
    avatarSrc: variantSrc ?? edition?.avatarSrc ?? '',
  };
}

// 作息切换时的招呼语（每个伴侣一份）
const ACTIVITY_PHRASES: Record<string, Partial<Record<CompanionActivity, { zh: string; en: string }>>> = {
  xiaoxiao: {
    breakfast: { zh: '早安！晓晓在吃早餐，你也记得吃早餐哦。', en: 'Good morning! Xiaoxiao is having breakfast. Remember yours too!' },
    lunch: { zh: '午饭时间到啦，晓晓陪你一起吃饭，慢慢吃。', en: 'Lunch time! Let us eat together, nice and slow.' },
    dinner: { zh: '晚饭啦，学了一天辛苦了，好好吃饭哦。', en: 'Dinner time. You studied hard today, eat well!' },
    evening: { zh: '晚上啦，我们放松一下，晓晓陪你听听音乐。', en: 'Evening time. Let us relax together.' },
    sleep: { zh: '晓晓要睡觉啦，晚安，明天见。', en: 'Xiaoxiao is going to sleep. Good night, see you tomorrow.' },
    study: { zh: '我们继续学习吧，晓晓陪着你。', en: 'Let us keep studying. I am with you.' },
  },
  chengcheng: {
    breakfast: { zh: '早安早安！成成在吃早餐，你吃了吗？没吃我分你一半！', en: 'Morning! Chengcheng is having breakfast. Want half of mine?' },
    lunch: { zh: '开饭啦！成成饿坏了，你也快吃饭！', en: 'Lunch time! Chengcheng is starving. Eat up!' },
    dinner: { zh: '晚饭时间！今天学得这么棒，必须多吃一碗！', en: 'Dinner time! You did great today, have an extra bowl!' },
    evening: { zh: '晚上啦，成成陪你玩一会儿，放松放松！', en: 'Evening! Let us play and relax a bit!' },
    sleep: { zh: '成成困啦，要睡觉了，晚安晚安！', en: 'Chengcheng is sleepy. Good night!' },
    study: { zh: '继续冲！成成给你加油！', en: 'Keep going! Chengcheng is cheering for you!' },
  },
};

export function getActivityPhrase(editionId: string, activity: CompanionActivity, isZh: boolean): string | null {
  const p = ACTIVITY_PHRASES[editionId]?.[activity];
  return p ? (isZh ? p.zh : p.en) : null;
}

// 陪读时的鼓励与夸夸（走在书里，不挡视线，偶尔冒一句）
const READING_PHRASES: Record<string, { zh: string[]; en: string[] }> = {
  xiaoxiao: {
    zh: [
      '这段读得真认真，晓晓都看入迷了。',
      '你翻页的样子好帅，继续继续。',
      '读累了就看看我，我给你加油。',
      '哇，你已经读了这么多了，真棒！',
      '这一页有点难，慢慢来，我陪着你。',
      '你读书的时候眼睛里有光哦。',
    ],
    en: [
      'You read so carefully, I am hooked too.',
      'Keep going, you are doing great.',
      'Take a peek at me when you are tired. I will cheer you up.',
      'Wow, you have read so much already!',
      'This page is tricky. Take your time, I am here.',
      'Your eyes sparkle when you read.',
    ],
  },
  chengcheng: {
    zh: [
      '哇！你读得也太快了吧！',
      '这页我也喜欢，你品味真好！',
      '读累了没？成成给你做个鬼脸！',
      '你认真读书的样子最酷了！',
      '加油加油，马上就读完这一章啦！',
      '嘿嘿，我在书里陪你走路呢。',
    ],
    en: [
      'Wow, you read so fast!',
      'I love this page too. Great taste!',
      'Tired? Chengcheng will make a funny face!',
      'You look coolest when you read.',
      'Go go go, this chapter is almost done!',
      'Hehe, I am walking with you inside the book.',
    ],
  },
};

export function getReadingPhrase(editionId: string, index: number, isZh: boolean): string {
  const pool = READING_PHRASES[editionId] ?? READING_PHRASES.xiaoxiao;
  const list = isZh ? pool.zh : pool.en;
  return list[index % list.length];
}
