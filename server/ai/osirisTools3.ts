/**
 * ONE AI 中心 · 公开数据工具（第三批 22 个，2026-12-03 Boss 说「都要」）
 *
 * 真数据组（沙箱 2026-12-03 逐个真实请求验活，见 report-batch2-2026-12-03.md）：
 * - quran_lookup：AlQuran Cloud 免钥匙（原文 quran-uthmani + 中文译本 zh.majian + 诵读音频 + 搜索）；
 * - fx_convert：The Rates API（欧洲央行参考汇率，含 JOD/CNY，免钥匙）；
 * - gold_price：xaus.com /api/v1/spot（免钥匙，可直接出第纳尔/克）；
 * - air_quality：Open-Meteo Air Quality（免钥匙；欧洲外是 CAMS 模型估算，非监测站实测，已注明）；
 * - sun_times：Open-Meteo daily sunrise/sunset（免钥匙）；
 * - world_clock / unit_convert：本地计算，无外部接口；
 * - arabic_conjugation：本地 Form I 变位引擎（无现成 JS 库；只做健全三字母动词，带符号，
 *   常用动词内置现在时元音表；弱动词/罕见型如实标注覆盖范围，不冒充全覆盖）；
 * - etymology_lookup：Wiktionary 词条词源段（免钥匙）；
 * - recipe_lookup：TheMealDB 公开测试钥匙「1」（正式对外官方要求支持者钥匙，报告已注明）；
 * - space_weather：NOAA SWPC Kp 指数（免钥匙）；
 * - crypto_price：Coinbase 公开现货价（免钥匙，只查价）+ Kraken 兜底；
 * - vuln_intel：CISA KEV 目录（免钥匙）+ NVD CVE 查询（无钥匙限流内）；
 * - sanctions_lookup：OFAC SDN 官方名单 CSV 下载本地比对（免钥匙；只说「名单里有/没有同名」，
 *   同名不等于本人，绝不下定性结论）；
 * - fire_hotspots：NASA FIRMS（需免费 MAP_KEY，Boss 后台「火灾热点」表单填；无钥匙如实说未配置）。
 *
 * 入口组（小框开官方页，只查不订、不编价）：cinema_listings（elCinema 安曼页）、
 * hotel_search（Booking 官方搜索页）、jordan_fuel_price（约旦政府每月公布价 + 公布报道入口，
 * 值带月份与来源）、stock_quote（Google Finance 行情页）。
 *
 * 地图组：route_planner（OSRM 免费路线 + 小框画线）、satellite_view（Esri World Imagery
 * 免费卫星瓦片，署名保留）、map_explorer（OSM 地理编码 + Overpass 附近点位，小框可拖可缩放）。
 *
 * 铁律与前两批一致：只能转述工具真返回的数据；查不到/源挂了如实报错，绝不编造。
 * 开关：每工具一个（oneAiSwitches 登记，默认开；env=0 回滚）。付费调用 0。
 */
import { geocodePlace } from './osirisTools2.ts';
import { store } from '../store.ts';

const FETCH_TIMEOUT_MS = 12_000;
const LONG_TIMEOUT_MS = 45_000;

interface CacheEntry<T> {
  at: number;
  value: T;
}
const cache = new Map<string, CacheEntry<unknown>>();

function cacheGet<T>(key: string, ttlMs: number): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > ttlMs) {
    cache.delete(key);
    return null;
  }
  return hit.value as T;
}

function cacheSet(key: string, value: unknown): void {
  if (cache.size > 300) cache.clear();
  cache.set(key, { at: Date.now(), value });
}

async function fetchJson(url: string, timeoutMs = FETCH_TIMEOUT_MS, init?: RequestInit): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'ONE-AI-Center/1.0 (public data lookup)',
        Accept: 'application/json',
        ...(init?.headers || {}),
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchText(url: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'ONE-AI-Center/1.0 (public data lookup)' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function fail(what: string, err: unknown): Record<string, unknown> {
  return { ok: false, error: `${what}数据源这次没拿到数据（${errText(err)}）。如实告诉用户没查到，不要编造。` };
}

// ---------------------------------------------------------------------------
// 1. 古兰经经文查询（AlQuran Cloud 免钥匙）
// ---------------------------------------------------------------------------

const QURAN_ALIASES: Record<string, string> = {
  宝座经文: '2:255',
  宝座: '2:255',
  阿亚图勒库尔西: '2:255',
  开端章: '1',
  法谛海: '1',
  雅辛: '36',
  雅辛章: '36',
  山洞章: '18',
  国权章: '67',
  忠诚章: '112',
  曙光章: '113',
  世人章: '114',
};

interface QuranAyah {
  number?: number;
  text?: string;
  numberInSurah?: number;
  surah?: { number?: number; name?: string; englishName?: string; englishNameTranslation?: string };
}

function quranAudioUrl(globalNumber: number): string {
  return `https://cdn.islamic.network/quran/audio/128/ar.alafasy/${globalNumber}.mp3`;
}

export async function quranLookupTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const rawRef = String(args.ref || args.query || args.verse || '').trim();
  const keyword = String(args.keyword || '').trim();
  try {
    // 关键词搜索（英文译本内搜）
    if (keyword && !rawRef) {
      const res = (await fetchJson(
        `https://api.alquran.cloud/v1/search/${encodeURIComponent(keyword)}/all/en.sahih`,
        LONG_TIMEOUT_MS,
      )) as { data?: { count?: number; matches?: Array<{ text?: string; numberInSurah?: number; surah?: { number?: number; englishName?: string } }> } };
      const matches = (res.data?.matches || []).slice(0, 8).map((m) => ({
        ref: `${m.surah?.number || '?'}:${m.numberInSurah || '?'}`,
        surah: m.surah?.englishName || '',
        textEn: String(m.text || '').slice(0, 300),
      }));
      if (!matches.length) return { ok: false, error: `在英文译本里没搜到「${keyword}」。如实告诉用户没搜到，可以换个词或直接给章节号（如 2:255）。不要编造经文。` };
      return {
        ok: true,
        source: 'AlQuran Cloud（免钥匙，英文 Sahih 译本内搜索）',
        keyword,
        totalCount: res.data?.count,
        matches,
        osirisCard: {
          kind: 'list',
          title: `经文搜索「${keyword}」`,
          rows: matches.map((m) => ({ main: `${m.ref} ${m.surah}`, sub: m.textEn.slice(0, 90) })),
          sourceNote: 'AlQuran Cloud · 英文译本搜索结果，点章节号可查原文',
        },
        note: '只能转述这些搜索结果。用户想看某节原文时，用 ref 参数（如 2:255）再查一次拿阿拉伯原文+中文译文。不要编造经文。',
      };
    }
    let ref = QURAN_ALIASES[rawRef] || rawRef;
    const m = ref.match(/(\d{1,3})\s*[:：]\s*(\d{1,3})/);
    const surahOnly = ref.match(/第?\s*(\d{1,3})\s*章/);
    if (m) ref = `${m[1]}:${m[2]}`;
    else if (surahOnly) ref = surahOnly[1];
    else if (!/^\d{1,3}$/.test(ref)) {
      return { ok: false, error: '没认出要查哪节经文。请让用户给章节号（如 2:255、第 36 章）或经文名（宝座经文）。不要编造经文。' };
    }
    const isAyah = ref.includes(':');
    const editions = 'quran-uthmani,zh.majian,en.sahih';
    const url = isAyah
      ? `https://api.alquran.cloud/v1/ayah/${ref}/editions/${editions}`
      : `https://api.alquran.cloud/v1/surah/${ref}/editions/${editions}`;
    const res = (await fetchJson(url, LONG_TIMEOUT_MS)) as {
      data?: Array<{ edition?: { identifier?: string }; text?: string; number?: number; ayahs?: QuranAyah[]; name?: string; englishName?: string; englishNameTranslation?: string; numberOfAyahs?: number }>;
    };
    const list = Array.isArray(res.data) ? res.data : [];
    const ar = list.find((e) => e.edition?.identifier === 'quran-uthmani');
    const zh = list.find((e) => e.edition?.identifier === 'zh.majian');
    const en = list.find((e) => e.edition?.identifier === 'en.sahih');
    if (!ar) return { ok: false, error: '经文数据源这次没返回原文。如实告诉用户没查到，不要编造经文。' };
    if (isAyah) {
      const globalNumber = Number(ar.number || 0);
      const surahName = (ar as QuranAyah).surah?.englishName || '';
      return {
        ok: true,
        source: 'AlQuran Cloud（免钥匙）',
        ref,
        surah: surahName,
        arabic: String(ar.text || ''),
        chinese: String(zh?.text || ''),
        english: String(en?.text || ''),
        audioUrl: globalNumber ? quranAudioUrl(globalNumber) : undefined,
        osirisCard: {
          kind: 'text',
          title: `古兰经 ${ref}${surahName ? ` · ${surahName}` : ''}`,
          paragraphs: [String(ar.text || ''), String(zh?.text || '')].filter(Boolean),
          audioUrl: globalNumber ? quranAudioUrl(globalNumber) : undefined,
          sourceNote: 'AlQuran Cloud · 原文 Uthmani · 中文马坚译本 · 诵读 Alafasy',
        },
        note: '原文和译文只能原样转述，不要改写经文。诵读音频在小框里可点开听。',
      };
    }
    const ayahs = (ar.ayahs || []).slice(0, 12);
    const zhAyahs = zh?.ayahs || [];
    return {
      ok: true,
      source: 'AlQuran Cloud（免钥匙）',
      surahNumber: Number(ref),
      surahName: ar.englishName || '',
      surahNameAr: ar.name || '',
      totalAyahs: ar.numberOfAyahs,
      firstAyahs: ayahs.map((a, i) => ({
        n: a.numberInSurah,
        arabic: String(a.text || ''),
        chinese: String(zhAyahs[i]?.text || ''),
      })),
      osirisCard: {
        kind: 'text',
        title: `古兰经第 ${ref} 章 ${ar.englishName || ''}`,
        paragraphs: ayahs.slice(0, 6).map((a, i) => `${a.numberInSurah}. ${String(a.text || '')}${zhAyahs[i]?.text ? `\n${String(zhAyahs[i].text)}` : ''}`),
        sourceNote: `AlQuran Cloud · 全章 ${ar.numberOfAyahs || '?'} 节，小框先出前几节`,
      },
      note: '只能转述返回的经文。整章很长时先给前几节，用户点名哪节再用 ref 查单节。不要编造经文。',
    };
  } catch (err) {
    return fail('古兰经经文', err);
  }
}

// ---------------------------------------------------------------------------
// 2. 汇率换算（The Rates API，央行参考汇率）
// ---------------------------------------------------------------------------

const CURRENCY_NAMES: Record<string, string> = {
  USD: '美元', JOD: '约旦第纳尔', CNY: '人民币', EUR: '欧元', GBP: '英镑', SAR: '沙特里亚尔',
  AED: '阿联酋迪拉姆', TRY: '土耳其里拉', EGP: '埃及镑', KWD: '科威特第纳尔', QAR: '卡塔尔里亚尔',
  JPY: '日元', HKD: '港币', AUD: '澳元', CAD: '加元', CHF: '瑞士法郎', INR: '印度卢比', PKR: '巴基斯坦卢比',
};

function normCurrency(raw: unknown, fallback: string): string {
  const s = String(raw || '').trim().toUpperCase();
  const zhMap: Record<string, string> = {
    美元: 'USD', 美金: 'USD', 第纳尔: 'JOD', 约旦第纳尔: 'JOD', 人民币: 'CNY', 欧元: 'EUR', 英镑: 'GBP',
    里亚尔: 'SAR', 沙特里亚尔: 'SAR', 迪拉姆: 'AED', 里拉: 'TRY', 埃及镑: 'EGP', 日元: 'JPY', 港币: 'HKD',
  };
  if (zhMap[String(raw || '').trim()]) return zhMap[String(raw || '').trim()];
  return /^[A-Z]{3}$/.test(s) ? s : fallback;
}

async function fetchRates(base: string): Promise<Record<string, number> | null> {
  const key = `fx:${base}`;
  const cached = cacheGet<Record<string, number>>(key, 30 * 60_000);
  if (cached) return cached;
  const res = (await fetchJson(`https://theratesapi.com/api/latest?base=${base}`, LONG_TIMEOUT_MS)) as { rates?: Record<string, number> };
  const rates = res.rates && typeof res.rates === 'object' ? res.rates : null;
  if (rates) cacheSet(key, rates);
  return rates;
}

export async function fxConvertTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const amount = Number(args.amount || 1) || 1;
  const from = normCurrency(args.from || args.base, 'USD');
  const to = normCurrency(args.to || args.target, 'JOD');
  try {
    const rates = await fetchRates(from);
    const rate = rates?.[to];
    if (!rate) return { ok: false, error: `汇率源里没有 ${from}→${to}。如实告诉用户没查到，不要编造汇率。` };
    const converted = amount * rate;
    return {
      ok: true,
      source: 'The Rates API（欧洲央行等参考汇率，免钥匙）',
      from, to, amount,
      rate,
      converted: Math.round(converted * 10000) / 10000,
      osirisCard: {
        kind: 'list',
        title: '汇率换算',
        rows: [
          { main: `${amount} ${CURRENCY_NAMES[from] || from} = ${Math.round(converted * 100) / 100} ${CURRENCY_NAMES[to] || to}`, sub: `1 ${from} = ${rate} ${to}` },
        ],
        sourceNote: '央行参考汇率 · 兑换店实际价略有差别',
      },
      note: '这是央行参考汇率，兑换店/银行实际价略有差别，回答要注明。只能转述这个数，不要编造。',
    };
  } catch (err) {
    return fail('汇率', err);
  }
}

// ---------------------------------------------------------------------------
// 3. 金价（xaus.com 免钥匙现货价）
// ---------------------------------------------------------------------------

export async function goldPriceTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const currency = normCurrency(args.currency, 'JOD');
  try {
    const key = `gold:${currency}`;
    let data = cacheGet<Record<string, unknown>>(key, 5 * 60_000);
    if (!data) {
      const res = (await fetchJson(`https://xaus.com/api/v1/spot?currency=${currency}&unit=gram`, LONG_TIMEOUT_MS)) as {
        xau?: { price?: number; currency?: string; unit?: string };
        spot_usd_oz?: number; per_gram_usd?: number; silver_usd_oz?: number; updated_at?: string;
      };
      if (!res.spot_usd_oz) return { ok: false, error: '金价数据源这次没返回价格。如实告诉用户没查到，不要编造金价。' };
      data = {
        spotUsdOz: res.spot_usd_oz,
        perGramUsd: res.per_gram_usd,
        perGramInCurrency: res.xau?.price,
        currency: res.xau?.currency || currency,
        silverUsdOz: res.silver_usd_oz,
        updatedAt: res.updated_at,
      };
      cacheSet(key, data);
    }
    const perGram = Number(data.perGramInCurrency || 0);
    const karat = (k: number) => (perGram ? Math.round(perGram * (k / 24) * 100) / 100 : undefined);
    return {
      ok: true,
      source: 'xaus.com 现货金价（免钥匙）',
      ...data,
      karatPrices: perGram ? { '24K': karat(24), '21K': karat(21), '18K': karat(18) } : undefined,
      osirisCard: {
        kind: 'list',
        title: '今日金价',
        rows: [
          { main: `24K 纯金 ${karat(24)} ${data.currency}/克`, sub: `现货 ${data.spotUsdOz} 美元/盎司` },
          ...(perGram ? [{ main: `21K ${karat(21)} ${data.currency}/克`, sub: `18K ${karat(18)} ${data.currency}/克` }] : []),
        ],
        sourceNote: 'xaus.com 现货价 · 不含加工费，金店售价会更高',
      },
      note: '这是国际现货价换算的克价，不含加工费；金店实际售价更高，回答要注明。21K/18K 是按纯度比例算的。只能转述这些数，不要编造。',
    };
  } catch (err) {
    return fail('金价', err);
  }
}

// ---------------------------------------------------------------------------
// 4. 空气质量（Open-Meteo CAMS 模型估算）
// ---------------------------------------------------------------------------

function aqiLevel(usAqi: number): string {
  if (usAqi <= 50) return '优';
  if (usAqi <= 100) return '良';
  if (usAqi <= 150) return '轻度污染（敏感人群注意）';
  if (usAqi <= 200) return '中度污染';
  if (usAqi <= 300) return '重度污染';
  return '严重污染';
}

export async function airQualityTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const placeRaw = String(args.place || args.city || '安曼').trim() || '安曼';
  try {
    const place = await geocodePlace(placeRaw);
    if (!place) return { ok: false, error: `没找到「${placeRaw}」的坐标，换个地名试试。不要编造空气数据。` };
    const key = `aqi:${place.lat.toFixed(2)},${place.lon.toFixed(2)}`;
    let cur = cacheGet<Record<string, number>>(key, 30 * 60_000);
    if (!cur) {
      const res = (await fetchJson(
        `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${place.lat}&longitude=${place.lon}&current=pm2_5,pm10,us_aqi,european_aqi&timezone=auto`,
        LONG_TIMEOUT_MS,
      )) as { current?: Record<string, number> };
      if (!res.current) return { ok: false, error: '空气质量数据源这次没返回数据。如实告诉用户没查到，不要编造。' };
      cur = res.current;
      cacheSet(key, cur);
    }
    const usAqi = Number(cur.us_aqi || 0);
    return {
      ok: true,
      source: 'Open-Meteo 空气质量（欧盟 CAMS 模型，免钥匙）',
      place: place.displayName,
      pm25: cur.pm2_5,
      pm10: cur.pm10,
      usAqi,
      euAqi: cur.european_aqi,
      level: aqiLevel(usAqi),
      osirisCard: {
        kind: 'list',
        title: `${placeRaw} 空气质量`,
        rows: [
          { main: `AQI ${usAqi} · ${aqiLevel(usAqi)}`, sub: `PM2.5 ${cur.pm2_5} · PM10 ${cur.pm10} μg/m³` },
        ],
        sourceNote: 'Open-Meteo CAMS 模型估算值，非监测站实测',
      },
      note: '这是模型估算值（45 公里网格），不是当地监测站实测，回答要注明「估算」。只能转述这些数，不要编造。',
    };
  } catch (err) {
    return fail('空气质量', err);
  }
}

// ---------------------------------------------------------------------------
// 5. 日出日落（Open-Meteo）
// ---------------------------------------------------------------------------

export async function sunTimesTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const placeRaw = String(args.place || args.city || '安曼').trim() || '安曼';
  try {
    const place = await geocodePlace(placeRaw);
    if (!place) return { ok: false, error: `没找到「${placeRaw}」的坐标，换个地名试试。不要编造日出日落时间。` };
    const key = `sun:${place.lat.toFixed(2)},${place.lon.toFixed(2)}:${new Date().toISOString().slice(0, 10)}`;
    let daily = cacheGet<{ sunrise?: string[]; sunset?: string[] }>(key, 6 * 3600_000);
    if (!daily) {
      const res = (await fetchJson(
        `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&daily=sunrise,sunset&forecast_days=2&timezone=auto`,
        LONG_TIMEOUT_MS,
      )) as { daily?: { sunrise?: string[]; sunset?: string[] } };
      if (!res.daily?.sunrise?.length) return { ok: false, error: '日出日落数据源这次没返回数据。如实告诉用户没查到，不要编造。' };
      daily = res.daily;
      cacheSet(key, daily);
    }
    const fmt = (s?: string) => (s ? s.slice(11, 16) : '');
    const dayLen = (() => {
      try {
        const a = new Date(daily.sunrise![0]).getTime();
        const b = new Date(daily.sunset![0]).getTime();
        const mins = Math.round((b - a) / 60000);
        return `${Math.floor(mins / 60)} 小时 ${mins % 60} 分钟`;
      } catch { return undefined; }
    })();
    return {
      ok: true,
      source: 'Open-Meteo（免钥匙，与站内天气同源）',
      place: place.displayName,
      today: { sunrise: fmt(daily.sunrise?.[0]), sunset: fmt(daily.sunset?.[0]) },
      tomorrow: { sunrise: fmt(daily.sunrise?.[1]), sunset: fmt(daily.sunset?.[1]) },
      dayLength: dayLen,
      osirisCard: {
        kind: 'list',
        title: `${placeRaw} 日出日落`,
        rows: [
          { main: `今天日出 ${fmt(daily.sunrise?.[0])}`, sub: `日落 ${fmt(daily.sunset?.[0])}` },
          ...(daily.sunrise?.[1] ? [{ main: `明天日出 ${fmt(daily.sunrise[1])}`, sub: `日落 ${fmt(daily.sunset?.[1])}` }] : []),
        ],
        sourceNote: 'Open-Meteo · 当地时间',
      },
      note: '时间是该地当地时间。只能转述这些时间，不要编造。',
    };
  } catch (err) {
    return fail('日出日落', err);
  }
}

// ---------------------------------------------------------------------------
// 6. 世界时钟 / 时区换算（本地计算）
// ---------------------------------------------------------------------------

const CITY_TZ: Record<string, string> = {
  安曼: 'Asia/Amman', 约旦: 'Asia/Amman', 北京: 'Asia/Shanghai', 上海: 'Asia/Shanghai', 广州: 'Asia/Shanghai',
  深圳: 'Asia/Shanghai', 兰州: 'Asia/Shanghai', 西宁: 'Asia/Shanghai', 化隆: 'Asia/Shanghai', 香港: 'Asia/Hong_Kong',
  台北: 'Asia/Taipei', 麦加: 'Asia/Riyadh', 麦地那: 'Asia/Riyadh', 利雅得: 'Asia/Riyadh', 迪拜: 'Asia/Dubai',
  多哈: 'Asia/Qatar', 科威特: 'Asia/Kuwait', 开罗: 'Africa/Cairo', 伊斯坦布尔: 'Europe/Istanbul',
  耶路撒冷: 'Asia/Jerusalem', 贝鲁特: 'Asia/Beirut', 大马士革: 'Asia/Damascus', 巴格达: 'Asia/Baghdad',
  伦敦: 'Europe/London', 巴黎: 'Europe/Paris', 柏林: 'Europe/Berlin', 纽约: 'America/New_York',
  洛杉矶: 'America/Los_Angeles', 旧金山: 'America/Los_Angeles', 多伦多: 'America/Toronto',
  东京: 'Asia/Tokyo', 首尔: 'Asia/Seoul', 吉隆坡: 'Asia/Kuala_Lumpur', 雅加达: 'Asia/Jakarta',
  新加坡: 'Asia/Singapore', 悉尼: 'Australia/Sydney', 莫斯科: 'Europe/Moscow', 德黑兰: 'Asia/Tehran',
  卡拉奇: 'Asia/Karachi', 达卡: 'Asia/Dhaka', 新德里: 'Asia/Kolkata',
};

function resolveTz(raw: string): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (CITY_TZ[s]) return CITY_TZ[s];
  if (/^[A-Za-z_]+\/[A-Za-z_]+$/.test(s)) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: s }); return s; } catch { return null; }
  }
  return null;
}

function timeInTz(tz: string, at = new Date()): { time: string; date: string; weekday: string } {
  const fmt = new Intl.DateTimeFormat('zh-CN', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false });
  const dfmt = new Intl.DateTimeFormat('zh-CN', { timeZone: tz, month: 'numeric', day: 'numeric', weekday: 'short' });
  return { time: fmt.format(at), date: dfmt.format(at), weekday: '' };
}

function tzOffsetHours(tz: string, at = new Date()): number {
  const utc = new Date(at.toLocaleString('en-US', { timeZone: 'UTC' })).getTime();
  const local = new Date(at.toLocaleString('en-US', { timeZone: tz })).getTime();
  return Math.round(((local - utc) / 3600_000) * 10) / 10;
}

export async function worldClockTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const placeRaw = String(args.place || args.city || '').trim();
  const fromRaw = String(args.from || '').trim();
  const atRaw = String(args.at || args.time || '').trim();
  const tz = resolveTz(placeRaw);
  if (!tz) return { ok: false, error: `没认出「${placeRaw || '(空)'}」的时区。常用城市直接说中文名（北京/麦加/伦敦…）。不要编造时间。` };
  const now = new Date();
  const there = timeInTz(tz, now);
  const homeTz = 'Asia/Amman';
  const diff = tzOffsetHours(tz, now) - tzOffsetHours(homeTz, now);
  let convert: Record<string, unknown> | undefined;
  const fromTz = fromRaw ? resolveTz(fromRaw) : null;
  const hm = atRaw.match(/(\d{1,2})[:：](\d{2})/);
  if (fromTz && hm) {
    // 把 fromTz 当地今天的 HH:MM 换算到目标时区（近似：按当前偏移差算）
    const fromOff = tzOffsetHours(fromTz, now);
    const toOff = tzOffsetHours(tz, now);
    let mins = Number(hm[1]) * 60 + Number(hm[2]) + Math.round((toOff - fromOff) * 60);
    let dayNote = '同一天';
    if (mins >= 1440) { mins -= 1440; dayNote = '次日'; }
    if (mins < 0) { mins += 1440; dayNote = '前一天'; }
    convert = {
      from: `${fromRaw} ${hm[1]}:${hm[2]}`,
      to: `${placeRaw} ${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`,
      dayNote,
    };
  }
  return {
    ok: true,
    source: '本地时区计算（Intl 时区库）',
    place: placeRaw,
    timezone: tz,
    nowThere: `${there.date} ${there.time}`,
    diffFromAmman: diff === 0 ? '与安曼同时间' : diff > 0 ? `比安曼快 ${diff} 小时` : `比安曼慢 ${Math.abs(diff)} 小时`,
    convert,
    osirisCard: {
      kind: 'list',
      title: `${placeRaw} 现在几点`,
      rows: [
        { main: `${there.time}`, sub: `${there.date} · ${diff === 0 ? '与安曼同时间' : diff > 0 ? `比安曼快 ${diff} 小时` : `比安曼慢 ${Math.abs(diff)} 小时`}` },
        ...(convert ? [{ main: `${convert.from} → ${convert.to}`, sub: String(convert.dayNote) }] : []),
      ],
      sourceNote: '本地时区计算',
    },
    note: '只能转述这些时间。时区换算按当前夏令时偏移算，跨夏令时切换日可能差 1 小时。',
  };
}

// ---------------------------------------------------------------------------
// 7. 单位换算（本地计算）
// ---------------------------------------------------------------------------

const UNIT_GROUPS: Record<string, Record<string, number>> = {
  length: { 米: 1, m: 1, 公里: 1000, 千米: 1000, km: 1000, 厘米: 0.01, cm: 0.01, 毫米: 0.001, mm: 0.001, 英里: 1609.344, mile: 1609.344, 英尺: 0.3048, foot: 0.3048, feet: 0.3048, 英寸: 0.0254, inch: 0.0254, 码: 0.9144, yard: 0.9144 },
  weight: { 千克: 1, 公斤: 1, kg: 1, 克: 0.001, g: 0.001, 斤: 0.5, 吨: 1000, t: 1000, 磅: 0.453592, lb: 0.453592, 盎司: 0.0283495, oz: 0.0283495 },
  area: { 平方米: 1, 'm²': 1, 平方公里: 1e6, 'km²': 1e6, 亩: 666.6667, 公顷: 10000, 平方英尺: 0.092903, 英亩: 4046.86 },
  volume: { 升: 1, l: 1, 毫升: 0.001, ml: 0.001, 立方米: 1000, 加仑: 3.78541, gallon: 3.78541 },
};

export async function unitConvertTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const value = Number(args.value ?? args.amount);
  const from = String(args.from || '').trim();
  const to = String(args.to || '').trim();
  if (!Number.isFinite(value) || !from || !to) {
    return { ok: false, error: '换算要给数值和两个单位（如 100 华氏度 → 摄氏度、5 英里 → 公里）。不要编造。' };
  }
  // 温度单独算
  const tempFrom = /华氏|℉|°F|fahrenheit/i.test(from) ? 'F' : /摄氏|℃|°C|celsius/i.test(from) ? 'C' : /开尔文|K\b|kelvin/i.test(from) ? 'K' : '';
  const tempTo = /华氏|℉|°F|fahrenheit/i.test(to) ? 'F' : /摄氏|℃|°C|celsius/i.test(to) ? 'C' : /开尔文|K\b|kelvin/i.test(to) ? 'K' : '';
  if (tempFrom && tempTo) {
    const c = tempFrom === 'C' ? value : tempFrom === 'F' ? ((value - 32) * 5) / 9 : value - 273.15;
    const out = tempTo === 'C' ? c : tempTo === 'F' ? (c * 9) / 5 + 32 : c + 273.15;
    const rounded = Math.round(out * 100) / 100;
    return {
      ok: true, source: '本地计算', value, from, to, result: rounded,
      osirisCard: { kind: 'list', title: '单位换算', rows: [{ main: `${value} ${from} = ${rounded} ${to}` }], sourceNote: '本地计算' },
      note: '只能转述这个结果。',
    };
  }
  for (const group of Object.values(UNIT_GROUPS)) {
    const f = group[from] ?? group[from.toLowerCase()];
    const t = group[to] ?? group[to.toLowerCase()];
    if (f && t) {
      const out = (value * f) / t;
      const rounded = Math.round(out * 10000) / 10000;
      return {
        ok: true, source: '本地计算', value, from, to, result: rounded,
        osirisCard: { kind: 'list', title: '单位换算', rows: [{ main: `${value} ${from} = ${rounded} ${to}` }], sourceNote: '本地计算' },
        note: '只能转述这个结果。',
      };
    }
  }
  return { ok: false, error: `没认出单位「${from}」或「${to}」（支持长度/重量/面积/体积/温度常用单位）。不要编造换算结果。` };
}

// ---------------------------------------------------------------------------
// 8. 阿拉伯语动词变位表（本地 Form I 健全动词引擎，全表带符号）
// ---------------------------------------------------------------------------

const FATHA = 'َ';
const DAMMA = 'ُ';
const KASRA = 'ِ';
const SUKUN = 'ْ';
const TANWIN_DAMM = 'ٌ';
const VOWEL: Record<string, string> = { a: FATHA, i: KASRA, u: DAMMA };

// 常用健全三字母动词：词根 -> [过去时第二字母元音, 现在时第二字母元音, 动名词(可选)]
const COMMON_VERBS: Record<string, [string, string, string?]> = {
  كتب: ['a', 'u', 'كِتَابَة'], جلس: ['a', 'i', 'جُلُوس'], ذهب: ['a', 'a', 'ذَهَاب'], خرج: ['a', 'u', 'خُرُوج'],
  دخل: ['a', 'u', 'دُخُول'], شرب: ['i', 'a', 'شُرْب'], سمع: ['i', 'a', 'سَمَاع'], عمل: ['i', 'a', 'عَمَل'],
  لعب: ['i', 'a', 'لَعِب'], فهم: ['i', 'a', 'فَهْم'], علم: ['i', 'a', 'عِلْم'], فتح: ['a', 'a', 'فَتْح'],
  ضرب: ['a', 'i', 'ضَرْب'], نصر: ['a', 'u', 'نَصْر'], قتل: ['a', 'u', 'قَتْل'], طبخ: ['a', 'u', 'طَبْخ'],
  غسل: ['a', 'i', 'غَسْل'], كسر: ['a', 'i', 'كَسْر'], حمل: ['a', 'i', 'حَمْل'], عرف: ['a', 'i', 'مَعْرِفَة'],
  صنع: ['a', 'a', 'صُنْع'], رفع: ['a', 'a', 'رَفْع'], درس: ['a', 'u', 'دِرَاسَة'], نجح: ['a', 'a', 'نَجَاح'],
  رسب: ['a', 'u', 'رُسُوب'], نزل: ['a', 'i', 'نُزُول'], صعد: ['a', 'a', 'صُعُود'], رجع: ['a', 'i', 'رُجُوع'],
  ترك: ['a', 'u', 'تَرْك'], نظر: ['a', 'u', 'نَظَر'], كبر: ['u', 'u', 'كِبَر'], صغر: ['u', 'u', 'صِغَر'],
  حسن: ['u', 'u', 'حُسْن'], قرب: ['u', 'u', 'قُرْب'], بعد: ['u', 'u', 'بُعْد'], لبس: ['i', 'a', 'لُبْس'],
  ركب: ['i', 'a', 'رُكُوب'], حفظ: ['i', 'a', 'حِفْظ'], شهد: ['i', 'a', 'شَهَادَة'], مرض: ['i', 'a', 'مَرَض'],
  فرح: ['i', 'a', 'فَرَح'], حزن: ['i', 'a', 'حُزْن'], تعب: ['i', 'a', 'تَعَب'], ضحك: ['i', 'a', 'ضَحِك'],
  سبح: ['a', 'a', 'سِبَاحَة'], منح: ['a', 'a', 'مَنْح'], منع: ['a', 'a', 'مَنْع'], دفع: ['a', 'a', 'دَفْع'],
  جمع: ['a', 'a', 'جَمْع'], قطع: ['a', 'a', 'قَطْع'], زرع: ['a', 'a', 'زَرْع'], حصد: ['a', 'u', 'حَصْد'],
  خبز: ['a', 'i', 'خَبْز'], طبع: ['a', 'a', 'طِبَاعَة'], نشر: ['a', 'u', 'نَشْر'], كشف: ['a', 'i', 'كَشْف'],
  بحث: ['a', 'a', 'بَحْث'], سحب: ['a', 'a', 'سَحْب'], جذب: ['a', 'i', 'جَذْب'], سكن: ['a', 'u', 'سُكُون'],
  عبر: ['a', 'u', 'عُبُور'], حضر: ['a', 'u', 'حُضُور'], ظهر: ['a', 'a', 'ظُهُور'], كتم: ['a', 'u', 'كَتْم'],
  صمت: ['a', 'u', 'صَمْت'], نطق: ['a', 'i', 'نُطْق'], سكت: ['a', 'u', 'سُكُوت'], همس: ['a', 'i', 'هَمْس'],
  لمس: ['a', 'i', 'لَمْس'], مسح: ['a', 'a', 'مَسْح'], ربح: ['i', 'a', 'رِبْح'], خسر: ['i', 'a', 'خَسَارَة'],
  سعد: ['i', 'a', 'سَعَادَة'], سقط: ['a', 'u', 'سُقُوط'], عجن: ['a', 'i', 'عَجْن'], كنز: ['a', 'i', 'كَنْز'],
};

const PERSONS = ['هُوَ', 'هِيَ', 'أَنْتَ', 'أَنْتِ', 'أَنَا', 'هُمَا', 'هُمَا', 'أَنْتُمَا', 'أَنْتُمَا', 'نَحْنُ', 'هُمْ', 'هُنَّ', 'أَنْتُمْ', 'أَنْتُنَّ'];
const PAST_SUFFIX = ['َ', 'َتْ', 'ْتَ', 'ْتِ', 'ْتُ', 'َا', 'َتَا', 'ْتُمَا', 'ْتُمَا', 'ْنَا', 'ُوا', 'ْنَ', 'ْتُمْ', 'ْتُنَّ'];
const PRESENT_PREFIX = ['ي', 'ت', 'ت', 'ت', 'أ', 'ي', 'ت', 'ت', 'ت', 'ن', 'ي', 'ي', 'ت', 'ت'];
const PRESENT_SUFFIX = ['ُ', 'ُ', 'ُ', 'ِينَ', 'ُ', 'َانِ', 'َانِ', 'َانِ', 'َانِ', 'ُ', 'ُونَ', 'ْنَ', 'ُونَ', 'ْنَ'];

function stripDiacritics(s: string): string {
  return s.replace(/[ً-ٰٟ]/g, '').trim();
}

export async function arabicConjugationTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const rawRoot = String(args.root || args.verb || args.word || '').trim();
  const root = stripDiacritics(rawRoot).replace(/\s+/g, '');
  const letters = [...root];
  if (letters.length !== 3) {
    return { ok: false, error: '变位表要给三字母词根（如 كتب、جلس、فتح）。不要编造变位。' };
  }
  const [c1, c2, c3] = letters;
  const weak = /[اويءأإآؤئ]/.test(root) || c2 === c3;
  if (weak) {
    return {
      ok: false,
      error: `「${root}」是弱动词或叠字母动词，本地变位引擎只覆盖健全三字母动词（Form I），这个词的变位规则不同。如实告诉用户这个限制，建议用查词看词根变位，不要编造变位表。`,
    };
  }
  const known = COMMON_VERBS[root];
  const pastV = VOWEL[String(args.pastVowel || known?.[0] || 'a')] || FATHA;
  const presV = VOWEL[String(args.presentVowel || known?.[1] || 'a')] || FATHA;
  const pastStem = `${c1}${pastV}${c2}${pastV}${c3}`;
  const past = PAST_SUFFIX.map((s) => pastStem + s);
  const presStem = `${c1}${SUKUN}${c2}${presV}${c3}`;
  const present = PRESENT_PREFIX.map((p, i) => `${p}${FATHA}${presStem}${PRESENT_SUFFIX[i]}`);
  const wasl = presV === DAMMA ? `اُ` : `اِ`;
  const imperative = [
    `${wasl}${presStem}${SUKUN}`,
    `${wasl}${presStem}${KASRA}ي`,
    `${wasl}${presStem}${FATHA}ا`,
    `${wasl}${presStem}${DAMMA}وا`,
    `${wasl}${presStem}${SUKUN}نَ`,
  ];
  const passivePastStem = `${c1}${DAMMA}${c2}${KASRA}${c3}`;
  const passivePast = PAST_SUFFIX.map((s) => passivePastStem + s);
  const passivePresStem = `${c1}${SUKUN}${c2}${FATHA}${c3}`;
  const passivePresent = PRESENT_PREFIX.map((p, i) => `${p}${DAMMA}${passivePresStem}${PRESENT_SUFFIX[i]}`);
  const activeParticiple = `${c1}${FATHA}ا${c2}${KASRA}${c3}${TANWIN_DAMM}`;
  const passiveParticiple = `مَ${c1}${SUKUN}${c2}${DAMMA}و${c3}${TANWIN_DAMM}`;
  const rows = PERSONS.map((p, i) => ({ main: `${p} ${past[i]}`, sub: present[i] }));
  return {
    ok: true,
    source: '本地 Form I 变位引擎（健全三字母动词，全表带符号）',
    root,
    pattern: known ? '常用动词表（元音已核）' : '默认 فَعَلَ 型（现在时元音默认 a，可指定 presentVowel=a/i/u）',
    past: PERSONS.map((p, i) => ({ person: p, form: past[i] })),
    present: PERSONS.map((p, i) => ({ person: p, form: present[i] })),
    imperative: { 'أنتَ': imperative[0], 'أنتِ': imperative[1], 'أنتما': imperative[2], 'أنتم': imperative[3], 'أنتنّ': imperative[4] },
    passive: { past3ms: passivePast[0], present3ms: passivePresent[0] },
    activeParticiple,
    passiveParticiple,
    masdar: known?.[2],
    osirisCard: {
      kind: 'list',
      title: `变位表 · ${root}`,
      rows: [
        ...rows,
        { main: `命令式 ${imperative[0]}`, sub: `主动分词 ${activeParticiple} · 被动分词 ${passiveParticiple}` },
        ...(known?.[2] ? [{ main: `动名词 ${known[2]}` }] : []),
      ],
      sourceNote: '本地变位引擎 · Form I 健全动词 · 全表带符号',
    },
    note: '只能转述这张表。覆盖范围：健全三字母 Form I 动词；弱动词/叠字母/派生型（Form II–X）不在此引擎内，不要硬套。',
  };
}

// ---------------------------------------------------------------------------
// 9. 词源查询（Wiktionary）
// ---------------------------------------------------------------------------

function cleanWikitext(s: string): string {
  return s
    .replace(/\[\[(?:File|Image):[^\]]*\]\]/gi, ' ')
    .replace(/\{\{(?:ety|inh|bor|der|m|mention|l|noncog|cog)\|([^}]*)\}\}/g, (_m, inner: string) => {
      // 取模板里最后一个像词的片段（如 ar:كِتَاب / كِتَاب），参数类片段丢弃
      const parts = inner.split('|').map((p) => p.trim()).filter((p) => p && !/^[a-z_]+=/.test(p) && !/^\d+$/.test(p));
      const last = parts[parts.length - 1] || '';
      return last.replace(/^[a-z]{2,3}:/, '');
    })
    .replace(/\{\{[^}]*\}\}/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/'{2,3}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function etymologyLookupTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const word = String(args.word || args.query || '').trim();
  if (!word) return { ok: false, error: '词源查询要给一个词（如 كتاب、book）。不要编造词源。' };
  try {
    const res = (await fetchJson(
      `https://en.wiktionary.org/w/api.php?action=parse&page=${encodeURIComponent(word)}&prop=wikitext&format=json`,
      LONG_TIMEOUT_MS,
    )) as { parse?: { wikitext?: { '*'?: string } }; error?: { code?: string } };
    const wiki = res.parse?.wikitext?.['*'] || '';
    if (!wiki) return { ok: false, error: `Wiktionary 里没有「${word}」这个词条。如实告诉用户没查到，不要编造词源。` };
    const sections: string[] = [];
    const re = /={2,4}\s*Etymology[^=]*={2,4}([\s\S]*?)(?=\n={2,4}[^=]|$)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(wiki)) && sections.length < 3) {
      const cleaned = cleanWikitext(m[1]);
      if (cleaned.length > 25) sections.push(cleaned.slice(0, 600));
    }
    if (!sections.length) return { ok: false, error: `「${word}」词条里没有词源段落。如实告诉用户没查到词源，不要编造。` };
    return {
      ok: true,
      source: 'Wiktionary（免钥匙）',
      word,
      etymology: sections,
      osirisCard: {
        kind: 'text',
        title: `词源 · ${word}`,
        paragraphs: sections,
        sourceNote: 'Wiktionary 词条词源段（英文原文）',
      },
      note: '词源段是英文原文，只能转述/翻译这些内容，不要补充词条里没有的说法。',
    };
  } catch (err) {
    return fail('词源', err);
  }
}

// ---------------------------------------------------------------------------
// 10. 菜谱（TheMealDB 测试钥匙）
// ---------------------------------------------------------------------------

interface Meal {
  strMeal?: string; strCategory?: string; strArea?: string; strInstructions?: string; strMealThumb?: string;
  [k: string]: unknown;
}

function mealIngredients(meal: Meal): string[] {
  const out: string[] = [];
  for (let i = 1; i <= 20; i++) {
    const ing = String(meal[`strIngredient${i}`] || '').trim();
    const mea = String(meal[`strMeasure${i}`] || '').trim();
    if (ing) out.push(mea ? `${ing} ${mea}` : ing);
  }
  return out;
}

export async function recipeLookupTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const query = String(args.query || args.dish || args.ingredient || '').trim();
  const random = Boolean(args.random) || /随机|随便|今晚吃/.test(query);
  try {
    let meals: Meal[] = [];
    if (random) {
      const res = (await fetchJson('https://www.themealdb.com/api/json/v1/1/random.php', LONG_TIMEOUT_MS)) as { meals?: Meal[] };
      meals = res.meals || [];
    } else if (query) {
      const res = (await fetchJson(`https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(query)}`, LONG_TIMEOUT_MS)) as { meals?: Meal[] | null };
      meals = res.meals || [];
      if (!meals.length) {
        const byIng = (await fetchJson(`https://www.themealdb.com/api/json/v1/1/filter.php?i=${encodeURIComponent(query)}`, LONG_TIMEOUT_MS)) as { meals?: Meal[] | null };
        meals = (byIng.meals || []).slice(0, 5);
      }
    }
    if (!meals.length) return { ok: false, error: `菜谱库里没找到「${query}」。可以换英文菜名/食材（如 chicken、beef）或说「随机一道」。不要编造菜谱。` };
    const first = meals[0];
    const ingredients = mealIngredients(first);
    const instructions = String(first.strInstructions || '').slice(0, 1500);
    return {
      ok: true,
      source: 'TheMealDB（公开测试钥匙）',
      dish: first.strMeal,
      category: first.strCategory,
      area: first.strArea,
      ingredients,
      instructionsEn: instructions,
      imageUrl: first.strMealThumb,
      moreResults: meals.slice(1, 6).map((x) => x.strMeal).filter(Boolean),
      osirisCard: {
        kind: 'text',
        title: `菜谱 · ${first.strMeal || ''}`,
        paragraphs: [
          ...(ingredients.length ? [`配料：${ingredients.join('；')}`] : []),
          ...(instructions ? [instructions.slice(0, 800)] : []),
        ],
        sourceNote: 'TheMealDB · 英文原谱，可让 AI 翻译成中文/阿语',
      },
      note: '菜谱是英文原文，只能转述/翻译返回的配料和步骤，不要编造没返回的步骤。',
    };
  } catch (err) {
    return fail('菜谱', err);
  }
}

// ---------------------------------------------------------------------------
// 11. 太空天气（NOAA SWPC）
// ---------------------------------------------------------------------------

export async function spaceWeatherTool(_args: Record<string, unknown>): Promise<Record<string, unknown>> {
  try {
    const key = 'spacewx:kp';
    let latest = cacheGet<{ time_tag?: string; Kp?: number; a_running?: number }>(key, 30 * 60_000);
    if (!latest) {
      const res = (await fetchJson('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json', LONG_TIMEOUT_MS)) as Array<{ time_tag?: string; Kp?: number; a_running?: number }>;
      const arr = Array.isArray(res) ? res : [];
      latest = arr[arr.length - 1] || null;
      if (!latest) return { ok: false, error: '太空天气数据源这次没返回数据。如实告诉用户没查到，不要编造。' };
      cacheSet(key, latest);
    }
    const kp = Number(latest.Kp || 0);
    const storm = kp >= 8 ? 'G4 强地磁暴' : kp >= 7 ? 'G3 强地磁暴' : kp >= 6 ? 'G2 中等地磁暴' : kp >= 5 ? 'G1 小地磁暴' : '无地磁暴';
    return {
      ok: true,
      source: 'NOAA SWPC 太空天气（免钥匙）',
      kp,
      stormLevel: storm,
      observedAt: latest.time_tag,
      osirisCard: {
        kind: 'list',
        title: '太空天气',
        rows: [{ main: `Kp 指数 ${kp} · ${storm}`, sub: `观测时间 ${latest.time_tag || ''} UTC` }],
        sourceNote: 'NOAA SWPC · 约旦纬度低，极光基本看不到',
      },
      note: 'Kp≥5 才算地磁暴。约旦纬度低，极光基本看不到，不要说能看到极光。只能转述这些数。',
    };
  } catch (err) {
    return fail('太空天气', err);
  }
}

// ---------------------------------------------------------------------------
// 12. 加密货币价格（Coinbase 公开现货 + Kraken 兜底，只查价）
// ---------------------------------------------------------------------------

const COIN_SYMBOLS: Record<string, string> = {
  比特币: 'BTC', bitcoin: 'BTC', btc: 'BTC', 以太坊: 'ETH', ethereum: 'ETH', eth: 'ETH',
  solana: 'SOL', sol: 'SOL', 瑞波: 'XRP', xrp: 'XRP', 狗狗币: 'DOGE', doge: 'DOGE',
  莱特币: 'LTC', ltc: 'LTC', bnb: 'BNB', 币安币: 'BNB', usdt: 'USDT', 泰达币: 'USDT',
};

export async function cryptoPriceTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const raw = String(args.coin || args.symbol || 'BTC').trim();
  const symbol = COIN_SYMBOLS[raw.toLowerCase()] || COIN_SYMBOLS[raw] || raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'BTC';
  try {
    const key = `crypto:${symbol}`;
    let price = cacheGet<{ usd: number; via: string }>(key, 60_000);
    if (!price) {
      try {
        const res = (await fetchJson(`https://api.coinbase.com/v2/prices/${symbol}-USD/spot`)) as { data?: { amount?: string } };
        const amt = Number(res.data?.amount);
        if (Number.isFinite(amt) && amt > 0) price = { usd: amt, via: 'Coinbase' };
      } catch { /* 兜底 Kraken */ }
      if (!price) {
        const pair = symbol === 'BTC' ? 'XBTUSD' : `${symbol}USD`;
        const res = (await fetchJson(`https://api.kraken.com/0/public/Ticker?pair=${pair}`)) as { result?: Record<string, { c?: string[] }> };
        const first = res.result ? Object.values(res.result)[0] : undefined;
        const amt = Number(first?.c?.[0]);
        if (Number.isFinite(amt) && amt > 0) price = { usd: amt, via: 'Kraken' };
      }
      if (!price) return { ok: false, error: `没查到 ${symbol} 的价格（两个公开源都没返回）。如实告诉用户没查到，不要编造价格。` };
      cacheSet(key, price);
    }
    let jod: number | undefined;
    try {
      const rates = await fetchRates('USD');
      if (rates?.JOD) jod = Math.round(price.usd * rates.JOD * 100) / 100;
    } catch { jod = undefined; }
    return {
      ok: true,
      source: `${price.via} 公开现货价（免钥匙，只查价）`,
      symbol,
      priceUsd: price.usd,
      priceJod: jod,
      osirisCard: {
        kind: 'list',
        title: `${symbol} 价格`,
        rows: [{ main: `${price.usd} 美元`, sub: jod ? `约 ${jod} 约旦第纳尔` : '' }],
        sourceNote: `${price.via} 现货价 · 只查价，不构成投资建议`,
      },
      note: '只能转述这个价格。不要给投资建议，不要预测涨跌。',
    };
  } catch (err) {
    return fail('加密货币价格', err);
  }
}

// ---------------------------------------------------------------------------
// 13. 漏洞情报（CISA KEV + NVD）
// ---------------------------------------------------------------------------

interface KevEntry {
  cveID?: string; vendorProject?: string; product?: string; vulnerabilityName?: string;
  dateAdded?: string; shortDescription?: string; knownRansomwareCampaignUse?: string;
}

async function fetchKev(): Promise<KevEntry[]> {
  const key = 'kev:all';
  const cached = cacheGet<KevEntry[]>(key, 6 * 3600_000);
  if (cached) return cached;
  const res = (await fetchJson('https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json', LONG_TIMEOUT_MS)) as { vulnerabilities?: KevEntry[] };
  const list = Array.isArray(res.vulnerabilities) ? res.vulnerabilities : [];
  if (list.length) cacheSet(key, list);
  return list;
}

export async function vulnIntelTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const query = String(args.query || args.cve || args.product || '').trim();
  try {
    const kev = await fetchKev();
    if (!kev.length) return { ok: false, error: '漏洞情报数据源这次没返回数据。如实告诉用户没查到，不要编造。' };
    const cveMatch = query.toUpperCase().match(/CVE-\d{4}-\d{4,7}/);
    let hits: KevEntry[] = [];
    if (cveMatch) {
      hits = kev.filter((v) => (v.cveID || '').toUpperCase() === cveMatch[0]);
      if (!hits.length) {
        // KEV 里没有 → 查 NVD 基本信息
        try {
          const nvd = (await fetchJson(`https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=${cveMatch[0]}`, LONG_TIMEOUT_MS)) as {
            vulnerabilities?: Array<{ cve?: { id?: string; descriptions?: Array<{ lang?: string; value?: string }>; metrics?: { cvssMetricV31?: Array<{ cvssData?: { baseScore?: number; baseSeverity?: string } }> } } }>;
          };
          const cve = nvd.vulnerabilities?.[0]?.cve;
          if (cve) {
            const desc = cve.descriptions?.find((d) => d.lang === 'en')?.value || '';
            const score = cve.metrics?.cvssMetricV31?.[0]?.cvssData;
            return {
              ok: true,
              source: 'NVD CVE 数据库（免钥匙）',
              cveId: cve.id,
              inKev: false,
              descriptionEn: desc.slice(0, 600),
              cvssScore: score?.baseScore,
              severity: score?.baseSeverity,
              osirisCard: {
                kind: 'text',
                title: `漏洞 ${cve.id}`,
                paragraphs: [desc.slice(0, 500), score ? `CVSS ${score.baseScore} · ${score.baseSeverity} · 未列入 CISA 已知被利用名单` : '未列入 CISA 已知被利用名单'],
                sourceNote: 'NVD · 英文描述原文',
              },
              note: '只能转述返回的描述和分数。未列入 KEV 不等于没有风险，不要下「安全」结论。',
            };
          }
        } catch { /* 落到下面如实说没查到 */ }
        return { ok: false, error: `${cveMatch[0]} 在 CISA 已知被利用名单和 NVD 里都没查到。如实告诉用户没查到，不要编造。` };
      }
    } else if (query) {
      const q = query.toLowerCase();
      hits = kev.filter((v) => `${v.vendorProject} ${v.product} ${v.vulnerabilityName}`.toLowerCase().includes(q)).slice(0, 8);
      if (!hits.length) return { ok: false, error: `CISA 已知被利用名单里没找到跟「${query}」相关的条目。如实告诉用户没查到，不要编造。` };
    } else {
      hits = [...kev].sort((a, b) => String(b.dateAdded || '').localeCompare(String(a.dateAdded || ''))).slice(0, 8);
    }
    return {
      ok: true,
      source: 'CISA KEV 已知被利用漏洞目录（免钥匙）',
      totalInKev: kev.length,
      results: hits.map((v) => ({
        cveId: v.cveID, vendor: v.vendorProject, product: v.product, name: v.vulnerabilityName,
        dateAdded: v.dateAdded, ransomwareUse: v.knownRansomwareCampaignUse,
        description: String(v.shortDescription || '').slice(0, 300),
      })),
      osirisCard: {
        kind: 'list',
        title: query ? `漏洞情报 · ${query}` : '最近被利用的漏洞（CISA）',
        rows: hits.map((v) => ({ main: `${v.cveID} ${v.vendorProject || ''} ${v.product || ''}`, sub: `${v.dateAdded || ''} 列入${v.knownRansomwareCampaignUse === 'Known' ? ' · 勒索软件在用' : ''}` })),
        sourceNote: 'CISA KEV · 已知被实际利用的漏洞名单',
      },
      note: '只能转述名单里的数据。这是「已被利用」名单，不是全部漏洞；不要编造名单外的漏洞信息。',
    };
  } catch (err) {
    return fail('漏洞情报', err);
  }
}

// ---------------------------------------------------------------------------
// 14. 制裁名单查询（OFAC SDN 官方名单本地比对）
// ---------------------------------------------------------------------------

interface SdnName { name: string; type: string; program: string }

async function fetchSdnNames(): Promise<SdnName[]> {
  const key = 'ofac:sdn-names';
  const cached = cacheGet<SdnName[]>(key, 24 * 3600_000);
  if (cached) return cached;
  const csv = await fetchText('https://www.treasury.gov/ofac/downloads/sdn.csv', LONG_TIMEOUT_MS);
  const names: SdnName[] = [];
  // SDN.csv 列: ent_num, SDN_Name, SDN_Type, Program, ...（字段可能带引号也可能不带，如 -0-）
  const parseCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ;
      } else if (ch === ',' && !inQ) {
        out.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  for (const line of csv.split('\n')) {
    if (!/^\d+,/.test(line)) continue;
    const cols = parseCsvLine(line);
    const name = (cols[1] || '').replace(/^-0-$/, '').trim();
    if (name) names.push({ name, type: (cols[2] || '').replace(/^-0-$/, '').trim() || 'entity', program: (cols[3] || '').trim() });
    if (names.length > 20000) break;
  }
  if (names.length) cacheSet(key, names);
  return names;
}

function normName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9؀-ۿ ]/g, ' ').replace(/\s+/g, ' ').trim();
}

export async function sanctionsLookupTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const query = String(args.name || args.query || '').trim();
  if (!query) return { ok: false, error: '制裁名单查询要给人名或公司名。不要编造查询结果。' };
  try {
    const names = await fetchSdnNames();
    if (!names.length) return { ok: false, error: '制裁名单数据源这次没拿到名单。如实告诉用户没查到，不要编造。' };
    const q = normName(query);
    const tokens = q.split(' ').filter((t) => t.length > 1);
    const hits = names.filter((n) => {
      const nn = normName(n.name);
      return nn === q || (tokens.length > 0 && tokens.every((t) => nn.includes(t)));
    }).slice(0, 10);
    return {
      ok: true,
      source: '美国 OFAC SDN 官方名单（免费公开下载，本地比对）',
      query,
      totalNamesChecked: names.length,
      found: hits.length > 0,
      matches: hits.map((h) => ({ name: h.name, type: h.type, program: h.program })),
      osirisCard: {
        kind: 'list',
        title: `制裁名单查询 · ${query}`,
        rows: hits.length
          ? hits.map((h) => ({ main: h.name, sub: `${h.type} · ${h.program}` }))
          : [{ main: '名单里没有同名条目', sub: `已比对 ${names.length} 条 OFAC SDN 名单` }],
        sourceNote: 'OFAC SDN · 同名不等于本人，须以官方名单为准',
      },
      note: '铁律：同名不等于本人，绝不能说「这个人被制裁了」；只能说「名单里有/没有同名条目」。没查到也不等于清白（还有其他名单）。只能转述比对结果。',
    };
  } catch (err) {
    return fail('制裁名单', err);
  }
}

// ---------------------------------------------------------------------------
// 15. 火灾热点（NASA FIRMS，需免费 MAP_KEY；无钥匙如实说未配置）
// ---------------------------------------------------------------------------

export async function fireHotspotsTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const placeRaw = String(args.place || args.city || '约旦').trim() || '约旦';
  const mapKey = store.firmsMapKey();
  if (!mapKey) {
    return {
      ok: false,
      error: '火灾热点还没配置钥匙：NASA FIRMS 需要一个免费 MAP_KEY（邮箱注册即发，无审批），请 Boss 在后台「火灾热点（NASA FIRMS）」表单里填上再查。如实告诉用户还没配置，不要编造火点数据。',
      osirisCard: {
        kind: 'links',
        title: '火灾热点 · 未配置',
        links: [{ name: 'NASA FIRMS 免费注册 MAP_KEY', url: 'https://firms.modaps.eosdis.nasa.gov/api/map_key/' }],
        sourceNote: '注册后把钥匙填进 Boss 后台「火灾热点」表单',
      },
    };
  }
  try {
    const place = await geocodePlace(placeRaw);
    if (!place) return { ok: false, error: `没找到「${placeRaw}」的坐标，换个地名试试。不要编造火点数据。` };
    const d = 1.5; // 约 ±165km 框
    const bbox = `${(place.lon - d).toFixed(3)},${(place.lat - d).toFixed(3)},${(place.lon + d).toFixed(3)},${(place.lat + d).toFixed(3)}`;
    const key = `firms:${bbox}`;
    let points = cacheGet<Array<{ lat: number; lon: number; label: string; kind: string }>>(key, 30 * 60_000);
    if (!points) {
      const csv = await fetchText(`https://firms.modaps.eosdis.nasa.gov/api/area/csv/${mapKey}/VIIRS_SNPP_NRT/${bbox}/3`, LONG_TIMEOUT_MS);
      if (/Invalid MAP_KEY/i.test(csv)) {
        return { ok: false, error: 'NASA FIRMS 钥匙无效（Invalid MAP_KEY）。请 Boss 在后台检查「火灾热点」表单里的钥匙。如实告诉用户钥匙有问题，不要编造火点数据。' };
      }
      points = [];
      const lines = csv.split('\n');
      const header = (lines[0] || '').split(',');
      const iLat = header.indexOf('latitude');
      const iLon = header.indexOf('longitude');
      const iDate = header.indexOf('acq_date');
      const iConf = header.indexOf('confidence');
      for (const line of lines.slice(1)) {
        const cols = line.split(',');
        const lat = Number(cols[iLat]);
        const lon = Number(cols[iLon]);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          points.push({ lat, lon, label: `火点 ${cols[iDate] || ''} 置信度 ${cols[iConf] || ''}`, kind: 'fire' });
        }
        if (points.length >= 60) break;
      }
      cacheSet(key, points);
    }
    return {
      ok: true,
      source: 'NASA FIRMS VIIRS 近实时火点（免费 MAP_KEY）',
      place: place.displayName,
      count: points.length,
      points: points.slice(0, 20),
      osirisCard: {
        kind: 'markers',
        title: `${placeRaw} 附近火点（近 3 天）`,
        center: { lat: place.lat, lon: place.lon },
        zoom: 8,
        markers: points,
        rows: points.slice(0, 8).map((p) => ({ main: p.label, sub: `${p.lat.toFixed(3)}, ${p.lon.toFixed(3)}` })),
        sourceNote: 'NASA FIRMS · 卫星热异常点，含野火/焚烧等，不全是火灾',
      },
      note: '火点是卫星热异常（野火、农田焚烧、工业热源都可能），不能断言都是火灾。只能转述数量和位置，不要编造。',
    };
  } catch (err) {
    return fail('火灾热点', err);
  }
}

// ---------------------------------------------------------------------------
// 16. 电影排片（elCinema 安曼页入口，只开页不编排片）
// ---------------------------------------------------------------------------

export async function cinemaListingsTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const city = String(args.city || args.place || '安曼').trim() || '安曼';
  const isAmman = /安曼|amman|عمّان|عمان/i.test(city);
  const links = isAmman
    ? [
        { name: 'elCinema 安曼影院排片（今日场次与票价）', url: 'https://elcinema.com/en/theater/JO/64' },
        { name: 'Prime Cinemas Baraka Mall', url: 'https://elcinema.com/en/theater/3101467/' },
        { name: 'Prime Cinemas Abdali Mall', url: 'https://elcinema.com/en/theater/3101465/' },
        { name: 'Grand City Mall Cinema', url: 'https://elcinema.com/en/theater/3101322' },
      ]
    : [{ name: `elCinema 影院搜索「${city}」`, url: `https://elcinema.com/en/search/?q=${encodeURIComponent(city)}` }];
  return {
    ok: true,
    source: 'elCinema 排片页（入口，站内无结构化数据）',
    city,
    links,
    osirisCard: {
      kind: 'links',
      title: `${city} 电影排片`,
      links,
      sourceNote: 'elCinema 官方排片页 · 点开在小框里看今日场次',
    },
    note: '铁律：站内没有排片数据，只能让用户点开小框里的排片页看。绝不能编造片名、场次或票价。',
  };
}

// ---------------------------------------------------------------------------
// 17. 酒店比价（官方搜索页入口，只查不订、不编价）
// ---------------------------------------------------------------------------

export async function hotelSearchTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const city = String(args.city || args.place || '安曼').trim() || '安曼';
  const links = [
    { name: `Booking.com 搜「${city}」酒店`, url: `https://www.booking.com/searchresults.html?ss=${encodeURIComponent(city)}` },
    { name: `Agoda 搜「${city}」酒店`, url: `https://www.agoda.com/search?city=${encodeURIComponent(city)}` },
  ];
  return {
    ok: true,
    source: '官方酒店搜索页（入口，只查不订）',
    city,
    links,
    osirisCard: {
      kind: 'links',
      title: `${city} 酒店`,
      links,
      sourceNote: '官方搜索页 · 点开在小框里比价，本站不代订',
    },
    note: '铁律：站内没有酒店价格数据，只能让用户点开搜索页自己看。绝不能编造酒店名、价格或评分。',
  };
}

// ---------------------------------------------------------------------------
// 18. 约旦油价（政府每月公布价 + 公布报道入口；值带月份与来源）
// ---------------------------------------------------------------------------

// 2026 年 12 月公布价（约旦油品定价委员会 2026-11-30 公布，2026-12-01 起执行；
// 来源：khaberni 等约旦媒体同日报道，2026-12-03 核实）。每月 1 号更新一次，过期须注明月份。
const JORDAN_FUEL = {
  month: '2026年12月',
  rows: [
    { main: '90 号汽油 1.030 第纳尔/升', sub: '1030 فلس' },
    { main: '95 号汽油 1.325 第纳尔/升', sub: '1325 فلس' },
    { main: '柴油（سولار）0.900 第纳尔/升', sub: '900 فلس' },
    { main: '煤油（كاز）0.550 第纳尔/升', sub: '550 فلس' },
    { main: '家用液化气罐 12.5kg 7 第纳尔', sub: 'أسطوانة غاز' },
  ],
  sourceUrl: 'https://www.khaberni.com/news/872037-الاردن--تخفيض-اسعار-البنزين-وتثبيت-اسعار-السولار-والكاز-والغاز',
};

export async function jordanFuelPriceTool(_args: Record<string, unknown>): Promise<Record<string, unknown>> {
  return {
    ok: true,
    source: '约旦油品定价委员会每月公布价',
    month: JORDAN_FUEL.month,
    prices: JORDAN_FUEL.rows,
    links: [{ name: '公布报道（khaberni）', url: JORDAN_FUEL.sourceUrl }],
    osirisCard: {
      kind: 'list',
      title: `约旦油价 · ${JORDAN_FUEL.month}公布`,
      rows: JORDAN_FUEL.rows,
      links: [{ name: '公布报道', url: JORDAN_FUEL.sourceUrl }],
      sourceNote: `约旦油品定价委员会 ${JORDAN_FUEL.month}公布价 · 每月 1 号更新`,
    },
    note: `这是 ${JORDAN_FUEL.month} 的公布价（政府每月公布一次，不是实时价）。回答必须带月份；如果现在已不是该月，要说明可能已更新、以加油站公示为准。不要编造其他月份的价格。`,
  };
}

// ---------------------------------------------------------------------------
// 19. 股票行情（行情页入口，不编价）
// ---------------------------------------------------------------------------

export async function stockQuoteTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const symbol = String(args.symbol || args.query || '').trim().toUpperCase().replace(/[^A-Z0-9.\-]/g, '').slice(0, 12);
  if (!symbol) return { ok: false, error: '股票行情要给股票代码（如 AAPL、TSLA）。不要编造股价。' };
  const links = [
    { name: `Google Finance ${symbol} 行情`, url: `https://www.google.com/finance/quote/${encodeURIComponent(symbol)}` },
    { name: `Yahoo Finance ${symbol}`, url: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}` },
  ];
  return {
    ok: true,
    source: '行情页入口（站内无稳定免钥匙行情源）',
    symbol,
    links,
    osirisCard: {
      kind: 'links',
      title: `${symbol} 股票行情`,
      links,
      sourceNote: '点开在小框里看实时行情 · 不构成投资建议',
    },
    note: '铁律：站内没有股价数据，只能让用户点开行情页看。绝不能编造股价、涨跌幅，也不要给投资建议。',
  };
}

// ---------------------------------------------------------------------------
// 20. 查路线（OSRM 免费路线 + 小框画线）
// ---------------------------------------------------------------------------

export async function routePlannerTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const fromRaw = String(args.from || args.origin || '').trim();
  const toRaw = String(args.to || args.destination || '').trim();
  const modeRaw = String(args.mode || 'driving').trim().toLowerCase();
  const mode = /walk|步行|走路/.test(modeRaw) ? 'foot' : /bike|骑|自行车/.test(modeRaw) ? 'bike' : 'driving';
  if (!fromRaw || !toRaw) return { ok: false, error: '查路线要给起点和终点（如 从安曼大学到机场）。不要编造路线。' };
  try {
    const [from, to] = await Promise.all([geocodePlace(fromRaw), geocodePlace(toRaw)]);
    if (!from) return { ok: false, error: `没找到起点「${fromRaw}」，换个说法试试。不要编造路线。` };
    if (!to) return { ok: false, error: `没找到终点「${toRaw}」，换个说法试试。不要编造路线。` };
    const res = (await fetchJson(
      `https://router.project-osrm.org/route/v1/${mode}/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson&steps=false`,
      LONG_TIMEOUT_MS,
    )) as { code?: string; routes?: Array<{ distance?: number; duration?: number; geometry?: { coordinates?: Array<[number, number]> } }> };
    const route = res.routes?.[0];
    if (res.code !== 'Ok' || !route) return { ok: false, error: '路线服务这次没算出路线。如实告诉用户没查到，不要编造距离和时间。' };
    const coords = (route.geometry?.coordinates || []).map(([lon, lat]) => ({ lat, lon }));
    const step = Math.max(1, Math.floor(coords.length / 200));
    const polyline = coords.filter((_, i) => i % step === 0 || i === coords.length - 1);
    const km = Math.round(((route.distance || 0) / 1000) * 10) / 10;
    const mins = Math.round((route.duration || 0) / 60);
    const modeZh = mode === 'foot' ? '步行' : mode === 'bike' ? '骑行' : '开车';
    return {
      ok: true,
      source: 'OSRM 免费路线服务（OpenStreetMap 数据）',
      from: from.displayName,
      to: to.displayName,
      mode: modeZh,
      distanceKm: km,
      durationMinutes: mins,
      osirisCard: {
        kind: 'route',
        title: `${fromRaw} → ${toRaw}`,
        center: { lat: (from.lat + to.lat) / 2, lon: (from.lon + to.lon) / 2 },
        zoom: 12,
        markers: [
          { lat: from.lat, lon: from.lon, label: `起点 ${fromRaw}`, kind: 'place' },
          { lat: to.lat, lon: to.lon, label: `终点 ${toRaw}`, kind: 'place' },
        ],
        route: polyline,
        rows: [{ main: `${modeZh} ${km} 公里`, sub: `约 ${mins} 分钟（不含堵车）` }],
        sourceNote: 'OSRM · OpenStreetMap 数据 · 时间为估算',
      },
      note: '距离和时间是路线估算（不含实时路况），回答要带「约」。只能转述这些数，不要编造路况。',
    };
  } catch (err) {
    return fail('路线', err);
  }
}

// ---------------------------------------------------------------------------
// 21. 卫星图（Esri World Imagery 免费卫星瓦片）
// ---------------------------------------------------------------------------

export async function satelliteViewTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const placeRaw = String(args.place || args.city || '安曼').trim() || '安曼';
  try {
    const place = await geocodePlace(placeRaw);
    if (!place) return { ok: false, error: `没找到「${placeRaw}」的坐标，换个地名试试。不要编造卫星图内容。` };
    return {
      ok: true,
      source: 'Esri World Imagery 卫星瓦片（免费，署名保留）',
      place: place.displayName,
      osirisCard: {
        kind: 'satellite',
        title: `${placeRaw} 卫星图`,
        center: { lat: place.lat, lon: place.lon },
        zoom: 15,
        markers: [{ lat: place.lat, lon: place.lon, label: placeRaw, kind: 'place' }],
        baseTemplate: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        sourceNote: 'Esri, Maxar, Earthstar Geographics · 卫星影像非实时',
      },
      note: '卫星图在小框里看（可拖可缩放）。影像不是实时的，不要描述图里没有的东西。',
    };
  } catch (err) {
    return fail('卫星图', err);
  }
}

// ---------------------------------------------------------------------------
// 22. 地图找地方（OSM 地理编码 + Overpass 附近点位，小框可拖可缩放）
// ---------------------------------------------------------------------------

const MAP_CATEGORIES: Record<string, { zh: string; overpass: string }> = {
  清真寺: { zh: '清真寺', overpass: '["amenity"="place_of_worship"]["religion"="muslim"]' },
  mosque: { zh: '清真寺', overpass: '["amenity"="place_of_worship"]["religion"="muslim"]' },
  药店: { zh: '药店', overpass: '["amenity"="pharmacy"]' },
  pharmacy: { zh: '药店', overpass: '["amenity"="pharmacy"]' },
  医院: { zh: '医院', overpass: '["amenity"="hospital"]' },
  hospital: { zh: '医院', overpass: '["amenity"="hospital"]' },
  市场: { zh: '市场', overpass: '["amenity"="marketplace"]' },
  超市: { zh: '超市', overpass: '["shop"="supermarket"]' },
  餐厅: { zh: '餐厅', overpass: '["amenity"="restaurant"]' },
  咖啡: { zh: '咖啡馆', overpass: '["amenity"="cafe"]' },
  学校: { zh: '学校', overpass: '["amenity"="school"]' },
  大学: { zh: '大学', overpass: '["amenity"="university"]' },
  银行: { zh: '银行', overpass: '["amenity"="bank"]' },
  加油站: { zh: '加油站', overpass: '["amenity"="fuel"]' },
  酒店: { zh: '酒店', overpass: '["tourism"="hotel"]' },
  公园: { zh: '公园', overpass: '["leisure"="park"]' },
  停车场: { zh: '停车场', overpass: '["amenity"="parking"]' },
};

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export async function mapExplorerTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const placeRaw = String(args.place || args.city || '安曼').trim() || '安曼';
  const catRaw = String(args.category || args.what || '').trim();
  try {
    const place = await geocodePlace(placeRaw);
    if (!place) return { ok: false, error: `没找到「${placeRaw}」的坐标，换个地名试试。不要编造地图点位。` };
    const cat = MAP_CATEGORIES[catRaw] || MAP_CATEGORIES[catRaw.toLowerCase()];
    let markers: Array<{ lat: number; lon: number; label: string; kind: string }> = [
      { lat: place.lat, lon: place.lon, label: placeRaw, kind: 'place' },
    ];
    let rows: Array<{ main: string; sub?: string }> = [];
    let foundNote = '';
    if (cat) {
      const key = `mapx:${place.lat.toFixed(3)},${place.lon.toFixed(3)}:${cat.zh}`;
      let cached = cacheGet<Array<{ name: string; lat: number; lon: number; dist: number }>>(key, 30 * 60_000);
      if (!cached) {
        const q = `[out:json][timeout:25];(node${cat.overpass}(around:3000,${place.lat},${place.lon});way${cat.overpass}(around:3000,${place.lat},${place.lon}););out center 30;`;
        const res = (await fetchJson(`https://overpass-api.de/api/interpreter?data=${encodeURIComponent(q)}`, LONG_TIMEOUT_MS)) as {
          elements?: Array<{ lat?: number; lon?: number; center?: { lat?: number; lon?: number }; tags?: { name?: string; 'name:ar'?: string } }>;
        };
        cached = (res.elements || [])
          .map((e) => {
            const lat = Number(e.lat ?? e.center?.lat);
            const lon = Number(e.lon ?? e.center?.lon);
            const name = String(e.tags?.name || e.tags?.['name:ar'] || cat.zh);
            return { name, lat, lon, dist: haversineKm(place.lat, place.lon, lat, lon) };
          })
          .filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lon))
          .sort((a, b) => a.dist - b.dist)
          .slice(0, 20);
        cacheSet(key, cached);
      }
      markers = [
        ...markers,
        ...cached.map((c) => ({ lat: c.lat, lon: c.lon, label: `${c.name}（${c.dist.toFixed(1)}km）`, kind: 'place' })),
      ];
      rows = cached.slice(0, 8).map((c) => ({ main: c.name, sub: `约 ${c.dist.toFixed(1)} 公里` }));
      foundNote = cached.length ? `附近 3 公里内找到 ${cached.length} 个${cat.zh}` : `附近 3 公里内没找到${cat.zh}（OSM 数据可能不全）`;
    }
    return {
      ok: true,
      source: 'OpenStreetMap（Nominatim + Overpass，免钥匙）',
      place: place.displayName,
      category: cat?.zh,
      foundNote,
      places: rows,
      osirisCard: {
        kind: 'markers',
        title: cat ? `${placeRaw} · ${cat.zh}` : `${placeRaw} 地图`,
        center: { lat: place.lat, lon: place.lon },
        zoom: cat ? 14 : 13,
        markers,
        rows,
        sourceNote: '© OpenStreetMap contributors · 点标记看名字',
      },
      note: '地图在小框里可拖可缩放，点标记看名字。只能转述返回的点位，不要编造没返回的店名或距离。',
    };
  } catch (err) {
    return fail('地图', err);
  }
}
