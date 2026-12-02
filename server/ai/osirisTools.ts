/**
 * ONE AI 中心 · OSIRIS 风格公开数据三工具（2026-12-03 Boss 拍板「就装这三个」）
 *
 * 借鉴开源项目 OSIRIS（MIT）的数据源选择，只接免费公开数据源，不搬其代码：
 * - flight_lookup：adsb.lol 公开 ADS-B API（免钥匙），adsb.fi 兜底。
 *   OpenSky 自 2025-03 起需 OAuth 凭据，本站无现成凭据，不用。
 * - earthquake_lookup：USGS 公开 GeoJSON feed / FDSN 查询（免钥匙）。
 * - news_live：官方公开直播（半岛电视台公开 HLS + 官方 YouTube 直播嵌入），
 *   只给官方源，不接任何盗播源。
 *
 * 铁律（与事实门同口径）：只能转述工具真返回的数据；查不到/源挂了如实报错，
 * 绝不编造航班位置、地震数据或直播地址。服务端带超时与缓存，别把免费源打爆：
 * 航班缓存 30s、地震缓存 5min。开关 ONE_AI_OSIRIS_TOOLS（oneAiSwitches 登记，
 * 默认开；env=0 回滚，工具从注册表消失，行为与改动前一致）。
 */

const FLIGHT_CACHE_MS = 30_000;
const QUAKE_CACHE_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 9_000;

interface CacheEntry<T> {
  at: number;
  value: T;
}

const flightCache = new Map<string, CacheEntry<unknown>>();
const quakeCache = new Map<string, CacheEntry<unknown>>();

function cacheGet<T>(cache: Map<string, CacheEntry<unknown>>, key: string, ttlMs: number): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > ttlMs) {
    cache.delete(key);
    return null;
  }
  return hit.value as T;
}

function cacheSet(cache: Map<string, CacheEntry<unknown>>, key: string, value: unknown): void {
  if (cache.size > 200) cache.clear();
  cache.set(key, { at: Date.now(), value });
}

async function fetchJson(url: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'ONE-AI-Center/1.0 (public data lookup)', Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// 查航班（adsb.lol 主源，adsb.fi 兜底）
// ---------------------------------------------------------------------------

/** 常用机场三字码 → 坐标（机场周边飞机列表用）。只放常用的一批，未收录的如实说明。 */
const AIRPORTS: Record<string, { name: string; lat: number; lon: number }> = {
  AMM: { name: '安曼阿勒娅王后国际机场', lat: 31.72, lon: 35.99 },
  DXB: { name: '迪拜国际机场', lat: 25.25, lon: 55.36 },
  AUH: { name: '阿布扎比国际机场', lat: 24.43, lon: 54.65 },
  DOH: { name: '多哈哈马德国际机场', lat: 25.27, lon: 51.61 },
  IST: { name: '伊斯坦布尔机场', lat: 41.28, lon: 28.75 },
  CAI: { name: '开罗国际机场', lat: 30.12, lon: 31.41 },
  RUH: { name: '利雅得哈立德国王国际机场', lat: 24.96, lon: 46.7 },
  JED: { name: '吉达阿卜杜勒-阿齐兹国王国际机场', lat: 21.68, lon: 39.16 },
  BEY: { name: '贝鲁特拉菲克·哈里里国际机场', lat: 33.82, lon: 35.49 },
  KWI: { name: '科威特国际机场', lat: 29.23, lon: 47.97 },
  MCT: { name: '马斯喀特国际机场', lat: 23.59, lon: 58.28 },
  PEK: { name: '北京首都国际机场', lat: 40.08, lon: 116.58 },
  PKX: { name: '北京大兴国际机场', lat: 39.51, lon: 116.41 },
  PVG: { name: '上海浦东国际机场', lat: 31.14, lon: 121.81 },
  CAN: { name: '广州白云国际机场', lat: 23.39, lon: 113.3 },
  LHW: { name: '兰州中川国际机场', lat: 36.52, lon: 103.62 },
  URC: { name: '乌鲁木齐地窝堡国际机场', lat: 43.91, lon: 87.47 },
  LHR: { name: '伦敦希思罗机场', lat: 51.47, lon: -0.45 },
  FRA: { name: '法兰克福机场', lat: 50.03, lon: 8.56 },
  JFK: { name: '纽约肯尼迪国际机场', lat: 40.64, lon: -73.78 },
};

interface AdsbAircraft {
  flight?: string;
  r?: string;
  t?: string;
  alt_baro?: number | string;
  gs?: number;
  track?: number;
  lat?: number;
  lon?: number;
  squawk?: string;
  seen?: number;
}

function summarizeAircraft(a: AdsbAircraft): Record<string, unknown> {
  const alt = a.alt_baro;
  return {
    callsign: String(a.flight || '').trim() || undefined,
    registration: a.r || undefined,
    aircraftType: a.t || undefined,
    altitudeFt: typeof alt === 'number' ? alt : undefined,
    onGround: alt === 'ground',
    groundSpeedKt: typeof a.gs === 'number' ? Math.round(a.gs) : undefined,
    headingDeg: typeof a.track === 'number' ? Math.round(a.track) : undefined,
    lat: typeof a.lat === 'number' ? a.lat : undefined,
    lon: typeof a.lon === 'number' ? a.lon : undefined,
    squawk: a.squawk || undefined,
    lastSeenSecAgo: typeof a.seen === 'number' ? Math.round(a.seen) : undefined,
  };
}

async function adsbQuery(path: string): Promise<AdsbAircraft[]> {
  const key = `adsb:${path}`;
  const cached = cacheGet<AdsbAircraft[]>(flightCache, key, FLIGHT_CACHE_MS);
  if (cached) return cached;
  let lastErr: unknown = null;
  for (const base of ['https://api.adsb.lol/v2', 'https://opendata.adsb.fi/api/v2']) {
    try {
      const data = (await fetchJson(`${base}${path}`)) as { ac?: AdsbAircraft[] };
      const list = Array.isArray(data?.ac) ? data.ac : [];
      cacheSet(flightCache, key, list);
      return list;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('ADS-B 数据源不可达');
}

export async function flightLookupTool(
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const callsignRaw = String(args.callsign || args.flightNumber || '').trim().toUpperCase().replace(/\s+/g, '');
  const airportRaw = String(args.airport || '').trim().toUpperCase();
  try {
    if (callsignRaw) {
      if (!/^[A-Z0-9]{3,10}$/.test(callsignRaw)) {
        return { ok: false, error: '航班号格式不对，请给航空公司代码加数字，如 RJA101、UAE1。' };
      }
      const list = await adsbQuery(`/callsign/${encodeURIComponent(callsignRaw)}`);
      if (!list.length) {
        return {
          ok: false,
          error: `公开 ADS-B 数据里没找到呼号 ${callsignRaw} 的飞机（可能还没起飞、已落地，或呼号写法不同）。如实告诉用户没查到，不要编造位置。`,
        };
      }
      return {
        ok: true,
        source: 'adsb.lol 公开 ADS-B 数据（免钥匙）',
        flights: list.slice(0, 3).map(summarizeAircraft),
        note: '这是飞机广播的真实位置数据（高度英尺、速度节）。只能转述这些数据；预计到达时间数据源里没有，不要编造。',
      };
    }
    if (airportRaw) {
      const ap = AIRPORTS[airportRaw];
      if (!ap) {
        return {
          ok: false,
          error: `机场代码 ${airportRaw} 不在常用机场表里。可以改查具体航班号，或换一个常用机场代码（AMM 安曼、DXB 迪拜、DOH 多哈、IST 伊斯坦布尔等）。`,
        };
      }
      const list = await adsbQuery(`/lat/${ap.lat}/lon/${ap.lon}/dist/60`);
      return {
        ok: true,
        source: 'adsb.lol 公开 ADS-B 数据（免钥匙）',
        airport: `${airportRaw} ${ap.name}`,
        nearbyCount: list.length,
        flights: list.slice(0, 10).map(summarizeAircraft),
        note: '这是该机场周边约 60 海里内正在广播位置的飞机。只能转述这些数据，不要编造航班时刻表。',
      };
    }
    return { ok: false, error: '查航班需要给出航班号（如 RJA101）或机场三字码（如 AMM）。' };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `航班数据源这次没拿到数据（${reason}）。如实告诉用户没查到，不要编造。` };
  }
}

// ---------------------------------------------------------------------------
// 查地震（USGS 公开数据）
// ---------------------------------------------------------------------------

/** 常用地区 → 中心坐标（地区查询用）。 */
const QUAKE_REGIONS: Record<string, { lat: number; lon: number; radiusKm: number; label: string }> = {
  约旦: { lat: 31.24, lon: 36.51, radiusKm: 1200, label: '约旦及周边' },
  安曼: { lat: 31.95, lon: 35.93, radiusKm: 1200, label: '安曼及周边' },
  中东: { lat: 31.95, lon: 35.93, radiusKm: 2000, label: '中东地区' },
  土耳其: { lat: 39.0, lon: 35.0, radiusKm: 1200, label: '土耳其及周边' },
  中国: { lat: 35.0, lon: 105.0, radiusKm: 2500, label: '中国及周边' },
  青海: { lat: 36.0, lon: 96.0, radiusKm: 1200, label: '青海及周边' },
  日本: { lat: 37.0, lon: 138.0, radiusKm: 1500, label: '日本及周边' },
};

interface UsgsFeature {
  properties?: { mag?: number; place?: string; time?: number; url?: string; tsunami?: number };
  geometry?: { coordinates?: number[] };
}

function summarizeQuake(f: UsgsFeature): Record<string, unknown> {
  const p = f.properties || {};
  const c = f.geometry?.coordinates || [];
  return {
    magnitude: typeof p.mag === 'number' ? p.mag : undefined,
    place: p.place || undefined,
    timeUtc: typeof p.time === 'number' ? new Date(p.time).toISOString() : undefined,
    depthKm: typeof c[2] === 'number' ? Math.round(c[2] * 10) / 10 : undefined,
    lat: typeof c[1] === 'number' ? c[1] : undefined,
    lon: typeof c[0] === 'number' ? c[0] : undefined,
    tsunamiWarning: p.tsunami === 1,
    usgsUrl: p.url || undefined,
  };
}

async function usgsQuery(url: string): Promise<UsgsFeature[]> {
  const cached = cacheGet<UsgsFeature[]>(quakeCache, url, QUAKE_CACHE_MS);
  if (cached) return cached;
  const data = (await fetchJson(url)) as { features?: UsgsFeature[] };
  const list = Array.isArray(data?.features) ? data.features : [];
  cacheSet(quakeCache, url, list);
  return list;
}

export async function earthquakeLookupTool(
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const regionRaw = String(args.region || '').trim();
  const minMagRaw = Number(args.minMagnitude);
  try {
    const region = QUAKE_REGIONS[regionRaw];
    if (regionRaw && region) {
      const minMag = Number.isFinite(minMagRaw) && minMagRaw > 0 ? Math.min(8, minMagRaw) : 3;
      const start = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
      const url =
        `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson` +
        `&latitude=${region.lat}&longitude=${region.lon}&maxradiuskm=${region.radiusKm}` +
        `&minmagnitude=${minMag}&orderby=time&limit=10&starttime=${start}`;
      const list = await usgsQuery(url);
      return {
        ok: true,
        source: 'USGS（美国地质调查局）公开地震数据',
        scope: `${region.label}，近 30 天 ${minMag} 级以上`,
        count: list.length,
        earthquakes: list.map(summarizeQuake),
        note: '这是 USGS 真实记录。只能转述这些数据（时间是 UTC）；没有记录就说没查到，不要编造。',
      };
    }
    if (regionRaw && !region) {
      return {
        ok: false,
        error: `地区「${regionRaw}」不在常用地区表里。可以查：约旦、安曼、中东、土耳其、中国、青海、日本，或不给地区查全球大震。`,
      };
    }
    // 默认：全球近一天 4.5 级以上（USGS 官方 feed）
    const list = await usgsQuery('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson');
    return {
      ok: true,
      source: 'USGS（美国地质调查局）公开地震数据',
      scope: '全球近一天 4.5 级以上',
      count: list.length,
      earthquakes: list.slice(0, 10).map(summarizeQuake),
      note: '这是 USGS 真实记录。只能转述这些数据（时间是 UTC）；没有记录就说没查到，不要编造。',
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `地震数据源这次没拿到数据（${reason}）。如实告诉用户没查到，不要编造。` };
  }
}

// ---------------------------------------------------------------------------
// 新闻直播（官方公开流）
// ---------------------------------------------------------------------------

interface NewsChannel {
  id: string;
  name: string;
  lang: 'ar' | 'en';
  aliases: string[];
  embedUrl?: string;
  hlsUrl?: string;
  watchUrl: string;
  sourceNote: string;
}

/**
 * 只收官方公开流：半岛电视台公开 HLS（2026-12-03 实测 200）与各台官方
 * YouTube 频道直播嵌入（频道 ID 2026-12-03 经公开来源核实）。
 * 不收任何盗播/聚合源。
 */
const NEWS_CHANNELS: NewsChannel[] = [
  {
    id: 'aljazeera-ar',
    name: '半岛电视台（阿拉伯语）',
    lang: 'ar',
    aliases: ['半岛', '半岛电视台', 'al jazeera', 'aljazeera', 'الجزيرة', 'arabic', '阿拉伯语', '阿语'],
    hlsUrl: 'https://live-hls-web-aja.getaj.net/AJA/index.m3u8',
    watchUrl: 'https://www.aljazeera.com/video/live/',
    sourceNote: '半岛电视台官方公开 HLS 直播流',
  },
  {
    id: 'aljazeera-en',
    name: 'Al Jazeera English（半岛电视台英语）',
    lang: 'en',
    aliases: ['al jazeera english', 'aljazeera english', '半岛英语', 'english', '英语'],
    embedUrl: 'https://www.youtube.com/embed/live_stream?channel=UCNye-wNBqNL5ZzHSJj3l8Bg&autoplay=1',
    watchUrl: 'https://www.aljazeera.com/video/live/',
    sourceNote: '半岛电视台英语官方 YouTube 频道直播',
  },
  {
    id: 'france24-ar',
    name: 'France 24（法国24台阿拉伯语）',
    lang: 'ar',
    aliases: ['france 24', 'france24', '法国24', '法24', 'فرانس 24'],
    embedUrl: 'https://www.youtube.com/embed/live_stream?channel=UCdTyuXgmJkG_O8_75eqej-w&autoplay=1',
    watchUrl: 'https://www.youtube.com/@France24_ar/live',
    sourceNote: 'France 24 阿拉伯语官方 YouTube 频道直播',
  },
  {
    id: 'skynews-arabia',
    name: 'Sky News Arabia（天空新闻阿拉伯语）',
    lang: 'ar',
    aliases: ['sky news arabia', 'skynewsarabia', '天空新闻', 'سكاي نيوز'],
    embedUrl: 'https://www.youtube.com/embed/live_stream?channel=UCIJXOvggjKtCagMfxvcCzAA&autoplay=1',
    watchUrl: 'https://www.skynewsarabia.com/',
    sourceNote: 'Sky News Arabia 官方 YouTube 频道直播',
  },
];

export function newsLiveTool(args: Record<string, unknown>): Record<string, unknown> {
  const q = String(args.channel || args.language || '').trim().toLowerCase();
  let picked: NewsChannel | undefined;
  if (q) {
    picked = NEWS_CHANNELS.find(
      (c) => c.id === q || c.name.toLowerCase().includes(q) || c.aliases.some((a) => q.includes(a) || a.includes(q)),
    );
    if (!picked && (q === 'ar' || q.includes('阿拉伯') || q.includes('阿语'))) {
      picked = NEWS_CHANNELS[0];
    }
    if (!picked && (q === 'en' || q.includes('英语') || q.includes('英文'))) {
      picked = NEWS_CHANNELS[1];
    }
  }
  const list = picked ? [picked] : NEWS_CHANNELS;
  return {
    ok: true,
    channels: list.map((c) => ({
      name: c.name,
      language: c.lang === 'ar' ? '阿拉伯语' : '英语',
      embedUrl: c.embedUrl,
      hlsUrl: c.hlsUrl,
      watchUrl: c.watchUrl,
      source: c.sourceNote,
    })),
    note:
      '这些都是电视台官方公开直播。播放方式：优先用 open_browser 在聊天小框里打开 embedUrl（YouTube 官方嵌入）或 watchUrl；hlsUrl 是官方公开 HLS 流。只能给这里列出的官方地址，不要编造其他直播地址。',
  };
}
