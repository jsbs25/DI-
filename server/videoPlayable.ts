// 站内正版播放匹配：为 TMDB 详情页找「可信正片」。
// 只用三类正规来源，全部走官方嵌入播放器：
//   1. B站（哔哩哔哩）官方嵌入 player.bilibili.com/player.html —— 中文影视优先；
//   2. YouTube 官方嵌入 youtube.com/embed；
//   3. Internet Archive 官方嵌入 archive.org/embed（仅公版/CC 条目，见 archiveOrgCatalog.ts）。
// 禁止抓取任何平台的视频流地址（盗链），禁止盗版聚合/采集站/刮取器。
//
// 匹配原则：宁缺毋滥。按「标题匹配 + 时长接近片长/单集时长 + 官方/认证账号」打分，
// 解说/剪辑/片段/预告/音乐类一律过滤；没有达到可信线的源就返回空，
// 前端诚实显示「站内暂无正片，去正版平台看」，不拿垃圾视频充数。

import { buildBilibiliEmbedUrl, searchBilibiliVideos, type BilibiliVideoResult } from './bilibiliCrawler.ts';
import { searchYouTubeVideos } from './youtubeSearch.ts';
import { searchArchiveOrgFilms, type ArchiveFilm } from './archiveOrgCatalog.ts';
import { enrichVideoItem } from './media/catalog.ts';
import type { ResolvedRegion } from '../src/types/media.ts';

export interface PlayableQuery {
  title: string;
  originalTitle?: string;
  year?: string;
  runtimeMinutes?: number | null;
  mediaType: 'movie' | 'tv';
  season?: number | null;
  episode?: number | null;
  episodeRuntimeMinutes?: number | null;
  region?: ResolvedRegion;
}

export interface PlayableSource {
  video: any;
  sourceLabel: string;
  matchScore: number;
}

const CACHE_TTL_MS = 30 * 60 * 1000;
const cache = new Map<string, { expiresAt: number; value: PlayableSource[] }>();

function cacheGet(key: string): PlayableSource[] | null {
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  if (hit) cache.delete(key);
  return null;
}

function cacheSet(key: string, value: PlayableSource[]) {
  if (cache.size > 300) cache.clear();
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value });
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

// ---------- 标题归一化与相似度 ----------

export function normalizeTitle(text: string): string {
  // 只去掉标点/括号字符，保留括号里的内容：《功夫》里的「功夫」正是片名本身，
  // 整段删掉会让正片匹配不到、也会藏起「功夫2」这类续集标记。
  return String(text || '')
    .toLowerCase()
    .replace(/[\s·・,，。.:：;；!！?？'"“”‘’\-—_~|/\\()（）[\]{}<>《》【】「」『』#@]+/g, '')
    .trim();
}

function longestCommonSubstring(a: string, b: string): number {
  if (!a || !b) return 0;
  const prev = new Array(b.length + 1).fill(0);
  let best = 0;
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) best = cur[j];
      }
    }
    prev.splice(0, prev.length, ...cur);
  }
  return best;
}

// 候选标题与片名的匹配分（0–40）
export function titleMatchScore(candidateTitle: string, filmTitles: string[]): number {
  const cand = normalizeTitle(candidateTitle);
  if (!cand) return 0;
  let best = 0;
  for (const ft of filmTitles) {
    const film = normalizeTitle(ft);
    if (!film) continue;
    let score = 0;
    if (cand === film) score = 40;
    else if (cand.includes(film)) score = 32;
    else if (film.includes(cand) && cand.length >= 2) score = 22;
    else {
      const cover = longestCommonSubstring(cand, film) / film.length;
      if (cover >= 0.8) score = 28;
      else if (cover >= 0.6) score = 20;
      else if (cover >= 0.45) score = 12;
    }
    // 短片名（如《功夫》只有 2 个字，也是类型词）：埋在长标题后面的多半是蹭标签/类型词，
    // 不是这部片。出现在开头才算数，越靠后证据越弱（官方账号仍可凭账号分补回来）。
    if (film.length <= 3 && score > 0 && cand !== film) {
      const idx = cand.indexOf(film);
      if (idx > 6) score = Math.min(score, 12);
      else if (idx > 0) score = Math.min(score, 28);
    }
    best = Math.max(best, score);
  }
  return best;
}

// 续集误伤：找《功夫》时《功夫2》是另一部片。候选标题里出现「片名+单个数字」
// （如「功夫2上映」「Kung Fu Hustle 2」）、而片名本身不带数字尾巴时重罚
// （片名自带数字如《速度与激情9》不受影响；「功夫2004」这类年份不算续集）。
export function sequelPenalty(candidateTitle: string, filmTitles: string[]): number {
  const cand = normalizeTitle(candidateTitle);
  if (!cand) return 0;
  for (const ft of filmTitles) {
    const film = normalizeTitle(ft);
    if (!film || /\d$/.test(film)) continue;
    let idx = cand.indexOf(film);
    while (idx >= 0) {
      const rest = cand.slice(idx + film.length);
      if (/^\d(?!\d{3})/.test(rest)) return 25;
      idx = cand.indexOf(film, idx + 1);
    }
  }
  return 0;
}

// ---------- 垃圾内容过滤 ----------

const JUNK_PATTERNS = [
  '解说',
  '剪辑',
  '片段',
  '预告',
  '花絮',
  '混剪',
  '盘点',
  '吐槽',
  '影评',
  '速看',
  '看片',
  '几分钟',
  '三分钟',
  '分钟看完',
  '带你看',
  '故事梗概',
  '结局解析',
  '剧情解析',
  '名场面',
  '高能片段',
  '彩蛋',
  '幕后',
  '访谈',
  '采访',
  '发布会',
  // 反应类（老外看X = 看片反应，不是正片本身）
  '老外看',
  '外国人看',
  '看哭了',
  '看傻了',
  // 音乐类（找正片/整集时不是目标）
  '单曲',
  '循环',
  '纯音乐',
  '主题曲',
  '片头曲',
  '片尾曲',
  'ost',
  'bgm',
  '音乐合集',
  'trailer',
  'teaser',
  'review',
  'reaction',
  'recap',
  'explained',
  'highlight',
  'behind the scenes',
  'making of',
  'interview',
  'clip from',
  'scene from',
];

export function isJunkTitle(title: string): boolean {
  const t = String(title || '').toLowerCase();
  return JUNK_PATTERNS.some((p) => t.includes(p));
}

const FULL_MARKERS = ['完整版', '全集', '正片', '完整电影', '完整版电影', 'full movie', 'complete film', 'full film'];

function hasFullMarker(title: string): boolean {
  const t = String(title || '').toLowerCase();
  return FULL_MARKERS.some((p) => t.includes(p));
}

// ---------- 官方账号识别 ----------

const BILI_OFFICIAL_STRONG = [
  '哔哩哔哩电影',
  '哔哩哔哩电视剧',
  '哔哩哔哩纪录片',
  '哔哩哔哩国创',
  '哔哩哔哩综艺',
  '哔哩哔哩动漫',
  '哔哩哔哩番剧',
  '哔哩哔哩',
  'cctv',
  '央视',
  '电影频道',
  '1905电影网',
  '芒果tv',
  '腾讯视频',
  '爱奇艺',
  '优酷',
  '华策影视',
  '正午阳光',
  '新丽传媒',
  '柠萌影视',
  '耀客传媒',
  '万达影视',
  '博纳影业',
  '光线传媒',
  '华谊兄弟',
  '中国电影',
  '欢喜传媒',
  'tvb',
  '凤凰卫视',
  '湖南卫视',
  '浙江卫视',
  '江苏卫视',
  '东方卫视',
  '北京卫视',
  '广东卫视',
];

const OFFICIAL_WEAK_HINTS = ['官方', '出品', '发行', '影视', '传媒', '电影', '剧场', '工作室', '影业', '卫视', '电视台'];

const YT_OFFICIAL_STRONG = [
  'warner',
  'universal',
  'paramount',
  'sony pictures',
  'disney',
  'netflix',
  'amazon prime',
  'apple tv',
  'a24',
  'neon',
  'lionsgate',
  'mgm',
  '20th century',
  'tvb',
  'cctv',
  '央视',
  '官方',
  '芒果',
  '华视',
  '三立',
  '民视',
  '公视',
  '中天',
  '东森',
  '纬来',
  '八大',
  '卫视',
  '电影频道',
];

// 0 = 非官方，1 = 疑似官方（弱提示），2 = 强官方账号
export function officialLevel(author: string, platform: 'bilibili' | 'youtube'): number {
  const a = String(author || '').toLowerCase().replace(/\s+/g, '');
  if (!a) return 0;
  const strong = platform === 'bilibili' ? BILI_OFFICIAL_STRONG : YT_OFFICIAL_STRONG;
  if (strong.some((s) => a.includes(s.replace(/\s+/g, '')))) return 2;
  if (OFFICIAL_WEAK_HINTS.some((s) => a.includes(s))) return 1;
  return 0;
}

// ---------- 时长 ----------

export function parseDurationToSeconds(duration: string | number | undefined): number {
  if (typeof duration === 'number') return duration > 0 ? duration : 0;
  const s = String(duration || '').trim();
  if (!s) return 0;
  if (/^\d+:\d{2}(:\d{2})?$/.test(s)) {
    const parts = s.split(':').map(Number);
    return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// 时长匹配分（0–30）；返回 -1 表示直接淘汰（明显不是正片/整集）
export function durationScore(durationSeconds: number, q: PlayableQuery): number {
  if (!durationSeconds || durationSeconds <= 0) return 0;
  if (q.mediaType === 'movie') {
    const runtime = Number(q.runtimeMinutes || 0);
    if (runtime > 0) {
      const ratio = durationSeconds / (runtime * 60);
      if (ratio < 0.35) return -1;
      if (ratio >= 0.8 && ratio <= 1.25) return 30;
      if (ratio >= 0.65 && ratio <= 1.45) return 20;
      if (ratio >= 0.5 && ratio <= 1.6) return 10;
      return 0;
    }
    if (durationSeconds < 30 * 60) return -1;
    if (durationSeconds >= 70 * 60) return 18;
    if (durationSeconds >= 50 * 60) return 10;
    return 0;
  }
  // 电视剧单集
  const epRuntime = Number(q.episodeRuntimeMinutes || q.runtimeMinutes || 0);
  if (epRuntime > 0) {
    const ratio = durationSeconds / (epRuntime * 60);
    if (ratio < 0.3) return -1;
    if (ratio >= 0.7 && ratio <= 1.35) return 30;
    if (ratio >= 0.5 && ratio <= 1.6) return 18;
    return 0;
  }
  if (durationSeconds < 8 * 60) return -1;
  if (durationSeconds >= 12 * 60 && durationSeconds <= 110 * 60) return 14;
  return 0;
}

// ---------- 剧集集数匹配 ----------

// 返回：15 = 集数对上；0 = 没标集数；-1 = 标了别的集数（淘汰）
export function episodeScore(title: string, season: number | null | undefined, episode: number | null | undefined): number {
  if (!episode) return 0;
  const t = String(title || '');
  const cnMatch = t.match(/第\s*(\d+)\s*集/);
  if (cnMatch) return Number(cnMatch[1]) === episode ? 15 : -1;
  const seMatch = t.match(/[Ss](\d{1,2})\s*[Ee](\d{1,3})/);
  if (seMatch) {
    const sOk = !season || Number(seMatch[1]) === season;
    return sOk && Number(seMatch[2]) === episode ? 15 : -1;
  }
  const epMatch = t.match(/\bEP?\s*(\d{1,3})\b/i);
  if (epMatch) return Number(epMatch[1]) === episode ? 15 : -1;
  return 0;
}

const SCORE_THRESHOLD = 55;

interface ScoredCandidate {
  score: number;
  sourceRank: number; // 0 B站，1 YouTube，2 档案馆（同分时按可信度排序）
  sourceLabel: string;
  video: any;
}

// 导出供单元测试直接验证打分全链路（含年份防误认、续集、官方加分）
export function scoreCandidate(args: {
  title: string;
  author: string;
  durationSeconds: number;
  platform: 'bilibili' | 'youtube' | 'archive';
  q: PlayableQuery;
}): number {
  const { title, author, durationSeconds, platform, q } = args;
  if (isJunkTitle(title)) return -1;
  const filmTitles = [q.title, q.originalTitle || ''].filter(Boolean);
  const tScore = titleMatchScore(title, filmTitles);
  // 标题证据太弱（相似度不足一半）直接淘汰：光靠时长+集数凑分会把别的剧误认成本剧
  if (tScore < 20) return -1;
  const dScore = durationScore(durationSeconds, q);
  if (dScore < 0) return -1;
  let score = tScore + dScore - sequelPenalty(title, filmTitles);
  let level = 0;
  if (platform !== 'archive') {
    level = officialLevel(author, platform);
    score += level === 2 ? 25 : level === 1 ? 10 : 0;
  }
  if (q.mediaType === 'tv' && q.episode) {
    const eScore = episodeScore(title, q.season, q.episode);
    if (eScore < 0) return -1;
    score += eScore;
    // 找某一集时：既没标集数、又不是官方账号的，多半不是这一集（合集/音乐/搬运），压分
    if (eScore === 0 && level === 0) score -= 15;
  }
  if (hasFullMarker(title)) score += 8;
  const year = String(q.year || '').slice(0, 4);
  if (year && /^\d{4}$/.test(year) && title.includes(year)) score += 5;
  score -= yearMismatchPenalty(title, q.year);
  return score;
}

// 年份对不上重罚：找 1968 年的《活死人之夜》时，标题写着 (1990) 的是翻拍版，
// 是另一部片。标题里出现四位年份且与目标年份不一致时扣分（无年份不扣）。
export function yearMismatchPenalty(title: string, year?: string): number {
  const y = String(year || '').slice(0, 4);
  if (!/^\d{4}$/.test(y)) return 0;
  const years = String(title || '').match(/(?:19|20)\d{2}/g);
  if (!years || years.length === 0) return 0;
  return years.includes(y) ? 0 : 20;
}

// ---------- 候选 → VideoItem 形状 ----------

function bilibiliToVideo(b: BilibiliVideoResult, region: ResolvedRegion) {
  return enrichVideoItem(
    {
      id: b.id || `bili_${b.bvid}`,
      creatorId: `bili_${b.authorMid || b.bvid}`,
      creator: {
        displayName: b.author || 'Bilibili UP主',
        username: `bili_${b.authorMid || 'creator'}`,
        avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120&auto=format&fit=crop&q=80',
        countryCode: 'CN',
      },
      title: b.title,
      description: b.description || 'Bilibili 官方嵌入播放器',
      videoUrl: '',
      embedUrl: buildBilibiliEmbedUrl(b.bvid, false),
      sourceUrl: b.sourceUrl || `https://www.bilibili.com/video/${b.bvid}`,
      source: 'Bilibili',
      bvid: b.bvid,
      thumbnailUrl: b.pic || '',
      duration: b.duration || '00:00',
      viewsCount: typeof b.play === 'number' ? b.play : parseInt(String(b.play || '0').replace(/[^\d]/g, ''), 10) || 0,
      likesCount: 0,
      liked: false,
      category: 'Bilibili',
      countryName: 'China',
      createdAt: new Date().toISOString(),
    },
    region
  );
}

function youtubeToVideo(yt: any, region: ResolvedRegion) {
  const m = String(yt.url || yt.sourceUrl || '').match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  const videoId = m?.[1];
  if (!videoId) return null;
  const channel = String(yt.snippet || '').split(' · ')[0] || 'YouTube';
  return enrichVideoItem(
    {
      id: `yt_${videoId}`,
      creatorId: `yt_${videoId}`,
      creator: {
        displayName: channel,
        username: 'youtube',
        avatar: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=120&auto=format&fit=crop&q=80',
        countryCode: 'US',
      },
      title: yt.title,
      description: yt.snippet || 'YouTube 官方嵌入视频',
      videoUrl: '',
      embedUrl: `https://www.youtube.com/embed/${videoId}?enablejsapi=1&rel=0`,
      sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
      source: 'YouTube',
      videoId,
      thumbnailUrl: yt.thumbnailUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      duration: yt.duration || '00:00',
      viewsCount: 0,
      likesCount: 0,
      liked: false,
      category: 'YouTube',
      countryName: 'Global',
      createdAt: new Date().toISOString(),
    },
    region
  );
}

export function archiveFilmToVideo(f: ArchiveFilm, region: ResolvedRegion) {
  const mins = f.runtimeSeconds ? Math.round(f.runtimeSeconds / 60) : 0;
  return enrichVideoItem(
    {
      id: `archive_${f.identifier}`,
      creatorId: 'internet-archive',
      creator: {
        displayName: 'Internet Archive',
        username: 'internet-archive',
        avatar: 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=120&auto=format&fit=crop&q=80',
        countryCode: 'US',
      },
      title: f.title,
      description: `Internet Archive 公版馆藏（${f.licenseLabel}）· 官方嵌入播放器`,
      videoUrl: '',
      embedUrl: f.embedUrl,
      sourceUrl: f.detailsUrl,
      source: 'Internet Archive',
      thumbnailUrl: f.coverUrl,
      duration: mins > 0 ? `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}:00`.replace(/^0:/, '') : '00:00',
      viewsCount: f.downloads || 0,
      likesCount: 0,
      liked: false,
      category: '经典老片',
      countryName: 'Global',
      createdAt: new Date().toISOString(),
    },
    region
  );
}

// ---------- 主入口 ----------

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export async function findPlayableSources(q: PlayableQuery): Promise<PlayableSource[]> {
  const title = String(q.title || '').trim();
  if (!title) return [];
  const region: ResolvedRegion = q.region || 'overseas';
  const cacheKey = [
    'playable',
    q.mediaType,
    normalizeTitle(title),
    normalizeTitle(q.originalTitle || ''),
    q.year || '',
    q.runtimeMinutes || '',
    q.season || '',
    q.episode || '',
    q.episodeRuntimeMinutes || '',
  ].join(':');
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const isMovie = q.mediaType === 'movie';
  const orig = String(q.originalTitle || '').trim();
  const biliQueries: string[] = [];
  const ytQueries: string[] = [];

  if (isMovie) {
    biliQueries.push(title, `${title} 完整版`);
    if (orig && orig !== title) biliQueries.push(orig);
    ytQueries.push(`${orig || title} full movie`, title);
  } else if (q.episode) {
    biliQueries.push(`${title} 第${q.episode}集`);
    if (q.season) biliQueries.push(`${title} S${pad2(q.season)}E${pad2(q.episode)}`);
    if (orig && orig !== title) biliQueries.push(`${orig} 第${q.episode}集`);
    ytQueries.push(`${orig || title} S${pad2(q.season || 1)}E${pad2(q.episode)}`, `${title} 第${q.episode}集`);
  } else {
    biliQueries.push(title);
    ytQueries.push(orig || title);
  }

  const candidates: ScoredCandidate[] = [];

  const biliJobs = [...new Set(biliQueries)].slice(0, 3).map(async (bq) => {
    const rows = await withTimeout(searchBilibiliVideos(bq, 12).catch(() => [] as BilibiliVideoResult[]), 9000, []);
    for (const b of rows) {
      const score = scoreCandidate({
        title: b.title,
        author: b.author,
        durationSeconds: b.durationSeconds || parseDurationToSeconds(b.duration),
        platform: 'bilibili',
        q,
      });
      if (score >= SCORE_THRESHOLD) {
        candidates.push({
          score,
          sourceRank: 0,
          sourceLabel: officialLevel(b.author, 'bilibili') === 2 ? '哔哩哔哩官方' : '哔哩哔哩',
          video: bilibiliToVideo(b, region),
        });
      }
    }
  });

  const ytJobs = [...new Set(ytQueries)].slice(0, 2).map(async (yq) => {
    const rows = await withTimeout(searchYouTubeVideos(yq, 10).catch(() => []), 9000, []);
    for (const yt of rows as any[]) {
      const channel = String(yt.snippet || '').split(' · ')[0] || '';
      const score = scoreCandidate({
        title: yt.title,
        author: channel,
        durationSeconds: parseDurationToSeconds(yt.duration),
        platform: 'youtube',
        q,
      });
      if (score >= SCORE_THRESHOLD) {
        const video = youtubeToVideo(yt, region);
        if (video) {
          candidates.push({
            score,
            sourceRank: 1,
            sourceLabel: officialLevel(channel, 'youtube') === 2 ? 'YouTube 官方' : 'YouTube',
            video,
          });
        }
      }
    }
  });

  const archiveJob = isMovie
    ? (async () => {
        const films = await withTimeout(
          searchArchiveOrgFilms(orig || title, q.year).catch(() => [] as ArchiveFilm[]),
          9000,
          []
        );
        for (const f of films) {
          const score = scoreCandidate({
            title: f.title,
            author: '',
            durationSeconds: f.runtimeSeconds || 0,
            platform: 'archive',
            q,
          });
          // 档案馆条目时长字段常缺失：无时长时只看标题+年份，门槛单独放宽
          const effective = f.runtimeSeconds ? score : titleMatchScore(f.title, [title, orig]) >= 28 ? 56 : -1;
          if (effective >= SCORE_THRESHOLD) {
            candidates.push({
              score: effective,
              sourceRank: 2,
              sourceLabel: `Internet Archive · ${f.licenseLabel}`,
              video: archiveFilmToVideo(f, region),
            });
          }
        }
      })()
    : Promise.resolve();

  await Promise.allSettled([...biliJobs, ...ytJobs, archiveJob]);

  const seen = new Set<string>();
  const deduped = candidates
    .sort((a, b) => b.score - a.score || a.sourceRank - b.sourceRank)
    .filter((c) => {
      const key = String(c.video.id || '');
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 6)
    .map((c) => ({ video: c.video, sourceLabel: c.sourceLabel, matchScore: c.score }));

  cacheSet(cacheKey, deduped);
  return deduped;
}

// 每日推荐用：这部作品站内有没有可信正片（结果走同一缓存）
export async function hasPlayableSource(q: PlayableQuery): Promise<boolean> {
  try {
    const sources = await findPlayableSources(q);
    return sources.length > 0;
  } catch {
    return false;
  }
}
