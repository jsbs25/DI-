/**
 * One-off live feed diagnostic for the four configured VOD sources.
 *
 * This script is CI-only. It does not expose provider details to the product UI,
 * does not download video bodies, and only probes at most one candidate per feed.
 */
import {
  parseEpisodes,
  parseVodXml,
  safeDirectMediaUrl,
  titleScore,
} from '../server/ai/vodMedia.ts';
import { probeDirectMediaUrl } from '../server/media/probe.ts';
import { readResponseBufferWithLimit, safePublicFetch } from '../server/urlSafety.ts';

const QUERY = '斗罗大陆';
const PROVIDERS = [
  {
    id: 'feifan',
    endpoint: 'http://api.ffzyapi.com/api.php/provide/vod/from/ffm3u8/at/xml/',
    expectedFlag: 'ffm3u8',
    allowHttp: true,
  },
  {
    id: 'wujin',
    endpoint: 'https://api.wujinapi.me/api.php/provide/vod/from/wjm3u8/at/xml/',
    expectedFlag: 'wjm3u8',
  },
  {
    id: 'liangzi',
    endpoint: 'https://lzzyapi.com/api.php/provide/vod/from/lzm3u8/at/xml/',
    expectedFlag: 'lzm3u8',
  },
  {
    id: 'jisu',
    endpoint: 'https://jszyapi.com/api.php/provide/vod/from/jsm3u8/at/xml',
    expectedFlag: 'jsm3u8',
  },
] as const;

function log(provider: string, stage: string, detail: Record<string, unknown>) {
  // Do not log returned stream URLs or poster URLs.
  console.log(JSON.stringify({ provider, stage, ...detail }));
}

async function inspect(provider: (typeof PROVIDERS)[number]) {
  const url = new URL(provider.endpoint);
  url.searchParams.set('ac', 'detail');
  url.searchParams.set('wd', QUERY);
  url.searchParams.set('pg', '1');

  try {
    const { response } = await safePublicFetch(url.toString(), {
      headers: {
        Accept: 'application/xml,text/xml;q=0.9,*/*;q=0.5',
        'User-Agent': 'ONE-AI-Media-Smoke/1.0',
      },
      timeoutMs: 9000,
      maxRedirects: 2,
      allowHttp: 'allowHttp' in provider && provider.allowHttp === true,
    });

    const contentType = response.headers.get('content-type') || '';
    if (!response.ok) {
      try { await response.body?.cancel(); } catch {}
      log(provider.id, 'feed_http', { status: response.status, contentType });
      return;
    }
    if (/text\/html|application\/json/i.test(contentType)) {
      try { await response.body?.cancel(); } catch {}
      log(provider.id, 'feed_format', { status: response.status, contentType, accepted: false });
      return;
    }

    const xml = (await readResponseBufferWithLimit(response, 3_000_000, 9000)).toString('utf8');
    const records = parseVodXml(xml);
    const titleMatches = records.filter((record) => titleScore(record.title, QUERY) >= 68);
    const parsedMatches = titleMatches
      .map((record) => parseEpisodes(record, provider.expectedFlag))
      .filter((value): value is NonNullable<typeof value> => Boolean(value));
    const safeEpisodes = parsedMatches.flatMap((parsed) => parsed.episodes)
      .filter((episode) => Boolean(safeDirectMediaUrl(episode.streamUrl)));

    log(provider.id, 'feed_parsed', {
      status: response.status,
      contentType,
      bytes: Buffer.byteLength(xml),
      records: records.length,
      titleMatches: titleMatches.length,
      matchingPlayGroups: parsedMatches.length,
      safeDirectEpisodes: safeEpisodes.length,
    });

    const first = safeEpisodes[0];
    if (!first) return;

    const probe = await probeDirectMediaUrl(first.streamUrl, 'video', 6500);
    log(provider.id, 'stream_probe', {
      ok: probe.ok,
      status: probe.status,
      contentType: probe.contentType || '',
      reason: probe.reason || '',
    });
  } catch (error) {
    log(provider.id, 'feed_error', {
      error: error instanceof Error ? error.message.slice(0, 180) : String(error).slice(0, 180),
    });
  }
}

console.log('[vod-live-smoke] Begin: four configured feeds; query=斗罗大陆; URLs are intentionally omitted.');
await Promise.all(PROVIDERS.map(inspect));
console.log('[vod-live-smoke] Complete.');
