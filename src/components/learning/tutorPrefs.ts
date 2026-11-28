/**
 * 语言中心陪练偏好（用户定版 2026-11-28）：
 * - 所有语言都有发音变体选项（有地区变体的给变体，如英语英式/美式；没有的给标准发音）
 * - 语速可调（慢/正常/快），熟练度分级（初学者/中级/高级）
 * - 选择按语言记在本地（localStorage），下次打开自动沿用
 */

export type TutorLevel = 'beginner' | 'intermediate' | 'advanced';
export type TutorSpeed = 'slow' | 'normal' | 'fast';

export interface AccentVariant {
  locale: string;
  labelZh: string;
  labelEn: string;
}

/** 每种语言的发音变体；第一项为默认（标准发音） */
export const ACCENT_VARIANTS: Record<string, AccentVariant[]> = {
  ar: [{ locale: 'ar-SA', labelZh: '标准阿拉伯语', labelEn: 'Standard Arabic' }],
  en: [
    { locale: 'en-US', labelZh: '美式发音', labelEn: 'American' },
    { locale: 'en-GB', labelZh: '英式发音', labelEn: 'British' },
  ],
  fr: [
    { locale: 'fr-FR', labelZh: '法国标准音', labelEn: 'France' },
    { locale: 'fr-CA', labelZh: '加拿大法语', labelEn: 'Canadian French' },
  ],
  es: [
    { locale: 'es-ES', labelZh: '西班牙标准音', labelEn: 'Spain' },
    { locale: 'es-MX', labelZh: '拉丁美洲西班牙语', labelEn: 'Latin American' },
  ],
  ja: [{ locale: 'ja-JP', labelZh: '标准日语', labelEn: 'Standard Japanese' }],
  ko: [{ locale: 'ko-KR', labelZh: '标准韩语', labelEn: 'Standard Korean' }],
  ru: [{ locale: 'ru-RU', labelZh: '标准俄语', labelEn: 'Standard Russian' }],
  de: [
    { locale: 'de-DE', labelZh: '德国标准音', labelEn: 'Germany' },
    { locale: 'de-AT', labelZh: '奥地利德语', labelEn: 'Austrian German' },
  ],
  it: [{ locale: 'it-IT', labelZh: '标准意大利语', labelEn: 'Standard Italian' }],
  zh: [
    { locale: 'zh-CN', labelZh: '普通话', labelEn: 'Mandarin (Mainland)' },
    { locale: 'zh-TW', labelZh: '台湾国语', labelEn: 'Taiwan Mandarin' },
  ],
};

export const SPEED_RATES: Record<TutorSpeed, number> = {
  slow: 0.85,
  normal: 1.0,
  fast: 1.15,
};

export const SPEED_OPTIONS: Array<{ id: TutorSpeed; labelZh: string; labelEn: string }> = [
  { id: 'slow', labelZh: '慢一点', labelEn: 'Slower' },
  { id: 'normal', labelZh: '正常', labelEn: 'Normal' },
  { id: 'fast', labelZh: '快一点', labelEn: 'Faster' },
];

const LEVEL_KEY = 'eo-tutor-level';
const SPEED_KEY = 'eo-tutor-speed';
const accentKey = (code: string) => `eo-tutor-accent-${code}`;

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

export function loadTutorLevel(): TutorLevel {
  const v = readLocal(LEVEL_KEY);
  return v === 'intermediate' || v === 'advanced' ? v : 'beginner';
}

export function saveTutorLevel(level: TutorLevel) {
  writeLocal(LEVEL_KEY, level);
}

export function loadTutorSpeed(): TutorSpeed {
  const v = readLocal(SPEED_KEY);
  return v === 'slow' || v === 'fast' ? v : 'normal';
}

export function saveTutorSpeed(speed: TutorSpeed) {
  writeLocal(SPEED_KEY, speed);
}

export function accentVariantsFor(code: string): AccentVariant[] {
  return ACCENT_VARIANTS[String(code || '').toLowerCase().slice(0, 2)] || [];
}

export function loadTutorAccent(code: string): string {
  const variants = accentVariantsFor(code);
  const saved = readLocal(accentKey(String(code || '').toLowerCase().slice(0, 2)));
  if (saved && variants.some((v) => v.locale === saved)) return saved;
  return variants[0]?.locale || '';
}

export function saveTutorAccent(code: string, locale: string) {
  writeLocal(accentKey(String(code || '').toLowerCase().slice(0, 2)), locale);
}

export interface TutorSpeechPrefs {
  locale: string;
  rate: number;
  level: TutorLevel;
  speed: TutorSpeed;
}

/** 朗读/跟读等非实时语音入口统一读取同一套偏好，保证全语言中心口音与语速一致 */
export function getTutorSpeechPrefs(lang?: string): TutorSpeechPrefs {
  const code = String(lang || 'ar').toLowerCase().slice(0, 2);
  const speed = loadTutorSpeed();
  return {
    locale: loadTutorAccent(code),
    rate: SPEED_RATES[speed],
    level: loadTutorLevel(),
    speed,
  };
}
