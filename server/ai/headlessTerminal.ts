import { createHash } from 'node:crypto';
import { searchEarthIndex, type SearchableStore } from '../jupiterSearch.ts';
import { searchWebProviders } from '../webFetcher.ts';
import { translateStructured } from '../translationEngine.ts';
import { getRouterTelemetrySnapshot } from './fastRouterCache.ts';
import type { HubSourceItem } from './hubOrchestrator.ts';

export interface HeadlessTerminalResult {
  handled: boolean;
  lane: 'terminal' | 'fast-tool';
  command: string;
  markdown: string;
  sources?: HubSourceItem[];
  followups?: string[];
  latencyMs: number;
}

// ---------- Safe Pure-TS Recursive-Descent Math Evaluator (NO eval / NO Function) ----------

type MathToken = { type: 'num'; value: number } | { type: 'op'; value: string } | { type: 'id'; value: string } | { type: 'paren'; value: '(' | ')' } | { type: 'comma' };

const MATH_CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

const MATH_FUNCS: Record<string, (...args: number[]) => number> = {
  sqrt: (x) => Math.sqrt(x),
  abs: (x) => Math.abs(x),
  round: (x, p = 0) => {
    const f = Math.pow(10, Math.min(8, Math.max(0, Math.round(p))));
    return Math.round(x * f) / f;
  },
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  min: (...xs) => Math.min(...xs),
  max: (...xs) => Math.max(...xs),
  pow: (a, b) => Math.pow(a, b),
  log: (x) => Math.log(x),
  log10: (x) => Math.log10(x),
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
};

function tokenizeMath(expr: string): MathToken[] | null {
  const clean = expr
    .replace(/[×xX]/g, '*')
    .replace(/÷/g, '/')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/，/g, ',')
    .replace(/＝/g, '=')
    .replace(/=$/, '')
    .trim();

  if (!clean || clean.length > 180) return null;

  const tokens: MathToken[] = [];
  let i = 0;
  while (i < clean.length) {
    const ch = clean[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < clean.length && /[0-9.]/.test(clean[j])) j += 1;
      const numStr = clean.slice(i, j);
      const val = Number(numStr);
      if (!Number.isFinite(val)) return null;
      tokens.push({ type: 'num', value: val });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < clean.length && /[a-zA-Z0-9_]/.test(clean[j])) j += 1;
      tokens.push({ type: 'id', value: clean.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    if ('+-*/%^'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i += 1;
      continue;
    }
    return null;
  }
  return tokens.length > 0 ? tokens : null;
}

export function evaluateSafeMath(expr: string): { ok: true; value: number; formatted: string } | { ok: false } {
  const tokens = tokenizeMath(expr);
  if (!tokens) return { ok: false };

  let pos = 0;
  let depth = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpression(): number {
    if (++depth > 28) throw new Error('depth');
    let left = parseTerm();
    while (peek()?.type === 'op' && (peek() as any).value.match(/^[+-]$/)) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    depth -= 1;
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (peek()?.type === 'op' && (peek() as any).value.match(/^[*\/%]$/)) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parsePower();
      if (op === '*') left *= right;
      else if (op === '/') {
        if (right === 0) throw new Error('div0');
        left /= right;
      } else left %= right;
    }
    return left;
  }

  function parsePower(): number {
    let base = parseUnary();
    if (peek()?.type === 'op' && (peek() as any).value === '^') {
      consume();
      const exp = parsePower();
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    const t = peek();
    if (t?.type === 'op' && (t.value === '+' || t.value === '-')) {
      consume();
      const val = parseUnary();
      return t.value === '-' ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const t = consume();
    if (!t) throw new Error('eof');
    if (t.type === 'num') return t.value;
    if (t.type === 'paren' && t.value === '(') {
      const val = parseExpression();
      const close = consume();
      if (!close || close.type !== 'paren' || close.value !== ')') throw new Error('unclosed');
      return val;
    }
    if (t.type === 'id') {
      if (MATH_CONSTANTS[t.value] !== undefined) return MATH_CONSTANTS[t.value];
      const fn = MATH_FUNCS[t.value];
      if (!fn) throw new Error('unknown_id');
      const open = consume();
      if (!open || open.type !== 'paren' || open.value !== '(') throw new Error('no_paren');
      const args: number[] = [];
      if (!(peek()?.type === 'paren' && (peek() as any).value === ')')) {
        args.push(parseExpression());
        while (peek()?.type === 'comma') {
          consume();
          args.push(parseExpression());
          if (args.length > 8) throw new Error('too_many_args');
        }
      }
      const close = consume();
      if (!close || close.type !== 'paren' || close.value !== ')') throw new Error('unclosed');
      return fn(...args);
    }
    throw new Error('unexpected');
  }

  try {
    const val = parseExpression();
    if (pos !== tokens.length || !Number.isFinite(val)) return { ok: false };
    const formatted =
      Number.isInteger(val) && Math.abs(val) < 1e15
        ? val.toLocaleString('en-US')
        : Number(val.toPrecision(12)).toString();
    return { ok: true, value: val, formatted };
  } catch {
    return { ok: false };
  }
}

// ---------- City Timezone & Live Weather Helpers ----------

const CITY_TIMEZONES: Array<{ aliases: string[]; tz: string; zh: string; en: string }> = [
  { aliases: ['beijing', 'bj', '北京', '上海', 'shanghai', '中国', 'china'], tz: 'Asia/Shanghai', zh: '北京 / 上海', en: 'Beijing / Shanghai' },
  { aliases: ['amman', 'jordan', '安曼', '约旦'], tz: 'Asia/Amman', zh: '安曼', en: 'Amman' },
  { aliases: ['dubai', 'uae', '迪拜', '阿联酋'], tz: 'Asia/Dubai', zh: '迪拜', en: 'Dubai' },
  { aliases: ['riyadh', 'saudi', '利雅得', '沙特'], tz: 'Asia/Riyadh', zh: '利雅得', en: 'Riyadh' },
  { aliases: ['cairo', 'egypt', '开罗', '埃及'], tz: 'Africa/Cairo', zh: '开罗', en: 'Cairo' },
  { aliases: ['tokyo', 'japan', '东京', '日本'], tz: 'Asia/Tokyo', zh: '东京', en: 'Tokyo' },
  { aliases: ['seoul', 'korea', '首尔', '韩国'], tz: 'Asia/Seoul', zh: '首尔', en: 'Seoul' },
  { aliases: ['london', 'uk', '伦敦', '英国'], tz: 'Europe/London', zh: '伦敦', en: 'London' },
  { aliases: ['paris', 'france', '巴黎', '法国'], tz: 'Europe/Paris', zh: '巴黎', en: 'Paris' },
  { aliases: ['berlin', 'germany', '柏林', '德国'], tz: 'Europe/Berlin', zh: '柏林', en: 'Berlin' },
  { aliases: ['new york', 'nyc', '纽约'], tz: 'America/New_York', zh: '纽约', en: 'New York' },
  { aliases: ['los angeles', 'la', '洛杉矶'], tz: 'America/Los_Angeles', zh: '洛杉矶', en: 'Los Angeles' },
  { aliases: ['singapore', '新加坡'], tz: 'Asia/Singapore', zh: '新加坡', en: 'Singapore' },
  { aliases: ['hong kong', 'hk', '香港'], tz: 'Asia/Hong_Kong', zh: '香港', en: 'Hong Kong' },
  { aliases: ['utc', 'gmt', '世界时'], tz: 'UTC', zh: 'UTC 世界标准时', en: 'UTC' },
];

const WMO_TEXT: Record<number, { zh: string; en: string }> = {
  0: { zh: '晴朗', en: 'Clear sky' },
  1: { zh: '大部晴朗', en: 'Mainly clear' },
  2: { zh: '局部多云', en: 'Partly cloudy' },
  3: { zh: '阴天', en: 'Overcast' },
  45: { zh: '雾', en: 'Fog' },
  48: { zh: '霜雾', en: 'Depositing rime fog' },
  51: { zh: '小毛毛雨', en: 'Light drizzle' },
  53: { zh: '毛毛雨', en: 'Drizzle' },
  55: { zh: '密集毛毛雨', en: 'Dense drizzle' },
  61: { zh: '小雨', en: 'Light rain' },
  63: { zh: '中雨', en: 'Moderate rain' },
  65: { zh: '大雨', en: 'Heavy rain' },
  71: { zh: '小雪', en: 'Light snow' },
  73: { zh: '中雪', en: 'Moderate snow' },
  75: { zh: '大雪', en: 'Heavy snow' },
  80: { zh: '阵雨', en: 'Rain showers' },
  81: { zh: '较强阵雨', en: 'Moderate showers' },
  82: { zh: '强阵雨', en: 'Violent showers' },
  95: { zh: '雷暴', en: 'Thunderstorm' },
};

async function fetchLiveWeatherMarkdown(cityInput: string, isZh: boolean): Promise<string> {
  const query = cityInput.trim() || 'Amman';
  const lang = isZh ? 'zh' : 'en';
  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=${lang}&format=json`;
  const geoRes = await fetch(geoUrl, { signal: AbortSignal.timeout(5500) });
  if (!geoRes.ok) throw new Error('geocoding_failed');
  const geoData = (await geoRes.json()) as any;
  const hit = Array.isArray(geoData?.results) ? geoData.results[0] : null;
  if (!hit || !Number.isFinite(Number(hit.latitude))) {
    return isZh
      ? `未找到城市「${query}」，请尝试更标准的城市名（例如：安曼、北京、Tokyo、London）。`
      : `Could not find city "${query}". Try a standard name such as Amman, Beijing, Tokyo, or London.`;
  }

  const lat = Number(hit.latitude);
  const lon = Number(hit.longitude);
  const cityLabel = [hit.name, hit.country].filter(Boolean).join(' · ');

  const wxUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(String(lat))}` +
    `&longitude=${encodeURIComponent(String(lon))}` +
    `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m` +
    `&daily=temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=auto`;
  const wxRes = await fetch(wxUrl, { signal: AbortSignal.timeout(5500) });
  if (!wxRes.ok) throw new Error('weather_failed');
  const wx = (await wxRes.json()) as any;
  const cur = wx?.current;
  if (!cur) throw new Error('weather_empty');

  const code = Number(cur.weather_code ?? 0);
  const cond = WMO_TEXT[code] || (isZh ? { zh: '多云', en: 'Cloudy' } : { zh: '多云', en: 'Cloudy' });
  const temp = Math.round(Number(cur.temperature_2m ?? 0));
  const feels = Math.round(Number(cur.apparent_temperature ?? temp));
  const hum = Math.round(Number(cur.relative_humidity_2m ?? 0));
  const wind = Math.round(Number(cur.wind_speed_10m ?? 0));
  const max = Array.isArray(wx?.daily?.temperature_2m_max) ? Math.round(Number(wx.daily.temperature_2m_max[0])) : null;
  const min = Array.isArray(wx?.daily?.temperature_2m_min) ? Math.round(Number(wx.daily.temperature_2m_min[0])) : null;

  if (isZh) {
    return [
      `### ${cityLabel} 实时天气`,
      `- **当前**：${temp}°C · ${cond.zh}`,
      max !== null && min !== null ? `- **今日气温**：最低 ${min}°C / 最高 ${max}°C` : '',
      `- **体感温度**：${feels}°C`,
      `- **湿度 / 风速**：${hum}% · ${wind} km/h`,
    ]
      .filter(Boolean)
      .join('\n');
  }
  return [
    `### ${cityLabel} Live Weather`,
    `- **Now**: ${temp}°C · ${cond.en}`,
    max !== null && min !== null ? `- **Today**: Low ${min}°C / High ${max}°C` : '',
    `- **Feels like**: ${feels}°C`,
    `- **Humidity / Wind**: ${hum}% · ${wind} km/h`,
  ]
    .filter(Boolean)
    .join('\n');
}

function formatTimeMarkdown(arg: string, isZh: boolean): string {
  const q = arg.trim().toLowerCase();
  const now = new Date();
  const renderRow = (label: string, tz: string) => {
    try {
      const formatted = new Intl.DateTimeFormat(isZh ? 'zh-CN' : 'en-US', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(now);
      return `- **${label}**：\`${formatted}\` (${tz})`;
    } catch {
      return null;
    }
  };

  if (!q) {
    const defaults = [
      { label: isZh ? '北京 / 上海' : 'Beijing / Shanghai', tz: 'Asia/Shanghai' },
      { label: isZh ? '安曼' : 'Amman', tz: 'Asia/Amman' },
      { label: isZh ? '伦敦' : 'London', tz: 'Europe/London' },
      { label: isZh ? '纽约' : 'New York', tz: 'America/New_York' },
      { label: 'UTC', tz: 'UTC' },
    ];
    return `### ${isZh ? '实时世界时钟' : 'Live World Clock'}\n${defaults.map((d) => renderRow(d.label, d.tz)).filter(Boolean).join('\n')}`;
  }

  const hit = CITY_TIMEZONES.find((c) => c.aliases.some((a) => q.includes(a)));
  if (hit) {
    return `### ${isZh ? '当前时间' : 'Current Time'}\n${renderRow(isZh ? hit.zh : hit.en, hit.tz)}`;
  }

  // Try raw IANA timezone directly
  const direct = renderRow(arg.trim(), arg.trim());
  if (direct) {
    return `### ${isZh ? '当前时间' : 'Current Time'}\n${direct}`;
  }

  return isZh
    ? `未能识别时区「${arg.trim()}」，可尝试：安曼、北京、东京、迪拜、伦敦、纽约、UTC 或标准时区名如 \`Asia/Amman\`。`
    : `Unknown city/timezone "${arg.trim()}". Try Amman, Beijing, Tokyo, Dubai, London, New York, UTC, or an IANA zone like \`Asia/Amman\`.`;
}

function handleJsonCommand(raw: string, isZh: boolean): string {
  const input = raw.trim();
  if (!input) {
    return isZh ? '请在 `/json` 后粘贴需要校验或格式化的 JSON 文本。' : 'Provide JSON text after `/json`.';
  }
  try {
    const parsed = JSON.parse(input);
    const pretty = JSON.stringify(parsed, null, 2);
    const bytes = Buffer.byteLength(pretty, 'utf8');
    const summary = Array.isArray(parsed)
      ? isZh
        ? `数组 · ${parsed.length} 项 · ${bytes} 字节`
        : `Array · ${parsed.length} items · ${bytes} bytes`
      : parsed && typeof parsed === 'object'
        ? isZh
          ? `对象 · ${Object.keys(parsed).length} 个键 · ${bytes} 字节`
          : `Object · ${Object.keys(parsed).length} keys · ${bytes} bytes`
        : isZh
          ? `值类型：${typeof parsed} · ${bytes} 字节`
          : `Type: ${typeof parsed} · ${bytes} bytes`;
    return `${isZh ? '**JSON 校验通过**' : '**Valid JSON**'} · ${summary}\n\n\`\`\`json\n${pretty.slice(0, 4000)}\n\`\`\``;
  } catch (err: any) {
    return isZh
      ? `**JSON 语法错误**：${err?.message || '格式无效'}`
      : `**Invalid JSON**: ${err?.message || 'parse error'}`;
  }
}

function handleTextCommand(args: string, isZh: boolean): string {
  const m = args.trim().match(/^(\S+)\s+([\s\S]+)$/);
  if (!m) {
    return isZh
      ? '用法：`/text <count|upper|lower|reverse|dedupe|slug|base64|unbase64|sha256> <文本>`'
      : 'Usage: `/text <count|upper|lower|reverse|dedupe|slug|base64|unbase64|sha256> <content>`';
  }
  const op = m[1].toLowerCase();
  const content = m[2];
  if (op === 'count') {
    const chars = content.length;
    const noSpaces = content.replace(/\s/g, '').length;
    const words = content.trim() ? content.trim().split(/\s+/).length : 0;
    const lines = content.split('\n').length;
    return isZh
      ? `**文本统计**：${chars} 字符（去空格 ${noSpaces}）· ${words} 词段 · ${lines} 行`
      : `**Text Stats**: ${chars} chars (${noSpaces} non-space) · ${words} words · ${lines} lines`;
  }
  if (op === 'upper') return `\`\`\`text\n${content.toUpperCase()}\n\`\`\``;
  if (op === 'lower') return `\`\`\`text\n${content.toLowerCase()}\n\`\`\``;
  if (op === 'reverse') return `\`\`\`text\n${Array.from(content).reverse().join('')}\n\`\`\``;
  if (op === 'dedupe') {
    const lines = Array.from(new Set(content.split('\n').map((l) => l.trim()).filter(Boolean)));
    return `\`\`\`text\n${lines.join('\n')}\n\`\`\``;
  }
  if (op === 'slug') {
    const slug = content
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\u4e00-\u9fff\u0600-\u06ff]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return `\`${slug}\``;
  }
  if (op === 'base64') return `\`${Buffer.from(content, 'utf8').toString('base64')}\``;
  if (op === 'unbase64') {
    try {
      return `\`\`\`text\n${Buffer.from(content.trim(), 'base64').toString('utf8')}\n\`\`\``;
    } catch {
      return isZh ? 'Base64 解码失败。' : 'Failed to decode Base64.';
    }
  }
  if (op === 'sha256') {
    return `\`${createHash('sha256').update(content, 'utf8').digest('hex')}\``;
  }
  return isZh ? `未知文本操作 \`${op}\`。` : `Unknown text action \`${op}\`.`;
}

function formatHelpMarkdown(isZh: boolean): string {
  if (isZh) {
    return [
      '### 轻量化快捷指令（直接在此输入框发送即可）',
      '- `/calc <算式>` — 安全高精度计算，例：`/calc (18 * 1.16) + sqrt(144)`',
      '- `/weather [城市]` — 实时天气查询，例：`/weather 安曼`',
      '- `/tr [目标语] <内容>` — 极速翻译（支持阿语方言双轨与音标），例：`/tr ar-levant 你好朋友`',
      '- `/time [城市/时区]` — 世界实时时钟，例：`/time 东京`',
      '- `/search <关键词>` — 同步检索站内内容与公开网页，例：`/search Arabic grammar`',
      '- `/json <JSON>` — 校验并格式化 JSON',
      '- `/text <操作> <文本>` — `count / upper / lower / reverse / dedupe / slug / base64 / unbase64 / sha256`',
      '- `/status` — 查看当前轻量化引擎缓存与各通道响应摘要',
      '',
      '提示：支持用 `|` 安全串联最多 3 步指令，例如 `/calc 12*8 | /text upper`。',
    ].join('\n');
  }
  return [
    '### Lightweight Commands (type directly in this box)',
    '- `/calc <expr>` — Safe precision math, e.g. `/calc (18 * 1.16) + sqrt(144)`',
    '- `/weather [city]` — Live weather lookup, e.g. `/weather Amman`',
    '- `/tr [target] <text>` — Fast multi-engine translation with dialect dual-track, e.g. `/tr ar-levant hello friend`',
    '- `/time [city/tz]` — Live world clock, e.g. `/time Tokyo`',
    '- `/search <query>` — Cross-search local archive and web, e.g. `/search Arabic grammar`',
    '- `/json <raw>` — Validate and pretty-print JSON',
    '- `/text <op> <text>` — `count / upper / lower / reverse / dedupe / slug / base64 / unbase64 / sha256`',
    '- `/status` — Lightweight engine cache & lane latency summary',
    '',
    'Tip: Chain up to 3 safe commands with `|`.',
  ].join('\n');
}

function formatStatusMarkdown(isZh: boolean): string {
  const snap = getRouterTelemetrySnapshot();
  const fmtLane = (label: string, m: { count: number; errors: number; avgLatencyMs: number }) =>
    `| ${label} | ${m.count} | ${m.avgLatencyMs > 0 ? `${m.avgLatencyMs} ms` : '—'} | ${m.errors} |`;
  if (isZh) {
    return [
      '### 轻量化引擎运行摘要',
      `- **运行时长**：${snap.uptimeSeconds}s`,
      `- **高速缓存**：${snap.cacheEntries} / ${snap.cacheCapacity} 条 · 命中率 **${snap.hitRatePct}%**`,
      '',
      '| 调度通道 | 请求次数 | 平均耗时 | 异常 |',
      '| :--- | ---: | ---: | ---: |',
      fmtLane('指令快轨', snap.lanes.terminal),
      fmtLane('缓存直出', snap.lanes.cache),
      fmtLane('工具直连', snap.lanes['fast-tool']),
      fmtLane('核心流式', snap.lanes['core-stream']),
      fmtLane('备援网关', snap.lanes.gateway),
    ].join('\n');
  }
  return [
    '### Lightweight Engine Summary',
    `- **Uptime**: ${snap.uptimeSeconds}s`,
    `- **LRU Cache**: ${snap.cacheEntries} / ${snap.cacheCapacity} · Hit Rate **${snap.hitRatePct}%**`,
    '',
    '| Lane | Requests | Avg Latency | Errors |',
    '| :--- | ---: | ---: | ---: |',
    fmtLane('Command Fast-Lane', snap.lanes.terminal),
    fmtLane('Cache Hit', snap.lanes.cache),
    fmtLane('Direct Tool', snap.lanes['fast-tool']),
    fmtLane('Core Stream', snap.lanes['core-stream']),
    fmtLane('Failover Gateway', snap.lanes.gateway),
  ].join('\n');
}

function parseTranslateArgs(rawArgs: string): { targetLang: string; dialectProfile?: string; text: string } {
  const trimmed = rawArgs.trim();
  const m = trimmed.match(/^([a-zA-Z]{2}(?:-[a-zA-Z]{2,8})?)\s+([\s\S]+)$/);
  if (m) {
    const code = m[1].toLowerCase();
    const known: Record<string, { targetLang: string; dialectProfile?: string }> = {
      ar: { targetLang: 'Arabic', dialectProfile: 'ar-msa' },
      'ar-levant': { targetLang: 'Levantine Jordanian Arabic', dialectProfile: 'ar-levant' },
      'ar-jo': { targetLang: 'Levantine Jordanian Arabic', dialectProfile: 'ar-levant' },
      'ar-msa': { targetLang: 'Modern Standard Arabic', dialectProfile: 'ar-msa' },
      'ar-eg': { targetLang: 'Egyptian Arabic', dialectProfile: 'ar-egypt' },
      'ar-egypt': { targetLang: 'Egyptian Arabic', dialectProfile: 'ar-egypt' },
      'ar-gulf': { targetLang: 'Gulf Khaleeji Arabic', dialectProfile: 'ar-gulf' },
      zh: { targetLang: 'Chinese', dialectProfile: 'zh-cn' },
      'zh-cn': { targetLang: 'Chinese', dialectProfile: 'zh-cn' },
      'zh-yue': { targetLang: 'Cantonese Chinese', dialectProfile: 'zh-yue' },
      en: { targetLang: 'English', dialectProfile: 'en-us' },
      ja: { targetLang: 'Polite Japanese', dialectProfile: 'ja-polite' },
      es: { targetLang: 'Spanish', dialectProfile: 'es' },
      fr: { targetLang: 'French', dialectProfile: 'fr' },
      ru: { targetLang: 'Russian', dialectProfile: 'ru' },
    };
    if (known[code]) {
      return { ...known[code], text: m[2].trim() };
    }
  }
  // Auto-pick intuitive target: Arabic/English -> Chinese, Chinese -> Arabic/English
  const isChinese = /[\u4E00-\u9FFF]/.test(trimmed);
  return {
    targetLang: isChinese ? 'English' : 'Chinese',
    dialectProfile: isChinese ? 'en-us' : 'zh-cn',
    text: trimmed,
  };
}

async function runTranslateMarkdown(
  spec: { targetLang: string; dialectProfile?: string; text: string },
  isZh: boolean
): Promise<string> {
  if (!spec.text) {
    return isZh ? '请输入需要翻译的句子。' : 'Please provide text to translate.';
  }
  const tr = await translateStructured({
    text: spec.text,
    targetLang: spec.targetLang,
    dialectProfile: spec.dialectProfile,
    register: 'natural',
    explanationLang: isZh ? 'zh' : 'en',
  });
  if (!tr.success || !tr.translation) {
    return isZh ? '翻译服务暂时繁忙，请稍后再试。' : 'Translation service is temporarily unavailable.';
  }
  const lines = [
    `**${tr.translation}**`,
    tr.phonetic ? `\`${tr.phonetic}\`` : '',
    tr.standardEquivalent
      ? `${isZh ? '- **标准语对照 (MSA)**：' : '- **Standard MSA**: '}${tr.standardEquivalent}`
      : '',
    tr.dialectVariant
      ? `${isZh ? '- **口语变体对照**：' : '- **Colloquial Variant**: '}${tr.dialectVariant}`
      : '',
    tr.nuanceNote ? `${isZh ? '- **说明**：' : '- **Note**: '}${tr.nuanceNote}` : '',
    tr.latencyMs ? `_${tr.detectedDialect || tr.detectedSourceLang || ''} · ${tr.latencyMs} ms_` : '',
  ].filter(Boolean);
  return lines.join('\n');
}

async function executeSingleSlashCommand(
  rawSegment: string,
  store: SearchableStore,
  isZh: boolean,
  pipeInput: string
): Promise<{ markdown: string; sources?: HubSourceItem[]; command: string }> {
  const segment = rawSegment.trim();
  const match = segment.match(/^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/);
  if (!match) {
    return { command: 'unknown', markdown: '' };
  }
  const cmd = match[1].toLowerCase();
  const rawArg = (match[2] || '').trim();
  const arg = rawArg || pipeInput.trim();

  if (cmd === 'help' || cmd === '?') {
    return { command: 'help', markdown: formatHelpMarkdown(isZh) };
  }
  if (cmd === 'status' || cmd === 'stat' || cmd === 'health') {
    return { command: 'status', markdown: formatStatusMarkdown(isZh) };
  }
  if (cmd === 'calc' || cmd === 'math') {
    const res = evaluateSafeMath(arg);
    if (!res.ok) {
      return {
        command: 'calc',
        markdown: isZh
          ? `无法解析算式「${arg}」，支持 \`+ - * / % ^ ( )\` 及 \`sqrt/abs/round/floor/ceil/min/max\`。`
          : `Could not evaluate "${arg}". Supports \`+ - * / % ^ ( )\` and safe math functions.`,
      };
    }
    return { command: 'calc', markdown: `\`${arg}\` = **${res.formatted}**` };
  }
  if (cmd === 'time' || cmd === 'clock' || cmd === 'tz') {
    return { command: 'time', markdown: formatTimeMarkdown(arg, isZh) };
  }
  if (cmd === 'weather' || cmd === 'wx') {
    try {
      const md = await fetchLiveWeatherMarkdown(arg, isZh);
      return { command: 'weather', markdown: md };
    } catch {
      return {
        command: 'weather',
        markdown: isZh ? '实时天气接口暂时无法连接，请稍后重试。' : 'Live weather service is temporarily unreachable.',
      };
    }
  }
  if (cmd === 'tr' || cmd === 'translate') {
    const spec = parseTranslateArgs(arg);
    const md = await runTranslateMarkdown(spec, isZh);
    return { command: 'tr', markdown: md };
  }
  if (cmd === 'json') {
    return { command: 'json', markdown: handleJsonCommand(arg, isZh) };
  }
  if (cmd === 'text' || cmd === 'str') {
    const effective = pipeInput && rawArg ? `${rawArg} ${pipeInput}` : arg;
    return { command: 'text', markdown: handleTextCommand(effective, isZh) };
  }
  if (cmd === 'search' || cmd === 'find') {
    if (!arg) {
      return { command: 'search', markdown: isZh ? '请输入搜索关键词，例如 `/search Arabic`。' : 'Enter a query after `/search`.' };
    }
    const [localHits, webHits] = await Promise.all([
      Promise.resolve(searchEarthIndex(arg, store, 6)).catch(() => []),
      searchWebProviders(arg, 5).catch(() => []),
    ]);
    const sources: HubSourceItem[] = [];
    const lines: string[] = [`### ${isZh ? `检索结果：「${arg}」` : `Search results: "${arg}"`}`];
    if (localHits.length > 0) {
      lines.push(isZh ? '**站内命中**' : '**Archive Matches**');
      for (const h of localHits.slice(0, 5)) {
        lines.push(`- **${h.title}** (${h.kind})${h.snippet ? ` — ${h.snippet.slice(0, 100)}` : ''}`);
      }
    }
    if (webHits.length > 0) {
      lines.push(isZh ? '\n**公开网页来源**' : '\n**Web Sources**');
      webHits.slice(0, 5).forEach((w, idx) => {
        let domain = 'web';
        try {
          domain = new URL(w.url).hostname.replace(/^www\./, '');
        } catch {}
        sources.push({
          id: `term_src_${idx + 1}`,
          index: idx + 1,
          title: w.title,
          url: w.url,
          domain,
          snippet: w.snippet,
        });
        lines.push(`- [${w.title}](${w.url}) — ${w.snippet.slice(0, 120)}`);
      });
    }
    if (localHits.length === 0 && webHits.length === 0) {
      lines.push(isZh ? '未找到匹配内容。' : 'No matching items found.');
    }
    return { command: 'search', markdown: lines.join('\n'), sources: sources.length > 0 ? sources : undefined };
  }

  return {
    command: cmd,
    markdown: isZh
      ? `未知指令 \`/${cmd}\`。发送 \`/help\` 查看全部可用快捷指令。`
      : `Unknown command \`/${cmd}\`. Send \`/help\` to list available commands.`,
  };
}

// ---------- Natural-Language Pure Intent Fast-Path (Lane 2) ----------

function detectNaturalFastIntent(
  prompt: string
):
  | { type: 'calc'; expr: string }
  | { type: 'weather'; city: string }
  | { type: 'time'; city: string }
  | { type: 'tr'; targetLang: string; dialectProfile?: string; text: string }
  | null {
  const p = prompt.trim();
  if (!p || p.length > 180 || p.includes('\n')) return null;

  // 1. Pure arithmetic expression
  if (/^[\d\s+\-*/%^().×÷,]+=?$/.test(p) && /[+\-*/%^×÷]/.test(p)) {
    const evalCheck = evaluateSafeMath(p);
    if (evalCheck.ok) return { type: 'calc', expr: p };
  }
  const calcPrefix = p.match(/^(?:计算|算一下|求|calc(?:ulate)?)\s*[:：]?\s*(.+)$/i);
  if (calcPrefix) {
    const evalCheck = evaluateSafeMath(calcPrefix[1]);
    if (evalCheck.ok) return { type: 'calc', expr: calcPrefix[1] };
  }

  // 2. Pure weather query
  const wxZh = p.match(/^(?:今天|现在|查询)?\s*([\u4e00-\u9fffA-Za-z\s]{1,24}?)\s*(?:的)?(?:今天|现在|实时)?天气(?:怎么样|如何)?[？?]?$/);
  if (wxZh && wxZh[1].trim() && !/^(怎么|什么|为什么)/.test(wxZh[1].trim())) {
    return { type: 'weather', city: wxZh[1].trim() };
  }
  const wxEn = p.match(/^(?:weather(?:\s+in)?|forecast(?:\s+for)?)\s+([A-Za-z\s]{2,32})[?]?$/i);
  if (wxEn) return { type: 'weather', city: wxEn[1].trim() };

  // 3. Pure world clock query
  const timeZh = p.match(/^(?:现在|当前)?\s*([\u4e00-\u9fffA-Za-z\s]{1,20}?)\s*(?:现在|当前)?(?:几点|什么时间|时间)[？?]?$/);
  if (timeZh && timeZh[1].trim()) {
    return { type: 'time', city: timeZh[1].trim() };
  }
  const timeEn = p.match(/^(?:what\s+time\s+is\s+it\s+in|time\s+in)\s+([A-Za-z\s]{2,28})[?]?$/i);
  if (timeEn) return { type: 'time', city: timeEn[1].trim() };

  // 4. Explicit short translation intent
  const trZh = p.match(/^(?:把[“"「]?)?(.+?)(?:[”"」]?)\s*翻译成\s*(阿拉伯语|阿语|黎凡特阿语|约旦阿语|英语|英文|日语|法语|西语|西班牙语|俄语|中文)\s*$/);
  if (trZh) {
    const langMap: Record<string, { targetLang: string; dialectProfile: string }> = {
      阿拉伯语: { targetLang: 'Modern Standard Arabic', dialectProfile: 'ar-msa' },
      阿语: { targetLang: 'Levantine Jordanian Arabic', dialectProfile: 'ar-levant' },
      黎凡特阿语: { targetLang: 'Levantine Jordanian Arabic', dialectProfile: 'ar-levant' },
      约旦阿语: { targetLang: 'Levantine Jordanian Arabic', dialectProfile: 'ar-levant' },
      英语: { targetLang: 'English', dialectProfile: 'en-us' },
      英文: { targetLang: 'English', dialectProfile: 'en-us' },
      日语: { targetLang: 'Polite Japanese', dialectProfile: 'ja-polite' },
      法语: { targetLang: 'French', dialectProfile: 'fr' },
      西语: { targetLang: 'Spanish', dialectProfile: 'es' },
      西班牙语: { targetLang: 'Spanish', dialectProfile: 'es' },
      俄语: { targetLang: 'Russian', dialectProfile: 'ru' },
      中文: { targetLang: 'Chinese', dialectProfile: 'zh-cn' },
    };
    const tgt = langMap[trZh[2]];
    if (tgt) return { type: 'tr', ...tgt, text: trZh[1].trim() };
  }
  const trZhLead = p.match(/^翻译成(阿拉伯语|阿语|英语|英文|日语|中文)\s*[:：]\s*(.+)$/);
  if (trZhLead) {
    const tgt =
      trZhLead[1].includes('阿')
        ? { targetLang: 'Levantine Jordanian Arabic', dialectProfile: 'ar-levant' }
        : trZhLead[1].includes('英')
          ? { targetLang: 'English', dialectProfile: 'en-us' }
          : trZhLead[1].includes('日')
            ? { targetLang: 'Polite Japanese', dialectProfile: 'ja-polite' }
            : { targetLang: 'Chinese', dialectProfile: 'zh-cn' };
    return { type: 'tr', ...tgt, text: trZhLead[2].trim() };
  }
  const trEn = p.match(/^translate\s+(?:to\s+(arabic|chinese|english|japanese|french|spanish|russian)\s*[:\-]?\s*)(.+)$/i);
  if (trEn) {
    const targetLower = trEn[1].toLowerCase();
    const profileMap: Record<string, { targetLang: string; dialectProfile: string }> = {
      arabic: { targetLang: 'Levantine Jordanian Arabic', dialectProfile: 'ar-levant' },
      chinese: { targetLang: 'Chinese', dialectProfile: 'zh-cn' },
      english: { targetLang: 'English', dialectProfile: 'en-us' },
      japanese: { targetLang: 'Polite Japanese', dialectProfile: 'ja-polite' },
      french: { targetLang: 'French', dialectProfile: 'fr' },
      spanish: { targetLang: 'Spanish', dialectProfile: 'es' },
      russian: { targetLang: 'Russian', dialectProfile: 'ru' },
    };
    return { type: 'tr', ...profileMap[targetLower], text: trEn[2].trim() };
  }

  return null;
}

// ---------- Main Entrypoint Called Invisibly by hubOrchestrator ----------

export async function tryRunHeadlessTerminal(params: {
  prompt: string;
  store: SearchableStore;
  isZh: boolean;
  hasAttachments: boolean;
}): Promise<HeadlessTerminalResult | null> {
  const started = Date.now();
  const prompt = params.prompt.trim();

  // Lane 0: Explicit Slash Command Terminal (supports safe pipe chaining up to 3 stages)
  if (prompt.startsWith('/') && /^\/[a-zA-Z0-9_?]+(\s|$)/.test(prompt)) {
    const stages = prompt
      .split(/\s*\|\s*(?=\/)/)
      .slice(0, 3);
    let pipeOutput = '';
    let lastSources: HubSourceItem[] | undefined;
    let lastCommand = 'help';
    let lastMarkdown = '';

    for (const seg of stages) {
      const stageRes = await Promise.race([
        executeSingleSlashCommand(seg, params.store, params.isZh, pipeOutput),
        new Promise<{ command: string; markdown: string; sources?: HubSourceItem[] }>((resolve) =>
          setTimeout(
            () => resolve({ command: 'timeout', markdown: params.isZh ? '指令执行超时，请稍后重试。' : 'Command timed out.' }),
            6500
          )
        ),
      ]);
      lastCommand = stageRes.command;
      lastMarkdown = stageRes.markdown;
      lastSources = stageRes.sources;
      // Strip markdown code fences / bold wrappers when piping plain text
      pipeOutput = stageRes.markdown
        .replace(/```[a-z]*\n?([\s\S]*?)```/g, '$1')
        .replace(/\*\*/g, '')
        .trim();
    }

    return {
      handled: true,
      lane: 'terminal',
      command: lastCommand,
      markdown: lastMarkdown,
      sources: lastSources,
      followups: params.isZh
        ? ['发送 `/help` 查看全部快捷指令', '发送 `/status` 查看引擎运行摘要']
        : ['Send `/help` to list all commands', 'Send `/status` for engine summary'],
      latencyMs: Math.max(1, Date.now() - started),
    };
  }

  // Lane 2: High-confidence natural-language deterministic fast-path (skip if user attached files/media)
  if (params.hasAttachments) return null;

  const fast = detectNaturalFastIntent(prompt);
  if (!fast) return null;

  if (fast.type === 'calc') {
    const res = evaluateSafeMath(fast.expr);
    if (!res.ok) return null;
    return {
      handled: true,
      lane: 'fast-tool',
      command: 'calc',
      markdown: `\`${fast.expr.trim()}\` = **${res.formatted}**`,
      latencyMs: Math.max(1, Date.now() - started),
    };
  }

  if (fast.type === 'time') {
    return {
      handled: true,
      lane: 'fast-tool',
      command: 'time',
      markdown: formatTimeMarkdown(fast.city, params.isZh),
      latencyMs: Math.max(1, Date.now() - started),
    };
  }

  if (fast.type === 'weather') {
    try {
      const md = await fetchLiveWeatherMarkdown(fast.city, params.isZh);
      return {
        handled: true,
        lane: 'fast-tool',
        command: 'weather',
        markdown: md,
        latencyMs: Math.max(1, Date.now() - started),
      };
    } catch {
      return null; // Fall back gracefully to regular pipeline
    }
  }

  if (fast.type === 'tr') {
    const md = await runTranslateMarkdown(fast, params.isZh);
    return {
      handled: true,
      lane: 'fast-tool',
      command: 'tr',
      markdown: md,
      latencyMs: Math.max(1, Date.now() - started),
    };
  }

  return null;
}
