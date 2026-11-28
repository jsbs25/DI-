/**
 * AI 中心小浏览器服务端代理（加强版）：
 * - 只服务本站登录用户（鉴权由调用方注入），不做开放代理
 * - SSRF 防护沿用 urlSafety（内网地址拦截、重定向逐跳校验）
 * - Cookie 会话保持：按登录用户+域名保存上游 Cookie（仅服务端内存，不落盘、不回传浏览器）
 * - 字符集解码：按 Content-Type / meta 嗅探解码（GBK 等中文站不乱码）
 * - HTML 改写：链接/图片/脚本/样式/表单/刷新跳转全部改走代理，站内点击不逃逸
 * - 失败分类：被挡/超时/需登录/404/连不上，全部中文说明页，不甩英文错误页
 */
import type express from 'express';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { decodeHtmlBuffer, escapeHtml, parseSafePublicUrlSync, readResponseBufferWithLimit, safePublicFetch } from './urlSafety.ts';
import { selectUserAgentForUrl } from './webFetcher.ts';

// ---------------------------------------------------------------------------
// 子资源签名 token：沙箱 iframe（无 allow-same-origin）是不透明源，
// 页面里的 CSS/JS/图片请求不带本站 Cookie，代理若只认 Cookie 会对子资源
// 全部回 401 登录页 → 页面无样式无脚本（2026-11-28 weather.com.cn 实测破损）。
// 顶层页面仍走 Cookie 鉴权；改写出的子资源 URL 带短期签名 token，
// 代理凭 token 放行 GET 子资源。密钥进程内随机生成，重启即失效（重开页面即换新）。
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
    // 只接受与请求域名同域/父域的 Cookie，不让站点往无关域名塞 Cookie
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
// 失败分类（中文说明，不谎报）
// ---------------------------------------------------------------------------

export type ProxyFailureKind = 'blocked' | 'timeout' | 'notfound' | 'login' | 'network' | 'toolarge' | 'generic';

export interface ProxyFailure {
  kind: ProxyFailureKind;
  title: string;
  message: string;
}

const CHALLENGE_MARKERS = [
  'captcha',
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
];

export function looksLikeChallengePage(bodyText: string): boolean {
  const lower = bodyText.slice(0, 20000).toLowerCase();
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
    return { kind: 'toolarge', title: '页面太大了', message: '这个页面内容太多，小浏览器一次装不下。可以让 AI 读这个页面，只看正文。' };
  }
  if (/abort|timeout|timed out/i.test(errMsg) || (error instanceof Error && error.name === 'AbortError')) {
    return { kind: 'timeout', title: '网站响应太慢', message: '等了半天这个网站也没回话，可能是它太忙或网络不好。可以重新加载试试，或让 AI 读这个页面。' };
  }
  if (/resolve|dns|ENOTFOUND|EAI_AGAIN/i.test(errMsg)) {
    return { kind: 'network', title: '找不到这个网站', message: '这个网址解析不到，可能是网址写错了，或网站已经不存在了。检查一下网址再试。' };
  }
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|network/i.test(errMsg)) {
    return { kind: 'network', title: '连不上这个网站', message: '这个网站现在连不上，可能是它停机了或拒绝连接。可以重新加载试试。' };
  }
  if (status === 404 || status === 410) {
    return { kind: 'notfound', title: '页面不存在', message: '这个页面找不到了（404），可能被删了或网址不对。换个网址试试。' };
  }
  if (status === 401 || /\/(login|signin|sign-in|auth)(\b|\/|\?)/i.test(finalUrl)) {
    return { kind: 'login', title: '需要登录才能看', message: '这个页面要登录账号才能看，小浏览器里没有你的登录状态，所以看不到里面内容。' };
  }
  if (status === 403 || status === 429 || status === 503 || looksLikeChallengePage(bodyText)) {
    return { kind: 'blocked', title: '网站挡住了自动访问', message: '这个网站要真人验证（比如点选图片、滑块），自动访问被挡住了。可以让 AI 读这个页面看正文，或换个网站。' };
  }
  if (status && status >= 500) {
    return { kind: 'network', title: '网站自己出故障了', message: `这个网站服务器返回了错误（${status}），不是我们这边的问题。过会儿再试。` };
  }
  return { kind: 'generic', title: '页面没能打开', message: '这个页面没能打开。可以重新加载试试，或让 AI 读这个页面。' };
}

export function renderProxyErrorPage(failure: ProxyFailure, targetUrl: string, proxyPath: string): string {
  const retryHref = `${proxyPath}?url=${encodeURIComponent(targetUrl)}`;
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(failure.title)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", sans-serif; background: #080d13; color: #cbd5e1; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; box-sizing: border-box; }
  .card { background: #0f172a; border: 1px solid #1e293b; border-radius: 16px; padding: 28px; max-width: 520px; width: 100%; text-align: center; }
  h2 { color: #f8fafc; margin: 0 0 10px; font-size: 19px; }
  p { font-size: 14px; line-height: 1.7; color: #94a3b8; margin: 0 0 8px; }
  .url { font-size: 11px; color: #64748b; word-break: break-all; margin-bottom: 18px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
  a.btn, button.btn { display: inline-block; padding: 10px 18px; border-radius: 9999px; font-size: 13px; font-weight: 600; text-decoration: none; cursor: pointer; border: 1px solid #334155; background: transparent; color: #e2e8f0; }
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
      <button class="btn" id="eo-read-btn" type="button">让 AI 读这个页面</button>
      <button class="btn" id="eo-home-btn" type="button">回小浏览器主页</button>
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
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC",sans-serif;background:#080d13;color:#cbd5e1;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;box-sizing:border-box}.card{background:#0f172a;border:1px solid #1e293b;border-radius:16px;padding:28px;max-width:460px;text-align:center}h2{color:#f8fafc;margin:0 0 10px;font-size:18px}p{font-size:14px;line-height:1.7;color:#94a3b8;margin:0}</style>
</head>
<body><div class="card"><h2>请先登录</h2><p>小浏览器只给登录后的会员用。先用钥匙码解锁进入网站，再回来打开网页。</p></div></body>
</html>`;
}

// ---------------------------------------------------------------------------
// HTML / CSS 改写（资源与链接全部改走代理）
// ---------------------------------------------------------------------------

function proxiedUrl(proxyPath: string, abs: string, token?: string): string {
  const base = `${proxyPath}?url=${encodeURIComponent(abs)}`;
  return token ? `${base}&t=${encodeURIComponent(token)}` : base;
}

function rewriteCssUrls(css: string, base: URL, proxyPath: string, token?: string): string {
  // @import "..." 字符串形式（url() 形式由下面统一处理）
  let out = css.replace(/@import\s+(['"])([^'"]+)\1/gi, (m, q, val) => {
    const v = String(val || '').trim();
    if (!v || v.startsWith('data:')) return m;
    try {
      const abs = new URL(v, base).toString();
      if (!/^https?:/i.test(abs)) return m;
      return `@import ${q}${proxiedUrl(proxyPath, abs, token)}${q}`;
    } catch {
      return m;
    }
  });
  out = out.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, _q, val) => {
    const v = String(val || '').trim();
    if (!v || v.startsWith('data:') || v.startsWith('blob:') || v.startsWith('#')) return m;
    try {
      const abs = new URL(v, base).toString();
      if (!/^https?:/i.test(abs)) return m;
      return `url("${proxiedUrl(proxyPath, abs, token)}")`;
    } catch {
      return m;
    }
  });
  return out;
}

function rewriteSrcset(value: string, base: URL, proxyPath: string, token?: string): string {
  return value
    .split(',')
    .map((part) => {
      const trimmed = part.trim();
      if (!trimmed) return part;
      const [urlPart, ...rest] = trimmed.split(/\s+/);
      try {
        const abs = new URL(urlPart, base).toString();
        if (!/^https?:/i.test(abs)) return part;
        return [proxiedUrl(proxyPath, abs, token), ...rest].join(' ');
      } catch {
        return part;
      }
    })
    .join(', ');
}

const INTERCEPTOR_SCRIPT = (proxyPath: string, token: string | undefined, pageUrl: string) => `<script>
(function () {
  var PROXY = ${JSON.stringify(proxyPath)};
  var TOKEN = ${JSON.stringify(token || '')};
  var PAGE = ${JSON.stringify(pageUrl)};
  function withToken(u) { return TOKEN ? u + '&t=' + encodeURIComponent(TOKEN) : u; }
  function toProxy(u) {
    try {
      var abs = new URL(u, PAGE).toString();
      if (!/^https?:/i.test(abs)) return null;
      if (abs.indexOf(location.origin + PROXY) === 0) return null;
      return withToken(PROXY + '?url=' + encodeURIComponent(abs));
    } catch (e) { return null; }
  }
  // 沙箱不透明源下 localStorage/sessionStorage 访问会抛错，很多站点脚本第一行就死；
  // 给内存垫片，让页面 JS 能继续跑（数据只活在本页，不落本站存储）
  function storageShim() {
    var m = {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
      setItem: function (k, v) { m[k] = String(v); },
      removeItem: function (k) { delete m[k]; },
      clear: function () { m = {}; },
      key: function (i) { return Object.keys(m)[i] || null; },
      get length() { return Object.keys(m).length; }
    };
  }
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    try { void window[name]; } catch (e) {
      try { Object.defineProperty(window, name, { value: storageShim(), configurable: true }); } catch (e2) {}
    }
  });
  // 页面 JS 的 fetch/XHR 一律改走代理（相对地址按目标页解析，不按代理地址解析），
  // 否则跨域被 CORS 挡、相对地址打到本站 404，数据型页面（天气/新闻等）就剩空壳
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
  // JS 动态插入的图片/脚本/样式：绝对地址改走代理（防混合内容被挡、子资源无 Cookie 被拒）
  function fixEl(el) {
    if (!el || !el.getAttribute) return;
    var attr = el.tagName === 'LINK' ? 'href' : 'src';
    var v = el.getAttribute(attr);
    if (!v || el.dataset.eoProxied) return;
    var p = toProxy(v);
    if (p) { el.dataset.eoProxied = '1'; el.setAttribute(attr, p); }
  }
  try {
    var mo = new MutationObserver(function (muts) {
      muts.forEach(function (mu) {
        mu.addedNodes.forEach(function (n) {
          if (n.nodeType !== 1) return;
          if (/^(IMG|SCRIPT|LINK|IFRAME)$/.test(n.tagName)) fixEl(n);
          if (n.querySelectorAll) n.querySelectorAll('img[src],script[src],link[href],iframe[src]').forEach(fixEl);
        });
      });
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {}
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (!href || href.charAt(0) === '#' || /^(javascript:|mailto:|tel:|data:|blob:)/i.test(href)) return;
    var p = toProxy(href);
    if (p) { e.preventDefault(); location.href = p; }
  }, true);
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (!f || !f.getAttribute) return;
    var action = f.getAttribute('action') || PAGE;
    var p = toProxy(action);
    if (!p) return;
    var method = (f.getAttribute('method') || 'get').toLowerCase();
    if (method === 'get') {
      e.preventDefault();
      try {
        var fd = new FormData(f);
        var qs = new URLSearchParams();
        fd.forEach(function (v, k) { qs.append(k, String(v)); });
        var abs = new URL(action, PAGE);
        qs.forEach(function (v, k) { abs.searchParams.set(k, v); });
        location.href = withToken(PROXY + '?url=' + encodeURIComponent(abs.toString()));
      } catch (err) { location.href = p; }
    } else {
      f.setAttribute('action', p);
    }
  }, true);
  var origOpen = window.open;
  window.open = function (u) {
    var p = u ? toProxy(String(u)) : null;
    if (p) { location.href = p; return window; }
    return origOpen ? origOpen.apply(window, arguments) : null;
  };
})();
</script>`;

export function rewriteProxiedHtml(html: string, finalUrl: string, proxyPath: string, token?: string): string {
  const base = new URL(finalUrl);
  let out = html.replace(/<base[^>]*>/gi, '');

  // 字符集统一 utf-8（正文已按原字符集解码）
  out = out.replace(/<meta[^>]+charset=["']?[a-z0-9._-]+["']?[^>]*>/gi, '<meta charset="utf-8">');
  out = out.replace(
    /(<meta[^>]+content=["'][^"']*charset=)[a-z0-9._-]+/gi,
    '$1utf-8'
  );

  // 去掉 SRI 校验（内容经改写后哈希必然对不上，留着会让样式/脚本被浏览器拒绝）
  out = out.replace(/\s+integrity=["'][^"']*["']/gi, '');

  // meta refresh 跳转改走代理
  out = out.replace(
    /(<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*?url=)([^"']+)(["'])/gi,
    (_m, pre, val, post) => {
      try {
        const abs = new URL(String(val).trim(), base).toString();
        return /^https?:/i.test(abs) ? `${pre}${proxiedUrl(proxyPath, abs, token)}${post}` : _m;
      } catch {
        return _m;
      }
    }
  );

  // <style> 里的 url(...)
  out = out.replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, (_m, attrs, css) => {
    return `<style${attrs}>${rewriteCssUrls(String(css), base, proxyPath, token)}</style>`;
  });

  // 属性改写：href/src/action/poster/data-src/data-original/srcset/style
  out = out.replace(
    /\b(href|src|action|poster|data-src|data-original)=["']([^"']+)["']/gi,
    (_m, attr, val) => {
      const v = String(val).trim();
      if (!v || v.startsWith('#') || /^(javascript:|mailto:|tel:|data:|blob:)/i.test(v)) return _m;
      try {
        const abs = new URL(v, base).toString();
        if (!/^https?:/i.test(abs)) return _m;
        return `${attr}="${escapeHtml(proxiedUrl(proxyPath, abs, token))}"`;
      } catch {
        return _m;
      }
    }
  );
  out = out.replace(/\bsrcset=["']([^"']+)["']/gi, (_m, val) => {
    return `srcset="${escapeHtml(rewriteSrcset(String(val), base, proxyPath, token))}"`;
  });
  out = out.replace(/\bstyle="([^"]*url\([^"]*)"/gi, (_m, val) => {
    return `style="${escapeHtml(rewriteCssUrls(String(val), base, proxyPath, token))}"`;
  });
  out = out.replace(/\bstyle='([^']*url\([^']*)'/gi, (_m, val) => {
    return `style='${escapeHtml(rewriteCssUrls(String(val), base, proxyPath, token))}'`;
  });

  // 注入点击/表单拦截：页面 JS 动态生成的链接也走代理，不逃逸到新窗口/空白
  const script = INTERCEPTOR_SCRIPT(proxyPath, token, finalUrl);
  if (/<\/body>/i.test(out)) out = out.replace(/<\/body>/i, `${script}</body>`);
  else out += script;
  return out;
}

// ---------------------------------------------------------------------------
// 代理主处理（GET/POST 共用）
// ---------------------------------------------------------------------------

export interface BrowserProxyDeps {
  /** 返回登录用户（任意真值）或 undefined；sessionKey 用于 Cookie 隔离 */
  resolveUser: (req: express.Request) => { sessionKey: string } | undefined;
  proxyPath: string;
}

const proxyPageCache = new Map<string, { body: Buffer | string; contentType: string; expiresAt: number; rawHtml?: string; rawCss?: string; finalUrl?: string }>();
const PROXY_CACHE_TTL_MS = 90 * 1000;
const PROXY_CACHE_MAX = 80;
const PROXY_MAX_HTML_BYTES = 6 * 1024 * 1024;
const PROXY_MAX_ASSET_BYTES = 10 * 1024 * 1024;

function cacheGet(target: string) {
  const hit = proxyPageCache.get(target);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    proxyPageCache.delete(target);
    return undefined;
  }
  return hit;
}

function cacheSet(target: string, body: Buffer | string, contentType: string, extra?: { rawHtml?: string; rawCss?: string; finalUrl?: string }) {
  if (proxyPageCache.size >= PROXY_CACHE_MAX) {
    const oldest = proxyPageCache.keys().next().value;
    if (oldest !== undefined) proxyPageCache.delete(oldest);
  }
  proxyPageCache.set(target, { body, contentType, expiresAt: Date.now() + PROXY_CACHE_TTL_MS, ...extra });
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
  if (lower.endsWith('.woff2')) return 'font/woff2';
  if (lower.endsWith('.woff')) return 'font/woff';
  if (lower.endsWith('.ttf')) return 'font/ttf';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  return 'application/octet-stream';
}

export function createBrowserProxyHandler(deps: BrowserProxyDeps) {
  return async (req: express.Request, res: express.Response) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // 沙箱不透明源里的 fetch/XHR 跨源读代理响应需要 CORS 放行（token 在 URL 里，不靠 Cookie）
    res.setHeader('Access-Control-Allow-Origin', '*');
    if ((req.method || '').toUpperCase() === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      return res.status(204).send('');
    }
    let user = deps.resolveUser(req);
    // 子资源请求不带 Cookie（沙箱不透明源）：凭改写时签发的短期 token 放行 GET
    if (!user && (req.method || 'GET').toUpperCase() === 'GET' && typeof req.query.t === 'string') {
      const sessionKey = verifyProxyToken(req.query.t);
      if (sessionKey) user = { sessionKey };
    }
    if (!user) {
      res.setHeader('Content-Security-Policy', 'sandbox');
      return res.status(401).type('text/html; charset=utf-8').send(renderProxyLoginRequiredPage());
    }
    const proxyToken = signProxyToken(user.sessionKey);

    const target = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const parsedTarget = parseSafePublicUrlSync(target);
    if (!parsedTarget) {
      res.setHeader('Content-Security-Policy', 'sandbox');
      return res
        .status(400)
        .type('text/html; charset=utf-8')
        .send(renderProxyErrorPage({ kind: 'generic', title: '网址不对', message: '这个网址打不开，检查一下是不是写错了（需要 http 或 https 开头的完整网址）。' }, target || '（空）', deps.proxyPath));
    }

    const method = (req.method || 'GET').toUpperCase();
    const sessionKey = user.sessionKey;
    const cookieHeader = cookieHeaderFor(sessionKey, target);

    if (method === 'GET' && !cookieHeader) {
      const cached = cacheGet(target);
      if (cached) {
        res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups');
        res.setHeader('Cache-Control', 'private, max-age=90');
        res.setHeader('Content-Type', cached.contentType);
        // HTML/CSS 缓存的是未改写原文：按当前请求用户的 token 现改写，不串别人的 token
        if (cached.rawHtml && cached.finalUrl) {
          return res.send(rewriteProxiedHtml(cached.rawHtml, cached.finalUrl, deps.proxyPath, proxyToken));
        }
        if (cached.rawCss && cached.finalUrl) {
          return res.send(rewriteCssUrls(cached.rawCss, new URL(cached.finalUrl), deps.proxyPath, proxyToken));
        }
        return res.send(cached.body);
      }
    }

    // POST 表单转发：只支持 urlencoded（express 已解析），multipart 不转发并如实说明
    let postBody: string | undefined;
    let postContentType = '';
    if (method === 'POST') {
      const ct = String(req.headers['content-type'] || '');
      if (ct.includes('multipart/form-data')) {
        res.setHeader('Content-Security-Policy', 'sandbox');
        return res
          .status(400)
          .type('text/html; charset=utf-8')
          .send(renderProxyErrorPage({ kind: 'generic', title: '这个表单提交不了', message: '带文件上传的表单小浏览器暂时提交不了。可以让 AI 帮你处理，或换个方式。' }, target, deps.proxyPath));
      }
      if (req.body && typeof req.body === 'object') {
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries(req.body as Record<string, unknown>)) {
          if (Array.isArray(v)) v.forEach((item) => params.append(k, String(item)));
          else if (v !== undefined && v !== null) params.append(k, String(v));
        }
        postBody = params.toString();
        postContentType = 'application/x-www-form-urlencoded';
      } else if (typeof req.body === 'string') {
        postBody = req.body;
        postContentType = ct || 'application/x-www-form-urlencoded';
      }
    }

    let upstreamSetCookies: string[] = [];
    try {
      const headers: Record<string, string> = {
        'User-Agent': selectUserAgentForUrl(target),
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        Referer: `${parsedTarget.origin}/`,
      };
      if (cookieHeader) headers.Cookie = cookieHeader;
      if (postContentType) headers['Content-Type'] = postContentType;

      const { response: upstream, finalUrl } = await safePublicFetch(target, {
        timeoutMs: 15000,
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

      const status = upstream.status;
      const ctype = upstream.headers.get('content-type') || '';
      const isHtml = ctype.includes('text/html') || ctype.includes('application/xhtml');
      const isCss = ctype.includes('text/css');

      // 错误状态分类：404/401 直接给中文说明页；403/429/503 若是验证页也给说明页
      if (status >= 400) {
        let bodyText = '';
        if (isHtml || ctype.includes('text/')) {
          try {
            bodyText = decodeHtmlBuffer(await readResponseBufferWithLimit(upstream, 512 * 1024), ctype);
          } catch {}
        } else {
          try { await upstream.body?.cancel(); } catch {}
        }
        const failure = classifyProxyFailure({ status, bodyText, finalUrl });
        if (failure.kind !== 'generic') {
          res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');
          return res.status(200).type('text/html; charset=utf-8').send(renderProxyErrorPage(failure, target, deps.proxyPath));
        }
        // generic 的 4xx（如 418）把上游页面原样给用户看（改写后）
        if (isHtml && bodyText) {
          res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups');
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.send(rewriteProxiedHtml(bodyText, finalUrl, deps.proxyPath, proxyToken));
        }
        res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');
        return res.status(200).type('text/html; charset=utf-8').send(renderProxyErrorPage(failure, target, deps.proxyPath));
      }

      res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups');

      if (isHtml) {
        const buf = await readResponseBufferWithLimit(upstream, PROXY_MAX_HTML_BYTES);
        const html = decodeHtmlBuffer(buf, ctype);
        // 200 但其实是验证页（百度安全验证等）：给中文说明，不摆验证页让用户干瞪眼
        if (looksLikeChallengePage(html) && html.length < 60000) {
          const failure = classifyProxyFailure({ status: 403, bodyText: html, finalUrl });
          res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');
          return res.status(200).type('text/html; charset=utf-8').send(renderProxyErrorPage(failure, target, deps.proxyPath));
        }
        const rewritten = rewriteProxiedHtml(html, finalUrl, deps.proxyPath, proxyToken);
        if (method === 'GET' && !cookieHeader && upstreamSetCookies.length === 0) {
          cacheSet(target, rewritten, 'text/html; charset=utf-8', { rawHtml: html, finalUrl });
        }
        res.setHeader('Cache-Control', 'private, max-age=90');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(rewritten);
      }

      if (isCss) {
        const buf = await readResponseBufferWithLimit(upstream, PROXY_MAX_ASSET_BYTES);
        const css = decodeHtmlBuffer(buf, ctype);
        const rewrittenCss = rewriteCssUrls(css, new URL(finalUrl), deps.proxyPath, proxyToken);
        if (method === 'GET' && !cookieHeader && upstreamSetCookies.length === 0) {
          cacheSet(target, rewrittenCss, 'text/css; charset=utf-8', { rawCss: css, finalUrl });
        }
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.setHeader('Content-Type', 'text/css; charset=utf-8');
        return res.send(rewrittenCss);
      }

      // 其他资源（图片/脚本/字体/媒体/下载）原样透传，类型按上游或后缀补全
      const buf = await readResponseBufferWithLimit(upstream, PROXY_MAX_ASSET_BYTES);
      const finalCtype = guessContentType(finalUrl, ctype);
      if (method === 'GET' && !cookieHeader && upstreamSetCookies.length === 0) {
        cacheSet(target, buf, finalCtype);
      }
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('Content-Type', finalCtype);
      return res.send(buf);
    } catch (err) {
      const failure = classifyProxyFailure({ error: err, finalUrl: target });
      res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');
      return res.status(200).type('text/html; charset=utf-8').send(renderProxyErrorPage(failure, target, deps.proxyPath));
    }
  };
}
