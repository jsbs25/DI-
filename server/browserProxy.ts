/**
 * AI 中心顶级内置浏览器服务端渲染与多策略代理引擎：
 * - 只服务本站登录用户（鉴权由调用方注入），不做开放代理
 * - SSRF 防护严格沿用 urlSafety（内网地址拦截、重定向逐跳校验）
 * - 真实 Chrome 131 桌面 / iPhone Safari 18 移动双内核请求头（告别爬虫 UA 被拒）
 * - 三级智能容错：原网页直连 -> 移动 UA/轻量站点适配重试 -> 极速纯净交互阅读模式
 * - <head> 首位运行时沙箱垫片：localStorage/sessionStorage/cookie/history.pushState/fetch/XHR/动态资源全接管
 * - 双向地址栏与标题同步：站内点击、SPA 路由切换实时回传给父浏览器更新标签页标题与历史
 */
import type express from 'express';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { gzip } from 'node:zlib';
import {
  decodeHtmlBuffer,
  escapeHtml,
  parseSafePublicUrlSync,
  readResponseBufferWithLimit,
  safePublicFetch,
} from './urlSafety.ts';
import { fetchAndExtract, extractFromHtml, type ExtractedPage } from './webFetcher.ts';
import { recordBrowserOutcome, preferredUaFor, preferredModeFor } from './browserCompat.ts';
import { detectHeadless, headlessRenderSnapshot } from './agentBrowser/headless.ts';

// ---------------------------------------------------------------------------
// 子资源签名 token：沙箱 iframe（无 allow-same-origin）是不透明源，
// 页面里的 CSS/JS/图片请求不带本站 Cookie，改写出的子资源 URL 带短期签名 token，
// 代理凭 HMAC-SHA256 token 放行。密钥进程内随机生成，重启即失效。
// ---------------------------------------------------------------------------

const PROXY_TOKEN_SECRET = randomBytes(32);
const PROXY_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

export function signProxyToken(sessionKey: string): string {
  const exp = Date.now() + PROXY_TOKEN_TTL_MS;
  const payload = `${exp}.${Buffer.from(sessionKey, 'utf8').toString('base64url')}`;
  const sig = createHmac('sha256', PROXY_TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyProxyToken(token: string): string | undefined {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return undefined;
  const [expStr, keyB64, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= Date.now()) return undefined;
  const expected = createHmac('sha256', PROXY_TOKEN_SECRET).update(`${expStr}.${keyB64}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return undefined;
  try {
    return Buffer.from(keyB64, 'base64url').toString('utf8') || undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// 真实现代浏览器请求头档案（桌面 Chrome 131 / 移动 Safari 18 / Wikimedia 合规 UA）
// ---------------------------------------------------------------------------

export type BrowserUaMode = 'desktop' | 'mobile';

const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MOBILE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const WIKIMEDIA_UA =
  'EarthOneBrowser/2.0 (https://github.com/jsbs25/DI-; educational-reader) Mozilla/5.0';

function isWikimediaHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === 'wikipedia.org' ||
    h.endsWith('.wikipedia.org') ||
    h === 'wikimedia.org' ||
    h.endsWith('.wikimedia.org') ||
    h === 'wikisource.org' ||
    h.endsWith('.wikisource.org')
  );
}

function buildBrowserHeaders(
  target: URL,
  uaMode: BrowserUaMode,
  isSubresource: boolean,
  cookieHeader: string,
  postContentType: string,
  rangeHeader = '',
): Record<string, string> {
  const isWiki = isWikimediaHost(target.hostname);
  const ua = isWiki ? WIKIMEDIA_UA : uaMode === 'mobile' ? MOBILE_SAFARI_UA : DESKTOP_CHROME_UA;
  const headers: Record<string, string> = {
    'User-Agent': ua,
    Accept: isSubresource
      ? '*/*'
      : 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7',
    Referer: `${target.origin}/`,
    'Cache-Control': 'no-cache',
  };

  if (!isWiki) {
    if (uaMode === 'desktop') {
      headers['Sec-Ch-Ua'] = '"Chromium";v="131", "Google Chrome";v="131", "Not_A Brand";v="24"';
      headers['Sec-Ch-Ua-Mobile'] = '?0';
      headers['Sec-Ch-Ua-Platform'] = '"macOS"';
    }
    if (!isSubresource) {
      headers['Upgrade-Insecure-Requests'] = '1';
      headers['Sec-Fetch-Dest'] = 'document';
      headers['Sec-Fetch-Mode'] = 'navigate';
      headers['Sec-Fetch-Site'] = 'none';
      headers['Sec-Fetch-User'] = '?1';
    } else {
      headers['Sec-Fetch-Dest'] = 'empty';
      headers['Sec-Fetch-Mode'] = 'cors';
      headers['Sec-Fetch-Site'] = 'same-origin';
    }
  }

  if (cookieHeader) headers.Cookie = cookieHeader;
  if (postContentType) headers['Content-Type'] = postContentType;
  // 媒体分片请求（视频/音频拖动进度、断点续传）：把浏览器发来的 Range 原样转给上游
  if (rangeHeader) headers.Range = rangeHeader;
  return headers;
}

// ---------------------------------------------------------------------------
// 广告 / 跟踪脚本轻量拦截（学 Brave：只拦纯广告与统计脚本，保守清单，可按站关）
// 只删除 <script src> 标签与拦截器里的动态脚本加载，不动页面自身业务脚本。
// ---------------------------------------------------------------------------

const AD_TRACKER_HOSTS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'google-analytics.com',
  'googletagmanager.com',
  'connect.facebook.net',
  'static.hotjar.com',
  'script.hotjar.com',
  'clarity.ms',
  'bat.bing.com',
  'analytics.twitter.com',
  'ads.yahoo.com',
  'amazon-adsystem.com',
  'taboola.com',
  'outbrain.com',
  'criteo.com',
  'scorecardresearch.com',
  'quantserve.com',
  'matomo.cloud',
  'mc.yandex.ru',
  'hm.baidu.com',
  'cnzz.com',
  'umeng.com',
];

export function isAdTrackerUrl(abs: string): boolean {
  try {
    const h = new URL(abs).hostname.toLowerCase();
    return AD_TRACKER_HOSTS.some((d) => h === d || h.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

/**
 * 针对难啃站点自动生成高成功率备选入口（仅用于原地址被 403/429/WAF 拦住时自动降级重试）
 */
function buildAdaptiveFallbackUrl(parsed: URL): string | null {
  const host = parsed.hostname.toLowerCase();
  if (host === 'reddit.com' || host === 'www.reddit.com') {
    const alt = new URL(parsed.toString());
    alt.hostname = 'old.reddit.com';
    return alt.toString();
  }
  if (host === 'zhihu.com' || host === 'www.zhihu.com') {
    // 移动端 UA + 原路径对知乎更友好，直接保留原 URL 换 UA
    return null;
  }
  if (host === 'weibo.com' || host === 'www.weibo.com') {
    const alt = new URL(parsed.toString());
    alt.hostname = 'm.weibo.cn';
    return alt.toString();
  }
  return null;
}

// ---------------------------------------------------------------------------
// Cookie 会话保持（内存、按登录用户隔离、上限+过期）
// ---------------------------------------------------------------------------

interface JarCookie {
  value: string;
  expiresAt: number;
}

const COOKIE_JAR_MAX_SESSIONS = 200;
const COOKIE_JAR_MAX_PER_DOMAIN = 60;
const COOKIE_DEFAULT_TTL_MS = 30 * 60 * 1000;
const cookieJar = new Map<string, Map<string, Map<string, JarCookie>>>();

function jarForSession(sessionKey: string): Map<string, Map<string, JarCookie>> {
  let jar = cookieJar.get(sessionKey);
  if (!jar) {
    if (cookieJar.size >= COOKIE_JAR_MAX_SESSIONS) {
      const oldest = cookieJar.keys().next().value;
      if (oldest !== undefined) cookieJar.delete(oldest);
    }
    jar = new Map();
    cookieJar.set(sessionKey, jar);
  }
  return jar;
}

export function storeResponseCookies(sessionKey: string, requestUrl: string, setCookies: string[]): void {
  if (!sessionKey || setCookies.length === 0) return;
  let reqHost = '';
  try {
    reqHost = new URL(requestUrl).hostname.toLowerCase();
  } catch {
    return;
  }
  const jar = jarForSession(sessionKey);
  for (const raw of setCookies) {
    const parts = raw.split(';');
    const first = (parts[0] || '').trim();
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (!name) continue;
    let domain = reqHost;
    let expiresAt = Date.now() + COOKIE_DEFAULT_TTL_MS;
    let remove = false;
    for (const attr of parts.slice(1)) {
      const [k, ...rest] = attr.split('=');
      const key = (k || '').trim().toLowerCase();
      const val = rest.join('=').trim();
      if (key === 'domain' && val) domain = val.replace(/^\./, '').toLowerCase();
      else if (key === 'max-age') {
        const secs = Number(val);
        if (Number.isFinite(secs)) {
          if (secs <= 0) remove = true;
          else expiresAt = Date.now() + secs * 1000;
        }
      } else if (key === 'expires') {
        const t = Date.parse(val);
        if (Number.isFinite(t)) expiresAt = t;
      }
    }
    if (domain !== reqHost && !reqHost.endsWith(`.${domain}`)) continue;
    let domainJar = jar.get(domain);
    if (!domainJar) {
      domainJar = new Map();
      jar.set(domain, domainJar);
    }
    if (remove) {
      domainJar.delete(name);
      continue;
    }
    if (domainJar.size >= COOKIE_JAR_MAX_PER_DOMAIN && !domainJar.has(name)) {
      const oldest = domainJar.keys().next().value;
      if (oldest !== undefined) domainJar.delete(oldest);
    }
    domainJar.set(name, { value, expiresAt });
  }
}

export function cookieHeaderFor(sessionKey: string, targetUrl: string): string {
  if (!sessionKey) return '';
  const jar = cookieJar.get(sessionKey);
  if (!jar) return '';
  let host = '';
  try {
    host = new URL(targetUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
  const pairs: string[] = [];
  const now = Date.now();
  for (const [domain, domainJar] of jar) {
    if (host !== domain && !host.endsWith(`.${domain}`)) continue;
    for (const [name, cookie] of domainJar) {
      if (cookie.expiresAt <= now) {
        domainJar.delete(name);
        continue;
      }
      pairs.push(`${name}=${cookie.value}`);
    }
  }
  return pairs.join('; ');
}

// ---------------------------------------------------------------------------
// 失败分类与智能阅读模式兜底渲染器
// ---------------------------------------------------------------------------

export type ProxyFailureKind = 'blocked' | 'timeout' | 'notfound' | 'login' | 'network' | 'toolarge' | 'generic';

export interface ProxyFailure {
  kind: ProxyFailureKind;
  title: string;
  message: string;
}

const CHALLENGE_MARKERS = [
  'verify you are human',
  'are you a robot',
  '安全验证',
  '人机验证',
  '请完成验证',
  '访问验证',
  'cf-challenge',
  'challenge-platform',
  'just a moment',
  'attention required',
  'unusual traffic',
  '异常流量',
  'enable javascript and cookies to continue',
  'checking your browser before accessing',
];

export function looksLikeChallengePage(bodyText: string): boolean {
  const lower = bodyText.slice(0, 24000).toLowerCase();
  return CHALLENGE_MARKERS.some((m) => lower.includes(m.toLowerCase()));
}

export function classifyProxyFailure(input: {
  status?: number;
  error?: unknown;
  bodyText?: string;
  finalUrl?: string;
}): ProxyFailure {
  const { status, error, bodyText = '', finalUrl = '' } = input;
  const errMsg = error instanceof Error ? error.message : String(error || '');

  if (/exceeds maximum allowed size/i.test(errMsg)) {
    return { kind: 'toolarge', title: '页面内容过大', message: '这个页面体积较大，已为您准备极速阅读模式或 AI 提炼。' };
  }
  if (/abort|timeout|timed out/i.test(errMsg) || (error instanceof Error && error.name === 'AbortError')) {
    return { kind: 'timeout', title: '网站响应较慢', message: '目标网站暂时未响应，您可以重试、切换手机视图或让 AI 提炼正文。' };
  }
  if (/resolve|dns|ENOTFOUND|EAI_AGAIN/i.test(errMsg)) {
    return { kind: 'network', title: '找不到该网址', message: '该域名无法解析，请检查网址拼写或改为关键词搜索。' };
  }
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|network/i.test(errMsg)) {
    return { kind: 'network', title: '暂时无法连接该网站', message: '目标服务器拒绝或中断了连接，可以稍后刷新重试。' };
  }
  if (status === 404 || status === 410) {
    return { kind: 'notfound', title: '页面不存在（404）', message: '该页面已被移除或链接已失效，您可以返回上一页或重新搜索。' };
  }
  if (status === 401 || /\/(login|signin|sign-in|auth)(\b|\/|\?)/i.test(finalUrl)) {
    return { kind: 'login', title: '该页面需要登录', message: '对方网站要求账号登录后才开放正文，您也可以切至外部浏览器登录查看。' };
  }
  if (status === 403 || status === 429 || status === 503 || looksLikeChallengePage(bodyText)) {
    return { kind: 'blocked', title: '目标网站开启了人机验证', message: '对方网站要求真人滑块或盾牌验证，建议切换手机视图、纯净阅读或在新标签页打开。' };
  }
  if (status && status >= 500) {
    return { kind: 'network', title: '目标网站服务器异常', message: `目标网站返回了 ${status} 错误，可稍后刷新重试。` };
  }
  return { kind: 'generic', title: '页面暂未加载成功', message: '请重试加载、切换阅读模式，或直接让 AI 帮您提炼该页面。' };
}

/**
 * 顶级交互阅读模式渲染器：
 * 当网站被反爬/WAF拦截，或用户主动点选「纯净阅读」时，
 * 服务端自动提取标题、配图、清晰排版正文和可点击链接，直接渲染成杂志级可交互页面！
 */
interface ReaderExtractResult {
  title: string;
  author: string;
  content: string;
  images: string[];
  links: Array<{ label: string; url: string }>;
}

/** 把内置提取器的结果整理成阅读页素材；正文太短视为提取失败返回 null */
function readerExtractFromPage(extracted: ExtractedPage | null | undefined): ReaderExtractResult | null {
  if (
    !extracted ||
    !extracted.content ||
    /^No extractable text/i.test(extracted.content.trim()) ||
    extracted.content.replace(/\s+/g, ' ').trim().length < 80
  ) {
    return null;
  }
  return {
    title: extracted.title || '',
    author: extracted.author || '',
    content: extracted.content,
    images: (extracted.images || []).slice(0, 8),
    links: (extracted.links || []).slice(0, 18).map((u) => {
      try {
        const parsed = new URL(u);
        return { label: decodeURIComponent(parsed.pathname.replace(/\/+$/, '') || parsed.hostname), url: u };
      } catch {
        return { label: u, url: u };
      }
    }),
  };
}

/** 公共只读 Reader 镜像兜底（严格经 safePublicFetch + 文本转义） */
async function readerExtractViaJina(targetUrl: string, budgetMs?: number): Promise<ReaderExtractResult | null> {
  try {
    const readerMirrorUrl = `https://r.jina.ai/${targetUrl}`;
    const { response: rResp } = await safePublicFetch(readerMirrorUrl, {
      // 受调用方总预算约束：预算快耗尽时不再给 Reader 镜像留满 11 秒
      timeoutMs: Math.max(3_000, Math.min(11_000, budgetMs ?? 11_000)),
      maxRedirects: 4,
      headers: {
        'User-Agent': DESKTOP_CHROME_UA,
        Accept: 'text/plain, text/markdown;q=0.9, */*;q=0.5',
        'X-Return-Format': 'markdown',
      },
    });
    if (!rResp.ok) {
      try { await rResp.body?.cancel(); } catch {}
      return null;
    }
    const buf = await readResponseBufferWithLimit(rResp, 1024 * 1024, 12_000);
    const md = buf.toString('utf8').trim();
    if (md.length < 80 || looksLikeChallengePage(md)) return null;
    const titleMatch = md.match(/^Title:\s*(.+)$/m);
    const title = titleMatch ? titleMatch[1].trim() : '';
    const bodyIdx = md.indexOf('Markdown Content:');
    const rawBody = bodyIdx >= 0 ? md.slice(bodyIdx + 'Markdown Content:'.length).trim() : md;
    // 提取 Markdown 链接与图片
    const imgMatches = [...rawBody.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1]);
    const images = Array.from(new Set(imgMatches)).slice(0, 6);
    const links: Array<{ label: string; url: string }> = [];
    const linkMatches = [...rawBody.matchAll(/(?<!!)\[([^\]]{2,80})\]\((https?:\/\/[^)\s]+)\)/g)];
    const seen = new Set<string>();
    for (const m of linkMatches) {
      if (!seen.has(m[2])) {
        seen.add(m[2]);
        links.push({ label: m[1].trim(), url: m[2] });
      }
      if (links.length >= 20) break;
    }
    const content = rawBody
      .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
      .replace(/^#+\s*/gm, '## ')
      .replace(/\n{3,}/g, '\n\n')
      .slice(0, 28000);
    if (content.replace(/\s+/g, ' ').trim().length < 80) return null;
    return { title, author: '', content, images, links };
  } catch {
    return null;
  }
}

async function tryBuildInteractiveReaderHtml(
  targetUrl: string,
  proxyPath: string,
  token: string | undefined,
  uaMode: BrowserUaMode,
  autoTriggeredReason?: string,
  budgetMs?: number,
  prefetchedHtml?: string,
): Promise<string | null> {
  // 小浏览器加速（2026-11-29）：三路并行竞速，先到先得，不再串行等一家失败才试下一家。
  // 0) 调用方已抓到的 HTML 本地提取（零网络，最快）；1) 内置提取器；2) Reader 镜像。
  let got: ReaderExtractResult | null = null;
  if (prefetchedHtml) {
    try {
      got = readerExtractFromPage(extractFromHtml(prefetchedHtml, targetUrl));
    } catch {}
  }
  if (!got) {
    got = await firstNonNull([
      fetchAndExtract(targetUrl)
        .then((p) => readerExtractFromPage(p))
        .catch(() => null),
      readerExtractViaJina(targetUrl, budgetMs),
    ]);
  }
  if (!got) return null;
  const { title, author, content, images, links } = got;

  if (content.replace(/\s+/g, ' ').trim().length < 40) {
    return null;
  }

  let hostname = targetUrl;
  try {
    hostname = new URL(targetUrl).hostname.replace(/^www\./, '');
  } catch {}
  const finalTitle = title || hostname;
  const liveHref = proxiedUrl(proxyPath, targetUrl, token, uaMode, 'live');
  const mobileHref = proxiedUrl(proxyPath, targetUrl, token, uaMode === 'mobile' ? 'desktop' : 'mobile', 'live');

  const paragraphsHtml = content
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .slice(0, 120)
    .map((block) => {
      if (block.startsWith('## ')) {
        return `<h2>${escapeHtml(block.replace(/^#+\s*/, ''))}</h2>`;
      }
      return `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`;
    })
    .join('\n');

  const imagesHtml = images
    .filter((img) => /^https?:\/\//i.test(img))
    .slice(0, 4)
    .map((img) => {
      const pImg = proxiedUrl(proxyPath, img, token, uaMode);
      return `<figure><img src="${escapeHtml(pImg)}" alt="" loading="lazy" onerror="this.parentElement.style.display='none'"/></figure>`;
    })
    .join('\n');

  const linksHtml =
    links.length > 0
      ? `<section class="links">
          <h3>页面内相关链接（点击继续在内置浏览器浏览）</h3>
          <div class="link-grid">
            ${links
              .filter((l) => /^https?:\/\//i.test(l.url))
              .map((l) => {
                const href = proxiedUrl(proxyPath, l.url, token, uaMode);
                return `<a class="link-chip" href="${escapeHtml(href)}" data-real-url="${escapeHtml(l.url)}">${escapeHtml(l.label)}</a>`;
              })
              .join('')}
          </div>
        </section>`
      : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(finalTitle)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", Roboto, sans-serif; background: #fbfbfc; color: #111827; line-height: 1.85; }
  .bar { position: sticky; top: 0; z-index: 10; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 18px; background: rgba(255,255,255,0.92); backdrop-filter: blur(12px); border-bottom: 1px solid #e5e7eb; font-size: 12px; color: #4b5563; }
  .bar-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .badge { display: inline-flex; align-items: center; gap: 4px; padding: 2px 9px; border-radius: 999px; background: #e0f2fe; color: #0369a1; font-weight: 600; font-size: 11px; white-space: nowrap; }
  .bar-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .btn { appearance: none; border: 1px solid #d1d5db; background: #fff; color: #1f2937; border-radius: 999px; padding: 5px 12px; font-size: 11.5px; font-weight: 600; text-decoration: none; cursor: pointer; }
  .btn:hover { background: #f3f4f6; }
  .btn.primary { background: #0284c7; border-color: #0284c7; color: #fff; }
  .btn.primary:hover { background: #0369a1; }
  main { max-width: 740px; margin: 0 auto; padding: 28px 22px 64px; font-size: 15px; }
  .domain { font-size: 12px; font-weight: 600; color: #0284c7; letter-spacing: 0.02em; margin-bottom: 6px; }
  h1 { font-size: 1.6em; line-height: 1.35; margin: 0 0 10px; color: #0f172a; font-weight: 700; }
  .meta { font-size: 12px; color: #6b7280; margin-bottom: 22px; padding-bottom: 16px; border-bottom: 1px solid #e5e7eb; word-break: break-all; }
  h2 { font-size: 1.2em; line-height: 1.45; margin: 26px 0 10px; color: #0f172a; font-weight: 700; }
  p { margin: 0 0 15px; font-size: 1em; color: #1f2937; word-break: break-word; }
  figure { margin: 16px 0 22px; }
  figure img { display: block; width: 100%; max-height: 420px; object-fit: cover; border-radius: 14px; border: 1px solid #e5e7eb; background: #f3f4f6; }
  .links { margin-top: 34px; padding-top: 20px; border-top: 1px solid #e5e7eb; }
  .links h3 { font-size: 13px; color: #4b5563; margin: 0 0 12px; font-weight: 600; }
  .link-grid { display: flex; flex-wrap: wrap; gap: 8px; }
  .link-chip { display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 6px 12px; border-radius: 10px; border: 1px solid #e5e7eb; background: #fff; color: #0284c7; font-size: 12.5px; text-decoration: none; }
  .link-chip:hover { border-color: #0284c7; background: #f0f9ff; }
</style>
</head>
<body>
  <div class="bar">
    <div class="bar-left">
      <span class="badge">极速纯净模式</span>
      <span>${escapeHtml(autoTriggeredReason || '已自动净化排版并直达正文')}</span>
    </div>
    <div class="bar-actions">
      <button class="btn" id="eo-reader-font-dec" type="button" title="字号减小">A-</button>
      <button class="btn" id="eo-reader-font-inc" type="button" title="字号增大">A+</button>
      <a class="btn" href="${escapeHtml(liveHref)}" data-mode-switch="live">尝试原网页</a>
      <a class="btn" href="${escapeHtml(mobileHref)}">${uaMode === 'mobile' ? '切桌面版' : '切手机版'}</a>
      <button class="btn primary" id="eo-reader-ai" type="button">AI 总结要点</button>
    </div>
  </div>
  <main>
    <div class="domain">${escapeHtml(hostname)}${author && author !== hostname ? ` · ${escapeHtml(author)}` : ''}</div>
    <h1>${escapeHtml(finalTitle)}</h1>
    <div class="meta">${escapeHtml(targetUrl)}</div>
    ${imagesHtml}
    ${paragraphsHtml}
    ${linksHtml}
  </main>
<script>
(function () {
  var target = ${JSON.stringify(targetUrl)};
  var title = ${JSON.stringify(finalTitle)};
  try { window.parent.postMessage({ type: 'one-ai-browser-meta', url: target, title: title, readerFallback: true }, '*'); } catch (e) {}
  var aiBtn = document.getElementById('eo-reader-ai');
  if (aiBtn) {
    aiBtn.addEventListener('click', function () {
      try { window.parent.postMessage({ type: 'one-ai-browser-read-request', url: target }, '*'); } catch (e) {}
    });
  }
  var eoFontSize = 15;
  function eoApplyFontSize() {
    var main = document.querySelector('main');
    if (main) main.style.fontSize = eoFontSize + 'px';
  }
  var decBtn = document.getElementById('eo-reader-font-dec');
  var incBtn = document.getElementById('eo-reader-font-inc');
  if (decBtn) decBtn.addEventListener('click', function () { eoFontSize = Math.max(12, eoFontSize - 1); eoApplyFontSize(); });
  if (incBtn) incBtn.addEventListener('click', function () { eoFontSize = Math.min(24, eoFontSize + 1); eoApplyFontSize(); });
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[data-real-url]') : null;
    if (a) {
      var realUrl = a.getAttribute('data-real-url');
      if (realUrl) {
        try { window.parent.postMessage({ type: 'one-ai-browser-nav', url: realUrl }, '*'); } catch (err) {}
      }
    }
  }, true);
})();
</script>
</body>
</html>`;
}

export function renderProxyErrorPage(
  failure: ProxyFailure,
  targetUrl: string,
  proxyPath: string,
  uaMode: BrowserUaMode = 'desktop',
): string {
  const retryHref = proxiedUrl(proxyPath, targetUrl, undefined, uaMode, 'live');
  const mobileHref = proxiedUrl(proxyPath, targetUrl, undefined, uaMode === 'mobile' ? 'desktop' : 'mobile', 'live');
  const readerHref = proxiedUrl(proxyPath, targetUrl, undefined, uaMode, 'reader');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(failure.title)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", sans-serif; background: #f8fafc; color: #1e293b; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; box-sizing: border-box; }
  .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 20px; padding: 28px; max-width: 500px; width: 100%; text-align: center; box-shadow: 0 12px 32px rgba(15, 23, 42, 0.06); }
  h2 { color: #0f172a; margin: 0 0 10px; font-size: 18px; }
  p { font-size: 13.5px; line-height: 1.75; color: #475569; margin: 0 0 10px; }
  .url { font-size: 11px; color: #64748b; word-break: break-all; margin-bottom: 18px; background: #f1f5f9; padding: 6px 10px; border-radius: 8px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
  a.btn, button.btn { display: inline-block; padding: 9px 16px; border-radius: 9999px; font-size: 12.5px; font-weight: 600; text-decoration: none; cursor: pointer; border: 1px solid #cbd5e1; background: #fff; color: #334155; }
  a.btn.primary, button.btn.primary { background: #0284c7; border-color: #0284c7; color: #fff; }
</style>
</head>
<body>
  <div class="card">
    <h2>${escapeHtml(failure.title)}</h2>
    <p>${escapeHtml(failure.message)}</p>
    <div class="url">${escapeHtml(targetUrl)}</div>
    <div class="row">
      <a class="btn primary" href="${escapeHtml(retryHref)}">重新加载</a>
      <a class="btn" href="${escapeHtml(mobileHref)}">${uaMode === 'mobile' ? '切桌面版试试' : '切手机版试试'}</a>
      <a class="btn" href="${escapeHtml(readerHref)}">极速阅读模式</a>
      <button class="btn" id="eo-read-btn" type="button">让 AI 读这个页面</button>
      <button class="btn" id="eo-home-btn" type="button">回主页</button>
    </div>
  </div>
<script>
  var target = ${JSON.stringify(targetUrl)};
  document.getElementById('eo-read-btn').addEventListener('click', function () {
    try { window.parent.postMessage({ type: 'one-ai-browser-read-request', url: target }, '*'); } catch (e) {}
  });
  document.getElementById('eo-home-btn').addEventListener('click', function () {
    try { window.parent.postMessage({ type: 'one-ai-browser-home' }, '*'); } catch (e) {}
  });
</script>
</body>
</html>`;
}

export function renderProxyLoginRequiredPage(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>请先登录</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC",sans-serif;background:#f8fafc;color:#1e293b;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;box-sizing:border-box}.card{background:#fff;border:1px solid #e2e8f0;border-radius:18px;padding:28px;max-width:460px;text-align:center;box-shadow:0 12px 32px rgba(15,23,42,0.06)}h2{color:#0f172a;margin:0 0 10px;font-size:18px}p{font-size:14px;line-height:1.7;color:#475569;margin:0}</style>
</head>
<body><div class="card"><h2>请先登录</h2><p>内置浏览器仅面向登录会员开放。请先解锁进入网站，再使用 AI 浏览器访问网页。</p></div></body>
</html>`;
}

// ---------------------------------------------------------------------------
// HTML / CSS 改写（所有资源、链接、样式、动态脚本请求全走代理）
// ---------------------------------------------------------------------------

function proxiedUrl(
  proxyPath: string,
  abs: string,
  token?: string,
  uaMode: BrowserUaMode = 'desktop',
  mode?: 'live' | 'reader',
): string {
  let out = `${proxyPath}?url=${encodeURIComponent(abs)}`;
  if (uaMode === 'mobile') out += '&ua=mobile';
  if (mode === 'reader') out += '&mode=reader';
  if (token) out += `&t=${encodeURIComponent(token)}`;
  return out;
}

function rewriteCssUrls(
  css: string,
  base: URL,
  proxyPath: string,
  token?: string,
  uaMode: BrowserUaMode = 'desktop',
): string {
  let out = css.replace(/@import\s+(['"])([^'"]+)\1/gi, (m, q, val) => {
    const v = String(val || '').trim();
    if (!v || v.startsWith('data:')) return m;
    try {
      const abs = new URL(v, base).toString();
      if (!/^https?:/i.test(abs)) return m;
      return `@import ${q}${proxiedUrl(proxyPath, abs, token, uaMode)}${q}`;
    } catch {
      return m;
    }
  });
  // @import url(...) 形式（带/不带引号）：先于通用 url() 改写处理，并防二次改写已代理的地址
  out = out.replace(/@import\s+url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, _q, val) => {
    const v = String(val || '').trim();
    if (!v || v.startsWith('data:') || v.includes(`${proxyPath}?url=`)) return m;
    try {
      const abs = new URL(v, base).toString();
      if (!/^https?:/i.test(abs)) return m;
      return `@import url("${proxiedUrl(proxyPath, abs, token, uaMode)}")`;
    } catch {
      return m;
    }
  });
  out = out.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, _q, val) => {
    const v = String(val || '').trim();
    if (!v || v.startsWith('data:') || v.startsWith('blob:') || v.startsWith('#') || v.includes(`${proxyPath}?url=`)) return m;
    try {
      const abs = new URL(v, base).toString();
      if (!/^https?:/i.test(abs)) return m;
      return `url("${proxiedUrl(proxyPath, abs, token, uaMode)}")`;
    } catch {
      return m;
    }
  });
  return out;
}

function rewriteSrcset(
  value: string,
  base: URL,
  proxyPath: string,
  token?: string,
  uaMode: BrowserUaMode = 'desktop',
): string {
  return value
    .split(',')
    .map((part) => {
      const trimmed = part.trim();
      if (!trimmed) return part;
      const [urlPart, ...rest] = trimmed.split(/\s+/);
      try {
        const abs = new URL(urlPart, base).toString();
        if (!/^https?:/i.test(abs)) return part;
        return [proxiedUrl(proxyPath, abs, token, uaMode), ...rest].join(' ');
      } catch {
        return part;
      }
    })
    .join(', ');
}

const INTERCEPTOR_SCRIPT = (
  proxyPath: string,
  token: string | undefined,
  pageUrl: string,
  uaMode: BrowserUaMode,
) => `<script data-eo-runtime="1">
(function () {
  var PROXY = ${JSON.stringify(proxyPath)};
  var TOKEN = ${JSON.stringify(token || '')};
  var PAGE = ${JSON.stringify(pageUrl)};
  var UA = ${JSON.stringify(uaMode)};
  var currentVirtualUrl = PAGE;

  function withParams(u) {
    var out = u;
    if (UA === 'mobile') out += '&ua=mobile';
    if (TOKEN) out += '&t=' + encodeURIComponent(TOKEN);
    return out;
  }
  function resolveAbs(u) {
    try {
      var abs = new URL(String(u), currentVirtualUrl).toString();
      if (!/^https?:/i.test(abs)) return null;
      return abs;
    } catch (e) { return null; }
  }
  function isAlreadyProxied(u) {
    if (!u) return false;
    var s = String(u);
    return s.indexOf(PROXY + '?url=') === 0 || s.indexOf(location.origin + PROXY + '?url=') === 0;
  }
  function toProxy(u) {
    if (!u || isAlreadyProxied(u)) return null;
    var s = String(u).trim();
    if (!s || s.charAt(0) === '#' || /^(javascript:|mailto:|tel:|data:|blob:|about:)/i.test(s)) return null;
    var abs = resolveAbs(s);
    if (!abs) return null;
    if (abs.indexOf(location.origin + PROXY) === 0) return null;
    return withParams(PROXY + '?url=' + encodeURIComponent(abs));
  }
  function extractOriginalUrl(proxied) {
    try {
      var parsed = new URL(proxied, location.origin);
      var inner = parsed.searchParams.get('url');
      return inner && /^https?:/i.test(inner) ? inner : null;
    } catch (e) { return null; }
  }

  // 1. 沙箱不透明源核心垫片（必须在页面首个脚本前执行，防止 SPA 第一行抛出 SecurityError 崩溃）
  function storageShim() {
    var m = Object.create(null);
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
      setItem: function (k, v) { m[k] = String(v); },
      removeItem: function (k) { delete m[k]; },
      clear: function () { m = Object.create(null); },
      key: function (i) { return Object.keys(m)[i] || null; },
      get length() { return Object.keys(m).length; }
    };
  }
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    try { void window[name]; } catch (e) {
      try { Object.defineProperty(window, name, { value: storageShim(), configurable: true }); } catch (e2) {}
    }
  });
  try {
    void document.cookie;
  } catch (e) {
    var memCookies = Object.create(null);
    try {
      Object.defineProperty(document, 'cookie', {
        configurable: true,
        get: function () {
          return Object.keys(memCookies).map(function (k) { return k + '=' + memCookies[k]; }).join('; ');
        },
        set: function (val) {
          var first = String(val || '').split(';')[0];
          var idx = first.indexOf('=');
          if (idx > 0) memCookies[first.slice(0, idx).trim()] = first.slice(idx + 1).trim();
        }
      });
    } catch (e2) {}
  }

  // 2. SPA History API 安全拦截（React Router / Next.js / Vue Router 不再抛 SecurityError，并同步地址栏）
  if (window.history) {
    ['pushState', 'replaceState'].forEach(function (fnName) {
      var orig = window.history[fnName];
      window.history[fnName] = function (state, unused, url) {
        if (url) {
          var abs = resolveAbs(url);
          if (abs) {
            currentVirtualUrl = abs;
            try { window.parent.postMessage({ type: 'one-ai-browser-meta', url: abs, title: document.title || '' }, '*'); } catch (e) {}
          }
        }
        try {
          return orig.apply(window.history, arguments);
        } catch (e) {
          return undefined;
        }
      };
    });
  }

  // 3. 安全吞掉 sendBeacon 跨域报错
  if (navigator && navigator.sendBeacon) {
    var origBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (url, data) {
      try {
        var p = toProxy(url);
        return p ? origBeacon(p, data) : true;
      } catch (e) { return true; }
    };
  }

  // 4. 全量 fetch / XHR 代理改写
  if (window.fetch) {
    var origFetch = window.fetch;
    window.fetch = function (input, init) {
      try {
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        var p = url ? toProxy(url) : null;
        if (p) {
          if (typeof input === 'string') return origFetch.call(window, p, init);
          return origFetch.call(window, new Request(p, input), init);
        }
      } catch (e) {}
      return origFetch.apply(window, arguments);
    };
  }
  if (window.XMLHttpRequest) {
    var origOpenXhr = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      try {
        var p = url ? toProxy(String(url)) : null;
        if (p) arguments[1] = p;
      } catch (e) {}
      return origOpenXhr.apply(this, arguments);
    };
  }

  // 5. 动态属性 setter 拦截（JS 创建的 img/script/link/iframe/video/audio 自动走代理）
  var EO_BLOCKED_HOSTS = ['doubleclick.net','googlesyndication.com','googleadservices.com','google-analytics.com','googletagmanager.com','connect.facebook.net','static.hotjar.com','script.hotjar.com','clarity.ms','bat.bing.com','analytics.twitter.com','ads.yahoo.com','amazon-adsystem.com','taboola.com','outbrain.com','criteo.com','scorecardresearch.com','quantserve.com','matomo.cloud','mc.yandex.ru','hm.baidu.com','cnzz.com','umeng.com'];
  function eoIsBlocked(u) {
    try {
      var h = new URL(String(u), currentVirtualUrl).hostname.toLowerCase();
      return EO_BLOCKED_HOSTS.some(function (d) { return h === d || h.endsWith('.' + d); });
    } catch (e) { return false; }
  }
  function patchProp(proto, prop) {
    try {
      var desc = Object.getOwnPropertyDescriptor(proto, prop);
      if (!desc || !desc.set || !desc.configurable) return;
      Object.defineProperty(proto, prop, {
        configurable: true,
        enumerable: desc.enumerable,
        get: desc.get,
        set: function (val) {
          if (this.tagName === 'SCRIPT' && eoIsBlocked(val)) return desc.set.call(this, 'data:text/javascript,');
          var p = toProxy(val);
          return desc.set.call(this, p || val);
        }
      });
    } catch (e) {}
  }
  if (window.HTMLImageElement) patchProp(HTMLImageElement.prototype, 'src');
  if (window.HTMLScriptElement) patchProp(HTMLScriptElement.prototype, 'src');
  if (window.HTMLLinkElement) patchProp(HTMLLinkElement.prototype, 'href');
  if (window.HTMLIFrameElement) patchProp(HTMLIFrameElement.prototype, 'src');
  if (window.HTMLMediaElement) patchProp(HTMLMediaElement.prototype, 'src');
  if (window.HTMLSourceElement) patchProp(HTMLSourceElement.prototype, 'src');

  if (window.Element && Element.prototype.setAttribute) {
    var origSetAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      try {
        var lower = String(name || '').toLowerCase();
        if (lower === 'integrity' || lower === 'nonce' || lower === 'crossorigin') return;
        if (lower === 'target' && (this.tagName === 'A' || this.tagName === 'FORM')) {
          return origSetAttr.call(this, name, '_self');
        }
        if ((lower === 'src' || lower === 'href' || lower === 'action' || lower === 'poster') && value) {
          var p = toProxy(value);
          if (p) return origSetAttr.call(this, name, p);
        }
      } catch (e) {}
      return origSetAttr.apply(this, arguments);
    };
  }

  // 6. 懒加载图片补全 + 动态节点观察
  function fixEl(el) {
    if (!el || !el.getAttribute) return;
    if (el.tagName === 'IMG') {
      var curSrc = el.getAttribute('src') || '';
      var lazy = el.getAttribute('data-src') || el.getAttribute('data-original') || el.getAttribute('data-lazy-src') || el.getAttribute('data-actualsrc');
      if (lazy && (!curSrc || curSrc.indexOf('data:image') === 0 || curSrc.indexOf('blank') >= 0)) {
        var pl = toProxy(lazy);
        if (pl) el.setAttribute('src', pl);
        else if (isAlreadyProxied(lazy)) el.setAttribute('src', lazy);
      }
    }
    var attr = el.tagName === 'LINK' ? 'href' : 'src';
    var v = el.getAttribute(attr);
    if (v && !el.dataset.eoProxied) {
      var p = toProxy(v);
      if (p) { el.dataset.eoProxied = '1'; el.setAttribute(attr, p); }
    }
  }
  try {
    var mo = new MutationObserver(function (muts) {
      muts.forEach(function (mu) {
        mu.addedNodes.forEach(function (n) {
          if (n.nodeType !== 1) return;
          if (/^(IMG|SCRIPT|LINK|IFRAME|VIDEO|AUDIO|SOURCE)$/.test(n.tagName)) fixEl(n);
          if (n.querySelectorAll) n.querySelectorAll('img,script[src],link[href],iframe[src],source[src]').forEach(fixEl);
        });
      });
    });
    mo.observe(document.documentElement || document, { childList: true, subtree: true });
  } catch (e) {}

  // 7. 站内点击与表单提交：通知父浏览器同步地址栏和历史，不跳出浏览器
  function navigateToReal(realUrl) {
    if (!realUrl) return;
    try { window.parent.postMessage({ type: 'one-ai-browser-nav', url: realUrl }, '*'); } catch (e) {}
    var p = toProxy(realUrl);
    if (p) location.href = p;
  }

  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (!href || href.charAt(0) === '#' || /^(javascript:|mailto:|tel:|data:|blob:)/i.test(href)) return;
    var real = isAlreadyProxied(href) ? extractOriginalUrl(href) : resolveAbs(href);
    if (real) {
      e.preventDefault();
      // 下载类链接不往 iframe 里跳（会变空白页）：通知父浏览器走真下载
      var isDownload = a.hasAttribute('download') || /\\.(zip|rar|7z|tar|gz|pdf|docx?|xlsx?|pptx?|mp3|mp4|mkv|avi|mov|apk|exe|dmg|iso|epub)(\\?|#|$)/i.test(real);
      if (isDownload) {
        try { window.parent.postMessage({ type: 'one-ai-browser-download', url: real, filename: a.getAttribute('download') || '' }, '*'); } catch (err) {}
        return;
      }
      navigateToReal(real);
    }
  }, true);

  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (!f || !f.getAttribute) return;
    var actionAttr = f.getAttribute('action') || currentVirtualUrl;
    var realAction = isAlreadyProxied(actionAttr) ? (extractOriginalUrl(actionAttr) || currentVirtualUrl) : (resolveAbs(actionAttr) || currentVirtualUrl);
    var method = (f.getAttribute('method') || 'get').toLowerCase();
    if (method === 'get') {
      e.preventDefault();
      try {
        var fd = new FormData(f);
        var abs = new URL(realAction);
        fd.forEach(function (v, k) { abs.searchParams.set(k, String(v)); });
        navigateToReal(abs.toString());
      } catch (err) {
        navigateToReal(realAction);
      }
    } else {
      var p = toProxy(realAction);
      if (p) f.setAttribute('action', p);
    }
  }, true);

  var origOpen = window.open;
  window.open = function (u) {
    var real = u ? (isAlreadyProxied(String(u)) ? extractOriginalUrl(String(u)) : resolveAbs(String(u))) : null;
    if (real) {
      navigateToReal(real);
      return window;
    }
    return origOpen ? origOpen.apply(window, arguments) : null;
  };

  // 8. 实时向父浏览器汇报真实标题与 URL（标签页标题实时同步）
  function reportMeta() {
    try {
      window.parent.postMessage({
        type: 'one-ai-browser-meta',
        url: currentVirtualUrl,
        title: document.title || ''
      }, '*');
    } catch (e) {}
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      document.querySelectorAll('img[data-src],img[data-original],img[data-lazy-src],img[data-actualsrc]').forEach(fixEl);
      reportMeta();
      var titleEl = document.querySelector('title');
      if (titleEl) {
        try { new MutationObserver(reportMeta).observe(titleEl, { childList: true, characterData: true, subtree: true }); } catch (e) {}
      }
    });
  } else {
    reportMeta();
  }
  window.addEventListener('load', reportMeta);
  window.addEventListener('load', function () {
    setTimeout(function () {
      try { window.parent.postMessage({ type: 'one-ai-browser-ready', url: currentVirtualUrl, title: document.title || '' }, '*'); } catch (e) {}
    }, 600);
  });

  // 9. Service Worker / Web Worker 垫片（强 SPA 在沙箱不透明源里注册 SW 会抛错白屏；垫片只防崩，不提供离线缓存）
  try {
    // 沙箱不透明源里连读 navigator.serviceWorker 都会抛 SecurityError，
    // 故直接 defineProperty 覆盖，不先读原值。
    var eoSwStub = {
      register: function () {
        return Promise.resolve({
          scope: location.origin + '/',
          active: null,
          installing: null,
          waiting: null,
          unregister: function () { return Promise.resolve(true); },
          update: function () { return Promise.resolve(); },
          addEventListener: function () {},
          removeEventListener: function () {}
        });
      },
      getRegistration: function () { return Promise.resolve(undefined); },
      getRegistrations: function () { return Promise.resolve([]); },
      addEventListener: function () {},
      removeEventListener: function () {},
      ready: Promise.resolve({ scope: location.origin + '/', active: null })
    };
    try { Object.defineProperty(navigator, 'serviceWorker', { value: eoSwStub, configurable: true }); } catch (e) {}
  } catch (e) {}
  try {
    if (window.Worker) {
      var OrigWorker = window.Worker;
      window.Worker = function (url, options) {
        try {
          var s = String(url || '');
          if (s.indexOf('blob:') === 0) return new OrigWorker(url, options);
          var p = toProxy(s);
          return new OrigWorker(p || url, options);
        } catch (e) {
          // 构造失败返回空壳：页面不崩，只是这个 Worker 的功能不可用
          return {
            postMessage: function () {},
            terminate: function () {},
            addEventListener: function () {},
            removeEventListener: function () {},
            onmessage: null,
            onerror: null
          };
        }
      };
      window.Worker.prototype = OrigWorker.prototype;
    }
  } catch (e) {}

  // 10. WebSocket 诚实提示：实时连接不经代理（直连多半失败），首次尝试时如实告诉父层，
  // 父层提示用户「实时功能在小浏览器里用不了」；不拦连接本身，不假装可用。
  try {
    if (window.WebSocket) {
      var OrigWebSocket = window.WebSocket;
      var eoWsReported = {};
      window.WebSocket = function (url, protocols) {
        try {
          var wsHost = '';
          try { wsHost = new URL(String(url || '')).hostname; } catch (e2) {}
          if (wsHost && !eoWsReported[wsHost]) {
            eoWsReported[wsHost] = 1;
            try { window.parent.postMessage({ type: 'one-ai-browser-ws', host: wsHost }, '*'); } catch (e3) {}
          }
        } catch (e) {}
        return protocols !== undefined ? new OrigWebSocket(url, protocols) : new OrigWebSocket(url);
      };
      window.WebSocket.prototype = OrigWebSocket.prototype;
      window.WebSocket.CONNECTING = OrigWebSocket.CONNECTING;
      window.WebSocket.OPEN = OrigWebSocket.OPEN;
      window.WebSocket.CLOSING = OrigWebSocket.CLOSING;
      window.WebSocket.CLOSED = OrigWebSocket.CLOSED;
    }
  } catch (e) {}

  // 11. 滚动位置上报（节流 500ms）：父层按标签记忆，切回标签时恢复位置
  var eoScrollReportTimer = 0;
  window.addEventListener('scroll', function () {
    if (eoScrollReportTimer) return;
    eoScrollReportTimer = setTimeout(function () {
      eoScrollReportTimer = 0;
      try {
        window.parent.postMessage({
          type: 'one-ai-browser-meta',
          url: currentVirtualUrl,
          title: document.title || '',
          scrollY: Math.round(window.scrollY || 0)
        }, '*');
      } catch (e) {}
    }, 500);
  }, { passive: true });

  // 12. 父浏览器 / AI 操控命令通道：滚动、页内查找、页面快照、点链接、填表单、提交、取正文、夜间模式。
  // 每条命令都回执（one-ai-browser-cmd-result 带 requestId），父层没收到回执只许说「正在」，不许假报完成。
  var eoFindMarks = [];
  var eoFindIdx = -1;
  var eoSnapLinks = [];
  var eoSnapButtons = [];
  var eoSnapInputs = [];
  var eoSnapForms = [];

  function eoReply(requestId, ok, note, data) {
    try {
      window.parent.postMessage({ type: 'one-ai-browser-cmd-result', requestId: requestId, ok: !!ok, note: note || '', data: data || null }, '*');
    } catch (e) {}
  }
  function eoVisible(el) {
    if (!el) return false;
    var r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    var s = window.getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden';
  }
  function eoText(el) {
    return String((el && (el.innerText || el.textContent)) || '').replace(/\\s+/g, ' ').trim();
  }
  function eoClearFind() {
    eoFindMarks.forEach(function (m) {
      var parent = m.parentNode;
      if (parent) { parent.replaceChild(document.createTextNode(m.textContent), m); parent.normalize(); }
    });
    eoFindMarks = [];
    eoFindIdx = -1;
  }
  function eoGotoFind(i) {
    if (!eoFindMarks.length) return;
    eoFindIdx = ((i % eoFindMarks.length) + eoFindMarks.length) % eoFindMarks.length;
    eoFindMarks.forEach(function (m, j) { m.style.background = j === eoFindIdx ? '#f59e0b' : '#fde68a'; });
    try { eoFindMarks[eoFindIdx].scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
  }
  function eoDoFind(text) {
    eoClearFind();
    var q = String(text || '').trim();
    if (!q || !document.body) return 0;
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var p = node.parentNode;
        if (!p) return NodeFilter.FILTER_REJECT;
        var tag = p.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'NOSCRIPT') return NodeFilter.FILTER_REJECT;
        return node.nodeValue && node.nodeValue.toLowerCase().indexOf(q.toLowerCase()) >= 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });
    var nodes = [];
    var n;
    while ((n = walker.nextNode()) && nodes.length < 300) nodes.push(n);
    nodes.forEach(function (node) {
      var frag = document.createDocumentFragment();
      var rest = node.nodeValue;
      var lower = rest.toLowerCase();
      var ql = q.toLowerCase();
      var idx = lower.indexOf(ql);
      while (idx >= 0) {
        if (idx > 0) frag.appendChild(document.createTextNode(rest.slice(0, idx)));
        var mark = document.createElement('mark');
        mark.setAttribute('data-eo-find', '1');
        mark.style.background = '#fde68a';
        mark.style.color = '#111827';
        mark.style.padding = '0 1px';
        mark.textContent = rest.slice(idx, idx + q.length);
        frag.appendChild(mark);
        eoFindMarks.push(mark);
        rest = rest.slice(idx + q.length);
        lower = rest.toLowerCase();
        idx = lower.indexOf(ql);
      }
      if (rest) frag.appendChild(document.createTextNode(rest));
      node.parentNode.replaceChild(frag, node);
    });
    if (eoFindMarks.length > 0) { eoFindIdx = 0; eoGotoFind(0); }
    return eoFindMarks.length;
  }
  function eoSnapshot() {
    eoSnapLinks = []; eoSnapButtons = []; eoSnapInputs = []; eoSnapForms = [];
    var headings = [];
    document.querySelectorAll('h1,h2,h3').forEach(function (h) {
      var t = eoText(h);
      if (t && headings.length < 20) headings.push(t.slice(0, 120));
    });
    var links = [];
    var linkTotal = 0;
    document.querySelectorAll('a[href]').forEach(function (a) {
      if (!eoVisible(a)) return;
      var href = a.getAttribute('href') || '';
      var real = isAlreadyProxied(href) ? extractOriginalUrl(href) : resolveAbs(href);
      var t = eoText(a);
      if (!real || !t) return;
      linkTotal += 1;
      if (links.length >= 40) return;
      eoSnapLinks.push(a);
      links.push({ i: eoSnapLinks.length - 1, text: t.slice(0, 80), href: real });
    });
    var buttons = [];
    var buttonTotal = 0;
    document.querySelectorAll('button,[role="button"],input[type="submit"],input[type="button"]').forEach(function (b) {
      if (!eoVisible(b)) return;
      var t = eoText(b) || b.value || b.getAttribute('aria-label') || '';
      if (!t) return;
      buttonTotal += 1;
      if (buttons.length >= 20) return;
      eoSnapButtons.push(b);
      buttons.push({ i: eoSnapButtons.length - 1, text: String(t).slice(0, 60) });
    });
    var inputs = [];
    var inputTotal = 0;
    document.querySelectorAll('input,textarea,select').forEach(function (el) {
      if (!eoVisible(el)) return;
      var type = (el.getAttribute('type') || el.tagName.toLowerCase()).toLowerCase();
      if (type === 'hidden' || type === 'submit' || type === 'button') return;
      inputTotal += 1;
      if (inputs.length >= 20) return;
      var label = '';
      if (el.id) { var lab = document.querySelector('label[for="' + el.id + '"]'); if (lab) label = eoText(lab); }
      if (!label) label = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('name') || '';
      eoSnapInputs.push(el);
      inputs.push({ i: eoSnapInputs.length - 1, type: type, label: String(label).slice(0, 60), name: el.getAttribute('name') || '' });
    });
    var forms = [];
    document.querySelectorAll('form').forEach(function (f, fi) {
      eoSnapForms.push(f);
      var fields = f.querySelectorAll('input,textarea,select');
      var values = {};
      var vCount = 0;
      fields.forEach(function (el) {
        if (vCount >= 8) return;
        var ft = (el.getAttribute('type') || el.tagName.toLowerCase()).toLowerCase();
        if (ft === 'password' || ft === 'hidden') return;
        var key = el.getAttribute('name') || el.id || '';
        var val = '';
        try { val = String(el.value == null ? '' : el.value).slice(0, 60); } catch (e) {}
        if (key && val) { values[key] = val; vCount += 1; }
      });
      forms.push({ i: fi, fieldCount: fields.length, values: values });
    });
    return {
      title: document.title || '', url: currentVirtualUrl, headings: headings, links: links, buttons: buttons, inputs: inputs,
      formCount: eoSnapForms.length, forms: forms, media: eoMediaList(10),
      truncated: { links: linkTotal > links.length, buttons: buttonTotal > buttons.length, inputs: inputTotal > inputs.length },
      scrollY: Math.round(window.scrollY || 0),
      pageHeight: document.body ? document.body.scrollHeight : 0,
      lang: (document.documentElement && document.documentElement.lang) || ''
    };
  }
  function eoMediaSrc(el) {
    var s = el.currentSrc || el.getAttribute('src') || '';
    if (!s) { var srcEl = el.querySelector ? el.querySelector('source[src]') : null; if (srcEl) s = srcEl.getAttribute('src') || ''; }
    if (!s) return '';
    return isAlreadyProxied(s) ? (extractOriginalUrl(s) || s) : (resolveAbs(s) || s);
  }
  function eoMediaList(cap) {
    var videos = [], audios = [], images = [];
    document.querySelectorAll('video').forEach(function (v) {
      if (videos.length >= cap) return;
      var src = eoMediaSrc(v);
      if (!src && !v.poster) return;
      videos.push({ src: src, poster: v.poster ? (isAlreadyProxied(v.poster) ? (extractOriginalUrl(v.poster) || v.poster) : (resolveAbs(v.poster) || v.poster)) : '', duration: isFinite(v.duration) ? Math.round(v.duration) : 0, w: v.videoWidth || 0, h: v.videoHeight || 0 });
    });
    document.querySelectorAll('audio').forEach(function (a) {
      if (audios.length >= cap) return;
      var src = eoMediaSrc(a);
      if (!src) return;
      audios.push({ src: src, duration: isFinite(a.duration) ? Math.round(a.duration) : 0 });
    });
    document.querySelectorAll('img').forEach(function (im) {
      if (images.length >= cap) return;
      var src = im.currentSrc || im.getAttribute('src') || '';
      if (!src || src.indexOf('data:') === 0) return;
      images.push({ src: isAlreadyProxied(src) ? (extractOriginalUrl(src) || src) : (resolveAbs(src) || src), alt: String(im.getAttribute('alt') || '').slice(0, 60), w: im.naturalWidth || 0, h: im.naturalHeight || 0 });
    });
    return { videos: videos, audios: audios, images: images };
  }
  function eoFindClickable(want) {
    var all = Array.prototype.slice.call(document.querySelectorAll('a[href],button,[role="button"],input[type="submit"],input[type="button"]'));
    return all.filter(function (x) { return eoVisible(x) && eoText(x).indexOf(want) >= 0; })[0] || null;
  }
  function eoVisibleButtonLabels() {
    var out = [];
    document.querySelectorAll('button,[role="button"],input[type="submit"],input[type="button"]').forEach(function (b) {
      if (out.length >= 12 || !eoVisible(b)) return;
      var t = eoText(b) || b.value || b.getAttribute('aria-label') || '';
      if (t) out.push(String(t).slice(0, 40));
    });
    return out;
  }
  function eoDoClick(requestId, el) {
    var clickLabel = eoText(el).slice(0, 40);
    try { el.scrollIntoView({ block: 'center' }); } catch (e) {}
    setTimeout(function () {
      try {
        el.click();
        eoReply(requestId, true, '已点击「' + clickLabel + '」', { text: clickLabel });
      } catch (err) {
        eoReply(requestId, false, '点击没成功：' + String((err && err.message) || err).slice(0, 80), null);
      }
    }, 120);
  }
  function eoSetValue(el, value) {
    try {
      var proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
      var desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(el, value); else el.value = value;
    } catch (e) { el.value = value; }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || d.type !== 'one-ai-browser-cmd') return;
    var requestId = String(d.requestId || '');
    var action = String(d.action || '');
    try {
      if (action === 'scroll') {
        var dy = Number(d.dy) || 0;
        var behavior = d.instant ? 'auto' : 'smooth';
        if (d.to === 'top') window.scrollTo({ top: 0, behavior: behavior });
        else if (d.to === 'bottom') window.scrollTo({ top: document.body ? document.body.scrollHeight : 0, behavior: behavior });
        else if (d.to === 'y') window.scrollTo({ top: Math.max(0, Number(d.y) || 0), behavior: behavior });
        else window.scrollBy({ top: dy, behavior: behavior });
        eoReply(requestId, true, '已滚动页面', { scrollY: Math.round(window.scrollY || 0) });
      } else if (action === 'scrollTo') {
        var stEl = null;
        if (d.selector) { try { stEl = document.querySelector(String(d.selector)); } catch (e) {} }
        if (!stEl && d.text) {
          var stWant = String(d.text).trim();
          var stAll = Array.prototype.slice.call(document.querySelectorAll('h1,h2,h3,h4,p,li,a,button,span,div'));
          stEl = stAll.filter(function (x) { return eoText(x).indexOf(stWant) >= 0 && eoText(x).length <= stWant.length + 80; })[0] || null;
        }
        if (!stEl) { eoReply(requestId, false, '页面里没找到要滚到的位置', null); return; }
        try { stEl.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
        eoReply(requestId, true, '已滚到目标位置', { scrollY: Math.round(window.scrollY || 0) });
      } else if (action === 'find') {
        var count = eoDoFind(d.text);
        eoReply(requestId, count > 0, count > 0 ? '找到 ' + count + ' 处' : '页面里没找到这个词', { count: count });
      } else if (action === 'findNext') {
        eoGotoFind(eoFindIdx + 1);
        eoReply(requestId, eoFindMarks.length > 0, eoFindMarks.length ? '第 ' + (eoFindIdx + 1) + ' / ' + eoFindMarks.length + ' 处' : '还没查找', { count: eoFindMarks.length, index: eoFindIdx });
      } else if (action === 'findPrev') {
        eoGotoFind(eoFindIdx - 1);
        eoReply(requestId, eoFindMarks.length > 0, eoFindMarks.length ? '第 ' + (eoFindIdx + 1) + ' / ' + eoFindMarks.length + ' 处' : '还没查找', { count: eoFindMarks.length, index: eoFindIdx });
      } else if (action === 'clearFind') {
        eoClearFind();
        eoReply(requestId, true, '已清除查找高亮', null);
      } else if (action === 'snapshot') {
        eoReply(requestId, true, '已读取页面结构', eoSnapshot());
      } else if (action === 'click') {
        var el = null;
        if (d.kind === 'button') el = eoSnapButtons[Number(d.index)];
        else if (d.kind === 'link') el = eoSnapLinks[Number(d.index)];
        if (el && !eoVisible(el)) el = null;
        if (!el && d.text) {
          var want = String(d.text).trim();
          el = eoFindClickable(want);
          if (!el) {
            // 自动等待：异步渲染的元素可能还没出现，最多等 3 秒（每 300ms 重试）
            var waited = 0;
            var waitTimer = setInterval(function () {
              waited += 300;
              var found = eoFindClickable(want);
              if (found) {
                clearInterval(waitTimer);
                eoDoClick(requestId, found);
              } else if (waited >= 3000) {
                clearInterval(waitTimer);
                eoReply(requestId, false, '等了 3 秒还没找到要点的元素，先让我读一下页面结构', { visibleButtons: eoVisibleButtonLabels() });
              }
            }, 300);
            return;
          }
        }
        if (!el) { eoReply(requestId, false, '没找到要点的元素，先让我读一下页面结构', { visibleButtons: eoVisibleButtonLabels() }); return; }
        eoDoClick(requestId, el);
      } else if (action === 'fill') {
        var input = null;
        if (d.index !== undefined && d.index !== null && d.index !== '') input = eoSnapInputs[Number(d.index)];
        if (!input && (d.label || d.name)) {
          var wantL = String(d.label || d.name || '').trim();
          var inputsAll = Array.prototype.slice.call(document.querySelectorAll('input,textarea,select'));
          input = inputsAll.filter(function (x) {
            var lab = '';
            if (x.id) { var l2 = document.querySelector('label[for="' + x.id + '"]'); if (l2) lab = eoText(l2); }
            var hay = (lab + ' ' + (x.getAttribute('aria-label') || '') + ' ' + (x.getAttribute('placeholder') || '') + ' ' + (x.getAttribute('name') || ''));
            return hay.indexOf(wantL) >= 0;
          })[0] || null;
        }
        if (!input) { eoReply(requestId, false, '没找到要填的输入框，先让我读一下页面结构', null); return; }
        var fillValue = String(d.value == null ? '' : d.value);
        try { input.focus(); } catch (e) {}
        eoSetValue(input, fillValue);
        // 回读验证：写完读回页面真正接受的值，一致才算填好（治谎报）；密码框只比长度
        var inputType = (input.getAttribute('type') || input.tagName.toLowerCase()).toLowerCase();
        if (inputType === 'password') {
          var pwLen = String(input.value || '').length;
          if (pwLen === fillValue.length) eoReply(requestId, true, '已填好输入框（密码已回读核对长度）', { length: pwLen });
          else eoReply(requestId, false, '填了但页面没接受，可能要先点一下输入框', { length: pwLen });
        } else if (input.tagName === 'SELECT') {
          var selText = input.selectedOptions && input.selectedOptions[0] ? eoText(input.selectedOptions[0]) : '';
          var selVal = String(input.value || '');
          if (selVal === fillValue || selText === fillValue) eoReply(requestId, true, '已填好输入框', { value: selText.slice(0, 40), readback: selVal.slice(0, 40) });
          else eoReply(requestId, false, '填了但页面没接受，可能要先点一下输入框', { readback: selText.slice(0, 40) });
        } else {
          var readback = String(input.value == null ? '' : input.value);
          if (readback === fillValue) eoReply(requestId, true, '已填好输入框', { value: fillValue.slice(0, 40), readback: readback.slice(0, 40) });
          else eoReply(requestId, false, '填了但页面没接受，可能要先点一下输入框', { readback: readback.slice(0, 40) });
        }
      } else if (action === 'pressKey') {
        var key = String(d.key || '');
        var allowedKeys = { Enter: 1, Tab: 1, Escape: 1, ArrowDown: 1, ArrowUp: 1, Backspace: 1 };
        if (!allowedKeys[key]) { eoReply(requestId, false, '这个按键不在可模拟范围', null); return; }
        var target = document.activeElement || document.body;
        ['keydown', 'keypress', 'keyup'].forEach(function (evType) {
          try { target.dispatchEvent(new KeyboardEvent(evType, { key: key, bubbles: true, cancelable: true })); } catch (e) {}
        });
        var submitted = false;
        if (key === 'Enter' && target && target.form) {
          try { if (target.form.requestSubmit) { target.form.requestSubmit(); submitted = true; } } catch (e) {}
        }
        eoReply(requestId, true, submitted ? '已按回车并提交表单' : '已按 ' + key, { key: key, submitted: submitted });
      } else if (action === 'waitFor') {
        var wfText = d.text ? String(d.text).trim() : '';
        var wfSelector = d.selector ? String(d.selector) : '';
        var wfTimeout = Math.min(15000, Math.max(500, Number(d.timeoutMs) || 8000));
        if (!wfText && !wfSelector) { eoReply(requestId, false, '没说要等什么出现', null); return; }
        var wfCheck = function () {
          if (wfSelector) {
            try { var hit = document.querySelector(wfSelector); if (hit) return eoText(hit).slice(0, 80) || wfSelector; } catch (e) {}
          }
          if (wfText) {
            var bodyText = String((document.body && document.body.innerText) || '');
            var idx = bodyText.indexOf(wfText);
            if (idx >= 0) return bodyText.slice(Math.max(0, idx - 20), idx + wfText.length + 40).replace(/\\s+/g, ' ').trim();
          }
          return null;
        };
        var wfHit0 = wfCheck();
        if (wfHit0) { eoReply(requestId, true, '已经出现了', { matched: wfHit0 }); return; }
        var wfWaited = 0;
        var wfTimer = setInterval(function () {
          wfWaited += 300;
          var hitNow = wfCheck();
          if (hitNow) {
            clearInterval(wfTimer);
            eoReply(requestId, true, '等到了', { matched: hitNow });
          } else if (wfWaited >= wfTimeout) {
            clearInterval(wfTimer);
            eoReply(requestId, false, '等了 ' + Math.round(wfTimeout / 1000) + ' 秒还没出现', null);
          }
        }, 300);
      } else if (action === 'selectOption') {
        var sel = null;
        if (d.index !== undefined && d.index !== null && d.index !== '') sel = eoSnapInputs[Number(d.index)];
        if (!sel || sel.tagName !== 'SELECT') { eoReply(requestId, false, '没找到要选的下拉框，先让我读一下页面结构', null); return; }
        var optWant = String(d.optionText || d.value || '').trim();
        if (!optWant) { eoReply(requestId, false, '没说要选哪个选项', null); return; }
        var opt = null;
        Array.prototype.forEach.call(sel.options, function (o) {
          if (opt) return;
          if (eoText(o) === optWant || o.value === optWant) opt = o;
        });
        if (!opt) Array.prototype.forEach.call(sel.options, function (o) { if (!opt && eoText(o).indexOf(optWant) >= 0) opt = o; });
        if (!opt) { eoReply(requestId, false, '下拉框里没有这个选项', { options: Array.prototype.map.call(sel.options, function (o) { return eoText(o).slice(0, 40); }).slice(0, 20) }); return; }
        eoSetValue(sel, opt.value);
        var selNow = sel.selectedOptions && sel.selectedOptions[0] ? eoText(sel.selectedOptions[0]) : '';
        if (sel.value === opt.value) eoReply(requestId, true, '已选「' + selNow.slice(0, 40) + '」', { value: sel.value, text: selNow.slice(0, 40) });
        else eoReply(requestId, false, '选了但页面没接受', { readback: selNow.slice(0, 40) });
      } else if (action === 'toggleCheck') {
        var chk = null;
        if (d.index !== undefined && d.index !== null && d.index !== '') chk = eoSnapInputs[Number(d.index)];
        if (!chk && (d.label || d.name || d.text)) {
          var chkWant = String(d.label || d.name || d.text || '').trim();
          var chkAll = Array.prototype.slice.call(document.querySelectorAll('input[type="checkbox"],input[type="radio"]'));
          chk = chkAll.filter(function (x) {
            var lab = '';
            if (x.id) { var l3 = document.querySelector('label[for="' + x.id + '"]'); if (l3) lab = eoText(l3); }
            var wrap = x.closest ? x.closest('label') : null;
            var hay = lab + ' ' + (wrap ? eoText(wrap) : '') + ' ' + (x.getAttribute('name') || '') + ' ' + (x.getAttribute('value') || '');
            return hay.indexOf(chkWant) >= 0;
          })[0] || null;
        }
        if (!chk || (chk.type !== 'checkbox' && chk.type !== 'radio')) { eoReply(requestId, false, '没找到要勾选的选项，先让我读一下页面结构', null); return; }
        chk.click();
        eoReply(requestId, true, chk.checked ? '已勾选' : '已取消勾选', { checked: !!chk.checked });
      } else if (action === 'hover') {
        var hov = null;
        if (d.kind === 'button') hov = eoSnapButtons[Number(d.index)];
        else if (d.kind === 'link') hov = eoSnapLinks[Number(d.index)];
        if (!hov && d.text) hov = eoFindClickable(String(d.text).trim());
        if (!hov) { eoReply(requestId, false, '没找到要悬停的元素，先让我读一下页面结构', null); return; }
        try { hov.scrollIntoView({ block: 'center' }); } catch (e) {}
        ['mouseover', 'mouseenter', 'mousemove'].forEach(function (evType) {
          try { hov.dispatchEvent(new MouseEvent(evType, { bubbles: true, cancelable: true })); } catch (e) {}
        });
        setTimeout(function () { eoReply(requestId, true, '已悬停', { text: eoText(hov).slice(0, 40) }); }, 600);
      } else if (action === 'getMedia') {
        var media = eoMediaList(20);
        var mediaCount = media.videos.length + media.audios.length + media.images.length;
        eoReply(requestId, true, mediaCount > 0 ? '页面里有 ' + media.videos.length + ' 个视频、' + media.audios.length + ' 个音频、' + media.images.length + ' 张图' : '页面里没找到视频音频图片', media);
      } else if (action === 'savePage') {
        var pageText = String((document.body && document.body.innerText) || '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 12000);
        var pageHtml = '';
        try { pageHtml = String(document.documentElement.outerHTML || '').slice(0, 200000); } catch (e) {}
        eoReply(requestId, pageText.length > 0, pageText.length > 0 ? '已读取整页内容' : '页面正文为空', { title: document.title || '', url: currentVirtualUrl, text: pageText, html: pageHtml });
      } else if (action === 'submit') {
        var form = eoSnapForms[Number(d.index) || 0] || document.querySelector('form');
        if (!form) { eoReply(requestId, false, '这个页面没有可提交的表单', null); return; }
        if (form.requestSubmit) form.requestSubmit(); else form.submit();
        eoReply(requestId, true, '已提交表单', null);
      } else if (action === 'getText') {
        var txt = String((document.body && document.body.innerText) || '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 6000);
        eoReply(requestId, txt.length > 0, txt.length > 0 ? '已读取页面正文' : '页面正文为空', { text: txt, title: document.title || '', url: currentVirtualUrl });
      } else if (action === 'dark') {
        var styleId = 'eo-dark-style';
        var existing = document.getElementById(styleId);
        if (d.on) {
          if (!existing) {
            var st = document.createElement('style');
            st.id = styleId;
            st.textContent = 'html{filter:invert(0.92) hue-rotate(180deg);background:#111}img,video,canvas,svg{filter:invert(1) hue-rotate(180deg)}';
            (document.head || document.documentElement).appendChild(st);
          }
          eoReply(requestId, true, '已开启夜间模式', null);
        } else {
          if (existing) existing.remove();
          eoReply(requestId, true, '已关闭夜间模式', null);
        }
      } else {
        eoReply(requestId, false, '这个浏览器动作我还不会', null);
      }
    } catch (err) {
      eoReply(requestId, false, '操作没成功：' + String((err && err.message) || err).slice(0, 80), null);
    }
  });
})();
</script>`;

export function rewriteProxiedHtml(
  html: string,
  finalUrl: string,
  proxyPath: string,
  token?: string,
  uaMode: BrowserUaMode = 'desktop',
): string {
  const base = new URL(finalUrl);
  let out = html.replace(/<base[^>]*>/gi, '');

  // 移除上游会封杀代理资源和内联垫片的 CSP / X-Frame-Options meta 标签
  out = out.replace(/<meta[^>]+http-equiv=["']?(?:content-security-policy|x-frame-options)["']?[^>]*>/gi, '');

  // 字符集统一 utf-8（正文已按原字符集解码）
  out = out.replace(/<meta[^>]+charset=["']?[a-z0-9._-]+["']?[^>]*>/gi, '<meta charset="utf-8">');
  out = out.replace(/(<meta[^>]+content=["'][^"']*charset=)[a-z0-9._-]+/gi, '$1utf-8');

  // 去掉 SRI / nonce / crossorigin（否则代理后的脚本样式与字体会被浏览器拒绝加载）
  out = out.replace(/\s+integrity=["'][^"']*["']/gi, '');
  out = out.replace(/\s+nonce=["'][^"']*["']/gi, '');
  out = out.replace(/\s+crossorigin(?:=["'][^"']*["'])?/gi, '');

  // 广告/跟踪脚本拦截：整段删掉 src 命中保守清单的 <script> 标签（页面业务脚本不受影响）
  out = out.replace(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>(?:[\s\S]*?<\/script>)?/gi, (m, src) => {
    try {
      const abs = new URL(String(src).trim(), base).toString();
      return isAdTrackerUrl(abs) ? '' : m;
    } catch {
      return m;
    }
  });

  // target="_blank" / "_top" / "_parent" 统一留在当前浏览器视口
  out = out.replace(/\btarget=["']?(?:_blank|_top|_parent)["']?/gi, 'target="_self"');

  // meta refresh 跳转改走代理
  out = out.replace(
    /(<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*?url=)([^"']+)(["'])/gi,
    (_m, pre, val, post) => {
      try {
        const abs = new URL(String(val).trim(), base).toString();
        return /^https?:/i.test(abs) ? `${pre}${proxiedUrl(proxyPath, abs, token, uaMode)}${post}` : _m;
      } catch {
        return _m;
      }
    },
  );

  // <style> 里的 url(...) 与 @import
  out = out.replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, (_m, attrs, css) => {
    return `<style${attrs}>${rewriteCssUrls(String(css), base, proxyPath, token, uaMode)}</style>`;
  });

  // 引号属性改写：href/src/action/poster/data-src/data-original/data-lazy-src/data-actualsrc
  out = out.replace(
    /\b(href|src|action|poster|data-src|data-original|data-lazy-src|data-actualsrc)=["']([^"']+)["']/gi,
    (_m, attr, val) => {
      const v = String(val).trim();
      if (!v || v.startsWith('#') || /^(javascript:|mailto:|tel:|data:|blob:)/i.test(v)) return _m;
      try {
        const abs = new URL(v, base).toString();
        if (!/^https?:/i.test(abs)) return _m;
        return `${attr}="${escapeHtml(proxiedUrl(proxyPath, abs, token, uaMode))}"`;
      } catch {
        return _m;
      }
    },
  );

  // 无引号 href/src 属性改写（部分旧站或精简 HTML 存在无引号属性）
  out = out.replace(/\b(href|src)=([^\s"'=<>`]+)/gi, (_m, attr, val) => {
    const v = String(val).trim();
    if (!v || v.startsWith('#') || /^(javascript:|mailto:|tel:|data:|blob:)/i.test(v)) return _m;
    try {
      const abs = new URL(v, base).toString();
      if (!/^https?:/i.test(abs)) return _m;
      return `${attr}="${escapeHtml(proxiedUrl(proxyPath, abs, token, uaMode))}"`;
    } catch {
      return _m;
    }
  });

  out = out.replace(/\bsrcset=["']([^"']+)["']/gi, (_m, val) => {
    return `srcset="${escapeHtml(rewriteSrcset(String(val), base, proxyPath, token, uaMode))}"`;
  });
  out = out.replace(/\bstyle="([^"]*url\([^"]*)"/gi, (_m, val) => {
    return `style="${escapeHtml(rewriteCssUrls(String(val), base, proxyPath, token, uaMode))}"`;
  });
  out = out.replace(/\bstyle='([^']*url\([^']*)'/gi, (_m, val) => {
    return `style='${escapeHtml(rewriteCssUrls(String(val), base, proxyPath, token, uaMode))}'`;
  });

  // 图片懒加载：无 loading 属性的 <img> 补 loading="lazy"（前 2 张多为首屏大图，不补）
  let imgSeen = 0;
  out = out.replace(/<img\b[^>]*>/gi, (tag) => {
    imgSeen += 1;
    if (imgSeen <= 2 || /\bloading\s*=/i.test(tag)) return tag;
    return tag.replace(/^<img\b/i, '<img loading="lazy"');
  });

  // preconnect 注入：统计改写后 HTML 里代理内层高频 host（前 4 个），提前建连
  // （子资源经本站代理同源拉取时收益有限，主要帮直连类请求；单条可回滚）
  const preconnectHosts: string[] = [];
  try {
    const freq = new Map<string, number>();
    const urlParamRe = /[?&]url=([^&"'\s]+)/g;
    let m: RegExpExecArray | null;
    while ((m = urlParamRe.exec(out)) !== null) {
      try {
        const inner = decodeURIComponent(m[1]);
        const host = new URL(inner).host;
        if (host && host !== base.host) freq.set(host, (freq.get(host) || 0) + 1);
      } catch {}
    }
    const sorted = Array.from(freq.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4);
    for (const [host] of sorted) preconnectHosts.push(host);
  } catch {}
  const preconnectTags = preconnectHosts
    .map((h) => `<link rel="preconnect" href="https://${escapeHtml(h)}" crossorigin><link rel="dns-prefetch" href="https://${escapeHtml(h)}">`)
    .join('');

  // 关键：把运行时拦截脚本注入到 <head> 最前面，保证在网站任何脚本运行前完成垫片与钩子安装！
  const script = INTERCEPTOR_SCRIPT(proxyPath, token, finalUrl, uaMode) + preconnectTags;
  if (/<head(?:\s[^>]*)?>/i.test(out)) {
    out = out.replace(/<head(?:\s[^>]*)?>/i, (m) => `${m}\n${script}`);
  } else if (/<html(?:\s[^>]*)?>/i.test(out)) {
    out = out.replace(/<html(?:\s[^>]*)?>/i, (m) => `${m}\n<head>${script}</head>`);
  } else {
    out = `${script}\n${out}`;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 代理主处理（GET/POST 共用，带三级智能容错）
// ---------------------------------------------------------------------------

export interface BrowserProxyDeps {
  resolveUser: (req: express.Request) => { sessionKey: string } | undefined;
  proxyPath: string;
}

const proxyPageCache = new Map<
  string,
  {
    body: Buffer | string;
    contentType: string;
    expiresAt: number;
    rawHtml?: string;
    rawCss?: string;
    finalUrl?: string;
    uaMode?: BrowserUaMode;
  }
>();
const PROXY_CACHE_TTL_MS = 90 * 1000;
// 缓存分层（学主流浏览器）：正文页短缓存保新鲜，静态资源长缓存保速度，immutable 资源最长
const PROXY_CACHE_TTL_ASSET_MS = 10 * 60 * 1000;
const PROXY_CACHE_TTL_IMMUTABLE_MS = 60 * 60 * 1000;
const PROXY_CACHE_MAX = 240;
const PROXY_MAX_HTML_BYTES = 8 * 1024 * 1024;
const PROXY_MAX_ASSET_BYTES = 14 * 1024 * 1024;
// 条数 + 总字节双限（小机内存保护）：240 条或 64MB 先到为准
const PROXY_CACHE_MAX_BYTES = 64 * 1024 * 1024;
let proxyCacheBytes = 0;

function cacheEntryBytes(body: Buffer | string): number {
  return typeof body === 'string' ? Buffer.byteLength(body, 'utf8') : body.length;
}

function cacheGet(key: string) {
  const hit = proxyPageCache.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    proxyCacheBytes -= cacheEntryBytes(hit.body);
    proxyPageCache.delete(key);
    return undefined;
  }
  return hit;
}

/**
 * stale-while-revalidate 读取（小浏览器加速 2026-11-29）：
 * 条目已过期但还在宽限期内时仍返回旧条目（不删除），调用方先发旧的、后台刷新，
 * 重复打开页面时子资源不再逐个等网络。仅用于静态资源，正文页不走 SWR 保新鲜。
 */
const PROXY_SWR_GRACE_MS = 30 * 60 * 1000;
function cacheGetStale(key: string) {
  const hit = proxyPageCache.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt > Date.now()) return hit;
  if (hit.expiresAt + PROXY_SWR_GRACE_MS <= Date.now()) {
    proxyCacheBytes -= cacheEntryBytes(hit.body);
    proxyPageCache.delete(key);
    return undefined;
  }
  return hit;
}

const swrRefreshing = new Set<string>();
/** 后台刷新一个静态资源缓存条目（失败静默保留旧条目；响应带 Set-Cookie 时不缓存） */
function refreshAssetInBackground(cacheKey: string, target: string, uaMode: BrowserUaMode): void {
  if (swrRefreshing.has(cacheKey)) return;
  swrRefreshing.add(cacheKey);
  void (async () => {
    try {
      const parsed = new URL(target);
      const headers = buildBrowserHeaders(parsed, uaMode, true, '', '');
      const { response, finalUrl } = await safePublicFetch(target, {
        timeoutMs: 14_000,
        maxRedirects: 8,
        method: 'GET',
        headers,
      });
      if (response.status !== 200) {
        try { await response.body?.cancel(); } catch {}
        return;
      }
      const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
      if (setCookies.length > 0) {
        try { await response.body?.cancel(); } catch {}
        return;
      }
      const ctype = response.headers.get('content-type') || '';
      if (ctype.includes('text/html') || ctype.includes('application/xhtml')) {
        try { await response.body?.cancel(); } catch {}
        return;
      }
      const buf = await readResponseBufferWithLimit(response, PROXY_MAX_ASSET_BYTES);
      if (ctype.includes('text/css')) {
        const css = decodeHtmlBuffer(buf, ctype);
        // body 存原始 CSS 即可：命中时 handler 会用 rawCss 按当前 token 重新改写
        cacheSet(cacheKey, css, 'text/css; charset=utf-8', { rawCss: css, finalUrl, uaMode }, assetCacheTtl(response.headers.get('cache-control') || ''));
      } else {
        cacheSet(cacheKey, buf, guessContentType(finalUrl, ctype), undefined, assetCacheTtl(response.headers.get('cache-control') || ''));
      }
    } catch {
      // 后台刷新失败：保留旧条目，下次请求再试
    } finally {
      swrRefreshing.delete(cacheKey);
    }
  })();
}

function cacheSet(
  key: string,
  body: Buffer | string,
  contentType: string,
  extra?: { rawHtml?: string; rawCss?: string; finalUrl?: string; uaMode?: BrowserUaMode },
  ttlMs: number = PROXY_CACHE_TTL_MS,
) {
  const existing = proxyPageCache.get(key);
  if (existing) {
    proxyCacheBytes -= cacheEntryBytes(existing.body);
    proxyPageCache.delete(key);
  }
  const bytes = cacheEntryBytes(body);
  while (
    proxyPageCache.size > 0 &&
    (proxyPageCache.size >= PROXY_CACHE_MAX || proxyCacheBytes + bytes > PROXY_CACHE_MAX_BYTES)
  ) {
    const oldest = proxyPageCache.keys().next().value;
    if (oldest === undefined) break;
    const old = proxyPageCache.get(oldest);
    if (old) proxyCacheBytes -= cacheEntryBytes(old.body);
    proxyPageCache.delete(oldest);
  }
  proxyCacheBytes += bytes;
  proxyPageCache.set(key, { body, contentType, expiresAt: Date.now() + ttlMs, ...extra });
}

function assetCacheTtl(upstreamCacheControl: string): number {
  return /immutable/i.test(upstreamCacheControl) ? PROXY_CACHE_TTL_IMMUTABLE_MS : PROXY_CACHE_TTL_ASSET_MS;
}

// ---------------------------------------------------------------------------
// 小浏览器加速（2026-11-29）：gzip 压缩 + 并行竞速助手
// 新闻站 HTML 普遍 250–320KB，旧实现未压缩直发手机；gzip 后约 1/5 体积。
// ---------------------------------------------------------------------------

/** 发送文本响应：客户端支持 gzip 且体积 >1KB 时异步压缩（不阻塞事件循环） */
function sendTextMaybeGzip(
  req: express.Request,
  res: express.Response,
  body: string,
  contentType: string,
): void {
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (!acceptEnc.includes('gzip') || Buffer.byteLength(body, 'utf8') <= 1024) {
    res.setHeader('Content-Type', contentType);
    res.send(body);
    return;
  }
  gzip(Buffer.from(body, 'utf8'), (err, compressed) => {
    if (res.writableEnded) return;
    if (err || !compressed) {
      res.setHeader('Content-Type', contentType);
      res.send(body);
      return;
    }
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', String(compressed.length));
    res.send(compressed);
  });
}

/** 多个 Promise 竞速：第一个产出非 null 结果的胜出；全部 null 时返回 null */
function firstNonNull<T>(promises: Array<Promise<T | null>>): Promise<T | null> {
  return new Promise((resolve) => {
    let pending = promises.length;
    if (pending === 0) {
      resolve(null);
      return;
    }
    let settled = false;
    for (const p of promises) {
      p.then(
        (v) => {
          if (settled) return;
          if (v !== null && v !== undefined) {
            settled = true;
            resolve(v);
            return;
          }
          pending -= 1;
          if (pending === 0) resolve(null);
        },
        () => {
          if (settled) return;
          pending -= 1;
          if (pending === 0) resolve(null);
        },
      );
    }
  });
}

function guessContentType(url: string, upstreamType: string): string {
  if (upstreamType) return upstreamType;
  const lower = url.toLowerCase().split('?')[0];
  if (lower.endsWith('.css')) return 'text/css; charset=utf-8';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.woff2')) return 'font/woff2';
  if (lower.endsWith('.woff')) return 'font/woff';
  if (lower.endsWith('.ttf')) return 'font/ttf';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  return 'application/octet-stream';
}

// 真浏览器层兜底（对接点预埋）：主文档与阅读模式都失败时，若服务端真浏览器可用
// （detectHeadless 为真，需 Chromium 二进制 + 开关 ONE_AGENT_BROWSER_HEADLESS），
// 用真渲染快照出页；当前生产环境不可用，默认走不到，不假装可用。
async function tryHeadlessSnapshotPage(target: string, proxyPath: string, token: string | undefined, uaMode: BrowserUaMode, budgetMs?: number): Promise<string | null> {
  try {
    if (!detectHeadless().available) return null;
    // 受调用方总预算约束：预算不足 5 秒不再启动真渲染（冷启动本身就要数秒）
    const effectiveTimeout = Math.min(20_000, budgetMs ?? 20_000);
    if (effectiveTimeout < 5_000) return null;
    const result = await headlessRenderSnapshot(target, { timeoutMs: effectiveTimeout });
    if (!result.available || !result.snapshot) return null;
    const snap = result.snapshot;
    const linkItems = (snap.links || [])
      .slice(0, 40)
      .map((l) => {
        const href = /^https?:/i.test(l.href || '') ? proxiedUrl(proxyPath, l.href, token, uaMode) : '';
        return href ? `<li><a href="${escapeHtml(href)}">${escapeHtml(String(l.text || l.href).slice(0, 80))}</a></li>` : '';
      })
      .join('');
    const imgItems = (snap.images || [])
      .slice(0, 12)
      .map((im) => {
        const src = /^https?:/i.test(im.src || '') ? proxiedUrl(proxyPath, im.src, token, uaMode) : '';
        return src ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(String(im.alt || '').slice(0, 60))}" loading="lazy" style="max-width:100%;border-radius:8px;margin:6px 0">` : '';
      })
      .join('');
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(snap.title || target)}</title><style>body{font-family:system-ui,-apple-system,sans-serif;margin:0;padding:16px;line-height:1.7;color:#111827;background:#fff}h1{font-size:20px;line-height:1.4}.note{font-size:12px;color:#6b7280;background:#f3f4f6;border-radius:8px;padding:8px 10px;margin:10px 0}ul{padding-left:18px}a{color:#2563eb}</style></head><body><h1>${escapeHtml(snap.title || '页面快照')}</h1><div class="note">原网页直接打开失败，这是服务端真浏览器渲染出的页面快照（正文与链接可看可点，交互功能不可用）。</div><p>${escapeHtml(String(snap.textSummary || '').slice(0, 4000))}</p>${imgItems}${linkItems ? `<h2 style="font-size:16px">页面链接</h2><ul>${linkItems}</ul>` : ''}</body></html>`;
  } catch {
    return null;
  }
}

export function createBrowserProxyHandler(deps: BrowserProxyDeps) {
  return async (req: express.Request, res: express.Response) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Access-Control-Allow-Origin', '*');
    if ((req.method || '').toUpperCase() === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      return res.status(204).send('');
    }
    let user = deps.resolveUser(req);
    const hasProxyToken = typeof req.query.t === 'string' && req.query.t.length > 0;
    if (!user && (req.method || 'GET').toUpperCase() === 'GET' && hasProxyToken) {
      const sessionKey = verifyProxyToken(String(req.query.t));
      if (sessionKey) user = { sessionKey };
    }
    if (!user) {
      res.setHeader('Content-Security-Policy', 'sandbox');
      return res.status(401).type('text/html; charset=utf-8').send(renderProxyLoginRequiredPage());
    }
    // 无痕标签：前端带 priv=<随机id> 时，Cookie 会话隔离到独立罐子（学 Chrome 无痕模式），
    // 子资源 token 里签的也是隔离后的会话键，整页资源自动走同一隔离罐。
    const privId = typeof req.query.priv === 'string' ? req.query.priv.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) : '';
    const effectiveSessionKey = privId && !user.sessionKey.includes('::priv::') ? `${user.sessionKey}::priv::${privId}` : user.sessionKey;
    const proxyToken = signProxyToken(effectiveSessionKey);

    const target = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const parsedTarget = parseSafePublicUrlSync(target);
    if (!parsedTarget) {
      res.setHeader('Content-Security-Policy', 'sandbox');
      return res
        .status(400)
        .type('text/html; charset=utf-8')
        .send(
          renderProxyErrorPage(
            {
              kind: 'generic',
              title: '网址格式不正确',
              message: '请输入以 http:// 或 https:// 开头的有效公开网址，或直接输入关键词搜索全网。',
            },
            target || '（空）',
            deps.proxyPath,
          ),
        );
    }

    // 站点兼容记忆：调用方显式指定 ua 时以显式为准；没指定时用该站上次成功的 UA（少一轮失败重试）
    const explicitUa = req.query.ua === 'mobile' || req.query.ua === 'desktop' ? (req.query.ua as BrowserUaMode) : null;
    const uaMode: BrowserUaMode = explicitUa || preferredUaFor(parsedTarget.hostname, 'desktop');
    const requestedMode = req.query.mode === 'reader' ? 'reader' : 'live';
    const method = (req.method || 'GET').toUpperCase();
    const sessionKey = effectiveSessionKey;
    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : '';

    // 显式要求「极速阅读模式」时直接返回杂志级交互阅读页
    if (method === 'GET' && requestedMode === 'reader') {
      // 加速：主抓取刚缓存过原始 HTML 时直接本地提取，不再走网络（前端慢页自动切阅读模式时最常见）
      const cachedForReader = cacheGet(`${uaMode}|${target}`);
      const readerHtml = await tryBuildInteractiveReaderHtml(
        target,
        deps.proxyPath,
        proxyToken,
        uaMode,
        '当前为纯净阅读视图，屏蔽广告与弹窗干扰',
        20_000,
        cachedForReader?.rawHtml,
      );
      if (readerHtml) {
        recordBrowserOutcome(parsedTarget.hostname, uaMode, 'reader', { ok: true });
        res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups allow-presentation');
        res.setHeader('Cache-Control', 'private, max-age=60');
        res.status(200);
        return sendTextMaybeGzip(req, res, readerHtml, 'text/html; charset=utf-8');
      }
    }

    const cookieHeader = cookieHeaderFor(sessionKey, target);
    const cacheKey = `${uaMode}|${target}`;

    if (method === 'GET' && !cookieHeader && !rangeHeader) {
      // 用 cacheGetStale 取条目（过期不删），再按新鲜度分流：新鲜直接发；过期静态资源走 SWR
      const cachedEntry = cacheGetStale(cacheKey);
      const cachedFresh = cachedEntry && cachedEntry.expiresAt > Date.now() ? cachedEntry : undefined;
      if (cachedFresh) {
        res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups allow-presentation');
        res.setHeader('Cache-Control', 'private, max-age=90');
        if (cachedFresh.rawHtml && cachedFresh.finalUrl) {
          return sendTextMaybeGzip(req, res, rewriteProxiedHtml(cachedFresh.rawHtml, cachedFresh.finalUrl, deps.proxyPath, proxyToken, uaMode), cachedFresh.contentType);
        }
        if (cachedFresh.rawCss && cachedFresh.finalUrl) {
          return sendTextMaybeGzip(req, res, rewriteCssUrls(cachedFresh.rawCss, new URL(cachedFresh.finalUrl), deps.proxyPath, proxyToken, uaMode), cachedFresh.contentType);
        }
        res.setHeader('Content-Type', cachedFresh.contentType);
        return res.send(cachedFresh.body);
      }
      // SWR：静态资源过期但在宽限期内 → 先发旧的，后台刷新（正文页 rawHtml 不走 SWR 保新鲜）
      if (cachedEntry && !cachedEntry.rawHtml) {
        refreshAssetInBackground(cacheKey, target, uaMode);
        res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups allow-presentation');
        res.setHeader('Cache-Control', 'private, max-age=60');
        if (cachedEntry.rawCss && cachedEntry.finalUrl) {
          return sendTextMaybeGzip(req, res, rewriteCssUrls(cachedEntry.rawCss, new URL(cachedEntry.finalUrl), deps.proxyPath, proxyToken, uaMode), cachedEntry.contentType);
        }
        res.setHeader('Content-Type', cachedEntry.contentType);
        return res.send(cachedEntry.body);
      }
    }

    // POST 表单转发：urlencoded / multipart（含文件上传）走路由级 raw 解析原样转发；
    // JSON 接口请求保持 JSON 转发，不再误转成表单编码（否则页面自己的 API 调用全坏）。
    let postBody: string | Blob | undefined;
    let postContentType = '';
    if (method === 'POST') {
      const ct = String(req.headers['content-type'] || '');
      if (Buffer.isBuffer(req.body)) {
        postBody = new Blob([Uint8Array.from(req.body)]);
        postContentType = ct || 'application/octet-stream';
      } else if (req.body && typeof req.body === 'object') {
        if (ct.includes('application/json')) {
          postBody = JSON.stringify(req.body);
          postContentType = 'application/json';
        } else {
          const params = new URLSearchParams();
          for (const [k, v] of Object.entries(req.body as Record<string, unknown>)) {
            if (Array.isArray(v)) v.forEach((item) => params.append(k, String(item)));
            else if (v !== undefined && v !== null) params.append(k, String(v));
          }
          postBody = params.toString();
          postContentType = 'application/x-www-form-urlencoded';
        }
      } else if (typeof req.body === 'string') {
        postBody = req.body;
        postContentType = ct || 'application/x-www-form-urlencoded';
      }
    }

    const isLikelySubresource = /\.(?:js|mjs|css|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|mp4|webm|mp3|json|map)(\?|$)/i.test(
      parsedTarget.pathname,
    );

    let upstreamSetCookies: string[] = [];
    const fetchStartedAt = Date.now();
    // 单请求总时间预算（2026-11-29 小浏览器白屏诊断）：直连→换 UA 重试→阅读模式→真渲染
    // 串行兜底旧实现最坏 45–60 秒才有响应。预算 25 秒封顶：每次抓取超时按剩余预算收紧，
    // 预算不足 4 秒时跳过后续兜底直接出错误页，不再无限转圈。
    const PROXY_TOTAL_BUDGET_MS = 25_000;
    const budgetLeftMs = () => PROXY_TOTAL_BUDGET_MS - (Date.now() - fetchStartedAt);
    const doFetch = async (fetchUrl: string, modeUa: BrowserUaMode, timeoutMs = 14000) => {
      const parsed = new URL(fetchUrl);
      const headers = buildBrowserHeaders(parsed, modeUa, isLikelySubresource, cookieHeader, postContentType, method === 'GET' ? rangeHeader : '');
      return safePublicFetch(fetchUrl, {
        timeoutMs: Math.max(3_000, Math.min(timeoutMs, budgetLeftMs())),
        maxRedirects: 8,
        method,
        body: postBody,
        headers,
        onResponse: (resp, hopUrl) => {
          try {
            const cookies = typeof resp.headers.getSetCookie === 'function' ? resp.headers.getSetCookie() : [];
            if (cookies.length > 0) {
              upstreamSetCookies = upstreamSetCookies.concat(cookies);
              storeResponseCookies(sessionKey, hopUrl, cookies);
            }
          } catch {}
        },
      });
    };

    // 小浏览器加速（2026-11-29）：主文档竞速对冲。
    // 直连抓取与阅读模式构建并行：兼容记忆说该站常被盾 → 立即并行启动；
    // 否则直连 4 秒还没回响应头才启动对冲。哪条先产出可看的页面就用哪条，
    // 不再串行等直连失败→换 UA 失败→才开始阅读模式。带 Cookie 的页面不竞速（阅读提取不带登录态）。
    const isTopDocument = method === 'GET' && !isLikelySubresource && requestedMode === 'live';
    let readerRacePromise: Promise<string | null> | null = null;
    const kickReaderRace = (reason: string): Promise<string | null> | null => {
      if (!isTopDocument || cookieHeader || budgetLeftMs() <= 5_000) return readerRacePromise;
      if (!readerRacePromise) {
        readerRacePromise = tryBuildInteractiveReaderHtml(
          target,
          deps.proxyPath,
          proxyToken,
          uaMode,
          reason,
          budgetLeftMs(),
        ).catch(() => null);
      }
      return readerRacePromise;
    };
    let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
    const clearHedge = () => {
      if (hedgeTimer) {
        clearTimeout(hedgeTimer);
        hedgeTimer = null;
      }
    };
    if (isTopDocument && !cookieHeader) {
      if (preferredModeFor(parsedTarget.hostname, 'live') === 'reader') {
        kickReaderRace('该网站直连常被限制，已并行准备极速纯净阅读模式');
      } else {
        hedgeTimer = setTimeout(() => kickReaderRace('直连较慢，已并行准备极速纯净阅读模式'), 4_000);
      }
    }
    res.on('finish', clearHedge);
    res.on('close', clearHedge);

    /** 取阅读页：竞速已在跑就复用同一构建，否则现建（可带已抓 HTML 本地提取） */
    const getReaderHtml = async (reason: string, prefetchedHtml?: string): Promise<string | null> => {
      if (readerRacePromise) return readerRacePromise;
      if (budgetLeftMs() <= 4_000) return null;
      return tryBuildInteractiveReaderHtml(
        target,
        deps.proxyPath,
        proxyToken,
        uaMode,
        reason,
        budgetLeftMs(),
        prefetchedHtml,
      );
    };

    /** 发阅读页并记录兼容记忆（下次该站直接并行竞速） */
    const serveReader = (readerHtml: string) => {
      recordBrowserOutcome(parsedTarget.hostname, uaMode, 'reader', { ok: true });
      clearHedge();
      res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups allow-presentation');
      res.status(200);
      return sendTextMaybeGzip(req, res, readerHtml, 'text/html; charset=utf-8');
    };

    try {
      // 子资源加固（2026-11-28）：CSS/JS/图片等单次抓取失败或 5xx 时自动重试一次
      // （第二次超时放宽到 25 秒）。法国服务器到部分 CDN 单次抓取慢/抖，失败即空 CSS
      // 会让整页无样式（weather.com.cn 蓝块同类问题）；仍失败才走下方 502/错误页。
      let firstFetch: Awaited<ReturnType<typeof doFetch>>;
      try {
        firstFetch = await doFetch(target, uaMode);
        if (method === 'GET' && isLikelySubresource && firstFetch.response.status >= 500) {
          console.warn(
            `[browser-proxy] subresource ${firstFetch.response.status}, retrying once: host=${parsedTarget.hostname} elapsed=${Date.now() - fetchStartedAt}ms`,
          );
          try { await firstFetch.response.body?.cancel(); } catch {}
          firstFetch = await doFetch(target, uaMode, 25000);
        }
      } catch (firstErr) {
        if (method === 'GET' && isLikelySubresource) {
          console.warn(
            `[browser-proxy] subresource fetch failed, retrying once: host=${parsedTarget.hostname} err=${firstErr instanceof Error ? firstErr.message : String(firstErr)} elapsed=${Date.now() - fetchStartedAt}ms`,
          );
          firstFetch = await doFetch(target, uaMode, 25000);
        } else {
          throw firstErr;
        }
      }
      let { response: upstream, finalUrl } = firstFetch;
      let effectiveUa = uaMode;

      // Tier 2 自动容错：顶层文档遇 403/429/503 或反爬挑战时，自动换移动 UA / 轻量兼容域名重试一次
      if (method === 'GET' && !isLikelySubresource && (upstream.status === 403 || upstream.status === 429 || upstream.status === 503)) {
        recordBrowserOutcome(parsedTarget.hostname, uaMode, 'live', { ok: false, failureKind: 'blocked' });
        try { await upstream.body?.cancel(); } catch {}
        const altUrl = buildAdaptiveFallbackUrl(parsedTarget) || target;
        const altUa: BrowserUaMode = uaMode === 'desktop' ? 'mobile' : 'desktop';
        // 加速（2026-11-29）：换 UA 重试与阅读模式构建并行竞速，先产出可看页面的一方胜出，
        // 不再串行等换 UA 也失败后才开始阅读模式（新闻站被盾时最坏耗时从两段之和降到一段）。
        const readerP = kickReaderRace('该网站限制了直接嵌入，已自动开启极速交互阅读模式');
        const retryP: Promise<Awaited<ReturnType<typeof doFetch>> | null> = (async () => {
          try {
            const retryRes = await doFetch(altUrl, altUa);
            if (retryRes.response.status < 400) return retryRes;
            try { await retryRes.response.body?.cancel(); } catch {}
            return null;
          } catch {
            return null;
          }
        })();
        const winner = await firstNonNull<{ fetch?: Awaited<ReturnType<typeof doFetch>>; reader?: string }>([
          retryP.then((r) => (r ? { fetch: r } : null)),
          readerP ? readerP.then((h) => (h ? { reader: h } : null)) : Promise.resolve(null),
        ]);
        if (winner?.reader) {
          // 换 UA 抓取若还在路上，落地后取消正文避免悬挂连接
          void retryP.then((r) => {
            if (r) {
              try { void r.response.body?.cancel(); } catch {}
            }
          });
          return serveReader(winner.reader);
        }
        if (winner?.fetch) {
          upstream = winner.fetch.response;
          finalUrl = winner.fetch.finalUrl;
          effectiveUa = altUa;
          recordBrowserOutcome(parsedTarget.hostname, altUa, 'live', { ok: true });
        }
        // 两条都失败：落回下方 status>=400 流程（Tier 3 复用同一阅读构建结果，不再重复构建）
      }

      const status = upstream.status;
      const ctype = upstream.headers.get('content-type') || '';
      const isHtml = ctype.includes('text/html') || ctype.includes('application/xhtml');
      const isCss = ctype.includes('text/css');

      if (status >= 400) {
        let bodyText = '';
        if (isHtml || ctype.includes('text/')) {
          try {
            bodyText = decodeHtmlBuffer(await readResponseBufferWithLimit(upstream, 512 * 1024, 10_000), ctype);
          } catch {}
        } else {
          try { await upstream.body?.cancel(); } catch {}
        }

        // 子资源直接透传对应状态码，避免把 HTML 错误页塞进 <script> 或 <img>
        if (isLikelySubresource) {
          console.warn(
            `[browser-proxy] subresource upstream ${status}: host=${parsedTarget.hostname} elapsed=${Date.now() - fetchStartedAt}ms`,
          );
          return res.status(status).send('');
        }

        // Tier 3 自动容错：对被盾/403/429/503 拦住的页面，自动转极速交互阅读模式，让用户直接看到正文！
        // 加速：复用竞速中已在构建的阅读页，不再重复构建。
        if (method === 'GET' && status !== 404 && status !== 410) {
          const readerHtml = await getReaderHtml('该网站限制了直接嵌入，已自动开启极速交互阅读模式');
          if (readerHtml) {
            return serveReader(readerHtml);
          }
        }

        const failure = classifyProxyFailure({ status, bodyText, finalUrl });
        if (failure.kind === 'generic' && isHtml && bodyText) {
          res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups allow-presentation');
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.send(rewriteProxiedHtml(bodyText, finalUrl, deps.proxyPath, proxyToken, effectiveUa));
        }
        recordBrowserOutcome(parsedTarget.hostname, effectiveUa, 'live', { ok: false, failureKind: failure.kind });
        // 真浏览器兜底（对接点）：阅读模式也失败时，若服务端真浏览器可用则出真渲染快照页
        const headlessPage = await tryHeadlessSnapshotPage(target, deps.proxyPath, proxyToken, effectiveUa, budgetLeftMs());
        if (headlessPage) {
          res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups allow-presentation');
          return res.status(200).type('text/html; charset=utf-8').send(headlessPage);
        }
        res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');
        return res.status(200).type('text/html; charset=utf-8').send(renderProxyErrorPage(failure, target, deps.proxyPath, effectiveUa));
      }

      res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups allow-presentation');

      if (isHtml) {
        const buf = await readResponseBufferWithLimit(upstream, PROXY_MAX_HTML_BYTES);
        const html = decodeHtmlBuffer(buf, ctype);

        // 200 但实际返回的是验证码/人机盾页面：先尝试 Tier 3 极速交互阅读模式，确保用户仍能打开看内容！
        if (looksLikeChallengePage(html) && html.length < 70000 && method === 'GET' && !isLikelySubresource) {
          recordBrowserOutcome(parsedTarget.hostname, effectiveUa, 'live', { ok: false, failureKind: 'blocked' });
          // 加速：把已抓到的 HTML 传给阅读构建先本地提取（挑战页多半提取为空，会自动并行走提取器+镜像竞速）
          const readerHtml = await getReaderHtml('目标网站触发了人机验证，已自动切换为极速纯净阅读模式', html);
          if (readerHtml) {
            return serveReader(readerHtml);
          }
          const headlessPage = await tryHeadlessSnapshotPage(target, deps.proxyPath, proxyToken, effectiveUa, budgetLeftMs());
          if (headlessPage) {
            return res.status(200).type('text/html; charset=utf-8').send(headlessPage);
          }
          const failure = classifyProxyFailure({ status: 403, bodyText: html, finalUrl });
          res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');
          return res.status(200).type('text/html; charset=utf-8').send(renderProxyErrorPage(failure, target, deps.proxyPath, effectiveUa));
        }

        recordBrowserOutcome(parsedTarget.hostname, effectiveUa, 'live', { ok: true });
        const rewritten = rewriteProxiedHtml(html, finalUrl, deps.proxyPath, proxyToken, effectiveUa);
        if (method === 'GET' && !cookieHeader && upstreamSetCookies.length === 0) {
          cacheSet(cacheKey, rewritten, 'text/html; charset=utf-8', { rawHtml: html, finalUrl, uaMode: effectiveUa });
        }
        res.setHeader('Cache-Control', 'private, max-age=90');
        return sendTextMaybeGzip(req, res, rewritten, 'text/html; charset=utf-8');
      }

      if (isCss) {
        const buf = await readResponseBufferWithLimit(upstream, PROXY_MAX_ASSET_BYTES);
        const css = decodeHtmlBuffer(buf, ctype);
        const rewrittenCss = rewriteCssUrls(css, new URL(finalUrl), deps.proxyPath, proxyToken, effectiveUa);
        if (method === 'GET' && !cookieHeader && upstreamSetCookies.length === 0) {
          cacheSet(
            cacheKey,
            rewrittenCss,
            'text/css; charset=utf-8',
            { rawCss: css, finalUrl, uaMode: effectiveUa },
            assetCacheTtl(upstream.headers.get('cache-control') || ''),
          );
        }
        res.setHeader('Cache-Control', 'private, max-age=300');
        return sendTextMaybeGzip(req, res, rewrittenCss, 'text/css; charset=utf-8');
      }

      // 其余资源（图片/脚本/字体/媒体/下载文件）：
      // - 小资源整包缓冲 + 长缓存（速度快）
      // - 大文件 / 媒体分片（206）/ 附件下载：流式直通（学真浏览器：边下边播、可拖进度、真下载）
      const finalCtype = guessContentType(finalUrl, ctype);
      const disposition = upstream.headers.get('content-disposition') || '';
      const upstreamLen = Number(upstream.headers.get('content-length') || 0);
      const isAttachment = /attachment/i.test(disposition);
      const shouldStream =
        method === 'GET' &&
        !!upstream.body &&
        (status === 206 || isAttachment || (Number.isFinite(upstreamLen) && upstreamLen > 2 * 1024 * 1024));
      if (shouldStream) {
        res.status(status === 206 ? 206 : 200);
        res.setHeader('Content-Type', finalCtype);
        const passHeaders = ['content-length', 'content-range', 'accept-ranges', 'content-disposition', 'last-modified', 'etag'];
        for (const h of passHeaders) {
          const v = upstream.headers.get(h);
          if (v) res.setHeader(h, v);
        }
        if (isAttachment) res.setHeader('Cache-Control', 'private, no-store');
        else res.setHeader('Cache-Control', 'private, max-age=300');
        const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
        nodeStream.on('error', () => {
          try { res.destroy(); } catch {}
        });
        req.on('close', () => {
          try { nodeStream.destroy(); } catch {}
        });
        return nodeStream.pipe(res);
      }

      const buf = await readResponseBufferWithLimit(upstream, PROXY_MAX_ASSET_BYTES);
      if (method === 'GET' && !cookieHeader && upstreamSetCookies.length === 0 && !rangeHeader) {
        cacheSet(cacheKey, buf, finalCtype, undefined, assetCacheTtl(upstream.headers.get('cache-control') || ''));
      }
      if (disposition) res.setHeader('Content-Disposition', disposition);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('Content-Type', finalCtype);
      return res.send(buf);
    } catch (err) {
      if (isLikelySubresource) {
        console.warn(
          `[browser-proxy] subresource fetch failed after retry: host=${parsedTarget.hostname} err=${err instanceof Error ? err.message : String(err)} elapsed=${Date.now() - fetchStartedAt}ms`,
        );
        return res.status(502).send('');
      }
      // 网络/超时异常时也尝试极速阅读兜底（总预算不足 4 秒时直接出错误页，不再叠加等待）
      // 加速：对冲竞速已在 4 秒时启动阅读构建，这里直接复用其结果，不再从头构建。
      if (method === 'GET') {
        const readerHtml = await getReaderHtml('直连较慢，已自动启用极速纯净阅读模式');
        if (readerHtml) {
          return serveReader(readerHtml);
        }
        if (budgetLeftMs() > 4_000) {
          const headlessPage = await tryHeadlessSnapshotPage(target, deps.proxyPath, proxyToken, uaMode, budgetLeftMs());
          if (headlessPage) {
            res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups allow-presentation');
            return res.status(200).type('text/html; charset=utf-8').send(headlessPage);
          }
        }
      }
      const failure = classifyProxyFailure({ error: err, finalUrl: target });
      res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');
      return res.status(200).type('text/html; charset=utf-8').send(renderProxyErrorPage(failure, target, deps.proxyPath, uaMode));
    }
  };
}
