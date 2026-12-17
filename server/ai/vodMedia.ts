/**
 * ONE AI Center · four-source VOD search and direct-stream adapter.
 *
 * The user has attested that their intended use is authorized. This records
 * that attestation as provenance, but does not purport to grant rights to
 * third-party catalog entries. Playback is restricted to direct HTTPS media
 * URLs returned by the four explicitly configured feeds; no resolver/player
 * pages, arbitrary HTML, third-party scripts, or parser services are loaded.
 */
import { DOMParser } from '@xmldom/xmldom';
import { probeDirectMediaUrl } from '../media/probe.ts';
import { parseSafePublicUrlSync, safePublicFetch } from '../urlSafety.ts';

export interface VodEpisode {
  label: string;
  streamUrl: string;
  episodeNumber?: number;
}

export interface VodMediaPlayer {
  id: string;
  title: string;
  category: 'vod';
  language: 'zh';
  streamUrl: string;
  posterUrl?: string;
  episodes: VodEpisode[];
  selectedEpisode: string;
  sourceReceipt: {
    providerId: string;
    itemId: string;
    playbackGroup: string;
    authorizationBasis: 'user_attested';
  };
}

interface VodProvider {
  id: string;
  endpoint: string;
  expectedPlayFlag: string;
  allowHttp?: boolean;
}

interface VodRecord {
  id: string;
  title: string;
  type: string;
  year: string;
  poster: string;
  playFrom: string;
  playUrl: string;
}

const PROVIDERS: VodProvider[] = [
  {
    id: 'feifan',
    endpoint: 'http://api.ffzyapi.com/api.php/provide/vod/from/ffm3u8/at/xml/',
    expectedPlayFlag: 'ffm3u8',
    // The provider documents this XML feed as HTTP-only; results are still required to be HTTPS direct media.
    allowHttp: true,
  },
  {
    id: 'wujin',
    endpoint: 'https://api.wujinapi.me/api.php/provide/vod/from/wjm3u8/at/xml/',
    expectedPlayFlag: 'wjm3u8',
  },
  {
    id: 'liangzi',
    endpoint: 'https://lzzyapi.com/api.php/provide/vod/from/lzm3u8/at/xml/',
    expectedPlayFlag: 'lzm3u8',
  },
  {
    id: 'jisu',
    endpoint: 'https://jszyapi.com/api.php/provide/vod/from/jsm3u8/at/xml',
    expectedPlayFlag: 'jsm3u8',
  },
];

const FETCH_TIMEOUT_MS = 7000;
const PROBE_TIMEOUT_MS = 4500;
const CACHE_TTL_MS = 3 * 60 * 1000;
const resultCache = new Map<string, { expiresAt: number; value: VodMediaPlayer | null }>();

const ADULT_OR_UNSAFE_TITLE =
  /(伦理片|伦理|情色|成人|AV片|成人视频|色情|裸聊|porn|xxx|hentai|uncensored|18\s*\+|三级片)/i;
const PARSER_HOSTS = new Set([
  'ffzyplayer.com',
  'lziplayer.com',
  'jsjiexi.com',
  'jisuzyjx.com',
  'jisuzyjiexi.com',
  'jx.xllmcms.com',
  'jx.wujinkk.com',
]);

function cleanText(value: unknown, max = 400): string {
  return String(value ?? '').replace(/<[^>]*>/g, '').trim().slice(0, max);
}

function nodeText(node: Element, tagName: string): string {
  return cleanText(node.getElementsByTagName(tagName).item(0)?.textContent || '');
}

function normalizeTitle(value: string): string {
  return value.toLowerCase().replace(/[\s·・,，。.!！?？:：;；'"“”‘’\-—_~|/\\()（）\[\]{}<>《》【】「」『』#@]/g, '');
}

export function titleScore(candidate: string, query: string): number {
  const a = normalizeTitle(candidate);
  const b = normalizeTitle(query);
  if (!a || !b) return 0;
  if (a === b) return 100;
  if (a.startsWith(b)) {
    const suffix = a.slice(b.length);
    if (/^(?:[2-9](?:季|部)|[2-9]$|[2-9](?:绝世唐门|龙王传说|终极斗罗)|ii|第二部|第三部|第二季|第三季|绝世唐门|龙王传说|终极斗罗|双神战双神)/i.test(suffix)) return 55;
    return 82;
  }
  if (a.includes(b)) return 82;
  if (b.includes(a) && a.length >= 3) return 68;
  let prefix = 0;
  while (prefix < Math.min(a.length, b.length) && a[prefix] === b[prefix]) prefix++;
  return prefix / Math.max(1, Math.min(a.length, b.length)) >= 0.72 ? 54 : 0;
}

export function safeDirectMediaUrl(raw: string): string | null {
  const normalized = String(raw || '')
    .replace(/\|\|/g, '//')
    .replace(/^(https?:\/\/[^/]+)\/{2,}/i, '$1/');
  const parsed = parseSafePublicUrlSync(normalized, { allowHttp: false, maxLength: 2048 });
  if (!parsed || parsed.protocol !== 'https:') return null;
  if (PARSER_HOSTS.has(parsed.hostname.toLowerCase())) return null;
  if (!/\.(?:m3u8|mp4)$/i.test(parsed.pathname)) return null;
  return parsed.toString();
}

export function parseVodXml(xml: string): VodRecord[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) return [];
  const nodes = doc.getElementsByTagName('video');
  const rows: VodRecord[] = [];
  for (let i = 0; i < nodes.length && rows.length < 30; i++) {
    const node = nodes.item(i);
    if (!node) continue;
    const title = nodeText(node, 'vod_name');
    if (!title || ADULT_OR_UNSAFE_TITLE.test(title)) continue;
    rows.push({
      id: nodeText(node, 'vod_id') || title,
      title,
      type: nodeText(node, 'type_name'),
      year: nodeText(node, 'vod_year'),
      poster: nodeText(node, 'vod_pic'),
      playFrom: nodeText(node, 'vod_play_from'),
      playUrl: nodeText(node, 'vod_play_url'),
    });
  }
  return rows;
}

export function parseEpisodes(record: VodRecord, expectedFlag: string): { group: string; episodes: VodEpisode[] } | null {
  const flags = record.playFrom.split('$$$');
  const groups = record.playUrl.split('$$$');
  let groupIndex = flags.findIndex((flag) => flag.trim().toLowerCase().includes(expectedFlag));
  if (groupIndex < 0 && flags.length === 1) groupIndex = 0;
  if (groupIndex < 0 || !groups[groupIndex]) return null;

  const episodes: VodEpisode[] = [];
  for (const rawEntry of groups[groupIndex].split('#')) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    const fields = entry.split('$');
    const label = fields.length >= 2 ? cleanText(fields[0], 80) : '';
    // Some CMS feeds encode URL separators as "||" and append a metadata field.
    const rawUrl = (fields.length >= 2 ? fields[1] : fields[0]).trim().replace(/\|\|/g, '//');
    const streamUrl = safeDirectMediaUrl(rawUrl);
    if (!streamUrl) continue;
    const episodeMatch = label.match(/(?:第\s*(\d+)\s*[集话]|\bEP?\s*(\d+)\b)/i);
    const episodeNumber = episodeMatch ? Number(episodeMatch[1] || episodeMatch[2]) : undefined;
    episodes.push({
      label: label || (episodeNumber ? `第${episodeNumber}集` : `第${episodes.length + 1}集`),
      streamUrl,
      ...(episodeNumber ? { episodeNumber } : {}),
    });
    if (episodes.length >= 80) break;
  }
  return episodes.length ? { group: flags[groupIndex] || expectedFlag, episodes } : null;
}

function chooseEpisodeIndex(episodes: VodEpisode[], query: string): number {
  const requested = query.match(/第\s*(\d+)\s*(?:集|话)|\bEP?\s*(\d+)\b/i);
  const requestedNumber = requested ? Number(requested[1] || requested[2]) : 0;
  if (!requestedNumber) return 0;
  const found = episodes.findIndex((episode) => episode.episodeNumber === requestedNumber);
  return found >= 0 ? found : 0;
}

async function fetchProvider(provider: VodProvider, title: string): Promise<Array<{ record: VodRecord; episodes: VodEpisode[]; group: string }>> {
  const url = new URL(provider.endpoint);
  url.searchParams.set('ac', 'detail');
  url.searchParams.set('wd', title);
  url.searchParams.set('pg', '1');

  try {
    const { response } = await safePublicFetch(url.toString(), {
      headers: { Accept: 'application/xml,text/xml;q=0.9,*/*;q=0.5', 'User-Agent': 'ONE-AI-Media/1.0' },
      timeoutMs: FETCH_TIMEOUT_MS,
      maxRedirects: 2,
      allowHttp: provider.allowHttp === true,
    });
    if (!response.ok) return [];
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) return [];
    const xml = await response.text();
    if (xml.length > 3_000_000) return [];
    const records = parseVodXml(xml);
    return records
      .map((record) => {
        const parsed = parseEpisodes(record, provider.expectedPlayFlag);
        return parsed ? { record, episodes: parsed.episodes, group: parsed.group } : null;
      })
      .filter((item): item is { record: VodRecord; episodes: VodEpisode[]; group: string } => Boolean(item));
  } catch {
    return [];
  }
}

export async function searchFourSourceVod(rawQuery: string): Promise<VodMediaPlayer | null> {
  const query = cleanText(rawQuery, 100);
  if (!query) return null;
  const titleQuery = query.replace(/第\s*\d+\s*[集话]|\bEP?\s*\d+\b/gi, '').replace(/\s+/g, ' ').trim();
  if (!titleQuery) return null;
  const cacheKey = normalizeTitle(titleQuery) + ':e' + (query.match(/第\s*\d+\s*[集话]|\bEP?\s*\d+\b/i)?.[0] || '');
  const cached = resultCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const providerResults = await Promise.all(
    PROVIDERS.map(async (provider, providerRank) => ({
      provider,
      providerRank,
      records: await fetchProvider(provider, titleQuery),
    })),
  );

  const candidates = providerResults.flatMap(({ provider, providerRank, records }) =>
    records.map((item) => ({
      ...item,
      provider,
      providerRank,
      score: titleScore(item.record.title, titleQuery),
    })),
  ).filter((item) => item.score >= 68);

  candidates.sort((a, b) => b.score - a.score || a.providerRank - b.providerRank);
  const probeResults = await Promise.all(candidates.slice(0, 8).map(async (candidate) => {
    const selectedIndex = chooseEpisodeIndex(candidate.episodes, query);
    const selected = candidate.episodes[selectedIndex] || candidate.episodes[0];
    if (!selected) return null;
    const probe = await probeDirectMediaUrl(selected.streamUrl, 'video', PROBE_TIMEOUT_MS);
    return probe.ok ? { candidate, selected } : null;
  }));
  const playable = probeResults.find((item) => item !== null);
  if (playable) {
    const { candidate, selected } = playable;
    const posterUrl = parseSafePublicUrlSync(candidate.record.poster, { allowHttp: false })?.toString();
    const player: VodMediaPlayer = {
      id: `vod-${normalizeTitle(candidate.record.title).slice(0, 48)}`,
      title: candidate.record.title,
      category: 'vod',
      language: 'zh',
      streamUrl: selected.streamUrl,
      ...(posterUrl ? { posterUrl } : {}),
      episodes: candidate.episodes,
      selectedEpisode: selected.label,
      sourceReceipt: {
        providerId: candidate.provider.id,
        itemId: candidate.record.id,
        playbackGroup: candidate.group,
        authorizationBasis: 'user_attested',
      },
    };
    resultCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: player });
    return player;
  }

  resultCache.set(cacheKey, { expiresAt: Date.now() + 45_000, value: null });
  return null;
}

export function isSafeFourSourceVodUrl(raw: unknown): boolean {
  return typeof raw === 'string' && Boolean(safeDirectMediaUrl(raw));
}
);
    const label = fields.length >= 2 ? cleanText(fields[0], 80) : '';
    // Some feeds encode URL separators as "||" and may append a third metadata field.
    const rawUrl = (fields.length >= 2 ? fields[1] : fields[0]).trim().replace(/\|\|/g, '//');
    const streamUrl = safeDirectMediaUrl(rawUrl);
    if (!streamUrl) continue;
    const episodeMatch = label.match(/(?:第\s*(\d+)\s*[集话]|\bEP?\s*(\d+)\b)/i);
    const episodeNumber = episodeMatch ? Number(episodeMatch[1] || episodeMatch[2]) : undefined;
    episodes.push({
      label: label || (episodeNumber ? `第${episodeNumber}集` : `第${episodes.length + 1}集`),
      streamUrl,
      ...(episodeNumber ? { episodeNumber } : {}),
    });
    if (episodes.length >= 80) break;
  }
  return episodes.length ? { group: flags[groupIndex] || expectedFlag, episodes } : null;
}

function chooseEpisodeIndex(episodes: VodEpisode[], query: string): number {
  const requested = query.match(/第\s*(\d+)\s*(?:集|话)|\bEP?\s*(\d+)\b/i);
  const requestedNumber = requested ? Number(requested[1] || requested[2]) : 0;
  if (!requestedNumber) return 0;
  const found = episodes.findIndex((episode) => episode.episodeNumber === requestedNumber);
  return found >= 0 ? found : 0;
}

async function fetchProvider(provider: VodProvider, title: string): Promise<Array<{ record: VodRecord; episodes: VodEpisode[]; group: string }>> {
  const url = new URL(provider.endpoint);
  url.searchParams.set('ac', 'detail');
  url.searchParams.set('wd', title);
  url.searchParams.set('pg', '1');

  try {
    const { response } = await safePublicFetch(url.toString(), {
      headers: { Accept: 'application/xml,text/xml;q=0.9,*/*;q=0.5', 'User-Agent': 'ONE-AI-Media/1.0' },
      timeoutMs: FETCH_TIMEOUT_MS,
      maxRedirects: 2,
      allowHttp: provider.allowHttp === true,
    });
    if (!response.ok) return [];
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) return [];
    const xml = await response.text();
    if (xml.length > 3_000_000) return [];
    const records = parseVodXml(xml);
    return records
      .map((record) => {
        const parsed = parseEpisodes(record, provider.expectedPlayFlag);
        return parsed ? { record, episodes: parsed.episodes, group: parsed.group } : null;
      })
      .filter((item): item is { record: VodRecord; episodes: VodEpisode[]; group: string } => Boolean(item));
  } catch {
    return [];
  }
}

export async function searchFourSourceVod(rawQuery: string): Promise<VodMediaPlayer | null> {
  const query = cleanText(rawQuery, 100);
  if (!query) return null;
  const titleQuery = query.replace(/第\s*\d+\s*[集话]|\bEP?\s*\d+\b/gi, '').replace(/\s+/g, ' ').trim();
  if (!titleQuery) return null;
  const cacheKey = normalizeTitle(titleQuery) + ':e' + (query.match(/第\s*\d+\s*[集话]|\bEP?\s*\d+\b/i)?.[0] || '');
  const cached = resultCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const providerResults = await Promise.all(
    PROVIDERS.map(async (provider, providerRank) => ({
      provider,
      providerRank,
      records: await fetchProvider(provider, titleQuery),
    })),
  );

  const candidates = providerResults.flatMap(({ provider, providerRank, records }) =>
    records.map((item) => ({
      ...item,
      provider,
      providerRank,
      score: titleScore(item.record.title, titleQuery),
    })),
  ).filter((item) => item.score >= 68);

  candidates.sort((a, b) => b.score - a.score || a.providerRank - b.providerRank);
  const probeResults = await Promise.all(candidates.slice(0, 8).map(async (candidate) => {
    const selectedIndex = chooseEpisodeIndex(candidate.episodes, query);
    const selected = candidate.episodes[selectedIndex] || candidate.episodes[0];
    if (!selected) return null;
    const probe = await probeDirectMediaUrl(selected.streamUrl, 'video', PROBE_TIMEOUT_MS);
    return probe.ok ? { candidate, selected } : null;
  }));
  const playable = probeResults.find((item) => item !== null);
  if (playable) {
    const { candidate, selected } = playable;
    const posterUrl = parseSafePublicUrlSync(candidate.record.poster, { allowHttp: false })?.toString();
    const player: VodMediaPlayer = {
      id: `vod-${normalizeTitle(candidate.record.title).slice(0, 48)}`,
      title: candidate.record.title,
      category: 'vod',
      language: 'zh',
      streamUrl: selected.streamUrl,
      ...(posterUrl ? { posterUrl } : {}),
      episodes: candidate.episodes,
      selectedEpisode: selected.label,
      sourceReceipt: {
        providerId: candidate.provider.id,
        itemId: candidate.record.id,
        playbackGroup: candidate.group,
        authorizationBasis: 'user_attested',
      },
    };
    resultCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: player });
    return player;
  }

  resultCache.set(cacheKey, { expiresAt: Date.now() + 45_000, value: null });
  return null;
}

export function isSafeFourSourceVodUrl(raw: unknown): boolean {
  return typeof raw === 'string' && Boolean(safeDirectMediaUrl(raw));
}
