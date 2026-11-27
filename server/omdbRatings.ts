// OMDb 评分补充：按 IMDb 编号取 IMDb / Rotten Tomatoes / Metacritic 评分，服务端持有密钥。
// 密钥来源：Boss 后台表单优先，表单为空时用环境变量 OMDB_API_KEY（见 store.omdbApiKey()）。
// 未配置密钥时一律返回 null，前端不显示评分区块、不报错。

const OMDB_API_BASE = 'https://www.omdbapi.com';
const FETCH_TIMEOUT_MS = 8000;
const RATINGS_TTL_MS = 24 * 60 * 60 * 1000;

const cache = new Map<string, { expiresAt: number; value: OmdbRatings | null }>();

export interface OmdbRatings {
  imdbRating: string | null;
  imdbVotes: string | null;
  rottenTomatoes: string | null;
  metacritic: string | null;
}

export async function getOmdbRatings(apiKey: string, imdbId: string): Promise<OmdbRatings | null> {
  const key = String(apiKey || '').trim();
  const id = String(imdbId || '').trim();
  if (!key || !/^tt\d+$/.test(id)) return null;

  const hit = cache.get(id);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  if (hit) cache.delete(id);

  const res = await fetch(`${OMDB_API_BASE}/?i=${encodeURIComponent(id)}&apikey=${encodeURIComponent(key)}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status === 401) throw new Error('OMDB_API_KEY_INVALID');
  if (!res.ok) throw new Error(`OMDB_UPSTREAM_ERROR_${res.status}`);
  const data: any = await res.json();
  if (data?.Response === 'False') {
    cache.set(id, { expiresAt: Date.now() + RATINGS_TTL_MS, value: null });
    return null;
  }
  const ratingsArr: any[] = Array.isArray(data?.Ratings) ? data.Ratings : [];
  const pick = (source: string) => {
    const row = ratingsArr.find((r) => String(r?.Source || '') === source);
    const v = row?.Value ? String(row.Value).trim() : '';
    return v && v !== 'N/A' ? v : null;
  };
  const imdbRatingRaw = String(data?.imdbRating || '').trim();
  const out: OmdbRatings = {
    imdbRating: imdbRatingRaw && imdbRatingRaw !== 'N/A' ? imdbRatingRaw : pick('Internet Movie Database'),
    imdbVotes: data?.imdbVotes && String(data.imdbVotes) !== 'N/A' ? String(data.imdbVotes) : null,
    rottenTomatoes: pick('Rotten Tomatoes'),
    metacritic: pick('Metacritic'),
  };
  const hasAny = out.imdbRating || out.rottenTomatoes || out.metacritic;
  const value = hasAny ? out : null;
  if (cache.size > 500) cache.clear();
  cache.set(id, { expiresAt: Date.now() + RATINGS_TTL_MS, value });
  return value;
}
