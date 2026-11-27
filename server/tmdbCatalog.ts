// TMDB（The Movie Database）搜剧目录代理：服务端持有密钥，前端永不接触。
// 只走 TMDB 官方 API（api.themoviedb.org），数据为海报/简介/选集/演员/正版观看平台，
// 不提供任何播放源；播放仍走站内 YouTube/B站官方嵌入（见 media/scheduler.ts）。
// 密钥来源：Boss 后台表单优先，表单为空时用环境变量 TMDB_API_KEY（见 store.tmdbApiKey()）。
// 兼容两种凭据：v3 API Key（api_key 参数）与 v4 读取令牌（Bearer，eyJ 开头）。

const TMDB_API_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';
const FETCH_TIMEOUT_MS = 8000;

const SEARCH_TTL_MS = 10 * 60 * 1000;
const DETAIL_TTL_MS = 30 * 60 * 1000;
const cache = new Map<string, { expiresAt: number; value: unknown }>();

function cacheGet<T>(key: string): T | null {
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value as T;
  if (hit) cache.delete(key);
  return null;
}

function cacheSet(key: string, value: unknown, ttlMs: number) {
  if (cache.size > 500) cache.clear();
  cache.set(key, { expiresAt: Date.now() + ttlMs, value });
}

export function tmdbLanguage(siteLang: string | undefined): string {
  const map: Record<string, string> = {
    zh: 'zh-CN',
    en: 'en-US',
    ar: 'ar',
    es: 'es-ES',
    fr: 'fr-FR',
    ru: 'ru-RU',
  };
  return map[String(siteLang || 'zh').toLowerCase()] || 'zh-CN';
}

function imageUrl(path: unknown, size: 'w185' | 'w342' | 'w500' | 'w780' | 'original'): string | null {
  const p = String(path || '').trim();
  if (!p) return null;
  return `${TMDB_IMAGE_BASE}/${size}${p.startsWith('/') ? p : `/${p}`}`;
}

async function tmdbFetch(apiKey: string, path: string, params: Record<string, string>): Promise<any> {
  const key = String(apiKey || '').trim();
  if (!key) throw new Error('TMDB_NOT_CONFIGURED');
  const isBearer = key.startsWith('eyJ');
  const qs = new URLSearchParams(params);
  if (!isBearer) qs.set('api_key', key);
  const url = `${TMDB_API_BASE}${path}?${qs.toString()}`;
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      ...(isBearer ? { Authorization: `Bearer ${key}` } : {}),
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status === 401) throw new Error('TMDB_API_KEY_INVALID');
  if (res.status === 404) throw new Error('TMDB_NOT_FOUND');
  if (!res.ok) throw new Error(`TMDB_UPSTREAM_ERROR_${res.status}`);
  return res.json();
}

export interface TmdbTitleSummary {
  id: number;
  mediaType: 'movie' | 'tv';
  title: string;
  originalTitle: string;
  year: string;
  posterUrl: string | null;
  backdropUrl: string | null;
  rating: number;
  overview: string;
  popularity: number;
}

function toSummary(raw: any, forcedType?: 'movie' | 'tv'): TmdbTitleSummary | null {
  const mediaType = forcedType || (raw?.media_type === 'tv' ? 'tv' : raw?.media_type === 'movie' ? 'movie' : null);
  if (!mediaType || !raw?.id) return null;
  const title = String(raw.title || raw.name || '').trim();
  if (!title) return null;
  const dateStr = String(raw.release_date || raw.first_air_date || '');
  return {
    id: Number(raw.id),
    mediaType,
    title,
    originalTitle: String(raw.original_title || raw.original_name || ''),
    year: dateStr.slice(0, 4),
    posterUrl: imageUrl(raw.poster_path, 'w500'),
    backdropUrl: imageUrl(raw.backdrop_path, 'w780'),
    rating: Math.round(Number(raw.vote_average || 0) * 10) / 10,
    overview: String(raw.overview || ''),
    popularity: Number(raw.popularity || 0),
  };
}

export async function searchTmdbTitles(apiKey: string, query: string, siteLang?: string): Promise<TmdbTitleSummary[]> {
  const q = String(query || '').trim().slice(0, 80);
  if (!q) return [];
  const language = tmdbLanguage(siteLang);
  const cacheKey = `tmdb:search:${language}:${q.toLowerCase()}`;
  const cached = cacheGet<TmdbTitleSummary[]>(cacheKey);
  if (cached) return cached;
  const data = await tmdbFetch(apiKey, '/search/multi', {
    query: q,
    language,
    include_adult: 'false',
    page: '1',
  });
  const rows = Array.isArray(data?.results) ? data.results : [];
  const results = rows
    .map((r: any) => toSummary(r))
    .filter((r: TmdbTitleSummary | null): r is TmdbTitleSummary => Boolean(r))
    .sort((a: TmdbTitleSummary, b: TmdbTitleSummary) => b.popularity - a.popularity)
    .slice(0, 24);
  cacheSet(cacheKey, results, SEARCH_TTL_MS);
  return results;
}

export interface TmdbWatchProvider {
  name: string;
  logoUrl: string | null;
}

export interface TmdbWatchProviders {
  region: string;
  link: string | null;
  flatrate: TmdbWatchProvider[];
  free: TmdbWatchProvider[];
  ads: TmdbWatchProvider[];
  rent: TmdbWatchProvider[];
  buy: TmdbWatchProvider[];
}

function pickWatchProviders(raw: any): TmdbWatchProviders | null {
  const results = raw?.results;
  if (!results || typeof results !== 'object') return null;
  const preferred = ['JO', 'US', 'GB', 'AE', 'SA', 'EG', 'CN', 'TW', 'HK'];
  const region = preferred.find((r) => results[r]) || Object.keys(results)[0];
  if (!region) return null;
  const bucket = results[region] || {};
  const mapList = (list: any): TmdbWatchProvider[] =>
    (Array.isArray(list) ? list : []).slice(0, 10).map((p: any) => ({
      name: String(p?.provider_name || ''),
      logoUrl: imageUrl(p?.logo_path, 'w185'),
    })).filter((p: TmdbWatchProvider) => p.name);
  const out: TmdbWatchProviders = {
    region,
    link: bucket.link ? String(bucket.link) : null,
    flatrate: mapList(bucket.flatrate),
    free: mapList(bucket.free),
    ads: mapList(bucket.ads),
    rent: mapList(bucket.rent),
    buy: mapList(bucket.buy),
  };
  const hasAny = out.flatrate.length || out.free.length || out.ads.length || out.rent.length || out.buy.length;
  return hasAny ? out : null;
}

export interface TmdbTitleDetail extends TmdbTitleSummary {
  genres: string[];
  runtime: number | null;
  status: string;
  cast: Array<{ name: string; character: string; profileUrl: string | null }>;
  seasons: Array<{ seasonNumber: number; name: string; episodeCount: number; airDate: string | null }>;
  watchProviders: TmdbWatchProviders | null;
  // 外部编号：OMDb 评分（imdb）与 TVmaze 剧集匹配（imdb/tvdb）用
  imdbId: string | null;
  tvdbId: number | null;
}

export async function getTmdbDetail(
  apiKey: string,
  mediaType: 'movie' | 'tv',
  id: number,
  siteLang?: string
): Promise<TmdbTitleDetail> {
  const language = tmdbLanguage(siteLang);
  const cacheKey = `tmdb:detail:${mediaType}:${id}:${language}`;
  const cached = cacheGet<TmdbTitleDetail>(cacheKey);
  if (cached) return cached;
  const data = await tmdbFetch(apiKey, `/${mediaType}/${id}`, {
    language,
    append_to_response: 'credits,watch/providers,external_ids',
  });
  const summary = toSummary(data, mediaType);
  if (!summary) throw new Error('TMDB_NOT_FOUND');
  // 中文简介缺失时用英文补（TMDB 中文条目常有空简介）
  if (!summary.overview && language !== 'en-US') {
    try {
      const en = await tmdbFetch(apiKey, `/${mediaType}/${id}`, { language: 'en-US' });
      summary.overview = String(en?.overview || '');
    } catch {}
  }
  const castRaw = Array.isArray(data?.credits?.cast) ? data.credits.cast : [];
  const detail: TmdbTitleDetail = {
    ...summary,
    genres: (Array.isArray(data?.genres) ? data.genres : []).map((g: any) => String(g?.name || '')).filter(Boolean),
    runtime:
      mediaType === 'movie'
        ? (Number(data?.runtime || 0) || null)
        : (Array.isArray(data?.episode_run_time) && data.episode_run_time.length ? Number(data.episode_run_time[0]) || null : null),
    status: String(data?.status || ''),
    cast: castRaw.slice(0, 10).map((c: any) => ({
      name: String(c?.name || ''),
      character: String(c?.character || ''),
      profileUrl: imageUrl(c?.profile_path, 'w185'),
    })).filter((c: { name: string }) => c.name),
    seasons:
      mediaType === 'tv'
        ? (Array.isArray(data?.seasons) ? data.seasons : [])
            .filter((s: any) => Number(s?.season_number) > 0)
            .map((s: any) => ({
              seasonNumber: Number(s.season_number),
              name: String(s?.name || ''),
              episodeCount: Number(s?.episode_count || 0),
              airDate: s?.air_date ? String(s.air_date) : null,
            }))
        : [],
    watchProviders: pickWatchProviders(data?.['watch/providers']),
    imdbId: data?.external_ids?.imdb_id ? String(data.external_ids.imdb_id) : null,
    tvdbId: Number(data?.external_ids?.tvdb_id || 0) || null,
  };
  cacheSet(cacheKey, detail, DETAIL_TTL_MS);
  return detail;
}

export interface TmdbEpisode {
  episodeNumber: number;
  name: string;
  overview: string;
  airDate: string | null;
  stillUrl: string | null;
  runtime: number | null;
}

export async function getTmdbSeasonEpisodes(
  apiKey: string,
  id: number,
  seasonNumber: number,
  siteLang?: string
): Promise<TmdbEpisode[]> {
  const language = tmdbLanguage(siteLang);
  const cacheKey = `tmdb:season:${id}:${seasonNumber}:${language}`;
  const cached = cacheGet<TmdbEpisode[]>(cacheKey);
  if (cached) return cached;
  const data = await tmdbFetch(apiKey, `/tv/${id}/season/${seasonNumber}`, { language });
  const rows = Array.isArray(data?.episodes) ? data.episodes : [];
  const episodes: TmdbEpisode[] = rows.map((e: any) => ({
    episodeNumber: Number(e?.episode_number || 0),
    name: String(e?.name || ''),
    overview: String(e?.overview || ''),
    airDate: e?.air_date ? String(e.air_date) : null,
    stillUrl: imageUrl(e?.still_path, 'w342'),
    runtime: Number(e?.runtime || 0) || null,
  }));
  cacheSet(cacheKey, episodes, DETAIL_TTL_MS);
  return episodes;
}

// AI 搜剧：先按片名搜；结果太少时按人名搜（演员/导演的代表作），让「周星驰的喜剧」这类说法也能命中。
export async function searchTmdbForAi(
  apiKey: string,
  query: string,
  siteLang?: string
): Promise<TmdbTitleSummary[]> {
  const q = String(query || '').trim().slice(0, 80);
  if (!q) return [];
  const language = tmdbLanguage(siteLang);
  const cacheKey = `tmdb:ai-search:${language}:${q.toLowerCase()}`;
  const cached = cacheGet<TmdbTitleSummary[]>(cacheKey);
  if (cached) return cached;

  const byTitle = await searchTmdbTitles(apiKey, q, siteLang);
  let results = byTitle;
  if (byTitle.length < 3) {
    try {
      const personData = await tmdbFetch(apiKey, '/search/person', { query: q, language, page: '1' });
      const people = Array.isArray(personData?.results) ? personData.results : [];
      const person = people.find((p: any) => Number(p?.id) > 0);
      if (person) {
        const credits = await tmdbFetch(apiKey, `/person/${Number(person.id)}/combined_credits`, { language });
        const cast = Array.isArray(credits?.cast) ? credits.cast : [];
        const fromPerson = cast
          .map((c: any) => toSummary(c))
          .filter((r: TmdbTitleSummary | null): r is TmdbTitleSummary => Boolean(r))
          .sort((a: TmdbTitleSummary, b: TmdbTitleSummary) => b.popularity - a.popularity)
          .slice(0, 12);
        const seen = new Set(byTitle.map((r) => `${r.mediaType}-${r.id}`));
        results = [...byTitle, ...fromPerson.filter((r: TmdbTitleSummary) => !seen.has(`${r.mediaType}-${r.id}`))];
      }
    } catch {
      // 人名搜不到就只用片名结果，不报错
    }
  }
  const out = results.slice(0, 8);
  cacheSet(cacheKey, out, SEARCH_TTL_MS);
  return out;
}

// 每日推荐：trending/popular 电影+电视剧混合，以日期为种子轮换（每天不一样）。
// 同一天内结果稳定（缓存键含日期），跨天自动换一批。
function seededShuffle<T>(items: T[], seedText: string): T[] {
  let seed = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    seed ^= seedText.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const rand = () => {
    seed = Math.imul(seed ^ (seed >>> 15), 2246822519);
    seed ^= seed >>> 13;
    return (seed >>> 0) / 4294967296;
  };
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function dailySeedDate(now = new Date()): string {
  // 以 Asia/Amman 日期为准（用户时区），保证当地零点后换一批
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Amman' }).format(now);
}

export async function getTmdbDailyRecommendations(
  apiKey: string,
  siteLang?: string,
  limit = 24
): Promise<{ date: string; results: TmdbTitleSummary[] }> {
  const language = tmdbLanguage(siteLang);
  const date = dailySeedDate();
  const cacheKey = `tmdb:daily:${date}:${language}`;
  const cached = cacheGet<{ date: string; results: TmdbTitleSummary[] }>(cacheKey);
  if (cached) return cached;

  const endpoints: Array<{ path: string; type: 'movie' | 'tv' }> = [
    { path: '/trending/movie/week', type: 'movie' },
    { path: '/trending/tv/week', type: 'tv' },
    { path: '/movie/popular', type: 'movie' },
    { path: '/tv/popular', type: 'tv' },
  ];
  const seen = new Set<string>();
  const pool: TmdbTitleSummary[] = [];
  await Promise.allSettled(
    endpoints.map(async ({ path, type }) => {
      const data = await tmdbFetch(apiKey, path, { language, page: '1' });
      const rows = Array.isArray(data?.results) ? data.results : [];
      for (const r of rows) {
        const s = toSummary(r, type);
        if (!s || !s.posterUrl) continue;
        const key = `${s.mediaType}-${s.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        pool.push(s);
      }
    })
  );

  const shuffled = seededShuffle(pool, `one-daily-${date}`);
  const out = { date, results: shuffled.slice(0, Math.max(6, Math.min(30, limit))) };
  cacheSet(cacheKey, out, 6 * 60 * 60 * 1000);
  return out;
}
