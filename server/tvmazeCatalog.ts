// TVmaze 剧集目录代理：免费免密钥（api.tvmaze.com），只取剧集元数据（集名/播出日期/简介/剧照），
// 不提供任何播放源。匹配顺序：imdb 编号 → tvdb 编号 → 剧名搜索（按首播年份对齐）；匹配不到返回空，前端回退 TMDB 剧集数据。

const TVMAZE_API_BASE = 'https://api.tvmaze.com';
const FETCH_TIMEOUT_MS = 8000;
const EPISODES_TTL_MS = 30 * 60 * 1000;

const cache = new Map<string, { expiresAt: number; value: unknown }>();

function cacheGet<T>(key: string): T | null {
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value as T;
  if (hit) cache.delete(key);
  return null;
}

function cacheSet(key: string, value: unknown, ttlMs: number) {
  if (cache.size > 300) cache.clear();
  cache.set(key, { expiresAt: Date.now() + ttlMs, value });
}

function stripHtml(html: unknown): string {
  return String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function tvmazeFetch(path: string): Promise<any | null> {
  const res = await fetch(`${TVMAZE_API_BASE}${path}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`TVMAZE_UPSTREAM_ERROR_${res.status}`);
  return res.json();
}

export interface TvmazeEpisode {
  season: number;
  episode: number;
  name: string;
  airDate: string | null;
  overview: string;
  stillUrl: string | null;
  runtime: number | null;
}

export interface TvmazeLookupInput {
  imdbId?: string | null;
  tvdbId?: number | null;
  name?: string;
  year?: string;
}

async function resolveShowId(input: TvmazeLookupInput): Promise<number | null> {
  const imdbId = String(input.imdbId || '').trim();
  if (/^tt\d+$/.test(imdbId)) {
    const show = await tvmazeFetch(`/lookup/shows?imdb=${encodeURIComponent(imdbId)}`);
    if (show?.id) return Number(show.id);
  }
  const tvdbId = Number(input.tvdbId || 0);
  if (tvdbId > 0) {
    const show = await tvmazeFetch(`/lookup/shows?thetvdb=${tvdbId}`);
    if (show?.id) return Number(show.id);
  }
  const name = String(input.name || '').trim();
  if (!name) return null;
  const rows = await tvmazeFetch(`/search/shows?q=${encodeURIComponent(name)}`);
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return null;
  const year = String(input.year || '').slice(0, 4);
  const byYear = year
    ? list.find((r: any) => String(r?.show?.premiered || '').slice(0, 4) === year)
    : null;
  const picked = byYear || list[0];
  return picked?.show?.id ? Number(picked.show.id) : null;
}

export async function getTvmazeEpisodes(
  input: TvmazeLookupInput
): Promise<{ matched: boolean; episodes: TvmazeEpisode[] }> {
  const cacheKey = `tvmaze:${input.imdbId || ''}:${input.tvdbId || ''}:${String(input.name || '').toLowerCase()}:${input.year || ''}`;
  const cached = cacheGet<{ matched: boolean; episodes: TvmazeEpisode[] }>(cacheKey);
  if (cached) return cached;

  const showId = await resolveShowId(input);
  if (!showId) {
    const miss = { matched: false, episodes: [] as TvmazeEpisode[] };
    cacheSet(cacheKey, miss, EPISODES_TTL_MS);
    return miss;
  }
  const rows = await tvmazeFetch(`/shows/${showId}/episodes`);
  const episodes: TvmazeEpisode[] = (Array.isArray(rows) ? rows : [])
    .map((e: any) => ({
      season: Number(e?.season || 0),
      episode: Number(e?.number || 0),
      name: String(e?.name || ''),
      airDate: e?.airdate ? String(e.airdate) : null,
      overview: stripHtml(e?.summary),
      stillUrl: e?.image?.medium ? String(e.image.medium) : null,
      runtime: Number(e?.runtime || 0) || null,
    }))
    .filter((e: TvmazeEpisode) => e.season > 0 && e.episode > 0);
  const out = { matched: true, episodes };
  cacheSet(cacheKey, out, EPISODES_TTL_MS);
  return out;
}
