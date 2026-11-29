import crypto from 'node:crypto';
import { DOMParser } from '@xmldom/xmldom';
import {
  decodeHtmlBuffer,
  parseSafePublicUrlSync,
  readResponseBufferWithLimit,
  safePublicFetch,
} from './urlSafety.ts';

export interface VodSourceDef {
  id: string;
  name: string;
  url: string;
  isAdult: boolean;
}

export interface LiveSourceDef {
  id: string;
  name: string;
  url: string;
}

export interface VodEpisode {
  name: string;
  url: string;
  playKind: 'hls' | 'mp4' | 'iframe';
  proxyUrl?: string;
}

export interface VodPlayGroup {
  groupName: string;
  episodes: VodEpisode[];
}

export interface VodSearchItem {
  vodId: string;
  sourceId: string;
  sourceName: string;
  title: string;
  pic: string;
  remarks: string;
  year: string;
  area: string;
  typeName: string;
  actor: string;
  director: string;
  blurb: string;
  updatedAt: string;
  playGroups?: VodPlayGroup[];
}

export interface LiveChannelItem {
  id: string;
  name: string;
  group: string;
  logo: string;
  url: string;
  proxyUrl: string;
  sourceId: string;
  sourceName: string;
}

/**
 * Complete VOD source list imported from libretv-sources_6240b812.json (all 86 APIs).
 * Server-side allowlist prevents arbitrary-URL fetching.
 */
export const VOD_SOURCES: VodSourceDef[] = [
  { id: 'vod_01', name: '暴风资源', url: 'https://bfzyapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_02', name: '非凡资源', url: 'https://cj.ffzyapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_03', name: '量子资源', url: 'https://cj.lziapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_04', name: '无尽资源', url: 'https://api.wujinapi.me/api.php/provide/vod', isAdult: false },
  { id: 'vod_05', name: '优酷资源', url: 'https://api.ukuapi88.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_06', name: '光速资源', url: 'https://api.guangsuapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_07', name: '如意资源', url: 'https://cj.rycjapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_08', name: '极速资源', url: 'https://jszyapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_09', name: '新狼资源', url: 'https://api.xinlangapi.com/xinlangapi.php/provide/vod', isAdult: false },
  { id: 'vod_10', name: '电影天堂', url: 'https://caiji.dyttzyapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_11', name: '360资源', url: 'https://360zy.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_12', name: '紅牛資源', url: 'http://hongniuzy2.com/api.php/provide/vod/from/hnm3u8', isAdult: false },
  { id: 'vod_13', name: '量子資源(lzm3u8)', url: 'http://cj.lziapi.com/api.php/provide/vod/from/lzm3u8', isAdult: false },
  { id: 'vod_14', name: '開放電影', url: 'http://vod-demo.onrender.com/pubdovod.php', isAdult: false },
  { id: 'vod_15', name: '优质资源库', url: 'http://api.1080zyku.com/inc/api.php/provide/vod', isAdult: false },
  { id: 'vod_16', name: '39影視', url: 'http://39kan.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_17', name: '天堂资源', url: 'http://vipmv.cc/api.php/provide/vod', isAdult: false },
  { id: 'vod_18', name: '乐活影视', url: 'http://lehootv.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_19', name: '唐人街', url: 'http://tangrenjie.tv/api.php/provide/vod', isAdult: false },
  { id: 'vod_20', name: '酷点资源', url: 'http://api.kuapi.cc/api.php/provide/vod', isAdult: false },
  { id: 'vod_21', name: '卧龙资源', url: 'http://collect.wolongzyw.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_22', name: '酷点资源(kudian10)', url: 'http://kudian10.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_23', name: '唐人街(XML)', url: 'http://tangrenjie.tv/api.php/provide/vod/at/xm', isAdult: false },
  { id: 'vod_24', name: '森林资源', url: 'http://slapibf.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_25', name: '影库资源网', url: 'http://api.ykapi.net/api.php/provide/vod', isAdult: false },
  { id: 'vod_26', name: '快车资源', url: 'http://caiji.kczyapi.com/api.php/provide/vod/from/kcm3u8', isAdult: false },
  { id: 'vod_27', name: '探探资源', url: 'http://apittzy.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_28', name: '閃電資源(sdm3u8)', url: 'http://sdzyapi.com/api.php/provide/vod/from/sdm3u8', isAdult: false },
  { id: 'vod_29', name: '金鹰资源', url: 'http://jyzyapi.com/provide/vod/from/jinyingm3u8', isAdult: false },
  { id: 'vod_30', name: '光速资源(gsm3u8)', url: 'http://api.guangsuapi.com/api.php/provide/vod/from/gsm3u8', isAdult: false },
  { id: 'vod_31', name: '奥斯卡资源网', url: 'http://aosikazy.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_32', name: '老鸭资源采集', url: 'http://api.apilyzy.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_33', name: 'U酷资源', url: 'http://api.ukuapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_34', name: '北斗星资源', url: 'http://m3u8.bdxzyapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_35', name: '樱花资源网', url: 'http://m3u8.apiyhzy.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_36', name: '酷点资源(备用)', url: 'http://api.kuapi.cc/api.php/provide/vod', isAdult: false },
  { id: 'vod_37', name: '闪电资源', url: 'http://sdzyapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_38', name: '飞速资源', url: 'http://feisuzy.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_39', name: '快播资源', url: 'http://www.kuaibozy.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_40', name: '百度资源', url: 'http://api.apibdzy.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_41', name: '艾旦影视', url: 'http://lovedan.net/api.php/provide/vod', isAdult: false },
  { id: 'vod_42', name: '飘花电影', url: 'http://www.zzrhgg.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_43', name: '网民电影', url: 'http://prinevillesda.org/api.php/provide/vod', isAdult: false },
  { id: 'vod_44', name: '丝袜资源', url: 'http://siwazyw.cc/api.php/provide/vod', isAdult: false },
  { id: 'vod_45', name: '天空資源', url: 'http://m3u8.tiankongapi.com/api.php/provide/vod/from/tkm3u8', isAdult: false },
  { id: 'vod_46', name: '海外看資源', url: 'http://haiwaikan.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_47', name: '海外看|点播', url: 'https://haiwaikan.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_48', name: '360|点播', url: 'https://360zy.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_49', name: '黑木耳|点播', url: 'https://www.heimuer.tv/api.php/provide/vod', isAdult: false },
  { id: 'vod_50', name: '刺桐|点播', url: 'http://ys9.cttv.vip/api.php/provide/vod/', isAdult: false },
  { id: 'vod_51', name: '官网|点播', url: 'http://gwcms.cttv.vip/api.php/provide/vod/', isAdult: false },
  { id: 'vod_52', name: '业余|点播', url: 'https://yyff.540734621.xyz/api.php/provide/vod/', isAdult: false },
  { id: 'vod_53', name: '华为吧|点播', url: 'https://hw8.live/api.php/provide/vod/', isAdult: false },
  { id: 'vod_54', name: '小黄人|点播', url: 'https://iqyi.xiaohuangrentv.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_55', name: '牛牛|点播', url: 'https://api.niuniuzy.me/api.php/provide/vod/', isAdult: false },
  { id: 'vod_56', name: '丫丫|点播', url: 'https://cj.yayazy.net/api.php/provide/vod/', isAdult: false },
  { id: 'vod_57', name: 'U酷|点播', url: 'https://api.ukuapi.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_58', name: '豪华|点播', url: 'https://hhzyapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_59', name: '极速|点播', url: 'https://jszyapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_60', name: '四九|点播', url: 'https://49zyw.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_61', name: '索尼|点播', url: 'https://suoniapi.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_62', name: 'ikun|点播', url: 'https://ikunzyapi.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_63', name: '非凡|点播', url: 'http://cj.ffzyapi.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_64', name: '量子|点播', url: 'https://cj.lziapi.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_65', name: '暴风|点播', url: 'https://bfzyapi.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_66', name: '红牛|点播', url: 'https://www.hongniuzy2.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_67', name: '飞速|点播', url: 'https://www.feisuzyapi.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_68', name: '快看|点播', url: 'https://www.kuaikan-api.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_69', name: '熊掌|点播', url: 'https://xzcjz.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_70', name: '快车|点播', url: 'https://caiji.kczyapi.com/api.php/provide/vod/from/kcm3u8/', isAdult: false },
  { id: 'vod_71', name: '闪电|点播', url: 'http://sdzyapi.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_72', name: '樱花|点播', url: 'https://m3u8.apiyhzy.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_73', name: '卧龙|点播', url: 'https://collect.wolongzyw.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_74', name: '飘花|点播', url: 'http://www.ahjiuman.com/api.php/provide/vod/at/json', isAdult: false },
  { id: 'vod_75', name: '天翼|点播', url: 'https://www.911ysw.top/tianyi.php/provide/vod/', isAdult: false },
  { id: 'vod_76', name: '虎牙|点播', url: 'https://www.huyaapi.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_77', name: '百度|点播', url: 'https://api.apibdzy.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_78', name: '飘零|点播', url: 'https://p2100.net/api.php/provide/vod/', isAdult: false },
  { id: 'vod_79', name: '无尽|点播', url: 'https://api.wujinapi.me/api.php/provide/vod/', isAdult: false },
  { id: 'vod_80', name: '速博|点播', url: 'https://subocaiji.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_81', name: '魔都|点播', url: 'https://caiji.moduapi.cc/api.php/provide/vod/', isAdult: false },
  { id: 'vod_82', name: '最大|点播', url: 'http://zuidazy.me/api.php/provide/vod/', isAdult: false },
  { id: 'vod_83', name: '奇虎|点播', url: 'https://caiji.qhzyapi.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_84', name: '火狐|点播', url: 'https://hhzyapi.com/api.php/provide/vod/', isAdult: false },
  { id: 'vod_85', name: '新浪|点播', url: 'https://api.xinlangapi.com/xinlangapi.php/provide/vod/', isAdult: false },
  { id: 'vod_86', name: '快云|点播', url: 'https://www.kuaiyunzy.com/api.php/provide/vod/', isAdult: false },
];

export const LIVE_IPTV_SOURCES: LiveSourceDef[] = [
  {
    id: 'live_01',
    name: '★4K专区 (3台·ffmpeg实测3840x2160)',
    url: 'https://gist.githubusercontent.com/yifanwang-yet/c2c9263066c0c5d20f50ce9b31d40e7e/raw/libretv-4k.m3u',
  },
  {
    id: 'live_02',
    name: 'zbds IPTV4 (521台·带台标EPG)',
    url: 'https://live.zbds.top/tv/iptv4.m3u',
  },
  {
    id: 'live_03',
    name: 'vbskycn IPTV4 (6小时自动更新)',
    url: 'https://gh-proxy.com/raw.githubusercontent.com/vbskycn/iptv/refs/heads/master/tv/iptv4.m3u',
  },
  {
    id: 'live_04',
    name: 'iptv-org 中国大陆 (507台·含4K条目)',
    url: 'https://raw.githubusercontent.com/iptv-org/iptv/master/streams/cn.m3u',
  },
  {
    id: 'live_05',
    name: 'aptv 综合源 (含卫视4K条目)',
    url: 'https://raw.githubusercontent.com/Kimentanm/aptv/master/m3u/iptv.m3u',
  },
  {
    id: 'live_06',
    name: 'YanG 综合源 (123台)',
    url: 'https://raw.githubusercontent.com/YanG-1989/m3u/main/Gather.m3u',
  },
];

const VOD_SOURCE_BY_ID = new Map(VOD_SOURCES.map((s) => [s.id, s]));
const LIVE_SOURCE_BY_ID = new Map(LIVE_IPTV_SOURCES.map((s) => [s.id, s]));

// In-memory HMAC secret for signing server-proxied HLS/media stream URLs so the proxy cannot be abused for arbitrary URLs
const STREAM_PROXY_KEY = process.env.VOD_PROXY_SECRET?.trim()
  ? crypto.createHash('sha256').update(process.env.VOD_PROXY_SECRET.trim()).digest()
  : crypto.randomBytes(32);

const STREAM_TOKEN_TTL_SEC = 4 * 3600;

export function signProxyStreamUrl(rawUrl: string): string {
  const safe = parseSafePublicUrlSync(rawUrl, { allowHttp: true });
  if (!safe) return '';
  const u = Buffer.from(safe.toString(), 'utf8').toString('base64url');
  const exp = String(Math.floor(Date.now() / 1000) + STREAM_TOKEN_TTL_SEC);
  const sig = crypto
    .createHmac('sha256', STREAM_PROXY_KEY)
    .update(`${u}.${exp}`)
    .digest('base64url');
  return `/api/vod/stream?u=${encodeURIComponent(u)}&exp=${encodeURIComponent(exp)}&sig=${encodeURIComponent(sig)}`;
}

export function verifyProxyStreamToken(uRaw: unknown, expRaw: unknown, sigRaw: unknown): string | null {
  if (typeof uRaw !== 'string' || typeof expRaw !== 'string' || typeof sigRaw !== 'string') return null;
  if (!uRaw || !expRaw || !sigRaw || uRaw.length > 6000) return null;
  const expNum = Number(expRaw);
  if (!Number.isFinite(expNum) || expNum < Math.floor(Date.now() / 1000)) return null;
  const expected = crypto
    .createHmac('sha256', STREAM_PROXY_KEY)
    .update(`${uRaw}.${expRaw}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sigRaw, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const decoded = Buffer.from(uRaw, 'base64url').toString('utf8');
    const safe = parseSafePublicUrlSync(decoded, { allowHttp: true });
    return safe ? safe.toString() : null;
  } catch {
    return null;
  }
}

export function rewriteM3u8Manifest(manifestText: string, baseUrl: string): string {
  const lines = manifestText.split(/\r?\n/);
  return lines
    .map((rawLine) => {
      const line = rawLine.trim();
      if (!line) return rawLine;
      // Rewrite URI="..." attributes inside HLS tags (e.g. #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA)
      if (line.startsWith('#')) {
        return rawLine.replace(/URI="([^"]+)"/gi, (_match, relUri: string) => {
          try {
            const abs = new URL(relUri, baseUrl).toString();
            const proxied = signProxyStreamUrl(abs);
            return proxied ? `URI="${proxied}"` : _match;
          } catch {
            return _match;
          }
        });
      }
      try {
        const abs = new URL(line, baseUrl).toString();
        const proxied = signProxyStreamUrl(abs);
        return proxied || rawLine;
      } catch {
        return rawLine;
      }
    })
    .join('\n');
}

// Per-source health tracking (prioritizes responsive sources first when fanning out across all 86)
interface SourceHealth {
  okCount: number;
  failCount: number;
  avgLatencyMs: number;
  lastCheckedAt: number;
  lastOkAt: number;
}
const sourceHealthMap = new Map<string, SourceHealth>();

function recordSourceHealth(sourceId: string, ok: boolean, latencyMs: number) {
  const prev = sourceHealthMap.get(sourceId) || {
    okCount: 0,
    failCount: 0,
    avgLatencyMs: 2500,
    lastCheckedAt: 0,
    lastOkAt: 0,
  };
  const now = Date.now();
  const next: SourceHealth = {
    okCount: ok ? prev.okCount + 1 : prev.okCount,
    failCount: ok ? prev.failCount : prev.failCount + 1,
    avgLatencyMs: ok ? Math.round(prev.avgLatencyMs * 0.6 + latencyMs * 0.4) : prev.avgLatencyMs,
    lastCheckedAt: now,
    lastOkAt: ok ? now : prev.lastOkAt,
  };
  sourceHealthMap.set(sourceId, next);
}

export function getVodSourcesWithHealth() {
  return VOD_SOURCES.map((s) => {
    const h = sourceHealthMap.get(s.id);
    return {
      id: s.id,
      name: s.name,
      isHttps: s.url.startsWith('https://'),
      health: h
        ? {
            okCount: h.okCount,
            failCount: h.failCount,
            avgLatencyMs: h.avgLatencyMs,
            status: h.okCount > 0 && h.lastOkAt >= h.lastCheckedAt - 10 * 60_000 ? 'ok' : h.failCount > 0 ? 'degraded' : 'unknown',
          }
        : { okCount: 0, failCount: 0, avgLatencyMs: 0, status: 'unknown' as const },
    };
  });
}

function rankSourcesForFanout(sources: VodSourceDef[]): VodSourceDef[] {
  // Deduplicate identical normalized endpoint URLs during multi-source fanout while preserving all distinct APIs
  const seenUrl = new Set<string>();
  const unique: VodSourceDef[] = [];
  for (const s of sources) {
    const norm = s.url.trim().replace(/\/+$/, '').toLowerCase();
    if (seenUrl.has(norm)) continue;
    seenUrl.add(norm);
    unique.push(s);
  }
  return unique.sort((a, b) => {
    const ha = sourceHealthMap.get(a.id);
    const hb = sourceHealthMap.get(b.id);
    const score = (s: VodSourceDef, h?: SourceHealth) => {
      let pts = s.url.startsWith('https://') ? 30 : 0;
      if (h) {
        if (h.okCount > 0 && h.lastOkAt >= h.lastCheckedAt - 15 * 60_000) pts += 60;
        if (h.failCount > 0 && h.okCount === 0) pts -= 40;
        pts -= Math.min(25, Math.floor(h.avgLatencyMs / 250));
      }
      return pts;
    };
    return score(b, hb) - score(a, ha);
  });
}

// Bounded in-memory caches (LRU-style eviction)
const SEARCH_CACHE_TTL_MS = 3 * 60_000;
const DETAIL_CACHE_TTL_MS = 10 * 60_000;
const LIVE_CACHE_TTL_MS = 15 * 60_000;

const searchCache = new Map<string, { expiresAt: number; items: VodSearchItem[] }>();
const detailCache = new Map<string, { expiresAt: number; item: VodSearchItem }>();
const liveCache = new Map<string, { expiresAt: number; channels: LiveChannelItem[] }>();

function setBounded<K, V>(map: Map<K, V>, key: K, val: V, maxSize: number) {
  if (map.size >= maxSize) {
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }
  map.set(key, val);
}

function stripHtmlToText(raw: unknown, maxLen = 600): string {
  const s = String(raw ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return s.slice(0, maxLen);
}

function sanitizeImageUrl(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const safe = parseSafePublicUrlSync(s, { allowHttp: true });
  return safe ? safe.toString() : '';
}

function detectPlayKind(url: string): 'hls' | 'mp4' | 'iframe' {
  const lower = url.toLowerCase();
  if (/\.m3u8(\?|#|$)/i.test(lower) || lower.includes('/m3u8') || lower.includes('type=m3u8')) return 'hls';
  if (/\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(lower)) return 'mp4';
  return 'iframe';
}

export function parseVodPlayGroups(playFromRaw: unknown, playUrlRaw: unknown): VodPlayGroup[] {
  const rawUrls = String(playUrlRaw ?? '').trim();
  if (!rawUrls) return [];
  const rawFroms = String(playFromRaw ?? '')
    .split('$$$')
    .map((x) => x.trim());
  const urlGroups = rawUrls.split('$$$');

  const groups: VodPlayGroup[] = [];
  for (let i = 0; i < urlGroups.length; i++) {
    const groupStr = urlGroups[i].trim();
    if (!groupStr) continue;
    const groupName = rawFroms[i] || `线路 ${i + 1}`;
    const episodes: VodEpisode[] = [];
    const parts = groupStr.split('#');
    for (let j = 0; j < parts.length; j++) {
      const seg = parts[j].trim();
      if (!seg) continue;
      const dollarIdx = seg.indexOf('$');
      let epName: string;
      let epUrl: string;
      if (dollarIdx >= 0) {
        epName = seg.slice(0, dollarIdx).trim() || `第${j + 1}集`;
        epUrl = seg.slice(dollarIdx + 1).trim();
      } else {
        epName = parts.length === 1 ? '正片' : `第${j + 1}集`;
        epUrl = seg;
      }
      const safe = parseSafePublicUrlSync(epUrl, { allowHttp: true });
      if (!safe) continue;
      const cleanUrl = safe.toString();
      const playKind = detectPlayKind(cleanUrl);
      episodes.push({
        name: epName.slice(0, 60),
        url: cleanUrl,
        playKind,
        proxyUrl: playKind === 'hls' || playKind === 'mp4' ? signProxyStreamUrl(cleanUrl) : undefined,
      });
    }
    if (episodes.length > 0) {
      groups.push({ groupName: groupName.slice(0, 40), episodes });
    }
  }

  // Prefer HLS (m3u8) groups first, then mp4, then iframe
  groups.sort((a, b) => {
    const rank = (g: VodPlayGroup) => {
      const first = g.episodes[0]?.playKind;
      if (first === 'hls') return 0;
      if (first === 'mp4') return 1;
      return 2;
    };
    return rank(a) - rank(b);
  });

  return groups;
}

function buildVodApiUrl(baseUrl: string, params: Record<string, string>): string {
  const url = new URL(baseUrl);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

function parseJsonVodList(json: any, source: VodSourceDef): VodSearchItem[] {
  const list = Array.isArray(json?.list)
    ? json.list
    : Array.isArray(json?.data?.list)
      ? json.data.list
      : Array.isArray(json?.data)
        ? json.data
        : [];
  const items: VodSearchItem[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const vodId = String(raw.vod_id ?? raw.id ?? '').trim();
    const title = stripHtmlToText(raw.vod_name ?? raw.name ?? '', 140);
    if (!vodId || !title) continue;
    const playGroups = parseVodPlayGroups(raw.vod_play_from, raw.vod_play_url);
    items.push({
      vodId,
      sourceId: source.id,
      sourceName: source.name,
      title,
      pic: sanitizeImageUrl(raw.vod_pic ?? raw.pic),
      remarks: stripHtmlToText(raw.vod_remarks ?? raw.note ?? '', 60),
      year: stripHtmlToText(raw.vod_year ?? raw.year ?? '', 12),
      area: stripHtmlToText(raw.vod_area ?? raw.area ?? '', 30),
      typeName: stripHtmlToText(raw.type_name ?? raw.type ?? '', 30),
      actor: stripHtmlToText(raw.vod_actor ?? raw.actor ?? '', 120),
      director: stripHtmlToText(raw.vod_director ?? raw.director ?? '', 80),
      blurb: stripHtmlToText(raw.vod_content ?? raw.vod_blurb ?? raw.des ?? '', 500),
      updatedAt: stripHtmlToText(raw.vod_time ?? raw.last ?? '', 30),
      playGroups: playGroups.length > 0 ? playGroups : undefined,
    });
  }
  return items;
}

function getXmlChildText(el: any, tagName: string): string {
  const nodes = el.getElementsByTagName(tagName);
  if (!nodes || nodes.length === 0) return '';
  return String(nodes[0]?.textContent ?? '').trim();
}

function parseXmlVodList(xmlText: string, source: VodSourceDef): VodSearchItem[] {
  const items: VodSearchItem[] = [];
  try {
    const parser = new DOMParser({
      onError: () => {},
    });
    const doc = parser.parseFromString(xmlText, 'text/xml');
    const videos = doc.getElementsByTagName('video');
    for (let i = 0; i < videos.length; i++) {
      const v = videos[i];
      const vodId = getXmlChildText(v, 'id');
      const title = stripHtmlToText(getXmlChildText(v, 'name'), 140);
      if (!vodId || !title) continue;

      const ddNodes = v.getElementsByTagName('dd');
      const fromParts: string[] = [];
      const urlParts: string[] = [];
      for (let d = 0; d < ddNodes.length; d++) {
        const dd = ddNodes[d];
        const flag = dd.getAttribute?.('flag') || `线路 ${d + 1}`;
        const body = String(dd.textContent ?? '').trim();
        if (body) {
          fromParts.push(flag);
          urlParts.push(body);
        }
      }
      const playGroups = parseVodPlayGroups(fromParts.join('$$$'), urlParts.join('$$$'));
      items.push({
        vodId,
        sourceId: source.id,
        sourceName: source.name,
        title,
        pic: sanitizeImageUrl(getXmlChildText(v, 'pic')),
        remarks: stripHtmlToText(getXmlChildText(v, 'note'), 60),
        year: stripHtmlToText(getXmlChildText(v, 'year'), 12),
        area: stripHtmlToText(getXmlChildText(v, 'area'), 30),
        typeName: stripHtmlToText(getXmlChildText(v, 'type'), 30),
        actor: stripHtmlToText(getXmlChildText(v, 'actor'), 120),
        director: stripHtmlToText(getXmlChildText(v, 'director'), 80),
        blurb: stripHtmlToText(getXmlChildText(v, 'des'), 500),
        updatedAt: stripHtmlToText(getXmlChildText(v, 'last'), 30),
        playGroups: playGroups.length > 0 ? playGroups : undefined,
      });
    }
  } catch {
    return [];
  }
  return items;
}

function parseVodPayload(rawText: string, source: VodSourceDef): VodSearchItem[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      return parseJsonVodList(parsed, source);
    } catch {
      // Fall through to XML check
    }
  }
  if (trimmed.startsWith('<')) {
    return parseXmlVodList(trimmed, source);
  }
  // Some endpoints wrap JSON with BOM or stray whitespace
  const firstBrace = trimmed.indexOf('{');
  if (firstBrace > 0 && firstBrace < 32) {
    try {
      return parseJsonVodList(JSON.parse(trimmed.slice(firstBrace)), source);
    } catch {
      return [];
    }
  }
  return [];
}

async function fetchVodApi(
  source: VodSourceDef,
  params: Record<string, string>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<{ items: VodSearchItem[]; ok: boolean; latencyMs: number; error?: string }> {
  const started = Date.now();
  const reqUrl = buildVodApiUrl(source.url, params);
  try {
    const { response } = await safePublicFetch(reqUrl, {
      method: 'GET',
      timeoutMs,
      signal,
      headers: {
        Accept: 'application/json, text/xml, application/xml, */*',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      },
    });
    if (!response.ok) {
      const latencyMs = Date.now() - started;
      recordSourceHealth(source.id, false, latencyMs);
      return { items: [], ok: false, latencyMs, error: `HTTP ${response.status}` };
    }
    const buf = await readResponseBufferWithLimit(response, 2_500_000, timeoutMs);
    const text = decodeHtmlBuffer(buf, response.headers.get('content-type'));
    const items = parseVodPayload(text, source);
    const latencyMs = Date.now() - started;
    recordSourceHealth(source.id, true, latencyMs);
    return { items, ok: true, latencyMs };
  } catch (err: any) {
    const latencyMs = Date.now() - started;
    recordSourceHealth(source.id, false, latencyMs);
    return { items: [], ok: false, latencyMs, error: String(err?.message || 'fetch failed').slice(0, 100) };
  }
}

export async function searchSingleVodSource(
  source: VodSourceDef,
  keyword: string,
  page = 1,
  timeoutMs = 5500,
  signal?: AbortSignal
): Promise<{ sourceId: string; sourceName: string; ok: boolean; latencyMs: number; items: VodSearchItem[]; error?: string }> {
  const cleanKw = keyword.trim().slice(0, 80);
  const cacheKey = `${source.id}|${cleanKw.toLowerCase()}|${page}`;
  const hit = searchCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return { sourceId: source.id, sourceName: source.name, ok: true, latencyMs: 1, items: hit.items };
  }

  let res = await fetchVodApi(source, { ac: 'detail', wd: cleanKw, pg: String(page) }, timeoutMs, signal);
  // Some CMS servers only return search results on ac=list (without play URLs)
  if (res.ok && res.items.length === 0 && !signal?.aborted) {
    const fallback = await fetchVodApi(source, { ac: 'list', wd: cleanKw, pg: String(page) }, Math.min(timeoutMs, 4000), signal);
    if (fallback.ok && fallback.items.length > 0) {
      res = fallback;
    }
  }

  if (res.ok) {
    setBounded(searchCache, cacheKey, { expiresAt: Date.now() + SEARCH_CACHE_TTL_MS, items: res.items }, 600);
    // Also populate detail cache for items that already include playGroups
    for (const item of res.items) {
      if (item.playGroups && item.playGroups.length > 0) {
        setBounded(detailCache, `${source.id}|${item.vodId}`, { expiresAt: Date.now() + DETAIL_CACHE_TTL_MS, item }, 500);
      }
    }
  }

  return {
    sourceId: source.id,
    sourceName: source.name,
    ok: res.ok,
    latencyMs: res.latencyMs,
    items: res.items,
    error: res.error,
  };
}

export async function getVodDetail(sourceId: string, vodId: string): Promise<VodSearchItem | null> {
  const source = VOD_SOURCE_BY_ID.get(sourceId);
  if (!source) return null;
  const cleanId = vodId.trim().slice(0, 64);
  if (!cleanId) return null;

  const cacheKey = `${source.id}|${cleanId}`;
  const hit = detailCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now() && hit.item.playGroups && hit.item.playGroups.length > 0) {
    return hit.item;
  }

  const res = await fetchVodApi(source, { ac: 'detail', ids: cleanId }, 8000);
  const item = res.items[0] || null;
  if (item) {
    setBounded(detailCache, cacheKey, { expiresAt: Date.now() + DETAIL_CACHE_TTL_MS, item }, 500);
  }
  return item;
}

export async function getVodLatest(sourceId = 'all', page = 1): Promise<{ items: VodSearchItem[]; sourcesQueried: number }> {
  if (sourceId !== 'all') {
    const src = VOD_SOURCE_BY_ID.get(sourceId);
    if (!src) return { items: [], sourcesQueried: 0 };
    const cacheKey = `latest|${src.id}|${page}`;
    const hit = searchCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return { items: hit.items, sourcesQueried: 1 };
    }
    const res = await fetchVodApi(src, { ac: 'detail', pg: String(page) }, 7000);
    if (res.ok) {
      setBounded(searchCache, cacheKey, { expiresAt: Date.now() + SEARCH_CACHE_TTL_MS, items: res.items }, 600);
    }
    return { items: res.items, sourcesQueried: 1 };
  }

  const cacheKey = `latest|all|${page}`;
  const hit = searchCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return { items: hit.items, sourcesQueried: 6 };
  }

  const topSources = rankSourcesForFanout(VOD_SOURCES).slice(0, 6);
  const results = await Promise.all(
    topSources.map((src) => fetchVodApi(src, { ac: 'detail', pg: String(page) }, 5500))
  );
  const merged: VodSearchItem[] = [];
  const seenTitle = new Set<string>();
  for (const r of results) {
    for (const item of r.items) {
      const k = `${item.title.toLowerCase()}|${item.year}`;
      if (seenTitle.has(k)) continue;
      seenTitle.add(k);
      merged.push(item);
      if (item.playGroups && item.playGroups.length > 0) {
        setBounded(detailCache, `${item.sourceId}|${item.vodId}`, { expiresAt: Date.now() + DETAIL_CACHE_TTL_MS, item }, 500);
      }
      if (merged.length >= 36) break;
    }
    if (merged.length >= 36) break;
  }
  if (merged.length > 0) {
    setBounded(searchCache, cacheKey, { expiresAt: Date.now() + SEARCH_CACHE_TTL_MS, items: merged }, 600);
  }
  return { items: merged, sourcesQueried: topSources.length };
}

export type VodStreamSearchEvent =
  | { type: 'meta'; totalSources: number; query: string }
  | {
      type: 'batch';
      sourceId: string;
      sourceName: string;
      ok: boolean;
      completed: number;
      total: number;
      items: VodSearchItem[];
    }
  | { type: 'done'; completed: number; total: number; totalHits: number; elapsedMs: number };

export async function streamSearchVodSources(
  keyword: string,
  sourceId: string,
  onEvent: (ev: VodStreamSearchEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const started = Date.now();
  const cleanKw = keyword.trim().slice(0, 80);
  if (!cleanKw) {
    onEvent({ type: 'done', completed: 0, total: 0, totalHits: 0, elapsedMs: 0 });
    return;
  }

  let targets: VodSourceDef[];
  if (sourceId && sourceId !== 'all') {
    const single = VOD_SOURCE_BY_ID.get(sourceId);
    targets = single ? [single] : [];
  } else {
    targets = rankSourcesForFanout(VOD_SOURCES);
  }

  const total = targets.length;
  onEvent({ type: 'meta', totalSources: total, query: cleanKw });
  if (total === 0) {
    onEvent({ type: 'done', completed: 0, total: 0, totalHits: 0, elapsedMs: 0 });
    return;
  }

  const concurrency = total === 1 ? 1 : 16;
  const perSourceTimeout = total === 1 ? 8500 : 5000;
  let cursor = 0;
  let completed = 0;
  let totalHits = 0;

  const worker = async () => {
    while (cursor < total) {
      if (signal?.aborted) return;
      const idx = cursor++;
      const src = targets[idx];
      const res = await searchSingleVodSource(src, cleanKw, 1, perSourceTimeout, signal);
      if (signal?.aborted) return;
      completed += 1;
      totalHits += res.items.length;
      onEvent({
        type: 'batch',
        sourceId: src.id,
        sourceName: src.name,
        ok: res.ok,
        completed,
        total,
        items: res.items,
      });
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
  if (!signal?.aborted) {
    onEvent({
      type: 'done',
      completed,
      total,
      totalHits,
      elapsedMs: Date.now() - started,
    });
  }
}

function parseM3uPlaylist(text: string, source: LiveSourceDef): LiveChannelItem[] {
  const lines = text.split(/\r?\n/);
  const channels: LiveChannelItem[] = [];
  let pendingName = '';
  let pendingGroup = '综合频道';
  let pendingLogo = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      const logoMatch = /tvg-logo="([^"]*)"/i.exec(line);
      const groupMatch = /group-title="([^"]*)"/i.exec(line);
      const tvgNameMatch = /tvg-name="([^"]*)"/i.exec(line);
      const commaIdx = line.lastIndexOf(',');
      const displayName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      pendingName = stripHtmlToText(displayName || tvgNameMatch?.[1] || '', 80);
      pendingGroup = stripHtmlToText(groupMatch?.[1] || '综合频道', 40) || '综合频道';
      pendingLogo = sanitizeImageUrl(logoMatch?.[1] || '');
      continue;
    }
    if (line.startsWith('#')) continue;
    const safe = parseSafePublicUrlSync(line, { allowHttp: true });
    if (!safe) {
      pendingName = '';
      continue;
    }
    const cleanUrl = safe.toString();
    const name = pendingName || `频道 ${channels.length + 1}`;
    channels.push({
      id: `${source.id}_${channels.length + 1}`,
      name,
      group: pendingGroup,
      logo: pendingLogo,
      url: cleanUrl,
      proxyUrl: signProxyStreamUrl(cleanUrl),
      sourceId: source.id,
      sourceName: source.name,
    });
    pendingName = '';
    pendingGroup = '综合频道';
    pendingLogo = '';
  }
  return channels;
}

export async function fetchLiveIptvSource(source: LiveSourceDef): Promise<{ ok: boolean; channels: LiveChannelItem[]; error?: string }> {
  const hit = liveCache.get(source.id);
  if (hit && hit.expiresAt > Date.now()) {
    // Re-sign proxy URLs if near expiry
    return {
      ok: true,
      channels: hit.channels.map((ch) => ({ ...ch, proxyUrl: signProxyStreamUrl(ch.url) })),
    };
  }
  try {
    const { response } = await safePublicFetch(source.url, {
      method: 'GET',
      timeoutMs: 10_000,
      headers: {
        Accept: '*/*',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      },
    });
    if (!response.ok) return { ok: false, channels: [], error: `HTTP ${response.status}` };
    const buf = await readResponseBufferWithLimit(response, 5_000_000, 12_000);
    const text = decodeHtmlBuffer(buf, response.headers.get('content-type'));
    const channels = parseM3uPlaylist(text, source);
    if (channels.length > 0) {
      setBounded(liveCache, source.id, { expiresAt: Date.now() + LIVE_CACHE_TTL_MS, channels }, 20);
    }
    return { ok: true, channels };
  } catch (err: any) {
    return { ok: false, channels: [], error: String(err?.message || 'failed').slice(0, 100) };
  }
}

export async function queryLiveChannels(sourceId = 'all', query = '', group = ''): Promise<{
  channels: LiveChannelItem[];
  groups: string[];
  totalMatched: number;
  sources: Array<{ id: string; name: string; ok: boolean; count: number }>;
}> {
  const targets =
    sourceId && sourceId !== 'all'
      ? LIVE_SOURCE_BY_ID.has(sourceId)
        ? [LIVE_SOURCE_BY_ID.get(sourceId)!]
        : []
      : LIVE_IPTV_SOURCES;

  const settled = await Promise.all(
    targets.map(async (src) => {
      const res = await fetchLiveIptvSource(src);
      return { src, res };
    })
  );

  const allChannels: LiveChannelItem[] = [];
  const sourceStats: Array<{ id: string; name: string; ok: boolean; count: number }> = [];
  for (const { src, res } of settled) {
    sourceStats.push({ id: src.id, name: src.name, ok: res.ok, count: res.channels.length });
    allChannels.push(...res.channels);
  }

  const groupSet = new Set<string>();
  for (const ch of allChannels) {
    if (ch.group) groupSet.add(ch.group);
  }

  const kw = query.trim().toLowerCase();
  const grp = group.trim().toLowerCase();
  const filtered = allChannels.filter((ch) => {
    if (grp && ch.group.toLowerCase() !== grp) return false;
    if (!kw) return true;
    return (
      ch.name.toLowerCase().includes(kw) ||
      ch.group.toLowerCase().includes(kw) ||
      ch.sourceName.toLowerCase().includes(kw)
    );
  });

  return {
    channels: filtered.slice(0, 240),
    groups: Array.from(groupSet).slice(0, 40),
    totalMatched: filtered.length,
    sources: sourceStats,
  };
}
