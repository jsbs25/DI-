/**
 * ONE AI 中心 · OSIRIS 风格公开数据工具（第二批九个，2026-12-03 Boss 点名）
 *
 * 只接免费公开数据源（2026-12-03 沙箱逐个真实请求实测）：
 * - weather_radar：RainViewer 公开雷达瓦片（免钥匙）+ Open-Meteo 当前降水（免钥匙）；
 * - public_camera：TfL JamCam（伦敦，免钥匙实测通）+ Caltrans CCTV（加州，免钥匙实测通）；
 * - satellite_pass：CelesTrak 公开 TLE（免钥匙）+ 服务端 SGP4 简化轨道推算（时间约数，已注明）；
 * - conflict_map：GDELT DOC 公开新闻事件（免钥匙，限流时降级）+ 维基百科「持续武装冲突列表」兜底；
 * - transit_arrivals：TfL 到站预测（伦敦，免钥匙实测通）+ BVG transport.rest（柏林，免钥匙实测通）；
 *   约旦本地无公开实时源，如实说明覆盖范围；
 * - prayer_times：Aladhan 公开 API（免钥匙），方法默认穆斯林世界联盟法（method=3），
 *   可用 env ONE_AI_PRAYER_METHOD 切换（Boss 后台开关层留参数，不做复杂 UI）；
 * - parcel_lookup：公开查询端点（菜鸟/17track）实测不可达时如实降级为官方查询入口，不编状态；
 *   单号只用于当次查询，不写任何长期记忆；
 * - nearby_places：OpenStreetMap Nominatim 地理编码 + Overpass 公开接口（免钥匙）；
 * - flight_price：Google Flights 公开页（只查不订）；服务端解析不到可靠价格时如实返回
 *   官方搜索链接由小框打开真页面看价，绝不编造价格。
 *
 * 铁律与第一批一致：只能转述工具真返回的数据；查不到/源挂了如实报错。
 * 开关：每工具一个（oneAiSwitches 登记，默认开；env=0 回滚）。付费调用 0。
 */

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

async function fetchText(url: string, timeoutMs = FETCH_TIMEOUT_MS, init?: RequestInit): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: ctrl.signal,
      headers: { 'User-Agent': 'ONE-AI-Center/1.0 (public data lookup)', ...(init?.headers || {}) },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// 地理编码（Nominatim，免钥匙；24h 缓存，别打爆免费源）
// ---------------------------------------------------------------------------

export interface GeoPlace {
  lat: number;
  lon: number;
  displayName: string;
}

const PLACE_ALIASES: Record<string, string> = {
  安曼: 'Amman, Jordan',
  约旦: 'Jordan',
  迪拜: 'Dubai',
  伊斯坦布尔: 'Istanbul',
  开罗: 'Cairo',
  利雅得: 'Riyadh',
  多哈: 'Doha',
  伦敦: 'London',
  柏林: 'Berlin',
  北京: 'Beijing',
  上海: 'Shanghai',
  广州: 'Guangzhou',
  兰州: 'Lanzhou',
  西宁: 'Xining',
  化隆: 'Hualong, Qinghai',
  麦加: 'Mecca',
  麦地那: 'Medina',
  耶路撒冷: 'Jerusalem',
  贝鲁特: 'Beirut',
  大马士革: 'Damascus',
  巴格达: 'Baghdad',
  纽约: 'New York',
  旧金山: 'San Francisco',
  洛杉矶: 'Los Angeles',
};

export async function geocodePlace(raw: string): Promise<GeoPlace | null> {
  const q = String(raw || '').trim();
  if (!q) return null;
  const key = `geo:${q.toLowerCase()}`;
  const cached = cacheGet<GeoPlace | null>(key, 24 * 3600_000);
  if (cached) return cached;
  const query = PLACE_ALIASES[q] || q;
  try {
    const data = (await fetchJson(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=1`,
    )) as Array<{ lat?: string; lon?: string; display_name?: string }>;
    const first = Array.isArray(data) ? data[0] : undefined;
    const lat = Number(first?.lat);
    const lon = Number(first?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      cacheSet(key, null);
      return null;
    }
    const place = { lat, lon, displayName: String(first?.display_name || q) };
    cacheSet(key, place);
    return place;
  } catch {
    return null;
  }
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// ---------------------------------------------------------------------------
// 1. 天气雷达（RainViewer + Open-Meteo 当前降水）
// ---------------------------------------------------------------------------

interface RainViewerMaps {
  host?: string;
  radar?: { past?: Array<{ time: number; path: string }>; nowcast?: Array<{ time: number; path: string }> };
}

export async function weatherRadarTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const placeRaw = String(args.place || args.city || '安曼').trim() || '安曼';
  try {
    const place = await geocodePlace(placeRaw);
    if (!place) {
      return { ok: false, error: `没找到「${placeRaw}」这个地方的坐标，换个地名试试。如实告诉用户没查到，不要编造。` };
    }
    let maps = cacheGet<RainViewerMaps>('rainviewer:maps', 5 * 60_000);
    if (!maps) {
      maps = (await fetchJson('https://api.rainviewer.com/public/weather-maps.json')) as RainViewerMaps;
      cacheSet('rainviewer:maps', maps);
    }
    const host = String(maps.host || 'https://tilecache.rainviewer.com');
    const past = Array.isArray(maps.radar?.past) ? maps.radar!.past! : [];
    const nowcast = Array.isArray(maps.radar?.nowcast) ? maps.radar!.nowcast! : [];
    const frames = [...past.slice(-6), ...nowcast.slice(0, 3)].map((f) => ({
      timeUtc: new Date(f.time * 1000).toISOString(),
      tileTemplate: `${host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`,
      forecast: nowcast.includes(f),
    }));
    if (!frames.length) {
      return { ok: false, error: '雷达数据源这次没返回帧。如实告诉用户没查到，不要编造雨势。' };
    }
    // 当前降水（Open-Meteo，免钥匙）——雨势判断只说这个数据支持的
    let precip: Record<string, unknown> | undefined;
    try {
      const om = (await fetchJson(
        `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=precipitation,rain,weather_code&timezone=auto`,
      )) as { current?: { precipitation?: number; rain?: number; time?: string } };
      if (om.current) {
        precip = {
          precipitationMm: om.current.precipitation,
          rainMm: om.current.rain,
          atLocalTime: om.current.time,
        };
      }
    } catch {
      precip = undefined;
    }
    const latest = frames[frames.length - 1];
    return {
      ok: true,
      source: 'RainViewer 公开雷达数据 + Open-Meteo 当前降水（均免钥匙）',
      place: place.displayName,
      lat: place.lat,
      lon: place.lon,
      currentPrecipitation: precip,
      latestFrameUtc: latest.timeUtc,
      osirisCard: {
        kind: 'radar',
        title: `${placeRaw} 天气雷达`,
        center: { lat: place.lat, lon: place.lon },
        zoom: 7,
        frames: frames.map((f) => ({ tileTemplate: f.tileTemplate, timeUtc: f.timeUtc, forecast: f.forecast })),
        sourceNote: 'RainViewer 公开雷达（动画为近一小时实测帧+短临预报帧）',
      },
      note:
        '小框里是真实雷达图（动画播放近一小时雨云移动）。雨势只能按 currentPrecipitation 的当前降水量说（单位毫米/小时量级），雷达图上没雨云就说现在没雨；不要编造未来几小时的预报。',
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `天气雷达数据源这次没拿到数据（${reason}）。如实告诉用户没查到，不要编造。` };
  }
}

// ---------------------------------------------------------------------------
// 2. 公开摄像头（TfL 伦敦 + Caltrans 加州）
// ---------------------------------------------------------------------------

interface CameraItem {
  name: string;
  lat?: number;
  lon?: number;
  imageUrl: string;
  source: string;
}

const CAMERA_CITIES: Array<{ aliases: string[]; label: string; kind: 'tfl' | 'caltrans'; districts?: number[] }> = [
  { aliases: ['伦敦', 'london'], label: '伦敦', kind: 'tfl' },
  { aliases: ['旧金山', 'san francisco', '奥克兰', 'oakland', '湾区'], label: '旧金山湾区', kind: 'caltrans', districts: [4] },
  { aliases: ['洛杉矶', 'los angeles'], label: '洛杉矶', kind: 'caltrans', districts: [7] },
  { aliases: ['圣地亚哥', 'san diego'], label: '圣地亚哥', kind: 'caltrans', districts: [11] },
  { aliases: ['萨克拉门托', 'sacramento'], label: '萨克拉门托', kind: 'caltrans', districts: [3] },
];

async function tflCameras(): Promise<CameraItem[]> {
  const cached = cacheGet<CameraItem[]>('cameras:tfl', 10 * 60_000);
  if (cached) return cached;
  const data = (await fetchJson('https://api.tfl.gov.uk/Place/Type/JamCam', LONG_TIMEOUT_MS)) as Array<{
    commonName?: string;
    lat?: number;
    lon?: number;
    additionalProperties?: Array<{ key?: string; value?: string }>;
  }>;
  const list: CameraItem[] = [];
  for (const p of Array.isArray(data) ? data : []) {
    const props = new Map((p.additionalProperties || []).map((x) => [String(x.key || ''), String(x.value || '')]));
    if (props.get('available') !== 'true') continue;
    const img = props.get('imageUrl');
    if (!img) continue;
    list.push({
      name: String(p.commonName || '伦敦交通摄像头'),
      lat: typeof p.lat === 'number' ? p.lat : undefined,
      lon: typeof p.lon === 'number' ? p.lon : undefined,
      imageUrl: img,
      source: 'TfL（伦敦交通局）公开摄像头',
    });
    if (list.length >= 60) break;
  }
  cacheSet('cameras:tfl', list);
  return list;
}

async function caltransCameras(districts: number[]): Promise<CameraItem[]> {
  const list: CameraItem[] = [];
  for (const d of districts) {
    const key = `cameras:caltrans:${d}`;
    let items = cacheGet<CameraItem[]>(key, 10 * 60_000);
    if (!items) {
      const data = (await fetchJson(`https://cwwp2.dot.ca.gov/data/d${d}/cctv/cctvStatusD${String(d).padStart(2, '0')}.json`, LONG_TIMEOUT_MS)) as {
        data?: Array<{ cctv?: { location?: { locationName?: string; latitude?: string; longitude?: string }; imageData?: { static?: { currentImageURL?: string } } } }>;
      };
      items = [];
      for (const row of Array.isArray(data?.data) ? data!.data! : []) {
        const c = row.cctv;
        const img = c?.imageData?.static?.currentImageURL;
        if (!img) continue;
        items.push({
          name: String(c?.location?.locationName || '加州交通摄像头'),
          lat: Number(c?.location?.latitude) || undefined,
          lon: Number(c?.location?.longitude) || undefined,
          imageUrl: img,
          source: 'Caltrans（加州交通厅）公开摄像头',
        });
        if (items.length >= 60) break;
      }
      cacheSet(key, items);
    }
    list.push(...items);
  }
  return list;
}

export async function publicCameraTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const cityRaw = String(args.city || args.place || '').trim();
  const supported = CAMERA_CITIES.map((c) => c.label).join('、');
  if (!cityRaw) {
    return { ok: false, error: `看摄像头需要给城市。目前接了公开源的城市：${supported}。` };
  }
  const city = CAMERA_CITIES.find((c) => c.aliases.some((a) => cityRaw.toLowerCase().includes(a) || a.includes(cityRaw.toLowerCase())));
  if (!city) {
    return {
      ok: false,
      error: `「${cityRaw}」没有接公开摄像头源。目前能看的城市：${supported}。如实告诉用户这个城市没有，不要编造画面。`,
    };
  }
  try {
    const cams = city.kind === 'tfl' ? await tflCameras() : await caltransCameras(city.districts || []);
    if (!cams.length) {
      return { ok: false, error: `${city.label}的公开摄像头源这次没返回可用画面。如实告诉用户没查到，不要编造。` };
    }
    const shown = cams.slice(0, 6);
    return {
      ok: true,
      source: shown[0].source,
      city: city.label,
      totalAvailable: cams.length,
      cameras: shown,
      osirisCard: {
        kind: 'cameras',
        title: `${city.label} 公开摄像头`,
        cameras: shown.map((c) => ({ name: c.name, imageUrl: c.imageUrl, source: c.source })),
        sourceNote: shown[0].source + '（公开图片，约每分钟更新；小框每 30 秒刷新）',
      },
      note: '这些是交通部门公开摄像头画面（图片非视频流）。只能说画面里能确认的（路名、来源），不要编造画面内容细节。',
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `摄像头数据源这次没拿到数据（${reason}）。如实告诉用户没查到，不要编造。` };
  }
}

// ---------------------------------------------------------------------------
// 3. 卫星过境（CelesTrak TLE + SGP4 简化推算）
// 简化模型：二体 Kepler + J2 长期项（升交点/近地点/平近点角漂移），不含短周期项。
// 低轨卫星位置误差分钟级、过境时刻误差约 1–2 分钟，回答时必须说「约」。
// ---------------------------------------------------------------------------

const SATELLITES: Record<string, { catnr: number; name: string }> = {
  国际空间站: { catnr: 25544, name: '国际空间站 ISS' },
  空间站: { catnr: 25544, name: '国际空间站 ISS' },
  iss: { catnr: 25544, name: '国际空间站 ISS' },
  中国空间站: { catnr: 48274, name: '中国空间站（天和核心舱）' },
  天宫: { catnr: 48274, name: '中国空间站（天和核心舱）' },
  tiangong: { catnr: 48274, name: '中国空间站（天和核心舱）' },
  哈勃: { catnr: 20580, name: '哈勃太空望远镜' },
  hubble: { catnr: 20580, name: '哈勃太空望远镜' },
};

interface TleElements {
  name: string;
  epochMs: number;
  inclinationDeg: number;
  raanDeg: number;
  eccentricity: number;
  argPerigeeDeg: number;
  meanAnomalyDeg: number;
  meanMotionRevPerDay: number;
}

function parseTle(name: string, l1: string, l2: string): TleElements | null {
  try {
    const epochYear2 = Number(l1.slice(18, 20));
    const epochDay = Number(l1.slice(20, 32));
    const year = epochYear2 < 57 ? 2000 + epochYear2 : 1900 + epochYear2;
    const epochMs = Date.UTC(year, 0, 1) + (epochDay - 1) * 86400_000;
    return {
      name,
      epochMs,
      inclinationDeg: Number(l2.slice(8, 16)),
      raanDeg: Number(l2.slice(17, 25)),
      eccentricity: Number(`0.${l2.slice(26, 33).trim()}`),
      argPerigeeDeg: Number(l2.slice(34, 42)),
      meanAnomalyDeg: Number(l2.slice(43, 51)),
      meanMotionRevPerDay: Number(l2.slice(52, 63)),
    };
  } catch {
    return null;
  }
}

const MU = 398600.8; // km^3/s^2
const RE = 6378.137; // km
const J2 = 1.08262668e-3;
const D2R = Math.PI / 180;

function gmstRad(dateMs: number): number {
  const jd = dateMs / 86400_000 + 2440587.5;
  const t = (jd - 2451545.0) / 36525;
  let g = 280.46061837 + 360.98564736629 * (jd - 2451545) + 0.000387933 * t * t - (t * t * t) / 38710000;
  g = ((g % 360) + 360) % 360;
  return g * D2R;
}

/** 推算卫星在某时刻的地心固连坐标（km）与星下点。 */
function propagate(el: TleElements, dateMs: number): { lat: number; lon: number; altKm: number; ecef: [number, number, number] } {
  const n0 = (el.meanMotionRevPerDay * 2 * Math.PI) / 86400; // rad/s
  const a = Math.cbrt(MU / (n0 * n0));
  const e = el.eccentricity;
  const i = el.inclinationDeg * D2R;
  const p = a * (1 - e * e);
  const dt = (dateMs - el.epochMs) / 1000;
  // J2 长期漂移率
  const raanDot = -1.5 * J2 * Math.pow(RE / p, 2) * n0 * Math.cos(i);
  const argpDot = 0.75 * J2 * Math.pow(RE / p, 2) * n0 * (5 * Math.cos(i) ** 2 - 1);
  const mDot = n0 + 0.75 * J2 * Math.pow(RE / p, 2) * Math.sqrt(1 - e * e) * n0 * (3 * Math.cos(i) ** 2 - 1);
  const raan = el.raanDeg * D2R + raanDot * dt;
  const argp = el.argPerigeeDeg * D2R + argpDot * dt;
  let M = (el.meanAnomalyDeg * D2R + mDot * dt) % (2 * Math.PI);
  if (M < 0) M += 2 * Math.PI;
  // Kepler 方程
  let E = M;
  for (let k = 0; k < 12; k++) E = E - (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
  const r = a * (1 - e * Math.cos(E));
  const u = argp + nu;
  const xEci = r * (Math.cos(raan) * Math.cos(u) - Math.sin(raan) * Math.sin(u) * Math.cos(i));
  const yEci = r * (Math.sin(raan) * Math.cos(u) + Math.cos(raan) * Math.sin(u) * Math.cos(i));
  const zEci = r * (Math.sin(u) * Math.sin(i));
  const g = gmstRad(dateMs);
  const x = Math.cos(g) * xEci + Math.sin(g) * yEci;
  const y = -Math.sin(g) * xEci + Math.cos(g) * yEci;
  const z = zEci;
  const lon = Math.atan2(y, x) / D2R;
  const lat = Math.atan2(z, Math.hypot(x, y)) / D2R;
  return { lat, lon, altKm: r - RE, ecef: [x, y, z] };
}

function lookAngles(obsLat: number, obsLon: number, ecef: [number, number, number]): { elevationDeg: number; azimuthDeg: number; rangeKm: number } {
  const la = obsLat * D2R;
  const lo = obsLon * D2R;
  const obs: [number, number, number] = [RE * Math.cos(la) * Math.cos(lo), RE * Math.cos(la) * Math.sin(lo), RE * Math.sin(la)];
  const dx = ecef[0] - obs[0];
  const dy = ecef[1] - obs[1];
  const dz = ecef[2] - obs[2];
  const south = Math.sin(la) * Math.cos(lo) * dx + Math.sin(la) * Math.sin(lo) * dy - Math.cos(la) * dz;
  const east = -Math.sin(lo) * dx + Math.cos(lo) * dy;
  const up = Math.cos(la) * Math.cos(lo) * dx + Math.cos(la) * Math.sin(lo) * dy + Math.sin(la) * dz;
  const range = Math.hypot(dx, dy, dz);
  const elevation = Math.asin(up / range) / D2R;
  let azimuth = Math.atan2(east, -south) / D2R;
  if (azimuth < 0) azimuth += 360;
  return { elevationDeg: elevation, azimuthDeg: azimuth, rangeKm: range };
}

function azimuthText(deg: number): string {
  const dirs = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
  return dirs[Math.round(deg / 45) % 8];
}

async function fetchTle(catnr: number): Promise<TleElements | null> {
  const key = `tle:${catnr}`;
  const cached = cacheGet<TleElements>(key, 6 * 3600_000);
  if (cached) return cached;
  const text = await fetchText(`https://celestrak.org/NORAD/elements/gp.php?CATNR=${catnr}&FORMAT=TLE`, LONG_TIMEOUT_MS);
  const lines = text.trim().split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const l1 = lines.find((s) => s.startsWith('1 '));
  const l2 = lines.find((s) => s.startsWith('2 '));
  if (!l1 || !l2) return null;
  const el = parseTle(lines[0] || '', l1, l2);
  if (el) cacheSet(key, el);
  return el;
}

export async function satellitePassTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const placeRaw = String(args.place || args.city || '安曼').trim() || '安曼';
  const satRaw = String(args.satellite || '国际空间站').trim() || '国际空间站';
  const satKey = Object.keys(SATELLITES).find((k) => satRaw.toLowerCase().includes(k.toLowerCase()) || k.toLowerCase().includes(satRaw.toLowerCase()));
  if (!satKey) {
    return { ok: false, error: `卫星「${satRaw}」不在常用表里。目前能查：国际空间站、中国空间站、哈勃望远镜。如实告诉用户，不要编造过境时间。` };
  }
  const sat = SATELLITES[satKey];
  try {
    const place = await geocodePlace(placeRaw);
    if (!place) return { ok: false, error: `没找到「${placeRaw}」的坐标，换个地名试试。不要编造。` };
    const el = await fetchTle(sat.catnr);
    if (!el) return { ok: false, error: '卫星轨道数据源这次没拿到数据。如实告诉用户没查到，不要编造过境时间。' };
    const now = Date.now();
    const current = propagate(el, now);
    // 扫未来 48 小时（30 秒步长）找仰角 >10° 的过境
    const passes: Array<{ startUtc: string; peakUtc: string; endUtc: string; maxElevationDeg: number; peakAzimuth: string }> = [];
    let inPass = false;
    let passStart = 0;
    let peakEl = -90;
    let peakT = 0;
    let peakAz = 0;
    for (let t = now; t <= now + 48 * 3600_000 && passes.length < 3; t += 30_000) {
      const pos = propagate(el, t);
      const look = lookAngles(place.lat, place.lon, pos.ecef);
      if (look.elevationDeg > 10) {
        if (!inPass) {
          inPass = true;
          passStart = t;
          peakEl = look.elevationDeg;
          peakT = t;
          peakAz = look.azimuthDeg;
        } else if (look.elevationDeg > peakEl) {
          peakEl = look.elevationDeg;
          peakT = t;
          peakAz = look.azimuthDeg;
        }
      } else if (inPass) {
        inPass = false;
        passes.push({
          startUtc: new Date(passStart).toISOString(),
          peakUtc: new Date(peakT).toISOString(),
          endUtc: new Date(t).toISOString(),
          maxElevationDeg: Math.round(peakEl),
          peakAzimuth: azimuthText(peakAz),
        });
      }
    }
    return {
      ok: true,
      source: 'CelesTrak 公开轨道数据（TLE）+ 服务端简化轨道推算',
      satellite: sat.name,
      place: place.displayName,
      currentPosition: {
        lat: Math.round(current.lat * 100) / 100,
        lon: Math.round(current.lon * 100) / 100,
        altitudeKm: Math.round(current.altKm),
        atUtc: new Date(now).toISOString(),
      },
      nextPasses: passes,
      osirisCard: {
        kind: 'markers',
        title: `${sat.name} · ${placeRaw}`,
        center: { lat: place.lat, lon: place.lon },
        zoom: 3,
        markers: [
          { lat: place.lat, lon: place.lon, label: placeRaw, kind: 'place' },
          { lat: current.lat, lon: current.lon, label: `${sat.name}（现在）`, kind: 'satellite' },
        ],
        sourceNote: 'CelesTrak 公开轨道数据，服务端简化推算（位置与时刻为约数）',
      },
      note:
        '过境时刻是简化轨道模型推算的约数（误差约 1–2 分钟），回答时必须带「约」字，并把 UTC 时间换算成用户当地时间再说（约旦 UTC+3）。只能转述这些数据，不要编造可见亮度等没有的数据。',
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `卫星数据源这次没拿到数据（${reason}）。如实告诉用户没查到，不要编造。` };
  }
}

// ---------------------------------------------------------------------------
// 4. 冲突区地图（GDELT 公开新闻事件 + 维基百科持续武装冲突列表兜底）
// 只陈述公开报道事实、注明来源与时间，不做立场判断；不编造战况。
// ---------------------------------------------------------------------------

/** 常见冲突涉及国家 → 中心坐标（地图标记用，公开地理常识坐标）。 */
const COUNTRY_CENTERS: Record<string, { lat: number; lon: number; zh: string }> = {
  Ukraine: { lat: 48.38, lon: 31.17, zh: '乌克兰' },
  Russia: { lat: 61.52, lon: 105.32, zh: '俄罗斯' },
  Israel: { lat: 31.05, lon: 34.85, zh: '以色列' },
  Palestine: { lat: 31.95, lon: 35.3, zh: '巴勒斯坦' },
  Gaza: { lat: 31.5, lon: 34.47, zh: '加沙' },
  Sudan: { lat: 12.86, lon: 30.22, zh: '苏丹' },
  Myanmar: { lat: 21.92, lon: 95.96, zh: '缅甸' },
  Syria: { lat: 34.8, lon: 38.99, zh: '叙利亚' },
  Yemen: { lat: 15.55, lon: 47.57, zh: '也门' },
  Somalia: { lat: 5.15, lon: 46.2, zh: '索马里' },
  Ethiopia: { lat: 9.14, lon: 40.49, zh: '埃塞俄比亚' },
  Mali: { lat: 17.57, lon: -4.0, zh: '马里' },
  'Burkina Faso': { lat: 12.24, lon: -1.56, zh: '布基纳法索' },
  Niger: { lat: 17.61, lon: 8.08, zh: '尼日尔' },
  Nigeria: { lat: 9.08, lon: 8.68, zh: '尼日利亚' },
  'DR Congo': { lat: -4.04, lon: 21.76, zh: '刚果（金）' },
  'Democratic Republic of the Congo': { lat: -4.04, lon: 21.76, zh: '刚果（金）' },
  Afghanistan: { lat: 33.94, lon: 67.71, zh: '阿富汗' },
  Pakistan: { lat: 30.38, lon: 69.35, zh: '巴基斯坦' },
  India: { lat: 20.59, lon: 78.96, zh: '印度' },
  Lebanon: { lat: 33.85, lon: 35.86, zh: '黎巴嫩' },
  Iraq: { lat: 33.22, lon: 43.68, zh: '伊拉克' },
  Libya: { lat: 26.34, lon: 17.23, zh: '利比亚' },
  Haiti: { lat: 18.97, lon: -72.29, zh: '海地' },
  Mexico: { lat: 23.63, lon: -102.55, zh: '墨西哥' },
  Colombia: { lat: 4.57, lon: -74.3, zh: '哥伦比亚' },
  Philippines: { lat: 12.88, lon: 121.77, zh: '菲律宾' },
  Mozambique: { lat: -17.27, lon: 35.53, zh: '莫桑比克' },
  Cameroon: { lat: 7.37, lon: 12.35, zh: '喀麦隆' },
  'Central African Republic': { lat: 6.61, lon: 20.94, zh: '中非共和国' },
  'South Sudan': { lat: 6.88, lon: 31.31, zh: '南苏丹' },
  Chad: { lat: 15.45, lon: 18.73, zh: '乍得' },
  Kenya: { lat: -0.02, lon: 37.91, zh: '肯尼亚' },
};

interface ConflictHotspot {
  label: string;
  country?: string;
  lat: number;
  lon: number;
  detail?: string;
}

async function gdeltHotspots(): Promise<{ hotspots: ConflictHotspot[]; articles: Array<{ title: string; url: string; dateUtc?: string; domain?: string }> } | null> {
  const cached = cacheGet<{ hotspots: ConflictHotspot[]; articles: Array<{ title: string; url: string; dateUtc?: string; domain?: string }> }>('conflict:gdelt', 30 * 60_000);
  if (cached) return cached;
  const data = (await fetchJson(
    'https://api.gdeltproject.org/api/v2/doc/doc?query=%22armed%20conflict%22%20sourcelang:english&mode=artlist&maxrecords=40&format=json&timespan=24h&sort=datedesc',
    LONG_TIMEOUT_MS,
  )) as { articles?: Array<{ title?: string; url?: string; seendate?: string; domain?: string; sourcecountry?: string }> };
  const articles = (Array.isArray(data?.articles) ? data!.articles! : [])
    .filter((a) => a.title && a.url)
    .slice(0, 12)
    .map((a) => ({
      title: String(a.title),
      url: String(a.url),
      dateUtc: a.seendate ? a.seendate.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/, '$1-$2-$3T$4:$5:$6Z') : undefined,
      domain: a.domain,
    }));
  if (!articles.length) return null;
  // 按标题里出现的国家名聚合热点（只标数据里真出现的，不推断）
  const counts = new Map<string, number>();
  for (const a of articles) {
    for (const country of Object.keys(COUNTRY_CENTERS)) {
      if (a.title.toLowerCase().includes(country.toLowerCase())) {
        counts.set(country, (counts.get(country) || 0) + 1);
      }
    }
  }
  const hotspots: ConflictHotspot[] = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([country, n]) => ({
      label: `${COUNTRY_CENTERS[country].zh}（近24h相关报道 ${n} 条）`,
      country,
      lat: COUNTRY_CENTERS[country].lat,
      lon: COUNTRY_CENTERS[country].lon,
    }));
  const out = { hotspots, articles };
  cacheSet('conflict:gdelt', out);
  return out;
}

async function wikipediaConflicts(): Promise<ConflictHotspot[] | null> {
  const cached = cacheGet<ConflictHotspot[]>('conflict:wikipedia', 6 * 3600_000);
  if (cached) return cached;
  const data = (await fetchJson(
    'https://en.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&titles=List%20of%20ongoing%20armed%20conflicts&format=json&formatversion=2',
    LONG_TIMEOUT_MS,
  )) as { query?: { pages?: Array<{ revisions?: Array<{ slots?: { main?: { content?: string } } }> }> } };
  const wikitext = data?.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content || '';
  if (!wikitext) return null;
  // 表格行里抓冲突名与涉及国家（只取能对上国家中心表的，标不上的不标）
  const hotspots: ConflictHotspot[] = [];
  const seen = new Set<string>();
  for (const country of Object.keys(COUNTRY_CENTERS)) {
    if (wikitext.includes(country) && !seen.has(country)) {
      seen.add(country);
      hotspots.push({
        label: `${COUNTRY_CENTERS[country].zh}（维基百科持续武装冲突列表涉及）`,
        country,
        lat: COUNTRY_CENTERS[country].lat,
        lon: COUNTRY_CENTERS[country].lon,
      });
    }
    if (hotspots.length >= 12) break;
  }
  if (hotspots.length) cacheSet('conflict:wikipedia', hotspots);
  return hotspots.length ? hotspots : null;
}

export async function conflictMapTool(_args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const fetchedAt = new Date().toISOString();
  try {
    let gdelt: Awaited<ReturnType<typeof gdeltHotspots>> = null;
    try {
      gdelt = await gdeltHotspots();
    } catch {
      gdelt = null; // GDELT 限流/不可达 → 降级维基百科口径
    }
    if (gdelt && gdelt.articles.length) {
      return {
        ok: true,
        source: 'GDELT 公开新闻事件数据（近 24 小时英文报道聚合）',
        fetchedAt,
        hotspots: gdelt.hotspots,
        recentReports: gdelt.articles.slice(0, 6),
        osirisCard: {
          kind: 'markers',
          title: '冲突热点（公开新闻报道）',
          center: { lat: 25, lon: 30 },
          zoom: 2,
          markers: gdelt.hotspots.map((h) => ({ lat: h.lat, lon: h.lon, label: h.label, kind: 'conflict' })),
          sourceNote: `GDELT 公开新闻聚合 · ${fetchedAt.slice(0, 16).replace('T', ' ')} UTC 拉取`,
        },
        note:
          '这是公开新闻报道的热点聚合，不是战况核实。只能转述 recentReports 里的标题与来源、注明时间和来源；不做立场判断、不推断伤亡数字、不编造战况。热点标记是按报道标题里出现的国家聚合的。',
      };
    }
    const wiki = await wikipediaConflicts();
    if (wiki && wiki.length) {
      return {
        ok: true,
        source: '维基百科「持续武装冲突列表」（GDELT 这次限流，降级口径）',
        fetchedAt,
        hotspots: wiki,
        osirisCard: {
          kind: 'markers',
          title: '持续武装冲突涉及地区（维基百科列表）',
          center: { lat: 25, lon: 30 },
          zoom: 2,
          markers: wiki.map((h) => ({ lat: h.lat, lon: h.lon, label: h.label, kind: 'conflict' })),
          sourceNote: `维基百科 List of ongoing armed conflicts · ${fetchedAt.slice(0, 16).replace('T', ' ')} UTC 拉取`,
        },
        note:
          'GDELT 这次被限流，降级为维基百科持续武装冲突列表涉及的国家。只能说「列表里涉及这些地区」，不要编造具体战况、伤亡或进展；不做立场判断。',
      };
    }
    return { ok: false, error: '冲突数据源这次都没拿到数据。如实告诉用户没查到，不要编造战况。' };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `冲突数据源这次没拿到数据（${reason}）。如实告诉用户没查到，不要编造。` };
  }
}

// ---------------------------------------------------------------------------
// 5. 火车公交实时到站（TfL 伦敦 + BVG 柏林；约旦本地无公开实时源）
// ---------------------------------------------------------------------------

interface TransitDeparture {
  line: string;
  direction?: string;
  platform?: string;
  whenUtc?: string;
  minutesAway?: number;
  delayMinutes?: number;
}

async function tflArrivals(stationQuery: string): Promise<{ station: string; departures: TransitDeparture[] } | { error: string }> {
  const search = (await fetchJson(
    `https://api.tfl.gov.uk/StopPoint/Search/${encodeURIComponent(stationQuery)}?modes=tube,bus,dlr,overground,elizabeth-line,tram`,
  )) as { matches?: Array<{ id?: string; name?: string }> };
  const match = Array.isArray(search?.matches) ? search.matches[0] : undefined;
  if (!match?.id) return { error: `伦敦没找到叫「${stationQuery}」的站。` };
  const arrivals = (await fetchJson(`https://api.tfl.gov.uk/StopPoint/${encodeURIComponent(match.id)}/Arrivals`)) as Array<{
    lineName?: string;
    destinationName?: string;
    platformName?: string;
    expectedArrival?: string;
    timeToStation?: number;
  }>;
  const departures = (Array.isArray(arrivals) ? arrivals : [])
    .sort((a, b) => (a.timeToStation || 0) - (b.timeToStation || 0))
    .slice(0, 8)
    .map((a) => ({
      line: String(a.lineName || ''),
      direction: a.destinationName,
      platform: a.platformName,
      whenUtc: a.expectedArrival,
      minutesAway: typeof a.timeToStation === 'number' ? Math.max(0, Math.round(a.timeToStation / 60)) : undefined,
    }));
  return { station: String(match.name || stationQuery), departures };
}

async function bvgDepartures(stationQuery: string): Promise<{ station: string; departures: TransitDeparture[] } | { error: string }> {
  const locs = (await fetchJson(
    `https://v6.bvg.transport.rest/locations?query=${encodeURIComponent(stationQuery)}&results=3&stops=true&addresses=false&poi=false`,
  )) as Array<{ id?: string; name?: string; type?: string }>;
  const stop = (Array.isArray(locs) ? locs : []).find((l) => l.type === 'stop' && l.id);
  if (!stop?.id) return { error: `柏林没找到叫「${stationQuery}」的站。` };
  const data = (await fetchJson(`https://v6.bvg.transport.rest/stops/${encodeURIComponent(stop.id)}/departures?duration=60&results=8`)) as {
    departures?: Array<{
      line?: { name?: string };
      direction?: string;
      platform?: string;
      when?: string;
      plannedWhen?: string;
      delay?: number;
    }>;
  };
  const now = Date.now();
  const departures = (Array.isArray(data?.departures) ? data!.departures! : []).map((d) => {
    const when = d.when || d.plannedWhen;
    return {
      line: String(d.line?.name || ''),
      direction: d.direction,
      platform: d.platform,
      whenUtc: when ? new Date(when).toISOString() : undefined,
      minutesAway: when ? Math.max(0, Math.round((new Date(when).getTime() - now) / 60000)) : undefined,
      delayMinutes: typeof d.delay === 'number' ? Math.round(d.delay / 60) : undefined,
    };
  });
  return { station: String(stop.name || stationQuery), departures };
}

export async function transitArrivalsTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const cityRaw = String(args.city || '').trim();
  const stationRaw = String(args.station || args.line || '').trim();
  const coverageNote = '目前接了公开实时源的城市：伦敦（地铁/公交）、柏林（地铁/电车/公交/城铁）。约旦本地（安曼）没有公开实时公交数据，查不了，如实说明。';
  if (!stationRaw) {
    return { ok: false, error: `查到站需要给站名（如「Oxford Circus」「Alexanderplatz」）。${coverageNote}` };
  }
  const isLondon = /伦敦|london/i.test(cityRaw) || (!cityRaw && /circus|oxford|piccadilly|victoria|waterloo|bank|kings cross/i.test(stationRaw));
  const isBerlin = /柏林|berlin/i.test(cityRaw) || (!cityRaw && /platz|bahnhof|strasse|straße/i.test(stationRaw));
  try {
    let result: { station: string; departures: TransitDeparture[] } | { error: string };
    let source: string;
    if (isBerlin) {
      result = await bvgDepartures(stationRaw);
      source = 'BVG（柏林交通公司）公开实时数据（transport.rest）';
    } else if (isLondon) {
      result = await tflArrivals(stationRaw);
      source = 'TfL（伦敦交通局）公开实时到站预测';
    } else if (cityRaw) {
      return { ok: false, error: `「${cityRaw}」没有公开实时公交/火车数据可查。${coverageNote}如实告诉用户，不要编造班次。` };
    } else {
      // 没给城市：先试伦敦，找不到再试柏林
      result = await tflArrivals(stationRaw);
      source = 'TfL（伦敦交通局）公开实时到站预测';
      if ('error' in result) {
        result = await bvgDepartures(stationRaw);
        source = 'BVG（柏林交通公司）公开实时数据（transport.rest）';
      }
    }
    if ('error' in result) {
      return { ok: false, error: `${result.error}${coverageNote}如实告诉用户没查到，不要编造班次。` };
    }
    if (!result.departures.length) {
      return { ok: false, error: `${result.station} 现在没有查到即将到站的车次（可能已停运或数据源暂无）。如实告诉用户，不要编造。` };
    }
    return {
      ok: true,
      source,
      station: result.station,
      departures: result.departures,
      osirisCard: {
        kind: 'list',
        title: `${result.station} · 实时到站`,
        rows: result.departures.map((d) => ({
          main: `${d.line}${d.direction ? ` → ${d.direction}` : ''}`,
          sub: [
            typeof d.minutesAway === 'number' ? (d.minutesAway <= 0 ? '即将到站' : `${d.minutesAway} 分钟后`) : '',
            d.platform || '',
            typeof d.delayMinutes === 'number' && d.delayMinutes > 0 ? `晚点 ${d.delayMinutes} 分钟` : '',
          ]
            .filter(Boolean)
            .join(' · '),
        })),
        sourceNote: source,
      },
      note: '这是交通部门公开实时预测。只能转述这些班次（时间是 UTC，换算当地时间再说）；没有的班次不要编。',
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `公交数据源这次没拿到数据（${reason}）。如实告诉用户没查到，不要编造班次。` };
  }
}

// ---------------------------------------------------------------------------
// 6. 礼拜时间（Aladhan 公开 API；方法默认 MWL=3，env ONE_AI_PRAYER_METHOD 可切换）
// ---------------------------------------------------------------------------

const PRAYER_METHODS: Record<number, string> = {
  0: 'Shia Ithna-Ansari',
  1: 'Karachi（卡拉奇）',
  2: 'ISNA（北美）',
  3: 'MWL（穆斯林世界联盟）',
  4: 'Makkah（麦加 Umm al-Qura）',
  5: 'Egyptian（埃及）',
  7: 'Tehran（德黑兰）',
  8: 'Gulf Region（海湾）',
  9: 'Kuwait（科威特）',
  10: 'Qatar（卡塔尔）',
  11: 'Singapore（新加坡）',
  12: 'France（法国）',
  13: 'Turkey（土耳其 Diyanet）',
  14: 'Russia（俄罗斯）',
  15: 'Moonsighting Committee',
  16: 'Dubai（迪拜）',
  17: 'JAKIM（马来西亚）',
  18: 'Tunisia（突尼斯）',
  19: 'Algeria（阿尔及利亚）',
  20: 'KEMENAG（印尼）',
  21: 'Morocco（摩洛哥）',
  22: 'Portugal（葡萄牙）',
  23: 'Jordan（约旦）',
};

function prayerMethod(): number {
  const raw = Number(process.env.ONE_AI_PRAYER_METHOD);
  return Number.isFinite(raw) && PRAYER_METHODS[raw] ? raw : 3;
}

export async function prayerTimesTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const placeRaw = String(args.place || args.city || '安曼').trim() || '安曼';
  const method = prayerMethod();
  try {
    const place = await geocodePlace(placeRaw);
    if (!place) return { ok: false, error: `没找到「${placeRaw}」的坐标，换个地名试试。不要编造礼拜时间。` };
    const key = `prayer:${place.lat.toFixed(3)},${place.lon.toFixed(3)}:${method}:${new Date().toISOString().slice(0, 10)}`;
    let data = cacheGet<{ timings: Record<string, string>; timezone: string; hijri?: string }>(key, 6 * 3600_000);
    if (!data) {
      const res = (await fetchJson(
        `https://api.aladhan.com/v1/timings?latitude=${place.lat}&longitude=${place.lon}&method=${method}`,
        LONG_TIMEOUT_MS,
      )) as {
        data?: {
          timings?: Record<string, string>;
          meta?: { timezone?: string };
          date?: { hijri?: { date?: string; month?: { en?: string }; year?: string } };
        };
      };
      const timings = res?.data?.timings;
      if (!timings) return { ok: false, error: '礼拜时间数据源这次没返回数据。如实告诉用户没查到，不要编造。' };
      const h = res.data?.date?.hijri;
      data = {
        timings,
        timezone: String(res.data?.meta?.timezone || 'UTC'),
        hijri: h ? `${h.date || ''} ${h.month?.en || ''} ${h.year || ''} AH`.trim() : undefined,
      };
      cacheSet(key, data);
    }
    const five: Array<{ name: string; zh: string; time: string }> = [
      { name: 'Fajr', zh: '晨礼', time: data.timings.Fajr },
      { name: 'Dhuhr', zh: '晌礼', time: data.timings.Dhuhr },
      { name: 'Asr', zh: '晡礼', time: data.timings.Asr },
      { name: 'Maghrib', zh: '昏礼', time: data.timings.Maghrib },
      { name: 'Isha', zh: '宵礼', time: data.timings.Isha },
    ].filter((p) => p.time);
    // 下一次礼拜（按当地时区算）
    let next: { zh: string; time: string; inMinutes: number } | undefined;
    try {
      const nowLocal = new Date(new Date().toLocaleString('en-US', { timeZone: data.timezone }));
      const nowMin = nowLocal.getHours() * 60 + nowLocal.getMinutes();
      for (const p of five) {
        const [h, m] = p.time.split(':').map(Number);
        const t = h * 60 + m;
        if (t > nowMin) {
          next = { zh: p.zh, time: p.time, inMinutes: t - nowMin };
          break;
        }
      }
      if (!next && five[0]) {
        const [h, m] = five[0].time.split(':').map(Number);
        next = { zh: five[0].zh, time: five[0].time, inMinutes: h * 60 + m + 1440 - nowMin };
      }
    } catch {
      next = undefined;
    }
    return {
      ok: true,
      source: 'Aladhan 公开礼拜时间 API（免钥匙）',
      place: place.displayName,
      method: PRAYER_METHODS[method],
      timezone: data.timezone,
      hijriDate: data.hijri,
      sunrise: data.timings.Sunrise,
      prayers: five,
      nextPrayer: next
        ? { name: next.zh, time: next.time, inAbout: next.inMinutes >= 60 ? `${Math.floor(next.inMinutes / 60)} 小时 ${next.inMinutes % 60} 分钟后` : `${next.inMinutes} 分钟后` }
        : undefined,
      osirisCard: {
        kind: 'list',
        title: `${placeRaw} 今日礼拜时间`,
        rows: [
          ...five.map((p) => ({ main: `${p.zh} ${p.name}`, sub: p.time })),
          ...(data.timings.Sunrise ? [{ main: '日出 Sunrise', sub: data.timings.Sunrise }] : []),
        ],
        sourceNote: `Aladhan · ${PRAYER_METHODS[method]} · 当地时间（${data.timezone}）`,
      },
      note: '时间是该地当地时间。只能转述这些时间；方法名要说清（默认穆斯林世界联盟法）。不要编造。',
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `礼拜时间数据源这次没拿到数据（${reason}）。如实告诉用户没查到，不要编造。` };
  }
}

// ---------------------------------------------------------------------------
// 7. 快递查询（公开端点实测不可达 → 诚实降级为官方查询入口；不存单号）
// ---------------------------------------------------------------------------

interface CarrierRule {
  name: string;
  test: RegExp;
  url: (num: string) => string;
}

const CARRIERS: CarrierRule[] = [
  { name: 'DHL', test: /^\d{10,11}$/, url: (n) => `https://www.dhl.com/global-en/home/tracking.html?tracking-id=${n}` },
  { name: 'UPS', test: /^1Z[0-9A-Z]{16}$/i, url: (n) => `https://www.ups.com/track?tracknum=${n}` },
  { name: 'FedEx', test: /^\d{12,15}$/, url: (n) => `https://www.fedex.com/fedextrack/?trknbr=${n}` },
  { name: '中国邮政/EMS（万国邮联格式）', test: /^[A-Z]{2}\d{9}[A-Z]{2}$/i, url: (n) => `https://www.ems.com.cn/queryList` },
  { name: '顺丰', test: /^SF\d{12,}$/i, url: (n) => `https://www.sf-express.com/chn/sc/dynamic_function/waybill/#search/bill-number/${n}` },
  { name: '云途/YunExpress', test: /^YT\d{16}$/i, url: (n) => `https://www.yuntrack.com/parcelTracking?id=${n}` },
  { name: 'Aramex', test: /^\d{10,12}$/, url: (n) => `https://www.aramex.com/track/results?ShipmentNumber=${n}` },
];

async function tryPublicTracking(num: string): Promise<Array<{ time?: string; text: string }> | null> {
  // 菜鸟全球公开端点（2026-12-03 沙箱实测已跳转首页，大概率不可达；仍尝试，失败即降级）
  try {
    const data = (await fetchJson(`https://global.cainiao.com/global/detail.json?mailNoList=${encodeURIComponent(num)}&lang=en`, 10_000)) as {
      data?: Array<{ latestTrackingInfo?: { desc?: string; time?: string }; section1?: { detailList?: Array<{ desc?: string; time?: string }> } }>;
    };
    const first = Array.isArray(data?.data) ? data!.data![0] : undefined;
    const list = first?.section1?.detailList;
    if (Array.isArray(list) && list.length) {
      return list.slice(0, 8).map((d) => ({ time: d.time, text: String(d.desc || '') })).filter((d) => d.text);
    }
    if (first?.latestTrackingInfo?.desc) {
      return [{ time: first.latestTrackingInfo.time, text: String(first.latestTrackingInfo.desc) }];
    }
    return null;
  } catch {
    return null;
  }
}

export async function parcelLookupTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const num = String(args.trackingNumber || args.number || '').trim().replace(/\s+/g, '');
  if (!num || num.length < 6 || num.length > 40) {
    return { ok: false, error: '查快递需要给出完整的快递单号。' };
  }
  // 单号只用于当次查询：不写记忆、不落库、不回显到长期记录。
  const events = await tryPublicTracking(num);
  const carrier = CARRIERS.find((c) => c.test.test(num));
  if (events && events.length) {
    return {
      ok: true,
      source: '菜鸟全球公开查询端点',
      trackingNumber: num,
      carrier: carrier?.name,
      events,
      osirisCard: {
        kind: 'list',
        title: `快递 ${num}`,
        rows: events.map((e) => ({ main: e.text, sub: e.time || '' })),
        sourceNote: '菜鸟全球公开查询',
      },
      note: '只能转述这些物流节点；没有的节点不要编。',
    };
  }
  const links = [
    ...(carrier ? [{ name: `${carrier.name} 官方查询`, url: carrier.url(num) }] : []),
    { name: '17track 全球查询', url: `https://t.17track.net/en#nums=${num}` },
    { name: '菜鸟全球查询', url: `https://global.cainiao.com/newDetail.htm?mailNoList=${num}` },
  ];
  return {
    ok: false,
    error:
      '公开查询端点这次没拿到实时物流状态（免钥匙端点不可达）。如实告诉用户：没查到实时状态，可以用 open_browser 在小框里打开下面的官方查询页看。绝不编造物流状态。',
    trackingNumber: num,
    carrierGuess: carrier?.name,
    officialLinks: links,
    osirisCard: {
      kind: 'links',
      title: `快递 ${num} 官方查询入口`,
      links: links.map((l) => ({ name: l.name, url: l.url })),
      sourceNote: '免钥匙公开端点不可达，降级为官方查询页',
    },
  };
}

// ---------------------------------------------------------------------------
// 8. 附近查找（Nominatim + Overpass 公开接口）
// ---------------------------------------------------------------------------

const NEARBY_CATEGORIES: Record<string, { tags: string; zh: string }> = {
  mosque: { tags: '["amenity"="place_of_worship"]["religion"="muslim"]', zh: '清真寺' },
  pharmacy: { tags: '["amenity"="pharmacy"]', zh: '药店' },
  hospital: { tags: '["amenity"="hospital"]', zh: '医院' },
  clinic: { tags: '["amenity"="clinic"]', zh: '诊所' },
  charging: { tags: '["amenity"="charging_station"]', zh: '充电桩' },
  fuel: { tags: '["amenity"="fuel"]', zh: '加油站' },
  supermarket: { tags: '["shop"="supermarket"]', zh: '超市' },
  restaurant: { tags: '["amenity"="restaurant"]', zh: '餐馆' },
  cafe: { tags: '["amenity"="cafe"]', zh: '咖啡馆' },
  atm: { tags: '["amenity"="atm"]', zh: 'ATM' },
  bank: { tags: '["amenity"="bank"]', zh: '银行' },
  parking: { tags: '["amenity"="parking"]', zh: '停车场' },
  hotel: { tags: '["tourism"="hotel"]', zh: '酒店' },
  school: { tags: '["amenity"="school"]', zh: '学校' },
};

const CATEGORY_ALIASES: Record<string, string> = {
  清真寺: 'mosque', mosque: 'mosque', مسجد: 'mosque',
  药店: 'pharmacy', 药房: 'pharmacy', pharmacy: 'pharmacy',
  医院: 'hospital', hospital: 'hospital',
  诊所: 'clinic', clinic: 'clinic',
  充电桩: 'charging', 充电站: 'charging', charging: 'charging',
  加油站: 'fuel', fuel: 'fuel', 'gas station': 'fuel',
  超市: 'supermarket', supermarket: 'supermarket',
  餐馆: 'restaurant', 餐厅: 'restaurant', restaurant: 'restaurant',
  咖啡馆: 'cafe', 咖啡: 'cafe', cafe: 'cafe',
  atm: 'atm', 取款机: 'atm',
  银行: 'bank', bank: 'bank',
  停车场: 'parking', parking: 'parking',
  酒店: 'hotel', hotel: 'hotel',
  学校: 'school', school: 'school',
};

async function overpassQuery(query: string): Promise<Array<{ lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }>> {
  const endpoints = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  let lastErr: unknown = null;
  for (const ep of endpoints) {
    try {
      const data = (await fetchJson(ep, LONG_TIMEOUT_MS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
      })) as { elements?: Array<{ lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }> };
      return Array.isArray(data?.elements) ? data!.elements! : [];
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Overpass 不可达');
}

export async function nearbyPlacesTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const placeRaw = String(args.place || args.city || '').trim();
  const catRaw = String(args.category || '').trim();
  const catKey = CATEGORY_ALIASES[catRaw.toLowerCase()] || CATEGORY_ALIASES[catRaw] || '';
  const cat = NEARBY_CATEGORIES[catKey];
  if (!cat) {
    return { ok: false, error: `类别「${catRaw}」不在支持表里。能查：清真寺、药店、医院、诊所、充电桩、加油站、超市、餐馆、咖啡馆、ATM、银行、停车场、酒店、学校。` };
  }
  if (!placeRaw) return { ok: false, error: '查附近需要给地名（如「安曼」）。' };
  try {
    const place = await geocodePlace(placeRaw);
    if (!place) return { ok: false, error: `没找到「${placeRaw}」的坐标，换个地名试试。不要编造地点。` };
    const radius = 3000;
    const query = `[out:json][timeout:30];(node${cat.tags}(around:${radius},${place.lat},${place.lon});way${cat.tags}(around:${radius},${place.lat},${place.lon}););out center 15;`;
    const elements = await overpassQuery(query);
    const places = elements
      .map((el) => {
        const lat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
        const lon = typeof el.lon === 'number' ? el.lon : el.center?.lon;
        if (typeof lat !== 'number' || typeof lon !== 'number') return null;
        const name = el.tags?.['name:zh'] || el.tags?.name || el.tags?.['name:en'] || el.tags?.['name:ar'] || cat.zh;
        return {
          name,
          lat,
          lon,
          distanceKm: Math.round(haversineKm(place.lat, place.lon, lat, lon) * 10) / 10,
          address: [el.tags?.['addr:street'], el.tags?.['addr:housenumber']].filter(Boolean).join(' ') || undefined,
        };
      })
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, 10);
    if (!places.length) {
      return { ok: false, error: `${placeRaw} 周边 3 公里内没在 OpenStreetMap 里找到${cat.zh}（可能地图数据没收录）。如实告诉用户没查到，不要编造。` };
    }
    return {
      ok: true,
      source: 'OpenStreetMap（Nominatim + Overpass 公开接口）',
      place: place.displayName,
      category: cat.zh,
      places,
      osirisCard: {
        kind: 'markers',
        title: `${placeRaw} 附近的${cat.zh}`,
        center: { lat: place.lat, lon: place.lon },
        zoom: 13,
        markers: [
          { lat: place.lat, lon: place.lon, label: placeRaw, kind: 'place' },
          ...places.map((p) => ({ lat: p.lat, lon: p.lon, label: `${p.name}（${p.distanceKm}km）`, kind: 'poi' })),
        ],
        rows: places.map((p) => ({ main: p.name, sub: `${p.distanceKm} 公里${p.address ? ` · ${p.address}` : ''}` })),
        sourceNote: '© OpenStreetMap contributors（Overpass 公开接口）',
      },
      note: '只能转述这些地点和距离；地图没收录的不等于不存在，可以如实说「地图上查到的有这些」。不要编造营业时间、电话等没有的数据。',
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `附近查找数据源这次没拿到数据（${reason}）。如实告诉用户没查到，不要编造。` };
  }
}

// ---------------------------------------------------------------------------
// 9. 机票比价（Google Flights 公开页，只查不订；解析不到可靠价格就如实给官方页）
// ---------------------------------------------------------------------------

const CITY_IATA: Record<string, string> = {
  安曼: 'AMM', 迪拜: 'DXB', 阿布扎比: 'AUH', 多哈: 'DOH', 伊斯坦布尔: 'IST', 开罗: 'CAI',
  利雅得: 'RUH', 吉达: 'JED', 贝鲁特: 'BEY', 科威特: 'KWI', 马斯喀特: 'MCT',
  北京: 'BJS', 上海: 'SHA', 广州: 'CAN', 兰州: 'LHW', 乌鲁木齐: 'URC', 西宁: 'XNN',
  伦敦: 'LON', 法兰克福: 'FRA', 纽约: 'NYC', 吉隆坡: 'KUL', 新加坡: 'SIN', 曼谷: 'BKK',
};

function cityToIata(raw: string): string {
  const s = String(raw || '').trim();
  if (/^[A-Za-z]{3}$/.test(s)) return s.toUpperCase();
  return CITY_IATA[s] || s;
}

export async function flightPriceTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const fromRaw = String(args.from || args.origin || '').trim();
  const toRaw = String(args.to || args.destination || '').trim();
  const dateRaw = String(args.date || '').trim();
  if (!fromRaw || !toRaw) {
    return { ok: false, error: '查机票需要给出出发城市和到达城市（如「安曼到伊斯坦布尔」），日期可选。' };
  }
  const from = cityToIata(fromRaw);
  const to = cityToIata(toRaw);
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw);
  const q = `Flights from ${from} to ${to}${dateOk ? ` on ${dateRaw}` : ''}`;
  const searchUrl = `https://www.google.com/travel/flights?q=${encodeURIComponent(q)}`;
  const queriedAt = new Date().toISOString();
  // 尝试服务端抓取并解析价格：Google Flights 是 JS 应用，解析不可靠时绝不硬报。
  let prices: string[] = [];
  try {
    const html = await fetchText(searchUrl, 15_000, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
        'Accept-Language': 'en-US',
      },
    });
    // 只认带货币单位的明确价格模式，认不准就当没解析到
    const found = html.match(/(?:US\$|USD|JOD|CNY|¥|￥)\s?\d{2,5}(?:\.\d{2})?/g) || [];
    prices = [...new Set(found.map((s) => s.replace(/\s+/g, ' ')))].slice(0, 8);
  } catch {
    prices = [];
  }
  if (prices.length) {
    return {
      ok: true,
      source: 'Google Flights 公开页面（服务端抓取解析）',
      queriedAt,
      from: fromRaw,
      to: toRaw,
      date: dateOk ? dateRaw : undefined,
      pricesFoundOnPage: prices,
      searchUrl,
      osirisCard: {
        kind: 'links',
        title: `${fromRaw} → ${toRaw} 机票（Google Flights）`,
        links: [{ name: '在 Google Flights 看实时价格与航班', url: searchUrl }],
        sourceNote: `Google Flights 公开页 · 查询时间 ${queriedAt.slice(0, 16).replace('T', ' ')} UTC`,
      },
      note:
        'pricesFoundOnPage 是页面上抓到的价格字样（未经逐航班核对，只能说「页面上出现这些价格」）。准确的航班号/时刻/价格以打开 Google Flights 页面为准；用 open_browser 在小框里打开 searchUrl 让用户看真页面。绝不编造航班号和价格。只查不订。',
    };
  }
  return {
    ok: false,
    error:
      'Google Flights 页面服务端解析不到可靠价格（JS 应用）。如实告诉用户：价格要打开官方页面看，已准备好链接，用 open_browser 在小框里打开 searchUrl。绝不编造价格。',
    from: fromRaw,
    to: toRaw,
    date: dateOk ? dateRaw : undefined,
    searchUrl,
    queriedAt,
    osirisCard: {
      kind: 'links',
      title: `${fromRaw} → ${toRaw} 机票（Google Flights）`,
      links: [{ name: '在 Google Flights 看实时价格与航班', url: searchUrl }],
      sourceNote: `Google Flights 公开页 · 查询时间 ${queriedAt.slice(0, 16).replace('T', ' ')} UTC`,
    },
  };
}

// ---------------------------------------------------------------------------
// 小框卡片记忆：文字通道 agent_step 不带工具结果，前端凭此接口取最近一张卡
// （与航班地图 lastFlightQuery 同口径：公开数据载荷，无个人信息；30 分钟过期）
// ---------------------------------------------------------------------------

const lastCardByUser = new Map<string, { at: number; card: Record<string, unknown> }>();
const CARD_TTL_MS = 30 * 60_000;

export function rememberOsirisCard(userKey: string, card: Record<string, unknown>): void {
  if (!card || typeof card !== 'object') return;
  if (lastCardByUser.size > 500) lastCardByUser.clear();
  const entry = { at: Date.now(), card };
  if (userKey) lastCardByUser.set(userKey, entry);
  lastCardByUser.set('__last__', entry);
}

export function getLastOsirisCard(userKey: string): Record<string, unknown> | null {
  const hit = lastCardByUser.get(userKey) || lastCardByUser.get('__last__');
  if (!hit || Date.now() - hit.at > CARD_TTL_MS) return null;
  return hit.card;
}

/** 从工具结果里取小框卡片载荷（没有则 null）。 */
export function cardFromResult(result: Record<string, unknown>): Record<string, unknown> | null {
  const card = (result as { osirisCard?: unknown }).osirisCard;
  return card && typeof card === 'object' ? (card as Record<string, unknown>) : null;
}
