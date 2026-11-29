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
 * Curated VOD source allowlist (6 verified MacCMS APIs).
 * Server-side allowlist prevents arbitrary-URL fetching.
 */
export const VOD_SOURCES: VodSourceDef[] = [
  { id: 'vod_02', name: '非凡资源', url: 'https://cj.ffzyapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_04', name: '无尽资源', url: 'https://api.wujinapi.me/api.php/provide/vod', isAdult: false },
  { id: 'vod_03', name: '量子资源', url: 'https://cj.lziapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_37', name: '闪电资源', url: 'http://sdzyapi.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_05', name: '优酷资源', url: 'https://api.ukuapi88.com/api.php/provide/vod', isAdult: false },
  { id: 'vod_10', name: '电影天堂', url: 'https://caiji.dyttzyapi.com/api.php/provide/vod', isAdult: false },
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

// Per-source health tracking (prioritizes responsive sources first when fanning out)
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

export interface VodTmdbMatch extends VodSearchItem {
  matchScore: number;
}

const tmdbMatchCache = new Map<string, { expiresAt: number; matches: VodTmdbMatch[] }>();
const TMDB_MATCH_CACHE_TTL_MS = 10 * 60 * 1000;

function normalizeVodTitleForMatch(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\s·・,，。.:：;；!！?？'"“”‘’\-—_~|/\\()（）[\]{}<>《》【】「」『』#@]+/g, '')
    .trim();
}

function stripSeasonSuffixForMatch(raw: string): string {
  return String(raw || '')
    .replace(/第\s*[0-9一二三四五六七八九十百]+\s*[季部]/gi, '')
    .replace(/\bseason\s*\d{1,2}\b/gi, '')
    .replace(/\bs\d{1,2}\b/gi, '')
    .trim();
}

function cnNumToInt(raw: string): number {
  const s = raw.trim();
  if (/^\d+$/.test(s)) return Number(s);
  const map: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  if (s in map) return map[s];
  if (s.startsWith('十') && s.length === 2 && s[1] in map) return 10 + map[s[1]];
  return 0;
}

function extractVodSeasonNumber(title: string): number | null {
  const m1 = /第\s*([0-9一二三四五六七八九十]+)\s*[季部]/i.exec(title);
  if (m1) {
    const n = cnNumToInt(m1[1]);
    if (n > 0) return n;
  }
  const m2 = /\b(?:season\s*|s)(\d{1,2})\b/i.exec(title);
  if (m2) {
    const n = Number(m2[1]);
    if (n > 0) return n;
  }
  return null;
}

function vodTitleOverlapRatio(a: string, b: string): number {
  if (!a || !b) return 0;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  let hits = 0;
  const used = new Array<boolean>(longer.length).fill(false);
  for (let i = 0; i < shorter.length; i++) {
    const ch = shorter[i];
    const idx = longer.indexOf(ch);
    if (idx >= 0) {
      let k = idx;
      while (k < longer.length && (used[k] || longer[k] !== ch)) k++;
      if (k < longer.length) {
        used[k] = true;
        hits++;
      }
    }
  }
  return hits / Math.max(a.length, b.length);
}

function scoreVodCandidateForTmdb(
  item: VodSearchItem,
  opts: { title: string; originalTitle?: string; year?: string; mediaType: 'movie' | 'tv'; season?: number | null }
): number {
  const candFull = normalizeVodTitleForMatch(item.title);
  const candBase = normalizeVodTitleForMatch(stripSeasonSuffixForMatch(item.title)) || candFull;
  if (!candFull) return -1;

  const targets = [opts.title, opts.originalTitle || ''].filter(Boolean);
  let bestTitleScore = 0;
  for (const t of targets) {
    const tFull = normalizeVodTitleForMatch(t);
    const tBase = normalizeVodTitleForMatch(stripSeasonSuffixForMatch(t)) || tFull;
    if (!tFull) continue;
    let sc = 0;
    if (candFull === tFull) sc = 55;
    else if (candBase === tBase) sc = 50;
    else if (candBase.includes(tBase) && tBase.length >= 2) sc = 34;
    else if (tBase.includes(candBase) && candBase.length >= 2) sc = 26;
    else {
      const ratio = vodTitleOverlapRatio(candBase, tBase);
      if (ratio >= 0.78) sc = 24;
      else if (ratio >= 0.62) sc = 16;
    }
    bestTitleScore = Math.max(bestTitleScore, sc);
  }

  if (bestTitleScore < 22) return -1;

  let score = bestTitleScore;

  // Season alignment for TV series
  if (opts.mediaType === 'tv') {
    const candSeason = extractVodSeasonNumber(item.title);
    if (opts.season && opts.season > 1) {
      if (candSeason === opts.season) score += 20;
      else if (candSeason && candSeason !== opts.season) score -= 32;
      else score -= 4;
    } else if (opts.season === 1 && candSeason && candSeason > 1) {
      score -= 32;
    }
    if (/剧|动漫|综艺|连续|国漫|日漫|韩剧|美剧|港剧|台剧|泰剧/.test(item.typeName) || (item.playGroups?.[0]?.episodes?.length || 0) > 1) {
      score += 8;
    }
  } else {
    // Movie sequel guard when searching base title without trailing digit
    const baseNoNum = normalizeVodTitleForMatch(opts.title);
    if (baseNoNum && !/\d$/.test(baseNoNum)) {
      const idx = candFull.indexOf(baseNoNum);
      if (idx >= 0) {
        const rest = candFull.slice(idx + baseNoNum.length);
        if (/^[2-9](?!\d{3})/.test(rest) || /^第[二三四五六七八九2-9][部季]/.test(rest)) {
          score -= 26;
        }
      }
    }
    if (/电影|片|动作|喜剧|科幻|爱情|剧情|悬疑|恐怖|动画片/.test(item.typeName)) {
      score += 8;
    }
  }

  // Release year alignment
  const targetYear = Number(String(opts.year || '').slice(0, 4));
  const candYearMatch = /(?:19|20)\d{2}/.exec(String(item.year || ''));
  const candYear = candYearMatch ? Number(candYearMatch[0]) : 0;
  if (targetYear >= 1900 && candYear >= 1900) {
    const diff = Math.abs(targetYear - candYear);
    if (diff === 0) score += 14;
    else if (diff === 1) score += 8;
    else if (diff >= 3) score -= 14;
  }

  // Slight tiebreaker for HTTPS and populated episodes
  const srcDef = VOD_SOURCE_BY_ID.get(item.sourceId);
  if (srcDef?.url.startsWith('https://')) score += 1;
  if (item.playGroups && item.playGroups.length > 0) score += 4;

  return score;
}

export async function matchVodSourcesForTmdb(opts: {
  title: string;
  originalTitle?: string;
  year?: string;
  mediaType: 'movie' | 'tv';
  season?: number | null;
}): Promise<VodTmdbMatch[]> {
  const title = String(opts.title || '').trim().slice(0, 120);
  if (!title) return [];
  const originalTitle = String(opts.originalTitle || '').trim().slice(0, 120);
  const year = String(opts.year || '').trim().slice(0, 8);
  const season = opts.season && opts.season > 0 ? opts.season : null;

  const cacheKey = [
    opts.mediaType,
    normalizeVodTitleForMatch(title),
    normalizeVodTitleForMatch(originalTitle),
    year.slice(0, 4),
    season || '',
  ].join('|');

  const hit = tmdbMatchCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) return hit.matches;

  const searchTitle = stripSeasonSuffixForMatch(title) || title;
  const sourceOrder = new Map(VOD_SOURCES.map((s, idx) => [s.id, idx]));

  // Fan out across all 6 VOD sources in parallel
  const primaryResults = await Promise.all(
    VOD_SOURCES.map((src) => searchSingleVodSource(src, searchTitle, 1, 5000))
  );

  const bestBySource = new Map<string, { item: VodSearchItem; score: number }>();
  const absorb = (items: VodSearchItem[]) => {
    for (const item of items) {
      const sc = scoreVodCandidateForTmdb(item, {
        title,
        originalTitle,
        year,
        mediaType: opts.mediaType,
        season,
      });
      if (sc < 26) continue;
      const prev = bestBySource.get(item.sourceId);
      if (!prev || sc > prev.score) {
        bestBySource.set(item.sourceId, { item, score: sc });
      }
    }
  };

  for (const r of primaryResults) absorb(r.items);

  // Fallback query with originalTitle on sources that missed primary query
  if (
    bestBySource.size < 2 &&
    originalTitle &&
    normalizeVodTitleForMatch(originalTitle) !== normalizeVodTitleForMatch(searchTitle)
  ) {
    const missingSources = VOD_SOURCES.filter((s) => !bestBySource.has(s.id));
    if (missingSources.length > 0) {
      const secondaryResults = await Promise.all(
        missingSources.map((src) => searchSingleVodSource(src, originalTitle, 1, 4500))
      );
      for (const r of secondaryResults) absorb(r.items);
    }
  }

  const winners = Array.from(bestBySource.values()).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (sourceOrder.get(a.item.sourceId) ?? 99) - (sourceOrder.get(b.item.sourceId) ?? 99);
  });

  // Ensure every winner has full playGroups populated via getVodDetail if needed
  const hydrated = await Promise.all(
    winners.map(async ({ item, score }): Promise<VodTmdbMatch | null> => {
      let full = item;
      if (!full.playGroups || full.playGroups.length === 0) {
        const fetched = await getVodDetail(item.sourceId, item.vodId).catch(() => null);
        if (fetched) full = fetched;
      }
      if (!full.playGroups || full.playGroups.length === 0) return null;
      return { ...full, matchScore: score };
    })
  );

  const matches = hydrated.filter((m): m is VodTmdbMatch => Boolean(m));
  if (matches.length > 0) {
    setBounded(tmdbMatchCache, cacheKey, { expiresAt: Date.now() + TMDB_MATCH_CACHE_TTL_MS, matches }, 300);
  }
  return matches;
}

const quickSuggestCache = new Map<string, { expiresAt: number; items: VodSearchItem[] }>();
const QUICK_SUGGEST_CACHE_TTL_MS = 2 * 60 * 1000;

export async function quickSearchVodSources(
  keyword: string,
  limit = 6,
  signal?: AbortSignal
): Promise<VodSearchItem[]> {
  const cleanKw = String(keyword || '').trim().slice(0, 80);
  if (!cleanKw) return [];

  const cap = Math.max(1, Math.min(12, limit));
  const cacheKey = `${cleanKw.toLowerCase()}|${cap}`;
  const cached = quickSuggestCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

  const targets = rankSourcesForFanout(VOD_SOURCES);
  const perSourceResults = await Promise.all(
    targets.map((src) => searchSingleVodSource(src, cleanKw, 1, 3200, signal))
  );
  if (signal?.aborted) return [];

  const normKw = normalizeVodTitleForMatch(cleanKw);
  const scored: Array<{ item: VodSearchItem; score: number }> = [];

  for (const res of perSourceResults) {
    for (const item of res.items) {
      const candNorm = normalizeVodTitleForMatch(item.title);
      if (!candNorm) continue;
      let score = 0;
      if (candNorm === normKw) score += 70;
      else if (candNorm.startsWith(normKw)) score += candNorm.length <= normKw.length + 3 ? 54 : 38;
      else if (candNorm.includes(normKw)) score += 32;
      else if (normKw.includes(candNorm) && candNorm.length >= 2) score += 26;
      else {
        const overlap = vodTitleOverlapRatio(candNorm, normKw);
        if (overlap >= 0.55) score += Math.round(overlap * 30);
        else score += 5;
      }
      if (/解说|预告|花絮|彩蛋|先导/.test(item.title)) score -= 18;
      if (candNorm.length > normKw.length * 2 + 2) score -= 10;
      if (item.pic) score += 6;
      if (item.playGroups && item.playGroups.length > 0) score += 8;
      if (item.year) score += 2;
      const srcDef = VOD_SOURCE_BY_ID.get(item.sourceId);
      if (srcDef?.url.startsWith('https://')) score += 2;
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  const picked: VodSearchItem[] = [];
  const seenKey = new Set<string>();
  const seenTitle = new Set<string>();
  const seenSource = new Set<string>();

  // Pass 1: distinct titles AND distinct sources (highest relevance across different VOD sources)
  for (const { item, score } of scored) {
    if (score < 28) continue;
    const idKey = `${item.sourceId}:${item.vodId}`;
    const titleKey = `${normalizeVodTitleForMatch(item.title)}|${item.year || ''}`;
    if (seenKey.has(idKey) || seenTitle.has(titleKey) || seenSource.has(item.sourceId)) continue;
    seenKey.add(idKey);
    seenTitle.add(titleKey);
    seenSource.add(item.sourceId);
    picked.push(item);
    if (picked.length >= cap) break;
  }

  // Pass 2: high-relevance exact/close matches from additional sources (e.g. 非凡 + 无尽 + 量子)
  if (picked.length < cap) {
    for (const { item, score } of scored) {
      if (score < 40) continue;
      const idKey = `${item.sourceId}:${item.vodId}`;
      if (seenKey.has(idKey) || seenSource.has(item.sourceId)) continue;
      seenKey.add(idKey);
      seenSource.add(item.sourceId);
      picked.push(item);
      if (picked.length >= cap) break;
    }
  }

  // Pass 3: distinct titles from any source
  if (picked.length < cap) {
    for (const { item } of scored) {
      const idKey = `${item.sourceId}:${item.vodId}`;
      const titleKey = `${normalizeVodTitleForMatch(item.title)}|${item.year || ''}`;
      if (seenKey.has(idKey) || seenTitle.has(titleKey)) continue;
      seenKey.add(idKey);
      seenTitle.add(titleKey);
      picked.push(item);
      if (picked.length >= cap) break;
    }
  }

  // Pass 4: remaining scored fallback
  if (picked.length < cap) {
    for (const { item } of scored) {
      const idKey = `${item.sourceId}:${item.vodId}`;
      if (seenKey.has(idKey)) continue;
      seenKey.add(idKey);
      picked.push(item);
      if (picked.length >= cap) break;
    }
  }

  if (picked.length > 0) {
    setBounded(quickSuggestCache, cacheKey, { expiresAt: Date.now() + QUICK_SUGGEST_CACHE_TTL_MS, items: picked }, 300);
  }
  return picked;
}

