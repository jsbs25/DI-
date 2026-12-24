export type FavoriteTone = 'slate' | 'blue' | 'crimson' | 'emerald' | 'amber' | 'indigo' | 'stone' | 'zinc';

export interface FavoriteSite {
  id: string;
  title: string;
  url: string;
  tone: FavoriteTone;
}

export interface RecentVisit {
  url: string;
  title: string;
  hostname: string;
  visitedAt: number;
}

const FAVORITES_STORAGE_KEY = 'one.safari.favorites.v1';
const RECENT_STORAGE_KEY = 'one.safari.recent.v1';
const MAX_FAVORITES = 24;
const MAX_RECENT = 30;

export const DEFAULT_FAVORITES: FavoriteSite[] = [
  { id: 'fav_google', title: 'Google', url: 'https://www.google.com', tone: 'blue' },
  { id: 'fav_youtube', title: 'YouTube', url: 'https://www.youtube.com', tone: 'crimson' },
  { id: 'fav_bing', title: 'Bing', url: 'https://www.bing.com', tone: 'indigo' },
  { id: 'fav_wikipedia', title: 'Wikipedia', url: 'https://en.wikipedia.org', tone: 'stone' },
  { id: 'fav_github', title: 'GitHub', url: 'https://github.com', tone: 'zinc' },
  { id: 'fav_apple', title: 'Apple', url: 'https://www.apple.com', tone: 'slate' },
  { id: 'fav_arxiv', title: 'arXiv', url: 'https://arxiv.org', tone: 'amber' },
  { id: 'fav_bbc', title: 'BBC', url: 'https://www.bbc.com', tone: 'emerald' },
];

const TONE_POOL: FavoriteTone[] = ['slate', 'blue', 'stone', 'indigo', 'emerald', 'amber', 'crimson', 'zinc'];

export function pickToneForHost(hostname: string): FavoriteTone {
  let hash = 0;
  for (let i = 0; i < hostname.length; i += 1) {
    hash = (hash * 31 + hostname.charCodeAt(i)) >>> 0;
  }
  return TONE_POOL[hash % TONE_POOL.length];
}

export function extractDisplayDomain(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname.replace(/^www\./i, '') || rawUrl;
  } catch {
    return rawUrl;
  }
}

export function extractSiteMonogram(title: string, rawUrl: string): string {
  const domain = extractDisplayDomain(rawUrl);
  const cleanTitle = title.trim();
  if (cleanTitle) {
    const first = Array.from(cleanTitle)[0];
    if (first) return first.toUpperCase();
  }
  const firstDomainChar = Array.from(domain)[0];
  return firstDomainChar ? firstDomainChar.toUpperCase() : 'W';
}

export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 4096) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function isFavoriteSite(value: unknown): value is FavoriteSite {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<FavoriteSite>;
  return (
    typeof item.id === 'string' &&
    item.id.length > 0 &&
    item.id.length <= 120 &&
    typeof item.title === 'string' &&
    item.title.length > 0 &&
    item.title.length <= 120 &&
    isHttpUrl(item.url)
  );
}

function isRecentVisit(value: unknown): value is RecentVisit {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<RecentVisit>;
  return (
    isHttpUrl(item.url) &&
    typeof item.title === 'string' &&
    typeof item.hostname === 'string' &&
    typeof item.visitedAt === 'number' &&
    Number.isFinite(item.visitedAt)
  );
}

export function loadFavorites(): FavoriteSite[] {
  if (typeof window === 'undefined') return DEFAULT_FAVORITES;
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (raw === null) return DEFAULT_FAVORITES;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_FAVORITES;
    return parsed.filter(isFavoriteSite).slice(0, MAX_FAVORITES);
  } catch {
    return DEFAULT_FAVORITES;
  }
}

export function saveFavorites(items: FavoriteSite[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_FAVORITES)));
  } catch {
    // Ignore storage quota errors in restricted browsing contexts.
  }
}

export function normalizeUrlKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`.toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

export function isFavoriteUrl(items: FavoriteSite[], rawUrl: string): boolean {
  if (!rawUrl) return false;
  const key = normalizeUrlKey(rawUrl);
  return items.some((item) => normalizeUrlKey(item.url) === key);
}

export function createFavoriteItem(title: string, url: string): FavoriteSite {
  const host = extractDisplayDomain(url);
  return {
    id: `fav_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: title.trim() || host,
    url,
    tone: pickToneForHost(host),
  };
}

export function loadRecentVisits(): RecentVisit[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isRecentVisit).slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

export function saveRecentVisits(items: RecentVisit[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_RECENT)));
  } catch {
    // Ignore storage quota errors in restricted browsing contexts.
  }
}

export function pushRecentVisit(existing: RecentVisit[], url: string, title: string): RecentVisit[] {
  if (!isHttpUrl(url)) return existing;
  const key = normalizeUrlKey(url);
  const hostname = extractDisplayDomain(url);
  const cleanTitle = title.trim() || hostname;
  const entry: RecentVisit = {
    url,
    title: cleanTitle,
    hostname,
    visitedAt: Date.now(),
  };
  const next = [entry, ...existing.filter((item) => normalizeUrlKey(item.url) !== key)].slice(0, MAX_RECENT);
  saveRecentVisits(next);
  return next;
}

export function formatRelativeVisitTime(timestamp: number, uiLang: 'zh' | 'en' | 'ar'): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) {
    return uiLang === 'zh' ? '刚刚' : uiLang === 'ar' ? 'الآن' : 'Just now';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return uiLang === 'zh' ? `${diffMin} 分钟前` : uiLang === 'ar' ? `منذ ${diffMin} د` : `${diffMin}m ago`;
  }
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) {
    return uiLang === 'zh' ? `${diffHour} 小时前` : uiLang === 'ar' ? `منذ ${diffHour} س` : `${diffHour}h ago`;
  }
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) {
    return uiLang === 'zh' ? `${diffDay} 天前` : uiLang === 'ar' ? `منذ ${diffDay} ي` : `${diffDay}d ago`;
  }
  try {
    return new Date(timestamp).toLocaleDateString(
      uiLang === 'zh' ? 'zh-CN' : uiLang === 'ar' ? 'ar' : 'en-US',
      { month: 'short', day: 'numeric' },
    );
  } catch {
    return '';
  }
}
