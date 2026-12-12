// URL 发现基础：规范化、去跟踪参数、canonical 识别、链接抽取（M2-A）

const TRACKING_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
  'fbclid', 'gclid', 'dclid', 'msclkid', 'mc_cid', 'mc_eid', 'igshid', 'ref_src',
  '_ga', '_gl', 'yclid', 'twclid', 'li_fat_id', 'vero_id', 'wickedid', 'oly_anon_id',
  'oly_enc_id', '__s', 'rb_clickid', 's_cid', 'mkt_tok', 'trk', 'trkCampaign',
]);

const SKIP_EXT = /\.(jpg|jpeg|png|gif|webp|svg|ico|css|js|mjs|woff2?|ttf|otf|eot|mp3|mp4|webm|avi|mov|zip|gz|tar|rar|7z|exe|dmg|apk|bin)$/i;

/** 规范化 URL：小写 host、去默认端口、去 fragment、去跟踪参数、参数排序、去尾斜杠（根除外）、点段消解 */
export function normalizeUrl(raw: string, base?: string): string | null {
  let u: URL;
  try {
    u = base ? new URL(raw, base) : new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  u.hostname = u.hostname.toLowerCase().replace(/\.$/, '');
  if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) u.port = '';
  u.hash = '';
  const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING_PARAMS.has(k.toLowerCase()));
  params.sort(([a], [b]) => a.localeCompare(b));
  u.search = '';
  for (const [k, v] of params) u.searchParams.append(k, v);
  // 路径：合并重复斜杠、去 index.html、非根去尾斜杠
  let path = u.pathname.replace(/\/{2,}/g, '/');
  path = path.replace(/\/index\.(html?|php|aspx?)$/i, '/');
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  u.pathname = path;
  return u.toString();
}

export function isCrawlableUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (SKIP_EXT.test(u.pathname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** 从 HTML 抽链接（href），规范化去重；返回 {internal, external}（相对 pageUrl 域名） */
export function extractLinks(html: string, pageUrl: string): { internal: string[]; external: string[]; all: string[] } {
  const internal = new Set<string>();
  const external = new Set<string>();
  const host = domainOf(pageUrl);
  const re = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const href = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!href || href.startsWith('#') || /^(javascript|mailto|tel|data|blob):/i.test(href)) continue;
    const norm = normalizeUrl(href.replace(/&amp;/g, '&'), pageUrl);
    if (!norm || !isCrawlableUrl(norm)) continue;
    if (domainOf(norm) === host) internal.add(norm);
    else external.add(norm);
    if (internal.size + external.size >= 500) break;
  }
  return { internal: [...internal], external: [...external], all: [...internal, ...external] };
}

export function extractCanonical(html: string, pageUrl: string): string | null {
  const m = /<link\b[^>]*\brel\s*=\s*["'][^"']*canonical[^"']*["'][^>]*>/i.exec(html);
  if (!m) return null;
  const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[0]);
  if (!href) return null;
  return normalizeUrl((href[1] ?? href[2]).replace(/&amp;/g, '&'), pageUrl);
}
