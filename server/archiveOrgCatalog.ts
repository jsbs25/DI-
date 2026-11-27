// Internet Archive（archive.org）公版/CC 电影目录：免费、免密钥的正版补充片源。
// 只用 archive.org 官方 advancedsearch API 与官方嵌入播放器（archive.org/embed/<id>），
// 不抓取任何视频流地址。收录规则（宁缺毋滥）：
//   - 条目必须带 licenseurl，且明确为公有领域（publicdomain）或 CC 许可；无许可字段一律不显示；
//   - 标题含 trailer/sample/no audio 等非正片字样的条目不显示；
//   - 经典老片浏览区额外过滤成人/剥削片题材（本站是学习庭院）。
// archive.org 是非营利服务：请求克制（rows 小、字段少）+ 服务端缓存。

const ARCHIVE_SEARCH_URL = 'https://archive.org/advancedsearch.php';
const FETCH_TIMEOUT_MS = 8000;
const UA = 'ONE-Learning-Garden/1.0 (video center; contact via site)';

const TITLE_MATCH_TTL_MS = 30 * 60 * 1000;
const CLASSICS_TTL_MS = 6 * 60 * 60 * 1000;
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

export interface ArchiveFilm {
  identifier: string;
  title: string;
  year: string;
  runtimeSeconds: number | null;
  licenseUrl: string;
  licenseLabel: string;
  embedUrl: string;
  coverUrl: string;
  detailsUrl: string;
  downloads: number;
}

// 许可判定：只认公有领域与 CC。licenseurl 缺失或为其他权利声明的一律不收。
export function isOpenLicense(licenseUrl: unknown): boolean {
  const u = String(licenseUrl || '').toLowerCase();
  if (!u) return false;
  return (
    u.includes('creativecommons.org/publicdomain') ||
    u.includes('creativecommons.org/licenses') ||
    u.includes('publicdomain')
  );
}

function licenseLabelOf(licenseUrl: string): string {
  const u = licenseUrl.toLowerCase();
  if (u.includes('publicdomain')) return '公有领域';
  const m = u.match(/licenses\/([a-z-]+)\//);
  if (m) return `CC ${m[1].toUpperCase()}`;
  return 'CC 许可';
}

// archive.org 的 runtime 字段格式不统一： "96min" / "01:35:41" / "95:12" / 纯秒数
export function parseArchiveRuntime(raw: unknown): number | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  const minMatch = s.match(/^(\d+(?:\.\d+)?)\s*min/);
  if (minMatch) return Math.round(Number(minMatch[1]) * 60);
  if (/^\d+:\d{2}(:\d{2})?$/.test(s)) {
    const parts = s.split(':').map(Number);
    return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
  }
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n > 0 ? n : null;
  }
  return null;
}

const NON_FEATURE_PATTERNS = [
  'trailer',
  'teaser',
  'no audio',
  'no-audio',
  'sample',
  'preview',
  'clip',
  'excerpt',
  '预告',
  '片段',
  '花絮',
];

export function looksLikeNonFeature(title: string): boolean {
  const t = String(title || '').toLowerCase();
  return NON_FEATURE_PATTERNS.some((p) => t.includes(p));
}

// 学习庭院过滤：成人/剥削片题材不进经典老片浏览区
const ADULT_PATTERNS = [
  'sex',
  'erotic',
  'erotica',
  'nude',
  'nudist',
  'porn',
  'adult',
  'burlesque',
  'striptease',
  'exploitation',
  'reefer madness',
  'marihuana',
  'marijuana',
];

export function looksAdultThemed(title: string, subject: unknown): boolean {
  const hay = `${String(title || '')} ${Array.isArray(subject) ? subject.join(' ') : String(subject || '')}`.toLowerCase();
  return ADULT_PATTERNS.some((p) => hay.includes(p));
}

function toFilm(doc: any): ArchiveFilm | null {
  const identifier = String(doc?.identifier || '').trim();
  const title = String(doc?.title || '').trim();
  const licenseUrl = String(doc?.licenseurl || '').trim();
  if (!identifier || !title || !isOpenLicense(licenseUrl)) return null;
  return {
    identifier,
    title,
    year: doc?.year ? String(doc.year).slice(0, 4) : '',
    runtimeSeconds: parseArchiveRuntime(doc?.runtime),
    licenseUrl,
    licenseLabel: licenseLabelOf(licenseUrl),
    embedUrl: `https://archive.org/embed/${encodeURIComponent(identifier)}`,
    coverUrl: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
    detailsUrl: `https://archive.org/details/${encodeURIComponent(identifier)}`,
    downloads: Number(doc?.downloads || 0),
  };
}

async function archiveSearch(params: Record<string, string>): Promise<any[]> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) qs.set(k, v);
  for (const f of ['identifier', 'title', 'year', 'licenseurl', 'runtime', 'downloads', 'subject']) {
    qs.append('fl[]', f);
  }
  qs.set('output', 'json');
  const res = await fetch(`${ARCHIVE_SEARCH_URL}?${qs.toString()}`, {
    headers: { Accept: 'application/json', 'User-Agent': UA },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`ARCHIVE_HTTP_${res.status}`);
  const data: any = await res.json();
  return Array.isArray(data?.response?.docs) ? data.response.docs : [];
}

function escapeLucene(text: string): string {
  return text.replace(/[+\-!(){}\[\]^"~*?:\\/]/g, ' ').replace(/\s+/g, ' ').trim();
}

// 按片名（+年份）找档案馆正版条目。先带年份查，查不到再放宽年份。
export async function searchArchiveOrgFilms(title: string, year?: string): Promise<ArchiveFilm[]> {
  const t = escapeLucene(String(title || ''));
  if (!t) return [];
  const y = String(year || '').slice(0, 4);
  const cacheKey = `archive:match:${t.toLowerCase()}:${y}`;
  const cached = cacheGet<ArchiveFilm[]>(cacheKey);
  if (cached) return cached;

  // 限定 feature_films 馆藏：这是档案馆官方整理的公版经典电影收藏。
  // opensource_movies 等用户上传区里存在盗版上传冒充 CC 许可的条目（如现代商业片标 CC BY-NC-ND），
  // 只认官方馆藏 + 明确许可字段，宁缺毋滥。
  const base = `title:(${t}) AND collection:feature_films AND mediatype:movies AND licenseurl:*creativecommons*`;
  const attempts = y && /^\d{4}$/.test(y) ? [`${base} AND year:${y}`, base] : [base];
  let films: ArchiveFilm[] = [];
  for (const q of attempts) {
    const docs = await archiveSearch({ q, rows: '12', 'sort[]': 'downloads desc' });
    films = docs
      .map(toFilm)
      .filter((f): f is ArchiveFilm => Boolean(f))
      .filter((f) => !looksLikeNonFeature(f.title))
      .filter((f) => !looksAdultThemed(f.title, ''));
    if (films.length > 0) break;
  }
  cacheSet(cacheKey, films, TITLE_MATCH_TTL_MS);
  return films;
}

// 经典老片浏览区：feature_films 馆藏里下载量最高的公版/CC 电影（过滤成人题材与非正片）
export async function getArchiveOrgClassics(limit = 18): Promise<ArchiveFilm[]> {
  const cacheKey = `archive:classics:${limit}`;
  const cached = cacheGet<ArchiveFilm[]>(cacheKey);
  if (cached) return cached;
  const docs = await archiveSearch({
    q: 'collection:feature_films AND mediatype:movies AND licenseurl:*creativecommons*',
    rows: '60',
    'sort[]': 'downloads desc',
  });
  const films = docs
    .map((d) => ({ film: toFilm(d), subject: d?.subject }))
    .filter((x): x is { film: ArchiveFilm; subject: unknown } => Boolean(x.film))
    .filter((x) => !looksLikeNonFeature(x.film.title))
    .filter((x) => !looksAdultThemed(x.film.title, x.subject))
    .map((x) => x.film)
    .slice(0, Math.max(1, Math.min(30, limit)));
  cacheSet(cacheKey, films, CLASSICS_TTL_MS);
  return films;
}
