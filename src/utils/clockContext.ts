/**
 * ONE AI 时钟上下文（2026-12-01 日期说错修复）。
 *
 * 背景：Boss 在安曼时间 2026-12-01 01:32 问 AI 日期，AI 答「绝对是二零二六年
 * 十一月三十号」还自称「刚在系统里核对过了」。根因：所有 AI 对话的系统提示词
 * 从不注入当前日期时间，模型只能凭对话历史（跨午夜前的日期）猜；服务端复用的
 * 本地答题器（precisionSolver）又用服务器本地时区取日期，法国节点与安曼差一天。
 *
 * 本模块是唯一时钟来源：按用户时区（默认 Asia/Amman，可传客户端上报时区）算出
 * 真实日期/星期/时间，生成注入提示词的时钟段。主页大日期/时钟用设备本地时间，
 * 用户设备在安曼时两者口径一致。
 */

export const DEFAULT_USER_TIME_ZONE = 'Asia/Amman';

export interface ClockParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  /** 0=星期日 … 6=星期六 */
  weekday: number;
  hour: number; // 0-23
  minute: number;
  second: number;
}

const WEEKDAYS_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const WEEKDAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function weekdayZh(weekday: number): string {
  return WEEKDAYS_ZH[((weekday % 7) + 7) % 7];
}

export function weekdayEn(weekday: number): string {
  return WEEKDAYS_EN[((weekday % 7) + 7) % 7];
}

function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function resolveTimeZone(tz?: string | null): string {
  const candidate = String(tz || '').trim();
  return candidate && isValidTimeZone(candidate) ? candidate : DEFAULT_USER_TIME_ZONE;
}

/** 按指定时区取日期时间各部分（不依赖运行环境本地时区，服务端/客户端通用）。 */
export function getClockParts(now: Date, timeZone: string): ClockParts {
  const tz = resolveTimeZone(timeZone);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  });
  const parts = fmt.formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    weekday: weekdayMap[get('weekday')] ?? 0,
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    second: Number(get('second')),
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 「2026年12月1日，星期二，01:32」 */
export function formatClockLineZh(now: Date, timeZone: string): string {
  const p = getClockParts(now, timeZone);
  return `${p.year}年${p.month}月${p.day}日，${weekdayZh(p.weekday)}，${pad2(p.hour)}:${pad2(p.minute)}`;
}

/** 「Tuesday, December 1, 2026, 01:32」 */
export function formatClockLineEn(now: Date, timeZone: string): string {
  const p = getClockParts(now, timeZone);
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  return `${weekdayEn(p.weekday)}, ${months[p.month - 1]} ${p.day}, ${p.year}, ${pad2(p.hour)}:${pad2(p.minute)}`;
}

/**
 * 注入系统提示词的时钟段。日期/星期/时间类问题以此为准，
 * 禁止模型凭记忆或对话历史推断，禁止假称「核对过」。
 */
export function buildClockPromptSection(
  now: Date = new Date(),
  timeZone: string = DEFAULT_USER_TIME_ZONE,
  lang: 'zh' | 'en' = 'zh'
): string {
  const tz = resolveTimeZone(timeZone);
  if (lang === 'en') {
    return [
      `Current real date and time (system clock, authoritative): ${formatClockLineEn(now, tz)} (time zone ${tz}).`,
      'For any question about the date, weekday, time, today/tomorrow/yesterday, answer from this clock only. Never infer the date from memory, training data, or conversation history (a conversation may cross midnight, so dates mentioned earlier may already be stale). Do not claim you "just checked the system" — just answer with this time.',
    ].join('\n');
  }
  return [
    `当前真实时间（系统时钟，以此为准）：${formatClockLineZh(now, tz)}（时区 ${tz}）。`,
    '涉及日期、星期、时间，以及今天/明天/昨天的问题，一律以这个时间为准直接回答；禁止凭记忆、训练数据或对话历史推断日期（对话可能跨过午夜，历史里提到的日期可能已经过期）；不要说「我刚在系统里核对过了」之类的话，按上面这个时间说即可。',
  ].join('\n');
}
