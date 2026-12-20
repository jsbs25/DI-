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
  ar: [
    { locale: 'ar-SA', labelZh: '标准阿拉伯语 (MSA)', labelEn: 'Standard Arabic (MSA)' },
    { locale: 'ar-EG', labelZh: '埃及口语方言', labelEn: 'Egyptian Dialect' },
    { locale: 'ar-LB', labelZh: '黎凡特口语方言', labelEn: 'Levantine Dialect' },
  ],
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
const LEVEL_MANUAL_KEY = 'eo-tutor-level-manual';
const SPEED_MANUAL_KEY = 'eo-tutor-speed-manual';
const accentKey = (code: string) => `eo-tutor-accent-${code}`;
const resultsKey = (code: string) => `eo-tutor-results-${code}`;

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
  // 学员手动选过熟练度 → 锁定，陪练自适应不再覆盖（Round 2B）
  writeLocal(LEVEL_MANUAL_KEY, '1');
}

export function loadTutorSpeed(): TutorSpeed {
  const v = readLocal(SPEED_KEY);
  return v === 'slow' || v === 'fast' ? v : 'normal';
}

export function saveTutorSpeed(speed: TutorSpeed) {
  writeLocal(SPEED_KEY, speed);
  // 学员手动选过语速 → 锁定，陪练自适应不再覆盖（Round 2B）
  writeLocal(SPEED_MANUAL_KEY, '1');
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

/* ------------------------------------------------------------------ */
/* 陪练规则版自适应（Round 2B P1-3，与 server/languageIntel/adaptiveTutor.ts 同口径） */
/* 近 20 题正确率分三档 → 语速/用词/等待；学员手动选过语速或熟练度则锁定不覆盖。 */
/* ------------------------------------------------------------------ */

export type AccuracyTier = 'support' | 'steady' | 'challenge';

export interface AdaptiveTutorParams {
  tier: AccuracyTier;
  accuracy: number | null;
  sampleSize: number;
  speed: TutorSpeed;
  speechRate: number;
  level: TutorLevel;
  vocabLevel: 1 | 2 | 3;
  /** 陪练主动开口前的等待（毫秒） */
  waitMs: number;
  /** 静默提交判定等待（毫秒，与既有按熟练度分级同尺：2000/1400/900） */
  silenceMs: number;
  cefr: 'A2' | 'B1' | 'B2';
}

export const ADAPTIVE_WINDOW = 20;
export const ADAPTIVE_MIN_SAMPLES = 5;

const TIER_TO_PARAMS: Record<AccuracyTier, Omit<AdaptiveTutorParams, 'tier' | 'accuracy' | 'sampleSize'>> = {
  support: { speed: 'slow', speechRate: SPEED_RATES.slow, level: 'beginner', vocabLevel: 1, waitMs: 6000, silenceMs: 2000, cefr: 'A2' },
  steady: { speed: 'normal', speechRate: SPEED_RATES.normal, level: 'intermediate', vocabLevel: 2, waitMs: 4000, silenceMs: 1400, cefr: 'B1' },
  challenge: { speed: 'fast', speechRate: SPEED_RATES.fast, level: 'advanced', vocabLevel: 3, waitMs: 2500, silenceMs: 900, cefr: 'B2' },
};

/** 纯函数：由最近结果算正确率（样本不足返回 null）。 */
export function recentAccuracy(
  results: boolean[],
  window: number = ADAPTIVE_WINDOW,
  minSamples: number = ADAPTIVE_MIN_SAMPLES
): { accuracy: number | null; sampleSize: number } {
  const arr = Array.isArray(results) ? results.filter((r) => typeof r === 'boolean') : [];
  const recent = arr.slice(-Math.max(1, window));
  if (recent.length < Math.max(1, minSamples)) return { accuracy: null, sampleSize: recent.length };
  return { accuracy: recent.filter(Boolean).length / recent.length, sampleSize: recent.length };
}

export function tierForAccuracy(accuracy: number | null): AccuracyTier {
  if (accuracy === null || !Number.isFinite(accuracy)) return 'steady';
  if (accuracy < 0.6) return 'support';
  if (accuracy > 0.85) return 'challenge';
  return 'steady';
}

/** 纯函数：由结果序列算自适应参数（手动锁定由调用方判断，本函数只算档位）。 */
export function adaptiveParamsFromResults(results: boolean[]): AdaptiveTutorParams {
  const { accuracy, sampleSize } = recentAccuracy(results);
  const tier = tierForAccuracy(accuracy);
  return { tier, accuracy, sampleSize, ...TIER_TO_PARAMS[tier] };
}

export function loadTutorResults(lang?: string): boolean[] {
  const code = String(lang || 'ar').toLowerCase().slice(0, 2);
  try {
    const raw = readLocal(resultsKey(code));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((r) => typeof r === 'boolean').slice(-ADAPTIVE_WINDOW) : [];
  } catch {
    return [];
  }
}

/** 记录一题对错（陪练纠错 hasError=false 记为对），只留最近 20 条。 */
export function recordTutorResult(lang: string | undefined, correct: boolean): boolean[] {
  const code = String(lang || 'ar').toLowerCase().slice(0, 2);
  const next = [...loadTutorResults(code), Boolean(correct)].slice(-ADAPTIVE_WINDOW);
  writeLocal(resultsKey(code), JSON.stringify(next));
  return next;
}

export function isTutorLevelManual(): boolean {
  return readLocal(LEVEL_MANUAL_KEY) === '1';
}

export function isTutorSpeedManual(): boolean {
  return readLocal(SPEED_MANUAL_KEY) === '1';
}

/** 当前语言的自适应参数（读本地结果环形缓冲）。 */
export function getAdaptiveTutorParams(lang?: string): AdaptiveTutorParams {
  return adaptiveParamsFromResults(loadTutorResults(lang));
}
