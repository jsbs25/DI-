/**
 * EARTH ONE - WEB INGESTION ENGINE
 * Real networked fetching, search, and crawler workers for the Digital Library,
 * Web Browser, and Content Crawler subsystems.
 *
 * Runs in Node's built-in global `fetch` (Node 18+). No third-party dependencies.
 * Robust to network failures: every call is bounded by a timeout and degrades
 * gracefully so the UI never crashes on a dead link.
 */
import { sanitizeImportedBookText, sanitizeImportedChapterTitle } from '../src/utils/bookTextCleaner.ts';
import { assertSafePublicUrl, decodeHtmlBuffer, readResponseBufferWithLimit, safePublicFetch } from './urlSafety.ts';

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  source?: 'web' | 'github';
  category?: 'images' | 'videos' | 'news' | 'pdf' | 'audio' | 'books' | 'academic';
  sourceUrl?: string;
  thumbnailUrl?: string;
  duration?: string;
  date?: string;
  repository?: string;
  stars?: number;
  forks?: number;
  language?: string;
  license?: string;
  updatedAt?: string;
  openIssues?: number;
}

export interface ExtractedPage {
  url: string;
  title: string;
  author: string;
  content: string;
  readTime: string;
  description?: string;
  wordCount?: number;
  charCount?: number;
  headings?: string[];
  links?: string[];
  images?: string[];
  crawledAt?: string;
  latencyMs?: number;
  httpStatus?: number;
}

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const WIKIMEDIA_USER_AGENT =
  'EarthOneLibrary/2.0 (https://github.com/jsbs25/DI-; educational-digital-library) node-fetch/20';

export function selectUserAgentForUrl(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (
      host === 'wikimedia.org' ||
      host.endsWith('.wikimedia.org') ||
      host === 'wikipedia.org' ||
      host.endsWith('.wikipedia.org') ||
      host === 'wikisource.org' ||
      host.endsWith('.wikisource.org')
    ) {
      return WIKIMEDIA_USER_AGENT;
    }
  } catch {}
  return USER_AGENT;
}

const DEFAULT_TIMEOUT_MS = 9000;
const SEARCH_PROVIDER_TIMEOUT_MS = 5500;

// ---------------------------------------------------------------------------
// Short-TTL in-memory cache + in-flight dedupe (mini browser / research speed)
// ---------------------------------------------------------------------------

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const EXTRACT_CACHE_TTL_MS = 10 * 60 * 1000;
const RAW_HTML_CACHE_TTL_MS = 2 * 60 * 1000;
const CACHE_MAX_ENTRIES = 240;

const searchResultCache = new Map<string, CacheEntry<SearchResult[]>>();
const extractCache = new Map<string, CacheEntry<ExtractedPage>>();
const rawHtmlCache = new Map<string, CacheEntry<string>>();
const inflight = new Map<string, Promise<unknown>>();

function cacheGet<T>(cache: Map<string, CacheEntry<T>>, key: string): T | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return hit.value;
}

function cacheSet<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T, ttlMs: number): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

/** Run `fn` once per key while in flight; concurrent callers share the promise. */
function dedupe<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = fn().finally(() => {
    if (inflight.get(key) === promise) inflight.delete(key);
  });
  inflight.set(key, promise as Promise<unknown>);
  return promise;
}

/**
 * Provider-level search cache shared by every search path (mini browser
 * /api/browser/search, text-chat research, voice research), so a query the
 * mini browser just ran is instant when the AI research asks again.
 * Fetches at least 10 results and slices to the requested limit.
 */
async function cachedProviderSearch(
  provider: string,
  query: string,
  limit: number,
  langKey: string,
  run: (fetchLimit: number) => Promise<SearchResult[]>
): Promise<SearchResult[]> {
  const key = `${provider}|${langKey}|${query.trim().toLowerCase()}`;
  const cached = cacheGet(searchResultCache, key);
  if (cached && cached.length >= limit) return cached.slice(0, limit);
  const results = await dedupe(key, () => run(Math.max(limit, 10)));
  if (results.length > 0) cacheSet(searchResultCache, key, results, SEARCH_CACHE_TTL_MS);
  return results.slice(0, limit);
}
const GOOGLE_SEARCH_LOCALES = {
  en: { hl: 'en', gl: 'us' },
  zh: { hl: 'zh-cn', gl: 'cn' },
  ar: { hl: 'ar', gl: 'sa' },
  es: { hl: 'es', gl: 'es' },
  fr: { hl: 'fr', gl: 'fr' },
  ru: { hl: 'ru', gl: 'ru' }
} as const;

// ---------------------------------------------------------------------------
// HTTP layer
// ---------------------------------------------------------------------------

async function fetchText(url: string, timeoutMs: number = DEFAULT_TIMEOUT_MS): Promise<string> {
  const { response: res } = await safePublicFetch(url, {
    timeoutMs,
    headers: {
      'User-Agent': selectUserAgentForUrl(url),
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'none',
      'Upgrade-Insecure-Requests': '1',
    }
  });
  if (!res.ok) {
    try { await res.body?.cancel(); } catch {}
    const err = new Error(`HTTP ${res.status} ${res.statusText}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const buf = await readResponseBufferWithLimit(res, 5 * 1024 * 1024);
  return decodeHtmlBuffer(buf, res.headers.get('content-type'));
}

// ---------------------------------------------------------------------------
// HTML parsing utilities (lightweight, no cheerio/jsdom)
// ---------------------------------------------------------------------------

function decodeEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(parseInt(code, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetaContent(html: string, nameOrProperty: string): string {
  const nameRe = new RegExp(
    `<meta[^>]+(?:name|property)=["']${nameOrProperty}["'][^>]+content=["']([^"']*)["']`,
    'i'
  );
  const contentFirstRe = new RegExp(
    `<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["']${nameOrProperty}["']`,
    'i'
  );
  const m = html.match(nameRe) || html.match(contentFirstRe);
  return m ? decodeEntities(m[1]) : '';
}

function extractTitle(html: string): string {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch && titleMatch[1].trim()) return decodeEntities(titleMatch[1].trim());
  return extractMetaContent(html, 'og:title') || extractMetaContent(html, 'twitter:title') || '';
}

function extractAuthor(html: string): string {
  return (
    extractMetaContent(html, 'author') ||
    extractMetaContent(html, 'article:author') ||
    extractMetaContent(html, 'og:site_name') ||
    ''
  );
}

function extractDescription(html: string): string {
  return (
    extractMetaContent(html, 'description') ||
    extractMetaContent(html, 'og:description') ||
    ''
  );
}

function extractMainText(html: string): string {
  // Prefer <article>, <main>, then fall back to <body>
  let scope = html;
  const article = html.match(/<article[\s\S]*?<\/article>/i);
  const main = html.match(/<main[\s\S]*?<\/main>/i);
  if (article && article[0]) scope = article[0];
  else if (main && main[0]) scope = main[0];

  const paragraphs = scope
    .split(/<\/(p|h1|h2|h3|li|div)>/gi)
    .map(stripHtml)
    .filter(t => t.length > 40);

  if (paragraphs.length > 0) {
    return dedupeParagraphs(paragraphs).slice(0, 20).join('\n\n');
  }

  const fallback = stripHtml(scope);
  return fallback.length > 80 ? fallback.slice(0, 8000) : fallback;
}

function dedupeParagraphs(paragraphs: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of paragraphs) {
    const key = p.slice(0, 80);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(p);
    }
    if (out.length >= 25) break;
  }
  return out;
}

function estimateReadTime(content: string): string {
  const words = content.split(/\s+/).filter(Boolean).length;
  const minutes = Math.max(1, Math.round(words / 220));
  return `${minutes} min read`;
}

function extractLinks(html: string, baseUrl: string): string[] {
  const base = new URL(baseUrl);
  const links = new Set<string>();
  const re = /<a[^>]+href=["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    try {
      const absolute = new URL(m[1], baseUrl);
      if (absolute.protocol === 'http:' || absolute.protocol === 'https:') {
        absolute.hash = '';
        links.add(absolute.toString());
      }
    } catch {
      // ignore malformed hrefs
    }
  }
  return Array.from(links);
}

function extractHeadings(html: string): string[] {
  const headings: string[] = [];
  const re = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null && headings.length < 12) {
    const text = stripHtml(m[1]).trim();
    if (text.length > 2 && text.length < 120 && !headings.includes(text)) {
      headings.push(text);
    }
  }
  return headings;
}

function extractImages(html: string, baseUrl: string): string[] {
  const images = new Set<string>();
  const add = (raw: string) => {
    try {
      const absolute = new URL(raw, baseUrl);
      if ((absolute.protocol === 'http:' || absolute.protocol === 'https:') && !absolute.href.includes('1x1') && !absolute.href.includes('tracking')) {
        images.add(absolute.toString());
      }
    } catch {}
  };
  const re = /<img[^>]+(?:src|data-src|data-original)=["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null && images.size < 8) add(m[1]);
  if (images.size < 8) {
    const srcsetRe = /<img[^>]+srcset=["']([^"']+)["']/gi;
    while ((m = srcsetRe.exec(html)) !== null && images.size < 8) {
      const first = m[1].split(',')[0]?.trim().split(/\s+/)[0];
      if (first) add(first);
    }
  }
  return Array.from(images);
}

/** JSON-LD 结构化数据里的正文（新闻站常用），JS 重的页面也能拿到真内容 */
function extractJsonLdArticleBody(html: string): string {
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  let best = '';
  while ((m = re.exec(html)) !== null) {
    try {
      const data = JSON.parse(m[1]);
      const stack: unknown[] = [data];
      while (stack.length > 0) {
        const cur = stack.pop();
        if (Array.isArray(cur)) {
          stack.push(...cur);
        } else if (cur && typeof cur === 'object') {
          const rec = cur as Record<string, unknown>;
          if (typeof rec.articleBody === 'string' && rec.articleBody.length > best.length) {
            best = rec.articleBody;
          }
          stack.push(...Object.values(rec));
        }
      }
    } catch {}
  }
  return best.replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Article extraction & Crawler Inspection
// ---------------------------------------------------------------------------

export async function fetchAndExtract(url: string): Promise<ExtractedPage> {
  const cached = cacheGet(extractCache, url);
  if (cached) return cached;
  return dedupe(`extract|${url}`, () => fetchAndExtractUncached(url));
}

async function fetchAndExtractUncached(url: string): Promise<ExtractedPage> {
  const start = Date.now();
  const html = await fetchText(url);
  const latencyMs = Date.now() - start;
  const page = extractFromHtmlInternal(html, url, latencyMs);
  cacheSet(extractCache, url, page, EXTRACT_CACHE_TTL_MS);
  return page;
}

/**
 * 用调用方已经抓到的 HTML 直接提取正文（小浏览器加速 2026-11-29）：
 * 代理主抓取已经拿到页面时，阅读模式不必再走一遍网络抓取。
 * 不写 extractCache，避免把挑战页/错误页的提取结果污染后续正常提取。
 */
export function extractFromHtml(html: string, url: string): ExtractedPage {
  return extractFromHtmlInternal(html, url, 0);
}

function extractFromHtmlInternal(html: string, url: string, latencyMs: number): ExtractedPage {
  const title = extractTitle(html);
  const author = extractAuthor(html) || new URL(url).hostname.replace(/^www\./, '');
  const description = extractDescription(html);
  let content = extractMainText(html);

  // 正文太少时依次补：JSON-LD 结构化正文 → noscript 内容 → 页面简介
  if (content.length < 200) {
    const jsonLd = extractJsonLdArticleBody(html);
    if (jsonLd.length > content.length) content = jsonLd.slice(0, 8000);
  }
  if (content.length < 80) {
    const noscriptText = [...html.matchAll(/<noscript[^>]*>([\s\S]*?)<\/noscript>/gi)]
      .map((x) => stripHtml(x[1]))
      .filter((t) => t.length > 20)
      .join('\n\n');
    if (noscriptText.length > content.length) content = noscriptText.slice(0, 8000);
  }
  if (content.length < 80) content = description || content;

  const hostname = new URL(url).hostname.replace(/^www\./, '');
  const wordCount = content.split(/\s+/).filter(Boolean).length;
  const charCount = content.length;
  const headings = extractHeadings(html);
  const links = extractLinks(html, url).slice(0, 24);
  const images = extractImages(html, url);

  const page: ExtractedPage = {
    url,
    title: title || hostname,
    author,
    description: description || undefined,
    content: content.length ? content : `No extractable text from ${url}.`,
    readTime: estimateReadTime(content),
    wordCount,
    charCount,
    headings,
    links,
    images,
    crawledAt: new Date().toISOString(),
    latencyMs,
    httpStatus: 200
  };
  return page;
}

// ---------------------------------------------------------------------------
// Raw HTML (for in-page preview via srcdoc)
// ---------------------------------------------------------------------------

/** Fetch the raw HTML of a page (server-side, no CORS/iframe restrictions). */
export async function fetchRawHtml(url: string): Promise<string> {
  const cached = cacheGet(rawHtmlCache, url);
  if (cached !== undefined) return cached;
  return dedupe(`raw|${url}`, async () => {
    const html = await fetchText(url, 12000);
    cacheSet(rawHtmlCache, url, html, RAW_HTML_CACHE_TTL_MS);
    return html;
  });
}

// ---------------------------------------------------------------------------
// Search (multi-provider with graceful fallback)
// ---------------------------------------------------------------------------

/**
 * Web search. Tries Bing first (general web search, most Google-like),
 * then DuckDuckGo, then Wikipedia's opensearch API — so a search always
 * returns something useful even when one provider blocks us.
 */
export async function searchWeb(
  query: string,
  limit = 8,
  engine: 'auto' | 'google' | 'bing' | 'duckduckgo' | 'wikipedia' = 'auto',
  lang: 'en' | 'zh' | 'ar' | 'es' | 'fr' | 'ru' = 'en'
): Promise<SearchResult[]> {
  const q = query.trim();
  if (!q) return [];

  const google = (l: number) => cachedProviderSearch('google', q, l, '', (fl) => searchGoogle(q, fl));
  const bing = (l: number) => cachedProviderSearch('bing', q, l, '', (fl) => searchBing(q, fl));
  const ddg = (l: number) => cachedProviderSearch('ddg', q, l, '', (fl) => searchDuckDuckGo(q, fl));
  const wiki = (l: number) => cachedProviderSearch('wiki', q, l, lang, (fl) => searchWikipedia(q, fl, lang));

  if (engine === 'google') {
    const r = await google(limit);
    return r.length > 0 ? r : await bing(limit);
  }
  if (engine === 'bing') {
    const r = await bing(limit);
    return r.length > 0 ? r : await wiki(limit);
  }
  if (engine === 'duckduckgo') {
    const r = await ddg(limit);
    return r.length > 0 ? r : await wiki(limit);
  }
  if (engine === 'wikipedia') {
    return wiki(limit);
  }

  // auto: 三家并行跑（不再串行等一家超时才试下一家），按 Google > Bing > DDG 优先级取第一份非空结果；
  // 全空才用 Wikipedia 兜底。最坏耗时从三家之和降到最慢一家。
  const [g, b, d] = await Promise.all([google(limit), bing(limit), ddg(limit)]);
  if (g.length > 0) return g;
  if (b.length > 0) return b.map(result => ({ ...result, source: 'web' as const }));
  if (d.length > 0) return d.map(result => ({ ...result, source: 'web' as const }));

  return (await wiki(limit)).map(result => ({ ...result, source: 'web' as const }));
}

export async function searchWebProviders(
  query: string,
  limit = 10,
  lang: 'en' | 'zh' | 'ar' | 'es' | 'fr' | 'ru' = 'en'
): Promise<SearchResult[]> {
  const q = query.trim();
  if (!q) return [];

  const [google, duckDuckGo, bing] = await Promise.all([
    cachedProviderSearch('google', q, limit, '', (fl) => searchGoogle(q, fl)),
    cachedProviderSearch('ddg', q, limit, '', (fl) => searchDuckDuckGo(q, fl)),
    cachedProviderSearch('bing', q, limit, '', (fl) => searchBing(q, fl))
  ]);
  const relevantResults = [...google, ...duckDuckGo, ...bing]
    .map(result => ({ ...result, source: 'web' as const }))
    .filter(result => {
      try {
        const url = new URL(result.url);
        if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return false;
      } catch {
        return false;
      }
      const terms = q.toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [q.toLocaleLowerCase()];
      // 中文查询没有空格，整句当一个词永远匹配不上英文标题：拆成双字片段再匹配
      const expanded = new Set<string>();
      for (const t of terms) {
        expanded.add(t);
        if (/[\u4e00-\u9fff]/.test(t) && t.length > 2) {
          for (let i = 0; i + 2 <= t.length; i++) expanded.add(t.slice(i, i + 2));
        }
      }
      const searchableText = `${result.title} ${result.snippet}`.toLocaleLowerCase();
      return [...expanded].some(term => searchableText.includes(term));
    });

  if (relevantResults.length) return relevantResults.slice(0, limit * 3);
  const wikipedia = await cachedProviderSearch('wiki', q, limit, lang, (fl) => searchWikipedia(q, fl, lang));
  return wikipedia
    .filter(result => {
      const terms = q.toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [q.toLocaleLowerCase()];
      const expanded = new Set<string>();
      for (const t of terms) {
        expanded.add(t);
        if (/[\u4e00-\u9fff]/.test(t) && t.length > 2) {
          for (let i = 0; i + 2 <= t.length; i++) expanded.add(t.slice(i, i + 2));
        }
      }
      const searchableText = `${result.title} ${result.snippet}`.toLocaleLowerCase();
      return [...expanded].some(term => searchableText.includes(term));
    })
    .map(result => ({ ...result, source: 'web' as const }));
}

/** Google 搜索（Serper.dev）。配置 SERPER_API_KEY 后返回真实 Google 搜索结果，与 Google 首页一致。 */
export async function searchGoogle(query: string, limit = 10): Promise<SearchResult[]> {
  const key = process.env.SERPER_API_KEY;
  if (!key) return [];
  const q = query.trim();
  if (!q) return [];

  try {
    const res = await fetch('https://google.serper.dev/search', {
      method: 'POST',
      headers: {
        'X-API-KEY': key,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ q, num: Math.min(limit, 20), hl: 'zh-cn', gl: 'cn' }),
      signal: AbortSignal.timeout(5000)
    });

    if (!res.ok) return [];

    const data = await res.json();
    const organic = data?.organic;
    if (!Array.isArray(organic)) return [];

    return organic.slice(0, limit).map((r: any) => ({
      title: r.title || r.link || 'Untitled',
      url: r.link || '',
      snippet: r.snippet || '',
      source: 'web' as const
    })).filter(r => r.url);
  } catch {
    return [];
  }
}

export function parseGoogleImageResults(data: unknown, limit = 20): SearchResult[] {
  if (!data || typeof data !== 'object' || !Array.isArray((data as { images?: unknown }).images)) return [];
  return ((data as { images: Array<Record<string, unknown>> }).images)
    .slice(0, limit)
    .flatMap(image => {
      const imageUrl = typeof image.imageUrl === 'string' ? image.imageUrl : '';
      const sourceUrl = typeof image.link === 'string' ? image.link : '';
      const thumbnailUrl = typeof image.thumbnailUrl === 'string' ? image.thumbnailUrl : imageUrl;
      const title = typeof image.title === 'string' && image.title.trim() ? image.title.trim() : 'Image result';
      try {
        const imageAddress = new URL(imageUrl);
        const sourceAddress = new URL(sourceUrl);
        const thumbnailAddress = new URL(thumbnailUrl);
        if (imageUrl.length > 2048 || sourceUrl.length > 4096 || thumbnailUrl.length > 2048) return [];
        if (!['http:', 'https:'].includes(imageAddress.protocol) || imageAddress.username || imageAddress.password) return [];
        if (!['http:', 'https:'].includes(sourceAddress.protocol) || sourceAddress.username || sourceAddress.password) return [];
        if (!['http:', 'https:'].includes(thumbnailAddress.protocol) || thumbnailAddress.username || thumbnailAddress.password) return [];
      } catch {
        return [];
      }
      const dimensions = Number.isFinite(image.imageWidth) && Number.isFinite(image.imageHeight)
        ? `${image.imageWidth} × ${image.imageHeight}`
        : '';
      return [{
        title,
        url: imageUrl,
        sourceUrl,
        thumbnailUrl,
        snippet: dimensions,
        source: 'web' as const,
        category: 'images' as const
      }];
    });
}

export async function searchGoogleImages(
  query: string,
  limit = 20,
  lang: 'en' | 'zh' | 'ar' | 'es' | 'fr' | 'ru' = 'en'
): Promise<{ configured: boolean; results: SearchResult[] }> {
  const key = process.env.SERPER_API_KEY;
  if (!key) return { configured: false, results: [] };
  const q = query.trim();
  if (!q) return { configured: true, results: [] };
  const locale = GOOGLE_SEARCH_LOCALES[lang];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetch('https://google.serper.dev/images', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'X-API-KEY': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ q, num: Math.min(limit, 20), ...locale })
    });
    if (!response.ok) throw new Error(`Image search provider returned HTTP ${response.status}.`);
    const data: unknown = await response.json();
    return { configured: true, results: parseGoogleImageResults(data, limit) };
  } finally {
    clearTimeout(timer);
  }
}

export type JupiterExternalSearchCategory = Exclude<NonNullable<SearchResult['category']>, 'images'>;

const AUDIO_RESULT_PATH = /\.(?:aac|flac|m4a|mp3|oga|ogg|opus|wav)$/i;
const BOOK_HOSTS = ['books.google.com']; // 2026-12-14 定版：openlibrary/gutenberg/archive 已撤

export function parseGoogleCategoryResults(
  payload: unknown,
  category: JupiterExternalSearchCategory,
  limit = 20
): SearchResult[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = payload as Record<string, unknown>;
  const field = category === 'videos' ? 'videos' : category === 'news' ? 'news' : 'organic';
  const items = data[field];
  if (!Array.isArray(items)) return [];

  return items.slice(0, limit).flatMap((item: unknown) => {
      if (!item || typeof item !== 'object') return [];
      const record = item as Record<string, unknown>;
      const url = typeof record.link === 'string' ? record.link : '';
      const title = typeof record.title === 'string' ? record.title.trim() : '';
      if (!url || !title) return [];
      try {
        const address = new URL(url);
        if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password) return [];
        if (category === 'pdf' && !/\.pdf$/i.test(address.pathname)) return [];
        if (category === 'audio' && !AUDIO_RESULT_PATH.test(address.pathname)) return [];
        if (category === 'books' && !BOOK_HOSTS.some(host => address.hostname.toLowerCase() === host || address.hostname.toLowerCase().endsWith(`.${host}`))) return [];
      } catch {
        return [];
      }

      const snippet = [record.snippet, record.description, record.publicationInfo, record.authors]
        .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
        .join(' · ');
      const thumbnailUrl = typeof record.imageUrl === 'string' ? record.imageUrl : '';
      let safeThumbnailUrl: string | undefined;
      try {
        const address = new URL(thumbnailUrl);
        if (['http:', 'https:'].includes(address.protocol) && !address.username && !address.password && thumbnailUrl.length <= 2048) {
          safeThumbnailUrl = thumbnailUrl;
        }
      } catch {
        safeThumbnailUrl = undefined;
      }
      return [{
        title,
        url,
        sourceUrl: url,
        snippet: snippet.slice(0, 1000),
        source: 'web' as const,
        category,
        thumbnailUrl: safeThumbnailUrl,
        duration: typeof record.duration === 'string' ? record.duration : undefined,
        date: typeof record.date === 'string' ? record.date : undefined
      }];
    });
}

export async function searchGoogleCategory(
  query: string,
  category: JupiterExternalSearchCategory,
  limit = 20,
  lang: 'en' | 'zh' | 'ar' | 'es' | 'fr' | 'ru' = 'en'
): Promise<{ configured: boolean; results: SearchResult[] }> {
  const key = process.env.SERPER_API_KEY;
  if (!key) return { configured: false, results: [] };
  const q = query.trim();
  if (!q) return { configured: true, results: [] };
  const locale = GOOGLE_SEARCH_LOCALES[lang];

  const endpoint = category === 'videos' ? 'videos'
    : category === 'news' ? 'news'
      : category === 'academic' ? 'scholar'
        : 'search';
  const providerQuery = category === 'pdf' ? `${q} filetype:pdf`
    : category === 'audio' ? `${q} (filetype:mp3 OR filetype:m4a OR filetype:ogg OR filetype:wav)`
      : category === 'books' ? `${q} (site:books.google.com)`
        : q;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetch(`https://google.serper.dev/${endpoint}`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'X-API-KEY': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: providerQuery, num: Math.min(limit, 20), ...locale })
    });
    if (!response.ok) throw new Error(`${category} search provider returned HTTP ${response.status}.`);
    const payload: unknown = await response.json();
    return { configured: true, results: parseGoogleCategoryResults(payload, category, limit) };
  } finally {
    clearTimeout(timer);
  }
}

/** Search GitHub's public repository index. Results are discovery metadata only;
 * importing or executing repository code is intentionally a separate approval step. */
export async function searchGitHubRepositories(query: string, limit = 10): Promise<SearchResult[]> {
  const q = query.trim();
  if (!q) return [];
  const apiUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${Math.min(limit, 20)}`;
  const raw = await fetchText(apiUrl, 8000);
  const data = JSON.parse(raw);
  if (!Array.isArray(data?.items)) return [];

  return data.items.map((repo: any) => ({
    title: repo.full_name || repo.name || 'GitHub repository',
    url: repo.html_url,
    snippet: repo.description || 'No repository description provided.',
    source: 'github' as const,
    repository: repo.full_name,
    stars: Number(repo.stargazers_count || 0),
    forks: Number(repo.forks_count || 0),
    language: repo.language || '未标注',
    license: repo.license?.spdx_id || repo.license?.name || '许可证未标注',
    updatedAt: repo.pushed_at || repo.updated_at,
    openIssues: Number(repo.open_issues_count || 0)
  }));
}

async function searchBing(query: string, limit: number): Promise<SearchResult[]> {
  try {
    const html = await fetchText(
      `https://www.bing.com/search?q=${encodeURIComponent(query)}&count=${limit}`,
      SEARCH_PROVIDER_TIMEOUT_MS
    );

    const results: SearchResult[] = [];
    const blocks = html.split(/<li class="b_algo"/i).slice(1);

    for (const block of blocks) {
      const linkMatch = block.match(/<h2><a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a><\/h2>/i);
      if (!linkMatch) continue;

      let url = decodeEntities(linkMatch[1]);
      // Bing wraps the real destination in a /ck/a redirect; the `u=` param is base64url,
      // sometimes prefixed with "a1" (denoting base64-encoded UTF-8 data).
      const uMatch = url.match(/[?&]u=([^&]+)/);
      if (uMatch) {
        try {
          let encoded = uMatch[1].replace(/-/g, '+').replace(/_/g, '/');
          encoded = encoded.replace(/^a1/, '');
          const decoded = Buffer.from(encoded, 'base64').toString('utf-8');
          if (/^https?:\/\//i.test(decoded)) url = decoded;
        } catch {
          // keep the redirect URL if decoding fails
        }
      }

      const title = stripHtml(linkMatch[2]);
      const snippetMatch = block.match(/<p class="b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
      const snippet = snippetMatch ? stripHtml(snippetMatch[1]) : '';

      if (!title || !url) continue;
      if (!url.startsWith('http://') && !url.startsWith('https://')) continue;

      results.push({ title, url, snippet });
      if (results.length >= limit) break;
    }

    return results;
  } catch {
    return [];
  }
}

async function searchDuckDuckGo(query: string, limit: number): Promise<SearchResult[]> {
  try {
    const html = await fetchText(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
      SEARCH_PROVIDER_TIMEOUT_MS
    );

    const results: SearchResult[] = [];
    const resultBlocks = html.split(/<div[^>]+class=["'][^"']*result/gi).slice(1);

    for (const block of resultBlocks) {
      const linkMatch = block.match(/<a[^>]+href=["']([^"']+)["'][^>]*class=["'][^"']*result__a/i) ||
        block.match(/<a[^>]+class=["'][^"']*result__a[^>]+href=["']([^"']+)["']/i) ||
        block.match(/<a[^>]+href=["']([^"']+)["']/i);

      if (!linkMatch) continue;

      let url = linkMatch[1];
      // DuckDuckGo wraps redirects in //duckduckgo.com/l/?uddg=...
      const uddg = url.match(/uddg=([^&]+)/);
      if (uddg) {
        url = decodeURIComponent(uddg[1]);
      }

      const titleMatch = block.match(/<a[^>]+class=["'][^"']*result__a[^>]*>([\s\S]*?)<\/a>/i) ||
        block.match(/<a[^>]+href=["'][^"']+["'][^>]*>([\s\S]*?)<\/a>/i);
      const snippetMatch = block.match(/<a[^>]+class=["'][^"']*result__snippet[^>]*>([\s\S]*?)<\/a>/i) ||
        block.match(/<[^>]+class=["'][^"']*result__snippet[^>]*>([\s\S]*?)<\//i);

      const title = titleMatch ? stripHtml(titleMatch[1]) : url;
      const snippet = snippetMatch ? stripHtml(snippetMatch[1]) : '';

      if (!title || !url || url.startsWith('javascript:')) continue;
      if (!url.startsWith('http://') && !url.startsWith('https://')) continue;

      results.push({ title, url, snippet });
      if (results.length >= limit) break;
    }

    return results;
  } catch {
    return [];
  }
}

async function searchWikipedia(
  query: string,
  limit: number,
  lang: 'en' | 'zh' | 'ar' | 'es' | 'fr' | 'ru' = 'en'
): Promise<SearchResult[]> {
  // Map app language to the matching Wikipedia subdomain
  const langHost: Record<string, string> = {
    en: 'en.wikipedia.org',
    zh: 'zh.wikipedia.org',
    ar: 'ar.wikipedia.org',
    es: 'es.wikipedia.org',
    fr: 'fr.wikipedia.org',
    ru: 'ru.wikipedia.org'
  };
  const host = langHost[lang] || 'en.wikipedia.org';

  try {
    const opensearchUrl = `https://${host}/w/api.php?action=opensearch&search=${encodeURIComponent(
      query
    )}&limit=${limit}&namespace=0&format=json&origin=*`;
    const json = await fetchText(opensearchUrl, SEARCH_PROVIDER_TIMEOUT_MS);
    const parsed = JSON.parse(json);
    // opensearch shape: [query, [titles], [descriptions], [urls]]
    const titles: string[] = parsed[1] || [];
    const urls: string[] = parsed[3] || [];

    const pairs = titles
      .map((title, i) => ({ title, url: urls[i] }))
      .filter((p) => p.title && p.url)
      .slice(0, limit);
    const snippets = await Promise.all(pairs.map((p) => fetchWikipediaExtract(p.url)));
    const results: SearchResult[] = pairs.map((p, i) => ({ title: p.title, url: p.url, snippet: snippets[i] || '' }));

    return results;
  } catch {
    return [];
  }
}

/**
 * Fetch a short plain-text extract for a Wikipedia article URL, used as the
 * search result snippet. Falls back to an empty string on failure.
 */
async function fetchWikipediaExtract(articleUrl: string): Promise<string> {
  try {
    const title = articleUrl.split('/wiki/')[1];
    if (!title) return '';
    const host = articleUrl.includes('zh.wikipedia.org') ? 'zh.wikipedia.org' : 'en.wikipedia.org';
    const url = `https://${host}/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&exsentences=2&format=json&origin=*&titles=${encodeURIComponent(
      decodeURIComponent(title)
    )}`;
    const jsonText = await fetchText(url, 5000);
    const json = JSON.parse(jsonText);
    const pages = json?.query?.pages || {};
    const firstPage: any = Object.values(pages)[0];
    const extract = firstPage?.extract || '';
    return String(extract).replace(/\s+/g, ' ').trim().slice(0, 260);
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Crawler
// ---------------------------------------------------------------------------

export interface CrawlResult {
  url: string;
  title: string;
  author: string;
  cleanContent: string;
}

/**
 * Breadth-first crawl starting at `startUrl`, staying within the same hostname.
 * Returns up to `maxPages` extracted pages (the start page plus discovered links).
 * Respects a simple robots.txt Disallow list when `respectRobots` is true.
 */
export async function crawlWebsite(
  startUrl: string,
  maxPages: number,
  respectRobots: boolean
): Promise<CrawlResult[]> {
  const start = await assertSafePublicUrl(startUrl);
  const disallowed: string[] = respectRobots ? await fetchRobotsDisallowed(start) : [];

  const visited = new Set<string>();
  const queue: string[] = [start.toString()];
  const pages: CrawlResult[] = [];

  while (queue.length > 0 && pages.length < maxPages) {
    const current = queue.shift()!;
    const urlObj = new URL(current);
    const canonical = urlObj.toString().replace(/\/$/, '');
    if (visited.has(canonical)) continue;
    visited.add(canonical);

    if (isDisallowed(urlObj.pathname, disallowed)) continue;

    try {
      const html = await fetchText(current);
      const extracted = await fetchAndExtract(current);
      pages.push({
        url: current,
        title: extracted.title,
        author: extracted.author,
        cleanContent: extracted.content
      });

      // Enqueue same-host links for continued crawling
      const links = extractLinks(html, current);
      for (const link of links) {
        try {
          const linkObj = new URL(link);
          if (linkObj.hostname !== start.hostname) continue;
          const linkCanonical = linkObj.toString().replace(/\/$/, '');
          if (!visited.has(linkCanonical) && queue.length + visited.size < maxPages * 4) {
            queue.push(link);
          }
        } catch {
          // skip invalid link
        }
      }
    } catch {
      // Skip pages that fail to load; the crawler is best-effort.
    }
  }

  return pages;
}

async function fetchRobotsDisallowed(start: URL): Promise<string[]> {
  try {
    const robotsUrl = `${start.protocol}//${start.hostname}/robots.txt`;
    const text = await fetchText(robotsUrl, 4000);
    const disallowed: string[] = [];
    let appliesToAll = false;

    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (/^user-agent:/i.test(trimmed)) {
        const agent = trimmed.replace(/^user-agent:\s*/i, '').toLowerCase();
        appliesToAll = agent === '*';
      } else if (appliesToAll && /^disallow:/i.test(trimmed)) {
        const path = trimmed.replace(/^disallow:\s*/i, '').trim();
        if (path) disallowed.push(path);
      }
    }
    return disallowed;
  } catch {
    return [];
  }
}

function isDisallowed(pathname: string, disallowed: string[]): boolean {
  return disallowed.some(pattern => {
    if (!pattern) return false;
    if (pattern === '/') return true;
    return pathname.startsWith(pattern);
  });
}

// ---------------------------------------------------------------------------
// Z-Library / open book discovery (metadata & official links only; no scraping)
// ---------------------------------------------------------------------------

export interface ZLibraryDiscoveryResult {
  title: string;
  url: string;
  snippet: string;
  source: 'web';
  category: 'books';
}

/**
 * Discover book-related pages via web search. Returns external links only —
 * does not scrape or download content from any source. Intended as a safe
 * fallback when dedicated book APIs are unavailable.
 */
export async function searchZLibraryDiscovery(
  query: string,
  limit = 10,
  lang: 'en' | 'zh' | 'ar' | 'es' | 'fr' | 'ru' = 'en'
): Promise<ZLibraryDiscoveryResult[]> {
  const q = query.trim();
  if (!q) return [];
  // Use general web search with book-oriented query; do not target or scrape
  // any specific shadow library domain.
  const searchQuery = `${q} book pdf epub`;
  const results = await searchWeb(searchQuery, limit, 'auto', lang);
  return results
    .filter(r => r.url && /^https?:\/\//i.test(r.url))
    .slice(0, limit)
    .map(r => ({
      title: r.title || 'Book result',
      url: r.url,
      snippet: r.snippet || '',
      source: 'web' as const,
      category: 'books' as const
    }));
}

// ---------------------------------------------------------------------------
// Book search & full-text retrieval (Project Gutenberg via Gutendex)
// ---------------------------------------------------------------------------

export interface BookSearchResult {
  id: string;
  title: string;
  author: string;
  language: string;
  coverImage?: string;
  description: string;
  year?: string;
  textUrl?: string;
  epubUrl?: string;
  source: 'gutenberg' | 'wikisource' | 'ar_wikisource' | 'archive';
  pageTitle?: string; // wikisource page title for full-text retrieval
  identifier?: string; // Internet Archive item identifier
}

const GUTENDEX_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 EARTH-ONE-Library/1.0';

/**
 * Search public-domain books by title/author via Gutendex (Project Gutenberg
 * JSON API). Returns metadata + the plain-text URL used to fetch full content.
 */
export async function searchBooks(query: string, limit = 12): Promise<BookSearchResult[]> {
  if (true as boolean) return []; // 2026-12-14 定版：Gutenberg 已撤
  const q = query.trim();
  if (!q) return [];

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    // Note: use /books/ (trailing slash) — Gutendex 301-redirects /books to /books/
    const res = await fetch(
      `https://gutendex.com/books/?search=${encodeURIComponent(q)}`,
      { headers: { 'User-Agent': GUTENDEX_USER_AGENT, Accept: 'application/json' }, signal: controller.signal }
    );
    clearTimeout(timer);

    if (!res.ok) return [];
    const data = await res.json();
    const results: any[] = data?.results || [];

    return results.slice(0, limit).map((r: any) => {
      const formats: Record<string, string> = r.formats || {};
      // Prefer UTF-8 plain text, then any text/plain variant
      const textUrl =
        formats['text/plain; charset=utf-8'] ||
        formats['text/plain'] ||
        formats['text/plain; charset=us-ascii'] ||
        undefined;
      const epubUrl = formats['application/epub+zip'] || undefined;

      const author = r.authors?.[0]?.name || 'Unknown Author';
      const summary = (r.summaries?.[0] || '').replace(/\s+/g, ' ').trim();

      return {
        id: `gutenberg_${r.id}`,
        title: r.title || 'Untitled',
        author,
        language: r.languages?.[0] || 'en',
        coverImage: formats['image/jpeg'] || undefined,
        description: summary.slice(0, 300) || `A public-domain work by ${author}.`,
        year: r.authors?.[0]?.birth_year ? undefined : undefined,
        textUrl,
        epubUrl,
        source: 'gutenberg' as const
      };
    }).filter(b => b.textUrl || b.epubUrl); // only books we can actually read
  } catch {
    return [];
  }
}

/**
 * Search Chinese classical / public-domain texts via Wikisource.
 * Returns metadata + the page title used to fetch full wikitext content.
 */
export async function searchWikisource(query: string, limit = 10): Promise<BookSearchResult[]> {
  if (true as boolean) return []; // 2026-12-14 定版：维基文库已撤
  const q = query.trim();
  if (!q) return [];
  const hasCjk = /[\u4e00-\u9fff\u3400-\u4dbf]/.test(q);
  const langCode = hasCjk ? 'zh' : 'en';
  const host = `${langCode}.wikisource.org`;
  const noiseRe = /判决书|裁定书|民事一审|民事二审|仲裁裁决|合同纠纷|行政处罚/;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const url = `https://${host}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      q
    )}&format=json&formatversion=2&srlimit=${limit + 4}&srnamespace=0`;
    const res = await fetch(url, {
      headers: { 'User-Agent': GUTENDEX_USER_AGENT, Accept: 'application/json' },
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!res.ok) return [];
    const data = await res.json();
    const results: any[] = data?.query?.search || [];

    return results
      .filter((r: any) => r?.title && !noiseRe.test(String(r.title)))
      .slice(0, limit)
      .map((r: any) => ({
        id: `wikisource_${langCode}_${r.pageid}`,
        title: r.title || 'Untitled',
        author: hasCjk ? '维基文库 · 公版文献' : 'Wikisource · Public Domain',
        language: langCode,
        description:
          stripHtml(r.snippet || '').slice(0, 260) ||
          (hasCjk ? '中文维基文库收录的公版文献。' : 'English Wikisource public-domain edition.'),
        textUrl: `https://${host}/wiki/${encodeURIComponent(String(r.title))}`,
        source: 'wikisource' as const,
        pageTitle: r.title
      }));
  } catch {
    return [];
  }
}

/**
 * Fetch the full plain text of a Chinese or English Wikisource page.
 * Prefers wikitext split on `== heading ==` sections, and automatically falls back
 * to rendered HTML (`prop=text`) when a page uses template transclusions.
 */
export async function fetchWikisourceFullText(
  pageTitle: string,
  langHint?: string,
  maxSubChapters = 20
): Promise<{ title: string; author: string; chapters: { title: string; content: string }[] }> {
  if (true as boolean) throw new Error('Source removed by library policy (2026-12-14).');
  const isEn =
    langHint?.toLowerCase().startsWith('en') ||
    (!/[\u4e00-\u9fff]/.test(pageTitle) && /[a-zA-Z]{2,}/.test(pageTitle));
  const langCode = isEn ? 'en' : 'zh';
  const host = `${langCode}.wikisource.org`;
  const url = `https://${host}/w/api.php?action=parse&page=${encodeURIComponent(
    pageTitle
  )}&prop=wikitext|links&format=json&formatversion=2`;
  const data = JSON.parse(await fetchText(url, 15000));
  const wikitext: string = data?.parse?.wikitext || '';
  const parsedLinks: Array<{ ns: number; title: string; exists?: boolean }> = Array.isArray(data?.parse?.links)
    ? data.parse.links
    : [];

  const title = pageTitle.replace(/\([^)]*\)/g, '').trim();
  const author = isEn ? 'Wikisource · Public Domain' : '维基文库 · 公版文献';

  const cleanChunk = (chunk: string): string => {
    const pre = chunk
      .replace(/\{\{[^}]*\}\}/g, ' ')
      .replace(/\[\[File:[^\]]*\]\]/gi, ' ')
      .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, '$1')
      .replace(/\[https?:[^\]\s]+\s([^\]]+)\]/g, '$1')
      .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/['*#\[\]{}|]/g, ' ');
    return sanitizeImportedBookText(pre, { preserveBlankLines: true });
  };

  // Discover chapter/story links when page is a book TOC/index (e.g. 紅樓夢, 三國演義, 吶喊, 朝花夕拾)
  const cleanPageBase = pageTitle.replace(/\s*\([^)]*\)\s*/g, '').trim();
  const subpagePrefix = `${pageTitle}/`;
  const altPrefix = `${cleanPageBase}/`;
  const candidateTargets: string[] = [];

  for (const l of parsedLinks) {
    if (l?.ns !== 0 || !l?.title || l.exists === false) continue;
    if (l.title.startsWith(subpagePrefix) || l.title.startsWith(altPrefix)) {
      if (!candidateTargets.includes(l.title)) candidateTargets.push(l.title);
    }
  }

  if (candidateTargets.length < 3) {
    const bulletLinks = [...wikitext.matchAll(/^[#*]+\s*[^[\n]*\[\[([^\]|#\n]+?)(?:\|[^\]]*)?\]\]/gm)];
    for (const m of bulletLinks) {
      const target = m[1].trim();
      if (
        !target ||
        /^(?:Author|作者|Category|分類|Portal|File|Image|Template|Help|Special|維基文庫):/i.test(target) ||
        target === pageTitle
      ) {
        continue;
      }
      if (!candidateTargets.includes(target)) candidateTargets.push(target);
    }
  }

  const chapters: { title: string; content: string }[] = [];

  if (candidateTargets.length >= 2) {
    for (const subTitle of candidateTargets.slice(0, maxSubChapters)) {
      try {
        await new Promise(r => setTimeout(r, 120));
        const subUrl = `https://${host}/w/api.php?action=parse&page=${encodeURIComponent(
          subTitle
        )}&prop=wikitext&format=json&formatversion=2`;
        const subData = JSON.parse(await fetchText(subUrl, 10000));
        const subText = cleanChunk(String(subData?.parse?.wikitext || ''));
        if (subText.length > 30) {
          const shortTitle = subTitle.includes('/') ? subTitle.split('/').slice(1).join(' / ') : subTitle;
          chapters.push({ title: shortTitle || subTitle, content: subText });
        }
      } catch {
        // skip transient individual chapter failure
      }
    }
    if (chapters.length > 0) {
      return { title, author, chapters };
    }
  }

  const sections = wikitext.split(/\n\s*(?=={2,6}[^=])/);
  let preamble = '';

  for (const section of sections) {
    const m = section.match(/^\s*(={2,6})\s*(.+?)\s*\1\s*\n?/);
    if (m) {
      const heading = m[2].trim();
      const body = cleanChunk(section.slice(m[0].length));
      if (body.length > 0) {
        chapters.push({ title: heading, content: body });
      }
    } else {
      preamble += section + '\n';
    }
  }

  if (chapters.length === 0) {
    const cleaned = cleanChunk(wikitext);
    const paragraphs = cleaned.split(/\n\n+/).map(p => p.trim()).filter(p => p.length > 15);
    const chunkSize = Math.max(1, Math.ceil(paragraphs.length / 8));
    for (let i = 0; i < paragraphs.length; i += chunkSize) {
      const chunk = paragraphs.slice(i, i + chunkSize);
      chapters.push({
        title: isEn ? `Section ${chapters.length + 1}` : `第 ${chapters.length + 1} 节`,
        content: chunk.join('\n\n')
      });
    }
  }

  const intro = cleanChunk(preamble);
  if (intro.length > 0) {
    chapters.unshift({ title: isEn ? 'Preface' : '序言', content: intro });
  }

  const totalTextLen = chapters.reduce((sum, ch) => sum + ch.content.length, 0);
  if (totalTextLen < 200) {
    try {
      const htmlUrl = `https://${host}/w/api.php?action=parse&page=${encodeURIComponent(
        pageTitle
      )}&prop=text&format=json&formatversion=2`;
      const htmlData = JSON.parse(await fetchText(htmlUrl, 15000));
      let html: string = htmlData?.parse?.text || '';
      html = html
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<table[^>]*class="[^"]*ws-header[^"]*"[\s\S]*?<\/table>/gi, ' ');
      const plain = html
        .replace(/<(?:p|div|li|br|h[1-6])[^>]*>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\[编辑\]|\[edit\]/gi, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .split('\n')
        .map(l => l.trim())
        .filter(l => l.length > 2)
        .join('\n')
        .trim();
      if (plain.length > totalTextLen) {
        const lines = plain.split('\n');
        const renderedChapters: { title: string; content: string }[] = [];
        const per = Math.max(12, Math.ceil(lines.length / 8));
        for (let i = 0; i < lines.length; i += per) {
          renderedChapters.push({
            title: isEn ? `Part ${renderedChapters.length + 1}` : `第 ${renderedChapters.length + 1} 部分`,
            content: lines.slice(i, i + per).join('\n\n')
          });
        }
        if (renderedChapters.length > 0) {
          return { title, author, chapters: renderedChapters.slice(0, 50) };
        }
      }
    } catch {
      // Keep wikitext chapters if HTML render fallback fails
    }
  }

  return { title, author, chapters: chapters.slice(0, 50) };
}

// ---------------------------------------------------------------------------
// Arabic Wikisource (Islamic / Arabic public-domain texts)
// ---------------------------------------------------------------------------

/**
 * Search Arabic Wikisource (ar.wikisource.org) — the richest open source for
 * classical Islamic & Arabic public-domain texts (Quran, Hadith, Tafsir, etc.).
 */
export async function searchArabicWikisource(query: string, limit = 8): Promise<BookSearchResult[]> {
  if (true as boolean) return []; // 2026-12-14 定版：阿语维基文库已撤
  const q = query.trim();
  if (!q) return [];

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const url = `https://ar.wikisource.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      q
    )}&format=json&formatversion=2&srlimit=${limit}&srnamespace=0`;
    const res = await fetch(url, {
      headers: { 'User-Agent': GUTENDEX_USER_AGENT, Accept: 'application/json' },
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!res.ok) return [];
    const data = await res.json();
    const results: any[] = data?.query?.search || [];

    return results.map((r: any) => ({
      id: `ar_wikisource_${r.pageid}`,
      title: r.title || 'Untitled',
      author: 'المكتبة العربية · Arabic Wikisource',
      language: 'ar',
      description: stripHtml(r.snippet || '').slice(0, 260) || 'نص عربي من الملك العام (Arabic public-domain text).',
      textUrl: undefined,
      source: 'ar_wikisource' as const,
      pageTitle: r.title
    }));
  } catch {
    return [];
  }
}

/**
 * Fetch the rendered text of an Arabic Wikisource page. Uses the rendered
 * (HTML) output so MediaWiki templates are already expanded into real text.
 * Splits into chapters by section headings (`<h2>`/`<h3>`/`<h4>`).
 */
export async function fetchArabicWikisourceFullText(
  pageTitle: string
): Promise<{ title: string; author: string; chapters: { title: string; content: string }[] }> {
  if (true as boolean) throw new Error('Source removed by library policy (2026-12-14).');
  const url = `https://ar.wikisource.org/w/api.php?action=parse&page=${encodeURIComponent(
    pageTitle
  )}&prop=text&format=json&formatversion=2`;
  const data = JSON.parse(await fetchText(url, 15000));
  let html: string = data?.parse?.text || '';

  // Remove embedded CSS blocks (MediaWiki injects a big <style> block)
  html = html.replace(/<style[\s\S]*?<\/style>/gi, ' ');

  const toText = (chunk: string): string => {
    const decoded = chunk
      .replace(/<(?:p|div|li|tr|br|h[1-6])[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&#(\d+);/g, (_, c) => String.fromCodePoint(parseInt(c, 10)))
      .replace(/&#x([0-9a-f]+);/gi, (_, c) => String.fromCodePoint(parseInt(c, 16)))
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"');
    return sanitizeImportedBookText(decoded, { preserveBlankLines: true });
  };

  const navNoise = /(السابق|التالي|تصنيف|مصدر|ملاحظات|رأسية|نثر|صندوق)/i;

  // Split by rendered section headings
  const headingRe = /<h([2-4])[^>]*>([\s\S]*?)<\/h\1>/gi;
  const sections: { heading: string; body: string }[] = [];
  let lastIndex = 0;
  let lastHeading = '';
  let m: RegExpExecArray | null;

  while ((m = headingRe.exec(html)) !== null) {
    if (lastHeading) {
      const body = toText(html.slice(lastIndex, m.index));
      if (body.length > 20) sections.push({ heading: lastHeading, body });
    }
    lastHeading = sanitizeImportedChapterTitle(toText(m[2]), 'قسم');
    lastIndex = headingRe.lastIndex;
  }
  // trailing content
  if (lastHeading) {
    const body = toText(html.slice(lastIndex));
    if (body.length > 20) sections.push({ heading: lastHeading, body });
  }

  const chapters = sections
    .filter(s => !navNoise.test(s.heading))
    .map(s => ({ title: s.heading || 'قسم', content: s.body }));

  // If no headings found, chunk the whole rendered text by paragraphs
  if (chapters.length === 0) {
    const whole = toText(html);
    const paragraphs = whole.split(/\n\n+/).map(p => p.trim()).filter(p => p.length > 20);
    const chunkSize = Math.max(1, Math.ceil(paragraphs.length / 20));
    for (let i = 0; i < paragraphs.length; i += chunkSize) {
      const chunk = paragraphs.slice(i, i + chunkSize);
      chapters.push({ title: `قسم ${chapters.length + 1}`, content: chunk.join('\n\n') });
    }
  }

  const totalArLen = chapters.reduce((sum, c) => sum + c.content.length, 0);
  if (totalArLen < 1200) {
    try {
      const linksUrl = `https://ar.wikisource.org/w/api.php?action=parse&page=${encodeURIComponent(pageTitle)}&prop=links&format=json&formatversion=2`;
      const lData = JSON.parse(await fetchText(linksUrl, 10000));
      const links: Array<{ ns: number; title: string; exists?: boolean }> = Array.isArray(lData?.parse?.links) ? lData.parse.links : [];
      const prefix = `${pageTitle}/`;
      const subTargets = links.filter(l => l?.ns === 0 && l.exists !== false && l.title?.startsWith(prefix)).map(l => l.title).slice(0, 18);
      if (subTargets.length >= 2) {
        const subChapters: { title: string; content: string }[] = [];
        for (const subTitle of subTargets) {
          try {
            await new Promise(r => setTimeout(r, 120));
            const subUrl = `https://ar.wikisource.org/w/api.php?action=parse&page=${encodeURIComponent(subTitle)}&prop=text&format=json&formatversion=2`;
            const sData = JSON.parse(await fetchText(subUrl, 10000));
            const sHtml = String(sData?.parse?.text || '').replace(/<style[\s\S]*?<\/style>/gi, ' ');
            const subText = toText(sHtml);
            if (subText.length > 40) {
              const chTitle = sanitizeImportedChapterTitle(subTitle.slice(prefix.length), `القسم ${subChapters.length + 1}`);
              subChapters.push({ title: chTitle, content: subText });
            }
          } catch {}
        }
        if (subChapters.length > 0) {
          const title = sanitizeImportedChapterTitle(pageTitle.replace(/\/.*$/, '').trim(), 'كتاب عربي');
          return { title, author: 'Arabic Wikisource · الملك العام', chapters: subChapters };
        }
      }
    } catch {}
  }

  const title = sanitizeImportedChapterTitle(pageTitle.replace(/\/.*$/, '').trim(), 'كتاب عربي');
  return { title, author: 'Arabic Wikisource · الملك العام', chapters: chapters.slice(0, 60) };
}

// ---------------------------------------------------------------------------
// Internet Archive (public-domain scanned books, incl. Islamic & Arabic)
// ---------------------------------------------------------------------------

/**
 * Search Internet Archive text collection (mediatype:texts) for public-domain
 * books. Each result carries its identifier so full OCR text can be fetched.
 */
export async function searchInternetArchive(query: string, limit = 8): Promise<BookSearchResult[]> {
  const q = query.trim();
  if (!q) return [];

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const params = new URLSearchParams({
      q: `${q} AND mediatype:texts`,
      fl: ['identifier', 'title', 'creator', 'language', 'year'].join(','),
      rows: String(limit),
      page: '1',
      output: 'json'
    });
    const res = await fetch(`https://archive.org/advancedsearch.php?${params.toString()}`, {
      headers: { 'User-Agent': GUTENDEX_USER_AGENT, Accept: 'application/json' },
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!res.ok) return [];
    const data = await res.json();
    const docs: any[] = data?.response?.docs || [];

    return docs
      .filter((d: any) => d.identifier)
      .map((d: any) => ({
        id: `archive_${d.identifier}`,
        title: d.title || d.identifier,
        author: d.creator || 'Internet Archive',
        language: d.language || 'unknown',
        description: 'Internet Archive 公共领域扫描文献（公版 OCR 全文）。',
        year: d.year ? String(d.year) : undefined,
        textUrl: `https://archive.org/download/${encodeURIComponent(d.identifier)}/${encodeURIComponent(d.identifier)}_djvu.txt`,
        source: 'archive' as const,
        identifier: d.identifier
      }));
  } catch {
    return [];
  }
}

/**
 * Fetch the OCR full text of an Internet Archive item and split it into
 * readable chunks. IA scanned books are OCR'd page-by-page and usually lack
 * clean chapter markers, so we chunk by paragraphs/page breaks.
 *
 * Resolves the real `_djvu.txt` filename via the metadata API (the filename
 * is not always `{identifier}_djvu.txt`).
 */
export async function fetchInternetArchiveFullText(
  identifier: string
): Promise<{ title: string; author: string; chapters: { title: string; content: string }[] }> {
  if (true as boolean) throw new Error('Source removed by library policy (2026-12-14).');
  // Resolve the actual OCR text filename
  let textFilename: string | undefined;
  try {
    const metaRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, {
      headers: { 'User-Agent': GUTENDEX_USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000)
    });
    if (metaRes.ok) {
      const meta = await metaRes.json();
      const files: any[] = meta?.files || [];
      const txt = files.find((f: any) => typeof f.name === 'string' && /_djvu\.txt$/i.test(f.name));
      if (txt) textFilename = txt.name;
    }
  } catch {
    textFilename = undefined;
  }

  if (!textFilename) {
    throw new Error('该 Internet Archive 条目暂无可下载的 OCR 全文（可能只有扫描图片或音频）。');
  }

  const url = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(textFilename)}`;
  const raw = await fetchText(url, 30000);

  let body = raw.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

  // Some IA texts have a leading metadata header; drop obvious boilerplate lines
  body = sanitizeImportedBookText(
    body
      .split('\n')
      .filter(l => !/^https?:\/\//i.test(l.trim()) && !/^Identifier:/i.test(l.trim()))
      .join('\n'),
    { preserveBlankLines: true }
  );

  const paragraphs = body.split(/\n\n+/).map(p => p.trim()).filter(p => p.length > 25);
  const chunkSize = Math.max(1, Math.ceil(paragraphs.length / 30));
  const chapters: { title: string; content: string }[] = [];
  for (let i = 0; i < paragraphs.length; i += chunkSize) {
    const chunk = paragraphs.slice(i, i + chunkSize);
    chapters.push({ title: `Section ${chapters.length + 1}`, content: chunk.join('\n\n') });
  }

  if (chapters.length === 0) {
    throw new Error('该条目的 OCR 全文为空，无法诵读。');
  }

  return { title: identifier, author: 'Internet Archive', chapters: chapters.slice(0, 60) };
}

/**
 * Download a book's full plain text and split it into chapters.
 * Gutenberg texts use explicit "CHAPTER I." / "Chapter 1" / "BOOK IV."
 * markers; we split on those so each chapter is a readable, natural unit.
 *
 * Tolerates Gutenberg footnote artifacts like "Chapter I.]" or missing
 * trailing periods ("CHAPTER XIII").
 */
export async function fetchBookFullText(textUrl: string): Promise<{ title: string; author: string; chapters: { title: string; content: string }[] }> {
  const raw = await fetchText(textUrl, 15000);

  // Strip Gutenberg header (up to the first "*** START" marker) and footer
  let body = raw;
  const startMatch = raw.match(/\*\*\*\s*START[^*]*\*\*\*/i);
  if (startMatch && startMatch.index !== undefined) {
    body = raw.slice(startMatch.index + startMatch[0].length);
  }
  const endMatch = body.match(/\*\*\*\s*END[^*]*\*\*\*/i);
  if (endMatch && endMatch.index !== undefined) {
    body = body.slice(0, endMatch.index);
  }

  body = body.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

  // Extract title/author from the header portion
  const header = raw.slice(0, 2000);
  const titleMatch = header.match(/Title:\s*(.+)/i);
  const authorMatch = header.match(/Author:\s*(.+)/i);
  const title = titleMatch?.[1]?.trim() || 'Untitled Book';
  const author = authorMatch?.[1]?.trim() || 'Unknown Author';

  // Match English, Islamic/classical, and Chinese classical/modern chapter headings
  // (e.g. "Chapter I", "第一回 甄士隐梦幻识通灵", "第12章", "卷三").
  const headingRe = /^\s*(?:(?:CHAPTER|Chapter|BOOK|Book|SURA|SURAH|Surah|SECTION|Section|PART|Part)\s+[IVXLC0-9]+(?:[.:\]\-\s]+[^\n]{0,60})?|第[一二三四五六七八九十百千万零〇兩两0-9]{1,8}[回章节卷篇部集](?:[\s\u3000：:、.\-]+[^\n]{0,48})?|卷[一二三四五六七八九十百0-9]{1,4}(?:[\s\u3000：:]+[^\n]{0,36})?)\s*$/gm;

  const chapters: { title: string; content: string }[] = [];
  let lastIndex = 0;
  let lastHeading = '';
  let m: RegExpExecArray | null;

  while ((m = headingRe.exec(body)) !== null) {
    const heading = sanitizeImportedChapterTitle(m[0].trim().replace(/[.\] ]+$/, ''), `Chapter ${chapters.length + 1}`);
    const start = m.index;
    // Text between the previous heading and this one belongs to the previous chapter
    if (lastHeading) {
      const content = sanitizeImportedBookText(body.slice(lastIndex, start), { preserveBlankLines: true });
      if (content.length >= 40) chapters.push({ title: lastHeading, content });
    }
    lastHeading = heading;
    lastIndex = headingRe.lastIndex;
  }

  // Trailing content after the final heading
  if (lastHeading) {
    const content = sanitizeImportedBookText(body.slice(lastIndex), { preserveBlankLines: true });
    if (content.length >= 40) chapters.push({ title: lastHeading, content });
  }

  // If no chapter markers were found, fall back to paragraph chunking.
  if (chapters.length <= 1) {
    const cleanedBody = sanitizeImportedBookText(body, { preserveBlankLines: true });
    let paragraphs = cleanedBody.split(/\n\n+/).map(p => p.trim()).filter(p => p.length > 20);

    // Poetry, Quranic verse and many scanned texts use single newlines instead
    // of blank lines. If blank-line splitting yields almost nothing, group
    // single lines into readable chunks so the book is never collapsed to 1 page.
    if (paragraphs.length <= 1) {
      const lines = cleanedBody.split('\n').map(l => l.trim()).filter(l => l.length > 0);
      const linesPerChunk = Math.max(1, Math.ceil(lines.length / 24));
      paragraphs = [];
      for (let i = 0; i < lines.length; i += linesPerChunk) {
        paragraphs.push(lines.slice(i, i + linesPerChunk).join('\n'));
      }
    }

    const chunkSize = Math.max(1, Math.ceil(paragraphs.length / 20));
    const fallback: { title: string; content: string }[] = [];
    for (let i = 0; i < paragraphs.length; i += chunkSize) {
      const chunk = paragraphs.slice(i, i + chunkSize);
      fallback.push({ title: `Chapter ${fallback.length + 1}`, content: chunk.join('\n\n') });
    }
    return { title: sanitizeImportedChapterTitle(title, 'Untitled Book'), author, chapters: fallback.slice(0, 60) };
  }

  return { title: sanitizeImportedChapterTitle(title, 'Untitled Book'), author, chapters: chapters.slice(0, 80) };
}
